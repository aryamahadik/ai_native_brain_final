# pages · The editor — `pages-07`

**Location:** `/pages` → Section 3 · The editor / Embeds, math, media (light)  ·  `src/pages/pages/pages.markup.html` line ~78
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap). Column = 322px. Card inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square.

**Type:** UI screen
**Why:** A static artifact: two rich blocks (an unfurled embed, a rendered equation) sitting in the doc. One frame makes the point.

**What to show:** Light. Stacked in a doc: an unfurled link card (favicon swatch in blue `#5b9bd5` gradient, title `Vernais docs`, url, two text lines), and below it a rendered KaTeX equation block in mono, e.g. `p = 1 − (1 − r)^n`, on the `#f7f6f5` card fill.
**How it looks / moves:**
  Static frame. Unfurl card on top, equation block beneath, both with hairline borders and product radii. Muted grey text; blue only on the favicon tile.
