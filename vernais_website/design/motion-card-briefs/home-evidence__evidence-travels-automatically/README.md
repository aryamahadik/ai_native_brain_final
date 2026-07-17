# home · Automatic routing / Evidence travels — `home-evidence`

**Location:** `/home` → Section 8 · Evidence travels (near-black) → left of the evi-split  ·  `src/pages/home/home.markup.html` line ~222
**Card shape:** square nominal, but CSS forces **layout-driven height** — see below

**Inner white box (the only drawable area):**
  ~724×404 px @1x   ·   1448×808 px @2x
  (outer box ~842×470 px; white box = 86% of outer.)
  Derived from: `.home-evi-split {grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr);gap:40px}` inside `.home-container` content 1288px. This box is child 1 → 1.35fr column = (1288 − 40) × 1.35/2 = 842.4px. `.home-evi-split .vph {aspect-ratio:auto;height:100%}` overrides the square: height matches the neighbouring `.home-evi-cards` column (five stacked cards ≈ 470px). Height is layout-driven, estimated from the five-card list, not fixed.

**Type:** UI working
**Why:** The five evidence cards on the right are a real tablist; selecting one swaps this visual. The value is the state change per source, driven by the built `data-graphic` / `data-art` swap.

**What to show:** Dark. A single visual pane that re-renders to match the selected evidence source. Default (A Page): a convergence graph of the four surfaces (Codex, Wire, Beam, Forge) routing a signal, message, transcript and task into one Initiative **IN-42** hub. Other states, on selection:
  - **A Wire message** → a Wire thread, one message highlighted with its author tagged, a correlation line arcing to a hypothesis card whose evidence count bumps by one.
  - **A recorded meeting** → a Beam transcript with speaker-labeled lines, one segment highlighted and classified, linking to a restricted transcript page in Codex.
  - **A fix proposed** → a chat bubble morphing into a Solution card, still citing its source, dropping into the Decide column.
  - **A completed investigation** → a closed case file (root cause, three hypotheses, a signal cluster, one tracked metric) resolving into an Initiative record in Identify.
**How it looks / moves:**
  On card selection the pane cross-fades to that source's graphic and plays its short routing beat (highlight → correlation line → lands-in bump), then rests. Dark UI, blue `#5b9bd5` accent only on the active correlation line and the landing target.
