# integrations · The connector lifecycle · Purge — `integrations-09`

**Location:** `/integrations` → The connector lifecycle · Stage 06 Purge  ·  `integrations.markup.html` line ~306
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer. Derived from: `.integrations-container` width min(1336px) − 48px = 1288 content; `.integrations-grid--3` repeat(3,1fr), no gap → track ≈ 429px; inside `.integrations-stage`/`.integrations-cell` padding 28px + 1px border → vph outer ≈ 372px; inner = 372 × 0.86.)

**Type:** Video
**Why:** The copy is a multi-part cascade — raw payloads, clean signals, graph nodes and edges deleted across both databases, while shared entities survive. Several layers collapse in sequence; render as a short clip.

**What to show:** The full-forget purge running on one tool (**Zendesk**), dark UI. Show its data layered: raw payloads, clean Signals, and graph nodes/edges. Alongside, shared **Entities** (a customer, a `v2.2.1` version) that other tools also touch. Accent the surviving shared entities in blue `#5b9bd5`; deletions in muted grey/red.

**How it looks / moves:**
  ~4s clip.
  1. Purge confirmed for Zendesk.
  2. Its layers delete in sequence — raw payloads dissolve, then clean Signals, then its graph nodes and edges wink out, across both databases.
  3. The shared Entities other tools still touch **remain resolved** and stay lit; cross-integration edges to those entities hold.
  End on Zendesk gone, shared structure intact. Loops back. Deliberate, not frantic.
