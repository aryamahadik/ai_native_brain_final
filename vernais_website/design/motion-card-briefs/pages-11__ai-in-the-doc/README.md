# pages · AI in the doc — `pages-11`

**Location:** `/pages` → Section 4 · AI, in the doc (near-black)  ·  `src/pages/pages/pages.markup.html` line ~107
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~609×609 px @1x   ·   1218×1218 px @2x
  (outer box ~708×708 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-ai-grid {grid-template-columns:1.35fr 1fr;gap:56px}`; card is the 1.35fr column → outer width = (1288 − 56) × (1.35 / 2.35) = 708px. Square → height = width. Note: `.pages-ai-grid` is `align-items:stretch`, so at build the box may be stretched to the text column's height; treat 708 as the width-anchored target and crop/extend height to match.

**Type:** UI working
**Why:** One self-contained inline-AI interaction: highlight a line, a popover offers actions, the suggestion lands in place. Reads in 3–4s, loops, and matches the existing `.pages-ai-doc` DOM mock.

**What to show:** Dark. A Vernais doc editor (dark chrome, three window dots, crumb `onboarding-prd.md`). Several grey text lines; one line is highlighted in a blue `#5b9bd5` wash. An inline `Ask Vernais` popover floats at the line with a spark glyph and rows `Tighten`, `Expand`, `Rewrite`.
**How it looks / moves:**
  1. A doc line gets selected; a blue highlight wash sweeps across it.
  2. The `Ask Vernais` popover pops in beside it, three action rows listed.
  3. `Tighten` highlights (blue `#a7d0ef`); a brief shimmer runs along the line.
  4. The highlighted line reflows shorter, the popover fades, suggestion landed in place.
  5. Hold 1s, reset, loop. Blue accent only on the selection, active row, and shimmer.
