# team · The founders — `team-02`

**Location:** `/team` → The founders (Jay Patil card)  ·  `src/pages/team/team.markup.html` line ~26
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~281×281 px @1x   ·   562×562 px @2x
  (outer box ~327×327 px; white box = 86% of outer. Derived from:
  `.team-founder-grid--duo { max-width:760px }` → grid content 760 − 1px `.team-grid` left border = 759;
  `.team-grid--2 { grid-template-columns:1fr 1fr }` no gap → 379.5/col;
  `.team-cell.team-founder { padding:26px }` + `.team-cell { border-right:1px }` → 379.5 − 1 − 52 = 326.5.
  `.vph` is `width:100%`, square 1:1.)

**Type:** UI screen (photo)
**Why:** This is a real founder portrait, not product UI. One static frame, no motion. (Photo already wired: `--vph-photo:url('/assets/team/jay-patil.jpg')`.)

**What to show:** A real founder headshot of **Jay Patil**, Co-founder of Vernais. Head and shoulders, professional but human, matching the light section background.
**How it looks / moves:**
  Static portrait. Square crop, subject centered, framed at roughly `center 25%` vertical position so the face sits in the upper-middle of the box (matches `.vph-box--photo` background-position). Even, neutral lighting; plain or softly blurred backdrop. Fills the inner white box edge to edge (photo variant has no padding). No text, no overlays, no accent graphics.
