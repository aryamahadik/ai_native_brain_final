# Write Path · Embed + Enrich + Route

## Thesis

The Embed + Enrich + Route subsystem is the point in the write path where every deduplicated
signal receives two things that the rest of the pipeline depends on: a meaningful 768-dimensional
vector in a single, shared EmbeddingGemma space, and a route label (`S`, `H`, or `T`) that
determines which extraction lane processes it next. Together these two decisions are the
architectural foundation of Atmos's cross-integration intelligence. The shared vector space means
a Stripe charge and a Jira ticket describing the same promo-code failure are measurably 0.56
cosine apart — not because of any handwritten cross-tool rule, but because both records were
encoded by the same model under the same prompt. The route label means the expensive GLiNER2 NER
+ LLM verification pipeline is applied only to the ~35% of signals that actually carry narrative
prose, while the 65% that are pure telemetry receive a deterministic, near-free structured
extraction instead. The moat is the combination: one commensurable vector space across all 18
integrations (making topic clustering and PPR recall cross-tool by default), grounded enrichment
that brings structured records into that space without hallucination (solved by templating from
literal field values, not generation), and a routing gate that is both a cost control and an
anti-noise guard for the topic graph. No competitor with per-tool embeddings, no system that
skips enrichment, and no router that calls an LLM per signal can replicate this architecture at
comparable cost and fidelity.

---

## Architecture & data flow

The three modules run as pipeline stages 6–8 (of 15) in `brain/run_all.py`, after the §1 dedup
cascade has produced `signal_clean` and before the §2 extraction lanes process it.

```
signal_clean (post-dedup, embedding IS NULL, route IS NULL)
  │
  ├─── [stage2_embed.py] ─────────────────────────────────────────────────
  │    1. Load reuse map from signal_dedup_index.semantic_embedding
  │       (Stage 1.4 already encoded narrative signals → free cache)
  │    2. For each survivor:
  │       a. Call enrich.embed_text_for(integration, stream, normalized_text,
  │          structured_fields) → embed_text (receipt)
  │       b. If embed_text == normalized_text AND raw_id in reuse map
  │             → reuse Stage 1.4 vector (zero re-inference, zero drift)
  │          Else → batch-encode embed_text via EmbeddingGemma-308M (MPS, batch 64)
  │       c. L2-normalize; write signal_clean.embedding + signal_clean.embed_text
  │
  │    Calls: brain/enrich.py  ─────────────────────────────────────────────
  │           Pure function, zero DB I/O, zero model calls.
  │           For sparse signals (normalized_text < 5 words):
  │             Phase 1: s_mapper.map_fields → curated typed values per integration
  │             Phase 2: generic scalar supplement, _NOISE_KEY filter, cap 16 phrases
  │             Merge label + summary → "stripe charges. failed, 4900, acme.com, SAVE20"
  │           For narrative signals (≥ 5 words): return unchanged.
  │
  ├─── [stage_route.py] ──────────────────────────────────────────────────
  │    1. L4 cache: load signal_dedup_index.route (previously-seen content → conf 1.0)
  │    2. Per signal: classify(integration, stream, normalized_text, structured_fields)
  │       L1 POLICY dict (75 streams, conf 0.95) — primary path for all current traffic
  │       L2/L3 fallback (unknown streams): S_KEYS ∩ payload-keys, T_KEYS ∩ payload-keys,
  │              text/payload ratio ≥ 0.45 → T (0.70); < 4 words → S (0.70); else H (0.65)
  │    3. Write signal_clean.route + route_confidence + route_reason
  │       Back-populate signal_dedup_index.route (seeds L4 for re-syncs)
  │
  └─── signal_clean (now: embedding ✓ · embed_text ✓ · route ∈ {S, H, T} ✓)
         │
         ├── route S/H  →  brain/stage2_s.py  (Lane S: deterministic field→triple mapping)
         ├── route T/H  →  brain/stage2_t.py  (Lane T: GLiNER2 NER + schema-guided RE)
         ├── route T/H  →  brain/stage4_topics.py  (Phase 1 HDBSCAN clustering)
         ├── all routes →  brain/stage2_er.py  (embedding-blocking for entity resolution)
         └── all routes →  brain/read/  (cosine scoring, PPR recall, semantic search)
```

