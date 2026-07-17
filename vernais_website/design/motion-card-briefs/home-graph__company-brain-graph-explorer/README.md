# home · The Company Brain — `home-graph`

**Location:** `/home` → Section 4 · The Company Brain (warm)  ·  `src/pages/home/home.markup.html` line ~86
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.home-container` content 1288px (1336 − 48). `.vph--wide` is a direct child of the container → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** Video
**Why:** A force-directed knowledge graph settling under physics plus a select-and-highlight beat is too many simultaneously moving parts to hand-build as looping DOM. Render as a screen-capture clip.

**What to show:** The real Graph Explorer product surface, dark theme. A force-directed cluster of nodes colored by source, a right-side detail panel bound to Entity `v2.2.1`, listing its inbound Signals from sentry, github, and stripe.
**How it looks / moves:**
  1. Graph settles under force-directed physics; nodes drift into place.
  2. The `v2.2.1` Entity node is selected (blue `#5b9bd5` ring); its direct neighbours brighten to their source colors, the rest dim.
  3. The detail panel populates: entity name `v2.2.1`, then its inbound Signals list (sentry, github, stripe) fills in row by row.
  4. Hold, then release and loop. Dark UI, blue accent only on the selection.
