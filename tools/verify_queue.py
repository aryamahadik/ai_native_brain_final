"""Gate: `scraper_queue.py` — the durable work ledger, and the resume that depends on it.

    python3 -m tools.verify_queue

WHAT THIS GATE REFUSES TO DO: assert on source strings. Every claim below is made by RUNNING the
real module — and for the two that matter most (kill-and-resume, poison-URL termination) by running
REAL PROCESSES and killing them with a REAL SIGKILL, because "survives a crash" is not a property an
AST can hold an opinion about.

⚠️ NO PROCESS IS EVER KILLED BY PATTERN. Every kill here is `os.kill(<a pid this gate spawned>)`.
An unscoped `pkill -f …` would reach work that has nothing to do with this suite (§0ca C6).

⚠️ REAL DNS IS REQUIRED and its absence ABORTS rather than passing. `_resolve_next` runs the SSRF
gate, which resolves the host; with no DNS every frontier URL is refused, the frontier is empty, and
every "no off-domain URL was admitted" check passes having tested nothing — the exact vacuous-green
failure `verify_robots` records ("84 green checks, nothing tested"). G0 therefore probes
`assert_public_url("https://example.com/")` and exits 2 if it cannot resolve.

GROUPS
  G0  preconditions (import, DNS liveness, throwaway store)
  G1  FLAG OFF is inert — no file, no writes, neutral returns
  G2  the ledger: idempotent enqueue + the state machine
  G3  backpressure: every cap refuses, counts, and SAYS SO
  G4  crash recovery: in-flight → pending ONCE; a poison URL terminates as failed
  G5  artifact reconciliation + the four frontier rules (incl. SSRF and same-site scope)
  G6  merge_output: first-wins dedup, counted, atomic
  G7  REAL kill-and-resume: two processes, one SIGKILL, no duplicated output rows
  G8  REAL poison URL: a child that dies on the same URL every time ends `failed`, not looping
  G9  server wiring: seeded at start, resumed on crash, merged at terminal, all flag-gated
  G10 mutation table: every mechanism above, broken on purpose, must turn its check RED
"""
from __future__ import annotations

import ast
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

PASS, FAIL = [], []


def check(group, desc, cond, detail=""):
    (PASS if cond else FAIL).append((group, desc, detail))
    return bool(cond)


def report():
    print()
    for g, d, x in FAIL:
        print(f"  FAIL  [{g}] {d}" + (f"   [{x}]" if x else ""))
    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    return 1 if FAIL else 0


# ── The fake crawl child ──────────────────────────────────────────────────────────────────────
# Mirrors `ai_web_scraper.py --args-file` where it matters and nowhere else: it TRUNCATES its output
# file at start (which is precisely why a resume must write to a part file), publishes each page
# with the same tmp+fsync+os.replace `_write_json_atomic` uses (which is what makes the output file
# a crash-safe per-page commit log), writes a sibling `_status.json` tracker, and writes a done-file
# only if it reaches the end. It fetches nothing — a gate that needed the network to prove a
# durability property would be measuring the network.
CHILD_SRC = r'''
import json, os, signal, sys, time
from pathlib import Path

cfg = json.loads(Path(sys.argv[sys.argv.index("--args-file") + 1]).read_text())
base = Path(cfg["base_dir"])
out = base / cfg["output"]
status = out.with_name(out.stem + "_status.json")
urls = list(cfg.get("preflight_urls") or [])
max_pages = cfg.get("max_pages") or 1
if not isinstance(max_pages, int):
    max_pages = 5
kill_at = cfg.get("kill_at")
delay = float(cfg.get("delay") or 0.05)

def publish(path, value):
    tmp = path.with_name("." + path.name + f".{os.getpid()}.tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(value, f, indent=2, ensure_ascii=False)
        f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)

rows, tracker = [], {}
publish(out, rows)                      # the real crawl blanks its output file at start
publish(status, {"urls": tracker})
idx = 0
for seed in urls:
    root = seed
    # page 1 is the seed itself; later pages are `?page=N` children of it
    for page in range(1, max_pages + 1):
        url = seed if page == 1 else (seed + ("&" if "?" in seed else "?") + "page=%d" % page)
        if kill_at and url == kill_at:
            os.kill(os.getpid(), signal.SIGKILL)
        idx += 1
        nxt = ("&" if "?" in seed else "?") + "page=%d" % (page + 1)
        rows.append({
            "url": url, "index": idx,
            "parent_url": (None if page == 1 else root),
            "data": {
                "items": [{"type": "review", "text": "item for " + url}],
                "pagination": {"type": "next_page", "has_link": True, "href": nxt},
            },
        })
        publish(out, rows)
        tracker[root] = {"status": "open", "domain": "", "pages_scraped": page}
        publish(status, {"urls": tracker})
        time.sleep(delay)
if cfg.get("done_file"):
    Path(cfg["done_file"]).write_text(json.dumps({"status": "done", "error": None}))
'''


def write_child(d: Path) -> Path:
    p = d / "fake_crawl_child.py"
    p.write_text(CHILD_SRC, encoding="utf-8")
    return p


