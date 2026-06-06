export const meta = {
  name: 'report-woven-flow-redesign',
  description: 'Weave the investigation prose + report visuals into ONE flowing, streamed, premium answer; then a Steve-Jobs "uncertainty" polish pass (spacing/alignment/certainty); then validate.',
  phases: [
    { title: 'Foundation', detail: 'build InvestigationFlow (prose woven with inline visuals + streaming) + wire Message.js' },
    { title: 'Polish', detail: 'parallel uncertainty fix: premium spacing/alignment/certainty per block + prose + rhythm' },
    { title: 'Validate', detail: 'authoritative Steve-Jobs uncertainty audit, narrow + wide, both themes' },
  ],
}

const FE = '/Users/aryamahadik/Documents/final_ai_brain/frontend'
const R = FE + '/components/report'
const BRIEF = R + '/REPORT_FLOW_BRIEF.md'
const COMMON = `FIRST read ${BRIEF} (the woven-flow contract + the UNCERTAINTY FIX + the PER-SECTION AUDIT), plus ${R}/REPORT_REDESIGN_BRIEF.md (premium language) and ${R}/REPORT_DESIGN_SYSTEM.md (shared .rb-* API). Tokens in ${FE}/app/design-system.css. Edit ONLY your owned files. Do NOT touch core brain/read R0-R11 logic. Match OUR dark/light theme. Design + VERIFY at the REAL narrow chat width (~520px) AND wide. Verify LIGHT: re-read for valid JSX/CSS, at most one preview_eval, do NOT spam screenshots (parallel HMR). After implementing, run the brief's 3-question audit and ITERATE until all YES — premium, flowing, and CERTAIN (no off-feeling empty space, perfect alignment, deliberate margins).`

// ── PHASE 1: FOUNDATION (the woven flow) ─────────────────────────────
phase('Foundation')
const foundation = await agent(`You are the FOUNDATION agent building the woven investigation flow. ${COMMON}

You OWN: ${FE}/components/InvestigationFlow.js (NEW), ${FE}/components/Message.js. (Put any flow-only CSS in InvestigationFlow's own styled-jsx — do NOT edit report.css; another agent owns it.)

Build EXACTLY the "ARCHITECTURE" section of ${BRIEF}: a new InvestigationFlow component that renders ONE woven answer — the prose (parsed via lib/parseCaseFile.js, rendered with the existing InvestigationAnswer prose styling / CiteChip) with the matching report visuals embedded INLINE at the right anchor points (kpis + impact charts after the impact/measured segment; actions after the verdict; the causal Evidence graph + evidence + territories + full timeline + coverage + ruled-out + caveats behind ONE "Show the full breakdown" toggle at the end). Pull visuals from the existing report REGISTRY + SectionBlock (use forceOpen for inline visuals). Stream: reveal each woven visual when its preceding prose segment finishes typing (fade-in, ease-out); reduced-motion → none; acceptable first cut = type the prose, fade visuals in staggered.

CRITICAL — ROBUSTNESS: a real LLM answer's structure varies. NEVER crash and ALWAYS produce a good result: if no anchor segment is found, render the full prose, then kpis + the impact chart, then the breakdown. Guard every field with ?./defaults. Wire Message.js fallback-safe: RJR + result.report → <InvestigationFlow result={rjrResult} report={rjrResult.report} onOpenCitation={...} typing={typing} />; lookup route + pre-R12 results keep their CURRENT rendering exactly (zero regression).

Return: the InvestigationFlow API + how the weave + streaming work + the exact Message.js wiring + your audit self-assessment.`, { label: 'foundation', phase: 'Foundation' })

