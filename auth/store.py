"""CRUD over atmos_auth (users · sessions · tokens · workspaces · memberships).

All writes are parameterized (escape-safe). Timestamps: `created_at` etc. are ISO strings for
humans; expiry fields are epoch seconds (numbers) for trivial comparison. Session/token rows are
keyed by the SHA-256 of the secret, never the secret itself.
"""
import os
import time
import uuid
import re
from datetime import datetime, timezone

from . import db
from . import security as sec
from security import secretbox as _sb   # at-rest encryption for transient OAuth secrets (verifier/nonce)


def _uuid():
    return uuid.uuid4().hex


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _now():
    return time.time()


# SEC-P4 (F088/F090): the sliding-idle-window refresh writes at most one UPDATE per this many seconds
# per session (a valid read stays valid without a DB write on EVERY authenticated request).
_SLIDE_MIN_DELTA_SECONDS = 60

# The activity stamp (`sessions.last_seen_at`) rides the SAME write budget: at most one UPDATE per
# session per this many seconds. It carries its own throttle rather than piggybacking on the expiry
# condition above — see get_session_by_token() for why that distinction is load-bearing.
_SEEN_MIN_DELTA_SECONDS = 60


def _legacy_abs_cap(row):
    """Absolute hard cap for a pre-SEC-P4 session that has no `abs_expires_at`.

    Such a row's `expires_at` was minted as created_at + SESSION_TTL (the OLD 30-day absolute value with
    no idle window), so that IS its original cap. Clamp defensively to created_at + SESSION_TTL when the
    timestamp parses, and never exceed now + SESSION_TTL so a bogus/oversized legacy value can't grant an
    unbounded lifetime. Pure + never raises (falls back to the existing expires_at)."""
    now = _now()
    exp = float(row.get("expires_at") or 0) or (now + sec.SESSION_TTL_SECONDS)
    cap = exp
    created = row.get("created_at")
    if created:
        try:
            c = datetime.strptime(str(created)[:19], "%Y-%m-%dT%H:%M:%S").replace(
                tzinfo=timezone.utc).timestamp()
            cap = min(cap, c + sec.SESSION_TTL_SECONDS)
        except Exception:
            pass
    return min(cap, now + sec.SESSION_TTL_SECONDS)


# ── users ────────────────────────────────────────────────────────────────────
def create_user(email, password_hash, name=None):
    uid = _uuid()
    db.ac(
        "INSERT INTO users SET id=:id, email=:email, name=:name, email_verified=false, "
        "code_verified=false, "
        "password_hash=:ph, onboarded=false, created_at=:ts, updated_at=:ts, last_login_at=null",
        {"id": uid, "email": email, "name": name or email.split("@")[0], "ph": password_hash, "ts": now_iso()},
    )
    return get_user_by_id(uid)


def get_user_by_email(email):
    rows = db.aq("SELECT FROM users WHERE email = :email LIMIT 1", {"email": email})
    return rows[0] if rows else None


def get_user_by_id(uid):
    rows = db.aq("SELECT FROM users WHERE id = :id LIMIT 1", {"id": uid})
    return rows[0] if rows else None


def get_user_by_google_sub(sub):
    """Find a user by their stable Google subject id (`sub`), or None."""
    if not sub:
        return None
    rows = db.aq("SELECT FROM users WHERE google_sub = :s LIMIT 1", {"s": sub})
    return rows[0] if rows else None


def create_google_user(email, sub, name=None, picture=None):
    """Create a user that signs in with Google only (no password). The email is Google-verified."""
    uid = _uuid()
    db.ac(
        "INSERT INTO users SET id=:id, email=:email, name=:name, email_verified=true, "
        "code_verified=false, "
        "password_hash=null, google_sub=:sub, picture=:pic, auth_provider='google', "
        "onboarded=false, created_at=:ts, updated_at=:ts, last_login_at=null",
        {"id": uid, "email": email, "name": name or email.split("@")[0], "sub": sub,
         "pic": picture, "ts": now_iso()},
    )
    return get_user_by_id(uid)


def link_google(uid, sub, picture=None):
    """Link a Google identity to an EXISTING (password) account, ATOMICALLY. Only ever called after
    Google has verified the email matches — a safe automatic merge, not a takeover.

    The guarded WHERE makes the check-and-set a single operation: it links ONLY if this user has no
    Google identity yet (or already holds THIS one), so a concurrent/duplicate request can never
    overwrite a different sub (closes the TOCTOU race). Returns True if linked (or already linked to
    this sub), False if the row now holds a DIFFERENT sub — in which case the caller must fail closed.
    """
    res = db.ac(
        "UPDATE users SET google_sub=:sub, email_verified=true, picture=:pic, "
        "auth_provider='password,google', updated_at=:ts "
        "WHERE id=:id AND (google_sub IS NULL OR google_sub=:sub)",
        {"sub": sub, "pic": picture, "ts": now_iso(), "id": uid},
    )
    return _affected(res) >= 1


def set_password(uid, password_hash):
    db.ac("UPDATE users SET password_hash=:ph, updated_at=:ts WHERE id=:id",
          {"ph": password_hash, "ts": now_iso(), "id": uid})


def set_code_verified(uid):
    """Permanently mark an account as access-code verified (invite-only gate passed). Idempotent."""
    db.ac("UPDATE users SET code_verified=true, code_verified_at=:ts, updated_at=:ts WHERE id=:id",
          {"ts": now_iso(), "id": uid})


def clear_password(uid):
    """Drop the password on an account (Google takes over an UNVERIFIED local account — kills a
    pre-registration attacker's password; the real owner can re-set one via 'forgot password')."""
    db.ac("UPDATE users SET password_hash=null, updated_at=:ts WHERE id=:id", {"ts": now_iso(), "id": uid})


def set_name(uid, name):
    """THE canonical write for a display name. Every surface resolves against it at read time
    (auth/avatars.py), so the cache is dropped here — exactly like set_avatar — or the rename would
    take up to TTL_SEC to appear on historical rows."""
    db.ac("UPDATE users SET name=:name, updated_at=:ts WHERE id=:id",
          {"name": name, "ts": now_iso(), "id": uid})
    try:
        from . import avatars as _av
        _av.invalidate(uid)
    except Exception:                                                 # noqa: BLE001
        pass


def set_avatar(uid, avatar):
    """Set the user's cartoon-avatar id (a short string like 'a42'). Schemaless column.

    THE canonical write — every surface resolves against this at read time (auth/avatars.py), so
    the cache is dropped here or the change would take up to TTL_SEC to appear."""
    db.ac("UPDATE users SET avatar=:av, updated_at=:ts WHERE id=:id",
          {"av": avatar, "ts": now_iso(), "id": uid})
    try:
        from . import avatars as _av
        _av.invalidate(uid)
    except Exception:                                                 # noqa: BLE001
        pass


def set_title(uid, title):
    """Set the user's self-described role/job title (e.g. 'Product Manager'). Schemaless; neutral params."""
    db.ac("UPDATE users SET title=:t, updated_at=:ts WHERE id=:id",
          {"t": title or None, "ts": now_iso(), "id": uid})


def set_working_hours(uid, blob):
    """The user's working days + hours, as a JSON STRING — the same convention
    `workspaces.role_permissions` uses for a JSON blob on an auth row. Falsy clears it back to
    "no schedule set", which readers resolve to the Mon-Fri default. Neutral param per the
    reserved-word trap."""
    import json
    db.ac("UPDATE users SET working_hours=:wh, updated_at=:ts WHERE id=:id",
          {"wh": (json.dumps(blob) if blob else None), "ts": now_iso(), "id": uid})


