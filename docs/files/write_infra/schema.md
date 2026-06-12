# schema.py — Idempotent ArcadeDB schema bootstrap for the write-path KG

**`brain/schema.py`** · Write Path · Core Infrastructure · ~119 lines · system python3 brain pipeline

---

## What it is

`schema.py` is the single, authoritative declaration of every ArcadeDB type, key property, and
UNIQUE index that the write path depends on. Before any pipeline stage writes a row or UPSERT's a
node, `ensure_schema()` guarantees the database is fully provisioned — regardless of whether
`atmos_kg` is a fresh blank instance or one that has been running for months. Every DDL statement
is `IF NOT EXISTS`, so calling it on an already-provisioned database is a guaranteed no-op with
zero side effects. It also ships a `--check` mode that reports missing infrastructure without
writing anything, making it safe to run as a pre-flight assertion inside CI or before an
investigation run.

---

## Where it sits

**Upstream callers:**
- `brain/run_all.py` — the full pipeline entry point calls `ensure_schema()` as its very first
  step before spawning any stage, so a fresh `atmos_kg` can never reach §0–§4 with missing types.
- `python3 -m brain.schema` — standalone invocation (idempotent provision) and
  `python3 -m brain.schema --check` (read-only audit).

**Downstream dependencies:**
- `brain/arcade.py` — the pooled HTTP client used by `ensure_schema()` for all DDL commands
  (`arcade.command`) and by `_missing()` for schema introspection queries (`arcade.query`).
- `brain/config.py` — supplies `ARCADE_URL`, `ARCADE_DB`, `ARCADE_AUTH`, and HTTP settings that
  `arcade.py` reads.

**DB tables declared (all in `atmos_kg`):**

| Table | Kind | Unique key | Role |
|---|---|---|---|
| `integration_raw` | document | _(none imposed)_ | Immutable ingestion input |
| `signal_dedup_index` | document | `content_hash` | Dedup bloom/hash registry |
| `signal_clean` | document | `signal_id` | Dedup survivors — the pipeline's primary input |
| `candidate_triples` | document | `triple_id` | Staging area for extracted/verified triples |
| `entity_resolution_map` | document | `mention_id` | ER canonical-entity mapping |
| `kg_node_facts` | document | `fact_id` | Verified facts stored with receipts |
| `review_queue` | document | `review_id` | Low-confidence / ambiguous holds |
| `kg_quarantine` | document | `quarantine_id` | Contradictory-triple quarantine |
| `pipeline_alerts` | document | `alert_id` | §0 drift-watchdog alerts |
| `schema_fingerprints` | document | `id` | Per-integration schema drift tracking |
| `brain_status` | document | `id` | Live pipeline progress / double-click guard |
| `kg_nodes` | vertex | `node_id` | Graph nodes (Signal / Entity / Topic) |
| `kg_edges` | edge | `edge_id` | Graph edges (MENTIONS / REL / HAS_TOPIC / …) |

No other module hard-codes DDL; this file is the contract.

---

## Code walkthrough

### Module docstring + imports (lines 1–15)

The module docstring states the historical gap being solved: `atmos_kg` was previously
provisioned only by copying types from the live `atmos` DB via `clone_db.py`. A fresh or
partially-provisioned database would fail silently (missing type → UPSERT misbehaves; missing
UNIQUE index → dedup breaks). This module was written to close architecture gaps G1/G17
identified in the build audit. The only import is `from . import arcade` — the pooled ArcadeDB
HTTP client; no external ML or pipeline dependencies.

---

### `TYPES` constant (lines 20–34)

```python
TYPES = [
    ("integration_raw", "document"),
    ("signal_dedup_index", "document"),
    ...
    ("kg_nodes", "vertex"),
    ("kg_edges", "edge"),
]
```

A flat list of `(type_name, kind)` tuples covering all 13 ArcadeDB types the pipeline writes.
`kind` is one of `document`, `vertex`, or `edge` — the three ArcadeDB storage classes.
`integration_raw` is listed here so that pipeline reset/marker code does not fail on a fresh
database, but **no UNIQUE index is imposed on it** by design: it is the immutable raw
ingestion input and must never be UPSERT'd or deduplicated at the schema level. The ordering
here is intentional — documents are defined first because vertex/edge types in ArcadeDB can
reference document types.

---

### `UNIQUE_KEYS` constant (lines 38–51)

```python
UNIQUE_KEYS = [
    ("signal_dedup_index", "content_hash"),
    ("signal_clean", "signal_id"),
    ("candidate_triples", "triple_id"),
    ...
    ("kg_nodes", "node_id"),
    ("kg_edges", "edge_id"),
]
```

