#!/usr/bin/env python3
"""
Atmos prototype — Act backend.

A single self-contained stdlib server that makes the "Act" section of the app 2
prototype genuinely work end-to-end:

  • serves the static prototype (index.html + js/css) with no-cache headers
  • exposes a JSON API for the Act domain — people (workspace roster), tasks,
    workflows and TIME allocations — persisted to .data/act_store.json
  • pushes a live change stream over SSE so every open tab stays in sync

No third-party dependencies (Python 3.8+ stdlib only). Launched with an ABSOLUTE
script path so it never touches os.getcwd() (the preview sandbox forbids it).
"""

import json
import os
import queue
import threading
import time
import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

# ---------------------------------------------------------------------------
# paths (never call os.getcwd — sandbox denies it). This launcher lives at the
# repo root (no space in the path, so the preview sandbox can open it) and
# serves the "app 2" prototype dir beside it.
# ---------------------------------------------------------------------------
try:
    HERE = os.path.dirname(os.path.abspath(__file__))
    if not os.path.isabs(HERE):
        raise ValueError
except Exception:
    HERE = "/Users/aryamahadik/Documents/final_ai_brain"
BASE = os.path.join(HERE, "app 2")

DATA_DIR = os.path.join(BASE, ".data")
STORE_PATH = os.path.join(DATA_DIR, "act_store.json")
PORT = 8802

# Bump when the seed shape changes so a persisted store from an older shape is
# rebuilt fresh on next boot (prototype — a one-time reset to the new seed).
SEED_VERSION = 3

# ---------------------------------------------------------------------------
# in-memory store guarded by a lock; persisted to disk on every mutation
# ---------------------------------------------------------------------------
LOCK = threading.RLock()
STORE = {}
SUBSCRIBERS = set()          # set[queue.Queue] — one per open SSE connection
SUB_LOCK = threading.Lock()


def now_ms():
    return int(time.time() * 1000)


def today():
    try:
        return datetime.date.today()
    except Exception:
        return datetime.date(2026, 7, 1)


def week_monday(d=None):
    d = d or today()
    return d - datetime.timedelta(days=d.weekday())


def iso(d):
    return d.isoformat()


# ---------------------------------------------------------------------------
# seed data — the workspace roster + a rich starter Act board on the demo
# initiative (i1 · Promo-code failures at checkout), so the section opens alive
# ---------------------------------------------------------------------------
SEED_PEOPLE = [
    {"id": "al", "name": "Alberto Ruiz",   "role": "PM",     "title": "Head of Product",   "email": "alberto@acme.co", "perm": "Owner",  "pres": "online",  "capacity": 24},
    {"id": "ng", "name": "Nadia Gomez",     "role": "Eng",    "title": "Staff Engineer",    "email": "nadia@acme.co",   "perm": "Admin",  "pres": "online",  "capacity": 34},
    {"id": "pk", "name": "Priya Kapoor",    "role": "Design", "title": "Product Designer",  "email": "priya@acme.co",   "perm": "Member", "pres": "away",    "capacity": 32},
    {"id": "jm", "name": "James Mori",       "role": "Data",   "title": "Data Scientist",    "email": "james@acme.co",   "perm": "Member", "pres": "dnd",     "capacity": 30},
    {"id": "sl", "name": "Sofia Lindqvist", "role": "Eng",    "title": "Engineering Lead",  "email": "sofia@acme.co",   "perm": "Admin",  "pres": "online",  "capacity": 30},
    {"id": "dh", "name": "Derek Hayes",     "role": "PM",     "title": "Group PM",          "email": "derek@acme.co",   "perm": "Member", "pres": "offline", "capacity": 20},
]

TYPE_COLORS = {"tech": "#3b6ea5", "design": "#7c5cc4", "nontech": "#2f8e7a", "bug": "#c0432f", "custom": "#b8791f"}


def stg(sid, name, cat, nxt=None):
    return {"id": sid, "name": name, "cat": cat, "next": list(nxt or [])}


def lin(stages):
    for i in range(len(stages) - 1):
        stages[i]["next"] = [stages[i + 1]["id"]]
    return stages


