# home · The workspace / Surfaces converge — `home-surfaces`

**Location:** `/home` → Section 7 · Surfaces that replace your tools (warm) → right of the split  ·  `src/pages/home/home.markup.html` line ~200
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~617×617 px @1x   ·   1234×1234 px @2x
  (outer box ~718×718 px; white box = 86% of outer.)
  Derived from: `.vph-split {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:40px}` inside `.home-container` content 1288px. The `.vph` square is the second child → 1.15fr column = (1288 − 40) × 1.15/2 = 717.6px. It is the tallest item in the stretch row, so its 1:1 holds → height = width = 717.6px.

**Type:** UI working
**Why:** One tidy, self-contained convergence: four real surfaces routing into a single hub. Reads in 2–4s and loops cleanly as real DOM.

**What to show:** Light. Four labeled surface cards with their real icons around the edge — **Codex** (replaces Notion), **Wire** (replaces Slack), **Beam** (replaces Google Meet), **Forge** (replaces Jira) — each holding one artifact: a signal, a message, a transcript, a task. A central Initiative hub card: **IN-42**.
**How it looks / moves:**
  1. Four surface cards sit at the corners; the IN-42 hub sits center, dim.
  2. In turn, each surface emits its artifact along a connector into the hub (signal, then message, then transcript, then task).
  3. Each arrival bumps the IN-42 hub: an evidence count ticks up and the hub brightens in blue `#5b9bd5`.
  4. Hold on all four routed, then loop. Blue accent only on the active connector and hub.
