# Component CSS Suite — Premium design system and theming layer for the Atmos investigator UI

**Location:** `frontend/components/` (GraphPage.css, Investigation.css, Message.css, IntegrationsPage.css, integrations/integrations.css, report/report.css, Sidebar.css, ChatInput.css) · **Subsystem:** Frontend · Design System & Theming · **Total:** ~2,874 lines across 8 files · **Runtime:** Next.js 15 frontend (browser), statically bundled — no server process involved.

---

## What it is

These eight CSS files form the complete visual identity of the Atmos product UI. They are not standalone stylesheets: every selector consumes only CSS custom properties defined in `design-system.css` (the global token layer), so the entire UI switches between a precise dark palette and a precise light palette by toggling `[data-theme="dark"]` on the `<html>` element — zero per-component conditionals needed in most files. Together they cover the five interactive surfaces a PM sees: the conversation sidebar and composer, the live AI investigation timeline, the cited case-file report, the react-force-graph KG explorer, and the Airbyte-style integration field-selection tool.

The files share an Apple-influenced design grammar: 8px spacing rhythm (`--s-*` tokens), a single accent color reserved for action/active state only, hierarchy communicated through ink opacity rather than additional colors or heavy borders, hairline (1px `--hairline`) separation instead of boxy cards, and a controlled set of keyframe animations (rise, shimmer, flow, breathe) that convey system state without decorative noise.

---

## Where it sits

**Upstream (tokens):** `frontend/app/design-system.css` defines every `--variable` consumed here — ink levels, surface colors, shadow presets, radii, spacing steps, type scale, easing curves, and duration tokens. `frontend/app/globals.css` aliases the app's legacy names onto those tokens. The component CSS files contain zero hardcoded hex values except in `integrations/integrations.css`, which explicitly overrides the palette for both themes (see below).

**Downstream (JS components):** each CSS file is imported by its paired React component:
- `GraphPage.css` → `components/GraphPage.js` (the KG explorer, react-force-graph-2d chrome)
- `Investigation.css` → `components/Investigation.js` (live RJR plan-card timeline + thinking marks); also imports `InvestigationViz.css` via `@import`
- `Message.css` → `components/Message.js` (chat message bubbles, markdown renderer, citation chips)
- `IntegrationsPage.css` → `components/IntegrationsPage.js` (pipeline run UI, integration grid, data-flow walkthrough)
- `integrations/integrations.css` → `components/integrations/IntegrationConnect.js` + `FieldSelector.js` (the Airbyte-style connect & field-selection tool)
- `report/report.css` → `components/report/ReportView.js` and all block-renderers under `components/report/blocks/`
- `Sidebar.css` → `components/Sidebar.js` (conversation list, model selector)
- `ChatInput.css` → `components/ChatInput.js` (the composer / send box)

None of these files read from or write to any backend. They have no coupling to ArcadeDB, the brain pipeline, or the FastAPI server — they are pure presentation.

---

## Code walkthrough

### design-system.css — global token layer (consumed by all eight files)

The token file is not one of the eight, but all eight files are meaningless without it, so the key facts are recorded here.

**Light mode (`:root`):** `--accent: #0066cc` is the single interactive color; all other interactive states derive from it (`--accent-bright`, `--accent-weak`, `--accent-weak-line`, `--ring`). Four ink levels (`--ink` through `--ink-4`) replace any use of additional colors for text hierarchy. Four surface levels (`--canvas`, `--parchment`, `--pearl`, `--sunken`) give depth without elevation shadows on ordinary content. Hairlines are `--hairline: #e4e4e7` (default), `--hairline-strong: #d2d2d7`, and `--hairline-soft: rgba(0,0,0,.06)`. Semantic status tokens: `--success: #1d8a4e`, `--warning: #b7791f`, `--danger: #d11b2b`, each with a `-weak` tint variant for backgrounds.

**Dark mode (`[data-theme="dark"]`):** a complete override block re-maps every surface, ink, and accent token. Notable inversions: `--canvas: #161617`, `--parchment: #1d1d1f`, `--ink: #f5f5f7`, `--accent: #2997ff`. The `color-scheme: dark` declaration lets the browser render native controls (scrollbars, form elements) in dark mode automatically.

**Motion tokens:** `--dur-1: .12s` through `--dur-4: .5s` and three named eases (`--ease`, `--ease-out`, `--ease-spring`). The global `prefers-reduced-motion: reduce` rule collapses all durations and iteration counts to near-zero, so the component-level animation declarations automatically respect accessibility without per-component guards (though a few files add their own guards for specific exceptions).

