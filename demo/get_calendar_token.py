"""ONE-TIME: obtain a Google Calendar refresh token for the demo HOST account.

    python3 -m demo.get_calendar_token

Reuses GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET from .env (the same client as Google Sign-In). It opens
the Google consent screen; sign in as the HOST you want the demos booked ON (e.g. admin@atmosphor.com)
and approve Calendar access. It then prints a refresh token — paste it into .env as:

    GOOGLE_CALENDAR_REFRESH_TOKEN=1//0g....

PREREQUISITE (do this first, once, in Google Cloud console):
  APIs & Services → Credentials → your OAuth 2.0 Client → Authorized redirect URIs → ADD:
      http://localhost:8765/
  and enable the "Google Calendar API" (APIs & Services → Library → Google Calendar API → Enable).
  Make the OAuth consent screen "Internal" (your Workspace) so the refresh token NEVER expires.

The token is a long-lived credential — treat it like a password (it stays only in your .env, never in git).
"""
import os
import sys
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx

try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env"))
except Exception:
    pass

import base64
import hashlib
import secrets

AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/calendar.events"
PORT = int(os.environ.get("GCAL_OAUTH_PORT", "8765"))
REDIRECT = os.environ.get("GCAL_OAUTH_REDIRECT", f"http://localhost:{PORT}/")

# CSRF/code-injection defense for the loopback flow (RFC 8252): a random `state` the callback must echo,
# plus PKCE (S256) so an authorization code captured by another local process is useless without the
# per-run verifier. Generated once per invocation.
_STATE = secrets.token_urlsafe(24)
_VERIFIER = base64.urlsafe_b64encode(secrets.token_bytes(48)).rstrip(b"=").decode("ascii")
_CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(_VERIFIER.encode("ascii")).digest()).rstrip(b"=").decode("ascii")

_result = {}


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        qs = urllib.parse.urlparse(self.path).query
        params = urllib.parse.parse_qs(qs)
        _result["code"] = (params.get("code") or [None])[0]
        _result["state"] = (params.get("state") or [None])[0]
        _result["error"] = (params.get("error") or [None])[0]
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        msg = ("Authorization received. You can close this tab and return to the terminal."
               if _result.get("code") else
               f"Authorization failed: {_result.get('error')}. Close this tab and check the terminal.")
        self.wfile.write(f"<html><body style='font-family:sans-serif;padding:40px'>{msg}</body></html>"
                         .encode("utf-8"))

    def log_message(self, *a):
        pass   # quiet


def main():
    # Prefer a DEDICATED calendar client (a 'Desktop app' OAuth client → any localhost redirect works
    # with NOTHING to register → no redirect_uri_mismatch), else fall back to the Google Sign-In client
    # (a 'Web application' client → you must register the exact redirect URI below). Same precedence as
    # demo/gcal.oauth_client(), so the token refresh later uses the SAME client that minted the token.
    cid = (os.environ.get("GOOGLE_CALENDAR_CLIENT_ID", "").strip()
           or os.environ.get("GOOGLE_CLIENT_ID", "").strip())
    csec = (os.environ.get("GOOGLE_CALENDAR_CLIENT_SECRET", "").strip()
            or os.environ.get("GOOGLE_CLIENT_SECRET", "").strip())
    using_desktop = bool(os.environ.get("GOOGLE_CALENDAR_CLIENT_ID", "").strip())
    if not cid or not csec:
        print("ERROR: no OAuth client set. Set GOOGLE_CALENDAR_CLIENT_ID/SECRET (recommended: a Desktop")
        print("       app client) or GOOGLE_CLIENT_ID/SECRET in .env.")
        sys.exit(1)

    auth_params = {
        "client_id": cid,
        "redirect_uri": REDIRECT,
        "response_type": "code",
        "scope": SCOPE,
        "access_type": "offline",           # REQUIRED to receive a refresh token
        "prompt": "consent select_account",  # force the refresh token AND let you pick the HOST account
        "state": _STATE,                     # callback must echo this (CSRF / code-injection defense)
        "code_challenge": _CHALLENGE,        # PKCE S256 — a captured code is useless without _VERIFIER
        "code_challenge_method": "S256",
    }
    host_hint = os.environ.get("DEMO_HOST_EMAIL", "").strip()
    if host_hint:
        auth_params["login_hint"] = host_hint   # pre-select the host (e.g. admin@atmosphor.com), not your default
    auth_url = f"{AUTH_ENDPOINT}?" + urllib.parse.urlencode(auth_params)

    server = HTTPServer(("localhost", PORT), _Handler)
    t = threading.Thread(target=server.handle_request, daemon=True)   # serve exactly one redirect
    t.start()

    print("\n" + "=" * 72)
    if using_desktop:
        print("Using a DESKTOP-app OAuth client — no redirect URI to register (loopback is allowed).")
        print(f"client ID: {cid[:40]}…")
    else:
        print("Using your WEB Sign-In client — this EXACT redirect URI must be registered on it")
        print("(Google Cloud console → Credentials → OAuth client → Authorized redirect URIs):")
        print(f"\n    {REDIRECT}\n")
        print(f"on the client with ID:  {cid[:40]}…")
        print("Copy it verbatim (the trailing slash matters). If you keep getting redirect_uri_mismatch,")
        print("create a 'Desktop app' OAuth client instead and set GOOGLE_CALENDAR_CLIENT_ID/SECRET in .env.")
    print("=" * 72)
    print("\n1) A browser tab is opening. Sign in as the HOST account (e.g. admin@atmosphor.com) and")
    print("   approve Calendar access.")
    print(f"   If it doesn't open, paste this URL into your browser:\n\n   {auth_url}\n")
    try:
        webbrowser.open(auth_url)
    except Exception:
        pass

    t.join(timeout=300)
    server.server_close()

    if _result.get("error"):
        print(f"\nAuthorization failed: {_result['error']}")
        sys.exit(1)
    code = _result.get("code")
    if not code:
        print("\nTimed out waiting for authorization (5 min). Re-run and complete the consent.")
        sys.exit(1)
    # Reject a callback whose state doesn't match ours — defeats a local process racing an injected
    # ?code=… to the loopback listener (RFC 8252 §8.9). constant-time compare.
    if not secrets.compare_digest(_result.get("state") or "", _STATE):
        print("\nState mismatch — the authorization response did not originate from this run. Aborting.")
        sys.exit(1)

    r = httpx.post(TOKEN_ENDPOINT, data={
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": REDIRECT,
        "client_id": cid,
        "client_secret": csec,
        "code_verifier": _VERIFIER,   # PKCE: prove we started this flow
    }, timeout=20)
    if r.status_code >= 400:
        print(f"\nToken exchange failed: HTTP {r.status_code} {r.text[:300]}")
        sys.exit(1)
    tok = r.json()
    refresh = tok.get("refresh_token")
    if not refresh:
        print("\nNo refresh_token returned. Re-run — this usually means the consent screen didn't re-prompt.")
        print("Revoke prior access at https://myaccount.google.com/permissions then run this again.")
        sys.exit(1)

    print("\n" + "=" * 72)
    print("SUCCESS. Add this line to your .env (keep it secret, like a password):\n")
    print(f"GOOGLE_CALENDAR_REFRESH_TOKEN={refresh}")
    print("\nAlso set (in .env):")
    print("  DEMO_HOST_EMAIL=admin@atmosphor.com     # the host invited to every demo")
    print("  DEMO_CALENDAR_ID=primary                # or a specific calendar id")
    print("Then restart the server. Book a test demo — the confirmation will carry a real Meet link.")
    print("=" * 72)


if __name__ == "__main__":
    main()
