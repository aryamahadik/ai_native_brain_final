"""Per-integration data purge — full forget, connection kept alive.

Deletes ONE integration's data everywhere it lives so the AI truly forgets it, while
PRESERVING the connection (incl. credentials) + stream selections so a fresh Sync re-pulls:

  • atmos      (landing): integration_raw, signal_clean, signal_dedup_index for the slug;
                          reset connection_streams cursors + connections totals.
  • atmos_kg   (KG/read): integration_raw, signal_clean, signal_dedup_index, candidate_triples
                          for the slug; the slug's `signal` kg_nodes (vertices) + every
                          kg_edge / kg_node_fact / kg_quarantine / review_queue / kg_node_summary
                          scoped to those signals.

PRESERVED on purpose: connections (+ auth_config), connection_streams, integrations,
integration_streams, integration_source (the re-sync source), and cross-integration data —
shared entity kg_nodes, entity_resolution_map, and topic/cluster nodes (deleted signals just
orphan harmlessly).
"""
import re
from datetime import datetime, timezone

from . import db

_SAFE_ID = re.compile(r"^[A-Za-z0-9_\-:.]+$")
_CHUNK = 100


def _now():
    return datetime.now(timezone.utc).isoformat()


def _count(qfn, table, where, params=None):
    try:
        rows = qfn(f"SELECT count(*) as c FROM `{table}` WHERE {where}", params)
        return int(rows[0]["c"]) if rows else 0
    except Exception:
        return 0


def _del(qfn, cmdfn, table, where, params=None, vertex=False):
    """Count-then-delete (the tables are small); returns rows removed."""
    n = _count(qfn, table, where, params)
    if n:
        verb = "DELETE VERTEX FROM" if vertex else "DELETE FROM"
        try:
            cmdfn(f"{verb} `{table}` WHERE {where}", params)
        except Exception:
            return 0
    return n


def _del_in(qfn, cmdfn, table, field, ids):
    """Delete rows whose `field` is in `ids`, chunked. The id list is BOUND as a parameter
    (`field IN :ids`) rather than concatenated into the SQL string (SEC-036), so no value can
    break out of the literal. The _SAFE_ID filter is kept as defense-in-depth."""
    safe = [i for i in ids if isinstance(i, str) and _SAFE_ID.match(i)]
    total = 0
    for i in range(0, len(safe), _CHUNK):
        part = safe[i:i + _CHUNK]
        where = f"{field} IN :ids"
        params = {"ids": part}
        n = _count(qfn, table, where, params)
        if n:
            try:
                cmdfn(f"DELETE FROM `{table}` WHERE {where}", params)
                total += n
            except Exception:
                pass
    return total


def purge_integration(slug):
    """Delete `slug`'s data from both DBs, keep the connection, reset cursors."""
    report = {"slug": slug, "atmos": {}, "atmos_kg": {}, "cursors_reset": 0, "connection_kept": False}

    # ── atmos_kg (KG / read DB) — derived first, scoped by the slug's signals ────────────
    kg = report["atmos_kg"]
    sig_ids = [r.get("signal_id") for r in
               db.kg_q("SELECT signal_id FROM signal_clean WHERE integration = :s", {"s": slug})
               if r.get("signal_id")]
    node_ids = [r.get("node_id") for r in
                db.kg_q("SELECT node_id FROM kg_nodes WHERE node_type = 'signal' AND integration = :s",
                        {"s": slug}) if r.get("node_id")]
    kg["kg_edges"] = _del_in(db.kg_q, db.kg_cmd, "kg_edges", "source_signal_id", sig_ids)
    kg["kg_node_facts"] = _del_in(db.kg_q, db.kg_cmd, "kg_node_facts", "source_signal_id", sig_ids)
    kg["kg_quarantine"] = _del_in(db.kg_q, db.kg_cmd, "kg_quarantine", "source_signal_id", sig_ids)
    kg["review_queue"] = _del_in(db.kg_q, db.kg_cmd, "review_queue", "source_signal_id", sig_ids)
    kg["kg_node_summaries"] = _del_in(db.kg_q, db.kg_cmd, "kg_node_summaries", "node_id", node_ids)
    kg["kg_nodes"] = _del(db.kg_q, db.kg_cmd, "kg_nodes",
                          "node_type = 'signal' AND integration = :s", {"s": slug}, vertex=True)
    kg["candidate_triples"] = _del(db.kg_q, db.kg_cmd, "candidate_triples",
                                   "integration = :s", {"s": slug})
    kg["signal_clean"] = _del(db.kg_q, db.kg_cmd, "signal_clean", "integration = :s", {"s": slug})
    kg["signal_dedup_index"] = _del(db.kg_q, db.kg_cmd, "signal_dedup_index",
                                    "integration = :s", {"s": slug})
    kg["integration_raw"] = _del(db.kg_q, db.kg_cmd, "integration_raw", "integration = :s", {"s": slug})

    # ── atmos (GLOBAL): synced data no longer lands here — it lands in the workspace brain DB and
    #    is cleared in the KG section above (kg_* is workspace-scoped). Here we only sweep the
    #    LEGACY global landing table; the backup `integration_raw` (the schema / source reference)
    #    is ALWAYS preserved. ──
    at = report["atmos"]
    at["integration_raw_v2"] = _del(db.q, db.cmd, "integration_raw_v2", "integration = :s", {"s": slug})
    at["signal_clean"] = _del(db.q, db.cmd, "signal_clean", "integration = :s", {"s": slug})
    at["signal_dedup_index"] = _del(db.q, db.cmd, "signal_dedup_index", "integration = :s", {"s": slug})

    # ── keep the connection, reset its cursors so the next Sync re-pulls everything ──────
    conn = db.q("SELECT id FROM connections WHERE integration_slug = :s LIMIT 1", {"s": slug})
    if conn:
        cid = conn[0]["id"]
        report["connection_kept"] = True
        report["cursors_reset"] = _count(db.q, "connection_streams", "connection_id = :c", {"c": cid})
        try:
            db.cmd("UPDATE connection_streams SET last_cursor_value = null, last_synced_at = null, "
                   "records_synced = 0 WHERE connection_id = :c", {"c": cid})
            db.cmd("UPDATE connections SET total_records = 0, last_sync_at = null, "
                   "last_sync_status = 'purged', updated_at = :u WHERE id = :id",
                   {"u": _now(), "id": cid})
        except Exception:
            pass

    report["total_deleted"] = sum(v for v in {**at, **kg}.values() if isinstance(v, int))
    return {"ok": True, **report}
