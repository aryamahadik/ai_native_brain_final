"""Minimal, robust ArcadeDB HTTP client for the brain pipeline.

Mirrors server.py's :name-parameter convention, but adds connection retry and
turns ArcadeDB's error responses into a typed exception instead of a bare HTTP
status, so callers can fail loudly with the offending SQL attached.

Performance: a single pooled `httpx.Client` (keep-alive) is reused for the whole
process — the old per-call `httpx.post` opened and tore down a TCP connection on
EVERY call (~50ms wasted/call). `BatchWriter` + `script()` collapse the pipeline's
per-row write loops into ArcadeDB `sqlscript` batches (one HTTP round-trip per
~KG_WRITE_BATCH statements instead of one per row), which is the single biggest
KG-build speedup. Parameters stay `:name`-bound (escape-safe) even inside a batch.
"""
import atexit
import os
import json
import re
import time

import httpx

from . import config


class ArcadeError(RuntimeError):
    """Raised when ArcadeDB rejects a statement or is unreachable."""


# Transient WRITE conflicts under concurrency — safe to retry with backoff (a sqlscript batch is one
# atomic transaction, so a retry never double-applies). NEVER occurs single-writer, so this is a no-op
# for the current pipeline and the concurrency-safety foundation for parallel writers (Phase 4).
_TRANSIENT_CONFLICT = re.compile(
    r"ConcurrentModification|DuplicatedKey|NeedRetry|record .*(was|has been) (modified|deleted)|MVCC",
    re.IGNORECASE)


# ── pooled client ────────────────────────────────────────────────────────────
_CLIENT = None


