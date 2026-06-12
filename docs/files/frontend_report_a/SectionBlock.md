# SectionBlock.js — Section shell: auditability furniture + plug-in block registry dispatch

**`frontend/components/report/SectionBlock.js`** · subsystem: Frontend · Report Renderer A (view, causal, evidence, charts shell, kpis) · ~251 lines · **Next.js frontend** (React client component; runs in the browser, never on the server-render path for block content).

---

## What it is

`SectionBlock` is the universal section shell for the AI-generated investigation report. Every
section in the `ReportSpec` — the TL;DR, impact charts, evidence table, causal chain, ruled-out
theories, caveats, timeline — is rendered through this single component. It contributes the
auditability furniture that every section must carry: a confidence pill (High / Medium / Low /
Unverifiable), a human-readable reason caption, and provenance chips that name which of the 18
SaaS integrations the data came from — each dot colored by the integration's canonical hue. It
then dispatches the section's typed blocks to the correct renderer via a registry map passed down
from `ReportView`, making the shell completely decoupled from any specific block type.

---

## Where it sits

**Upstream caller:** `ReportView.js` — the only component that instantiates `SectionBlock`. It
constructs the `REGISTRY` map (`{ prose: ProseBlock, kpi_row: KpiRow, timeline: TimelineBlock,
chart: ChartBlock, causal_chain: CausalChain, evidence_table: EvidenceTable, ruled_out: RuledOut,
caveats: Caveats, actions: ActionBar, coverage_strip: CoverageStrip }`), partitions sections into a
LEAD zone (open, no accordion) and a BREAKDOWN zone (behind a single toggle), and passes each
section to `SectionBlock` with:
- `section` — a `ReportSpec` section object (from the LLM-composed JSON in `brain/read/`)
- `registry` — the block-kind → renderer map
- `onOpenCitation` — callback to open the `CitationDetailPanel`
- `onAction` — stub action handler
- `forceOpen` — `true` for LEAD sections, suppressing the accordion
- `style` — `{ animationDelay: "Xms" }` for staggered reveal

**Downstream from SectionBlock:**
- Sub-components defined in-file: `Icon`, `SectionActions`, `Provenance`, `ConfidencePill`,
  `blockCountLabel` (all private helpers).
- Registry renderers: `ProseBlock`, `KpiRow`, `TimelineBlock`, `ChartBlock`, `CausalChain`,
  `EvidenceTable`, `RuledOut`, `Caveats`, `ActionBar`, `CoverageStrip` — each receives
  `{ block, section, onOpenCitation }`.
- Shared utilities: `intColor(integration)` and `cleanLabel(s)` from
  `@/components/viz/vizTheme`.

**Data source:** the `section` prop is a slice of the `report.sections` array in the structured
`ReportSpec` JSON object produced by the read-path synthesizer (`brain/read/synthesize.py`) and
delivered to the frontend via the `/api/investigate` SSE stream. No DB reads occur at this layer.

---

## Code walkthrough

### `Icon({ name, w = 14 })` — SVG sprite helper (lines 7–13)
Renders a single `<svg>` element using the app's shared `#i-*` sprite sheet. Takes the icon `name`
and an optional width `w` (default 14 px). Returns `null` silently if `name` is falsy — used
throughout the file as a safe-to-omit decoration. The `aria-hidden` attribute keeps it invisible
to screen readers; all interactive labels carry their own visible text.

### `CONF_LABEL` — confidence label map (lines 16–21)
A static object mapping the four confidence levels emitted by the read-path NLI gate to
human-readable strings:
```js
{ high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence', unverifiable: 'Unverifiable' }
```
These labels surface in the `ConfidencePill` tooltip and display text. The four levels directly
correspond to the calibrated confidence chain in `brain/read/synthesize.py` where the NLI
gate caps a causal hypothesis at "medium" — "high" requires verbatim entailment from evidence.

