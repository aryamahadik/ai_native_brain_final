"""livechat.store — per-workspace Discord-style chat persistence on ArcadeDB.

The workspace IS the "server" (guild). Inside it:
  · lc_categories  — collapsible channel groups
  · lc_channels    — text channels (public, or private = visible only to listed members)
  · lc_rooms       — DM (1:1) and GROUP DM rooms
  · lc_messages    — messages in a channel OR a room (+ threads via thread_id)
  · lc_reactions   — one row per (message, emoji, user)
  · lc_read        — per (user, scope, parent) last-read cursor for unread badges
  · lc_attachments — uploaded-file metadata (bytes live on disk)
  · lc_devices     — per-user E2EE device public keys (opt-in 1:1 DM encryption)
  · lc_emojis      — custom workspace emoji

Workspace-scoped EXACTLY like calevents/products/activity: every read/write targets the ACTIVE
workspace DB via the auth.context contextvar, falling back to global `atmos` when unscoped.

ArcadeDB conventions honored (see CLAUDE.md): NO indexes (scan+sort+limit; UPSERT = DELETE+INSERT);
create = INSERT … CONTENT :doc (whole dict, nested lists/objects persist natively); UPDATE … SET
uses NEUTRAL `:p_*` param names (a placeholder literally `:name`/`:desc`/`:status` misparses /
collides with a keyword); reserved-ish column names avoided (`is_private` not `private`,
`starts`/`ends` style). Message CONTENT is encrypted at rest via livechat.crypto.
"""
import hashlib
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv

from brain import arcade
from . import crypto
from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()

try:
    from auth import context as _ws_context
except Exception:
    _ws_context = None

try:
    import auth.store as _auth_store
except Exception:
    _auth_store = None

_TYPES = ("lc_categories", "lc_channels", "lc_rooms", "lc_messages",
          "lc_reactions", "lc_read", "lc_attachments", "lc_devices", "lc_emojis",
          # lc_hidden: per-user "delete this conversation on MY side" (one row per user+room).
          "lc_hidden",
          # lc_meta: small per-workspace facts. Nothing writes it today — it only holds the
          # legacy 'seeded' marker from when a default channel was auto-created at bootstrap.
          "lc_meta")

_MSG_CAP = 80          # default page size for a channel/room scroll
_LIST_CAP = 5000       # safety cap on scans


# ── context helpers ──────────────────────────────────────────────────────────
def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def active_workspace_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def active_user():
    try:
        return (_ws_context.active_user() if _ws_context else None) or {}
    except Exception:
        return {}


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _seq():
    # microsecond order key — monotonic enough for single-process ordering
    return int(time.time() * 1_000_000)


def _arcade(sql, params, target, kind="query", timeout=20, retries=4):
    """Run one statement against `target` through the shared pooled ArcadeDB client.

    This used to be a hand-rolled `httpx.post` per call — the last per-package copy of the pattern
    the pooling sweep replaced everywhere else (calevents, pages, initiatives, act, meetings,
    products, storage, activity). A bare `httpx.post` builds and discards a whole Client per call,
    and the expensive part is not the socket: constructing the default SSL context parses the
    certifi bundle, which measured 21.5ms of GIL-HOLDING CPU per call on a plaintext loopback URL
    where that context is never used. Livechat pays it ~36 times on a single app entry (the chat
    page is mounted keep-alive for every user regardless of the section they land on), and because
    the cost holds the GIL it also crowds out the ~20 other boot requests running in parallel —
    measured 32-35x worse than pooled at 8-24 concurrent callers.

    brain.arcade brings its own transient-conflict retry with capped full-jitter backoff, so the
    hand-rolled retry loop here is gone rather than nested inside it. `timeout`/`retries` stay in
    the signature so no call site changes; the pooled client owns both now.
    """
    if kind == "command":
        return arcade.command_on(target, sql, params or None)
    return arcade.query_on(target, sql, params or None)


