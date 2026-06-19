"""Idempotent bootstrap for the billing types in `atmos_auth` (mirrors auth/schema.py).

Adds `subscriptions` (one per account) + `usage_events` (append-only daily meters). `seat_type` on
`workspace_members` is a schemaless column written via UPDATE — no declaration needed. Safe to call
at every server start.
"""
from auth import db

TYPES = ["subscriptions", "usage_events"]

UNIQUE_KEYS = [
    ("subscriptions", "user_id"),
    ("usage_events", "id"),
]

NONUNIQUE_KEYS = [
    ("usage_events", "account_id"),   # the hot lookup; metric/day/month filtered row-side (small table)
]


def ensure_billing_schema():
    stats = {"types": 0, "properties": 0, "indexes": 0, "errors": 0}
    for t in TYPES:
        try:
            db.ac(f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS")
            stats["types"] += 1
        except Exception:
            stats["errors"] += 1
    cols = {c for c in UNIQUE_KEYS + NONUNIQUE_KEYS}
    for t, c in sorted(cols):
        try:
            db.ac(f"CREATE PROPERTY {t}.{c} IF NOT EXISTS STRING")
            stats["properties"] += 1
        except Exception:
            stats["errors"] += 1
    for t, c in UNIQUE_KEYS:
        try:
            db.ac(f"CREATE INDEX IF NOT EXISTS ON {t} ({c}) UNIQUE")
            stats["indexes"] += 1
        except Exception:
            stats["errors"] += 1
    for t, c in NONUNIQUE_KEYS:
        try:
            db.ac(f"CREATE INDEX IF NOT EXISTS ON {t} ({c}) NOTUNIQUE")
            stats["indexes"] += 1
        except Exception:
            stats["errors"] += 1
    return stats


if __name__ == "__main__":
    print("ensure_billing_schema:", ensure_billing_schema())
