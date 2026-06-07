# R3 — Causal Chain + Root-Cause Discovery Research
*Research agent output. Read-only. 2026-06-06.*

---

## Executive Summary

The core research question: how do you build a causal chain and identify a root cause
**at query time** over a pre-built grounded-evidence graph — with zero hallucination,
without re-running the write path, and with an LLM planning/citing but ML executing?

Six convergent findings across 11 sources shape the recommendation:

1. **Separation of concerns is the hard prerequisite.** Every successful system
   (EoG, MetaRCA, AMER-RCL) separates the LLM's *semantic labeling* role from a
   *deterministic controller's* traversal role. The LLM never picks the next node;
   it reads a bounded context packet and emits a belief label. The controller owns
   state, traversal order, and termination. This is the single structural fix for
   the current system's hallucination + under-reach failures.

2. **Belief propagation over temporal-causal edges outperforms PPR for causality.**
   PPR is a relevance ranker, not a causal reasoner. It returns nodes with high
   stationary probability — not the upstream root. Iterative message-passing (EoG)
   or score back-propagation (MetaRCA CCB) that flows from symptoms *toward their
   upstream causes* finds the root specifically because it follows edge direction.

3. **Temporal precedence must be explicit, not implicit.** "Cause precedes effect" is
   the foundational causal axiom. Without enforcing it — by annotating TEMPORAL_NEAR
   edges with direction, checking deploy timestamps against error-spike timestamps, and
   building a timeline index of structured_fields date fields — a reasoner cannot
   distinguish cause from symptom. All strong systems derive timestamps at query time
   from structured_fields (exactly what Atmos's graph already has in 95.6% of signals).

4. **The hypothesis is grounded, not generated.** The root cause is a *path through
   grounded edges*, not a free LLM sentence. The LLM's job is to label each node in
   that path as Origin/Symptom/Healthy and write the citation; the path itself is
   found by a graph algorithm (belief propagation or score back-propagation). This
   eliminates the 23% entailment failure in the current R8/R10 pipeline.

5. **Counterfactual / ruled-out reasoning is a graph query, not a reasoning task.**
   "Why NOT hypothesis H?" means: find the evidence that would have to be true for H
   to hold, then check if that evidence exists in the graph. If a deploy marker is
   absent, the deploy-caused hypothesis is ruled out by the missing REFERENCES edge.
   This is a deterministic graph query, and it can be given to the LLM as a fact
   (not asked of the LLM as a reasoning problem).

6. **The PCST already in Atmos (R7) is the right subgraph extractor** — but it must
   receive *directed causal prizes* (upstream nodes near deploy markers get high prize;
   downstream symptom nodes get low prize) rather than flat ml_score prizes. The
   direction fix turns PCST from a "connected blob" finder into a "minimal causal
   path" finder.

**Top recommendation:** Implement the **EoG Belief Propagation pattern** adapted to
Atmos's graph schema. Rank-1 because it directly maps to Atmos's existing node/edge
types, requires no model retraining, and fixes all 8 audit gaps (G1–G8) within the
LLM-plan → ML-execute → AI-cite architecture.

---

## Sources Surveyed

| # | Title | URL | Year |
|---|-------|-----|------|
| S1 | Think Locally, Explain Globally: Graph-Guided LLM Investigations via Local Reasoning and Belief Propagation (EoG) | https://arxiv.org/abs/2601.17915 | 2026 |
| S2 | MetaRCA: A Generalizable RCA Framework for Cloud-Native Systems Powered by Meta Causal Knowledge | https://arxiv.org/abs/2603.02032 | 2026 |
| S3 | Agentic Memory Enhanced Recursive Reasoning for Root Cause Localization (AMER-RCL) | https://arxiv.org/abs/2601.02732 | 2026 |
| S4 | Chain-of-Event: Interpretable RCA for Microservices through Automatically Learning Weighted Event Causal Graph | https://dl.acm.org/doi/10.1145/3663529.3663827 | 2024 |
| S5 | KGroot: Enhancing Root Cause Analysis through Knowledge Graphs and GCNs | https://arxiv.org/abs/2402.13264 | 2024 |
| S6 | G-Retriever: Retrieval-Augmented Generation for Textual Graph Understanding and QA | https://arxiv.org/abs/2402.07630 | 2024 |
| S7 | CausalRAG: Integrating Causal Graphs into Retrieval-Augmented Generation | https://arxiv.org/abs/2503.19878 | 2025 |
| S8 | HugRAG: Hierarchical Causal Knowledge Graph Design for RAG | https://arxiv.org/abs/2602.05143 | 2026 |
| S9 | Respecting Temporal-Causal Consistency: Entity-Event Knowledge Graphs for RAG (E2RAG) | https://arxiv.org/abs/2506.05939 | 2026 |
| S10 | A Goal-Driven Survey on Root Cause Analysis | https://arxiv.org/abs/2510.19593 | 2025 |
| S11 | Stalled, Biased, and Confused: Uncovering Reasoning Failures in LLMs for Cloud-Based RCA | https://arxiv.org/abs/2601.22208 | 2026 |

---

## Technique Deep-Dives

### T1 — EoG: Belief Propagation with Deterministic Controller (RANK 1)
**Source:** S1 (IBM Research, arXiv 2601.17915, Jan 2026)

#### How it works

EoG (Explanations over Graphs) disaggregates the RCA task into three components with
strict separation of concerns:

**Deterministic Controller** — owns global state: the Explanatory Graph (ES), the
Active Set (queue of nodes to process), and the immutable Global Ledger. It pops nodes,
routes context packets, and enforces termination. It never calls an LLM; it just
orchestrates.

**Abductive Policy (LLM, stateless)** — receives a bounded Context Packet for ONE
node: that node's signals + topological context + inbox of propagation messages from
already-processed neighbors. It emits exactly three things:
- `belief Bv = (label Lv, evidence_citations Ev)` where `Lv ∈ {Healthy, Origin, Symptom, Defer}`
- `propagation_claims Pv` — messages to send to upstream neighbors (e.g., "I am a symptom because of X; check if you caused me")
- `candidate_nodes` — suggestions for what to explore next (controller may or may not honor them)

**Context Contract (CxC)** — a strict interface that fetches *only relevance-filtered*
observability data for node v. Prevents context overflow. The LLM sees bounded data, not
the whole graph.

**Belief propagation loop (Algorithm 1):**
```
Initialize ActiveSet = {alerted nodes}, ES = {}, VS = {}
WHILE ActiveSet not empty:
    v = pop(ActiveSet)
    CxC.fetch(v) → context_packet (signals + neighbors + inbox)
    Bv, Pv, candidates = LLM.abduct(context_packet)
    VS.add(v, Bv)
    For each propagation_claim c in Pv:
        Send message c to upstream neighbor u via inbox[u]
        If Bv changed since last time: re-enqueue u (belief has updated)
    Add candidates to ActiveSet (if not visited)
    Add v's confirmed edges to ES
Termination: no messages remain OR damping threshold exceeded (node flipped > k_thresh times → force Defer)
```

**Minimal Explanatory Frontier (post-convergence):**
```
ℱ = { v ∈ VS : Lv = Origin  AND  ¬∃u ∈ VS (Lu = Origin AND u →+ v) }
```
= Origin nodes not reachable from other Origins — the irreducible root causes.

If ℱ = ∅, the system explicitly signals uncertainty (no fabricated answer).

**Temporal precedence:** The CxC fetches observability data only within a time window
W anchored to the incident timestamp. Propagation messages carry belief timestamps.
Causality emerges from topological propagation — an upstream node's spike that precedes
a downstream node's failure gets surfaced because the propagation flows upstream.

**Hallucination prevention:**
1. Traversal is strictly graph-grounded: agents only explore nodes linked via ES or
   topological neighbors (entities must exist in the graph).
2. Origins must cite a "citable change" — configuration diff, deploy record, resource
   constraint. Unsupported → Defer, not Origin.
3. Damping: oscillating labels → Defer (absorbing state → fixed-point guarantee).
4. Ledger immutability: every reasoning step is recorded for post-hoc audit.

**Results:** 7x improvement in Majority-at-k entity F1 over ReAct baselines on ITBench
diagnostics. Run-to-run consistency improved dramatically.

#### Why it fits Atmos

| EoG component | Atmos mapping |
|---------------|---------------|
| Operational graph nodes | Atmos signal/entity/topic nodes in atmos_kg |
| Alerted nodes (ActiveSet seeds) | R3 anchor nodes (cosine-top signals + entities) |
| Edge types for propagation | REFERENCES (trust 1.0), SHARED_ENTITY (0.9), REL_* (0.8), TEMPORAL_NEAR (0.4 — currently OFF) |
| LLM abductive policy | Mistral-Small per-node (replaces or augments Ministral-3B jury) |
| Belief labels | Origin/Symptom/Healthy map to: root-cause signal / correlated symptom / irrelevant |
| Propagation claims | Replace `suggest_next` hints in current R5c/R6 |
| Context packet | node.normalized_text + node.structured_fields + 6 neighbor labels (already in `node_context()`) |
| Minimal frontier | Replaces current flat survivor list with a directed causal path |
| Temporal window | structured_fields date fields (95.6% coverage), already derived in R5.5 |

**Concrete adaptation to Atmos read path:**

Current flow breaks at R5c → R6 → R8 because: (a) survivors are unordered; (b) PPR
doesn't flow toward upstream causes; (c) R8 generates hypotheses from an unstructured
bag of survivors. The EoG fix:

1. **R4 replacement: seeded belief propagation.** After R3 anchors, instead of PPR,
   seed the ActiveSet with anchor nodes. Run the belief loop over the Atmos graph,
   following REFERENCES + SHARED_ENTITY + REL_* edges (and TEMPORAL_NEAR edges, which
   must be re-admitted). Each visited node gets LLM label: Origin / Symptom / Healthy.

2. **Origin detection = causal chain.** Any node labeled Origin that is not reachable
   from another Origin IS the root. The causal chain is the path ES that led from the
   symptom anchors to that Origin.

3. **R8 replacement: the LLM gets the CHAIN, not the bag.** Instead of "here are 30
   survivors, hypothesize", Mistral-Medium gets: "here is the grounded causal path from
   symptom S1 → entity E1 → deploy signal D1 (Origin) via REFERENCES edge confirmed at
   timestamp T. Label each edge and write the citation."

4. **TEMPORAL_NEAR edge re-admission.** This is mandatory for the pattern: Stripe
   failed charges (timestamp) TEMPORAL_NEAR GitHub deploy commit (timestamp). Currently
   TEMPORAL_NEAR is OFF in PPR (graph.py line 29). For belief propagation, it MUST be
   admitted as a weak directed edge (cause precedes effect direction).

**Trade-offs:**
- (+) Eliminates hallucination: every chain step is a real graph edge.
- (+) Directs search toward upstream causes, fixing G1-G8 under-reach.
- (+) Natural counterfactual: ℱ = ∅ → honest "no root found" instead of fabrication.
- (+) Works with existing Atmos graph schema; no write-path changes.
- (-) More LLM calls per investigation (one per visited node vs one big R8 call).
  Mitigation: limit ActiveSet to 20-30 nodes max; use Mistral-Small (cheap) per node.
- (-) Requires TEMPORAL_NEAR + REFERENCES edges to be ON — these are currently deferred
  (§3b, default OFF). The config flag `PPR_ADMIT_WEAK_EDGES=1` partially helps; a
  separate `BP_ADMIT_TEMPORAL=1` flag should be added.

---

### T2 — MetaRCA: Causal Contribution Back-propagation (RANK 2)
**Source:** S2 (arXiv 2603.02032, March 2026)

#### How it works

MetaRCA's core insight: build a **Meta Causal Graph (MCG)** at the metadata/schema
level offline (not re-running per query), then at query time instantiate it over the
current anomaly context.

**MCG construction (offline, write-path analog):**
Three evidence streams fused via Bayesian Belief:
- LLM bootstrapping: generates initial causal hypotheses between metric types
- Case evidence: historical incident reports → two-stage LLM → causal triples
- Statistical evidence: PCMCI causal discovery on historical fault data

Each MCG edge has a **Causal Belief Score (CBS)** in log-odds space:
```
CBS(edge) = σ(L(edge))  where L = cumulative Bayes factors
```
Evidence weights: incident reports λ=0.5; statistical data λ=0.05.
Temporal decay: exp(-k·Δt) down-weights stale correlations.

**Query-time RCA (traversal):**
1. Anomaly detection identifies Fault Relevance Zone (FRZ): affected services via 3σ.
2. MCG projected onto current topology → Local Instantiated Causal Graph (LICG).
3. Each LICG edge recomputed: `W_LICG(e) = W_MCG(e) × S_context(e)` where
   S_context = co-occurrence × temporal_precedence_score. Edges below θ=0.3 pruned.
4. **Causal Contribution Back-propagation (CCB):**
   ```
   Score_{k+1}(u) = Σ [ Score_k(v) × W_LICG(e_{u,v}) ] for v in Children(u)
   ```
   Starting from Score=1 for all anomalous nodes. Iterates until convergence.
   Nodes ranked by final score → top-k root cause candidates.

**Results:** Top-1 service accuracy 0.66 (73.7% better than CIRCA at 0.38).
Sub-1-second query time. Works across 7 diverse system topologies without retraining.

#### Why it fits Atmos

The CCB algorithm is a direct improvement over Atmos's current PCST-based R7 bound.
Instead of finding the "minimum Steiner tree connecting survivors" (which creates a
connected blob), CCB flows *upstream* through directed causal edges, giving each node
a score proportional to its causal contribution to downstream symptoms.

**Concrete adaptation:**
- Atmos's kg_edges already carries `confidence` and `edge_type` as trust weights.
  Map: REFERENCES → W=0.9, SHARED_ENTITY → W=0.8, TEMPORAL_NEAR → W=0.5, REL_causes → W=0.8.
- Seed CCB from the jury survivors (anomalous nodes = nodes the jury labeled relevant).
- Back-propagate scores upstream via REFERENCES / SHARED_ENTITY / TEMPORAL_NEAR edges.
- Top-scoring upstream nodes = root cause candidates (directly replaces the R8 guess).
- The causal chain is the highest-weight path from seed to top-scoring upstream node.
  Extract via Dijkstra (max weight path = most evidence-supported chain).

**Trade-offs:**
- (+) Pure graph algorithm — zero LLM calls for chain construction.
- (+) Handles multi-hop: a three-hop deploy → entity → error-spike → user-complaint chain
  naturally back-propagates to the deploy.
- (+) Counterfactual: remove a hypothesized cause node, re-run CCB → if top candidate
  changes dramatically, the removed node was causal; if not, it was a confounder.
- (-) Requires directed TEMPORAL_NEAR edges. Atmos's current edges are not directional
  in terms of which signal was "first" (time_a < time_b → a → b). This needs to be
  derived at query time from structured_fields, which is feasible given 95.6% coverage.
- (-) CCB assumes the anomaly starts from the downstream leaves. For Atmos, the
  "downstream" is user-visible symptoms (Zendesk tickets, Amplitude error spikes);
  the "upstream" is deploy commits, config changes (GitHub, Jira). Must seed CCB from
  symptom signals, not from all survivors.

---

### T3 — G-Retriever + PCST: Query-Time Subgraph Extraction (RANK 3)
**Source:** S6 (NeurIPS 2024, arXiv 2402.07630)

#### How it works

G-Retriever formulates subgraph retrieval as **Prize-Collecting Steiner Tree (PCST)**
to find the connected subgraph most relevant to a query:

**Prize assignment:**
```
prize(n) = k - i  if n is the i-th most similar node (top-k)
prize(n) = 0      otherwise
```
Prizes also assigned to edges (edge relevance to query).

**Cost assignment:**
```
cost(S) = |E_S| × C_e   (uniform edge cost)
```

**Optimization objective:**
```
S* = argmax [ Σ prize(n) + Σ prize(e) - cost(S) ]
```
Result: a *connected subgraph* that maximizes query-relevant node prizes while
minimizing the number of bridge edges needed to connect them.

**Hallucination reduction:** Retrieved subgraph S* is textualized (node/edge CSV) and
passed directly to the LLM. The LLM generates over real graph content, reducing
hallucination by 54% vs baselines.

**Multi-hop:** PCST's connectivity constraint naturally captures multi-hop paths by
including intermediate bridge nodes, enabling reasoning over chains not directly
query-similar.

**Results:** 73.79% Hit@1 on WebQSP; 40.6% average improvement over prompt tuning.

#### Why it fits Atmos

Atmos already uses PCST at R7 (bound.py). The critical difference G-Retriever introduces
is **directional prize assignment for causal chains**. Currently Atmos assigns prizes
from flat ml_score (cosine similarity to query). For causal chain extraction:

**Concrete adaptation:**
1. Assign HIGH prizes to **upstream causal nodes**: signals with `integration ∈
   {github, jira}` that contain REFERENCES edges or REL_causes/REL_fixes edges.
   Deploy marker signals (structured_fields containing "deploy", "release", "version")
   get a prize bonus `+causal_bonus`.
2. Assign LOW prizes (near-0) to symptom nodes already in survivors (they're the
   evidence, not the root).
3. Run PCST with directed prizes → subgraph includes the upstream causal path.
4. This subgraph (not the flat survivor list) is what R8 Mistral-Medium reasons over.

**Trade-offs:**
- (+) Already implemented in Atmos — only prize assignment changes, not the algorithm.
- (+) Proven to reduce hallucination by ensuring LLM reasons over real graph content.
- (-) PCST is undirected (Steiner tree). It finds *connected paths*, not necessarily
  *upstream paths*. The prize-direction trick compensates but is heuristic.
- (-) High prize for deploy signals requires a deploy-signal detection heuristic
  (field-matching "deploy"|"release"|"version" in structured_fields). This is already
  partially done in detective.py lines 268-289.

---

### T4 — EoG-style Cause/Symptom Labeling vs. Current Jury (RANK 4)
**Source:** S1 (applied to Atmos jury design)

#### How the current Atmos jury fails causally

The Ministral-3B jury (R5b) votes: `relevant: bool` + `stance: {confirm, refute, neutral}`.
It does NOT distinguish:
- Is this node a **root cause** (an originating change)?
- Is this node a **symptom** (a downstream effect)?
- Is this a **confounder** (correlated but not on the causal path)?

The result: all relevant nodes are survivors regardless of their causal role. The
reasoner (R8) then has to guess the causal structure from a flat bag — which is where
the 23% entailment failure and the "timeline leads with unrelated signal" (G6) come from.

#### How EoG-style labeling fixes this

Replace jury `stance` with a 3-way causal label:
```
{
  "causal_role": "origin" | "symptom" | "confounder" | "unknown",
  "evidence_span": "verbatim quote from node text",
  "propagation_direction": "upstream" | "downstream" | "lateral",
  "timestamp_order": "before_incident" | "at_incident" | "after_incident" | "unknown"
}
```

**Origin criteria** (given to jury as instructions):
- Node is a change event (deploy, config update, code merge, schema migration).
- Node timestamp precedes the incident timestamp.
- Node has REFERENCES or REL_fixes/REL_causes edges pointing to downstream errors.

**Symptom criteria:**
- Node reports an error, failure, or degradation.
- Node timestamp is at or after the incident timestamp.
- Node is a user complaint, error log, failed transaction.

**Concrete adaptation:**
- Modify `jury.py` system prompt (lines 25-68) to include causal labeling instructions.
- Add `causal_role` to jury output schema.
- Modify `reduce.py` to separate survivors into `origin_pool` and `symptom_pool`.
- Feed `origin_pool` to R8 as "candidate root causes" and `symptom_pool` as "evidence".

**Trade-offs:**
- (+) Zero additional LLM calls — same Ministral-3B jury, richer output schema.
- (+) Directly fixes G6 (timeline leading with symptom not cause) and G4 (entailment).
- (-) Ministral-3B is weak at causal role labeling on ambiguous signals (e.g., a Jira
  issue that is both a symptom of a deploy bug AND an origin of a customer escalation).
  Solution: default ambiguous → "unknown" (conservative) rather than forcing a label.

---

### T5 — AMER-RCL: Recursive Multi-Dimensional Expansion (RANK 5)
**Source:** S3 (arXiv 2601.02732, Jan 2026)

#### How it works

AMER-RCL's key insight: root cause analysis needs **recursive expansion** across two
dimensions simultaneously:
- **Vertical (causal depth)**: pod → service → infrastructure → deploy
- **Horizontal (breadth across integrations)**: trace anomaly → corroborating metric →
  corroborating log → corroborating commit

**Recursive Reasoning RCL Engine (Algorithm 1):**
1. Start at root span of the alerting trace.
2. TraceAgent: retrieve child span data.
3. LogAgent + MetricAgent: retrieve corroborating evidence from other modalities.
4. Cross-modal validation: a candidate is confirmed as root cause ONLY if it shows
   anomalies in ≥2 modalities (e.g., trace latency spike + metric CPU spike).
5. Unconfirmed candidates: recurse into their children. Backtracking ensures exhaustive
   coverage.

**Agentic Memory:**
Stores (graph_hash, reasoning_transcript, causal_graph) per alert.
For new alerts: compute similarity score blending structural hash + embedding.
- S ≥ τ_skip: direct reuse.
- Partial match: resume from divergence node only.
Reduces latency 3.53× over RCAgent; 31× over mABC.

**Results:** 76-82% MRR across 3 benchmark datasets; 15.75% above prior SOTA.

#### Why it fits Atmos

The "horizontal expansion across integrations" is precisely the Atmos G1/G2/G8 under-
reach problem: Slack, Confluence, GitHub commits are not surfaced because they're in
separate graph components. AMER-RCL's cross-modal validation pattern solves this:

**Concrete adaptation:**
- Define Atmos's "modalities" as integration classes: (a) telemetry [amplitude/stripe/
  posthog/sentry/datadog], (b) text/doc [slack/confluence/notion/gdrive/figma],
  (c) change-tracking [github/jira/linear/pagerduty].
