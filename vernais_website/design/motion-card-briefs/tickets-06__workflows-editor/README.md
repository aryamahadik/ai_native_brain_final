# tickets · Your workflows, your stages — `tickets-06`

**Location:** `/tickets` → Section 3 · Decompose › Your workflows, your stages (light, `.tickets-white`)  ·  `src/pages/tickets/tickets.markup.html` line ~90
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: content 1288px. `.vph--wide` is a full-width child of `.tickets-block` in `.tickets-container` → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** UI working
**Why:** One tidy, self-contained interaction: open the color picker on a node and the stage recolors. Reads and loops in 2 to 4 seconds as real DOM.

**What to show:** Light UI. The Workflows editor node canvas (like the built `.tickets-editor`).
  - A window chrome titled `Workflows · Product: Onboarding`. A dotted node canvas holds five draggable stage nodes joined by one-way arrows: `Backlog`, `In progress`, `In review`, `Verifying`, `Done`. Each node carries a color dot.
  - A color picker popover open beneath the `Verifying` node with a row of swatches, the blue `#5b9bd5` swatch selected.
**How it looks / moves:**
  1. Cursor drags the `Verifying` node a few px to settle it on the canvas; arrows re-track.
  2. The color picker opens under it.
  3. A swatch is chosen; the `Verifying` node dot and outline recolor to blue `#5b9bd5`.
  4. Hold, then loop. Everything else stays neutral on the light card. No dashes in labels.
