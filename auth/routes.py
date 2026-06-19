"""/api/auth/* + /api/workspaces* endpoints.

Security posture: Argon2id passwords; opaque httpOnly session cookie (hash-at-rest); single-use
time-boxed reset/email-change tokens (hash-at-rest); generic no-enumeration responses on
login/forgot; all sessions revoked on password reset/change; rate-limited login + forgot. No
secret is ever logged or returned (the dev reset link is the only exception, and only when no
mailer is configured).
"""
from fastapi import APIRouter, Request, Depends
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel

from . import store
from . import security as sec
from . import email as mailer
from . import workspaces as ws
from . import roles as roles_mod
from . import deps
from . import google as goog

try:
    import activity as _activity   # per-workspace activity log (best-effort; never breaks a route)
except Exception:                  # pragma: no cover
    _activity = None

router = APIRouter()

import os as _os
import threading as _threading

# Per-account lock: serializes an account's concurrent workspace-create / member-join so the
# count-then-write can't race past a plan limit (TOCTOU). Single-process server (uvicorn) → an
# in-process lock is sufficient; a multi-worker deploy would swap this for a shared lock.
_acct_locks = {}
_acct_locks_guard = _threading.Lock()


def _acct_lock(key):
    with _acct_locks_guard:
        lk = _acct_locks.get(key)
        if lk is None:
            lk = _acct_locks[key] = _threading.Lock()
        return lk


def _billing_on():
    return _os.environ.get("BILLING_ENABLED", "1") == "1"


def _act(action, **kw):
    if _activity is None:
        return
    try:
        _activity.record(action, **kw)
    except Exception:
        pass


def _ws_db(workspace_id):
    """The atmos-equivalent DB name for a workspace, so an event can be logged into ITS OWN log
    (e.g. 'workspace created' should land in the brand-new workspace, not the one that was active)."""
    try:
        row = store.get_workspace_by_id(workspace_id) if workspace_id else None
        return (row or {}).get("db_name")
    except Exception:
        return None


def _member_name(user_id):
    try:
        u = store.get_user_by_id(user_id) or {}
        return u.get("name") or u.get("email") or "a member"
    except Exception:
        return "a member"

GENERIC_LOGIN_ERR = "Invalid email or password."


# ── request models ───────────────────────────────────────────────────────────
class SignupReq(BaseModel):
    email: str
    password: str
    name: str | None = None


class LoginReq(BaseModel):
    email: str
    password: str


class ForgotReq(BaseModel):
    email: str


class ResetReq(BaseModel):
    token: str
    password: str


class ChangePasswordReq(BaseModel):
    current_password: str
    new_password: str


class EmailChangeReq(BaseModel):
    new_email: str
    current_password: str


class ConfirmEmailReq(BaseModel):
    token: str


class CreateWsReq(BaseModel):
    name: str
    logo: str | None = None


class JoinWsReq(BaseModel):
    invite_code: str | None = None
    slug: str | None = None


class SwitchWsReq(BaseModel):
    workspace_id: str


class RoleReq(BaseModel):
    role: str


class PermsReq(BaseModel):
    permissions: dict   # {permission_key: bool}


class ProfileReq(BaseModel):
    name: str | None = None
    avatar: str | None = None


class DeleteAccountReq(BaseModel):
    password: str


class WsUpdateReq(BaseModel):
    name: str | None = None
    description: str | None = None
    logo: str | None = None


# ── helpers ──────────────────────────────────────────────────────────────────
def _client(request: Request):
    ip = request.client.host if request.client else None
    ua = request.headers.get("user-agent")
    return ip, ua


def _default_workspace_id(user_id):
    mems = store.list_memberships(user_id)
    return mems[0][1]["id"] if mems else None


def _session_payload(user_id, active_workspace_id):
    mems = store.list_memberships(user_id)
    workspaces = [ws.serialize(w, m, active_workspace_id, include_invite=True) for m, w in mems]
    user = deps._public_user(store.get_user_by_id(user_id))
    payload = {"user": user, "workspaces": workspaces, "active_workspace_id": active_workspace_id}
    # Plan + entitlements (drives the plan picker, usage UI, and limit prompts). Best-effort: a
    # billing hiccup must never break auth/session resolution.
    try:
        from billing import entitlements as _bent
        payload["billing"] = _bent.entitlements_payload(user_id)
    except Exception as _e:
        payload["billing"] = {"enabled": False}
    return payload


