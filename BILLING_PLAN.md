# Atmos — Billing & Feature-Gating Plan (build spec)

**Status:** PLAN ONLY — nothing here is built yet. This is the source-of-truth spec we implement against.
**Decisions locked (2026-06-18):** billing entity = **account (owner user)**; payment processor = **Stripe** (Phase 3);
plan definitions live in **code**; build **Phase 1 first** (free, no Stripe). Built on top of the existing
auth/workspace system (`auth/`, see CLAUDE.md §0x) and the per-workspace ArcadeDB isolation.

---

## 0. Goal

Turn Atmos from "everything unlimited" into a tiered SaaS with (a) **hard, server-enforced feature limits** per plan
and (b) a **full end-to-end billing system** (Stripe) like Linear/Notion/Slack. The four tiers (Starter / Growth /
Build / Enterprise) and their limits come from the pricing table the owner provided (§3).

The headline ask: **workspace-creation is capped by plan** — Starter 1, Growth 2, Build 3, Enterprise custom — plus
seats, signals/day, scraping, and Enterprise-only features (SSO, custom integrations).

---

## 1. Current state (grounded in the code — what exists today)

- **No billing of any kind.** No plan/tier/subscription/Stripe fields, no metering, no quotas, no enforcement.
  Everything is unlimited. (Verified: zero `stripe`/`subscription`/`entitlement` code.)
- **One latent hook:** `server.py:2095` already does `SELECT … plan FROM workspaces` and `w.get("plan") or "Self-hosted"`
  (server.py:2125) — the column doesn't exist, so it silently defaults. It'll start reflecting the real plan once we add
  the field. Harmless today.
- **Plan & usage pane** (`frontend/components/settings/SettingsPage.js`, `BillingPane` ~line 822) is a read-only
  placeholder: "Atmos · Self-hosted", $0/mo, + live counts (workspaces / members / connected integrations). This is the
  shell we build into. Routed via the `billing` nav item → `SettingsPage` (`app/page.js` ~line 251).
- **`manage_billing` permission already exists** in `auth/roles.py` (owner-only, in DEFAULT_MATRIX) but is **never
  enforced** — ready to gate billing actions.
- **No account/org layer:** a user directly **owns** workspaces via `workspaces.owner_id`; others **join** as members
  (`workspace_members`, `tag ∈ {created, joined}`). This is THE fact that drives the design (§2).
- **Session payload** `_session_payload()` (`auth/routes.py:142`) returns `{user, workspaces, active_workspace_id}` and
  is called by ~17 routes — the single place to inject `plan` + `entitlements`.
- **Per-workspace isolation** is via contextvars (`auth/context.py`); data lands in `ws_<slug>` / `ws_<slug>_kg`.
  Integrations/connections are **global** (shared across workspaces).

---

## 2. Architecture decisions

### 2.1 Billing entity = the ACCOUNT (the owner user) — LOCKED
A per-workspace plan can't cap "max workspaces," so the plan lives on the **account = the user who creates and pays**.
- `max_workspaces` counts workspaces the account **owns** (`owner_id == user`, `tag='created'`). Joining someone else's
  workspace does **not** spend your workspace budget.
- `max_seats` is checked against the **workspace owner's** plan when a person **joins** (the owner pays for seats).
- This mirrors Linear/Notion/Slack: one account pays; workspaces + seats are entitlements of that account.

### 2.2 Plan definitions live in CODE (not the DB) — like `auth/roles.py`
A `billing/plans.py` catalog is the single source of truth for every tier's limits. The DB only stores *which plan an
account is on* + Stripe linkage + usage. Changing a limit = a code edit + deploy (auditable, versioned, no migration).

### 2.3 Stripe for payments (Phase 3) — LOCKED
Industry standard, free to integrate (% per transaction). Stripe-hosted **Checkout** + **Customer Portal** → no PCI
burden. Metered billing for seats + signal overage + scraping PAYG. Sales tax handled separately (or via Stripe Tax).

