"""Figma custom source — hand-written @dlt.resource generators.

Why custom (not rest_api declarative):
  - No global file-list endpoint.  File discovery requires traversal:
      team → /teams/{team_id}/projects → per-project /projects/{project_id}/files
      → then fan-out per file_key for file_versions / comments / components.
  - Comments have no pagination (single-shot GET, no next-cursor).
  - rate limit is leaky-bucket, honour Retry-After on 429.

Auth: PAT → `X-Figma-Token` header (NOT `Authorization: Bearer ...`).
Base URL: https://api.figma.com/v1  (single global, no region routing).
team_id: from auth_config["team_id"].

Streams:
  files        incremental  PK=key   cursor=lastModified (→last_modified in catalog)
  file_versions incremental PK=id    cursor=created_at   client-side (no filter param)
  comments     incremental  PK=id    cursor=created_at   client-side, single-shot/file
  projects     full_refresh PK=id    no cursor
  components   full_refresh PK=key   no cursor (updated_at in payload available but catalog=FR)

API references verified against real payloads from integration_raw (atmos_kg, 2026-06-06).
"""

import time
from typing import Iterator

import dlt
from dlt.sources import DltSource

from ... import config

# ── constants ──────────────────────────────────────────────────────────────────
STREAMS = ["files", "file_versions", "comments", "projects", "components"]

_DEFAULT_BASE = "https://api.figma.com/v1"
# Figma /meta endpoint is Tier-3 (light); full /files/{key} is Tier-1 (avoid).
_FIGMA_PAGE_SIZE = 100       # used where the API accepts a limit param
_MAX_RETRIES = 5
_BACKOFF_BASE = 1.0          # seconds; doubled each retry


# ── helpers ────────────────────────────────────────────────────────────────────

def _get(session, url: str, params: dict = None) -> dict:
    """Thin GET with exponential backoff on 429 / 5xx.

    Deliberately LAZY — only called inside generator bodies so merely constructing
    the source (dry-run) never touches the network.
    """
    import httpx  # lazy import — keeps module importable without network calls

    delay = _BACKOFF_BASE
    for attempt in range(_MAX_RETRIES):
        try:
            resp = session.get(url, params=params, timeout=30.0)
        except (httpx.TimeoutException, httpx.NetworkError) as exc:
            if attempt == _MAX_RETRIES - 1:
                raise
            time.sleep(delay)
            delay *= 2
            continue

        if resp.status_code == 200:
            return resp.json()

        if resp.status_code == 429:
            # Honour Retry-After exactly; fall back to exponential
            retry_after = float(resp.headers.get("Retry-After", delay))
            time.sleep(retry_after)
            delay = max(delay * 2, retry_after)
            continue

        if resp.status_code >= 500 and attempt < _MAX_RETRIES - 1:
            time.sleep(delay)
            delay *= 2
            continue

        resp.raise_for_status()

    raise RuntimeError(f"Failed after {_MAX_RETRIES} attempts: GET {url}")


def _make_session(token: str, base_url: str):
    """Build an httpx.Client with Figma auth headers.  Called lazily inside generators."""
    import httpx
    return httpx.Client(
        base_url=base_url,
        headers={
            "X-Figma-Token": token,
            "Accept": "application/json",
        },
    )


# ── file discovery (shared across per-file streams) ───────────────────────────

def _iter_file_keys(session, base_url: str, team_id: str) -> Iterator[dict]:
    """Traverse team → projects → project files; yield raw file-meta dicts.

    Each yielded dict is the raw item from the Figma project-files response:
    {"key": "...", "name": "...", "lastModified": "...", ...}
    Not a full file payload — uses the /projects/{id}/files list, which is Tier-3.
    """
    # 1. Fetch projects for the team
    proj_resp = _get(session, f"{base_url}/teams/{team_id}/projects")
    projects = proj_resp.get("projects") or []

    for proj in projects:
        project_id = proj.get("id")
        if not project_id:
            continue
        # 2. Fetch files for each project
        files_resp = _get(session, f"{base_url}/projects/{project_id}/files")
        files = files_resp.get("files") or []
        for f in files:
            # Attach project_id so downstream consumers can reference it
            f = dict(f)
            f["project_id"] = project_id
            yield f


# ── @dlt.resource generators ──────────────────────────────────────────────────

def _resource_projects(ctx, token: str, base_url: str, team_id: str):
    """Full-refresh list of team projects."""
    @dlt.resource(
        name="projects",
        write_disposition="replace",
        primary_key="id",
    )
    def _projects():
        session = _make_session(token, base_url)
        resp = _get(session, f"{base_url}/teams/{team_id}/projects")
        for proj in (resp.get("projects") or []):
            yield proj

    return _projects


def _resource_files(ctx, token: str, base_url: str, team_id: str):
    """Incremental list of team files, discovered via team→projects→files traversal.

    Cursor field: lastModified (camelCase in the API response).
    The catalog stores cursor_field='last_modified'; we work on the raw API field 'lastModified'
    and let the destination/envelope layer read cursor_value from the actual payload field name.
    dlt.sources.incremental operates on 'lastModified' (the real key in the yielded dict).
    """
    spec = ctx.spec("files")
    initial = ctx.cursors.get("files") or config.INITIAL_CURSOR_ISO

    @dlt.resource(
        name="files",
        write_disposition="merge",
        primary_key="key",
    )
    def _files(
        updated_at=dlt.sources.incremental("lastModified", initial_value=initial),
    ):
        session = _make_session(token, base_url)
        for file_meta in _iter_file_keys(session, base_url, team_id):
            # file_meta keys from /projects/{id}/files:
            # key, name, lastModified, thumbnailUrl, branches (optional)
            yield file_meta

    return _files