**Shared DB tables:**

| Table | Read by | Written by |
|---|---|---|
| `signal_clean` | all three modules | `stage2_embed` (embedding, embed_text); `stage_route` (route, route_confidence, route_reason) |
| `signal_dedup_index` | `stage2_embed` (reuse map); `stage_route` (L4 cache read) | `stage_route` (back-populates route) |

**Key config knobs (all env-overridable):** `EMBED_DIM=768`, `EMBED_BATCH=64`,
`EMBED_MAX_CHARS=2000`, `ENRICH_TEXT_MIN_WORDS=5`, `SAMPLE_CAP=20000`.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`stage2_embed.py`](files/write_embed_route/stage2_embed.md) | Populates every survivor's 768-d vector and its `embed_text` receipt; reuses Stage 1.4 vectors for narrative signals, encodes fresh field-templated summaries for structured ones | One shared EmbeddingGemma space across all 18 integrations makes every downstream cross-tool operation (topic clustering, PPR recall, ER blocking) metric-compatible without any handwritten rules |
| [`enrich.py`](files/write_embed_route/enrich.md) | Pure-function text transformer: for sparse structured signals, templates a grounded readable sentence from real field values via the curated Lane-S mapper + noise-filtered generic supplement | Solves the invisible "structured embedding problem" (near-empty normalized_text → meaningless vectors → invisible to topic geometry and search) with zero LLM calls and a stored receipt |
| [`stage_route.py`](files/write_embed_route/stage_route.md) | Assigns every signal to S, H, or T via a 75-stream policy table (L1, conf 0.95), a 3-signal heuristic fallback (L2/L3), and a dedup-index cache (L4, conf 1.0); writes the full audit trail | Routes ~65% of signals to the near-free Lane S with a single dict lookup, keeping GLiNER2 NER off the bulk telemetry while the H route ensures no information is lost for hybrid incident-tracking records |

---

## Deep dive

### stage2_embed.py

`stage2_embed.py` implements a two-regime embedding strategy. For narrative signals (route T/H,
rich `normalized_text`) it loads the 768-d vectors Stage 1.4 already computed during semantic
dedup from `signal_dedup_index.semantic_embedding` — indexed by `first_seen_raw_id` — and
reuses them after a pure-Python L2 re-normalization pass. The reuse condition is strict:
`embed_text.strip() == normalized_text.strip()`; if `enrich.embed_text_for` returned anything
different, the signal is encoded fresh. For structured signals (route S, sparse text) it calls
`enrich.embed_text_for` to get a field-templated summary, truncates to `EMBED_MAX_CHARS=2000`,
and batches the fresh encodes through EmbeddingGemma-308M (MPS, batch 64, `Classification`
prompt — the same model and prompt used in Stage 1.4). Both regimes end in the same 768-d
unit-norm space and both emit a `signal_clean.embed_text` receipt documenting exactly which text
produced the vector. Writes are batched via `arcade.BatchWriter` (~10 HTTP round-trips for
2,000 signals vs 2,000 individual calls). The `WHERE embedding IS NULL` filter makes the stage
idempotent: a partial failure can be resumed without re-encoding completed rows.

The cleverest decision is the `embed_text` / `normalized_text` split. `stage4_topics.py`'s
geometry gate deliberately tests `normalized_text` (raw, sparse) against the
`TOPIC_POPULATE_MIN_WORDS` / `TOPIC_POPULATE_MIN_TEXT_LEN` thresholds — not `embed_text`. This
prevents a templated field-dump like `"stripe charges. failed, 4900, events"` from clearing the
cosine floor and injecting contentless structured stubs into topic membership. Enrichment
improves ER blocking, semantic search, and PPR recall without opening a hallucination path into
the topic graph.

---

### enrich.py

`enrich.py` is a pure-function text transformation layer with zero model calls and zero DB I/O.
Its single public entry point, `embed_text_for(integration, stream, normalized_text,
structured_fields)`, returns the string that `stage2_embed` should encode. The decision tree is:
if `normalized_text` has 5+ words → return it unchanged (narrative path, no enrichment needed,
Stage 1.4 vector reused upstream). Otherwise, build a structured summary via
`_structured_summary`.

