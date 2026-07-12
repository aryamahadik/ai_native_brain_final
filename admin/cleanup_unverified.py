"""Explicit, guarded cleanup for unverified QA/demo accounts.

Default mode is a read-only audit of clear QA/demo identities.  Applying changes requires BOTH
``--apply`` and the exact confirmation phrase.  ``--all-unverified`` is a deliberately separate,
operator-only escalation for a one-off environment reset. Owned workspaces are deleted through the normal workspace lifecycle first,
which drops their two isolated databases and purges workspace-scoped connection configuration
before the identity record is removed.  Verified users are never candidates.
"""
from __future__ import annotations

import argparse
import json

from auth import db, store as auth_store, workspaces
from . import store as admin_store

CONFIRM = "CLEAN_UNVERIFIED_ACCOUNTS"
_TEST_MARKERS = ("test", "qa", "e2e", "demo", "reptest", "etltest", "uitest", "dbg", "inv-owner")


def _owned(user_id):
    return db.aq("SELECT FROM workspaces WHERE owner_id=:id", {"id": user_id}) or []


def _looks_like_test_identity(user):
    blob = " ".join(str(user.get(key) or "").lower() for key in ("email", "name"))
    return "@example.com" in blob or any(marker in blob for marker in _TEST_MARKERS)


def audit_candidates(include_all_unverified=False):
    users = db.aq("SELECT FROM users ORDER BY created_at") or []
    candidates = []
    for user in users:
        if user.get("email_verified") or (not include_all_unverified and not _looks_like_test_identity(user)):
            continue
        owned = _owned(user.get("id"))
        memberships = db.aq("SELECT count(*) AS n FROM workspace_members WHERE user_id=:id", {"id": user.get("id")}) or []
        candidates.append({
            "id": user.get("id"),
            "email": user.get("email"),
            "name": user.get("name"),
            "owned_workspaces": [
                {"id": w.get("id"), "name": w.get("name"), "slug": w.get("slug")}
                for w in owned
            ],
            "memberships": int((memberships[0] if memberships else {}).get("n") or 0),
        })
    return candidates


def apply_cleanup(candidates):
    removed, failed = [], []
    for candidate in candidates:
        uid = candidate["id"]
        try:
            # Strict workspace deletion fails closed if either data database cannot be dropped.
            # That preserves the identity row for an operator retry instead of orphaning tenant data.
            for ws in _owned(uid):
                workspaces.delete_workspace(uid, ws["id"])
            admin_store.delete_user(uid)
            removed.append({"email": candidate["email"], "workspaces": [w["slug"] for w in candidate["owned_workspaces"]]})
        except Exception as exc:
            failed.append({"email": candidate.get("email"), "error": type(exc).__name__})
    return {"removed": removed, "failed": failed}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Audit or clean unverified test accounts safely.")
    parser.add_argument("--apply", action="store_true", help="Perform the cleanup (otherwise audit only).")
    parser.add_argument("--confirm", default="", help=f"Required with --apply: {CONFIRM}")
    parser.add_argument("--all-unverified", action="store_true", help="Include non-test unverified identities; use only after a reviewed audit.")
    args = parser.parse_args(argv)
    candidates = audit_candidates(include_all_unverified=args.all_unverified)
    report = {"mode": "apply" if args.apply else "dry_run", "candidate_count": len(candidates), "candidates": candidates}
    if args.apply:
        if args.confirm != CONFIRM:
            parser.error(f"Refusing destructive cleanup without --confirm {CONFIRM}")
        report["result"] = apply_cleanup(candidates)
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