def set_bio(uid, bio):
    """Set the user's short bio / about line (shown on their profile card). Schemaless; neutral params."""
    db.ac("UPDATE users SET bio=:b, updated_at=:ts WHERE id=:id",
          {"b": bio or None, "ts": now_iso(), "id": uid})


def mark_onboarded(uid):
    """Flip the account-level profile-setup gate (set once after the post-plan onboarding step)."""
    db.ac("UPDATE users SET onboarded=true, updated_at=:ts WHERE id=:id",
          {"ts": now_iso(), "id": uid})


def delete_user(uid):
    """Hard-delete an identity and every account-scoped record keyed to it.

    The caller must remove owned workspaces first because that operation drops the tenant database
    pair.  The optional billing/admin tables are cleaned best-effort so the core auth package still
    works in installations where those schemas have not yet been provisioned.
    """
    # Capture the email BEFORE the identity row goes: team invitations are keyed by EMAIL, not by
    # user_id, so a user_id-scoped cascade never reaches them (see the invitations sweep below).
    email = None
    try:
        _u = db.aq("SELECT email FROM users WHERE id = :id LIMIT 1", {"id": uid})
        if _u:
            email = (_u[0] or {}).get("email")
    except Exception:
        pass
    db.ac("DELETE FROM sessions WHERE user_id = :id", {"id": uid})
    db.ac("DELETE FROM workspace_members WHERE user_id = :id", {"id": uid})
    db.ac("DELETE FROM password_reset_tokens WHERE user_id = :id", {"id": uid})
    # Work-email verification is an account credential just like a password-reset or email-change
    # token.  Delete it with the identity so a deleted account can never leave a reusable proof
    # record behind (for example during a privacy erasure or a full test-environment reset).
    db.ac("DELETE FROM email_verification_tokens WHERE user_id = :id", {"id": uid})
    db.ac("DELETE FROM email_change_tokens WHERE user_id = :id", {"id": uid})
    try:
        db.ac("DELETE FROM user_presence WHERE user_id = :id", {"id": uid})
    except Exception:
        pass
    # A company account cannot outlive its billing owner. The caller has already removed the
    # owner's workspaces before delete_user() runs, so deleting this record cannot strand a live
    # tenant or transfer domain billing to an arbitrary member.
    try:
        db.ac("DELETE FROM companies WHERE owner_id = :id", {"id": uid})
    except Exception:
        pass
    # These records are account data, not platform configuration.  Removing them here makes
    # self-service deletion as complete as an admin deletion and prevents a later user-id reuse
    # from inheriting an old plan, meter, credit, note, or personally identifying audit receipt.
    for statement in (
        "DELETE FROM subscriptions WHERE user_id = :id",
        "DELETE FROM usage_events WHERE account_id = :id",
        "DELETE FROM admin_notes WHERE user_id = :id",
        "DELETE FROM credit_ledger WHERE account_id = :id",
        "DELETE FROM admin_audit WHERE actor_id = :id OR target_id = :id",
    ):
        try:
            db.ac(statement, {"id": uid})
        except Exception:
            pass
    # Email team invitations outlive a user_id cascade because they are keyed by EMAIL. Left behind,
    # a re-created account with the SAME email would find its old pending invitation (a still-valid
    # join token) and rejoin the workspace — exactly the access the deletion was meant to sever.
    if email:
        try:
            db.ac("DELETE FROM invitations WHERE email = :email", {"email": email})
        except Exception:
            pass
    db.ac("DELETE FROM users WHERE id = :id", {"id": uid})


def set_email(uid, email):
    db.ac("UPDATE users SET email=:email, email_verified=true, updated_at=:ts WHERE id=:id",
          {"email": email, "ts": now_iso(), "id": uid})


def touch_login(uid):
    db.ac("UPDATE users SET last_login_at=:ts WHERE id=:id", {"ts": now_iso(), "id": uid})


# ── verified company-domain accounts ─────────────────────────────────────────
def corporate_domain_for_user(user_or_id):
    """Return a claimable business domain, or ``None`` for a personal/invalid address.

    A company is intentionally keyed by the exact normalized email domain—not a fuzzy domain
    similarity.  Free mailbox providers remain personal accounts and can never be claimed as a
    shared company merely because two unrelated people use the same provider.
    """
    user = user_or_id if isinstance(user_or_id, dict) else get_user_by_id(user_or_id)
    domain = sec.email_domain((user or {}).get("email"))
    return domain if domain and not sec.is_free_email_domain(domain) else None


def get_company_by_domain(domain):
    domain = (domain or "").strip().lower()
    if not domain:
        return None
    rows = db.aq("SELECT FROM companies WHERE domain=:domain LIMIT 1", {"domain": domain}) or []
    return rows[0] if rows else None


def get_company_by_id(company_id):
    rows = db.aq("SELECT FROM companies WHERE id=:id LIMIT 1", {"id": company_id}) or []
    return rows[0] if rows else None


def get_company_for_user(user_or_id):
    """Find the company associated with a user's verified corporate email domain.

    This does *not* grant membership. It only identifies the company billing boundary; invite or
    email-invitation acceptance remains the sole path into a workspace.
    """
    user = user_or_id if isinstance(user_or_id, dict) else get_user_by_id(user_or_id)
    domain = corporate_domain_for_user(user)
    return get_company_by_domain(domain) if domain else None


def list_companies():
    return db.aq("SELECT FROM companies LIMIT 50000") or []


def company_display_name(company_or_domain):
    """Stable company label for admin surfaces: the registered domain stem, never an owner's name.

    ``acme.com`` → ``acme`` and ``north-star.co.uk`` → ``north-star``.  The full domain remains
    available separately as the durable identity/provenance field.
    """
    domain = (company_or_domain.get("domain") if isinstance(company_or_domain, dict)
              else company_or_domain) or ""
    domain = str(domain).strip().lower()
    return domain.split(".", 1)[0] or domain


def claim_company_for_verified_user(user_id):
    """Atomically establish a previously-unclaimed corporate company at first plan purchase.

    Call this only from the successful company-plan selection/checkout completion path. A verified
    mailbox proves the buyer controls its address, but does not create a company by itself. The
    unique domain index is the race barrier: if two verified coworkers attempt the first purchase
    concurrently, exactly one becomes the owner; the loser is returned the existing company and
    must join with an invite.
    """
    user = get_user_by_id(user_id)
    if not user:
        raise LookupError("Account not found.")
    domain = corporate_domain_for_user(user)
    if not domain:
        return None
    if not user.get("email_verified"):
        raise PermissionError("Verify your work email before creating your company account.")
    existing = get_company_by_domain(domain)
    if existing:
        return existing
    company_id = _uuid()
    try:
        db.ac(
            "INSERT INTO companies SET id=:id, domain=:domain, owner_id=:owner, display_name=:label, "
            "verified_at=:ts, verification_method='verified_work_email', established_via='first_plan_purchase', created_at=:ts",
            {"id": company_id, "domain": domain, "owner": user_id,
             "label": company_display_name(domain), "ts": now_iso()},
        )
    except Exception:
        # The only expected create race is the UNIQUE domain index. Never infer ownership from an
        # exception; re-read and fail closed if no valid winner can be found.
        existing = get_company_by_domain(domain)
        if existing:
            return existing
        raise
    return get_company_by_id(company_id)