def _ok(payload, token=None):
    resp = JSONResponse(payload)
    if token:
        sec.set_session_cookie(resp, token)
    return resp


def _err(status, detail):
    return JSONResponse({"detail": detail}, status_code=status)


# ── auth ─────────────────────────────────────────────────────────────────────
@router.post("/api/auth/signup")
def signup(req: SignupReq, request: Request):
    email = sec.normalize_email(req.email)
    if not sec.valid_email(email):
        return _err(400, "Please enter a valid email address.")
    pw_problem = sec.password_problem(req.password)
    if pw_problem:
        return _err(400, pw_problem)
    if store.get_user_by_email(email) is not None:
        return _err(409, "An account with that email already exists.")
    user = store.create_user(email, sec.hash_password(req.password), name=req.name)
    ip, ua = _client(request)
    token = store.create_session(user["id"], workspace_id=None, ip=ip, ua=ua)
    store.touch_login(user["id"])
    return _ok(_session_payload(user["id"], None), token=token)


@router.post("/api/auth/login")
def login(req: LoginReq, request: Request):
    email = sec.normalize_email(req.email)
    ip, ua = _client(request)
    rl_key = f"login:{email}:{ip}"
    if sec.rate_limited(rl_key):
        return _err(429, "Too many attempts. Please wait a few minutes and try again.")
    user = store.get_user_by_email(email)
    ok = False
    new_hash = None
    if user:
        ok, new_hash = sec.verify_password(user.get("password_hash"), req.password)
    else:
        sec.dummy_verify(req.password)   # equalize timing so a missing email isn't faster
    if not ok:
        return _err(401, GENERIC_LOGIN_ERR)
    if new_hash:
        store.set_password(user["id"], new_hash)
    sec.rate_reset(rl_key)
    active = _default_workspace_id(user["id"])
    token = store.create_session(user["id"], workspace_id=active, ip=ip, ua=ua)
    store.touch_login(user["id"])
    if active:
        _act("account.login", title="Signed in", category="account", actor=user,
             db=_ws_db(active), workspace_id=active)
    return _ok(_session_payload(user["id"], active), token=token)


@router.post("/api/auth/logout")
def logout(request: Request, ctx=Depends(deps.optional_user)):
    if ctx:
        if ctx.get("workspace_id"):
            _act("account.logout", title="Signed out", category="account", actor=ctx.get("user"),
                 db=_ws_db(ctx["workspace_id"]), workspace_id=ctx["workspace_id"])
        store.delete_session(ctx["token"])
    resp = JSONResponse({"ok": True})
    sec.clear_session_cookie(resp)
    return resp


@router.get("/api/auth/me")
def me(ctx=Depends(deps.require_user)):
    return _session_payload(ctx["user_id"], ctx.get("workspace_id"))


# ── Google Sign-In (OAuth 2.0 Authorization Code + PKCE) ──────────────────────
@router.get("/api/auth/providers")
def auth_providers():
    """Which social sign-in providers are configured (drives the frontend button)."""
    return JSONResponse({"google": goog.enabled()})


def _google_fail(code="google"):
    """Redirect back to the app with a generic, non-leaky error flag (details only server-logged)."""
    resp = RedirectResponse(f"{goog.app_url()}/?auth_error={code}", status_code=302)
    goog.clear_state_cookie(resp)
    return resp


@router.get("/api/auth/google/login")
def google_login(request: Request):
    """Start the flow: mint state+nonce+PKCE, stash them server-side + in a browser-bound cookie,
    then redirect to Google. The client secret never appears here."""
    if not goog.enabled():
        return _google_fail("google_not_configured")
    ip, _ = _client(request)
    if sec.rate_limited(f"google_login:{ip}"):
        return _google_fail("rate_limited")
    state = goog.make_state()
    nonce = goog.make_nonce()
    verifier, challenge = goog.make_pkce()
    store.create_oauth_state(state, verifier, nonce)
    resp = RedirectResponse(goog.build_auth_url(state, nonce, challenge), status_code=302)
    goog.set_state_cookie(resp, state)   # binds the flow to THIS browser
    return resp


