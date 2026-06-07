# 00_pipeline_map.md — Read-Path Stage-by-Stage Map

**Reference document for all redesign agents.** Every other plan document should cite
stages by the short code (e.g. R2, R5) and file:line references found here.

---

## Pipeline at a Glance

```
Query
  └─ R0   route                          router.py
       └─ chat    → llm.complete_safe → final
       └─ lookup  → _lookup() / lookup_agent.run()
       └─ investigation ──────────────────────────────────────────────────────┐
                                                                               │
  R0.5  think (optional CoT)             think.py                             │
  R1    decompose → 3-5 sub-questions    decompose.py                        │
  R2    scope (topic entry)              scope.py                            │
  R3    anchors (seed nodes)             scope.py                            │
  R3.2  integration plan                 integration_plan.py                 │
  R3.5  prelim hypotheses                scope.py::prelim_hypotheses         │
  R4    PPR recall (per-subq)            ppr.py::ppr_recall                  │
  R5a   score (ML cosine)                score.py                            │
  R5b   jury (LLM swarm)                 jury.py                             │
  R5c   reduce (code funnel)             reduce.py                           │
  R5.5  event scan (telemetry)           events.py                           │
  R6    frontier expansion               ppr.py::frontier  (loop ≤3)        │
  R7    bound (PCST Steiner tree)        bound.py                            │
  R7.5  critic (gap fill, flag-off)      critic.py                           │
  R8    hypothesize (abductive)          investigate.py                      │
  R8.5  agent (read-only DB explorer)    agent.py                            │
  R9    debate (PM vs Engineer)          debate.py                           │
  R10   synthesize (narrative)           synthesize.py                       │
  R11   NLI gate (grounding check)       synthesize.py::_nli_gate_chain      │
  R12   report composer (deterministic)  report/composer.py                  │
       └─ final result ──────────────────────────────────────────────────────┘
```

---

## Stage Details

### R0 — Router
- **Module:** `brain/read/router.py` · `route()` at line 197
- **What it does:** Classifies the query into `investigation` / `lookup` / `chat` before
  any graph work is done.
- **Inputs:** raw query string, optional conversation context string
- **Outputs:** `{route, reason, confidence, via}` dict
- **AI vs ML:** AI — Mistral-Small at `temp=0, seed=0` (JSON mode, 120 tok). Two
  deterministic safeguard overrides applied in code (greeting-wrapper override
  `_safeguard_chat_override`; retrieval-phrased `_safeguard_lookup_override`).
  Falls back to keyword heuristic `_heuristic()` if LLM unavailable.
- **Hardcoded params / rules:**
  - `_INVESTIGATE_HINTS` / `_LOOKUP_HINTS` keyword lists (lines 86-97)
  - `_PURE_CHITCHAT` set (line 78)
  - 34% minority threshold for safeguard overrides
  - Model: `READ_ROUTER_MODEL = mistral-small-2506`
- **Traversal:** none — pure classifier
- **Known gap:** Route flip between `investigation` and `chat` on follow-up questions
  when no prior context is provided (heuristic fallback routes on "who is impacted?"
  phrasing). Documented as G5 in audit.

---

### R0.5 — Think (optional CoT)
- **Module:** `brain/read/think.py` · `think()` at line 37
- **What it does:** Produces an opening first-person planning monologue (2-4 paragraphs)
  before any data is consulted. Shown in the UI as "Chain of thought".
- **Inputs:** query, context, sub_questions list
- **Outputs:** plain text string (≤300 tokens)
- **AI vs ML:** AI — `THINK_MODEL = mistral-small-2506`, `temp=0, seed=0`
- **Hardcoded params:**
  - `THINK_MAX_TOKENS = 300`
  - Flag: `READ_THINK = 1` (env override)
- **Traversal:** none
- **Known gap:** Pure planning; cannot be incorrect but adds latency.

---

### R1 — Decompose
- **Module:** `brain/read/decompose.py` · `decompose()` at line 60
- **What it does:** Breaks the query into 3-5 non-overlapping diagnostic sub-questions
  covering: (1) what changed, (2) error signature, (3) impact (who/how many), (4) timeline.
- **Inputs:** query, context
- **Outputs:** list of 3-5 strings
- **AI vs ML:** AI — Mistral-Small, `temp=0, seed=0`, JSON mode, 256 tok.
  Falls back to a 4-item deterministic template if LLM output unparseable.
- **Hardcoded params:**
  - 4-angle template angles: deploy/release, error signature, impact, timeline (lines 50-57)
  - Model: `READ_ROUTER_MODEL = mistral-small-2506`
- **Traversal:** none
- **Known gap:** Sub-questions are generic across queries — no integration-aware framing
  (e.g. "check Stripe for failed charges" vs "check Sentry for exceptions"). The
  integration plan (R3.2) fills this partially but sub-questions don't see it.

---

### R2 — Scope (Topic Entry)
- **Module:** `brain/read/scope.py` · `scope()` at line 76
- **What it does:** Embeds the query → cosine vs all topic/umbrella centroids → enters
  the top-N topics above a floor cosine. Their member signals form the **bounded universe**
  for PPR recall. This is the primary scope gate.
- **Inputs:** KG, query string, sub_questions list
- **Outputs:** `scope_signal_ids` (set), `topics` list, `query_emb`, `per_subq` list,
  `anchors`, `recall_universe`, `named_integration`
