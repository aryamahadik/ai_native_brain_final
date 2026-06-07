"""Linear custom dlt source — GraphQL, Relay cursor pagination.

Linear exposes a SINGLE GraphQL endpoint (POST /graphql). There is no REST list endpoint,
so the declarative rest_api source cannot be used.

Key design decisions grounded in DLT_INGESTION_RESEARCH.md §4 (linear row):

Auth
    Raw API key in the `Authorization` header WITHOUT "Bearer" — this is Linear's documented
    requirement. Using `ctx.auth.token()` directly, no scheme prefix.

Pagination
    Relay cursor: first/after args → pageInfo{endCursor hasNextPage} in the response.
    Each resource loops `while hasNextPage`, passing `endCursor` as `after`.

Server-side incremental
    issues / comments / projects / cycles: `filter:{updatedAt:{gt:"<cursor>"}}` pushed in
    the GraphQL query body. This is the server-side pushdown — only deltas fetched.

Full_refresh streams
    users, teams (and labels / workflow_states when enabled): no updatedAt filter supported
    at the top-level query; fetched in full each run.

Complexity budget
    Linear caps at 10 000 complexity units/query. Issues carry the heaviest selection set;
    we use first=50 there. Lighter streams (users, comments) use first=100.

Comments issue FK
    The stored seed payloads were missing `issue{id}` — we always request it here so
    comments are joinable to issues downstream (fixes the cross-reference gap noted in the
    research doc).

includeArchived
    issues: pass includeArchived:true so archived issues are captured.
    comments/projects/cycles: pass where the API accepts it.

Rate-limit note
    Linear returns HTTP 400 (body ratelimited) rather than 429. httpx raises on 4xx, so
    the generator catches that and re-raises with a clear message.

GUARD: all network is LAZY (inside generator bodies). build_source() constructs without
any network call, so dry-run / import-time validation is safe.
"""

from __future__ import annotations

import dlt
from dlt.sources import DltResource

from ... import config

# ── Constants ────────────────────────────────────────────────────────────────

STREAMS = [
    "issues",
    "comments",
    "users",
    "projects",
    "cycles",
    # catalog also has: teams, labels, workflow_states — add here when needed
]

_GQL_ENDPOINT = "/graphql"
_PAGE_SIZE_HEAVY = 50    # issues — large selection set, stay under 10k complexity
_PAGE_SIZE_LIGHT = 100   # users, comments, cycles, projects — lighter selection sets


# ── GraphQL query bodies ──────────────────────────────────────────────────────

def _issues_query(cursor_iso: str | None, after: str | None) -> dict:
    """Issues query with optional updatedAt server-side filter and Relay cursor."""
    filter_clause = (
        f'filter: {{updatedAt: {{gt: "{cursor_iso}"}}}},' if cursor_iso else ""
    )
    after_clause = f'after: "{after}",' if after else ""
    return {
        "query": f"""
            query {{
              issues(
                first: {_PAGE_SIZE_HEAVY}
                {after_clause}
                {filter_clause}
                includeArchived: true
                orderBy: updatedAt
              ) {{
                nodes {{
                  id
                  identifier
                  title
                  description
                  priority
                  priorityLabel
                  number
                  url
                  createdAt
                  updatedAt
                  archivedAt
                  state {{
                    id
                    name
                    type
                  }}
                  team {{
                    id
                    key
                    name
                  }}
                  assignee {{
                    id
                    name
                    email
                  }}
                  labels {{
                    nodes {{
                      id
                      name
                    }}
                  }}
                  estimate
                  dueDate
                  completedAt
                  canceledAt
                }}
                pageInfo {{
                  hasNextPage
                  endCursor
                }}
              }}
            }}
        """
    }


def _comments_query(cursor_iso: str | None, after: str | None) -> dict:
    """Comments query with optional updatedAt server-side filter.
    NOTE: always includes issue{id} so comments are joinable to issues.
    """
    filter_clause = (
        f'filter: {{updatedAt: {{gt: "{cursor_iso}"}}}},' if cursor_iso else ""
    )
    after_clause = f'after: "{after}",' if after else ""
    return {
        "query": f"""
            query {{
              comments(
                first: {_PAGE_SIZE_LIGHT}
                {after_clause}
                {filter_clause}
                orderBy: updatedAt
              ) {{
                nodes {{
                  id
                  body
                  createdAt
                  updatedAt
                  user {{
                    id
                    name
                    email
                  }}
                  issue {{
                    id
                    identifier
                  }}
                  parent {{
                    id
                  }}
                }}
                pageInfo {{
                  hasNextPage
                  endCursor
                }}
              }}
            }}
        """
    }


