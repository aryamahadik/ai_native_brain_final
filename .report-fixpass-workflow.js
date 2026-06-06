export const meta = {
  name: 'report-fixpass-narrow-premium',
  description: 'Fix the investigation output for the narrow chat column: timeline->dropdown, Apple spacing, chart-switcher popover alignment, container overflow/alignment, premium charts — then validate',
  phases: [
    { title: 'Fix', detail: '5 agents in parallel, one file-set each, narrow-column premium + self-audit' },
    { title: 'Validate', detail: 'authoritative narrow + wide, both themes, all fixes' },
  ],
}

const FE = '/Users/aryamahadik/Documents/final_ai_brain/frontend'
const R = FE + '/components/report'
const BRIEF = R + '/REPORT_FIXPASS_BRIEF.md'

const COMMON = `FIRST read ${BRIEF} (the fix-pass contract), plus ${R}/REPORT_REDESIGN_BRIEF.md (premium language) and ${R}/REPORT_DESIGN_SYSTEM.md (shared .rb-* API). Tokens in ${FE}/app/design-system.css. Edit ONLY your owned files. NO per-block left rails/stripes/cards. Do NOT touch core brain/read R0-R11 logic. THE #1 CONTEXT: the report renders in a NARROW chat column (~480-760px) — design and VERIFY at ~560px first (resize the preview), then confirm wide. Match OUR dark Apple theme (not marketing gradients). Verify LIGHT: re-read files for valid JSX/CSS, at most one preview_eval, do NOT spam screenshots (parallel HMR). After implementing, run the brief's 3-question audit (not-AI / navigation / density+alignment at narrow width) on YOUR section and ITERATE until all three are YES. Be GENEROUS with spacing — "too compact" is the user's loudest complaint — but no wasteful voids.`

