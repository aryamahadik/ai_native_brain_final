"""P8 — one browsing CONTEXT per registrable domain.

WHAT THIS ACTUALLY BUYS, STATED HONESTLY, BECAUSE THE PLAN'S OWN PHRASING IS WRONG IN BOTH
DIRECTIONS AND SHIPPING A COMMENT THAT REPEATS IT WOULD BE WORSE THAN SHIPPING NOTHING.

`docs/SCRAPER_REBUILD.md` P8 says a shared browser means "a block earned on site A is carried into
site B". That is **largely false for the mechanism it names**: first-party cookies are ORIGIN-SCOPED
by the browser, so site B never receives a cookie site A set, shared context or not. And the two
things that genuinely ARE shared across every domain in a run — **the IP and the fingerprint** — are
NOT fixed here either, because a new browsing context changes neither. We run no proxy by design
(`scraper_clearance` depends on that single static egress to satisfy Cloudflare's IP binding), and
`_apply_identity` deliberately presents ONE coherent desktop identity.

So this is built for the surfaces a context boundary actually moves, all of which are real
cross-site correlation channels rather than per-site blocks:

  · **third-party linkage** — a tracker, ad network or anti-bot vendor embedded on BOTH site A and
    site B reads ITS OWN cookie/localStorage under its own origin, and today that storage is one
    jar, so it sees one identity crawling both. Separate contexts give it two. This is the reason
    the phase is worth building.
  · **HTTP cache** — one shared cache across every domain in a run leaks timing-observable state
    between sites, and a cross-site resource fetched for A is served from cache for B.
  · **connection pool and TLS session tickets** — a resumed TLS session and a reused HTTP/2
    connection are both linkable across the sites that share them.
  · **storage generally** — localStorage / IndexedDB / service workers, same argument as cookies but
    without the origin-scoping caveat mattering, since the linkage is again third-party.

WHAT IT COSTS, MEASURED, NOT ASSERTED: see `SCRAPER_CONTEXT_ISOLATION` in `ai_web_scraper.py` and
`tools/verify_context_isolation.py`. A context is not free — it is its own StoragePartition and
network context, and it forbids renderer-process sharing with the base context — and the memory
admission gate (`SCRAPER_WORKER_MIN_FREE_MB`, `SCRAPER_TAB_MAX_MB`) exists because the honest
failure mode of getting browser memory wrong on this box is an OOM that kills the backend service.
Peak context count is bounded by the WORKER count, not by the domain count, because a context is
opened and disposed per partition and a worker runs one partition at a time — so the existing gate
already bounds this, and no second gate is introduced that could disagree with it.

⚠️ THE P6 INTERACTION IS THE LOAD-BEARING PART. `scraper_clearance` harvests `cf_clearance` /
`__cf_bm` out of the browser jar via `Network.getAllCookies` and replays them over curl_cffi — a
22x win. A clearance is stored PER DOMAIN, and each domain now owns its context, so the harvest MUST
read that context's jar. MEASURED on real Chrome (Chrome 151, both drivers): a page-level CDP
session's `Network.getAllCookies` returns **only its own context's cookies** — context A saw
`probe=AAA` and context B saw `probe=BBB`, never both. That is what makes the harvest correct here
rather than merely unchanged. `tools/verify_context_isolation.py` re-measures it end to end through
the real `_post_navigation_stack` and the real `scraper_clearance.fetch`, because a silent loss of
the cheap tier would keep every gate green while deleting P6's entire benefit.

TWO DRIVERS, TWO MECHANISMS, ONE SURFACE
----------------------------------------
· **patchright** — `context.browser.new_context()`. The Playwright specifics stay inside
  `scraper_patchright.PatchrightChrome.new_browser_context()`, which is that adapter's whole job.
· **selenium_driverless** (still the DEFAULT, `SCRAPER_DRIVER=driverless`) — raw CDP
  `Target.createBrowserContext` + `Target.createTarget` + `driver.get_target(id)`.

  ⚠️ **`selenium_driverless.Chrome.new_context()` EXISTS AND IS BROKEN ON THE INSTALLED STACK, and
  this was measured, not read.** It calls `ensure_extensions_incognito_allowed()`, which calls
  `Target.close()`, which reaches `cdp_socket.socket.close()` → `self._ws.open` — an attribute
  `websockets` removed in 14.x (we run 15.0.1). Live result on real Chrome:
  `AttributeError: 'ClientConnection' object has no attribute 'open'`, and no context is created.
  This is the SAME library-versus-websockets breakage `ai_web_scraper._close_tab` already documents
  for `Target.close()`. So the library's own entry point is unusable and the raw CDP calls
  underneath it are used instead — which is also the more honest dependency, since it keys on the
  protocol rather than on a third party's internals (the same principle as the orphan sweep).

DEGRADE, NEVER FAIL. Every failure path here returns None and the caller keeps the shared context —
a run without isolation is the pre-P8 crawl, which is a working crawl. A run that dies because a
correlation-hardening nicety could not be applied is not.
"""
from __future__ import annotations

import os

# Default ON. The capability is measured per driver at runtime rather than assumed, and a driver
# that cannot provide a context degrades to the shared one, so "on" cannot break a crawl — it can
# only fail to improve one.
CONTEXT_ISOLATION = os.getenv("SCRAPER_CONTEXT_ISOLATION", "1") not in ("0", "", "false", "False")


def enabled() -> bool:
    return CONTEXT_ISOLATION


