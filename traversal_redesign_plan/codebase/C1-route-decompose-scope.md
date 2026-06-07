# C1 — Route · Decompose · Scope (R0, R1, R2/R3, R3.5)

Precise line-by-line walkthrough of the four stages that decide WHERE the investigation
enters the graph, WHAT angles it searches, and WHICH nodes are visible to the
downstream PPR recall. These are the "AI plans the path" stages; every downstream
gap traces back to a decision made here.

---

## 1. R0 — Router (`brain/read/router.py`)

### Algorithm walkthrough

| Step | Location | What happens |
|------|----------|--------------|
| 1. Preamble strip | `_substantive_query()` lines 100-109 | Regex removes "hi / hello / can you tell me" prefix; routes on the real question. |
| 2. Pure-chitchat gate | `_is_pure_chitchat()` lines 116-122 | If stripped query is in `_PURE_CHITCHAT` frozenset (11 entries), → `chat` immediately without an LLM call. |
| 3. LLM classification | `route()` line 215 | `llm.complete_safe(...)` calls Mistral-Small (`READ_ROUTER_MODEL = mistral-small-2506`) JSON mode, `temp=0, seed=0`, 120 tokens. Outputs `{route, reason, confidence}`. |
| 4. Safeguard overrides | lines 221-226 | Two override checks applied AFTER LLM: `_safeguard_chat_override` (if LLM says `chat` but heuristic says otherwise, override) and `_safeguard_lookup_override` (if LLM says `investigation` but query has strong retrieval verbs without causal words, override to `lookup`). |
| 5. Heuristic fallback | lines 230-232 | If LLM unavailable or unparseable: `_heuristic(query)` — keyword scan of `_INVESTIGATE_HINTS` / `_LOOKUP_HINTS`. |

### AI vs ML split

**AI (LLM):** Step 3 — Mistral-Small classification. Temp=0, seed=0, JSON mode. This is the only LLM call; output is categorical (never gated on `confidence` float).

**Deterministic code:** Steps 1, 2, 4, 5 — pure string matching, no ML.

### Hardcoded params and rules

| Param / Rule | Value | Location |
|---|---|---|
| `READ_ROUTER_MODEL` | `mistral-small-2506` | `config.py` (READ_ROUTER_MODEL) |
| `_PURE_CHITCHAT` frozenset | 11 entries: "hi", "hello", "hey", "yo", "thanks", "thank you", "help", "good morning", "good evening", "good afternoon", "what can you do", "who are you", "how can you help" | `router.py:78-82` |
| `_INVESTIGATE_HINTS` | 28 keyword patterns: "why", "cause", "drop", "dropping", "spike", "broken", "failing", "any issues", "any problems", etc. | `router.py:85-93` |
| `_LOOKUP_HINTS` | 12 keyword patterns: "show", "list", "find", "how many", "count", "status of", etc. | `router.py:94-97` |
| `_CAUSAL_HINTS` (safeguard) | 18 patterns: "why", "cause", "drop", "broke", "failing", "impact of" | `router.py:171-173` |
| `_STRONG_LOOKUP` (safeguard) | 16 patterns: "show me", "give me", "fetch", "list ", etc. | `router.py:174-176` |
| Safeguard chat override | Triggers when `llm_route=="chat"` but query is NOT pure chitchat AND heuristic says otherwise | `router.py:147-168` |
| Safeguard lookup override | Triggers when `llm_route=="investigation"` AND no causal hint AND a strong lookup phrase present | `router.py:179-194` |
| max_tokens | 120 | `router.py:216` |

### How topic and integration selection happen here

**None.** The router decides route category only. It does not select topics, integrations, or any graph structure. However, it is the gate that determines whether the graph is consulted at all:
- `chat` → LLM answers from memory; zero graph access.
- `lookup` → light semantic retrieval (`_lookup()` / `lookup_agent.run()`); no PPR or topic scope.
- `investigation` → the full RJR path including R2 topic scope.

### Concrete gaps

**G0 (route stability):** The "standalone follow-up" heuristic — injecting "this is a STANDALONE question, MEMORY RULE does NOT apply" into context (lines 206-210) — is a text injection into the LLM prompt, not a guaranteed gate. If the LLM interprets "who is impacted?" phrasing as a memory follow-up despite the explicit note, it will route to `chat` and return no data. The `pipeline_map.md` documents this as G5.

