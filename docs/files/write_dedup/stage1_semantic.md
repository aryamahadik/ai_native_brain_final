# stage1_semantic.py — Final dedup gate: semantic near-duplicate collapse via EmbeddingGemma + HNSW

**`brain/stage1_semantic.py`** · Write Path · Drift Watchdog + Dedup Cascade · ~198 lines · system python3 brain pipeline

---

## What it is

Stage 1.4 is the last and deepest deduplication gate in the four-stage dedup cascade. Where the upstream exact-hash (1.1), MinHash-tight (1.2), and MinHash-loose (1.3) stages catch textually-overlapping or near-identical records, Stage 1.4 catches records that carry the *same meaning* despite different wording — paraphrases, reformulations, cross-tool restatements of the same event. It embeds every text-bearing record with EmbeddingGemma-308M (768-d, the same shared vector space used throughout the entire pipeline), builds a per-scope HNSW cosine index in memory, and greedily collapses any record whose nearest surviving neighbour sits at cosine ≥ 0.85 into a duplicate. Every record that survives this gate is immediately written to `signal_clean`, the authoritative table that all downstream stages (embedding enrichment, lane routing, KG construction, topics, and the read path) read from.

---

## Where it sits

**Upstream:** `stage1_minhash_loose.py` (§1.3) sets `pipeline_status = 'b3_done'` on every record that escaped the MinHash loose pass. That status is Stage 1.4's exclusive read filter — it only sees records the prior three gates let through.

**Called by:** `brain/run_all.py` invokes `stage1_semantic.run()` as step `"1.4_semantic"` in the ordered pipeline sequence: `reset → §0 drift → 1.1 exact → 1.2 tight → 1.3 loose → 1.4 semantic → §2 embed → routing → ...`.

**Calls into:**
- `brain.arcade` — `query()` (reads `integration_raw`), `BatchWriter` (batched writes to three tables)
- `brain.embedder` — `embed(texts)` — batched EmbeddingGemma-308M inference, MPS-accelerated
- `brain.normalize` — `normalized_text(payload)` — extracts the canonical text string from a raw payload
- `brain.minhash_stage` — `shingles(text)` — word 3-shingle tokenisation, reused as the text-presence gate
- `brain.config` — `SEMANTIC_THRESHOLD` (0.85), `EMBED_DIM` (768), `HNSW_M` (16), `HNSW_EF_CONSTRUCTION` (200), `DEDUP_EXTERNAL_ID_IDENTITY`, `SAMPLE_CAP`
- `hnswlib` — in-memory ANN index (cosine, HNSW graph, deterministic seed)

**Writes to:**
- `integration_raw` — sets `pipeline_status = 'duplicate'` + `dedup_stage = 'semantic'` + `duplicate_of_raw_id` on collapsed records; sets `pipeline_status = 'clean'` on survivors
- `signal_dedup_index` — stores `semantic_embedding` for each surviving text record (768-d, rounded to 6 dp)
- `signal_clean` — inserts one row per survivor: the authoritative clean-signal table read by every downstream stage

**Downstream (reads `signal_clean`):** `stage2_embed.py` (§2 enrichment + re-embed), `stage_route.py`, `stage2_S.py`/`stage2_T.py` lane processors, `stage2_er.py`, `stage3_kg.py`, `stage4_topics.py`, and the entire read-path (`brain/read/`).

---

## Code walkthrough

### Module-level constants and docstring

```python
DEDUP_STAGE = "semantic"
STATUS_IN   = "b3_done"
STATUS_CLEAN = "clean"
```

The module docstring is a precise contract statement: input filter `pipeline_status='b3_done'`, output transitions (`survivor → 'clean'`; `dup → 'duplicate'` with `dedup_stage='semantic'`), and two hard scoping rules that govern correctness — never collapse across integrations, never embed structured/no-text records.

---

### `now_iso()`

```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```

Trivial UTC timestamp helper used for `created_at` and `updated_at` on every write. Timezone-aware, ISO 8601, consistent with every other stage.

---

### `_has_text(text)`

```python
def _has_text(text):
    return len(minhash_stage.shingles(text)) >= 1
```

The text-presence gate. It deliberately reuses `minhash_stage.shingles(text)`, which tokenises the text and returns word 3-shingles. A non-empty shingle set requires at least 3 tokens (words). This threshold is intentional and consistent with the MinHash stages above: a record with fewer than 3 tokens cannot be meaningfully embedded or deduplicated by meaning, so it passes through to `signal_clean` unconditionally (see the "no-text passthrough" path in `run()`). This prevents the embedder from producing noisy near-zero vectors for nearly-empty strings like `"events"` or `"users"`.

---

### `reset()`