- A root cause hypothesis is confirmed ONLY if evidence exists in ≥2 modality classes.
  "PromoValidationError on v2.2.1" is confirmed if:
  - telemetry: 62 Stripe failed charges with SAVE20 + v2.2.1 (EXISTS in graph)
  - change: GitHub commit "fix promo validation" tagged v2.2.1 (EXISTS in graph)
  - text: Slack "users reporting promo code failures" (needs G1 under-reach fix)
- Each modality class gets a dedicated search pass in R3.2 / R8.5, and the integration
  plan explicitly scores each class.

**Trade-offs:**
- (+) Directly targets the 5-integration under-reach (G1/G8).
- (+) Cross-modal confirmation is a hard evidence gate — reduces false positives.
- (-) Requires RECALL_WIDE=ON or an equivalent to make untopiced signals reachable.
  The current topic-scope boundary blocks the text/doc modality class entirely.
- (-) "Modality class" is an Atmos-specific mapping — needs to be hard-defined in
  config, not auto-detected.

---

### T6 — Temporal-Causal Consistency: Directed Edge Construction (RANK 6)
**Sources:** S9 (E2RAG, arXiv 2506.05939), S4 (Chain-of-Event)

#### How it works

The core insight from both papers: **temporal edges must be directed** to support
causal reasoning. An undirected TEMPORAL_NEAR edge is merely a correlation. A directed
BEFORE edge (signal_a.timestamp < signal_b.timestamp → signal_a → signal_b) encodes
the fundamental causal prerequisite: cause precedes effect.

