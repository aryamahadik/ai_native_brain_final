"""Per-request active-workspace DB routing via contextvars.

The whole point of workspace isolation is that a single in-process request must target the
ACTIVE workspace's databases (`ws_<slug>` / `ws_<slug>_kg`) instead of the global `atmos` /
`atmos_kg`, WITHOUT threading a `request` object through hundreds of existing call sites.

A `contextvars.ContextVar` is the right tool: the ASGI auth middleware sets it once per request
(in the SAME async task that then calls the route), and it propagates across `await` boundaries
and into `run_in_threadpool` (Starlette copies the context into the worker thread). So
server.py's `arcade_query`/`arcade_kg`/`arcade_command` — and the subprocess `BRAIN_DB` env —
just read `active_db()` / `active_kg_db()`, falling back to the global default when unset
(unauthenticated paths, the AUTH_REQUIRED=0 escape hatch, or a user with no active workspace).

NOTE: this MUST be set from a raw ASGI middleware, not Starlette's BaseHTTPMiddleware — the
latter runs the endpoint in a detached task whose context is forked before `call_next`, so a
contextvar set there does not reach the endpoint. The raw ASGI middleware in auth/middleware.py
sets it inline before `await self.app(...)`, which propagates correctly.
"""
import contextvars

# None = "no active workspace" → callers fall back to the global default DB.
_active_db = contextvars.ContextVar("atmos_active_db", default=None)
_active_kg_db = contextvars.ContextVar("atmos_active_kg_db", default=None)
_active_workspace_id = contextvars.ContextVar("atmos_active_workspace_id", default=None)
# The signed-in user {id, name, email, …} for this request, or None when unauthenticated. Set by the
# same middleware that binds the DBs, so any handler (even ones with no `ctx` dependency — chat,
# investigate, scrape, brain) can attribute an activity-log event to "who did it" without threading a
# request object through. Read with active_user().
_active_user = contextvars.ContextVar("atmos_active_user", default=None)


def set_active(db_name, kg_db_name, workspace_id=None, user=None):
    """Bind the active workspace's DB names (+ the request's user) for the current context."""
    _active_db.set(db_name)
    _active_kg_db.set(kg_db_name)
    _active_workspace_id.set(workspace_id)
    _active_user.set(user)


def reset_active():
    _active_db.set(None)
    _active_kg_db.set(None)
    _active_workspace_id.set(None)
    _active_user.set(None)


def active_db():
    """The active workspace's atmos-equivalent DB name, or None if unscoped."""
    return _active_db.get()


def active_kg_db():
    """The active workspace's atmos_kg-equivalent DB name, or None if unscoped."""
    return _active_kg_db.get()


def active_workspace_id():
    return _active_workspace_id.get()


def active_user():
    """The signed-in user dict {id, name, email, …} for this request, or None."""
    return _active_user.get()
