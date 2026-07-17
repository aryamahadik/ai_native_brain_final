# workflow · Identify / Problem statement + clusters — `workflow-05`

**Location:** `/workflow` → Section 4 · 01 Identify (warm/light)  ·  `src/pages/workflow/workflow.markup.html` line ~64
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.vph--wide` is a direct child of `.workflow-container` content 1288px (`--container:1336px` − 48). Full-width → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** UI working
**Why:** One tidy loop over a fixed dashboard: source-mix bars fill and the noise cluster peels off from the related ones. Small, self-contained, and the DOM scaffold already exists (`.workflow-idv`, `.workflow-clusters`, `.workflow-srcmix`, `.workflow-bar-fill`).

**What to show:** Light. The Identify view for **IN-42**. Left: a `.workflow-problem` card with a blue `#5b9bd5` left rule reading the AI problem statement ("Onboarding invite codes fail to apply for returning users on retry"). Right: a cluster panel listing related clusters (Invite retry loop · 23, Card decline copy · 14) plus a dashed **Noise · 6** cluster set aside. Below, a source-mix bar breakdown by integration + outcome: Stripe failed charges 41%, PostHog onboarding drop-offs 33%, Sentry errors 26%, each with a grounded count.
**How it looks / moves:**
  Loop ~3s. Signal counts tick up; the three source-mix bars sweep to their widths (Stripe bar in blue). The dashed **Noise** cluster nudges down and dims, separating from the counted clusters. Settle, hold ~1s, reset. Counts and labels stay off the safe padding.
