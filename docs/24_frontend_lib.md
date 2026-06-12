# Frontend · API Clients & Streaming

## Thesis

The eight modules in `frontend/lib/` are the nervous system that connects the Next.js chat shell to every backend capability Atmos exposes — live streaming investigations, follow-up chat, the KG explorer, the ingest pipeline, and the report renderer. They are a moat because they are not generic HTTP wrappers: each module is purpose-built to preserve the product's core guarantees across the wire. The SSE clients (`investigateStream.js`, `chatStream.js`) use double-isolated dispatch and terminal-event detection to ensure a 45–60 second investigation never silently freezes regardless of malformed frames, React render errors, or model timeouts. The citation parser (`parseCaseFile.js`) makes the hallucination firewall interactive — turning the backend's NLI-verified provenance receipts (`F1`, `E3`) into clickable, tooltip-bearing badges grounded in exact evidence spans and node IDs. The graph client (`graphApi.js`) enforces the FOCUS+CONNECT model so every filtered view is a connected subgraph, not an orphan scatter. The ingest client (`integrationsApi.js`) is the governance layer that lets a PM's field choices in the Airbyte-style UI directly determine what facts enter the KG, making field selection an auditable first-class pipeline input. Together, these modules turn a complex, multi-stage AI reasoning engine into a product that is live, auditable, and crash-proof in the browser.

---

## Architecture & data flow

The modules divide into four concern bands that mirror the four primary user interactions:

```
User submits a "why" question
  ↓
page.js  buildContext()  (assembles [MEASURED NUMBERS] + [EVIDENCE FRAME] + 12 k prior answer)
  ↓
investigateStream.js  runInvestigation()
  → POST /api/investigate  (SSE)
  → ReadableStream reader loop  (\n\n-split, JSON-parse-isolated, per-event dispatch)
  → onEvent(evt)  → page.js accumulates stages[] / result
  → Investigation.js streams live timeline cards + final cited case file
  ↓
parseCaseFile.js  parseCaseFile() + buildEvidenceCitations() + tokenizeProse() + splitParagraphs()
  → turns raw Markdown answer into structured sections + citation map + inline token stream
  → CaseReport.js / InvestigationFlow renders F1/E3 badges, dates, bold, verdict panel

User asks a follow-up
  ↓
chatStream.js  runChat()
  → POST /api/chat  (SSE)
  → identical \n\n-split read loop (no sawTerminal guard needed — server generator always closes)
  → onEvent dispatches: thread / thinking_start / cot_delta / route_picked / content / done

User opens the KG explorer
  ↓
graphApi.js  getGraphMeta()   → GET /api/graph/meta  (seed filter rail dropdowns + totals)
graphApi.js  getGraph(opts)   → GET /api/graph?params  (FOCUS+CONNECT canvas render, debounced 250 ms)
graphApi.js  getGraphNode(id) → GET /api/graph/node/{encodeURIComponent(id)}  (click → detail panel)

User clicks "Run AI Brain" / browses thread list / checks token budget
  ↓
chatApi.js  runBrain() / getBrainStatus() / getBrainTrace()  → /api/brain/*
chatApi.js  listThreads() / getThreadMessages() / deleteThread()  → /api/chat/threads*
chatApi.js  getTokenBudget()  → /api/chat/token-budget

User connects a tool / selects fields / triggers a sync
  ↓
integrationsApi.js  getCatalog / getIntegrationDetail / getStreamFields
                    saveStreamSelection / saveBulkSelection / syncIntegration / getSyncStatus
  → /api/integrations/*  (ingest/api_routes.py)

Developer inspects renderer without a live run
  ↓
report-preview/page.js  →  static .report-fixture.json
  → buildEvidenceCitations(fixture)  →  InvestigationFlow / ReportView  →  Boundary error display
```

