"""The entitlements layer — the READ side every enforcement point calls.

Resolves an account → its plan (with the testing/bypass short-circuit), computes live usage, and
answers the hard-limit checks. Everything is fail-closed: when billing is ON and a limit is hit, the
check returns (False, reason); the route turns that into a 403.
"""
import os
import threading
import time

from auth import store as auth_store
from . import plans, store as bstore

# How long a DISPLAY usage snapshot may be reused. Usage is the most expensive thing the session
# payload computes — account_storage_bytes runs a full `sum(size_bytes)` scan in EVERY workspace
# the account owns (measured at ~250ms for one, and it grows with both file count and workspace
# count), plus the credit-ledger sum (~144ms) and three usage_events aggregates. All of that sat on
# the boot loading screen's critical path.
#
# It is safe to reuse ONLY because these numbers are display-side. Every hard limit
# (check_can_create_workspace / check_can_add_seat / can_use_chat) counts live through bstore on
# each call and never reads usage_for, so nothing here can let an account exceed a quota. The Plan
# & usage pane passes fresh=True and always recomputes, so the one screen that shows these numbers
# prominently is never stale. Set BILLING_USAGE_TTL=0 to disable.
_USAGE_TTL = float(os.environ.get("BILLING_USAGE_TTL", "45"))
_usage_cache = {}          # account_id -> (expires_at, usage dict)
_usage_lock = threading.Lock()


def invalidate_usage(account_id=None):
    """Drop a cached usage snapshot (or all of them) — call after a write that visibly changes it."""
    with _usage_lock:
        if account_id is None:
            _usage_cache.clear()
        else:
            _usage_cache.pop(account_id, None)


def billing_enabled():
    """Default ON (we're testing feature limits). Set BILLING_ENABLED=0 to make the app unlimited
    again, byte-identical to pre-billing behavior."""
    return os.environ.get("BILLING_ENABLED", "1") == "1"


