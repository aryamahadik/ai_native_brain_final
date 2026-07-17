# /external-scraping · What It Is, the conversation — `external-scraping-02`

**Location:** `/external-scraping` → What It Is / "A conversation, not a config screen" (light)  ·  `external-scraping.markup.html` line ~83
**Card shape:** portrait  (4:5)

**Inner white box (the only drawable area):**
  ~535×669 px @1x   ·   1070×1338 px @2x
  (outer box ~622×778 px; white box = 86% of outer. Derived from:
  `.external-scraping-container` content = 1288px; `.external-scraping-convo-grid {grid-template-columns:minmax(0,1fr) minmax(0,1.02fr); gap:clamp(32px,5vw,56px)}` → gap 56px at design width, card is the 1.02fr column: (1288−56)×(1.02/2.02) = 622px; 4:5 → height 622×5/4 = 778px.)

**Type:** Video
**Why:** The copy is a scripted four-beat conversation (ask → tappable cards → public/paid confirm → running status). Several distinct widgets appear in sequence — a multi-step flow, not one tidy loop.

**What to show:** A real Vernais chat thread in a light window (mac dots + title "Trawl · Northwind"). Beats, top to bottom: (1) your bubble "Scrape reviews of Northwind." (2) Vernais reverse-prompt with two tappable setting cards — Pages per source (chips 5 · 10 · 20, 10 selected) and Depth (Light · Medium · Thorough, Medium selected). (3) A public-vs-paid confirm card: public sources trustpilot.com, reddit.com, g2.com checked; paid/API-gated sources statista.com, similarweb.com listed and unchecked ("skipped by default"), with a "Start scrape" button. (4) A running status widget (Items 128 · Pages 34 · Sources 7, RUN pill pulsing).

**How it looks / moves:**
  1. Your request bubble types in and lands.
  2. Setting cards fade up; the 10 chip and Medium chip highlight blue (#5b9bd5) as if just tapped.
  3. Confirm card slides in; public rows check green, paid rows stay dimmed; the "Start scrape" button gets a cursor tap.
  4. Status widget appears and counts tick up.
  5. Thread eases back to the top and loops.
