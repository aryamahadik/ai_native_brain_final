# Atmosphor → Claude-Code-Level Agentic Workspace — The Whole Plan

> Source of truth for turning the Atmosphor **chat section** into a real agentic AI workspace by
> adopting the **Claude-Fable-5** system prompt's capabilities, over the existing OSS/free stack
> (NVIDIA gpt-oss/kimi/glm/minimax + Gemini, EmbeddingGemma, ArcadeDB, SearXNG — **no Anthropic API**).
>
> Built from a multi-agent study of the codebase (6 area maps) + a tool-by-tool analysis of the
> Claude-Fable-5 prompt. This is a **plan**, not code.

---

## 0. The thesis (read this first)

You don't build an agent from scratch. You **unify three real agent engines you already shipped**
behind ONE loop + ONE tool registry, then layer the missing pieces (skills, artifacts, visualization,
code-exec) on top.

The keystone is a single structural change: turn `server.py::_route_chat_turn` from a **one-shot lane
switch** into the **gate of a multi-step tool loop**, reusing `webtool/agent.py::_run_single` — which
is already a working, provider-agnostic, streaming ReAct tool loop on your OSS models.

**Phase 0 + Phase 1 is the 80/20.** They convert the chat from a 4-lane switch into a genuine
multi-tool agent over assets you already built, with exactly one new infra piece (a persistent KG
worker). Everything after makes it *feel* like Claude.

---

## 1. Where you are today — the 3 agentic engines

| Engine | What it is | Key files |
|---|---|---|
| **Web tool loop** | A complete provider-agnostic, streaming ReAct loop (model emits tool_calls → server executes → results appended → loop ≤ `MAX_TURNS` → forced synthesis, with leaked-JSON salvage). **Fenced to web tools.** | `webtool/agent.py::_run_single` (184-291), `webtool/providers.py`, `webtool/search.py` |
| **KG tool belt** | ~15 receipt-carrying tools (count/breakdown/sample/classify/timeline/field_index — each returns `{ok,value,recipe,sql}`) + 2 more JSON-mode loops. Scale-verified at 917k rows. | `brain/read/evidence_tools.py`, `lookup_tools.py`, `lookup_agent.py`, `agent.py`, `investigate_all.py` |
| **Memory + artifact store** | 9-tier memory; a **versioned, immutable, handle-addressed artifact store** (the documented `►► SEAM ◄◄`); deterministic micro-tools; a fact-reconcile write engine. | `memory/` (`casefile.py`, `facts.py`, `refs.py`, `grounding.py`, `episodic.py`) |

**The one structural weakness:** `_route_chat_turn` (server.py:1070) picks ONE lane and
`chat_complete.gen()` (1357-1483) runs it at most once → the model can't chain web→lookup→investigate
in a turn. `CHAT_SYSTEM_PROMPT` (server.py:559-575) has zero tool-use discipline.

Everything else — the loop, the OSS tool-call transport, the streaming SSE timeline, the grounding
firewall, thread persistence, cancellation — **already exists and is directly reusable**.

---

## 2. COMPLETE capability coverage — every system in the prompt

Status: 🟢 have · 🟡 partial · 🔴 missing · ⏭️ deliberate skip. Effort: S/M/L/XL.

### Group 1 — The agent core

| Capability | Status | Plan | Effort |
|---|---|---|---|
| Multi-step tool loop (plan→tool→observe→repeat→synthesize) | 🟡 | Lift `_run_single` into `agentloop/loop.py`, body unchanged | L |
| Unified tool registry | 🔴 | `TOOLS = {name:{description,parameters,handler}}`; `providers._param_schema` reads from it → auto-emits to NVIDIA + Gemini | M |
| Native function-calling everywhere | 🟡 | webtool has it; migrate `brain/read/llm.py::_body` from JSON-mode to `tools=`/`tool_choice` | M |
| `tool_search` / progressive disclosure | 🟡 | `field_index` already does the data-schema half; add deferred-tool loading only if belt > ~30 tools | M |
| Citations / grounding firewall over OSS | 🟢 | Reuse closed-set `[n]` + `_grounding_errors` + DeBERTa-NLI gate; require every claim to cite a tool-returned ref | S |

### Group 2 — Data & retrieval tools (Atmosphor's actual tools)