// ── PHASE 2: POLISH (the uncertainty fix, parallel) ──────────────────
phase('Polish')
const POLISH = [
  { label: 'prose-typography', files: `${R}/../InvestigationAnswer.js (i.e. ${FE}/components/InvestigationAnswer.js) + its CSS import if it owns one`,
    task: 'Make the flowing prose read like premium chat body copy: comfortable line-height (~1.6), generous but deliberate paragraph spacing, clean heading treatment, inline CiteChips tidy. The prose column sets the ONE left edge + measure the woven visuals align to. No floating gaps. This is the spine of the flow — make it feel certain and beautiful.' },
  { label: 'rhythm-css', files: `${R}/report.css`,
    task: 'Own the shared rhythm + the CERTAINTY. Tune the spacing tokens so a visual embedded in the flow sits with intentional space above/below (one consistent prose↔visual↔prose rhythm), never floating in a void nor cramped. Kill off-feeling empty space, lonely elements, accidental asymmetric margins. Keep the shared .rb-* layer; no divider-lines, no boxes.' },
  { label: 'kpi', files: `${R}/blocks/KpiRow.js`,
    task: 'KPI row: perfect alignment (numbers tabular, labels aligned), comfortable not-wasteful padding, no orphaned gaps, wraps cleanly at ~520px. It must read as part of the flow, not a separate widget.' },
  { label: 'charts', files: `${R}/blocks/ChartBlock.js, ${R}/charts/lineCharts.js, ${R}/charts/catCharts.js, ${FE}/components/viz/vizTheme.js`,
    task: 'Charts must be PREMIUM and CERTAIN: no dead whitespace around the plot, the plot fills its width, axis ticks/labels/legend aligned and legible (app type scale, tabular nums, ink tokens), title aligned to the prose left edge. Crisp marks, light+dark. Legible at ~520px. Keep the switcher popover aligned + de-bordered canvas; no citation rows.' },
  { label: 'causal-dag', files: `${R}/blocks/CausalChain.js`,
    task: 'Only the Evidence graph (DAG) remains (swimlane + steps removed — keep them gone). Make the DAG premium + CERTAIN: nodes aligned, edges legible (solid/dashed/dotted by trust, labels readable, ink-3 not accent), fits or scrolls cleanly within the column at ~520px with NO overflow/clipping and no floating empty space. Keep hooks-above-early-returns + deterministic SVG.' },
  { label: 'evidence-coverage', files: `${R}/blocks/EvidenceTable.js, ${R}/blocks/CoverageStrip.js`,
    task: 'Evidence: never clips at ~520px (responsive / stacked cards), comfortable cell padding, header/body contrast, aligned. Coverage: 18 chips wrap cleanly with room, lit/dim clear, one calm trust caption. Both deliberate, no off-feeling gaps.' },
  { label: 'ruled-caveats-actions-prose', files: `${R}/blocks/RuledOut.js, ${R}/blocks/Caveats.js, ${R}/blocks/ActionBar.js, ${R}/blocks/ProseBlock.js`,
    task: 'Premium + certain spacing/alignment: ruled-out + caveats rows breathe and align (keep the ONE amber caveat accent), action buttons wrap cleanly + quiet tiers, ProseBlock body line-height generous. No floating voids, no cramping, deliberate margins at ~520px.' },
]
const polish = await parallel(POLISH.map((p) => () =>
  agent(`You are the ${p.label} polish agent for the woven investigation flow. ${COMMON}

You OWN: ${p.files}. Touch nothing else. The FOUNDATION agent built InvestigationFlow (the woven prose+visual flow); your job is the STEVE-JOBS UNCERTAINTY FIX on your piece so it feels deliberate and premium inside that flow.

TASK: ${p.task}

Foundation summary (for context):
"""
${foundation}
"""

Run the brief's 3-question audit on YOUR piece at ~520px and wide; iterate until all YES. Return what you changed + your 3-answer self-audit.`, { label: p.label, phase: 'Polish' })
))

// ── PHASE 3: VALIDATE ────────────────────────────────────────────────
phase('Validate')
const validation = await agent(`You are the VALIDATOR — a world-class Apple designer doing the final UNCERTAINTY audit of the woven investigation flow. Read ${BRIEF}. Dev server on :3007 -> /report-preview (wide) + /report-preview?lead=0 (woven/chat mode). Find serverId via preview_list. Resize to ~520px AND ~1100px; check light + dark.

Judge, brutally, the user's exact pains:
1. Is it ONE flowing answer (prose -> visual -> prose), or still "prose dump then report dump"? The key visuals must be woven into the prose, not stacked after it.
2. Repetition gone? (swimlane + step-by-step removed; nothing says the same thing twice.)
3. CERTAINTY: any floating empty space, half-empty containers, lonely elements, misalignment, off-feeling padding/margins ANYWHERE at ~520px or wide? List every one (file + symptom + fix).
4. The streamed reveal reads right (visuals appear in place); prose is premium body copy.
5. No regressions: all key visuals render (no stubs/empties/nested .rb-chart), preview_console_logs clean (Cannot read properties / hook-order / hydration are real; nextjs-portal false positive), both themes readable, lookup + pre-R12 paths intact.

Return a PASS/FAIL table + a PRIORITIZED list of every remaining uncertainty/alignment issue (worst first) so the lead can fix them. Read-only; do not edit. If the server is thrashing, say so and base it on a careful code read.`, { label: 'validate', phase: 'Validate' })

return { foundation, polish: polish.map((r, i) => ({ agent: POLISH[i].label, summary: r })), validation }
