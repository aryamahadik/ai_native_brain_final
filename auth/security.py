"""Crypto + session/token primitives for the auth layer.

- Passwords: Argon2id (argon2-cffi) — memory-hard, OWASP-recommended; verify is constant-time.
- Sessions: an opaque 256-bit random token lives ONLY in an HttpOnly cookie; the DB stores its
  SHA-256 (`sessions.id`). Stealing the DB never yields a usable session; the server can revoke
  instantly by deleting the row.
- Reset / email-change: single-use, time-boxed random tokens, also stored as SHA-256 at rest.
- A tiny in-process rate limiter guards login / forgot from brute force (good enough for the
  single-host "testing now" deployment; swap for a shared store at scale).

Nothing here logs a secret.
"""
import hashlib
import hmac
import os
import re
import secrets
import threading
import time

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError

# ── tunables (env-overridable) ───────────────────────────────────────────────
SESSION_COOKIE = "atmos_session"
SESSION_TTL_SECONDS = int(os.environ.get("AUTH_SESSION_TTL", str(30 * 24 * 3600)))   # 30 days (absolute hard cap)
# SEC-P4: sliding idle window. A session must be USED within this window or it expires, even though
# the absolute lifetime above still hard-caps it. The store refreshes `expires_at` on each
# authenticated use via `sliding_session_expiry()` (below); an idle/stolen cookie then dies after
# this window instead of surviving the full absolute TTL. Set == SESSION_TTL to disable idle timeout.
SESSION_IDLE_TTL_SECONDS = int(os.environ.get("AUTH_SESSION_IDLE_TTL", str(7 * 24 * 3600)))  # 7 days
RESET_TTL_SECONDS = int(os.environ.get("AUTH_RESET_TTL", str(3600)))                  # 1 hour
EMAIL_CHANGE_TTL_SECONDS = int(os.environ.get("AUTH_EMAIL_CHANGE_TTL", str(3600)))    # 1 hour
OAUTH_STATE_TTL_SECONDS = int(os.environ.get("AUTH_OAUTH_STATE_TTL", str(600)))       # 10 min (Google flow)
INVITE_TTL_SECONDS = int(os.environ.get("AUTH_INVITE_TTL", str(7 * 24 * 3600)))        # 7 days (team invite)
# SEC-025: Secure defaults ON (cookies only sent over https).  A direct HTTP request to a literal
# loopback host is the one safe exception: browsers otherwise discard a Secure cookie, making the
# local Vite/control-centre workflow impossible to sign into.  This is deliberately host *and*
# scheme constrained (not a broad development-mode switch), so every non-loopback deployment keeps
# Secure cookies even if it is accidentally served over HTTP.  AUTH_COOKIE_SECURE=0 remains an
# explicit operator override for unusual local test rigs.
#
# SameSite = LAX (not Strict). The app is a cross-ORIGIN split (frontend :3000/:3007 → API :8000)
# and uses an OAuth return redirect: with Strict the SESSION cookie is dropped on any cross-site
# top-level navigation that lands on the app (the OAuth return, an emailed link, an external link),
# which silently strands the user on whatever session the browser last had — the "signed in as the
# wrong account after Google login" class of bug. Lax still blocks the dangerous cross-site POST,
# and CSRF is independently enforced by the middleware's Origin allowlist check (auth/middleware.py),
# so this does not weaken CSRF. The OAuth state cookie is Lax for the same reason (google.py).
COOKIE_SECURE = os.environ.get("AUTH_COOKIE_SECURE", "1") == "1"
COOKIE_SAMESITE = os.environ.get("AUTH_COOKIE_SAMESITE", "lax")
# Share the session cookie across subdomains so the marketing site (vernais.com) sees the user logged
# into the app (app.vernais.com) and shows their avatar. Set AUTH_COOKIE_DOMAIN=.vernais.com in prod;
# leave UNSET on localhost (a Domain of 'localhost' breaks the cookie).
COOKIE_DOMAIN = (os.environ.get("AUTH_COOKIE_DOMAIN", "").strip() or None)

# Rate limit: N failed-able attempts per window per (email, ip).
RL_MAX = int(os.environ.get("AUTH_RL_MAX", "10"))
RL_WINDOW = int(os.environ.get("AUTH_RL_WINDOW", "300"))   # seconds

_ph = PasswordHasher()   # argon2id defaults (sane, OWASP-aligned)

