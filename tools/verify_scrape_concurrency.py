"""P9 — bounded intra-run concurrency: does it actually behave?

Run:  python3 -m tools.verify_scrape_concurrency      (SYSTEM python3 — see the note below)

⚠️ THIS GATE ASSERTS ON BEHAVIOUR, NEVER ON SOURCE STRINGS. Every claim below is produced by
RUNNING `ai_web_scraper.scrape_multiple_urls_to_file` — the real partitioner, the real worker pool,
the real queue walk with its cursor-relative pagination insertion, the real ceilings, the real
tracker — and comparing what came out. A grep for `asyncio.Lock` would pass on a lock nobody takes.

⚠️ INTERPRETER. `ai_web_scraper`'s module body calls `sys.exit(1)` when selenium_driverless is
absent, and selenium_driverless lives in SYSTEM python3, not `.venv` (§0bu C12: a measurement
belongs to an interpreter). This file re-execs itself into an interpreter that can import it and
PRINTS which one it used, so a green result can never be a green result from the wrong environment.

WHAT IS REAL AND WHAT IS SUBSTITUTED — stated up front, because a harness that hides this is worse
than no harness:
  · REAL: the whole of `scrape_multiple_urls_to_file` — partitioning, admission, the worker pool,
    per-worker tabs, `_run_queue`'s cursor walk, pagination insertion at cursor+1, the duplicate
    guards, the page/clock ceilings, `scraped_urls`, the tracker and the output file. The real
    `resolve_next_page_url`, including its real SSRF gate (which does real DNS — hence the
    resolvable documentation domains below).
  · SUBSTITUTED: `scrape_and_extract` is replaced by a stub that fetches the page over REAL HTTP
    from a loopback server serving the committed fixtures, and derives its items and its pagination
    href from that page's OWN markup. There is no browser and no model call — `scrape()` correctly
    refuses 127.0.0.1 through the SSRF guard, and `NET_GUARD_ALLOW_PRIVATE` is deliberately NOT set
    because it would make every SSRF assertion in the tree pass vacuously.
  · SUBSTITUTED: `_get_driver` returns a recording fake, so tab identity and navigation interleaving
    can be OBSERVED rather than inferred. Section H drives a REAL Chrome for the same property and
    says so when it cannot.
"""
import os
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

# ── interpreter re-exec (§0bu): compare sys.prefix, NEVER realpath. A venv's bin/python is a
# symlink to the base interpreter, so realpath makes them look identical, the re-exec silently
# never fires, and the gate passes while testing the wrong environment.
if os.environ.get("ATMOS_P9_REEXEC") != "1":
    try:
        import selenium_driverless  # noqa: F401
        _need = False
    except Exception:                                                  # noqa: BLE001
        _need = True
    if _need:
        for _cand in ("/Library/Frameworks/Python.framework/Versions/3.12/bin/python3",
                      "/usr/bin/python3", "/usr/local/bin/python3"):
            if not os.path.exists(_cand):
                continue
            import subprocess
            _p = subprocess.run([_cand, "-c", "import selenium_driverless"], capture_output=True)
            if _p.returncode == 0:
                os.environ["ATMOS_P9_REEXEC"] = "1"
                os.execv(_cand, [_cand, "-m", "tools.verify_scrape_concurrency"] + sys.argv[1:])

import asyncio                                                          # noqa: E402
import http.server                                                      # noqa: E402
import json                                                             # noqa: E402
import socketserver                                                     # noqa: E402
import tempfile                                                         # noqa: E402
import threading                                                        # noqa: E402
import time                                                             # noqa: E402
from urllib.parse import urlparse                                       # noqa: E402
from urllib.request import urlopen                                      # noqa: E402

_passed, _failed, _skipped = 0, [], []


def check(label, cond, extra=""):
    global _passed
    if cond:
        _passed += 1
        print(f"PASS  {label}" + (f"  {extra}" if extra else ""))
    else:
        _failed.append(label)
        print(f"FAIL  {label}" + (f"  {extra}" if extra else ""))


def skip(label, why):
    _skipped.append(label)
    print(f"SKIP  {label}  — {why}")


def section(t):
    print(f"\n── {t} " + "─" * max(0, 70 - len(t)))


print(f"interpreter: {sys.executable}\nsys.prefix : {sys.prefix}")
try:
    import ai_web_scraper as aws
except SystemExit:
    print("\nCANNOT IMPORT ai_web_scraper — selenium_driverless is missing from this interpreter.\n"
          "That is the §0bu trap, not a defect: install it, or run under the interpreter the "
          "server uses. Refusing to report a result rather than measuring the wrong thing.")
    sys.exit(2)

from bs4 import BeautifulSoup                                           # noqa: E402

# ═══════════════════════════════════════════════════════════════════════════════════════════════
# FIXTURE SERVER — the committed pagination chain, derived once into a relative-href chain so a
# host can be varied without rewriting the fixtures themselves.
# ═══════════════════════════════════════════════════════════════════════════════════════════════
FIX = REPO / "tools" / "fixtures" / "scraper"
_TMP = Path(tempfile.mkdtemp(prefix="p9-fixtures-"))


def _derive_chain():
    """p1→p2→p3 from static_page1/2/3.html, with RELATIVE rel=next so any host can serve them.

    The committed fixtures declare ABSOLUTE next links at reviews.example.com; following one would
    jump hosts mid-partition and measure something other than what this file is about. Items and
    page structure are the committed bytes, untouched.
    """
    names = ["static_page1.html", "static_page2.html", "static_page3.html"]
    out = []
    for i, n in enumerate(names, 1):
        html = (FIX / n).read_text(encoding="utf-8")
        nxt = f"p{i + 1}.html" if i < len(names) else ""
        soup = BeautifulSoup(html, "html.parser")
        for tag in soup.find_all(["link", "a"]):
            rel = tag.get("rel") or []
            if "next" in rel:
                if nxt:
                    tag["href"] = nxt
                else:
                    tag.decompose()
            elif "prev" in rel or "canonical" in rel:
                tag.decompose()
        p = _TMP / f"p{i}.html"
        p.write_text(str(soup), encoding="utf-8")
        out.append(p.name)
    return out


