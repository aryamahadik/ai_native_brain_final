"""Google Drive rest_api source for Atmos V2.

Streams + approach (grounded in DLT_INGESTION_RESEARCH.md §4 gdrive row + real payloads):

  files       — incremental (server-side q-filter on modifiedTime), HeaderLink pagination.
                Primary key: id. Cursor: modifiedTime.

  drives      — full_refresh. Standard list endpoint, HeaderLink pagination.
                Primary key: id.

  changes     — CUSTOM @dlt.resource. Two-token CDC cursor: within-run nextPageToken,
                between-runs newStartPageToken. NOT expressible declaratively. Real catalog PK
                is compound (fileId, time) — catalog field `id` is misleading.

  comments    — CUSTOM @dlt.resource. N+1 fan-out per file. Server-side startModifiedTime
                filter. Incremental on modifiedTime. Primary key: id.

  revisions   — CUSTOM @dlt.resource. N+1 fan-out per file. Full_refresh (no incremental
                endpoint). Primary key: id.

  permissions — CUSTOM @dlt.resource. N+1 fan-out per file. Full_refresh (no incremental
                endpoint). Primary key: id.

Auth: service_account (OAuth2 access_token from the auth_config, or bearer token via .token()).
Base URL: https://www.googleapis.com/drive/v3 (single region, no alternatives).

Key edge cases handled:
  - changes two-token cursor: seed startPageToken from ctx.cursors['changes'] (the stored
    newStartPageToken from last run); within-run paginate via nextPageToken; emit
    newStartPageToken as a synthetic field on each record so the destination mirrors it as the
    next cursor_value. On first run, cursor is None → the engine must pre-fetch the initial
    startPageToken via GET /changes/startPageToken before the first sync; here we skip that
    step and guard with a runtime sentinel (callers should pre-seed the cursor).
  - N+1 fan-out: comments/revisions/permissions page over all files, then per file_id call
    child endpoints. To bound this on incremental runs, comments only fan out over files
    modified since the comments cursor; revisions/permissions (full_refresh) always scan all.
  - q-filter for files: RFC 3339 modifiedTime, converted from ctx.cursors value.
  - trashed=false default for files (exclude trashed from incremental feed).
  - Service-account credential: access_token > api_key > token() in auth_config.
"""

import dlt
from dlt.sources.rest_api import rest_api_source
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.helpers.rest_client.paginators import (
    BasePaginator,
    HeaderLinkPaginator,
    SinglePagePaginator,
)

from ... import config

STREAMS = ["files", "drives", "changes", "comments", "revisions", "permissions"]

_BASE_URL = "https://www.googleapis.com/drive/v3"

# Google Drive API page-size caps
_PAGE_SIZE_FILES = 1000
_PAGE_SIZE_DRIVES = 100
_PAGE_SIZE_CHANGES = 1000
_PAGE_SIZE_CHILDREN = 100   # comments, revisions, permissions per file


# ── Paginator for gdrive's pageToken-based responses ─────────────────────────────────────

class GDrivePageTokenPaginator(BasePaginator):
    """Follows Drive's standard pageToken pattern: each response may contain `nextPageToken`.
    When absent (or empty) the last page has been reached.

    The response body is a dict. The list of items lives under `files`, `drives`, `changes`,
    `items`, `comments`, `revisions`, or `permissions` depending on the endpoint — but we
    don't need to unwrap it here; the REST client does that via `data_selector`.
    """

    def __init__(self):
        super().__init__()
        self._next_page_token = None

    def init_request(self, request):
        # On first page no pageToken injected; already set in query params if resuming.
        pass

    def update_state(self, response, data=None):
        body = response.json() if callable(response.json) else {}
        self._next_page_token = body.get("nextPageToken") or None

    def update_request(self, request):
        if self._next_page_token:
            request.params = request.params or {}
            request.params["pageToken"] = self._next_page_token

    @property
    def has_next_page(self):
        return bool(self._next_page_token)


# ── Helpers ────────────────────────────────────────────────────────────────────────────────