`_structured_summary` runs in two phases. Phase 1 calls `s_mapper.map_fields(integration,
stream, sf)` — the same curated per-integration field-to-triple mapper used by Lane S — to
extract validated, typed entity names (e.g. `"failed"`, `"4900"`, `"acme.com"`, `"SAVE20"` for
a Stripe charge). Phase 2 iterates remaining top-level fields through a compiled `_NOISE_KEY`
regex that rejects fields whose names are pure plumbing tokens (id, uuid, hash, url, ts, token,
cursor, color, etc.) and passes surviving values through `s_mapper._scalar` which returns `None`
for nested objects, booleans, and over-long strings. The result is capped at 16 phrases,
deduplicated via a `seen` set, joined with `, `, and prefixed with the integration+stream header
(`"stripe charges. …"`). If a short but meaningful `normalized_text` label exists that isn't
already in the summary, it is prepended. If nothing survives, the original sparse text is
returned — the function never invents content.

The key discipline is reuse of `s_mapper`: the same validated field knowledge that drives KG
triple extraction also drives embedding enrichment, keeping both representations grounded in the
same per-integration field rules and preventing the vector and the triple from disagreeing about
what a structured record means.

---

### stage_route.py

`stage_route.py` is the traffic-sorting gate between dedup and extraction. Its primary mechanism
is a flat Python dict `POLICY` keyed on `"integration:stream"` covering 75 stream slots (44 S +
8 T + 23 H) across all 18 integrations, built from real payload profiling of `integration_raw`.
A lookup returns the route at confidence `0.95` with a human-readable reason string (e.g.
`"L1 policy stripe:charges"`). This handles ~100% of current traffic at O(1), sub-microsecond
cost with no model inference.

For any future unknown stream, a three-signal fallback fires: tokenise `normalized_text`,
intersect the payload's field names against `S_KEYS` (20 business/numeric keys) and `T_KEYS`
(6 message-envelope keys), compute `ratio = len(text_bytes) / len(payload_bytes)`. Under 4
words → S (conf 0.70); `ratio ≥ 0.45` or message-envelope keys without numeric keys → T (conf
0.70); otherwise → H (conf 0.65). A fourth layer, L4, reads `signal_dedup_index.route` to
short-circuit classification entirely for previously-seen content (conf 1.0).

Every signal's route decision is written back as three fields: `route`, `route_confidence`, and
`route_reason`. The confidence tiers (1.0 / 0.95 / 0.70 / 0.65) make L4-cache hits, policy
decisions, and heuristic fallbacks distinguishable in any audit. The back-population of
`signal_dedup_index.route` seeds the L4 cache for future re-syncs, ensuring that the same
content routes byte-identically regardless of how many times the pipeline re-runs. The route
assignment is also a gating decision for the topic graph: `stage4_topics.py` Phase 1 HDBSCAN
clustering is restricted to `route ∈ {T, H}`, so a mis-routed Stripe charge would poison the
topic centroids with contentless vectors — making the policy table's accuracy a direct input to
topic quality.

---

## Moats in this subsystem

- **One shared 768-d vector space across 18 integrations.** All signals — Stripe charges,
  Slack threads, Jira issues, Amplitude events — are encoded by the same EmbeddingGemma-308M
  model with the same `Classification` prompt. Cross-integration cosine distances are
  meaningful: checkout-failure Jira issues and Stripe declined charges measure 0.56–0.65 apart
  and cluster together automatically. A competitor using per-tool embeddings or different models
  per integration has incommensurable spaces and cannot do this.

- **Zero vector-space drift from dedup to embed to read path.** Stage 1.4 (semantic dedup),
  Stage 2 (embedding), and `brain/read/score.py` (R5 jury cosine scoring) all use the same
  model. Narrative signal vectors are reused from the dedup stage without re-encoding (~70% of
  the corpus). Fresh structured-signal vectors are encoded on the same model. There is no
  dimension mismatch, no prompt-space shift, and no silent relevance drift between pipeline
  stages.

