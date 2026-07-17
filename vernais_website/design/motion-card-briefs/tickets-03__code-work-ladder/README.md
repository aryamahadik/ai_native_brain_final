# tickets · Three task types (tech) — `tickets-03`

**Location:** `/tickets` → Section 3 · Decompose › Three task types › Code work (light, `.tickets-white`)  ·  `src/pages/tickets/tickets.markup.html` line ~62
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer.)
  Derived from: content 1288px. Card sits in a `.tickets-cell {padding:28px}` of `.tickets-grid--3 {grid-template-columns:repeat(3,1fr)}` (no gap, 1px borders). Column ≈ 429px → cell content = 429 − 56 padding − 1 border ≈ 372px. Square 1:1 → height = 372px.

**Type:** UI screen
**Why:** A small square showing one artifact: the tech state-machine ladder. Static diagram, no motion needed.

**What to show:** Light UI. The `tech` state machine as a labeled ladder.
  - Five stages, left to right, joined by one-way arrows: `Branch`, `PR`, `Merged`, `Verifying`, `Done`.
  - Small git glyph on Branch/PR; a Sentry mark on the Verifying stage, signaling the gate.
  - A `tech` type tag pinned top-left.
**How it looks / moves:**
  Static. Verifying is the one stage tinted blue `#5b9bd5` (the gated step); the rest are neutral pills on the light card. Stage labels in mono, arrows muted grey. No dashes.