def default_workflows():
    return [
        {"id": "eng",     "name": "Engineering", "type": "tech",    "icon": "layers", "desc": "Code work — branch to merge, gated by review and QA.",
         "stages": lin([stg("backlog", "Backlog", "todo"), stg("progress", "In Progress", "active"), stg("review", "In Review", "active"), stg("qa", "QA", "active"), stg("done", "Done", "done")])},
        {"id": "design",  "name": "Design", "type": "design", "icon": "spark", "desc": "Design work — explore, review, approve, hand off.",
         "stages": lin([stg("backlog", "Backlog", "todo"), stg("designing", "Designing", "active"), stg("review", "Review", "active"), stg("approved", "Approved", "active"), stg("done", "Done", "done")])},
        {"id": "content", "name": "Content", "type": "nontech", "icon": "file", "desc": "Docs, comms and other non-engineering deliverables.",
         "stages": lin([stg("todo", "To Do", "todo"), stg("draft", "Drafting", "active"), stg("review", "Review", "active"), stg("published", "Published", "done")])},
        {"id": "bug",     "name": "Bug triage", "type": "bug", "icon": "flag", "desc": "Defects — triage, investigate, fix, verify.",
         "stages": lin([stg("triage", "Triage", "todo"), stg("investigating", "Investigating", "active"), stg("fixing", "Fixing", "active"), stg("verifying", "Verifying", "active"), stg("closed", "Closed", "done")])},
    ]


def _task(**o):
    return {
        "id": o["id"], "ini": o.get("ini", "i1"), "title": o["title"], "type": o.get("type", "tech"),
        "wf": o["wf"], "stage": o["stage"], "assignee": o.get("who"), "reporter": o.get("rep", o.get("who")),
        "pri": o.get("pri", "P3"), "est": o.get("est", 8), "due": o.get("due"), "blockedBy": list(o.get("blk", [])),
        "labels": list(o.get("labels", [])), "desc": o.get("desc", ""), "overview": o.get("overview", ""),
        "acceptance": o.get("acceptance", ""), "tech": o.get("tech", ""), "parent": o.get("parent"),
        "bug": bool(o.get("bug")), "severity": o.get("severity"), "sub": bool(o.get("sub")),
        "canceled": False, "branch": o.get("branch"), "pr": o.get("pr"), "comments": [],
        "seedKey": o.get("seedKey"), "createdAt": now_ms(),
    }


