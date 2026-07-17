# /external-scraping · Quality First — `external-scraping-04`

**Location:** `/external-scraping` → Quality First / "Real sources, not word-match junk" (warm)  ·  `external-scraping.markup.html` line ~119
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer. Derived from:
  `.external-scraping-container` content = 1288px; `.vph--wide` is a direct child of the container, so outer width = 1288px; 16:9 → height 1288×9/16 = 724.5px.)

**Type:** UI working
**Why:** The value is one tidy, self-contained interaction: a noise domain being dropped from an otherwise static list. Reads in 2–4s and loops cleanly; the rest of the artifact holds still.

**What to show:** The real `.external-scraping-urls` table (light, matching the built component), titled "Gathered sources · Northwind reviews · 24 kept." Rows grouped by source type with a small type tag on each: COMMUNITY (reddit.com/r/SaaS, community.northwind.com), REVIEW (trustpilot.com, g2.com), OFFICIAL (northwind.com), PRESS (saastr.com/blog, techcrunch.com). Each row shows a numbered mono chip, the domain, and a quality-signal bar (varying fills). One flagged noise row — dictionary.com/browse/best — sits with a dim off-state chip and a "dropped · noise domain" tag.

**How it looks / moves:**
  1. List sits fully populated, quality-signal bars filled at their levels.
  2. The dictionary.com noise row strikes through, its label greys, and it slides/collapses out of the list.
  3. The header count updates (e.g. 25 → 24 kept) and rows re-settle to close the gap.
  4. Hold ~1.5s, then reset and loop.
  Accent blue (#5b9bd5) only on the strongest signal bars; tags and meta stay muted grey.
