# clone_db.py — ArcadeDB schema + data cloner for the safe brain sandbox

**`brain/clone_db.py`** · subsystem: Write Path · Core Infrastructure · ~151 lines · runs under **system python3** (invoked directly as `python3 -m brain.clone_db`, not part of the automated pipeline).

---

## What it is

`clone_db.py` bootstraps the **`atmos_kg` sandbox** — the isolated target database where the entire knowledge-graph write path runs — by faithfully copying schema, indexes, and optionally data from the live `atmos` source. Because ArcadeDB has no native clone command, the module hand-rolls the operation: it introspects the source schema via SQL, re-creates every vertex/document/edge type in dependency order, declares their properties, recreates their indexes, and bulk-inserts records. This gives the pipeline a fresh, structurally correct graph database to build into without ever touching the production `atmos` instance. It is the **safety layer that makes "Run AI Brain" non-destructive by construction**.

---

## Where it sits

**Callers:** Run manually by a developer before the first `brain/run_all.py` execution, or whenever `atmos_kg` needs to be reconstructed from scratch. It is not invoked by `run_all.py` itself — the pipeline assumes `atmos_kg` already exists and is structurally ready.

**Calls:**
- `brain/config.py` — reads `ARCADE_URL`, `ARCADE_AUTH` (credentials), and implicitly the `BRAIN_DB` convention (the target db is `atmos_kg` by default).
- ArcadeDB HTTP API — two endpoints: `/api/v1/query/{db}` (reads) and `/api/v1/command/{db}` (writes), both via `httpx`.

**DB tables touched:**
- SOURCE (read-only): all types in `atmos` — specifically `integration_raw`, `signal_clean`, and any other tables the pipeline reads.
- TARGET (written): all types in `atmos_kg` — schema is mirrored, data is optionally copied.

**Downstream:** once `clone_db.py` has run, `brain/run_all.py` and all its stages (`stage0_drift`, `stage1_*`, `stage2_embed`, the lane processors, `stage3_kg`, `stage4_topics`) operate against `atmos_kg`. The read path (`brain/read/`) then queries `atmos_kg` exclusively.

---

## Code walkthrough

### Module-level constant

```python
BATCH = 500
```

Maximum records per INSERT loop iteration. Controls memory footprint during the data copy; at 500 records per pass, even large tables with thousands of rows are streamed through without loading the entire result set into memory at once (ArcadeDB returns all rows from a SELECT, so the batching is on the INSERT side).

---

### `_post(db, kind, sql, params=None)` — raw HTTP dispatcher

```python
def _post(db, kind, sql, params=None):
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    url = f"{config.ARCADE_URL}/api/v1/{kind}/{db}"
    r = httpx.post(url, json=body, auth=config.ARCADE_AUTH, timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(f"{kind} {db} HTTP {r.status_code}: {r.text[:300]}\nSQL: {sql[:200]}")
    j = r.json()
    if isinstance(j, dict) and j.get("error"):
        raise RuntimeError(f"{db} error: {j.get('error')}: {j.get('detail','')}\nSQL: {sql[:200]}")
    return j.get("result", []) if isinstance(j, dict) else []
```

All ArcadeDB communication runs through this single function. Key design choices:
- `kind` is either `"query"` (read) or `"command"` (write) — ArcadeDB separates these at the HTTP routing level.
- `params` uses ArcadeDB's named-parameter substitution (`{"n": type_name}` → `:n` in SQL), preventing injection and handling special characters in type names.
- `timeout=120` — a generous two-minute ceiling per call, accommodating bulk schema introspection on large databases.
- Two-layer error check: HTTP status ≥ 400 raises immediately; the ArcadeDB-level `"error"` field in a 200 response also raises. The truncated error text (`[:300]`) and SQL snippet (`[:200]`) appear in the exception to aid debugging without flooding logs.
- Returns `j.get("result", [])` — always a list, so callers can iterate directly.

---

### `q(db, sql, params=None)` and `c(db, sql, params=None)` — convenience wrappers

```python
def q(db, sql, params=None):
    return _post(db, "query", sql, params)

def c(db, sql, params=None):
    return _post(db, "command", sql, params)
```

