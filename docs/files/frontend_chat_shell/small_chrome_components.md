# WelcomeScreen · InvSpinner · AtmosThinkingMark · AtmosphorLogo — Chat shell chrome and brand primitives

**Location:** `frontend/components/WelcomeScreen.js` · `frontend/components/InvSpinner.js` · `frontend/components/AtmosThinkingMark.js` · `frontend/components/AtmosphorLogo.js` · Subsystem: Frontend · Chat Shell Chrome · ~17 + 23 + 62 + 32 lines · **Next.js 15 frontend** (React 19 client components; no backend involvement)

---

## What it is

These four files are the brand identity and ambient-state layer of the Atmosphor chat shell. `AtmosphorLogo` renders the wordmark and icon-crop variants used across every section of the app. `WelcomeScreen` is the new-chat landing state — the empty canvas before a user has typed anything, anchored by the wordmark and a single orienting subtitle. `InvSpinner` is a size-parametric Apple-style loading ring used at every point in the UI where an async operation is in progress. `AtmosThinkingMark` is a more expressive, brand-faithful animated mark — an inline SVG recreation of the Atmosphor "A" logo with streaming signal-lines — used specifically while the RJR investigator is running.

---

## Where it sits

### `AtmosphorLogo`
Imported by:
- `WelcomeScreen.js` — renders `AtmosphorLogo` at `height=42` as the new-chat hero
- `MasterPanel.js` — renders `AtmosphorLogo` at `height=26` in the persistent left-rail brand slot

Not imported by any backend module; no DB tables or API endpoints involved. Props-only, no internal state.

### `WelcomeScreen`
Imported exclusively by `frontend/app/page.js` (the root chat shell). It is rendered when `hasContent` is `false`:

```js
const hasContent = messages.length > 0 || isThinking || isStreaming || isPaused || !!liveInv || !!liveViz;
```

As soon as a message is sent or an investigation starts, `hasContent` flips to `true`, `WelcomeScreen` unmounts, and the full `chat-scroll-wrapper` takes its place. `WelcomeScreen` composes `AtmosphorLogo` internally.

### `InvSpinner`
Imported and used at every async wait point in the UI:
- `Investigation.js` — stage icon slot while a stage is running; node-detail loading; viz-build loading; live-rail spinner while jury is running (4 distinct call sites, sizes 12–13px)
- `InvestigationViz.js` — graph-loading overlay
- `viz/EvidenceGraph.js` — evidence-mapping loading overlay

No upstream state of its own — it is always decorative (`aria-hidden="true"`) and the parent label carries accessible meaning.

### `AtmosThinkingMark` / `ThinkingBar`
- `AtmosThinkingMark` imported by `Investigation.js`, rendered in the investigation toggle button header alongside the live elapsed-time counter (`size=16, className="inv-thinking-mark"`).
- `ThinkingBar` is exported but not currently wired into any other source file in this codebase; it exists as a ready-to-use slim status strip (mark + shimmering label) for placement above the composer in future or alternate flows.

---

## Code walkthrough

### `AtmosphorLogo.js`

#### `AtmosphorLogo({ height = 28, className = '' })`
Renders an `<img>` pointing to `/atmosphor-logo-trim.png` (the full wordmark, dark-on-transparent). `height` is applied inline; `width: 'auto'` preserves the natural aspect ratio. A global CSS rule inverts it for the dark theme. `className` is forwarded so callers can add positioning utilities.

```js
export function AtmosphorLogo({ height = 28, className = '' }) {
  return (
    <img
      src="/atmosphor-logo-trim.png"
      alt="Atmosphor"
      className={`atmosphor-logo ${className}`.trim()}
      style={{ height, width: 'auto', display: 'block' }}
    />
  );
}
```

#### `AtmosphorMark({ size = 24, className = '' })`
Renders the icon-only crop of the full wordmark PNG by constraining a wrapper `<span>` to `width: size, height: size, overflow: 'hidden'` and placing the same full-width logo image inside with `objectFit: 'cover'` and `objectPosition: 'left center'`. This crops the image to the leading "A" glyph without requiring a separate asset. `flexShrink: 0` prevents the mark from collapsing in flex rows.

