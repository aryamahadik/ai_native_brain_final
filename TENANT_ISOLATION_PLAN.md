# Atmos — Tenant Isolation & IAM Plan (end-to-end)

_Design spec for AWS-IAM-style user isolation. Source of truth for the isolation phase. Written 2026-07-08.
Nothing here is built yet — this is the plan; §11 is the phased build order._

---

## 0. What we are building (one paragraph)

Today the platform has **workspace-level** isolation (each workspace = its own ArcadeDB pair, routed by a
request contextvar). That is tenant isolation between *companies*. This plan adds the **inside-the-workspace**
isolation between *users* — a layered permission model where **billing (seat) is the hard ceiling**, **role +
permissions are admin-customizable within that ceiling**, and **resource ownership + per-user private data**
decide who sees and edits what. The north star: a user only ever sees/does what their **seat allows**, their
**role grants**, and the **resource permits** — and an admin can shape roles freely but can **never grant a
capability above a user's plan**.

---

## 0.5 Key definitions — Admin, Owner, Workspace (read this first)

- **The Workspace is the umbrella.** It is the top container and the hard tenant boundary (its own DB). Every
  principal, seat, role, and resource lives *inside* exactly one workspace.
- **Admin = the workspace CREATOR = the Owner.** There is ONE top principal per workspace: whoever created it.
  We call them the **Admin** (this is the same entity the code calls `owner`). The Admin holds **every**
  permission in the workspace **including billing**, the role is **immutable and cannot be reassigned**, and it
  is the root of the umbrella.
- **The Admin is a Max seat BY DEFAULT** and always. The creator always has full AI. Therefore the seat ceiling
  (Layer 1) **never limits the Admin** — it exists to constrain the **members the Admin adds**. It follows that
  promoting any member to an **Admin role implies a Max seat** (admin work needs full access); an Admin is
  **never** a Power seat.
- So the two axes (seat + role) only vary for **members**: the Admin assigns each member a **seat** (Max/Power =
  the billing ceiling) and a **role** (permissions within it). In the tables below, "O" and "A" are the **same
  top principal** — the creator-Admin.

---

## 1. The layered model (the whole thing in one picture)

```
Layer 0  WORKSPACE (the umbrella)  already built — per-workspace DB, contextvar. Hard boundary; the Admin (creator) is its root.
           │
Layer 1  SEAT / BILLING (ceiling)  Max seat = AI allowed · Power seat = NO AI. THE HARD CAP. Admin cannot exceed it.
           │                        ↑ AWS analogue: PERMISSION BOUNDARY / SCP.
Layer 2  ROLE → PERMISSIONS        admin-customizable. Owner/Admin/custom roles grant a set of section+action perms.
           │                        ↑ AWS analogue: IAM identity policy. Effective = ROLE ∩ SEAT.
Layer 3  RESOURCE OWNERSHIP        per-object: initiative owner/reporter/assignee, page owner, channel members.
           │                        ↑ AWS analogue: resource-based policy.
Layer 4  USER-PRIVATE DATA         chat, my-tasks, inbox, personal storage usage — NEVER shared, not even to admin.
```

**The one rule that ties it together (implement this exactly):**

```
can(user, action, resource) =
      workspace_ok(user)                         # Layer 0 — same workspace
  AND seat_allows(user.seat, action)             # Layer 1 — the CEILING (billing), non-overridable
  AND role_grants(user.role, action)             # Layer 2 — admin-customizable permission
  AND resource_permits(user, resource, action)   # Layer 3 — ownership/visibility
  AND ( not is_user_private(action) or resource.actor == user )   # Layer 4 — private data
```

`seat_allows` is checked **before** `role_grants` and can never be bought back by a role. This is the exact
behavior you described: *"admin cannot just give a permission for AI chat to a power-seat user and then they
can use it."* The seat is a **permission boundary**, not a permission.

---

## 2. Seats (Layer 1 — the billing ceiling)

Two seats today (`billing`/`auth` seat_type): **`chat` = "Max seat"** and **`power` = "Power seat"**. A **member**
holds exactly one seat per workspace. The seat defines a **capability set** — the maximum a role can unlock. The
**Admin (creator) is always a Max seat** by default, so the ceiling constrains the members the Admin adds, never
the Admin itself; promoting a member to an Admin role implies a Max seat.

