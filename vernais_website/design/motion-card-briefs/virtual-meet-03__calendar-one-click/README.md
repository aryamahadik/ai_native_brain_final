# virtual-meet · One-click video — `virtual-meet-03`

**Location:** `/virtual-meet` → One-click video  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~59
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~526×526 px @1x   ·   1052×1052 px @2x
  (outer box ~612×612 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container` content 1288px; `.virtual-meet-split {grid-template-columns:1fr 1fr;gap:clamp(32px,5vw,64px)}` → gap 64px at desktop, column = (1288−64)/2 = 612; square 1:1.)

**Type:** UI working
**Why:** The section verb is "start with one click," so one tidy looping interaction on the Start button carries the point better than a still.

**What to show:** A Calendar week view (light UI, matches the `.virtual-meet-cal` component) with one event expanded: title "Onboarding sync," a guest avatar stack with an RSVP row (Yes / Maybe), a blue "Weekly" recurrence chip, and a full-width blue `#5b9bd5` "Start meeting" button. Real week strip Mon to Fri with the active day highlighted.

**How it looks / moves:**
  1. Rest on the expanded event, all details visible.
  2. Cursor glides to the "Start meeting" button; button hovers to the darker `#3f7fb8` state and depresses.
  3. A brief LiveKit room tile flashes in ("live"), then the loop resets. ~3s, clean loop. Keep labels off the 26px inner-edge padding.
