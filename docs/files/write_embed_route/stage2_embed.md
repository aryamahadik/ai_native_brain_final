# stage2_embed.py — Populate every survivor's 768-d vector + its grounded embed receipt

**Location:** `brain/stage2_embed.py` · **Subsystem:** Write Path · Embed + Enrich · **~137 lines** · **System python3 brain pipeline** (never `.venv`)

---

## What it is

Stage 2 Embed is the point in the write-path pipeline where every deduplicated signal in
`signal_clean` receives its permanent 768-dimensional embedding from EmbeddingGemma-308M.
For narrative signals (Slack messages, Jira issues, GitHub comments — route T/H) it reuses
the vector already computed by Stage 1.4 semantic dedup, achieving zero drift because the
same model, same prompt, and same source text produced both. For structured signals (Stripe
charges, Amplitude events, GDrive files — route S) it computes a *fresh* embedding from a
grounded, human-readable sentence templated from the record's structured fields, because
those records have near-empty `normalized_text` that would otherwise yield a meaningless
vector. The stage also writes `signal_clean.embed_text` — the exact text that was embedded —
serving as an auditable receipt used downstream by the topic-geometry content gate, the KG
graph explorer's node-detail panel, and the data-flow walkthrough UI.

---

## Where it sits

**Called by:** `brain/run_all.py` as stage 2 in the 15-stage full pipeline; also invocable
directly via `python3 -m brain.stage2_embed [--dry-run] [--reset] [--limit N]`.

**Calls / imports:**
- `brain.arcade` — pooled ArcadeDB HTTP client; `arcade.query()` for reads, `arcade.BatchWriter` for batched writes.
- `brain.config` — `EMBED_DIM` (768), `EMBED_BATCH` (64), `EMBED_MAX_CHARS` (2000), `ENRICH_TEXT_MIN_WORDS` (5), `SAMPLE_CAP` (20000).
- `brain.embedder` — shared singleton `SentenceTransformer` (EmbeddingGemma-308M on MPS/CUDA/CPU); `embed(texts, batch_size)` returns L2-normalized numpy arrays.
- `brain.enrich` — `embed_text_for(integration, stream, normalized_text, structured_fields)`: decides whether to use the raw text or a field-templated summary.

**Reads from DB:**
- `signal_clean` — rows where `embedding IS NULL` (idempotent: only unembedded survivors are processed). Fields: `signal_id`, `raw_id`, `integration`, `stream`, `normalized_text`, `structured_fields`.
- `signal_dedup_index` — rows where `semantic_embedding IS NOT NULL`. Fields: `first_seen_raw_id`, `semantic_embedding`. These are the 768-d vectors Stage 1.4 wrote during semantic dedup.

**Writes to DB:**
- `signal_clean.embedding` — JSON-serialized unit-norm 768-d list for each survivor.
- `signal_clean.embed_text` — the exact text that was embedded (receipt).

**Downstream consumers of `embedding`:**
- `brain/stage4_topics.py` — HDBSCAN clustering, nearest-centroid geometry, umbrella merge.
- `brain/read/score.py` (read path) — EmbeddingGemma cosine scoring for the R5 Node-Jury pre-filter.
- `brain/read/ppr.py` — Personalized PageRank recall over the KG.
- `brain/read/lookup_agent.py` — semantic search over signal embeddings.
- `brain/stage2_er.py` — embedding-blocking for entity resolution (descriptive entity types).

**Downstream consumers of `embed_text`:**
- `brain/stage4_topics.py` — the `TOPIC_POPULATE_MIN_WORDS` / `TOPIC_POPULATE_MIN_TEXT_LEN` content gate (reads `normalized_text`, NOT `embed_text`, deliberately — see moat).
- `server.py` `/api/brain/trace` — displayed in the data-flow walkthrough UI as "what the vector means".
- KG graph explorer node-detail panel — shows `embed_text` for structured signal nodes.

---

## Code walkthrough

### Module docstring (lines 1–23)

Establishes the two-regime design contract upfront:

- **Narrative survivors** (rich `normalized_text`) → their Stage 1.4 semantic vector is *reused*. No re-encoding. `embed_text = normalized_text`.
- **Structured survivors** (sparse text) → never embedded by Stage 1.4; embedded *fresh* from a grounded field summary. `embed_text = that summary`.

