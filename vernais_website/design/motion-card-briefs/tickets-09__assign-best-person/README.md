# tickets · Assign — the best person — `tickets-09`

**Location:** `/tickets` → Section 5 · Assign › The best person for the job (warm light, `.tickets-warm`)  ·  `src/pages/tickets/tickets.markup.html` line ~174
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~538×538 px @1x   ·   1076×1076 px @2x
  (outer box ~626×626 px; white box = 86% of outer.)
  Derived from: content 1288px. Card sits in `.tickets-assign-duo {grid-template-columns:1fr 1fr;gap:36px}` → outer = (1288 − 36)/2 = 626px. Square 1:1 → height = 626px.

**Type:** UI working
**Why:** One tidy loop: fit bars fill and scores count up on a ranked panel. Small, self-contained, reads in 2 to 3 seconds.

**What to show:** Light UI. The assignee panel for `IN-42-T3` (like the built `.tickets-assignee`).
  - Header: `IN-42-T3 · tech` with a `Suggested assignees` label.
  - Rank 1: avatar `PR`, `Priya Rao`, fit `0.88`, a filled fit bar, and a plain-language why (`Role fit: engineer`, `Light load: 2 open`, `Available now`).
  - Rank 2: avatar `ML`, `Marcus Lee`, fit `0.71`, a shorter muted bar, and its own why.
**How it looks / moves:**
  1. The two rows are present; fit bars start empty.
  2. Bars fill left to right to their fit width while the scores count up to `0.88` and `0.71`.
  3. The plain-language why lines fade in under each name.
  4. Hold, then loop. Rank 1 bar in blue `#5b9bd5`; rank 2 bar muted grey. Meta text muted. No dashes.