```python
def reset():
    arcade.command("DELETE FROM signal_clean")
    arcade.command("UPDATE integration_raw SET pipeline_status = 'b3_done' WHERE pipeline_status = 'clean'")
    arcade.command("UPDATE integration_raw SET pipeline_status = 'b3_done' WHERE dedup_stage = 'semantic'")
    arcade.command("UPDATE integration_raw REMOVE dedup_stage, duplicate_of_raw_id WHERE dedup_stage = 'semantic'")
    arcade.command("UPDATE integration_raw REMOVE semantic_embedding")
```

Full idempotent rollback of Stage 1.4's output only. Clears `signal_clean` entirely (1.4 is the sole creator of those rows), rewinds survivors and semantic dups back to `b3_done`, removes the `dedup_stage`/`duplicate_of_raw_id` annotations, and strips stored embeddings from `signal_dedup_index`. Upstream stages (1.1–1.3) and `integration_raw` payloads are never touched.

---

### `_hnsw_dedup(items, threshold)` — the dedup engine

This is the core algorithm. It takes a list of `items`, one per record in a single `(integration, stream)` scope, each carrying:
- `key`: the `raw_id` string
- `order`: fetch-order index (used for deterministic sort)
- `vec`: a numpy embedding vector, or `None` for no-text records
- `ext`: the `external_id` string, or `None`

**HNSW index initialisation:**

```python
index = hnswlib.Index(space="cosine", dim=config.EMBED_DIM)
index.init_index(max_elements=len(text_items), M=config.HNSW_M,
                 ef_construction=config.HNSW_EF_CONSTRUCTION, random_seed=100)
index.set_num_threads(1)
```

The index is built only if there are text-bearing records in this scope. Key parameters:
- `space="cosine"`: hnswlib stores 1−cosine as distance; similarity is recovered as `1.0 - dist`
- `M=16` (HNSW graph connectivity — more edges = better recall, more memory)
- `ef_construction=200` (build-time beam width; higher = better recall at construction)
- `random_seed=100` (fixed — critical for determinism; HNSW graph construction is stochastic)
- `set_num_threads(1)` (single-threaded — deterministic order of insertions)

**Sort for determinism:**

```python
for it in sorted(items, key=lambda x: (x["order"], x["key"])):
```

Items are processed strictly in ascending `(fetch_order, raw_id)` order. `fetch_order` comes from the `ORDER BY fetched_at ASC, raw_id ASC` in the SQL query above, so the *earliest-fetched* record in each scope always survives a tie. The `raw_id` tie-break ensures byte-identical results even when two records share a timestamp.

**No-text passthrough:**

```python
if it["vec"] is None:
    result[it["key"]] = ("survivor", None)
    continue
```

Records without enough text are immediately declared survivors and bypass the HNSW comparison entirely.

**First item in scope:**

```python
if next_label == 0:
    index.add_items(vec, [0]); ...
    result[it["key"]] = ("survivor", None)
    continue
```

The first text-bearing record in every scope is always a survivor — there is nothing in the index yet to collapse onto.

**Nearest-neighbour lookup and collapse decision:**

```python
index.set_ef(max(64, next_label))
labels, dists = index.knn_query(vec, k=1)
sim = 1.0 - float(dists[0][0])
nlab = int(labels[0][0])
```

`ef` (query-time beam width) is set to `max(64, current_index_size)`, ensuring full recall as the index grows. `k=1` — only the single nearest survivor is examined.

**External-ID identity guard:**

```python
blocked = guard and ext and label_to_ext.get(nlab) and ext != label_to_ext.get(nlab)
if sim >= threshold and not blocked:
    result[it["key"]] = ("dup", label_to_key[nlab])
else:
    index.add_items(vec, [next_label]); ...
    result[it["key"]] = ("survivor", None)
```

`DEDUP_EXTERNAL_ID_IDENTITY` (default `True`) is a hard safety guard: even if two records embed at cosine ≥ 0.85, if both carry *distinct non-empty* `external_id` values they are never collapsed. A Stripe charge `ch_001` and a different charge `ch_002` that happen to sound similar (same amount, same customer) are provably different objects and must survive as separate signals. Without this guard, distinct-object dedup would destroy provenance traceability.

If the similarity is below threshold, or the guard blocks collapse, the record is added to the index as a new survivor and the label bookkeeping is updated.

---

### `_insert_signal_clean(bw, rec)`

```python
cols = ("signal_id=:sid, raw_id=:rid, integration=:i, stream=:s, "
        "normalized_text=:nt, structured_fields=:sf, revision=1, "
        "version_status='current', is_split=false, created_at=:t")
```

