"""auth/avatars.py — resolve a person's avatar at READ time, from the one place it actually lives.

THE PROBLEM THIS SOLVES
-----------------------
`users.avatar` is the single source of truth (written only by `auth.store.set_avatar`). But almost
every package SNAPSHOTS it at write time: activity events, live-chat messages, page comments and
revisions, initiative owners/reporters/taggers, act tasks and their comments, calendar organizers,
storage uploads. Each has its own near-identical `_owner_fields()` / `_actor_fields()` / `_author()`
helper that copies `avatar` onto the row.

So changing your avatar changed it going FORWARD and nowhere else: every historical row kept
rendering the avatar you had when you wrote it. One person, several faces, depending on how old the
record is.

WHY READ-TIME AND NOT A MIGRATION
---------------------------------
A migration would fix today's rows and be wrong again the next time anyone changes their avatar —
the snapshots would immediately start drifting apart again. Resolving on the way OUT is correct by
construction: whatever `users.avatar` says right now is what every surface shows, forever, and no
write path has to change.

Three partial versions of this already existed (`server._refresh_person_avatars`,
`initiatives.launches._live_owner_avatars`, `storage.api_routes._refresh_uploader_avatars`), each
wired to exactly ONE route and each re-implementing the same batched lookup. This is that lookup,
once, for everyone. `meetings.store` is the one package that got the model right to begin with — it
stores `{id, name}` with no avatar and resolves live — and this makes that approach available
without having to change what anything stores.

CHEAP BY CONSTRUCTION
---------------------
One batched `WHERE id IN [...]` per distinct set of unseen ids, memoized process-wide for
`TTL_SEC`. Avatars change roughly never, so the cache hits essentially always and a payload of a
hundred rows costs zero extra queries. Never raises: if the lookup fails the payload is returned
untouched, still carrying its snapshot, which is exactly the behaviour before this module existed.
"""
from __future__ import annotations

import os
import threading
import time

# Avatar changes are rare and a stale one is cosmetic, so a generous TTL keeps this effectively
# free. Short enough that a user who changes theirs sees it everywhere within the minute.
TTL_SEC = int(os.environ.get("AVATAR_CACHE_TTL", "60"))
# Bound: one entry per user in the workspace, not per row rendered.
MAX_ENTRIES = 5000

_lock = threading.Lock()
# user_id -> (expires_at, {"name": str, "avatar": str}).
# NAME rides along with avatar because it is the SAME bug, the same source of truth (`users`), the
# same batched query and the same call sites — `users.name` is snapshotted onto lc_messages,
# activity_events, page comments, act tasks, initiative owners and calendar organizers exactly like
# the avatar was, so renaming yourself in Settings only changed rows written afterwards. Resolving
# both in one pass means no call site had to change and no extra query is issued.
_cache: dict[str, tuple[float, dict]] = {}

# The keys a person-shaped dict is stored under across the codebase. Used by `refresh_payload`.
PERSON_KEYS = (
    "owner", "reporter", "actor", "author", "assignee", "by", "marked_by", "tagged_by",
    "uploader", "organizer", "created_by", "user", "person", "requested_by", "approver",
)


def _now() -> float:
    return time.time()


def _initials(name):
    """Byte-identical to initiatives/store.py and act/store.py `_initials`, so refreshing a name
    produces exactly the initials that package would have written itself."""
    parts = (name or "?").strip().split()
    s = ((parts[0][:1] if parts else "") + (parts[1][:1] if len(parts) > 1 else "")).upper()
    return s or "?"


def _cached(ids):
    """Split `ids` into {id: avatar} already known and the set still to fetch."""
    known, missing = {}, []
    now = _now()
    with _lock:
        for i in ids:
            hit = _cache.get(i)
            if hit and hit[0] > now:
                known[i] = hit[1]
            else:
                missing.append(i)
    return known, missing


def _store(found: dict):
    exp = _now() + TTL_SEC
    with _lock:
        if len(_cache) > MAX_ENTRIES:
            _cache.clear()          # bounded, and rebuilding is one query
        for k, v in found.items():
            _cache[k] = (exp, v)


