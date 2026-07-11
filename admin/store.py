"""The back-office data layer — everything the admin panel reads/writes, over the GLOBAL atmos_auth.

User tables in a single-company SaaS are small, so listing fetches a capped set and filters/sorts/
paginates in Python (simple + correct; no fragile multi-table SQL). All mutations are parameterized.
Per-account economics (discount / credits / limit & feature overrides) live in `subscriptions.overrides`
(a JSON column already plumbed through billing.store.set_plan). Global plan-catalog edits live in the
`plan_overrides` type and merge over the code catalog at runtime.
"""
import json
import os
import time
import uuid
from datetime import datetime, timezone

from auth import db, store as auth_store, security as sec
from billing import plans as plans_mod, store as bstore

LIST_CAP = int(os.environ.get("ADMIN_USER_LIST_CAP", "5000"))


def _now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _uuid():
    return uuid.uuid4().hex


# ── plan catalog (code + global DB overrides) ────────────────────────────────
_catalog_cache = {"at": 0, "data": None}
_CATALOG_TTL = 5


def _plan_overrides():
    rows = db.aq("SELECT FROM plan_overrides") or []
    out = {}
    for r in rows:
        key = r.get("plan_key")
        if not key:
            continue
        try:
            patch = json.loads(r.get("patch")) if isinstance(r.get("patch"), str) else (r.get("patch") or {})
        except Exception:
            patch = {}
        out[key] = patch
    return out


# Numeric/economic fields an admin may edit on the catalog. None = unlimited.
EDITABLE_PLAN_FIELDS = [
    "name", "blurb", "max_workspaces", "max_seats", "signals_per_day", "platform_fee",
    "signal_overage_per_m", "chat_seat_mo", "power_seat_mo", "scraping", "custom_integrations",
    "sso", "sla", "support", "csm", "highlight",
]


def effective_catalog(force=False):
    """The plan catalog as code, with any global plan_overrides merged in. Cached briefly."""
    now = time.time()
    if not force and _catalog_cache["data"] and now - _catalog_cache["at"] < _CATALOG_TTL:
        return _catalog_cache["data"]
    overrides = _plan_overrides()
    out = []
    for key in list(plans_mod.PLANS.keys()):
        base = plans_mod.PLANS[key].to_public()
        patch = overrides.get(key) or {}
        merged = dict(base)
        for f in EDITABLE_PLAN_FIELDS:
            if f in patch:
                merged[f] = patch[f]
        merged["_overridden"] = sorted([f for f in EDITABLE_PLAN_FIELDS if f in patch])
        out.append(merged)
    _catalog_cache.update(at=now, data=out)
    return out


def effective_plan(key):
    for p in effective_catalog():
        if p["key"] == key:
            return p
    return None


_PLAN_INT_FIELDS = {"max_workspaces", "max_seats", "signals_per_day"}
_PLAN_NUM_FIELDS = {"platform_fee", "signal_overage_per_m", "chat_seat_mo", "power_seat_mo"}
_PLAN_BOOL_FIELDS = {"custom_integrations", "sso", "highlight"}


def set_plan_override(plan_key, patch):
    """Upsert a global override for one plan. patch = {field: value} over EDITABLE_PLAN_FIELDS.

    Numeric fields are COERCED (int/float) and bad values rejected — a string here would otherwise
    poison every downstream hard-limit comparison (`used >= plan.max_seats` → TypeError → 500)."""
    clean = {}
    for k, v in (patch or {}).items():
        if k not in EDITABLE_PLAN_FIELDS:
            continue
        if v is None:
            clean[k] = None            # None = unlimited (only meaningful for limit fields)
        elif k in _PLAN_INT_FIELDS:
            clean[k] = int(v)          # raises ValueError on a non-numeric string → 400 at the route
        elif k in _PLAN_NUM_FIELDS:
            clean[k] = float(v)
        elif k in _PLAN_BOOL_FIELDS:
            clean[k] = bool(v)
        else:
            clean[k] = str(v)          # name/blurb/scraping/sla/support/csm
    db.ac("DELETE FROM plan_overrides WHERE plan_key = :k", {"k": plan_key})
    if clean:
        db.ac("INSERT INTO plan_overrides SET plan_key=:k, patch=:p, updated_at=:ts",
              {"k": plan_key, "p": json.dumps(clean), "ts": _now_iso()})
    _catalog_cache["data"] = None
    return effective_plan(plan_key)


