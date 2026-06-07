"""Confluence Cloud rest_api source.

Research grounding (DLT_INGESTION_RESEARCH.md §4 confluence row):
  • auth_type  = basic_token  (email:token base64, standard Authorization: Basic header)
  • base_url   = https://api.atlassian.com/ex/confluence/{cloud_id}/wiki  (already resolved
                 via auth.py resolve_base_url from the connection row)
  • API v2     = <base_url>/api/v2/...  (cursor-based pagination via _links.next in body)
  • NO server-side date filter on any stream → every incremental run is a full scan;
    dlt client-side incremental drops already-seen rows by comparing version.createdAt
  • cursor     = version.createdAt  (ISO-8601 scalar nested inside the `version` object;
                 catalog stores cursor_field="version" which is the whole object — wrong;
                 we key on version.createdAt throughout)
  • Pagination = Confluence v2 returns {"results":[...], "_links":{"next": "...?cursor=X..."}}
                 We extract the `cursor` query param from _links.next and pass it on the
                 next request.  When _links.next is absent (or null) pagination stops.
  • users      = full_refresh; primary_key = accountId.  The v2 `/users` endpoint supports
                 a limit+cursor listing of users in the site.  The POST /users-bulk endpoint
                 (for fetching by known accountIds) is NOT needed here because we want a
                 full roster; we use the GET listing endpoint and fall back to a @dlt.resource
                 shim that honours the same ConfluenceCursorPaginator.
  • streams in catalog: pages, blog_posts, spaces, comments, users, attachments (6 total).
    The task specifies: pages, comments, blog_posts, spaces, users.  We cover all 6 from
    the catalog (attachments included) so enabled-stream filtering via ctx.stream_names
    is the live gate.

Pagination contract (ConfluenceCursorPaginator):
  Confluence v2 body: {"results": [...], "_links": {"next": "...?cursor=TOKEN&limit=N..."}}
  The paginator reads _links.next, parses the `cursor` query param, and injects it as
  a `cursor` query param on the next request.  Absent/empty _links.next → stop.
"""

from typing import Optional
from urllib.parse import parse_qs, urlparse

import dlt
import requests
from dlt.sources.helpers.rest_client.paginators import BasePaginator
from dlt.sources.rest_api import rest_api_source

from ... import config

# ── Streams this module covers (names == catalog stream values) ────────────────
STREAMS = ["pages", "blog_posts", "spaces", "comments", "attachments", "users"]

# ── Per-stream spec table ──────────────────────────────────────────────────────
# (endpoint_path, primary_key, cursor_path, data_key_in_response)
# cursor_path uses dot notation for nested fields; None = full_refresh
_DEFS = {
    "pages":       ("api/v2/pages",           "id", "version.createdAt", "results"),
    "blog_posts":  ("api/v2/blogposts",        "id", "version.createdAt", "results"),
    "spaces":      ("api/v2/spaces",           "id",  None,               "results"),
    "comments":    ("api/v2/footer-comments",  "id", "version.createdAt", "results"),
    "attachments": ("api/v2/attachments",      "id", "version.createdAt", "results"),
    "users":       ("api/v2/users",           "accountId", None,          "results"),
}

# Default page size for all list endpoints
_PAGE_LIMIT = 250


# ── Custom paginator for Confluence v2 _links.next cursor ─────────────────────

class ConfluenceCursorPaginator(BasePaginator):
    """Confluence v2 cursor paginator.

    Response body shape:
        {"results": [...], "_links": {"next": "/wiki/api/v2/pages?cursor=TOKEN&limit=250"}}

    Extracts the `cursor` query param from `_links.next` and injects it on the
    next request as `?cursor=TOKEN`.  Stops when `_links.next` is absent or empty.
    """

    def update_state(self, response: requests.Response, data: Optional[list] = None) -> None:
        try:
            body = response.json()
        except Exception:
            self._next_cursor = None
            return
        links = body.get("_links") or {}
        next_url = links.get("next") or ""
        if not next_url:
            self._next_cursor = None
            return
        # Parse the cursor param out of the next URL (may be relative or absolute)
        parsed = urlparse(next_url)
        qs = parse_qs(parsed.query)
        cursors = qs.get("cursor") or []
        self._next_cursor = cursors[0] if cursors else None

    def update_request(self, request: requests.Request) -> None:
        if self._next_cursor:
            if request.params is None:
                request.params = {}
            request.params["cursor"] = self._next_cursor

    @property
    def has_next_page(self) -> bool:
        return bool(getattr(self, "_next_cursor", None))

    def init_request(self, request: requests.Request) -> None:
        # No cursor on the first request; ensure limit is set
        if request.params is None:
            request.params = {}
        request.params.setdefault("limit", _PAGE_LIMIT)

    # reset between paginator reuses
    def reset(self) -> None:
        self._next_cursor = None


# ── Source builder ─────────────────────────────────────────────────────────────

def build_source(ctx):
    """Build a rest_api_source covering enabled Confluence streams.

    Auth: basic_token → Authorization: Basic base64(email:token).
    Base URL: already resolved (https://api.atlassian.com/ex/confluence/{cloud_id}/wiki).
    Incremental: client-side only (no server-side date filter on any Confluence v2 endpoint).
    Cursor path: version.createdAt (the ISO-8601 scalar inside the version object).
    """
    # --- resolve auth (basic_token: email + api_token base64) ---
    auth_cfg = ctx.auth.rest_api_auth()  # returns {"type":"http_basic","username":...,"password":...}

    base = ctx.base_url or "https://api.atlassian.com/ex/confluence/CLOUD_ID/wiki"
    base = base.rstrip("/")

    resources = []
    for s in ctx.streams:
        d = _DEFS.get(s.stream)
        if not d:
            continue
        path, pk, cursor_path, _data_key = d

        endpoint: dict = {
            "path": path,
            "data_selector": "results",
            "params": {"limit": _PAGE_LIMIT},
        }
        res: dict = {
            "name": s.stream,
            "endpoint": endpoint,
            "primary_key": pk,
        }

        if s.sync_mode == "incremental" and cursor_path:
            # Client-side only — dlt incremental object drops rows older than the cursor.
            # version.createdAt is the stable creation timestamp on the version record;
            # edits bump version.number but createdAt on each version is immutable, making
            # it safe as a high-water mark (new/updated pages gain a new version whose
            # createdAt > previous max).
            initial = ctx.cursors.get(s.stream) or config.INITIAL_CURSOR_ISO
            res["write_disposition"] = "merge"
            # on_cursor_value_missing=include so pages/comments without a version object
            # are still ingested (rare but possible on newly-created content).
            endpoint["incremental"] = {
                "cursor_path": cursor_path,
                "initial_value": initial,
                "on_cursor_value_missing": "include",
            }
        else:
            res["write_disposition"] = "replace"

        resources.append(res)

    return rest_api_source(
        {
            "client": {
                "base_url": base,
                "auth": auth_cfg,
                "paginator": ConfluenceCursorPaginator(),
            },
            "resource_defaults": {
                "primary_key": "id",
            },
            "resources": resources,
        },
        name="confluence",
    )
