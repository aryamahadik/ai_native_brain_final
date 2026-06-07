# Investigation Output — Woven Flow v2 (the contract)

The user's verdict on the current output: **the charts are bigger than the text and
overwhelm it; there is too much scrolling; sections are dumped behind a "full breakdown"
instead of being explained; the evidence graph repeats what the prose already said; the
whole thing feels uncertain — floating space, off alignment, off padding/margins.**

Mission: rebuild the investigation answer into ONE flowing, premium, Perplexity-style
case file where the AI text is the spine and small supporting visuals drop in inline, in
the right place, at the right time. Steve-Jobs-grade certainty. This is a FRONTEND
redesign — the backend (R0–R11 + the R12 composer) is NOT touched.

---

## THE VISION (what "done" looks like)

1. **Text is the spine and is visually DOMINANT.** The investigation narrative reads as
   flowing, premium body copy — larger and heavier than any visual. A graph must read
   **smaller and lighter than the surrounding text**, never overwhelm it.
2. **Every section is introduced by AI text.** Before any visual, a short grounded
   lead-in sentence says what it shows and why it matters to the question — then the
   visual appears. prose → lead-in → small visual → prose → lead-in → small visual …
3. **One visual per section, max — and only when it adds signal.** Pick the single best
   chart/graphic for each section. Never show two charts for one section. Never show a
   chart that adds nothing (≤1 datapoint, or a duplicate of one already shown). No spam.
4. **No "full breakdown" dump.** Everything that used to hide behind the toggle
   (causal, evidence, territories, ruled-out, caveats, coverage, …) is woven INTO the
   flow at its natural place, each with its own AI lead-in. The global breakdown toggle
   is removed. (Genuinely raw detail — e.g. a 40-row event list — may sit behind a tiny
   inline "show all" affordance on its own section, not a global dump.)
5. **Placement is DYNAMIC per query and covers all edge cases.** Which sections exist,
   which narrative beats exist, and which charts are worth showing all vary per
   investigation. The flow adapts. It never crashes, never leaves a floating void, never
   emits an empty cluster.
6. **No repetition between prose and visuals.** The causal "How it connects" must be a
   compact relationship graphic, NOT a re-listing of the same signal text the prose
   already wrote. If a visual would only restate the prose, cut it to its lead-in.
7. **It STREAMS.** The prose types in; each lead-in + its visual fade in the moment the
   narrative beat that introduces it has finished typing. Reduced-motion → appear calmly,
   no transform.
8. **It feels CERTAIN.** Tight, deliberate vertical rhythm (far less scrolling). Perfect
   alignment — prose and every visual share one left edge / measure. No floating empty
   space, no lonely half-empty container, no asymmetric-by-accident margin.

Reference feel: a premium AI chat answer with clean inline artifacts (flowing prose, then
a small tidy chart, then more prose), in OUR dark/light Apple theme.

---

## HARD RULES (never violate)

- **Frontend only.** Do NOT touch `brain/read/` (R0–R11) or the R12 composer. The prose
  (`result.answer`) and the report (`result.report.sections`) arrive as-is.
- **No invented data / no hallucination.** Render only grounded values that exist in
  `result.report.sections[].blocks` or `result` (numbers, tool names, entities, dates).
  Defensive `?.` everywhere. A lead-in may only state numbers/facts that are present.
- **Apple design tokens only** (`app/design-system.css`: `--s-*`, `--t-*`, `--ink*`,
  `--hairline`, `--accent`, radii, motion). No hardcoded hex except chart series via
  `vizTheme`.
- **No per-block cards / left rails / accent stripes / boxes.** Cohesion = shared type +
  spacing rhythm + restraint. The only sanctioned hairline is `.rb-foot`.
- Respect `prefers-reduced-motion`. Valid JSX/CSS, compiles clean.
- Must look premium at the REAL narrow chat width (**~520–560px**, resizable split-pane)
  AND wide, in DARK and LIGHT.

---

## CONTRACTS — code to these exactly (so the pieces compose)

### `lib/flowNarration.js` (NEW)
```
export function narrateSection(section, result) -> string | null
```
- Returns a SHORT grounded lead-in for the section (≤1 sentence; at most two short
  clauses) built ONLY from the section's real block data + `result` (counts, tool names,
  entities, money, dates). Returns `null` when no lead-in is warranted (the prose already
  covers it, or the section is self-evident).
- Phrasing must VARY by section kind and read like a person wrote it — never a robotic
  uniform template ("N items."). Connect the visual to the question. Examples (shape, not
  literal): causal → "Three signals from GitHub, Datadog and Confluence resolve to the
  same v2.2.1 deploy — here's the chain."; finance → "Stripe logged $X in failed charges
  across N declines."; ruled-out → "Two competing theories were tested and dropped."
- Deterministic. Never invents a number that isn't in the data.

### `lib/flowPlan.js` (NEW)
```
export function buildFlowPlan({ prose, sections, result }) -> { items: [...] }
export function pickBestVisual(section) -> block | null
```
- `pickBestVisual`: for a section with multiple chart blocks, return the single most
  informative one (most datapoints / clearest signal); for a non-chart section return its
  primary block; return `null` if nothing is worth showing as a visual (then the section
  is lead-in-only or dropped).