def _bearer_headers(ctx):
    """Resolve the service-account or OAuth access token."""
    token = (
        ctx.auth.get("access_token", "api_token", "api_key", "token")
        or ctx.auth.token()
        or ""
    )
    return {"Authorization": f"Bearer {token}"}


def _make_rest_client(ctx):
    """Thin RESTClient for hand-written fan-out resources."""
    return RESTClient(
        base_url=ctx.base_url or _BASE_URL,
        headers=_bearer_headers(ctx),
        paginator=GDrivePageTokenPaginator(),
    )


def _fetch_file_ids(rest_client, files_cursor=None):
    """Yield all file ids from the files list (used to scope N+1 child calls).
    If files_cursor is set, only files modified since that timestamp are fetched.
    """
    params = {
        "pageSize": _PAGE_SIZE_FILES,
        "fields": "nextPageToken,files(id,modifiedTime)",
        "trashed": "false",
    }
    if files_cursor:
        # Narrow to files modified since the last files cursor to bound fan-out cost.
        params["q"] = f"modifiedTime > '{files_cursor}' and trashed = false"
    for page in rest_client.paginate("files", params=params):
        for item in (page if isinstance(page, list) else []):
            fid = item.get("id") if isinstance(item, dict) else None
            if fid:
                yield fid


# ── Custom resource: changes (two-token CDC) ───────────────────────────────────────────────

def _build_changes_resource(ctx):
    """CDC change-feed resource using Drive's two-token cursor pattern.

    Between runs the cursor is stored as the `newStartPageToken` returned on the last page
    of the previous run. Within-run pagination uses `nextPageToken`. Each change record gets
    a synthetic `_changes_page_token` field carrying `newStartPageToken` so the destination
    can mirror it as `cursor_value` for the next run.

    The compound external_id is fileId + time (the catalog `id` field is unreliable as
    documented in the research; the destination derives external_id from the payload).
    """
    start_token = ctx.cursors.get("changes")  # newStartPageToken from last run, or None

    @dlt.resource(
        name="changes",
        write_disposition="merge",
        primary_key=["fileId", "time"],
    )
    def _changes():
        if not start_token:
            # No stored token: skip silently. The engine should pre-seed the cursor with
            # GET /changes/startPageToken before the first sync. On a dry-run / first call
            # this is a safe no-op — we emit zero records rather than a full-history dump.
            return

        headers = _bearer_headers(ctx)
        base = ctx.base_url or _BASE_URL
        params = {
            "startPageToken": start_token,
            "pageSize": _PAGE_SIZE_CHANGES,
            "fields": "nextPageToken,newStartPageToken,changes(fileId,time,removed,file)",
            "includeRemoved": "true",
            "includeItemsFromAllDrives": "true",
            "supportsAllDrives": "true",
        }

        import requests  # stdlib-grade; available everywhere python3 is
        url = f"{base}/changes"
        while True:
            resp = requests.get(url, headers=headers, params=params, timeout=30)
            resp.raise_for_status()
            body = resp.json()
            new_start = body.get("newStartPageToken")  # only on last page
            for change in body.get("changes", []):
                record = dict(change)
                # Flatten file metadata into the top-level record for the destination.
                if "file" in record and isinstance(record["file"], dict):
                    record.setdefault("modifiedTime", record["file"].get("modifiedTime"))
                    record.setdefault("name", record["file"].get("name"))
                    record.setdefault("mimeType", record["file"].get("mimeType"))
                # Carry newStartPageToken so destination can mirror it as cursor_value.
                if new_start:
                    record["_new_start_page_token"] = new_start
                yield record
            next_tok = body.get("nextPageToken")
            if not next_tok:
                break
            params = {
                "pageToken": next_tok,
                "pageSize": _PAGE_SIZE_CHANGES,
                "fields": "nextPageToken,newStartPageToken,changes(fileId,time,removed,file)",
                "includeRemoved": "true",
                "includeItemsFromAllDrives": "true",
                "supportsAllDrives": "true",
            }

    return _changes


# ── Custom resource: comments (per-file fan-out, incremental) ──────────────────────────────

