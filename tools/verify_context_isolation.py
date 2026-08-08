"""P8 gate — per-domain browsing-context isolation, and the P6 clearance economy surviving it.

    python3 -m tools.verify_context_isolation              # everything, incl. a real browser
    python3 -m tools.verify_context_isolation --no-browser # structure + behaviour only
    python3 -m tools.verify_context_isolation --only G5

WHY THE BROWSER GROUPS EXIST AND WHY THEY ARE NOT OPTIONAL IN SPIRIT. The claim P8 makes is a claim
about a BROWSER: that two contexts cannot see each other's cookies, storage or clearance. Nothing
in the source can establish that, and a modelled browser establishes only that the model was
written to agree with the assertion (§0bw, and §0ca P7 — six green gates over a modelled page did
not see a loop losing half a list). So the isolation claims are measured on real Chrome, and the
groups that cannot reach one SKIP rather than pass: a check that measures its own absence is worse
than a missing check, because it is counted.

⚠️ THE REGRESSION THIS GATE PRIMARILY EXISTS FOR IS **G5**. `scraper_clearance` harvests
`cf_clearance` from the browser jar through a page-level CDP session and replays it over curl_cffi
— the P6 22x win. Give each domain its own context and that harvest reads a DIFFERENT jar. If it
silently stopped earning clearances, every other gate in the tree would stay green while P6's whole
benefit disappeared into "the browser is just a bit slower today". G5 therefore drives the real
`_post_navigation_stack`, the real `scraper_clearance.remember`, and the real `scraper_clearance.
fetch` against a server that serves an interstitial to anyone without the cookie.

⚠️ INTERPRETER. `selenium_driverless`, `curl_cffi` and `patchright` live in SYSTEM python3.12, not
in `.venv` (§0bu: a measurement belongs to an interpreter). Run this under system python3. Under
an interpreter that lacks them the browser groups SKIP and say so, loudly.

NO NETWORK, and NO PROCESS IS EVER KILLED. Every page is served by a loopback HTTP server started
by this file; `NET_GUARD_ALLOW_PRIVATE` is never set (it would make every SSRF assertion in the
tree pass vacuously) — the driver is driven DIRECTLY, exactly as `browser_selftest` does, so
`scrape()`'s SSRF gate is not in the path and does not need defeating. The browser is always closed
through its own API in a finally.

⚠️ NO ASSERTION HERE READS GLOBAL STATE, and that is a fix rather than a style. This gate used to
report **79 passed, 2 failed** at random — roughly half the time inside the full suite, never when
run alone — and the two were always the SAME check, once per driver, because G5/G6/G7 each run for
both. The check was `pgrep -f atmos-scrape-chrome-`: the SHARED profile marker every scraper
process in this repo uses. `pgrep -f` matches on command line across the WHOLE MACHINE, so the
check asserted a property of the machine rather than of this gate, and any concurrent scraper
browser — another agent's gate run, the server's detached scrape, even a shell command containing
the literal — failed it. REPRODUCED DETERMINISTICALLY: hold one unrelated tagged Chrome open and
this gate reports 79/2, alone, every time. The suite only made it likelier by running ~3x longer.
Fixed by giving the gate its OWN per-process marker (`GATE_PROFILE_TAG`) and launching BOTH drivers
under it, so a survivor is by construction a browser this gate leaked. That also un-vacuumed the
driverless half, which could never see its own browser at all. Mutation-tested: skip the close and
both G7 checks go red, driverless included.
"""
from __future__ import annotations

import argparse
import ast
import asyncio
import http.server
import inspect
import os
import secrets
import shutil
import socketserver
import subprocess
import tempfile
import time
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# ══════════════════════════════════════════════════════════════════════════════════════════════
# A PROFILE MARKER THAT IS OURS ALONE — and the reason this gate used to fail 2 checks at random.
#
# ⚠️ MEASURED, then FIXED. G7 asserted "nothing is left behind" with
# `pgrep -f atmos-scrape-chrome-`, the SHARED marker every scraper process in this repo uses
# (server.py's SCRAPE_CHROME_PROFILE_TAG, scraper_patchright's mkdtemp prefix). `pgrep -f` reads
# the WHOLE MACHINE's process table and matches on command line, so that check asserted a property
# of the machine, not of this gate. Anything else holding a tagged Chrome — another agent running
# any scraper gate, the atmos server's detached scrape, even a shell command containing the literal
# — failed it, and it failed TWICE because G7 runs once per driver. Reproduced deterministically:
# hold one unrelated tagged Chrome open and this gate reports 79 passed, 2 failed, alone, every
# time. That is the whole intermittent failure; the 8s drain below cannot help, because a
# neighbour's browser is not shutting down.
#
# So the marker is now UNIQUE TO THIS PROCESS, and both drivers are launched under it. Two
# consequences, and the second is why this is a STRENGTHENING rather than a narrowing:
#   · a survivor is now, by construction, a Chrome THIS GATE launched — the exact claim G7 makes;
#   · the DRIVERLESS check stops being vacuous. selenium_driverless names its own profile
#     `selenium_driverless_*` (measured), so the old grep could NEVER see the browser that group
#     had just launched and closed — it was counted as a pass while modelling nothing (§0bw).
# Bonus: the atmos server's orphan sweep `pkill`s the SHARED marker, so under the old name a live
# server could have killed this gate's browser mid-run. It cannot reach this one.
#
# Set at import, before any browser can be constructed, so there is no ordering hazard.
GATE_PROFILE_TAG = f"atmos-ctxiso-{os.getpid()}-{secrets.token_hex(4)}-"
os.environ["SCRAPER_CHROME_PROFILE_TAG"] = GATE_PROFILE_TAG
# ⚠️ And the DIR must be cleared, not just the tag. `scraper_patchright` prefers an explicit
# SCRAPER_CHROME_PROFILE_DIR over the tag, so an inherited one would (a) ignore our marker and
# (b) point all three browsers at ONE profile directory, which Chrome locks.
os.environ.pop("SCRAPER_CHROME_PROFILE_DIR", None)


