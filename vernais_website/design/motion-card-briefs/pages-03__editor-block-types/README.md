# pages · The editor — `pages-03`

**Location:** `/pages` → Section 3 · The editor / 20+ block types (light)  ·  `src/pages/pages/pages.markup.html` line ~54
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap; 1px grid borders). Column = 1288 / 4 = 322px. Card sits inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square → height = width.

**Type:** UI screen
**Why:** A static artifact: the block-type palette in one state. No motion needed to make the point.

**What to show:** Light. A tight grid of Vernais slash-menu block chips, each with its glyph and label: Heading, Callout, Toggle, Quote, Code, Board, Math, Synced, Embed, Comment. Small square swatch icons in muted grey; the Board chip carries a thin blue `#5b9bd5` top accent to read as selectable.
**How it looks / moves:**
  Static frame. Ten chips laid 2 columns, evenly spaced, real block glyphs, mono-ish labels. Product light UI, hairline borders, `#f7f6f5` chip fills. One accent (Board) in blue; the rest muted grey.