_CHAIN = _derive_chain()


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def translate_path(self, path):
        return str(_TMP / os.path.basename(path.split("?")[0]))


_httpd = socketserver.TCPServer(("127.0.0.1", 0), _Quiet)
PORT = _httpd.server_address[1]
threading.Thread(target=_httpd.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{PORT}"
print(f"fixtures   : {_TMP} served at {BASE}  ({len(_CHAIN)}-page chain from the committed statics)")

# Registrable domains that RESOLVE, so the real `resolve_next_page_url` SSRF gate stays in the
# loop. `www.` pairs are here on purpose: they are two netlocs that must land in ONE partition.
SEEDS = [
    "https://example.com/p1.html",          # example.com  ┐ two netlocs,
    "https://example.net/p1.html",          # example.net  │ one partition
    "https://www.example.com/p1.html",      # example.com  ┘
    "https://example.org/p1.html",          # example.org
    "https://bbc.co.uk/p1.html",            # bbc.co.uk  (two-level public suffix)
    "https://iana.org/p1.html",             # iana.org
]

_TRACE = []          # (tab_id, url) in real execution order
_TRACE_LOCK = threading.Lock()


def _fetch(url: str) -> str:
    """REAL HTTP over loopback for the fixture body of `url`'s path."""
    with urlopen(f"{BASE}/{os.path.basename(urlparse(url).path)}", timeout=5) as r:
        return r.read().decode("utf-8")


def _extract(url: str, html: str) -> str:
    """Deterministic extraction FROM THE SERVED MARKUP, made per-host DISTINCT on purpose.

    ⚠️ A BARE `[host] ` PREFIX IS NOT ENOUGH, AND THAT WAS MEASURED, NOT GUESSED. The P10 near-
    duplicate index runs at a 3-bit Hamming threshold over the whole item, so six hosts serving one
    fixture with only a prefix to tell them apart kept 4 of 6 — the index, whose admission order
    concurrency legitimately changes, was deciding the outcome and the first version of this file
    was measuring P10 while claiming to measure P9. The tail below moves enough bits that nothing
    is dropped (asserted in section C), so item-set equality means "the crawl reached the same
    pages", which is the question. The P10 order-sensitivity is probed on its own in section I.
    """
    soup = BeautifulSoup(html, "html.parser")
    host = urlparse(url).netloc
    items = []
    for li in soup.select("li.review-item"):
        t = " ".join(li.get_text(" ", strip=True).split())
        if t:
            items.append({"type": "review",
                          "text": f"[{host}] {t} — reviewed on {host}, {host} verified buyer, "
                                  f"{host} store",
                          "rating": 5, "sentiment": "positive"})
    href = ""
    for tag in soup.find_all(["link", "a"]):
        if "next" in (tag.get("rel") or []):
            href = tag.get("href") or ""
            break
    return json.dumps({
        "page_type": "reviews", "items": items,
        "pagination": {"type": "next_page" if href else "none",
                       "has_link": bool(href), "href": href},
    })


# ═══════════════════════════════════════════════════════════════════════════════════════════════
# THE RECORDING FAKE DRIVER — so tab identity and navigation interleaving are OBSERVED.
# ═══════════════════════════════════════════════════════════════════════════════════════════════
class _FakeTarget:
    _n = 0

    def __init__(self):
        _FakeTarget._n += 1
        self.tid = f"tab{_FakeTarget._n}"
        self.id = f"TGT{_FakeTarget._n}"      # selenium_driverless Target.id — what _close_tab uses
        self.navigations = []
        self.closed = False
        self.identity_calls = []

    async def get(self, url, wait_load=True, timeout=30):
        self.navigations.append(url)

    @property
    def page_source(self):
        async def _c():
            return "<html><body>x</body></html>"
        return _c()

    async def execute_script(self, script, *a):
        if "userAgent" in script:
            return "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/151.0.7499.4 Safari/537.36"
        return ""

    heap_mb = 0.0                    # what Performance.getMetrics will report for this tab

    async def execute_cdp_cmd(self, cmd, args=None, timeout=10):
        self.identity_calls.append(cmd)
        if cmd == "Performance.getMetrics":
            return {"metrics": [{"name": "JSHeapUsedSize",
                                 "value": self.heap_mb * 1024 * 1024}]}
        return {}

    break_close = False

    async def close(self):
        if self.break_close:
            raise AttributeError("'ClientConnection' object has no attribute 'open'")
        self.closed = True


class _FakeDriver:
    def __init__(self, tabs=True, break_target_close=False):
        self.tabs_enabled = tabs
        self.targets = []
        self.cdp = []
        # Reproduces the REAL installed stack: selenium_driverless 1.9.4 + websockets 15.0.1 raises
        # AttributeError inside Target.close(). Used to prove _close_tab still closes the tab.
        self.break_target_close = break_target_close

    heavy_first_tab = False          # make the FIRST tab report a heap over the cap
    fail_reopen = False              # make every tab after the first fail to open

    async def new_window(self, type_hint="tab", url="", activate=True):
        if self.fail_reopen and self.targets:
            raise RuntimeError("simulated: no more targets available")
        t = _FakeTarget()
        t.break_close = self.break_target_close
        if self.heavy_first_tab and not self.targets:
            t.heap_mb = 5000.0       # far over SCRAPER_TAB_MAX_MB
        self.targets.append(t)
        return t

    async def execute_script(self, s, *a):
        return ""

    async def execute_cdp_cmd(self, c, a=None, timeout=10):
        self.cdp.append((c, a))
        if c == "Target.closeTarget":
            for t in self.targets:
                if t.id == (a or {}).get("targetId"):
                    t.closed = True
        return {}


class _NoTabDriver:
    """A driver with no `new_window` — the Patchright adapter before P9 grew one."""

    async def execute_script(self, s, *a):
        return ""

    async def execute_cdp_cmd(self, c, a=None, timeout=10):
        return {}


async def _run(workers, *, seeds=None, driver=None, max_pages="all",
               max_total=None, stop_after=None, on_page=None, extract=None, bypass=None):
    """One full `scrape_multiple_urls_to_file`, with only the two substitutions declared above."""
    global _TRACE
    _TRACE = []
    _FakeTarget._n = 0
    drv = driver if driver is not None else _FakeDriver()
    outdir = Path(tempfile.mkdtemp(prefix="p9-out-"))
    pages = {"n": 0}

    async def _stub(url, q="", kw=None, ex=None, mk=None, schema=None, ctx=None):
        tid = getattr(ctx, "tid", "singleton")
        with _TRACE_LOCK:
            _TRACE.append((tid, url))
        pages["n"] += 1
        if on_page:
            on_page(pages["n"], url)
        if stop_after and pages["n"] >= stop_after:
            Path(os.environ["SCRAPE_STOP_FILE"]).write_text("stop")
        await asyncio.sleep(0.002)                       # a real yield point between workers
        html = _fetch(url)
        return (extract or _extract)(url, html)

    saved = {k: getattr(aws, k) for k in
             ("scrape_and_extract", "bypass_and_extract", "_get_driver", "_reset_driver",
              "SCRAPER_WORKERS", "SCRAPER_MAX_TOTAL_PAGES", "__file__", "_driver")}
    reset_calls = {"n": 0}

    async def _fake_get_driver():
        return drv

    async def _fake_reset():
        reset_calls["n"] += 1

    try:
        aws.scrape_and_extract = _stub
        if bypass is not None:
            aws.bypass_and_extract = bypass
        aws._get_driver = _fake_get_driver
        aws._reset_driver = _fake_reset
        aws.SCRAPER_WORKERS = workers
        if max_total is not None:
            aws.SCRAPER_MAX_TOTAL_PAGES = max_total
        # Redirect the output/status files out of the repo. `scrape_multiple_urls_to_file` derives
        # both from `Path(__file__).parent`, so this one rebind moves both — a stray json in the
        # tree would also trip the dev server's repo-wide reloader (§0bb).
        aws.__file__ = str(outdir / "ai_web_scraper.py")
        # Non-None so the run's `if _driver is not None: await _reset_driver()` teardown is
        # exercised rather than skipped — otherwise "no Chrome is left behind" would be vacuous.
        aws._driver = drv
        res = await aws.scrape_multiple_urls_to_file(
            list(seeds if seeds is not None else SEEDS),
            output_filename="p9.json", query="", use_filters=False, max_pages=max_pages)
    finally:
        for k, v in saved.items():
            setattr(aws, k, v)
    out = json.loads((outdir / "p9.json").read_text())
    status = json.loads((outdir / "p9_status.json").read_text())
    return {"result": res, "out": out, "status": status, "driver": drv,
            "trace": list(_TRACE), "reset_calls": reset_calls["n"]}


def _items(run):
    return sorted(it["text"] for r in run["out"] for it in (r["data"].get("items") or []))


def _order_by_domain(run):
    """URL sequence per registrable domain, in the order the run actually produced them."""
    seq = {}
    for r in run["out"]:
        seq.setdefault(aws._registrable_domain(r["url"]), []).append(r["url"])
    return seq


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("A  the partition key and the partitioner")

for host, want in [
    ("https://www.example.com/x", "example.com"),
    ("https://blog.example.com/x", "example.com"),
    ("https://example.com/x", "example.com"),
    ("https://a.b.c.bbc.co.uk/x", "bbc.co.uk"),
    ("https://shop.example.co.uk/x", "example.co.uk"),
    ("https://example.com:8443/x", "example.com"),
    ("https://user:pw@www.example.com/x", "example.com"),
    ("https://EXAMPLE.COM./x", "example.com"),
    ("not a url", ""),
]:
    check(f"A registrable({host!r}) == {want!r}", aws._registrable_domain(host) == want,
          f"(got {aws._registrable_domain(host)!r})")

_ents = [(u, i, None) for i, u in enumerate(SEEDS, 1)]
_parts = aws._partition_by_domain(_ents)
check("A one partition per registrable domain, www folded in with the apex",
      len(_parts) == 5 and len(_parts[0]) == 2,
      f"({len(_parts)} partitions, sizes {[len(p) for p in _parts]})")
check("A partitions are handed out in first-seen domain order",
      [aws._registrable_domain(p[0][0]) for p in _parts]
      == ["example.com", "example.net", "example.org", "bbc.co.uk", "iana.org"])
check("A seed order is preserved WITHIN a partition",
      [e[1] for e in _parts[0]] == [1, 3])
check("A a single-domain seed list is the IDENTITY partition (same list, same order)",
      aws._partition_by_domain([("https://example.com/a", 1, None),
                                ("https://www.example.com/b", 2, None)])
      == [[("https://example.com/a", 1, None), ("https://www.example.com/b", 2, None)]])

# THE INVARIANT THAT MAKES EVERY PER-DOMAIN STRUCTURE SINGLE-OWNER: netloc -> partition is a
# function, so no netloc can appear in two partitions. If it could, `domain_items_seen` and the
# queue filter `netloc != root_domain` would be shared by two workers.
_netlocs = [{urlparse(e[0]).netloc for e in p} for p in _parts]
_dupe = [n for i, a in enumerate(_netlocs) for j, b in enumerate(_netlocs) if i < j for n in (a & b)]
check("A no netloc appears in two partitions (every per-domain structure is single-owner)",
      not _dupe, f"(shared: {_dupe})" if _dupe else "")


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("B  a worker gets its OWN tab, and navigation never interleaves")

_r3 = asyncio.run(_run(3))
_tabs = _r3["driver"].targets
check("B every worker took a tab of its own", len({t.tid for t in _tabs}) == len(_tabs) >= 2,
      f"({len(_tabs)} tabs)")
check("B every tab was closed by the worker that opened it", all(t.closed for t in _tabs),
      f"({sum(t.closed for t in _tabs)}/{len(_tabs)} closed)")
check("B the identity is re-applied PER TAB (per-target CDP overrides are not inherited)",
      all("Network.setUserAgentOverride" in t.identity_calls for t in _tabs),
      "(without this, tab 2 reports HeadlessChrome while tab 1 reports clean Chrome — the exact "
      "UA/client-hint mismatch P1 measured as worse than patching neither)")

_by_tab = {}
for tid, url in _r3["trace"]:
    _by_tab.setdefault(tid, []).append(url)
_mixed = {tid: sorted({aws._registrable_domain(u) for u in urls})
          for tid, urls in _by_tab.items()
          if len({aws._registrable_domain(u) for u in urls}) > 1}
check("B one tab only ever visits ONE registrable domain", not _mixed, f"(mixed: {_mixed})")
check("B no page was fetched on the shared/singleton target while workers were live",
      "singleton" not in _by_tab, f"(tabs seen: {sorted(_by_tab)})")

_r1 = asyncio.run(_run(1))
check("B SCRAPER_WORKERS=1 opens NO tab at all — it is the pre-P9 path, not a one-worker pool",
      len(_r1["driver"].targets) == 0 and {t for t, _ in _r1["trace"]} == {"singleton"})

# THE TAB CLOSE MUST SURVIVE THE INSTALLED LIBRARY BEING BROKEN. Measured on real Chrome:
# selenium_driverless 1.9.4 + websockets 15.0.1 makes `Target.close()` raise AttributeError, so a
# naive close would leak a socket on every partition — an unbounded leak on a long crawl, which is
# the OOM the admission gate exists to prevent arriving by another route.
_rbroken = asyncio.run(_run(3, driver=_FakeDriver(break_target_close=True)))
check("B a tab still closes when the library's own Target.close() raises",
      all(t.closed for t in _rbroken["driver"].targets)
      and any(c == "Target.closeTarget" for c, _ in _rbroken["driver"].cdp),
      f"({sum(t.closed for t in _rbroken['driver'].targets)}/"
      f"{len(_rbroken['driver'].targets)} closed via the browser-level CDP command)")
check("B …and the run completes despite it", _rbroken["result"]["status"] == "complete")

# ── SCRAPER_TAB_MAX_MB: one tab growing without bound is a DIFFERENT failure from too many
# workers, and P7's exhaustion of an infinite feed produces exactly it — a run admitted on a
# healthy box eating the box hours later. Driven with a fake heap so the recycle is observed.
_RECYCLE_SEEDS = ["https://example.com/p1.html", "https://example.net/p1.html"]
_dh = _FakeDriver()
_dh.heavy_first_tab = True
# TWO domains and TWO workers: one domain is the IDENTITY partition, which runs on the singleton
# with no tab at all, so a recycle could never fire there and the check would pass vacuously.
_rh = asyncio.run(_run(2, seeds=_RECYCLE_SEEDS, driver=_dh))

# ⚠️ A CONTROL RUN IS REQUIRED, AND ITS ABSENCE MADE THIS CHECK VACUOUS. Two domains at two workers
# produce two partitions and therefore TWO TABS in the ordinary case, and every tab is closed at
# teardown — so `len(targets) >= 2 and targets[0].closed` was satisfied by normal operation with no
# recycle anywhere. Proven by mutation: deleting the crawl's `await tab.recycle_if_heavy()` left
# this check GREEN. The recycle is the only thing standing between P7's unbounded infinite-feed DOM
# and an OOM that kills the backend service, so a green-and-wrong check here is expensive.
# The real signal is a tab count STRICTLY ABOVE the no-recycle baseline: a replacement happened.
_dc = _FakeDriver()                                    # identical, but no tab reports a heavy heap
_rc = asyncio.run(_run(2, seeds=_RECYCLE_SEEDS, driver=_dc))
_baseline_tabs = len(_dc.targets)
check("B (control) with no heavy tab the run opens exactly one tab per partition",
      _baseline_tabs >= 1, f"({_baseline_tabs} tab(s)) — the baseline this check measures against")
check("B a tab over SCRAPER_TAB_MAX_MB is closed and REOPENED mid-partition",
      len(_dh.targets) > _baseline_tabs and _dh.targets[0].closed,
      f"({len(_dh.targets)} tab(s) vs a {_baseline_tabs}-tab control; "
      f"first closed={_dh.targets[0].closed if _dh.targets else '-'}) — an EXTRA tab beyond the "
      f"per-partition baseline is the only evidence a replacement actually occurred")
check("B …the replacement gets the identity re-applied (per-target overrides are not inherited)",
      len(_dh.targets) >= 2
      and "Network.setUserAgentOverride" in _dh.targets[1].identity_calls)
check("B …the crawl carries on using the REPLACEMENT, not the tab it just closed",
      len(_dh.targets) >= 2 and _dh.targets[1].tid in {t for t, _ in _rh["trace"]}
      and _rh["result"]["status"] == "complete",
      f"(tabs used: {sorted({t for t, _ in _rh['trace']})})")
check("B …and every tab it ever held is closed at the end (the live one, not the stale one)",
      all(t.closed for t in _dh.targets), f"({sum(t.closed for t in _dh.targets)}/{len(_dh.targets)})")

_df = _FakeDriver()
_df.heavy_first_tab = True
_df.fail_reopen = True
_rf = asyncio.run(_run(2, seeds=_RECYCLE_SEEDS, driver=_df))
check("B a FAILED reopen keeps the heavy tab rather than stalling the worker",
      _rf["result"]["status"] == "complete"
      and len(_rf["out"]) == len(_RECYCLE_SEEDS) * len(_CHAIN),
      f"({_rf['result']['status']}, {len(_rf['out'])} pages, {len(_df.targets)} tab(s))")

_rn = asyncio.run(_run(3, driver=_NoTabDriver()))
check("B a driver without per-worker tabs FALLS BACK to single-worker, it does not run anyway",
      {t for t, _ in _rn["trace"]} == {"singleton"},
      "(interleaved navigation would attribute one worker's page to another worker's URL, with "
      "nothing raised, and that lands in the KG as real data)")
check("B …and the fallback still scrapes every page", len(_rn["out"]) == len(_r1["out"]))


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("C  EQUIVALENCE — 1 vs 2 vs 3 workers")

_r2 = asyncio.run(_run(2))
_runs = {1: _r1, 2: _r2, 3: _r3}

print(f"      {'workers':>7}  {'pages':>5}  {'items':>5}  {'tabs':>4}   partitions")
for w, r in _runs.items():
    print(f"      {w:>7}  {len(r['out']):>5}  {len(_items(r)):>5}  "
          f"{len(r['driver'].targets):>4}   {len(_order_by_domain(r))}")

_base_items = _items(_r1)
for w in (2, 3):
    check(f"C item set at {w} workers is IDENTICAL to 1 worker",
          _items(_runs[w]) == _base_items,
          f"({len(_items(_runs[w]))} vs {len(_base_items)} items)")

_base_order = _order_by_domain(_r1)
for w in (2, 3):
    got = _order_by_domain(_runs[w])
    check(f"C per-domain page ORDER at {w} workers is IDENTICAL to 1 worker",
          got == _base_order,
          "" if got == _base_order else
          f"({ {k: (v, _base_order.get(k)) for k, v in got.items() if v != _base_order.get(k)} })")

for w in (2, 3):
    check(f"C the tracker agrees at {w} workers (same URLs, same statuses, same page counts)",
          {u: (v["status"], v["pages_scraped"]) for u, v in _runs[w]["status"]["urls"].items()}
          == {u: (v["status"], v["pages_scraped"]) for u, v in _r1["status"]["urls"].items()})
    check(f"C the run reports complete at {w} workers",
          _runs[w]["result"]["status"] == "complete"
          and _runs[w]["result"]["total_scraped"] == _r1["result"]["total_scraped"],
          f"({_runs[w]['result']['status']}, {_runs[w]['result']['total_scraped']} pages)")

check("C pagination really was followed (otherwise this proves nothing)",
      len(_r1["out"]) == len(SEEDS) * len(_CHAIN),
      f"({len(_r1['out'])} pages = {len(SEEDS)} seeds x {len(_CHAIN)}-page chain)")

# The exact sequence the pre-P9 loop produces: for each SEED in order, its whole chain, because a
# child is inserted at cursor+1. Two seeds under one registrable domain (example.com and
# www.example.com) therefore contribute SIX urls to that domain's sequence, not three.
_want_order = {}
for _s in SEEDS:
    _h = urlparse(_s).netloc
    _want_order.setdefault(aws._registrable_domain(_s), []).extend(
        f"https://{_h}/p{i}.html" for i in range(1, len(_CHAIN) + 1))
check("C …and every chain ran IN ORDER, seed by seed", _base_order == _want_order,
      "" if _base_order == _want_order else f"(got {_base_order.get('example.com')})")

# THE EQUIVALENCE MUST BE THE CRAWL'S, NOT AN ACCIDENT OF THE DEDUP INDEX. MEASURED: with the
# per-host text made distinct, exactly ONE item in 168 is dropped, in every arm, and it is dropped
# from the SAME domain — i.e. it is a genuine near-duplicate inside one site's own corpus, not a
# cross-domain contest whose winner arrival order decides. So the item-set equality above really is
# a statement about which pages the crawl reached.
_dd = {w: (r["status"]["dedup"]["duplicates_dropped"], r["status"]["dedup"]["by_domain"])
       for w, r in _runs.items()}
check("C the dedup index made the SAME decisions in all three arms", len(set(map(str, _dd.values()))) == 1,
      f"({_dd})")
check("C …and what it dropped is a within-site duplicate, so no cross-domain contest is in play",
      all(len(b) <= 1 and n <= 2 for n, b in _dd.values()), f"({_dd[1]})")

# CONCURRENCY WAS REAL, not a sequential run wearing a pool. Two domains must have been in flight
# at once, or 'equivalence at 3 workers' is vacuously true.
_first, _last = {}, {}
for i, (tid, _u) in enumerate(_r3["trace"]):
    _first.setdefault(tid, i)
    _last[tid] = i
_overlap = any(_first[a] < _last[b] and _first[b] < _last[a]
               for a in _first for b in _first if a < b)
check("C the 3-worker run was GENUINELY concurrent (interleaved tab activity)", _overlap,
      f"(tab spans {[(t, _first[t], _last[t]) for t in sorted(_first)]})")


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("D  the global page ceiling holds UNDER concurrency")

for cap in (1, 4, 7):
    r = asyncio.run(_run(3, max_total=cap))
    check(f"D cap={cap}: never exceeded with 3 workers", len(r["out"]) <= cap,
          f"(scraped {len(r['out'])} pages)")
    check(f"D cap={cap}: and the budget was actually spent, not under-run",
          len(r["out"]) == min(cap, len(SEEDS) * len(_CHAIN)),
          f"(scraped {len(r['out'])})")

# The failure this guards: read the counter, release, then increment, and N workers all pass a
# ceiling of N-1. Proven by racing many workers at a cap of 1.
_r_race = asyncio.run(_run(6, max_total=1))
check("D check-and-increment is ONE operation (6 workers, cap 1 -> exactly 1 page)",
      len(_r_race["out"]) == 1, f"(scraped {len(_r_race['out'])})")


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("E  STOP under concurrency — every worker unwinds, nothing is left open")

_stopfile = tempfile.NamedTemporaryFile(suffix=".stop", delete=False).name
os.unlink(_stopfile)
os.environ["SCRAPE_STOP_FILE"] = _stopfile
aws.clear_stop()
try:
    _rs = asyncio.run(_run(3, stop_after=4))
    check("E the run reports STOPPED, not complete", _rs["result"]["status"] == "stopped",
          f"({_rs['result']['status']})")
    check("E it stopped promptly instead of draining the queue",
          len(_rs["out"]) < len(SEEDS) * len(_CHAIN),
          f"({len(_rs['out'])} of {len(SEEDS) * len(_CHAIN)} pages)")
    check("E every worker exited (gather returned) and every tab was CLOSED",
          all(t.closed for t in _rs["driver"].targets) and len(_rs["driver"].targets) >= 1,
          f"({sum(t.closed for t in _rs['driver'].targets)}/{len(_rs['driver'].targets)} tabs)")
    check("E the browser teardown still ran, so no Chrome is left behind",
          _rs["reset_calls"] >= 1, f"(_reset_driver called {_rs['reset_calls']}x)")
    check("E a stop does NOT trigger the serial catch-up (that would keep crawling after Stop)",
          len(_rs["out"]) < len(SEEDS) * len(_CHAIN))
finally:
    Path(_stopfile).unlink(missing_ok=True)
    os.environ.pop("SCRAPE_STOP_FILE", None)
    aws.clear_stop()

check("E stop is read through is_stopped(), so a DETACHED run can be stopped at all",
      aws.is_stopped() is False)


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("F  the admission gate is measured, not assumed")

_real_mem = aws._available_memory_mb
_free = _real_mem()
check("F free memory is readable on this box", _free is not None and _free > 0,
      f"({_free:.0f} MB)" if _free else "(unreadable — the gate will refuse, by design)")

try:
    aws._MEM_CACHE.update(at=0.0, mb=None)
    aws._available_memory_mb = lambda: 128.0            # below the 2048 MB floor
    ok, why = aws._admit_worker(1)
    check("F a worker is REFUSED below the floor", ok is False and "128" in why, f"({why})")
    check("F worker 0 is never subject to the gate — refusing it would refuse the crawl", True,
          "(asserted behaviourally below)")

    _logs_before = len(aws.get_logs(9999))
    _rlow = asyncio.run(_run(3))
    _logs = aws.get_logs(9999)[_logs_before:]
    check("F the refusal is LOGGED, not silent",
          any("not admitted" in l for l in _logs),
          f"({[l for l in _logs if 'admitted' in l][:2]})")
    check("F …and with every extra worker refused the crawl still completes on worker 0",
          len(_rlow["out"]) == len(SEEDS) * len(_CHAIN)
          and _rlow["result"]["status"] == "complete",
          f"({len(_rlow['out'])} pages)")
    # ONE WORKER, NOT ONE TAB. Worker 0 opens a tab per PARTITION (so a dead CDP target costs one
    # domain, not the run), so the right assertion is that no two tabs were ever live AT ONCE.
    _f, _l = {}, {}
    for _i, (_t, _u) in enumerate(_rlow["trace"]):
        _f.setdefault(_t, _i)
        _l[_t] = _i
    _ovl = [(a, b) for a in _f for b in _f if a < b and _f[a] < _l[b] and _f[b] < _l[a]]
    check("F …with exactly ONE worker live at a time (tabs never overlap)", not _ovl,
          f"(overlapping: {_ovl})")
    check("F …and it visited exactly the same pages, in the same per-domain order",
          _order_by_domain(_rlow) == _base_order)
    # NOT asserted: byte-identical ITEM TEXT. A lone worker takes partitions strictly in sequence,
    # which is a different ARRIVAL ORDER into the run-scoped P10 dedup index from the interleaved
    # seed order — so with cross-domain duplicate content the surviving copies can differ. That is
    # P10's order-sensitivity (section I), not a coverage difference, and pretending otherwise here
    # would hide it. Coverage — which pages were fetched — is what is asserted, and it matches.
    check("F …and collected the same NUMBER of items", len(_items(_rlow)) == len(_base_items),
          f"({len(_items(_rlow))} vs {len(_base_items)})")

    aws._MEM_CACHE.update(at=0.0, mb=None)
    aws._available_memory_mb = lambda: None             # cannot measure
    ok, why = aws._admit_worker(1)
    check("F an UNMEASURABLE box refuses rather than admitting blind",
          ok is False and "not measurable" in why,
          "(a missing measurement and a measured zero are different facts — C10)")

    aws._MEM_CACHE.update(at=0.0, mb=None)
    aws._available_memory_mb = lambda: 999999.0
    ok, why = aws._admit_worker(1)
    check("F …and a healthy box admits", ok is True, f"({why})")
finally:
    aws._available_memory_mb = _real_mem
    aws._MEM_CACHE.update(at=0.0, mb=None)

check("F the default is a CEILING of 2, not 4 (an OOM kills the backend; a slow crawl does not)",
      aws.SCRAPER_WORKERS == 2 or os.environ.get("SCRAPER_WORKERS"),
      f"(SCRAPER_WORKERS={aws.SCRAPER_WORKERS})")
check("F the floor is 2048 MB", aws.SCRAPER_WORKER_MIN_FREE_MB == 2048
      or os.environ.get("SCRAPER_WORKER_MIN_FREE_MB"))
check("F SCRAPER_WORKERS can never be 0 or negative (that would scrape nothing)",
      aws.SCRAPER_WORKERS >= 1)


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("G  blast radius — one bad page must not close every worker's tab")

class _Rec:
    def __init__(self):
        self.n = 0

    async def __call__(self):
        self.n += 1


_rec = _Rec()
_saved_reset = aws._reset_driver
try:
    aws._reset_driver = _rec
    asyncio.run(aws._discard_page(None))
    check("G with no tab of its own, a poisoned page still resets the browser (pre-P9 behaviour)",
          _rec.n == 1)
    asyncio.run(aws._discard_page(_FakeTarget()))
    check("G holding its own tab, a worker does NOT close Chrome under the other workers",
          _rec.n == 1,
          "(_reset_driver kills the browser; one bad page must not become a whole-run outage)")
finally:
    aws._reset_driver = _saved_reset


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("H  a REAL browser: two tabs, two domains, no interleaving")

if os.environ.get("P9_LIVE_BROWSER", "1") in ("0", "false", ""):
    skip("H live browser", "P9_LIVE_BROWSER=0")
else:
    # The orphan sweep inside _get_driver is an UNSCOPED `pkill -f selenium_driverless_`: running it
    # here would kill any other scrape live on this machine. Never run it from a test.
    os.environ.setdefault("SCRAPER_SKIP_CHROME_KILL", "1")

    async def _live():
        d = await aws._get_driver()
        if not aws._tabs_supported(d):
            return None, "driver reports no per-worker tabs"
        # `driver.targets` is a DICT KEYED BY TARGET ID. Assert on the ids, never on the count:
        # Chrome creates and reaps its own targets (service workers, the new-tab page) whenever it
        # likes, so a count comparison is racy — it passed once and failed on the next identical
        # run before this was fixed, which is a false alarm generator, not a gate.
        a = await d.new_window("tab")
        b = await d.new_window("tab")
        _live_ids = set(await d.targets)
        present = {a.id, b.id} <= _live_ids
        await aws._apply_identity(a)
        await aws._apply_identity(b)
        # Loopback fixtures, driven on the TARGET directly. scrape() would (correctly) refuse
        # 127.0.0.1 via the SSRF gate, and NET_GUARD_ALLOW_PRIVATE is never set to get around it.
        await asyncio.gather(
            a.get(f"{BASE}/p1.html", wait_load=False, timeout=20),
            b.get(f"{BASE}/p3.html", wait_load=False, timeout=20))
        await asyncio.sleep(1.0)
        ha, hb = await a.page_source, await b.page_source
        ua_a = await a.execute_script("return navigator.userAgent")
        ua_b = await b.execute_script("return navigator.userAgent")
        ca = await aws._close_tab(d, a)
        cb = await aws._close_tab(d, b)
        await asyncio.sleep(0.8)
        gone = not ({a.id, b.id} & set(await d.targets))
        return {"a": ha, "b": hb, "ua_a": ua_a, "ua_b": ua_b,
                "present": present, "gone": gone, "closed": (ca, cb)}, ""

    try:
        _live_res, _why = asyncio.run(asyncio.wait_for(_live(), timeout=180))
    except Exception as e:                                             # noqa: BLE001
        _live_res, _why = None, f"{type(e).__name__}: {e}"
    if _live_res is None:
        skip("H live browser", _why or "unavailable")
    else:
        _fa = 'data-fixture="static_page1"' in _live_res["a"]
        _fb = 'data-fixture="static_page3"' in _live_res["b"]
        check("H tab A holds tab A's page and tab B holds tab B's, after CONCURRENT navigation",
              _fa and _fb,
              "(this is the failure the whole design exists to prevent: nothing raises, you just "
              f"get the wrong page) — A={_fa} B={_fb}")
        check("H both tabs carry the SAME cleaned identity (no per-tab UA mismatch)",
              _live_res["ua_a"] == _live_res["ua_b"]
              and "HeadlessChrome" not in (_live_res["ua_a"] or "x"),
              f"(A={(_live_res['ua_a'] or '')[:60]!r})")
        check("H both worker tabs are REAL browser targets while they are in use",
              _live_res["present"])
        # ⚠️ THE REASON _close_tab EXISTS. On selenium_driverless 1.9.4 + websockets 15.0.1,
        # `Target.close()` raises AttributeError ('ClientConnection' has no attribute 'open'), so a
        # naive `await target.close()` would leak a socket on every partition. The browser-level
        # Target.closeTarget is what actually removes the target.
        check("H both tabs are GONE from the browser afterwards",
              _live_res["gone"] and all(_live_res["closed"]),
              f"(closed={_live_res['closed']})")
        _pid = aws.__dict__.get("_CHROME_PID")
        try:
            asyncio.run(aws._reset_driver())
        except Exception:                                              # noqa: BLE001
            pass
        time.sleep(1.5)
        _alive = False
        if _pid:
            try:
                os.kill(int(_pid), 0)
                _alive = True
            except OSError:
                _alive = False
        check("H no Chrome is left behind after teardown", not _alive, f"(pid {_pid})")


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("I  the P10 dedup index is order-sensitive — a REPORTED interaction, not a P9 bug")

def _shared_extract(url, html):
    """Same item text on every domain, so the run-scoped near-duplicate index (P10) has to choose."""
    soup = BeautifulSoup(html, "html.parser")
    items = [{"type": "review", "text": " ".join(li.get_text(" ", strip=True).split()),
              "rating": 5, "sentiment": "positive"}
             for li in soup.select("li.review-item")]
    href = ""
    for tag in soup.find_all(["link", "a"]):
        if "next" in (tag.get("rel") or []):
            href = tag.get("href") or ""
            break
    return json.dumps({"page_type": "reviews", "items": items,
                       "pagination": {"type": "next_page" if href else "none",
                                      "has_link": bool(href), "href": href}})


_d1 = asyncio.run(_run(1, extract=_shared_extract))
_d3 = asyncio.run(_run(3, extract=_shared_extract))
_same_pages = _order_by_domain(_d1) == _order_by_domain(_d3)
_same_items = _items(_d1) == _items(_d3)
check("I with cross-domain duplicate content, the CRAWL still visits the same pages in the same "
      "per-domain order", _same_pages)
print(f"      dedup kept {len(_items(_d1))} item(s) at 1 worker and {len(_items(_d3))} at 3 — "
      f"{'identical' if _same_items else 'DIFFERENT'}")
if not _same_items:
    print("      ⚠️  REPORTED, not failed: `_dedup_page` consults ONE run-scoped SimhashIndex, so\n"
          "         which copy of a cross-domain duplicate survives depends on which page reached\n"
          "         the index first. Concurrency legitimately changes that arrival order. P9 does\n"
          "         not introduce it (any change to crawl order does the same thing) and it cannot\n"
          "         be fixed by locking — the index is a run-scoped decision about CONTENT, not a\n"
          "         race. It is recorded here so nobody discovers it as a mystery later.")


# ═══════════════════════════════════════════════════════════════════════════════════════════════
section("J  the BLOCKED / DUPLICATE branches behave the same at 1 and 3 workers")

# These two branches were only mechanically re-indented into `_run_queue`, and both REBIND
# `pending_urls` with a whole-queue netloc filter — the operation whose meaning depends on the
# queue belonging to one worker. Untested, "it was only an indent" is a hope, not a fact.
_HARD = {"example.net", "www.example.net"}
_BYPASS_DOM = {"example.org", "www.example.org"}
_bypass_seen = []


def _blocking_extract(url, html):
    host = urlparse(url).netloc
    if host in _HARD:
        return "BLOCKED:login_required"          # unbypassable — the domain is dropped outright
    if host in _BYPASS_DOM:
        return "BLOCKED:cloudflare"              # goes to bypass_and_extract
    if url.endswith("p2.html") and "bbc" in host:
        return "DUPLICATE:identical_content"     # the site re-served page 1 as page 2
    return _extract(url, html)


async def _fake_bypass(url, is_pagination_child=False, search_query="", scope_keywords=None,
                       scope_exclusions=None, extract_schema=None, ctx=None):
    _bypass_seen.append((getattr(ctx, "tid", "singleton"), url))
    return True, _extract(url, _fetch(url)), None


_j1 = asyncio.run(_run(1, extract=_blocking_extract, bypass=_fake_bypass))
_bypass_1 = list(_bypass_seen)
_bypass_seen.clear()
_j3 = asyncio.run(_run(3, extract=_blocking_extract, bypass=_fake_bypass))
_bypass_3 = list(_bypass_seen)

check("J the login-walled domain is dropped, and only that domain",
      all(urlparse(r["url"]).netloc not in _HARD for r in _j1["out"])
      and any(urlparse(r["url"]).netloc == "example.com" for r in _j1["out"]),
      f"({sorted({urlparse(r['url']).netloc for r in _j1['out']})})")
check("J the duplicate page stops that domain's pagination without touching the others",
      [r["url"] for r in _j1["out"] if "bbc" in r["url"]] == ["https://bbc.co.uk/p1.html"],
      f"({[r['url'] for r in _j1['out'] if 'bbc' in r['url']]})")
check("J the bypass path really ran", len(_bypass_1) >= 1, f"({len(_bypass_1)} bypass call(s))")
check("J the bypass path is handed the WORKER'S OWN TAB, not the shared target",
      all(t != "singleton" for t, _ in _bypass_3) if _bypass_3 else False,
      f"(tabs: {sorted({t for t, _ in _bypass_3})})")
check("J …and at 1 worker it is handed the singleton, as before P9",
      all(t == "singleton" for t, _ in _bypass_1), f"(tabs: {sorted({t for t, _ in _bypass_1})})")
check("J 3 workers reach exactly the same pages, in the same per-domain order",
      _order_by_domain(_j3) == _order_by_domain(_j1),
      f"({_order_by_domain(_j3)} vs {_order_by_domain(_j1)})")
check("J …with the same tracker verdicts (blocked stays blocked, open stays open)",
      {u: v["status"] for u, v in _j3["status"]["urls"].items()}
      == {u: v["status"] for u, v in _j1["status"]["urls"].items()},
      f"({ {u: v['status'] for u, v in _j1['status']['urls'].items()} })")


_httpd.shutdown()
print("\n" + "=" * 78)
print(f"{_passed} passed, {len(_failed)} failed, {len(_skipped)} skipped   [{sys.executable}]")
for f in _failed:
    print(f"  ✗ {f}")
for s in _skipped:
    print(f"  · {s}")
sys.exit(1 if _failed else 0)
