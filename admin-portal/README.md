# Atmos — Admin Control Center

A standalone, premium **company back-office** for the Atmos platform: manage every user, plan,
discount, rate limit, workspace, and the audit trail across the whole platform. Separate Vite + React
app; talks to the existing FastAPI backend.

## What it does

- **Overview** — platform KPIs (users, active, MRR/ARR, paying accounts, signups chart, plan mix) +
  recent admin activity.
- **Users** — master table (search · status/plan filters · sort · pagination) → a **User 360** drawer:
  - **Profile** — identity, edit name/email/verification, grant/revoke admin, tags, workspaces, and a
    **Danger Zone** (suspend · ban · delete with typed confirmation + required reason).
  - **Plan & money** — change plan, **grant discounts** (%/fixed, duration), grant credits + ledger.
  - **Limits & features** — effective-limits table + **override rate limits** (workspaces/seats/
    signals-per-day) and features (scraping/custom-integrations/SSO) per account.
  - **Security** — active sessions, revoke all, password-reset link, impersonate.
  - **Notes** — internal notes + tags.
- **Plans & catalog** — edit any plan's limits, pricing, and features **platform-wide**.
- **Workspaces** — every org, its owner, and member count.
- **Admins & roles** — staff list + a 6-role × 19-permission RBAC matrix.
- **Audit log** — an immutable feed of every back-office action (actor · target · before/after · reason).
- **Announcements** — platform-wide banners.
- **Settings** — your identity, theme (light/dark), and platform flags.

Every mutation is recorded in the immutable **audit log**, gated by a platform-admin session and the
relevant permission. Bans/suspensions are enforced platform-wide (a banned user's session is rejected
everywhere). Per-account overrides and global plan edits flow through the existing billing entitlements.

## Run it

1. **Backend** (the existing FastAPI server, under system python3) must be running on `:8000`:
   ```bash
   python3 server.py        # or however you normally start it
   ```
2. **Grant yourself platform-admin** (one time, by email — the account must already exist):
   ```bash
   python3 -m admin.grant_admin you@yourcompany.com                 # → super_admin
   python3 -m admin.grant_admin teammate@co.com --role support       # → a scoped admin role
   python3 -m admin.grant_admin --list                               # show all admins
   ```
   (`mahadikarya3@gmail.com` and `jaypatil@atmosphor.com` are already super-admins.)
3. **The portal:**
   ```bash
   cd admin-portal
   npm install      # first time
   npm run dev      # → http://localhost:5173
   ```
4. Open **http://localhost:5173**, sign in with your platform-admin account.

> In local development, `npm run dev` proxies `/api` to `http://127.0.0.1:8000` automatically —
> no extra URL, CORS setting, or environment variable is required. Ensure the FastAPI backend is
> running in the repository root (`python3 server.py`). For deployment, serve the portal and `/api`
> behind the same HTTPS reverse proxy; use `VITE_ADMIN_API=https://api.example.com` only when a
> separate API origin is intentional.

## Design

Editorial + **boxy** (zero border-radius), Fraunces serif display + Inter UI + IBM Plex Mono labels,
one restrained cobalt accent, hairline-driven depth, dark + light. All dropdowns are **custom-themed**
(no native `<select>`). Charts/icons are hand-rolled (no chart/icon library).

## Roles (admin RBAC)

`super_admin` (all) · `admin` · `billing` · `support` · `analyst` · `read_only`. The permission matrix
is visible under **Admins & roles**. Only a super-admin can grant admin access or act on another admin.