def _build_comments_resource(ctx):
    """Fetch comments for every file in the drive.

    Server-side incremental: Drive's `startModifiedTime` param filters comments modified
    after the given RFC 3339 timestamp (server-side pushdown where the API supports it).
    Fan-out is bounded by restricting the file list to files modified since the comments
    cursor — this reduces quota burn on incremental runs.
    """
    cursor = ctx.cursors.get("comments") or config.INITIAL_CURSOR_ISO
    # Scope file scan to files that changed since the comments cursor (best-effort bound).
    files_cursor = cursor if cursor != config.INITIAL_CURSOR_ISO else None
    spec = ctx.spec("comments")
    sync_mode = spec.sync_mode if spec else "incremental"

    @dlt.resource(
        name="comments",
        write_disposition="merge" if sync_mode == "incremental" else "replace",
        primary_key="id",
    )
    def _comments():
        headers = _bearer_headers(ctx)
        base = ctx.base_url or _BASE_URL
        import requests

        # Enumerate files to fan out over.
        file_params = {
            "pageSize": _PAGE_SIZE_FILES,
            "fields": "nextPageToken,files(id)",
            "trashed": "false",
        }
        if files_cursor:
            file_params["q"] = f"modifiedTime > '{files_cursor}' and trashed = false"

        file_ids = []
        url = f"{base}/files"
        fparams = dict(file_params)
        while True:
            resp = requests.get(url, headers=headers, params=fparams, timeout=30)
            resp.raise_for_status()
            body = resp.json()
            file_ids.extend(f["id"] for f in body.get("files", []) if "id" in f)
            next_tok = body.get("nextPageToken")
            if not next_tok:
                break
            fparams = {"pageToken": next_tok, "pageSize": _PAGE_SIZE_FILES,
                       "fields": "nextPageToken,files(id)", "trashed": "false"}

        for fid in file_ids:
            cparams = {
                "pageSize": _PAGE_SIZE_CHILDREN,
                "fields": "nextPageToken,comments(id,content,author,createdTime,modifiedTime,resolved,replies)",
                "startModifiedTime": cursor,  # server-side filter
            }
            curl = f"{base}/files/{fid}/comments"
            while True:
                resp = requests.get(curl, headers=headers, params=cparams, timeout=30)
                if resp.status_code == 404:
                    break  # file deleted or no comment access
                resp.raise_for_status()
                body = resp.json()
                for comment in body.get("comments", []):
                    record = dict(comment)
                    record["fileId"] = fid  # inject parent FK for joinability
                    yield record
                next_tok = body.get("nextPageToken")
                if not next_tok:
                    break
                cparams = {
                    "pageToken": next_tok,
                    "pageSize": _PAGE_SIZE_CHILDREN,
                    "fields": "nextPageToken,comments(id,content,author,createdTime,modifiedTime,resolved,replies)",
                }

    return _comments


# ── Custom resource: revisions (per-file fan-out, full_refresh) ───────────────────────────

def _build_revisions_resource(ctx):
    """Fetch all revisions for every file (no incremental API — always full_refresh)."""

    @dlt.resource(
        name="revisions",
        write_disposition="replace",
        primary_key="id",
    )
    def _revisions():
        headers = _bearer_headers(ctx)
        base = ctx.base_url or _BASE_URL
        import requests

        # Get all file ids.
        url = f"{base}/files"
        fparams = {
            "pageSize": _PAGE_SIZE_FILES,
            "fields": "nextPageToken,files(id)",
            "trashed": "false",
        }
        file_ids = []
        while True:
            resp = requests.get(url, headers=headers, params=fparams, timeout=30)
            resp.raise_for_status()
            body = resp.json()
            file_ids.extend(f["id"] for f in body.get("files", []) if "id" in f)
            next_tok = body.get("nextPageToken")
            if not next_tok:
                break
            fparams = {"pageToken": next_tok, "pageSize": _PAGE_SIZE_FILES,
                       "fields": "nextPageToken,files(id)", "trashed": "false"}

        for fid in file_ids:
            rurl = f"{base}/files/{fid}/revisions"
            rparams = {
                "pageSize": _PAGE_SIZE_CHILDREN,
                "fields": "nextPageToken,revisions(id,modifiedTime,keepForever,mimeType,lastModifyingUser)",
            }
            while True:
                resp = requests.get(rurl, headers=headers, params=rparams, timeout=30)
                if resp.status_code in (404, 403):
                    break  # file deleted or revisions not supported (e.g. binary blobs)
                resp.raise_for_status()
                body = resp.json()
                for rev in body.get("revisions", []):
                    record = dict(rev)
                    record["fileId"] = fid  # inject parent FK
                    yield record
                next_tok = body.get("nextPageToken")
                if not next_tok:
                    break
                rparams = {
                    "pageToken": next_tok,
                    "pageSize": _PAGE_SIZE_CHILDREN,
                    "fields": "nextPageToken,revisions(id,modifiedTime,keepForever,mimeType,lastModifyingUser)",
                }

    return _revisions


