"""Sentry rest_api source.

Streams: issues, events, projects, releases, teams.

Auth: pat → Authorization: Bearer <token>
  token from auth_config["token"] / ["api_token"] / ["access_token"] / fallback .token()

Base URL: region-resolved (US default https://sentry.io/api/0,
  EU https://de.sentry.io/api/0)
  Organization slug comes from auth_config["org"] / ["organization"] / ["org_slug"].

Pagination: Sentry uses RFC 5988 Link-header pagination.  The standard
  HeaderLinkPaginator works: it follows rel="next" and stops when the header
  is absent.  Sentry also sets results="false" on the rel="next" entry when
  no more pages remain — meaning the next link IS present but signals "stop";
  we handle this with a custom SentryLinkPaginator subclass that inspects the
  'results' attribute.

Streams:

  issues     incremental  PK=id   cursor=lastSeen
    Server-side pushdown: `query=lastSeen:>{cursor}` query param +
    `sortBy=date` to get newest-first ordering.  The catalog notes that Sentry
    defaults to `is:unresolved` — we pass `query=` as a base filter; when
    we have a cursor we replace it with `lastSeen:>{cursor}`.

  events     incremental  PK=id   cursor=dateCreated
    The catalog `endpoint_path` points at the analytics/Explore endpoint
    (organizations/{org}/events/) which is a performance/aggregation API, not
    raw error events.  Raw events live at /issues/{issue_id}/events/.
    This requires a per-issue fan-out: we iterate issues (limited to those
    updated/seen since the cursor) then fetch their events — implemented as
    a custom @dlt.resource so the N+1 loop is explicit and correct.

  releases   incremental  PK=version  cursor=dateCreated
    No server-side date filter on the releases list endpoint — client-side
    only.  The catalog lists primary_key as "version" (confirmed in real
    payloads: releases have no numeric `id` field, only `version`).

  projects   full_refresh  PK=id
  teams      full_refresh  PK=id

Research flags honoured:
  - events fan-out is per-issue (custom resource, not declarative)
  - releases PK is `version` (catalog-listed, confirmed from real payloads —
    the numeric `id` flag in the research doc refers to older API data where
    external_id was null; current payloads only have `version`)
  - issues: pass empty `query=` to fetch all statuses (not just unresolved)
  - Sentry Link header results=false is the stop signal (custom paginator)
"""

from typing import Iterator

import dlt
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.helpers.rest_client.paginators import HeaderLinkPaginator
from dlt.sources.rest_api import rest_api_source
from requests import Response

from ... import config

STREAMS = ["issues", "events", "projects", "releases", "teams"]

# ---------------------------------------------------------------------------
# Custom paginator: Sentry Link-header with results="false" stop signal
# ---------------------------------------------------------------------------
# Sentry's Link header can look like:
#   <https://sentry.io/api/0/.../?cursor=X>; rel="next"; results="true"
# When results="false" the cursor is exhausted even if the URL is present.
# Standard HeaderLinkPaginator stops only when rel="next" is absent —
# we also need to stop when results="false".

class SentryLinkPaginator(HeaderLinkPaginator):
    """HeaderLinkPaginator extended to honour Sentry's results="false" stop signal."""

    def update_state(self, response: Response, data=None) -> None:  # type: ignore[override]
        next_link = response.links.get("next", {})
        # Stop if results="false" even when the next URL is present
        if next_link.get("results", "true").lower() == "false":
            self._next_reference = None
        else:
            self._next_reference = next_link.get("url")


# ---------------------------------------------------------------------------
# Per-stream declarative specs (path, primary_key, cursor_field, server-side param)
# events is handled as a custom resource — not in _DEFS.
# ---------------------------------------------------------------------------
_DEFS = {
    # issues: server-side pushdown via query= param (JQL-ish lastSeen filter)
    "issues":   ("organizations/{org}/issues/",   "id",      "lastSeen",    "query"),
    # releases: client-side only (no server-side date filter on the list endpoint)
    "releases": ("organizations/{org}/releases/", "version", "dateCreated", None),
    # full_refresh
    "projects": ("organizations/{org}/projects/", "id",      None,          None),
    "teams":    ("organizations/{org}/teams/",    "id",      None,          None),
}

# Page size for declarative streams
_PAGE_SIZE = 100


# ---------------------------------------------------------------------------
# Custom resource: events (per-issue fan-out)
# ---------------------------------------------------------------------------

@dlt.resource(name="events", write_disposition="merge", primary_key="id")
def _events_resource(
    base_url: str,
    headers: dict,
    org: str,
    issues_cursor: str,
    events_cursor: str,
) -> Iterator[dict]:
    """Fetch raw Sentry error events via the per-issue /issues/{id}/events/ endpoint.

    Strategy:
      1. Page through /organizations/{org}/issues/ filtered to issues seen since
         `issues_cursor` (same filter used by the issues stream — this scopes the
         fan-out to only the issues that are active/recently-updated).
      2. For each issue, fetch /issues/{issue_id}/events/ and yield each event
         whose dateCreated > events_cursor (client-side gate so we don't re-yield
         already-seen events when an existing issue has new events).

    The per-issue events endpoint is NOT paginated in the standard Sentry sense
    (it returns up to ~100 events per issue); we use SentryLinkPaginator for safety.
    """
    # Normalise cursors
    issues_since = issues_cursor if (issues_cursor and issues_cursor != "None") else config.INITIAL_CURSOR_ISO
    events_since = events_cursor if (events_cursor and events_cursor != "None") else config.INITIAL_CURSOR_ISO

    client = RESTClient(
        base_url=base_url,
        headers=headers,
        paginator=SentryLinkPaginator(),
    )

    # Build the issues query filter so we only fan out on recently-seen issues
    issues_query = f"lastSeen:>{issues_since}" if issues_since != config.INITIAL_CURSOR_ISO else ""

    issues_params: dict = {
        "query": issues_query,
        "limit": _PAGE_SIZE,
        "sortBy": "date",
    }

    issue_ids = []
    for page in client.paginate(
        f"organizations/{org}/issues/",
        params=issues_params,
    ):
        for issue in page:
            issue_ids.append(issue.get("id"))

    # Fan out: fetch events per issue
    events_client = RESTClient(
        base_url=base_url,
        headers=headers,
        paginator=SentryLinkPaginator(),
    )

    for issue_id in issue_ids:
        if not issue_id:
            continue
        for page in events_client.paginate(
            f"issues/{issue_id}/events/",
            params={"limit": _PAGE_SIZE, "full": "false"},
        ):
            for event in page:
                # Client-side gate: skip events we've already seen
                created = event.get("dateCreated") or ""
                if created and created <= events_since:
                    continue
                # Attach the parent groupID if not already present
                if "groupID" not in event:
                    event = dict(event, groupID=issue_id)
                yield event


