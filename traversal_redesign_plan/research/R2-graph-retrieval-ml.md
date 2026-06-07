# R2 — Graph Retrieval ML: Techniques, Adaptations, and Ranked Recommendations

**Agent role:** R2-graph-retrieval-ml  
**Date:** 2026-06-06  
**Scope:** ML traversal engine — how deterministic, bounded, relevant subgraph selection
works across 8 technique families, evaluated against our specific read-path design.

---

## 0. Context: What the Redesign Must Fix

From `00_pipeline_map.md` and the confirmed audit findings, the core traversal deficits are:

| Gap | Stage | Mechanism |
|-----|-------|-----------|
| G1: 259 relevant signals in 5 integrations (Slack/Confluence/Figma/Notion/GDrive) never surfaced | R2 scope | Topic entry only; untopiced signals unreachable |
| G2: Only 3 of 51 GitHub promo-code commits surfaced | R4 PPR | Commits in separate component; weak edges OFF; frontier blocked by scope |
| G3: No Stripe revenue impact produced | R5.5 events | Coherence gate fails when no topiced survivors share Stripe's component |
| G8: Overall under-reach (PPR bounded by scope seed quality) | R2+R4+R6 | Topic-scope → PPR-scope → frontier-fidelity chain |

The redesign target: **AI plans** which umbrella/topic/integration to enter and which edge types to follow → **ML executes** the traversal deterministically → **AI cites** grounded results. The ML engine must be dynamic (not hardcoded to any query domain) and produce zero hallucination (every included node/edge has evidence provenance).

All techniques below are evaluated against this exact problem.

---

## 1. Technique Inventory

### T1 — HippoRAG 2: Passage-Node PPR (arXiv 2502.14802, ICML 2025)

**How it works.**  
HippoRAG 2 builds a dual-node knowledge graph with two node classes: (a) **phrase nodes** — sparse concept representations from OpenIE triples, and (b) **passage nodes** — dense contextual embeddings of original source passages. These are connected via "contains" edges (passage → phrase). At query time, seed selection is two-tier:

- *Phrase seeds*: embed query → retrieve top triples by cosine → optional LLM filter → extract phrase nodes, scored by their average ranking across matched triples.
- *Passage seeds*: **all passage nodes** are included as seeds with a weight factor of **0.05** (the balance scalar, Table 5 in paper), ensuring broad activation for multi-hop chains.

PPR then runs on this mixed graph. Passages are ranked by final PageRank scores; top-K used for downstream QA.

**Measured gains over HippoRAG v1:**

| Dataset | HippoRAG v1 F1 | HippoRAG 2 F1 | Gain |
|---------|---------------|--------------|------|
| NQ | 55.3 | 63.3 | +14.4% |
| MuSiQue | 35.1 | 48.6 | +38.5% |
| HotpotQA | 63.5 | 75.5 | +19.1% |
| NarrativeQA | 16.3 | 25.9 | +59.0% |

**Ablation:** removing passage nodes costs −6.1 points on multi-hop recall@5; switching from query-to-triple to query-to-node costs −27.5 points.

**Why it fits our design.**  
Our read path already runs PPR (R4, `ppr.py`). The current implementation only seeds on signal+entity nodes from within-scope topics. HippoRAG 2's key insight maps directly onto our two-layer graph: our **signal nodes** = passage nodes; our **entity nodes** = phrase nodes. Adding signal nodes as broad-seed (weight 0.05) alongside the anchor-entity seeds would fix G8 by ensuring PPR activation reaches untopiced signals without requiring topic membership. The query-to-triple matching (phrase-node seeding) parallels how we already use `kg.topk_entities()` anchors.

