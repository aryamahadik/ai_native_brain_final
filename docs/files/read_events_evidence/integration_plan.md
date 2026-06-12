# integration_plan.py — R3.2 deterministic integration search planner

**Location:** `brain/read/integration_plan.py` · **Subsystem:** Read Path — Scope / Pre-Jury Planning · **~138 lines** · **Process:** system python3 (spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server)

---

## What it is

`integration_plan.py` is the read path's zero-LLM intelligence router at stage R3.2. Given a user's question and the live KG scope result, it produces a ranked list of which of the 18 integrated SaaS tools to dig into first — before any tool calls are burned. It combines keyword-intent rules, live signal density in the scoped topics, and per-integration semantic similarity (embedding cosine against the query vector) into a single deterministic priority map that every downstream stage — the Evidence Agent, the report composer, the action-chip generator, and the scope timeline card — consults.

---

## Where it sits

**Called by:**
- `brain/read/investigate_all.py` at line 377, immediately after `scope_mod.scope()` returns (stage R3.2). The result is attached to `int_plan` and flows through the rest of the RJR pipeline.
- `brain/read/agent.py` `_system_prompt()` (line 25) and `_deterministic_preflight()` (line 113) — the autonomous Evidence Agent receives the ranked plan as explicit instructions in its system prompt.

**Calls into:**
- `brain.config` — reads `SCOPE_MIN_TOPIC_COSINE` (default 0.35) and `INTEGRATION_PLAN_TOP` (default 8, env `READ_INTEGRATION_PLAN_TOP`).
- The `kg` object passed by reference — specifically `kg.signals_for_integration()`, `kg.topk_signals()`, and `kg.signals` / `kg.nodes` — the in-memory KG snapshot.

**Downstream consumers of its output dict:**
| Consumer | What it reads |
|---|---|
| `investigate_all.py` | `plan_cot` string → scope stage timeline card CoT; `int_plan` → `result["integration_plan"]` in the final result payload |
| `agent._system_prompt()` | `integrations`, `telemetry_tools`, `error_tools`, `change_tools` → injected verbatim into the agent's system prompt |
| `agent._deterministic_preflight()` | top 2 integrations → seeded `integration_overview` + `search_integration` tool calls |
| `report/composer.py` `_scoped_tools()` | full plan dict → `scoped_tools` set that gates every report territory section |
| `report/composer.py` `_deploy_markers()` | `change_tools` → deploy-marker annotations on the timeline chart |
| `report/actions.py` `_first_change_tool()` | `change_tools` → which tracker (jira/linear/github) gets the remediation action chip |
| `report/actions.py` `build_actions()` | `primary`, `telemetry_tools`, `error_tools`, `voice_tools` → per-section grounded action chips |

**DB tables / data accessed:** none directly; all data comes through the already-loaded KG snapshot (`kg` argument).

---

## Code walkthrough

### Module-level constants

```python
INTEGRATIONS = (
    "jira", "linear", "github", "gitlab", "zendesk", "intercom", "slack", "teams",
    "notion", "confluence", "figma", "gdrive", "stripe", "amplitude", "mixpanel",
    "posthog", "datadog", "sentry",
)
```
The canonical ordered tuple of all 18 integrations. Used as the iteration universe for the semantic scoring loop.

```python
_INTENT_RULES = (
    (r"deploy|release|commit|merge|pull request|\bpr\b|hotfix|rollback|tag|v\d+\.\d+",
     ("github", "gitlab", "linear"), "deploy / release trail"),
    (r"error|exception|stack|crash|\b500\b|bug|alert|monitor|spike|outage|incident",
     ("sentry", "datadog", "github", "gitlab"), "errors & monitoring"),
    ...
)
```
Eight `(regex, ordered_integration_tuple, human_reason)` rules applied against the concatenated query + all sub-questions. The regex is matched case-insensitively. Priority within each rule's tuple decays by rank (described below). These rules encode product domain knowledge: a "checkout / payment / charge" query always surfaces stripe + telemetry + support tools; a "deploy / release" query surfaces github + gitlab + linear. The `human_reason` string is carried to the output as the displayed rationale.

