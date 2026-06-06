export const meta = {
  name: 'report-premium-redesign',
  description: 'Rebuild the investigation report output to the app premium Apple-minimal bar: foundation shared layer -> parallel per-block premium refactor + 3-question self-audit -> holistic audit',
  phases: [
    { title: 'Foundation', detail: 'shared report.css design layer + shell refine' },
    { title: 'Blocks', detail: 'one agent per renderer: premium refactor + self-audit until it passes' },
    { title: 'Audit', detail: 'holistic AI-feel / navigation / density / render verify' },
  ],
}

const BRIEF = '/Users/aryamahadik/Documents/final_ai_brain/frontend/components/report/REPORT_REDESIGN_BRIEF.md'
const FE = '/Users/aryamahadik/Documents/final_ai_brain/frontend'
const R = FE + '/components/report'

const COMMON = `ALWAYS first read the contract: ${BRIEF} (the premium design language, the HARD RULES, and the PER-SECTION AUDIT). Obey it exactly. App at ${FE}; tokens in app/design-system.css. Edit ONLY your owned file(s) — touch nothing else. NO per-block left rails/stripes/cards (the user rejected them). Cohesion = shared type+spacing rhythm + restraint. Do NOT touch backend brain/read logic. Verify LIGHT (re-read for valid JSX/CSS; at most one preview_eval on :3007 /report-preview; do NOT spam screenshots — many agents hot-edit in parallel). Compile-clean + audit-pass is the bar.`

// ===================== PHASE 1: FOUNDATION =====================
phase('Foundation')
const foundation = await agent(`You are the FOUNDATION agent for a premium redesign of the investigation report output. ${COMMON}

You OWN: ${R}/report.css, ${R}/ReportView.js, ${R}/SectionBlock.js. You also CREATE ${R}/REPORT_DESIGN_SYSTEM.md.

Your job: build the SHARED REPORT DESIGN LAYER in report.css that every block will use, so the whole report reads as ONE artifact. The shell (ReportView/SectionBlock) is already good per audit — refine, don't rebuild. Concretely:

1. In report.css, define a tight set of SHARED, GLOBAL (non-scoped) utility classes matching the premium language (exact tokens from the brief):
   - .rb-title  — a block/sub title: var(--t-body) (or --t-subtitle for hero) / weight 600 / letter-spacing -0.014em / color var(--ink) / margin 0.
   - .rb-reason — quiet caption under a title: var(--t-xs) / color var(--ink-4) / line-height 1.45 / max-width ~72ch.
   - .rb-metric — big number: var(--t-title) / weight 700 / font-variant-numeric tabular-nums / color var(--ink) / line-height 1.1.
   - .rb-label  — sentence-case muted label: var(--t-sm) / weight 500 / color var(--ink-3) / line-height 1.35. (NOT all-caps.)
   - .rb-body   — prose: var(--t-sm) (or --t-body) / 400 / line-height 1.6 / color var(--ink-2) / max-width ~74ch.
   - .rb-mono / .rb-mono-sm — var(--font-mono), tabular-nums, for ids/timestamps.
   - .rb-foot   — the consistent END-OF-BLOCK row holding confidence pill + citation chips: display flex; align-items center; flex-wrap wrap; gap var(--s-2); margin-top var(--s-3); padding-top var(--s-2); border-top 1px solid var(--hairline). (A footer is the ONE sanctioned hairline per block — used only when a block has a confidence pill and/or citations.)
   - .rb-pill + modifiers --success/--warning/--danger/--accent/--neutral — small weak-tint status pill: height ~20px; padding 0 8px; radius var(--r-pill); font var(--t-2xs)/600; bg <status>-weak; color <status>. (neutral = var(--sunken)/var(--ink-3).)
   - .rb-entail + --confirms/--correlates/--insufficient — the evidence badge (a ~18px round chip): confirms=success, correlates=warning, insufficient=muted. ONE definition.
   - Keep the existing .rb-cite* (citations), .report-conf-pill*, .report-prov-chip, .report-section-* — make sure .rb-cite + the conf pill visually match .rb-pill family.
   - Motion: a .rb-rise first-load class (opacity+translateY(8px)->0, var(--dur-3) var(--ease-out) both) and document the stagger convention; respect prefers-reduced-motion.
   Keep it MINIMAL and token-pure. No new colors. No boxes.

2. Refine ReportView.js / SectionBlock.js for premium polish per the brief: calm first-load stagger (~70-90ms, capped), section separation by whitespace + at most one hairline top-rule (NO left rails — already removed, keep removed), the collapsed accordion header must never squeeze the title (flex-wrap; title keeps width; the count/conf pill wrap below if needed), quiet ghost section-action buttons, generous but not boxy spacing. Keep leadWithProse + the layer->disclosure (L1 open / L2 accordion / L3 toggle) behavior intact.

3. Write ${R}/REPORT_DESIGN_SYSTEM.md: a concise table of EVERY shared class you defined (name -> purpose -> when a block should use it). This is the API the block agents consume.

Run the PER-SECTION AUDIT (brief) on the shell + the shared classes; iterate until premium. Return: the full list of shared class names with one-line purposes (so block agents know the API), and what you changed in the shell.`, { label: 'foundation', phase: 'Foundation' })

