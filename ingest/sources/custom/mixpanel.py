"""Mixpanel custom source — hand-written @dlt.resource generators.

Why custom (not rest_api declarative):
  - events: Export API returns JSONL-streaming (not paginated JSON); requires a date-window
    loop bounded by cursor + a ~2h lag sentinel; inclusive windows → must dedupe on insert_id.
  - profiles: Engage API uses session_id pagination (not Link/offset/cursor in headers or body);
    session_id is returned in the first response and forwarded to subsequent pages.

Auth: service_account → HTTP Basic  username=service_account_username  password=secret
  Mixpanel service-account username format: <username>.XXXXXX (as created in the project settings).
  auth_config keys tried: "username"/"service_account_username" + "secret"/"service_account_secret".

Base URLs (region-routed via ctx.base_url):
  - Query/Engage  API: https://mixpanel.com/api          (same host for all regions in SDK but
                       EU=https://eu.mixpanel.com/api, IN=https://in.mixpanel.com/api)
  - Export        API: uses a DIFFERENT host — data.mixpanel.com (US) or
                       data-eu.mixpanel.com (EU) or data-in.mixpanel.com (IN).
  The Export host is derived from ctx.base_url (query host) at build time.

Project-id: required for the Export API path.  Read from auth_config["project_id"].

Streams:
  events    incremental  PK=insert_id  cursor=time  (Unix epoch int in properties; promoted
                         to top-level in the yielded dict for cursor tracking)
             → Export API  GET data.mixpanel.com/api/2.0/export
             → Date-window loop from cursor_date to now-2h in daily chunks (each chunk yields
                JSONL lines). inclusive windows → dedupe handled by merge+PK at destination.
  profiles  full_refresh PK=distinct_id  no cursor
             → Engage API  GET mixpanel.com/api/query/engage  session_id pagination

API references verified against real payloads from integration_raw (atmos_kg, 2026-06-06):
  events payload:   {"insert_id": "...", "event": "...",
                     "properties": {"$insert_id": "...", "distinct_id": "...", "time": <int>, ...}}
  profiles payload: {"distinct_id": "...", "$properties": {...}}
"""

import time as _time_mod
from datetime import datetime, timedelta, timezone
from typing import Iterator

import dlt
from dlt.sources import DltSource

from ... import config

# ── constants ──────────────────────────────────────────────────────────────────

STREAMS = ["events", "profiles"]

# Export API has a ~2h ingestion lag; don't request data more recent than this.
_EXPORT_LAG_HOURS = 2
# Chunk size for the date-window loop: daily chunks are safe for moderate volumes;
# narrow to hourly if the 100k/request cap is hit (flagged in research doc).
_CHUNK_DAYS = 1
# Engage profiles page size (empirical max is ~1000).
_PROFILES_PAGE_SIZE = 1000
# HTTP retry / backoff
_MAX_RETRIES = 5
_BACKOFF_BASE = 2.0   # seconds; doubles each retry

# Region → Export API host mapping (data host is separate from the query host).
# Derived from ctx.base_url (the query host) rather than stored separately.
_EXPORT_HOSTS = {
    "mixpanel.com":      "https://data.mixpanel.com",
    "eu.mixpanel.com":   "https://data-eu.mixpanel.com",
    "in.mixpanel.com":   "https://data-in.mixpanel.com",
}
_DEFAULT_EXPORT_HOST = "https://data.mixpanel.com"


# ── helpers ────────────────────────────────────────────────────────────────────

def _export_host_from_base(base_url: str) -> str:
    """Derive the Export API host from the query base URL.

    ctx.base_url examples:
      "https://mixpanel.com/api"      → "https://data.mixpanel.com"
      "https://eu.mixpanel.com/api"   → "https://data-eu.mixpanel.com"
      "https://in.mixpanel.com/api"   → "https://data-in.mixpanel.com"

    Match longest domain key first so that "eu.mixpanel.com" takes priority over
    the generic "mixpanel.com" substring.
    """
    if not base_url:
        return _DEFAULT_EXPORT_HOST
    # Sort by key length descending → most-specific prefix wins
    for domain in sorted(_EXPORT_HOSTS, key=len, reverse=True):
        if domain in base_url:
            return _EXPORT_HOSTS[domain]
    return _DEFAULT_EXPORT_HOST


