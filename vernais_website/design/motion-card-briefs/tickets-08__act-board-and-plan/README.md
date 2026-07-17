# tickets · Act — the board and the plan — `tickets-08`

**Location:** `/tickets` → Section 4 · Act › The board and the plan (dark, `.tickets-nearblack`)  ·  `src/pages/tickets/tickets.markup.html` line ~136
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: content 1288px. `.vph--wide` is a full-width child of `.tickets-container` in the board section → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** Video
**Why:** One surface holding two views. A card dragging across columns and a tab switch to the Gantt plan is a multi-step run with many moving parts.

**What to show:** Dark product UI. The Act view (like the built `.tickets-actview`).
  - Kanban tab active: four columns in the edited stage colors (`Backlog`, `In progress`, `In review`, `Verifying`), cards `IN-42-T1` through `T5` with live gate badges (`Verifying`, `Awaiting review`, `Verified`) and one blocker chip.
  - A tab row with `Kanban` and `Gantt plan`. The Gantt view shows capacity-aware bars linked by dependency connectors, with `IN-42-T3` in the blue accent.
**How it looks / moves:**
  1. Kanban board visible; a live gate badge on `IN-42-T3` ticks from `Awaiting review` to `Verifying`.
  2. Cursor drags `IN-42-T1` from `In review` into `Verifying`; the column count updates.
  3. Cursor clicks the `Gantt plan` tab; view crossfades to the schedule, dependency arrows drawing dependent bars to their earliest honest start.
  4. Hold on the plan, then loop. Blue `#5b9bd5` on active bars and IDs; columns in their chosen colors. No dashes.
