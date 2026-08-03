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


def _truthy(v):
    """Coerce a persisted flag. LIVE DATA STORES `is_admin` AS THE STRING 'true' — so the obvious
    `bool(v)` is right by accident for 'true'/absent and WRONG for 'false' (a non-empty string is
    truthy). An "exclude admins" filter built on the naive form would leak staff into a customer
    blast, so every boolean read on this path goes through here."""
    if isinstance(v, str):
        return v.strip().lower() in ("true", "1", "yes", "on")
    return bool(v)


def _affiliation_index():
    """Everything needed to answer 'who sponsors this account?' — built ONCE per listing.

    THE PROBLEM THIS SOLVES. A user who joined through a SEAT owns no workspace and has no
    `subscriptions` row, so the list rendered them as "No plan / 0" even though they are a fully
    entitled member of someone's paid workspace. `user_360` already resolved this for ONE user (via
    `company_account_state`), so the list and the drawer disagreed about the same account.

    THE COST. The two helpers this replaces were `GROUP BY` aggregates that threw away exactly the
    columns needed — `workspaces.id` and `workspace_members.workspace_id`. Selecting the raw rows
    instead yields the same counts (computed in Python) PLUS the sponsor maps, for the SAME number of
    queries. Only `companies` is new. Classification is then pure Python: calling
    `company_account_state`/`list_memberships` per row would turn a 4-query endpoint into thousands
    of round-trips at `LIST_CAP`.

    NOTE the projections deliberately carry NO `LIMIT :cap`. `LIST_CAP` bounds USERS; a platform has
    at least as many memberships as users, so capping here would silently truncate the sponsor map
    and produce seats that resolve to "No plan" for a reason no code review could see.
    """
    workspaces, owned = {}, {}
    for w in db.aq("SELECT id, name, slug, owner_id FROM workspaces") or []:
        wid = w.get("id")
        if not wid:
            continue
        workspaces[wid] = w
        if w.get("owner_id"):
            owned[w["owner_id"]] = owned.get(w["owner_id"], 0) + 1

    seats, memberships, member_of = {}, {}, {}
    for m in db.aq("SELECT user_id, workspace_id, role, tag, seat_type, joined_at "
                   "FROM workspace_members") or []:
        uid, wid = m.get("user_id"), m.get("workspace_id")
        # LIVE DATA CARRIES A MALFORMED ROW whose user_id is a serialized embedded record
        # ('@users[id=…,email=…]') rather than an id. It joins to nothing, and the old GROUP BY
        # emitted it as a phantom key. Anything that is not a plain id is skipped.
        if not uid or not isinstance(uid, str) or uid.startswith("@"):
            continue
        memberships[uid] = memberships.get(uid, 0) + 1
        wname = (workspaces.get(wid) or {}).get("name") or ""
        if wname:
            # EVERY workspace the person is in, owned or seated. The seat list below deliberately
            # excludes the ones they own, but a "send to this workspace" filter must reach the OWNER
            # too — they are the most important person in it.
            member_of.setdefault(uid, set()).add(wname)
        owner_id = (workspaces.get(wid) or {}).get("owner_id")
        # A SEAT is a membership in a workspace you do NOT own. Every owner also holds a
        # workspace_members row (role='owner', tag='created'), so "has a membership" would label
        # every founder a seat-holder. Test ownership, not `tag`.
        if owner_id and owner_id != uid:
            seats.setdefault(uid, []).append({
                "workspace_id": wid,
                "workspace": (workspaces.get(wid) or {}).get("name") or "",
                "owner_id": owner_id,
                "role": m.get("role") or "member",
                "seat_type": m.get("seat_type") or "chat",   # NULL for legacy joins; product default
                "joined_at": m.get("joined_at") or "",
            })

    companies = {}
    for c in db.aq("SELECT id, domain, owner_id, display_name FROM companies") or []:
        dom = (c.get("domain") or "").strip().lower()
        if dom:
            companies[dom] = c
    return {"workspaces": workspaces, "owned": owned, "seats": seats,
            "memberships": memberships, "member_of": member_of, "companies": companies}


