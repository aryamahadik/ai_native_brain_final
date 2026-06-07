"""GitLab rest_api source — REFERENCE EXEMPLAR for the rest_api builders.

Pattern every rest_api source follows (see the SOURCE MODULE CONTRACT in ingest/registry.py):
  1. Resolve auth + base_url from ctx (GitLab → PRIVATE-TOKEN header, base /api/v4).
  2. Define per-stream specs (path, primary_key, cursor_field, server-side incremental param).
  3. Emit a `rest_api_source` with ONE resource per ENABLED stream:
       - incremental  → write_disposition="merge", primary_key, and the cursor pushed to the API
         via its server-side filter param (GitLab `updated_after`) seeded from ctx.cursors.
       - full_refresh → write_disposition="replace".
  4. Resource names == stream names; records are yielded raw → the custom destination stores them.

GitLab is project-scoped: every stream lives under /projects/{project_id}/... The project id comes
from the connection's auth_config (`project_id`); a full multi-project sync would iterate projects
(left to the production refinement — this exemplar syncs one configured project).
"""
import dlt
from dlt.sources.rest_api import rest_api_source
from dlt.sources.helpers.rest_client.paginators import HeaderLinkPaginator

from ... import config

STREAMS = ["issues", "commits", "merge_requests", "jobs", "pipelines"]

# stream -> (path template, primary_key, cursor_field, server-side incremental param or None)
_DEFS = {
    "issues":         ("projects/{pid}/issues",         "id",  "updated_at",     "updated_after"),
    "merge_requests": ("projects/{pid}/merge_requests", "id",  "updated_at",     "updated_after"),
    "commits":        ("projects/{pid}/repository/commits", "id", "committed_date", "since"),
    "pipelines":      ("projects/{pid}/pipelines",      "id",  "updated_at",     "updated_after"),
    "jobs":           ("projects/{pid}/jobs",           "id",  None,             None),  # no date filter → id-keyset append
}


def build_source(ctx):
    token = ctx.auth.get("access_token", "api_token", "token", "pat") or ctx.auth.token() or ""
    base = ctx.base_url or "https://gitlab.com/api/v4"
    pid = (ctx.connection.get("auth_config") or {}).get("project_id") \
        or (ctx.connection.get("auth_config") or {}).get("project") or "PROJECT_ID"

    resources = []
    for s in ctx.streams:
        d = _DEFS.get(s.stream)
        if not d:
            continue
        path, pk, cursor, param = d
        endpoint = {"path": path.format(pid=pid), "params": {"per_page": 100}}
        res = {"name": s.stream, "endpoint": endpoint, "primary_key": pk}
        if s.sync_mode == "incremental" and cursor:
            res["write_disposition"] = "merge"
            initial = ctx.cursors.get(s.stream) or config.INITIAL_CURSOR_ISO
            if param:  # server-side pushdown
                endpoint["params"][param] = {
                    "type": "incremental", "cursor_path": cursor, "initial_value": initial}
            else:      # client-side: dlt drops already-seen rows by the cursor
                endpoint["incremental"] = {"cursor_path": cursor, "initial_value": initial}
        else:
            res["write_disposition"] = "replace"
        resources.append(res)

    return rest_api_source({
        "client": {
            "base_url": base,
            "headers": {"PRIVATE-TOKEN": token},
            "paginator": HeaderLinkPaginator(),
        },
        "resource_defaults": {"primary_key": "id", "endpoint": {"params": {"per_page": 100}}},
        "resources": resources,
    }, name="gitlab")