**Advisory only:** The classification happens before any graph is loaded. No information about what topics or data exist informs the routing decision. A query about a domain for which the graph has rich evidence but unusual vocabulary may route to `chat` or `lookup` rather than `investigation`.

---

## 2. R1 — Decompose (`brain/read/decompose.py`)

### Algorithm walkthrough

| Step | Location | What happens |
|------|----------|--------------|
| 1. LLM decompose | `decompose()` line 64 | Mistral-Small JSON mode, `temp=0, seed=0`, 256 tokens. System prompt: "senior product analyst" breaking the question into 3-5 non-overlapping sub-questions covering: (1) triggering change/deploy, (2) error signature, (3) impact (who/how many), (4) timeline. |
| 2. Clean and deduplicate | `_clean_list()` lines 36-47 | Strips bullets/punctuation, deduplicates by lowercased key, ensures each ends with `?`. Drops entries < 6 chars. |
| 3. Deterministic fallback | `_fallback()` lines 50-57 | 4-item template: "What recent change... relates to {q}?", "What error or failure signature...", "Who or what is impacted...", "What is the timeline..." |
| 4. Cap | line 71 | `return subs[:5]` — hard max of 5 sub-questions |

### AI vs ML split

**AI (LLM):** Step 1 — Mistral-Small. This is the only AI in this stage.

**Pure deterministic:** Steps 2, 3, 4.

### Hardcoded params and rules

| Param / Rule | Value | Location |
|---|---|---|
| `READ_ROUTER_MODEL` | `mistral-small-2506` | reused from config |
| 4-angle template fallback | deploy/release · error signature · impact · timeline | `decompose.py:52-56` |
| `max_tokens` | 256 | `decompose.py:65` |
| min sub-question length | 6 chars | `_clean_list:42` |
| min accepted sub-questions before fallback | 2 | `decompose.py:69` |
| max sub-questions | 5 | `decompose.py:71` |

### How topic and integration selection happen here

**None.** Sub-questions are generated from the natural language query alone. The decompose stage does NOT have access to:
- Which topics exist in the graph
- Which integrations have relevant signals
- What entities are in the KG

This means sub-questions cannot be integration-scoped (e.g., "check Stripe for failed charges", "check Sentry for PromoValidationError exceptions"). The `integration_plan.py` (R3.2) provides that prioritization later, but it does NOT feed back into sub-question generation.

### Concrete gaps

**Gap D1 — Generic decomposition, not graph-aware:** The sub-questions are always the same 4 angles (deploy/error/impact/timeline) regardless of what data the graph contains. For a query about a domain with rich doc/design/messaging data (Slack, Confluence, Figma), the sub-questions never say "check Confluence for runbooks" or "check Figma for design context".

**Gap D2 — No integration routing in sub-questions:** Each sub-question drives its own PPR wave from its own set of anchors (scope.py lines 121-126). If sub-questions are integration-agnostic, the anchors for each wave will cluster around the same high-cosine topic region, producing redundant PPR waves rather than diversified integration coverage.

**Gap D3 — Fallback template hardcodes the checkout domain implicitly:** The 4-angle template (deploy/error/impact/timeline) is well-suited for incident/regression queries but produces weak sub-questions for "how is our DTF printing quality?" or "what is the customer churn pattern?" where the signal is qualitative rather than incident-shaped.

---

## 3. R2 — Scope and R3 — Anchors (`brain/read/scope.py`)

This is the most critical stage for the redesign. It builds the bounded universe that ALL downstream stages operate on.

### Algorithm walkthrough — scope()

| Step | Location | What happens |
|------|----------|--------------|
| 1. Batch embed | `scope()` lines 82-86 | `embedder.embed([query] + sub_questions)` — one call to EmbeddingGemma-308M for all texts. `qvec = vecs[0]`, sub-question vecs cached in `vec_of`. |
| 2. Rank topics | lines 89-90 | `kg.topk_topics(qvec, k=max(SCOPE_TOP_TOPICS*3, 8))` — at most 9 topic/umbrella candidates ranked by cosine(query_emb, topic_centroid). Umbrellas are folded into the topic matrix at load time (`graph.py:263-264`). |
| 3. Apply floor + cap | lines 91-102 | Keep topics where `cosine >= SCOPE_MIN_TOPIC_COSINE (0.35)`, up to `SCOPE_TOP_TOPICS (3)`. If NO topic clears the floor, the best one is forced in (lines 99-102). |
| 4. Member expansion | lines 104-111 | For each entered topic, collect member signals (HAS_TOPIC edges). If topic is `umbrella`, also pull subtopics' members. |
| 5. Named integration fold | lines 113-117 | If query names a tool (detected by `_named_integration()`, lines 35-43), add ALL signals for that integration to `scope_signals`. |
| 6. Recall universe | lines 136-149 | Call `recall_universe.build(...)`. If `RECALL_WIDE=0` (default), returns `scope_signals` unchanged. If `RECALL_WIDE=1`, unions 5 grounded lenses (text cosine kNN, entity hops, time window, literal refs, named integration). |

