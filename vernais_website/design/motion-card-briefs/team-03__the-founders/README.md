# team · The founders — `team-03`

**Location:** `/team` → The founders (Arya Mahadik card)  ·  `src/pages/team/team.markup.html` line ~38
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~281×281 px @1x   ·   562×562 px @2x
  (outer box ~327×327 px; white box = 86% of outer. Derived from:
  `.team-founder-grid--duo { max-width:760px }` → grid content 760 − 1px `.team-grid` left border = 759;
  `.team-grid--2 { grid-template-columns:1fr 1fr }` no gap → 379.5/col;
  `.team-cell.team-founder { padding:26px }` + `.team-cell { border-right:1px }` → 379.5 − 1 − 52 = 326.5.
  `.vph` is `width:100%`, square 1:1.)

**Type:** UI screen (photo)
**Why:** This is a real founder portrait, not product UI. One static frame, no motion. (Currently a plain white placeholder box; deliver the real photo and wire it as `--vph-photo`, matching the Jay card.)

**What to show:** A real founder headshot of **Arya Mahadik**, Co-founder of Vernais. Head and shoulders, professional but human, matching the light section background. Shoot/crop to pair visually with the Jay Patil portrait (same framing, lighting, and backdrop treatment) so the two founder cards read as a set.
**How it looks / moves:**
  Static portrait. Square crop, subject centered, framed at roughly `center 25%` vertical position so the face sits in the upper-middle of the box. Even, neutral lighting; plain or softly blurred backdrop. Fills the inner white box edge to edge via the `.vph-box--photo` variant. No text, no overlays, no accent graphics.