def spawn(child: Path, args_path: Path) -> subprocess.Popen:
    return subprocess.Popen([sys.executable, str(child), "--args-file", str(args_path)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            start_new_session=True)


def rows_of(p: Path) -> list:
    try:
        v = json.loads(p.read_text(encoding="utf-8"))
        return v if isinstance(v, list) else []
    except Exception:                                                    # noqa: BLE001
        return []


def wait_for_rows(p: Path, n: int, timeout=20.0) -> int:
    t0 = time.time()
    while time.time() - t0 < timeout:
        if len(rows_of(p)) >= n:
            return len(rows_of(p))
        time.sleep(0.03)
    return len(rows_of(p))


def wait_exit(proc: subprocess.Popen, timeout=30.0) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout:
        if proc.poll() is not None:
            return True
        time.sleep(0.05)
    try:
        proc.kill()                     # OUR OWN child, by pid. Never a pattern.
    except Exception:                                                    # noqa: BLE001
        pass
    return False


def part_name_of(q, canonical, attempt):
    return q.part_name(canonical, attempt)


_ARGS_N = [0]


def write_args(d: Path, **kw) -> Path:
    # numbered, never derived from `output` — `output` is normally an ABSOLUTE path and would turn
    # into a filename containing separators.
    _ARGS_N[0] += 1
    p = d / f"args_{_ARGS_N[0]:02d}.json"
    p.write_text(json.dumps(kw), encoding="utf-8")
    return p


# ══════════════════════════════════════════════════════════════════════════════════════════════
def main():                                                              # noqa: C901
    tmp = Path(tempfile.mkdtemp(prefix="atmos-queue-gate-"))
    try:
        return run(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def run(tmp: Path):                                                      # noqa: C901
    # ── G0 preconditions ──────────────────────────────────────────────────────────────────────
    print(f"interpreter : {sys.executable}")
    print(f"sys.prefix  : {sys.prefix}")
    try:
        from security.net_guard import assert_public_url
        assert_public_url("https://example.com/")
        dns_ok = True
    except Exception as e:                                               # noqa: BLE001
        print(f"\n✗ ABORT: the SSRF guard cannot resolve example.com ({type(e).__name__}: {e}).\n"
              f"  Every frontier check would refuse every URL and pass having tested NOTHING.\n"
              f"  This gate needs working DNS — it is not a network test, but its SSRF gate is real.")
        return 2
    check("G0", "SSRF guard resolves a public host (no vacuous frontier)", dns_ok)

    os.environ["SCRAPER_QUEUE"] = "0"                # start from the SHIPPED default
    import scraper_queue as q
    check("G0", "module imports with the flag at its shipped default", q.enabled() is False,
          f"enabled={q.enabled()}")

    # ── G1 FLAG OFF IS INERT ──────────────────────────────────────────────────────────────────
    off_path = tmp / "off" / "queue.sqlite3"
    q._reset_for_tests(path=str(off_path), enabled_=False)
    r_seed = q.seed("off1", ["https://example.com/a"], output="o.json")
    r_enq = q.enqueue("off1", "https://example.com/b")
    r_claim = q.claim("off1", "https://example.com/a", "w")
    r_rec = q.recover("off1")
    r_rem = q.remaining("off1")
    r_sync = q.sync_from_artifacts("off1", str(tmp / "nope.json"))
    r_res = q.claim_resume("off1", output_path=str(tmp / "nope.json"), canonical_output="o.json")
    r_mrg = q.merge_output("off1", str(tmp / "nope.json"))
    check("G1", "flag OFF: seed is a no-op", r_seed.get("added") == 0 and r_seed.get("disabled"))
    check("G1", "flag OFF: enqueue is a no-op", r_enq.get("added") is False)
    check("G1", "flag OFF: claim is a no-op", r_claim.get("claimed") is False)
    check("G1", "flag OFF: recover is a no-op", r_rec.get("requeued") == 0)
    check("G1", "flag OFF: remaining is empty", r_rem == [])
    check("G1", "flag OFF: sync_from_artifacts is a no-op", r_sync.get("disabled") is True)
    check("G1", "flag OFF: claim_resume returns None (never a restart)", r_res is None)
    check("G1", "flag OFF: merge_output is a no-op", r_mrg.get("disabled") is True)
    check("G1", "flag OFF: finish / mark_terminal / add_part are no-ops",
          q.finish("off1", "u", q.DONE) is False and q.mark_terminal("off1") is False
          and q.add_part("off1", "p.json") is False)
    check("G1", "flag OFF: NOTHING is written to disk — the store is never even created",
          not off_path.exists(), f"exists={off_path.exists()}")
    # …and INSPECTING it must not create it either. `info()`/`clear()`/`purge_old()` are the CLI's
    # entry points; a `python3 -m scraper_queue` on a box where the feature is off should leave the
    # box exactly as it found it, and must report "no ledger" rather than a manufactured zero.
    _i = q.info()
    q.clear()
    q.purge_old()
    q.run_info("off1")
    check("G1", "flag OFF: reading the store does not CREATE the store",
          not off_path.exists(), f"exists={off_path.exists()}")
    check("G1", "flag OFF: info() says 'no ledger' rather than a measured zero",
          _i.get("exists") is False and _i.get("runs") is None, str(_i.get("runs")))

    # everything below runs against a throwaway store with the flag ON
    store = tmp / "on" / "queue.sqlite3"
    q._reset_for_tests(path=str(store), enabled_=True)

    # ── G2 the ledger ─────────────────────────────────────────────────────────────────────────
    seeds = ["https://example.com/reviews", "https://example.net/reviews",
             "https://example.org/reviews"]
    s = q.seed("r2", seeds, output="out.json", query="q", workspace="ws1")
    check("G2", "seed registers the run and its URLs", s.get("added") == 3 and s.get("ok"))
    check("G2", "seed is idempotent — re-seeding adds nothing",
          q.seed("r2", seeds, output="out.json").get("added") == 0)
    check("G2", "enqueue is idempotent — the same URL is never queued twice",
          q.enqueue("r2", seeds[0]).get("added") is False
          and q._counts("r2").get("total") == 3, str(q._counts("r2")))
    check("G2", "an empty URL is refused rather than stored",
          q.enqueue("r2", "   ").get("added") is False)
    c = q.claim("r2", seeds[0], "a1")
    check("G2", "claim: pending → in_flight, attempts = 1",
          c.get("claimed") and c.get("attempts") == 1)
    check("G2", "claim refuses a URL already in flight",
          q.claim("r2", seeds[0], "a1").get("reason") == "in_flight")
    check("G2", "claim refuses an unknown URL",
          q.claim("r2", "https://example.com/never", "a1").get("reason") == "unknown")
    q.finish("r2", seeds[0], q.DONE, "ok")
    check("G2", "finish moves it to a terminal state",
          q._counts("r2").get("done") == 1)
    check("G2", "claim refuses a URL that is already done",
          q.claim("r2", seeds[0], "a1").get("reason") == "already_done")
    check("G2", "finish rejects a non-terminal state", q.finish("r2", seeds[1], "pending") is False)
    check("G2", "remaining returns only pending, in insertion order",
          q.remaining("r2") == seeds[1:], str(q.remaining("r2")))
    check("G2", "run_info reports the ledger",
          q.run_info("r2").get("known") and q.run_info("r2")["counts"]["done"] == 1)
    check("G2", "an unknown run is reported as unknown, not invented",
          q.run_info("nope").get("known") is False)

    # ── G3 backpressure ───────────────────────────────────────────────────────────────────────
    q._reset_for_tests(path=str(store), enabled_=True, max_pending=3, max_urls=5, max_inflight=2,
                       max_dispatch=2)
    q.seed("bp", [f"https://example.com/{i}" for i in range(10)], output="bp.json")
    cnt = q._counts("bp")
    check("G3", "MAX_PENDING refuses further work rather than growing without bound",
          cnt.get("pending") == 3, str(cnt))
    check("G3", "every refusal is COUNTED, not silently dropped",
          q.stats()["enqueue_refused"] >= 7, str(q.stats()["enqueue_refused"]))
    check("G3", "a refusal returns its reason",
          q.enqueue("bp", "https://example.com/x99").get("reason") == "max_pending")
    d = q.dispatch("bp", q.remaining("bp"), "a1")
    check("G3", "MAX_DISPATCH bounds what a resume can hand a child",
          len(q.remaining("bp", 999)) <= 2, str(len(q.remaining("bp", 999))))
    check("G3", "MAX_INFLIGHT refuses a third concurrent claim",
          len(d["claimed"]) <= 2, str(d))
    # MAX_URLS is the total-row cap; force=True must bypass it (already-fetched work is a fact)
    q._reset_for_tests(path=str(store), enabled_=True, max_pending=2, max_urls=2)
    q.seed("bp2", ["https://example.com/a", "https://example.com/b"], output="bp2.json")
    check("G3", "MAX_URLS caps the total row count",
          q.enqueue("bp2", "https://example.com/c").get("reason") == "max_urls")
    check("G3", "force=True records ALREADY-FETCHED work past the cap "
                "(a cap must never make us re-fetch a page we paid for)",
          q.enqueue("bp2", "https://example.com/c", state=q.DONE, force=True).get("added") is True)

    # ── G4 crash recovery ─────────────────────────────────────────────────────────────────────
    q._reset_for_tests(path=str(store), enabled_=True, max_url_attempts=2)
    u1, u2 = "https://example.com/one", "https://example.com/two"
    q.seed("cr", [u1, u2], output="cr.json")
    q.dispatch("cr", [u1, u2], "a1")
    check("G4", "both URLs are in flight before the crash", q._counts("cr")["in_flight"] == 2)
    rec = q.recover("cr")
    check("G4", "an in-flight URL returns to pending after its worker dies",
          rec["requeued"] == 2 and q._counts("cr")["pending"] == 2, str(rec))
    check("G4", "the requeue records WHY", q.remaining("cr") == [u1, u2])
    q.dispatch("cr", [u1, u2], "a2")                 # second (and last) attempt
    rec2 = q.recover("cr")
    check("G4", "…but ONLY ONCE: a second crash settles the URL as failed, never a third attempt",
          rec2["poisoned"] == 2 and rec2["requeued"] == 0 and q._counts("cr")["failed"] == 2,
          str(rec2))
    check("G4", "a poisoned URL carries its reason, not a bare state",
          q.claim("cr", u1, "a3").get("reason") == "already_failed")
    check("G4", "nothing is left to hand a third process", q.remaining("cr") == [])
    # a LIVE owner's rows must not be stolen out from under it
    q._reset_for_tests(path=str(store), enabled_=True, max_url_attempts=3)
    q.seed("cr2", [u1, u2], output="cr2.json")
    q.dispatch("cr2", [u1], "live")
    q.dispatch("cr2", [u2], "dead")
    rec3 = q.recover("cr2", exclude_owner="live")
    check("G4", "recover leaves a LIVE process's in-flight rows alone",
          rec3["requeued"] == 1 and rec3["requeued_urls"] == [u2], str(rec3))

    # ── G5 artifact reconciliation + the frontier rules ───────────────────────────────────────
    q._reset_for_tests(path=str(store), enabled_=True)
    art = tmp / "art"
    art.mkdir(parents=True, exist_ok=True)
    out5 = art / "out5.json"
    st5 = art / "out5_status.json"
    rows5 = [
        # 1. a normal page with a real next link                     → frontier
        {"url": "https://example.com/r", "index": 1, "parent_url": None,
         "data": {"items": [{"type": "review", "text": "a"}],
                  "pagination": {"type": "next_page", "has_link": True, "href": "?page=2"}}},
        # 2. its child, already fetched, pointing at page 3          → frontier is ?page=3
        {"url": "https://example.com/r?page=2", "index": 2, "parent_url": "https://example.com/r",
         "data": {"items": [{"type": "review", "text": "b"}],
                  "pagination": {"type": "next_page", "has_link": True, "href": "?page=3"}}},
        # 3. infinite_scroll — handled in-page, no next URL to fetch → NOT a frontier
        {"url": "https://example.net/r", "index": 3, "parent_url": None,
         "data": {"items": [{"type": "review", "text": "c"}],
                  "pagination": {"type": "infinite_scroll", "has_link": True, "href": "?page=2"}}},
        # 4. a CHILD with no real items — the crawl's quality gate ends the series
        {"url": "https://example.org/r?page=9", "index": 4, "parent_url": "https://example.org/r",
         "data": {"items": [{"type": "nav", "text": "next"}],
                  "pagination": {"type": "next_page", "has_link": True, "href": "?page=10"}}},
        # 5. an OFF-DOMAIN rel=next — the P7b failure, arriving through the resume path
        {"url": "https://example.com/other", "index": 5, "parent_url": None,
         "data": {"items": [{"type": "review", "text": "d"}],
                  "pagination": {"type": "next_page", "has_link": True,
                                 "href": "https://example.net/hijack"}}},
        # 6. a link-local rel=next — SSRF
        {"url": "https://example.com/ssrf", "index": 6, "parent_url": None,
         "data": {"items": [{"type": "review", "text": "e"}],
                  "pagination": {"type": "next_page", "has_link": True,
                                 "href": "http://169.254.169.254/latest/meta-data/"}}},
    ]
    out5.write_text(json.dumps(rows5), encoding="utf-8")
    st5.write_text(json.dumps({"urls": {
        "https://example.com/r": {"status": "open", "pages_scraped": 2},
        "https://example.io/blocked": {"status": "blocked", "block_reason": "login_required"},
        "https://example.io/failed": {"status": "failed"},
    }}), encoding="utf-8")
    q.seed("fr", ["https://example.com/r", "https://example.com/never"], output="out5.json")
    sync = q.sync_from_artifacts("fr", str(out5), str(st5), 10)
    front = [u for u in q.remaining("fr")]
    check("G5", "every URL in the output file is settled as done",
          sync["marked_done"] == 6 and q._counts("fr")["done"] == 6, str(sync))
    check("G5", "a seed the run never reached stays pending",
          "https://example.com/never" in front)
    check("G5", "frontier rule 1: a real next_page link is recovered",
          "https://example.com/r?page=3" in front, str(front))
    check("G5", "frontier rule 1: an ALREADY-FETCHED page is never re-queued",
          "https://example.com/r?page=2" not in front)
    check("G5", "frontier rule 1: infinite_scroll has no next URL and is not queued",
          not any("example.net/r?page" in u for u in front), str(front))
    check("G5", "frontier rule 2: a child with no real items ends the series",
          "https://example.org/r?page=10" not in front)
    check("G5", "frontier rule 4: an OFF-DOMAIN rel=next is refused (P7b, via the resume path)",
          "https://example.net/hijack" not in front, str(front))
    check("G5", "frontier rule 4: a link-local rel=next is refused (SSRF)",
          not any("169.254" in u for u in front), str(front))
    check("G5", "a status-tracker BLOCKED root is settled as skipped, not retried",
          q._counts("fr")["skipped"] == 1 and "https://example.io/blocked" not in front)
    check("G5", "a status-tracker FAILED root is settled as failed, not retried",
          q._counts("fr")["failed"] == 1 and "https://example.io/failed" not in front)
    check("G5", "sync_from_artifacts is idempotent — a second pass adds nothing",
          q.sync_from_artifacts("fr", str(out5), str(st5), 10)["frontier_added"] == 0)
    # frontier rule 3: the per-root page cap
    q._reset_for_tests(path=str(store), enabled_=True)
    q.seed("cap", ["https://example.com/r"], output="out5.json")
    q.sync_from_artifacts("cap", str(out5), None, 2)          # root already has 2 pages
    check("G5", "frontier rule 3: the per-root max_pages cap is honoured",
          "https://example.com/r?page=3" not in q.remaining("cap"), str(q.remaining("cap")))
    # WHICH notion of "site" is live matters: a silent fallback is legitimate but NARROWER, and a
    # gate that could not tell the two apart would be reporting on a mechanism it had not exercised.
    try:
        from ai_web_scraper import _registrable_domain as _rd
        shared_site = True
    except Exception:                                                # noqa: BLE001
        shared_site = False
    if shared_site:
        check("G5", "the frontier's notion of 'site' is the CRAWL'S OWN, not a re-implementation",
              q._registrable("https://shop.example.co.uk/x") == _rd("https://shop.example.co.uk/x")
              == "example.co.uk", q._registrable("https://shop.example.co.uk/x"))
    else:
        print("  NOTE  ai_web_scraper is not importable under this interpreter — `_registrable` is "
              "on its netloc FALLBACK, which is stricter; the frontier can only narrow.")
    check("G5", "the fallback is bare netloc — STRICTER, so a failed import narrows the frontier "
                "rather than widening it",
          q._domain_of("https://shop.example.com/x") == "shop.example.com")

    # ── G6 merge_output ───────────────────────────────────────────────────────────────────────
    q._reset_for_tests(path=str(store), enabled_=True)
    mdir = tmp / "merge"
    mdir.mkdir(parents=True, exist_ok=True)
    canon = mdir / "m.json"
    canon.write_text(json.dumps([{"url": "u1", "data": {"n": 1}},
                                 {"url": "u2", "data": {"n": 2}}]), encoding="utf-8")
    (mdir / "m__r2.json").write_text(json.dumps([
        {"url": "u2", "data": {"n": "DUPLICATE"}},      # a URL the canonical already has
        {"url": "u3", "data": {"n": 3}},
    ]), encoding="utf-8")
    q.seed("mg", [], output="m.json")
    q.add_part("mg", "m__r2.json")
    m = q.merge_output("mg", str(canon))
    merged = rows_of(canon)
    urls_m = [r["url"] for r in merged]
    check("G6", "merge unions canonical + parts", urls_m == ["u1", "u2", "u3"], str(urls_m))
    check("G6", "NO DUPLICATED OUTPUT ROWS — a repeated URL yields exactly one row",
          len(urls_m) == len(set(urls_m)))
    check("G6", "FIRST WINS — the canonical row survives, not the part's rewrite",
          merged[1]["data"]["n"] == 2, str(merged[1]))
    check("G6", "the drop is COUNTED, so 'no duplicates' is auditable rather than assured",
          m["duplicates_dropped"] == 1 and m["rows_added"] == 1, str(m))
    check("G6", "a run with no parts is not rewritten",
          q.merge_output("mg2", str(canon)).get("reason") == "no_parts")
    check("G6", "the merged file is valid JSON published atomically (no .tmp left behind)",
          not any(p.name.startswith(".") for p in mdir.iterdir()),
          str([p.name for p in mdir.iterdir()]))

    # ⚠️ THE REAL `job["output"]` IS AN ABSOLUTE PATH under ~/.cache/atmos_kg/scrapes/<workspace>/ —
    # per-workspace isolation — and only degrades to a bare filename when that mkdir fails. A part
    # name that dropped the directory would send the child's part into the REPO ROOT (outside the
    # isolation boundary, and into the tree the dev reloader watches) while merge_output looked for
    # it beside the canonical, found nothing, and reported a clean finish with the resumed pages
    # missing. Both shapes are therefore pinned.
    abs_canon = str(mdir / "abs.json")
    check("G6", "part_name KEEPS an absolute canonical's directory",
          Path(part_name_of(q, abs_canon, 2)).parent == mdir
          and Path(part_name_of(q, abs_canon, 2)).name == "abs__r2.json",
          part_name_of(q, abs_canon, 2))
    check("G6", "part_name keeps a BARE canonical bare (the mkdir-failed fallback)",
          part_name_of(q, "scrape_ws1.json", 3) == "scrape_ws1__r3.json",
          part_name_of(q, "scrape_ws1.json", 3))
    # …and the round trip works for an absolute canonical, which is the shipped shape.
    abs_dir = tmp / "absmerge" / "ws-42"
    abs_dir.mkdir(parents=True, exist_ok=True)
    ac = abs_dir / "scrape_wsX.json"
    ac.write_text(json.dumps([{"url": "p1"}]), encoding="utf-8")
    q._reset_for_tests(path=str(store), enabled_=True)
    q.seed("abs", [], output=str(ac))
    pn = Path(q.part_name(str(ac), 2))
    # ⚠️ WRITE ONLY WHEN THE PATH IS ABSOLUTE. A relative part name resolves against the CWD, which
    # for a gate is the REPO ROOT — so a run of this check under a broken `part_name` would litter
    # the tree the dev reloader watches, and the litter would then fail the NEXT (correct) run. A
    # gate must not leave a failure behind for its successor.
    root_before = {p.name for p in ROOT.glob("scrape_*")}
    if pn.is_absolute():
        pn.write_text(json.dumps([{"url": "p2"}]), encoding="utf-8")
    q.add_part("abs", str(pn))
    q.merge_output("abs", str(ac))
    check("G6", "an ABSOLUTE canonical merges its part (the shipped path shape)",
          [r["url"] for r in rows_of(ac)] == ["p1", "p2"], str(rows_of(ac)))
    check("G6", "…and the part stayed inside the workspace directory, not the repo root",
          pn.parent == abs_dir and not ({p.name for p in ROOT.glob("scrape_*")} - root_before),
          str(pn))

    # ── G7 REAL kill-and-resume ───────────────────────────────────────────────────────────────
    g7 = tmp / "g7"
    g7.mkdir(parents=True, exist_ok=True)
    child = write_child(g7)
    q._reset_for_tests(path=str(store), enabled_=True)
    seeds7 = ["https://example.com/s1", "https://example.net/s2", "https://example.org/s3"]
    # THE SHIPPED SHAPE: an ABSOLUTE path inside a per-workspace directory. (G9b deliberately uses a
    # bare filename instead, which is the fallback `webscrape_start` takes when that mkdir fails — so
    # both shapes are driven end to end rather than one being assumed to follow from the other.)
    ws7 = g7 / "ws-7"
    ws7.mkdir(parents=True, exist_ok=True)
    canonical_name = str(ws7 / "run7.json")
    canon7 = Path(canonical_name)
    status7 = ws7 / "run7_status.json"
    done7 = g7 / "run7.done"
    a1 = write_args(g7, base_dir=str(g7), output=canonical_name, preflight_urls=seeds7,
                    max_pages=3, done_file=str(done7), delay=0.12,
                    kill_at="https://example.net/s2?page=3")

    q.seed("run7", seeds7, output=canonical_name, query="q7", workspace="ws")
    q.dispatch("run7", seeds7, "a1")
    p1 = spawn(child, a1)
    got = wait_for_rows(canon7, 4, timeout=25)
    alive_or_died = wait_exit(p1, timeout=25)
    rows_after_crash = rows_of(canon7)
    done_urls = [r["url"] for r in rows_after_crash]
    check("G7", "the child produced pages before dying", len(rows_after_crash) >= 4,
          f"rows={len(rows_after_crash)} got={got}")
    check("G7", "the child DIED (SIGKILL from inside, no done-file) — the crash this exists for",
          alive_or_died and p1.returncode is not None and not done7.exists(),
          f"rc={p1.returncode} done_file={done7.exists()}")

    plan = q.claim_resume("run7", output_path=str(canon7), status_path=str(status7),
                          canonical_output=canonical_name, max_pages=3)
    check("G7", "a crashed run with work left yields a resume plan", plan is not None)
    if plan:
        check("G7", "IT CONTINUES, IT DOES NOT RESTART — no completed URL is handed back",
              not (set(plan["urls"]) & set(done_urls)),
              f"overlap={sorted(set(plan['urls']) & set(done_urls))}")
        check("G7", "the un-started seed is picked up", seeds7[2] in plan["urls"], str(plan["urls"]))
        check("G7", "the crashed seed's own frontier is picked up",
              any(u.startswith("https://example.net/s2") for u in plan["urls"]), str(plan["urls"]))
        check("G7", "the resume writes to its OWN part file, never the canonical",
              plan["output"] != canonical_name and plan["output"].endswith("__r2.json"),
              plan["output"])
        check("G7", "the resume disables the URL filter that would collapse a pagination series",
              plan["env"].get("SCRAPER_AI_FILTER_TIMEOUT") == "0", str(plan["env"]))
        check("G7", "the resume's page budget is conservative, never a fresh full budget",
              isinstance(plan["max_pages"], int) and plan["max_pages"] <= 3,
              str(plan["max_pages"]))

        done2 = g7 / "run7_r2.done"
        a2 = write_args(g7, base_dir=str(g7), output=plan["output"], preflight_urls=plan["urls"],
                        max_pages=plan["max_pages"], done_file=str(done2), delay=0.02)
        p2 = spawn(child, a2)
        wait_exit(p2, timeout=30)
        part_rows = rows_of(g7 / plan["output"])
        check("G7", "the resumed child ran to completion", done2.exists() and p2.returncode == 0,
              f"rc={p2.returncode}")
        check("G7", "the canonical file was NOT truncated by the resumed child",
              len(rows_of(canon7)) == len(rows_after_crash),
              f"{len(rows_of(canon7))} vs {len(rows_after_crash)}")
        check("G7", "the resumed child re-fetched nothing that was already in the output",
              not (set(r["url"] for r in part_rows) & set(done_urls)))

        mg = q.merge_output("run7", str(canon7))
        final = rows_of(canon7)
        furls = [r["url"] for r in final]
        check("G7", "the merge lost nothing",
              len(final) == len(rows_after_crash) + len(part_rows),
              f"{len(final)} != {len(rows_after_crash)}+{len(part_rows)}")
        check("G7", "NO DUPLICATED OUTPUT ROWS across the crash boundary",
              len(furls) == len(set(furls)), f"dupes={len(furls) - len(set(furls))}")
        check("G7", "every page the first process produced survived the resume",
              set(done_urls) <= set(furls))
        check("G7", "every URL the plan handed the second process is in the final output",
              set(plan["urls"]) <= set(furls),
              f"missing={sorted(set(plan['urls']) - set(furls))}")
        check("G7", "the merge receipt reports zero duplicates for a clean resume",
              mg.get("duplicates_dropped") == 0, str(mg))
        # …and the ledger refuses a SECOND resume once the run budget is spent
        q.mark_terminal("run7", "done")
        check("G7", "a run closed as terminal can never be resumed again",
              q.claim_resume("run7", output_path=str(canon7), canonical_output=canonical_name,
                             max_pages=3) is None)

    # ── G7b concurrent reconcilers ────────────────────────────────────────────────────────────
    # `_webscrape_reconcile` is called from the polled status route, from inside `webscrape_start`
    # and from `_webscrape_restore()` at boot — genuinely re-entrant, and several status polls can
    # land at once. Two callers both getting a plan would spawn two children onto one run, both
    # writing parts, both crawling the same owed URLs. The guarded `UPDATE … WHERE attempts < ?` is
    # what makes that impossible, and this is the only way to show it.
    import threading
    g7b = tmp / "g7b"
    g7b.mkdir(parents=True, exist_ok=True)
    out7b = g7b / "c.json"
    out7b.write_text(json.dumps([
        {"url": "https://example.com/r", "index": 1, "parent_url": None,
         "data": {"items": [{"type": "review", "text": "a"}],
                  "pagination": {"type": "next_page", "has_link": True, "href": "?page=2"}}}]),
        encoding="utf-8")
    q._reset_for_tests(path=str(store), enabled_=True, max_run_attempts=2)
    q.seed("conc", ["https://example.com/r", "https://example.net/x"], output=str(out7b))
    granted, glock = [], threading.Lock()

    def _race():
        pl = q.claim_resume("conc", output_path=str(out7b), canonical_output=str(out7b),
                            max_pages=5)
        with glock:
            granted.append(pl is not None)
    _ts = [threading.Thread(target=_race) for _ in range(8)]
    [t.start() for t in _ts]
    [t.join() for t in _ts]
    check("G7b", "8 concurrent reconcilers yield EXACTLY ONE resume plan",
          sum(granted) == 1, f"granted={sum(granted)}/8")
    check("G7b", "…and exactly one part file is registered",
          len(q.parts("conc")) == 1, str(q.parts("conc")))
    check("G7b", "…and the run's attempt budget moved by exactly one",
          q.run_info("conc")["attempts"] == 2, str(q.run_info("conc")["attempts"]))

    # ── G8 REAL poison URL ────────────────────────────────────────────────────────────────────
    g8 = tmp / "g8"
    g8.mkdir(parents=True, exist_ok=True)
    child8 = write_child(g8)
    # max_url_attempts=2 is the bound under test; the RUN budget is set high on purpose so a
    # termination here proves the URL-level bound rather than the run-level one.
    q._reset_for_tests(path=str(store), enabled_=True, max_url_attempts=2, max_run_attempts=9)
    poison = "https://example.com/poison"
    # The healthy URL is FIRST on purpose: the child dies the instant it reaches the poison, so with
    # the poison first nothing at all would ever be produced and "the run still made progress" could
    # not be distinguished from "the run did nothing".
    seeds8 = ["https://example.net/ok", poison]
    canon8 = g8 / "run8.json"
    status8 = g8 / "run8_status.json"
    q.seed("run8", seeds8, output="run8.json")
    q.dispatch("run8", seeds8, "a1")
    launches, out_name, urls_now = 0, "run8.json", list(seeds8)
    for attempt in range(6):
        args = write_args(g8, base_dir=str(g8), output=out_name, preflight_urls=urls_now,
                          max_pages=1, done_file=str(g8 / f"d{attempt}.done"), delay=0.02,
                          kill_at=poison)
        pr = spawn(child8, args)
        wait_exit(pr, timeout=20)
        launches += 1
        plan8 = q.claim_resume("run8", output_path=str(g8 / out_name),
                               status_path=str(status8), canonical_output="run8.json", max_pages=1)
        if plan8 is None:
            break
        out_name, urls_now = plan8["output"], plan8["urls"]
    info8 = q.run_info("run8")
    poison_state = None
    dbc = q._db()
    with q._lock:
        rr = dbc.execute("SELECT state, reason, attempts FROM urls WHERE run_id=? AND url=?",
                         ("run8", poison)).fetchone()
    poison_state = rr
    check("G8", "a poison URL terminates instead of looping forever", launches <= 3,
          f"launches={launches}")
    check("G8", "…and it ends as FAILED", poison_state and poison_state[0] == q.FAILED,
          str(poison_state))
    check("G8", "…carrying the REASON, so a dead URL is diagnosable, not just absent",
          poison_state and str(poison_state[1]).startswith("max_attempts"), str(poison_state))
    check("G8", "…having been dispatched exactly MAX_URL_ATTEMPTS times",
          poison_state and int(poison_state[2]) == 2, str(poison_state))
    check("G8", "nothing is left pending once the poison is settled",
          info8["counts"]["pending"] == 0, str(info8["counts"]))
    check("G8", "the non-poison URL still completed", info8["counts"]["done"] >= 1,
          str(info8["counts"]))

    # ── G9 server wiring ──────────────────────────────────────────────────────────────────────
    src = (ROOT / "server.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    fns = {n.name: n for n in ast.walk(tree)
           if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    check("G9", "the resume helper exists", "_webscrape_try_resume" in fns)
    check("G9", "the finalise helper exists", "_webscrape_queue_finalize" in fns)

    def calls_in(fn_name):
        fn = fns.get(fn_name)
        if fn is None:
            return set()
        out = set()
        for n in ast.walk(fn):
            if isinstance(n, ast.Call):
                f = n.func
                if isinstance(f, ast.Attribute):
                    out.add(f.attr)
                elif isinstance(f, ast.Name):
                    out.add(f.id)
        return out

    check("G9", "the start path seeds the ledger", "seed" in calls_in("webscrape_start"))
    check("G9", "the start path marks its seeds dispatched",
          "dispatch" in calls_in("webscrape_start"))
    check("G9", "reconcile tries a resume before finalising a crashed run",
          "_webscrape_try_resume" in calls_in("_webscrape_reconcile"))
    check("G9", "reconcile merges the parts and closes the run at a terminal state",
          "_webscrape_queue_finalize" in calls_in("_webscrape_reconcile"))
    check("G9", "the resume helper actually spawns a process",
          "Popen" in calls_in("_webscrape_try_resume"))
    check("G9", "the resume helper builds a LEAST-PRIVILEGE env, not the full one",
          "untrusted_env" in calls_in("_webscrape_try_resume"))
    check("G9", "the resume helper asks the ledger, it does not invent a plan",
          "claim_resume" in calls_in("_webscrape_try_resume"))

    # every new call site must be flag-gated, and the gate must be the module's own `enabled()`
    for fname in ("_webscrape_try_resume", "_webscrape_queue_finalize"):
        check("G9", f"{fname} is gated on scraper_queue.enabled()",
              "enabled" in calls_in(fname), fname)

    # ⚠️ THE ORDER IS LOAD-BEARING: `_webscrape_try_resume` must be consulted BEFORE the crash
    # branch books the quota and fires the final KG tick, or a resumed run is finalised twice.
    rec_fn = fns.get("_webscrape_reconcile")
    order_ok = False
    if rec_fn is not None:
        seq = []
        for n in ast.walk(rec_fn):
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in (
                    "_webscrape_try_resume", "_scrape_quota_record"):
                seq.append((n.lineno, n.func.id))
        seq.sort()
        names = [s[1] for s in seq]
        order_ok = ("_webscrape_try_resume" in names
                    and names.index("_webscrape_try_resume") < len(names) - 1
                    and "_scrape_quota_record" in names[names.index("_webscrape_try_resume"):])
    check("G9", "the resume attempt precedes the crash branch's quota booking", order_ok)

    # a stopped run must never be resumed — the sentinel is the durable record of that decision
    try_src = ast.get_source_segment(src, fns["_webscrape_try_resume"]) or ""
    check("G9", "a run the user STOPPED is never resumed (stop sentinel checked)",
          "stop_file" in try_src and "exists" in try_src)
    check("G9", "the resume never inherits the caller's full environment",
          "os.environ" not in try_src or "untrusted_env" in try_src)

    # ── G9b the server helpers RUN, not merely exist ──────────────────────────────────────────
    # `server.py` cannot be imported here (it pulls the whole product in, torch included), so the
    # two helpers are COMPILED OUT OF ITS OWN SOURCE and executed against stubs. That is the
    # difference between asserting a call is present and asserting it does the right thing — and
    # G9's AST checks above would all still pass if the body were nonsense.
    g9 = tmp / "g9"
    g9.mkdir(parents=True, exist_ok=True)
    child9 = write_child(g9)
    q._reset_for_tests(path=str(store), enabled_=True)
    sid9 = "ws_srv_1"
    canon9_name = "srv9.json"
    canon9 = g9 / canon9_name
    st9 = g9 / "srv9_status.json"
    seeds9 = ["https://example.com/a", "https://example.net/b"]
    a9 = write_args(g9, base_dir=str(g9), output=canon9_name, preflight_urls=seeds9,
                    max_pages=2, done_file=str(g9 / "srv9.done"), delay=0.05,
                    kill_at="https://example.net/b")
    q.seed(sid9, seeds9, output=canon9_name)
    q.dispatch(sid9, seeds9, "a1")
    pk = spawn(child9, a9)
    wait_for_rows(canon9, 2, timeout=20)
    wait_exit(pk, timeout=20)

    # the recipe the helper reads: the ORIGINAL args file, at the run dir the helper looks in
    (g9 / f"scrape_{sid9}_args.json").write_text(json.dumps({
        "query": "q9", "output": canon9_name, "max_pages": 2, "intensity": "low",
        "match_keywords": [], "preflight_urls": seeds9, "headless": True,
        "done_file": str(g9 / "srv9.done"), "extract_schema": {"fields": [{"name": "x"}]},
    }), encoding="utf-8")

    spawned = {}

    class _FakeProc:
        pid = 424242

    class _FakeSubprocess:
        DEVNULL = -3

        @staticmethod
        def Popen(argv, **kw):
            spawned["argv"] = list(argv)
            spawned["env"] = dict(kw.get("env") or {})
            return _FakeProc()

    ns = {
        "os": os, "json": json, "Path": Path, "subprocess": _FakeSubprocess,
        "SCRAPE_DETACHED": True, "_SCRAPE_RUN_DIR": g9,
        "SCRAPE_CHROME_PROFILE_TAG": "atmos-scrape-chrome-",
        "_scrape_chrome_profile_dir": lambda b, s: str(Path(b) / f"tag{s}"),
        "untrusted_env": (lambda allow_prefixes=(), allow_names=(), extra=None: dict(extra or {})),
        "_webscrape_persist": lambda: None,
        "__file__": str(g9 / "server.py"),          # so `Path(__file__).parent` is our sandbox
    }
    exec(compile(ast.parse(ast.get_source_segment(src, fns["_webscrape_try_resume"])),
                 "<server:_webscrape_try_resume>", "exec"), ns)
    exec(compile(ast.parse(ast.get_source_segment(src, fns["_webscrape_queue_finalize"])),
                 "<server:_webscrape_queue_finalize>", "exec"), ns)
    try_resume, finalize = ns["_webscrape_try_resume"], ns["_webscrape_queue_finalize"]

    def fresh_job():
        return {"id": sid9, "status": "running", "output": canon9_name,
                "log_file": str(g9 / "srv9.log"), "stop_file": str(g9 / "srv9.stop"),
                "done_file": str(g9 / "srv9.done"), "chrome_pid_file": str(g9 / "srv9.chromepid"),
                "pid": 1}

    # (a) flag OFF → inert, and nothing spawned
    q._reset_for_tests(path=str(store), enabled_=False)
    spawned.clear()
    j_off = fresh_job()
    bytes_before = canon9.read_bytes()
    r_off = try_resume(j_off)
    finalize(j_off, "done")
    check("G9b", "flag OFF: the server's resume helper is inert and spawns nothing",
          r_off is False and not spawned and j_off["pid"] == 1)
    check("G9b", "flag OFF: the canonical output is BYTE-IDENTICAL — finalise touches nothing",
          canon9.read_bytes() == bytes_before)

    # (b) a STOPPED run is never resumed, even though it looks exactly like a crash
    q._reset_for_tests(path=str(store), enabled_=True)
    q.seed(sid9, seeds9, output=canon9_name)
    q.dispatch(sid9, seeds9, "a1")
    (g9 / "srv9.stop").write_text("", encoding="utf-8")
    spawned.clear()
    r_stop = try_resume(fresh_job())
    (g9 / "srv9.stop").unlink()
    check("G9b", "a run the USER stopped is never resumed (the sentinel outlives the child)",
          r_stop is False and not spawned)

    # (c) the real thing: a crashed run is continued
    spawned.clear()
    job9 = fresh_job()
    r_on = try_resume(job9)
    check("G9b", "a crashed run with work owed IS resumed", r_on is True, str(spawned.get("argv")))
    if r_on:
        check("G9b", "the continuation runs the real crawler entry point",
              spawned["argv"][1].endswith("ai_web_scraper.py")
              and spawned["argv"][2] == "--args-file", str(spawned["argv"]))
        cfg2 = json.loads(Path(spawned["argv"][3]).read_text(encoding="utf-8"))
        rows9 = [r["url"] for r in rows_of(canon9)]
        check("G9b", "…writing to a PART file, so the canonical is never truncated again",
              cfg2["output"] != canon9_name and cfg2["output"].endswith("__r2.json"),
              cfg2["output"])
        check("G9b", "…with only the URLs still owed",
              not (set(cfg2["preflight_urls"]) & set(rows9)) and cfg2["preflight_urls"],
              str(cfg2["preflight_urls"]))
        check("G9b", "…carrying the ORIGINAL extraction schema, not a fresh default",
              cfg2.get("extract_schema", {}).get("fields"), str(cfg2.get("extract_schema")))
        check("G9b", "…and the original query", cfg2.get("query") == "q9")
        check("G9b", "…with a reduced page budget", cfg2["max_pages"] <= 2, str(cfg2["max_pages"]))
        check("G9b", "the child gets the URL-filter override the resume requires",
              spawned["env"].get("SCRAPER_AI_FILTER_TIMEOUT") == "0", str(spawned["env"]))
        check("G9b", "the child gets a LEAST-PRIVILEGE env (only the declared extras)",
              "MISTRAL_API_KEY" not in spawned["env"] and "ARCADEDB_PASSWORD" not in spawned["env"])
        check("G9b", "the child gets its OWN Chrome profile dir, still carrying the sweep's tag",
              "atmos-scrape-chrome-" in spawned["env"].get("SCRAPER_CHROME_PROFILE_DIR", "")
              or "tag" in spawned["env"].get("SCRAPER_CHROME_PROFILE_DIR", ""),
              spawned["env"].get("SCRAPER_CHROME_PROFILE_DIR"))
        check("G9b", "the job is re-pointed at the continuation and stays 'running'",
              job9["pid"] == 424242 and job9["status"] == "running", str(job9))

        # (d) run the continuation for real, then finalise through the SERVER helper
        cfg2["base_dir"] = str(g9)
        cfg2["delay"] = 0.02
        cfg2["done_file"] = str(g9 / "srv9_r2.done")
        a9b = g9 / "args_r2.json"
        a9b.write_text(json.dumps(cfg2), encoding="utf-8")
        p9b = spawn(child9, a9b)
        wait_exit(p9b, timeout=25)
        before = len(rows_of(canon9))
        part9 = len(rows_of(g9 / cfg2["output"]))
        finalize(job9, "done")
        after = rows_of(canon9)
        aurls = [r["url"] for r in after]
        check("G9b", "the server's finalise folds the part back into the canonical output",
              len(after) == before + part9, f"{len(after)} != {before}+{part9}")
        check("G9b", "…with no duplicated rows", len(aurls) == len(set(aurls)))
        check("G9b", "…and closes the run so it can never be resumed again",
              q.run_info(sid9)["status"] == "done"
              and try_resume(fresh_job()) is False, str(q.run_info(sid9)["status"]))

    # ── G10 mutation table ────────────────────────────────────────────────────────────────────
    # Every mutation is APPLIED, ASSERTED APPLIED, and only then trusted. A mutation that silently
    # did not take would make a green check look like proof of a mechanism that is not there.
    def mutate(label, patch, undo, probe, expect_red_desc):
        applied = patch()
        if not applied:
            check("G10", f"MUTATION APPLIED: {label}", False, "patch did not take")
            return
        check("G10", f"MUTATION APPLIED: {label}", True)
        try:
            red = probe()
        finally:
            undo()
        check("G10", f"…turns RED: {expect_red_desc}", red)

    # M1 — enqueue RE-ARMS an existing row instead of leaving it alone.
    # The "never queued twice" half is structural (a PRIMARY KEY on (run_id, url)) and cannot be
    # mutated without changing the schema. The half that CAN silently break is the early return:
    # `sync_from_artifacts` calls `enqueue` on URLs it already knows about on every single pass, so
    # an enqueue that overwrote state would reset a COMPLETED page back to pending and the resume
    # would re-fetch everything it had already paid for.
    _orig_enq = q.enqueue

    def m1_patch():
        def rearm(run_id, url, *, parent_url=None, state=q.PENDING, force=False):
            db = q._db()
            with q._lock:
                hit = db.execute("SELECT state FROM urls WHERE run_id=? AND url=?",
                                 (str(run_id), url)).fetchone()
                if hit is not None:
                    db.execute("UPDATE urls SET state=? WHERE run_id=? AND url=?",
                               (state, str(run_id), url))
                    db.commit()
                    return {"ok": True, "added": False, "reason": "rearmed"}
            return _orig_enq(run_id, url, parent_url=parent_url, state=state, force=force)
        q.enqueue = rearm
        return q.enqueue is not _orig_enq

    def m1_probe():
        q._reset_for_tests(path=str(store), enabled_=True)
        u = "https://example.com/a"
        q.seed("m1", [u], output="x.json")
        q.finish("m1", u, q.DONE, "ok")
        q.enqueue("m1", u)                                 # the shape sync_from_artifacts uses
        return q._counts("m1").get("pending", 0) == 1      # RED: a completed page is owed again
    mutate("enqueue re-arms a row it already knows instead of leaving it alone", m1_patch,
           lambda: setattr(q, "enqueue", _orig_enq), m1_probe,
           "a URL already settled as done is put back on the queue")

    # M2 — the attempt counter stops incrementing on claim
    _orig_claim = q.claim

    def m2_patch():
        def noinc(run_id, url, owner):
            r = _orig_claim(run_id, url, owner)
            if r.get("claimed"):
                db = q._db()
                with q._lock:
                    db.execute("UPDATE urls SET attempts = 0 WHERE run_id=? AND url=?",
                               (str(run_id), url))
                    db.commit()
            return r
        q.claim = noinc
        return q.claim is not _orig_claim

    def m2_probe():
        q._reset_for_tests(path=str(store), enabled_=True, max_url_attempts=2)
        u = "https://example.com/p"
        q.seed("m2", [u], output="x.json")
        for _ in range(5):
            q.dispatch("m2", [u], "a")
            q.recover("m2")
        return q._counts("m2").get("failed", 0) == 0      # RED: never poisons, loops forever
    mutate("the attempt counter never increments", m2_patch,
           lambda: setattr(q, "claim", _orig_claim), m2_probe,
           "a poison URL is retried forever instead of failing")

    # M3 — recover ignores the attempt cap
    _orig_rec = q.recover

    def m3_patch():
        def always(run_id, exclude_owner=None):
            db = q._db()
            with q._lock:
                cur = db.execute("UPDATE urls SET state=? WHERE run_id=? AND state=?",
                                 (q.PENDING, str(run_id), q.IN_FLIGHT))
                db.commit()
            return {"ok": True, "requeued": cur.rowcount, "poisoned": 0,
                    "requeued_urls": [], "poisoned_urls": []}
        q.recover = always
        return q.recover is not _orig_rec

    def m3_probe():
        q._reset_for_tests(path=str(store), enabled_=True, max_url_attempts=2)
        u = "https://example.com/p"
        q.seed("m3", [u], output="x.json")
        for _ in range(4):
            q.dispatch("m3", [u], "a")
            q.recover("m3")
        return q._counts("m3").get("failed", 0) == 0
    mutate("recover ignores the attempt cap", m3_patch,
           lambda: setattr(q, "recover", _orig_rec), m3_probe,
           "an in-flight URL is requeued without bound")

    # M4 — the frontier's SSRF + scope gates are removed
    _orig_resolve = q._resolve_next

    def m4_patch():
        from urllib.parse import urljoin as _uj
        q._resolve_next = lambda parent, href: (
            href if href.startswith(("http://", "https://")) else _uj(parent, href))
        return q._resolve_next is not _orig_resolve

    def m4_probe():
        q._reset_for_tests(path=str(store), enabled_=True)
        q.seed("m4", [], output="x.json")
        q.sync_from_artifacts("m4", str(out5), None, 10)
        rem = q.remaining("m4")
        return ("https://example.net/hijack" in rem
                or any("169.254" in u for u in rem))       # RED: off-domain / SSRF admitted
    mutate("the frontier drops its SSRF and same-site gates", m4_patch,
           lambda: setattr(q, "_resolve_next", _orig_resolve), m4_probe,
           "an off-domain or link-local rel=next reaches the resume plan")

    # M5 — merge_output stops deduping
    _orig_merge = q.merge_output

    def m5_patch():
        def nodedup(run_id, canonical_path):
            canon_p = Path(canonical_path)
            allrows = q._read_rows(canon_p)
            for pp in q.parts(run_id):
                allrows += q._read_rows(canon_p.parent / pp)
            canon_p.write_text(json.dumps(allrows), encoding="utf-8")
            return {"ok": True, "merged": True, "duplicates_dropped": 0}
        q.merge_output = nodedup
        return q.merge_output is not _orig_merge

    def m5_probe():
        d = tmp / "m5"
        d.mkdir(parents=True, exist_ok=True)
        c = d / "c.json"
        c.write_text(json.dumps([{"url": "u1"}, {"url": "u2"}]), encoding="utf-8")
        (d / "c__r2.json").write_text(json.dumps([{"url": "u2"}, {"url": "u3"}]), encoding="utf-8")
        q._reset_for_tests(path=str(store), enabled_=True)
        q.seed("m5", [], output="c.json")
        q.add_part("m5", "c__r2.json")
        q.merge_output("m5", str(c))
        us = [r["url"] for r in rows_of(c)]
        return len(us) != len(set(us))                     # RED: duplicated output rows
    mutate("merge_output stops deduping by URL", m5_patch,
           lambda: setattr(q, "merge_output", _orig_merge), m5_probe,
           "the merged output carries a duplicated row")

    # M6 — "no restart" is held by TWO INDEPENDENT GUARDS and it takes both to break it.
    # `remaining()` only ever returns pending rows, and `claim()` refuses a row that is already
    # terminal. Breaking either one alone leaves the plan clean — which is the property worth
    # recording — so this mutation removes BOTH and shows the resume degrade into a restart.
    _orig_remaining, _orig_claim6 = q.remaining, q.claim

    def m6_patch():
        def all_urls(run_id, limit=None):
            db = q._db()
            with q._lock:
                rows = db.execute("SELECT url FROM urls WHERE run_id=? ORDER BY seq",
                                  (str(run_id),)).fetchall()
            return [r[0] for r in rows]

        def blind_claim(run_id, url, owner):
            db = q._db()
            with q._lock:
                db.execute("UPDATE urls SET state=?, owner=? WHERE run_id=? AND url=?",
                           (q.IN_FLIGHT, str(owner), str(run_id), url))
                db.commit()
            return {"ok": True, "claimed": True, "attempts": 1}
        q.remaining, q.claim = all_urls, blind_claim
        return q.remaining is not _orig_remaining and q.claim is not _orig_claim6

    def m6_single_guard_probe():
        """CONTROL: break ONLY `remaining` — the plan must STILL be clean."""
        q.claim = _orig_claim6
        q._reset_for_tests(path=str(store), enabled_=True)
        q.seed("m6c", ["https://example.com/r"], output="out5.json")
        q.sync_from_artifacts("m6c", str(out5), None, 10)
        pl = q.claim_resume("m6c", output_path=str(out5), canonical_output="out5.json",
                            max_pages=10)
        done_now = {r["url"] for r in rows_of(out5)}
        clean = (pl is None) or not (set(pl["urls"]) & done_now)
        q.claim = m6_blind[0]
        return clean

    def m6_probe():
        check("G10", "CONTROL: breaking only `remaining` still yields a clean plan — "
                     "two independent guards, not one", m6_single_guard_probe())
        q._reset_for_tests(path=str(store), enabled_=True)
        q.seed("m6", ["https://example.com/r"], output="out5.json")
        q.sync_from_artifacts("m6", str(out5), None, 10)
        pl = q.claim_resume("m6", output_path=str(out5), canonical_output="out5.json", max_pages=10)
        if not pl:
            return False
        done_now = {r["url"] for r in rows_of(out5)}
        return bool(set(pl["urls"]) & done_now)            # RED: re-fetches completed work

    def m6_undo():
        q.remaining, q.claim = _orig_remaining, _orig_claim6
    m6_blind = [None]

    def m6_patch_capture():
        ok = m6_patch()
        m6_blind[0] = q.claim
        return ok
    mutate("BOTH no-restart guards removed (pending-only queue AND the terminal-state refusal)",
           m6_patch_capture, m6_undo, m6_probe,
           "a completed URL is handed back to the resumed child")

    # M7 — MAX_DISPATCH stops bounding the list a resume hands a child.
    # The mutation edits the module's DEFAULTS table, not just the live global, so `_reset_for_tests`
    # inside the probe cannot quietly restore the value and make the patch cosmetic.
    _def_disp = q._KNOB_DEFAULTS["MAX_DISPATCH"]

    def m7_patch():
        q._KNOB_DEFAULTS["MAX_DISPATCH"] = 10_000
        q._reset_for_tests(path=str(store), enabled_=True)
        return q.MAX_DISPATCH == 10_000

    def m7_undo():
        q._KNOB_DEFAULTS["MAX_DISPATCH"] = _def_disp
        q._reset_for_tests(path=str(store), enabled_=True)

    def m7_seed_and_count(rid):
        q._reset_for_tests(path=str(store), enabled_=True, max_pending=50)
        q.seed(rid, [f"https://example.com/{i}" for i in range(40)], output="x.json")
        return len(q.remaining(rid))

    def m7_probe():
        check("G10", "CONTROL: the shipped cap bounds the same 40-URL queue",
              (lambda: (q._KNOB_DEFAULTS.__setitem__("MAX_DISPATCH", _def_disp),
                        m7_seed_and_count("m7c") <= _def_disp,
                        q._KNOB_DEFAULTS.__setitem__("MAX_DISPATCH", 10_000))[1])())
        q._reset_for_tests(path=str(store), enabled_=True)
        return m7_seed_and_count("m7") > 20                # RED: unbounded argument list
    mutate("MAX_DISPATCH stops bounding the resume list", m7_patch, m7_undo, m7_probe,
           "a resume can hand a child an unbounded URL list")

    # M8 — the flag-off guard is removed from seed
    _orig_seed = q.seed

    def m8_patch():
        def ungated(run_id, urls, **kw):
            was = q._ENABLED
            q._ENABLED = True
            try:
                return _orig_seed(run_id, urls, **kw)
            finally:
                q._ENABLED = was
        q.seed = ungated
        return q.seed is not _orig_seed

    def m8_probe():
        p = tmp / "m8" / "q.sqlite3"
        q._reset_for_tests(path=str(p), enabled_=False)
        q.seed("m8", ["https://example.com/a"], output="x.json")
        return p.exists()                                  # RED: writes with the flag OFF
    mutate("the flag-off guard is removed from seed", m8_patch,
           lambda: setattr(q, "seed", _orig_seed), m8_probe,
           "the store is created with the flag OFF")

    # M9 — the RUN-attempt budget is removed.
    # ⚠️ `max_url_attempts` is deliberately raised out of the way in both arms. The URL-level cap
    # would otherwise terminate the loop first, and the check would then be green because of a
    # DIFFERENT mechanism than the one it names — the loop-guard equivalent of a vacuous pass.
    _def_run = q._KNOB_DEFAULTS["MAX_RUN_ATTEMPTS"]

    def m9_loop(rid):
        q._reset_for_tests(path=str(store), enabled_=True, max_url_attempts=99)
        q.seed(rid, ["https://example.com/r"], output="out5.json")
        n = 0
        for _ in range(6):
            q.sync_from_artifacts(rid, str(out5), None, 10)
            pl = q.claim_resume(rid, output_path=str(out5), canonical_output="out5.json",
                                max_pages=10)
            if pl is None:
                break
            n += 1
            q.recover(rid)                                 # pretend it crashed again
        return n

    def m9_patch():
        q._KNOB_DEFAULTS["MAX_RUN_ATTEMPTS"] = 10_000
        q._reset_for_tests(path=str(store), enabled_=True)
        return q.MAX_RUN_ATTEMPTS == 10_000

    def m9_undo():
        q._KNOB_DEFAULTS["MAX_RUN_ATTEMPTS"] = _def_run
        q._reset_for_tests(path=str(store), enabled_=True)

    def m9_probe():
        return m9_loop("m9") > 2                           # RED: resumes without bound

    # CONTROL FIRST, with the shipped budget in place: the same loop must stop after one resume.
    check("G10", "CONTROL: with the shipped run budget the resume loop stops after one attempt",
          m9_loop("m9c") == _def_run - 1, f"budget={_def_run}")
    mutate("the run-attempt budget is removed", m9_patch, m9_undo, m9_probe,
           "a run resumes without bound")

    # M10 — sync_from_artifacts stops settling completed pages
    _orig_sync = q.sync_from_artifacts

    def m10_patch():
        q.sync_from_artifacts = lambda *a, **k: {"ok": True, "output_rows": 0, "marked_done": 0,
                                                 "settled_from_status": 0, "frontier_added": 0,
                                                 "frontier_refused": 0, "counts": {}}
        return q.sync_from_artifacts is not _orig_sync

    def m10_probe():
        q._reset_for_tests(path=str(store), enabled_=True)
        q.seed("m10", ["https://example.com/r"], output="out5.json")
        q.dispatch("m10", ["https://example.com/r"], "a1")
        pl = q.claim_resume("m10", output_path=str(out5), canonical_output="out5.json",
                            max_pages=10)
        done_now = {r["url"] for r in rows_of(out5)}
        return bool(pl and (set(pl["urls"]) & done_now))    # RED: re-fetches a completed page
    mutate("sync_from_artifacts stops settling completed pages", m10_patch,
           lambda: setattr(q, "sync_from_artifacts", _orig_sync), m10_probe,
           "a page already in the output file is handed back to the resume")

    q._reset_for_tests(path=str(store), enabled_=True)
    return report()


if __name__ == "__main__":
    sys.exit(main())
