"""iam/authz.py — the tenant-isolation authorization CORE (see TENANT_ISOLATION_PLAN.md).

THE model, in one line:

    effective(user) = role_permissions(role, custom) ∩ seat_capabilities(seat)

- **Seat** is the hard BILLING ceiling (Layer 1): a Power seat can NEVER hold an AI permission, and no
  role grant can buy it back. This is the AWS "permission boundary".
- **Role** is admin-customizable within that ceiling (Layer 2): the 5 system roles have sensible defaults;
  the Admin can override a role's permissions AND create CUSTOM NAMED roles (extra keys in the workspace's
  `role_permissions` JSON — schemaless, so it just works).
- **Admin = the workspace creator = owner** — the top principal, ALWAYS a Max seat, holds EVERY permission
  (incl. billing). A *delegated* admin (role='admin') is Max + everything EXCEPT billing.

This module is PURE + side-effect-free (like iam/core.py): the catalog + `effective`/`can` take explicit
role/seat/custom values — no `request`, no DB, no contextvar. The thin HTTP adapter `require(perm)` (bottom)
lazily reads the request context; nothing is enforced until a route opts in by adding the dependency.
"""

# ── Layer 1: seats (the billing ceiling) ─────────────────────────────────────
SEAT_MAX = "chat"      # "Max seat" — full AI
SEAT_POWER = "power"   # data only, NO AI
_ADMIN_ROLES = ("owner", "admin")   # top principals — always treated as a Max seat


def norm_seat(seat):
    s = str(seat or "").strip().lower()
    if s in ("power",):
        return SEAT_POWER
    # unset / 'chat' / 'max' → Max (matches the app's existing default: a member without an explicit
    # seat is treated as chat/Max, so this is behavior-preserving until an Admin assigns a Power seat).
    return SEAT_MAX


def norm_role(role):
    r = str(role or "").strip().lower()
    if r == "member":       # legacy
        return "engineer"
    return r or "viewer"


# ── Layer 2: the permission catalog (section + action granularity) ───────────
# Each row: (key, section, ai, label, manager, engineer, viewer).
#   ai=True     → AI permission → requires a Max seat (Power seat can NEVER hold it).
#   m/e/v bools → the DEFAULT grant for manager/engineer/viewer. owner=ALL, admin=ALL−{billing.manage}.
_CATALOG = [
    # key,                        section,        ai,    label,                                 M,     E,     V
    ("chat.use",                  "AI Chat",      True,  "Use AI chat / agent / web / research", True,  True,  False),
    ("investigation.run",         "AI Chat",      True,  "Run root-cause investigations",        True,  True,  False),
    ("dashboard.view",            "Dashboard",    False, "View the dashboard",                   True,  True,  True),
    ("mytasks.view_own",          "My Tasks",     False, "View your own task queue",             True,  True,  True),
    ("inbox.view_own",            "Inbox",        False, "View your own inbox",                  True,  True,  True),
    ("products.view",             "Products",     False, "View product details",                True,  True,  True),
    ("products.edit",             "Products",     False, "Edit products + New product",          False, False, False),
    ("initiative.create",         "Initiatives",  False, "Create an initiative",                 True,  True,  True),
    ("initiative.edit_own",       "Initiatives",  False, "Edit initiatives you own/report",      True,  True,  True),
    ("initiative.edit_any",       "Initiatives",  False, "Edit ANY initiative (override)",       False, False, False),
    ("initiative.task_update",    "Initiatives",  False, "Update your assigned task status",     True,  True,  True),
    ("initiative.measure_act",    "Initiatives",  False, "Take Measure actions (owner/reporter)", False, False, False),
    ("launch.view",               "Launches",     False, "View launch tracking",                 True,  True,  True),
    ("launch.take_reading",       "Launches",     False, "Take a launch reading (owner/reporter)", False, False, False),
    ("livechat.use",              "Live Chat",    False, "Use live chat (public + own private)",  True,  True,  True),
    ("livechat.manage_channels",  "Live Chat",    False, "Create/delete channels",               False, False, False),
    ("pages.use",                 "Pages",        False, "Create/view/edit pages per permission", True,  True,  True),
    ("calendar.use",              "Calendar",     False, "Use the calendar (busy = type only)",   True,  True,  True),
    ("data.view",                 "Data",         False, "Browse the KG data / graph",           True,  True,  True),
    ("data.add_node",             "Data",         False, "Add a new node",                       False, False, False),
    ("reports.view",              "Reports",      False, "View any initiative's report",         True,  True,  True),
    ("reports.update",            "Reports",      False, "Update a report (admin/owner/reporter)", False, False, False),
    ("team.view_members",         "Team",         False, "See the member list (names only)",     True,  True,  True),
    ("team.manage",               "Team",         False, "Invite / remove / seat / role",        False, False, False),
    ("activity.view",             "Activity",     False, "See public workspace events (+ own)",   True,  True,  True),
    ("integrations.manage",       "Integrations", False, "Connect / sync / test / disconnect / purge", False, False, False),
    ("brain.run",                 "Integrations", False, "Run the AI Brain manually",            False, False, False),
    ("storage.view_all",          "Storage",      False, "See all members' files + who uploaded", False, False, False),
    ("storage.view_own",          "Storage",      False, "See your own upload usage only",       True,  True,  True),
    ("billing.view_own",          "Billing",      False, "See your own seat",                    True,  True,  True),
    ("billing.manage",            "Billing",      False, "Manage plan / payment",                False, False, False),
    ("workspace.settings",        "Settings",     False, "Workspace settings / roles / invites",  False, False, False),
    ("settings.personal",         "Settings",     False, "Your own personal settings",           True,  True,  True),
    ("help.view",                 "Help",         False, "Help & docs",                          True,  True,  True),
]

