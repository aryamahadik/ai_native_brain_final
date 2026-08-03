"""/api/auth/* + /api/workspaces* endpoints.

Security posture: Argon2id passwords; opaque httpOnly session cookie (hash-at-rest); single-use
time-boxed reset/email-change tokens (hash-at-rest); generic no-enumeration responses on
login/forgot; all sessions revoked on password reset/change; rate-limited login + forgot. No
secret is ever logged or returned (the dev reset link is the only exception, and only when no
mailer is configured).
"""
import time
from fastapi import APIRouter, Request, Depends, UploadFile, File
from fastapi.responses import JSONResponse, RedirectResponse, FileResponse
from pydantic import BaseModel

from . import db
from . import store
from . import working_hours as _wh
from . import security as sec
from . import email as mailer
from . import workspaces as ws
from . import roles as roles_mod
from . import deps
from . import google as goog
from . import access_codes as acodes

# SEC-027 / SEC-030-auth: route signup/login/forgot through the consistent process-wide limiter
# (in addition to the existing per-(email,ip) brute-force limiter + account locks) to bound the
# Argon2-hashing DoS. check() raises HTTPException(429) when the (ip+email)-keyed budget is exceeded.
# NOTE: this limiter is in-process (single uvicorn worker today); a multi-worker deploy needs a
# shared store (Redis / atmos_auth) — see auth/security.py SEC-027 comment.
import os as _os
from security.ratelimit import check as _rl_check

# Argon2-hashing-bound budgets for the auth-credential endpoints (env-overridable).
_AUTH_RL_LIMIT = int(_os.environ.get("AUTH_HASH_RL_MAX", "20"))
_AUTH_RL_WINDOW = int(_os.environ.get("AUTH_HASH_RL_WINDOW", "300"))   # seconds

# SEC (F091 follow-up): per-user throttle on workspace CREATE — DDL-spam DoS. The plan COUNT cap
# bounds total OWNED DBs, but a create→drop→create loop churns CREATE/DROP DATABASE while staying
# under the cap. This rate limit is unconditional of BILLING_ENABLED. Env-overridable.
_WS_CREATE_RL_LIMIT = int(_os.environ.get("WS_CREATE_RL_MAX", "10"))
_WS_CREATE_RL_WINDOW = int(_os.environ.get("WS_CREATE_RL_WINDOW", "3600"))   # seconds


def _auth_rl(request: Request, scope: str, email: str = ""):
    """Imperative ip+email rate-limit guard for credential endpoints (raises 429). Bounds Argon2 DoS.
    Best-effort: a limiter hiccup must never take down auth, so a non-429 error is swallowed."""
    try:
        ip = request.client.host if request and request.client else "unknown"
    except Exception:
        ip = "unknown"
    _rl_check(f"{scope}:{ip}:{(email or '').strip().lower()}", _AUTH_RL_LIMIT, _AUTH_RL_WINDOW)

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


def _org_domain(owner_id):
    """The company email domain that gates a workspace's open invite CODE = the owner's email domain,
    or None when the owner is on a free/public provider (then the code is exact-email-invite-only)."""
    owner = store.get_user_by_id(owner_id) or {}
    company = store.get_company_for_user(owner)
    if company and company.get("owner_id") == owner_id:
        return company.get("domain")
    dom = sec.email_domain(owner.get("email"))
    if not dom or sec.is_free_email_domain(dom):
        return None
    return dom


def _plan_allows_members(owner_id):
    """(ok, reason). A workspace can take teammates only if the OWNER's plan grants more than one seat
    — Starter (1 seat) is solo; Growth/Build/Enterprise are fine. Fail-closed."""
    if not _billing_on():
        return True, None
    try:
        from billing import entitlements as _bent
        owner = store.get_user_by_id(owner_id)
        if owner and _bent.is_bypass(owner):
            return True, None
        plan = _bent.plan_for(owner_id)
        if plan is None:
            return False, "This workspace isn't on a plan that supports teammates yet."
        if plan.max_seats is not None and plan.max_seats <= 1:
            return False, (f"This workspace is on the {plan.name} plan (single-seat). The owner needs "
                           "to upgrade to Growth or higher to add teammates.")
        return True, None
    except Exception as _e:
        print(f"[billing] plan-allows-members check failed: {_e}")
        return ((False, "Could not verify the workspace plan. Please try again.")
                if _billing_on() else (True, None))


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


class VerifyCodeReq(BaseModel):
    code: str


class VerifyEmailCodeReq(BaseModel):
    code: str


class ChangePasswordReq(BaseModel):
    current_password: str
    new_password: str


class EmailChangeReq(BaseModel):
    new_email: str
    current_password: str


class ConfirmEmailReq(BaseModel):
    token: str


class VerifyEmailReq(BaseModel):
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


class SeatTypeReq(BaseModel):
    seat_type: str   # 'chat' (Max) | 'power'


class InviteReq(BaseModel):
    email: str
    role: str | None = None        # default engineer
    seat_type: str | None = None   # default chat


class AcceptInviteReq(BaseModel):
    token: str


class JoinDefaultReq(BaseModel):
    seat_type: str            # the seat a code-joiner gets: 'chat' | 'power'
    role: str | None = None   # the role a code-joiner gets (default engineer)


class OpenInviteReq(BaseModel):
    open: bool                # super invite: when True, any email may join via the code


class PermsReq(BaseModel):
    permissions: dict   # {permission_key: bool}


class ProfileReq(BaseModel):
    name: str | None = None
    avatar: str | None = None
    title: str | None = None
    bio: str | None = None
    # Working days + hours: {tz, days:{"0".."6": [[startMin,endMin], ...]}}. Extends the existing
    # profile route rather than adding one — the response is already the full refreshed session, so
    # the client gets the saved schedule back in the same round-trip.
    working_hours: dict | None = None


class OnboardReq(BaseModel):
    """The post-plan profile-setup step: name + avatar (required) + optional title/bio, then mark onboarded."""
    name: str | None = None
    avatar: str | None = None
    title: str | None = None
    bio: str | None = None


class DeleteAccountReq(BaseModel):
    # Password accounts prove possession of the password.  Google-only accounts have no password
    # by definition, so their valid, same-site session plus this explicit destructive confirmation
    # is the supported proof.  Requiring a made-up password would make deletion impossible.
    password: str | None = None
    confirmation: str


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
    # This is what the boot loading screen waits on, so its round-trips are on the critical path to
    # first paint. Built naively it issued 35 sequential reads for 13 distinct rows; the snapshot
    # collapses the repeats to one read each. See auth/db.snapshot for why this is a read
    # de-duplication and not a cache.
    with db.snapshot():
        return _session_payload_inner(user_id, active_workspace_id)


def _session_payload_inner(user_id, active_workspace_id):
    mems = store.list_memberships(user_id)
    workspaces = [ws.serialize(w, m, active_workspace_id, include_invite=True) for m, w in mems]
    user = deps._public_user(store.get_user_by_id(user_id))
    payload = {"user": user, "workspaces": workspaces, "active_workspace_id": active_workspace_id,
               # The browser uses this identity-bound authorization snapshot immediately after a
               # login/join/switch.  It is an advisory UI gate only; every API still evaluates
               # authorization server-side on the current request.
               "iam": None}
    if active_workspace_id:
        try:
            from iam import authz as _authz
            effective = sorted(_authz.effective_for_ctx({
                "user_id": user_id, "workspace_id": active_workspace_id, "user": user,
            }))
            payload["iam"] = {
                "user_id": user_id,
                "workspace_id": active_workspace_id,
                "seat": _authz.norm_seat(_authz.member_seat(user_id, active_workspace_id)),
                "permissions": effective,
                "is_owner": _authz.is_workspace_owner(user_id, active_workspace_id),
                "can_use_ai": "chat.use" in effective,
            }
        except Exception as _e:
            # Do not fabricate a policy.  The frontend treats no snapshot as unverified and blocks
            # the workspace until it can fetch /api/iam/me successfully (fail closed).
            print(f"[auth] IAM snapshot unavailable: {type(_e).__name__}")
    # Plan + entitlements (drives the plan picker, usage UI, and limit prompts). Best-effort: a
    # billing hiccup must never break auth/session resolution.
    try:
        from billing import entitlements as _bent
        payload["billing"] = _bent.entitlements_payload(user_id)
        # The current user's seat in the ACTIVE workspace — drives hiding the AI chat for a 'power'
        # seat. can_use_chat already accounts for billing-off / owner / bypass.
        if active_workspace_id:
            ws_row = store.get_workspace_by_id(active_workspace_id)
            if ws_row and ws_row.get("owner_id") == user_id:
                payload["seat_type"], payload["can_use_chat"] = "chat", True
            else:
                from billing import store as _bstore
                payload["seat_type"] = _bstore.get_seat_type(user_id, active_workspace_id)
                payload["can_use_chat"] = _bent.can_use_chat(user_id, active_workspace_id)
        else:
            payload["seat_type"], payload["can_use_chat"] = "chat", True
    except Exception as _e:
        payload["billing"] = {"enabled": False}
        payload["seat_type"], payload["can_use_chat"] = "chat", True
    return payload


def _ok(payload, token=None, request=None):
    resp = JSONResponse(payload)
    if token:
        sec.set_session_cookie(resp, token, request=request)
    return resp


def _err(status, detail):
    return JSONResponse({"detail": detail}, status_code=status)


def _revoke_incoming_session(request):
    """Invalidate the session token the browser was carrying when it starts a FRESH login.

    Account-switch hardening: a fresh sign-in mints a new session and overwrites the cookie, but the
    PRIOR session row stays valid in the DB. If a stale cookie for that prior session is ever replayed
    (a different host like 127.0.0.1 vs localhost, a browser that kept an old cookie, a cross-site
    navigation), it would still resolve to the OLD account — i.e. "signed in, but it opens the previous
    account". Deleting the incoming token here makes the prior session unusable the moment a new login
    succeeds. It affects ONLY the one token this browser presented (other devices keep their own
    sessions). Best-effort; a missing/invalid cookie is a no-op."""
    try:
        old = request.cookies.get(sec.SESSION_COOKIE)
        if old:
            store.delete_session(old)
    except Exception:                                   # noqa: BLE001
        pass


