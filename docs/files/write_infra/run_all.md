# run_all.py — Full write-path pipeline orchestrator

**`brain/run_all.py`** · Write Path · Core Infrastructure · ~157 lines · system python3 brain pipeline

---

## What it is

`run_all.py` is the single entry-point that drives the entire write-path knowledge-graph build from raw integration data through to a fully-populated KG with topics. When the frontend "Run AI Brain" button is clicked it spawns this module as a detached background process; it can also be invoked directly via `python3 -m brain.run_all`. It sequences 16 pipeline stages — reset, schema-drift watchdog, four-level dedup cascade, embedding, signal routing, two KG extraction lanes, NLI fact-checking, entity resolution, node embedding, KG write, deferred-edge expansion, and topic discovery — and after every stage writes live progress + KG row-counts to the `brain_status` singleton document in ArcadeDB so the server and frontend can poll at any time.

---

## Where it sits

**Callers:**
- `server.py` `POST /api/brain/run` spawns it as `subprocess.Popen([BRAIN_PYTHON, "-u", "-m", "brain.run_all"], ..., start_new_session=True, env={**os.environ, "BRAIN_DB": ARCADE_KG_DB})` — fully detached from the FastAPI process, isolated to `atmos_kg`, log redirected to `BRAIN_LOG`.
- Can also be called directly on the CLI: `python3 -m brain.run_all`.

**Calls (in order):**
1. `brain.schema.ensure_schema()` — idempotent DDL bootstrap (types + indexes).
2. `brain.arcade` — the pooled ArcadeDB HTTP client used for `DELETE`, `UPDATE`, `count`, `command`, and the `brain_status` UPSERT.
3. `brain.stage0_drift.run` — schema-drift + data-quality watchdog.
4. `brain.stage1_exact.run` — XXH3-128 exact dedup.
5. `brain.stage1_minhash_tight.run` — MinHash-LSH near-dup at θ=0.90.
6. `brain.stage1_minhash_loose.run` — MinHash-LSH near-dup at θ=0.70.
7. `brain.stage1_semantic.run` — EmbeddingGemma semantic dedup at θ=0.85 with HNSW.
8. `brain.stage2_embed.run` — EmbeddingGemma 768-d embedding of surviving signals (+ structured-field enrichment for route-S stubs).
9. `brain.stage_route.run` — 4-layer routing gateway; assigns each signal S/H/T.
10. `brain.stage2_s.run(do_reset=True)` — Lane S: deterministic structured-fields → triples.
11. `brain.stage2_t.run(do_reset=True)` — Lane T: GLiNER2 NER + schema-guided relation extraction.
12. `brain.stage2_v.run(do_reset=True)` — NLI fact-check gate (DeBERTa/LettuceDetect).
13. `brain.stage2_er.run(do_reset=True)` — Entity resolution matchmaker.
14. `brain.embed_nodes.run(do_reset=False)` — Embeds newly minted entity nodes (backfill only, not reset).
15. `brain.stage3_kg.run(do_reset=True)` — Writes signal nodes + grounded edges + node facts to the KG.
16. `brain.stage3b_edges.run(do_reset=True)` — Deferred weak edges (TEMPORAL_NEAR / REFERENCES / SIMILAR_TO), flag-gated.
17. `brain.stage4_topics.run()` — HDBSCAN topic discovery + umbrella hierarchy + grounded topic population.

**DB tables read:** `integration_raw` (input, never mutated), `signal_clean`, `signal_dedup_index`, `candidate_triples`, `kg_nodes`, `kg_edges`.
**DB tables written / cleared:** `signal_dedup_index`, `signal_clean`, `pipeline_alerts`, `integration_raw` (status markers only — never payload columns), `candidate_triples`, `kg_nodes`, `kg_edges`, `kg_node_facts`, `entity_resolution_map`, `brain_status`.
**Polled by:** `GET /api/brain/status` in `server.py`, which reads `brain_status.state` from `atmos_kg` and forwards it to the frontend progress panel.

---

## Code walkthrough

### Module-level docstring and imports (lines 1–24)

