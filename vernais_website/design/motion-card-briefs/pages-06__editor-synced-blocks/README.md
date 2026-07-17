# pages · The editor — `pages-06`

**Location:** `/pages` → Section 3 · The editor / Synced blocks (light)  ·  `src/pages/pages/pages.markup.html` line ~72
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap). Column = 322px. Card inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square.

**Type:** UI working
**Why:** The point is a small state change that loops: edit one synced block, its twin updates. Buildable as real DOM.

**What to show:** Light. Two Vernais content blocks side by side, joined by a small chain-link glyph, each labeled `Synced`. Both hold the same line of text. A caret sits in the left block.
**How it looks / moves:**
  1. Text in the left block changes (a word swaps, caret blinking blue `#5b9bd5`).
  2. The chain-link pulses blue; the right block's matching line updates to match, in sync.
  3. Both blocks flash a faint blue `synced` badge, then settle.
  4. Hold 1s, revert, loop. Accent only on the link and the sync moment.