def _require_code_verified(ctx):
    """Invite-only enforcement (server side, mirrors the frontend CodeVerify gate): an account that has
    not redeemed a single-use access code cannot enter the product (create/join a workspace). Returns an
    error response if blocked, else None. Email-invited teammates are authorized by the invitation itself
    and are marked verified on accept — they never hit this."""
    user = store.get_user_by_id(ctx["user_id"])
    if user and not user.get("code_verified"):
        return _err(403, "Activate your account with your access code first.")
    return None


# ── auth ─────────────────────────────────────────────────────────────────────
@router.post("/api/auth/signup")
def signup(req: SignupReq, request: Request):
    email = sec.normalize_email(req.email)
    # SEC-030-auth: bound Argon2-hashing DoS (signup hashes a password) — ip+email keyed.
    _auth_rl(request, "signup", email)
    if not sec.valid_email(email):
        return _err(400, "Please enter a valid email address.")
    pw_problem = sec.password_problem(req.password)
    if pw_problem:
        return _err(400, pw_problem)
    if store.get_user_by_email(email) is not None:
        return _err(409, "An account with that email already exists.")
    user = store.create_user(email, sec.hash_password(req.password), name=req.name)
    ip, ua = _client(request)
    _revoke_incoming_session(request)   # kill any prior/other-account session the browser carried
    token = store.create_session(user["id"], workspace_id=None, ip=ip, ua=ua)
    store.touch_login(user["id"])
    payload = _session_payload(user["id"], None)
    # Email verification via a 6-digit OTP CODE the user enters in the platform (hard gate — the
    # frontend blocks the product until email_verified). Google accounts arrive already verified and
    # skip this. Dev (no mailer) surfaces the code in the response so the flow is testable.
    if not user.get("email_verified"):
        code = store.create_email_verification_code(user["id"])
        delivered, _ = mailer.send_email_verification_code(email, code)
        payload["email_verification_sent"] = bool(delivered)
        # Surface the code to the local tester when there is no mailer OR a configured relay accepted
        # but may silently spam-drop it (AUTH_DEV_SURFACE_CODES) — both double-gated to non-prod.
        if mailer.dev_surface_codes() or (not delivered and mailer.dev_links_enabled()):
            payload["dev_verify_email_code"] = code
    return _ok(payload, token=token, request=request)


@router.post("/api/auth/login")
def login(req: LoginReq, request: Request):
    email = sec.normalize_email(req.email)
    ip, ua = _client(request)
    # SEC-030-auth: consistent process-wide limiter on top of the per-(email,ip) brute-force counter,
    # bounding the Argon2 verify DoS. ip+email keyed.
    _auth_rl(request, "login", email)
    rl_key = f"login:{email}:{ip}"
    if sec.rate_limited(rl_key):
        return _err(429, "Too many attempts. Please wait a few minutes and try again.")
    # SEC: per-ACCOUNT (email-only) cap so IP-rotation can't make single-account guessing unbounded.
    # Soft/window-based + cleared on success (never a permanent lock).
    if sec.login_acct_blocked(email):
        return _err(429, "Too many attempts. Please wait a few minutes and try again.")
    user = store.get_user_by_email(email)
    ok = False
    new_hash = None
    if user and user.get("password_hash"):
        ok, new_hash = sec.verify_password(user.get("password_hash"), req.password)
    else:
        # Equalize Argon2 timing for BOTH a missing email AND an existing-but-PASSWORDLESS (Google-only)
        # account — verify_password short-circuits on an empty hash with NO Argon2 work, so without this
        # a fast response would enumerate which addresses are registered Google-SSO accounts (SEC).
        sec.dummy_verify(req.password)
    if not ok:
        sec.login_acct_record_fail(email)   # SEC: count toward the per-account cross-IP cap
        # SOC2 audit trail: record the failed authentication (bounded by the rate limiter above) so
        # targeted brute-force is visible. Best-effort; no actor is asserted (the attempt may be forged).
        _act("account.login_failed", title="Failed sign-in attempt", category="account",
             detail=email, meta={"ip": ip, "ua": ua})
        return _err(401, GENERIC_LOGIN_ERR)
    sec.login_acct_clear(email)   # SEC: a correct password clears the failure counter (no lockout buildup)
    # SEC (V022): a banned or actively-suspended account must not be able to authenticate at all.
    # deps.resolve rejects its session on every subsequent request, but the MINT step must ALSO refuse
    # so no real session cookie / session payload is ever issued to a banned principal. Fail closed
    # (an expired suspension resolves to 'active' via effective_status → normal login).
    try:
        from admin.store import effective_status as _eff_status
        if _eff_status(user) in ("banned", "suspended"):
            return _err(403, "This account is unavailable.")
    except Exception:
        pass
    if new_hash:
        store.set_password(user["id"], new_hash)
    sec.rate_reset(rl_key)
    _revoke_incoming_session(request)   # kill any prior/other-account session the browser carried
    active = _default_workspace_id(user["id"])
    token = store.create_session(user["id"], workspace_id=active, ip=ip, ua=ua)
    store.touch_login(user["id"])
    if active:
        _act("account.login", title="Signed in", category="account", actor=user,
             db=_ws_db(active), workspace_id=active, meta={"ip": ip, "ua": ua})
    return _ok(_session_payload(user["id"], active), token=token, request=request)


@router.post("/api/auth/logout")
def logout(request: Request, ctx=Depends(deps.optional_user)):
    if ctx:
        if ctx.get("workspace_id"):
            _lip, _lua = _client(request)
            _act("account.logout", title="Signed out", category="account", actor=ctx.get("user"),
                 db=_ws_db(ctx["workspace_id"]), workspace_id=ctx["workspace_id"],
                 meta={"ip": _lip, "ua": _lua})
        store.delete_session(ctx["token"])
        # Presence otherwise ends by INFERENCE — the heartbeat stops and the 90s TTL eventually
        # expires — so a signed-out account kept reading "online" to viewers for up to that TTL plus
        # their next poll. Sign-out is an EVENT; record it. Guarded on having no session left so
        # signing out of a laptop doesn't mark somebody offline while their phone is still in the app.
        try:
            if not store.list_user_sessions(ctx["user_id"]):
                store.mark_signed_out(ctx["user_id"])
        except Exception:
            pass   # never fail a sign-out over a presence detail
    resp = JSONResponse({"ok": True})
    sec.clear_session_cookie(resp, request=request)
    return resp


@router.get("/api/auth/me")
def me(ctx=Depends(deps.require_user)):
    # The payload carries the active tenant + an authorization snapshot.  Browser/proxy caches must
    # never replay it after the session cookie changes to another account.
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")), headers={
        "Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache",
    })


@router.get("/api/auth/me/public")
def me_public(ctx=Depends(deps.require_user)):
    """A MINIMAL identity view for a first-party surface that only renders who-you-are (the marketing
    site's nav avatar + activation state). Returns ONLY {email, name, avatar, code_verified} — never a
    workspace invite_code (a join credential), db_name, is_admin/admin_role, iam permissions, or billing.
    Data minimization (SOC 2 CC6.1): the full _session_payload must not be readable by the marketing
    cross-origin allowlist; only the product's own origin reads GET /api/auth/me."""
    u = store.get_user_by_id(ctx["user_id"]) or {}
    return JSONResponse(
        {"user": {
            "email": u.get("email"), "name": u.get("name"),
            "avatar": u.get("avatar"), "code_verified": bool(u.get("code_verified")),
        }},
        headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"},
    )


# ── Google Sign-In (OAuth 2.0 Authorization Code + PKCE) ──────────────────────
@router.get("/api/auth/providers")
def auth_providers():
    """Which social sign-in providers are configured (drives the frontend button)."""
    return JSONResponse({"google": goog.enabled()})


def _google_fail(code="google", request=None):
    """Redirect back to the app with a generic, non-leaky error flag (details only server-logged)."""
    resp = RedirectResponse(f"{goog.app_url()}/?auth_error={code}", status_code=302)
    goog.clear_state_cookie(resp, request=request)
    return resp


@router.get("/api/auth/google/login")
def google_login(request: Request):
    """Start the flow: mint state+nonce+PKCE, stash them server-side + in a browser-bound cookie,
    then redirect to Google. The client secret never appears here."""
    if not goog.enabled():
        return _google_fail("google_not_configured", request=request)
    ip, _ = _client(request)
    if sec.rate_limited(f"google_login:{ip}"):
        return _google_fail("rate_limited", request=request)
    state = goog.make_state()
    nonce = goog.make_nonce()
    verifier, challenge = goog.make_pkce()
    store.create_oauth_state(state, verifier, nonce)
    resp = RedirectResponse(goog.build_auth_url(state, nonce, challenge), status_code=302)
    goog.set_state_cookie(resp, state, request=request)   # binds the flow to THIS browser
    return resp