PERMISSIONS = [
    {"key": k, "section": s, "ai": ai, "label": lbl} for (k, s, ai, lbl, _m, _e, _v) in _CATALOG
]
PERMISSION_KEYS = [row[0] for row in _CATALOG]
_PERM_SET = frozenset(PERMISSION_KEYS)
AI_ACTIONS = frozenset(k for (k, _s, ai, *_r) in _CATALOG if ai)

# System roles (owner = creator = the immutable top). Assignable = everything except owner.
SYSTEM_ROLES = ["owner", "admin", "manager", "engineer", "viewer"]
ASSIGNABLE_ROLES = ["admin", "manager", "engineer", "viewer"]

# Default permission grants per role. owner = ALL; admin = ALL − billing.manage (delegated admin).
DEFAULT_MATRIX = {
    "owner": set(PERMISSION_KEYS),
    "admin": set(PERMISSION_KEYS) - {"billing.manage"},
    "manager": {k for (k, _s, _ai, _l, m, _e, _v) in _CATALOG if m},
    "engineer": {k for (k, _s, _ai, _l, _m, e, _v) in _CATALOG if e},
    "viewer": {k for (k, _s, _ai, _l, _m, _e, v) in _CATALOG if v},
}


# ── The core primitives ──────────────────────────────────────────────────────
def seat_allows(seat, perm):
    """The billing CEILING: a Power seat can never hold an AI permission; a Max seat allows everything."""
    if perm in AI_ACTIONS:
        return norm_seat(seat) == SEAT_MAX
    return True


def seat_capabilities(seat):
    """The set of permissions the seat allows AT MOST (before role narrows it)."""
    if norm_seat(seat) == SEAT_MAX:
        return set(PERMISSION_KEYS)
    return set(PERMISSION_KEYS) - AI_ACTIONS