# ── schema ───────────────────────────────────────────────────────────────────
_ready = set()
_lock = threading.Lock()


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        ok = True
        for t in _TYPES:
            try:
                _arcade(f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS", None, target, kind="command")
            except Exception as e:
                ok = False
                print(f"[livechat] ensure_schema {t} failed:", e)
        # only cache success — a transient failure on a brand-new DB is retried on the next call
        # instead of being silently marked done (which would leave a type missing → 500s).
        if ok:
            _ready.add(target)
    return target


def bootstrap(target=None):
    """Provision the lc_* schema on first section load. NO default channels are seeded —
    a brand-new workspace starts with zero channels and an admin creates the first one
    themselves. (The old auto-seeded default channel was a special case the rest of the
    stack had to carry; every channel is now an ordinary admin-created, admin-deletable
    one.) Existing workspaces keep whatever channels they already have — nothing is
    created or deleted here."""
    return ensure_schema(target)


# ── categories ────────────────────────────────────────────────────────────────
def list_categories(target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_categories ORDER BY position ASC LIMIT 500", None, target)
    return [_shape_category(r) for r in rows]


def create_category(data, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT max(position) AS m FROM lc_categories", None, target)
    pos = ((rows[0].get("m") if rows else None) or 0) + 1
    doc = {
        "id": data.get("id") or f"cat_{uuid.uuid4().hex[:12]}",
        "name": (data.get("name") or "New Category").strip()[:100],
        "position": int(data.get("position") if data.get("position") is not None else pos),
        "created_at": _now(),
    }
    _arcade("INSERT INTO lc_categories CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape_category(doc)


def update_category(cid, data, target=None):
    target = ensure_schema(target)
    name = (data.get("name") or "").strip()[:100]
    if name:
        _arcade("UPDATE lc_categories SET name=:p_name WHERE id=:id",
                {"p_name": name, "id": cid}, target, kind="command")
    if data.get("position") is not None:
        _arcade("UPDATE lc_categories SET position=:p_pos WHERE id=:id",
                {"p_pos": int(data["position"]), "id": cid}, target, kind="command")
    rows = _arcade("SELECT FROM lc_categories WHERE id=:id LIMIT 1", {"id": cid}, target)
    return _shape_category(rows[0]) if rows else None


def delete_category(cid, target=None):
    target = ensure_schema(target)
    # orphan its channels into "no category" rather than deleting them
    _arcade("UPDATE lc_channels SET category_id='' WHERE category_id=:id", {"id": cid},
            target, kind="command")
    _arcade("DELETE FROM lc_categories WHERE id=:id", {"id": cid}, target, kind="command")
    return True


def _shape_category(r):
    return {"id": r.get("id"), "name": r.get("name") or "",
            "position": r.get("position") or 0}


# ── channels ──────────────────────────────────────────────────────────────────
def list_channels(user_id=None, is_admin=False, target=None, *, include_hidden=False):
    """All channels the user can see, minus the ones they have hidden ("delete on my side").
    Private channels are visible only to their member_ids (admins see all). Filtered in Python
    (workspace-scale) to avoid list-containment SQL quirks.

    Like list_rooms, this is the SINGLE chokepoint every channel list flows through (bootstrap,
    GET /channels, last_previews, the unread scan), so filtering here removes a hidden channel
    from the whole UI — sidebar row, preview and unread badge alike — without touching
    membership or authz anywhere. `include_hidden` is the escape hatch for a caller that needs
    the true visibility set (nothing needs it yet; it keeps hide out of any future authz path)."""
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_channels WHERE archived=false ORDER BY position ASC LIMIT 2000",
                   None, target)
    hidden = set() if include_hidden else hidden_keys(user_id or active_user().get("id"), target)
    out = []
    for r in rows:
        if r.get("is_private") and not is_admin:
            members = r.get("member_ids") or []
            if user_id not in members:
                continue
        if f"channel:{r.get('id')}" in hidden:
            continue
        out.append(_shape_channel(r))
    return out


def get_channel(cid, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_channels WHERE id=:id LIMIT 1", {"id": cid}, target)
    return _shape_channel(rows[0]) if rows else None


def can_view_channel(cid, user_id, is_admin=False, target=None):
    # SEC (I057): a PRIVATE channel's content is confidential to its member_ids only.
    # Channel MANAGEMENT (create/update/delete) is gated separately by _require_admin() at the
    # route layer, so we deliberately do NOT honor is_admin here on the READ/view path — a
    # non-member admin may manage a private channel but must not read its messages/pins/
    # attachments/files or forward its plaintext. (is_admin is kept in the signature for the
    # existing positional callers and remains meaningful for the channel LIST, list_channels.)
    ch = get_channel(cid, target)
    if not ch:
        return False
    if not ch.get("is_private"):
        return True
    return user_id in (ch.get("member_ids") or [])


def create_channel(data, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT max(position) AS m FROM lc_channels", None, target)
    pos = ((rows[0].get("m") if rows else None) or 0) + 1
    me = active_user()
    name = _slug_channel(data.get("name") or "new-channel")
    doc = {
        "id": data.get("id") or f"chan_{uuid.uuid4().hex[:12]}",
        "kind": data.get("kind") if data.get("kind") in ("text", "announcement") else "text",
        "name": name,
        "topic": (data.get("topic") or "").strip()[:1024],
        "photo": (data.get("photo") or "").strip()[:512],
        "category_id": data.get("category_id") or "",
        "is_private": bool(data.get("is_private")),
        "member_ids": list(dict.fromkeys(data.get("member_ids") or [])),
        "position": int(data.get("position") if data.get("position") is not None else pos),
        "slowmode": int(data.get("slowmode") or 0),
        "archived": False,
        "created_by": me.get("id") or "",
        "created_at": _now(),
        "updated_at": _now(),
        "last_message_at": "",
    }
    # the creator is always a member of a private channel they make
    if doc["is_private"]:
        cid = me.get("id")
        if cid and cid not in doc["member_ids"]:
            doc["member_ids"].append(cid)
    _arcade("INSERT INTO lc_channels CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape_channel(doc)


def update_channel(cid, data, target=None):
    target = ensure_schema(target)
    sets, params = [], {"id": cid}
    if data.get("name"):
        sets.append("name=:p_name"); params["p_name"] = _slug_channel(data["name"])
    if "topic" in data:
        sets.append("topic=:p_topic"); params["p_topic"] = (data.get("topic") or "").strip()[:1024]
    if "photo" in data:
        sets.append("photo=:p_photo"); params["p_photo"] = (data.get("photo") or "").strip()[:512]
    if "category_id" in data:
        sets.append("category_id=:p_cat"); params["p_cat"] = data.get("category_id") or ""
    if "slowmode" in data:
        sets.append("slowmode=:p_slow"); params["p_slow"] = int(data.get("slowmode") or 0)
    if "is_private" in data:
        sets.append("is_private=:p_priv"); params["p_priv"] = bool(data.get("is_private"))
    if "member_ids" in data:
        sets.append("member_ids=:p_mem")
        params["p_mem"] = list(dict.fromkeys(data.get("member_ids") or []))
    if "position" in data:
        sets.append("position=:p_pos"); params["p_pos"] = int(data["position"])
    if "archived" in data:
        sets.append("archived=:p_arch"); params["p_arch"] = bool(data.get("archived"))
    sets.append("updated_at=:p_up"); params["p_up"] = _now()
    _arcade(f"UPDATE lc_channels SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    return get_channel(cid, target)


def delete_channel(cid, target=None):
    target = ensure_schema(target)
    _arcade("DELETE FROM lc_messages WHERE scope='channel' AND parent_id=:id", {"id": cid},
            target, kind="command")
    _arcade("DELETE FROM lc_channels WHERE id=:id", {"id": cid}, target, kind="command")
    return True


def _slug_channel(s):
    s = (s or "").strip().lower()
    out = []
    for ch in s:
        if ch.isalnum():
            out.append(ch)
        elif ch in (" ", "-", "_"):
            out.append("-")
    slug = "".join(out).strip("-")
    while "--" in slug:
        slug = slug.replace("--", "-")
    return (slug or "channel")[:100]


def _shape_channel(r):
    return {
        "id": r.get("id"), "kind": r.get("kind") or "text", "name": r.get("name") or "",
        "topic": r.get("topic") or "", "photo": r.get("photo") or "",
        "category_id": r.get("category_id") or "",
        "is_private": bool(r.get("is_private")), "member_ids": r.get("member_ids") or [],
        "position": r.get("position") or 0, "slowmode": r.get("slowmode") or 0,
        "archived": bool(r.get("archived")), "created_by": r.get("created_by") or "",
        "last_message_at": r.get("last_message_at") or "", "created_at": r.get("created_at") or "",
    }


# ── rooms (DM + group DM) ───────────────────────────────────────────────────────
def _dm_id(a, b):
    pair = "|".join(sorted([str(a), str(b)]))
    return "dm_" + hashlib.sha1(pair.encode()).hexdigest()[:20]


def get_or_create_dm(peer_id, target=None):
    """Open (or create) the 1:1 DM room between the current user and `peer_id`."""
    target = ensure_schema(target)
    me = active_user().get("id")
    if not me or not peer_id or me == peer_id:
        return None
    rid = _dm_id(me, peer_id)
    rows = _arcade("SELECT FROM lc_rooms WHERE id=:id LIMIT 1", {"id": rid}, target)
    if rows:
        return _shape_room(rows[0])
    doc = {
        "id": rid, "kind": "dm", "name": "", "icon": "",
        "member_ids": sorted([me, peer_id]), "owner_id": "",
        "e2ee": False, "created_at": _now(), "updated_at": _now(), "last_message_at": _now(),
    }
    _arcade("INSERT INTO lc_rooms CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape_room(doc)


def create_group(member_ids, name="", target=None, seed_message=None):
    """Create a GROUP DM. The creator is always a member + owner. `seed_message` (optional) is the
    text/forward that triggered the group (Discord's 'forward to multiple people' flow).

    REUSE, NEVER DUPLICATE: a group is identified by its member SET — if a group with exactly
    these people already exists it is returned (and the seed message lands in it) instead of
    minting a second parallel room. This is what makes "new message to the same people" and
    "forward to the same people" land in the one existing conversation."""
    target = ensure_schema(target)
    me = active_user().get("id")
    members = list(dict.fromkeys([me] + [m for m in (member_ids or []) if m and m != me]))
    if len(members) < 2:
        return None
    want = set(members)
    try:
        rows = _arcade("SELECT FROM lc_rooms WHERE kind='group' ORDER BY last_message_at DESC LIMIT 2000",
                       None, target)
    except Exception:
        rows = []
    for r in rows:
        if set(r.get("member_ids") or []) == want:
            room = _shape_room(r)
            # a name supplied for a "new" group names the existing unnamed one (never renames)
            nm = (name or "").strip()[:100]
            if nm and not room.get("name"):
                try:
                    room = update_room(room["id"], {"name": nm}, target) or room
                except Exception:
                    pass
            if seed_message:
                create_message({"scope": "room", "parent_id": room["id"], **seed_message}, target)
            return room
    doc = {
        "id": f"grp_{uuid.uuid4().hex[:14]}", "kind": "group",
        "name": (name or "").strip()[:100], "icon": "",
        "member_ids": members, "owner_id": me, "e2ee": False,
        "created_at": _now(), "updated_at": _now(), "last_message_at": _now(),
    }
    _arcade("INSERT INTO lc_rooms CONTENT :doc", {"doc": doc}, target, kind="command")
    room = _shape_room(doc)
    if seed_message:
        create_message({"scope": "room", "parent_id": room["id"], **seed_message}, target)
    return room


def list_rooms(user_id=None, target=None):
    """All DM/group rooms the user belongs to, newest activity first — minus the ones they have
    hidden ("delete on my side"). This is the SINGLE chokepoint every room list flows through
    (bootstrap, GET /rooms, unread counts, last_previews), so filtering here covers the whole UI
    without touching membership/authz anywhere."""
    target = ensure_schema(target)
    uid = user_id or active_user().get("id")
    rows = _arcade("SELECT FROM lc_rooms ORDER BY last_message_at DESC LIMIT 2000", None, target)
    hidden = hidden_keys(uid, target)
    return [_shape_room(r) for r in rows
            if uid in (r.get("member_ids") or []) and f"room:{r.get('id')}" not in hidden]


def get_room(rid, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_rooms WHERE id=:id LIMIT 1", {"id": rid}, target)
    return _shape_room(rows[0]) if rows else None


def is_room_member(rid, user_id, target=None):
    r = get_room(rid, target)
    return bool(r and user_id in (r.get("member_ids") or []))


def update_room(rid, data, target=None):
    target = ensure_schema(target)
    sets, params = [], {"id": rid}
    if "name" in data:
        sets.append("name=:p_name"); params["p_name"] = (data.get("name") or "").strip()[:100]
    if "icon" in data:
        sets.append("icon=:p_icon"); params["p_icon"] = (data.get("icon") or "")[:512]
    if "member_ids" in data:
        sets.append("member_ids=:p_mem")
        params["p_mem"] = list(dict.fromkeys(data.get("member_ids") or []))
    if "e2ee" in data:
        sets.append("e2ee=:p_e2e"); params["p_e2e"] = bool(data.get("e2ee"))
    sets.append("updated_at=:p_up"); params["p_up"] = _now()
    _arcade(f"UPDATE lc_rooms SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    return get_room(rid, target)


def add_room_members(rid, new_ids, target=None):
    r = get_room(rid, target)
    if not r:
        return None
    members = list(dict.fromkeys((r.get("member_ids") or []) + [i for i in (new_ids or []) if i]))
    return update_room(rid, {"member_ids": members}, target)


def remove_room_member(rid, uid, target=None):
    """Remove one member from a GROUP. Leaving is a membership change, never a destructive one.

    ⚠️ It used to HARD-DELETE the room and EVERY message the moment the last member left. That
    reads fine until you picture the actual case: a 2-person group whose other member already left,
    where "Leave" then wipes your own entire history of it — data loss dressed up as garbage
    collection, and unrecoverable. An empty room is now simply left empty; it is invisible to
    everyone (nobody is a member), it costs a row, and the history survives for an admin/export.
    Deleting a conversation FOR YOURSELF is `hide_conversation`, which is per-user and reversible."""
    r = get_room(rid, target)
    if not r:
        return None
    members = [m for m in (r.get("member_ids") or []) if m != uid]
    return update_room(rid, {"member_ids": members}, target)


# ── per-user conversation DELETE ("delete on my side") ────────────────────────
# One row per (user, conversation), carrying TWO things:
#   · is_hidden   — drop the row from THIS user's conversation list;
#   · cleared_seq — the conversation head at the moment they deleted it. Every per-user read path
#                   below filters `seq > cleared_seq`, so their copy of the history is genuinely
#                   gone, not just tidied out of the sidebar.
# Nothing is ever removed for the other person: deleting a DM for both sides would destroy someone
# else's record of a conversation, which is not ours to do (that is what `remove_room_member` above
# would do, and why this is deliberately not implemented as a leave).
#
# WHAT A NEW MESSAGE DOES — and this is the fix for "I delete it and it comes right back"
# (2026-07-26). The rule used to be "any new message reopens it", for rooms AND channels. In a
# CHANNEL with any traffic that undid the delete within seconds, which made the feature useless and
# is exactly what kept getting reported. The two cases are genuinely different:
#   · DM / group  → a new message REOPENS it (WhatsApp semantics). A person writing to you directly
#                   must never be silently swallowed; the conversation returns EMPTY (the watermark
#                   is never lowered), so it reads as a fresh thread, not an undelete.
#   · CHANNEL     → STAYS DELETED. Nobody wrote to you personally; a channel is a room you chose to
#                   leave, and it is rejoined deliberately, from the browser.
def _hide_id(uid, scope, parent_id):
    return f"{uid}:{scope}:{parent_id}"


def _conversation_head(scope, parent_id, target):
    """Highest seq currently in the conversation — the watermark a delete freezes at. Fail-soft
    to 0 (degrades to a plain hide) so a scan hiccup can never fail the delete itself."""
    try:
        rows = _arcade("SELECT max(seq) AS m FROM lc_messages WHERE scope=:s AND parent_id=:p",
                       {"s": scope, "p": parent_id}, target)
    except Exception:
        return 0
    return int((rows[0].get("m") if rows else 0) or 0)


def hide_conversation(scope, parent_id, user_id=None, target=None):
    target = ensure_schema(target)
    uid = user_id or active_user().get("id")
    if not uid or scope not in ("room", "channel") or not parent_id:
        return None
    hid = _hide_id(uid, scope, parent_id)
    # emulated upsert (DELETE + INSERT CONTENT) — ArcadeDB UPSERT needs a unique index and this
    # project forbids indexes on these tables; same pattern as set_read / register_device.
    # Re-deleting a resurrected conversation simply RAISES the watermark.
    _arcade("DELETE FROM lc_hidden WHERE id=:id", {"id": hid}, target, kind="command")
    doc = {"id": hid, "user_id": uid, "scope": scope, "parent_id": parent_id,
           "hidden_at": _now(),
           # `is_hidden`, never a bare `hidden` — reserved-ish column names misparse in a SET
           # clause here (same reason the channel column is `is_private`).
           "is_hidden": True, "cleared_seq": _conversation_head(scope, parent_id, target)}
    _arcade("INSERT INTO lc_hidden CONTENT :doc", {"doc": doc}, target, kind="command")
    return doc


def hidden_keys(user_id=None, target=None):
    """{'room:<id>', …} this user currently has deleted from their list. Fail-soft (show
    everything) — this sits on the room-list read path, and a hiccup must never take the
    conversation list down. A row whose `is_hidden` is missing is a PRE-WATERMARK row from the
    old hide-only implementation, so it defaults to True (still hidden)."""
    target = ensure_schema(target)
    uid = user_id or active_user().get("id")
    if not uid:
        return set()
    try:
        rows = _arcade("SELECT FROM lc_hidden WHERE user_id=:u LIMIT 5000", {"u": uid}, target)
    except Exception:
        return set()
    return {f"{r.get('scope')}:{r.get('parent_id')}"
            for r in rows if r.get("is_hidden", True)}


def cleared_map(user_id=None, target=None):
    """{'room:<id>': cleared_seq} for every conversation this user has ever deleted — including
    ones a later message brought back, because the watermark OUTLIVES the un-hide. Fail-soft {}."""
    target = ensure_schema(target)
    uid = user_id or active_user().get("id")
    if not uid:
        return {}
    try:
        rows = _arcade("SELECT FROM lc_hidden WHERE user_id=:u LIMIT 5000", {"u": uid}, target)
    except Exception:
        return {}
    return {f"{r.get('scope')}:{r.get('parent_id')}": int(r.get("cleared_seq") or 0) for r in rows}


def cleared_seq_for(scope, parent_id, user_id=None, target=None):
    """The one-conversation form of cleared_map — the hot per-request lookup. 0 = nothing cleared."""
    uid = user_id or active_user().get("id")
    if not uid or not parent_id:
        return 0
    try:
        rows = _arcade("SELECT FROM lc_hidden WHERE id=:id LIMIT 1",
                       {"id": _hide_id(uid, scope, parent_id)}, ensure_schema(target))
    except Exception:
        return 0
    return int(((rows[0].get("cleared_seq") if rows else 0) or 0))


def _cleared_clause(scope, parent_id, user_id, target, params):
    """` AND seq>:cs` (binding :cs into `params`) when this user has cleared the conversation,
    else ''. Every per-user message read path appends it so one person's delete can never leak
    their own removed history back through pins / threads / search / files."""
    if not user_id:
        return ""
    cs = cleared_seq_for(scope, parent_id, user_id, target)
    if cs <= 0:
        return ""
    params["cs"] = cs
    return " AND seq>:cs"


def clear_hidden(scope, parent_id, user_id=None, target=None):
    """Un-hide, returning the user ids that were ACTUALLY re-shown (so the caller can push them a
    room_new). user_id=None un-hides for everyone who had deleted it — the new-message path: a
    message RESURRECTS the conversation rather than being silently swallowed.

    It flips `is_hidden` and deliberately does NOT delete the row: `cleared_seq` must survive, or
    the resurrected conversation would drag the user's deleted history back with it.

    ⚠️ The message path calls this for ROOMS ONLY (see the block comment above `_hide_id`): a
    deleted CHANNEL must not be resurrected by other people's traffic. An explicit
    `clear_hidden(..., user_id=me)` — the Restore action — still works for both scopes."""
    target = ensure_schema(target)
    try:
        if user_id:
            rows = _arcade("SELECT FROM lc_hidden WHERE id=:id LIMIT 1",
                           {"id": _hide_id(user_id, scope, parent_id)}, target)
        else:
            rows = _arcade("SELECT FROM lc_hidden WHERE scope=:s AND parent_id=:p LIMIT 500",
                           {"s": scope, "p": parent_id}, target)
    except Exception:
        return []      # fail-soft: this runs on every room send — never block a message
    # only rows that are actually hidden right now count as "re-shown" — a row kept purely for its
    # watermark must not re-publish a room_new on every single message.
    rows = [r for r in rows if r.get("is_hidden", True)]
    if not rows:
        return []
    ids = [r.get("id") for r in rows if r.get("id")]
    if ids:
        _arcade("UPDATE lc_hidden SET is_hidden=:p_h WHERE id IN :ids",
                {"p_h": False, "ids": ids}, target, kind="command")
    return [r.get("user_id") for r in rows if r.get("user_id")]


def _shape_room(r):
    return {
        "id": r.get("id"), "kind": r.get("kind") or "dm", "name": r.get("name") or "",
        "icon": r.get("icon") or "", "member_ids": r.get("member_ids") or [],
        "owner_id": r.get("owner_id") or "", "e2ee": bool(r.get("e2ee")),
        "last_message_at": r.get("last_message_at") or "", "created_at": r.get("created_at") or "",
    }


def _touch_parent(scope, parent_id, target):
    """Bump last_message_at so DM/room lists sort by recency."""
    try:
        tbl = "lc_rooms" if scope == "room" else "lc_channels"
        _arcade(f"UPDATE {tbl} SET last_message_at=:p_t WHERE id=:id",
                {"p_t": _now(), "id": parent_id}, target, kind="command")
    except Exception:
        pass


# ── messages ──────────────────────────────────────────────────────────────────
def create_message(data, target=None):
    target = ensure_schema(target)
    me = active_user()
    scope = data.get("scope") if data.get("scope") in ("channel", "room") else "channel"
    parent_id = data.get("parent_id") or ""
    kind = data.get("kind") if data.get("kind") in ("text", "gif", "sticker", "system") else "text"
    content_in = (data.get("content") or "")
    e2ee = bool(data.get("e2ee"))
    if e2ee:
        # client-encrypted: store verbatim (server cannot read it), marked so decrypt() skips it
        stored = content_in if content_in.startswith("e2e:") else ("e2e:" + content_in)
    else:
        stored = crypto.encrypt(content_in[:8000])
    doc = {
        "id": data.get("id") or f"msg_{uuid.uuid4().hex[:16]}",
        "scope": scope, "parent_id": parent_id,
        "thread_id": data.get("thread_id") or "",
        "author_id": me.get("id") or data.get("author_id") or "system",
        "author_name": data.get("author_name") or me.get("name") or (
            (me.get("email") or "").split("@")[0] if me.get("email") else "Someone"),
        "author_avatar": data.get("author_avatar") or me.get("avatar") or "",
        "kind": kind,
        "content": stored,
        "e2ee": e2ee,
        "mentions": list(dict.fromkeys(data.get("mentions") or [])),
        "mention_everyone": bool(data.get("mention_everyone")),
        # {id, name, human_id} objects (name + code denormalized so the message shows a premium tag to
        # everyone, even if their initiatives list isn't loaded / the initiative is later renamed).
        # Accepts legacy id-strings too.
        "tagged_initiatives": [
            ({"id": str(x.get("id") or ""), "name": str(x.get("name") or ""), "human_id": str(x.get("human_id") or "")} if isinstance(x, dict)
             else {"id": str(x), "name": "", "human_id": ""})
            for x in (data.get("tagged_initiatives") or []) if x
        ][:8],
        "reply_to": data.get("reply_to") or "",
        "attachments": _norm_attachments(data.get("attachments")),
        "gif": _norm_media(data.get("gif")),
        "sticker": _norm_sticker(data.get("sticker")),
        "embeds": data.get("embeds") if isinstance(data.get("embeds"), list) else [],
        "pinned": False, "edited": False, "deleted": False,
        "created_at": _now(), "updated_at": _now(), "seq": _seq(),
    }
    _arcade("INSERT INTO lc_messages CONTENT :doc", {"doc": doc}, target, kind="command")
    _touch_parent(scope, parent_id, target)
    return _shape_message(doc, {})


def encrypt_plaintext_backfill(target=None, cap=200000):
    """ONE-TIME MIGRATION: encrypt any LEGACY plaintext `lc_messages.content` rows — messages created
    before at-rest encryption was wired (or before a key existed) that still sit in the DB as readable
    raw text. Every new message is already encrypted on write (create_message → crypto.encrypt), so this
    only sweeps the backlog so the DB holds NO readable message text. Skips rows already protected
    (`lc1:`/`e2e:`), no-ops when no key resolves, is idempotent, and never raises. Returns the count
    encrypted."""
    if not crypto._load_key():
        return 0
    try:
        target = ensure_schema(target)
    except Exception:
        return 0
    try:
        rows = _arcade("SELECT id, content FROM lc_messages LIMIT :cap", {"cap": int(cap)}, target) or []
    except Exception as e:                                   # noqa: BLE001
        print("[livechat] encrypt backfill scan failed:", e)
        return 0
    n = 0
    for r in rows:
        c = r.get("content") or ""
        if not isinstance(c, str) or not c or c.startswith(crypto._PREFIX) or c.startswith(crypto._E2E_PREFIX):
            continue
        try:
            enc = crypto.encrypt(c)
            if enc != c:                                    # actually encrypted (not a silent plaintext passthrough)
                _arcade("UPDATE lc_messages SET content=:p_c WHERE id=:id",
                        {"p_c": enc, "id": r.get("id")}, target, kind="command")
                n += 1
        except Exception as e:                              # noqa: BLE001
            print("[livechat] encrypt backfill row failed:", e)
    if n:
        print(f"[livechat] encrypted {n} legacy plaintext message(s) at rest in {target}")
    return n


def list_messages(scope, parent_id, thread_id="", before=None, since=None,
                  limit=_MSG_CAP, target=None, *, user_id=None):
    """`user_id` applies THAT user's "delete on my side" watermark — everything at or below their
    cleared_seq is gone for them and them alone. Omit it (the default) for an unscoped read."""
    target = ensure_schema(target)
    limit = max(1, min(int(limit or _MSG_CAP), 200))
    params = {"s": scope, "p": parent_id, "t": thread_id or ""}
    where = "scope=:s AND parent_id=:p AND thread_id=:t"
    cs = cleared_seq_for(scope, parent_id, user_id, target) if user_id else 0
    if cs > 0:
        where += " AND seq>:cs"
        params["cs"] = cs
    if since is not None:
        params["c"] = int(since)
        rows = _arcade(
            f"SELECT FROM lc_messages WHERE {where} AND seq>:c ORDER BY seq ASC LIMIT {limit}",
            params, target)
    elif before is not None:
        params["c"] = int(before)
        rows = _arcade(
            f"SELECT FROM lc_messages WHERE {where} AND seq<:c ORDER BY seq DESC LIMIT {limit}",
            params, target)
        rows = list(reversed(rows))
    else:
        rows = _arcade(
            f"SELECT FROM lc_messages WHERE {where} ORDER BY seq DESC LIMIT {limit}", params, target)
        rows = list(reversed(rows))
    reactions = _reactions_for([r.get("id") for r in rows], target)
    msgs = [_shape_message(r, reactions) for r in rows]
    # LIVE NAME + AVATAR. Both are snapshotted into the message at send time, so scrolling back
    # through history showed whatever name and avatar each person had on the day they typed — a
    # rename in Settings changed nothing you had already said. The frontend prefers the live roster
    # where it has one (MessageItem), but the roster only covers CURRENT members and not every
    # surface, so resolving here fixes the payload itself, once, for every consumer.
    try:
        from auth import avatars as _av
        _av.refresh_flat(msgs, "author_id", "author_avatar", name_key="author_name")
    except Exception as _e:                                           # noqa: BLE001
        print("[livechat] identity refresh skipped:", _e)
    return msgs


def get_message(mid, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_messages WHERE id=:id LIMIT 1", {"id": mid}, target)
    if not rows:
        return None
    return _shape_message(rows[0], _reactions_for([mid], target))


def edit_message(mid, content, mentions=None, target=None):
    target = ensure_schema(target)
    row = _raw_message(mid, target)
    if not row:
        return None
    stored = row.get("content") if row.get("e2ee") else crypto.encrypt((content or "")[:8000])
    if row.get("e2ee"):
        stored = (content if content.startswith("e2e:") else "e2e:" + content)
    _arcade("UPDATE lc_messages SET content=:p_c, mentions=:p_m, edited=true, updated_at=:p_up "
            "WHERE id=:id",
            {"p_c": stored, "p_m": list(dict.fromkeys(mentions or [])), "p_up": _now(), "id": mid},
            target, kind="command")
    return get_message(mid, target)


def delete_message(mid, hard=False, target=None):
    target = ensure_schema(target)
    if hard:
        _arcade("DELETE FROM lc_reactions WHERE message_id=:id", {"id": mid}, target, kind="command")
        _arcade("DELETE FROM lc_messages WHERE id=:id", {"id": mid}, target, kind="command")
        return True
    _arcade("UPDATE lc_messages SET deleted=true, content=:p_c, attachments=[], gif=null, "
            "sticker=null, edited=false, updated_at=:p_up WHERE id=:id",
            {"p_c": "", "p_up": _now(), "id": mid}, target, kind="command")
    return True


def set_pin(mid, pinned, target=None):
    target = ensure_schema(target)
    _arcade("UPDATE lc_messages SET pinned=:p_pin, updated_at=:p_up WHERE id=:id",
            {"p_pin": bool(pinned), "p_up": _now(), "id": mid}, target, kind="command")
    return get_message(mid, target)


def list_pins(scope, parent_id, target=None, *, user_id=None):
    target = ensure_schema(target)
    params = {"s": scope, "p": parent_id}
    extra = _cleared_clause(scope, parent_id, user_id, target, params)
    rows = _arcade("SELECT FROM lc_messages WHERE scope=:s AND parent_id=:p AND pinned=true "
                   f"AND deleted=false{extra} ORDER BY seq DESC LIMIT 200", params, target)
    reactions = _reactions_for([r.get("id") for r in rows], target)
    return [_shape_message(r, reactions) for r in rows]


def thread_summary(scope, parent_id, target=None, *, user_id=None):
    """For each thread root in this channel: reply count + last reply seq."""
    target = ensure_schema(target)
    params = {"s": scope, "p": parent_id}
    extra = _cleared_clause(scope, parent_id, user_id, target, params)
    rows = _arcade("SELECT thread_id, count(*) AS c, max(seq) AS last FROM lc_messages "
                   f"WHERE scope=:s AND parent_id=:p AND thread_id<>'' AND deleted=false{extra} "
                   "GROUP BY thread_id LIMIT 1000", params, target)
    return {r.get("thread_id"): {"count": r.get("c") or 0, "last": r.get("last") or 0}
            for r in rows if r.get("thread_id")}


def search_messages(scope, parent_id, query, limit=50, target=None, *, user_id=None):
    """Scan + decrypt + substring match (content is encrypted at rest, so search is app-side).
    E2EE messages are unsearchable by design (the server can't read them)."""
    target = ensure_schema(target)
    q = (query or "").strip().lower()
    if not q:
        return []
    params = {"s": scope, "p": parent_id}
    extra = _cleared_clause(scope, parent_id, user_id, target, params)
    rows = _arcade("SELECT FROM lc_messages WHERE scope=:s AND parent_id=:p AND deleted=false"
                   f"{extra} ORDER BY seq DESC LIMIT 4000", params, target)
    out, ids = [], []
    for r in rows:
        if r.get("e2ee"):
            continue
        text = crypto.decrypt(r.get("content") or "")
        if q in (text or "").lower():
            ids.append(r.get("id"))
            out.append(r)
        if len(out) >= limit:
            break
    reactions = _reactions_for(ids, target)
    return [_shape_message(r, reactions) for r in out]


def last_previews(user_id=None, is_admin=False, target=None):
    """Latest non-deleted message preview for every conversation the user can see, keyed
    'channel:<id>' / 'room:<id>'. ONE newest-first scan walked in Python (content is encrypted
    at rest, so the preview text must be shaped app-side — never off the raw row)."""
    target = ensure_schema(target)
    visible = set()
    for c in list_channels(user_id, is_admin, target):
        visible.add(("channel", c.get("id")))
    for r in list_rooms(user_id, target):
        visible.add(("room", r.get("id")))
    if not visible:
        return {}
    # a conversation the user deleted and a new message brought back must preview from the NEW
    # message only — never from the history their delete cleared
    cleared = cleared_map(user_id or active_user().get("id"), target)
    rows = _arcade("SELECT FROM lc_messages ORDER BY seq DESC LIMIT 1500", None, target)
    out = {}
    for r in rows:
        pair = (r.get("scope"), r.get("parent_id"))
        key = f"{pair[0]}:{pair[1]}"
        if pair not in visible or key in out or r.get("deleted"):
            continue
        if (r.get("seq") or 0) <= cleared.get(key, 0):
            continue
        m = _shape_message(r, {})  # the same decrypt path as list/search — no raw content leaks
        out[key] = {
            "scope": m.get("scope"), "parent_id": m.get("parent_id"),
            "author_id": m.get("author_id"), "author_name": m.get("author_name"),
            "kind": m.get("kind"), "created_at": m.get("created_at"),
            "seq": m.get("seq") or 0, "text": _preview_text(m),
        }
        if len(out) >= len(visible):
            break
    # quiet conversations can fall outside the newest-1500 window — fetch their latest directly
    # (bounded: one LIMIT-1 query per still-missing conversation that has ever had a message)
    missing = [p for p in visible if f"{p[0]}:{p[1]}" not in out]
    for scope_, pid in missing:
        params = {"p_s": scope_, "p_p": pid}
        cs = cleared.get(f"{scope_}:{pid}", 0)
        extra = ""
        if cs > 0:
            extra = " AND seq>:p_cs"
            params["p_cs"] = cs
        try:
            rows = _arcade("SELECT FROM lc_messages WHERE scope=:p_s AND parent_id=:p_p "
                           f"AND deleted=false{extra} ORDER BY seq DESC LIMIT 1",
                           params, target)
        except Exception:
            rows = []
        if not rows:
            continue
        m = _shape_message(rows[0], {})
        out[f"{scope_}:{pid}"] = {
            "scope": m.get("scope"), "parent_id": m.get("parent_id"),
            "author_id": m.get("author_id"), "author_name": m.get("author_name"),
            "kind": m.get("kind"), "created_at": m.get("created_at"),
            "seq": m.get("seq") or 0, "text": _preview_text(m),
        }
    return out


def _preview_text(m):
    if m.get("e2ee"):
        return "Encrypted message"
    if m.get("gif") or m.get("kind") == "gif":
        return "GIF"
    if m.get("sticker") or m.get("kind") == "sticker":
        # a built-in sticker IS a glyph, so show it — "Sticker" alone is what the sidebar fell
        # back to for years because the glyph was being dropped before it reached the row
        char = ((m.get("sticker") or {}).get("char") or "").strip()
        return f"{char} Sticker" if char else "Sticker"
    if m.get("attachments") and not (m.get("content") or "").strip():
        return (m.get("attachments")[0] or {}).get("filename") or "Attachment"
    return " ".join((m.get("content") or "").split())[:140]


def list_conversation_files(scope, parent_id, limit=120, target=None, *, user_id=None):
    """All attachments ever posted in one conversation, newest first. Attachment metadata lives
    denormalized on the message rows (see create_message), so this is a flatten — no decryption
    needed (content is never touched)."""
    target = ensure_schema(target)
    limit = max(1, min(int(limit or 120), 500))
    params = {"p_s": scope, "p_p": parent_id}
    cs = cleared_seq_for(scope, parent_id, user_id, target) if user_id else 0
    extra = ""
    if cs > 0:
        extra = " AND seq>:p_cs"
        params["p_cs"] = cs
    # attachment-bearing rows only, filtered server-side so the window never misses old files
    rows = _arcade("SELECT FROM lc_messages WHERE scope=:p_s AND parent_id=:p_p AND deleted=false "
                   "AND attachments IS NOT NULL AND attachments.size() > 0 "
                   f"{extra} ORDER BY seq DESC LIMIT 1000", params, target)
    out = []
    for r in rows:
        for a in (r.get("attachments") or []):
            if not isinstance(a, dict):
                continue
            aid = a.get("id") or ""
            out.append({
                "id": aid,
                "filename": a.get("filename") or "file",
                "content_type": a.get("content_type") or "application/octet-stream",
                "size": int(a.get("size") or 0),
                "url": f"/api/livechat/files/{aid}",
                "author_id": r.get("author_id") or "",
                "author_name": r.get("author_name") or "",
                "created_at": r.get("created_at") or "",
                "message_id": r.get("id"),
                "pinned": bool(r.get("pinned")),
            })
            if len(out) >= limit:
                return out
    return out


def _raw_message(mid, target):
    rows = _arcade("SELECT FROM lc_messages WHERE id=:id LIMIT 1", {"id": mid}, target)
    return rows[0] if rows else None


_ATT_URL_RX = re.compile(r"^/api/livechat/files/[A-Za-z0-9_.-]+$")


def _norm_attachments(items):
    out = []
    for a in (items or [])[:10]:
        if not isinstance(a, dict):
            continue
        aid = str(a.get("id") or f"att_{uuid.uuid4().hex[:10]}")[:64]
        # the url is ALWAYS the internal file route — a client-supplied absolute/javascript: url
        # would otherwise be rendered as an <a href> by every viewer (stored XSS / phishing sink)
        url = a.get("url") or ""
        if not _ATT_URL_RX.match(url):
            url = f"/api/livechat/files/{aid}"
        out.append({
            "id": aid,
            "filename": (a.get("filename") or "file")[:200],
            "content_type": (a.get("content_type") or "application/octet-stream")[:100],
            "size": int(a.get("size") or 0),
            "width": int(a.get("width") or 0), "height": int(a.get("height") or 0),
            "url": url[:1024],
            "is_spoiler": bool(a.get("is_spoiler")),
        })
    return out


def _norm_media(m):
    if not isinstance(m, dict) or not m.get("url"):
        return None
    return {
        "url": (m.get("url") or "")[:2048],
        "preview": (m.get("preview") or m.get("url") or "")[:2048],
        "width": int(m.get("width") or 0), "height": int(m.get("height") or 0),
        "name": (m.get("name") or "")[:120], "id": (m.get("id") or "")[:120],
    }


def _norm_sticker(s):
    """A sticker is EITHER a hosted image (`url`) or a BUILT-IN GLYPH (`{id, char}` — see
    frontend/components/livechat/stickers.js, where every shipped sticker is an emoji character
    with no url). _norm_media is url-only (it exists for GIFs, where a url-less object is
    genuinely garbage) so routing stickers through it silently dropped every built-in one and
    persisted an empty message. Stickers therefore normalize here, keeping `char` — which
    _norm_media's shape has no room for — and still accepting a future image pack."""
    if not isinstance(s, dict):
        return None
    sid = str(s.get("id") or "")[:120]
    char = str(s.get("char") or "")[:16]
    url = str(s.get("url") or "")[:2048]
    if not (url or char or sid):
        return None
    return {
        "id": sid, "char": char, "name": str(s.get("name") or "")[:120],
        "pack": str(s.get("pack") or "")[:60],
        "url": url, "preview": str(s.get("preview") or url)[:2048],
        "width": int(s.get("width") or 0), "height": int(s.get("height") or 0),
    }


def _shape_message(r, reactions_map):
    e2ee = bool(r.get("e2ee"))
    raw = r.get("content") or ""
    if r.get("deleted"):
        content = ""
    elif e2ee:
        content = raw[4:] if raw.startswith("e2e:") else raw  # ciphertext for the client to decrypt
    else:
        content = crypto.decrypt(raw)
    rid = r.get("id")
    return {
        "id": rid, "scope": r.get("scope"), "parent_id": r.get("parent_id"),
        "thread_id": r.get("thread_id") or "",
        "author_id": r.get("author_id"), "author_name": r.get("author_name"),
        "author_avatar": r.get("author_avatar") or "",
        "kind": r.get("kind") or "text",
        "content": content, "e2ee": e2ee,
        "mentions": r.get("mentions") or [], "mention_everyone": bool(r.get("mention_everyone")),
        "tagged_initiatives": r.get("tagged_initiatives") or [],
        "reply_to": r.get("reply_to") or "",
        "attachments": r.get("attachments") or [],
        "gif": r.get("gif"), "sticker": r.get("sticker"),
        "embeds": r.get("embeds") or [],
        "pinned": bool(r.get("pinned")), "edited": bool(r.get("edited")),
        "deleted": bool(r.get("deleted")),
        "reactions": (reactions_map or {}).get(rid, []),
        "created_at": r.get("created_at"), "updated_at": r.get("updated_at"),
        "seq": r.get("seq") or 0,
    }


# ── reactions ─────────────────────────────────────────────────────────────────
def add_reaction(mid, emoji, target=None):
    target = ensure_schema(target)
    uid = active_user().get("id")
    if not uid or not emoji:
        return None
    emoji = str(emoji)[:64]
    exists = _arcade("SELECT FROM lc_reactions WHERE message_id=:m AND emoji=:e AND user_id=:u LIMIT 1",
                     {"m": mid, "e": emoji, "u": uid}, target)
    if not exists:
        doc = {"id": f"rx_{uuid.uuid4().hex[:14]}", "message_id": mid, "emoji": emoji,
               "user_id": uid, "created_at": _now()}
        _arcade("INSERT INTO lc_reactions CONTENT :doc", {"doc": doc}, target, kind="command")
    return _reactions_for([mid], target).get(mid, [])


def remove_reaction(mid, emoji, target=None):
    target = ensure_schema(target)
    uid = active_user().get("id")
    _arcade("DELETE FROM lc_reactions WHERE message_id=:m AND emoji=:e AND user_id=:u",
            {"m": mid, "e": str(emoji)[:64], "u": uid}, target, kind="command")
    return _reactions_for([mid], target).get(mid, [])


def _reactions_for(message_ids, target):
    ids = [i for i in (message_ids or []) if i]
    if not ids:
        return {}
    # ArcadeDB supports `field IN :list`
    rows = _arcade("SELECT FROM lc_reactions WHERE message_id IN :ids LIMIT 20000",
                   {"ids": ids}, target)
    agg = {}
    for r in rows:
        m, e, u = r.get("message_id"), r.get("emoji"), r.get("user_id")
        bucket = agg.setdefault(m, {})
        bucket.setdefault(e, []).append(u)
    out = {}
    for m, emap in agg.items():
        out[m] = [{"emoji": e, "users": us, "count": len(us)} for e, us in emap.items()]
    return out


# ── read state / unread badges ─────────────────────────────────────────────────
def _read_id(uid, scope, parent_id):
    return f"{uid}:{scope}:{parent_id}"


def set_read(scope, parent_id, last_seq, target=None):
    target = ensure_schema(target)
    uid = active_user().get("id")
    if not uid:
        return None
    rid = _read_id(uid, scope, parent_id)
    _arcade("DELETE FROM lc_read WHERE id=:id", {"id": rid}, target, kind="command")
    doc = {"id": rid, "user_id": uid, "scope": scope, "parent_id": parent_id,
           "last_seq": int(last_seq or 0), "last_read_at": _now()}
    _arcade("INSERT INTO lc_read CONTENT :doc", {"doc": doc}, target, kind="command")
    return doc


def get_read_map(user_id=None, target=None):
    target = ensure_schema(target)
    uid = user_id or active_user().get("id")
    rows = _arcade("SELECT FROM lc_read WHERE user_id=:u LIMIT 5000", {"u": uid}, target)
    return {f"{r.get('scope')}:{r.get('parent_id')}": int(r.get("last_seq") or 0) for r in rows}


def unread_counts(user_id=None, channel_ids=None, room_ids=None, target=None):
    """For each visible channel/room: {unread, mentions, last_seq}. Computed by comparing the
    user's read cursor to the latest message seq per parent (scan-based; workspace scale)."""
    target = ensure_schema(target)
    uid = user_id or active_user().get("id")
    read = get_read_map(uid, target)
    # a conversation this user deleted starts counting again from the clear point, so an old
    # unread badge can never survive the delete (the shell SUMS these into its nav badge)
    cleared = cleared_map(uid, target)
    out = {}

    def _scan(scope, pid):
        key = f"{scope}:{pid}"
        last_read = max(read.get(key, 0), cleared.get(key, 0))
        rows = _arcade("SELECT seq, mentions, mention_everyone, author_id FROM lc_messages "
                       "WHERE scope=:s AND parent_id=:p AND deleted=false AND seq>:c "
                       "ORDER BY seq ASC LIMIT 500",
                       {"s": scope, "p": pid, "c": last_read}, target)
        unread = 0
        mentions = 0
        last = last_read
        for r in rows:
            if r.get("author_id") == uid:
                last = max(last, r.get("seq") or 0)
                continue
            unread += 1
            if uid in (r.get("mentions") or []) or r.get("mention_everyone"):
                mentions += 1
            last = max(last, r.get("seq") or 0)
        out[key] = {"unread": unread, "mentions": mentions, "last_seq": last}

    for cid in (channel_ids or []):
        _scan("channel", cid)
    for rid in (room_ids or []):
        _scan("room", rid)
    return out


# ── attachments (metadata; bytes on disk) ──────────────────────────────────────
def create_attachment(meta, target=None):
    target = ensure_schema(target)
    doc = {
        "id": meta.get("id") or f"att_{uuid.uuid4().hex[:12]}",
        "message_id": meta.get("message_id") or "",
        "filename": (meta.get("filename") or "file")[:200],
        "content_type": (meta.get("content_type") or "application/octet-stream")[:100],
        "size": int(meta.get("size") or 0),
        "width": int(meta.get("width") or 0), "height": int(meta.get("height") or 0),
        "stored_path": meta.get("stored_path") or "",
        "is_spoiler": bool(meta.get("is_spoiler")),
        "uploaded_by": active_user().get("id") or "",
        "workspace_id": active_workspace_id(),
        "created_at": _now(),
    }
    _arcade("INSERT INTO lc_attachments CONTENT :doc", {"doc": doc}, target, kind="command")
    return doc


def get_attachment(aid, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_attachments WHERE id=:id LIMIT 1", {"id": aid}, target)
    return rows[0] if rows else None


# ── E2EE device public keys ─────────────────────────────────────────────────────
def register_device(device_id, pub_jwk, target=None):
    target = ensure_schema(target)
    uid = active_user().get("id")
    if not uid or not device_id:
        return None
    did = f"{uid}:{device_id}"
    _arcade("DELETE FROM lc_devices WHERE id=:id", {"id": did}, target, kind="command")
    doc = {"id": did, "user_id": uid, "device_id": device_id,
           "pub_jwk": json.dumps(pub_jwk) if not isinstance(pub_jwk, str) else pub_jwk,
           "created_at": _now()}
    _arcade("INSERT INTO lc_devices CONTENT :doc", {"doc": doc}, target, kind="command")
    return {"device_id": device_id}


def get_devices(user_id, target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_devices WHERE user_id=:u LIMIT 50", {"u": user_id}, target)
    out = []
    for r in rows:
        try:
            jwk = json.loads(r.get("pub_jwk")) if isinstance(r.get("pub_jwk"), str) else r.get("pub_jwk")
        except Exception:
            jwk = None
        if jwk:
            out.append({"user_id": r.get("user_id"), "device_id": r.get("device_id"), "pub_jwk": jwk})
    return out


# ── custom emoji ────────────────────────────────────────────────────────────────
def list_emojis(target=None):
    target = ensure_schema(target)
    rows = _arcade("SELECT FROM lc_emojis ORDER BY created_at ASC LIMIT 500", None, target)
    return [{"id": r.get("id"), "name": r.get("name"), "url": r.get("url")} for r in rows]


def create_emoji(name, url, target=None):
    target = ensure_schema(target)
    doc = {"id": f"emj_{uuid.uuid4().hex[:10]}", "name": (name or "")[:60], "url": (url or "")[:1024],
           "created_by": active_user().get("id") or "", "created_at": _now()}
    _arcade("INSERT INTO lc_emojis CONTENT :doc", {"doc": doc}, target, kind="command")
    return {"id": doc["id"], "name": doc["name"], "url": doc["url"]}


# ── workspace roster (reuses auth membership) ────────────────────────────────────
def roster(target=None):
    """The workspace members — the people you can DM / add to channels & groups."""
    wid = active_workspace_id()
    if not wid or not _auth_store:
        return []
    try:
        rows = _auth_store.list_members_with_users(wid)
    except Exception as e:
        print("[livechat] roster failed:", e)
        return []
    out = []
    for mu in rows:
        u = mu.get("user") or {}
        m = mu.get("member") or {}
        out.append({
            "id": u.get("id"), "name": u.get("name") or (u.get("email") or "").split("@")[0],
            "email": u.get("email") or "", "avatar": u.get("avatar") or "",
            "role": m.get("role") or "member", "tag": m.get("tag") or "",
        })
    return out