@router.get("/api/auth/google/callback")
def google_callback(request: Request):
    """Finish the flow: verify state (CSRF/browser-binding), exchange the code with PKCE, fully
    verify the ID token, then find-or-create / link the user and mint our normal session cookie."""
    if not goog.enabled():
        return _google_fail("google_not_configured", request=request)
    params = request.query_params
    if params.get("error"):
        return _google_fail("google_denied" if params.get("error") == "access_denied" else "google", request=request)

    code = params.get("code")
    state = params.get("state")
    cookie_state = request.cookies.get(goog.STATE_COOKIE)
    # CSRF + browser binding: the returned `state` MUST equal the cookie we set at /login.
    if not code or not state or not cookie_state or not sec.constant_time_eq(state, cookie_state):
        return _google_fail("google", request=request)
    # single-use server-side consume → the PKCE verifier + the expected nonce. Wrapped (V024) so a
    # transient DB error here (MVCC/connectivity) fails CLOSED to the generic redirect, never an
    # unhandled 500 — matching the callback's stated fail-closed design for every DB path.
    try:
        verifier, nonce = store.consume_oauth_state(state)
    except Exception as e:
        print(f"[auth.google] state consume failed: {type(e).__name__}")   # no secret/detail leaked
        return _google_fail("google", request=request)
    if not verifier or not nonce:
        return _google_fail("google", request=request)

    try:
        tokens = goog.exchange_code(code, verifier)
        claims = goog.verify_id_token(tokens.get("id_token"), nonce)
    except Exception as e:
        print(f"[auth.google] verification failed: {type(e).__name__}")   # no secret/detail leaked
        return _google_fail("google", request=request)

    email = sec.normalize_email(claims.get("email"))
    sub = claims.get("sub")
    if not email or not sub or not sec.valid_email(email):
        return _google_fail("google", request=request)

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
                    return _google_fail("google", request=request)   # never rebind to a different Google identity
                # Google has VERIFIED this email, so the Google user IS the legitimate owner. Link Google
                # to the existing local account (link_google also sets email_verified=true). If that
                # local account was UNVERIFIED (signed up with email+pass but never verified — OR an
                # attacker who pre-registered the victim's email, SEC F004), the verified owner RECLAIMS
                # it: we additionally CLEAR the unverified password so a pre-registration attacker's
                # password can no longer reach the account. The owner keeps Google access and can set a
                # fresh password later via "forgot password". This lets a real user use BOTH email+pass
                # and Google on the same email, while staying safe against the pre-hijacking attack.
                was_unverified = not existing.get("email_verified")
                if not store.link_google(existing["id"], sub, picture=claims.get("picture")):
                    return _google_fail("google", request=request)   # lost a concurrent link race → fail closed
                if was_unverified:
                    store.clear_password(existing["id"])
                user = store.get_user_by_id(existing["id"])
            else:
                user = store.create_google_user(email, sub, name=claims.get("name"),
                                                picture=claims.get("picture"))

        # SEC (V022): never mint a session for a banned/suspended account — fail CLOSED with the
        # generic redirect (deps.resolve also rejects it later, but no real session/cookie is issued).
        # Inside this try/except, so an admin.store hiccup also falls to _google_fail below.
        from admin.store import effective_status as _eff_status
        if _eff_status(user) in ("banned", "suspended"):
            return _google_fail("account_unavailable", request=request)

        ip, ua = _client(request)
        _revoke_incoming_session(request)   # kill any prior/other-account session the browser carried
        active = _default_workspace_id(user["id"])
        token = store.create_session(user["id"], workspace_id=active, ip=ip, ua=ua)
        store.touch_login(user["id"])
        if active:
            _act("account.login", title="Signed in with Google", category="account",
                 actor=deps._public_user(user), db=_ws_db(active), workspace_id=active)
        resp = RedirectResponse(f"{goog.app_url()}/", status_code=302)
        sec.set_session_cookie(resp, token, request=request)   # the same hardened session everything else uses
        goog.clear_state_cookie(resp, request=request)
        return resp
    except Exception as e:
        print(f"[auth.google] user resolution/session failed: {type(e).__name__}")   # no detail leaked
        return _google_fail("google", request=request)


@router.post("/api/auth/forgot")
def forgot(req: ForgotReq, request: Request):
    email = sec.normalize_email(req.email)
    ip, _ = _client(request)
    # SEC-030-auth: bound the per-request work (token mint + email send) — ip+email keyed.
    _auth_rl(request, "forgot", email)
    if sec.rate_limited(f"forgot:{email}:{ip}"):
        return JSONResponse({"ok": True})   # still generic
    user = store.get_user_by_email(email)
    dev_link = None
    if user:
        token = store.create_reset_token(user["id"])
        delivered, _ = mailer.send_password_reset(email, token)
        if mailer.dev_surface_codes() or (not delivered and mailer.dev_links_enabled()):
            # SEC-026: token in the URL FRAGMENT (#…) — kept out of Referer / logs; frontend reads the hash.
            dev_link = f"{mailer.APP_URL}/#reset_token={token}"   # dev surface: no SMTP OR spam-drop (AUTH_DEV_SURFACE_CODES)
    # ALWAYS generic — never reveal whether the account exists.
    out = {"ok": True, "message": "If that email is registered, a reset link has been sent."}
    if dev_link:
        out["dev_reset_link"] = dev_link
    return JSONResponse(out)


@router.post("/api/auth/password-setup-link")
def password_setup_link(request: Request, ctx=Depends(deps.require_user)):
    """Issue a reset/setup link for the currently authenticated identity.

    This is primarily the bridge for a Google-only account that wants to add a password.  It is
    authenticated (unlike ``/forgot``), so local development may safely surface the one-time link
    directly when no mail transport exists.  In production without a sender, fail clearly instead
    of pretending an email was delivered.
    """
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(404, "Account not found.")
    _auth_rl(request, "password-setup", user.get("email") or "")
    if not mailer.email_delivery_configured() and not mailer.dev_links_enabled():
        return _err(503, "Password email delivery is not configured. Configure Resend or SMTP first.")
    token = store.create_reset_token(user["id"])
    delivered, _ = mailer.send_password_reset(user.get("email"), token)
    out = {
        "ok": True,
        "message": "A secure password setup link has been sent.",
        "delivery": "email" if delivered else "development",
    }
    if not delivered and mailer.dev_links_enabled():
        out["dev_reset_link"] = f"{mailer.APP_URL}/#reset_token={token}"
    return JSONResponse(out)


@router.post("/api/auth/reset")
def reset(req: ResetReq, request: Request):
    # SEC-030-auth (F084): throttle this UNAUTHENTICATED endpoint (ip-keyed) — a valid token triggers
    # an Argon2 hash + a token lookup runs on every call. Mirrors signup/login/forgot.
    _auth_rl(request, "reset")
    pw_problem = sec.password_problem(req.password)
    if pw_problem:
        return _err(400, pw_problem)
    user_id = store.consume_reset_token(req.token)
    if not user_id:
        return _err(400, "This reset link is invalid or has expired.")
    store.set_password(user_id, sec.hash_password(req.password))
    store.delete_user_sessions(user_id)   # revoke everything on a reset
    # SOC2 audit trail: completing a password reset is a security-material event (an account-takeover
    # vector) and must be recorded with the actor + source IP/UA, mirroring account.password_changed.
    try:
        _ip, _ua = _client(request)
        _rst_ws = _default_workspace_id(user_id)
        _act("account.password_reset", title="Reset account password via recovery link", category="account",
             actor=store.get_user_by_id(user_id), db=_ws_db(_rst_ws), workspace_id=_rst_ws,
             meta={"ip": _ip, "ua": _ua})
    except Exception:
        pass
    return JSONResponse({"ok": True, "message": "Password updated. Please sign in."})


# ── email verification via a 6-digit OTP CODE (entered in the platform, hard gate) ────────────
@router.post("/api/auth/verify-email-code")
def verify_email_code(req: VerifyEmailCodeReq, request: Request, ctx=Depends(deps.require_user)):
    """Verify the signed-in user's email with the 6-digit code they received. Rate-limited (bounds
    brute force on top of the per-code attempt cap). Idempotent if already verified. Returns the
    refreshed session payload (email_verified=true) so the frontend gate advances."""
    _auth_rl(request, "verify_email_code")
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(401, "Not authenticated.")
    if user.get("email_verified"):
        return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))
    ok, err = store.verify_email_code(user["id"], req.code)
    if not ok:
        return _err(400, err or "That code is invalid or has expired.")
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))


@router.post("/api/auth/resend-verification-code")
def resend_verification_code(request: Request, ctx=Depends(deps.require_user)):
    """Re-send the email-verification OTP to the signed-in user (rate-limited so it can't be spammed)."""
    _auth_rl(request, "resend_verification")
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(401, "Not authenticated.")
    if user.get("email_verified"):
        return JSONResponse({"ok": True, "already_verified": True})
    code = store.create_email_verification_code(user["id"])
    delivered, _ = mailer.send_email_verification_code(user.get("email"), code)
    out = {"ok": True, "sent": bool(delivered)}
    if mailer.dev_surface_codes() or (not delivered and mailer.dev_links_enabled()):
        out["dev_verify_email_code"] = code   # dev surface: no mailer OR spam-drop (AUTH_DEV_SURFACE_CODES)
    return JSONResponse(out)


# ── access-code gate: redeem a single-use code to authorize the SIGNED-IN user's email ────────
@router.post("/api/access/verify-code")
def access_verify_code(req: VerifyCodeReq, request: Request, ctx=Depends(deps.require_user)):
    """Redeem an admin-generated single-use code → permanently mark the current account code_verified.
    Authenticated: the user has already created an account (open signup) and is locked until they enter a
    valid code once. Idempotent if already verified. Returns the refreshed session payload so the frontend
    gate advances. Rate-limited (ip-keyed) to bound guessing."""
    _auth_rl(request, "access_verify")
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(401, "Not authenticated.")
    if user.get("code_verified"):   # already authorized → no-op, just return the current session
        return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))
    ip, ua = _client(request)
    ok, err, grant = acodes.redeem_for_user(req.code, user_id=user["id"],
                                            user_email=user.get("email"), ip=ip, ua=ua)
    if not ok:
        # RECOVER, don't strand: a concurrent double-submit (another request already verified this
        # account) or a prior partial failure (the code was consumed for THIS user but the flag write
        # didn't land) both leave the code spent for this user. In either case, converge to verified
        # instead of returning a spurious "already used".
        fresh = store.get_user_by_id(user["id"])
        if fresh and fresh.get("code_verified"):
            return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))
        if acodes.consumed_by_user(req.code, user["id"]):
            store.set_code_verified(user["id"])
            return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))
        return _err(400, err or "This access code is invalid, expired, or already used.")
    store.set_code_verified(user["id"])
    # A TRIAL code grants its plan here, AFTER the single-use consume has already won its race — so
    # a grant that fails can never cost someone their code. Best-effort by design: the account is
    # authorized either way, and it simply falls through to the plan picker if the grant did not
    # apply (a company member, or a colleague who established the domain first).
    if grant:
        try:
            _ok, _why = acodes.apply_grant_plan(user["id"], grant)
            print(f"[auth] access code grant {grant!r} for {user['id']}: "
                  f"{'applied' if _ok else 'not applied — ' + str(_why)}")
        except Exception as _e:                                           # noqa: BLE001
            print("[auth] access code grant failed:", _e)
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))


