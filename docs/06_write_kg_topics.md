# Write Path · KG Write + Topic Discovery

## Thesis

Stage 3 and Stage 4 are where Atmos stops being a data pipeline and becomes an investigator. Stage 3 (`stage3_kg.py`) materializes the Layer 1 data graph: every NLI-verified, ER-resolved triple from the upstream extraction pipeline becomes a signal node, a grounded edge, or a receipted fact in ArcadeDB — with `source_signal_id`, `source_raw_id`, `triple_id`, and a verbatim `evidence_span` on every row, and with the critical distinction that `$4,900` amounts and `failed` status strings become signal-local facts rather than shared nodes, so the shared graph is populated only by genuinely recurring cross-integration anchors (version strings, promo codes, service names). Stage 3b (`stage3b_edges.py`) adds the three "rank-not-assert" weak edges (`TEMPORAL_NEAR`, `REFERENCES`, `SIMILAR_TO`) as an isolated, default-off layer, capturing the cross-tool incident chains (GitHub deploy → Sentry spike → Stripe failures) that are invisible to any single-tool dashboard. Stage 4 (`stage4_topics.py`) builds the Layer 2 navigational scaffolding: HDBSCAN over a shared 768-d EmbeddingGemma space groups narrative signals from all 18 integrations into leaf topics and umbrella clusters entirely by geometry, then populates structured telemetry via grounded entity votes and cosine geometry, each `HAS_TOPIC` edge carrying a `method` receipt and a `score`. The LLM never decides what groups together — it only names what the math already found, and it does so deferred, after all members have been assigned. The result is a fully provenance-audited, two-layer graph that the read-path Investigator can enter at the topic level (two or three nodes) and traverse to a cited, NLI-gated root-cause answer in under 60 seconds across all 18 integrations.

---

## Architecture & data flow

The three files run sequentially inside `brain/run_all.py`, in order, after `embed_nodes` completes (entity embeddings must be stable before any edge can resolve an endpoint):

```
[candidate_triples status='resolved'|'verified']
[signal_clean embeddings + structured_fields]
[kg_nodes entity rows from §2.ER]
         │
         ▼
┌─────────────────────────────────────────────┐
│  stage3_kg.py  (§3 — KG backbone write)     │
│                                             │
│  1. UPSERT signal nodes (content-bearing    │
│     signals only, 768-d embedding carried)  │
│  2. Loop candidate_triples → MENTIONS,      │
│     REL_<predicate>, entity→entity REL_*,   │
│     facts (ENTITY_NODE_TYPES split)         │
│  3. SHARED_ENTITY pass: co-mention map →    │
│     pairwise or _hub_pairs backbone         │
│  4. UPDATE candidate_triples → 'written'    │
│                                             │
│  → kg_nodes (signal rows)                  │
│  → kg_edges (MENTIONS / REL_* / SHARED_*)  │
│  → kg_node_facts (receipted facts)         │
└─────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────┐
│  stage3b_edges.py  (§3b — deferred weak     │
│  edges, DEFAULT OFF)                        │
│                                             │
│  Loads signal nodes ∩ kg_nodes (guard)      │
│  _temporal():  sorted sweep, cross-integ    │
│     only, content gate ≥3 words → TN        │
│  _references(): _REF_RE regex + inverted    │
│     index by _ref_keys → REFERENCES         │
│  _similar(): L2-norm matrix dot product,    │
│     cosine ≥ 0.85, content gate → SIM_TO   │
│                                             │
│  → kg_edges (TEMPORAL_NEAR / REFERENCES /  │
│     SIMILAR_TO, each with evidence_span)   │
└─────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────┐
│  stage4_topics.py  (§4 — topic layer)       │
│                                             │
│  PHASE 1 — DISCOVER (T/H signals only):     │
│    HDBSCAN (EOM, min_cluster_size=8,        │
│    epsilon=0.18) → leaf clusters            │
│    complete-linkage merge ≥0.55 → umbrellas │
│    Write topic/umbrella kg_nodes +          │
│    SUBTOPIC_OF + cluster HAS_TOPIC edges    │
│                                             │
│  PHASE 2 — POPULATE (all signals):          │
│    a1) entity votes (ENTITY_TOPIC_TYPES,    │
│        60% hub guard) → entity HAS_TOPIC   │
│    b)  geometry (T/H: floor 0.56 + min 3   │
│        words on normalized_text; S: floor  │
│        0.60 + ≥3 words on embed_text)      │
│    a2) entity pass again (geometry-placed   │
│        signals now contribute votes)        │
│    c)  S self-cluster (min_cluster_size=20) │
│                                             │
│  DEFERRED NAMING: ML namer (KeyBERT-style   │
│    phrase@centroid cosine + polarity guard) │
│    after full membership; field labels for  │
│    structured topics; c-TF-IDF fallback     │
│                                             │
│  ENTITY_TOPIC edges (dominant topic per     │
│    entity, hub guard applied again)         │
│                                             │
│  → kg_nodes (topic + umbrella rows)        │
│  → kg_edges (HAS_TOPIC / SUBTOPIC_OF /     │
│     ENTITY_TOPIC)                          │
└─────────────────────────────────────────────┘
         │
         ▼
[read-path: scope.py cosine-matches query → 2-3 topic entry points]
[ppr.py traverses HAS_TOPIC + backbone edges with trust weights]
[events.py intelligent_scan enumerates event topics for funnel scoping]
[/api/graph* exposes nodes + edges to the KG Explorer frontend]
```

