# 01 — Our KG Write Path & Storage Model (the baseline a 10^9-node engine must replace)

**Scope.** `brain/` write path only (raw → dedup → embed → route → extract → verify → ER → KG → topics).
Everything quantitative below is **measured on the live `atmos_kg` database on 2026-08-02** (ArcadeDB 26.5
in the `arcadedb` container) or read directly out of the code. Where I have no number I write
`unmeasured` — nothing here is estimated and presented as measured.

**Live corpus this map was measured against** (`SELECT count(*)`):

| table | rows |
|---|---:|
| `integration_raw` | 13,143 |
| `signal_dedup_index` | 12,966 |
| `signal_clean` | 13,553 |
| `candidate_triples` | 89,308 |
| `entity_resolution_map` | 42,540 |
| `kg_nodes` | **22,607** (signal 13,492 · entity 8,954 · topic 140 · umbrella 21) |
| `kg_edges` | **111,047** |
| `kg_node_facts` | 37,088 |
| `review_queue` | 3,518 |
| `kg_quarantine` | 0 |

**Total on disk: 8,144,655,767 B = 7.58 GiB** (`du -sb /home/arcadedb/databases/atmos_kg`).
That is **~358 KB of disk per graph node**, at 22,607 nodes.

---

## 1. The exact physical schema

### 1.1 Types declared by the write path

`brain/schema.py:20-34` — 13 types, exactly three of which are graph types:

| type | ArcadeDB kind | role |
|---|---|---|
| `integration_raw` | DOCUMENT | immutable input; never mutated except cascade markers |
| `signal_dedup_index` | DOCUMENT | dedup identity + **MinHash sigs + a full 768-d vector** |
| `signal_clean` | DOCUMENT | the deduped survivor; **holds the canonical 768-d vector** |
| `candidate_triples` | DOCUMENT | staging: extraction → verification → resolution → written |
| `entity_resolution_map` | DOCUMENT | mention → canonical node receipt |
| `kg_node_facts` | DOCUMENT | signal-local + entity facts (a property store, not a graph) |
| `review_queue` | DOCUMENT | low-confidence holds |
| `kg_quarantine` | DOCUMENT | contradiction holds (0 rows live) |
| `pipeline_alerts` / `schema_fingerprints` / `brain_status` | DOCUMENT | ops |
| **`kg_nodes`** | **VERTEX** | signal · entity · topic · umbrella |
| **`kg_edges`** | **EDGE** | every relationship |

There is **no separate vertex type per node kind** — `node_type` is a string column on one heterogeneous
vertex type. Likewise **one** edge type with `edge_type` as a string discriminator. Every read-path filter
therefore becomes a predicate on a string column, not a type selection.

### 1.2 Columns actually stored (read off live rows)

**`kg_nodes` (VERTEX)** — `node_id`(uuid4 str, UNIQUE) · `node_type` · `entity_type` · `label`
(`normalized_text[:120]`, `config.KG_SIGNAL_LABEL_LEN`) · `integration` · `stream` · `route` ·
**`embedding`** · `canonical_key` · **`aliases` (JSON STRING)** · `source_count` · **`keywords` (JSON
STRING)** · `member_count` · `source_domain` · `source_url` · `evidence_role` · `provenance` ·
`first_seen` / `created_at` / `updated_at` (ISO strings).

**`kg_edges` (EDGE)** — `edge_id`(uuid4, UNIQUE) · `edge_type` · `predicate` · `evidence_span`(≤300) ·
`confidence` · `source_signal_id` · `source_raw_id` · `triple_id` · `status` · `valid_from` · `valid_to` ·
`method` · `score` · **`from_node_id` / `to_node_id` — MATERIALIZED duplicate endpoints** alongside the
real `@out`/`@in` (`brain/stage3_kg.py:132-140`). They exist because *ArcadeDB cannot index a traversal
function*: `WHERE inV().node_id IN :ids` was a full edge scan with a per-edge vertex dereference, measured
at **5,556 ms for one 400-id chunk over 79,650 edges** (`brain/schema.py:74-80`). So every edge pays two
extra 38-byte strings plus three index entries so the graph can be queried relationally.

**`kg_node_facts`** — `fact_id` · `node_id` · `predicate` · `value` · `value_type` · `source_signal_id` ·
`evidence_span` · `confidence` · `check_passed` · `created_at`.

**`signal_clean`** — `signal_id` (**`uuid5(_SIGNAL_NS, raw_id)`**, `brain/stage1_semantic.py:157`) ·
`raw_id` · `integration` · `stream` · `external_id` · `normalized_text` · **`structured_fields` (JSON
STRING)** · **`embedding`** · `embed_text` · `route` · `route_reason` · `t_entities_extracted` ·
`s_fields_extracted` · `scrape_scope_status` · `version_status` · `is_split`.

**`candidate_triples`** — `triple_id` · `source_signal_id` · `raw_id` · `integration` · `stream` · `lane`
(`S|T|H-header|H-body`) · `subject_text/type/node_id` · `predicate` · `object_text/type/node_id` ·
`evidence_span` · `nli_score` · `confidence` · `check_passed` · `status` · `created_at` · `verified_at`.

