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
  2. a generated key persisted to `.livechat_enc_key` at the repo root — so at-rest encryption
     works out-of-the-box in dev and is STABLE across uvicorn reloads. The file is gitignored.
LOSING THE KEY = message history becomes unreadable. In production set LIVECHAT_ENC_KEY and back
it up like any other secret.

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
        return plaintext
    try:
        nonce = secrets.token_bytes(12)
        ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), None)
        return _PREFIX + base64.urlsafe_b64encode(nonce + ct).decode()
    except Exception as e:
        print("[livechat.crypto] encrypt failed — storing plaintext:", e)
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
