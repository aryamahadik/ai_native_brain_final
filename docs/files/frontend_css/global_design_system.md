# globals.css / design-system.css / App.css — Global Theme Foundation & Design System

**Location:** `frontend/app/globals.css` · `frontend/app/design-system.css` · `frontend/app/App.css` · Subsystem: Frontend · Design System & Theming · ~1,858 lines total (globals: 159 · design-system: 1,490 · App: 209) · Process: **Next.js 15 frontend** (imported at app root; affects all pages/components)

---

## What it is

These three files collectively define the Atmosphor UI's entire visual contract: a two-theme (dark/light) token system inspired by Apple's design language, a complete component library of ~60 reusable CSS primitives, and the outer app shell layout. `design-system.css` is the authoritative source of all design tokens (colors, spacing, type, motion, elevation, z-index), exported as CSS custom properties on `:root` and overridden on `[data-theme="dark"]`. `globals.css` imports `design-system.css` and layers a thin alias bridge so that every legacy component token name (`--chat-bg`, `--text`, `--radius-md`, etc.) transparently resolves to the new design system values — enabling a full visual refresh with zero component-level churn. `App.css` styles the outer shell (sidebar-collapsed states, topbar, chat scroll area, empty-stage landing, scroll-to-bottom button, placeholder pages) using only tokens from the design system.

---

## Where it sits

`globals.css` is imported once in `frontend/app/layout.js` (the Next.js root layout), which means the CSS cascade reaches every page and every React component in the app. There is no CSS module isolation at this layer — these are global styles by design.

**Upstream (what feeds it):** Nothing; these are the lowest-level dependency. `layout.js` contains a blocking inline script that reads `localStorage.theme` and sets `document.documentElement.dataset.theme` before the first paint — so the correct `[data-theme]` override is active before any CSS is evaluated, preventing flash-of-wrong-theme.

**Downstream (what consumes it):** Every component in `frontend/components/` and every page in `frontend/app/` consumes these tokens. Key consumers:
- `components/Investigation.js` — uses `.run-cards`, `.acard`, `.run-status`, chat bubble tokens
- `components/GraphPage.js` — uses `.graph-card`, `.node-panel`, `.graph-legend`, `.np-*` tokens
- `components/integrations/` — uses `.integ`, `.source`, `.scan-*` patterns
- `frontend/app/page.js` — uses `.app`, `.main`, `.topbar`, `.messages-area`, `.empty-stage`, `.chat-scroll-wrapper`
- Chart components — use `.cx-*` SVG class tokens, `.chart-cell`, `.chart-gallery`, `.csk-*` skeleton loaders
- All buttons, badges, forms, modals, toasts across the entire UI consume `.btn`, `.badge`, `.input`, `.modal`, etc.

**The `[data-theme]` switch:** `layout.js` toggles `html[data-theme="dark"]` at runtime; because all design tokens are defined as CSS custom properties scoped to `:root` with a `[data-theme="dark"]` override block, every component in the tree instantly re-resolves all colors without any JavaScript re-rendering.

---

## Code walkthrough

### `design-system.css` — the token authority (1,490 lines)

#### Block 1: `:root` Design Tokens (lines 14–118)

The entire light-mode palette is defined here as CSS custom properties. The taxonomy is deliberate and named:

**Brand / Accent** — a single interactive color system:
```css
--accent: #0066cc;          /* action — the single interactive color */
--accent-bright: #0071e3;   /* focus ring / hover lift */
--accent-on-dark: #2997ff;  /* links on dark surfaces */
--accent-weak: #e8f1fc;     /* tinted fill (selected rows, soft chips) */
--accent-weak-line: #cfe2f8;
```
The philosophy: exactly one hue for all interactive affordances. No multi-color accent system. This makes the product feel focused rather than noisy.

**Semantic status** — four semantic states with both "strong" and "weak" (background tint) forms:
```css
--success: #1d8a4e;   --success-weak: #e6f4ec;
--warning: #b7791f;   --warning-weak: #fbf1df;
--danger:  #d11b2b;   --danger-weak:  #fbe9ea;
--info:    var(--accent);  --info-weak: var(--accent-weak);
```
Info deliberately aliases accent so informational UI doesn't introduce a fourth hue.

