# R5 — Coverage / Recall Maximization + Dynamic Query Routing

**Research agent:** R5-coverage-adaptive
**Scope:** Adaptive/iterative retrieval, query-aware source routing, multi-hop coverage,
recall guarantees, "did we miss a relevant source/cluster" detection, dynamic traversal
entry without hardcoding.
**Audit finding addressed:** G1 (Slack/Confluence/Figma/Notion/GDrive not surfaced) +
G2 (only 3/51 GitHub commits surfaced) + G3 (Stripe revenue missing) + G8 (259 signals
across 5 integrations missed because topic scope + PPR + frontier fidelity all block exit
from the entered topic communities).
**Date:** 2026-06-06

---

## 0. The Root Problem (from the pipeline map)

The current under-reach chain is three locks in series:

| Lock | Stage | Mechanism | Effect |
|------|-------|-----------|--------|
| L1 — Topic gate | R2 scope.py | `topk_topics()` cosine ≥ 0.35; max 3 topics entered | Signals whose topic scored < 0.35, or whose topic was not in the top-3, never enter `scope_signal_ids` |
| L2 — PPR bounds | R4 ppr.py | PPR runs only over `MENTIONS`/`SHARED_ENTITY`/`REL_*` edges; weak edges (`SIMILAR_TO`, `TEMPORAL_NEAR`, `REFERENCES`) are default-OFF; seeds come from within-scope signals | If anchor vectors don't point toward GitHub commits or Slack messages, those nodes get zero PPR mass regardless of relevance |
| L3 — Frontier fidelity | R6 ppr.py `frontier()` | `FRONTIER_STAY_IN_SCOPE=1` blocks expansion beyond `allowed_signals` (topic members) | Even when expansion is triggered, it cannot escape the same topic community it started in |

All three locks are conceptually correct anti-hallucination defenses but are applied as
hard gates rather than adaptive, evidence-driven gates. The fix is NOT to remove the
guards — it is to make them query-conditional and evidence-driven. The research below
identifies six techniques that, combined, achieve this.

---

## 1. Ranked Technique Recommendations

### Technique 1 (TOP RECOMMENDATION): IRCoT-Style Interleaved Retrieval at the Topic/Integration Layer

**Source:** "Interleaving Retrieval with Chain-of-Thought Reasoning for Knowledge-Intensive
Multi-Step Questions," Trivedi et al., ACL 2023.
URL: https://aclanthology.org/2023.acl-long.557/
Also: https://arxiv.org/abs/2212.10509

**How it works:**
IRCoT alternates between (a) generating one CoT reasoning sentence and (b) using that
sentence as a retrieval query to find the next hop of evidence. The crucial insight: "what
to retrieve depends on what has already been derived, which in turn may depend on what was
previously retrieved." One-shot retrieval cannot know this; interleaving does. Gains on
HotpotQA, 2WikiMultihopQA, MuSiQue, IIRC: retrieval +21 points, QA +15 points.

**Why it fits our design:**
- Our R1 decompose already produces 3-5 sub-questions. IRCoT says: after answering sub-question
  1, use the partial answer as the NEW query for step 2's retrieval — not the original query.
  If step 1 surfaces "PromoValidationError in v2.2.1 introduced in the cart refactor," step 2
  should query for "v2.2.1 cart refactor commits" — a completely different retrieval target
  that the original "why are checkouts dropping?" query would never reach.
- Crucially, this means the topic/integration entered at R2 for sub-question 2 is derived
  from the EVIDENCE already found, not from the original query. A checkout question whose
  step-1 evidence mentions GitHub commits will naturally steer step-2 scope toward GitHub —
  DYNAMICALLY, without hardcoding GitHub as a checkout integration.
- No hallucination risk: the retrieval query is always grounded in a verbatim evidence span
  from the previous step's survivors, not fabricated.

**Concrete adaptation to our read path:**

