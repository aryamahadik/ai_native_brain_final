"""Central IAM decision layer — pure, side-effect-free authorization predicates.

Each function takes EXPLICIT actor + resource dicts (no `request`, no contextvar read) so it is safe to call
from sync FastAPI handlers, the initiatives/act stores, AND subprocesses. The HTTP adapters (reading the
request's auth context + raising 403) live in the callers.

PRECEDENCE (first match wins):
  1. platform super-admin       -> ALLOW everything, in any workspace (god-mode)
  2. not a current ws member    -> DENY (enforced by the caller / AuthMiddleware, not here)
  3. workspace owner            -> ALLOW in-workspace resource ops
  4. workspace-role permission  -> ALLOW (auth.roles.can)
  5. resource reporter / owner  -> ALLOW (the resource-level rule)
  6. else                       -> DENY

One deliberate inversion: for OWNER-REASSIGN and REPORTER-CHANGE the resource **reporter** (and a platform
super-admin) OUTRANK the workspace owner + role permissions — so the "reporter is fixed, only the reporter
reassigns ownership" contract holds for every non-admin, exactly as designed.
"""


def _norm(s):
    return str(s or "").strip().lower()


def _pid(person):
    """The id of a person object ({id,name,...}) or ''."""
    return str((person or {}).get("id") or "") if isinstance(person, dict) else ""


def is_platform_admin(actor):
    """A platform SUPER-ADMIN — full data god-mode across every workspace. ONLY super_admin qualifies; lesser
    admin roles (admin/billing/support/analyst/read_only) manage the /api/admin portal but do NOT get in-app
    data god-mode. `actor` = the public-user dict (carries is_admin + admin_role, added to _public_user)."""
    a = actor or {}
    return bool(a.get("is_admin")) and _norm(a.get("admin_role")) == "super_admin"


def reporter_id(resource):
    """The initiative's fixed reporter id. Legacy docs (no reporter) fall back to owner (== the creator)."""
    r = resource or {}
    rep = r.get("reporter") if isinstance(r.get("reporter"), dict) else (r.get("owner") if isinstance(r.get("owner"), dict) else {})
    return _pid(rep)


def is_reporter(actor_id, resource):
    aid = str(actor_id or "")
    return bool(aid) and aid == reporter_id(resource)


def is_owner(actor_id, resource):
    aid = str(actor_id or "")
    return bool(aid) and aid == _pid((resource or {}).get("owner"))


# ── initiative-level decisions ────────────────────────────────────────────────
def can_reassign_owner(actor, resource):
    """Reassign the initiative's owner: the current OWNER, the fixed REPORTER, or a platform super-admin
    (god-mode). The owner may hand off ownership; the reporter (creator) always retains control; admin overrides.
    Any workspace member who is none of these cannot. (The reporter stays FIXED — see can_change_reporter.)"""
    aid = (actor or {}).get("id")
    return is_platform_admin(actor) or is_reporter(aid, resource) or is_owner(aid, resource)


def can_change_reporter(actor, resource):
    """Change the FIXED reporter: platform super-admin ONLY (god-mode)."""
    return is_platform_admin(actor)


def can_delete_initiative(actor, resource):
    """Delete an initiative: its owner, its reporter, or a platform super-admin."""
    aid = (actor or {}).get("id")
    return is_platform_admin(actor) or is_owner(aid, resource) or is_reporter(aid, resource)
