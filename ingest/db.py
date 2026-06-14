"""DB access for the ingest layer — EXPLICIT database targeting.

The ingest layer is the canonical landing zone: connections, connection_streams and
integration_raw all live in `atmos` (the server's `ARCADEDB_DATABASE`). The knowledge graph
the chat/investigation reads lives in `atmos_kg` (the brain's `BRAIN_DB`).

`brain.arcade` defaults to `BRAIN_DB` (=`atmos_kg`) inside the server process, so calling its
plain `query`/`command` from ingest would silently hit the WRONG database. Everything here
pins the database name, so ingest writes always land in `atmos` and the purge can reach both.
"""
import os

from brain import arcade

# the ingest / landing DB (where the UI saves connections + selections, and sync writes raw)
INGEST_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
# the knowledge-graph / read DB the chat + investigation consume
KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")

# Where SYNCED data lands. `integration_raw` is kept as an untouched BACKUP of the original
# payloads (and is still the schema/field-discovery reference); new syncs write to RAW_TABLE.
RAW_TABLE = os.environ.get("INGEST_RAW_TABLE", "integration_raw_v2")   # active landing (exact copy)
RAW_BACKUP_TABLE = "integration_raw"                                   # frozen backup / schema reference


def q(sql, params=None):
    """Read from the ingest DB (atmos)."""
    return arcade.query_on(INGEST_DB, sql, params)


def cmd(sql, params=None):
    """Mutate the ingest DB (atmos)."""
    return arcade.command_on(INGEST_DB, sql, params)


def kg_q(sql, params=None):
    """Read from the knowledge-graph DB (atmos_kg)."""
    return arcade.query_on(KG_DB, sql, params)


def kg_cmd(sql, params=None):
    """Mutate the knowledge-graph DB (atmos_kg)."""
    return arcade.command_on(KG_DB, sql, params)
