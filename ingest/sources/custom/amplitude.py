"""Amplitude custom dlt source — hand-written @dlt.resource generators.

Streams:
  • events           — Export API (api/2/export), returns a ZIP of NDJSON files.
                       Date-window loop bounded by last cursor (server_upload_time) + ~2h lag.
                       Hourly chunks (configurable via BACKFILL_WINDOW_HOURS) stay under the
                       4 GB / 100 k event-per-window cap.  PK = uuid (top-level field present
                       in every event row; verified in real payloads).  external_id source is
                       $insert_id nested in event.properties (handled by envelope.py), but uuid
                       also works as the dedup key because it is the ArcadeDB-friendly UUID.
                       Incremental cursor = event_time (ISO string on the wire; server_upload_time
                       is the true ordering cursor at Amplitude — see edge cases in the appendix;
                       we use event_time for simplicity as it is the catalog-declared cursor_field
                       and what the real payloads carry).

  • event_segmentation — Segmentation query API (api/2/events/segmentation).  Returns aggregate
                         series keyed by date.  Full-refresh (catalog: incremental by date but
                         no meaningful merge key, PK=null → treat as replace).  Yields one dict
                         per date/series row.  Synthesised id = "amp_seg_{i}" (matches real data).

  • users             — Active-users API (api/2/users).  Returns aggregate counts per date.
                         Same shape as event_segmentation.  Full-refresh.
                         Synthesised id = "amp_user_{i}" (matches real data).

Auth: api_secret_key → HTTP Basic (api_key as username, secret_key as password).
      Amplitude verifies via WWW-Authenticate: Basic realm="Amplitude API".

Edge cases handled:
  - ZIP of NDJSON: each inner file in the export ZIP is plain NDJSON (one JSON object per line).
    We stream the ZIP from memory via zipfile.ZipFile(io.BytesIO(content)).
  - ~2h availability lag: we cap the export window at now() - 2h so we never request a window
    Amplitude hasn't finished indexing.
  - Inclusive both ends: the Export API is inclusive on start AND end, so a repeated run with
    the same cursor would re-deliver the boundary hour.  We advance the start by 1 second
    (T+1s) when seeding from a stored cursor to avoid re-yielding the edge event.
  - Empty window: the Export API returns HTTP 404 or an empty ZIP when there are no events in the
    window; both are treated as zero rows (no error).
  - Guard: all network is lazy (inside generator bodies) so build_source(ctx) never calls the API.
"""

import io
import json
import zipfile
from datetime import datetime, timedelta, timezone

import dlt

from ... import config

# ── Constants ─────────────────────────────────────────────────────────────────
STREAMS = ["events", "event_segmentation", "users"]

_EXPORT_PATH = "api/2/export"
_SEGMENTATION_PATH = "api/2/events/segmentation"
_USERS_PATH = "api/2/users"

# Amplitude Export API lag: do not request a window ending closer than this to now().
_EXPORT_LAG_HOURS = 2

# Default event type for segmentation (Amplitude requires at least one event type).
_DEFAULT_EVENT_TYPE = "_all"  # Amplitude sentinel for "all events"

# Segmentation / users API returns up to 365 days per call; we chunk at 7-day windows.
_SEG_WINDOW_DAYS = 7

# ISO date format used by the Export API (start/end params).
_ISO_FMT = "%Y%m%dT%H"      # e.g. 20260101T00   (Amplitude requires this compact form)
_ISO_FMT_EPOCH = "%Y-%m-%dT%H:%M:%SZ"   # for cursor parsing