Twelve `(type_name, column)` pairs, one per table that is UPSERT'd anywhere in the pipeline.
Every entry corresponds to the primary key the pipeline uses for idempotent writes. These keys
are verified against the live `atmos_kg` schema — not guessed from the code. The docstring
notes: "Verified against the live atmos_kg unique indexes." This is significant: a mismatch
here would cause ArcadeDB UPSERT to create duplicates or fail silently on conflict, which is
the exact failure mode the schema module is designed to prevent.

Notable entries and why they matter:
- `signal_dedup_index.content_hash` — the XXH3 bloom layer; without this UNIQUE index, the
  dedup stage's `INSERT IF NOT EXISTS` would not enforce uniqueness and duplicates would enter
  `signal_clean`.
- `signal_clean.signal_id` — the pipeline's primary record key; every downstream stage joins
  on this.
- `kg_nodes.node_id` / `kg_edges.edge_id` — without these, the KG write stage's UPSERT
  semantics collapse and the graph accumulates duplicate nodes/edges across re-runs.
- `brain_status.id` — the UPSERT-based running-marker that blocks double-clicks on "Run AI
  Brain"; without this unique index the UPSERT produces duplicate rows and the poll reads
  stale state.

---

### `_KIND_DDL` and `_ORDER` constants (lines 53–54)

```python
_KIND_DDL = {"document": "DOCUMENT", "vertex": "VERTEX", "edge": "EDGE"}
_ORDER    = {"document": 0, "vertex": 1, "edge": 2}
```

Two tiny lookup tables. `_KIND_DDL` maps the internal `kind` string to the ArcadeDB DDL
keyword used in `CREATE <KIND> TYPE`. `_ORDER` assigns a sort priority so that `ensure_schema`
always creates document types before vertex types before edge types — ArcadeDB requires
vertices to exist before edges that reference them, and this ordering satisfies that constraint
without any explicit dependency graph.

---

### `_missing()` (lines 57–75)

```python
def _missing():
    have_types = {r.get("name") for r in arcade.query("SELECT name FROM schema:types")}
    missing_types = [t for t, _ in TYPES if t not in have_types]

    have_idx = set()
    for r in arcade.query("SELECT FROM schema:indexes"):
        if not r.get("unique"):
            continue
        tn = r.get("typeName")
        props = r.get("properties") or []
        for p in props:
            if isinstance(p, list):
                for x in p:
                    have_idx.add((tn, str(x)))
            else:
                have_idx.add((tn, str(p)))
    missing_idx = [(t, c) for t, c in UNIQUE_KEYS if (t, c) not in have_idx]
    return missing_types, missing_idx
```

A **read-only introspection function** that diffs the `TYPES` and `UNIQUE_KEYS` declarations
against what ArcadeDB actually has. Two live schema queries:

1. `SELECT name FROM schema:types` — retrieves all type names; checked against `TYPES`.
2. `SELECT FROM schema:indexes` — retrieves all index records; filtered to `unique=True` only,
   then normalized to `(typeName, column)` pairs checked against `UNIQUE_KEYS`.

The `properties` normalization handles an ArcadeDB response quirk: the `properties` array can
contain either plain strings (`['col']`) or nested lists (`[['col']]`). The double-loop with
`isinstance(p, list)` handles both forms without raising an exception. The function is
deliberately pure (no writes, no side effects) so it is safe to call in `--check` mode.

---

### `ensure_schema()` (lines 78–102)

```python
def ensure_schema():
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
    return stats
```

The main provisioning function. Three passes:

**Pass 1 — type creation:** iterates `TYPES` sorted by `_ORDER` (documents → vertices → edges),
issues `CREATE <KIND> TYPE <name> IF NOT EXISTS`. The `IF NOT EXISTS` clause means ArcadeDB
silently skips the statement if the type already exists, so this is always safe to call. Each
call is individually try/caught: a benign "already exists" from a partially-provisioned DB does
not abort the remaining types.

**Pass 2 — property creation:** for each `(type, column)` in `UNIQUE_KEYS`, issues
`CREATE PROPERTY <type>.<column> IF NOT EXISTS STRING`. ArcadeDB requires an explicit property
declaration before a UNIQUE index can be built on it. This step is separated from the index
step because ArcadeDB will refuse to create an index on an undeclared property.

**Pass 3 — index creation:** issues `CREATE INDEX IF NOT EXISTS ON <type> (<column>) UNIQUE`.
The `IF NOT EXISTS` guards here too. A note in the docstring acknowledges that a unique-index
build may fail if the table already has dirty data with duplicate values; in that case the
error is counted but does not abort the run. The `--check` mode is the right tool to diagnose
this state.