def role_permissions(role, custom=None):
    """Permissions a role grants BEFORE the seat ceiling. `custom` = the workspace's
    role→[perm keys] map (owner-authored overrides AND custom NAMED roles). owner is immutable = ALL."""
    role = norm_role(role)
    if role == "owner":
        return set(PERMISSION_KEYS)
    custom = custom or {}
    if isinstance(custom.get(role), list):          # override of a system role OR a custom named role
        return {p for p in custom[role] if p in _PERM_SET}
    if role in DEFAULT_MATRIX:
        return set(DEFAULT_MATRIX[role])
    return set(DEFAULT_MATRIX["viewer"])            # unknown custom role with no stored perms → minimal


def effective(role, seat, custom=None):
    """THE core: a user's ACTUAL permissions = role grants ∩ seat ceiling.
    owner/admin are always a Max seat (the creator + delegated admins are never seat-limited)."""
    role = norm_role(role)
    if role in _ADMIN_ROLES:
        seat = SEAT_MAX
    perms = role_permissions(role, custom)
    return {p for p in perms if seat_allows(seat, p)}


def can(role, seat, perm, custom=None):
    """Can a (role, seat) do `perm`? The single question every guard asks."""
    return perm in effective(role, seat, custom)


# ── UI catalog (for the admin permission editor) ─────────────────────────────
def catalog_grouped():
    """The permission catalog grouped by section, with the ai flag + default grants — drives the
    frontend permission-selection grid."""
    out = []
    seen = {}
    for (k, s, ai, lbl, m, e, v) in _CATALOG:
        grp = seen.get(s)
        if grp is None:
            grp = {"section": s, "permissions": []}
            seen[s] = grp
            out.append(grp)
        grp["permissions"].append({
            "key": k, "label": lbl, "ai": ai,
            "defaults": {"owner": True, "admin": k != "billing.manage",
                         "manager": m, "engineer": e, "viewer": v},
        })
    return out


def effective_matrix(custom=None):
    """role → sorted[perm keys] for every system + custom role (pre-seat). For the Team → Roles view."""
    custom = custom or {}
    roles = list(SYSTEM_ROLES) + [r for r in custom if r not in SYSTEM_ROLES]
    return {r: sorted(role_permissions(r, custom)) for r in roles}


# ── HTTP adapter: the FastAPI guard (thin; lazy imports to avoid cycles) ─────
def _prod():
    import os
    return os.environ.get("ATMOS_ENV", "").strip().lower() in ("production", "prod")


def member_role_seat(user_id, workspace_id):
    """Resolve a member's (role, seat) in a workspace. Missing membership → (None, power) so a
    non-member is minimal; the AuthMiddleware already blocks non-members from workspace data."""
    role, seat = None, SEAT_MAX
    try:
        from auth import store as _astore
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


def effective_for_ctx(ctx):
    """The caller's effective permission set for the active workspace (for /api/iam/me + UI gating).
    Platform super-admin = every permission (god-mode)."""
    from iam import core as _core
    if _core.is_platform_admin((ctx or {}).get("user")):
        return set(PERMISSION_KEYS)
    wid = (ctx or {}).get("workspace_id")
    if not wid:
        return set()
    role, seat = member_role_seat(ctx.get("user_id"), wid)
    return effective(role, seat, custom_perms(wid))


def require(perm):
    """FastAPI dependency: 401 if unauthenticated, 403 unless the caller holds `perm`. Platform
    super-admins pass (god-mode). Fail-closed in production when there is no workspace context;
    fail-open in dev so the single-user prototype is unchanged until enforcement is fully rolled out."""
    from fastapi import Request, HTTPException

    def _dep(request: Request):
        from auth import deps as _deps
        from iam import core as _core
        ctx = _deps.require_user(request)          # 401 if no session
        if _core.is_platform_admin(ctx.get("user")):
            return ctx
        wid = ctx.get("workspace_id")
        if not wid:
            if _prod():
                raise HTTPException(status_code=403, detail=f"forbidden: {perm} (no workspace)")
            return ctx
        role, seat = member_role_seat(ctx.get("user_id"), wid)
        if not can(role, seat, perm, custom_perms(wid)):
            raise HTTPException(status_code=403, detail=f"forbidden: {perm}")
        return ctx

    return _dep