@router.get("/api/auth/google/callback")
def google_callback(request: Request):
    """Finish the flow: verify state (CSRF/browser-binding), exchange the code with PKCE, fully
    verify the ID token, then find-or-create / link the user and mint our normal session cookie."""
    if not goog.enabled():
        return _google_fail("google_not_configured")
    params = request.query_params
    if params.get("error"):
        return _google_fail("google_denied" if params.get("error") == "access_denied" else "google")

    code = params.get("code")
    state = params.get("state")
    cookie_state = request.cookies.get(goog.STATE_COOKIE)
    # CSRF + browser binding: the returned `state` MUST equal the cookie we set at /login.
    if not code or not state or not cookie_state or not sec.constant_time_eq(state, cookie_state):
        return _google_fail("google")
    # single-use server-side consume → the PKCE verifier + the expected nonce
    verifier, nonce = store.consume_oauth_state(state)
    if not verifier or not nonce:
        return _google_fail("google")

    try:
        tokens = goog.exchange_code(code, verifier)
        claims = goog.verify_id_token(tokens.get("id_token"), nonce)
    except Exception as e:
        print(f"[auth.google] verification failed: {type(e).__name__}")   # no secret/detail leaked
        return _google_fail("google")

    email = sec.normalize_email(claims.get("email"))
    sub = claims.get("sub")
    if not email or not sub or not sec.valid_email(email):
        return _google_fail("google")

    # Resolve the user, then mint our session. The whole block is wrapped so ANY DB/session error
    # fails CLOSED with a generic redirect (never a 500 that could leak internals/stack traces).
    #   (1) known Google identity → that user; (2) a matching account by VERIFIED email → atomically
    #   link Google to it; (3) otherwise create a fresh Google-only account.
    try:
        user = store.get_user_by_google_sub(sub)
        if user is None:
            existing = store.get_user_by_email(email)
            if existing is not None:
                if existing.get("google_sub") and existing.get("google_sub") != sub:
                    return _google_fail("google")   # never rebind to a different Google identity
                if not store.link_google(existing["id"], sub, picture=claims.get("picture")):
                    return _google_fail("google")   # lost a concurrent link race → fail closed
                user = store.get_user_by_id(existing["id"])
            else:
                user = store.create_google_user(email, sub, name=claims.get("name"),
                                                picture=claims.get("picture"))

        ip, ua = _client(request)
        active = _default_workspace_id(user["id"])
        token = store.create_session(user["id"], workspace_id=active, ip=ip, ua=ua)
        store.touch_login(user["id"])
        if active:
            _act("account.login", title="Signed in with Google", category="account",
                 actor=deps._public_user(user), db=_ws_db(active), workspace_id=active)
        resp = RedirectResponse(f"{goog.app_url()}/", status_code=302)
        sec.set_session_cookie(resp, token)   # the same hardened session everything else uses
        goog.clear_state_cookie(resp)
        return resp
    except Exception as e:
        print(f"[auth.google] user resolution/session failed: {type(e).__name__}")   # no detail leaked
        return _google_fail("google")


@router.post("/api/auth/forgot")
def forgot(req: ForgotReq, request: Request):
    email = sec.normalize_email(req.email)
    ip, _ = _client(request)
    if sec.rate_limited(f"forgot:{email}:{ip}"):
        return JSONResponse({"ok": True})   # still generic
    user = store.get_user_by_email(email)
    dev_link = None
    if user:
        token = store.create_reset_token(user["id"])
        delivered, _ = mailer.send_password_reset(email, token)
        if not delivered and mailer.dev_links_enabled():
            dev_link = f"{mailer.APP_URL}/?reset_token={token}"   # dev-only surface (no SMTP, non-prod)
    # ALWAYS generic — never reveal whether the account exists.
    out = {"ok": True, "message": "If that email is registered, a reset link has been sent."}
    if dev_link:
        out["dev_reset_link"] = dev_link
    return JSONResponse(out)


@router.post("/api/auth/reset")
def reset(req: ResetReq):
    pw_problem = sec.password_problem(req.password)
    if pw_problem:
        return _err(400, pw_problem)
    user_id = store.consume_reset_token(req.token)
    if not user_id:
        return _err(400, "This reset link is invalid or has expired.")
    store.set_password(user_id, sec.hash_password(req.password))
    store.delete_user_sessions(user_id)   # revoke everything on a reset
    return JSONResponse({"ok": True, "message": "Password updated. Please sign in."})


