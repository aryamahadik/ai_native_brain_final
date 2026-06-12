# page.js — Root app shell and chat-investigation orchestrator

**Location:** `frontend/app/page.js` · **Subsystem:** Frontend · Chat & Investigation Core UI · **~933 lines** · **Process:** Next.js 15 frontend (browser, client component; `'use client'`)

---

## What it is

`page.js` is the root React component (`App`) that owns the entire Atmos chat interface. It is the single authoritative source of state for all in-flight and historical investigations: it wires the chat input to the read-path Investigator (`runInvestigation` SSE stream), routes every server-sent event into the correct UI phase (live thinking timeline → answer reveal → viz-building timeline), and persists cross-thread investigation state so a user can switch conversations mid-run without losing the live display. The file also manages the app's section routing (chat / integrations / graph / review), dark/light theme, sidebar, and a bounded context-memory builder that lets follow-up questions reference the prior investigation's exact numbers and sections rather than recomputing from scratch.

---

## Where it sits

**Upstream (what calls this file):**
- Next.js 15 app router renders this as the root `/` page.
- `localStorage` supplies the persisted theme preference.
- The ArcadeDB-backed backend supplies thread lists, per-thread message histories, and token budgets via `lib/chatApi.ts` (`listThreads`, `getThreadMessages`, `getTokenBudget`, `deleteThread`).

**Downstream (what this file calls and renders):**