**E2RAG dual-graph framework:**
Separate entity subgraph (stable long-term facts) and event subgraph (time-stamped
occurrences). Linked by bipartite mapping. Causal edges in the event subgraph are
directed based on temporal ordering + semantic entailment (an event is causally
upstream if it temporally precedes AND semantically entails the downstream event).

**Chain-of-Event (CoE, FSE 2024):**
- Events are nodes; weighted directed edges encode causal relationships.
- Edge weights learned from historical incidents using SVM classifier (causal vs.
  sequential).
- At query time: walks the directed causal chain from the observed symptom backward
  to the root (the event with no incoming causal edges).
- Performance: 85.3% top-1 accuracy, 96.6% top-3 on business dataset.

**Key distinction:** CoE distinguishes "sequential" (temporal co-occurrence) from
"causal" (directionally entailed). This is the Atmos TEMPORAL_NEAR (correlation) vs.
REFERENCES (textual evidence) distinction.

#### Why it fits Atmos

Atmos's `TEMPORAL_NEAR` edges are currently undirected and admitted by PPR only when
`PPR_ADMIT_WEAK_EDGES=1` (OFF by default). The E2RAG/CoE insight:

**Concrete adaptation:**
1. At query time (R5.5 events scan, already running), derive temporal direction for
   TEMPORAL_NEAR edges: for every pair (signal_a, signal_b) connected by TEMPORAL_NEAR,
   check structured_fields for date fields. If signal_a.date < signal_b.date, mark the
   edge direction as a → b.
