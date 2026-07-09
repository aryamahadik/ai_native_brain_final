"""iam/authz.py — the tenant-isolation authorization CORE (see TENANT_ISOLATION_PLAN.md).

THREE tiers of permission (this is the model — matches the product's seat/role design):

  • BASELINE  — every member gets these automatically (view/use most sections, create own initiatives,
                own tasks/inbox, live chat, pages, calendar, data browse, reports/launches view, help).
                NOT toggleable — they're the "basic rights" a Power/Max seat has by default.
  • AI        — chat.use + investigation.run. A SEAT capability: a Max seat gets them automatically, a
                Power seat NEVER (and no role/override can buy it back). The hard billing ceiling.
  • ELEVATED  — the admin/manage capabilities (edit products, integrations, run brain, manage team,
                storage-all, workspace settings, billing, edit-any-initiative, …). Owner gets all;
                Admin gets all except billing. The Admin GRANTS these to others — to many people via a
                ROLE, or to one person via a per-user override.

    effective(user) = BASELINE
                      ∪ (owner→all / admin→all−billing / else role's elevated grants)
                      ∪ per_user_grants − per_user_revokes
                      then AI added iff Max seat (or admin), and stripped for a Power seat.

Admin = the workspace creator = owner: always Max seat, every permission. Pure + side-effect-free;
the thin HTTP guard `require(perm)` is at the bottom.
"""

# ── Seats (the billing ceiling) ──────────────────────────────────────────────
SEAT_MAX = "chat"      # "Max seat" — full AI
SEAT_POWER = "power"   # data only, NO AI
_ADMIN_ROLES = ("owner", "admin")


def norm_seat(seat):
    s = str(seat or "").strip().lower()
    if s == "power":
        return SEAT_POWER
    return SEAT_MAX      # unset / 'chat' / 'max' → Max (matches the app default; only a Power seat restricts)


def norm_role(role):
    r = str(role or "").strip().lower()
    if r == "member":
        return "engineer"
    return r or "viewer"


# ── The permission catalog (tiered) ──────────────────────────────────────────
# (key, section, tier, label).  tier ∈ baseline | ai | elevated
_CATALOG = [
    ("chat.use",                 "AI Chat",      "ai",       "AI chat / agent / web / research"),
    ("investigation.run",        "AI Chat",      "ai",       "Run root-cause investigations"),
    ("dashboard.view",           "Dashboard",    "baseline", "View the dashboard"),
    ("mytasks.view_own",         "My Tasks",     "baseline", "Your own task queue"),
    ("inbox.view_own",           "Inbox",        "baseline", "Your own inbox"),
    ("products.view",            "Products",     "baseline", "View product details"),
    ("products.edit",            "Products",     "elevated", "Edit products + New product"),
    ("initiative.view",          "Initiatives",  "baseline", "View initiatives"),
    ("initiative.create",        "Initiatives",  "baseline", "Create initiatives"),
    ("initiative.edit_own",      "Initiatives",  "baseline", "Edit initiatives you own/report"),
    ("initiative.task_update",   "Initiatives",  "baseline", "Update your assigned task status"),
    ("initiative.edit_any",      "Initiatives",  "elevated", "Edit ANY initiative (override)"),
    ("initiative.measure_act",   "Initiatives",  "elevated", "Take Measure actions on any initiative"),
    ("launch.view",              "Launches",     "baseline", "View launch tracking"),
    ("launch.take_reading",      "Launches",     "elevated", "Take a reading on any launch"),
    ("livechat.use",             "Live Chat",    "baseline", "Use live chat (public + own private)"),
    ("livechat.manage_channels", "Live Chat",    "elevated", "Create / delete channels"),
    ("pages.use",                "Pages",        "baseline", "Create / view / edit pages per permission"),
    ("calendar.use",             "Calendar",     "baseline", "Use the calendar"),
    ("data.view",                "Data",         "baseline", "Browse the KG data / graph"),
    ("data.add_node",            "Data",         "elevated", "Add a new node"),
    ("reports.view",             "Reports",      "baseline", "View reports"),
    ("reports.update",           "Reports",      "elevated", "Update any report"),
    ("team.view_members",        "Team",         "baseline", "See the member list"),
    ("team.manage",              "Team",         "elevated", "Invite / remove / seat / role"),
    ("activity.view",            "Activity",     "baseline", "See public workspace activity"),
    ("integrations.manage",      "Integrations", "elevated", "Connect / sync / disconnect / purge"),
    ("brain.run",                "Integrations", "elevated", "Run the AI Brain manually"),
    ("storage.view_all",         "Storage",      "elevated", "See all members' files + who uploaded"),
    ("storage.view_own",         "Storage",      "baseline", "See your own upload usage"),
    ("billing.view_own",         "Billing",      "baseline", "See your own seat"),
    ("billing.manage",           "Billing",      "elevated", "Manage plan / payment"),
    ("workspace.settings",       "Settings",     "elevated", "Workspace settings / roles / invites"),
    ("settings.personal",        "Settings",     "baseline", "Your own personal settings"),
    ("help.view",                "Help",         "baseline", "Help & docs"),
]