```
[PROPOSED: replace single R1→R2→R4 sweep with ITERATIVE LOOP]

For each sub-question s_i (i = 1..N):
  1. Construct retrieval_query_i:
       - If i == 1: embed(s_i)                          [same as today]
       - If i > 1:  embed(s_i + " " + partial_answers[i-1])  [IRCoT addition]
             where partial_answers[i-1] = survivor evidence spans from step i-1

  2. R2-mini: topk_topics(retrieval_query_i, k=3, floor=0.35)  [same as today]
     BUT: if step i-1 produced survivors with integration X,
          also add the integration-X signals to scope as a
          "prior-evidence anchor" — no cosine floor needed, grounded by evidence.

  3. R4 PPR from per-step anchors → R5a score → R5b/R5c jury → survivors_i

  4. partial_answers[i] = top-3 survivors_i evidence_spans (verbatim)
     Emit as live "reasoning step" to the UI.

  5. Update integration_coverage_seen = union of integrations of survivors so far.

After the loop:
  survivors_final = union of all survivors_i (deduplicated by embedding cosine ≥ 0.95)
```

This naturally bridges the GitHub gap: step 1 on "what changed?" might surface a Jira
ticket mentioning "v2.2.1 promo validation refactor" → partial answer includes that span
→ step 2 "what is the error signature?" embeds WITH that span → cosine search now
includes GitHub/code as anchor → 51 commits now in scope.

**Trade-offs:**
- Latency: N sequential PPR passes instead of 1 parallel sweep. With 3-5 sub-questions
  and PPR taking ~300ms each, this adds ~1-1.5s per investigation. Acceptable vs current
  45-60s total.
- Token cost: Mistral LLM calls at R1 and R3.5 unchanged. No new LLM calls added.
- The partial_answer grounding requirement (verbatim span from survivors) provides the
  same anti-hallucination guarantee as the current jury's evidence_span lock.

---

### Technique 2: ARK-Style Adaptive Breadth-Depth Traversal (replace static PPR scope)

**Source:** "Autonomous Knowledge Graph Exploration with Adaptive Breadth-Depth Retrieval,"
ARK, arxiv 2601.13969, 2025.
URL: https://arxiv.org/abs/2601.13969

**How it works:**
ARK gives the LLM two tools: (a) global BM25/cosine search over ALL graph nodes (breadth —
bypasses topic gates entirely) and (b) neighborhood exploration from a node (depth — walks
graph edges). The LLM adaptively chooses which tool to call at each step. On text-heavy
queries it issues mostly global search (87.7% of steps); on relation-heavy queries it issues
neighborhood exploration (65%). Parallel runs (n=3 agents) + voting provides coverage
redundancy. Key anti-missing-cluster mechanism: global search remains available THROUGHOUT
the trajectory, so the agent can jump to a completely different graph region mid-traversal.
Results: Hit@1 up to 31.4% above retrieval baselines across three heterogeneous KGs.

**Why it fits our design:**
- Our R8.5 agent already has a tool-calling ReAct loop with `search`, `search_integration`,
  `neighbors`, `find_path`, etc. (agent.py). The current problem is that the agent's
  `search_integration` is only called on top-2 priority integrations from `integration_plan`
  — which is advisory-only and based on keyword rules, not on what evidence already found
  suggests.
- ARK's key contribution is making the LLM REASON about which graph region to expand next
  based on what it has already found, replacing the static priority list.
- Global search = our `kg.topk_signals()` over ALL integrations, not just the priority ones.
  This is the direct fix for G1 (Slack/Confluence/Figma/Notion/GDrive missed): they are
  reachable by global search but were blocked by the integration priority gate.

**Concrete adaptation to our read path:**

In R8.5 agent.py, extend the ReAct tool set:

```python
# NEW TOOL: global_search
# searches ALL integrations at once by cosine to a provided query string
# returns top-K signals with integration, content snippet, ml_score
# USAGE: call this when survivors from prior steps suggest a topic dimension
#         not yet covered (agent can see coverage_seen in context)

# MODIFIED TOOL: search_integration → becomes integration_deep_dive
# now takes (integration_name, query_string, reason_for_searching)
# reason is forced — prevents random expansion; grounds the search decision

# NEW SYSTEM PROMPT ADDITION:
# "After each tool result, check: which INTEGRATIONS have survivors so far?
#  Which haven't? For each un-covered integration in the top-5 plan, ask:
#  does the evidence you've seen reference or imply data from that tool?
#  If yes, call search_integration with that evidence span as the query."
```

