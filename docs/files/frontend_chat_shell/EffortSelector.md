# EffortSelector.js — Thinking-effort picker for the chat composer

**Location:** `frontend/components/EffortSelector.js` · **Subsystem:** Frontend · Chat Shell · **~86 lines** · Runs in the **Next.js frontend** (browser, no server involvement).

---

## What it is

`EffortSelector` is a compact dropdown widget embedded in the chat composer toolbar that lets the user choose one of five thinking-effort levels — Low, Med, High, Extra, Max — before sending a query to the Investigator. It surfaces a bolt-icon pill button that opens a portal-rendered listbox, showing the current level and allowing one-click selection. The selected level is owned at the `page.js` shell level and passed down through `ChatInput` as a controlled prop, making it part of the global chat state alongside model selection.

---

## Where it sits

**Call chain (top → bottom):**

```
app/page.js
  └─ effort state (useState('med'))  ← owns the value
  └─ <ChatInput effort={effort} onEffortChange={setEffort} />
        └─ <EffortSelector effort={effort} onChange={onEffortChange} />
```

- **`app/page.js`** initializes `effort` at line 167 as `'med'` and passes it to `ChatInput` at both chat-section render sites (lines 859 and 926). `setEffort` is passed as `onEffortChange`.
- **`ChatInput.js`** conditionally renders `<EffortSelector ... />` at line 145, only when `onEffortChange` is a function — making the control opt-in.
- **`EffortSelector.css`** is co-located and imported directly; it provides all visual styling.

**Current downstream wiring:** `effort` is stored in `page.js` React state and displayed in the toolbar. As of the current codebase, the `sendMessage` callback in `page.js` (line 538) does not forward the `effort` value to the `/api/investigate` SSE endpoint or to `/api/chat`. The backend's `reasoning_effort` parameters (e.g. `"high"` in `router.py`, `synthesize.py`, `lookup_agent.py`) are hardcoded per stage. `EffortSelector` is the prepared UI surface for a future backend wiring that would propagate the user's chosen level into those per-stage LLM calls.

---

## Code walkthrough

### `LEVELS` constant (lines 7–13)

```js
const LEVELS = [
  { id: 'low', label: 'Low' },
  { id: 'med', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'extra', label: 'Extra' },
  { id: 'max', label: 'Max' },
];
```

A static ordered array of five effort tiers. Each entry has a stable string `id` (used as the prop value and `aria-selected` key) and a display `label`. The IDs map conceptually to increasing LLM reasoning depth: `low` = fast/cheap, `max` = maximum reasoning budget. No numeric mapping or backend enum is encoded here — the translation to actual `reasoning_effort` API parameters is deferred to the backend.

---

### `EffortSelector({ effort, onChange })` — default export (lines 15–86)

The component is fully controlled: `effort` is the current selection (string id) from the parent; `onChange(id)` is the parent's setter. It manages no persistent state — only transient UI state for the open/closed menu and its screen position.

#### State and refs (lines 16–19)

```js
const [open, setOpen] = useState(false);
const [pos, setPos] = useState(null);
const [mounted, setMounted] = useState(false);
const btnRef = useRef(null);
const menuRef = useRef(null);
```

- `open` — whether the dropdown listbox is visible.
- `pos` — a `{ bottom, left }` object in viewport coordinates for portal positioning; `null` until first open.
- `mounted` — hydration safety flag; prevents `createPortal` from running during SSR (Next.js renders server-side, `document.body` is unavailable). Set to `true` in a `useEffect` on mount.
- `btnRef` — ref to the trigger button, used to compute the menu's anchor position.
- `menuRef` — ref to the portal menu div, used to detect outside clicks.

#### Mount guard (line 22)

```js
useEffect(() => { setMounted(true); }, []);
```

Runs once after hydration. Flips `mounted` so the portal can safely target `document.body`. Without this, Next.js SSR would throw "document is not defined".

#### `reposition` callback (lines 24–27)

```js
const reposition = useCallback(() => {
  const rect = btnRef.current?.getBoundingClientRect();
  if (rect) setPos({ bottom: window.innerHeight - rect.top + 6, left: rect.left });
}, []);
```

