"""Secure, idempotent platform-admin bootstrap.

The password is intentionally accepted only from standard input, so it never appears in a shell
history, process list, source file, or audit record:

    python3 -m admin.bootstrap_admin --email owner@example.com --name Owner --password-stdin

This is an operator-only recovery/bootstrap tool.  Normal platform-admin changes stay inside the
audited console once the first super-admin exists.
"""
from __future__ import annotations

import argparse
import getpass
import sys

from auth import security, store as auth_store
from . import schema as admin_schema
from . import store as admin_store


def bootstrap(email: str, password: str, name: str | None = None):
    email = security.normalize_email(email)
    if not security.valid_email(email):
        raise ValueError("A valid email address is required.")
    problem = security.password_problem(password)
    if problem:
        raise ValueError(problem)

    admin_schema.ensure_admin_schema()
    user = auth_store.get_user_by_email(email)
    created = user is None
    if created:
        user = auth_store.create_user(email, security.hash_password(password), name=name or "Platform Admin")
    else:
        # A bootstrap always rotates the supplied account's password and revokes existing sessions;
        # it must be an intentional, operator-controlled break-glass operation.
        auth_store.set_password(user["id"], security.hash_password(password))
        if name:
            auth_store.set_name(user["id"], name)
        auth_store.delete_user_sessions(user["id"])

    auth_store.set_email(user["id"], email)  # verified, normalized email
    admin_store.set_admin(user["id"], is_admin=True, admin_role="super_admin")
    return {"id": user["id"], "email": email, "created": created, "role": "super_admin"}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Create or rotate a verified platform super-admin.")
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", default="Platform Admin")
    parser.add_argument("--password-stdin", action="store_true", help="Read the password from stdin without echoing it.")
    args = parser.parse_args(argv)
    if not args.password_stdin:
        parser.error("Refusing to accept a password as a command-line argument; use --password-stdin.")
    password = getpass.getpass("Platform-admin password: ")
    if not password:
        parser.error("A password is required.")
    result = bootstrap(args.email, password, args.name)
    # No password, token, or database handle is ever emitted.
    print(f"Bootstrap complete: {result['email']} ({result['role']}; {'created' if result['created'] else 'rotated'})")


if __name__ == "__main__":
    main()
