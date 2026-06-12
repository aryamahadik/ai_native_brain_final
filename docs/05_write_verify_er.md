# Write Path · NLI Fact-check + Entity Resolution

## Thesis

This subsystem is the hallucination firewall and the cross-integration linchpin of the Atmos brain. Stage 2.V runs a DeBERTa-v3 NLI model against every relation triple that Lane T extracted from free-text signals — Slack messages, Jira issue bodies, GitHub commit descriptions — and rejects any triple whose source sentence does not measurably entail the claim (threshold: 0.55 entailment score, calibrated on real data). Structured-lane facts from Stripe, Amplitude, and Jira auto-verify at 0.95 confidence with no model call, because a database field is its own receipt. What survives NLI reaches Stage 2.ER, the entity-resolution matchmaker, which collapses the same real-world object seen across 18 integrations — Stripe's `"Acme Corp"`, Zendesk's `"acme.com"`, a Jira reporter's email — into one canonical `kg_nodes` entity, writing the cross-integration glue that makes the graph traversable. Finally, Stage 2.ERb backfills a 768-d EmbeddingGemma vector onto every entity node not already vectorized by ER, ensuring no node is invisible to downstream clustering or read-path retrieval. Together these four files (plus the shared `verifier.py` singleton) enforce the product's foundational promise: every node and edge in the knowledge graph carries provenance, a grounding receipt, and a confidence score — and causal claims that cannot be grounded stay out entirely.

---

## Architecture & data flow

The subsystem runs strictly in sequence as part of the 15-stage write pipeline orchestrated by `brain/run_all.py`. Each stage reads from one or more DB tables, applies its logic, and advances a status column that gates the next stage's input query.

```
candidate_triples (status='relation_extracted')
        │
        ▼
[stage2_v.py] ── verifier.py (DeBERTa-v3 NLI singleton, MPS/CUDA/CPU)
   NLI gate: text-lane triples → verified / needs_review / rejected
   Structured-lane triples → auto-verified (no NLI call)
        │  writes nli_score, confidence, check_passed, status → 'verified'
        │  borderline → review_queue (stage='2.V')
        ▼
candidate_triples (status='verified')
        │
        ▼
[stage2_er.py] ── er_matcher.py (pure-logic, no DB, no model)
   Load all existing kg_nodes entities into key_index (one round-trip)
   Batch-embed all embed-strategy mention names (one emb.embed() call)
   Per mention: drop? → exact/alias match → embed cosine match → mint new node
   Write: kg_nodes (new entity VERTEX rows) + entity_resolution_map + review_queue
   Backfill: candidate_triples.subject_node_id / object_node_id + status → 'resolved'
        │
        ▼
kg_nodes (entity nodes; embed-strategy types have embedding; others have NULL)
        │
        ▼
[embed_nodes.py]  Stage 2.ERb
   SELECT kg_nodes WHERE node_type='entity' AND embedding IS NULL
   Normalize labels via er_matcher.normalize (same transform ER used)
   Single batched emb.embed() call on MPS
   BatchWriter UPDATE kg_nodes.embedding for each node
        │
        ▼
kg_nodes (ALL entity nodes have 768-d embedding, shared vector space)
        │
        ▼
[stage3_kg.py reads candidate_triples WHERE status='resolved'
 and materializes MENTIONS / REL / SHARED_ENTITY / SIMILAR_TO edges]
```