**`signal_dedup_index`** — `content_hash`(UNIQUE) · `first_seen_raw_id` · `integration` · `stream` ·
`external_id` · `guard_prefix`(64B) · `seen_count` · `route` · **`minhash_sig_tight`** ·
**`minhash_sig_loose`** · **`semantic_embedding`**.

### 1.3 Fields that are JSON **strings**, not native structures

| table.column | why it matters |
|---|---|
| `signal_clean.structured_fields` | the entire payload; every downstream consumer `json.loads` it in Python. §0h: *"`structured_fields` is a JSON STRING so server-side equality = exact `'"key": "value"'` LIKE pairs"* — i.e. **you cannot index or range-query any business field.** |
| `kg_nodes.aliases` | `json.dumps(sorted(aliases))` — `brain/stage2_er.py:128` |
| `kg_nodes.keywords` | `json.dumps(keywords)` — `brain/stage4_topics.py:509` |
| `kg_nodes.embedding` / `signal_clean.embedding` / `signal_dedup_index.semantic_embedding` | a 768-float **text** blob |
| `signal_dedup_index.minhash_sig_tight/_loose` | JSON int arrays, 1,318 B each (measured) |
| `integration_raw.payload` | the original API record |

### 1.4 Embedding encoding — measured

`brain/vecio.py` is a dual-format codec. `decode()` reads both; `encode()` is driven by
`config.VECTOR_FORMAT`, **default `"json"`** (`brain/config.py:113`).

| encoding | measured column bytes | exact? |
|---|---:|---|
| JSON 6-dp, signal vectors (live `kg_nodes` signal rows, n=400) | **7,977 B** | lossy ~5e-7 |
| JSON 6-dp, entity/topic vectors (unit-norm centroids, n=540) | **6,445 B** | lossy |
| base64 float32 (`b64:` + 4,096 chars + quotes) | **4,102 B** | **exact** |

Live check: **0 of 300 sampled `kg_nodes.embedding` values are base64-tagged** — the production DB is
100 % on the JSON path. `vecio.py:9` records the write cost: 1,122 µs (JSON) vs **7.2 µs** (base64) per
vector, i.e. **156×**.

⚠️ **The vector is stored three times per signal.** Verified on a live row: `signal_clean.embedding`
(7,950 chars) and `kg_nodes.embedding` for the same signal are **byte-identical**; `signal_dedup_index
.semantic_embedding` is a third, separately-encoded copy (7,975 chars). 7,302 of 12,966 dedup rows carry
one. Nothing in the code reconciles or de-duplicates them.

### 1.5 Indexes — what exists, what is banned

**Declared by the pipeline** (`brain/schema.py:38-86`):

- UNIQUE, one per table, all STRING: `signal_dedup_index.content_hash`, `signal_clean.signal_id`,
  `candidate_triples.triple_id`, `entity_resolution_map.mention_id`, `kg_node_facts.fact_id`,
  `review_queue.review_id`, `kg_quarantine.quarantine_id`, `pipeline_alerts.alert_id`,
  `schema_fingerprints.id`, `brain_status.id`, `kg_nodes.node_id`, `kg_edges.edge_id`.
- NON-UNIQUE lookup: `signal_dedup_index.first_seen_raw_id`, `kg_edges.from_node_id`,
  `kg_edges.to_node_id`, `kg_edges.edge_type`.

**What is actually on the live DB: 396 index entries** (`SELECT FROM schema:indexes`) across ~13 write-path
types plus the app tables. `kg_nodes` alone carries indexes on `node_id`, `node_type`, `label`,
`integration`, `created_at`, `updated_at`, `fact_count` — **and every one of them appears TWICE**, once
under a declared name (`kg_nodes[label]`) and once under an auto-generated name
(`kg_nodes_0_232995376980339`). Same duplication on `kg_edges` (18 entries for 9 columns),
`candidate_triples` (26 for 13), `entity_resolution_map`, `integration_raw`. This is the exact
"auto-named leftover beside the declared one" pattern `brain/schema.py:177 repair_stale_indexes()` was
written for — but that function only inspects **7 hard-coded columns** and only acts when a count
disagrees.

**FORBIDDEN, and why (this is a hard project rule, CLAUDE.md §0h):**
> **NO ArcadeDB indexes on `signal_clean`** — a composite `(integration, stream)` index returned **WRONG
> counts (3,127 vs 15,872 ground truth)** for `IN`+`LIKE` shapes.

Consequences that a replacement engine inherits as requirements:
- every `signal_clean` filter is a full scan (`evidence_tools.field_index()` measured **219-233 s cold**
  before its disk cache, 96 % of it in 77 unindexed `WHERE integration=:i AND stream=:s LIMIT 8` probes —
  0.017 s without the WHERE → 0.666 s with it, a **39× penalty**);
- `UPSERT` requires a unique index, so `ingest` emulates it as DELETE-then-INSERT (§0t);
- `repair_stale_indexes` must run before every build because a **stale index silently returns wrong
  counts while a `GROUP BY` returns the truth** — it once made `candidate_triples.lane='S'` report 0 rows
  when there were 7,139, which failed a whole production run.

### 1.6 The transport cap (schema-adjacent, load-bearing)