# A real argon2 hash of a throwaway secret. Login verifies against THIS on the user-not-found path
# so the request takes the same (slow) time whether or not the email exists — defeating a timing
# oracle that would otherwise reveal which emails are registered.
_DUMMY_HASH = _ph.hash("atmos-timing-equalizer-" + secrets.token_hex(8))


# ── passwords ────────────────────────────────────────────────────────────────
def hash_password(password):
    return _ph.hash(password)


def dummy_verify(password):
    """Constant-cost no-op verify (timing equalizer for the user-not-found login path)."""
    try:
        _ph.verify(_DUMMY_HASH, password or "")
    except Exception:
        pass


def verify_password(stored_hash, password):
    """(ok, new_hash_or_None). Constant-time; suggests a rehash if params upgraded."""
    if not stored_hash:
        return False, None
    try:
        _ph.verify(stored_hash, password)
    except (VerifyMismatchError, InvalidHashError, Exception):
        return False, None
    new_hash = None
    try:
        if _ph.check_needs_rehash(stored_hash):
            new_hash = _ph.hash(password)
    except Exception:
        pass
    return True, new_hash


# ── tokens / hashing ─────────────────────────────────────────────────────────
def mint_token():
    """A fresh opaque secret (URL-safe, ~256 bits)."""
    return secrets.token_urlsafe(32)


