"""Idempotent bootstrap for the admin types in `atmos_auth` (mirrors auth/schema.py).

Adds the back-office tables: an immutable admin audit trail, global plan-catalog overrides,
per-user admin notes/flags, platform announcements, and platform settings. The admin status fields
(is_admin / admin_role / status / suspended_until / status_reason / tags) live SCHEMALESS on the
existing `users` rows (written via UPDATE) — only `is_admin` gets a property+index for fast listing.

Safe to call at every server start.
"""
from auth import db

TYPES = [
    "admin_audit",        # immutable: every back-office action (actor, target, before/after, reason)
    "plan_overrides",     # global edits to the code plan catalog (keyed by plan key)
    "admin_notes",        # per-user internal notes + flags/tags
    "announcements",      # platform-wide announcements / maintenance banners
    "platform_settings",  # singleton-ish key/value platform config
    "credit_ledger",      # append-only account credit grants/deductions
    "email_campaigns",    # admin-composed broadcast emails (audience recipe + delivery counters)
    "email_sends",        # one row per (campaign, recipient) — the per-recipient delivery receipt
    "email_templates",    # saved custom HTML templates an admin pasted in
]

# Properties + indexes for the hot lookups.
UNIQUE_KEYS = [
    ("admin_audit", "id"),
    ("plan_overrides", "plan_key"),
    ("announcements", "id"),
    ("platform_settings", "key"),
    ("credit_ledger", "id"),
    ("email_campaigns", "id"),
    ("email_templates", "id"),
]
NONUNIQUE_KEYS = [
    ("admin_audit", "target_id"),
    ("admin_audit", "actor_id"),
    ("admin_notes", "user_id"),
    ("credit_ledger", "account_id"),
    ("users", "is_admin"),   # fast "list all admins"
    # email_sends is read by campaign (the receipt list) and written once per recipient. Index only
    # those two columns: every indexed property here is CREATEd as STRING (see below), so indexing a
    # timestamp or a status would declare the wrong type — and this project has been burned by an
    # ArcadeDB index returning WRONG counts, so indexes are added only where they are needed.
    ("email_sends", "campaign_id"),
    ("email_sends", "user_id"),
]


def ensure_admin_schema():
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
    print("ensure_admin_schema:", ensure_admin_schema())
