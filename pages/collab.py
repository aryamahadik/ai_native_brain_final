"""pages.collab — live multiplayer for the Pages block editor (flag-gated PAGES_COLLAB).

A server-authoritative Yjs CRDT room, ONE per open page, keyed by (workspace_id, page_id). Mirrors
livechat.realtime's single-process, single-loop connection model but delivers per-ROOM (not per-user
workspace-wide), because a 50-person workspace must not receive every keystroke of every open page.

Why server-authoritative (not a dumb relay): the whole app reads the canonical block array server-side
(pageAi, tag-to-initiatives, transcript finalize, list previews, uploadPageDoc). So the room holds an
authoritative pycrdt `Doc`, applies every relayed update, and DEBOUNCE-materializes `Doc → block array →
pages.store.save_blocks(..., system=True)` so `page_blocks` stays canonical for everything else.

Wire format: base64-encoded Yjs update blobs inside JSON frames (Phase 1 of the design — reuses the
livechat JSON frame machinery; Phase 2 would switch to binary send_bytes). pycrdt (Rust/yrs) is
wire-compatible with the frontend `yjs` package (verified round-trip both directions).

Import safety: pycrdt is imported lazily/guarded so this module compiles + imports even when the wheel is
absent; server.py only reaches this module when PAGES_COLLAB is enabled.

THREAD MODEL: everything here runs on the single asyncio event loop (the WS handlers), EXCEPT the blocking
DB read (seed) + write (materialize), which hop to Starlette's threadpool via anyio.to_thread. Presence +
relay never touch the DB, so they stay on the loop. Single uvicorn worker → the in-process room dict is
correct (same documented constraint as livechat.realtime).

RECONNECT / LINEAGE: a room is seeded from the persisted `page_blocks` array (per the task spec) — NOT a
stored Y.Doc blob — so each fresh room mints a NEW CRDT lineage. A client keeps its Y.Doc across WS
reconnects, so if a room is EVICTED and RECREATED between a client's disconnect and reconnect, the client's
old-lineage doc would re-merge into the new lineage and DUPLICATE blocks. Two guards bound this: (1) an
EVICT_GRACE_SEC window keeps an empty room alive so a transient blip reconnects to the SAME lineage; (2)
`Room.blocks()` dedupes by `id` so the PERSISTED page never carries duplicate ids. The proper long-term fix
(a persisted Y.Doc blob for exact cross-eviction lineage — design §2) is a documented follow-up."""
import os
import time
import base64
import asyncio

try:                                   # pycrdt is only needed when PAGES_COLLAB is on
    from pycrdt import Doc, Array, Map, Text
    _HAVE_CRDT = True
except Exception:                      # pragma: no cover — flag-off / wheel-absent path never uses these
    Doc = Array = Map = Text = None
    _HAVE_CRDT = False

from anyio import to_thread

import pages as pages_store            # the canonical block store (save_blocks / normalize_blocks)

# ── knobs (all env-overridable; nothing hardcoded past the default) ──────────────────────────────────
SNAP_IDLE_SEC = float(os.environ.get("PAGES_COLLAB_SNAPSHOT_IDLE", "1.5"))   # materialize after this idle gap
SNAP_MAX_SEC = float(os.environ.get("PAGES_COLLAB_SNAPSHOT_MAX", "10"))      # …but never wait longer than this
MAX_ROOMS = int(os.environ.get("PAGES_COLLAB_MAX_ROOMS", "300"))            # LRU-cap live rooms
EVICT_GRACE_SEC = float(os.environ.get("PAGES_COLLAB_EVICT_GRACE", "30"))    # keep an empty room this long
#   ↑ so a transient WS drop reconnects to the SAME room (same CRDT lineage). Without a grace, a solo
#     editor's network blip would evict the room, and the reconnect would re-seed a FRESH lineage into
#     which the client's persisted doc re-merges → duplicated blocks. See the reconnect note in the header.
WRITING_DECAY_SEC = float(os.environ.get("PAGES_WRITING_DECAY_SEC", "6"))
MAX_AWARENESS = int(os.environ.get("PAGES_COLLAB_MAX_AWARENESS", "80"))     # cap presence entries / room
MAX_UPDATE_BYTES = int(os.environ.get("PAGES_COLLAB_MAX_UPDATE_BYTES", str(512 * 1024)))  # per-frame cap
MAX_AWARENESS_BYTES = int(os.environ.get("PAGES_COLLAB_MAX_AWARENESS_BYTES", str(64 * 1024)))  # awareness relay cap
CURSOR_MIN_INTERVAL = float(os.environ.get("PAGES_COLLAB_CURSOR_INTERVAL", "0.05"))  # per-conn cursor throttle

