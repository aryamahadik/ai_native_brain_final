# /external-scraping · The Old Way — `external-scraping-01`

**Location:** `/external-scraping` → The Old Way (thesis, dark)  ·  `external-scraping.markup.html` line ~27
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer. Derived from:
  `.external-scraping-container {width:min(1336px,100%); padding:0 24px}` → content 1288px; `.vph--wide` is a direct child of the container, so outer width = 1288px; 16:9 → height 1288×9/16 = 724.5px.)

**Type:** Video
**Why:** The copy is an explicit before → after transformation (chaos wall folds into one chat turn, then into the graph). Multiple stages moving in sequence, too many parts for a clean DOM loop.

**What to show:** Real Vernais UI on a near-black canvas. Open on the OLD way: a messy browser with ~40 open tabs (Trustpilot, Reddit, G2, "best saas tools glossary," a dictionary page) and a rotated sticky-note brief reading "reviews of Northwind — due Fri." Resolve to the NEW way: one Vernais chat turn ("Scrape reviews of Northwind") with a live scrape status widget (Items 214 · Pages 61 · Sources 9) and a sources panel, which then folds into the Company Brain graph.

**How it looks / moves:**
  1. Chaos state holds ~1s: tabs jitter, sticky note sits askew, a "47 tabs" counter.
  2. Tabs and sticky note collapse/sweep inward and compress into a single chat message bubble.
  3. The chat turn resolves: status widget counts tick up, a sources list stacks in.
  4. The sources panel lifts and folds into a Company Brain node-graph, new external nodes lighting blue (#5b9bd5) as they join existing Stripe/Jira/Zendesk nodes.
  5. Hold on the joined graph ~1s, then loop.
