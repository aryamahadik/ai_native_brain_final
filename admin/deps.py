"""The platform-admin gate — FastAPI dependencies over the existing session context.

The admin portal reuses the normal auth (login → opaque session cookie). These dependencies sit on
top: they read the request's auth context (set by auth.middleware), load the live user row, and
confirm the user is a PLATFORM ADMIN (`users.is_admin` true, OR a verified email in
ADMIN_BOOTSTRAP_EMAILS — the break-glass bootstrap path). The returned `admin` dict carries the
admin_role + resolved permissions so handlers can `require_perm("delete_users")` cheaply.

Suspended/banned admins are refused. Everything fails closed.
"""
import os

from fastapi import Request, HTTPException

from auth import deps as auth_deps, store as auth_store
from . import roles as admin_roles


def _truthy(v):
    """Coerce a persisted flag that may be a real bool OR the string 'true'/'false'.
    Shared shape with admin/store._truthy; kept local so the gate has no import cycle."""
    if isinstance(v, str):
        return v.strip().lower() in ("true", "1", "yes", "on")
    return bool(v)


def _bootstrap_emails():
    raw = os.environ.get("ADMIN_BOOTSTRAP_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def resolve_admin(ctx):
    """Turn an auth context into an admin context, or None if the caller is not a platform admin."""
    if not ctx or not ctx.get("user_id"):
        return None
    user = auth_store.get_user_by_id(ctx["user_id"])
    if not user:
        return None
    # A banned/suspended account can never be an admin.
    if (user.get("status") or "active") in ("banned", "suspended"):
        return None
    email = (user.get("email") or "").strip().lower()
    # `_truthy`, NOT `bool()`. `admin/schema.py` declares `users.is_admin` as a STRING property (it
    # is indexed, and every indexed property there is created STRING), so ArcadeDB persists the
    # boolean as the text 'true'/'false'. `bool('false')` is True — which made REVOKING platform
    # admin access a silent no-op: `set_admin(is_admin=False)` wrote 'false' and this gate kept
    # admitting them. Verified directly against the live DB before fixing.
    is_flag_admin = _truthy(user.get("is_admin"))
    is_bootstrap = bool(email and email in _bootstrap_emails() and user.get("email_verified"))
    if not (is_flag_admin or is_bootstrap):
        return None
    role = admin_roles.normalize_role(user.get("admin_role") or ("super_admin" if is_bootstrap else "support"))
    if is_bootstrap:
        role = "super_admin"   # the break-glass owner is always super_admin
    return {
        "id": user.get("id"),
        "name": user.get("name"),
        "email": user.get("email"),
        "admin_role": role,
        "permissions": admin_roles.permissions_for(role) if role != "super_admin"
        else list(admin_roles.ADMIN_PERMISSION_KEYS),
        "is_bootstrap": is_bootstrap,
        "user": auth_deps._public_user(user),
        "token": ctx.get("token"),
        "session": ctx.get("session"),
    }


def require_admin(request: Request):
    """401 if no session; 403 if the session's user is not a platform admin."""
    ctx = auth_deps.get_auth(request)
    if not ctx:
        raise HTTPException(status_code=401, detail="Not authenticated")
    admin = resolve_admin(ctx)
    if not admin:
        raise HTTPException(status_code=403, detail="Admin access required")
    return admin


def require_perm(permission):
    """Dependency factory: 403 unless the admin holds `permission`."""
    def _dep(request: Request):
        admin = require_admin(request)
        if not admin_roles.can(admin["admin_role"], permission):
            raise HTTPException(status_code=403, detail=f"Missing permission: {permission}")
        return admin
    return _dep


def client_meta(request: Request):
    ip = request.client.host if request.client else None
    ua = request.headers.get("user-agent")
    return ip, ua