def _make_basic_auth(ctx) -> tuple:
    """Return (username, password) for HTTP Basic auth from the service account config.

    Mixpanel service-account credentials are stored as:
      auth_config["username"] + auth_config["secret"]
    or the longer-form variant names below.
    """
    username = ctx.auth.get(
        "username",
        "service_account_username",
        "service_account",
        "user",
        "email",
        default="",
    ) or ""
    secret = ctx.auth.get(
        "secret",
        "service_account_secret",
        "api_secret",
        "password",
        "token",
        "api_key",
        default="",
    ) or ""
    return (username, secret)


def _make_session(username: str, secret: str):
    """Build an httpx.Client with HTTP Basic auth.  Called lazily inside generator bodies."""
    import httpx  # lazy — keeps module importable without network calls at build time
    return httpx.Client(
        auth=(username, secret),
        headers={"Accept": "application/json"},
        timeout=120.0,   # Export responses can be large/slow
    )


def _get_json(session, url: str, params: dict = None) -> dict:
    """GET a JSON endpoint with exponential backoff on 429/5xx.  Lazy — inside generators only."""
    delay = _BACKOFF_BASE
    for attempt in range(_MAX_RETRIES):
        try:
            resp = session.get(url, params=params)
        except Exception:
            if attempt == _MAX_RETRIES - 1:
                raise
            _time_mod.sleep(delay)
            delay *= 2
            continue

        if resp.status_code == 200:
            return resp.json()

        if resp.status_code == 429:
            retry_after = float(resp.headers.get("Retry-After", delay))
            _time_mod.sleep(retry_after)
            delay = max(delay * 2, retry_after)
            continue

        if resp.status_code >= 500 and attempt < _MAX_RETRIES - 1:
            _time_mod.sleep(delay)
            delay *= 2
            continue

        resp.raise_for_status()

    raise RuntimeError(f"Failed after {_MAX_RETRIES} attempts: GET {url}")


def _iter_export_window(
    session,
    export_url: str,
    project_id: str,
    from_date: datetime,
    to_date: datetime,
) -> Iterator[dict]:
    """Stream one date-window chunk from the Mixpanel Export API (JSONL).

    Export API: GET /api/2.0/export
    Required params: project_id, from_date (YYYY-MM-DD), to_date (YYYY-MM-DD).
    Response: newline-delimited JSON (one event object per line).
    Each event is: {"event": "...", "properties": {"$insert_id": "...", "time": <int>, ...}}

    The yielded dict is augmented with top-level "insert_id" and "time" fields (promoted
    from properties) so the destination / envelope layer can extract external_id and
    cursor_value without needing to know they're nested.
    """
    import httpx  # lazy

    params = {
        "project_id": project_id,
        "from_date": from_date.strftime("%Y-%m-%d"),
        "to_date": to_date.strftime("%Y-%m-%d"),
    }

    delay = _BACKOFF_BASE
    for attempt in range(_MAX_RETRIES):
        try:
            with session.stream("GET", export_url, params=params) as resp:
                if resp.status_code == 429:
                    retry_after = float(resp.headers.get("Retry-After", delay))
                    _time_mod.sleep(retry_after)
                    delay = max(delay * 2, retry_after)
                    continue

                if resp.status_code >= 500 and attempt < _MAX_RETRIES - 1:
                    _time_mod.sleep(delay)
                    delay *= 2
                    continue

                resp.raise_for_status()

                # Stream JSONL line by line
                import json as _json
                for raw_line in resp.iter_lines():
                    line = raw_line.strip()
                    if not line:
                        continue
                    try:
                        record = _json.loads(line)
                    except _json.JSONDecodeError:
                        continue

                    if not isinstance(record, dict):
                        continue

                    # Promote insert_id and time to top level for easy external_id + cursor access.
                    props = record.get("properties") or {}
                    # insert_id: prefer properties.$insert_id (the canonical dedup key);
                    # fall back to a top-level insert_id if already present.
                    insert_id = (
                        props.get("$insert_id")
                        or props.get("insert_id")
                        or record.get("insert_id")
                        or ""
                    )
                    epoch_time = props.get("time")  # Unix epoch seconds (int)

                    out = dict(record)
                    out["insert_id"] = insert_id       # stable PK promoted to top level
                    if epoch_time is not None:
                        out["time"] = int(epoch_time)  # epoch-seconds cursor at top level

                    yield out
            # Successful stream — break retry loop
            return

        except (Exception,) as exc:
            # httpx streaming errors: retry
            if attempt == _MAX_RETRIES - 1:
                raise
            _time_mod.sleep(delay)
            delay *= 2


