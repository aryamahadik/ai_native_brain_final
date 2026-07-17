# /live-chat · Your workspace is the server — `live-chat-01`

**Location:** `/live-chat` → 01 · The familiar surface (Your workspace is the server)  ·  `src/pages/live-chat/live-chat.markup.html` line ~28
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer. Derived from: `.live-chat-container {width:min(1336px,100%); padding:0 24px}` → content 1336−48 = 1288; `.vph--wide` is a direct child of the container, so outer width = 1288; 16:9 → 1288×9/16 = 725.)

**Type:** UI screen
**Why:** The copy establishes a thing that exists ("the Wire interface") in one calm state. A single high-fidelity screenshot lands the "this looks like Slack" point; no motion needed.

**What to show:** The full Wire three-pane app on a light background (mirrors the built `.live-chat-app`). Left: category-grouped sidebar with `PRODUCT`, `ENGINEERING`, `INCIDENTS` headers; channels `#product`, `#onboarding-team` (active), `#incidents` (mention badge 3), then a DMs group. Center: the `#onboarding-team` channel, a pinned-message strip, and 3 to 4 threaded messages from real names (e.g. Priya Nayar, Marco Feld) with an emoji reaction row and a "2 replies" thread link. Right: a member presence rail with online / away / in-call dots.
**How it looks / moves:**
  Static frame. Dense, real product chrome: window dot-row header with a Vernais brand dot and `#onboarding-team` breadcrumb. Blue accent `#5b9bd5` only on the brand dot, the active-channel tint, and a single tag chip on one message. Everything else muted grey. Typing indicator and presence dots shown but not animated.
