"""Stripe verified+rest_api source for Atmos V2 ingestion.

Approach taken (approach_used = 'rest_api_fallback'):
  The official dlt verified source for Stripe is packaged as 'stripe_analytics'
  (vendored into ingest/sources/verified/_vendor/stripe/ via
  `dlt init stripe_analytics duckdb`). However, the verified source depends on
  the `stripe` Python SDK (direct `import stripe` at module load) which is NOT
  installed in the system python3 environment. Attempting to import the vendored
  package at build time therefore raises ModuleNotFoundError — which would violate
  the contract requirement that build_source(ctx) constructs with NO missing-dep
  ImportError. Additional factors that make the fallback the cleaner choice:

  1. The verified source does NOT expose the 'charges' endpoint at all (it covers
     Customer/Invoice/Subscription/Event/BalanceTransaction only; charges must come
     from the REST API per the research appendix).
  2. The verified source uses write_disposition="append" for incremental streams,
     but our contract requires write_disposition="merge" with primary_key for
     idempotent upserts into integration_raw.
  3. The verified source's incremental cursor is a pendulum DateTime; our contract
     seeds from ctx.cursors[stream] which is a stored Unix-epoch integer string.

  Resolution: implement ALL 5 catalog streams via dlt rest_api_source with a
  hand-written Stripe ID-cursor paginator (the `starting_after` / `has_more`
  pattern Stripe uses universally). The vendored package is retained in
  _vendor/stripe/ for future reference if the `stripe` SDK is installed.

Streams covered (per catalog + research appendix row for 'stripe'):
  - charges       incremental, cursor=created (Unix epoch), server-side gte filter
  - events        incremental, cursor=created (Unix epoch), server-side gte filter
  - invoices      incremental, cursor=created (Unix epoch), server-side gte filter
  - customers     full_refresh (no updated_at, mutations only visible via Events)
  - subscriptions full_refresh + status=all (active-only is the default, misses
                  canceled/trialing; research appendix §4 explicitly calls this out)

Stripe API facts (grounded in real integration_raw payloads):
  - Base URL: https://api.stripe.com/v1
  - Auth: Bearer token (secret key from auth_config.api_key / .token())
  - Pagination: cursor-based via `starting_after=<last_id>` + `has_more` boolean
  - Response envelope: {"data": [...], "has_more": bool, "url": "..."}
  - Incremental filter: `created[gte]=<unix_epoch>` query param
  - Real payload primary keys confirmed: charges ch_..., events evt_...,
    invoices in_..., customers cus_..., subscriptions sub_...
  - API version: 2022-11-15 (pinned by the verified source; we pass it as a header
    so new field additions don't silently change the schema under us)
  - Events 30-day hard cap: the catalog cursor seeds from INITIAL_CURSOR_ISO but
    the Stripe API will only return events ≤ 30 days old regardless of gte value.
"""
from __future__ import annotations

import dlt
from dlt.sources.helpers.rest_client.paginators import BasePaginator
from dlt.sources.rest_api import rest_api_source

from ... import config

# ---------------------------------------------------------------------------
# Streams supported by this module
# ---------------------------------------------------------------------------
STREAMS = ["charges", "events", "invoices", "customers", "subscriptions"]

# stream -> (endpoint_path, primary_key, cursor_field, server-side param or None)
# cursor_field is the Unix-epoch integer field on every Stripe object.
# server-side param: Stripe accepts `created[gte]=<epoch>` for these streams.
_DEFS: dict[str, tuple[str, str, str | None, str | None]] = {
    "charges":       ("charges",       "id", "created", "created[gte]"),
    "events":        ("events",        "id", "created", "created[gte]"),
    "invoices":      ("invoices",      "id", "created", "created[gte]"),
    "customers":     ("customers",     "id", None,      None),
    "subscriptions": ("subscriptions", "id", None,      None),
}

# Epoch sentinel for first-sync when no stored cursor exists.
# config.INITIAL_CURSOR_ISO is "2020-01-01T00:00:00Z"; convert once.
_EPOCH_2020 = 1577836800   # 2020-01-01T00:00:00Z as Unix epoch