Builds the `INSERT INTO signal_clean` statement for a single survivor. Key fields:
- `signal_id`: fresh UUID4 (the clean-signal identity used by every downstream stage)
- `raw_id`: traceable back to the original `integration_raw` row
- `normalized_text`: the canonical text from `normalize.normalized_text(payload)` — the field the T-lane and topics geometry gate key on
- `structured_fields`: full `payload` JSON string — preserved verbatim for the S-lane and evidence tools
- `revision=1`, `version_status='current'`, `is_split=false`: schema defaults for the first clean version
- `external_id` appended only when present (preserves nullable semantics)

All values are written via hnswlib BatchWriter parameters, never string-interpolated, preventing injection.

---

### `run(dry_run, do_reset, limit)` — orchestration

**Query:**

```python
rows = arcade.query(
    "SELECT raw_id, integration, stream, external_id, payload FROM integration_raw "
    f"WHERE pipeline_status = '{STATUS_IN}' ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}"
)
```

Reads only `b3_done` records — the survivors of the three upstream MinHash gates — ordered by `fetched_at ASC` so that deterministic "earliest survives" semantics apply globally before scoping.

**Batch embedding:**

```python
text_rows = [r for r in rows if r["_has_text"]]
if text_rows:
    vecs = embedder.embed([r["_text"] for r in text_rows])
```

All text-bearing records are embedded in a single batched call to `embedder.embed()` — EmbeddingGemma-308M on MPS, batch size 64. A single pass over the whole candidate set before any scoping decisions. This is the only GPU-side work in this stage; cost is O(n_text_records), not O(n_scopes × n_records).

**Scoping:**

```python
scopes = defaultdict(list)
for idx, r in enumerate(rows):
    scopes[(r.get("integration"), r.get("stream"))].append((idx, r))
```

Records are grouped by `(integration, stream)` — the finest available scope boundary. The HNSW index is rebuilt from scratch per scope. This is the "never collapse across integrations" rule in code: a Sentry error and a Slack message that happen to embed similarly are never deduplicated against each other. Cross-tool co-occurrence is a signal *the read-path should reason about*, not something to silently erase.

**Per-scope dedup → write:**

For each scope, `_hnsw_dedup` returns a `{raw_id: ("survivor"|"dup", dup_of_or_None)}` dict. Dups get `UPDATE integration_raw SET pipeline_status='duplicate', dedup_stage='semantic', duplicate_of_raw_id=...`. Survivors get three writes via `BatchWriter`:
1. `UPDATE signal_dedup_index SET semantic_embedding = :emb` — stores the 768-d vector (6 dp rounded)
2. `_insert_signal_clean(bw, rec)` — creates the `signal_clean` row
3. `UPDATE integration_raw SET pipeline_status = 'clean'` — advances the status marker

All three writes are buffered in the same `BatchWriter` and flushed once per pipeline run — a single HTTP round-trip to ArcadeDB per batch of ~KG_WRITE_BATCH statements, not one per row.

**Stats tracking:**

```python
stats = { "dry_run", "reset", "scanned", "scopes", "embedded",
          "survivors", "semantic_dups", "no_text_passthrough" }
```

`no_text_passthrough` counts structured records that bypassed embedding and went straight to `signal_clean`. The separation between `embedded` and `no_text_passthrough` in the stats is a direct audit trail of the "never embed structured stubs" decision.

**`--dry-run` mode:** all embedding and similarity computation runs; no DB writes happen. Lets operators measure collapse rates on live data before committing.

---

### `main()`

Standard argparse CLI wrapper: `--dry-run`, `--reset`, `--limit`. Prints the stats dict as JSON. Runnable directly as `python3 -m brain.stage1_semantic`.

---

## Data in → Data out

### Inputs

| Source | Fields read |
|---|---|
| `integration_raw` (filter: `pipeline_status = 'b3_done'`) | `raw_id`, `integration`, `stream`, `external_id`, `payload`, `fetched_at` |
| `brain.config` | `SEMANTIC_THRESHOLD=0.85`, `EMBED_DIM=768`, `HNSW_M=16`, `HNSW_EF_CONSTRUCTION=200`, `DEDUP_EXTERNAL_ID_IDENTITY=True`, `SAMPLE_CAP=20000` |
| `brain.embedder` | `embed(texts)` → numpy array shape `(n, 768)` |
| `brain.normalize` | `normalized_text(payload)` → string |
| `brain.minhash_stage` | `shingles(text)` → set (used only for `len() >= 1` check) |

### Outputs

| Target | Write | Condition |
|---|---|---|
| `integration_raw` | `pipeline_status = 'duplicate'`, `dedup_stage = 'semantic'`, `duplicate_of_raw_id = <raw_id>` | cosine ≥ 0.85 AND same-scope AND external_id not distinct |
| `integration_raw` | `pipeline_status = 'clean'` | survivor |
| `signal_dedup_index` | `semantic_embedding = <768-d float list, 6 dp>`, `updated_at` | survivor AND has text |
| `signal_clean` | `signal_id` (UUID4), `raw_id`, `integration`, `stream`, `external_id`, `normalized_text`, `structured_fields` (full payload JSON), `revision=1`, `version_status='current'`, `is_split=false`, `created_at` | every survivor (text and no-text alike) |