phase('Fix')
const AGENTS = [
  { label: 'A1-shell-spacing', files: `${R}/report.css, ${R}/ReportView.js, ${R}/SectionBlock.js`,
    task: `Own the report's overall RHYTHM and the shell. (a) Add real AIR: more breathing room BETWEEN sections and between blocks, and make the collapsed-accordion header row clean + comfortable at narrow width (the "Low confidence · 2 charts" header must be aligned, spaced, never cramped). (b) FORCE the timeline section to be a collapsed dropdown on EVERY run regardless of stored layer — in SectionBlock make it collapsible for the timeline (e.g. isCollapsible = layer===2 || layer===3 || section.kind==='timeline' || section.id==='timeline'), collapsed by default. (c) Keep leadWithProse + the L1/L2/L3 disclosure intact; keep NO left rails. Tune the shared spacing so the whole report feels airy/premium like the reference, verified at ~560px.` },
  { label: 'A2-timeline', files: `${R}/blocks/TimelineBlock.js + /Users/aryamahadik/Documents/final_ai_brain/brain/read/report/sections.py`,
    task: `Timeline is endless (40+ events) and dominates the answer. (1) In sections.py set the "timeline" section to layer 2 (presentation only — a one-line layer change; do not touch reasoning). (2) In TimelineBlock.js: premium spacing when expanded (generous row spacing, the date/integration-dot/text/cite-chip/source all perfectly aligned on the spine at ~560px, text wraps cleanly with NO cut-off), and add a sensible cap with a quiet "Show all N events" toggle so even expanded it isn't a 40-row wall (default to ~8-10 most-significant/pivot events, expandable). Keep determinism (UTC, no wall-clock/randomness), hooks above early returns.` },
  { label: 'A3-charts-switcher', files: `${R}/blocks/ChartBlock.js, ${R}/charts/lineCharts.js, ${R}/charts/catCharts.js, ${FE}/components/viz/vizTheme.js`,
    task: `(1) FIX the chart-switcher popover alignment: the trigger button and its dropdown must stay together and the popover opens aligned to the trigger (never "button left, menu opens right"). At narrow width the chart head must not wrap the switcher away from its popover — keep the trigger pinned with its menu (consider anchoring the popover to the trigger, and/or preventing the head from wrapping the switcher to a different side). (2) PREMIUM charts matching the reference (clean product-dashboard look): readable axis ticks + labels + legend using the app type scale + tabular-nums + ink tokens via vizTheme, crisp bars/lines, comfortable chart padding, fully legible in a ~560px column, tracks light+dark. Keep the vertical popover menu, the de-bordered canvas, and only renderable alternatives. Do NOT reintroduce nested .rb-chart.` },
  { label: 'A4-kpi-evidence-coverage', files: `${R}/blocks/KpiRow.js, ${R}/blocks/EvidenceTable.js, ${R}/blocks/CoverageStrip.js`,
    task: `Narrow-column alignment + AIR. KpiRow: tiles breathe, value+delta never jam, labels aligned, the grid wraps cleanly at ~560px (2-up) without a void. EvidenceTable: must NEVER clip/cut-off text at narrow width — make it responsive (horizontal scroll wrapper or a stacked/condensed layout on narrow), comfortable cell padding (~12px 16px), header vs body contrast correct, entail badge + cite chips aligned. CoverageStrip: the 18 chips wrap cleanly with room, dim/lit clear, trust line a single calm caption. Generous, premium, aligned.` },
  { label: 'A5-causal-prose-ruled-caveats-actions', files: `${R}/blocks/CausalChain.js, ${R}/blocks/ProseBlock.js, ${R}/blocks/RuledOut.js, ${R}/blocks/Caveats.js, ${R}/blocks/ActionBar.js`,
    task: `Narrow-column alignment + AIR across these blocks. CausalChain is the priority: at narrow width the swimlane event cards OVERLAP when events cluster in time (fix: stack/space them, never overlapping/clipping), the DAG must fit or scroll horizontally without overflow, step cards wrap cleanly — every label aligned, nothing cut off. ProseBlock: generous line-height (1.55-1.65), comfortable paragraph spacing. RuledOut/Caveats: rows breathe, no clipping, asymmetric padding. ActionBar: buttons wrap cleanly at narrow width. Keep CausalChain determinism + hooks-above-early-returns; keep the ONE amber accent on Caveats.` },
]
const fixes = await parallel(AGENTS.map((a) => () =>
  agent(`You are the ${a.label} fix agent. ${COMMON}

You OWN: ${a.files}. Touch nothing else.

TASK: ${a.task}

Return: what you changed (per file), how it reads at ~560px, and your 3-answer self-audit (not-AI / navigation / density+alignment-at-narrow).`, { label: a.label, phase: 'Fix' })
))

phase('Validate')
const validation = await agent(`You are the VALIDATOR for the investigation-output fix pass. Read ${BRIEF}. A dev server is on :3007 -> /report-preview (wide) and /report-preview?lead=0 (chat mode), rendering frontend/.report-fixture.json. Find the serverId via preview_list.

VERIFY AT TWO WIDTHS — resize to ~560px (the real chat column) AND ~1100px (wide):
1. Timeline is now a COLLAPSED dropdown (not 40 rows expanded inline); expanding it works and reads clean.
2. Spacing is AIRY/premium at ~560px — not compact, not void. Sections + blocks breathe; prose line-height comfortable.
3. Chart-switcher: trigger + popover aligned (open one — it must appear aligned to its trigger, vertical menu); no "button-left menu-right".
4. NO text cut off / overflow / misalignment in ANY container at ~560px: KPI, evidence table (scrolls/responsive, no clip), swimlane (no overlapping cards), DAG (no overflow), collapsed accordion headers (clean/aligned), coverage chips.
5. Charts are premium + readable at ~560px (axis/labels/legend legible, crisp marks), track light+dark.
6. No regressions: all sections render, all charts render (no stubs/empties/nested .rb-chart), preview_console_logs has no errors (Cannot read properties / hook-order / hydration are real; nextjs-portal is a false positive), both themes readable.

Report a PASS/FAIL table for the 6 + any remaining issues (file + symptom + fix). Read-only; do not edit. If the server is thrashing, say so and base it on a careful code read at narrow width.`, { label: 'validate', phase: 'Validate' })

return { fixes: fixes.map((r, i) => ({ agent: AGENTS[i].label, summary: r })), validation }
