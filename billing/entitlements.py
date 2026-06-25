"""The entitlements layer — the READ side every enforcement point calls.

Resolves an account → its plan (with the testing/bypass short-circuit), computes live usage, and
answers the hard-limit checks. Everything is fail-closed: when billing is ON and a limit is hit, the
check returns (False, reason); the route turns that into a 403.
"""
import os

from auth import store as auth_store
from . import plans, store as bstore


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


def is_bypass(user):
    """True for a testing/internal account — every limit waived, never metered/charged.

    Two server-controlled paths, neither user-settable:
      • BILLING_BYPASS_EMAILS — but ONLY for a VERIFIED email. Signup creates accounts unverified
        and never proves email ownership, so without this check an attacker who guessed a bypass
        email could register it and inherit unlimited access. Verified = the email was proven (Google
        sign-in, or the email-change confirm flow).
      • subscription.plan == 'internal' — set by an admin / the grant-internal script (unguessable).
    """
    user = _resolve_user(user) or {}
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
    user = _resolve_user(user_or_id)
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
    try:
        if bstore.count_owned_workspaces(user_id) > 0:
            return True
        return len(auth_store.list_memberships(user_id)) == 0   # brand-new account → owner flow
    except Exception:
        return True


def needs_plan_selection(user_or_id):
    """True only when billing is ON, the account isn't bypassed, no plan is chosen, AND the user is an
    owner / brand-new account (a joiner never needs a plan)."""
    if not billing_enabled():
        return False
    user = _resolve_user(user_or_id)
    if not user or is_bypass(user):
        return False
    return plan_for(user) is None and _owns_or_brand_new(user.get("id"))


_GB = 1024 ** 3


def account_storage_bytes(user_id):
    """Total virtual storage bytes across EVERY workspace this account owns (each in its own DB). The
    storage registry is metadata-only (no real bytes), so this is the quota-accounting number."""
    try:
        from storage import store as _sstore
    except Exception:
        return 0
    total = 0
    try:
        for wid in bstore.owned_workspace_ids(user_id):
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
def usage_for(user_id):
    storage_bytes = account_storage_bytes(user_id)
    return {
        "workspaces": bstore.count_owned_workspaces(user_id),
        "seats": bstore.count_account_seats(user_id),
        "signals_today": bstore.usage_sum(user_id, "signals"),
        "signals_month": bstore.usage_sum(user_id, "signals", month=bstore.month_prefix()),
        "scrapes_today": bstore.usage_sum(user_id, "scrape"),
        "storage_bytes": storage_bytes,
        "storage_gb": round(storage_bytes / _GB, 3),
    }


def _remaining(limit, used):
    if limit is None:
        return None          # unlimited
    return max(0, limit - used)


# ── the hard checks (fail-closed) ────────────────────────────────────────────
def check_can_create_workspace(user_id):
    """(ok, reason). Counts workspaces the account OWNS against plan.max_workspaces."""
    if not billing_enabled():
        return True, None
    user = auth_store.get_user_by_id(user_id)
    if user and is_bypass(user):
        return True, None
    plan = plan_for(user_id)
    if plan is None:
        return False, "Choose a plan before creating a workspace."
    if plan.max_workspaces is None:
        return True, None
    used = bstore.count_owned_workspaces(user_id)
    if used >= plan.max_workspaces:
        return False, (f"Your {plan.name} plan allows {plan.max_workspaces} "
                       f"workspace{'s' if plan.max_workspaces != 1 else ''}. Upgrade to add more.")
    return True, None


def check_can_add_seat(owner_id):
    """(ok, reason). Checks the WORKSPACE OWNER's seat budget when someone joins."""
    if not billing_enabled():
        return True, None
    owner = auth_store.get_user_by_id(owner_id)
    if owner and is_bypass(owner):
        return True, None
    plan = plan_for(owner_id)
    if plan is None:
        return False, "This workspace isn't on an active plan yet."
    if plan.max_seats is None:
        return True, None
    used = bstore.count_account_seats(owner_id)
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


def feature_enabled(user_id, feature):
    """`custom_integrations` / `sso` flags."""
    if not billing_enabled():
        return True
    plan = plan_for(user_id)
    if plan is None:
        return False
    return bool(getattr(plan, feature, False))


# ── the payload injected into the session (drives the whole UI) ──────────────
def entitlements_payload(user_id):
    if not billing_enabled():
        return {"enabled": False}
    user = auth_store.get_user_by_id(user_id)
    bypass = bool(user and is_bypass(user))
    plan = plan_for(user_id)
    usage = usage_for(user_id)
    out = {
        "enabled": True,
        "bypass": bypass,
        "needs_plan": (plan is None) and not bypass and _owns_or_brand_new(user_id),
        "plan": (plan.to_public() if plan else None),
        "usage": usage,
        "remaining": None,
        "features": {
            "scraping": (plan.scraping if plan else "payg"),
            "custom_integrations": bool(plan and plan.custom_integrations),
            "sso": bool(plan and plan.sso),
        },
    }
    if plan:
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
