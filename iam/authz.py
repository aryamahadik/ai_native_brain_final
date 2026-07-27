"""iam/authz.py — the tenant-isolation authorization CORE (see TENANT_ISOLATION_PLAN.md).

PER-USER permissions (NO roles). Each member of a workspace holds an explicit permission set that the
workspace OWNER assigns directly — there is no owner/admin/manager/engineer/viewer role layer. Three
tiers describe what a permission IS, not who gets it:

  • BASELINE  — basic view/use rights. A brand-new member starts with these ON; the owner can toggle any
                OFF for a specific person (which hides that section from them in the UI).
  • AI        — chat.use + investigation.run. A SEAT capability: only a Max seat can hold them; a Power
                seat NEVER (the hard billing ceiling — no per-user grant can buy it back).
  • ELEVATED  — the manage/admin capabilities (edit products, integrations, run brain, manage team,
                storage-all, workspace settings, billing, edit-any-initiative, …). OFF by default; the
                owner turns them on per person.

    effective(member) = the owner-assigned permission set (legacy default = DEFAULT_MEMBER_PERMS),
                        then AI is stripped unless the member is on a Max seat.

The OWNER (workspace creator) always holds every permission and can never be locked out. A platform
super-admin holds everything everywhere. Pure + side-effect-free; the thin HTTP guard `require(perm)`
is at the bottom.
"""

# ── Seats (the billing ceiling) ──────────────────────────────────────────────
SEAT_MAX = "chat"      # "Max seat" — full AI
SEAT_POWER = "power"   # data only, NO AI


def norm_seat(seat):
    s = str(seat or "").strip().lower()
    if s == "power":
        return SEAT_POWER
    return SEAT_MAX      # unset / 'chat' / 'max' → Max (matches the app default; only a Power seat restricts)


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
    ("team.manage",              "Team",         "elevated", "Invite / remove / seat / permissions"),
    ("activity.view",            "Activity",     "baseline", "See public workspace activity"),
    ("integrations.manage",      "Integrations", "elevated", "Connect / sync / disconnect / purge"),
    ("brain.run",                "Integrations", "elevated", "Run the AI Brain manually"),
    # Codebase access is deliberately separate from the GitHub integration permission.  A connected
    # GitHub token is powerful: a member may be allowed to use an already-approved repository for a
    # technical task, without being allowed to choose a different repository for the whole workspace.
    # The latter is an elevated workspace decision; the former is an AI action and therefore obeys the
    # Max-seat ceiling just like Chat and Investigations.
    ("codebase.analyze",          "Codebase",     "ai",       "Analyze approved or user-provided codebases"),
    ("codebase.manage",           "Codebase",     "elevated", "Choose the GitHub repo for technical task analysis"),
    ("storage.view_all",         "Storage",      "elevated", "See all members' files + who uploaded"),
    ("storage.view_own",         "Storage",      "baseline", "See your own upload usage"),
    ("billing.view_own",         "Billing",      "baseline", "See your own seat"),
    ("billing.manage",           "Billing",      "elevated", "Manage plan / payment"),
    ("workspace.settings",       "Settings",     "elevated", "Workspace settings / members / invites"),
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
# any initiative capability implies being able to VIEW initiatives (kept in sanitize())
_INITIATIVE_ACTIONS = frozenset({"initiative.create", "initiative.edit_own", "initiative.task_update",
                                 "initiative.edit_any", "initiative.measure_act"})

# PROTECTED — a member's own-account rights that can NEVER be revoked (not even by the owner). Personal
# settings is where a member manages their profile and SIGNS OUT, so it must always be reachable —
# otherwise disabling it would trap the user with no way to leave. Kept in sanitize() so it's always
# present in every stored/effective set; the editor shows these toggles locked-on.
PROTECTED = frozenset({"settings.personal"})

# The default permission set for a brand-new member the owner hasn't configured yet: the basic rights
# PLUS AI (AI is kept only if they're on a Max seat — the seat ceiling strips it on a Power seat). So a
# fresh Max member can chat out of the box; a fresh Power member gets basic rights only.
DEFAULT_MEMBER_PERMS = frozenset(BASELINE | AI_ACTIONS)


# ── Core primitives (pure) ────────────────────────────────────────────────────
def seat_allows(seat, perm):
    """The billing ceiling: a Power seat can never hold an AI permission; a Max seat allows everything."""
    if perm in AI_ACTIONS:
        return norm_seat(seat) == SEAT_MAX
    return True


def apply_seat_ceiling(perms, seat):
    """Strip AI permissions unless the seat is a Max seat (the hard billing ceiling)."""
    is_max = norm_seat(seat) == SEAT_MAX
    return {p for p in perms if (p not in AI_ACTIONS) or is_max}


def sanitize(perms):
    """Keep only known catalog keys, then force the invariant rights: a member with ANY initiative
    capability also gets initiative.view (you can't act on what you can't see), and the PROTECTED
    own-account rights (personal settings + logout) are ALWAYS present — they can never be revoked."""
    s = {p for p in (perms or []) if p in _PERM_SET}
    if s & _INITIATIVE_ACTIONS:
        s = s | {"initiative.view"}
    return s | set(PROTECTED)


# ── Per-workspace member lookups (lazy imports; owner-aware) ──────────────────
def is_workspace_owner(user_id, workspace_id):
    """The workspace CREATOR (owner_id) — always holds every permission, can never be locked out."""
    try:
        from auth import store as _astore
        ws = _astore.get_workspace_by_id(workspace_id) or {}
        return bool(user_id) and str(ws.get("owner_id") or "") == str(user_id)
    except Exception:
        return False