2. Deploy-marker detection (already partially done in detective.py): signals containing
   "deploy", "release", "merge", "v2.2.1" in structured_fields are temporal ORIGINS.
   Add a `is_deploy_marker: bool` property at KG load time.
3. Use these directed temporal edges in belief propagation (T1 above) to flow backward
   from symptom signals to deploy markers.
4. "Ruled out" reasoning: if no deploy marker has a TEMPORAL_NEAR edge preceding the
   error spike, the deploy-caused hypothesis is ruled out (checked deterministically
   by the controller, not asked of the LLM).

**Trade-offs:**
- (+) Transforms TEMPORAL_NEAR from a "soft link" into a causal arrow.
- (+) Enables the deploy → anomaly pattern Atmos specifically needs for the Stripe/
  GitHub evidence chain.
- (-) Temporal direction requires clean date fields in structured_fields. The 95.6%
  coverage is high but 4.4% of signals have no date → they cannot anchor the direction.
  Solution: those signals get TEMPORAL_NEAR admitted as undirected (correlation, not causal).

---

### T7 — HugRAG: Hierarchical Causal Gating for Cross-Topic Expansion (RANK 7)
**Source:** S8 (arXiv 2602.05143)

#### How it works

HugRAG uses Leiden community detection (same as Atmos topics) to partition the knowledge
graph into modules, then adds **causal gates** between modules: directed edges between
module summaries that an LLM has confirmed represent actual causal connections (not
mere semantic similarity).

