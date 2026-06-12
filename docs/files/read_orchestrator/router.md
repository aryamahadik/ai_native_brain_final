# router.py — R0 gatekeeper: classify every question before touching the graph

**Location:** `brain/read/router.py` · **Subsystem:** Read Path · Investigator Orchestration (R0) · **~276 lines** · Runs in **system python3** (spawned subprocess via `/api/investigate` SSE endpoint)

---

## What it is

`router.py` is the very first stage of the Investigator read path (step R0 in the RJR algorithm). Before a single node is touched in the knowledge graph, every incoming question is classified into exactly one of three routes: `investigation` (causal/diagnostic reasoning across the KG), `lookup` (fast direct retrieval with no hypotheses), or `chat` (follow-ups answered from conversation memory, greetings, or out-of-scope questions). The classification is performed by `gpt-oss-120b` at `reasoning_effort="high"` so genuinely ambiguous intent is reasoned through, then hardened by two deterministic safeguard overrides that correct the most common LLM misroutes. Getting the route right is a prerequisite for every downstream stage: routing a "show me the last 10 tickets" to `investigation` wastes 45–60 seconds on a full RJR pipeline; routing "why are checkouts dropping?" to `lookup` returns a flat list instead of a root-cause case file.

---

## Where it sits

**Called by:** `brain/read/investigate_all.py` (the main orchestrator), immediately after the SSE emitter is initialised. The call is:
```python
r = router.route(query, context,
                 on_reasoning=_live("router", "Thinking about your question", "brain"))
```
The `on_reasoning` callback streams the model's live reasoning tokens into the `router` timeline card visible in the frontend.

**Calls into:**
- `brain/read/llm.complete_stream` — provider-aware streaming LLM call (NVIDIA NIM endpoint for `gpt-oss-120b`), `json_mode=True`, `reasoning_effort="high"`.
- `brain.config` — reads `READ_ROUTER_MODEL` (default `openai/gpt-oss-120b`), `ROUTER_TEMP` (default `1.0`), `ROUTER_MAX_TOKENS` (default `8000`).

**Post-route handling (in `investigate_all.py`, not in this file):**
- `route == "investigation"` → full RJR pipeline (R1–R11): decompose → scope → PPR recall → Node-Jury → hypothesize → debate → synthesis.
- `route == "lookup"` → `lookup_agent.run(...)` — schema-indexed event count / breakdown / sample.
- `route == "chat"` → `chat_sys` prompt answer from conversation memory (no KG traversal).

**No DB reads/writes:** `router.py` is stateless — it reads only the `query` string and optional `context` string; it writes nothing.

---

## Code walkthrough

### Module-level docstring (lines 1–16)
Documents the three routes and the two-layer routing strategy: primary = `gpt-oss-120b` at high reasoning effort; fallback + override = a deterministic keyword heuristic. The confidence float returned is **advisory display only — never gated on**.

---

### `_SYSTEM` prompt (lines 22–78)
A 56-line LLM system prompt injected on every `route()` call. Key engineering decisions embedded in the prompt:

**GREETING WRAPPER RULE** — prevents the LLM from collapsing `"hi, are there any issues with DTF printing?"` to `chat`. The prompt instructs the model to strip pleasantries mentally and route on the substantive question. `"chat"` is reserved for *pure* greetings/small-talk with no workspace question.

**Route definitions with sharp decision boundaries:**
- `investigation` — why/cause/root-cause; what's wrong/behind/broke; "are there major issues with X"; diagnose/assess severity.
- `lookup` — show/list/find X, status-of, how-many, when-did, who-owns.
- `chat` — pure greeting or small-talk; OR a follow-up already answerable from the prior investigation in context; OR out-of-scope domain (payroll, taxes, weather, general world knowledge).

**MEMORY RULE** — if a prior investigation is in context and the latest request is a follow-up answerable from it (`"how many users were affected?"`, `"what was the error?"`, `"recap that"`), route `chat`. This prevents re-running a fresh lookup/investigation that could compute a *different, contradictory* number against the investigation's own grounded figures.

**EDGE CASES & TIE-BREAKERS** embedded as explicit rules:
- Multi-intent: if any causal intent → `investigation`.
- Retrieval-phrased ("show me / give me / list the latest tickets") → `lookup` regardless of the word "issues".
- Workspace data plausible → prefer the data route; never dead-end a real workspace question to `chat`.
- General knowledge / coding / math → `chat`.
- Gibberish / empty → `chat`.
- Toss-up between investigation and lookup → prefer the cheaper `lookup` unless causal/why is clearly present.

