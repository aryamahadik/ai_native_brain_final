"""Cooperative cancel registry — a thread-safe map of (scope, thread_id) → threading.Event so the STOP
button (which aborts the client request) can ALSO stop the server-side research loop and its worker threads.

The frontend STOP aborts the HTTP request; the server detects the disconnect (or an explicit cancel)
and SETS this Event. The deep-research wave loop + every subagent check it at each search/read/round
and bail out fast, run a partial synthesis from what they have, and emit {done}. Both triggers (explicit
Stop and a raw disconnect) set the SAME Event for one thread_id, so either path kills the run.

Isolation: the registry key is namespaced by `scope` (pass the caller's workspace_id / user_id) so a
client-supplied thread_id from one tenant can never address another tenant's slot. Callers that pass no
scope share a single unscoped namespace (backward compatible). Slots are TTL-evicted so a crashed/leaked
turn can never hold an Event forever, and a hard cap bounds the map against unbounded growth.
"""
import threading
import time

_LOCK = threading.Lock()
_EVENTS = {}       # (scope, thread_id) -> (threading.Event, last_touch_epoch)
_TTL_SEC = 3600    # evict a slot untouched for this long — a run is bounded to ~minutes (DEEP_BUDGET_SEC),
                   # so this only reclaims leaked slots from crashed turns, never a live run.
_MAX_SLOTS = 4096  # hard cap — belt-and-suspenders against unbounded growth if clear() is ever skipped.


def _key(scope, tid):
    return (scope, tid)


def _evict_stale_locked(now):
    """Drop slots not touched within _TTL_SEC, then enforce the hard size cap (oldest first).
    Caller MUST hold _LOCK."""
    stale = [k for k, (_ev, ts) in _EVENTS.items() if now - ts > _TTL_SEC]
    for k in stale:
        _EVENTS.pop(k, None)
    if len(_EVENTS) > _MAX_SLOTS:
        oldest = sorted(_EVENTS.items(), key=lambda kv: kv[1][1])[:len(_EVENTS) - _MAX_SLOTS]
        for k, _slot in oldest:
            _EVENTS.pop(k, None)


def register(tid, scope=None):
    """Get (creating if needed) the cancel Event for a turn. An anonymous turn (no thread_id) gets a
    private Event — still cancelable in-process, just not addressable by a later cancel() call.

    `scope` namespaces the slot (pass the caller's workspace_id / user_id) so one tenant's thread_id
    cannot collide with or address another tenant's run; defaults to None (single unscoped namespace)."""
    if not tid:
        return threading.Event()
    now = time.time()
    key = _key(scope, tid)
    with _LOCK:
        _evict_stale_locked(now)
        slot = _EVENTS.get(key)
        if slot is None:
            ev = threading.Event()
        else:
            ev = slot[0]
            ev.clear()        # reuse the slot for a fresh turn on the same thread
        _EVENTS[key] = (ev, now)
        return ev


def cancel(tid, scope=None):
    """Signal the turn for this (scope, thread) to stop."""
    with _LOCK:
        slot = _EVENTS.get(_key(scope, tid))
    if slot:
        slot[0].set()


def is_set(tid, scope=None):
    with _LOCK:
        slot = _EVENTS.get(_key(scope, tid))
    return bool(slot and slot[0].is_set())


def clear(tid, scope=None):
    """Drop the slot once a turn fully finishes (success or cancel)."""
    if not tid:
        return
    with _LOCK:
        _EVENTS.pop(_key(scope, tid), None)