@router.post("/api/auth/change-password")
def change_password(req: ChangePasswordReq, request: Request, ctx=Depends(deps.require_user)):
    # SEC-030-auth (F084): throttle the per-call Argon2 verify (ip-keyed), like the other auth endpoints.
    _auth_rl(request, "change-password")
    pw_problem = sec.password_problem(req.new_password)
    if pw_problem:
        return _err(400, pw_problem)
    user = store.get_user_by_id(ctx["user_id"])
    if not user.get("password_hash"):
        return _err(400, "Your account uses Google Sign-In. Use “Forgot password” to set a password first.")
    ok, _ = sec.verify_password(user.get("password_hash"), req.current_password)
    if not ok:
        return _err(401, "Current password is incorrect.")
    # (Removed a copy-paste block that referenced an undefined `new_email` here — it belongs only to the
    # email-change handlers. Changing a PASSWORD never touches the email/domain, so no company-domain
    # guard applies; the stray reference 500'd every owner password rotation. See request_email_change /
    # confirm_email_change for the real domain guard.)
    store.set_password(user["id"], sec.hash_password(req.new_password))
    # revoke all sessions, then re-issue one for THIS device (rotation)
    store.delete_user_sessions(user["id"])
    ip, ua = _client(request)
    active = ctx.get("workspace_id")
    token = store.create_session(user["id"], workspace_id=active, ip=ip, ua=ua)
    _act("account.password_changed", title="Changed account password", category="account",
         actor=ctx.get("user"), db=_ws_db(active), workspace_id=active)
    return _ok({"ok": True, "message": "Password changed."}, token=token, request=request)


@router.post("/api/auth/request-email-change")
def request_email_change(req: EmailChangeReq, ctx=Depends(deps.require_user)):
    new_email = sec.normalize_email(req.new_email)
    if not sec.valid_email(new_email):
        return _err(400, "Please enter a valid email address.")
    user = store.get_user_by_id(ctx["user_id"])
    ok, _ = sec.verify_password(user.get("password_hash"), req.current_password)
    if not ok:
        return _err(401, "Current password is incorrect.")
    # SEC: block self-escalation — a non-super-admin must not rebind onto an ADMIN_BOOTSTRAP_EMAILS
    # address (those auto-grant super_admin at login). Mirrors admin/store.py update_profile SEC-015.
    from admin.store import _bootstrap_emails as _boot_emails
    if new_email in {sec.normalize_email(e) for e in _boot_emails()} and (user or {}).get("admin_role") != "super_admin":
        return _err(403, "That email address can't be used.")
    dev_link = None
    # Only act if the new email is free; respond the same way regardless (no enumeration).
    if store.get_user_by_email(new_email) is None and new_email != user.get("email"):
        token = store.create_email_change_token(user["id"], new_email)
        delivered, _ = mailer.send_email_change(new_email, token)
        if not delivered and mailer.dev_links_enabled():
            dev_link = f"{mailer.APP_URL}/#email_change_token={token}"   # SEC-026: token in fragment
    out = {"ok": True, "message": "If that address is available, a confirmation link has been sent."}
    if dev_link:
        out["dev_email_change_link"] = dev_link
    return JSONResponse(out)


@router.post("/api/auth/confirm-email-change")
def confirm_email_change(req: ConfirmEmailReq):
    user_id, new_email = store.consume_email_change_token(req.token)
    if not user_id or not new_email:
        return _err(400, "This confirmation link is invalid or has expired.")
    # Defense in depth for links issued before the request-side company guard was
    # introduced. A company owner cannot silently detach the company's verified
    # domain by consuming an old email-change link.
    owner_company = store.get_company_for_user(user_id)
    if owner_company and owner_company.get("owner_id") == user_id and \
            sec.email_domain(new_email) != owner_company.get("domain"):
        return _err(403, "Transfer company ownership before changing the verified owner email domain.")
    # SEC (defense-in-depth): even if a token was somehow minted, never bind a bootstrap-admin
    # address for a non-super-admin (mirrors the request-side guard + admin/store SEC-015).
    from admin.store import _bootstrap_emails as _boot_emails
    if new_email in {sec.normalize_email(e) for e in _boot_emails()} and \
            (store.get_user_by_id(user_id) or {}).get("admin_role") != "super_admin":
        return _err(403, "That email address can't be used.")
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


@router.post("/api/auth/verify-email/request")
def request_email_verification(ctx=Depends(deps.require_user)):
    """Send/re-send the single-use work-email proof needed before a company plan can be bought."""
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(404, "Account not found.")
    if user.get("email_verified"):
        return JSONResponse({"ok": True, "already_verified": True,
                             "message": "Your email is already verified."})
    token = store.create_email_verification_token(user["id"])
    delivered, _ = mailer.send_email_verification(user.get("email"), token)
    out = {"ok": True, "message": "Verification instructions have been sent.", "delivered": bool(delivered)}
    if not delivered and mailer.dev_links_enabled():
        out["dev_verify_email_link"] = f"{mailer.APP_URL}/#verify_email_token={token}"
    return JSONResponse(out)


@router.post("/api/auth/verify-email")
def verify_email(req: VerifyEmailReq):
    """Consume a mailbox-proof token. Possession is the authorization; no session is required."""
    user = store.consume_email_verification_token(req.token)
    if not user:
        return _err(400, "This verification link is invalid or has expired.")
    return JSONResponse({
        "ok": True,
        "message": "Your work email is verified. Choose a plan to establish your company account.",
    })


import re as _re
_AVATAR_RX = _re.compile(r"^a\d{1,3}$")     # generated avatar ids are 'a1'…'a100'
# An UPLOADED photo id — `ph:` + the 32-hex filename token minted by _store_photo(). Accepted
# everywhere a generated id is, because the frontend re-submits whatever the user currently has
# (rejecting it here would 400 a photo user out of editing their own profile/workspace).
_PHOTO_RX = _re.compile(r"^ph:[0-9a-f]{32}$")


def _valid_avatar(v):
    return bool(_AVATAR_RX.match(v) or _PHOTO_RX.match(v))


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
        if avatar and not _valid_avatar(avatar):
            return _err(400, "Invalid avatar.")
        # Read the outgoing id first, write, and only THEN unlink — deleting before the write
        # would strand the row pointing at a file we already removed if the write failed.
        previous = _current_avatar(ctx["user_id"])
        store.set_avatar(ctx["user_id"], avatar or None)
        _delete_photo_if_replaced(previous, avatar)
        changed = True
    if req.title is not None:
        store.set_title(ctx["user_id"], req.title.strip()[:120] or None)
        changed = True
    if req.bio is not None:
        store.set_bio(ctx["user_id"], req.bio.strip()[:400] or None)
        changed = True
    if req.working_hours is not None:
        # NORMALIZED, never stored raw. The browser's shape is not trusted: an inverted range, a
        # 25th hour or overlapping blocks would each break the complement maths the calendar grid
        # and the slot suggester both run on. `{}` clears back to the default.
        store.set_working_hours(ctx["user_id"], _wh.normalize(req.working_hours) or None)
        changed = True
    if not changed:
        return _err(400, "Nothing to update.")
    return JSONResponse(_session_payload(ctx["user_id"], ctx.get("workspace_id")))


@router.post("/api/auth/onboard")
def onboard_profile(req: OnboardReq, ctx=Depends(deps.require_user)):
    """Complete the post-plan profile-setup step: set name/avatar (+optional title/bio) and mark the
    account onboarded so the gate clears. Idempotent — re-running just re-saves + keeps onboarded."""
    uid = ctx["user_id"]
    if req.name is not None:
        name = req.name.strip()
        if not name:
            return _err(400, "Please enter your name.")
        if len(name) > 80:
            return _err(400, "Name is too long (80 characters max).")
        store.set_name(uid, name)
    if req.avatar is not None:
        avatar = req.avatar.strip()
        if avatar and not _valid_avatar(avatar):
            return _err(400, "Invalid avatar.")
        previous = _current_avatar(uid)
        store.set_avatar(uid, avatar or None)
        _delete_photo_if_replaced(previous, avatar)
    if req.title is not None:
        store.set_title(uid, req.title.strip()[:120] or None)
    if req.bio is not None:
        store.set_bio(uid, req.bio.strip()[:400] or None)
    store.mark_onboarded(uid)
    return JSONResponse(_session_payload(uid, ctx.get("workspace_id")))


# ── uploaded profile / workspace photos ──────────────────────────────────────
# A real picture as your avatar, and a real image as the workspace logo. Both are stored on disk
# under an unguessable token and referenced from the EXISTING `users.avatar` / `workspaces.logo`
# column as `ph:<token>` — so nothing else in the app (session payload, team list, activity feed,
# live chat) needs to learn about a new field. The generated-art pickers are untouched: picking a
# character/mark just overwrites the id, and the replaced file is deleted.
#
# Security posture (mirrors livechat's upload/serve pair):
#   • every route requires a session; the avatar route writes ONLY ctx["user_id"], and the logo
#     route re-checks `manage_workspace` on the target workspace exactly like update_workspace().
#   • the body is read in bounded chunks and abandoned past the cap — never buffered whole first.
#   • the type is decided by OUR magic-byte sniff (+ a Pillow decode when available), never by the
#     client's filename or Content-Type. SVG is deliberately unsupported: it is active content.
#   • the served path is rebuilt from a strict `^[0-9a-f]{32}$` token + an extension WE chose, so a
#     traversal or an attacker-chosen suffix is structurally impossible; served with nosniff.
import secrets as _secrets
from pathlib import Path as _Path

_PHOTO_TOKEN_RX = _re.compile(r"^[0-9a-f]{32}$")
_PHOTO_DIR = _Path(_os.environ.get("AUTH_UPLOAD_DIR")
                   or (_Path(__file__).resolve().parent.parent / "auth_uploads")) / "photos"
