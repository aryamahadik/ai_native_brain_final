# lookup_agent.py — Tool-using AI search agent over all 18 integrations

**`brain/read/lookup_agent.py` · Read Path · ~905 lines · system python3 (spawned by `/api/investigate` SSE endpoint)**

---

## What it is

`lookup_agent.py` is the fast-retrieval half of the read path: it answers "find me X", "how many Y", "list the failed Z" questions directly from the live database without running the full RJR investigation pipeline. It does this as a genuine tool-using agent: for any natural-language request it reasons about which of 10 tools to invoke, composes the full filter set (integration + keyword/semantic query + structured field filters + time bounds), executes the call, inspects the result, and self-corrects (broaden, switch keyword to semantic, or look up a field's real values) when the first search comes back empty. The outcome-intelligence fast path handles the hardest class of queries — "how many successful events?" — by discovering which event types actually mean success for that scope via `classify_events`, rather than text-matching a word that never appears in the data.

---

## Where it sits

**Called by:** `investigate_all._lookup()` (line 962–971), which is invoked when the R0 router assigns `route="lookup"` to the incoming query. The router decision is further hardened by a deterministic guard in `investigate_all.run()` (lines 155–353) that forces `route=lookup` for count / event-list / outcome questions regardless of the router's output.

**Calls:**
- `brain/read/lookup_tools.py` — `search_records`, `multi_integration_search`, `list_streams`, `distinct_field_values` (record-level DB search and fan-out)
- `brain/read/evidence_tools.py` — `count`, `breakdown`, `sample`, `timeline_density`, `topics`, `topic_members`, `classify_events`, `detect_outcome_intent`, `field_index` (the receipt-carrying event-intelligence belt)
- `brain/read/llm.py` — `complete_safe` (for `_next_action` planning calls and `_summarize` answer synthesis)
- `brain/config.py` — all `LOOKUP_*` and `SYNTH_MODEL` knobs

**Upstream context:** `server.py POST /api/investigate` spawns `investigate_all` in a subprocess; `investigate_all` loads the KG snapshot, routes the query, then calls `lookup_agent.run(kg, query, em, context)`. The `context` string carries the server-injected `[EVIDENCE FRAME]{json}` and `[MEASURED NUMBERS]` blocks from a prior investigation in the same thread.

**Downstream:** returns a `dict` with keys `route, query, answer, hits, groups, integration_counts, total, subgraph, evidence_chain, timeline` — the same contract as a full investigation result. The `em` (Emitter) object streams SSE events (`stage`, `note`, `answer_ready`, `final`) to the frontend in real time; `Investigation.js` renders them as a live timeline.

---

## Code walkthrough

### Module-level constants (lines 18–157)

**`_INTEGRATIONS`** (line 18) — canonical tuple of all 18 integration slugs used for regex matching: `jira, linear, github, gitlab, zendesk, intercom, slack, teams, notion, confluence, figma, gdrive, stripe, amplitude, mixpanel, posthog, datadog, sentry`.

**`_ALIAS_TOKENS`** (line 21) — maps user-typed multi-word forms to canonical slugs: `"google drive" → "gdrive"`, `"microsoft teams" → "teams"`, `"mix panel" → "mixpanel"`, etc. Handles all the natural ways a user might name a tool in conversation.

**`_STOP`** (line 27) — 100+ stop words stripped when building keyword terms. Covers English function words plus the entire domain vocabulary of query phrasing ("how many", "show me", "failed", "latest", "critical", etc.) so that after extraction only topical subject terms survive.

**`_SYN_WORDS` / `_ALIAS_WORDS`** (lines 34–35) — expanded word sets from the synonym map and alias map for stop-word exclusion in keyword extraction.

**`_HAS_FIELD`** (line 39) — per-integration set of filterable field names, derived at import time from `config.LOOKUP_FIELD_PATHS`. Used to prevent false field filters: a query about "failed slack messages" won't get `field_filters={"status":"failed"}` injected, because Slack's entry in `_HAS_FIELD` has no `status` key.

**Compiled regexes** (lines 40–54):
- `_LATEST_RE` / `_OLDEST_RE` — detect temporal sort direction keywords.
- `_TOPN_RE` — extracts an explicit N from "top 10", "last 5", etc.
- `_LIST_RE` — detects enumeration intent: "list them", "what are those", "show me the", "name each", "give me all", etc. When matched, limit is set to `LOOKUP_MAX_LIMIT` (default 50) and the backstop enumeration path is activated.

**`_FIELD_VOCAB`** (lines 57–66) — deterministic structured-filter vocabulary: six `(regex, field_names_tuple, value)` triples covering the most common filter words. Examples:
- `urgent|critical|blocker|p0|p1|sev-1` → `("priority","severity")`, `"high"`
- `open|unresolved|active` → `("status",)`, `"open"`
- `failed|failing|declined` → `("status",)`, `"failed"`
- `succeeded|successful|captured` → `("status",)`, `"succeeded"`

The field name is resolved to whichever of the named alternatives the targeted integration actually carries (e.g. Jira has `priority`; Sentry has `severity`), preventing silent zero results from a field name mismatch.

**`_AGENT_SYSTEM`** (lines 70–148) — the LLM system prompt for the planning step. It is structured into four explicit sections the model must follow in order:

1. **STEP 1 — READ THE INTENT**: the model decides COUNT / LIST / DETAIL / FIND before composing a query. A `LIST` request must return up to 50 records, never a 5-row sample. A `COUNT` request uses the count/classify tools and reports the number verbatim.
2. **STEP 2 — RESOLVE CONVERSATIONAL REFERENTS**: when the user says "those 63 events", the model inherits the same tool, outcome, and scope from the prior turn. An explicit example is given: "Mixpanel recorded 63 successful events" + "what are those 63?" → `classify_events` to confirm types, then `sample_events` with `n:50`.
3. **OUTCOME WORDS**: instructs the model to never text-search the word "successful" — instead use `classify_events` to discover which concrete event types mean the outcome, then `sample_events` for enumeration.
4. **TOOLS** and **HOW TO SEARCH WELL**: exact JSON action format `{"thought":"...","tool":"...","args":{...}}`, tool signatures for all 10 tools, search composition rules, synonym guide, and the FRAME RULE (when `[EVIDENCE FRAME]` is present, compose filters as `frame ∩ question`).

**`_TOOLS`** (line 155) — the set of valid tool names used to validate the model's action; an invalid name forces a broad `search_records` fallback.

**`_COUNT_RE`** (line 159) — detects count-phrased queries (`"how many"`, `"number of"`, `"total count"`, etc.) for safe count handling (strips the whole sentence from `semantic_query` to avoid searching "how many…" as a phrase).

---

### `_rel_window(q)` (lines 163–189)

Parses a relative time phrase from the query and returns `(since_iso, until_iso)` bounds. Cases handled:
- `"today"` → midnight UTC to `None` (open end)
- `"yesterday"` → previous midnight to current midnight
- `"last N days/weeks/months/years"` → N × multiplier days back from now
- `"last/past/this week/month/quarter/year"` → 7/30/90/365 days back
- `"in May"` / `"during April"` → exact calendar month (year inferred: current year if month hasn't passed yet, else prior year)
- `"since April"` → start of that month to now

Returns `(None, None)` when no time phrase is found. Uses live `datetime.now(timezone.utc)` — intentionally not reproducible, because lookups fetch current data (unlike investigations which reason over the KG snapshot).

---

### `_field_hint(kg, named)` (lines 192–207)

Builds a prompt injection string listing the REAL stream names and filterable field names for each named integration. It calls `lookup_tools.list_streams(kg, integration)` (capped at 6 streams) and reads `_HAS_FIELD` for the field names, then formats: `"jira streams=[issues, projects] fields=[assignee, labels, priority, status, title, type]"`. This is appended to the user message in `_next_action` so the LLM never has to guess a stream or field name. An unknown stream name silently zeros a search; this eliminates that failure mode.

---

### `_understand(query)` (lines 210–247)

The deterministic query parser — runs before and independently of any LLM call. Returns a dict:

```
{
  "integrations": [...],        # named tool slugs found in query
  "syn_integrations": [...],    # synonym-implied tools ("tickets" → jira/zendesk/intercom)
  "is_count": bool,             # how-many / count-of / number-of
  "sort": "latest"|"oldest"|None,
  "limit": int|None,            # from "top N / first N"
  "since": iso_str|None,
  "until": iso_str|None,
  "field_filters": {field: value},  # e.g. {"status": "failed"}
  "outcome_intent": "success"|"failure"|"both"|None,
  "wants_list": bool            # enumeration intent
}
```

Integration detection: `re.search(rf"\b{s}\b", q)` for each of the 18 slugs, then alias token scan (`_ALIAS_TOKENS`), then synonym scan (`config.LOOKUP_INTEGRATION_SYNONYMS`).

Field filter injection: only fires when `ints or syn` (a named tool is known). Builds `avail = union of _HAS_FIELD[i] for i in rel` and then for each `_FIELD_VOCAB` entry applies the filter only if the regex matches AND the field name exists in `avail`. This ensures no false field filters on integrations that don't have that field.

Enumeration backstop: when `_LIST_RE` matches and no explicit top-N was given, sets `limit = config.LOOKUP_MAX_LIMIT` (50) so the agent knows to return many records.

---

### `_guard_args(tool, args, query, u)` (lines 250–283)

Takes the LLM's proposed tool args and the deterministic `_understand` result, then fills gaps without overriding the model's explicit choices:

- **Named integration always applied**: for `search_records`, if the model's `integrations` list doesn't include the named tool from the query, overwrites it. This is the "never let the model search the wrong tool" guard.
- **Sort / limit / since / until**: filled from `u` only when the model left them absent (`setdefault`-style).
- **Field filters**: MERGED via `ff.setdefault(k, v)` — the model's values win, the deterministic values fill what the model missed.
- **Enumeration guard**: when `wants_list=True`, forces `sample_events.n` up to `LOOKUP_MAX_LIMIT` and sets `search_records.limit` to the same, preventing the model from returning a 5-row peek instead of the full list.
- **Count safety**: when `is_count=True`, strips `semantic_query` if it is the whole question or ≥6 words, and defaults `sort="relevance"`. This prevents the count query text ("how many failed stripe charges last week") from being sent to a semantic vector search.

---

### `_count_answer(total, counts)` (lines 286–292)

Builds a pre-canned count answer string. Single tool: `"There are **N** jira records matching your request."` Multiple tools: `"There are **N** records in total — by tool: jira: 12, stripe: 8."` Used for count-intent queries so no LLM summarization is needed.

---

### `_clean_args(args, allow)` / `_counts(records)` / `_sample(records, n)` (lines 295–315)

Small helpers:
- `_clean_args`: filters an arg dict to only the keys in `allow`, dropping `None` and `""`.
- `_counts`: groups a record list into `{integration: count}`.
- `_sample`: returns the first `n` records as slim dicts (integration, stream, external_id, label truncated to 60 chars, timestamp truncated to 10 chars, and only the fields `status/priority/assignee/severity/type`). This is used for the observation fed back to the LLM transcript — keeping it small.

---

### `_frame_from_context(context)` (lines 318–327)

Finds the LAST `[EVIDENCE FRAME]{json}` line the server appended to the context string and parses it as JSON. Returns `None` on any failure. The frame carries `integrations`, `time_from`/`time_to`, and `query` from the prior investigation so the lookup agent can scope a follow-up question to that investigation's exact window.

---

### `_scope_desc(f)` (lines 330–341)

Builds a human-readable scope phrase from a belt filter dict: `"in stripe/charges, status=failed, since 2024-01-01"`. Used in pre-built aggregate answers so every count output explains its scope.

---

### `_belt_result(tool, r, f)` (lines 344–387)

Wraps the raw output of an evidence-belt tool into the lookup contract `(compact_observation, full_result)`. The `compact_observation` is fed back to the LLM transcript (small); `full_result` is what gets returned to the frontend.

- **`count_events`**: produces `{"total": n}` observation and a `_answer` of `"**N** record(s) in stripe."` The pre-built `_answer` means no further LLM call is needed.
- **`breakdown_events`**: lists up to 15 value/count pairs, appends an "other values" note, pre-builds the answer string.
- **`classify_events`**: handles both `matched_count` shape (single-outcome) and `success_count`/`failure_count` shape (both), builds `"**N** successful record(s) — Purchase (33), Add-to-Cart (30)."` type answer.
- **`sample_events`**: converts raw rows into `{id, integration, stream, label, external_id, timestamp}` records for the `records` list.
- **`timeline_density`**: builds a per-bucket summary string ("day 2024-01-15: 42, …") and pre-built answer.

All tools return a `blank` skeleton with `records=[], integration_counts={}, groups=[], subgraph={"nodes":[],"edges":[]}` so callers can always safely read these keys.

---

### `_run_tool(kg, tool, args)` (lines 390–444)

The dispatcher — executes one of the 10 tools and returns `(compact_observation, full_result)`. Never raises; all exceptions are caught and returned as `{"error": ...}`.

- **Evidence belt tools** (`count_events`, `breakdown_events`, `sample_events`, `classify_events`, `timeline_density`): extracts the `filters` dict from args (supporting both a nested `{"filters":{...}}` shape and a flat arg shape), strips malformed `pairs`, delegates to `evidence_tools`, wraps via `_belt_result`.
- **`field_index`**: calls `evidence_tools.field_index()` and formats it as `{(integration/stream): {dim: keys}}`. Returns a schema-info-only observation with `total=0` (no records — prevents the agent from treating a schema response as a search result).
- **`search_records`**: calls `lookup_tools.search_records(kg, **_clean_args(args, _SEARCH_ARGS))`, returns counts + a 5-record `_sample` as the observation.
- **`multi_integration_search`**: calls `lookup_tools.multi_integration_search(kg, **_clean_args(args, _MULTI_ARGS))`, sums integration counts for the `total`, returns merged records + groups.
- **`distinct_field_values`**: calls `lookup_tools.distinct_field_values`, returns up to 12 values in the observation.
- **`list_streams`**: calls `lookup_tools.list_streams`, passes through the full response.

---

### `_next_action(query, context, transcript, hint)` (lines 447–457)

Calls the LLM planning model (`config.LOOKUP_PLAN_MODEL`, default = the router model, gpt-oss-120b) with `json_mode=True`, `max_tokens=1500`, `reasoning_effort="high"`. Builds the user message as:

```
Recent conversation:
<context>

USER REQUEST: <query><hint>
SEARCHES SO FAR:
- tool({args}) -> observation
Next action (JSON):
```

The `hint` is the `_field_hint` string injected with real stream/field names. The transcript is the growing list of `{thought, tool, args, observation}` dicts from prior steps. Returns the parsed JSON dict or `None` on failure.

---

### `_subject_terms(query, understand)` (lines 465–472)

Extracts the topical subject of the query — content words that survive after removing: all 18 integration names, the named integrations from `understand`, the stop word set `_STOP`, and a domain-specific exclusion set (`"successful"`, `"events"`, `"records"`, `"many"`, `"show"`, `"list"`, `"how"`, etc.). Uses `re.findall(r"[a-z0-9][a-z0-9_-]{2,}", q)` with a minimum 3-character length. Returns an empty list when the query is purely `"<tool> successful events"` with no topical subject — this is the key signal that the scope is the whole named tool, not a specific topic.

---

### `_resolve_scope(kg, query, understand, context)` (lines 475–512)

Determines the integration scope + optional member signal-id set for an outcome query. Returns `(integrations_list, member_ids_or_None, source_description)`.

**When a subject is present** (e.g. "checkout", "promo code"):
1. Calls `evidence_tools.topics(probe, top_n=5)` to find the KG topics related to that subject.
2. For each topic, calls `evidence_tools.topic_members(topic_id, limit=300)` to get the signal-ids that belong to it.
3. If a tool is named in the query, filters `member_ids` down to only those belonging to that integration.
4. Returns the topic-scoped member set with source label like `"topics for 'checkout'"`.

This is the critical precision gate: an "outcome after checkout" question scopes to checkout-topic members, not all Stripe charges or all Sentry issues. The member ids are passed to `classify_events` as `{"ids": member_ids}`, so classification only sees events connected to that topic.

**Fallback chain** when no subject or topic lookup fails:
- Named tool in query → return that tool, no member restriction
- `[EVIDENCE FRAME]` present → return frame's `integrations`
- Neither → return empty list (outcome fast path will not run; falls through to agent loop)

---

### `_outcome_answer(kg, query, em, scope, member_ids, source, intent, understand, context)` (lines 515–632)

The high-confidence semantic path for "successful/failed" queries. Never does a text search on outcome words.

**Step 1 — classify**: builds scopes list: either `[(None, {"ids": member_ids})]` (topic-scoped, single call) or `[(ig, {"integrations": [ig]}) for ig in scope]` (one per integration). Determines whether to use the event-name dimension (`events_only=True`) or include status-field dimension. The logic:

```python
entity_named = bool(re.search(r"\b(charges?|issues?|tickets?|...)\b", q_low))
events_only = not entity_named
```

So "successful events in mixpanel" → event-name dimension only (correctly finds Purchase/Add-to-Cart/Sign-Up). "How many charges succeeded" → entity is named → status dimension also checked (correctly finds `status=succeeded`).

**Specific-term narrowing** (lines 543–549): if the query mentions a specific event type (`purchas`, `add to cart`, `sign up`, `page view`), only that event-type's classifications are kept. This prevents "how many purchased events" from counting unrelated success events.

**`_build_buckets(events_only)`**: calls `classify_events` for each scope, accumulates results into `{"success": [...], "failure": [...], "neutral": [...]}` buckets, optionally filtering by dimension and term regex. Returns `(buckets, succ_count, fail_count, matched_vals, total)`.

**Status-dim fallback** (lines 573–574): if event-name-only returned total=0 (e.g. a Stripe charges query), retries `_build_buckets(False)` with status dimension included. This fixes "how many succeeded in stripe?" returning 0.

**Honest empty return** (lines 575–578): if total still 0 after fallback, emits a "done" stage card and returns `None` to fall through to the generic agent loop rather than fabricating a zero answer.

**Confirmation sample** (lines 580–593): fetches up to 160 records from the same scope via `evidence_tools.sample`, filters to records whose field values intersect `matched_set` (the discovered outcome-matching values), collects up to `LOOKUP_MAX_LIMIT` (50) as `hits`. This gives the frontend real records to show alongside the count.

**Per-integration counts** (lines 595–601): computed from the `hits` list when topic-scoped (because the bucket counts are global and the hit list already respects the member_ids filter), or from the bucket counts directly when integration-scoped.

**Grounded answer string** (lines 610–621): always explains how the outcome was determined:

```
"**33 successful events** in mixpanel (topics for 'checkout').

Classified as success: Purchase (33).
(The data doesn't label events 'successful' — I identified the event types that mean success and counted those, rather than scanning every record.)"
```

Returns the full lookup result dict with `route="lookup"`, `outcome` metadata (intent/scope/source/buckets), and calls `em.answer_ready` + `em.final`.

---

### `run(kg, query, em, context)` (lines 635–714)

The entry point. Controls the full agent loop:

**1. Empty KG guard** (lines 637–643): returns an honest "no data yet" answer if `kg.looks_empty()`.

**2. No-keys fallback** (line 645–646): if no LLM API keys are available, delegates entirely to `_run_heuristic` (the deterministic path below).

**3. Outcome fast path** (lines 654–661): if `understand["outcome_intent"]` is set (success/failure/both detected by `detect_outcome_intent`), calls `_resolve_scope`, then `_outcome_answer`. If `_outcome_answer` returns a non-None result, returns it immediately — the agent loop never runs for outcome questions that can be answered via classification.

**4. Field hint injection** (line 663): builds the real stream/field names for named integrations and stores as `hint` for `_next_action`.

**5. Agent loop** (lines 664–689): up to `LOOKUP_AGENT_MAX_STEPS` (default 4) iterations:
- Calls `_next_action` to get the next `{"thought", "tool", "args"}` JSON action from the LLM.
- If `action.get("finish")` and `best` is not None, stops cleanly. If `finish` but `best` is None, forces a broad `search_records` (the model must have missed a real query).
- Validates tool name against `_TOOLS`; invalid → broad search fallback.
- Calls `_guard_args` to merge deterministic understanding with the model's args.
- Checks `sig = (tool, json.dumps(args, sort_keys=True))` against `tried` set — if the model emits the same call twice, the loop stops immediately to prevent infinite retry.
- Calls `_run_tool`, appends `{thought, tool, args, observation}` to transcript.
- Emits `em.note` with the tool call and result count for the live timeline.
- If `result` is non-None and `total > 0`, sets `best` and breaks — the agent found the records.

**6. Fallback** (lines 690–691): if no step produced results, calls `_fallback` which relaxes to hard constraints only (named integration + field_filters, dropping time window and keywords) and adds an honest `_relaxed_note`.

**7. Enumeration backstop** (lines 694–707): if `wants_list=True` and `outcome_intent` is set but `best` has no `records` (agent returned a count from `classify_events` but the user wanted the actual records), re-runs `_outcome_answer` on the scope from the agent's last args to enumerate the actual records.

**8. Close plan stage** (lines 708–713): emits a `status="done"` update for the "Planning the search" stage card with a summary of the composed search and all transcript steps. This closes the running spinner the frontend showed during the agent loop.

**9. Finalize** (line 714): delegates to `_finalize`.

---

### `_fallback(kg, query, u)` (lines 717–735)

Fallback search using only the hard constraints: named integration, field filters, and sort direction — drops time window and keywords. If the result has records AND a time window was specified, attaches `_relaxed_note = "No records fell within the requested time window — showing the closest matching records instead."` This note is surfaced in the final answer so the user knows why the time scope was widened.

For a completely open query with no named tool and no field filters, uses `semantic_query=query` (semantic recall is appropriate here).

---

### `_finalize(kg, query, em, best, context, transcript, understand)` (lines 738–773)

Wraps the best result into the lookup contract and emits the final SSE events.

1. Caps `hits` at `LOOKUP_MAX_LIMIT`.
2. Computes `groups` via `_group` if not already computed by the tool. For single-tool results from `search_records` (which only returns `limit` records but the DB has more), corrects `groups[0]["count"] = total` so the displayed count reflects the full DB count, not just the returned page.
3. Emits `"retrieve"` stage card with all hits, integration counts, total, and the composed search recipe.
4. Emits `"answer"` stage card as `status="running"` (shows a spinner while the summary is written).
5. Builds the answer: uses `_answer` pre-built string (from belt tools) if available; otherwise `_count_answer` for count-intent; otherwise `_summarize` (LLM-generated cited summary). Prepends `_relaxed_note` if set.
6. Closes the `"answer"` stage card as `status="done"`.
7. Calls `em.answer_ready(res)` (lets the frontend mount the answer live) and `em.final(res)`.

---

### `_summarize(query, records, total, counts, context)` (lines 887–905)

Calls the synthesis LLM (`config.SYNTH_MODEL`) to write a concise, cited summary of the matched records. Builds a prompt with up to 30 record lines (integration/stream/label/external_id/timestamp), the total count and per-tool breakdown, and the prior conversation context. Key constraint injected into the prompt: `"Use ONLY these records — never invent records or numbers."` Falls back to `_template_answer` if `LOOKUP_SUMMARIZE` is off or the LLM call fails.

---

### Heuristic (no-key) path: `_heuristic_plan`, `_execute`, `_relax`, `_run_heuristic` (lines 777–858)

Used when `llm.have_keys()` is False. `_heuristic_plan` builds a deterministic plan from `_understand` output: keyword list (all non-stop tokens), semantic_query (the full query, unless count-intent), integration routing, sort, limits, time window. `_execute` dispatches to either `multi_integration_search` (when `fan_out=True` or no named tool) or `search_records`. `_relax` is the retry strategy in order of precedence: drop field filters → widen time window → switch keywords to semantic → fan out to all tools. `_run_heuristic` loops through up to `LOOKUP_AGENT_MAX_STEPS` relaxation steps until results appear or options are exhausted, then calls `_finalize`.

---

### Shared helpers (lines 861–884)

- **`_group(records)`** — groups a flat record list into `[{integration, count, records:[...]}]` sorted descending by count.
- **`_hit(r)`** — slim hit dict: `{id, label, score, integration, stream, external_id, timestamp}`.
- **`_template_answer(records, total, counts)`** — plain-text answer template (no LLM): header line + bulleted `[integration] label (external_id)` list (up to 15). Always safe fallback.

---

## Data in → Data out

### Inputs

| Source | What is consumed |
|---|---|
| `query` (str) | Natural-language user question |
| `context` (str) | Server-injected context: `[EVIDENCE FRAME]{json}`, `[MEASURED NUMBERS]{json}`, `[FULL PRIOR INVESTIGATION]`, recent conversation |
| `kg` (graph object) | Loaded KG snapshot: signal nodes, entity nodes, topic nodes, edges, embeddings; provides `looks_empty()`, `node_brief(id)`, `get(id)`, `topk_signals()` |
| `em` (Emitter) | SSE event sink for streaming timeline cards |
| `config.LOOKUP_*` | All knobs: max steps (4), max limit (50), default limit (20), per-integration count (5), field paths, synonym map, plan model, summarize flag |
| `signal_clean` table (via `lookup_tools`) | Records searched by `search_records`/`multi_integration_search` |
| `kg_nodes`, `kg_edges` (via `evidence_tools`) | Evidence belt: topic membership, entity neighbors, event classification data |

### Outputs

| Output | Shape |
|---|---|
| Return value | `{route:"lookup", query, answer:str, hits:[{id,label,score,integration,stream,external_id,timestamp}], groups:[{integration,count,records:[...]}], integration_counts:{k:v}, total:int, subgraph:{nodes:[],edges:[]}, evidence_chain:[], timeline:[], outcome?:{...}}` |
| SSE `stage` events | `{name:"plan"|"retrieve"|"answer", icon, status:"running"|"done", cot:str, detail:{...}}` |
| SSE `note` events | Per agent step: `"tool_name(args) → N results"` |
| SSE `answer_ready` | Full result dict (triggers frontend answer mount) |
| SSE `final` | Full result dict (closes the SSE stream) |

---

## The moat

**Outcome semantics without keyword matching.** Every analytics and payment tool labels events by name or status code, never literally "successful". A naive system text-searches "successful" and finds nothing. This agent calls `classify_events`, which reads the distinct event-name values (and optionally the status dimension) across the relevant scope, maps each to a success/failure/neutral bucket using a shared deterministic vocabulary, and counts the matching values. The answer cites the discovered semantics: "Classified as success: Purchase (33), Add-to-Cart (30)." This works across all 18 integrations with zero per-tool rules.

**Topic-scoped precision over integration-wide noise.** When a prior investigation identified a topic (e.g. "checkout failure"), follow-up outcome queries like "how many succeeded?" enter the KG topic graph to retrieve member signal-ids, then scope classification to only those ids. Without this, "how many succeeded after checkout?" would count every resolved Sentry issue or Stripe payment across the entire workspace — 400+ unrelated records. The topic-member scope reduces this to the ~250 records structurally connected to the incident. This is why the investigation and the follow-up lookup report the same number — they use the same topic-grounded scope.

**Deterministic guard over the LLM's tool call.** `_guard_args` ensures that no matter what the LLM decides, a named integration is always in the `integrations` filter (the model cannot accidentally search the wrong tool), a detected time window is always applied, and a count question never passes its full sentence as a semantic query. The model's explicit values always win — this only fills gaps. The result is that a "5 filter" query is composed reliably even when the model drops one constraint.

**Same field name for every tool, no false filters.** `_HAS_FIELD` is derived from `config.LOOKUP_FIELD_PATHS`, which maps each of the 18 integrations to its real filterable field names and dot-paths. `_understand` only injects a field filter if the field exists in the target integration. This prevents "failed messages" from adding `{"status":"failed"}` to a Slack search (Slack has no status field), which would silently zero the results.

**Grounded answer, never invented numbers.** The agent reports only tool-returned counts verbatim — `_guard_args` strips `semantic_query` from count calls to prevent the count text from becoming a vector search. `_summarize` injects an explicit constraint: "Use ONLY these records — never invent records or numbers." The `_count_answer` path bypasses LLM summarization entirely for count queries. Belt aggregate tools return pre-built `_answer` strings directly from the DB count. The summarization LLM is only reached for free-form record lists, and even then the prior conversation context is injected so the answer stays consistent with prior numbers.

**Honest fallback with provenance.** When a time-windowed search returns nothing, `_fallback` relaxes the time window and adds `_relaxed_note = "No records fell within the requested time window — showing the closest matching records instead."` rather than silently returning unrelated records. When the KG is empty, the agent returns an explicit "pipeline not finished yet" message. When no event types classify to the requested outcome, the function returns `None` and the agent loop tries a different path — no zero fabrication.

**Enumeration vs count distinction.** The `_LIST_RE` regex detects 15+ enumeration phrasings ("what are those", "list them", "show me the", "name each", "give me all"). When matched, the limit is forced to 50, the `sample_events.n` parameter is forced to 50, and the enumeration backstop runs even if the agent already has a count-only result from `classify_events`. A user asking "what are those 63 successful events?" gets 50 actual records, not a total count. A user asking "how many succeeded?" gets only a number.

**Duplicate-call prevention.** The `tried` set stores `(tool, json.dumps(args, sort_keys=True))` signatures. If the LLM emits the same call twice (e.g. retrying a search that already returned 0), the loop exits immediately. This closes the infinite-retry failure mode without needing a timeout.

**No-key deterministic path.** When LLM API keys are absent, the heuristic path (`_run_heuristic`) provides the same tool execution, result grouping, and `_finalize` contract using only regex-based query parsing and a structured relaxation ladder. The product degrades gracefully rather than failing.

---

## Website angle

- **"Ask about your data in plain English — across all 18 tools at once."** The agent composes integration filters, field constraints, time windows, and semantic queries from a single natural-language request, fan-out and classify across all connected tools, and returns a cited answer in seconds — no SQL, no dashboards, no per-tool training.

- **"Success and failure are discovered, not guessed."** Atmos reads the actual event types and status values in your tools to determine what 'successful' means for each integration, then counts those. A competitor that text-searches the word 'successful' returns zero results — Atmos returns 63, and tells you which event types it counted.

- **"Follow-up questions remember context."** After an investigation surfaces 172 successful checkout events, asking "out of those, how many from Stripe?" returns 53 — the exact figure from the investigation's scope, not a recount of unrelated records across the workspace. The Evidence Frame carries the prior investigation's window and integrations into every follow-up query automatically.