**Concrete adaptation to our read path (R3/R4):**
1. In `scope.py` `_anchors_for()`: add ALL signals (or their vectors) as secondary seeds at weight `PASSAGE_SEED_WEIGHT = 0.05` (configurable). This is analogous to HippoRAG 2's "all passage nodes as seeds."
2. Keep the existing entity seeds at their current weights (1.1× normalized score).
3. In `ppr.py` `ppr_recall()`: admit `SIMILAR_TO` and `TEMPORAL_NEAR` edges (turn `PPR_ADMIT_WEAK_EDGES=1`) so PPR can flow across integration boundaries — currently these edges are OFF (pipeline_map.md line 581-586), which is why GitHub commits in a separate component are unreachable.
4. Retain hub-penalty (`PPR_HUB_PENALTY`) to prevent spread-out entity hubs from dominating.

**Trade-offs:**
- (+) Directly fixes G1 and G8 without architectural restructuring.
- (+) Entirely deterministic ML (no new LLM calls in the PPR phase).
- (+) Provably recovers multi-hop chains because passage seeds activate bridges.
- (−) Pool size `PPR_TOP_N=200` may need raising to 350-400 since more diverse seeds produce wider spread.
- (−) Adding all ~2,182 signal nodes as seeds at low weight increases PPR setup cost; mitigate by batching in numpy (already done) and capping seed set at 500 lowest-cosine-to-scope signals.

---

### T2 — CatRAG: Context-Aware Dynamic Edge Re-weighting (arXiv 2602.01965, Feb 2026)

**How it works.**  
CatRAG identifies the root problem in static-graph PPR as the "Static Graph Fallacy": fixed transition probabilities set at index time ignore query-dependent edge relevance. At query time it applies three sequential modifications to the transition matrix before running PPR:

1. **Symbolic Anchoring**: extracted query entities receive reset probability ε=0.05 (weak pull), preventing total drift.
2. **Query-Aware Dynamic Edge Weighting**: For each seed entity's top-15 neighbors (by vector similarity), an LLM call rates the edge relevance on a 0-10 scale mapped to multiplicative weights (irrelevant→0; weak→0.2-0.3; high→2.0-3.0; direct evidence→5.0). Formula: `ŵ_uv = φ(LLM(q, u, v, C(v))) × w_uv^(static)`.
3. **Key-Fact Passage Enhancement**: passages containing seed triples get edge weight `× (1 + 2.5)` = 3.5× boost.

Single PPR pass on the re-weighted graph; no iterative calls.

**Measured gains over HippoRAG 2 (the baseline it builds on):**

| Dataset | HippoRAG 2 R@5 | CatRAG R@5 | Gain |
|---------|---------------|-----------|------|
| MuSiQue | 61.4% | 64.9% | +3.5% |
| 2Wiki | 85.9% | 87.0% | +1.1% |
| HotpotQA | 87.1% | 89.5% | +2.4% |
| HoVer | 71.2% | 76.8% | +5.6% |
| HoVer Full Chain Retrieval | 34.8% | 42.5% | +7.7% |

**Why it fits our design.**  
CatRAG's dynamic edge weighting is the concrete ML implementation of "AI plans which edge types to follow → ML executes deterministically." In our design:
- The LLM's edge relevance score (0-10) can be replaced by our existing `integration_plan.py` integration priority score (which is already deterministic — no new LLM call needed for most edges).
- The multiplicative re-weighting maps cleanly onto our existing `EDGE_TRUST` dict in `graph.py`. We can add a **query-time edge trust multiplier** per edge type, per integration, derived from:
  - Integration plan rank → edge weight multiplier for all edges FROM that integration's signal nodes.
  - Existing `EDGE_TRUST` × integration_rank_weight → final traversal weight.
- This directly fixes G3 (Stripe) and G2 (GitHub): if the integration plan rates Stripe/GitHub high for a given query, their edges get amplified weights, pulling PPR mass toward those components even without topic membership.

**Concrete adaptation (R3.2 → R4):**
1. After `integration_plan.py` produces the ranked integration list, compute a per-integration edge multiplier: `edge_mult[intg] = 1.0 + min(3.0, intg.score / 2.5)` (capped to avoid dominance).
2. In `graph.py` graph construction (already builds adjacency matrix): apply the multiplier to edge weights for signals from that integration: `w_edge *= edge_mult[sig.integration]`.
3. Keep this computation pure ML / deterministic code — no LLM call needed since integration_plan already scores deterministically.
4. Run PPR on the dynamically re-weighted graph as usual.

