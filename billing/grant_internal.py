"""Grant / revoke the unlimited testing ('internal') plan for an account, by email.

This is the SAFE way to make a test account that bypasses ALL billing limits — it runs server-side
against atmos_auth, so it can't be triggered from the app and doesn't depend on email verification
(unlike BILLING_BYPASS_EMAILS, which requires a verified email).

Usage (system python3):
  python3 -m billing.grant_internal you@example.com            # → internal (bypass everything)
  python3 -m billing.grant_internal you@example.com --revoke   # → clear the plan (must re-pick one)
  python3 -m billing.grant_internal --list                     # show internal accounts
"""
import sys

from auth import store as a, db
from . import store as b


def grant(email):
    u = a.get_user_by_email((email or "").strip().lower())
    if not u:
        print(f"no account with email {email!r}")
        return
    b.set_plan(u["id"], "internal", status="active")
    print(f"✓ {u['email']} → internal (unlimited testing account, billing bypassed)")


def revoke(email):
    u = a.get_user_by_email((email or "").strip().lower())
    if not u:
        print(f"no account with email {email!r}")
        return
    db.ac("DELETE FROM subscriptions WHERE user_id = :u", {"u": u["id"]})
    print(f"✓ {u['email']} → no plan (will be asked to choose one)")


def list_internal():
    rows = db.aq("SELECT user_id FROM subscriptions WHERE plan = 'internal'") or []
    print(f"{len(rows)} internal account(s):")
    for r in rows:
        u = a.get_user_by_id(r.get("user_id")) or {}
        print("  -", u.get("email") or r.get("user_id"))


def main():
    args = sys.argv[1:]
    if "--list" in args:
        return list_internal()
    if not args:
        print("usage: python3 -m billing.grant_internal <email> [--revoke] | --list")
        return
    email = args[0]
    if "--revoke" in args:
        revoke(email)
    else:
        grant(email)


if __name__ == "__main__":
    main()
