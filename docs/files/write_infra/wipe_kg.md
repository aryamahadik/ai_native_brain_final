# wipe_kg.py — Safe, allowlist-gated wipe of all derived KG tables

**Location:** `brain/wipe_kg.py` · **Subsystem:** Write Path · Core Infrastructure · **~137 lines** · **System python3 brain pipeline** (invoked directly or by `brain/run_all.py` before a full rebuild; never from the .venv FastAPI server).

---

## What it is

`wipe_kg.py` is the pipeline's idempotent reset tool. It deletes every derived, regeneratable table produced by the write path (signal dedup index, KG nodes, KG edges, candidate triples, entity resolution map, topics, etc.) while unconditionally preserving the raw source data (`integration_raw`), integration connection metadata, and chat history. It is dry-run by default — it prints a detailed plan with live row counts for every table it would touch, and requires an explicit `--yes` flag to actually delete anything. An overlap-detection guard aborts the run immediately if a table appears in both the KEEP and WIPE sets, making it impossible for a misconfiguration to silently drop raw payloads.

---

## Where it sits

**Upstream callers:**
- `brain/run_all.py` — calls `wipe_kg.run(yes=True)` as the first stage of a full pipeline rebuild triggered by the "Run AI Brain" button (`POST /api/brain/run` in `server.py`).
- A developer running `BRAIN_DB=atmos_kg python3 -m brain.wipe_kg --yes` manually from the terminal.

**Calls:**
- `brain/arcade.py` — `arcade.count()`, `arcade.query()`, `arcade.command()` for all ArcadeDB HTTP interactions (schema introspection, DELETE VERTEX/FROM, DROP TYPE, UPDATE).
- `brain/config.py` — reads `config.ARCADE_DB` (set from the `BRAIN_DB` environment variable, default `atmos_kg`).

**Downstream effect:** after a successful wipe, all pipeline stages (§1 dedup, §2 embed/route/lanes, §2.V NLI fact-check, §2.ER entity resolution, §3 KG write, §4 topics) will find empty target tables and process every `integration_raw` payload from scratch. The `brain_status` doc is also cleared so the "running" liveness marker cannot block the next pipeline run.

**DB tables it touches:**
- Reads: `schema:types` (introspection), all KEEP/WIPE tables (row-count queries).
- Deletes: all 16 entries in the WIPE list, stray scratch types (DROP TYPE UNSAFE), `brain_status` doc.
- Mutates (does not delete): `integration_raw` — removes the pipeline processing markers (`pipeline_status`, `duplicate_of_raw_id`, `dedup_stage`, `supersedes_raw_id`) from every row so the dedup cascade will reprocess them, while leaving the original raw payloads untouched.

---

## Code walkthrough

### Module-level constants

```python
KEEP = {
    "integration_raw", "integrations", "connections", "connection_streams",
    "integration_streams", "sync_runs", "sync_run_streams", "schema_fingerprints",
    "chat_conversations", "chat_messages", "chat_context_items", "chat_thread_summaries",
    "query_log",
}
```

A Python `set` of 13 table names that are **never deleted under any circumstances**. The set covers three categories: (1) raw ingested payloads (`integration_raw`) — the ground truth that everything else is derived from; (2) integration connection and sync metadata (`integrations`, `connections`, `connection_streams`, `integration_streams`, `sync_runs`, `sync_run_streams`, `schema_fingerprints`) — the user's configured data sources; (3) chat state (`chat_conversations`, `chat_messages`, `chat_context_items`, `chat_thread_summaries`, `query_log`) — the user's investigation history.

```python
WIPE = [
    ("kg_edges", "edge"),
    ("kg_nodes", "vertex"),
    ("kg_node_facts", "doc"),
    ("kg_node_summaries", "doc"),
    ("kg_quarantine", "doc"),
    ("candidate_triples", "doc"),
    ("entity_resolution_map", "doc"),
    ("review_queue", "doc"),
    ("signal_clean", "doc"),
    ("signal_dedup_index", "doc"),
    ("pipeline_alerts", "doc"),
    ("clusters", "doc"),
    ("signal_candidate", "doc"),
    ("evidence_links", "doc"),
    ("hawkes_priors", "doc"),
    ("hypotheses", "doc"),
]
```