@router.post("/api/auth/change-password")
def change_password(req: ChangePasswordReq, request: Request, ctx=Depends(deps.require_user)):
    pw_problem = sec.password_problem(req.new_password)
    if pw_problem:
        return _err(400, pw_problem)
    user = store.get_user_by_id(ctx["user_id"])
    if not user.get("password_hash"):
        return _err(400, "Your account uses Google Sign-In. Use “Forgot password” to set a password first.")
    ok, _ = sec.verify_password(user.get("password_hash"), req.current_password)
    if not ok:
        return _err(401, "Current password is incorrect.")
    store.set_password(user["id"], sec.hash_password(req.new_password))
    # revoke all sessions, then re-issue one for THIS device (rotation)
    store.delete_user_sessions(user["id"])
    ip, ua = _client(request)
    active = ctx.get("workspace_id")
    token = store.create_session(user["id"], workspace_id=active, ip=ip, ua=ua)
    _act("account.password_changed", title="Changed account password", category="account",
         actor=ctx.get("user"), db=_ws_db(active), workspace_id=active)
    return _ok({"ok": True, "message": "Password changed."}, token=token)


@router.post("/api/auth/request-email-change")
def request_email_change(req: EmailChangeReq, ctx=Depends(deps.require_user)):
    new_email = sec.normalize_email(req.new_email)
    if not sec.valid_email(new_email):
        return _err(400, "Please enter a valid email address.")
    user = store.get_user_by_id(ctx["user_id"])
    ok, _ = sec.verify_password(user.get("password_hash"), req.current_password)
    if not ok:
        return _err(401, "Current password is incorrect.")
    dev_link = None
    # Only act if the new email is free; respond the same way regardless (no enumeration).
    if store.get_user_by_email(new_email) is None and new_email != user.get("email"):
        token = store.create_email_change_token(user["id"], new_email)
        delivered, _ = mailer.send_email_change(new_email, token)
        if not delivered and mailer.dev_links_enabled():
            dev_link = f"{mailer.APP_URL}/?email_change_token={token}"
    out = {"ok": True, "message": "If that address is available, a confirmation link has been sent."}
    if dev_link:
        out["dev_email_change_link"] = dev_link
    return JSONResponse(out)


@router.post("/api/auth/confirm-email-change")
def confirm_email_change(req: ConfirmEmailReq):
    user_id, new_email = store.consume_email_change_token(req.token)
    if not user_id or not new_email:
        return _err(400, "This confirmation link is invalid or has expired.")
    # last-moment guard against a race where the email got taken
    existing = store.get_user_by_email(new_email)
    if existing and existing.get("id") != user_id:
        return _err(409, "That email is no longer available.")
    old_email = (store.get_user_by_id(user_id) or {}).get("email")
    store.set_email(user_id, new_email)
    _active = _default_workspace_id(user_id)
    if _active:
        _act("account.email_changed", title="Changed account email", category="account",
             detail=f"{old_email or '?'} → {new_email}",
             actor={"id": user_id, "name": new_email.split('@')[0], "email": new_email},
             db=_ws_db(_active), workspace_id=_active)
    return JSONResponse({"ok": True, "message": "Email updated."})


import re as _re
_AVATAR_RX = _re.compile(r"^a\d{1,3}$")     # avatar ids are 'a1'…'a100'


@router.post("/api/auth/profile")
def update_profile(req: ProfileReq, ctx=Depends(deps.require_user)):
    # Either field may be sent; update only what's present.
    changed = False
    if req.name is not None:
        name = req.name.strip()
        if not name:
            return _err(400, "Name can't be empty.")
        if len(name) > 80:
            return _err(400, "Name is too long (80 characters max).")
        store.set_name(ctx["user_id"], name)
        changed = True
    if req.avatar is not None:
        avatar = req.avatar.strip()
        if avatar and not _AVATAR_RX.match(avatar):
            return _err(400, "Invalid avatar.")
        store.set_avatar(ctx["user_id"], avatar or None)
        changed = True
    if not changed:
        return _err(400, "Nothing to update.")
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))


def _ua_label(ua):
    """A short, human device label from a user-agent string (best-effort)."""
    s = (ua or "").lower()
    if not s:
        return "Unknown device"
    if "iphone" in s: dev = "iPhone"
    elif "ipad" in s: dev = "iPad"
    elif "android" in s: dev = "Android"
    elif "macintosh" in s or "mac os" in s: dev = "Mac"
    elif "windows" in s: dev = "Windows"
    elif "linux" in s: dev = "Linux"
    else: dev = "Device"
    if "edg/" in s: br = "Edge"
    elif "chrome" in s and "chromium" not in s: br = "Chrome"
    elif "firefox" in s: br = "Firefox"
    elif "safari" in s: br = "Safari"
    else: br = "Browser"
    return f"{br} on {dev}"