### Algorithm walkthrough — _anchors_for() (R3)

| Step | Location | What happens |
|------|----------|--------------|
| 1. Entity anchors | line 58 | `kg.topk_entities(qvec, k=SCOPE_TOP_ANCHORS)` — top 8 entities by cosine to sub-question embedding (global, NOT restricted to scope). |
| 2. Signal anchors | lines 59-61 | `kg.topk_signals(qvec, k=SCOPE_TOP_ANCHORS, restrict=restrict_sigs or None)` — top 8 signals by cosine, restricted to `named_sigs OR scope_signals`. If restriction yields nothing, falls back to global. |
| 3. Seed dict | lines 65-73 | `{nid: clamped_cosine}` with entity upweight `* 1.1`. |

### Algorithm walkthrough — prelim_hypotheses() (R3.5)

| Step | Location | What happens |
|------|----------|--------------|
| 1. LLM hypothesize | `prelim_hypotheses()` line 186 | Mistral-Small JSON mode, `temp=0, seed=0`, 320 tokens. Input: query + sub_questions + entered topic labels (up to 6) + anchor entity labels (up to 12). Output: 2-4 `{id, text}` hypothesis objects. |
| 2. Fallback | lines 194-200 | 3 generic hypotheses: (H1) internal change/deploy; (H2) external/third-party; (H3) pre-existing issue. |
| 3. Cap | line 201 | `return hyps[:4]` |

### AI vs ML split

| Sub-stage | AI | ML | Code |
|-----------|----|----|------|
| Named integration detection | - | - | Regex string match (`_named_integration`) |
| Query embedding | - | EmbeddingGemma cosine | - |
| Topic ranking (R2) | - | numpy dot product over topic matrix | - |
| Floor + cap | - | - | Threshold comparison |
| Member expansion | - | - | HAS_TOPIC edge traversal |
| Anchor entity/signal search (R3) | - | numpy dot product over entity/signal matrices | - |
| Prelim hypotheses (R3.5) | Mistral-Small | - | - |
| Recall universe (WIDE) | - | EmbeddingGemma cosine kNN | - |

### Hardcoded params and rules

| Param | Value | Config key | File:line |
|-------|-------|------------|-----------|
| Topic floor cosine | 0.35 | `SCOPE_MIN_TOPIC_COSINE` | `config.py:470` |
| Max topics entered | 3 | `SCOPE_TOP_TOPICS` | `config.py:468` |
| Anchor seeds per sub-question | 8 | `SCOPE_TOP_ANCHORS` | `config.py:469` |
| Entity upweight | 1.1× | hardcoded | `scope.py:70` |
| Recall wide flag | OFF (0) | `RECALL_WIDE` | `config.py:662` |
| Recall text kNN k | 200 | `RECALL_TEXT_K` | `config.py:667` |
| Recall text cosine floor | 0.45 | `RECALL_TEXT_MIN_COSINE` | `config.py:668` |
| Recall entity hops | 2 | `RECALL_ENTITY_HOPS` | `config.py:663` |
| Recall entity max | 1500 | `RECALL_ENTITY_MAX` | `config.py:664` |
| Recall time window | 72 hours | `RECALL_TIME_WINDOW_H` | `config.py:665` |
| Recall universe max | 5000 | `RECALL_UNIVERSE_MAX` | `config.py:670` |
| Prelim hypotheses LLM | mistral-small-2506 | `READ_ROUTER_MODEL` | `config.py` |
| Prelim max hypotheses | 4 | hardcoded | `scope.py:201` |
| Max topic labels fed to hypotheses | 6 | hardcoded | `scope.py:181` |
| Max anchor entity labels fed to hypotheses | 12 | hardcoded | `scope.py:182` |
| Integration aliases | 5 entries (gdrive, teams) | `_INT_ALIASES` | `scope.py:31-32` |

