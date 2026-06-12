# Backend · FastAPI Server (the whole API surface)

**File:** `server.py` (project root, ~1,795 lines) · **Process:** `.venv` uvicorn; spawns system python3 subprocesses for ML work · **Detail docs:** [`files/server/server_part1_setup_chat_integrations_graph.md`](files/server/server_part1_setup_chat_integrations_graph.md) · [`files/server/server_part2_trace_chat_investigate.md`](files/server/server_part2_trace_chat_investigate.md)

---

## Thesis

`server.py` is the single FastAPI application that is the API surface for the entire Atmos product — every chat message, investigation, brain pipeline run, KG graph view, data-flow walkthrough, and pipeline status poll flows through it. Its architectural moat is not scale or feature count but a set of correctness and safety invariants baked into the transport layer itself: hard two-database separation (chat DB `atmos` vs knowledge graph DB `atmos_kg`, enforced at every call site and injected into every subprocess environment); process-boundary ML isolation (the server never loads torch — all EmbeddingGemma/DeBERTa/GLiNER2 work is in a detached system-python3 subprocess, so a model crash cannot destabilize the API); disconnect-safe investigation persistence (a daemon drain thread writes a finished investigation to ArcadeDB even if the browser tab closed at minute four); and a grounded follow-up coherence mechanism (the `[MEASURED NUMBERS]` + `[EVIDENCE FRAME]` context injection that forces follow-up answers to use the investigation's own receipted numbers, not a fresh divergent query). These properties make the server the enforcement layer for the product's hallucination firewall — the KG's grounding guarantees are only useful if the HTTP surface cannot bypass them.

---

## Architecture & data flow

The server acts as a switchboard between the Next.js 15 frontend and four downstream targets: the `atmos` chat database, the `atmos_kg` knowledge-graph database, the Mistral API (two models), and the system-python3 ML subprocesses. Every API request follows one of three patterns:

```
PATTERN A — direct DB query (sync, JSON response)
  Frontend → GET /api/* → arcade_query / arcade_kg → ArcadeDB → JSON

PATTERN B — two-model SSE streaming chat
  Frontend → POST /api/chat
    ├─ Step 1: mistral-small-2506 (CoT routing, streaming) → cot_delta SSE events
    ├─ Parse route + integrations (closed-set validation)
    ├─ Step 2: mistral-medium-2505 (answer, streaming) → content SSE events
    └─ Persist to chat_messages (atmos) → done event

PATTERN C — subprocess SSE relay (investigation / brain pipeline)
  Frontend → POST /api/investigate
    ├─ Read last investigation from chat_messages (atmos) → evidence frame + measured numbers
    ├─ Write tempfile context for subprocess
    ├─ Pin model env vars (gpt-oss shield)
    ├─ Popen brain.read.investigate_all (system python3, BRAIN_DB=atmos_kg)
    │   └─ Writes NDJSON stage events to stdout
    ├─ _pump thread → Queue → SSE relay (readline, not for-loop; keepalive every 10s; progress throttle ≤3/s)
    └─ finally: _drain_and_persist daemon if client disconnected mid-run
                _persist_turn() → save_message(atmos) → saved SSE event
```

**Shared DB helpers** — `arcade_query(sql)` and `arcade_command(sql)` target `atmos`; `arcade_kg(sql)` targets `atmos_kg`. All use ArcadeDB's HTTP SQL API (`/api/v1/query/{db}` and `/api/v1/command/{db}`). ArcadeDB edge endpoint access throughout uses `outV()` / `inV()` functions, not `out.x` / `in.x` (the latter silently returns null — a gotcha documented in `CLAUDE.md` and consistently enforced across every edge query in the file).

**Endpoint inventory:**

| Endpoint | Pattern | Description |
|---|---|---|
| `POST /api/chat` | B | Two-model streaming chat with routing CoT |
| `POST /api/investigate` | C | Full RJR investigation via subprocess SSE relay |
| `GET /api/chat/threads` | A | Thread list for sidebar |
| `GET /api/chat/threads/{tid}/messages` | A | Full thread history incl. investigation payloads |
| `POST /api/chat/threads` | A | Create new thread |
| `DELETE /api/chat/threads/{tid}` | A | Delete thread + messages |
| `GET /api/chat/token-budget` | A | Real Mistral tekken token accounting |
| `GET /api/integrations` | A | Raw / signal / KG node+edge counts |
| `POST /api/brain/run` | C | Spawn full KG write-path pipeline |
| `GET /api/brain/status` | A | Poll `brain_status` singleton from `atmos_kg` |
| `GET /api/brain/trace` | A | Reconstruct one signal's 9-stage pipeline journey |
| `GET /api/graph/meta` | A | Filter options for KG explorer |
| `GET /api/graph` | A | Bounded subgraph (FOCUS + CONNECT, 4-branch logic) |
| `GET /api/graph/node/{id}` | A | Full node detail (facts, neighbors, source payload) |
| `GET /health` | A | Liveness check |

`ingest.api_routes` is registered onto the same app at startup, sharing `arcade_query` / `arcade_command` — no second DB connection pool.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/server/server_part1_setup_chat_integrations_graph.md`](files/server/server_part1_setup_chat_integrations_graph.md) | App setup, DB helpers, token accounting, routing prompts, thread CRUD, pipeline launcher, KG graph explorer (`/api/graph`, `/api/graph/meta`, `/api/graph/node/{id}`) | Hard two-DB separation + process-boundary ML isolation + double-click guard with pid-alive crash detection + integration-filter neighbor-expansion fix for the KG explorer |
| [`files/server/server_part2_trace_chat_investigate.md`](files/server/server_part2_trace_chat_investigate.md) | Data-flow walkthrough (`/api/brain/trace`), two-model streaming chat (`/api/chat`), RJR investigation SSE relay (`/api/investigate`) | Disconnect-safe drain thread + `[MEASURED NUMBERS]` follow-up coherence injection + gpt-oss model env shield + proxy-transparent SSE keepalive |

---

## Deep dive

### App setup, helpers, and safety infrastructure (Part 1, lines 1–741)

The module-level constants encode the two-database separation as a structural invariant: `ARCADE_DB = "atmos"` for chat/thread tables, `ARCADE_KG_DB = "atmos_kg"` for the knowledge graph. Three HTTP helper functions (`arcade_query`, `arcade_kg`, `arcade_command`) enforce this at every call site with separate 20 s / 30 s timeouts. `BRAIN_PYTHON` points at the system python3 interpreter that carries torch, EmbeddingGemma, and DeBERTa — the `.venv` running the server has none of those, so ML work is always in a subprocess. Token accounting uses the real Mistral tekken BPE tokenizer (lazy-loaded from `mistral_common`'s bundled `tekken_240911.json`; falls back to `chars/4`) so the context-window meter shown to PMs reflects what the model actually processes, including investigation memory compacts injected on follow-ups.

The pipeline launcher (`POST /api/brain/run`) has three safety layers that distinguish it from a naive `Popen` call. First, an optimistic UPSERT of `{running: True}` into `brain_status` before the subprocess spawns blocks double-click races before the child has had time to write its own marker. Second, `_brain_marker_stale` uses `os.kill(pid, 0)` to distinguish a genuinely running process from a crashed one — preventing a dead run from permanently locking future runs (a common naive-pipeline bug). Third, every spawn injects `BRAIN_DB=atmos_kg` into the subprocess env regardless of shell state, making it structurally impossible for the pipeline to target the live `atmos` database even if a developer has the wrong export set.

The KG graph explorer's `GET /api/graph` is a four-branch FOCUS + CONNECT algorithm operating on up to 5,000 nodes. The integration-filter branch (Branch B) seeds matching signals, then 1-hop neighbor-expands to pull in their topics and entities — the old flat filter dropped topic and umbrella nodes (which have no `integration` field) and returned blank graphs. The `expand_ok` guard prevents cross-integration contamination during expansion. All edge queries use `outV().node_id` / `inV().node_id` (the ArcadeDB function syntax) rather than `out.x` / `in.x`, which silently return null. The `_node_label` helper strips `**...**` markdown leaked from LLM-generated topic names and word-boundary-truncates at 120 chars using `rfind(" ")` — fixing the "letters not complete" visual bug.

### Data-flow walkthrough, chat routing, and investigation relay (Part 2, lines 1169–1794)

`GET /api/brain/trace` reconstructs a signal's 9-stage journey (raw ingest → dedup cascade → normalize + embed → routing gateway → lane extraction → NLI fact-check → entity resolution → KG write → topic assignment) entirely from persisted DB tables, never re-running a stage. The random-selection algorithm is route-weighted (H×5, T×3, S×2) and prefers the intersection of signals that have both candidate triples and a topic assignment — the richest demo for the "Another example" button. H-route signals get three extraction cards (Splitter + Lane S header + Lane T body) so the architectural split is visible. The topic note for unassigned signals explicitly states "not assigned (no on-topic shared entity, and below the cosine floor)" — a direct product guarantee that the walkthrough never fabricates membership.

`POST /api/chat` is a two-model SSE pipeline. `mistral-small-2506` (temp 0.2, `max_tokens` from an effort ladder: `low=600 / med=1100 / high=1800 / extra=3000 / max=4096`) runs chain-of-thought routing and streams every reasoning token as `cot_delta` events. `parse_route` takes the LAST `ROUTE:` regex match in the CoT output (guards against prompt-injection by a user embedding a `ROUTE:` line in their message text) and validates against the closed `ROUTES` set; on failure it defaults to `chit_chat`, never to a tool route. `parse_integrations` validates slugs against the 18-member `INTEGRATIONS` set — model-invented tool names never reach the pipeline. `mistral-medium-2505` (temp 0.4, 8,000 max tokens) receives the full CoT text and chosen route in its system context before answering. The response saves both CoT metadata and the full answer to `chat_messages`, and returns a real-tokenizer token budget in the `done` event.

`POST /api/investigate` is the most complex endpoint in the file. Before spawning, it reads the last 5 thread messages with investigation payloads and extracts two context blobs: `[EVIDENCE FRAME]` (the filter recipe — integrations, time window, count recipes — from the prior investigation's `evidence_frame`, up to 6,000 chars) and `[MEASURED NUMBERS]` (the exact receipted telemetry: `total_events`, `failed`, `succeeded`, `success_by_name`, `version_breakdown`, `top_errors`, `by_integration_outcome`, up to 5,000 chars). These are written to a tempfile and passed as `--context-file` to the subprocess — this is what makes "of those, how many from Stripe?" answer 53 (from the investigation's own count) instead of 49 (from a fresh cross-tool query over a broader population). The subprocess env shield surgically pins 7 `READ_*_MODEL` variables to `openai/gpt-oss-120b` and the jury to `ministral-3b-2512` regardless of shell state, closing the silent-stall bug where stale shell exports caused dead model calls. The SSE relay uses a `_pump` thread + `Queue.get(timeout=10)` rather than `for line in proc.stdout` (which has an 8KB read-ahead buffer causing burst delivery and UI freezes); progress events are throttled to ≤3/s (the jury emits ~1,770 ticks at ~35/s). The `finally` block's `_drain_and_persist` daemon thread keeps the subprocess running and persists the result even when the browser tab closes mid-investigation — preventing the 4× observed loss of 4-5 minutes of compute at 95% completion.

---

## Moats in this subsystem

- **Hard two-DB separation, enforced at subprocess level.** `BRAIN_DB=atmos_kg` is injected into every `subprocess.Popen` env unconditionally — a brain run cannot corrupt the live `atmos` chat database regardless of shell state. Proof: `env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}` on both pipeline and investigator spawns.

- **Process-boundary ML isolation.** The FastAPI server runs in `.venv` with no torch/CUDA. Crashes in EmbeddingGemma, DeBERTa, or GLiNER2 (all in system python3 subprocesses) cannot destabilize the HTTP server. Proof: `BRAIN_PYTHON = "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3"` is the only interpreter used for ML work.

- **Double-click guard with crash-aware stale detection.** The optimistic `brain_status` UPSERT blocks concurrent pipeline launches; `_brain_marker_stale` uses `os.kill(pid, 0)` to release the lock only when the process is truly gone, not just sleeping. Proof: a crashed run never permanently blocks future runs.

- **Grounded follow-up coherence via `[MEASURED NUMBERS]`.** Follow-up answers use the investigation's own receipted numbers (injected as a structured block) rather than re-querying and diverging. The specific fields (`success_by_name`, `version_breakdown`, `top_errors`) match exactly what PMs ask about post-investigation. Proof: "of those from Stripe?" → 53 from the investigation vs 49 from a fresh cross-tool query.

- **Evidence frame compositionality.** The `[EVIDENCE FRAME]` carries the filter recipe that bounded the prior investigation, enabling `frame ∩ new_query` scoping for follow-ups — fixing the "200/120/33-as-20" follow-up incoherence. Proof: `evidence_frame` from `evidence_tools.py` propagated to the HTTP surface.

- **Disconnect-safe investigation persistence.** The `_drain_and_persist` daemon thread persists finished investigations even after client disconnect, with `answer_ready_result` as a fallback when `final` never arrives. Proof: observed 4× loss of 4-5 minutes of compute eliminated; reopen the tab, the answer is there.

- **gpt-oss model env shield.** Seven `READ_*_MODEL` vars are pinned to `openai/gpt-oss-120b` in the subprocess env before every spawn, regardless of shell state. Proof: closes the silent-stall bug where stale `READ_SYNTH_MODEL=qwen3.5-122b` caused dead OpenRouter calls with no error.

- **SIGINT isolation via `READ_SERVER_SPAWN=1` + `start_new_session`.** The investigator subprocess ignores SIGINT and runs in its own process group, preventing stray signals from the server's process-group fan-out from killing a mid-synthesis run (observed live as a "mystery dead run with no traceback").

- **Proxy-transparent keepalive.** The SSE relay emits `: keepalive\n\n` (an RFC 8895 comment line, ignored by parsers) every 10 s of subprocess silence, keeping long investigations alive through proxies that cut idle connections with no client-side changes.

- **Prompt-injection defense via last-match route parsing.** `parse_route` picks the LAST `ROUTE:` line (the model's final decision), defeating a user message that contains an embedded `ROUTE: web_search` earlier in the CoT. Fallback is `chit_chat` — never a tool route. Closed `ROUTES` and `INTEGRATIONS` sets mean model-invented slugs never reach the pipeline.

- **Real tokenizer context meter.** `build_token_budget` uses the Mistral tekken BPE tokenizer (bundled `tekken_240911.json`) and accounts for system prompts, all thread messages, investigation memory compacts, and the 8,000-token output reserve. PMs see an accurate fill-rate, not a `chars/4` proxy.

- **Hallucination-proof walkthrough reconstruction.** `/api/brain/trace` rebuilds the 9-stage pipeline journey from persisted DB artifacts (NLI labels, confidence scores, edge types, method fields) without re-running any stage. Unassigned topic notes state "Pure telemetry stays honestly untopiced — no forced = no hallucinated membership."

- **ArcadeDB edge-query hygiene.** Every edge traversal in the file uses `outV()` / `inV()` function syntax — `out.x` / `in.x` silently return null in ArcadeDB SQL and would produce empty graphs and wrong neighbor counts. Enforced uniformly across graph explorer, trace, and investigation context reads.

---

## For the website

- **"One question, 18 tools, one answer."** The chat routing engine reasons step by step before every response — deciding in real time whether your question needs a quick data lookup, a deep cross-tool causal investigation, or a general answer — and streams its reasoning trace to you before the answer starts. Proof point: `cot_delta` SSE events show the Mistral-Small chain-of-thought live; `route_picked` names the chosen route and targeted integrations before the answer begins.

- **"Follow-up questions remember your investigation's exact numbers."** After an investigation returns "172 successful events across Stripe and Mixpanel," asking "out of those, how many from Stripe?" gets 53 — from the same receipted source, not a fresh query that computes a different total. Proof point: the `[MEASURED NUMBERS]` context block injected before every follow-up contains `total`, `failed`, `succeeded`, `success_by_name`, `by_version`, `top_errors`, and `by_integration` directly from the prior investigation.

- **"A 4-minute investigation survives a browser tab close."** Even if your connection drops at the 44th second of a 45-second investigation, the result is persisted to your thread and waiting when you reopen. Proof point: the disconnect-safe `_drain_and_persist` daemon thread, observed eliminating 4 live instances of compute loss.

- **"Every answer traces its source — provenance all the way to the raw API payload."** The data-flow walkthrough shows a real record's journey from raw API ingest through dedup, embedding, NLI fact-check, entity resolution, and topic assignment — reconstructed from what was actually stored, not re-run or fabricated. Proof point: `/api/brain/trace` reads `nli_label`, `confidence`, `method`, and `evidence_span` from persisted DB rows; unassigned topic notes say "honestly untopiced," never inventing membership.

- **"The knowledge graph is structurally isolated from your conversation history."** The brain pipeline always targets `atmos_kg`; your chat threads live in `atmos`. A pipeline run cannot corrupt a conversation, and a conversation cannot accidentally trigger a KG write. Proof point: `BRAIN_DB=atmos_kg` is injected into every subprocess environment at spawn time, overriding any shell variable.