| Capability class | Max seat | Power seat | Notes |
|---|---|---|---|
| **AI** — AI chat, agent lane, investigations, deep research, web-search synthesis, AI doc extraction, metric derivation, dashboard/widget generation, AI scraping | ✅ | ❌ | The entire "Uses AI" column of the feature matrix. A power seat can **never** be granted these, by any role. |
| **Data (read)** — Data browser, Graph, view initiatives/products/launches/reports, calendar busy-view, live chat, pages view | ✅ | ✅ | Non-AI. Available to both seats (subject to role/resource). |
| **Work (write, non-AI)** — create/edit initiatives (manual), Act task moves, page edit, launches reading (owner/reporter), comments | ✅ | ✅ | Non-AI writes are seat-independent; gated by role + resource ownership. |
| **Admin/workspace** — members, roles, integrations, storage-all, workspace settings, run brain | seat-independent | seat-independent | Governed by the **Admin role**, not the seat (an admin can hold either seat). |

> **Enforcement primitive:** `SEAT_CAPABILITIES = { "chat": {all}, "power": {all} − {AI_ACTIONS} }`.
> `seat_allows(seat, action) = action ∉ AI_ACTIONS or seat == "chat"`.
> `AI_ACTIONS` is an explicit, code-owned set (see §4, the ⚡ rows).

---

## 3. Roles (Layer 2 — admin-customizable, within the ceiling)

**System roles:** **`admin` — the workspace CREATOR/OWNER: top, immutable, ALL permissions incl. billing, always
Max seat** · `manager` · `engineer` · `viewer`. Plus **custom roles** the Admin creates. (The code's `owner` ==
this top `admin`; they are one principal.)

- **The Admin role is the umbrella ROOT** — it holds every permission (members, roles, integrations, storage-all,
  workspace settings, run-brain, product-settings, new-product, add-data-node, **billing**) and is **always a
  Max seat**, so it is never limited by the seat ceiling. "Only admin" throughout §5 means this top principal
  (plus anyone the Admin explicitly promotes to a **delegated Admin** role, which also carries a Max seat and all
  admin perms **except** billing + editing the top Admin).
- **Custom roles:** the Admin composes any subset of the permission catalog (§4) into a named role and
  assigns it. Persisted per workspace (extends the existing `workspaces.role_permissions`).
- **The boundary is enforced at evaluation, not at authoring:** an admin CAN put an AI permission into a custom
  role. When that role is held by a **power-seat** user, the AI permission is **masked** (inert) because
  `seat_allows` fails. So the admin never has to think about seats while designing roles — the ceiling is
  applied automatically. (Optionally the role editor greys out AI perms with a "requires Max seat" hint.)
- **`effective_permissions(user) = role_permissions(user.role) ∩ seat_capabilities(user.seat)`.** This single
  intersection is the heart of the system.

---

## 4. The full permission catalog (expanded, per-section)