**Spacing:** an 8px base grid via `--s-1: 4px`, `--s-2: 8px`, ..., `--s-8: 64px`. Type: eleven named steps from `--t-2xs: 11px` to `--t-hero: 56px` with `--t-sm: 14px` and `--t-xs: 12px` as the primary reading sizes in the investigation/chat column.

---

### GraphPage.css (529 lines) — KG Explorer chrome

Styles three distinct surfaces: the **filter rail**, the **canvas + floating glass controls**, and the **node-detail side sheet**. The graph rendering itself (nodes, edges, colors) is owned by react-force-graph-2d in JavaScript; this file only wraps it.

**`.graph-page`** — full-viewport flex container, `overflow: hidden`, `background: var(--canvas)`. Enters with `animation: fadeIn var(--dur-3)`.

**Filter rail (`.graph-filters`, `.gf-*`):** a 264px fixed-width column with `border-right: 1px solid var(--hairline)` and `background: var(--parchment)`. Contains:

- **Stats strip (`.gf-stats`):** a single `border: 1px solid var(--hairline)` container with internal `border-left` dividers between children — one rectangle, three cells, never three nested boxes. Values use `font-feature-settings: 'tnum'` for tabular numerics. Labels are 9.5px uppercase with `letter-spacing: 0.07em`.

- **Search (`.gf-search`):** hairline well (`background: var(--canvas); border: 1px solid var(--hairline-strong)`), leading SVG icon via absolute positioning, inline clear button (`.gf-search-clear`) that appears only when there is content. Focus state: `border-color: var(--accent-bright); box-shadow: var(--ring)`. Hover: `border-color: var(--ink-4)`.

- **Checkboxes (`.gf-check`):** each row is `display: flex; align-items: center` with a color-dot indicator (`.gf-dot`), native `<input type="checkbox">` using `accent-color: var(--accent)`, and a label. Checked state shifts label from `--ink-2` to `--ink` via `input:checked ~ .gf-check-label`. The `:focus-within` rule on `.gf-check` restores a visible focus ring for keyboard users (the native checkbox is visually hidden inside the label-wrapper pattern).

- **Max-nodes slider (`.gf-range`):** native range input with `accent-color: var(--accent)`.

- **Keyboard accessibility:** an explicit block covering `.gf-search-clear:focus-visible`, `.gf-clear:focus-visible`, `.gcb-actions button:focus-visible`, `.nd-close:focus-visible`, `.nd-edge:focus-visible`, `.nd-raw summary:focus-visible` — all set `outline: none; box-shadow: var(--ring)`.

**Floating glass chrome (`.gcb-count`, `.gcb-actions button`):** the pattern used consistently across all floating controls:
```css
background: color-mix(in srgb, var(--parchment) 80%, transparent);
backdrop-filter: blur(12px) saturate(1.4);
-webkit-backdrop-filter: blur(12px) saturate(1.4);
border: 1px solid var(--hairline);
border-radius: var(--r-pill);
```
This is the glassmorphism pattern: a frosted-glass effect via `backdrop-filter` blur + saturation boost, a semi-transparent surface color using `color-mix`, and a hairline border for legibility. It is used for the node count badge, the "Fit / Refresh" action buttons, and the graph legend — all float over the canvas without obscuring graph content.

**Legend (`.graph-legend`):** same glass chrome at `blur(14px) saturate(1.4)` with `box-shadow: var(--shadow-pop)`. Enters with `animation: fadeInUp var(--dur-3)`.

**Node-detail side sheet (`.node-detail`, `.nd-*`):** slides in from the right via:
```css
@keyframes nd-slide-in {
  from { transform: translateX(12px); opacity: 0; }
  to   { transform: translateX(0); opacity: 1; }
}
```
It is `position: absolute; right: 0` over the canvas, 396px wide, `background: var(--parchment); border-left: 1px solid var(--hairline); box-shadow: var(--shadow-modal)`.

Inside the sheet: sections cascade in with staggered delays (`.nd-section:nth-child(n)` + `animation-delay: 0.02s` increments of 0.03s, up to 0.14s for the 5th child). The key→value grid (`.nd-kv`) uses `flex: row; gap: var(--s-3)` with a fixed `width: 92px` key column rendered in `var(--font-mono)` at `--t-xs`.

Edge buttons (`.nd-edge`) use `border: 1px solid transparent` that becomes `var(--hairline)` on hover — the "transparent-then-hairline" pattern that gives hover affordance without permanent visual clutter.

The raw payload toggle (`.nd-raw`) uses a `<details>` element; the summary uses `user-select: none` and a hover color transition from `--ink-3` to `--ink`. The `<pre>` uses `background: var(--sunken)` at `font-size: var(--t-2xs)` with `max-height: 320px; overflow-x: auto`.

