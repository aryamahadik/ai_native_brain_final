# tickets · The difference — `tickets-13`

**Location:** `/tickets` → Section 7 · The difference › Why it beats Jira (light, `.tickets-white`)  ·  `src/pages/tickets/tickets.markup.html` line ~244
**Card shape:** split art box  (1:1)

**Inner white box (the only drawable area):**
  ~456×456 px @1x   ·   912×912 px @2x
  (outer box ~530×530 px; white box = 86% of outer.)
  Derived from: content 1288px. Card is the art box of `.vph-split.vph-split--rev {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:40px}` → outer = (1288 − 40) × 0.85/2.0 = 530px. Square 1:1 → height = 530px.

**Type:** UI screen
**Why:** The section copy (label is empty; inferred from the "Every ticket traces back to evidence" reason and the source comment) is the lineage ribbon across the top of a Task. A static artifact showing the chain, no motion needed.

**What to show:** Light UI. The lineage ribbon that sits across the top of a Task drawer (like the built `.tickets-lineage`).
  - A left-to-right chain of connected nodes, each a labeled dot: `IN-42-T3` → Solution `IN-42-S1` → Hypothesis `IN-42-H1` → `Investigation` → the `Case file`.
  - Segments are directional connectors; the end node (the Case file, the evidence) is the emphasized terminus.
**How it looks / moves:**
  Static. The chain reads as one unbroken thread back to evidence. The terminus node in blue `#5b9bd5`; IDs in mono, muted grey; connector segments graduate from grey into the blue accent toward the Case file. No dashes.