_PHOTO_MAX_BYTES = int(_os.environ.get("AUTH_PHOTO_MAX_BYTES", str(5 * 1024 * 1024)))
_PHOTO_MAX_PIXELS = int(_os.environ.get("AUTH_PHOTO_MAX_PIXELS", "10000"))
# extension → media type. The extension is also the on-disk suffix, so this dict is the ONLY set of
# suffixes the serve route will ever look for.
_PHOTO_MEDIA = {"png": "image/png", "jpg": "image/jpeg", "gif": "image/gif", "webp": "image/webp"}
_PHOTO_RL_LIMIT = int(_os.environ.get("AUTH_PHOTO_RL_MAX", "12"))
_PHOTO_RL_WINDOW = int(_os.environ.get("AUTH_PHOTO_RL_WINDOW", "300"))   # seconds
_PHOTO_HUMAN_MAX = f"{_PHOTO_MAX_BYTES // (1024 * 1024)} MB"


def _sniff_image(data):
    """The file's REAL type from its magic bytes, or None. Never trusts the upload's filename or
    declared Content-Type. SVG/HTML/XML are absent on purpose — they are scriptable documents."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _decode_check(data):
    """Second opinion: actually decode the bytes with Pillow. Returns an error message, or None if
    the image is genuinely readable and sanely sized. Pillow missing → sniff-only (never blocks)."""
    try:
        import io
        from PIL import Image
    except Exception:                                   # noqa: BLE001 — optional dependency
        return None
    try:
        with Image.open(io.BytesIO(data)) as probe:
            probe.verify()                              # structural check; consumes the handle
        with Image.open(io.BytesIO(data)) as im:
            width, height = im.size
    except Exception:                                   # noqa: BLE001
        return "That file isn't a readable image."
    if width < 1 or height < 1:
        return "That image is empty."
    if width > _PHOTO_MAX_PIXELS or height > _PHOTO_MAX_PIXELS:
        return f"That image is too large ({width}×{height}); keep it under {_PHOTO_MAX_PIXELS}px per side."
    return None


async def _read_capped(upload):
    """Read the upload in chunks, giving up as soon as it exceeds the cap — so an oversized (or
    endless) body is never fully buffered in memory. Returns bytes, or None when over the cap."""
    buf = bytearray()
    while True:
        chunk = await upload.read(64 * 1024)
        if not chunk:
            return bytes(buf)
        buf += chunk
        if len(buf) > _PHOTO_MAX_BYTES:
            return None


def _store_photo(data, ext):
    """Write the bytes under a fresh unguessable token and return its `ph:<token>` identifier."""
    _PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    token = _secrets.token_hex(16)
    (_PHOTO_DIR / f"{token}.{ext}").write_bytes(data)
    return f"ph:{token}"


def _delete_photo(ident):
    """Best-effort removal of a photo that is no longer referenced. Never raises."""
    ident = (ident or "").strip()
    if not _PHOTO_RX.match(ident):
        return
    token = ident[3:]
    for ext in _PHOTO_MEDIA:
        try:
            (_PHOTO_DIR / f"{token}.{ext}").unlink(missing_ok=True)
        except Exception:                               # noqa: BLE001
            pass


def _delete_photo_if_replaced(prev, nxt):
    """Drop the old file only when the identifier actually changed — re-saving the same photo (the
    UI re-submits the current value on every profile save) must not delete the live image."""
    if prev and prev != (nxt or "").strip():
        _delete_photo(prev)


def _current_avatar(uid):
    return (store.get_user_by_id(uid) or {}).get("avatar") or ""


async def _accept_photo(upload, scope_key):
    """Shared upload pipeline: rate-limit → bounded read → sniff → decode-check → store.
    Returns (identifier, None) on success or (None, error_response)."""
    _rl_check(f"photo:{scope_key}", _PHOTO_RL_LIMIT, _PHOTO_RL_WINDOW)
    data = await _read_capped(upload)
    if data is None:
        return None, _err(413, f"That image is too large — the limit is {_PHOTO_HUMAN_MAX}.")
    if not data:
        return None, _err(400, "No image was uploaded.")
    ext = _sniff_image(data)
    if not ext:
        return None, _err(400, "Unsupported file type — upload a PNG, JPEG, GIF or WebP image.")
    problem = _decode_check(data)
    if problem:
        return None, _err(400, problem)
    return _store_photo(data, ext), None


@router.post("/api/auth/avatar/photo")
async def upload_avatar_photo(file: UploadFile = File(...), ctx=Depends(deps.require_user)):
    """Upload a real photo as YOUR avatar. Writes only the session's own user — there is no path
    by which a caller can set someone else's picture."""
    uid = ctx["user_id"]
    ident, failure = await _accept_photo(file, uid)
    if failure:
        return failure
    previous = _current_avatar(uid)
    store.set_avatar(uid, ident)
    _delete_photo_if_replaced(previous, ident)
    return JSONResponse(_session_payload(uid, ctx.get("workspace_id")))


@router.post("/api/workspaces/{workspace_id}/logo/photo")
async def upload_workspace_logo_photo(workspace_id: str, file: UploadFile = File(...),
                                      ctx=Depends(deps.require_user)):
    """Upload a real image as the workspace logo. Same authorization as update_workspace(): the
    caller must hold `manage_workspace` in THIS workspace, so a non-member (or a viewer) can't
    rebrand it."""
    ws_row = store.get_workspace_by_id(workspace_id)
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_workspace"):
        return _err(403, "You don't have permission to change workspace settings.")
    ident, failure = await _accept_photo(file, f"{ctx['user_id']}:{workspace_id}")
    if failure:
        return failure
    previous = (ws_row.get("logo") or "")
    store.update_workspace_meta(workspace_id, logo=ident)
    _delete_photo_if_replaced(previous, ident)
    _act("workspace.updated", title="Updated the workspace logo", category="workspace",
         actor=ctx.get("user"), workspace_id=workspace_id, target_type="workspace",
         target_id=workspace_id, target_label=ws_row.get("name"))
    payload = _session_payload(ctx["user_id"], ctx.get("workspace_id"))
    payload["logo"] = ident
    return JSONResponse(payload)


@router.get("/api/auth/photo/{token}")
def get_photo(token: str, ctx=Depends(deps.require_user)):
    """Serve an uploaded avatar / workspace logo. Session-gated (like every /api/auth route) and
    addressed by an unguessable token, which is only ever handed out on the records — user rows and
    workspace rows — that the caller can already read."""
    if not _PHOTO_TOKEN_RX.match(token or ""):
        return _err(404, "Not found.")
    for ext, media in _PHOTO_MEDIA.items():
        path = _PHOTO_DIR / f"{token}.{ext}"
        if path.is_file():
            # The token changes on every re-upload, so the bytes at a given URL are immutable —
            # cache privately and hard. nosniff keeps an intermediary from re-deriving a type.
            return FileResponse(path, media_type=media, headers={
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, max-age=604800, immutable",
            })
    return _err(404, "Not found.")


# ── presence / status ─────────────────────────────────────────────────────────
_PRESENCE_STATUSES = {"online", "away", "dnd", "in_call", "invisible"}
_PRESENCE_TTL = 90.0   # seconds without a heartbeat → others see you offline


class PresenceReq(BaseModel):
    status: str | None = None
    custom_text: str | None = None
    custom_emoji: str | None = None
    clear_custom: bool = False
    heartbeat: bool = False   # a bare heartbeat (no status/custom change) just refreshes last_active


def _effective_presence(r, now, is_me):
    """What a viewer sees for a user: their own real status when is_me; for OTHERS a stale heartbeat or an
    'invisible' choice both collapse to 'offline' (custom text hidden). Returns {status,custom_text,custom_emoji}."""
    if not r:
        return {"status": "online" if is_me else "offline", "custom_text": None, "custom_emoji": None}
    st = r.get("status") or "online"
    ct = r.get("custom_text") or None
    ce = r.get("custom_emoji") or None
    if is_me:
        return {"status": st, "custom_text": ct, "custom_emoji": ce}
    try:
        stale = (now - float(r.get("last_active") or 0)) > _PRESENCE_TTL
    except (TypeError, ValueError):
        stale = True
    if stale or st == "invisible":
        return {"status": "offline", "custom_text": None, "custom_emoji": None}
    return {"status": st, "custom_text": ct, "custom_emoji": ce}


@router.post("/api/presence")
def set_my_presence(req: PresenceReq, ctx=Depends(deps.require_user)):
    """Set my status / custom status (and heartbeat). A bare heartbeat just refreshes last_active.
    Best-effort + retry-once: presence is non-critical and writes can briefly collide (ArcadeDB MVCC 503
    'concurrent modification' / a create-race), so a failed write is swallowed — the next heartbeat lands."""
    uid = ctx["user_id"]
    bare_beat = req.heartbeat and req.status is None and req.custom_text is None and req.custom_emoji is None and not req.clear_custom
    status = req.status if (req.status in _PRESENCE_STATUSES) else None
    ct = (req.custom_text or "").strip()[:120] if req.custom_text is not None else None
    ce = (req.custom_emoji or "").strip()[:24] if req.custom_emoji is not None else None
    for attempt in range(2):
        try:
            if bare_beat:
                store.touch_presence(uid)
            else:
                store.set_presence(uid, status=status, custom_text=ct, custom_emoji=ce, clear_custom=req.clear_custom)
            break
        except Exception:
            if attempt == 0:
                continue   # retry once on a transient write conflict
            break          # give up silently — non-critical
    return JSONResponse({"ok": True})