def _own_profile_dir() -> str:
    """A fresh profile directory carrying our marker. One per browser — never a shared one."""
    return tempfile.mkdtemp(prefix=GATE_PROFILE_TAG)

PASS, FAIL, SKIP = [], [], []
_GROUP = ""


def group(name):
    global _GROUP
    _GROUP = name
    print(f"\n── {name} " + "─" * max(0, 66 - len(name)))


def check(desc, ok, detail=""):
    (PASS if ok else FAIL).append((_GROUP, desc))
    print(f"  {'PASS' if ok else 'FAIL'}  {desc}" + (f"   [{detail}]" if detail and not ok else ""))
    return ok


def skip(desc, why):
    SKIP.append((_GROUP, desc, why))
    print(f"  SKIP  {desc}   [{why}]")


# ══════════════════════════════════════════════════════════════════════════════════════════════
# A loopback server that behaves like a challenged origin: no cookie -> interstitial, cookie ->
# the page. 200 + interstitial deliberately, because that is the shape a status check alone misses.
# ══════════════════════════════════════════════════════════════════════════════════════════════
REAL = b"<!doctype html><html><body><h1>REAL CONTENT</h1><p>behind the wall</p></body></html>"
WALL = b"<!doctype html><html><body>Just a moment...<div id=cf_chl_opt></div></body></html>"


def make_wall_server(secret: str):
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            passed = f"cf_clearance={secret}" in (self.headers.get("Cookie") or "")
            body = REAL if passed else WALL
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            if not passed:
                self.send_header("Set-Cookie", f"cf_clearance={secret}; Path=/")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    s = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, s.server_address[1]


CHROME_CANDIDATES = [
    os.environ.get("SCRAPER_CHROME_BIN", ""),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium",
]


def find_chrome():
    for c in CHROME_CANDIDATES:
        if c and os.path.exists(c):
            return c
    return ""


# ══════════════════════════════════════════════════════════════════════════════════════════════
# Fakes for the groups that must not need a browser. They model the DRIVER SURFACE only — never
# the browser's isolation, which is what the browser groups are for.
# ══════════════════════════════════════════════════════════════════════════════════════════════
class FakeTarget:
    def __init__(self, tag):
        self.tag, self.closed = tag, False

    async def execute_cdp_cmd(self, cmd, args=None, timeout=10):
        return {}

    async def execute_script(self, s, *a):
        return ""


class FakeCtx:
    """A context handle with the surface `scraper_context` promises."""

    def __init__(self, cid="ctx-1"):
        self.context_id, self.closed, self.tabs = cid, 0, 0

    async def new_window(self, type_hint="tab", url="about:blank"):
        self.tabs += 1
        return FakeTarget(f"{self.context_id}:tab{self.tabs}")

    async def close(self):
        self.closed += 1
        return True


class FakeDriver:
    """A driver with no context capability at all — the degrade case."""

    def __init__(self):
        self.tabs = 0

    async def new_window(self, type_hint="tab", url=""):
        self.tabs += 1
        return FakeTarget(f"shared:tab{self.tabs}")


class FakeCdpDriver(FakeDriver):
    """A driver that CAN do raw-CDP contexts — the selenium_driverless shape."""

    def __init__(self, fail_create=False, no_id=False):
        super().__init__()
        self.fail_create, self.no_id = fail_create, no_id
        self.created, self.disposed, self.targets = [], [], 0
        self.base_target = self

    async def execute_cdp_cmd(self, cmd, args=None, timeout=10):
        args = args or {}
        if cmd == "Target.createBrowserContext":
            if self.fail_create:
                raise RuntimeError("browser said no")
            if self.no_id:
                return {}
            cid = f"BC{len(self.created)}"
            self.created.append((cid, args))
            return {"browserContextId": cid}
        if cmd == "Target.createTarget":
            self.targets += 1
            return {"targetId": f"T{self.targets}", "_ctx": args.get("browserContextId")}
        if cmd == "Target.disposeBrowserContext":
            self.disposed.append(args.get("browserContextId"))
            return {}
        return {}

    async def get_target(self, target_id=None, timeout=2):
        return FakeTarget(target_id)


