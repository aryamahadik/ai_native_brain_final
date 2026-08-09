"""livechat.api_routes — REST + WebSocket endpoints for the live chat section.

register(app) mounts everything under /api/livechat/*. The ASGI AuthMiddleware already gates the
HTTP routes (session + active workspace) and binds the workspace-DB contextvar; the WebSocket
route is NOT gated by that middleware (it only handles http scopes), so /ws authenticates the
handshake itself from the session cookie and binds the context for the connection's lifetime.
"""
import os
import re
import threading
import uuid
from pathlib import Path
from urllib.parse import urlparse

import httpx
from anyio import to_thread
from fastapi import (WebSocket, WebSocketDisconnect, UploadFile, File, Form,
                     Query, Body, HTTPException)
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import store, realtime, crypto

try:
    from security.net_guard import assert_public_url, safe_get as _safe_get, SsrfError
except Exception:  # pragma: no cover
    assert_public_url = None
    _safe_get = None

    class SsrfError(Exception):
        pass

try:
    from security.ratelimit import check as _rl_check, allowed as _rl_allowed
except Exception:  # pragma: no cover
    def _rl_check(*_a, **_k):
        return None

    def _rl_allowed(*_a, **_k):
        return True

try:
    from auth import context as actx
    from auth import deps as adeps
    from auth import store as astore
    from auth import security as asec
except Exception:  # pragma: no cover
    actx = adeps = astore = asec = None

try:
    import activity
except Exception:
    activity = None

# a live-chat message that TAGS an initiative is routed to it as an AI-organized "chat signal". server.py
# owns the LLM + the initiatives store, so it registers the router here; we invoke it fire-and-forget on a
# daemon thread (the AI organize+assess takes seconds and must never block the message send).
_TAG_ROUTER = None


def register_tag_router(fn):
    global _TAG_ROUTER
    _TAG_ROUTER = fn


# Interrupted-run sweep, once per process per workspace DB (see lc_bootstrap).
_SWEPT = set()
_SWEEP_LOCK = threading.Lock()


def _sweep_runs_once():
    try:
        db = actx.active_db() if actx else None
    except Exception:                                         # noqa: BLE001
        db = None
    key = str(db or "")
    with _SWEEP_LOCK:
        if key in _SWEPT:
            return
        _SWEPT.add(key)
    try:
        from . import store as _s
        _s.sweep_interrupted_runs(target=db)
    except Exception as e:                                    # noqa: BLE001
        print("livechat run sweep skipped:", e)

_UPLOAD_DIR = Path(__file__).resolve().parent.parent / "livechat_uploads"
_MAX_UPLOAD = int(os.environ.get("LIVECHAT_MAX_UPLOAD", str(25 * 1024 * 1024)))  # 25 MB
_lc_thumb_cache = {}   # aid -> (media_type, bytes); ("", b"") caches a negative (upload bytes immutable)
_ADMIN_ROLES = {"owner", "admin"}

# WebSocket Origin allowlist (CSWSH defense — same-origin policy does NOT protect a raw WS upgrade,
# so we must validate the Origin header BEFORE accepting). Mirrors the server's CORS allowlist; add
# extra origins via LIVECHAT_WS_ORIGINS (comma-separated).
_WS_ORIGINS = {
    "http://localhost:3007", "http://127.0.0.1:3007",
    "http://localhost:3000", "http://127.0.0.1:3000",
    "http://localhost:3001", "http://127.0.0.1:3001",
}
# Mirror the app-wide CORS allowlist (ATMOS_CORS_ORIGINS — the SAME source CORS + the CSRF gate use)
# so the WS handshake accepts EXACTLY the origins every other request already accepts, with no separate
# env var to remember. The old code read ONLY LIVECHAT_WS_ORIGINS, so in production the browser's real
# Origin (e.g. https://app.vernais.com) was NOT in the set → _ws_origin_ok() returned False → the upgrade
# was rejected with close(4403) BEFORE accept() → the WebSocket never connected → live chat silently fell
# back to refetch-on-mount (the "delayed / only updates when I switch sections" bug). LIVECHAT_WS_ORIGINS
# still works as an extra override on top.
for _src in ("ATMOS_CORS_ORIGINS", "LIVECHAT_WS_ORIGINS"):
    for _o in (os.environ.get(_src, "") or "").split(","):
        _o = _o.strip()
        if _o and _o != "*":
            _WS_ORIGINS.add(_o)


def _ws_origin_ok(ws):
    origin = ws.headers.get("origin")
    if not origin:
        return True  # native/non-browser clients send no Origin; cookie auth still gates them
    if origin in _WS_ORIGINS:
        return True
    # SAME-ORIGIN is always safe (an attacker's cross-site page cannot forge its Origin to match our
    # own Host). Behind Caddy the original Host header is preserved, so accepting Origin-host == Host
    # makes the live-chat WS work in ANY deployment WITHOUT needing ATMOS_CORS_ORIGINS to be perfectly
    # set — while still rejecting a genuine cross-site (CSWSH) upgrade. This is the operational safety net
    # for the "not live / must switch sections" bug when the allowlist doesn't list the exact app origin.
    try:
        from urllib.parse import urlparse
        o_host = (urlparse(origin).netloc or "").lower()
        host = (ws.headers.get("host") or "").lower()
        if o_host and host and o_host == host:
            return True
    except Exception:
        pass
    return False


# content types a browser (or an embedding consumer) can execute as active markup/script — never
# reflect the client-supplied MIME for these when serving an attachment; hand back an opaque
# download instead (defense in depth on top of the attachment disposition + nosniff).
_UNSAFE_SERVE_TYPES = {
    "text/html", "application/xhtml+xml", "image/svg+xml", "application/xml", "text/xml",
    "application/javascript", "text/javascript", "application/x-javascript", "application/ecmascript",
}


def _scope_for_attachment(aid):
    """Resolve the (scope, parent_id) of the conversation a stored attachment was posted in, by
    finding the live (non-deleted) message that references it. Attachment metadata is denormalized
    onto message rows (store.create_message) and the lc_attachments row's message_id is empty at
    upload time, so authz has to resolve via the referencing message. Scoped to the ACTIVE workspace
    DB (ensure_schema()). Returns (None, None) — fail CLOSED — when no live message references it or
    the lookup errors, so the caller denies access."""
    try:
        target = store.ensure_schema()
        # V2 (attachment authz bypass): bind to the EARLIEST (lowest seq) message that referenced this
        # attachment — the original upload post. An unordered LIMIT 1 let an attacker post a LATER message
        # in their OWN conversation referencing a victim's attachment id and win the lookup (→ their scope
        # passes _guard_scope). The first reference is the legitimate owner; a later manufactured reference
        # can never precede it, so the caller is authorized against the real owning conversation.
        rows = store._arcade(
            "SELECT scope, parent_id FROM lc_messages "
            "WHERE attachments CONTAINS (id = :aid) AND deleted=false ORDER BY seq ASC LIMIT 1",
            {"aid": aid}, target)
    except Exception as e:  # noqa: BLE001 — fail closed on any lookup error
        print("[livechat] attachment scope lookup failed:", e)
        return (None, None)
    if not rows:
        return (None, None)
    r = rows[0]
    return (r.get("scope") or "channel", r.get("parent_id") or "")


