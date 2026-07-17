# ai-brain · Grounded by design — `ai-brain-08`

**Location:** `/ai-brain` → Section 06 · Grounded by design (light)  ·  `src/pages/ai-brain/ai-brain.markup.html` line ~285
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.ai-brain-container {width:min(1336px,100%);padding:0 24px}` → content 1288px. Card is a direct full-width child of the container (`.vph--wide`), so outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** UI screen
**Why:** A static side-by-side contrast of two artifacts (a stored grounded fact vs a derived claim), each in one fixed state. The point is the comparison, not motion.

**What to show:** One screenshot, light theme, two panels side by side.
  - Left — stored-fact node detail: a source span with one phrase highlighted in blue `#5b9bd5`, plus a meta list: `Signal ID`, `confidence 0.94`, and a green `NLI check · passed`. A blue inset rail on the panel edge.
  - Right — a greyed-out, dashed-border card labeled `derived at query time · not stored`, showing a struck-through claim `X caused Y` (line-through, muted), noting causality is computed fresh, never stored.
**How it looks / moves:**
  Static frame. Left panel reads solid and grounded; right panel reads deliberately faded/dashed. Blue accent only on the highlighted span and rail; the passed check in green. No dashes in visible copy.
