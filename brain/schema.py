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
    missing_idx = [(t, c) for t, c in UNIQUE_KEYS if (t, c) not in have_idx]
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
    for t, col, kind in PROPERTIES:
        try:
            arcade.command(f"CREATE PROPERTY {t}.{col} IF NOT EXISTS {kind}")
            stats["properties"] += 1
        except Exception:
            stats["errors"] += 1
    return stats


def main():
    import sys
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