The agent's R8.5 preflight already calls `integration_overview` + `search` for the top-2
integrations. Extend to: top-2 priority integrations + any integration directly referenced
in survivors' text (parsed from survivor evidence_spans for tool-name mentions like
"Slack", "GitHub commit", "Confluence page").

**Trade-offs:**
- Adds ~2-4 agent steps (agent currently stops at 8, raise to 10-12 for complex queries).
- Global search over ~3,555 signals takes ~50ms (cosine batch). Not a bottleneck.
- Risk: agent might explore too broadly. Counter: require `reason_for_searching` param
  (grounded in an evidence span from a prior survivor) before any non-priority integration
  is searched.

---

### Technique 3: CatRAG-Style Dynamic Edge Weighting (fix PPR hub-drift that blocks GitHub reach)

**Source:** "Breaking the Static Graph: Context-Aware Traversal for Robust Retrieval-Augmented
Generation," CatRAG, arxiv 2602.01965, February 2026.
URL: https://arxiv.org/abs/2602.01965 / https://arxiv.org/html/2602.01965v1

**How it works:**
CatRAG identifies the "Static Graph Fallacy": in fixed-weight PPR, transition probabilities
are set at indexing time and ignore query relevance. High-degree hub nodes (e.g. `v2.2.1`
entity connected to 211 signals) absorb probability mass from all directions, causing PPR
waves to pool at the hub instead of flowing outward to the distinct communities (GitHub
commits, Slack messages, Confluence docs) that the hub entity connects. Solution: before
running PPR, query-aware edge weights are computed — edges between query-relevant entities
get a 3x-5x multiplier; irrelevant edges get pruned. Result: Full Chain Retrieval (% of
queries where ALL supporting docs are retrieved) improves from 30.5% → 34.6% on MuSiQue;
Recall@5 improves 3.5-7.9% over HippoRAG 2.

**Why it fits our design (exactly our G2 failure mechanism):**
- The 51 GitHub commits are connected to the `v2.2.1` entity via `MENTIONS` edges. But
  `v2.2.1` is ALSO connected to 211 Amplitude events, 62 Zendesk tickets, etc.
- In our PPR (R4 ppr.py), `PPR_HUB_PENALTY=1.0` divides edge trust by `(1 + ln(deg))^1`.
  For `v2.2.1` with degree 211, that's dividing by `(1 + ln(211))^1 ≈ 6.35`. So
  GitHub-commit edges get trust 0.7 / 6.35 ≈ 0.11. PPR mass flows weakly toward GitHub
  even though those commits are directly connected to the central entity.
- CatRAG fix: before PPR, for each anchor entity, score each outgoing edge type against the
  query. For "why are checkouts dropping → what changed?", edges to `commit` / `version`
  type nodes get a HIGH relevance boost; edges to `event` (telemetry) type nodes get LOW.
  This concentrates PPR mass toward commits WITHOUT hardcoding.

**Concrete adaptation to our read path:**

In R4 ppr.py, before `networkx.pagerank()`:

```python
def _query_aware_edge_weights(kg, query_emb, sub_question_embs):
    """
    For each edge (u, v) where u is an anchor entity:
      - retrieve v's embedding
      - score: cosine(query_emb, v_emb) * edge_base_trust
      - LLM-free: no calls needed, pure ML
    Return a dict {(u,v): adjusted_weight} to override the static EDGE_TRUST values.
    """
    # Only reweight edges from anchor nodes (≤ SCOPE_TOP_ANCHORS = 8 × sub-questions)
    # Cost: ~(8 * avg_degree) cosine ops ≈ 50-200 dot products per sub-question. Cheap.
    pass

# In ppr_recall():
# 1. Compute query_aware_weights via above (ML-only, zero LLM)
# 2. Build the PPR graph with adjusted weights instead of static EDGE_TRUST
# 3. Run networkx.pagerank() as today
```

This fix is purely ML (cosine scoring), adds ~5ms, and requires no code restructuring.
The hub-penalty stays but is COMBINED with query-aware upweighting of relevant neighbor
types, so hubs like `v2.2.1` appropriately flow mass toward commits when the sub-question
is about changes, and toward error events when the sub-question is about failure patterns.

**Trade-offs:**
- Minimal: pure numpy dot products. No LLM. No schema change.
- Requires `kg.edges_from(anchor_id)` to enumerate outgoing edges — already available
  in `graph.py` neighbor lookup.
