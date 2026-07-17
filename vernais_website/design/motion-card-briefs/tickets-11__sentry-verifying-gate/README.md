# tickets · Verify — Sentry gate — `tickets-11`

**Location:** `/tickets` → Section 6 · Verify › The Sentry verifying gate (dark, `.tickets-nearblack`)  ·  `src/pages/tickets/tickets.markup.html` line ~226
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~538×538 px @1x   ·   1076×1076 px @2x
  (outer box ~626×626 px; white box = 86% of outer.)
  Derived from: content 1288px. Card sits in `.tickets-advance-grid {grid-template-columns:1fr 1fr;gap:36px}` → outer = (1288 − 36)/2 = 626px. Square 1:1 → height = 626px.

**Type:** UI screen
**Why:** The vph copy describes one rich state of the gate section of a Task drawer, an artifact that exists (soak bar plus a match). The DOM is already static (`.tickets-gate`). No sequence needed.

**What to show:** Dark UI. The Sentry verifying gate for `IN-42-T3` (like the built `.tickets-gate`).
  - Header: `Verifying gate · Sentry` with a status pill.
  - Soak window pinned to deploy `v2.2.1`, a progress bar with `46h left`.
  - A strong-confidence match card: `InviteValidationError`, `strong match`, meta line `7,267 events · 150 users`, tags for task ref, commit SHA, release `v2.2.1`, service, deploy window.
  - A `File regression sub-bug` action button.
**How it looks / moves:**
  Static. Soak bar and the `strong match` chip in blue `#5b9bd5`; the error name and counts in the product's own emphasis. Dense, real, dark. Meta text muted grey. No dashes in visible copy.