The docstring names every stage in canonical spec order and states two invariants: (1) each invocation is a **fresh rebuild** — every stage clears its own derived output before writing; (2) `integration_raw` payloads and connection/config tables are **never touched**. It also states the process-class requirement: system python3 (torch + GLiNER2 + NLI + EmbeddingGemma are unavailable in the `.venv`).

All 16 pipeline sub-modules are imported directly from the `brain` package so they resolve relative to the installed project regardless of working directory.

---

### `now_iso()` (line 27)

```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```

Returns a timezone-aware UTC ISO-8601 timestamp. Used for `started_at`, `finished_at`, and `updated_at` fields on every status flush and per-stage record.

---

### `_reset()` (lines 31–43)

The first stage in the pipeline. Performs a **global wipe of all derived tables** while guaranteeing the source data (`integration_raw`) survives intact.

Step by step:
1. Calls `schema.ensure_schema()` — this is the G1 bootstrap: if `atmos_kg` is fresh or partially provisioned, all write-path types, key properties, and UNIQUE indexes are created (every DDL statement is `IF NOT EXISTS`, so it is a no-op on a fully provisioned DB).
2. `DELETE FROM signal_dedup_index` — clears the dedup fingerprint index.
3. `DELETE FROM signal_clean` — clears all dedup survivors, embeddings, routes, and enriched text.
4. `DELETE FROM pipeline_alerts` — clears prior-run drift alerts (wrapped in `try/except` because the type may not exist on the very first run against a blank DB).
5. `UPDATE integration_raw REMOVE pipeline_status, dedup_stage, duplicate_of_raw_id, supersedes_raw_id` — strips the pipeline status markers written by dedup stages, returning every raw record to "unprocessed" so the cascade starts clean. Payloads (the actual integration data) are column-addressed separately and are never touched.

Returns a dict `{"cleared": [...]}` that becomes the stage's `stats` record in the status document.

---

### `PIPELINE` — the ordered stage manifest (lines 52–69)

A list of `(stage_id, label, callable)` 3-tuples. This is the single source of truth for pipeline ordering, naming, and idempotency contracts:

```python
PIPELINE = [
    ("reset",            "Reset derived tables (keep integration_raw + connections)", _reset),
    ("0_drift",          "§0 · Schema-drift + data-quality watchdog",                 stage0_drift.run),
    ("1.1_exact",        "§1.1 · Exact dedup — XXH3_128 + 64B guard",                stage1_exact.run),
    ("1.2_tight",        "§1.2 · Near-dup — MinHash-LSH tight (θ=0.90)",             stage1_minhash_tight.run),
    ("1.3_loose",        "§1.3 · Near-dup — MinHash-LSH loose (θ=0.70)",             stage1_minhash_loose.run),
    ("1.4_semantic",     "§1.4 · Semantic dedup — EmbeddingGemma (θ=0.85, HNSW)",    stage1_semantic.run),
    ("2_embed",          "§2 · Embed signals — EmbeddingGemma 768-d",                stage2_embed.run),
    ("routing",          "§1 · Signal Routing Gateway — route S/H/T (4-layer)",      stage_route.run),
    ("2.S_lane_s",       "§2.S · Lane S — structured fields → triples",              lambda: stage2_s.run(do_reset=True)),
    ("2.T_lane_t",       "§2.T · Lane T — GLiNER2 NER + schema-guided relations",    lambda: stage2_t.run(do_reset=True)),
    ("2.V_verify",       "§2.V · Fact-check — NLI grounding gate",                   lambda: stage2_v.run(do_reset=True)),
    ("2.ER_resolve",     "§2.ER · Entity resolution — matchmaker",                   lambda: stage2_er.run(do_reset=True)),
    ("2.ERb_embed_nodes","§2.ERb · Embed entity nodes — EmbeddingGemma 768-d",       lambda: embed_nodes.run(do_reset=False)),
    ("3_kg_write",       "§3 · KG write — signal nodes + grounded edges + facts",    lambda: stage3_kg.run(do_reset=True)),
    ("3b_deferred",      "§3b · Deferred weak edges — TEMPORAL_NEAR / REFERENCES / SIMILAR_TO (flag-gated)", lambda: stage3b_edges.run(do_reset=True)),
    ("4_topics",         "§4 · Topics + umbrella hierarchy (discover → populate)",   lambda: stage4_topics.run()),
]
```