`brain/arcade.py:128-149`. ArcadeDB's HTTP query API **silently caps results at 20,000 rows** unless the
request *body* carries `limit`; an explicit SQL `LIMIT 200000` does **not** override it. Measured against
87,214 `candidate_triples`: no body limit → 20,000; `LIMIT 200000` → 20,000; `limit=-1` → 87,214. The
client now sends `body["limit"] = ARCADE_ROW_LIMIT` (default **-1**, unbounded). This was firing at
**12,966 rows**: stage 3 saw 20,000 of 67,049 resolved triples (~70 % of the graph never written) and
stage 4's MENTIONS scan saw 20,000 of 24,706.

---

## 2. Bytes per node and per edge, as actually stored

### 2.1 Logical row bytes (UTF-8 of the JSON-serialised column values, live samples)

| row | n | mean bytes | largest column |
|---|---:|---:|---|
| `kg_nodes` signal | 400 | **8,404** | `embedding` 7,977 |
| `kg_nodes` entity | 400 | **6,783** | `embedding` 6,445 |
| `kg_nodes` topic | 140 | **6,806** | `embedding` 6,446 |
| `kg_edges` | 600 | **514** | 3 × 38-byte uuid strings + 34-byte ISO ts |
| `kg_node_facts` | 400 | **373** | 3 × 38-byte uuid strings |
| `signal_clean` | 300 | **8,967** | `embedding` 7,982, `structured_fields` 408 |
| `candidate_triples` | 400 | **569** | 5 × 38-byte uuid strings |
| `entity_resolution_map` | 400 | **312** | |
| `signal_dedup_index` (no vector) | 200 | **439** | |
| `signal_dedup_index` (with vector, 7,302 rows) | 50 | **≈11,049** | 7,974 + 2 × 1,318 |
| `integration_raw` | 200 | **1,013** | `payload` 497 |

**Weighted `kg_nodes` mean, at the live node mix:**

| encoding | bytes/node |
|---|---:|
| **JSON 6-dp (what ships today)** | **7,751** |
| base64 float32 | **4,493** |
| ratio | **1.72×** |

**bytes/edge = 514 logical** (no vector — encoding is irrelevant to edges).

### 2.2 On-disk bytes (`du -b` per bucket / index file, divided by live row count)

| type | bucket B/row | index B/row | note |
|---|---:|---:|---|
| `kg_nodes` | **53,279** | 186,957 | 6.3× its logical 8.4 KB |
| `kg_edges` | **898** | 1,180 | 1.75× logical |
| `kg_node_facts` | 1,186 | 1,244 | |
| `signal_clean` | **87,620** | 2,476 | 9.8× logical |
| `candidate_triples` | 2,366 | 813 | |
| `entity_resolution_map` | 987 | 456 | |
| `integration_raw` | 1,591 | 459 | |
| `signal_dedup_index` | **57,095** | 970 | **130× logical** |

**Write amplification, measured:** logical content of the 8 write-path tables = **0.528 GB**; on disk they
occupy **8.098 GB** → **15.3×**. This engine never compacts what a rebuild deletes: `run_all._reset()`
(`brain/run_all.py:107-115`) does `DELETE FROM signal_dedup_index` + `DELETE FROM signal_clean` and each
stage deletes-and-reinserts its own output, so every full rebuild appends a fresh generation into buckets
whose old pages are not reclaimed.

**And 4.21 GB — 52 % of the entire database — is ORPHANED INDEX FILES.** Cross-referencing the 225
distinct index file stems on disk against the 396 names in `schema:indexes` leaves **27 files present on
disk that no schema index refers to**, including two `kg_nodes` files of **2.0 GB each**
(`kg_nodes_0_134382602690663.328.…nuctidx`, `kg_nodes_0_111706226056044.313.…nuctidx`). Excluding them the
amplification is still **7.4×**.

### 2.3 Extrapolation

Ratios held constant at the measured live values: **4.91 edges/node**, **1.64 facts/node**.

**Logical (payload only, no index, no bloat):**

| nodes | encoding | nodes | edges | facts | **total logical** |
|---|---|---:|---:|---:|---:|
| 10^8 | JSON 6-dp | 0.78 TB | 0.25 TB | 0.06 TB | **1.09 TB** |
| 10^8 | base64 f32 | 0.45 TB | 0.25 TB | 0.06 TB | **0.76 TB** |
| 3×10^9 | JSON 6-dp | 23.25 TB | 7.57 TB | 1.84 TB | **32.66 TB** |
| 3×10^9 | base64 f32 | 13.48 TB | 7.57 TB | 1.84 TB | **22.89 TB** |

**On disk, applying the measured amplification of this engine:**

| nodes | encoding | @7.4× (ex-orphan) | @15.3× (as literally measured) |
|---|---|---:|---:|
| 10^8 | JSON | **8.1 TB** | 16.7 TB |
| 10^8 | base64 | **5.6 TB** | 11.7 TB |
| 3×10^9 | JSON | **242 TB** | 500 TB |
| 3×10^9 | base64 | **169 TB** | 350 TB |

Add to that the **~3× vector duplication** (§1.4) and the staging tables — `candidate_triples` alone is
3.95 rows per node today (89,308 / 22,607) at 569 B, i.e. another **6.7 TB at 3×10^9 nodes** that exists
only as pipeline scratch.

