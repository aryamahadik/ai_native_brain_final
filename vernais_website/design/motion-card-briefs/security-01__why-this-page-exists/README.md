# security · Why this page exists — `security-01`

**Location:** `/security` → Section 02 · Why this page exists (dark, `.sec-nebula`)  ·  `src/pages/security/security.markup.html` line ~28
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~503×503 px @1x   ·   1006×1006 px @2x
  (outer box ~585×585 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {width:min(var(--container),100%);padding:0 24px}` → content 1288px. Card is column 2 of `.sec-thesis-grid {grid-template-columns:1.05fr .95fr;gap:56px}` → outer width = (1288 − 56) × 0.95/2.0 = 585px. Square 1:1 → height = 585px.

**Type:** UI screen
**Why:** The copy names one artifact that exists: an answer plus its receipt in a single fixed state. No process, no motion needed.

**What to show:** One Vernais answer card (the real `.sec-answer-card` component) floating on the dark surround.
  - Serif claim: `Activation rate fell 4.2 points after the Apr 3 deploy.`
  - Receipt tag row beneath: a source chip with a blue `#5b9bd5` dot reading `Sentry · error span #e4471`, a blue high-confidence pill `confidence · high`, and a green check `NLI gate · passed`.
**How it looks / moves:**
  Static frame, dark theme behind a clean white/near-white answer card. Blue accent only on the source dot and confidence pill; the gate check in green. No dashes in visible copy.