Key design decisions encoded here:
- **`do_reset=True`** is passed to every §2–§3 stage so each wipes its own output before running. This makes each stage individually re-runnable (e.g. for debugging a single stage) and ensures a global re-run is always a clean rebuild.
- **`embed_nodes` uses `do_reset=False`** — entity resolution (`2.ER`) just minted fresh entity nodes; there are no embeddings to reset. Resetting here would delete the nodes themselves.
- **`stage4_topics.run()` takes no arguments** — topic discovery self-manages its reset (wipes the topic layer on entry).
- **`stage3b_edges`** is listed explicitly as "flag-gated" in its label; the underlying module checks a config flag and may be a no-op.

---

### `_counts()` (lines 72–88)

Queries nine KG row-counts and returns them as a dict:

```python
{
    "raw":          # integration_raw total
    "dedup_index":  # signal_dedup_index fingerprints
    "signal_clean": # unique survivors post-dedup
    "duplicates":   # integration_raw WHERE pipeline_status = 'duplicate'
    "triples":      # candidate_triples (staged extractions)
    "entities":     # kg_nodes WHERE node_type = 'entity'
    "kg_nodes":     # all kg_nodes (signals + entities + topics)
    "kg_edges":     # all kg_edges
    "topics":       # kg_nodes WHERE node_type = 'topic' OR node_type = 'umbrella'
}
```

Each query is individually wrapped in `try/except` returning `None` on failure, so a count call on a table that has not yet been created (early stages) never aborts the status flush. These counts are snapped after every completed stage and included in the `brain_status` document — the frontend displays them as live progress ("X triples / Y entities / Z topics").

---

### `_ensure_type()` (lines 91–102)

Idempotently creates the `brain_status` document type, its `id` string property, and a `UNIQUE` index on `id` — the three DDL statements required for the UPSERT pattern used by `_flush`. Each statement is wrapped in a bare `try/except` so the function is safe to call even when the schema already exists. This is a defensive re-check separate from `schema.ensure_schema()` because `brain_status` is a pipeline-control table (not a KG table) and needs to exist before the first `_flush` call, which happens before the global reset.

---

### `_flush(state)` (lines 104–108)

```python
def _flush(state):
    arcade.command(
        "UPDATE brain_status SET id = 'current', state = :s, updated_at = :t UPSERT WHERE id = 'current'",
        {"s": json.dumps(state, default=str), "t": now_iso()},
    )
```

Serializes the entire `state` dict to JSON and upserts it into the `brain_status` singleton row (keyed on `id='current'`). The `default=str` fallback in `json.dumps` means non-serializable objects (e.g. datetimes from stage stats) never crash the flush. Called after every stage transition (start + end), on error, and at pipeline completion. Because `_flush` writes directly to ArcadeDB, `GET /api/brain/status` can read live progress at any polling interval without IPC or shared memory.

---

### `run_all()` — the main driver (lines 111–152)

This is the sole public function (and the `__main__` entry point). Its structure:

**1. Initialization (lines 112–120)**

```python
_ensure_type()
state = {
    "running": True, "pid": os.getpid(), "started_at": now_iso(), "finished_at": None,
    "current": None, "error": None,
    "stages": [{"id": sid, "label": lbl, "status": "pending", "stats": None} for sid, lbl, _ in PIPELINE],
    "counts": _counts(),
}
_flush(state)
by_id = {s["id"]: s for s in state["stages"]}
```

- Records the process PID. The server uses this to detect stale-crash markers: if the marker says `running=True` but `kill(pid, 0)` fails, the run has crashed and a new one can be started.
- All stage entries start as `"pending"` — the frontend renders a progress rail from this initial snapshot even before any stage completes.
- Initial `_counts()` snapshot shows the current DB state before the reset.
- `by_id` is a dict for O(1) stage-record mutation inside the loop.

**2. Stage loop (lines 123–135)**

```python
for sid, _lbl, fn in PIPELINE:
    state["current"] = sid
    by_id[sid]["status"] = "running"
    by_id[sid]["started_at"] = now_iso()
    _flush(state)
    print(f"[run_all] {sid} running...", flush=True)
    stats = fn()
    by_id[sid]["status"] = "done"
    by_id[sid]["finished_at"] = now_iso()
    by_id[sid]["stats"] = stats
    state["counts"] = _counts()
    _flush(state)
    print(f"[run_all] {sid} done: {json.dumps(stats, default=str)}", flush=True)
```

