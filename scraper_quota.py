"""scraper_quota — per-tenant rolling-window scrape quota (runs / pages / estimated $).

WHY THIS EXISTS
    Today a single workspace can start scrapes without bound. The only guards are
    `_ratelimit_heavy("scrape", …)`, which is an IN-MEMORY per-process burst limiter that resets on
    every deploy, and `SCRAPE_MAX_CONCURRENT`, which caps how many run AT ONCE and says nothing about
    how many run in a day. With P9 concurrency landing that becomes both a resource problem (each run
    is a real Chrome plus model spend) and a compliance one — the volume of third-party personal data
    one tenant can pull down per day is currently unlimited and unmeasured.

    This is a QUOTA, not a rate limit and not billing. `billing.record_usage(owner, ws, "scrape", 1)`
    already meters scrapes for invoicing; it does not refuse one. This module refuses.

THE THREE FUNCTIONS
    check(workspace_id)                  -> (ok, reason, state)   BEFORE a scrape starts
    record(workspace_id, pages, items, usd) -> bool                when one finishes
    usage(workspace_id)                  -> dict                   for display

WHERE THE ROWS LIVE (and why that is the isolation property)
    One `scrape_quota_usage` document per completed run, in the WORKSPACE'S OWN database — resolved
    exactly the way `activity/store.py` does it (`auth.context.active_db()`, falling back to the
    global `atmos` when unscoped), with an explicit `db=` override for the paths that run outside a
    request context. Isolation is therefore enforced TWICE and independently:

      1. the database boundary (§0x — ws_<slug> is a different ArcadeDB database entirely), and
      2. `WHERE workspace_id = :p_ws` on every read, so two tenants that share a database (the
         unscoped/global fallback, or a future consolidation) still cannot see each other's usage.

    (2) is not redundant with (1). The record path runs from `_webscrape_reconcile`, which fires from
    a poll that may be executing in ANOTHER workspace's request context and from `_webscrape_restore`
    at startup with no context at all — so the caller passes the OWNING workspace explicitly and the
    row is filtered by it. A workspace id is never inferred from whoever happened to trigger the read.

FAIL OPEN, LOUDLY — AND ON A CLOCK
    Every database touch is wrapped. A quota layer that refuses scrapes because ArcadeDB hiccuped is
    strictly worse than no quota layer, so any error yields "allowed" — but it is ALWAYS printed and
    the returned state carries `degraded: True`, so a permanently-broken quota is visible rather than
    silently absent. This is the same direction §0ca contract C10 takes: a missing measurement and a
    measured zero must never render as the same thing.

    ⚠️ SLOWNESS IS NOT AN ERROR, so catching exceptions is NOT enough — and MEASURED, this was a real
    hole. `check()` sits on the `/api/webscrape/start` REQUEST path, and its two database calls
    inherit `brain.arcade`'s own budgets: `ensure_schema` is a MUTATION, so it gets
    `HTTP_TIMEOUT_WRITE = 600s` (sized for a bulk stage-reset DELETE at 500k rows), retried up to
    ARCADE_CONFLICT_RETRIES = 6 times; the read gets HTTP_TIMEOUT = 30s x 3. A hung — as opposed to
    refused — ArcadeDB would therefore hold a scrape start open for MINUTES while the exception
    handler below never fires. That is precisely the nested-budget defect class CLAUDE.md §0ba/§0bb/
    §0bc records five times ("whenever two limits govern one operation, assert the nesting"), so this
    module carries its OWN wall-clock deadline (`SCRAPER_QUOTA_TIMEOUT_SEC`, default 5s) that is
    strictly smaller than every budget underneath it, and treats expiry exactly like an error: allow,
    log, mark degraded. The abandoned worker is a daemon thread — as `_drive_with_watchdog` already
    documents, a Python thread cannot be killed, but the work it is still doing is one bounded SELECT
    or one idempotent INSERT, so completing late is harmless.

⚠️ ARCADEDB TRAPS THIS CODE IS WRITTEN AROUND (all re-verified against the live server, see below)
    · NO INDEX on this type, ever (§0h: a composite index on signal_clean returned 3,127 against a
      ground truth of 15,872). Reads are a bounded scan+filter; `record()` prunes so it stays small.
    · UPSERT requires a unique index, which we therefore cannot have → per-run idempotency is
      DELETE-by-run_id then INSERT (§0t).
    · Reserved words misparse as SET column names. MEASURED on ArcadeDB 26.5.1 during this build:
      `SET id=:p_id, desc=:desc` → HTTP 500 "mismatched input ','" and a column literally named
      `before` → the same 500. So the trap is REAL and this module uses neutral `:p_*` params for
      every binding and avoids reserved column names. (Two other cases CLAUDE.md §0z/§0ab list did
      NOT reproduce on this build — `:name` in a multi-SET and a column named `ok` both returned 200
      — but nothing here depends on that, and a trap that is version-dependent is a trap.)

KNOBS
    SCRAPER_QUOTA_ENABLED   1     0 disables enforcement entirely (check() always allows).
    SCRAPER_QUOTA_WINDOW_H  24    rolling window, hours.
    SCRAPER_QUOTA_RUNS      20    scrapes started per window.       0 = unlimited
    SCRAPER_QUOTA_PAGES     2000  pages fetched per window.         0 = unlimited
    SCRAPER_QUOTA_USD       5.0   estimated model spend per window. 0 = unlimited
    SCRAPER_QUOTA_USAGE_TTL 10    seconds to cache usage() for display (check() is never cached).
    SCRAPER_QUOTA_SCAN_CAP  20000 defensive row cap on the window scan.
    SCRAPER_QUOTA_TIMEOUT_SEC 5   hard wall-clock ceiling on this module's own db work.
"""
import os
import time
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

