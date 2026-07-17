# tickets · Three task types (design) — `tickets-04`

**Location:** `/tickets` → Section 3 · Decompose › Three task types › UI & asset work (light, `.tickets-white`)  ·  `src/pages/tickets/tickets.markup.html` line ~68
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer.)
  Derived from: content 1288px. Card sits in a `.tickets-cell {padding:28px}` of `.tickets-grid--3 {grid-template-columns:repeat(3,1fr)}` (no gap, 1px borders). Column ≈ 429px → cell content = 429 − 56 padding − 1 border ≈ 372px. Square 1:1 → height = 372px.

**Type:** UI screen
**Why:** A small square showing one artifact: the design state-machine ladder. Static diagram, no motion.

**What to show:** Light UI. The `design` state machine as a labeled ladder.
  - Four stages, left to right, joined by one-way arrows: `Draft`, `Review`, `Approve`, `Done`.
  - No engineering gates; the shape is review-and-approve, tuned for design.
  - A `design` type tag pinned top-left.
**How it looks / moves:**
  Static. `Review` tinted blue `#5b9bd5` as the active review stage; the rest neutral pills. Mono stage labels, muted grey arrows. Reads clearly at 320px. No dashes.