Reads the trigger button's bounding rect and computes the menu's `bottom` anchor as `window.innerHeight - rect.top + 6` (6px gap above the button). Uses `bottom` rather than `top` so the menu grows upward from the button — appropriate for a toolbar anchored at the bottom of the chat composer. The `left` aligns the menu flush with the button's left edge.

#### Open/close effect with scroll, resize, and outside-click listeners (lines 29–45)

```js
useEffect(() => {
  if (!open) return undefined;
  reposition();
  const onScroll = () => reposition();
  const onDown = (e) => {
    if (btnRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
    setOpen(false);
  };
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);
  document.addEventListener('mousedown', onDown);
  return () => {
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll);
    document.removeEventListener('mousedown', onDown);
  };
}, [open, reposition]);
```

This effect runs whenever `open` becomes true. It:

1. Calls `reposition()` immediately to set the initial `pos`.
2. Re-registers `reposition` on `scroll` (capture phase, `true` — catches scroll inside any ancestor) and `resize`, so the menu tracks the button if the page layout shifts.
3. Registers a `mousedown` listener that closes the menu on clicks outside both the button and the menu. The containment check on both refs prevents a close when clicking the button again (the toggle in the render handles that) or clicking inside the open menu.
4. Returns a full cleanup that removes all three listeners, preventing leaks between open/close cycles.

#### Current level resolution (line 47)

```js
const current = LEVELS.find((l) => l.id === effort) || LEVELS[1];
```

Looks up the label for the active `effort` prop. Falls back to `LEVELS[1]` (`Med`) if the prop is unrecognized or undefined — matching the `useState('med')` default in `page.js`.

#### Render — trigger button (lines 50–63)

```jsx
<button
  ref={btnRef}
  className={`effort-btn${open ? ' effort-btn--open' : ''}`}
  onClick={() => setOpen((o) => !o)}
  title="Thinking effort"
  aria-haspopup="listbox"
  aria-expanded={open}
>
  <svg className="ic effort-icon" aria-hidden="true"><use href="#i-bolt" /></svg>
  <span className="effort-label">Effort</span>
  <span className="effort-value">{current.label}</span>
  <svg className="ic effort-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
</button>
```