| Capability | Status | Plan | Effort |
|---|---|---|---|
| KG count/breakdown/sample/classify/search over 18 integrations | 🟢→🟡 | Expose each as an individual registry tool (not the opaque whole-loop subprocess) | M |
| `deep_investigate` inline (no frontend round-trip) | 🟡 | Register `investigate_all.run` as a sub-agent tool (the `chat_lookup.py::_Cap` pattern); persist via `store_case_file` | M |
| `web_search` / `web_fetch` (read_page) | 🟢 | Register so they fire **mid-loop** beside KG tools; harden (domain allowlist, URL-provenance, PDF via Kreuzberg) | S |
| `conversation_search` (semantic cross-thread) | 🟡 | Embed query, cosine-match `chat_messages`/`episodic_investigations` | M |
| `recent_chats` | 🟡 | Thin wrapper over `list_threads` (mostly a UI feature already) | S |

### Group 3 — Memory

| Capability | Status | Plan | Effort |
|---|---|---|---|
| Persistent semantic facts | 🟢 | Already built (`facts.py` ADD/UPDATE/DELETE/NOOP reconcile + aging) | — |
| `memory_search` / `memory_write` tools | 🟡 | Wrap `facts._reconcile`/`_apply` + `refs.lookup_*` as model-invokable tools | M |
| `memory_user_edits` (user-controlled CRUD) | 🔴 | New small `store.py` table + tool (view/add/remove/replace) + settings UI; **must-call-before-confirm** discipline | M |
| Memory **application discipline** (no narration/attribution, sensitive-content firewall, treat-as-injection) | 🟡 | Fold into `CHAT_SYSTEM_PROMPT` + the recall ranker | S |
| `window.storage` (artifact KV persistence) | 🔴 | Build only if/when artifacts ship (ArcadeDB-backable) | S |

### Group 4 — Artifacts & visualization

| Capability | Status | Plan | Effort |
|---|---|---|---|
| Artifacts (Markdown/HTML/React canvas, versioned, re-openable) | 🟡 | Generalize `casefile` store (+`artifact_type` column, one `_TYPES` line) + a frontend artifact panel | L |
| `write_artifact` / `read_artifact` tools | 🔴 | Agent emits/references heavy outputs by handle (no re-streaming into context) | M |
| `show_widget` (model-authored SVG/HTML inline) | 🔴 | Sandboxed iframe + `sendPrompt(text)` bridge → **top new product lever** (funnel bars, outcome splits, timeline density) | L |
| `read_me` (design tokens) | 🔴 | Ship your Claude-theme tokens (terracotta/cream/charcoal + the preserved data palette) as a **system-prompt slice**, not a tool | S |
| Visual-decision flow (Step 0–3: prose → MCP tool → file → inline visual) | 🟡 | Extend the router with a "does this even need a visual / spec-trigger" gate | M |
| Browser-storage restriction (no localStorage in artifacts) | 🔴 | Enforce in the iframe + generation prompt (only once artifacts ship) | S |

### Group 5 — Skills

| Capability | Status | Plan | Effort |
|---|---|---|---|
| Skill framework (SKILL.md, **description-triggered**, **read-first-unconditional**, several-may-apply, name-is-not-the-trigger) | 🔴 | `skills/` dir of runbooks + a loader injecting the **directory** (names + trigger descriptions) and a `read_skill(name)` tool; mirror `chat_meta.collect_prompts` auto-discovery | M |
| Atmosphor skills (investigate-checkout-funnel, integration-field-audit, multi-integration-lookup, dedup-traps, lookup-recipes) | 🔴 | Encode your hard-won §0 knowledge as markdown playbooks; match task→skill with the existing `_route_vote` engine | M |
| Document skills (pptx/xlsx/docx/pdf) | ⏭️ mostly | Skip the create-deck use case; keep a **report/CSV export** path | S |
| `skill-creator` + eval (description trigger-accuracy) | 🔵 nice | Author/measure skill descriptions later | S |
| `frontend-design` skill | 🔵 | Useful as the design-token playbook for `show_widget` | S |

### Group 6 — Connectors / MCP

