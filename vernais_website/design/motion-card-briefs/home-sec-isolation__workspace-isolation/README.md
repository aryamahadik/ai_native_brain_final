# home · Security / Workspace isolation — `home-sec-isolation`

**Location:** `/home` → Section 10 · Enterprise-grade (warm) → icon card 1 of 4  ·  `src/pages/home/home.markup.html` line ~307
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~228×228 px @1x   ·   456×456 px @2x
  (outer box ~265×265 px; white box = 86% of outer.)
  Derived from: `.home-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap; grid uses borders) inside `.home-container` content 1288px → column = 1288/4 = 322px. The `.vph` sits inside `.home-cell {padding:28px;border-right:1px}` (border-box): cell content = 322 − 56 − 1 = 265px. Square → height = width.

**Type:** UI working
**Why:** Icon-scale square carrying one security idea; a small sealing micro-motion reads in 2–4s and loops. Matches the neighbouring built `.mg` cards. (Ignore the existing placeholder SVG — this brief is the intended visual.)

**What to show:** Light. Two isolated workspace units side by side, each drawn as its own pair of database cylinders inside a bounded card, with a sealed divider seam between them. A small "membership re-checked" badge on an access call.
**How it looks / moves:**
  1. The two database pairs sit apart; the center seam is faint.
  2. An access call arrives at one workspace; a membership check ticks (blue `#5b9bd5` check), and the seam seals bright — the call never crosses to the other workspace.
  3. Hold, then loop. Light UI, blue accent only on the check and seam.
