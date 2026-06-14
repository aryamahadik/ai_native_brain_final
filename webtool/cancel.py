"""Cooperative cancel registry — a thread-safe map of thread_id → threading.Event so the STOP button
(which aborts the client request) can ALSO stop the server-side research loop and its worker threads.

The frontend STOP aborts the HTTP request; the server detects the disconnect (or an explicit cancel)
and SETS this Event. The deep-research wave loop + every subagent check it at each search/read/round
and bail out fast, run a partial synthesis from what they have, and emit {done}. Both triggers (explicit
Stop and a raw disconnect) set the SAME Event for one thread_id, so either path kills the run.
"""
import threading

_LOCK = threading.Lock()
_EVENTS = {}      # thread_id -> threading.Event


def register(tid):
    """Get (creating if needed) the cancel Event for a turn. An anonymous turn (no thread_id) gets a
    private Event — still cancelable in-process, just not addressable by a later cancel() call."""
    if not tid:
        return threading.Event()
    with _LOCK:
        ev = _EVENTS.get(tid)
        if ev is None:
            ev = threading.Event()
            _EVENTS[tid] = ev
        else:
            ev.clear()        # reuse the slot for a fresh turn on the same thread
        return ev


def cancel(tid):
    """Signal the turn for this thread to stop."""
    with _LOCK:
        ev = _EVENTS.get(tid)
    if ev:
        ev.set()


def is_set(tid):
    with _LOCK:
        ev = _EVENTS.get(tid)
    return bool(ev and ev.is_set())


def clear(tid):
    """Drop the slot once a turn fully finishes (success or cancel)."""
    if not tid:
        return
    with _LOCK:
        _EVENTS.pop(tid, None)