### 2.4 Two SEPARATE layers — don't conflate them
- **RBAC (roles/permissions, `auth/roles.py`)** = *what a member is allowed to do within a workspace* (owner/admin/…).
- **Entitlements (plan)** = *what the account has paid for* (workspaces, seats, signals, features).
  A viewer on an Enterprise plan still can't manage members; an owner on Starter still can't create a 2nd workspace.

### 2.5 Flag-gated rollout
Ship behind `BILLING_ENABLED` (default OFF) exactly like `CHAT_AGENT_LANE`/`AUTH_REQUIRED` — when OFF the app is
byte-identical to today (unlimited). Flip ON to enforce.

### 2.6 Testing / billing-bypass accounts (internal) — REQUESTED
A way to fully test the product with **every limit and charge bypassed**, even while `BILLING_ENABLED` is ON for
everyone else. Design:
- A synthetic **`internal`** plan in the catalog: `max_* = None` (unlimited workspaces/seats/signals), **all features
  true** (SSO, custom integrations, unlimited scraping), `overage = none`, **never metered, never charged, Stripe never
  invoked**.
- An account becomes internal one of two server-controlled ways (NEVER user-settable):
  1. **Env allowlist** `BILLING_BYPASS_EMAILS` (comma-separated) — any signed-in account whose email matches gets the
     `internal` plan automatically. This is the "give me a test account" path: add your email, restart, done.
  2. **Per-account flag** `subscriptions.plan='internal'` (or `overrides.bypass=true`) set by an admin/script — survives
     without an env change, useful for QA seats.
- Behavior: `entitlements.plan_for(user)` **short-circuits to `internal`** for these accounts → `check()` always returns
  allowed, metering writes are skipped (or tagged `test` and never billed), and the Stripe routes are no-ops for them.
- **UX:** the Plan & usage pane shows an **"Internal · unlimited (test)"** badge so it's obvious you're bypassing.
- **Security:** allowlist/flag are **server-config only**, logged on use, and ignored in a real production billing report.
  A normal user can never grant themselves bypass.

Knobs: `BILLING_BYPASS_EMAILS` (+ the `internal` plan in `billing/plans.py`).

---

## 3. The plan catalog (`billing/plans.py`) — from the owner's pricing table

| Field | Starter | Growth | Build | Enterprise |
|---|---|---|---|---|
| `platform_fee_mo` | $199 | $899 | $2,199 | $11,000 |
| **`max_workspaces`** | **1** | **2** | **3** | **∞ (custom)** |
| `max_seats` | 1 | 50 | 100 | ∞ |
| `signals_per_day` | 100K | 1M | 5M | 30M+ (∞) |
| `signal_overage_per_M` | $50 | $40 | $30 | negotiated |
| `chat_seat_mo` | (default) | $200 | $200 | $200 |
| `power_seat_mo` | — | $10 | $10 | $10 |
| `scraping` | PAYG | PAYG | PAYG | unlimited |
| `products` | unlimited | unlimited | unlimited | unlimited |
| `integrations` | all V1+V2 | all V1+V2 | all V1+V2 | all V1+V2 |
| `custom_integrations` | ❌ | ❌ | ❌ | ✅ |
| `sso_scim` | ❌ | ❌ | ❌ | ✅ |
| `sla` | best-effort | 99% | 99.5% | 99.9%+ credits |
| `support` | in-app 24h | priority 6h | priority + CSM | 24/7 custom |
| `csm` | — | — | dedicated | TAM |
| `annual_prepay_discount` | 15% | 15% | 15% | negotiated |
| `multi_year_discount` | — | — | 20% (2yr) | 20% (2yr) |
| `premium_support_addon` | — | — | — | 12% (≈$300) |