def seed_tasks():
    """A coherent execution board across FOUR live initiatives. The signed-in PM
    (Alberto Ruiz · 'al') owns 15 tasks spread over all four — exactly what the
    "My tasks" per-person queue aggregates — while teammates own the rest so each
    initiative's Act board opens full. Stages are chosen so Alberto's slice lands
    4 To-Do / 5 In-Progress / 4 In-Review / 2 Done (1 open bug), matching the
    per-person queue KPIs. Ids are globally unique per type prefix (ENG/DES/DOC/BUG).
    """
    return [
        # ============ i1 · Promo-code failures at checkout (Checkout) ============
        _task(id="ENG-1", title="Edge cache for coupon rules", ini="i1", wf="eng", stage="review", who="ng", rep="al", pri="P1", est=18, due="Jul 4", labels=["caching"],
              acceptance="Coupon validation p95 < 40ms at 4× burst; cache hit-rate > 95%; zero stale coupons.",
              tech="Edge KV cache keyed by coupon+region, 60s TTL, single-flight stampede lock on miss.", branch="eng-1-edge-cache-coupon-rules", pr={"num": 1287, "state": "open"}),
        _task(id="ENG-2", title="Pre-warm validator pool", ini="i1", wf="eng", stage="progress", who="al", rep="al", pri="P1", est=24, due="Jul 7", labels=["perf"],
              overview="Keep a warm pool of coupon validators so the first request after a deploy doesn't pay cold-start latency.",
              acceptance="No cold-start spikes in coupon validation after a rollout; pool auto-scales with traffic.",
              tech="Warm N validators on boot; health-check + recycle; scale on p95 latency.", branch="eng-2-pre-warm-validator-pool"),
        _task(id="ENG-3", title="Async tax recompute", ini="i1", wf="eng", stage="backlog", who="ng", rep="al", pri="P2", est=30, blk=["ENG-2"]),
        _task(id="ENG-4", title="Coupon fuzz tests", ini="i1", wf="eng", stage="backlog", who="al", rep="al", pri="P3", est=10, due="Jul 13", labels=["checkout"],
              acceptance="Randomised coupon combinations never produce a negative total or a double discount."),
        _task(id="DOC-1", title="Migration guide + changelog", ini="i1", wf="content", stage="draft", who="al", rep="al", pri="P3", est=12, due="Jul 11"),
        _task(id="ENG-5", title="Promo telemetry events", ini="i1", wf="eng", stage="done", who="al", rep="al", pri="P2", est=8, due="Jul 1", branch="eng-5-promo-telemetry", pr={"num": 1291, "state": "merged"}),
        _task(id="BUG-1", title="Regression: tax rounding off by 1¢", ini="i1", wf="bug", stage="investigating", who="ng", rep="Atmos", pri="P1", est=8, bug=True, severity="S1", parent="ENG-1",
              tech="Rounding uses float arithmetic; switch to integer cents before applying tax."),

        # ============ i4 · Datadog latency spike on cart API (Cart API) ============
        _task(id="ENG-6", title="Latency budget dashboard", ini="i4", wf="eng", stage="review", who="al", rep="al", pri="P2", est=10, due="Jul 5", labels=["perf"],
              acceptance="A live p50/p95/p99 dashboard per cart endpoint with a budget line + alerting."),
        _task(id="BUG-2", title="Regression: tax rounding", ini="i4", wf="bug", stage="investigating", who="al", rep="jm", pri="P1", est=8, due="Jul 3", bug=True, severity="S1", labels=["checkout"],
              overview="Cart totals drift by a cent under the new tax path — trace it before it reaches billing."),
        _task(id="BUG-3", title="Connection reuse audit", ini="i4", wf="bug", stage="closed", who="al", rep="al", pri="P2", est=6, due="Jun 28", bug=True, severity="S2"),
        _task(id="ENG-7", title="Cart API p99 profiling", ini="i4", wf="eng", stage="progress", who="sl", rep="al", pri="P1", est=16, labels=["infra"]),

        # ============ i2 · Mobile sign-up drop after v2.3 (Onboarding) ============
        _task(id="ENG-8", title="Onboarding skip-logic", ini="i2", wf="eng", stage="backlog", who="al", rep="al", pri="P2", est=18, due="Jul 14", labels=["mobile"],
              overview="Let returning users skip steps they've already completed so the funnel stops leaking on v2.3."),
        _task(id="DES-1", title="Primer copy polish", ini="i2", wf="design", stage="designing", who="al", rep="al", pri="P3", est=6, due="Jul 12", labels=["copy"]),
        _task(id="ENG-9", title="Push-permission QA", ini="i2", wf="eng", stage="qa", who="al", rep="al", pri="P3", est=8, due="Jul 9", blk=["ENG-8"], labels=["mobile", "a11y"]),
        _task(id="DES-2", title="Empty-state illustrations", ini="i2", wf="design", stage="backlog", who="al", rep="al", pri="P4", est=8, due="Jul 16"),
        _task(id="DES-3", title="Onboarding motion spec", ini="i2", wf="design", stage="review", who="pk", rep="pk", pri="P3", est=5),

        # ============ i3 · Reduce Stripe involuntary churn (Billing) ============
        _task(id="ENG-10", title="Invoice backfill job", ini="i3", wf="eng", stage="progress", who="al", rep="al", pri="P1", est=16, due="Jul 8", labels=["billing"],
              acceptance="Every past-due invoice re-issued with the corrected dunning schedule; idempotent + resumable."),
        _task(id="DOC-2", title="Dunning email copy", ini="i3", wf="content", stage="review", who="al", rep="al", pri="P3", est=6, due="Jul 10", labels=["copy"]),
        _task(id="DES-4", title="Billing states redlines", ini="i3", wf="design", stage="review", who="al", rep="al", pri="P2", est=10, due="Jul 6", labels=["billing"]),
        _task(id="ENG-11", title="Refund ledger reconcile", ini="i3", wf="eng", stage="backlog", who="al", rep="al", pri="P2", est=14, due="Jul 15", blk=["ENG-10"]),
        _task(id="ENG-12", title="Retry recovery instrumentation", ini="i3", wf="eng", stage="progress", who="jm", rep="jm", pri="P2", est=12, labels=["billing"]),
    ]


