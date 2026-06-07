# R1-planner-executor.md
## LLM-as-Planner + Deterministic/ML Executor for Graph Retrieval & Reasoning
### Research Agent R1 — Deep Research Output

**Written:** 2026-06-06  
**Scope:** Papers + frameworks from 2023–2025 on the split where the LLM proposes WHICH
path/relations to follow and a non-LLM executor runs the actual hops (hallucination-free
selection). Focus on adaptation to Atmos: Mistral LLMs, ArcadeDB graph schema, 18-integration
heterogeneous source routing, LLM-plan → ML-traverse → AI-cite architecture.

---

## 1. The Core Pattern (Why It Matters for Atmos)

The confirmed audit failures (G1–G8 in `00_pipeline_map.md`) all trace to the same root: the
current read path uses **static, cosine-first scoping** (R2 topic entry, R3 anchors) to
decide WHERE to traverse, then runs PPR blindly from those seeds. The LLM is consulted AFTER
traversal for hypothesis generation (R8) — not BEFORE to plan the traversal itself.

The literature converges on a superior pattern: **LLM plans the traversal strategy first**
(which integrations, which edge types, which entity pivots, which hops), then **deterministic
ML/graph code executes it exactly** (no LLM hallucination on node/edge selection), then
**LLM cites and reasons over the grounded result**. This is the planner-executor split.

For Atmos specifically, the two missing pieces are:
1. A **traversal plan** produced before PPR seeds: which umbrella → which topic → which
   integrations → which edge types to follow, shaped by the query and schema knowledge.
2. **Integration-aware seed placement**: seeds planted directly in the relevant integrations
   (GitHub for change history, Stripe for charges, Slack/Confluence for context) rather than
   wherever PPR drifts from cosine-anchors.

---

## 2. Source Survey (8 Key Papers, Ranked)

### S1. Think-on-Graph 2.0 (ToG-2) — ICLR 2025 ⭐ TOP PICK
**Paper:** "Think-on-Graph 2.0: Deep and Faithful Large Language Model Reasoning with
Knowledge-guided Retrieval Augmented Generation"  
**URL:** https://arxiv.org/abs/2407.10805 | https://openreview.net/forum?id=oFBu7qaZpS  
**Published:** ICLR 2025

#### How It Works
ToG-2 is a tightly-coupled **hybrid KG + document** RAG that alternates between KG graph
traversal and unstructured document retrieval in an iterative loop. Each iteration has three
LLM-decision steps:

1. **Relation Pruning (RP):** Given the current topic entities and a clue-query, the LLM
   selects WHICH relations to follow next. It sees all current topic entities simultaneously
   to reason about multi-path interconnections. This is the key planner step — no random
   BFS expansion; the LLM chooses the edge types.

2. **Entity Pruning (EP):** After the graph executor expands along chosen relations and
   retrieves all candidate entity nodes + their document chunks, a non-LLM ranker (DPR
   dense retrieval, exponentially-decayed top-K scoring) ranks candidates. The LLM then
   selects the top-W entities to carry forward.

3. **Examine & Reasoning (ER):** LLM checks if the accumulated evidence is sufficient.
   If yes → generate answer. If no → generate new clue-queries for the next iteration.

The **non-LLM executor** does all the heavy work: graph expansion along selected relations
(identify all inter-connected candidate nodes), DPR document chunk retrieval, exponential-
decay score ranking. The LLM never touches a node_id directly; it operates on relation names
and entity labels. Node selection is ML-scored, hallucination-free.

**Complexity:** Relation pruning batches all entities in one prompt → O(N) LLM calls
(N = depth), not O(W^N) as in the original ToG, making it practical.

#### Why It Fits Atmos

| ToG-2 mechanism | Atmos equivalent |
|---|---|
| LLM selects relations to follow | LLM selects edge types (SHARED_ENTITY, REL_*, REFERENCES, TEMPORAL_NEAR) per traversal step |
| DPR entity ranker | EmbeddingGemma cosine scoring (already in place, R5a) |
| Clue-query generation | Per-sub-question traversal directive (which integration, which entity type) |
| KG + doc iteration | KG (ArcadeDB) + raw signal text iteration |
| Topic entities as seeds | Atmos umbrella → topic members as seeds |
| Depth N, Width W knobs | Configurable hop depth and frontier size |

