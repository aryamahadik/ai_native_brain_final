"""security.db_creds — single source of truth for ArcadeDB credentials.

SOC 2 fix for the credential-default sprawl: instead of ('root','playwithdata') hardcoded in ~10
modules, every module imports get_arcade_auth() here. Credentials come from the environment
(ARCADEDB_USER / ARCADEDB_PASSWORD).

Default posture is FAIL-CLOSED. get_arcade_auth() only hands out a fallback password when the
deployment is unambiguously LOCAL dev — the configured ArcadeDB host is loopback (localhost /
127.0.0.1 / ::1) OR an explicit dev opt-in is present (ATMOS_ENV/ENV in the dev set, or
ARCADEDB_DEV_PASSWORD set). ANY other configuration with ARCADEDB_PASSWORD unset — a real host, a
'production'/'staging'/blank/typo'd env, etc. — is a hard, fail-fast error, so a misconfigured deploy
can never silently connect with the well-known dev credential (the old behavior only failed closed on
an exact ATMOS_ENV=production match, leaving every other misconfiguration fail-OPEN).

Out-of-the-box local dev (ArcadeDB on localhost:2480, no env vars) is byte-identical to before:
get_arcade_auth() returns ('root','playwithdata'). Override the dev password via ARCADEDB_DEV_PASSWORD.
"""
import os
from urllib.parse import urlparse

_DEFAULT_USER = "root"
# Well-known LOCAL dev password. Usable ONLY against a loopback ArcadeDB or under an explicit dev
# opt-in (see get_arcade_auth); a real deploy MUST set ARCADEDB_PASSWORD. Not a production secret.
_DEV_FALLBACK_PASSWORD = "playwithdata"  # nosec B105 # pragma: allowlist secret # gitleaks:allow

# Explicit dev/test environment names (aligned with the rest of the repo's dev escape hatches).
_DEV_ENVS = ("development", "dev", "local", "test", "testing", "ci")
_LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")


def _env_signal():
    # Honor BOTH canonical env vars, like auth/email.py and livechat/crypto.py. ATMOS_ENV is the
    # project-wide flag; ENV is the legacy one. Whichever is set wins.
    return (os.environ.get("ATMOS_ENV", "").strip().lower()
            or os.environ.get("ENV", "").strip().lower())


def _is_production():
    """True when an env signal explicitly names production. Public: auth/middleware imports this."""
    return _env_signal() in ("production", "prod")


def _is_explicit_dev():
    """An explicit, opt-in dev signal — an allowed reason to use the fallback password."""
    return _env_signal() in _DEV_ENVS or bool(os.environ.get("ARCADEDB_DEV_PASSWORD"))


def _arcade_host_is_local():
    """True when the configured ArcadeDB host is loopback — the out-of-the-box local dev case.
    Reads the same ARCADEDB_URL env var server.py uses; a malformed/unset-scheme URL fails closed."""
    host = (urlparse(os.environ.get("ARCADEDB_URL", "http://localhost:2480")).hostname or "").lower()
    return host in _LOCAL_HOSTS


_warned_dev_fallback = False


def _warn_dev_fallback():
    """Emit a ONE-TIME loud warning when the well-known dev credential is actually handed out, so a
    misconfigured deploy that (legitimately) fell back is visible in logs. Matches the print style of
    security/secretbox.py; guarded so a hot path can't spam the log."""
    global _warned_dev_fallback
    if _warned_dev_fallback:
        return
    _warned_dev_fallback = True
    print("[db_creds] WARNING: ARCADEDB_PASSWORD is unset — using the well-known LOCAL DEV ArcadeDB "
          "credential. Expected ONLY for local development against a loopback ArcadeDB. Set "
          "ARCADEDB_PASSWORD for any shared/remote/production deployment.")


def get_arcade_auth():
    """Return (user, password). Fails closed: raises unless ARCADEDB_PASSWORD is set OR this is an
    unambiguously local dev environment (loopback ArcadeDB host, or an explicit dev opt-in)."""
    user = os.environ.get("ARCADEDB_USER") or _DEFAULT_USER
    pw = os.environ.get("ARCADEDB_PASSWORD")
    if pw:
        return (user, pw)
    # No ARCADEDB_PASSWORD configured — only fall back for a genuinely local dev deployment, and
    # never when the env explicitly says production.
    if not _is_production() and (_arcade_host_is_local() or _is_explicit_dev()):
        _warn_dev_fallback()
        return (user, os.environ.get("ARCADEDB_DEV_PASSWORD") or _DEV_FALLBACK_PASSWORD)
    raise RuntimeError(
        "ARCADEDB_PASSWORD must be set for a non-local ArcadeDB deployment. Refusing to start with "
        "the well-known dev credential. Set ARCADEDB_PASSWORD, or (for local dev) point ARCADEDB_URL "
        "at localhost or set ATMOS_ENV=development.")