@router.get("/api/presence")
def get_presence(ids: str = "", ctx=Depends(deps.require_user)):
    """Batch-fetch effective presence for a comma-separated set of user ids → {presence:{id:{...}}}.
    SEC (F086): only ids the caller can SEE are returned — self + members of the caller's active
    workspace. Presence/custom-status of users in other tenants is never disclosed (uuid ids are
    unguessable, but a former co-member could still know one); unknown ids are dropped. Fail CLOSED."""
    id_list = [x.strip() for x in (ids or "").split(",") if x.strip()][:300]
    me = ctx["user_id"]
    visible = {me}
    wsid = ctx.get("workspace_id")
    if wsid:
        try:
            for mu in store.list_members_with_users(wsid):
                uid = (mu.get("user") or {}).get("id")
                if uid:
                    visible.add(uid)
        except Exception:
            pass   # fail closed to self-only on a lookup hiccup
    id_list = [u for u in id_list if u in visible]
    rows = store.get_presence_many(id_list)
    now = time.time()
    out = {uid: _effective_presence(rows.get(uid), now, is_me=(uid == me)) for uid in id_list}
    return JSONResponse({"presence": out})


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
            # When this device was last USED, not just when it signed in — the thing that tells you
            # whether an unfamiliar row is a forgotten laptop or someone on your account right now.
            "last_seen_at": store.epoch_to_iso(store.to_epoch(s.get("last_seen_at"))),
            "expires_at": s.get("expires_at"),
            "current": s.get("id") == cur,
        })
    out.sort(key=lambda x: (x.get("last_seen_at") or x.get("created_at") or ""), reverse=True)
    out.sort(key=lambda x: 0 if x["current"] else 1)   # current device first
    return JSONResponse({"sessions": out})


@router.delete("/api/auth/sessions/{session_id}")
def revoke_session(session_id: str, request: Request, ctx=Depends(deps.require_user)):
    n = store.delete_session_by_id(session_id, ctx["user_id"])
    resp = JSONResponse({"ok": True, "revoked": n})
    if session_id == sec.sha256_hex(ctx["token"]):
        sec.clear_session_cookie(resp, request=request)   # revoked our own current session → effectively a logout
    # Revoking the LAST way in ends presence, exactly like a sign-out (see mark_signed_out).
    try:
        if n and not store.list_user_sessions(ctx["user_id"]):
            store.mark_signed_out(ctx["user_id"])
    except Exception:
        pass
    return resp


@router.post("/api/auth/sessions/revoke-others")
def revoke_other_sessions(ctx=Depends(deps.require_user)):
    store.delete_other_sessions(ctx["user_id"], sec.sha256_hex(ctx["token"]))
    return JSONResponse({"ok": True, "message": "Signed out of all other devices."})


@router.delete("/api/auth/account")
def delete_account(req: DeleteAccountReq, request: Request, ctx=Depends(deps.require_user)):
    """Permanently delete the signed-in user. Workspaces they OWN are deleted (data + DBs);
    membership in workspaces owned by others is removed. Password or Google-session confirmed."""
    # SEC-030-auth (F084): throttle the per-call confirmation/Argon2 verify (ip-keyed).
    _auth_rl(request, "delete-account")
    user = store.get_user_by_id(ctx["user_id"])
    if not user:
        return _err(404, "Account not found.")
    if (req.confirmation or "").strip().upper() != "DELETE":
        return _err(400, "Type DELETE to confirm account deletion.")
    if user.get("password_hash"):
        if not req.password:
            return _err(400, "Enter your password to delete this account.")
        ok, _ = sec.verify_password(user.get("password_hash"), req.password)
        if not ok:
            return _err(401, "Password is incorrect.")
    elif not user.get("google_sub"):
        # A passwordless non-Google account has no trustworthy credential to re-confirm with.
        # Fail closed rather than weakening deletion for an unexpected legacy identity shape.
        return _err(400, "This account needs a password before it can be deleted.")
    uid = user["id"]
    memberships = store.list_memberships(uid)
    # Delete tenant DBs before removing any identity data.  If a DROP fails, stop immediately:
    # the user stays intact and can retry, rather than leaving a live database with no owner row.
    for _, w in memberships:
        if w.get("owner_id") != uid:
            continue
        try:
            ws.delete_workspace(uid, w["id"])
            deps.invalidate_workspace(w["id"])
        except Exception as e:
            print(f"[account] delete stopped: workspace cleanup failed ({type(e).__name__})")
            return _err(503, "Couldn't fully delete every owned workspace. Your account was kept so you can retry.")
    # Leave any workspace owned by somebody else only after all personally owned tenant data is
    # safely gone.  The membership rows are scoped to this account and cannot affect other users.
    for _, w in memberships:
        if w.get("owner_id") != uid:
            store.remove_member(uid, w["id"])
    store.delete_user(uid)
    resp = JSONResponse({"ok": True, "message": "Account deleted."})
    sec.clear_session_cookie(resp, request=request)
    return resp


# ── workspaces ───────────────────────────────────────────────────────────────
@router.get("/api/workspaces")
def list_workspaces(ctx=Depends(deps.require_user)):
    return _session_payload(ctx["user_id"], ctx.get("workspace_id"))


# Workspace-logo ids. TWO families, both must pass:
#   'wa1'…'wa9'  — the PHOTO art logos (public/art/artN.jpg); this is what the picker offers now.
#   'w1'…'w100'  — the older generated water-art tiles. Retired from the picker but STILL ACCEPTED,
#                  because existing workspaces have one stored and every workspace update re-submits
#                  it — rejecting it here would 400 them out of renaming their own workspace.
# The old pattern was `^w\d{1,3}$`, which does not match 'wa1' ('a' is not a digit), so selecting any
# photo logo failed with "Invalid workspace logo."
#   'ph:<32 hex>' — an UPLOADED workspace logo (see the photo-upload block above). Same reason as
#                   the generated ids: every workspace save re-submits the current value.
_LOGO_RX = _re.compile(r"^(wa[1-9]|w\d{1,3})$")


def _valid_logo(v):
    return bool(_LOGO_RX.match(v) or _PHOTO_RX.match(v))


@router.post("/api/workspaces")
def create_workspace(req: CreateWsReq, ctx=Depends(deps.require_user)):
    # Invite-only: a not-yet-activated account cannot enter the product via the API (mirrors the UI gate).
    blocked = _require_code_verified(ctx)
    if blocked:
        return blocked
    # SEC (F091): throttle workspace-creation DDL per user BEFORE any heavy work, unconditional of
    # billing — a create→drop→create loop stays under the plan COUNT cap but churns CREATE/DROP
    # DATABASE. Raises 429 when the per-user budget is exceeded.
    _rl_check(f"ws_create:{ctx['user_id']}", _WS_CREATE_RL_LIMIT, _WS_CREATE_RL_WINDOW)
    logo = (req.logo or "").strip()
    if logo and not _valid_logo(logo):
        return _err(400, "Invalid workspace logo.")
    # Company policy is server-enforced. A company is established only by the first successful
    # corporate plan purchase; verification/login alone cannot create a company record.
    company_state = store.company_account_state(ctx["user_id"])
    if company_state.get("kind") == "verification_required":
        return _err(403, "Verify your work email before creating your company workspace.")
    if company_state.get("kind") == "company_candidate":
        return _err(402, "Choose a company plan before creating a workspace.")
    if company_state.get("kind") == "company_member":
        return _err(403, "Your company workspace is managed by its owner. Join it with an invite code instead.")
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
            workspace = ws.create_workspace(ctx["user_id"], req.name, logo=(logo or None),
                                            company_id=(company_state.get("company") or {}).get("id"))
        except ValueError as e:
            return _err(400, str(e))
        except Exception as e:
            print(f"[workspaces] create failed: {e}")
            return _err(500, "Could not create the workspace. Please try again.")
    store.set_session_workspace(ctx["token"], workspace["id"])   # auto-switch into it
    store.mark_onboarded(ctx["user_id"])   # entering a first workspace completes account setup (idempotent)
    _act("workspace.created", title="Created this workspace", category="workspace",
         detail=workspace.get("name"), actor=ctx.get("user"), db=workspace.get("db_name"),
         workspace_id=workspace["id"], target_type="workspace", target_id=workspace["id"],
         target_label=workspace.get("name"))
    return JSONResponse(_session_payload(ctx["user_id"], workspace["id"]))