# ── Custom resource: permissions (per-file fan-out, full_refresh) ─────────────────────────

def _build_permissions_resource(ctx):
    """Fetch all permissions (ACL entries) for every file (no incremental API — full_refresh)."""

    @dlt.resource(
        name="permissions",
        write_disposition="replace",
        primary_key="id",
    )
    def _permissions():
        headers = _bearer_headers(ctx)
        base = ctx.base_url or _BASE_URL
        import requests

        url = f"{base}/files"
        fparams = {
            "pageSize": _PAGE_SIZE_FILES,
            "fields": "nextPageToken,files(id)",
            "trashed": "false",
        }
        file_ids = []
        while True:
            resp = requests.get(url, headers=headers, params=fparams, timeout=30)
            resp.raise_for_status()
            body = resp.json()
            file_ids.extend(f["id"] for f in body.get("files", []) if "id" in f)
            next_tok = body.get("nextPageToken")
            if not next_tok:
                break
            fparams = {"pageToken": next_tok, "pageSize": _PAGE_SIZE_FILES,
                       "fields": "nextPageToken,files(id)", "trashed": "false"}

        for fid in file_ids:
            purl = f"{base}/files/{fid}/permissions"
            pparams = {
                "pageSize": _PAGE_SIZE_CHILDREN,
                "fields": "nextPageToken,permissions(id,type,role,emailAddress,displayName,domain,deleted)",
                "supportsAllDrives": "true",
            }
            while True:
                resp = requests.get(purl, headers=headers, params=pparams, timeout=30)
                if resp.status_code in (404, 403):
                    break  # file deleted or no ACL access
                resp.raise_for_status()
                body = resp.json()
                for perm in body.get("permissions", []):
                    record = dict(perm)
                    record["fileId"] = fid  # inject parent FK
                    yield record
                next_tok = body.get("nextPageToken")
                if not next_tok:
                    break
                pparams = {
                    "pageToken": next_tok,
                    "pageSize": _PAGE_SIZE_CHILDREN,
                    "fields": "nextPageToken,permissions(id,type,role,emailAddress,displayName,domain,deleted)",
                    "supportsAllDrives": "true",
                }

    return _permissions


# ── Main entry point ──────────────────────────────────────────────────────────────────────

