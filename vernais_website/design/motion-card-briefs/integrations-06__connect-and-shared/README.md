# integrations · Connect (lifecycle) + Shared, not siloed — `integrations-06`

**Location:** `/integrations` → The connector lifecycle · Stage 01 Connect  ·  `integrations.markup.html` line ~247
             (+ also used at: `/integrations` → Shared, not siloed — `integrations.markup.html` line ~391)
**Card shape:** square  (1:1)

**Inner white box (the only drawable area):**
  Two locations, two sizes — build one asset per context, both square.

  · **Connect (lifecycle, dark):** ~320×320 px @1x  ·  640×640 px @2x
    (outer box ~372×372 px. Derived from: `.integrations-container` width min(1336px) − 48px padding = 1288 content; `.integrations-grid--3` repeat(3,1fr), no gap → track ≈ 429px; inside `.integrations-stage`/`.integrations-cell` padding 28px + 1px border → vph outer ≈ 372px; inner = 372 × 0.86.)

  · **Shared, not siloed (warm/light):** ~508×508 px @1x  ·  1016×1016 px @2x
    (outer box ~590×590 px. Derived from: same 1288 content; `.integrations-shared-grid` grid-template-columns 1fr .92fr, gap 56px → 2nd col = (1288 − 56) × .92/1.92 ≈ 590px; vph is a direct child, no cell padding; inner = 590 × 0.86.)

**Type:** UI screen (both locations)
**Why:** Each context is a single product artifact in one state — a form, and a sharing panel. No process unfolds; a static high-fidelity screen makes the point.

**What to show:**
  · **Connect:** the connector credential form, dark UI, built from the tool's own schema. Show a GitHub form: a single **Personal access token** field (value masked as `ghp_••••••••••••4f2a`), plus a **Connect** button. Beside/behind it hint the Zendesk variant: **API key** + **Subdomain** (`acme.zendesk.com`) fields. A grey note: "Secrets are never echoed back." Accent the primary button in blue `#5b9bd5`.
  · **Shared:** the account-level sharing panel, warm/light UI. One **Stripe** connection chip at top marked `Connected` (blue dot). Below it three workspace tiles — `Growth`, `Platform`, `Trust & Safety` — each showing its own sealed data store (`db · isolated`, a small lock). A solid vertical wall separates the tiles.

**How it looks / moves:**
  Static frame, both.
  · Connect: fields filled, token masked, Connect button in its default (pre-click) state. Dense, real, one screen.
  · Shared: the one Stripe chip visually fans to all three tiles (thin connector lines), while the wall between the three data stores reads as opaque/sealed. One settled state, no animation.