**Ink (text) scale** — five steps from primary to disabled:
```css
--ink:          #1d1d1f;  /* headlines + primary text */
--ink-2:        #424245;  /* secondary text */
--ink-3:        #6e6e73;  /* tertiary / captions */
--ink-4:        #86868b;  /* muted / placeholder */
--ink-disabled: #aeaeb2;
```

**Surface hierarchy** — four named surfaces encoding a consistent reading depth:
```css
--canvas:    #ffffff;  /* base page */
--parchment: #f5f5f7;  /* alt surface / app background */
--pearl:     #fafafc;  /* ghost-button fill, subtle panels */
--sunken:    #f0f0f2;  /* wells, code blocks */
```

**Dark tile surfaces** (within light pages, e.g. code blocks): `--tile-1: #1d1d1f`, `--tile-2: #2a2a2c`, `--tile-3: #161617`, `--void: #000000`.

**Lines (hairlines)** — three border weights:
```css
--hairline:       #e4e4e7;          /* default 1px border */
--hairline-strong: #d2d2d7;         /* emphasized divider / input border */
--hairline-soft:  rgba(0,0,0,.06);  /* hover fill, ghost affordances */
```

**Elevation** — four shadow tokens with a "signature product shadow" for hero surfaces:
```css
--shadow-product: 0 3px 30px 5px rgba(0,0,0,.22);
--shadow-pop:     0 4px 16px -2px rgba(20,20,30,.12), 0 2px 6px -2px rgba(20,20,30,.08);
--shadow-modal:   0 24px 60px -12px rgba(15,15,25,.28), 0 8px 22px -10px rgba(15,15,25,.18);
--shadow-sticky:  0 -1px 0 0 var(--hairline), 0 -8px 24px -16px rgba(0,0,0,.12);
--ring:           0 0 0 4px rgba(0,113,227,.22);
```
The `--ring` is used universally for `:focus-visible` states across every interactive element.

**Radius scale** — six steps from `5px` to `9999px`:
```css
--r-xs: 5px; --r-sm: 8px; --r-md: 11px;
--r-lg: 16px; --r-xl: 22px; --r-pill: 9999px;
```
The `--r-pill` (9999px) pattern ensures pill shapes regardless of element height without requiring dynamic `border-radius: 50%` tricks.

**Spacing** — 8px base grid, 9 steps (`--s-1: 4px` through `--s-9: 80px`). Sub-base `--s-1: 4px` allows tight type spacing without breaking the grid.

**Typography** — font stack + 9-step fluid type scale:
```css
--font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, ...
--font-mono: ui-monospace, SFMono-Regular, "SF Mono", "JetBrains Mono", ...

--t-hero: 56px;    --t-display: 40px;  --t-title: 28px;
--t-subtitle: 21px; --t-lead: 19px;    --t-body: 16px;
--t-sm: 14px;       --t-xs: 12px;      --t-2xs: 11px;
```
`system-ui` is prioritized to inherit the OS's native UI font (San Francisco on Apple, Segoe UI on Windows).

**Motion** — 3 easing curves + 4 durations:
```css
--ease:        cubic-bezier(.4, 0, .2, 1);          /* standard */
--ease-out:    cubic-bezier(.16, 1, .3, 1);          /* snappy deceleration */
--ease-spring: cubic-bezier(.34, 1.56, .64, 1);      /* playful overshoot */
--dur-1: .12s; --dur-2: .2s; --dur-3: .32s; --dur-4: .5s;
```
`--ease-out` (a modified cubic-bezier tuned for snappy feel at the end) is used for most transitions. `--ease-spring` is reserved for interactive state changes (checkbox check, switch toggle, modal entrance) where overshoot adds perceived responsiveness.

**Z-index layers** — 7 named layers preventing z-index collision:
```css
--z-nav: 100; --z-sticky: 200; --z-dropdown: 300;
--z-tooltip: 400; --z-modal: 500; --z-toast: 600; --z-palette: 700;
```

`color-scheme: light` is set at `:root` so the browser renders its native form controls in light mode by default.

