# integrations · The connector lifecycle · Test — `integrations-03`

**Location:** `/integrations` → The connector lifecycle · Stage 02 Test  ·  `integrations.markup.html` line ~255
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~320×320 px @1x   ·   640×640 px @2x
  (outer box ~372×372 px; white box = 86% of outer. Derived from: `.integrations-container` width min(1336px) − 48px = 1288 content; `.integrations-grid--3` repeat(3,1fr), no gap → track ≈ 429px; inside `.integrations-stage`/`.integrations-cell` padding 28px + 1px border → vph outer ≈ 372px; inner = 372 × 0.86.)

**Type:** UI screen
**Why:** The copy shows the three possible test outcomes as a fixed set of states, not a process. A static panel listing all three reads instantly; matches the existing `.integrations-teststates` component.

**What to show:** The connection test results panel, dark UI. Three stacked outcome rows, each a status dot + label + short detail, one real authenticated call per row:
  · Green dot — **Reachable and accepted** · `GitHub · 1 call · 200 OK` · blue `Live` pill.
  · Red/off dot — **Credentials rejected** · `Zendesk · 401 Unauthorized`.
  · Amber dot — **Server or network error** · `Datadog · 503, surfaced honestly`.
  Accent the Live pill in blue `#5b9bd5`; dots green / muted / amber per the `--ok / --off / --warn` styles.

**How it looks / moves:**
  Static frame. All three rows visible at once as a results list, the top (Live) row subtly emphasized. Dense, real, one settled state.
