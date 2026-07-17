# ai-brain · See it all / Data-flow walkthrough — `ai-brain-11`

**Location:** `/ai-brain` → Section 07 · See it all (warm) → Data-flow walkthrough cell  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~331
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container` content 1288px → `.ai-brain-grid--3 {grid-template-columns:repeat(3,1fr)}` (gap 0) → column = 1288/3 ≈ 429px. Card sits inside `.ai-brain-cell {padding:28px;border-right:1px}` (border-box): cell content ≈ 429 − 56 − 1 = 372px. Square → height = width.

**Type:** UI working
**Why:** A single Signal's journey through a fixed pipeline of stages. In a small square this reads as a compact pipe that lights up stage by stage and loops cleanly.

**What to show:** The real data-flow walkthrough pipe, warm/light theme: one Signal traced through the stages `raw → dedup → embed → route → extract → verify → resolve → topic`, rendered as connected mono stage nodes. The final `topic` node is blue-accented.
**How it looks / moves:**
  1. The raw payload node is highlighted first.
  2. A blue `#5b9bd5` progress fill advances one stage at a time along the pipe; each stage lights as it becomes active, then settles.
  3. The pipe completes at `resolve → topic`; the final node holds blue.
  4. Brief hold on the finished pipe, then the fill resets and loops. Light UI, blue accent only on the active/terminal stage.
