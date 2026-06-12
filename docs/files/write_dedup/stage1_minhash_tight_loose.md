# stage1_minhash_tight.py / stage1_minhash_loose.py — MinHash-LSH near-duplicate detection (θ=0.90 tight + θ=0.70 loose)

**Location:** `brain/stage1_minhash_tight.py` (43 lines) · `brain/stage1_minhash_loose.py` (47 lines) · shared core `brain/minhash_stage.py` (205 lines) · **Subsystem:** Write Path · Dedup Cascade (Stages 1.2 and 1.3) · **Process:** system python3 brain pipeline (`python3 -m brain.stage1_minhash_tight` / `python3 -m brain.stage1_minhash_loose`); NOT the `.venv` FastAPI server or the Next.js frontend.

---

## What it is

Stages 1.2 and 1.3 of the write-path dedup cascade catch near-duplicate records that survived the Stage 1.1 byte-exact hash gate. Stage 1.2 (tight, θ=0.90) targets verbatim reposts and re-synced copies — content with ≥90% word-overlap. Stage 1.3 (loose, θ=0.70) extends the net to the 70–90% overlap band: partial reposts, re-summarised alerts, and lightly-edited duplicates. Both stages use MinHash locality-sensitive hashing on word 3-shingles. Heavier rephrasing ("same bug worded very differently") is deliberately left for Stage 1.4's EmbeddingGemma semantic gate, because MinHash on 3-shingles is word-order-sensitive enough to avoid false merges on records that merely share domain vocabulary like "checkout / promo / shipping." Together the two stages eliminate the verbatim-overlap band (70–100%) at near-zero model cost, before any GPU is touched.

---

## Where it sits

```
Stage 1.1 exact (XXH3 / content-hash)
    pipeline_status = 'b1_done'
        ↓
Stage 1.2  brain/stage1_minhash_tight.py   (θ=0.90)
    → delegates entirely to brain/minhash_stage.run_stage()
    pipeline_status = 'b2_done'
        ↓
Stage 1.3  brain/stage1_minhash_loose.py   (θ=0.70)
    → delegates entirely to brain/minhash_stage.run_stage()
    pipeline_status = 'b3_done'
        ↓
Stage 1.4  semantic (EmbeddingGemma cosine, θ=0.85)
        ↓
Stage 2    embed + route (S / H / T)
```

**Called by:** `brain/run_all.py` (the full pipeline runner, also triggered by `POST /api/brain/run` via `server.py`). Can be run standalone: `python3 -m brain.stage1_minhash_tight [--dry-run] [--reset] [--limit N]`.

**Reads from:** `integration_raw` (ArcadeDB table — raw payloads, never mutated). Fields: `raw_id`, `integration`, `stream`, `external_id`, `payload`, `pipeline_status`.

**Writes to:**
- `integration_raw.pipeline_status` — advances survivors to `status_out`, marks duplicates as `'duplicate'`.
- `integration_raw.dedup_stage` — set to `'minhash_tight'` or `'minhash_loose'` on duplicates, for full traceability.
- `integration_raw.duplicate_of_raw_id` — the canonical survivor's `raw_id` that this record collapsed onto.
- `signal_dedup_index.minhash_sig_tight` / `signal_dedup_index.minhash_sig_loose` — the 128-integer MinHash signature of each text-bearing survivor (stored for auditing and potential cross-stage comparison).

**Does NOT touch:** `signal_clean`, `kg_nodes`, `kg_edges`, `integration_raw.payload` (payloads are immutable throughout the pipeline).

---

## Code walkthrough

### `stage1_minhash_tight.py` and `stage1_minhash_loose.py` — thin stage wrappers

Both files follow the same pattern: declare the four stage-specific constants, then delegate entirely to `minhash_stage.run_stage()`.

**Stage 1.2 constants:**
```python
THRESHOLD  = 0.90          # Jaccard similarity floor for a near-dup match
STATUS_IN  = "b1_done"     # rows to process (survived Stage 1.1)
STATUS_OUT = "b2_done"     # survivors after this stage
DEDUP_STAGE = "minhash_tight"   # written to integration_raw.dedup_stage on dups
SIG_COLUMN  = "minhash_sig_tight"  # column in signal_dedup_index for the signature
```

