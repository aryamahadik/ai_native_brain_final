# /live-chat · Private and secure — `live-chat-04`

**Location:** `/live-chat` → 03 · Private and secure  ·  `src/pages/live-chat/live-chat.markup.html` line ~126
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~519×519 px @1x   ·   1038×1038 px @2x
  (outer box ~604×604 px; white box = 86% of outer. Derived from: `.live-chat-container` content 1288; `.live-chat-secure-grid {grid-template-columns:1.02fr .98fr; gap:56px}` — the `.vph` sits in the .98fr column, so outer width = (1288−56) × 0.98/(1.02+0.98) = 1232×0.49 = 604; square 1:1 → 604.)

**Type:** UI screen
**Why:** The copy describes a static artifact — a DM header wearing an encrypted lock badge and a note. One tidy state; a single mockup makes the "AI-blind by design" point.

**What to show:** A light Wire direct-message card (mirrors `.live-chat-dm-card`). Header: avatar + name (e.g. Marco Feld), a `1:1` sub-label, and a green `End to end encrypted` lock badge pinned right. Body: one or two ciphertext rows in mono (`a91f… 7d2c… bb04…`, word-break), then a footer note reading "Not readable by the AI." with a small shield/eye-off glyph.
**How it looks / moves:**
  Static frame. Product-real chrome, light palette to match the white section. Green (`#15803d`) reserved for the encrypted lock badge only; note text stays muted grey; no blue accent needed here. Ciphertext looks like genuine stored bytes, never lorem.
