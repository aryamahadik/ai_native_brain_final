# 22 — Temporal Knowledge Graphs, Invalidation, and Contradiction Handling

**Framing.** Our measured weakness is not retrieval. On BEAM-1M we get `knowledge_update` **81.8% evidence recall → 41.7% judged** and `contradiction_resolution` **58.9% recall → 16.7% judged**. We find the superseding fact and then answer wrong. The literature says that is the *expected* outcome of putting a version history in a context window, and that the fix is a **data-model** fix plus an **intent-conditional presentation** fix — not a retrieval fix.

---

## 1. The headline result nobody quotes: bi-temporal TKG barely helps knowledge-update

Zep/Graphiti ([arXiv 2501.13956](https://arxiv.org/abs/2501.13956), Rasmussen et al.) is the reference implementation of bi-temporal agent memory. Its advertised number is "up to 18.5% accuracy improvement, 90% latency reduction." Its **Table 3 per-question-type breakdown** tells a different story:

| LongMemEval_S type | full-context → Zep (gpt-4o-mini) | full-context → Zep (gpt-4o) |
|---|---|---|
| single-session-preference | 30.0 → 53.3 (**+77.7%**) | 20.0 → 56.7 (**+184%**) |
| temporal-reasoning | 36.5 → 54.1 (**+48.2%**) | 45.1 → 62.4 (**+38.4%**) |
| multi-session | 40.6 → 47.4 (+16.7%) | 44.3 → 57.9 (+30.7%) |
| single-session-user | 81.4 → 92.9 (+14.1%) | 81.4 → 92.9 (+14.1%) |
| **knowledge-update** | **76.9 → 74.4 (−3.36%)** | **78.2 → 83.3 (+6.52%)** |
| single-session-assistant | 81.8 → 75.0 (−9.06%) | 94.6 → 80.4 (−17.7%) |

Aggregate: Zep gpt-4o **71.2% @ 2.58 s / 1.6k tokens** vs full-context **60.2% @ ~28 s / 115k tokens**; DMR 94.8% (gpt-4-turbo) / 98.2% (gpt-4o-mini) vs MemGPT 93.4%.

**Read this adversarially.** The entire bi-temporal edge-invalidation machine is *negative* on knowledge-update with a small model and +6.5 pp with a large one. The headline win comes from preference and temporal-reasoning. **Building t_valid/t_invalid does not, by itself, fix knowledge-update.** Anyone selling "temporal KG solves stale facts" is quoting the aggregate.

Corroborating caution: [arXiv 2601.00821](https://arxiv.org/pdf/2601.00821) ("Verbatim Chunks Beat Extracted Artifacts") runs a controlled ablation on LongMemEval and LoCoMo and finds triple-extraction *loses* information relative to raw passages. Our KG is a compression; every compression is a place a qualifier ("…until the migration") can be dropped.

---

## 2. What Graphiti actually does (precise, from source)

Two timelines: **T** (event time) and **T′** (transaction time). Four stamps: `t'_created`, `t'_expired ∈ T′`; `t_valid`, `t_invalid ∈ T`. Three subgraphs: episodic `G_e` (raw, non-lossy), semantic entity `G_s`, community `G_c`. Retrieval is cosine + Okapi BM25 (Neo4j/Lucene) + n-hop BFS, fused by RRF/MMR/node-distance/cross-encoder — **structurally the same shape as our 1.0/0.8/0.3 dense+BM25+graph fusion**.

`resolve_edge_contradictions` in [`edge_operations.py`](https://github.com/getzep/graphiti/blob/v0.29.1/graphiti_core/utils/maintenance/edge_operations.py):

- **Skip** if `existing.invalid_at <= new.valid_at` or `new.invalid_at <= existing.valid_at` (non-overlapping intervals).
- **Expire** if `existing.valid_at < new.valid_at` → set `edge.invalid_at = resolved_edge.valid_at`, `edge.expired_at = utc_now()` if unset.
- It compares **valid time only**; `created_at` is not consulted.

Three structural weaknesses, all fatal at our target scale:

1. **Up to 3 LLM calls per extracted edge** (dedupe/resolve, attribute extraction, timestamp extraction). Invalidation is an LLM judgement, not a lookup.
2. **Invalidation candidates come from SEARCH.** A recall miss is a *silently un-invalidated fact* — the graph now asserts two contradictory currents with no error anywhere. This is the same silent-failure class we keep hitting.
3. **The judge is fragile.** Graphiti [issue #1666](https://github.com/getzep/graphiti/issues/1666) measured contradiction detection on gpt-4o-mini: **stock response schema 7/15 (47%)**; adding a `reasoning: str` field *declared before the result arrays* and forcing it to name each `idx` → **14/15 (93%)**. Cross-list invalidation went **0/3 → 3/3**; 4-fact index stress **0/3 → 2/3**. A schema field ordering was worth ~46 pp.

Also: [issue #1489](https://github.com/getzep/graphiti/issues/1489) — the MCP `add_memory` wrapper hardcodes `reference_time=now()`, so **historical backfill is stamped with ingest time**, and `delete_episode` orphans `RELATES_TO` edges. Out-of-order arrival breaks valid-time reasoning. Our scrape→KG and re-sync paths backfill constantly.

**The most transferable trick in the whole system is not the timestamps.** Zep's own writeup ([Beyond Static Knowledge Graphs](https://blog.getzep.com/beyond-static-knowledge-graphs/)) says that on invalidation the edge's stored **fact string is regenerated into past tense** — *"Maria used to work as a junior manager, until her promotion."* That defense survives a retrieval leak: even if the stale edge is fused into the pack, it reads as history. The same article admits temporal filtering at query time was **not yet implemented** ("we plan to add… soon"); current DeepWiki shows a `SearchFilters` class with range indexes on the four stamps.

---

## 3. Making "which fact is currently true" an index lookup

Nobody who does this at scale answers it with a range predicate over history.

- **SQL:2011 / SQL Server temporal tables** split current rows and history into **two physical tables**; constraints are enforced only on current rows, and MS's own guidance is *"if you search for non-current row versions only, query the history table directly, for best query performance."* A USPTO filing on bitemporal storage names the cost explicitly: a bitemporal table requires **"additional or double access… adversely affecting performance."**
- **AeonG** ([VLDB PVLDB v17 p1515](https://www.vldb.org/pvldb/vol17/p1515-lu.pdf) / [arXiv 2304.12212](https://arxiv.org/abs/2304.12212)) builds the same split into a graph DB: a **current store** plus a **historical store** with anchor+delta chains and anchor-based version retrieval. Measured: **5.73× lower storage, 2.57× lower temporal query latency, and 9.74% degradation on non-temporal (current-state) queries.** That 9.74% is the honest price of *any* in-line versioning.
- **Wikidata** is the production existence proof. Statements carry rank ∈ {preferred, normal, deprecated}; the `wdt:` "truthy" predicate namespace **materializes only best-rank, non-deprecated statements**, with `wikibase:BestRank` as the selector. "Current" is not a filter — it is a *different materialized predicate*.

**For us that means: partition the index, not the query.** We already rebuild hnswlib + bm25s from a corpus signature keyed on content. Build **two partitions from one corpus** — `current` (default) and `all_versions` — so "currently true" costs zero at query time because index membership *is* the predicate. This sidesteps the `signal_clean` no-index rule entirely (§0h): the temporal predicate never touches ArcadeDB. A `(subject_node_id, predicate)` **claim-slot key** makes invalidation a hash lookup: a new claim on an occupied slot deterministically closes the previous one; the LLM is invoked *only* when the predicate is multi-valued. Wikidata encodes exactly this as a "single value constraint" per property. That converts Graphiti's O(LLM × search-candidates) into O(1) — the only shape that survives 3B nodes.

---

## 4. Retiring a fact without losing provenance

Tombstone, never `DELETE`, and add the edge that makes history a traversal:

1. `valid_from / valid_to` (event time) + `tx_from / tx_to` (transaction time) on `kg_edges` — we already materialize `from_node_id/to_node_id/edge_type` (§0az), so this is the same pattern.
2. A materialized `is_current` flag → the index partition.
3. An explicit **`SUPERSEDES` edge** new→old. This is what makes "what did we believe before, and why did it change?" a **1-hop traversal** instead of a temporal range scan — and it gives the answering stage an *ordering it does not have to infer*.
4. Rewrite the rendered fact text to past tense at invalidation (Zep's trick). Cheapest single defense we can ship.
5. Keep the source signal untouched. Provenance lives on the episodic tier; the semantic tier is a projection.

Truth discovery is the mature literature for *which* claim wins when sources disagree rather than supersede: TruthFinder (iterative), the Bayesian generative model of [arXiv 1203.0058](https://arxiv.org/abs/1203.0058) (VLDB 2012), and CRH ([SIGMOD 2014](https://cse.buffalo.edu/~jing/doc/sigmod14_crh.pdf)) — three families (iterative, optimization-based, PGM) that jointly estimate **source reliability** and truth by weighted voting. Our integrations already have implied reliability tiers (a Stripe field beats a Slack message about a Stripe field); that is a per-source weight we are not using.

---

## 5. Retrieval-side signals that measurably move knowledge-update

| Signal | Measured effect | Source |
|---|---|---|
| Time-aware query expansion | **+6.8–11.3% recall** on temporal reasoning | LongMemEval, [2410.10813](https://arxiv.org/abs/2410.10813) |
| Fact-augmented key expansion | **+9.4% recall@k, +5.4% accuracy** | same |
| Structured (JSON) Chain-of-Note reading | **up to +10 absolute pp** under oracle retrieval | same |
| Recency prior fused with cosine | Latest@10 **0.00 → 0.60** on 4,500 NVD CVEs; `α·cos + (1−α)·0.5^(age/h)`, α=0.3, h=14d | [2509.19376](https://arxiv.org/html/2509.19376) |
| **Uniform decay on a KG** | **18× WORSE than no temporal weighting** — NDCG@5 0.015 vs 0.274 | [2604.26970](https://arxiv.org/pdf/2604.26970) (search-snippet figure, medium confidence) |
| Reasoning-first judge schema | contradiction detection **47% → 93%** | Graphiti [#1666](https://github.com/getzep/graphiti/issues/1666) |

Two hard rules follow. **Decay must be per-predicate and re-rank-only.** `assignee` turns over in weeks; `created_by` never changes. A single global half-life is measurably catastrophic, and a decay used as a *filter* deletes the evidence a contradiction question needs. **And recency-tuning does not transfer:** the CVE paper is explicit that "corpus-tuned recency weight is necessary — synthetic defaults do not transfer." Same lesson as our own Chain-of-Note null (§0bn, p=1.0000) and the query-relevant-selection null (§0br). Measure α and h on *our* corpus or don't ship them.

TEMPO ([2601.09523](https://arxiv.org/pdf/2601.09523)) confirms the retrieval side is genuinely hard: dense *and* hybrid retrievers underperform on temporal-reasoning-intensive queries, failing specifically to separate semantically-overlapping documents from different periods — which is precisely what a superseded fact and its replacement look like to a bi-encoder.

---

## 6. Both facts, or only the current one?

This is the question our 41.7%/16.7% gap turns on, and the evidence is one-sided for the *default* case.

[arXiv 2603.12271](https://arxiv.org/html/2603.12271) measures the **Earliest–Latest Accuracy Gap (ELAG)** under multiple in-context knowledge updates, framing it as AB–AC interference. Earliest-state accuracy stays **95%+**; latest-state accuracy collapses as versions accumulate (LLaMA-3.1-8B ≈76% at 32 updates → ≈40% at 512; Qwen-2.5-7B ≈88% → ≈65%; even LLaMA-3.1-405B ≈90% → ≈80% — chart-read, low precision). On **real** data averaging only **8.77 updates** the gap already persists: LLaMA 75.61%, Qwen 88.41% latest-state. **Primacy dominates recency.** On failures, attention flattens and logits lose a stable peak. Cognitively-motivated prompt interventions gave only modest gains and one *hurt*: memory integration LLaMA 75.61→79.88 but Qwen 88.41→**85.98**; directed forgetting 76.83/87.80. The authors: the bias is **not eliminated**.

The EMNLP 2024 knowledge-conflicts survey ([2024.emnlp-main.486](https://aclanthology.org/2024.emnlp-main.486.pdf)) adds the mechanism — inter-context conflict plus confirmation bias, with receptiveness to context *negatively* correlated with the model's parametric memory strength.

**Conclusion: presenting an undifferentiated version list is the failure mode, and prompting will not rescue it.** But "only the current fact" is wrong too — `contradiction_resolution` *requires* both. The rule is **intent-conditional presentation**:

- **current-state intent** → deliver **one** line: `X = B (current, since 2026-03-04) — superseded A, valid 2025-05-01→2026-03-04`. One entry, past tense on the retired half, explicit interval. Never two peer bullets.
- **contradiction/history intent** → deliver both, **ordered by the `SUPERSEDES` edge**, each with its validity interval and source tier, plus the explicit statement of which is current. Give the model the resolution, not the puzzle.
- Our `planner.py` (§0bn) already picks one of 8 intents; adding `current_state` / `history` / `contradiction` and routing the **index partition** off it is the whole change.

---

## 7. TKGC/forecasting: relevant vocabulary, wrong tool

The TKGC literature splits into **interpolation/completion** (TTransE, TA-DistMult, DE-SimplE, TNTComplEx) and **extrapolation/forecasting** (RE-NET, RE-GCN), with an interpretable branch (xERTE, TITer, TLogic, TECHS), benchmarked on ICEWS14/05-15/18, GDELT, YAGO11k, Wikidata12k ([IJCAI-23 survey](https://www.ijcai.org/proceedings/2023/0734.pdf)). A secondary source reports TNTComplEx MRR **0.620** on ICEWS14 and **0.670** on ICEWS05-15 (**low confidence** — I could not extract the survey's own table; TKGC numbers vary widely by protocol, and filtered-vs-raw MRR is routinely conflated).

These models *predict missing or future quadruples* `(s, r, o, t)`. We do not have that problem: our facts are extracted with provenance, not inferred. What transfers is only the **quadruple data model** and the interpolation/extrapolation distinction — and the reminder that event-centric KGs (EventKG: 690k events, 2.3M temporal relations, [arXiv 1804.04526](https://arxiv.org/pdf/1804.04526)) reify time onto the *statement*, via reification / singleton property / RDF-star qualifiers. Our `kg_edges` row already is that reification; it just lacks the interval columns.

---

## 8. What breaks at 3 billion nodes

- **LLM-per-edge invalidation is unaffordable and unsound.** 3 calls/edge × billions is impossible, and search-derived candidates mean recall misses become silent double-currents. Must become a claim-slot hash lookup with LLM adjudication only on multi-valued predicates.
- **Bitemporal range predicates pay the double-access tax** (AeonG: 9.74% on every current-state query, forever). Partitioned indexes move it to build time.
- **Version chains grow unbounded** — anchor+delta with bounded chain length is the known answer (AeonG 5.73× storage).
- **Out-of-order ingest silently corrupts valid time** (Graphiti #1489). Transaction time must be recorded independently and never used as a proxy for event time.
- **Multi-tenancy:** temporal state is per-workspace. A shared "current" index would be a tenant leak, exactly like the field-index cache keyed on resolved DB name (§0bc).

## 9. Concrete next steps for our stack

1. `claim_slot = (subject_node_id, predicate)` + `valid_from/valid_to/tx_from/tx_to` + `is_current` + a `SUPERSEDES` edge on `kg_edges`. Deterministic close-on-write for functional predicates.
2. Two index partitions (`current` default, `all_versions` on demand); temporal predicate never reaches ArcadeDB.
3. Rewrite retired fact text to past tense **with its interval** at invalidation time.
4. Intent-conditional evidence assembly in `frame.py` — one labeled line for current-state, ordered pair for contradiction.
5. Per-predicate half-life learned from observed supersession intervals; **re-rank term only**, tuned on our corpus, A/B'd paired (never a filter).
6. Reasoning-first JSON schema (reasoning field *before* the arrays, forced idx naming) on any contradiction judge.
7. Source-reliability weights per integration for genuine disagreement (truth discovery), distinct from supersession.