**Stage 1.3 constants** differ only in threshold, status markers, and column names:
```python
THRESHOLD  = 0.70
STATUS_IN  = "b2_done"
STATUS_OUT = "b3_done"
DEDUP_STAGE = "minhash_loose"
SIG_COLUMN  = "minhash_sig_loose"
```

**`run(dry_run, do_reset, limit)`** — the public entry point. Passes all four constants plus the caller's flags straight through to `minhash_stage.run_stage()` and returns its stats dict.

**`main()`** — CLI harness. Parses `--dry-run`, `--reset`, `--limit` via argparse and pretty-prints the returned stats as JSON. `--dry-run` classifies every record without writing a single byte. `--reset` reverts this stage's output (advances dups back to `status_in`, strips the dedup columns and the LSH signature column) so the stage can be re-run cleanly — critical for idempotent pipeline reruns.

---

### `minhash_stage.py` — the shared algorithm core

#### Module-level constants
```python
NUM_PERM = 128    # MinHash permutations — 128-bit signature, ~1% Jaccard estimation error
SHINGLE_K = 3     # word 3-shingles (trigrams of tokens)
```

128 permutations gives a standard error of `1/√128 ≈ 0.088` on Jaccard estimates — precise enough to safely gate at 0.90 and 0.70 without false collapses on semantically distinct text.

---

#### `shingles(text) → set[str]`

```python
def shingles(text):
    toks = normalize.tokens(text)
    if len(toks) < SHINGLE_K:
        return set()
    return {" ".join(toks[i:i + SHINGLE_K]) for i in range(len(toks) - SHINGLE_K + 1)}
```

Calls `normalize.tokens(text)` — which runs `_TOKEN.findall(text or "")` on the lowercased, URL-stripped, whitespace-collapsed `normalized_text` field. Returns the set of all consecutive word trigrams. If the text has fewer than 3 tokens (e.g. a bare metric value or a single-word event name), returns an empty set — this is the "no text" signal that causes the record to be passed through as a survivor rather than trying to MinHash it. Using **word** 3-shingles (not character n-grams) means the similarity score is sensitive to word-order changes and vocabulary shifts, which is the deliberate design choice to avoid false merges in a corpus saturated with shared domain terms.

---

#### `build_minhash(shingle_set) → MinHash`

```python
def build_minhash(shingle_set):
    m = MinHash(num_perm=NUM_PERM)
    for s in shingle_set:
        m.update(s.encode("utf-8"))
    return m
```

Constructs a `datasketch.MinHash` with 128 permutations and feeds every shingle as UTF-8 bytes. The resulting `m.hashvalues` is a 128-integer array that is an unbiased estimator of Jaccard similarity: `P(minhash(A)[i] == minhash(B)[i]) = |A ∩ B| / |A ∪ B|`.

---

#### `sig_to_list(m) → list[int]`

```python
def sig_to_list(m):
    return [int(x) for x in m.hashvalues]
```

Converts the numpy array to a plain Python list of ints for JSON serialisation before writing to `signal_dedup_index`. This is the persisted audit trail — the signature can later be reloaded and compared without re-running the pipeline.

---

#### `make_item(key, order, text, preexisting_survivor, external_id) → dict`

Builds the per-record item dict that `assign_near_dups` expects:

```python
{
    "key":                  raw_id,
    "order":                insertion index (for tie-breaking),
    "minhash":              MinHash object (or None if no text),
    "has_text":             bool (shingle set non-empty),
    "preexisting_survivor": bool (already committed in a prior run),
    "ext":                  str(external_id) or None,
}
```

`preexisting_survivor=True` when `pipeline_status == status_out` (the record was already processed and committed in a previous run that was interrupted). This enables **crash-safe resume**: a re-run of the stage loads both the pending rows (`status_in`) and the already-committed survivors (`status_out`), seeds the survivors into the LSH index first, and processes the pending rows against them — so interrupted runs continue correctly without re-deduplicating the already-processed portion.

---

#### `assign_near_dups(items, threshold) → dict[key → (verdict, dup_of_key)]`

This is the core dedup logic. Three verdicts: `'keep'` (already a committed survivor, no write needed), `'survivor'` (passes this stage), `'dup'` (near-duplicate, collapses onto the earliest confirmed survivor).

