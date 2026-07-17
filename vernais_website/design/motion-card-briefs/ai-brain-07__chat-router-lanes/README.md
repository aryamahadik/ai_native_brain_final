# ai-brain · Six lanes, one chat box — `ai-brain-07`

**Location:** `/ai-brain` → Section 05 · Six lanes, one chat box (near-black)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~238
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container {width:min(1336px,100%);padding:0 24px}` → content 1288px. Card is a direct full-width child of the container (`.vph--wide`), so outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** UI working
**Why:** One tidy, self-contained interaction — a message is sent, the router picks one lane. Reads in 2–4s and loops cleanly.

**What to show:** The real Vernais chat composer, dark theme. A sent user bubble `Why are activations dropping?`, an ask-anything input bar below, and six small lane icons fanned to the right of the send button (Deep Investigation, Data Lookup, Web Search, Trawl, Agentic, Codebase Analyst).
**How it looks / moves:**
  1. The question bubble is already sent (top-right).
  2. The six lane icons scan left-to-right, one lighting at a time (blue `#5b9bd5`).
  3. The scan settles on lane 01; a `routed to Deep Investigation` chip fades in beneath the bubble with a blue arrow glyph.
  4. Hold ~1.5s, chip and highlight fade, then loop. Dark UI, blue accent only on the chosen lane and routed chip.
