"""A thin DBAPI shim over pg8000 that papers over ArcadeDB's two wire-protocol quirks.

WHY NOT psycopg2 (the default everywhere, including Superset): MEASURED against ArcadeDB 26.5.1's
PostgresProtocolPlugin, every psycopg2 call — including `connect()` itself — dies with
`error with status PGRES_TUPLES_OK and no message from the libpq`, and ArcadeDB logs NOTHING,
i.e. it believes it replied correctly. libpq is stricter than ArcadeDB's implementation.
**pg8000 (pure Python) connects and queries the same server perfectly**, which is why this shim
exists and why the SQLAlchemy URL must be `arcadedb://` (→ pg8000), never `postgresql://`.

QUIRK 1 — an EMPTY result set raises instead of returning no rows. ArcadeDB sends no
RowDescription when a query matches nothing, so pg8000 raises `ProgrammingError: no result set`.
Every BI tool runs filters that legitimately match nothing, so that has to become `[]`.

QUIRK 2 — everything comes back as TEXT. `SELECT count(*)` returns `'10'`, not `10`. Charts need
real numbers to aggregate, so `Cursor.description` is post-processed to advertise numeric type OIDs
when a column's values parse as numbers; the values themselves are coerced in `fetch*`.

Everything else is delegated to pg8000 untouched.
"""
from __future__ import annotations

import pg8000.dbapi as _pg

# re-export the DBAPI surface SQLAlchemy inspects
apilevel = _pg.apilevel
threadsafety = _pg.threadsafety
paramstyle = _pg.paramstyle

Error = _pg.Error
Warning = _pg.Warning
InterfaceError = _pg.InterfaceError
DatabaseError = _pg.DatabaseError
DataError = _pg.DataError
OperationalError = _pg.OperationalError
IntegrityError = _pg.IntegrityError
InternalError = _pg.InternalError
ProgrammingError = _pg.ProgrammingError
NotSupportedError = _pg.NotSupportedError

Binary = _pg.Binary
Date = _pg.Date
Time = _pg.Time
Timestamp = _pg.Timestamp
DateFromTicks = _pg.DateFromTicks
TimeFromTicks = _pg.TimeFromTicks
TimestampFromTicks = _pg.TimestampFromTicks
STRING = _pg.STRING
BINARY = _pg.BINARY
ROWID = _pg.ROWID
# pg8000 does not define the optional DBAPI type objects NUMBER/DATETIME (verified: only
# STRING/BINARY/ROWID are present). SQLAlchemy reads them off the module, so supply the standard
# OIDs rather than letting the import fail.
NUMBER = getattr(_pg, "NUMBER", 1700)      # numeric
DATETIME = getattr(_pg, "DATETIME", 1114)  # timestamp

_EMPTY_MARKERS = ("no result set", "no result", "not a query")

_INT_OID = 20      # int8
_NUM_OID = 1700    # numeric


def _is_query(sql) -> bool:
    """Does this statement return a row set? Only a query gets the empty-result placeholder."""
    if not isinstance(sql, str):
        return False
    t = sql.lstrip().lstrip("(").lstrip().lower()
    return t.startswith(("select", "with", "show", "explain", "traverse", "match"))


def _is_empty_result_error(exc) -> bool:
    return any(m in str(exc).lower() for m in _EMPTY_MARKERS)


def _coerce(v):
    """'10' -> 10, '1.5' -> 1.5, 'true' -> True. Anything else is returned untouched.

    Deliberately conservative: a value is only converted when the WHOLE string parses, so an id
    like '00123' stays a string (leading zero) and free text is never mangled.
    """
    if not isinstance(v, str) or not v:
        return v
    s = v.strip()
    if s in ("true", "false"):
        return s == "true"
    neg = s.startswith("-")
    body = s[1:] if neg else s
    if body.isdigit():
        if len(body) > 1 and body[0] == "0":
            return v                     # zero-padded → an identifier, not a number
        try:
            return int(s)
        except ValueError:
            return v
    if body.count(".") == 1:
        a, b = body.split(".")
        if a.isdigit() and b.isdigit() and (len(a) <= 1 or a[0] != "0"):
            try:
                return float(s)
            except ValueError:
                return v
    return v


