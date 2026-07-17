# workflow · Act / Kanban + Gantt + assign — `workflow-08`

**Location:** `/workflow` → Section 7 · 04 Act (warm/light)  ·  `src/pages/workflow/workflow.markup.html` line ~231
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.vph--wide` is a direct child of `.workflow-container` content 1288px (`--container:1336px` − 48). Full-width → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** Video
**Why:** A multi-step run with several moving surfaces: a solution decomposes into tasks, a Gantt schedules them, and a merged git branch auto-advances a task while the plan re-flows. Too many parts moving in sequence to loop as clean DOM — render it.

**What to show:** Light. The Act view for **IN-42**: a three-lane Kanban (To do · In progress · Done), a Gantt plan below it, and an open task drawer. Tasks carry IDs and types — **IN-42-T1** "Persist invite token" (tech), **IN-42-T2** "Retry-path banner" (design), **IN-42-T3** "Update invite copy" (non-tech). The drawer for T1 shows a ranked teammate list, each with a score and a one-line why: **R. Leal · 0.91** (role-fit engineer, low load, starts today), **M. Osei · 0.74**, **A. Park · 0.68**.
**How it looks / moves:**
  Beats: (1) the current solution decomposes — three task cards drop into the To-do lane, each stamped with its type. (2) The Gantt engine lays out an earliest-viable timeline; bars snap to respect dependencies and capacity. (3) The T1 drawer opens; the ranked list resolves, top row R. Leal highlights blue. (4) A GitHub signal fires — branch → PR merged — and **IN-42-T1** slides itself To do → In progress → Done; the dependent Gantt bars re-flow. Real product chrome throughout; blue `#5b9bd5` only on the active accent.
