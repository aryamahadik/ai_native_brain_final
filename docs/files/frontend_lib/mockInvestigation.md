# mockInvestigation.js — Static placeholder data for the UI shell

**`frontend/lib/mockInvestigation.js`** · Frontend · API Clients & Streaming subsystem · ~32 lines · **Next.js frontend** (browser, never runs in server-side Python or FastAPI)

---

## What it is

`mockInvestigation.js` is a minimal static seed file that supplies placeholder data for two UI shell elements that have not yet been wired to their own backend endpoints: the sidebar conversation thread list and the ContextMeter token-budget gauge. It is not a mock for the investigation engine itself — the live RJR investigator, evidence analyst, and chat streaming are all driven by real backend calls through `investigateStream.js` and `chatStream.js`. This file exists solely so those two peripheral UI components render with credible-looking content from the first page load, before any real API response has arrived.

---

## Where it sits

```
app/page.js
  └── imports MOCK_TOKEN_BUDGET from lib/mockInvestigation.js
        └── used as initial useState value for tokenBudget
              └── passed as prop to ChatInput → ContextMeter
```

**Upstream (what calls it):**
- `frontend/app/page.js` — the root chat page. It imports `MOCK_TOKEN_BUDGET` and uses it as the React `useState` initial value for `tokenBudget` (line 201).
- `MOCK_CONVERSATIONS` is exported but is NOT imported anywhere in the current codebase. The real sidebar thread list is populated from the `listThreads()` call (via `frontend/lib/chatApi.js` → `GET /api/chat/threads`) inside `refreshThreads`, which seeds `useState([])`.

**Downstream (what consumes it):**
- `tokenBudget` state → passed as a prop to `ChatInput` (rendered twice in the page: once for mobile, once for desktop) → passed down to `ContextMeter`, which renders the fill gauge and breakdown popover.

**Replacement by live data:**
- `MOCK_TOKEN_BUDGET` is immediately superseded on first mount. `loadBudget()` (page.js line 223) calls `getTokenBudget(threadId)` against `GET /api/chat/token-budget`, and on success calls `setTokenBudget(b)` — replacing the mock entirely. It is called on initial mount (`useEffect` line 227) and after every new message (`useEffect` line 231). Once the backend responds, the displayed gauge reflects real token counts from the Mistral tokenizer; the placeholder only fills the gap between React hydration and the first HTTP response.

---

## Code walkthrough

### IIFE: `MOCK_CONVERSATIONS`

```js
export const MOCK_CONVERSATIONS = (() => {
  const now = Date.now();
  const day = 86400000;
  return [
    { id: 'c1', title: 'Atmosphor introduction',           createdAt: now - 1000 * 60 * 5   },
    { id: 'c2', title: 'Warehouse packaging investigation', createdAt: now - 1000 * 60 * 40  },
    { id: 'c3', title: 'Inventory issues investigation',   createdAt: now - 1000 * 60 * 90  },
    { id: 'c4', title: 'Order delays investigation',       createdAt: now - 1000 * 60 * 180 },
    { id: 'c5', title: 'Order delays investigation',       createdAt: now - day * 2          },
    { id: 'c6', title: 'Checkout drop investigation',      createdAt: now - day * 9          },
  ];
})();
```

An immediately-invoked function expression produces an array of six conversation objects, each with:
- `id` — a short string key (`c1`…`c6`).
- `title` — a human-readable investigation title that mirrors the product's real use cases (warehouse packaging, order delays, checkout drop).
- `createdAt` — a Unix timestamp computed relative to `Date.now()` at module evaluation time. Offsets span 5 minutes to 9 days ago so the rendered sidebar shows a realistic recency distribution (today / yesterday / older).

The IIFE ensures timestamps are computed once at module load, not re-evaluated on every render. However, this export is currently unused — `page.js` initialises `conversations` as `useState([])` and populates it exclusively from `listThreads()`.

### Object literal: `MOCK_TOKEN_BUDGET`

```js
export const MOCK_TOKEN_BUDGET = {
  used: 3300,
  window: 128000,
  source: 'estimated',
  autocompact_buffer: 0,
  breakdown: {
    system: 1400,
    thread_messages: 1500,
    thread_context: 200,
    tool_results: 100,
    output_reserved: 100,
    autocompact_buffer: 0,
  },
};
```

