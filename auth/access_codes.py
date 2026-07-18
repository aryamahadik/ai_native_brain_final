"""Admin-generated ACCESS CODES that authorize a user's email (invite-only gate).

Model: an atmos admin generates a single-use code (admin-portal → POST /api/admin/access-codes) and
hands it to an invited person. That person creates an account on the PRODUCT normally, then redeems the
code ONCE (authenticated → POST /api/access/verify-code). Redeeming permanently marks their account
`code_verified=true`; from then on they log in freely with NO code. The code is consumed on redeem.

The code is a one-time EMAIL AUTHORIZATION, not a session pass — there is no cookie and no short-lived
grant. Reuses the same single-use atomic-consume + hash-at-rest pattern as the password-reset flow. Lives
in the atmos_auth GLOBAL db (never workspace-scoped). The secret is stored ONLY as sha256 (`code_hash`).
Revoking a row (status → 'revoked') kills it before it is redeemed.
"""
import os
import secrets

from . import db
from . import store
from . import security as sec

# Unredeemed code lifetime (default 7d; an admin can pass a custom ttl or a very large one).
ACCESS_CODE_TTL = int(os.environ.get("AUTH_ACCESS_CODE_TTL", str(7 * 24 * 3600)))

_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no ambiguous I/O/0/1 → human-typable


def _mint_code():
    """A short, typeable code: 3 groups of 4 uppercase alnum, e.g. A7KP-3RM9-XQ2F."""
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(12))
    return f"{raw[0:4]}-{raw[4:8]}-{raw[8:12]}"


def generate_code(admin, *, email=None, ttl_seconds=None, label=None):
    """Mint + store a single-use code; return (raw_code, summary). The RAW code is returned to the admin
    (the intended distributor) — it only authorizes ONE email to activate its account, nothing more."""
    raw = _mint_code()
    cid = store._uuid()
    email_n = sec.normalize_email(email) if email else None
    ttl = int(ttl_seconds) if ttl_seconds else ACCESS_CODE_TTL
    exp = store._now() + ttl
    db.ac(
        "INSERT INTO access_codes SET id=:id, code_hash=:ch, label=:lb, email=:em, status=:cst, "
        "used=false, created_by=:cb, created_by_email=:cbe, created_at=:ca, expires_at=:exp",
        {"id": cid, "ch": sec.sha256_hex(raw), "lb": label or None, "em": email_n, "cst": "active",
         "cb": admin.get("id"), "cbe": admin.get("email") or "", "ca": store.now_iso(), "exp": exp},
    )
    return raw, {"id": cid, "email": email_n, "label": label or None, "expires_at": exp}


def redeem_for_user(code, *, user_id, user_email, ip=None, ua=None):
    """Redeem a single-use code to authorize a SIGNED-IN user's email. Atomically consumes the code
    (only the request that flips used false→true wins → replay-safe). Returns (ok: bool, error: str|None).
    Does NOT set users.code_verified — the caller does that after this returns ok."""
    code = (code or "").strip().upper()
    if not code:
        return False, "Enter your access code."
    th = sec.sha256_hex(code)
    rows = db.aq("SELECT FROM access_codes WHERE code_hash=:th LIMIT 1", {"th": th}) or []
    row = rows[0] if rows else None
    if not row or row.get("used") or row.get("status") != "active":
        return False, "This access code is invalid or has already been used."
    if float(row.get("expires_at") or 0) < store._now():
        return False, "This access code has expired."
    if row.get("email") and sec.normalize_email(user_email) != row["email"]:
        return False, "This code was issued for a different email address."
    res = db.ac(
        "UPDATE access_codes SET used=true, status=:cst, used_by_user_id=:uid, used_by_email=:em, "
        "redeemed_at=:g, used_ip=:ip, used_ua=:ua "
        "WHERE code_hash=:th AND used=false AND status='active'",
        {"cst": "used", "uid": user_id, "em": sec.normalize_email(user_email), "g": store._now(),
         "ip": ip or "", "ua": (ua or "")[:300], "th": th},
    )
    if store._affected(res) < 1:   # lost the single-use race
        return False, "This access code has already been used."
    return True, None


def consumed_by_user(code, user_id):
    """True if this exact code was already consumed BY this user. Lets verify-code recover two edge
    cases without stranding the account: (1) a partial failure last time (code consumed but the
    code_verified flag write failed) and (2) a concurrent double-submit whose losing request lost the
    single-use race — in both cases the code IS spent for THIS user, so the account may be marked
    verified idempotently instead of returning a spurious 'already used'."""
    code = (code or "").strip().upper()
    if not code:
        return False
    rows = db.aq("SELECT used, used_by_user_id FROM access_codes WHERE code_hash=:th LIMIT 1",
                 {"th": sec.sha256_hex(code)}) or []
    r = rows[0] if rows else None
    return bool(r and r.get("used") and r.get("used_by_user_id") == user_id)


def list_codes(*, limit=200, offset=0):
    """Newest-first admin feed. NEVER returns code_hash."""
    lim = int(limit)
    rows = db.aq("SELECT FROM access_codes ORDER BY created_at DESC SKIP :off LIMIT :lim",
                 {"off": int(offset), "lim": lim + 1}) or []
    has_more = len(rows) > lim
    codes = [{
        "id": r.get("id"), "label": r.get("label"), "email": r.get("email"),
        "status": r.get("status"), "created_by": r.get("created_by_email") or r.get("created_by"),
        "created_at": r.get("created_at"), "expires_at": r.get("expires_at"),
        "used_by_email": r.get("used_by_email"), "redeemed_at": r.get("redeemed_at"),
        "redeemed": bool(r.get("used")),
    } for r in rows[:lim]]
    return {"codes": codes, "has_more": has_more}


def revoke_code(code_id):
    """Revoke a code before it is redeemed. Returns True if a row changed."""
    res = db.ac("UPDATE access_codes SET status=:cst WHERE id=:id", {"cst": "revoked", "id": code_id})
    return store._affected(res) >= 1
