"""Google Sign-In (OpenID Connect) — the secure OAuth 2.0 Authorization-Code-with-PKCE flow.

Design (every confident-wrong / takeover path is closed):
  • Authorization Code flow + **PKCE (S256)** — the client secret never leaves the server, and an
    intercepted authorization code is useless without the per-flow `code_verifier`.
  • **state** — a 256-bit random value, single-use + time-boxed in `oauth_states` (hashed at rest)
    AND mirrored in a short-lived HttpOnly cookie. The callback requires BOTH to match → defeats
    CSRF / login-CSRF (an attacker can't graft their own login onto the victim's browser).
  • **nonce** — bound into Google's ID token and re-checked on return → defeats ID-token replay.
  • **ID token fully verified** by google-auth: RS256 signature against Google's rotating JWKS,
    `iss` ∈ google issuers, `aud` == our client id, `exp` (with small skew). We additionally require
    `email_verified == true` → an unverified email can never take over / create an account.
  • **redirect_uri is server-fixed** (env), never user-supplied → no open-redirect / uri-injection.
  • No secret (client secret, code_verifier, tokens) is ever logged or returned to the browser.

Config is read at call time (so a server restart picks up new .env values). Disabled = no client id/
secret configured → the button is hidden and the endpoints fail closed.
"""
import base64
import hashlib
import os
import secrets
from urllib.parse import urlencode

import httpx

from google.oauth2 import id_token as _google_id_token
from google.auth.transport import requests as _google_requests

from . import security as sec

# ── Google OIDC endpoints (stable, public) ───────────────────────────────────
AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
SCOPES = "openid email profile"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")

# Short-lived browser-binding cookie for the `state` (HttpOnly, path-scoped to the OAuth routes so
# it's never sent on ordinary requests). SameSite must be 'lax' (NOT strict) so the browser sends it
# on the top-level GET redirect back FROM Google to our callback.
STATE_COOKIE = "atmos_oauth_state"
STATE_PATH = "/api/auth/google"

# A single reusable transport for JWKS fetches during ID-token verification.
_VERIFY_TRANSPORT = _google_requests.Request()


# ── config (read at call time) ───────────────────────────────────────────────
def client_id():
    return os.environ.get("GOOGLE_CLIENT_ID", "").strip()


def client_secret():
    return os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()


def app_url():
    """Where to send the browser AFTER the flow (the frontend). Fixed allow-listed value."""
    return os.environ.get("AUTH_APP_URL", "http://localhost:3000").rstrip("/")


def _api_base():
    return os.environ.get("AUTH_API_BASE", "http://localhost:8000").rstrip("/")


def redirect_uri():
    """The callback Google redirects to. MUST exactly match a URI registered on the OAuth client.
    Server-fixed (never from the request) so it can't be manipulated into an open redirect."""
    return os.environ.get("GOOGLE_REDIRECT_URI", f"{_api_base()}/api/auth/google/callback")


def enabled():
    return bool(client_id() and client_secret())


# ── per-flow secrets ─────────────────────────────────────────────────────────
def make_state():
    return secrets.token_urlsafe(32)


def make_nonce():
    return secrets.token_urlsafe(32)


def _b64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def make_pkce():
    """Return (code_verifier, code_challenge) for PKCE S256."""
    verifier = _b64url(secrets.token_bytes(64))                      # 43–128 chars, high entropy
    challenge = _b64url(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


# ── the flow ─────────────────────────────────────────────────────────────────
def build_auth_url(state, nonce, challenge):
    params = {
        "client_id": client_id(),
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": SCOPES,
        "state": state,
        "nonce": nonce,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "access_type": "online",        # identity only — we never need a refresh token
        "prompt": "select_account",     # always let the user choose the account
    }
    return f"{AUTH_ENDPOINT}?{urlencode(params)}"


def exchange_code(code, code_verifier):
    """Exchange the authorization code (+ PKCE verifier) for tokens. Raises on any non-2xx."""
    data = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri(),
        "client_id": client_id(),
        "client_secret": client_secret(),
        "code_verifier": code_verifier,
    }
    r = httpx.post(TOKEN_ENDPOINT, data=data, timeout=20)
    if r.status_code >= 400:
        # never log the body — it can echo the code/secret
        raise RuntimeError(f"token endpoint returned HTTP {r.status_code}")
    return r.json()


def verify_id_token(id_token_str, expected_nonce):
    """Fully verify Google's ID token and return its claims. Raises ValueError on ANY problem.

    google-auth checks: RS256 signature (rotating JWKS), aud == our client id, exp (small skew).
    We additionally enforce: iss ∈ Google issuers, nonce match, email present + verified.
    """
    if not id_token_str:
        raise ValueError("missing id_token")
    claims = _google_id_token.verify_oauth2_token(
        id_token_str, _VERIFY_TRANSPORT, client_id(), clock_skew_in_seconds=10
    )
    if claims.get("iss") not in ISSUERS:
        raise ValueError("untrusted issuer")
    if not expected_nonce or claims.get("nonce") != expected_nonce:
        raise ValueError("nonce mismatch")
    if not claims.get("email"):
        raise ValueError("no email in token")
    if not claims.get("email_verified"):
        raise ValueError("email not verified")
    return claims


# ── state cookie helpers (browser binding) ───────────────────────────────────
def set_state_cookie(response, state, request=None):
    response.set_cookie(
        key=STATE_COOKIE,
        value=state,
        max_age=sec.OAUTH_STATE_TTL_SECONDS,
        httponly=True,
        secure=sec.cookie_secure_for_request(request),
        samesite="lax",          # must be lax (not strict) for the cross-site return redirect
        path=STATE_PATH,
    )


def clear_state_cookie(response, request=None):
    # Attributes must MATCH set_state_cookie or the browser won't delete the right cookie.
    response.delete_cookie(key=STATE_COOKIE, path=STATE_PATH, samesite="lax",
                           secure=sec.cookie_secure_for_request(request), httponly=True)