**Shared DB tables:** `kg_nodes`, `kg_edges`, `kg_node_facts`, `candidate_triples`, `signal_clean`.  
**ArcadeDB edge creation idiom used throughout:** `CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) TO (SELECT FROM kg_nodes WHERE node_id=:t)` — node_id is a stable UUID index, not the mutable RID.  
**Config knobs:** all thresholds (`KG_SHARED_ENTITY_MAX_FANOUT=40`, `TOPIC_UMBRELLA_COSINE=0.55`, `DEFERRED_SIMILAR_COSINE=0.85`, `TOPIC_POPULATE_MIN_WORDS=3`, `WRITE_DEFERRED_EDGES` off by default, `READ_PPR_ADMIT_WEAK` off by default) live in `brain/config.py`.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/write_kg_topics/stage3_kg.md`](files/write_kg_topics/stage3_kg.md) | Materializes the Layer 1 backbone: signal nodes, `MENTIONS` / `REL_*` / `SHARED_ENTITY` edges, and `kg_node_facts` receipts from resolved triples | Cross-integration `SHARED_ENTITY` edges emerge automatically from ER — no per-integration join rules, hub explosion prevented by the cross-integration backbone strategy |
| [`files/write_kg_topics/stage3b_edges.md`](files/write_kg_topics/stage3b_edges.md) | Deferred weak-edge pass (`TEMPORAL_NEAR` / `REFERENCES` / `SIMILAR_TO`), default off, isolated from the live read path by a two-flag gate | Cross-tool incident chains (deploy → error spike → failed charges) are stored with receipts and provably can't affect live answers until the operator enables them |
| [`files/write_kg_topics/stage4_topics.md`](files/write_kg_topics/stage4_topics.md) | Two-phase topic discovery and grounded population: HDBSCAN on shared embeddings → leaf/umbrella hierarchy; entity-grounded + geometry population across all 18 integrations | LLM never decides grouping — math does; every `HAS_TOPIC` edge carries `method` + cosine score; structured telemetry and narrative text co-topic via entity grounding |

---

## Deep dive

### `stage3_kg.py` — KG backbone

Stage 3 reads every triple whose `status` is `'resolved'` or `'verified'` in `candidate_triples` — the output of all four upstream lane stages — and materializes the graph in four phases. Phase 1 upserts one signal node per content-bearing signal (those that produced extractable triples in §2.S or §2.T), carrying the full 768-d embedding so the read path can compute cosine without joining back to `signal_clean`. Phase 2 iterates all triples through a central `edge_once()` guard that discards half-resolved triples (either `node_id` is NULL), self-edges, and duplicates via an in-memory `(from, to, predicate)` seen-set. Predicate sanitization (`" ".join(...).replace(" ", "_")`) guards against `REL_has_status_` junk from stray whitespace. The critical architectural decision enforced here is the `ENTITY_NODE_TYPES` / `PROPERTY_TYPES` split: only 13 entity types (company, version, bug, service, commit, etc.) become shared KG nodes; money amounts, datetimes, and status strings become `kg_node_facts` with a `check_passed` field recording `field_grounded` (Lane S) or `nli_entailment` (Lane T). This keeps shared entities genuinely rare, so PageRank and cosine traversal retain signal.

Phase 3 is the cross-integration emergence pass. For every entity that accumulated mentions from two or more signals, `SHARED_ENTITY` edges connect those signals — grounded by the shared entity node id at `confidence=1.0`. For entities with ≤40 signal mentions, this is full pairwise expansion (capped at 200). For hub entities (fan-out >40, i.e. the most important incident anchors like `v2.2.1`), `_hub_pairs()` applies a cross-integration backbone strategy: one representative per integration is elected (sorted for determinism), all reps are pairwise cross-connected (at most `integrations choose 2` ≈ 153 edges for 18 integrations), and a capped tail of same-integration extras hangs off the first rep. Every integration that mentions the entity is therefore reachable from every other via at most two hops — full cross-tool reachability with O(integrations²) cost rather than O(signals²). The entire write path uses a `BatchWriter` accumulating 200 statements per `sqlscript` round-trip (200× fewer HTTP calls than row-at-a-time).

### `stage3b_edges.py` — deferred weak edges

Stage 3b adds the three "rank-not-assert" edges that capture temporal correlation and textual cross-reference, isolated from the main backbone by a `WRITE_DEFERRED_EDGES` flag (default off) and further isolated from the live read path by a second independent flag `READ_PPR_ADMIT_WEAK`. This two-flag model lets the engineering team write, inspect in the Graph Explorer, and measure weak-edge quality on real data before committing to it as a retrieval signal — a capability a simpler pipeline would lack.

`_temporal()` sorts all timestamped signals and sweeps forward with a sliding `DEFERRED_TEMPORAL_WINDOW_H` (default 24h). The key guard is cross-integration-only (`b["integration"] == a["integration"] → skip`): intra-stream temporal proximity is noise; cross-stream is the actual incident chain. A pre-release measurement found 33,000 noise edges when structured telemetry stubs were included — the content gate (`len(nt.split()) >= 3`) removes them. `_references()` builds an inverted index from pre-computed `_ref_keys` (Jira `key`, GitHub `number`, Sentry `shortId`, etc.) and matches the compiled `_REF_RE` regex (`PR#\d+`, `#\d+`, `[A-Z]{2,6}-\d+`, git SHAs) against each signal's `normalized_text` — this edge gets `EDGE_TRUST["REFERENCES"] = 1.0`, the highest in the graph, because it is grounded by a verbatim literal match. `_similar()` L2-normalizes stored 768-d vectors and computes `mat @ mat[i]` for each signal, sorted-descending with early exit at cosine < 0.85 (matching the spec's "same topic" band and the §1.4 semantic dedup threshold), with a content gate that was measured to block 83% noise edges (identical-template structured stubs at cosine=1.000). Every edge stores a machine-readable `evidence_span` (ISO timestamps for TN, matched id string for REF, `cosine=0.XXX` for SIM) — making every weak edge independently auditable.

