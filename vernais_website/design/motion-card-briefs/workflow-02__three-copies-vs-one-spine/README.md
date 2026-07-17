# workflow · Thesis / Three copies vs one spine — `workflow-02`

**Location:** `/workflow` → Section 2 · Thesis "One arc, one thread" (dark nebula)  ·  `src/pages/workflow/workflow.markup.html` line ~29
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~513×513 px @1x   ·   1026×1026 px @2x
  (outer box ~596×596 px; white box = 86% of outer.)
  Derived from: `.vph--square` is the 2nd child of `.workflow-thesis-grid {grid-template-columns:1.02fr .98fr; gap:clamp(40px,5vw,72px)}` inside `.workflow-container` content 1288px (1336 − 48). At design width (viewport ≥1440 → gap caps at 72px): available = 1288 − 72 = 1216px; the `.98fr` column = 1216 × 0.98/2 = 596px. Square 1:1 → 596×596.

**Type:** UI working
**Why:** A tidy, self-contained loop: three tool copies flip to stale while the one Vernais spine stays live. One state change, buildable as real DOM (`.workflow-stale-row`, `.workflow-stale-join` exist).

**What to show:** Dark. Three stacked "copy" rows, each a real source going stale: **Tracker · sheet activation_q3.xlsx** (Google Sheets), **Story · Onboarding deck v4** (slide deck), **Judgment · Growth memo** (a doc). Below them, separated, one live Vernais spine row: **IN-42 · Onboarding invite failure**, grounded end to end, with a blue `#5b9bd5` live dot.
**How it looks / moves:**
  Loop ~3s. A field changes upstream; in sequence the three copy rows each flip their tag grey → red **STALE** (subtle pulse). The Vernais spine row stays lit: its blue join dot pulses once and a small "grounded" line holds steady. Reset and repeat. IDs and tags stay off the safe padding.
