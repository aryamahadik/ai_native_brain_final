"""Raw ASGI middleware: session resolution + DB-routing context + the 401 gate.

WHY raw ASGI (not Starlette BaseHTTPMiddleware): we must set the active-workspace contextvars in
the SAME task that then runs the route, so they propagate into the endpoint and its
run_in_threadpool workers (and stay set for the whole duration of a streaming SSE response).
BaseHTTPMiddleware runs the endpoint in a detached task and would not propagate the contextvar.

ORDERING: this must sit INSIDE CORSMiddleware (CORS outermost) so the 401 it emits still gets the
Access-Control-* headers — otherwise the browser can't read the 401. In server.py, add this
BEFORE the CORS add (Starlette makes the last-added middleware outermost).

The gate is controlled by AUTH_REQUIRED (default ON). When OFF, no request is ever blocked and an
unauthenticated request simply runs unscoped (global atmos) — the app behaves exactly as before.
"""
import ipaddress
import json
import os
from http.cookies import SimpleCookie

from anyio import to_thread

from . import context as ctxmod
from . import deps
from . import security as sec
from security.db_creds import _is_production


def _auth_required():
    return os.environ.get("AUTH_REQUIRED", "1") == "1"


def _is_loopback_client(scope):
    """True only when the ASGI peer address is loopback (127.0.0.0/8 or ::1, incl. IPv4-mapped IPv6).
    Fails CLOSED: a missing/undecodable client tuple is treated as non-loopback."""
    client = scope.get("client")
    if not client:
        return False
    host = client[0]
    if not host:
        return False
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        ip = mapped
    return ip.is_loopback


def _internal_ok(scope):
    """A LOOPBACK self-call from the agent's own tools (agentloop -> local /api endpoints, e.g. the web-scrape
    search/start/status) carries a per-process secret header set by server.py. When it matches, the request
    bypasses the user gate — the token never leaves the process, so it cannot be forged by an external client.
    Without this the cookie-less self-calls are 401'd and the scrape never runs.

    Defense-in-depth: the token is honored ONLY from a loopback peer (127.0.0.1/::1). The self-calls always
    originate in-process on loopback, so this preserves functionality while making the "cannot be forged by an
    external client" guarantee hold unconditionally — even if the listener is ever bound to a non-loopback
    interface and the token leaks (logs/env/subprocess), a remote client's header can no longer bypass auth."""
    tok = os.environ.get("ATMOS_INTERNAL_TOKEN")
    if not tok:
        return False
    if not _is_loopback_client(scope):
        return False
    import hmac
    for name, value in scope.get("headers", []):
        if name == b"x-atmos-internal":
            try:
                return hmac.compare_digest(value.decode("latin-1"), tok)
            except Exception:
                return False
    return False


# Paths reachable WITHOUT a session.
_PUBLIC_EXACT = {
    "/", "/health",
    "/api/auth/signup", "/api/auth/login", "/api/auth/forgot", "/api/auth/reset",
    "/api/auth/confirm-email-change",
    # Book-a-demo from the (static, unauthenticated) marketing site — no session, no workspace.
    "/api/demo/request",
    # Google Sign-In: the flow STARTS unauthenticated, so login/callback + the providers probe
    # must be reachable without a session. They only ever MINT a session — they never read data.
    "/api/auth/providers", "/api/auth/google/login", "/api/auth/google/callback",
    # LiveKit Cloud → our meeting webhook: NO session cookie (server-to-server). It is authenticated by
    # the LiveKit-signed JWT (verified against LIVEKIT_API_SECRET in the handler), not by our session.
    "/api/meetings/webhook",
    # The transcription agent → our transcript ingest: server-to-server, authenticated by a shared
    # X-Meeting-Agent-Token (== MEETING_AGENT_TOKEN), verified in the handler — NOT by a session cookie.
    # (agent-caption is where the whisper agent actually POSTs each utterance; without it the session gate
    # rejects every caption with 401 "Not authenticated" and the transcript never saves.)
    "/api/meetings/transcript", "/api/meetings/agent-caption",
    # Website-logo relay (server.py `api_favicon`). Returns nothing but a PUBLIC favicon for a
    # public hostname, and it renders on pre-session surfaces (login/marketing) as well as inside
    # the app — gating it there would just put the letter-tile placeholder back.
    "/api/favicon",
    # Email opt-out. Reached from a link inside a delivered email, so there is no session and no
    # workspace — the recipient may not even be signed in on that device. It is authenticated by an
    # HMAC over the user id (auth/unsubscribe.py); GET only renders a confirmation page, the POST
    # performs the write, so a mail-security link scanner cannot silently unsubscribe anyone.
    "/api/email/unsubscribe",
}

