# virtual-meet · From transcript to evidence — `virtual-meet-05`

**Location:** `/virtual-meet` → It becomes evidence → What happens when the call ends  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~105
**Card shape:** split art box  (1:1)

**Inner white box (the only drawable area):**
  ~456×456 px @1x   ·   912×912 px @2x
  (outer box ~530×530 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container` content 1288px; `.vph-split {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:40px}` → art fraction 0.85/2 = 0.425, outer = (1288−40)×0.425 = 530.4; square 1:1.)

**Type:** Video
**Why:** The copy narrates a three-stage A→B→C transformation ("becomes a Signal, then lands in the phase"), not a single resting artifact.

**What to show:** A three-step flow, light UI. Step 1: a meeting transcript card. Step 2: it becomes a Signal, `kind=transcript`, tagged "correlated" and "classified." Step 3: it lands in Initiative `IN-42`'s Validate phase, tagged "Built." Blue `#5b9bd5` accent on the active step.

**How it looks / moves:**
  1. Transcript card sits at left.
  2. It collapses into a compact `Signal (kind=transcript)` chip; "correlated" then "classified" tags snap on.
  3. The Signal slides into the "Validate" phase slot of the IN-42 spine; a "Built" tag appears and the phase glows blue.
  4. Hold ~1s on the filed end state, then loop. Given the square, use large steps with generous spacing; keep the flow horizontal.