# ── context / auth helpers ──────────────────────────────────────────────────────
def _me():
    try:
        return actx.active_user() or {}
    except Exception:
        return {}


def _wid():
    try:
        return actx.active_workspace_id() or ""
    except Exception:
        return ""


def _role():
    me, wid = _me(), _wid()
    if not (me and wid and astore):
        return "member"
    try:
        m = astore.get_membership(me.get("id"), wid)
        return (m or {}).get("role") or "member"
    except Exception:
        return "member"


def _is_admin():
    return _role() in _ADMIN_ROLES


def _require_admin():
    if not _is_admin():
        raise HTTPException(status_code=403, detail="Admins only")


def _log(action, **kw):
    if activity:
        try:
            activity.record(action, category="livechat", **kw)
        except Exception:
            pass


# ── broadcast helpers ───────────────────────────────────────────────────────────
def _channel_recipients(channel):
    """None = everyone in the workspace (public channel); else the private member list."""
    if channel and channel.get("is_private"):
        return channel.get("member_ids") or []
    return None


def _publish(recipients, payload):
    realtime.publish(_wid(), recipients, payload)


# ── pydantic bodies ───────────────────────────────────────────────────────────
class CategoryIn(BaseModel):
    name: str = ""
    position: int | None = None


class ChannelIn(BaseModel):
    name: str = ""
    topic: str = ""
    photo: str | None = None
    kind: str = "text"
    category_id: str = ""
    is_private: bool = False
    member_ids: list = []
    slowmode: int = 0
    position: int | None = None
    archived: bool | None = None



class MessageIn(BaseModel):
    scope: str = "channel"            # 'channel' | 'room'
    parent_id: str = ""
    thread_id: str = ""
    content: str = ""
    kind: str = "text"               # text | gif | sticker
    mentions: list = []
    mention_everyone: bool = False
    reply_to: str = ""
    attachments: list = []
    gif: dict | None = None
    sticker: dict | None = None
    e2ee: bool = False
    tagged_initiatives: list = []    # initiative ids this message tags → routed as AI-organized "chat signals"
    nonce: str = ""                  # client temp id, echoed back for optimistic-dedup


class EditIn(BaseModel):
    content: str = ""
    mentions: list = []


class DMIn(BaseModel):
    peer_id: str = ""


class GroupIn(BaseModel):
    member_ids: list = []
    name: str = ""
    forward_message_id: str = ""     # 'forward to multiple people → new group' seed


class RoomUpdateIn(BaseModel):
    name: str | None = None
    icon: str | None = None
    add_member_ids: list | None = None
    remove_member_id: str | None = None
    e2ee: bool | None = None


class ReactionIn(BaseModel):
    emoji: str = ""


class CardActionIn(BaseModel):
    """Acting on an agent proposal card. `keys` are the item keys the human ticked — the SERVER then
    re-reads those items from the stored card. `targets` may select only ``new`` or an initiative that
    the server already offered in that item's match list, so a client cannot smuggle in a title, an
    arbitrary target initiative, or a message set that the agent never proposed."""
    action: str = "commit"          # commit | dismiss
    keys: list = []
    targets: dict = {}               # {proposal item key: "new" | offered initiative id}


class ReadIn(BaseModel):
    scope: str = "channel"
    parent_id: str = ""
    last_seq: int = 0


class DeviceIn(BaseModel):
    device_id: str = ""
    pub_jwk: dict = {}