PERMISSION_KEYS = [r[0] for r in _CATALOG]
_PERM_SET = frozenset(PERMISSION_KEYS)
BASELINE = frozenset(k for (k, _s, t, _l) in _CATALOG if t == "baseline")
AI_ACTIONS = frozenset(k for (k, _s, t, _l) in _CATALOG if t == "ai")
ELEVATED = frozenset(k for (k, _s, t, _l) in _CATALOG if t == "elevated")
_TIER = {k: t for (k, _s, t, _l) in _CATALOG}
_LABEL = {k: l for (k, _s, _t, l) in _CATALOG}
# any initiative capability implies being able to VIEW initiatives (see role_full's initiative.view backfill)
_INITIATIVE_ACTIONS = frozenset({"initiative.create", "initiative.edit_own", "initiative.task_update",
                                 "initiative.edit_any", "initiative.measure_act"})

SYSTEM_ROLES = ["owner", "admin", "manager", "engineer", "viewer"]
ASSIGNABLE_ROLES = ["admin", "manager", "engineer", "viewer"]

# Default ELEVATED grants per role. owner=all elevated; admin=all−billing; other system roles get NONE
# by default (baseline only) — a regular member has basic rights until the Admin grants more.
DEFAULT_ELEVATED = {
    "owner": set(ELEVATED),
    "admin": set(ELEVATED) - {"billing.manage"},
    # Cautious, least-privilege defaults. NO workspace-admin / destructive / infra permission is ever
    # a non-admin default — integrations.manage, brain.run, team.manage, workspace.settings,
    # billing.manage, storage.view_all, products.edit, data.add_node, initiative.edit_any all stay
    # admin-only. Owner/Admin can still grant/revoke any of these per role or per user.
    # Per the seat matrix: a NON-admin member (any seat) gets BASELINE rights only — the admin grants
    # elevated capabilities per role or per user. So manager/engineer/viewer default to NO elevated perms
    # (they are just labels the admin customizes); owner/admin keep the full admin capability set above.
    "manager": set(),
    "engineer": set(),
    "viewer": set(),
}


# ── Core primitives ──────────────────────────────────────────────────────────
def seat_allows(seat, perm):
    """The billing ceiling: a Power seat can never hold an AI permission; a Max seat allows everything."""
    if perm in AI_ACTIONS:
        return norm_seat(seat) == SEAT_MAX
    return True


def role_elevated(role, custom=None):
    """The ELEVATED permissions a role grants (baseline + AI are handled separately). owner/admin are
    fixed; every other system OR custom role reads from the workspace's `custom` map (default = none)."""
    role = norm_role(role)
    if role == "owner":
        return set(ELEVATED)
    if role == "admin" and not (custom or {}).get("admin"):
        return set(ELEVATED) - {"billing.manage"}
    custom = custom or {}
    if isinstance(custom.get(role), list):
        return {p for p in custom[role] if p in ELEVATED}
    return set(DEFAULT_ELEVATED.get(role, set()))


def role_full(role, custom=None):
    """A role's FULL explicit permission set (baseline + elevated + AI). Admin/Owner can fully
    customize this per role — INCLUDING turning OFF baseline rights. When a role has no saved custom
    set, the default is baseline + the role's default elevated + AI (AI is seat-stripped in effective).
    owner is immutable = everything."""
    role = norm_role(role)
    if role == "owner":
        return set(PERMISSION_KEYS)
    custom = custom or {}
    raw = custom.get(role)
    if isinstance(raw, list):
        sanitized = {p for p in raw if p in _PERM_SET}
        # Use the saved set when it carries valid new-model keys, OR was genuinely emptied by the admin
        # (raw == []). A NON-empty list with ZERO valid keys is STALE old-format data (the pre-IAM
        # 9-permission system used different keys) → ignore it and fall back to the role's defaults.
        if sanitized or not raw:
            # A role that can DO anything with initiatives must also VIEW them. initiative.view is a newer
            # baseline key; role sets saved before it existed omit it → re-add it here (so the Initiatives
            # section isn't hidden for those roles) WITHOUT re-adding any other intentionally-dropped baseline.
            if sanitized & _INITIATIVE_ACTIONS:
                sanitized = sanitized | {"initiative.view"}
            return sanitized
    return set(BASELINE) | set(DEFAULT_ELEVATED.get(role, set())) | set(AI_ACTIONS)


