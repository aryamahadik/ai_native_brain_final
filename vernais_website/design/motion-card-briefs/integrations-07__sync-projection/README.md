# integrations · The connector lifecycle · Sync — `integrations-07`

**Location:** `/integrations` → The connector lifecycle · Stage 04 Sync  ·  `integrations.markup.html` line ~282
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer. Derived from: `.integrations-container` width min(1336px) − 48px = 1288 content; `.integrations-grid--3` repeat(3,1fr), no gap → track ≈ 429px; inside `.integrations-stage`/`.integrations-cell` padding 28px + 1px border → vph outer ≈ 372px; inner = 372 × 0.86.)

**Type:** Video
**Why:** The copy narrates a transformation over time — records "stream in", get "projected down", then "land in the graph." Multi-stage A→B→C with too many moving pieces to hand-loop cleanly; render as a short screen-capture clip.

**What to show:** The Figma `comments` sync running, dark UI. Full payload rows stream in from the source, get projected to only the selected fields, then drop into the graph. Anchor to the real receipt beside it: `figma · comments`, `synced 218 records · source: live`, `fields kept id, message, created_at`, `always kept + pk, cursor`. Accent counters and `live` in blue `#5b9bd5`.

**How it looks / moves:**
  ~4s clip.
  1. Fat raw records slide in from the top (many columns each).
  2. Mid-frame, each record is projected down: unselected columns fade away, leaving `id, message, created_at` (+ `pk`, `cursor` pinned).
  3. Trimmed records land as nodes in the graph below; the `synced` counter climbs toward **218**.
  Loops back to an empty stream. Steady, product-real, no flashy effects.