def seed_allocations():
    """A handful of scheduled time blocks this week so People/Schedule open alive."""
    mon = week_monday()
    def d(off):
        return iso(mon + datetime.timedelta(days=off))
    return [
        {"id": "al1", "taskId": "ENG-1",  "personId": "ng", "ini": "i1", "date": d(0), "hours": 4, "startHour": 9,  "note": "", "createdAt": now_ms()},
        {"id": "al2", "taskId": "ENG-2",  "personId": "al", "ini": "i1", "date": d(1), "hours": 5, "startHour": 9,  "note": "", "createdAt": now_ms()},
        {"id": "al3", "taskId": "ENG-2",  "personId": "al", "ini": "i1", "date": d(2), "hours": 4, "startHour": 10, "note": "", "createdAt": now_ms()},
        {"id": "al4", "taskId": "ENG-6",  "personId": "al", "ini": "i4", "date": d(0), "hours": 3, "startHour": 13, "note": "", "createdAt": now_ms()},
        {"id": "al5", "taskId": "ENG-10", "personId": "al", "ini": "i3", "date": d(3), "hours": 4, "startHour": 10, "note": "", "createdAt": now_ms()},
        {"id": "al6", "taskId": "ENG-7",  "personId": "sl", "ini": "i4", "date": d(2), "hours": 6, "startHour": 10, "note": "", "createdAt": now_ms()},
        {"id": "al7", "taskId": "DES-1",  "personId": "al", "ini": "i2", "date": d(1), "hours": 3, "startHour": 14, "note": "", "createdAt": now_ms()},
    ]


def fresh_store():
    return {
        "rev": 1,
        "seedVersion": SEED_VERSION,
        "people": [dict(p) for p in SEED_PEOPLE],
        # keyed by initiative id — every initiative with seed tasks gets the
        # standard workflow set so its stages (and their categories) resolve.
        "workflows": {ini: default_workflows() for ini in ("i1", "i2", "i3", "i4")},
        "tasks": seed_tasks(),
        "allocations": seed_allocations(),
        "activity": [{"id": "act0", "ts": now_ms(), "kind": "seed", "who": "Atmos", "text": "Act board initialised for the workspace."}],
        "seq": {"person": 100, "task": 100, "alloc": 100, "act": 100},
    }


# ---------------------------------------------------------------------------
# persistence
# ---------------------------------------------------------------------------
def load_store():
    global STORE
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
    except Exception:
        pass
    if os.path.exists(STORE_PATH):
        try:
            with open(STORE_PATH, "r", encoding="utf-8") as f:
                STORE = json.load(f)
            # one-time migration: an older seed shape → rebuild fresh so the
            # multi-initiative "My tasks" board is present (prototype reset).
            if STORE.get("seedVersion") != SEED_VERSION:
                print("[act] seed v%s → v%s — rebuilding demo board" % (STORE.get("seedVersion"), SEED_VERSION), flush=True)
                STORE = fresh_store()
                save_store()
                return
            STORE.setdefault("workflows", {})
            STORE.setdefault("allocations", [])
            STORE.setdefault("activity", [])
            STORE.setdefault("seq", {"person": 100, "task": 100, "alloc": 100, "act": 100})
            return
        except Exception:
            pass
    STORE = fresh_store()
    save_store()


def save_store():
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = STORE_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(STORE, f, indent=1)
        os.replace(tmp, STORE_PATH)
    except Exception as e:
        print("[act] save failed:", e, flush=True)


