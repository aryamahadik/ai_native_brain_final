"""Self-contained ArcadeDB HTTP client for the ingestion half.

Deliberately a SEPARATE file from `brain/arcade.py` (same proven pooled-client + `:name`-param
+ `BatchWriter` design) so `ingest/` never imports `brain/`. Used for the control-plane tables
(`connections`, `connection_streams`, `integration_streams`, `integrations`, `sync_runs`,
`sync_run_streams`) and for `integration_raw` writes.
"""
import atexit
import json
import re
import time

import httpx

from . import config


class ArcadeError(RuntimeError):
    """Raised when ArcadeDB rejects a statement or is unreachable."""


_CLIENT = None


def _client():
    global _CLIENT
    if _CLIENT is None:
        _CLIENT = httpx.Client(
            auth=config.ARCADE_AUTH, timeout=config.HTTP_TIMEOUT,
            limits=httpx.Limits(max_keepalive_connections=8, max_connections=16),
        )
    return _CLIENT


@atexit.register
def _close_client():
    global _CLIENT
    if _CLIENT is not None:
        try:
            _CLIENT.close()
        finally:
            _CLIENT = None


def _post(kind, sql, params=None, language="sql"):
    body = {"command": sql, "language": language}
    if params:
        body["params"] = params
    url = f"{config.ARCADE_URL}/api/v1/{kind}/{config.ARCADE_DB}"

    last_exc = None
    for attempt in range(config.HTTP_RETRIES):
        try:
            r = _client().post(url, json=body)
        except (httpx.ConnectError, httpx.ReadTimeout, httpx.RemoteProtocolError,
                httpx.ConnectTimeout, httpx.PoolTimeout, httpx.WriteError) as e:
            last_exc = e
            if attempt < config.HTTP_RETRIES - 1:
                time.sleep(config.HTTP_BACKOFF * (2 ** attempt))
            continue

        if r.status_code >= 400:
            detail = r.text
            try:
                j = r.json()
                detail = (f"{j.get('error', '')}: {j.get('detail', '')}").strip(": ") or detail
            except Exception:
                pass
            raise ArcadeError(f"ArcadeDB {kind} HTTP {r.status_code} — {detail}\nSQL: {sql[:500]}")

        try:
            j = r.json()
        except Exception as e:
            raise ArcadeError(f"ArcadeDB returned non-JSON: {r.text[:300]}") from e

        if isinstance(j, dict) and j.get("error"):
            raise ArcadeError(f"ArcadeDB error — {j.get('error')}: {j.get('detail', '')}\nSQL: {sql[:500]}")
        return j.get("result", []) if isinstance(j, dict) else []

    raise ArcadeError(f"ArcadeDB unreachable after {config.HTTP_RETRIES} attempts ({last_exc}) — URL: {url}")


def query(sql, params=None):
    """Run a read query, returning the result list (possibly empty)."""
    return _post("query", sql, params)


def command(sql, params=None):
    """Run a single mutation, returning the result list."""
    return _post("command", sql, params)


def script(sql, params=None):
    """Run a multi-statement `sqlscript` (statements joined by ';') in ONE request."""
    return _post("command", sql, params, language="sqlscript")


def count(sql, params=None):
    rows = query(sql, params)
    if rows and isinstance(rows[0], dict):
        if "c" in rows[0]:
            return int(rows[0]["c"] or 0)
        for v in rows[0].values():
            if isinstance(v, (int, float)):
                return int(v)
    return 0


def one(sql, params=None):
    """First row of a query, or None."""
    rows = query(sql, params)
    return rows[0] if rows else None


def content_insert_sql(table, doc):
    """A param-free, json-escaped `INSERT INTO <table> CONTENT {..}` statement (batch-safe)."""
    return f"INSERT INTO {table} CONTENT " + json.dumps(doc, ensure_ascii=False, default=str)


class BatchWriter:
    """Buffer parameterized mutations and flush them as ArcadeDB `sqlscript` batches — one HTTP
    round-trip per ~WRITE_BATCH statements instead of one per row. Param-safe (per-statement
    `:params` renamed uniquely + merged). On a batch error, falls back to running statements one
    by one so a genuinely bad statement fails loudly (strict) or is skipped+counted (tolerant)."""

    def __init__(self, batch_size=None, tolerant=False):
        self.batch_size = max(1, int(batch_size or config.WRITE_BATCH or 200))
        self.tolerant = tolerant
        self._buf = []
        self.written = 0
        self.flushes = 0
        self.errors = 0

    def add(self, sql, params=None):
        self._buf.append((sql, params or {}))
        if len(self._buf) >= self.batch_size:
            self.flush()

    def insert(self, table, doc):
        self.add(content_insert_sql(table, doc), None)

    def flush(self):
        if not self._buf:
            return
        buf, self._buf = self._buf, []
        try:
            sqlscript, merged = self._render(buf)
            script(sqlscript, merged or None)
        except ArcadeError:
            for sql, params in buf:
                try:
                    command(sql, params or None)
                except ArcadeError:
                    if not self.tolerant:
                        raise
                    self.errors += 1
        self.written += len(buf)
        self.flushes += 1

    @staticmethod
    def _render(buf):
        parts, merged = [], {}
        for i, (sql, params) in enumerate(buf):
            if params:
                for k in sorted(params, key=len, reverse=True):
                    uk = f"{k}__b{i}"
                    sql = re.sub(r":" + re.escape(k) + r"(?![A-Za-z0-9_])", ":" + uk, sql)
                    merged[uk] = params[k]
            parts.append(sql)
        return ";\n".join(parts), merged

    def __enter__(self):
        return self

    def __exit__(self, exc_type, *_):
        if exc_type is None:
            self.flush()
        return False