def sha256_hex(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def constant_time_eq(a, b):
    return hmac.compare_digest(str(a), str(b))


def sliding_session_expiry(abs_expires_at, now_epoch=None):
    """SEC-P4: the sliding `expires_at` (epoch) to persist on session activity.

    Returns min(now + SESSION_IDLE_TTL_SECONDS, absolute_cap) so an idle session times out after the
    idle window while never outliving the absolute cap. Pass `abs_expires_at` = the session's stored
    hard cap (created_epoch + SESSION_TTL_SECONDS); the store persists this on create and refreshes
    `expires_at` from it on each authenticated use. Pure/no-I/O — safe to call per request.
    """
    now = now_epoch if now_epoch is not None else time.time()
    try:
        cap = float(abs_expires_at) if abs_expires_at else (now + SESSION_TTL_SECONDS)
    except (TypeError, ValueError):
        cap = now + SESSION_TTL_SECONDS
    return min(now + SESSION_IDLE_TTL_SECONDS, cap)


def invite_code():
    """A short, human-shareable workspace invite code."""
    return secrets.token_urlsafe(9)


# ── validation ───────────────────────────────────────────────────────────────
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_email(email):
    return (email or "").strip().lower()


def valid_email(email):
    return bool(_EMAIL_RE.match(email or ""))


# Public / free mailbox providers — a workspace owned from one of these has NO meaningful company
# domain, so its open invite CODE is disabled (teammates must be invited by exact email instead).
FREE_EMAIL_DOMAINS = {
    "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "yahoo.in", "ymail.com",
    "hotmail.com", "hotmail.co.uk", "outlook.com", "live.com", "msn.com",
    "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me",
    "gmx.com", "gmx.net", "mail.com", "zoho.com", "yandex.com", "yandex.ru", "fastmail.com",
    "hey.com", "qq.com", "163.com", "126.com", "naver.com",
}


def _configured_personal_domains():
    """Deployment extension for public/personal providers not in the built-in baseline.

    The account classifier is never tied to an individual customer/domain. Operators can extend
    the generic-provider set without a code deploy, for example
    ``AUTH_PERSONAL_EMAIL_DOMAINS='examplemail.test,provider.invalid'``. An exact provider-domain
    policy is intentional: private custom domains remain company candidates after mailbox proof.
    """
    raw = os.environ.get("AUTH_PERSONAL_EMAIL_DOMAINS", "")
    return {part.strip().lower() for part in raw.split(",") if part.strip()}


def email_domain(email):
    """The lowercased domain of an email ('a@Acme.com' → 'acme.com'), or '' if malformed."""
    e = normalize_email(email)
    return e.split("@", 1)[1] if "@" in e else ""


def is_free_email_domain(domain):
    return (domain or "").lower() in (FREE_EMAIL_DOMAINS | _configured_personal_domains())


# SEC-P3: trivially-compromised / most-breached passwords. Length alone (NIST 800-63B) accepts
# 'password', '12345678', 'qwerty123', etc.; NIST *also* requires rejecting known-breached values.
# A bundled top-N blocklist keeps the check offline (no HIBP round-trip, no new dependency) and
# closes credential-stuffing on the plaintext. Compared case-insensitively against normalized input.
_COMMON_PASSWORDS = frozenset({
    "password", "password1", "password12", "password123", "password1234", "passw0rd", "p@ssw0rd",
    "passwordpassword", "password!", "password@123", "pass1234", "passw0rd1",
    "12345678", "123456789", "1234567890", "12345678910", "123456781", "1234567", "1234567a",
    "111111111", "000000000", "11111111", "00000000", "12341234", "123412341234", "12121212",
    "123123123", "112233", "11223344", "1122334455", "123456789a", "147258369", "159753",
    "qwerty123", "qwerty1234", "qwertyuiop", "qwertyui", "qwerty12", "qwerty123456", "asdfghjkl",
    "1qaz2wsx", "1qazxsw2", "zaq12wsx", "qazwsxedc", "1q2w3e4r", "1q2w3e4r5t", "q1w2e3r4",
    "asdf1234", "abcd1234", "1234abcd", "abcdefgh", "abcdef123", "aaaaaaaa", "asdfasdf", "zxcvbnm1",
    "iloveyou", "iloveyou1", "iloveyou2", "sunshine", "sunshine1", "princess", "princess1",
    "football", "football1", "baseball", "baseball1", "superman", "superman1", "batman123",
    "trustno1", "starwars", "welcome1", "welcome123", "welcome@123", "letmein1", "letmein123",
    "monkey12", "monkey123", "dragon123", "master123", "shadow123", "michael1", "jordan23",
    "computer", "internet", "whatever", "chocolate", "liverpool", "pokemon1", "minecraft",
    "admin123", "administrator", "adminadmin", "changeme", "changeme123", "root1234", "toor1234",
    "secret123", "qwe12345", "test1234", "testtest", "temp1234", "login123", "abc12345",
})


def password_problem(password):
    """Return a human reason the password is too weak, or None if acceptable."""
    if not password or len(password) < 8:
        return "Password must be at least 8 characters."
    if len(password) > 256:
        return "Password is too long."
    if password.strip().lower() in _COMMON_PASSWORDS:
        return "That password is too common or has appeared in a data breach. Choose a different one."
    return None


# ── cookie helpers ───────────────────────────────────────────────────────────
def _loopback_http_request(request):
    """True only for an actual plain-HTTP request to a literal loopback host.

    We never trust a forwarded host/scheme header here.  A browser cannot forge its Host header,
    and limiting the exception to localhost/loopback avoids weakening production cookie transport.
    """
    if not request:
        return False
    try:
        if str(request.url.scheme).lower() != "http":
            return False
        raw_host = (request.headers.get("host") or "").strip().lower()
        if raw_host.startswith("["):  # [::1]:8000
            host = raw_host[1:].split("]", 1)[0]
        else:
            host = raw_host.split(":", 1)[0]
        return host in {"localhost", "127.0.0.1", "::1"}
    except Exception:
        return False


def cookie_secure_for_request(request=None):
    """Return the only safe cookie transport policy for this response."""
    return bool(COOKIE_SECURE and not _loopback_http_request(request))


def _request_host(request=None):
    """Bare hostname of the request (no port, no brackets). '' if unknown."""
    if request is None:
        return ""
    try:
        raw = (request.headers.get("host") or "").strip().lower()
        if raw.startswith("["):  # [::1]:8000
            return raw[1:].split("]", 1)[0]
        return raw.split(":", 1)[0]
    except Exception:
        return ""


def cookie_domain_for_request(request=None):
    """Resolve the cookie Domain for THIS request's host.

    A static AUTH_COOKIE_DOMAIN (e.g. '.vernais.com') can only be attached when the request host
    actually falls under it. A browser SILENTLY REJECTS a Set-Cookie whose Domain the request host is
    not under — which is exactly what broke admin sign-in on **atmosphor.com** (the admin portal is
    served there, but the session cookie was hard-coded to Domain=.vernais.com, so it was dropped and
    every subsequent /api/* call came back unauthenticated → "Not authenticated"). When the host is
    NOT under COOKIE_DOMAIN we fall back to a host-only cookie (Domain omitted), which always works for
    a same-origin app — and each app self-authenticates on its own domain anyway (see deploy/Caddyfile).
    The .vernais.com sharing is preserved for vernais.com / app.vernais.com, which ARE under it.
    """
    if not COOKIE_DOMAIN:
        return None
    host = _request_host(request)
    if not host:
        return None  # can't verify the host → safest is a host-only cookie
    base = COOKIE_DOMAIN.lstrip(".")
    if host == base or host.endswith("." + base):
        return COOKIE_DOMAIN
    return None      # e.g. atmosphor.com under a .vernais.com policy → host-only, never dropped


def set_session_cookie(response, token, request=None):
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=cookie_secure_for_request(request),
        samesite=COOKIE_SAMESITE,
        path="/",
        domain=cookie_domain_for_request(request),   # request-aware: never a domain the host isn't under
    )