def next_id(kind, prefix):
    STORE["seq"][kind] = STORE["seq"].get(kind, 100) + 1
    return prefix + str(STORE["seq"][kind])


def bump_and_broadcast():
    STORE["rev"] += 1
    save_store()
    _broadcast(STORE["rev"])


def _broadcast(rev):
    with SUB_LOCK:
        subs = list(SUBSCRIBERS)
    for q in subs:
        try:
            q.put_nowait(rev)
        except Exception:
            pass


def log_activity(kind, text, who="Atmos"):
    STORE["activity"].insert(0, {"id": next_id("act", "act"), "ts": now_ms(), "kind": kind, "who": who, "text": text})
    STORE["activity"] = STORE["activity"][:60]


# ---------------------------------------------------------------------------
# domain helpers
# ---------------------------------------------------------------------------
def workflows_for(ini):
    wfs = STORE["workflows"].get(ini)
    if not wfs:
        wfs = default_workflows()
        STORE["workflows"][ini] = wfs
    return wfs


def person(pid):
    return next((p for p in STORE["people"] if p["id"] == pid), None)


def task(tid):
    return next((t for t in STORE["tasks"] if t["id"] == tid), None)


def tasks_for(ini):
    return [t for t in STORE["tasks"] if t.get("ini") == ini]


def allocations_for(ini):
    return [a for a in STORE["allocations"] if a.get("ini") == ini]


def next_task_id(ini, ttype):
    prefix = {"tech": "ENG", "design": "DES", "nontech": "DOC", "bug": "BUG", "custom": "TSK"}.get(ttype, "TSK")
    n = 1
    for t in STORE["tasks"]:
        s = str(t.get("id", ""))
        if s.startswith(prefix + "-"):
            try:
                n = max(n, int(s.split("-")[1]) + 1)
            except Exception:
                pass
    return prefix + "-" + str(n)


def capacity_summary(ini):
    """Per-person allocated hours this week for THIS initiative + across all."""
    mon = week_monday()
    week_days = [iso(mon + datetime.timedelta(days=i)) for i in range(7)]
    per = {}
    for p in STORE["people"]:
        per[p["id"]] = {"id": p["id"], "capacity": p.get("capacity", 32), "iniHours": 0.0, "totalHours": 0.0, "byDay": {d: 0.0 for d in week_days}}
    for a in STORE["allocations"]:
        pid = a.get("personId")
        if pid not in per:
            continue
        if a.get("date") not in week_days:
            continue
        h = float(a.get("hours", 0) or 0)
        per[pid]["totalHours"] += h
        per[pid]["byDay"][a["date"]] = per[pid]["byDay"].get(a["date"], 0.0) + h
        if a.get("ini") == ini:
            per[pid]["iniHours"] += h
    return per, week_days


def mine_payload(assignee=None):
    """Cross-initiative aggregate that powers the top-level "My tasks" queue.

    Returns EVERY live task (so a task's blockers resolve even when they belong to
    someone else), plus the workflow set for each initiative that has tasks (so a
    stage's category → phase can be computed client-side) and the roster. The
    frontend filters to `assignee` for the per-person view; `assignee` is echoed
    back for convenience. Nothing is initiative-scoped here.
    """
    with LOCK:
        live = [t for t in STORE["tasks"] if not t.get("canceled") and not t.get("sub")]
        inis = []
        for t in live:
            if t.get("ini") and t["ini"] not in inis:
                inis.append(t["ini"])
        wfmap = {ini: workflows_for(ini) for ini in inis}
        return {
            "rev": STORE["rev"],
            "today": iso(today()),
            "assignee": assignee,
            "tasks": [dict(t) for t in live],
            "inis": inis,
            "workflows": wfmap,
            "people": [dict(p) for p in STORE["people"]],
        }


