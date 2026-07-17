# home · The Investigator / "I don't know" — `home-inv-visual`

**Location:** `/home` → Section 5 · The Investigator (near-black) → bottom of the duo stack  ·  `src/pages/home/home.markup.html` line ~142
**Card shape:** half  (2:1)

**Inner white box (the only drawable area):**
  ~595×297 px @1x   ·   1190×594 px @2x
  (outer box ~692×346 px; white box = 86% of outer.)
  Derived from: `.home-duo {grid-template-columns:5fr 6fr;gap:20px}` inside `.home-container` content 1288px. Col 2 (6fr) width = (1288 − 20) × 6/11 = 691.6px. `.vph--half` is 2:1 → height = 691.6 × 1/2 = 345.8px.

**Type:** UI screen
**Why:** A single honest-answer state — the product returning "I have no evidence for this" when grounded evidence is zero. Static artifact, no motion needed.

**What to show:** Dark answer card. Big serif quote "I have no evidence for this." A meta tag reading "zero grounded evidence" (muted grey). Below it, a short product line: an empty evidence list with a 0 count and a greyed "no grounded signals" state, making clear the answer is an honest refusal, not a guess.
**How it looks / moves:**
  Static frame. Restrained, dark, muted greys throughout. No blue accent — the point is the absence of evidence. Keep the quote and label off the safe padding.