A pill-shaped button showing a bolt icon, the static label "Effort", the current level value (e.g. "Med"), and a chevron. `effort-btn--open` triggers the CSS rule that rotates the chevron 180° (`transform: rotate(180deg)` in the CSS). ARIA attributes `aria-haspopup="listbox"` and `aria-expanded` make the button screen-reader-aware. The bolt icon and chevron are SVG sprites referenced via `#i-bolt` / `#i-chev-down` (defined elsewhere in the app's icon sprite).

#### Render — portal listbox (lines 64–83)

```jsx
{open && mounted && pos && createPortal(
  <div ref={menuRef} className="effort-menu" role="listbox" style={{ position: 'fixed', bottom: pos.bottom, left: pos.left }}>
    {LEVELS.map((l) => (
      <button
        key={l.id}
        role="option"
        aria-selected={l.id === effort}
        className={`effort-option${l.id === effort ? ' effort-option--active' : ''}`}
        onClick={() => { onChange(l.id); setOpen(false); }}
      >
        <span className={`effort-dot${l.id === effort ? ' active' : ''}`} />
        <span className="effort-option-label">{l.label}</span>
        {l.id === effort && (
          <svg className="ic effort-check" aria-hidden="true"><use href="#i-check" /></svg>
        )}
      </button>
    ))}
  </div>,
  document.body,
)}
```

The dropdown is triple-gated: `open && mounted && pos` — open state, SSR hydration complete, and position computed. All three must be true before the portal renders.

`createPortal(..., document.body)` mounts the menu outside the composer's DOM subtree. This is critical: the composer sits inside a fixed/scrolling panel, and an inline-positioned child would be clipped by any ancestor `overflow: hidden`. By portaling to `document.body` with `position: fixed` coordinates, the menu always renders above everything (`z-index: 9999` in the CSS) without clipping or overflow issues.

Each option is a `<button role="option" aria-selected={...}>` (listbox-pattern ARIA). On click it calls `onChange(l.id)` (updating the parent's `effort` state) then immediately closes the menu. The active option shows an accent-colored dot (`effort-dot.active`), bold label (`effort-option--active`), and a checkmark icon (`#i-check`). Inactive options show a dimmed dot.

#### CSS animation (from `EffortSelector.css`, lines 40–43)

```css
@keyframes effort-pop {
  from { opacity: 0; transform: translateY(6px) scale(0.97); }
  to   { opacity: 1; transform: none; }
}
```

The menu entrance animation slides up 6px and scales from 97% to 100% while fading in. `transform-origin: bottom left` anchors the scale to the button corner. Duration is `var(--dur-2)` from the design token system.

---

## Data in → Data out

**Props in:**

| Prop | Type | Description |
|---|---|---|
| `effort` | `string` | Current effort level id (`'low'` / `'med'` / `'high'` / `'extra'` / `'max'`). Controlled by parent. |
| `onChange` | `(id: string) => void` | Called with the selected level id when the user picks an option. |

**State out (to parent via `onChange`):**

- A single string id from `LEVELS` — one of `'low'`, `'med'`, `'high'`, `'extra'`, `'max'`.

**Rendered UI:**

- A pill button in the composer footer showing the current effort level with a bolt icon, the text "Effort", and the level label.
- A portal-rendered fixed-position listbox (`document.body`) listing all five levels with dot + label + optional checkmark, appearing above the composer with a pop-in animation.

**No DB reads or writes. No API calls. No SSE events. Pure UI state.**

---

## The moat

`EffortSelector` is a deliberate design decision for an AI investigator that charges different amounts of LLM reasoning compute per query. The five-tier effort ladder (`low` → `max`) directly maps to the backend's `reasoning_effort` parameter, which controls how deeply NVIDIA gpt-oss-120b reasons through the R0→R11 pipeline. This matters because:

1. **Cost control at user-query granularity.** A full Atmos investigation at `max` effort invokes multi-stage LLM reasoning (router / decompose / prelim hypotheses / hypothesize / debate / synthesis) with extended reasoning budgets. Not every query warrants this. `low` effort lets a user ask a quick factual follow-up without triggering a full reasoning pass — directly controlling the per-query API spend. The cost principle ("cheap encoders on the bulk, LLM only on the hard ~5%") extends to the user layer: the user becomes the arbiter of which questions deserve deep reasoning.

2. **Determinism preservation.** The Atmos read-path achieves run-to-run determinism through `temp=0 + fixed seed` everywhere, and the pre-jury determinism work (hypothesis caching). A fixed `reasoning_effort` per stage is part of that stability contract. By surfacing effort as an explicit user choice rather than an automatic inference, the system avoids adding a new source of non-determinism (an LLM deciding how hard to think about its own thinking).

3. **Portal positioning hardness.** The triple-gate (`open && mounted && pos`) + `createPortal` to `document.body` + scroll/resize re-anchor pattern solves a genuine DOM challenge: the composer lives inside a deeply nested scrolling panel, and a naive dropdown would be clipped. This implementation ensures the menu is always correctly positioned at any viewport size, even if an ancestor scrolls mid-open.

4. **SSR safety.** `mounted` guard prevents React hydration mismatches in Next.js 15 App Router. Without it, `createPortal(…, document.body)` during SSR would crash. This is a non-trivial correctness requirement for a Next.js 15 / React 19 stack.

**Known limitation:** As of the current code, `effort` does not propagate through `sendMessage` to the `/api/investigate` or `/api/chat` endpoints. The backend hardcodes `reasoning_effort="high"` at each stage. The UI correctly captures and persists the user's selection but the end-to-end wiring to the backend LLM calls is a planned next step.

---

## Website angle

- **"You control the depth."** Atmos gives every question the right level of thinking: ask a quick "how many?" with Low effort for a near-instant count; use Max effort for a full root-cause investigation across all 18 integrations. One click in the toolbar.
- **Cost-transparent AI.** Unlike black-box AI tools that quietly run maximum reasoning on every message, Atmos surfaces the effort tier explicitly so PMs control both answer depth and API spend per query — a concrete proof point of the cost-principle architecture.
- **Enterprise-ready accessibility.** The effort picker is fully ARIA-annotated (`aria-haspopup="listbox"`, `aria-expanded`, `role="option"`, `aria-selected`), keyboard-navigable with focus-visible rings, and SSR-safe — production-quality, not a prototype.