class FakeAdapterDriver(FakeDriver):
    """A driver ADAPTER that answers for its own engine — the patchright shape."""

    def __init__(self, raise_on_new=False, give_none=False):
        super().__init__()
        self.raise_on_new, self.give_none = raise_on_new, give_none
        self.made = []

    async def new_browser_context(self):
        if self.raise_on_new:
            raise RuntimeError("adapter refused")
        if self.give_none:
            return None
        c = FakeCtx(f"PW{len(self.made)}")
        self.made.append(c)
        return c


# ══════════════════════════════════════════════════════════════════════════════════════════════
def g1_knob_and_degrade():
    group("G1 · the knob, the capability probe and the degrade contract (executed)")
    import scraper_context as SC

    async def run():
        SC.CONTEXT_ISOLATION = True
        d = FakeCdpDriver()
        c = await SC.open_context(d, "alpha")
        check("a CDP-capable driver yields a context", c is not None and c.kind == "cdp")
        check("createBrowserContext is asked for disposeOnDetach=False (we dispose it, not Chrome)",
              bool(d.created) and d.created[0][1].get("disposeOnDetach") is False)
        t = await c.new_window("tab")
        check("its tab is created INSIDE that context", t is not None and d.targets == 1)
        check("closing it disposes the browser context", await c.close() and d.disposed == [c.context_id])

        a = FakeAdapterDriver()
        ca = await SC.open_context(a, "beta")
        check("a driver adapter that owns its engine answers for itself",
              ca is not None and ca.kind == "adapter")
        check("the adapter path is preferred over raw CDP when both could apply",
              isinstance(ca, SC._AdapterBrowserContext))

        # every way this can go wrong must mean "share the context", never "fail the crawl"
        SC.CONTEXT_ISOLATION = False
        off_driver = FakeCdpDriver()
        off = await SC.open_context(off_driver, "x")
        SC.CONTEXT_ISOLATION = True
        check("knob off -> None, and nothing is created",
              off is None and not off_driver.created)
        check("enabled() reports the knob", SC.enabled() is True)
        check("driver None -> None", await SC.open_context(None, "x") is None)
        check("driver with no capability -> None", await SC.open_context(FakeDriver(), "x") is None)
        check("browser refuses createBrowserContext -> None, no raise",
              await SC.open_context(FakeCdpDriver(fail_create=True), "x") is None)
        check("createBrowserContext returns no id -> None",
              await SC.open_context(FakeCdpDriver(no_id=True), "x") is None)
        check("adapter raises -> None, no raise",
              await SC.open_context(FakeAdapterDriver(raise_on_new=True), "x") is None)
        check("adapter returns None -> falls through, still None (no CDP on that driver)",
              await SC.open_context(FakeAdapterDriver(give_none=True), "x") is None)

        check("supported() actually creates AND disposes a probe context",
              (await SC.supported(FakeCdpDriver())) is True)
        _d = FakeCdpDriver()
        await SC.supported(_d)
        check("the probe leaves nothing behind", _d.created and _d.disposed == [_d.created[0][0]])
        check("supported() is False for a driver that cannot",
              (await SC.supported(FakeDriver())) is False)

    asyncio.run(run())


def _set_knob(SC, v):
    SC.CONTEXT_ISOLATION = v
    return True


def _fake_worker_env(S, open_ctx):
    """Swap ai_web_scraper's browser-touching helpers for recorders. Returns (restore, events)."""
    events = []
    orig = {k: getattr(S, k) for k in
            ("_get_driver", "_apply_identity", "_close_tab", "_sctx", "_tab_heap_mb")}
    drv = FakeDriver()

    async def _gd():
        return drv

    async def _ai(t):
        events.append(("identity", getattr(t, "tag", "?")))
        return {}

    async def _ct(d, t):
        events.append(("close_tab", getattr(t, "tag", "?")))
        return True

    class _SC:
        @staticmethod
        async def open_context(driver, label="", log=None):
            return await open_ctx(driver, label)

    S._get_driver, S._apply_identity, S._close_tab, S._sctx = _gd, _ai, _ct, _SC

    def restore():
        for k, v in orig.items():
            setattr(S, k, v)

    return restore, events, drv