### Named integration detection (`_named_integration`)

The query is lower-cased and matched against 18 integration slugs plus 5 aliases:

```
_INTEGRATIONS = ("jira", "linear", "github", "gitlab", "zendesk", "intercom", "slack",
                 "teams", "notion", "confluence", "figma", "gdrive", "stripe", "amplitude",
                 "mixpanel", "posthog", "datadog", "sentry")
_INT_ALIASES = {"google drive": "gdrive", "g drive": "gdrive", "microsoft teams": "teams",
                "ms teams": "teams", "google docs": "gdrive"}
```

Slug match uses `re.search(r'\b{slug}\b', q)` (word boundary). "Stripe" matches; "payment processor" does not.

### Integration plan (R3.2) — advisory only

`plan_integrations()` (`integration_plan.py:55-125`) ranks integrations by:
1. Named-tool bonus: `+4.0` (line 63)
2. Scope density bonus: `min(2.5, cnt/scope_size * 8.0)` (line 73)
3. Keyword-intent rules: 8 patterns (lines 19-36), e.g. `checkout|payment|promo` → stripe/amplitude
4. Semantic bonus: `avg_cosine * 2.5` for top-6 signals per integration (line 96)

Score threshold `< 0.45` → excluded (line 103). Output: ranked list of up to `INTEGRATION_PLAN_TOP=8` integrations with reasons and top streams.

**CRITICAL:** This plan is advisory only. It feeds R8.5 (agent) and R5.5 (event scan) preflight, but it does NOT:
- Change which topics are entered (R2 still runs its own cosine ranking)
- Change the PPR seed set (R3/R4 still use cosine anchors from scope signals)
- Change the recall universe (still topic-bounded unless RECALL_WIDE=1)

The plan's ranking can flag Stripe as priority-1 for a checkout query, but PPR recall will still start from jira/zendesk anchor signals because those are the highest-cosine signals in the entered checkout topic.

---

## 4. Data flow summary: query → scope_signal_ids

```
Query string
  │
  ├─ _named_integration() ─── regex match ──────────────────► named (str|None)
  │
  ├─ embedder.embed([query] + sub_qs) ──────────────────────► qvec, sub_vecs
  │
  ├─ kg.topk_topics(qvec, k=9) ── numpy dot ────────────────► ranked [(tid, cosine)]
  │       filter cosine >= 0.35, cap 3 ─────────────────────► topics (list, ≤3)
  │
  ├─ members(topics) ─── HAS_TOPIC edge traversal ──────────► scope_signals (set)
  │       + umbrella subtopic members
  │
  ├─ if named: kg.signals_for_integration(named) ───────────► scope_signals |= named_sigs
  │
  └─ (RECALL_WIDE=0) ────────────────────────────────────────► recall_universe = scope_signals
       (RECALL_WIDE=1) → 5 lenses union (text kNN, entity hops,
                          time window, refs, integration) ────► recall_universe (superset)
```

The `scope_signal_ids` set is the ONLY universe PPR (R4) and the jury (R5) can draw candidates from (when `RECALL_WIDE=0`).

---

## 5. Gaps and where the redesign must change them

### Gap S1 (CRITICAL): Scope is permanently topic-bounded when RECALL_WIDE=OFF

**Evidence:** `recall_universe.py:119` — `if not config.RECALL_WIDE: return set(scope_signals), {}`.

**What this means:** 3,444 of 3,555 signals have a HAS_TOPIC edge. But the scope enters at most 3 topic communities. For a "checkout" query, the entered umbrella "Failed Checkout Validatepromocode" has 758 members — but those members are NOT uniformly distributed across integrations. Stripe (200 signals, all route-S) has topic membership primarily in "Stripe Events", "Stripe Invoices", etc. — topics with low cosine to a checkout/promo query. Stripe's checkout-relevant signals reach topic membership only via ENTITY method (176 total across ALL integrations); most are untopiced or in the wrong topic for checkout queries.

**RECALL_WIDE is the implemented fix** (5-lens union including text cosine kNN over ALL signals). Default is OFF. The redesign must turn this ON or implement the equivalent as a default behavior.