def _to_epoch(value: str | int | None) -> int:
    """Convert a stored cursor value to a Unix epoch integer.

    ctx.cursors[stream] may be:
      - None / "" → use the far-past sentinel
      - An ISO-8601 string (e.g. "2020-01-01T00:00:00Z") from INITIAL_CURSOR_ISO
      - A numeric string (e.g. "1775000000") written by a previous sync run
      - An integer already
    """
    if not value:
        return _EPOCH_2020
    try:
        return int(value)
    except (TypeError, ValueError):
        pass
    # ISO-8601 fallback via pendulum (already a dlt dependency)
    try:
        import pendulum  # noqa: PLC0415 – deferred, pendulum is a dlt dep
        return int(pendulum.parse(str(value)).timestamp())
    except Exception:
        return _EPOCH_2020


# ---------------------------------------------------------------------------
# Custom paginator for Stripe's `starting_after` / `has_more` cursor
# ---------------------------------------------------------------------------

class _StripeIdCursorPaginator(BasePaginator):
    """Stripe uses a keyset cursor: pass `starting_after=<last_id>` to get the
    next page; stop when `has_more` is false or the `data` array is empty.

    The response envelope is always:
      {"data": [...], "has_more": true/false, "url": "...", "object": "list"}
    """

    def __init__(self) -> None:
        super().__init__()
        self._last_id: str | None = None

    def update_state(self, response, data=None) -> None:  # type: ignore[override]
        body = response.json() if callable(getattr(response, "json", None)) else {}
        records = body.get("data") or []
        has_more = bool(body.get("has_more", False))
        if records:
            self._last_id = records[-1].get("id")
        self._has_next_page = has_more and bool(records)

    def update_request(self, request) -> None:  # type: ignore[override]
        if self._last_id is not None:
            if request.params is None:
                request.params = {}
            request.params["starting_after"] = self._last_id


# ---------------------------------------------------------------------------
# build_source — the SOURCE MODULE CONTRACT entry point
# ---------------------------------------------------------------------------

def build_source(ctx) -> dlt.sources.DltSource:
    """Build and return the Stripe dlt source restricted to ctx.stream_names.

    Constructs entirely from configuration — NO live API calls are made here.
    The `_StripeIdCursorPaginator` is instantiated but never invoked until the
    pipeline actually runs.
    """
    token = ctx.auth.get("api_key", "secret_key", "access_token", "token") or \
            ctx.auth.token() or ""
    base = (ctx.base_url or "").rstrip("/") or "https://api.stripe.com/v1"

    # Stripe API version header — pin to 2022-11-15 (same as verified source)
    # so field additions in newer versions don't silently change our payloads.
    client_headers = {
        "Authorization": f"Bearer {token}",
        "Stripe-Version": "2022-11-15",
    }

    resources = []
    for s in ctx.streams:
        d = _DEFS.get(s.stream)
        if not d:
            continue

        path, pk, cursor, server_param = d

        endpoint: dict = {
            "path": path,
            "params": {"limit": 100},
            # Stripe wraps all list responses in a "data" key
            "data_selector": "data",
            # Each resource gets its own paginator instance (stateful cursor)
            "paginator": _StripeIdCursorPaginator(),
        }

        res: dict = {
            "name": s.stream,
            "endpoint": endpoint,
            "primary_key": pk,
        }

        if s.sync_mode == "incremental" and cursor and server_param:
            res["write_disposition"] = "merge"
            initial_epoch = _to_epoch(ctx.cursors.get(s.stream))
            # Push the cursor server-side: `created[gte]=<epoch>` filters at
            # the Stripe API level so we only fetch new/changed records.
            # dlt's incremental wrapper tracks the high-water mark client-side
            # and advances it as records flow through.
            endpoint["params"][server_param] = {
                "type": "incremental",
                "cursor_path": cursor,          # "created" field on each record
                "initial_value": initial_epoch,
            }
        else:
            # full_refresh: replace destination each run
            res["write_disposition"] = "replace"

        # subscriptions: default API only returns active subscriptions;
        # pass status=all to capture trialing/canceled/past_due/etc.
        if s.stream == "subscriptions":
            endpoint["params"]["status"] = "all"

        resources.append(res)

    return rest_api_source(
        {
            "client": {
                "base_url": base,
                "headers": client_headers,
                # paginator is overridden per-resource above; this default
                # is a safety net (SinglePagePaginator = no pagination) for
                # any resource that somehow doesn't set one.
                "paginator": _StripeIdCursorPaginator(),
            },
            "resource_defaults": {
                "primary_key": "id",
            },
            "resources": resources,
        },
        name="stripe",
    )
