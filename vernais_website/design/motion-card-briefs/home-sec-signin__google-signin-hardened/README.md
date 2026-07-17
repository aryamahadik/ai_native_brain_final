# home · Security / Google Sign-In hardened — `home-sec-signin`

**Location:** `/home` → Section 10 · Enterprise-grade (warm) → icon card 3 of 4  ·  `src/pages/home/home.markup.html` line ~353
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~228×228 px @1x   ·   456×456 px @2x
  (outer box ~265×265 px; white box = 86% of outer.)
  Derived from: `.home-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap) inside `.home-container` content 1288px → column = 1288/4 = 322px. `.home-cell {padding:28px;border-right:1px}` (border-box): cell content = 322 − 56 − 1 = 265px. Square → height = width.

**Type:** UI working
**Why:** Icon-scale square for one idea — a sign-in verifying and sealing. Small looping micro-motion, matches the neighbouring built `.mg` cards. (Ignore the existing placeholder SVG — this brief is the intended visual.)

**What to show:** Light. A compact Google Sign-In panel behind a security shield: a "Continue with Google" row, an OAuth2 exchange, and tags **PKCE** and **OIDC**. A shield outline strokes in and a check seals inside it.
**How it looks / moves:**
  1. The "Continue with Google" row sits over a faint shield.
  2. The exchange runs: PKCE and OIDC tags tick in sequence, the shield strokes closed, and a check seals inside (blue `#5b9bd5` spark).
  3. Hold, then loop. Light UI, blue accent only on the seal check.