def g2_worker_tab_ownership():
    group("G2 · the worker owns and disposes its context (executed, not read)")
    S = _import_scraper()
    if S is None and _IMPORT_BROKEN:
        return check("ai_web_scraper imports at all", False, _IMPORT_BROKEN[-1])
    if S is None:
        return skip("worker-tab lifecycle", "ai_web_scraper not importable here")

    async def run():
        # ── normal path ──
        ctx = FakeCtx("BC0")

        async def give(driver, label):
            events.append(("open_context", label))
            return ctx

        restore, events, drv = _fake_worker_env(S, give)
        _real_close = ctx.close

        async def _rec_close():
            events.append(("dispose_context", ctx.context_id))
            return await _real_close()

        ctx.close = _rec_close
        try:
            async with S._worker_tab("w0 · example.com") as tab:
                check("the tab comes from the CONTEXT, not the shared driver",
                      ctx.tabs == 1 and drv.tabs == 0)
                check("_Tab remembers its context", getattr(tab, "bctx", None) is ctx)
                check("identity is applied to the context's target",
                      ("identity", "BC0:tab1") in events)
            check("the context is disposed exactly once on a normal exit", ctx.closed == 1)
            kinds = [e[0] for e in events]
            check("disposal happens AFTER the tab close (so a leaked tab is still reportable)",
                  "close_tab" in kinds and "dispose_context" in kinds
                  and kinds.index("close_tab") < kinds.index("dispose_context"), str(kinds))
        finally:
            restore()

        # ── the body raises: disposal must still happen ──
        ctx2 = FakeCtx("BC1")

        async def give2(driver, label):
            return ctx2

        restore, events, drv = _fake_worker_env(S, give2)
        try:
            try:
                async with S._worker_tab("w1 · b.com"):
                    raise ValueError("partition blew up")
            except ValueError:
                pass
            check("a raising partition still disposes its context", ctx2.closed == 1)
        finally:
            restore()

        # ── no context available: degrade to the shared one, crawl continues ──
        async def give_none(driver, label):
            return None

        restore, events, drv = _fake_worker_env(S, give_none)
        try:
            async with S._worker_tab("w2 · c.com") as tab:
                check("no context -> the tab comes from the shared driver", drv.tabs == 1)
                check("no context -> _Tab.bctx is None", getattr(tab, "bctx", "x") is None)
        finally:
            restore()

        # ── open_context RAISES: must degrade to shared, never fail the partition ──
        async def give_raise(driver, label):
            raise RuntimeError("unexpected")

        restore, events, drv = _fake_worker_env(S, give_raise)
        try:
            ok = True
            try:
                async with S._worker_tab("w3 · d.com"):
                    pass
            except Exception:
                ok = False
            check("open_context raising degrades to the shared context, it does not fail the crawl",
                  ok and drv.tabs == 1)
        finally:
            restore()

        # ── a context that will not dispose must be REPORTED, not swallowed ──
        class Stubborn(FakeCtx):
            async def close(self):
                self.closed += 1
                return False

        st = Stubborn("BC2")

        async def give3(driver, label):
            return st

        restore, events, drv = _fake_worker_env(S, give3)
        warned = []
        _ow = S.log.warning
        S.log.warning = lambda m, *a, **k: warned.append(str(m))
        try:
            async with S._worker_tab("w4 · e.com"):
                pass
        finally:
            S.log.warning = _ow
            restore()
        check("a context that will not dispose is said out loud",
              any("could NOT be disposed" in w for w in warned))

    asyncio.run(run())


def g3_recycle_stays_in_context():
    group("G3 · a heap recycle must NOT silently leave the isolated context (executed)")
    S = _import_scraper()
    if S is None and _IMPORT_BROKEN:
        return check("ai_web_scraper imports at all", False, _IMPORT_BROKEN[-1])
    if S is None:
        return skip("recycle", "ai_web_scraper not importable here")

    async def run():
        orig = {k: getattr(S, k) for k in ("_tab_heap_mb", "_apply_identity", "_close_tab")}

        async def heavy(t):
            return S.SCRAPER_TAB_MAX_MB + 1

        async def _ai(t):
            return {}

        async def _ct(d, t):
            return True

        S._tab_heap_mb, S._apply_identity, S._close_tab = heavy, _ai, _ct
        try:
            drv, ctx = FakeDriver(), FakeCtx("BC9")
            first = await ctx.new_window("tab")
            tab = S._Tab(drv, first, "w0 · x.com", ctx)
            replaced = await tab.recycle_if_heavy()
            check("the tab is recycled when over the cap", replaced is True and tab.recycles == 1)
            check("THE REPLACEMENT COMES FROM THE SAME CONTEXT (this is the silent-regression one)",
                  ctx.tabs == 2 and drv.tabs == 0,
                  f"ctx.tabs={ctx.tabs} drv.tabs={drv.tabs}")
            check("the replacement is what the tab now holds", tab.target is not first)

            drv2 = FakeDriver()
            tab2 = S._Tab(drv2, FakeTarget("shared:tab1"), "w1 · y.com", None)
            await tab2.recycle_if_heavy()
            check("with no context the recycle still uses the driver (pre-P8 behaviour intact)",
                  drv2.tabs == 1)

            async def light(t):
                return 1.0

            S._tab_heap_mb = light
            drv3, ctx3 = FakeDriver(), FakeCtx("BCA")
            tab3 = S._Tab(drv3, await ctx3.new_window("tab"), "", ctx3)
            check("a light tab is not recycled",
                  (await tab3.recycle_if_heavy()) is False and ctx3.tabs == 1)
        finally:
            for k, v in orig.items():
                setattr(S, k, v)

    asyncio.run(run())