// ===================== PHASE 2: BLOCKS (parallel) =====================
phase('Blocks')
const BLOCKS = [
  { label: 'ProseBlock', files: 'blocks/ProseBlock.js',
    task: 'The audit flagged INLINE-STYLE SPRAWL (the AI smell) and inconsistent verdict-headline hierarchy. Remove inline style objects in favor of the shared classes (.rb-title/.rb-body/.rb-reason/.rb-foot) + minimal scoped styled-jsx only for unique needs. Render: optional headline (role=verdict => larger, but via a class not inline size), markdown body via .rb-body, and put the confidence pill + citation chips in a single .rb-foot (the consistent end-of-block). bullets/items lists clean + tokenized. Keep react-markdown + cleanLabel.' },
  { label: 'KpiRow', files: 'blocks/KpiRow.js',
    task: 'Already premium (even container-query grid 2/3/6, count-up, delta pill, sentence-case labels). Polish for cohesion: metric numbers to .rb-metric look (weight 700, tabular), labels to .rb-label tone (var(--ink-3), sentence case), neutral-intent sparkline must stay visible (fallback to var(--hairline-strong) not invisible ink-3). Keep the spacious grid + the inline red delta pill. Do not regress the styled-jsx-global fix (KpiTile styles must apply).' },
  { label: 'TimelineBlock', files: 'blocks/TimelineBlock.js',
    task: 'Premium already (spine + integration dots, date-first bold, pivots, stagger). Cohere: dates via .rb-mono, source tool bump var(--ink-4)->var(--ink-3) (it is near-invisible now), pivot label tint stays subtle, cite chips via shared .rb-cite. Keep the spine layout. Ensure spacing breathes (not cramped) without boxiness.' },
  { label: 'CausalChain', files: 'blocks/CausalChain.js',
    task: 'The detective centerpiece (swimlane + DAG + step cards). DO NOT REARCHITECT or split it (risk of breakage). Premium-polish + cohere: strip remaining decorative fills/heavy borders/shadows so nodes read via hairline + integration-dot + whitespace; node/step text via shared .rb-title/.rb-body/.rb-label + .rb-mono for times; edge styles keep solid/dashed/dotted by trust. CRITICAL: keep all useMemo ABOVE early returns (hooks order), keep SVG fully deterministic (UTC formatting, no wall-clock and no randomness), no hydration mismatch. It must still render all three views.' },
  { label: 'EvidenceTable', files: 'blocks/EvidenceTable.js',
    task: 'WORST OFFENDER per audit: 100+ lines of INLINE STYLE dicts (AI smell), inverted header contrast, cramped cells, filter pills off the design language. Move ALL inline styles into a scoped styled-jsx (or shared classes). Fix: table header uses var(--ink-2) (stronger) + body var(--ink-3); cells comfortable padding (~12px 16px, not cramped); row hairlines only, NO outer box; filter pills use the shared .rb-pill / quiet toggle language (active = accent-weak + 1px accent border); entail glyph uses shared .rb-entail (confirms/correlates/insufficient); ref -> cite chip -> onOpenCitation(node_id). Keep filtering/sorting behavior.' },
  { label: 'RuledOut', files: 'blocks/RuledOut.js',
    task: 'Solid already (accordions + assessment badges + evidence-for/against). Light cohesion only: assessment badges via shared .rb-pill family, citations via shared .rb-cite, any block title via .rb-title, footer via .rb-foot if applicable. Keep accordion rows divided by hairlines (no cards). Do not over-change.' },
  { label: 'Caveats', files: 'blocks/Caveats.js',
    task: 'Keep THE ONE sanctioned accent: a 2px amber left-accent + faint --warning-weak tint per warn card (neutral hairline for info) — this is allowed (semantic, used once). Cohere the rest: title via .rb-title, body via .rb-body, citations via .rb-cite, detail chips light. Ensure it does not read as a generic bordered card; it is an accented note.' },
  { label: 'ActionBar', files: 'blocks/ActionBar.js',
    task: 'Premium already (tiered primary/secondary/tertiary/danger, 2-click confirm, honest stub note). Polish + cohere: primary = single accent-filled pill; secondary/tertiary = quiet ghost; danger = red text/outline -> fill when armed; var(--ring) on focus-visible; comfortable button sizing (not cramped). Keep the honest not-wired note small/muted (var(--t-2xs)/--ink-4).' },
  { label: 'CoverageStrip', files: 'blocks/CoverageStrip.js',
    task: 'Premium already (18 chips lit/dim + counts + trust line + pop reveal). Polish: dim-chip hollow-dot border 1.5px -> 1px (less weight); trust line reads as ONE muted caption (var(--ink-3)) not two thoughts; lit chips light (no heavy borders), integration dot + name + tabular count. Keep the fixed 18-tool order + reveal.' },
  { label: 'Charts', files: 'blocks/ChartBlock.js + charts/lineCharts.js + charts/catCharts.js',
    task: 'The ChartSwitcher was already rebuilt into a premium popover (vertical list, active checked) and .rb-chart de-bordered (sits on canvas) — KEEP both. Polish: chart title via .rb-title + reason via .rb-reason; ensure ALL chart text (axis ticks, labels, legends, tooltips) uses app type sizes (var(--t-2xs)/--t-xs) + ink tokens + tabular-nums via vizTheme (no default recharts fonts/colors); citations row via shared .rb-cite. Charts must track light/dark theme. Do NOT reintroduce nested .rb-chart; keep the catCharts Frame bare. Keep only renderable switcher alternatives.' },
  { label: 'CiteChip', files: 'CiteChip.js',
    task: 'The citation handle (inline, monospace, tinted: accent=fact, warning=telemetry). Already premium. Ensure it uses/aligns to the shared .rb-cite definition (owned by foundation in report.css), keeps hover-lift + focus ring, and onOpen wiring. Minimal change — just cohere with the shared class.' },
  { label: 'InvestigationAnswer', files: 'InvestigationAnswer.js',
    task: 'The plain-text case-file prose that renders ABOVE the report (lead / what-happened / measured-impact / verdict). Already premium but must BRIDGE seamlessly into the report below it: match the report type scale + spacing rhythm (use the same token sizes/line-heights/ink levels as .rb-body/.rb-title), keep the understated verdict treatment, cite chips consistent with .rb-cite. The transition from prose to the structured report must feel deliberate, not a jump. Touch only InvestigationAnswer.js (and its CSS import if it has one and you own it).' },
]
const blockResults = await parallel(BLOCKS.map((b) => () =>
  agent(`You are the ${b.label} redesign agent. ${COMMON}

You OWN: ${b.files} (under ${R}/ unless an absolute path). Touch nothing else.

TASK: ${b.task}

The FOUNDATION agent just built the shared report.css design layer. Read ${R}/REPORT_DESIGN_SYSTEM.md for the exact shared class API, and use those classes (do NOT redefine them). Foundation summary:
"""
${foundation}
"""

Then run the PER-SECTION AUDIT from the brief on YOUR section and ITERATE until all three are YES (not-AI / easy-to-navigate / density-balance). Return: what you changed, which shared classes you adopted, and your final audit self-assessment (the 3 answers).`, { label: b.label, phase: 'Blocks' })
))

