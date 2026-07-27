"""Idempotent schema bootstrap for the knowledge-graph build DB (atmos_kg).

Historically the kg_* / staging / queue types existed ONLY because clone_db.py copied
them from the live `atmos` DB. A fresh or partially-provisioned atmos_kg therefore had
no types, and the first write (or an UPSERT without its unique index) would fail or
misbehave (see architecture gap G1/G17). This module declares — idempotently, every
statement IF NOT EXISTS — every type, key property, and UNIQUE index the write path
depends on. The type/key list is derived from the live atmos_kg schema, so it is a
guaranteed NO-OP on an already-provisioned DB and safe to call before every run.

Standalone:
    python3 -m brain.schema            # ensure (idempotent)
    python3 -m brain.schema --check    # report missing types/indexes, write NOTHING
"""
from . import arcade

# (type_name, kind)  — kind ∈ document | vertex | edge.
# integration_raw is the INPUT (seeded by ingestion / clone --data); we declare the type
# so a fresh DB's reset/markers don't fail, but we do NOT impose a unique index on it.
TYPES = [
    ("integration_raw", "document"),
    ("signal_dedup_index", "document"),
    ("signal_clean", "document"),
    ("candidate_triples", "document"),
    ("entity_resolution_map", "document"),
    ("kg_node_facts", "document"),
    ("review_queue", "document"),
    ("kg_quarantine", "document"),
    ("pipeline_alerts", "document"),
    ("schema_fingerprints", "document"),
    ("brain_status", "document"),
    ("kg_nodes", "vertex"),
    ("kg_edges", "edge"),
]

# (type_name, column) — the UNIQUE key each UPSERT / edge-create / dedup depends on.
# All are STRING. Verified against the live atmos_kg unique indexes.
UNIQUE_KEYS = [
    ("signal_dedup_index", "content_hash"),
    ("signal_clean", "signal_id"),
    ("candidate_triples", "triple_id"),
    ("entity_resolution_map", "mention_id"),
    ("kg_node_facts", "fact_id"),
    ("review_queue", "review_id"),
    ("kg_quarantine", "quarantine_id"),
    ("pipeline_alerts", "alert_id"),
    ("schema_fingerprints", "id"),
    ("brain_status", "id"),
    ("kg_nodes", "node_id"),
    ("kg_edges", "edge_id"),
]

# (type_name, column) — NON-UNIQUE lookup indexes on columns the write path filters by with
# `= :param` equality thousands of times per run.
#
# `signal_dedup_index.first_seen_raw_id` was UNINDEXED, yet §1.2, §1.3, §1.4 and routing each
# issue one `UPDATE signal_dedup_index SET ... WHERE first_seen_raw_id = :r` per text signal —
# ≈33,600 statements per full run at 13k rows, EVERY ONE a full table scan. BatchWriter hides the
# HTTP round-trips but not the scan: cost is 2.59·n statements × n rows = O(n²).
# MEASURED on the live 12,966-row table (interleaved, min-of-12): unindexed 520.5 ms vs
# indexed-equality 6.5 ms = 80.7x. Projected scan time at 500k: ~138 hours -> minutes.
#
# NON-unique deliberately: the column IS 1:1 in practice (one identity row per originating raw
# row) but a UNIQUE index build can fail outright on pre-existing dirty data, and the measured
# gap between index KINDS (1.6 ms vs 6.5 ms) is noise beside the 520 ms it removes.
#
# NOT the case CLAUDE.md §0h forbids: that ban is on a COMPOSITE (integration, stream) index on
# signal_clean that returned wrong counts for IN+LIKE shapes. This is a SINGLE-column index on a
# DIFFERENT table used only for `= :param` equality — the same shape the pipeline already relies
# on via integration_raw.raw_id and signal_dedup_index.content_hash. Proven correct anyway by
# tools/verify_index_safety.py before shipping. Do NOT add an IN/LIKE query on this column
# without re-proving.
#
# kg_edges.from_node_id / to_node_id / edge_type: ArcadeDB CANNOT index a traversal function, so
# every `WHERE inV().node_id IN :ids` was a full edge scan with a per-edge vertex dereference.
# MEASURED: 5,556 ms for ONE 400-id chunk over 79,650 edges (stage2_er._entity_contexts), i.e.
# ~2.7 min per full ER pass at 13k rows and quadratic (entities x edges) above that — the single
# largest projected term at 500k. The endpoints are now MATERIALIZED as plain STRING columns at
# every CREATE EDGE site, so those reads become index lookups. Backfill existing rows with
# `python3 -m tools.backfill_edge_endpoints`.
NONUNIQUE_KEYS = [
    ("signal_dedup_index", "first_seen_raw_id"),
    ("kg_edges", "from_node_id"),
    ("kg_edges", "to_node_id"),
    ("kg_edges", "edge_type"),
]

