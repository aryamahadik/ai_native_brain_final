# chatStream.js — SSE client for the FastAPI /api/chat endpoint

**Location:** `frontend/lib/chatStream.js` · **Subsystem:** Frontend · API Clients & Streaming · **~43 lines** · **Runs in:** Next.js frontend (browser, client-side)

---

## What it is

`chatStream.js` is the thin HTTP transport layer that opens a Server-Sent Events (SSE) connection to the FastAPI `/api/chat` endpoint, streams the response chunk-by-chunk over the `ReadableStream` API, and dispatches each parsed JSON event to an `onEvent` callback. It is the companion client to the chat route of `/api/chat` — handling follow-up questions, casual conversational turns, and the lightweight two-step (chain-of-thought + answer) flow that the server runs for non-investigation queries. It is deliberately minimal: no state, no rendering logic, no retry loop — it is a pure transport primitive that the application shell wires to React state.

---

## Where it sits

**What calls it:**
- `frontend/app/page.js` imports `runChat` via `import { runChat } from '@/lib/chatStream'`. As of the current codebase, all user messages are routed through `runInvestigation` (from `lib/investigateStream.js`), which handles the R0 router decision internally — the R0 router in `brain/read/investigate_all.py` emits a `final` event with `result.route === 'chat'` for lightweight follow-ups, and the server persists and returns those via `/api/investigate`. `runChat` targets the standalone `/api/chat` endpoint, which runs the same lightweight two-step flow (chain-of-thought via mistral-small-2506 → answer via mistral-medium-2505) directly without the full RJR investigation pipeline.

**What it calls:**
- `fetch()` (browser Fetch API) — POSTs to `${API_BASE}/api/chat` with JSON body.
- `res.body.getReader()` — opens a `ReadableStreamDefaultReader` to read the SSE byte stream incrementally.
- `TextDecoder` — decodes `Uint8Array` chunks to UTF-8 strings with `stream: true` (maintains multi-byte character continuity across chunk boundaries).
- `onEvent(evt)` — caller-supplied callback, invoked for each fully-parsed SSE event object.
- `onError(message)` — caller-supplied error callback, invoked on network failure or non-2xx HTTP status.

**Downstream consumers of the events it dispatches (via `onEvent`):**
- `page.js`'s `sendMessage` handler (when `runChat` is directly wired) reads event types: `thread`, `thinking_start`, `cot_delta`, `route_picked`, `content_start`, `content`, `done`, `error`.

**Backend it connects to:**
- `server.py` `@app.post("/api/chat")` — FastAPI SSE generator that streams `thinking_start` → `cot_delta` (streaming chain-of-thought tokens) → `route_picked` → `content_start` → `content` (streaming answer tokens) → `done`. The server persists messages to `chat_conversations` / `chat_messages` ArcadeDB tables and returns the `thread_id` + `token_budget` in the terminal `done` event.

**Sibling module:**
- `frontend/lib/investigateStream.js` — the parallel SSE client for the full R0–R11 investigation pipeline at `/api/investigate`. It has identical parsing logic but adds a `sawTerminal` flag to detect premature stream closes (investigation runs can be killed mid-run by model timeouts; the lightweight chat endpoint is less susceptible).

---

## Code walkthrough

### Module-level constant (line 4)

```js
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
```

Reads the backend base URL from a Next.js public environment variable. Falls back to `localhost:8000` for local development. This is the only configuration point in the module — no hardcoded paths elsewhere. The `NEXT_PUBLIC_` prefix makes it available in the browser bundle.

---

### `runChat({ messages, effort, threadId, attachments, onEvent, onError })` (lines 6–43)

**Signature:**
```js
export async function runChat({
  messages,
  effort = 'med',
  threadId = null,
  attachments = [],
  onEvent,
  onError,
})
```

This is the sole export of the module. It is an `async` function that drives a full SSE lifecycle — from the initial POST request through the stream's last byte — and returns when the stream closes. The caller's `await` (or fire-and-forget) determines whether it blocks. In practice, `page.js` does not `await` it; it fires and lets the `onEvent` / `onError` callbacks push React state updates.

**Step 1 — POST the request (lines 8–17):**

```js
res = await fetch(`${API_BASE}/api/chat`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ messages, effort, thread_id: threadId, attachments }),
});
```

