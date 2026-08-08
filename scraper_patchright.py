"""Patchright driver adapter — a drop-in for the selenium_driverless surface this repo uses.

WHY THIS FILE EXISTS
--------------------
`requirements.txt` pins `selenium-driverless==1.9.4`. Its own PyPI summary reads "Undetected
selenium without chromedriver usage (Non-commercial use only!)" and its licence is CC BY-NC-SA 4.0
with a clause excluding any business profiting >= $7,000/month. This is a hosted, commercial,
multi-tenant product, so that dependency is a licence exposure rather than a technical preference.
It was also last released 2024-10-22, against targets that ship changes monthly.

Patchright (Apache-2.0) is the licence-clean replacement: a Playwright fork that patches the
`Runtime.enable` / `Console.enable` CDP leaks and the automation launch flags at framework level.

WHAT THIS ADAPTER IS FOR
------------------------
Patchright is a Playwright fork, and Playwright's API is nothing like selenium_driverless's. But the
driver object is a CROSS-MODULE CONTRACT in this repo, not a private detail:

    webtool/search.py:622-635  →  _s._reset_driver() · _s._get_driver()
                                  await d.get(url, timeout=…) · await d.page_source

That is the stealth-rescue path for the WEB SEARCH lane (CLAUDE.md §0br) — a different feature from
the scraper — called from another thread on another event loop. Changing those four names or their
signatures would silently remove web search's ability to read bot-walled pages, and nothing would
report it. So the adapter presents the OLD surface over the NEW engine, and the migration becomes a
swap of one object for another rather than a rewrite of every caller.

WHAT PATCHRIGHT DOES *NOT* GIVE US — MEASURED, NOT ASSUMED
----------------------------------------------------------
Launched with its own documented best-practice config (persistent context, channel="chrome",
no_viewport), Patchright still reported:

    navigator.userAgent      →  …HeadlessChrome/151…
    userAgentData.brands     →  [{"brand": "Google Chrome", "version": "151"}, …]
    window.screen            →  800 x 600

i.e. the UA says headless while the client hints say Chrome — precisely the MISMATCH that P1
established is a stronger bot signal than patching neither — and the 800x600 screen that P1 fixed.

Patchright closes the CDP leaks. The IDENTITY is still ours. `ai_web_scraper._apply_identity` must
run on this path exactly as it does on the old one, and the P5 gate asserts that it does.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import tempfile

# Import lazily-tolerant: this module is imported by ai_web_scraper, which must still work on a box
# where only the legacy driver is installed. A missing patchright is a configuration fact, not a
# crash — `available()` reports it and the caller falls back.
try:
    from patchright.async_api import async_playwright as _async_playwright
    _IMPORT_ERROR = None
except Exception as _e:                                               # noqa: BLE001
    _async_playwright = None
    _IMPORT_ERROR = _e


# How long a browser close may take before we stop being polite and let the caller's
# process-level backstop (`ai_web_scraper._kill_chrome_group`) reap it. A healthy close is ~0.06s
# measured; this is a HANG bound, not a tuning knob, so it is generous.
CLOSE_TIMEOUT = float(os.environ.get("SCRAPER_PATCHRIGHT_CLOSE_TIMEOUT", "15") or 15)


def available() -> bool:
    return _async_playwright is not None


def import_error() -> str:
    """WHY patchright is unavailable, or "" when it is fine.

    ⚠️ The condition was INVERTED — it returned "" when the import had failed and "" when it had
    succeeded, i.e. always "". Both callers interpolate it into the message an operator reads on a
    box where this matters (`make_chrome`: "patchright is not installed ()"; `_get_driver`:
    "patchright is not importable ()"), so the one diagnostic that says whether the package is
    absent, half-installed or shadowed was silently blank. That is cheap to ignore while this
    driver is opt-in and expensive once it is the DEFAULT, because it is the first thing an
    unconfigured box prints.
    """
    return "" if _async_playwright is not None else str(_IMPORT_ERROR or "unknown import error")


class _PageSourceProxy:
    """An AWAITABLE PROPERTY, because that is what callers already write.

    selenium_driverless exposes both `page_source` and `targets` as properties returning a
    coroutine, so every call site in this repo reads `await d.page_source` / `await d.targets` with
    NO parentheses. Playwright's equivalents are methods. Returning a plain coroutine from a
    property would work, but it also warns "coroutine was never awaited" whenever a caller touches
    the attribute without awaiting it. This proxy is awaitable AND harmless when merely accessed.

    One mechanism, two users — `page_source` was simply the first. The name is kept because
    CLAUDE.md §0ca documents it by name as the reason the awaited-without-parentheses shape works.
    """

    __slots__ = ("_fn",)

    def __init__(self, fn):
        self._fn = fn

    def __await__(self):
        return self._fn().__await__()


async def _make_target(ctx, page):
    """Build a `_PatchrightTarget` for `page`: its OWN CDP session, plus its real CDP target id.

    Shared by `PatchrightChrome.new_window` and `_PatchrightBrowserContext.new_window` rather than
    copied, for the reason `_pw_goto` is shared: a per-worker tab that named itself differently from
    a per-CONTEXT tab would make P9's concurrency behave differently from P8's, and the whole point
    of both is that a worker's page can never be attributed to another worker's URL.

    ⚠️ THE ID IS RESOLVED HERE, EAGERLY, because callers read it as a PLAIN ATTRIBUTE (`target.id`)
    and cannot await it — `ai_web_scraper._close_tab` does exactly that at `:3192`. Without it
    `getattr(target, "id", None)` returns None, `Target.closeTarget` is silently skipped, and the
    live two-tab gate (`verify_scrape_concurrency` H) cannot run at all on this driver: it SKIPS,
    which reads as coverage it does not have (CLAUDE.md §0bw).

    Never raises. A tab that works but cannot name itself must still be a working tab, so a failed
    lookup leaves `id` empty and `_close_tab` falls back to `page.close()` — which is the correct
    Playwright teardown anyway.
    """
    cdp = await ctx.new_cdp_session(page)
    tid = ""
    try:
        info = await cdp.send("Target.getTargetInfo", {})
        tid = str(((info or {}).get("targetInfo") or {}).get("targetId") or "")
    except Exception:                                                  # noqa: BLE001
        tid = ""
    return _PatchrightTarget(page, cdp, tid)


async def _pw_goto(page, url: str, wait_load: bool = True, timeout: float = 30):
    """The ONE navigation implementation, shared by the driver and by every tab it hands out.

    Shared rather than copied because the swallow is behavioural, not incidental (see
    `PatchrightChrome.get`), and a per-worker tab that RAISED where the base page returns None
    would make P9's concurrency behave differently from its own rollback path.
    """
    try:
        await page.goto(url, wait_until=("load" if wait_load else "domcontentloaded"),
                        timeout=float(timeout) * 1000.0)
    except Exception:                                                  # noqa: BLE001
        return None
    return None


async def _pw_content(page) -> str:
    try:
        return await page.content()
    except Exception:                                                  # noqa: BLE001
        return ""


async def _pw_evaluate(page, script: str):
    body = script.strip()
    expr = f"() => {{ {body} }}" if "return" in body else f"() => ({body})"
    try:
        return await page.evaluate(expr)
    except Exception:                                                  # noqa: BLE001
        return None


class _PatchrightTarget:
    """One page plus its OWN CDP session — the selenium_driverless `Target` surface, for P9.

    Only the members the crawl drives on a per-worker context are here (`get`, `page_source`,
    `execute_script`, `execute_cdp_cmd`, `close`), for the same reason the driver class is minimal:
    anything else should fail loudly here rather than behave subtly differently in production.
    """

    __slots__ = ("_page", "_cdp", "id")

    def __init__(self, page, cdp, target_id: str = ""):
        self._page, self._cdp = page, cdp
        # A PLAIN attribute, not a coroutine: `_close_tab` reads `getattr(target, "id", None)`
        # synchronously. Resolved by `_make_target`; "" when the lookup failed, which is falsy and
        # therefore takes the same path as a driver that never had ids.
        self.id = target_id

    async def get(self, url: str, wait_load: bool = True, timeout: float = 30):
        return await _pw_goto(self._page, url, wait_load=wait_load, timeout=timeout)

    @property
    def page_source(self):
        return _PageSourceProxy(lambda: _pw_content(self._page))

    async def execute_script(self, script: str, *args):
        return await _pw_evaluate(self._page, script)

    async def execute_cdp_cmd(self, cmd: str, cmd_args: dict | None = None, timeout: float = 10):
        return await self._cdp.send(cmd, cmd_args or {})

    async def close(self):
        """Disposed by the worker that opened it. Never raises: a tab that will not close must not
        take down the partition that finished successfully on it."""
        for fn in (getattr(self._cdp, "detach", None), getattr(self._page, "close", None)):
            if fn is None:
                continue
            try:
                await fn()
            except Exception:                                          # noqa: BLE001
                pass


class _PatchrightBrowserContext:
    """One Playwright BrowserContext, presented as the `new_window()` / `close()` pair P8 drives.

    ⚠️ THE CDP SESSION MUST COME FROM THE OWNING CONTEXT, not from the driver's persistent one.
    `new_cdp_session` is bound to a context AND a page, and the P6 clearance harvest reads
    `Network.getAllCookies` through exactly this session — measured to return only the owning
    context's jar, which is the property that makes per-domain isolation and the cheap tier
    compatible. A session taken from the wrong context would harvest the wrong cookies, silently.
    """

    __slots__ = ("_ctx",)

    def __init__(self, ctx):
        self._ctx = ctx

    @property
    def context_id(self) -> str:
        """An identifier for THIS context, for logging and for telling two contexts apart.

        ⚠️ Playwright's guid lives on the IMPL object (`ChannelOwner.__init__` sets `self._guid`),
        NOT on the async_api wrapper — `getattr(ctx, "_guid", "")` returns "" for every context,
        which made two genuinely different contexts compare EQUAL. Caught by the gate rather than
        by reading, which is why the fallback below is a per-object token instead of "": an id that
        is the same for everything is worse than an id that is obviously synthetic.
        """
        impl = getattr(self._ctx, "_impl_obj", None)
        guid = getattr(impl, "_guid", None) or getattr(self._ctx, "_guid", None)
        return str(guid) if guid else f"pw-{id(self._ctx):x}"

    async def new_window(self, type_hint: str = "tab", url: str = ""):
        page = await self._ctx.new_page()
        target = await _make_target(self._ctx, page)
        if url and url != "about:blank":
            await _pw_goto(page, url)
        return target

    async def close(self):
        await self._ctx.close()


class PatchrightChrome:
    """The selenium_driverless surface, backed by Patchright.

    Only the members this repo actually uses are implemented — verified by AST over the whole tree:
    `get`, `page_source`, `execute_script`, `execute_cdp_cmd`, `new_window`, `new_browser_context`,
    `targets`, `__aenter__`, `__aexit__` and the private `_process` the Chrome-pid file reads.
    Anything else is deliberately absent so a caller that needs more fails loudly here rather than
    behaving subtly differently in production.

    `targets` is the one member no PRODUCTION path calls (grep: every other `.targets` in the tree is
    `ast.Assign.targets`). It is here because `verify_scrape_concurrency` H drives it, and that gate
    is the only LIVE check that two workers' tabs do not cross-attribute pages — under a driver that
    cannot answer it, it SKIPS and reports coverage it does not have.
    """

    def __init__(self, *, executable_path: str = "", headless: bool = True,
                 args: list | None = None, user_data_dir: str = "",
                 timeout: float = 90.0, debug: bool = False):
        self._exec = executable_path or ""
        self._headless = headless
        self._args = list(args or [])
        # A profile dir we NAME OURSELVES, and the name MUST match what the server's orphan sweep
        # greps for — server.py's SCRAPE_CHROME_PROFILE_TAG = "atmos-scrape-chrome-". The old
        # teardown matched `selenium_driverless_`, which worked only because that library happened
        # to name its temp dir that way: a third-party implementation detail that matches NOTHING
        # under Patchright, so the sweep would reap no orphans and report nothing.
        #
        # ⚠️ THESE TWO STRINGS ARE ONE CONTRACT ACROSS TWO FILES. If they drift, Chrome processes
        # from crashed runs accumulate silently — there is no error, just a slow leak. The server
        # passes the exact directory in SCRAPER_CHROME_PROFILE_DIR; honour it when present rather
        # than inventing our own, so the run's Chrome carries the id of the run that leaked it.
        # The TAG is read too, not just the DIR. When the server hands us an explicit
        # SCRAPER_CHROME_PROFILE_DIR we use it verbatim; when it does not — an in-process run, a
        # direct call, the web-search stealth rescue — we still have to produce a directory the
        # sweep can match, so the tag becomes the prefix. Defaulting the prefix to a literal here
        # instead would leave exactly the un-reapable orphans this whole mechanism exists to catch,
        # in precisely the paths that do not go through the detached spawn.
        _tag = os.environ.get("SCRAPER_CHROME_PROFILE_TAG") or "atmos-scrape-chrome-"
        # ⚠️ REMEMBER WHETHER WE CREATED IT. Only a directory this object minted may be deleted on
        # close: a caller-supplied path or SCRAPER_CHROME_PROFILE_DIR belongs to whoever set it, and
        # the server points that at a per-run profile it manages itself. Deleting someone else's
        # profile is a far worse bug than leaking a temp dir.
        _given = user_data_dir or os.environ.get("SCRAPER_CHROME_PROFILE_DIR")
        self._user_data_dir = _given or tempfile.mkdtemp(prefix=_tag)
        self._owns_profile_dir = not _given
        self._timeout = float(timeout)
        self._debug = bool(debug)
        self._pw = None
        self._ctx = None
        self._page = None
        self._cdp = None

    # ── lifecycle ────────────────────────────────────────────────────────────
    async def __aenter__(self):
        self._pw = await _async_playwright().start()
        kw = {
            "user_data_dir": self._user_data_dir,
            "headless": self._headless,
            "args": self._args,
            # no_viewport keeps the real window size instead of Playwright's 1280x720 default —
            # which is one of the exact values bot detectors test for.
            "no_viewport": True,
        }
        if self._exec:
            kw["executable_path"] = self._exec
        else:
            # Patchright's own guidance: prefer real Chrome over bundled Chromium for stealth.
            kw["channel"] = "chrome"
        try:
            self._ctx = await self._pw.chromium.launch_persistent_context(**kw)
        except Exception:
            # ⚠️ A FAILED LAUNCH MUST NOT LEAK ITS PROFILE. `__aexit__` — where the cleanup lives —
            # never runs when `__aenter__` raises, so without this every failed launch leaves a
            # directory behind forever. That is the COMMON case on a mis-provisioned box (wrong
            # Chrome path, missing channel), i.e. exactly the situation that retries and therefore
            # leaks fastest. Found by a launch that failed during the test of the cleanup itself.
            await self._discard_profile_dir(stop_playwright=True)
            raise
        pages = self._ctx.pages
        self._page = pages[0] if pages else await self._ctx.new_page()
        self._cdp = await self._ctx.new_cdp_session(self._page)
        return self

    async def __aexit__(self, exc_type, exc, tb):
        """Close the browser. BOUNDED, because a teardown that can hang forever is worse than a
        teardown that fails.

        ⚠️ MEASURED DIFFERENCE FROM selenium_driverless, and the reason this bound exists.
        Playwright's transport is bound to the loop that created it. Ask this driver to close from a
        DIFFERENT loop — in particular one created after the original was closed — and `ctx.close()`
        waits on a future that loop will never run: it hangs, indefinitely. selenium_driverless
        degrades instead (measured 7.0s, noisy, but it returns).

        That matters because `ai_web_scraper._reset_driver` wraps this in `asyncio.shield`, so an
        outer `wait_for` cancels the CALLER while this keeps running — and the `_kill_chrome_group`
        backstop that reaps the browser sits AFTER the await, so it never runs. Net effect of an
        unbounded hang here: the caller blocks and Chrome leaks, which is precisely the orphan the
        server's sweep exists to prevent.

        Bounding it converts that into "raise, get logged as `Chrome close error (ignored)`, and let
        `_kill_chrome_group` reap the browser" — the path that module already has, and the reason
        every step below still swallows its own exception. A close that cannot talk to its browser
        has nothing left to do politely.
        """
        for close in (getattr(self._ctx, "close", None), getattr(self._pw, "stop", None)):
            if close is None:
                continue
            try:
                await asyncio.wait_for(close(), timeout=CLOSE_TIMEOUT)
            except Exception:                                          # noqa: BLE001 — incl. TimeoutError
                pass
        self._ctx = self._page = self._cdp = self._pw = None

        # ── REMOVE OUR OWN PROFILE DIRECTORY ────────────────────────────────────────────────────
        # A persistent-context profile is not small, and one is minted per browser. MEASURED on this
        # box: **183 `atmos-scrape-chrome-*` directories** accumulated in TMPDIR during development,
        # none of them ever removed — a slow disk leak that in production grows for as long as the
        # service runs, and one nobody would notice until a disk filled.
        #
        # AFTER the close attempts above, deliberately: removing a live Chrome's profile is how you
        # corrupt a running browser rather than clean up after a stopped one. Best-effort, because a
        # teardown must never raise — and if the close timed out, Chrome may still hold files here,
        # in which case `_kill_chrome_group` reaps the process and the next boot's sweep finds the
        # remains. A leaked directory is the acceptable failure; a raised teardown is not.
        await self._discard_profile_dir()
        return False

    async def _discard_profile_dir(self, stop_playwright: bool = False) -> None:
        """Remove the profile directory THIS object minted. Never raises.

        Shared by the normal teardown and by the failed-launch path, because a directory leaked on
        the error path is leaked just as permanently as one leaked on the happy path — and the error
        path retries, so it leaks faster.
        """
        if stop_playwright and self._pw is not None:
            try:
                await asyncio.wait_for(self._pw.stop(), timeout=CLOSE_TIMEOUT)
            except Exception:                                          # noqa: BLE001
                pass
            self._pw = None
        if self._owns_profile_dir and self._user_data_dir:
            shutil.rmtree(self._user_data_dir, ignore_errors=True)     # ignore_errors: never raises

    # ── the surface webtool/search.py and ai_web_scraper depend on ───────────
    async def get(self, url: str, wait_load: bool = True, timeout: float = 30):
        """Navigate. `wait_load=False` means DOM only — no stylesheets/images/fonts.

        A navigation FAILURE MUST NOT RAISE past the caller's expectations: selenium_driverless
        returned partial content where Playwright raises TimeoutError, and `scrape()` deliberately
        logs the error and then reads whatever is on the page ("grabbing whatever is on the page").
        Swallowing it here preserves that behaviour, so a slow page still yields its DOM instead of
        becoming a hard failure the moment the driver changed underneath.
        """
        return await _pw_goto(self._page, url, wait_load=wait_load, timeout=timeout)

    @property
    def page_source(self):
        return _PageSourceProxy(lambda: _pw_content(self._page))

    async def execute_script(self, script: str, *args):
        """selenium_driverless takes a bare JS body with `return …`; Playwright wants an expression.

        Wrapping in an IIFE-style arrow makes `return navigator.userAgent` — which every call site
        in this repo writes — valid input, so no caller has to change.
        """
        return await _pw_evaluate(self._page, script)

    async def execute_cdp_cmd(self, cmd: str, cmd_args: dict | None = None, timeout: float = 10):
        return await self._cdp.send(cmd, cmd_args or {})

    async def new_window(self, type_hint: str = "tab", url: str = "", activate: bool = True):
        """A NEW, INDEPENDENT browsing context — the per-worker tab P9 requires.

        selenium_driverless's `Chrome.new_window()` returns a `Target`; this returns the equivalent.
        Without it this adapter would be the driver that CANNOT give a worker its own tab, and
        `ai_web_scraper._tabs_supported()` would (correctly) collapse a concurrent run back to one
        worker — i.e. picking the licence-clean driver would silently cost the concurrency. That is
        the §0ca "one phase quietly disabling another" shape, and the fix is to implement the
        capability rather than to document the interaction.

        ⚠️ EACH PAGE GETS ITS OWN CDP SESSION. `new_cdp_session` is bound to a specific page, and
        `Network.setUserAgentOverride` / `Emulation.setDeviceMetricsOverride` are PER-TARGET — so a
        tab sharing the base page's session would apply the caller's identity to the WRONG page and
        leave its own reporting `HeadlessChrome` at 800x600. That is the UA/client-hint mismatch
        this whole adapter's header warns about, arriving one level down.

        `type_hint` is accepted for signature parity and ignored: Playwright's `new_page()` is a tab
        in the SAME persistent context. That is the right default for a caller that just wants
        another tab — it keeps the cookie jar the P6 clearance lives in — and P8 does NOT change it.
        A caller that wants a domain of its own asks for `new_browser_context()` instead and takes
        its tab from there, so the two needs are answered by two methods rather than by one method
        that guesses.
        """
        page = await self._ctx.new_page()
        target = await _make_target(self._ctx, page)
        if url:
            await _pw_goto(page, url)
        return target

    @property
    def targets(self):
        """`await driver.targets` — a DICT KEYED BY CDP TARGET ID, the selenium_driverless shape.

        Read via the browser-domain `Target.getTargets`, which is MEASURED to work over this
        adapter's page-scoped CDP session (browser-domain commands are not restricted to a
        browser-scoped session here). Without it `verify_scrape_concurrency` H — the ONLY live
        assertion that two workers' tabs do not cross-attribute pages — raises AttributeError and
        SKIPS, on the very driver being promoted to default. A gate that cannot run is not a gate.

        Never raises: an empty mapping is the honest answer when the browser will not enumerate,
        and every caller compares SET MEMBERSHIP of ids it already holds rather than a count (Chrome
        creates and reaps its own targets whenever it likes, so a count comparison is racy).
        """
        async def _fetch():
            try:
                res = await self._cdp.send("Target.getTargets", {})
            except Exception:                                          # noqa: BLE001
                return {}
            out = {}
            for info in ((res or {}).get("targetInfos") or []):
                tid = str((info or {}).get("targetId") or "")
                if tid:
                    out[tid] = info
            return out
        return _PageSourceProxy(_fetch)

    async def new_browser_context(self):
        """A separate BROWSING CONTEXT — its own cookie jar, storage, HTTP cache and connections.

        P8: one context per registrable domain, so a third-party embedded on two crawled sites can
        no longer read one identity across both. See `scraper_context` for what this does and does
        NOT buy (it does not change the IP or the fingerprint, and first-party cookies were already
        origin-scoped).

        Returns None when this build cannot do it, and the caller keeps the shared context.
        `BrowserContext.browser` is documented to return null for contexts that are not owned by a
        normal browser, so it is CHECKED rather than assumed — measured non-None on patchright
        1.58.2 with a persistent context, and the check is what stops a future build regressing to
        an AttributeError in the middle of a crawl.

        `no_viewport=True` mirrors the persistent-context launch: Playwright's 1280x720 default is
        one of the exact values bot detectors test for, and a per-domain context that quietly
        adopted it would give the run TWO different screen geometries from one IP — the P1
        coherence failure arriving by a new route.
        """
        browser = getattr(self._ctx, "browser", None)
        if browser is None or not callable(getattr(browser, "new_context", None)):
            return None
        ctx = await browser.new_context(no_viewport=True)
        return _PatchrightBrowserContext(ctx)

    # ── the Chrome pid, for the server's teardown ────────────────────────────
    @property
    def _process(self):
        """A stand-in exposing `.pid`, because the child publishes it to SCRAPE_CHROME_PID_FILE and
        the server killpg's that pid's GROUP.

        ⚠️ CORRECTION TO AN EARLIER ASSUMPTION IN THIS FILE, recorded because it was wrong in the
        dangerous direction. It initially said "Playwright does not setsid, so the browser's group
        may be ours". Reading the source settles it: processLauncher.js spawns the browser with
        `detached: process.platform !== "win32"` — setsid on POSIX — and reaps it with
        `process.kill(-pid)`. So Chrome DOES lead its own group under Patchright and the existing
        killpg contract holds unchanged.

        What genuinely differs is that Playwright inserts a NODE DRIVER between us and the browser,
        and THAT process is started without start_new_session, so it sits in OUR group. Publishing
        the node pid would make the server's killpg terminate the scrape while Chrome kept running.
        `browser_pid()` therefore ignores the object graph entirely and asserts group-leadership on
        whatever it finds. _kill_chrome_group's `pgid == os.getpgid(0)` refusal remains the backstop.
        """
        return _Proc(self.browser_pid())

    def browser_pid(self):
        """The real Chrome pid, found by our OWN --user-data-dir marker. None if not found.

        Playwright's Python API exposes NO browser pid, so it has to be derived — and the obvious
        derivations are dangerous:

          · The Playwright object graph gives you the NODE DRIVER's pid. That driver is spawned by
            asyncio.create_subprocess_exec with no start_new_session, so it sits in OUR OWN process
            group. Publishing it to SCRAPE_CHROME_PID_FILE would make the server's killpg terminate
            THE SCRAPE ITSELF, leave Chrome running, and report success.
          · Guessing at Playwright's own default profile name (playwright_chromiumdev_profile-*)
            would also match an unrelated Playwright script or test suite on the same box.

        So we match the profile directory WE named, which appears in Chrome's argv via
        --user-data-dir and belongs to this run alone. Same principle as the orphan sweep: key on
        something we control, never on a third party's internals.

        Chrome IS a group leader under Playwright — verified in the source, not assumed:
        processLauncher.js sets `detached: process.platform !== "win32"` (setsid on POSIX) and reaps
        with `process.kill(-pid)`. So the existing killpg contract holds — but the result is checked
        against that invariant below rather than trusted, because a non-leader pid is exactly the
        failure that would kill the run instead of the browser.
        """
        import subprocess
        try:
            out = subprocess.run(["pgrep", "-f", self._user_data_dir],
                                 capture_output=True, text=True, timeout=5).stdout.split()
        except Exception:                                              # noqa: BLE001
            return None
        for tok in out:
            try:
                pid = int(tok)
                if pid == os.getpid():
                    continue
                # ONLY a group leader is publishable. The server killpg's this pid's whole group, so
                # a non-leader would take down whatever else shares that group — us.
                if os.getpgid(pid) == pid:
                    return pid
            except (ValueError, ProcessLookupError, PermissionError, OSError):
                continue
        return None


class _Proc:
    __slots__ = ("pid",)

    def __init__(self, pid):
        self.pid = pid


def make_chrome(*, executable_path: str = "", headless: bool = True, args: list | None = None,
                timeout: float = 90.0, debug: bool = False) -> PatchrightChrome:
    """Factory mirroring `driverless_webdriver.Chrome(options=…, timeout=…, debug=…)`."""
    if not available():
        raise RuntimeError(f"patchright is not installed ({import_error()}) — "
                           "pip install patchright, or set SCRAPER_DRIVER=driverless")
    return PatchrightChrome(executable_path=executable_path, headless=headless, args=args,
                            timeout=timeout, debug=debug)
