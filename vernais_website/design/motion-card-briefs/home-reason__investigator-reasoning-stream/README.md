# home · The Investigator — `home-reason`

**Location:** `/home` → Section 5 · The Investigator (near-black) → left of the duo  ·  `src/pages/home/home.markup.html` line ~103
**Card shape:** square nominal (1:1), but **layout-driven height** — see below

**Inner white box (the only drawable area):**
  ~496×612 px @1x   ·   992×1224 px @2x
  (outer box ~576×712 px; white box = 86% of outer.)
  Derived from: `.home-duo {grid-template-columns:5fr 6fr;gap:20px}` inside `.home-container` content 1288px. Col 1 (5fr) width = (1288 − 20) × 5/11 = 576.4px. `.home-duo {align-items:stretch}` stretches this box to the row height set by the taller neighbour (the `.home-duo-stack`: two `.vph--half` at 6fr width 691.6px, each 2:1 = 345.8px, + 20px gap = 711.6px). So height is layout-driven ≈ 712px, not the nominal 1:1.

**Type:** Video
**Why:** The copy is an 11-stage reasoning engine running "live," stage by stage — a multi-step process streaming over time. Section copy names the stages; CSS (`.home-reason-row.is-live` / `.is-pending`) confirms a streaming list.

**What to show:** Dark. The Investigator reasoning panel: a titled window ("Ask why · onboarding sessions failing") over a vertical list of the 11 reasoning stages (Decompose, Scope topics, Recall evidence, Weigh explanations, Node-jury, PM-vs-Engineer debate, … Write case file), each a row with a stage label and a state.
**How it looks / moves:**
  1. Rows start pending (dimmed). A live blue `#5b9bd5` pulse dot marks the current stage.
  2. Stages resolve top to bottom: the live row brightens, shows a brief working state, then flips to a done check and the pulse drops to the next row.
  3. Progress reaches the final "Write case file" stage; the row lights fully.
  4. Hold on the completed stream, then loop. Blue accent only on the live row and pulse.
