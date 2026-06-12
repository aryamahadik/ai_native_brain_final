# Frontend · Design System & Theming

## Thesis

Atmosphor's CSS layer is not a stylesheet collection — it is a visual contract enforced at the token level. `design-system.css` defines ~120 named custom properties (colors, surfaces, ink hierarchy, elevation, spacing, type scale, motion easing, z-index layers) and a single `[data-theme="dark"]` override block that remaps every token that changes. Every one of the ~2,874 lines across eight component CSS files consumes only those tokens — no hardcoded hex values except in the one file that deliberately breaks the rule and documents exactly why. The result: the entire 18-integration product — live investigation timeline, cited case-file report, react-force-graph-2d KG explorer, Airbyte-style ingestion tool, chat shell — switches between full dark and light mode by toggling one HTML attribute on `<html>`. No component JS, no conditional class names, no per-component dark mode logic. Beyond theming, the system encodes the product's evidence epistemology directly in CSS: confidence pills have four semantic states (`--high` / `--medium` / `--low` / `--unverifiable`), citation chips distinguish factual grounding (`rb-cite--fact`, accent-colored) from telemetry counts (`rb-cite--telemetry`, warning-colored), and hypotheses can be visually ruled out with a CSS strikethrough — vocabulary items that do not exist in any generic design system and that a competitor copying individual components cannot reconstruct without understanding the investigation model.

---

## Architecture & data flow

```
layout.js (Next.js root)
  └─ blocking inline script: localStorage.theme → html[data-theme]  (prevents FOUC)
  └─ @import globals.css
        └─ @import design-system.css          ← token authority (~1,490 lines)
               :root { --accent, --ink, --canvas, --shadow-*, --r-*, --s-*, --t-*, --ease-*, ... }
               [data-theme="dark"] { overrides for every token that changes }
        └─ :root { legacy alias bridge }       ← globals.css (~159 lines)
               --chat-bg → var(--canvas)
               --border   → var(--hairline)
               ... (~40 aliases; tokens already correct are NOT re-aliased)
        └─ App.css (~209 lines)                ← outer shell layout
               .app, .main, .topbar, .messages-area, .empty-stage, .scroll-bottom-btn

Each React component imports its own CSS:
  GraphPage.js       → GraphPage.css          ← filter rail + glass chrome + node sheet
  Investigation.js   → Investigation.css      ← live RJR timeline + thinking states
  Message.js         → Message.css            ← bubbles + markdown renderer + citations
  IntegrationsPage.js → IntegrationsPage.css  ← pipeline UI + walkthrough cards
  IntegrationConnect.js + FieldSelector.js
                     → integrations/integrations.css  ← explicit dual palette (exception)
  report/ReportView.js + report/blocks/*
                     → report/report.css      ← .rb-* block-renderer design contract
  Sidebar.js         → Sidebar.css            ← conversation list chrome
  ChatInput.js       → ChatInput.css          ← composer / send box

Runtime toggle:
  theme switcher → html.dataset.theme = "dark" | "light"
    → ALL var() references in ALL component CSS files instantly re-resolve
    → zero JS re-render, zero per-component dark mode logic
```

**Shared tables / endpoints:** none — these files have no coupling to ArcadeDB, the brain pipeline, or the FastAPI server. Dynamic values (per-integration colors, animation delays per section index) are injected as inline styles by the React components at runtime.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`files/frontend_css/global_design_system.md`](files/frontend_css/global_design_system.md) | Token authority (`design-system.css`) + alias bridge (`globals.css`) + outer shell (`App.css`); ~1,858 lines total | Single `[data-theme]` flip switches the entire product; alias bridge adopts the new system with zero component churn |
| [`files/frontend_css/component_theming.md`](files/frontend_css/component_theming.md) | Eight component CSS files (~2,874 lines) covering the KG explorer, investigation timeline, chat messages, integrations pipeline, field-selection tool, case-file report, sidebar, and composer | Evidence epistemology — confidence, provenance, entailment, citation type — encoded as first-class CSS vocabulary rather than text |

---

## Deep dive

### `design-system.css` / `globals.css` / `App.css` — global token foundation (~1,858 lines)

