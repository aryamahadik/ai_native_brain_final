# virtual-meet · Summary page writes itself — `virtual-meet-06`

**Location:** `/virtual-meet` → It becomes evidence → And a summary page writes itself  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~128
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~530×530 px @1x   ·   1060×1060 px @2x
  (outer box ~616×616 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container` content 1288px; `.virtual-meet-summary-grid {grid-template-columns:1fr 1fr;gap:clamp(32px,5vw,56px)}` → gap 56px, column = (1288−56)/2 = 616; square 1:1.)

**Type:** UI screen
**Why:** The copy describes a thing that exists, a rich Codex document, best shown as one high-fidelity static artifact (mirrors the `.virtual-meet-page` component).

**What to show:** A Codex document, light UI, titled "Onboarding sync 2026-07-05" with a breadcrumb to `IN-42`. Sections in order: **Decisions** (a short list, e.g. "Roll back invite webhook to v2.2.1"), **Action Items** (a checklist with owner avatars, one ticked), **Topics** (a row of grey pills: Onboarding, Invite, Webhook, Rollback), and an embedded **live initiative dashboard** block showing Signal counts by category as horizontal bars, one bar filled in blue `#5b9bd5`.

**How it looks / moves:**
  Static screen at rest. Full-bleed screenshot fidelity, dense and real: mono meta labels, a "Live" tag on the dashboard block, restricted-visibility lock glyph near the title. Bars sit at their resting fill levels. No motion.