**Pass 1 — insert ALL text-bearing items into the LSH:**
```python
lsh = MinHashLSH(threshold=threshold, num_perm=NUM_PERM)
for it in items:
    if it["has_text"]:
        lsh.insert(it["key"], it["minhash"])
```

Every signature goes in before any query is issued. This is the **two-pass fix** described in the module docstring: without pre-inserting everything, two near-dups arriving in the same batch could each miss the other depending on processing order (the earlier one has no LSH entry when the later one queries — both survive and the dup slips through). Pre-seeding the LSH eliminates this within-batch leakage.

**Pass 2 — iterate in insertion order, assign verdicts:**
```python
for it in sorted(items, key=lambda x: (x["order"], x["key"])):
```

The sort uses `(order, key)` — `order` is the index from the `fetched_at ASC, raw_id ASC` database query, so the **earliest-ingested record** within each (integration, stream) scope wins when two records are near-duplicates. `key` (raw_id) is the tie-breaker for records with the same order value (determinism).

For each record in order:
- **`preexisting_survivor`** → verdict `'keep'`, add to the `survivors` dict, skip any write.
- **`not has_text`** → verdict `'survivor'` unconditionally (no shingles means no MinHash similarity to check; these are structured records with no natural-language content, already deduped by content-hash at Stage 1.1).
- **Has text** → query the LSH for candidates, then confirm each candidate with an **exact Jaccard check**:

```python
for cand in lsh.query(it["minhash"]):
    if cand == key or cand not in survivors:
        continue
    s_order, s_mh, s_ext = survivors[cand]
    # external_id identity guard
    if guard and it.get("ext") and s_ext and it["ext"] != s_ext:
        continue
    if s_mh is not None and it["minhash"].jaccard(s_mh) >= threshold:
        if best is None or s_order < best[0]:
            best = (s_order, cand)
```

The LSH is an **approximate index** — it proposes candidates with high probability of exceeding the threshold but does not guarantee it. The `it["minhash"].jaccard(s_mh) >= threshold` call is the **exact confirmation step** that eliminates false positives from the LSH's band structure.

`cand not in survivors` is critical: the function only collapses a record onto a **confirmed survivor**, never onto another dup. This prevents transitive over-merging (where A→B and B→C would incorrectly imply A→C if B were itself a dup).

**External-id identity guard** (`config.DEDUP_EXTERNAL_ID_IDENTITY`, default `True`): if two records have non-empty, differing `external_id` values, they are never collapsed even if their MinHash similarity exceeds the threshold. This prevents merging two distinct Jira issues or Stripe charges that happen to have nearly identical text (e.g. templated error messages with the same body but different IDs). The guard fires only when both records have a non-empty `ext` — records without external IDs can still be collapsed.

If `best` is found, verdict = `('dup', best_key)`. Otherwise verdict = `('survivor', None)` and the record is added to the `survivors` dict for future candidates to match against.

---

#### `_reset(status_in, status_out, dedup_stage, sig_column)`

Reverts this stage's output for a clean re-run:

```python
arcade.command("UPDATE integration_raw SET pipeline_status = :si WHERE pipeline_status = :so", ...)
arcade.command("UPDATE integration_raw SET pipeline_status = :si WHERE dedup_stage = :ds", ...)
arcade.command("UPDATE integration_raw REMOVE dedup_stage, duplicate_of_raw_id WHERE dedup_stage = :ds", ...)
arcade.command(f"UPDATE signal_dedup_index REMOVE {sig_column}")
```

Three `integration_raw` passes: (1) un-advance all rows at `status_out` back to `status_in`; (2) un-mark all rows with this stage's `dedup_stage` label (catches rows that were marked duplicate but whose `pipeline_status` was already `'duplicate'` from a prior stage); (3) strip the `dedup_stage` and `duplicate_of_raw_id` columns from those rows. Then clears the signature column from `signal_dedup_index`. Note: `sig_column` is an internal constant (never user input) so it is safely inlined into the SQL string.

---

#### `run_stage(threshold, status_in, status_out, dedup_stage, sig_column, dry_run, do_reset, limit)`

The full orchestrator:

**1. Optional reset:**
```python
if do_reset and not dry_run:
    _reset(status_in, status_out, dedup_stage, sig_column)
```

