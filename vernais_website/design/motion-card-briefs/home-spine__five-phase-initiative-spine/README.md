# home · Initiatives / Five-phase spine — `home-spine`

**Location:** `/home` → Section 6 · The five-phase spine (light)  ·  `src/pages/home/home.markup.html` line ~163
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.vph--wide` sits in `.home-scroll-x`, itself a direct child of `.home-container` content 1288px (1336 − 48). At design width the scroller isn't overflowing → outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 724.5px.

**Type:** UI screen
**Why:** A dense composed product screen in one fixed state (Decide active, 52%, a case-file card, a checklist). It's an artifact to read, not a process to watch. A scaffold exists (`.home-rail`, `.home-phase`).

**What to show:** Light. A horizontal five-phase rail — Identify · Validate · Decide · Act · Measure — with **Decide** active (blue `#5b9bd5` node, progress 52%). Beside it a case-file card for initiative **IN-42 · Onboarding invite failure**, owned by R. Leal, listing child IDs resolving to status pills (hypothesis, solution, metric). A "Decide" criteria checklist with a few items ticked.
**How it looks / moves:**
  Static frame. Real product chrome, human-readable IDs (IN-42 and child IDs), status pills in muted greys with the single active phase in blue. Dense but legible; keep IDs and pill text off the safe padding.
