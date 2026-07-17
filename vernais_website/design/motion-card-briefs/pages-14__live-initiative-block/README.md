# pages · Live initiative blocks — `pages-14`

**Location:** `/pages` → Section 6 · Live initiative blocks (dark nebula)  ·  `src/pages/pages/pages.markup.html` line ~169
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~609×609 px @1x   ·   1218×1218 px @2x
  (outer box ~708×708 px; white box = 86% of outer.)
  Derived from: `.pages-container` content 1288px. `.pages-live-grid {grid-template-columns:1.35fr 1fr;gap:56px}`; card is the 1.35fr column → outer width = (1288 − 56) × (1.35 / 2.35) = 708px. Square → height = width. Note: `.pages-live-grid` is `align-items:stretch`, so the box may be stretched to the text column's height at build; treat 708 as the width-anchored target and crop/extend height to match.

**Type:** UI working
**Why:** The value is "stays live": a dashboard block that reflects current state with real micro-motion (pulse, count tick, phase highlight). Buildable as real DOM per the existing `.pages-live-block`.

**What to show:** Dark. A Vernais weekly-update doc (title `Week 32 · Onboarding`) with a live initiative-dashboard block near the top: header `IN-42 · Activation drop` with a pulsing live dot and a `LIVE` tag; a five-phase rail `Identify · Validate · Decide · Act · Measure` with `Decide` active in blue `#5b9bd5`; stat tiles `34 signals` and `3 hypotheses`; and a source-mix bar split into four blue-to-grey segments.
**How it looks / moves:**
  1. Block sits in the doc; the live dot pulses blue steadily.
  2. The `signals` stat ticks `33 → 34`; a faint blue flash on the tile.
  3. The phase rail advances its glow to `Decide` (blue), the source-mix bar segments settle into place.
  4. Hold 1.5s, reset, loop. Everything else stays muted; blue only on the live dot, active phase, and accent stat.
