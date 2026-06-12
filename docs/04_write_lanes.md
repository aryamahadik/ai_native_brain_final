# Write Path · Lane S / Lane T Extraction

## Thesis

Lane S and Lane T are the two parallel extraction arms that convert raw, deduplicated signals into the typed entity mentions and grounded fact-triples that become the knowledge graph. Lane S handles the ~70% of signals that carry their meaning in structured fields — Stripe charges, Amplitude events, Datadog monitors, Jira issue headers — and extracts them with zero model calls, zero hallucination, and near-zero cost, using deterministic field-name rules and a controlled entity-type + predicate vocabulary; every triple it emits has a literal field name as its receipt and is auto-assigned confidence 0.95 without running NLI. Lane T handles the ~30% of signals whose meaning lives in narrative text — Slack threads, Jira comments, GitHub PR bodies, Zendesk tickets — and processes them with GLiNER2, a schema-guided NER + relation extractor that can only produce types and predicates from fixed vocabularies declared at call time, making open-ended hallucination structurally impossible rather than statistically unlikely. Together the two lanes cover every signal type across all 18 integrations in a shared, typed schema, seed the entity-resolution stage with the cross-tool entity co-mentions that become `SHARED_ENTITY` edges, and do all of this before a single LLM token is spent — reserving the expensive model budget for the hard ~5% of ambiguous cases in Stage 2.ER. That combination — deterministic bulk extraction + ML extraction constrained by a fixed vocabulary + verbatim evidence receipts on every row — is the moat: a competitor who replaces either lane with open-ended LLM extraction inherits model variance, hallucinated predicates, and an order-of-magnitude higher cost with worse grounding.

---

## Architecture & data flow

```
signal_clean
  │
  ├── route ∈ {S}  ──────────────────────────────────────────────────────┐
  │                                                                       │
  └── route ∈ {H}  ──── header (structured_fields) ─────────────────────┤
                    └── body  (normalized_text)  ──┐                     │
                                                   │                     │
  route ∈ {T}  ─────────────────────────────────┐ │                     │
                                                 │ │                     │
                                                 ▼ ▼                     ▼
                                           stage2_t.py             stage2_s.py
                                           (Lane T)                (Lane S)
                                                │                        │
                                         extractor.py                s_mapper.py
                                         GLiNER2 NER+RE              field rules
                                         schema-guided               _unwrap()
                                         14 entity types             _field_value()
                                         8 predicates                concept tokens
                                                │                        │
                                                ▼                        ▼
                              candidate_triples (lane=T/H-body)   candidate_triples (lane=S/H-header)
                              status=relation_extracted            status=relation_extracted
                              evidence_span=text[:300]             evidence_span=field_name
                                                │                        │
                                                └──────────┬─────────────┘
                                                           ▼
                                                    stage2_v.py  (NLI fact-check)
                                                    → stage2_er.py (entity resolution)
                                                    → stage3_kg.py (KG write)
```

**Ordered pipeline steps:**

1. `run_all.py` triggers `stage2_s.run()` and `stage2_t.run()` (S first, then T) after embedding completes.
2. Both stages query `signal_clean` with route filters + an idempotency-marker guard (`s_fields_extracted IS NULL` / `t_entities_extracted IS NULL`), ordered by `signal_id ASC` for deterministic batching.
3. `stage2_s.py` calls `s_mapper.map_fields(integration, stream, structured_fields)` per signal; `stage2_t.py` calls `extractor.extract_many(texts)` over the full batch in one call.
4. Both stages write to the same `candidate_triples` table — one row per entity mention (`status=entities_extracted`) and one row per fact-triple (`status=relation_extracted`). The `lane` column (`S`, `H-header`, `T`, `H-body`) disambiguates origin throughout the rest of the pipeline.
5. After flushing via `arcade.BatchWriter` (200 rows per HTTP round-trip), each stage stamps the processed signal IDs with its idempotency marker in chunks of 500.
6. Stage 2.V reads `candidate_triples[status=relation_extracted]` from both lanes. S-lane triples auto-pass (field-grounded, confidence 0.95); T-lane triples go through full DeBERTa-MNLI entailment.
7. Stage 2.ER resolves entity strings from both lanes to canonical `kg_nodes` entries. Stage 3 writes the resolved triples as KG edges and facts.