from brain import arcade          # pooled keep-alive client — NEVER a bare httpx.post (§0as)

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent / ".env")
except Exception:                                                     # noqa: BLE001
    pass

try:
    from auth import context as _ws_context
except Exception:                                                     # noqa: BLE001
    _ws_context = None


ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
_TYPE = "scrape_quota_usage"


def _int_env(key, default):
    try:
        return max(0, int(float(os.environ.get(key, default))))
    except (TypeError, ValueError):
        return int(default)


def _float_env(key, default):
    try:
        return max(0.0, float(os.environ.get(key, default)))
    except (TypeError, ValueError):
        return float(default)


def enabled():
    return os.environ.get("SCRAPER_QUOTA_ENABLED", "1") != "0"


def window_hours():
    # A zero/absent window would make every row instantly stale and the quota unenforceable, so the
    # floor is 1 hour. Read per call so a knob change lands without a restart (matches the rest of
    # the scraper's env handling).
    return max(1, _int_env("SCRAPER_QUOTA_WINDOW_H", 24))


def limits():
    """The three ceilings. 0 means unlimited — for each metric independently."""
    return {
        "runs": _int_env("SCRAPER_QUOTA_RUNS", 20),
        "pages": _int_env("SCRAPER_QUOTA_PAGES", 2000),
        "usd": _float_env("SCRAPER_QUOTA_USD", 5.0),
    }


# ── db plumbing ──────────────────────────────────────────────────────────────
def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:                                                 # noqa: BLE001
        return None


def _target(db=None):
    """Which database to read/write. An explicit `db` always wins — the record path runs outside the
    owning workspace's request context and must not resolve through the contextvar."""
    return db or _active_db() or ARCADE_DB


class _Timeout(RuntimeError):
    """This module's own deadline expired. Handled exactly like a database error — fail open."""


def _deadline():
    try:
        return max(0.5, float(os.environ.get("SCRAPER_QUOTA_TIMEOUT_SEC", "5")))
    except (TypeError, ValueError):
        return 5.0