def _bypass_emails():
    raw = os.environ.get("BILLING_BYPASS_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def _resolve_user(user_or_id):
    if isinstance(user_or_id, dict):
        return user_or_id
    return auth_store.get_user_by_id(user_or_id)


def company_state_for(user_or_id):
    """The server-authoritative account relationship for an individual or company user."""
    user = _resolve_user(user_or_id)
    return auth_store.company_account_state(user)


def account_id_for(user_or_id):
    """Return the billing account id: company owner for a corporate domain, self otherwise."""
    user = _resolve_user(user_or_id) or {}
    state = company_state_for(user)
    return state.get("billing_owner_id") or user.get("id")


def _billing_principal(user_or_id):
    account_id = account_id_for(user_or_id)
    return auth_store.get_user_by_id(account_id) if account_id else None


def is_bypass(user):
    """True for a testing/internal account — every limit waived, never metered/charged.

    Two server-controlled paths, neither user-settable:
      • BILLING_BYPASS_EMAILS — but ONLY for a VERIFIED email. Signup creates accounts unverified
        and never proves email ownership, so without this check an attacker who guessed a bypass
        email could register it and inherit unlimited access. Verified = the email was proven (Google
        sign-in, or the email-change confirm flow).
      • subscription.plan == 'internal' — set by an admin / the grant-internal script (unguessable).
    """
    user = _billing_principal(user) or {}
    email = (user.get("email") or "").strip().lower()
    if email and email in _bypass_emails() and user.get("email_verified"):
        return True
    sub = bstore.get_subscription(user.get("id")) if user.get("id") else None
    return bool(sub and sub.get("plan") == "internal")


import json as _json


class _EffectivePlan:
    """A plan whose limits/economics/features reflect the admin's GLOBAL catalog edits
    (plan_overrides) AND this account's PER-ACCOUNT overrides (subscriptions.overrides.limits /
    .features). Exposes the same attribute surface as billing.plans.Plan (attr access falls through
    to the merged dict), so every existing check (`plan.max_seats`, `plan.scraping`, …) just works."""

    def __init__(self, merged):
        self._d = merged

    def __getattr__(self, k):           # only called when normal lookup misses
        return self._d.get(k)

    def to_public(self):
        return dict(self._d)

    def limit(self, key):
        return self._d.get(key)


def _account_overrides(user_id):
    sub = bstore.get_subscription(user_id)
    raw = (sub or {}).get("overrides")
    if not raw:
        return {}
    try:
        return _json.loads(raw) if isinstance(raw, str) else (raw or {})
    except Exception:
        return {}


def _global_plan_dict(key):
    """The plan's public dict with any GLOBAL admin catalog edits merged in (lazy — admin is optional)."""
    base_plan = plans.get(key)
    if base_plan is None:
        return None
    try:
        from admin import store as _admin_store
        eff = _admin_store.effective_plan(key)
        if eff:
            return dict(eff)
    except Exception:
        pass
    return base_plan.to_public()


def _apply_account_overrides(merged, overrides):
    lim = (overrides or {}).get("limits") or {}
    for k in ("max_workspaces", "max_seats", "signals_per_day", "storage_included_gb"):
        if k in lim:
            merged[k] = lim[k]
    feat = (overrides or {}).get("features") or {}
    if "scraping" in feat:
        merged["scraping"] = feat["scraping"]
    for k in ("custom_integrations", "sso"):
        if k in feat:
            merged[k] = bool(feat[k])
    return merged


def plan_for(user_or_id):
    """The account's effective Plan, or None when no plan is chosen yet (→ picker). Bypass accounts
    resolve to the unlimited `internal` plan. The result reflects global catalog edits + per-account
    limit/feature overrides set by an admin."""
    user = _billing_principal(user_or_id)
    if not user:
        return None
    if is_bypass(user):
        return plans.get("internal")
    sub = bstore.get_subscription(user.get("id"))
    if not sub or not sub.get("plan"):
        return None
    merged = _global_plan_dict(sub.get("plan"))
    if merged is None:
        return None
    _apply_account_overrides(merged, _account_overrides(user.get("id")))
    return _EffectivePlan(merged)


def _owns_or_brand_new(user_id):
    """A plan is only needed by someone who OWNS (or is about to create) a workspace. A pure JOINER
    (member of others' workspaces, owns none) rides the owner's plan — they never pick one."""
    state = company_state_for(user_id)
    if state.get("kind") == "company_member":
        return False
    if state.get("kind") == "verification_required":
        return False
    try:
        if bstore.count_owned_workspaces(user_id) > 0:
            return True
        return len(auth_store.list_memberships(user_id)) == 0   # brand-new account → owner flow
    except Exception:
        return True


def check_can_join_workspace(user_id):
    """Return whether an account may create a *new* workspace membership.

    A personal/free-mail account is its own billing principal, so it must hold a plan before it
    can consume a workspace seat—whether that seat came from a secret invite code or a signed email
    invitation.  A verified company member remains an exception: their seat is funded and managed
    by the company's owner, never by a separate employee subscription.  Existing memberships are
    deliberately handled by callers as re-entry, not a new join.
    """
    if not billing_enabled():
        return True, None
    state = company_state_for(user_id)
    if state.get("kind") != "individual":
        return True, None
    if plan_for(user_id) is None:
        return False, "Choose a plan before joining a workspace."
    return True, None




_GB = 1024 ** 3


def account_storage_bytes(user_id):
    """Total virtual storage bytes across EVERY workspace this account owns (each in its own DB). The
    storage registry is metadata-only (no real bytes), so this is the quota-accounting number."""
    try:
        from storage import store as _sstore
    except Exception:
        return 0
    account_id = account_id_for(user_id)
    total = 0
    try:
        for wid in bstore.owned_workspace_ids(account_id):
            ws = auth_store.get_workspace_by_id(wid)
            dbn = (ws or {}).get("db_name")
            if not dbn:
                continue
            try:
                total += _sstore.usage_bytes(target=dbn)
            except Exception:
                pass
    except Exception:
        pass
    return total


# ── live usage ───────────────────────────────────────────────────────────────
def usage_for(user_id, fresh=False):
    """DISPLAY usage for the account. `fresh=True` always recomputes; otherwise a snapshot up to
    BILLING_USAGE_TTL seconds old may be reused (see the note at the top of this module)."""
    account_id = account_id_for(user_id)
    if not fresh and _USAGE_TTL > 0:
        with _usage_lock:
            hit = _usage_cache.get(account_id)
        if hit and hit[0] > time.monotonic():
            return dict(hit[1])
    storage_bytes = account_storage_bytes(account_id)
    out = {
        "workspaces": bstore.count_owned_workspaces(account_id),
        "seats": bstore.count_account_seats(account_id),
        "signals_today": bstore.usage_sum(account_id, "signals"),
        "signals_month": bstore.usage_sum(account_id, "signals", month=bstore.month_prefix()),
        "scrapes_today": bstore.usage_sum(account_id, "scrape"),
        "storage_bytes": storage_bytes,
        "storage_gb": round(storage_bytes / _GB, 3),
    }
    if _USAGE_TTL > 0:
        with _usage_lock:
            _usage_cache[account_id] = (time.monotonic() + _USAGE_TTL, dict(out))
    return out


def _remaining(limit, used):
    if limit is None:
        return None          # unlimited
    return max(0, limit - used)


# ── the hard checks (fail-closed) ────────────────────────────────────────────
def check_can_create_workspace(user_id):
    """(ok, reason). Counts workspaces the account OWNS against plan.max_workspaces."""
    state = company_state_for(user_id)
    if state.get("kind") == "verification_required":
        return False, "Verify your work email before creating your company workspace."
    if state.get("kind") == "company_member":
        return False, "Your company owner manages workspaces and billing. Join with an invite code instead."
    if not billing_enabled():
        return True, None
    account_id = state.get("billing_owner_id") or user_id
    user = auth_store.get_user_by_id(account_id)
    if user and is_bypass(user):
        return True, None
    plan = plan_for(account_id)
    if plan is None:
        return False, "Choose a plan before creating a workspace."
    if plan.max_workspaces is None:
        return True, None
    used = bstore.count_owned_workspaces(account_id)
    if used >= plan.max_workspaces:
        return False, (f"Your {plan.name} plan allows {plan.max_workspaces} "
                       f"workspace{'s' if plan.max_workspaces != 1 else ''}. Upgrade to add more.")
    return True, None


def check_can_add_seat(owner_id):
    """(ok, reason). Checks the WORKSPACE OWNER's seat budget when someone joins."""
    if not billing_enabled():
        return True, None
    account_id = account_id_for(owner_id)
    owner = auth_store.get_user_by_id(account_id)
    if owner and is_bypass(owner):
        return True, None
    plan = plan_for(account_id)
    if plan is None:
        return False, "This workspace isn't on an active plan yet."
    if plan.max_seats is None:
        return True, None
    used = bstore.count_account_seats(account_id)
    if used >= plan.max_seats:
        return False, (f"This workspace is full ({plan.max_seats} "
                       f"seat{'s' if plan.max_seats != 1 else ''} on the {plan.name} plan). "
                       "The owner needs to upgrade to add more members.")
    return True, None


def can_use_chat(user_id, workspace_id):
    """Power seats ($10, 'no chat') can't use the AI chat lanes; chat seats can."""
    if not billing_enabled() or not workspace_id:
        return True
    user = auth_store.get_user_by_id(user_id)
    if user and is_bypass(user):
        return True
    return bstore.get_seat_type(user_id, workspace_id) != "power"




# ── the payload injected into the session (drives the whole UI) ──────────────
def entitlements_payload(user_id, fresh=False):
    """`fresh=True` recomputes the expensive display usage — the Plan & usage pane passes it so the
    one screen that actually shows these numbers is always exact."""
    if not billing_enabled():
        return {"enabled": False}
    user = auth_store.get_user_by_id(user_id)
    state = company_state_for(user)
    account_id = state.get("billing_owner_id") or user_id
    company = state.get("company") or {}
    # A same-domain user who has not verified their mailbox is also a restricted prospective seat:
    # don't expose the company owner's plan/usage before the mailbox proof completes.
    company_member = bool(company and company.get("owner_id") != user_id and
                          state.get("kind") in ("company_member", "verification_required"))
    bypass = bool(user and is_bypass(account_id))
    plan = plan_for(account_id)
    usage = usage_for(account_id, fresh=fresh)
    # A TRIAL plan is a real plan with a real capacity — it just was not bought. The pane needs to
    # know so it can show the limits without quoting a price nobody agreed to.
    _sub = bstore.get_subscription(account_id)
    _trialing = bool(_sub and str(_sub.get("status") or "").lower() == "trialing")
    out = {
        "enabled": True,
        "bypass": bypass,
        "trial": _trialing and not company_member,
        "needs_plan": (plan is None) and not bypass and _owns_or_brand_new(user_id) and not company_member,
        "plan": (plan.to_public() if plan and not company_member else None),
        "usage": (usage if not company_member else None),
        "remaining": None,
        "features": {
            "scraping": (plan.scraping if plan else "payg"),
            "custom_integrations": bool(plan and plan.custom_integrations),
            "sso": bool(plan and plan.sso),
        },
        "company": {
            "kind": state.get("kind") or "individual",
            "domain": state.get("domain"),
            "id": company.get("id"),
            "is_owner": state.get("kind") == "company_owner",
            "requires_email_verification": state.get("kind") == "verification_required",
        },
        # The UI may only offer CREATE to a personal account or the verified corporate owner. This
        # flag is informational; POST /api/workspaces independently enforces the same rule.
        "can_create_workspace": bool((not company_member) and state.get("kind") != "verification_required" and
                                     (bypass or plan is not None)),
    }
    if plan and not company_member:
        out["remaining"] = {
            "workspaces": _remaining(plan.max_workspaces, usage["workspaces"]),
            "seats": _remaining(plan.max_seats, usage["seats"]),
            "signals_today": _remaining(plan.signals_per_day, usage["signals_today"]),
        }
        inc_gb = getattr(plan, "storage_included_gb", None)
        used_gb = usage.get("storage_gb", 0)
        over_gb = max(0.0, used_gb - inc_gb) if inc_gb is not None else 0.0
        out["storage"] = {
            "used_gb": used_gb,
            "used_bytes": usage.get("storage_bytes", 0),
            "included_gb": inc_gb,
            "overage_per_gb": getattr(plan, "storage_overage_per_gb", 0) or 0,
            "over_gb": round(over_gb, 3),
            "overage_cost": round(over_gb * (getattr(plan, "storage_overage_per_gb", 0) or 0), 2),
            "pct": round(min((used_gb / inc_gb * 100.0) if inc_gb else 0, 999), 1),
            "unlimited": inc_gb is None,
        }
    # Surface any admin-granted discount + credit balance so the user's billing pane can show it.
    try:
        ov = _account_overrides(user_id)
        if ov.get("discount"):
            out["discount"] = ov["discount"]
        from admin import store as _admin_store
        bal = _admin_store.credit_balance(user_id)
        if bal:
            out["credits_cents"] = bal
    except Exception:
        pass
    return out