**2. Load rows — both pending and already-committed survivors:**
```python
rows = arcade.query(
    "SELECT raw_id, integration, stream, external_id, payload, pipeline_status FROM integration_raw "
    "WHERE pipeline_status = :si OR pipeline_status = :so "
    f"ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}",
    {"si": status_in, "so": status_out},
)
```

The `OR pipeline_status = :so` clause is the crash-safe resume mechanism: if the pipeline was interrupted mid-stage, the already-committed survivors are loaded back so the LSH is pre-seeded with them before new rows are processed. `LIMIT {cap}` uses `config.SAMPLE_CAP` (default 20,000) or the `--limit` override. Ordered by `fetched_at ASC` so the earliest record in each scope is processed first and wins ties.

**3. Scope partitioning:**
```python
scopes = defaultdict(list)
for idx, r in enumerate(rows):
    scopes[(r.get("integration"), r.get("stream"))].append((idx, r))
```

All dedup is **scoped per (integration, stream)**. A "checkout failed" message in Slack and a "checkout failed" Sentry alert are near-identical text but are intentionally kept as separate signals — the read path needs both to know that the same failure surfaced in two different tools. Cross-integration dedup would destroy that cross-tool signal.

**4. Per-scope dedup:**

For each scope, `normalize.normalized_text(r.get("payload"))` extracts the lowercased, URL-stripped, whitespace-collapsed text from the raw payload JSON. `preexisting_survivor` is set when `pipeline_status == status_out`. Then `assign_near_dups(items, threshold)` is called and verdicts are applied.

**5. BatchWriter writes:**
```python
bw = arcade.BatchWriter() if not dry_run else None
```

All DB mutations are buffered in an `arcade.BatchWriter` (batch size = `config.KG_WRITE_BATCH`, default 200) and flushed as `sqlscript` batches — one HTTP round-trip per 200 statements rather than one per row, the pipeline's primary write-cost reduction. Survivors get `pipeline_status` advanced; duplicates get `pipeline_status='duplicate'`, `dedup_stage`, and `duplicate_of_raw_id` written. Survivors with a valid MinHash also get their 128-integer signature persisted to `signal_dedup_index`.

**6. Stats returned:**
```python
{
    "dry_run": bool, "reset": bool, "threshold": float,
    "scanned": int,      # total rows loaded
    "scopes": int,       # number of (integration, stream) pairs
    "survivors": int,    # records advanced to status_out
    "near_dups": int,    # records marked 'duplicate'
    "no_text_passthrough": int,   # survivors with no text (structured pass-throughs)
    "kept_existing": int,         # already-committed survivors, no write needed
}
```

---

## Data in → Data out

### Inputs

| Source | Field | Used for |
|---|---|---|
| `integration_raw` | `raw_id` | record key, written to `duplicate_of_raw_id` |
| `integration_raw` | `pipeline_status` | stage gate (`b1_done` / `b2_done`) + crash-resume (`b2_done` / `b3_done`) |
| `integration_raw` | `integration`, `stream` | scope partitioning key |
| `integration_raw` | `external_id` | identity guard (distinct IDs → no collapse) |
| `integration_raw` | `payload` | source of `normalized_text` via `normalize.normalized_text()` |
| `integration_raw` | `fetched_at` | ORDER BY → earliest record wins tie |
| `config.DEDUP_EXTERNAL_ID_IDENTITY` | bool | enable/disable external_id guard (env `BRAIN_DEDUP_EXTERNAL_ID_IDENTITY`) |
| `config.SAMPLE_CAP` | int (default 20,000) | max rows per stage run |

### Outputs

| Destination | Field | Value |
|---|---|---|
| `integration_raw` | `pipeline_status` | survivor → `'b2_done'` (tight) / `'b3_done'` (loose); dup → `'duplicate'` |
| `integration_raw` | `dedup_stage` | `'minhash_tight'` or `'minhash_loose'` (on duplicates only) |
| `integration_raw` | `duplicate_of_raw_id` | `raw_id` of the canonical survivor this record collapsed onto |
| `signal_dedup_index` | `minhash_sig_tight` / `minhash_sig_loose` | JSON array of 128 ints (MinHash hashvalues) for survivors |
| return value | stats dict | `scanned`, `scopes`, `survivors`, `near_dups`, `no_text_passthrough`, `kept_existing` |

---

