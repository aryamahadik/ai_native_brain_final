# tickets · Verify — GitHub dev panel — `tickets-10`

**Location:** `/tickets` → Section 6 · Verify › The GitHub dev panel (dark, `.tickets-nearblack`)  ·  `src/pages/tickets/tickets.markup.html` line ~208
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~538×538 px @1x   ·   1076×1076 px @2x
  (outer box ~626×626 px; white box = 86% of outer.)
  Derived from: content 1288px. Card sits in `.tickets-advance-grid {grid-template-columns:1fr 1fr;gap:36px}` → outer = (1288 − 36)/2 = 626px. Square 1:1 → height = 626px.

**Type:** Video
**Why:** The section is "It self-advances" — git signals walk the Task up its ladder. That is a multi-step sequence (branch to PR to merge to Verifying) over time.

**What to show:** Dark product UI. The GitHub dev panel for `IN-42-T3` (like the built `.tickets-devpanel`), the Jira dev panel wired to real GitHub.
  - Rows: `Branch fix/IN-42-T3-invite-guard`, `Commits 30`, `Pull request #218`, `Build passing`, and a state row `IN-42-T3 → Verifying`.
**How it looks / moves:**
  1. Branch row appears: `fix/IN-42-T3-invite-guard` created on GitHub.
  2. Commit counter ticks up to `30` as commits land on the branch.
  3. PR `#218` row flips its state chip to `MERGED` (green).
  4. Build row resolves to `passing` (green check).
  5. The advance row slides in: the Task steps to `Verifying`, the gate opening, in blue `#5b9bd5`.
  6. Hold, then loop. Merged and build states in green; IDs and the advance in blue accent. No dashes in copy.