---

### Investigation.css (405 lines) — Live RJR timeline

This is the most animation-dense file. It communicates system state through motion: which stage is active, whether the AI is reasoning, whether it is waiting, and which direction the thinking flows.

**Thinking shimmer (`.inv-thinking-live`):** the accent wave sweep used as a functional "AI is working" cue:
```css
background: linear-gradient(
  90deg,
  var(--ink-4) 0%,
  var(--accent) 46%,
  var(--accent-bright) 50%,
  var(--accent) 54%,
  var(--ink-4) 100%
);
background-size: 200% 100%;
-webkit-background-clip: text; background-clip: text;
-webkit-text-fill-color: transparent;
animation: inv-shimmer 1.5s linear infinite;
```
The `prefers-reduced-motion` guard explicitly keeps this animation running (`animation: inv-shimmer 1.5s linear infinite !important`) because it is a color shift, not a spatial movement, and removing it would remove the only "working" cue.

**Atmos waiting mark (`.inv-atmos-mark`):** a gentle float animation at 2.4s ease-in-out, alternating between `opacity: 0.5` / `translateY(0)` and `opacity: 1` / `translateY(-2px)`.

**Timeline spine (`.inv-stage::before`):** a 1px vertical line connecting stages, positioned `left: 9px; top: 23px; bottom: -2px`. The last stage has `display: none` on its pseudo-element so the spine never trails past the last item.

**Stage state progression:**
- Pending: `--ink-3`, `font-weight: 500`, shimmer-text animation on the title using a separate `inv-shimmer-text` keyframe (200% → -200% background-position on a gradient from `--ink-4` through `--ink` back to `--ink-4`)
- Running: icon color `var(--accent)`, icon breathes via `inv-icon-breathe` (scale 0.9→1.0, opacity 0.5→1.0, 1.3s ease-in-out). The spine between running and next stage becomes a downward-flowing gradient: `linear-gradient(180deg, var(--accent) 0%, var(--hairline) 60%)` animated via `inv-flow` at 1.3s linear infinite
- Done: icon `inv-icon-in` pop (scale 0.7→1.08→1.0, opacity 0→1)

**Saved vs live stagger:** the file specifically distinguishes `inv-timeline--live` (no stagger — adding latency to active stages would be perceptible) vs the non-live state (cascade: 0ms / 35ms / 70ms / 105ms / 140ms / 175ms+ for children 1–6+).

**Streaming CoT box (`.inv-cot--streaming`):** a contained `max-height: 200px; overflow-y: auto; white-space: pre-wrap` box with a subtle `rgba(127, 127, 127, 0.06)` background and `scrollbar-width: thin`. The comment explains this replaced a per-update typewriter that caused visible stutter.

**Hypothesis assessment chips (`.inv-assess`):** three semantic states: `.likely` (success-weak background, success text), `.possible` (warning-weak, warning text), `.ruled_out` (danger-weak, danger text, `text-decoration: line-through`).

**Node peek modal (`.inv-peek`):** `position: fixed; inset: 0; background: rgba(0,0,0,.45)` backdrop with a centered `.inv-peek-card` (`background: var(--pearl); border-radius: var(--r-lg); box-shadow: var(--shadow-modal); max-height: 70vh; overflow: auto`).

**Visualization build shimmer label (`.inv-viz-build-label`):** a moving gradient shimmer while the post-answer KG chart-building is live; the animation is cleared (`animation: none; -webkit-text-fill-color: currentColor`) when saved.

**Citation chip (`.inv-cite`):** `background: var(--accent-weak); color: var(--accent)` with a monospace font, `border-radius: var(--r-xs)`. On hover, inverts to `background: var(--accent); color: #fff`.

---

### Message.css (352 lines) — Chat message bubbles and markdown renderer

**Layout:** `.message-wrapper` uses `animation: fadeUp var(--dur-3)` as messages enter. `.message-row` is constrained to `max-width: 680px`. User messages use `flex-direction: row-reverse` to right-align; AI messages are transparent with no padding-top.

**User bubble (`.message-bubble--user`):** `background: var(--color-bg-user-msg); border: 1px solid var(--hairline)` with asymmetric border-radius `var(--r-lg) var(--r-lg) var(--r-xs) var(--r-lg)` (chat bubble shape: sharp bottom-right corner). Constrained to `max-width: 76%`.