def company_account_state(user_or_id):
    """Return the safe company/billing relationship for a user.

    ``kind`` is one of individual, company_candidate, company_owner, company_member, or
    verification_required. A corporate member is intentionally *not* an account owner and cannot
    create a personal company plan. Personal/free-mail users remain independent accounts.
    """
    user = user_or_id if isinstance(user_or_id, dict) else get_user_by_id(user_or_id)
    if not user:
        return {"kind": "individual", "company": None, "billing_owner_id": None}
    domain = corporate_domain_for_user(user)
    if not domain:
        return {"kind": "individual", "company": None, "billing_owner_id": user.get("id")}
    company = get_company_by_domain(domain)
    if company is None:
        return {
            "kind": "verification_required" if not user.get("email_verified") else "company_candidate",
            "company": None, "domain": domain, "billing_owner_id": user.get("id"),
        }
    if not user.get("email_verified"):
        # A matching address string is not proof of mailbox control. Even when the company already
        # exists, verify before treating the person as a company member or allowing a domain-locked
        # invite code to be redeemed.
        return {
            "kind": "verification_required", "company": company, "domain": domain,
            "billing_owner_id": company.get("owner_id"),
        }
    return {
        "kind": "company_owner" if company.get("owner_id") == user.get("id") else "company_member",
        "company": company, "domain": domain, "billing_owner_id": company.get("owner_id"),
    }


def create_email_verification_token(user_id):
    """Mint a single-use work-email verification token; only its hash is persisted."""
    token = sec.mint_token()
    # One current token per user keeps the table compact and makes re-send unambiguous.
    db.ac("DELETE FROM email_verification_tokens WHERE user_id=:uid", {"uid": user_id})
    db.ac(
        "INSERT INTO email_verification_tokens SET token_hash=:th, user_id=:uid, created_at=:ts, "
        "expires_at=:exp, used=false",
        {"th": sec.sha256_hex(token), "uid": user_id, "ts": now_iso(),
         "exp": _now() + sec.EMAIL_CHANGE_TTL_SECONDS},
    )
    return token


def consume_email_verification_token(token):
    """Atomically consume a verification token and mark that exact account email verified."""
    if not token:
        return None
    token_hash = sec.sha256_hex(token)
    rows = db.aq("SELECT FROM email_verification_tokens WHERE token_hash=:th LIMIT 1", {"th": token_hash}) or []
    row = rows[0] if rows else None
    if not row or row.get("used") or float(row.get("expires_at") or 0) < _now():
        return None
    result = db.ac("UPDATE email_verification_tokens SET used=true WHERE token_hash=:th AND used=false", {"th": token_hash})
    if _affected(result) < 1:
        return None
    user_id = row.get("user_id")
    db.ac("UPDATE users SET email_verified=true, updated_at=:ts WHERE id=:id", {"ts": now_iso(), "id": user_id})
    return get_user_by_id(user_id)


# ── email verification via a 6-digit OTP CODE (entered in the platform) ────────
import secrets as _secrets  # noqa: E402

EMAIL_CODE_TTL = 900              # 15 minutes
EMAIL_CODE_MAX_ATTEMPTS = 5       # brute-force cap: 5 wrong tries → the code is burned, request a new one


def create_email_verification_code(user_id):
    """Mint a single-use 6-digit email-verification OTP. Only the sha256 HASH is persisted (SOC2 — the
    raw code never touches the DB). One active code per user (a new code invalidates the old). Returns
    the raw 6-digit code for the caller to email."""
    code = f"{_secrets.randbelow(1_000_000):06d}"
    db.ac("DELETE FROM email_verification_tokens WHERE user_id=:uid", {"uid": user_id})
    db.ac(
        "INSERT INTO email_verification_tokens SET code_hash=:ch, user_id=:uid, created_at=:ts, "
        "expires_at=:exp, used=false, attempts=0",
        {"ch": sec.sha256_hex(code), "uid": user_id, "ts": now_iso(), "exp": _now() + EMAIL_CODE_TTL},
    )
    return code


def verify_email_code(user_id, code):
    """Verify a 6-digit OTP for THIS user. Returns (ok: bool, error: str|None). Brute-force safe: a
    per-code attempt counter burns the code after EMAIL_CODE_MAX_ATTEMPTS wrong tries (constant work,
    hashed compare). On success the code is consumed and users.email_verified is set."""
    code = (code or "").strip()
    if not (code.isdigit() and len(code) == 6):
        return False, "Enter the 6-digit code from your email."
    rows = db.aq("SELECT FROM email_verification_tokens WHERE user_id=:uid LIMIT 1", {"uid": user_id}) or []
    row = rows[0] if rows else None
    if not row or row.get("used") or not row.get("code_hash"):
        return False, "No active code. Request a new one."
    if float(row.get("expires_at") or 0) < _now():
        db.ac("DELETE FROM email_verification_tokens WHERE user_id=:uid", {"uid": user_id})
        return False, "That code has expired. Request a new one."
    if int(row.get("attempts") or 0) >= EMAIL_CODE_MAX_ATTEMPTS:
        db.ac("DELETE FROM email_verification_tokens WHERE user_id=:uid", {"uid": user_id})
        return False, "Too many attempts. Request a new code."
    if sec.sha256_hex(code) != row.get("code_hash"):
        db.ac("UPDATE email_verification_tokens SET attempts=:n WHERE user_id=:uid",
              {"n": int(row.get("attempts") or 0) + 1, "uid": user_id})
        return False, "That code is incorrect."
    db.ac("DELETE FROM email_verification_tokens WHERE user_id=:uid", {"uid": user_id})
    db.ac("UPDATE users SET email_verified=true, updated_at=:ts WHERE id=:id", {"ts": now_iso(), "id": user_id})
    return True, None


# ── presence (account-level status + heartbeat) ───────────────────────────────
def set_presence(uid, status=None, custom_text=None, custom_emoji=None, clear_custom=False):
    """Upsert a user's presence: their chosen status (online/away/dnd/in_call/invisible), an optional
    custom status text + emoji, and a fresh heartbeat (last_active). Neutral params (no reserved-word
    traps). Emulated upsert (UPDATE → INSERT on miss) since UPSERT needs a unique index + is finicky."""
    now = _now()
    sets = ["last_active=:la", "updated_at=:ts"]
    params = {"la": now, "ts": now_iso(), "id": uid}
    if status is not None:
        sets.append("status=:st"); params["st"] = status
    if clear_custom:
        sets.append("custom_text=null"); sets.append("custom_emoji=null")
    else:
        if custom_text is not None:
            sets.append("custom_text=:ct"); params["ct"] = (custom_text or None)
        if custom_emoji is not None:
            sets.append("custom_emoji=:ce"); params["ce"] = (custom_emoji or None)
    res = db.ac(f"UPDATE user_presence SET {', '.join(sets)} WHERE user_id=:id", params)
    if _affected(res) < 1:
        try:
            db.ac(
                "INSERT INTO user_presence SET user_id=:id, status=:st, custom_text=:ct, custom_emoji=:ce, "
                "last_active=:la, updated_at=:ts",
                {"id": uid, "st": (status or "online"), "ct": (custom_text or None),
                 "ce": (custom_emoji or None) if not clear_custom else None, "la": now, "ts": now_iso()},
            )
        except Exception:
            # lost the create race (a concurrent heartbeat/tab inserted first → unique-index conflict);
            # the row now exists, so just apply the UPDATE again instead of 500-ing.
            db.ac(f"UPDATE user_presence SET {', '.join(sets)} WHERE user_id=:id", params)


def touch_presence(uid):
    """Heartbeat — just refresh last_active so the user stays 'online' to others (no status change)."""
    res = db.ac("UPDATE user_presence SET last_active=:la WHERE user_id=:id", {"la": _now(), "id": uid})
    if _affected(res) < 1:
        try:
            db.ac("INSERT INTO user_presence SET user_id=:id, status='online', last_active=:la, updated_at=:ts",
                  {"id": uid, "la": _now(), "ts": now_iso()})
        except Exception:
            db.ac("UPDATE user_presence SET last_active=:la WHERE user_id=:id", {"la": _now(), "id": uid})


