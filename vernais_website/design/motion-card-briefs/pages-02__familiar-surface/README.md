# pages · A familiar surface — `pages-02`

**Location:** `/pages` → Section 2 · Why it's different / thesis (dark nebula)  ·  `src/pages/pages/pages.markup.html` line ~33
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~503×503 px @1x   ·   1006×1006 px @2x
  (outer box ~585×585 px; white box = 86% of outer.)
  Derived from: `.pages-container {width:min(1336px,100%);padding:0 24px}` → content 1336 − 48 = 1288px. `.pages-thesis-grid {grid-template-columns:1.05fr .95fr;gap:56px}`; card is the .95fr column → outer width = (1288 − 56) × (0.95 / 2.0) = 585px. Square → height = width.

**Type:** UI working
**Why:** One tidy self-contained transformation (a dead file becomes a live Signal feeding Validate) that reads in 3s and loops. Simple enough as real DOM.

**What to show:** Dark. A single doc file `onboarding-prd.md` sits inert in a folder (dashed, dimmed, mono filename). It converts into a tagged Vernais Signal chip `IN-42 · Activation drop`, labeled `statement` and scored, that slides into a Validate lane.
**How it looks / moves:**
  1. Dead file card, greyed, dashed border, tagged nothing. Hold 0.6s.
  2. A blue `#5b9bd5` tag pill snaps on; the card lights and reforms into a Signal chip with `IN-42`, a live dot, and a `Validate` lane label.
  3. The chip glides right into the Validate lane; a small `feeds Validate` caption fades in.
  4. Hold 1s, reset to the dead file, loop. Blue accent only on the Signal state.
