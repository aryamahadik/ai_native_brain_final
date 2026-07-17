# contact · Choose the right door (Support) — `contact-04`

**Location:** `/contact` → Choose the right door · Support route card  ·  `contact.markup.html` line ~47
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~505×505 px @1x   ·   1010×1010 px @2x
  (outer box ~587×587 px; white box = 86% of outer. Derived from: `.contact-container` max-width 1336 − 48 = 1288 content; `.contact-grid--2` grid-template-columns 1fr 1fr, no gap → 644 track; `.contact-cell` padding 28 + 1px border → ~587 outer; square 1:1.)

**Type:** UI screen
**Why:** Copy is about reaching support over a snag; a single support ticket is a static artifact, so one screen carries it.

**What to show:** Vernais support ticket, light theme. Ticket `IN-42`, title "Workspace sync stalled on connector refresh", status pill "In progress", priority "High", assignee "Support · Dana R.", workspace "acme-prod", SLA line "First response in 2h".
**How it looks / moves:**
  Static frame. Ticket header shows `IN-42` + title; a status row carries an amber "In progress" pill, a "High" priority tag, and the SLA timer. Meta grid below lists assignee, workspace, and opened time. One collapsed activity line ("2 events"). Blue `#5b9bd5` reserved for the active tab / links. Dense real UI, no dashes.
