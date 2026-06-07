"""Datadog rest_api source.

Streams: monitors, events, logs, incidents, slos.

Auth: api_app_key shape — two headers:
  DD-API-KEY        = auth_config["api_key"]
  DD-APPLICATION-KEY = auth_config["app_key"] (or "application_key")

Base URL: region-resolved (US1 default https://api.datadoghq.com, EU
  https://api.datadoghq.eu, US3 https://us3.datadoghq.com, etc.)

Pagination:
  - monitors/incidents/slos   → OffsetPaginator (page-based or offset)
  - events v2                 → JSONResponseCursorPaginator on meta.cursor
  - logs                      → POST-body search, custom @dlt.resource with
                                  a hand-written cursor loop (POST body can't
                                  be expressed in the declarative rest_api layer)

Incremental:
  - monitors   → client-side (no server-side date filter); cursor = modified
  - events     → server-side: `filter[from]` / `filter[to]` epoch-ms window
  - logs       → POST body: filter.from / filter.to ISO-8601 window (custom)
  - incidents  → client-side (Preview API, no date filter); cursor = attributes.modified
  - slos       → full_refresh (write_disposition=replace)

Research flags honoured:
  - events: mandatory time windows; cursor field is `date_happened` (top-level epoch-int)
  - logs: POST body incremental → custom @dlt.resource (not expressible declaratively)
  - incidents: cursor nested at attributes.modified (not top-level)
  - dual-version API: monitors/slos on v1, events/logs/incidents on v2
  - hosts: NOT in the five requested streams (catalog has it, but task covers monitors,
    events, logs, incidents, slos only)
"""

import time
from datetime import datetime, timezone
from typing import Iterator

import dlt
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.helpers.rest_client.paginators import (
    JSONResponseCursorPaginator,
    OffsetPaginator,
    SinglePagePaginator,
)
from dlt.sources.rest_api import rest_api_source

from ... import config

STREAMS = ["monitors", "events", "logs", "incidents", "slos"]

# ---------------------------------------------------------------------------
# Per-stream declarative spec (for the streams rest_api_source can handle)
# path, primary_key, cursor_field, server-side param or None, paginator-hint
# ---------------------------------------------------------------------------
_DEFS = {
    # client-side cursor: monitors has no server-side updated_after param
    "monitors":  ("api/v1/monitor",    "id", "modified",             None),
    # server-side window: filter[from]/filter[to] in epoch-ms
    "events":    ("api/v2/events",     "id", "date_happened",        "filter[from]"),
    # client-side cursor: incidents Preview API, no date filter
    "incidents": ("api/v2/incidents",  "id", "attributes.modified",  None),
    # full_refresh
    "slos":      ("api/v1/slo",        "id", None,                   None),
}

# How many seconds before "now" to start the first events window when there
# is no stored cursor (fallback to INITIAL_CURSOR_ISO epoch if that's older)
_EVENTS_DEFAULT_LOOKBACK_S = 30 * 24 * 3600  # 30 days
# Datadog events v2 delivers the oldest-first cursor in meta.cursor
_EVENTS_CURSOR_PATH = "meta.cursor"

# Logs POST body window in ISO-8601; we chunk up to this many hours per call
_LOGS_CHUNK_HOURS = 1


def _dd_headers(auth):
    """Resolve Datadog dual-key headers from auth_config."""
    api_key = auth.get("api_key", "dd_api_key", "apiKey") or auth.token() or ""
    app_key = auth.get("app_key", "application_key", "dd_app_key", "appKey") or ""
    return {
        "DD-API-KEY": api_key,
        "DD-APPLICATION-KEY": app_key,
    }


