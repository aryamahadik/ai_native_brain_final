# pages · The editor — `pages-09`

**Location:** `/pages` → Section 3 · The editor / Templates (light)  ·  `src/pages/pages/pages.markup.html` line ~90
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap). Column = 322px. Card inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square.

**Type:** UI screen
**Why:** A static artifact: a row of template starter cards in one state.

**What to show:** Light. Three Vernais template cards side by side, each a tall tile with a small glyph and a bottom-aligned label: `PRD`, `Meeting`, `Research`. The first card (`PRD`) carries a thin blue `#5b9bd5` top rule to read as the default pick.
**How it looks / moves:**
  Static frame. Three equal cards on `#f7f6f5`, hairline borders, labels bottom-left in muted grey, one blue top accent on `PRD`. Clean product picker look.
