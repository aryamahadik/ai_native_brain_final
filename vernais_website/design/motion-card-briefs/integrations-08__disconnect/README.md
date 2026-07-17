# integrations · The connector lifecycle · Disconnect — `integrations-08`

**Location:** `/integrations` → The connector lifecycle · Stage 05 Disconnect  ·  `integrations.markup.html` line ~294
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer. Derived from: `.integrations-container` width min(1336px) − 48px = 1288 content; `.integrations-grid--3` repeat(3,1fr), no gap → track ≈ 429px; inside `.integrations-stage`/`.integrations-cell` padding 28px + 1px border → vph outer ≈ 372px; inner = 372 × 0.86.)

**Type:** UI working
**Why:** One tidy state change — the connection is removed while synced data stays put. Two-beat interaction that reads in 2–3s and loops cleanly as real DOM.

**What to show:** The connection detail, dark UI. Top: a **Figma** connection chip marked `Connected` with its stream selections listed (`comments · files · projects`). Below: a small graph cluster of already-synced **Signals** and **Entities** nodes. Accent live/kept state in blue `#5b9bd5`.

**How it looks / moves:**
  ~3s loop. Beat 1: `Disconnect` is triggered — the connection chip greys out, its stream selections clear, a small `Cursors reset` note appears. Beat 2: the graph cluster below **does not move** — its Signals and Entities nodes stay lit exactly where they were. Hold on "connection gone, graph intact," then reset. The contrast (chip fades, nodes hold) is the whole point.