**Honest floor for comparison:** 3×10^9 × 768 × float32 = **9.2 TB of pure vector**, irreducible in this
schema unless the vector leaves the row store (PQ/OPQ, a separate ANN tier, or a smaller dim). JSON
encoding alone costs **+14 TB over that floor at 3×10^9.**

---

## 3. Write-pipeline asymptotics

Full rebuild = `brain/run_all.py:124-142`, 17 stages. Incremental = `brain/run_incremental.py:53-68`,
14 stages, no global reset, no §0 drift, no §3b, no batch topic discovery.

### 3.1 The drain loop and the watermarks

`brain/drain.py:58` `drain(fetch, process, remaining=…, batch_rows=config.BATCH_ROWS)`. `BATCH_ROWS`
= **5,000** (`config.py:85`), `BATCH_MAX_BATCHES` = **2,000** (`config.py:88`). Two guards make it safe:
a **no-progress detector** (rows returned but watermark unchanged → `stalled: True`, stop) and an explicit
`remaining` in every stage's stats so an incomplete stage is visible instead of silent.

The watermarks are:
`integration_raw.pipeline_status` (`raw → b1_done → b2_done → b3_done → clean`) ·
`signal_clean.embedding IS NULL` · `.route IS NULL` · `.t_entities_extracted IS NULL` /
`.s_fields_extracted IS NULL` · `candidate_triples.status` (`entities_extracted / relation_extracted →
verified → resolved → written`).

**Which stages are drained** (grep for `drain`): `stage1_exact`, `stage1_minhash_tight/loose`,
`stage1_semantic`, `stage2_embed`, `stage2_scrape_scope`, `stage_route`, `stage2_s`, `stage2_t`,
`stage2_v`.

**Which are NOT — they load the whole corpus into one process's RAM in a single pass:**
`stage0_drift`, **`stage2_er`**, **`stage3_kg`**, `stage3b_edges`, **`stage4_topics`**, `stage4_online`,
`embed_nodes`.

### 3.2 Per-stage complexity

| stage | file | complexity | bound by |
|---|---|---|---|
| §1.1 exact | `stage1_exact.py` | **O(n)** hash + indexed lookup | DB |
| §1.2/§1.3 MinHash | `minhash_stage.py` | **O(n)** amortised (LSH banding), per (integration,stream) scope | CPU; MinHash permutation array now shared (**252× on the constructor**) |
| §1.4 semantic | `stage1_semantic.py:69-112` | **O(n log n)** HNSW build + 1-NN per row; but `index.init_index(max_elements=len(seed)+len(items))` is a **fresh in-RAM index per scope per batch** | embedder + RAM |
| §2 embed | `stage2_embed.py` | **O(n)** model | **model-bound**; 82 texts/s MPS, **50/s CPU** |
| routing | `stage_route.py` | O(n) | DB |
| §2.S lane-S | `stage2_s.py` | **O(n)** deterministic field mapping | DB writes |
| §2.T lane-T | `stage2_t.py:112-120` | **O(distinct texts)** — identical `normalized_text` is NER'd once and fanned out | **model-bound** (GLiNER2) |
| §2.V verify | `stage2_v.py:131` | **O(distinct pairs)**, `NLI_BATCH`=16 | **model-bound** (DeBERTa-v3) |
| **§2.ER** | `stage2_er.py` | **O(M × E)** — see below | RAM + BLAS |
| §2.ERb embed nodes | `embed_nodes.py:24` | O(new entities), single un-drained query | model |
| **§3 KG write** | `stage3_kg.py` | **O(T) + O(Σ k²)** — see below | RAM |
| §3b weak edges | `stage3b_edges.py` | **O(n²)** — flag-off by default | RAM |
| **§4 topics** | `stage4_topics.py` | **O(n·d·K) + O(K²) + HDBSCAN** | RAM |
| §4-online | `stage4_online.py` | O(new × K) but reloads **every** signal node | RAM |

**§2.ER is quadratic in the entity vocabulary.** `_load_entities()` (`stage2_er.py:57`) pulls **every**
entity node with its embedding into RAM; `_collect_mentions()` (`:91`) runs two un-`ORDER`ed full scans of
`candidate_triples`; then `resolve_one` does `embed_index[etype].best(v)` per mention, which is
`self._mat @ v` over all entities of that type (`_VecIndex`, `:184-226`). That is **O(mentions × entities
× 768)**. The matmul rewrite bought **9× at 20k entities** (measured) — it did not change the exponent.
`_entity_contexts` (`:229`) additionally chunks `to_node_id IN :ids` 400 at a time over the whole
`MENTIONS` edge set; before endpoint materialisation this was **5,556 ms per chunk over 79,650 edges**.

**§3 loads the entire graph frontier into one dict.** `_signal_rows()` (`stage3_kg.py:58`) selects every
extracted `signal_clean` row **including its embedding**; `triples = arcade.query(…)` (`:336`) pulls every
`resolved|verified` triple (89,308 today) in one response; `_shared_pairs_already_written()` (`:187`)
scans **every SHARED_ENTITY edge** to build an in-RAM pair set; `_historical_mentions()` (`:210`) scans
MENTIONS and then re-fetches every mentioning signal node **with its embedding**. Then SHARED_ENTITY pair
generation is literally `[(sl[i], sl[j]) for i … for j …]` (`:495`) — **O(k²) per entity** below the
fan-out cap.