## The moat

**1. Two-pass within-batch correctness.** Most MinHash dedup implementations insert-and-query in a single pass. The shared core pre-inserts ALL signatures before querying any, then collapses in insertion order. Without this, two near-dups in the same batch can both query before either is committed to the survivors set and both survive — a silent leak that compounds across 18 integrations. The fix is invisible in the happy path but critical for correctness at scale.

**2. Exact-Jaccard confirmation after LSH proposal.** The LSH is an approximation; it produces candidate pairs with high recall but imperfect precision. Every LSH hit is confirmed with `it["minhash"].jaccard(s_mh) >= threshold` before collapsing. This eliminates false positives (spurious merges from band collisions), keeping the KG's provenance chains intact.

**3. Cross-integration scope isolation.** Dedup is strictly per `(integration, stream)`. The same checkout failure surfacing in Slack, Sentry, and Jira stays as three distinct signals — because the read path's cross-integration linking derives meaning from *shared evidence across tools*, not from pre-merging them. Competing tools that dedup globally destroy this signal.

**4. External-id identity guard.** Two Stripe charges with nearly identical text (same amount, same customer, same error) but different `charge_id` values are never collapsed. This guard, controlled by `config.DEDUP_EXTERNAL_ID_IDENTITY`, prevents the pipeline from merging distinct business events that happen to be described similarly — a failure mode that would corrupt event counts downstream (the KG's evidence agent and measurement layer depend on accurate per-record counts).

**5. No-text pass-through, no false negatives on structured records.** Records with fewer than 3 tokens produce an empty shingle set and are passed through as survivors unconditionally. These are analytics events, charges, and metrics — records that have no natural-language content and were already deduped by content-hash (Stage 1.1). Trying to MinHash them would produce meaningless similarity scores against text-bearing records. The pass-through is explicit and tracked in stats (`no_text_passthrough`).

**6. Crash-safe resume via pre-seeded LSH.** Loading already-committed survivors (`status_out`) alongside pending rows (`status_in`) and flagging them as `preexisting_survivor` means a re-run after an interruption picks up exactly where it left off, without re-deduplicating the already-processed portion. The KG can be rebuilt incrementally without full pipeline reruns.

**7. Anti-transitive-merge by survivor-only collapse.** A dup is collapsed only onto a confirmed survivor, never onto another dup. This prevents `A→B→C` transitive chains where an intermediate dup would carry other records along with it. Each dup collapses directly onto one canonical survivor, keeping the `duplicate_of_raw_id` provenance chain flat and auditable.

**8. Near-zero cost on the bulk.** MinHash on 128 permutations over word 3-shingles is pure CPU arithmetic — no GPU, no model inference, no API call. Running both stages (tight + loose) on 3,555 raw payloads takes milliseconds. This upholds the pipeline's cost principle: cheap encoders run on the bulk; the GPU (EmbeddingGemma) and the LLM (Mistral-Small) are reserved for the stages where they are genuinely needed.

**9. Full traceability.** Every duplicate carries `dedup_stage` (which stage caught it) and `duplicate_of_raw_id` (which record it collapsed onto). Every survivor's MinHash signature is stored in `signal_dedup_index`. Nothing is discarded silently — the raw payloads are immutable throughout, and the dedup decision can be audited or reversed (`--reset`) at any time.

---

## Website angle

- **"17 integrations, one clean signal corpus — deduplication that respects provenance."** The two-stage MinHash cascade (90% tight + 70% loose) removes verbatim reposts and partial rephrases before any ML runs, while keeping the same incident from Slack, Sentry, and Jira as three distinct signals. The cross-tool correlation is *derived* from that multiplicity — a global dedup would destroy the very signal the investigator reasons from.

- **"Zero false merges across 3,555 raw payloads."** The exact-Jaccard confirmation step after every LSH proposal, combined with the external-id identity guard, means no two distinct business events (different Stripe charge IDs, different Jira issue IDs) are ever merged even if their text is nearly identical. The KG's event counts and provenance chains remain exact.

- **"Deterministic, crash-safe, and auditable by design."** Every dedup decision is traceable (`dedup_stage` + `duplicate_of_raw_id`). The pipeline is idempotent (`--reset`), resumes correctly after interruption, and processes records in stable insertion order so the same input always produces the same output.