#### Block 2: `[data-theme="dark"]` Override Block (lines 121–152)

The dark theme overrides only the tokens that change. The structure is a mirror of `:root`:
```css
[data-theme="dark"] {
  --accent: #2997ff;          /* Apple Blue for dark backgrounds */
  --accent-weak: #142536;     /* deep tinted fill, not a blown-out wash */
  --ink: #f5f5f7;             /* near-white, not pure white (avoids harshness) */
  --canvas: #161617;          /* near-black, matches Apple dark background */
  --parchment: #1d1d1f;
  --sunken: #0e0e0f;
  --hairline: #2c2c2e;
  --shadow-pop: 0 4px 16px -2px rgba(0,0,0,.5), ...
  color-scheme: dark;
}
```
Because all component styles reference `var(--canvas)`, `var(--ink)`, etc., flipping `[data-theme]` at the HTML element is the only toggle needed — no per-component dark mode overrides exist.

#### Block 3: Reset + base (lines 154–183)

Box-sizing reset, reduced-motion global rule, and typographic utility classes:
```css
.t-hero    { font-size: var(--t-hero);    font-weight: 600; line-height: 1.05; letter-spacing: -0.028em; }
.t-display { font-size: var(--t-display); font-weight: 600; line-height: 1.1;  letter-spacing: -0.022em; }
.t-title   { font-size: var(--t-title);   font-weight: 600; line-height: 1.14; letter-spacing: -0.02em; }
```
Each step in the type scale has a precisely tuned `letter-spacing` value: larger text needs negative tracking (e.g. `-0.028em` for hero) to look optically correct; body text uses zero or near-zero.

`.mono` adds `font-feature-settings: "ss01"` which enables the alternative `1` digit on SF Mono / JetBrains Mono, important for reading code in the KG explorer and evidence panels.

`.eyebrow` implements an uppercase `11px` section label with `letter-spacing: .08em` — the "SOURCES SCANNED" / "EVIDENCE FRAME" labels seen throughout the investigation UI.

#### Block 4: App / Showcase Shell (lines 190–295)

Defines the top-level `grid-template-columns: 264px 1fr` layout. The side navigation panel uses:
- `position: sticky` + `align-self: start` to stick to the top while the main area scrolls
- `backdrop-filter` on `.topbar` for the frosted-glass chrome effect: `saturate(180%) blur(20px)` with `color-mix(in srgb, var(--canvas) 82%, transparent)` as the background — providing legibility without full opacity

`.side-link.is-active` uses `box-shadow: inset 0 0 0 1px var(--hairline)` (inset ring) rather than a border change to avoid layout shift on activation.

#### Block 5: Navigation components (lines 298–347)

`.tabs` + `.tab`: The active indicator is an absolutely-positioned `::after` pseudo-element (`height: 2px; background: var(--accent)`) inset by 8px on each side. A `tab-ink` class supports a JS-animated sliding indicator version.

`.segmented`: An iOS-style segmented control backed by `background: var(--sunken)` with active item using `background: var(--canvas); box-shadow: var(--shadow-pop)` — creates a "raised pill" visual without any border.

`.stepper`: Horizontal step indicator with `.dot` circles and `.bar` connectors; done steps get `background: var(--accent)` on both dot and bar.

#### Block 6: Button system (lines 352–406)

The button system uses CSS custom property locals (`--bg`, `--fg`, `--bd`) per variant:
```css
.btn { --bg: var(--accent); --fg: #fff; --bd: transparent; }
.btn--secondary { --bg: transparent; --fg: var(--accent); --bd: var(--accent); }
.btn--neutral   { --bg: var(--canvas); --fg: var(--ink); --bd: var(--hairline-strong); }
.btn--ghost     { --bg: transparent;  --fg: var(--ink-2); --bd: transparent; }
.btn--dark      { --bg: var(--ink);   --fg: #fff; border-radius: var(--r-sm); }
```
Hover: `filter: brightness(0.96)` — a single rule handles all button variants uniformly without per-variant hover color overrides. Press: `transform: scale(.97)`. Focus: `box-shadow: var(--ring)`.

Disabled state sets `background: var(--sunken); color: var(--ink-disabled)` and removes pointer-events, filter, and transform — ensuring no interaction affordance leaks.

