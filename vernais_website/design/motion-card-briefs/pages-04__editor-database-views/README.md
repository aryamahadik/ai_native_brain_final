# pages · The editor — `pages-04`

**Location:** `/pages` → Section 3 · The editor / Inline databases, multiple views (light)  ·  `src/pages/pages/pages.markup.html` line ~60
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~229×229 px @1x   ·   458×458 px @2x
  (outer box ~266×266 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap). Column = 322px. Card inside `.pages-cell {padding:28px}` → outer width = 322 − 56 = ~266px. Square.

**Type:** UI working
**Why:** The value is one small looping interaction: a view switcher flips the same dataset Table → Board → Gallery → List.

**What to show:** Light. An inline Vernais database titled `Signals`, with a view-tab bar reading `Table · Board · Gallery · List`. One dataset (rows like `IN-42 Activation drop`, `IN-51 Invite edge case`) re-renders across each view; active tab in blue `#5b9bd5`.
**How it looks / moves:**
  1. Table view: 4 tidy rows. Active tab `Table` blue.
  2. Tab slides to `Board`; rows morph into cards across two columns (spring). One card has a blue top rule.
  3. Flip to `Gallery` (thumb cards), then `List` (compact rows).
  4. Cycle back to Table; loop ~4s. Same data throughout, only the layout changes.