All modules share a single base-URL convention (`NEXT_PUBLIC_API_BASE || 'http://localhost:8000'`) so a deployment environment variable propagates everywhere with no code edits. The SSE clients pass `threadId` → server looks up `[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` from ArcadeDB `atmos_kg` and injects them into context before any model runs — this is the mechanism that makes follow-up numbers coherent.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [investigateStream.js](files/frontend_lib/investigateStream.md) | SSE client for `POST /api/investigate`; drives the full RJR pipeline stream + `fetchNode` citation expansion | Double-isolated dispatch + `sawTerminal` guard closes the "UI freezes forever" failure class completely |
| [chatStream.js](files/frontend_lib/chatStream.md) | SSE client for `POST /api/chat`; handles follow-up chat with CoT streaming | Canonical `\n\n`-split SSE parser with UTF-8 boundary safety, zero library dependency |
| [chatApi.js](files/frontend_lib/chatApi.md) | REST client for threads, brain pipeline control, walkthrough, and token-budget | `getThreadMessages` fetches the `investigation` blob so follow-up coherence is fast and reproducible, never re-run |
| [graphApi.js](files/frontend_lib/graphApi.md) | REST client for the react-force-graph-2d KG explorer | Three-call architecture enforces FOCUS+CONNECT so every filtered view is connected, never an orphan scatter |
| [integrationsApi.js](files/frontend_lib/integrationsApi.md) | REST client for the Airbyte-style field-selection and sync UI over all 18 integrations | `saveStreamSelection` writes `connection_streams.field_map` — the PM's choices directly control what enters the KG |
| [parseCaseFile.js](files/frontend_lib/parseCaseFile.md) | Client-side parser: section splitter, citation index builder, inline prose tokenizer | Makes provenance interactive — `buildEvidenceCitations` turns NLI-verified `(F1)`/`(E3)` refs into hover-to-inspect footnotes |
| [mockInvestigation.js](files/frontend_lib/mockInvestigation.md) | Static placeholder data for the ContextMeter token-budget gauge | `source: 'estimated'` flag forces ContextMeter to surface the caveat until server-exact counts arrive |
| [report-preview/page.js](files/frontend_lib/page.md) | Dev harness: renders `ReportView` + `InvestigationFlow` against a static fixture | `Boundary` with `id="__rperr"` makes renderer failures DOM-queryable; keeps citation-chip provenance chain testable without a 45 s live run |

---

## Deep dive

### investigateStream.js

`runInvestigation` is an `async` function (not a React hook) that opens a `fetch` POST to `/api/investigate`, acquires a `ReadableStream` reader, and runs a `while (true)` read loop decoding chunks with `TextDecoder({ stream: true })` — which handles UTF-8 sequences straddling network-chunk boundaries — then splits on `\n\n`, retaining the tail fragment in a `buf` accumulator for the next iteration. The parse is doubly isolated: `JSON.parse` is inside its own `try/catch { continue }` so a malformed frame cannot abort the loop, and `onEvent(evt)` dispatch is wrapped in a separate `try/catch { console.error }` so a React state-update error inside `page.js`'s accumulator cannot orphan the reader and leave the UI frozen mid-investigation. After the stream closes, a `sawTerminal` flag check catches the complementary failure: a subprocess killed by a model timeout after streaming began but before emitting `final`/`done`/`error` — without it, the elapsed-timer would tick forever with no explanation.

`fetchNode(nodeId)` is a non-throwing read-only helper for `GET /api/graph/node/{id}`. The one load-bearing detail: `encodeURIComponent(nodeId)` — ArcadeDB record IDs are `#cluster:position` strings; a bare `#` is interpreted as a URL fragment and stripped by the browser before the request leaves, permanently breaking citation expansion for every node in the KG. The encoding is what makes the hallucination firewall visible to users.

### chatStream.js

`runChat` mirrors `investigateStream.js`'s read loop exactly — same `\n\n`-split + tail accumulator, same `TextDecoder({ stream: true })`, same `JSON.parse` resilience — but intentionally omits the `sawTerminal` guard. The justification is architectural: the chat endpoint is a synchronous FastAPI generator that always emits `done` or `error` before closing; it has no subprocess kill path. The function passes `effort` (`low|med|high`), `threadId`, and `attachments` in the JSON body; on first turn the server assigns and returns a UUID in the `thread` event, so the client never generates IDs and cannot race a uniqueness constraint. Event types include `cot_delta` (streaming chain-of-thought tokens from mistral-small-2506) and `content` (streaming answer tokens from mistral-medium-2505), letting the UI stream both reasoning and answer live.

### chatApi.js

