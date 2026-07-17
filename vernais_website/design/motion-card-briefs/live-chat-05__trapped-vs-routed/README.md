# /live-chat · Why it beats a standalone tool — `live-chat-05`

**Location:** `/live-chat` → 04 · One connected surface (Why it beats a standalone chat tool)  ·  `src/pages/live-chat/live-chat.markup.html` line ~142
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer. Derived from: `.live-chat-container {width:min(1336px,100%); padding:0 24px}` → content 1336−48 = 1288; `.vph--wide` is a direct child of the container, so outer width = 1288; 16:9 → 1288×9/16 = 725.)

**Type:** Video
**Why:** The copy is a two-track comparison where one message dead-ends and the same message travels A→B→C→D (Validate → Decide → a task on the board). A staged, timed run over multiple surfaces is a video, not a static frame or a single loop.

**What to show:** A split dark comparison (mirrors `.live-chat-cmp`). Left "standalone" column: a chat message with a lone thumbs-up reaction that just sits in the scroll. Right "with Vernais" column: the same message, tagged, moving through pills `Validate` → `Decide` → a task card on a board (e.g. task `IN-14` assigned, in a To-do column).
**How it looks / moves:**
  1. Both columns start identical: message posted, a thumbs-up lands on each.
  2. Left column dims and greys — the message scrolls up and fades, dead-ending.
  3. Right column lights: a tag chip attaches, then a token travels rightward through a `Validate` pill, into a `Decide` pill, and finally drops as a task card onto the board with an assignee avatar.
  4. Hold on the contrast: left empty scroll vs right a live task. Loop.
  Dark section (`#0a0a0a`). Blue `#5b9bd5` / `#a7d0ef` on the "with Vernais" track (tag chip, pills, task card border); the standalone track stays flat grey. ~4 to 5s.