| Capability | Status | Plan | Effort |
|---|---|---|---|
| `search_integration_registry` (your 18-integration catalog, NOT Anthropic's MCP marketplace) | 🔴 | Internal search over `ingest/api_routes.py` `/api/integrations/catalog` + connect-status from `connection_streams` | M |
| Suggest + connect flow (opt-in gate) | 🟡 | Reuse the Connect & Sync `ConnectModal` via an `ask_user_input` card; resolve through the router's follow-up handling | M |
| Trust-class / opt-in policy | 🟡 | Own-connected integration → call directly; unconnected-but-available → suggest + consent; external MCP → strict search→suggest→consent | S |
| External MCP client (true 3rd-party tools) | 🔴 | Future — for real external tools beyond your 18 integrations | L |
| `recommend_claude_apps` | ⏭️ skip | Anthropic cross-sell, zero fit | — |

### Group 7 — Code execution

| Capability | Status | Plan | Effort |
|---|---|---|---|
| `bash_tool` (generic shell) | ⏭️ skip | Too big a security/anti-hallucination surface for a data product vs the receipt-carrying tools | — |
| Narrow `run_python(code)` over a read-only KG/DuckDB snapshot | 🔴 | For ad-hoc "compute X over these events" the deterministic paths miss — **no network, no fs-write, CPU/time cap, knob default OFF**; runs inside the KG worker | L |
| `create_file` / `present_files` | 🟡→⏭️ | Build "export this investigation as a file/CSV" as a **backend export endpoint**, not container plumbing | S |
| `str_replace` / `view`(text) / package-mgmt | ⏭️ skip | Coding-agent primitives; you're a data investigator | — |
| `view` (image ingestion) | 🔵 future | Genuinely interesting (PM drops a dashboard PNG) but needs a vision model (Qwen-VL/Llama-Vision) not in your stack yet | — |

### Group 8 — Interaction & elicitation

| Capability | Status | Plan | Effort |
|---|---|---|---|
| `ask_user_input` (1–3 tappable scoping questions) | 🔴 | "which funnel? which window? which integrations?" widget — cuts mis-scoped investigations; **use sparingly** ("only ask if not inferable from context") | S |
| `message_compose` (draft stakeholder update, 2–3 strategic variants) | 🔵 nice | "Draft an update from this investigation" button (Mistral synth authors variants), later | M |

### Group 9 — Behavioral / quality / safety

| Capability | Status | Plan | Effort |
|---|---|---|---|
| `tone_and_formatting` (prose-default, ≤1 question, no-bullets-on-decline, **research stays conversational**) | 🟡 | Fold into `CHAT_SYSTEM_PROMPT` — immediate perceived-quality win, reinforces the verbatim-stream decisions | S |
| Citations: **reword-not-quote** / no verbatim (copyright guard) | 🟡 | Add to the web/synth prompt | S |
| Content safety (visuals/images/web: no extremist sources, IP/likeness/artwork, misinformation) | 🟡 | Prompt rules now; Llama-Guard moderation pass when surfaces broaden | S |
| Minor-safety / harmful-intent refusal | 🟡 | Standard safety block in the prompt | S |

### Group 10 — Consumer tools (deliberate skips — listed so nothing is silently missed)

`image_search`, `weather_fetch`, `places_search`, `places_map_display_v0`, `fetch_sports_data`,
`recipe_display_v0` → **all skipped**: off-domain for a B2B PM / SaaS-analytics investigator over the
company's own operational data. (The kernel of `places`/`weather` — a structured display widget — is
covered generically by `show_widget`.)

---

## 3. The full Claude-Fable-5 tool inventory → Atmosphor verdict

| Tool | Verdict | Atmosphor take |
|---|---|---|
| **web_search** | 🟢 MUST | Already built (`webtool/` + SearXNG). Keep/harden. |
| **web_fetch** | 🟢 MUST | Already built (`read_page`, Jina+httpx, SSRF guard). Mine for hardening (allowlist, PDF). |
| **bash_tool** | 🟠 HIGH* | Don't expose a generic shell — add a narrow sandboxed `run_python` over the KG instead. |
| **visualize:show_widget** | 🟠 HIGH | Best new capability. Model authors SVG/HTML into a sandboxed iframe; `sendPrompt` = "click a bar → drill in." |
| **conversation_search** | 🟠 HIGH | Substrate exists (`chat_messages` + EmbeddingGemma + `episodic.py`). |
| **memory_user_edits** | 🟠 HIGH | User-controlled complement to your auto-memory (pin durable PM directives). |
| **ask_user_input** | 🟠 HIGH | Tappable scoping for ambiguous queries; use sparingly. |
| **view** | 🔵 nice | Text/dir = skip; **image** half needs a vision model (future). |
| **create_file / present_files** | 🔵 nice | "Export the investigation" → backend export endpoint, not container. |
| **visualize:read_me** | 🔵 nice | Companion to show_widget — theme tokens as a system-prompt slice. |
| **recent_chats** | 🔵 nice | Covered by the thread list; marginal as an LLM tool. |
| **tool_search** | 🔵 nice | "When the belt grows past ~30 tools" pattern; `FieldIndex` does the data half. |
| **message_compose** | 🔵 nice | "Draft an update from this investigation," later. |
| **str_replace** | ⏭️ skip | Coding-agent primitive. |
| **search_mcp_registry / suggest_connectors** | ⏭️ skip (tool) | Anthropic-marketplace-bound; the *UX idea* maps onto your Connect & Sync. |
| **recommend_claude_apps** | ⏭️ skip | Anthropic cross-sell. |
| **image_search / weather / places (×2) / sports / recipe** | ⏭️ skip | Consumer/off-domain. |