Sends the full message history (`messages` — an array of `{role, content}` objects), the `effort` level (`low|med|high`; controls the model's `max_tokens` and reasoning depth on the server), an optional `thread_id` (null on first turn; the server creates a new thread and returns the id in the `thread` event), and any `attachments` (file metadata + content passed from the UI). Wraps the entire `fetch()` in a try/catch to catch network-level failures (server not running, DNS failure) and routes them to `onError` with a human-readable message identifying the missing server.

**Step 2 — HTTP-level error handling (lines 18–21):**

```js
if (!res.ok || !res.body) {
  onError?.(`Backend returned HTTP ${res.status}`);
  return;
}
```

Guards against non-2xx responses (e.g. 500 if the server threw before opening the stream) and the edge case of a null `res.body` (old environments that don't support streaming). Both conditions abort cleanly via `onError`; no partial reads are attempted.

**Step 3 — Stream reader setup (lines 23–25):**

```js
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buf = '';
```

`getReader()` locks the stream to this reader, preventing concurrent consumers. `TextDecoder` with default UTF-8 encoding handles international characters in chat responses. `buf` is the incomplete-event accumulation buffer — required because the browser's `getReader().read()` delivers arbitrary-length `Uint8Array` chunks that do not respect SSE event boundaries.

**Step 4 — Streaming read loop + SSE parsing (lines 27–42):**

```js
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  const parts = buf.split('\n\n');
  buf = parts.pop() ?? '';
  for (const part of parts) {
    const line = part.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    let evt;
    try { evt = JSON.parse(payload); } catch { continue; }
    onEvent?.(evt);
  }
}
```

The loop reads chunks until the server closes the stream (`done === true`). Each chunk is decoded with `{ stream: true }`, which tells `TextDecoder` not to flush its internal multi-byte buffer (critical for UTF-8 characters that span chunk boundaries — without this, a character like `é` split across two chunks would produce a replacement character `�`).

The SSE framing protocol uses `\n\n` as the event delimiter. `buf.split('\n\n')` partitions the accumulated buffer into complete events and one trailing fragment. `parts.pop()` extracts that trailing fragment back into `buf` so it accumulates into the next chunk — this is the standard browser-side SSE parsing pattern.

Per-event parsing:
- `line.trim()` normalizes whitespace around the event block.
- `if (!line.startsWith('data:')) continue` — skips SSE comment lines (`:` prefix) and blank keep-alive lines. The server emits only `data:` lines.
- `line.slice(5).trim()` strips the `data:` prefix and any leading/trailing whitespace from the JSON payload.
- `JSON.parse(payload)` deserializes the event object. The `try/catch` with `continue` silently skips malformed or partial-JSON lines (which should not occur in normal operation but protect the loop from crashing on any encoding anomaly).
- `onEvent?.(evt)` dispatches the parsed event to the caller. The optional-chaining operator (`?.`) makes the callback parameter truly optional without a null check.

**No `sawTerminal` guard** — unlike `investigateStream.js`, `chatStream.js` does not track whether a terminal event (`done` / `error`) was observed before the stream closed. This is an acknowledged asymmetry: the chat endpoint is a synchronous FastAPI generator that always terminates cleanly (it either streams `done` or `error`, then the generator exits and FastAPI closes the response). The investigation endpoint spawns a long-lived subprocess that can be killed by the OS or a model timeout, leaving the stream open-ended; hence `investigateStream.js` adds the terminal-detection guard and surfaces a timeout warning. `chatStream.js` omits this because the server-side chat generator has no such kill path.

---

## Data in → Data out

### Inputs

| Parameter | Type | Description |
|---|---|---|
| `messages` | `Array<{role: string, content: string}>` | Full conversation history from `messagesRef.current`; assembled by `buildContext` in `page.js` before the call |
| `effort` | `'low' \| 'med' \| 'high'` | Controls server-side `max_tokens` + reasoning guidance; defaults to `'med'` |
| `threadId` | `string \| null` | ArcadeDB thread ID; null on first turn; server creates and returns a new UUID in the `thread` event |
| `attachments` | `Array` | File metadata objects `{name, kind, size}` + content for multi-modal turns |
| `onEvent` | `(evt: object) => void` | Callback invoked per parsed SSE event |
| `onError` | `(msg: string) => void` | Callback invoked on network or HTTP error |

### Outputs (events dispatched via `onEvent`)

The function itself returns `undefined` (async, no return value). All output is side-effectual via `onEvent`. The server streams these event types:

| `evt.type` | Payload fields | When |
|---|---|---|
| `thread` | `thread_id: string`, `title: string` | First turn only; server has created a new ArcadeDB conversation row |
| `thinking_start` | `effort: string` | Immediately after thread setup |
| `cot_delta` | `text: string` | Streaming chain-of-thought tokens from mistral-small-2506 |
| `route_picked` | `route: string`, `tools: string[]`, `integrations: string[]`, `reason: string` | After CoT completes; declares the routing decision |
| `content_start` | — | Marks start of answer stream |
| `content` | `delta: string` | Streaming answer tokens from mistral-medium-2505 |
| `done` | `route`, `tools`, `integrations`, `reason`, `thinkingSeconds`, `cot`, `thread_id`, `token_budget` | Terminal event; includes full CoT text, thread ID, and token budget object |
| `error` | `message: string` | Server-side error during CoT or answer generation |

---

## The moat

**1. Correct incremental SSE parsing without a library.** The `buf.split('\n\n')` + `parts.pop()` pattern is the canonical minimal SSE parser. Getting it wrong (e.g. splitting on `\n` instead of `\n\n`, or not retaining the tail fragment) produces either broken events or dropped tokens. The `TextDecoder` with `stream: true` is the correct handling of multi-byte UTF-8 across chunk boundaries. These are non-obvious details that a naive `fetch` + `text()` implementation would miss, producing garbled output on non-ASCII chat content.

**2. Separation of transport and rendering concerns.** `runChat` is a pure async function with zero React imports, zero state, zero side effects outside its callback parameters. This makes it independently testable, reusable, and replaceable — swapping the backend URL, adding authentication headers, or changing the serialization format requires changes only in this 43-line file, not in the component tree. The pattern mirrors the `investigateStream.js` sibling and gives the frontend a consistent API surface for all SSE endpoints.

**3. Thread continuity without client-side ID management.** By passing `threadId: null` on the first turn and letting the server assign and return the UUID in the `thread` event, the client never generates or guesses thread IDs. The server writes the `chat_conversations` row, emits the ID, and the frontend adopts it. This prevents the class of bug where a client-generated ID conflicts with a server-side uniqueness constraint or races against a concurrent request.

**4. Silent JSON-parse resilience.** The `try { evt = JSON.parse(payload); } catch { continue; }` pattern ensures a single malformed line cannot crash the read loop and freeze the UI mid-stream. In a long-running chat session, a corrupted SSE frame (e.g. from a proxy that inserts a keep-alive comment at an unusual position) would silently skip rather than throw and abort.

**5. Clean error surface for operations.** The two distinct error paths — network-level (`fetch` throw → human-readable "is server.py running?" message) and HTTP-level (`!res.ok` → "Backend returned HTTP N") — give the frontend enough information to distinguish a misconfigured server from a runtime error, which the `page.js` error handler can surface as an appropriate UI message rather than a generic failure.

---

## Website angle

- **"Chat that streams, routes, and grounds — in one request."** Every message in the Atmos chat box travels through a two-step reasoning pipeline (chain-of-thought routing → grounded answer), streamed live to the UI over SSE. The server decides in real time whether the question needs a quick follow-up answer from the prior investigation's own numbers or a full KG traversal — the frontend receives the routing decision as an explicit event, not an opaque response.

- **"Zero-library SSE parsing — robust by design."** The streaming client uses only the browser's native `ReadableStream` and `TextDecoder` APIs with correct multi-byte and event-boundary handling. No SSE library dependency means no version drift, no bundle bloat, and no hidden reconnect behavior that could re-trigger an investigation.

- **"Follow-up answers that never fabricate."** When the R0 router classifies a message as a follow-up to the prior investigation, the server injects the full prior investigation's grounded numbers (`[MEASURED NUMBERS]` / `[EVIDENCE FRAME]`) into the chat context before the answer model runs — so "how many of those were from Stripe?" answers from the investigation's own measured 53, not a freshly hallucinated count. `chatStream.js` is the transport that carries this grounded context faithfully from the frontend to the server.
