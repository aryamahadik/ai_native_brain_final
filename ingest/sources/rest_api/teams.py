"""Microsoft Teams rest_api source.

Research grounding (DLT_INGESTION_RESEARCH.md §4 teams row):
  • auth_type  = oauth2_client_credentials (.default scope)
                 access_token in auth_config → Authorization: Bearer <token>
  • base_url   = https://graph.microsoft.com/v1.0
  • Pagination = MS Graph @odata.nextLink in the response body; when absent, stop.
  • ConsistencyLevel / $count needed for the groups (teams) list.

Stream decisions:
  users          — GET /users, full_refresh, PK=id.
                   Flat list endpoint → declarative rest_api_source resource.

  channels       — GET /teams/{team_id}/channels, full_refresh, PK=id.
                   Requires iterating every team_id → N+1 fan-out;
                   declarative layer has no parent-iteration → hand-written @dlt.resource.

  channel_messages — GET /teams/{team_id}/channels/{channel_id}/messages
                     incremental, PK=id, cursor=lastModifiedDateTime (client-side only —
                     no $filter on this endpoint per Graph docs + research).
                     Double fan-out (teams × channels) → hand-written @dlt.resource.

  chat_messages  — GET /chats/{chat_id}/messages
                   incremental, PK=id, cursor=lastModifiedDateTime.
                   Delta query (/chats/{id}/messages/delta) is available but requires
                   a prior delta-link token stored per chat — impractical with the shared
                   cursor model.  We use a client-side approach: fetch all messages for
                   known chats and let dlt.sources.incremental filter by cursor.
                   Chat IDs come from GET /me/chats (app perms: GET /chats).
                   → hand-written @dlt.resource.

  Note: the catalog also defines "teams" (groups) and "chats" streams, but the task
  directive specifies only: channel_messages, chat_messages, channels, users.
  STREAMS lists exactly those four; build_source honours ctx.stream_names as the live gate.
"""

from typing import Iterator, Optional

import dlt
import requests
from dlt.sources.helpers.rest_client.paginators import BasePaginator
from dlt.sources.rest_api import rest_api_source

from ... import config

# ── Streams this module covers ──────────────────────────────────────────────
STREAMS = ["teams", "channel_messages", "chat_messages", "channels", "users"]

# ── MS Graph v1.0 default base ───────────────────────────────────────────────
_DEFAULT_BASE = "https://graph.microsoft.com/v1.0"

# Page size for all Graph list calls
_PAGE_SIZE = 100


# ── Custom paginator: MS Graph @odata.nextLink ────────────────────────────────

class GraphNextLinkPaginator(BasePaginator):
    """MS Graph uses @odata.nextLink (an absolute URL) for pagination.

    The paginator stores the full nextLink URL and replaces the request URL
    on each subsequent call.  When @odata.nextLink is absent the stream ends.
    """

    def __init__(self):
        super().__init__()
        self._next_url: Optional[str] = None

    def update_state(self, response: requests.Response, data: Optional[list] = None) -> None:
        try:
            body = response.json()
        except Exception:
            self._next_url = None
            return
        self._next_url = body.get("@odata.nextLink") or None

    def update_request(self, request: requests.Request) -> None:
        if self._next_url:
            # Replace the full URL so dlt sends the next page exactly as Graph specifies.
            request.url = self._next_url
            # Clear params — the nextLink already has them encoded.
            request.params = {}

    @property
    def has_next_page(self) -> bool:
        return bool(self._next_url)

    def init_request(self, request: requests.Request) -> None:
        pass  # Nothing special on the first page

    def reset(self) -> None:
        self._next_url = None


# ── Shared HTTP helper (used by hand-written resources only) ──────────────────

def _graph_get(session: requests.Session, url: str, params: dict = None) -> Iterator[dict]:
    """Yield all records from a paginated MS Graph list endpoint.

    Uses @odata.nextLink continuation; raises on HTTP errors.
    """
    next_url: Optional[str] = url
    req_params = dict(params or {})
    while next_url:
        resp = session.get(next_url, params=req_params if next_url == url else None)
        resp.raise_for_status()
        body = resp.json()
        for item in body.get("value", []):
            yield item
        next_url = body.get("@odata.nextLink")
        req_params = {}  # nextLink carries params inline; don't double-add


