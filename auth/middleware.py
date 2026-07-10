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
import json
import os
from http.cookies import SimpleCookie

from anyio import to_thread

from . import context as ctxmod
from . import deps
from . import security as sec


def _auth_required():
    return os.environ.get("AUTH_REQUIRED", "1") == "1"


def _internal_ok(scope):
    """A LOOPBACK self-call from the agent's own tools (agentloop -> local /api endpoints, e.g. the web-scrape
    search/start/status) carries a per-process secret header set by server.py. When it matches, the request
    bypasses the user gate — the token never leaves the process, so it cannot be forged by an external client.
    Without this the cookie-less self-calls are 401'd and the scrape never runs."""
    tok = os.environ.get("ATMOS_INTERNAL_TOKEN")
    if not tok:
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
    # Google Sign-In: the flow STARTS unauthenticated, so login/callback + the providers probe
    # must be reachable without a session. They only ever MINT a session — they never read data.
    "/api/auth/providers", "/api/auth/google/login", "/api/auth/google/callback",
    # LiveKit Cloud → our meeting webhook: NO session cookie (server-to-server). It is authenticated by
    # the LiveKit-signed JWT (verified against LIVEKIT_API_SECRET in the handler), not by our session.
    "/api/meetings/webhook",
    # The transcription agent → our transcript ingest: server-to-server, authenticated by a shared
    # X-Agent-Token (== MEETING_AGENT_TOKEN), not a session.
    "/api/meetings/transcript",
    "/docs", "/openapi.json", "/redoc",
}


def _is_public(path):
    if path in _PUBLIC_EXACT:
        return True
    # Inbound integration webhooks: server-to-server (no session cookie). Authenticated by the
    # unguessable per-connection token in the path (+ optional HMAC signature verified in the
    # handler), not by our session — exactly like the meeting webhook above.
    if path.startswith("/api/webhooks/ingest/"):
        return True
    # docs sub-assets only (exact-prefix with a slash, so /docs-secret can't slip through the gate)
    return path.startswith("/docs/")


def _allowed_without_workspace(path):
    """Endpoints an authed user may call BEFORE picking a workspace (onboarding + plan selection).
    Admins manage the platform globally, so /api/admin is always allowed without an active workspace."""
    return (path.startswith("/api/auth/") or path.startswith("/api/workspaces")
            or path.startswith("/api/billing") or path.startswith("/api/admin"))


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


async def _send_json(send, status, payload):
    body = json.dumps(payload).encode()
    await send({
        "type": "http.response.start",
        "status": status,
        "headers": [(b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode())],
    })
    await send({"type": "http.response.body", "body": body})


class AuthMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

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

        # 2) bind request context + DB routing
        scope.setdefault("state", {})["auth"] = ctx
        if ctx and ctx.get("db_name"):
            ctxmod.set_active(ctx["db_name"], ctx["kg_db_name"], ctx.get("workspace_id"), ctx.get("user"))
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