Size modifiers: `--lg` (48px height, `--t-body` font), `--sm` (32px height, `--t-xs` font), `--icon` (square, zero horizontal padding), `--block` (full width).

#### Block 7: Badges, tags, status (lines 408–447)

`.badge` uses `height: 22px; padding: 0 9px; border-radius: var(--r-pill)` as the base; color variants swap `background` and `color` via the semantic token pairs:
- `.badge--success`: `background: var(--success-weak); color: var(--success)`
- `.badge--danger`: `background: var(--danger-weak); color: var(--danger)`

`.dot-status` implements connection-status dots with a CSS `::before` pseudo-element; `.is-live` uses `animation: pulse-ring 1.6s` (a box-shadow pulse) to indicate a live data stream.

#### Block 8: Form controls (lines 449–551)

All form fields share: `background: var(--canvas); border: 1px solid var(--hairline-strong)` baseline, transitioning to `border-color: var(--accent-bright); box-shadow: var(--ring)` on focus. Error state: `border-color: var(--danger)` with a danger-colored ring on focus.

Custom checkbox/radio: replaces the native input with `position: absolute; opacity: 0; width: 0; height: 0` (accessible but invisible) and a `.box` sibling styled via CSS. Checked state uses a SVG checkmark with `stroke-dasharray/stroke-dashoffset` animation to draw the check stroke.

Toggle switch: A 44×26px `--r-pill` track with a `::after` thumb sliding 18px on check via `transform: translateX(18px)`. Uses `--ease-spring` for the thumb movement, giving the tactile overshoot feel.

#### Block 9: Cards, tables, data display (lines 562–638)

`.card` base: `background: var(--canvas); border: 1px solid var(--hairline); border-radius: var(--r-lg)`. The motion block later adds a `translateY(-2px)` hover lift with `--shadow-pop` shadow.

`.metric`: a KPI card with `.m-value` at `font-size: 32px; font-weight: 600; letter-spacing: -0.025em; font-variant-numeric: tabular-nums`. The tight tracking and tabular numerals are essential for aligned number displays in the investigation dashboard.

`.tbl`: Standard data table with `border-collapse: collapse`, row hover to `background: var(--pearl)`, selected rows to `background: var(--accent-weak)`. Headers use `background: var(--pearl)` with uppercase `font-size: var(--t-xs)`.

#### Block 10: Feedback — alerts, toasts, tooltips, progress, skeletons (lines 640–695)

`.alert` variants use `color-mix(in srgb, var(--success|warning|danger) 25%, transparent)` for border colors — ensuring the border hue matches the alert category without hardcoding a second tint value.

`.toast-stack` is `position: fixed; bottom: 24px; right: 24px; z-index: var(--z-toast)` with entrance animation `toast-in` (slide from right + scale from 0.96) and exit animation `toast-out`.

`.tooltip (.tip)`: CSS-only tooltip using `::after` for the arrow (border trick), positioned `bottom: calc(100% + 8px)` with opacity/transform transition on parent `:hover`.

`.skel` (skeleton screen): uses `overflow: hidden` + `::after` with a `translateX(-100%)` → `translateX(100%)` shimmer gradient animation at 1.5s infinite.

Progress bar `.progress--indeterminate`: `width: 40% !important` with `animation: indeterminate 1.4s var(--ease) infinite` — the `!important` overrides any JS-set width during indeterminate state.

#### Block 11: Overlays — dropdown, popover, modal, command palette (lines 718–786)

`.dropdown .menu`: opacity/transform transition with `pointer-events: none` when closed, `pointer-events: auto` when open — prevents click-through on hidden menus.

`.modal` entrance: `transform: scale(.96) translateY(8px)` → `transform: none` using `--ease-spring`, giving a springy modal entry. The `.scrim` backdrop uses `backdrop-filter: blur(2px)` in addition to the rgba overlay.

`.palette` (command palette): positioned `padding-top: 14vh` from top of viewport — not centered, but slightly above center, matching the macOS Spotlight position. The palette box uses `transform: translateY(-10px) scale(.99)` entrance.

