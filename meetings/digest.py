"""meetings/digest.py — the periodic "since you were away" rollup.

WHY A DIGEST EXISTS AT ALL
--------------------------
Per-event notifications are correct for things that need an answer now (an invite, a mention, a
task assigned to you). They are the wrong shape for volume: once a workspace is busy, an inbox of
forty individual rows is read as noise and then ignored, which quietly destroys the value of the
notifications that DID matter. The standard answer is a digest — one row that rolls up what
happened while you were not looking, linking into each area.

THE FOUR RULES THIS FOLLOWS, and why each one is load-bearing
-------------------------------------------------------------
1. ONLY SUMMARISE WHAT THE USER HAS NOT SEEN. A digest that re-reports items the user already read
   trains them to ignore digests. So it counts UNREAD rows only.

2. NEVER SEND AN EMPTY OR NEAR-EMPTY DIGEST. "Nothing happened" is not worth an inbox row, and a
   digest covering ONE unread item is strictly worse than that item's own notification — the user
   now has two rows for one event. `DIGEST_MIN_ITEMS` (default 3) is that floor.

3. NEVER DIGEST WHAT IS STILL ACTIONABLE ON ITS OWN. A pending invite or an unanswered time
   proposal must keep its own row with its own buttons; folding it into a count would strip the
   Accept/Decline it exists for. Those kinds are counted OUT of the digest entirely.

4. IDEMPOTENT PER PERIOD. Keyed on (user, period bucket), so a restart, a second worker or a
   re-tick can never post two digests for the same window.

WHAT IT DOES NOT DO
-------------------
No email and no push — this writes the same in-app inbox row every other notification uses. It also
does not mark anything read: a digest is a summary, not an acknowledgement, and silently clearing
unread state would hide the very items it is pointing at.
"""
from __future__ import annotations

import os
import threading
import time
from datetime import datetime, timezone

# Cadence. Default 24h — the standard rhythm for a "while you were away" summary; a shorter window
# is available for a busy platform but anything under an hour is per-event territory, not digest.
DIGEST_EVERY_SEC = max(3600, int(os.environ.get("DIGEST_EVERY_SEC", str(24 * 3600))))
DIGEST_MIN_ITEMS = max(2, int(os.environ.get("DIGEST_MIN_ITEMS", "3")))
# OFF by default: this is new, it sweeps every workspace and every member, and it has not run
# on a real deployment yet. Turn it on deliberately with DIGEST_ENABLED=1.
DIGEST_ENABLED = os.environ.get("DIGEST_ENABLED", "0") not in ("0", "false", "False", "")
DIGEST_TICK_SEC = max(300, int(os.environ.get("DIGEST_TICK_SEC", "900")))
MAX_WORKSPACES = 2000

# Rule 3: these stay as their own rows. Each carries an action the user still owes an answer to.
ACTIONABLE_KINDS = frozenset({
    "invite", "meeting_invite", "proposal", "time_changed", "meeting_live", "meeting_ready",
    "announcement",          # a platform message is never folded into a count
})

# How a kind rolls up: kind -> (label, where it links)
_ROLLUP = {
    "mention":      ("mentions in Wire", {"section": "livechat"}),
    "signal":       ("new pieces of evidence", {"section": "initiatives"}),
    "decision":     ("proposals waiting on review", {"section": "initiatives"}),
    "task":         ("task updates", {"section": "initiatives"}),
    "act_task":     ("task updates", {"section": "initiatives"}),
    "launch":       ("metric movements", {"section": "initiatives"}),
    "integration":  ("integrations needing attention", {"section": "integrations"}),
    "meeting":      ("meetings captured", {"section": "calendar"}),
    "rsvp":         ("RSVP updates", {"section": "calendar"}),
    "meeting_overtime": ("meetings that ran over", {"section": "calendar"}),
    "proposal_declined": ("declined time proposals", {"section": "calendar"}),
    "ooo_declined": ("out-of-office declines", {"section": "calendar"}),
}