\* "high relevance" but the recommendation is the narrow `run_python`, NOT a generic shell.

---

## 4. The agentic loop — detailed design

1. **Generalize the loop.** Lift `webtool/agent.py::_run_single` (184-291) into `agentloop/loop.py`,
   body unchanged (stream-turn → if tool_calls: execute each via a generator that yields timeline
   steps and returns a result string → record provider-specific assistant+tool messages → continue ≤
   `MAX_TURNS` → forced tool-free synthesis with retry + leaked-JSON salvage). **Only edit:**
   `_exec_tool`'s hardcoded if-ladder (154-181) → `TOOLS[name]["handler"](args)`.
2. **The registry drives transport.** `agentloop/registry.py`:
   `TOOLS = {name: {description, parameters(JSON-schema), handler}}` where `handler` is the proven
   `_exec_tool` contract (a generator yielding `{type:'step', step:{kind,title,detail}}` then a
   result string). Make `webtool/providers.py::_param_schema` (28-51) **read from the registry** →
   `nvidia_tools`/`gemini_tools` (61-71) auto-emit every tool to BOTH OSS and Gemini transports with
   zero per-tool wire code.
3. **Runtime split — the load-bearing infra.** The chat server runs in `.venv` (no torch); the KG
   tools need the embedder (system python3). Today this is bridged per-turn by spawning
   `brain.read.chat_lookup` (server.py:854, 90s timeout, brittle `###CHATLK###` protocol). **Replace
   with ONE long-lived system-python3 KG worker** that loads the KG + embedder once and serves tool
   calls over a local socket / tiny FastAPI on 127.0.0.1. KG tool handlers RPC the worker and relay
   its streamed steps → sub-second per call, no cold-start, no timeout. Web/memory/artifact/widget
   tools run in-process.
4. **Route into the loop.** `_route_chat_turn` keeps a cheap first decision: trivially-conversational
   turns (summaries, reactions, "explain that") answer via the plain streamer (the current chat lane,
   no loop overhead). Everything that might need data/web/investigation enters the **`agent` lane** →
   `chat_complete.gen()` calls `agentloop.run(spec, msgs, ...)` exactly where it calls
   `webtool.stream_web_chat` today (server.py:1440), forwarding SSE events into the existing relay and
   accumulating `acc` for `memory.remember_turn`. The loop's system prompt (registry-derived tool
   list + skill directory + grounding rule) replaces the per-lane branching.
5. **Grounding + cancellation + persistence for free.** Wrap the final synthesis in the existing
   `_grounding_errors`/NLI gate. Register `thread_id` in `webtool/cancel.py` so STOP aborts the loop.
   Persist the full tool-call trace via a generalized `agent_run` artifact column (`save_message`,
   server.py:226) so any multi-step turn reloads with its timeline. The SSE step vocabulary
   (`start`/`route_thought`/`step{kind}`/`reasoning`/`content`/`done`) and the frontend
   `STEP_ICONS`/`ToolDisclosure` rendering already support an arbitrary multi-tool timeline.

> **COST PRINCIPLE preserved:** cheap models (Mistral/gpt-oss) drive the loop and the
> receipt-carrying tools do the deterministic measuring; the premium synth model only writes the
> final cited answer — the worker/decision/user tiering `webtool` already proves.

---

## 5. Adopting the system prompt (structure to mirror, not text to paste)