**Streaming cursor (`.streaming-cursor`):** 2px wide, `height: 1.05em`, `background: var(--accent)`, `animation: cursorBlink 0.85s var(--ease) infinite`. While streaming, `.message-content--streaming` has `min-height: 1.7em` to prevent layout jump as first tokens arrive.

**Markdown element styles (`.md-*`):** a complete inline markdown renderer vocabulary consumed by Message.js's markdown parser:
- Paragraphs (`.md-p`): `margin: 0 0 var(--s-2)`, last-child margin removed
- Headings: `.md-h1` at `--t-lead`, `.md-h2` at `--t-body`, `.md-h3` at `--t-sm`, all with tracking `-0.02em` / `-0.014em` / `-0.01em` respectively
- Lists: `display: flex; flex-direction: column; gap: var(--s-1)` (no default browser list-style gap)
- Blockquote: `border-left: 2px solid var(--hairline-strong); color: var(--ink-2)`
- Link: `color: var(--accent)`, underline via `border-bottom: 1px solid transparent` that appears on hover (avoids the default underline at small sizes)
- Inline code: `background: var(--sunken); border: 1px solid var(--hairline); border-radius: var(--r-xs); font-size: 0.86em`

**Tables (`.md-table-wrap`, `.md-table`):** wrapped in a horizontally scrollable container (`overflow-x: auto; border: 1px solid var(--hairline); border-radius: var(--r-md); background: var(--pearl)`). Headers: `background: var(--parchment)`, uppercase label treatment at `--t-2xs`, `border-bottom: 1px solid var(--hairline-strong)`. Rows: `transition: background var(--transition-fast)` with a hover state using `var(--color-bg-hover)`.

**Citation chips (`.md-citation`):** monospace font, `background: var(--accent-weak); color: var(--accent); border: 1px solid var(--accent-weak-line)`. The `--clickable` variant adds `cursor: pointer` and a `transform: translateY(-1px)` lift on hover.

**Action row (`.message-actions`):** rendered invisible by default (`opacity: 0; visibility: hidden`) and revealed on `.message-wrapper--ai:hover` or `.message-actions--visible`. Uses `transition: opacity var(--transition-fast), visibility 0s linear var(--dur-1)` to delay the visibility hidden state (so the element fully fades before being removed from tab order).

**Copy success animation (`.copy-check`):** `animation: checkPop var(--dur-3) var(--ease-spring) both` — the spring ease gives the checkmark a slight overshoot.

---

### IntegrationsPage.css (278 lines) — Pipeline run UI and integration grid

**Hero section (`.intg-hero`):** `animation: fadeUp var(--dur-3)`. The eyebrow label (`.intg-hero-eyebrow`) uses `color: var(--accent); font-size: var(--t-2xs); text-transform: uppercase; letter-spacing: 0.07em` — the standard "small caps accent" treatment used across all page headers. Title at `--t-title` (28px) with `letter-spacing: -0.03em; line-height: 1.1`.

**Run button (`.intg-run-btn`):** solid accent fill, `height: 38px`, `box-shadow: 0 1px 2px rgba(0,0,0,0.18)`. Hover lifts with `transform: translateY(-1px); box-shadow: var(--shadow-pop); background: var(--accent-bright)`. Active: `transform: translateY(0) scale(0.98)`. Running state: `opacity: 0.62; cursor: not-allowed`.

**Spinner (`.intg-spinner`):** a CSS-only spinner using `border-radius: 50%; border: 2px solid rgba(255,255,255,0.32); border-top-color: #fff; animation: spin 0.7s linear infinite`. The white color is intentional — used inside the accent-filled run button.

**Stats strip (`.intg-stats`):** `display: grid; grid-template-columns: repeat(4, 1fr)` with `overflow: hidden` at the container level and `border-left: 1px solid var(--hairline)` on each child except the first. This is the same "one rectangle, internal dividers" pattern as in GraphPage.css. The accent variant (`.intg-stat--accent`) colors the value with `var(--accent)`.

**Pipeline stage states (`.intg-stage--*`):**
- Pending: `opacity: 0.5`
- Running: `border-color: var(--accent-weak-line); background: var(--accent-weak); status: color: var(--accent)`
- Done: stage-num circle `background: var(--success); color: #fff`
- Failed: `border-color: var(--danger-weak)`, num circle `background: var(--danger-weak); color: var(--danger)`

**Integration cards (`.intg-card`):** `display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); background: var(--pearl); border: 1px solid var(--hairline); border-radius: var(--r-md)`. Hover: `border-color: var(--hairline-strong); background: var(--canvas); transform: translateY(-1px)`. Each card enters with `animation: fadeUp var(--dur-2)`.

