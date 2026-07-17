# security · Passwords (Argon2id) — `security-07`

**Location:** `/security` → Section 06 · Encryption & auth › Passwords (warm light, `.sec-warm`)  ·  `src/pages/security/security.markup.html` line ~159
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~228×228 px @1x   ·   456×456 px @2x
  (outer box ~265×265 px; white box = 86% of outer.)
  Derived from: `.security-root { --container:1336px }` + `.sec-container {…padding:0 24px}` → content 1288px. Card sits in a `.sec-cell` (padding 28px) of `.sec-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap; 1px borders). Column ≈ 322px → cell content = 322 − 56 padding − 1 border ≈ 265px. Square 1:1 → height = 265px.

**Type:** UI screen
**Why:** A small square icon/badge for one crypto concept. Static per the page note; no motion.

**What to show:** One clean icon badge on the warm light card.
  - A key/padlock glyph wordmarked `Argon2id`, with a small tag `memory hard`.
  - Beneath it, a timing-equalized login glyph: two equal-length bars (found vs not-found paths) drawn identical, tagged `constant time`.
**How it looks / moves:**
  Static, centered, monoline icon. Blue `#5b9bd5` as the single accent (the key glyph or the equal bars); label text muted grey. Small and legible at 228px. No dashes in visible copy.