Eight named exports, each wrapping one REST endpoint and returning a typed sentinel (`[]`, `null`, `{ok:false}`) rather than throwing — the assumption that a `brain_status` polling failure or a thread-list error never crashes a running investigation. The most architecturally significant function is `getThreadMessages`: the server stores the full `investigation` blob (case file, timeline, evidence frame, measured counts) alongside each message row in `chat_messages`, so a restored thread re-renders the prior investigation verbatim and `page.js`'s `buildContext` can inject the full prior answer (up to 12k chars, middle-trimmed) into a follow-up prompt without re-running the engine — follow-up coherence is both fast and deterministic. `runBrain` trusts the server's `brain_status` optimistic-marker guard entirely; the frontend surfaces `{ok:false, status:"already_running"}` to the user rather than silently preventing a second spawn, closing the double-click race. `getBrainTrace` and `getTokenBudget` both `encodeURIComponent`-encode their optional path params (`signal_id` / `thread_id`) for the same ArcadeDB RID-format reason as `fetchNode`.

### graphApi.js

Three functions mapping to three distinct user intentions: `getGraphMeta` (called once on mount to seed filter rail dropdowns with live counts), `getGraph` (called on every filter-rail change, debounced 250 ms, passes filter arrays as comma-joined query params), and `getGraphNode` (called on node click to populate the detail panel). The FOCUS+CONNECT contract enforced by the server — and designed into the client's `limit` budget parameter — is the key product insight: without it, filtering by `integration=stripe` silently dropped all topic and umbrella nodes (which have no `integration` field), producing a blank canvas; now the server seeds on matching signals and neighbor-expands 1 hop (25% of the budget) to pull in their topics as connectors. The three-call separation means the canvas never waits for facts or source payloads; those arrive only on demand when the user clicks a node, applying the cost principle to the UI: zero wasted fetches at scale. Golden-angle integration colors (`hsl(Math.round((i * 137.508) % 360) 47% 62%)`) ensure all 18 integrations are visually distinct with no collisions across page reloads.

### integrationsApi.js

Seven named exports built on two private helpers (`getJSON` and `postJSON`), each throwing `Error("<status> <url>")` on non-2xx rather than returning a sentinel — the opposite of `chatApi.js`'s philosophy, intentionally: the ingest UI is a low-frequency admin surface where surfacing errors as toast messages is correct behavior. `getStreamFields(slug, stream, sample?)` is the gateway to the most differentiated data in the system: the MERGE of field trees discovered from real `integration_raw` payloads (589 fields, 106 live streams) with the curated overlay from `integrations_schema.md` (4,884 fields, 342 subtables), including fill-rate, cursor/id hints, edge-case drawers, and DOC-badge warnings for documented-but-unseen fields. `saveStreamSelection` and `saveBulkSelection` write `connection_streams.field_map` — the record `ingest/engine.py` uses to project payloads before writing to `integration_raw` — making a PM's UI choices a direct, auditable input to the KG write path. `syncIntegration({ dry_run: true })` is the safety gate: it validates and previews without touching `integration_raw` (the table the write pipeline never mutates), preventing mis-configured selections from corrupting the KG's upstream.

### parseCaseFile.js

Four pure functions, zero dependencies, zero network calls. `parseCaseFile(text)` discovers section headings (`## What happened`, `## Measured impact`, `## Verdict`) with position-independent multiline-case-insensitive regex, sorts by character offset, and slices sections linearly in O(n); a headerless reply falls back gracefully to `lead`-only. `buildEvidenceCitations(result)` does a two-pass reconciliation across `result.evidence_chain` and `result.timeline`: the first pass builds a `ref → timestamp` lookup from the timeline rows; the second iterates the evidence chain and back-fills timestamps from that lookup when the chain row lacks its own — so the UI always shows the best available temporal context for each cited fact. `tokenizeProse(text)` runs four scanning passes in priority order (parenthesized cites via `PAREN_CITE_RE` → bare cites via `BARE_CITE_RE` with three negative lookbehinds against emails/version-strings/already-parenthesized → date strings via a full month-alternation regex → bold runs), checking an `overlaps(spans, start, end)` guard before each subsequent pass to prevent region collisions, then assembles a flat non-overlapping token array with a linear left-to-right scan. The result is four token kinds (`text`, `cite`, `when`, `bold`) that `CaseReport.js` maps directly to JSX with no Markdown library needed.

### mockInvestigation.js

