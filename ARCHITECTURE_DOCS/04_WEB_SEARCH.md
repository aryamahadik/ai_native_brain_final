# Web Search — Live External Knowledge for the Chat Model

The web search subsystem gives the user-selected chat model (GPT-OSS 120B, Kimi K2, GLM 5, or Gemini) a live external knowledge capability: the model decides when to search, exactly as Claude does when web search is enabled. When a user asks about public information — documentation, industry benchmarks, current events, competitor pricing, API changelogs — the model issues `web_search` and `read_page` tool calls against the user's self-hosted **SearXNG** instance. Results stream back in real time as a Claude-style timeline (query running → sources found with favicons → page being read → answer composing), giving users continuous visual feedback rather than a blank wait.

This subsystem exists as a peer route alongside chat (graph-only), data lookup (event counting), and investigation (causal reasoning over the KG). It is the only route that reaches the live public internet; all other routes are grounded exclusively in the user's own connected SaaS data. The routing decision is made at the server level using a deterministic regex heuristic (`route_hint()` in `webtool/prompt.py`) and then confirmed by the model's own judgment from a detailed system prompt (`WEB_SYSTEM`) that teaches the internal-vs-external boundary clearly.

The tech stack is entirely in-process in the chat server's `.venv` Python environment — no torch, no brain/ modules, no ArcadeDB. HTTP calls to SearXNG and to target pages use `httpx`. Provider abstraction in `webtool/providers.py` translates a unified tool catalog to OpenAI-compatible format (NVIDIA models) or Google's native `functionDeclarations` format (Gemini), so the tool-calling loop in `webtool/agent.py` is model-agnostic. An optional parallel deep-research mode (`webtool/deep.py`) fans out across up to 10 concurrent research agents, each searching and reading independently, before a final synthesis pass.

All behavior is tunable via environment variables — SearXNG endpoint, result counts, snippet lengths, page-read depth, turn limits, temperature, backoff parameters, and parallel agent concurrency. No threshold or endpoint is hardcoded. The subsystem integrates into `server.py` via three additive hooks that do not touch the investigation or lookup routes.

---

## Data flow at a glance

### Single-turn agent mode

1. **User sends a chat message** — `POST /api/chat/complete` (SSE) receives the message, model spec, and thread ID.
2. **Routing decision** — `route_hint(query)` checks 13 regex patterns (possessive, internal metrics, time-sensitive, external-kind, etc.) and produces a `{lean, signal}` advisory; server checks `webtool.web_enabled()` and `grounded is None and not route_investigation` guard, then dispatches to `webtool.stream_web_chat()`.
3. **System prompt injection** — `_augment_system(msgs)` appends `WEB_SYSTEM` (the internal-vs-external decision rule) to the message list.
4. **Model turn (tool-call loop)** — `_run(spec, msgs, trace)` streams one model turn via `stream_turn_nvidia()` or `stream_turn_gemini()`; max `MAX_TURNS` = 6 turns.
5. **Tool dispatch** — `_exec_tool(name, args, trace)` executes each `web_search` or `read_page` call and emits live timeline step events.
   - `web_search` → SearXNG HTTP GET → structured result list.
   - `read_page` → SSRF-guarded HTTP GET → stripped plain text (up to 6,000 chars).
6. **Result formatting** — `_fmt_search()` / `_fmt_read()` format results as numbered text the model reads; model decides whether to search again, read a page, or synthesize.
7. **Leaked-JSON salvage** — if the model emits a tool call as bare JSON content, `_salvage_leaked()` buffers it (never shown to user), parses it back into a real tool call, and re-runs.
8. **Forced synthesis** — if the loop exits without clean prose (hit `MAX_TURNS` or all suspect JSON), `_SYNTH_NUDGE` triggers a final model turn with `tool_choice="none"` to guarantee a prose answer.
9. **Sources footer** — deduplicated source URLs accumulated during the loop are appended as a markdown-linked numbered list (max 8).
10. **Server persists, frontend renders** — the server accumulates the assistant reply and persists it to `chat_messages`; the frontend renders step cards (timeline) + streamed prose.

### Deep-research mode (parallel, opt-in)

