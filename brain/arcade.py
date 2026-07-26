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


# Transient WRITE conflicts — safe to retry with backoff (a sqlscript batch is ONE atomic
# transaction, so a retry can never double-apply).
#
# MEASURED BUG (2026-07-25): the old pattern `ConcurrentModification` (one word) did NOT match
# what ArcadeDB 26.5 actually emits — "Cannot execute command: **Concurrent modification** on page
# PageId(atmos_kg/177/8282) ... **Please retry the operation**" (two words, lowercase m). It is
# ALSO returned as HTTP **503**, and the old `_post` raised on any `status_code >= 400` BEFORE ever
# consulting this pattern — so the retry path was unreachable for the one error it exists to handle.
# Consequence: a routine page-version conflict aborted the whole sqlscript, BatchWriter fell back to
# per-statement writes (~200x slower, each an unindexed scan), and the stage effectively hung. The
# real run log showed **310** such fallbacks. Both halves are fixed: this pattern now matches the
# real text (incl. the DB's own "Please retry" instruction), and `_post` retries retryable HTTP
# statuses instead of raising. This is NOT single-writer-only: ArcadeDB's page/LSM-index maintenance
# conflicts with our own multi-bucket batches.
_TRANSIENT_CONFLICT = re.compile(
    r"concurrent\s*modification"          # "Concurrent modification on page ..." (the real one)
    r"|please\s+retry"                    # ArcadeDB explicitly telling us to retry
    r"|duplicated\s*key"
    r"|need\s*retry"
    r"|record .*(was|has been) (modified|deleted)"
    r"|MVCC"
    r"|timeout on acquiring lock|lock is not available|database is (closed|offline)",
    re.IGNORECASE)

# HTTP statuses that are transient by definition. 503 is what ArcadeDB returns for a page-version
# conflict; 409 is a conflict; 429/500/502/504 are standard transient server-side conditions.
# A 4xx that is NOT in this set (e.g. 400 bad SQL) must still fail loudly and immediately.
_RETRYABLE_STATUS = frozenset({409, 429, 500, 502, 503, 504})

# PERMANENT failures that ArcadeDB reports as HTTP 500. Retrying these is pure waste: the answer
# cannot change, and the full backoff ladder (_CONFLICT_RETRIES=6, capped full-jitter) turns an
# instant, deterministic error into SECONDS of dead time on the request path.
# MEASURED: a single query against a DB missing the type returned
#   "HTTP 500 — Error on transaction commit: Type with name 'initiatives' was not found"
# in ~4ms, then slept 5 times ≈ 6.0s before finally raising — burned on EVERY Act cockpit load.
# Deliberately narrow (schema-shape + SQL-parse errors only), and _TRANSIENT_CONFLICT is always
# consulted FIRST, so every existing retry behaviour is preserved bit-for-bit.
_PERMANENT_ERROR = re.compile(
    r"was not found"                      # "Type with name 'x' was not found" / property not found
    r"|not found in the schema"
    r"|mismatched input"                  # SQL parse (the reserved-word/multi-SET traps)
    r"|no viable alternative"
    r"|error parsing query"
    r"|unknown (?:type|property|function|class)",
    re.IGNORECASE)

_CONFLICT_RETRIES = int(os.environ.get("ARCADE_CONFLICT_RETRIES", "6"))
# -1 = unbounded. See the long note in _post() — ArcadeDB silently caps HTTP query results at
# 20,000 rows unless the request body says otherwise.
_ROW_LIMIT = int(os.environ.get("ARCADE_ROW_LIMIT", "-1"))
_BACKOFF_CAP = float(os.environ.get("ARCADE_BACKOFF_CAP", "4.0"))


def _backoff(attempt):
    """Exponential backoff with FULL JITTER, capped.

    Jitter is not cosmetic here: without it, N contending writers retry in lockstep and collide
    again on the same page (the classic thundering herd). Random spread is what actually breaks
    the collision cycle."""
    import random
    return random.uniform(0, min(_BACKOFF_CAP, config.HTTP_BACKOFF * (2 ** attempt)))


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


