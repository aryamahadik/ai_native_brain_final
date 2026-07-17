# contact · Choose the right door (General) — `contact-02`

**Location:** `/contact` → Choose the right door · General route card  ·  `contact.markup.html` line ~31
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~505×505 px @1x   ·   1010×1010 px @2x
  (outer box ~587×587 px; white box = 86% of outer. Derived from: `.contact-container` max-width 1336 − 48 = 1288 content; `.contact-grid--2` grid-template-columns 1fr 1fr, no gap → 644 track; `.contact-cell` padding 28 + 1px border → ~587 outer; square 1:1.)

**Type:** UI screen
**Why:** Copy points to one catch-all inbox message; a single static thread card makes the point, no motion needed.

**What to show:** Vernais unified Inbox, light theme. One open thread routed from `hello@atmosphor.com`, tagged General. From "Priya Nadkarni · Meridian Labs", subject "Question about entity views", one line of body preview, timestamp "10:42", a muted reply field pinned at the bottom.
**How it looks / moves:**
  Static frame. Left rail lists 3 inbox items (General thread active, blue `#5b9bd5` selection bar). Main pane shows the open thread: sender, subject, 2 body lines, a "General" grey tag, and an empty "Reply" field. Dense real product chrome, no dashes in any copy.
