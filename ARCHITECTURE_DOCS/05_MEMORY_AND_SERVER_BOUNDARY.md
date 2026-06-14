# Memory System & Server Boundary — How Output Reaches the User

The memory system and server boundary together form the layer that remembers what has been learned and delivers every subsystem's output to the user's browser in real time. The memory package (`memory/`) implements nine tiers of persistent AI chat memory — durable facts about the user, session compaction, a synthesized profile, versioned investigation case files, deterministic span grounding, a reference index, a commitment ledger, a freshness bridge, and P2-safe cross-session episodic recall — all stored in ArcadeDB (the `atmos` chat database, never the `atmos_kg` knowledge graph). These tiers are assembled once per turn into a structured context block that is prepended to the language model's system prompt, grounding every reply in what was actually measured rather than what a model might fabricate.

The server boundary (`server.py`) is the HTTP and SSE layer that coordinates five major API clusters: the chat responder (`POST /api/chat/complete`), the investigation orchestrator (`POST /api/investigate`), the graph explorer (`GET /api/graph*`), the brain pipeline controller (`POST /api/brain/run` / `GET /api/brain/status`), and the pipeline trace walkthrough (`GET /api/brain/trace`). All of these stream their results over Server-Sent Events so the frontend receives live updates — reasoning tokens, stage cards, jury progress ticks, step markers — rather than waiting for a single large response. The server enforces a strict read/write boundary: the chat and investigation routes read `atmos_kg` but never write to it; all persistence stays in `atmos`.

The headline capability is that a user asking "of those successful events, how many were from Stripe?" immediately gets the exact number from the cached investigation scope rather than a re-computed, potentially inconsistent figure. This is enforced by the memory system injecting the prior investigation's measured counts (`[MEASURED NUMBERS]` block) and evidence frame (`[EVIDENCE FRAME]` block) into every follow-up's system prompt, combined with the server's thread-aware intent router that recognizes referent phrases and routes them to the chat path (which reads cached numbers) rather than triggering a fresh corpus scan.

The tech stack is entirely open-source and zero per-call-cost: ArcadeDB (self-hosted graph/document store, `atmos` for chat state, `atmos_kg` for the knowledge graph), EmbeddingGemma-308M (768-d, MPS on M4, shared with the write path for a unified vector space), gpt-oss-120b via NVIDIA free endpoint (fact extraction, reconciliation, session compaction, profile synthesis), and a mix of ministral-3b-2512 (jury) and moonshotai/kimi-k2.6 or mistral-medium-2505 (synthesis) for investigation stages. No Redis, no external vector database, no Anthropic or OpenAI API calls.

---

## Data flow at a glance

```
1.  User sends a chat message
        in: HTTP POST /api/chat/complete  {messages, model, thread_id, deep}
        out: intent ∈ {investigation, lookup, chat}

2.  Intent router (gpt-oss @ temp=0, last 7 turns)
        in: last user message + conversation history slice
        out: {intent, query, scope, reason}

3a. [investigation path] Escalate → POST /api/investigate
        in: query, context, thread_id, force_route
        out: SSE stream of stage cards + final result JSON

3b. [lookup path — prior scope] In-process cache filter
        in: scoped event cache (~/.cache/atmos_kg/inv_events_<tid>.json)
        out: {answer_text, steps} or cache miss

3c. [lookup path — fresh] Subprocess chat_lookup
        in: subprocess python3 -m brain.read.chat_lookup
        out: NDJSON steps + ###CHATLK### final answer

3d. [chat path] Memory context fold + model stream
        in: prior investigation context + memory facts block
        out: streamed reasoning + content tokens

4.  Memory recall (before model call)
        in: thread_id, last user message
        out: [USER PROFILE] + [WHAT YOU REMEMBER] + [EARLIER IN CONVERSATION]
              + [ACTIVE INVESTIGATION] + [CASE-FILE EVIDENCE] blocks

5.  Model streaming
        in: system prompt (with memory blocks) + conversation messages
        out: SSE {type:reasoning|content, delta} tokens

6.  Persistence (after streaming completes)
        in: finished answer text + investigation result
        out: chat_messages row + memory_facts updates + casefile_artifacts row

7.  Case-file store (investigation path)
        in: full result dict from brain/read/investigate_all
        out: handle (UUID5), casefile_artifacts version, casefile_refs index

8.  Follow-up grounding (next turn, if active case file)
        in: thread_id, new user query
        out: top-k verbatim spans from casefile_refs + confidence ceiling

9.  Freshness check (lazy, before each follow-up)
        in: cited node_ids from casefile_artifacts
        out: "fresh" | "stale" | "unknown" (re-resolved against atmos_kg.kg_nodes)

10. SSE stream → browser
        in: all events from steps 3–5
        out: live stage cards, lookup timelines, reasoning dropdowns, streamed answer
```

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                              USER BROWSER                                    │
│   chat message ──────────────────────────────────────────────────────────►  │
│   ◄──── SSE: start · route · step · search · reasoning · content · done ──── │
└────────────────────────────────┬─────────────────────────────────────────────┘
                                 │ POST /api/chat/complete
                                 ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                          server.py  (Flask, .venv)                           │
│                                                                              │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │ _route_chat_turn()  gpt-oss @ temp=0, last 7 turns                      │ │
│  │   intent=investigation → SSE route event → /api/investigate             │ │
│  │   intent=lookup      → cache filter or fresh subprocess                 │ │
│  │   intent=chat        → memory recall → model stream                     │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│  memory.recall_context(thread_id, query)                                     │
│    └─► [USER PROFILE] + [FACTS] + [COMPACTION] + [ACTIVE INVESTIGATION]      │
│         + [CASE-FILE EVIDENCE spans]                                         │
│                                                                              │
│  _stream_nvidia() / _stream_gemini()  ──────────────► SSE content tokens     │
│                                                                              │
│  memory.remember_turn()  [daemon thread, after response]                     │
└──────────────┬──────────────────────────────────────────────────────────────┘
               │ subprocess (system python3)
               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│              brain/read/investigate_all  (atmos_kg, PURE READ)               │
│  R0 router → R1 decompose → R2/R3 scope → R4 PPR → R5 Node-Jury             │
│  → R6 consensus → R7 PCST → R8 hypothesize → R9 debate → R10 synthesis      │
│  → R11 NLI gate  ──────────► SSE stage cards + final result JSON            │
└──────────────────────────────────────────────────────────────────────────────┘
               │ result dict
               ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│              memory/  (ArcadeDB atmos, .venv)                                │
│  casefile.store_case_file()  →  casefile_artifacts + casefile_refs           │
│  freshness.check_freshness() →  re-resolves node_ids vs atmos_kg.kg_nodes    │
│  grounding.ground_followup() →  top-k spans + confidence ceiling             │
│  episodic.record()           →  P2-safe question+intent fingerprint          │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## Stages in detail