def g4_source_contract():
    group("G4 · structural contract the executed checks cannot see")
    src = (ROOT / "ai_web_scraper.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    fn = next((n for n in ast.walk(tree)
               if isinstance(n, ast.AsyncFunctionDef) and n.name == "_worker_tab"), None)
    check("_worker_tab exists", fn is not None)
    if fn is None:
        return
    body = ast.get_source_segment(src, fn) or ""
    tryn = next((n for n in ast.walk(fn) if isinstance(n, ast.Try) and n.finalbody), None)
    check("the tab and the context are torn down in ONE finally", tryn is not None)
    if tryn is not None:
        fin = "\n".join(ast.get_source_segment(src, s) or "" for s in tryn.finalbody)
        i_close = fin.find("_close_tab")
        i_disp = fin.find("bctx.close")
        check("the context dispose is IN that finally", i_disp >= 0)
        check("dispose comes after the tab close, so a leaked tab is still reportable",
              i_close >= 0 and i_disp > i_close, f"close@{i_close} dispose@{i_disp}")
    check("the tab source is the context when there is one, the driver otherwise",
          "_src = bctx if bctx is not None else driver" in body)
    check("_Tab carries its context so a recycle cannot leave it",
          "bctx" in (ast.get_source_segment(src, next(
              n for n in ast.walk(tree) if isinstance(n, ast.ClassDef) and n.name == "_Tab")) or ""))
    # the knob must be a knob, and the module must degrade rather than hard-depend
    check("SCRAPER_CONTEXT_ISOLATION is the knob",
          "SCRAPER_CONTEXT_ISOLATION" in (ROOT / "scraper_context.py").read_text(encoding="utf-8"))
    check("scraper_context is imported TOLERANTLY (a box without it still scrapes)",
          "import scraper_context as _sctx" in src and "_sctx = None" in src)
    # ⚠️ The brief was explicit: do NOT ship a comment claiming this stops blocks propagating
    # between unrelated hosts. The module must instead name the surface a context boundary really
    # moves, and say what it does not move. Asserted on the DOCSTRING, because that docstring is
    # the thing a future reader will believe.
    doc = ((ROOT / "scraper_context.py").read_text(encoding="utf-8")).lower()
    check("the module records that first-party cookies were ALREADY origin-scoped",
          "origin-scoped" in doc)
    check("the module names third-party linkage as the real reason", "third-party linkage" in doc)
    check("the module states the IP and the fingerprint are NOT fixed by a new context",
          "the ip and the fingerprint" in doc or ("ip" in doc and "fingerprint" in doc
                                                  and "not fixed here" in doc))


def g5_browser_isolation(chrome, driver_name):
    group(f"G5 · REAL BROWSER ({driver_name}) · isolation exists")
    S, SC = _import_scraper(), __import__("scraper_context")
    res = _drive(chrome, driver_name, _isolation_body)
    if res is None:
        return skip("browser isolation", f"{driver_name} unavailable")
    for desc, ok, detail in res:
        check(desc, ok, detail)


def g6_browser_p6(chrome, driver_name):
    group(f"G6 · REAL BROWSER ({driver_name}) · THE P6 CLEARANCE ECONOMY STILL WORKS")
    res = _drive(chrome, driver_name, _p6_body)
    if res is None:
        return skip("P6 end to end", f"{driver_name} unavailable")
    for desc, ok, detail in res:
        check(desc, ok, detail)