1. **Deep toggle active** — server detects `req.deep=True` and `webtool.deep_enabled()`, dispatches to `webtool.stream_deep_research()`.
2. **Plan** — `_plan()` calls the model to decompose the question into up to `DEEP_TRACKS` (default 10) sub-questions (JSON output); falls back to a 4-question template on parse failure.
3. **Parallel research agents** — `DEEP_TRACKS` threads run concurrently, each running `_research_track()`: frame queries → web_search → read_page (top-K unique-domain) → `_extract()` (LLM-cited findings per sub-question). Concurrency capped by `BoundedSemaphore(DEEP_LLM_CONCURRENCY)`.
4. **Event relay** — main thread drains a shared `Queue` in real time, relaying each agent's step events live.
5. **Synthesis** — `_synthesize_stream()` passes all agent findings to the model (`DEEP_SYNTH_SYSTEM` prompt) for a final comprehensive report with numbered inline citations.
6. **Sources footer + done** — deterministic numbered sources list appended; `{"type": "done"}` emitted.

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│  USER  ──POST /api/chat/complete──►  server.py                                  │
│                                         │                                        │
│                          route_hint()   │  webtool.web_enabled()?               │
│                          (13 regexes)   │  grounded is None?                    │
│                                         ▼                                        │
│                              webtool/agent.py                                   │
│                              stream_web_chat()                                  │
│                                    │                                             │
│                       _augment_system(msgs)  ◄── WEB_SYSTEM (prompt.py)         │
│                                    │                                             │
│                            ┌───────┴──────┐                                     │
│                    NVIDIA   │              │  Gemini                             │
│               stream_turn_nvidia()  stream_turn_gemini()                        │
│                            └───────┬──────┘                                     │
│                                    │ tool call: web_search / read_page          │
│                                    ▼                                             │
│                           _exec_tool()                                          │
│                           ┌──────────────────────┐                              │
│                           │  search.web_search()  │──► SearXNG HTTP GET         │
│                           │  search.read_page()   │──► SSRF-guard ► httpx GET   │
│                           └──────────────────────┘                              │
│                                    │                                             │
│                          step events (web_query,                                 │
│                          web_sources, web_read) ───► SSE stream ──► frontend    │
│                                    │                                             │
│                      clean prose? ─┤ No ──► _SYNTH_NUDGE (tool_choice=none)     │
│                                    │                                             │
│                       sources footer ──► SSE content chunks                     │
│                                    │                                             │
│                               {"type":"done"} ──► server persists chat_messages │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## Stages in detail

### Stage 0 — Server routing & activation guard (`server.py`)

**Input:** `POST /api/chat/complete` request body: `{messages, model_spec, thread_id, deep: bool}`. The model spec includes `{provider: 'nvidia'|'gemini', id: str, max_tokens: int, extra: dict}`.

**Processing:**
- `webtool.web_enabled()` checks `READ_WEB_SEARCH` env var (default `1`).
- `webtool.deep_enabled()` checks `READ_WEB_DEEP_ENABLED` env var (default `1`).
- Guard (line 940 in server.py): web chat runs only on pure-chat turns — `grounded is None` AND `not route_investigation`. Data-lookup and investigation routes bypass this entirely.
- `route_hint(last_user)` from `webtool/prompt.py` runs 13 regex patterns and returns `{lean: 'graph'|'web'|'hybrid', signal: str}` for the trace log; advisory only.
- Deep mode check: if `req.deep and webtool.deep_enabled()` → dispatch to `webtool.stream_deep_research()` (lines 794–810). Otherwise → `webtool.stream_web_chat()` (line 940+).
- If an exception is raised BEFORE any content is produced, the server falls through to the plain-chat streamer (lines 961–969) — graceful degradation.

**Output:** dispatch to `stream_web_chat()` or `stream_deep_research()`, with `spec`, `msgs`, `last_user`, `thread_id`.

**Connects to:** `webtool/agent.py:stream_web_chat()`, `webtool/deep.py:stream_deep_research()`.

---

### Stage 1 — System prompt injection & routing heuristic (`webtool/prompt.py`)

**Input:** the current `messages` list (role/content dicts) + the user's raw query string.

**Processing:**

`_augment_system(msgs)` appends the `WEB_SYSTEM` constant to any existing system message, or creates one. `WEB_SYSTEM` (~800 tokens) teaches the model:

- **INTERNAL** (graph, do not web-search): possessive framing ("our error rate", "my users", "the team's tickets"), named SaaS tools without explicit external markers ("Stripe" alone = their data), and internal metrics from the INTERNAL STOP-LIST:
  `error rate · failure rate · charges · refunds · sign-ups · conversions · checkout/funnel · deploys · incidents · tickets · revenue · their users/customers`.
- **EXTERNAL** (use `web_search` + `read_page`): public info, documentation, API changelogs, time-sensitive queries ("latest", "current", "today", "2026", "newest"), explicit external markers ("API docs", "changelog", "industry benchmark"), general knowledge ("what is X", "how does X work").
- **HYBRID**: search the web ONLY for the external half; explicitly separate what's theirs from web-sourced facts.
- **Honesty discipline**: cite every external claim as `[source title](https://url)`, flag source conflicts, acknowledge thin results, never fabricate.

`route_hint(query)` is a deterministic, pure-function heuristic (no model call) that mirrors the prose rules for inspection and testing:

| Regex (compiled at module load) | Signal type |
|---|---|
| `_TIME_RX` | time-sensitive: latest/current/today/2026/breaking/news + 19 patterns |
| `_WEB_VERB_RX` | explicit web intent: "search the web", "google it", "find online" |
| `_EXTERNAL_KIND_RX` | external-tool metadata: api/sdk/docs/changelog/best practice/tutorial/pricing/alternative |
| `_WHAT_IS_RX` | general knowledge: "what is", "who", "when", "where", "explain", "define", "how does X work" |
| `_COMPARE_RX` | comparative/external: compare/industry/benchmark/average/vs./competitors/market standard |
| `_POSSESSIVE_RX` | internal framing: our/my/mine/the team's/we're/we have/us/ours |
| `_INTERNAL_METRIC_RX` | internal metrics: error rate/failure rate/charges/revenue/deploy/incident/ticket/top error/our users |
| `_SHOW_RX` | retrieval verb: show/list/how many/count/breakdown/fetch/pull up |