**Current state of the graph (measured):**
- 3,555 signal nodes; 3,444 HAS_TOPIC edges = 96% topiced
- But coverage is not uniform: Stripe = 200 signals all route-S (structurally untopiced by geometry); only 176 total signals across ALL integrations reached topic via entity method
- The 758-member "Failed Checkout" umbrella is the primary checkout scope; Stripe charges do NOT appear there in significant numbers

### Gap S2 (CRITICAL): SCOPE_TOP_TOPICS=3 truncates relevant topic communities

**Evidence:** `scope.py:97-98` — `if len(topics) >= config.SCOPE_TOP_TOPICS: break`.

**What this means:** The graph has 104 leaf topics + 9 umbrellas = 113 navigational nodes. For a checkout query, ranked topics include:
- `Failed Checkout Validatepromocode` umbrella (758 members) — enters (rank 1)
- Multiple checkout sub-topics (131, 96, 80, 73, 69-member topics) — possibly ranks 2-9
- `Amplitude Events` (118 members) — may rank 4th or lower

If topics 4-9 are all checkout-relevant but below the cap, their signals are silently excluded. The audit finding of 52 Slack / 63 Confluence signals "dropped" despite having checkout-domain content traces to this: those signals may be in checkout sub-topics that ranked 4th+ in the cosine list.

**Redesign must:** Either raise `SCOPE_TOP_TOPICS` dynamically (e.g., all topics above 0.35 cosine, not just top 3) or use the topic hierarchy more aggressively (umbrella entry already pulls all subtopics via lines 109-111, which partially mitigates this for correctly-organized umbrellas).

### Gap S3: Integration plan (R3.2) is advisory and does not steer PPR seeds

**Evidence:** `integration_plan.py` is purely a scoring function that outputs a ranked dict. In `investigate_all.py:183`, it is computed and logged but NOT used to modify `sc["per_subq"]` seeds or `sc["scope_signal_ids"]`.

**What this means:** Even if the integration plan correctly identifies Stripe as the #1 priority tool for a checkout/revenue query (due to keyword-intent rule `checkout|payment|charge` → stripe at line 25), the PPR anchors are still pulled from within the topic-scoped signals. The highest-cosine signals in the checkout topic are narrative text (jira tickets, zendesk), not Stripe charges. So the PPR wave starts from jira/zendesk anchors and Stripe remains unreachable unless a SHARED_ENTITY edge bridges them.

**Redesign must:** Wire the integration plan output into anchor selection. If integration X scores above a threshold, force-seed PPR with the top-K cosine signals from integration X, not just from within the topic scope.

### Gap S4: Prelim hypotheses are formed from topic labels and entity names only

**Evidence:** `prelim_hypotheses()` at `scope.py:179-201`. Inputs are: query, sub_questions, topic_labels (up to 6), anchor_labels (up to 12).

**What this means:** The hypotheses are formed from strings like "Failed Checkout Validatepromocode" and entity names "v2.2.1", "promo-code". There is no integration-aware framing: the model doesn't know that Stripe charges exist, that GitHub has 51 promo-code commits, or that Slack has 52 messages about the outage. Hypotheses therefore mirror the topic label vocabulary and anchors — which are already the jira/zendesk narrative signals.

**Impact:** The jury (R5b) scores each node's stance against these hypotheses. A Stripe charge record has no natural language text aligning with "PromoValidationError is thrown in the checkout flow" (the hypothesis text), so it gets neutral stance → lower jury consensus → blocked at reduce gate. The hypotheses need integration-aware grounding to pull in evidence from structured integrations.

### Gap S5: Named integration detection is purely lexical

**Evidence:** `_named_integration()` at `scope.py:35-43`. Pure string matching: checks for slug in lowercased query using word boundary regex.

**What this means:** The user must say the exact integration slug ("stripe", "amplitude", "github") for the fold-in to trigger. Saying "our payment data", "our analytics", "our code repo" does not trigger named integration fold-in even though the intent is clear. This is a precision-over-recall design that misses implicit integration references.

### Gap S6: Decompose sub-questions are not graph-informed

**Evidence:** `decompose.py:60-71`. LLM only sees the query string (and optional context). It has no knowledge of which topics, entities, or integrations hold relevant data.

**What this means:** Each sub-question generates its own PPR wave from cosine-anchored seeds. But if sub-questions all embed similarly (e.g., all checkout-themed), their anchor seeds will cluster in the same topic region, producing redundant PPR waves rather than integration-diverse exploration.

