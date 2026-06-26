"""Billing persistence in the global `atmos_auth` DB — subscriptions + usage meters.

All writes parameterized. A `subscriptions` row is keyed by the OWNER user_id (account-level).
`usage_events` are append-only daily rows (one per metering call, summed on read) — no read-modify-
write race, and no index needed on the hot signal table (CLAUDE.md §0h is about signal_clean only).
"""
import time
import uuid
from datetime import datetime, timezone

from auth import db


def _uuid():
    return uuid.uuid4().hex


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def month_prefix():
    return datetime.now(timezone.utc).strftime("%Y-%m")


# ── subscriptions (one per account/owner) ────────────────────────────────────
def get_subscription(user_id):
    if not user_id:
        return None
    rows = db.aq("SELECT FROM subscriptions WHERE user_id = :u LIMIT 1", {"u": user_id})
    return rows[0] if rows else None


def set_plan(user_id, plan, status="active", **fields):
    """Upsert the account's plan (MOCK checkout — no Stripe). Atomic-safe emulated upsert:
    UPDATE-in-place when a row exists (a single statement, never leaves the account plan-less),
    else INSERT. The legacy delete-then-insert could drop the plan if the INSERT failed after the
    DELETE — this path never has a no-row window (SEC-036)."""
    existing = get_subscription(user_id)
    row = {
        "user_id": user_id,
        "plan": plan,
        "status": status,
        "stripe_customer_id": (existing or {}).get("stripe_customer_id"),
        "stripe_subscription_id": (existing or {}).get("stripe_subscription_id"),
        "seats_purchased": fields.get("seats_purchased", (existing or {}).get("seats_purchased")),
        "trial_ends_at": fields.get("trial_ends_at", (existing or {}).get("trial_ends_at")),
        "current_period_end": fields.get("current_period_end", (existing or {}).get("current_period_end")),
        "cancel_at_period_end": fields.get("cancel_at_period_end", False),
        "overrides": fields.get("overrides", (existing or {}).get("overrides")),
        "created_at": (existing or {}).get("created_at") or now_iso(),
        "updated_at": now_iso(),
    }
    if existing:
        # In-place UPDATE — a single atomic statement. The plan row is never removed first, so a
        # failure here leaves the prior (valid) subscription intact instead of dropping it.
        db.ac(
            "UPDATE subscriptions SET plan=:plan, status=:status, "
            "stripe_customer_id=:stripe_customer_id, stripe_subscription_id=:stripe_subscription_id, "
            "seats_purchased=:seats_purchased, trial_ends_at=:trial_ends_at, "
            "current_period_end=:current_period_end, cancel_at_period_end=:cancel_at_period_end, "
            "overrides=:overrides, created_at=:created_at, updated_at=:updated_at "
            "WHERE user_id=:user_id",
            row,
        )
    else:
        db.ac(
            "INSERT INTO subscriptions SET user_id=:user_id, plan=:plan, status=:status, "
            "stripe_customer_id=:stripe_customer_id, stripe_subscription_id=:stripe_subscription_id, "
            "seats_purchased=:seats_purchased, trial_ends_at=:trial_ends_at, "
            "current_period_end=:current_period_end, cancel_at_period_end=:cancel_at_period_end, "
            "overrides=:overrides, created_at=:created_at, updated_at=:updated_at",
            row,
        )
    return get_subscription(user_id)


# ── account counters (for the hard limits) ───────────────────────────────────
def count_owned_workspaces(user_id):
    """How many workspaces this account OWNS (the max_workspaces unit)."""
    rows = db.aq("SELECT count(*) as c FROM workspaces WHERE owner_id = :u", {"u": user_id})
    return int((rows[0] or {}).get("c", 0)) if rows else 0


def owned_workspace_ids(user_id):
    rows = db.aq("SELECT id FROM workspaces WHERE owner_id = :u", {"u": user_id})
    return [r.get("id") for r in (rows or []) if r.get("id")]


def count_account_seats(owner_id):
    """Distinct members across ALL workspaces this account owns (the seat unit — includes the owner)."""
    wids = owned_workspace_ids(owner_id)
    if not wids:
        return 0
    seen = set()
    for wid in wids:
        rows = db.aq("SELECT user_id FROM workspace_members WHERE workspace_id = :w", {"w": wid})
        for r in (rows or []):
            if r.get("user_id"):
                seen.add(r["user_id"])
    return len(seen)


# ── seat type (chat vs power) on a membership ────────────────────────────────
def get_seat_type(user_id, workspace_id):
    rows = db.aq(
        "SELECT seat_type FROM workspace_members WHERE user_id=:u AND workspace_id=:w LIMIT 1",
        {"u": user_id, "w": workspace_id})
    st = (rows[0] or {}).get("seat_type") if rows else None
    return st or "chat"   # default to a full chat seat


def set_seat_type(user_id, workspace_id, seat_type):
    db.ac("UPDATE workspace_members SET seat_type=:s WHERE user_id=:u AND workspace_id=:w",
          {"s": seat_type, "u": user_id, "w": workspace_id})


# ── usage meters (append-only daily rows, summed on read) ────────────────────
def record_usage(account_id, workspace_id, metric, n=1):
    """Append one usage row. account_id = the workspace OWNER (so usage rolls up to the account)."""
    if n is None:
        n = 0
    db.ac(
        "INSERT INTO usage_events SET id=:id, account_id=:a, workspace_id=:w, metric=:m, "
        "day=:d, month=:mo, count=:n, ts=:ts",
        {"id": _uuid(), "a": account_id, "w": workspace_id, "m": metric, "d": today(),
         "mo": month_prefix(), "n": int(n), "ts": now_iso()},
    )


def usage_sum(account_id, metric, day=None, month=None):
    """Sum of a metric for an account, scoped to a day (default today) or a month."""
    if month:
        rows = db.aq("SELECT sum(count) as s FROM usage_events WHERE account_id=:a AND metric=:m AND month=:mo",
                     {"a": account_id, "m": metric, "mo": month})
    else:
        rows = db.aq("SELECT sum(count) as s FROM usage_events WHERE account_id=:a AND metric=:m AND day=:d",
                     {"a": account_id, "m": metric, "d": day or today()})
    return int((rows[0] or {}).get("s") or 0) if rows else 0
