# home · The Investigator / Root-cause receipt — `home-inv-receipt-vis`

**Location:** `/home` → Section 5 · The Investigator (near-black) → top of the duo stack  ·  `src/pages/home/home.markup.html` line ~105
**Card shape:** half  (2:1)

**Inner white box (the only drawable area):**
  ~595×297 px @1x   ·   1190×594 px @2x
  (outer box ~692×346 px; white box = 86% of outer.)
  Derived from: `.home-duo {grid-template-columns:5fr 6fr;gap:20px}` inside `.home-container` content 1288px. Col 2 (6fr) width = (1288 − 20) × 6/11 = 691.6px. `.vph--half` is 2:1 → height = 691.6 × 1/2 = 345.8px.

**Type:** UI screen
**Why:** This is a static artifact — a finished root-cause Case file receipt in one state. No motion needed to make the point; a scaffold already exists in markup (`.rcpt`).

**What to show:** Dark receipt card. Header "Root cause" with a 3-bar confidence meter reading **high**. Cause line: **InviteValidationError** in `onboarding-service`, introduced in `v2.2.1`. Measured impact block: `count(InviteValidationError)` = **56** (sentry); `onboarding_failed ÷ (onboarding_failed + activation)` = **85.7%** (posthog). Cited-from chips: Signal #a7f3, Signal #b210, Entity v2.2.1, Topic "Onboarding · InviteValidationError". A "View full case file →" link.
**How it looks / moves:**
  Static frame. Dense mono/product typography, muted greys, one warm accent on the confidence meter and cause term. Full-bleed to the white-box edge; keep chip text off the safe padding.