- `buildFlowPlan`: parse `prose` into ordered beats via the `## What happened` /
  `## Measured impact` / `## Verdict` markers (+ the leading text = `lead`; if no markers,
  one `lead` beat = the whole prose). Produce `items` in final render order. Item types:
  - `{ type:'prose', key, title, text, start, end }` — a narrative beat with char offsets
    into the FULL prose (streaming needs offsets).
  - `{ type:'visual', sectionId, section, narration, block, revealAfter }` — one woven
    section: its grounded lead-in (`narration`), the chosen `block` (from pickBestVisual),
    and `revealAfter` = the char offset (the end of its anchoring beat) after which it
    reveals while streaming.
- **Placement mapping** (assign each present section to a beat; if its beat is absent,
  cascade to the nearest present beat; preserve report section order within a beat):
  - after `happened` → `timeline` (its chart only), `causal`, `evidence`
  - after `impact` → `kpis`, `impact`, `territory-*`
  - after `verdict` (the last beat) → `ruled-out`, `caveats`, `actions`, `coverage`
  - `appendix`, `verdict-sticky`, `verdict-headline`, `tldr` → dropped (prose restates).
- **Dynamic + robust:** only include sections that exist AND whose `pickBestVisual`/
  narration yields something; drop empty/duplicate charts; no prose → weave all sections
  after the lead; no sections → prose only; never crash; never emit an empty visual.

### `components/InvestigationFlow.js` (the integrator)
Consumes `buildFlowPlan` + `narrateSection`. Renders each `prose` item with
InvestigationAnswer's `.case-*` prose + `CiteChip`, and each `visual` item as a small
lead-in line (`.iflow-leadin`) followed by `<SectionBlock forceOpen>` carrying ONLY the
picked block. Owns the flow column rhythm (one shared left edge), the tight prose↔visual
spacing, the lead-in styling, the streaming reveal (reveal a visual once
`typedLen >= revealAfter`), and the small/supporting visual treatment. The global
"Show the full breakdown" toggle is REMOVED.

---

## FILE OWNERSHIP (edit ONLY your set — disjoint, so parallel agents never collide)

- **F1 — Plan engine:** `lib/flowPlan.js` (new). Placement + `pickBestVisual` + chart
  importance filter + all edge cases. Pure functions, no React, no CSS.
- **F2 — Narration:** `lib/flowNarration.js` (new). Grounded, varied per-section lead-ins.
  Pure functions.
- **F3 — Charts (shrink to small/supporting):** `components/report/blocks/ChartBlock.js`,
  `components/report/charts/lineCharts.js`, `components/report/charts/catCharts.js`,
  `components/viz/vizTheme.js`. Compact canvas heights (target ~140–200px, NOT 280–320),
  thin bars, tight category gaps, small axis/label/legend fonts (~10–11px), tight chart
  margins, no dead whitespace around the plot, crisp + legible at 520px, dark+light.
  Charts must read SMALLER than a paragraph of body text.
- **F4 — Density A:** `components/report/blocks/KpiRow.js`, `EvidenceTable.js`,
  `CoverageStrip.js`, `ActionBar.js`. Compact, perfectly aligned, tabular numbers, no
  wasted space. Evidence compact and must NOT restate the prose (lean strip / tight table).
- **F5 — Density B:** `components/report/blocks/CausalChain.js` (a COMPACT relationship
  graphic — NOT repeated signal-text snippets; this is the repetition fix), `RuledOut.js`,
  `Caveats.js`, `TimelineBlock.js` (chart-first; any long event list behind a tiny inline
  "show all N" toggle), `ProseBlock.js`. Compact, aligned, no voids.
- **F6 — Shared CSS rhythm:** `components/report/report.css`. Tighten section / block /
  accordion / footer spacing (less vertical space; gaps over margins; airy-but-tight). Do
  NOT touch `InvestigationFlow.js` or its styled-jsx (F7 owns flow CSS).
- **F7 — Integrator:** `components/InvestigationFlow.js` (+ minimal `components/Message.js`
  ONLY if wiring requires). Owns the woven flow, lead-in styling, prose↔visual rhythm,
  streaming reveal, plan consumption, removal of the breakdown dump.

The lookup route and the no-report fallback in `Message.js` must keep working unchanged.

---

## AUDIT (Steve-Jobs lens — every agent self-audits and ITERATES until all YES)

1. **Text-dominant:** the narrative is the spine; charts read clearly SMALLER/lighter than
   the text — never overwhelming.
2. **One flow:** prose → lead-in → small visual → prose; EVERY shown section is introduced
   by AI text; nothing repeats what the prose said.
3. **No spam:** one visual per section max; only meaningful charts; no empty/duplicate ones.
4. **No dump, dynamic, robust:** no global breakdown toggle; all content woven at sensible,
   query-dependent places; graceful on every edge case (missing beats/sections/charts).
5. **Certain density:** tight, deliberate spacing at ~520px AND wide, DARK and LIGHT;
   perfect alignment; no floating voids; far less scrolling.
6. **Premium streaming:** visuals appear at the right time as the prose types; reduced-
   motion safe; compiles clean.

## VERIFY (light per builder; the validator does the authoritative pass)
Re-read your file(s) for valid JSX/CSS. Do NOT start a dev server or spam screenshots
during the build phase (parallel HMR). The validator runs `next build`, renders
`/report-preview` (wide) and `/report-preview?lead=0` (chat/woven) at ~540px and wide,
dark+light, and returns the defect punch-list. Compile-clean + audit-pass is the bar.
