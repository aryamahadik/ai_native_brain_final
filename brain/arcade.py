"""Minimal, robust ArcadeDB HTTP client for the brain pipeline.

Mirrors server.py's :name-parameter convention, but adds connection retry and
turns ArcadeDB's error responses into a typed exception instead of a bare HTTP
status, so callers can fail loudly with the offending SQL attached.
"""
import time

import httpx

from . import config


class ArcadeError(RuntimeError):
    """Raised when ArcadeDB rejects a statement or is unreachable."""


def _post(kind, sql, params=None):
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    url = f"{config.ARCADE_URL}/api/v1/{kind}/{config.ARCADE_DB}"

    last_exc = None
    for attempt in range(config.HTTP_RETRIES):
        try:
            r = httpx.post(url, json=body, auth=config.ARCADE_AUTH, timeout=config.HTTP_TIMEOUT)
        except (httpx.ConnectError, httpx.ReadTimeout, httpx.RemoteProtocolError, httpx.ConnectTimeout) as e:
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
            raise ArcadeError(f"ArcadeDB {kind} HTTP {r.status_code} — {detail}\nSQL: {sql}")

        try:
            j = r.json()
        except Exception as e:
            raise ArcadeError(f"ArcadeDB returned non-JSON: {r.text[:300]}") from e

        if isinstance(j, dict) and j.get("error"):
            raise ArcadeError(
                f"ArcadeDB error — {j.get('error')}: {j.get('detail', '')}\nSQL: {sql}"
            )
        return j.get("result", []) if isinstance(j, dict) else []

    raise ArcadeError(
        f"ArcadeDB unreachable after {config.HTTP_RETRIES} attempts ({last_exc}) — URL: {url}"
    )


def query(sql, params=None):
    """Run a read query, returning the result list (possibly empty)."""
    return _post("query", sql, params)


def command(sql, params=None):
    """Run a mutation, returning the result list."""
    return _post("command", sql, params)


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