An ordered list of `(name, kind)` tuples covering every derived table the pipeline can produce. The `kind` field (`"edge"`, `"vertex"`, `"doc"`) controls which ArcadeDB deletion form is issued. **Order is critical:** `kg_edges` comes before `kg_nodes` because ArcadeDB vertex deletion can fail if outgoing edges still exist — edges are always cleared first. The list covers the full write-path output surface: dedup index, clean signals, all §2 lane outputs (candidate triples, entity resolution map, review queue, quarantine), §3 KG graph (nodes + edges + facts + summaries), §4 topic outputs (clusters), and auxiliary tables (pipeline alerts, signal candidates, evidence links, Hawkes priors, hypotheses).

```python
SCRATCH = ("_t_v", "_t_e", "_perf_test", "_bw_test", "_v_node", "_e_edge")
RESET_MARKER = "brain_status"
```

`SCRATCH` is a tuple of stray test-artifact type prefixes/names left from development runs. Any of these found in the live schema are dropped with `DROP TYPE ... UNSAFE`. `RESET_MARKER` is the `brain_status` document that the pipeline uses as a liveness flag; it is cleared so a crashed or stale "running" status cannot block the next invocation.

---

### `_count(t)` — safe row count

```python
def _count(t):
    try:
        return arcade.count(f"SELECT count(*) as c FROM `{t}`")
    except arcade.ArcadeError:
        return None
```

Wraps `arcade.count()` in a try/except so that tables which do not exist in the current database (e.g., a fresh install that has never run the pipeline) return `None` instead of crashing. The caller uses `None` to filter out absent tables from the display and from the wipe plan — you can only clear what actually exists.

---

### `_all_types()` — schema introspection

```python
def _all_types():
    try:
        return {r.get("name") for r in arcade.query("SELECT name FROM schema:types") if r.get("name")}
    except arcade.ArcadeError:
        return set()
```

Queries ArcadeDB's built-in `schema:types` virtual table to enumerate every type currently defined in the database. Returns a set of names, or an empty set if the query fails (graceful degradation for an empty/offline DB). This is the input to the UNKNOWN-type detection logic.

---

### `run(yes=False)` — the main entry point

**Signature:** `run(yes: bool = False) -> dict`

This is the single function that performs (or simulates) the wipe. It has four phases: safety checks, dry-run report, live wipe, and confirmation print.

**Phase 1 — Safety checks:**

```python
wipe_names = {t for t, _ in WIPE}
overlap = KEEP & wipe_names
if overlap:
    raise SystemExit(f"REFUSING: keep/wipe overlap {overlap}")
```

Computes the set intersection of KEEP and WIPE. If any table name appears in both, the function raises `SystemExit` immediately — the process exits with an error message and does nothing to the database. This guard runs on every invocation, including dry-runs, so a developer mistake in the constant definitions is caught before any harm can occur.

**Phase 2 — Unknown-type detection:**

```python
present = _all_types()
unknown = present - KEEP - wipe_names - set(SCRATCH) - {RESET_MARKER}
```

Computes the set of table names that exist in the live DB but appear in none of the known categories. Unknown types are printed with a warning and left completely untouched. This implements the stated safety doctrine: "a new table can never be silently deleted." Any future table added to the schema — by a new pipeline stage, a developer experiment, or an external tool — will surface as UNKNOWN rather than being accidentally wiped.

**Phase 3 — Dry-run report:**

```python
print(f"target database: {db}    (mode: {'WIPE' if yes else 'dry-run'})")
```

Prints a three-section report:
1. **KEEP** — every preserved table with its current row count (absent tables silently omitted).
2. **WIPE** — every table in the ordered WIPE list that actually exists in the DB, with its row count and whether it "would clear" or "-> clearing".
3. **DROP** (conditional) — stray scratch types found in the schema.
4. **UNKNOWN** (conditional) — any table that was not recognized.

