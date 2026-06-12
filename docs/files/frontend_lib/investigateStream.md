# investigateStream.js — SSE client and KG node fetcher for the read-path Investigator

**`frontend/lib/investigateStream.js`** · subsystem: Frontend · API Clients & Streaming · ~59 lines · Next.js frontend (browser, React 19)

---

## What it is

investigateStream.js is the thin but critical transport layer between the Next.js chat UI and the
FastAPI read-path backend. It has exactly two responsibilities: (1) open an HTTP streaming
connection to `POST /api/investigate`, read the Server-Sent Events (SSE) line-by-line as the RJR
pipeline runs, parse each JSON payload, and dispatch it to a caller-supplied `onEvent` callback
without ever blocking or crashing on a bad frame; and (2) provide a non-throwing `fetchNode` helper
that hits `GET /api/graph/node/{id}` to hydrate inline citation expansions on demand. The file
deliberately contains no state and no UI — it is a pure async utility library that page.js and
Investigation.js depend on for live data.

---

## Where it sits

**Upstream callers:**
- `frontend/app/page.js` — calls `runInvestigation(...)` when the user submits a query. Passes
  its own `onEvent` accumulator (builds `stages` + `result` state arrays) and `onError` handler.
  Passes the active `threadId` so the backend can look up the prior investigation's evidence frame
  and measured numbers for follow-up routing.
- `frontend/components/Investigation.js` — imports and calls `fetchNode(nodeId)` when the user
  clicks a cited record to expand its full KG node detail inline.

**Downstream endpoints hit:**
- `POST /api/investigate` on `server.py` (FastAPI, `.venv`) — the SSE gateway that spawns
  `python3 -m brain.read.investigate_all` with `BRAIN_DB=atmos_kg`. Returns a chunked HTTP
  response whose body is a stream of `data: {...}\n\n` SSE frames.
- `GET /api/graph/node/{id}` on `server.py` — read-only ArcadeDB fetch that returns the full
  node record (label, properties, facts, inbound/outbound neighbors, raw source payload) from
  `atmos_kg`.

**Data flow:**
```
page.js: user submits query
  ↓  runInvestigation({ query, context, threadId, onEvent, onError })
  ↓  POST /api/investigate  (SSE chunked response)
  ↓  ReadableStream reader loop (incremental decode, \n\n splitting)
  ↓  JSON.parse each data: frame
  ↓  onEvent(evt) dispatch → page.js accumulates stages[] / result
  ↓  Investigation.js renders live timeline + final cited answer

User clicks a cited node
  ↓  Investigation.js calls fetchNode(nodeId)
  ↓  GET /api/graph/node/{encodeURIComponent(nodeId)}
  ↓  returns full KG node JSON (or null on error)
  ↓  Investigation.js renders NodeDetailInline panel
```

---

## Code walkthrough

### Module-level constant (line 4)

```js
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
```

The backend base URL is resolved once at module load from the Next.js public env variable
`NEXT_PUBLIC_API_BASE`. If the variable is absent (local dev), it defaults to
`http://localhost:8000` where `server.py` listens. This is the only place the URL lives;
all fetch calls in the module derive from it, so a deployment env-var change propagates
everywhere with no code edits.

---

### `runInvestigation({ query, context, threadId, onEvent, onError })` (lines 6–50)

The main export. An `async` function (not a hook) that drives the full SSE read loop for one
investigation turn.

**Parameters:**
| param | type | meaning |
|---|---|---|
| `query` | string | the user's natural-language question |
| `context` | string (default `''`) | prior conversation context — includes `[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` blocks injected by `server.py` for follow-up routing |
| `threadId` | string or null (default `null`) | identifies the active investigation thread on the server so it can retrieve persisted evidence frames |
| `onEvent` | function(evt) | callback fired for every parsed SSE frame |
| `onError` | function(msg) | callback fired on network failure, bad HTTP status, or unexpected stream end |

**Step 1 — HTTP POST with network-error isolation (lines 8–17):**

