"""One-time, guarded encryption migration for legacy integration credentials.

Early development rows may predate transparent ``secretbox`` storage.  This utility rewrites only
plaintext secret values in ``connections.auth_config`` and webhook token/secret fields; it never
prints configurations, tokens, database handles, or values.  It is idempotent and defaults to a
dry run:

    python3 -m security.migrate_connection_secrets
    python3 -m security.migrate_connection_secrets --apply --confirm MIGRATE_CONNECTION_SECRETS
"""
from __future__ import annotations

import argparse
import json

from auth import db
from brain import arcade
from . import secretbox

CONFIRM = "MIGRATE_CONNECTION_SECRETS"


def _load(value):
    if isinstance(value, str):
        try:
            return json.loads(value)
        except Exception:
            return None
    return value if isinstance(value, dict) else None


def _dump(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def _encrypt_config(config):
    """Match ingest.api_routes._enc_creds without importing a request router into a CLI."""
    if not isinstance(config, dict):
        return config, 0
    out, changed = {}, 0
    for key, value in config.items():
        if isinstance(value, str) and value and not str(key).startswith("_") and not secretbox.is_encrypted(value):
            out[key] = secretbox.encrypt(value)
            changed += 1
        else:
            out[key] = value
    return out, changed


def _encrypt_webhook(webhook):
    if not isinstance(webhook, dict):
        return webhook, 0
    out, changed = dict(webhook), 0
    for key in ("token", "secret"):
        value = out.get(key)
        if isinstance(value, str) and value and not secretbox.is_encrypted(value):
            out[key] = secretbox.encrypt(value)
            changed += 1
    return out, changed


def migrate(apply=False):
    # Fail closed: production never begins a migration if encryption cannot be performed.
    if not secretbox.available():
        raise RuntimeError("At-rest encryption is unavailable; set ATMOS_SECRET_KEY before migration.")
    rows = arcade.query_on(db.GLOBAL_DB, "SELECT id, auth_config, webhook FROM connections") or []
    reviewed = changed_rows = changed_values = 0
    for row in rows:
        reviewed += 1
        auth, auth_changes = _encrypt_config(_load(row.get("auth_config")))
        webhook, webhook_changes = _encrypt_webhook(_load(row.get("webhook")))
        delta = auth_changes + webhook_changes
        if not delta:
            continue
        changed_rows += 1
        changed_values += delta
        if apply:
            sets, params = [], {"id": row.get("id")}
            if auth_changes:
                sets.append("auth_config=:auth")
                params["auth"] = _dump(auth)
            if webhook_changes:
                sets.append("webhook=:webhook")
                params["webhook"] = _dump(webhook)
            arcade.command_on(db.GLOBAL_DB, f"UPDATE connections SET {', '.join(sets)} WHERE id=:id", params)
    return {"reviewed_connections": reviewed, "updated_connections": changed_rows,
            "encrypted_values": changed_values, "mode": "apply" if apply else "dry_run"}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Encrypt legacy integration credentials at rest.")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--confirm", default="")
    args = parser.parse_args(argv)
    if args.apply and args.confirm != CONFIRM:
        parser.error(f"Refusing migration without --confirm {CONFIRM}")
    print(json.dumps(migrate(apply=args.apply), sort_keys=True))


if __name__ == "__main__":
    main()
