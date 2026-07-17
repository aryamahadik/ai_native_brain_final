# ai-brain · See it all / Graph Explorer — `ai-brain-09`

**Location:** `/ai-brain` → Section 07 · See it all (warm) → Graph Explorer cell  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~321
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container` content 1288px → `.ai-brain-grid--3 {grid-template-columns:repeat(3,1fr)}` (gap 0) → column = 1288/3 ≈ 429px. Card sits inside `.ai-brain-cell {padding:28px;border-right:1px}` (border-box): cell content ≈ 429 − 56 − 1 = 372px. Square → height = width.

**Type:** UI working
**Why:** Graph Explorer is inherently interactive; the value is the "click a node, its neighbors light up" micro-interaction. Small, self-contained, loops in 2–4s.

**What to show:** The real Graph Explorer, warm/light theme, in a small viewport: a force-directed cluster of nodes colored by integration, one Entity node clearly selected.
**How it looks / moves:**
  1. Graph drifts gently under force-directed physics.
  2. One central Entity node is selected (blue `#5b9bd5` ring); its direct neighbors brighten to their integration colors while the rest dim.
  3. A faint edge-pulse travels from the selected node to each neighbor.
  4. Hold, then the selection eases and the loop restarts. Light UI, blue accent only on the selection ring.
