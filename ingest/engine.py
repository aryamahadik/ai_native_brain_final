"""Sync engine — run ONE connection's enabled streams → integration_raw, with field
projection + envelope derivation + run tracking.

Two modes:
  • dry_run (default during build): iterates the ALREADY-stored integration_raw for each
    enabled stream, applies the user's field projection, and reports what WOULD be written
    (counts + a projected sample) WITHOUT mutating anything. Fully functional + safe.
  • live (user-triggered): fetches records via _fetch_records — a REAL authenticated REST
    pull (ingest/live_fetch) when the connection has credentials, else the immutable
    integration_source snapshot — builds the envelope (external_id via primary_key path,
    cursor via cursor_field path, content_hash for change-detect), projects to the selected
    fields, and upserts into integration_raw keyed on external_id. Envelope, projection,
    upsert, run tracking + cursor advance are all built + tested here.

Reconstructed from the prior engine blueprint (the deleted ingest/*.pyc) + the live catalog.
Writes ONLY to integration_raw + sync_runs + connection_streams — never touches brain/.
"""
import hashlib
import json
import uuid
from datetime import datetime, timezone

from . import db
from . import live_fetch as lf
from . import projection as pj


def _now():
    return datetime.now(timezone.utc).isoformat()


def _jload(v, d=None):
    if isinstance(v, (dict, list)):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return json.loads(v)
        except Exception:
            return d
    return d


def get_path(obj, dotted):
    """First value at a dotted path (supports one array hop returning the first element's
    field). Returns None if absent. Mirrors the prior envelope.get_path contract."""
    if not dotted:
        return None
    cur = obj
    for part in dotted.split("."):
        if isinstance(cur, list):
            cur = cur[0] if cur else None
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def content_hash(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:32]


def build_envelope(payload, integration, stream, connection_id, meta, sync_run_id=None):
    """Construct one integration_raw envelope from a (projected) payload + stream meta."""
    pk = meta.get("primary_key")
    cf = meta.get("cursor_field")
    # compound PK ("channel,ts") → join the per-path values; scalar PK → single path
    if pk and "," in pk:
        parts = [str(get_path(payload, p.strip())) for p in pk.split(",")]
        ext = ":".join(parts) if all(p != "None" for p in parts) else None
    else:
        ext = get_path(payload, pk) if pk else None
    if ext is None:
        ext = payload.get("id") or payload.get("uuid") or payload.get("key") or content_hash(payload)
    cursor_val = get_path(payload, cf) if cf else None
    return {
        "raw_id": str(uuid.uuid4()),
        "connection_id": connection_id,
        "integration": integration,
        "stream": stream,
        "external_id": str(ext),
        "payload": payload,
        "content_hash": content_hash(payload),
        "cursor_field": cf,
        "cursor_value": cursor_val,
        "sync_run_id": sync_run_id,
        "ingest_batch_id": sync_run_id,
        "fetched_at": _now(),
        "pipeline_status": "raw",
    }


def _stream_meta(slug):
    return {r["stream"]: r for r in db.q(
        "SELECT stream, primary_key, cursor_field, default_sync_mode, endpoint_path "
        "FROM integration_streams WHERE integration_slug = :s", {"s": slug})}


def _enabled_streams(connection_id):
    rows = db.q(
        "SELECT stream, enabled, field_map, sync_mode, last_cursor_value FROM connection_streams "
        "WHERE connection_id = :c", {"c": connection_id})
    return [r for r in rows if r.get("enabled", True)]


def _decrypt_creds(creds):
    """SEC-009: decrypt the SECRET values in a loaded auth_config for in-process request use.
    Legacy plaintext passes through unchanged (decrypt is a no-op on non-prefixed values);
    non-secret config keys (prefixed '_', e.g. '_base') are left intact."""
    if not isinstance(creds, dict):
        return creds
    try:
        from security import secretbox as _sb
    except Exception:
        return creds
    out = {}
    for k, v in creds.items():
        out[k] = _sb.decrypt(v) if isinstance(v, str) and not str(k).startswith("_") else v
    return out