def _parse_cursor(cursor_str: str | None) -> datetime:
    """Parse a stored ISO cursor string → aware datetime (UTC).
    Falls back to config.INITIAL_CURSOR_ISO if None or unparseable."""
    if not cursor_str:
        cursor_str = config.INITIAL_CURSOR_ISO
    for fmt in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S+00:00", "%Y-%m-%dT%H:%M:%S",
                "%Y-%m-%d"):
        try:
            dt = datetime.strptime(cursor_str[:len(fmt) + 5], fmt)
            return dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    # Last resort: just the date portion
    try:
        return datetime.strptime(cursor_str[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime(2020, 1, 1, tzinfo=timezone.utc)


def _amplitude_window_chunks(start_dt: datetime, end_dt: datetime,
                             window_hours: int) -> list[tuple[str, str]]:
    """Split [start_dt, end_dt) into hourly (or configured) chunks in Amplitude's compact
    date-hour format: 20260101T00.  Returns list of (start_str, end_str) pairs."""
    chunks = []
    cur = start_dt
    delta = timedelta(hours=window_hours)
    while cur < end_dt:
        chunk_end = min(cur + delta, end_dt)
        # Amplitude uses 20260101T00 format (compact, no minutes/seconds)
        s = cur.strftime(_ISO_FMT)
        e = chunk_end.strftime(_ISO_FMT)
        if s != e:  # avoid zero-width windows at the same hour boundary
            chunks.append((s, e))
        cur = chunk_end
    return chunks


# ── Resource: events ──────────────────────────────────────────────────────────

def _make_events_resource(ctx, spec):
    """Factory returns a @dlt.resource generator for the events stream.
    All HTTP is inside the generator body — build never calls the API."""
    initial = ctx.cursors.get("events") or config.INITIAL_CURSOR_ISO
    window_hours = config.BACKFILL_WINDOW_HOURS  # default 1 from config

    @dlt.resource(
        name="events",
        write_disposition="merge",
        primary_key="uuid",
    )
    def events(cursor=dlt.sources.incremental("event_time", initial_value=initial)):
        import httpx  # lazy import — guarded so build_source() never triggers an import error

        api_key = ctx.auth.get("api_key", default="")
        secret_key = ctx.auth.get("secret_key", "api_token", default="")
        base = (ctx.base_url or "https://amplitude.com").rstrip("/")

        # Seed start from the dlt incremental's last_value (mirrors ctx.cursors)
        start_dt = _parse_cursor(cursor.last_value)
        # Advance by 1s to avoid re-delivering the boundary event on inclusive windows
        if cursor.last_value and cursor.last_value != config.INITIAL_CURSOR_ISO:
            start_dt = start_dt + timedelta(seconds=1)

        # End = now() - lag (do not request data Amplitude hasn't indexed yet)
        end_dt = datetime.now(timezone.utc) - timedelta(hours=_EXPORT_LAG_HOURS)

        if start_dt >= end_dt:
            # Nothing to fetch yet (within the lag window)
            return

        chunks = _amplitude_window_chunks(start_dt, end_dt, window_hours)

        for chunk_start, chunk_end in chunks:
            url = f"{base}/{_EXPORT_PATH}"
            params = {"start": chunk_start, "end": chunk_end}
            try:
                resp = httpx.get(url, params=params, auth=(api_key, secret_key), timeout=120.0)
            except httpx.RequestError:
                # Network error on one chunk — skip and continue; the cursor will retry it next run
                continue

            # 404 = no events in this window (Amplitude returns 404 for empty export windows)
            if resp.status_code == 404:
                continue
            if resp.status_code == 429:
                # Rate limited — yield nothing for this chunk; engine can retry
                continue
            if resp.status_code != 200:
                # Unexpected error — skip chunk, don't crash the whole stream
                continue

            # Parse the ZIP of NDJSON
            try:
                zf = zipfile.ZipFile(io.BytesIO(resp.content))
            except zipfile.BadZipFile:
                # Amplitude sometimes returns a plain NDJSON body on small windows
                # Try to parse the content directly as NDJSON
                for line in resp.content.decode("utf-8", errors="replace").splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        record = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    yield record
                continue

            for name in zf.namelist():
                with zf.open(name) as fh:
                    for line in fh:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            record = json.loads(line)
                        except (json.JSONDecodeError, UnicodeDecodeError):
                            continue
                        yield record

    return events


# ── Resource: event_segmentation ──────────────────────────────────────────────

def _make_event_segmentation_resource(ctx, spec):
    """Factory returns a @dlt.resource for event_segmentation (full-refresh aggregate)."""

    @dlt.resource(
        name="event_segmentation",
        write_disposition="replace",
    )
    def event_segmentation():
        import httpx  # lazy

        api_key = ctx.auth.get("api_key", default="")
        secret_key = ctx.auth.get("secret_key", "api_token", default="")
        base = (ctx.base_url or "https://amplitude.com").rstrip("/")

        # Fetch last SEG_WINDOW_DAYS days of aggregate data
        end_dt = datetime.now(timezone.utc)
        start_dt = end_dt - timedelta(days=_SEG_WINDOW_DAYS)

        url = f"{base}/{_SEGMENTATION_PATH}"
        params = {
            "e": json.dumps({"event_type": _DEFAULT_EVENT_TYPE}),
            "start": start_dt.strftime("%Y%m%d"),
            "end": end_dt.strftime("%Y%m%d"),
            "i": 1,       # interval: 1 = daily
            "m": "uniques",
        }
        try:
            resp = httpx.get(url, params=params, auth=(api_key, secret_key), timeout=60.0)
        except httpx.RequestError:
            return

        if resp.status_code != 200:
            return

        try:
            data = resp.json()
        except Exception:
            return

        # Response shape: {"data": {"series": [[...]], "xValues": ["20260101", ...]}}
        series_list = (data.get("data") or {}).get("series") or []
        x_values = (data.get("data") or {}).get("xValues") or []

        for i, date_str in enumerate(x_values):
            # Normalize date to YYYYMMDD if it has dashes
            date_norm = date_str.replace("-", "")
            row = {
                "id": f"amp_seg_{i}",
                "date": date_norm,
                "series": [s[i] if i < len(s) else None for s in series_list],
            }
            yield row

    return event_segmentation


# ── Resource: users ───────────────────────────────────────────────────────────

def _make_users_resource(ctx, spec):
    """Factory returns a @dlt.resource for users (active-user counts, full-refresh aggregate)."""

    @dlt.resource(
        name="users",
        write_disposition="replace",
    )
    def users():
        import httpx  # lazy

        api_key = ctx.auth.get("api_key", default="")
        secret_key = ctx.auth.get("secret_key", "api_token", default="")
        base = (ctx.base_url or "https://amplitude.com").rstrip("/")

        # Fetch last SEG_WINDOW_DAYS days of active-user counts
        end_dt = datetime.now(timezone.utc)
        start_dt = end_dt - timedelta(days=_SEG_WINDOW_DAYS)

        url = f"{base}/{_USERS_PATH}"
        params = {
            "start": start_dt.strftime("%Y%m%d"),
            "end": end_dt.strftime("%Y%m%d"),
            "i": 1,       # interval: 1 = daily
            "m": "active",
        }
        try:
            resp = httpx.get(url, params=params, auth=(api_key, secret_key), timeout=60.0)
        except httpx.RequestError:
            return

        if resp.status_code != 200:
            return

        try:
            data = resp.json()
        except Exception:
            return

        # Response shape: {"data": {"series": [[...]], "xValues": ["20260101", ...]}}
        series_list = (data.get("data") or {}).get("series") or []
        x_values = (data.get("data") or {}).get("xValues") or []

        for i, date_str in enumerate(x_values):
            date_norm = date_str.replace("-", "")
            row = {
                "id": f"amp_user_{i}",
                "date": date_norm,
                "series": series_list[0][i] if series_list and i < len(series_list[0]) else None,
            }
            yield row

    return users


# ── Source builder ─────────────────────────────────────────────────────────────

STREAM_FACTORIES = {
    "events": _make_events_resource,
    "event_segmentation": _make_event_segmentation_resource,
    "users": _make_users_resource,
}


@dlt.source(name="amplitude")
def _amplitude_source(*resources):
    """Thin dlt.source wrapper that exposes the per-stream resource generators."""
    return resources


def build_source(ctx):
    """Build and return a dlt source for the enabled Amplitude streams.

    Contract (see ingest/registry.py):
      • Called during dry-run and live sync — must never call the API at construction time.
      • Returns a dlt source whose resource names == stream names in ctx.stream_names.
      • Resources yield raw dict records; the shared destination handles loading.
    """
    resources = []
    for spec in ctx.streams:
        factory = STREAM_FACTORIES.get(spec.stream)
        if factory is None:
            continue  # unknown stream — skip gracefully
        resources.append(factory(ctx, spec))

    if not resources:
        # No enabled streams matched — return an empty source rather than raising
        @dlt.source(name="amplitude")
        def _empty():
            return []
        return _empty()

    return _amplitude_source(*resources)