Decision logic: possessive (`_POSSESSIVE_RX`) or internal metric (`_INTERNAL_METRIC_RX`) sets `internal=True`; web_verb, external_kind, compare, (time-sensitive AND not purely possessive), or (what_is AND not internal) sets `web=True`. `internal AND web` → `lean='hybrid'`; `internal only` → `lean='graph'`; `web only` → `lean='web'`; neither → `lean='graph'` (defaults to user's own data).

Deep-research system prompts also live here:
- `DEEP_PLAN_SYSTEM` — instructs the model to decompose into 3–6 non-overlapping sub-questions; output strict JSON `{"subquestions": [...]}`.
- `DEEP_EXTRACT_SYSTEM` — instructs extraction of key findings with inline `[source title](url)` citations; 3–6 sentences; never invent.
- `DEEP_SYNTH_SYSTEM` — instructs lead-author synthesis; cite every factual claim as `[n]`; call out conflicts/gaps/confidence; no JSON or meta-commentary.

**Output:** enriched `messages` list (with `WEB_SYSTEM` injected); `route_hint()` returns `{lean: str, signal: str}` for trace logging.

**Connects to:** `webtool/agent.py:_augment_system()` (called at turn start); `server.py` (calls `route_hint()` for trace).

---

### Stage 2 — Tool-call agent loop (`webtool/agent.py:stream_web_chat()`)

**Input:** `spec` (model descriptor), `msgs` (message list with `WEB_SYSTEM` already injected), `last_user` (for trace), `thread_id` (optional).

**Processing:**

`stream_web_chat()` is a generator. It calls `_run(spec, msgs, trace)` which drives the tool-calling loop:

**Provider routing** (`spec['provider']`):
- `'nvidia'` → `stream_turn_nvidia(spec, msgs, tools, tool_choice)`: OpenAI-compatible SSE; tool calls recorded as `{role:'assistant', tool_calls:[...], content:''}`, results as `{role:'tool', tool_call_id:id, content:result}`.
- `'gemini'` → `stream_turn_gemini(spec, msgs, tools, tool_choice)`: messages converted via `_to_gemini()` to `contents` array + `systemInstruction`; tool calls as `functionCall` parts; results as `functionResponse` parts.

**Tool schema** (unified, provider-translated at call time):
- `web_search(query: str, max_results?: int, time_range?: 'day'|'week'|'month'|'year')`.
- `read_page(url: str)` — only exposed when `READ_WEB_READ_PAGE=1`.

**Turn loop** (max `MAX_TURNS` = 6, env `READ_WEB_MAX_TURNS`):
- Stream each model turn: yields `('reasoning', delta)` · `('content', delta)` · `('tool_calls', [...])` or `('stop', None)`.
- Detect leaked JSON: if the first non-whitespace character of content is `{`, set `suspect=True` and buffer instead of streaming live.
- At end of turn: if no tool calls AND content started with `{` → call `_salvage_leaked(buffered)`:
  - Extracts `{"url":"..."}` → generates `read_page` call (id: `"salv_r"`).
  - Extracts `{"query":"..."}` + optional `time_range` → generates `web_search` call (id: `"salv_s"`).
  - Extracts `{"name":"web_search"|"read_page","arguments":{...}}` or variants (`"tool"`, `"function"`, `"args"`, `"input"`, `"parameters"`) → normalizes to unified call shape.
  - If salvage succeeds: loop continues with the recovered call; if it fails: loop exits.
- Execute tool calls via `_exec_tool(name, args, trace)` (Stage 3 below).
- Clean prose detected → break loop.

**Model configuration:**
- `TEMPERATURE` = 0.3 (env `READ_WEB_TEMPERATURE`) — low for stable query framing and grounded prose.
- `MAX_TOKENS_OUT` = 8000 (env `READ_WEB_MAX_TOKENS_OUT`) — per-turn output limit.
- `MODEL_TIMEOUT` = 90s (env `READ_WEB_MODEL_TIMEOUT`) — per-turn streaming deadline.
- `BURST_SLEEP` = 0.4s (env `READ_WEB_BURST_SLEEP`) — small sleep between successive tool calls.

**Forced synthesis guarantee:** after the loop, if final output is empty or suspect JSON, emit `_SYNTH_NUDGE` and run one additional model turn with `tool_choice="none"` (no tools allowed). If synthesis also fails → emit fallback: "I gathered relevant sources but couldn't compose a clean summary this time — the key sources are listed below."

**Sources footer:** throughout `_run()`, every source URL from `web_sources` steps is tracked in a `seen` set and a `sources` list. After prose is produced, if sources exist, a markdown footer is streamed in 24-char chunks: `**Sources**\n1. [title](url)\n2. [title](url)...` (max 8 entries).

**Trace logging:** at end of each turn, `_trace(last_user, spec, trace)` prints to stdout:
```
[webtool] model=<id> lean=<graph|web|hybrid> signal=<reason> q=<query[:90]> actions=[search:q->N; read:domain->ok; ...]
```

**Output:** generator yielding SSE-shaped dicts:
```python
{"type": "reasoning", "delta": str}   # live chain-of-thought
{"type": "content", "delta": str}     # answer prose (24-char chunks)
{"type": "step", "step": {...}}       # timeline card
{"type": "done"}                      # terminal signal
```

**Connects to:** `webtool/search.py` (tool execution), `webtool/providers.py` (model streaming), `server.py` (SSE relay + message persistence).

---

### Stage 3a — Web search tool (`webtool/search.py:web_search()`)

**Input:** `web_search(query: str, max_results: int = None, time_range: str = None)` called from `_exec_tool()`.

**Processing:**

1. Empty query guard → return `{ok: False, error: 'empty query'}` immediately.
2. Build SearXNG request params: `q=query`, `format=json` (required; 403 if not enabled in SearXNG `settings.yml`), `safesearch=READ_WEB_SAFESEARCH` (default 1), `language=READ_WEB_LANGUAGE` (default `en`), `engines=READ_WEB_SEARXNG_ENGINES` (default empty = instance default), `time_range` (if valid enum value).
3. HTTP GET to `{READ_WEB_SEARXNG_URL}/search` with exponential backoff: up to `MAX_RETRIES` = 4 attempts; 429 → sleep `_sleep_backoff(attempt)` = `min(BACKOFF_CAP, BACKOFF_BASE ** attempt) + random.uniform(0, BACKOFF_JITTER)` (BACKOFF_BASE=1.6, BACKOFF_CAP=30s, BACKOFF_JITTER=0.5s); 403 → return error with hint to enable JSON format in SearXNG; other non-200 → return error immediately; exception → log + retry. HTTP timeout: `HTTP_TIMEOUT` = 12s (env `READ_WEB_HTTP_TIMEOUT`). User-Agent: `READ_WEB_USER_AGENT`.
4. Parse JSON `data["results"]`; for each row: extract `url` (skip if missing or already seen — dedup by URL), `title` (clipped to 160 chars via `_clip()`), `content` as `snippet` (clipped to `SNIPPET_MAX` = 360 chars), `domain` via `domain_of(url)`, `favicon` via `favicon_for(url)` (Google Favicon API template `READ_WEB_FAVICON_TMPL`), `engine`. Stop at `MAX_RESULTS` = 8 (env `READ_WEB_MAX_RESULTS`).
5. Return result dict; on any failure, return `{ok: False, results: [], count: 0, error: msg}` with the `recipe` dict (endpoint + params + limit) for audit.

**Output (success):**
```python
{
  "ok": True, "query": str, "count": int, "source": "searxng",
  "results": [{"title", "url", "snippet", "domain", "favicon", "engine"}, ...],
  "error": None,
  "recipe": {"endpoint": str, "params": dict, "max_results": int}
}
```

**Timeline events emitted (via `_exec_tool()`):**
1. `{type:'step', step:{kind:'web_query', title:'Web search · {q[:64]}', detail:q, query:q, time_range:tr}}` — query is running.
2. `{type:'step', step:{kind:'web_sources', title: same, query:q, count:N, sources:[...], error:str|null}}` — results are back (upserts the same timeline card by title).

**Trace appended:** `('search', f"{q!r}->{count}")`.

**Connects to:** `webtool/agent.py:_exec_tool()` (caller); `webtool/agent.py:_fmt_search()` (formats for model context).

---

### Stage 3b — Page read tool (`webtool/search.py:read_page()`)

**Input:** `read_page(url: str)` called from `_exec_tool()`.

**Processing:**

1. **SSRF guard** (`is_public_url(url)`): resolves hostname via `socket.getaddrinfo()`; rejects if ANY resolved address is private (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), loopback (127.x, ::1), link-local (169.254.x — including AWS metadata 169.254.169.254), reserved, multicast, or unspecified. Blocks `.local`/`.internal`/`.lan`/`.localhost` domains. Fail-closed: any resolution failure → reject. URL must start with `http://` or `https://`.
2. HTTP GET with same exponential backoff (up to MAX_RETRIES=4, HTTP_TIMEOUT=12s, User-Agent). Accept header: `text/html,application/xhtml+xml`. Non-200 or non-HTML/text Content-Type → return error.
3. HTML stripping: remove `<script>`, `<style>`, `<noscript>`, `<template>`, `<svg>`, `<head>` blocks entirely; replace `</p>`, `</div>`, `</li>`, `</h1–h6>`, `</tr>`, `</section>`, `</article>`, `</br>` with `\n`; strip remaining tags with `<[^>]+>` → ` `; HTML-unescape entities; collapse `[ \t\r\f\v]+` → single space; collapse multiple newlines → `\n\n`; strip leading/trailing whitespace.
4. Extract `<title>` (regex, case-insensitive; HTML-unescape; clip to 200 chars); fallback to `domain_of(url)`.
5. Cap page text to `READ_MAX_CHARS` = 6000 chars (env `READ_WEB_READ_MAX_CHARS`); append `…` if truncated.

**Output (success):**
```python
{
  "ok": True, "url": str, "domain": str, "favicon": str,
  "title": str, "text": str, "chars": int, "error": None
}
```

**Timeline event emitted:**
`{type:'step', step:{kind:'web_read', title:'Reading {domain}', detail:title, url:url, domain:domain, favicon:favicon, read:bool, error:str|null}}`.

**Trace appended:** `('read', f"{domain}->{ok?'ok':error}")`.

**Tool disabled by config:** if `READ_WEB_READ_PAGE='0'`, this tool is not exposed to the model schema.

**Connects to:** `webtool/agent.py:_exec_tool()` (caller); `webtool/agent.py:_fmt_read()` (formats for model context).

---

### Stage 3c — Result formatting for model context (`webtool/agent.py`)

**Input:** result dicts from `web_search()` or `read_page()`.

**Processing:**

`_fmt_search(res)`:
- On failure or empty results: returns "I couldn't find results — do NOT fabricate."
- On success: returns numbered list `[1] Title — domain\n    url\n    snippet`, ending with "(To read a full page for more detail, call read_page(url).)"

`_fmt_read(res)`:
- On failure: suggests trying the search snippet or a different source.
- On success: returns `Read {url} — {title}:\n{text}`.

**Output:** plain-text strings appended to the model's message context as `{role:'tool', tool_call_id:id, content:formatted_text}`.

**Connects to:** next model turn in `_run()` — the model reads these and decides whether to search again, read another page, or synthesize the final answer.

---

### Stage 4 — Model providers (`webtool/providers.py`)

**Input:** `spec` (provider + model id + max_tokens + extra), `messages` (conversation + tool results), `tools` (unified schema), `tool_choice`.

**Processing:**

`stream_turn_nvidia(spec, msgs, tools, tool_choice)`:
- Sends to `NVIDIA_CHAT_URL` (default `https://integrate.api.nvidia.com/v1/chat/completions`) with `NVIDIA_API_KEY`.
- Tool format: `[{"type":"function","function":{"name":"web_search","description":"...","parameters":{...}}}]`.
- Yields `('reasoning', delta)`, `('content', delta)`, `('tool_calls', [...])`, or `('stop', None)`.

`stream_turn_gemini(spec, msgs, tools, tool_choice)`:
- Converts messages via `_to_gemini()`: `role:'user'/'assistant'/'tool'` → `contents` array with `parts`; system message → `systemInstruction`.
- Tool format: `{"functionDeclarations":[{"name":"web_search","description":"...","parameters":{...}}]}` with `toolConfig={"functionCallingConfig":{"mode":"AUTO"}}`.
- Tool calls: `functionCall` parts; results: `functionResponse` parts.

`complete_text(spec, messages)`:
- Blocking (non-streaming) call used by deep research plan/extract stages.
- Delegates to `stream_turn_nvidia` or `stream_turn_gemini` with `tools=None`; accumulates `('content', ...)` chunks; returns concatenated string.

**Backoff:** HTTP 429/5xx → exponential backoff via `_open_with_backoff()` (same BACKOFF_BASE=1.6, BACKOFF_CAP=30s, BACKOFF_JITTER=0.5s, MAX_RETRIES=4).

**Output:** streaming event tuples consumed by `_run()` in `agent.py`.

**Connects to:** `webtool/agent.py` (all model streaming paths); `webtool/deep.py` (`complete_text` for plan + extract stages).

---

### Stage 5 — Deep research mode (`webtool/deep.py:stream_deep_research()`)

**Input:** same signature as `stream_web_chat()`: `spec`, `msgs`, `last_user`, `thread_id`.

**Processing:**

**5a. PLAN** — `_plan(spec, query)`:
- Calls `providers.complete_text()` with `DEEP_PLAN_SYSTEM` prompt. Parses JSON `{"subquestions":[...]}`.
- De-duplicate sub-questions (lowercase-key), cap at `DEEP_TRACKS` = 10 (env `READ_WEB_DEEP_TRACKS`).
- Fallback on parse failure: 4-question hardcoded template (original query + "latest 2026 developments" + "key facts/numbers" + "expert analysis/perspectives").
- Emits: `{type:'step', step:{kind:'deep_plan', title:'Research plan · N angles', subquestions:[...]}}`.

**5b. PARALLEL RESEARCH** — `_research_track(i, sub, spec, query, emit, sem, trace)` per sub-question (daemon threads):

Each agent:
1. `_frame_queries(sub, query)`: generates `DEEP_QUERIES_PER_TRACK` = 2 (env `READ_WEB_DEEP_QUERIES`) queries; adds "+ latest 2026" variant if sub-question < 90 chars.
2. Per query: `search.web_search(qq, DEEP_RESULTS_PER_Q)` where `DEEP_RESULTS_PER_Q` = 6 (env `READ_WEB_DEEP_RESULTS`). Emits `web_sources` step with `track` index.
3. `_pick_to_read(sources, DEEP_READ_PER_TRACK)`: top-K unique-domain strategy (skip same domain + same URL); `DEEP_READ_PER_TRACK` = 2 (env `READ_WEB_DEEP_READ`). Calls `search.read_page(url)` per selected URL. Emits `web_read` step.
4. Acquire `BoundedSemaphore(DEEP_LLM_CONCURRENCY)` (default 4, env `READ_WEB_DEEP_LLM_CONCURRENCY`) before calling `_extract(spec, sub, sources, reads)`:
   - Assembles context: page texts (capped at 3000 chars each, prefixed `PAGE {url} ({title}):`) + up to 6 de-duplicated snippets (prefixed `SNIPPET {url}: {snippet}`); total context cap 12,000 chars.
   - Calls model with `DEEP_EXTRACT_SYSTEM` prompt; `DEEP_EXTRACT_MAX_TOKENS` = 1200 (env `READ_WEB_DEEP_EXTRACT_MAX_TOKENS`). Returns 3–6 sentence cited findings or graceful fallback ("No usable sources found for this angle").
5. Emits `deep_finding` step; stores `{sub, findings, sources: dedup(sources)[:8]}` in `results[i]`.

Thread coordination: all agents emit into a shared `Queue()`; main thread drains it in 0.5s-timeout polls, relaying events live. Deadline: `max(len(threads) * DEEP_TRACK_TIMEOUT * 0.5, DEEP_TRACK_TIMEOUT) + 90` seconds (default ≈ 690s for 10 agents). On timeout: join threads (5s), final drain, emit system warning step: `{kind:'deep_finding', agent:'System', title:'⚠ N agent(s) timed out', detail:...}`.

**5c. SYNTHESIS** — `_synthesize_stream(spec, query, results, sources)`:
- Collects all sources across agents via `_collect_sources()`: dedup by URL, cap at 24.
- Assembles brief: all successful findings (cap total context 24,000 chars).
- Streams model response via `DEEP_SYNTH_SYSTEM` prompt; `DEEP_SYNTH_MAX_TOKENS` = 8000 (env `READ_WEB_DEEP_SYNTH_MAX_TOKENS`). Translates `('reasoning', text)` / `('content', text)` tuples to SSE events.
- Fallback: if synthesis yields no content, `_fallback_report()` concatenates non-empty agent findings — no synthesis, still cited.

**5d. SOURCES FOOTER + DONE**: numbered `[N]. [title or domain](url)` list streamed in 24-char chunks; `{"type":"done"}` emitted.

**Output:** same SSE event dict shapes as `stream_web_chat()`, plus:
- `{type:'step', step:{kind:'deep_plan', ...}}` — plan card.
- `{type:'step', step:{kind:'deep_finding', track:int, agent:str, sub:str, findings:str, ...}}` — per-agent finding card.
- All `web_query`/`web_sources`/`web_read` steps carry `track` and `agent` fields for grouped frontend rendering.

**Connects to:** `server.py` (dispatcher, lines 794–810); `webtool/providers.py` (plan + extract calls); `webtool/search.py` (tool execution per agent).

---

## What the user sees

When the chat model decides to search the web, the user sees a live **Claude-style timeline** — a vertical sequence of cards that update in real time rather than a blank loading spinner.

**Timeline cards appear in this order:**

1. **"Web search · \<query\>"** — a search card appears immediately with the model's exact query text. It shows a spinning or "searching…" indicator while the SearXNG call is in flight.
2. **Sources update** — the same card transitions (upserted by title) to show result count and a list of sources, each with the site's favicon, title, domain, and snippet. Users can see which sites the model found and judge quality before reading the answer.
3. **"Reading \<domain\>"** — if the model decides to read a full page, a new card appears showing the domain, favicon, and page title. This is distinct from the search card so users know a deeper read is happening.
4. Multiple rounds of search and read may appear as the model iterates (up to `MAX_TURNS` = 6 tool calls before forced synthesis).
5. **Answer prose** — once the model has gathered enough information, the final answer streams character-by-character in the chat (typewriter effect, 24-char chunks). The answer includes inline markdown citations in `[source title](https://url)` format — every external factual claim is clickable.
6. **Sources footer** — a numbered `**Sources**` list appears at the end of the answer (up to 8 deduplicated URLs), so users can see the full provenance at a glance even if inline citations were dropped.

In **deep research mode**, the experience is richer: a "Research plan · N angles" card appears first, listing the decomposed sub-questions. Then up to 10 parallel agent streams fill the timeline simultaneously — each agent has its own search → read → finding cards labeled by agent number and sub-question. As agents complete their work, their findings cards appear. Finally, a synthesis pass produces a comprehensive multi-section report with numbered `[n]` inline citations and a numbered sources registry.

**What the server surfaces to the frontend (SSE shapes):**
```
{"type": "reasoning", "delta": str}           # chain-of-thought text (if model supports)
{"type": "content", "delta": str}             # prose answer chunks
{"type": "step", "step": {
    "kind": "web_query",                       # search initiated
    "title": str, "detail": str,
    "query": str, "time_range": str|null
}}
{"type": "step", "step": {
    "kind": "web_sources",                     # results received (upserts same card)
    "title": str, "query": str,
    "count": int,
    "sources": [{"title","url","snippet","domain","favicon","engine"}, ...],
    "error": str|null
}}
{"type": "step", "step": {
    "kind": "web_read",                        # page read initiated
    "title": str, "detail": str,
    "url": str, "domain": str, "favicon": str,
    "read": bool, "error": str|null
}}
{"type": "step", "step": {                    # deep research only
    "kind": "deep_plan",
    "title": str, "query": str,
    "subquestions": [str, ...]
}}
{"type": "step", "step": {                    # deep research only
    "kind": "deep_finding",
    "title": str, "sub": str,
    "findings": str,
    "track": int, "agent": str
}}
{"type": "done"}                              # terminal, always present
```

---

## Key design decisions & moats

**Leaked-JSON salvage (model robustness).** Some models (notably gpt-oss-120b) occasionally emit a tool call as bare JSON content instead of a structured `tool_calls` message — a known non-deterministic quirk at temperature > 0. The agent buffers any content whose first non-whitespace character is `{`, never streaming it live. `_salvage_leaked()` parses the buffered JSON and converts it back into a real tool call. If salvage fails, the buffer is discarded and synthesis is forced. The invariant: **the user never sees a raw JSON blob in the chat**.

**Forced synthesis guarantee.** If the turn loop exits without clean prose (all tool calls, hit `MAX_TURNS`, or all content was suspect JSON), `_SYNTH_NUDGE` triggers a final model turn with `tool_choice="none"` forcing prose output. If that also fails, a deterministic fallback message is emitted. **A clean answer is always produced** — the chat turn never ends silently.

**SSRF hardening.** `is_public_url(url)` resolves the target hostname via `socket.getaddrinfo()` and inspects every returned IPv4/IPv6 address. It rejects loopback (127.x, ::1), private (10/8, 172.16/12, 192.168/16), link-local (169.254.x — including the AWS metadata endpoint 169.254.169.254), reserved, multicast, and unspecified addresses. Fail-closed: any resolution exception → rejected. This prevents a confused or adversarial model from using `read_page()` to probe internal services.

**Internal-vs-external firewall.** The `WEB_SYSTEM` prompt and the `route_hint()` heuristic work in tandem. The prompt teaches the model an explicit decision tree with 18 named SaaS tools, an INTERNAL STOP-LIST of metrics, and a possessive-override rule ("our latest deploys" stays internal despite "latest" being time-marked). `route_hint()` is a pure deterministic function — same input always produces the same `{lean, signal}` — so routing is unit-testable and production traces show exactly which pattern fired on every query.

**Anti-hallucination in synthesis.** The model is instructed to cite every external claim as `[source title](url)`, flag source conflicts explicitly, acknowledge thin or low-quality results, and never state a confident claim the search did not support. `_fmt_search()` tells the model "do NOT fabricate" when SearXNG returns 0 results. The deep-research synthesis prompt adds "an uncited factual claim is unacceptable." The deterministic numbered Sources footer (the citation registry) ensures provenance is recoverable even if the model drops some inline citations.

**Graceful degradation.** SearXNG down → `ok=False` with error text; model handles it in prose ("couldn't find reliable information"). Page read fails → error returned; model uses snippet or tries another URL. Any exception raised before the model produces text → server falls through to the plain-chat streamer. No exception breaks the chat turn visible to the user.

**Exponential backoff + jitter.** HTTP 429 from SearXNG or the model API retries with `min(BACKOFF_CAP, BACKOFF_BASE ** attempt) + random.uniform(0, BACKOFF_JITTER)` (BACKOFF_BASE=1.6, BACKOFF_CAP=30s, BACKOFF_JITTER=0.5s, MAX_RETRIES=4). In parallel deep research, the `BoundedSemaphore(DEEP_LLM_CONCURRENCY)` holds the slot during backoff, so rate-limited agents queue rather than concurrently hammering the API.

**Receipt-carrying results.** Every `web_search()` response includes a `recipe` field containing the exact endpoint URL, params dict, and max_results limit used. This makes every web fetch auditable: "which SearXNG instance, which engines, which exact query parameters produced this result."

**Model-agnostic provider abstraction.** The same tool catalog is exposed to NVIDIA (gpt-oss/kimi/glm) and Gemini via a single unified schema; `stream_turn_nvidia()` and `stream_turn_gemini()` each translate to their native wire format. Adding a new provider (e.g., Anthropic) requires one new streaming function and one format translation rule — zero changes to `agent.py` or the tool catalog.

**Deduplication at multiple levels.** In single-turn mode: source URLs are deduplicated within a search result (set-based in `web_search()`) and across the full conversation turn (agent-level `seen` set for the footer). In deep-research mode: per-agent URL dedup, domain-diversity-picking in `_pick_to_read()`, and cross-agent URL dedup in `_collect_sources()` for the final registry (cap 24). Sub-questions are also deduplicated by lowercase key before being distributed to agents.

---

## Reference tables

### DB tables / collections touched

| Name | Read/Write | Purpose |
|---|---|---|
| `chat_messages` | Write (via server.py) | Persist the final assistant reply after the stream completes |
| `chat_conversations` | Read (via server.py) | Load conversation context for thread continuity |

Note: `webtool/` itself makes no direct DB writes. The server's `/api/chat/complete` handler persists the accumulated assistant message to ArcadeDB after the SSE stream completes.

### Models used

| Model | Stage | Provider | Settings |
|---|---|---|---|
| gpt-oss-120b-vision (or kimi/glm) | Single-turn agent loop | NVIDIA | temp=0.3, max_tokens=MAX_TOKENS_OUT (8000), timeout=90s |
| Gemini v1beta (user-selected) | Single-turn agent loop | Google | temp=0.3, max_tokens=8000, thinkingConfig per model |
| User-selected model (gpt-oss/kimi/glm/gemini) | Deep plan (`_plan`) | NVIDIA or Google | max_tokens from spec; `complete_text()` blocking |
| User-selected model | Deep extract (`_extract`) | NVIDIA or Google | max_tokens=DEEP_EXTRACT_MAX_TOKENS (1200) |
| User-selected model | Deep synthesis (`_synthesize_stream`) | NVIDIA or Google | max_tokens=DEEP_SYNTH_MAX_TOKENS (8000), streaming |

### Environment-variable knobs

| Name | Default | Purpose |
|---|---|---|
| `READ_WEB_SEARCH` | `1` | Master switch — enable web search route |
| `READ_WEB_DEEP_ENABLED` | `1` | Enable parallel deep-research mode |
| `READ_WEB_READ_PAGE` | `1` | Expose `read_page` tool to the model |
| `READ_WEB_SEARXNG_URL` | `http://localhost:8080` | Self-hosted SearXNG instance root URL |
| `READ_WEB_SEARXNG_ENGINES` | `""` | Comma-list of SearXNG engines (empty = instance default) |
| `READ_WEB_SAFESEARCH` | `1` | SearXNG safe-search level (0=off, 1=moderate, 2=strict) |
| `READ_WEB_LANGUAGE` | `en` | SearXNG language filter |
| `READ_WEB_MAX_RESULTS` | `8` | Results returned per search |
| `READ_WEB_SNIPPET_MAX` | `360` | Character cap per result snippet |
| `READ_WEB_READ_MAX_CHARS` | `6000` | Character cap for fetched page text |
| `READ_WEB_HTTP_TIMEOUT` | `12.0` | Per-request HTTP timeout (seconds) |
| `READ_WEB_MAX_RETRIES` | `4` | Retry attempts on 429/5xx |
| `READ_WEB_BACKOFF_BASE` | `1.6` | Exponential backoff base |
| `READ_WEB_BACKOFF_CAP` | `30` | Max backoff sleep (seconds) |
| `READ_WEB_BACKOFF_JITTER` | `0.5` | Random jitter added per retry (seconds) |
| `READ_WEB_USER_AGENT` | Mozilla Chrome 124 | HTTP User-Agent header for SearXNG + page reads |
| `READ_WEB_FAVICON_TMPL` | Google Favicon API | Favicon URL template (`{domain}` substituted) |
| `READ_WEB_MAX_TURNS` | `6` | Max tool-call turns before forced synthesis |
| `READ_WEB_MAX_TOKENS_OUT` | `8000` | Per-turn token output limit |
| `READ_WEB_TEMPERATURE` | `0.3` | Model temperature (low = stable query framing) |
| `READ_WEB_MODEL_TIMEOUT` | `90` | Per-turn model streaming timeout (seconds) |
| `READ_WEB_BURST_SLEEP` | `0.4` | Sleep between successive tool calls (seconds) |
| `READ_WEB_DEEP_TRACKS` | `10` | Number of parallel research agents |
| `READ_WEB_DEEP_RESULTS` | `6` | Search results per agent query |
| `READ_WEB_DEEP_READ` | `2` | Pages each agent reads in full |
| `READ_WEB_DEEP_QUERIES` | `2` | Search queries framed per sub-question |
| `READ_WEB_DEEP_LLM_CONCURRENCY` | `4` | Max concurrent model calls across agents |
| `READ_WEB_DEEP_SYNTH_MAX_TOKENS` | `8000` | Token budget for final synthesis |
| `READ_WEB_DEEP_EXTRACT_MAX_TOKENS` | `1200` | Token budget per agent extraction |
| `READ_WEB_DEEP_TRACK_TIMEOUT` | `120` | Wall-clock timeout per agent (seconds) |
| `NVIDIA_CHAT_URL` | `https://integrate.api.nvidia.com/v1/chat/completions` | NVIDIA model endpoint |
| `NVIDIA_API_KEY` | — | NVIDIA API key (required for gpt-oss/kimi/glm) |
| `GEMINI_BASE` | `https://generativelanguage.googleapis.com/v1beta` | Gemini endpoint base |
| `GEMINI_API_KEY` | — | Google Gemini API key |