The connected dot indicator (`.intg-card-dot`) uses a `box-shadow: 0 0 0 3px var(--success-weak)` halo — a colored ring pulse effect done statically (no animation, just permanent halo width).

**Data-flow walkthrough (`.wt-*`):** the walkthrough panel uses `border-radius: var(--r-lg); animation: fadeUp var(--dur-4)`. Stage cards (`.wt-card`) use `background: var(--canvas); border: 1px solid var(--hairline)` with hover `border-color: var(--hairline-strong)`. The integration badge (`.wt-id-int`) is `font-size: var(--t-2xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent); background: var(--accent-weak)` — the eyebrow-as-chip pattern. Route badge (`.wt-id-route`) uses `background: var(--sunken); font-family: var(--font-mono)`. The "feeds next stage" label (`.wt-feed`) uses `border-top: 1px dashed var(--hairline-strong)` with a dashed rule rather than solid — a visual cue for "data flows from here".

---

### integrations/integrations.css (221 lines) — Airbyte-style connect & field-selection tool

This file is the one exception to the token-only approach. It declares an explicit dual palette because the app shell does not expose `--surface`, so deriving panel backgrounds from inherited tokens would leave them dark in light mode.

**Dark default (`.ig-root`):**
```css
--ig-bg: #0b0d12;
--ig-panel: #14171e;
--ig-panel-2: #1b1f28;
--ig-border: #2b3140;
--ig-text: #e8eaf0;
--ig-muted: #9aa0ad;
--ig-accent: var(--accent, #6c8cff);
--ig-green: #2ecc8f;
--ig-amber: #f0b429;
--ig-red: #ff6b6b;
```

**Light override (`:root[data-theme="light"] .ig-root`, `html.light .ig-root`, `.light .ig-root`):**
```css
--ig-bg: #ffffff;
--ig-panel: #ffffff;
--ig-panel-2: #f5f6f8;
--ig-border: #e4e4e7;
--ig-text: #1d1d1f;
--ig-muted: #6e6e73;
--ig-accent: var(--accent, #0066cc);
```
Note the accent fallback changes between dark (`#6c8cff`) and light (`#0066cc`) — matching the app's own `[data-theme="dark"]` accent swap.

**Integration catalog cards (`.ig-card`):** `border-radius: var(--ig-radius)` (14px), hover `transform: translateY(-2px)` with `box-shadow: 0 8px 28px -12px rgba(0,0,0,.45)` — the only component in the suite to use a heavier elevation on hover.

**Logo gradient (`.ig-logo`):** the per-integration logo placeholder uses:
```css
background: linear-gradient(135deg, var(--ig-accent), color-mix(in srgb, var(--ig-accent) 55%, #b06cff));
```
This creates a dynamic accent-to-purple gradient that adapts to the current accent color while always feeling premium.

**Status pills (`.ig-pill--*`):** connected = `--ig-green`, configured = `--ig-amber`, disabled = `--ig-faint`, all with `color-mix(in srgb, <color> 14%, transparent)` backgrounds. Each variant has `::before` a 6px color-matched dot.

**Field tree (`.ig-field`):** a `display: grid; grid-template-columns: 22px 1fr auto` layout allowing a tri-state checkbox (`.ig-check`), field name + type, and fill-rate bar + badges to align precisely per row. Recursive nesting is achieved by indenting child `.ig-field` containers in the JS.

**Fill-rate bars (`.ig-fill`):** a 46×5px track with `border-radius: 3px; overflow: hidden`. The fill `<i>` element uses green (`--ig-green`) by default, amber (`.ig-fill--low`) for partially populated fields, and grey (`.ig-fill--zero`) for empty ones.

**Toggle switch (`.ig-toggle`):** native-HTML-styled toggle using `::after` pseudo-element slide: `transition: transform .16s cubic-bezier(.3,1.4,.5,1)` with a spring overshoot (the 1.4 y1 value) for the thumb movement on activation.

**Skeleton shimmer (`.ig-skel`):** `background: linear-gradient(90deg, var(--ig-panel) 25%, var(--ig-panel-2) 50%, var(--ig-panel) 75%); background-size: 200% 100%; animation: ig-shimmer 1.3s infinite`. The `to` state is `background-position: -200% 0` (sweeps right to left).

**Toast (`.ig-toast`):** `position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%)` centered toast, `animation: ig-rise .26s cubic-bezier(.2,.8,.3,1)` — the `.26s` spring enter. `.ig-toast--ok` colors the text `--ig-green`; `.ig-toast--err` colors it `--ig-red`.

**`prefers-reduced-motion` guard:** an explicit block disables the skeleton animation and nulls transitions on cards, toggle thumb, toast, twirl chevron, and save indicator — the elements most likely to cause vestibular distress.