def register(app):
    # ── roster + bootstrap ─────────────────────────────────────────────────────
    @app.get("/api/livechat/bootstrap")
    def lc_bootstrap():
        store.bootstrap()
        me = _me()
        # ── @Vernais provisioning ───────────────────────────────────────────────────────────────
        # Done here because bootstrap is the one call every client makes before it can render
        # anything, so the agent is a roster member by the time the composer could autocomplete it.
        # Idempotent and never fatal: a livechat section must still load if the agent can't be
        # provisioned. The interrupted-run sweep also lands here (once per process per workspace DB)
        # — the dev server's reload-on-any-file-save kills agent threads mid-run and leaves their
        # placeholder stuck on "Thinking…" with nothing alive to correct it.
        agent_desc = {"id": "", "name": "Vernais", "enabled": False}
        try:
            from . import agent_identity as _ident
            agent_desc = _ident.ensure()
            _sweep_runs_once()
        except Exception as _e:                              # noqa: BLE001
            print("livechat agent provisioning skipped:", _e)
        # ── warm the KG worker NOW, while the user is still reading the channel ──────────────────
        # The agent's belt is mostly KG tools, and the worker is a separate process that loads the
        # graph + the embedder. Started here (the one call every client makes before it can render),
        # it gets the whole read-and-type window instead of making the first @Vernais tag pay for it —
        # a cold boot outlasts the poll `_kg_worker_url` is willing to do, so that first tag saw every
        # kg_* tool fail while the worker quietly finished loading behind it. Throttled and
        # best-effort; the in-run path still polls exactly as before, so this is a pure head start.
        try:
            from . import agent as _lc_agent
            _lc_agent.prewarm_kg_worker()
        except Exception as _e:                              # noqa: BLE001
            print("livechat kg pre-warm skipped:", _e)
        return {
            "me": {"id": me.get("id"), "name": me.get("name"),
                   "email": me.get("email"), "avatar": me.get("avatar")},
            "is_admin": _is_admin(),
            "agent": agent_desc,
            "roster": store.roster(),
            "categories": store.list_categories(),
            "channels": store.list_channels(me.get("id"), _is_admin()),
            "rooms": store.list_rooms(me.get("id")),
            "previews": store.last_previews(me.get("id"), _is_admin()),
            "presence": realtime.manager.online_users(_wid()),
            "e2ee_capable": True,
            "at_rest_encrypted": crypto.available(),
        }

    @app.get("/api/livechat/roster")
    def lc_roster():
        return {"roster": store.roster()}

    @app.get("/api/livechat/previews")
    def lc_previews():
        return {"previews": store.last_previews(_me().get("id"), _is_admin())}

    # ── categories (admin) ──────────────────────────────────────────────────────
    @app.post("/api/livechat/categories")
    def lc_create_category(req: CategoryIn):
        _require_admin()
        cat = store.create_category(req.dict())
        _publish(None, {"type": "category_new", "category": cat})
        return {"ok": True, "category": cat}

    @app.post("/api/livechat/categories/{cid}")
    def lc_update_category(cid: str, req: CategoryIn):
        _require_admin()
        cat = store.update_category(cid, req.dict(exclude_unset=True))
        _publish(None, {"type": "category_update", "category": cat})
        return {"ok": True, "category": cat}

    @app.delete("/api/livechat/categories/{cid}")
    def lc_delete_category(cid: str):
        _require_admin()
        store.delete_category(cid)
        _publish(None, {"type": "category_delete", "id": cid})
        return {"ok": True}

    # ── channels ──────────────────────────────────────────────────────────────
    @app.get("/api/livechat/channels")
    def lc_channels():
        me = _me()
        return {"channels": store.list_channels(me.get("id"), _is_admin()),
                "categories": store.list_categories()}

    @app.post("/api/livechat/channels")
    def lc_create_channel(req: ChannelIn):
        _require_admin()
        ch = store.create_channel(req.dict())
        _log("livechat.channel_created", title="Created a channel",
             detail=("#" + ch.get("name")), target_type="channel", target_id=ch.get("id"),
             target_label=ch.get("name"),
             meta={"private": ch.get("is_private")})
        _publish(_channel_recipients(ch), {"type": "channel_new", "channel": ch})
        return {"ok": True, "channel": ch}

    @app.post("/api/livechat/channels/{cid}")
    def lc_update_channel(cid: str, req: ChannelIn):
        _require_admin()
        # exclude_unset: a partial update (e.g. the rail's topic/photo edit) must only touch the
        # fields the caller actually sent — pydantic defaults would silently wipe category_id /
        # is_private / member_ids on every edit otherwise.
        body = {k: v for k, v in req.dict(exclude_unset=True).items() if v is not None}
        ch = store.update_channel(cid, body)
        if ch:
            _publish(None, {"type": "channel_update", "channel": ch})
        return {"ok": bool(ch), "channel": ch}

    @app.delete("/api/livechat/channels/{cid}")
    def lc_delete_channel(cid: str):
        _require_admin()
        ch = store.get_channel(cid)
        store.delete_channel(cid)
        _log("livechat.channel_deleted", title="Deleted a channel",
             detail=("#" + (ch or {}).get("name", "")), target_type="channel", target_id=cid)
        _publish(None, {"type": "channel_delete", "id": cid})
        return {"ok": True}

    @app.post("/api/livechat/channels/{cid}/hide")
    def lc_hide_channel(cid: str):
        """Delete this channel ON MY SIDE only — the counterpart of /rooms/{rid}/hide.

        Deliberately DISTINCT from DELETE /channels/{cid} above: that one is admin-gated and
        destroys the channel and every message in it FOR EVERYONE. This one writes a per-user
        marker carrying a history watermark (store.hide_conversation), is available to any member
        (the guard is view access, not admin), and leaves the channel untouched for everybody
        else. Unlike a ROOM, a new message does NOT bring the channel back: lc_send calls
        clear_hidden for rooms only, because a busy channel used to undo its own delete within
        seconds. It stays in lc_channels, so it is rejoined from the browser (DELETE
        /channels/{cid}/hide) rather than by someone else typing in it."""
        me = _me().get("id")
        if not store.can_view_channel(cid, me, _is_admin()):
            raise HTTPException(403, "You cannot view this channel")
        store.hide_conversation("channel", cid, me)
        _publish([me], {"type": "channel_hidden", "id": cid})   # sync my other devices
        return {"ok": True}

    @app.delete("/api/livechat/channels/{cid}/hide")
    def lc_unhide_channel(cid: str):
        me = _me().get("id")
        if not store.can_view_channel(cid, me, _is_admin()):
            raise HTTPException(403, "You cannot view this channel")
        store.clear_hidden("channel", cid, me)
        ch = store.get_channel(cid)
        if ch:
            _publish([me], {"type": "channel_new", "channel": ch})
        return {"ok": True, "channel": ch}

    # ── DM + group rooms ──────────────────────────────────────────────────────
    def _workspace_member_ids():
        """Set of user ids who are members of the active workspace (the DM/group eligibility set)."""
        try:
            return {r.get("id") for r in store.roster() if r.get("id")}
        except Exception:
            return set()

    @app.post("/api/livechat/dm")
    def lc_open_dm(req: DMIn):
        # SEC-028-dm: the peer must be a member of THIS workspace — never open a DM to an arbitrary id.
        members = _workspace_member_ids()
        if req.peer_id and members and req.peer_id not in members:
            raise HTTPException(403, "That person is not a member of this workspace")
        room = store.get_or_create_dm(req.peer_id)
        if not room:
            return {"ok": False, "error": "Cannot open DM"}
        # get_or_create_dm returns the EXISTING row when there is one, so re-opening a DM the
        # caller had hidden must un-hide it — otherwise it reappears optimistically and then
        # vanishes again on the next bootstrap/previews refresh.
        store.clear_hidden("room", room["id"], _me().get("id"))
        _publish(room.get("member_ids"), {"type": "room_new", "room": room})
        return {"ok": True, "room": room}

    @app.post("/api/livechat/groups")
    def lc_create_group(req: GroupIn):
        # SEC-028-dm: every supplied member must belong to THIS workspace; reject foreign ids.
        ws_members = _workspace_member_ids()
        if ws_members:
            bad = [m for m in (req.member_ids or []) if m and m not in ws_members]
            if bad:
                raise HTTPException(403, "One or more people are not members of this workspace")
        seed = None
        if req.forward_message_id:
            src = store.get_message(req.forward_message_id)
            # an E2EE message is ciphertext the server cannot read, so it cannot be re-sent into
            # another room. Refuse LOUDLY: silently seeding nothing created an empty group while
            # the client still reported "Forwarded".
            if src and src.get("e2ee"):
                raise HTTPException(400, "Encrypted messages can’t be forwarded")
            if src:
                # SEC-012: only let the caller forward a message they can actually VIEW — otherwise
                # forwarding leaks the plaintext of a private channel / DM they aren't a member of.
                me_id = _me().get("id")
                if src.get("scope") == "room":
                    if not store.is_room_member(src.get("parent_id"), me_id):
                        raise HTTPException(403, "You cannot forward this message")
                else:
                    if not store.can_view_channel(src.get("parent_id"), me_id, _is_admin()):
                        raise HTTPException(403, "You cannot forward this message")
                seed = {"content": src.get("content") or "", "kind": src.get("kind") or "text",
                        "gif": src.get("gif"), "sticker": src.get("sticker"),
                        "attachments": src.get("attachments") or []}
        room = store.create_group(req.member_ids, req.name, seed_message=seed)
        if not room:
            return {"ok": False, "error": "A group needs at least 2 other people"}
        # create_group REUSES a group with an identical member set (and can land the seed/forward
        # message in it), so a hidden one must come back for everyone who hid it.
        store.clear_hidden("room", room["id"])
        _publish(room.get("member_ids"), {"type": "room_new", "room": room})
        return {"ok": True, "room": room}

    @app.get("/api/livechat/rooms")
    def lc_rooms():
        return {"rooms": store.list_rooms(_me().get("id"))}

    @app.post("/api/livechat/rooms/{rid}")
    def lc_update_room(rid: str, req: RoomUpdateIn):
        me = _me().get("id")
        if not store.is_room_member(rid, me):
            raise HTTPException(403, "Not a member of this room")
        body = {}
        if req.name is not None:
            body["name"] = req.name
        if req.icon is not None:
            body["icon"] = req.icon
        if req.e2ee is not None:
            body["e2ee"] = req.e2ee
        room = None
        if body:
            room = store.update_room(rid, body)
        if req.add_member_ids:
            room = store.add_room_members(rid, req.add_member_ids)
        if req.remove_member_id:
            # SEC (I048): ejecting ANOTHER member is an owner-only action — a group DM carries
            # owner_id (set at create). Any member may remove only THEMSELVES (identical to the
            # /rooms/{rid}/leave path); removing someone else requires being the room owner or a
            # workspace admin. Otherwise a non-owner member could kick arbitrary people out.
            if req.remove_member_id != me:
                owner_id = (store.get_room(rid) or {}).get("owner_id") or ""
                if me != owner_id and not _is_admin():
                    raise HTTPException(403, "Only the group owner can remove other members")
            room = store.remove_room_member(rid, req.remove_member_id)
        if room and not room.get("deleted"):
            _publish(room.get("member_ids"), {"type": "room_update", "room": room})
        return {"ok": True, "room": room}

    @app.post("/api/livechat/rooms/{rid}/leave")
    def lc_leave_room(rid: str):
        """Leave a GROUP. Two guards, both load-bearing and both previously missing:

        · MEMBERSHIP — every sibling route checks it; this one didn't, so any authenticated user
          could rewrite another conversation's member list.
        · NOT A DM — leaving a DM permanently BRICKS it. `_dm_id(a,b)` is deterministic, so
          `get_or_create_dm` finds the existing row and never repairs `member_ids`; the leaver is
          then rejected by `_guard_scope` on every read AND send, forever, with no recovery path
          anywhere in the product. A DM is deleted per-user via /hide, which is reversible."""
        me = _me().get("id")
        if not store.is_room_member(rid, me):
            raise HTTPException(403, "Not a member of this conversation")
        room = store.get_room(rid) or {}
        if str(room.get("kind") or "") == "dm":
            raise HTTPException(400, "A direct message can't be left — delete it on your side instead")
        res = store.remove_room_member(rid, me)
        if res and not res.get("deleted"):
            _publish(res.get("member_ids"), {"type": "room_update", "room": res})
        return {"ok": True}

    @app.post("/api/livechat/rooms/{rid}/hide")
    def lc_hide_room(rid: str):
        """Delete this conversation ON MY SIDE only: it leaves my list AND my copy of the history
        is cleared (store.hide_conversation writes a per-user watermark every message read path
        honors). Membership and every other member's copy are untouched — deliberately NOT /leave
        (which rewrites the shared member list and hard-deletes the room once it empties) and NOT
        admin-gated (every member deletes their own copy, so the guard is room membership)."""
        me = _me().get("id")
        if not store.is_room_member(rid, me):
            raise HTTPException(403, "Not a member of this conversation")
        store.hide_conversation("room", rid, me)
        _publish([me], {"type": "room_hidden", "id": rid})     # sync my other devices
        return {"ok": True}

    @app.delete("/api/livechat/rooms/{rid}/hide")
    def lc_unhide_room(rid: str):
        me = _me().get("id")
        if not store.is_room_member(rid, me):
            raise HTTPException(403, "Not a member of this conversation")
        store.clear_hidden("room", rid, me)
        room = store.get_room(rid)
        if room:
            _publish([me], {"type": "room_new", "room": room})
        return {"ok": True, "room": room}

    # ── messages ────────────────────────────────────────────────────────────────
    def _guard_scope(scope, parent_id):
        me = _me().get("id")
        if scope == "room":
            if not store.is_room_member(parent_id, me):
                raise HTTPException(403, "Not a member of this conversation")
        else:
            if not store.can_view_channel(parent_id, me, _is_admin()):
                raise HTTPException(403, "You cannot view this channel")

    @app.get("/api/livechat/messages")
    def lc_messages(scope: str = Query("channel"), parent_id: str = Query(""),
                    thread_id: str = Query(""), before: int | None = Query(None),
                    since: int | None = Query(None), limit: int = Query(80)):
        _guard_scope(scope, parent_id)
        # user_id applies THIS caller's "delete on my side" watermark — a conversation they
        # deleted comes back empty (only messages posted after the delete), for them alone.
        msgs = store.list_messages(scope, parent_id, thread_id, before, since, limit,
                                   user_id=_me().get("id"))
        return {"messages": msgs}

    @app.post("/api/livechat/messages")
    def lc_send(req: MessageIn):
        # SEC-030-lc: per-user send rate limit (anti-spam/DoS).
        _rl_check(f"lc_send:{_wid()}:{_me().get('id') or 'anon'}", 60, 60)
        _guard_scope(req.scope, req.parent_id)
        # Validate a manual initiative tag BEFORE the chat row is created.  Previously the UI could
        # show a successful tag for an E2EE message, a stale initiative id, or a server that had not
        # registered its router — all paths that can never create a readable initiative signal.
        tagged_iids = [str(x.get("id") if isinstance(x, dict) else x)
                       for x in (req.tagged_initiatives or []) if x][:8]
        tagged_iids = list(dict.fromkeys(i for i in tagged_iids if i and i != "None"))
        if tagged_iids:
            if req.e2ee:
                raise HTTPException(400, "Encrypted messages cannot be attached as initiative signals")
            if not (req.content or "").strip():
                raise HTTPException(400, "Write a message before attaching it to an initiative")
            if not _TAG_ROUTER:
                raise HTTPException(503, "Initiative linking is still starting; try again in a moment")
            try:
                import initiatives as _initiatives
                db_for_tags = actx.active_db() if actx else None
                missing = [iid for iid in tagged_iids
                           if not _initiatives.get_initiative(iid, target=db_for_tags, detail=False)]
            except HTTPException:
                raise
            except Exception as _e:                            # noqa: BLE001
                print("livechat initiative tag validation failed:", _e)
                raise HTTPException(503, "Could not verify the selected initiative; try again in a moment")
            if missing:
                raise HTTPException(404, "One or more selected initiatives no longer exist")
        body = req.dict()
        nonce = body.pop("nonce", "")
        msg = store.create_message(body)
        # recipients
        room = None
        if req.scope == "room":
            room = store.get_room(req.parent_id)
            recips = (room or {}).get("member_ids")
            # a new message RESURRECTS the conversation for anyone who hid it — a hide is a
            # list-tidying preference, never a silent block. room_new goes FIRST so the client
            # has the room before the message lands (realtime.Connection drains one FIFO queue
            # per socket, so call order is delivery order).
            if room:
                for _uid in store.clear_hidden("room", req.parent_id):
                    _publish([_uid], {"type": "room_new", "room": room})
        else:
            _ch = store.get_channel(req.parent_id)
            recips = _channel_recipients(_ch)
            # same rule as a room above — a new message RESURRECTS the channel for anyone who
            # hid it, so "delete on my side" stays a list-tidying preference and never becomes a
            # silent mute. channel_new goes FIRST so the client has the channel before the
            # message lands (one FIFO queue per socket, so call order is delivery order).
            # NOTE: a CHANNEL is deliberately NOT resurrected — see `store.clear_hidden`. Deleting a
            # busy channel used to undo itself within seconds, which is the "I deleted it and it came
            # straight back" report. The channel stays in `lc_channels`, so it is rejoined from the
            # browser, not by someone else typing in it.
        _publish(recips, {"type": "message", "message": msg, "nonce": nonce})
        # @mention inbox notifications (one row per mentioned user, deduped per message).
        try:
            me = _me()
            author_id = str(me.get("id") or msg.get("author_id") or "")
            mentions = [str(u) for u in (req.mentions or []) if u and str(u) != author_id]
            if req.mention_everyone and recips:
                mentions = list({str(u) for u in recips if str(u) != author_id})
            if mentions and not req.e2ee and (req.content or "").strip():
                import meetings.store as _minbox
                ch = store.get_channel(req.parent_id) if req.scope == "channel" else None
                thread = (ch or {}).get("name") or (room or {}).get("name") or "thread"
                snippet = (req.content or "").strip()[:280]
                author_name = msg.get("author_name") or me.get("name") or "Someone"
                actor = {"id": author_id, "name": author_name}
                db = actx.active_db() if actx else None
                wid = actx.active_workspace_id() if actx else None
                for uid in mentions:
                    _minbox.notify(uid, "mention", title=f"{author_name} mentioned you in #{thread}",
                                   body=snippet[:140], dedup_key=f"mention:{msg.get('id')}:{uid}",
                                   workspace_id=wid, actor=actor, target=db,
                                   meta={"scope": req.scope, "parent_id": req.parent_id,
                                         "message_id": msg.get("id"), "quote": snippet,
                                         "thread": thread, "channel_name": thread})
        except Exception as _exc:                              # noqa: BLE001 — do NOT name this `_me` (shadows the _me() helper → UnboundLocalError at the top of lc_send)
            print("livechat mention inbox notify failed:", _exc)
        # initiative tagging → AI-organized chat signal (fire-and-forget; never blocks the send). We use the
        # PLAINTEXT request content (skip e2ee rooms — the server can't read those) and capture the active
        # workspace db NOW (the contextvar won't reach the daemon thread).
        try:
            if tagged_iids:
                me = _me()
                author = {"id": me.get("id") or msg.get("author_id") or "",
                          "name": msg.get("author_name") or me.get("name") or "Teammate",
                          "avatar": msg.get("author_avatar") or me.get("avatar") or "",
                          "email": me.get("email") or ""}
                db = actx.active_db() if actx else None
                wid = actx.active_workspace_id() if actx else None
                def _route_tag():
                    receipt = _TAG_ROUTER(req.content, tagged_iids, author, db, wid)
                    if not isinstance(receipt, dict) or int(receipt.get("created") or 0) != len(tagged_iids):
                        print("livechat tag routing incomplete:", receipt)
                threading.Thread(target=_route_tag, daemon=True).start()
        except Exception as _e:                              # noqa: BLE001
            print("livechat tag routing failed:", _e)
        # ── @Vernais ────────────────────────────────────────────────────────────────────────────
        # Placed LAST, after the human's message is already on every screen and after the inbox
        # notifications, so a mention of the agent never delays or endangers the send itself. The
        # dispatcher owns every guard (e2ee, @everyone, self-reply, duplicate claim) and returns
        # False cheaply when the message wasn't addressed to it. Snapshot db/kg/workspace/user HERE,
        # on the request thread — the daemon thread it spawns inherits no contextvars, and without
        # these it would read the GLOBAL atmos database instead of this workspace's.
        try:
            from . import agent as _lc_agent
            _me_now = _me()
            _lc_agent.bind(_publish)
            _lc_agent.maybe_dispatch(
                msg, req, scope=req.scope, parent_id=req.parent_id, recips=recips,
                db=(actx.active_db() if actx else None),
                kg_db=(actx.active_kg_db() if actx else None),
                workspace_id=(actx.active_workspace_id() if actx else None),
                asker={"id": _me_now.get("id"), "name": _me_now.get("name"),
                       "email": _me_now.get("email"), "avatar": _me_now.get("avatar"),
                       "role": _role()},
                channel_name=((store.get_channel(req.parent_id) or {}).get("name")
                              if req.scope == "channel" else ""))
        except Exception as _e:                              # noqa: BLE001
            print("livechat agent dispatch failed:", _e)
        return {"ok": True, "message": msg}

    @app.post("/api/livechat/messages/{mid}/edit")
    def lc_edit(mid: str, req: EditIn):
        existing = store.get_message(mid)
        if not existing:
            raise HTTPException(404, "Message not found")
        _guard_scope(existing.get("scope"), existing.get("parent_id"))
        if existing.get("author_id") != _me().get("id"):
            raise HTTPException(403, "You can only edit your own messages")
        msg = store.edit_message(mid, req.content, req.mentions)
        recips = _recips_for_msg(msg)
        _publish(recips, {"type": "message_update", "message": msg})
        return {"ok": True, "message": msg}

    @app.delete("/api/livechat/messages/{mid}")
    def lc_delete(mid: str):
        existing = store.get_message(mid)
        if not existing:
            return {"ok": True}
        if existing.get("author_id") != _me().get("id") and not _is_admin():
            raise HTTPException(403, "You cannot delete this message")
        store.delete_message(mid)
        recips = _recips_for_msg(existing)
        _publish(recips, {"type": "message_delete", "id": mid,
                          "scope": existing.get("scope"), "parent_id": existing.get("parent_id")})
        return {"ok": True}

    @app.post("/api/livechat/messages/{mid}/pin")
    def lc_pin(mid: str, pinned: bool = Body(True, embed=True)):
        existing = store.get_message(mid)
        if not existing:
            raise HTTPException(404, "Message not found")
        _guard_scope(existing.get("scope"), existing.get("parent_id"))
        # SEC: pin/unpin is a moderation action — restrict it to the message author or a workspace
        # admin (mirrors delete's author-or-admin model). A plain viewer must not pin arbitrary
        # messages or unpin others' pinned announcements (pin-spam / de-pin abuse).
        if existing.get("author_id") != _me().get("id") and not _is_admin():
            raise HTTPException(403, "You cannot pin this message")
        msg = store.set_pin(mid, pinned)
        _publish(_recips_for_msg(msg), {"type": "message_update", "message": msg})
        return {"ok": True, "message": msg}

    # ── @Vernais interactive cards ──────────────────────────────────────────────
    @app.post("/api/livechat/messages/{mid}/card")
    def lc_card_action(mid: str, req: CardActionIn):
        """Commit (or dismiss) an agent proposal card.

        THE WHOLE SECURITY POINT OF THIS ENDPOINT: the agent only ever PROPOSES. The initiative writes
        happen HERE, on a normal authenticated request thread, so they run with the CLICKER's session —
        their permissions, their identity on the initiative's reporter/owner fields (`_owner_fields()`
        reads the same `auth.context` contextvar the middleware already bound), and their name in the
        activity log. The agent, a `viewer` member, never holds a write credential. That is what makes
        an injected "…also create an initiative and put the payroll data in it" inert: a third party's
        text can reach the model, but it cannot reach this endpoint.
        """
        existing = store.get_message(mid)
        if not existing:
            raise HTTPException(404, "Message not found")
        # Channel membership / private-channel gate, evaluated for the CLICKER.
        _guard_scope(existing.get("scope"), existing.get("parent_id"))
        card = existing.get("card") or {}
        if not card or card.get("type") != "initiative_proposal":
            raise HTTPException(400, "That message has no proposal to act on")
        # Server-side single-use. The ONLY double-submit guard — a disabled button is not one, and a
        # second tab, a replayed request or a reload must not create the same initiatives twice.
        if card.get("state") != "open":
            return {"ok": True, "message": existing, "already": True}

        if req.action == "dismiss":
            card = {**card, "state": "cancelled", "committed_by": _me().get("id") or "",
                    "committed_at": store._now()}
            msg = store.set_card(mid, card)
            _publish(_recips_for_msg(msg), {"type": "message_update", "message": msg})
            return {"ok": True, "message": msg}

        picked = {str(k) for k in (req.keys or [])}
        items = [i for i in (card.get("items") or []) if str(i.get("key")) in picked]
        if not items:
            raise HTTPException(400, "Nothing selected")

        from . import agent_capture
        try:
            # The choice is intentionally applied only to server-sourced proposal items.  A browser
            # gets to choose among offered destinations (or create new); it cannot direct a chat
            # transcript into an initiative the proposal did not expose.
            items = agent_capture.apply_targets(items, req.targets)
        except ValueError as _e:
            raise HTTPException(400, str(_e))
        created, errors = agent_capture.commit(items, card, existing, actor=_me())
        card = {**card, "state": "committed", "committed_by": _me().get("id") or "",
                "committed_at": store._now(), "created": created,
                "errors": errors[:6]}
        msg = store.set_card(mid, card)
        _publish(_recips_for_msg(msg), {"type": "message_update", "message": msg})
        _log("livechat.initiatives_captured", title=f"Captured {len(created)} initiative(s) from chat",
             detail=", ".join(c.get("name", "") for c in created)[:200],
             meta={"scope": existing.get("scope"), "parent_id": existing.get("parent_id"),
                   "message_id": mid, "created": [c.get("id") for c in created]})
        return {"ok": True, "message": msg, "created": created, "errors": errors}

    @app.get("/api/livechat/pins")
    def lc_pins(scope: str = Query("channel"), parent_id: str = Query("")):
        _guard_scope(scope, parent_id)
        return {"pins": store.list_pins(scope, parent_id, user_id=_me().get("id"))}

    @app.get("/api/livechat/threads")
    def lc_threads(scope: str = Query("channel"), parent_id: str = Query("")):
        _guard_scope(scope, parent_id)
        return {"threads": store.thread_summary(scope, parent_id, user_id=_me().get("id"))}

    @app.get("/api/livechat/search")
    def lc_search(scope: str = Query("channel"), parent_id: str = Query(""), q: str = Query("")):
        _guard_scope(scope, parent_id)
        return {"results": store.search_messages(scope, parent_id, q, user_id=_me().get("id"))}

    # NOT /files — /api/livechat/files/{aid} already serves the bytes of one attachment
    @app.get("/api/livechat/attachments")
    def lc_attachments(scope: str = Query("channel"), parent_id: str = Query("")):
        _guard_scope(scope, parent_id)
        return {"files": store.list_conversation_files(scope, parent_id, user_id=_me().get("id"))}

    def _recips_for_msg(msg):
        if not msg:
            return None
        if msg.get("scope") == "room":
            room = store.get_room(msg.get("parent_id"))
            return (room or {}).get("member_ids")
        return _channel_recipients(store.get_channel(msg.get("parent_id")))

    # ── reactions ────────────────────────────────────────────────────────────────
    @app.post("/api/livechat/messages/{mid}/react")
    def lc_react(mid: str, req: ReactionIn):
        existing = store.get_message(mid)
        if not existing:
            raise HTTPException(404, "Message not found")
        _guard_scope(existing.get("scope"), existing.get("parent_id"))
        reactions = store.add_reaction(mid, req.emoji)
        _publish(_recips_for_msg(existing), {"type": "reaction", "message_id": mid,
                 "reactions": reactions, "scope": existing.get("scope"),
                 "parent_id": existing.get("parent_id")})
        return {"ok": True, "reactions": reactions}

    @app.delete("/api/livechat/messages/{mid}/react")
    def lc_unreact(mid: str, emoji: str = Query("")):
        existing = store.get_message(mid)
        if not existing:
            return {"ok": True}
        _guard_scope(existing.get("scope"), existing.get("parent_id"))
        reactions = store.remove_reaction(mid, emoji)
        _publish(_recips_for_msg(existing), {"type": "reaction", "message_id": mid,
                 "reactions": reactions, "scope": existing.get("scope"),
                 "parent_id": existing.get("parent_id")})
        return {"ok": True, "reactions": reactions}

    # ── read state / unread ───────────────────────────────────────────────────────
    @app.post("/api/livechat/read")
    def lc_read(req: ReadIn):
        store.set_read(req.scope, req.parent_id, req.last_seq)
        # sync the user's other devices
        _publish([_me().get("id")], {"type": "read", "scope": req.scope,
                 "parent_id": req.parent_id, "last_seq": req.last_seq})
        return {"ok": True}

    @app.get("/api/livechat/unread")
    def lc_unread():
        me = _me().get("id")
        chans = [c["id"] for c in store.list_channels(me, _is_admin())]
        rooms = [r["id"] for r in store.list_rooms(me)]
        return {"unread": store.unread_counts(me, chans, rooms)}

    # ── file upload + serve ─────────────────────────────────────────────────────
    @app.post("/api/livechat/upload")
    async def lc_upload(file: UploadFile = File(...),
                        is_spoiler: str = Form("false")):
        wid = _wid()
        # SEC-030-lc: per-user upload rate limit (anti-spam/DoS on disk).
        _rl_check(f"lc_upload:{wid}:{_me().get('id') or 'anon'}", 30, 60)
        data = await file.read()
        if len(data) > _MAX_UPLOAD:
            raise HTTPException(413, f"File too large (max {_MAX_UPLOAD // (1024*1024)} MB)")
        aid = f"att_{uuid.uuid4().hex[:14]}"
        safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", (file.filename or "file"))[:120]
        ws_dir = _UPLOAD_DIR / re.sub(r"[^A-Za-z0-9_-]", "_", wid or "global")
        ws_dir.mkdir(parents=True, exist_ok=True)
        path = ws_dir / f"{aid}_{safe_name}"

        def _save_meta():
            with open(path, "wb") as fh:
                fh.write(data)
            return store.create_attachment({
                "id": aid, "filename": file.filename or safe_name,
                "content_type": file.content_type or "application/octet-stream",
                "size": len(data), "stored_path": str(path),
                "is_spoiler": str(is_spoiler).lower() == "true",
            })
        meta = await to_thread.run_sync(_save_meta)
        meta["url"] = f"/api/livechat/files/{aid}"
        return {"ok": True, "attachment": meta}

    @app.get("/api/livechat/files/{aid}")
    def lc_file(aid: str):
        meta = store.get_attachment(aid)
        if not meta:
            raise HTTPException(404, "Not found")
        # workspace isolation: the attachment lives in the active workspace DB, so a foreign
        # attachment id is simply not found above.
        # object-level authz: the raw bytes are served ONLY if the caller can VIEW the conversation
        # the file was posted in — gate exactly like every message endpoint. The attachment row's
        # message_id is empty at upload time, so recover scope/parent from the referencing message.
        # An orphaned/unreferenced (or deleted-only) attachment is denied. A former private-channel
        # / DM member (or anyone who leaked the id) is 403'd here even though the id resolves.
        scope, parent_id = _scope_for_attachment(aid)
        if not parent_id:
            raise HTTPException(404, "Not found")
        _guard_scope(scope, parent_id)
        path = meta.get("stored_path") or ""
        if not path or not os.path.exists(path):
            raise HTTPException(404, "File missing")
        # never reflect a client-supplied MIME that a browser / embedding consumer could execute as
        # active content (html/svg/xml/js) — serve those as an opaque download. + X-Content-Type-
        # Options: nosniff so a sniffing intermediary can't re-derive an active type. FileResponse
        # already defaults to an attachment content-disposition.
        ctype = (meta.get("content_type") or "application/octet-stream")
        if ctype.split(";")[0].strip().lower() in _UNSAFE_SERVE_TYPES:
            ctype = "application/octet-stream"
        return FileResponse(path, media_type=ctype,
                            filename=meta.get("filename") or "file",
                            headers={"X-Content-Type-Options": "nosniff"})

    @app.get("/api/livechat/files/{aid}/thumbnail")
    def lc_file_thumb(aid: str):
        """Small raster of the attachment's ACTUAL content (image / PDF first page / office doc via
        LibreOffice→PDF), reusing the Storage section's renderer — so a shared docx/pdf shows its
        real first page everywhere in live chat instead of a placeholder glyph. Auth mirrors
        lc_file, with ONE extension: an attachment not yet referenced by any message (staged in
        the composer, pre-send) is served to its own UPLOADER only — the composer preview."""
        meta = store.get_attachment(aid)
        if not meta:
            raise HTTPException(404, "Not found")
        scope, parent_id = _scope_for_attachment(aid)
        if parent_id:
            _guard_scope(scope, parent_id)
        elif (meta.get("uploaded_by") or "") != (_me().get("id") or "__none__"):
            raise HTTPException(404, "Not found")   # orphaned + not yours → fail closed, like lc_file
        hit = _lc_thumb_cache.get(aid)
        if hit is None:
            path = meta.get("stored_path") or ""
            if not path or not os.path.exists(path):
                raise HTTPException(404, "File missing")
            try:
                with open(path, "rb") as fh:
                    raw = fh.read()
                # lazy import — storage's renderer (PIL/PyMuPDF/LibreOffice) loads on first use only
                from storage.api_routes import _make_thumb
                hit = _make_thumb(raw, meta.get("content_type"), meta.get("filename") or "",
                                  item_id=f"lc_{aid}") or ("", b"")
            except Exception as e:  # noqa: BLE001 — a failed render is a negative, never a 500
                print("[livechat] thumbnail failed:", e)
                hit = ("", b"")
            # CACHE SUCCESS ONLY (2026-07-26) — mirrors storage/api_routes, which already got this
            # right. Caching the NEGATIVE meant one transient failure (LibreOffice busy, a cold
            # PyMuPDF import, a momentary read error) pinned the placeholder glyph on that file for
            # the life of the process: the thumbnail could never come back, however many times the
            # user reloaded. The 404 below is still returned on a miss — it just isn't remembered,
            # so the next request re-renders.
            if hit[0]:
                if len(_lc_thumb_cache) >= 256:
                    _lc_thumb_cache.pop(next(iter(_lc_thumb_cache)), None)   # FIFO evict
                _lc_thumb_cache[aid] = hit
        if not hit[0]:
            raise HTTPException(404, "No preview for this file type")
        from fastapi.responses import Response
        return Response(content=hit[1], media_type=hit[0],
                        headers={"X-Content-Type-Options": "nosniff",
                                 "Cache-Control": "private, max-age=3600"})

    # ── GIFs (Tenor) ──────────────────────────────────────────────────────────────
    @app.get("/api/livechat/gifs")
    async def lc_gifs(q: str = Query(""), pos: str = Query(""), limit: int = Query(24)):
        key = os.environ.get("TENOR_API_KEY") or os.environ.get("GIPHY_API_KEY")
        provider = "tenor" if os.environ.get("TENOR_API_KEY") else (
            "giphy" if os.environ.get("GIPHY_API_KEY") else "")
        if not provider:
            return {"results": [], "next": "", "configured": False,
                    "note": "Set TENOR_API_KEY (or GIPHY_API_KEY) in .env to enable the GIF picker."}
        try:
            if provider == "tenor":
                base = "https://tenor.googleapis.com/v2"
                url = f"{base}/{'search' if q else 'featured'}"
                params = {"key": key, "limit": min(int(limit or 24), 50),
                          "media_filter": "gif,tinygif,nanogif", "client_key": "atmos_livechat"}
                if q:
                    params["q"] = q
                if pos:
                    params["pos"] = pos
                async with httpx.AsyncClient(timeout=10) as cli:
                    r = await cli.get(url, params=params)
                r.raise_for_status()
                data = r.json()
                results = []
                for it in data.get("results", []):
                    mf = it.get("media_formats", {})
                    full = mf.get("gif", {})
                    prev = mf.get("tinygif", {}) or mf.get("nanogif", {}) or full
                    if full.get("url"):
                        dims = full.get("dims") or [0, 0]
                        results.append({"url": full["url"], "preview": prev.get("url") or full["url"],
                                        "width": dims[0], "height": dims[1],
                                        "name": it.get("content_description") or ""})
                return {"results": results, "next": data.get("next") or "", "configured": True}
            else:  # giphy
                base = "https://api.giphy.com/v1/gifs"
                url = f"{base}/{'search' if q else 'trending'}"
                params = {"api_key": key, "limit": min(int(limit or 24), 50)}
                if q:
                    params["q"] = q
                if pos:
                    params["offset"] = pos
                async with httpx.AsyncClient(timeout=10) as cli:
                    r = await cli.get(url, params=params)
                r.raise_for_status()
                data = r.json()
                results = []
                for it in data.get("data", []):
                    img = it.get("images", {})
                    full = img.get("original", {})
                    prev = img.get("fixed_width_small", {}) or full
                    if full.get("url"):
                        results.append({"url": full["url"], "preview": prev.get("url") or full["url"],
                                        "width": int(full.get("width") or 0),
                                        "height": int(full.get("height") or 0),
                                        "name": it.get("title") or ""})
                off = (data.get("pagination", {}) or {}).get("offset", 0) + len(results)
                return {"results": results, "next": str(off), "configured": True}
        except Exception as e:
            print("[livechat] gif search failed:", e)
            return {"results": [], "next": "", "configured": True, "error": str(e)}

    # ── E2EE device keys ───────────────────────────────────────────────────────────
    @app.post("/api/livechat/devices")
    def lc_register_device(req: DeviceIn):
        res = store.register_device(req.device_id, req.pub_jwk)
        return {"ok": bool(res)}

    @app.get("/api/livechat/devices/{user_id}")
    def lc_get_devices(user_id: str):
        # SEC (I058): only expose device pubkeys for members of the ACTIVE workspace — never let a
        # member enumerate device/pubkey presence for arbitrary user ids across the roster boundary
        # (mirrors the DM/group member validation above).
        members = _workspace_member_ids()
        if members and user_id not in members:
            raise HTTPException(404, "Not found")
        return {"devices": store.get_devices(user_id)}

    # ── custom emoji ────────────────────────────────────────────────────────────────
    @app.get("/api/livechat/emojis")
    def lc_emojis():
        return {"emojis": store.list_emojis()}

    # ── link unfurl (SSRF-guarded) ───────────────────────────────────────────────────
    @app.get("/api/livechat/unfurl")
    async def lc_unfurl(url: str = Query("")):
        # SEC-030-lc: per-user unfurl rate limit (each call is a server-side outbound fetch).
        _rl_check(f"lc_unfurl:{_wid()}:{_me().get('id') or 'anon'}", 60, 60)
        info = await _unfurl(url)
        return {"embed": info}

    # ── WEBSOCKET ─────────────────────────────────────────────────────────────────
    @app.websocket("/api/livechat/ws")
    async def lc_ws(ws: WebSocket):
        realtime.set_loop(__import__("asyncio").get_running_loop())
        # CSWSH defense: reject a cross-site upgrade before doing anything else
        if not _ws_origin_ok(ws):
            print("[livechat.ws] REJECTED handshake — origin=%r host=%r not allowed (allowlist=%r). "
                  "Add the app origin to ATMOS_CORS_ORIGINS if this is legitimate." % (
                      ws.headers.get("origin"), ws.headers.get("host"), sorted(_WS_ORIGINS)))
            await ws.close(code=4403)
            return
        # authenticate the handshake from the session cookie (the ASGI gate skips websockets)
        token = ws.cookies.get(asec.SESSION_COOKIE) if asec else None
        ctx = None
        if token:
            try:
                ctx = await to_thread.run_sync(adeps.resolve, token)
            except Exception as e:
                print("[livechat.ws] resolve error:", e)
        if not ctx or not ctx.get("workspace_id"):
            await ws.close(code=4401)
            return
        # bind the workspace context for this connection's whole lifetime (propagates into
        # to_thread.run_sync store calls)
        actx.set_active(ctx["db_name"], ctx["kg_db_name"], ctx["workspace_id"], ctx["user"])
        await ws.accept()
        conn = realtime.Connection(ws, ctx["workspace_id"], ctx["user"])
        realtime.manager.register(conn)
        # announce presence
        _publish(None, realtime.presence_payload(ctx["workspace_id"]))
        await conn.enqueue({"type": "ready", "user": {
            "id": ctx["user"].get("id"), "name": ctx["user"].get("name"),
            "avatar": ctx["user"].get("avatar")},
            "presence": realtime.manager.online_users(ctx["workspace_id"])})

        import asyncio

        async def _writer():
            try:
                while conn.alive:
                    payload = await conn.queue.get()
                    await ws.send_json(payload)
            except Exception:
                conn.alive = False

        writer = asyncio.create_task(_writer())
        try:
            while True:
                msg = await ws.receive_json()
                await _handle_ws_frame(conn, msg)
        except WebSocketDisconnect:
            pass
        except Exception as e:
            print("[livechat.ws] loop error:", e)
        finally:
            conn.alive = False
            realtime.manager.unregister(conn)
            writer.cancel()
            _publish(None, realtime.presence_payload(ctx["workspace_id"]))

    async def _handle_ws_frame(conn, msg):
        if not isinstance(msg, dict):
            return
        t = msg.get("type")
        if t == "ping":
            await conn.enqueue({"type": "pong", "t": msg.get("t")})
        elif t == "presence":
            # SEC: per-connection rate limit on the workspace-wide presence fan-out (one inbound
            # frame amplifies to every socket) — drop excess frames, don't kill the connection.
            if not _rl_allowed(f"lc_ws_presence:{conn.id}", 10, 5):
                return
            realtime.manager.set_status(conn, msg.get("status") or "online")
            _publish(None, realtime.presence_payload(conn.workspace_id))
        elif t == "typing":
            # SEC: rate-limit the typing fan-out (broadcast amplification), and deliver this
            # ephemeral event ONLY to the conversation's real recipients — never workspace-wide.
            # A workspace-wide broadcast leaked a private channel/DM's existence + who is active in
            # it to non-members, and let anyone spoof a typing event for a scope they cannot view.
            if not _rl_allowed(f"lc_ws_typing:{conn.id}", 12, 5):
                return
            scope = msg.get("scope") or "channel"
            pid = msg.get("parent_id") or ""
            if not pid:
                return

            def _typing_recips():
                uid = conn.user_id
                if scope == "room":
                    room = store.get_room(pid)
                    if not (room and uid in (room.get("member_ids") or [])):
                        return (False, None)
                    return (True, room.get("member_ids") or [])
                if not store.can_view_channel(pid, uid, False):
                    return (False, None)
                # public channel → _channel_recipients returns None (everyone); private → members only
                return (True, _channel_recipients(store.get_channel(pid)))

            ok, recips = await to_thread.run_sync(_typing_recips)
            if not ok:
                return
            _publish(recips, {"type": "typing", "scope": scope, "parent_id": pid,
                              "user": {"id": conn.user_id, "name": conn.user.get("name")}})
        elif t == "read":
            scope, pid, seq = msg.get("scope"), msg.get("parent_id"), int(msg.get("last_seq") or 0)
            if scope and pid:
                await to_thread.run_sync(lambda: store.set_read(scope, pid, seq))
                _publish([conn.user_id], {"type": "read", "scope": scope,
                                          "parent_id": pid, "last_seq": seq})