def _resolve_affiliation(u, subs, idx):
    """(relationship, effective_plan, plan_source, sponsor, seat_summary) for one user, no queries.

    `relationship` and the plan SOURCE are deliberately independent: an account can own a workspace
    AND be a company member, and collapsing the two into one field makes the row wrong either way.
    """
    uid = u.get("id")
    own_sub = subs.get(uid) or {}
    own_plan = own_sub.get("plan")          # a subscriptions row can exist with plan=None (an
                                            # override grant creates one), so test the PLAN.
    my_seats = idx["seats"].get(uid) or []
    owned_n = int(idx["owned"].get(uid, 0))

    # the company this address belongs to, if any. `corporate_domain_for_user` is PURE when handed a
    # dict (no DB read) and returns None for every free-mail provider — which is why the
    # workspace-seat path below is required and the company path alone would not be enough.
    domain = auth_store.corporate_domain_for_user(u)
    company = idx["companies"].get(domain) if domain else None
    is_company_owner = bool(company and company.get("owner_id") == uid)
    # A matching address string is not proof of mailbox control: an UNVERIFIED corporate address is
    # explicitly NOT a company member (auth/store.company_account_state), and the product withholds
    # entitlement for it. Surface it as pending rather than as covered.
    company_member = bool(company and not is_company_owner and _truthy(u.get("email_verified")))
    company_pending = bool(company and not is_company_owner and not _truthy(u.get("email_verified")))

    if owned_n:
        relationship = "company_owner" if is_company_owner else "owner"
    elif my_seats:
        relationship = "seat"
    elif company_member or company_pending:
        relationship = "company_member"
    else:
        relationship = "registered"

    # plan resolution, first match wins
    sponsor, plan_source, eff = None, None, None
    if own_plan:
        eff, plan_source = own_plan, "own"
    elif company and not is_company_owner:
        owner = idx.get("_users", {}).get(company.get("owner_id")) or {}
        cplan = (subs.get(company.get("owner_id")) or {}).get("plan")
        if cplan:
            eff, plan_source = cplan, "company"
            sponsor = {"id": company.get("owner_id"), "kind": "company",
                       "label": company.get("display_name") or domain,
                       "email": owner.get("email"), "pending": company_pending}
    if not eff and my_seats:
        # A user can hold seats in several workspaces owned by different people on different plans.
        # Sort DETERMINISTICALLY (a plan-bearing sponsor first, then earliest join, then id) — an
        # arbitrary pick would make the row flicker between page loads.
        ranked = sorted(
            my_seats,
            key=lambda s: (0 if (subs.get(s["owner_id"]) or {}).get("plan") else 1,
                           s.get("joined_at") or "", s.get("workspace_id") or ""))
        best = ranked[0]
        splan = (subs.get(best["owner_id"]) or {}).get("plan")
        if splan:
            owner = idx.get("_users", {}).get(best["owner_id"]) or {}
            eff, plan_source = splan, "seat"
            sponsor = {"id": best["owner_id"], "kind": "workspace",
                       "label": best.get("workspace") or "their workspace",
                       "email": owner.get("email"), "pending": False}

    # The company the person BELONGS to, independent of billing. `sponsor` only exists when someone
    # ELSE pays, so filtering on it silently excluded the company OWNER from their own company — and
    # a company whose owner has no plan produced no sponsor for anyone, making it untargetable.
    company_label = (company.get("display_name") or domain) if company else None

    seat_summary = None
    if my_seats:
        primary = sorted(my_seats, key=lambda s: (s.get("joined_at") or "", s.get("workspace_id") or ""))[0]
        seat_summary = {"count": len(my_seats), "workspace": primary.get("workspace"),
                        "role": primary.get("role"), "seat_type": primary.get("seat_type")}
    return relationship, eff, plan_source, sponsor, seat_summary, company_label


def _shape_row(u, subs, idx, activity=None):
    uid = u.get("id")
    sub = subs.get(uid) or {}
    act = (activity or {}).get(uid) or {}
    plan_key = sub.get("plan")
    ov = _parse_overrides(sub)
    (relationship, eff_plan, plan_source, sponsor, seat,
     company_label) = _resolve_affiliation(u, subs, idx)
    return {
        "id": uid,
        "email": u.get("email"),
        "name": u.get("name") or (u.get("email") or "").split("@")[0],
        "avatar": u.get("avatar"),
        "status": effective_status(u),
        "raw_status": (u.get("status") or "active"),
        "email_verified": _truthy(u.get("email_verified")),
        "auth_provider": u.get("auth_provider") or ("google" if u.get("google_sub") else "password"),
        "is_admin": _truthy(u.get("is_admin")),
        "admin_role": u.get("admin_role"),
        # `plan` stays the user's OWN subscription plan so nothing downstream changes meaning.
        "plan": plan_key,
        "plan_status": sub.get("status"),
        # …and the resolved view is additive.
        "effective_plan": eff_plan,
        "plan_source": plan_source,          # own | company | seat | None
        "sponsor": sponsor,                  # who pays, when it isn't them
        "relationship": relationship,        # owner | company_owner | seat | company_member | registered
        "seat": seat,                        # {count, workspace, role, seat_type} when they hold one
        "company": company_label,            # who they BELONG to — set for the owner as well
        "workspaces": sorted(idx["member_of"].get(uid) or []),   # every workspace, owned or seated
        "has_discount": bool(ov.get("discount")),
        "has_overrides": bool(ov.get("limits") or ov.get("features")),
        # Suppression for broadcast email. Schemaless on `users` (written by UPDATE, exactly like
        # the admin status fields) so it needs no migration. An opt-out that a filter could override
        # would not be an opt-out, so `resolve_audience` drops these before any operator filter runs.
        "email_opt_out": _truthy(u.get("email_opt_out")),
        "tags": _load_tags(u),
        "workspaces_owned": int(idx["owned"].get(uid, 0)),
        "memberships": int(idx["memberships"].get(uid, 0)),
        "created_at": u.get("created_at"),
        # `last_login_at` stays exactly what it always was — the SIGN-IN moment — so nothing that
        # already reads it changes meaning. The three fields below are the additive, correct answer to
        # "when did this person last use the product" (auth_store.last_active_map).
        "last_login_at": u.get("last_login_at"),
        "last_active_at": act.get("at_iso"),
        "last_active_source": act.get("source"),      # presence | request | login
        "online": bool(act.get("online")),
    }


# `last_login_desc` keeps its key (an existing client, a bookmark and the CSV export all send it) but
# now sorts by the merged last-active — which is what its own UI label, "Last active", always claimed.
def _last_active_key(r):
    return r.get("last_active_at") or r.get("last_login_at") or ""


_SORTS = {
    "created_desc": (lambda r: r.get("created_at") or "", True),
    "created_asc": (lambda r: r.get("created_at") or "", False),
    "last_login_desc": (_last_active_key, True),
    "last_active_desc": (_last_active_key, True),
    "last_active_asc": (_last_active_key, False),
    "name_asc": (lambda r: (r.get("name") or "").lower(), False),
    "email_asc": (lambda r: (r.get("email") or "").lower(), False),
}