### `actionClass(kind)` — button modifier helper (lines 23–28)
Maps a `ReportSpec` action's `kind` string to a BEM modifier CSS class:
- `'primary'` → `'report-section-action--primary'`
- `'danger'` → `'report-section-action--danger'`
- anything else (secondary, tertiary, undefined) → `''` (neutral)

### `SectionActions({ actions, onAction })` (lines 30–48)
Renders a row of `<button>` elements for any actions attached to the section spec. Each button
carries the optional icon (via `Icon`), the label passed through `cleanLabel` (stripping any LLM
markdown leakage), and fires `onAction(a)` on click. Returns `null` when `actions` is empty or
absent. The parent (`SectionBlock`) explicitly suppresses this bar when `section.kind === 'actions'`
(line 231) to prevent duplication: the `ActionBar` block renderer already renders the same buttons
as a full-width block, and re-rendering them at the section level would squeeze the title into a
one-word-per-line column layout.

### `Provenance({ tools })` (lines 50–62)
Renders an inline row of colored "chip" badges, one per integration name in the `tools` array.
Each chip carries a colored dot via `intColor(t)` — a golden-angle HSL palette that gives each of
the 18 integrations a distinct, calm, non-alarming hue (47% saturation, 62% lightness). The dot is
purely visual; the integration slug is the text label. Returns `null` for empty or absent `tools`.
This is the primary mechanism by which the report tells the reader WHICH data sources back a given
finding.

### `ConfidencePill({ confidence })` (lines 64–75)
Renders a `<span>` with a BEM modifier class `report-conf-pill--{level}` where `level` ∈
`{ high, medium, low, unverifiable }`. The `title` attribute shows either `confidence.why` (the
reason from the read-path reasoning chain) or the label from `CONF_LABEL` as a fallback. Returns
`null` when `confidence?.level` is absent. The pill's visual style is entirely CSS-driven by the
modifier class; the component provides only the data binding.

### `blockCountLabel(blocks)` — content-aware accordion hint (lines 80–114)

This is a non-trivial content analysis function. When a section is collapsed (accordion), the
collapsed header needs to tell the reader what is hidden so they can decide whether to expand. A
plain item count ("3 items") is not useful. This function inspects the `blocks` array and returns
a semantically meaningful label by checking block kinds in priority order:

1. **`coverage_strip`** — counts contributing sources: `"N/18 sources"`.
2. **`evidence_table`** — counts rows: `"N claim(s)"`.
3. **`ruled_out`** — counts items: `"N theory/theories"`.
4. **`caveats`** — counts cards: `"N caveat(s)"`.
5. **`timeline`** — counts events: `"N event(s)"`.
6. **`causal_chain`** — counts `steps` or `dag.nodes`: `"N step(s)"`.
7. **`chart`** blocks — counts all chart blocks: `"N chart(s)"` (used for territory panels,
   impact sections).
8. **`kpi_row`** — counts KPIs: `"N metric(s)"`.
9. **Prose/appendix fallback** — sums `items` and `bullets` arrays across all blocks; if any,
   `"N item(s)"`; otherwise falls back to block count.

The `N` helper normalizes a value to array length; `plural` emits singular vs plural form.

### `SectionBlock` — default export (lines 135–250)

The main component.

**Props destructured:**
```js
{ section, registry, onOpenCitation, onAction, forceOpen = false, style }
```

**Collapsibility logic (lines 143–152):**
```js
const layer = section?.layer;
const isTimeline = section?.kind === 'timeline' || section?.id === 'timeline';
const isCollapsible = !forceOpen && (layer === 2 || layer === 3 || isTimeline);
const [open, setOpen] = useState(!isCollapsible);
```
Three sources of collapsibility:
- `layer === 2` or `layer === 3` — the ReportSpec's structural depth signal.
- `isTimeline` — **unconditionally collapsed** regardless of its stored `layer`. This is a
  deliberate product override: a real investigation timeline contains 40+ events; rendering them
  expanded inline would make the answer endless. The comment explains this is a guard for
  "older/standalone specs too" — future-proof against composer changes.