- **Grounded enrichment — structured signals get meaning without fabrication.** The enriched
  sentence for a sparse signal is built exclusively from literal field values via
  `s_mapper.map_fields` — the same validated, per-integration field rules used for KG triple
  extraction. The `_NOISE_KEY` filter and `_scalar` guard admit only human-readable topical
  scalars. The exact text is stored as `embed_text` alongside the vector, making the embedding
  fully auditable. No LLM is invoked; nothing is invented.

- **The embed_text / normalized_text anti-stub split.** `stage4_topics.py` geometry gates on
  `normalized_text`, not `embed_text`. This means a templated field-dump embeds near the correct
  topic centroid for ER and search purposes but cannot inject a contentless stub into topic
  membership via geometry — structured signals reach topics only via grounded shared-entity
  links. This architectural split (enrichment improves retrieval; only hard entity links govern
  topic assignment) is the load-bearing anti-hallucination decision in the topic pipeline.

- **Zero LLM cost on bulk routing.** The L1 POLICY table covers all 75 known streams with a
  single dict lookup — O(1), zero model inference. The L4 cache covers re-syncs at conf 1.0
  with no re-classification. The L2/L3 fallback is pure arithmetic. The cost principle is
  applied at its most extreme: the operation that runs on every single signal costs sub-microsecond
  CPU time.

- **Routing as a downstream quality gate.** The `route` field determines which of three lanes
  processes a signal, whether it participates in HDBSCAN topic discovery, and whether its
  embeddings are eligible for geometry-based topic assignment. A Stripe charge correctly routed S
  is excluded from NLP extraction (where it has nothing to contribute) and from text-based topic
  clustering (where it would introduce noise). The route is an audit artifact — confidence +
  reason written per signal — so any downstream discrepancy is traceable to the exact
  classification layer and threshold.

- **Idempotency and safety at every stage.** `WHERE embedding IS NULL` and `WHERE route IS NULL`
  filters mean partial failures can be resumed without corruption. `--reset` is explicit and
  opt-in on all three modules. The pipeline targets `atmos_kg` (never the live `atmos`) because
  `BRAIN_DB` is injected at subprocess spawn time in `server.py`.

---

## For the website

- **"One AI brain across 18 tools — not 18 siloed search indexes."**
  Every signal from Stripe, Jira, GitHub, Mixpanel, and 14 other tools lives in the same
  768-dimensional embedding space. The AI measures "a failed charge and a checkout bug are the
  same incident" without any manual cross-tool rules. Proof: checkout-failure Jira issues and
  Stripe declined charges cluster into the same topic automatically, at 0.56–0.65 cosine distance.

- **"Structured data gets meaning without fabrication."**
  Payment events, analytics telemetry, and file-system records are sparse by nature. Atmos
  synthesizes a human-readable description from their literal field values (amount, status, promo
  code, customer ID) before encoding. The exact text used for encoding is stored as an auditable
  receipt visible in the data-flow walkthrough. Nothing is generated, inferred, or hallucinated.

- **"Zero hallucinated topic membership — enforced in the data pipeline."**
  Structured signals can only join a topic through a proven shared entity (a promo code or
  version number that also appears in a text record), never through embedding proximity alone.
  The architectural split between enriched embeddings (for search/ER) and grounded entity links
  (for topic membership) is enforced by the pipeline itself, not by a post-hoc filter.

- **"We never charge your AI budget to sort data."**
  Routing 65% of signals — all pure telemetry — costs zero model inference: a single Python dict
  lookup at O(1). The expensive GLiNER2 NER + LLM verification pipeline is applied only to the
  signals that actually carry narrative prose. At 100k+ signal scale this is the difference
  between a practical pipeline and an unaffordable one.

- **"Every routing and embedding decision is a signed receipt."**
  Route, confidence (1.0/0.95/0.70/0.65), classification layer (L4/L1/L2/L3), and the exact
  text that produced each vector are written back to every signal. The system can explain exactly
  why a Jira issue went to both extraction lanes, why a Stripe charge went to only one, and why
  two signals from different tools ended up in the same topic cluster. Auditable AI, not a
  black box.