# Non-key properties the graph UI reads directly.  ArcadeDB can create dynamic
# properties while writing, but declaring these makes fresh workspace KGs expose
# the same scrape provenance as long-lived ones.
PROPERTIES = [
    ("kg_nodes", "source_domain", "STRING"),
    ("kg_nodes", "source_url", "STRING"),
    ("kg_nodes", "evidence_role", "STRING"),
]

_KIND_DDL = {"document": "DOCUMENT", "vertex": "VERTEX", "edge": "EDGE"}
_ORDER = {"document": 0, "vertex": 1, "edge": 2}   # documents, then vertices, then edges


def _missing():
    """Return (missing_types, missing_unique_indexes) vs the live schema (read-only)."""
    have_types = {r.get("name") for r in arcade.query("SELECT name FROM schema:types")}
    missing_types = [t for t, _ in TYPES if t not in have_types]

    have_idx = set()
    for r in arcade.query("SELECT FROM schema:indexes"):
        if not r.get("unique"):
            continue
        tn = r.get("typeName")
        props = r.get("properties") or []
        for p in props:                      # properties may be ['col'] or [['col']]
            if isinstance(p, list):
                for x in p:
                    have_idx.add((tn, str(x)))
            else:
                have_idx.add((tn, str(p)))
    # non-unique lookup indexes are tracked separately (have_idx above only collects UNIQUE ones)
    have_any = set()
    for r in arcade.query("SELECT FROM schema:indexes"):
        tn = r.get("typeName")
        for p in (r.get("properties") or []):
            if isinstance(p, list):
                for x in p:
                    have_any.add((tn, str(x)))
            else:
                have_any.add((tn, str(p)))
    missing_idx = [(t, c) for t, c in UNIQUE_KEYS if (t, c) not in have_idx]
    missing_idx += [(t, c) for t, c in NONUNIQUE_KEYS if (t, c) not in have_any]
    return missing_types, missing_idx


def ensure_schema():
    """Idempotently create every write-path type, key property, and UNIQUE index.

    NO-OP on an already-provisioned DB. Each statement is IF NOT EXISTS and wrapped so a
    benign 'already exists' (or a unique-index build that can't run on dirty data) can
    never abort a pipeline run — use --check to see what's actually missing."""
    stats = {"types": 0, "properties": 0, "unique_indexes": 0, "errors": 0}
    for t, kind in sorted(TYPES, key=lambda x: _ORDER[x[1]]):
        try:
            arcade.command(f"CREATE {_KIND_DDL[kind]} TYPE {t} IF NOT EXISTS")
            stats["types"] += 1
        except Exception:
            stats["errors"] += 1
    for t, col in UNIQUE_KEYS:
        try:
            arcade.command(f"CREATE PROPERTY {t}.{col} IF NOT EXISTS STRING")
            stats["properties"] += 1
        except Exception:
            stats["errors"] += 1
        try:
            arcade.command(f"CREATE INDEX IF NOT EXISTS ON {t} ({col}) UNIQUE")
            stats["unique_indexes"] += 1
        except Exception:
            stats["errors"] += 1
    for t, col in NONUNIQUE_KEYS:
        try:
            arcade.command(f"CREATE PROPERTY {t}.{col} IF NOT EXISTS STRING")
            stats["properties"] += 1
        except Exception:
            stats["errors"] += 1
        try:
            arcade.command(f"CREATE INDEX IF NOT EXISTS ON {t} ({col}) NOTUNIQUE")
            stats["lookup_indexes"] = stats.get("lookup_indexes", 0) + 1
        except Exception:
            stats["errors"] += 1
    for t, col, kind in PROPERTIES:
        try:
            arcade.command(f"CREATE PROPERTY {t}.{col} IF NOT EXISTS {kind}")
            stats["properties"] += 1
        except Exception:
            stats["errors"] += 1
    return stats