**A11y focus fix:** a blanket `outline: 2px solid var(--ig-accent); outline-offset: 2px; border-radius: 8px` for all `:focus-visible` targets inside `.ig-root`, addressing a prior audit finding where keyboard focus was invisible.

---

### report/report.css (607 lines) — Investigation case-file report system

The most architecturally complete file. It defines both the section shell (how sections are laid out and entered) and the `.rb-*` shared design layer — a complete typography and component vocabulary consumed by all 17+ block-renderer components under `report/blocks/`.

**Report view root (`.report-view`):** declares two rhythm dials as custom properties:
```css
--rb-section-gap: 40px;  /* whitespace between sections */
--rb-block-gap: var(--s-5); /* 24px between blocks inside a section */
```
The comment explains the 40/24 tuning was done for a ~560px chat column (not a full-width page) and intentionally uses a single value not a viewport media query, because a container query cannot widen the column the way a viewport query would.

**Section enter animation (`@keyframes rb-rise`):**
```css
@keyframes rb-rise {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
}
```
This 8px rise is documented as matching `.case-rise` in InvestigationAnswer.css — "one calm settle, app-wide". Animation delays are set inline by the ReportView component, not in CSS, so the stagger can be data-driven. A `prefers-reduced-motion` guard suppresses it.

**Section shell:** uses `padding: var(--rb-section-gap) 0 0` (whitespace-only separation, no hairline between sections). The header flex row uses `flex: 1 1 280px; min-width: min(100%, 280px)` on the title block so it wraps cleanly at narrow widths rather than cramming.

**Confidence pill (`.report-conf-pill`):** 20px tall pill with a 6px leading dot (`::before`). Four semantic states:
- `--high`: `background: var(--success-weak); color: var(--success)`
- `--medium` / `--low`: `background: var(--warning-weak); color: var(--warning)`
- `--unverifiable`: `background: var(--sunken); color: var(--ink-3)`

**Provenance chips (`.report-prov-chip`):** 20px pill, `background: var(--pearl); border: 1px solid var(--hairline)`, with a 7px color-dot sourced from JavaScript (integration color). These are the inline "cited from Stripe / Jira / Sentry" chips in the report header.

**Section actions (`.report-section-action`):** transparent by default with `color: var(--ink-3)`; hover is `background: var(--hairline-soft); color: var(--ink)`. The `--primary` variant fills with `background: var(--accent); border-color: var(--accent); color: #fff`. The `--danger` variant reveals only on hover.

**Collapsible accordion (`.report-section--collapsible`):** collapsed-state rules reduce the title from `--t-subtitle` (21px) to `--t-body` (16px) and align items on a center axis rather than baseline. The open chevron rotates 90° via `transition: transform var(--dur-2) var(--ease)`. The body enters with `animation: rb-rise var(--dur-2)`.

**Appendix (`.report-appendix`):** a single bottom hairline rule + quiet toggle, deliberately last in the visual hierarchy.

**Cite chip (`.rb-cite`):** monospace, 10px, `border-radius: var(--r-xs)`. Two semantic variants:
- `--fact`: `color: var(--accent); background: var(--accent-weak); border-color: color-mix(in srgb, var(--accent) 22%, transparent)`
- `--telemetry`: `color: var(--warning); background: var(--warning-weak); border-color: color-mix(in srgb, var(--warning) 24%, transparent)`

The clickable variant adds a `transform: translateY(-1px)` hover lift.

**Shared `.rb-*` design layer:**

| Class | Role | Key property |
|---|---|---|
| `.rb-title` | Block heading | `--t-body`, weight 600, `letter-spacing: -0.014em` |
| `.rb-title--hero` | Rare lede title | `--t-subtitle`, `line-height: 1.22` |
| `.rb-title--sub` | Sub-view caption | `color: var(--ink-2)` |
| `.rb-reason` | Quiet caption | `--t-xs`, `color: var(--ink-4)`, `max-width: 72ch` |
| `.rb-metric` | The big number | `--t-title` (28px), weight 700, `font-variant-numeric: tabular-nums` |
| `.rb-label` | KPI caption | `--t-sm`, weight 500, `color: var(--ink-3)` |
| `.rb-body` | Prose | `--t-sm`, `color: var(--ink-2)`, `max-width: 74ch` |
| `.rb-body--lead` | Lead prose | `--t-body`, `color: var(--ink)` |
| `.rb-mono` | IDs / timestamps | `var(--font-mono)`, `font-variant-numeric: tabular-nums` |
| `.rb-foot` | End-of-block row | `border-top: 1px solid var(--hairline)`, flex wrap with spacer |
| `.rb-pill` | Status pill | 20px, `border-radius: var(--r-pill)`, semantic `--success/--warning/--danger/--accent/--neutral` variants |
| `.rb-entail` | Evidence badge | 18px circle, `--confirms/--correlates/--insufficient` variants |
| `.rb-rise` | Rise opt-in | Reuses the shared `rb-rise` keyframe |
| `.rb-stub` | Placeholder | Pending renderer placeholder with monospace tag chip |

