# home · Security / Roles and audit — `home-sec-roles`

**Location:** `/home` → Section 10 · Enterprise-grade (warm) → icon card 4 of 4  ·  `src/pages/home/home.markup.html` line ~373
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~228×228 px @1x   ·   456×456 px @2x
  (outer box ~265×265 px; white box = 86% of outer.)
  Derived from: `.home-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap) inside `.home-container` content 1288px → column = 1288/4 = 322px. `.home-cell {padding:28px;border-right:1px}` (border-box): cell content = 322 − 56 − 1 = 265px. Square → height = width.

**Type:** UI working
**Why:** Icon-scale square for one idea — audit lines streaming into an immutable log under a role. Small looping micro-motion, matches the neighbouring built `.mg` cards. (Ignore the existing placeholder SVG — this brief is the intended visual.)

**What to show:** Light. A role node at top (one of a 5-role model) over an immutable audit-log panel: four log lines streaming in, each a timestamped action. A "5 roles" tag and an "immutable" seal on the log.
**How it looks / moves:**
  1. A role node sits above an empty log panel.
  2. Four audit lines stream in one by one, each with a leading dot; on the last line a role badge pops (blue `#5b9bd5`) and the log locks with an immutable seal.
  3. Hold, then loop. Light UI, blue accent only on the role badge and seal.
