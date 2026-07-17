# security · The confidence gate — `security-04`

**Location:** `/security` → Section 03 · Anti-hallucination firewall › The confidence gate (light, `.sec-white`)  ·  `src/pages/security/security.markup.html` line ~62
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~504×504 px @1x   ·   1008×1008 px @2x
  (outer box ~586×586 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card sits in a `.sec-cell` (padding 28px) of `.sec-grid--2 {grid-template-columns:1fr 1fr}` (no gap; 1px borders). Column ≈ 643px → cell content ≈ 586px. Square 1:1 → height = 586px.

**Type:** UI working
**Why:** The copy is a transformation that reads as one tidy loop: a claim hits the NLI gate and its confidence is capped high → medium. A short 3s loop lands it better than a still.

**What to show:** The `.sec-gate` flow, light theme: a root-cause claim chip → NLI gate node → confidence pill.
  - Claim chip: `deploy IN-42 caused the activation drop`.
  - Gate node labeled `NLI gate · checks entailment vs retrieved evidence`.
  - Confidence pill on the right.
**How it looks / moves:**
  Loop ~3s. Beat 1: claim enters with a blue `#5b9bd5` `confidence · high` pill. Beat 2: the gate runs, flags `not verbatim entailed`. Beat 3: the pill flips high → medium, recolors to muted grey, with a small `capped` label. Hold ~0.6s, then reset. No run-to-run flicker; one clean cap each loop. No dashes in visible copy.
