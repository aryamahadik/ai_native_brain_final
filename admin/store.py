"""The back-office data layer — everything the admin panel reads/writes, over the GLOBAL atmos_auth.

User tables in a single-company SaaS are small, so listing fetches a capped set and filters/sorts/
paginates in Python (simple + correct; no fragile multi-table SQL). All mutations are parameterized.
Per-account economics (discount / credits / limit & feature overrides) live in `subscriptions.overrides`
(a JSON column already plumbed through billing.store.set_plan). Global plan-catalog edits live in the
`plan_overrides` type and merge over the code catalog at runtime.
"""
import csv
import io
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
    # Company ownership is a security boundary, not just display metadata. Even a privileged
    # support edit must not silently move a verified company owner onto another domain or leave a
    # company with an unverified owner; an explicit, audited ownership-transfer flow is required.
    owned_company = auth_store.get_company_for_user(user_id)
    is_company_owner = bool(owned_company and owned_company.get("owner_id") == user_id)
    if email is not None:
        e = sec.normalize_email(email)
        if not sec.valid_email(e):
            raise ValueError("invalid email")
        if is_company_owner and sec.email_domain(e) != owned_company.get("domain"):
            raise ProfileForbidden("Transfer company ownership before changing a company owner's email domain.")
        if (not is_super) and e in _bootstrap_emails():
            raise ProfileForbidden("Only a Super Admin can set an account's email to a bootstrap address.")
        if auth_store.get_user_by_email(e) and auth_store.get_user_by_email(e).get("id") != user_id:
            raise ValueError("email already in use")
    if email_verified is not None and not is_super:
        raise ProfileForbidden("Only a Super Admin can change an account's email-verified flag.")
    if is_company_owner and email_verified is False:
        raise ProfileForbidden("A company owner must remain email verified. Transfer ownership first.")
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
        # NOTE: the param MUST NOT be named :by — ArcadeDB parses a bare :by as its BY keyword and 500s
        # ("no viable alternative at input 'by'"), which broke EVERY impersonation. Use a neutral name.
        res = db.ac("UPDATE sessions SET impersonated_by=:imp_actor, is_impersonation=true, expires_at=:exp WHERE id=:id",
                    {"imp_actor": admin_id or "", "exp": exp, "id": sid})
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
    """Hard-delete the account — a FULL forget. Every workspace it owns is deleted through the
    owner-safe `auth.workspaces.delete_workspace`, which (unlike a bare drop) FAILS CLOSED if a
    tenant DB can't be dropped (so the slug is never freed over surviving data) AND purges that
    workspace's connections/credentials in the global `atmos` DB. Then billing/notes/credits, then
    the identity (which also removes the user's email team-invitations). A stuck DB raises here so
    the admin retries rather than leaving a half-deleted account that leaks a live tenant DB.
    """
    from auth import workspaces as auth_ws  # lazy: avoids any import-order coupling
    owned = []
    for wid in bstore.owned_workspace_ids(user_id):
        ws_row = auth_store.get_workspace_by_id(wid)
        if not ws_row:
            continue
        # owner_id == user_id here, so the owner-only guard inside delete_workspace passes.
        auth_ws.delete_workspace(user_id, wid)  # drops both DBs (fail-closed) + purges global config
        owned.append(ws_row.get("slug") or wid)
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


# ── CSV export ───────────────────────────────────────────────────────────────
def export_users_csv(*, q=None, status=None, plan=None, role=None, admins_only=False, sort="created_desc"):
    """Return a CSV string of the filtered users (every matching row, not just one page)."""
    data = list_users(q=q, status=status, plan=plan, role=role, admins_only=admins_only,
                      sort=sort, page=1, page_size=LIST_CAP)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "name", "email", "status", "plan", "email_verified", "is_admin",
                     "admin_role", "workspaces_owned", "memberships", "tags", "created_at",
                     "last_login_at"])
    for r in data["rows"]:
        writer.writerow([
            r.get("id"), r.get("name"), r.get("email"), r.get("status"), r.get("plan") or "",
            r.get("email_verified"), r.get("is_admin"), r.get("admin_role") or "",
            r.get("workspaces_owned"), r.get("memberships"),
            ";".join(r.get("tags") or []), r.get("created_at") or "", r.get("last_login_at") or "",
        ])
    return buf.getvalue()