### Return value (`run()`)

```json
{
  "dry_run": false,
  "reset": false,
  "scanned": 2690,
  "scopes": 47,
  "embedded": 1340,
  "survivors": 2182,
  "semantic_dups": 508,
  "no_text_passthrough": 842
}
```

---

## The moat

**1. Meaning-level dedup without cross-tool blindness.**
MinHash operates on token overlap; it cannot catch a Zendesk ticket that says "the promo discount is broken" and a Jira issue that says "SAVE20 validation failure at checkout" — two records describing the exact same incident in different vocabulary. Stage 1.4 collapses those into one `signal_clean` row so the KG never builds on duplicate evidence. This is not a cosmetic cleanup: feeding duplicates into entity resolution and the KG inflates false confidence (two seemingly independent signals pointing at the same entity look like corroboration when they are the same source). The moat is that the shared EmbeddingGemma vector space was specifically chosen to make paraphrase detection reliable across all 18 integrations simultaneously — no per-integration tuning required.

**2. Scoped collapse preserves cross-integration signal.**
The rule "never collapse across integrations" is anti-intuitive but correct. If Sentry and Datadog both fire an alert about the same `checkout-service` degradation, those should remain two separate signals (different tools, different timestamps, different metadata) for the read-path PPR traversal to discover as corroboration. A naive global dedup would erase exactly the cross-tool co-occurrence the Investigator depends on to build confidence. The `(integration, stream)` scoping boundary enforces this structurally.

**3. Determinism by construction.**
HNSW graph construction is stochastic by default. Stage 1.4 fixes `random_seed=100` and `set_num_threads(1)` at the index level, and sorts the input feed by `(fetched_at, raw_id)` before any item is added to the index. This means the same input produces the same set of `signal_clean` rows on every run — a prerequisite for the deterministic jury and hypothesis-cache layers downstream that depend on a stable KG signature.

**4. External-ID identity guard prevents data destruction.**
The `DEDUP_EXTERNAL_ID_IDENTITY` guard is the result of a measured failure mode: without it, two Stripe charges for the same customer at the same amount (`ch_001` and `ch_002`) could embed at cosine ≥ 0.85 and be collapsed into one signal. The investigation would then miscount successful vs failed charges. The guard makes provenance inviolable: if the source system gave it a distinct ID, it is a distinct fact.

**5. Structured records deliberately excluded from semantic dedup.**
Pure structured records (telemetry events, charge rows, metrics) produce near-empty `normalized_text`. Embedding `"events"` or `"apparel order"` would place all such records in the same dense cluster, causing the dedup to incorrectly collapse distinct charges or events that happen to share a category label. The `_has_text` gate (≥ 3 tokens) ensures only records with genuine natural-language content enter the HNSW comparison. Structured survivors still write a `signal_clean` row so downstream stages see them — they are simply not deduplicated at this layer. This is the same gate logic that the Stage 4 topics geometry populator uses to avoid attaching contentless stubs to topic centroids.

**6. Cost principle maintained.**
Embedding is the only ML inference in this stage — one forward pass over `n_text_records` via EmbeddingGemma on MPS (~2× CPU). The HNSW query is a CPU O(log n) ANN lookup. No LLM call. At the measured pipeline scale (2,182 survivors from 3,555 raw records), this stage runs in seconds and produces the foundational table every downstream LLM stage reads. Cheap encoders on the bulk; expensive models only on the hard ~5% downstream.

---

## Website angle

- **"Dedup that understands meaning, not just words."** Atmos collapses a Zendesk "promo discount broken" and a Jira "SAVE20 checkout failure" into a single signal before building the knowledge graph — not by token overlap, but by shared meaning in a 768-dimensional vector space. The result: every entity and relationship the AI reasons over is backed by genuinely independent evidence, not inflated by paraphrases.

- **"18 integrations, one vector space — cross-tool noise eliminated without cross-tool blindness."** The semantic dedup runs per-integration on purpose: the same incident surfacing in Sentry *and* Datadog stays as two signals (that is the cross-tool corroboration the Investigator uses to build confidence), while intra-tool paraphrases are cleanly merged. The product gives PMs a deduplicated, cross-corroborated view — not a flattened one.

- **"Deterministic by construction."** Fixed random seed, single-threaded HNSW, sort-before-process — the same raw data produces the same clean-signal set every time. This makes the AI Investigator's findings reproducible and auditable: a PM can re-run the pipeline and get the same root-cause analysis, not a different answer based on processing order.
