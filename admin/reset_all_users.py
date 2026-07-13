"""Guarded, user-only reset for a fresh end-to-end product test.

This removes every identity and all data owned by identities while deliberately preserving
application code, plan-catalog overrides, platform settings, announcements, and global data that
does not belong to a workspace.  Workspace deletion always uses the production lifecycle so its
two tenant databases and workspace-scoped integration configuration are removed together.

The command is audit-only by default.  Applying it requires both explicit flags:

    python3 -m admin.reset_all_users --apply \
      --confirm DELETE_ALL_USERS_AND_TENANT_DATA

It fails closed if a workspace/company points to an unknown user.  That prevents a user reset from
silently deleting tenant data whose ownership cannot be proven.
"""
from __future__ import annotations

import argparse
import json
from typing import Any

from auth import db, store as auth_store, workspaces


CONFIRM = "DELETE_ALL_USERS_AND_TENANT_DATA"

# These are exclusively account/auth/billing records.  They are intentionally distinct from
# platform settings, announcements, plan_overrides, and global integration data, none of which a
# test-account reset is permitted to erase.
ACCOUNT_TABLES = (
    "users",
    "sessions",
    "password_reset_tokens",
    "email_verification_tokens",
    "email_change_tokens",
    "oauth_states",
    "invitations",
    "workspaces",
    "workspace_members",
    "companies",
    "user_presence",
    "subscriptions",
    "usage_events",
    "admin_notes",
    "credit_ledger",
)


def _count(table: str) -> int:
    rows = db.aq(f"SELECT count(*) AS n FROM {table}") or []
    return int((rows[0] if rows else {}).get("n") or 0)


def _rows(sql: str, params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    return db.aq(sql, params or {}) or []


def inventory() -> dict[str, Any]:
    """Return a non-sensitive reset inventory and validate ownership before any mutation."""
    users = _rows("SELECT id, google_sub FROM users")
    user_ids = {str(row.get("id")) for row in users if row.get("id")}
    spaces = _rows("SELECT id, owner_id, db_name, kg_db_name FROM workspaces")
    companies = _rows("SELECT id, owner_id FROM companies")

    orphan_workspaces = [row.get("id") for row in spaces if row.get("owner_id") not in user_ids]
    orphan_companies = [row.get("id") for row in companies if row.get("owner_id") not in user_ids]
    if orphan_workspaces or orphan_companies:
        raise RuntimeError(
            "Refusing reset: ownership references are inconsistent "
            f"(orphan_workspaces={len(orphan_workspaces)}, orphan_companies={len(orphan_companies)})."
        )

    counts = {table: _count(table) for table in ACCOUNT_TABLES}
    audit_rows = _count("admin_audit")
    return {
        "users": len(users),
        "google_linked_users": sum(1 for row in users if row.get("google_sub")),
        "owned_workspaces": len(spaces),
        "companies": len(companies),
        "account_table_rows": counts,
        # The reset scrubs audit records whose actor or target is one of the deleted users.  This
        # number is an inventory only; platform-only audit events remain untouched.
        "audit_rows_before": audit_rows,
    }


def _delete_all_from(table: str) -> None:
    db.ac(f"DELETE FROM {table}")


def apply_reset() -> dict[str, Any]:
    """Execute a fully verified user-only reset.  Raises instead of partially hiding failures."""
    before = inventory()  # Preflight ownership proof immediately before destructive work.
    users = _rows("SELECT id FROM users")
    user_ids = [row.get("id") for row in users if row.get("id")]
    spaces = _rows("SELECT id, owner_id FROM workspaces")

    # Tenant data first.  delete_workspace is fail-closed: it drops both DBs, purges only this
    # workspace's global connection config, then removes memberships/metadata.
    for space in spaces:
        workspaces.delete_workspace(space["owner_id"], space["id"])

    # Purge user-linked audit receipts before identity rows disappear.  This leaves any genuinely
    # platform-only audit events (with no deleted actor/target) intact.
    for user_id in user_ids:
        try:
            db.ac(
                "DELETE FROM admin_audit WHERE actor_id=:id OR target_id=:id",
                {"id": user_id},
            )
        except Exception:
            # The admin audit type is optional in installations that never enabled the portal.
            pass

    # Delete identity-scoped rows via the normal lifecycle.  The remaining global table clears
    # below are account-only tables that may include historical/orphan records from old test runs.
    for user_id in user_ids:
        auth_store.delete_user(user_id)

    # OAuth state has no user id until a callback succeeds; invitations are owned by the now-gone
    # workspaces.  Clear them so a new test starts with no pending Google or join flow state.
    for table in (
        "subscriptions", "usage_events", "admin_notes", "credit_ledger", "oauth_states",
        "invitations", "sessions", "password_reset_tokens", "email_verification_tokens",
        "email_change_tokens", "workspace_members", "workspaces", "companies", "user_presence",
        "users",
    ):
        _delete_all_from(table)

    after_counts = {table: _count(table) for table in ACCOUNT_TABLES}
    remaining = {table: count for table, count in after_counts.items() if count}
    if remaining:
        raise RuntimeError(f"Reset verification failed; account tables still contain rows: {remaining}")

    return {
        "before": before,
        "after_account_table_rows": after_counts,
        "remaining_platform_only_audit_rows": _count("admin_audit"),
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Audit or reset every user and user-owned tenant dataset.")
    parser.add_argument("--apply", action="store_true", help="Perform the reset (audit-only without it).")
    parser.add_argument("--confirm", default="", help=f"Required with --apply: {CONFIRM}")
    args = parser.parse_args(argv)

    if args.apply and args.confirm != CONFIRM:
        parser.error(f"Refusing destructive reset without --confirm {CONFIRM}")
    report = {"mode": "apply" if args.apply else "dry_run"}
    if args.apply:
        report["result"] = apply_reset()
    else:
        report["inventory"] = inventory()
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