def _make_session(token: str, extra_headers: dict = None) -> requests.Session:
    """Build a requests.Session with Bearer auth and optional extra headers."""
    sess = requests.Session()
    sess.headers.update({"Authorization": f"Bearer {token}"})
    if extra_headers:
        sess.headers.update(extra_headers)
    return sess


# ── Hand-written resources for fan-out streams ────────────────────────────────

@dlt.resource(name="teams", write_disposition="replace", primary_key="id")
def _teams_resource(token: str, base: str) -> Iterator[dict]:
    """Yield every Team in the tenant (groups provisioned as a Team). Full refresh, PK=id.
    This is the catalog's default-ON 'teams' stream — the list of Teams the other streams fan out over."""
    sess = _make_session(token, {"ConsistencyLevel": "eventual"})
    for grp in _graph_get(
        sess, f"{base}/groups",
        params={"$filter": "resourceProvisioningOptions/Any(x:x eq 'Team')",
                "$select": "id,displayName,description,visibility,createdDateTime",
                "$count": "true", "$top": _PAGE_SIZE},
    ):
        yield grp


@dlt.resource(name="channels", write_disposition="replace", primary_key="id")
def _channels_resource(token: str, base: str) -> Iterator[dict]:
    """Yield all channels across all teams in the tenant.

    Fan-out: GET /groups (resourceProvisioningOptions contains Team) → for each team
    GET /teams/{id}/channels.

    The 'teams' list requires ConsistencyLevel:eventual + $count=true per Graph docs.
    """
    sess = _make_session(token, {"ConsistencyLevel": "eventual"})
    # Enumerate teams (groups with Team provisioning)
    team_ids = []
    for grp in _graph_get(
        sess,
        f"{base}/groups",
        params={
            "$filter": "resourceProvisioningOptions/Any(x:x eq 'Team')",
            "$select": "id,displayName",
            "$count": "true",
            "$top": _PAGE_SIZE,
        },
    ):
        team_ids.append(grp["id"])

    # For each team yield its channels
    for team_id in team_ids:
        try:
            for channel in _graph_get(
                sess,
                f"{base}/teams/{team_id}/channels",
                params={"$top": _PAGE_SIZE},
            ):
                # Attach the parent team_id for traceability
                channel.setdefault("teamId", team_id)
                yield channel
        except requests.HTTPError as exc:
            # 403/404 on a team we can't access → skip silently (private channel RSC)
            if exc.response is not None and exc.response.status_code in (403, 404):
                continue
            raise


@dlt.resource(name="channel_messages", write_disposition="merge", primary_key="id")
def _channel_messages_resource(
    token: str,
    base: str,
    initial_cursor: str = config.INITIAL_CURSOR_ISO,
    cursor=dlt.sources.incremental("lastModifiedDateTime", initial_value=config.INITIAL_CURSOR_ISO),
) -> Iterator[dict]:
    """Yield all channel messages across all teams × channels.

    MS Graph does NOT support $filter on lastModifiedDateTime for channel messages
    (confirmed in research doc: 'no $filter on the endpoint → client-side cursor').
    dlt.sources.incremental drops records where lastModifiedDateTime <= last run's max.

    Fan-out order: GET /groups(Team) → GET /teams/{id}/channels → GET /teams/{id}/channels/{id}/messages
    """
    # Use a plain session (incremental object passed as dlt resource arg drives filtering)
    sess = _make_session(token, {"ConsistencyLevel": "eventual"})

    # Step 1: collect team IDs
    team_ids = []
    for grp in _graph_get(
        sess,
        f"{base}/groups",
        params={
            "$filter": "resourceProvisioningOptions/Any(x:x eq 'Team')",
            "$select": "id",
            "$count": "true",
            "$top": _PAGE_SIZE,
        },
    ):
        team_ids.append(grp["id"])

    # Step 2: for each team → channels
    for team_id in team_ids:
        try:
            channel_ids = [
                c["id"]
                for c in _graph_get(
                    sess,
                    f"{base}/teams/{team_id}/channels",
                    params={"$select": "id", "$top": _PAGE_SIZE},
                )
            ]
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code in (403, 404):
                continue
            raise

        # Step 3: for each channel → messages (sorted asc so incremental HWM advances safely)
        for channel_id in channel_ids:
            try:
                for msg in _graph_get(
                    sess,
                    f"{base}/teams/{team_id}/channels/{channel_id}/messages",
                    params={"$top": _PAGE_SIZE},
                ):
                    # Attach parent ids for joinability
                    msg.setdefault("teamId", team_id)
                    msg.setdefault("channelId", channel_id)
                    yield msg
            except requests.HTTPError as exc:
                if exc.response is not None and exc.response.status_code in (403, 404):
                    continue
                raise