#### Block 12: AI surfaces — chat, agent runs, graph, charts, loaders (lines 843–1113)

This block defines the visual language for Atmosphor's primary product capability: the AI investigator.

**Chat thread**: `.msg.user .bubble` uses `border-radius: 14px 14px 4px 14px` (asymmetric, tail at bottom-right for user messages). AI messages have no bubble background, just padding.

**Citation chips** (`.cite`): 24px height pills with a numbered accent badge (`.n`), bordered in `var(--hairline)`, accent-colored on hover. These appear beneath every AI answer to link back to evidence.

**Agent run cards** (`.run-cards`): the live investigation timeline. A vertical rail is created by `::before` pseudo-element on `.run-cards` (position absolute, `left: 10px`, `width: 2px`, background `var(--hairline-strong)`). Each `.acard` has its own connector: `::before` is the timeline dot (11px circle), `::after` is the horizontal connector line (14px wide, 2px tall). The dot styling progresses:
- Default: `background: var(--canvas); border: 2px solid var(--hairline-strong)`
- `.running`: `border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-weak)` (pulsing ring)
- `.done`: `background: var(--accent); border-color: var(--accent)` (filled accent dot)

The first card gets a gradient background: `linear-gradient(180deg, color-mix(in srgb, var(--accent) 8%, var(--pearl)), var(--pearl))`.

**Evidence graph node panel** (`.node-panel`): slides in from the right using `transform: translateX(101%)` → `transform: none` with `backdrop-filter: saturate(160%) blur(12px)`. The panel is 284px wide, absolutely positioned inside `.graph-card`.

**SVG chart primitives** (`.cx-*`): a set of class-based tokens applied to SVG elements by JavaScript:
- `.cx-line`: `stroke: var(--accent); stroke-width: 2; stroke-linecap: round`
- `.cx-fill`: `fill: var(--accent); opacity: .1`
- `.cx-bar`: `fill: var(--accent)`
- `.cx-up` / `.cx-down`: `fill: var(--success)` / `fill: var(--danger)` for delta indicators
- `.cx-lbl`: SVG text labels in `var(--font-mono)` at 8px for axis labels

**Chart animation classes** (`svg.anim-grow`, `svg.anim-stagger`, etc.): Applied by JS via `IntersectionObserver`. The `.go` class triggers the keyframe; without `.go`, charts are invisible at initial render. This prevents charts animating during SSR/hydration:
```css
svg.anim-grow.go rect { animation: ch-grow .55s var(--ease-out) backwards; }
@keyframes ch-grow { from { transform: scaleY(0); } }
```
Uses `transform-box: fill-box; transform-origin: center bottom` so bars scale from their bottom edge, not the SVG origin.

**Chart skeleton loaders** (`.csk-*`): Five variants for different chart types:
- `.csk-bars`: animated height variation (bars rising and falling)
- `.csk-donut`: spinning donut border (`border-top-color: var(--accent)`)
- `.csk-line`: dashed stroke with `stroke-dashoffset` animation (dashes marching along the path)
- `.csk-grid`: pulsing opacity on grid cells
- `.csk-area`: shimmer sweep over a gradient fill

**AI thinking states**: `.orb-think` (a solid accent circle with `::after` ring pulse), `.stream` (shimmer lines of 100%/88%/62% width), `.scan-block` (a sweeping gradient across a solid block). These are used in the live investigation flow while each RJR stage is processing.

**Pipeline indicator** (`.pipeline`): A row of dots connected by lines; `done` → accent fill, `active` → `animation: pulse-ring 1.6s var(--ease) infinite`. This maps to the R0–R11 stage progress in the investigation timeline.

#### Block 13: Extras, extras2, fixes (lines 1207–1444)

Covers: toolbar + FAB, drawer/side-sheet, context menus with nested submenus, date picker, combobox/multiselect, tags input, color picker swatches, option cards, vertical steppers, activity feed, integration/notification/profile cards, billing toggle, password strength meter, pill tabs, vertical tabs, auth buttons.

