"""DB access for the ingest layer — EXPLICIT database targeting.

Two kinds of data, two destinations:

• CONNECTION CONFIG is GLOBAL/shared — the catalog (`integrations`/`integration_streams`),
  the user's `connections` + `connection_streams` + field selections, `sync_runs`, and the
  shared `integration_source` demo snapshot all live in `atmos` (`ARCADEDB_DATABASE`) and are
  shared across every workspace, so a tool connected once shows connected everywhere
  (CLAUDE.md §0x). Those reads/writes go through `q`/`cmd`.

• SYNCED DATA is PER-WORKSPACE — it must land in the exact database+table the AI Brain reads.
  The brain runs with `BRAIN_DB = active_kg_db()` (the workspace's `ws_<slug>_kg`) and reads
  raw payloads from `integration_raw` there, and the `/api/brain/run` guard counts
  `integration_raw` in that same DB. So a sync MUST write `integration_raw` into the ACTIVE
  workspace's KG database — NOT the global `atmos`. Those reads/writes go through `kg_q`/
  `kg_cmd`, which resolve the active workspace from `auth.context` PER REQUEST (falling back to
  the global KG DB when unscoped, e.g. AUTH_REQUIRED=0). This is what makes "sync in a
  workspace → run the brain on that workspace's data" actually work — previously syncs landed
  in the global `atmos.integration_raw_v2` that the per-workspace brain never read (the
  "integration_raw is empty — nothing to process" bug).

`brain.arcade` defaults to `BRAIN_DB` inside the server process, so calling its plain
`query`/`command` from ingest would silently hit the wrong database — everything here pins the
database name explicitly.
"""
import os

from brain import arcade

# Global CONFIG / source DB (connections, selections, catalog, the shared demo snapshot, backup).
INGEST_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
# The knowledge-graph / brain DB. The GLOBAL default is `atmos_kg`; per workspace the active DB
# is `ws_<slug>_kg`, resolved per request from auth.context (see `_kg_db`).
KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")

# Where SYNCED data lands: the table the BRAIN reads (BRAIN_DB.integration_raw). Synced rows MUST
# land here for `Run AI Brain` to see them. (Was `integration_raw_v2` in the global atmos, which
# the per-workspace brain never read.)
RAW_TABLE = os.environ.get("INGEST_RAW_TABLE", "integration_raw")
# The original full payloads in the GLOBAL atmos — the schema / field-discovery reference and the
# seed for `integration_source`. NEVER written by a sync; never workspace-scoped; always preserved.
RAW_BACKUP_TABLE = "integration_raw"


def _kg_db():
    """The ACTIVE workspace's KG database (the brain's BRAIN_DB) for THIS request, or the global
    KG DB when unscoped. Read lazily from auth.context so ingest stays import-cycle-safe and picks
    up the contextvar the ASGI auth middleware sets per request."""
    try:
        from auth import context as _ctx
        return _ctx.active_kg_db() or KG_DB
    except Exception:
        return KG_DB


def q(sql, params=None):
    """Read GLOBAL config (atmos): connections, selections, catalog, source snapshot, backup."""
    return arcade.query_on(INGEST_DB, sql, params)


def cmd(sql, params=None):
    """Mutate GLOBAL config (atmos)."""
    return arcade.command_on(INGEST_DB, sql, params)


def kg_q(sql, params=None):
    """Read the ACTIVE WORKSPACE's brain DB (where synced raw data + the KG live)."""
    return arcade.query_on(_kg_db(), sql, params)


def kg_cmd(sql, params=None):
    """Mutate the ACTIVE WORKSPACE's brain DB (synced raw landing + the KG)."""
    return arcade.command_on(_kg_db(), sql, params)


def kg_q_on(kg_db, sql, params=None):
    """Read an EXPLICIT workspace KG database.

    Request handlers should normally use :func:`kg_q`, which derives the target
    from the authenticated workspace context.  Background workers do not have a
    request context, however, so they must pass the database resolved from the
    trusted workspace row rather than silently falling back to the global KG.
    """
    return arcade.query_on(kg_db or _kg_db(), sql, params)


def kg_cmd_on(kg_db, sql, params=None):
    """Mutate an EXPLICIT workspace KG database; see :func:`kg_q_on`."""
    return arcade.command_on(kg_db or _kg_db(), sql, params)
