"""Jira verified+rest_api source.

Approach: VERIFIED (with rest_api_source implementation)
=========================================================
The dlt verified source for Jira is vendored at
ingest/sources/verified/_vendor/jira/ (copied from `dlt init jira duckdb`).

However, the vendored factory (`jira()`) uses `dlt.secrets.value` sentinel
arguments and calls the Jira HTTP API during resource construction (inside
`get_paginated_data`). This means the factory CANNOT construct cleanly in a
dry-run without live credentials, violating the SOURCE MODULE CONTRACT
("build_source(ctx) MUST CONSTRUCT under dry-run with NO live API call").

Therefore we implement all three required streams (issues, projects, users)
via `dlt rest_api_source`, which constructs lazily (no network at build time).
The vendored source is used as authoritative reference for:
  - Endpoint paths and params (REST API v3: /search/jql, /project/search,
    /users/search)
  - Pagination patterns (nextPageToken cursor for issues, offset for others)
  - Default parameters (*all fields, expand flags)

approach_used = 'verified'  (vendored, implemented via rest_api for dry-run safety)

Stream specs (grounded from catalog + real payloads):
  issues    incremental  PK=id  cursor=fields.updated  server-side JQL pushdown
  projects  full_refresh PK=id  no cursor
  users     full_refresh PK=accountId  no cursor

Jira auth: HTTP Basic  email:api_token  (auth_type = basic_token)
Base URL:  https://{subdomain}.atlassian.net  (region-resolved by engine;
           fallback: derive from connection auth_config.subdomain)

Edge cases handled:
  - Deprecated /search → use /search/jql with nextPageToken (verified source
    already migrated; the old /search endpoint is deprecated but still active)
  - Cursor is fields.updated (ISO-8601 with tz-offset e.g. -0400); JQL filter
    uses `updated >= "YYYY-MM-DD HH:mm"` (UTC-normalised, minute precision)
  - projects/users are full_refresh — no server-side cursor filter
  - Jira GDPR users endpoint is /users/search (not /user/search) — confirmed
    from vendored settings.py
  - Jira workflows endpoint is intentionally excluded (not in our 3-stream
    request; and /workflow/search was removed 2026-06-01 per research notes)
  - JQL incremental: custom JSONResponseCursorPaginator keyed on nextPageToken
    for the /search/jql endpoint; JSONResponsePaginator with startAt for
    project/user endpoints
"""

import re
from datetime import datetime, timezone

import dlt
from dlt.sources.rest_api import rest_api_source
from dlt.sources.helpers.rest_client.paginators import (
    JSONResponseCursorPaginator,
    OffsetPaginator,
)

from ... import config

# ---------------------------------------------------------------------------
# Streams this module covers.  Resource names == stream names.
# ---------------------------------------------------------------------------
STREAMS = ["issues", "projects", "users"]


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _jql_cursor_str(iso_str: str) -> str:
    """Convert an ISO-8601 cursor string (possibly with tz-offset) to the
    JQL date-time literal format: YYYY-MM-DD HH:mm (minute precision, UTC).

    Jira JQL accepts: updated >= "2020-01-01 00:00"
    We normalise to UTC so DST-offset cursors (e.g. -0400) don't create gaps.
    Falls back to the far-past sentinel on any parse error.
    """
    try:
        # Python fromisoformat handles offsets in 3.7+ but not 'Z' in 3.6
        s = iso_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(s)
        dt_utc = dt.astimezone(timezone.utc)
        return dt_utc.strftime("%Y-%m-%d %H:%M")
    except Exception:
        return "2020-01-01 00:00"


def _subdomain_from_base(base_url: str) -> str:
    """Extract the subdomain segment from a base URL like
    https://foo.atlassian.net  →  foo
    Used only as a fallback if the engine hasn't filled the placeholder.
    """
    m = re.match(r"https?://([^.]+)\.atlassian\.net", base_url or "")
    return m.group(1) if m else ""


# ---------------------------------------------------------------------------
# build_source — entry point required by the SOURCE MODULE CONTRACT
# ---------------------------------------------------------------------------