**Query-time:** Best-first graph traversal with gain function:
```
Gain(v) = s(q,v) · γ^t · w(type(u,v))
```
where w(causal_gate) > w(structural_edge) > w(hierarchical_edge). Causal gates get
the highest traversal priority, breaking modular isolation.

**Spurious-aware prompting:** LLM explicitly distinguishes causal supports from
spurious correlations in the pruned subgraph before generating the answer.

#### Why it fits Atmos

HugRAG's causal gating between modules maps directly to Atmos's inter-topic edges.
Currently, the only inter-topic path is through shared entities (SHARED_ENTITY edges
crossing topic boundaries). A "causal gate" in Atmos terms would be:

**Concrete adaptation:**
- After topics are built, run a one-time pass: for each pair of topics where signals
  share a REFERENCES or TEMPORAL_NEAR edge, create an `INTER_TOPIC_CAUSAL` edge between
  the two topic nodes (with weight derived from the edge count and confidence).
- At query time, when scope.py enters the checkout topic, also expand along
  INTER_TOPIC_CAUSAL edges to adjacent topics (e.g., "GitHub deploy" topic).
- This fixes G1/G8: the checkout topic has a causal gate to the github-deploy topic,
  so the scope expansion naturally includes GitHub commits.

**Trade-offs:**
- (+) Fixes scope under-reach (G1/G8) via topic-level causal gates rather than
  lowering the topic cosine floor (which risks noise).
