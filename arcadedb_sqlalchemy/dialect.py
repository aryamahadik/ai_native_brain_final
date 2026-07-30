"""SQLAlchemy dialect for ArcadeDB over its PostgreSQL wire protocol — `arcadedb://`.

This exists because ArcadeDB speaks *enough* Postgres to run queries but almost none of the
Postgres *catalog*, and SQLAlchemy's stock `postgresql` dialect introspects the catalog before it
will do anything at all. MEASURED against ArcadeDB 26.5.1:

  WORKS                                    FAILS
  -----------------------------------      ------------------------------------------------
  SELECT ... WHERE / GROUP BY / ORDER BY   pg_catalog.version()   (SQLAlchemy's FIRST call)
  subqueries, aliases, expressions         current_schema()
  count(*), aggregates                     information_schema.*
  SELECT version()      (unqualified)      pg_class / pg_catalog.*
  SELECT * FROM schema:types               CAST(x AS INTEGER)

So `create_engine("postgresql+pg8000://…")` dies in `dialect.initialize()` before running a single
user query. Everything below replaces catalog access with ArcadeDB's own `schema:types` metadata
and hard-codes the handful of facts SQLAlchemy would otherwise probe for.

INTROSPECTION IS A UNION, not a lookup. ArcadeDB is schemaless: `users` has 10 rows but declares
only 4 properties (email, google_sub, id, is_admin) — the rest exist only on the records. Reporting
just the declared ones would hide most columns from the chart builder, so `get_columns()` unions the
declared properties with the keys actually present in a sampled row.
"""
from __future__ import annotations

import ast

from sqlalchemy import types as sqltypes
from sqlalchemy.dialects.postgresql.base import PGIdentifierPreparer
from sqlalchemy.dialects.postgresql.pg8000 import PGDialect_pg8000

from . import dbapi as _dbapi


class ArcadeDBIdentifierPreparer(PGIdentifierPreparer):
    """ArcadeDB quotes with BACKTICKS. Double quotes are not just unsupported — they are actively
    WRONG, and silently so:

        SELECT count(*) FROM "users"   -> syntax error
        SELECT "email" FROM users      -> returns the literal string 'email' for every row (!)

    The second one is the dangerous case: SQLAlchemy quotes identifiers by default, so a chart on a
    column whose name needs quoting would have rendered a column full of its own name instead of the
    data, with no error anywhere. Both verified against ArcadeDB 26.5.1.
    """
    initial_quote = "`"
    final_quote = "`"
    escape_quote = "`"
    escape_to_quote = "``"

    def format_table(self, table, use_schema=True, name=None):
        """NEVER render a schema prefix. ArcadeDB has no schemas — a type is addressed by bare
        name — so `SELECT ... FROM public.signal_clean` fails with
        `Type with name 'public' was not found`. We still REPORT a schema called "public" from
        get_schema_names(), because Superset requires datasets to have one; it just must not reach
        the generated SQL."""
        return super().format_table(table, use_schema=False, name=name)

    def format_schema(self, name):
        return ""

# ArcadeDB type names (schema:types → properties[].type) → SQLAlchemy types
_TYPE_MAP = {
    "STRING": sqltypes.String,
    "INTEGER": sqltypes.Integer,
    "LONG": sqltypes.BigInteger,
    "SHORT": sqltypes.SmallInteger,
    "BYTE": sqltypes.SmallInteger,
    "FLOAT": sqltypes.Float,
    "DOUBLE": sqltypes.Float,
    "DECIMAL": sqltypes.Numeric,
    "BOOLEAN": sqltypes.Boolean,
    "DATE": sqltypes.Date,
    "DATETIME": sqltypes.DateTime,
    "BINARY": sqltypes.LargeBinary,
    "LIST": sqltypes.String,
    "MAP": sqltypes.String,
    "EMBEDDED": sqltypes.String,
    "LINK": sqltypes.String,
}


def _py_type(v):
    if isinstance(v, bool):
        return sqltypes.Boolean
    if isinstance(v, int):
        return sqltypes.BigInteger
    if isinstance(v, float):
        return sqltypes.Float
    return sqltypes.String


def _parse_props(raw):
    """`schema:types.properties` arrives as a python-repr STRING (or already a list)."""
    if isinstance(raw, list):
        return raw
    if not raw or not isinstance(raw, str):
        return []
    try:
        v = ast.literal_eval(raw)
    except (ValueError, SyntaxError):
        return []
    while isinstance(v, list) and len(v) == 1 and isinstance(v[0], list):
        v = v[0]                      # the driver nests it one level deep
    return v if isinstance(v, list) else []


