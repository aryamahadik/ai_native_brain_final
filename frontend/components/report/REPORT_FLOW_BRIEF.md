# Investigation Output — Woven Flow Redesign (the contract)

The user's verdict: the current "prose block, THEN a stack of report sections" feels like two
things glued together — repetitive, uncertain, off. They want ONE flowing answer: **the AI explains
in prose, and the right visual drops in right there in the flow, then the prose continues** — like a
premium AI chat answer with inline artifacts (see their reference: prose → a clean bar chart →
prose). Streamed in like a generation. And the spacing/alignment must feel CERTAIN and intentional —
Steve-Jobs-level, no floating empty space, no misalignment, every margin deliberate.

## THE VISION (what "done" looks like)
A single woven answer in OUR dark/light Apple theme:
1. The investigation's prose answer is the spine — it reads as flowing, premium body copy.
2. At the natural point where the prose discusses a thing, the matching VISUAL is embedded INLINE
   right there (the impact numbers + chart where it talks about impact; etc.) — not dumped after.
3. It STREAMS: as the text types in, each embedded visual fades in when the prose that introduces it
   finishes — the report "builds" in the right place at the right time.
4. The exhaustive detail that doesn't belong in the narrative stays behind ONE quiet
   "Show the full breakdown".
5. It is CERTAIN: no off-feeling empty space, perfect alignment, balanced padding/margins. Premium.

## HARD RULES
- Frontend redesign. Do NOT touch core R0–R11 logic. Apple tokens only. No invented data.
- NO per-block bordered cards / left rails / divider-lines between everything. Whitespace + rhythm.
- Respect prefers-reduced-motion. Valid JSX/CSS, compiles clean. Verify at the REAL narrow chat
  width (~520px) AND wide. Match dark + light.
- Already done (do not re-add): the causal "Step by step" and the "by source, over time" swimlane
  are REMOVED (redundant); chart citation-chip rows are REMOVED; section divider-lines are REMOVED.

## ARCHITECTURE (Phase 1 / foundation builds this — be precise + ROBUST)
New component **`components/InvestigationFlow.js`** that, for an RJR result with `result.report`,
renders ONE woven flow (replacing the current "InvestigationAnswer then ReportView" pairing in
`Message.js` for that case; keep the old path as a fallback when there's no report):
- Parse the prose with the existing `lib/parseCaseFile.js` into its ordered segments (Lead /
  "What happened" / "Measured impact" / "Verdict" etc., with inline citations).
- Render the segments as flowing premium prose (reuse `InvestigationAnswer`'s prose rendering /
  CiteChip), and WEAVE report visuals in by anchor:
  - after the segment matching /impact|measured|revenue|cost|\$/i → embed the **kpis** section then
    the **impact** charts section (open, clean, no citation rows).
  - after the segment matching /what happened|timeline|sequence|signal|began/i → optionally embed the
    time-series chart.
  - after the **verdict/last** segment → embed the **actions** section.
  - the **causal (Evidence graph)**, **evidence table**, **territory-***, **timeline (full)**,
    **coverage**, **ruled-out**, **caveats** → ONE "Show the full breakdown" toggle at the end.
  - **ROBUST FALLBACK** (prose structure unknown / no anchors): render the full prose, then kpis +
    impact, then the breakdown. NEVER crash; always weave at least kpis + the impact chart.
- Pull section renderers from the existing `report` REGISTRY (KpiRow, ChartBlock, …) + `SectionBlock`.
  Use `forceOpen` for inline visuals so they show without an accordion.
- STREAMING: accept the same typing state Message.js already has (`typing`/typewriter). While typing,
  reveal each woven visual only once its preceding prose segment has been typed (fade-in,
  `--ease-out`). When already complete (history), stagger the reveals. Reduced-motion → no animation.
  (If true per-segment typewriter is too hard, an acceptable first cut: type the whole prose, fade the
  visuals in staggered as they mount. The WEAVE + premium feel matter more than perfect timing.)
- Wire in `Message.js`: for RJR + `hasReport && !typing-gated`, render `<InvestigationFlow .../>`
  INSTEAD of the separate InvestigationAnswer + ReportView; lookup + pre-R12 fallbacks unchanged.

## THE "UNCERTAINTY" FIX (Phase 2 polish — the Steve-Jobs pass)
The user feels the output is uncertain: floating empty space, lacking alignment, padding/margin off.
Hunt that down everywhere and make it feel deliberate:
- Every visual embedded in the flow sits with intentional space above/below (not floating in a void,
  not cramped against the prose). One consistent rhythm between prose↔visual↔prose.
- Charts: no dead whitespace around the plot; axis/labels aligned; the plot fills its width; legend
  and title aligned to the same left edge as the prose.
- KPI / table / DAG: perfect column/row alignment, comfortable but not wasteful padding, no orphaned
  gaps. Numbers tabular + right-things aligned.
- The prose column and the visuals share ONE left edge / measure so nothing looks offset.
- Kill any half-empty container, any lonely element, any asymmetric-by-accident margin.

## PER-SECTION AUDIT (every agent; iterate until all YES)
1. Not-AI / hand-crafted (no boxes, uniform padding, mismatched type, floating voids).
2. Reads as ONE flowing answer (prose → visual → prose), easy + calm, nothing repetitive.
3. CERTAIN density at ~520px AND wide: deliberate spacing, perfect alignment, no off-feeling gaps.
Keep iterating (implement → audit → refine) until it would pass a world-class Apple designer.

## VERIFY (light per agent; validator does the authoritative pass)
Dev server :3007 → `/report-preview` (wide) + `/report-preview?lead=0` (chat/woven mode). Resize to
~520px. Re-read files for valid JSX/CSS; one preview_eval ok; do NOT spam screenshots (parallel HMR).
