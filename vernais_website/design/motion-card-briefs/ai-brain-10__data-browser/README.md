# ai-brain · See it all / Data browser — `ai-brain-10`

**Location:** `/ai-brain` → Section 07 · See it all (warm) → Data browser cell  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~326
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container` content 1288px → `.ai-brain-grid--3 {grid-template-columns:repeat(3,1fr)}` (gap 0) → column = 1288/3 ≈ 429px. Card sits inside `.ai-brain-cell {padding:28px;border-right:1px}` (border-box): cell content ≈ 429 − 56 − 1 = 372px. Square → height = width.

**Type:** UI screen
**Why:** Copy describes a filterable table with one drawer open — a screen in one fixed state. Static artifact; no motion needed to make the point.

**What to show:** One screenshot of the real Data browser, warm/light theme:
  - A facet bar at the top with pills `Signal` (active, blue `#5b9bd5`), `Entity`, `Topic`, plus an integration facet.
  - A dense table of rows, each with a mono ID (e.g. `SIG-8842`, `#e4471`) and columns.
  - One row expanded into a detail drawer (blue inset rail) showing the full record and its resolved neighbors.
**How it looks / moves:**
  Static frame, product-fidelity, real IDs and integration labels. Blue accent only on the active facet and the open row's rail. Keep header text off the ~28px/26px safe padding.
