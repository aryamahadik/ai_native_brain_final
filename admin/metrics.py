"""Platform-wide analytics for the admin Overview — grounded in the live atmos_auth tables.

KPIs: total/active/new users, accounts by plan, estimated MRR (effective plan fee minus per-account
discount), workspaces, status breakdown, signup + usage time series. No external analytics; every
number is computed from real rows. Cheap (the user/sub tables are small) and cached briefly.
"""
import time
from datetime import datetime, timezone, timedelta

from auth import db
from billing import store as bstore
from . import store as admin_store

_cache = {"at": 0, "data": None}
_TTL = 15


def _today():
    return datetime.now(timezone.utc).date()


def _discounted_fee(fee, discount):
    if not fee or not discount:
        return fee or 0
    try:
        if discount.get("type") == "percent":
            return max(0, fee * (1 - float(discount.get("value", 0)) / 100.0))
        if discount.get("type") == "fixed":
            return max(0, fee - float(discount.get("value", 0)))
    except Exception:
        pass
    return fee


def overview(force=False):
    now = time.time()
    if not force and _cache["data"] and now - _cache["at"] < _TTL:
        return _cache["data"]

    users = db.aq("SELECT FROM users LIMIT 50000") or []
    subs = {s.get("user_id"): s for s in (db.aq("SELECT FROM subscriptions") or []) if s.get("user_id")}
    catalog = {p["key"]: p for p in admin_store.effective_catalog()}

    total_users = len(users)
    today = _today()
    d30 = today - timedelta(days=30)
    d7 = today - timedelta(days=7)

    active_30 = new_30 = new_7 = 0
    status_counts = {"active": 0, "suspended": 0, "banned": 0}
    verified = 0
    by_provider = {}
    for u in users:
        st = admin_store.effective_status(u)
        status_counts[st] = status_counts.get(st, 0) + 1
        if u.get("email_verified"):
            verified += 1
        prov = u.get("auth_provider") or ("google" if u.get("google_sub") else "password")
        prov = "google" if "google" in (prov or "") else "password"
        by_provider[prov] = by_provider.get(prov, 0) + 1
        ll = (u.get("last_login_at") or "")[:10]
        if ll:
            try:
                if datetime.strptime(ll, "%Y-%m-%d").date() >= d30:
                    active_30 += 1
            except Exception:
                pass
        ca = (u.get("created_at") or "")[:10]
        if ca:
            try:
                cad = datetime.strptime(ca, "%Y-%m-%d").date()
                if cad >= d30:
                    new_30 += 1
                if cad >= d7:
                    new_7 += 1
            except Exception:
                pass

    # plan distribution + MRR
    by_plan = {}
    mrr = 0.0
    paying = 0
    for uid, s in subs.items():
        key = s.get("plan")
        if not key:
            continue
        by_plan[key] = by_plan.get(key, 0) + 1
        plan = catalog.get(key) or {}
        if s.get("status") == "active" and plan.get("billable", True):
            fee = plan.get("platform_fee") or 0
            ov = admin_store._parse_overrides(s)
            fee = _discounted_fee(fee, ov.get("discount"))
            if fee:
                mrr += fee
                paying += 1
    no_plan = total_users - sum(by_plan.values())
    by_plan["none"] = max(0, no_plan)

    # signup time series (last 30 days)
    signup_series = _series(users, "created_at", 30)

    workspaces = len(db.aq("SELECT FROM workspaces LIMIT 50000") or [])

    data = {
        "totals": {
            "users": total_users, "active_30d": active_30, "new_30d": new_30, "new_7d": new_7,
            "verified": verified, "workspaces": workspaces, "paying_accounts": paying,
            "suspended": status_counts.get("suspended", 0), "banned": status_counts.get("banned", 0),
        },
        "mrr": round(mrr, 2),
        "arr": round(mrr * 12, 2),
        "status_counts": status_counts,
        "by_plan": by_plan,
        "by_provider": by_provider,
        "signup_series": signup_series,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"),
    }
    _cache.update(at=now, data=data)
    return data


def _series(users, field, days):
    today = _today()
    buckets = {(today - timedelta(days=i)).isoformat(): 0 for i in range(days)}
    for u in users:
        d = (u.get(field) or "")[:10]
        if d in buckets:
            buckets[d] += 1
    return [{"date": d, "count": buckets[d]} for d in sorted(buckets.keys())]