_ROOT = "blocks"   # the Y.Array root name — MUST match the frontend (pagesCollab.js)

# deterministic presence colors (assigned per distinct user id within a room)
_COLORS = ["#e5484d", "#0090ff", "#30a46c", "#f76b15", "#8e4ec6", "#e5484d",
           "#0588f0", "#ffb224", "#46a758", "#e93d82", "#5b5bd6", "#d6409f"]


def _color_for(user_id, salt=""):
    key = f"{user_id or ''}{salt}"
    h = 0
    for ch in key:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return _COLORS[h % len(_COLORS)]


class Conn:
    """One WebSocket connection to a room. Its own outbound queue + writer task means two coroutines
    never send to the same socket at once (identical pattern to livechat.realtime.Connection)."""
    __slots__ = ("ws", "user", "user_id", "queue", "alive", "id", "read_only", "block",
                 "_last_cursor", "wrote_at")

    _seq = 0

    def __init__(self, ws, user, read_only=False):
        Conn._seq += 1
        self.ws = ws
        self.user = user or {}
        self.user_id = (user or {}).get("id") or ""
        self.queue = asyncio.Queue(maxsize=1000)
        self.alive = True
        self.id = f"{self.user_id or 'anon'}:{Conn._seq}:{int(time.time() * 1000) % 100000}"
        self.read_only = bool(read_only)
        self.block = None            # the block id the caret is in (presence)
        self._last_cursor = 0.0
        # WHEN THIS CONNECTION LAST CHANGED THE DOCUMENT. Driven off `update` frames, never off
        # cursor frames: the client suppresses a cursor frame while the caret stays inside one block
        # (pagesCollab), so typing a paragraph emits none — a "writing" flag hung off cursors would
        # go dark exactly while someone was writing hardest.
        self.wrote_at = 0.0

    async def enqueue(self, payload):
        try:
            self.queue.put_nowait(payload)
        except asyncio.QueueFull:
            # slow/stuck client — drop it rather than back up the room broadcaster
            self.alive = False