def _with_deadline(fn, label, mult=1.0):
    """Run `fn()` under THIS module's wall clock, not `brain.arcade`'s.

    See the module header: arcade's own budgets (600s write timeout x 6 retries) are sized for the
    batch pipeline and are wildly larger than anything that belongs on a request path, so a HUNG
    database would sail straight past the `except` blocks below. Expiry is raised as `_Timeout` and
    every caller treats it as "allow, log, degraded".

    ⚠️ The worker resolves NOTHING from context — the target db is computed by the caller and passed
    in — because a bare thread inherits no contextvars and would otherwise silently fall back to the
    global `atmos` (the §0ah / §0aj cross-workspace trap)."""
    box = {}

    def _run():
        try:
            box["v"] = fn()
        except BaseException as e:                                    # noqa: BLE001
            box["e"] = e

    limit = _deadline() * max(1.0, float(mult))
    t = threading.Thread(target=_run, daemon=True, name=f"scrape-quota-{label}")
    t.start()
    t.join(limit)
    if t.is_alive():
        raise _Timeout(f"{label} exceeded this module's {limit:.1f}s deadline")
    if "e" in box:
        raise box["e"]
    return box.get("v")


_ready = set()
_ready_lock = threading.Lock()


def ensure_schema(target):
    """Create the document type on first use for THIS target db. Tracked per-db (a set, not a single
    flag) because one process serves many workspaces and each has its own database — the §0x
    per-target pattern `memory/store.py` had to be corrected to.

    ⚠️ Deliberately NO index (§0h). Reads scan and filter; `record()` prunes to keep that cheap."""
    if target in _ready:
        return True
    with _ready_lock:
        if target in _ready:
            return True
        try:
            arcade.command_on(target, f"CREATE DOCUMENT TYPE {_TYPE} IF NOT EXISTS")
            _ready.add(target)
            return True
        except Exception as e:                                        # noqa: BLE001
            # NOT cached on failure — a transient must be retried on the next call, never latched as
            # "done" (the §0ad `store.ensure_schema` bug: caching a partial provision made a
            # first-open failure permanent).
            print(f"[scrape-quota] ensure_schema failed on {target}: {e}")
            return False


# ── reading the window ───────────────────────────────────────────────────────
def _now():
    return time.time()


def _rows(workspace_id, target, now=None):
    """Every usage row for THIS workspace inside the rolling window, oldest first.

    Raises on a database error — callers convert that into fail-open. Returns
    ``(rows, capped)``; `capped` is True when the defensive scan cap was reached, in which case the
    totals are a LOWER BOUND (§0h: a bounded read must never present its cap as a total)."""
    now = _now() if now is None else now
    cut = now - window_hours() * 3600
    cap = max(100, _int_env("SCRAPER_QUOTA_SCAN_CAP", 20000))
    rows = arcade.query_on(
        target,
        f"SELECT workspace_id, at_epoch, pages, items, usd, run_id, ts FROM {_TYPE} "
        "WHERE workspace_id = :p_ws AND at_epoch >= :p_cut ORDER BY at_epoch LIMIT :p_lim",
        {"p_ws": str(workspace_id), "p_cut": cut, "p_lim": cap},
        row_limit=cap,
    )
    rows = [r for r in (rows or []) if isinstance(r, dict)]
    return rows, len(rows) >= cap


def _ensure_and_read(workspace_id, target, now):
    """The whole database half of a read, as one unit — so ONE deadline covers both round-trips
    rather than each getting its own and the pair silently costing twice the budget."""
    if not ensure_schema(target):
        raise RuntimeError(f"schema unavailable on {target}")
    return _rows(workspace_id, target, now)