- `forceOpen` (LEAD zone) — overrides all of the above; LEAD sections always render open with no
  accordion chrome.

Initial state: `useState(!isCollapsible)` — collapsed-by-default when collapsible, open by
default otherwise.

**Block rendering — `renderBlocks()` (lines 161–192):**
Iterates `section.blocks`, looks up each `block.kind` in `registry`, and renders the matched
component. Two safety behaviors:
1. **Unknown kind → labeled stub, never crash.** If `registry[block.kind]` is undefined, renders
   `<div className="rb-stub" data-kind={block.kind}>` with the kind name and "no renderer" text.
   This means a new block type in the backend's ReportSpec will not break the UI — it shows a
   visible placeholder.
2. **Duplicate heading dedup (lines 178–181):** Before passing the block to its renderer, checks
   whether the block's `title` (lowercased, markdown-stripped) equals the section's `title`. If
   so, the block receives `{ ...block, title: undefined, reason: undefined }` — the duplicated
   heading is stripped. Examples the comment cites: "TL;DR" prose inside the "TL;DR" section,
   "How it connects" inside the causal section. Prevents the double-header anti-pattern where an
   LLM-composed spec echoes the section title inside the block.

**Header construction — `head` (lines 194–234):**
The header always renders. Its content depends on collapsibility:
- **Collapsible:** title is a `<button>` with `aria-expanded` + a chevron icon. Clicking toggles
  `open`. The reason caption and provenance chips are deferred to the expanded body
  (`(!isCollapsible || open)` guard at lines 222–225) — when collapsed, the header is a single
  quiet line.
- **Open (non-collapsible):** title is an `<h2>` element. Reason caption and provenance always
  visible.

In both cases the header carries:
- `ConfidencePill` — from `section.confidence`.
- `section.when` — a timestamp/period label if present.
- `countLabel` — the `blockCountLabel` result (only computed when `isCollapsible`).
- `SectionActions` — suppressed when `section.kind === 'actions'`.

**Root element (lines 237–248):**
```jsx
<section
  className={`report-section${collapsibleClass}${openClass}`}
  data-kind={section.kind}
  data-section-id={section.id}
  data-layer={layer || 1}
  style={style}
>
```
The `style` prop carries the animation-delay for the staggered reveal (set by `ReportView`). The
`data-*` attributes allow CSS selectors and test queries to target specific section types.

The accordion body (`report-accordion-body`) renders blocks only when `open` is true — a
conditional render, not a CSS `display:none` hide, so unexpanded sections never render their
potentially heavy block trees.

---

## Data in → Data out

**Inputs (props):**

| Prop | Type | Source |
|---|---|---|
| `section` | `ReportSpec` section object | LLM-composed JSON from `brain/read/synthesize.py` |
| `section.layer` | `1 \| 2 \| 3` | Structural depth; composer sets 2/3 for detail sections |
| `section.kind` | string | e.g. `'tldr'`, `'timeline'`, `'causal'`, `'evidence'` |
| `section.id` | string | Stable section identifier |
| `section.blocks` | `Block[]` | Typed block objects; each has `kind` + kind-specific fields |
| `section.confidence` | `{ level, why }` | Calibrated confidence from NLI gate |
| `section.provenance` | `string[]` | Integration slugs backing this section |
| `section.reason` | string | Human-readable caption for the section |
| `section.when` | string | Optional temporal label |
| `section.actions` | `Action[]` | Optional CTA buttons |
| `registry` | `{ [kind]: Component }` | Passed from `ReportView`; maps block kinds to renderers |
| `onOpenCitation` | `(nodeId, ref) => void` | Opens `CitationDetailPanel` |
| `onAction` | `(action) => void` | Action handler (stub in current build) |
| `forceOpen` | `boolean` | `true` for LEAD zone sections |
| `style` | `CSSProperties` | Animation delay from `ReportView` stagger |