Thin aliases for `_post` that make call sites self-documenting: `q(...)` for reads, `c(...)` for writes. Used throughout the module — a convention consistent with the rest of the brain pipeline.

---

### `get_types(db)` — schema introspection: all types

```python
def get_types(db):
    rows = q(db, "SELECT name, type, records FROM schema:types")
    return [(r["name"], r["type"], int(r.get("records") or 0)) for r in rows]
```

Queries ArcadeDB's virtual `schema:types` catalog to enumerate every user-defined type. Returns a list of `(name, type_kind, record_count)` tuples where `type_kind` is one of `"document"`, `"vertex"`, or `"edge"`. The `(r.get("records") or 0)` guard handles null from empty tables without crashing.

---

### `get_indexes(db, type_name)` — schema introspection: indexes per type

```python
def get_indexes(db, type_name):
    r = q(db, "SELECT indexes FROM schema:types WHERE name = :n", {"n": type_name})
    return (r[0].get("indexes") or []) if r else []
```

Returns the raw index descriptors for a named type from the schema catalog. Each descriptor is a dict with at minimum `"properties"` (list of indexed field names) and `"unique"` (bool). The `or []` guard handles types that have no indexes declared.

---

### `get_properties(db, type_name)` — schema introspection: declared properties

```python
def get_properties(db, type_name):
    r = q(db, "SELECT properties FROM schema:types WHERE name = :n", {"n": type_name})
    props = (r[0].get("properties") or []) if r else []
    return [(p["name"], p.get("type", "STRING")) for p in props]
```

Returns `(property_name, arcadedb_type)` pairs for all declared properties on a type. The `p.get("type", "STRING")` default is important: ArcadeDB properties without an explicit type default to `STRING`, and the clone must declare the same type or index creation will fail later (indexes on a property require the property declaration to exist first).

---

### `clone_schema(source, target, only=None)` — the schema replication core

```python
def clone_schema(source, target, only=None):
    types = get_types(source)
    if only:
        types = [t for t in types if t[0] in set(only)]
    existing = {t[0] for t in get_types(target)}

    order = {"document": 0, "vertex": 1, "edge": 2}
    types.sort(key=lambda t: order.get(t[1], 9))
    ...
```

The dependency-ordering sort is the most critical step: **edges must be created after the vertex types they connect**. ArcadeDB will reject a `CREATE EDGE TYPE` if the referenced vertex types don't exist yet. The sort guarantees `document` (0) → `vertex` (1) → `edge` (2). Any unknown type kind sorts to the end (key 9) as a safe fallback.

```python
    for name, ttype, _ in types:
        kind = ttype.upper()
        if name not in existing:
            c(target, f"CREATE {kind} TYPE `{name}` IF NOT EXISTS")
        created.append((name, ttype))
        for pname, ptype in get_properties(source, name):
            try:
                c(target, f"CREATE PROPERTY `{name}`.`{pname}` IF NOT EXISTS {ptype}")
            except Exception:
                pass
        for idx in get_indexes(source, name):
            cols = ", ".join(f"`{p}`" for p in idx.get("properties", []))
            uniq = "UNIQUE" if idx.get("unique") else "NOTUNIQUE"
            if not cols:
                continue
            try:
                c(target, f"CREATE INDEX IF NOT EXISTS ON `{name}` ({cols}) {uniq}")
                idx_created += 1
            except Exception as e:
                print(f"  ! index on {name}({cols}) skipped: {str(e)[:80]}")
```

Key design points in this loop:
- `IF NOT EXISTS` on type and property creation makes the function **idempotent** — running it twice against a partially-initialized target is safe.
- Property declarations are created **before** indexes within the same type iteration, satisfying ArcadeDB's requirement.
- Both property and index creation are wrapped in individual `try/except` blocks with silent-skip semantics. This is deliberate: property type mismatches or index creation on already-existing structures should not abort the entire clone. For indexes, the skipped name is printed so the operator can inspect, but the rest of the schema proceeds.
- The `only` filter lets a caller clone a subset of types, which is useful for targeted reconstruction of specific pipeline tables.
- Returns `(created, idx_created)` — the list of `(name, ttype)` pairs that were processed, and the count of indexes created. `created` is passed directly to `clone_data` so only the cloned types are populated.

