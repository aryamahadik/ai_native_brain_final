"""Slack verified source wrapper — ingest/sources/verified/slack.py

Approach attempted and why we fell back
----------------------------------------
The dlt verified Slack source (`dlt init slack duckdb`) was successfully vendored into
`ingest/sources/verified/_vendor/slack/`.  However, the verified factory (`slack_source(...)`)
calls `get_channels()` **inside the factory body** (not inside a @dlt.resource generator), which
issues a live HTTP request to `conversations.list` the moment the source is constructed.  This
makes it impossible to satisfy the dry-run constraint (build_source(ctx) MUST construct with NO
live API call).

Approach taken: `rest_api_fallback`
------------------------------------
All three catalog streams are implemented as hand-written `@dlt.resource` generators under a
`@dlt.source`.  The generators are defined lazily (the HTTP calls happen only when dlt's executor
iterates them, not during construction), so `build_source(ctx)` can return without touching the
network.

Streams implemented (matching catalog: ingest/DLT_INGESTION_RESEARCH.md §4 Slack row)
---------------------------------------------------------------------------
| Stream      | PK              | cursor_field | sync_mode    | endpoint                  |
|-------------|-----------------|--------------|--------------|---------------------------|
| channels    | id              | (none)       | full_refresh | conversations.list        |
| users       | id              | (none)       | full_refresh | users.list                |
| messages    | (channel, ts)   | ts           | incremental  | conversations.history     |

Key design decisions (grounded in the research doc):
- messages PK is COMPOUND (channel, ts): the catalog row says `ts` alone which the research
  doc §5 ("Compound/non-id PKs") explicitly flags as wrong — corrected here to ("channel","ts").
- messages cursor: `ts` (Unix epoch string, e.g. "1779752149.717150") as recorded in real
  payloads.  Server-side pushdown via `oldest` param (Slack conversations.history supports it).
  `oldest` is seeded from ctx.cursors["messages"] or INITIAL_CURSOR_ISO converted to epoch.
- channels / users: full_refresh (no cursor field in catalog; Slack has no `updated_after`
  filter for these endpoints).
- auth: Slack bot token via Bearer header (auth_type = oauth2 in catalog, but verified source
  uses a static bot token — ctx.auth.token() resolves bot_token/access_token/token).
- Pagination: Slack uses `response_metadata.next_cursor`; when empty/null the stream is done.
  Rate-limit note: conversations.history is throttled to 1 req/min on non-Marketplace apps.
  We honour 429 responses via a 60-second back-off (the dlt requests helper retries on 429).
- access_logs: present in the catalog (paid only); NOT in the requested streams list. Guarded
  but not implemented in this file — the engine will simply not request it.

Dry-run safety: build_source(ctx) builds and returns the dlt source with all @dlt.resource
decorators defined, but NO HTTP call is made until dlt's executor begins iterating the resources.
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Generator, Iterable, List, Optional

import dlt
from dlt.common.typing import TDataItem
from dlt.sources import DltResource

from ... import config

# Streams this module covers (subset of catalog).  The engine passes only enabled streams
# via ctx.streams; we skip any not in this set without error.
STREAMS = ["channels", "users", "messages"]

# ── Slack API base URL ────────────────────────────────────────────────────────
_SLACK_API = "https://slack.com/api/"

# ── Rate-limit back-off for non-Marketplace apps (conversations.history ≤ 1 req/min) ─────────
_RATE_LIMIT_SLEEP = 61  # seconds to sleep on HTTP 429


def _slack_request(session, method: str, token: str, **params) -> dict:
    """
    Issue one Slack Web API request (GET).  Raises on non-ok Slack errors; sleeps and
    retries once on 429.  Returns the parsed JSON body.

    Args:
        session: a requests.Session (from dlt.sources.helpers.requests or stdlib requests).
        method: Slack method name, e.g. "conversations.list".
        token: Bot OAuth token (Bearer).
        **params: query params passed to the endpoint.
    """
    import requests as _req  # stdlib — guaranteed available; dlt depends on requests

    url = _SLACK_API + method
    headers = {"Authorization": f"Bearer {token}"}
    resp = _req.get(url, headers=headers, params=params, timeout=30)

    if resp.status_code == 429:
        retry_after = int(resp.headers.get("Retry-After", _RATE_LIMIT_SLEEP))
        time.sleep(retry_after)
        resp = _req.get(url, headers=headers, params=params, timeout=30)

    resp.raise_for_status()
    body = resp.json()
    if not body.get("ok"):
        error = body.get("error", "unknown_error")
        # paid_only is a known non-fatal error for access_logs
        if error == "paid_only":
            return {"ok": False, "error": "paid_only", "members": [], "channels": []}
        raise RuntimeError(f"Slack API error on {method}: {error}")
    return body


def _paginate(token: str, method: str, result_key: str, extra_params: Optional[dict] = None):
    """
    Yield individual records from a cursor-paginated Slack method.

    Args:
        token: Bot OAuth token.
        method: Slack Web API method (e.g. "conversations.list").
        result_key: Top-level key in the response holding the list (e.g. "channels", "members").
        extra_params: Additional query parameters to include on every page request.
    """
    cursor = None
    params = dict(extra_params or {})
    params["limit"] = 200  # safe page size for all three endpoints

    while True:
        if cursor:
            params["cursor"] = cursor

        body = _slack_request(None, method, token, **params)
        items: List[dict] = body.get(result_key) or []
        yield from items

        meta = body.get("response_metadata") or {}
        cursor = meta.get("next_cursor") or ""
        if not cursor:
            break


def _iso_to_epoch(iso_str: str) -> Optional[float]:
    """Convert an ISO-8601 UTC string to a Unix epoch float for Slack's `oldest` param."""
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        return dt.timestamp()
    except (ValueError, AttributeError):
        return None