def _post(kind, sql, params=None, language="sql", db=None, row_limit=None):
    body = {"command": sql, "language": language}
    if params:
        body["params"] = params
    if kind == "query":
        # ── THE 20,000-ROW SILENT TRUNCATION (fixed 2026-07-25) ───────────────────────────
        # ArcadeDB's HTTP query API applies a DEFAULT limit of 20000 rows, and the request
        # body's `limit` field is the ONLY way to override it. An explicit SQL `LIMIT 200000`
        # does NOT help — the transport cap wins. MEASURED on the live DB (87,214
        # candidate_triples):
        #     arcade.query("SELECT triple_id FROM candidate_triples")               -> 20000
        #     arcade.query("SELECT triple_id FROM candidate_triples LIMIT 200000")  -> 20000
        #     raw body limit=100000 / limit=-1                                      -> 87214
        # Consequence before this fix: every SELECT returning >20k rows was SILENTLY
        # truncated with no error and no warning — stage3 saw 20,000 of 67,049 resolved
        # triples (~70% of the graph never written), stage4's MENTIONS scan saw 20,000 of
        # 24,706 (19% of entity topic-votes missing), and the read path's "exact count"
        # tools (evidence_tools) were wrong above 20k. This was already firing at 12,966
        # rows — it is NOT a future scale problem.
        # -1 = unbounded (verified to return the full 87,214). Callers that genuinely want a
        # bound pass row_limit= explicitly; ARCADE_ROW_LIMIT is the global escape hatch.
        body["limit"] = int(row_limit if row_limit is not None else _ROW_LIMIT)
    url = f"{config.ARCADE_URL}/api/v1/{kind}/{db or config.ARCADE_DB}"

    # A page-version conflict is genuinely transient and often needs more than the 3 attempts a
    # connection error gets — under a heavy batch write the same page can be contended repeatedly.
    # Knob: ARCADE_CONFLICT_RETRIES.
    attempts = max(config.HTTP_RETRIES, _CONFLICT_RETRIES)
    last_exc = None
    for attempt in range(attempts):
        try:
            # Reads get the short timeout; MUTATIONS get HTTP_TIMEOUT_WRITE — a bulk DELETE in
            # a stage reset can legitimately run for minutes at 500k rows.
            _to = config.HTTP_TIMEOUT if kind == "query" else getattr(
                config, "HTTP_TIMEOUT_WRITE", config.HTTP_TIMEOUT)
            r = _client().post(url, json=body, timeout=_to)
        except (httpx.ConnectError, httpx.ReadTimeout, httpx.RemoteProtocolError,
                httpx.ConnectTimeout, httpx.PoolTimeout, httpx.WriteError) as e:
            last_exc = e
            # A READ TIMEOUT on a mutation is NOT a lost connection — the statement may still be
            # executing server-side. Re-firing an expensive DELETE 6 times just multiplies the
            # load that caused the timeout (observed: 6 x 30s of futile retries before failing).
            # Give a timed-out write ONE retry, not the full budget.
            _is_timeout = isinstance(e, (httpx.ReadTimeout, httpx.WriteTimeout))
            _budget = 2 if (_is_timeout and kind != "query") else config.HTTP_RETRIES
            if attempt < _budget - 1:
                time.sleep(_backoff(attempt))
                continue
            break

        if r.status_code >= 400:
            detail = r.text
            try:
                j = r.json()
                detail = (f"{j.get('error', '')}: {j.get('detail', '')}").strip(": ") or detail
            except Exception:
                pass
            # RETRY a transient server-side condition instead of aborting the batch. Identified by
            # the HTTP status OR the message text (ArcadeDB returns its page-conflict as a 503 whose
            # body literally says "Please retry the operation"). Retrying an ATOMIC sqlscript that
            # failed is safe — nothing was applied, so it can never double-apply.
            # Transient wins outright (unchanged). Otherwise a retryable STATUS still retries —
            # unless the body proves the failure is permanent (missing type/property, bad SQL),
            # where the retry ladder only adds seconds of latency to a certain failure.
            _transient = bool(_TRANSIENT_CONFLICT.search(detail))
            _permanent = (not _transient) and bool(_PERMANENT_ERROR.search(detail))
            if (_transient or (r.status_code in _RETRYABLE_STATUS and not _permanent)) \
                    and attempt < attempts - 1:
                last_exc = ArcadeError(f"HTTP {r.status_code} — {detail[:200]}")
                time.sleep(_backoff(attempt))
                continue
            raise ArcadeError(f"ArcadeDB {kind} HTTP {r.status_code} — {detail}\nSQL: {sql[:500]}")

        try:
            j = r.json()
        except Exception as e:
            raise ArcadeError(f"ArcadeDB returned non-JSON: {r.text[:300]}") from e

        if isinstance(j, dict) and j.get("error"):
            err = f"{j.get('error')}: {j.get('detail', '')}"
            # retry a transient write conflict (MVCC / concurrent unique-key race) with backoff;
            # everything else fails loudly with the offending SQL.
            if _TRANSIENT_CONFLICT.search(err) and attempt < attempts - 1:
                last_exc = ArcadeError(err)
                time.sleep(_backoff(attempt))
                continue
            raise ArcadeError(f"ArcadeDB error — {err}\nSQL: {sql[:500]}")
        return j.get("result", []) if isinstance(j, dict) else []

    raise ArcadeError(
        f"ArcadeDB unreachable/contended after {attempts} attempts ({last_exc}) — URL: {url}"
    )


def query(sql, params=None, row_limit=None):
    """Run a read query, returning the result list (possibly empty).

    Returns ALL matching rows by default. Pass row_limit=N only when a bound is genuinely
    wanted — note that ArcadeDB's own default would otherwise cap the result at 20,000 rows
    with no error (see _post)."""
    return _post("query", sql, params, row_limit=row_limit)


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
def query_on(db, sql, params=None, row_limit=None):
    """Run a read query against a SPECIFIC database (unbounded by default — see query())."""
    return _post("query", sql, params, db=db, row_limit=row_limit)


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