The plan is built as:

```python
plan = [(t, kind, _count(t)) for t, kind in WIPE]
plan = [(t, kind, c) for t, kind, c in plan if c is not None]
```

Only tables that actually exist (non-None count) enter the execution plan.

When `yes=False`:

```python
print("\n[dry-run] Nothing was deleted. Re-run with --yes to wipe.")
return {"db": db, "dry_run": True, "would_wipe": [t for t, _, _ in plan], "unknown": sorted(unknown)}
```

Returns a summary dict and exits without touching the DB.

**Phase 4 — Live wipe (only when `yes=True`):**

```python
for t, kind, _c in plan:
    if kind == "vertex":
        arcade.command(f"DELETE VERTEX FROM `{t}`")
    else:
        arcade.command(f"DELETE FROM `{t}`")
```

Iterates through the ordered plan. ArcadeDB requires `DELETE VERTEX FROM` for vertex types and `DELETE FROM` for edge and document types. The distinction matters because ArcadeDB's graph engine tracks vertex connectivity — using the wrong form on a vertex type can leave orphaned edge references.

```python
for t in drop:
    try:
        arcade.command(f"DROP TYPE `{t}` UNSAFE")
    except arcade.ArcadeError:
        pass
```

Drops stray scratch types with `UNSAFE` (which bypasses ArcadeDB's "type has records" safety check, necessary because test tables may contain leftover data). Errors here are silently ignored since scratch cleanup is best-effort.

```python
arcade.command("UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, "
               "dedup_stage, supersedes_raw_id")
```

A targeted UPDATE — not a DELETE — on `integration_raw`. This removes only the pipeline processing markers (the fields written by the §1 dedup cascade) from every raw row, resetting them to "unprocessed" status so the next pipeline run will re-examine every payload. The original `payload`, `integration`, `stream`, `external_id`, and all other source fields are never touched. This is the strict boundary between "your data" and "our derived state."

```python
try:
    arcade.command(f"DELETE FROM `{RESET_MARKER}`")
except arcade.ArcadeError:
    pass
```

Clears the `brain_status` document. Errors are swallowed because the table may not exist on a first-time setup.

**Phase 5 — Confirmation:**

```python
raw = _count("integration_raw")
print(f"\nWIPED {len(plan)} derived tables in {db}. Preserved: integration_raw "
      f"({raw} payloads), connections, chats. Now run 'Run AI Brain' ...")
return {"db": db, "wiped": [t for t, _, _ in plan], "raw_preserved": raw}
```

Prints a human-readable confirmation with the count of preserved raw payloads and returns a structured dict.

---

### `main()` — CLI entry point

```python
def main():
    ap = argparse.ArgumentParser(...)
    ap.add_argument("--yes", action="store_true", ...)
    args = ap.parse_args()
    run(yes=args.yes)
```

Standard argparse wrapper. The single `--yes` flag is the only argument. Invoked via `python3 -m brain.wipe_kg [--yes]`.

---

## Data in → Data out

**Inputs:**
- `BRAIN_DB` environment variable (default `atmos_kg`) → selects the ArcadeDB database to operate on.
- `--yes` CLI flag → controls dry-run vs live execution.
- ArcadeDB `schema:types` → live list of all defined types.
- Row counts from every KEEP and WIPE table via `SELECT count(*) as c FROM`.

**Outputs (dry-run, `yes=False`):**
- Stdout: formatted plan showing KEEP counts, WIPE counts with "(would clear)" annotations, DROP list, UNKNOWN list.
- Return value: `{"db": str, "dry_run": True, "would_wipe": [str, ...], "unknown": [str, ...]}`.
- DB: unchanged.

**Outputs (live wipe, `yes=True`):**
- Stdout: same plan with "-> clearing" annotations, then final confirmation line with preserved raw count.
- Return value: `{"db": str, "wiped": [str, ...], "raw_preserved": int}`.
- DB mutations:
  - `DELETE VERTEX FROM kg_nodes` — all KG entity and signal vertices gone.
  - `DELETE FROM kg_edges` — all KG edges gone.
  - `DELETE FROM` on 14 document tables (kg_node_facts, kg_node_summaries, kg_quarantine, candidate_triples, entity_resolution_map, review_queue, signal_clean, signal_dedup_index, pipeline_alerts, clusters, signal_candidate, evidence_links, hawkes_priors, hypotheses).
  - `DROP TYPE ... UNSAFE` for any stray scratch types found.
  - `UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, dedup_stage, supersedes_raw_id` — strips dedup markers from all raw rows.
  - `DELETE FROM brain_status` — clears the pipeline liveness flag.

---

## The moat

**Explicit allowlist as the anti-data-loss firewall.** The KEEP set is not a blacklist of things to protect by exception — it is the affirmative list of everything that must never be touched. The UNKNOWN category is what makes this strong: any table that exists in the live DB but does not appear on either the KEEP or WIPE list is reported and left untouched. A developer adding a new pipeline stage, a future integration type, or an experimental table will never have it silently wiped on the next rebuild. In a system where the raw payloads from 18 integrations are the ground truth that the entire KG is derived from, silent data loss would be catastrophic and irreversible (re-ingestion from the live APIs is expensive and rate-limited). The overlap guard (`KEEP & wipe_names`) adds a second line of defense: a copy-paste error in the constant definitions is caught before execution, not after.

**Surgical field removal, not row deletion, on raw payloads.** The `UPDATE integration_raw REMOVE pipeline_status, ...` pattern is a deliberate choice over a simpler "wipe and re-ingest" approach. It resets only the pipeline's own bookkeeping columns while leaving every byte of the original payload intact. This means a rebuild is always possible from the data already in the DB, with no round-trip to the upstream API, no rate-limit exposure, and no risk of the source data changing between the wipe and the re-ingest.

**Deterministic KG rebuild prerequisite.** The system's anti-hallucination design relies on the KG being rebuilt cleanly and idempotently — every fact, edge, and entity must have a provenance chain traceable to a specific raw payload and text span. If stale derived state persisted across runs (e.g., an entity node from a previous schema version co-existing with new nodes), provenance chains would become ambiguous and the NLI fact-check would operate on corrupted evidence. `wipe_kg.py` is what makes "run the pipeline again and get a clean, consistent KG" a safe operation rather than an additive append that compounds errors.

**Edge-before-vertex ordering in WIPE.** `kg_edges` appears before `kg_nodes` in the list. ArcadeDB's graph engine may refuse to delete a vertex that still has connected edges, or may leave orphaned edge references if vertex deletion cascades inconsistently. The ordered list encodes this constraint explicitly in the constant definition rather than relying on caller discipline.

**Dry-run as the default.** Because the tool defaults to a no-op preview and requires `--yes` to do anything, the row-count preview serves as a live audit of the DB state before every rebuild. A developer can run `python3 -m brain.wipe_kg` at any time to see exactly how many signals, entities, triples, and topic nodes exist in the current KG without any risk of data loss.

---

## Website angle

- **"Your raw data is never touched."** The pipeline's reset tool operates on a strict two-tier model: raw integration payloads and chat history are in a protected KEEP set and cannot be cleared regardless of how the reset is invoked; only derived, regeneratable state is wiped. Any unknown table is reported and left intact — accidental data loss from a new schema addition is structurally impossible.

- **"Clean-slate rebuilds, not additive error accumulation."** Because every derived table is cleared before a full pipeline run, the KG is always rebuilt from first principles — no stale entity merges, no contradictory fact fragments, no leftover triples from a previous schema version. The result is a provenance chain that is always consistent and auditable, which is what makes the hallucination firewall reliable.

- **"Dry-run previews with live row counts."** Before any data is deleted, the tool prints a table-by-table breakdown of exactly what exists and what would be cleared. Operations teams can audit the current KG state at any time, with zero risk, using a single command.
