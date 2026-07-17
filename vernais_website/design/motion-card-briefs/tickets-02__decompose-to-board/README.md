# tickets · Decompose — `tickets-02`

**Location:** `/tickets` → Section 3 · Decompose › From a fix to a board (light, `.tickets-white`)  ·  `src/pages/tickets/tickets.markup.html` line ~50
**Card shape:** split art box  (1:1)

**Inner white box (the only drawable area):**
  ~456×456 px @1x   ·   912×912 px @2x
  (outer box ~530×530 px; white box = 86% of outer.)
  Derived from: content 1288px. Card is the art box of `.vph-split {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:40px}` → outer = (1288 − 40) × 0.85/2.0 = 530px. Square 1:1 → height = 530px.

**Type:** Video
**Why:** The copy verb is "decomposing" — one Solution transforming into three typed Tasks. A multi-step fan-out over time; a spec Video trigger.

**What to show:** Light product UI. One source Solution card carving into three Task cards.
  - Source: `IN-42-S1 · Guard invite validation and add regression cover`, tinted with the blue accent.
  - Fans down into three typed Tasks, each with title, type tag, and its own first stage: `IN-42-T1` tech · Branch, `IN-42-T2` design · Draft, `IN-42-T3` tech · Branch.
**How it looks / moves:**
  1. `IN-42-S1` sits alone, centered.
  2. A connector fans out from its base into three lines.
  3. The three Task cards drop in along the lines, staggered, each stamping its type tag and stage as it lands.
  4. Hold on the settled board, then loop. Blue `#5b9bd5` on IDs and connectors; type tags muted grey. No dashes.