class ArcadeDBDialect(PGDialect_pg8000):
    name = "arcadedb"
    driver = "arcadedb"
    supports_statement_cache = False
    preparer = ArcadeDBIdentifierPreparer

    # ArcadeDB has no sequences/serial/RETURNING, and asking costs a failed catalog query
    supports_sequences = False
    postfetch_lastrowid = False
    implicit_returning = False
    supports_native_boolean = True
    supports_comments = False
    supports_default_values = False
    supports_empty_insert = False
    supports_multivalues_insert = False
    supports_is_distinct_from = False

    @classmethod
    def import_dbapi(cls):
        return _dbapi

    # SQLAlchemy 1.4 spelling (Superset 3.x/4.x may still call this)
    @classmethod
    def dbapi(cls):
        return _dbapi

    def create_connect_args(self, url):
        args, kw = super().create_connect_args(url)
        kw.pop("sslmode", None)          # libpq-only; pg8000 rejects it
        return args, kw

    # ── the probes that kill the stock dialect ──────────────────────────────────────────────────
    def _get_server_version_info(self, connection):
        """Stock PG runs `select pg_catalog.version()`; ArcadeDB only answers UNQUALIFIED
        `version()` and returns its own build string. We report a plausible modern PG so
        SQLAlchemy/Superset take their normal code paths, and never parse ArcadeDB's build id."""
        return (13, 0)

    def _get_default_schema_name(self, connection):
        return "public"               # `current_schema()` is not implemented

    def initialize(self, connection):
        """Execute NOTHING here. Every line of PGDialect.initialize (and DefaultDialect's, which
        probes the default isolation level) is a statement ArcadeDB rejects — and a REJECTED
        STATEMENT KILLS THE CONNECTION: verified that after one failing `SELECT current_schema()`
        the very next query on the same connection dies with `network error` / `unexecuted cursor`.
        That is what made the engine appear to connect and then fail on the user's first query.
        So every attribute the rest of SQLAlchemy reads is set by hand."""
        self.server_version_info = (13, 0)
        self.default_schema_name = "public"
        self.default_isolation_level = "AUTOCOMMIT"
        self._backslash_escapes = False
        self.supports_smallserial = False
        self._supports_create_index_concurrently = False
        self._supports_drop_index_concurrently = False
        self.supports_identity_columns = False
        self.returns_native_bytes = True
        self.max_identifier_length = 63

    # Also statement-free: PG asks the server for these, ArcadeDB has no such settings.
    def get_isolation_level(self, dbapi_connection):
        return "AUTOCOMMIT"

    def get_default_isolation_level(self, dbapi_connection):
        return "AUTOCOMMIT"

    def set_isolation_level(self, dbapi_connection, level):
        return None                      # ArcadeDB autocommits; nothing to set

    # ── introspection, from ArcadeDB's own metadata ─────────────────────────────────────────────
    def _types(self, connection):
        rows = connection.exec_driver_sql(
            "SELECT name, type, records, properties FROM schema:types"
        ).fetchall()
        return rows or []

    def get_schema_names(self, connection, **kw):
        return ["public"]

    def get_table_names(self, connection, schema=None, **kw):
        out = []
        for r in self._types(connection):
            name = r[0]
            kind = (r[1] or "").lower()
            # documents + vertices are TABLES; edges are relationships and are exposed as views so
            # they still appear in Superset's picker without polluting the table list.
            if kind in ("document", "vertex") and name and not name.startswith("_"):
                out.append(name)
        return sorted(out)

    def get_view_names(self, connection, schema=None, **kw):
        return sorted(r[0] for r in self._types(connection)
                      if (r[1] or "").lower() == "edge" and r[0] and not r[0].startswith("_"))

    def get_temp_table_names(self, connection, schema=None, **kw):
        return []

    def get_temp_view_names(self, connection, schema=None, **kw):
        return []

    def has_table(self, connection, table_name, schema=None, **kw):
        return any(r[0] == table_name for r in self._types(connection))

    def has_sequence(self, connection, sequence_name, schema=None, **kw):
        return False

    def get_columns(self, connection, table_name, schema=None, **kw):
        """Declared properties ∪ the keys of one real record (ArcadeDB is schemaless — see header)."""
        cols: dict[str, dict] = {}
        for r in self._types(connection):
            if r[0] != table_name:
                continue
            for p in _parse_props(r[3]):
                if not isinstance(p, dict) or not p.get("name"):
                    continue
                t = _TYPE_MAP.get(str(p.get("type") or "").upper(), sqltypes.String)
                cols[p["name"]] = {"name": p["name"], "type": t(), "nullable": True,
                                   "default": None, "autoincrement": False}
            break
        # sample a record for the undeclared columns
        try:
            res = connection.exec_driver_sql(f"SELECT * FROM `{table_name}` LIMIT 1")
            keys = list(res.keys())
            row = res.fetchone()
            for i, k in enumerate(keys):
                # '@rid'/'@type'/'@cat' are ArcadeDB internals; '?column?' is the placeholder
                # our DBAPI shim synthesises when a type is EMPTY (no RowDescription is sent).
                if not k or k in cols or k.startswith("@") or k == "?column?":
                    continue
                v = row[i] if row is not None and i < len(row) else None
                cols[k] = {"name": k, "type": _py_type(v)(), "nullable": True,
                           "default": None, "autoincrement": False}
        except Exception:                 # noqa: BLE001 — an empty/odd type still yields declared cols
            pass
        if not cols:
            # Superset refuses a dataset with zero columns; every ArcadeDB record has @rid.
            cols["@rid"] = {"name": "@rid", "type": sqltypes.String(), "nullable": True,
                            "default": None, "autoincrement": False}
        return list(cols.values())

    # ArcadeDB exposes none of these through SQL, and Superset only needs them to not raise.
    def get_pk_constraint(self, connection, table_name, schema=None, **kw):
        return {"constrained_columns": [], "name": None}

    def get_foreign_keys(self, connection, table_name, schema=None, **kw):
        return []

    def get_indexes(self, connection, table_name, schema=None, **kw):
        return []

    def get_unique_constraints(self, connection, table_name, schema=None, **kw):
        return []

    def get_check_constraints(self, connection, table_name, schema=None, **kw):
        return []

    def get_table_comment(self, connection, table_name, schema=None, **kw):
        return {"text": None}

    def do_rollback(self, dbapi_connection):
        try:
            dbapi_connection.rollback()
        except Exception:                 # noqa: BLE001 — ArcadeDB autocommits; rollback may 'fail'
            pass


dialect = ArcadeDBDialect