**Trade-offs:**
- (+) Directly resolves the "integration plan is advisory only" gap documented in pipeline_map.md R3.2.
- (+) Single-pass; no extra latency vs current PPR.
- (+) Completely deterministic — no LLM in the PPR phase.
- (−) Requires rebuilding the adjacency weight matrix per query (not at index time). Cost: O(E) matrix update before PPR call. Acceptable at our graph size (~20K edges).
- (−) CatRAG's LLM-based edge scoring is richer but expensive; the integration-rank substitution is simpler and still grounded.

---

### T3 — PropRAG: Beam Search over Proposition Paths (arXiv 2504.18070, EMNLP 2025)

**How it works.**  
PropRAG uses a two-stage architecture:

- **Stage 1 (Coarse PPR):** Standard PPR with damping=0.75 (exploratory) prunes the full graph to a focused ~50-passage subgraph.
- **Stage 2 (Beam Search + Fine PPR):** Within that subgraph, beam search (width B=4, depth L_max=3) explicitly discovers multi-step reasoning chains:
  - Init: top propositions by cosine to query.
  - Expand: extend each path terminal via entity-clique edges (entities co-occurring in a proposition form a fully-connected subgraph) + synonymy edges (cosine ≥ 0.8).
  - Score: path score = cosine of concatenated proposition embeddings to query.
  - Prune: keep top-B paths per step.
  - After beam search: aggregate entity scores (sum of proposition scores per entity); top-5 entities become "exploitation seeds."
  - Stage 2 PPR (damping=0.45, exploitative): seeded by exploitation seeds + exploration seeds; passages ranked by final PageRank → final retrieved set.

**Performance vs HippoRAG 2:**

| Dataset | HippoRAG 2 R@5 / F1 | PropRAG R@5 / F1 |
|---------|--------------------|--------------------|
| MuSiQue | 74.7% / 48.6% | 78.3% / 53.9% |
| 2Wiki | 90.4% / 71.0% | 94.1% / 75.3% |
| HotpotQA | 96.3% / 75.5% | 97.4% / 76.1% |

Average +2.0% F1 over previous state-of-the-art.

**Why it fits our design.**  
The two-stage structure aligns perfectly with our "AI plans → ML traverses" decomposition:
- Our **R0.5 Think** + **R3.2 Integration Plan** output is the "AI planning" analog of PropRAG's Stage 1 coarse scoping.
- The beam search path discovery maps onto a gap we have between R6 frontier (BFS one-hop) and the Steiner tree (R7) — we currently have no explicit path-discovery phase that finds *chains* connecting different integrations.
- PropRAG's entity-clique edges are equivalent to our `SHARED_ENTITY` edges (signals that resolve to the same entity — the cross-integration glue in CLAUDE.md §2).

**Concrete adaptation (new R4.5 micro-stage between frontier R6 and Steiner R7):**
1. After R6 frontier expansion, take the survivor set and run a lightweight beam search (B=3, L=2) over `SHARED_ENTITY` + `REL_*` edges to discover cross-integration chains.
2. Score paths as cosine similarity between concatenated signal embeddings and query embedding (reuse pre-computed 768-d vectors).
3. Top path endpoint entities → add as seeds to a second mini-PPR pass.
4. This is entirely ML (numpy cosine + networkx PPR) — no LLM.

**Trade-offs:**
- (+) Explicitly surfaces cross-integration causal chains (GitHub commit → SHARED_ENTITY(v2.2.1) → Stripe charge → TEMPORAL_NEAR → error spike).
- (+) Two-hop beam at B=3, L=2 is cheap: O(B×avg_deg²) per step with graph of ~20K edges.
- (−) Adds latency (~100-200ms per beam step in networkx at our scale).
- (−) Beam search can miss chains when an intermediate entity has high degree (hub entity like `v2.2.1` with 211 incident signals) — hub-penalty helps but doesn't eliminate this.
- (−) More complexity to implement than T1/T2; should be added only after T1+T2 deliver the broad-reach fix.