def _resource_file_versions(ctx, token: str, base_url: str, team_id: str):
    """Incremental file versions, fanned out per file_key discovered via team traversal.

    No server-side date filter → client-side incremental on created_at.
    Each version record has the file_key injected for cross-referencing.
    """
    initial = ctx.cursors.get("file_versions") or config.INITIAL_CURSOR_ISO

    @dlt.resource(
        name="file_versions",
        write_disposition="merge",
        primary_key="id",
    )
    def _file_versions(
        created_at_cursor=dlt.sources.incremental("created_at", initial_value=initial),
    ):
        session = _make_session(token, base_url)
        for file_meta in _iter_file_keys(session, base_url, team_id):
            file_key = file_meta.get("key")
            if not file_key:
                continue
            resp = _get(session, f"{base_url}/files/{file_key}/versions")
            for ver in (resp.get("versions") or []):
                ver = dict(ver)
                ver["file_key"] = file_key   # inject FK for joinability
                yield ver

    return _file_versions


def _resource_comments(ctx, token: str, base_url: str, team_id: str):
    """Incremental comments, fanned out per file_key.

    Figma /files/{key}/comments returns all comments in a single shot (no pagination).
    Client-side incremental cursor on created_at.
    Each comment record has file_key injected.
    """
    initial = ctx.cursors.get("comments") or config.INITIAL_CURSOR_ISO

    @dlt.resource(
        name="comments",
        write_disposition="merge",
        primary_key="id",
    )
    def _comments(
        created_at_cursor=dlt.sources.incremental("created_at", initial_value=initial),
    ):
        session = _make_session(token, base_url)
        for file_meta in _iter_file_keys(session, base_url, team_id):
            file_key = file_meta.get("key")
            if not file_key:
                continue
            resp = _get(session, f"{base_url}/files/{file_key}/comments")
            for comment in (resp.get("comments") or []):
                comment = dict(comment)
                comment["file_key"] = file_key   # inject FK
                yield comment

    return _comments


def _resource_components(ctx, token: str, base_url: str, team_id: str):
    """Full-refresh published components from the team component library.

    Figma exposes /teams/{team_id}/components (Team Library) returning components
    with pagination via cursor.  Each record has: key, name, file_key, created_at,
    updated_at, description, etc.
    """
    @dlt.resource(
        name="components",
        write_disposition="replace",
        primary_key="key",
    )
    def _components():
        session = _make_session(token, base_url)
        # Team library components endpoint supports cursor-based pagination
        after = None
        while True:
            params: dict = {"page_size": _FIGMA_PAGE_SIZE}
            if after:
                params["after"] = after

            resp = _get(session, f"{base_url}/teams/{team_id}/components", params=params)
            meta = resp.get("meta") or {}
            items = meta.get("components") or resp.get("components") or []

            for comp in items:
                yield dict(comp)

            # Pagination: cursor is in meta.cursor (integer offset token)
            cursor = meta.get("cursor")
            if not cursor or not items:
                break
            after = cursor

    return _components


# ── source builder (the contract entry point) ──────────────────────────────────

@dlt.source(name="figma")
def _figma_source(*resources):
    """Thin @dlt.source wrapper that assembles the selected resource generators."""
    return resources


def build_source(ctx) -> DltSource:
    """Build the Figma dlt source for the given SourceContext.

    Grounding facts (verified 2026-06-06):
      - auth_type = 'pat'   → X-Figma-Token header (NOT Authorization: Bearer)
      - base_url  = https://api.figma.com/v1
      - team_id   from auth_config["team_id"]
      - Streams: files(incremental/key/lastModified), file_versions(incremental/id/created_at),
                 comments(incremental/id/created_at), projects(full_refresh/id),
                 components(full_refresh/key)
      - No global file-list endpoint → team→projects→files traversal inside generators (lazy).
      - All network is LAZY: merely calling build_source() never hits the API.
    """
    # Resolve credentials — no network call here
    token = ctx.auth.get("access_token", "api_token", "token", "pat",
                          "personal_access_token") or ctx.auth.token() or ""
    base_url = (ctx.base_url or _DEFAULT_BASE).rstrip("/")
    auth_cfg = ctx.connection.get("auth_config") or {}
    team_id = auth_cfg.get("team_id") or auth_cfg.get("team") or "TEAM_ID"

    # Map of stream name → resource factory function
    _factories = {
        "projects":      _resource_projects,
        "files":         _resource_files,
        "file_versions": _resource_file_versions,
        "comments":      _resource_comments,
        "components":    _resource_components,
    }

    selected = []
    for s in ctx.streams:
        factory = _factories.get(s.stream)
        if not factory:
            continue
        resource_obj = factory(ctx, token, base_url, team_id)
        selected.append(resource_obj)

    return _figma_source(*selected)
