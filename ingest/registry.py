"""Source-builder dispatch + the SOURCE MODULE CONTRACT every per-integration source implements.

The engine builds a `SourceContext` for a connection and calls `build_source(ctx)`, which imports
`ingest.sources.<kind>.<slug>` (kind = the integration's `dlt_source`: verified | rest_api |
custom) and calls that module's `build_source(ctx)`.

═══════════════════════════════════════════════════════════════════════════════════════════════
SOURCE MODULE CONTRACT  (what each ingest/sources/<kind>/<slug>.py MUST expose)
═══════════════════════════════════════════════════════════════════════════════════════════════
    def build_source(ctx: SourceContext) -> dlt.sources.DltSource

  • Return a dlt source (a `@dlt.source`-decorated function's RESULT, or any object exposing the
    selected resources) whose RESOURCE NAMES == stream names, restricted to `ctx.stream_names`.
  • Each resource YIELDS the raw API records as plain dicts (the full, unflattened record — the
    custom destination stores it verbatim as `payload` and derives external_id/cursor/hash).
  • Per stream, set the dlt write_disposition + incremental:
      - sync_mode == 'incremental': write_disposition="merge", primary_key = spec.primary_key,
        and gate fetching with dlt.sources.incremental(spec.cursor_field,
        initial_value = ctx.cursors[stream] or a far-past sentinel). Push the cursor to the API
        server-side where possible (since/updated_after/start_time/JQL/filter), else let dlt's
        incremental drop already-seen rows client-side.
      - sync_mode == 'full_refresh': write_disposition="replace", no incremental.
  • Auth: use ctx.auth (ingest.auth.Auth) — .bearer_headers()/.basic_headers()/.token()/.get(...).
    Base URL: ctx.base_url (already region-resolved). Per-integration header quirks (gitlab
    PRIVATE-TOKEN, figma X-Figma-Token, datadog two headers, linear no-Bearer) live HERE.
  • Backfill: when ctx.mode == 'backfill', window-export sources (amplitude/mixpanel) and
    client-side-only streams should bound their windows; steady-state is 'incremental'.
  • DO NOT write to ArcadeDB or import brain/ — just extract. The destination does the loading.

  A source module may also expose `STREAMS = [...]` (the streams it supports) for validation.
═══════════════════════════════════════════════════════════════════════════════════════════════
"""
import importlib
from dataclasses import dataclass, field


@dataclass
class StreamSpec:
    stream: str
    primary_key: str = None
    cursor_field: str = None
    sync_mode: str = "full_refresh"          # 'incremental' | 'full_refresh'
    endpoint_path: str = None
    last_cursor_value: str = None            # None on first sync
    filters: dict = field(default_factory=dict)
    field_map: dict = field(default_factory=dict)


@dataclass
class SourceContext:
    integration: str                          # slug, e.g. 'github'
    connection: dict                          # the connections row (auth_config, region, id, ...)
    integration_row: dict                     # the integrations catalog row (auth_type, dlt_source, ...)
    streams: list                             # list[StreamSpec] — ENABLED streams only
    auth: object                              # ingest.auth.Auth
    base_url: str                             # region-resolved base URL
    mode: str = "incremental"                 # 'incremental' | 'backfill'
    cursors: dict = field(default_factory=dict)  # {stream: last_cursor_value}

    @property
    def stream_names(self):
        return [s.stream for s in self.streams]

    def spec(self, stream):
        for s in self.streams:
            if s.stream == stream:
                return s
        return None


_KIND_PKG = {
    "verified": "ingest.sources.verified",
    "rest_api": "ingest.sources.rest_api",
    "custom": "ingest.sources.custom",
}
# Fallback search order when the declared kind's module isn't present yet.
_FALLBACK = ("ingest.sources.verified", "ingest.sources.rest_api", "ingest.sources.custom")


def _import_source_module(slug, kind):
    pkg = _KIND_PKG.get((kind or "rest_api").lower(), "ingest.sources.rest_api")
    tried = []
    for base in (pkg, *(p for p in _FALLBACK if p != pkg)):
        name = f"{base}.{slug}"
        tried.append(name)
        try:
            return importlib.import_module(name)
        except ModuleNotFoundError as e:
            # Only swallow "module not found"; a real import error inside the module must surface.
            if e.name and (e.name == name or name.startswith(e.name)):
                continue
            raise
    raise NotImplementedError(
        f"No source module for '{slug}' (kind={kind}). Looked for: {', '.join(tried)}. "
        f"Implement build_source(ctx) there — see the SOURCE MODULE CONTRACT in ingest/registry.py."
    )


def build_source(ctx):
    """Import the right per-integration source module and build its dlt source."""
    kind = (ctx.integration_row.get("dlt_source") or "rest_api")
    mod = _import_source_module(ctx.integration, kind)
    if not hasattr(mod, "build_source"):
        raise NotImplementedError(f"{mod.__name__} has no build_source(ctx) — see the contract in ingest/registry.py")
    return mod.build_source(ctx)