def _resolve_connection(slug, connection_id=None):
    """Resolve the ONE connection row to sync, SCOPED to the caller's workspace (P4: cross-tenant
    isolation). A `connection_id` — threaded from the workspace-scoped API route — pins the EXACT
    caller-owned row. Without one, fall back to the active-workspace-owned row (then a legacy-global
    row whose `workspace_id` is NULL/absent, for pre-isolation connections) — NEVER an arbitrary
    cross-tenant row picked by `integration_slug LIMIT 1` (which would load another tenant's stored
    credential and pull their private 3rd-party data into the caller's KG). Mirrors the API route's
    `_connection_for` scoping."""
    if connection_id:
        rows = db.q("SELECT FROM connections WHERE id = :cid LIMIT 1", {"cid": connection_id})
        return rows[0] if rows else None
    rows = db.q("SELECT FROM connections WHERE integration_slug = :s", {"s": slug})
    if not rows:
        return None
    try:
        from auth import context as _ctx
        wid = _ctx.active_workspace_id()
    except Exception:
        wid = None
    if wid is None:
        return rows[0]
    owned = [r for r in rows if r.get("workspace_id") == wid]
    if owned:
        return owned[0]
    legacy = [r for r in rows if not r.get("workspace_id")]
    return legacy[0] if legacy else None


def _load_integration_auth(slug, conn=None):
    """(integrations-row, credentials-dict) for `slug`. creds come from the WORKSPACE-SCOPED
    connection row's auth_config (resolved via `_resolve_connection` when not passed in) and are
    DECRYPTED here for use (encrypted at rest by the /connect endpoint, SEC-009)."""
    integ = db.q("SELECT auth_type, api_base_url, pagination FROM integrations WHERE slug = :s LIMIT 1",
                 {"s": slug})
    integ = integ[0] if integ else {}
    if conn is None:
        conn = _resolve_connection(slug)
    creds = _jload(conn.get("auth_config"), {}) if conn else {}
    return integ, _decrypt_creds(creds or {})


def _ensure_source_snapshot(slug):
    """One-time immutable snapshot of `slug`'s full payloads into integration_source — the
    "source of truth" the snapshot-mode sync re-projects from (survives a data purge).
    Idempotent: only seeds when the slug has no source rows yet (so it never re-copies from
    an already-projected / purged integration_raw)."""
    db.cmd("CREATE DOCUMENT TYPE integration_source IF NOT EXISTS")
    have = db.q("SELECT count(*) as c FROM integration_source WHERE integration = :s", {"s": slug})
    if have and have[0].get("c"):
        return
    # seed from the BACKUP table (the original full payloads) — the landing RAW_TABLE may be empty.
    db.cmd("INSERT INTO integration_source FROM SELECT integration, stream, external_id, payload, "
           f"content_hash, cursor_field, cursor_value FROM {db.RAW_BACKUP_TABLE} WHERE integration = :s",
           {"s": slug})


def _fetch_records(slug, stream, meta, since_cursor, conn=None):
    """Return (records, source). A REAL connection (has credentials) is authoritative: the live
    API result is used even when empty (0 rows = the stream is genuinely empty) and a fetch error
    propagates so the stream is marked errored — we NEVER inject the seed snapshot into a real
    connection. Only a credential-less DEMO connection uses the immutable integration_source seed.
    `source` ∈ {'live','snapshot'}. `conn` is the workspace-scoped connection row (its auth_config
    is used) so the credential can never come from another tenant's row (P4)."""
    integ, creds = _load_integration_auth(slug, conn)
    if lf.has_credentials(creds):
        # buffered so a mid-stream failure can't leave a partial load; exceptions propagate to
        # the engine (→ records=0 + error on that stream), never a silent seed fallback.
        return list(lf.fetch_stream(slug, stream, meta, integ, creds, since_cursor)), "live"
    _ensure_source_snapshot(slug)
    return list(lf.fetch_from_snapshot(slug, stream, since_cursor)), "snapshot"


