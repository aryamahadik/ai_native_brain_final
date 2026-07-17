# ai-brain · Measured, not guessed — `ai-brain-06`

**Location:** `/ai-brain` → Section 04 · Measured, not guessed (warm)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~222
**Card shape:** square art box, but aspect is overridden (see below)

**Inner white box (the only drawable area):**
  ~482×516 px @1x   ·   964×1032 px @2x   (height is layout-driven — estimate)
  (outer box ~560×600 px; white box = 86% of outer.)
  Derived from: `.vph` → col 2 of `.ai-brain-metric-split {grid-template-columns:minmax(0,1fr) minmax(0,.82fr);gap:44px}` → `.ai-brain-block` (full width, no max-width) → `.ai-brain-container` (content 1288px). Outer width = (1288 − 44) × (0.82 ÷ 1.82) = 1244 × 0.4505 = 560px; inner = 560 × 0.86 = 482px. **Exception:** `.ai-brain-metric-split .vph {aspect-ratio:auto;height:100%}` with `align-items:stretch` stretches the box to the left copy column's height (three body paragraphs + the metric card), not a 1:1 ratio. Height ≈ 600px outer / ~516px inner, estimated and layout-driven, not a fixed ratio.

**Type:** UI screen
**Why:** Copy describes a single artifact — the tracking-metric card in one computed state. Static thing that exists; no motion needed.

**What to show:** One clean screenshot of the real Vernais tracking-metric card, warm/light theme:
  - Kicker: `Tracking metric · closed-menu grounding lock`.
  - Name: `Activation success rate`.
  - Formula (mono): `Activated / (Activated + Onboarding Failed)`.
  - Big value: `65.1%` in blue `#5b9bd5`, with `%` muted and smaller.
  - Sub: baseline-locked note.
  - Closed-menu block: label `only events the field index found` + chips `Activated` `Invite Sent` `Onboarding Failed` `Sign Up`.
**How it looks / moves:**
  Static frame, product-fidelity. Blue accent only on the value; chips in warm grey; formula and menu label in mono. No dashes in any copy.
