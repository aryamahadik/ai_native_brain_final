# workflow · Measure / Lock baseline + sparkline — `workflow-09`

**Location:** `/workflow` → Section 8 · 05 Measure (dark/nearblack)  ·  `src/pages/workflow/workflow.markup.html` line ~296
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.vph--wide` is a direct child of `.workflow-container` content 1288px (`--container:1336px` − 48). Full-width → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** UI working
**Why:** One tidy loop: the metric locks as a baseline and the outcome sparkline climbs from 42% to 68%. Self-contained, reads in 2–4s, and the scaffold exists (`.workflow-lockbar`, `.workflow-mstat`, `.workflow-spark`).

**What to show:** Dark. The Measure view for **IN-42 · Onboarding invite failure**. A lock-as-baseline bar (frozen baseline fill at 42%, latest fill at 68% in blue `#5b9bd5`) with a "Locked · immutable" label. Two stat tiles: **Baseline 42%** and **Latest 68%** (latest in light blue `#a7d0ef`). A growth sparkline panel climbing from 42 → 68% across snapshot readings, plus a status pill (**Tracking**).
**How it looks / moves:**
  Loop ~3s. A lock icon clicks — the baseline fill freezes at 42% and gets its immutable label. Each new reading appends a point: the sparkline draws left to right up to 68%, and the **Latest** stat counts 42 → 68%. Hold ~1s, reset. Percentages and labels stay off the safe padding.