**§4 is the heaviest single stage.** `_load_text_signals` (`:108`) and `_load_all_signals` (`:133`) each
`SELECT node_id, integration, embedding FROM kg_nodes WHERE node_type='signal'` — **two full passes over
every signal vector**. `HDBSCAN.fit_predict` on the dense n×768 matrix (`:161-172`); `_umbrellas` does
`C @ C.T` (`:268`) → **O(K²)**; `arcade.query("SELECT signal_id, integration, stream, structured_fields
FROM signal_clean")` (`:650`) pulls **every payload**; `mentions = arcade.query(…edge_type='MENTIONS')`
(`:730`) pulls every mention edge; the geometry, affinity and entity passes each do `Cmat @ vec` per node
(`:898`, `:926`) → **O(n·K·768)**.

### 3.3 What is cached

| cache | file | measured |
|---|---|---|
| embeddings | `brain/embed_cache.py` — SQLite, key = sha1(model ‖ prompt ‖ dim ‖ text), stores the exact float32 bytes | **991× warm** (byte-identical); cap `BRAIN_EMBED_CACHE_MAX_MB`=4096, trims oldest 25 % by rowid |
| GLiNER2 + NLI outputs | `brain/model_cache.py` | GLiNER2 **8,528×**, NLI **819×** (max Δ 0.0) |
| read-path ANN | `kgstore.ensure_ann()`, warmed at the end of `run_all` (`run_all.py:56`) | avoids a 47-117 s cold HNSW build at query time |

Whole-pipeline effect, measured on a 1,086-row corpus, two identical `run_all` passes: **416.9 s cold →
21.5 s rebuild = 19.4×**, all seven graph metrics identical.

### 3.4 What is batched

`arcade.BatchWriter` (`arcade.py:282`) buffers parameterised mutations and flushes them as one
`sqlscript` per **`KG_WRITE_BATCH` = 200** statements. Params are renamed `:k → :k__bN` and merged.
⚠️ **On any batch error it falls back to per-statement writes — "~200× slower"** and it says so on stdout
(`arcade.py:322`). A real run once logged **310** such fallbacks because the retry classifier did not
match ArcadeDB's real "Concurrent modification … Please retry" text and `_post` raised on the 503 before
consulting it. Both are fixed (`arcade.py:43-56`, full-jitter backoff, `ARCADE_CONFLICT_RETRIES`=6).

### 3.5 What explodes at 10^9

Ordered by when it fails, not by how bad it is:

1. **RAM.** §2.ER, §3, §4 each hold the whole corpus. At 10^9 signals §4's `allXn` alone is
   10^9 × 768 × 4 B = **3.07 PB** of float32 in one numpy array.
2. **HDBSCAN.** Density clustering on a dense n×768 matrix. Unrunnable well below 10^8, and there is no
   incremental path — `stage4_online` explicitly *"NEVER births a topic, NEVER re-clusters"*.
3. **One HTTP response per stage.** `arcade.query` with `limit=-1` materialises the full result set in
   the client. `triples = arcade.query(…)` at 10^9 nodes is ~4×10^9 rows × 569 B = **2.3 TB in one JSON
   response**.
4. **Model throughput.** 50 texts/s on CPU ⇒ 10^9 embeddings = **231 CPU-days** on the production
   8-core box, before GLiNER2 and NLI. The caches make a *rebuild* free; they do nothing for first ingest.
5. **Single-writer ER.** Entity minting is order-dependent (first mention wins), so §2.ER cannot be
   sharded without a coordination protocol that does not exist. CLAUDE.md §0aj says exactly this:
   *"ER must stay single-writer, else duplicate-entity corruption."*
6. **`BATCH_MAX_BATCHES` = 2,000 × `BATCH_ROWS` = 5,000 = a 10,000,000-row ceiling per stage invocation**
   (`config.py:85-88`). Past that a drained stage reports `batch_cap_hit` and stops — visibly, but it
   stops.

---

## 4. Edge semantics

### 4.1 Every edge type produced

| edge_type | direction | producer | trust (`config.py:720`) | live count |
|---|---|---|---:|---:|
| `MENTIONS` | signal → entity | `stage3_kg.py:392` | 0.7 | 26,794 |
| `REL_<predicate>` | entity → entity, or signal → entity | `stage3_kg.py:415,426` | 0.8 (`REL_` prefix) | 9,677 across 10 predicates |
| `SHARED_ENTITY` | signal ↔ signal (emergent) | `stage3_kg.py:486` | 0.9 | 11,505 |
| `HAS_TOPIC` | signal → topic | `stage4_topics.py`, `stage4_online.py` | 0.3 | 13,317 |
| `ENTITY_TOPIC` | entity → topic | `stage4_topics.py:882` | 0.3 | 5,635 |
| `SUBTOPIC_OF` | topic → umbrella | `stage4_topics.py:678` | 0.2 | 113 |
| **`TOPIC_AFFINITY`** | signal/entity → topic | `stage4_topics.py:898`, `stage4_online.py:249` | **0.08** | **44,006** |
| `REFERENCES` | signal → signal | `stage3b_edges.py:181` | 1.0 | 0 (flag-off) |
| `SIMILAR_TO` | signal ↔ signal | `stage3b_edges.py:218` | 0.5 | 0 (flag-off) |
| `TEMPORAL_NEAR` | signal → signal | `stage3b_edges.py:155` | 0.4 | 0 (flag-off) |

