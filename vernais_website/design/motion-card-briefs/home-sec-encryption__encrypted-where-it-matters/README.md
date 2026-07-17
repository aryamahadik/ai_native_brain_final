# home · Security / Encrypted where it matters — `home-sec-encryption`

**Location:** `/home` → Section 10 · Enterprise-grade (warm) → icon card 2 of 4  ·  `src/pages/home/home.markup.html` line ~333
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  ~228×228 px @1x   ·   456×456 px @2x
  (outer box ~265×265 px; white box = 86% of outer.)
  Derived from: `.home-grid--4 {grid-template-columns:repeat(4,1fr)}` (no gap) inside `.home-container` content 1288px → column = 1288/4 = 322px. `.home-cell {padding:28px;border-right:1px}` (border-box): cell content = 322 − 56 − 1 = 265px. Square → height = width.

**Type:** UI working
**Why:** Icon-scale square for one idea — a field sealing shut. Small looping micro-motion, matches the neighbouring built `.mg` cards. (Ignore the existing placeholder SVG — this brief is the intended visual.)

**What to show:** Light. A compact credentials/chat field row that encrypts on save: a plaintext value (e.g. an API key) resolves into a sealed cipher pill tagged **AES-256-GCM**, with a small padlock and a caption noting **Argon2id** for passwords.
**How it looks / moves:**
  1. A field shows a readable value; a padlock sits open beside it.
  2. On save, the value scrambles into a cipher pill and the padlock snaps shut (blue `#5b9bd5` keyhole pop); the AES-256-GCM tag fades in.
  3. Hold, then loop. Light UI, blue accent only on the lock seal.