def people_for(ids) -> dict:
    """{user_id: {"name": str, "avatar": str}} for the ids that resolve. Unknown ids are absent.

    Never raises — a failed lookup returns what was cached (possibly nothing), and callers then
    leave the payload's own snapshot in place.
    """
    want = {str(i) for i in ids if i}
    if not want:
        return {}
    known, missing = _cached(want)
    if not missing:
        return known
    try:
        from . import db as _db
        # Ids are BOUND, never interpolated. This built an f-string IN-list whose only
        # sanitisation was stripping single quotes — backslashes survived, so a stored id
        # containing one could escape the literal and rewrite this SELECT against the
        # GLOBAL atmos_auth.users table. Mirrors auth/store.get_presence_many, which
        # already binds the same shape correctly.
        ordered = list(missing)
        ph = ", ".join(f":p{i}" for i in range(len(ordered)))
        params = {f"p{i}": str(v) for i, v in enumerate(ordered)}
        rows = _db.aq(f"SELECT id, name, avatar FROM users WHERE id IN [{ph}]", params) or []
        found = {
            str(r.get("id")): {"name": (r.get("name") or ""), "avatar": (r.get("avatar") or "")}
            for r in rows if r.get("id")
        }
        # Cache the MISSES too (as empty), or a deleted user re-queries on every single request.
        for m in missing:
            found.setdefault(str(m), {"name": "", "avatar": ""})
        _store(found)
        known.update(found)
    except Exception as e:                                            # noqa: BLE001
        print(f"[avatars] live lookup failed, using stored snapshots: {type(e).__name__}: {e}")
    return known


def avatars_for(ids) -> dict:
    """{user_id: avatar}. Kept as-is for callers that only want the face (act/store.py resolves a
    few avatars by id directly). Derived from `people_for`, so it shares the one query and cache."""
    return {k: v.get("avatar", "") for k, v in people_for(ids).items()}


def refresh_people(objs, keys=PERSON_KEYS):
    """Rewrite `name` AND `avatar` on every person-shaped dict under `keys`, in place. Returns objs.

    Two passes so the whole payload costs ONE query: collect every id first, resolve them together,
    then write back. Only overwrites when the user actually resolves AND the live value is non-empty
    — an id we cannot find (a free-text owner, a deleted account, a non-user id) keeps whatever the
    row stored, which is strictly better than blanking a name or a face.
    """
    rows = objs if isinstance(objs, (list, tuple)) else [objs]

    def _people(row):
        if not isinstance(row, dict):
            return
        for k in keys:
            v = row.get(k)
            if isinstance(v, dict) and v.get("id"):
                yield v
            elif isinstance(v, list):
                for it in v:
                    if isinstance(it, dict) and it.get("id"):
                        yield it

    ids = {str(p["id"]) for row in rows for p in _people(row)}
    if not ids:
        return objs
    live = people_for(ids)
    if not live:
        return objs
    for row in rows:
        for p in _people(row):
            fresh = live.get(str(p["id"]))
            if not fresh:
                continue
            if fresh.get("avatar"):
                p["avatar"] = fresh["avatar"]
            # Only when the person dict ALREADY carries a name. Adding one where the shape never had
            # it could change a payload some caller keys off, and there is nothing to go stale.
            if fresh.get("name") and "name" in p:
                p["name"] = fresh["name"]
                # `initials` is DERIVED from the name (initiatives._owner_fields, act.owner_fields
                # both snapshot it), so leaving it behind would render the old initials in the
                # no-avatar fallback chip beside the new name. Recompute rather than resolve.
                if "initials" in p:
                    p["initials"] = _initials(fresh["name"])
    return objs


def refresh_flat(rows, id_key, avatar_key=None, name_key=None):
    """The same, for rows that carry a person FLAT (`actor_id` + `actor_name` + `actor_avatar`).

    activity_events and lc_messages both store it this way, so they cannot go through
    `refresh_people`. `avatar_key` stays the second positional argument for the existing callers;
    pass `name_key` to refresh the name column alongside it.
    """
    items = rows if isinstance(rows, (list, tuple)) else [rows]
    ids = {str(r.get(id_key)) for r in items if isinstance(r, dict) and r.get(id_key)}
    if not ids:
        return rows
    live = people_for(ids)
    if not live:
        return rows
    for r in items:
        if not isinstance(r, dict):
            continue
        fresh = live.get(str(r.get(id_key) or ""))
        if not fresh:
            continue
        if avatar_key and fresh.get("avatar"):
            r[avatar_key] = fresh["avatar"]
        if name_key and fresh.get("name"):
            r[name_key] = fresh["name"]
    return rows


def invalidate(user_id=None):
    """Drop the cached name+avatar so a change is visible immediately rather than within TTL_SEC.
    Called by BOTH write paths — auth.store.set_avatar and auth.store.set_name."""
    with _lock:
        if user_id:
            _cache.pop(str(user_id), None)
        else:
            _cache.clear()