**Outputs (rendered UI):**

- A `<section>` element with BEM classes and `data-*` attributes for CSS targeting.
- Collapsible (`layer 2/3` or timeline) or open (`layer 1` or `forceOpen`) depending on state.
- Header: title text, confidence pill, temporal label, content-count hint (collapsed only), reason
  caption, integration provenance chips, action buttons.
- Body: `renderBlocks()` dispatches to registry renderers; unknown kinds produce a visible stub
  rather than crashing.
- Duplicate section-title headings in blocks are silently stripped before the block receives its
  props.

---

## The moat

**1. Provenance is structural, not decorative.**
Every section that reaches `SectionBlock` has already passed through the read-path NLI gate and
the evidence grounding chain in `brain/read/`. The `provenance` and `confidence` fields are not
editorial labels — they are computed artifacts: provenance is derived from which integrations
contributed survivors to the investigation scope, and confidence is capped by the NLI check (a
causal hypothesis can never be "High" unless the evidence verbatim entails it). `SectionBlock`
surfaces these artifacts as first-class UI elements — the colored integration dots and the
confidence pill — so the PM reading the answer can see at a glance whether a finding is backed
by three integrations or one, and whether the AI's confidence is calibrated. A competitor rendering
LLM output as plain text loses this entirely.

**2. Anti-hallucination: the confidence cap is visible.**
The NLI gate in the synthesizer explicitly caps causal hypotheses at "medium." `ConfidencePill`
makes that cap visible in the UI — a "Medium confidence" pill on a root-cause finding is the
product telling the user "this is the best-supported hypothesis, not a proven fact." No
over-promising. A product that just renders the LLM's prose answer without a grounded confidence
signal would silently present speculation as fact.

**3. Registry dispatch prevents UI crashes on spec evolution.**
The LLM-composed `ReportSpec` can emit new block kinds as the backend evolves. The `rb-stub`
fallback means no new block kind will crash the UI — it degrades gracefully to a labeled
placeholder. This is significant at the rate the read-path is being extended (11 block types in
the current registry, more queued).

**4. Content-aware collapse hint.**
`blockCountLabel` inspects the real semantic content — "4 claims" vs "3 theories" vs "7 events"
— not a generic item count. This is a small but meaningful UX decision: it tells the PM whether
expanding a section is worth their time before they click. The function handles 9 block-kind
branches and falls back gracefully.

**5. Timeline forced-collapse guard.**
The unconditional collapse of the timeline section (regardless of its stored `layer`) is a
product decision encoded in the component, not left to the LLM composer. A 40-event timeline
rendered open inline would bury the conclusions. The guard is future-proof — it fires even for
older or standalone specs where the composer hasn't yet set `layer: 2`.

**6. Duplicate heading dedup.**
LLM composers naturally echo the section title inside the first block (e.g., "TL;DR" as both
section title and block title). The dedup logic (`cleanLabel` comparison, strip on match)
prevents double-headed sections without requiring the composer to be perfect. This is a
robustness layer against LLM spec variance.

---

## Website angle

- **"Every finding is signed."** The confidence pill and integration provenance chips are
  structural artifacts computed from the NLI gate and the evidence chain — not editorial labels. PMs
  see exactly which tools backed a finding and whether the AI's confidence is calibrated, before
  reading a single word of prose.

- **"The report adapts to what you need."** Lead sections (verdict, KPIs, impact) are always open;
  the 40-event timeline, causal graph, evidence table, and ruled-out theories collapse behind a
  single "full breakdown" toggle. The default read is the answer, not a wall of data — the detail
  is one click away when you need to audit it.

- **"Graceful by design."** Unknown block types produce a labeled placeholder, never a crash.
  Duplicate headings are silently deduped. The timeline is always collapsed regardless of spec
  vintage. These are the engineering details that make a product feel solid in production.