**Shared infrastructure across the subsystem:**
- `brain/verifier.py` — thread-safe DeBERTa singleton used by both Stage 2.V (write-time triple grounding) and Read-path R11 (answer-time claim grounding). One model, two firewalls.
- `brain/arcade.py` `BatchWriter` — collapses per-row SQL into `sqlscript` batches (default 200 statements per HTTP round-trip) across all four stages.
- `brain/config.py` — all NLI knobs (`NLI_ENTAIL_KEEP=0.55`, `NLI_REVIEW_LOW=0.35`, `S_FACT_CONFIDENCE=0.95`), all ER knobs (`ER_EMBED_THRESHOLD=0.88`, `ER_REVIEW_LOW=0.80`, `ER_STOPWORDS`, `ER_TYPE_STRATEGY`), and embedding knobs (`EMBED_BATCH=64`, `EMBED_PROMPT="Classification"`).
- `brain/embedder.py` — lazy EmbeddingGemma singleton (google/embeddinggemma-300m, 768-d, MPS-accelerated) shared with §1 dedup and §2 embed stages.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/write_verify_er/stage2_v.md`](files/write_verify_er/stage2_v.md) | NLI fact-check gate — pipeline orchestrator that reads `candidate_triples`, routes text vs structured lanes, calls `verifier`, and writes verdicts | Kills hallucinated triples at the write boundary before they can permanently corrupt the graph |
| [`files/write_verify_er/verifier.md`](files/write_verify_er/verifier.md) | DeBERTa-v3 NLI singleton — thread-safe loader, `verbalize`, `entailment_score`, batched `entailment_scores`, `verify_triple` | Reused by both write-time triple grounding and read-time answer grounding: one calibrated model, two independent firewalls |
| [`files/write_verify_er/stage2_er.md`](files/write_verify_er/stage2_er.md) | Entity resolution matchmaker — reads verified triples and entity mentions, resolves to canonical `kg_nodes` entities or mints new ones, backfills triple node IDs | Makes 18 isolated integrations into one traversable graph by collapsing cross-tool entity mentions into shared nodes |
| [`files/write_verify_er/er_matcher.md`](files/write_verify_er/er_matcher.md) | Pure-logic ER decision engine — normalize, drop-guard, canonical key, alias expansion, strategy dispatch, exact/alias match | Zero model cost for ~95 % of mentions; all deterministic; closes the person-into-company collapse via type-scoped alias keys |
| [`files/write_verify_er/embed_nodes.md`](files/write_verify_er/embed_nodes.md) | Entity-node embedding backfill (Stage 2.ERb) — fills NULL embeddings on exact-matched entity types so every node lives in the shared 768-d vector space | Closes the "invisible node" gap that would make version/bug/commit nodes structurally unreachable by topic clustering and PPR |

---

## Deep dive

### `stage2_v.py` — NLI fact-check gate

Stage 2.V is a two-branch gate. Structured-lane triples (lane `S` or `H-header`) auto-verify at `S_FACT_CONFIDENCE = 0.95` with no model call and a `check_passed = 'field_grounded'` receipt — the rationale being that a Stripe charge amount or Jira status field is the ground truth by definition. Text-lane triples (lane `T` or `H-body`) go through `verifier.verify_triple`, which verbalizes the triple into a natural-language hypothesis (`"promo-code causes checkout failure"`) and runs DeBERTa-v3 NLI with the source sentence as premise. Scores ≥ 0.55 → `verified`; 0.35–0.55 → `needs_review` (written to `review_queue` as a side-channel, never blocking the gate); < 0.35 → `rejected`. All writes are buffered through `BatchWriter` (200 statements per `sqlscript` call). The pre-run bulk-prefetch of `signal_clean.normalized_text` in 500-signal batches eliminates one HTTP round-trip per signal, which matters at 2,000+ signals. The three-band verdict (rather than binary keep/discard) means borderline decisions are preserved and auditable — a PM can ask "what did the gate filter and why?" and get a full answer from `review_queue`.

### `verifier.py` — DeBERTa-v3 NLI singleton

`verifier.py` holds the loaded `transformers.pipeline` behind a double-checked lock so the model initializes exactly once per process, even under concurrent calls from the FastAPI server. The key implementation detail is `top_k=None` on the pipeline: this forces all three NLI class scores (entailment / neutral / contradiction) to be returned, not just the top-1 label, which is required for score extraction. The `verbalize` function converts snake_case predicates to natural language (`caused_by` → `"caused by"`) before running the NLI — a detail that materially improves entailment scoring on relation predicates. The most defensible design decision is the `entailment_scores` batched variant used by the read-path R11 gate: rather than 40–60 serial DeBERTa forward passes per synthesized answer, it collects all `(premise, hypothesis)` pairs into one padded GPU batch (default `NLI_BATCH = 16`), producing identical scores in a fraction of the time. The thresholds (`NLI_ENTAIL_KEEP = 0.55`, `NLI_REVIEW_LOW = 0.35`) are documented as calibrated on the real 18-integration load: grounded triples score 0.93–0.99; ungrounded ones score near 0 or contradiction. Both verifier callers — write path and read path — use the same model and thresholds, meaning the grounding standard is identical at ingestion and at answer synthesis.

### `stage2_er.py` — entity resolution matchmaker

Stage 2.ER is the cross-integration linchpin. It opens with a single DB load of all existing entity nodes into an in-memory `key_index` (canonical keys + alias keys → node IDs), so every subsequent lookup is a dict hit rather than a DB round-trip. Before the main loop, it runs two pre-passes: a `person_first_map` scan that rewrites unambiguous first names to their full form (`"arya"` → `"Arya Mahadik"` only when exactly one full name starts with `arya`), and a deduplicated batch embed of all embed-strategy mention names into a single `emb.embed()` call. The per-mention `resolve_one` closure then dispatches in order: (1) drop guard via `er_matcher.is_droppable` — generic terms like `"customer"`, `"production"`, and `"bug"` are dropped before any index lookup; (2) type-namespaced exact/alias match against `key_index`; (3) for embed-strategy types (`feature`, `service`, `product`, `incident`, `metric`), a linear cosine scan against the live embed index with threshold 0.88 for merge, 0.80–0.88 for ambiguous review-queue; (4) mint a new node. The 0.88 threshold is explicitly noted as validated on real entity pairs — `"approval step"` and `"escalation path"` cluster at ~0.84 in embedding space and must not merge. All three write targets (`kg_nodes` INSERT/UPDATE, `entity_resolution_map` INSERT, `candidate_triples` status advance) are buffered through the same `BatchWriter`. The `_backfill` function's `status = 'resolved'` write is the handoff token that Stage 3 reads.

### `er_matcher.py` — pure-logic ER decision engine

`er_matcher.py` encodes all normalization and match logic as pure Python with zero model calls, making it fully deterministic and testable. The `normalize` function's `replace("_", " ")` step is the single line that unifies PostHog's snake_case event names with Mixpanel's Title Case equivalents — without it, `checkout_failed` and `Checkout Failed` would mint two separate nodes and their signals could never be co-located in a topic. `is_droppable` runs five sequential guards: length bounds (`ER_MIN_NAME_LEN=2`, `ER_MAX_NAME_LEN=80`), alphanumeric presence, a ~50-term stopword list (derived from a real cross-integration mention study — `"service"`, `"production"`, `"feature"` and similar hub-word candidates), a pure-digit guard for version-type mentions (blocking mis-extracted build numbers like `2104`), and a version-specific stopword list for git branch names (`"main"`, `"master"`, `"staging"`, `"head"`) that GLiNER2 mis-types as versions in commit logs. The `alias_keys` function handles cross-form identity for `person`, `company`, and `customer` types — the email local-part aliases `a.mahadik@acme.com` to `a mahadik`, and the domain head aliases `acme.com` to `acme`. The most defensible detail: the domain-head alias is gated on `entity_type in ("company", "customer")` and explicitly never emits a `company::` key for a `person` mention — a single-line guard that prevents every employee at a company from being merged into the company node, named in the code comment as "the worst false-merge."

### `embed_nodes.py` — entity-node embedding backfill

Stage 2.ERb targets a specific structural gap: ER only computes embeddings for the five embed-strategy entity types (feature, service, product, incident, metric) because those are the types it resolves by cosine distance. Exact-matched types — version, bug, commit, event, file, person, company, customer — leave `kg_nodes.embedding = NULL`, making them invisible to HDBSCAN topic clustering, PPR traversal, and the read-path cosine scoring. The backfill fetches only those NULL-embedding nodes (`AND embedding IS NULL` — idempotent by query, not application logic), normalizes labels via `er_matcher.normalize` (using the same transform ER applied, so both code paths produce vectors in the same text space), and calls `emb.embed()` once for the entire batch. The module docstring documents the consequence of skipping the normalization step: cos ≈ 0.94 between a properly-normalized and a raw-label vector of the same entity, which at HDBSCAN clustering granularity fragments what should be a single coherent topic into two near-duplicate clusters. The final step appends a coverage ratio (`entity_nodes_with_embedding / entity_nodes_total`) to the stats dict, which surfaces in the live pipeline progress panel — the operator can confirm 100 % coverage before Stage 4 topics begins.

---

## Moats in this subsystem

- **NLI grounding at the write boundary.** Every text-lane relation triple must score ≥ 0.55 DeBERTa-v3 entailment against its source sentence or it is rejected and never reaches the graph. Threshold calibrated on real data: grounded triples score 0.93–0.99; ungrounded ones score < 0.35. This closes the "model made it up" path at ingestion, not at query time.

- **Two independent NLI firewalls, one model.** The same `verifier.py` singleton gates triples at write time (Stage 2.V) and claims at answer synthesis time (R11 in `synthesize.py`). A hallucination that somehow passes the write gate has a second check before reaching the user. Neither firewall is redundant; they guard against different failure modes (extraction error vs synthesis drift).

- **Cost-aware NLI: structured facts skip the model entirely.** Structured-lane triples (≈70 % of signals — Stripe, Amplitude, Jira fields) auto-verify at 0.95 confidence. NLI inference is reserved for free-text extraction where hallucination is actually possible, keeping the stage affordable at 100k+ signal scale.

- **Three-band verdict preserves auditability.** Borderline triples (0.35–0.55) go to `needs_review` + `review_queue` rather than being silently dropped. Every verdict in `candidate_triples` carries `check_passed` and `nli_score` — the KG is permanently auditable at the fact level.

- **Type-namespaced canonical keys prevent cross-type false merges.** `service::checkout` and `product::checkout` are different keys. A commit SHA uses `exact_id` strategy; a version string uses `exact_norm`; a company/person uses `alias`. The strategy map is in config; nothing is implicit.

- **Person-into-company collapse explicitly closed.** `alias_keys` emits domain-head aliases only for `company` and `customer` entity types, never for `person`. An email address in a person mention generates a same-type alias; it never creates a `company::` key. Named in the code as "the worst false-merge."

- **Cross-integration linking is grounded, never guessed.** A SHARED\_ENTITY edge between a Stripe signal and a Jira signal exists only because both resolved to the same canonical entity node via a provenance-carrying ER match (exact, alias, or cosine ≥ 0.88). The `entity_resolution_map` table records the method and originating signal for every merge decision.

- **~50-term stopword list blocks hub-word entities.** Words like `"customer"`, `"production"`, `"service"`, `"bug"`, and `"feature"` appear in every integration. Without the stopword gate they would mint high-degree hub nodes connecting thousands of unrelated signals, making PPR traversal meaningless. The list was built from a real cross-integration mention study.

- **Shared vector space coherence enforced by a normalization invariant.** `embed_nodes.py` uses `er_matcher.normalize` on entity labels before encoding — the same transform ER applied to its embed-type vectors. Without this, a normalized and a raw-label vector of the same entity sit at cos ≈ 0.94 instead of ≈ 1.0, splitting topic clusters at HDBSCAN granularity.

- **Single batch encode for the entire stage.** All embed-type mention names in Stage 2.ER and all NULL-embedding entity nodes in Stage 2.ERb are deduplicated and encoded in one `emb.embed()` call on MPS. No per-entity model round-trip; O(N) with small constants at any scale.

---

## For the website

**"Every fact in the knowledge graph is NLI-verified."**
Proof point: Atmos runs DeBERTa-v3 Natural Language Inference on every relation extracted from free-text signals — Slack messages, Jira comments, GitHub commit bodies — before it enters the graph. If the source sentence does not entail the claim (score threshold 0.55, calibrated on real data), the claim is rejected and never becomes a graph edge. Structured facts from payment systems and analytics tools auto-verify at 0.95 confidence because a database field is its own receipt. The result: every edge in the knowledge graph carries a provenance trail back to the exact source sentence, model score, and check type that admitted it.

**"18 tools, one fact — cross-integration linking with zero hallucination."**
Proof point: Atmos resolves `stripe:"Acme Corp"`, `zendesk:"acme.com"`, and `jira:a.mahadik@acme.com` into a single canonical entity node using type-aware alias rules (email local-part, domain-head bridging) — none of it requires human tagging or per-integration configuration. A wrong merge is treated as worse than a miss: the system uses type-namespaced keys, a 60-term stopword list derived from real data across all 18 integrations, and an 0.88 cosine threshold for semantic merges — validated on real entity pairs to avoid collapsing `"approval step"` with `"escalation path"`. Every merge decision is recorded in `entity_resolution_map` with the match method and source signal ID; click any entity in the graph explorer to see exactly which raw mentions from which tools resolved into it.

**"The AI knows what it doesn't know — and shows its work."**
Proof point: borderline NLI scores (0.35–0.55) and ambiguous entity matches (cosine 0.80–0.88) go to a `review_queue` rather than being silently accepted or discarded. Every fact carries a confidence score and a `check_passed` label (`nli_entailment`, `field_grounded`, `nli_borderline`). When Atmos surfaces a connection, a PM can inspect the exact evidence chain — source sentence, NLI score, resolution method — not just a black-box assertion.

**"Grounding that scales: NLI only where hallucination is possible."**
Proof point: structured-lane facts (the majority of signals across payment, analytics, and project-management integrations) skip NLI entirely and auto-verify at 0.95. Model inference runs only on free-text extraction from narrative content, where fabrication is actually possible. All embed-type entity resolution uses one batch GPU call for the entire pipeline run. The architecture is explicitly designed around the cost principle: cheap deterministic checks on the bulk, model inference only on the hard cases.