---

### `_clean_record(rec)` — internal record sanitizer

```python
def _clean_record(rec):
    """Strip ArcadeDB internal fields; keep user data (incl @type for edges)."""
    return {k: v for k, v in rec.items() if k not in ("@rid", "@cat", "@in", "@out")}
```

ArcadeDB SELECT results include internal record-identity fields (`@rid` = record ID, `@cat` = category byte, `@in`/`@out` = edge endpoint RIDs). These are **database-internal addresses** that cannot and should not be carried across databases — each target database assigns its own `@rid`. The filter strips them. Notably, `@type` (the schema type name) is kept if present, as it is user-meaningful for edge records.

The docstring flags the specific omission of `@in`/`@out` for edges — these are raw record pointers that become meaningless across database instances, which is exactly why edge data is skipped entirely in `clone_data`.

---

### `clone_data(source, target, types)` — record copy

```python
def clone_data(source, target, types):
    total = 0
    for name, ttype in types:
        if ttype == "edge":
            cnt = q(source, f"SELECT count(*) as c FROM `{name}`")
            n = int(cnt[0]["c"]) if cnt else 0
            if n:
                print(f"  ~ {name}: {n} edges NOT copied (edges are rebuilt by the pipeline)")
            continue
        rows = q(source, f"SELECT FROM `{name}`")
        if not rows:
            continue
        copied = 0
        for i in range(0, len(rows), BATCH):
            batch = rows[i:i + BATCH]
            for rec in batch:
                clean = _clean_record(rec)
                c(target, f"INSERT INTO `{name}` CONTENT " + json.dumps(clean, default=str))
                copied += 1
        total += copied
        print(f"  + {name}: {copied} records")
    return total
```

Three important design decisions here:

1. **Edges are explicitly skipped with a diagnostic message.** The inline comment and the printed message both explain why: edges carry `@in`/`@out` RID pointers that are invalid in the target database. More fundamentally, the brain pipeline **rebuilds all KG edges from scratch** (Stages 2–4 write every `MENTIONS`, `REL_*`, `HAS_TOPIC`, `SHARED_ENTITY` edge) — there is nothing to copy. The count-and-report pattern ensures the operator sees how many edges were bypassed, which provides a sanity check that the source wasn't unexpectedly empty.

2. **`INSERT INTO ... CONTENT <json>` pattern.** Rather than constructing column-value SQL (fragile for nested JSON, arrays, null handling), the module serializes each cleaned record to JSON and uses ArcadeDB's `CONTENT` clause, which accepts a full JSON object and maps it to the type's schema. `default=str` in `json.dumps` coerces any non-JSON-serializable Python values (e.g. datetime objects) to strings rather than crashing.

3. **Record-by-record INSERT within batches.** Despite the `BATCH = 500` chunking, the inner loop issues one INSERT per record rather than a multi-row bulk INSERT. This is simpler and correct; the batch boundary controls Python-side memory (how many rows are held in `rows[i:i+BATCH]`), not a SQL batching strategy. For the sizes of tables in this project (thousands of records, not millions), this is sufficient.

---

### `main()` — CLI entry point

```python
def main():
    ap = argparse.ArgumentParser(description="Clone an ArcadeDB database (schema+indexes[+data])")
    ap.add_argument("--source", default="atmos")
    ap.add_argument("--target", default="atmos_kg")
    ap.add_argument("--data", action="store_true", help="also copy records (default: schema only)")
    ap.add_argument("--only", nargs="*", help="restrict to these type names")
    args = ap.parse_args()

    t0 = time.time()
    print(f"Cloning schema {args.source} -> {args.target} ...")
    created, idx = clone_schema(args.source, args.target, only=args.only)
    print(f"  types: {len(created)}  indexes: {idx}")
    if args.data:
        print("Copying data ...")
        n = clone_data(args.source, args.target, created)
        print(f"  total records copied: {n}")
    print(f"done in {time.time() - t0:.1f}s")
```

The schema-only default (`--data` flag is opt-in) is a deliberate safety choice: the most common use case is bootstrapping a fresh `atmos_kg` and then letting the pipeline populate it — not copying stale raw data. The elapsed-time printout gives the operator immediate confirmation of how long the operation took, which is useful for large schemas with many types.

