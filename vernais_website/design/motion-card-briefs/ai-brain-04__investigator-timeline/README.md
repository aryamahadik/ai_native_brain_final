# ai-brain · The Investigator — `ai-brain-04`

**Location:** `/ai-brain` → Section 02 · The Investigator (near-black)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~121
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container {width:min(1336px,100%);padding:0 24px}` → content 1288px. Card is a direct full-width child of the container (`.vph--wide`), so outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** Video
**Why:** A live 11-stage engine mid-run; the value is watching stages advance over a ~45–60s run. "Mid-run / live" with many moving parts ⇒ Video, not a clean loop.

**What to show:** The real Investigator run window (dark, macOS-style traffic-light chrome, title `investigation · why are activations dropping`). A vertical stage timeline of the R0→R11 engine with a connecting rail, one row per stage.
**How it looks / moves:**
  1. `R0 Decompose` — done (green tick).
  2. `R2 Scope` — done (green tick).
  3. `R4 Recall` — done, status `144 candidates`.
  4. `R6 Node-Jury` — live: blue `#5b9bd5` pulse dot, "voting" with a live counter ticking as votes land.
  5. `R9 Debate` — queued (muted).
  6. `R11 Synthesize` — queued (muted).
  The live row pulses; the vote counter climbs; then the run advances one stage (Jury → done, Debate → live) before the clip loops back to the Jury-live state. Dark UI, blue accent only on the live stage.
