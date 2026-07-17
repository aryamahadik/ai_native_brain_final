# security · The closed-menu metric lock — `security-03`

**Location:** `/security` → Section 03 · Anti-hallucination firewall › The closed-menu metric lock (light, `.sec-white`)  ·  `src/pages/security/security.markup.html` line ~57
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~504×504 px @1x   ·   1008×1008 px @2x
  (outer box ~586×586 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card sits in a `.sec-cell` (padding 28px) of `.sec-grid--2 {grid-template-columns:1fr 1fr}` (no gap; 1px borders). Column ≈ 643px → cell content = 643 − 56 padding − 1 border ≈ 586px. Square 1:1 → height = 586px.

**Type:** UI screen
**Why:** The `.sec-menu` allowed-events list is a fixed artifact. The struck off-menu row and the highlighted default read in one glance, no motion required.

**What to show:** One light-theme allowed-events menu (the real `.sec-menu` component).
  - Header row: `Allowed events · field index`.
  - On-menu rows, each tagged `on menu`: `onboarding_started`, `onboarding_completed`, `onboarding_failed`.
  - Off-menu pick struck through and muted, tagged `off menu`: `funnel_activation_est`.
  - Final row highlighted blue `#5b9bd5`, tagged `grounded default`: `onboarding_completed / onboarding_started`.
**How it looks / moves:**
  Static frame. The struck off-menu row is line-through and muted; the fallback default row carries the blue accent tint. Numerator over denominator shown as real event names. No dashes in visible copy.