def reset_plan_override(plan_key):
    db.ac("DELETE FROM plan_overrides WHERE plan_key = :k", {"k": plan_key})
    _catalog_cache["data"] = None
    return effective_plan(plan_key)


# ── overrides on a single account (subscriptions.overrides JSON) ──────────────
def _parse_overrides(sub):
    raw = (sub or {}).get("overrides")
    if not raw:
        return {}
    try:
        return json.loads(raw) if isinstance(raw, str) else (raw or {})
    except Exception:
        return {}


def get_overrides(user_id):
    return _parse_overrides(bstore.get_subscription(user_id))


def _write_overrides(user_id, overrides):
    """Persist the merged overrides onto the account's subscription (creating one on the current/free
    plan if none exists, so an override can be granted before a plan is chosen)."""
    sub = bstore.get_subscription(user_id)
    plan = (sub or {}).get("plan")
    status = (sub or {}).get("status") or "active"
    bstore.set_plan(user_id, plan, status=status,
                    overrides=(json.dumps(overrides) if overrides else None))
    return get_overrides(user_id)


def set_discount(user_id, *, type="percent", value=0, duration="forever", months=None,
                 label=None, reason=None):
    ov = get_overrides(user_id)
    if not value:
        ov.pop("discount", None)
    else:
        ov["discount"] = {
            "type": type, "value": float(value), "duration": duration,
            "months": int(months) if months else None,
            "label": label or (f"{value}% off" if type == "percent" else f"${value} off"),
            "reason": reason or "", "granted_at": _now_iso(),
        }
    return _write_overrides(user_id, ov)


def clear_discount(user_id):
    ov = get_overrides(user_id)
    ov.pop("discount", None)
    return _write_overrides(user_id, ov)


def set_limit_overrides(user_id, limits):
    """limits = {max_workspaces|max_seats|signals_per_day: number|null}. null = unlimited; missing = drop."""
    ov = get_overrides(user_id)
    clean = {}
    for k in ("max_workspaces", "max_seats", "signals_per_day"):
        if k in (limits or {}):
            v = limits[k]
            clean[k] = (None if v in (None, "", "unlimited") else int(v))
    if clean:
        ov["limits"] = clean
    else:
        ov.pop("limits", None)
    return _write_overrides(user_id, ov)


def set_feature_overrides(user_id, features):
    """features = {scraping: 'payg'|'unlimited', custom_integrations: bool, sso: bool}."""
    ov = get_overrides(user_id)
    clean = {}
    if "scraping" in (features or {}) and features["scraping"] in ("payg", "unlimited"):
        clean["scraping"] = features["scraping"]
    for k in ("custom_integrations", "sso"):
        if k in (features or {}):
            clean[k] = bool(features[k])
    if clean:
        ov["features"] = clean
    else:
        ov.pop("features", None)
    return _write_overrides(user_id, ov)


# ── credits ledger ───────────────────────────────────────────────────────────
def grant_credit(account_id, amount_cents, *, reason=None, actor=None):
    db.ac("INSERT INTO credit_ledger SET id=:id, account_id=:a, amount_cents=:amt, reason=:r, "
          "actor_id=:act, ts=:ts",
          {"id": _uuid(), "a": account_id, "amt": int(amount_cents), "r": reason or "",
           "act": (actor or {}).get("id") or "", "ts": _now_iso()})
    return credit_balance(account_id)


def credit_balance(account_id):
    rows = db.aq("SELECT sum(amount_cents) as s FROM credit_ledger WHERE account_id = :a", {"a": account_id})
    return int((rows[0] or {}).get("s") or 0) if rows else 0


def credit_history(account_id, limit=50):
    rows = db.aq("SELECT FROM credit_ledger WHERE account_id = :a ORDER BY ts DESC LIMIT :l",
                 {"a": account_id, "l": int(limit)}) or []
    return [{"id": r.get("id"), "amount_cents": int(r.get("amount_cents") or 0),
             "reason": r.get("reason") or "", "ts": r.get("ts")} for r in rows]