Code shape (illustrative):
```python
PLANS = {
  "starter":    Plan(max_workspaces=1,  max_seats=1,   signals_per_day=100_000,   overage_per_m=50,
                     scraping="payg", custom_integrations=False, sso=False, platform_fee=199),
  "growth":     Plan(max_workspaces=2,  max_seats=50,  signals_per_day=1_000_000, overage_per_m=40, ...),
  "build":      Plan(max_workspaces=3,  max_seats=100, signals_per_day=5_000_000, overage_per_m=30, ...),
  "enterprise": Plan(max_workspaces=None, max_seats=None, signals_per_day=None,   overage_per_m=None,
                     scraping="unlimited", custom_integrations=True, sso=True, platform_fee=11000),
  "internal":   Plan(max_workspaces=None, max_seats=None, signals_per_day=None,   overage_per_m=None,
                     scraping="unlimited", custom_integrations=True, sso=True, platform_fee=0,
                     billable=False),  # testing/bypass — never metered, never charged (§2.6)
}
# None = unlimited. Enterprise limits may be OVERRIDDEN per-account (custom contracts).
# `internal` = the testing/bypass plan (§2.6); not sold, granted via BILLING_BYPASS_EMAILS or an admin flag.
```

---

## 4. Data model (additive; matches the existing `atmos_auth` + idempotent-schema pattern)

All new state in the global **`atmos_auth`** DB (where users/workspaces/members already live), via
`auth/schema.py` (idempotent `CREATE … IF NOT EXISTS`) + CRUD in `auth/store.py`.

### 4.1 New type: `subscriptions` (one row per account/owner)
| column | purpose |
|---|---|
| `user_id` (UNIQUE) | the account/owner |
| `plan` | `starter`/`growth`/`build`/`enterprise` (default `starter`, or `trialing`) |
| `status` | `trialing`/`active`/`past_due`/`canceled` |
| `stripe_customer_id`, `stripe_subscription_id` | Stripe linkage (Phase 3) |
| `seats_purchased` | chat+power seats paid for (Phase 3 quantity) |
| `trial_ends_at`, `current_period_end`, `cancel_at_period_end` | lifecycle |
| `overrides` (JSON) | per-account limit overrides (Enterprise custom contracts) |

### 4.2 New column on `workspace_members`: `seat_type`
`'chat'` (full AI, $200) vs `'power'` ($10, no chat). Owner defaults to `chat`. Drives the chat gate (§5).

### 4.3 New type: `usage_events` (metering, Phase 2) — daily buckets
| column | purpose |
|---|---|
| `account_id`, `workspace_id` | who/where |
| `metric` | `signals` / `scrape` / … |
| `day` | `YYYY-MM-DD` (account-local) |
| `count` | incremented per event |

Daily buckets so we **never scan `signal_clean`** (honors CLAUDE.md §0h no-index rule). Lives in global `atmos_auth`
keyed by `workspace_id`/`account_id` so all accounts' usage is queryable without knowing each workspace's DB name.

### 4.4 Add `plan` to `workspaces` (optional, denormalized cache)
The latent `server.py:2095` read becomes real; lets the chat prompt name the workspace's plan. Source of truth stays
the account `subscriptions` row.

---

## 5. Entitlements layer (`billing/entitlements.py`)

A small, central module — the read side that every enforcement point calls.
- `plan_for(user_id)` → resolves the account's `subscriptions` row → the `billing/plans.py` Plan (+ overrides).
- `usage_for(user_id)` → live counts: workspaces owned, seats in owned workspaces, signals today, scrapes this period.
- `check(user_id, limit_key)` → `(allowed: bool, used, limit, reason)` — the one call enforcement points use.
- `entitlements_payload(user_id)` → `{plan, limits, usage, remaining, features}` injected into `_session_payload` so
  the frontend can gate UX and render the Plan & usage pane.
- `active_entitlements()` convenience reading `auth.context.active_user()` (for handlers with no `ctx`).

**Hard rule:** every limit is enforced **server-side, fail-closed**. Frontend gating is UX only.

---

## 6. Enforcement matrix (every rule → exact insertion point)