---

### T4 — G-Retriever / PCST: Prize-Collecting Steiner Tree (arXiv 2402.07630, 2024)

**How it works.**  
Subgraph retrieval as PCST optimization: find a connected subtree that maximizes total node/edge prizes minus edge costs. Prize assignment:
- Top-k retrieved nodes (by cosine) receive descending prizes: `prize(n_i) = k - i` for the i-th ranked node.
- Non-top-k nodes: prize = 0.
- Edge cost: `C_e × |E_S|` where `C_e` is a tunable constant (0.5-1.0) controlling tree size.
- PCST solver: near-linear time (Hegde et al. 2015), adapted with virtual nodes for edge-prize variants.

Retrieved subgraph is serialized to CSV-like text fed to LLM.

**Performance:** +47.77% over standard prompt tuning on ExplaGraphs; +28.23% on SceneGraphs; retrieval accuracy 60.81% → 70.49% on WebQSP vs KAPING.

**Relevance to our current R7.**  
We already use PCST in `bound.py` (R7). The audit-relevant limitation is documented in pipeline_map.md R7: "Steiner tree only connects nodes that share a graph component." This is a fundamental PCST constraint — the algorithm must produce a single connected tree. When Slack signals and GitHub commits are in separate graph components (no SHARED_ENTITY or REL_ edges), PCST cannot bridge them.

**Required adaptation (R7 improvement):**
The fix is upstream, not in PCST itself:
1. Turn on `PPR_ADMIT_WEAK_EDGES=1` (T1 above) so SIMILAR_TO and TEMPORAL_NEAR edges create component bridges before PCST runs.
2. Alternatively, run **per-component PCST** (one tree per connected component among survivors) and union the results — this is "Steiner Forest" semantics and already exists as a separate NP-hard variant but can be approximated per-component with the existing networkx solver.
3. Adjust edge cost `C_e` dynamically: for cross-integration bridges, reduce cost by `1 - EDGE_TRUST[type]` to prefer high-trust bridges.

**Trade-offs (as currently deployed + what T1 enables):**
- (+) Already in place; no new implementation needed.
- (+) With weak edges ON, PCST can now bridge across integration components.
- (−) PCST guarantees connectivity within one tree; per-component union sacrifices global optimality.
- (−) Networkx `approximation.steiner_tree` is a 2-approximation; for our scale (~50 nodes, ~200 edges) this is fine.

---

### T5 — GNN-RAG: Graph Neural Network Dense Subgraph Reasoner (arXiv 2405.20139, ACL 2025)

**How it works.**  
A GNN (trained or fine-tuned) reasons over a dense KG subgraph to extract answer candidates from question-entity seeds. Specifically:
1. Dense subgraph: extract 2-hop neighborhood of all question entities → full subgraph.
2. GNN forward pass: scores each entity node by its relevance to the question.
3. Answer candidates: top GNN-scored entities.
4. Path extraction: shortest paths from question entities to each GNN answer candidate → verbalized paths.
5. Paths fed to LLM as context for final reasoning.

**Performance:** Outperforms/matches GPT-4 with a 7B LLM on WebQSP and CWQ; +8.9-15.5% F1 on multi-hop/multi-entity questions vs LLM-based retrieval alone; 9× fewer KG tokens vs long-context approaches.

**Fit to our design.**  
GNN-RAG requires a trained GNN — a learned model over the specific KG. Our KG is domain-specific (18-integration PM data) and changes with every brain run. Training a GNN per run is prohibitively expensive; fine-tuning requires labeled KGQA pairs we don't have. Additionally, GNNs excel at factoid KGQA (Freebase/Wikidata-style "find the answer entity") rather than abductive "why" reasoning over long multi-integration causal chains.

**Verdict for our design:** Not recommended as a primary mechanism. However, the **verbalized shortest-path extraction** idea from GNN-RAG is directly usable — after PCST (R7) identifies the subgraph, we can extract and verbalize the shortest paths connecting anchor entities to produce the evidence chain strings fed to R8 hypothesize. This is a pure-code adaptation requiring no GNN.

