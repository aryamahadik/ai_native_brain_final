"""Intercom rest_api source (with custom shim resources).

Research grounding (DLT_INGESTION_RESEARCH.md §4 intercom row):
  • auth_type   = pat → Authorization header "Bearer <token>" + mandatory
                  "Intercom-Version: 2.11" on every request.
  • base_url    = https://api.intercom.io  (US default; region-resolved by engine
                  for EU/AU variants).
  • streams:
      conversations  incremental  PK=id  cursor=updated_at  POST /conversations/search
      contacts       incremental  PK=id  cursor=updated_at  POST /contacts/search
      tickets        incremental  PK=id  cursor=updated_at  POST /tickets/search
      companies      full_refresh PK=id                     GET  /companies/scroll
                     (catalog says incremental, but the Scroll API is the prescribed
                     endpoint for full enumeration and carries no date-filter support;
                     updated_at is present in the payload but the Scroll API has no
                     query filter → we treat it as full_refresh).
  • Pagination (search streams): POST response contains
        {"data": [...], "pages": {"next": {"starting_after": "TOKEN"}}}
      The next page is fetched by POSTing the same body with
        {"pagination": {"starting_after": "TOKEN"}}.
      Stop when pages.next is absent/null.
  • Pagination (companies/scroll): GET /companies/scroll returns
        {"data": [...], "scroll_param": "TOKEN"}
      Next page: GET /companies/scroll?scroll_param=TOKEN.  Stop when data is empty
      or scroll_param absent.  Scroll sessions expire after ~1 min — we consume the
      full scroll in one run without sleeping.
  • Incremental server-side filter (search streams): Intercom search accepts a query
      {"field": "updated_at", "operator": ">", "value": <epoch-int>}
      Cursor from ctx comes in as an ISO-8601 string; we convert to epoch int.
      contacts search filters at DAY granularity — we subtract 1 day from the cursor
      to avoid missing records updated at day boundaries (slight overlap is safe
      because the destination dedupes on (connection_id, stream, external_id)).
  • Declarative rest_api_source cannot handle POST-body cursors → all 4 streams are
    hand-written @dlt.resource functions gathered under a single @dlt.source.

Edge cases handled:
  - ISO-8601 cursor → epoch int conversion (updated_at in payload is epoch int).
  - Day-granularity overlap guard for contacts (subtract 86400 s from cursor epoch).
  - Scroll session expiry: consume fully without sleeping.
  - companies: write_disposition="replace" regardless of catalog sync_mode.
  - Empty data page or missing scroll_param → stop immediately.
  - build_source() constructs with no live API call (guard: generators are lazy).
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Iterator

import dlt
import requests

from ... import config

# ── Module-level stream list (for validation) ─────────────────────────────────
STREAMS = ["conversations", "contacts", "tickets", "companies"]

# Required Intercom API version header
_INTERCOM_VERSION = "2.11"

# Page sizes
_SEARCH_PAGE_SIZE = 150   # max allowed by Intercom search endpoints
_SCROLL_PAGE_SIZE = 500   # companies/scroll page size

# Streams that use POST /search with updated_at filter
_SEARCH_STREAMS = {
    "conversations": "conversations/search",
    "contacts":      "contacts/search",
    "tickets":       "tickets/search",
}

# contacts filter is day-granular → subtract 1 day to avoid boundary gaps
_CONTACTS_OVERLAP_S = 86_400  # 1 day


def _iso_to_epoch(iso_str: str | None) -> int:
    """Convert an ISO-8601 cursor string to a Unix epoch integer.

    Returns 0 (far past) when iso_str is None/empty so a first-run fetches all.
    Handles both full ISO strings ("2020-01-01T00:00:00Z") and epoch strings
    ("1609459200") gracefully.
    """
    if not iso_str:
        return 0
    # Already an epoch?
    try:
        return int(iso_str)
    except ValueError:
        pass
    # ISO-8601 string
    try:
        # Python 3.11+ fromisoformat handles 'Z'; for 3.9/3.10 replace Z first.
        s = iso_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(s)
        return int(dt.timestamp())
    except Exception:
        return 0


def _build_headers(token: str) -> dict:
    """Intercom request headers: Bearer auth + mandatory version pin."""
    return {
        "Authorization": f"Bearer {token}",
        "Intercom-Version": _INTERCOM_VERSION,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }


# ── Custom search resource (conversations / contacts / tickets) ───────────────

def _search_resource(
    stream: str,
    path: str,
    base_url: str,
    headers: dict,
    cursor_epoch: int,
) -> Iterator[dict]:
    """Yield records from an Intercom POST-search endpoint.

    Server-side incremental: posts an "updated_at > cursor_epoch" filter so
    only changed records come back.  Paginates via pages.next.starting_after
    in the response body.
    """
    # Apply day-boundary overlap for contacts
    effective_epoch = cursor_epoch
    if stream == "contacts" and cursor_epoch > 0:
        effective_epoch = max(0, cursor_epoch - _CONTACTS_OVERLAP_S)

    body: dict = {
        "query": {
            "field": "updated_at",
            "operator": ">",
            "value": effective_epoch,
        },
        "pagination": {"per_page": _SEARCH_PAGE_SIZE},
    }

    session = requests.Session()
    url = base_url.rstrip("/") + "/" + path.lstrip("/")

    while True:
        resp = session.post(url, json=body, headers=headers, timeout=60)
        resp.raise_for_status()
        data = resp.json()

        records = data.get("data") or []
        for record in records:
            yield record

        # Advance pagination cursor
        pages = data.get("pages") or {}
        nxt = pages.get("next") or {}
        starting_after = nxt.get("starting_after") if isinstance(nxt, dict) else None
        if not starting_after or not records:
            break

        body["pagination"] = {
            "per_page": _SEARCH_PAGE_SIZE,
            "starting_after": starting_after,
        }


# ── Custom companies Scroll resource ─────────────────────────────────────────

def _scroll_companies(base_url: str, headers: dict) -> Iterator[dict]:
    """Yield all companies via GET /companies/scroll (Scroll API).

    The Scroll API is stateless: each GET /companies/scroll starts a fresh
    session.  Paginate via the scroll_param token returned in each response.
    Stop when data is empty or scroll_param is absent.  Scroll sessions expire
    after ~1 minute; we consume the full scroll without sleeping.
    """
    # Strip Content-Type for GET requests (Intercom rejects it on some endpoints)
    get_headers = {k: v for k, v in headers.items() if k != "Content-Type"}
    url = base_url.rstrip("/") + "/companies/scroll"

    session = requests.Session()
    params: dict = {"per_page": _SCROLL_PAGE_SIZE}

    while True:
        resp = session.get(url, headers=get_headers, params=params, timeout=60)
        resp.raise_for_status()
        data = resp.json()

        records = data.get("data") or []
        for record in records:
            yield record

        if not records:
            break

        scroll_param = data.get("scroll_param")
        if not scroll_param:
            break

        # Next page: pass only the scroll_param (drop per_page to avoid conflicts)
        params = {"scroll_param": scroll_param}


# ── dlt source ────────────────────────────────────────────────────────────────

@dlt.source(name="intercom")
def _intercom_source(ctx, token: str, base_url: str):
    """dlt source wrapping all enabled Intercom streams as @dlt.resource generators.

    Lazy: no network call happens during source construction — only when dlt
    iterates each resource during pipeline.run().
    """
    headers = _build_headers(token)
    enabled = {s.stream for s in ctx.streams}

    # ── Search streams (conversations / contacts / tickets) ───────────────────
    for stream_name, path in _SEARCH_STREAMS.items():
        if stream_name not in enabled:
            continue

        spec = ctx.spec(stream_name)
        sync_mode = spec.sync_mode if spec else "incremental"

        # Resolve cursor seed
        raw_cursor = ctx.cursors.get(stream_name) or config.INITIAL_CURSOR_ISO
        cursor_epoch = _iso_to_epoch(raw_cursor) if sync_mode == "incremental" else 0

        # Capture loop variables for the closure
        _stream = stream_name
        _path   = path
        _epoch  = cursor_epoch

        @dlt.resource(
            name=stream_name,
            write_disposition="merge",
            primary_key="id",
            columns={"updated_at": {"data_type": "bigint"}},
        )
        def _search_gen(
            _s=_stream,
            _p=_path,
            _e=_epoch,
            _base=base_url,
            _hdrs=headers,
        ):
            yield from _search_resource(_s, _p, _base, _hdrs, _e)

        yield _search_gen

    # ── Companies (Scroll API, full_refresh) ──────────────────────────────────
    if "companies" in enabled:
        @dlt.resource(
            name="companies",
            write_disposition="replace",
            primary_key="id",
        )
        def _companies_gen(_base=base_url, _hdrs=headers):
            yield from _scroll_companies(_base, _hdrs)

        yield _companies_gen


# ── Public entry point ─────────────────────────────────────────────────────────

def build_source(ctx):
    """Build the Intercom dlt source.  Constructs immediately; no API calls are made
    until the pipeline iterates the resources.

    Auth: ctx.auth.get("access_token","api_token","token","pat") → Bearer header.
    Base URL: ctx.base_url (region-resolved by engine; defaults to api.intercom.io).
    """
    token = ctx.auth.get("access_token", "api_token", "token", "pat") or ctx.auth.token() or ""
    base  = ctx.base_url or "https://api.intercom.io"

    # _intercom_source is a @dlt.source-decorated function; calling it returns a DltSource.
    return _intercom_source(ctx=ctx, token=token, base_url=base)
