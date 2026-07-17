# virtual-meet · The right cast — `virtual-meet-07`

**Location:** `/virtual-meet` → The right people in the room  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~158
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~526×526 px @1x   ·   1052×1052 px @2x
  (outer box ~612×612 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container` content 1288px; `.virtual-meet-split {grid-template-columns:1fr 1fr;gap:clamp(32px,5vw,64px)}` → gap 64px, column = (1288−64)/2 = 612; square 1:1.)

**Type:** UI working
**Why:** The value is one tidy interaction, the one-click Add, which the CSS already supports (`.virtual-meet-person--added`, `.virtual-meet-added-tag`); it loops cleanly in a few seconds.

**What to show:** A meeting setup panel, light UI on the warm `#f7f6f5` section. A linked Initiative chip `IN-42 Onboarding invite failure` at the top. Below it a "People on this initiative" row listing the reporter and the owner, each a person row with name, an uppercase mono role tag (REPORTER / OWNER), and an outlined "Add" button.

**How it looks / moves:**
  1. Panel rests with the IN-42 chip and both people rows, Add buttons idle.
  2. Cursor moves to the owner's "Add" button; it hovers to the blue-tinted state.
  3. Click: the row turns green and swaps to an "Added" tag. ~3s, then reset and loop. Only one Add fires per loop (matches the "manual one-tap" note).