# ── the user 360 ─────────────────────────────────────────────────────────────
def user_360(user_id):
    u = auth_store.get_user_by_id(user_id)
    if not u:
        return None
    company_state = auth_store.company_account_state(u)
    billing_owner_id = company_state.get("billing_owner_id") or user_id
    company = company_state.get("company") or {}
    sub = bstore.get_subscription(billing_owner_id)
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
        "signals_today": bstore.usage_sum(billing_owner_id, "signals"),
        "signals_month": bstore.usage_sum(billing_owner_id, "signals", month=bstore.month_prefix()),
        "scrapes_today": bstore.usage_sum(billing_owner_id, "scrape"),
        "workspaces": bstore.count_owned_workspaces(billing_owner_id),
        "seats": bstore.count_account_seats(billing_owner_id),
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
            "account_kind": company_state.get("kind") or "individual",
            "company": _company_admin_view(company),
            "billing_owner_id": billing_owner_id,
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
        "credits_cents": credit_balance(billing_owner_id),
        "credit_history": credit_history(billing_owner_id, 20),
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


def _as_int(value, default=0):
    """Best-effort numeric coercion for schemaless ArcadeDB aggregate values."""
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return default


def _company_admin_view(company):
    """Safe roster for admin User 360; domain matching alone never grants product membership."""
    if not company or not company.get("id") or not company.get("domain"):
        return None
    domain, owner_id = company["domain"], company.get("owner_id")
    all_users = db.aq("SELECT id, email, name, email_verified, created_at FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    domain_users = [u for u in all_users if sec.email_domain(u.get("email")) == domain]
    workspace_rows = db.aq("SELECT id FROM workspaces WHERE company_id=:company OR owner_id=:owner LIMIT :cap",
                            {"company": company["id"], "owner": owner_id, "cap": LIST_CAP}) or []
    seat_roles = {}
    for workspace in workspace_rows:
        workspace_id = workspace.get("id")
        if not workspace_id:
            continue
        for row in db.aq("SELECT user_id, role FROM workspace_members WHERE workspace_id=:workspace", {"workspace": workspace_id}) or []:
            if row.get("user_id"):
                seat_roles.setdefault(row["user_id"], []).append(row.get("role") or "member")

    accounts = []
    for candidate in domain_users:
        user_id = candidate.get("id")
        roles = sorted(set(seat_roles.get(user_id, [])))
        accounts.append({
            "id": user_id,
            "name": candidate.get("name") or (candidate.get("email") or "").split("@")[0],
            "email": candidate.get("email"),
            "email_verified": bool(candidate.get("email_verified")),
            "relationship": "owner" if user_id == owner_id else "seat" if roles else "registered",
            "workspace_roles": roles,
            "created_at": candidate.get("created_at"),
        })
    rank = {"owner": 0, "seat": 1, "registered": 2}
    accounts.sort(key=lambda account: (rank.get(account["relationship"], 9), (account.get("name") or "").lower()))
    return {
        "id": company.get("id"), "domain": domain,
        "display_name": auth_store.company_display_name(company), "owner_id": owner_id,
        "registered_accounts": len(accounts),
        "verified_accounts": sum(1 for account in accounts if account["email_verified"]),
        "active_seats": len(seat_roles), "members": accounts,
    }


# ── companies (org billing view) ─────────────────────────────────────────────
def list_companies_admin(*, q=None, page=1, page_size=25, sort="created_desc"):
    """List every verified company with owner, plan, seat count, and account counts."""
    companies = auth_store.list_companies()
    users = db.aq(
        "SELECT id, email, name, avatar, email_verified, created_at, last_login_at FROM users LIMIT :cap",
        {"cap": LIST_CAP}) or []
    users_by_id = {u.get("id"): u for u in users if u.get("id")}
    subs = _subs_map()

    workspaces = db.aq("SELECT id, owner_id, company_id FROM workspaces LIMIT :cap", {"cap": LIST_CAP}) or []
    memberships = db.aq("SELECT workspace_id, user_id FROM workspace_members LIMIT :cap", {"cap": LIST_CAP}) or []

    out = []
    for c in companies:
        cid = c.get("id")
        owner_id = c.get("owner_id")
        domain = c.get("domain")
        owner = users_by_id.get(owner_id) or {}
        sub = subs.get(owner_id) or {}
        plan_key = sub.get("plan")

        # workspaces belonging to this company: owned by the company owner OR carrying company_id.
        company_ws_ids = {w.get("id") for w in workspaces
                          if w.get("id") and (w.get("owner_id") == owner_id or w.get("company_id") == cid)}
        # same-domain registered accounts (the seat-holder pool for this company).
        domain_users = [u for u in users if sec.email_domain(u.get("email")) == domain] if domain else []
        registered = len(domain_users)
        verified = sum(1 for u in domain_users if u.get("email_verified"))
        # active seats: distinct user_ids in workspace_members across the company's workspaces.
        seat_ids = set()
        for m in memberships:
            if m.get("workspace_id") in company_ws_ids and m.get("user_id"):
                seat_ids.add(m["user_id"])

        out.append({
            "id": cid, "domain": domain,
            "display_name": auth_store.company_display_name(c),
            "owner_id": owner_id,
            "owner_name": owner.get("name") or (owner.get("email") or "").split("@")[0],
            "owner_email": owner.get("email"),
            "owner_avatar": owner.get("avatar"),
            "plan": plan_key,
            "plan_status": sub.get("status"),
            "registered_accounts": registered,
            "verified_accounts": verified,
            "active_seats": len(seat_ids),
            "workspaces": len(company_ws_ids),
            "created_at": c.get("created_at"),
        })

    term = (q or "").strip().lower()
    if term:
        out = [r for r in out if term in (r["domain"] or "").lower()
               or term in (r["display_name"] or "").lower()
               or term in (r["owner_name"] or "").lower()
               or term in (r["owner_email"] or "").lower()]

    if sort == "seats_desc":
        out.sort(key=lambda r: r.get("active_seats") or 0, reverse=True)
    elif sort == "name_asc":
        out.sort(key=lambda r: (r.get("display_name") or "").lower())
    elif sort == "created_asc":
        out.sort(key=lambda r: r.get("created_at") or "")
    else:
        out.sort(key=lambda r: r.get("created_at") or "", reverse=True)

    total = len(out)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 25), 200))
    start = (page - 1) * page_size
    return {
        "rows": out[start:start + page_size], "total": total, "page": page,
        "page_size": page_size, "total_pages": max(1, (total + page_size - 1) // page_size),
        "has_more": start + page_size < total,
    }


def company_360(company_id):
    """Full admin view of one company. Return None if the company row is missing."""
    company = auth_store.get_company_by_id(company_id)
    if not company:
        return None
    view = _company_admin_view(company)
    if not view:
        return None

    # Members need live status (not fetched by _company_admin_view's leaner select), so pull a
    # richer users map here.
    users = db.aq(
        "SELECT id, email, name, avatar, email_verified, created_at, last_login_at, status, "
        "suspended_until FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    users_by_id = {u.get("id"): u for u in users if u.get("id")}
    subs = _subs_map()

    owner_id = company.get("owner_id")
    owner = users_by_id.get(owner_id) or {}
    owner_sub = subs.get(owner_id) or {}
    plan_key = owner_sub.get("plan")
    plan = effective_plan(plan_key) if plan_key else None
    ov = _parse_overrides(owner_sub)
    discount = ov.get("discount") or None

    from . import metrics as admin_metrics  # lazy: metrics imports store, avoid a circular import
    fee = float((plan or {}).get("platform_fee") or 0) if plan else 0.0
    mrr = admin_metrics._discounted_fee(fee, discount)

    members = []
    for m in (view.get("members") or []):
        u = users_by_id.get(m.get("id")) or {}
        msub = subs.get(m.get("id")) or {}
        members.append({
            **m,
            "status": effective_status(u) if u else None,
            "last_login_at": u.get("last_login_at"),
            "avatar": u.get("avatar"),
            "plan": msub.get("plan"),
        })

    ws_rows = db.aq(
        "SELECT id, name, slug, owner_id, company_id, created_at FROM workspaces "
        "WHERE company_id=:cid OR owner_id=:owner LIMIT :cap",
        {"cid": company_id, "owner": owner_id, "cap": LIST_CAP}) or []
    mem_counts = {}
    for r in db.aq("SELECT workspace_id, count(*) as c FROM workspace_members GROUP BY workspace_id") or []:
        if r.get("workspace_id"):
            mem_counts[r["workspace_id"]] = int(r.get("c") or 0)
    workspaces = [{
        "id": w.get("id"), "name": w.get("name"), "slug": w.get("slug"),
        "members": mem_counts.get(w.get("id"), 0), "created_at": w.get("created_at"),
    } for w in ws_rows]

    return {
        "company": {"id": company.get("id"), "domain": company.get("domain"),
                    "display_name": auth_store.company_display_name(company),
                    "owner_id": owner_id, "created_at": company.get("created_at")},
        "owner": {"id": owner_id, "name": owner.get("name") or (owner.get("email") or "").split("@")[0],
                  "email": owner.get("email"), "avatar": owner.get("avatar"),
                  "email_verified": bool(owner.get("email_verified")),
                  "status": effective_status(owner) if owner else None},
        "billing": {
            "plan": plan_key, "plan_name": (plan or {}).get("name") if plan else None,
            "plan_status": owner_sub.get("status"),
            "mrr": round(mrr, 2),
            "discount": discount,
            "credits_cents": credit_balance(owner_id),
        },
        "workspaces": workspaces,
        "stats": {
            "registered_accounts": view.get("registered_accounts") or 0,
            "verified_accounts": view.get("verified_accounts") or 0,
            "active_seats": view.get("active_seats") or 0,
            "workspaces_count": len(workspaces),
        },
        "members": members,
    }


def usage_report(*, q=None, page=1, page_size=50):
    """Return company-level and individual-level usage/quota rows.

    A verified business domain is ONE account. Its owner is the billing principal and every joined
    seat rolls into that row. Members are intentionally omitted from the report—even if they sign
    in independently—so an admin never mistakes an employee for a separately billable account.
    """
    users = db.aq("SELECT FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    users_by_id = {u.get("id"): u for u in users if u.get("id")}
    companies = auth_store.list_companies()
    subscriptions = _subs_map()
    workspaces = db.aq("SELECT id, owner_id, company_id FROM workspaces LIMIT :cap", {"cap": LIST_CAP}) or []
    memberships = db.aq("SELECT workspace_id, user_id FROM workspace_members LIMIT :cap", {"cap": LIST_CAP}) or []

    company_by_owner = {c.get("owner_id"): c for c in companies if c.get("owner_id")}
    workspaces_by_account = {}
    account_for_workspace = {}
    for workspace in workspaces:
        wid, owner = workspace.get("id"), workspace.get("owner_id")
        if not wid or not owner:
            continue
        # Legacy workspaces pre-date companies. A workspace owned by the company owner is still a
        # company asset; newly created ones additionally carry company_id as an explicit receipt.
        company = company_by_owner.get(owner)
        account_id = company.get("owner_id") if company else owner
        account_for_workspace[wid] = account_id
        workspaces_by_account.setdefault(account_id, set()).add(wid)

    # A seat is a unique person across all company/account workspaces, matching billing.store.
    seats_by_account = {}
    company_workspace_members = set()
    for membership in memberships:
        owner = account_for_workspace.get(membership.get("workspace_id"))
        uid = membership.get("user_id")
        if owner and uid:
            seats_by_account.setdefault(owner, set()).add(uid)
            if owner in company_by_owner:
                company_workspace_members.add(uid)

    daily_usage = {}
    try:
        rows = db.aq("SELECT account_id, metric, count FROM usage_events WHERE day=:day LIMIT 100000",
                     {"day": bstore.today()}) or []
        for row in rows:
            account_id, metric = row.get("account_id"), row.get("metric")
            if account_id and metric:
                bucket = daily_usage.setdefault(account_id, {})
                bucket[metric] = bucket.get(metric, 0) + _as_int(row.get("count"))
    except Exception:
        # The usage meter is optional for older installations.  A missing meter must never make
        # account management unusable; all non-metered values remain exact.
        daily_usage = {}

    report = []

    def account_row(*, row_id, owner, account_type, company=None):
        owner_id = owner.get("id")
        subscription = subscriptions.get(owner_id) or {}
        overrides = _parse_overrides(subscription)
        plan_key = subscription.get("plan")
        plan = effective_plan(plan_key) if plan_key else None
        limits = _effective_limits_dict(plan, overrides).get("effective") or {}
        metered = daily_usage.get(owner_id, {})
        signals = _as_int(metered.get("signals"))
        scrapes = _as_int(metered.get("scrape"))
        workspace_count = len(workspaces_by_account.get(owner_id, set()))
        seat_count = len(seats_by_account.get(owner_id, set()))

        ratios = []
        for used, limit in ((signals, limits.get("signals_per_day")),
                            (workspace_count, limits.get("max_workspaces")),
                            (seat_count, limits.get("max_seats"))):
            try:
                if limit is not None and float(limit) > 0:
                    ratios.append(float(used) / float(limit))
            except (TypeError, ValueError):
                continue
        pressure = max(ratios, default=0.0)
        attention = "blocked" if pressure >= 1 else "near_limit" if pressure >= .8 else "healthy"
        return {
            "id": row_id,
            "owner_id": owner_id,
            "account_type": account_type,
            "company_name": auth_store.company_display_name(company) if company else None,
            "domain": (company or {}).get("domain"),
            "owner_name": owner.get("name") or (owner.get("email") or "").split("@")[0],
            "owner_email": owner.get("email"),
            "member_count": seat_count,
            "status": effective_status(owner),
            "plan": plan_key,
            "signals_today": signals,
            "scrapes_today": scrapes,
            "workspaces_used": workspace_count,
            "workspaces_limit": limits.get("max_workspaces"),
            "seats_used": seat_count,
            "seats_limit": limits.get("max_seats"),
            "signals_limit": limits.get("signals_per_day"),
            "pressure": round(pressure, 3),
            "attention": attention,
            "overridden": bool((overrides.get("limits") or {})),
        }

    # First emit each verified company exactly once. The company owner is the billing account; all
    # same-domain employees and invited seats are represented through member_count/seats_used.
    company_owner_ids = set()
    for company in companies:
        owner = users_by_id.get(company.get("owner_id"))
        if not owner:
            continue  # orphan safety: no account is ever fabricated from a stale company row
        company_owner_ids.add(owner.get("id"))
        report.append(account_row(row_id=company.get("id"), owner=owner, account_type="company", company=company))

    # Personal accounts are independent. A pure guest/member of a company is not an account row;
    # they consume the company's seat and must never look like a second quota/billing account.
    for user in users:
        uid = user.get("id")
        if not uid or uid in company_owner_ids:
            continue
        state = auth_store.company_account_state(user)
        if state.get("company") and state["company"].get("owner_id") != uid:
            continue
        if uid in company_workspace_members and not workspaces_by_account.get(uid):
            continue
        if not auth_store.corporate_domain_for_user(user):
            account_type = "individual"
        elif state.get("kind") == "verification_required":
            account_type = "unverified_work_email"
        else:
            account_type = "company_setup_pending"
        report.append(account_row(row_id=uid, owner=user, account_type=account_type))

    term = (q or "").strip().lower()
    if term:
        report = [r for r in report if any(term in (r.get(key) or "").lower()
                                           for key in ("company_name", "domain", "owner_name", "owner_email"))]
    report.sort(key=lambda r: (r["pressure"], r["signals_today"], r["scrapes_today"]), reverse=True)

    total = len(report)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 50), 200))
    start = (page - 1) * page_size
    all_signals = sum(r["signals_today"] for r in report)
    all_scrapes = sum(r["scrapes_today"] for r in report)
    return {
        "rows": report[start:start + page_size],
        "total": total, "page": page, "page_size": page_size,
        "total_pages": max(1, (total + page_size - 1) // page_size),
        "has_more": start + page_size < total,
        "summary": {
            "signals_today": all_signals,
            "scrapes_today": all_scrapes,
            "near_limit": sum(1 for r in report if r["attention"] == "near_limit"),
            "blocked": sum(1 for r in report if r["attention"] == "blocked"),
        },
    }


# ── workspaces (org view) ────────────────────────────────────────────────────
def list_workspaces(*, q=None, page=1, page_size=25, sort="created_desc"):
    rows = db.aq("SELECT FROM workspaces LIMIT :cap", {"cap": LIST_CAP}) or []
    companies = {c.get("id"): c for c in auth_store.list_companies() if c.get("id")}
    companies_by_owner = {c.get("owner_id"): c for c in companies.values() if c.get("owner_id")}
    mem_counts = {}
    for r in db.aq("SELECT workspace_id, count(*) as c FROM workspace_members GROUP BY workspace_id") or []:
        if r.get("workspace_id"):
            mem_counts[r["workspace_id"]] = int(r.get("c") or 0)
    # one pass over users instead of a get_user_by_id per workspace row (no N+1)
    owners = {u.get("id"): u for u in (db.aq("SELECT id, email, name FROM users LIMIT :cap", {"cap": LIST_CAP}) or [])}
    out = []
    for w in rows:
        owner = owners.get(w.get("owner_id")) or {}
        company = companies.get(w.get("company_id")) or companies_by_owner.get(w.get("owner_id")) or {}
        out.append({
            "id": w.get("id"), "name": w.get("name"), "slug": w.get("slug"),
            "owner_id": w.get("owner_id"), "owner_email": owner.get("email"),
            "owner_name": owner.get("name"),
            "members": mem_counts.get(w.get("id"), 0),
            "company_name": auth_store.company_display_name(company) if company else None,
            "company_domain": company.get("domain"),
            "created_at": w.get("created_at"), "logo": w.get("logo"),
        })
    term = (q or "").strip().lower()
    if term:
        out = [r for r in out if term in (r["name"] or "").lower()
               or term in (r["slug"] or "").lower() or term in (r["owner_email"] or "").lower()
               or term in (r["company_name"] or "").lower() or term in (r["company_domain"] or "").lower()]
    out.sort(key=lambda r: r.get("created_at") or "", reverse=(sort != "created_asc"))
    total = len(out)
    page = max(1, int(page or 1)); page_size = max(1, min(int(page_size or 25), 200))
    start = (page - 1) * page_size
    return {"rows": out[start:start + page_size], "total": total, "page": page,
            "page_size": page_size, "total_pages": max(1, (total + page_size - 1) // page_size),
            "has_more": start + page_size < total}


def workspace_360(workspace_id):
    """A privacy-conscious workspace view for the platform console.

    It exposes ownership, membership and integration *metadata* needed for support, never the
    workspace database names, source payloads, credentials, or graph contents.
    """
    ws = auth_store.get_workspace_by_id(workspace_id)
    if not ws:
        return None
    users = {u.get("id"): u for u in (db.aq("SELECT id, email, name, avatar, email_verified FROM users LIMIT :cap", {"cap": LIST_CAP}) or [])}
    memberships = db.aq("SELECT FROM workspace_members WHERE workspace_id=:wid", {"wid": workspace_id}) or []
    members = []
    for membership in memberships:
        user = users.get(membership.get("user_id")) or {}
        members.append({
            "id": membership.get("user_id"), "name": user.get("name") or (user.get("email") or "").split("@")[0],
            "email": user.get("email"), "avatar": user.get("avatar"),
            "email_verified": bool(user.get("email_verified")), "role": membership.get("role") or "member",
            "seat_type": membership.get("seat_type") or "chat", "joined_at": membership.get("created_at"),
        })
    owner = users.get(ws.get("owner_id")) or {}
    company = auth_store.get_company_by_id(ws.get("company_id")) if ws.get("company_id") else auth_store.get_company_for_user(owner)
    connections = []
    try:
        from brain import arcade
        rows = arcade.query_on(db.GLOBAL_DB,
            "SELECT id, provider, name, status, enabled, last_sync_at FROM connections WHERE workspace_id=:wid LIMIT 200",
            {"wid": workspace_id}) or []
        connections = [{
            "id": r.get("id"), "provider": r.get("provider") or r.get("name") or "Integration",
            "status": r.get("status") or ("enabled" if r.get("enabled") else "configured"),
            "last_sync_at": r.get("last_sync_at"),
        } for r in rows]
    except Exception:
        # Some early databases don't have the connection columns.  The admin console remains useful
        # and does not expose the DB error body to a browser.
        connections = []
    telemetry = _workspace_telemetry(ws)
    return {
        "workspace": {"id": ws.get("id"), "name": ws.get("name"), "slug": ws.get("slug"),
                      "logo": ws.get("logo"), "created_at": ws.get("created_at")},
        "company": ({"id": company.get("id"), "domain": company.get("domain"),
                     "display_name": auth_store.company_display_name(company), "owner_id": company.get("owner_id")}
                    if company else None),
        "owner": {"id": ws.get("owner_id"), "name": owner.get("name"), "email": owner.get("email"),
                  "email_verified": bool(owner.get("email_verified"))},
        "members": members,
        "assets": {"integrations": connections, "integration_count": len(connections)},
        "telemetry": telemetry,
    }


def _workspace_telemetry(workspace):
    """Return aggregate-only workspace health/data counts for support.

    Database handles are used internally and deliberately never returned.  Every probe is isolated,
    so an older workspace schema can show the telemetry that is available without exposing a query
    error or preventing access to its membership view.
    """
    result = {
        "status": "unavailable", "signals": None, "nodes": None, "edges": None,
        "topics": None, "brain": {"status": "unavailable", "stage": None, "updated_at": None},
    }
    try:
        from brain import arcade

        def count(db_name, record_type):
            rows = arcade.query_on(db_name, f"SELECT count(*) as c FROM {record_type}") or []
            return _as_int((rows[0] or {}).get("c")) if rows else 0

        app_db, kg_db = workspace.get("db_name"), workspace.get("kg_db_name")
        if app_db:
            result["signals"] = count(app_db, "signal_clean")
        if kg_db:
            for key, record_type in (("nodes", "kg_nodes"), ("edges", "kg_edges"), ("topics", "topics")):
                try:
                    result[key] = count(kg_db, record_type)
                except Exception:
                    pass
            try:
                rows = arcade.query_on(
                    kg_db,
                    "SELECT status, stage, updated_at, finished_at, started_at FROM brain_status ORDER BY updated_at DESC LIMIT 1",
                ) or []
                row = rows[0] if rows else {}
                result["brain"] = {
                    "status": row.get("status") or "idle",
                    "stage": row.get("stage") or None,
                    "updated_at": row.get("updated_at") or row.get("finished_at") or row.get("started_at") or None,
                }
            except Exception:
                result["brain"] = {"status": "idle", "stage": None, "updated_at": None}
        if any(result[k] is not None for k in ("signals", "nodes", "edges", "topics")):
            result["status"] = "healthy"
    except Exception:
        pass
    return result


def integration_report():
    """Platform integration-health inventory without OAuth/configuration secrets.

    Connections are global infrastructure in Vernais, but a connection can carry a workspace
    association.  This report resolves only a friendly workspace label and connection health
    metadata.  It intentionally never returns URLs, selected fields, tokens, webhook secrets, or
    source records.
    """
    try:
        from brain import arcade
        rows = arcade.query_on(
            db.GLOBAL_DB,
            "SELECT id, provider, name, status, enabled, last_sync_at, workspace_id FROM connections LIMIT 5000",
        ) or []
    except Exception:
        rows = []
    workspaces = {w.get("id"): w for w in (db.aq("SELECT id, name, slug FROM workspaces LIMIT :cap", {"cap": LIST_CAP}) or [])}
    out = []
    summary = {"total": 0, "healthy": 0, "attention": 0, "disabled": 0}
    for row in rows:
        raw = str(row.get("status") or "").strip().lower()
        if not row.get("enabled"):
            health = "disabled"
        elif raw in {"error", "failed", "broken", "expired", "disconnected"}:
            health = "attention"
        else:
            health = "healthy"
        workspace = workspaces.get(row.get("workspace_id")) or {}
        out.append({
            "id": row.get("id"), "provider": row.get("provider") or row.get("name") or "Integration",
            "status": health, "source_status": raw or ("enabled" if row.get("enabled") else "configured"),
            "last_sync_at": row.get("last_sync_at"),
            "workspace": {"id": workspace.get("id"), "name": workspace.get("name"), "slug": workspace.get("slug")},
        })
        summary["total"] += 1
        summary[health] += 1
    out.sort(key=lambda item: (0 if item["status"] == "attention" else 1 if item["status"] == "disabled" else 2,
                               item["last_sync_at"] or ""))
    return {"rows": out, "summary": summary}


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