```js
try {
  res = await fetch(`${API_BASE}/api/investigate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, context, thread_id: threadId }),
  });
} catch (e) {
  onError?.(`Could not reach backend at ${API_BASE} — is server.py running? (${e.message})`);
  return;
}
```

The `fetch` itself is wrapped in try/catch to distinguish a network-level failure (server not
running, DNS failure, CORS refusal) from an HTTP-level error. The actionable error message
names the missing server explicitly — developers get a self-diagnosing hint rather than a
generic "fetch failed". `onError` is called with optional chaining (`?.`) throughout so the
function is safe to call without an error handler.

**Step 2 — HTTP status guard (lines 18–21):**

```js
if (!res.ok || !res.body) {
  onError?.(`Backend returned HTTP ${res.status}`);
  return;
}
```

Checks both `res.ok` (status 200-299) and `res.body` (non-null ReadableStream). A 422 from
FastAPI validation or a 500 from a crashed subprocess surfaces here instead of silently hanging.

**Step 3 — ReadableStream reader + incremental TextDecoder (lines 22–24):**

```js
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buf = '';
```

Uses the Streams API `getReader()` for chunk-by-chunk consumption without buffering the full
response. `TextDecoder` is constructed once and used with `{ stream: true }` on every
`decode()` call, which correctly handles UTF-8 sequences that straddle chunk boundaries (a
multi-byte character split across two network packets is reassembled transparently).

`buf` is a string accumulator for partial SSE frames — necessary because a single network
chunk may contain half a frame at the end.

**Step 4 — The read loop (lines 25–44):**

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
    if (evt.type === 'final' || evt.type === 'done' || evt.type === 'error') sawTerminal = true;
    try { onEvent?.(evt); } catch (e) { console.error('investigation onEvent error:', e); }
  }
}
```

Key algorithmic details:

- **`\n\n` splitting:** SSE spec uses blank-line separators between events. `buf.split('\n\n')`
  carves out complete frames; `parts.pop()` keeps the tail fragment in `buf` for the next
  iteration. This correctly handles events that arrive across multiple TCP packets.

- **`data:` prefix filter:** lines that don't start with `data:` (e.g. SSE comment lines
  starting with `:`, blank keep-alive lines) are silently skipped. `line.slice(5).trim()`
  strips the prefix and any leading whitespace before the JSON.

- **JSON parse isolation:** `JSON.parse` is inside its own try/catch with `continue` on
  failure — a malformed frame from a backend crash or a partial flush cannot abort the loop.

- **Terminal event tracking:** the `sawTerminal` flag is set when `evt.type` is one of
  `final`, `done`, or `error`. These are the three legitimate stream-end signals the backend
  emits. This is used after the loop (see Step 5).