def member_seat(user_id, workspace_id):
    """'chat' (Max) | 'power'. Unset → Max (the app default; only a Power seat restricts AI)."""
    try:
        from billing import store as _bstore
        return _bstore.get_seat_type(user_id, workspace_id) or SEAT_MAX
    except Exception:
        return SEAT_MAX


def _member_perm_record(user_id, workspace_id):
    try:
        from auth import store as _astore
        return _astore.get_member_permissions(user_id, workspace_id) or {}
    except Exception:
        return {}


def member_permission_set(user_id, workspace_id):
    """The explicit permission set the OWNER assigned this member. Owner = everything. A member the owner
    has never configured only applies to a legacy row with no stored snapshot; it receives the compatible
    default rights. The owner toggles from there (including turning basic rights OFF per person)."""
    if is_workspace_owner(user_id, workspace_id):
        return set(PERMISSION_KEYS)
    rec = _member_perm_record(user_id, workspace_id)
    raw = rec.get("perms") if isinstance(rec, dict) else None
    if isinstance(raw, list):
        return sanitize(raw)                # exactly what the owner configured (may drop baseline rights)
    return set(DEFAULT_MEMBER_PERMS)        # never configured → basic rights on


def effective_for_member(user_id, workspace_id):
    """A member's ACTUAL permission set for gating + guards: their assigned set under the seat ceiling.
    Owner (creator) = everything."""
    if is_workspace_owner(user_id, workspace_id):
        return set(PERMISSION_KEYS)
    return apply_seat_ceiling(member_permission_set(user_id, workspace_id), member_seat(user_id, workspace_id))


def effective_preview(perms, seat):
    """Preview an explicit toggle set under the seat ceiling — the editor's 'effective' display."""
    return apply_seat_ceiling(sanitize(perms), seat)


def can_member(user_id, workspace_id, perm):
    return perm in effective_for_member(user_id, workspace_id)


# ── UI catalog ───────────────────────────────────────────────────────────────
def catalog_grouped():
    """Grouped by section, EACH permission carrying its tier — the editor renders every permission as a
    toggle; `baseline` shows a `default` tag (on by default), `ai` shows a Max-seat tag."""
    out, seen = [], {}
    for (k, s, t, lbl) in _CATALOG:
        g = seen.get(s)
        if g is None:
            g = {"section": s, "permissions": []}
            seen[s] = g
            out.append(g)
        g["permissions"].append({"key": k, "label": lbl, "tier": t, "protected": k in PROTECTED})
    return out


# ── HTTP adapter (thin; lazy imports) ────────────────────────────────────────
def _prod():
    # Fail closed: treat the instance as production if EITHER canonical env var says so (mirrors
    # auth/email.py::_is_production). ATMOS_ENV is the project-wide production flag; ENV is the legacy
    # one. A real deploy that sets only ENV (or forgets ATMOS_ENV) must NOT let the no-workspace branch
    # of require() silently fail OPEN and skip the permission check.
    import os
    return (os.environ.get("ATMOS_ENV", "").strip().lower() in ("production", "prod")
            or os.environ.get("ENV", "").strip().lower() in ("production", "prod"))


def effective_for_ctx(ctx):
    """The caller's effective permission set for the active workspace (for /api/iam/me + UI gating).
    Platform super-admin = everything."""
    from iam import core as _core
    if _core.is_platform_admin((ctx or {}).get("user")):
        return set(PERMISSION_KEYS)
    wid = (ctx or {}).get("workspace_id")
    if not wid:
        return set()
    return effective_for_member(ctx.get("user_id"), wid)


def require_any(*perms):
    """`require()` for a set of ALTERNATIVES: the caller needs any ONE of `perms`.

    Exists because a capability can legitimately be reachable by more than one grant. Measure
    actions are the case that forced it: the catalog defines `initiative.measure_act` ("Take
    Measure actions on any initiative") and the Engineer preset GRANTS it, but every measure
    endpoint checked only `launch.take_reading` — so the key was checked by zero endpoints and the
    preset promised an ability the backend refused. Same semantics as `require` otherwise: platform
    super-admins and the workspace owner pass, and the dev fail-open is unchanged.
    """
    from fastapi import Request, HTTPException

    if not perms:
        raise ValueError("require_any needs at least one permission")

    def _dep(request: Request):
        from auth import deps as _deps
        from iam import core as _core
        ctx = _deps.require_user(request)
        if _core.is_platform_admin(ctx.get("user")):
            return ctx
        wid = ctx.get("workspace_id")
        if not wid:
            if _prod():
                raise HTTPException(status_code=403,
                                    detail=f"forbidden: {perms[0]} (no workspace)")
            return ctx
        if not any(can_member(ctx.get("user_id"), wid, p) for p in perms):
            # Name every acceptable grant — a 403 that lists one of several alternatives sends the
            # operator off to grant the wrong permission.
            raise HTTPException(status_code=403,
                                detail=f"forbidden: {' or '.join(perms)}")
        return ctx

    return _dep


def require(perm):
    """FastAPI dependency: 401 if unauthenticated, 403 unless the caller holds `perm`. Platform
    super-admins + the workspace owner pass. Fail-closed in production when there's no workspace;
    fail-open in dev so the single-user prototype is unchanged until enforcement is fully rolled out."""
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
        if not can_member(ctx.get("user_id"), wid, perm):
            raise HTTPException(status_code=403, detail=f"forbidden: {perm}")
        return ctx

    return _dep