@router.get("/api/auth/sessions")
def list_sessions(ctx=Depends(deps.require_user)):
    cur = sec.sha256_hex(ctx["token"])
    out = []
    for s in store.list_user_sessions(ctx["user_id"]):
        out.append({
            "id": s.get("id"),
            "label": _ua_label(s.get("ua")),
            "ip": s.get("ip") or "—",
            "created_at": s.get("created_at"),
            "expires_at": s.get("expires_at"),
            "current": s.get("id") == cur,
        })
    out.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    out.sort(key=lambda x: 0 if x["current"] else 1)   # current device first
    return JSONResponse({"sessions": out})


@router.delete("/api/auth/sessions/{session_id}")
def revoke_session(session_id: str, ctx=Depends(deps.require_user)):
    n = store.delete_session_by_id(session_id, ctx["user_id"])
    resp = JSONResponse({"ok": True, "revoked": n})
    if session_id == sec.sha256_hex(ctx["token"]):
        sec.clear_session_cookie(resp)   # revoked our own current session → effectively a logout
    return resp


@router.post("/api/auth/sessions/revoke-others")
def revoke_other_sessions(ctx=Depends(deps.require_user)):
    store.delete_other_sessions(ctx["user_id"], sec.sha256_hex(ctx["token"]))
    return JSONResponse({"ok": True, "message": "Signed out of all other devices."})


@router.delete("/api/auth/account")
def delete_account(req: DeleteAccountReq, ctx=Depends(deps.require_user)):
    """Permanently delete the signed-in user. Workspaces they OWN are deleted (data + DBs);
    membership in workspaces owned by others is removed. Password-confirmed."""
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(404, "Account not found.")
    if not user.get("password_hash"):
        return _err(400, "Your account uses Google Sign-In. Use “Forgot password” to set a password first, "
                         "then you can delete your account.")
    ok, _ = sec.verify_password(user.get("password_hash"), req.password)
    if not ok:
        return _err(401, "Password is incorrect.")
    uid = user["id"]
    for m, w in store.list_memberships(uid):
        try:
            if w.get("owner_id") == uid:
                ws.delete_workspace(uid, w["id"])      # drops both DBs + the rows
                deps.invalidate_workspace(w["id"])
            else:
                store.remove_member(uid, w["id"])
        except Exception as e:
            print(f"[account] cleanup for workspace {w.get('id')} failed: {e}")
    store.delete_user(uid)
    resp = JSONResponse({"ok": True, "message": "Account deleted."})
    sec.clear_session_cookie(resp)
    return resp


# ── workspaces ───────────────────────────────────────────────────────────────
@router.get("/api/workspaces")
def list_workspaces(ctx=Depends(deps.require_user)):
    return _session_payload(ctx["user_id"], ctx.get("workspace_id"))


_LOGO_RX = _re.compile(r"^w\d{1,3}$")       # workspace-logo ids are 'w1'…'w100'


@router.post("/api/workspaces")
def create_workspace(req: CreateWsReq, ctx=Depends(deps.require_user)):
    logo = (req.logo or "").strip()
    if logo and not _LOGO_RX.match(logo):
        return _err(400, "Invalid workspace logo.")
    # Plan limit: cap the workspaces an account may OWN. FAIL-CLOSED (a billing-check error denies,
    # never silently allows past the cap) + per-account lock so concurrent creates can't race the cap.
    with _acct_lock(f"ws:{ctx['user_id']}"):
        try:
            from billing import entitlements as _bent
            _ok, _reason = _bent.check_can_create_workspace(ctx["user_id"])
        except Exception as _e:
            print(f"[billing] create-workspace check failed: {_e}")
            if _billing_on():
                return _err(503, "Could not verify your plan. Please try again.")
            _ok, _reason = True, None     # billing disabled → unlimited
        if not _ok:
            return _err(402, _reason)
        try:
            workspace = ws.create_workspace(ctx["user_id"], req.name, logo=(logo or None))
        except ValueError as e:
            return _err(400, str(e))
        except Exception as e:
            print(f"[workspaces] create failed: {e}")
            return _err(500, "Could not create the workspace. Please try again.")
    store.set_session_workspace(ctx["token"], workspace["id"])   # auto-switch into it
    _act("workspace.created", title="Created this workspace", category="workspace",
         detail=workspace.get("name"), actor=ctx.get("user"), db=workspace.get("db_name"),
         workspace_id=workspace["id"], target_type="workspace", target_id=workspace["id"],
         target_label=workspace.get("name"))
    return JSONResponse(_session_payload(ctx["user_id"], workspace["id"]))


