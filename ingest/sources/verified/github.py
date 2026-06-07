"""GitHub REST API source — verified kind, implemented as rest_api_fallback.

APPROACH: rest_api_fallback
-----------------------------
The dlt verified 'github' source (vendored via `dlt init github duckdb`) uses GraphQL
(github_reactions / github_repo_events factories) and yields a GraphQL-shaped record
structure that does NOT match the REST API payloads already stored in integration_raw
(which have id/state/user/labels/head/base/sha/commit.committer.date top-level fields).
It also covers only issues + pull_requests + repo_events, leaving commits and comments
as gaps. Vendoring it would require:
  1. Reshaping GraphQL output to match the existing REST payload schema.
  2. Adding supplemental rest_api resources for commits and comments anyway.
  3. Fighting dlt.secrets.value injection (it tries to read from secrets.toml, not ctx.auth).

Decision: implement all 5 streams via rest_api_source against the GitHub REST v3 API.
This mirrors the gitlab exemplar exactly, yields the same record shapes as the seeded
integration_raw payloads, and keeps auth/cursor wiring uniform.

Streams implemented (from catalog integration_streams + task spec):
  issues         incremental  id/updated_at        server-side: ?since=
  pull_requests  incremental  id/updated_at        client-side only (no since param on /pulls)
  commits        incremental  sha/commit.committer.date  server-side: ?since=
  comments       incremental  id/updated_at        server-side: ?since=
  events         incremental  id/created_at        client-side only (30-day cap, ~300 max)

Auth: PAT → Authorization: Bearer <token>  (GitHub REST v3 standard)
Pagination: Link header (RFC 5988 rel=next) — GitHub's native pagination.
owner/repo: from auth_config["owner"] and auth_config["repo"] (or "repository").
  The operator must set these when connecting a GitHub org/repo. If absent we fall back
  to safe placeholder strings so build_source constructs cleanly in dry-run.

Edge cases handled:
  - issues endpoint returns PRs too: state=all, no filter here (the brain's Lane-T can
    distinguish via the `pull_request` key; filtering at ingest would silently drop PRs).
  - pull_requests: no ?since param → client-side cursor (dlt incremental drops old rows).
  - commits: ?since= uses the cursor ISO value; GitHub filters by committer date per docs.
    envelope.py derives cursor_value from commit.committer.date (OVERRIDES table).
  - comments: repo-level /issues/comments endpoint returns all issue+PR comments sorted by
    updated_at; ?since= is a proper server-side filter.
  - events: 30-day retention window + ~300 item hard cap (public repos); client-side cursor
    with early-exit on start_out_of_range; string `id` field (not int).

Catalog note: the task spec requests [issues, commits, pull_requests, comments, events].
The catalog also contains [repositories, releases] which this module handles as
full_refresh streams when present in ctx.stream_names.
"""

import dlt
from dlt.sources.rest_api import rest_api_source
from dlt.sources.helpers.rest_client.paginators import HeaderLinkPaginator

from ... import config

STREAMS = ["issues", "pull_requests", "commits", "comments", "events", "releases", "repositories"]

# stream -> (path template, primary_key, cursor_field, server-side incremental param or None)
# cursor_field is the dlt incremental cursor_path (dotted path into the raw record).
# Notes:
#   commits: GitHub REST returns `commit.committer.date` (nested); the envelope OVERRIDES table
#            resolves cursor_value from this path. We use the same path for dlt incremental.
#            `since` filters by committer date on the GitHub API (author date is uncertain —
#            see research §7; committer date is the safer choice for a stable monotonic cursor).
#   events:  `id` is a string on GitHub events (not int) — primary_key is still "id".
_DEFS = {
    "issues":         ("repos/{owner}/{repo}/issues",          "id",  "updated_at",            "since"),
    "pull_requests":  ("repos/{owner}/{repo}/pulls",           "id",  "updated_at",            None),
    "commits":        ("repos/{owner}/{repo}/commits",         "sha", "commit.committer.date", "since"),
    "comments":       ("repos/{owner}/{repo}/issues/comments", "id",  "updated_at",            "since"),
    "events":         ("repos/{owner}/{repo}/events",          "id",  "created_at",            None),
    "releases":       ("repos/{owner}/{repo}/releases",        "id",  None,                    None),
    "repositories":   ("repos/{owner}/{repo}",                 "id",  None,                    None),
}

# Default request parameters per stream (added to every request for that stream).
_PARAMS = {
    "issues":        {"state": "all", "per_page": 100},
    "pull_requests": {"state": "all", "per_page": 100},
    "commits":       {"per_page": 100},
    "comments":      {"per_page": 100, "sort": "updated", "direction": "asc"},
    "events":        {"per_page": 100},
    "releases":      {"per_page": 100},
    "repositories":  {},
}


def build_source(ctx):
    """Build a dlt rest_api_source covering the enabled GitHub streams.

    Args:
        ctx: SourceContext — carries auth, base_url, streams (enabled only), cursors.

    Returns:
        A dlt source object whose resource names match ctx.stream_names.
    """
    # ── Auth ─────────────────────────────────────────────────────────────────
    token = ctx.auth.get("access_token", "api_token", "token", "pat") or ctx.auth.token() or ""
    base = (ctx.base_url or "https://api.github.com").rstrip("/")

    # ── owner / repo ─────────────────────────────────────────────────────────
    auth_cfg = ctx.connection.get("auth_config") or {}
    owner = auth_cfg.get("owner") or auth_cfg.get("org") or "OWNER"
    repo = (auth_cfg.get("repo") or auth_cfg.get("repository")
            or auth_cfg.get("repo_name") or "REPO")

    # ── Build per-stream resource dicts ──────────────────────────────────────
    resources = []
    for s in ctx.streams:
        d = _DEFS.get(s.stream)
        if not d:
            continue
        path_tmpl, pk, cursor, param = d

        # Fill owner/repo placeholders (safe even in dry-run with placeholder strings).
        path = path_tmpl.format(owner=owner, repo=repo)

        params = dict(_PARAMS.get(s.stream, {"per_page": 100}))

        endpoint: dict = {"path": path, "params": params}
        res: dict = {"name": s.stream, "endpoint": endpoint, "primary_key": pk}

        if s.sync_mode == "incremental" and cursor:
            res["write_disposition"] = "merge"
            initial = ctx.cursors.get(s.stream) or config.INITIAL_CURSOR_ISO
            if param:
                # Server-side pushdown: inject cursor value into the query param.
                # dlt replaces this with the high-water mark on each run.
                endpoint["params"][param] = {
                    "type": "incremental",
                    "cursor_path": cursor,
                    "initial_value": initial,
                }
            else:
                # Client-side only: dlt fetches all pages, drops rows older than the cursor.
                # Used for pull_requests (no ?since) and events (no date filter).
                # Per dlt rest_api schema, `incremental` must be nested under `endpoint`.
                endpoint["incremental"] = {
                    "cursor_path": cursor,
                    "initial_value": initial,
                }
        else:
            # full_refresh (releases, repositories, or any stream with no cursor).
            res["write_disposition"] = "replace"

        resources.append(res)

    # ── Headers ──────────────────────────────────────────────────────────────
    headers: dict = {"Accept": "application/vnd.github+json",
                     "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    return rest_api_source(
        {
            "client": {
                "base_url": base,
                "headers": headers,
                # GitHub paginates via RFC 5988 Link header (rel="next").
                "paginator": HeaderLinkPaginator(),
            },
            "resource_defaults": {
                "primary_key": "id",
                "endpoint": {"params": {"per_page": 100}},
            },
            "resources": resources,
        },
        name="github",
    )