class Room:
    """The authoritative CRDT state + membership for ONE open page."""
    __slots__ = ("workspace_id", "page_id", "db_name", "doc", "conns", "locked", "dirty",
                 "_dirty_since", "_last_edit", "_snap_task", "_retire_task", "last_activity")

    def __init__(self, workspace_id, page_id, db_name, locked=False):
        self.workspace_id = workspace_id
        self.page_id = page_id
        self.db_name = db_name
        self.locked = bool(locked)
        self.conns = set()
        self.doc = Doc()
        # bind the root Array BEFORE seeding so client updates (which reference the "blocks" root) merge
        yarr = Array()
        self.doc[_ROOT] = yarr
        self.dirty = False
        self._dirty_since = None
        self._last_edit = 0.0
        self._snap_task = None
        self._retire_task = None          # a pending grace-delayed eviction (cancelled if someone rejoins)
        self.last_activity = time.monotonic()

    # ── CRDT helpers ──
    def seed(self, blocks):
        """Populate the (empty) Doc from the page's persisted block array. Called once at room birth.
        The `text` field is a nested Y.Text (not a plain string) so two people editing the SAME block merge
        character-by-character (the frontend applies minimal text deltas; a plain string was whole-text LWW).
        `to_py()` serializes the Y.Text back to a plain string on materialize, so save_blocks is unaffected."""
        yarr = self.doc[_ROOT]
        try:
            with self.doc.transaction():
                for b in (blocks or []):
                    if isinstance(b, dict):
                        fields = {}
                        for k, v in b.items():
                            if v is None:
                                continue
                            if k == "text":
                                fields["text"] = Text(v if isinstance(v, str) else str(v))
                            else:
                                fields[k] = v
                        yarr.append(Map(fields))
        except Exception as e:                       # pragma: no cover
            print("[pages.collab] seed failed:", e)

    def state_vector_b64(self):
        return base64.b64encode(self.doc.get_state()).decode("ascii")

    def diff_since_b64(self, client_sv_b64):
        """The update the client is missing, given its base64 state vector."""
        try:
            sv = base64.b64decode(client_sv_b64)
            return base64.b64encode(self.doc.get_update(sv)).decode("ascii")
        except Exception as e:                       # pragma: no cover
            print("[pages.collab] diff_since failed:", e)
            return base64.b64encode(self.doc.get_update()).decode("ascii")

    def apply_update_b64(self, update_b64):
        """Apply a client's incremental update to the authoritative Doc. Returns the raw b64 (to relay)."""
        raw = base64.b64decode(update_b64)
        if len(raw) > MAX_UPDATE_BYTES:
            raise ValueError("update too large")
        self.doc.apply_update(raw)
        return update_b64

    def blocks(self):
        """Materialize the Y.Array<Y.Map> → a plain python block array (for save_blocks). Dedupes by block
        `id` as a safety net: a reconnect-after-eviction re-seed could merge two lineages carrying the same
        app-level id (the eviction grace makes this rare); keeping the first occurrence bounds the damage so
        the PERSISTED page never carries duplicate ids (which would collide as React keys)."""
        try:
            arr = self.doc[_ROOT].to_py()
            if not isinstance(arr, list):
                return []
            out, seen = [], set()
            for b in arr:
                if not isinstance(b, dict):
                    continue
                bid = b.get("id")
                if bid in seen:
                    continue
                seen.add(bid)
                out.append(b)
            return out
        except Exception as e:                       # pragma: no cover
            print("[pages.collab] materialize read failed:", e)
            return []

    # ── presence ──
    def presence_payload(self):
        """The room roster — one entry per LIVE connection with its trusted (session-derived) user + the
        block its caret is in + a stable color. The frontend renders avatars + per-block highlights."""
        now = time.time()
        users = []
        for c in list(self.conns)[:MAX_AWARENESS]:
            if not c.alive:
                continue
            users.append({
                "conn": c.id,
                "user": {"id": c.user_id, "name": c.user.get("name") or "",
                         "email": c.user.get("email") or "", "avatar": c.user.get("avatar") or ""},
                "block": c.block,
                "color": _color_for(c.user_id or c.id),
                # WRITING vs VIEWING — two different facts, reported separately.
                # `can_write` is a permission (may this person edit at all); `writing` is an activity
                # (did they change the document in the last few seconds). A read-only viewer is
                # can_write:false forever; an editor who is only reading is can_write:true,
                # writing:false. Collapsing them would put the "typing" treatment on someone who has
                # not touched the keyboard, which is what made the old ring meaningless.
                "can_write": not c.read_only,
                "writing": (not c.read_only) and (now - (c.wrote_at or 0.0) <= WRITING_DECAY_SEC),
            })
        return {"t": "presence", "users": users}