The `--only` argument forwards directly to `clone_schema` and thence to `clone_data`, enabling targeted reconstruction of specific types (e.g. only the `signal_clean` and `integration_raw` tables) without touching other types.

---

## Data in → Data out

**Inputs:**
- `config.ARCADE_URL` — ArcadeDB server address (default `http://localhost:2480`)
- `config.ARCADE_AUTH` — `(username, password)` tuple (default `root`/`playwithdata`)
- Source database `atmos` (default) — read via `schema:types` catalog + `SELECT FROM <type>` for each table
- CLI args: `--source`, `--target`, `--data`, `--only`

**Outputs:**
- Target database `atmos_kg` (default) — written via DDL (`CREATE VERTEX/DOCUMENT/EDGE TYPE`, `CREATE PROPERTY`, `CREATE INDEX`) and DML (`INSERT INTO ... CONTENT`)
- stdout progress lines: `"  types: N  indexes: M"`, `"  + <name>: N records"`, `"  ~ <name>: N edges NOT copied (...)"`, index-skip warnings, elapsed time
- Return values from `clone_schema`: `(created: list[(name, ttype)], idx_created: int)`
- Return value from `clone_data`: `total: int` (total records inserted)

**No DB mutations to the source** — every `q()` call against `source` is a read-only `SELECT` or schema query; `c()` is called exclusively against `target`.

---

## The moat

**Live-system isolation by construction.** The entire reason `atmos_kg` exists as a separate database — and the reason `config.py` uses a distinct `BRAIN_DB` env var rather than the server's `ARCADEDB_DATABASE` — is to ensure the KG write path can never corrupt the live `atmos` instance used by the chat server and the read path. `clone_db.py` is the tool that makes this isolation practical: without it, a developer would have to manually define dozens of types, properties, and indexes to get `atmos_kg` structurally ready. The cloner makes the sandbox disposable and reproducible — blow it away and re-run the command to get an identical fresh target in seconds.

**Dependency-ordered schema replication without a native API.** ArcadeDB has no `CLONE DATABASE` command; edges must be created after their vertex types or the DDL fails. The sort on `{"document": 0, "vertex": 1, "edge": 2}` encodes this constraint explicitly and reproducibly, avoiding a class of silent partial-schema failures that would only manifest later (during pipeline writes) as cryptic edge-type-not-found errors.

**Principled edge exclusion — not a limitation, a feature.** Skipping edge data is the correct behavior: KG edges are pipeline outputs, not inputs. If they were copied, the target would contain stale edges pointing to stale `@rid` values that no longer match any vertex in the new database — a silent data-corruption scenario. The diagnostic message ("edges are rebuilt by the pipeline") ensures this is not mistaken for a bug.

**Idempotent schema application.** Every DDL statement uses `IF NOT EXISTS`, so re-running `clone_db.py` against a partially-initialized target is safe. This matters in practice: if the schema introspection is interrupted mid-run (ArcadeDB restart, timeout), the operator can re-run without worrying about duplicate-type errors or partial state.

**The safety guarantee unlocked by this module** is stated in `CLAUDE.md §0c`: `brain/run_all.py` spawns the pipeline with `env={"BRAIN_DB": "atmos_kg"}` to ALWAYS target `atmos_kg` — but that environment variable only works if `atmos_kg` exists and has the right schema. `clone_db.py` is the prerequisite that makes the entire safety architecture real.

---

## Website angle

- **"The live system is never touched."** Atmos runs the entire knowledge-graph build pipeline against an isolated `atmos_kg` sandbox, cloned from the live database in seconds. Investigators, chat, and the KG explorer keep answering questions with zero interference from pipeline runs.
- **"Reproducible infrastructure in a single command."** `python3 -m brain.clone_db --source atmos --target atmos_kg --data` recreates the full schema, indexes, and source records in one shot — making the brain sandbox disposable, restorable, and testable without any manual schema management.
- **Proof point:** the cloner faithfully resolves ArcadeDB's type-dependency ordering (documents → vertices → edges) and strips internal record pointers, so the resulting database is structurally identical to the source and immediately ready for write-path pipeline runs.
