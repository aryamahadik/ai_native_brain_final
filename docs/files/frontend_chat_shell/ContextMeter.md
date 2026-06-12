# ContextMeter.js — Live context-window usage gauge in the chat input bar

**`frontend/components/ContextMeter.js`** · subsystem: Frontend · Chat Shell & Chrome · ~129 lines · Next.js frontend (browser; no server-side rendering)

---

## What it is

ContextMeter is a compact, always-visible pill widget that sits inside the chat composer bar and shows the user how much of the LLM's 128 k-token context window is currently consumed by this conversation. It renders a mini progress bar with a colour-coded state (normal / warning / danger), a `"3.3k / 128k"` token counter, and — on click — a popover that breaks the window down by category (system prompt, thread messages, memory injections, output reservation, autocompact buffer). When the backend Mistral tokenizer (`mistral-tekken`) is not yet loaded, it shows an `"est."` badge to be honest about precision; once the tokenizer is available, the counts are exact.

---

## Where it sits

**Upstream** — rendered inside `ChatInput.js` (`composer-controls` row), which receives `tokenBudget` as a prop from the main page component (`frontend/app/page.js`). The page component:
1. Initialises `tokenBudget` from `MOCK_TOKEN_BUDGET` (in `lib/mockInvestigation.js`; 3,300 / 128,000 estimated) as a loading placeholder.
2. Calls `getTokenBudget(threadId)` (`lib/chatApi.js`) on mount and after every message-list change.
3. `getTokenBudget` hits `GET /api/chat/token-budget?thread_id=…` on the FastAPI server.

**Backend** — `server.py` `build_token_budget(history)` reconstructs the full token count that would be sent on the next turn:
- `count_tokens(COT_SYSTEM + ANSWER_SYSTEM)` → system prompt slice
- `count_tokens(message.content) + 4` per turn (role overhead) → thread-messages slice
- `count_tokens(_inv_memory_text(message.investigation))` per turn → memory slice (this is the big one: investigation stage digests + measured telemetry injected as follow-up context)
- `OUTPUT_RESERVED` constant (= `ANSWER_MAX_TOKENS`) → output-reserved slice

Token counting uses the real `mistral-common` tekken tokenizer loaded once at startup; degrades to `(len(s)+3)//4` if unavailable.

**Downstream** — purely presentational; ContextMeter never writes anything. Its job is to render the numbers it receives.

---

## Code walkthrough

### `fmt(n)` — token count formatter (lines 7–12)

```js
function fmt(n) {
  if (!n || n === 0) return '0';
  if (n >= 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  if (n >= 1000)  return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
```

Converts a raw integer token count to a compact display string. Values ≥ 10 000 strip the trailing `.0` (so `128000` becomes `"128k"`, not `"128.0k"`); values 1 000–9 999 always show one decimal (`"3.3k"`); smaller values print as-is. Applied to every count shown in both the pill label and the popover rows.

---

### `meterState(p)` — usage-band classifier (lines 13–17)

```js
function meterState(p) {
  if (p >= 85) return 'danger';
  if (p >= 70) return 'warning';
  return 'normal';
}
```

Takes a 0–100 integer percentage and returns a CSS-modifier string. Thresholds are hardcoded:
- **85 %** → `danger`: pill border and bar fill turn the `--danger` design-token colour; label text also turns red.
- **70 %** → `warning`: amber.
- Below 70 % → `normal`: accent blue.

The returned string is appended to class names on the pill (`cm-pill--danger`, etc.) and on the bar fill element (`cm-bar-fill--warning`, etc.), driving all visual state changes purely through CSS.

---

### `CATEGORIES` constant (lines 19–26)

```js
const CATEGORIES = [
  { key: 'sys',    src: 'system',             label: 'System prompt',       color: '#6db4e6' },
  { key: 'msg',    src: 'thread_messages',    label: 'Messages',            color: '#a7c7ff' },
  { key: 'mem',    src: 'thread_context',     label: 'Memory',              color: '#c89eff' },
  { key: 'tool',   src: 'tool_results',       label: 'Tool data',           color: '#d4884b' },
  { key: 'output', src: 'output_reserved',    label: 'Output reserved',     color: '#6e7681' },
  { key: 'auto',   src: 'autocompact_buffer', label: 'Autocompact buffer',  color: '#f5c76b' },
];
```

