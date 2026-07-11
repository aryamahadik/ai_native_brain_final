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
# SEC-025: Secure defaults ON (cookies only sent over https) — explicit opt-out for localhost dev
# via AUTH_COOKIE_SECURE=0. SameSite defaults to Strict (CSRF hardening); the Google OAuth state
# cookie still uses Lax explicitly (google.py) because it must survive the cross-site return redirect.
COOKIE_SECURE = os.environ.get("AUTH_COOKIE_SECURE", "1") == "1"                       # default ON; set 0 for http://localhost dev
COOKIE_SAMESITE = os.environ.get("AUTH_COOKIE_SAMESITE", "strict")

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


def email_domain(email):
    """The lowercased domain of an email ('a@Acme.com' → 'acme.com'), or '' if malformed."""
    e = normalize_email(email)
    return e.split("@", 1)[1] if "@" in e else ""


def is_free_email_domain(domain):
    return (domain or "").lower() in FREE_EMAIL_DOMAINS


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
def set_session_cookie(response, token):
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
        path="/",
    )


def clear_session_cookie(response):
    # Attributes must MATCH set_session_cookie or the browser won't delete the right cookie.
    response.delete_cookie(key=SESSION_COOKIE, path="/", samesite=COOKIE_SAMESITE,
                           secure=COOKIE_SECURE, httponly=True)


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