Notable patterns:
- **Drawer** (`.drawer`): `position: fixed; right: 0; width: 420px; transform: translateX(100%)` → `transform: none` — a right-side-sheet that slides in over content without disrupting layout
- **Activity feed** (`.feed`): each item's left rail is a `::before` pseudo-element `(left: 15px, top: 30px, width: 1.5px)` — a thread connecting icon centers
- **Profile card** (`.profile-card .cover`): `background: linear-gradient(120deg, var(--accent-weak), color-mix(in srgb, var(--accent) 14%, var(--canvas)))` — a subtle accent gradient header
- **Indeterminate checkbox**: uses `input:indeterminate + .box::after` with a horizontal `9px × 2px` bar rather than a checkmark, and hides the SVG path

#### Block 14: Keyframes (lines 803–816, 967, 973, 979, 1184–1203)

The design system defines its own hyphenated keyframe names (`fade-up`, `pop-in`, `toast-in`, `toast-out`, `bar-eq`, `pulse-ring`, `pulse-soft`, `orb-ripple`, `sweep`, `ch-grow`, `ch-growx`, `ch-sweep`, `ch-scale`, `ch-pop`, `ch-cell`, `ch-fade`, `csk-rise`, `csk-dash`, `csk-pulse`, `draw`, `float-y`) which do not collide with the legacy camelCase names in `globals.css`.

#### Block 15: Motion layer (lines 1452–1488)

Applies micro-interactions to base components. Card hover lift:
```css
.card, .metric, .feature-card, .price-card {
  transition: transform .35s var(--ease-out), box-shadow .35s var(--ease), border-color .25s var(--ease);
}
.card:hover, .metric:hover, .feature-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-pop); }
```

Sidebar active state: `::before` pseudo-element animated from `height: 0` to `height: 15px` — a 3px vertical accent rail that slides up on activation.

