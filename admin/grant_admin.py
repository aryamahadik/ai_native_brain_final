"""Grant / revoke platform-admin access by email — the safe server-side bootstrap.

The first Super Admin is created this way (the admin panel can then manage the rest). Runs against
atmos_auth directly, so it can't be triggered from the app.

Usage (system python3):
  python3 -m admin.grant_admin you@example.com                      # → super_admin
  python3 -m admin.grant_admin you@example.com --role support       # → a specific admin role
  python3 -m admin.grant_admin you@example.com --revoke             # → remove admin access
  python3 -m admin.grant_admin --list                               # show all admins
"""
import sys

from auth import store as a
from . import store as s, roles as r, schema as sch


def grant(email, role="super_admin"):
    role = r.normalize_role(role)
    u = a.get_user_by_email((email or "").strip().lower())
    if not u:
        print(f"no account with email {email!r} — sign up in the app first.")
        return
    s.set_admin(u["id"], is_admin=True, admin_role=role)
    print(f"✓ {u['email']} → admin ({role})")


def revoke(email):
    u = a.get_user_by_email((email or "").strip().lower())
    if not u:
        print(f"no account with email {email!r}")
        return
    s.set_admin(u["id"], is_admin=False)
    print(f"✓ {u['email']} → admin access removed")


def list_admins():
    for ad in s.list_admins():
        print(f"  - {ad['email']:<32} {ad['admin_role']}")


def main():
    print("ensure_admin_schema:", sch.ensure_admin_schema())
    args = sys.argv[1:]
    if "--list" in args:
        return list_admins()
    if not args:
        print("usage: python3 -m admin.grant_admin <email> [--role super_admin|admin|billing|support|analyst|read_only] [--revoke] | --list")
        return
    email = args[0]
    if "--revoke" in args:
        return revoke(email)
    role = "super_admin"
    if "--role" in args:
        try:
            role = args[args.index("--role") + 1]
        except Exception:
            pass
    grant(email, role)


if __name__ == "__main__":
    main()