def g7_disposal(chrome, driver_name):
    group(f"G7 · REAL BROWSER ({driver_name}) · nothing is left behind")
    res = _drive(chrome, driver_name, _disposal_body)
    if res is None:
        return skip("disposal", f"{driver_name} unavailable")
    for desc, ok, detail in res:
        check(desc, ok, detail)

    # ⚠️ DRAIN, DO NOT SNAPSHOT. "Nothing is left behind" means none PERSISTS, not none exists at
    # one instant: a browser that is gone within the window was shutting down, one still there
    # after it is a leak. Measured on this machine, a closed browser's whole process tree is gone
    # in under a second, so 8s is generous rather than a threshold anything sits near.
    #
    # The marker is ours alone (see GATE_PROFILE_TAG), so a survivor here is a browser THIS GATE
    # launched and failed to close — which is exactly what G7 claims, and nothing else.
    deadline = time.time() + 8.0
    out, described = [], ""
    while True:
        out = subprocess.run(["pgrep", "-f", GATE_PROFILE_TAG],
                             capture_output=True, text=True).stdout.split()
        if not out or time.time() >= deadline:
            break
        time.sleep(0.25)
    if out:
        # ⚠️ DESCRIBE THEM WHILE THEY ARE STILL ALIVE. A bare pid list is unactionable the moment
        # the process exits — the failure was originally investigated by running `pgrep` afterwards,
        # which reported nothing and made a real leak look like a phantom. A command line survives
        # in the log.
        described = " | ".join(
            l.strip()[:150] for l in subprocess.run(
                ["ps", "-o", "pid=,command=", "-p", ",".join(out)],
                capture_output=True, text=True).stdout.splitlines() if l.strip())
    check(f"no Chrome THIS GATE launched is left behind ({GATE_PROFILE_TAG}…)", not out,
          f"pids={out} still present after an 8s drain — leaked, not shutting down: {described}")

    # NOT A FAILURE, deliberately: other processes on this machine legitimately run scraper
    # browsers under the SHARED marker, and their lifecycle is none of this gate's business.
    # Reported only so a reader who sees one is not left guessing.
    # ⚠️ The pattern is spelled with a character class so that OUR OWN `pgrep` command line does
    # not itself contain the shared literal — a process grepping for a marker would otherwise BE a
    # match for anyone else grepping the same marker, which is how a diagnostic becomes the bug.
    foreign = subprocess.run(["pgrep", "-f", "atmos-scrape-chrom[e]-"],
                             capture_output=True, text=True).stdout.split()
    if foreign:
        print(f"        (note: {len(foreign)} process(es) elsewhere on this machine are running a "
              f"scraper browser under the shared marker — not ours, not asserted on)")


def g8_driverless_new_context_is_broken():
    group("G8 · the measured reason the library's own new_context() is not used")
    try:
        from selenium_driverless import webdriver
    except Exception as e:                                             # noqa: BLE001
        return skip("selenium_driverless.new_context", f"not importable ({type(e).__name__})")
    src = inspect.getsource(webdriver.Chrome.new_context)
    check("Chrome.new_context() routes through ensure_extensions_incognito_allowed()",
          "ensure_extensions_incognito_allowed" in src)
    ens = inspect.getsource(webdriver.Chrome.ensure_extensions_incognito_allowed)
    check("...which closes a Target, the call broken on websockets>=14 (see _close_tab)",
          ".close()" in ens)
    try:
        import websockets
        from websockets.asyncio.client import ClientConnection
        check("the installed websockets really has no ClientConnection.open",
              not hasattr(ClientConnection, "open"), f"websockets {websockets.__version__}")
    except Exception as e:                                             # noqa: BLE001
        skip("websockets probe", str(e))
    sc = (ROOT / "scraper_context.py").read_text(encoding="utf-8")
    check("scraper_context uses the raw CDP calls, not the broken library entry point",
          "Target.createBrowserContext" in sc and "driver.new_context(" not in sc)


# ── browser bodies ────────────────────────────────────────────────────────────────────────────
def _drive(chrome, driver_name, body):
    """Launch the named driver, run `body(driver, ...)`, close it through its own API. Never pkill."""
    if not chrome:
        return None
    try:
        return asyncio.run(_drive_async(chrome, driver_name, body))
    except _Unavailable as e:
        print(f"        ({e})")
        return None


class _Unavailable(Exception):
    pass


async def _drive_async(chrome, driver_name, body):
    if driver_name == "patchright":
        import scraper_patchright as SP
        if not SP.available():
            raise _Unavailable(f"patchright not importable: {SP.import_error()}")
        # It reads SCRAPER_CHROME_PROFILE_TAG itself (set at import), so this browser already
        # carries our marker — the documented env hook, not a private detail.
        d = SP.make_chrome(executable_path=chrome, headless=True,
                           args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-extensions",
                                 "--window-size=1920,1080"])
        await d.__aenter__()
    else:
        try:
            from selenium_driverless import webdriver
        except Exception as e:                                         # noqa: BLE001
            raise _Unavailable(f"selenium_driverless not importable: {e}") from e
        o = webdriver.ChromeOptions()
        o.headless = True
        o.binary_location = chrome
        # ⚠️ WITHOUT THIS THE DRIVERLESS G7 CHECK IS VACUOUS. Left alone the library names its
        # profile `selenium_driverless_*` (measured), which carries no marker of ours at all, so
        # the disposal check could never see the browser this group had just launched — it would
        # have reported a pass over a leak. Naming the profile ourselves is what makes that check
        # able to fail. Measured non-intrusive: the driver navigates and tears down normally.
        o.user_data_dir = _own_profile_dir()
        for a in ("--no-sandbox", "--disable-dev-shm-usage", "--disable-extensions",
                  "--window-size=1920,1080", "--headless=new"):
            o.add_argument(a)
        d = webdriver.Chrome(options=o, timeout=90)
        await d.__aenter__()
    try:
        return await body(d, driver_name)
    finally:
        try:
            await d.__aexit__(None, None, None)
        except Exception:                                              # noqa: BLE001
            pass