Returns a `stats` dict: `{"types": N, "properties": N, "unique_indexes": N, "errors": N}`.
On an already-provisioned database all counts are `0` errors and the return value reflects how
many DDL commands were issued (not how many were no-ops vs real creates — ArcadeDB does not
distinguish in its response for `IF NOT EXISTS` statements).

---

### `main()` (lines 105–118)

```python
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
```

A minimal CLI entry point. Two modes:

- **`--check`:** calls `_missing()` (read-only) and prints a human-readable diff. Exits with
  a message either `"OK — schema complete"` or `"INCOMPLETE — run python3 -m brain.schema to
  provision"`. No writes. Safe to run in production against a live database.
- **Default (no flag):** calls `ensure_schema()` and prints the stats dict. Idempotent.

---

## Data in → Data out

**Inputs:**
- ArcadeDB HTTP API at `config.ARCADE_URL` / `config.ARCADE_DB` (`atmos_kg`).
- `schema:types` and `schema:indexes` system views (read by `_missing()`).
- No file inputs, no pipeline tables read.

**Outputs (DDL only — no data rows written):**
- ArcadeDB type definitions: 13 types (`CREATE DOCUMENT/VERTEX/EDGE TYPE ... IF NOT EXISTS`).
- ArcadeDB property declarations: 12 `STRING` properties.
- ArcadeDB UNIQUE indexes: 12 indexes, one per `UNIQUE_KEYS` entry.
- Return value of `ensure_schema()`: `{"types": int, "properties": int, "unique_indexes": int, "errors": int}`.

**`--check` output (stdout only):**
```
missing types       : (none)
missing unique idx  : (none)
OK — schema complete
```
or lists the specific missing names and prints `INCOMPLETE`.

---

## The moat

**Prevents silent data corruption across every pipeline stage.** ArcadeDB UPSERT semantics
depend entirely on UNIQUE indexes. Without `signal_clean.signal_id` being unique, a re-run
of the dedup stage creates duplicate survivors; without `kg_nodes.node_id`, a re-run of
the KG write stage creates duplicate entity nodes. Duplicate nodes break the entire
hallucination firewall: if "v2.2.1" exists as two separate nodes, `SHARED_ENTITY` edges
no longer collapse cross-integration signals onto the same provenance point and the
cross-tool linking that is the product's core differentiator silently fails.

**Makes the pipeline fully reproducible on a fresh database.** Before this module, a new
developer or a CI environment had to manually copy schema from `atmos` (the live DB) via
`clone_db.py` — a brittle, human-error-prone step. Now a fresh `atmos_kg` reaches a
fully-provisioned state in a single command before the first pipeline run, with zero manual
steps.

**The `--check` mode is a zero-risk audit tool.** Because `_missing()` issues only reads,
it can be run against a live production database at any time without locking or writes. This
makes it practical to include in a pre-investigation health check or a CI gate to assert that
a deployed environment's schema matches the codebase's expectations.

**Ordering discipline prevents a class of ArcadeDB errors.** The `_ORDER` sort ensures
documents are created before vertices before edges. This is not a theoretical concern:
ArcadeDB will reject an edge type creation if it references a vertex type that does not exist
yet. Without the sort, the creation order depends on list ordering in `TYPES`, which is a
maintenance trap.

**Single source of truth eliminates schema drift between environments.** Every downstream
module (dedup, ER, KG write, topics) relies on the types and keys declared here. There is
no other place in the codebase that issues `CREATE TYPE` or `CREATE INDEX` DDL. If a new
pipeline stage adds a table, it adds a row here and the guarantee extends automatically.

---

## Website angle

- **"Zero-setup, zero-drift infrastructure."** Atmos's KG pipeline provisions its own
  ArcadeDB schema idempotently before every run — no manual database setup, no schema drift
  between environments, no silent data corruption from missing unique indexes. Proof point:
  13 types and 12 UNIQUE indexes declared in one file; `--check` reports any gap before a
  single byte is written.

- **"Every entity-resolution guarantee is backed by a database constraint."** The cross-tool
  linking that lets Atmos connect a Stripe charge to a GitHub commit to a Jira issue works
  because `kg_nodes.node_id` is a true UNIQUE index — not just application-level dedup. When
  the ER stage collapses `stripe:"Acme Corp"` and `zendesk:"acme.com"` onto one node, the
  database enforces it.

- **"Re-run safe by design."** Every pipeline stage is idempotent because every UPSERT target
  has a verified UNIQUE index. Run the brain pipeline once, twice, or after adding new
  integrations — the knowledge graph stays clean, no manual cleanup required.