_started = False
_start_lock = threading.Lock()


def _period_bucket(now=None):
    """The idempotency key for this window. Whole periods since the epoch, so every worker agrees."""
    now = now or datetime.now(timezone.utc)
    return int(now.timestamp() // DIGEST_EVERY_SEC)


def build_for_user(rows):
    """Roll unread inbox rows into `stats` for the digest hero. Returns (stats, total) or ([], 0).

    Pure: takes rows, returns the summary. Kept separate from delivery so the rules above are
    testable without a database.
    """
    counts = {}
    for r in rows or []:
        kind = str((r or {}).get("kind") or "")
        if kind in ACTIONABLE_KINDS or kind == "digest":
            continue                        # rule 3, and never digest a digest
        label, link = _ROLLUP.get(kind, (None, None))
        if not label:
            continue                        # an unmapped kind is not invented into a bogus line
        slot = counts.setdefault(label, {"n": 0, "link": link})
        slot["n"] += 1
    if not counts:
        return [], 0
    total = sum(v["n"] for v in counts.values())
    if total < DIGEST_MIN_ITEMS:
        return [], total                    # rule 2
    stats = [{"n": v["n"], "label": label, **(v["link"] or {})}
             for label, v in sorted(counts.items(), key=lambda kv: -kv[1]["n"])]
    if stats:
        stats[0]["accent"] = True
    return stats, total


def _workspaces():
    from auth import db as _adb
    rows = _adb.aq("SELECT id, name, db_name FROM workspaces") or []
    return [(str(r.get("id")), str(r.get("db_name") or ""), str(r.get("name") or ""))
            for r in rows if r.get("id") and r.get("db_name")][:MAX_WORKSPACES]


def tick():
    """One sweep: every workspace, every member, one digest each if they have earned one."""
    from auth import store as astore
    from brain import arcade
    from . import store as mstore

    bucket = _period_bucket()
    made = 0
    for wid, dbname, _wname in _workspaces():
        try:
            members = astore.list_members_with_users(wid) or []
        except Exception as e:                                        # noqa: BLE001
            print(f"[digest] members({wid}) failed: {type(e).__name__}: {e}")
            continue
        for mu in members:
            uid = ((mu or {}).get("user") or {}).get("id")
            if not uid:
                continue
            try:
                rows = arcade.query_on(
                    dbname,
                    "SELECT kind FROM meeting_inbox WHERE user_id = :u AND read = false "
                    "AND (archived IS NULL OR archived = false)",
                    {"u": str(uid)}) or []
                stats, total = build_for_user(rows)
                if not stats:
                    continue
                mstore.notify(
                    str(uid), "digest",
                    title=f"{total} updates since you were away",
                    body="",
                    workspace_id=wid,
                    dedup_key=f"digest:{bucket}",      # rule 4
                    target=dbname,
                    meta={"stats": stats, "total": total, "period_sec": DIGEST_EVERY_SEC})
                made += 1
            except Exception as e:                                    # noqa: BLE001
                print(f"[digest] user {uid}@{wid} failed: {type(e).__name__}: {e}")
    if made:
        print(f"[digest] posted {made} digest(s) for period {bucket}", flush=True)
    return made


def _loop():
    time.sleep(120)                       # let the app settle before the first sweep
    while True:
        try:
            tick()
        except Exception as e:                                        # noqa: BLE001
            print("[digest] tick failed:", e)
        time.sleep(DIGEST_TICK_SEC)


def start():
    """Spawn the digest loop once (idempotent). Called from the server startup hook."""
    global _started
    if not DIGEST_ENABLED:
        print("[digest] disabled (DIGEST_ENABLED=0)")
        return
    with _start_lock:
        if _started:
            return
        _started = True
        threading.Thread(target=_loop, name="inbox-digest", daemon=True).start()
        print(f"[digest] started (window {DIGEST_EVERY_SEC}s, tick {DIGEST_TICK_SEC}s, "
              f"min {DIGEST_MIN_ITEMS} items)")