The docstring explicitly names the downstream tables written (`signal_clean.embedding` and `signal_clean.embed_text`) and states the idempotency guarantee.

---

### `reset()` (line 33)

```python
def reset():
    arcade.command("UPDATE signal_clean REMOVE embedding")
    arcade.command("UPDATE signal_clean REMOVE embed_text")
```

Two ArcadeDB `REMOVE` commands that strip both columns from every row in `signal_clean`. Called only when `--reset` is passed AND `dry_run` is False. Makes the stage fully re-runnable on a populated table without leaving stale vectors from a prior schema or model version.

---

### `_load_reuse_map()` (lines 38–56)

```python
def _load_reuse_map():
    rows = arcade.query(
        "SELECT first_seen_raw_id, semantic_embedding FROM signal_dedup_index "
        "WHERE semantic_embedding IS NOT NULL"
    )
    out = {}
    for r in rows:
        rid, emb = r.get("first_seen_raw_id"), r.get("semantic_embedding")
        ...
        vec = json.loads(emb) if isinstance(emb, str) else emb
        ...
        if isinstance(vec, list) and len(vec) == config.EMBED_DIM:
            out[rid] = vec
    return out
```

Builds a `{raw_id: 768-d list}` lookup from `signal_dedup_index`. Only rows with a non-null `semantic_embedding` and correct dimensionality (`== config.EMBED_DIM`, i.e. 768) are admitted — a malformed or truncated vector from a prior run is silently skipped rather than written as a bad embedding. The `json.loads` branch handles the case where ArcadeDB returned the vector as a JSON string rather than a native list. This map is keyed on `first_seen_raw_id` (the dedup index's pointer to the canonical survivor), which matches `signal_clean.raw_id`.

**Why this matters:** Stage 1.4 already spent compute encoding narrative text through EmbeddingGemma with the `Classification` prompt. This map turns that sunk cost into a free cache — reusing the vector avoids re-running inference on ~70% of survivors (the narrative route-T/H records).

---

### `_normalize_vec(vec)` (lines 59–61)

```python
def _normalize_vec(vec):
    n = math.sqrt(sum(float(x) * float(x) for x in vec)) or 1.0
    return [round(float(x) / n, 6) for x in vec]
```

Pure-Python L2 normalization, rounded to 6 decimal places. Applied to *both* reused and freshly computed vectors. The comment in `run()` explains why even reused vectors are re-normalized: Stage 1.4 stored them with different rounding. Re-normalizing ensures that cosine similarity computed as a dot product downstream is numerically correct regardless of which path produced the vector.

---

### `run(dry_run, do_reset, limit)` (lines 64–124) — the main function

This is the only substantive function; it orchestrates the full embed pass.

#### 1. Fetch unembedded survivors (lines 68–72)

```python
cap = int(limit or config.SAMPLE_CAP)
rows = arcade.query(
    "SELECT signal_id, raw_id, integration, stream, normalized_text, structured_fields "
    f"FROM signal_clean WHERE embedding IS NULL LIMIT {cap}"
)
reuse = _load_reuse_map()
```

`SAMPLE_CAP` defaults to 20,000. The `WHERE embedding IS NULL` clause is the idempotency mechanism — a re-run after a partial failure only processes the rows not yet written.

#### 2. Decide embed_text and reuse eligibility per row (lines 78–97)

```python
for r in rows:
    nt = (r.get("normalized_text") or "")
    et = enrich.embed_text_for(r.get("integration"), r.get("stream"),
                               nt, r.get("structured_fields"))
    final_text[r["signal_id"]] = et
    if et.strip() != nt.strip():
        stats["enriched"] += 1
    rid = r.get("raw_id")
    if et.strip() == nt.strip() and rid in reuse:
        final[r["signal_id"]] = _normalize_vec(reuse[rid])
        stats["reused"] += 1
    else:
        fresh_rows.append(r)
        fresh_texts.append(et[:config.EMBED_MAX_CHARS])
```

The reuse condition is strict: `et.strip() == nt.strip()` — the embed text must be *exactly* the normalized text (narrative path). If `enrich.embed_text_for` returned a field-templated summary (even slightly different from `normalized_text`), the record must be embedded fresh from that new text. This prevents a reused Stage 1.4 vector from being associated with a different text in `embed_text`.

`et[:config.EMBED_MAX_CHARS]` truncates at 2,000 characters before encoding — a hard cap against pathologically long records blowing up the model's context window or producing truncated vectors with undefined semantics.

The `enriched` counter tracks how many structured records got a templated summary rather than bare `normalized_text`. This surfaces in the pipeline run stats.

#### 3. Embed the fresh batch (lines 99–114)

```python
if fresh_texts:
    if dry_run:
        stats["examples"] = [...][:8]
    else:
        vecs = embedder.embed(fresh_texts, batch_size=config.EMBED_BATCH)
        for r, v in zip(fresh_rows, vecs):
            final[r["signal_id"]] = _normalize_vec(v)
    stats["embedded_fresh"] = len(fresh_rows)
```

`embedder.embed` is called *once* for the entire fresh batch (default batch size 64, MPS-accelerated). The docstring notes this uses `config.EMBED_PROMPT = "Classification"` — the same prompt used in Stage 1.4 — which is why the fresh structured-signal vectors land in the same 768-d space as the reused narrative vectors. The two subpopulations are metrically compatible.

In dry-run mode, up to 8 example enriched records are returned in `stats["examples"]` for inspection, but no model inference is run and nothing is written.

#### 4. Batch-write to ArcadeDB (lines 116–122)

```python
bw = arcade.BatchWriter()
for sid, vec in final.items():
    bw.add("UPDATE signal_clean SET embedding = :emb, embed_text = :t WHERE signal_id = :sid",
           {"emb": json.dumps(vec), "t": final_text.get(sid, ""), "sid": sid})
    stats["written"] += 1
bw.flush()
```

`arcade.BatchWriter` accumulates parameterized SQL statements and flushes them as ArcadeDB `sqlscript` batches (one HTTP round-trip per `KG_WRITE_BATCH` = 200 statements). This is the primary write-performance mechanism — a 2,000-row pass makes ~10 HTTP calls instead of 2,000. Both `embedding` and `embed_text` are written atomically in the same `UPDATE`, so no row can have a vector without its receipt or vice versa.

---

### `main()` (lines 127–137)

CLI entry point via `argparse`. Accepts `--dry-run`, `--reset`, `--limit N`. Prints `run()` stats as JSON to stdout so the pipeline runner can parse them.

---

## Data in → Data out

**Inputs:**

| Source | Table / Field | Notes |
|---|---|---|
| ArcadeDB | `signal_clean.signal_id` | row identity |
| ArcadeDB | `signal_clean.raw_id` | links to dedup index for reuse |
| ArcadeDB | `signal_clean.integration` | passed to `enrich.embed_text_for` |
| ArcadeDB | `signal_clean.stream` | passed to `enrich.embed_text_for` |
| ArcadeDB | `signal_clean.normalized_text` | narrative text; used directly for T/H routes |
| ArcadeDB | `signal_clean.structured_fields` | JSON string; parsed for structured enrichment |
| ArcadeDB | `signal_dedup_index.first_seen_raw_id` | key for reuse map |
| ArcadeDB | `signal_dedup_index.semantic_embedding` | reused 768-d vectors from Stage 1.4 |
| `brain.config` | `EMBED_DIM=768`, `EMBED_BATCH=64`, `EMBED_MAX_CHARS=2000`, `ENRICH_TEXT_MIN_WORDS=5`, `SAMPLE_CAP=20000` | all env-overridable |

**Outputs:**

| Destination | Table / Field | Shape |
|---|---|---|
| ArcadeDB | `signal_clean.embedding` | JSON string of 768-d unit-norm float list, 6 decimal places |
| ArcadeDB | `signal_clean.embed_text` | string; the exact text that was embedded (receipt) |
| Return value | `stats` dict | `{dry_run, reset, survivors, reused, embedded_fresh, enriched, written, [examples]}` |

The `stats` dict is consumed by `run_all.py` for the live progress display and by the CLI for operator visibility.

---

## The moat

**One shared vector space — the cross-integration superpower.** All 18 integrations, all signal types, all routes (S/H/T) land in the *same* 768-d EmbeddingGemma space. A GitHub "cart bug fix" commit and a Jira "checkout failure" issue can be measured as 0.64 cosine apart — not because of any rule, but because the model's geometry captures semantic proximity. Topic discovery (Stage 4 HDBSCAN) and read-path PPR retrieval both inherit this: cross-integration clusters and cross-tool recall fall out for free without any hand-coded linkage. A competitor storing tool-specific embeddings from different models would have incommensurable vector spaces and could not do this.

**Zero vector-space drift between dedup and embed.** Stage 1.4 uses EmbeddingGemma + `Classification` prompt for semantic dedup. Stage 2 reuses those exact vectors for narrative signals and encodes fresh structured-signal summaries with the *same model and same prompt*. Because the same model is used throughout (including the read path's cosine scoring in `brain/read/score.py`), there is no dimension mismatch, no prompt-space shift, and no re-encoding cost on ~70% of the corpus. A system that used one model for dedup and a different model for retrieval would suffer silent relevance drift.

**Grounded enrichment — structured signals become meaningful without hallucination.** A Stripe charge record's `normalized_text` might be empty or a single word ("charge"). Embedding that would place it at a random point near the corpus centroid, making it unreachable by topic geometry and invisible to semantic search. The `enrich.embed_text_for` / `_structured_summary` path assembles a human-readable sentence — `"stripe charges. failed, 4900, acme.com, SAVE20 promo order"` — from *literal field values* via the same curated Lane-S field mapping used for KG triple extraction. Nothing is invented. The receipt in `embed_text` is stored alongside the vector so any downstream consumer (the UI, the topic geometry gate, a future audit) can verify exactly what the vector represents.

**The `embed_text` ≠ `normalized_text` split prevents fake topic membership.** The topic-geometry gate in Stage 4 deliberately tests `normalized_text` (raw, sparse) against the `TOPIC_POPULATE_MIN_WORDS` / `TOPIC_POPULATE_MIN_TEXT_LEN` thresholds — not `embed_text`. This is a deliberate anti-hallucination decision: a templated field-dump like `"stripe charges. events"` embeds close to the dense checkout-failure centroid and would clear the cosine floor as noise, producing fake topic membership. By gating on bare `normalized_text`, structured signals can only join a topic via a *shared resolved entity* (a grounded hard link), never via geometry-on-stubs. The vector enrichment improves ER blocking and semantic search without opening a hallucination path into topic membership.

**The cost principle.** EmbeddingGemma is a 308M-parameter CPU/MPS-runnable model — near-free per record at the pipeline's 2,000–20,000 survivor scale. No LLM is invoked here. The ~70% reuse from Stage 1.4 further eliminates redundant inference. Even at 917,000-row scale (the scale-verified configuration), this stage is a deterministic batch-encode job with no API calls, no rate limits, and no per-record cost.

**Idempotency and safety.** The `WHERE embedding IS NULL` filter means a failed mid-run can be restarted without re-encoding already-written rows or corrupting the DB state. `--reset` is explicit and opt-in. The pipeline targets `atmos_kg` (never `atmos`) because `BRAIN_DB` is injected by the subprocess spawner in `server.py` at launch time.

---

## Website angle

- **"One shared AI brain across 18 tools — not 18 siloed search indexes."** Every signal from Stripe, Jira, GitHub, Mixpanel, and 14 other tools is encoded into the *same* 768-dimensional space, so the AI can measure "a failed charge and a checkout bug are the same incident" without any manual cross-tool rules. Proof: checkout-failure Jira issues and Stripe declined charges land 0.56–0.65 cosine apart and cluster into the same topic automatically.

- **"Grounded enrichment: structured data gets meaning without fabrication."** Payment events, analytics telemetry, and file-system records are sparse by nature — their text fields are empty or terse. Atmos synthesizes a human-readable description from their *literal field values* (amount, status, promo code, customer ID) before encoding, giving structured signals a meaningful position in the shared vector space. The exact text used for encoding is stored as an auditable receipt visible in the graph explorer.

- **"Zero hallucinated topic membership — by design."** Structured signals can only join a topic through a *proven shared entity* (a promo code or version number that also appears in a text record), never through embedding proximity alone. This is enforced by a deliberate architectural split: enriched embeddings power search and entity resolution, but topic assignment requires a grounded hard link. The hallucination firewall is built into the data pipeline, not bolted on afterward.