def _projects_query(cursor_iso: str | None, after: str | None) -> dict:
    filter_clause = (
        f'filter: {{updatedAt: {{gt: "{cursor_iso}"}}}},' if cursor_iso else ""
    )
    after_clause = f'after: "{after}",' if after else ""
    return {
        "query": f"""
            query {{
              projects(
                first: {_PAGE_SIZE_LIGHT}
                {after_clause}
                {filter_clause}
                orderBy: updatedAt
              ) {{
                nodes {{
                  id
                  name
                  description
                  state
                  progress
                  url
                  createdAt
                  updatedAt
                  targetDate
                  startDate
                  completedAt
                  canceledAt
                  lead {{
                    id
                    name
                  }}
                  teams {{
                    nodes {{
                      id
                      key
                      name
                    }}
                  }}
                }}
                pageInfo {{
                  hasNextPage
                  endCursor
                }}
              }}
            }}
        """
    }


def _cycles_query(cursor_iso: str | None, after: str | None) -> dict:
    filter_clause = (
        f'filter: {{updatedAt: {{gt: "{cursor_iso}"}}}},' if cursor_iso else ""
    )
    after_clause = f'after: "{after}",' if after else ""
    return {
        "query": f"""
            query {{
              cycles(
                first: {_PAGE_SIZE_LIGHT}
                {after_clause}
                {filter_clause}
                orderBy: updatedAt
              ) {{
                nodes {{
                  id
                  number
                  name
                  startsAt
                  endsAt
                  createdAt
                  updatedAt
                  completedAt
                  progress
                  team {{
                    id
                    key
                    name
                  }}
                  issueCountHistory
                  completedIssueCountHistory
                }}
                pageInfo {{
                  hasNextPage
                  endCursor
                }}
              }}
            }}
        """
    }


def _users_query(after: str | None) -> dict:
    """Users — full_refresh (no updatedAt filter on top-level users query)."""
    after_clause = f'after: "{after}",' if after else ""
    return {
        "query": f"""
            query {{
              users(
                first: {_PAGE_SIZE_LIGHT}
                {after_clause}
              ) {{
                nodes {{
                  id
                  name
                  displayName
                  email
                  active
                  admin
                  createdAt
                  updatedAt
                  avatarUrl
                  timezone
                }}
                pageInfo {{
                  hasNextPage
                  endCursor
                }}
              }}
            }}
        """
    }


# ── Generic GraphQL paginator helper ─────────────────────────────────────────

def _gql_nodes(session, url: str, query_fn, *fn_args, collection: str):
    """
    Paginate a Relay-cursor GraphQL collection. Yields raw node dicts.

    query_fn(*fn_args, after) must return the GraphQL request dict.
    collection = the top-level key in data (e.g. "issues", "comments").
    """
    after = None
    while True:
        body = query_fn(*fn_args, after)
        resp = session.post(url, json=body, timeout=60)

        if resp.status_code == 400:
            text = resp.text
            if "RATELIMITED" in text.upper() or "ratelimit" in text.lower():
                raise RuntimeError(
                    f"Linear rate-limited (HTTP 400 RATELIMITED). "
                    f"Reduce request frequency or reduce page size. Body: {text[:300]}"
                )
            # other 400s (auth, bad query, etc.) — surface verbatim
            raise RuntimeError(
                f"Linear GraphQL returned HTTP 400. Body: {text[:500]}"
            )

        resp.raise_for_status()
        body_json = resp.json()

        errors = body_json.get("errors")
        if errors:
            raise RuntimeError(f"Linear GraphQL errors for '{collection}': {errors}")

        data = body_json.get("data", {}).get(collection, {})
        nodes = data.get("nodes", [])
        page_info = data.get("pageInfo", {})

        yield from nodes

        if not page_info.get("hasNextPage"):
            break
        after = page_info.get("endCursor")
        if not after:
            break


# ── Resource factories ────────────────────────────────────────────────────────

def _make_issues_resource(api_url: str, headers: dict, initial_cursor: str | None, sync_mode: str):
    @dlt.resource(
        name="issues",
        write_disposition="merge" if sync_mode == "incremental" else "replace",
        primary_key="id",
    )
    def issues():
        import httpx
        with httpx.Client(headers=headers) as session:
            # Pass initial_cursor only for incremental; None → no filter → full scan
            cursor = initial_cursor if sync_mode == "incremental" else None
            yield from _gql_nodes(
                session, api_url, _issues_query, cursor,
                collection="issues",
            )
    return issues


def _make_comments_resource(api_url: str, headers: dict, initial_cursor: str | None, sync_mode: str):
    @dlt.resource(
        name="comments",
        write_disposition="merge" if sync_mode == "incremental" else "replace",
        primary_key="id",
    )
    def comments():
        import httpx
        with httpx.Client(headers=headers) as session:
            cursor = initial_cursor if sync_mode == "incremental" else None
            yield from _gql_nodes(
                session, api_url, _comments_query, cursor,
                collection="comments",
            )
    return comments


