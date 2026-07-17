"""security.secretbox — transparent AES-256-GCM encryption of secrets at rest.

Used for integration API credentials (and any other secret string) so the DB on disk only ever
holds ciphertext. Mirrors livechat.crypto's proven key-management + legacy-plaintext-passthrough
design, so enabling it never corrupts existing rows and decrypt() is safe to call on old plaintext.

Key resolution (in order):
  1. env ATMOS_SECRET_KEY  — base64-urlsafe 32 bytes (production path; rotate-able).
  2. a generated key persisted to `.atmos_secret_key` at the repo root (dev, gitignored, 0600).
LOSING THE KEY = encrypted secrets become unreadable. In production set ATMOS_SECRET_KEY and back
it up. Wire format: "sb1:" + base64url(nonce[12] || AES-256-GCM ciphertext+tag).
"""
import base64
import os
import secrets
from pathlib import Path

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    _HAVE_CRYPTO = True
except Exception:  # pragma: no cover - cryptography is a hard dep, but degrade in dev only
    AESGCM = None
    _HAVE_CRYPTO = False

_PREFIX = "sb1:"
_KEY_FILE = Path(__file__).resolve().parent.parent / ".atmos_secret_key"
_key_cache = None


class EncryptionUnavailable(Exception):
    """Raised in production when at-rest encryption was required but no key/cipher is available,
    so integration credentials are NEVER silently persisted as plaintext (SOC 2 encryption-at-rest
    control). Mirrors livechat.crypto.EncryptionUnavailable."""


def _is_production():
    """True unless we're explicitly in a dev/test environment. Fails CLOSED (treat unknown as prod)
    so the silent-plaintext fallback only ever happens when someone deliberately opts into dev.
    Mirrors livechat.crypto._is_production; the dev escape hatch is ATMOS_ALLOW_PLAINTEXT."""
    env = (os.environ.get("ENV") or os.environ.get("ATMOS_ENV")
           or os.environ.get("ENVIRONMENT") or "").strip().lower()
    if env in ("dev", "development", "local", "test", "testing", "ci"):
        return False
    # explicit dev escape hatch for the silent-plaintext fallback
    if (os.environ.get("ATMOS_ALLOW_PLAINTEXT", "").strip() in ("1", "true", "yes")):
        return False
    return True


def _pad(s):
    return s + "=" * (-len(s) % 4)


def _load_key():
    global _key_cache
    if _key_cache is not None:
        return _key_cache or None
    if not _HAVE_CRYPTO:
        _key_cache = b""
        return None
    raw = (os.environ.get("ATMOS_SECRET_KEY") or "").strip()
    if raw:
        try:
            key = base64.urlsafe_b64decode(_pad(raw))
            if len(key) == 32:
                _key_cache = key
                return key
            print("[secretbox] ATMOS_SECRET_KEY is not 32 bytes — ignoring it")
        except Exception as e:
            print("[secretbox] bad ATMOS_SECRET_KEY:", e)
    try:
        if _KEY_FILE.exists():
            key = base64.urlsafe_b64decode(_pad(_KEY_FILE.read_text().strip()))
            if len(key) == 32:
                _key_cache = key
                return key
    except Exception as e:
        print("[secretbox] could not read key file:", e)
    if _is_production():
        # Production must supply ATMOS_SECRET_KEY (externally managed, off the data volume). Never
        # mint a fresh key on disk next to the DB files — fail closed (encrypt/decrypt then raise),
        # mirroring livechat.crypto. Only a deliberate dev/test env may generate a local key below.
        _key_cache = b""
        return None
    try:
        key = secrets.token_bytes(32)
        _KEY_FILE.write_text(base64.urlsafe_b64encode(key).decode())
        try:
            os.chmod(_KEY_FILE, 0o600)
        except Exception:
            pass
        _key_cache = key
        print("[secretbox] generated a new at-rest key at .atmos_secret_key "
              "(set ATMOS_SECRET_KEY in production)")
        return key
    except Exception as e:
        print("[secretbox] could not generate/persist a key — storing plaintext:", e)
        _key_cache = b""
        return None


def is_encrypted(value):
    return isinstance(value, str) and value.startswith(_PREFIX)


def encrypt(plaintext):
    """Encrypt a string for at-rest storage. Already-encrypted values pass through untouched
    (never double-wrap). If no key/cipher is available this FAILS CLOSED in production — it raises
    EncryptionUnavailable rather than silently persisting a credential in plaintext (SEC-018).
    Only a deliberate dev/test env (see _is_production) may fall back to plaintext."""
    if not isinstance(plaintext, str) or plaintext == "":
        return plaintext
    if is_encrypted(plaintext):
        return plaintext
    key = _load_key()
    if not key:
        # A key was expected but is unavailable (cryptography missing, or FS unwritable). In prod
        # this is a HARD error — we must not silently store a 3rd-party API credential as cleartext.
        if _is_production():
            raise EncryptionUnavailable(
                "at-rest encryption key unavailable — refusing to store plaintext credential "
                "(set ATMOS_SECRET_KEY and install cryptography, or ATMOS_ALLOW_PLAINTEXT=1 for dev)")
        print("[secretbox] no key available — storing plaintext (dev only)")
        return plaintext
    try:
        nonce = secrets.token_bytes(12)
        ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), None)
        return _PREFIX + base64.urlsafe_b64encode(nonce + ct).decode()
    except Exception as e:
        # The cipher itself failed though a key resolved. Never downgrade to plaintext in prod.
        if _is_production():
            raise EncryptionUnavailable(f"at-rest encryption failed — refusing to store plaintext: {e}")
        print("[secretbox] encrypt failed — storing plaintext (dev only):", e)
        return plaintext


def decrypt(value):
    """Decrypt a field. Legacy plaintext (no sb1: prefix) passes through unchanged."""
    if not isinstance(value, str) or not value.startswith(_PREFIX):
        return value
    key = _load_key()
    if not key:
        return value
    try:
        blob = base64.urlsafe_b64decode(_pad(value[len(_PREFIX):]))
        nonce, ct = blob[:12], blob[12:]
        return AESGCM(key).decrypt(nonce, ct, None).decode("utf-8")
    except Exception as e:
        # A genuinely-encrypted (sb1:) value could not be decrypted — almost always a lost/rotated
        # key (InvalidTag). Do NOT silently return the ciphertext (would leak the envelope) nor
        # quietly blank it; log LOUD so an operator catches the credential-blanking (SEC-128).
        print("[secretbox] WARNING: decrypt FAILED for an sb1: value — the at-rest key may be "
              "lost/rotated; the stored credential is unreadable and reads as blank:", e)
        return ""




def available():
    return bool(_load_key())