# OpenAPI schema + Swagger/ReDoc UI. These enumerate the ENTIRE route/param/schema surface (admin,
# billing, webhook receivers, …) — pure reconnaissance if exposed anonymously. So they are public
# ONLY outside production; in production they inherit the auth gate (require a session), which the
# app's built-in docs routes then serve only to authenticated callers.
_DOCS_EXACT = {"/docs", "/openapi.json", "/redoc"}


def _is_public(path):
    if path in _PUBLIC_EXACT:
        return True
    # Inbound integration webhooks: server-to-server (no session cookie). Authenticated by the
    # unguessable per-connection token in the path (+ optional HMAC signature verified in the
    # handler), not by our session — exactly like the meeting webhook above.
    if path.startswith("/api/webhooks/ingest/"):
        return True
    # Brand images referenced from inside delivered email. The recipient's mail client has no
    # session, and these are public logos — gating them just yields broken images in every inbox.
    if path.startswith("/api/brand/"):
        return True
    # Docs/schema/UI: exposed WITHOUT a session only in dev (exact-prefix with a slash on the
    # sub-assets, so /docs-secret can't slip through). In production they require auth.
    if not _is_production():
        if path in _DOCS_EXACT or path.startswith("/docs/"):
            return True
    return False


def _allowed_without_workspace(path):
    """Endpoints an authed user may call BEFORE picking a workspace (onboarding + plan selection).
    Admins manage the platform globally, so /api/admin is always allowed without an active workspace.

    Match on SEGMENT boundaries (exact base or base + '/'), mirroring how _is_public handles /docs vs
    /docs/. An unbounded startswith() prefix is a latent isolation footgun: a future workspace-scoped
    data route with a shared prefix (e.g. /api/workspaces-export, /api/billing-usage, /api/admin-metrics)
    would silently bypass the fail-closed no-workspace gate and read/write the GLOBAL atmos fallback."""
    if path.startswith("/api/auth/"):
        return True
    # /api/access/verify-code is redeemed by a freshly-signed-up user who has no workspace yet (the
    # invite-only gate runs BEFORE workspace selection). It is authenticated but workspace-independent.
    for base in ("/api/workspaces", "/api/billing", "/api/admin", "/api/access"):
        if path == base or path.startswith(base + "/"):
            return True
    return False


def _cookie_token(scope):
    for name, value in scope.get("headers", []):
        if name == b"cookie":
            jar = SimpleCookie()
            try:
                jar.load(value.decode("latin-1"))
            except Exception:
                return None
            morsel = jar.get(sec.SESSION_COOKIE)
            return morsel.value if morsel else None
    return None


def _security_headers_send(send):
    """Wrap the ASGI send so every response (incl. the gate's own 401/409) carries baseline
    security headers the app sets nowhere else: MIME-sniff, clickjacking and referrer hardening,
    plus HSTS in production. Idempotent — never overrides a header a downstream route already set."""
    async def _wrapped(message):
        if message.get("type") == "http.response.start":
            headers = list(message.get("headers", []))
            present = {name.lower() for name, _ in headers}
            extra = [
                (b"x-content-type-options", b"nosniff"),
                (b"x-frame-options", b"DENY"),
                (b"referrer-policy", b"strict-origin-when-cross-origin"),
                (b"content-security-policy", b"frame-ancestors 'none'"),
            ]
            if _is_production():
                extra.append((b"strict-transport-security", b"max-age=63072000; includeSubDomains"))
            for name, value in extra:
                if name not in present:
                    headers.append((name, value))
            message = {**message, "headers": headers}
        await send(message)
    return _wrapped


async def _send_json(send, status, payload):
    body = json.dumps(payload).encode()
    await send({
        "type": "http.response.start",
        "status": status,
        "headers": [(b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode())],
    })
    await send({"type": "http.response.body", "body": body})


# CSRF: methods that never change state (also covers the CORS preflight).
_CSRF_SAFE_METHODS = {"GET", "HEAD", "OPTIONS", "TRACE"}

