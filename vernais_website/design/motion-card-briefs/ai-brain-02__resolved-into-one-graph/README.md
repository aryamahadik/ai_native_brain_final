# ai-brain · The Company Brain — `ai-brain-02`

**Location:** `/ai-brain` → Section 01 · The Company Brain (light)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~50
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container {width:min(1336px,100%);padding:0 24px}` → content 1288px. Card is a direct full-width child of the container (`.vph--wide`), so outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** Video
**Why:** Copy describes three mentions that "collapse into one resolved Entity" — an entity-resolution transformation that plays out over time, more than a single looping micro-interaction.

**What to show:** The real Company Brain knowledge graph on a light canvas. Signal nodes colored by integration (Stripe, Zendesk, GitHub, Slack, Jira) linked into shared Entity nodes, grouped under Topic umbrellas like `Onboarding & setup issues`. Three separate Acme mentions from Stripe, Zendesk, and Slack sit apart at first.
**How it looks / moves:**
  1. Graph settles under force-directed physics; nodes drift, edges taut.
  2. Camera eases toward three highlighted mentions: `Acme Corp` (Stripe), `acme.com` (Zendesk), `Acme` (Slack).
  3. They pull together and merge into one blue-accented Entity node labeled `Entity #e4471`; edges rewire to the single node.
  4. A small resolved badge fades in; graph relaxes. Hold, then loop. Light UI, blue `#5b9bd5` only on the resolved entity.