### `stage4_topics.py` — topic discovery and population

Stage 4 runs two distinct phases. Phase 1 clusters only T/H (narrative-text) signals using HDBSCAN in EOM mode (`min_cluster_size=8`, `cluster_selection_epsilon=0.18`), writing one leaf topic node per cluster with a 768-d centroid embedding and c-TF-IDF keywords, then merges nearby leaf centroids (complete-linkage, cosine ≥ 0.55) into umbrella topics. Complete linkage was chosen after single linkage chained the embedding space into one blob. Every T/H cluster member gets a `HAS_TOPIC` edge with `method="cluster"`. Phase 2 populates the remaining signals in descending-trust order: (a1) entity-vote grounding — for each unplaced signal, its mentioned entities' topic-vote Counters are aggregated; if the aggregate concentrates ≥60% on one topic it joins via `method="entity"`, with a hub guard that blocks spread-out entities like `v2.2.1` from forcing a wrong assignment; (b) geometry — T/H signals pass a `normalized_text` content gate (≥12 chars, ≥3 words) at floor 0.56, S signals pass an `embed_text` gate (≥3 words) at floor 0.60; the T/H gate deliberately keys on `normalized_text` NOT `embed_text` to block structured stubs whose field-summary embeddings would trivially clear the floor as noise; (a2) a second entity pass after geometry so geometry-placed signals can strengthen entity vote concentrations; (c) route-S self-clustering for structured records that reach no text topic (`_cluster_structured`, `min_cluster_size=20`), labeled from dominant event/status field values (`_struct_topic_label`).