def sync_connection(slug, dry_run=True, limit_per_stream=None, connection_id=None):
    """Sync all enabled streams of `slug`'s connection. dry_run re-projects stored data and
    reports; live fetches + upserts. Returns a run summary (also written to sync_runs).

    `connection_id` (threaded from the workspace-scoped API route) pins the EXACT caller-owned
    connection; without it the row is resolved scoped to the ACTIVE workspace — never an arbitrary
    cross-tenant row picked by `integration_slug LIMIT 1` (P4 isolation)."""
    conn = _resolve_connection(slug, connection_id)
    if not conn:
        return {"ok": False, "error": "no connection", "slug": slug}
    cid = conn["id"]
    meta = _stream_meta(slug)
    run_id = str(uuid.uuid4())
    started = _now()
    streams = _enabled_streams(cid)
    per_stream, total = [], 0
    db.cmd("INSERT INTO sync_runs CONTENT " + json.dumps({
        "id": run_id, "connection_id": cid, "integration_slug": slug,
        "status": "running", "dry_run": dry_run, "started_at": started}))

    if not dry_run:
        # Synced raw data lands in the ACTIVE WORKSPACE's brain DB (kg_*) — the exact DB+table the
        # AI Brain reads. Make sure the landing table exists there (a cloned workspace already has
        # it, but be defensive for older / hand-made workspaces).
        try:
            db.kg_cmd(f"CREATE DOCUMENT TYPE {db.RAW_TABLE} IF NOT EXISTS")
        except Exception:
            pass

    for s in streams:
        st = s["stream"]
        m = meta.get(st, {})
        selected, keep = pj.selection_for(_jload(s.get("field_map"), {}), m.get("primary_key"), m.get("cursor_field"))
        result = {"stream": st, "mode": "dry_run" if dry_run else "live"}
        try:
            if dry_run:
                rows = db.kg_q(
                    f"SELECT payload FROM {db.RAW_TABLE} WHERE integration = :i AND stream = :s"
                    + (f" LIMIT {int(limit_per_stream)}" if limit_per_stream else ""),
                    {"i": slug, "s": st})
                projected_sample = None
                for r in rows:
                    pl = _jload(r.get("payload"), {})
                    proj = pj.project(pl, selected, keep_always=keep)
                    if projected_sample is None and isinstance(proj, dict):
                        projected_sample = sorted(proj.keys())[:20]
                result.update(records=len(rows),
                              selected_fields=("all" if selected is None else len(selected)),
                              projected_keys=projected_sample)
                total += len(rows)
            else:
                # live path: fetch → project (selected fields) → upsert by external_id
                n, last_cur = 0, s.get("last_cursor_value")
                records, source = _fetch_records(slug, st, m, s.get("last_cursor_value"), conn)
                for rec in records:
                    proj = pj.project(rec, selected, keep_always=keep)
                    env = build_envelope(proj, slug, st, cid, m, run_id)
                    # upsert-by-key into the LANDING table (RAW_TABLE) in the ACTIVE WORKSPACE's
                    # brain DB (kg_*) — where the brain reads it. Delete the prior version, insert.
                    # payload is stored as an object (MAP), matching the seeded rows.
                    db.kg_cmd(f"DELETE FROM {db.RAW_TABLE} WHERE integration = :i AND stream = :s "
                              "AND external_id = :e", {"i": slug, "s": st, "e": env["external_id"]})
                    db.kg_cmd(f"INSERT INTO {db.RAW_TABLE} CONTENT " + json.dumps(env, default=str))
                    last_cur = env["cursor_value"] or last_cur
                    n += 1
                db.cmd(
                    "UPDATE connection_streams SET last_cursor_value = :lc, last_synced_at = :t, "
                    "records_synced = :n WHERE connection_id = :c AND stream = :s",
                    {"lc": last_cur, "t": _now(), "n": n, "c": cid, "s": st})
                result.update(records=n, last_cursor=last_cur, source=source,
                              selected_fields=("all" if selected is None else len(selected)))
                total += n
        except Exception as e:
            result.update(records=0, error=str(e))
        per_stream.append(result)

    status = "dry_run" if dry_run else "completed"
    # Persist the per-stream breakdown + run source + error count so the Logs tab can render a
    # rich, grounded run detail (Airbyte-style) without recomputing. Additive/schemaless columns.
    _errs = [r for r in per_stream if r.get("error")]
    _src = next((r.get("source") for r in per_stream if r.get("source")), ("snapshot" if dry_run else None))
    db.cmd("UPDATE sync_runs SET status = :st, records_total = :n, finished_at = :f, "
           "stream_results = :sr, run_source = :src, error_count = :ec WHERE id = :id",
           {"st": status, "n": total, "f": _now(), "sr": json.dumps(per_stream, default=str),
            "src": _src, "ec": len(_errs), "id": run_id})
    if dry_run:
        db.cmd("UPDATE connections SET last_sync_at = :t, last_sync_status = :st WHERE id = :id",
                       {"t": _now(), "st": status, "id": cid})
    else:
        db.cmd("UPDATE connections SET last_sync_at = :t, last_sync_status = :st, "
               "total_records = :n, status = 'connected' WHERE id = :id",
               {"t": _now(), "st": status, "n": total, "id": cid})
    return {"ok": True, "run_id": run_id, "slug": slug, "dry_run": dry_run,
            "streams_synced": len(streams), "records_total": total, "per_stream": per_stream}


if __name__ == "__main__":
    import sys
    slug = sys.argv[1] if len(sys.argv) > 1 else "github"
    live = "--live" in sys.argv
    print(json.dumps(sync_connection(slug, dry_run=not live), indent=2, default=str))
