# tickets · Three task types (non-tech) — `tickets-05`

**Location:** `/tickets` → Section 3 · Decompose › Three task types › Content, ops, comms (light, `.tickets-white`)  ·  `src/pages/tickets/tickets.markup.html` line ~74
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer.)
  Derived from: content 1288px. Card sits in a `.tickets-cell {padding:28px}` of `.tickets-grid--3 {grid-template-columns:repeat(3,1fr)}` (no gap, 1px borders). Column ≈ 429px → cell content = 429 − 56 padding − 1 border ≈ 372px. Square 1:1 → height = 372px.

**Type:** UI screen
**Why:** A small square showing one artifact: the lighter non-tech flow. Static diagram, no motion.

**What to show:** Light UI. The `non-tech` flow as a labeled ladder.
  - Three stages, left to right, joined by one-way arrows: `Draft`, `In progress`, `Ship`.
  - Deliberately lighter than the tech ladder: no branch, no gate, no engineering stages.
  - A `non-tech` type tag pinned top-left.
**How it looks / moves:**
  Static. `In progress` tinted blue `#5b9bd5`; the other two neutral pills. Fewer, wider pills so the lighter flow reads as intentionally simpler. Mono labels, muted grey arrows. No dashes.
