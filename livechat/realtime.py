"""livechat.realtime — in-process WebSocket fan-out for live chat.

A single-process connection manager (right for a single-company self-hosted deployment; scaling
to N processes would need a Redis/NATS pub-sub fan-out — noted in LIVECHAT.md). It tracks every
open socket per (workspace, user), delivers per-room/per-user events, and maintains presence.

THREAD BRIDGE: the WebSocket handler runs on the asyncio event loop, but the REST endpoints that
persist messages run in Starlette's threadpool (sync). So writes broadcast via `publish(...)`,
which hops back onto the captured event loop with `run_coroutine_threadsafe`. Each connection has
its own outbound asyncio.Queue + a dedicated writer task, so two coroutines never send to the same
socket concurrently.
"""
import asyncio
import time


class Connection:
    __slots__ = ("ws", "workspace_id", "user", "user_id", "queue", "status", "alive", "id")

    def __init__(self, ws, workspace_id, user):
        self.ws = ws
        self.workspace_id = workspace_id
        self.user = user or {}
        self.user_id = (user or {}).get("id")
        self.queue = asyncio.Queue(maxsize=2000)
        self.status = "online"
        self.alive = True
        self.id = f"{self.user_id}:{int(time.time()*1000)%100000}"

    async def enqueue(self, payload):
        try:
            self.queue.put_nowait(payload)
        except asyncio.QueueFull:
            # slow/stuck client — drop it rather than back up the broadcaster
            self.alive = False


class Manager:
    def __init__(self):
        # workspace_id -> { user_id -> set(Connection) }
        self.conns = {}
        # workspace_id -> { user_id -> status }  (online|idle|dnd)
        self._status = {}

    def register(self, conn):
        self.conns.setdefault(conn.workspace_id, {}).setdefault(conn.user_id, set()).add(conn)
        self._status.setdefault(conn.workspace_id, {})[conn.user_id] = conn.status

    def unregister(self, conn):
        ws = self.conns.get(conn.workspace_id)
        if not ws:
            return
        bucket = ws.get(conn.user_id)
        if bucket:
            bucket.discard(conn)
            if not bucket:
                ws.pop(conn.user_id, None)
                st = self._status.get(conn.workspace_id)
                if st:
                    st.pop(conn.user_id, None)
        if not ws:
            self.conns.pop(conn.workspace_id, None)
            self._status.pop(conn.workspace_id, None)

    def is_user_online(self, workspace_id, user_id):
        return bool(self.conns.get(workspace_id, {}).get(user_id))

    def online_users(self, workspace_id):
        st = self._status.get(workspace_id, {})
        return [{"id": uid, "status": st.get(uid, "online")}
                for uid in self.conns.get(workspace_id, {}).keys()]

    def set_status(self, conn, status):
        if status not in ("online", "idle", "dnd", "offline"):
            status = "online"
        conn.status = status
        self._status.setdefault(conn.workspace_id, {})[conn.user_id] = status

    async def deliver(self, workspace_id, recipients, payload):
        """Enqueue `payload` to recipient users (None = everyone in the workspace)."""
        ws = self.conns.get(workspace_id)
        if not ws:
            return
        if recipients is None:
            targets = list(ws.values())
        else:
            rset = set(recipients)
            targets = [conns for uid, conns in ws.items() if uid in rset]
        for conns in targets:
            for conn in list(conns):
                if conn.alive:
                    await conn.enqueue(payload)


manager = Manager()
_loop = None


def set_loop(loop):
    global _loop
    _loop = loop


def publish(workspace_id, recipients, payload):
    """Thread-safe broadcast entrypoint — callable from sync REST handlers."""
    loop = _loop
    if loop is None or not workspace_id:
        return
    try:
        if loop.is_running():
            asyncio.run_coroutine_threadsafe(
                manager.deliver(workspace_id, recipients, payload), loop)
    except Exception as e:
        print("[livechat.realtime] publish failed:", e)


def presence_payload(workspace_id):
    return {"type": "presence", "users": manager.online_users(workspace_id)}
