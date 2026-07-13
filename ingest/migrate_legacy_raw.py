"""Explicit, one-time import of legacy global raw data into one verified workspace.

This is an upgrade migration, not a runtime sync path.  Before workspace isolation,
``atmos.integration_raw`` held a single installation's saved integration data.
Modern reads correctly use ``ws_<workspace>_kg.integration_raw``.  The two must
never be implicitly merged in a multi-tenant deployment, so this command requires
both the exact auth-workspace id and its exact KG database name, defaults to a
dry-run, and only appends missing source identities.

Example (after reviewing dry-run):
  python3 -m ingest.migrate_legacy_raw --workspace-id <id> --target-kg-db ws_demo_kg --apply
"""
import argparse
import json
import os
import uuid
from datetime import datetime, timezone

from brain import arcade

from . import db

AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")
SOURCE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
CHUNK = 250


def _now():
    return datetime.now(timezone.utc).isoformat()


def _safe_workspace(workspace_id, target_kg_db):
    rows = arcade.query_on(AUTH_DB, "SELECT kg_db_name FROM workspaces WHERE id=:w", {"w": workspace_id}) or []
    if not rows or rows[0].get("kg_db_name") != target_kg_db:
        raise ValueError("workspace id and target KG database do not match")


def _target_integrations(workspace_id):
    rows = arcade.query_on(SOURCE_DB, "SELECT integration_slug FROM connections WHERE workspace_id=:w",
                           {"w": workspace_id}) or []
    return {str(r.get("integration_slug")) for r in rows if r.get("integration_slug")}


def _current_keys(target_kg_db):
    rows = arcade.query_on(
        target_kg_db,
        "SELECT integration, stream, external_id FROM integration_raw "
        "WHERE record_status IS NULL OR record_status <> 'superseded'",
    ) or []
    return {(str(r.get("integration") or ""), str(r.get("stream") or ""),
             str(r.get("external_id") or "")) for r in rows}


def _source_rows():
    return arcade.query_on(
        SOURCE_DB,
        "SELECT raw_id, integration, stream, external_id, payload, content_hash, cursor_field, "
        "cursor_value, fetched_at FROM integration_raw "
        "WHERE record_status IS NULL OR record_status <> 'superseded'",
    ) or []


def migrate(workspace_id, target_kg_db, apply=False, integrations=None):
    """Append missing legacy source records into one verified workspace KG.

    Existing workspace records always win, even if their payload differs: this
    migration is deliberately additive and never overwrites live-scoped data.
    """
    _safe_workspace(workspace_id, target_kg_db)
    allowed = _target_integrations(workspace_id)
    requested = {str(x) for x in (integrations or []) if x}
    if requested:
        allowed &= requested
    existing = _current_keys(target_kg_db)
    source = _source_rows()
    by_integration = {}
    skipped_unconnected = skipped_existing = 0
    inserts = []
    for row in source:
        integration = str(row.get("integration") or "")
        stream = str(row.get("stream") or "")
        external_id = str(row.get("external_id") or row.get("content_hash") or "")
        if not integration or not stream or not external_id:
            continue
        if integration not in allowed:
            skipped_unconnected += 1
            continue
        key = (integration, stream, external_id)
        if key in existing:
            skipped_existing += 1
            continue
        payload = row.get("payload")
        if isinstance(payload, str):
            try:
                payload = json.loads(payload)
            except Exception:
                continue
        if not isinstance(payload, dict):
            continue
        doc = {
            "raw_id": str(uuid.uuid4()),
            "connection_id": f"legacy-import:{integration}",
            "integration": integration,
            "stream": stream,
            "external_id": external_id,
            "payload": payload,
            "content_hash": row.get("content_hash"),
            "cursor_field": row.get("cursor_field"),
            "cursor_value": row.get("cursor_value"),
            "fetched_at": row.get("fetched_at") or _now(),
            "pipeline_status": "raw",
            "record_status": "current",
            "revision": 1,
            "migration_source_raw_id": row.get("raw_id"),
            "migration_source_db": SOURCE_DB,
            "legacy_imported_at": _now(),
        }
        inserts.append(doc)
        by_integration[integration] = by_integration.get(integration, 0) + 1
        existing.add(key)

    report = {
        "workspace_id": workspace_id, "target_kg_db": target_kg_db, "apply": bool(apply),
        "eligible_integrations": sorted(allowed), "source_rows": len(source),
        "records_to_import": len(inserts), "by_integration": by_integration,
        "skipped_existing": skipped_existing, "skipped_unconnected": skipped_unconnected,
    }
    if not apply:
        return report
    for offset in range(0, len(inserts), CHUNK):
        statements = [arcade.content_insert_sql("integration_raw", doc)
                      for doc in inserts[offset:offset + CHUNK]]
        arcade.script_on(target_kg_db, ";\n".join(statements))
    report["imported"] = len(inserts)
    return report


def main():
    parser = argparse.ArgumentParser(description="Explicit legacy global raw → workspace KG migration")
    parser.add_argument("--workspace-id", required=True)
    parser.add_argument("--target-kg-db", required=True)
    parser.add_argument("--integration", action="append", default=[],
                        help="optional slug; repeat to migrate a subset")
    parser.add_argument("--apply", action="store_true", help="write missing rows (otherwise dry-run)")
    args = parser.parse_args()
    print(json.dumps(migrate(args.workspace_id, args.target_kg_db, apply=args.apply,
                              integrations=args.integration), indent=2, default=str))


if __name__ == "__main__":
    main()
