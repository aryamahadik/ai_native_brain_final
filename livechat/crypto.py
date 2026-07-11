"""livechat.crypto — transparent AT-REST encryption of message content.

This is *server-side* at-rest encryption (SOC 2 "encryption of data at rest" control), NOT
end-to-end encryption. The server holds the key, so it can read message bodies (needed for
search, link-previews, notifications). The DB on disk only ever holds ciphertext, so a stolen
ArcadeDB file / backup is useless without the key.

End-to-end encryption (the server CANNOT read the body) is a SEPARATE, opt-in feature for 1:1
DMs — those bodies arrive already-encrypted from the browser (see frontend lib/e2ee.js) and are
stored verbatim with an `e2e:` marker; this module never touches them.

Key resolution (in order):
  1. env LIVECHAT_ENC_KEY  — base64-urlsafe 32 bytes (the production path; rotate-able).
  2. a generated key persisted to `.livechat_enc_key` at the repo root — DEV ONLY, so at-rest
     encryption works out-of-the-box in dev and is STABLE across uvicorn reloads. The file is
     gitignored. In production this fallback is DISABLED: if no LIVECHAT_ENC_KEY resolves,
     _load_key() returns None and encrypt() raises EncryptionUnavailable (fail-closed) rather than
     silently minting a key on the same disk as the ciphertext.
LOSING THE KEY = message history becomes unreadable. In production set LIVECHAT_ENC_KEY (ideally
from a KMS / secret store) and store it OFF the DB volume/backup — never on the same disk as the
ArcadeDB data — and back it up like any other secret.

Wire format of an encrypted field:  "lc1:" + base64url(nonce[12] || AES-256-GCM ciphertext+tag)
Anything without the "lc1:" / "e2e:" prefix is treated as legacy plaintext and returned as-is, so
turning encryption on/off never corrupts existing rows.
"""
import base64
import os
import secrets
from pathlib import Path

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    _HAVE_CRYPTO = True
except Exception:  # pragma: no cover - cryptography is a hard dep, but degrade gracefully
    AESGCM = None
    _HAVE_CRYPTO = False

_PREFIX = "lc1:"          # server at-rest envelope
_E2E_PREFIX = "e2e:"      # client end-to-end ciphertext — never decrypted server-side
_KEY_FILE = Path(__file__).resolve().parent.parent / ".livechat_enc_key"

_key_cache = None


class EncryptionUnavailable(Exception):
    """Raised in production when at-rest encryption was required but no key/cipher is available,
    so message content is NEVER silently persisted as plaintext (SOC 2 encryption-at-rest control)."""


def _is_production():
    """True unless we're explicitly in a dev/test environment. Fails CLOSED (treat unknown as prod)
    so the silent-plaintext fallback only ever happens when someone deliberately opts into dev."""
    env = (os.environ.get("ENV") or os.environ.get("ATMOS_ENV")
           or os.environ.get("ENVIRONMENT") or "").strip().lower()
    if env in ("dev", "development", "local", "test", "testing", "ci"):
        return False
    # explicit dev escape hatch for the silent-plaintext fallback
    if (os.environ.get("LIVECHAT_ALLOW_PLAINTEXT", "").strip() in ("1", "true", "yes")):
        return False
    return True


def _load_key():
    """Return the 32-byte AES key, or None when encryption is unavailable/disabled."""
    global _key_cache
    if _key_cache is not None:
        return _key_cache or None
    if not _HAVE_CRYPTO:
        _key_cache = b""
        return None
    raw = (os.environ.get("LIVECHAT_ENC_KEY") or "").strip()
    if raw:
        try:
            key = base64.urlsafe_b64decode(_pad(raw))
            if len(key) == 32:
                _key_cache = key
                return key
            print("[livechat.crypto] LIVECHAT_ENC_KEY is not 32 bytes — ignoring it")
        except Exception as e:
            print("[livechat.crypto] bad LIVECHAT_ENC_KEY:", e)
    # dev fallback: a persisted per-install key (stable across reloads)
    try:
        if _KEY_FILE.exists():
            key = base64.urlsafe_b64decode(_pad(_KEY_FILE.read_text().strip()))
            if len(key) == 32:
                _key_cache = key
                return key
    except Exception as e:
        print("[livechat.crypto] could not read key file:", e)
    # Auto-generate + persist a per-install key ONLY in dev. In production we NEVER mint a key
    # next to the ciphertext (co-locating key + data on the same volume/backup nullifies the
    # at-rest control). Return None so encrypt() raises EncryptionUnavailable (SOC 2 fail-closed),
    # forcing ops to supply an externally-managed (ideally KMS/secret-store) LIVECHAT_ENC_KEY.
    if _is_production():
        _key_cache = b""
        print("[livechat.crypto] no at-rest key resolved in production — refusing to auto-generate "
              "one next to the data; set LIVECHAT_ENC_KEY (externally managed, off the DB volume)")
        return None
    try:
        key = secrets.token_bytes(32)
        _KEY_FILE.write_text(base64.urlsafe_b64encode(key).decode())
        try:
            os.chmod(_KEY_FILE, 0o600)
        except Exception:
            pass
        _key_cache = key
        print("[livechat.crypto] generated a new at-rest key at .livechat_enc_key "
              "(set LIVECHAT_ENC_KEY in production)")
        return key
    except Exception as e:
        print("[livechat.crypto] could not generate/persist a key — storing plaintext:", e)
        _key_cache = b""
        return None


def _pad(s):
    return s + "=" * (-len(s) % 4)


def is_encrypted(value):
    return isinstance(value, str) and value.startswith(_PREFIX)


def is_e2e(value):
    return isinstance(value, str) and value.startswith(_E2E_PREFIX)


def encrypt(plaintext):
    """Encrypt a string for at-rest storage. Returns the original string if encryption is
    unavailable (so the app still works), or passes through already-e2e ciphertext untouched."""
    if not isinstance(plaintext, str) or plaintext == "":
        return plaintext
    if is_e2e(plaintext) or is_encrypted(plaintext):
        return plaintext  # already protected — never double-wrap
    key = _load_key()
    if not key:
        # A key was expected but is unavailable. In production this is a HARD error — we must not
        # silently persist plaintext (SEC-036-lc). Only a deliberate dev/test env may fall back.
        if _is_production():
            raise EncryptionUnavailable(
                "at-rest encryption key unavailable — refusing to store plaintext "
                "(set LIVECHAT_ENC_KEY, or LIVECHAT_ALLOW_PLAINTEXT=1 for dev)")
        return plaintext
    try:
        nonce = secrets.token_bytes(12)
        ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), None)
        return _PREFIX + base64.urlsafe_b64encode(nonce + ct).decode()
    except Exception as e:
        # The cipher itself failed though a key resolved. Never downgrade to plaintext in prod.
        if _is_production():
            raise EncryptionUnavailable(f"at-rest encryption failed: {e}")
        print("[livechat.crypto] encrypt failed — storing plaintext (dev only):", e)
        return plaintext


def decrypt(value):
    """Decrypt an at-rest field. Plaintext / e2e values pass through unchanged."""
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
        print("[livechat.crypto] decrypt failed:", e)
        return ""


def available():
    """True when at-rest encryption is active (crypto lib present + a key resolved)."""
    return bool(_load_key())