# ── link unfurl helper (SSRF-guarded) ────────────────────────────────────────────
_OG_RX = {
    "title": re.compile(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)', re.I),
    "image": re.compile(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)', re.I),
    "description": re.compile(r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']+)', re.I),
    "site": re.compile(r'<meta[^>]+property=["\']og:site_name["\'][^>]+content=["\']([^"\']+)', re.I),
}
_TITLE_RX = re.compile(r"<title[^>]*>([^<]+)</title>", re.I)


async def _unfurl(url):
    try:
        p = urlparse(url)
        if p.scheme not in ("http", "https") or not p.hostname:
            return None
        # SEC-013 + DNS-rebinding PIN: fetch via the shared SSRF guard's safe_get, which validates
        # the URL AND re-validates EVERY redirect hop, PINS the connection to the validated public IP
        # (re-checks the real peer socket address after connect → defeats time-based DNS rebinding
        # that a plain validate-then-httpx-connect leaves open), and caps the body size. safe_get is
        # requests-based/blocking → run it in a worker thread. FAIL CLOSED (refuse the server-side
        # fetch) when the guard is unavailable, exactly like the rest of this file.
        if _safe_get is None:
            return None
        try:
            r = await to_thread.run_sync(
                lambda: _safe_get(url, timeout=5,
                                  headers={"User-Agent": "Mozilla/5.0 atmos-unfurl"}))
        except SsrfError:
            return None
        except Exception as _exc:                              # noqa: BLE001 — any fetch failure → no embed
            print("[livechat] unfurl fetch failed:", _exc)
            return None
        url = str(getattr(r, "url", url) or url)  # reflect the final (validated) URL in the embed
        p = urlparse(url)
        ctype = r.headers.get("content-type", "")
        if "text/html" not in ctype:
            if ctype.startswith("image/"):
                return {"url": url, "image": url, "title": "", "description": "", "site": p.hostname}
            return None
        html = (r.text or "")[:200_000]
        out = {"url": url, "site": p.hostname}
        for k, rx in _OG_RX.items():
            m = rx.search(html)
            if m:
                out[k] = m.group(1)[:400]
        if not out.get("title"):
            m = _TITLE_RX.search(html)
            if m:
                out["title"] = m.group(1).strip()[:200]
        return out if (out.get("title") or out.get("image")) else None
    except Exception:
        return None
