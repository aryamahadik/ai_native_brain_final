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


def generate_code(admin, *, email=None, ttl_seconds=None, label=None, grant_plan=None):
    """Mint + store a single-use code; return (raw_code, summary). The RAW code is returned to the admin
    (the intended distributor) — it only authorizes ONE email to activate its account, nothing more.

    `grant_plan` makes it a TRIAL code: redeeming it assigns that plan, so the plan picker never
    appears. Deliberately a GRANT and not a bypass — the account ends up holding a real subscription,
    so every downstream limit check, the usage pane and the billing screen all behave normally. A
    "skip the picker" flag would instead create a class of plan-less-but-allowed accounts that every
    one of those surfaces would have to special-case forever."""
    raw = _mint_code()
    cid = store._uuid()
    email_n = sec.normalize_email(email) if email else None
    ttl = int(ttl_seconds) if ttl_seconds else ACCESS_CODE_TTL
    exp = store._now() + ttl
    db.ac(
        "INSERT INTO access_codes SET id=:id, code_hash=:ch, label=:lb, email=:em, status=:cst, "
        "grant_plan=:gp, used=false, created_by=:cb, created_by_email=:cbe, created_at=:ca, expires_at=:exp",
        {"id": cid, "ch": sec.sha256_hex(raw), "lb": label or None, "em": email_n, "cst": "active",
         "gp": (str(grant_plan).strip().lower() if grant_plan else ""),
         "cb": admin.get("id"), "cbe": admin.get("email") or "", "ca": store.now_iso(), "exp": exp},
    )
    return raw, {"id": cid, "email": email_n, "label": label or None, "expires_at": exp,
                 "grant_plan": (str(grant_plan).strip().lower() if grant_plan else "")}


def redeem_for_user(code, *, user_id, user_email, ip=None, ua=None):
    """Redeem a single-use code to authorize a SIGNED-IN user's email. Atomically consumes the code
    (only the request that flips used false→true wins → replay-safe).
    Returns (ok: bool, error: str|None, grant_plan: str) — the plan this code grants, or "".
    Does NOT set users.code_verified and does NOT apply the grant — the caller does both, so the
    single-use consume stays one atomic step with nothing else riding on it."""
    code = (code or "").strip().upper()
    if not code:
        return False, "Enter your access code.", ""
    th = sec.sha256_hex(code)
    rows = db.aq("SELECT FROM access_codes WHERE code_hash=:th LIMIT 1", {"th": th}) or []
    row = rows[0] if rows else None
    if not row or row.get("used") or row.get("status") != "active":
        return False, "This access code is invalid or has already been used.", ""
    if float(row.get("expires_at") or 0) < store._now():
        return False, "This access code has expired.", ""
    if row.get("email") and sec.normalize_email(user_email) != row["email"]:
        return False, "This code was issued for a different email address.", ""
    res = db.ac(
        "UPDATE access_codes SET used=true, status=:cst, used_by_user_id=:uid, used_by_email=:em, "
        "redeemed_at=:g, used_ip=:ip, used_ua=:ua "
        "WHERE code_hash=:th AND used=false AND status='active'",
        {"cst": "used", "uid": user_id, "em": sec.normalize_email(user_email), "g": store._now(),
         "ip": ip or "", "ua": (ua or "")[:300], "th": th},
    )
    if store._affected(res) < 1:   # lost the single-use race
        return False, "This access code has already been used.", ""
    return True, None, str(row.get("grant_plan") or "").strip().lower()


def apply_grant_plan(user_id, plan_key):
    """Assign the plan an access code granted. Returns (ok, detail).

    THE COMPANY RULE IS THE SAME ONE, DELIBERATELY. On a corporate domain the company record is
    created by whoever COMMITS TO A PLAN FIRST — that is what `select_plan` does when it sees a
    `company_candidate`, and it is where `established_via='first_plan_purchase'` comes from. A code
    that grants a plan IS that commitment, so it must establish the company the same way; letting it
    assign a plan without claiming the domain would leave a paid-up account that is nobody's company,
    and the next colleague to pick a plan would silently become the owner instead.

    A company MEMBER is not given their own plan. That is not a limitation to route around — members
    ride the owner's plan by design (`company_member` never sees the picker), so granting them a
    personal one would create a second billing principal inside one company. The redemption still
    succeeds; the grant simply does not apply, and says so.
    """
    from auth import store as _store
    from billing import store as _bstore
    from billing import plans as _plans
    key = str(plan_key or "").strip().lower()
    if not key:
        return False, ""
    plan = _plans.get(key)
    if plan is None:
        return False, f"unknown plan {key!r}"
    state = _store.company_account_state(user_id)
    kind = state.get("kind")
    if kind == "company_member":
        return False, "rides the company owner's plan"
    if kind == "verification_required":
        return False, "work email not verified yet"
    account_id = user_id
    if kind == "company_candidate":
        try:
            company = _store.claim_company_for_verified_user(user_id)
        except Exception as e:                                            # noqa: BLE001
            return False, f"could not establish the company: {type(e).__name__}"
        if not company or company.get("owner_id") != user_id:
            # A verified colleague won the race and owns the domain — they are the billing
            # principal now, so this account is a member and must not get its own plan.
            return False, "another colleague established this company first"
    # status="trialing", not "active". Nothing in the codebase gates on subscription status today,
    # so this is inert to every limit check and entitlement — the account holds a real Build plan
    # with Build's capacity. It exists so the billing pane can say "Free trial" instead of quoting a
    # price the person was never asked to pay, and so you can tell a granted plan from a purchased
    # one later without guessing from the audit log.
    _bstore.set_plan(account_id, key, status="trialing")
    return True, key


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
        # WHICH KIND OF INVITE THIS IS. The serializer is an explicit allow-list — which is right,
        # it is what keeps code_hash out — so a new column is invisible until it is named here. The
        # admin list badges and the Trial/Official filters read this; without it every code renders
        # as "Official" and a free-plan invite is indistinguishable from a paid one once minted.
        "grant_plan": r.get("grant_plan") or "",
    } for r in rows[:lim]]
    return {"codes": codes, "has_more": has_more}


def revoke_code(code_id):
    """Revoke a code before it is redeemed. Returns True if a row changed."""
    res = db.ac("UPDATE access_codes SET status=:cst WHERE id=:id", {"cst": "revoked", "id": code_id})
    return store._affected(res) >= 1
