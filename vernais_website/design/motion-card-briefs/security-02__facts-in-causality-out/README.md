# security · Facts in. Causality out. — `security-02`

**Location:** `/security` → Section 03 · Anti-hallucination firewall › Facts in. Causality out. (light, `.sec-white`)  ·  `src/pages/security/security.markup.html` line ~48
**Card shape:** split art box  (1:1 square)

**Inner white box (the only drawable area):**
  ~456×456 px @1x   ·   912×912 px @2x
  (outer box ~530×530 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card is the `0.85fr` art box of `.vph-split {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:40px}` → outer width = (1288 − 40) × 0.85/2.0 = 530px. Square 1:1 → height = 530px.

**Type:** UI screen
**Why:** A static ledger contrasting what the graph stores versus what stays uncomputed. The point is the wall between the two, not a sequence.

**What to show:** One light-theme panel, split into two labeled columns.
  - Left header `STORED IN THE GRAPH`: two grounded edge rows, each with a blue `#5b9bd5` mark. Row 1: `Signal #s2231 — RESOLVES_TO — Entity #e4471 (Onboarding API)`. Row 2: `error spike 14:02 — TEMPORAL_NEAR — deploy IN-42`.
  - Right header `NOT STORED · DERIVED AT QUERY TIME`: a ghosted, muted card `deploy IN-42 caused the activation drop`, visibly greyed with a tag `computed on demand`.
**How it looks / moves:**
  Static frame. Left reads solid and grounded (blue marks); right reads deliberately faded to show it is never baked in. No dashes in visible copy (write `TEMPORAL_NEAR`, `RESOLVES_TO` as shown).