---

### T6 — SubgraphRAG: MLP Triple Scoring (arXiv 2410.20724, 2024)

**How it works.**  
Instead of PCST or PPR, SubgraphRAG scores triples independently with a lightweight MLP:
- Input: concatenated embeddings `[z_q || z_h || z_r || z_t || z_τ]` (query, head entity, relation, tail entity, directional-distance encoding).
- DDE (directional-distance encoding): l+1 rounds of mean propagation from topic entities in both directions; captures structural distance to query anchors.
- Output: binary relevance score per triple.
- Subgraph: top-K triples by MLP score; K tunable per LLM capacity.
- No connectivity requirement (unlike PCST).

**Performance vs G-Retriever and GNN-RAG on WebQSP:**

| Method | Triple Recall | Entity Recall |
|--------|-------------|--------------|
| SubgraphRAG | 0.883 | 0.865 |
| GNN-RAG | 0.522 | 0.405 |
| G-Retriever | 0.294 | 0.325 |

SubgraphRAG's triple recall is dramatically higher because it isn't constrained to connected subgraphs.

**Fit to our design.**  
The DDE encoding is the most directly applicable idea: it captures how many hops each entity/signal is from the query anchor entities in both directions. This is structurally equivalent to what we want for our integration-aware traversal: a signal node from a separate integration that is 2 hops from an anchor via SHARED_ENTITY edges gets a clear structural score. The MLP can be replaced with our existing cosine score + hop-distance penalty (deterministic, no training needed):

`triple_score = ml_cosine(q, triple) × hop_decay(hop_distance_from_anchor)`

where `hop_decay(h) = 1.0 / (1 + h × DECAY_RATE)`.