| Limit / feature | Where (file:function/endpoint) | Behavior when over limit |
|---|---|---|
| **max_workspaces** | `auth/routes.py::create_workspace` (POST `/api/workspaces`) → before `ws.create_workspace()` | 403 "Workspace limit reached — upgrade" |
| **max_seats** | `auth/routes.py::join_workspace` (POST `/api/workspaces/join`) → check the **owner's** plan | 403 "This workspace is full — owner must upgrade" |
| **seat_type chat gate** | `server.py::/api/chat/complete` (~2269) → if member `seat_type='power'`, block lanes chat/investigation/agent | 403 "Your seat doesn't include AI chat" (data/graph still allowed) |
| **signals_per_day** | meter at ingest: `ingest/engine.py::sync_connection` / `ingest/db.py::kg_cmd` (workspace known pre-spawn) | soft-meter (record overage) or hard-cap per config |
| **signal overage** | computed from `usage_events` daily buckets × plan `overage_per_m` | billed via Stripe metered price (Phase 3) |
| **scraping** | `server.py::/api/webscrape/start` (~4367) → before `create_task`; also fix global `_WEBSCRAPE` → per-workspace | PAYG meter, or block if plan/credit exhausted |
| **custom_integrations** (Ent) | `ingest/api_routes.py::connect` (~332) + filter `catalog` (~85) | hide/disable + "Enterprise only" |
| **sso_scim** (Ent) | feature flag in entitlements; SSO itself is a separate build | flag in Plan & usage |
| **manage_billing** (RBAC) | new `/api/billing/*` routes → `_can(ctx, ws, 'manage_billing')` | 403 |
| display: SLA/support/CSM | Plan & usage pane (informational) | — |

Notes / gotchas baked in:
- **Joining ≠ creating.** `max_workspaces` counts OWNED only; joining checks the target owner's `max_seats`.
- **`_WEBSCRAPE` is currently a process global** — must be scoped per workspace before metering scrapes (real bug).
- **The brain subprocess has no request context** — any signal cap must be enforced in the server BEFORE spawning, or
  recorded to `usage_events` for post-hoc billing.
- **Integrations are global** — "custom integrations" gating happens at the catalog/connect route (visibility), not by
  per-workspace connection rows.

---

## 7. Phase 1 — Entitlements + hard feature gating (FREE, no Stripe) ← BUILD FIRST

Deliverable: the exact ask works end-to-end (Starter=1 workspace, seat caps, chat-vs-power seats, Enterprise flags),
fully enforced, with a real Plan & usage pane and upgrade prompts. No money involved.

**Backend**
1. `billing/plans.py` — the tier catalog (§3).
2. `billing/entitlements.py` — the read/check layer (§5).
3. `auth/schema.py` — add `subscriptions` type + `workspace_members.seat_type` + (opt) `workspaces.plan`.
4. `auth/store.py` — CRUD: `get_subscription`, `upsert_subscription`, `set_seat_type`, seat/workspace counters.
5. Default a new signup → `starter` (`auth/routes.py::signup`).
6. Enforce: `create_workspace`, `join_workspace`, chat seat gate, custom-integration flag (§6), all fail-closed.
7. Inject `plan`+`entitlements` into `_session_payload` (`auth/routes.py:142`).
8. (opt) `GET /api/billing/summary` → plan + usage + limits for the pane.

**Frontend**
9. `BillingPane` (`SettingsPage.js`) → real plan card + usage bars (Workspaces 2/3, Seats 8/50, signals…) + tier matrix.
10. Gate UX: disable "Create workspace" at the cap (Onboarding `onSubmit`, MasterPanel switcher, settings WorkspacePane)
    and "Invite" at the seat cap (TeamPage) — with an "Upgrade" prompt. Backend 403 is the fallback.
11. Seat-type control in TeamPage (owner assigns chat vs power per member).

**Verify:** create N+1 workspace → blocked; join when seats full → blocked; power seat → chat blocked, data allowed;
flag OFF → byte-identical to today.

---

## 8. Phase 2 — Usage metering (FREE)

1. `usage_events` daily buckets (§4.3) + `billing/metering.py` (increment/read helpers).
2. Meter signals at ingest; meter scrapes at `/start` (after scoping `_WEBSCRAPE` per workspace).
3. Compute overage (used − included) × `overage_per_m`.
4. Surface usage-vs-quota + projected overage in the Plan & usage pane (re-uses Phase-1 `GET /api/billing/summary`).

---

## 9. Phase 3 — Stripe billing (the actual money)

**Setup**
- Stripe account; keys in `.env`: `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`,
  `STRIPE_PRICE_IDS` (JSON map plan→price). `pip install stripe` (system python3.12).
