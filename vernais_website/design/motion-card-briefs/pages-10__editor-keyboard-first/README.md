# pages · The editor — `pages-10`

**Location:** `/pages` → Section 3 · The editor / Keyboard-first (light)  ·  `src/pages/pages/pages.markup.html` line ~96
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap). Column = 322px. Card inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square.

**Type:** UI working
**Why:** One tidy keyboard interaction: type slash, the block menu opens and an item highlights. Reads in 2s, loops.

**What to show:** Light. A Vernais slash-command menu open in the editor. An input row showing `/` with a blinking blue `#5b9bd5` caret, and a dropdown listing rows `Board`, `Callout`, `Synced block`, each with a small glyph; the active row highlighted in blue.
**How it looks / moves:**
  1. Caret blinks; `/` is typed in the input row.
  2. The menu drops in with the three block rows.
  3. Highlight moves down `Board → Callout → Synced block`, active row tinted blue.
  4. Hold 0.8s on the last, reset, loop. Blue only on caret + active row.