# ---------------------------------------------------------------------------
# build_source
# ---------------------------------------------------------------------------

def build_source(ctx):
    """Build the Sentry dlt source for the enabled streams.

    Declarative (rest_api_source): issues, releases, projects, teams.
    Custom resource:               events (per-issue fan-out).
    """
    token = ctx.auth.get("access_token", "api_token", "token", "pat") or ctx.auth.token() or ""
    base = (ctx.base_url or "https://sentry.io/api/0").rstrip("/")

    # Organisation slug — required for all endpoints.
    auth_cfg = ctx.connection.get("auth_config") or {}
    org = (
        auth_cfg.get("org")
        or auth_cfg.get("organization")
        or auth_cfg.get("org_slug")
        or "ORG_SLUG"
    )

    headers = {"Authorization": f"Bearer {token}"}
    requested = set(ctx.stream_names)

    # -----------------------------------------------------------------------
    # Declarative streams: issues, releases, projects, teams
    # -----------------------------------------------------------------------
    resources = []
    for s in ctx.streams:
        d = _DEFS.get(s.stream)
        if not d:
            continue  # events handled separately

        path_tmpl, pk, cursor, param = d
        path = path_tmpl.format(org=org)

        endpoint: dict = {
            "path": path,
            "params": {"limit": _PAGE_SIZE},
            "paginator": SentryLinkPaginator(),
        }
        res: dict = {"name": s.stream, "endpoint": endpoint, "primary_key": pk}

        if s.sync_mode == "incremental" and cursor:
            res["write_disposition"] = "merge"
            initial = ctx.cursors.get(s.stream) or config.INITIAL_CURSOR_ISO

            if param and s.stream == "issues":
                # Server-side pushdown: Sentry issues `query=lastSeen:>{cursor}`.
                # On first sync (no cursor / sentinel), pass an empty query to
                # fetch ALL issues regardless of status.
                if initial and initial != config.INITIAL_CURSOR_ISO:
                    endpoint["params"]["query"] = f"lastSeen:>{initial}"
                else:
                    endpoint["params"]["query"] = ""  # all issues, all statuses
                endpoint["params"]["sortBy"] = "date"
                # Still track the cursor client-side so dlt high-watermarks correctly
                endpoint["incremental"] = {"cursor_path": cursor, "initial_value": initial}

            else:
                # Client-side only (releases — no server-side date param)
                endpoint["incremental"] = {"cursor_path": cursor, "initial_value": initial}

        else:
            # full_refresh (projects, teams)
            res["write_disposition"] = "replace"

        resources.append(res)

    # Build declarative source only when there are declarative streams requested
    declarative_source = None
    declarative_names = set(_DEFS.keys())
    if resources and any(s.stream in declarative_names for s in ctx.streams):
        declarative_source = rest_api_source(
            {
                "client": {
                    "base_url": base,
                    "headers": headers,
                    "paginator": SentryLinkPaginator(),
                },
                "resource_defaults": {
                    "primary_key": "id",
                    "endpoint": {"params": {"limit": _PAGE_SIZE}},
                },
                "resources": resources,
            },
            name="sentry",
        )

    # -----------------------------------------------------------------------
    # Custom resource: events (per-issue fan-out, not expressible declaratively)
    # -----------------------------------------------------------------------
    custom_events = None
    if "events" in requested:
        # Seed both the issues and events cursors so the fan-out scopes correctly.
        # issues_cursor: used to filter which issues we fan out from (only recently-seen).
        # events_cursor: client-side gate to drop already-yielded events.
        ev_spec = ctx.spec("events")
        issues_spec = ctx.spec("issues")
        issues_cursor = (
            ctx.cursors.get("issues")
            or (issues_spec.last_cursor_value if issues_spec else None)
            or config.INITIAL_CURSOR_ISO
        )
        events_cursor = (
            ctx.cursors.get("events")
            or (ev_spec.last_cursor_value if ev_spec else None)
            or config.INITIAL_CURSOR_ISO
        )
        custom_events = _events_resource(
            base_url=base,
            headers=headers,
            org=org,
            issues_cursor=issues_cursor,
            events_cursor=events_cursor,
        )

    # -----------------------------------------------------------------------
    # Combine declarative + custom under one @dlt.source
    # -----------------------------------------------------------------------
    @dlt.source(name="sentry")
    def _combined():
        if declarative_source is not None:
            for r in declarative_source.resources.values():
                if r.name in requested:
                    yield r
        if custom_events is not None:
            yield custom_events

    return _combined()