class _CdpBrowserContext:
    """A real Chromium browser context, driven over raw CDP. The selenium_driverless path.

    Holds the BROWSER-level CDP sender rather than the driver, because `Target.createBrowserContext`
    and `Target.disposeBrowserContext` are browser-domain commands: a page session is the wrong
    place to send them, and on selenium_driverless the browser session is `driver.base_target`.
    """

    __slots__ = ("_driver", "_browser", "_id", "label", "_targets", "kind")

    def __init__(self, driver, browser, context_id: str, label: str = ""):
        self._driver, self._browser, self._id = driver, browser, context_id
        self.label, self._targets, self.kind = label, [], "cdp"

    @property
    def context_id(self) -> str:
        return self._id

    async def new_window(self, type_hint: str = "tab", url: str = "about:blank"):
        """A tab INSIDE this context. Named `new_window` to match the driver surface the crawl
        already drives, so `_Tab.recycle_if_heavy` can call the same method on either object."""
        res = await self._browser.execute_cdp_cmd(
            "Target.createTarget", {"url": url or "about:blank", "browserContextId": self._id})
        tid = res.get("targetId")
        if not tid:
            raise RuntimeError("Target.createTarget returned no targetId")
        target = await self._driver.get_target(tid, timeout=10)
        self._targets.append(tid)
        return target

    async def close(self) -> bool:
        """Dispose the context and everything in it. Never raises.

        ⚠️ THIS IS A STRONGER BACKSTOP THAN THE TAB CLOSE, and that is a real benefit rather than a
        note. `ai_web_scraper._close_tab` documents that `Target.close()` is broken on this stack
        (websockets >= 14), so tab disposal already leans on `Target.closeTarget`.
        `Target.disposeBrowserContext` reaps every target in the context regardless — a tab that
        could not be closed individually still goes away when its context does.
        """
        try:
            await self._browser.execute_cdp_cmd(
                "Target.disposeBrowserContext", {"browserContextId": self._id})
            return True
        except Exception:                                              # noqa: BLE001
            return False


class _AdapterBrowserContext:
    """A context supplied by a driver ADAPTER that knows its own engine — the patchright path.

    Deliberately a thin pass-through: the engine specifics belong in `scraper_patchright`, whose
    entire purpose is to present this repo's driver surface over Playwright. Duplicating them here
    would put Playwright knowledge in two files that must then agree.
    """

    __slots__ = ("_inner", "label", "kind")

    def __init__(self, inner, label: str = ""):
        self._inner, self.label, self.kind = inner, label, "adapter"

    @property
    def context_id(self) -> str:
        return getattr(self._inner, "context_id", "") or ""

    async def new_window(self, type_hint: str = "tab", url: str = "about:blank"):
        return await self._inner.new_window(type_hint, url=url)

    async def close(self) -> bool:
        try:
            await self._inner.close()
            return True
        except Exception:                                              # noqa: BLE001
            return False


def _browser_sender(driver):
    """The object that can send BROWSER-domain CDP commands, or None.

    `driver.base_target` on selenium_driverless is the browser-level session. Falling back to the
    driver itself is deliberate but checked by the caller: a page-level session will simply reject
    `Target.createBrowserContext`, which surfaces as "cannot isolate" rather than as a wrong-looking
    success.
    """
    bt = getattr(driver, "base_target", None)
    if bt is not None and callable(getattr(bt, "execute_cdp_cmd", None)):
        return bt
    return driver if callable(getattr(driver, "execute_cdp_cmd", None)) else None


async def open_context(driver, label: str = "", log=None):
    """One browsing context for one registrable domain. Returns a handle, or **None**.

    None means "keep using the shared context" and is a NORMAL outcome, not an error: the knob is
    off, the driver cannot do it, or the browser refused. The caller must treat None as the pre-P8
    behaviour rather than as a failure to propagate — a correlation-hardening measure must never be
    able to fail a crawl.
    """
    if not CONTEXT_ISOLATION or driver is None:
        return None

    # 1) A driver adapter that owns its engine answers for itself (patchright).
    mk = getattr(driver, "new_browser_context", None)
    if callable(mk):
        try:
            inner = await mk()
            if inner is not None:
                return _AdapterBrowserContext(inner, label)
        except Exception as e:                                         # noqa: BLE001
            if log:
                log.warning(f"   ⚠️  per-domain context unavailable via the driver adapter "
                            f"({type(e).__name__}: {e}) — sharing the browser context"
                            f"{(' — ' + label) if label else ''}")
            return None

    # 2) Raw CDP (selenium_driverless). See the module note on why the library's own new_context()
    #    is not used.
    browser = _browser_sender(driver)
    if browser is None or not callable(getattr(driver, "get_target", None)):
        return None
    try:
        # disposeOnDetach=False: the context must outlive the CDP session that created it and be
        # disposed by US, in the worker's finally — the same ownership rule the tab already has.
        res = await browser.execute_cdp_cmd("Target.createBrowserContext", {"disposeOnDetach": False})
        cid = res.get("browserContextId")
        if not cid:
            return None
        return _CdpBrowserContext(driver, browser, cid, label)
    except Exception as e:                                             # noqa: BLE001
        if log:
            log.warning(f"   ⚠️  could not create a per-domain browsing context "
                        f"({type(e).__name__}: {e}) — sharing the browser context"
                        f"{(' — ' + label) if label else ''}")
        return None


async def supported(driver) -> bool:
    """Can this driver isolate at all? A CAPABILITY PROBE that actually creates and disposes one.

    Asked of the live driver rather than of `SCRAPER_DRIVER`, for the same reason
    `ai_web_scraper._tabs_supported` is: the honest question is whether the object in our hands can
    do it, and a probe flips on by itself the day a driver grows the capability.
    """
    ctx = await open_context(driver, label="probe")
    if ctx is None:
        return False
    await ctx.close()
    return True