class RoomManager:
    def __init__(self):
        self.rooms = {}                # (workspace_id, page_id) -> Room
        self._create_lock = asyncio.Lock()

    def _key(self, workspace_id, page_id):
        return (workspace_id, page_id)

    async def ensure(self, workspace_id, page_id, db_name, seed_blocks, locked=False):
        """Get the live room, or create + seed one. `seed_blocks`/`locked` are used only on birth (the
        live Doc is authoritative once a room exists)."""
        key = self._key(workspace_id, page_id)
        room = self.rooms.get(key)
        if room is not None:
            self._reuse(room)                        # cancel a pending grace-eviction — this room lives on
            return room
        async with self._create_lock:
            room = self.rooms.get(key)               # re-check inside the lock (another join raced us)
            if room is not None:
                self._reuse(room)
                return room
            room = Room(workspace_id, page_id, db_name, locked=locked)
            room.seed(seed_blocks)
            self.rooms[key] = room
            await self._evict_if_needed()
            return room

    async def _evict_if_needed(self):
        """LRU-cap: when over the room cap, retire the least-recently-active EMPTY rooms (never evict a
        room that still has editors)."""
        if len(self.rooms) <= MAX_ROOMS:
            return
        idle = sorted((r for r in self.rooms.values() if not r.conns),
                      key=lambda r: r.last_activity)
        for room in idle:
            if len(self.rooms) <= MAX_ROOMS:
                break
            await self._retire(room, final_snapshot=True)

    def _reuse(self, room):
        """A joiner (re)entered a live room → keep it: cancel any pending grace-eviction, bump activity."""
        room.last_activity = time.monotonic()
        if room._retire_task and not room._retire_task.done():
            room._retire_task.cancel()
        room._retire_task = None

    async def _retire(self, room, final_snapshot=False):
        key = self._key(room.workspace_id, room.page_id)
        if final_snapshot and room.dirty:
            await materialize(room)
        if room._snap_task and not room._snap_task.done():
            room._snap_task.cancel()
        if room._retire_task and not room._retire_task.done():
            room._retire_task.cancel()
        self.rooms.pop(key, None)

    def set_page_readonly(self, page_id, readonly):
        """Immediately flip any LIVE room for this page to read-only (or writable) — called when the owner
        changes the page's sharing/lock so connected editors can't keep writing a now-view-only/locked page
        before they reload. Just a bool write (GIL-atomic); the async frame handler already rejects inbound
        `update` frames when room.locked. Safe to call from a sync request handler (no event-loop hop)."""
        try:
            for room in list(self.rooms.values()):
                if room.page_id == page_id:
                    room.locked = bool(readonly)
        except Exception:                                # pragma: no cover
            pass

    async def broadcast(self, room, payload, exclude=None):
        for c in list(room.conns):
            if c is exclude or not c.alive:
                continue
            await c.enqueue(payload)

    async def leave(self, room, conn):
        room.conns.discard(conn)
        conn.alive = False
        room.last_activity = time.monotonic()
        if room.conns:
            await self.broadcast(room, room.presence_payload())
            return
        # last leaver → materialize NOW (data safety) but keep the room for a grace window so a transient
        # reconnect reuses the SAME CRDT lineage; drop it only if still empty after the grace.
        if room.dirty:
            await materialize(room)
        if room._retire_task and not room._retire_task.done():
            room._retire_task.cancel()
        room._retire_task = asyncio.create_task(self._retire_after_grace(room))

    async def _retire_after_grace(self, room):
        try:
            await asyncio.sleep(EVICT_GRACE_SEC)
            if room.conns:                           # someone rejoined during the grace → keep the room
                return
            await self._retire(room, final_snapshot=True)
        except asyncio.CancelledError:               # pragma: no cover — a rejoin cancelled the eviction
            pass


manager = RoomManager()