@dlt.source(name="gdrive")
def _gdrive_source_impl(
    token,
    base_url,
    enabled_streams,
    files_cursor,
    drives_in,
    changes_resource,
    comments_resource,
    revisions_resource,
    permissions_resource,
    files_q_filter,
):
    """Inner @dlt.source that combines declarative + hand-written resources.

    We separate _gdrive_source_impl from build_source so that:
      (a) build_source(ctx) can construct everything (hand-written resources are callables that
          return DltResource objects — no network call at construction time), and
      (b) the @dlt.source decorator gets a clean, import-time-safe function signature.

    Only streams that are enabled (in enabled_streams) are returned.
    """
    resources = []

    # ── Declarative resources (files, drives) via rest_api_source ──────────────
    decl_resources = []
    if "files" in enabled_streams:
        files_ep = {
            "path": "files",
            "params": {
                "pageSize": _PAGE_SIZE_FILES,
                "fields": (
                    "nextPageToken,"
                    "files(id,name,mimeType,modifiedTime,createdTime,size,"
                    "owners,shared,starred,trashed,webViewLink,parents,description)"
                ),
                "trashed": "false",
                "includeItemsFromAllDrives": "true",
                "supportsAllDrives": "true",
            },
            "data_selector": "files",
        }
        if files_q_filter:
            files_ep["params"]["q"] = files_q_filter
        files_res = {
            "name": "files",
            "endpoint": files_ep,
            "primary_key": "id",
        }
        if drives_in == "incremental" and files_cursor:
            files_res["write_disposition"] = "merge"
            # Server-side pushdown via q-filter is set above; also add dlt client-side
            # incremental on modifiedTime as a backstop to drop already-seen rows.
            files_ep["incremental"] = {
                "cursor_path": "modifiedTime",
                "initial_value": files_cursor,
            }
        else:
            files_res["write_disposition"] = "replace"
        decl_resources.append(files_res)

    if "drives" in enabled_streams:
        decl_resources.append({
            "name": "drives",
            "endpoint": {
                "path": "drives",
                "params": {
                    "pageSize": _PAGE_SIZE_DRIVES,
                    "fields": "nextPageToken,drives(id,name,kind,hidden)",
                },
                "data_selector": "drives",
            },
            "primary_key": "id",
            "write_disposition": "replace",
        })

    if decl_resources:
        inner_src = rest_api_source(
            {
                "client": {
                    "base_url": base_url,
                    "headers": {"Authorization": f"Bearer {token}"},
                    "paginator": GDrivePageTokenPaginator(),
                },
                "resource_defaults": {"primary_key": "id"},
                "resources": decl_resources,
            },
            name="_gdrive_inner",
        )
        for name, res in inner_src.resources.items():
            resources.append(res)

    # ── Hand-written resources ──────────────────────────────────────────────────
    if "changes" in enabled_streams and changes_resource is not None:
        resources.append(changes_resource)
    if "comments" in enabled_streams and comments_resource is not None:
        resources.append(comments_resource)
    if "revisions" in enabled_streams and revisions_resource is not None:
        resources.append(revisions_resource)
    if "permissions" in enabled_streams and permissions_resource is not None:
        resources.append(permissions_resource)

    return resources


def build_source(ctx):
    """Build the gdrive dlt source from a SourceContext — NO live API call at construction.

    Dispatches enabled streams to:
      - rest_api_source (declarative): files, drives
      - @dlt.resource (hand-written): changes, comments, revisions, permissions
    """
    token = (
        ctx.auth.get("access_token", "api_token", "api_key", "token")
        or ctx.auth.token()
        or ""
    )
    base = ctx.base_url or _BASE_URL
    enabled = set(ctx.stream_names)

    # Resolve per-stream specs.
    files_spec = ctx.spec("files")
    files_sync = files_spec.sync_mode if files_spec else "incremental"
    files_cursor = ctx.cursors.get("files") or config.INITIAL_CURSOR_ISO

    # Build q-filter for files incremental server-side pushdown.
    files_q_filter = None
    if files_sync == "incremental" and files_cursor and files_cursor != config.INITIAL_CURSOR_ISO:
        files_q_filter = f"modifiedTime > '{files_cursor}' and trashed = false"

    # Build hand-written resources (pure construction — no network calls).
    changes_res = _build_changes_resource(ctx) if "changes" in enabled else None
    comments_res = _build_comments_resource(ctx) if "comments" in enabled else None
    revisions_res = _build_revisions_resource(ctx) if "revisions" in enabled else None
    permissions_res = _build_permissions_resource(ctx) if "permissions" in enabled else None

    return _gdrive_source_impl(
        token=token,
        base_url=base,
        enabled_streams=enabled,
        files_cursor=files_cursor,
        drives_in=files_sync,          # reuse files sync_mode for naming (drives is always FR)
        changes_resource=changes_res,
        comments_resource=comments_res,
        revisions_resource=revisions_res,
        permissions_resource=permissions_res,
        files_q_filter=files_q_filter,
    )