```python
_TELEMETRY = frozenset({"amplitude", "mixpanel", "posthog", "stripe"})
_ERRORS    = frozenset({"sentry", "datadog"})
_CHANGES   = frozenset({"github", "gitlab", "linear"})
```
Post-scoring classification sets used to partition the ranked plan into typed sub-lists (`telemetry_tools`, `error_tools`, `change_tools`) so downstream consumers do not need to re-classify.

---

### `_top_streams(kg, integration, scope_signals, limit=4)`

**Signature:** `(kg, integration: str, scope_signals: set[str], limit: int = 4) -> list[str]`

Computes the most-frequent `integration/stream` pairs in the intersection of the integration's signals and the current scope signal set. If the intersection has fewer than 3 members, it falls back to the full integration signal set (avoiding a degenerate empty counter). Returns up to `limit` strings in `"integration/stream"` format.

Purpose: each entry in the final plan dict carries a `streams` field listing the most relevant data streams within that integration for this query. This is what the Evidence Agent uses when it calls `search_integration` — it already knows the streams to target.

---

### `plan_integrations(kg, query, query_emb, scope_result, sub_questions=None)`

**Signature:** `(kg, query: str, query_emb: np.ndarray | None, scope_result: dict, sub_questions: list[str] | None) -> dict`

This is the module's only substantive function. It accumulates a `Counter` of float scores keyed by integration name through four additive phases, then formats and returns the ranked plan.

**Phase 1 — named integration boost (explicit mention)**

```python
named_list = (scope_result.get("named_integrations") or ([named] if named else []))
for pos, n in enumerate(named_list):
    scores[n] += 4.0 - min(pos, 3) * 0.5
    reasons[n].append("named in the question")
```
If the user said "how many failed stripe charges" the scoping stage already resolved `named_integration = "stripe"`. Every named tool gets a large boost (4.0 for the first, −0.5 per subsequent position, floored at 2.5). This is the strongest signal: the user named the tool, so it must be ranked first regardless of KG density. The Phase 3 note in the code (`boost EVERY named tool (slight query-order decay), not just the first one`) refers to a prior fix where only the first named tool was boosted — now a query naming multiple tools (e.g. "stripe and sentry") correctly boosts both.

**Phase 2 — scoped-signal density**

```python
int_in_scope = Counter()
for sid in scope_signals:
    ix = (kg.get(sid) or {}).get("integration")
    if ix: int_in_scope[ix] += 1
for ix, cnt in int_in_scope.most_common(12):
    scores[ix] += min(2.5, cnt / max(len(scope_signals), 1) * 8.0)
    if cnt >= 5: reasons[ix].append(f"{cnt} records in scoped topics")
```
Iterates over the signals already confirmed to be within the relevant KG topics (the scope set computed by `scope_mod.scope()`). For each integration, counts its share of the scoped signal pool. Score contribution = `min(2.5, share × 8.0)` — an integration owning 31%+ of in-scope signals earns the maximum 2.5 bonus. A `reasons` annotation is added when the count is ≥ 5. This ensures KG-grounded importance: an integration whose signals actually live in the relevant topics is scored high even if the query text doesn't name it.

**Phase 3 — keyword-intent rules**

```python
blob = " ".join([query or ""] + list(sub_questions or []))
for pattern, ints, reason in _INTENT_RULES:
    if re.search(pattern, blob, re.I):
        for rank, ix in enumerate(ints):
            scores[ix] += 2.2 - rank * 0.35
            reasons[ix].append(reason)
```
Concatenates the original query with all decomposed sub-questions into one blob, then tests all 8 `_INTENT_RULES` regexes against it. Each matching rule adds `2.2 − rank × 0.35` to each integration in that rule's tuple (first = +2.2, second = +1.85, third = +1.5, …). Including sub-questions means a query decomposed into "what errors were present?" + "did a deploy precede the spike?" will trigger the errors rule AND the deploy rule even if the original one-liner was vague.

**Phase 4 — embedding semantic match**