def mark_signed_out(uid):
    """Record that this account's presence has DEFINITELY ended (sign-out / every session revoked).

    Without this, going offline is inferred from a heartbeat that simply stops arriving — so somebody
    who signed out stayed 'online' for the rest of the 90s TTL, and only then did a viewer's next poll
    notice. Sign-out is not something we have to infer: it is an event, so stamp it and let `online`
    flip on the very next read.

    Deliberately does NOT touch `last_active` — the person WAS active right up to this moment, and
    that is exactly what the "Last active" column must keep showing. Only the LIVENESS claim ends.
    Self-clearing: signing back in writes a fresh `last_active`, which is newer than this stamp.

    No INSERT on miss: a user with no presence row has no heartbeat either, so they are already
    offline and creating a row would only add noise."""
    try:
        db.ac("UPDATE user_presence SET offline_at=:goneat WHERE user_id=:id",
              {"goneat": _now(), "id": uid})
    except Exception:
        pass   # presence is non-critical; the TTL remains as the backstop


def get_presence_many(ids):
    """Batch-fetch presence rows for a list of user ids → {user_id: {status,custom_text,custom_emoji,last_active}}.
    Best-effort: a missing table / transient returns {} (presence is non-critical)."""
    ids = [i for i in (ids or []) if i]
    if not ids:
        return {}
    ph = ", ".join(f":p{i}" for i in range(len(ids)))
    params = {f"p{i}": v for i, v in enumerate(ids)}
    try:
        rows = db.aq(
            f"SELECT user_id, status, custom_text, custom_emoji, last_active FROM user_presence WHERE user_id IN [{ph}]",
            params,
        )
        return {r.get("user_id"): r for r in rows if r.get("user_id")}
    except Exception:
        return {}


# ── last active — ONE authoritative answer, merged from every real activity signal ────────────
#
# `users.last_login_at` is NOT "last active". It is written once, at sign-in, and a session lives for
# up to 30 days — so somebody who opens the product every morning can carry a month-old value, and
# somebody signed in on a still-valid cookie from before this column existed reads as "Never". That
# is precisely how the admin People table came to show stale dates for accounts that were in use the
# same day: the column was labelled "Last active" and fed `last_login_at`.
#
# THREE signals actually record USE, and the truth is the LATEST of them:
#
#   presence  `user_presence.last_active`  the browser heartbeat, every 35s while an app tab is open
#                                          (frontend/lib/presence.js). Finest grained, and the only
#                                          one that can establish LIVENESS — but it exists only while
#                                          the main app shell is mounted.
#   request   `sessions.last_seen_at`      stamped server-side on any authenticated request, at most
#                                          once a minute per session (get_session_by_token). Covers
#                                          everything the heartbeat cannot see: the admin portal, an
#                                          API client, a tab that never reached the app shell, a
#                                          browser that blocked the beacon. Impersonation sessions are
#                                          excluded at the write site.
#   login     `users.last_login_at`        the sign-in itself. The floor, and all we had before.
#
# Every read here is best-effort: a missing table or a transient drops that ONE signal rather than the
# answer. A merged value built from two of three still beats the login date, and a listing must never
# fail because presence was briefly unavailable.
ONLINE_WINDOW_SECONDS = float(os.environ.get("AUTH_ONLINE_WINDOW", "90"))
# Above this many accounts a scoped `IN [...]` lookup stops being the cheaper shape, so fall back to
# one capped table scan filtered in Python. Both paths feed the identical merge.
_ACTIVITY_SCOPED_MAX = int(os.environ.get("AUTH_ACTIVITY_SCOPED_MAX", "300"))
_ACTIVITY_SCAN_CAP = int(os.environ.get("AUTH_ACTIVITY_SCAN_CAP", "50000"))
_ACTIVITY_READ_WARNED = set()   # one log line per table, not one per request


# 9999-12-31T23:59:59Z — the ceiling datetime can represent. Anything at or past it (including inf,
# which float("1e400") happily produces from a corrupt row) is not a timestamp.
_MAX_EPOCH = 253_402_300_799.0


def _usable_epoch(epoch):
    """A timestamp we can both compare AND render. `epoch == epoch` is the NaN test — NaN compares
    False against everything, so without this a corrupt row would sort unpredictably and then render
    as blank, which reads as 'never active' rather than as bad data."""
    if epoch is None or epoch != epoch:
        return None
    return epoch if 0 < epoch < _MAX_EPOCH else None


def to_epoch(value):
    """Epoch seconds from an epoch number, a numeric string, or an ISO timestamp. None if unusable.

    Needed because the three signals genuinely disagree on representation: presence/session stamps are
    epoch floats (cheap comparison) while `last_login_at` is an ISO string (human readable) — the
    convention this module's own docstring sets out. A naive ISO value is UTC, which is what now_iso()
    writes."""
    if value is None or value == "" or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return _usable_epoch(float(value))
    text = str(value).strip()
    if not text:
        return None
    try:
        return _usable_epoch(float(text))
    except ValueError:
        pass
    iso = text.replace(" ", "T")
    if iso.endswith("Z"):
        iso = iso[:-1] + "+00:00"
    for candidate in (iso, iso[:19]):
        try:
            parsed = datetime.fromisoformat(candidate)
        except ValueError:
            continue
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        try:
            return _usable_epoch(parsed.timestamp())
        except (OSError, OverflowError, ValueError):
            return None
    return None


