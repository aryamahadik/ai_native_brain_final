# /live-chat · A message becomes evidence — `live-chat-02`

**Location:** `/live-chat` → 02 · The tag flow (A message becomes evidence)  ·  `src/pages/live-chat/live-chat.markup.html` line ~89
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer. Derived from: `.live-chat-container {width:min(1336px,100%); padding:0 24px}` → content 1336−48 = 1288; `.vph--wide` is a direct child of the container, so outer width = 1288; 16:9 → 1288×9/16 = 725.)

**Type:** Video
**Why:** The copy narrates a transformation over time — a tagged message "flows into" a Validate correlation card, gets classified, and carries the author through. Multiple stages in sequence read best as a short recorded clip.

**What to show:** A dark Wire message in `#onboarding-team` ("the invite-code failures line up exactly with the v2.2.1 deploy; I think that's our fix.") from author Priya Nayar, then its transit into a Validate correlation card stamped `related`, `is_solution`, `IN-14-S3`, correlation score, and the same PR avatar.
**How it looks / moves:**
  1. Message sits in the scroll. Author types, an initiative picker opens on the composer and an Initiatives tag chip snaps onto the message.
  2. The plaintext gets read: a faint scan/highlight sweeps the sentence; a correlation meter counts up toward a high match.
  3. The message lifts and glides right, morphing into a Validate correlation card.
  4. Card resolves: labels `related` and `is_solution` set, id `IN-14-S3` stamps in, and Priya's avatar lands in the card's author slot.
  Dark section palette (`#0a0403`). Blue `#5b9bd5` on the tag chip, correlation meter, and the `is_solution` mark; grey for meta. ~4s, loops cleanly.