def _num(v, default=0.0):
    """A row value as a number. ⚠️ `isinstance(True, int)` is True in Python, so bool is rejected
    explicitly — a stray `"pages": true` must not be counted as 1 page of measured usage."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return default
    try:
        f = float(v)
    except (TypeError, ValueError, OverflowError):
        return default
    if f != f or f in (float("inf"), float("-inf")):                  # NaN / ±inf
        return default
    return max(0.0, f)


def _totals(rows):
    return {
        "runs": len(rows),
        "pages": int(sum(_num(r.get("pages")) for r in rows)),
        "items": int(sum(_num(r.get("items")) for r in rows)),
        "usd": round(sum(_num(r.get("usd")) for r in rows), 6),
    }


def _reset_epoch(rows, metric, limit, now):
    """When this metric next drops BELOW its limit, as an epoch second — or None if it already is.

    A rolling window does not reset at a fixed hour: a row written at t stops counting at
    t + window. So walk the rows OLDEST FIRST, retiring them one at a time, and return the expiry of
    the row that brings the remaining total under the limit. For `runs` each row is worth 1; for
    pages/usd a single large run can hold the gate on its own, which this handles naturally."""
    if not limit:
        return None
    span = window_hours() * 3600
    remaining = _totals(rows)[metric]
    if remaining < limit:
        return None
    for r in rows:                                                    # already ordered oldest first
        remaining -= 1 if metric == "runs" else _num(r.get(metric))
        expiry = _num(r.get("at_epoch"), default=now) + span
        if remaining < limit:
            return expiry
    return _num(rows[-1].get("at_epoch"), default=now) + span if rows else None


# ── human phrasing ───────────────────────────────────────────────────────────
def _in_about(seconds):
    """"in about 3 hours" — deliberately coarse. This is read by a person in a chat message, and a
    rolling window's exact second is both unhelpable and slightly wrong the moment it is printed."""
    seconds = max(0, int(seconds))
    if seconds < 90:
        return "in about a minute"
    mins = round(seconds / 60)
    if mins < 60:
        return f"in about {mins} minute{'s' if mins != 1 else ''}"
    hours = seconds / 3600.0
    if hours < 1.5:
        return "in about an hour"
    if hours < 24:
        return f"in about {round(hours)} hours"
    days = round(hours / 24)
    return f"in about {days} day{'s' if days != 1 else ''}"


def _clock(epoch):
    try:
        return datetime.fromtimestamp(epoch, timezone.utc).strftime("%H:%M UTC on %-d %b")
    except Exception:                                                 # noqa: BLE001
        return "later"


def _window_phrase():
    h = window_hours()
    if h == 24:
        return "24 hours"
    if h == 1:
        return "hour"
    return f"{h} hours"


def _reason(metric, used, limit, reset_at, now):
    """A plain sentence, not an error code — this is rendered verbatim into a chat reply."""
    when = ""
    if reset_at:
        when = f" More becomes available {_in_about(reset_at - now)} (around {_clock(reset_at)})."
        if metric == "runs":
            when = (f" The next one is available {_in_about(reset_at - now)} "
                    f"(around {_clock(reset_at)}).")
    win = _window_phrase()
    lead = "in the last " + win if win != "hour" else "in the last hour"
    if metric == "runs":
        return (f"This workspace has already run {used} of its {limit} allowed web scrapes {lead}, "
                f"so I can't start another one right now.{when}")
    if metric == "pages":
        return (f"This workspace has scraped {used:,} pages {lead}, which is its {limit:,}-page "
                f"limit, so I can't start another scrape right now.{when}")
    return (f"This workspace has spent about ${used:,.2f} on scrape extraction {lead}, which is its "
            f"${limit:,.2f} limit, so I can't start another scrape right now.{when}")


# ── usage() display cache ────────────────────────────────────────────────────
# `/api/webscrape/status` is polled roughly every 2s per open panel per live run, so an uncached
# usage() would put an unindexed scan on that hot path. check() NEVER reads this — enforcement must
# see the truth, and a 10s-stale allowance is how a workspace slips one extra run through.
_usage_cache = {}
_usage_lock = threading.Lock()


def _usage_ttl():
    return _int_env("SCRAPER_QUOTA_USAGE_TTL", 10)


def _cache_drop(key):
    with _usage_lock:
        _usage_cache.pop(key, None)