Default for anything unlisted: `EDGE_TRUST_DEFAULT` = 0.5. `TOPIC_AFFINITY` is deliberately excluded from
PPR — *"retrieval-only context"* (`config.py:718`).

The `REL_` predicate vocabulary is closed (`config.RELATION_TYPES`: fixes · affects · caused_by ·
reported_by · part_of · has_status · impacts · relates_to) — this is the documented hallucination cap.

### 4.2 Fan-out caps

| knob | value | file | what it bounds |
|---|---:|---|---|
| `KG_SHARED_ENTITY_MAX_FANOUT` | **40** | `config.py:430` | above this many co-mentioning signals, the full O(k²) clique is replaced by `_hub_pairs` — one representative per integration, interconnected, plus ≤40 extras off the first rep (`stage3_kg.py:166-184`) |
| `KG_SHARED_ENTITY_MAX_PER_ENTITY` | **24** | `config.py:431` | hard cap on SHARED_ENTITY edges emitted per entity |
| `KG_SHARED_ENTITY_CONTEXT_COSINE` | 0.52 | `config.py:432` | two signals must be this close before a context-requiring entity may bridge them |
| `DEFERRED_TEMPORAL_MAX_PER` / `_SIMILAR_MAX_PER` / `_REF_MAX_PER` | 20 / 10 / 20 | `config.py:1125-1128` | §3b per-signal caps |
| `TOPIC_AFFINITY_TOP_K` | **1** | `config.py:480` | edges per *source* node |
| **(none)** | — | — | **no cap on TOPIC_AFFINITY / HAS_TOPIC / ENTITY_TOPIC in-degree at the topic** |

Two more quality gates, not caps: `entity_quality.is_linkable_across_signals` (`entity_quality.py:181`)
refuses SHARED_ENTITY for a single-token or generic-head name, and `_confident_topic`
(`stage4_topics.py:575`) refuses an entity's topic vote unless its top topic holds **≥60 %** of its votes.

### 4.3 Where hubs and supernodes actually form — measured

Top in-degree in the live graph:

| node | node_type | label | in-degree | breakdown |
|---|---|---|---:|---|
| `49a6d261…` | topic | *Reporting Medical Device · Repro Events Min* | **6,373** | TOPIC_AFFINITY 4,078 · HAS_TOPIC 2,249 · ENTITY_TOPIC 46 |
| `d3011495…` | topic | *Nullpointerexception Retry Exhausted* | **5,199** | **TOPIC_AFFINITY 5,169** · HAS_TOPIC 27 · ENTITY_TOPIC 3 |
| `38e7b3cc…` | topic | *Seeing Flakiness* | **2,835** | TOPIC_AFFINITY 2,765 · HAS_TOPIC 53 |

**The supernode factory is `TOPIC_AFFINITY`, not `SHARED_ENTITY`.** The caps are all on the *source* side
(top-K = 1 per orphan signal), so a topic's in-degree is bounded only by the corpus. The second row is the
clearest case: a topic with **27 real members carries 5,169 affinity edges** — 190 attached records per
member. At 22,607 nodes that is already 4.9 % of the graph pointing at one vertex; the mechanism is
`argmax` over topic centroids with **no floor and no ceiling** (`stage4_topics.py:884-900`), so it scales
linearly with n and produces exactly `K` supernodes of size `n/K`.

Entity hubs are, by contrast, well-controlled: top MENTIONS in-degree is **297**, and top *out*-degree
across all edge types is 926.

---

## 5. Determinism and idempotency guarantees

### 5.1 What is guaranteed today (and how it was won)

| guarantee | mechanism | evidence |
|---|---|---|
| **Stable signal identity across rebuilds** | `signal_id = uuid5(_SIGNAL_NS, raw_id)` (`stage1_semantic.py:157`) | it was `uuid4()`; because §3 builds SHARED_ENTITY pairs from `sorted(signal_ids)` then truncates at the fan-out cap, re-randomising the ids cut a **different subset every rebuild** — measured `kg_edges` 4,829 vs 4,806 on identical input **with the model caches disabled** |
| **Stable ER outcome** | mentions sorted on `(sid, type, name, role, tid)` before resolution (`stage2_er.py:309`) | the docstring had claimed stable order for months while the code used raw DB row order from two un-`ORDER`ed queries; mention order decides which node wins a merge |
| **Byte-identical model outputs on re-run** | `embed_cache` + `model_cache` return the exact stored bytes | embeddings 991×, GLiNER2 8,528×, NLI 819× — all verified identical, not approximate |
| **Full-rebuild reproducibility** | all of the above, together | two full `run_all` passes on 1,086 rows: **all seven graph metrics identical** (signal_clean 1078 · triples 5868 · verified 4603 · entities 1189 · kg_nodes 2282 · kg_edges 4840 · facts 2509) |
| **Idempotent re-entry** | every stage is watermark-driven and self-resetting; `stage3_kg` UPSERTs signal nodes by `node_id`; `_shared_pairs_already_written()` re-reads persisted pairs so a crashed batch cannot double-write | `run_all.py:187-198`: *"A hard kill mid-stage is SAFE"* |
| **Cross-batch dedup correctness** | batches after the first are forced `incremental=True`, pre-seeding LSH/HNSW from persisted signatures/vectors | Gate B: batched (6 batches) == single batch, per-record verdicts identical, **all 8 cross-batch duplicates still caught** |
| **Deterministic tie-breaks** | `_VecIndex.best` reproduces the old strict-`>` loop exactly via `argmax` (first max wins); `_top_affinity_indices` uses `kind="mergesort"` (stable) | `stage2_er.py:194-200`, `stage4_topics.py:572` |
| **Retry safety** | a `sqlscript` batch is ONE atomic transaction, so a retried batch cannot double-apply | `arcade.py:29-42` |
| **Atomic status transitions** | `UPDATE … WHERE triple_id IN :ids AND (status='resolved' OR status='verified')` | `stage3_kg.py:540-545` |

