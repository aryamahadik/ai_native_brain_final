# /external-scraping · The Company Brain — `external-scraping-07`

**Location:** `/external-scraping` → The Company Brain / "It joins your brain" (light)  ·  `external-scraping.markup.html` line ~168
**Card shape:** split art box, square  (1:1)
**Label note:** this card's `vph-box` has no label in the markup; brief inferred from the section copy (external facts becoming searchable evidence next to your connected data, external clearly marked).

**Inner white box (the only drawable area):**
  ~617×617 px @1x   ·   1234×1234 px @2x
  (outer box ~718×718 px; white box = 86% of outer. Derived from:
  `.external-scraping-container` content = 1288px; `.vph-split {grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr); gap:40px}`. The bullets are the first child (0.85fr) and this `.vph` is the second child, so the art box lands in the 1.15fr column: (1288−40)×(1.15/2.0) = 718px; `.vph-split .vph` is 1:1 → height = width.)

**Type:** UI screen
**Why:** The copy describes a thing that exists — one answer with mixed citations, external clearly marked. A single static artifact makes the point; no motion needed.

**What to show:** The real `.external-scraping-answer` card (light) answering a question over the just-scraped corpus. Claim (display serif): "Onboarding crashes are the top complaint, and they track with your activation drop." Below it, two citation rows using the built ext/int tags: an EXT row "42 scraped reviews on trustpilot.com and reddit mention onboarding" and an INT row "Zendesk tickets tagged setup up 3.1x since Apr · Stripe refunds +18%." A footer meta line: "12 external sources · 2 connected tools." The point of the frame is the two tags sitting side by side: external is blue-tagged (EXT), internal is grey-tagged (INT), never blurred.

**How it looks / moves:**
  Static, one state. Full answer card composed and settled. EXT tag in accent blue (#5b9bd5 / #3f7fb8 text), INT tag muted grey. Stripe, Zendesk favicons on the internal row for realism. Everything crisp and legible at the safe-padding edges.