A static ordered list that defines the six display categories. Each entry's `src` field is the key used to look up a value in `tokenBudget.breakdown` (the object the backend returns). The `color` is the hex used for both the stacked bar segment and the legend dot. The ordering determines left-to-right rendering in the stacked bar and top-to-bottom rendering in the row list.

---

### `ContextMeter` component (lines 28–129)

#### Props

```js
export default function ContextMeter({ tokenBudget })
```

Single prop. If `tokenBudget` is falsy the component returns `null` immediately (line 61 guard), so the widget disappears cleanly before the backend responds.

#### State and refs

```js
const [open, setOpen]       = useState(false);   // popover visibility
const [pos, setPos]         = useState(null);     // {bottom, left} for portal positioning
const [mounted, setMounted] = useState(false);    // client-only guard for createPortal
const btnRef                = useRef(null);       // pill button DOM node
const popRef                = useRef(null);       // popover DOM node
```

`mounted` is set to `true` in a `useEffect` so the `createPortal` call (which needs `document.body`) only fires after hydration.

#### Popover positioning and lifecycle (lines 37–59)

```js
const reposition = useCallback(() => {
  const rect = btnRef.current?.getBoundingClientRect();
  if (rect) setPos({ bottom: window.innerHeight - rect.top + 8, left: rect.left });
}, []);

useEffect(() => {
  if (!open) return undefined;
  reposition();
  window.addEventListener('scroll', onScroll, true);      // capture phase
  window.addEventListener('resize', onResize);
  document.addEventListener('mousedown', onDown);
  return () => { /* remove all three */ };
}, [open, reposition]);
```

When the popover opens, `reposition()` computes its `bottom` as `window.innerHeight - button.top + 8px` (so it always floats directly above the pill regardless of how deep the button sits). Scroll (capture phase to catch inner scrolls), resize, and outside-click (`onDown` checks neither `btnRef` nor `popRef` contains the target) all re-run or close. Listeners are cleaned up on close or unmount.

#### Data derivation (lines 63–74)

```js
const used    = tokenBudget.used   || 0;
const win     = tokenBudget.window || 128000;
const usedPct = Math.min(100, Math.round((used / win) * 100));
const state   = meterState(usedPct);

const rows    = CATEGORIES
  .map((c)  => ({ ...c, value: breakdown[c.src] || 0 }))
  .filter((c) => c.value > 0);
const usedSum = rows.reduce((a, r) => a + r.value, 0);
const free    = Math.max(0, win - usedSum);
const allRows = [...rows, { key: 'free', label: 'Free space', color: 'var(--border)', value: free, muted: true }];
```

`usedPct` is clamped to 100 to prevent visual overflow. The `rows` array retains only categories with a non-zero count (avoids empty legend entries). `free` is computed as `window − sum(breakdown categories)` rather than `window − used` to stay consistent with the stacked bar. The synthesised `free` row uses a CSS variable colour (`var(--border)`) rather than a literal hex so it adapts to light/dark theme automatically.

#### Pill render (lines 76–91)

The pill is a `<button>` tagged with `ref={btnRef}` and `className="cm-pill cm-pill--${state}"`. Inside it:
- A 44 px × 3 px progress track with a fill span whose `width` is `usedPct%` (animated via CSS `transition: width var(--dur-4)`).
- A text label showing `fmt(used) / fmt(win)`; if `tokenBudget.source === 'estimated'` an additional `<span className="cm-est"> est.</span>` appears at 0.7 opacity.

#### Popover render (lines 93–126)

The popover is portal'd to `document.body` via `createPortal` so it is never clipped by the chat input's overflow or z-index hierarchy. It is only mounted when `open && mounted && pos` are all truthy (guards against SSR and the brief pre-measurement window).