The current catalog has 9 coarse permissions. To express the rules in §5 we need **section + action**
granularity. `⚡` = AI-gated (seat ceiling applies; Power seat can never hold it). Default grants — **O**/**A** =
**Admin** (the workspace creator/owner; ONE top principal, **always Max seat**, holds **every** permission incl.
billing — both columns are the same entity) · **M**=manager · **E**=engineer · **V**=viewer. Seat column =
minimum seat a **member** needs; the Admin is always Max, so ⚡ rows are always available to the Admin.

| Permission key | Section | ⚡AI | Seat | O | A | M | E | V | Meaning |
|---|---|:--:|---|:--:|:--:|:--:|:--:|:--:|---|
| `chat.use` | AI Chat | ⚡ | Max | ✅ | ✅ | ✅ | ✅ | — | Use AI chat/agent/web/research lanes |
| `investigation.run` | AI Chat | ⚡ | Max | ✅ | ✅ | ✅ | ✅ | — | Run root-cause investigations |
| `dashboard.view` | Dashboard | | any | ✅ | ✅ | ✅ | ✅ | ✅ | View dashboard (frozen — do not touch yet) |
| `mytasks.view_own` | My Tasks | | any | ✅ | ✅ | ✅ | ✅ | ✅ | View **own** task queue only (private) |
| `inbox.view_own` | Inbox | | any | ✅ | ✅ | ✅ | ✅ | ✅ | View **own** inbox only (private) |
| `products.view` | Products | | any | ✅ | ✅ | ✅ | ✅ | ✅ | View product details |
| `products.edit` | Products | | any | ✅ | ✅ | — | — | — | Edit product settings + **New product** (Admin only) |
| `initiative.create` | Initiatives | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Create a new initiative (all seats/roles) |
| `initiative.edit_own` | Initiatives | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Edit an initiative **you own/report** (anchor, hypotheses, etc.) |
| `initiative.edit_any` | Initiatives | | any | ✅ | ✅ | — | — | — | Admin override-edit any initiative |
| `initiative.task_update` | Initiatives/Act | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Update **your assigned** task status only |
| `initiative.measure_act` | Initiatives | | any | ✅ | ✅ | — | — | — | Take Measure actions (owner/reporter only; others view) |
| `launch.view` | Launches | | any | ✅ | ✅ | ✅ | ✅ | ✅ | View launch tracking |
| `launch.take_reading` | Launches | | any | ✅ | ✅ | — | — | — | Take a reading (initiative owner/reporter only) |
| `livechat.use` | Live Chat | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Public channels + own DMs/private channels |
| `livechat.manage_channels` | Live Chat | | any | ✅ | ✅ | — | — | — | Create/delete channels (admin) |
| `pages.use` | Pages | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Create pages; view/edit per page/folder permission |
| `calendar.use` | Calendar | | any | ✅ | ✅ | ✅ | ✅ | ✅ | See busy blocks (type only, **not titles**); own events full |
| `calendar.add_node` | Calendar/Data | | any | ✅ | ✅ | — | — | — | "Add a new node" button (admin only) |
| `data.view` | Data/Graph | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Browse the KG data/graph |
| `data.add_node` | Data | | any | ✅ | ✅ | — | — | — | Add a new node (admin only) |
| `reports.view` | Reports | | any | ✅ | ✅ | ✅ | ✅ | ✅ | View any initiative's report |
| `reports.update` | Reports | | any | ✅ | ✅ | — | — | — | "Update from latest date" (admin + initiative owner/reporter) |
| `team.view_members` | Team | | any | ✅ | ✅ | ✅ | ✅ | ✅ | See the member list (names only) |
| `team.manage` | Team | | any | ✅ | ✅ | — | — | — | Invite/remove/seat/role (admin) |
| `activity.view` | Activity | | any | ✅ | ✅ | ✅ | ✅ | ✅ | See **public** workspace events (+ own private) |
| `integrations.manage` | Integrations | | any | ✅ | ✅ | — | — | — | Connect/sync/test/disconnect/purge — **admin only** |
| `brain.run` | Integrations | | any | ✅ | ✅ | — | — | — | Run AI Brain manually — **admin only** |
| `storage.view_all` | Storage | | any | ✅ | ✅ | — | — | — | See all members' files + who uploaded (admin) |
| `storage.view_own` | Storage | | any | ✅ | ✅ | ✅ | ✅ | ✅ | See **own** upload usage only (private) |
| `billing.view_own` | Billing | | any | ✅ | ✅ | ✅ | ✅ | ✅ | See own seat only |
| `billing.manage` | Billing | | any | ✅ | ✅ | — | — | — | Manage plan/payment — **Admin (creator) only** |
| `workspace.settings` | Settings | | any | ✅ | ✅ | — | — | — | Workspace settings/roles/workflow/invitations (admin) |
| `settings.personal` | Settings | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Own personal settings only |
| `help.view` | Help | | any | ✅ | ✅ | ✅ | ✅ | ✅ | Help & docs (everyone) |

> Note: `brain.run`/`integrations.manage` are **not** ⚡AI-gated by *seat* — they're **admin-only by role**.
> (They *use* AI internally, but the gate that matters is "admin of the workspace", exactly as you specified.)

---

## 5. Per-section isolation spec (every rule you gave, formalized)

For each section: **who sees it · who edits · ownership · what's private · the enforcement point**.

### 5.1 AI Chat — *fully user-private*
- **Seat:** Max only (Power = no AI; enforced server-side, and the whole section is hidden client-side).
- **Isolation:** a user's chat threads/messages are **private to that user** — no chat data is shared with any
  other user **or the admin**, and **nothing from chat appears in anyone's activity log**.
- **The ONE public surface:** when a user clicks **"Generate initiative"**, that creates an initiative — the
  *initiative* (not the chat) becomes visible to admin + all users (it's a workspace object). The chat that
  produced it stays private.
- **Enforce:** `chat.use` + seat=Max on `/api/chat/complete` **and** `/api/investigate` (currently
  `/api/investigate` is NOT seat-checked — audit gap). Chat threads scoped by `actor_user_id`. Activity: emit
  **no** `chat.*` events to the shared feed; the initiative-create event is the only public emission.

### 5.2 Dashboard — *frozen*
- Do not touch (updates pending). Keep `dashboard.view` for all.

### 5.3 My Tasks — *user-private*
- Per-user queue; **private to the user**, no cross-user data. `mytasks.view_own` filters strictly by
  `assignee == current_user`. Never returns another user's tasks. Not in others' activity log.

### 5.4 Inbox — *user-private*
- Same as My Tasks: `inbox.view_own`, strictly `owner == current_user`, private, not shared.

### 5.5 Products — *view-all, edit-admin*
- **Everyone** sees product details (`products.view`).
- **Only the Admin (creator)** can edit product settings (`products.edit`); the **Settings sub-tab** and the
  **"New product"** button are **hidden from non-admins** (both UI-hidden and server-gated).
- Enforce: read = any member; write (`POST /api/products*`, workflows editor, create) = `products.edit`.

### 5.6 Initiatives — *create-all, edit-by-ownership*
- **Create:** any role/seat (`initiative.create`).
- **Edit an existing initiative:** only its **owner or reporter** (`initiative.edit_own`) — anchor, hypotheses,
  solutions, Decide, etc. A user who is **not** owner/reporter can only **view** the details.
- **Assignee:** may edit **only their assigned Act task** status (in-progress/complete) — `initiative.task_update`
  scoped to `task.assignee == user`. No other edits.
- **Measure section:** **only owner + reporter** may take Measure actions (`initiative.measure_act`); assignee +
  everyone else **view only**.
- **Admin override:** `initiative.edit_any` lets admin edit any initiative (governance).
- Enforce: `initiatives/store.py` already has reporter/owner + is_reporter; extend guards to every mutate route
  (edit/anchor/solution/measure) with the ownership check; task routes check assignee.

### 5.7 Launches — *view-all, reading-by-ownership*
- **View:** everyone (`launch.view`).
- **Take a reading:** only the initiative's **owner/reporter** (`launch.take_reading`); assignee + others view
  the tracking (opened from Measure) but cannot take readings.
- Enforce: the reading/`take-measure-reading` endpoint checks initiative owner/reporter.

### 5.8 Live Chat — *Slack model*
- **Public channels:** visible to everyone (admin/Max/Power) via `livechat.use`.
- **Private channels:** only members added to the channel.
- **DMs / group DMs:** only the participants.
- **Manage (create/delete channels):** admin (`livechat.manage_channels`).
- Enforce: the existing `_guard_scope(scope, parent_id)` per message/channel; **fix the attachment-download
  route** (`lc_file`) which currently skips the scope check (audit IDOR gap).

### 5.9 Pages — *Google-Docs-style sharing*
- **Create:** anyone (`pages.use`).
- **Public page:** visible to everyone. **View-permission** → cannot edit. If the **owner grants edit** → all
  can edit. **Folder public** → all see the pages in it. **Folder = "edit all"** → all can edit those pages.
- **Delete:** **only the page owner** (even if others can edit) — like Google Docs.
- Enforce: extend `pages/store.py _can_see`/`_is_owner` with an explicit **edit-permission** dimension
  (`view` vs `edit` vs `owner`) at page **and** folder level; delete = owner-only. (Fail-closed-in-prod already
  landed in the hardening pass.)

### 5.10 Calendar — *busy-visible, titles-private*
- Everyone sees **that** a block exists — video meeting / event / **Focus time** / **Out of office** — as its
  **type only**. The **actual title** the user wrote is **hidden** from others (shown as the generic type).
- Own events: full detail. Enforce: the calendar list endpoint returns `title` only when
  `event.owner == user` (or attendee, per meeting rules); otherwise returns the **type label** and nulls the
  title. This is a **field-level** redaction, server-side.

### 5.11 Data / Graph — *view-all, add-node-admin*
- Everyone (`data.view`) browses the KG data + graph.
- **"Add a new node"** button: **admin only** (`data.add_node`).
- Enforce: read = any member; the add-node mutate route = admin.

### 5.12 Reports — *view-all, update-by-ownership*
- Everyone sees reports (`reports.view`). Reports are per-initiative.
- **"Update from latest date":** only **admin + that initiative's owner/reporter** (`reports.update`); hidden
  for assignee + others.
- Enforce: the report-update endpoint checks admin OR initiative owner/reporter.

### 5.13 Team — *members-list-only for non-admins*
- **Admin:** full management — invite, remove, seat, role (`team.manage`).
- **Max/Power:** see **only the member list** (who is in the workspace, names) via `team.view_members`.
  **No** seat counts, no role-editing, no invite view, nothing else.
- Enforce: `/api/team` returns the full payload only to `team.manage` holders; a member-list-only shape to
  everyone else (strip roles-matrix, invite_code, seat counts).

### 5.14 Activity Log — *public events only; private stays private*
- The feed shows **public workspace events** to everyone (incl. admin) **plus the viewer's own private events**.
- **Private (actor-only, never in others' feed):** AI chat, my-tasks, inbox, personal uploads, personal
  settings, own billing view, own DMs.
- **Public (workspace-wide):** initiative created/anchored/solution/measure, page **made public**, product
  edited, member/role/seat change, integration connected/synced/purged, brain run, channel created, launch
  reading. (i.e. anything that mutates **shared** state.)
- **Chat rule (explicit):** no `chat.*` event is ever public; the **only** chat-originated public event is the
  **initiative generated** from a chat.
- Enforce: give every `activity.record(...)` a **`visibility`** field (`public` | `private`) + `actor_user_id`;
  the feed query returns `visibility='public' OR actor_user_id=me`. (Extends the existing
  restricted/audience model in `activity/store.py`.)

### 5.15 Integrations — *admin-only (whole section)*
- The **entire** Integrations section (connect/test/sync/disconnect/**purge**/field-selection) is **admin only**
  (`integrations.manage`). Hidden from non-admins; server-gated on every ingest route.