async def _isolation_body(d, driver_name):
    import scraper_context as SC
    out = []
    sA, pA = make_wall_server("CLEAR-A")
    urlA = f"http://127.0.0.1:{pA}/"
    try:
        ca = await SC.open_context(d, "alpha")
        cb = await SC.open_context(d, "beta")
        if ca is None or cb is None:
            out.append(("this driver can create per-domain contexts", False, "open_context -> None"))
            return out
        out.append(("this driver can create per-domain contexts", True, ""))
        out.append(("two contexts are genuinely two", ca.context_id != cb.context_id, ""))
        ta, tb = await ca.new_window("tab"), await cb.new_window("tab")
        await ta.get(urlA, wait_load=True, timeout=25)
        await tb.get(urlA, wait_load=True, timeout=25)
        await ta.execute_script("document.cookie='probe=AAA; path=/'; localStorage.setItem('k','A'); return 1")
        await tb.execute_script("document.cookie='probe=BBB; path=/'; localStorage.setItem('k','B'); return 1")
        cka = await ta.execute_script("return document.cookie")
        ckb = await tb.execute_script("return document.cookie")
        out.append(("a cookie set in A is NOT visible in B (same host, different context)",
                    "AAA" in (cka or "") and "AAA" not in (ckb or "") and "BBB" in (ckb or ""),
                    f"A={cka!r} B={ckb!r}"))
        la = await ta.execute_script("return localStorage.getItem('k')")
        lb = await tb.execute_script("return localStorage.getItem('k')")
        out.append(("localStorage is separate", la == "A" and lb == "B", f"A={la} B={lb}"))
        ra = await ta.execute_cdp_cmd("Network.getAllCookies", {})
        rb = await tb.execute_cdp_cmd("Network.getAllCookies", {})
        va = sorted({c["value"] for c in ra["cookies"] if c["name"] == "probe"})
        vb = sorted({c["value"] for c in rb["cookies"] if c["name"] == "probe"})
        out.append(("Network.getAllCookies on a context's page returns ONLY that context's jar "
                    "(this is what makes the P6 harvest correct)",
                    va == ["AAA"] and vb == ["BBB"], f"A={va} B={vb}"))
        # the identity must still be per-target-applicable inside a fresh context
        await ta.execute_cdp_cmd("Network.setUserAgentOverride",
                                 {"userAgent": "Mozilla/5.0 GateProbe Chrome/151.0.0.0 Safari/537.36"})
        await ta.get(urlA, wait_load=True, timeout=25)
        ua_a = await ta.execute_script("return navigator.userAgent")
        ua_b = await tb.execute_script("return navigator.userAgent")
        out.append(("_apply_identity's per-target CDP overrides still work inside a new context",
                    "GateProbe" in (ua_a or "") and "GateProbe" not in (ua_b or ""),
                    f"A={ua_a!r}"))
        await ca.close()
        await cb.close()
    finally:
        sA.shutdown()
    return out


async def _p6_body(d, driver_name):
    import ai_web_scraper as S
    import scraper_clearance as CL
    import scraper_context as SC
    out = []
    if not CL.available():
        out.append(("curl_cffi present for the cheap tier", False, CL.import_error()))
        return out
    sA, pA = make_wall_server("CLEAR-ALPHA")
    sB, pB = make_wall_server("CLEAR-BETA")
    urlA, urlB = f"http://127.0.0.1:{pA}/", f"http://127.0.0.1:{pB}/"
    try:
        ca = await SC.open_context(d, "alpha")
        cb = await SC.open_context(d, "beta")
        if ca is None or cb is None:
            out.append(("per-domain contexts available", False, "open_context -> None"))
            return out
        ta, tb = await ca.new_window("tab"), await cb.new_window("tab")
        for t, u in ((ta, urlA), (tb, urlB)):
            await t.get(u, wait_load=True, timeout=25)      # served the wall, given the cookie
            await t.get(u, wait_load=True, timeout=25)      # now passes
        html_a = await ta.page_source
        out.append(("the browser gets past the wall inside its own context",
                    "REAL CONTENT" in (html_a or ""), (html_a or "")[:60]))

        CL.reset()
        await S._post_navigation_stack(ta, urlA, html_a)
        st = CL.stats()
        out.append(("THE REAL harvest stores a clearance from the isolated context",
                    st["domains"] == 1 and f"127.0.0.1:{pA}" in st["entries"], str(st)))
        out.append(("only the allowlisted cookies are carried",
                    st["entries"].get(f"127.0.0.1:{pA}", {}).get("cookies") == ["cf_clearance"],
                    str(st)))

        rb = await tb.execute_cdp_cmd("Network.getAllCookies", {})
        vb = sorted({c["value"] for c in rb["cookies"] if c["name"] == "cf_clearance"})
        out.append(("NEGATIVE CONTROL: the other domain's context cannot see this clearance",
                    vb == ["CLEAR-BETA"], f"B sees {vb}"))

        have = CL.have(urlA)
        html, status = await asyncio.to_thread(CL.fetch, urlA)
        out.append(("THE CHEAP TIER replays the harvested clearance, no browser",
                    bool(have and html and "REAL CONTENT" in html), f"status={status}"))
        h2, s2 = await asyncio.to_thread(CL.fetch, urlB)
        out.append(("a domain with no stored clearance gets (None, None), never the wall as content",
                    (h2, s2) == (None, None), f"{(h2 or '')[:30]!r}"))
        CL.reset()
        await ca.close()
        await cb.close()
    finally:
        sA.shutdown()
        sB.shutdown()
    return out


