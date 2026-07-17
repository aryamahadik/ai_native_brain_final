# pages · The editor — `pages-05`

**Location:** `/pages` → Section 3 · The editor / Subpages (light)  ·  `src/pages/pages/pages.markup.html` line ~66
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap). Column = 322px. Card inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square.

**Type:** UI screen
**Why:** A static artifact: a nested subpage tree in one state. No motion needed.

**What to show:** Light. A Vernais page-tree sidebar. Top row `Product spec` (bold, page icon), nested one level: `Onboarding`, `Invite engine`, `Edge cases`, each with a small page glyph and indent guide. Deepest row icons carry a faint blue `#5b9bd5` outline; parent stays dark.
**How it looks / moves:**
  Static frame. Three indent levels, hairline connector guides, real page titles, product light UI. Muted grey type; only the leaf-node icons tint blue.