class _Cursor:
    """Wraps a pg8000 cursor. Only execute/fetch/description are special-cased."""

    def __init__(self, cur):
        self._cur = cur
        self._empty = False
        self._desc_cache = None
        self._numeric_cols: set[int] = set()

    # ── passthrough ──
    def __getattr__(self, item):
        return getattr(self._cur, item)

    def __iter__(self):
        return iter(self.fetchall())

    @property
    def rowcount(self):
        return 0 if self._empty else self._cur.rowcount

    @property
    def description(self):
        if self._empty:
            return self._desc_cache
        d = self._cur.description
        if not d:
            return d
        # advertise numeric columns so SQLAlchemy/Superset treat them as metrics, not labels
        out = []
        for i, col in enumerate(d):
            col = list(col)
            if i in self._numeric_cols:
                col[1] = _NUM_OID
            out.append(tuple(col))
        return out

    def execute(self, operation, args=None, **kw):
        self._empty = False
        self._desc_cache = None
        self._numeric_cols = set()
        try:
            r = self._cur.execute(operation, args, **kw) if args is not None else self._cur.execute(operation, **kw)
        except Exception as e:                      # noqa: BLE001
            if _is_empty_result_error(e):
                # QUIRK 1: a legitimate zero-row answer. Present it as an empty result set with a
                # single anonymous column, which is what every caller can handle.
                self._mark_empty()
                return self
            raise
        # ArcadeDB does not always RAISE on a zero-row answer — for a SELECT that matches nothing it
        # can also return success with NO RowDescription, i.e. `description is None`. SQLAlchemy
        # reads that as "this statement returns no rows at all" and raises ResourceClosedError from
        # fetchall() before our fetch handling is ever reached. So a SELECT with no description gets
        # the same placeholder treatment. Gated on the statement actually being a query: for an
        # INSERT/UPDATE/DDL a null description is CORRECT and must be left alone.
        if self._cur.description is None and _is_query(operation):
            self._mark_empty()
            return self
        self._sniff_numeric()
        return r

    def _mark_empty(self):
        self._empty = True
        self._desc_cache = [("?column?", 25, None, None, None, None, None)]

    def executemany(self, operation, seq):
        return self._cur.executemany(operation, seq)

    def _sniff_numeric(self):
        """Peek at nothing — decide per column lazily from the first fetched row instead."""
        self._numeric_cols = set()

    def _rows(self, rows):
        if not rows:
            return rows
        first = rows[0]
        # decide once, from the first row: a column is numeric only if it actually parsed to one
        if not self._numeric_cols:
            for i, v in enumerate(first):
                if isinstance(v, str) and isinstance(_coerce(v), (int, float)) and not isinstance(_coerce(v), bool):
                    self._numeric_cols.add(i)
        out = []
        for row in rows:
            out.append(type(row)(_coerce(v) if i in self._numeric_cols else v for i, v in enumerate(row))
                       if not isinstance(row, tuple)
                       else tuple(_coerce(v) if i in self._numeric_cols else v for i, v in enumerate(row)))
        return out

    def fetchone(self):
        if self._empty:
            return None
        r = self._cur.fetchone()
        if r is None:
            return None
        return self._rows([r])[0]

    def fetchmany(self, size=None):
        if self._empty:
            return []
        try:
            rows = self._cur.fetchmany(size) if size is not None else self._cur.fetchmany()
        except Exception as e:                      # noqa: BLE001
            if _is_empty_result_error(e):
                return []
            raise
        return self._rows(rows)

    def fetchall(self):
        if self._empty:
            return []
        try:
            rows = self._cur.fetchall()
        except Exception as e:                      # noqa: BLE001
            if _is_empty_result_error(e):
                return []
            raise
        return self._rows(rows)

    def close(self):
        try:
            self._cur.close()
        except Exception:                           # noqa: BLE001
            pass


class _Connection:
    def __init__(self, conn):
        self._conn = conn

    def __getattr__(self, item):
        return getattr(self._conn, item)

    def cursor(self, *a, **kw):
        return _Cursor(self._conn.cursor(*a, **kw))

    def close(self):
        try:
            self._conn.close()
        except Exception:                           # noqa: BLE001
            pass


def connect(*args, **kwargs):
    # `sslmode` is a libpq concept; ArcadeDB's endpoint has no TLS and pg8000 has no such kwarg.
    kwargs.pop("sslmode", None)
    return _Connection(_pg.connect(*args, **kwargs))