@router.post("/api/workspaces/join")
def join_workspace(req: JoinWsReq, ctx=Depends(deps.require_user)):
    # Invite-only: a not-yet-activated account cannot join a workspace via the API either.
    blocked = _require_code_verified(ctx)
    if blocked:
        return blocked
    # Resolve the target workspace first so we can lock on its OWNER + check the OWNER's seat budget.
    # `by_invite` records whether the target was resolved by the SECRET invite code (vs an enumerable
    # slug) — a NEW join requires the code (F092).
    target = None
    by_invite = False
    if req.invite_code:
        target = store.get_workspace_by_invite(req.invite_code.strip())
        if target is not None:
            by_invite = True
    if target is None and req.slug:
        target = store.get_workspace_by_slug(ws.slugify(req.slug))
    owner = (target or {}).get("owner_id")
    # Gate a NEW code/slug join (existing members re-entering are exempt): (1) the plan must allow
    # teammates (Growth+), and (2) the joiner's email must be on the workspace's ORG DOMAIN — the
    # open code is domain-locked; a free-provider workspace admits people by email invite only.
    if target is not None and owner and store.get_membership(ctx["user_id"], target["id"]) is None:
        # Personal/free-mail users are independent billing principals.  They may join only after
        # selecting their own plan; verified company members instead consume their company owner's
        # shared seat and are intentionally exempt.  This is server-enforced, not merely hidden UI.
        try:
            from billing import entitlements as _bent
            join_allowed, join_reason = _bent.check_can_join_workspace(ctx["user_id"])
        except Exception as _e:
            print(f"[billing] join-account entitlement check failed: {type(_e).__name__}")
            return _err(503, "Could not verify your plan. Please try again.")
        if not join_allowed:
            return _err(402, join_reason)
        # SEC (F092): a NEW membership MUST present the workspace's SECRET invite code. A name-derived
        # slug is enumerable and returned in serialize(), so a matching org domain alone is
        # necessary-but-not-sufficient — otherwise any same-domain user could self-join a private
        # workspace (corp-finance vs corp-eng) by guessing its slug. Existing members re-entering by
        # slug are exempt (they already passed the membership check above). Fail CLOSED.
        if not by_invite:
            return _err(403, "You need this workspace's invite code to join.")
        ok_plan, why_plan = _plan_allows_members(owner)
        if not ok_plan:
            return _err(402, why_plan)
        # SUPER INVITE: when the workspace has open_invite ON, the code admits ANY email (skip the
        # org-domain lock). Otherwise the code is domain-locked / email-invite-only.
        if not target.get("open_invite"):
            org_dom = _org_domain(owner)
            joiner = ctx.get("user") or {}
            joiner_dom = sec.email_domain(joiner.get("email"))
            if org_dom is None:
                return _err(403, "This workspace admits teammates by email invitation only — ask an "
                                 "owner or admin to send you an invite.")
            # A password signup alone does not prove control of a corporate mailbox. Requiring the
            # same verified-email proof used for company ownership prevents an attacker who merely
            # typed a coworker's address from using a leaked domain invite code.
            if not joiner.get("email_verified"):
                return _err(403, "Verify your work email before using a company invite code.")
            if joiner_dom != org_dom:
                return _err(403, f"This invite code only works for @{org_dom} email addresses"
                                 + (f" (your account is @{joiner_dom})." if joiner_dom else "."))
    # Seat limit: a NEW member consumes a seat from the WORKSPACE OWNER's plan. FAIL-CLOSED +
    # per-owner lock so concurrent joins can't race past max_seats (TOCTOU).
    lock = _acct_lock(f"seat:{owner}") if owner else _acct_lock(f"seat:{ctx['user_id']}")
    with lock:
        was_new = target is not None and store.get_membership(ctx["user_id"], target["id"]) is None
        if was_new:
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
        # A code-joiner gets the workspace's configured default seat (so sharing the code as a
        # "power" workspace yields power seats, not chat). Owner can override per-member later.
        if was_new:
            try:
                from billing import store as _bstore
                _bstore.set_seat_type(ctx["user_id"], workspace["id"], (target.get("default_seat") or "chat"))
            except Exception as _e:
                print(f"[billing] join default-seat set failed: {_e}")
    store.set_session_workspace(ctx["token"], workspace["id"])
    store.mark_onboarded(ctx["user_id"])   # a joiner already has name+avatar → don't show ProfileSetup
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
    except LookupError as e:                       # SEC-036-auth: unresolvable workspace → fail closed
        return _err(404, str(e))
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


_OLD_TO_NEW_PERM = {
    "manage_members": "team.manage", "manage_roles": "workspace.settings",
    "manage_workspace": "workspace.settings", "manage_billing": "billing.manage",
    "manage_integrations": "integrations.manage", "manage_products": "products.edit",
    "view_data": "data.view", "export_data": "data.view", "run_investigations": "investigation.run",
}


def _can(ctx, ws_row, perm):
    """True if the caller holds `perm` in this workspace — via the NEW IAM model (maps the legacy perm
    key → the new one) so team/workspace mutations enforce the same admin-only rules as everything else.
    Owner of THIS workspace + platform super-admin always pass."""
    if not ws_row:
        return False
    try:
        from iam import authz as _authz
        from iam import core as _iam_core
        if _iam_core.is_platform_admin(ctx.get("user")):
            return True
        if ws_row.get("owner_id") == ctx.get("user_id"):
            return True
        wid = ws_row["id"]
        new_perm = _OLD_TO_NEW_PERM.get(perm, perm)
        return _authz.can_member(ctx.get("user_id"), wid, new_perm)   # per-user permission set
    except Exception:
        return False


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
        if logo and not _valid_logo(logo):
            return _err(400, "Invalid workspace logo.")
    store.update_workspace_meta(workspace_id, name=name, description=desc, logo=logo)
    # Switching back to a generated mark frees the uploaded file it replaces — after the write.
    if logo is not None:
        _delete_photo_if_replaced(ws_row.get("logo") or "", logo)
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


def _ws_custom_role_keys(ws_row):
    """The admin-created CUSTOM role keys for this workspace (lowercased) — the IAM named roles stored
    on `workspaces.custom_roles`. These are assignable to members alongside the system roles."""
    if not ws_row:
        return set()
    try:
        return {(cr.get("key") or "").strip().lower()
                for cr in (store.get_custom_roles(ws_row["id"]) or [])
                if (cr.get("key") or "").strip()}
    except Exception:
        return set()


def _assignable_role_ws(role, ws_row):
    """Resolve a submitted role to an assignable key for THIS workspace (system assignable + custom named
    roles), or None if it can't be assigned. Never returns owner."""
    rl = (role or "").strip().lower()
    if rl == "member":
        rl = "engineer"
    if not rl or rl == "owner":
        return None
    if roles_mod.is_assignable(rl) or rl in _ws_custom_role_keys(ws_row):
        return rl
    return None


def _team_payload(ctx):
    wid = ctx.get("workspace_id")
    ws_row = store.get_workspace_by_id(wid)
    is_owner = _is_ws_owner(ctx, ws_row)
    from iam import authz as _authz
    _total_perms = len(_authz.PERMISSION_KEYS)
    # PER-USER model: no roles. `team.view_members` is baseline and means literally "see the member
    # list", so every viewer receives the SAME roster rows and reads them in the same table — the
    # difference is that a viewer can't act on them (the UI renders it read-only). Only the
    # MANAGEMENT payload below (plan, seat budget, invitations, invite code) is gated on team.manage.
    _eff = _authz.effective_for_ctx(ctx)
    can_manage = "team.manage" in _eff
    roster = store.list_members_with_users(wid)
    # The "Last active" column used to render the JOIN DATE because no last-active field existed in
    # this payload. It exists now — the merged presence/request/sign-in answer, the same one the admin
    # back-office reads, so the two can never disagree about a person.
    #
    # respect_invisible=True because this is a PEER surface: the status dot in the very same row runs
    # through _effective_presence, which collapses 'invisible' to offline. Without this the column
    # would read "Online now" beside a dot saying offline — a visible contradiction, and a broken
    # promise ("appear offline to EVERYONE").
    activity = store.last_active_map([mu["user"] for mu in roster], respect_invisible=True)
    members = []
    for mu in roster:
        m, u = mu["member"], mu["user"]
        m_owner = bool(ws_row and u["id"] == ws_row.get("owner_id"))
        pcount = _total_perms if m_owner else len(_authz.member_permission_set(u["id"], wid))
        act = activity.get(u["id"]) or {}
        members.append({
            "user_id": u["id"], "name": u.get("name"), "email": u.get("email"),
            "avatar": u.get("avatar"), "title": u.get("title") or "", "bio": u.get("bio") or "",
            "tag": m.get("tag"), "joined_at": m.get("joined_at"),
            "seat_type": (m.get("seat_type") or "chat"),   # 'chat' (Max) | 'power'
            "is_owner": m_owner, "is_me": u["id"] == ctx["user_id"],
            "last_active_at": act.get("at_iso"),
            "last_active_source": act.get("source"),
            "online": bool(act.get("online")),
            "perm_count": pcount, "total_perms": _total_perms,
        })
    can_manage_billing = "billing.manage" in _eff

    # Plan + seat budget (account-level, on the workspace OWNER) — MANAGEMENT info: it is only read,
    # and only shipped, for a team manager (a viewer's payload carries no billing telemetry at all,
    # and the two billing lookups are skipped for them). Best-effort (billing may be off).
    plan_info, seats = None, {"used": len(members), "limit": None}
    if can_manage:
        try:
            from billing import entitlements as _bent
            if _bent.billing_enabled() and ws_row:
                _plan = _bent.plan_for(ws_row.get("owner_id"))
                if _plan:
                    plan_info = {"key": _plan.key, "name": _plan.name,
                                 "max_seats": _plan.max_seats, "signals_per_day": _plan.signals_per_day,
                                 "chat_seat_mo": _plan.chat_seat_mo, "power_seat_mo": _plan.power_seat_mo}
                    seats["limit"] = _plan.max_seats
                from billing import store as _bstore
                seats["used"] = _bstore.count_account_seats(ws_row.get("owner_id"))
        except Exception as _e:
            print(f"[billing] team plan info skipped: {_e}")

    invites = []
    if can_manage and wid:
        for inv in store.list_invitations(wid):
            invites.append({"id": inv.get("id"), "email": inv.get("email"),
                            "seat_type": inv.get("seat_type") or "chat",
                            "created_at": inv.get("created_at")})

    return {
        "workspace": ({"id": ws_row.get("id"), "name": ws_row.get("name"), "slug": ws_row.get("slug")}
                      if ws_row else None),
        "members": members,
        "invitations": invites,
        "seat_types": [{"key": "chat", "label": "Max seat", "desc": "Full AI chat + investigations"},
                       {"key": "power", "label": "Power seat", "desc": "Data & dashboards, no AI chat"}],
        # Plan name + seat budget are management info — a plain seat member never sees them.
        "plan": (plan_info if can_manage else None),
        "seats": (seats if can_manage else None),
        "is_owner": is_owner,
        "can_manage_members": can_manage,
        "can_manage_billing": can_manage_billing,
        "invite_code": ws_row.get("invite_code") if (can_manage and ws_row) else None,
        "default_seat": ((ws_row.get("default_seat") or "chat") if ws_row else "chat"),  # seat for code-joiners
        "org_domain": (_org_domain(ws_row.get("owner_id")) if ws_row else None),  # None = code is email-invite-only
        "open_invite": (bool(ws_row.get("open_invite")) if ws_row else False),     # super invite: any email may join
        # Also management info (it only ever gates the invite affordances, which a viewer never sees).
        "plan_allows_members": (_plan_allows_members(ws_row.get("owner_id"))[0]
                                if (can_manage and ws_row) else False),
    }


@router.get("/api/team")
def get_team(ctx=Depends(deps.require_user)):
    from iam import authz as _authz
    if "team.view_members" not in _authz.effective_for_ctx(ctx):
        return _err(403, "You don't have permission to view workspace members.")
    return JSONResponse(_team_payload(ctx))