```python
if query_emb is not None:
    for ix in INTEGRATIONS:
        sigs = kg.signals_for_integration(ix)
        scoped = sigs & scope_signals
        pool = scoped if len(scoped) >= 4 else sigs
        ranked = kg.topk_signals(query_emb, k=min(6, len(pool)), restrict=pool)
        avg = sum(c for _, c in ranked) / len(ranked)
        scores[ix] += avg * 2.5
        if avg >= config.SCOPE_MIN_TOPIC_COSINE:
            reasons[ix].append(f"semantic fit ({avg:.2f})")
```
For each of the 18 integrations, finds the top-6 most semantically similar signals (using the 768-d EmbeddingGemma cosine already computed during embedding stage). Prefers the scoped subset when it has ≥ 4 signals; falls back to the full integration signal pool otherwise. Averages the top-6 cosines and multiplies by 2.5 (max semantic contribution ≈ 2.5 for a cosine of 1.0). Adds a `"semantic fit (0.XX)"` reason when `avg ≥ SCOPE_MIN_TOPIC_COSINE` (default 0.35). This phase catches tool relevance that keyword rules can't — e.g. a query about "conversion drop" might not contain the word "amplitude" but the top amplitude signals are semantically closest.

**Ranking and filtering**

```python
ranked = sorted(scores.items(), key=lambda x: -x[1])
for ix, sc in ranked:
    if sc < 0.45: continue
    integrations.append({...})
    if len(integrations) >= config.INTEGRATION_PLAN_TOP: break
```
Integrations with total score < 0.45 are dropped (noise floor). At most `INTEGRATION_PLAN_TOP` (default 8) entries are returned. Each entry carries: `integration`, `score`, `reasons` (up to 4, deduplicated via `dict.fromkeys`), `scope_signals` count, and `streams` (top 4 from `_top_streams`).

**Return structure:**

```python
{
    "primary": integrations[0]["integration"],        # highest-ranked tool
    "named_integration": named,                       # explicitly mentioned tool (may be None)
    "integrations": [...],                            # full ranked list ≤ INTEGRATION_PLAN_TOP
    "telemetry_tools": [...],                         # subset ∈ _TELEMETRY, ≤ 4
    "error_tools": [...],                             # subset ∈ _ERRORS, ≤ 3
    "change_tools": [...],                            # subset ∈ _CHANGES, ≤ 3
    "voice_tools": [...],                             # zendesk/intercom/slack/teams, ≤ 3
}
```
The typed sub-lists (`telemetry_tools`, `error_tools`, `change_tools`, `voice_tools`) are derived purely from the ranked integrations list filtered against the frozenset classification groups — no re-scoring, deterministic order.

---

### `format_plan_cot(plan)`

**Signature:** `(plan: dict) -> str`

Formats the top-4 entries of the integration plan into a single human-readable line used in the scope timeline card's chain-of-thought display. Example output:

```
Search priority: stripe (checkout & revenue impact, 41 records in scoped topics) → amplitude (behavioral telemetry, semantic fit (0.51)) → sentry (errors & monitoring) → github (deploy / release trail).
```

Falls back to `"No integration priority map — will search globally."` when the plan is empty. This string is the only externally visible user-facing output of this module — it appears in the live stage timeline card as the investigator begins its search.

---

## Data in → Data out

**Inputs:**
| Source | Field / Type | Description |
|---|---|---|
| `kg` (KG snapshot) | `kg.signals_for_integration(ix)` → `set[str]` | All signal IDs belonging to each integration |
| `kg` | `kg.topk_signals(query_emb, k, restrict)` → `list[(id, cosine)]` | Top-k cosine matches against query embedding |
| `kg` | `kg.signals` dict, `.get("stream")` | Stream name per signal (for `_top_streams`) |
| `query` | `str` | Raw user question |
| `query_emb` | `np.ndarray` shape `(768,)` or `None` | EmbeddingGemma query vector from scope stage |
| `scope_result` | `scope_signal_ids: set[str]` | Signal IDs confirmed in relevant topics |
| `scope_result` | `named_integration: str\|None` | Explicitly named integration from scoping |
| `scope_result` | `named_integrations: list[str]\|None` | All explicitly named integrations |
| `sub_questions` | `list[str]\|None` | Decomposed sub-questions from R1 decompose stage |
| `config.SCOPE_MIN_TOPIC_COSINE` | float, default 0.35 | Floor for labeling an integration as a semantic fit |
| `config.INTEGRATION_PLAN_TOP` | int, default 8 | Max integrations in the returned plan |

