"""PostHog rest_api source.

Covers: events, persons, insights, feature_flags.

Auth (api_key):
  Personal API key → ``Authorization: Bearer <personal_api_key>`` header.
  Project ID from ``auth_config.project_id`` (used in every endpoint path).

Base URL:
  US Cloud: https://us.posthog.com (default)
  EU Cloud: https://eu.posthog.com
  Resolved from ctx.base_url (auth.py already region-routes it).
  All endpoint paths are relative: ``api/projects/{project_id}/...``

Pagination:
  PostHog returns ``{"results": [...], "next": "<url>|null"}`` on list endpoints.
  We use JSONResponsePaginator(next_url_path="next", data_selector="results") which
  follows the absolute ``next`` URL until it is null.

Incremental strategy (per the research appendix §4 posthog row):
  - events       → server-side pushdown via ``after`` query param (ISO timestamp).
                   Deprecated endpoint but still functional; 50k offset cap + 1yr window.
                   cursor_field = timestamp
  - persons      → client-side only (no server-side date filter).
                   cursor_field = last_seen_at (ISO timestamp, may be null on first record).
  - insights     → client-side only.
                   cursor_field = updated_at
  - feature_flags → client-side only.
                   cursor_field = updated_at

  Soft-deleted feature flags/persons are still returned by the API (deleted=true) — we
  propagate them verbatim so the brain can tombstone later.

Edge cases handled:
  - EU vs US base URL: deferred to ctx.base_url (resolved by auth.resolve_base_url).
  - personal_api_key field name: checked first; falls back to generic token helpers.
  - project_id missing: placeholder string used so dry-run constructs without a live call.
  - events ``after`` param: seeded from ctx.cursors (last seen timestamp or INITIAL_CURSOR_ISO).
  - persons ``last_seen_at`` may be absent on synthetic records (client-side incremental
    keeps the high-water mark and skips already-seen rows safely regardless).
"""
from dlt.sources.rest_api import rest_api_source
from dlt.sources.helpers.rest_client.paginators import JSONResponsePaginator

from ... import config

# Streams this module covers and their canonical stream names.
STREAMS = ["events", "persons", "insights", "feature_flags"]

# stream -> (path template, primary_key, cursor_field, server-side param or None)
# path templates use {pid} for project_id substitution.
_DEFS = {
    "events": (
        "api/projects/{pid}/events",
        "id",               # UUID string — verified from integration_raw payload
        "timestamp",        # ISO-8601 with tz offset — verified from payload
        "after",            # server-side pushdown: ?after=<ISO> returns events after this time
    ),
    "persons": (
        "api/projects/{pid}/persons",
        "id",               # UUID string — verified from payload
        "last_seen_at",     # ISO-8601; client-side only (no server date filter)
        None,
    ),
    "insights": (
        "api/projects/{pid}/insights",
        "id",               # integer — verified from payload (id=1000)
        "updated_at",       # ISO-8601; client-side only
        None,
    ),
    "feature_flags": (
        "api/projects/{pid}/feature_flags",
        "id",               # integer — verified from payload (id=2000)
        "updated_at",       # ISO-8601; client-side only
        None,
    ),
}


def build_source(ctx):
    """Build a rest_api_source covering the enabled PostHog streams.

    Constructs purely from ctx — no live API call, no missing-dep risk.
    """
    # ── Auth ──────────────────────────────────────────────────────────────────
    # PostHog personal API keys start with ``phx_`` but any non-empty value works.
    token = (
        ctx.auth.get("personal_api_key", "api_key", "token", "access_token")
        or ctx.auth.token()
        or ""
    )

    # ── Base URL ──────────────────────────────────────────────────────────────
    # ctx.base_url is already region-resolved (US/EU). Fall back to US cloud.
    base = ctx.base_url or "https://us.posthog.com"

    # ── Project ID ────────────────────────────────────────────────────────────
    auth_cfg = ctx.connection.get("auth_config") or {}
    pid = (
        auth_cfg.get("project_id")
        or auth_cfg.get("project")
        or "PROJECT_ID"
    )

    # ── Build per-stream resource configs ─────────────────────────────────────
    resources = []
    for s in ctx.streams:
        if s.stream not in _DEFS:
            continue
        path_tpl, pk, cursor_field, server_param = _DEFS[s.stream]

        endpoint: dict = {
            "path": path_tpl.format(pid=pid),
            "params": {
                "limit": 100,   # max page size PostHog accepts on list endpoints
            },
        }

        res: dict = {
            "name": s.stream,
            "endpoint": endpoint,
            "primary_key": pk,
        }

        if s.sync_mode == "incremental" and cursor_field:
            res["write_disposition"] = "merge"
            # Seed from the stored high-water mark; fall back to far-past sentinel.
            initial = ctx.cursors.get(s.stream) or config.INITIAL_CURSOR_ISO

            if server_param:
                # events: push cursor to the API → only fetch records after ``after``.
                # PostHog accepts ISO-8601 strings for ``after``.
                endpoint["params"][server_param] = {
                    "type": "incremental",
                    "cursor_path": cursor_field,
                    "initial_value": initial,
                }
            else:
                # persons / insights / feature_flags: no server-side date filter.
                # dlt's client-side incremental drops already-seen rows by comparing
                # the cursor_field value to the stored high-water mark.
                endpoint["incremental"] = {
                    "cursor_path": cursor_field,
                    "initial_value": initial,
                }
        else:
            # full_refresh streams (if ever enabled) get replace disposition.
            res["write_disposition"] = "replace"

        resources.append(res)

    return rest_api_source(
        {
            "client": {
                "base_url": base,
                # PostHog REST API: Bearer token auth.
                "headers": {"Authorization": f"Bearer {token}"},
                # All PostHog list endpoints return {"results": [...], "next": url|null}.
                # JSONResponsePaginator follows the absolute ``next`` URL until null.
                "paginator": JSONResponsePaginator(next_url_path="next"),
            },
            "resource_defaults": {
                "primary_key": "id",
                # data_selector tells dlt where the records array lives in each response body.
                "endpoint": {
                    "params": {"limit": 100},
                    "data_selector": "results",
                },
            },
            "resources": resources,
        },
        name="posthog",
    )