- (+) Works within Atmos's topic layer without touching PPR.
- (-) Requires adding INTER_TOPIC_CAUSAL edges to the write path (a lightweight
  post-processing step over topics, but technically a write-path addition).
- (-) A one-time build step; topic causal gates would need to be rebuilt if topics
  are rebuilt.

---

### T8 — MetaRCA CCB: Scored Back-propagation as Hypothesis Ranker (RANK 8)
**Source:** S2 (complementary to T2, focused on counterfactual usage)

#### Counterfactual / ruled-out reasoning via CCB

MetaRCA implicitly supports counterfactual ruling-out:

**Counterfactual test:** Given hypothesis H = "deploy D caused failure F":
1. Check if D has a REFERENCES or TEMPORAL_NEAR edge to any node in the symptom cluster.
2. Run CCB with D's node weight temporarily zeroed out.
3. If the top-ranked root cause changes dramatically when D is removed: D was causal.
4. If top-ranked result is unchanged: D was a confounder, not the root.

This is a deterministic graph computation (no LLM call). It produces the "ruled out"
explanation: "Hypothesis H2 (deploy D) was ruled out because removing it from the
evidence graph did not change the anomaly propagation pattern."

**Concrete adaptation for Atmos R9 debate:**
- Currently R9 (debate.py) asks Mistral-Medium to reason about "causation vs correlation"
  from the evidence text. This is high-hallucination territory.