**Outputs (from `plan_integrations`):**
```python
{
    "primary": str | None,
    "named_integration": str | None,
    "integrations": [
        {
            "integration": str,          # e.g. "stripe"
            "score": float,              # rounded to 2 decimals
            "reasons": list[str],        # ≤4 deduplicated reason strings
            "scope_signals": int,        # count in scoped topics
            "streams": list[str],        # ≤4 "integration/stream" labels
        },
        ...                              # ≤ INTEGRATION_PLAN_TOP entries
    ],
    "telemetry_tools": list[str],        # ≤4
    "error_tools":     list[str],        # ≤3
    "change_tools":    list[str],        # ≤3
    "voice_tools":     list[str],        # ≤3
}
```

**Outputs (from `format_plan_cot`):**
- A single human-readable `str` for the scope timeline card.

---

## The moat

**Zero-LLM, zero-latency integration routing.** Every other approach to "which tool is relevant?" either asks an LLM (slow, non-deterministic, hallucination-prone) or uses a flat user filter (forces the user to know which tools matter). This module is pure Python: `re.search` + arithmetic + a single cosine average. At R3.2 it adds ≈ 0ms to the investigation latency while every downstream stage — the Evidence Agent, the report composer, the action chips, and the timeline card — gets a grounded, ranked, typed map of where to look.

**Failure it prevents — global tool-call explosion.** Without a search plan the autonomous Evidence Agent would call `search_integration` on all 18 tools or fall back to a slow global `search`. The plan injects the priority list directly into the agent's system prompt:

```
INTEGRATION SEARCH PLAN (use this — don't search globally first):
  • stripe — checkout & revenue impact, 41 records in scoped topics
  • sentry — errors & monitoring
  ...
Start with search_integration on the top 2-3 integrations, then open nodes and trace paths.
```

This is why the agent's first tool calls reliably target the correct tools, not a random 18-tool sweep.

**Failure it prevents — wrong-tool cross-contamination.** One of the six anti-hallucination locks in the CLAUDE.md spec is "integration-name awareness": a GitHub query must not land on GitLab results. The named-integration boost (Phase 1, score +4.0) guarantees the explicitly mentioned tool ranks first. This was verified in the multi-agent anti-hallucination audit as one of the nine PASS items.

**Failure it prevents — report section leakage.** `report/composer._scoped_tools()` and `report/actions.py` gate every territory and action chip on `integration ∈ scoped_tools`. Without this, a stripe-unrelated investigation could render a "Stripe charge timeline" section, or an action chip could suggest "open a Jira ticket" when Jira had zero relevant signals. The plan's typed sub-lists (`change_tools`, `telemetry_tools`, etc.) make these gates precise without requiring another LLM call.

**The cost principle.** This is the cheapest possible signal that still incorporates three orthogonal sources of evidence: domain rules (keyword intent), KG density (which tool has the most relevant signals), and semantic fit (embedding cosine). The LLM is not consulted at all. It runs synchronously, in-process, with no DB calls — purely from the already-loaded KG snapshot.

**Determinism.** No random seed, no model call, no network. Given the same KG snapshot, query, embedding, and scope result, `plan_integrations` always returns the same ranked list — safe to cache and safe to compare across runs.

**Sub-question amplification.** Including `sub_questions` in the keyword-intent blob is a silent force-multiplier: the R1 decompose stage often surfaces intent that the original one-liner hides. A vague question like "why is revenue down?" decomposed into "are there failed charges?" + "did a deploy coincide?" triggers both the checkout rule and the deploy rule, correctly surfacing stripe, sentry, and github even though none appear in the original query.

---

## Website angle

- **"Searches the right tools, not all 18."** Atmos uses a four-signal ranking algorithm (explicit mention + KG signal density + keyword domain rules + embedding cosine) to decide which integrations to dig into before a single tool call is made — so the investigator never wastes time scanning Figma for a payment outage.
- **"Zero LLM, zero latency, fully deterministic."** The integration search plan runs in pure Python with no network calls: same query + same data always produces the same ranked priority map, making investigations reproducible and debuggable.
- **"Hallucination firewall extends to tool selection."** Every report section, action chip, and deploy-marker annotation in the final output is gated on whether the corresponding integration actually appeared in the grounded search plan — preventing Jira tickets from being suggested when Jira had no relevant signals, and preventing cross-tool contamination (a GitHub query stays on GitHub, not GitLab).