def effective(role, seat, custom=None, grants=None, revokes=None):
    """THE core: a member's actual permission set = the role's full set ∪ per-user grants − revokes,
    then the seat ceiling strips AI for a Power seat. owner/admin are always a Max seat."""
    role = norm_role(role)
    if role == "owner":
        return set(PERMISSION_KEYS)                       # the creator is immutable — always everything
    perms = role_full(role, custom)
    perms |= {p for p in (grants or []) if p in _PERM_SET}   # per-user grants (admin turns something ON)
    perms -= set(revokes or [])                             # per-user revokes (admin turns something OFF)
    is_max = norm_seat(seat) == SEAT_MAX or role in _ADMIN_ROLES
    # hard ceiling: AI exists only on a Max seat and can NEVER be granted to a Power seat.
    return {p for p in perms if (p not in AI_ACTIONS) or is_max}


def can(role, seat, perm, custom=None, grants=None, revokes=None):
    return perm in effective(role, seat, custom, grants, revokes)


# ── UI catalog + role matrix ─────────────────────────────────────────────────
def catalog_grouped():
    """Grouped by section, EACH permission carrying its tier — the editor shows `elevated` as toggles,
    lists `baseline` as always-included, and marks `ai` as seat-controlled."""
    out, seen = [], {}
    for (k, s, t, lbl) in _CATALOG:
        g = seen.get(s)
        if g is None:
            g = {"section": s, "permissions": []}
            seen[s] = g
            out.append(g)
        g["permissions"].append({"key": k, "label": lbl, "tier": t})
    return out


def role_full_display(role, custom=None):
    """The role's FULL permission set — what the editor loads as this role's toggle states."""
    return sorted(role_full(role, custom))


def effective_matrix(custom=None):
    """role → sorted FULL permission set (for the editor + roles overview). Includes custom roles."""
    custom = custom or {}
    roles = list(SYSTEM_ROLES) + [r for r in custom if r not in SYSTEM_ROLES]
    return {r: role_full_display(r, custom) for r in roles}


# ── HTTP adapter (thin; lazy imports) ────────────────────────────────────────
def _prod():
    import os
    return os.environ.get("ATMOS_ENV", "").strip().lower() in ("production", "prod")


def member_role_seat(user_id, workspace_id):
    """(role, seat) for a member. The workspace CREATOR (owner_id) is ALWAYS resolved as owner so a
    guard can never lock the creator out."""
    role, seat = None, SEAT_MAX
    try:
        from auth import store as _astore
        ws = _astore.get_workspace_by_id(workspace_id) or {}
        if user_id and str(ws.get("owner_id") or "") == str(user_id):
            role = "owner"
        else:
            m = _astore.get_membership(user_id, workspace_id) or {}
            role = m.get("role")
    except Exception:
        pass
    try:
        from billing import store as _bstore
        seat = _bstore.get_seat_type(user_id, workspace_id) or SEAT_MAX
    except Exception:
        pass
    return role, seat


def custom_perms(workspace_id):
    try:
        from auth import store as _astore
        return _astore.get_role_permissions(workspace_id) or {}
    except Exception:
        return {}


def member_overrides(user_id, workspace_id):
    """Per-user permission override: {grants:[...], revokes:[...]}. Empty when none set."""
    try:
        from auth import store as _astore
        return _astore.get_member_permissions(user_id, workspace_id) or {}
    except Exception:
        return {}


def effective_for_ctx(ctx):
    """The caller's effective permission set for the active workspace (for /api/iam/me + UI gating).
    Platform super-admin = everything."""
    from iam import core as _core
    if _core.is_platform_admin((ctx or {}).get("user")):
        return set(PERMISSION_KEYS)
    wid = (ctx or {}).get("workspace_id")
    if not wid:
        return set()
    role, seat = member_role_seat(ctx.get("user_id"), wid)
    ov = member_overrides(ctx.get("user_id"), wid)
    return effective(role, seat, custom_perms(wid), ov.get("grants"), ov.get("revokes"))


def require(perm):
    """FastAPI dependency: 401 if unauthenticated, 403 unless the caller holds `perm`. Platform
    super-admins pass. Fail-closed in production when there's no workspace; fail-open in dev so the
    single-user prototype is unchanged until enforcement is fully rolled out."""
    from fastapi import Request, HTTPException

    def _dep(request: Request):
        from auth import deps as _deps
        from iam import core as _core
        ctx = _deps.require_user(request)
        if _core.is_platform_admin(ctx.get("user")):
            return ctx
        wid = ctx.get("workspace_id")
        if not wid:
            if _prod():
                raise HTTPException(status_code=403, detail=f"forbidden: {perm} (no workspace)")
            return ctx
        role, seat = member_role_seat(ctx.get("user_id"), wid)
        ov = member_overrides(ctx.get("user_id"), wid)
        if not can(role, seat, perm, custom_perms(wid), ov.get("grants"), ov.get("revokes")):
            raise HTTPException(status_code=403, detail=f"forbidden: {perm}")
        return ctx

    return _dep