def state_payload(ini):
    with LOCK:
        wfs = workflows_for(ini)
        cap, week_days = capacity_summary(ini)
        return {
            "rev": STORE["rev"],
            "ini": ini,
            "people": [dict(p) for p in STORE["people"]],
            "workflows": wfs,
            "tasks": [dict(t) for t in tasks_for(ini)],
            "allocations": [dict(a) for a in allocations_for(ini)],
            "capacity": cap,
            "week": {"monday": week_days[0], "days": week_days},
            "activity": STORE["activity"][:24],
            "today": iso(today()),
        }


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def end_headers(self):
        # no-cache for the prototype so edits show on reload; permissive CORS
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    # ---- helpers ----
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _body(self):
        try:
            n = int(self.headers.get("Content-Length", 0))
            if n <= 0:
                return {}
            return json.loads(self.rfile.read(n).decode("utf-8") or "{}")
        except Exception:
            return {}

    def _q(self):
        return parse_qs(urlparse(self.path).query)

    # ---- verbs ----
    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path.startswith("/api/act/stream"):
            return self._stream()
        if path.startswith("/api/act/"):
            return self._api_get(path)
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path.startswith("/api/act/"):
            return self._api_post(path, self._body())
        self._json({"error": "not found"}, 404)

    def do_PATCH(self):
        path = urlparse(self.path).path
        if path.startswith("/api/act/"):
            return self._api_patch(path, self._body())
        self._json({"error": "not found"}, 404)

    def do_PUT(self):
        return self.do_PATCH()

    def do_DELETE(self):
        path = urlparse(self.path).path
        if path.startswith("/api/act/"):
            return self._api_delete(path)
        self._json({"error": "not found"}, 404)

    # ---- SSE stream ----
    def _stream(self):
        q = queue.Queue()
        with SUB_LOCK:
            SUBSCRIBERS.add(q)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            with LOCK:
                rev = STORE["rev"]
            self.wfile.write(("event: hello\ndata: %d\n\n" % rev).encode())
            self.wfile.flush()
            while True:
                try:
                    rev = q.get(timeout=15)
                    self.wfile.write(("event: change\ndata: %d\n\n" % rev).encode())
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except Exception:
            pass
        finally:
            with SUB_LOCK:
                SUBSCRIBERS.discard(q)

    # ---- API routing ----
    def _api_get(self, path):
        q = self._q()
        if path == "/api/act/state":
            ini = (q.get("ini", ["i1"])[0]) or "i1"
            return self._json(state_payload(ini))
        if path == "/api/act/mine":
            assignee = (q.get("assignee", [None])[0]) or None
            return self._json(mine_payload(assignee))
        if path == "/api/act/people":
            with LOCK:
                return self._json({"people": [dict(p) for p in STORE["people"]], "rev": STORE["rev"]})
        if path == "/api/act/workflows":
            ini = (q.get("ini", ["i1"])[0]) or "i1"
            with LOCK:
                return self._json({"workflows": workflows_for(ini), "rev": STORE["rev"]})
        return self._json({"error": "unknown"}, 404)

    def _api_post(self, path, body):
        parts = path.strip("/").split("/")   # api act <resource> [id] [sub]
        res = parts[2] if len(parts) > 2 else ""
        with LOCK:
            if path == "/api/act/reset":
                global STORE
                STORE = fresh_store()
                save_store()
                _broadcast(STORE["rev"])
                return self._json({"ok": True, "rev": STORE["rev"]})

            if res == "people":
                return self._create_person(body)

            if res == "tasks":
                if len(parts) >= 5 and parts[4] == "comment":
                    return self._add_comment(parts[3], body)
                if len(parts) >= 4 and parts[3] == "ensure":
                    return self._ensure_task(body)
                return self._create_task(body)

            if res == "allocations":
                return self._create_alloc(body)

            if res == "workflows":
                ini = (self._q().get("ini", ["i1"])[0]) or "i1"
                STORE["workflows"][ini] = body.get("workflows", [])
                bump_and_broadcast()
                return self._json({"ok": True, "rev": STORE["rev"]})
        return self._json({"error": "unknown"}, 404)

    def _api_patch(self, path, body):
        parts = path.strip("/").split("/")
        res = parts[2] if len(parts) > 2 else ""
        tid = parts[3] if len(parts) > 3 else None
        with LOCK:
            if res == "tasks" and tid:
                t = task(tid)
                if not t:
                    return self._json({"error": "no task"}, 404)
                allowed = ["title", "stage", "wf", "assignee", "reporter", "pri", "est", "due",
                           "blockedBy", "labels", "desc", "overview", "acceptance", "tech",
                           "severity", "canceled", "branch", "pr", "parent"]
                changed = []
                for k in allowed:
                    if k in body:
                        if k == "est":
                            t[k] = max(1, int(body[k] or 1))
                        else:
                            t[k] = body[k]
                        changed.append(k)
                if "stage" in changed:
                    log_activity("move", "%s → %s" % (tid, t["stage"]), body.get("_actor", "You"))
                elif "assignee" in changed:
                    nm = (person(t["assignee"]) or {}).get("name", t["assignee"])
                    log_activity("assign", "%s assigned to %s" % (tid, nm), body.get("_actor", "You"))
                bump_and_broadcast()
                return self._json({"ok": True, "task": dict(t), "rev": STORE["rev"]})
            if res == "people" and tid:
                p = person(tid)
                if not p:
                    return self._json({"error": "no person"}, 404)
                for k in ["name", "role", "title", "email", "perm", "pres", "capacity", "active"]:
                    if k in body:
                        p[k] = int(body[k]) if k == "capacity" else body[k]
                bump_and_broadcast()
                return self._json({"ok": True, "person": dict(p), "rev": STORE["rev"]})
        return self._json({"error": "unknown"}, 404)

    def _api_delete(self, path):
        parts = path.strip("/").split("/")
        res = parts[2] if len(parts) > 2 else ""
        rid = parts[3] if len(parts) > 3 else None
        with LOCK:
            if res == "allocations" and rid:
                before = len(STORE["allocations"])
                STORE["allocations"] = [a for a in STORE["allocations"] if a["id"] != rid]
                if len(STORE["allocations"]) != before:
                    bump_and_broadcast()
                return self._json({"ok": True, "rev": STORE["rev"]})
            if res == "tasks" and rid:
                t = task(rid)
                if t:
                    t["canceled"] = True
                    log_activity("cancel", "%s canceled" % rid, "You")
                    bump_and_broadcast()
                return self._json({"ok": True, "rev": STORE["rev"]})
            if res == "people" and rid:
                p = person(rid)
                if p:
                    p["active"] = False
                    log_activity("remove", "%s removed from workspace" % p.get("name", rid), "You")
                    bump_and_broadcast()
                return self._json({"ok": True, "rev": STORE["rev"]})
        return self._json({"error": "unknown"}, 404)

    # ---- resource creators ----
    def _create_person(self, body):
        name = (body.get("name") or "").strip()
        if not name:
            return self._json({"error": "name required"}, 400)
        pid = (body.get("id") or "").strip() or _slug_id(name, [p["id"] for p in STORE["people"]])
        p = {
            "id": pid, "name": name, "role": body.get("role", "Eng"),
            "title": body.get("title", ""), "email": body.get("email", "") or (pid + "@acme.co"),
            "perm": body.get("perm", "Member"), "pres": body.get("pres", "online"),
            "capacity": int(body.get("capacity", 32) or 32), "active": True, "added": True,
        }
        STORE["people"].append(p)
        log_activity("person", "%s joined the workspace" % name, "You")
        bump_and_broadcast()
        return self._json({"ok": True, "person": p, "rev": STORE["rev"]})

    def _create_task(self, body):
        ini = body.get("ini", "i1")
        ttype = body.get("type", "tech")
        wfs = workflows_for(ini)
        wf = next((w for w in wfs if w["id"] == body.get("wf")), None) or \
             next((w for w in wfs if w["type"] == ttype), None) or wfs[0]
        stage = body.get("stage") or _ordered_stages(wf)[0]["id"]
        bug = bool(body.get("bug"))
        tid = body.get("id") or next_task_id(ini, "bug" if bug else wf["type"])
        t = _task(id=tid, ini=ini, title=(body.get("title") or "Untitled task").strip(),
                  type=wf["type"], wf=wf["id"], stage=stage, who=body.get("assignee"),
                  rep=body.get("reporter") or body.get("assignee"), pri=body.get("pri", "P3"),
                  est=int(body.get("est", 8) or 8), due=body.get("due"), bug=bug,
                  severity=body.get("severity"), parent=body.get("parent"), sub=bool(body.get("sub")),
                  desc=body.get("desc", ""), overview=body.get("overview", ""),
                  acceptance=body.get("acceptance", ""), tech=body.get("tech", ""),
                  labels=body.get("labels", []), blk=body.get("blockedBy", []), seedKey=body.get("seedKey"))
        STORE["tasks"].append(t)
        log_activity("create", "%s created — %s" % (tid, t["title"]), "You")
        bump_and_broadcast()
        return self._json({"ok": True, "task": t, "rev": STORE["rev"]})

    def _ensure_task(self, body):
        """get-or-create a task by (ini, seedKey) — used by Decide/My-tasks deep links."""
        ini = body.get("ini", "i1")
        key = body.get("seedKey")
        if key:
            existing = next((t for t in STORE["tasks"] if t.get("ini") == ini and t.get("seedKey") == key), None)
            if existing:
                return self._json({"ok": True, "task": dict(existing), "rev": STORE["rev"]})
        if body.get("id"):
            existing = task(body["id"])
            if existing:
                return self._json({"ok": True, "task": dict(existing), "rev": STORE["rev"]})
        return self._create_task(body)

    def _add_comment(self, tid, body):
        t = task(tid)
        if not t:
            return self._json({"error": "no task"}, 404)
        txt = (body.get("text") or "").strip()
        if txt:
            t.setdefault("comments", []).append({"by": body.get("by", "al"), "text": txt, "ts": now_ms()})
            bump_and_broadcast()
        return self._json({"ok": True, "task": dict(t), "rev": STORE["rev"]})

    def _create_alloc(self, body):
        tid, pid = body.get("taskId"), body.get("personId")
        t = task(tid)
        if not (t and person(pid)):
            return self._json({"error": "bad task/person"}, 400)
        a = {
            "id": next_id("alloc", "al"), "taskId": tid, "personId": pid,
            "ini": body.get("ini") or t.get("ini", "i1"), "date": body.get("date") or iso(today()),
            "hours": float(body.get("hours", 4) or 4), "startHour": int(body.get("startHour", 9) or 9),
            "note": body.get("note", ""), "createdAt": now_ms(),
        }
        STORE["allocations"].append(a)
        nm = (person(pid) or {}).get("name", pid)
        log_activity("time", "%.0fh of %s scheduled for %s on %s" % (a["hours"], tid, nm, a["date"]), "You")
        bump_and_broadcast()
        return self._json({"ok": True, "allocation": a, "rev": STORE["rev"]})


def _ordered_stages(wf):
    """Topological-ish order using next-pointers; falls back to declared order."""
    stages = wf["stages"]
    rank = {}

    def dfs(sid, seen):
        if sid in rank:
            return rank[sid]
        if sid in seen:
            return 0
        seen.add(sid)
        r = 0
        for p in stages:
            if sid in p.get("next", []):
                r = max(r, dfs(p["id"], seen) + 1)
        seen.discard(sid)
        rank[sid] = r
        return r

    for s in stages:
        dfs(s["id"], set())
    idx = {s["id"]: i for i, s in enumerate(stages)}
    return sorted(stages, key=lambda s: (rank.get(s["id"], 0), idx[s["id"]]))


def _slug_id(name, taken):
    base = "".join(c for c in name.lower() if c.isalnum())[:2] or "u"
    cid, i = base, 1
    while cid in taken:
        cid = base + str(i)
        i += 1
    return cid


def main():
    load_store()
    handler = partial(Handler, directory=BASE)
    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer(("", PORT), handler)
    print("[act] serving %s on http://localhost:%d (rev %d, %d people, %d tasks)"
          % (BASE, PORT, STORE["rev"], len(STORE["people"]), len(STORE["tasks"])), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