`MOCK_TOKEN_BUDGET` is the initial `useState` value for the ContextMeter gauge; its `source: 'estimated'` field forces the component to append " est." to the pill label and show a caveat footer until `loadBudget()` replaces it with the server-exact value. The six breakdown fields (`system`, `thread_messages`, `thread_context`, `tool_results`, `output_reserved`, `autocompact_buffer`) match exactly the shape `/api/chat/token-budget` returns, so `ContextMeter` has no conditional schema-detection logic and renders identically on mock and live data. `MOCK_CONVERSATIONS` is exported but unused in production — `page.js` populates the sidebar exclusively from `listThreads()`. The IIFE timestamp computation ensures the sidebar preview renders credible recency-distribution entries (5 min to 9 days ago) on the first frame without a re-render.

### report-preview/page.js

A static fixture-driven dev harness at `/report-preview` (not linked in the product nav). It renders both `ReportView` (full-width, `leadWithProse=true`) and `InvestigationFlow` (720 px column, `?lead=0`, `leadWithProse=false`) against a frozen `.report-fixture.json` snapshot from a real RJR run, exercising every block renderer, citation chip, and verdict panel without a live 45–60 s investigation. The `Boundary` React error boundary captures any render exception and exposes it as a `<pre id="__rperr">` DOM node with full stack trace and React component stack, making failures programmatically detectable by automated screenshot tests. `PREVIEW_PROSE` is a synthetic RJR answer string with real `(F#)`/`(E#)` markers grounded in the fixture's own `evidence_chain`, so `buildEvidenceCitations` → chip rendering is exercised end-to-end. The `?lead=0` query param is read in a `useEffect` with a `useState(false)` initial value to avoid Next.js 15 SSR hydration mismatches — a non-trivial correctness detail in the app-router model.

---

## Moats in this subsystem

- **Crash-isolated SSE dispatch prevents UI freeze on a 45–60 s investigation.** The double try/catch in `investigateStream.js` (network error → `onError`; per-event dispatch error → `console.error`) means a React render exception inside `page.js`'s accumulator cannot abort the read loop and leave the user staring at an infinite spinner. Verified against the specific failure mode: React state update error in `onEvent` leaves the backend streaming into an unread socket with no user feedback.

- **`sawTerminal` flag closes the model-timeout freeze class.** After the stream closes, if no `final`/`done`/`error` event was seen, a targeted message ("hit a model timeout — please try again") is surfaced. Without it, a subprocess killed mid-stream produces an indistinguishable silent hang.

- **`encodeURIComponent` on ArcadeDB RIDs is load-bearing for citation provenance.** ArcadeDB `#cluster:position` IDs contain `#` (stripped as URL fragment) and `:` (path-routing conflict). Without encoding, `fetchNode` and `getGraphNode` silently return null for every real node ID, making the entire inline citation expansion and KG detail panel non-functional. This is applied consistently across `investigateStream.js`, `graphApi.js`, `chatApi.js`, and `integrationsApi.js`.

- **FOCUS+CONNECT graph model ensures every filter produces a navigable subgraph.** `getGraph` reserves 25% of the `limit` budget for 1-hop neighbor expansion beyond the seed set. Without this, integration and entity-type filters silently dropped topic/umbrella nodes (which carry no `integration` field), producing blank canvases. The client is designed around this server contract.

- **Thread persistence makes follow-up coherence fast and deterministic.** `getThreadMessages` fetches the stored `investigation` blob (full case file, evidence frame, measured counts) from `chat_messages`. `page.js`'s `buildContext` injects this as `[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` into the follow-up prompt. The alternative — re-running the investigator — would produce different jury survivors and different measured numbers, breaking the "of those, how many from Stripe?" follow-up with an incoherent 49-garbage-results answer that was the pre-fix behavior.

- **`saveStreamSelection` makes field selection an auditable pipeline input.** The PM's choices in the Airbyte-style UI write `connection_streams.field_map`, which `ingest/engine.py` uses to project payloads before writing to `integration_raw`. Every fact in the KG traces back to a user-explicit field include — there is no implicit "ingest everything, filter later" noise path that would corrupt entity resolution or topic clustering.

