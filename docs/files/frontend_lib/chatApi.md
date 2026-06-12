# chatApi.js — Thin fetch wrapper for thread persistence, pipeline control, and budget telemetry

**Location:** `frontend/lib/chatApi.js` · **Subsystem:** Frontend · API Clients & Streaming · **~75 lines** · **Process:** Next.js frontend (browser-side, not server-side)

---

## What it is

`chatApi.js` is the single module that the Next.js frontend uses to talk to the FastAPI server (`server.py`) for every operation that is NOT an SSE investigation stream. It covers four distinct concerns: (1) reading and deleting ArcadeDB-persisted conversation threads and their messages, (2) triggering and polling the full write-path brain pipeline, (3) fetching a random per-signal pipeline walkthrough for the integrations page, and (4) querying the server-computed token-budget gauge for the active conversation. Every function is a named export — callers pick exactly what they need.

---

## Where it sits

**Callers:**
- `frontend/app/page.js` imports `listThreads`, `getThreadMessages`, `deleteThread`, `getTokenBudget` — used in the main chat shell (sidebar thread list, thread restore on mount, thread deletion, live token-budget display).
- `frontend/components/IntegrationsPage.js` imports `getIntegrations`, `runBrain`, `getBrainStatus`, `getBrainTrace` — used in the "Run AI Brain" control panel and the data-flow walkthrough section.

**Does NOT call:**
- `investigateStream.js` (handles `/api/investigate` SSE) — that module is entirely separate.
- `chatStream.js` (handles `/api/chat` SSE follow-ups) — also separate.
- `graphApi.js` (`/api/graph*`) — separate.

**Downstream server endpoints (server.py, .venv FastAPI):**

| Function | Endpoint | Server reads from |
|---|---|---|
| `listThreads` | `GET /api/chat/threads` | `chat_conversations` (ArcadeDB `atmos_kg`) |
| `getThreadMessages` | `GET /api/chat/threads/{id}/messages` | `chat_messages` (ArcadeDB `atmos_kg`) |
| `deleteThread` | `DELETE /api/chat/threads/{id}` | `chat_messages` + `chat_conversations` |
| `getIntegrations` | `GET /api/integrations` | `integration_raw`, `signal_clean`, `kg_nodes`, `kg_edges` |
| `runBrain` | `POST /api/brain/run` | `integration_raw` (atmos_kg); spawns `brain.run_all` subprocess |
| `getBrainStatus` | `GET /api/brain/status` | `brain_status` singleton (atmos_kg) |
| `getBrainTrace` | `GET /api/brain/trace[?signal_id=...]` | `signal_clean`, pipeline stage tables (atmos_kg) |
| `getTokenBudget` | `GET /api/chat/token-budget[?thread_id=...]` | `chat_messages` (atmos_kg) |

---

## Code walkthrough

### Module header + base URL

```js
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';
```

Single configurable root. `NEXT_PUBLIC_` prefix makes it available in browser bundles at build time. Falls back to `localhost:8000` (the default FastAPI dev port), so the frontend works out of the box without environment configuration.

---

### `listThreads()`

```js
export async function listThreads() {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads`);
    if (!r.ok) return [];
    return await r.json();
  } catch { return []; }
}
```

`GET /api/chat/threads`. Server returns an array of `{id, title, created_at, updated_at}` objects ordered by `updated_at DESC` (most recently active thread first). On any network error or non-2xx response, returns an empty array — the sidebar simply renders no threads rather than crashing. No query params.

---

### `getThreadMessages(id)`

```js
export async function getThreadMessages(id) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/threads/${id}/messages`);
    if (!r.ok) return [];
    return await r.json();
  } catch { return []; }
}
```

`GET /api/chat/threads/{id}/messages`. Server returns an array of message rows: `{id, conversation_id, role, text, investigation, attachments, token_count, created_at}` ordered by `created_at ASC` (chronological). The `investigation` field, when present, is a JSON blob holding the full investigation result (case file, timeline, evidence) — this is how a restored thread re-renders a prior investigation without re-running the engine. Returns `[]` on failure.

---

### `deleteThread(id)`