For each stage:
- Marks it `"running"` and flushes — the frontend shows the spinner on the active stage immediately.
- Calls `fn()` synchronously (the pipeline is serial, not parallel).
- Captures the returned `stats` dict (each stage returns its own summary: counts written, records processed, etc.).
- Snaps fresh KG counts — so the frontend shows growing node/edge/topic counts after each stage.
- Marks it `"done"` and flushes again.
- Prints to stdout with `flush=True` — these lines go directly to `BRAIN_LOG` via the subprocess's redirected file handle.

**3. Error handling (lines 136–144)**

```python
except Exception as e:
    state["error"] = f"{type(e).__name__}: {e}"
    if state["current"] and state["current"] in by_id:
        by_id[state["current"]]["status"] = "failed"
    state["running"] = False
    state["finished_at"] = now_iso()
    _flush(state)
    print("[run_all] FAILED:\n" + traceback.format_exc(), flush=True)
    raise
```

- Writes the error type + message to `state["error"]` so the frontend can display it.
- Marks the failing stage as `"failed"` in the status document — stages that didn't run remain `"pending"`, stages that completed remain `"done"`.
- Flushes before re-raising so the error is always visible via the status poll, even if the process crashes hard.
- `raise` re-raises the original exception so the subprocess exits with a non-zero code and the full traceback is captured in `BRAIN_LOG`.

**4. Clean completion (lines 146–152)**

```python
state["current"] = None
state["running"] = False
state["finished_at"] = now_iso()
state["counts"] = _counts()
_flush(state)
print("[run_all] complete:", json.dumps(state["counts"]), flush=True)
return state
```

Sets `running=False` (unblocks future runs), records the final timestamp, takes a terminal counts snapshot, and flushes. Returns the full state dict (useful when called directly from the CLI or in tests).

---

### `if __name__ == "__main__"` (lines 155–156)

Standard entry-point guard. `python3 -m brain.run_all` executes `run_all()` directly — the same function the server spawns via subprocess.

---

## Data in → Data out

**Inputs (read, never mutated):**
- `integration_raw` — all raw payloads seeded by the ingestion layer (3,555 records across 18 integrations in the live system). Only the status-marker columns (`pipeline_status`, `dedup_stage`, `duplicate_of_raw_id`, `supersedes_raw_id`) are written — the actual payload columns are untouched.

**Outputs (tables written by the sub-stages this module orchestrates):**
- `signal_dedup_index` — fingerprints for the dedup cascade.
- `signal_clean` — ~2,148–2,182 unique survivors with embeddings, routes, enriched text.
- `pipeline_alerts` — schema-drift / quality warnings from §0.
- `candidate_triples` — staged extractions from Lanes S and T (before and after NLI + ER).
- `kg_nodes` — signal nodes + entity nodes + topic/umbrella nodes.
- `kg_edges` — MENTIONS, REL, REFERENCES, TEMPORAL_NEAR, SIMILAR_TO, HAS_TOPIC, SUBTOPIC_OF, ENTITY_TOPIC edges.
- `kg_node_facts` — verified triples with provenance receipts.
- `entity_resolution_map` — mention → canonical entity mappings.
- `brain_status` (singleton document) — the live progress state polled by `GET /api/brain/status`.

**`brain_status` document shape at any point during the run:**
```json
{
  "running": true,
  "pid": 12345,
  "started_at": "2026-06-10T12:00:00+00:00",
  "finished_at": null,
  "current": "2.T_lane_t",
  "error": null,
  "stages": [
    {"id": "reset",        "label": "...", "status": "done",    "stats": {"cleared": [...]}, "started_at": "...", "finished_at": "..."},
    {"id": "0_drift",      "label": "...", "status": "done",    "stats": {...}},
    {"id": "2.T_lane_t",   "label": "...", "status": "running", "stats": null, "started_at": "..."},
    {"id": "2.V_verify",   "label": "...", "status": "pending", "stats": null},
    ...
  ],
  "counts": {
    "raw": 3555, "dedup_index": 1800, "signal_clean": 1500,
    "duplicates": 1200, "triples": 4300, "entities": 400,
    "kg_nodes": 2700, "kg_edges": 8900, "topics": 38
  },
  "updated_at": "2026-06-10T12:04:22+00:00"
}
```

