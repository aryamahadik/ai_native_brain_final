# workflow · Decide / Two solution cards — `workflow-07`

**Location:** `/workflow` → Section 6 · 03 Decide (dark/nearblack)  ·  `src/pages/workflow/workflow.markup.html` line ~175
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.vph--wide` is a direct child of `.workflow-container` content 1288px (`--container:1336px` − 48). Full-width → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** UI screen
**Why:** A comparison board read in one fixed state: two solution cards side by side, one marked current. The point is the judgment, not a process. Scaffold exists (`.workflow-dv`, `.workflow-sol`, `.workflow-evi`).

**What to show:** Dark. The Decide board for **IN-42**, two solution cards side by side. **IN-42-S1** (default, reasons from the root cause) "Persist invite token across retry" — marked **current** with a blue `#5b9bd5` border/glow; below it two evidence rows: a green "supports" mark (Sentry trace #e4471) and a grey "contradicts" mark (QA note). **IN-42-S2** (signal-born, from a meeting) "Show clearer invite error copy" — carved from a Slack thread, one supports + one contradicts row, no current badge.
**How it looks / moves:**
  Static frame. Real dark product chrome; the current card carries the only blue accent, the other stays neutral. Supports = green mark, contradicts = muted mark. Keep the S1/S2 IDs and evidence text off the safe padding.