```js
<img
  src="/atmosphor-logo.png"
  style={{ height: size, width: 'auto', objectFit: 'cover', objectPosition: 'left center', maxWidth: 'none' }}
/>
```

Both exports default to `AtmosphorLogo`.

---

### `WelcomeScreen.js`

#### `WelcomeScreen()` (default export)
Zero-state component. No props, no internal state. Renders a single `div.welcome-head` containing:
1. `div.welcome-logo.welcome-logo--wordmark` wrapping `<AtmosphorLogo height={42} />` — the primary hero mark
2. `p.welcome-sub` with the static string `"Investigate your workspace data"`

Both elements animate in via a shared CSS keyframe (`welcomeTitle`, defined in `WelcomeScreen.css`, applied at 40ms and 120ms delays respectively) — a stagger-fade that gives the landing a composed arrival rather than an immediate pop.

The CSS also defines `.welcome-content`, `.welcome-prompts`, `.welcome-prompt`, and associated hover/focus states for an earlier version of the screen that included suggestion cards. Those classes are not referenced in the current JS — the comment in the source explicitly notes "No example prompts, by design." The CSS infrastructure for future prompt cards is present but dormant.

---

### `InvSpinner.js`

#### `InvSpinner({ size = 13, className = '' })` (default export)
Renders a single `<span>` styled as a spinning ring. Three implementation details are notable:

**Border-width as size-relative inline style:**
```js
const bw = Math.min(2.5, Math.max(1.6, Math.round((size / 7) * 10) / 10));
```
At `size=13` (default), `13/7 ≈ 1.857`, rounded to one decimal = `1.9px`. At `size=14`, `2.0px`. The `min(2.5, max(1.6, …))` clamp ensures the arc never reads as thick at small sizes (cap 2.5px) and never vanishes as a subpixel hairline (floor 1.6px). Border-width is intentionally NOT set in the CSS so it can never conflict with the inline value.

**Dual-tone track via border-color:**
```css
border-color: var(--hairline-strong);   /* full ring track */
border-top-color: var(--accent);        /* one arc = forward motion */
```
The ring track reads as a faint guide; the accent-colored top border reads as the moving arc.

**Animation — no transform on entrance:**
```css
animation:
  spin 0.72s var(--ease) infinite,
  inv-spin-in var(--dur-2) var(--ease-out) both;
```
`inv-spin-in` is an opacity-only fade (`from: opacity 0; to: opacity 1`). Deliberately no `transform` in the entrance animation — the spin already owns the `transform` channel, and compositing both would cause a jank or cancellation on first paint.

**Reduced-motion guard:**
```css
@media (prefers-reduced-motion: reduce) {
  .inv-spinner-ring {
    animation: spin 1.1s linear infinite !important;
  }
}
```
Keeps the ring rotating (so "something is happening" is still communicated) but at a slower, linear rate and without the entrance transition.

The element is `aria-hidden="true"` with `role="presentation"` — purely decorative; the adjacent label text carries the accessible meaning.

---

### `AtmosThinkingMark.js`

#### `AtmosThinkingMark({ size = 20, className = '' })`
An inline SVG at a `48×48` viewBox, scaled to `size` via width/height attributes. `aria-hidden="true"` — decorative.

**SVG structure:**

1. **`<linearGradient id="atmosAFade">`** — vertical gradient (y1=7 → y2=42, i.e., the full height of the A glyph in viewBox units). Uses the `.atmos-ink-stop` CSS class so `stop-color` resolves to `var(--ink)` — a CSS-variable trick necessary because SVG presentation attributes cannot reference CSS custom properties directly. The gradient holds `stopOpacity: 1` through 72% of the glyph height, then fades to `0.62` at the base, replicating the subtle bottom-fade of the physical logo.