### 5.16 Run Brain manually — *admin-only*
- `POST /api/brain/run` = `brain.run` = **admin only**. (It rewrites the KG; only workspace admins.)

### 5.17 Storage — *admin sees all + identity; user sees own usage*
- **Admin:** sees **all** members' files + **who uploaded** (uploader avatar/name), total usage across members
  (`storage.view_all`).
- **Everyone else:** sees **only their own** upload usage (personal tracking), isolated — never another user's
  files or the total (`storage.view_own`).
- Enforce: `/api/storage*` returns the full/all-members shape to `storage.view_all`, else a self-scoped
  (`uploader == me`) usage-only shape. Files carry `uploaded_by` (already partly present).

### 5.18 Billing — *own seat only for members*
- **Admin (creator):** manage plan/usage (`billing.manage`). **Everyone else (Max/Power):** see **only which seat they
  are** — nothing else (`billing.view_own`). Enforce: `/api/billing*` returns the plan/usage detail only to
  `billing.manage`; a `{your_seat}`-only shape to everyone else.

### 5.19 Settings — *admin settings vs personal settings*
- **Admin:** workspace settings, members & roles, workflow, invitations — but **not** other members' **personal**
  settings (`workspace.settings`).
- **Max/Power:** **only their own personal settings** (`settings.personal`). AI-related settings (default model,
  thinking) only appear for Max seats.