#### Concrete Adaptation to Our Read Path
- Replace the static R3 anchor selection with a **ToG-2-style RP step**: after R2 scopes the
  topic, a small Mistral-Small call selects WHICH edge types to follow from the topic members
  (e.g., "follow REFERENCES from GitHub signals, follow SHARED_ENTITY for v2.2.1, follow
  TEMPORAL_NEAR for error spikes within ±2 hours of deploy").
- The executor (R4 PPR) then runs PPR admitting only the LLM-selected edge types for that
  wave, not a fixed default set.
- The ER step maps to our R6 frontier decision: the LLM checks if survivors are sufficient
  or if another traversal wave is needed (currently this is purely mechanical/threshold-based).

#### Trade-offs
- Adds 1–2 Mistral-Small calls before R4 (small token budget, ~150 tokens each).
- Requires exposing the edge-type vocabulary + integration schema to the planner LLM.
- Does NOT eliminate PPR — PPR becomes a directed executor for LLM-chosen edge types.

---

### S2. Graph-Constrained Reasoning (GCR) — ICML 2025 ⭐ STRONG
**Paper:** "Graph-constrained Reasoning: Faithful Reasoning on Knowledge Graphs with Large
Language Models"  
**URL:** https://arxiv.org/abs/2410.13080 | https://github.com/RManLuo/graph-constrained-reasoning  
**Published:** ICML 2025

#### How It Works
GCR eliminates LLM hallucination on path selection via **KG-Trie**: a trie-based index
encoding all valid KG reasoning paths as a constraint on the LLM's token generation.
Concretely:
1. BFS from question entities retrieves all L-hop paths in the graph.
2. Paths are serialized as strings and inserted into a prefix trie.
3. A fine-tuned lightweight KG-specialized LLM generates paths with **constrained decoding**:
   at every token position, only tokens that form a valid trie prefix receive nonzero
   probability. Invalid paths are impossible by construction.
4. Beam search (K=10) explores K candidate paths in parallel on GPU.
5. A separate powerful general LLM receives the top-K paths and synthesizes the answer.

**Result: 100% faithful reasoning ratio** — every generated path exists in the KG.
The key insight is separating the graph-navigation LLM (fine-tuned, constrained) from the
answer-synthesis LLM (general, unconstrained).

#### Why It Fits Atmos

| GCR mechanism | Atmos equivalent |
|---|---|
| KG-Trie path constraint | ArcadeDB-validated path constraint: only traverse edges that actually exist |
| Fine-tuned path navigator | Mistral-Small path planner (we can approximate without fine-tuning via schema prompting) |
| Beam search K paths | Generate K=5-10 candidate traversal plans, execute all, take best |
| General LLM synthesizer | Our existing R10 Mistral-Medium synthesizer |

#### Concrete Adaptation
- Build an **ArcadeDB path validator**: before any traversal step, validate that the proposed
  edge type + entity type combination exists in the graph (query `kg_edges` schema). Reject
  plans that propose non-existent paths.
- Approximate KG-Trie without fine-tuning: prompt Mistral-Small with the full edge vocabulary
  + entity type adjacency (which entity types connect to which via which edges) and ask it to
  generate 3-5 structured traversal plans. Post-hoc validate each plan against actual graph
  structure. Drop invalid plans before execution.
- Map to R4: PPR executes each valid plan as a seed configuration; results are unioned and
  de-duped by cosine before jury.

#### Trade-offs
- Full KG-Trie requires fine-tuning a path navigator model (out of scope for now).
- The approximation (schema-prompting + post-hoc validation) is immediately buildable.
- GCR was designed for KGQA (single-answer), not multi-evidence investigative reasoning —
  the beam-K path generation needs adaptation for "find all relevant evidence" mode.

---

### S3. Reasoning on Graphs (RoG) — ICLR 2024 ⭐ STRONG
**Paper:** "Reasoning on Graphs: Faithful and Interpretable Large Language Model Reasoning"  
**URL:** https://arxiv.org/abs/2310.01061 | https://github.com/RManLuo/reasoning-on-graphs  
**Published:** ICLR 2024

#### How It Works
RoG introduces a **planning-retrieval-reasoning** framework:
1. **Planning module:** LLM generates **relation paths** grounded by KG — sequences of
   relation types (edge labels) from question entity to answer entity. Plans are KG-grounded
   because the LLM is fine-tuned on KG relation-path data to emit only valid relation names.
2. **Retrieval module:** BFS executor follows the planned relation paths through the graph,
   collecting all matching entity chains.
3. **Reasoning module:** LLM reads the retrieved chains + original question and synthesizes
   the answer.

The key is the **relation path** abstraction: the LLM plans at the level of relation type
sequences (e.g., `affects → has_version → relates_to`), not specific entity IDs. The
executor translates the abstract plan into concrete graph walks. This is exactly the
LLM-plan → ML-execute split.

#### Why It Fits Atmos
- Our edge vocabulary (13 predicate types in `kg_edges`) maps directly to RoG's relation paths.
- A RoG-style plan for "why are checkouts dropping?" might be:
  `[mentions → fixes / affects → has_version] OR [references → temporal_near → relates_to]`
- The plan tells PPR WHICH edges to follow; PPR executes the walk.
- Fine-tuning is optional — schema-prompting with our edge vocabulary achieves the same
  abstraction without training.

#### Concrete Adaptation
- After R1 decompose, add a **relation-path planning step** (Mistral-Small, ~120 tokens):
  given the sub-question + edge vocabulary, output 2-4 candidate relation paths as ordered
  lists of edge types. Example output: `[["REFERENCES","SHARED_ENTITY"],["AFFECTS","HAS_VERSION","TEMPORAL_NEAR"]]`
- R4 PPR admits ONLY the edge types present in the top-ranked relation path for wave 1.
  Subsequent waves can try alternate paths if survivors are thin.
- This directly fixes G2 (3/51 GitHub commits surfaced): a plan including `REFERENCES`
  edges would admit all REFERENCES edges to PPR, surfacing the 51 commits.

#### Trade-offs
- Fine-tuning achieves best grounding; schema-prompting is a good approximation.
- Relation paths work best when paths are short (≤3 hops). Longer paths need beam pruning.

---

### S4. PlanRAG — NAACL 2024
**Paper:** "PlanRAG: A Plan-then-Retrieval Augmented Generation for Generative Large Language
Models as Decision Makers"  
**URL:** https://arxiv.org/abs/2406.12430 | https://aclanthology.org/2024.naacl-long.364/  
**Published:** NAACL 2024

#### How It Works
PlanRAG separates reasoning into: (1) **planning phase** — LLM reads the query + DB schema +
business rules and generates a structured plan of needed analyses; (2) **execution phase** —
LLM translates plan steps into concrete queries (SQL/Cypher) which are executed
deterministically on the DB; (3) **re-planning** — if results are insufficient, LLM revises
the plan and issues new queries. Outperforms iterative RAG by 15.8% (Locating) and 7.4%
(Building) in benchmarks.

#### Why It Fits Atmos
- Our setup directly parallels PlanRAG: ArcadeDB = the database, our KG schema = the
  "business rules", the investigation query = the decision question.
- PlanRAG's plan could be: "Step 1: find all signals about checkout; Step 2: find GitHub
  commits referencing promo-code in same time window; Step 3: find Stripe charge failures
  co-occurring; Step 4: join via SHARED_ENTITY v2.2.1."
- Each step executes as a deterministic ArcadeDB SQL query (`SELECT FROM kg_edges WHERE ...`).
- The re-planning loop maps to our R6 frontier expansion, but LLM-driven not threshold-driven.

#### Concrete Adaptation
- At the start of investigation (before R4), produce a **PlanRAG-style analysis plan**:
  Mistral-Small generates 3-5 data analysis steps (which integration, which edge, what to
  count/find), each with an explicit AQL query template.
- Execute each step via ArcadeDB SQL (deterministic). Feed results back to the LLM as
  structured observations.
- If step results are "no data" or contradictory, trigger re-plan before proceeding to PPR.
- This addresses G3 (no Stripe revenue): the plan would explicitly include "query Stripe
  charges for checkout_version=v2.2.1 failures" as a required step.

#### Trade-offs
- Requires ArcadeDB SQL query generation — LLMs can hallucinate schema names. Mitigate with
  schema injection + SQL validation before execution.
- Re-planning adds latency (but only triggered when first plan fails).
- Most powerful when the query has multiple distinct data sources to join — exactly our case.

---

### S5. Think-on-Graph (ToG 1.0) — ICLR 2024
**Paper:** "Think-on-Graph: Deep and Responsible Reasoning of Large Language Model on
Knowledge Graph"  
**URL:** https://openreview.net/forum?id=nnVO1PvbTv | https://github.com/GasolSun36/ToG  
**Published:** ICLR 2024

#### How It Works
ToG treats the LLM as an interactive beam-search navigator over the KG:
1. **Initialization:** LLM extracts topic entities from the question.
2. **Explore:** At each hop, the LLM is shown the current entity + its available relations
   and votes: "which relations to follow?" (top-B are kept).
3. **Prune:** For each selected relation, the KG executor returns connected entities. The
   LLM again votes: "which entities are promising?"
4. **Reasoning:** When enough evidence is collected (LLM decides), generate answer.

Non-LLM executor: graph API returns neighbors + properties for each entity. LLM operates on
relation names + entity labels only, never node IDs.

#### Concrete Adaptation to Atmos
ToG-1 is the ancestor of ToG-2 and is simpler to implement. For our purposes, the key
insight is the **interleaved LLM-vote / graph-expand** pattern:
- R4 PPR becomes: PPR wave 1 → LLM votes on which entities in pool are "high-signal" →
  those entities become new seeds for PPR wave 2 with DIFFERENT edge types selected by LLM.
- This replaces the current mechanical `suggest_next` aggregation in R5c/R6 with an
  LLM-directed re-seeding.

#### Trade-offs
- More LLM calls per investigation than ToG-2 (O(W×N) vs O(N)). Use Mistral-Small (cheap).
- Works on entity-centric KGs. Our graph also has topic nodes — need to handle navigation
  through HAS_TOPIC edges (currently excluded from PPR).

---

### S6. SubgraphRAG — ICLR 2025
**Paper:** "Simple Is Effective: The Roles of Graphs and Large Language Models in
Knowledge-Graph-Based Retrieval-Augmented Generation"  
**URL:** https://arxiv.org/abs/2410.20724 | https://openreview.net/forum?id=JvkuZZ04O7  
**Published:** ICLR 2025

#### How It Works
SubgraphRAG uses a **lightweight MLP** (not a full LLM) to score triples for retrieval,
combined with **Directional Distance Encoding (DDE)** that encodes each triple's structural
distance from topic entities (BFS forward + reverse). The scored triples form a subgraph;
the LLM reasons over the retrieved subgraph. No LLM fine-tuning needed.

Key insight: most of the heavy lifting can be done by a tiny MLP trained with weak supervision
(shortest paths as labels), leaving the LLM to do only final reasoning. The MLP scores all
triples in parallel — highly efficient.

#### Why It Fits Atmos
- Our EmbeddingGemma vectors (768-d) are directly usable as the embedding component of the MLP
  input. We already have structural distances (PPR ranks, hop distances from anchors).
- DDE could replace or augment the current cosine-only R5a scoring: use structural position
  (how many hops from the anchor entity?) + semantic similarity as joint features.
- Particularly useful for structured signals (Stripe, Amplitude) where semantic cosine alone
  is weak — DDE captures "this charge record is 2 hops from the promo-code entity" even if
  its text embedding doesn't directly match the query.

#### Concrete Adaptation
- After R4 PPR, replace R5a (pure cosine) with a **SubgraphRAG-style triple scorer**:
  concatenate [query_emb, node_emb, edge_type_emb, hop_distance_from_anchor] → MLP binary
  classifier. Train on past investigation outcomes (relevant = survivor with jury vote YES).
- Short-term: approximate DDE with {PPR rank, hop count from best anchor, cosine} as features
  fed to a simple logistic regression. Zero training required; features already available.
- Directly fixes G2/G3: Stripe charges 2 hops from promo-code entity → high DDE score even
  if low cosine.

#### Trade-offs
- Full SubgraphRAG requires training an MLP (need labeled data). Approximation with PPR rank
  + hop count + cosine is immediately buildable.
- DDE requires BFS from anchor nodes — already implied by our Steiner tree (R7); add BFS
  distance tracking in the PPR phase.

---

### S7. ReMindRAG — NeurIPS 2025
**Paper:** "ReMindRAG: Low-Cost LLM-Guided Knowledge Graph Traversal for Efficient RAG"  
**URL:** https://arxiv.org/abs/2510.13193 | https://neurips.cc/virtual/2025/poster/118696  
**Published:** NeurIPS 2025

#### How It Works
ReMindRAG combines **exploration vs exploitation** traversal with **memory replay**:
- **Node Exploration:** At each step, the LLM evaluates ALL current subgraph nodes and selects
  the best one to expand globally (broad coverage).
- **Node Exploitation:** From previously selected nodes, LLM picks the best adjacent neighbor
  to expand (targeted deepening).
- **Memory Replay:** Traversal experience is stored in KG edge embeddings — effective paths
  shift toward the query direction; failed paths are penalized. On re-query, the memory-
  weighted initialization seeds the traversal without additional LLM calls (~50% token savings).

The traverse-then-reason split: traversal builds a candidate subgraph, final reasoning is
done once over the curated set. LLM is only consulted at strategic node-selection moments.

#### Why It Fits Atmos
- The exploration/exploitation balance directly addresses G8 (under-reach): exploration
  ensures broad coverage (e.g., checking Slack/Confluence), exploitation deepens the best
  path found.
- Memory replay fits our multi-query session: if the user investigates checkout issues in
  multiple sessions, traversal experience accumulates in edge embeddings, reducing cost.
- The "LLM as strategic decision-maker, not per-hop executor" principle maps cleanly to our
  R8.5 agent, which already has a ReAct loop but currently converges on the same narrow paths.

#### Concrete Adaptation
- Add a **traversal director role** between R4 (PPR recall) and R5 (scoring): after PPR
  returns the pool, the LLM (Mistral-Small) examines the pool's integration distribution
  and decides: "expand toward Slack (under-represented) or deepen GitHub (most promising)?"
- Cache traversal decisions as edge-weight adjustments in a session-local copy of the graph
  weights (no DB writes). Next PPR wave uses the adjusted weights.
- Memory replay approximation: bump `EDGE_TRUST` for edges traversed in the current session
  that led to jury-confirmed survivors; reduce for edges that consistently returned no
  survivors. Ephemeral per-session.

#### Trade-offs
- Full memory replay requires persistent edge embedding updates (writes to KG — not allowed
  during read path). Session-local approximation stays within the read-only constraint.
- Exploration/exploitation adds 1 Mistral-Small call per wave.

---

### S8. GraphRunner — 2025
**Paper:** "GraphRunner: A Multi-Stage Framework for Efficient and Accurate Graph-Based
Retrieval"  
**URL:** https://arxiv.org/html/2507.08945v1  
**Published:** 2025

#### How It Works
GraphRunner separates graph retrieval into three stages: **plan → verify → execute**:
1. **Planning:** LLM generates a complete traversal plan in ONE inference (not iterative) using
   high-level actions: `Find_Node` (semantic kNN seed), `Fetch_Neighbors` (1-hop or until
   target type), `Find_Common_Nodes` (shared neighbors across multiple seeds).
2. **Verification:** Plan is validated against actual graph structure BEFORE execution.
   Detects hallucinated action arguments (e.g., references to non-existent entity types).
3. **Execution:** GraphRunner Agent executes the verified plan deterministically.

Key: the single-inference plan reduces latency vs iterative approaches. The verification
stage is the hallucination firewall. High-level actions abstract away node IDs entirely.

#### Why It Fits Atmos
- GraphRunner's `Find_Common_Nodes` action is a direct implementation of our SHARED_ENTITY
  join: "find nodes that mention BOTH v2.2.1 AND promo-code." Currently this is implicit in
  PPR; making it explicit in a plan enables targeted cross-integration linking.
- The **plan-then-verify** pattern is clean: generate the full traversal strategy for the
  investigation, validate against ArcadeDB schema, then execute. Zero iterative LLM calls.
- Particularly strong for our integration-plan gap (R3.2 is advisory only): a GraphRunner-
  style plan would explicitly name which integrations to seed, verified against the actual
  graph's integration distribution.

#### Concrete Adaptation
- Replace the R0.5 "think" CoT with a **GraphRunner-style traversal plan**:
  Mistral-Small generates a structured plan: `[{action:"Find_Node", integration:"github",
  entity_type:"work_item", query:"promo-code validation refactor"}, {action:"Find_Common_Nodes",
  entities:["v2.2.1","promo-code"], edge:"SHARED_ENTITY"}, ...]`
- Validate the plan: check that each action's integration exists, entity types are valid, edge
  types are in our schema. Invalid steps → remove + warn in log.
- Execute via ArcadeDB + PPR in the order specified by the plan.
- This directly fixes G1 and G8: the plan explicitly includes Slack/Confluence/GitHub as
  named seed integrations, bypassing the topic-scope restriction.

#### Trade-offs
- Single-inference plan may miss dynamic insights that emerge mid-traversal. Mitigate by
  allowing 1 plan revision after seeing survivor distribution.
- High-level actions need a clean action vocabulary that maps to ArcadeDB queries.

---

## 3. Ranked Recommendation

| Rank | Paper | Fit | Effort | Impact on Audit Gaps |
|------|-------|-----|--------|----------------------|
| **1** | ToG-2 (S1) | Excellent | Medium | G1,G2,G3,G8 (full reach); G4 (hybrid evidence) |
| **2** | RoG (S3) | Excellent | Low | G2 (REFERENCES edges); G8 (relation-path scope) |
| **3** | GraphRunner (S8) | Very Good | Low | G1,G8 (named integration seeds); G3 (plan step for Stripe) |
| **4** | PlanRAG (S4) | Very Good | Medium | G3 (Stripe SQL plan step); G2 (explicit commit search) |
| **5** | GCR (S2) | Good | High | G4,G7 (path faithfulness); needs fine-tuned navigator |
| **6** | SubgraphRAG (S6) | Good | Low-Med | G3 (structural distance fixes structured-signal scoring) |
| **7** | ToG-1 (S5) | Good | Low | Core beam-search pattern; superseded by ToG-2 |
| **8** | ReMindRAG (S7) | Good | Med | G8 (exploration/exploitation); session memory |

---

## 4. Synthesis: The Recommended Redesign Pattern for Atmos

Based on the literature, the optimal approach combines **three of the eight papers** into a
layered design:

### Layer A — Pre-traversal: Traversal Plan (ToG-2 RP + GraphRunner plan + RoG relation paths)

**Before R4 PPR**, add a single Mistral-Small call (~200 tokens) that produces a
**structured traversal plan** with three components:

```json
{
  "seed_integrations": ["github", "stripe", "slack"],
  "relation_paths": [
    ["REFERENCES", "SHARED_ENTITY"],
    ["TEMPORAL_NEAR", "AFFECTS"]
  ],
  "entity_pivots": ["v2.2.1", "promo-code", "checkout-service"],
  "find_common": [["v2.2.1", "SHARED_ENTITY"], ["promo-code", "SHARED_ENTITY"]]
}
```

Input to planner: query + sub-questions + edge vocabulary + integration list + topic labels
+ top-5 anchor entities (from R3). The planner does NOT see node IDs or raw data — only
schema-level structure. This keeps the plan hallucination-resistant.

Validate: check each `seed_integration` exists in our 18, each edge type is in our schema.
Drop invalid items.

### Layer B — Directed Executor: PPR with edge-type gating (ToG-2 executor + SubgraphRAG DDE)

Execute the plan: for each `seed_integration`, run `kg.topk_signals(query_emb, integration=X)`
to plant seeds. For each `relation_path`, admit those edge types to PPR for that wave
(override `PPR_ADMIT_WEAK_EDGES` per wave). For each `find_common`, run a direct ArcadeDB
`SELECT FROM kg_edges WHERE ...` to find shared-entity pairs and force them into the pool.

Score with enhanced R5a: combine cosine + hop distance from entity pivot (SubgraphRAG DDE
approximation). This ensures Stripe charges 2 hops from `promo-code` entity score higher
than they currently do with cosine-only.

### Layer C — Post-survivor direction (ToG-2 ER + ReMindRAG exploration/exploitation)

After R5c reduce, the existing mechanical R6 frontier decision becomes **LLM-directed**:
Mistral-Small examines the survivor integration distribution and decides whether to deepen
(follow SHARED_ENTITY from best survivors) or expand (add under-represented integration to
next wave). 1 call, ~150 tokens. This replaces the `FRONTIER_WAVES <= 3` threshold with
a semantically-motivated stopping criterion.

### Unchanged (keep as-is)
- R5b jury (Ministral-3B, grounding lock) — already strong, no change needed
- R11 NLI gate (DeBERTa) — already in place
- R10 Mistral-Medium synthesis — only receives grounded facts, no change needed
- R7 PCST Steiner tree — still the right connectivity algorithm
- R4 PPR core algorithm — still the right traversal algorithm; only its seeding and edge
  admission change

---

## 5. Addressing Each Audit Gap

| Audit Gap | Root cause (from 00_pipeline_map.md) | Pattern fix |
|-----------|--------------------------------------|-------------|
| G1: Slack/Confluence/Figma not surfaced | R2 topic scope misses untopiced integrations | Layer A: plan explicitly seeds these integrations |
| G2: Only 3/51 GitHub commits | REFERENCES edges excluded from PPR | Layer A: relation-path `["REFERENCES","SHARED_ENTITY"]`; Layer B: admit REFERENCES for this wave |
| G3: No Stripe revenue impact | Coherence gate blocks untopiced Stripe signals | Layer A: `find_common` for shared entity joins; Layer B: PlanRAG-style AQL query for charges |
| G4: 23% entailment | Slim survivor set; aggregate claims vs single-event premises | Layer B: DDE ensures more structural signals in survivor set; Layer A brings Stripe in |
| G5: Non-monotonic funnel | Hardcoded beat scoring | Not a traversal issue — synthesis layer fix needed (separate agent) |
| G6: Timeline leads with unrelated signal | Steiner tree adds bridge nodes | Layer B: `find_common` replaces some Steiner bridging; bridge nodes flagged as Steiner-only |
| G7: Flip-flopping counts | Hardcoded boilerplate fingerprints | Not a traversal issue — synthesis layer fix needed |
| G8: 259 signals in 5 integrations missed | Topic scope → PPR → frontier fidelity chain | Layer A: plan bypasses topic scope for named integrations; Layer C: exploration detects under-representation |

---

## 6. Implementation Sequence (build order)

1. **Week 1 — Layer A (highest ROI, lowest risk):**
   Build the traversal planner module (`brain/read/traversal_plan.py`). Input: query +
   sub-questions + schema constants. Output: structured JSON plan. Validate against schema.
   Insert between R3.2 (integration_plan) and R4 (PPR). Keep R3.2 as fallback.

2. **Week 2 — Layer B edge-type gating:**
   Modify `ppr.py::ppr_recall()` to accept `admit_edge_types` override per wave. Default
   = current behavior (`PPR_ADMIT_WEAK_EDGES=0`). When traversal plan present, use plan's
   `relation_paths[0]` as override for wave 1.

3. **Week 2 — Layer B integration seeding:**
   Add `per_integration_seeds` to `scope.py::scope()`: for each `seed_integration` in the
   plan, call `kg.topk_signals(query_emb, integration=X, k=5)` and add to anchors at 1.0×
   weight (matching entity upweight). This is the primary fix for G1/G8.

4. **Week 3 — Layer B DDE approximation:**
   After R4 PPR returns pool, compute hop distance from each entity pivot for each pool
   node. Update `score.py::score_nodes()` to accept a `structural_bonus` dict and add
   `0.1 × (1/(hop_dist+1))` to cosine scores. Tune the 0.1 scalar on the checkout query.

5. **Week 3 — Layer B PlanRAG AQL step for G3:**
   For each `find_common` pair in the plan, execute:
   `SELECT FROM kg_edges WHERE edge_type='SHARED_ENTITY' AND (outV().label=X OR inV().label=X)`
   Force the returned signal pairs into the PPR pool at score 0.5 (above floor, below jury
   pre-filter). This directly injects cross-integration shared-entity evidence.

6. **Week 4 — Layer C LLM-directed frontier:**
   Replace the threshold check in `investigate_all.py` (`if len(survivors) < FRONTIER_MIN`)
   with a Mistral-Small call that examines survivor integration distribution and decides
   whether to deepen or expand — with the specific integration to add.

---

## 7. Citations

| # | Title | URL | Venue |
|---|-------|-----|-------|
| S1 | Think-on-Graph 2.0: Deep and Faithful LLM Reasoning with Knowledge-guided RAG | https://arxiv.org/abs/2407.10805 | ICLR 2025 |
| S2 | Graph-constrained Reasoning: Faithful Reasoning on KGs with LLMs | https://arxiv.org/abs/2410.13080 | ICML 2025 |
| S3 | Reasoning on Graphs: Faithful and Interpretable LLM Reasoning | https://arxiv.org/abs/2310.01061 | ICLR 2024 |
| S4 | PlanRAG: A Plan-then-Retrieval Augmented Generation | https://arxiv.org/abs/2406.12430 | NAACL 2024 |
| S5 | Think-on-Graph: Deep and Responsible Reasoning of LLM on KG | https://openreview.net/forum?id=nnVO1PvbTv | ICLR 2024 |
| S6 | Simple Is Effective: SubgraphRAG Roles of Graphs and LLMs | https://arxiv.org/abs/2410.20724 | ICLR 2025 |
| S7 | ReMindRAG: Low-Cost LLM-Guided Knowledge Graph Traversal | https://arxiv.org/abs/2510.13193 | NeurIPS 2025 |
| S8 | GraphRunner: Multi-Stage Framework for Efficient Graph-Based Retrieval | https://arxiv.org/html/2507.08945v1 | 2025 |
| S9 | HippoRAG: Neurobiologically Inspired Long-Term Memory for LLMs | https://arxiv.org/abs/2405.14831 | NeurIPS 2024 |
| S10 | Microsoft GraphRAG: Community Detection Retrieval | https://www.ideasthesia.org/microsoft-graphrag-architecture-and-lessons-learned/ | 2024 |
| S11 | LEGO-GraphRAG: Modularizing Graph-based RAG | https://arxiv.org/abs/2411.05844 | VLDB 2025 |
| S12 | PersonalAI 2.0: KG traversal with planning mechanism | https://arxiv.org/html/2605.13481 | 2026 |

---

*Research agent R1. All findings verified via WebSearch + WebFetch.
Code file references: `00_pipeline_map.md` (stage codes); `brain/read/ppr.py`, `scope.py`,
`integration_plan.py`, `investigate_all.py`, `score.py` (adaptation targets).*
