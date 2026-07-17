# ai-brain · The case file — `ai-brain-05`

**Location:** `/ai-brain` → Section 03 · The case file (light)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~140
**Card shape:** portrait  (4:5)

**Inner white box (the only drawable area):**
  ~575×719 px @1x   ·   1150×1438 px @2x
  (outer box ~669×836 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container {width:min(1336px,100%);padding:0 24px}` → content 1288px. Card sits in col 1 of `.ai-brain-case-split {grid-template-columns:minmax(0,1fr) minmax(0,.86fr);gap:44px}`: outer = (1288 − 44) × (1 ÷ 1.86) = 669px. Portrait 4:5 → height = 669 × 5/4 = 836px.

**Type:** UI screen
**Why:** Copy describes a finished document that exists in one state — a case file with fixed sections. Static artifact, no motion needed.

**What to show:** One high-fidelity screenshot of the real Vernais case-file view, light theme, scrolled to the top. From top to bottom:
  - Root-cause header: a plain-language cause line with a `medium` confidence chip.
  - Ranked hypotheses: 3 rows, each with a horizontal support bar (leader longest), competing explanations named.
  - Measured impact: a stat row (events, users, window) with mono figures.
  - Inline numbered citations `[1] [2] [3]` linking to Sentry, PostHog, and GitHub.
**How it looks / moves:**
  Static frame. Dense real product UI, filled with real content (an activation-drop investigation). Blue `#5b9bd5` on the support bars and citation links; confidence chip in muted amber-grey. Keep all labels off the ~28px/26px safe padding.