- Enforce: the Settings hub renders panes by permission; personal panes are always `me`-scoped; admin panes
  require `workspace.settings`. No member can read another member's personal settings.

### 5.20 Help & Docs — *everyone*
- `help.view` for all. No isolation.

---

## 6. Data-isolation matrix (who can see whose data)

| Section | Sees own | Sees others' | Admin sees others' | Field-level redaction |
|---|:--:|:--:|:--:|---|
| AI Chat | ✅ | ❌ | ❌ | whole section private |
| My Tasks / Inbox | ✅ | ❌ | ❌ | private |
| Storage | ✅ (usage) | ❌ | ✅ (files + uploader) | non-admin: usage number only |
| Calendar | ✅ (full) | ✅ (busy) | ✅ (busy) | **title hidden** → type label only |
| Billing | ✅ (seat) | ❌ | Admin: plan | non-admin: seat only |
| Settings (personal) | ✅ | ❌ | ❌ | personal settings never cross-user |
| Products / Data / Reports / Launches | ✅ | ✅ (view) | ✅ | edit gated by role/ownership |
| Initiatives | ✅ | ✅ (view) | ✅ | edit gated by owner/reporter/assignee |
| Live Chat | ✅ | public channels only | public channels only | private ch/DM = members only |
| Team | ✅ | member list only | full | non-admin: names only |
| Activity | own private + public | public only | public + own | private events never cross-user |