def repair_stale_indexes(verbose=True):
    """DROP+CREATE any index whose counts disagree with a full scan.

    WHY THIS RUNS BEFORE EVERY BUILD: a stale ArcadeDB index returns WRONG counts for the
    columns it covers while a GROUP BY returns the truth, and nothing errors. MEASURED on the
    live DB (2026-07-25): `candidate_triples.lane` reported 0 rows for lane='S' when there were
    7,139 — which made `stage2_s.reset()`'s "DELETE ... WHERE lane='S' OR lane='H-header'" match
    nothing, then time out, and fail the entire pipeline at §2.S with a misleading
    "ArcadeDB unreachable" error. Four MORE stale indexes were found on the same database
    (candidate_triples.predicate/object_type, signal_dedup_index.integration/stream), and every
    affected column had DUPLICATE indexes — an auto-named leftover beside the declared one.
    This is the second time the project has hit this class of bug (CLAUDE.md records it on
    kg_nodes), so it is now detected and repaired automatically instead of debugged again.

    Cheap: only the columns a stage RESETS or FILTERS on, and only their top few values.
    Safe: an index is derived data — rebuilding it cannot change a row.
    Knob: BRAIN_INDEX_REPAIR=0 to skip.
    """
    import os
    if os.environ.get("BRAIN_INDEX_REPAIR", "1") in ("0", "false", ""):
        return {"skipped": True}
    # Only what actually breaks a run if wrong — keep this list tight so the check stays cheap.
    watch = (("candidate_triples", "lane"), ("candidate_triples", "status"),
             ("signal_clean", "route"), ("integration_raw", "pipeline_status"),
             ("signal_dedup_index", "integration"), ("signal_dedup_index", "stream"),
             # kg_nodes.node_type — MEASURED STALE on the live atmos_kg (2026-07-27):
             # `count(*) WHERE node_type='signal'` returned 12,957 while the row fetch returned
             # 12,955 signals + 2 UMBRELLA rows, and GROUP BY returned the true 12,955. Every
             # node_type filter in /api/data, /api/graph and the Data facets reads this index, so
             # a stale one silently mixes foreign rows into the Signals tab and inflates counts.
             # (The column also carried DUPLICATE indexes — the same auto-named-leftover pattern
             # this function was written for.)
             ("kg_nodes", "node_type"))
    stats = {"checked": 0, "stale": 0, "repaired": 0}
    for table, col in watch:
        try:
            truth = {r.get(col): r.get("c") for r in arcade.query(
                f"SELECT {col}, count(*) as c FROM {table} GROUP BY {col}")}
        except Exception:
            continue
        truth = {k: v for k, v in truth.items() if k is not None}
        if not truth:
            continue
        stats["checked"] += 1
        bad = False
        for val, n in sorted(truth.items(), key=lambda kv: -(kv[1] or 0))[:4]:
            try:
                got = arcade.query(f"SELECT count(*) as c FROM {table} WHERE {col} = :v",
                                   {"v": val})[0]["c"]
            except Exception:
                continue
            if got != n:
                bad = True
                break
        if not bad:
            continue
        stats["stale"] += 1
        if verbose:
            print(f"[schema] STALE INDEX {table}.{col} — rebuilding", flush=True)
        names = []
        # PRESERVE UNIQUENESS. This loop drops every index on the column and recreates ONE — so it
        # must know whether any of the dropped ones was UNIQUE. It previously did not look, and
        # unconditionally recreated NOTUNIQUE, which would SILENTLY DOWNGRADE a unique index into a
        # non-unique one. That matters beyond correctness: ArcadeDB refuses UPSERT without a unique
        # index (CLAUDE.md §0t), so the downgrade would break every UPSERT on the table at the next
        # build, far from this code and with no error here. `unique` is a reserved word in SQL but a
        # perfectly readable FIELD on a schema:indexes row.
        was_unique = False
        try:
            for r in arcade.query("SELECT FROM schema:indexes"):   # `unique` is a reserved word
                if r.get("typeName") != table:
                    continue
                cols = []
                for p in (r.get("properties") or []):
                    cols += [str(x) for x in p] if isinstance(p, list) else [str(p)]
                if cols == [col] and r.get("name"):
                    names.append(r["name"])
                    if r.get("unique"):
                        was_unique = True
        except Exception:
            pass
        for n in names:
            try:
                arcade.command(f"DROP INDEX `{n}`")
            except Exception:
                pass
        kind = "UNIQUE" if was_unique else "NOTUNIQUE"
        try:
            arcade.command(f"CREATE INDEX IF NOT EXISTS ON {table} ({col}) {kind}")
            stats["repaired"] += 1
        except Exception:
            stats["errors"] = stats.get("errors", 0) + 1
            if was_unique:
                # A unique rebuild can fail on data that has since acquired duplicates. Falling
                # back to NOTUNIQUE keeps the column INDEXED (queries stay fast) instead of leaving
                # it with no index at all, and says so loudly rather than pretending it worked.
                try:
                    arcade.command(f"CREATE INDEX IF NOT EXISTS ON {table} ({col}) NOTUNIQUE")
                    print(f"[schema] {table}.{col}: UNIQUE rebuild failed (duplicates?) — "
                          f"recreated NOTUNIQUE; UPSERT on this table will not work", flush=True)
                except Exception:
                    pass
    return stats


def main():
    import sys
    if "--repair" in sys.argv:
        print("repair_stale_indexes:", repair_stale_indexes())
        return
    if "--check" in sys.argv:
        mt, mi = _missing()
        print("missing types       :", mt or "(none)")
        print("missing unique idx  :", mi or "(none)")
        print("OK — schema complete" if not mt and not mi
              else "INCOMPLETE — run `python3 -m brain.schema` to provision")
    else:
        print("ensure_schema:", ensure_schema())


if __name__ == "__main__":
    main()