Structure:
1. **Header row** — `"Context window"` title + raw counts `"3,300 / 128,000 (3%)"` (full `toLocaleString()` integers here, unlike the pill's `fmt()` abbreviation).
2. **Stacked bar** — a full-width 6 px horizontal bar; each category becomes a `<span>` with `width: pct%` and its category colour. Categories with `pct < 0.4` are omitted (would be invisible sub-pixel slivers).
3. **Row list** — 4-column CSS grid per row: coloured 8 × 8 px dot · label · abbreviated value · percentage to one decimal. The `free` row is rendered with `cm-row--muted` styling.
4. **Footer note** — either `"Counts are estimated"` or `"Exact counts · Mistral tokenizer"` depending on `tokenBudget.source`.

---

## Data in → Data out

### Input prop shape

```js
tokenBudget = {
  used:   3300,          // integer — total tokens the next request would consume
  window: 128000,        // integer — model context window size
  source: 'estimated'    // 'estimated' | 'mistral-tekken'
  breakdown: {
    system:             1400,   // COT + ANSWER system prompts
    thread_messages:    1500,   // message turn content + 4-token role overhead each
    thread_context:      200,   // investigation memory injected as follow-up context
    tool_results:        100,   // currently always 0 in the backend
    output_reserved:     100,   // ANSWER_MAX_TOKENS constant
    autocompact_buffer:    0,   // reserved for future autocompact
  },
}
```

This shape is defined by `build_token_budget()` in `server.py` and matches the `MOCK_TOKEN_BUDGET` constant exactly.

### Output (rendered UI only — no writes)

- **Collapsed state**: a 28 px pill with a 44 px mini-bar + `"3.3k / 128k"` label, coloured by usage band.
- **Expanded state**: a 320–380 px popover (portal'd to `document.body`) above the pill containing the full stacked-bar breakdown + per-category row list + source footnote.
- No return value, no callbacks, no side effects outside DOM events.

---

## The moat

**Honest accounting of investigation memory cost.** The `thread_context` slice in the breakdown is specifically the `_inv_memory_text(message.investigation)` contribution — the [MEASURED NUMBERS], [EVIDENCE FRAME], stage digests, and telemetry that the backend injects as follow-up context for every prior investigation in the thread. This is a non-obvious, Atmos-specific cost that a generic chat UI would omit entirely. By surfacing it in the meter, the product makes the otherwise-invisible investigation-memory overhead legible: a user can see their context rising after a deep investigation and understand why.

**Real tokenizer, not a guess.** Most products display character-divided-by-4 estimates. Atmos lazily loads the actual `mistral-common` tekken tokenizer — the same BPE the `mistral-small-2506` / `mistral-medium-2505` / `ministral-3b-2512` models use — so the number in the meter is the same number the model API enforces. The `"est."` badge appears only when the tokenizer is unavailable, making the distinction explicit rather than silently degraded.

**Context pressure = investigation-depth signal.** Because the meter refreshes after every message-list change (`useEffect` on `messages.length` and `currentConvId`), a PM can directly see the cost of leaving a large investigation in context versus starting a fresh thread. This directly connects to the product's cost-principle (cheap bulk, LLM only on the hard part): the meter makes context cost visible so users can manage it intentionally.

**Portal-based popover avoids clipping.** The `createPortal(…, document.body)` placement, combined with the `bottom`-anchored repositioning on scroll and resize, means the detail popover is never hidden by the chat input's scroll container or stacking context. This is a polish detail that prevents a common failure mode in constrained chat UIs.

**Known limitation.** `tool_results` is currently always `0` in `build_token_budget` (the backend sets it explicitly but never populates it from real tool call payloads). The `autocompact_buffer` category is similarly always `0`. Both slots are reserved in the schema for future use.

---

## Website angle

- **"Know your context, not just your message count."** Most AI tools show you nothing about context pressure. Atmos shows a live breakdown: system prompt, conversation, investigation memory, and output reservation — all exact, using the real Mistral tokenizer, not an estimate. Screenshot the pill turning amber as an investigation grows deep.
- **"Investigation memory is real token cost — we show you exactly what it costs."** When Atmos injects the [MEASURED NUMBERS] and [EVIDENCE FRAME] from a prior investigation into a follow-up, that costs tokens. The memory slice in the context meter makes this visible, giving PMs direct feedback on when to start a fresh thread versus continuing.
- **"Colour-coded health at a glance."** Normal (blue) → warning at 70 % (amber) → danger at 85 % (red). No configuration needed; the thresholds are baked in and the pill changes state in real time as the conversation grows.
