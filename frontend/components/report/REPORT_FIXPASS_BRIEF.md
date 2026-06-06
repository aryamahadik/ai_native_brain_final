# Investigation Output — Fix-Pass Brief (narrow column · spacing · alignment)

The report is now cohesive, but in the REAL chat (a narrow, resizable split-pane column with real
data — 40+ timeline events) it reads too long, too compact, and misaligned. Fix it to a premium,
airy, perfectly-aligned case file that reads beautifully in a NARROW column. Read this + the
existing `REPORT_REDESIGN_BRIEF.md` (the premium design language) + `REPORT_DESIGN_SYSTEM.md` (the
shared `.rb-*` API). Tokens in `app/design-system.css`.

## The quality bar (the user's reference)
Clean, readable charts + tables with GENEROUS spacing, in OUR app theme (the dark Apple theme —
NOT marketing gradients). Charts read like a polished product dashboard: clear labels, readable
axis, breathing room. Tables align cleanly. Everything has room to breathe.

## HARD RULES (unchanged)
- Frontend redesign. Do NOT touch the core R0–R11 investigation logic. (`sections.py` layer
  assignment is presentation — that one edit is allowed.)
- Apple tokens only; no invented data; defensive `?.`; valid JSX/CSS; respect reduced-motion.
- NO per-block left rails / accent stripes / bordered cards. Cohesion = shared type+spacing rhythm.

## THE #1 CONTEXT: NARROW COLUMN
The report renders in a chat column that can be **~480–760px wide** (resizable). **Design + verify
at ~560px first**, then confirm wide. At narrow width TODAY: text overflows/cuts off inside
containers, the swimlane event cards overlap when events cluster, the evidence table is cramped,
the chart-switcher popover opens on the wrong side, and the timeline (40 events) is endless.

## THE SPECIFIC FIXES (what the user asked for)
1. **Timeline → a COLLAPSED dropdown.** 40 events make the answer endless. It must be
   collapsed-by-default (an accordion the reader opens), like the other detail sections — NOT
   expanded inline. (Frontend forces the timeline section collapsible regardless of stored layer;
   composer also sets it to layer 2 for new runs.)
2. **More AIR — Apple-level spacing.** It's too compact/hard to read. Increase breathing room:
   larger gaps BETWEEN sections, comfortable space between blocks, generous line-height on prose
   (1.55–1.65), comfortable padding inside tables/rows/cards. NOT cramped — but NOT wasteful voids
   either (the KPI grid already learned this: vertical gap ≤ horizontal). Aim for the airy, premium
   feel of the reference. Judge with the density audit (below).
3. **Chart-switcher popover alignment.** The trigger and its dropdown must align: the popover opens
   directly under/aligned to the trigger button — never "button on the left, menu on the right."
   At narrow width the chart head must NOT wrap the switcher to a different side than its popover.
4. **Container alignment / overflow.** No text cut off or misaligned at narrow width — anywhere.
   Long labels wrap or ellipsize cleanly; tables scroll horizontally if needed (never clip);
   swimlane cards don't overlap when events cluster in time; DAG nodes don't overflow; the collapsed
   accordion header row ("Low confidence · 2 charts") is clean and aligned, not cramped.
5. **Premium charts.** Match the reference: readable axis ticks + labels (app type scale, tabular
   nums, ink tokens via vizTheme), clean bars, legible legend, comfortable chart padding, tracks
   light+dark. Bars/lines crisp; nothing tiny or clipped in the narrow column.

## PER-SECTION AUDIT (run on YOUR files; iterate until all YES)
1. **Not-AI:** hand-crafted Apple feel, not generated (no boxes, uniform padding, mismatched type).
2. **Navigation/psychology:** instantly readable; clear hierarchy; the long stuff (timeline) is
   tucked away; a user never has to hunt or scroll endlessly.
3. **Density/alignment:** AIRY and premium at NARROW width — not compact, not void; every line of
   text aligned, nothing cut off, comfortable margins. This is the user's loudest complaint — be
   generous.

## FILE OWNERSHIP (edit ONLY your set)
- **A1 — Shell & spacing:** `report.css`, `ReportView.js`, `SectionBlock.js`. The overall rhythm
  (more air between sections + blocks), the collapsed-accordion header clarity/spacing, AND force
  the `timeline` section collapsible (e.g. `isCollapsible = layer===2||layer===3 || kind==='timeline'`)
  so it's a dropdown on every run. Own the shared spacing.
- **A2 — Timeline:** `blocks/TimelineBlock.js` + `brain/read/report/sections.py` (set the `timeline`
  section to layer 2). Premium timeline: when expanded, generous row spacing, date/dot/text/cite/
  source perfectly aligned at narrow width, text wraps cleanly (no cut-off). Consider a sensible
  cap with a "show all N events" affordance if 40 rows is still too long when expanded.
- **A3 — Charts & switcher:** `blocks/ChartBlock.js`, `charts/lineCharts.js`, `charts/catCharts.js`,
  `components/viz/vizTheme.js`. Fix the switcher popover alignment (opens aligned to its trigger,
  no wrong-side; handle narrow head-wrap — keep trigger + popover together). Premium charts per the
  reference: readable ticks/labels/legend, clean marks, comfortable padding, narrow-column legible,
  light+dark. Keep the popover vertical menu + de-bordered canvas.
- **A4 — KPI / Evidence / Coverage:** `blocks/KpiRow.js`, `blocks/EvidenceTable.js`,
  `blocks/CoverageStrip.js`. Narrow-column alignment + air: KPI tiles breathe and never jam the
  value+delta; evidence table never clips (horizontal scroll / responsive columns) with comfortable
  cell padding; coverage chips wrap cleanly with room.
- **A5 — Causal / Prose / Ruled-out / Caveats / Actions:** `blocks/CausalChain.js`,
  `blocks/ProseBlock.js`, `blocks/RuledOut.js`, `blocks/Caveats.js`, `blocks/ActionBar.js`.
  Narrow-column fixes: swimlane event cards must NOT overlap (stack/space them when timestamps
  cluster), DAG nodes + step cards fit/scroll without overflow, prose has generous line-height,
  ruled-out/caveats rows breathe, action buttons wrap cleanly. No text cut off.

## VERIFY (light per agent; the validator does the authoritative pass)
Dev server :3007 → `/report-preview` (wide) and `/report-preview?lead=0` (chat mode). **Resize the
preview to ~560px** (the real chat width) and check YOUR section there. Re-read files for valid
JSX/CSS; at most one `preview_eval`; do NOT spam screenshots (parallel HMR). Compile-clean +
narrow-column audit-pass is the bar.