The naming pass is deferred until all members are assigned. The ML namer uses a KeyBERT-style approach: all candidate phrases (real n-grams from member texts, stopword-filtered, multiword-boosted) are embedded in one batched MPS call, then each phrase is scored by `phrase_embedding @ topic_centroid` — finding the phrase geometrically closest to the cluster's meaning. A polarity guard (`_PROBLEM_WORDS`, ≥30% problem-dominance threshold) ensures a checkout-failure cluster is never named "Checkout Success" by injecting a problem-containing phrase as secondary if neither primary nor secondary contains one. The LLM names nothing here — it was excluded from grouping entirely. `_finalize_name` enforces global name uniqueness (largest topic wins the undecorated name on collision). Real measured results on the full corpus: ~33 leaf topics, ~5 umbrellas, ~29% overall coverage (T/H = ~100%, route-S reaches topics only via entity grounding or self-clustering), 0 contentless-stub `HAS_TOPIC` edges.

---

## Moats in this subsystem

- **Every edge has a receipt, no exceptions.** `source_signal_id`, `source_raw_id`, `triple_id`, and a ≤300-char verbatim `evidence_span` are written on every backbone edge; `check_passed` (`field_grounded` / `nli_entailment`) is written on every fact. Weak edges carry machine-readable evidence (ISO timestamps / matched id string / `cosine=0.XXX`). The read-path NLI gate and cited synthesis depend on this provenance chain to prevent hallucination end-to-end.

- **Cross-integration `SHARED_ENTITY` linking is emergent, not hand-coded.** If §2.ER resolves a Stripe promo code and a Jira ticket's discount mention to the same entity, Stage 3 materializes a `SHARED_ENTITY` edge between them automatically — no per-integration mapping table, no developer writing a Stripe↔Jira join rule. Scales to 18 integrations and extends to new ones for free.

- **Hub explosion is prevented without losing cross-tool reachability.** The `_hub_pairs()` backbone strategy bounds hub entity edge count to at most `integrations choose 2` (153 for 18 tools) rather than O(signals²), while preserving full cross-integration reachability via at most two hops. The previous approach skipped hub entities entirely — dropping precisely the most important incident anchors.

- **Cross-tool incident chains stored at trust 1.0.** `REFERENCES` edges are grounded by verbatim regex match (`_REF_RE`: PR numbers, Jira/Linear ticket keys, git SHAs, issue numbers) and carry `confidence=1.0`. A Jira issue body saying "fixed in PR #42 / ENG-216" creates edges as hard as any `SHARED_ENTITY` — without a developer writing integration-specific parsing.