### 5.2 What is NOT guaranteed

- **HDBSCAN topic ids are re-minted on every batch run.** `stage4_topics.reset()` (`:75-78`) deletes every
  topic/umbrella vertex; `_new_topic` mints a fresh `uuid4`. Topic identity does not survive a rebuild.
  §0aj records this as a known, unfixed issue.
- **Topic *labels*** come from an LLM naming pass (`_embed_name_topics` + `arcade.command("UPDATE
  kg_nodes SET label=…")`, `:873`) — hosted-model, not byte-reproducible.
- **`stage3b_edges` is flag-off** (`WRITE_DEFERRED_EDGES` default 0), so REFERENCES/SIMILAR_TO/
  TEMPORAL_NEAR determinism is untested in production.

### 5.3 What a new storage engine **must** preserve

1. **Content-derived, rebuild-stable node ids** — anything downstream of a `sorted(ids)`-then-truncate is
   silently order-sensitive. This is the single most expensive lesson in the file.
2. **Deterministic iteration order wherever a merge target is chosen** (ER) or a list is capped
   (SHARED_ENTITY, affinity top-K).
3. **Watermark-driven, crash-resumable, idempotent stages** — re-processing one record must be a no-op,
   and `remaining` must be reportable so an incomplete stage is loud rather than silent.
4. **Provenance on every write** — `source_signal_id` + `evidence_span` + `confidence` + `check_passed`
   on every edge and fact. This is the anti-hallucination contract (CLAUDE.md §7), not an optimisation.
5. **Exact counts.** `evidence_tools` promises exact numbers; the 20,000-row transport cap and the
   composite-index wrong-count bug both violated it silently. **A new engine must make silent truncation
   structurally impossible.**
6. **Atomic multi-statement batches** so a retry cannot double-apply.
7. **A vector codec that reads every historical format** — `vecio.decode` accepts JSON and base64 so the
   format can be flipped in either direction on a live DB with no migration. A half-migrated database
   must remain a supported state.
8. **No lossy dedup across distinct business identities** — `DEDUP_EXTERNAL_ID_IDENTITY`: two distinct
   non-empty `external_id`s in one integration are distinct objects and must never collapse on similarity
   (the text-only behaviour deleted 1,407 distinct records).

---

## 6. The 10 things that cannot survive 1000×

Ranked by severity = (does it produce a *wrong* graph) > (does it stop working) > (does it cost too much).