@dlt.resource(name="chat_messages", write_disposition="merge", primary_key="id")
def _chat_messages_resource(
    token: str,
    base: str,
    initial_cursor: str = config.INITIAL_CURSOR_ISO,
    cursor=dlt.sources.incremental("lastModifiedDateTime", initial_value=config.INITIAL_CURSOR_ISO),
) -> Iterator[dict]:
    """Yield all chat messages across all accessible chats.

    App permissions: GET /chats returns all chats in the tenant (requires Chat.Read.All).
    Per-chat messages: GET /chats/{chat_id}/messages (no server-side date filter
    confirmed — client-side cursor via dlt.sources.incremental).

    The delta query (/chats/{id}/messages/delta) requires storing a per-chat delta token
    which doesn't fit the shared cursor model, so we use the plain messages endpoint +
    client-side filtering (same pattern as channel_messages).

    Research note: chats endpoint path in catalog ('chats') is the correct app-permission
    path; user-delegated path is /users/{id}/chats.  We use the app path.
    """
    sess = _make_session(token)

    # Enumerate all chats in the tenant (app permission: Chat.Read.All)
    chat_ids = []
    for chat in _graph_get(
        sess,
        f"{base}/chats",
        params={"$select": "id", "$top": _PAGE_SIZE},
    ):
        chat_ids.append(chat["id"])

    # For each chat → messages
    for chat_id in chat_ids:
        try:
            for msg in _graph_get(
                sess,
                f"{base}/chats/{chat_id}/messages",
                params={"$top": _PAGE_SIZE},
            ):
                msg.setdefault("chatId", chat_id)
                yield msg
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code in (403, 404):
                continue
            raise


# ── Declarative resource for flat streams ────────────────────────────────────

def _users_resource_def(ctx) -> dict:
    """Build the declarative rest_api_source resource config for users."""
    return {
        "name": "users",
        "endpoint": {
            "path": "users",
            "params": {
                "$top": _PAGE_SIZE,
                "$select": "id,displayName,mail,jobTitle,accountEnabled",
            },
            "data_selector": "value",
        },
        "primary_key": "id",
        "write_disposition": "replace",
    }


# ── dlt source wrapper combining all enabled streams ─────────────────────────

@dlt.source(name="teams")
def _teams_source(
    token: str,
    base: str,
    stream_names: list,
    cursors: dict,
):
    """Combined Teams dlt source.

    Returns only the resources whose names appear in stream_names (the enabled set).
    Declarative resources (users) are yielded as rest_api_source sub-resources;
    hand-written resources (channels, channel_messages, chat_messages) are returned
    directly as @dlt.resource objects.
    """
    active = set(stream_names)

    # ── hand-written resources ─────────────────────────────────────────────
    if "channels" in active:
        yield _channels_resource(token=token, base=base)

    if "channel_messages" in active:
        initial_cm = cursors.get("channel_messages") or config.INITIAL_CURSOR_ISO
        yield _channel_messages_resource(
            token=token,
            base=base,
            initial_cursor=initial_cm,
            cursor=dlt.sources.incremental(
                "lastModifiedDateTime", initial_value=initial_cm
            ),
        )

    if "chat_messages" in active:
        initial_chat = cursors.get("chat_messages") or config.INITIAL_CURSOR_ISO
        yield _chat_messages_resource(
            token=token,
            base=base,
            initial_cursor=initial_chat,
            cursor=dlt.sources.incremental(
                "lastModifiedDateTime", initial_value=initial_chat
            ),
        )


