# tickets · The old way — `tickets-01`

**Location:** `/tickets` → Section 2 · The old way (dark nebula, `.tickets-nebula`)  ·  `src/pages/tickets/tickets.markup.html` line ~35
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~530×530 px @1x   ·   1060×1060 px @2x
  (outer box ~616×616 px; white box = 86% of outer.)
  Derived from: `.tickets-root {--container:1336px}` + `.tickets-container {padding:0 24px}` → content 1288px. Card sits in `.tickets-thesis-grid {grid-template-columns:1fr 1fr;gap:56px}` → outer = (1288 − 56)/2 = 616px. Square 1:1 → height = 616px.

**Type:** UI screen
**Why:** A side-by-side contrast of two artifacts that exist in one state. The point reads at a glance, no sequence needed.

**What to show:** A split frame, dark UI, two panels flush against each other.
  - Left: an empty Jira Create issue form. Title field blank with a blinking blue caret, Description empty, Assignee unset, a greyed Create button. Dead and waiting for a human to type.
  - Right: an Vernais board that already wrote itself. A Case file header `IN-42 · Invite codes silently rejected at onboarding`, and five typed Task cards threaded under it by a dashed connector line: `IN-42-T1` tech, `IN-42-T2` design, `IN-42-T3` tech, `IN-42-T4` non-tech, `IN-42-T5` tech. Each card shows a type tag and a stage.
**How it looks / moves:**
  Static. The only motion allowed is the blue `#5b9bd5` caret blink on the empty Jira title field, underscoring that the left side is where the thinking stopped. Right panel dense and confident, cards tinted with the blue accent on IDs. No dashes in visible copy.