- **`parseCaseFile` tokenizer with overlap guard prevents citation false positives.** The four-pass scanner with `overlaps()` checks ensures a date string inside a bold span, or a version string like `v2.3.F1-rc`, cannot produce a stacked or incorrect token. The three negative lookbehinds on `BARE_CITE_RE` suppress false matches on email addresses and version numbers — a subtle correctness detail that determines whether the provenance display is credible or a source of user confusion.

- **`buildEvidenceCitations` timestamp back-fill reconciles two independent arrays.** `result.evidence_chain` and `result.timeline` are independently assembled by different RJR stages; their timestamp coverage is not guaranteed to overlap. The back-fill from `timeByRef` means every citation badge shows the best available temporal context without requiring the backend to guarantee synchronized arrays.

- **Dry-run safety gate (`syncIntegration({ dry_run: true })`) protects the immutable upstream.** `integration_raw` is the table the write pipeline never mutates; a mis-configured field selection that corrupts it would invalidate every KG entity and topic. The dry-run call validates and previews without writing, and it is the path `IntegrationConnect.js` takes before any live sync.

- **`source: 'estimated'` flag in `mockInvestigation.js` prevents false-confidence context gauge.** The investigation pipeline injects large, variable-size context blocks (up to 12k chars of prior investigation + `[MEASURED NUMBERS]` + `[EVIDENCE FRAME]`). A gauge that silently showed a stale estimate would mislead the user about remaining headroom for follow-up questions. The flag forces the caveat label until the server-exact Mistral-tokenizer count arrives.

- **Dev harness `Boundary` with `id="__rperr"` makes citation-chip regressions DOM-queryable.** The hallucination firewall is only useful if the citation chips render correctly in both `ReportView` (full-width) and `InvestigationFlow` (720 px woven) modes. The harness makes both modes testable without a 45 s live run; the `id` attribute makes failures detectable by automated screenshot tests.

---

## For the website

- **"Live investigation, frame by frame — not a loading spinner."** As Atmos reasons over your company's knowledge graph, every step streams to your screen in real time: decomposition, recall, jury votes, hypotheses, PM-vs-Engineer debate, and the final cited answer. The SSE client ensures each reasoning card appears the instant the backend emits it, even during a 45-second deep investigation — and a two-layer fault-isolation design means a model timeout surfaces as a clear message, never a frozen UI.

- **"Every cited claim is one click from its source."** Each finding in the investigation report carries a citation badge (`F1`, `E3`) that expands to show the exact signal text, the KG node, and the evidence span the AI used. The citation parser turns the backend's NLI-verified provenance receipts into interactive footnotes — the hallucination firewall is visible and auditable, not hidden in a log file.

- **"Persistent investigation memory across sessions."** Every investigation — its timeline, cited signals, measured event counts, evidence frame — is persisted to ArcadeDB and restored verbatim when you return. Ask "how many of those were from Stripe?" two minutes or two days later and the answer is the investigation's own measured 53, not a hallucinated reconstruction.

- **"Connect any of 18 tools. Choose exactly the fields you want. The brain only learns what you tell it."** The Airbyte-style field selector gives PMs Airbyte-grade ingestion control: fill-rate bars, cursor/ID hints, edge-case drawers, and a dry-run preview before any data moves. Your field choices write directly into the pipeline's projection layer — every fact in the KG has a user-explicit source, making the knowledge graph auditable by design.

- **"Explore your entire signal graph — filtered to any tool, relationship, or entity — in a live interactive canvas."** The FOCUS+CONNECT model means filtering by "Stripe" or "version entity" shows that tool's coherent slice including cross-tool topic connections, not a blank screen. Click any node for three levels of depth: canvas overview → neighbor edges → full source payload with NLI confidence scores and exact evidence spans.

- **"Zero hallucination in the graph view — every fact carries its NLI confidence score and the exact text span it was extracted from."** Unsupported triples are rejected at the §2.V NLI gate before they enter `kg_node_facts`. The graph API client surfaces `evidence_span` and `confidence` for every predicate–value pair in the node detail panel — the provenance chain goes all the way to the screen.

- **"Always-on context awareness — 128k window, broken down live."** The token-budget gauge is server-computed against the actual persisted thread (including large investigation payloads), not a client-side approximation. It shows exactly how much of the context window the system prompt, message history, injected investigation memory, and tool results are consuming — so multi-turn deep investigations never silently run out of headroom.