def _make_projects_resource(api_url: str, headers: dict, initial_cursor: str | None, sync_mode: str):
    @dlt.resource(
        name="projects",
        write_disposition="merge" if sync_mode == "incremental" else "replace",
        primary_key="id",
    )
    def projects():
        import httpx
        with httpx.Client(headers=headers) as session:
            cursor = initial_cursor if sync_mode == "incremental" else None
            yield from _gql_nodes(
                session, api_url, _projects_query, cursor,
                collection="projects",
            )
    return projects


def _make_cycles_resource(api_url: str, headers: dict, initial_cursor: str | None, sync_mode: str):
    @dlt.resource(
        name="cycles",
        write_disposition="merge" if sync_mode == "incremental" else "replace",
        primary_key="id",
    )
    def cycles():
        import httpx
        with httpx.Client(headers=headers) as session:
            cursor = initial_cursor if sync_mode == "incremental" else None
            yield from _gql_nodes(
                session, api_url, _cycles_query, cursor,
                collection="cycles",
            )
    return cycles


def _make_users_resource(api_url: str, headers: dict):
    @dlt.resource(
        name="users",
        write_disposition="replace",   # full_refresh — no server-side updatedAt filter
        primary_key="id",
    )
    def users():
        import httpx
        with httpx.Client(headers=headers) as session:
            yield from _gql_nodes(
                session, api_url, _users_query,
                collection="users",
            )
    return users


# ── Public entry point ────────────────────────────────────────────────────────

@dlt.source(name="linear")
def _linear_source(*resources: DltResource):
    """Wrapper dlt source that collects the per-stream resources."""
    return resources


def build_source(ctx):
    """Build the Linear dlt source from a SourceContext.

    No network calls happen here — all fetching is deferred inside the generator
    bodies of each @dlt.resource, so merely constructing the source is safe under
    dry-run / import-time validation.
    """
    # ── Auth ──────────────────────────────────────────────────────────────────
    # Linear auth: raw API key in Authorization header — NO "Bearer" prefix.
    # auth_type is api_key; ctx.auth.token() retrieves from api_key/token/etc.
    api_key = ctx.auth.token() or ctx.auth.get("api_key", "token", "key") or ""
    headers = {"Authorization": api_key, "Content-Type": "application/json"}

    # ── Base URL ──────────────────────────────────────────────────────────────
    base = (ctx.base_url or "https://api.linear.app").rstrip("/")
    api_url = f"{base}{_GQL_ENDPOINT}"

    # ── Build one resource per enabled stream ─────────────────────────────────
    resources: list[DltResource] = []
    requested = set(ctx.stream_names)

    for spec in ctx.streams:
        stream = spec.stream

        if stream == "issues":
            initial = ctx.cursors.get("issues") or config.INITIAL_CURSOR_ISO
            resources.append(
                _make_issues_resource(api_url, headers, initial, spec.sync_mode)
            )

        elif stream == "comments":
            initial = ctx.cursors.get("comments") or config.INITIAL_CURSOR_ISO
            resources.append(
                _make_comments_resource(api_url, headers, initial, spec.sync_mode)
            )

        elif stream == "projects":
            initial = ctx.cursors.get("projects") or config.INITIAL_CURSOR_ISO
            resources.append(
                _make_projects_resource(api_url, headers, initial, spec.sync_mode)
            )

        elif stream == "cycles":
            initial = ctx.cursors.get("cycles") or config.INITIAL_CURSOR_ISO
            resources.append(
                _make_cycles_resource(api_url, headers, initial, spec.sync_mode)
            )

        elif stream == "users":
            # full_refresh: no cursor needed
            resources.append(_make_users_resource(api_url, headers))

        # Additional catalog streams (not in the required set but guard-handled):
        elif stream in ("teams", "labels", "workflow_states"):
            # These are full_refresh reference data; implement as simple full scans
            # when requested. Define inline to keep the file self-contained.
            _stream_name = stream  # capture for closure

            def _make_simple_fr(sname: str):
                field_map = {
                    "teams": ("teams", _PAGE_SIZE_LIGHT),
                    "labels": ("issueLabels", _PAGE_SIZE_LIGHT),  # root field is issueLabels
                    "workflow_states": ("workflowStates", _PAGE_SIZE_LIGHT),
                }
                gql_key, page_size = field_map[sname]

                @dlt.resource(
                    name=sname,
                    write_disposition="replace",
                    primary_key="id",
                )
                def _fr_resource(_key=gql_key, _ps=page_size):
                    import httpx

                    def _query(after):
                        after_clause = f'after: "{after}",' if after else ""
                        return {
                            "query": f"""
                                query {{
                                  {_key}(first: {_ps} {after_clause}) {{
                                    nodes {{
                                      id
                                      name
                                      createdAt
                                      updatedAt
                                    }}
                                    pageInfo {{ hasNextPage endCursor }}
                                  }}
                                }}
                            """
                        }

                    with httpx.Client(headers=headers) as session:
                        yield from _gql_nodes(
                            session, api_url, _query,
                            collection=_key,
                        )

                return _fr_resource

            resources.append(_make_simple_fr(_stream_name))

    return _linear_source(*resources)
