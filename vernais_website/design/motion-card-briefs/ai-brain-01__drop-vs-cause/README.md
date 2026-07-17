# ai-brain · Why a dashboard can't answer "why" — `ai-brain-01`

**Location:** `/ai-brain` → Why a dashboard can't answer "why" (dark thesis)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~34
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~519×519 px @1x   ·   1038×1038 px @2x
  (outer box ~604×604 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container {width:min(1336px,100%);padding:0 24px}` → content 1288px. Card sits in col 2 of `.ai-brain-thesis-grid {grid-template-columns:1.02fr .98fr;gap:56px}`: outer = (1288 − 56) × (0.98 ÷ 2.0) = 604px. Square → height = width.

**Type:** Video
**Why:** Copy narrates a two-state transformation (a flat drop, then a live investigation that "resolves" to a cause) — A→B over time, too much sequence for a clean loop.

**What to show:** A dark split panel of the real Vernais product. Left: an activation rate line chart, flat then dropping, annotated `down 38%` with a deploy marker at `v2.2.1`. Right: the Investigator resolving that drop to a cited root cause, ending on a source chip reading `deploy v2.2.1`.
**How it looks / moves:**
  1. Left chart draws in; activation line falls off a cliff after the deploy tick; `38%` delta counts up in red-muted grey.
  2. A caption appears: "A dashboard shows the drop."
  3. Right panel wakes: a mini stage timeline ticks Decompose → Scope → Recall, jury dots flicker.
  4. It settles on a root-cause line and a blue `#5b9bd5` source chip: cause traced to `deploy v2.2.1`.
  5. Hold ~1.5s on the resolved state, then loop. Dark UI, blue accent only on the resolved cause.