// ===================== PHASE 3: AUDIT (parallel) =====================
phase('Audit')
const previewNote = `A dev server may be on :3007 -> /report-preview (full) and /report-preview?lead=0 (chat mode) render frontend/.report-fixture.json. You MAY use preview_eval/preview_screenshot to LOOK (find serverId via preview_list), but the build may be mid-HMR; rely mostly on reading the refactored code under ${R}.`
const AUDITS = [
  { label: 'audit:not-AI', prompt: `You are a world-class Apple product designer doing the FINAL not-AI audit of the just-redesigned investigation report. ${previewNote}\nRead the contract ${BRIEF}. Go block by block (${R}/blocks/*, charts/*, ReportView/SectionBlock/report.css, InvestigationAnswer.js) and judge: does the WHOLE output look meticulously hand-crafted, or are there remaining AI tells (uniform boxes, inline-style sprawl, even padding, multiple accents, mismatched type sizes between sibling blocks, bordered cards, ALL-CAPS body)? Check COHESION: do all blocks share one type/spacing rhythm now? Return a PRIORITIZED list of concrete remaining issues (file + what + the premium fix), worst first. Read-only; do not edit.` },
  { label: 'audit:navigation', prompt: `You are auditing the redesigned investigation report from USER PSYCHOLOGY / navigation. ${previewNote}\nRead ${BRIEF} + the components under ${R} + Message.js. Judge: is the output instantly easy to read and follow? Is the hierarchy obvious (what matters first -> detail)? Does the plain-text answer -> structured report flow feel deliberate? Are the progressive-disclosure accordions (L1 open / L2 collapsed / L3 toggle) intuitive, or would a user feel lost / have to hunt? Is anything mislabeled or out of order? Return a prioritized list of concrete navigation/flow issues + fixes. Read-only.` },
  { label: 'audit:density', prompt: `You are auditing the redesigned investigation report for DENSITY BALANCE. ${previewNote}\nRead ${BRIEF} + the components under ${R}. Judge every section: is it cramped/cluttered (too little space, content jammed) OR boxy/over-padded (wasted space, AI-feel)? Find the precise imbalances (too-tight cells, too-much padding, awkward wrapping, KPI/grid/timeline/table spacing). Confirm spacing is asymmetric + on the 8px scale + gap-based. Return a prioritized list of concrete density issues (file + the spacing fix in tokens). Read-only.` },
  { label: 'audit:render', prompt: `You are the RENDER/REGRESSION verifier for the redesigned report. ${previewNote}\nIf the dev server is up: navigate /report-preview and /report-preview?lead=0, check preview_console_logs for errors (Cannot read properties / hook-order / hydration are real; nextjs-portal is a false positive), and confirm: all 17 sections render, every chart renders (no 'no renderer' stubs, no empty states, no nested .rb-chart), KPIs aligned, accordions expand and mount their charts, switcher popover opens as a vertical menu, both light+dark themes readable. Also re-read each refactored file under ${R} for valid JSX/CSS. Report PASS/FAIL per check + any runtime errors or broken renders (file + symptom). If the server is unavailable or thrashing, say so and base the verdict on a careful code read. Read-only; do not edit.` },
]
const auditResults = await parallel(AUDITS.map((a) => () => agent(a.prompt, { label: a.label, phase: 'Audit' })))

return {
  foundation,
  blocks: blockResults.map((r, i) => ({ block: BLOCKS[i].label, summary: r })),
  audits: auditResults.map((r, i) => ({ lens: AUDITS[i].label, findings: r })),
}
