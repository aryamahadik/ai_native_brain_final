# /external-scraping · Live Status — `external-scraping-05`

**Location:** `/external-scraping` → Live Status / "Live and controllable" (near-black)  ·  `external-scraping.markup.html` line ~134
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~625×625 px @1x   ·   1250×1250 px @2x
  (outer box ~727×727 px; white box = 86% of outer. Derived from:
  `.external-scraping-container` content = 1288px; `.external-scraping-live-cols {grid-template-columns:1.15fr .85fr; gap:24px}` → card is the 1.15fr column: (1288−24)×(1.15/2.0) = 727px; square 1:1 → height = width.)

**Type:** UI working
**Why:** A single live status widget updating in place — counts ticking, activity streaming. One self-contained looping state change, not a multi-stage transformation.

**What to show:** The real `.external-scraping-widget` dark component (matches the dark section). Chrome: mac dots + title "Trawl · scrape running" + a pulsing RUN pill. Three big count cells: Items 214 · Pages 61 · Sources 9. Below, a "Recent activity" feed of mono rows, each a page just read with a green check: `reddit.com/r/SaaS/…`, `trustpilot.com/review/northwind.com`, `g2.com/products/northwind`, `northwind.com/faq`. A "Stop" pill sits bottom-right.

**How it looks / moves:**
  1. RUN dot pulses steadily.
  2. Count numbers tick up a few digits (Items 214→231, Pages 61→64, Sources holds at 9) with a quick roll.
  3. A new activity row streams in at the top, its green check landing; the oldest row eases out the bottom.
  4. Loop the count-up + one new row every ~2.5s.
  Numbers in the display serif; counts white; labels and mono rows muted white; checks green (#4ade80). No accent needed beyond the RUN pill.