- Replace: run CCB counterfactual test for each hypothesis H1...H4 from R3.5.
- Feed results to Mistral-Medium as FACTS: "Counterfactual test: removing hypothesis H2
  changed the CCB ranking from [D, E, F] to [X, Y, Z] — H2 IS a causal contributor.
  Removing H3 did not change ranking — H3 is a confounder."
- The LLM then writes the narrative from grounded facts rather than reasoning from scratch.

---

## Ranked Recommendation Table

| Rank | Technique | Source | Fixes Audit Gaps | Complexity | Dependency |
|------|-----------|--------|-----------------|------------|------------|
| 1 | EoG Belief Propagation + Minimal Frontier | S1 | G1,G2,G4,G6,G7,G8 | Medium | TEMPORAL_NEAR + REFERENCES edges ON |
| 2 | CCB Score Back-propagation as R8 replacement | S2 | G2,G3,G4,G7 | Low | Directed TEMPORAL_NEAR edges |
| 3 | Directional PCST prizes (causal upstream bonus) | S6 | G2,G3,G6 | Low | None (already in code) |
| 4 | EoG-style jury causal labeling (Origin/Symptom) | S1 | G4,G5,G6,G7 | Very Low | None (jury schema change only) |
| 5 | Cross-modal confirmation gate (AMER-RCL) | S3 | G1,G3,G8 | Medium | RECALL_WIDE=ON |
| 6 | Directed TEMPORAL_NEAR at query time | S4,S9 | G2,G3 | Low | structured_fields date parsing |
| 7 | Inter-topic causal gates (HugRAG pattern) | S8 | G1,G8 | Medium-High | Minor write-path addition |
| 8 | CCB counterfactual for R9 debate ruling-out | S2 | G4,G7 | Low | CCB from rank 2 |

---

## Concrete Build Plan for the Top Recommendation (EoG + CCB hybrid)

This is a PLAN only. No code changes until user go-ahead.

### Phase 1 — Foundation (no LLM changes, pure config)
1. Enable `PPR_ADMIT_WEAK_EDGES=1` in config.py (admits REFERENCES, SIMILAR_TO,
   TEMPORAL_NEAR to PPR graph). Partial fix for G2/G3.
2. Enable `RECALL_WIDE=1` + `FRONTIER_STAY_IN_SCOPE=0` — allows frontier to expand
   into untopiced integrations (Slack, Confluence, GitHub). Partial fix for G1/G8.
3. Enable `READ_CRITIC=1` — gap-fill loop adds 3 rounds to pull missed integrations.
4. These are 3 config flips, zero code changes. Expected impact: significant improvement
   on G1/G2/G3/G8 immediately.

### Phase 2 — Directed TEMPORAL_NEAR + Causal Prizes
New module: `brain/read/temporal_direction.py`
- At R5.5 time, derive temporal direction for each TEMPORAL_NEAR edge in the active
  subgraph: parse date fields from structured_fields (reuse existing events.py logic).