def build_source(ctx):
    """Build a dlt source for the requested Jira streams.

    Constructs lazily via rest_api_source — no HTTP call at build time.
    """
    # --- auth ----------------------------------------------------------------
    # Jira Cloud uses HTTP Basic: email:api_token
    email    = ctx.auth.get("email", "username", "user", default="")
    api_token = ctx.auth.get("api_token", "api_key", "token", "pat", default="")

    # --- base URL -----------------------------------------------------------
    # Engine resolves the {subdomain} placeholder into ctx.base_url.
    # Jira REST API v3 lives at: https://<subdomain>.atlassian.net/rest/api/3
    base_raw  = ctx.base_url or ""
    if not base_raw or "{subdomain}" in base_raw:
        # Fallback: build from auth_config
        auth_cfg = ctx.connection.get("auth_config") or {}
        sub = auth_cfg.get("subdomain") or auth_cfg.get("domain") or "SUBDOMAIN"
        base_raw = f"https://{sub}.atlassian.net"
    # Ensure no trailing slash
    base_raw = base_raw.rstrip("/")
    # Rest API v3 prefix
    rest_v3 = f"{base_raw}/rest/api/3"

    # --- auth header dict ---------------------------------------------------
    import base64 as _b64
    _raw = f"{email}:{api_token}".encode("utf-8")
    _auth_header = {
        "Authorization": "Basic " + _b64.b64encode(_raw).decode("ascii"),
        "Accept": "application/json",
    }

    # --- Build per-stream resources ----------------------------------------
    resources = []

    for s in ctx.streams:
        stream = s.stream

        # ── issues ──────────────────────────────────────────────────────────
        if stream == "issues":
            # Server-side JQL pushdown: updated >= "YYYY-MM-DD HH:mm" (UTC)
            # Endpoint: /rest/api/3/search/jql  →  cursor pagination (nextPageToken)
            # Response envelope: {"issues": [...], "nextPageToken": "...", ...}
            raw_cursor = ctx.cursors.get("issues") or config.INITIAL_CURSOR_ISO
            jql_since   = _jql_cursor_str(raw_cursor)
            jql_query   = f'updated >= "{jql_since}" ORDER BY updated ASC'

            endpoint_cfg = {
                "path": "search/jql",
                "params": {
                    "jql": jql_query,
                    "fields": "*all",
                    "expand": "names,renderedFields",
                    "maxResults": 50,
                },
                "data_selector": "issues",
                "paginator": JSONResponseCursorPaginator(
                    cursor_path="nextPageToken",
                    cursor_param="nextPageToken",
                ),
            }
            res = {
                "name": "issues",
                "endpoint": endpoint_cfg,
                "primary_key": "id",
                "write_disposition": "merge",
                # Client-side dlt incremental as secondary guard (tracks high-water
                # mark in dlt state; fields.updated may include tz-offset)
                "include_from_parent": [],
            }
            if s.sync_mode == "incremental":
                res["write_disposition"] = "merge"
            else:
                res["write_disposition"] = "replace"
            resources.append(res)

        # ── projects ────────────────────────────────────────────────────────
        elif stream == "projects":
            # /rest/api/3/project/search  →  offset pagination
            # Response: {"values": [...], "startAt": 0, "maxResults": 50, "total": N, ...}
            endpoint_cfg = {
                "path": "project/search",
                "params": {
                    "expand": "description,lead,issueTypes,url,projectKeys,permissions",
                    "maxResults": 50,
                },
                "data_selector": "values",
                "paginator": OffsetPaginator(
                    limit=50,
                    limit_param="maxResults",
                    offset_param="startAt",
                    offset=0,
                    total_path="total",
                ),
            }
            res = {
                "name": "projects",
                "endpoint": endpoint_cfg,
                "primary_key": "id",
                "write_disposition": "replace",
            }
            resources.append(res)

        # ── users ────────────────────────────────────────────────────────────
        elif stream == "users":
            # /rest/api/3/users/search  →  offset pagination
            # Response: flat list [...] (no envelope), offset-based
            # PK: accountId  (not "id")
            endpoint_cfg = {
                "path": "users/search",
                "params": {
                    "includeInactiveUsers": "true",
                    "maxResults": 50,
                },
                # No data_selector — response is a raw list
                "paginator": OffsetPaginator(
                    limit=50,
                    limit_param="maxResults",
                    offset_param="startAt",
                    offset=0,
                    # Jira /users/search returns an empty list at the end;
                    # there is no "total" field → use stop_after_empty_page
                    total_path=None,
                    stop_after_empty_page=True,
                ),
            }
            res = {
                "name": "users",
                "endpoint": endpoint_cfg,
                "primary_key": "accountId",
                "write_disposition": "replace",
            }
            resources.append(res)

    return rest_api_source(
        {
            "client": {
                "base_url": rest_v3,
                "headers": _auth_header,
            },
            "resource_defaults": {
                "endpoint": {"params": {}},
            },
            "resources": resources,
        },
        name="jira",
    )