# ── the three public functions ───────────────────────────────────────────────
def _state(workspace_id, rows, capped, now, degraded=False):
    lim = limits()
    tot = _totals(rows)
    win = window_hours()
    out = {
        "workspace_id": str(workspace_id or ""),
        "window_hours": win,
        "enabled": enabled(),
        "degraded": bool(degraded),
        "capped": bool(capped),
        "used": tot,
        "limits": lim,
        "remaining": {
            "runs": None if not lim["runs"] else max(0, lim["runs"] - tot["runs"]),
            "pages": None if not lim["pages"] else max(0, lim["pages"] - tot["pages"]),
            "usd": None if not lim["usd"] else round(max(0.0, lim["usd"] - tot["usd"]), 6),
        },
        "reset_at": None,
        "reset_at_iso": None,
        "blocked_by": None,
    }
    # `oldest_expires_at` is when the window next moves at all — useful for a countdown even while
    # the workspace is comfortably under every limit.
    if rows:
        oldest = _num(rows[0].get("at_epoch"), default=now) + win * 3600
        out["oldest_expires_at"] = oldest
        out["oldest_expires_at_iso"] = datetime.fromtimestamp(oldest, timezone.utc).isoformat()
    return out


def check(workspace_id, db=None, now=None):
    """May this workspace start a scrape? → ``(ok, reason, state)``.

    `reason` is "" when allowed and a complete user-facing sentence when not. Called BEFORE the run
    exists, so the pending scrape is not counted: the 21st start is refused when 20 are already on
    the clock.

    Fails OPEN on any database error (ok=True, `state["degraded"]`), and always logs."""
    now = _now() if now is None else now
    wid = str(workspace_id or "")
    if not enabled():
        return True, "", _state(wid, [], False, now)
    if not wid:
        # Unattributable — an unscoped/dev call. Refusing here would break the AUTH_REQUIRED=0
        # escape hatch and every local run, and there is no tenant to protect.
        return True, "", _state(wid, [], False, now)
    target = _target(db)
    try:
        rows, capped = _with_deadline(lambda: _ensure_and_read(wid, target, now), "check")
    except Exception as e:                                            # noqa: BLE001
        print(f"[scrape-quota] check degraded (ALLOWING the scrape) for {wid} on {target}: {e}")
        return True, "", _state(wid, [], False, now, degraded=True)

    st = _state(wid, rows, capped, now)
    lim, tot = st["limits"], st["used"]
    # Deterministic order so the same over-quota state always names the same reason. runs first: it
    # is the limit a person understands without being told what the others mean.
    for metric in ("runs", "pages", "usd"):
        ceiling = lim[metric]
        if ceiling and tot[metric] >= ceiling:
            reset_at = _reset_epoch(rows, metric, ceiling, now)
            st["blocked_by"] = metric
            st["reset_at"] = reset_at
            st["reset_at_iso"] = (datetime.fromtimestamp(reset_at, timezone.utc).isoformat()
                                  if reset_at else None)
            return False, _reason(metric, tot[metric], ceiling, reset_at, now), st
    return True, "", st


def record(workspace_id, pages=0, items=0, usd=0.0, run_id=None, db=None, now=None):
    """Book one COMPLETED scrape against the workspace's window. Returns True when the row landed.

    Idempotent per `run_id`: DELETE-then-INSERT, because ArcadeDB's UPSERT needs a unique index and
    this type deliberately has none (§0h/§0t). That matters — `_webscrape_reconcile` is re-entrant
    (a poll, a start-time pre-guard, and startup restore can all reconcile the same finished job),
    and a quota that double-counts is one that locks a tenant out of work they never did.

    Never raises."""
    now = _now() if now is None else now
    wid = str(workspace_id or "")
    if not wid:
        return False
    target = _target(db)
    rid = str(run_id or uuid.uuid4())

    def _write():
        if not ensure_schema(target):
            raise RuntimeError(f"schema unavailable on {target}")
        # DELETE first — this is the upsert. Scoped by workspace_id too so a colliding run id from
        # another tenant (they are only unique per process) can never delete this one's history.
        arcade.command_on(target,
                          f"DELETE FROM {_TYPE} WHERE workspace_id = :p_ws AND run_id = :p_run",
                          {"p_ws": wid, "p_run": rid})
        arcade.command_on(
            target,
            f"INSERT INTO {_TYPE} SET id = :p_id, workspace_id = :p_ws, run_id = :p_run, "
            "ts = :p_ts, at_epoch = :p_at, pages = :p_pages, items = :p_items, usd = :p_usd",
            {"p_id": str(uuid.uuid4()), "p_ws": wid, "p_run": rid,
             "p_ts": datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"),
             "p_at": float(now),
             "p_pages": int(max(0, _num(pages))),
             "p_items": int(max(0, _num(items))),
             "p_usd": round(_num(usd), 6)})
        return True

    try:
        # 3x check()'s budget, deliberately: a lost WRITE loses that run's usage permanently — the
        # scrape has already happened and nothing re-attempts the booking — whereas a lost READ only
        # fails open once and self-corrects on the next call. Still bounded, because record() is
        # reached from `_webscrape_reconcile`, which runs on the polled status route.
        ok = _with_deadline(_write, "record", mult=3.0)
        _cache_drop((target, wid))
        _prune(target, wid, now)
        return bool(ok)
    except Exception as e:                                            # noqa: BLE001
        print(f"[scrape-quota] record failed for {wid} on {target} (run {rid}): {e}")
        return False