@router.post("/api/team/members/{user_id}/role")
def change_member_role(user_id: str, req: RoleReq, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(ctx["workspace_id"])
    if not _is_ws_owner(ctx, ws_row):
        return _err(403, "Only the workspace owner can change roles.")
    role = _assignable_role_ws(req.role, ws_row)
    if role is None:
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


# ── seats + email invitations ─────────────────────────────────────────────────
_SEAT_TYPES = ("chat", "power")


@router.post("/api/team/members/{user_id}/seat-type")
def set_member_seat_type(user_id: str, req: SeatTypeReq, ctx=Depends(deps.require_user)):
    """Configure a member's seat: 'chat' (Max — full AI) or 'power' (no AI chat). OWNER-ONLY: the seat is
    the billing/AI ceiling, so only the workspace owner (or a platform super-admin) can change it — a
    non-owner delegate must not be able to self-upgrade to a Max seat and unlock AI the ceiling blocks."""
    ws_row = store.get_workspace_by_id(ctx.get("workspace_id"))
    if not ws_row:
        return _err(404, "Workspace not found.")
    from iam import core as _iam_core
    if not (_iam_core.is_platform_admin(ctx.get("user")) or ws_row.get("owner_id") == ctx.get("user_id")):
        return _err(403, "Only the workspace owner can change seats.")
    st = (req.seat_type or "").strip().lower()
    if st not in _SEAT_TYPES:
        return _err(400, "Invalid seat type.")
    is_member = store.get_membership(user_id, ws_row["id"]) is not None or user_id == ws_row.get("owner_id")
    if not is_member:
        return _err(404, "That person isn't a member of this workspace.")
    from billing import store as _bstore
    _bstore.set_seat_type(user_id, ws_row["id"], st)
    _mn = _member_name(user_id)
    _act("team.seat_changed", title=f"Set {_mn}'s seat", category="team",
         detail=("Max seat" if st == "chat" else "Power seat"), actor=ctx.get("user"),
         target_type="member", target_id=user_id, target_label=_mn, meta={"seat_type": st})
    return JSONResponse(_team_payload(ctx))


@router.post("/api/team/join-default")
def set_join_default_seat(req: JoinDefaultReq, ctx=Depends(deps.require_user)):
    """Set the role + seat that new members get when they join via the generic invite CODE. Manager+ only."""
    ws_row = store.get_workspace_by_id(ctx.get("workspace_id"))
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_members"):
        return _err(403, "You don't have permission to manage invitations.")
    st = (req.seat_type or "").strip().lower()
    if st not in _SEAT_TYPES:
        return _err(400, "Invalid seat type.")
    role = _assignable_role_ws(req.role or ws_row.get("default_role") or "engineer", ws_row) or "engineer"
    store.set_join_defaults(ws_row["id"], role, st)
    _act("team.join_defaults_changed", title="Updated invite-link settings", category="team",
         detail=f"{role.title()} · {'Max seat' if st == 'chat' else 'Power seat'}", actor=ctx.get("user"),
         target_type="workspace", target_id=ws_row["id"], target_label=ws_row.get("name"))
    return JSONResponse(_team_payload(ctx))


@router.post("/api/team/open-invite")
def set_open_invite_ep(req: OpenInviteReq, ctx=Depends(deps.require_user)):
    """SUPER INVITE toggle: when ON, anyone with ANY email can join via the invite code (bypasses the
    org-domain restriction). Manager+ only."""
    ws_row = store.get_workspace_by_id(ctx.get("workspace_id"))
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_members"):
        return _err(403, "You don't have permission to manage invitations.")
    store.set_open_invite(ws_row["id"], req.open)
    _act("team.open_invite_changed", title=("Enabled super invite" if req.open else "Disabled super invite"),
         category="team", detail=("Anyone with any email can join via the code" if req.open else "Code restored to email/domain restriction"),
         actor=ctx.get("user"), target_type="workspace", target_id=ws_row["id"], target_label=ws_row.get("name"))
    return JSONResponse(_team_payload(ctx))


@router.post("/api/team/invite")
def invite_member(req: InviteReq, ctx=Depends(deps.require_user)):
    """Invite a teammate by EMAIL with a role + seat type. Manager+ only. Returns the refreshed team
    payload (+ a dev link when no mailer is configured)."""
    ws_row = store.get_workspace_by_id(ctx.get("workspace_id"))
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_members"):
        return _err(403, "You don't have permission to invite people.")
    email = sec.normalize_email(req.email)
    if not sec.valid_email(email):
        return _err(400, "Please enter a valid email address.")
    role = _assignable_role_ws(req.role or "engineer", ws_row)
    if role is None:
        return _err(400, "That role can't be assigned.")
    seat_type = (req.seat_type or "chat").strip().lower()
    if seat_type not in _SEAT_TYPES:
        seat_type = "chat"
    # already a member?
    existing_user = store.get_user_by_email(email)
    if existing_user and store.get_membership(existing_user["id"], ws_row["id"]) is not None:
        return _err(409, "That person is already a member of this workspace.")
    # plan must support teammates (Starter is single-seat)
    okp, whyp = _plan_allows_members(ws_row.get("owner_id"))
    if not okp:
        return _err(402, whyp)
    # seat budget (the OWNER's plan) — fail-closed
    try:
        from billing import entitlements as _bent
        ok, reason = _bent.check_can_add_seat(ws_row.get("owner_id"))
    except Exception as _e:
        print(f"[billing] invite seat check failed: {_e}")
        ok, reason = (False, "Could not verify seat availability. Please try again.") if _billing_on() else (True, None)
    if not ok:
        return _err(402, reason)
    token, _iid = store.create_invitation(ws_row["id"], email, role, seat_type, ctx["user_id"])
    delivered, _ = mailer.send_invitation(email, token, ws_row.get("name"),
                                          inviter=(ctx.get("user") or {}).get("name"), seat_type=seat_type)
    dev_link = None
    if not delivered and mailer.dev_links_enabled():
        dev_link = f"{mailer.APP_URL}/#invite_token={token}"   # SEC-026: token in fragment
    _act("team.invited", title=f"Invited {email}", category="team",
         detail=("Max seat" if seat_type == "chat" else "Power seat"), actor=ctx.get("user"),
         target_type="member", target_label=email, meta={"role": role, "seat_type": seat_type})
    payload = _team_payload(ctx)
    payload["invited_email"] = email
    if dev_link:
        payload["dev_invite_link"] = dev_link
    return JSONResponse(payload)


@router.delete("/api/team/invites/{invite_id}")
def revoke_team_invite(invite_id: str, ctx=Depends(deps.require_user)):
    ws_row = store.get_workspace_by_id(ctx.get("workspace_id"))
    if not ws_row:
        return _err(404, "Workspace not found.")
    if not _can(ctx, ws_row, "manage_members"):
        return _err(403, "You don't have permission to manage invitations.")
    store.revoke_invitation(invite_id, ws_row["id"])
    return JSONResponse(_team_payload(ctx))


@router.post("/api/workspaces/accept-invite")
def accept_invite(req: AcceptInviteReq, ctx=Depends(deps.require_user)):
    """Accept an email invitation: the signed-in user (whose email must match the invite) joins the
    workspace with the invited role + seat type. Seat cap re-checked fail-closed + per-owner locked."""
    inv = store.get_invitation_by_token(req.token)
    if not inv or inv.get("status") != "pending":
        return _err(400, "This invitation is invalid, already used, or expired.")
    me = store.get_user_by_id(ctx["user_id"]) or {}
    if sec.normalize_email(inv.get("email")) != sec.normalize_email(me.get("email")):
        return _err(403, "This invitation was sent to a different email address.")
    wid = inv.get("workspace_id")
    ws_row = store.get_workspace_by_id(wid)
    if not ws_row:
        return _err(404, "That workspace no longer exists.")
    # already a member → just consume + switch in (idempotent)
    if store.get_membership(ctx["user_id"], wid) is not None:
        store.accept_invitation(req.token)
        store.set_session_workspace(ctx["token"], wid)
        store.mark_onboarded(ctx["user_id"])
        store.set_code_verified(ctx["user_id"])   # invited teammate is authorized by the invitation
        return JSONResponse(_session_payload(ctx["user_id"], wid))
    # A personal account must select its own plan before a new email invitation can consume a
    # workspace seat.  Company seats remain company-funded, as determined centrally by billing.
    try:
        from billing import entitlements as _bent
        join_allowed, join_reason = _bent.check_can_join_workspace(ctx["user_id"])
    except Exception as _e:
        print(f"[billing] invite-account entitlement check failed: {type(_e).__name__}")
        return _err(503, "Could not verify your plan. Please try again.")
    if not join_allowed:
        return _err(402, join_reason)
    owner = ws_row.get("owner_id")
    okp, whyp = _plan_allows_members(owner)
    if not okp:
        return _err(402, whyp)
    with _acct_lock(f"seat:{owner}"):
        try:
            from billing import entitlements as _bent
            ok, reason = _bent.check_can_add_seat(owner)
        except Exception as _e:
            print(f"[billing] accept-invite seat check failed: {_e}")
            ok, reason = (False, "Could not verify seat availability. Please try again.") if _billing_on() else (True, None)
        if not ok:
            return _err(402, reason)
        row = store.accept_invitation(req.token)   # atomic single-use
        if not row:
            return _err(400, "This invitation is invalid, already used, or expired.")
        store.add_member(ctx["user_id"], wid, role=roles_mod.normalize_role(row.get("role")), tag="joined")
        from billing import store as _bstore
        _bstore.set_seat_type(ctx["user_id"], wid, (row.get("seat_type") or "chat"))
    store.set_session_workspace(ctx["token"], wid)
    store.mark_onboarded(ctx["user_id"])   # a joiner already has name+avatar → don't show ProfileSetup
    store.set_code_verified(ctx["user_id"])   # invited teammate is authorized by the invitation
    _act("workspace.joined", title="Joined this workspace", category="workspace",
         detail=ws_row.get("name"), actor=deps._public_user(me), db=ws_row.get("db_name"),
         workspace_id=wid, target_type="workspace", target_id=wid, target_label=ws_row.get("name"))
    return JSONResponse(_session_payload(ctx["user_id"], wid))