def _client():
    """One reused keep-alive client for the whole process (no per-call reconnect).

    Pool sizing: this client started life serving only the BATCH pipeline (a couple of worker threads
    doing big sqlscript writes), where 16 connections was plenty. It is now the shared client for EVERY
    API request too — auth resolution plus pages / initiatives / calendar / act / meetings / products /
    storage / activity, which each used to carry their own per-call `httpx.post`. A page load fires ~20
    parallel requests × several queries each, so a 16-connection ceiling turns into request queuing —
    trading the old per-call handshake cost for pool contention. Sized from measurement (32 concurrent
    threads on the real DB): the DB itself is comfortable at this concurrency, so let the pool match the
    server's own thread budget (anyio's default threadpool is 40) instead of throttling below it.
    Knob: ARCADE_MAX_CONNECTIONS."""
    global _CLIENT
    if _CLIENT is None:
        _max = int(os.environ.get("ARCADE_MAX_CONNECTIONS", "64"))
        _CLIENT = httpx.Client(
            auth=config.ARCADE_AUTH, timeout=config.HTTP_TIMEOUT,
            limits=httpx.Limits(max_keepalive_connections=max(8, _max // 2), max_connections=_max),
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


def _post(kind, sql, params=None, language="sql", db=None):
    body = {"command": sql, "language": language}
    if params:
        body["params"] = params
    url = f"{config.ARCADE_URL}/api/v1/{kind}/{db or config.ARCADE_DB}"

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
            err = f"{j.get('error')}: {j.get('detail', '')}"
            # retry a transient write conflict (MVCC / concurrent unique-key race) with backoff;
            # everything else fails loudly with the offending SQL.
            if _TRANSIENT_CONFLICT.search(err) and attempt < config.HTTP_RETRIES - 1:
                last_exc = ArcadeError(err)
                time.sleep(config.HTTP_BACKOFF * (2 ** attempt))
                continue
            raise ArcadeError(f"ArcadeDB error — {err}\nSQL: {sql[:500]}")
        return j.get("result", []) if isinstance(j, dict) else []

    raise ArcadeError(
        f"ArcadeDB unreachable after {config.HTTP_RETRIES} attempts ({last_exc}) — URL: {url}"
    )


def query(sql, params=None):
    """Run a read query, returning the result list (possibly empty)."""
    return _post("query", sql, params)


def command(sql, params=None):
    """Run a single mutation, returning the result list."""
    return _post("command", sql, params)


def script(sql, params=None):
    """Run a multi-statement `sqlscript` (statements joined by ';') in ONE request."""
    return _post("command", sql, params, language="sqlscript")


# ── DB-targeted variants ─────────────────────────────────────────────────────
# Same pooled client + retry, but the caller picks the database explicitly. Used by the
# ingest layer (which targets `atmos`, NOT the brain's BRAIN_DB default of `atmos_kg`) and
# by the per-integration purge (which must reach BOTH `atmos` and `atmos_kg`).
def query_on(db, sql, params=None):
    """Run a read query against a SPECIFIC database."""
    return _post("query", sql, params, db=db)


def command_on(db, sql, params=None):
    """Run a single mutation against a SPECIFIC database."""
    return _post("command", sql, params, db=db)


def script_on(db, sql, params=None):
    """Run an atomic multi-statement SQL script against a SPECIFIC database."""
    return _post("command", sql, params, language="sqlscript", db=db)




def count(sql, params=None):
    """Run a `count(*) as c` style query and return the integer."""
    rows = query(sql, params)
    if rows and isinstance(rows[0], dict):
        if "c" in rows[0]:
            return int(rows[0]["c"] or 0)
        for v in rows[0].values():
            if isinstance(v, (int, float)):
                return int(v)
    return 0


def content_insert_sql(table, doc):
    """A param-free, json-escaped `INSERT INTO <table> CONTENT {..}` statement (batch-safe)."""
    return f"INSERT INTO {table} CONTENT " + json.dumps(doc, ensure_ascii=False, default=str)


_PARAM_TOKEN = ":{}"


class BatchWriter:
    """Buffer parameterized mutations and flush them as ArcadeDB `sqlscript` batches — one HTTP
    round-trip per ~KG_WRITE_BATCH statements instead of one per row (the pipeline's #1 cost).

    Param-safe: each buffered statement's `:params` are renamed uniquely (`:k` -> `:k__bN`) and
    merged into one shared params map, so escaping is still handled by ArcadeDB (proven on
    quotes/unicode). On a batch error it falls back to running the buffered statements one by
    one, so a genuinely bad statement still fails loudly while the rest apply. Use as a context
    manager (auto-flush on clean exit) or call `flush()` explicitly before relying on the writes.
    """

    def __init__(self, batch_size=None, tolerant=False):
        self.batch_size = max(1, int(batch_size or getattr(config, "KG_WRITE_BATCH", 200) or 200))
        self.tolerant = tolerant   # on the individual fallback, skip+count a bad stmt vs raise
        self._buf = []      # list of (sql, params)
        self.written = 0
        self.flushes = 0
        self.errors = 0

    def add(self, sql, params=None):
        """Buffer one parameterized statement; auto-flushes at batch_size."""
        self._buf.append((sql, params or {}))
        if len(self._buf) >= self.batch_size:
            self.flush()

    def insert(self, table, doc):
        """Buffer a CONTENT insert (param-free, json-escaped)."""
        self.add(content_insert_sql(table, doc), None)

    def flush(self):
        if not self._buf:
            return
        buf, self._buf = self._buf, []
        try:
            sqlscript, merged = self._render(buf)
            script(sqlscript, merged or None)
        except ArcadeError as _batch_err:
            # the batch is atomic, so nothing applied — re-run individually. A genuinely bad
            # statement raises loudly (strict) or is skipped+counted (tolerant); the rest apply.
            # Visibility: a systematic failure here silently degrades writes ~len(buf)x (batch → serial).
            print(f"[arcade] BatchWriter: batch of {len(buf)} statements failed, falling back to "
                  f"per-statement writes (~{len(buf)}x slower) — {_batch_err}")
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
                # rename longest keys first so ':x' can't clobber ':xy'; the lookahead stops
                # ':x' from matching inside ':xy' or an already-renamed ':x__b0'.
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