**Concrete adaptation (R5a enhancement):**
1. After PPR recall (R4) produces the pool, augment the ml_score with a structural distance weight.
2. Compute shortest-path distance from each pool node to the nearest anchor entity (cached at graph load for efficiency using networkx's `single_source_shortest_path_length` over the trust-weighted edges).
3. `augmented_score(n) = ml_cosine(n) × (1.0 / (1 + hop_dist(n) × 0.3))`.
4. Use augmented_score as the jury admission gate threshold.

**Trade-offs:**
- (+) No training required; uses existing cosine scores + graph structure.
- (+) Disconnected multi-component signals are naturally handled (no connectivity constraint).
- (+) Measurably reduces irrelevant node admission to jury (structural prior filters nodes with no graph path to anchors).
- (−) Hop distance computation per node adds O(N) BFS calls at query time; mitigate by precomputing hop-distance caches from all entity anchors at graph load.

---

### T7 — Think-on-Graph (ToG): LLM-Guided Beam Search (arXiv 2307.07697, ICLR 2024)

**How it works.**  
ToG treats the LLM as an agent interactively exploring the KG via beam search:
1. Extract topic entities from query; locate in KG.
2. For each iteration (depth ≤ 3): (a) retrieve all candidate relations at current frontier; (b) LLM ranks and selects top-N relations (beam width N=3); (c) retrieve entities for selected relations; (d) LLM ranks and selects top-N entities.
3. LLM decides when sufficient evidence is found or max depth reached.
4. Final LLM generates answer from accumulated paths.

**Performance:** SOTA on 6/9 multi-hop QA benchmarks with GPT-4; 82.6% on WebQSP, 81.4% on GrailQA.

**Fit to our design.**  
ToG's core loop (LLM decides which relations/entities to follow) is very close to our existing R8.5 Agent ReAct loop. The key difference: ToG uses the LLM to prune during traversal, while our agent uses it after traversal for exploration. ToG is expensive: O(depth × beam_width) LLM calls for relation + entity pruning, each requiring KG lookups. At depth=3, beam=3, this is 18 LLM calls per investigation — too expensive for 45-60s target latency given we already have R5b jury consuming ~150 LLM calls.

**Verdict:** The **relation-pruning idea** is valuable: before PPR, let the AI specify which edge types and predicates it wants to follow (not which specific entities). This is cheaper than ToG's full interactive loop and maps to a "traversal type mask" that `ppr.py` can use. This is already partially done via `integration_plan.py` but not wired into PPR itself.

**Concrete adaptation (R0.5/R3.2 → R4 bridge):**
1. In `think.py` or `integration_plan.py`, add a JSON output field: `edge_types_to_follow: [SHARED_ENTITY, TEMPORAL_NEAR, REL_fixes, ...]` based on query semantics.
2. In `ppr.py`, use this AI-specified list to set `PPR_ADMIT_WEAK_EDGES` dynamically and weight edge types within the adjacency matrix accordingly.
3. This is "AI plans the traversal type" → "ML executes deterministically" — the exact design goal.

**Trade-offs:**
- (+) AI specification of edge types is cheap (one Mistral-Small call, ~120 tokens) and directly realizes the design goal.
- (+) Makes weak edge admission dynamic (not a hardcoded global flag).
- (−) Requires modifying `ppr.py` to accept a per-query edge type mask.
- (−) LLM edge-type specification may drift from query intent for unusual queries; add a deterministic fallback (admit all edge types above trust threshold 0.4).

---

### T8 — PathMind: Retrieve-Prioritize-Reason with Semantic Path Priority (arXiv 2511.14256, AAAI 2026)

**How it works.**  
PathMind introduces a two-stage framework:
1. **Retrieve**: k-hop (k=3) neighborhood extraction from topic entities → raw subgraph.
2. **Prioritize**: path priority function `s_q(e) = σ(MLP(d(q,e) + f(e,a)))` where `d(q,e)` = accumulated cost (sum of relation-weighted triple scores along path, with relation-specific transformation matrices W_r), and `f(e,a)` = estimated future cost (neural network comparing current path embedding vs query). Top-K=3 entities selected per iteration T iterations.
3. **Reason**: selected paths verbalized → LLM reasoning.

**Performance vs ToG and RoG:**

| Method | WebQSP Hits@1 | CWQ Hits@1 |
|--------|---------------|-----------|
| ToG | 0.826 | 0.685 |
| RoG | 0.857 | 0.626 |
| PathMind | 0.895 | 0.707 |

PathMind improves +3.8% over RoG on WebQSP, +8.1% on CWQ.

**Fit to our design.**  
PathMind's relation-specific transformation matrices (W_r for each predicate type) are analogous to our `EDGE_TRUST` per-type weights. The A* style cost estimation (accumulated + future) maps onto our PPR score (a form of accumulated flow) + cosine-to-query (a form of future relevance). The key idea is that **paths that combine high structural proximity + semantic alignment with the query** are ranked highest.

For our use case, PathMind's approach translates to: weight traversal toward paths where:
- Edge type trust (W_r) is high (SHARED_ENTITY/REL_* preferred).
- Intermediate entity labels are semantically close to query terms.
This is a more principled version of what CatRAG (T2) does with its dynamic edge weighting.

**Concrete adaptation (R7 improvement):**
1. Replace the current `edge cost = 1/trust` in `bound.py` PCST with a query-time cost:  
   `cost(e) = (1 / EDGE_TRUST[e.type]) × (1.0 / (1 + cosine(query_emb, midpoint_entity_emb)))`.
2. This makes PCST prefer paths where intermediate nodes are semantically relevant to the query, not just structurally cheap.
3. The cosine computation is pure numpy over pre-computed embeddings — zero new LLM calls.

**Trade-offs:**
- (+) Query-aware PCST costs are strictly better than static edge costs.
- (+) Fully deterministic (cosine is pre-computed).
- (−) Requires computing midpoint entity embedding per edge at query time: O(E) cosine ops. At our scale (~10K edges in the survivor subgraph after PPR), this is ~5-10ms — negligible.
- (−) PathMind requires a trained MLP; the cosine substitution is an approximation that avoids training but may not capture all relational structure.

---

## 2. Ranked Recommendations

The table below ranks techniques by: (a) directness of fix for the confirmed audit gaps, (b) implementation complexity, (c) cost/latency, (d) determinism/hallucination-safety.

| Rank | Technique | Fixes | Impl. Cost | Latency | Priority |
|------|-----------|-------|-----------|---------|----------|
| 1 | **T2 CatRAG-style integration-weighted PPR** | G1, G3, G8 (integration reach) | Low — modify `graph.py` adjacency weights + wire integration_plan scores | +~5ms | **Immediate** |
| 2 | **T1 HippoRAG 2 broad-seed PPR** | G1, G2, G8 (untopiced reach) | Low — add signal nodes as secondary seeds at weight 0.05 in `scope.py` | +~10ms PPR | **Immediate** |
| 3 | **T7 AI-specified edge type mask → R4 PPR** | G2 (REFERENCES/SIMILAR_TO weak edges) | Medium — one Mistral-Small call + `ppr.py` mask support | +~1s (1 LLM call) | **Immediate** |
| 4 | **T6 SubgraphRAG hop-distance augmented scoring** | G2 (cross-component nodes) | Low — add `hop_decay` to `score.py` `score_nodes()` | +~20ms | Phase 2 |
| 5 | **T4 PCST query-aware edge costs (PathMind-T8 idea)** | G2 (chain quality in R7) | Low — modify `bound.py` cost formula | +~5ms | Phase 2 |
| 6 | **T3 PropRAG beam search (R4.5 micro-stage)** | G2 (explicit cross-integration chain discovery) | Medium — new stage with beam search loop | +~150ms | Phase 3 |
| 7 | **T5 GNN-RAG verbalized path extraction** | Synthesis quality (R8 evidence) | Low (no GNN) — pure code path serialization | +~5ms | Phase 3 |
| 8 | T8 PathMind MLP path priority | Subgraph quality | High (requires training) | — | Future / optional |

---

## 3. Recommended Architecture: The "AI Plans → ML Traverses" Engine

Based on the research above, the optimal redesign applies three complementary improvements in this exact layering:

```
[AI PLANNING LAYER — R3.2 integration_plan.py]
  → produces: integration_priority_scores + edge_type_mask

[ML TRAVERSAL LAYER — R2 scope.py → R4 ppr.py]
  Improvement 1 (T2 CatRAG): apply integration_priority scores as 
    query-time edge weight multipliers on the adjacency matrix.
    integration signal nodes get weight × (1 + min(3, rank_score/2.5))
  Improvement 2 (T1 HippoRAG 2): add all signal nodes as broad seeds 
    at weight 0.05 alongside the existing entity anchor seeds.
  Improvement 3 (T7 ToG edge mask): AI-specified edge_type_mask 
    enables SIMILAR_TO/TEMPORAL_NEAR dynamically (not hardcoded ON/OFF).
  Result: PPR now reaches untopiced signals + separate components 
    in priority integrations, fixing G1 G2 G3 G8.

[ML SCORING LAYER — R5a score.py]
  Improvement 4 (T6 SubgraphRAG): augment ml_cosine with hop-distance 
    penalty from nearest anchor entity.
  Result: jury admission is both semantically AND structurally grounded.

[ML BOUNDING LAYER — R7 bound.py]
  Improvement 5 (T4/T8 query-aware PCST): replace static edge cost 1/trust 
    with (1/trust) × (1 / (1 + cosine(qvec, entity_emb))) per edge.
  Result: Steiner tree prefers paths through semantically relevant 
    intermediate nodes, not just topologically cheap bridges.

[AI REASONING LAYER — R8/R9/R10]
  Unchanged — ML selects grounded facts, AI cites and reasons over them.
```

This layering achieves the design goal: **AI decides what to look for and where; ML deterministically executes the traversal; AI cites grounded results**. Zero hallucination is preserved because every node/edge in the final subgraph has `evidence_span` + `source_signal_id` provenance baked into the KG from the write path.

---

## 4. Trade-off Summary Table

| Technique | Hallucination risk | Latency add | KG schema change needed | Training required |
|-----------|-------------------|------------|------------------------|-------------------|
| T2 CatRAG integration weights | Zero | +5ms | No | No |
| T1 HippoRAG 2 broad seeds | Zero | +10ms PPR | No | No |
| T7 ToG edge mask | Zero | +1s (1 LLM) | No | No |
| T6 SubgraphRAG hop decay | Zero | +20ms | No | No |
| T4/T8 query-aware PCST | Zero | +5ms | No | No |
| T3 PropRAG beam | Zero | +150ms | No | No |
| T5 GNN-RAG paths | Zero | +5ms | No | No |
| T8 PathMind full | Zero | +50ms | No | Yes (MLP) |

All adaptations are zero-hallucination: they affect **which** nodes are selected, not **what** facts are generated. Provenance from the write path is unchanged.

---

## 5. Citations

1. **HippoRAG 2** — "From RAG to Memory: Non-Parametric Continual Learning for Large Language Models" (arXiv 2502.14802, ICML 2025)  
   https://arxiv.org/abs/2502.14802

2. **CatRAG** — "Breaking the Static Graph: Context-Aware Traversal for Robust Retrieval-Augmented Generation" (arXiv 2602.01965, Feb 2026)  
   https://arxiv.org/abs/2602.01965  
   Code: https://github.com/kwunhang/CatRAG

3. **PropRAG** — "PropRAG: Guiding Retrieval with Beam Search over Proposition Paths" (arXiv 2504.18070, EMNLP 2025)  
   https://arxiv.org/html/2504.18070

4. **G-Retriever / PCST** — "G-Retriever: Retrieval-Augmented Generation for Textual Graph Understanding and Question Answering" (arXiv 2402.07630, 2024)  
   https://arxiv.org/abs/2402.07630

5. **GNN-RAG** — "GNN-RAG: Graph Neural Retrieval for Large Language Model Reasoning" (arXiv 2405.20139, ACL 2025 Findings)  
   https://arxiv.org/abs/2405.20139  
   Code: https://github.com/cmavro/GNN-RAG

6. **SubgraphRAG** — "Simple Is Effective: The Roles of Graphs and Large Language Models in Knowledge-Graph-Based Retrieval-Augmented Generation" (arXiv 2410.20724, Feb 2025)  
   https://arxiv.org/abs/2410.20724  
   Code: https://github.com/Graph-COM/SubgraphRAG

7. **Think-on-Graph (ToG)** — "Think-on-Graph: Deep and Responsible Reasoning of Large Language Model on Knowledge Graph" (arXiv 2307.07697, ICLR 2024)  
   https://arxiv.org/abs/2307.07697

8. **PathMind** — "PathMind: A Retrieve-Prioritize-Reason Framework for Knowledge Graph Reasoning with Large Language Models" (arXiv 2511.14256, AAAI 2026 Oral)  
   https://arxiv.org/abs/2511.14256

9. **Microsoft GraphRAG** — "From Local to Global: A Graph RAG Approach to Query-Focused Summarization" (2024)  
   https://blog.sotaaz.com/post/graphrag-microsoft-en  
   Global Community Summary Retriever: https://graphrag.com/reference/graphrag/global-community-summary-retriever/

10. **RoG** — "Reasoning on Graphs: Faithful and Interpretable Large Language Model Reasoning" (arXiv 2310.01061, ICLR 2024)  
    https://arxiv.org/abs/2310.01061

11. **ReMindRAG** — "ReMindRAG: Low-Cost LLM-Guided Knowledge Graph Traversal for Efficient RAG" (arXiv 2510.13193, NeurIPS 2025)  
    https://arxiv.org/abs/2510.13193

12. **Graph-based RAG survey** — "Graph-based Approaches and Functionalities in Retrieval-Augmented Generation: A Comprehensive Survey" (arXiv 2504.10499, 2025)  
    https://arxiv.org/html/2504.10499v2

---

*All code file:line references in this document are sourced from verified reads of the live codebase. All performance numbers are sourced from the cited papers as fetched above.*