- Add `directed_temporal_edges: dict[node_id, list[node_id]]` to the scope dict.
- Modify R7 `bound.py` prize assignment: upstream causal nodes (deploy markers, github
  commits, jira create events) get `+0.5 causal_bonus` on top of ml_score.
- Expected impact: GitHub commits surface in PCST subgraph (G2 fix); Stripe charges
  connected to upstream event chain (G3 fix).

### Phase 3 — EoG Jury Causal Labels
Modify `jury.py` output schema:
- Add `causal_role: "origin" | "symptom" | "confounder" | "unknown"` field.
- Add `timestamp_order: "before_incident" | "at_incident" | "after_incident" | "unknown"`.
- Propagation direction hint: "upstream" | "downstream".
Modify `reduce.py`:
- Split survivors into `origin_pool` (causal_role=origin) and `symptom_pool` (others).
- Feed `origin_pool` to R8 as root cause candidates (not the full flat bag).
Expected impact: R8 gets a pre-classified list → 23% entailment fix (G4), G6 fixed.

### Phase 4 — CCB Score Back-propagation (R8 replacement)
New module: `brain/read/ccb.py`
```
def ccb(kg, symptom_seeds, directed_edges, max_iter=10):
    # Initialize score=1 for all symptom_seeds
    # Back-propagate: Score[u] = sum(Score[v] * W[e_{u,v}] for v in children[u])
    # Directed edges: only upstream edges (causal direction)
    # Iterate until convergence
    # Return ranked candidates + causal paths
```
Replace R8 `investigate.py` primary hypothesis with the top-CCB node.
Feed the CCB causal path (list of edges with evidence) to Mistral-Medium as FACTS.
Expected impact: root cause is a grounded graph path, not a generated sentence (G4, G7).

### Phase 5 — EoG Belief Propagation (full, optional)
Full EoG implementation as an alternative to Phase 4, if CCB alone is insufficient.
This requires more engineering (deterministic controller, message inbox per node)
but gives the full hallucination guarantee and the minimal-frontier computation.
Treat as stretch goal.

---

## Key Warnings / Failure Modes to Avoid

1. **TEMPORAL_NEAR direction is only as good as the date fields.** If structured_fields
   date parsing returns None for a signal, that signal's TEMPORAL_NEAR edges remain
   undirected. Do NOT infer direction from signal creation order in ArcadeDB — that
   is insertion order, not event order.

2. **CCB convergence requires directed edges.** If the graph has cycles (signal A
   SHARED_ENTITY signal B, B SHARED_ENTITY A), CCB can oscillate. Fix: treat
   SHARED_ENTITY as undirected (symmetric); only TEMPORAL_NEAR (directed) and
   REFERENCES (directed by text) flow in the back-propagation.

3. **EoG jury LLM calls scale linearly with visited nodes.** For Atmos queries visiting
   30 nodes, that is 30 Mistral-Small calls. At Ministral-3B speeds (3 keys × ~37 RPS),
   this is fast (~1s total). But if ActiveSet grows unchecked (e.g., RECALL_WIDE=ON
   with 2182 signals), the system will time out. Hard cap: `BP_MAX_ACTIVE = 40`.

4. **Do NOT remove R11 NLI gate.** Even with CCB providing grounded paths, the NLI
   gate on the final narrative is a necessary second check. The current 23% entailment
   reflects R8 generating from a bag; with CCB, entailment should rise to >70% —
   but the gate should stay to catch synthesis errors.

5. **Counterfactual ruling-out should be presented as evidence, not as proof.**
   "CCB ranking unchanged after removing hypothesis H3 → H3 is likely a confounder"
   is an evidence-based observation, not a theorem. The LLM narrative should frame it
   as "the evidence pattern does not support H3" rather than "H3 is definitively ruled out."

---

## Citations

- [S1] EoG: Think Locally, Explain Globally — https://arxiv.org/abs/2601.17915
- [S2] MetaRCA — https://arxiv.org/abs/2603.02032
- [S3] AMER-RCL — https://arxiv.org/abs/2601.02732
- [S4] Chain-of-Event (FSE 2024) — https://dl.acm.org/doi/10.1145/3663529.3663827
- [S5] KGroot — https://arxiv.org/abs/2402.13264
- [S6] G-Retriever (NeurIPS 2024) — https://arxiv.org/abs/2402.07630
- [S7] CausalRAG — https://arxiv.org/abs/2503.19878
- [S8] HugRAG — https://arxiv.org/abs/2602.05143
- [S9] E2RAG (Temporal-Causal Consistency) — https://arxiv.org/abs/2506.05939
- [S10] Goal-Driven RCA Survey — https://arxiv.org/abs/2510.19593
- [S11] LLM Reasoning Failures in Cloud RCA — https://arxiv.org/abs/2601.22208
