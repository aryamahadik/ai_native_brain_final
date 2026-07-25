"""Shared, cheap, throttled STOP check for the write path.

THE PROBLEM
-----------
`/api/brain/stop` did two things: set `brain_status.stop = true`, and SIGTERM the process group.
Neither actually stopped a running stage:

  * the cooperative flag was only consulted BETWEEN STAGES (`run_all`'s loop), and §2.T takes
    ~46 min on the production VPS — so "Stop" appeared to do nothing for the better part of an
    hour;
  * the SIGTERM handler set a module global and returned, so the current stage ran to completion
    anyway. `run_all`'s own comment claimed "a long stage that polls it can bail early" — but no
    stage ever polled it;
  * and the batch-draining added in this work made it worse: a stage now loops internally over
    many batches, none of which checked anything.

THE FIX
-------
One shared flag every long loop can poll cheaply. `check()` returns True once a stop has been
requested, and is safe to call in a hot loop: the DB is consulted at most once per
STOP_POLL_SECONDS, and once a stop is seen the answer is latched (a stop is never un-requested
mid-run).

Stopping mid-stage is SAFE by construction: every stage is watermark-driven and idempotent, so
a partial drain simply leaves `remaining > 0` and the next run picks it up. Nothing is corrupted.
"""
import os
import threading
import time

_POLL_SECONDS = float(os.environ.get("BRAIN_STOP_POLL_SECONDS", "3"))

_stopped = False              # latched: once stopped, always stopped for this process
_last_poll = 0.0
_lock = threading.Lock()
_reason = None


def request_stop(reason="signal"):
    """Latch a stop locally (used by the SIGTERM/SIGINT handler)."""
    global _stopped, _reason
    _stopped = True
    _reason = _reason or reason


def stopped():
    """True if a stop has already been latched — no DB access, safe anywhere."""
    return _stopped


def reason():
    return _reason


def check(force=False):
    """True if a stop was requested. Polls the DB control flag at most every POLL_SECONDS.

    Never raises: if the DB is unreachable we must NOT invent a stop, so errors mean 'keep
    going' — the SIGTERM path still covers a hard stop.
    """
    global _last_poll, _stopped, _reason
    if _stopped:
        return True
    now = time.time()
    if not force and (now - _last_poll) < _POLL_SECONDS:
        return False
    with _lock:
        if _stopped:
            return True
        if not force and (time.time() - _last_poll) < _POLL_SECONDS:
            return False
        _last_poll = time.time()
    try:
        from . import arcade
        rows = arcade.query("SELECT stop FROM brain_status WHERE id = 'current'")
        if rows and rows[0].get("stop"):
            _stopped = True
            _reason = _reason or "requested"
    except Exception:
        pass          # unreachable DB is not a stop
    return _stopped


def reset():
    """Clear the latch — called at the start of a fresh run."""
    global _stopped, _last_poll, _reason
    _stopped = False
    _last_poll = 0.0
    _reason = None