**Few-shot examples** (lines 64–77): 13 labeled examples cover the most common real misroutes, including the "greeting wrapper + diagnostic" pattern (`"hi can u tell me is there any major issues with DTF printing?"` → `investigation`), and the "follow-up from prior investigation" pattern → `chat`.

---

### `_PREAMBLE_RE` (lines 81–93)
A compiled regex that strips leading pleasantries and politeness wrappers from a query before routing. Pattern structure:

```
^(hi|hello|hey|yo|thanks|thank you|good morning|…)
 (\s+there)?[\s,!.\-]*
 (can|could|would you)? (please)? (tell me|let me know|help me understand|explain)?
```
Applied in a **loop** (`while prev != q`) until no more stripping occurs — handles stacked wrappers like `"hi there, can you please tell me …"`.

---

### `_GREETING_CHITCHAT`, `_EXACT_CHITCHAT`, `_PURE_CHITCHAT` (lines 98–106)
Three `frozenset` constants used by the heuristic. Deliberately **split** into two groups:
- `_GREETING_CHITCHAT`: words that can *prefix-match* (e.g. `"hello there!"` → chat).
- `_EXACT_CHITCHAT`: words that must match **exactly** (`"help"`, `"thanks"`, `"what can you do"`, etc.). A query like `"help me understand why X is failing"` is a real investigation, not chitchat — the old combined set caused this to dead-end to chat (Phase 3 fix).

---

### `_INVESTIGATE_HINTS` and `_LOOKUP_HINTS` (lines 109–121)
Substring hint tuples used by `_heuristic()` as the deterministic fallback and override layer.

`_INVESTIGATE_HINTS` (17 hints): `"why"`, `"cause"`, `"caused"`, `"root cause"`, `"reason"`, `"drop"`, `"dropping"`, `"spike"`, `"spiking"`, `"broke"`, `"broken"`, `"failing"`, `"regress"`, `"churn"`, `"diagnos"`, `"any issues"`, `"any problems"`, `"is there any"`, `"are there any"`, `"impacted"`, `"affected"`, `"impact of"`, `"who is impacted"`, `"how bad"` — covers causal and diagnostic language.

`_LOOKUP_HINTS` (8 hints): `"show"`, `"list"`, `"find"`, `"how many"`, `"count"`, `"status of"`, `"when did"`, `"who owns"`, `"give me"`, `"fetch"`, `"search for"`, `"display"` — covers direct retrieval language.

---

### `_substantive_query(query)` (lines 124–133)
Strips leading pleasantry wrappers using `_PREAMBLE_RE` in a loop until idempotent. Returns the stripped string, falling back to the original if stripping empties it. This is the canonical "what is the query really asking?" text used throughout the module.

---

### `_normalize_short(query)` (lines 136–137)
Lowercase + strip all non-word/non-space/non-apostrophe characters. Used before exact-set membership tests to handle punctuation variation (`"thanks!"` → `"thanks"`).

---

### `_is_pure_chitchat(query)` (lines 140–146)
Returns `True` if the substantive query (after preamble stripping) is empty, matches `_PURE_CHITCHAT` exactly, or prefix-matches a `_GREETING_CHITCHAT` token. Used as a fast pre-check before the LLM call and inside both safeguard functions.

---

### `_heuristic(query)` (lines 149–161)
The **deterministic fallback router** — used both when the LLM is unavailable/unparseable and as the basis for the override functions.

Algorithm (on the substantive query, lowercased):
1. Empty → `"chat"`.
2. Pure chitchat → `"chat"`.
3. Any `_INVESTIGATE_HINTS` substring → `"investigation"`.
4. Any `_LOOKUP_HINTS` substring → `"lookup"`.
5. Trailing `"?"` with no lookup verb → `"investigation"` (unanswered question = diagnostic).
6. Otherwise → `"lookup"` (conservative default).

---

### `_f(v, default=None)` (lines 164–168)
Tiny safe float-converter. Rounds to 2 decimal places; returns `default` on any `TypeError`/`ValueError`. Used to sanitize the `confidence` field from the LLM JSON output.

---

### `_safeguard_chat_override(query, llm_route, llm_reason)` (lines 171–192)
**Corrects the most common LLM misroute**: greeting-wrapped workspace questions routed to `chat`.

Trigger: `llm_route == "chat"` AND the query is not pure chitchat.

Logic:
1. If the query has no preamble to strip and is not a short greeting-starting phrase (`len(sub.split()) <= 6` and starts with `"hi"/"hello"/"hey"`), trust the LLM's `chat` decision.
2. Otherwise, run `_heuristic(query)`. If heuristic says `chat`, trust the LLM. If heuristic says `investigation` or `lookup`, return an override dict:
   ```python
   {"route": h, "reason": f"greeting-wrapped workspace question (override chat: {llm_reason})",
    "confidence": 0.85, "via": "safeguard"}
   ```