| Dependency | Purpose |
|---|---|
| `lib/investigateStream.runInvestigation` | Opens the SSE stream to `POST /api/investigate`; drives all investigation events |
| `lib/chatStream.runChat` | (imported, not yet used in the main path; chat route handled via the investigator's `final` event with `route=chat`) |
| `lib/chatApi` | Thread CRUD + token-budget polling |
| `components/MasterPanel` | Top-level section switcher (chat / integrations / graph / review) |
| `components/Sidebar` | Thread list, new-chat, delete, model picker |
| `components/WelcomeScreen` | Logo + landing shown when the chat is empty |
| `components/Message` | Renders each committed message; receives the `investigation` payload and `liveViz` building timeline |
| `components/ChatInput` | Composer; receives disabled flag, token budget, model, effort |
| `components/Timeline` | Legacy fallback chain-of-thought display for non-investigation paths |
| `components/Investigation.{LiveThinking, LiveVizBuilding, isVizStage, filterVizStages}` | Live RJR timeline card stream and viz-building phase |
| `components/CitationDetailPanel` | Slide-out panel when a citation is clicked |
| `components/IntegrationsPage` | Full connect/sync UI (swapped in when `activeSection === 'integrations'`) |
| `components/GraphPage` | KG explorer (swapped in when `activeSection === 'graph'`) |

**DB / endpoint touch-points (indirect, via libs):**
- `GET /api/threads` — thread list
- `GET /api/threads/{id}/messages` — history load
- `GET /api/threads/{id}/budget` — token meter
- `DELETE /api/threads/{id}` — thread deletion
- `POST /api/investigate` (SSE) — the read-path investigator; all investigation SSE events flow back through `runInvestigation`'s `onEvent` callback

---

## Code walkthrough

### Module-level constants and helpers (lines 20–149)

#### `MODELS` (lines 20–23)
```js
const MODELS = [
  { id: 'mistral-medium-2505', name: 'Atmos Medium' },
  { id: 'mistral-small-2506', name: 'Atmos Small' },
];
```
Static list of available Mistral model IDs with user-visible names. The selected ID is passed as a prop to `ChatInput` and forwarded to the investigation stream.

#### `parseTs(s)` (lines 25–29)
Parses an ISO or space-separated timestamp string into a millisecond epoch number. Falls back to `Date.now()` on null or invalid input. Used when mapping ArcadeDB thread rows to sidebar conversation objects.

#### `parseInvestigation(raw)` (lines 30–34)
Accepts a raw investigation value that may be a plain object or a JSON string (ArcadeDB serializes the field as a string). Returns the parsed object or `null` on failure. Called in both `normalizeLoadedMessage` and `invSkeleton`.

#### `normalizeLoadedMessage(m, i, threadId)` (lines 36–59)
Maps a raw ArcadeDB message row into the internal `Message` shape:
- Calls `parseInvestigation` on `m.investigation`.
- If the parsed investigation has `kind === 'rjr'`, or has `stages` / `result`, normalizes it to `{ kind: 'rjr', stages, result, thinkingSeconds }` — tolerating both old and new serialization shapes.
- Parses `m.attachments` (also stored as a JSON string) to an array.
- Synthesizes `vizComplete` from `investigation.result.visualizations.length > 0`, so restored messages immediately show the completed viz timeline without replaying it.

#### `rowsToMessages(rows, threadId)` (lines 61–63)
Maps an array of raw rows through `normalizeLoadedMessage`. Entry point for converting a `getThreadMessages` response into React state.

---

### Context-memory builder (lines 65–149)

This is one of the most carefully designed sections in the file. Its purpose is to give the server-side chat system accurate, bounded memory of the current thread — especially the full written answer of the latest investigation — so follow-up questions can cite specific sections, numbers, and ruled-out hypotheses without the LLM fabricating them.

#### Constants
```js
const CTX_MAX_CHARS = 24000;      // total context budget
const CTX_FULL_ANSWER_MAX = 12000; // latest investigation answer cap
const CTX_OLD_ANSWER_MAX = 900;    // older messages cap
```
The 24 000-char limit sits below the server's `READ_CONTEXT_MAX_CHARS` (32 000) to leave headroom for the injected `[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` blocks that the server appends.

#### `middleTrim(s, max)` (lines 77–84)
When an investigation answer exceeds `CTX_FULL_ANSWER_MAX`, this function keeps the first 60 % and the last 40 % of the string, separated by `…[trimmed]…`. This is a deliberate design: investigation answers have important content at both ends (root-cause analysis at the top, ruled-out hypotheses and open questions near the bottom). A head-only truncation would consistently drop exactly the sections that follow-up questions ask about.

#### `invSkeleton(r)` (lines 86–104)
Builds a compact, pipe-separated summary of a `result` object for older messages in context. Extracts:
- `root_cause`, `confidence`, `caveat`
- Telemetry summary: `total_events`, `failure_events`, `success_events`, `failure_actor_count`, `distinct_actors`, `version_breakdown` (top 3), `top_errors` (top 3)
- `ruled_out` entries (up to 4): `label / hypothesis — why`
- `missing_data`
- `stage_digests` (per-stage summaries)

This keeps the skeleton factual and machine-readable — the downstream chat LLM is instructed to read numbers straight from these lines rather than recalculate.

#### `buildContext(messages, maxChars)` (lines 106–149)
The core context builder. Algorithm:

1. **Find the latest RJR investigation** — scans all messages for the last one with `role === 'assistant' && investigation.kind === 'rjr' && investigation.result`. Marks its index as `latestInvIdx`.

2. **Build the anchor head** — if a latest investigation exists, constructs a labeled block:
   ```
   Assistant: [FULL PRIOR INVESTIGATION — the complete written answer; its sections
   (Prior context, What could break this, Ruled-out, Open questions, …) are all quotable]
   <middleTrim(answer, 12000)>
   [additional investigation memory] root cause: … | confidence: … | …
   ```

3. **Build recent turns** — takes the last 8 messages. The message at `latestInvIdx` is skipped (already in the anchor). User messages are capped at 600 chars. Older assistant investigation messages get the 900-char answer cap + `invSkeleton`.

4. **Budget-aware assembly** — if the anchor exists, the remaining character budget is `maxChars - head.length`; recent turns are right-trimmed to fit. This prevents the older `slice(-maxChars)` behavior that deleted the investigation anchor on overflow.

The result string is passed as `context` to `runInvestigation` on every `sendMessage` call.

---

### `App()` — main component (lines 151–932)

#### Theme (lines 152–161)
Reads `localStorage.getItem('theme')` on mount (defaulting to `'dark'`). Writes `data-theme` on `document.documentElement` and syncs back to `localStorage` on every change. The `toggleTheme` callback flips between `'dark'` and `'light'`.

#### Shell state (lines 163–166)
- `activeSection` — one of `'chat'`, `'integrations'`, `'graph'`, `'review'` — controls which page component renders.
- `sidebarCollapsed` — boolean CSS class toggle.
- `model` — selected model ID (default `'mistral-medium-2505'`).
- `effort` — reasoning effort level forwarded to `ChatInput`.

#### Thread/conversation state (lines 168–191)
- `conversations` — array of `{ id, title, createdAt }` for the sidebar.
- `currentConvId` — the active ArcadeDB thread ID, or `null` for a new unsaved chat.

`refreshThreads()` calls `listThreads()` and remaps the response. `upsertConversation(threadId, title)` updates the sidebar optimistically when the server returns a new thread ID via a `'thread'` SSE event, avoiding a full refresh flash.

#### Chat state (lines 193–220)
Key state:
- `messages` — the committed message array; also tracked via `messagesRef` for access inside closures.
- `isThinking`, `isStreaming`, `isPaused` — mutex flags preventing double-submits.
- `liveInv` — `{ stages, running, query, startedAt, pendingAssistant? }` — drives `<LiveThinking>`.
- `liveViz` — `{ running, complete, stages, startedAt }` — drives the post-answer viz-building timeline.
- `answerTyping` — true while `<Message>` is type-animating the answer text; the viz phase is gated on this completing.

Key refs (survive re-renders without triggering them):
- `invCacheRef` — `Map<threadId, CachedRun>` — preserves investigation state while the user browses other threads.
- `invRunsRef` — `Map<runId, ActiveRun>` — the authoritative record for each in-flight SSE run; keyed by a random `run-${Date.now()}-${random}` string.
- `threadUIRef` — `Map<threadId, UISnapshot>` — a full frozen snapshot of UI state taken before switching away from a thread; restored on return.
- `answerPayloadRef`, `pendingAssistantRef` — hold the assembled assistant message before it is committed to `messages`.
- `vizStagesRef`, `vizPhaseStartedRef` — synchronize the two-phase display (main timeline first, then viz).

#### Token budget (lines 223–232)
`loadBudget(threadId)` calls `getTokenBudget` and sets `tokenBudget`. It is called on mount, on every `messages.length` change (re-counts with the real tokenizer), and after thread switches. The `MOCK_TOKEN_BUDGET` import is the initial placeholder before the first API response arrives.

#### Scroll management (lines 238–283)
The scroll system uses three mechanisms working together:
1. **`stickToBottomRef`** — set to `true` on `sendMessage`; tracks whether the user has scrolled up. If the viewport is within 80 px of the bottom, stick is re-engaged.
2. **`useEffect` on `[messages, streamContent, cotText, isThinking, liveInv, liveViz]`** — calls `scrollToBottom(false, fastMode)` where `fastMode = liveInv?.running || isStreaming` (instant `scrollTop` assignment vs `scrollIntoView` smooth).
3. **`MutationObserver`** on the messages area — fires `scrollToBottom(true, true)` on any DOM mutation while an investigation or stream is active. This catches timeline-card insertions that happen without a React state update triggering the effect.

The scroll-to-bottom button appears when `dist > 160 px` from the bottom.

#### Investigation lifecycle helpers (lines 285–403)

**`detachInvestigationUI()`** — clears `liveInv` and `isThinking`; called on error, chat-route final, or clean stop.

**`tryStartVizPhase()`** — gating function for the visualization building timeline. Only fires if all three conditions hold: the answer has been shown (`answerShownRef.current`), the type animation has finished (`!answerTypingRef.current`), and there are viz stages buffered (`vizStagesRef.current.length`). Sets `liveViz` to running and marks `vizPhaseStartedRef`.

**`finishPendingInvestigation()`** — commits the buffered assistant message to `messages`, clears `liveInv`, sets `answerTyping = true`. Guards against double-commit via `answerShownRef`.

**`handleAnswerTypingChange(typing)`** — called by `<Message>` as the type animation progresses. When `typing` drops to `false`, it clears the `animate` flag on the last message and calls `tryStartVizPhase()` to begin the viz timeline.

**`snapshotThreadUI(threadId)`** — freezes the complete UI state for a thread into `threadUIRef`: messages (with `animate:false`), `liveInv`, `liveViz`, all ref values. Called before every thread switch and `handleNewChat`. The last assistant message gets `vizComplete: true` if `liveViz.complete`.

**`resetTransientUI()`** — clears all live state: both live timelines, streaming, all refs, CoT text, route info. Called on every thread switch.

**`patchShownAnswer(assistant)`** — updates an already-rendered assistant message in-place when the `final` event arrives after `answer_ready` (the server sends both; `final` carries the complete result with visualizations). Matches by `id` first, then falls back to the last assistant RJR message.

**`finishVizTimeline()`** — called by `<Message>` when the viz timeline completes; marks `liveViz.complete = true` and sets `vizComplete: true` on the last message.

**`persistActiveInvestigation(threadId)`** — writes the current in-flight run into `invCacheRef` before leaving the thread. Only fires if `liveInv` or `isThinking` is active. Finds the matching run by `originViewId` and keys the cache entry by resolved `threadId` (or `pending:{runId}` if the server hasn't assigned a thread ID yet).

**`restoreThreadUI(threadId, loadedMessages)`** — the thread-restore logic, executed after every thread switch. Priority order:
1. If `threadUIRef[threadId]` has a snapshot with messages, restore it completely (preserving `liveInv`, `liveViz`, all refs). Handles three viz sub-cases: still-running viz, stopped viz with stages (show completed), or no viz.
2. Else, use `loadedMessages` from the DB. If an assistant message is present, clear the in-flight cache (investigation already persisted).
3. If no assistant but there's a `pendingAssistant` in `invCacheRef`, merge it in and clear the cache.
4. If a `cached.running` investigation exists, restore messages from the cache (preferring the in-memory version if it's longer) and re-show `liveInv`.

#### Thread management (lines 500–532)

**`clearChat()`** — `resetTransientUI()` + `setMessages([])`.

**`handleNewChat()`** — snapshots current thread, persists any active investigation, clears chat, resets `currentConvId` to `null`, reloads the budget for a new (empty) thread.

**`handleSelectConversation(id)`** — persists and snapshots the current thread, resets UI, loads messages from the DB via `getThreadMessages`, calls `restoreThreadUI`, and reloads the budget. Uses `threadLoadRef` as a serial number to discard stale async responses if the user switches threads again before the load resolves.

**`handleDeleteConversation(id)`** — calls `deleteThread`, switches to a new chat if the deleted thread is the active one, refreshes the thread list.

---

#### `sendMessage(text)` (lines 538–784)

The central action dispatcher. Guards: `isThinking || isStreaming || liveInv` (one run at a time).

**Setup phase:**
- Captures `originViewId = viewingThreadRef.current` (the thread the user is looking at when they press send — the run is always associated with this origin even if the server later assigns a new thread ID).
- Calls `buildContext(messagesRef.current)` to assemble the bounded thread memory.
- Generates a unique `runId = 'run-{timestamp}-{random6}'`.
- Registers the run in `invRunsRef.current[runId]`.
- Appends the user message to `messages`, sets `isThinking = true`, `liveInv = { stages: [], running: true, ... }`, resets all refs.

**Internal helpers (closures over `runId`, `stages`, `text`, `t0`):**

- `cacheKey()` — returns the run's resolved `threadId` or `'pending:{runId}'` before the server assigns one.
- `syncCache(patch)` — writes the current run state into `invCacheRef` under the cache key.
- `isViewingRun()` — returns true if the user is still viewing the thread that owns this run. Used to gate all UI updates: a run that moved to the background continues to cache its state but does not touch React state.
- `flush()` — calls `syncCache()` and, if viewing, updates `liveInv` with the latest stages array.
- `syncVizStages()` — filters `stages` for viz stages via `filterVizStages` and stores in `vizStagesRef`.
- `flushViz()` — syncs cache and viz stages; if the viz phase has already started, patches `liveViz.stages`; otherwise attempts `tryStartVizPhase()` if the answer is already shown and typing is done.
- `upsert(evt)` — finds or appends `evt` in the `stages` array by `evt.stage`.
- `stop()` — marks the run as not running, syncs cache, detaches the investigation UI if viewing.

**`runInvestigation` callback — `onEvent(evt)`:**

The event handler dispatches on `evt.type`:

| Event type | Action |
|---|---|
| `'thread'` | Migrates the cache key from `pending:{runId}` to `evt.thread_id`, sets `currentConvId` (only if still viewing the origin), calls `upsertConversation` + `refreshThreads` |
| `'stage'` | Calls `upsert(evt)`; routes to `flushViz()` if `isVizStage(evt)`, else `flush()` |
| `'progress'` | Updates `stages[i].progress = { done, total }`; routes to `flushViz` or `flush` |
| `'answer_ready'` | Assembles the assistant message object from `evt.result`, stores in `answerPayloadRef` + `pendingAssistantRef` + run; if the main timeline has already finished (`mainTimelineDoneRef`), calls `finishPendingInvestigation()` immediately |
| `'final'` | Two sub-paths: (a) `route === 'chat'`: appends assistant message directly, calls `detachInvestigationUI`; (b) investigation route: assembles final assistant message (merging with existing `answerPayloadRef`), marks run done, conditionally calls `patchShownAnswer` / `finishPendingInvestigation` / `tryStartVizPhase` depending on whether the answer is already shown |
| `'saved'` | Clears the pending-assistant from cache once the server confirms persistence; reloads the token budget |
| `'error'` | Appends an error message, marks run done, detaches UI |

The `answer_ready` / `final` split exists because the server sends `answer_ready` as soon as synthesis completes (the answer is ready to display) but may still be processing viz stages. `final` arrives when the full payload including visualizations is complete. The UI shows the answer on whichever arrives when the main timeline is done.

#### Section routing (lines 786–812)
Three early returns before the chat JSX:
- `activeSection === 'integrations'` → renders `<IntegrationsPage>`
- `activeSection === 'graph'` → renders `<GraphPage>`
- `activeSection === 'review'` → renders a "Coming soon" placeholder

#### Chat render (lines 814–931)
The main JSX tree:
- `<MasterPanel>` — always rendered (section switcher).
- `<Sidebar>` — thread list + model picker.
- `<main className="main">` — the content area:
  - **Topbar** — sidebar toggle button + theme toggle button (sun/moon SVG icons).
  - **Empty state** (`!hasContent`) — `<WelcomeScreen>` centered above `<ChatInput>`.
  - **Active state** — `<div className="chat-scroll-wrapper">`:
    - `messages.map(...)` — each `<Message>` receives: `message`, `index`, `isLast`, `onOpenCitation`, `liveVizBuilding` (only on the last message, only when `!answerTyping && !msg.vizComplete`), `onVizTimelineComplete`, `onAnswerTypingChange` (only on last message).
    - `liveInv &&` — `<LiveThinking>` in an AI bubble; receives `stages`, `startedAt`, and `onFlowComplete` (wired to `finishPendingInvestigation` if `liveInv.pendingAssistant`).
    - `(isThinking || isPaused) && !liveInv &&` — legacy `<Timeline>` for non-investigation paths.
    - `isStreaming &&` — streaming `<Message>` for the chat route's direct text stream.
    - `<div ref={messagesEndRef} />` — scroll anchor.
    - `<CitationDetailPanel>` — slide-out citation panel.
    - Scroll-to-bottom button when `showScrollBtn`.
  - `<ChatInput>` — composer, disabled while any live activity is running.

---

## Data in → Data out

### Inputs

| Source | Data |
|---|---|
| `POST /api/investigate` SSE | `{ type: 'thread' | 'stage' | 'progress' | 'answer_ready' | 'final' | 'saved' | 'error', ...fields }` |
| `GET /api/threads` | `[{ id, title, updated_at, created_at }]` |
| `GET /api/threads/{id}/messages` | `[{ id, role, text, investigation (JSON string), attachments (JSON string) }]` |
| `GET /api/threads/{id}/budget` | `{ used, total }` token budget object |
| `localStorage` | `'theme'` preference |
| User input | Text string from `<ChatInput>` |

### Outputs

| Target | Data |
|---|---|
| `<LiveThinking>` | `stages` array — live investigation stage cards |
| `<Message>` array | Committed messages: `{ id, role, content, investigation: { kind:'rjr', stages, result, thinkingSeconds }, animate, vizComplete }` |
| `<LiveVizBuilding>` (inside `<Message>`) | `liveViz: { running, complete, stages, startedAt }` |
| `<Sidebar>` | `conversations`, `currentConvId` |
| `<ChatInput>` | `tokenBudget`, `disabled`, `model`, `effort` |
| `<CitationDetailPanel>` | `openCitation` object |
| `context` string → `runInvestigation` | `buildContext(messages)` — up to 24 000 chars of bounded thread memory |
| `document.documentElement` | `data-theme` attribute |
| `localStorage` | persisted `theme` |

---

## The moat

### 1. Run-continuity across thread switches
Most chat UIs lose an in-flight response when the user navigates away. Here, every active run is simultaneously cached in `invCacheRef` and `invRunsRef` (keyed by both run ID and thread ID), frozen in `threadUIRef` on departure, and restored on return. The `isViewingRun()` guard means background runs continue to accumulate events and cache their state without touching React state — they are fully recoverable. This is load-bearing: a PM investigating a 45-60 second checkout failure should be able to check Slack or browse the KG explorer and come back to a complete, uninterrupted result.

### 2. The context-memory firewall against fabrication
`buildContext` is a deliberate anti-hallucination measure. The naive approach (send the last N chat turns) will truncate the investigation answer as the conversation grows, causing the chat LLM to fabricate numbers it can no longer see. This implementation pins the latest investigation's FULL answer (up to 12 000 chars) as an immovable anchor at the head of the context string, with `middleTrim` preserving both the head (root cause) and tail (ruled-out, open questions) — exactly the sections follow-up questions cite. The `invSkeleton` block adds a machine-readable fact layer on top so the LLM can read `success_events: 172` verbatim. This closes the "fabricated 49 issue-statuses instead of 172 successes" class of bugs at the UI layer.

### 3. Two-phase answer display (timeline → answer → viz)
The investigation pipeline emits `stage` events, then `answer_ready`, then `final` (with visualizations). The UI correctly sequences these: the main timeline drives to completion first, then the answer is revealed with type animation, then the viz-building timeline starts only after typing finishes. The `tryStartVizPhase()` gate checks three conditions before starting viz. This eliminates competing animations, avoids showing charts before the text is readable, and handles the common race where `final` arrives before or after `answer_ready`.

### 4. Cross-integration thread persistence with pre-thread-ID runs
When a user sends the first message in a new chat, there is no thread ID yet — the server creates one and returns it via the `'thread'` SSE event partway through the investigation. The `pending:{runId}` cache key pattern handles this: the run's data is cached under the pending key from the first event, then atomically migrated to `evt.thread_id` when the server assigns it. If the user switches threads during this window, the run's data is not lost; `isViewingRun()` checks `originViewId` for pre-assignment runs.

### 5. Scroll contract during live runs
A MutationObserver is attached to the messages container while any live activity is running. This handles timeline-card insertions that happen outside React's render cycle and would otherwise leave the user watching a frozen view while new thinking steps appear above the fold. The observer is torn down immediately when the run ends, avoiding memory leaks.

---

## Website angle

- **"Ask a question. Get a cited answer. Stay in the loop."** — Atmos shows every reasoning step live as it happens — 11 stages from query decomposition to PM-vs-Engineer debate — so PMs see not just what the AI concluded but how it got there. Proof point: the live `<LiveThinking>` timeline streams real stage cards as server-sent events arrive, with zero polling and no page reload.

- **"Follow-ups that actually remember your investigation."** — Ask "of those, how many from Stripe?" after a checkout investigation and Atmos answers from the investigation's own numbers (172 successes, 53 from Stripe) — not a re-query that returns a different total. Proof point: the `buildContext` builder pins the full prior investigation answer as a 12 000-char anchor in every follow-up, making exact section citations possible even 20 messages later.

- **"Switch threads mid-investigation, come back to a complete answer."** — The run-continuity system caches every stage event for every active run, so navigating to the KG explorer or another conversation and returning always restores the exact UI state, including the live timeline or completed charts. No other investigator tool maintains that contract across navigation.
