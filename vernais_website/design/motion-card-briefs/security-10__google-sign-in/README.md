# security · Google Sign-In — `security-10`

**Location:** `/security` → Section 06 · Encryption & auth › Google Sign-In (warm light, `.sec-warm`)  ·  `src/pages/security/security.markup.html` line ~185
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~228×228 px @1x   ·   456×456 px @2x
  (outer box ~265×265 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card sits in a `.sec-cell` (padding 28px) of `.sec-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap; 1px borders). Column ≈ 322px → cell content ≈ 265px. Square 1:1 → height = 265px.

**Type:** UI screen
**Why:** A small square icon/badge for one crypto concept. Static per the page note; no motion.

**What to show:** One clean icon badge on the warm light card.
  - The Google `G` mark set inside a shield, signalling a hardened sign-in.
  - Three small tags beneath: `OAuth 2.0`, `PKCE`, `OIDC`.
**How it looks / moves:**
  Static, centered icon. The Google G keeps its own brand colors; the shield frame and tags use blue `#5b9bd5` as accent with muted grey label text. Legible at 228px. No dashes in visible copy.