---

## 7. Enforcement architecture (how, not just what)

**Backend — one authz core (new `iam/authz.py`, extends the existing `iam/core.py` + `auth/roles.py`):**
- `SEAT_CAPABILITIES`, `AI_ACTIONS`, the expanded `PERMISSIONS` catalog (§4), `DEFAULT_MATRIX` per role.
- `effective(user_ctx) -> set[perm]` = `role_perms(role, custom) ∩ seat_caps(seat)`.
- `require(perm)` FastAPI dependency (like `admin/deps.require_perm`) → 403 if absent. **Fail-closed** when
  `ATMOS_ENV=production` and the context is missing (the pattern the hardening pass already introduced).
- `require_resource(perm, resolver)` for ownership checks (initiative owner/reporter/assignee, page owner,
  channel membership) — resolves the resource, applies Layer-3.
- Field-level redactors for the "sees busy not title" / "own usage only" / "member names only" cases.

**Every endpoint gets a guard.** The audit already flagged the biggest holes: `/api/investigate` (no seat
check), the whole data-lookup/investigation path (no role scoping), livechat attachment download (no scope
check). Section by section, wire `require(...)`.

**Frontend — capability-driven UI (hide, don't rely on hiding).** `/api/auth/me` returns the user's
`effective_permissions` + `seat`; the shell hides nav items and buttons the user lacks (Integrations, New
product, Add node, admin Settings panes, storage-all, etc.). **The server is the real gate** — UI hiding is UX,
never security.

**Activity — visibility tagging.** Add `visibility` + `actor_user_id` to `activity.record`; classify every
emission site (§5.14); the feed query filters `public OR mine`. Chat emits nothing except initiative-create.

**Seat ceiling everywhere AI runs.** A single `seat_allows` check guards `/api/chat/complete`,
`/api/investigate`, the agent lane, deep-research, AI doc extraction, metric derivation, AI scraping — so a
Power seat can never reach AI by any path, and no admin role grant can open it.

---

## 8. The admin custom-role system (your explicit requirement)

- **The Admin (creator) authors roles** in Team → Roles: name + a checkbox grid over the §4 catalog. Persisted on
  `workspaces.role_permissions` (already exists, expanded to the new catalog).
- **The seat ceiling is applied at evaluation, automatically.** Admin may tick `chat.use` in a role; a
  Power-seat holder of that role still cannot chat (masked). The editor shows a **"⚡ requires Max seat"** hint
  on AI permissions so the admin understands why it's inert for Power seats — but the admin is **never** able to
  actually elevate a Power seat to AI. *(This is the boundary you insisted on.)*
- **Guardrails for DELEGATED admins:** the creator-Admin holds everything incl. billing and is always Max. A
  *delegated* admin (a member the creator promotes to an admin role — which **carries a Max seat**) **cannot**
  grant themselves billing, cannot elevate above the creator, and cannot edit the immutable top Admin role
  (mirrors the existing `_guard_target_admin` + SEC-015 patterns).
- **Seat assignment stays a billing action** (Team → seat = chat/power), separate from role — because it costs
  money and is the ceiling. Manager+ can set seats today; keep that, but seat changes are billing-metered.

---

## 9. AWS IAM mapping (so the mental model is exact)

| Atmos | AWS IAM | Role in the model |
|---|---|---|
| Workspace | Account (the umbrella) | hard tenant boundary |
| Seat (Max/Power) | **Permission Boundary / SCP** | the non-overridable ceiling |
| Role → permissions | IAM identity policy | grants within the boundary |
| Custom role | Customer-managed policy | admin-authored |
| Initiative owner/reporter, page owner, channel member | Resource-based policy | per-object access |
| `effective = role ∩ seat` | Boundary intersection | the core evaluation |
| Admin = creator (Owner) | Root / Org-management account (umbrella root) | ultimate control; always Max seat; holds billing; immutable |
| Delegated admin | IAM administrator user | promoted member (Max seat) — manages within guardrails (no billing, can't touch the top Admin) |

---

## 10. Current state → gap (what exists vs what's needed)

- ✅ **Have:** workspace-DB isolation (Layer 0); the 5-role model + a coarse 9-permission catalog + owner-editable
  `role_permissions`; seat model (`chat`/`power`, `can_use_chat`) enforced on `/api/chat/complete`; initiative
  reporter/owner/assignee; pages `_can_see`/`_is_owner` (now fail-closed in prod); activity restricted/audience;
  `_guard_target_admin`/SEC-015 admin guards.
- ❌ **Gaps to build:** the expanded per-section permission catalog (§4); the `effective = role ∩ seat`
  intersection as a single primitive; `require(perm)` guards on **every** section endpoint (most are currently
  ungated — the H2 audit finding); the seat check on `/api/investigate` + all AI paths; activity `visibility`
  tagging + feed filtering; calendar title redaction; storage all-vs-own shapes; team member-list-only shape;
  billing seat-only shape; settings personal-vs-admin split; pages folder/page edit-permission dimension;
  livechat attachment scope fix; the admin custom-role editor over the new catalog.

---

## 11. Phased build order (safe, each phase validated, product never breaks)

1. **IAM core** — `iam/authz.py`: catalog (§4), `SEAT_CAPABILITIES`/`AI_ACTIONS`, `effective()`, `require()`,
   `require_resource()`. Pure additive; nothing enforced yet. Unit-test the intersection.
2. **Expose to frontend** — `/api/auth/me` returns `effective_permissions` + `seat`; shell hides nav/buttons by
   capability. Still no server enforcement → zero behavior change, just UI.
3. **Seat ceiling on AI** — enforce `seat_allows(AI)` on `/api/investigate` + every AI path (closes the free-AI
   gap). Power seats already blocked in chat, so low blast radius.
4. **Section endpoint guards** — wire `require(perm)` section by section (Integrations→admin, brain.run→admin,
   products.edit, data.add_node, team shapes, storage shapes, billing shape, settings split). One section per
   PR, each validated.
5. **Resource ownership** — initiative edit/measure, launch reading, report update, page edit/delete, calendar
   title redaction, livechat attachment scope. Ownership resolvers + `require_resource`.
6. **Activity visibility** — add `visibility`+`actor` to `record()`, classify emission sites, filter the feed.
7. **Admin custom-role editor** — the Team→Roles grid over the new catalog, with the ⚡ seat-ceiling hints.
8. **Enforce fail-closed in production** (`ATMOS_ENV=production`) once every guard is in and load-tested; keep
   the prototype fail-open so single-user dev is unchanged (the pattern already used in the hardening pass).

---

## 12. Edge cases & decisions to confirm

- **Admin = Owner = creator:** the workspace creator IS the Admin — ONE top principal, immutable, holds
  everything incl. billing, **always a Max seat**. A **delegated admin** = a member the creator promotes (gets a
  Max seat + all admin perms, but **cannot** touch billing or edit the top Admin). The umbrella has exactly one
  root. ✅ (decided)
- **Seat downgrade (Max→Power):** immediately masks AI perms; in-flight AI requests should 403 on next call. Any
  saved AI artifacts stay (they were created legitimately).
- **A user with no seat / no role:** fail closed (no access) in production; the workspace requires at least a
  Power seat + viewer role.
- **Manager/Engineer seats:** a role is independent of seat — e.g. an "Engineer" can hold a Power seat (does
  data work, no AI) or a Max seat (also runs investigations). This is intended and is exactly why seat ≠ role.
- **Cross-workspace:** unchanged — Layer 0 already isolates; a user's seat/role is **per workspace**.
- **Confirm with you:** (a) should `viewer` keep `initiative.create`? (your table says all can create — so yes);
  (b) is "New product" strictly admin, or admin+owner (spec says admin — owner is implicitly ≥ admin);
  (c) can a **manager** invite (today yes) — keep, or make invites admin-only? (§5.13 implies admin-only).
```