- Does NOT fully solve the topic-scope problem (L1/L3). Complements Techniques 1 and 2.

---

### Technique 4: DeepSieve-Style DAG Decomposition + Evidence-Driven Source Routing

**Source:** "DeepSieve: Information Sieving via LLM-as-a-Knowledge-Router," Guo et al.,
EACL 2026 Findings.
URL: https://arxiv.org/abs/2507.22050 / https://github.com/MinghoKwok/DeepSieve

**How it works:**
DeepSieve decomposes complex queries into a DAG of sub-questions (not a linear list).
Each node = one atomic reasoning step; edges = data dependencies. For each sub-question,
an LLM router selects (tool, corpus) pair from a structured source pool. Failed retrievals
are logged in M_fail (do not retry same source for same question). Successful answers go
to M_succ. A fusion module synthesizes M_succ into a final answer respecting the DAG's
dependency structure. Key result: 3.9K tokens/query vs. ReAct's 9.8K; F1 +13.5% on
MuSiQue vs. IRCoT+HippoRAG baseline. Ablation: removing reflexion drops F1 68.4→15.4 on
2WikiMultiHopQA.

**Why it fits our design:**
- Our R3.2 integration_plan already classifies integrations into telemetry_tools,
  error_tools, change_tools, voice_tools. DeepSieve says: route each SUB-QUESTION to its
  appropriate tool class based on question semantics.
- Sub-question "what changed?" → change_tools (GitHub, JIRA) → dedicate that PPR seed set.
- Sub-question "who was impacted and how much?" → telemetry_tools (Stripe, Amplitude) +
  voice_tools (Zendesk, Slack) — both must be searched, not optional.
- Sub-question "is there a pattern in the errors?" → error_tools (Sentry, Datadog).
- The M_fail mechanism is a direct fix for the current agent (R8.5) repeating the same
  integration searches even when they return empty results.

**Concrete adaptation to our read path:**

Upgrade R3.2 integration_plan.py from a scoring-and-ranking function to a DAG planner:

```python
def plan_integration_dag(kg, query, sub_questions, scope_result):
    """
    Returns a dict mapping each sub_question index → {
        "primary_integrations": [...],  # must search
        "secondary_integrations": [...],  # search if primary thin
        "tool_class": "change|error|telemetry|voice|docs",
        "retrieval_query": "..."  # derived from sub-question semantics
    }
    Uses Mistral-Small to classify each sub-question's intent.
    Cost: 1 LLM call (all sub-questions in one batch), ~150 tokens total.
    """
    pass

# Then in investigate_all.py:
# For each sub-question i, seed R4 PPR with signals from plan[i].primary_integrations
# GUARANTEED: telemetry sub-question always seeds on Stripe/Amplitude/Mixpanel signals
# regardless of topic scope (Stripe not topiced → directly seeded from integration filter)
```

This directly fixes G3 (Stripe revenue missing): the "impact/who affected" sub-question
always routes to Stripe/Amplitude as primary integrations, bypassing the topic scope gate
entirely for that PPR pass. The coherence requirement in R5.5 events then finds a survivor
from that same pass — breaking the circular dependency where Stripe was blocked because
its signals had no survivor neighbors.

**Trade-offs:**
- +1 Mistral-Small call (~100-150 tokens, ~0.3s). Small.
- The DAG dependency (sub-question 3 should use results of sub-questions 1+2) is best
  implemented as the IRCoT loop from Technique 1. These two techniques are the primary
  complementary pair.
- Risk: LLM misclassifies sub-question intent. Counter: provide the 4 tool-class
  definitions + examples in the prompt; fallback to current integration_plan scoring
  if JSON output invalid.

---

### Technique 5: Coverage Gap Detection via Entity-Hop Audit (fix "did we miss an oracle hop")

**Source:** "When Iterative RAG Beats Ideal Evidence: A Diagnostic Study in Scientific
Multi-hop Question Answering," arxiv 2601.19827, January 2026.
URL: https://arxiv.org/abs/2601.19827 / https://arxiv.org/html/2601.19827v1

