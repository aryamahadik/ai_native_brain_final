# home · The problem — `home-problem`

**Location:** `/home` → Section 2 · The problem (dark nebula)  ·  `src/pages/home/home.markup.html` line ~27
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.home-container {width:min(1336px,100%);padding:0 24px}` → content 1336 − 48 = 1288px. `.vph--wide` is a direct child of the container, so outer width = full content 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** Video
**Why:** The copy narrates a transformation over time (eight dashboards "resolve into" one graph, a path "lights up" A→B→C). Too many moving parts to hand-build as a clean loop.

**What to show:** Dark. Open on eight disconnected product dashboards tiled in a grid (Stripe revenue, GitHub commits, Jira board, Zendesk queue, Amplitude funnel, Sentry errors, PostHog, Slack), each greyed and siloed. They collapse into one connected knowledge graph.
**How it looks / moves:**
  1. Eight grey dashboard tiles sit apart, none agreeing.
  2. Tiles shrink to nodes and pull toward center; edges draw between them into one force-directed graph.
  3. A single causal path ignites in blue `#5b9bd5`: commit `v2.2.1` → `InviteValidationError` → failed Stripe charge.
  4. The path holds lit while the rest dims; hold 1s, then loop. Blue accent only on the live path.