- **AI vs ML:** Pure ML. `embedder.embed()` → `kg.topk_topics()` (numpy dot product over
  all topic centroids). Zero LLM.
- **Hardcoded params / thresholds:**
  - `SCOPE_TOP_TOPICS = 3` — max topics entered (config line 468)
  - `SCOPE_MIN_TOPIC_COSINE = 0.35` — floor below which a topic is "out of scope"
    (config line 470). Measured band: promo@checkout ↔ checkout = 0.91; unrelated = 0.30.
  - "At least one topic always entered" fallback (lines 99-102)
  - Umbrella expansion: subtopics' members pulled automatically (lines 109-112)
  - Integration fold-in: if query names a tool, its signals added to `scope_signals`
    (lines 115-118)
- **Traversal:** Semantic-nearest-topic lookup, then member-list expansion. No graph walk.
- **Known gap (root cause of audit finding #1 — UNDER-REACH):** The scope is bounded by
  topic membership. ~71% of signals (all route-S structured telemetry and noise-rescued
  T/H signals that didn't reach the geometry floor) are **untopiced**. They are
  unreachable to PPR unless the `RECALL_WIDE` flag is enabled (default OFF). Slack
  (52 signals), Confluence (63), Figma (50), Notion (45), GDrive (49) were marked "quiet"
  in the audit because their signals either had no topic or their topic cosine fell
  below 0.35 for that query.

---

### R3 — Anchors (Seed Nodes)
- **Module:** `brain/read/scope.py` · `_anchors_for()` at line 55, called inside `scope()`
- **What it does:** Per sub-question, finds the top entity nodes (global — the cross-tool
  glue) + top signal nodes (restricted to in-scope or named-integration set) by cosine
  to the sub-question embedding. These anchor seeds drive the PPR wave.
- **Inputs:** KG, per-subquestion embedding, restrict_sigs set, k
- **Outputs:** `(ents, sigs)` tuples → `seeds` dict {node_id: weight} where entities
  get 1.1× upweight vs signals
- **AI vs ML:** Pure ML — `kg.topk_entities()` / `kg.topk_signals()` (numpy dot products)
- **Hardcoded params:**
  - `SCOPE_TOP_ANCHORS = 8` — seeds per sub-question (config line 469)
  - Entity upweight: `* 1.1` (scope.py line 69)
  - Fallback: if restriction too tight, fall back to global signal search (line 62)
- **Traversal:** none — cosine lookup only
- **Known gap:** Anchors come from within-scope signals first. If the answer lives in an
  untopiced integration (e.g. 51 GitHub commits about promo-code refactor), the anchor
  vectors may not seed toward them because the scope restriction excludes those signals.

---

### R3.2 — Integration Plan
- **Module:** `brain/read/integration_plan.py` · `plan_integrations()` at line 55
- **What it does:** Ranks the 18 integrations for this query by (1) explicit naming,
  (2) density of scoped signals, (3) keyword-intent rules, (4) average semantic cosine
  of the integration's best signals. Outputs a prioritized plan used by the agent and
  event scan, NOT by PPR itself.
- **Inputs:** KG, query, query_emb, scope_result, sub_questions
- **Outputs:** `{primary, integrations[{integration, score, reasons, streams}],
  telemetry_tools, error_tools, change_tools, voice_tools}`
- **AI vs ML:** Pure deterministic code — no LLM, no ML inference. Scores are Counter
  additions.
- **Hardcoded params / rules:**
  - 8 keyword-intent rules `_INTENT_RULES` (lines 19-36), e.g. `checkout|payment|promo`
    → stripe/amplitude/mixpanel/posthog/zendesk
  - Named-integration bonus: `+4.0` (line 63)
  - Density bonus: `min(2.5, cnt/scope_size * 8.0)` (line 73)
  - Semantic bonus: `avg_cosine * 2.5` (line 96)
  - Score threshold: `< 0.45` → excluded (line 104)
  - `INTEGRATION_PLAN_TOP = 8` (config line 560)
- **Traversal:** none — scoring only; result fed to agent and events stages
- **Known gap:** This plan is advisory only for the main R4 PPR recall — it does NOT
  re-seat the PPR seeds to prioritized integrations. The actual recall still goes
  wherever PPR flows from the cosine-anchors.

---

### R3.5 — Preliminary Hypotheses
- **Module:** `brain/read/scope.py` · `prelim_hypotheses()` at line 179
- **What it does:** Before examining evidence, generates 2-4 candidate root-cause
  hypotheses from the entered topic labels and anchor entity labels. Used as "stance
  targets" for the jury — each juror votes confirm/refute per hypothesis.
- **Inputs:** query, sub_questions, topic_labels, anchor_labels
- **Outputs:** list of `{id: "H1", text: "..."}`
- **AI vs ML:** AI — Mistral-Small, `temp=0, seed=0`, JSON mode, 320 tok. Deterministic
  fallback: 3 generic hypotheses (internal change / external factor / pre-existing issue)
- **Hardcoded params:**
  - Max 4 hypotheses (line 201)
  - Model: `READ_ROUTER_MODEL = mistral-small-2506`
- **Traversal:** none
- **Known gap:** Hypotheses are formed from topic labels and entity names, not from
  integration-aware knowledge. For queries where relevant signals live in untopiced
  integrations, the hypotheses will miss the real mechanism.

---

### R4 — Personalized PageRank Recall
- **Module:** `brain/read/ppr.py` · `ppr_recall()` at line 45
- **What it does:** For each sub-question independently, runs Personalized PageRank from
  that sub-question's seeds over the trust-weighted undirected data graph (hub-penalty
  baked in). Per-subq scores are normalized then summed (a node relevant to multiple
  sub-questions floats up). Anchors are forced into the pool even if PPR ranked them low.
- **Inputs:** KG, scope dict
- **Outputs:** `(pool, per_subq_preview)` — pool of `[(node_id, merged_score)]` capped at
  `PPR_TOP_N = 200`
- **AI vs ML:** Pure ML / graph algorithm — `networkx.pagerank()`, alpha=0.85
- **Hardcoded params:**
  - `PPR_ALPHA = 0.85` — restart probability (config line 461)
  - `PPR_TOP_N = 200` — candidate pool size (config line 462)
  - `PPR_HUB_PENALTY = 1.0` — edge weight divided by `(1 + ln(deg))^penalty` (line 463)
  - Edge inclusion: only `MENTIONS`, `SHARED_ENTITY`, and `REL_*` edges admitted by
    default; `REFERENCES`/`SIMILAR_TO`/`TEMPORAL_NEAR` excluded unless
    `PPR_ADMIT_WEAK_EDGES=1` (graph.py:29-34)
  - `RECALL_WIDE` flag (default OFF): when ON, adds the recall-universe signals at
    score=0.0 to the pool (ppr.py lines 71-74)
- **Traversal:** Full PPR over the data graph starting from cosine-anchored seeds.
  The graph edges PPR traverses are: `MENTIONS` (signal→entity, trust 0.7),
  `SHARED_ENTITY` (signal↔signal, trust 0.9), `REL_*` (entity→entity, trust 0.8).
  `HAS_TOPIC` / `SUBTOPIC_OF` are excluded from PPR (topic nodes not in the PPR graph).
- **Known gap (audit finding: under-reach):** PPR is bounded by scope seed quality.
  If the anchors don't point toward GitHub commits (e.g. 51 promo-code commits) or
  Slack messages, those nodes never get PPR mass even if they exist in the graph.
  The graph edges connecting those nodes to scope (SIMILAR_TO, TEMPORAL_NEAR) are
  deferred (§3b, default OFF), so there are literally no paths for PPR to traverse.

---

### R5a — Score (Deterministic ML)
- **Module:** `brain/read/score.py` · `score_nodes()` at line 51
- **What it does:** Assigns a deterministic relevance score in [0,1] to every PPR
  candidate. Default = EmbeddingGemma cosine(query_emb, node_emb). Optional cross-encoder
  via FlagEmbedding if installed.
- **Inputs:** query string, query_emb (from scope, reused), node_ids list, KG
- **Outputs:** `{node_id: float}` dict
- **AI vs ML:** Pure ML — numpy dot product over precomputed 768-d vectors. Zero LLM.
- **Hardcoded params:**
  - `JURY_SCORER = "cosine"` — default scorer (config line 451)
  - `JURY_PREFILTER = 1` — pre-filter: drop nodes below `JURY_SCORE_FLOOR = 0.45` before
    jury (config lines 501-502). The spec's "<0.45 = unrelated" line; measured.
  - `RECALL_WIDE` wide-recall: also admit top-K-by-cosine above the filtered set
    (investigate_all.py lines 223-226)
- **Traversal:** none — batch cosine
- **Known gap:** Cosine scores query against node embedding. Structured-signal embeddings
  are enriched (embed_text from field templates), which is better than raw stub
  text — but if the query vector doesn't align with the integration's language domain,
  structured telemetry may score below 0.45 even when relevant.

---

### R5b — Node Jury
- **Module:** `brain/read/jury.py` · `judge()` at line 134
- **What it does:** Swarm of Ministral-3B jurors, one per candidate node, each reading
  only that node's text in a fresh context. Each juror votes: `relevant` (bool) +
  `stance` per hypothesis (confirm/refute/neutral) + verbatim `evidence_span` + `suggest_next`.
  Grounding lock: any non-neutral stance requires a verbatim quote; re-validated in code —
  if the quote is not a real substring, stance → neutral.
  `JURY_VOTES = 3` votes per node; majority aggregation in `_aggregate()`.
- **Inputs:** KG, node_ids (pre-filtered by score floor), question, hypotheses list
- **Outputs:** list of per-node aggregate dicts
- **AI vs ML:** AI (LLM swarm) + code reduce. Ministral-3B, `temp=0, seed=0`,
  JSON mode, 280 tok. `llm.judge_batch()` round-robins 3 API keys for ~3× RPS.
- **Hardcoded params:**
  - `JURY_VOTES = 3` (config line 440)
  - `JURY_CONCURRENCY = 30` — max in-flight calls (line 441)
  - `JURY_NODE_TEXT_MAX = 1200` chars per node shown to a juror (line 458)
  - Verbatim substring check: min length 3 chars, whitespace/case insensitive (jury.py:64-74)
  - 3B model: `JURY_MODEL = ministral-3b-2512` (config line 426)
- **Traversal:** Each juror sees only ONE node plus its 6 nearest-trust neighbors as
  text (`node_context()`, graph.py:397). No multi-hop.
- **Known gap:** Jurors see only 1,200 chars of node text; long signals truncate. Jurors
  also see only 6 neighbor labels — not the full graph structure that contextualizes
  a node's importance.

---

### R5c — Reduce (Code Funnel)
- **Module:** `brain/read/reduce.py` · `reduce()` at line 66
- **What it does:** Two-filter gate — BOTH must pass: `ml_score ≥ JURY_SCORE_FLOOR (0.45)`
  AND `consensus ≥ 2/3` AND `span_grounded`. Then dedup by embedding cosine ≥ 0.95
  (keep highest-ml rep). Tally hypothesis votes across survivors. Aggregate `suggest_next`
  hints for the frontier.
- **Inputs:** jury_results list, ml_scores dict, KG, hypotheses list
- **Outputs:** `{survivors, hyp_tally, suggest_next, stats}`
- **AI vs ML:** Pure code — no LLM, no ML at this stage
- **Hardcoded params:**
  - `JURY_SCORE_FLOOR = 0.45` (config line 456)
  - `JURY_CONSENSUS = 2/3` (line 457)
  - `READ_DEDUP_COSINE = 0.95` (line 490)
- **Traversal:** none
- **Known gap:** The floor is calibrated to cosine separation measured on the checkout
  query corpus. For queries about other domains (e.g. DTF printing, shipping), the
  cosine distribution shifts and the 0.45 floor may be too tight or too loose.

---

### R5.5 — Event Scan (Telemetry)
- **Module:** `brain/read/events.py` · `scan()` at line 258
- **What it does:** Directly scans structured behavioral/payment telemetry streams
  (amplitude events, mixpanel events, stripe charges, posthog events, sentry/datadog logs).
  Gate: (1) cosine to scoped query+topics ≥ 0.40; (2) coherence with jury survivors
  (shared entity, survivor cosine ≥ 0.38, lexical overlap, or same integration).
  Derives: total events, distinct actors, failure/success counts, version breakdown,
  top errors, sample rows.
- **Inputs:** KG, query_emb, focus_terms, survivor_ids, integration plan
- **Outputs:** structured telemetry dict or None if no match
- **AI vs ML:** Pure ML + field-extraction code. `kg.topk_signals()` restricted to
  telemetry streams, then coherence gate via `_passes_coherence_gate()`. Zero LLM.
- **Hardcoded params:**
  - `READ_EVENT_STREAMS = "events,charges,event_segmentation,logs,transactions"` (config line 537)
  - `READ_EVENT_RELEVANCE_COSINE = 0.40` (line 539)
  - `READ_EVENT_SURVIVOR_COSINE = 0.38` (line 540)
  - `READ_EVENT_SCOPE_BLEND = 0.55` — query/context blend weight (line 541)
  - `READ_EVENT_MAX_SCAN = 800` events candidates scanned (line 542)
  - `READ_EVENT_MIN_RELEVANT = 5` — below → skip entirely (line 543)
  - `READ_EVENT_TOP_ACTORS = 12` (line 544)
  - Hardcoded field-name lists: `_EVENT_NAME_KEYS`, `_ACTOR_KEYS`, `_VERSION_KEYS`,
    `_PROMO_KEYS`, `_ERROR_KEYS`, `_STATUS_KEYS` (events.py lines 15-25)
  - `_FAIL_STATUS` / `_OK_STATUS` hardcoded sets (lines 27-30)
  - Flag: `READ_EVENT_SCAN = 1`
- **Traversal:** Cosine kNN over telemetry-stream signals, then coherence join
- **Known gap (audit finding: Stripe revenue missing):** Stripe's `charges` stream IS
  included in `READ_EVENT_STREAMS`. But telemetry coherence gate requires survivor_cosine
  ≥ 0.38 OR shared_entity. If Stripe signals were not survivors (not topiced), the
  coherence gate blocks them. The audit found no revenue impact was produced — Stripe
  charges likely failed the coherence gate since the survivors were mostly narrative
  (Jira/Zendesk) signals from topic scope.

---

### R6 — Frontier Expansion
- **Module:** `brain/read/ppr.py` · `frontier()` at line 78
- **What it does:** After the jury, if survivors are thin (< `FRONTIER_MIN_SURVIVORS = 8`),
  expands from survivors' neighbors weighted by `ml_score × edge_trust`. Optionally nudged
  by cosine to `suggest_next` hints (+0.3 ×). New seeds → `run_ppr()` → jury → reduce.
  Loop up to `FRONTIER_WAVES = 3`.
  **Frontier fidelity:** signal frontier nodes outside `allowed_signals` (topic scope) are
  skipped to prevent drift into off-topic narratives.
- **Inputs:** KG, survivors, suggest_next hints, exclude set, allowed_signals set
- **Outputs:** `{node_id: weight}` seed dict for next PPR wave
- **AI vs ML:** Pure ML + graph traversal — no LLM; cosine blending for suggest_next
- **Hardcoded params:**
  - `FRONTIER_MIN_SURVIVORS = 8` — trigger threshold (investigate_all.py line 27)
  - `FRONTIER_WAVES = 3` (config line 464)
  - `FRONTIER_TOP_K = 6` — consensus frontier nodes (config line 465)
  - Suggest-next cosine weight: `0.3 × cosine` (ppr.py line 107)
  - New frontier candidates capped at 80 per wave (investigate_all.py line 285)
  - `FRONTIER_STAY_IN_SCOPE = 1` (config line 516) — signal frontier respects topic scope
  - `RECALL_FRONTIER_LOOSEN = 0` (default OFF) — when ON expands over recall_universe
- **Traversal:** BFS one-hop from survivors along all edge types, then mini-PPR from
  scored frontier seeds
- **Known gap:** Frontier fidelity (stay in topic scope) blocks expansion into untopiced
  integrations even when they are clearly relevant. The loosen flag is the fix but
  is default-off.

---

### R7 — Bound (PCST Steiner Tree)
- **Module:** `brain/read/bound.py` · `bound()` at line 20
- **What it does:** Turns the ~15-40 survivor nodes (a set) into a connected subgraph
  by approximating a Prize-Collecting Steiner Tree via `networkx.algorithms.approximation.steiner_tree`.
  Terminals = top-prize survivors. Bridge (Steiner) nodes stitched along cheapest edges.
  Survivors in different components stay disconnected-but-relevant.
- **Inputs:** KG, survivors list, max_nodes
- **Outputs:** `{nodes, edges, terminals, steiner_added, stats}`
- **AI vs ML:** Pure graph algorithm — no LLM, no ML
- **Hardcoded params:**
  - `SUBGRAPH_MAX_NODES = 50` — PCST target size (config line 473)
  - `edge cost = 1/trust` from graph.py (config `EDGE_TRUST` dict)
  - Component membership cached at KG load time (no recompute per query)
- **Traversal:** Steiner tree approximation within each connected component
- **Known gap:** Steiner tree only connects nodes that share a graph component. Signals
  from different integrations may be in separate components (no SHARED_ENTITY or REL_
  edges between them), so their connection won't be bridged even if semantically related.

---

### R7.5 — Critic (Gap Fill) — FLAG-OFF by default
- **Module:** `brain/read/critic.py` · `fill_gaps()` at line 44
- **What it does:** After binding survivors, checks which anchor entities and priority
  integrations have ZERO survivor coverage. Pulls candidates for those gaps via entity
  neighbors or semantic search, then runs them through the same jury→reduce gate.
  Loop-until-dry (≤ 3 rounds, 2 dry stops). Purely additive.
- **Inputs:** KG, query, survivors, hyps, ml, scope, int_plan
- **Outputs:** `{added, rounds, gaps_remaining}`
- **AI vs ML:** Jury (LLM) + score (ML cosine) — same pipeline as R5
- **Hardcoded params:**
  - `READ_CRITIC = 0` — default OFF (config line 691)
  - `CRITIC_MAX_ROUNDS = 3` (line 692)
  - `CRITIC_STOP_DRY_ROUNDS = 2` (line 693)
  - `CRITIC_GAP_PULL_K = 12` (line 694)
- **Traversal:** Entity neighbors (`kg.neighbors(entity_id)`) or semantic lookup per integration
- **Known gap:** Coverage gap is detected by checking anchor ENTITIES and priority
  integrations. An entire class of integrations (Slack, Confluence, Figma, Notion, GDrive)
  may not appear as anchor entities or in the top-5 priority plan even though they hold
  relevant evidence.

---

### R8 — Hypothesize (Abductive Reasoning)
- **Module:** `brain/read/investigate.py` · `investigate()` at line 136
- **What it does:** Mistral-Medium reads the distilled evidence pack (F1..Fn facts
  + E1..En telemetry + timeline + graph chains + preliminary tally) and proposes 2-4
  competing root-cause hypotheses. For each: statement, evidence_for (F#/E# refs),
  evidence_against, assessment (likely/possible/ruled_out), rationale. Judges causality
  from the TIMELINE — a cause must precede effects. Only uses provided facts.
- **Inputs:** KG, query, sub_questions, reduced (survivors + tally), bound (Steiner subgraph)
- **Outputs:** `{reasoning, primary, hypotheses, evidence_pack}`
- **AI vs ML:** AI — Mistral-Medium `SYNTH_MODEL`, `temp=0, seed=0`, JSON mode, 900 tok.
  Fallback: tally-derived hypotheses from the jury scoreboard if LLM unavailable.
- **Hardcoded params:**
  - `EVIDENCE_PACK_TOP_K = 30` — survivors passed to the model (config line 582)
  - `EVIDENCE_TIMELINE_LIMIT = 40` (line 583)
  - `SYNTH_MODEL = mistral-medium-2505` (config line 427)
  - Stable survivor order: chronological + ml_score + dedup fingerprint (investigate.py
    lines 21-46). Fingerprint strips repeated boilerplate patterns:
    `"checkout success rate fell from..."`, `"multiple customers report..."`,
    `"after the v2.2.1v deploy..."` — HARDCODED strings at lines 22-28.
- **Traversal:** Reads the pre-assembled evidence pack — no new graph traversal
- **Known gap (audit finding: weak grounding):** If only ~5-15 survivors exist (the
  bounded set from topic-scoped recall), the model reasons over a partial picture.
  The 23% claim-entailment rate in the audit reflects that many model-generated statements
  went beyond what the slim survivor set actually entails.

---

### R8.5 — Agent (Read-Only DB Explorer)
- **Module:** `brain/read/agent.py` · `explore()` at line 288
- **What it does:** Bounded ReAct loop (Mistral-Medium) with read-only graph tools.
  Phase 1 (always): deterministic preflight — schema, timeline, integration overviews,
  integration searches, aggregate_events, top-survivor open. Phase 2 (LLM ReAct):
  model chooses next tool, we execute, feed back observation, repeat ≤ `AGENT_MAX_STEPS`.
  Findings → folded into evidence pack as extra F-facts. Every returned node_id validated
  as real.
- **Tools available:** `schema`, `search`, `search_integration`, `integration_overview`,
  `search_facts`, `get_node`, `neighbors`, `compare`, `find_path`, `evidence_timeline`,
  `aggregate_events`, `finish`
- **Inputs:** KG, query, primary_hypothesis, survivors, scope, integration_plan
- **Outputs:** `{steps, findings, extra_node_ids, summary}`
- **AI vs ML:** AI (LLM ReAct) + deterministic preflight. Model: `AGENT_MODEL =
  mistral-medium-2505`, JSON mode, 700 tok.
- **Hardcoded params:**
  - `READ_AGENT = 1` (config line 553)
  - `AGENT_MAX_STEPS = 8` (line 555)
  - `AGENT_MIN_STEPS = 3` — finish blocked until this many tools used (line 558)
  - `AGENT_SEARCH_K = 10` (line 556)
  - `AGENT_PREFLIGHT = 1` (line 559)
  - Preflight plan: schema + timeline + 2× (overview + search) per top-2 integrations +
    aggregate_events + top-survivor open (agent.py lines 116-131)
  - System prompt hardcodes tool list and integration plan formatting (lines 25-68)
- **Traversal:** Uses `tools.py` which wraps KG methods: `explore_topic()`,
  `search_integration()`, `expand_node()`, `neighbors()`, `compare()`, `find_path()`
- **Known gap:** The agent searches priority integrations from `integration_plan`. But
  the plan is advisory — the agent may still converge on the same narrow topic the main
  pipeline already visited rather than branching to under-searched integrations.

---

### R9 — Debate (PM vs Engineer)
- **Module:** `brain/read/debate.py` · `debate()` at line 20
- **What it does:** Two-lens review of the proposed root cause over the evidence pack.
  PM lens: real-world impact (who, how many, business cost, citations). Engineer lens:
  challenges causation vs correlation, timeline order, graph-chain support, confounders,
  missing data. Reconciles into confidence: `high`/`medium`/`low`.
- **Inputs:** query, primary_statement, evidence_pack (facts + events + timeline + chains)
- **Outputs:** `{pm_view, eng_view, counter_evidence, missing_data, confidence}`
- **AI vs ML:** AI — Mistral-Medium, `temp=0, seed=0`, JSON mode, 800 tok.
- **Hardcoded params:**
  - `SYNTH_MODEL = mistral-medium-2505`
  - JSON constraint: confidence must be exactly "high"/"medium"/"low"
  - Fallback: `confidence = "medium"` on LLM failure
- **Traversal:** none — reads assembled evidence pack
- **Known gap (audit finding: flip-flopping confidence):** The old confidence was unstable
  because the root-cause NLI check (in R11) could flip it independently. This is now
  gated by `ANSWER_GROUNDING_DOWNGRADE = 0.5` (only downgrade when genuinely poor).
  But the debate still reasons from a potentially thin evidence pack.

---

### R10 — Synthesize (Narrative + Evidence Chain)
- **Module:** `brain/read/synthesize.py` · `synthesize()` at line 135
- **What it does:** Mistral-Medium writes the final case-file narrative as structured
  markdown: opening → "## What happened" → "## Measured impact" → "## Verdict". Must
  include MANDATORY ANCHORS (key grounded facts). Evidence chain = per-claim citations
  (F#/E#). Falls back to deterministic `build_expanded_narrative()` from detective.py
  if LLM output is too short or under-cited.
- **Inputs:** KG, query, r8 (hypotheses + evidence pack), debate_out, digests,
  bound, agent_out
- **Outputs:** `{root_cause, confidence, narrative, evidence_chain, ruled_out,
  missing_data, counter_evidence, caveat, grounding}`
- **AI vs ML:** AI — Mistral-Medium (`SYNTH_MODEL`), `temp=0, seed=0`, JSON mode,
  `SYNTH_MAX_TOKENS = 3200`
- **Hardcoded params:**
  - Narrative quality check: `SYNTH_NARRATIVE_MIN_CHARS = 900`, requires `"## What happened"`,
    F-cites ≥ 4, E-cites ≥ 2, anchor hits ≥ max(3, len/2) (synthesize.py lines 97-113)
  - `SYNTH_DOSSIER_MAX_CHARS = 90000` cap on dossier fed to LLM (config line 587)
  - Ruled-out hypotheses formatted separately via `_ruled_out_llm()` (Mistral-Small)
  - Caveat triggers: minority-integration evidence (< 34%), low evidence survivors (≤ 4)
  - Hardcoded boilerplate pattern strips in `_fact_fingerprint()`:
    investigate.py lines 22-28 — `"checkout success rate fell from..."`, `"v2.2.1v deploy"`,
    `"multiple customers report..."`.
  - Hardcoded beat kinds in detective.py `_beat_kind()` lines 268-289 — recognizes
    `v2.2.` pattern, checkout/promo/success-rate/conversion/cart specific strings.
  - Score downgrade pattern in detective.py `_relevance_score()` lines 377-387 —
    explicitly penalizes `stock`, `fulfilled`, `shipped`, `carrier`, `package` words
    on checkout queries. Contains hardcoded string `"92%", "61%", "95.7%"` bonuses (line 387).
- **Traversal:** Reads assembled dossier (timeline + chains + edges + facts + telemetry)
- **Known gap (audit finding: non-monotonic funnel, timeline leading with unrelated
  signal):** Narrative construction order and beat selection use `_pick_key_beats()` which
  applies a complex scoring with hardcoded checkout-domain weights. For other query domains
  these heuristics are wrong.

---

### R11 — NLI Gate (Grounding Check)
- **Module:** `brain/read/synthesize.py` · `_nli_gate_chain()` at line 76 and
  the root-cause NLI check at lines 192-201
- **What it does:** For each evidence chain claim, retrieves the premise text (normalized_text
  or embed_text or label + quote), calls `verifier.entailment_score(premise, claim)`,
  checks score ≥ `ANSWER_NLI_ENTAIL_MIN = 0.5`. Separately checks the root-cause sentence
  against all F/E facts. If pass_rate < `ANSWER_GROUNDING_DOWNGRADE = 0.5`, confidence
  is downgraded. If root cause not entailed AND confidence = "high", caps to "medium".
- **Inputs:** evidence chain list, evidence pack (facts + event_premise), KG
- **Outputs:** annotated chain with `entailed` flag, `checked`/`entailed` counts, `pass_rate`
- **AI vs ML:** ML — `verifier.entailment_score()` uses DeBERTa-NLI (the same model
  used in the write-path `brain/verifier.py`)
- **Hardcoded params:**
  - `ANSWER_NLI_ENTAIL_MIN = 0.5` (config line 494)
  - `ANSWER_GROUNDING_DOWNGRADE = 0.5` (line 522) — only downgrade when below 50%
- **Known gap (audit: 23% entailment):** The NLI model is a generic MNLI DeBERTa.
  For short claims derived from aggregated telemetry (E-refs), the premise is a single
  telemetry event record that cannot entail an aggregate claim — by construction this
  will show low entailment regardless of correctness.

---

### R12 — Report Composer (Deterministic)
- **Module:** `brain/read/report/composer.py` · `compose()` at line (wrapped in
  investigate_all.py lines 546-550)
- **What it does:** Deterministic, pure code, no LLM/network. Classifies archetype
  (`incident` / `lookup`), builds coverage dict, builds sections/territories/actions.
  Additive — failure is non-fatal (wrapped in try/except in investigate_all.py).
- **Inputs:** full investigation result dict
- **Outputs:** `{archetype, coverage, sections}`
- **AI vs ML:** Pure code
- **Traversal:** none — post-processing of result dict

---

## Key Knob Table (all in `brain/config.py`)

| Knob | Default | Meaning |
|------|---------|---------|
| `SCOPE_MIN_TOPIC_COSINE` | 0.35 | Minimum cosine to enter a topic |
| `SCOPE_TOP_TOPICS` | 3 | Max topics entered |
| `SCOPE_TOP_ANCHORS` | 8 | Seed nodes per sub-question |
| `PPR_ALPHA` | 0.85 | PPR restart probability |
| `PPR_TOP_N` | 200 | Candidate pool size |
| `PPR_HUB_PENALTY` | 1.0 | Hub dampening exponent |
| `PPR_ADMIT_WEAK_EDGES` | 0 (OFF) | Admit REFERENCES/SIMILAR_TO/TEMPORAL_NEAR to PPR |
| `JURY_SCORE_FLOOR` | 0.45 | ML cosine floor for jury admission |
| `JURY_CONSENSUS` | 0.667 | Fraction of jurors that must agree |
| `JURY_VOTES` | 3 | Votes per node |
| `JURY_NODE_TEXT_MAX` | 1200 | Chars of node text shown to a juror |
| `FRONTIER_WAVES` | 3 | Max expansion loops |
| `FRONTIER_MIN_SURVIVORS` | 8 | Thin threshold triggering expansion |
| `FRONTIER_STAY_IN_SCOPE` | 1 (ON) | Block frontier from leaving topic scope |
| `RECALL_WIDE` | 0 (OFF) | Enable 5-lens wide recall universe |
| `READ_EVENT_SCAN` | 1 (ON) | Enable telemetry scan |
| `READ_EVENT_RELEVANCE_COSINE` | 0.40 | Min cosine for telemetry relevance |
| `READ_EVENT_SURVIVOR_COSINE` | 0.38 | Min cosine to survivor for coherence |
| `READ_AGENT` | 1 (ON) | Enable read-only agent explorer |
| `AGENT_MAX_STEPS` | 8 | Max tool calls |
| `READ_CRITIC` | 0 (OFF) | Enable gap-fill critic loop |
| `ANSWER_NLI_ENTAIL_MIN` | 0.5 | NLI threshold for entailment |
| `ANSWER_GROUNDING_DOWNGRADE` | 0.5 | Pass-rate below which confidence degrades |
| `SUBGRAPH_MAX_NODES` | 50 | PCST target size |
| `EVIDENCE_PACK_TOP_K` | 30 | Max survivors passed to R8 reasoner |

---

## Edge Trust Ladder (graph.py, config.py line 479-483)

| Edge Type | Trust | PPR Admitted (default) |
|-----------|-------|------------------------|
| REFERENCES | 1.0 | NO (deferred §3b, OFF) |
| SHARED_ENTITY | 0.9 | YES |
| REL_* | 0.8 | YES |
| MENTIONS | 0.7 | YES |
| SIMILAR_TO | 0.5 | NO (deferred §3b, OFF) |
| TEMPORAL_NEAR | 0.4 | NO (deferred §3b, OFF) |
| HAS_TOPIC | 0.3 | NO (navigational only) |
| ENTITY_TOPIC | 0.3 | NO |
| SUBTOPIC_OF | 0.2 | NO |

---

## Model Usage Summary

| Stage | Model | Temp | Tokens | Purpose |
|-------|-------|------|--------|---------|
| R0 route | mistral-small-2506 | 0 | 120 | Route classification |
| R0.5 think | mistral-small-2506 | 0 | 300 | Planning CoT |
| R1 decompose | mistral-small-2506 | 0 | 256 | Sub-question generation |
| R3.5 hypotheses | mistral-small-2506 | 0 | 320 | Candidate explanations |
| R5b jury | ministral-3b-2512 | 0 | 280 | Per-node categorical vote |
| R8 hypothesize | mistral-medium-2505 | 0 | 900 | Abductive reasoning |
| R8.5 agent | mistral-medium-2505 | 0 | 700 | Graph exploration |
| R9 debate | mistral-medium-2505 | 0 | 800 | PM/Eng dual review |
| R10 synthesize | mistral-medium-2505 | 0 | 3200 | Final narrative |
| R11 NLI | DeBERTa-MNLI | — | — | Entailment check |
| R12 report | (none) | — | — | Deterministic assembly |

---

## Confirmed Audit Gaps (cross-referenced to stages)

| # | Finding | Root stage | Mechanism |
|---|---------|-----------|-----------|
| G1 | Slack/Confluence/Figma/Notion/GDrive not surfaced | R2 scope | Topic entry misses if signals untopiced or topic cosine < 0.35 |
| G2 | Only 3/51 GitHub promo-code commits surfaced | R4 PPR + R2 | Commits in separate component; no SIMILAR_TO/TEMPORAL_NEAR edges to bridge; frontier blocked by scope |
| G3 | No Stripe revenue impact | R5.5 events | Coherence gate: Stripe charges have no survivor neighbors from topic scope |
| G4 | 23% claim entailment | R11 NLI | E-ref premises are single events, can't entail aggregates; claim text diverges from source |
| G5 | Non-monotonic funnel (reached-checkout > added-to-cart) | R10 synthesis | Hardcoded checkout-domain beat scoring; wrong counts pulled from topic-scoped events |
| G6 | Timeline leads with unrelated signal | R8/R10 | `_ordered_fact_beats` prioritizes temporal order; Steiner tree adds bridge nodes that may not be topically central |
| G7 | Flip-flopping pivot tool / inconsistent counts | R10 + digests | Stage log (digests) and synthesis inconsistency; hardcoded boilerplate strips create non-deterministic fingerprints |
| G8 | Under-reach overall (259 relevant signals in 5 integrations missed) | R2 + R4 + R6 | Topic scope → PPR scope → frontier fidelity chain all block exit from the entered topic communities |

---

## Data Flow Diagram (simplified)

```
Query
  │
  ├─ embed() ──────────────────► query_emb (768d)
  │
  ├─ R2: topk_topics(qvec) ──► topics (≤3)
  │      members(topics) ────► scope_signal_ids (~50-300 signals)
  │
  ├─ R3: topk_entities+signals ► seeds {nid: weight}
  │
  ├─ R4: PPR(seeds, graph) ───► pool (≤200 candidates)
  │      graph edges: MENTIONS, SHARED_ENTITY, REL_*
  │
  ├─ R5a: cosine(qvec, pool) ─► ml_scores {nid: float}
  │       filter: ≥ 0.45 ────► jury_ids (~100-150)
  │
  ├─ R5b: Ministral-3B × 3 ──► jury_results [{consensus, stance, span}]
  │
  ├─ R5c: ml ≥ 0.45 AND
  │       consensus ≥ 0.667 ──► survivors (~10-40)
  │       dedup cosine ≥ 0.95
  │
  ├─ R5.5: topk(qvec, telemetry) ─► event_scan {counts, version_breakdown}
  │         coherence gate
  │
  ├─ R6: frontier(survivors) ─► new seeds → mini-PPR (if thin, ≤3 waves)
  │
  ├─ R7: Steiner-tree(survivors) ► bounded subgraph (≤50 nodes)
  │
  ├─ R8: Mistral-Medium ─────► hypotheses {H1,H2,...} + evidence_pack
  │
  ├─ R8.5: Agent ReAct ──────► extra_node_ids + findings
  │
  ├─ R9: Mistral-Medium ─────► {pm_view, eng_view, confidence}
  │
  ├─ R10: Mistral-Medium ────► narrative + evidence_chain
  │
  ├─ R11: DeBERTa-NLI ───────► entailment flags, confidence final
  │
  └─ R12: code only ─────────► report spec
```

---

*Generated by RECON agent, 2026-06-06. All file:line references verified against live codebase.*