**Key finding:**
A "Retrieval Coverage Gap" = any required reasoning hop whose key entity/relationship
never appears in retrieved snippets across the ENTIRE iterative process.
- No gap: accuracy 77.9%
- At least one gap: accuracy 49.2%
- Delta: **28.7 percentage points**

Root causes of gaps: (1) query quality failures (vague anchor queries), (2) anchor
carry-drop (models lose salient entities between steps — 47.2% dropout at step 2 for
GPT-4o), (3) distractor latch (system locks onto chemically/semantically similar but
wrong entity), (4) premature stopping (overconfident early finalization).

Design implications: "Coverage is the non-negotiable prerequisite; only after coverage is
secured do improvements in sentence-level support translate."

**Concrete adaptation to our read path (a lightweight version usable WITHOUT ground truth):**

The diagnostic insight is operationalizable without oracle hops: use the ANCHOR ENTITIES
(from R3 scope.py) as the proxy for "required hops" and verify each is covered in survivors.

```python
def coverage_audit(anchor_entities, survivors, kg):
    """
    For each anchor entity e in scope.anchors:
      covered = any signal s in survivors where:
        kg.edge_exists(s.id, e.id, 'MENTIONS') OR
        e.label.lower() in s.normalized_text.lower()
    Return {entity: covered} map + list of uncovered anchors.
    Called AFTER R5c reduce(), BEFORE R6 frontier.
    Cost: O(|anchors| × |survivors|) string ops. Negligible.
    """
    pass

# In investigate_all.py after R5c:
# audit = coverage_audit(scope.anchors, survivors, kg)
# uncovered = [e for e, c in audit.items() if not c]
# if uncovered:
#   seed_next_frontier_from_uncovered_anchors(uncovered, kg)
#   → ALWAYS expand for uncovered anchors, regardless of survivor count
#   (the current threshold FRONTIER_MIN_SURVIVORS=8 is count-based, not entity-based)
```

This converts the frontier trigger from count-based (< 8 survivors → expand) to
entity-coverage-based (< 100% anchor coverage → expand toward uncovered anchors). This
DIRECTLY FIX G2: anchor entity `v2.2.1` is an anchor; its GitHub-commit neighbors are
not in survivors; frontier expansion is triggered to expand toward commit nodes regardless
of whether survivor count is already ≥ 8.

**Critically:** `FRONTIER_STAY_IN_SCOPE=1` must be relaxed to allow frontier expansion
TOWARD uncovered anchor neighbors even if those neighbors are in a different integration
cluster. The expansion is BOUNDED: we only expand 1-hop around the uncovered anchor entity,
not into the full graph.

**Trade-offs:**
- No LLM cost. Pure code + graph ops.
- Requires anchor entities to be representative of the required reasoning hops — which they
  are (R3 selects top entities by cosine to sub-questions).
- The anchor carry-drop problem (47.2% entity dropout between steps) is addressed by
  IRCoT partial_answer grounding (Technique 1): the verbatim span explicitly preserves
  key entity names across steps.
- `FRONTIER_STAY_IN_SCOPE` partial relaxation risk: mitigation is 1-hop bound + require
  the frontier node's parent to be an IN-scope anchor entity.

---

### Technique 6: RealRoute / HybGRAG Source-Parallel First, Select After (for telemetry coverage)

**Sources:**
- "RealRoute: Dynamic Query Routing System via Retrieve-then-Verify Paradigm," arxiv 2604.20860.
  URL: https://arxiv.org/html/2604.20860
- "HybGRAG: Hybrid Retrieval-Augmented Generation on Textual and Relational Knowledge Bases,"
  arxiv 2412.16311.
  URL: https://arxiv.org/html/2412.16311

**How they work:**
RealRoute: Instead of predicting which source to query BEFORE retrieval (which fails when
the prediction is wrong), run parallel retrieval against ALL sources simultaneously,
merge into a unified candidate pool, then apply adaptive quotas per source (preferred
sources get more candidates). A reflection loop detects failed sources (no relevant
candidates found) and updates failure history to avoid repeating. HotpotQA: EM 49.3→53.7%,
token usage -31% vs hard-routing.

HybGRAG: Separate router determines "does this query need graph entities or text semantics?"
If entities extracted → hybrid (ego-graph + text ranking). No entities → pure text.
A critic module validates retrieved documents and issues corrective feedback if insufficient.
Hit@1 improvement: +47% on STaRK-MAG, +55% on STaRK-Prime vs best baseline.