```js
export async function deleteThread(id) {
  try {
    await fetch(`${API_BASE}/api/chat/threads/${id}`, { method: 'DELETE' });
  } catch { /* ignore */ }
}
```

`DELETE /api/chat/threads/{id}`. Server cascades the delete: removes all rows in `chat_messages` for the conversation, then the `chat_conversations` row itself. The function is fire-and-forget — it swallows both network errors and non-2xx responses silently. The UI is responsible for optimistically removing the thread from its local state; this call just syncs the deletion to the DB.

---

### `getIntegrations()`

```js
export async function getIntegrations() {
  try {
    const r = await fetch(`${API_BASE}/api/integrations`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

`GET /api/integrations`. Server aggregates live counts from ArcadeDB in a single response: `{total_raw, signals, kg_nodes, kg_edges, integrations: [{slug, raw_count}]}`. This is the dashboard summary used by `IntegrationsPage.js` to render per-integration raw counts and global KG health (node/edge totals). Returns `null` (not `[]`) on failure, so callers can distinguish "no data" from "zero data".

---

### `runBrain()`

```js
export async function runBrain() {
  try {
    const r = await fetch(`${API_BASE}/api/brain/run`, { method: 'POST' });
    if (!r.ok) return { ok: false, message: `Backend returned HTTP ${r.status}` };
    return await r.json();
  } catch {
    return { ok: false, message: `Could not reach the backend at ${API_BASE} — is server.py running?` };
  }
}
```

`POST /api/brain/run`. This is the "Run AI Brain" button trigger. On the server side, the endpoint: (1) checks the `brain_status` singleton for a stale-or-live running marker (double-click guard), (2) rejects if `integration_raw` is empty, (3) writes an optimistic `running=true` marker to `brain_status` in atmos_kg, (4) spawns `python3 -m brain.run_all` as a detached subprocess with `BRAIN_DB=atmos_kg` in its environment. Returns immediately with `{ok, status, message, raw_count}`. On network failure the client-side catch returns a user-visible message pointing at the unreachable backend URL — this is the only function in the module that produces a human-readable error string rather than a null/empty sentinel, because a failed pipeline trigger is actionable.

---

### `getBrainStatus()`

```js
export async function getBrainStatus() {
  try {
    const r = await fetch(`${API_BASE}/api/brain/status`);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

`GET /api/brain/status`. Returns the `brain_status` singleton from atmos_kg, shaped as `{running, current, stages, counts, message}`. The `IntegrationsPage.js` polls this on an interval while `running=true` to drive the live progress display (stage names + KG node/edge/triple counts). Returns `null` on failure; callers treat null as "status unknown, keep polling".

---

### `getBrainTrace(signalId)`

```js
export async function getBrainTrace(signalId) {
  try {
    const url = signalId
      ? `${API_BASE}/api/brain/trace?signal_id=${encodeURIComponent(signalId)}`
      : `${API_BASE}/api/brain/trace`;
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

`GET /api/brain/trace[?signal_id=...]`. Two modes: if `signalId` is provided, fetches the full stage-by-stage walkthrough for that specific signal; if omitted, the server picks a random "rich" signal (route-weighted so all three lanes H/T/S surface over time). The walkthrough reconstructs a signal's journey raw→dedup→embed→route→extract(per-lane)→verify→resolve→KG-write→topic from the real DB tables — it never re-runs the pipeline. The `signal_id` value is `encodeURIComponent`-escaped to safely carry IDs that may contain slashes or special characters. Returns `null` on failure.

---

### `getTokenBudget(threadId)`

```js
export async function getTokenBudget(threadId) {
  try {
    const url = threadId
      ? `${API_BASE}/api/chat/token-budget?thread_id=${encodeURIComponent(threadId)}`
      : `${API_BASE}/api/chat/token-budget`;
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
```

`GET /api/chat/token-budget[?thread_id=...]`. Server reads the thread's persisted message history from `chat_messages`, reconstructs the conversation, and returns a budget object computed by `build_token_budget()` — used by the chat UI to show the user how much of the context window has been consumed and how much remains. Without a `thread_id` it returns a budget for an empty thread (zero usage). Returns `null` on failure; the UI hides the gauge rather than showing stale data.

---

## Data in → Data out

| Function | Input | Output |
|---|---|---|
| `listThreads` | none | `Array<{id, title, created_at, updated_at}>` or `[]` |
| `getThreadMessages` | `id: string` (thread UUID) | `Array<{id, conversation_id, role, text, investigation, attachments, token_count, created_at}>` or `[]` |
| `deleteThread` | `id: string` | `void` (fire-and-forget) |
| `getIntegrations` | none | `{total_raw, signals, kg_nodes, kg_edges, integrations: [{slug, raw_count}]}` or `null` |
| `runBrain` | none | `{ok, status, message, raw_count?}` — never throws |
| `getBrainStatus` | none | `{running, current, stages, counts, message, ...}` or `null` |
| `getBrainTrace` | `signalId: string|undefined` | pipeline walkthrough object (per-stage `{input, output, note}` array) or `null` |
| `getTokenBudget` | `threadId: string|undefined` | token-budget object from `build_token_budget()` or `null` |

All functions are `async` and resolve (never reject) — the try/catch at every function boundary means the caller always gets a typed sentinel (`[]`, `null`, `{ok: false, ...}`) rather than an unhandled promise rejection.

---

## The moat

This file is thin by design — the hard product value lives in the server and read-path engine. But several choices here directly protect the product's core guarantees:

**Fail-safe sentinel discipline.** Every function returns a typed null/empty rather than throwing. This is not just convenience: the investigation and chat flows are built on the assumption that a network blip to `/api/brain/status` or `/api/chat/threads` never crashes the UI mid-investigation. The user can still read a running investigation result even if the thread-list sidebar fetch fails.

**Thread persistence is the investigation memory.** `getThreadMessages` fetches the `investigation` blob alongside the message text. That blob contains the full case file — timeline rows, cited signals, evidence frame, measured counts — allowing `page.js`'s `buildContext` to inject the full prior investigation into a follow-up prompt without re-running the engine. The alternative (reconstructing the investigation from re-query) would be slow, non-deterministic (different jury survivors), and expensive. Persistence makes follow-up coherence both fast and reproducible.

**Double-click safety handled server-side; client just reads the result.** `runBrain` does not implement its own guard — it trusts the server's `brain_status` optimistic marker + PID-liveness check. The client correctly surfaces the `{ok: false, status: "already_running"}` response to the user rather than silently swallowing it. This means the frontend can never accidentally spawn two concurrent pipeline runs even if the button is clicked rapidly.

**`signal_id` encoding in `getBrainTrace`.** ArcadeDB record IDs can contain `#` and `:` characters (`#34:12`). Without `encodeURIComponent`, these are interpreted as URL fragment separators or port delimiters, silently corrupting the query. The encoding is load-bearing for the walkthrough feature to work on real ArcadeDB-format IDs.

**Token budget as a first-class UI primitive.** Surfacing `getTokenBudget` as a dedicated, server-computed call means the budget calculation uses the server's authoritative message history (including investigation blobs stored in the DB) rather than a client-side approximation of what was sent. This prevents the chat UI from showing an incorrect "context full" warning when large investigation payloads are trimmed mid-thread.

A competitor building a naive chat-over-integrations product would typically lose investigation context on follow-up questions, allow double pipeline runs, and crash the UI on transient API errors. These four functions, each deliberately simple, close those failure modes.

---

## Website angle

- **Persistent AI memory across sessions:** Every investigation — its timeline, cited signals, measured counts, evidence frame — is persisted to ArcadeDB and restored verbatim when you return. Ask a follow-up two days later and the AI answers from the same grounded numbers, not a hallucinated reconstruction.
- **One-click write-path pipeline, zero ops overhead:** The "Run AI Brain" button triggers a full 15-stage knowledge-graph build (reset → dedup → embed → lanes → NLI verify → entity resolution → KG write → topics) as a background process, with live progress polled from the DB. No CLI, no scheduler, no separate worker service to manage.
- **Context-aware conversation gauge:** The token-budget display is server-computed against the actual persisted thread, so the "context remaining" indicator accurately reflects large investigation payloads — the chat never silently drops evidence because the UI underestimated its own context usage.