`design-system.css` is the single source of truth for every visual value in the product. The token taxonomy is deliberate: one accent color (`--accent: #0066cc`) drives all interactive affordances so the UI never feels noisy; four ink levels (`--ink` through `--ink-4`) replace additional hue choices for text hierarchy; four named surfaces (`--canvas`, `--parchment`, `--pearl`, `--sunken`) encode reading depth without per-component shadows; seven named z-index layers (`--z-nav: 100` through `--z-palette: 700`) prevent stacking collisions across dropdowns, modals, toasts, and the command palette. The `[data-theme="dark"]` override block remaps only the tokens that change — `--canvas: #161617`, `--ink: #f5f5f7`, `--accent: #2997ff` — so flipping `html[data-theme]` at the root is the only toggle needed; all 60+ component classes downstream re-resolve instantly with zero JS.

`globals.css`'s entire job is backwards-compatibility via an alias bridge: a single `:root` block maps every legacy token name (`--chat-bg`, `--border`, `--radius-md`, etc.) onto its design-system equivalent. Crucially, tokens that are already correctly named in both namespaces are intentionally not re-aliased ("so the Apple values win"), making the bridge additive-only. The `prefers-reduced-motion` block collapses all animation to `0.01ms` globally, but explicitly carves out functional loading spinners (`inv-spinner-ring`, `intg-spinner`, `.spin`) at `0.75s infinite` — a user who needs reduced motion still needs to know async work is in progress.

`App.css` styles the outer viewport-locked shell: `html { overflow: hidden }` with scrolling confined to named scroll containers (`.messages-area`, `.chat-scroll-wrapper`), the topbar's `backdrop-filter: saturate(180%) blur(20px)` frosted-glass chrome, and the sidebar collapse as a pure CSS width transition (no JS `display:none`). The `.empty-stage` landing has extra `padding-bottom` specifically to center the Atmosphor logo above the composer rather than the entire viewport.

### Component CSS suite — eight files, ~2,874 lines

**`GraphPage.css` (529 lines):** Styles the filter rail, floating glass chrome, and node-detail side sheet of the KG explorer. The floating controls — count badge, Fit/Refresh buttons, legend — all use the same glassmorphism formula: `backdrop-filter: blur(12px) saturate(1.4)` plus `color-mix(in srgb, var(--parchment) 80%, transparent)` surface, confined to overlays on the graph canvas and not applied to text-dense panels. The stats strip pattern used here — one `border` container with internal `border-left` dividers between children, never three nested boxes — appears identically in `IntegrationsPage.css`, establishing a consistent "one-rectangle, internal columns" data-strip idiom across the product. The node-detail sheet cascades its five sections in with `animation-delay` increments of `0.03s` per child for a perception of progressive reveal without a hard stagger.

**`Investigation.css` (405 lines):** The most animation-dense file; it communicates RJR stage state through motion rather than text. Five distinct states: pending (shimmer text at 1.8s linear infinite), running (icon scale breathe at 1.3s + downward flow spine gradient), done (icon pop at scale 0.7→1.08→1.0), atmos-wait (2.4s float), and thinking shimmer (accent wave sweep on text via `background-clip: text`). The spine between the active and next stage becomes `linear-gradient(180deg, var(--accent) 0%, var(--hairline) 60%)` animated downward at 1.3s — visually implying data flowing to the next stage. The `prefers-reduced-motion` exception for `.inv-thinking-live` is explicitly justified in a CSS comment ("a color shift, not movement or scaling") — a product decision encoded in the stylesheet. Live vs saved stagger is explicitly distinguished: `inv-timeline--live` adds no delay (latency on active stages would be perceptible), while the saved state uses a 35ms/stage cascade.

**`Message.css` (352 lines):** Defines both the chat bubble layout (asymmetric `border-radius: var(--r-lg) var(--r-lg) var(--r-xs) var(--r-lg)` tail shape for user messages) and a complete inline markdown renderer vocabulary — `.md-p`, `.md-h1`–`.md-h3`, `.md-ul/ol/li`, blockquote, link (hover-only underline via `border-bottom: 1px solid transparent` to avoid the default underline at small sizes), inline code, and horizontally scrollable tables. The streaming cursor is `2px × 1.05em background: var(--accent); animation: cursorBlink 0.85s`. Action row visibility uses `transition: opacity var(--transition-fast), visibility 0s linear var(--dur-1)` — the `var(--dur-1)` delay on `visibility` ensures the element fully fades before being removed from tab order, preventing keyboard navigation gaps.