@router.post("/api/workspaces/join")
def join_workspace(req: JoinWsReq, ctx=Depends(deps.require_user)):
    # Resolve the target workspace first so we can lock on its OWNER + check the OWNER's seat budget.
    target = None
    if req.invite_code:
        target = store.get_workspace_by_invite(req.invite_code.strip())
    if target is None and req.slug:
        target = store.get_workspace_by_slug(ws.slugify(req.slug))
    owner = (target or {}).get("owner_id")
    # Seat limit: a NEW member consumes a seat from the WORKSPACE OWNER's plan. FAIL-CLOSED +
    # per-owner lock so concurrent joins can't race past max_seats (TOCTOU).
    lock = _acct_lock(f"seat:{owner}") if owner else _acct_lock(f"seat:{ctx['user_id']}")
    with lock:
        if target is not None and store.get_membership(ctx["user_id"], target["id"]) is None:
            try:
                from billing import entitlements as _bent
                _ok, _reason = _bent.check_can_add_seat(owner)
            except Exception as _e:
                print(f"[billing] join seat check failed: {_e}")
                if _billing_on():
                    return _err(503, "Could not verify seat availability. Please try again.")
                _ok, _reason = True, None     # billing disabled → unlimited
            if not _ok:
                return _err(402, _reason)
        try:
            workspace = ws.join_workspace(ctx["user_id"], invite_code=req.invite_code, slug=req.slug)
        except LookupError as e:
            return _err(404, str(e))
        except Exception as e:
            print(f"[workspaces] join failed: {e}")
            return _err(500, "Could not join the workspace.")
    store.set_session_workspace(ctx["token"], workspace["id"])
    _act("workspace.joined", title="Joined this workspace", category="workspace",
         detail=workspace.get("name"), actor=ctx.get("user"), db=workspace.get("db_name"),
         workspace_id=workspace["id"], target_type="workspace", target_id=workspace["id"],
         target_label=workspace.get("name"))
    return JSONResponse(_session_payload(ctx["user_id"], workspace["id"]))


@router.post("/api/workspaces/switch")
def switch_workspace(req: SwitchWsReq, ctx=Depends(deps.require_user)):
    try:
        ws.switch_workspace(ctx["user_id"], req.workspace_id, ctx["token"])
    except PermissionError as e:
        return _err(403, str(e))
    return JSONResponse(_session_payload(ctx["user_id"], req.workspace_id))


@router.delete("/api/workspaces/{workspace_id}")
def delete_workspace(workspace_id: str, ctx=Depends(deps.require_user)):
    try:
        ws.delete_workspace(ctx["user_id"], workspace_id)
    except PermissionError as e:
        return _err(403, str(e))
    except LookupError as e:
        return _err(404, str(e))
    deps.invalidate_workspace(workspace_id)
    # If the deleted workspace was the ACTIVE one, clear_workspace_from_sessions nulled the session's
    # active — so repoint it at another workspace the user still belongs to (land them THERE, not the
    # create/join onboarding). Only fall through to onboarding when NO workspaces are left. Deleting a
    # NON-active workspace leaves the current active untouched.
    sess = store.get_session_by_token(ctx["token"])
    active_id = (sess or {}).get("workspace_id")
    if not active_id:
        mems = store.list_memberships(ctx["user_id"])
        active_id = mems[0][1]["id"] if mems else None
        store.set_session_workspace(ctx["token"], active_id)
    return JSONResponse(_session_payload(ctx["user_id"], active_id))


def _my_role(ctx, ws_row):
    if ws_row and ws_row.get("owner_id") == ctx["user_id"]:
        return "owner"
    m = store.get_membership(ctx["user_id"], ws_row["id"]) if ws_row else None
    return roles_mod.normalize_role((m or {}).get("role") or "viewer")


def _can(ctx, ws_row, perm):
    """True if the caller (owner or member) holds `perm` in this workspace."""
    if not ws_row:
        return False
    if ws_row.get("owner_id") == ctx["user_id"]:
        return True
    custom = store.get_role_permissions(ws_row["id"])
    return roles_mod.can(_my_role(ctx, ws_row), perm, custom)


