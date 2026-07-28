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
_cache: dict[str, tuple[float, str]] = {}      # user_id -> (expires_at, avatar)

# The keys a person-shaped dict is stored under across the codebase. Used by `refresh_payload`.
PERSON_KEYS = (
    "owner", "reporter", "actor", "author", "assignee", "by", "marked_by", "tagged_by",
    "uploader", "organizer", "created_by", "user", "person", "requested_by", "approver",
)


def _now() -> float:
    return time.time()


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


def avatars_for(ids) -> dict:
    """{user_id: avatar} for the ids that resolve. Missing/unknown ids are simply absent.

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
        lit = ",".join("'" + str(m).replace("'", "") + "'" for m in missing)
        rows = _db.aq(f"SELECT id, avatar FROM users WHERE id IN [{lit}]") or []
        found = {str(r.get("id")): (r.get("avatar") or "") for r in rows if r.get("id")}
        # Cache the MISSES too (as ""), or a deleted user re-queries on every single request.
        for m in missing:
            found.setdefault(str(m), "")
        _store(found)
        known.update(found)
    except Exception as e:                                            # noqa: BLE001
        print(f"[avatars] live lookup failed, using stored snapshots: {type(e).__name__}: {e}")
    return known


def refresh_people(objs, keys=PERSON_KEYS):
    """Rewrite `avatar` on every person-shaped dict found under `keys`, in place. Returns `objs`.

    Two passes so the whole payload costs ONE query: collect every id first, resolve them together,
    then write back. Only overwrites when the user actually resolves — an id we cannot find keeps
    whatever the row stored, which is strictly better than blanking a face.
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
    live = avatars_for(ids)
    if not live:
        return objs
    for row in rows:
        for p in _people(row):
            fresh = live.get(str(p["id"]))
            if fresh:
                p["avatar"] = fresh
    return objs


def refresh_flat(rows, id_key, avatar_key):
    """The same, for rows that carry a person FLAT (`actor_id` + `actor_avatar`) rather than nested.

    activity_events and lc_messages both store it this way, so they cannot go through
    `refresh_people`.
    """
    items = rows if isinstance(rows, (list, tuple)) else [rows]
    ids = {str(r.get(id_key)) for r in items if isinstance(r, dict) and r.get(id_key)}
    if not ids:
        return rows
    live = avatars_for(ids)
    if not live:
        return rows
    for r in items:
        if not isinstance(r, dict):
            continue
        fresh = live.get(str(r.get(id_key) or ""))
        if fresh:
            r[avatar_key] = fresh
    return rows


def invalidate(user_id=None):
    """Drop cached avatars so a change is visible immediately rather than within TTL_SEC.
    Called by the avatar write paths."""
    with _lock:
        if user_id:
            _cache.pop(str(user_id), None)
        else:
            _cache.clear()