- Mirror the catalog into Stripe Products/Prices: base **platform fee** + **chat-seat $200** + **power-seat $10**
  + **signal-overage** (metered) + **scraping PAYG** (metered). Annual + multi-year as separate prices/coupons.

**Backend (`billing/routes.py` + `billing/stripe_client.py`)**
- `POST /api/billing/checkout` — create a Checkout Session for a plan/seat-qty → redirect to Stripe.
- `POST /api/billing/portal` — Stripe Customer Portal session (cards, invoices, downgrade/cancel).
- `POST /api/billing/webhook` — **public** (add to `auth/middleware.py::_PUBLIC_EXACT`), **raw body** for signature
  verification (don't let middleware parse it), idempotent. Handles `checkout.session.completed`,
  `customer.subscription.{created,updated,deleted}`, `invoice.payment_failed` → updates the `subscriptions` row →
  entitlements take effect immediately.
- Report metered usage (seats, signal overage, scrapes) to Stripe each period.
- All billing-mutating routes gated by `manage_billing` (owner/admin).

**Lifecycle**
- Discounts: annual 15% / multi-year 20% via coupons or dedicated price IDs; premium-support add-on (12%/$300).
- **Enterprise = manual/invoice** + an **admin override** path (set `plan=enterprise` + custom `overrides`).
- **Dunning:** `invoice.payment_failed` → `past_due` → grace window → soft-restrict (block new workspaces/seats/scrapes,
  keep data **readable**) → `canceled` downgrades to a restricted state. Never auto-delete data.

**Frontend:** wire BillingPane buttons → Checkout / Portal; show subscription status, next bill, invoices link.

---

## 10. Phase 4 — Lifecycle polish

- Trials (`trialing` + `trial_ends_at`) + expiry handling.
- Downgrade enforcement: over-limit on downgrade → **block new creates**, never auto-delete (owner must reduce).
- Proration + seat true-ups (Stripe handles most; reconcile on webhook).
- Billing events in the **activity log** (`activity.record` — already per-workspace) and a billing audit trail.

---

## 11. Security & correctness

- **Server-side, fail-closed** enforcement everywhere; frontend gating is convenience only.
- Webhook: signature-verified, raw-body, idempotent, public-path exempt — but **no other** new public surface.
- Secrets (`STRIPE_SECRET_KEY`, webhook secret) only in gitignored `.env`, never logged/returned.
- Keep RBAC and entitlements separate (§2.4). `manage_billing` gates billing mutations.
- Respect the **no-index-on-`signal_clean`** rule → metering uses `usage_events` daily buckets, never a `signal_clean` scan.
- The brain subprocess can't read request context → enforce/record before spawn.
- Reuse the existing hardened session/auth; no new auth model.

---

## 12. Open questions to resolve before Phase 1 build

1. **Seat counting scope:** seats = distinct members **aggregated across all workspaces the account owns** (recommended,
   matches "per customer"), vs **per-workspace** seat caps. (Default assumed: aggregate per account.)
2. **Free/trial tier:** does a brand-new signup start on **Starter (paid, requires card)**, a **14-day trial**, or a
   **free tier** below Starter? (Default assumed: Starter with a trial window.)
3. **Signals cap behavior:** **hard cap** (reject ingest over quota) vs **soft meter** (allow + bill overage).
   (Default assumed: soft meter → overage billing, matching the table's `$/M` overage.)
4. **Enterprise provisioning:** self-serve Checkout vs sales-assisted/invoice + admin override. (Default assumed:
   manual/invoice + admin override.)

---

## 13. Suggested build order (recap)

1. **Phase 1** (free) — entitlements + gating + Plan & usage UI. *Delivers the headline ask.*
2. **Phase 2** (free) — usage metering (signals/day, scraping, overage tracking).
3. **Phase 3** — Stripe (Checkout, Portal, webhooks, metered billing, discounts, dunning, Enterprise).
4. **Phase 4** — trials, downgrade enforcement, proration, audit polish.

Flag-gated (`BILLING_ENABLED`, default OFF) the whole way, so each phase is shippable without disturbing today's behavior.
