"""Session resolution + FastAPI dependencies.

`resolve(token)` turns a session cookie into a request context: the user row, the session row,
and the active workspace's DB names. The ASGI middleware calls this once per request, sets the
DB-routing contextvars, and stashes the context on `request.state.auth`; route handlers read it
via the `require_user` / `optional_user` dependencies.

A tiny workspace cache (id → db names; immutable after create) avoids a DB hit per request.
"""
from fastapi import Request, HTTPException

from . import store
from . import working_hours as _wh

# workspace_id -> (db_name, kg_db_name). Workspaces never change DB names after creation.
_WS_CACHE = {}


def invalidate_workspace(workspace_id):
    _WS_CACHE.pop(workspace_id, None)


def _ws_db_names(workspace_id):
    if not workspace_id:
        return None, None
    hit = _WS_CACHE.get(workspace_id)
    if hit:
        return hit
    ws = store.get_workspace_by_id(workspace_id)
    if not ws:
        return None, None
    names = (ws.get("db_name"), ws.get("kg_db_name"))
    _WS_CACHE[workspace_id] = names
    return names


def resolve(token):
    """Return the request auth context dict, or None if the session is invalid/expired."""
    session = store.get_session_by_token(token)
    if not session:
        return None
    user = store.get_user_by_id(session.get("user_id"))
    if not user:
        # orphaned session (user deleted) — clean it up
        store.delete_session(token)
        return None
    # Platform ban/suspension is enforced at the gate: a banned (or actively-suspended) account's
    # session is rejected everywhere, immediately. An expired suspension auto-clears (treated active).
    status = user.get("status") or "active"
    if status == "banned":
        return None
    if status == "suspended":
        import time as _t
        until = user.get("suspended_until")
        suspended = True
        try:
            if until and float(until) < _t.time():
                suspended = False
        except Exception:
            suspended = True
        if suspended:
            return None
    workspace_id = session.get("workspace_id")
    db_name, kg_db_name = _ws_db_names(workspace_id)
    if workspace_id and not db_name:
        # the active workspace was deleted out from under the session — drop it
        store.set_session_workspace(token, None)
        workspace_id, db_name, kg_db_name = None, None, None
    elif workspace_id and not store.get_membership(user.get("id"), workspace_id):
        # the user's membership was revoked (or never held) — NEVER bind a workspace DB the caller
        # isn't a current member of. This is the load-bearing isolation check: data routing trusts
        # only this, so re-verify membership on every request, not just at switch time.
        store.set_session_workspace(token, None)
        workspace_id, db_name, kg_db_name = None, None, None
    return {
        "token": token,
        "user": _public_user(user),
        "user_id": user.get("id"),
        "session": session,
        "workspace_id": workspace_id,
        "db_name": db_name,
        "kg_db_name": kg_db_name,
    }


def _public_user(user):
    """Strip the password hash + internal fields before anything user-facing."""
    return {
        "id": user.get("id"),
        "email": user.get("email"),
        "name": user.get("name"),
        "avatar": user.get("avatar"),            # cartoon-avatar id (e.g. 'a42') or None
        "title": user.get("title") or "",        # self-described role/job title (profile)
        "bio": user.get("bio") or "",            # short about line (profile)
        # Working days + hours. `effective` never returns None, so the Settings pane and the calendar
        # always have a schedule to render and can never disagree about what "unset" means.
        "working_hours": _wh.effective(_wh.parse(user.get("working_hours"))),
        "onboarded": bool(user.get("onboarded")),  # completed the post-plan profile-setup step?
        # Invite-only access: has this email redeemed a single-use access code? Set once, permanently.
        # Until true, the product gate shows the "enter your access code" step (see AppShell CodeVerify).
        "code_verified": bool(user.get("code_verified")),
        "email_verified": bool(user.get("email_verified")),
        "has_password": bool(user.get("password_hash")),  # False for a Google-only account
        "auth_provider": user.get("auth_provider") or ("password" if user.get("password_hash") else None),
        "created_at": user.get("created_at"),
        "last_login_at": user.get("last_login_at"),
        # platform-admin identity (drives in-app god-mode + admin UI). Rides on the ctx user via the
        # AuthMiddleware → active_user() → _me(), so any endpoint can check iam.core.is_platform_admin(_me())
        # with NO extra query. Only super_admin gets DATA god-mode (decided in iam.core).
        "is_admin": bool(user.get("is_admin")),
        "admin_role": user.get("admin_role") or None,
    }


# ── FastAPI dependencies ─────────────────────────────────────────────────────
def get_auth(request: Request):
    """The auth context the middleware put on request.state (or None)."""
    return getattr(request.state, "auth", None)


def require_user(request: Request):
    """401 unless a valid session is present."""
    ctx = get_auth(request)
    if not ctx:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return ctx


def optional_user(request: Request):
    return get_auth(request)
