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
except Exception:  # pragma: no cover
    AESGCM = None
    _HAVE_CRYPTO = False

_PREFIX = "sb1:"
_KEY_FILE = Path(__file__).resolve().parent.parent / ".atmos_secret_key"
_key_cache = None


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
    """Encrypt a string. Returns the original if crypto is unavailable, or already-encrypted
    values untouched (never double-wrap)."""
    if not isinstance(plaintext, str) or plaintext == "":
        return plaintext
    if is_encrypted(plaintext):
        return plaintext
    key = _load_key()
    if not key:
        return plaintext
    try:
        nonce = secrets.token_bytes(12)
        ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), None)
        return _PREFIX + base64.urlsafe_b64encode(nonce + ct).decode()
    except Exception as e:
        print("[secretbox] encrypt failed — storing plaintext:", e)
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
        print("[secretbox] decrypt failed:", e)
        return ""


def encrypt_fields(d, fields):
    """Return a shallow copy of dict `d` with the named secret `fields` encrypted (others intact)."""
    if not isinstance(d, dict):
        return d
    out = dict(d)
    for f in fields:
        if f in out and isinstance(out[f], str):
            out[f] = encrypt(out[f])
    return out


def decrypt_fields(d, fields):
    if not isinstance(d, dict):
        return d
    out = dict(d)
    for f in fields:
        if f in out and isinstance(out[f], str):
            out[f] = decrypt(out[f])
    return out


def available():
    return bool(_load_key())
