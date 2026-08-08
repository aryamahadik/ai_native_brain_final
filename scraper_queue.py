"""THE DURABLE WORK LEDGER — a scrape survives a crash, a restart and a deploy, and is RESUMED
rather than restarted.

⚠️ NO PHASE NUMBER. §0ca records that this rebuild's phase labels collided three ways (`P8` names
three different features, `P9` two, `P10` two) and that the honest fix is to cite a MODULE and a
GATE NAME. So: this is `scraper_queue.py`, gated by `tools/verify_queue.py`.

──────────────────────────────────────────────────────────────────────────────────────────────
THE GAP THIS CLOSES
──────────────────────────────────────────────────────────────────────────────────────────────
Today a run is a detached OS process writing a JSON file. It survives a *server* restart — that is
what `SCRAPE_DETACHED` bought — but nothing survives the run's OWN death. If the child is
SIGKILLed at page 380 of 400, `_webscrape_reconcile` observes a dead pid with no done-file, marks
the job `done`/`stopped`, books the quota, and the remaining 20 pages are simply gone. There is no
queue, no resume, no backpressure, and no record anywhere of what was still owed.

This module is that record. It is a SUPERVISOR-side ledger: the server writes to it, and the crawl
is not modified at all.

──────────────────────────────────────────────────────────────────────────────────────────────
THE COMMIT POINT IS THE CRAWL'S OWN OUTPUT FILE — WHICH IS WHY NOTHING IN THE CRAWL CHANGES
──────────────────────────────────────────────────────────────────────────────────────────────
The naive design gives the crawl a `claim()` / `finish()` pair around each page. That is the
stronger contract and this module exposes it (`claim`, `finish`) — but wiring it is not what makes
durability work here, and it would introduce the classic at-least-once hazard: a process that dies
between "wrote the row" and "marked it done" re-fetches a page it already persisted, and the run
file ends with two rows for one URL.

`ai_web_scraper._write_json_atomic` already solves that, and it solved it for another reason
entirely: it writes a temp file, `fsync`s it and `os.replace`s it after EVERY page, so the live
scrape→KG bridge can never read a half-written array. That makes the output file an ATOMIC,
CRASH-SAFE, PER-PAGE COMMIT LOG. A URL that appears in it is definitively finished and its row is
already durable; a URL that does not appear was definitively not finished. There is no window
between the two.

So the ledger is reconciled FROM the artifacts (`sync_from_artifacts`) rather than by instrumenting
the loop, and "no duplicated output rows" is a property of the derivation, not of hoping a mark
landed. `merge_output` then dedups by URL as a second, independent belt (see below).

⚠️ THE ONE THING ARTIFACTS CANNOT TELL US: a pagination child that was DISCOVERED before the crash
and never fetched. It is in neither file. So `_frontier()` re-derives it from the parent row's own
stored `data.pagination.href`, applying the SAME four rules the crawl applies — `type ==
"next_page"`, the per-root `max_pages` cap, the "a pagination child with no real items ends the
series" quality gate, and `resolve_next_page_url`'s SSRF + same-registrable-domain scope check.
Every one of those is mirrored deliberately; see `_frontier` for what each is guarding.

──────────────────────────────────────────────────────────────────────────────────────────────
THE RESUME CONTRACT
──────────────────────────────────────────────────────────────────────────────────────────────
  1. A resume NEVER re-runs the search and NEVER re-fetches a URL already in the output file.
  2. A resume writes to its OWN part file (`<output>__r2.json`); the canonical output is not
     touched until `merge_output` runs at the terminal state. So the canonical file is written by
     exactly one live process at any moment, and a status poll during a resume still sees the
     pre-crash rows rather than an empty file.
  3. `merge_output` unions canonical + parts in chronological order, deduping by URL, FIRST WINS.
     This is the belt to (1)'s braces: even if a URL somehow reached the child twice, the merged
     output has one row for it.
  4. If there is nothing to resume WITH — no pending seeds, no derivable frontier — `claim_resume`
     returns None and the run finalises exactly as it does today. It never restarts a crawl.
  5. A run gets `SCRAPER_QUEUE_MAX_RUN_ATTEMPTS` processes in total (default 2 → one resume) and a
     URL gets `SCRAPER_QUEUE_MAX_URL_ATTEMPTS` dispatches (default 2 → one retry). The run counter
     is bumped by a guarded `UPDATE … WHERE attempts < ?` BEFORE anything is spawned, so a crash
     between the bump and the spawn costs an attempt rather than looping. Losing an attempt is the
     safe direction; a resume loop is not.

⚠️ **A RESUMED RUN MUST DISABLE THE URL FILTER, AND THE REASON IS NOT PERFORMANCE.**
`ai_web_scraper.main()` hardcodes `use_filters=True`, and rule 3 of `ai_filter_urls` is *"PAGINATION
DUPLICATE: several URLs share the same domain+path differing only by a page param — keep ONLY the
lowest-page one"*. A resume's frontier is by definition the HIGHEST unfetched page of a series, and
the lowest page is the one already in the output file. Left alone, that filter would drop the real
frontier and hand back a page we have already paid for. `claim_resume` therefore returns
`env = {"SCRAPER_AI_FILTER_TIMEOUT": "0"}`, which makes the filter's own `asyncio.wait_for` expire
immediately and take its documented fail-open path (*"keeping the heuristic-filtered URLs"*).
It is a timeout used as an off switch because there is no off switch, the child logs it as a
timeout, and both facts are stated here rather than discovered later.

⚠️ **A RESUMED RUN'S `max_pages` IS DELIBERATELY CONSERVATIVE.** `parent_page_count` lives inside
the crawl and resets with the process, so a frontier URL handed back as a SEED could paginate a
further `max_pages` pages. `claim_resume` therefore hands the child `max(1, max_pages - deepest)`,
where `deepest` is the most pages any single root already produced. That UNDER-fetches a shallow
parent. Under-fetching shows up in the receipt as `remaining > 0`; over-fetching is silent traffic
and silent spend against a ceiling that exists to bound exactly that, and §0ca has three recorded
instances of a limit quietly exceeded by the mechanism meant to be invisible.

──────────────────────────────────────────────────────────────────────────────────────────────
BACKPRESSURE
──────────────────────────────────────────────────────────────────────────────────────────────
An exhausted infinite feed discovers pagination children without bound, and §0ca records that an
OOM on this box does not degrade a crawl — it kills the backend service. So `enqueue` refuses past
`SCRAPER_QUEUE_MAX_PENDING` pending rows and `SCRAPER_QUEUE_MAX_URLS` total rows per run, `claim`
refuses past `SCRAPER_QUEUE_MAX_INFLIGHT`, and `remaining()` is capped at
`SCRAPER_QUEUE_MAX_DISPATCH` so a resume can never hand a child an unbounded argument list. Every
refusal is COUNTED and returned in the receipt — a queue that silently drops work is worse than one
that fills up, because the run still reports success.

──────────────────────────────────────────────────────────────────────────────────────────────
DURABILITY OF THE LEDGER ITSELF
──────────────────────────────────────────────────────────────────────────────────────────────
SQLite, WAL, and `synchronous=FULL` — deliberately NOT the `NORMAL` its sibling `scraper_cache`
chose. That module says outright that "durability of a CACHE is not critical"; this one exists only
for durability, its write volume is a few hundred rows per run, and a lost commit here is a page
crawled twice or a page never crawled at all.

Everything is FAIL-SOFT: a queue fault degrades to today's behaviour (no resume) and is counted in
`stats()["errors"]`. Nothing in this module may ever raise into a scrape.

Knobs: SCRAPER_QUEUE (**0 — default OFF**) · SCRAPER_QUEUE_PATH · SCRAPER_QUEUE_MAX_MB ·
       SCRAPER_QUEUE_TTL_DAYS · SCRAPER_QUEUE_MAX_URL_ATTEMPTS · SCRAPER_QUEUE_MAX_RUN_ATTEMPTS ·
       SCRAPER_QUEUE_MAX_PENDING · SCRAPER_QUEUE_MAX_URLS · SCRAPER_QUEUE_MAX_INFLIGHT ·
       SCRAPER_QUEUE_MAX_DISPATCH
CLI:   python3 -m scraper_queue [--clear] [--purge-old] [--run <id>]
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse

# ── Knobs ─────────────────────────────────────────────────────────────────────────────────────
# DEFAULT OFF. With the flag clear every public entry point below returns its neutral value and
# writes nothing, so the shipped scrape path is byte-identical to today's. `tools/verify_queue.py`
# G1 asserts that rather than asserting it is asserted.
_ENABLED = os.environ.get("SCRAPER_QUEUE", "0") not in ("0", "false", "False", "")
_PATH = os.environ.get(
    "SCRAPER_QUEUE_PATH",
    os.path.expanduser("~/.cache/atmos_kg/scrape_queue/queue.sqlite3"))
_MAX_MB = int(os.environ.get("SCRAPER_QUEUE_MAX_MB", "64"))
_TTL_DAYS = float(os.environ.get("SCRAPER_QUEUE_TTL_DAYS", "14"))

# 2 = one retry. "Return an in-flight URL to pending ONCE" is the requirement; a URL that kills its
# worker twice is a poison URL and terminates as `failed`, with the reason recorded.
MAX_URL_ATTEMPTS = max(1, int(os.environ.get("SCRAPER_QUEUE_MAX_URL_ATTEMPTS", "2")))
# 2 = one resume per run, for the same reason one level up.
MAX_RUN_ATTEMPTS = max(1, int(os.environ.get("SCRAPER_QUEUE_MAX_RUN_ATTEMPTS", "2")))
MAX_PENDING = max(1, int(os.environ.get("SCRAPER_QUEUE_MAX_PENDING", "5000")))
MAX_URLS = max(1, int(os.environ.get("SCRAPER_QUEUE_MAX_URLS", "20000")))
MAX_INFLIGHT = max(1, int(os.environ.get("SCRAPER_QUEUE_MAX_INFLIGHT", "512")))
MAX_DISPATCH = max(1, int(os.environ.get("SCRAPER_QUEUE_MAX_DISPATCH", "2000")))


# The shipped values, captured before anything can rebind them. `_reset_for_tests` restores from
# here rather than leaving whatever the previous test set — a knob that leaks between groups makes
# a later group pass or fail for a reason that is nowhere in its own code, which is the hardest
# kind of green to distrust and the hardest red to read.
_KNOB_DEFAULTS = {}

PENDING, IN_FLIGHT, DONE, FAILED, SKIPPED = "pending", "in_flight", "done", "failed", "skipped"
TERMINAL_URL_STATES = (DONE, FAILED, SKIPPED)
# A run in one of these is finished as far as the ledger is concerned and can never be resumed.
TERMINAL_RUN_STATES = ("done", "stopped", "failed", "crashed", "abandoned")

_conn = None
_lock = threading.RLock()
_stats = {"seeded": 0, "enqueued": 0, "enqueue_refused": 0, "claimed": 0, "claim_refused": 0,
          "finished": 0, "recovered": 0, "poisoned": 0, "resumes": 0, "resume_refused": 0,
          "merged_rows": 0, "merge_duplicates": 0, "errors": 0}


def enabled() -> bool:
    return _ENABLED


def stats() -> dict:
    with _lock:
        return dict(_stats)


def _err():
    with _lock:
        _stats["errors"] += 1


def _bump(k, n=1):
    with _lock:
        _stats[k] = _stats.get(k, 0) + n


# ── Store ─────────────────────────────────────────────────────────────────────────────────────
def _db():
    global _conn
    if _conn is not None:
        return _conn
    with _lock:
        if _conn is None:
            d = os.path.dirname(_PATH)
            if d:
                os.makedirs(d, exist_ok=True)
            c = sqlite3.connect(_PATH, check_same_thread=False, timeout=30)
            c.execute("PRAGMA journal_mode=WAL")
            # FULL, not NORMAL — see the module docstring. This ledger IS the durability.
            c.execute("PRAGMA synchronous=FULL")
            c.execute("PRAGMA foreign_keys=OFF")
            c.execute(
                "CREATE TABLE IF NOT EXISTS runs ("
                " run_id TEXT PRIMARY KEY,"
                " created REAL NOT NULL, updated REAL NOT NULL,"
                " status TEXT NOT NULL,"          # queued|running|done|stopped|failed|crashed|abandoned
                " attempts INTEGER NOT NULL,"     # how many PROCESSES have been given this run
                " output TEXT, query TEXT, workspace TEXT, meta TEXT)")
            c.execute(
                "CREATE TABLE IF NOT EXISTS urls ("
                " run_id TEXT NOT NULL, url TEXT NOT NULL,"
                " state TEXT NOT NULL,"           # pending|in_flight|done|failed|skipped
                " attempts INTEGER NOT NULL,"
                " reason TEXT, parent_url TEXT, domain TEXT,"
                " seq INTEGER NOT NULL,"          # insertion order — the resume's ordering
                " enqueued REAL, claimed REAL, finished REAL, owner TEXT,"
                " PRIMARY KEY (run_id, url))")
            c.execute(
                "CREATE TABLE IF NOT EXISTS parts ("
                " run_id TEXT NOT NULL, seq INTEGER NOT NULL, path TEXT NOT NULL,"
                " created REAL NOT NULL, PRIMARY KEY (run_id, seq))")
            # The ONE index this store has, and it earns its place: every hot read is
            # "this run's rows in insertion order", which is a scan of the whole table without it.
            # (§0h's no-index rule is about ArcadeDB's `signal_clean`, a different store with a
            # measured wrong-count failure; nothing about it applies to a local SQLite ledger.)
            c.execute("CREATE INDEX IF NOT EXISTS urls_run_seq ON urls (run_id, seq)")
            c.commit()
            _conn = c
    return _conn


def _now() -> float:
    return time.time()


def _domain_of(url: str) -> str:
    try:
        return (urlparse(url).netloc or "").lower()
    except Exception:                                                    # noqa: BLE001
        return ""


def _run_row(db, run_id):
    return db.execute("SELECT run_id, status, attempts, output, query, workspace, meta "
                      "FROM runs WHERE run_id = ?", (str(run_id),)).fetchone()


def _touch(db, run_id, status=None):
    if status:
        db.execute("UPDATE runs SET updated = ?, status = ? WHERE run_id = ?",
                   (_now(), status, str(run_id)))
    else:
        db.execute("UPDATE runs SET updated = ? WHERE run_id = ?", (_now(), str(run_id)))


# ── Seeding + enqueue ─────────────────────────────────────────────────────────────────────────
def seed(run_id, urls, *, output="", query="", workspace="", meta=None) -> dict:
    """Register a run and its seed URLs. Idempotent — re-seeding adds only what is new.

    `urls` may legitimately be EMPTY. A start with no prior `/search` hands the child no
    `preflight_urls` and the child searches for itself, so the server never sees that run's seed
    list. That run is registered anyway (so a crash still has a ledger row) and its resume can only
    reach as far as the FRONTIER derivation gets — which is stated in `claim_resume`'s receipt as
    `seeded: 0` rather than quietly looking like a run with nothing left to do.
    """
    if not _ENABLED:
        return {"ok": False, "disabled": True, "added": 0}
    try:
        rid = str(run_id)
        db = _db()
        with _lock:
            if _run_row(db, rid) is None:
                db.execute("INSERT INTO runs (run_id, created, updated, status, attempts, output,"
                           " query, workspace, meta) VALUES (?,?,?,?,?,?,?,?,?)",
                           (rid, _now(), _now(), "running", 1, str(output or ""),
                            str(query or "")[:500], str(workspace or ""),
                            json.dumps(meta or {}, default=str)))
                _bump("seeded")
            db.commit()
        added = refused = 0
        for u in (urls or []):
            r = enqueue(rid, u)
            if r.get("added"):
                added += 1
            elif r.get("refused"):
                refused += 1
        # Once per RUN, not per enqueue: the size check is a stat() and the eviction is a VACUUM,
        # neither of which belongs on the path that records a discovered pagination child.
        _maybe_trim()
        return {"ok": True, "run_id": rid, "added": added, "refused": refused,
                "total": _counts(rid).get("total", 0)}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"ok": False, "added": 0}


def enqueue(run_id, url, *, parent_url=None, state=PENDING, force=False) -> dict:
    """Add ONE URL to a run's queue. IDEMPOTENT: an existing (run_id, url) is never re-added and
    never re-armed — enforced by the PRIMARY KEY rather than by a caller remembering to check.

    Refuses (rather than grows without bound) past MAX_PENDING / MAX_URLS, and SAYS SO.

    ⚠️ `force=True` bypasses those caps, and ONLY `sync_from_artifacts` may use it. Backpressure
    exists to bound NEW WORK; a page the crawl has already fetched is a FACT, and refusing to
    record it would make the resume re-fetch a page we have already paid for — the cap would then
    be causing the exact cost it was added to prevent.
    """
    if not _ENABLED:
        return {"ok": False, "disabled": True, "added": False}
    u = (url or "").strip()
    if not u:
        return {"ok": False, "added": False, "reason": "empty"}
    try:
        rid = str(run_id)
        db = _db()
        with _lock:
            hit = db.execute("SELECT state FROM urls WHERE run_id = ? AND url = ?",
                             (rid, u)).fetchone()
            if hit is not None:
                return {"ok": True, "added": False, "reason": "exists", "state": hit[0]}
            if not force:
                n_total = db.execute("SELECT count(*) FROM urls WHERE run_id = ?",
                                     (rid,)).fetchone()[0]
                n_pend = db.execute("SELECT count(*) FROM urls WHERE run_id = ? AND state = ?",
                                    (rid, PENDING)).fetchone()[0]
                if n_total >= MAX_URLS or n_pend >= MAX_PENDING:
                    why = "max_urls" if n_total >= MAX_URLS else "max_pending"
                    _bump("enqueue_refused")
                    return {"ok": True, "added": False, "refused": True, "reason": why}
            seq = (db.execute("SELECT coalesce(max(seq), 0) FROM urls WHERE run_id = ?",
                              (rid,)).fetchone()[0] or 0) + 1
            db.execute("INSERT INTO urls (run_id, url, state, attempts, reason, parent_url,"
                       " domain, seq, enqueued) VALUES (?,?,?,?,?,?,?,?,?)",
                       (rid, u, state, 0, "", str(parent_url or ""), _domain_of(u), seq, _now()))
            _touch(db, rid)
            db.commit()
        _bump("enqueued")
        return {"ok": True, "added": True, "seq": seq}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"ok": False, "added": False}


# ── The state machine ─────────────────────────────────────────────────────────────────────────
def claim(run_id, url, owner) -> dict:
    """pending → in_flight, attempts += 1. Refuses a URL that is not claimable, and says why.

    A row already in a terminal state, already in flight, or out of attempts is NOT claimed. The
    attempt counter is incremented HERE, on the claim, not on the finish — a process that dies
    never gets to run its finish, and an attempt that is only counted on success is a counter that
    counts nothing during exactly the failure it exists to bound.
    """
    if not _ENABLED:
        return {"ok": False, "disabled": True, "claimed": False}
    try:
        rid, u = str(run_id), (url or "").strip()
        db = _db()
        with _lock:
            row = db.execute("SELECT state, attempts FROM urls WHERE run_id = ? AND url = ?",
                             (rid, u)).fetchone()
            if row is None:
                _bump("claim_refused")
                return {"ok": True, "claimed": False, "reason": "unknown"}
            state, attempts = row[0], int(row[1] or 0)
            if state in TERMINAL_URL_STATES:
                _bump("claim_refused")
                return {"ok": True, "claimed": False, "reason": f"already_{state}"}
            if state == IN_FLIGHT:
                _bump("claim_refused")
                return {"ok": True, "claimed": False, "reason": "in_flight"}
            if attempts >= MAX_URL_ATTEMPTS:
                _bump("claim_refused")
                return {"ok": True, "claimed": False, "reason": "max_attempts"}
            n_inflight = db.execute("SELECT count(*) FROM urls WHERE run_id = ? AND state = ?",
                                    (rid, IN_FLIGHT)).fetchone()[0]
            if n_inflight >= MAX_INFLIGHT:
                _bump("claim_refused")
                return {"ok": True, "claimed": False, "refused": True, "reason": "max_inflight"}
            db.execute("UPDATE urls SET state = ?, attempts = ?, claimed = ?, owner = ?"
                       " WHERE run_id = ? AND url = ?",
                       (IN_FLIGHT, attempts + 1, _now(), str(owner or ""), rid, u))
            _touch(db, rid)
            db.commit()
        _bump("claimed")
        return {"ok": True, "claimed": True, "attempts": attempts + 1}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"ok": False, "claimed": False}


def dispatch(run_id, urls, owner) -> dict:
    """Bulk `claim` — the coarse-grained entry the SUPERVISOR uses when it hands a list of URLs to
    a child process. One process generation = one `owner`, which is what `recover` keys on."""
    out = {"claimed": [], "refused": []}
    for u in (urls or []):
        r = claim(run_id, u, owner)
        (out["claimed"] if r.get("claimed") else out["refused"]).append(u)
    return out


def finish(run_id, url, state=DONE, reason="") -> bool:
    """Move a URL to a terminal state. `state` must be one of done / failed / skipped."""
    if not _ENABLED:
        return False
    if state not in TERMINAL_URL_STATES:
        return False
    try:
        rid, u = str(run_id), (url or "").strip()
        db = _db()
        with _lock:
            db.execute("UPDATE urls SET state = ?, reason = ?, finished = ?"
                       " WHERE run_id = ? AND url = ?",
                       (state, str(reason or "")[:300], _now(), rid, u))
            _touch(db, rid)
            db.commit()
        _bump("finished")
        return True
    except Exception:                                                    # noqa: BLE001
        _err()
        return False


def recover(run_id, exclude_owner=None) -> dict:
    """CRASH RECOVERY. Every in-flight URL whose owner is gone goes back to pending — ONCE.

    "Once" is not a flag, it is the attempt counter: `claim` already incremented it, so a URL that
    has been dispatched MAX_URL_ATTEMPTS times cannot be claimed again and is settled here as
    `failed` with reason `max_attempts` instead. That is what makes a POISON URL — one that kills
    its worker every time — terminate rather than loop, and it is why the counter lives on the
    claim and not on the finish.

    `exclude_owner` protects a LIVE process's rows: recovering those would hand a URL to a second
    child while the first is still fetching it.
    """
    if not _ENABLED:
        return {"ok": False, "disabled": True, "requeued": 0, "poisoned": 0}
    try:
        rid = str(run_id)
        db = _db()
        requeued, poisoned = [], []
        with _lock:
            if exclude_owner:
                rows = db.execute("SELECT url, attempts FROM urls WHERE run_id = ? AND state = ?"
                                  " AND coalesce(owner,'') != ? ORDER BY seq",
                                  (rid, IN_FLIGHT, str(exclude_owner))).fetchall()
            else:
                rows = db.execute("SELECT url, attempts FROM urls WHERE run_id = ? AND state = ?"
                                  " ORDER BY seq", (rid, IN_FLIGHT)).fetchall()
            for u, attempts in rows:
                if int(attempts or 0) >= MAX_URL_ATTEMPTS:
                    db.execute("UPDATE urls SET state = ?, reason = ?, finished = ?"
                               " WHERE run_id = ? AND url = ?",
                               (FAILED, f"max_attempts:{int(attempts or 0)}", _now(), rid, u))
                    poisoned.append(u)
                else:
                    db.execute("UPDATE urls SET state = ?, reason = ?, owner = NULL"
                               " WHERE run_id = ? AND url = ?",
                               (PENDING, "recovered_after_crash", rid, u))
                    requeued.append(u)
            _touch(db, rid)
            db.commit()
        _bump("recovered", len(requeued))
        _bump("poisoned", len(poisoned))
        return {"ok": True, "requeued": len(requeued), "poisoned": len(poisoned),
                "requeued_urls": requeued, "poisoned_urls": poisoned}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"ok": False, "requeued": 0, "poisoned": 0}


def remaining(run_id, limit=None) -> list:
    """The pending URLs, in insertion order, capped at MAX_DISPATCH.

    The cap is backpressure, not tidiness: this list becomes a child process's `preflight_urls`, so
    an uncapped queue would become an unbounded argument list on an 8-core/24GB box.
    """
    if not _ENABLED:
        return []
    try:
        n = min(int(limit or MAX_DISPATCH), MAX_DISPATCH)
        db = _db()
        with _lock:
            rows = db.execute("SELECT url FROM urls WHERE run_id = ? AND state = ?"
                              " ORDER BY seq LIMIT ?", (str(run_id), PENDING, n)).fetchall()
        return [r[0] for r in rows]
    except Exception:                                                    # noqa: BLE001
        _err()
        return []


def _counts(run_id) -> dict:
    try:
        db = _db()
        with _lock:
            rows = db.execute("SELECT state, count(*) FROM urls WHERE run_id = ? GROUP BY state",
                              (str(run_id),)).fetchall()
        out = {s: 0 for s in (PENDING, IN_FLIGHT) + TERMINAL_URL_STATES}
        for s, n in rows:
            out[s] = int(n)
        out["total"] = sum(int(n) for _, n in rows)
        return out
    except Exception:                                                    # noqa: BLE001
        _err()
        return {}


# ── Artifact reconciliation ───────────────────────────────────────────────────────────────────
def _read_rows(path) -> list:
    """The crawl's output file as a list of page rows. A missing/half-written file is [] — it is
    never an error, because a run that crashed before its first page legitimately has none."""
    try:
        p = Path(path)
        if not p.exists():
            return []
        v = json.loads(p.read_text(encoding="utf-8"))
    except Exception:                                                    # noqa: BLE001
        return []
    return [r for r in (v if isinstance(v, list) else []) if isinstance(r, dict) and r.get("url")]


def _registrable(url: str) -> str:
    """The crawl's OWN notion of "site", borrowed rather than re-implemented.

    ⚠️ Imported LAZILY and inside the function: `ai_web_scraper` is a heavy module and may one day
    import this one, and a lazy import is immune to both. If it cannot be imported we fall back to
    bare netloc equality, which is STRICTER (it separates `shop.example.com` from `example.com`) —
    so the failure direction is FEWER frontier URLs, never more. A resume that recovers less is a
    smaller result; a resume that wanders onto another site is the P7b defect.
    """
    try:
        from ai_web_scraper import _registrable_domain      # type: ignore
        return _registrable_domain(url)
    except Exception:                                                    # noqa: BLE001
        return _domain_of(url)


def _resolve_next(parent_url: str, href: str) -> str:
    """Mirror of `resolve_next_page_url`: urljoin, then SSRF gate, then same-site scope.

    ⚠️ BOTH GATES ARE LOAD-BEARING AND FOR DIFFERENT REASONS. The `href` stored in an output row is
    the RAW attribute the page served — it has NOT been through `resolve_next_page_url`, whose
    resolved answer the crawl never persists. So:

      * the SSRF gate stops a hostile page's `rel=next` (a link-local address, an internal name)
        being handed to a child as a SEED. `scrape()` re-checks with `_ssrf_pin`, so this is
        defence in depth — but defence in depth is the point when the input is a scraped page.
      * the SCOPE gate has NO downstream equivalent, and that is why it matters more here than it
        looks. A seed URL is allowed to be any domain by design, so an off-domain `rel=next`
        promoted to a seed would be crawled happily — spending the run's budget on an unrelated
        site and filing its items under this query. That is exactly the P7b failure, arriving
        through the resume path instead of the pagination path.

    If the SSRF guard cannot be imported at all we return "" — FAIL CLOSED. The whole population
    here is attacker-influenced, so "we could not check" must not mean "allow".
    """
    href = (href or "").strip()
    if not href:
        return ""
    try:
        from security.net_guard import SsrfError, assert_public_url
    except Exception:                                                    # noqa: BLE001
        _err()
        return ""
    resolved = href if href.startswith(("http://", "https://")) else urljoin(parent_url, href)
    try:
        assert_public_url(resolved)
    except SsrfError:
        return ""
    except Exception:                                                    # noqa: BLE001
        return ""
    parent_site, site = _registrable(parent_url), _registrable(resolved)
    if parent_site and site and site != parent_site:
        return ""
    return resolved


def _frontier(rows, max_pages=None) -> list:
    """Pagination children that were DISCOVERED but never fetched — the one thing the artifacts
    cannot state directly, since such a URL appears in neither file.

    Re-derived from each row's own stored `data.pagination`, applying the SAME four rules the crawl
    applies, so a resume can never enqueue a page the original run would have refused:

      1. `type == "next_page"` with a link and an href — `load_more` / `infinite_scroll` are
         handled in-page by the exhaust and have no next URL to fetch.
      2. THE QUALITY GATE: a pagination CHILD that produced no real items ends the series. Without
         this a resume would walk into the empty tail the crawl deliberately stopped at.
      3. The per-root `max_pages` cap, counted from the rows themselves.
      4. `_resolve_next`'s SSRF + same-site gates (see there).

    Returns [(next_url, root_url)] in row order, deduped, excluding anything already in the output.
    """
    done = {r["url"] for r in rows}
    pages_by_root = {}
    for r in rows:
        root = r.get("parent_url") or r["url"]
        pages_by_root[root] = pages_by_root.get(root, 0) + 1
    seen, out = set(), []
    for r in rows:
        data = r.get("data") if isinstance(r.get("data"), dict) else {}
        pag = data.get("pagination") if isinstance(data.get("pagination"), dict) else {}
        if pag.get("type") != "next_page" or not pag.get("has_link") or not pag.get("href"):
            continue
        if r.get("parent_url"):
            items = [i for i in (data.get("items") or []) if isinstance(i, dict)]
            real = [i for i in items
                    if i.get("type") in ("review", "article") and i.get("text")]
            if not real:
                continue
        root = r.get("parent_url") or r["url"]
        if isinstance(max_pages, int) and pages_by_root.get(root, 0) >= max_pages:
            continue
        nxt = _resolve_next(r["url"], str(pag.get("href") or ""))
        if not nxt or nxt in done or nxt in seen:
            continue
        seen.add(nxt)
        out.append((nxt, root))
    return out


def sync_from_artifacts(run_id, output_path, status_path=None, max_pages=None) -> dict:
    """Reconcile the ledger against what the run ACTUALLY produced. Idempotent; safe to re-run.

      * every URL in the output file → `done` (creating the row if it was a pagination child the
        ledger never saw);
      * every root the status tracker settled as `blocked` / `failed` with no page of its own →
        `skipped` / `failed`, carrying the tracker's own reason. These are DETERMINATIONS, not
        crashes: the crawl decided, and a resume that retried them would spend budget re-learning
        the same answer. `partial` is not settled here — its pages are in the output file and its
        series may still have a frontier;
      * the derivable frontier → enqueued as `pending`.
    """
    if not _ENABLED:
        return {"ok": False, "disabled": True}
    try:
        rid = str(run_id)
        rows = _read_rows(output_path)
        marked = 0
        for r in rows:
            u = r["url"]
            add = enqueue(rid, u, parent_url=r.get("parent_url"), state=DONE, force=True)
            was_done = (not add.get("added")) and add.get("state") == DONE
            finish(rid, u, DONE, "in_output")
            if not was_done:
                marked += 1                   # NEWLY settled by this pass — not "seen again"
        settled = 0
        if status_path:
            try:
                st = json.loads(Path(status_path).read_text(encoding="utf-8"))
            except Exception:                                            # noqa: BLE001
                st = {}
            done_urls = {r["url"] for r in rows}
            for u, v in ((st.get("urls") or {}) if isinstance(st, dict) else {}).items():
                if not isinstance(v, dict) or u in done_urls:
                    continue
                s = v.get("status")
                if s == "blocked":
                    enqueue(rid, u, state=SKIPPED, force=True)
                    finish(rid, u, SKIPPED, f"blocked:{v.get('block_reason') or 'unknown'}")
                    settled += 1
                elif s == "failed":
                    enqueue(rid, u, state=FAILED, force=True)
                    finish(rid, u, FAILED, "fetch_failed")
                    settled += 1
        added = refused = 0
        for nxt, root in _frontier(rows, max_pages):
            r = enqueue(rid, nxt, parent_url=root)
            if r.get("added"):
                added += 1
            elif r.get("refused"):
                refused += 1
        return {"ok": True, "output_rows": len(rows), "marked_done": marked,
                "settled_from_status": settled, "frontier_added": added,
                "frontier_refused": refused, "counts": _counts(rid)}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"ok": False}


# ── Parts + merge ─────────────────────────────────────────────────────────────────────────────
def part_name(canonical: str, attempt: int) -> str:
    """`…/scrape_ws_x.json` → `…/scrape_ws_x__r2.json`, KEEPING THE DIRECTORY.

    ⚠️ THE DIRECTORY IS THE WHOLE POINT AND IT IS EASY TO GET WRONG. `job["output"]` is normally an
    ABSOLUTE path under `~/.cache/atmos_kg/scrapes/<workspace>/` — per-workspace isolation — and only
    falls back to a bare `scrape_<sid>.json` when that mkdir fails. Every consumer relies on
    `Path(server.py).parent / out` being an absolute-join no-op for the first shape.

    Returning a BARE name for an absolute canonical would break two things at once and neither
    loudly: the child would join it against the REPO ROOT and write the part there — into the tree
    the dev reloader watches (§0ca: a stray `scrape_*` file restarts the server supervising the
    scrape) and OUTSIDE the workspace directory that is the isolation boundary — while
    `merge_output`, looking beside the canonical, would find no part, merge nothing, and report a
    successful finalisation with the resumed pages missing.

    So: absolute in → absolute out; bare in → bare out. `Path.with_name` does exactly that, and both
    shapes then survive the same absolute-join every other reader performs.
    """
    p = Path(str(canonical or "output.json"))
    return str(p.with_name(f"{p.stem}__r{int(attempt)}{p.suffix or '.json'}"))


def add_part(run_id, path) -> bool:
    if not _ENABLED:
        return False
    try:
        rid = str(run_id)
        db = _db()
        with _lock:
            seq = (db.execute("SELECT coalesce(max(seq), 0) FROM parts WHERE run_id = ?",
                              (rid,)).fetchone()[0] or 0) + 1
            db.execute("INSERT OR REPLACE INTO parts (run_id, seq, path, created) VALUES (?,?,?,?)",
                       (rid, seq, str(path), _now()))
            db.commit()
        return True
    except Exception:                                                    # noqa: BLE001
        _err()
        return False


def parts(run_id) -> list:
    if not _ENABLED:
        return []
    try:
        db = _db()
        with _lock:
            rows = db.execute("SELECT path FROM parts WHERE run_id = ? ORDER BY seq",
                              (str(run_id),)).fetchall()
        return [r[0] for r in rows]
    except Exception:                                                    # noqa: BLE001
        _err()
        return []


def merge_output(run_id, canonical_path) -> dict:
    """Union canonical + every part into the canonical file. Deduped by URL, FIRST WINS.

    THIS IS THE GUARANTEE, not the hope. `claim_resume` already ensures a resumed child is never
    handed a URL that is in the output file — but that relies on a filter the child runs and on a
    derivation being right. This does not rely on anything: a URL that somehow reached two children
    produces one row, and the drop is COUNTED and returned so "no duplicates" is an auditable
    number rather than an assurance.

    First-wins keeps chronological order (canonical is the oldest generation) and keeps the row a
    reader may already have seen through the live scrape→KG bridge.

    ⚠️ NO LOCKING AGAINST A LIVE WRITER, deliberately: the canonical file is written by the original
    child and by nothing else, a resumed child writes only its part, and this runs only after the
    supervisor has observed the process dead. If that ever stops being true this needs a lock.
    """
    if not _ENABLED:
        return {"ok": False, "disabled": True}
    try:
        canon = Path(canonical_path)
        part_paths = [canon.parent / p for p in parts(run_id)]
        if not part_paths:
            return {"ok": True, "merged": False, "reason": "no_parts"}
        base = _read_rows(canon)
        merged, seen, dropped = [], set(), 0
        for r in base:
            if r["url"] in seen:
                dropped += 1
                continue
            seen.add(r["url"])
            merged.append(r)
        added = 0
        for pp in part_paths:
            for r in _read_rows(pp):
                if r["url"] in seen:
                    dropped += 1
                    continue
                seen.add(r["url"])
                merged.append(r)
                added += 1
        # Same atomic publish the crawl uses, for the same reason: a reader must never see a
        # half-written array.
        tmp = canon.with_name(f".{canon.name}.{os.getpid()}.merge.tmp")
        with tmp.open("w", encoding="utf-8") as f:
            json.dump(merged, f, indent=2, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, canon)
        _bump("merged_rows", added)
        _bump("merge_duplicates", dropped)
        return {"ok": True, "merged": True, "parts": len(part_paths), "rows_before": len(base),
                "rows_added": added, "rows_after": len(merged), "duplicates_dropped": dropped}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"ok": False, "merged": False}


# ── Resume ────────────────────────────────────────────────────────────────────────────────────
def claim_resume(run_id, *, output_path, status_path=None, canonical_output=None,
                 max_pages=None, limit=None) -> dict | None:
    """Everything a supervisor needs to CONTINUE a crashed run — or None, meaning "finalise it".

    CLAIMS as well as plans, and the order is the point: the run's attempt counter is bumped by a
    guarded `UPDATE … WHERE attempts < ?` BEFORE the URLs are dispatched, so two callers cannot
    both get a plan and a crash between the bump and the spawn costs one attempt instead of
    looping forever.

    Returns None — never a restart — when: the flag is off, the run is unknown, the run already
    reached a terminal state, the attempt budget is spent, or there is simply nothing left to do.
    """
    if not _ENABLED:
        return None
    try:
        rid = str(run_id)
        db = _db()
        row = None
        with _lock:
            row = _run_row(db, rid)
        if row is None:
            _bump("resume_refused")
            return None
        _, status, attempts, stored_out, query, workspace, _meta = row
        if status in TERMINAL_RUN_STATES:
            _bump("resume_refused")
            return None
        canonical = str(canonical_output or stored_out or "output.json")

        # 1. settle what the dead process actually finished, and re-derive its frontier
        sync = sync_from_artifacts(rid, output_path, status_path, max_pages)
        # 2. anything still in flight belonged to the dead process — requeue ONCE, poison the rest
        rec = recover(rid)
        # 3. what is left to do
        urls = remaining(rid, limit)
        if not urls:
            _bump("resume_refused")
            return None
        # 4. claim the attempt BEFORE dispatching anything
        with _lock:
            cur = db.execute("UPDATE runs SET attempts = attempts + 1, updated = ?, status = ?"
                             " WHERE run_id = ? AND attempts < ?",
                             (_now(), "running", rid, MAX_RUN_ATTEMPTS))
            db.commit()
            if not cur.rowcount:
                _bump("resume_refused")
                return None
            new_attempt = int(_run_row(db, rid)[2])
        owner = f"a{new_attempt}"
        disp = dispatch(rid, urls, owner)
        if not disp["claimed"]:
            _bump("resume_refused")
            return None

        # 5. a conservative page budget — see the module docstring on why UNDER-fetching is the
        #    only acceptable direction for a ceiling.
        per_root = {}
        for r in _read_rows(output_path):
            root = r.get("parent_url") or r["url"]
            per_root[root] = per_root.get(root, 0) + 1
        deepest = max(per_root.values()) if per_root else 0
        resume_pages = (max(1, int(max_pages) - deepest) if isinstance(max_pages, int)
                        else max_pages)

        part = part_name(canonical, new_attempt)
        add_part(rid, part)
        _bump("resumes")
        return {
            "run_id": rid, "attempt": new_attempt, "owner": owner,
            "urls": disp["claimed"], "output": part, "canonical": canonical,
            "max_pages": resume_pages, "query": query, "workspace": workspace,
            # ⚠️ THE RESUME REQUIRES THIS. `ai_filter_urls` rule 3 collapses a pagination series to
            # its LOWEST page, which is precisely the page already in the output file — see the
            # module docstring. A timeout is the only off switch the child exposes.
            "env": {"SCRAPER_AI_FILTER_TIMEOUT": "0"},
            "sync": sync, "recovered": rec, "counts": _counts(rid),
            "seeded": sync.get("output_rows", 0),
        }
    except Exception:                                                    # noqa: BLE001
        _err()
        return None


def mark_terminal(run_id, status="done") -> bool:
    """Close a run. A run in a terminal state can never be resumed again — which is what stops a
    STOPPED or a legitimately-finished run from being restarted by a later reconcile."""
    if not _ENABLED:
        return False
    try:
        s = str(status)
        if s not in TERMINAL_RUN_STATES:
            s = "done"
        db = _db()
        with _lock:
            db.execute("UPDATE runs SET status = ?, updated = ? WHERE run_id = ?",
                       (s, _now(), str(run_id)))
            db.commit()
        return True
    except Exception:                                                    # noqa: BLE001
        _err()
        return False


# ── Introspection / maintenance ───────────────────────────────────────────────────────────────
def run_info(run_id) -> dict:
    if not _ENABLED:
        return {"enabled": False}
    try:
        db = _db()
        with _lock:
            row = _run_row(db, str(run_id))
        if row is None:
            return {"known": False}
        return {"known": True, "run_id": row[0], "status": row[1], "attempts": int(row[2] or 0),
                "output": row[3], "query": row[4], "workspace": row[5],
                "counts": _counts(run_id), "parts": parts(run_id),
                "max_run_attempts": MAX_RUN_ATTEMPTS, "max_url_attempts": MAX_URL_ATTEMPTS}
    except Exception:                                                    # noqa: BLE001
        _err()
        return {"known": False}


def purge_old() -> int:
    """Drop runs past the TTL. Returns how many went."""
    try:
        if _TTL_DAYS <= 0 or not os.path.exists(_PATH):
            return 0
        cutoff = _now() - _TTL_DAYS * 86400.0
        db = _db()
        with _lock:
            rows = db.execute("SELECT run_id FROM runs WHERE updated < ?", (cutoff,)).fetchall()
            for (rid,) in rows:
                db.execute("DELETE FROM urls WHERE run_id = ?", (rid,))
                db.execute("DELETE FROM parts WHERE run_id = ?", (rid,))
                db.execute("DELETE FROM runs WHERE run_id = ?", (rid,))
            db.commit()
        return len(rows)
    except Exception:                                                    # noqa: BLE001
        _err()
        return 0


def _maybe_trim():
    """Keep the file under the cap by dropping the OLDEST runs whole.

    A run is the unit — half a run's ledger is worse than none, because a resume would then believe
    pages it never saw. A run still marked `running` is EXCLUDED: evicting a live run's ledger would
    not corrupt anything (a missing ledger means "nothing owed", so the run simply finalises as it
    does today) but it would silently remove the one thing that could have recovered it.
    """
    try:
        if _MAX_MB <= 0 or not os.path.exists(_PATH):
            return
        if os.path.getsize(_PATH) / (1024 * 1024) <= _MAX_MB:
            return
        db = _db()
        with _lock:
            rows = db.execute("SELECT run_id FROM runs WHERE status != 'running' "
                              "ORDER BY updated ASC LIMIT "
                              "(SELECT max(1, count(*) / 4) FROM runs)").fetchall()
            for (rid,) in rows:
                db.execute("DELETE FROM urls WHERE run_id = ?", (rid,))
                db.execute("DELETE FROM parts WHERE run_id = ?", (rid,))
                db.execute("DELETE FROM runs WHERE run_id = ?", (rid,))
            db.commit()
            db.execute("VACUUM")
    except Exception:                                                    # noqa: BLE001
        _err()


def clear() -> bool:
    try:
        if not os.path.exists(_PATH):
            return True                       # nothing to clear — do not CREATE a store to empty it
        db = _db()
        with _lock:
            for t in ("urls", "parts", "runs"):
                db.execute(f"DELETE FROM {t}")
            db.commit()
            db.execute("VACUUM")
        return True
    except Exception:                                                    # noqa: BLE001
        _err()
        return False


def info() -> dict:
    """The store's shape and this process's counters.

    ⚠️ REPORTS `exists: False` WITH NULL COUNTS RATHER THAN CREATING A STORE TO COUNT ZERO ROWS IN.
    Reading a thing must not bring it into existence — and "no ledger has ever been written here"
    and "a ledger exists and holds nothing" are different facts that must not render the same way
    (§0ca C10). It also keeps `python3 -m scraper_queue` honest with the flag off: inspecting an
    inert feature should not leave a file behind.
    """
    try:
        exists = os.path.exists(_PATH)
        runs = urls = None
        if exists:
            db = _db()
            with _lock:
                runs = db.execute("SELECT count(*) FROM runs").fetchone()[0]
                urls = db.execute("SELECT count(*) FROM urls").fetchone()[0]
        mb = os.path.getsize(_PATH) / (1024 * 1024) if exists else 0.0
        return {"enabled": _ENABLED, "path": _PATH, "exists": exists, "runs": runs, "urls": urls,
                "size_mb": round(mb, 3), "cap_mb": _MAX_MB, "ttl_days": _TTL_DAYS,
                "max_run_attempts": MAX_RUN_ATTEMPTS, "max_url_attempts": MAX_URL_ATTEMPTS,
                "max_pending": MAX_PENDING, "max_urls": MAX_URLS,
                "max_inflight": MAX_INFLIGHT, "max_dispatch": MAX_DISPATCH, **stats()}
    except Exception as e:                                               # noqa: BLE001
        return {"enabled": _ENABLED, "path": _PATH, "error": f"{type(e).__name__}: {e}"}


_KNOB_NAMES = {"max_url_attempts": "MAX_URL_ATTEMPTS", "max_run_attempts": "MAX_RUN_ATTEMPTS",
               "max_pending": "MAX_PENDING", "max_urls": "MAX_URLS",
               "max_inflight": "MAX_INFLIGHT", "max_dispatch": "MAX_DISPATCH",
               "ttl_days": "_TTL_DAYS", "max_mb": "_MAX_MB"}
_KNOB_DEFAULTS.update({v: globals()[v] for v in _KNOB_NAMES.values()})


def _reset_for_tests(path=None, enabled_=None, **knobs):
    """Rebind the module to a throwaway store. Used ONLY by the gate.

    A gate that ran against the real ledger would either be polluted by it or would delete it; and
    one that re-implemented the store would only ever prove the re-implementation correct.

    EVERY knob is restored to its shipped default first, then the caller's overrides are applied.
    Without that a cap set by one test group silently governs the next, and a check then passes or
    fails for a reason that appears nowhere in its own code.
    """
    global _conn, _PATH, _ENABLED
    with _lock:
        if _conn is not None:
            try:
                _conn.close()
            except Exception:                                            # noqa: BLE001
                pass
            _conn = None
        if path is not None:
            _PATH = str(path)
        if enabled_ is not None:
            _ENABLED = bool(enabled_)
        globals().update(_KNOB_DEFAULTS)
        for k, v in knobs.items():
            if k in _KNOB_NAMES and v is not None:
                globals()[_KNOB_NAMES[k]] = v
        for k in _stats:
            _stats[k] = 0


# ── CLI ───────────────────────────────────────────────────────────────────────────────────────
def main():
    import argparse
    ap = argparse.ArgumentParser(description="Durable scrape work queue")
    ap.add_argument("--clear", action="store_true", help="drop every run")
    ap.add_argument("--purge-old", action="store_true", help="drop runs past the TTL")
    ap.add_argument("--run", default=None, help="show one run's ledger")
    args = ap.parse_args()
    if args.clear:
        print("cleared" if clear() else "clear failed")
    if args.purge_old:
        print(f"purged {purge_old()} run(s)")
    if args.run:
        print(json.dumps(run_info(args.run), indent=2, default=str))
    print(json.dumps(info(), indent=2, default=str))


if __name__ == "__main__":
    main()