A plain object matching the exact shape that `ContextMeter` expects. Key fields:

- `used: 3300` — total tokens consumed, shown as the numerator in the "3.3k / 128k" pill label.
- `window: 128000` — the model's context window cap (128k), matching the gpt-oss / Mistral context size actually used in production.
- `source: 'estimated'` — signals to `ContextMeter` that the count is not exact; the component appends " est." to the pill label and "Counts are estimated" to the popover footer. When live data arrives with `source: undefined` (or any non-`'estimated'` value), the footer switches to "Exact counts · Mistral tokenizer".
- `breakdown` — six named budget slices that feed the stacked color bar and row list in the `ContextMeter` popover:
  - `system` (1 400) — system prompt tokens.
  - `thread_messages` (1 500) — the rolling message history.
  - `thread_context` (200) — injected investigation context (the `[MEASURED NUMBERS]` / `[EVIDENCE FRAME]` blocks and the 12k prior-investigation answer).
  - `tool_results` (100) — evidence tool call results.
  - `output_reserved` (100) — headroom kept for the model's reply.
  - `autocompact_buffer` (0) — reserved for the autocompact mechanism (currently zero).

The sum of breakdown values (3 300) exactly equals `used`, so the free-space segment in the popover stacked bar computes correctly even before live data arrives.

---

## Data in → Data out

**Inputs:** None. The module takes no parameters and makes no network calls.

**Outputs:**

| Export | Type | Shape | Consumed by |
|---|---|---|---|
| `MOCK_CONVERSATIONS` | `Array<{id, title, createdAt}>` | 6-element array, `createdAt` in ms since epoch | Currently unused in production code |
| `MOCK_TOKEN_BUDGET` | `Object` | `{used, window, source, autocompact_buffer, breakdown:{system, thread_messages, thread_context, tool_results, output_reserved, autocompact_buffer}}` | `page.js` → `useState` initial value → `ChatInput` → `ContextMeter` |

**Lifecycle of `MOCK_TOKEN_BUDGET` in the UI:**

1. React hydration: `tokenBudget = MOCK_TOKEN_BUDGET` → ContextMeter renders "3.3k / 128k est."
2. Mount effect fires `loadBudget(null)` → `GET /api/chat/token-budget` → on success `setTokenBudget(live)` → ContextMeter re-renders with real counts and drops the "est." label.
3. Every new message triggers `loadBudget(currentConvId)` → gauge stays current as the thread grows.

---

## The moat

`mockInvestigation.js` is scaffolding code, not a differentiator in itself. Its design choices do reflect the product's architecture:

- **`source: 'estimated'` flag** — the distinction between estimated and exact token counts matters because the investigation pipeline injects large, variable-size context blocks ([MEASURED NUMBERS], [EVIDENCE FRAME], the full prior investigation answer at up to 12k chars). A gauge that silently displays a stale estimate would mislead the user about remaining headroom for follow-up questions. The flag forces `ContextMeter` to surface the caveat visibly, preventing false confidence.

- **Breakdown schema matches live backend exactly** — the six breakdown fields (`system`, `thread_messages`, `thread_context`, `tool_results`, `output_reserved`, `autocompact_buffer`) are the real categories the `/api/chat/token-budget` endpoint returns. Using the correct schema as a placeholder means zero defensive code in `ContextMeter` — the component renders the same path whether data is mock or live.

- **Separation of UI shell state from investigator state** — the fact that the investigation engine itself has no mock at all (it is always driven by the real SSE stream from `/api/investigate`) is a deliberate boundary. Mocking the investigator would risk the UI drifting from the real streaming event contract; mocking only the peripheral sidebar and budget gauge carries no such risk.

---

## Website angle

- **"Always-on context awareness"** — Atmos shows users exactly how much of the 128k context window their investigation is consuming, broken down by system prompt / messages / memory / tool data. The gauge is live and updates after every message, giving PMs confidence that deep multi-turn investigations won't silently run out of context.
- **"Instant-on UI"** — the product renders a fully functional interface on the first frame, with no loading skeletons or blank panels, because placeholder data is pre-seeded at the right shape. This is cosmetic scaffolding, but the discipline of matching the real schema from the start means there is no gap between demo and production behavior.