Tab ink indicator: `.tab-ink` is a separately positioned element for JS-driven sliding underlines (smoothly repositioning between tabs rather than each tab's `::after` popping into place).

Self-drawing sparklines: `.spark polyline { transition: stroke-dashoffset 1.3s var(--ease-out) }` — when JS sets `stroke-dashoffset` to 0, the line draws itself. The 1.3s duration makes the draw feel like a live data trace.

---

### `globals.css` — Legacy alias bridge (159 lines)

This file's entire role is backwards-compatibility. It `@import`s `design-system.css` first, then defines a single `:root` block that maps every legacy token name onto its design-system equivalent:

```css
:root {
  --chat-bg:       var(--canvas);
  --panel-bg:      var(--canvas);
  --panel-soft:    var(--pearl);
  --sidebar-bg:    var(--parchment);
  --border:        var(--hairline);
  --border-strong: var(--hairline-strong);
  --text:          var(--ink);
  --muted:         var(--ink-3);
  --radius-sm:     var(--r-sm);
  --radius-md:     var(--r-md);
  ...
}
```

Design-system tokens that are identical in both namespaces (`--accent`, `--success`, `--warning`, `--danger`, `--font-sans`, `--font-mono`) are intentionally NOT redefined in `globals.css` — the comment reads `"so the Apple values win"`.

**Theme-specific override**: `[data-theme="dark"] { --color-bg-user-msg: var(--accent-weak); }` — in dark mode, user chat bubbles use an accent wash rather than the light-mode pearl, because `var(--pearl)` (#202022) is nearly identical to the background in dark mode.

**App-specific serif** (absent from the design system): `--font-serif: ui-serif, 'Charter', 'Iowan Old Style', Georgia, serif` — for any prose content that needs a serif treatment.

**Global reset**: `*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }` and `html, body, #root, #__next { height: 100%; overflow: hidden; }` — the `overflow: hidden` is intentional: the app is a fixed-height shell; all scrolling happens inside named scroll containers (`.messages-area`, `.chat-scroll-wrapper`), not the body.

**Body baseline**: 14px (dense app base), `letter-spacing: -0.006em`, `--ink` color, `--canvas` background, `-webkit-font-smoothing: antialiased`, `text-rendering: optimizeLegibility`.

**Logo inversion in dark mode**: `[data-theme="dark"] .atmosphor-logo { filter: invert(1) brightness(1.05) }` — a simple but effective technique for SVG/image logos that look correct on white backgrounds.

**Reduced motion**: Collapses all `animation-duration` and `transition-duration` to 0.01ms globally, with explicit exceptions for functional loading spinners (`inv-spinner-ring`, `tl-spinner`, `intg-spinner`, `.spin`) that are preserved at `0.75s infinite` — these are not decorative; they indicate live async work.

**Legacy keyframes** (lines 137–159): 18 camelCase keyframes preserved verbatim (`appFadeIn`, `fadeIn`, `fadeUp`, `fadeInUp`, `fadeInDown`, `scaleIn`, `spin`, `pulse`, `pulseDot`, `shimmer`, `checkPop`, `slideInItem`, `pulseRing`, `thinkingProgress`, `ripple`, `cursorBlink`, `breathe`, `meterFill`, `sendPulse`, `actionReveal`, `slideInRight`, `welcomeTitle`, `fadeInLeft`). These are used by existing components that reference them by name.

---

### `App.css` — Outer shell layout (209 lines)

This file styles the top-level application chrome that `app/page.js` renders.

**`.app`**: `display: flex; height: 100vh; width: 100vw; overflow: hidden; background: var(--canvas); animation: appFadeIn var(--dur-3) var(--ease-out) both` — a full-viewport locked shell. The entrance animation (`appFadeIn` from globals.css) fades in the entire app on first load.

**`.main`**: `flex: 1; display: flex; flex-direction: column; min-width: 0; height: 100vh; overflow: hidden` — the primary content column. `min-width: 0` is critical in flex layouts to prevent overflow; without it, content can force the column to expand beyond its share.

**`.topbar`**: `height: 48px; border-bottom: 1px solid var(--hairline); background: var(--parchment); flex-shrink: 0; animation: fadeInDown var(--dur-2) var(--ease-out) both`. The `flex-shrink: 0` prevents the bar from compressing when content is large. `.topbar-toggle` and `.topbar-btn` share geometry: `width: 30px; height: 30px; border-radius: var(--r-sm)` — 30px grid aligns to the button grid spec. Both use `:active { transform: scale(0.94) }` for press feedback.

**`.topbar-model-badge`**: a `height: 24px; border-radius: var(--r-pill)` status pill showing the active model name. The `.topbar-model-dot` (5px circle, `background: var(--success)`) uses `animation: pulseDot 2.4s ease-in-out infinite` — a slow subtle pulse indicating a live connection.

**`.chat-scroll-wrapper`**: `flex: 1; overflow: hidden; position: relative; display: flex; flex-direction: column` — the outer scroll shell that constrains the messages area.

**`.messages-area`**: `flex: 1; overflow-y: auto; padding: var(--s-4) 0 var(--s-2)` — the actual scrolling container.

**`.empty-stage`**: The new-chat landing state. `display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-7); padding: var(--s-6) var(--s-5) calc(var(--s-8) + var(--s-2))` — the extra padding-bottom reserves space above the composer so the Atmosphor logo appears vertically centered above it. `animation: appFadeIn var(--dur-4) var(--ease-out) both` — slower fade than the shell itself.

**`.scroll-bottom-btn`**: A `position: absolute` pill button (`border-radius: var(--r-pill)`) centered within `.scroll-bottom-rail` (max-width: 760px, matching the chat column width). `pointer-events: none` on the parent anchor, `pointer-events: auto` on the button itself — lets clicks pass through the surrounding space but hit the button. Has `animation: fadeUp var(--dur-2) var(--ease-out) both` so it appears to rise up when shown.

**`.app.sidebar-collapsed .sidebar`**: `{ width: 0; overflow: hidden }` — the sidebar collapse is a pure CSS width transition; no JS-toggled display:none.

**`.placeholder-page`**: The full-viewport center-aligned placeholder for pages (Graph, Integrations, Review) that are still loading. Uses `animation: fadeUp var(--dur-3) var(--ease-out) both`.

---

## Data in → Data out

**Inputs:**
- `html[data-theme]` attribute (set by blocking script in `layout.js` from `localStorage.theme`) — the sole theme selector
- CSS class names applied by React components — these classes are the "API" consumed by React
- CSS `var()` references in component stylesheets — these resolve against the token definitions here

**Outputs / rendered UI:**
- All visual presentation: colors, typography, spacing, shadows, borders, animations
- `[data-theme="dark"]` toggle instantly re-resolves all custom properties across the entire document
- Keyframe animations consumed by `.investigation .acard.running`, chart `anim-*` triggers, spinner classes, skeleton loaders, modal/toast entrance/exit
- Layout primitives: `.app`, `.main`, `.topbar`, `.messages-area`, `.empty-stage`, `.scroll-bottom-btn`
- Component classes consumed by every React component: `.btn`, `.badge`, `.input`, `.card`, `.modal`, `.toast`, `.tabs`, `.menu`, `.run-cards`, `.acard`, `.cx-*` SVG tokens, `.csk-*` skeleton loaders

**No JavaScript API surface:** these files produce no exports. Their interface to React is entirely through CSS class names and CSS custom property references.

---

## The moat

**Single-variable dark/light flip with zero component churn.** The design is architecturally unusual: `design-system.css` owns all tokens in `:root`; `globals.css` aliases all legacy tokens onto them in a second `:root` block; `[data-theme="dark"]` overrides just the tokens that change. This means the entire 18-integration product (KG explorer, investigation timeline, ingestion tool, chat, chart library) switches between full dark and light mode by toggling one HTML attribute. No component JS, no conditional class names, no per-component dark mode logic. A competitor adding dark mode to a similarly sized codebase would need to instrument each component individually; here, it is purely declarative.

**Design-system extraction prevents visual drift across 60+ components.** Because every color, spacing, shadow, radius, and duration used anywhere in the product is a named token with a known semantic meaning, there is no "random `#333` in some component." When the design needs to change — for instance, tightening the surface hierarchy or adjusting the accent on dark — one token change propagates everywhere. This is the same architectural discipline that Apple's UIKit and Google's Material Design apply internally; it is rare at this codebase scale in a startup product.

**AI-specific surface vocabulary.** The `.run-cards` timeline, `.acard` with its running/done state dots, `.cx-*` SVG chart tokens, `.csk-*` chart skeleton loaders, `.pipeline` progress tracker, and `.orb-think` / `.stream` / `.scan-block` loading states form a coherent visual language for the investigation flow that does not exist in generic component libraries. These classes encode the product's live-reasoning UX — a user watching R4 PageRank recall, R5 jury voting, and R10 synthesis in real time sees a connected visual narrative, not disconnected loading spinners.

**Reduced-motion implementation with functional carve-outs.** The `prefers-reduced-motion` block collapses all animation to 0.01ms but explicitly restores the loading spinners at `0.75s infinite`. This is functionally correct: a user who needs reduced motion still needs to know that an async operation is in progress. Most implementations either apply reduced motion globally (breaking functional indicators) or skip it entirely.

**The alias bridge pattern.** `globals.css` solves a common but hard migration problem: how do you adopt a new design system without a big-bang rewrite of every component? The alias layer maps old names to new values in a single `:root` block. No component changes. Old tokens work, new tokens work, they all resolve to the same values. The comment `"design-system tokens that are already named correctly are NOT redefined here, so the Apple values win"` captures the principle: the bridge is additive-only, not a full override.

---

## Website angle

- **"Dark and light, one toggle. No exceptions."** — Every one of Atmosphor's 18-integration surfaces (knowledge graph, live investigation timeline, ingestion field-selector, evidence charts, cited case file) switches themes by flipping a single HTML attribute. The entire visual contract is a set of named semantic tokens; zero per-component dark-mode code exists.

- **A visual language built for live AI reasoning.** The investigation timeline's connected-dot rail, running/done dot states, scanning sweep animations, and chart-skeleton loaders were designed as a system for showing multi-stage AI work in progress — not adapted from a generic component library. Users see exactly which of the 11 RJR stages is active, with appropriate motion that stops when the system stops.

- **Apple-grade design tokens at startup scale.** A 9-step type scale, 4-level surface hierarchy, 7 named z-index layers, and a single interactive accent color give Atmosphor the visual polish of a mature product without the maintenance burden of per-component theming. The system is adopted by every component in the codebase through a single `@import` with zero churn on the existing component tree.