@router.get("/api/workspaces/{workspace_id}")
def workspace_detail(workspace_id: str, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(workspace_id)
    if not ws_row:
        return _err(404, "Workspace not found.")
    is_owner = ws_row.get("owner_id") == ctx["user_id"]
    my = store.get_membership(ctx["user_id"], workspace_id)
    if my is None and not is_owner:
        return _err(403, "You are not a member of that workspace.")
    my_role = "owner" if is_owner else roles_mod.normalize_role((my or {}).get("role") or "viewer")
    can_members = _can(ctx, ws_row, "manage_members")
    owner_user = store.get_user_by_id(ws_row.get("owner_id")) or {}
    members = store.list_members_with_users(workspace_id)
    return JSONResponse({
        "id": ws_row.get("id"),
        "name": ws_row.get("name"),
        "slug": ws_row.get("slug"),
        "logo": ws_row.get("logo"),
        "description": ws_row.get("description") or "",
        "created_at": ws_row.get("created_at"),
        "owner": {"id": owner_user.get("id"), "name": owner_user.get("name"),
                  "email": owner_user.get("email"), "is_me": is_owner},
        "role": my_role,
        "tag": (my or {}).get("tag"),
        "is_owner": is_owner,
        "member_count": len(members),
        "can_manage_workspace": _can(ctx, ws_row, "manage_workspace"),
        "can_manage_members": can_members,
        "invite_code": ws_row.get("invite_code") if can_members else None,
    })


@router.post("/api/workspaces/{workspace_id}")
def update_workspace(workspace_id: str, req: WsUpdateReq, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(workspace_id)
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_workspace"):
        return _err(403, "You don't have permission to change workspace settings.")
    name = req.name.strip() if isinstance(req.name, str) else None
    if name is not None and not name:
        return _err(400, "Workspace name can't be empty.")
    if name is not None and len(name) > 60:
        return _err(400, "Workspace name is too long (60 characters max).")
    desc = req.description.strip()[:500] if isinstance(req.description, str) else None
    logo = None
    if isinstance(req.logo, str):
        logo = req.logo.strip()
        if logo and not _LOGO_RX.match(logo):
            return _err(400, "Invalid workspace logo.")
    store.update_workspace_meta(workspace_id, name=name, description=desc, logo=logo)
    _act("workspace.updated", title="Updated workspace settings", category="workspace",
         detail=(name or None), actor=ctx.get("user"), workspace_id=workspace_id,
         target_type="workspace", target_id=workspace_id, target_label=(name or ws_row.get("name")))
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))