**`IntegrationsPage.css` (278 lines):** Covers the Run AI Brain button, the four-stat pipeline strip, the 15-stage pipeline indicator, integration source cards, and the data-flow walkthrough panel. The "feeds next stage" divider in the walkthrough uses `border-top: 1px dashed var(--hairline-strong)` rather than solid — a single-pixel visual cue that data flows through rather than stops. Pipeline stage states follow the same semantic token pattern as the investigation timeline: running uses `background: var(--accent-weak); border-color: var(--accent-weak-line)`, done uses `background: var(--success); color: #fff` on the stage number circle, failed uses `var(--danger-weak)`.

**`integrations/integrations.css` (221 lines):** The one deliberate exception to the token-only rule. Because the app shell does not expose a `--surface` variable, inheriting panel backgrounds from parent tokens would leave them dark in light mode. The file declares an explicit dual palette scoped to `.ig-root` — dark as the default, light overridden via `:root[data-theme="light"] .ig-root`, `html.light .ig-root`, and `.light .ig-root` (three selectors to survive different theme-toggle implementations). The accent fallback differs between themes (`#6c8cff` dark / `#0066cc` light), matching the app's own accent swap. The field tree uses `display: grid; grid-template-columns: 22px 1fr auto` for pixel-precise tri-state checkbox / field name / fill-rate badge alignment. Toggle thumb motion uses `cubic-bezier(.3, 1.4, .5, 1)` (y1 = 1.4 overshoot) for tactile feel.

**`report/report.css` (607 lines):** The most architecturally complete file. It defines both the section shell (enter animation `rb-rise`: 8px translateY + opacity, documented as matching `.case-rise` app-wide) and the `.rb-*` shared design layer — a complete typography and component vocabulary consumed by all 17+ block-renderer components under `report/blocks/`. The `.rb-*` API includes: `.rb-metric` (28px / weight 700 / `font-variant-numeric: tabular-nums` for KPI numbers), `.rb-body` / `.rb-body--lead` (prose hierarchy), `.rb-mono` (IDs and timestamps), `.rb-foot` with `.rb-foot-spacer` (`flex: 1 1 auto` pusher for right-aligning trailing items), `.rb-entail` (18px evidence badge with `--confirms` / `--correlates` / `--insufficient` variants), `.rb-cite--fact` (accent-colored, KG-grounded citation) vs `.rb-cite--telemetry` (warning-colored, measured count citation), and `.rb-pill` (semantic status pill with five variants). Confidence is a first-class visual primitive via `.report-conf-pill` with `--high` (success-weak bg), `--medium` / `--low` (warning-weak), and `--unverifiable` (sunken bg, `--ink-3` text). Animation delays for section entrance are set inline by the ReportView component (not in CSS) so stagger is data-driven by section count.

**`Sidebar.css` (271 lines) + `ChatInput.css` (211 lines):** The sidebar collapses via `width: 0; min-width: 0; opacity: 0; border-right: none` — the `border-right: none` is critical to prevent a 1px ghost line remaining when collapsed. Active conversation rows use `box-shadow: inset 0 0 0 1px var(--hairline)` rather than a border change to avoid layout shift. The composer box focuses to `border-color: var(--accent-bright); box-shadow: var(--ring)` and errors to `border-color: var(--danger); box-shadow: 0 0 0 4px var(--danger-weak)`. The footer is a three-zone flex row (attach / controls / status+send) with `flex-wrap: wrap` so it degrades cleanly at narrow widths; the send button is transparent-bordered when inactive and solid accent-filled when the textarea has content.

---

## Moats in this subsystem

- **Single HTML attribute dark/light flip, no component JS.** All ~120 design tokens are defined in `:root` with a `[data-theme="dark"]` override block. Flipping `html.dataset.theme` re-resolves every custom property across every component simultaneously. Proof: zero per-component dark mode conditionals exist in any of the eight component CSS files (excluding `integrations/integrations.css` which uses its own scoped palette and documents why).