| # | Defect | file:line | why it dies at 10^9 |
|---|---|---|---|
| **1** | **§4 topics loads every signal vector into one numpy matrix, twice, and runs HDBSCAN on it.** `_load_text_signals` and `_load_all_signals` are separate full passes. | `brain/stage4_topics.py:108`, `:133`, `:166` | 10^9 × 768 × float32 = **3.07 PB** in RAM. Density clustering has no incremental form; `stage4_online` explicitly never re-clusters, so the topic layer — which is the read path's *only* entry point (§8) — simply stops being buildable. |
| **2** | **§2.ER is O(mentions × entities) with the whole entity vocabulary resident, and is structurally single-writer.** | `brain/stage2_er.py:57` (`_load_entities`), `:184` (`_VecIndex.best`) | The 9× matmul win did not change the exponent. Entity minting is first-mention-wins, so it cannot be sharded without a coordination protocol that does not exist. At 10^9 signals with today's 0.66 entities/signal that is ~6.6×10^8 entities × 768 floats resident. |
| **3** | **§3 pulls the entire triple set and the entire SHARED_ENTITY edge set into process memory in single queries.** | `brain/stage3_kg.py:336` (`triples = arcade.query`), `:187` (`_shared_pairs_already_written`), `:58` (`_signal_rows`, selects `embedding`) | 3.95 triples/node today ⇒ ~4×10^9 rows × 569 B = **2.3 TB in one HTTP response**, plus the full signal-vector set. §3 is not drained at all. |
| **4** | **`TOPIC_AFFINITY` has no in-degree cap: it manufactures K supernodes of size n/K.** | `brain/stage4_topics.py:898`; `brain/stage4_online.py:249`; `config.TOPIC_AFFINITY_TOP_K=1` (`config.py:480`) | **Measured:** one topic with 27 real members already carries **5,169** affinity edges (in-degree 5,199 = 4.9 % of a 22.6k-node graph). It is `argmax` with no floor and no ceiling, so in-degree grows linearly with n. At 10^9 that is ~10^7-edge vertices — fatal for any adjacency layout, PPR, or partitioner. |
| **5** | **The vector is written three times per signal, in a 1.7×-inflated lossy text encoding, with `VECTOR_FORMAT` still defaulting to `json`.** | `brain/config.py:113`; `brain/vecio.py:40`; `signal_clean.embedding` ≡ `kg_nodes.embedding` (verified byte-identical) + `signal_dedup_index.semantic_embedding` | Measured 7,977 B vs 4,102 B per vector and **156× slower to encode**. At 3×10^9 nodes the JSON choice alone costs **+9.8 TB of logical payload**, and the triplication multiplies whatever remains. |
| **6** | **No compaction: measured 15.3× write amplification, and 52 % of the database is orphaned index files.** | `brain/run_all.py:107-115` (`_reset` = bulk DELETE), plus every stage's own `reset()` | Live: 0.528 GB logical → 8.098 GB on disk. `kg_nodes` = 53,279 B/row on disk vs 8,404 B logical; `signal_dedup_index` = 57,095 vs 439 (**130×**). Two unreferenced `kg_nodes` index files of 2.0 GB each. At 3×10^9 nodes the same ratio turns a 33 TB graph into **500 TB**. |
| **7** | **396 indexes over ~13 write-path types, every one duplicated, and a stale index returns WRONG counts with no error.** | `brain/schema.py:177` (`repair_stale_indexes`, watches only 7 hard-coded columns) | Already caused a production failure: `candidate_triples.lane='S'` reported 0 rows when there were 7,139, so `stage2_s.reset()` matched nothing, timed out, and failed the run as "ArcadeDB unreachable". The repair check is `GROUP BY` + top-4-value probes per watched column — itself a full scan, so the detector is the next thing to become unaffordable. |
| **8** | **The business fields are inside a JSON *string* that cannot be indexed, and `signal_clean` is forbidden an index anyway.** | `signal_clean.structured_fields`; CLAUDE.md §0h ban (composite index returned **3,127 vs 15,872**) | Every filter is a full scan. Measured today: `field_index()` **219-233 s cold**, 96 % of it in 77 unindexed `WHERE integration=:i AND stream=:s LIMIT 8` probes — 0.017 s without the WHERE vs 0.666 s with it (**39×**), and `LIMIT 1` costs the same as `LIMIT 100`. At 1000× this is the read path's floor, not its tail. |
| **9** | **Model throughput on first ingest — the caches make rebuilds free and do nothing for new data.** | `brain/embed_cache.py:10-15` (**82 texts/s MPS, 50/s CPU**); `brain/config.py:160` `GLINER_MODEL_BATCH=16`; `config.py:1087` `NLI_BATCH=16` | 10^9 embeddings at 50/s = **231 CPU-days** on the 8-core production box, before GLiNER2 and DeBERTa. The documented `GLINER_BATCH` "MPS saturation" win was **measured not to exist** (median 1.40 s vs 1.34 s, 64 won 1/3 pairs) because `normalized_text` averages 89 chars. There is no distributed inference path. |
| **10** | **Every stage's completion depends on one unbounded HTTP result set, and the guard against it is a hard 10M-row ceiling.** | `brain/arcade.py:78` (`ARCADE_ROW_LIMIT = -1`), `:149`; `brain/config.py:85-88` (`BATCH_ROWS`=5,000 × `BATCH_MAX_BATCHES`=2,000) | The 20,000-row silent truncation was fixed by making results **unbounded**, which trades silent wrongness for unbounded client memory. Seven stages are not drained at all. A drained stage that exceeds 10M rows reports `batch_cap_hit` and stops. And `BatchWriter` degrades to **~200× slower per-statement writes** on any batch error (`arcade.py:322`) — 310 such fallbacks were observed in one real run. |

---

## 7. One-paragraph summary for the redesign

At 22,607 nodes this write path is **correct, reproducible and well-instrumented** — and it costs
**7.58 GiB, 358 KB per node, at 15.3× write amplification**, with the graph's single hottest vertex
already holding 4.9 % of all edges. The correctness properties were expensive to win (uuid5 signal ids,
sorted ER mentions, atomic batches, exhaustive provenance, `remaining` on every stage) and are the part
worth carrying forward verbatim. The storage model is not: one heterogeneous vertex type discriminated by
a string, business data locked inside an unindexable JSON string on a table that is *forbidden* an index,
a 768-d float32 vector serialised to lossy text and stored three times, an uncapped nearest-centroid edge
that manufactures supernodes by construction, and three of the most important stages (`ER`, `KG write`,
`topics`) that hold the entire corpus in one process's RAM with no drain loop at all.

---

*Measured 2026-08-02 against live `atmos_kg`. Reproduce with:
`docker exec <arcadedb> du -b /home/arcadedb/databases/atmos_kg/*` and
`SELECT FROM schema:indexes` / per-type `count(*)` via `brain.arcade.query`.*