The `.rb-foot-spacer` is a `flex: 1 1 auto` pusher that right-aligns trailing items without a second container div.

---

### Sidebar.css (271 lines) — Conversation list chrome

**Entry:** `.sidebar` slides in from the left with `animation: fadeInLeft var(--dur-4)`. Width is controlled by the CSS variable `--sidebar-width`. Collapsed state: `width: 0; min-width: 0; opacity: 0; border-right: none` — the border is also hidden so no 1px ghost remains when collapsed. Transition: `width var(--transition-slow), min-width var(--transition-slow), opacity var(--transition-slow)`.

**Conversation rows (`.sidebar-conv-item`):** each enters with `animation: slideInItem var(--dur-3)`. Hover: `background: var(--hairline-soft); color: var(--ink)`. Active: `background: var(--canvas); color: var(--ink); box-shadow: inset 0 0 0 1px var(--hairline)` — the inset shadow is an elegant way to show a selection border that does not shift layout (no added border-width).

Active icon: `color: var(--accent)`. Delete button (`.sidebar-conv-delete`) hover: `background: var(--danger-weak); color: var(--danger)`.

**Model selector (`.sidebar-model-btn`):** at the bottom of the sidebar, reveals a `scaleIn var(--dur-2)` animated menu upward (`bottom: calc(100% + var(--s-1))`; `transform-origin: bottom center`). The active model's indicator dot (`.sidebar-model-indicator`) has a `pulseRing 2.4s infinite` animation — a soft continuous pulse communicating live/connected status.

**Caret (`.sidebar-model-caret`):** rotates 180° when the menu is open via `.is-open { transform: rotate(180deg) }`.

---

### ChatInput.css (211 lines) — Message composer

**Container entry (`.composer-box`):** `animation: composer-rise var(--dur-3)` — a 6px translateY rise from below. Focused state: `border-color: var(--accent-bright); box-shadow: var(--ring)`. Error state: `border-color: var(--danger); box-shadow: 0 0 0 4px var(--danger-weak)`.

**Footer layout (`.composer-footer`):** a three-zone flex row — attach button (`.composer-attach`, `flex: 0 0 auto`), controls cluster (`.composer-controls`, `flex: 0 1 auto; min-width: 0`), and status/send zone (`.composer-status`, `flex: 1 1 auto`). `flex-wrap: wrap` lets the row break cleanly on narrow widths instead of overflowing or clipping.

**Send button (`.composer-send`):** transparent with `border: 1px solid var(--hairline)` when inactive. Active state: `background: var(--accent); border-color: var(--accent); color: #fff`. Hover on active: `filter: brightness(0.96)`. Active press: `transform: scale(0.92)`.

**Character count (`.composer-count--over`):** `color: var(--danger)` when over-limit.

**Attachment chips (`.att-chip`):** enter with:
```css
@keyframes att-in {
  from { opacity: 0; transform: translateY(4px) scale(0.98); }
  to   { opacity: 1; transform: none; }
}
```
Remove button hover: `background: var(--danger-weak); color: var(--danger)`.

**Keyboard hint (`.composer-hint kbd`):** styled as a real key cap — `border: 1px solid var(--hairline-strong); border-radius: var(--r-xs); background: var(--sunken); font-size: 10px`.

---

## Data in → Data out

**Inputs (what the CSS files consume):**
- All CSS custom properties from `design-system.css` and `globals.css`
- `html[data-theme="dark"]` attribute toggled by the theme switcher in the app shell
- React class names emitted by paired component JS files
- `prefers-reduced-motion` media query from the OS

**No direct data inputs:** these files have no access to ArcadeDB, the brain pipeline, API responses, or any JavaScript runtime values beyond class names and data attributes. Dynamic values (colors per integration, animation delays per section index) are injected as inline styles by the React components.