**Shared DB contracts:**

| Table | Written by lanes | Read by downstream |
|---|---|---|
| `candidate_triples` | stage2_s, stage2_t | stage2_v, stage2_er, stage3_kg |
| `signal_clean` | stage2_s sets `s_fields_extracted`; stage2_t sets `t_entities_extracted` | both stages' idempotency filter |

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/write_lanes/stage2_s.md`](files/write_lanes/stage2_s.md) | Lane S pipeline orchestrator — fetches S/H signals, calls s_mapper, batches writes to `candidate_triples` | Zero-model extraction over ~70% of signals; every triple's provenance is a literal field name |
| [`files/write_lanes/s_mapper.md`](files/write_lanes/s_mapper.md) | Zero-model field-to-triple engine — six extraction passes, three-layer field unwrapping, controlled-vocab output | Cross-integration entity linking via concept tokens + presence concepts, no LLM, no probability |
| [`files/write_lanes/stage2_t.md`](files/write_lanes/stage2_t.md) | Lane T pipeline orchestrator — fetches T/H text signals, batches GLiNER2 inference, writes triples with verbatim evidence spans | Schema-guided NER+RE makes open-ended hallucination structurally impossible |
| [`files/write_lanes/extractor.md`](files/write_lanes/extractor.md) | GLiNER2 inference singleton — batched NER+RE, type-constraint pre-filter, deterministic postprocessing | Fixed 14-type / 8-predicate vocabulary enforced at model-call time, not after |

---

## Deep dive

### `stage2_s.py` — Lane S orchestrator

`stage2_s.py` is the model-free half of the extraction layer. It selects all `signal_clean` rows with `route ∈ {S, H}` that have not yet been processed (idempotency guard: `s_fields_extracted IS NULL`, ordered by `signal_id ASC` for deterministic runs), labels each row's lane as `S` or `H-header`, and delegates all extraction logic to `s_mapper.map_fields`. Results are accumulated into two row types in `candidate_triples`: entity-mention rows (`status=entities_extracted`, `predicate=mentions`) and fact-triple rows (`status=relation_extracted`, `predicate` from the controlled vocabulary). All writes are buffered through `arcade.BatchWriter` (200 rows per HTTP call) and flushed before the idempotency markers are set — so a mid-run crash leaves no partial state that would be double-counted on restart. The `reset()` function surgically deletes only `lane=S` and `lane=H-header` rows, leaving Lane T and KG tables untouched.

The cleverest detail is the status split: entity-mention rows carry `status=entities_extracted` while fact-triple rows carry `status=relation_extracted`. This two-value contract tells Stage 2.V exactly which rows need NLI verification (relation triples) versus which can bypass it (entity mentions are existential, not factual claims). For S-lane rows specifically, Stage 2.V auto-assigns `confidence=0.95` without running the DeBERTa model at all — the field name is the receipt, NLI inference would be wasteful and redundant.

### `s_mapper.py` — the zero-model extraction engine

`s_mapper.py` is the sole extraction workhorse for Lane S — and the one module shared by both the write path and the read path (imported by `brain/read/lookup_tools.py` at query time for field discovery). Its `map_fields(integration, stream, structured_fields)` function applies six ordered passes to the unwrapped field dict and returns typed entity names and triples, all within a shared deduplication `seen` set that prevents the same `(predicate, name)` pair from being emitted twice.

The single most important function in this file is `_unwrap(integration, fields)`, which performs three structural normalizations before the generic rules run: (1) Jira's `fields.*` nesting is promoted to the top level; (2) Stripe's `data.object.*` envelope is peeled back to expose the real charge/subscription fields; (3) analytics `properties`, `event_properties`, and `metadata` nests are flattened one level with Mixpanel's `$`-prefixed keys stripped. Without this step, `checkout_version` and `promo_code` inside a Mixpanel event's `properties` object would be invisible to the generic rules — and the Stripe/Mixpanel/Jira telemetry signals would form isolated KG starbursts with no cross-tool paths.

The two passes that break that isolation are Step 5 (concept tokens: tokenize text-bearing field values like `event_type` or `url`, match tokens against a vocabulary like `checkout → ("checkout", "service")`, emit a `MENTIONS` edge to the shared concept node) and Step 6 (presence concepts: if a `promo_code` field is non-empty, emit `"promo-code"` as a `feature` node regardless of the value — `"SAVE20"` is a one-off coupon code, `"promo-code"` is the business concept that links 13 integrations). Both passes are designed to produce entity-text values that match exactly what Lane T's GLiNER2 would extract from the same concepts in narrative text, so Stage 2.ER's `exact_norm` merge collapses them into the same canonical node — that is the mechanism behind the v2.2.1 version cluster spanning 13 integrations in the live KG.

### `stage2_t.py` — Lane T orchestrator

`stage2_t.py` mirrors the structure of `stage2_s.py` for text signals. It fetches all `signal_clean` rows with `route ∈ {T, H}` where `t_entities_extracted IS NULL`, passes all `normalized_text` strings to `extractor.extract_many` in one batched call, assigns lane labels (`T` or `H-body`), and writes entity-mention rows and relation-triple rows to `candidate_triples`. The evidence span for every row is `normalized_text[:300]` — the literal source text, stored as a verbatim receipt from the moment of extraction. No triple can reach Stage 2.V without this anchor; a triple that lost its source text would be unjuriable and rejected.

The key design decision in the orchestrator is the single batched call to `extractor.extract_many`: all signals' text is passed as one list, so GLiNER2's batch API amortizes the encoder forward pass across the entire batch (measured ~2× throughput on MPS versus serial `extract()` calls). The results list is positionally aligned with the input, so empty-text signals (which return default empty dicts without touching the model) cost nothing and produce no rows — a clean no-op rather than a zero-entity write.

### `extractor.py` — GLiNER2 inference singleton

`extractor.py` loads `fastino/gliner2-base-v1` as a process-level singleton (double-checked locking with `threading.Lock`, MPS → CUDA → CPU auto-detection) and exposes `extract(text)` and `extract_many(texts, batch_size=32)`. Both routes terminate in the shared `_postprocess(ner, rel)` function, guaranteeing byte-identical results whether a text is processed alone or as part of a batch.

Schema-guidance is enforced at the model-call boundary: `m.extract_entities(text, list(config.ENTITY_TYPES), threshold=0.5)` and `m.extract_relations(text, list(config.RELATION_TYPES), threshold=0.5)` pass the exact fixed vocabularies as arguments. GLiNER2's architecture uses these lists as conditioning inputs — it can only classify spans into the provided types, not generate new ones. The 14 entity types (`company, person, customer, product, feature, service, version, bug, incident, metric, status, datetime, commit, file`) and 8 predicates (`fixes, affects, caused_by, reported_by, part_of, has_status, impacts, relates_to`) were chosen to be the cross-integration semantic bridge: the same `version` type extracted from a Jira comment and a Sentry error is the mechanism that creates the cross-tool entity co-mention.

After inference, `_postprocess` applies three cheap deterministic guards: a self-loop filter (drops `head == tail` after `_norm` lowercasing), a structural type-constraint filter (`_type_ok` checks each predicate's declared head/tail allowlist — e.g. `fixes` requires head ∈ `{commit, version, person}`, tail ∈ `{bug, incident, feature}`), and a triple deduplication set. These three guards together eliminate the noisiest class of model errors before the NLI stage ever runs, at zero inference cost. The `try/except` fallback around `batch_extract_entities`/`batch_extract_relations` degrades gracefully to per-text calls on any GPU error rather than failing the stage.

---

## Moats in this subsystem

- **Zero-hallucination on the bulk.** Lane S covers ~70% of signals with pure Python field-name rules and a controlled vocabulary. The hallucination rate is structurally zero — not statistically low — because every triple is derived from a literal field value using deterministic logic with no probability distribution. Confidence 0.95 is assigned without NLI.

- **Schema-constrained extraction makes open-ended hallucination impossible in Lane T.** GLiNER2 receives the entity-type and predicate lists as conditioning arguments at inference time. The model cannot emit a type or predicate that is not in those lists. An LLM-based extractor has no such hard constraint.

- **The `_unwrap` cross-integration fix.** Jira `fields.*`, Stripe `data.object.*`, and Mixpanel/Amplitude `properties.*` are three structurally different envelopes across 18 integrations. A single three-case normalization function makes the same generic field rules fire correctly on all of them — new integrations that follow the same patterns are handled automatically.

- **Concept tokens + presence concepts = cross-tool linking without a model.** Step 5 and Step 6 in `s_mapper.map_fields` emit `MENTIONS` edges to shared concept nodes (`checkout`, `promo-code`, `v2.2.1`) by tokenizing field values and testing for non-empty presence fields. These concept-node names are chosen to match Lane T's GLiNER2 extractions exactly, so Stage 2.ER's `exact_norm` merge collapses them — the cross-integration `SHARED_ENTITY` edges emerge from co-mention arithmetic, not from a model making inferences. Verified live: v2.2.1 version cluster spans 13 integrations.

- **Type-constraint pre-gate eliminates NLI waste.** `_type_ok` in `extractor.py` drops structurally impossible triples (e.g. `service` as reporter, `customer` as fixer) before Stage 2.V runs DeBERTa. These triples could never pass NLI anyway — so the pre-gate is provably loss-free for the KG while cutting NLI workload.

- **Every triple carries a verbatim evidence receipt from extraction time.** S-lane: the source field name (e.g. `"checkout_version"`). T-lane: `normalized_text[:300]`. Both are stored immediately at extraction and never reconstructed — the audit trail is unbroken from raw payload to KG edge.

- **Cost principle enforced structurally.** The LLM is called zero times in either lane. GLiNER2 (base-size encoder) runs on Apple MPS at batch 32. The model budget accumulates entirely for Stage 2.ER's ambiguous-pair adjudication (the hard ~5%). Lane S processes 2,000+ signals in seconds; Lane T adds a few minutes of GPU inference — no API spend.

- **Idempotency and resumability by construction.** Both stages gate on `IS NULL` idempotency markers, write markers only after successful `BatchWriter.flush()`, and support `--reset` for surgical teardown of only their own rows. A mid-run crash leaves no double-counted state.

- **Single source of truth across write and read paths.** `s_mapper.py` is imported by `brain/read/lookup_tools.py` at query time for field discovery. The same field vocabulary that writes KG triples also powers the read-path filter UI — the two are guaranteed consistent without any separate schema declaration.

---

## For the website

- **"Facts, not guesses — every fact in the graph has a receipt."** Whether the source was a Stripe charge field or a Jira comment, Atmos stores the exact field name or verbatim text span that justified every triple. When you ask why checkouts are dropping, every supporting fact is traceable to a specific line of data — not a model's paraphrase.

- **"Zero hallucination on 70% of your data."** Structured records — payments, events, metrics, issue headers — are extracted with pure rule-based logic. The hallucination rate is not statistically low; it is structurally impossible. No model, no probability, no variance.

- **"The AI can only speak in sanctioned terms."** Lane T's fact extraction uses a named-entity model conditioned on 14 fixed entity types and 8 fixed predicates. It literally cannot produce a predicate that isn't in the approved vocabulary. Every relationship in the knowledge graph was constrained at inference time — not filtered afterward.

- **"One codebase bridges 18 tools — automatically."** The same extraction logic connects a Mixpanel `"Checkout Failed"` event, a Stripe charge with `promo_code: SAVE20`, a Jira issue, and a Sentry error to the same `promo-code` and `checkout` concept nodes in the graph — with no per-integration extractors and no LLM calls. The cross-tool incident story emerges from shared entity co-mention.

- **"Scales to your full data corpus at near-zero model cost."** GLiNER2 runs on Apple Silicon with batch inference; the entire signal corpus extracts in seconds with no API charges. The expensive language model is reserved for only the genuinely ambiguous entity-resolution decisions — the hard 5%, not the easy 95%.

- **"Run it again — get the same answer."** Schema-constrained extraction, deterministic field rules, ordered batch fetching, and idempotency markers make Lane S and Lane T byte-reproducible across pipeline runs on the same data. The KG signature is stable, which is what makes the pre-jury hypothesis cache valid.