- **Take wholesale (adapt names only):** tool-use discipline ("you have tools; decide iteratively;
  never fabricate a number you can compute; cite tool-returned values verbatim"); skills read-first;
  "you don't know a field's exact name — call `field_index`/`distinct_field_values` first, don't
  guess" (= your NUMBER PROTOCOL); web URL-provenance ("only fetch URLs returned by search");
  `ask_user_input`'s "only ask if not inferable" decisiveness; the memory application discipline.
- **Adapt for Atmosphor/OSS:** MCP registry / `recommend_claude_apps` / `suggest_connectors` → your
  internal `search_integration_registry` + the connect/sync lifecycle; bash/file-loop → the narrow
  `run_python` + artifact tools; consumer tools → dropped.
- **Keep it SHORT** (OSS models degrade on very long system prompts): push tool **schemas** into the
  function-calling layer (not prose), lazy-load skill **bodies**, and restructure `CHAT_SYSTEM_PROMPT`
  into **composable cache-stable blocks** (reuse the `recall_context` assembly pattern,
  `memory/__init__.py:71`): `[identity + tool-use discipline]` + `[available-tools summary,
  auto-generated from the registry]` + `[skill directory: names + triggers only]` + `[design-token
  slice for show_widget]` + `[memory block from recall_context]`. The token meter
  (`chat_meta._chat_prompt_extras`) auto-discovers every block → it shows in `/api/chat/prompts` and
  the meter for free.

---

## 6. The phased roadmap

### Phase 0 — Tool-use foundation (days, no new infra) — *the quick wins* — ✅ SHIPPED 2026-06-15
**Built as a self-contained, ADDITIVE `agentloop/` package + one optional `save_message` param — ZERO
changes to any live `webtool`/`server` runtime path (chat + web behave byte-identically; the loop is
not wired into chat until Phase 1).** Delivered:
- `agentloop/registry.py` — the tool registry (`register`/`has`/`names`/`handler` + `nvidia_tools`/
  `gemini_tools` wire-schema builders). The handler contract is the EXACT `_exec_tool` generator shape,
  so any tool renders on the existing frontend timeline with no per-tool work.
- `agentloop/loop.py` — `run(spec, msgs, tool_names, trace)`, the generic ReAct loop lifted verbatim in
  structure from `webtool/agent.py::_run_single` (provider-agnostic NVIDIA/Mistral/Gemini, suspect-JSON
  buffering, registry-aware leaked-call salvage, forced-synthesis fallback) with the only change being
  the web-only if-ladder → a registry lookup.
- `agentloop/tools_web.py` — `web_search`/`read_page` re-registered with schemas + step events copied
  verbatim from webtool (the proven web path, now registry-driven).
- `agentloop/tools_chat.py` — `conversation_search`/`recent_chats` over the live `atmos` chat tables
  (`memory.store.arcade`) + best-effort `memory.episodic` semantic recall (degrades to empty when the
  embedder is cold).
- `agentloop/prompts.py` — composable system-prompt blocks (identity/tool_use/grounding/
  data_discipline/style/web) + `assemble(lane=…)`. **Built, NOT wired** — `server.py` keeps its own
  `CHAT_SYSTEM_PROMPT` byte-for-byte; the rewrite lands in Phase 1 behind a flag.
- `save_message(…, agent_run=None)` — the generic multi-tool trace column (same schemaless pattern as
  `investigation`, stored + backed-up + restored only when passed; all 4 existing callers unaffected).
- **Verified (framework python3.12):** server.py compiles; 4 tools register; loop smoke-tests pass
  (tool→result→multi-turn synth, reasoning passthrough, leaked-JSON salvage, empty-synth fallback,
  Gemini branch); live chat-memory tools return real data; `git`: only `server.py` modified (+11/−2,
  all additive), `webtool/` byte-identical; running server healthy (HTTP 200) after hot-reload.

Original spec (for reference):
Give the existing chat a real tool-use spine using ONLY in-process, already-built pieces.
- Rewrite `CHAT_SYSTEM_PROMPT` (server.py:559) into composable blocks with tool-use discipline +
  grounding rule + "don't guess field names."
- Generalize `webtool/providers.py::_param_schema`/`tool_names` to READ from a new
  `agentloop/registry.py` (web_search/read_page registered first) → `nvidia_tools`/`gemini_tools`
  auto-emit.
- Lift `webtool/agent.py::_run_single` into `agentloop/loop.py` with `_exec_tool` → registry lookup
  (body unchanged).
- Add `conversation_search`/`recent_chats` over the existing ArcadeDB chat tables + `memory/embed.py`.
- Generalize the `chat_messages` `investigation` JSON column → a generic `agent_run` trace so
  multi-step turns reload with their timeline.

### Phase 1 — Unify the agentic lane + persistent KG worker — *the center* — ✅ SHIPPED 2026-06-15
**Flag-gated (`CHAT_AGENT_LANE`, default OFF → chat byte-identical until flipped). Verified E2E +
10-finding adversarial review (all fixed; 0 flag-off breakers).** Delivered:
- `brain/read/kg_worker.py` — a long-lived system-python3 FastAPI worker (127.0.0.1) that loads the KG
  + EmbeddingGemma ONCE and serves 8 receipt-carrying KG tools as sub-second RPCs (replaces the
  per-turn `chat_lookup` subprocess). SYNC endpoints (threadpool + lock, event-loop never blocks),
  `/health` fingerprint (sig+embed_ready), SIGTERM pidfile cleanup.
- `agentloop/tools_kg.py` — `kg_count/kg_breakdown/kg_sample/kg_classify/field_index/
  distinct_field_values/kg_search_records/kg_multi_search`, each RPCs the worker, relays steps, returns
  the grounded receipt, and degrades to an honest `[TOOL ERROR]` (never a fabricated number).
- `agentloop/loop.py` — `run(...)` gained `cancel_fn` so STOP halts the loop promptly.
- `server.py` — flags (`CHAT_AGENT_LANE`/`AGENT_DEEP_INVESTIGATE`/`AGENT_KG_WORKER_*`); worker manager
  (`_kg_worker_url`/`_kill_kg_worker`, lazy spawn, reload-reuse, health-guarded kill, lock-free boot
  poll); `_build_agent_msgs`/`_agent_tool_names`/`_ensure_agent_bound`; `agent` added to `_ROUTE_INTENTS`
  + the router prompt + the route-cache key ONLY when the flag is on (so flag-off is byte-identical);
  the `gen()` `route_agent` terminal branch (SSE relay + STOP + grounding + `remember_turn` + worker
  pre-warm); `brain_run` kills a stale worker on KG rebuild.
- **Measured:** flag-OFF router matrix unchanged (4 intents, all lanes route as before); flag-ON
  "compare sentry errors to jira bugs" → `agent` (single count stays `lookup`); E2E `field_index→
  kg_count→kg_breakdown` → grounded comparison table; worker counts byte-match `evidence_tools` ground
  truth; `/health` 0.03s during a tool call; STOP halts the loop.
- **`deep_investigate` BUILT (2026-06-16, `AGENT_DEEP_INVESTIGATE` default ON with the lane):** a
  server-side agentloop tool that spawns the SAME `investigate_all` as `/api/investigate` (same pinned
  models), relays its RJR stages as timeline steps, persists the case file, and returns the grounded
  cited answer — the agent chains a full root-cause investigation WITH data/web tools in one turn. E2E:
  agent → `deep_investigate`+`kg_count` → cited v2.2.1V/PromoValidationError root cause + evidence table.
  Breaks on `answer_ready` (skips viz); `AGENT_DEEP_INVESTIGATE_MAX_SEC`=600 (the resident worker +
  investigation contend → ~330-400s). A pure causal "why" still uses the existing `/api/investigate`
  escalation (router sends only COMPOSITE turns to `agent`). `/api/investigate` untouched, no regression.

Original spec (for reference):
Make the chat model chain web→data→investigate in ONE turn over a fast KG worker.
- Stand up the long-lived system-python3 KG worker (loads KG+embedder once, tiny local FastAPI) to
  replace the per-turn `brain.read.chat_lookup` subprocess.
- Register `kg_count`/`kg_breakdown`/`kg_sample`/`kg_classify`/`kg_search_records`/`kg_multi_search`/
  `field_index`/`distinct_field_values` as registry tools that RPC the worker and relay streamed steps.
- Register `deep_investigate(query)` wrapping `investigate_all.run` with an injected Emitter; persist
  via `memory.store_case_file`.
- Add the `agent` lane to `_route_chat_turn`; invoke `agentloop.run` at the `webtool.stream_web_chat`
  seam; keep trivially-conversational turns on the plain streamer.
- Enforce the existing grounding/NLI gate + `webtool.cancel` STOP on the unified loop.

### Phase 2 — Artifacts, visualization, elicitation — *the visual PM payoff*
- Generalize `memory/casefile.py` with an `artifact_type` column + `write_artifact`/`read_artifact`
  tools (the SEAM already exists).
- Add `show_widget(svg_or_html)` tool + a sandboxed iframe + `sendPrompt` bridge in
  `frontend/components/chat/ChatView.js`; ship the Claude-theme design-token slice in the system prompt.
- Add `ask_user_input(questions)` tool + tappable option-button widget (gated by "only ask if not
  inferable").
- Add a `draft_update(handle)` message-compose tool (Mistral synth authors a stakeholder update).

### Phase 3 — Skills, memory tools, integration registry
- Create `skills/` dir (investigation runbook, per-integration ingest quirks, dedup traps, lookup
  recipes) + a loader injecting the directory + a `read_skill` tool; route task→skill with `_route_vote`.
- Expose `memory_search`/`memory_write` (wrap `facts._reconcile`/`_apply`) + a user-controlled
  `memory_user_edits` CRUD (new `store.py` table + small settings UI).
- Add `search_integration_registry` over `/api/integrations/catalog` returning ranked integrations +
  connect-status; gate connect/sync behind an `ask_user_input` card (the §0t lifecycle is the action
  layer).
- Add `tool_search` progressive disclosure ONLY if the belt grows past ~30 tools (MCP), else keep
  `field_index` as the on-demand schema loader.

### Phase 4 — Optional escape hatch + native tool-calling
- Add a narrow, sandboxed `run_python(code)` tool over a read-only KG/DuckDB snapshot inside the KG
  worker (no network, no fs-write, time/CPU cap, knob default OFF).
- Add `tools=`/`tool_choice` to `brain/read/llm.py::_body` (gpt-oss branch) and migrate
  `lookup_agent`/`agent` loops from JSON-mode parsing to native `message.tool_calls`.

### Phase 5 — Future seams
- Vision model (Qwen-VL / Llama-Vision) → image `view` (PM drops a dashboard screenshot).
- External MCP client for true third-party tools.
- Document-export skills (report/CSV/PDF).
- Visual-decision-flow refinement (the Step-0 "does it even need a visual" gate).

---

## 7. Quick wins · biggest lifts · risks

**Quick wins:** system-prompt rewrite · registry-ify `_param_schema` · lift `_run_single` ·
`conversation_search` over existing tables · generic `agent_run` trace · register web tools to fire
mid-loop.

**Biggest lifts:** the persistent KG worker · the registry+loop unification (3 dispatchers → 1
shared contract) · `show_widget` + iframe sandbox · the `run_python` sandbox.

**Risks (with mitigations):**
- **Anti-hallucination regression** — a free multi-tool loop can wander/fabricate vs deterministic
  receipt paths → keep the grounding/NLI gate + closed-set citations ON; require every claim to cite
  a tool-returned ref.
- **gpt-oss non-determinism** (not byte-reproducible even at temp 0, per §0l/§0r) — a multi-tool loop
  compounds it → decision cache + K-sample vote on tool selection + deterministic fast paths for clear
  single-tool requests.
- **Latency** — multi-tool loops run several model turns; high reasoning adds 3-10s/turn → `MAX_TURNS`
  caps + COST-PRINCIPLE tiering (cheap model drives, premium only synthesizes) + the fast KG worker.
- **Runtime-split fragility** — the KG worker is a new long-lived dependency → health checks + graceful
  fallback to the subprocess bridge + the loop's pre-content fall-through-to-plain-stream pattern.
- **Long-prompt degradation** — schemas in the function layer (not prose) + lazy skill bodies +
  composable cache-stable blocks.
- **Code-exec surfaces** (`show_widget` XSS, `run_python` escape) → strict iframe sandbox + CSP +
  no-network/no-fs RestrictedPython with rlimits; knobs default OFF until reviewed.
- **Frontend HMR-during-SSE reload race** (§0d) → finalize frontend before live runs; test in fresh
  processes.

---

## 8. Bottom line

**Phase 0 + Phase 1** converts the chat from a 4-lane switch into a genuine multi-tool agent over the
assets you already built — one new infra piece (the KG worker). **Phases 2–3** make it *feel* like
Claude (artifacts, model-authored charts, skills, memory tools). **Phase 4+** is the long tail.

The single sharpest call from the study: **do NOT build a generic `bash` shell** — it's a large
anti-hallucination/security surface for a data product. Your receipt-carrying `evidence_tools` ARE the
right "Claude Code" substrate; cover the long tail with a narrow, gated `run_python` over the KG.