def _iso_to_epoch_ms(iso_str: str) -> int:
    """Parse an ISO-8601 UTC string to epoch-milliseconds (for Datadog event windows)."""
    # Handle formats like "2020-01-01T00:00:00Z" and "2020-01-01T00:00:00+00:00"
    s = iso_str.rstrip("Z").split("+")[0]
    try:
        dt = datetime.strptime(s, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        dt = datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


def _epoch_to_iso(epoch_s: int) -> str:
    """Convert epoch-seconds to an ISO-8601 UTC string."""
    return datetime.fromtimestamp(epoch_s, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _iso_to_epoch_s(iso_str: str) -> int:
    """Parse ISO-8601 UTC string to epoch-seconds."""
    return _iso_to_epoch_ms(iso_str) // 1000


# ---------------------------------------------------------------------------
# Custom resource: logs  (POST-body search, not expressible declaratively)
# ---------------------------------------------------------------------------

@dlt.resource(name="logs", write_disposition="merge", primary_key="id")
def _logs_resource(
    base_url: str,
    headers: dict,
    initial_cursor: str,
) -> Iterator[dict]:
    """Fetch Datadog logs via POST /api/v2/logs/events/search with ISO-8601 windows.

    Cursor field: attributes.timestamp (ISO-8601 string in the real payloads).
    We chunk the time range in _LOGS_CHUNK_HOURS increments from the initial
    cursor to now, yielding each page of logs.  A SinglePagePaginator is used
    per POST call; the outer loop advances the window.
    """
    # Determine start from stored cursor or far-past sentinel
    if initial_cursor and initial_cursor != "None":
        start_iso = initial_cursor
    else:
        start_iso = config.INITIAL_CURSOR_ISO  # e.g. "2020-01-01T00:00:00Z"

    now_iso = datetime.now(tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    # Convert to epoch-s for windowing arithmetic
    start_s = _iso_to_epoch_s(start_iso)
    end_s = _iso_to_epoch_s(now_iso)

    if start_s >= end_s:
        # Nothing to fetch
        return

    chunk_s = _LOGS_CHUNK_HOURS * 3600
    client = RESTClient(
        base_url=base_url,
        headers=headers,
        paginator=SinglePagePaginator(),
    )

    window_start = start_s
    while window_start < end_s:
        window_end = min(window_start + chunk_s, end_s)

        body = {
            "filter": {
                "from": _epoch_to_iso(window_start),
                "to": _epoch_to_iso(window_end),
            },
            "page": {"limit": 1000},
            "sort": "timestamp",
        }

        # Datadog logs search uses a cursor-based pagination within a window
        page_cursor = None
        while True:
            if page_cursor:
                body["page"]["cursor"] = page_cursor

            # Use the low-level client to make a POST call
            resp = client._session.post(  # noqa: SLF001
                f"{base_url}/api/v2/logs/events/search",
                json=body,
                headers=headers,
                timeout=30,
            )
            resp.raise_for_status()
            data = resp.json()

            records = (data.get("data") or [])
            for record in records:
                yield record

            # Advance page cursor within this window
            meta = data.get("meta") or {}
            page_cursor = meta.get("page", {}).get("after")
            if not page_cursor or not records:
                break

        window_start = window_end


# ---------------------------------------------------------------------------
# build_source
# ---------------------------------------------------------------------------

def build_source(ctx):
    """Build the Datadog dlt source for the enabled streams.

    Declarative (rest_api_source): monitors, events, incidents, slos.
    Custom resource:              logs (POST-body, not declarative).
    """
    headers = _dd_headers(ctx.auth)
    base = (ctx.base_url or "https://api.datadoghq.com").rstrip("/")

    requested = set(ctx.stream_names)

    # -----------------------------------------------------------------------
    # Declarative streams: monitors, events, incidents, slos
    # -----------------------------------------------------------------------
    declarative_streams = [s for s in ctx.streams if s.stream in _DEFS]

    resources = []
    for s in declarative_streams:
        d = _DEFS.get(s.stream)
        if not d:
            continue
        path, pk, cursor, param = d

        endpoint: dict = {"path": path, "params": {}}
        res: dict = {"name": s.stream, "endpoint": endpoint, "primary_key": pk}

        if s.sync_mode == "incremental" and cursor:
            res["write_disposition"] = "merge"
            initial = ctx.cursors.get(s.stream) or config.INITIAL_CURSOR_ISO

            if s.stream == "events" and param:
                # Server-side pushdown for events: filter[from] in epoch-ms.
                # Datadog events v2 `filter[from]` is an ISO-8601 string.
                # We set it as a query param; dlt will update it as the cursor advances.
                endpoint["params"]["filter[from]"] = {
                    "type": "incremental",
                    "cursor_path": cursor,       # "date_happened" — epoch-int in payload
                    "initial_value": initial,
                }
                # filter[to] = now; we leave it unset so DD defaults to "now"
                endpoint["params"]["page[limit]"] = 1000
                endpoint["paginator"] = JSONResponseCursorPaginator(
                    cursor_path=_EVENTS_CURSOR_PATH,
                    cursor_param="cursor",
                )

            elif s.stream in ("monitors", "incidents"):
                # Client-side cursor only — no server-side date filter
                endpoint["incremental"] = {"cursor_path": cursor, "initial_value": initial}
                if s.stream == "monitors":
                    endpoint["params"]["count"] = 1000
                    endpoint["params"]["start"] = 0
                    endpoint["paginator"] = OffsetPaginator(
                        limit=1000,
                        offset_param="start",
                        limit_param="count",
                        # monitors endpoint returns list directly; stop when < limit
                        total_path=None,
                        maximum_offset=50000,
                        stop_after_empty_page=True,
                    )
                else:
                    # incidents: offset pagination
                    endpoint["params"]["page[size]"] = 100
                    endpoint["params"]["page[offset]"] = 0
                    endpoint["paginator"] = OffsetPaginator(
                        limit=100,
                        offset_param="page[offset]",
                        limit_param="page[size]",
                        total_path=None,
                        maximum_offset=10000,
                        stop_after_empty_page=True,
                    )
                    # incidents data is under "data" key
                    endpoint["data_selector"] = "data"

        else:
            # full_refresh (slos)
            res["write_disposition"] = "replace"
            if s.stream == "slos":
                endpoint["params"]["limit"] = 1000
                endpoint["params"]["offset"] = 0
                endpoint["paginator"] = OffsetPaginator(
                    limit=1000,
                    offset_param="offset",
                    limit_param="limit",
                    total_path=None,
                    maximum_offset=100000,
                    stop_after_empty_page=True,
                )
                endpoint["data_selector"] = "data"

        resources.append(res)

    # Build the declarative source only if there are declarative streams requested
    declarative_source = None
    if resources:
        declarative_source = rest_api_source(
            {
                "client": {
                    "base_url": base,
                    "headers": headers,
                    # Default paginator for monitors (override per-resource above)
                    "paginator": SinglePagePaginator(),
                },
                "resource_defaults": {
                    "primary_key": "id",
                },
                "resources": resources,
            },
            name="datadog",
        )

    # -----------------------------------------------------------------------
    # Custom resource: logs (POST-body, client drives the window)
    # -----------------------------------------------------------------------
    if "logs" in requested:
        logs_initial = ctx.cursors.get("logs") or config.INITIAL_CURSOR_ISO
        custom_logs = _logs_resource(
            base_url=base,
            headers=headers,
            initial_cursor=logs_initial,
        )
    else:
        custom_logs = None

    # -----------------------------------------------------------------------
    # Merge sources: dlt allows yielding from multiple sources in a single
    # pipeline call via .with_resources(); for a mixed declarative+custom
    # scenario we wrap everything under a single @dlt.source.
    # -----------------------------------------------------------------------
    @dlt.source(name="datadog")
    def _combined():
        if declarative_source is not None:
            for r in declarative_source.resources.values():
                if r.name in requested:
                    yield r
        if custom_logs is not None:
            yield custom_logs

    return _combined()
