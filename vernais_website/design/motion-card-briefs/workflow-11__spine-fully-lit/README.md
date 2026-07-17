# workflow · Through-line / The spine fully lit — `workflow-11`

**Location:** `/workflow` → Section 9 · The through-line (light/white)  ·  `src/pages/workflow/workflow.markup.html` line ~356
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~575×575 px @1x   ·   1150×1150 px @2x
  (outer box ~669×669 px; white box = 86% of outer.)
  Derived from: `.vph--square` is the 2nd child of `.workflow-thru-grid {grid-template-columns:.9fr 1.1fr; gap:clamp(40px,5vw,72px)}` inside `.workflow-container` content 1288px (1336 − 48). At design width (viewport ≥1440 → gap caps at 72px): available = 1288 − 72 = 1216px; the `1.1fr` column = 1216 × 1.1/2 = 668.8px. Square 1:1 → 669×669.

**Type:** UI working
**Why:** One tidy loop of the finished spine lighting up in order — a single thread through five nodes, end to end. Small, buildable DOM (`.workflow-track`, `.workflow-tnode`, `.workflow-tdot` exist), reads in 2–4s.

**What to show:** Light. The completed initiative track for **IN-42**: five nodes in a row — **Identify · Validate · Decide · Act · Measure** — connected by one horizontal thread, with an `IN-42` pill pinned at the start of the rail. Every node lit (blue `#5b9bd5` dots with soft blue halo), each with its one-word question label beneath.
**How it looks / moves:**
  Loop ~3s. The thread draws left to right; nodes light in sequence Identify → Validate → Decide → Act → Measure, each dot popping to blue with its halo as the thread reaches it. When the last node lights, the whole spine holds fully lit ~1s, then resets. Node labels and the IN-42 pill stay off the safe padding.