def clear_session_cookie(response, request=None):
    # Attributes must MATCH set_session_cookie or the browser won't delete the right cookie.
    response.delete_cookie(key=SESSION_COOKIE, path="/", samesite=COOKIE_SAMESITE,
                           secure=cookie_secure_for_request(request), httponly=True,
                           domain=cookie_domain_for_request(request))


# ── tiny in-process rate limiter ─────────────────────────────────────────────
# SEC-027: This per-(email,ip) brute-force limiter + the account locks are KEPT, but login/forgot/
# signup are ALSO routed through the consistent process-wide `security.ratelimit` limiter (see
# auth/routes.py) to bound Argon2-hashing DoS. BOTH are IN-PROCESS (per uvicorn worker). The app runs
# a SINGLE worker today, so this is effective; a MULTI-WORKER / multi-instance deployment MUST back
# these with a SHARED store (Redis or an atmos_auth table) before the per-process counters become
# bypassable across workers.
_rl_lock = threading.Lock()
_rl_hits = {}   # key -> [monotonic timestamps]


def rate_limited(key):
    """Record an attempt for `key`; return True if it now exceeds the window budget."""
    now = time.monotonic()
    with _rl_lock:
        hits = [t for t in _rl_hits.get(key, []) if now - t < RL_WINDOW]
        hits.append(now)
        _rl_hits[key] = hits
        return len(hits) > RL_MAX


def rate_reset(key):
    with _rl_lock:
        _rl_hits.pop(key, None)


# ── per-ACCOUNT (email-only, cross-IP) failed-login throttle ──────────────────────────────────────
# SEC: the per-(email,ip) limiter above is reset by rotating source IPs, so distributed guessing of ONE
# account is otherwise unbounded. This adds a soft, WINDOW-BASED cap on FAILURES per email across all
# IPs (not a hard lock — it auto-expires, and a successful login clears it, so it can't permanently lock
# anyone out; NIST 800-63B favors rate-limiting over hard lockout). Generous threshold so a legit user
# never trips it. In-process (same single-worker model as rate_limited; a multi-worker deploy needs a
# shared store — see SEC-027). Knobs AUTH_LOGIN_ACCT_MAX / AUTH_LOGIN_ACCT_WINDOW.
LOGIN_ACCT_MAX = int(os.environ.get("AUTH_LOGIN_ACCT_MAX", "50"))
LOGIN_ACCT_WINDOW = int(os.environ.get("AUTH_LOGIN_ACCT_WINDOW", "900"))   # 50 failures / 15 min / account


def _acct_fail_key(email):
    return f"login-acct-fail:{(email or '').strip().lower()}"


def login_acct_blocked(email):
    """True if this account has hit LOGIN_ACCT_MAX failed logins within the window (across ALL IPs).
    Read-only (does NOT itself record an attempt); prunes expired hits."""
    now = time.monotonic()
    k = _acct_fail_key(email)
    with _rl_lock:
        hits = [t for t in _rl_hits.get(k, []) if now - t < LOGIN_ACCT_WINDOW]
        _rl_hits[k] = hits
        return len(hits) >= LOGIN_ACCT_MAX


def login_acct_record_fail(email):
    """Record one failed login for the account (email-only, any IP)."""
    now = time.monotonic()
    k = _acct_fail_key(email)
    with _rl_lock:
        hits = [t for t in _rl_hits.get(k, []) if now - t < LOGIN_ACCT_WINDOW]
        hits.append(now)
        _rl_hits[k] = hits


def login_acct_clear(email):
    """Clear the account's failure counter — called on a SUCCESSFUL login so it can't accumulate/lock."""
    with _rl_lock:
        _rl_hits.pop(_acct_fail_key(email), None)