# CSRF-EXEMPT paths (the Origin allowlist check is skipped for these). LOGOUT: only clears the caller's
# OWN cookie (a forced logout is a trivial annoyance, and blocking it strands stale sessions). IMPERSONATE
# BEGIN (POST): its body carries a one-time, short-TTL, issuing-admin-BOUND token — a stronger anti-CSRF
# secret than Origin (an attacker can't forge it), and the page that POSTs it is served same-origin from
# this API, whose origin is not in the first-party (frontend) allowlist.
_CSRF_EXEMPT = {"/api/auth/logout", "/api/admin/impersonate/begin"}


def _origin_header(scope):
    for name, value in scope.get("headers", []):
        if name == b"origin":
            try:
                return value.decode("latin-1")
            except Exception:
                return None
    return None


class AuthMiddleware:
    def __init__(self, app, allowed_origins=None):
        self.app = app
        # First-party origin allowlist (shared with CORS) for the CSRF Origin-check below.
        self._origins = set(allowed_origins or [])

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        # Baseline security headers on EVERY http response, including the gate's 401/409 below.
        send = _security_headers_send(send)

        path = scope.get("path", "")
        method = scope.get("method", "GET")

        # 1) resolve the session (off the event loop — it does sync DB I/O)
        token = _cookie_token(scope)
        ctx = None
        if token:
            try:
                ctx = await to_thread.run_sync(deps.resolve, token)
            except Exception as e:
                print(f"[auth.middleware] session resolve error: {e}")
                ctx = None

        # 1b) CSRF defense-in-depth (does NOT rely on SameSite alone — survives a future SameSite=None
        # cross-domain deploy): a STATE-CHANGING request that carries a SESSION COOKIE and a browser
        # Origin must come from an allowlisted first-party origin. Server-to-server callers (webhooks)
        # send no Origin and carry no victim cookie; loopback self-calls are cookie-less — both are
        # unaffected. Fails open only if no allowlist is configured (matches CORS).
        # LOGOUT is exempt: it only clears the caller's OWN session cookie (idempotent, no data touched),
        # so a cross-site "forced logout" is a trivial annoyance, not a breach — and a user must ALWAYS be
        # able to sign out. Blocking it here is how a stale session survives (the 403 stops the cookie
        # clear), so the exemption is a correctness fix, not a weakening.
        if (token and method not in _CSRF_SAFE_METHODS and self._origins
                and path not in _CSRF_EXEMPT):
            origin = _origin_header(scope)
            if origin and origin not in self._origins:
                return await _send_json(send, 403, {"detail": "Cross-origin request blocked", "code": "csrf"})

        # 2) bind request context + DB routing
        scope.setdefault("state", {})["auth"] = ctx
        if ctx:
            # Always bind the request's USER (for activity attribution / who-did-it), even when the
            # session has no active workspace yet (onboarding) — db_name is then None, so DB routing
            # correctly falls back to the global default, exactly as before. Previously a
            # workspace-less authed request reset the user to None.
            ctxmod.set_active(ctx.get("db_name"), ctx.get("kg_db_name"),
                              ctx.get("workspace_id"), ctx.get("user"))
        else:
            ctxmod.reset_active()

        # 3) gate
        if _auth_required() and method != "OPTIONS" and not _is_public(path) and not _internal_ok(scope):
            if not ctx:
                return await _send_json(send, 401, {"detail": "Not authenticated"})
            # Authenticated but no active workspace → only auth + workspace endpoints are allowed.
            # Fail CLOSED on data routes so a workspace-less session can't read the global atmos via
            # a direct API call (the frontend already routes such a user to onboarding).
            if not ctx.get("workspace_id") and not _allowed_without_workspace(path):
                return await _send_json(send, 409, {"detail": "No active workspace", "code": "no_workspace"})
            # SEC-036-auth: fail CLOSED on the inconsistent state where a workspace IS bound to the
            # session but its DB name could NOT be resolved (deleted/renamed/unreadable workspace row).
            # Without this a data route would silently fall back to the GLOBAL atmos (set_active got a
            # None db_name above) — a cross-tenant leak. deps.resolve normally nulls workspace_id in
            # this case; this is the defense-in-depth backstop if it ever survives.
            if (ctx.get("workspace_id") and not ctx.get("db_name")
                    and not _allowed_without_workspace(path)):
                return await _send_json(send, 409, {"detail": "Workspace unavailable", "code": "no_workspace"})

        try:
            await self.app(scope, receive, send)
        finally:
            ctxmod.reset_active()