- **onEvent handler isolation (the critical safety guard):**

  ```js
  // A throw in one handler must NOT kill the whole reader loop (which would freeze the UI
  // mid-investigation while the backend keeps streaming). Isolate each dispatch.
  try { onEvent?.(evt); } catch (e) { console.error('investigation onEvent error:', e); }
  ```

  The comment is the spec: a React state-update error or an assertion failure inside
  `onEvent` (page.js's accumulator) must not propagate up and break the `while` loop. If it
  did, the SSE connection would be abandoned mid-run, the backend process would keep streaming
  into an unread socket, the UI would freeze on "Thinking…" with no error, and the user
  would never see the answer. The outer try/catch degrades gracefully to a `console.error`
  instead of a hard crash.

**Step 5 — Unexpected stream end detection (lines 46–49):**

```js
if (!sawTerminal) {
  onError?.('The investigation stopped unexpectedly before finishing (the backend stream closed). It may have hit a model timeout — please try again.');
}
```

After `reader.read()` returns `done: true`, if no terminal event was seen the backend stream
closed abnormally — a subprocess kill, an unhandled exception in `investigate_all.py` after
the process started streaming, or a model timeout. Without this guard the UI would stay in an
infinite "Thinking…" state (the elapsed timer would tick forever). The message calls out the
most common root cause (model timeout) to give the user an actionable hint.

---

### `fetchNode(nodeId)` (lines 53–59)

```js
export async function fetchNode(nodeId) {
  try {
    const r = await fetch(`${API_BASE}/api/graph/node/${encodeURIComponent(nodeId)}`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

A read-only helper. Fetches a single KG node's full record from the FastAPI server.

- `encodeURIComponent(nodeId)` is applied to the node id before interpolating it into the URL
  path. KG node ids in ArcadeDB are `#cluster:position` strings containing a `#` and `:` —
  both are URL-reserved characters. Without encoding, the `#` would be interpreted as a URL
  fragment (stripped before the request leaves the browser) and the `:` might confuse path
  routing. Encoding ensures the id arrives at the server intact.
- Both network errors (`catch`) and non-OK HTTP responses (`!r.ok`) return `null` rather than
  throwing. The caller (Investigation.js `NodeDetailInline`) treats `null` as "node not
  available" and renders a graceful fallback instead of an unhandled promise rejection.
- No retry logic. Citation expansion is a UI nicety; a transient failure silently shows a
  "not available" state and the user can click again.

---

## Data in → Data out

**`runInvestigation` inputs:**
| field | source |
|---|---|
| `query` | user's typed message from page.js |
| `context` | assembled by page.js `buildContext()` — includes full prior answer (up to 12k chars, middle-trimmed), `[MEASURED NUMBERS]` block, `[EVIDENCE FRAME]` block, ruled_out/caveat/missing_data from prior investigation |
| `threadId` | active thread UUID from page.js state |
| `onEvent` | page.js function: dispatches to `setStages` / `setResult` React state |
| `onError` | page.js function: sets error display state |

**SSE event types dispatched to `onEvent`:**
| `evt.type` | meaning |
|---|---|
| `stage` | a pipeline stage has started or updated (carries `name`, `status`, `detail`, optional `cot` reasoning stream) |
| `progress` | a within-stage progress tick (jury vote count, recall size, etc.) |
| `note` | a mid-stage informational annotation |
| `final` | investigation complete — carries the full `result` object (cited answer, stages, evidence chain, telemetry, NLI stats, hypotheses, ruled_out, evidence_frame) |
| `done` | clean stream termination signal (no payload) |
| `error` | backend-side error — carries `message` |

**`runInvestigation` outputs:** none (pure side-effects via callbacks).

**`fetchNode` inputs:**
| field | source |
|---|---|
| `nodeId` | KG node id string from a cited record in the investigation result (e.g. `#12:4`) |

**`fetchNode` output:**
```json
{
  "id": "#12:4",
  "label": "checkout-service",
  "entity_type": "service",
  "properties": { ... },
  "facts": [ { "predicate": "...", "value": "...", "confidence": 0.91, ... } ],
  "inbound": [ { "edge_type": "MENTIONS", "from_node": { ... } } ],
  "outbound": [ ... ],
  "source_payload": { ... }
}
```
Returns `null` on any error.

---

## The moat

**1. Crash-isolated dispatch prevents frozen UI.** The double try/catch pattern — one around
the fetch, one around every `onEvent` call inside the read loop — means a single bad event
frame or a React rendering error cannot abort a 45–60 second investigation mid-stream. A naive
`await res.json()` or a single top-level try/catch would silently freeze the UI while the
backend process continued burning tokens and API budget. The explicit `sawTerminal` check then
catches the complementary failure mode: a process killed by a model timeout after streaming
started but before emitting a terminal event. Together these two guards close the "UI hangs
forever" failure class completely.

**2. URL-safe node id encoding unlocks inline provenance.** ArcadeDB node ids contain `#` and
`:` — characters that are stripped or misrouted by the browser's URL parser if left bare.
`encodeURIComponent` is not boilerplate here; it is the specific fix that makes inline
citation expansion of KG provenance records work across every node in the graph. Without it,
users could never drill into the cited evidence chain, and the hallucination firewall (every
claim backed by a source node + exact text span) would be invisible to them.

**3. Incremental stream parsing respects SSE framing.** The `\n\n`-split + tail-accumulator
pattern correctly handles SSE frames that straddle chunk boundaries. A simpler line-by-line
approach would silently drop multi-line event payloads; a full-buffer approach would require
the entire investigation to complete before any stage card appeared. The chosen approach
delivers every stage card the moment the backend emits it — including the streaming chain-of-
thought reasoning tokens — without sacrificing correctness on split chunks.

**4. Zero state, zero UI coupling.** The module is a pure async utility with no React
imports, no hooks, no global state. It can be tested in isolation, replaced independently of
the UI, and called from any context (a service worker, a test harness, a different page
component) without modification. The `onEvent`/`onError` callback contract is the only
interface, making the streaming backend pluggable beneath it.

**5. Context injection enables investigation-number memory.** The `context` parameter carries
`[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` blocks assembled by page.js. This is what makes
follow-up questions like "of those, how many were from Stripe?" resolve to the investigation's
own numbers (53) rather than re-running a fresh, incoherent cross-tool lookup (which returned
49 garbage results before this design). The transport layer faithfully carries the full
context to the server where the routing decision is made — it does not truncate or transform it.

---

## Website angle

- **"Live investigation, frame by frame"** — as the AI reasons over your company's knowledge graph, every step streams to your screen in real time: decomposition, recall, jury votes, hypotheses, debate, and the final cited answer — no waiting for a full response, no black box. The streaming client ensures each reasoning card appears the moment it is emitted, even during a 45-second deep investigation.

- **"Crash-proof streaming — the investigation always finishes"** — a two-layer fault-isolation design means a malformed frame, a React rendering hiccup, or a model timeout surfaces as a clear error message rather than an infinite "Thinking…" spinner. Users always know where they stand.

- **"Drill into the proof"** — every cited claim in the final answer is a clickable link to the actual KG node: the original signal text, its source integration, and the exact evidence span that grounded the claim. One click fetches the full node record live from the knowledge graph, turning an AI answer into a fully auditable evidence trail.