**Redesign must:** Pass the integration plan's priority list (or top-3 integrations with their key signals) to the decompose prompt so sub-questions can be scoped per-integration: "sub-question 1: what changed in GitHub? sub-question 2: what Stripe charges failed? sub-question 3: what do Slack messages say about the issue?"

---

## 6. Exact threshold and flag table (all in `brain/config.py`)

| Config key | Default | Purpose | Redesign note |
|---|---|---|---|
| `SCOPE_MIN_TOPIC_COSINE` | 0.35 | Floor to enter a topic | May be too low — forces entry of marginally relevant topic; OR too high for oblique queries that miss all topics. Dynamic threshold needed. |
| `SCOPE_TOP_TOPICS` | 3 | Max topics entered | Should be raised or made dynamic (e.g., all topics >= floor, up to 8). Artificial cap is the root cause of integration under-reach. |
| `SCOPE_TOP_ANCHORS` | 8 | Seeds per sub-question | Could be raised to 12-16 if integration-diverse seeding is needed. |
| `RECALL_WIDE` | 0 (OFF) | Union 5 lenses for recall | Must be turned ON to fix G1/G8. The 5 lenses are implemented and proven additive-only. |
| `RECALL_TEXT_K` | 200 | kNN k for text lens | Fine for the current 3,555-signal corpus. |
| `RECALL_TEXT_MIN_COSINE` | 0.45 | Text lens cosine floor | Conservative — ensures only genuinely-aligned signals enter wide recall. |
| `RECALL_ENTITY_HOPS` | 2 | Multi-hop entity expansion | 2 hops is reasonable; 3 hops may over-expand. |
| `INTEGRATION_PLAN_TOP` | 8 | Integrations in plan | Adequate but plan is advisory only (must be wired to PPR seeds). |
| `PPR_ADMIT_WEAK_EDGES` | 0 (OFF) | Admit SIMILAR_TO/TEMPORAL_NEAR/REFERENCES to PPR | Deferred §3b. Must be ON when those edges are materialized. Critically needed for GitHub-to-Stripe temporal bridging. |
| `FRONTIER_STAY_IN_SCOPE` | 1 (ON) | Block frontier from leaving topic scope | Blocks expansion into untopiced integrations. Should be relaxed to `recall_universe` scope when RECALL_WIDE=ON. |

---

## 7. "AI plans the path" surface assessment

The goal of the redesign is: "AI PLANS the path — decides which umbrella/topic to enter, then which integrations, then what to look for and which edge types to follow." Current state:

| Planning decision | Who makes it now | How | Gap |
|---|---|---|---|
| Route (investigation/lookup/chat) | AI (Mistral-Small) | `router.py` | Generally correct; safeguards help |
| Sub-question angles | AI (Mistral-Small) | `decompose.py` | Integration-blind; generic 4-angle template |
| Which topics to enter | ML only (cosine kNN) | `scope.py:89-102` | AI has no input; capped at 3 |
| Which integrations to prioritize | Deterministic code | `integration_plan.py` | Keyword rules + density; correct but advisory |
| Which signals to anchor | ML only (cosine kNN) | `scope.py:_anchors_for` | Restricted to topic scope; Stripe/GitHub underweighted |
| What hypotheses to test | AI (Mistral-Small) | `scope.py:prelim_hypotheses` | Only sees topic labels + entity names; not integration-aware |
| How to traverse the graph | ML only (PPR) | `ppr.py` | AI has zero input; SHARED_ENTITY/MENTIONS only |
| Which edge types to follow | Hardcoded | `graph.py:_PPR_EDGE_OK` | SIMILAR_TO/TEMPORAL_NEAR/REFERENCES excluded (deferred §3b, OFF) |

**Conclusion:** The AI currently does planning at R0 (route), R1 (sub-questions), and R3.5 (prelim hypotheses), but none of these decisions feed back into the graph traversal. The ML+graph execution (PPR, anchors, scope) runs purely on cosine similarity and topic membership with hardcoded thresholds. The "AI plans the path" gap is that the plan (R3.2 integration priority) is computed but not wired to the execution (R3 anchors, R4 PPR seeds). The redesign must close this loop.

---

*Generated by C1 codebase agent, 2026-06-06. All file:line references verified against live codebase.*
*Graph measurements: 3,555 signal nodes, 595 entity nodes, 104 leaf topics, 9 umbrellas, 3,444 HAS_TOPIC edges (96% coverage), 13,356 SHARED_ENTITY edges.*