def _prune(target, workspace_id, now):
    """Drop rows well past the window. This type carries no index, so every read is a scan — pruning
    is what keeps that scan trivially small rather than a slow leak that grows forever.

    Kept for 2x the window, not 1x, so a widened SCRAPER_QUOTA_WINDOW_H does not instantly discard
    history it would have counted. Best-effort: a failed prune costs disk, never correctness — and
    it is under the same deadline as everything else here, because a DELETE inherits arcade's 600s
    write timeout and this runs on the polled status route."""
    try:
        keep = now - window_hours() * 3600 * 2
        _with_deadline(lambda: arcade.command_on(
            target, f"DELETE FROM {_TYPE} WHERE workspace_id = :p_ws AND at_epoch < :p_cut",
            {"p_ws": str(workspace_id), "p_cut": keep}), "prune")
    except Exception as e:                                            # noqa: BLE001
        print(f"[scrape-quota] prune skipped for {workspace_id} on {target}: {e}")


def usage(workspace_id, db=None, now=None, fresh=False):
    """The workspace's current window usage, for DISPLAY. Never raises; degrades to a zeroed state
    with `degraded: True` rather than reporting a fabricated zero as a measurement.

    Short-TTL cached (see `_usage_cache`) because this rides the polled status endpoint. Pass
    `fresh=True` to bypass. `check()` deliberately does not use this path."""
    now = _now() if now is None else now
    wid = str(workspace_id or "")
    if not wid:
        return _state(wid, [], False, now)
    target = _target(db)
    key = (target, wid)
    ttl = _usage_ttl()
    if not fresh and ttl > 0:
        with _usage_lock:
            hit = _usage_cache.get(key)
        if hit and (now - hit[0]) < ttl:
            return hit[1]
    try:
        rows, capped = _with_deadline(lambda: _ensure_and_read(wid, target, now), "usage")
    except Exception as e:                                            # noqa: BLE001
        print(f"[scrape-quota] usage degraded for {wid} on {target}: {e}")
        return _state(wid, [], False, now, degraded=True)
    st = _state(wid, rows, capped, now)
    # Report which limit is currently AT its ceiling, so a caller can show "blocked" without a
    # second round-trip through check().
    lim, tot = st["limits"], st["used"]
    for metric in ("runs", "pages", "usd"):
        if lim[metric] and tot[metric] >= lim[metric]:
            reset_at = _reset_epoch(rows, metric, lim[metric], now)
            st["blocked_by"] = metric
            st["reset_at"] = reset_at
            st["reset_at_iso"] = (datetime.fromtimestamp(reset_at, timezone.utc).isoformat()
                                  if reset_at else None)
            break
    if ttl > 0:
        with _usage_lock:
            if len(_usage_cache) > 256:                               # bounded; one entry per tenant
                _usage_cache.clear()
            _usage_cache[key] = (now, st)
    return st
