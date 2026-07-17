# contact · Choose the right door (Sales / demo) — `contact-03`

**Location:** `/contact` → Choose the right door · Sales / demo route card (the blue accent cell)  ·  `contact.markup.html` line ~39
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~505×505 px @1x   ·   1010×1010 px @2x
  (outer box ~587×587 px; white box = 86% of outer. Derived from: `.contact-container` max-width 1336 − 48 = 1288 content; `.contact-grid--2` grid-template-columns 1fr 1fr, no gap → 644 track; `.contact-cell` padding 28 + 1px border → ~587 outer; square 1:1.)

**Type:** UI screen
**Why:** Copy describes a booked walkthrough / pilot as a thing that exists; one pipeline deal card conveys it. This is the accent cell, so lean into blue.

**What to show:** Vernais pipeline deal card, light theme. Company "Northwind Trading", deal "Pilot · 12 seats", stage "Walkthrough scheduled", date "Thu Jul 16, 10:00", owner avatar + "Sales · Marco V.", and a small quote line "Power seats + platform fee".
**How it looks / moves:**
  Static frame. Deal card with a blue `#5b9bd5` stage chip "Walkthrough scheduled" and a blue left accent stripe. Header shows company + deal value; a footer row shows the scheduled date and owner. One faint stage rail across the top (Qualify · Walkthrough · Pilot) with Walkthrough marked. Real numbers, no dashes.
