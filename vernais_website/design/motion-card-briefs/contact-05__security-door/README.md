# contact · Choose the right door (Security) — `contact-05`

**Location:** `/contact` → Choose the right door · Security route card  ·  `contact.markup.html` line ~55
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~505×505 px @1x   ·   1010×1010 px @2x
  (outer box ~587×587 px; white box = 86% of outer. Derived from: `.contact-container` max-width 1336 − 48 = 1288 content; `.contact-grid--2` grid-template-columns 1fr 1fr, no gap → 644 track; `.contact-cell` padding 28 + 1px border → ~587 outer; square 1:1.)

**Type:** UI screen
**Why:** Copy is about vuln reports, the isolation model, and security docs; a Trust Center panel is one static artifact that shows all three.

**What to show:** Vernais Trust Center panel, light theme. A reported vulnerability row `VDR-2025-014`, severity "Medium", status "Triaged"; an isolation line "Per tenant sandbox · Entity #e4471"; and a "SOC 2 Type II" attestation badge with issue date.
**How it looks / moves:**
  Static frame. Top: a security advisory row with `VDR-2025-014`, a "Medium" severity chip and "Triaged" status. Middle: the isolation model line with Entity `#e4471`. Bottom: a "SOC 2 Type II" badge next to a "Request documentation" link in blue `#5b9bd5`. Calm, credible product chrome, no dashes.
