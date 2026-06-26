"""security.db_creds — single source of truth for ArcadeDB credentials.

SOC 2 fix for the credential-default sprawl: instead of ('root','playwithdata') hardcoded in ~10
modules, every module imports get_arcade_auth() here. Credentials come from the environment
(ARCADEDB_USER / ARCADEDB_PASSWORD). In PRODUCTION (ATMOS_ENV=production) a missing password is a
hard, fail-fast error so a real deploy can never silently use a well-known password. In dev the
local default keeps the app working out-of-the-box — overridable via ARCADEDB_DEV_PASSWORD.

Behavior is byte-identical to the old defaults in a dev environment with no env vars set, so this
change does not alter product logic; it only centralizes the secret and fails closed in prod.
"""
import os

_DEFAULT_USER = "root"
# Well-known LOCAL dev password only; production MUST set ARCADEDB_PASSWORD (enforced below).
_DEV_FALLBACK_PASSWORD = "playwithdata"


def _is_production():
    return os.environ.get("ATMOS_ENV", "").strip().lower() in ("production", "prod")


def get_arcade_auth():
    """Return (user, password). Raises in production when ARCADEDB_PASSWORD is unset."""
    user = os.environ.get("ARCADEDB_USER") or _DEFAULT_USER
    pw = os.environ.get("ARCADEDB_PASSWORD")
    if pw is None or pw == "":
        if _is_production():
            raise RuntimeError(
                "ARCADEDB_PASSWORD must be set (ATMOS_ENV=production). Refusing to start with the "
                "well-known dev credential.")
        pw = os.environ.get("ARCADEDB_DEV_PASSWORD", _DEV_FALLBACK_PASSWORD)
    return (user, pw)