---

### `_CAUSAL_HINTS` and `_STRONG_LOOKUP` (lines 195–200)
Two additional string-hint tuples used exclusively by `_safeguard_lookup_override`:
- `_CAUSAL_HINTS` — "why", "cause", "root cause", "diagnos", "what's wrong", "drop", "spike", "broke", "failing", etc. Presence of any of these BLOCKS the override (keeps the investigation route).
- `_STRONG_LOOKUP` — "show me", "show ", "list ", "give me", "get me", "fetch", "pull up", "find me", "find ", "search for", "display", "what are the", "latest ", "recent ", "all the ", "all my", "how many", "which ". Presence of one of these TRIGGERS the override.

---

### `_safeguard_lookup_override(query, llm_route)` (lines 203–218)
**Corrects the second most common LLM misroute**: retrieval-phrased requests routed to `investigation`.

Trigger: `llm_route == "investigation"`.

The problem this solves: the LLM reads "show me the latest 10 issues" or "give me recent Jira tickets" and interprets "issues/tickets" as a diagnostic inquiry, routing to the full ~45-60 second RJR investigation pipeline. This override checks:
1. If any `_CAUSAL_HINTS` word is in the query → leave as `investigation` (causal intent overrides retrieval phrasing).
2. If any `_STRONG_LOOKUP` phrase is in the query → override to `lookup` with confidence 0.8.

---

### `route(query, context="", on_reasoning=None)` (lines 221–258)
The **public entry point**. Returns a dict `{route, reason, confidence, via}`. Never raises.

**Step-by-step:**

1. **Empty guard** — returns `{"route": "chat", "reason": "empty query", "confidence": 1.0, "via": "heuristic"}` immediately.

2. **Context injection** — builds the `ctx` string injected as the conversation preamble:
   - If `context` is non-empty: `"Recent conversation:\n{context}\n\n"`.
   - If empty (standalone question): an explicit override message is injected:
     ```
     "Recent conversation: (none — this is a STANDALONE question. The MEMORY RULE does
     NOT apply: do not route a substantive workspace question to chat merely because it
     is phrased like a follow-up such as 'who is impacted?' or 'how many users?'. Route
     it on its own merits.)"
     ```
     This closes the `investigation → chat` flip that the determinism harness caught: a fresh question phrased like `"who is impacted?"` or `"how many users?"` without prior context would intermittently route to `chat` and return no answer.

3. **LLM call:**
   ```python
   out = llm.complete_stream(user, model=config.READ_ROUTER_MODEL, system=_SYSTEM,
                             json_mode=True, max_tokens=config.ROUTER_MAX_TOKENS,
                             temperature=config.ROUTER_TEMP, reasoning_effort="high",
                             on_reasoning=on_reasoning, default=None)
   ```
   - Model: `openai/gpt-oss-120b` (NVIDIA NIM) by default.
   - Temperature: `1.0` (default — high reasoning effort already adds constraint; the temperature was set at 1.0 for gpt-oss compatibility per the architecture notes).
   - `json_mode=True` — response is parsed as a JSON dict.
   - `reasoning_effort="high"` — model reasons through edge cases before committing.
   - `on_reasoning` callback — streams the model's live `reasoning_content` tokens to the frontend `router` timeline card in real time.
   - `max_tokens=8000` — room for the full reasoning trace plus the small JSON output without truncation.

4. **LLM response parsing + safeguard overrides:**
   - Extracts `route` (lowercased, must be one of `"investigation"/"lookup"/"chat"`), `reason` (truncated to 200 chars), and `confidence` (via `_f()`).
   - Applies `_safeguard_chat_override` first (catches greeting-wrapped workspace questions misrouted to chat).
   - Then applies `_safeguard_lookup_override` (catches retrieval-phrased requests misrouted to investigation).
   - If neither fires, returns the LLM's decision with `"via": "llm"`.

5. **Heuristic fallback** — if the LLM call fails or returns an unparseable/invalid response:
   ```python
   r = _heuristic(query)
   return {"route": r, "reason": "keyword heuristic (LLM unavailable)", "confidence": 0.5, "via": "heuristic"}
   ```
   Returns `"via": "heuristic"` so callers and logs can distinguish.

---

### `__main__` block (lines 261–275)
A self-contained smoke-test harness — 10 representative queries covering all three routes, edge cases (greeting wrappers, empty string, typos), and ambiguous phrasings. Run as `python3 -m brain.read.router`.

---

## Data in → Data out

