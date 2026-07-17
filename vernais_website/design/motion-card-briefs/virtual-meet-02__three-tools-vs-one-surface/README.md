# virtual-meet · The problem — `virtual-meet-02`

**Location:** `/virtual-meet` → The problem (standalone tool vs connected surface)  ·  `src/pages/virtual-meet/virtual-meet.markup.html` line ~32
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.
   Derived from: `.virtual-meet-container {width:min(1336px,100%);padding:0 24px}` → content 1288px; `.vph--wide` is a full-width direct child inside `.virtual-meet-visual` (no width cap); 16:9 height = 1288×9/16 = 724.5.)

**Type:** Video
**Why:** Wide card, and the copy narrates a multi-step contrast that ends in a live route onto an Initiative, not a static state.

**What to show:** Three standalone-tool lanes on the left, one Vernais lane on the right. Lane 1: Google Meet / Zoom, output "recording.mp4". Lane 2: Otter.ai / Fireflies, output "transcript.txt (siloed)". Lane 3 (Vernais): hosts the call, transcribes it, then routes the finding onto Initiative `IN-42 Onboarding invite failure`. Dark UI (section is `virtual-meet-nebula`), blue `#5b9bd5` accent on the Vernais lane only.

**How it looks / moves:**
  1. Three standalone lanes light up, each dead-ending at its output file (a dim, disconnected dot). They stay static.
  2. The Vernais lane animates in sequence: call tile appears → transcript lines stream in → a `Signal (kind=transcript)` chip forms.
  3. The Signal chip slides right and docks onto the `IN-42` card, which pulses blue to confirm the route.
  4. Hold ~1s on the connected end state, then loop. Foot line already reads "One connected surface beats four disconnected ones."