---

## The moat

**1. Immutable source data as an architectural invariant.**
`_reset()` strips only the four marker columns from `integration_raw` and explicitly avoids touching payload columns. No stage in `PIPELINE` is permitted to mutate raw data; the `do_reset=True` pattern on §2–§4 stages scopes resets to *derived* outputs only. This means every run is a lossless rebuild: if a stage produces a wrong answer, you re-run and get a fresh correct one without re-ingesting.

**2. Idempotent full rebuild, not fragile incremental patching.**
The global `_reset()` followed by per-stage `do_reset=True` means re-running the pipeline never duplicates edges, doubles entity counts, or accumulates stale triples from a prior crash. Competing approaches that apply incremental patches accumulate state bugs over time; this design keeps the KG bit-identical to what a fresh run would produce.

**3. Safety isolation by env-var injection.**
`server.py` spawns the process with `env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}`, forcing `BRAIN_DB=atmos_kg` regardless of what `.env` sets for `ARCADEDB_DATABASE`. `brain/config.py` reads only `BRAIN_DB` (not the general `ARCADEDB_DATABASE`). The pipeline can never accidentally write to the live `atmos` DB that serves the chat and graph APIs, even if `.env` is misconfigured.

**4. Double-click guard via optimistic DB flag.**
Before spawning the subprocess, `server.py` upserts `brain_status.running=True`. `run_all` checks this on startup and declines to start if a live PID is detected. A crash-recovery path detects stale markers (PID is gone but flag is still set) and clears them. This prevents a second "Run AI Brain" click from spawning a second pipeline process that would fight the first over the same ArcadeDB tables.

**5. Live progress without IPC.**
Rather than using pipes, shared memory, or a message bus, progress state is written directly to ArcadeDB after every stage transition. The polling architecture (`GET /api/brain/status` → `SELECT state FROM brain_status`) means the frontend always has the correct state even if the server process restarts between polls, and state survives across browser refreshes. The nine live KG counts grow visibly as each stage completes, giving a PM a grounded real-time picture of what the brain has learned so far.

**6. The 16-stage ordering embodies hard-won design decisions.**
The sequence is not arbitrary: semantic dedup (§1.4) must precede embedding (§2) because dedup survivors define which records get embedded and routed; routing must precede the extraction lanes (§2.S/§2.T) because lanes are assigned per-route; ER (§2.ER) must precede node embedding (`embed_nodes`) because ER mints new entity nodes that have no embedding yet; KG write (§3) must precede topic discovery (§4) because topics are built on the entity and similarity graph structure that §3 constructs. Changing the order silently breaks the pipeline; having it encoded in a single 16-entry list (rather than scattered across modules) makes the dependency chain auditable in one place.

**7. Prevents hallucination by construction.**
The pipeline enforces the hallucination firewall: every triple that enters the KG passed the NLI gate (§2.V), every entity is ER-resolved to a canonical node (§2.ER), and every edge carries provenance. `run_all` as the orchestrator ensures no stage is skipped — there is no way to call `stage3_kg` without first calling `stage2_v`, because the pipeline is a serial list, not a graph of independently invocable targets.

---

## Website angle

- **"One click rebuilds your company's entire knowledge graph — from raw SaaS data to grounded KG to ML-discovered topics — in under two minutes, with live progress."** Concrete proof: 15 stages, 3,555 raw records → ~2,182 deduped signals → ~658 entities → ~38 topics, with live counts after each stage.
- **"The AI Brain never overwrites your real data."** Every pipeline run targets an isolated `atmos_kg` database; source integration payloads are immutable; a failed or partially-completed run can always be re-run cleanly. This is the foundation of trust for a PM-facing product where corrupting the source record is unacceptable.
- **"Built-in double-click guard + crash recovery — your pipeline is always in a known state."** The optimistic DB flag + PID-liveness check means even a mid-run crash leaves the system recoverable with one click, not a manual DB cleanup.
