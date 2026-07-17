# security · Isolation is a wall — `security-06`

**Location:** `/security` → Section 05 · Data isolation (light, `.sec-white`)  ·  `src/pages/security/security.markup.html` line ~123
**Card shape:** wide  (16:9)

**Inner white box (the only drawable area):**
  ~1108×623 px @1x   ·   2216×1246 px @2x
  (outer box ~1288×725 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card is a direct full-width child of the container (`.vph--wide`), so outer width = 1288px. Wide 16:9 → height = 1288 × 9/16 = 725px.

**Type:** UI screen
**Why:** The copy describes a fixed structure that exists: two sealed workspaces walled apart, bridged only by Integrations. A single static diagram of real product UI makes the point.

**What to show:** The real `.sec-ws-row` isolation panel, light theme, two workspace tiles.
  - Left tile head `Workspace A · Northwind`; two DB rows each with a lock glyph: `knowledge graph db` and `operational db`; tag `sealed, no cross-links`.
  - Right tile head `Workspace B · Contoso`; the same two locked DB rows.
  - Between them, a solid vertical wall with two `×` marks (no data crosses).
  - Spanning the top, a single blue `#5b9bd5` Integrations bridge chip labeled `Integrations · shared connection` connecting both tiles.
**How it looks / moves:**
  Static frame. The two tiles read identical and sealed; the wall is solid and marked closed; only the Integrations chip bridges them, in blue. Everything else walled off. No dashes in visible copy.
