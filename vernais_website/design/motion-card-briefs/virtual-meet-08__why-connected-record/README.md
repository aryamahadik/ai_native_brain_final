# virtual-meet · Why it beats a standalone tool — `virtual-meet-08`

**Location:** `/virtual-meet` → Why it beats a standalone meeting tool  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~173
**Card shape:** square (label empty; art box of `.virtual-meet-why-split`)

**Inner white box (the only drawable area):**
  ~483×377 px @1x   ·   966×754 px @2x  (height is layout-driven, estimate)
  (outer box ~562×438 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container` content 1288px; `.virtual-meet-why-split {grid-template-columns:minmax(0,0.9fr) minmax(0,1.1fr);gap:40px}` → box fraction 0.9/2 = 0.45, outer width = (1288−40)×0.45 = 561.6. Height is NOT 1:1: `.virtual-meet-why-bigbox {aspect-ratio:auto;height:100%}` stretches the box to match the right-hand 2×2 `.virtual-meet-why-card` grid; each card `min-height:210px`, so ~2×218 + borders ≈ 438px. Landscape, layout-driven, verify against the built grid.)

**Type:** UI screen
**Why:** The empty label means it anchors the four reason cards; the strongest still is the end state they all describe, one Initiative with every artifact connected to it. A static hub reads instantly.

**What to show:** An Initiative detail card, dark UI (section is `virtual-meet-nearblack`), header `IN-42 Onboarding invite failure`. A "Linked evidence" panel below it listing three connected items, each with an icon and a back-reference to `IN-42`: the meeting recording ("Onboarding sync"), the Codex summary page, and the transcript Signal (`kind=transcript`). Each row shows a small "points to IN-42" link chip. Blue `#5b9bd5` accent on the connecting links.

**How it looks / moves:**
  Static screen at rest. Landscape frame. Dense real product UI: mono IDs, a phase pill on the Initiative, three linked-evidence rows all resolving back to the same IN-42. The connection is the whole point, so make the three back-references visually converge on the header. No motion.