# ── the seed read (blocking DB) — runs in a threadpool with the caller's workspace context ──────────
def load_seed(page_id):
    """Read the page's persisted blocks + lock flag under the ACTIVE workspace context (the WS handler
    binds it before calling this in a threadpool). Returns (blocks, locked, ok, collab_enabled), where
    collab_enabled = the page's owner turned on collaborative editing (public + collab + not locked) —
    the room only runs for a "can edit" page; a private / view-only / locked page is not co-editable."""
    try:
        pg = pages_store.get_page(page_id)           # _can_see enforced here (returns None if hidden/gone)
        if pg is None:
            return ([], False, False, False)
        vis = pg.get("visibility")
        # CAN THIS PAGE BE CO-EDITED? Unchanged — public + collab + unlocked, and it is what decides
        # whether a connection may send `update` frames at all.
        collab_enabled = (vis == "public") and bool(pg.get("collab")) and not bool(pg.get("locked"))
        # MAY THIS CALLER BE IN THE ROOM AT ALL? A separate, weaker question, and the one that was
        # missing. `get_page` has already enforced `_can_see`, so reaching this line means the caller
        # is allowed to read the whole page — naming them in the roster exposes nothing new. Without
        # this the socket was refused outright on a view-only page, which is why a reader's avatar
        # never appeared: there was no room for them to be in.
        can_edit = bool(pg.get("can_edit")) and not bool(pg.get("locked"))
        return (pg.get("blocks") or [], bool(pg.get("locked")), True, collab_enabled, can_edit)
    except Exception as e:                            # pragma: no cover
        print("[pages.collab] load_seed failed:", e)
        return ([], False, False, False)


# ── debounced materialize (Doc → block array → save_blocks) ──────────────────────────────────────────
def _persist(room, blocks):
    """Blocking DB write; runs in a threadpool. `target=` pins the workspace DB explicitly and system=True
    bypasses the per-user _can_see/locked gate (the ROOM already gated every joiner — same trust as the
    meeting-transcript finalize at server.py). rev=None → skip OCC, still increment rev so the non-collab
    getPage path stays monotonic. normalize_blocks (inside save_blocks) sanitizes the block shapes."""
    try:
        pages_store.save_blocks(room.page_id, blocks, rev=None, target=room.db_name, system=True)
    except Exception as e:                            # pragma: no cover
        print("[pages.collab] materialize save failed:", e)


async def materialize(room):
    """Snapshot the live Doc to page_blocks. Idempotent (no-op when not dirty)."""
    if not room.dirty:
        return
    room.dirty = False
    room._dirty_since = None
    blocks = room.blocks()
    if not blocks:
        return
    try:
        await to_thread.run_sync(lambda: _persist(room, blocks))
    except Exception as e:                            # pragma: no cover
        print("[pages.collab] materialize dispatch failed:", e)


def mark_dirty(room):
    """Flag an edit + ensure the debounce loop is running. Called on every applied client update."""
    now = time.monotonic()
    room.dirty = True
    room._last_edit = now
    room.last_activity = now
    if room._dirty_since is None:
        room._dirty_since = now
    if room._snap_task is None or room._snap_task.done():
        room._snap_task = asyncio.create_task(_snapshot_loop(room))


async def _snapshot_loop(room):
    """Poll while dirty; materialize on IDLE (no edit for SNAP_IDLE) OR HARD-MAX (dirty for SNAP_MAX). One
    task per dirty session — it exits when materialize clears the dirty flag. Not cancelled per-edit, so
    the hard-max still fires under continuous typing (a per-edit reschedule would starve it)."""
    try:
        poll = max(0.2, SNAP_IDLE_SEC / 2)
        while room.dirty:
            await asyncio.sleep(poll)
            if not room.dirty:
                break
            now = time.monotonic()
            idle = (now - room._last_edit) >= SNAP_IDLE_SEC
            hard = room._dirty_since is not None and (now - room._dirty_since) >= SNAP_MAX_SEC
            if idle or hard:
                await materialize(room)
    except asyncio.CancelledError:                    # pragma: no cover
        pass
    finally:
        room._snap_task = None


def available():
    """True when the CRDT backend is importable (PAGES_COLLAB can actually run)."""
    return _HAVE_CRDT