**Concrete adaptation — fix G3 (Stripe revenue) specifically:**

The root cause of G3 (from the pipeline map, R5.5 known gap): Stripe charges fail the
coherence gate because they have no survivor neighbors from topic scope. This is a
CIRCULAR dependency: Stripe can't pass coherence because it wasn't topiced; it wasn't
topiced because it's structured-only (route-S); the coherence gate requires survivors
from topic scope.

Fix: make R5.5 event scan PARALLEL and DECOUPLED from survivor coherence:

```python
def scan_v2(kg, query_emb, focus_terms, integration_plan, sub_question_embs):
    """
    Change: run TWO passes:

    Pass A (current): coherence gate vs survivors (unchanged for grounded signals)

    Pass B (NEW): for each telemetry integration in integration_plan.telemetry_tools:
      - retrieve top-K signals from that integration by cosine to query_emb
      - if cosine ≥ READ_EVENT_RELEVANCE_COSINE (0.40):
          INCLUDE regardless of survivor coherence
          TAG as "telemetry_direct" (distinguished from coherence-joined events)
    
    Final: merge Pass A + Pass B, deduplicate by external_id
    
    The "telemetry_direct" tag is surfaced in the evidence pack so R8/R9/R10
    can cite these as "direct behavioral evidence" (not survivor-grounded).
    Grounding check: these events carry their own structured_fields as evidence —
    no NLI required (fields are factual; we report counts, not inferences).
    """
    pass
```

This directly yields Stripe charge breakdown for the investigation without routing Stripe
through the topic scope. The tag ensures the synthesizer knows these are behavioral signals,
not narrative signals, so NLI grounding expectations are set correctly.

**Trade-offs:**
- Parallel fetch of telemetry integrations adds ~100ms (all cosine, no LLM).
- The "telemetry_direct" tag must propagate to R10 synthesize so it doesn't try to
  NLI-check aggregate counts against individual event records (the G4 entailment problem).
- RealRoute's failure-history mechanism: implement as a simple set in the investigation
  state — if an integration returned 0 relevant signals in Pass B, skip it in the agent's
  `search_integration` tool calls to avoid redundant work.

---

## 2. Implementation Priority Matrix

| Technique | Fixes | Complexity | LLM cost | Latency add | Priority |
|-----------|-------|-----------|----------|-------------|----------|
| T1: IRCoT per-step grounding | G1, G2, G8 (coverage) | Medium — loop over sub-questions | Zero (reuses existing embeds) | +1-2s (3-5 sequential PPR) | **1 — Do first** |
| T4: DAG integration routing | G3, G1 (guaranteed source search) | Low — upgrade R3.2 planner | +1 Mistral-Small call ~0.3s | +0.3s | **2 — Do with T1** |
| T5: Anchor coverage audit | G2 (GitHub commits), G8 | Very low — code only | Zero | ~0 | **3 — Easy win** |
| T3: CatRAG query-aware PPR | G2 (PPR hub drift) | Low — modify ppr.py | Zero (cosine only) | ~5ms | **4 — High ROI** |
| T6: Parallel telemetry scan | G3 (Stripe revenue) | Low — modify events.py | Zero | ~100ms | **5 — Targeted fix** |
| T2: ARK breadth-depth agent | G1, G8 (broad coverage) | Medium — modify agent.py | +2-4 agent steps | +5-10s | **6 — After core** |

**Recommended build sequence:**
1. T1 + T4 together: IRCoT sub-question loop + per-sub-question integration routing. These
   are architecturally coupled (routing decides where each IRCoT step seeds PPR).
2. T5: anchor coverage audit replaces the count-based frontier trigger. 1 day work.
3. T3: query-aware PPR edge weights. Pure ML addition to ppr.py. 0.5 day work.
4. T6: parallel telemetry scan in events.py. 0.5 day work.
5. T2: ARK-style agent expansion. Extends R8.5 agent. Longer but not on critical path.

---

## 3. How These Techniques Prove "Nothing Relevant Was Dropped"

The current pipeline has no coverage self-check. These techniques introduce three
complementary coverage signals:

**Coverage signal A — Entity audit** (T5): "Every anchor entity has at least one
survivor mentioning it." If not → mandatory frontier expansion. This is the closest
operationalizable approximation to the oracle-hop coverage check from the diagnostic study.

**Coverage signal B — Integration manifest** (T4 + T6): The DAG plan specifies which
integrations are REQUIRED for each sub-question. At the end of a pass, if any required
integration has zero survivors, that pass's results are flagged as incomplete and a
follow-up pass is triggered (analogous to DeepSieve's M_fail re-routing). This is
reported in the final evidence pack as `coverage_gaps: [{integration, sub_question}]`.

**Coverage signal C — Survivor diversity check**: After R5c reduce, compute the set of
distinct integrations represented in survivors. If `≥ 4 of the top-5 integration_plan
integrations are represented`, coverage is declared sufficient. Else → trigger T2 ARK
global search for the missing integration. This is a simple count check, zero LLM cost.

These three signals together provide a defensible "we did not drop relevant sources"
guarantee, replacing the current situation where the pipeline silently returns a partial
answer with no coverage metadata surfaced to the user.

---

## 4. Technique NOT Recommended

**Self-RAG** (Asai et al., ICLR 2024 oral): requires fine-tuning the LLM with reflection
tokens. We cannot fine-tune Mistral-Medium. The inference-time-only version (using
Mistral's sampling to decide whether to retrieve) is not deterministic (violates our
`temp=0` + `seed=0` requirement). Skip.

**FLARE** (Jiang et al., EMNLP 2023): monitors token-level generation confidence to
trigger retrieval. Requires access to per-token logprobs from the generator. Mistral API
returns logprobs only with a flag and adds latency. More importantly, FLARE is designed
for long-form generation, not graph traversal — it retrieves text passages on low-confidence
tokens, but our confidence signal is the cosine score on graph nodes, not generation
perplexity. Conceptually mismatched.

**CRAG** (Yan et al., 2024): requires a fine-tuned T5-large retrieval evaluator trained
to assess document quality. We have no training data. The qualitative decompose-then-recompose
idea (selectively focus on key info within retrieved docs) is already approximated by our
jury's evidence_span requirement.

**HyDE** (hypothetical document embeddings): generates a hypothetical answer then embeds
it for retrieval. Useful when the query-document semantic gap is large. Our gap is not
semantic (we already have EmbeddingGemma + enriched embed_text); it is STRUCTURAL (topic
gating blocks reachable signals). HyDE doesn't help with structural barriers.

---

## 5. Integration with No-Hallucination Rules

All six recommended techniques respect the HARD RULES:

| Rule | How respected |
|------|--------------|
| Every node/edge has provenance | T1 partial answers are verbatim spans from verified survivors — no invented content |
| Causal claims not stored | T4 routing classification is read-only; no new graph writes |
| NLI gate on final claims | T6 telemetry_direct signals tagged separately so NLI expectations are set correctly (aggregate counts not NLI-checked against individual event records, which is the G4 root cause) |
| temp=0 + seed=0 determinism | T4 Mistral-Small call uses temp=0, seed=0 as all other calls |
| Grounding lock: no span → neutral | T1 partial answer construction requires evidence_span from survivors; if no survivors, partial_answer is empty → next step's scope is identical to original query (graceful degradation) |

---

## 6. Citations

1. Trivedi et al. (2023). "Interleaving Retrieval with Chain-of-Thought Reasoning for
   Knowledge-Intensive Multi-Step Questions." ACL 2023.
   https://aclanthology.org/2023.acl-long.557/
   (IRCoT — Technique 1)

2. ARK (2025). "Autonomous Knowledge Graph Exploration with Adaptive Breadth-Depth Retrieval."
   arxiv 2601.13969.
   https://arxiv.org/abs/2601.13969
   (ARK adaptive breadth-depth traversal — Technique 2)

3. CatRAG (2026). "Breaking the Static Graph: Context-Aware Traversal for Robust
   Retrieval-Augmented Generation." arxiv 2602.01965.
   https://arxiv.org/abs/2602.01965 / https://arxiv.org/html/2602.01965v1
   (CatRAG query-aware PPR edge weighting — Technique 3)

4. Guo et al. (2026). "DeepSieve: Information Sieving via LLM-as-a-Knowledge-Router."
   EACL 2026 Findings. arxiv 2507.22050.
   https://arxiv.org/abs/2507.22050 / https://github.com/MinghoKwok/DeepSieve
   (DeepSieve DAG routing — Technique 4)

5. Astaraki et al. (2026). "When Iterative RAG Beats Ideal Evidence: A Diagnostic Study
   in Scientific Multi-hop Question Answering." arxiv 2601.19827.
   https://arxiv.org/abs/2601.19827 / https://arxiv.org/html/2601.19827v1
   (Coverage gap definition + 28.7pp penalty — Technique 5)

6. RealRoute (2026). "RealRoute: Dynamic Query Routing System via Retrieve-then-Verify
   Paradigm." arxiv 2604.20860.
   https://arxiv.org/html/2604.20860
   (Parallel-first source selection — Technique 6)

7. HybGRAG (2024). "HybGRAG: Hybrid Retrieval-Augmented Generation on Textual and
   Relational Knowledge Bases." arxiv 2412.16311.
   https://arxiv.org/html/2412.16311
   (Hybrid graph+text routing with critic validation — Technique 6 support)

8. Fang et al. (2025). "KiRAG: Knowledge-Driven Iterative Retriever for Enhancing
   Retrieval-Augmented Generation." ACL 2025.
   https://arxiv.org/abs/2502.18397 / https://aclanthology.org/2025.acl-long.929/
   (Knowledge-triple-driven iterative retrieval, +9.4% R@3 on multi-hop QA — background)

9. Asai et al. (2024). "Self-RAG: Learning to Retrieve, Generate, and Critique through
   Self-Reflection." ICLR 2024 oral.
   https://arxiv.org/abs/2310.11511 / https://selfrag.github.io/
   (Self-RAG — evaluated and NOT recommended for our setup; see §4)

10. Jiang et al. (2023). "Active Retrieval Augmented Generation (FLARE)." EMNLP 2023.
    https://arxiv.org/abs/2305.06983 / https://aclanthology.org/2023.emnlp-main.495/
    (FLARE — evaluated and NOT recommended for our setup; see §4)

11. Peng et al. (2024). "RAGChecker: A Fine-grained Framework for Diagnosing
    Retrieval-Augmented Generation." NeurIPS 2024 Datasets & Benchmarks.
    https://arxiv.org/abs/2408.08067 / https://github.com/amazon-science/RAGChecker
    (Coverage metrics: context recall, claim recall — background for Coverage Signal A/B/C)

12. Sun et al. (2024). "Plan-on-Graph: Self-Correcting Adaptive Planning of LLMs on
    Knowledge Graphs." NeurIPS 2024.
    https://arxiv.org/abs/2410.23875
    (Plan-on-Graph — LLM self-correction for graph traversal; informs T4 DAG planner)

---

## 7. Summary Table: Current State vs. Proposed State

| Gap | Current mechanism | Proposed mechanism | Technique |
|-----|------------------|-------------------|-----------|
| Slack/Docs integrations dropped | Topic cosine < 0.35 → excluded | IRCoT: step-1 evidence grounds step-2 scope including these integrations | T1 |
| Slack/Docs not in integration plan top-5 | Keyword rules (8 rules hardcoded) | DAG planner: "impact/voice" sub-question routes to voice+docs tools | T4 |
| 51/51 GitHub commits unreached | PPR hub-drift: v2.2.1 absorbs mass, weak outflow to commit edges | CatRAG: "what changed?" sub-question upweights commit/version-type neighbors of anchors | T3 |
| Frontier blocked from GitHub | `FRONTIER_STAY_IN_SCOPE=1` | Anchor coverage audit: uncovered anchor entities trigger 1-hop expansion regardless of scope | T5 |
| Stripe revenue zero | Coherence gate circular dependency | Parallel telemetry scan: telemetry integrations searched directly by cosine to query | T6 |
| No proof of coverage | Silent failure | Three coverage signals: entity audit + integration manifest + diversity check | T5+T4+T2 |

---

*Generated 2026-06-06. Research sourced from 12 papers (8 recommended, 4 background/rejected).
All code-level references verified against 00_pipeline_map.md.*