2. **`<linearGradient id="atmosLineFade">` + `<mask id="atmosLineMask">`** — a horizontal dissolve mask. The gradient runs `0→opaque at 22%→opaque at 78%→transparent`, making the signal lines fade in and out at the horizontal edges. This gives the impression that the lines are flowing through the letter rather than being clipped by it.

3. **`<path className="atmos-a-glyph">`** — the brand A: `M12 40 L21 9 L27 9 L36 40`. A flat-apex triangle with two vertical legs. `stroke: url(#atmosAFade)`, `stroke-width: 6.2`, `stroke-linejoin: miter`, `stroke-linecap: butt`, `stroke-miterlimit: 6`. Animates in with a simple opacity fade (`atmos-a-in`, duration `var(--dur-3)`).

4. **`<g className="atmos-a-lines" mask="url(#atmosLineMask)">`** — two horizontal lines through the crossbar zone:
   - Line 1: `y1=27 y2=27` (at the crossbar), `stroke-width: 3.4`, `opacity: 1`, `stroke-dasharray: 7 5`
   - Line 2: `y1=34.5 y2=34.5` (below crossbar), `stroke-width: 2.6`, `opacity: 0.68`, `animation-direction: reverse`, duration 1.75s vs 1.15s

   Both lines use `atmos-a-stream`:
   ```css
   @keyframes atmos-a-stream {
     from { stroke-dashoffset: 0; }
     to   { stroke-dashoffset: -24; }
   }
   ```
   `-24` equals `2 × 12px` (the dash period = dash 7 + gap 5 = 12px). This is the exact period needed for a seamless loop — the dash pattern arrives back at its starting configuration at `offset -24`. The two lines animate at different speeds (1.15s vs 1.75s) and in opposite directions, creating a subtle parallax "transmitting" effect.

5. `stroke: var(--accent)` on both lines — signal lines use the brand accent color, distinct from the ink-colored A glyph, reinforcing the brand visual language.

**Reduced-motion guard:**
```css
@media (prefers-reduced-motion: reduce) {
  .atmos-a-glyph { animation: none; opacity: 1; }
  .atmos-a-line  { animation: none; }
  .thinking-bar  { animation: none; }
  .thinking-bar-label { animation: none; background: none; -webkit-text-fill-color: currentColor; }
}
```
All animations are disabled. The A glyph is shown solid. The signal lines are shown static (as two horizontal dashes crossing the A — still recognizable as the brand mark). The shimmer text reverts to plain `var(--ink-3)` color.

#### `ThinkingBar({ active, label = 'Thinking…' })`
A slim status strip intended for display above the composer while the model is working.

- **Guard:** `if (!active) return null` — completely unmounts when not active; no layout space consumed.
- **Structure:** `div.thinking-bar[role="status"][aria-live="polite"]` containing `<AtmosThinkingMark size={16} />` and `span.thinking-bar-label`.
- **Label animation:** The label text uses a CSS shimmer sweep via `background-clip: text` with a 220%-wide gradient:
  ```css
  background: linear-gradient(100deg, var(--ink-3) 38%, var(--accent) 50%, var(--ink-3) 62%);
  background-size: 220% 100%;
  animation: thinking-bar-shimmer 2.6s var(--ease) infinite;
  ```
  The keyframes sweep `background-position` from `220% 0` to `-120% 0` — a full pass of the accent highlight across the text over 2.6 seconds.
- **Strip entrance:** `thinking-bar-in` keyframe slides in 4px from below and fades in (`from: opacity 0; transform: translateY(4px); to: opacity 1; transform: none`).
- **`aria-live="polite"`** — screen readers will announce the label text change when the bar appears, without interrupting the current announcement.

---

## Data in → Data out

