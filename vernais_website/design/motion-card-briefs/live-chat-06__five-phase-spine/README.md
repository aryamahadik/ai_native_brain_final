# /live-chat · How it fits the spine — `live-chat-06`

**Location:** `/live-chat` → 05 · The five-phase spine (How it fits the spine)  ·  `src/pages/live-chat/live-chat.markup.html` line ~178
**Card shape:** split art box  (1:1)

**Inner white box (the only drawable area):**
  ~456×456 px @1x   ·   912×912 px @2x
  (outer box ~530×530 px; white box = 86% of outer. Derived from: `.live-chat-container` content 1288; `.vph-split {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr); gap:40px}` — the art box is the 0.85fr track, so outer width = (1288−40) × 0.85/(0.85+1.15) = 1248×0.425 = 530; `.vph-split .vph` keeps aspect-ratio 1/1 → 530.)

**Type:** UI working
**Why:** The copy is one self-contained relationship — Wire "feeding Validate and Decide" along a fixed five-phase rail. That reads as a small looping interaction (two feeds pulsing into two phases), not a multi-stage process or a static-only artifact.

**What to show:** A compact vertical or stacked five-phase spine rail (mirrors `.live-chat-spine`): `Identify` → `Validate` → `Decide` → `Act` → `Measure`, numbered, muted grey. A small Wire chip sits to the side with two connectors reaching to the `Validate` and `Decide` phases.
**How it looks / moves:**
  Loop: the Wire chip emits two pulses that travel its connectors into `Validate` and `Decide`; those two phases tint blue and their phase-tag labels light, then settle; brief hold; reset. `Identify`, `Act`, `Measure` stay quiet grey throughout. ~3s, clean loop.
  Warm/light section (`#f7f6f5`) → light rail. Blue `#5b9bd5` (tag `#3f7fb8`) only on the Wire chip, the two live connectors, and the two fed phases; numbers and inactive phases stay muted grey.