### Inputs
| Parameter | Type | Source |
|-----------|------|--------|
| `query` | `str` | The user's raw message text |
| `context` | `str` | Recent conversation thread (optional); injected by `server.py` as the last N turns, including `[FULL PRIOR INVESTIGATION]`, `[MEASURED NUMBERS]`, `[EVIDENCE FRAME]` blocks |
| `on_reasoning` | `callable \| None` | Callback that receives streaming reasoning tokens; wired to the `router` SSE timeline card in `investigate_all._live()` |

### Output
A plain Python dict, always returned (never raises):
```python
{
    "route":      "investigation" | "lookup" | "chat",
    "reason":     str,          # ≤200 chars — LLM's stated reason or heuristic label
    "confidence": float | None, # advisory display only — 0.0–1.0; 0.5 for heuristic fallback
    "via":        "llm" | "heuristic" | "safeguard"
}
```
`"via"` distinguishes the source: `"llm"` = model's own decision, `"safeguard"` = a deterministic override corrected it, `"heuristic"` = LLM was unavailable.

### No DB access
`router.py` reads no tables and writes no tables. Its only I/O is the LLM API call and the `on_reasoning` callback.

---

## The moat

**Routing is where hallucination budgets are spent or saved — and this file makes the call correctly.** A naive single-path system would run every question through the full investigation pipeline. Atmos runs the RJR pipeline only when a causal question demands it, and answers follow-ups from grounded memory instead of re-running a new query that could produce a contradictory figure. The design choices that make this hard to copy:

**The hallucination-from-re-query problem.** Follow-up questions like "how many users were affected?" or "out of those, how many from Stripe?" are dangerous: if re-routed to a fresh lookup they return a new number (e.g. "69" vs the investigation's own "53") because the query scope shifts. The MEMORY RULE in the prompt, plus the `_refs_prior` / `_has_prior` regex guard in `investigate_all.py` (lines 178–250), closes this path completely — memory-answerable follow-ups are locked to `chat`, which reads the `[MEASURED NUMBERS]` block verbatim.

**The greeting-wrapper trap.** "Hi, are there any major issues with DTF printing?" looks like a greeting to a naive classifier, but it is a full diagnostic scan across 18 tools. The `_PREAMBLE_RE` regex + `_GREETING_CHITCHAT` + `_safeguard_chat_override` together catch every variant of this pattern, regardless of LLM indecision. The fact that _EXACT_CHITCHAT is deliberately separated from _GREETING_CHITCHAT (a Phase 3 fix) means "help me understand why X is failing" never dead-ends to chat.

**The "slow investigation for a list request" trap.** "Show me the latest Sentry errors" and "give me recent Jira tickets" mention "issues" and "errors" — words the LLM associates with diagnostic investigation. Without `_safeguard_lookup_override`, these trigger a 45–60 second RJR pipeline that returns a hypothesis instead of the list the user wanted. The safeguard checks for causal words first (protecting real "why" questions), then overrides to the fast lookup path.

**Determinism under LLM non-determinism.** The `via` field makes every routing decision auditable. Even if the LLM fluctuates between runs (temperature 1.0), the two safeguard functions are purely deterministic — they fire on the same inputs every time. The heuristic fallback means the system degrades gracefully when the API is unavailable.

**The standalone-question context fix.** Without the explicit `"(none — this is a STANDALONE question...)"` injection for empty context, a question phrased like a follow-up (`"who is impacted?"`) was intermittently routed to `chat` on first load (no prior context → MEMORY RULE misapplied → no answer returned). The context injection closes this path with a direct counter-instruction to the model.

**Cost principle adherence.** The router adds exactly one LLM call per conversation turn (the `gpt-oss-120b` reasoning call), then all downstream stages either skip entirely (`chat`) or run the appropriate-cost path (`lookup` ≈ 2–5 seconds; `investigation` ≈ 45–60 seconds). Sending every request to investigation would be 10–30× more expensive in both latency and token cost.

---

## Website angle

- **"Instant answers, when they can be instant."** Atmos classifies every question before touching the knowledge graph: count queries answer in seconds; causal "why" questions trigger the full multi-hop investigation. The headline proof point: a "show me the last 10 Sentry errors" request never waits 60 seconds for a root-cause pipeline.

- **"Follow-up questions stay grounded to the investigation that found the number."** Once an investigation concludes that 172 events succeeded, no follow-up ("of those, how many from Stripe?") can silently re-query the database and return a different total. The router locks memory-answerable follow-ups to the investigation's own measured figures — a concrete, demonstrable guarantee against answer drift within a conversation.

- **"Greeting-aware, typo-tolerant, intent-faithful."** "Hi, can u tell me is there any major issues with DTF printing?" routes to a full diagnostic investigation, not a help page. The distinction between a pleasantry and a workplace question is enforced by both the model and a deterministic fallback, so the system never dead-ends a real question to small talk.