| Component | Inputs (props) | Outputs (rendered) |
|---|---|---|
| `AtmosphorLogo` | `height: number` (default 28) · `className: string` | `<img>` tag referencing `/atmosphor-logo-trim.png` at given height |
| `AtmosphorMark` | `size: number` (default 24) · `className: string` | `<span>` crop-wrapper + `<img>` referencing `/atmosphor-logo.png` showing only the "A" glyph |
| `WelcomeScreen` | none | `div.welcome-head` with `AtmosphorLogo(height=42)` + subtitle paragraph |
| `InvSpinner` | `size: number` (default 13) · `className: string` | `<span>` ring element; inline `borderWidth` derived from `size` |
| `AtmosThinkingMark` | `size: number` (default 20) · `className: string` | Inline `<svg>` with animated A glyph + streaming signal-lines |
| `ThinkingBar` | `active: boolean` · `label: string` (default `"Thinking…"`) | `div.thinking-bar` with `AtmosThinkingMark(size=16)` + shimmer label text, or `null` if `!active` |

No component reads from or writes to any ArcadeDB table, API endpoint, or external state. All data flow is React props only.

---

## The moat

These components are not functionally complex, but they encode several deliberate decisions that matter for a product whose core claim is trustworthy AI reasoning:

**Brand-coherent "AI is thinking" communication.** The `AtmosThinkingMark` is not a generic spinner or a third-party skeleton loader — it reconstructs the Atmosphor A logo in inline SVG with the product's own "signal-line" visual language. When the investigator is running (a 45–60 second operation traversing a knowledge graph, running a jury swarm, and synthesizing a case file), the user sees the brand itself animating — not a loading indicator borrowed from a UI kit. This is the difference between "the app is loading" and "your AI investigator is working." The signal-lines streaming through the crossbar zone directly reference the product's data-flow metaphor (signals flowing through the brain).

**`InvSpinner` precision prevents visual degradation.** The size-relative border-width formula (`size / 7`, clamped 1.6–2.5px) ensures the ring reads as optically thin at 12–13px (the dominant size in the investigation timeline) without becoming a subpixel hairline. A fixed-width spinner at 12px would look broken; a naive `border: 2px solid` at 12px would look chunky. The inline override pattern (`borderWidth` set inline, explicitly NOT in CSS) prevents the base CSS from ever fighting the derived value.

**Accessibility is not an afterthought.** Every spinner and animation element is `aria-hidden="true"` with `role="presentation"` — screen readers never encounter orphan spinner elements. `ThinkingBar` uses `aria-live="polite"` so its label is announced on appearance without interruption. Every animated element has a `prefers-reduced-motion` guard — the spinner slows down but remains informative; the thinking mark holds static but stays recognizable as the brand mark; the shimmer text falls back to plain color.

**`WelcomeScreen` establishes product identity without noise.** The deliberate absence of example prompt cards (the CSS infrastructure exists but the JS renders none, "by design" per the comment) means the first thing a PM sees is the brand name and the single orienting claim — "Investigate your workspace data" — with an open composer. There are no sample questions to anchor the user's mental model of what the tool does. This is a product decision: Atmosphor does not pre-filter the question space.

**CSS theming via tokens, never hardcoded values.** Every color reference in all four CSS files uses design tokens (`var(--ink)`, `var(--accent)`, `var(--hairline-strong)`, `var(--ink-3)`) rather than hex values. The `atmos-ink-stop` class bridges CSS variables into SVG gradient `stop-color` — a non-obvious trick required because SVG presentation attributes cannot read CSS custom properties. This makes the entire chrome subsystem automatically correct in both dark and light themes with zero conditional rendering.

---

## Website angle

- **"Every second of a 60-second AI investigation, you know the brain is working."** The Atmosphor A with live streaming signal-lines — not a generic spinner — is visible throughout the RJR algorithm stages. The visual language is the product's data-flow metaphor made literal: signals flowing through the brand mark.
- **"Built for trust, down to the loading state."** Accessibility (aria-hidden, aria-live, prefers-reduced-motion), size-precise rendering, and brand-coherent waiting states signal that this is a production-grade tool, not a prototype. The same care that goes into the hallucination firewall goes into the chrome.
- **"One design system, 18 integrations."** All theme tokens resolve automatically in dark and light modes across every component; the brand mark appears identically whether viewed in the chat shell, the KG explorer, or the integrations panel — a consistent visual identity that reinforces the cross-tool nature of the product.