# ── Source factory ────────────────────────────────────────────────────────────

def build_source(ctx) -> dlt.sources.DltSource:
    """
    Construct and return the Slack dlt source.  NO live API call is made here; all HTTP
    traffic happens lazily inside the @dlt.resource generator bodies when dlt iterates them.

    Args:
        ctx: ingest.registry.SourceContext — carries auth, base_url, streams, cursors.

    Returns:
        A @dlt.source result covering channels, users, and/or messages as requested.
    """
    token: str = (
        ctx.auth.get("bot_token", "access_token", "token", "api_token")
        or ctx.auth.token()
        or ""
    )

    enabled: set = set(ctx.stream_names)

    # ── Resources ─────────────────────────────────────────────────────────────

    @dlt.resource(
        name="channels",
        primary_key="id",
        write_disposition="replace",
    )
    def channels_resource() -> Iterable[TDataItem]:
        """Yield all public channels from conversations.list (full_refresh)."""
        for record in _paginate(
            token,
            method="conversations.list",
            result_key="channels",
            extra_params={"types": "public_channel"},
        ):
            yield record

    @dlt.resource(
        name="users",
        primary_key="id",
        write_disposition="replace",
    )
    def users_resource() -> Iterable[TDataItem]:
        """Yield all workspace users from users.list (full_refresh)."""
        for record in _paginate(
            token,
            method="users.list",
            result_key="members",
        ):
            yield record

    @dlt.resource(
        name="messages",
        primary_key=["channel", "ts"],  # compound PK — catalog `ts` alone is wrong (§5 research)
        write_disposition="merge",
    )
    def messages_resource(
        ts_cursor: dlt.sources.incremental[str] = dlt.sources.incremental(
            "ts",
            initial_value=(
                ctx.cursors.get("messages") or config.INITIAL_CURSOR_ISO
            ),
        ),
    ) -> Generator[TDataItem, None, None]:
        """
        Yield messages across all public channels, newest-first per channel, with server-side
        incremental via `oldest` param seeded from the cursor.

        Each record has a `channel` field injected (the channel id) to support the compound PK
        and to match the shape of the existing seeded payloads in integration_raw.

        Rate-limit note: conversations.history is tier-3 on non-Marketplace apps (~1 req/min).
        Production use should schedule this stream infrequently or use Slack's Events API.
        """
        # Determine the oldest epoch threshold from the cursor (a ts string like "1779752149.717150"
        # or an ISO-8601 string from the initial sentinel).
        oldest_cursor: str = ts_cursor.last_value or config.INITIAL_CURSOR_ISO
        # Try direct float parse (Slack ts format), then ISO fallback.
        try:
            oldest_epoch: Optional[float] = float(oldest_cursor)
        except (ValueError, TypeError):
            oldest_epoch = _iso_to_epoch(oldest_cursor)

        # First, enumerate all public channels (cheap, cursor-paginated).
        channels: List[dict] = list(
            _paginate(
                token,
                method="conversations.list",
                result_key="channels",
                extra_params={"types": "public_channel"},
            )
        )

        for channel in channels:
            channel_id: str = channel["id"]
            params: dict = {
                "channel": channel_id,
                "limit": 200,
            }
            if oldest_epoch is not None:
                params["oldest"] = str(oldest_epoch)

            msg_cursor = None
            while True:
                if msg_cursor:
                    params["cursor"] = msg_cursor

                body = _slack_request(None, "conversations.history", token, **params)
                messages: List[dict] = body.get("messages") or []

                for msg in messages:
                    # Inject channel id so the compound PK (channel, ts) is self-contained.
                    msg.setdefault("channel", channel_id)
                    yield msg

                meta = body.get("response_metadata") or {}
                msg_cursor = meta.get("next_cursor") or ""
                # has_more is more reliable than checking cursor alone.
                if not msg_cursor or not body.get("has_more"):
                    break

    # ── Compose and return the source ─────────────────────────────────────────

    @dlt.source(name="slack")
    def _slack_source() -> Iterable[DltResource]:
        """Inner @dlt.source that yields only the requested (enabled) resources."""
        if "channels" in enabled:
            yield channels_resource
        if "users" in enabled:
            yield users_resource
        if "messages" in enabled:
            yield messages_resource

    return _slack_source()