# ── account plan management ──────────────────────────────────────────────────
def set_account_plan(user_id, plan_key, *, status="active", trial_ends_at=None, cancel_at_period_end=None):
    """Assign/change the account's plan from the admin side (preserving overrides)."""
    ov = get_overrides(user_id)
    fields = {"overrides": json.dumps(ov) if ov else None}
    if trial_ends_at is not None:
        fields["trial_ends_at"] = trial_ends_at
    if cancel_at_period_end is not None:
        fields["cancel_at_period_end"] = bool(cancel_at_period_end)
    bstore.set_plan(user_id, plan_key, status=status, **fields)
    return bstore.get_subscription(user_id)



# ── account status (ban / suspend / activate) ────────────────────────────────
VALID_STATUSES = ("active", "suspended", "banned")


def set_user_status(user_id, status, *, reason=None, until=None, actor=None):
    if status not in VALID_STATUSES:
        raise ValueError("invalid status")
    # Reactivating fully clears the prior suspension/ban metadata (reason + until) so a stale window
    # can never keep the account locked.
    if status == "active":
        reason, until = "", None
    db.ac("UPDATE users SET status=:st, status_reason=:rs, suspended_until=:until, "
          "status_changed_at=:ts, status_changed_by=:by_id WHERE id=:id",
          {"st": status, "rs": reason or "", "until": until,
           "ts": _now_iso(), "by_id": (actor or {}).get("id") or "", "id": user_id})
    # A ban/suspension kills every live session immediately.
    if status in ("banned", "suspended"):
        auth_store.delete_user_sessions(user_id)
    return auth_store.get_user_by_id(user_id)


def effective_status(user):
    """Resolve a possibly-expired suspension to a live status string."""
    st = (user or {}).get("status") or "active"
    if st == "suspended":
        until = (user or {}).get("suspended_until")
        try:
            if until and float(until) < time.time():
                return "active"
        except Exception:
            pass
    return st


# ── profile + auth maintenance ───────────────────────────────────────────────
class ProfileForbidden(Exception):
    """Raised when a profile change is refused on privilege grounds (SEC-015 self-escalation block)."""