async def _disposal_body(d, driver_name):
    import scraper_context as SC
    out = []
    s, p = make_wall_server("X")
    url = f"http://127.0.0.1:{p}/"
    try:
        n0 = await _target_count(d)
        ctxs = []
        for i in range(3):
            c = await SC.open_context(d, f"dom{i}")
            if c is None:
                out.append(("contexts available", False, ""))
                return out
            t = await c.new_window("tab")
            await t.get(url, wait_load=True, timeout=25)
            ctxs.append(c)
        n1 = await _target_count(d)
        out.append(("3 contexts add targets", n1 is None or n1 >= n0 + 3, f"{n0} -> {n1}"))
        ok = all([await c.close() for c in ctxs])
        n2 = await _target_count(d)
        out.append(("every context disposes", ok, ""))
        out.append(("disposal returns the browser to its starting target count",
                    n2 is None or n2 == n0, f"{n0} -> {n1} -> {n2}"))
        out.append(("disposing twice is safe (it must not raise on the second)",
                    (await ctxs[0].close()) in (True, False), ""))
    finally:
        s.shutdown()
    return out


async def _target_count(d):
    bt = getattr(d, "base_target", None) or d
    try:
        r = await bt.execute_cdp_cmd("Target.getTargets", {})
        return len([t for t in r.get("targetInfos", []) if t.get("type") == "page"])
    except Exception:                                                  # noqa: BLE001
        return None


_IMPORT_BROKEN = []


def _import_scraper():
    """The module, or None when this INTERPRETER cannot have it — never None for a broken module.

    ⚠️ CAUGHT BY MUTATION TESTING, and it is the §0bw shape: the first version returned None for
    ANY exception, so a mutation that made `ai_web_scraper` a SyntaxError turned every group that
    needs it into a SKIP — and a skip is not a failure, so the gate went GREEN over a module that
    would not import. A missing dependency and a broken file are different facts and must not
    render the same way: the first is a legitimate skip, the second is a hard FAIL.
    """
    try:
        import ai_web_scraper as S
        return S
    except SystemExit:
        return None                      # its own dependency guard: selenium_driverless absent
    except ModuleNotFoundError:
        return None                      # wrong interpreter (§0bu)
    except Exception as e:               # noqa: BLE001 — the module itself is broken
        _IMPORT_BROKEN.append(f"{type(e).__name__}: {e}")
        return None


# ══════════════════════════════════════════════════════════════════════════════════════════════
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--only", default="")
    a = ap.parse_args()

    print(f"interpreter: {sys.prefix}")
    for m in ("selenium_driverless", "patchright", "curl_cffi"):
        try:
            __import__(m)
            print(f"  {m}: present")
        except Exception as e:                                         # noqa: BLE001
            print(f"  ⚠️  {m}: MISSING ({type(e).__name__}) — the groups needing it will SKIP, "
                  f"not pass. Run under system python3 (§0bu).")

    groups = {"G1": g1_knob_and_degrade, "G2": g2_worker_tab_ownership,
              "G3": g3_recycle_stays_in_context, "G4": g4_source_contract,
              "G8": g8_driverless_new_context_is_broken}
    for k, f in groups.items():
        if a.only and a.only != k:
            continue
        f()

    if not a.no_browser:
        chrome = find_chrome()
        if not chrome:
            group("G5-G7 · REAL BROWSER")
            skip("browser groups", "no Chrome binary found (set SCRAPER_CHROME_BIN)")
        else:
            print(f"\nchrome: {chrome}")
            for name in ("driverless", "patchright"):
                for k, f in (("G5", g5_browser_isolation), ("G6", g6_browser_p6),
                             ("G7", g7_disposal)):
                    if a.only and a.only != k:
                        continue
                    f(chrome, name)

    # Our own profile directories, and ONLY ours (the prefix carries this pid). Left alone they
    # accumulate one per browser forever — 138 were sitting in this machine's temp dir when the
    # marker was shared, which is the same leak one level down from the process one G7 asserts on.
    for p in Path(tempfile.gettempdir()).glob(GATE_PROFILE_TAG + "*"):
        shutil.rmtree(p, ignore_errors=True)

    print("\n" + "=" * 74)
    print(f"{len(PASS)} passed, {len(FAIL)} failed, {len(SKIP)} skipped")
    for g, d in FAIL:
        print(f"  FAIL  [{g}] {d}")
    for g, d, w in SKIP:
        print(f"  SKIP  [{g}] {d} — {w}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
