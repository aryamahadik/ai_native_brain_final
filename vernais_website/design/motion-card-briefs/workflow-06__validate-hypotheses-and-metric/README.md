# workflow · Validate / Hypotheses + candidate metric — `workflow-06`

**Location:** `/workflow` → Section 5 · 02 Validate (light/white)  ·  `src/pages/workflow/workflow.markup.html` line ~117
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.vph--wide` is a direct child of `.workflow-container` content 1288px (`--container:1336px` − 48). Full-width → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** UI working
**Why:** One clean micro-flow: a new signal streams into the correlation ledger, gets a cosine score, and nudges the leading hypothesis. Reads in 2–4s, loops, and the scaffold exists (`.workflow-hyp`, `.workflow-ledger`, `.workflow-mathcard`).

**What to show:** Light. The Validate view for **IN-42**. Left column: confidence-scored hypothesis cards — **IN-42-H1** "Retry path drops the invite token" (confidence bar ~high, blue lead border) above **IN-42-H2** "Copy misleads on decline" (medium). Middle: the cosine correlation ledger — signals with scores tagged related/unrelated (Support ticket #4471 · 0.82 related, Slack thread · 0.77 related, Roadmap doc · 0.31 unrelated). Right: the candidate-metric math card — formula, numerator, denominator for the North-Star, with a closed grounding lock badge.
**How it looks / moves:**
  Loop ~3.5s. A new ledger row streams in from the top ("Meeting transcript · 0.79"), tags itself **related** in blue, and the **IN-42-H1** confidence bar ticks up a notch. The math card's grounding-lock badge holds. Settle, hold ~1s, reset. IDs, cosine values, and formula stay off the safe padding.
