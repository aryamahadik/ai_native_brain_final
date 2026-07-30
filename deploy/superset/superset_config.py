"""Superset configuration for the embedded, per-workspace BI dashboard.

THE ISOLATION MODEL (the load-bearing part — read this before changing anything):

  Every Atmos workspace already has its OWN ArcadeDB database (`ws_<slug>`), and that database IS
  the tenant boundary for the whole product (auth/context.active_db()). This config keeps that
  boundary intact rather than inventing a second one:

    1. Each workspace gets its own Superset DATABASE CONNECTION pointing at `ws_<slug>` only.
       A query issued against it physically cannot read another workspace's data — wrong database.
    2. Nobody logs into Superset. The app embeds dashboards with a GUEST TOKEN that our backend
       mints, and a guest token names the exact dashboard(s) it grants. `bi/superset.py` only ever
       signs a token for a dashboard owned by the caller's ACTIVE workspace, re-checking membership
       on every request.
    3. The guest role is read-only (no SQL Lab, no database listing), so a guest cannot pivot from
       one dashboard to another workspace's data even if it learned the id.

  So there are two independent locks: the wrong-database lock (physical) and the wrong-token lock
  (cryptographic). Neither one alone is relied upon.
"""
import os

# ── metadata database (Superset's OWN store — NOT the customer data) ──────────────────────────
SQLALCHEMY_DATABASE_URI = os.environ.get(
    "SUPERSET_METADATA_URI", "postgresql+psycopg2://superset:superset@superset-db:5432/superset"
)

SECRET_KEY = os.environ.get("SUPERSET_SECRET_KEY", "atmos-superset-dev-secret-change-me")

# ── embedding ─────────────────────────────────────────────────────────────────────────────────
FEATURE_FLAGS = {
    "EMBEDDED_SUPERSET": True,       # the /embedded/<uuid> route + guest tokens
    "DASHBOARD_RBAC": True,          # per-dashboard roles (defence in depth alongside the token)
    "ALERT_REPORTS": False,
    "DASHBOARD_CROSS_FILTERS": True,
    "DRILL_TO_DETAIL": True,
    "ENABLE_TEMPLATE_PROCESSING": True,
    "HORIZONTAL_FILTER_BAR": True,
}

# Guest tokens are signed with THIS secret; our backend signs with the same value so Superset
# accepts a token it never issued. Keep it out of source control in production.
GUEST_TOKEN_JWT_SECRET = os.environ.get("SUPERSET_GUEST_TOKEN_SECRET", SECRET_KEY)
GUEST_TOKEN_JWT_ALGO = "HS256"
GUEST_TOKEN_HEADER_NAME = "X-GuestToken"
GUEST_TOKEN_JWT_EXP_SECONDS = int(os.environ.get("SUPERSET_GUEST_TOKEN_TTL", "900"))  # 15 min
GUEST_ROLE_NAME = os.environ.get("SUPERSET_GUEST_ROLE", "Gamma")

# ── letting the app iframe it ─────────────────────────────────────────────────────────────────
# Superset ships Talisman, which sends X-Frame-Options: SAMEORIGIN and a CSP with
# frame-ancestors 'self'. Both block our iframe, so frame-ancestors is widened to the app's
# origins ONLY (never '*': that would let any site frame a dashboard and clickjack it).
_APP_ORIGINS = [o.strip() for o in os.environ.get(
    "SUPERSET_APP_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
).split(",") if o.strip()]

TALISMAN_ENABLED = True
TALISMAN_CONFIG = {
    "content_security_policy": {
        "base-uri": ["'self'"],
        "default-src": ["'self'"],
        "img-src": ["'self'", "blob:", "data:"],
        "worker-src": ["'self'", "blob:"],
        "connect-src": ["'self'", "https://api.mapbox.com", "https://events.mapbox.com"],
        "object-src": "'none'",
        "style-src": ["'self'", "'unsafe-inline'"],
        "script-src": ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
        "frame-ancestors": ["'self'"] + _APP_ORIGINS,
    },
    "content_security_policy_nonce_in": ["script-src"],
    "force_https": False,
    "frame_options": None,      # X-Frame-Options is superseded by frame-ancestors above
    "session_cookie_secure": False,
}
HTTP_HEADERS = {}               # the stock {'X-Frame-Options': 'SAMEORIGIN'} would block the iframe

# The embedded page is a cross-origin fetch from the app, so it needs CORS + credentialed cookies.
ENABLE_CORS = True
CORS_OPTIONS = {
    "supports_credentials": True,
    "allow_headers": ["*"],
    "resources": ["*"],
    "origins": _APP_ORIGINS,
}
# The guest-token cookie Superset sets for the embedded iframe is third-party from the app's point
# of view, so it must be SameSite=None (which requires Secure in real browsers over HTTPS).
SESSION_COOKIE_SAMESITE = None
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = os.environ.get("SUPERSET_COOKIE_SECURE", "0") == "1"

# ── misc ──────────────────────────────────────────────────────────────────────────────────────
ROW_LIMIT = int(os.environ.get("SUPERSET_ROW_LIMIT", "50000"))
SUPERSET_WEBSERVER_TIMEOUT = 300
SQLLAB_TIMEOUT = 300
SUPERSET_WEBSERVER_PORT = 8088
WTF_CSRF_ENABLED = True
# The app's own API calls carry a bearer token, not a browser session, so CSRF does not apply.
WTF_CSRF_EXEMPT_LIST = [
    "superset.views.core.log",
    "superset.security.api.guest_token",
    "superset.views.core.explore_json",
]
PREVENT_UNSAFE_DB_CONNECTIONS = False   # `arcadedb://` is not on Superset's built-in allowlist
SQLALCHEMY_TRACK_MODIFICATIONS = False

# Make the dialect importable/registered even if the entry point scan has not run yet.
try:
    import arcadedb_sqlalchemy  # noqa: F401
except Exception as _e:          # pragma: no cover
    print("[superset_config] arcadedb dialect NOT available:", _e)