def _cursor_to_date(cursor_value: str | None) -> datetime:
    """Convert a stored cursor_value to a UTC datetime for the export window start.

    The cursor is stored as an epoch-seconds integer (as a string by the destination).
    Fall back to INITIAL_CURSOR_ISO if absent or unparseable.
    """
    if cursor_value:
        # Try epoch-seconds integer string first (our stored format)
        try:
            return datetime.fromtimestamp(int(cursor_value), tz=timezone.utc)
        except (ValueError, OverflowError):
            pass
        # Try ISO-8601 string (e.g. the INITIAL_CURSOR_ISO sentinel)
        try:
            dt = datetime.fromisoformat(cursor_value.replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc)
        except ValueError:
            pass

    # Absolute fallback: parse the configured sentinel
    sentinel = config.INITIAL_CURSOR_ISO  # e.g. "2020-01-01T00:00:00Z"
    try:
        return datetime.fromisoformat(sentinel.replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return datetime(2020, 1, 1, tzinfo=timezone.utc)


# ── @dlt.resource generators ──────────────────────────────────────────────────

def _resource_events(ctx, username: str, secret: str, base_url: str, project_id: str):
    """Incremental event export via the Mixpanel Export API (JSONL streaming).

    Date-window loop from last cursor to (now - LAG), daily chunks.
    Merge on insert_id (top-level, promoted from properties.$insert_id).
    Server-side cursor: date-window restricts the export to new events only.
    Inclusive windows → PK-based merge at destination deduplicates any overlap.

    The cursor field is "time" (epoch-seconds int, top-level in the yielded record).
    dlt.sources.incremental is attached on "time" to track the high-water mark.
    """
    initial_cursor = ctx.cursors.get("events") or config.INITIAL_CURSOR_ISO
    # Derive the export (data) host from the query base_url
    export_host = _export_host_from_base(base_url)
    export_url = f"{export_host}/api/2.0/export"

    @dlt.resource(
        name="events",
        write_disposition="merge",
        primary_key="insert_id",
    )
    def _events(
        time_cursor=dlt.sources.incremental("time", initial_value=initial_cursor),
    ):
        # All network is lazy — inside the generator body.
        session = _make_session(username, secret)

        # Determine window start from the stored cursor
        window_start = _cursor_to_date(ctx.cursors.get("events"))

        # Upper bound: now minus the ~2h export lag
        window_end = datetime.now(tz=timezone.utc) - timedelta(hours=_EXPORT_LAG_HOURS)

        if window_start >= window_end:
            # Already up to date (nothing new within the lag window)
            return

        # Iterate daily chunks to respect the 100k/request cap
        chunk_start = window_start
        while chunk_start < window_end:
            chunk_end = min(chunk_start + timedelta(days=_CHUNK_DAYS), window_end)
            yield from _iter_export_window(
                session,
                export_url,
                project_id,
                chunk_start,
                chunk_end,
            )
            chunk_start = chunk_end

    return _events


def _resource_profiles(ctx, username: str, secret: str, base_url: str, project_id: str):
    """Full-refresh user profiles via the Mixpanel Engage API.

    Engage API: GET /api/query/engage
    Pagination: session_id returned in the first response, forwarded to subsequent pages.
    Each result page has: {"status": "ok", "results": [...], "session_id": "...", "page": N,
                           "page_size": M, "total": T}
    Each profile record: {"$distinct_id": "...", "$properties": {...}}

    The yielded dict is flattened to {"distinct_id": "...", "$properties": {...}}
    so external_id derivation (from distinct_id) is straightforward.

    Profiles have no reliable incremental cursor → full_refresh (write_disposition="replace").
    """
    engage_url = f"{base_url.rstrip('/')}/query/engage"

    @dlt.resource(
        name="profiles",
        write_disposition="replace",
        primary_key="distinct_id",
    )
    def _profiles():
        # All network is lazy — inside the generator body.
        session = _make_session(username, secret)

        page = 0
        session_id = None
        params: dict = {
            "project_id": project_id,
            "page_size": _PROFILES_PAGE_SIZE,
        }

        while True:
            if session_id:
                # Subsequent pages: must provide session_id + page number
                params = {
                    "project_id": project_id,
                    "page_size": _PROFILES_PAGE_SIZE,
                    "session_id": session_id,
                    "page": page,
                }

            data = _get_json(session, engage_url, params=params)

            if data.get("status") != "ok":
                # API-level error (e.g. invalid credentials); stop gracefully
                break

            results = data.get("results") or []
            for profile in results:
                if not isinstance(profile, dict):
                    continue
                # Normalize: API returns "$distinct_id" (dollar-prefixed);
                # promote to plain "distinct_id" for consistent external_id extraction.
                # Keep original "$distinct_id" in the payload for fidelity.
                distinct_id = (
                    profile.get("$distinct_id")
                    or profile.get("distinct_id")
                    or ""
                )
                out = dict(profile)
                out["distinct_id"] = distinct_id   # plain-name copy at top level
                yield out

            # Advance pagination via session_id
            if not session_id:
                session_id = data.get("session_id")
            total = data.get("total") or 0
            page_size = data.get("page_size") or _PROFILES_PAGE_SIZE
            page += 1

            # Stop when we have exhausted all pages
            if not results or (page * page_size) >= total:
                break

    return _profiles


# ── source builder (the contract entry point) ──────────────────────────────────

@dlt.source(name="mixpanel")
def _mixpanel_source(*resources):
    """Thin @dlt.source wrapper that assembles the selected resource generators."""
    return resources


def build_source(ctx) -> DltSource:
    """Build the Mixpanel dlt source for the given SourceContext.

    Grounding facts (verified 2026-06-06):
      - auth_type    = 'service_account'  → HTTP Basic (username:secret)
      - base_url     = ctx.base_url (region-resolved query host, e.g. https://mixpanel.com/api)
      - Export host  = derived from base_url (data.mixpanel.com / data-eu / data-in)
      - project_id   from auth_config["project_id"]
      - events:   incremental/insert_id/time  Export API JSONL streaming date-window
      - profiles: full_refresh/distinct_id   Engage API session_id pagination
      - All network is LAZY: merely calling build_source() never hits the API.
    """
    # Resolve credentials — no network call here
    username, secret = _make_basic_auth(ctx)

    base_url = (ctx.base_url or "https://mixpanel.com/api").rstrip("/")

    auth_cfg = ctx.connection.get("auth_config") or {}
    project_id = str(auth_cfg.get("project_id") or auth_cfg.get("project") or "PROJECT_ID")

    _factories = {
        "events":   _resource_events,
        "profiles": _resource_profiles,
    }

    selected = []
    for s in ctx.streams:
        factory = _factories.get(s.stream)
        if not factory:
            continue
        resource_obj = factory(ctx, username, secret, base_url, project_id)
        selected.append(resource_obj)

    return _mixpanel_source(*selected)
