# virtual-meet · Live transcription — `virtual-meet-04`

**Location:** `/virtual-meet` → It transcribes itself  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~77
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~526×526 px @1x   ·   1052×1052 px @2x
  (outer box ~612×612 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container` content 1288px; `.virtual-meet-split {grid-template-columns:1fr 1fr;gap:clamp(32px,5vw,64px)}` → gap 64px, column = (1288−64)/2 = 612; square 1:1.)

**Type:** UI working
**Why:** "Captured as it's spoken" is a small self-contained streaming loop, buildable as real DOM (mirrors the `.virtual-meet-transcript` component).

**What to show:** A "Meeting in progress" transcript panel, dark UI (section is `virtual-meet-nearblack`). Header with a pulsing blue recording dot and label "Recording." Three speaker rows, each with a colored avatar: AM (blue), JD (blue), RL (green). Real lines, e.g. AM "Onboarding is dropping at the invite step," JD "The `IN-42` webhook is timing out." The newest row highlighted as live.

**How it looks / moves:**
  1. Recording dot pulses blue continuously.
  2. Transcript lines stream in word by word with a blinking caret, each under its speaker label and avatar.
  3. When the panel fills, it scrolls up one row and the next speaker's line begins. ~4s loop.