def all_user_rows(*, with_meta=False):
    """Every account, fully resolved (plan sponsor, relationship, seat). The shared base for the
    user list, the CSV export, and the broadcast-email audience — so all three agree.

    `with_meta` also returns whether the read hit `LIST_CAP`. That matters for the broadcast
    audience: the cap has no ORDER BY, so above it this returns an ARBITRARY subset, and a campaign
    built on it would quietly mail some accounts and not others with nothing on screen to say so.
    """
    users = db.aq("SELECT FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    subs = _subs_map()
    idx = _affiliation_index()
    idx["_users"] = {u.get("id"): u for u in users if u.get("id")}
    # One merged activity read for the whole listing (two queries total, not two per row).
    activity = auth_store.last_active_map(users)
    rows = [_shape_row(u, subs, idx, activity) for u in users]
    if not with_meta:
        return rows
    return rows, {"truncated": len(users) >= LIST_CAP, "cap": LIST_CAP}


def list_users(*, q=None, status=None, plan=None, role=None, admins_only=False,
               relationship=None, sort="created_desc", page=1, page_size=25):
    rows = all_user_rows()

    term = (q or "").strip().lower()
    if term:
        rows = [r for r in rows if term in (r["email"] or "").lower()
                or term in (r["name"] or "").lower() or term == (r["id"] or "")]
    if status and status != "all":
        rows = [r for r in rows if r["status"] == status]
    if plan and plan != "all":
        # Filters the EFFECTIVE plan, not the raw subscription row: filtering "growth" must include
        # the seats and company members that growth actually covers, or the filter answers a
        # question nobody asked. "none" therefore means no plan from ANY source.
        if plan == "none":
            rows = [r for r in rows if not r["effective_plan"]]
        else:
            rows = [r for r in rows if r["effective_plan"] == plan]
    if role and role != "all":
        # filter by the user's TOP workspace role would need a join; instead expose admin_role filter
        rows = [r for r in rows if r.get("admin_role") == role]
    if relationship and relationship != "all":
        # 'owner' covers company_owner — an owner is an owner.
        rows = [r for r in rows if r.get("relationship") == relationship
                or (relationship == "owner" and r.get("relationship") == "company_owner")]
    if admins_only:
        rows = [r for r in rows if r["is_admin"]]

    keyfn, rev = _SORTS.get(sort, _SORTS["created_desc"])
    rows.sort(key=keyfn, reverse=rev)

    total = len(rows)
    # Free: every row is already in hand, so the live count costs no extra read. It counts the whole
    # FILTERED set, not the visible page — "3 online now" on page 1 of 40 would be a lie.
    online_now = sum(1 for r in rows if r.get("online"))
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 25), 200))
    start = (page - 1) * page_size
    page_rows = rows[start:start + page_size]
    return {
        "rows": page_rows, "total": total, "page": page, "page_size": page_size,
        "total_pages": max(1, (total + page_size - 1) // page_size),
        "has_more": start + page_size < total,
        "online_now": online_now,
    }


def status_counts():
    users = db.aq("SELECT FROM users LIMIT :cap", {"cap": LIST_CAP}) or []
    counts = {"all": 0, "active": 0, "suspended": 0, "banned": 0, "admins": 0}
    for u in users:
        counts["all"] += 1
        counts[effective_status(u)] = counts.get(effective_status(u), 0) + 1
        # _truthy, not bool(): `users.is_admin` is stored as the STRING 'true', so bool('false')
        # would be True and this chip would disagree with the admins-only list it labels.
        if _truthy(u.get("is_admin")):
            counts["admins"] += 1
    return counts


# ── CSV export ───────────────────────────────────────────────────────────────
def export_users_csv(*, q=None, status=None, plan=None, role=None, admins_only=False,
                     relationship=None, sort="created_desc"):
    """Return a CSV string of the filtered users (every matching row, not just one page)."""
    data = list_users(q=q, status=status, plan=plan, role=role, admins_only=admins_only,
                      relationship=relationship, sort=sort, page=1, page_size=LIST_CAP)
    buf = io.StringIO()
    writer = csv.writer(buf)
    # New columns are APPENDED, never inserted — a saved import mapping keyed on column position
    # keeps working. `last_login_at` still means sign-in; `last_active_at` is the merged truth.
    writer.writerow(["id", "name", "email", "status", "relationship", "plan", "effective_plan",
                     "plan_source", "sponsor", "seat_workspace", "seat_type", "email_verified",
                     "is_admin", "admin_role", "workspaces_owned", "memberships", "tags",
                     "created_at", "last_login_at",
                     "last_active_at", "last_active_source", "online_now"])
    for r in data["rows"]:
        sponsor, seat = r.get("sponsor") or {}, r.get("seat") or {}
        writer.writerow([
            r.get("id"), r.get("name"), r.get("email"), r.get("status"), r.get("relationship"),
            r.get("plan") or "", r.get("effective_plan") or "", r.get("plan_source") or "",
            sponsor.get("label") or "", seat.get("workspace") or "", seat.get("seat_type") or "",
            r.get("email_verified"), r.get("is_admin"), r.get("admin_role") or "",
            r.get("workspaces_owned"), r.get("memberships"),
            ";".join(r.get("tags") or []), r.get("created_at") or "", r.get("last_login_at") or "",
            r.get("last_active_at") or "", r.get("last_active_source") or "", bool(r.get("online")),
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

    activity = auth_store.last_active_for(user_id, user_row=u)

    sessions = []
    for s in auth_store.list_user_sessions(user_id):
        # No "current" flag here — this is an admin viewing ANOTHER user, so none of these is the
        # admin's own session. (A misleading always-true flag was removed.)
        sessions.append({"id": s.get("id"), "ip": s.get("ip"), "ua": s.get("ua"),
                         "created_at": s.get("created_at"),
                         # per-device activity: which of their sessions is the live one
                         "last_seen_at": auth_store.epoch_to_iso(auth_store.to_epoch(s.get("last_seen_at"))),
                         "is_impersonation": bool(s.get("is_impersonation"))})
    sessions.sort(key=lambda s: (s.get("last_seen_at") or s.get("created_at") or ""), reverse=True)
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
            "last_active_at": activity.get("at_iso"),
            "last_active_source": activity.get("source"),
            "online": bool(activity.get("online")),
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

    member_activity = auth_store.last_active_map(
        [users_by_id.get(m.get("id")) or {"id": m.get("id")} for m in (view.get("members") or [])])
    members = []
    for m in (view.get("members") or []):
        u = users_by_id.get(m.get("id")) or {}
        msub = subs.get(m.get("id")) or {}
        act = member_activity.get(m.get("id")) or {}
        members.append({
            **m,
            "status": effective_status(u) if u else None,
            "last_login_at": u.get("last_login_at"),
            "last_active_at": act.get("at_iso"),
            "last_active_source": act.get("source"),
            "online": bool(act.get("online")),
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
    # Staff mostly live in THIS back-office, which never mounts the product's presence heartbeat — so
    # for an admin the session request-stamp is usually the only signal that isn't their sign-in date.
    activity = auth_store.last_active_map(rows)
    out = []
    for r in rows:
        act = activity.get(r.get("id")) or {}
        out.append({"id": r.get("id"), "email": r.get("email"),
                    "name": r.get("name") or (r.get("email") or "").split("@")[0],
                    "admin_role": r.get("admin_role") or "support", "avatar": r.get("avatar"),
                    "last_login_at": r.get("last_login_at"),
                    "last_active_at": act.get("at_iso"),
                    "last_active_source": act.get("source"),
                    "online": bool(act.get("online")),
                    "status": effective_status(r)})
    out.sort(key=lambda a: (a.get("last_active_at") or a.get("last_login_at") or ""), reverse=True)
    return out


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


# ── broadcast email: audience, campaigns, receipts ───────────────────────────
# The audience is resolved from the SAME `all_user_rows()` the Users table renders, so what an
# operator sees in the table is exactly who receives the mail. Every filter below is computed from
# the maps that listing already builds — nothing here issues a per-user query.

# Hard ceiling on one campaign. This is a spam cannon pointed from an SPF/DKIM-aligned domain; a
# bug or a mis-set filter must have a bound that is not "everyone, forever".
MAX_CAMPAIGN_RECIPIENTS = int(os.environ.get("ADMIN_EMAIL_MAX_RECIPIENTS", "5000"))


def _days_since(iso):
    if not iso:
        return None
    try:
        s = str(iso).replace("Z", "").split(".")[0]
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - dt).total_seconds() / 86400.0
    except Exception:
        return None


def _last_active_map(rows=None):
    """user_id → days since they last USED the product (not since they last signed in).

    `users.last_login_at` is NOT last-active: it is written only at login and sessions are long
    lived, so a daily user can carry a month-old value. Targeting "dormant" on it would email active
    customers. The merged signal (`auth_store.last_active_map`: presence heartbeat ∪ authenticated
    request ∪ sign-in) is the real answer, and the shaped rows already carry it as `last_active_at` —
    so pass them in and this costs nothing. Reading it here rather than re-deriving keeps the
    dormancy filter and the People table's "Last active" column showing the SAME fact; they used to
    disagree, which is how "inactive for 30 days" could include someone who was in the app that hour.
    """
    if rows is None:
        rows = [{"id": uid, "last_active_at": a.get("at_iso")}
                for uid, a in auth_store.last_active_map().items()]
    now = time.time()
    out = {}
    for r in rows:
        uid = r.get("id")
        at = auth_store.to_epoch(r.get("last_active_at") or r.get("last_login_at"))
        if uid and at:
            out[uid] = max(0.0, (now - at) / 86400.0)
    return out


def _bypass_emails():
    """Accounts made `internal` by env alone — they hold NO subscription row, so a DB-only
    plan=='internal' exclusion would let staff/test accounts into a customer blast."""
    raw = os.environ.get("BILLING_BYPASS_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


AUDIENCE_FILTERS = [
    {"key": "plans", "label": "Plan", "type": "multi",
     "help": "The plan that actually covers the account — a seat counts under the plan that pays for it."},
    {"key": "relationships", "label": "How they access", "type": "multi",
     "help": "Workspace owners, seats on someone else's workspace, company members, or people who never joined one."},
    {"key": "statuses", "label": "Account status", "type": "multi"},
    {"key": "verified", "label": "Email verification", "type": "choice"},
    {"key": "paying", "label": "Commercial state", "type": "choice",
     "help": "PROXY: there is no payment record in this system — plan selection is not wired to a "
             "payment provider. 'Paying' means assigned to a billable tier with a fee above zero."},
    {"key": "companies", "label": "Company", "type": "multi"},
    {"key": "workspaces", "label": "Workspace", "type": "multi"},
    {"key": "providers", "label": "Sign-in method", "type": "multi"},
    {"key": "tags", "label": "Tag", "type": "multi"},
    {"key": "signed_up_within_days", "label": "Signed up within", "type": "number"},
    {"key": "inactive_for_days", "label": "Inactive for at least", "type": "number"},
    {"key": "never_logged_in", "label": "Never signed in", "type": "bool"},
    {"key": "include_admins", "label": "Include platform admins", "type": "bool"},
    {"key": "include_unverified", "label": "Include unverified addresses", "type": "bool"},
]


def audience_options():
    """Everything the recipient picker needs to render — derived from live data, never hardcoded."""
    rows = all_user_rows()
    plans, comps, wss, tags, provs = {}, {}, {}, {}, {}
    for r in rows:
        p = r.get("effective_plan") or "none"
        plans[p] = plans.get(p, 0) + 1
        if r.get("company"):
            comps[r["company"]] = comps.get(r["company"], 0) + 1
        for wname in (r.get("workspaces") or []):
            wss[wname] = wss.get(wname, 0) + 1
        for t in (r.get("tags") or []):
            tags[t] = tags.get(t, 0) + 1
        for prov in _providers_of(r):
            provs[prov] = provs.get(prov, 0) + 1
    def _opts(d):
        return [{"value": k, "count": v} for k, v in sorted(d.items(), key=lambda kv: (-kv[1], kv[0]))]
    return {
        "filters": AUDIENCE_FILTERS,
        "plans": _opts(plans),
        "relationships": _opts(_count_by(rows, "relationship")),
        "statuses": _opts(_count_by(rows, "status")),
        "companies": _opts(comps),
        "workspaces": _opts(wss),
        "tags": _opts(tags),
        "providers": _opts(provs),
        "total_accounts": len(rows),
        "max_recipients": MAX_CAMPAIGN_RECIPIENTS,
    }


def _count_by(rows, key):
    out = {}
    for r in rows:
        v = r.get(key) or "unknown"
        out[v] = out.get(v, 0) + 1
    return out


def _providers_of(row):
    """`auth_provider` is a COMMA-JOINED MULTI-VALUE string ('password,google') — an equality test
    silently drops every account that linked Google to an existing password login."""
    raw = (row.get("auth_provider") or "").lower()
    found = [p for p in ("google", "password") if p in raw]
    return found or (["password"] if raw else [])


def _is_paying(row):
    """PROXY, not ground truth — see AUDIENCE_FILTERS. Mirrors how the platform's own metrics
    already define a paying account: on a billable tier whose fee is above zero."""
    plan_key = row.get("effective_plan")
    if not plan_key:
        return False
    plan = effective_plan(plan_key) or {}
    if plan.get("internal") or plan_key == "internal":
        return False
    try:
        return float(plan.get("platform_fee") or 0) > 0
    except (TypeError, ValueError):
        return False


def resolve_audience(filters=None, *, cap=None):
    """Filters → (recipients, stats). A recipient is {id, email, name, plan, relationship}.

    Two exclusions are applied ALWAYS, before anything the operator chose:
      * a suppressed (opted-out) address — an opt-out that a filter can override is not an opt-out;
      * an address with no plausible mailbox.
    Two more are on by default and must be turned OFF explicitly, because getting them wrong is
    expensive rather than merely wrong: unverified addresses (anyone can register any address, so
    mailing them means mailing strangers who never asked) and platform admins/internal accounts.
    """
    f = dict(filters or {})
    rows, meta = all_user_rows(with_meta=True)
    presence = _last_active_map(rows)
    bypass = _bypass_emails()
    stats = {"total_accounts": len(rows), "excluded": {}}
    if meta["truncated"]:
        # Say it loudly. Silently mailing an arbitrary 5,000 of 6,200 accounts is the worst possible
        # outcome here — it looks like a completed campaign.
        stats["source_truncated"] = meta["cap"]

    def drop(reason, n=1):
        stats["excluded"][reason] = stats["excluded"].get(reason, 0) + n

    # TWO WAYS TO CHOOSE AN AUDIENCE, and they need different rules.
    #
    #   'filter' — describe a segment. The defaults are protective (skip unverified, skip admins,
    #              active only) because the operator has not looked at the individuals.
    #   'pick'   — the operator ticked specific people in a table where each row's state was visible.
    #              Silently dropping someone they explicitly selected would be worse than sending:
    #              they would believe the mail went out. So a pick overrides the protective defaults.
    #
    # ONE RULE SURVIVES BOTH: an opt-out. A suppression a UI toggle can override is not a suppression,
    # and it is the one exclusion with legal weight rather than editorial judgement.
    picked = [str(x) for x in (f.get("user_ids") or []) if x]
    pick_mode = bool(picked) and (f.get("mode") == "pick" or not f.get("mode"))
    if pick_mode:
        want = set(picked)
        out, blocked = [], {}
        by_id = {r["id"]: r for r in rows}
        for uid in picked:
            r = by_id.get(uid)
            if not r:
                blocked["not_found"] = blocked.get("not_found", 0) + 1
                continue
            email = (r.get("email") or "").strip()
            if not email or "@" not in email:
                blocked["no_email"] = blocked.get("no_email", 0) + 1
                continue
            if r.get("email_opt_out"):
                blocked["opted_out"] = blocked.get("opted_out", 0) + 1
                continue
            out.append({"id": r["id"], "email": email, "name": r.get("name") or "",
                        "plan": r.get("effective_plan"), "relationship": r.get("relationship"),
                        "company": r.get("company") or ""})
        out.sort(key=lambda r: r["email"].lower())
        stats.update({"mode": "pick", "selected": len(picked), "excluded": blocked,
                      "matched": len(out), "recipients": len(out)})
        limit = int(cap or MAX_CAMPAIGN_RECIPIENTS)
        if len(out) > limit:
            stats["capped_at"] = limit
            out = out[:limit]
            stats["recipients"] = len(out)
        return out, stats

    stats["mode"] = "filter"
    out = []
    for r in rows:
        email = (r.get("email") or "").strip()
        if not email or "@" not in email:
            drop("no_email"); continue
        if r.get("email_opt_out"):
            drop("opted_out"); continue
        if not f.get("include_unverified") and not r.get("email_verified"):
            drop("unverified"); continue
        if not f.get("include_admins") and (r.get("is_admin") or email.lower() in bypass):
            drop("admin_or_internal"); continue

        if f.get("statuses") and r.get("status") not in f["statuses"]:
            continue
        elif not f.get("statuses") and r.get("status") != "active":
            # Default to active accounts: a banned or suspended account is one we have deliberately
            # cut off, and a marketing email to them is at best confusing.
            drop("not_active"); continue
        if f.get("plans") and (r.get("effective_plan") or "none") not in f["plans"]:
            continue
        if f.get("relationships"):
            # EXACT match, deliberately unlike `list_users`. There, the dropdown offers a single
            # "Workspace owners" entry so 'owner' has to cover 'company_owner' too. Here the picker
            # lists both as separate rows with their own counts, so merging them would make a facet
            # labelled "12" resolve to 19 — the operator would be confirming a number that does not
            # match anything on screen.
            if r.get("relationship") not in set(f["relationships"]):
                continue
        if f.get("verified") in ("yes", "no"):
            if bool(r.get("email_verified")) != (f["verified"] == "yes"):
                continue
        if f.get("paying") in ("paying", "free"):
            if _is_paying(r) != (f["paying"] == "paying"):
                continue
        if f.get("companies"):
            # `company`, not `sponsor.label`: the sponsor only exists when someone else pays, so
            # matching on it dropped the company owner from their own company.
            if r.get("company") not in f["companies"]:
                continue
        if f.get("workspaces"):
            # Every workspace they are in, owned OR seated — an owner is a member of their own
            # workspace and must be reachable by a "send to this workspace" filter.
            if not (set(r.get("workspaces") or []) & set(f["workspaces"])):
                continue
        if f.get("providers"):
            if not (set(_providers_of(r)) & set(f["providers"])):
                continue
        if f.get("tags"):
            if not (set(r.get("tags") or []) & set(f["tags"])):
                continue
        if f.get("signed_up_within_days"):
            d = _days_since(r.get("created_at"))
            if d is None or d > float(f["signed_up_within_days"]):
                continue
        if f.get("never_logged_in") and r.get("last_login_at"):
            continue
        if f.get("inactive_for_days"):
            d = presence.get(r["id"], _days_since(r.get("last_login_at")))
            if d is None or d < float(f["inactive_for_days"]):
                continue
        out.append({"id": r["id"], "email": email, "name": r.get("name") or "",
                    "plan": r.get("effective_plan"), "relationship": r.get("relationship"),
                    "company": r.get("company") or ""})

    out.sort(key=lambda r: r["email"].lower())          # deterministic order → resumable sends
    limit = int(cap or MAX_CAMPAIGN_RECIPIENTS)
    stats["matched"] = len(out)
    if len(out) > limit:
        # Never silently truncate — the operator is told, in the number they act on.
        stats["capped_at"] = limit
        out = out[:limit]
    stats["recipients"] = len(out)
    return out, stats


# ── campaigns ────────────────────────────────────────────────────────────────
def create_campaign(*, subject, heading, body, sender_key, sender_address, audience,
                    recipients_total, actor=None, button_label=None, button_url=None,
                    template_id=None):
    cid = _uuid()
    db.ac(
        "INSERT INTO email_campaigns SET id=:id, subject=:subj, heading=:hd, body=:bdy, "
        "sender_key=:sk, sender_address=:sa, btn_label=:bl, btn_url=:bu, audience_json=:aud, "
        "template_id=:tpl, "
        "recipients_total=:n, sent_count=0, failed_count=0, campaign_state='queued', "
        "actor_id=:act, actor_name=:actn, created_at=:ts, seq=:seq",
        {"id": cid, "subj": (subject or "")[:200], "hd": (heading or "")[:200],
         "bdy": (body or "")[:20000], "sk": sender_key or "", "sa": sender_address or "",
         "bl": (button_label or "")[:60], "bu": (button_url or "")[:500],
         "tpl": template_id or "",
         "aud": json.dumps(audience or {}), "n": int(recipients_total or 0),
         "act": (actor or {}).get("id") or "", "actn": (actor or {}).get("name") or "admin",
         "ts": _now_iso(), "seq": int(time.time() * 1_000_000)})
    return cid


def set_campaign_state(cid, state, **counts):
    """`campaign_state`, not `status` — and never `before`/`after`/`ok`/`name`/`desc`: those
    misparse as ArcadeDB SET columns and the failure looks like a syntax error, not a naming one."""
    sets = ["campaign_state=:st"]
    params = {"st": state, "id": cid}
    for col, param in (("sent_count", "sc"), ("failed_count", "fc"),
                       ("recipients_total", "rt")):
        if col in counts and counts[col] is not None:
            sets.append(f"{col}=:{param}")
            params[param] = int(counts[col])
    if state in ("sending",):
        sets.append("started_at=:sat"); params["sat"] = _now_iso()
    if state in ("sent", "failed", "stopped"):
        sets.append("finished_at=:fat"); params["fat"] = _now_iso()
    db.ac(f"UPDATE email_campaigns SET {', '.join(sets)} WHERE id=:id", params)


def record_send(cid, user_id, email, state, error=None):
    """One receipt per (campaign, recipient) — a later attempt REPLACES the earlier one.

    DELETE-then-INSERT because ArcadeDB's UPSERT needs a unique index and this project does not add
    one here. Replacing rather than appending keeps `campaign_outcome` a straight count instead of a
    per-recipient reduction, and means a retried failure that finally succeeds reads as delivered.
    """
    db.ac("DELETE FROM email_sends WHERE campaign_id=:cid AND user_id=:uid",
          {"cid": cid, "uid": user_id or ""})
    db.ac("INSERT INTO email_sends SET id=:id, campaign_id=:cid, user_id=:uid, email=:em, "
          "send_state=:st, err=:er, ts=:ts",
          {"id": _uuid(), "cid": cid, "uid": user_id or "", "em": email or "",
           "st": state, "er": (error or "")[:80], "ts": _now_iso()})


def already_sent_ids(cid, *, delivered_only=False):
    """Recipients to SKIP on a (re)run — the idempotency key.

    `admin/broadcast.py` gets this free from the inbox's dedup_key; email has no equivalent, so a
    crash (or the dev server reloading mid-fan-out) would otherwise re-mail everyone already
    delivered on the next run.

    Two modes, and the difference is the whole point of a resume:
      * default — skip anyone ATTEMPTED. Correct for an automatic re-entry: a permanent rejection
        must not be hammered.
      * delivered_only — skip only those actually DELIVERED, so an operator who fixed the transport
        and pressed Resume genuinely retries the failures. Never re-mails a success.
    """
    sql = "SELECT user_id FROM email_sends WHERE campaign_id=:c"
    if delivered_only:
        sql += " AND send_state='sent'"
    rows = db.aq(sql, {"c": cid}) or []
    return {r.get("user_id") for r in rows if r.get("user_id")}


def _campaign_row(r):
    try:
        aud = json.loads(r.get("audience_json") or "{}")
    except Exception:
        aud = {}
    return {"id": r.get("id"), "subject": r.get("subject"), "heading": r.get("heading"),
            "body": r.get("body"), "sender_key": r.get("sender_key"),
            "sender_address": r.get("sender_address"),
            "button_label": r.get("btn_label") or "", "button_url": r.get("btn_url") or "",
            "template_id": r.get("template_id") or "",
            "audience": aud, "recipients_total": int(r.get("recipients_total") or 0),
            "sent": int(r.get("sent_count") or 0), "failed": int(r.get("failed_count") or 0),
            "state": r.get("campaign_state") or "queued", "actor": r.get("actor_name"),
            "created_at": r.get("created_at"), "started_at": r.get("started_at"),
            "finished_at": r.get("finished_at")}


def list_campaigns(*, page=1, page_size=25):
    rows = db.aq("SELECT FROM email_campaigns ORDER BY seq DESC LIMIT 500") or []
    items = [_campaign_row(r) for r in rows]
    total = len(items)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 25), 200))
    start = (page - 1) * page_size
    return {"rows": items[start:start + page_size], "total": total, "page": page,
            "page_size": page_size, "total_pages": max(1, (total + page_size - 1) // page_size),
            "has_more": start + page_size < total}


RECEIPTS_PAGE = 2000


def campaign_outcome(cid):
    """(attempted, delivered, failed) from the RECEIPTS — the ground truth, not the counters.

    The counters on the campaign row are written every 25 recipients and at the end, so a process
    that dies mid-send leaves them stale. Anything that decides whether a campaign is finished must
    read the receipts.
    """
    rows = db.aq("SELECT send_state FROM email_sends WHERE campaign_id=:c", {"c": cid}) or []
    delivered = sum(1 for r in rows if r.get("send_state") == "sent")
    return len(rows), delivered, len(rows) - delivered


def campaign_detail(cid):
    rows = db.aq("SELECT FROM email_campaigns WHERE id=:c LIMIT 1", {"c": cid}) or []
    if not rows:
        return None
    out = _campaign_row(rows[0])
    sends = db.aq("SELECT FROM email_sends WHERE campaign_id=:c LIMIT :n",
                  {"c": cid, "n": RECEIPTS_PAGE}) or []
    out["sends"] = sorted(
        [{"email": s.get("email"), "state": s.get("send_state"),
          "error": s.get("err") or "", "ts": s.get("ts")} for s in sends],
        key=lambda s: s.get("ts") or "")
    # The receipt list is bounded, and the bound has no ORDER BY — so above it the shown rows are an
    # arbitrary subset. Report the REAL totals separately rather than letting the UI render
    # len(sends) as if it were the count (that would read as "only 2000 were attempted").
    attempted, delivered, failed = campaign_outcome(cid)
    out["receipts"] = {"attempted": attempted, "delivered": delivered, "failed": failed,
                       "shown": len(out["sends"]),
                       "capped": attempted > len(out["sends"])}
    return out


def list_recipients(*, filters=None, q=None, page=1, page_size=50):
    """The candidate table behind the recipient picker.

    Returns EVERY account that matches the current filters — not just those that would be mailed —
    each carrying `mailable` and, when it is not, `blocked`. Showing a blocked row rather than
    hiding it is the point: an operator who cannot find someone they expected needs to see *why*
    (opted out / no address), otherwise the picker looks broken and they go hunting in the DB.

    `all_ids` is the full matching id set, so "select everything that matches" does not require the
    browser to page through the whole platform.
    """
    f = dict(filters or {})
    rows = all_user_rows()
    presence = _last_active_map(rows)
    bypass = _bypass_emails()

    term = (q or "").strip().lower()
    out = []
    for r in rows:
        if term and term not in (r.get("email") or "").lower() \
                and term not in (r.get("name") or "").lower() and term != r.get("id"):
            continue
        if f.get("statuses") and r.get("status") not in f["statuses"]:
            continue
        if f.get("plans") and (r.get("effective_plan") or "none") not in f["plans"]:
            continue
        if f.get("relationships") and r.get("relationship") not in set(f["relationships"]):
            continue
        if f.get("companies") and r.get("company") not in f["companies"]:
            continue
        if f.get("workspaces") and not (set(r.get("workspaces") or []) & set(f["workspaces"])):
            continue
        if f.get("providers") and not (set(_providers_of(r)) & set(f["providers"])):
            continue
        if f.get("tags") and not (set(r.get("tags") or []) & set(f["tags"])):
            continue
        if f.get("verified") in ("yes", "no") and bool(r.get("email_verified")) != (f["verified"] == "yes"):
            continue
        if f.get("paying") in ("paying", "free") and _is_paying(r) != (f["paying"] == "paying"):
            continue
        if f.get("signed_up_within_days"):
            d = _days_since(r.get("created_at"))
            if d is None or d > float(f["signed_up_within_days"]):
                continue
        if f.get("never_logged_in") and r.get("last_login_at"):
            continue
        if f.get("inactive_for_days"):
            d = presence.get(r["id"], _days_since(r.get("last_login_at")))
            if d is None or d < float(f["inactive_for_days"]):
                continue

        email = (r.get("email") or "").strip()
        blocked = None
        if not email or "@" not in email:
            blocked = "no email address"
        elif r.get("email_opt_out"):
            blocked = "unsubscribed"
        out.append({
            "id": r["id"], "email": email, "name": r.get("name") or "",
            "avatar": r.get("avatar"), "status": r.get("status"),
            "plan": r.get("effective_plan"), "plan_source": r.get("plan_source"),
            "relationship": r.get("relationship"), "company": r.get("company"),
            "email_verified": bool(r.get("email_verified")),
            "is_admin": bool(r.get("is_admin")),
            "last_login_at": r.get("last_login_at"), "created_at": r.get("created_at"),
            "mailable": blocked is None, "blocked": blocked,
        })

    out.sort(key=lambda x: (x["email"] or "").lower())
    total = len(out)
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 50), 200))
    start = (page - 1) * page_size
    return {
        "rows": out[start:start + page_size], "total": total,
        "mailable_total": sum(1 for x in out if x["mailable"]),
        # Every matching MAILABLE id, so "select all matching" is one click and not a paging exercise.
        "all_ids": [x["id"] for x in out if x["mailable"]],
        "page": page, "page_size": page_size,
        "total_pages": max(1, (total + page_size - 1) // page_size),
        "has_more": start + page_size < total,
    }


# ── saved custom HTML templates ──────────────────────────────────────────────
def save_template(*, template_id=None, name, subject, html, actor=None):
    """Create or update a pasted HTML template. Returns the stored row.

    The HTML is scrubbed on the way IN, not on the way out: an operator should see, at save time,
    exactly what will be sent, and a template that was cleaned once should not be re-cleaned (and
    possibly re-reported) on every send.
    """
    from . import email_html
    report = email_html.inspect(html)
    tid = str(template_id or "").strip() or _uuid()
    exists = db.aq("SELECT id FROM email_templates WHERE id=:i LIMIT 1", {"i": tid}) or []
    params = {"id": tid, "nm": (name or "Untitled")[:120], "subj": (subject or "")[:200],
              "html": report["html"][:email_html.MAX_HTML], "ts": _now_iso(),
              "act": (actor or {}).get("id") or "", "actn": (actor or {}).get("name") or "admin"}
    if exists:
        db.ac("UPDATE email_templates SET tpl_name=:nm, subject=:subj, html=:html, "
              "updated_at=:ts, actor_name=:actn WHERE id=:id", params)
    else:
        params["seq"] = int(time.time() * 1_000_000)
        db.ac("INSERT INTO email_templates SET id=:id, tpl_name=:nm, subject=:subj, html=:html, "
              "created_at=:ts, updated_at=:ts, actor_id=:act, actor_name=:actn, seq=:seq", params)
    out = get_template(tid)
    if out:
        out["report"] = report
    return out


def _template_row(r):
    return {"id": r.get("id"), "name": r.get("tpl_name"), "subject": r.get("subject") or "",
            "html": r.get("html") or "", "actor": r.get("actor_name"),
            "created_at": r.get("created_at"), "updated_at": r.get("updated_at")}


def get_template(tid):
    rows = db.aq("SELECT FROM email_templates WHERE id=:i LIMIT 1", {"i": tid}) or []
    return _template_row(rows[0]) if rows else None


def list_templates():
    rows = db.aq("SELECT FROM email_templates ORDER BY seq DESC LIMIT 500") or []
    out = []
    for r in rows:
        t = _template_row(r)
        t["bytes"] = len((t["html"] or "").encode("utf-8"))
        out.append(t)
    return out


def delete_template(tid):
    db.ac("DELETE FROM email_templates WHERE id=:i", {"i": tid})
    return True