def _bootstrap_emails():
    raw = os.environ.get("ADMIN_BOOTSTRAP_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def update_profile(user_id, *, name=None, email=None, email_verified=None, actor=None):
    """Edit a user's profile.

    SEC-015 self-escalation firewall: ADMIN_BOOTSTRAP_EMAILS auto-grant super_admin at login
    (`resolve_admin`). So a non-super admin who could set any account's email to a bootstrap value, or
    silently flip email_verified, could mint themselves (or a confederate) a super_admin. We therefore
    require the actor to be a super_admin to (a) set an email INTO the bootstrap set, or (b) change
    email_verified. `actor` is the admin context dict (None = trusted/CLI path → unrestricted, e.g.
    grant_admin.py)."""
    is_super = (actor is None) or ((actor or {}).get("admin_role") == "super_admin")
    if email is not None:
        e = sec.normalize_email(email)
        if not sec.valid_email(e):
            raise ValueError("invalid email")
        if (not is_super) and e in _bootstrap_emails():
            raise ProfileForbidden("Only a Super Admin can set an account's email to a bootstrap address.")
        if auth_store.get_user_by_email(e) and auth_store.get_user_by_email(e).get("id") != user_id:
            raise ValueError("email already in use")
    if email_verified is not None and not is_super:
        raise ProfileForbidden("Only a Super Admin can change an account's email-verified flag.")
    # All checks passed — now mutate (kept after the guards so a refusal makes no partial change).
    if name is not None:
        auth_store.set_name(user_id, name)
    if email is not None:
        # set_email also flips email_verified=true; honor an explicit unverify after.
        auth_store.set_email(user_id, sec.normalize_email(email))
    if email_verified is not None:
        db.ac("UPDATE users SET email_verified=:v, updated_at=:ts WHERE id=:id",
              {"v": bool(email_verified), "ts": _now_iso(), "id": user_id})
    return auth_store.get_user_by_id(user_id)


def stamp_impersonation_session(session_token, *, admin_id, ttl_seconds):
    """SEC-016: mark a minted session as an impersonation session — attributable to the issuing admin
    and time-boxed to a SHORT TTL (not the normal 30-day session). Additive columns on the schemaless
    `sessions` row; the normal session resolver is unaffected (it reads expires_at, which we tighten).

    FAIL CLOSED (F043): create_session() mints with the 30-day default TTL, so if this tightening UPDATE
    does not actually land, the caller must NOT hand out a link to a long-lived impersonation session. On
    any failure (exception OR 0 rows tightened) we delete the just-minted session and raise, so
    impersonate() aborts issuance instead of returning a begin_url for a 30-day session."""
    sid = sec.sha256_hex(session_token)
    exp = time.time() + int(ttl_seconds)
    try:
        res = db.ac("UPDATE sessions SET impersonated_by=:by, is_impersonation=true, expires_at=:exp WHERE id=:id",
                    {"by": admin_id or "", "exp": exp, "id": sid})
        tightened = auth_store._affected(res) >= 1
    except Exception as e:
        # log the exception TYPE only (never the body — it can echo the failing SQL + params) (F099).
        print("[admin.store] stamp_impersonation_session error:", type(e).__name__)
        auth_store.delete_session(session_token)
        raise
    if not tightened:
        auth_store.delete_session(session_token)
        raise RuntimeError("impersonation session tightening affected 0 rows")
    return True


def revoke_sessions(user_id):
    auth_store.delete_user_sessions(user_id)
    return True


def issue_reset_link(user_id):
    """Mint a single-use reset token and return the app reset link (dev-delivered).

    The token is delivered in the URL FRAGMENT (#reset_token=...), never the query string
    (F097/F142/F144): a fragment is stripped by the browser before the request is sent, so the
    single-use reset token can never land in server/proxy access logs or a cross-origin Referer
    header. (This helper is currently unused; hardened so a future re-wire inherits the safe form.)"""
    token = auth_store.create_reset_token(user_id)
    base = os.environ.get("AUTH_APP_URL", "http://localhost:3000").rstrip("/")
    return f"{base}/#reset_token={token}"


def set_admin(user_id, *, is_admin, admin_role=None):
    role = admin_role or "support"
    from . import roles as admin_roles
    role = admin_roles.normalize_role(role)
    db.ac("UPDATE users SET is_admin=:ia, admin_role=:role, updated_at=:ts WHERE id=:id",
          {"ia": bool(is_admin), "role": (role if is_admin else None), "ts": _now_iso(), "id": user_id})
    return auth_store.get_user_by_id(user_id)


# ── account notes + tags ─────────────────────────────────────────────────────
def add_note(user_id, body, *, actor=None):
    db.ac("INSERT INTO admin_notes SET id=:id, user_id=:u, kind='note', body=:b, actor_id=:act, "
          "actor_name=:actn, ts=:ts",
          {"id": _uuid(), "u": user_id, "b": (body or "")[:2000], "act": (actor or {}).get("id") or "",
           "actn": (actor or {}).get("name") or "admin", "ts": _now_iso()})
    return list_notes(user_id)


def list_notes(user_id):
    rows = db.aq("SELECT FROM admin_notes WHERE user_id=:u AND kind='note' ORDER BY ts DESC LIMIT 200",
                 {"u": user_id}) or []
    return [{"id": r.get("id"), "body": r.get("body"), "actor": r.get("actor_name"), "ts": r.get("ts")}
            for r in rows]


def delete_note(note_id, user_id):
    """Delete a note, ALWAYS scoped to its owning user (prevents deleting another user's note by
    guessing/replaying its id). user_id is REQUIRED — there is no unscoped delete path."""
    db.ac("DELETE FROM admin_notes WHERE id=:id AND user_id=:u", {"id": note_id, "u": user_id})
    return True


def set_tags(user_id, tags):
    clean = [str(t).strip()[:40] for t in (tags or []) if str(t).strip()][:20]
    db.ac("UPDATE users SET tags=:t, updated_at=:ts WHERE id=:id",
          {"t": json.dumps(clean), "ts": _now_iso(), "id": user_id})
    return clean


def _load_tags(user):
    raw = (user or {}).get("tags")
    if not raw:
        return []
    try:
        return json.loads(raw) if isinstance(raw, str) else list(raw)
    except Exception:
        return []


# ── deletion (the full-forget) ───────────────────────────────────────────────
def delete_user(user_id):
    """Hard-delete the account + drop every workspace DB it owns + its billing/notes/credits."""
    owned = []
    try:
        for wid in bstore.owned_workspace_ids(user_id):
            ws_row = auth_store.get_workspace_by_id(wid)
            if ws_row:
                owned.append(ws_row.get("slug") or wid)
                try:
                    db.drop_database(ws_row.get("db_name"))
                    db.drop_database(ws_row.get("kg_db_name"))
                except Exception as e:
                    # exception TYPE only — the DB error body can echo statements/params (F099).
                    print(f"[admin.delete_user] drop DB warning {wid}: {type(e).__name__}")
                auth_store.clear_workspace_from_sessions(wid)
                auth_store.delete_workspace_row(wid)
    except Exception as e:
        print(f"[admin.delete_user] workspace cleanup warning: {type(e).__name__}")
    db.ac("DELETE FROM subscriptions WHERE user_id=:u", {"u": user_id})
    db.ac("DELETE FROM usage_events WHERE account_id=:u", {"u": user_id})
    db.ac("DELETE FROM admin_notes WHERE user_id=:u", {"u": user_id})
    db.ac("DELETE FROM credit_ledger WHERE account_id=:u", {"u": user_id})
    auth_store.delete_user(user_id)
    return {"deleted": True, "workspaces_dropped": owned}


# ── enrichment maps (built once per listing) ─────────────────────────────────
def _subs_map():
    out = {}
    for r in db.aq("SELECT FROM subscriptions") or []:
        if r.get("user_id"):
            out[r["user_id"]] = r
    return out


def _owned_counts():
    out = {}
    for r in db.aq("SELECT owner_id, count(*) as c FROM workspaces GROUP BY owner_id") or []:
        if r.get("owner_id"):
            out[r["owner_id"]] = int(r.get("c") or 0)
    return out


def _member_counts():
    out = {}
    for r in db.aq("SELECT user_id, count(*) as c FROM workspace_members GROUP BY user_id") or []:
        if r.get("user_id"):
            out[r["user_id"]] = int(r.get("c") or 0)
    return out


def _shape_row(u, subs, owned, members):
    sub = subs.get(u.get("id")) or {}
    plan_key = sub.get("plan")
    ov = _parse_overrides(sub)
    return {
        "id": u.get("id"),
        "email": u.get("email"),
        "name": u.get("name") or (u.get("email") or "").split("@")[0],
        "avatar": u.get("avatar"),
        "status": effective_status(u),
        "raw_status": (u.get("status") or "active"),
        "email_verified": bool(u.get("email_verified")),
        "auth_provider": u.get("auth_provider") or ("google" if u.get("google_sub") else "password"),
        "is_admin": bool(u.get("is_admin")),
        "admin_role": u.get("admin_role"),
        "plan": plan_key,
        "plan_status": sub.get("status"),
        "has_discount": bool(ov.get("discount")),
        "has_overrides": bool(ov.get("limits") or ov.get("features")),
        "tags": _load_tags(u),
        "workspaces_owned": int(owned.get(u.get("id"), 0)),
        "memberships": int(members.get(u.get("id"), 0)),
        "created_at": u.get("created_at"),
        "last_login_at": u.get("last_login_at"),
    }


_SORTS = {
    "created_desc": (lambda r: r.get("created_at") or "", True),
    "created_asc": (lambda r: r.get("created_at") or "", False),
    "last_login_desc": (lambda r: r.get("last_login_at") or "", True),
    "name_asc": (lambda r: (r.get("name") or "").lower(), False),
    "email_asc": (lambda r: (r.get("email") or "").lower(), False),
}


def list_users(*, q=None, status=None, plan=None, role=None, admins_only=False,
               sort="created_desc", page=1, page_size=25):
    users = db.aq("SELECT FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    subs, owned, members = _subs_map(), _owned_counts(), _member_counts()
    rows = [_shape_row(u, subs, owned, members) for u in users]

    term = (q or "").strip().lower()
    if term:
        rows = [r for r in rows if term in (r["email"] or "").lower()
                or term in (r["name"] or "").lower() or term == (r["id"] or "")]
    if status and status != "all":
        rows = [r for r in rows if r["status"] == status]
    if plan and plan != "all":
        if plan == "none":
            rows = [r for r in rows if not r["plan"]]
        else:
            rows = [r for r in rows if r["plan"] == plan]
    if role and role != "all":
        # filter by the user's TOP workspace role would need a join; instead expose admin_role filter
        rows = [r for r in rows if r.get("admin_role") == role]
    if admins_only:
        rows = [r for r in rows if r["is_admin"]]

    keyfn, rev = _SORTS.get(sort, _SORTS["created_desc"])
    rows.sort(key=keyfn, reverse=rev)

    total = len(rows)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 25), 200))
    start = (page - 1) * page_size
    page_rows = rows[start:start + page_size]
    return {
        "rows": page_rows, "total": total, "page": page, "page_size": page_size,
        "total_pages": max(1, (total + page_size - 1) // page_size),
        "has_more": start + page_size < total,
    }


def status_counts():
    users = db.aq("SELECT FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    counts = {"all": 0, "active": 0, "suspended": 0, "banned": 0, "admins": 0}
    for u in users:
        counts["all"] += 1
        counts[effective_status(u)] = counts.get(effective_status(u), 0) + 1
        if u.get("is_admin"):
            counts["admins"] += 1
    return counts


# ── the user 360 ─────────────────────────────────────────────────────────────
def user_360(user_id):
    u = auth_store.get_user_by_id(user_id)
    if not u:
        return None
    sub = bstore.get_subscription(user_id)
    ov = _parse_overrides(sub)
    plan_key = (sub or {}).get("plan")
    plan = effective_plan(plan_key) if plan_key else None

    # owned + member workspaces
    owned, joined = [], []
    for m, w in auth_store.list_memberships(user_id):
        item = {"id": w.get("id"), "name": w.get("name"), "slug": w.get("slug"),
                "role": m.get("role"), "tag": m.get("tag"), "seat_type": m.get("seat_type") or "chat",
                "created_at": w.get("created_at"), "is_owner": w.get("owner_id") == user_id}
        (owned if item["is_owner"] else joined).append(item)

    sessions = []
    for s in auth_store.list_user_sessions(user_id):
        # No "current" flag here — this is an admin viewing ANOTHER user, so none of these is the
        # admin's own session. (A misleading always-true flag was removed.)
        sessions.append({"id": s.get("id"), "ip": s.get("ip"), "ua": s.get("ua"),
                         "created_at": s.get("created_at")})
    usage = {
        "signals_today": bstore.usage_sum(user_id, "signals"),
        "signals_month": bstore.usage_sum(user_id, "signals", month=bstore.month_prefix()),
        "scrapes_today": bstore.usage_sum(user_id, "scrape"),
        "workspaces": bstore.count_owned_workspaces(user_id),
        "seats": bstore.count_account_seats(user_id),
    }
    return {
        "user": {
            "id": u.get("id"), "email": u.get("email"),
            "name": u.get("name") or (u.get("email") or "").split("@")[0],
            "avatar": u.get("avatar"),
            "email_verified": bool(u.get("email_verified")),
            "auth_provider": u.get("auth_provider") or ("google" if u.get("google_sub") else "password"),
            "has_password": bool(u.get("password_hash")),
            "is_admin": bool(u.get("is_admin")),
            "admin_role": u.get("admin_role"),
            "status": effective_status(u), "raw_status": u.get("status") or "active",
            "status_reason": u.get("status_reason") or "",
            "suspended_until": u.get("suspended_until"),
            "tags": _load_tags(u),
            "created_at": u.get("created_at"), "last_login_at": u.get("last_login_at"),
        },
        "subscription": {
            "plan": plan_key, "plan_name": (plan or {}).get("name") if plan else None,
            "status": (sub or {}).get("status"),
            "trial_ends_at": (sub or {}).get("trial_ends_at"),
            "current_period_end": (sub or {}).get("current_period_end"),
            "cancel_at_period_end": bool((sub or {}).get("cancel_at_period_end")),
            "created_at": (sub or {}).get("created_at"),
        },
        "plan": plan,
        "overrides": ov,
        "effective_limits": _effective_limits_dict(plan, ov),
        "credits_cents": credit_balance(user_id),
        "credit_history": credit_history(user_id, 20),
        "usage": usage,
        "workspaces_owned": owned,
        "workspaces_joined": joined,
        "sessions": sessions,
        "notes": list_notes(user_id),
    }


def _effective_limits_dict(plan, overrides):
    base = {
        "max_workspaces": (plan or {}).get("max_workspaces") if plan else None,
        "max_seats": (plan or {}).get("max_seats") if plan else None,
        "signals_per_day": (plan or {}).get("signals_per_day") if plan else None,
    }
    lim = (overrides or {}).get("limits") or {}
    eff = dict(base)
    overridden = []
    for k in base:
        if k in lim:
            eff[k] = lim[k]
            overridden.append(k)
    return {"effective": eff, "base": base, "overridden": overridden}


# ── workspaces (org view) ────────────────────────────────────────────────────
def list_workspaces(*, q=None, page=1, page_size=25, sort="created_desc"):
    rows = db.aq("SELECT FROM workspaces LIMIT :cap", {"cap": LIST_CAP}) or []
    mem_counts = {}
    for r in db.aq("SELECT workspace_id, count(*) as c FROM workspace_members GROUP BY workspace_id") or []:
        if r.get("workspace_id"):
            mem_counts[r["workspace_id"]] = int(r.get("c") or 0)
    # one pass over users instead of a get_user_by_id per workspace row (no N+1)
    owners = {u.get("id"): u for u in (db.aq("SELECT id, email, name FROM users LIMIT :cap", {"cap": LIST_CAP}) or [])}
    out = []
    for w in rows:
        owner = owners.get(w.get("owner_id")) or {}
        out.append({
            "id": w.get("id"), "name": w.get("name"), "slug": w.get("slug"),
            "owner_id": w.get("owner_id"), "owner_email": owner.get("email"),
            "owner_name": owner.get("name"),
            "members": mem_counts.get(w.get("id"), 0),
            "created_at": w.get("created_at"), "logo": w.get("logo"),
        })
    term = (q or "").strip().lower()
    if term:
        out = [r for r in out if term in (r["name"] or "").lower()
               or term in (r["slug"] or "").lower() or term in (r["owner_email"] or "").lower()]
    out.sort(key=lambda r: r.get("created_at") or "", reverse=(sort != "created_asc"))
    total = len(out)
    page = max(1, int(page or 1)); page_size = max(1, min(int(page_size or 25), 200))
    start = (page - 1) * page_size
    return {"rows": out[start:start + page_size], "total": total, "page": page,
            "page_size": page_size, "total_pages": max(1, (total + page_size - 1) // page_size),
            "has_more": start + page_size < total}


# ── admins ───────────────────────────────────────────────────────────────────
def list_admins():
    rows = db.aq("SELECT FROM users WHERE is_admin = true LIMIT 500") or []
    return [{"id": r.get("id"), "email": r.get("email"),
             "name": r.get("name") or (r.get("email") or "").split("@")[0],
             "admin_role": r.get("admin_role") or "support", "avatar": r.get("avatar"),
             "last_login_at": r.get("last_login_at"), "status": effective_status(r)}
            for r in rows]


# ── announcements ────────────────────────────────────────────────────────────
def create_announcement(*, title, body, level="info", actor=None, active=True):
    aid = _uuid()
    db.ac("INSERT INTO announcements SET id=:id, title=:t, body=:b, level=:lv, active=:ac, "
          "actor_id=:act, actor_name=:actn, ts=:ts",
          {"id": aid, "t": (title or "")[:200], "b": (body or "")[:2000], "lv": level,
           "ac": bool(active), "act": (actor or {}).get("id") or "",
           "actn": (actor or {}).get("name") or "admin", "ts": _now_iso()})
    return aid


def list_announcements():
    rows = db.aq("SELECT FROM announcements ORDER BY ts DESC LIMIT 200") or []
    return [{"id": r.get("id"), "title": r.get("title"), "body": r.get("body"),
             "level": r.get("level") or "info", "active": bool(r.get("active")),
             "actor": r.get("actor_name"), "ts": r.get("ts")} for r in rows]


def set_announcement_active(aid, active):
    db.ac("UPDATE announcements SET active=:a WHERE id=:id", {"a": bool(active), "id": aid})
    return True


def delete_announcement(aid):
    db.ac("DELETE FROM announcements WHERE id=:id", {"id": aid})
    return True


# ── platform settings (key/value) ────────────────────────────────────────────
def get_settings():
    rows = db.aq("SELECT FROM platform_settings") or []
    out = {}
    for r in rows:
        k = r.get("key")
        if not k:
            continue
        try:
            out[k] = json.loads(r.get("value")) if isinstance(r.get("value"), str) else r.get("value")
        except Exception:
            out[k] = r.get("value")
    return out


def set_setting(key, value):
    db.ac("DELETE FROM platform_settings WHERE key=:k", {"k": key})
    db.ac("INSERT INTO platform_settings SET key=:k, value=:v, updated_at=:ts",
          {"k": key, "v": json.dumps(value), "ts": _now_iso()})
    return get_settings()
