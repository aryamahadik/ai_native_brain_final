"""Idempotent bootstrap for the global `atmos_auth` database.

Creates the database if absent, then declares every auth/workspace type + index — each
statement IF NOT EXISTS, so calling this at every server start is a guaranteed NO-OP once
provisioned. Mirrors brain/schema.py's style.

Standalone:  python3 -m auth.schema [--check]
"""
from . import db

# All types are plain DOCUMENTs.
TYPES = [
    "users",
    "sessions",
    "password_reset_tokens",
    "email_verification_tokens",  # verified-work-email proof before the first corporate plan may establish a company
    "email_change_tokens",
    "oauth_states",          # transient Google-sign-in flow state (state_hash → verifier/nonce)
    "invitations",           # email team invitations (token_hash → workspace/role/seat_type)
    "workspaces",
    "workspace_members",
    "companies",                # one verified company account per non-free email domain
    "user_presence",         # account-level status (online/away/dnd/invisible + custom text) + heartbeat
    "access_codes",          # admin-generated codes gating the sign-in page (code_hash → grant_hash)
    "demo_requests",         # book-a-demo submissions from the marketing site (name/email/company/time)
]

# (type, column) — UNIQUE single-column indexes (the identity / lookup keys).
UNIQUE_KEYS = [
    ("users", "id"),
    ("users", "email"),
    ("sessions", "id"),                      # = sha256(session token)
    ("password_reset_tokens", "token_hash"),
    ("email_verification_tokens", "token_hash"),
    ("email_change_tokens", "token_hash"),
    ("oauth_states", "state_hash"),          # = sha256(oauth state); single-use lookup key
    ("invitations", "id"),
    ("invitations", "token_hash"),           # = sha256(invite token); single-use lookup key
    ("users", "google_sub"),                 # one account per Google identity (ArcadeDB UNIQUE allows many NULLs)
    ("workspaces", "id"),
    ("workspaces", "slug"),
    ("workspaces", "invite_code"),
    ("companies", "id"),
    ("companies", "domain"),
    ("workspace_members", "member_id"),
    ("user_presence", "user_id"),            # one presence row per user (the upsert key)
    ("access_codes", "id"),                  # admin list/revoke key
    ("access_codes", "code_hash"),           # = sha256(access code); single-use lookup key
    ("access_codes", "grant_hash"),          # = sha256(grant token); post-consume key (nullable → many NULLs OK)
]

# (type, column) — NON-UNIQUE indexes for the hot lookups.
NONUNIQUE_KEYS = [
    ("sessions", "user_id"),
    ("password_reset_tokens", "user_id"),
    ("email_verification_tokens", "user_id"),
    ("email_change_tokens", "user_id"),
    ("workspaces", "owner_id"),
    ("companies", "owner_id"),
    ("workspace_members", "user_id"),
    ("workspace_members", "workspace_id"),
    ("invitations", "workspace_id"),
    ("invitations", "email"),
    ("access_codes", "created_by"),
    ("access_codes", "status"),
]

# Composite UNIQUE — one membership per (user, workspace). (Small table; the no-composite-index
# rule in CLAUDE.md §0h is specific to the signal_clean scan table, not membership.)
COMPOSITE_UNIQUE = [
    ("workspace_members", ["user_id", "workspace_id"]),
]


def _all_indexed_columns():
    cols = set()
    for t, c in UNIQUE_KEYS + NONUNIQUE_KEYS:
        cols.add((t, c))
    for t, cs in COMPOSITE_UNIQUE:
        for c in cs:
            cols.add((t, c))
    return cols


def ensure_auth_schema():
    """Create atmos_auth (if needed) + all types/properties/indexes. Idempotent."""
    stats = {"db_created": False, "types": 0, "properties": 0, "indexes": 0, "errors": 0}

    # 1) the database itself
    try:
        stats["db_created"] = db.create_database(db.AUTH_DB)
    except Exception:
        stats["errors"] += 1

    # 2) types
    for t in TYPES:
        try:
            db.ac(f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS")
            stats["types"] += 1
        except Exception:
            stats["errors"] += 1

    # 3) properties for every indexed column (indexes need a declared property)
    for t, c in sorted(_all_indexed_columns()):
        try:
            db.ac(f"CREATE PROPERTY {t}.{c} IF NOT EXISTS STRING")
            stats["properties"] += 1
        except Exception:
            stats["errors"] += 1

    # 4) indexes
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
    for t, cs in COMPOSITE_UNIQUE:
        cols = ", ".join(cs)
        try:
            db.ac(f"CREATE INDEX IF NOT EXISTS ON {t} ({cols}) UNIQUE")
            stats["indexes"] += 1
        except Exception:
            stats["errors"] += 1

    # 5) Grandfather pre-gate accounts. Users created BEFORE the invite-only `code_verified` field
    # existed have the property ABSENT; mark them verified so an existing user (incl. admins and
    # Google-only accounts) is never trapped at the CodeVerify gate after this build deploys. Idempotent
    # + SAFE: matches ONLY `IS NULL` (absent). A NEW signup writes code_verified=false EXPLICITLY, so this
    # never re-grandfathers a genuinely-unverified new account — do NOT broaden this to `= false`.
    try:
        db.ac("UPDATE users SET code_verified = true WHERE code_verified IS NULL")
    except Exception:
        stats["errors"] += 1

    return stats


def main():
    import sys
    if "--check" in sys.argv:
        have = {r.get("name") for r in db.aq("SELECT name FROM schema:types")}
        missing = [t for t in TYPES if t not in have]
        print("auth db exists     :", db.database_exists(db.AUTH_DB))
        print("missing types      :", missing or "(none)")
    else:
        print("ensure_auth_schema:", ensure_auth_schema())


if __name__ == "__main__":
    main()