### Stage 1 — Intent Router (`_route_chat_turn`)

**Input:** Last user message string + up to 7 prior conversation turns from the in-flight `messages` list. Optional `thread_id` for scope detection.

**Processing:** Sends a low-latency LLM call to `openai/gpt-oss-120b` at `temp=0`, `reasoning_effort="low"`, `max_tokens=CHAT_ROUTER_MAX_TOKENS` (default 260). The prompt asks for a JSON object `{intent, query, scope, reason}`. Intent values are `investigation` (deep multi-step RJR), `lookup` (data fetch against the KG), or `chat` (conversational reply). Scope values are `fresh` (new KG traversal) or `prior_result` (answer from the thread's cached investigation scope). The `query` field is the router's optional restatement of the user's question; for `scope=fresh` the server discards this rewrite and uses the user's original words to avoid silent filter loss. Fallback regex routes handle model unavailability: `_INV_HINT_RX` catches root-cause keywords, `_REFERENT_RX` + `_PRIOR_RESULT_RX` catch referent phrases like "of those", "from above", "from the report", "dont run lookup". Exact greetings and acks (`hi`, `thanks`, `ok`) bypass the LLM call entirely via a trivial-chat shortcut.

**Output:** `{intent, query, scope, reason}` dict.

**Connects to:** Investigation escalation (3a), lookup paths (3b/3c), or chat memory fold (3d).

---

### Stage 2 — Investigation Endpoint (`POST /api/investigate`)

**Input:**
- `query` (string) — the user's causal question
- `context` (string, optional) — conversation history snippet
- `thread_id` (string, optional) — chat thread; created if absent
- `force_route` (string, optional) — one of `investigation|lookup|chat`, overrides the R0 router inside the subprocess

Prior investigation frame and measured numbers are read from `chat_messages.investigation` JSON field (most recent 5 messages with that field), then packed into a temp context file (max `READ_CONTEXT_MAX_CHARS` = 32000 chars user context + 5KB frame + 6KB measured numbers JSON).

**Processing:**

*Thread setup:* If no `thread_id`, create a UUID + auto-title via Mistral-Small (temp=0, max 24 tokens, with regex fallback). Save the user message to `chat_messages` with `seq = int(time.time() * 1_000_000)` microsecond tiebreaker.

*Context assembly:* Query the thread's most recent investigation to extract `evidence_frame` (integrations, time window, filter recipes) and `events` (exact counts: `total_events`, `failure_events`, `success_events`, `by_integration_outcome`, `success_by_name`, `version_breakdown`, `top_errors`). Write both as `[EVIDENCE FRAME]` and `[MEASURED NUMBERS]` blocks to a temp file passed via `--context-file`.

*Process spawn:* `subprocess.Popen(["BRAIN_PYTHON", "-u", "-m", "brain.read.investigate_all", query, "--context-file", ctx_path], start_new_session=True, stdout=PIPE, stderr=PIPE, env=_inv_env)`. The `_inv_env` dict pins: `BRAIN_DB=atmos_kg`, `READ_THREAD_ID=<thread_id>`, `READ_FORCE_ROUTE=<force_route>`, `READ_GPTOSS_MODEL=openai/gpt-oss-120b`, `READ_JURY_MODEL=ministral-3b-2512`, `READ_FINAL_MODEL=moonshotai/kimi-k2.6`, `READ_SERVER_SPAWN=1`, `PYTHONUNBUFFERED=1`. Model pinning shields against stale shell-exported `READ_*_MODEL` vars from prior sessions.

*Stream relay:* A pump daemon thread reads `proc.stdout.readline()` (never `for line in` — that buffers ~8KB causing lurch) and enqueues to `_q`. The main generator polls with `_ka` keepalive timeout (default `READ_SSE_KEEPALIVE_SEC` = 10s), emitting SSE keepalive comments during quiet stages (synthesis produces no events for 1–2 min). Jury progress ticks are throttled to ~3/sec (0.33s intervals) to prevent browser SSE reader stalls. `type=="stage"` events are upserted into a `stages` list. `type=="final"` is the authoritative result; `type=="answer_ready"` is a fallback.

*Disconnect safety:* If the client disconnects mid-run and no final result has arrived, a `_drain_and_persist` daemon thread keeps reading stdout until `final` or timeout (`READ_DETACH_DRAIN_MAX_SEC` = 900s), then persists the answer. This prevents losing 95%-complete investigations due to SSE proxy timeouts, tab closes, or HMR remounts.

*Persistence:* In the `finally` block, `_persist_turn()` saves the assistant message to `chat_messages` with `investigation` JSON (kind, thinkingSeconds, stages list, full result dict). Then calls `memory.store_case_file(thread_id, result)` to persist the case file for follow-up grounding.

**Output:** SSE events: `{type:"started"}` → `{type:"thread", thread_id, title}` → `{type:"stage", stage, title, cot, summary, detail}` (×N) → `{type:"progress", done, total}` (jury, throttled) → `{type:"final", result}` → `{type:"saved", thread_id, thinkingSeconds}`. DB writes: `chat_conversations` (thread row), `chat_messages` (user + assistant with full `investigation` JSON), `casefile_artifacts` (via `memory.store_case_file`).

**Connects to:** The subprocess `brain.read.investigate_all` (RJR R0–R11); the memory case-file store (Stage 7); the frontend investigation renderer.

---

### Stage 3 — Chat Endpoint (`POST /api/chat/complete`)

**Input:**
- `messages: list` — conversation history (role/content pairs)
- `model: str` — one of `gpt-oss-120b`, `kimi-k2.6`, `glm-5.1`, `gemini-3.1-flash-lite` (default `gpt-oss-120b`)
- `thread_id: str | None` — enables memory + follow-up context
- `deep: bool` — opt-in parallel deep-research web mode

**Processing:**

After the intent router (Stage 1) returns:

*Lookup — prior scope (cache filter):* If `intent=lookup`, `scope=prior_result`, not `force_fresh` — call `memory.data_lookup(thread_id, effective_q)`. Reads cached scoped-event JSON (`~/.cache/atmos_kg/inv_events_<tid>.json` or `lookup_events_<tid>.json`), filters by integration/stream/keywords in-process (~50ms, no subprocess). Returns `{answer_text, steps}` or `None` on cache miss.

*Lookup — fresh (subprocess):* `_chat_fresh_lookup_stream()` spawns `python3 -m brain.read.chat_lookup` with `BRAIN_DB=atmos_kg`, `PYTHONUNBUFFERED=1`, `READ_THREAD_ID`, timeout `CHAT_LOOKUP_TIMEOUT` (default 90s). Relays NDJSON lines: `{type:"step"}` lines emit SSE step markers (lookup timeline progress); `###CHATLK###`-prefixed lines carry the final answer JSON with `verbatim` flag. If `verbatim=true`, the agent's already-reasoned answer is streamed as-is without model recompression (bypasses the NVIDIA/Gemini call entirely).

*Chat — memory context fold:* If no data answer and not escalated: call `_thread_investigation_context(thread_id, max_chars=32000)` to fetch the full prior investigation (answer + stage CoT + measured numbers), then call `memory.recall_context(thread_id, last_user_message)` for durable facts. Both are prepended to the system prompt. The `[GROUNDED DATA]` block, when present, carries an explicit instruction: "NEVER invent others" and "use these EXACT numbers." The system prompt forbids fallback to generic advice when grounded data is present.

*Web search (additive, optional):* If `webtool.web_enabled()` (requires `READ_WEB_SEARXNG_URL` env var) and no grounded data and not an investigation — call `webtool.stream_web_chat(spec, msgs, last_user, thread_id)`. The model receives `web_search(query, max_results, time_range)` and `read_page(url)` tools and decides autonomously when to use them. Streams `{type:"search", query, sources}` → `{type:"content", delta}`. Gracefully degrades to plain streaming on failure.

*Model streaming:*
- NVIDIA (`gpt-oss-120b`, `kimi-k2.6`, `glm-5.1`): `_stream_nvidia()` — OpenAI-compatible streaming. gpt-oss uses `reasoning_effort="medium"`, max_tokens 131072; kimi direct generation max_tokens 262144; glm uses `chat_template_kwargs={"enable_thinking": True}` max_tokens 131072.
- Gemini (`gemini-3.1-flash-lite`): `_stream_gemini()` — native v1beta endpoint, `thinkingConfig={"thinkingLevel":"high","includeThoughts":True}`, max_tokens 65536. Deserializes SSE as balanced JSON objects to handle newlines in thought summaries. Parts tagged `part.thought=true` are yielded as `reasoning`.

Both return `(type, delta_text)` tuples where type is `"reasoning"` or `"content"`.

*Memory persistence (background):* After streaming completes, a daemon thread calls `memory.remember_turn(thread_id, last_user, answer_text)`.

**Output:** SSE stream to the browser (see "What the user sees"). DB writes: `chat_messages` row via `save_message()` with `seq` microsecond tiebreaker; memory facts updates via background daemon.

**Connects to:** Memory recall (Stage 4), model streaming (Stage 5), persistence (Stage 6).

---

### Stage 4 — Memory Recall (`recall_context`)

**Input:** `thread_id` (string), `query` (string — the current user message).

**Processing:** Builds a multi-block context string in stable order. Each tier is wrapped in try-except; failures are logged and skipped — a cold embedder never breaks the turn.

**[USER PROFILE]:** Read from `memory_profile` table (one row per user). Synthesized bio of 2–4 sentences (built only when facts change, via `profile.rebuild()`). If absent, tier is skipped.

**[WHAT YOU REMEMBER ABOUT THE USER]:** Read from `memory_facts` table. Embed the query via EmbeddingGemma-308M (768-d, L2-normalized; reused from `brain.embedder`). Rank all stored facts by cosine similarity with gentle recency decay: `score = cosine * max(0.5, 0.5^(age_days / FACT_HALFLIFE_DAYS))` where `FACT_HALFLIFE_DAYS` defaults to 120. Keep top `MEMORY_RECALL_K` (default 6) facts with cosine ≥ `MEMORY_RECALL_FLOOR` (default 0.38; measured on real pairs: 0.39–0.56 related, 0.22 unrelated).

**[EARLIER IN THIS CONVERSATION]:** Read turns from `chat_messages`. If the thread has more than `SESSION_TURNS` (default 20) turns in the working window and total count > `COMPACT_AFTER` (default 24), call `maybe_compact(thread_id)`: read older turns, fold them via gpt-oss-120b (temp=0.2, max 400 tokens) into a rolling summary, append to `memory_compaction` table. Serve the compaction summary (if any) as this block.

**[ACTIVE INVESTIGATION]:** Call `casefile.active_pin(thread_id)` → if an active case file exists, call `freshness.check_freshness(thread_id)` (Stage 9). If stale, serve a "[ACTIVE INVESTIGATION — STALE]" notice. If fresh, serve the compact case-file header (~300 tokens, `MEMORY_HEADER_MAX_CHARS` = 1200 chars): hypothesis (framed as query-time, never asserted fact), confidence, scope (integrations + window), measured counts, cited node-ids (first 8 + total count), grounding rule.

**[CASE-FILE EVIDENCE]:** Call `grounding.ground_followup(thread_id, query)` (Stage 8). If the return mode is `"grounded"`, inject top-k verbatim spans from `casefile_refs` with confidence ceiling and ruled-out list. If `"header_only"`, inject only the header with an explicit abstention instruction. If `"stale"` or `None`, inject a stale notice or nothing respectively.

**[P2-SAFE EPISODIC ADVISORY]:** Only when no active case file. Call `episodic.recall(query)` — cosine-rank past investigations in `episodic_investigations` with floor `MEMORY_EPISODIC_FLOOR` (default 0.55), staleness-checked, top 3 returned as `[{question, handle, fresh}]`. Displayed as advisory only; no conclusions ever included.

**Output:** Multi-block string (may be empty `''`). Injected as the opening block of the model's system prompt.

**Connects to:** Model streaming (Stage 5); grounding module (Stage 8); freshness bridge (Stage 9).

---

### Stage 5 — Model Streaming (`_stream_nvidia` / `_stream_gemini`)

**Input:** Assembled `messages` list with memory blocks prepended as system content. Model ID from the request.

**Processing:** HTTP streaming POST to the appropriate provider. Delta chunks are accumulated into `acc` list in parallel with SSE emission. Reasoning chunks (`reasoning_content` field from gpt-oss, `part.thought=true` from Gemini) are tagged `type="reasoning"`. Answer chunks are tagged `type="content"`. On stream end, emit `{type:"done"}`.

Model settings:
- `openai/gpt-oss-120b` (NVIDIA): router/contextualizer at `reasoning_effort="low"`, chat at `reasoning_effort="medium"`, `temperature=CHAT_TEMPERATURE` (default 0.6), max_tokens 131072
- `moonshotai/kimi-k2.6` (NVIDIA): direct generation, max_tokens 262144
- `THUDM/glm-z1-rumination-32b` mapped as `glm-5.1`: `enable_thinking=True`, max_tokens 131072
- `gemini-3.1-flash-lite` (Google v1beta): `thinkingLevel="high"`, `includeThoughts=True`, max_tokens 65536
- Thread title generation: `mistral-small-2506`, temp=0, max 24 tokens

**Output:** `(type, delta_text)` tuple stream → forwarded as SSE events `{type:"reasoning"|"content", delta}`.

**Connects to:** SSE relay to browser (Stage 10); accumulator for persistence (Stage 6).

---

### Stage 6 — Persistence (`save_message` + `remember_turn`)

**Input:** Completed `answer_text` (joined `acc` list), `thread_id`, prior user message, optional `investigation` dict from the RJR run.

**Processing:**

*Synchronous (before generator close):* `save_message(thread_id, role, text, investigation=None)` — INSERT into `chat_messages`: `id` (UUID), `conversation_id` (= thread_id), `role` (`user` or `assistant`), `text`, `investigation` (full JSON if RJR), `token_count`, `attachments`, `created_at`, `seq = int(time.time() * 1_000_000)`. The microsecond `seq` field fixes same-second message reversal. The `investigation` JSON carries: `kind="rjr"`, `thinkingSeconds`, `stages[]`, `result` (with `route`, `query`, `confidence`, `caveat`, `answer`, `evidence_frame`, `events` breakdown).

*Background daemon:* `memory.remember_turn(thread_id, user_text, assistant_text)`:
1. `extract()` — prompt gpt-oss-120b (temp=0.2, max `MAX_FACTS_PER_TURN` = 5 facts) with `_EXTRACT_SYS` to pull durable facts (role, preferences, stable work context; ignores transient Q&A and greetings).
2. `_reconcile()` — embed each candidate, find related existing facts by cosine ≥ `MEMORY_SAME_SUBJECT` (default 0.60), then prompt gpt-oss-120b (temp=0.2, max 900 tokens) with `_RECONCILE_SYS` to classify each as ADD / UPDATE / DELETE / NOOP.
3. `_apply()` — ADD: embed + check cosine ≥ `MEMORY_DEDUP` (default 0.92) against all existing vectors as near-duplicate safety net, then INSERT into `memory_facts`. UPDATE: re-embed + UPDATE existing row. DELETE: DELETE row. All writes include `now()` UTC timestamp.
4. If facts changed: `profile.rebuild()` — read ALL facts, prompt gpt-oss-120b to synthesize 2–4 sentence bio, cap at `PROFILE_MAX_CHARS` (default 700), UPSERT into `memory_profile`.

**Output:** `chat_messages` row (blocking); `memory_facts` / `memory_profile` / `memory_compaction` updates (background). Return value of `remember_turn` is the count of changed facts (`+A ~U -D`), logged but not returned to the user.

**Connects to:** Future turns' memory recall (Stage 4); case-file store (Stage 7) triggered separately for investigation results.

---

### Stage 7 — Case-File Store (`casefile.store_case_file`)

**Input:** `thread_id` (string), `payload` (dict from `brain/read/investigate_all`). Payload keys: `query`, `answer`, `root_cause`, `confidence`, `caveat`, `evidence_chain` (list: `claim`, `cite`, `node_id`, `timestamp`), `evidence_payload` (multiline tagged string), `timeline` (list: `id`, `label`, `time`, `source`, `ref`), `ruled_out` (list: `hypothesis`, `why`), `counter_evidence`, `events` (dict: `total_events`, `failure_events`, `success_events`, `by_integration_outcome`), `evidence_frame` (dict: `integrations`, `window`, `recipes`), `subgraph` (dict: `nodes` list of `id`, `label`, `integration`, `stream`), `missing_data`.

**Processing:**

*Handle generation:* `uuid.uuid5(uuid.NAMESPACE_URL, f"{thread_id}:{query}")[:16]` — deterministic 16-char hex. Same (thread, query) pair always yields the same handle across runs.

*Version management:* Query `casefile_artifacts` for the highest existing version of this handle; new version = max + 1 (or 1 if first).

*Trust-class stratification:* Split payload into:
- **GROUNDED** (citable substrate): `evidence_chain`, `timeline`, `events`, `ruled_out`, `counter_evidence`, `evidence_payload`, `evidence_frame`, `nodes` (from subgraph), `ref_classes`, `confidence`, `caveat`.
- **DISPLAY-ONLY** (never cited in follow-ups): `answer`, `root_cause`, `synth_reasoning`, `hypotheses`, charts.

*Header generation (`case_file_header`):* Compact ~300-token orientation string (capped at `MEMORY_HEADER_MAX_CHARS` = 1200 chars): question, root_cause/answer first line framed as "query-time hypothesis, never asserted fact", confidence + caveat, integrations + window scope, measured totals/failures/successes, cited node-ids (first 8 + count), grounding rule stamp.

*Cited node-ids extraction (`casefile.cited_node_ids`):* Prefer `evidence_chain[].node_id` + `timeline[].id`; fall back to `subgraph.nodes[].id`. Deduplicated, ordered list.

*DB write:* Mark prior active case file for this `thread_id` `is_active=false`. INSERT into `casefile_artifacts`: `id` (UUID), `handle`, `thread_id`, `version`, `payload` (full JSON), `grounded` (trust-class JSON), `header`, `node_ids` (JSON list, freshness key), `confidence`, `stale=false`, `is_active=true`, `created_at` (ISO 8601 UTC).

*Downstream triggers (best-effort):*
- `refs.index_case_file(handle, version, payload)` — flatten grounded substrate into `casefile_refs`.
- If `version > 1`: `freshness.record_supersession(handle, version)` — compute diffs on confidence, root_cause (first 140 chars), and event counts vs prior version; store as `supersedes_diff` JSON on the new artifact row.
- Daemon thread: `episodic.record(thread_id, payload, handle)`.

**Output:** Handle string (16-char hex), stable across all versions of that (thread, query) pair. Side effects: `casefile_artifacts` row, `casefile_refs` rows, `casefile_ledger` primed for follow-ups, optional `episodic_investigations` row.

**Connects to:** Reference indexer (Stage 7b), freshness bridge (Stage 9), grounding module (Stage 8), episodic recall.

---

### Stage 7b — Reference Indexer (`refs.index_case_file`)

**Input:** `handle`, `version`, `payload` (the same grounded substrate).

**Processing:** DELETE prior rows for (handle, version) first (re-indexing safety). Then batch INSERT into `casefile_refs`:

- **Evidence chain claims:** iterate `evidence_chain` → extract `cite` (ref tag like `F2`), `node_id`, `claim` text (quote), `timestamp`; kind=`"claim"`.
- **Evidence payload spans:** parse multiline `evidence_payload` string via regex `\[([^\]]+)\]\s*(.+?)\s*\(([EF]\d+)\)\s*$` → extract source (brackets), span text, ref tag (`E#`/`F#`); kind=`"span"`.
- **Timeline rows:** iterate `timeline` → `ref`, `id`, `label` (quote), `time`, `source`; kind=`"timeline"`.
- **Subgraph nodes:** iterate `subgraph.nodes` → `id`, `label`, source=integration/stream joined; kind=`"node"`.

Each row: `id` (UUID), `handle`, `version`, `ref` (tag like F2), `node_id` (optional), `quote` (first 2000 chars), `ts`, `source`, `kind`.

**Output:** N rows in `casefile_refs`, one per native ref. Pure deterministic parse — no ML, no LLM.

**Connects to:** Grounding span selection (Stage 8) which reads this table.

---

### Stage 8 — Follow-up Grounding (`grounding.ground_followup`)

**Input:** `thread_id` (string), `query` (string — the user's follow-up message).

**Processing:**

*Pin the active case file:* `casefile.active_pin(thread_id)` → `{handle, version, stale}` or None. One version pinned for the entire turn (prevents mid-turn version mixing if a concurrent investigation completes).

*Freshness gate:* If `pin.stale == true`, return mode `"stale"` with a re-investigation notice.

*Span selection (`grounding.select_spans`):*
- Query `casefile_refs` for all rows matching (handle, version) with non-empty `quote`.
- If EmbeddingGemma is ready: embed each quote via `embed_many(texts)` (batch call, vectors cached in-process per handle+version), rank by cosine similarity to query vector; dedup on first 120 chars lowercased of quote text; take top `MEMORY_SPAN_BUDGET` (= `SPAN_BUDGET` default 6, tunable via `MEMORY_SPAN_BUDGET` env).
- If model cold: fallback to deterministic order (kind != claim first, then by ref tag). `embed.warm_async()` is kicked for the next turn.

*Evidence block construction:* Format as `[CASE-FILE EVIDENCE — answer the follow-up ONLY from these verbatim spans; cite each by its (ref); if they don't cover the question, say so plainly]`. Each span: `(F2)[integration/stream] verbatim quote`. Append confidence ceiling: "do NOT claim higher than '{confidence}' confidence". Append ruled-out list: "RULED OUT (do NOT present as the cause): X; Y; Z".

*Ledger recording (`grounding.ledger_record`):* INSERT into `casefile_ledger`: `id` (UUID), `handle`, `version`, `node_ids` (comma-delimited cited node-ids from selected spans), `confidence`, `created_at`. Append-only; enables consistency audits.

*Return modes:*
- `"grounded"` — evidence block + spans + confidence ceiling + ruled-out list
- `"header_only"` — no usable spans, active case file exists; rely on header + explicit abstention
- `"stale"` — stale notice, suggest re-investigation
- `None` — no active case file, normal chat

**Output:** `{mode, pin, spans, block, confidence}` dict (or `None`). Injected into system prompt by `recall_context` (Stage 4).

**Connects to:** Memory recall injection (Stage 4); ledger for audit; freshness bridge (Stage 9).

---

### Stage 9 — Freshness Bridge (`freshness.check_freshness`)

**Input:** `thread_id` (string). Internally reads `casefile_artifacts.node_ids` for the active pin.

**Processing:**

*Cited node-ids:* From `casefile_artifacts`, via `casefile.cited_node_ids(payload)`. Prefers `evidence_chain[].node_id` + `timeline[].id`; falls back to `subgraph.nodes[].id`. Deduplicated ordered list.

*KG re-resolve:* Query `kg_nodes` in read-only `atmos_kg` database (via `arcade_kg()`) — `SELECT node_id FROM kg_nodes WHERE node_id IN [...]` — to check which node-ids still exist. Catch all exceptions → return `"unknown"` (never falsely invalidate on transient KG errors).

*Staleness decision:* `missing_fraction = len(missing_nodes) / max(1, len(all_node_ids))`. If `missing_fraction > MEMORY_FRESH_MAX_MISSING` (default 0.20): call `freshness.mark_stale(handle, version)` → UPDATE `casefile_artifacts SET stale=true`. A pure prose jitter, model wording change, or small count shift with node-ids intact does NOT trigger staleness.

*Supersession note (`freshness.supersession_note`):* If `version > 1`, compute diff vs prior version on confidence, root_cause (first 140 chars), and event counts. Store as `supersedes_diff` JSON. Return human note: "This replaced an earlier version — confidence high→medium, primary hypothesis changed, measured counts changed." Empty string if no diff.

**Output:** Status `"fresh"` | `"stale"` | `"unknown"` | `None`. Side effect: may set `casefile_artifacts.stale=true`.

**Connects to:** Grounding module (Stage 8) which gates on stale status; memory recall (Stage 4) which serves a stale notice instead of the active header.

---

### Stage 9b — Episodic Digest (`episodic.record` / `episodic.recall`)

**Record side (daemon thread, non-blocking):**

**Input:** `thread_id`, `payload` (investigation result), `handle` (computed stable UUID5).

**Processing:** Extract `payload.query` (must be non-empty). Embed via EmbeddingGemma → store as JSON-serialized float32 vector. Extract `cited_node_ids` fingerprint (same logic as freshness). INSERT into `episodic_investigations`: `id` (UUID), `user_id` (`MEMORY_USER_ID` env, default `"default"`), `thread_id`, `question`, `intent` (vector JSON), `node_fingerprint` (node-ids JSON), `handle`, `created_at`.

**By schema design: zero causal/confidence columns exist** in `episodic_investigations`. Stale conclusions cannot leak.

**Recall side:**

**Input:** New user question Q (not a follow-up).

**Processing:** Embed Q → cosine-rank all past investigations in `episodic_investigations` by `intent` vector similarity. Filter to cosine ≥ `MEMORY_EPISODIC_FLOOR` (default 0.55, tunable via `MEMORY_EPISODIC_FLOOR` env). Deduplicate by handle (one per case-file). Staleness-check: call `freshness._present()` to re-verify each candidate's `node_fingerprint` against current KG — flag if >20% nodes gone. Return top 3 as `[{question, handle, fresh}]`.

**Output:** Advisory list only. Surfaced in recall_context as `[PRIOR INVESTIGATIONS] Previously investigated: '...' → case file abc123 (may be superseded)`. Never merged into active grounding; never includes cause or confidence.

**Connects to:** Memory recall (Stage 4) which injects the advisory when no active case file exists.

---

### Stage 10 — Graph Explorer (`GET /api/graph*`)

**Input:** Query parameters: `integrations` (csv), `node_types` (csv), `entity_types` (csv), `edge_types` (csv), `search` (string), `limit` (int, default 350, capped 5000). Node detail: path param `node_id`.

**Database tables read (ArcadeDB, `atmos_kg`):** `kg_nodes` (VERTEX: `node_id`, `node_type`, `entity_type`, `label`, `integration`, `stream`, `source_count`, degree computed as `both().size()`), `kg_edges` (EDGE: `outV()`/`inV()` node-ids, `edge_type`, `predicate`), `kg_node_facts` (`node_id`, `predicate`, `value`, `evidence_span`, `confidence`), `entity_resolution_map`, `signal_clean` (`normalized_text`, `route`, `embed_text`), `integration_raw` (raw payload, for node detail).

**Processing — FOCUS+CONNECT model:**

*No filter (overview):* Load up to 800 topic/umbrella nodes (ordered by degree DESC, reserve ~⅓ of limit). Load top-degree nodes across full graph to fill ~⅔ of budget. Re-attach topic members (1-hop HAS_TOPIC) within remaining ⅓ budget, round-robin per topic so every shown topic has ≥1 visible member.

*With filters (seed + neighbor-expand):* Seed phase: build WHERE clause from active filters, fetch up to 75% of budget sorted by degree DESC, mark `truncated=true` if cap hit. Expand phase: for each seed, query `SELECT outV()/inV() FROM kg_edges WHERE outV()/inV() IN [seed_ids]`; honor edge-type filter; apply `expand_ok(node)` guard (node-type filter is absolute; entity-type/integration filters imply their node types — prevents cross-tool leakage via expansion). Cap to remaining budget.

*Edge queries:* Among selected nodes only. Paginated `SKIP 0 LIMIT 10000` up to 2M rows scanned.

*Label hygiene (`_node_label`):* Strip leaked markdown (`**…**` from LLM-generated topic names); word-boundary truncate at 120 chars (rightmost space ≤ 120 as cut point, prevents mid-word chops — the "letters not complete" bug fix).

**ArcadeDB quirk:** edge endpoint access in SELECT/WHERE must use `outV()`/`inV()` functions — `out.x`/`in.x` silently return null.

*`GET /api/graph/meta`:* Returns counts of integrations, node_types, entity_types, edge_types, and totals from live DB queries.

*`GET /api/graph/node/{node_id}`:* Returns node row + outbound + inbound neighbors (capped 200) + facts (capped 100) + source payload (from `signal_clean.normalized_text` + `integration_raw` raw payload).

**Output:** JSON `{nodes[], links[], truncated}` for graph, `{integrations[], node_types[], entity_types[], edge_types[], totals}` for meta, `{node, outbound[], inbound[], facts[], source}` for node detail.

**Connects to:** Frontend Graph section (`components/GraphPage.js`, `lib/graphApi.js`).

---

### Stage 11 — Brain Pipeline Control (`POST /api/brain/run` / `GET /api/brain/status`)

**Input (`/api/brain/run`):** No body. Pre-checks: read `integration_raw` count from `atmos_kg`; read `brain_status` singleton doc for `running=true` + `_pid_alive(recorded_pid)` check (uses `os.kill(pid, 0)`).

**Processing:** UPSERT `brain_status` with `running=true` optimistically (double-click guard — a second fast click sees this and returns `already_running`). Stale marker recovery: if recorded pid is gone or marker is >120s old with no pid, clear the marker and proceed. Spawn: `Popen([BRAIN_PYTHON, "-u", "-m", "brain.run_all"], start_new_session=True, stdout=logfile, stderr=logfile, env={**os.environ, "BRAIN_DB":"atmos_kg"})`. The `BRAIN_DB` override ensures the pipeline always targets `atmos_kg`, never the live `atmos`. Return immediately (background-detached). The pipeline itself writes live progress to `brain_status` in `atmos_kg`.

**`GET /api/brain/status`:** Read `brain_status` singleton doc from `atmos_kg` and return as-is. Contains `{running, current, stages[], counts{integration_raw, signal_clean, kg_nodes, kg_edges, kg_topics}, _updated_at}`.

**Output:** JSON `{ok, status, message, raw_count}` (run) or `{running, current, stages[], counts{}, _updated_at}` (status). No SSE — the frontend polls this endpoint on an interval.

**Connects to:** Frontend "Run AI Brain" button (IntegrationsPage); the `brain.run_all` module (15 stages: reset → drift → dedup §1.1–1.4 → embed → route → §2.S/T → §2.V → §2.ER → §3 KG write → §4 topics).

---

### Stage 12 — Pipeline Trace (`GET /api/brain/trace`)

**Input:** Optional `signal_id` query parameter.

**Processing:** If no signal_id — weighted-pool random selection: query `candidate_triples` for signals with triples; query `kg_edges WHERE edge_type='HAS_TOPIC'` for topiced signals; for each route (H, T, S) build pool filtered to `(trip ∩ topical)` → `(trip)` → `all`; replicate H×5, T×3, S×2 (capped at 400 per route); `random.choice`. Then reconstruct the journey from live DB reads across: `integration_raw` (stage 1 raw), `integration_raw[duplicate_of_raw_id]` count (stage 2 dedup), `signal_clean` (stage 3 embed+embed_text, stage 4 route), `candidate_triples WHERE source_signal_id` partitioned by lane (stage 5 extract, per-lane rendering), triple statuses and nli scores (stage 6 verify), `kg_edges WHERE edge_type='MENTIONS'` (stage 7 ER), `kg_nodes` + outbound edges + `kg_node_facts` (stage 8 KG write), `kg_edges WHERE edge_type='HAS_TOPIC'` + `SUBTOPIC_OF` (stage 9 topic).

Per-lane rendering: Route S → field→entity mapping (field name = evidence, deterministic). Route T → NER entities (step 1), schema-guided relations (step 2). Route H → explicit splitter card + H-header lane (step 5a) + H-body lane (step 5b).

**Output:** JSON `{signal_id, integration, stream, route, label, stages[]}` where each stage has `{key, title, input, output, note}`.

**Connects to:** Frontend IntegrationsPage data-flow walkthrough section.

---

## What the user sees

**Chat turn (plain chat or follow-up):** The browser receives a live SSE stream that opens with a `start` event carrying the model name, then streams `reasoning` delta events (model thinking, shown in a collapsible "Thinking" dropdown rendered token by token) followed by `content` delta events (the answer, rendered as streamed markdown in the message bubble). A `done` event closes the stream. The full answer appears in the thread, with the assistant's name and the model label displayed next to it. If the router escalated to a lookup, a step timeline appears first — a compact card stack showing "Scoping", "Planning", "Executing" progress markers — before the final answer text arrives.

**Investigation turn:** The frontend shows a sequential live card timeline as the RJR algorithm progresses. Each card corresponds to an SSE `stage` event and displays the stage name, a live reasoning excerpt (chain-of-thought streamed token by token), and a one-line summary once the stage completes. During the jury (Stage R5), a progress bar or count indicator updates at ~3 ticks/second. The timeline is visually tagged with role badges (causal, background, pre_trigger, falsifier, impact) based on the case-file structure. After synthesis, the final cited case file appears: a root-cause hypothesis with a confidence level, a timeline of grounded evidence, measured event counts per integration and outcome type, a ruled-out section, and counter-evidence. All numbers are grounded — they come from the investigation's actual measured telemetry, not from the language model's generation. If a node is clicked in the timeline, the user can drill to the exact evidence span.

**Follow-up question:** When the user asks a follow-up referencing the prior investigation ("of those, how many from Stripe?"), the UI shows a brief lookup marker ("answering from investigation scope") and then the exact number, with no re-investigation. If the user asks a causal follow-up, the investigation route triggers again with the prior evidence frame and measured numbers pre-loaded as context, so the answer is consistent with the prior run. If the case file has been marked stale (cited KG nodes vanished), the chat surfaces a notice recommending re-investigation rather than serving potentially outdated evidence.

**Graph explorer:** The user sees an interactive force-directed 2D graph with nodes colored by integration or entity type, sized by degree. Clicking a node highlights its immediate neighbors and dims the rest. A filter rail on the side allows filtering by integration (18 integrations), node type, entity type, edge type, and text search, all updating the graph in real time. Clicking a node opens a detail panel on the right showing the node's inbound and outbound neighbors, its stored facts with evidence spans, and (for signal nodes) the full normalized source text plus a toggle for the raw API payload.

**Pipeline walkthrough:** The user sees a step-by-step card deck showing how one real data record journeyed through all 9 build stages. Each card shows the stage name, what went in (e.g., the raw Stripe charge JSON), what came out (e.g., "SURVIVOR — 3 duplicates collapsed into it"), and a plain-English note explaining the logic. The lane-specific extraction stages show the actual entities and triples extracted from that record, with NLI scores for fact-checked triples. A "Another example" button picks a fresh random rich signal.

---

## Key design decisions & moats

**Anti-hallucination at every boundary.** Six independent guards close every path to a confident-wrong answer: (1) no-data exit — zero grounded survivors returns honest "I have no evidence"; (2) frontier fidelity — KG traversal cannot leave the scoped topics (killed a datadog→support cross-tool drift bug); (3) integration-name awareness — a named tool anchors the investigation to that tool's data only; (4) NLI-checked root-cause sentence — confidence is capped at "medium" unless the root-cause claim is verbatim-entailed by the evidence (eliminates high↔medium confidence flip across runs); (5) off-domain/nonsense → chat refusal (no fabrication); (6) verbatim-span grounding for follow-ups — the LLM receives only exact quotes from `casefile_refs`, never paraphrased summaries, with a hard confidence ceiling and a ruled-out prohibition list injected as system-prompt constraints.

**Determinism and caching.** The prelim-hypothesis lottery (the dominant source of run-to-run survivor variance 14↔31↔38) is closed by caching `prelim_hypotheses` on a stable `(query, KG-signature)` key in `~/.cache/atmos_kg/hyp_*.json`, where KG-sig is computed from live node-edge-signal counts. The event-topic selector runs K times concurrently and UNIONs results, then caches on `(query, topic-listing sig)` in `~/.cache/atmos_kg/evtopic_*.json`. Case-file handles are deterministic: `uuid5(NAMESPACE_URL, f"{thread_id}:{query}")`. Span selection is deterministic for a fixed (handle, version, query). The jury uses temp=0 + fixed `random_seed` on every call across all three API keys.

**Provenance receipts on every write.** Every `kg_node_facts` row carries `source_signal_id` + exact `evidence_span` text + `nli_label` + `nli_score` + `check_passed`. Every `kg_edges` row carries `source_signal_id` + `evidence_span` + `confidence`. Every `casefile_refs` row carries the raw `quote` (up to 2000 chars) + `source` (integration/stream) + `ref` tag. Every `HAS_TOPIC` edge carries `method` (cluster/entity/geometry) + cosine `score`. Nothing enters the KG or a case file without a receipt.

**Trust-class stratification.** Investigation results are split at store time into GROUNDED substrate (evidence chains, timeline, events, ruled-out, evidence_frame — citable) and DISPLAY-ONLY prose (answer, root_cause, synth_reasoning — never cited). Follow-up answers are generated from the GROUNDED subset only, using verbatim spans. This prevents a paraphrased answer prose from being re-cited as if it were evidence.

**P2-safe episodic memory.** Cross-session investigation digests store only `question + intent vector + cited node fingerprint + handle` — zero causal or confidence columns exist by schema design. Stale conclusions cannot leak across sessions because the conclusion is never stored; only the question embedding and the node fingerprint are, and the fingerprint is freshness-checked before any episodic recall surfaces.

**OSS/free stack.** ArcadeDB (self-hosted), EmbeddingGemma-308M (HuggingFace, on-device MPS), gpt-oss-120b via NVIDIA free endpoint, ministral-3b-2512 (Mistral, jury), kimi-k2.6 (Moonshot via NVIDIA). No Redis, no pgvector, no Anthropic or OpenAI API calls. The COST PRINCIPLE: cheap on-device encoders (GLiNER2, DeBERTa-NLI, EmbeddingGemma) run on the bulk of signals; the LLM (gpt-oss-120b) is called only on the hard ~5% (low-confidence triples, ambiguous ER pairs, topic naming, fact extraction per turn).

**Scale numbers.** Memory facts: 768-d vectors as JSON (~100 bytes each), UUID-keyed, O(n) cosine rank (n typically <1000 cross-session facts). Graph queries: up to 5000 nodes, 2M rows scanned safety bound, paginated at 10000 edges per query. Investigation scope: ~253 incident-connected events from a KG of 2807 nodes / 4203 edges (vs an old all-events cosine sweep of 611). Evidence pipeline scale-verified at 917,623 rows: exact counts (62×256), pair count 0.8–2.7s. Session compaction triggers at 24 turns and compresses older turns into a rolling summary to keep the working-window injection bounded.

---

## Reference tables

### DB tables and collections

| Table | DB | Read/Write | Purpose |
|---|---|---|---|
| `integration_raw` | `atmos_kg` | Read | Source payloads, never mutated |
| `signal_clean` | `atmos_kg` | Read | Deduped survivors with embedding + route |
| `candidate_triples` | `atmos_kg` | Read | Staged triples through extract→verify→resolve→write |
| `kg_nodes` | `atmos_kg` | Read | Signal, entity, topic, umbrella nodes |
| `kg_edges` | `atmos_kg` | Read | All edges: MENTIONS, REL_*, HAS_TOPIC, SUBTOPIC_OF, SHARED_ENTITY, TEMPORAL_NEAR, SIMILAR_TO |
| `kg_node_facts` | `atmos_kg` | Read | Verified triples with evidence spans + NLI scores |
| `entity_resolution_map` | `atmos_kg` | Read | Mention→canonical node mapping |
| `brain_status` | `atmos_kg` | Read/Write (pipeline) | Live pipeline progress singleton |
| `chat_conversations` | `atmos` | Read/Write | Thread metadata (id, title, created_at, updated_at) |
| `chat_messages` | `atmos` | Read/Write | All chat messages with `seq` tiebreaker; `investigation` JSON for RJR turns |
| `memory_facts` | `atmos` | Read/Write | Long-term durable facts (text + 768-d embedding + timestamps) |
| `memory_profile` | `atmos` | Read/Write | Synthesized user bio (one row per user_id) |
| `memory_compaction` | `atmos` | Read/Write | Rolling session compaction summaries (append-only) |
| `casefile_artifacts` | `atmos` | Read/Write | Versioned investigation artifacts (handle/version/grounded/header/node_ids/stale/is_active) |
| `casefile_refs` | `atmos` | Read/Write | Deterministic span index (ref tag/node_id/quote/source/kind) |
| `casefile_ledger` | `atmos` | Read/Write | Per-turn commitment record (handle/version/node_ids/confidence) |
| `episodic_investigations` | `atmos` | Read/Write | P2-safe cross-session digests (question/intent/node_fingerprint/handle — no cause/confidence) |

### Models used

| Model | Stage | Settings |
|---|---|---|
| `openai/gpt-oss-120b` (NVIDIA NIM) | Intent router | temp=0, `reasoning_effort="low"`, max_tokens=`CHAT_ROUTER_MAX_TOKENS` (260) |
| `openai/gpt-oss-120b` | Data-query contextualizer | temp=0, `reasoning_effort="low"`, max_tokens=`CHAT_CTX_MAX_TOKENS` (300) |
| `openai/gpt-oss-120b` | Chat responder | temp=`CHAT_TEMPERATURE` (0.6), `reasoning_effort="medium"`, max_tokens=131072 |
| `openai/gpt-oss-120b` | Fact extraction (`_EXTRACT_SYS`) | temp=0.2, max_tokens=`MAX_FACTS_PER_TURN`×~200 |
| `openai/gpt-oss-120b` | Fact reconciliation (`_RECONCILE_SYS`) | temp=0.2, max_tokens=900 |
| `openai/gpt-oss-120b` | Session compaction | temp=0.2, max_tokens=400 |
| `openai/gpt-oss-120b` | Profile synthesis | temp=0.2, max_tokens≈`PROFILE_MAX_CHARS`/3 |
| `moonshotai/kimi-k2.6` (NVIDIA NIM) | Chat responder | temp=`CHAT_TEMPERATURE`, max_tokens=262144 |
| `THUDM/glm-z1-rumination-32b` (glm-5.1) | Chat responder | `enable_thinking=True`, max_tokens=131072 |
| `gemini-3.1-flash-lite` (Google v1beta) | Chat responder | `thinkingLevel="high"`, `includeThoughts=True`, max_tokens=65536 |
| `mistral-small-2506` | Thread title generation | temp=0, max_tokens=24 |
| `ministral-3b-2512` | Investigation jury (R5) | temp=0, fixed `random_seed`, 3 independent votes |
| `moonshotai/kimi-k2.6` | Investigation synthesis (R10) | `READ_FINAL_MODEL` default |
| `EmbeddingGemma-308M` | Memory fact recall, span grounding, episodic recall | 768-d, L2-normalized, MPS on M4, batch via `embed_many` |

### Environment-variable knobs

| Knob | Default | Purpose |
|---|---|---|
| `MEMORY_ENABLED` | `1` | Toggle the entire memory module on/off |
| `MEMORY_RECALL_K` | `6` | Max facts injected per turn |
| `MEMORY_RECALL_FLOOR` | `0.38` | Cosine threshold for fact recall |
| `MEMORY_DEDUP` | `0.92` | Near-duplicate cosine gate for new fact ADD |
| `MEMORY_SAME_SUBJECT` | `0.60` | Cosine gate for entity-resolution during reconcile |
| `MEMORY_FACT_HALFLIFE_DAYS` | `120` | Recency decay half-life for fact ranking |
| `SESSION_TURNS` | `20` | Working-window turn count before compaction |
| `COMPACT_AFTER` | `24` | Total-turn trigger for session compaction |
| `PROFILE_MAX_CHARS` | `700` | Max length of synthesized user bio |
| `MEMORY_SPAN_BUDGET` / `SPAN_BUDGET` | `6` | Max distinct verbatim spans injected per follow-up |
| `MEMORY_FRESH_MAX_MISSING` | `0.20` | Fraction of cited nodes allowed to vanish before stale |
| `MEMORY_HEADER_MAX_CHARS` | `1200` | Compact case-file header size limit (~300 tokens) |
| `MEMORY_EPISODIC_FLOOR` | `0.55` | Cosine threshold for episodic investigation recall |
| `MEMORY_USER_ID` | `"default"` | Single-user scope key for facts/profile/episodic |
| `MEMORY_EXTRACT_MODEL` | `openai/gpt-oss-120b` | LLM for extraction, reconcile, compaction, profile |
| `CHAT_TEMPERATURE` | `0.6` | Chat model temperature (fallback if not per-model) |
| `CHAT_ROUTER_MAX_TOKENS` | `260` | Max output for intent router |
| `CHAT_CTX_MAX_TOKENS` | `300` | Max output for data-query contextualizer |
| `CHAT_INV_CONTEXT_MAX` | `32000` | Max chars of prior investigation injected for follow-ups |
| `CHAT_LOOKUP_TIMEOUT` | `90` | Timeout (seconds) for fresh data-lookup subprocess |
| `READ_CONTEXT_MAX_CHARS` | `32000` | Max chars of user context passed to investigation subprocess |
| `READ_SSE_KEEPALIVE_SEC` | `10` | Interval for SSE keepalive comments during quiet stages |
| `READ_DETACH_DRAIN_MAX_SEC` | `900` | Max drain time on client disconnect (preserves 95%-done investigations) |
| `READ_GPTOSS_MODEL` | `openai/gpt-oss-120b` | Pinned model for all LLM stages in investigation subprocess |
| `READ_JURY_MODEL` | `ministral-3b-2512` | Pinned jury model |
| `READ_FINAL_MODEL` | `moonshotai/kimi-k2.6` | Pinned synthesis model |
| `READ_HYP_CACHE` | `on` | Cache prelim hypotheses on (query, KG-sig) for determinism |
| `READ_EVENT_TOPIC_CACHE` | `on` | Cache event-topic selector on (query, topic-listing sig) |
| `INVESTIGATION_BUDGET_SEC` | (unset) | Wall-clock limit for investigation (graceful HaltError) |
| `ARCADEDB_URL` | `http://localhost:2480` | ArcadeDB HTTP endpoint |
| `ARCADEDB_DATABASE` | `atmos` | Chat/thread DB name |
| `ARCADEDB_KG_DATABASE` | `atmos_kg` | Knowledge graph DB name (read-only from chat/memory) |
| `ARCADEDB_USER` | `root` | ArcadeDB auth |
| `ARCADEDB_PASSWORD` | `playwithdata` | ArcadeDB auth |
| `NVIDIA_API_KEY` | (required) | NVIDIA NIM API key for gpt-oss and other NVIDIA models |
| `GEMINI_API_KEY` | (required for Gemini) | Google AI API key |
| `BRAIN_DB` | `atmos_kg` | Target DB for pipeline subprocess (always overridden) |
| `BRAIN_PYTHON` | system python3 | Python interpreter with torch for pipeline |
| `READ_WEB_SEARXNG_URL` | (unset) | SearXNG instance URL; enables inline web search when set |