- **Alias bridge enables new design system with zero component churn.** `globals.css` maps ~40 legacy token names onto their design-system equivalents in a single `:root` block. No component file was modified to adopt the new token system. Proof: tokens already correctly named are intentionally not re-aliased ("so the Apple values win").

- **Evidence epistemology encoded as CSS vocabulary.** `.rb-entail--confirms` vs `--correlates` vs `--insufficient`, `.rb-cite--fact` vs `--telemetry`, `.report-conf-pill--high/medium/low/unverifiable`, and `.inv-assess .likely/.possible/.ruled_out` (with CSS strikethrough on ruled-out) are purpose-built for an evidence-grounded investigation tool. No generic design system has these primitives. Proof: a PM can distinguish a high-confidence KG-grounded fact from a telemetry-measured count from a ruled-out hypothesis entirely from visual treatment, without reading explanatory text.

- **Motion communicates AI reasoning state, not decoration.** The investigation timeline has five distinct animated states with different timing, direction, and intensity — each communicating something different about the RJR stage (upcoming / active / processing output / waiting / thinking). The `prefers-reduced-motion` carve-out for `.inv-thinking-live` is explicitly justified in a CSS comment as a color shift rather than movement. Proof: the thinking shimmer runs even under `prefers-reduced-motion: reduce` because it is the only "working" cue.

- **`prefers-reduced-motion` implementation with functional carve-outs.** The global rule collapses all animation to `0.01ms`, but explicitly restores loading spinners at `0.75s infinite`. Proof: `intg-spinner`, `inv-spinner-ring`, and `.spin` are listed by name in the exceptions block — these are not decorative; they indicate live async operations.

- **Glassmorphism scoped to functional overlays, not content.** `backdrop-filter: blur(12px) saturate(1.4)` appears only on floating chrome that overlays the graph canvas (count badge, action buttons, legend). It is not applied to text-dense panels or report sections. Proof: the three uses in `GraphPage.css` all share the comment "floating glass chrome shared look" and are the only uses in the eight-file suite.

- **Block-renderer design contract via `.rb-*`.** The 17+ report block-renderer components can be built or modified independently and will automatically produce a consistent document because their entire visual vocabulary is defined in one stylesheet. Proof: animation delays are injected inline by the React component (not hardcoded in CSS) so stagger is data-driven — the CSS is the contract, not the coordinator.

---

## For the website

- **"Dark and light, one toggle. No exceptions."** Every surface of the Atmosphor product — the live investigation timeline, cited case-file report, KG explorer, 18-integration field-selection tool, and chat shell — switches between full dark and full light mode by flipping a single HTML attribute. Zero component-level dark mode code exists. Drop in a side-by-side screenshot. Proof point: even the custom Airbyte-style integrations tool, which required its own explicit palette to work around a missing shell variable, ships both themes out of the box with the rationale documented in the code.

- **"Your investigation answer looks like a case file, not a chat bubble."** The report has a dedicated visual language: four-state confidence pills (high / medium / low / unverifiable), integration provenance chips, evidence entailment badges (confirms / correlates / insufficient), citation chips that distinguish factual from telemetry, and hypotheses that can be visually ruled out with a strikethrough. These vocabulary items do not exist in any generic component library. Show a screenshot of a report section with a `--high` confidence pill and an inline `rb-cite--fact` chip alongside an `rb-entail--confirms` badge.

- **"The AI's thinking is visible in real time, with purpose."** Every state in the 11-stage RJR investigation — pending, running, done, thinking, waiting — has a distinct animation: pending stages shimmer their title text, the active stage's icon breathes while its spine flows downward, done stages pop in with a spring overshoot. A PM watching a 45–60s investigation sees exactly which stage is active without a progress bar or status text, and without anxiety. Proof point: the animated spine gradient (`linear-gradient(180deg, var(--accent) 0%, var(--hairline) 60%)` flowing at 1.3s) was built specifically to imply data moving to the next reasoning stage.

- **"Apple-grade design discipline at startup scale."** A 9-step type scale with per-size letter-spacing (`-0.028em` at hero to 0 at body), 4-level surface hierarchy, 7 named z-index layers, a single interactive accent color, and an 8px base spacing grid give the product the visual coherence of a mature platform. The entire system is adopted by every component through a single `@import` with no rewrites to the existing component tree — the alias bridge pattern solved the migration problem declaratively.