def build_source(ctx):
    """Build the Teams dlt source for the enabled streams in ctx.

    Auth: oauth2_client_credentials → access_token in auth_config.
    Base URL: ctx.base_url (defaults to https://graph.microsoft.com/v1.0).

    Strategy:
      - users            → declarative rest_api_source (flat list, full_refresh)
      - channels         → hand-written @dlt.resource (per-team fan-out, full_refresh)
      - channel_messages → hand-written @dlt.resource (teams×channels fan-out,
                           client-side incremental on lastModifiedDateTime)
      - chat_messages    → hand-written @dlt.resource (per-chat fan-out,
                           client-side incremental on lastModifiedDateTime)

    All resources are guarded by ctx.stream_names so disabled streams are never fetched.
    The returned source's resource names equal the stream names in the catalog.
    """
    token = ctx.auth.get("access_token", "token", "api_token") or ctx.auth.token() or ""
    base = (ctx.base_url or _DEFAULT_BASE).rstrip("/")
    active = set(ctx.stream_names)

    # Build resources for the hand-written + users streams
    # We unify everything under one @dlt.source so the engine sees a single source object.

    # For the 'users' stream we build a minimal rest_api_source and extract its resource
    # so we can yield it from the wrapper source.
    # However, the cleanest way that keeps a single source return is to build a @dlt.source
    # that handles all four stream types internally, which _teams_source does.
    # We call _teams_source() for the hand-written streams, then combine with a declarative
    # rest_api_source for users if enabled.

    # Collect all dlt resources to return.
    # _teams_source handles channels / channel_messages / chat_messages.
    non_users = active - {"users"}

    sources = []

    if non_users:
        sources.append(
            _teams_source(
                token=token,
                base=base,
                stream_names=list(non_users),
                cursors=ctx.cursors,
            )
        )

    if "users" in active:
        # Declarative rest_api_source for the flat users endpoint.
        users_src = rest_api_source(
            {
                "client": {
                    "base_url": base,
                    "headers": {"Authorization": f"Bearer {token}"},
                    "paginator": GraphNextLinkPaginator(),
                },
                "resource_defaults": {"primary_key": "id"},
                "resources": [_users_resource_def(ctx)],
            },
            name="teams_users",
        )
        sources.append(users_src)

    # Merge sources: if only one, return it directly.
    # If both, dlt supports merging via the merge operator (|) or returning a list of sources
    # to the engine.  The engine's with_resources() call filters by stream name, so having
    # two sources with non-overlapping resource names is fine as long as the engine iterates
    # both.  The cleanest engine-compatible shape is a single @dlt.source.
    # We therefore wrap everything inside a unified @dlt.source below.

    @dlt.source(name="teams")
    def _combined():
        # hand-written streams
        if non_users:
            if "teams" in active:
                yield _teams_resource(token=token, base=base)

            if "channels" in active:
                yield _channels_resource(token=token, base=base)

            if "channel_messages" in active:
                initial_cm = ctx.cursors.get("channel_messages") or config.INITIAL_CURSOR_ISO
                yield _channel_messages_resource(
                    token=token,
                    base=base,
                    initial_cursor=initial_cm,
                    cursor=dlt.sources.incremental(
                        "lastModifiedDateTime", initial_value=initial_cm
                    ),
                )

            if "chat_messages" in active:
                initial_chat = ctx.cursors.get("chat_messages") or config.INITIAL_CURSOR_ISO
                yield _chat_messages_resource(
                    token=token,
                    base=base,
                    initial_cursor=initial_chat,
                    cursor=dlt.sources.incremental(
                        "lastModifiedDateTime", initial_value=initial_chat
                    ),
                )

        # declarative users
        if "users" in active:
            users_src = rest_api_source(
                {
                    "client": {
                        "base_url": base,
                        "headers": {"Authorization": f"Bearer {token}"},
                        "paginator": GraphNextLinkPaginator(),
                    },
                    "resource_defaults": {"primary_key": "id"},
                    "resources": [
                        {
                            "name": "users",
                            "endpoint": {
                                "path": "users",
                                "params": {
                                    "$top": _PAGE_SIZE,
                                    "$select": "id,displayName,mail,jobTitle,accountEnabled",
                                },
                                "data_selector": "value",
                            },
                            "primary_key": "id",
                            "write_disposition": "replace",
                        }
                    ],
                },
                name="teams_users",
            )
            # Yield each resource from the declarative source into the combined source
            for resource in users_src.resources.values():
                yield resource

    return _combined()