**Outputs (what users see):**
- Dark/light theme switching with zero FOUC (token system, no class-list patching)
- Animated entry for every major UI element (rise, fade, slide, shimmer)
- Visible system state for all live investigation stages (running shimmer, flow spine, breathe icon, pending shimmer text)
- Confidence level communicated through semantic color without additional explanatory text (pill colors)
- Provenance chips showing which integration a finding came from
- Inline citation chips distinguishing factual grounding (`rb-cite--fact`, accent) from telemetry measurement (`rb-cite--telemetry`, warning)
- Keyboard accessibility with consistent `box-shadow: var(--ring)` focus indicators everywhere interactive

---

## The moat

**Single-token dark/light theming with zero per-component conditionals.** The full UI theme switch — from `canvas: #ffffff` to `canvas: #161617`, 30+ surface and ink tokens — happens by setting one attribute on `<html>`. No component has to know it has a dark mode. This works because the design system enforced a strict "tokens only, no hardcoded colors" rule across all eight files (the single exception is `integrations/integrations.css`, where the rule was deliberately broken with an explicit dual palette to work around a missing `--surface` variable from the app shell — and the comments document exactly why). A competitor who copies individual UI elements gets the light or dark version of them; they do not get the switchable system.

**Motion communicating AI reasoning state, not decoration.** The investigation timeline has five distinct animated states (pending shimmer, running breathe + flow spine, done pop, atmos wait float, thinking shimmer), each with different timing, direction, and intensity. The pending shimmer text uses `background-size: 200%` sweeping at 1.8s; the running icon uses a 1.3s scale breathe; the spine uses a 1.3s downward flow — each communicates something different (upcoming / active / processing). Crucially, the `prefers-reduced-motion` exception for `.inv-thinking-live` is explicitly justified in the CSS comment ("a color shimmer, not movement or scaling") — this is a product decision encoded in the stylesheet, not an afterthought.

**Report design system as a block-renderer contract.** The `.rb-*` API is referenced in the comments as "the block agents' API" documented in `REPORT_DESIGN_SYSTEM.md`. This means the 17+ block-renderer components can be built, modified, or added by different developers (or LLM agents) and will automatically produce a visually consistent document — not because of shared component wrappers, but because all vocabulary is defined in one stylesheet. Confidence, provenance, evidence quality, citation type, and temporal metadata all have visual representations that are defined once and reused everywhere. This is the CSS equivalent of the hallucination firewall: every claim in the report can only be rendered with vocabulary that exists in the design system.

**Evidence quality as a first-class visual primitive.** The `.rb-entail` badge (confirms / correlates / insufficient), `.rb-cite--fact` vs `--telemetry` distinction, `.report-conf-pill` four-state confidence, and `.inv-assess` (likely / possible / ruled-out with strikethrough) are all purpose-built for an evidence-based investigation tool. They do not exist in any generic design system. A PM reading the report can see at a glance whether a section is high-confidence, whether a hypothesis has been ruled out, and whether a claim is grounded in a KG fact or a telemetry count — without reading the explanatory text. The CSS is the visual trust layer of the anti-hallucination system.

**Glassmorphism scoped to functional chrome, not decoration.** The `backdrop-filter: blur(12px) saturate(1.4)` pattern appears only on floating controls that overlay the graph canvas — count badge, action buttons, legend. It is not applied to content panels or report sections. This is a deliberate scope decision: glassmorphism works on sparse, informational overlays; it would be visually noisy on dense text blocks. The CSS comments say "floating glass chrome shared look" and use it only in the three named canvas-overlay elements.

---

## Website angle

- **"One codebase, two themes, zero compromises."** The entire investigator UI — live AI timeline, cited case file, KG explorer, 18-integration field-selection tool — ships with a full dark and light mode driven by a single attribute toggle. Show a side-by-side screenshot. The proof point is that even the external integrations tool (with its own explicit palette) ships both modes out of the box with a documented rationale in the code.

- **"Your investigation answer looks like a case file, not a chat bubble."** The report system has a dedicated design language: confidence pills, provenance chips, evidence badges (confirms / correlates / insufficient), citation chips that distinguish factual from telemetry, and hypotheses that can be visually ruled out with a strikethrough. These are vocabulary items that no generic chat UI or dashboard has. Concrete proof: show a screenshot of a report section with a `--high` confidence pill, a `rb-cite--fact` chip, and a `rb-entail--confirms` badge inline in the same sentence.

- **"The AI's thinking is visible, in real time, with purpose."** Every state in the investigation timeline — pending, running, done, thinking, waiting — has a distinct animation that communicates system progress without requiring a progress bar or status text. The running spine flows downward, the active icon breathes, the thinking label shimmers. On completion, each stage icon pops in with a spring overshoot. This is not decorative: it tells the PM exactly where the AI is in a 45–60s investigation in a way that keeps them oriented without anxiety.