def epoch_to_iso(epoch):
    """Epoch → the same ISO shape now_iso() writes, so a merged timestamp is indistinguishable from a
    stored one to every existing formatter."""
    if not epoch:
        return None
    try:
        return datetime.fromtimestamp(float(epoch), timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    except (TypeError, ValueError, OSError, OverflowError):
        return None


def _in_clause(ids):
    """(placeholder-list, params) for an `IN [...]` lookup — the shape get_presence_many already uses."""
    holders = ", ".join(f":p{i}" for i in range(len(ids)))
    return holders, {f"p{i}": v for i, v in enumerate(ids)}


def _activity_rows(table, columns, wanted):
    """Rows of `table` for `wanted` user ids. Scoped `IN [...]` while the set is small (exact, index
    backed), one capped scan above that. Never raises.

    `table`/`columns` are module-internal literals from the two call sites below — never caller input —
    and the ids always travel as bound params, so nothing user-supplied is ever interpolated."""
    select = ", ".join(columns)
    try:
        if len(wanted) <= _ACTIVITY_SCOPED_MAX:
            ids = sorted(wanted)
            holders, params = _in_clause(ids)
            return db.aq(f"SELECT {select} FROM {table} WHERE user_id IN [{holders}]", params) or []
        rows = db.aq(f"SELECT {select} FROM {table} LIMIT :cap", {"cap": _ACTIVITY_SCAN_CAP}) or []
        if len(rows) >= _ACTIVITY_SCAN_CAP:
            # Say it rather than silently understating someone's last-active. A truncated read can only
            # ever make a person look LESS recently active, never more, but a quiet wrong answer here is
            # exactly the failure this whole change exists to remove.
            print(f"[auth.store] last_active: {table} read hit the {_ACTIVITY_SCAN_CAP}-row cap — "
                  f"some accounts may show an older activity time than the truth "
                  f"(raise AUTH_ACTIVITY_SCAN_CAP)")
        return rows
    except Exception as exc:
        # Degrading to the other signals is the right behaviour (a listing must not fail because one
        # read did), but degrading SILENTLY is the failure mode this whole change exists to remove —
        # it would look exactly like "that person has not been active". Say it once per table.
        if table not in _ACTIVITY_READ_WARNED:
            _ACTIVITY_READ_WARNED.add(table)
            print(f"[auth.store] last_active: {table} read failed ({type(exc).__name__}: {exc}) — "
                  f"that activity signal is being skipped, so a 'last active' value may be older "
                  f"than the truth")
        return []


def last_active_map(users=None, *, now=None, respect_invisible=False):
    """{user_id: {at, at_iso, source, online, seconds_ago}} — the LATEST activity per account.

    `users` accepts the user ROWS a caller already read (so nothing pays for a second users query), a
    list of ids, or None to resolve every account. `source` names which signal won, so a surface can
    tell an operator where a number came from instead of asking them to trust it.

    `respect_invisible` is for PEER surfaces (the workspace Team list). The product's own status
    picker promises 'Invisible — appear offline to everyone', and `_effective_presence` already
    delivers that for the status DOT. Showing the same person's heartbeat as "Online now" in the
    column beside that dot would both contradict it and break the promise, so on those surfaces the
    presence signal is dropped for anyone who chose invisible and their last-active falls back to the
    coarse signals. The BACK-OFFICE deliberately passes False: an operator looking at accounts they
    issued needs the fact, and a status choice inside the product is not a claim on the platform's own
    audit surface.
    """
    now = float(now if now is not None else _now())

    rows = []
    if users is None:
        rows = db.aq("SELECT id, last_login_at FROM users LIMIT :cap", {"cap": _ACTIVITY_SCAN_CAP}) or []
    else:
        for entry in users:
            if isinstance(entry, dict):
                rows.append(entry)
            elif entry:
                rows.append({"id": str(entry)})
    wanted = {r.get("id") for r in rows if r.get("id")}
    if not wanted:
        return {}

    best = {}

    def offer(uid, at, source):
        # `>=` so an exact tie resolves to the LAST signal offered. The offers below run
        # login -> request -> presence, i.e. coarsest first, so a tie lands on the most precise source.
        if not uid or at is None or uid not in wanted:
            return
        current = best.get(uid)
        if current is None or at >= current[0]:
            best[uid] = (at, source)

    for r in rows:
        offer(r.get("id"), to_epoch(r.get("last_login_at")), "login")

    for s in _activity_rows("sessions", ("user_id", "last_seen_at"), wanted):
        offer(s.get("user_id"), to_epoch(s.get("last_seen_at")), "request")

    beats = {}
    for p in _activity_rows("user_presence", ("user_id", "last_active", "status", "offline_at"), wanted):
        uid, at = p.get("user_id"), to_epoch(p.get("last_active"))
        if respect_invisible and (p.get("status") or "") == "invisible":
            continue
        # A heartbeat older than a recorded sign-out is history, not liveness (mark_signed_out). The
        # timestamp still counts below — they WERE active then — only the "online" claim is dropped.
        gone = to_epoch(p.get("offline_at"))
        if uid and at and not (gone and gone >= at):
            beats[uid] = at
        offer(uid, at, "presence")

    out = {}
    for uid in wanted:
        hit = best.get(uid)
        at = hit[0] if hit else None
        # ONLINE is a claim about right now, so only the heartbeat can establish it. The request stamp
        # is throttled to one write a minute — reading it as liveness would call a 59-second-old row
        # idle, and reading it as "online" would keep someone lit up long after they closed the tab.
        beat = beats.get(uid)
        out[uid] = {
            "at": at,
            "at_iso": epoch_to_iso(at),
            "source": hit[1] if hit else None,
            "online": bool(beat and (now - beat) <= ONLINE_WINDOW_SECONDS),
            "seconds_ago": (max(0.0, now - at) if at else None),
        }
    return out


def last_active_for(user_id, *, user_row=None):
    """One account's merged last-active. Same answer as last_active_map, for the single-user surfaces."""
    if not user_id:
        return {"at": None, "at_iso": None, "source": None, "online": False, "seconds_ago": None}
    row = dict(user_row) if isinstance(user_row, dict) else None
    if row is None:
        row = get_user_by_id(user_id) or {}
    row = {"id": user_id, "last_login_at": row.get("last_login_at")}
    return last_active_map([row]).get(
        user_id, {"at": None, "at_iso": None, "source": None, "online": False, "seconds_ago": None})


# ── sessions ─────────────────────────────────────────────────────────────────
def create_session(user_id, workspace_id=None, ip=None, ua=None, ttl_seconds=None):
    """Mint a session; return the RAW token (only its hash is stored).

    SEC-P4 (F088/F090): a session carries BOTH an absolute hard cap (`abs_expires_at`, immutable) and a
    SLIDING `expires_at` (idle window). The absolute cap is `now + SESSION_TTL_SECONDS` by default, or
    `now + ttl_seconds` when a caller wants a short-lived session minted in ONE atomic INSERT (e.g. an
    impersonation link — no follow-up tightening UPDATE needed; F043). `expires_at` starts at the idle
    window (never exceeding the absolute cap) and is refreshed on each authenticated use by
    `get_session_by_token()`, so an actively-used session survives while an idle/stolen cookie dies after
    the idle window and no session ever outlives the absolute cap."""
    token = sec.mint_token()
    now = _now()
    abs_exp = now + (int(ttl_seconds) if ttl_seconds else sec.SESSION_TTL_SECONDS)
    db.ac(
        "INSERT INTO sessions SET id=:id, user_id=:uid, workspace_id=:wid, created_at=:ts, "
        "abs_expires_at=:abs, expires_at=:exp, ip=:ip, ua=:ua",
        {"id": sec.sha256_hex(token), "uid": user_id, "wid": workspace_id, "ts": now_iso(),
         "abs": abs_exp, "exp": sec.sliding_session_expiry(abs_exp, now), "ip": ip, "ua": (ua or "")[:300]},
    )
    return token


def get_session_by_token(token):
    """Return the session row if the token is valid + unexpired, else None (and GC the row).

    SEC-P4 (F088/F090): enforces BOTH the sliding idle window AND the absolute hard cap. `expires_at` is
    the sole expiry gate — it is always ≤ `abs_expires_at`, so a passed `expires_at` means the idle
    window OR the absolute cap elapsed (whichever came first) → the row is dead and GC'd. On a valid read
    the idle window slides forward (capped by the immutable `abs_expires_at`) so an active session
    survives while an idle/stolen cookie dies after the idle window. The refresh is best-effort +
    throttled (≤1 write/min/session). Impersonation sessions (deliberately tightened to a short
    `expires_at`) are NOT slid — their expiry is authoritative and must never be extended.

    The same read also stamps `last_seen_at` (the account's real "last active"), in the SAME statement
    and on the same one-write-per-minute budget. See the comment at the write site."""
    if not token:
        return None
    sid = sec.sha256_hex(token)
    rows = db.aq("SELECT FROM sessions WHERE id = :id LIMIT 1", {"id": sid})
    if not rows:
        return None
    row = rows[0]
    if float(row.get("expires_at") or 0) < _now():
        db.ac("DELETE FROM sessions WHERE id = :id", {"id": sid})
        return None
    if not row.get("is_impersonation"):
        try:
            now = _now()
            sets, params = [], {"id": sid}
            abs_exp = row.get("abs_expires_at")
            if not abs_exp:
                # Legacy session minted before SEC-P4: no absolute cap recorded and its `expires_at` is
                # the OLD 30-day absolute value with NO idle window. Backfill the absolute cap from the
                # original lifetime and clamp `expires_at` DOWN to the idle window so the SEC-P4 idle
                # timeout applies retroactively (the throttled slide-forward below would never fire here
                # because the legacy expires_at is far in the future).
                abs_exp = _legacy_abs_cap(row)
                new_exp = sec.sliding_session_expiry(abs_exp, now)
                sets += ["abs_expires_at=:abs", "expires_at=:exp"]
                params.update({"abs": abs_exp, "exp": new_exp})
                row["abs_expires_at"] = abs_exp
                row["expires_at"] = new_exp
            else:
                new_exp = sec.sliding_session_expiry(abs_exp, now)
                if new_exp - float(row.get("expires_at") or 0) > _SLIDE_MIN_DELTA_SECONDS:
                    sets.append("expires_at=:exp")
                    params["exp"] = new_exp
                    row["expires_at"] = new_exp
            # ACTIVITY STAMP — the only server-side record that this account did something, and what
            # "Last active" reads (see last_active_map). It rides the slide's write budget (still one
            # UPDATE at most, one per minute) but keeps its OWN throttle instead of living inside the
            # expiry branch above: near the absolute cap `new_exp` clamps to `abs_expires_at` and stops
            # advancing, so that condition goes permanently false and a stamp nested inside it would
            # freeze for the session's final week. Impersonation sessions are excluded along with the
            # slide, which is exactly right — an admin acting AS a user must not fake their activity.
            try:
                seen_prev = float(row.get("last_seen_at") or 0)
            except (TypeError, ValueError):
                seen_prev = 0.0
            if now - seen_prev > _SEEN_MIN_DELTA_SECONDS:
                sets.append("last_seen_at=:lastseen")   # neutral param name (no reserved-word collision)
                params["lastseen"] = now
                row["last_seen_at"] = now
            if sets:
                db.ac(f"UPDATE sessions SET {', '.join(sets)} WHERE id=:id", params)
        except Exception:
            pass
    return row


def set_session_workspace(token, workspace_id):
    db.ac("UPDATE sessions SET workspace_id=:wid WHERE id=:id",
          {"wid": workspace_id, "id": sec.sha256_hex(token)})


def delete_session(token):
    if token:
        db.ac("DELETE FROM sessions WHERE id = :id", {"id": sec.sha256_hex(token)})


def delete_user_sessions(user_id):
    """Revoke ALL of a user's sessions (used after a password reset / change, an admin revoke, a ban)."""
    db.ac("DELETE FROM sessions WHERE user_id = :uid", {"uid": user_id})
    # Every way in is now gone, so they cannot be online — say so immediately rather than waiting for
    # a heartbeat to stop arriving.
    mark_signed_out(user_id)


def list_user_sessions(user_id):
    """All live (unexpired) sessions for a user — for the 'active sessions' settings panel."""
    rows = db.aq("SELECT FROM sessions WHERE user_id = :uid", {"uid": user_id}) or []
    cutoff = _now()
    return [r for r in rows if float(r.get("expires_at") or 0) >= cutoff]


def delete_session_by_id(session_id, user_id):
    """Revoke one specific session (scoped to the owner so a user can't revoke someone else's)."""
    res = db.ac("DELETE FROM sessions WHERE id = :id AND user_id = :uid",
                {"id": session_id, "uid": user_id})
    return _affected(res)


def delete_other_sessions(user_id, keep_session_id):
    """Sign out everywhere else — revoke all of the user's sessions except the current one."""
    db.ac("DELETE FROM sessions WHERE user_id = :uid AND id <> :keep",
          {"uid": user_id, "keep": keep_session_id})


def clear_workspace_from_sessions(workspace_id):
    """When a workspace is deleted, null it out of any session that had it active."""
    db.ac("UPDATE sessions SET workspace_id=null WHERE workspace_id = :wid", {"wid": workspace_id})


# ── password-reset tokens ────────────────────────────────────────────────────
def create_reset_token(user_id):
    # Keep exactly one outstanding recovery credential for an account.  This makes a later request
    # intentionally supersede an earlier email/tab and shrinks the usable-token window.
    db.ac("DELETE FROM password_reset_tokens WHERE user_id=:uid", {"uid": user_id})
    token = sec.mint_token()
    db.ac(
        "INSERT INTO password_reset_tokens SET token_hash=:th, user_id=:uid, created_at=:ts, "
        "expires_at=:exp, used=false",
        {"th": sec.sha256_hex(token), "uid": user_id, "ts": now_iso(),
         "exp": _now() + sec.RESET_TTL_SECONDS},
    )
    return token


def _affected(res):
    """# of rows an ArcadeDB UPDATE touched (the conditional-update single-use gate)."""
    try:
        if res and isinstance(res[0], dict):
            for k in ("count", "total", "records"):
                if k in res[0]:
                    return int(res[0][k] or 0)
        return len(res or [])
    except Exception:
        return 0


def consume_reset_token(token):
    """Validate + single-use-consume. Returns user_id or None."""
    if not token:
        return None
    th = sec.sha256_hex(token)
    rows = db.aq("SELECT FROM password_reset_tokens WHERE token_hash=:th LIMIT 1", {"th": th})
    if not rows:
        return None
    row = rows[0]
    if row.get("used") or float(row.get("expires_at") or 0) < _now():
        return None
    # ATOMIC single-use: only the request whose UPDATE flips used false->true wins the race.
    res = db.ac("UPDATE password_reset_tokens SET used=true WHERE token_hash=:th AND used=false", {"th": th})
    if _affected(res) < 1:
        return None
    return row.get("user_id")


# ── email-change tokens ──────────────────────────────────────────────────────
def create_email_change_token(user_id, new_email):
    token = sec.mint_token()
    db.ac(
        "INSERT INTO email_change_tokens SET token_hash=:th, user_id=:uid, new_email=:ne, "
        "created_at=:ts, expires_at=:exp, used=false",
        {"th": sec.sha256_hex(token), "uid": user_id, "ne": new_email, "ts": now_iso(),
         "exp": _now() + sec.EMAIL_CHANGE_TTL_SECONDS},
    )
    return token


def consume_email_change_token(token):
    """Returns (user_id, new_email) or (None, None)."""
    if not token:
        return None, None
    th = sec.sha256_hex(token)
    rows = db.aq("SELECT FROM email_change_tokens WHERE token_hash=:th LIMIT 1", {"th": th})
    if not rows:
        return None, None
    row = rows[0]
    if row.get("used") or float(row.get("expires_at") or 0) < _now():
        return None, None
    res = db.ac("UPDATE email_change_tokens SET used=true WHERE token_hash=:th AND used=false", {"th": th})
    if _affected(res) < 1:
        return None, None
    return row.get("user_id"), row.get("new_email")


# ── OAuth (Google) flow state ────────────────────────────────────────────────
def create_oauth_state(state, code_verifier, nonce):
    """Persist one Google-flow's transient secrets, keyed by sha256(state) (single-use, time-boxed).
    The `code_verifier`/`nonce` are short-lived (≤10 min) and consumed exactly once on callback. SEC:
    the state is a HASH lookup key, but PKCE needs the RAW verifier for the token exchange, so it (and
    the nonce) can't be hashed — they are ENCRYPTED at rest instead so a DB read alone can't harvest them."""
    db.ac(
        "INSERT INTO oauth_states SET state_hash=:sh, code_verifier=:cv, nonce=:n, "
        "created_at=:ts, expires_at=:exp, used=false",
        {"sh": sec.sha256_hex(state), "cv": _sb.encrypt(code_verifier), "n": _sb.encrypt(nonce),
         "ts": now_iso(), "exp": _now() + sec.OAUTH_STATE_TTL_SECONDS},
    )


def consume_oauth_state(state):
    """Validate + ATOMICALLY single-use-consume a state. Returns (code_verifier, nonce) or (None, None)."""
    if not state:
        return None, None
    sh = sec.sha256_hex(state)
    rows = db.aq("SELECT FROM oauth_states WHERE state_hash=:sh LIMIT 1", {"sh": sh})
    if not rows:
        return None, None
    row = rows[0]
    if row.get("used") or float(row.get("expires_at") or 0) < _now():
        return None, None
    # ATOMIC single-use: only the request whose UPDATE flips used false->true wins (replay-safe).
    res = db.ac("UPDATE oauth_states SET used=true WHERE state_hash=:sh AND used=false", {"sh": sh})
    if _affected(res) < 1:
        return None, None
    # decrypt() passes legacy plaintext rows through unchanged → backward-compatible with pre-encryption rows.
    return _sb.decrypt(row.get("code_verifier")), _sb.decrypt(row.get("nonce"))


# ── team invitations (email) ─────────────────────────────────────────────────
def create_invitation(workspace_id, email, role, seat_type, invited_by):
    """Create a pending email invitation. Returns (raw_token, invitation_id); only the hash is stored."""
    token = sec.mint_token()
    iid = _uuid()
    # NB: neutral param names — ArcadeDB's parser misreads a placeholder named after a SQL keyword
    # (`:by` = BY, like the `:name`/`:desc` gotchas), throwing "mismatched input ','".
    db.ac(
        "INSERT INTO invitations SET id=:id, workspace_id=:wid, email=:email, role=:role, "
        "seat_type=:seat, token_hash=:th, invited_by=:inviter, status='pending', "
        "created_at=:ts, expires_at=:exp",
        {"id": iid, "wid": workspace_id, "email": email, "role": role, "seat": seat_type,
         "th": sec.sha256_hex(token), "inviter": invited_by, "ts": now_iso(),
         "exp": _now() + sec.INVITE_TTL_SECONDS},
    )
    return token, iid


def list_invitations(workspace_id, status="pending"):
    """Live (unexpired) invitations of a status for a workspace."""
    rows = db.aq("SELECT FROM invitations WHERE workspace_id = :wid AND status = :status",
                 {"wid": workspace_id, "status": status}) or []
    cutoff = _now()
    return [r for r in rows if float(r.get("expires_at") or 0) >= cutoff]


def get_invitation_by_token(token):
    if not token:
        return None
    rows = db.aq("SELECT FROM invitations WHERE token_hash = :th LIMIT 1",
                 {"th": sec.sha256_hex(token)})
    return rows[0] if rows else None


def accept_invitation(token):
    """ATOMIC single-use accept. Returns the invitation row (incl. workspace_id/role/seat_type) or None."""
    if not token:
        return None
    th = sec.sha256_hex(token)
    rows = db.aq("SELECT FROM invitations WHERE token_hash = :th LIMIT 1", {"th": th})
    row = rows[0] if rows else None
    if not row or row.get("status") != "pending" or float(row.get("expires_at") or 0) < _now():
        return None
    res = db.ac("UPDATE invitations SET status='accepted' WHERE token_hash=:th AND status='pending'", {"th": th})
    if _affected(res) < 1:
        return None
    return row


def revoke_invitation(invitation_id, workspace_id):
    db.ac("UPDATE invitations SET status='revoked' WHERE id=:id AND workspace_id=:wid",
          {"id": invitation_id, "wid": workspace_id})


# ── workspaces ───────────────────────────────────────────────────────────────
def create_workspace_row(name, slug, owner_id, db_name, kg_db_name, logo=None, company_id=None):
    wid = _uuid()
    code = sec.invite_code()
    db.ac(
        "INSERT INTO workspaces SET id=:id, name=:name, slug=:slug, owner_id=:owner, "
        "company_id=:company, db_name=:db, kg_db_name=:kg, invite_code=:code, logo=:logo, created_at=:ts",
        {"id": wid, "name": name, "slug": slug, "owner": owner_id, "db": db_name,
         "company": company_id, "kg": kg_db_name, "code": code, "logo": logo, "ts": now_iso()},
    )
    return get_workspace_by_id(wid)


def get_workspace_by_id(wid):
    rows = db.aq("SELECT FROM workspaces WHERE id = :id LIMIT 1", {"id": wid})
    return rows[0] if rows else None


def get_workspace_by_slug(slug):
    rows = db.aq("SELECT FROM workspaces WHERE slug = :slug LIMIT 1", {"slug": slug})
    return rows[0] if rows else None


def get_workspace_by_invite(code):
    rows = db.aq("SELECT FROM workspaces WHERE invite_code = :code LIMIT 1", {"code": code})
    return rows[0] if rows else None


def delete_workspace_row(wid):
    db.ac("DELETE FROM workspaces WHERE id = :id", {"id": wid})
    db.ac("DELETE FROM workspace_members WHERE workspace_id = :id", {"id": wid})
    # Email invitations to this workspace die with it — otherwise a dangling invite token points at
    # a freed slug that a later, unrelated tenant could rebind.
    try:
        db.ac("DELETE FROM invitations WHERE workspace_id = :id", {"id": wid})
    except Exception:
        pass


def update_workspace_meta(workspace_id, name=None, description=None, logo=None):
    """Update a workspace's editable metadata. The slug / db_name are IMMUTABLE (the data routes
    bind to them at creation), so only the display name + description + logo can change."""
    # NB: the placeholder names matter. ArcadeDB's SQL parser misreads a param literally named
    # `:name` when it's immediately followed by a comma in a multi-column SET (`SET name=:name, …`
    # → "mismatched input ','"), and `:desc` collides with the DESC keyword. Use neutral names.
    sets, params = [], {"wid": workspace_id}
    if name is not None:
        sets.append("name = :wsname"); params["wsname"] = name
    if description is not None:
        sets.append("description = :wsdesc"); params["wsdesc"] = description
    if logo is not None:
        sets.append("logo = :wslogo"); params["wslogo"] = logo
    if not sets:
        return
    db.ac(f"UPDATE workspaces SET {', '.join(sets)} WHERE id = :wid", params)


# ── Workspace privacy switches ────────────────────────────────────────────────
# Stored as schemaless properties on the workspace row, exactly like `description` / `role_permissions`
# / `codebase_repo`. They are tenant-owned configuration, so they must live on the tenant's row and
# never in a process-global env var.

def get_calendar_admin_view_all(workspace_id):
    """May a workspace ADMIN read other people's calendar event details, or only their busy blocks?

    Default OFF, and that default is the point. `calevents.store._visible_to` shows full detail only to
    people who are ON an event; everyone else sees "Busy". Administering a workspace is not the same as
    being invited to someone's therapy appointment — so the extra reach is a switch an admin turns on
    deliberately, not something they inherit by being an admin. Stored per workspace; a missing/legacy
    value reads as False (fail closed toward privacy)."""
    ws = get_workspace_by_id(workspace_id) or {}
    return _truthy(ws.get("calendar_admin_view_all"))


def set_calendar_admin_view_all(workspace_id, on):
    """Persist the switch above. Stored as "1"/"" rather than a JSON boolean so a legacy row, a missing
    column and an explicit OFF all read the same way through `_truthy`."""
    db.ac("UPDATE workspaces SET calendar_admin_view_all = :calviewall WHERE id = :wid",
          {"calviewall": "1" if on else "", "wid": workspace_id})
    return bool(on)


def _truthy(v):
    """Read a stored switch. Accepts the real boolean ArcadeDB may hand back as well as the "1"/"" form
    we write, so the value round-trips whichever way it got into the row."""
    if isinstance(v, bool):
        return v
    return str(v or "").strip().lower() in ("1", "true", "yes", "on")


def get_workspace_codebase(workspace_id):
    """Return the workspace's approved Act codebase configuration, or ``None``.

    This intentionally lives on the workspace row rather than in a process/global environment variable:
    repository choice is tenant-owned configuration and must never bleed between workspaces.  The value
    is a small JSON object, currently ``{full_name, default_branch, private}``; invalid/legacy data is
    treated as absent (fail closed).
    """
    import json
    ws = get_workspace_by_id(workspace_id) or {}
    raw = ws.get("codebase_repo")
    if not raw:
        return None
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except Exception:
        return None
    if not isinstance(value, dict):
        return None
    full_name = str(value.get("full_name") or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", full_name):
        return None
    return {
        "full_name": full_name,
        "default_branch": str(value.get("default_branch") or "main").strip()[:200] or "main",
        "private": bool(value.get("private")),
        "updated_at": str(value.get("updated_at") or ""),
    }


def set_workspace_codebase(workspace_id, config):
    """Persist (or clear) the one GitHub repository Act is allowed to analyze for this workspace.

    Callers validate both authorization and that the repository came from the active workspace's GitHub
    connection before reaching this function.  Keeping the narrow validation here protects direct/internal
    callers too and prevents arbitrary URLs or local paths entering the trusted configuration.
    """
    import json
    if not config:
        db.ac("UPDATE workspaces SET codebase_repo = null WHERE id = :wid", {"wid": workspace_id})
        return None
    full_name = str(config.get("full_name") or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", full_name):
        raise ValueError("invalid GitHub repository")
    value = {
        "full_name": full_name,
        "default_branch": str(config.get("default_branch") or "main").strip()[:200] or "main",
        "private": bool(config.get("private")),
        "updated_at": now_iso(),
    }
    db.ac("UPDATE workspaces SET codebase_repo = :repo WHERE id = :wid",
          {"repo": json.dumps(value, separators=(",", ":")), "wid": workspace_id})
    return value



def set_join_defaults(workspace_id, role, seat_type):
    """Set BOTH the default role + seat that new members get when they join via the invite CODE."""
    db.ac("UPDATE workspaces SET default_role = :role, default_seat = :seat WHERE id = :id",
          {"role": role, "seat": seat_type, "id": workspace_id})


def set_open_invite(workspace_id, on):
    """SUPER INVITE: when ON, anyone with ANY email can join via the code (bypasses the org-domain lock).
    Schemaless boolean column (like role_permissions/description)."""
    db.ac("UPDATE workspaces SET open_invite = :v WHERE id = :id",
          {"v": bool(on), "id": workspace_id})


def regenerate_invite(workspace_id):
    """Rotate the workspace invite code (old links stop working). Returns the new code."""
    code = sec.invite_code()
    db.ac("UPDATE workspaces SET invite_code = :code WHERE id = :id",
          {"code": code, "id": workspace_id})
    return code


# ── memberships ──────────────────────────────────────────────────────────────
def add_member(user_id, workspace_id, role, tag, permissions=None):
    """Create a membership with an explicit, least-privilege permission snapshot.

    A missing ``permissions`` value used to mean "calculate the current default on read".  That
    was correct for server authorization, but it left a newly joined seat without a durable policy
    at the exact point a session was created.  Persisting the default at membership creation makes
    the join transaction deterministic, auditable, and independent of later catalog changes.  The
    workspace creator remains permission-complete through the owner rule and needs no member copy.
    """
    import json

    if permissions is None and tag != "created":
        # Local import avoids an import cycle at module load; failure must abort the join rather than
        # create a member with an ambiguous/fail-open policy.
        from iam import authz
        permissions = sorted(authz.sanitize(authz.DEFAULT_MEMBER_PERMS))
    encoded = (json.dumps({"perms": sorted(set(permissions or []))})
               if permissions is not None else None)
    mid = _uuid()
    db.ac(
        "INSERT INTO workspace_members SET member_id=:mid, user_id=:uid, workspace_id=:wid, "
        "role=:role, tag=:tag, permissions=:perms, joined_at=:ts",
        {"mid": mid, "uid": user_id, "wid": workspace_id, "role": role, "tag": tag,
         "perms": encoded, "ts": now_iso()},
    )


def get_membership(user_id, workspace_id):
    rows = db.aq(
        "SELECT FROM workspace_members WHERE user_id = :uid AND workspace_id = :wid LIMIT 1",
        {"uid": user_id, "wid": workspace_id})
    return rows[0] if rows else None


def remove_member(user_id, workspace_id):
    db.ac("DELETE FROM workspace_members WHERE user_id=:uid AND workspace_id=:wid",
          {"uid": user_id, "wid": workspace_id})


def set_member_role(user_id, workspace_id, role):
    db.ac("UPDATE workspace_members SET role=:r WHERE user_id=:u AND workspace_id=:w",
          {"r": role, "u": user_id, "w": workspace_id})


def get_member_permissions(user_id, workspace_id):
    """The member's stored permission record: {perms:[...]} — the EXPLICIT permission set the workspace
    owner assigned this person (no roles). {} is reserved for legacy memberships created before the
    join-time default snapshot (→ `iam.authz` applies the compatible default). Schemaless column."""
    import json
    m = get_membership(user_id, workspace_id) or {}
    raw = m.get("permissions")
    if not raw:
        return {}
    try:
        v = json.loads(raw) if isinstance(raw, str) else raw
        return v if isinstance(v, dict) else {}
    except Exception:
        return {}


def set_member_permissions(user_id, workspace_id, perms):
    """Store the member's FULL explicit permission set (the owner-assigned toggles)."""
    import json
    db.ac("UPDATE workspace_members SET permissions=:p WHERE user_id=:u AND workspace_id=:w",
          {"p": json.dumps({"perms": sorted(set(perms or []))}),
           "u": user_id, "w": workspace_id})


def list_members_with_users(workspace_id):
    """All members of a workspace joined with their user info. Owner first, then by join time."""
    members = db.aq("SELECT FROM workspace_members WHERE workspace_id = :w", {"w": workspace_id})
    out = []
    for m in members:
        u = get_user_by_id(m.get("user_id"))
        if u:
            out.append({"member": m, "user": u})
    out.sort(key=lambda mu: (mu["member"].get("role") != "owner", mu["member"].get("joined_at") or ""))
    return out


def get_role_permissions(workspace_id):
    """The workspace's custom role→permissions override (a dict), or None when using defaults."""
    import json
    ws = get_workspace_by_id(workspace_id)
    raw = (ws or {}).get("role_permissions")
    if not raw:
        return None
    try:
        return json.loads(raw) if isinstance(raw, str) else raw
    except Exception:
        return None


def set_role_permissions(workspace_id, matrix):
    import json
    db.ac("UPDATE workspaces SET role_permissions = :rp WHERE id = :id",
          {"rp": json.dumps(matrix), "id": workspace_id})


def get_custom_roles(workspace_id):
    """Metadata for the workspace's CUSTOM named roles: a list of {key,label,color}. The role→perms
    mapping lives in role_permissions; this is just display metadata + which keys are custom. Schemaless
    column (like role_permissions)."""
    import json
    ws = get_workspace_by_id(workspace_id)
    raw = (ws or {}).get("custom_roles")
    if not raw:
        return []
    try:
        v = json.loads(raw) if isinstance(raw, str) else raw
        return v if isinstance(v, list) else []
    except Exception:
        return []


def set_custom_roles(workspace_id, roles):
    import json
    db.ac("UPDATE workspaces SET custom_roles = :cr WHERE id = :id",
          {"cr": json.dumps(roles), "id": workspace_id})


def list_memberships(user_id):
    """All (membership, workspace) the user belongs to, newest first."""
    members = db.aq("SELECT FROM workspace_members WHERE user_id = :uid", {"uid": user_id})
    out = []
    for m in members:
        ws = get_workspace_by_id(m.get("workspace_id"))
        if ws:
            out.append((m, ws))
    out.sort(key=lambda mw: mw[1].get("created_at") or "", reverse=True)
    return out
