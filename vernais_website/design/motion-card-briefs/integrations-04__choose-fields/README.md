# integrations · The connector lifecycle · Choose fields — `integrations-04`

**Location:** `/integrations` → The connector lifecycle · Stage 03 Choose fields (the `--current` stage)  ·  `integrations.markup.html` line ~268
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer. Derived from: `.integrations-container` width min(1336px) − 48px = 1288 content; `.integrations-grid--3` repeat(3,1fr), no gap → track ≈ 429px; inside `.integrations-stage`/`.integrations-cell` padding 28px + 1px border → vph outer ≈ 372px; inner = 372 × 0.86.)

**Type:** UI working
**Why:** This is the showcased current stage and its point is the interaction: "a tri-state checkbox rolls selection up and down the tree." One tidy, self-contained loop on real DOM (the `.integrations-tree` component already exists).

**What to show:** The recursive field tree for the Figma `comments` stream, dark UI. Rows with checkbox + field name + type + badges + fill-rate bar:
  · `id` (string) — checked, **ID** badge, bar ~100%.
  · `message` (string) — checked, bar ~98%.
  · `created_at` (timestamp) — checked, **CURSOR** badge, bar ~100%.
  · `user` (object) — expandable parent, tri-state checkbox.
  · child `user.avatar_url` (string) — **DOC** badge, bar at **0%** (documented but unseen).
  Accent tri-state/partial state and ID badge in blue `#5b9bd5`.

**How it looks / moves:**
  ~3s loop. Beat 1: the `user` parent checkbox is clicked → goes to partial (blue tri-state), its children reveal. Beat 2: check `user.avatar_url`; its 0% fill bar stays empty (flagged, not synced). Beat 3: the parent rolls up to fully checked; fill bars ease in. Hold, then reset. Clean, subtle micro-motion only.