- **Content gates calibrated on real measurements, not intuition.** The `len(nt.split()) >= 3` gate in `_temporal` was measured to block 33k noise edges; the same gate in `_similar` was measured to block 83% of edges (identical-template stubs at cosine=1.000); the §4 geometry gate (`TOPIC_POPULATE_MIN_WORDS=3`, `TOPIC_POPULATE_MIN_TEXT_LEN=12`) removed 318 contentless-stub `HAS_TOPIC` edges. All three use the same philosophical principle: structured signal embeddings are meaningful for ER and retrieval but not for semantic similarity or topic membership.

- **Topic grouping is math-only; the LLM only names.** HDBSCAN + cosine arithmetic + EmbeddingGemma (CPU/MPS, near-free) make all grouping and hierarchy decisions. The ML naming pass (KeyBERT-style phrase @ centroid, batched) ensures labels reflect actual cluster meaning. The polarity guard prevents a failure cluster from being named after a success. Cost structure is flat at 100k+ signals: no per-signal LLM calls, ever.

- **Deferred naming is a correctness guarantee.** All membership assignment happens before any label is computed. This directly prevents the "Checkout Success" mislabeling failure mode: labels are computed on the full cluster content, including charges and events that arrived via entity/geometry passes after HDBSCAN.

- **Two-flag isolation for weak edges.** `WRITE_DEFERRED_EDGES` and `READ_PPR_ADMIT_WEAK` are independent gates. Stage 3b edges can be written, inspected in the Graph Explorer, and measured without touching a single live investigation until an operator consciously enables the read-path gate. The backbone is inviolable: `reset()` in stage 3b targets only the three weak types by name.

- **Determinism.** `sorted(sigs)` before every pairwise or `_hub_pairs()` expansion; `edge_seen` Python set for dedup; HDBSCAN always-reset idempotency; `_finalize_name` largest-first deterministic collision resolution. Same input data → same graph, guaranteed.

---

## For the website

**"Every connection in the brain is grounded."**  
Atmos never draws a line between two tools unless it can point to the exact signal, source text, and NLI-verified evidence that created it — half-resolved triples are silently discarded, self-edges are skipped, and every edge carries a receipt traceable to the original raw API payload. Proof: `source_signal_id` + `evidence_span` on every row; `check_passed` on every fact.

**"Cross-tool linking happens automatically — no integration rules to write."**  
When the same version string or promo code appears in Stripe, Jira, Sentry, Amplitude, and Slack simultaneously, Atmos wires them together automatically via entity resolution — not a developer's Stripe↔Jira join rule. Add a 19th integration and the graph extends for free. Proof: `SHARED_ENTITY` edges emerge from ER with no per-integration logic.

**"The graph stays clean at enterprise scale."**  
Status strings and dollar amounts are stored as signal-local facts, not shared nodes, so PageRank and cosine ranking are never diluted by noise. Hub entities use a cross-integration backbone strategy (bounded by number-of-integrations, not number-of-signals). Scale-verified at 917k rows. Proof: `ENTITY_NODE_TYPES` / `PROPERTY_TYPES` split + `_hub_pairs()` backbone.

**"Your 18 tools, one knowledge map."**  
All signals are embedded into a single 768-d EmbeddingGemma space, so a GitHub commit about "cart" and a Jira issue about "checkout" land in the same topic cluster by geometry — no manual tagging, no integration-specific rules. Structured telemetry (Stripe charges, Amplitude events) co-topics with narrative text via grounded entity votes. Proof: ~33 topics / 5 umbrellas across all 18 integrations from one HDBSCAN run.

**"Every answer has a receipt — even the fuzzy ones."**  
Each topic membership edge stores how and why a signal was placed: `method` ∈ {cluster, entity, geometry} and the exact cosine score for geometry edges. Each weak edge stores the precise evidence that justified it (timestamps, matched id string, or `cosine=0.XXX`). Operators can audit any connection in the Graph Explorer before it influences an investigation.

**"Scale without cost blowup."**  
Topic discovery is pure math (HDBSCAN + cosine on pre-built embeddings). The LLM only names topics — one batched call for all names across the corpus, not one call per signal. The cross-tool linking stage runs no model inference at all (timestamps, regex, stored dot-product). Cost structure is flat from 2k to 100k+ signals.