@router.post("/api/workspaces/{workspace_id}/regenerate-invite")
def regenerate_invite(workspace_id: str, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(workspace_id)
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_members"):
        return _err(403, "You don't have permission to manage invitations.")
    code = store.regenerate_invite(workspace_id)
    _act("workspace.invite_regenerated", title="Regenerated the invite code", category="workspace",
         actor=ctx.get("user"), workspace_id=workspace_id, target_type="workspace",
         target_id=workspace_id, target_label=ws_row.get("name"))
    return JSONResponse({"ok": True, "invite_code": code})


@router.post("/api/workspaces/{workspace_id}/leave")
def leave_workspace(workspace_id: str, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(workspace_id)
    if not ws_row:
        return _err(404, "Workspace not found.")
    if ws_row.get("owner_id") == ctx["user_id"]:
        return _err(403, "Owners can't leave — delete the workspace instead.")
    if store.get_membership(ctx["user_id"], workspace_id) is None:
        return _err(404, "You are not a member of that workspace.")
    _act("workspace.left", title="Left this workspace", category="workspace",
         actor=ctx.get("user"), workspace_id=workspace_id, target_type="workspace",
         target_id=workspace_id, target_label=ws_row.get("name"))
    store.remove_member(ctx["user_id"], workspace_id)
    # repoint the session at another workspace the user still belongs to (or none → onboarding)
    mems = store.list_memberships(ctx["user_id"])
    new_active = mems[0][1]["id"] if mems else None
    store.set_session_workspace(ctx["token"], new_active)
    return JSONResponse(_session_payload(ctx["user_id"], new_active))


# ── team / roles ─────────────────────────────────────────────────────────────
def _is_ws_owner(ctx, ws_row):
    return bool(ws_row) and ws_row.get("owner_id") == ctx["user_id"]


def _team_payload(ctx):
    wid = ctx.get("workspace_id")
    ws_row = store.get_workspace_by_id(wid)
    my = store.get_membership(ctx["user_id"], wid)
    is_owner = _is_ws_owner(ctx, ws_row)
    my_role = "owner" if is_owner else roles_mod.normalize_role((my or {}).get("role") or "viewer")
    custom = store.get_role_permissions(wid)
    members = []
    for mu in store.list_members_with_users(wid):
        m, u = mu["member"], mu["user"]
        r = "owner" if (ws_row and u["id"] == ws_row.get("owner_id")) else roles_mod.normalize_role(m.get("role"))
        members.append({
            "user_id": u["id"], "name": u.get("name"), "email": u.get("email"),
            "role": r, "tag": m.get("tag"), "joined_at": m.get("joined_at"),
            "is_owner": r == "owner", "is_me": u["id"] == ctx["user_id"],
        })
    can_manage = is_owner or roles_mod.can(my_role, "manage_members", custom)
    return {
        "workspace": ({"id": ws_row.get("id"), "name": ws_row.get("name"), "slug": ws_row.get("slug")}
                      if ws_row else None),
        "members": members,
        "roles": roles_mod.ROLES,
        "permissions": roles_mod.PERMISSIONS,
        "matrix": roles_mod.effective_matrix(custom),
        "assignable_roles": roles_mod.ASSIGNABLE_ROLES,
        "my_role": my_role,
        "is_owner": is_owner,
        "can_manage_members": can_manage,
        "invite_code": ws_row.get("invite_code") if (can_manage and ws_row) else None,
    }


@router.get("/api/team")
def get_team(ctx=Depends(deps.require_user)):
    return JSONResponse(_team_payload(ctx))


@router.post("/api/team/members/{user_id}/role")
def change_member_role(user_id: str, req: RoleReq, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(ctx["workspace_id"])
    if not _is_ws_owner(ctx, ws_row):
        return _err(403, "Only the workspace owner can change roles.")
    role = roles_mod.normalize_role(req.role)
    if not roles_mod.is_assignable(role):
        return _err(400, "That role can't be assigned.")
    if user_id == ws_row.get("owner_id"):
        return _err(403, "The owner's role can't be changed.")
    if store.get_membership(user_id, ws_row["id"]) is None:
        return _err(404, "That person isn't a member of this workspace.")
    store.set_member_role(user_id, ws_row["id"], role)
    _mn = _member_name(user_id)
    _act("team.role_changed", title=f"Changed {_mn}'s role", category="team",
         detail=f"to {role.replace('_', ' ').title()}",
         actor=ctx.get("user"), target_type="member", target_id=user_id, target_label=_mn,
         meta={"role": role})
    return JSONResponse(_team_payload(ctx))


@router.delete("/api/team/members/{user_id}")
def remove_team_member(user_id: str, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(ctx["workspace_id"])
    if not _is_ws_owner(ctx, ws_row):
        return _err(403, "Only the workspace owner can remove members.")
    if user_id == ws_row.get("owner_id"):
        return _err(403, "The owner can't be removed.")
    _mn = _member_name(user_id)
    store.remove_member(user_id, ws_row["id"])
    # the removed user's next request re-checks membership (deps.resolve) and drops the workspace
    _act("team.member_removed", title=f"Removed {_mn}", category="team",
         detail="from this workspace", actor=ctx.get("user"),
         target_type="member", target_id=user_id, target_label=_mn)
    return JSONResponse(_team_payload(ctx))


@router.post("/api/team/roles/{role}/permissions")
def update_role_permissions(role: str, req: PermsReq, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(ctx["workspace_id"])
    if not _is_ws_owner(ctx, ws_row):
        return _err(403, "Only the workspace owner can change permissions.")
    role = roles_mod.normalize_role(role)
    if not roles_mod.is_assignable(role):
        return _err(400, "The owner role can't be edited.")
    custom = store.get_role_permissions(ws_row["id"]) or {}
    custom[role] = [k for k in roles_mod.PERMISSION_KEYS if req.permissions.get(k)]
    store.set_role_permissions(ws_row["id"], custom)
    _act("team.permissions_changed", title=f"Updated {role.replace('_', ' ').title()} permissions",
         category="team", actor=ctx.get("user"), target_type="role", target_id=role,
         target_label=role.replace('_', ' ').title(), meta={"permissions": custom[role]})
    return JSONResponse(_team_payload(ctx))
