# security · It says "I don't know" — `security-05`

**Location:** `/security` → Section 03 · Anti-hallucination firewall › It says "I don't know" (light, `.sec-white`)  ·  `src/pages/security/security.markup.html` line ~72
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card is a direct full-width child of the block (`.vph--wide`), so outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** UI screen
**Why:** The copy is an explicit side-by-side of two answer states, each in one fixed state. The contrast is the point, not a sequence.

**What to show:** One light-theme screenshot, two answer cards side by side.
  - Left, cited answer (the real `.sec-answer-card--ok`): green inset rail; claim `Activation fell 4.2 points after the Apr 3 deploy.`; meta `backed by 56 events`; a blue `#5b9bd5` `confidence · high` pill; two source chips `Sentry #e4471`, `GitHub PR 812`.
  - Right, honest refusal (the real `.sec-answer-card--none`): muted grey inset rail; text `I have no evidence for that.`; no confidence pill; footer tag `no grounded evidence`.
  - A small centered caption under both: `both are correct behavior`.
**How it looks / moves:**
  Static frame. Left reads confident and grounded (green rail, blue pill, source chips); right reads deliberately plain and honest. No dashes in visible copy.
