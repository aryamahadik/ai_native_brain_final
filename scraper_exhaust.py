"""Dynamic-list exhaustion — follow load-more and infinite scroll, generically.

THE GAP THIS CLOSES. The scraper classifies pagination into four kinds and follows exactly one:

    next_page        ✅ followed
    load_more        ❌ "cannot follow automatically"
    infinite_scroll  ❌ "cannot follow automatically"
    none             ✅ correct

So the old-fashioned web is scraped fully and the modern web — Reddit, most review platforms, nearly
every SPA list — yields PAGE 1, while the logs say the run completed.

WHY IT WAS NOT SIMPLY A MISSING `if`. Two compounding causes, both structural:

  1. `scrape()` returns an HTML STRING. By the time `process_html` classifies the page as
     infinite_scroll, the browser has left it. A `next_page` href survives that trip because it is
     just text; a scroll or a click does not — it needs a live page. Hence this module runs INSIDE
     `scrape()`, before the DOM is flattened to a string.
  2. The control harvest scanned `soup.find_all("a", href=True)`. A load-more control is a
     `<button>` with no href at all, so it never entered the candidate list and the model was asked
     to classify from evidence it had never been shown.

EVERYTHING HERE IS GENERIC — no per-site selectors, no domain table. The universal signal is
"did new items appear?", which is a property of the DOM rather than of a site, and it is the same
question on Reddit, on Trustpilot, and on a site nobody has seen before.

⚠️ VIRTUALISED LISTS ARE THE TRAP. react-window and friends RECYCLE nodes: scrolling replaces the
contents of ~8 divs rather than appending. The node count never grows, so a naive "did the count
increase?" check reports exhaustion immediately AND reading once at the end returns only the last
screen. That is why progress is measured by the set of item IDENTITIES ever seen, not by node count,
and why items are harvested incrementally on every step rather than once at the end.
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import os
import threading
import time
from urllib.parse import urlparse

# Every budget here is nested inside the caller's. This codebase has hit the
# "inner cap smaller than the outer budget" defect five times (CLAUDE.md §0ba/§0bb/§0bc), so the
# ordering is asserted at import rather than left to be discovered in production.
EXHAUST_ENABLED = os.getenv("SCRAPER_EXHAUST", "1") not in ("0", "", "false", "False")
EXHAUST_MAX_STEPS = int(os.getenv("SCRAPER_EXHAUST_MAX_STEPS", "40"))      # clicks/scrolls per page
EXHAUST_MAX_SEC = float(os.getenv("SCRAPER_EXHAUST_MAX_SEC", "45"))        # wall clock per page
EXHAUST_SETTLE_MS = int(os.getenv("SCRAPER_EXHAUST_SETTLE_MS", "600"))     # wait after each step
# Consecutive rounds that produced NO EVIDENCE OF ANY KIND before the list is called exhausted.
# ⚠️ READ `_progressed` BELOW BEFORE TUNING THIS. It counts rounds in which nothing new appeared AND
# the scroller could not advance AND the document did not grow — i.e. rounds with nothing left to
# try. It does NOT count a barren round that merely travelled, which is why it is no longer coupled
# to (batch height ÷ step size) and no longer has to be raised per site.
EXHAUST_STABLE_ROUNDS = int(os.getenv("SCRAPER_EXHAUST_STABLE_ROUNDS", "2"))
EXHAUST_MAX_ITEMS = int(os.getenv("SCRAPER_EXHAUST_MAX_ITEMS", "2000"))    # per page
# An exhausted infinite feed grows its DOM WITHOUT BOUND — that is what exhausting one means. On a
# 24GB box that also runs ArcadeDB and torch, an unbounded page is how the run OOMs the machine
# rather than merely being slow, so the size ceiling is a safety limit, not a tuning knob.
EXHAUST_MAX_HTML_MB = float(os.getenv("SCRAPER_EXHAUST_MAX_HTML_MB", "12"))

# The step budget must fit inside the wall clock, which must fit inside the caller's page budget.
_MIN_STEP_SEC = EXHAUST_SETTLE_MS / 1000.0
if EXHAUST_MAX_STEPS * _MIN_STEP_SEC > EXHAUST_MAX_SEC:
    # Not fatal — the wall clock simply wins — but say so, because a silently unreachable step
    # budget is how "why did it only scroll 8 times?" becomes an afternoon.
    print(f"[exhaust] note: {EXHAUST_MAX_STEPS} steps x {_MIN_STEP_SEC:.1f}s settle exceeds the "
          f"{EXHAUST_MAX_SEC:.0f}s wall clock — the clock will bind first")


# ── THE RUN LEDGER — the producer `server.py::_scrape_exhaust_receipt` has been waiting for ───
# `exhaust()` returns a PER-PAGE receipt, and a per-page receipt dies with the page: the reader,
# the /status route and the panel are all per-RUN. So the pages are accumulated here, exactly as
# `ai_web_scraper.llm_ledger()` accumulates model spend, and written into `<output>_status.json`
# beside the existing "llm" key on the same cadence.
#
# ⚠️ THIS IS WHAT MAKES `capped` MEAN ANYTHING. `capped=True` says "the list may hold more", and
# until this existed it reached the run log and nothing else — so a TRUNCATED page was, downstream,
# byte-indistinguishable from a complete one. That is the no-silent-truncation contract every other
# receipt in this codebase carries (§0h, §0bb), and it was the one receipt that could not keep it.
#
# THE READER VALIDATES; THIS WRITER GUARANTEES. `_scrape_exhaust_receipt` drops the whole receipt
# when `pages<=0`, `capped>pages`, `walkable>endpoints` or `sum(kinds)>pages` — it renders ABSENT
# rather than reassuringly complete. Every one of those invariants therefore holds BY CONSTRUCTION
# below rather than by hoping: `capped` and `kinds` are only ever incremented on the same pages that
# incremented `pages`, and `walkable` only on a page that incremented `endpoints`.
_LEDGER_LOCK = threading.Lock()


def _blank_ledger() -> dict:
    return {"pages": 0, "items": 0, "capped": 0, "steps": 0,
            "kinds": {}, "endpoints": 0, "walkable": 0}


_LEDGER: dict = _blank_ledger()

# The kinds the reader will render. An ALLOWLIST, mirroring `server.py::_EXHAUST_KINDS`: `none` is
# what the probe reports for a page with no dynamic list, i.e. nothing to claim.
_LEDGER_KINDS = ("load_more", "infinite_scroll", "static")


# ── P6 × P7 HINT (per-run, in-process) ───────────────────────────────────────
# Once a domain has a Cloudflare clearance, `scrape()`'s cheap tier used to return HTML BEFORE
# `_post_navigation_stack` — so load-more / infinite-scroll never ran on the 2nd+ URL of that
# domain (§0ca / SCRAPER_P7_DESIGN §1). This memo records what the FIRST browser visit saw so the
# cheap-tier gate can decline when a later URL still needs a live page.
#
# Keyed by host (netloc, www-stripped) — same grain clearance uses. Per-RUN only: a stale endpoint
# from a previous crawl must not silently produce an empty list.
_EXHAUST_HINT: dict = {}
_EXHAUST_HINT_LOCK = threading.Lock()
_EXHAUST_HINT_MAX = 128
_DYNAMIC_KINDS = frozenset(("load_more", "infinite_scroll"))


def _hint_host(url: str) -> str:
    try:
        host = (urlparse(url or "").netloc or "").lower().strip().rstrip(".")
        if "@" in host:
            host = host.rsplit("@", 1)[-1]
        host = host.split(":", 1)[0]
        if host.startswith("www."):
            host = host[4:]
        return host
    except Exception:                                                  # noqa: BLE001
        return ""


def remember_exhaust_hint(
    url: str,
    info: dict | None = None,
    endpoint: dict | None = None,
) -> None:
    """Record whether this host's list is static or needs a browser (and any walkable API).

    Never raises. A later STATIC page on a host already marked dynamic does NOT downgrade the
    hint — one load-more page on the domain means later URLs must keep the browser until we know
    otherwise. A walkable endpoint upgrades an existing dynamic hint.
    """
    host = _hint_host(url)
    if not host:
        return
    info = info or {}
    try:
        steps = int(info.get("steps") or 0)
    except (TypeError, ValueError):
        steps = 0
    kind = str(info.get("kind") or "")
    if steps > 0 and kind in _DYNAMIC_KINDS:
        memo_kind = kind
    elif steps > 0:
        # Exhausted something (unknown kind) — treat as dynamic so we don't cheap-tier skip it.
        memo_kind = kind if kind in _DYNAMIC_KINDS else "load_more"
    else:
        memo_kind = "static"

    ep_url = None
    cursor = None
    if endpoint and (endpoint or {}).get("url") and (endpoint or {}).get("walkable"):
        ep_url = endpoint["url"]
        cursor = {"params": list(endpoint.get("params") or [])}

    with _EXHAUST_HINT_LOCK:
        prev = _EXHAUST_HINT.get(host)
        if prev and prev.get("kind") in _DYNAMIC_KINDS and memo_kind == "static":
            if ep_url:
                prev["endpoint"] = ep_url
                prev["cursor"] = cursor
                prev["seen_at"] = time.time()
            return
        if len(_EXHAUST_HINT) >= _EXHAUST_HINT_MAX and host not in _EXHAUST_HINT:
            _EXHAUST_HINT.clear()
        _EXHAUST_HINT[host] = {
            "kind": memo_kind,
            "endpoint": ep_url or ((prev or {}).get("endpoint")),
            "cursor": cursor if cursor is not None else ((prev or {}).get("cursor")),
            "seen_at": time.time(),
        }


def exhaust_hint(url: str) -> dict | None:
    """Snapshot of the per-host memo, or None. Safe to pass across threads (deep copy)."""
    host = _hint_host(url)
    if not host:
        return None
    with _EXHAUST_HINT_LOCK:
        row = _EXHAUST_HINT.get(host)
        return copy.deepcopy(row) if row else None


def cheap_tier_ok(url: str) -> tuple[bool, str]:
    """Whether curl_cffi may serve this URL without a browser.

    Returns (ok, reason):
      · ``no_hint`` / ``static`` → cheap OK (classic ``?page=N`` HTML is enough)
      · any dynamic kind          → decline; use the browser

    ⚠️ ANY dynamic hint declines the cheap tier. An earlier branch allowed cheap when a
    walkable XHR endpoint was remembered, on the theory that ``walk_endpoint`` would cover
    pages 2..N — but ``walk_endpoint`` only runs inside ``_post_navigation_stack``, which
    ``scrape()``'s cheap-tier early-return skips. Allowing cheap there was page-1 forever.
    Until walk is also wired onto the cheap return path, dynamic → browser is the only
    correct answer.
    """
    hint = exhaust_hint(url)
    if not hint:
        return True, "no_hint"
    kind = str(hint.get("kind") or "static")
    if kind not in _DYNAMIC_KINDS:
        return True, "static"
    return False, f"dynamic_{kind}"


def record_page(info: dict, endpoint: dict | None = None, *, url: str = "") -> None:
    """Fold ONE page's receipt into the run ledger. Never raises — a malformed receipt must cost a
    statistic, never a page.

    ⚠️ ONLY PAGES THAT ACTUALLY PAGINATED COUNT. A page with no dynamic list ran `exhaust()`, took
    zero steps and was never paginated; counting it would dilute the only numbers here that mean
    anything, and would make `pages` a count of "pages visited" wearing the name of something else.
    Endpoint discovery is deliberately NOT gated on that — it runs on every page and is reported on
    its own terms, so `endpoints` is not a subset of `pages`.

    `url` (optional) also updates `_EXHAUST_HINT` so the cheap-tier gate can see what this host needs.
    """
    try:
        steps = int((info or {}).get("steps") or 0)
        with _LEDGER_LOCK:
            if steps > 0:
                _LEDGER["pages"] += 1
                _LEDGER["steps"] += steps
                _LEDGER["items"] += max(0, int((info or {}).get("items_seen") or 0))
                if (info or {}).get("capped"):
                    _LEDGER["capped"] += 1
                kind = str((info or {}).get("kind") or "")
                if kind in _LEDGER_KINDS:
                    _LEDGER["kinds"][kind] = _LEDGER["kinds"].get(kind, 0) + 1
            if endpoint and (endpoint or {}).get("url"):
                _LEDGER["endpoints"] += 1
                if (endpoint or {}).get("walkable"):
                    _LEDGER["walkable"] += 1
        if url:
            remember_exhaust_hint(url, info, endpoint)
    except Exception:                                                  # noqa: BLE001
        pass


def exhaust_ledger() -> dict:
    """A snapshot COPY of the run ledger, safe to serialise into the status file.

    A copy, not the live dict: this is handed to a JSON dump on another thread's cadence and is
    returned to callers, and handing out the live object lets any consumer corrupt the run's own
    accounting — the same reason `llm_ledger()` copies.
    """
    with _LEDGER_LOCK:
        return copy.deepcopy(_LEDGER)


def reset_exhaust_ledger() -> None:
    """Start-of-run reset, called beside `reset_llm_ledger()`."""
    global _LEDGER
    with _LEDGER_LOCK:
        _LEDGER = _blank_ledger()
    with _EXHAUST_HINT_LOCK:
        _EXHAUST_HINT.clear()


# ── the page-side probe ───────────────────────────────────────────────────────
# One JS expression, evaluated per step. It answers three questions at once: which item identities
# are on the page NOW, whether a load-more control exists, and how big the document has become.
#
# Item identity is a stable hash of the item's own text, NOT its DOM position — position is exactly
# what a recycler changes. Two different reviews hash differently; the same review hashes the same
# whether it sits in div 3 or div 7 after a recycle.
_PROBE_JS = r"""
() => {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const h = s => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0; return x.toString(36); };

  // The repeated-item container: the element with the most similar children carrying real text.
  // Derived structurally so it works on any site.
  let best = null, bestScore = 0;
  const all = document.querySelectorAll('body *');
  for (const el of all) {
    const kids = el.children;
    if (kids.length < 3) continue;
    let textual = 0;
    for (const k of kids) if (norm(k.textContent).length > 40) textual++;
    if (textual >= 3 && textual > bestScore) { bestScore = textual; best = el; }
  }
  const nodes = best ? Array.from(best.children) : [];
  const ids = [];
  for (const n of nodes) {
    const explicit = n.getAttribute && (n.getAttribute('data-item-id') || n.getAttribute('data-id') || n.id);
    const t = norm(n.textContent);
    if (t.length > 40) ids.push(explicit ? String(explicit) : h(t.slice(0, 300)));
  }

  // A load-more control: any interactive element whose ACCESSIBLE NAME reads like one. Scored by
  // meaning, never by class name, so it generalises.
  const rx = /^(load|show|see|view|more|older|next|read)\b/i;
  let btn = null;
  const cands = document.querySelectorAll('button,[role=button],a[onclick],[onclick],a:not([href])');
  for (const c of cands) {
    const name = norm(c.innerText || c.textContent || c.getAttribute('aria-label') || '');
    if (!name || name.length > 40) continue;
    if (!rx.test(name)) continue;
    const r = c.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;          // hidden = not a control
    if (c.disabled) continue;
    btn = c; break;
  }
  if (btn) btn.setAttribute('data-atmos-more', '1');

  return {
    ids: ids,
    hasMore: !!btn,
    height: document.body.scrollHeight,
    bytes: document.documentElement.outerHTML.length
  };
}
"""

_CLICK_JS = r"""
() => {
  const b = document.querySelector('[data-atmos-more="1"]');
  if (!b) return false;
  b.removeAttribute('data-atmos-more');
  b.scrollIntoView({block: 'center'});
  b.click();
  return true;
}
"""

# scrollIntoView on the LAST item, not window.scrollTo(0, height): an IntersectionObserver watches a
# sentinel near the end of the list, and jumping the scroll position can skip past it without ever
# intersecting, so the page never loads more and the list looks exhausted when it is not.
_SCROLL_JS = r"""
() => {
  // SCROLL THE RIGHT ELEMENT. Measured failure: a virtualised list (react-window and friends) puts
  // the list in an INNER container with `overflow:auto; height:600px` and listens on THAT element's
  // scroll event. Moving document.scrollingElement.scrollTop does nothing to it, so the recycler
  // never fires, the identities never change, and the exhaust loop concludes "exhausted" after two
  // rounds having seen one screen of a 50-item list. Reading once at the end returns the same 8.
  //
  // So: collect every element that can actually scroll, scroll them ALL, and dispatch on each —
  // some listeners are bound to the container rather than to window.
  const scrollers = [];
  const doc = document.scrollingElement || document.documentElement;
  if (doc && doc.scrollHeight > doc.clientHeight + 4) scrollers.push(doc);
  for (const el of document.querySelectorAll('body *')) {
    if (el.scrollHeight <= el.clientHeight + 4) continue;
    if (el.clientHeight < 80) continue;                     // too small to be a list viewport
    const ov = getComputedStyle(el).overflowY;
    if (ov === 'auto' || ov === 'scroll') scrollers.push(el);
  }
  let moved = false;
  for (const el of scrollers) {
    const before = el.scrollTop;
    // Step by a viewport rather than jumping to the bottom: an IntersectionObserver watching a
    // sentinel can be skipped over entirely by a single jump, so the page never loads more and the
    // list looks exhausted when it is not.
    el.scrollTop = Math.min(el.scrollTop + Math.max(el.clientHeight - 40, 200), el.scrollHeight);
    if (el.scrollTop !== before) moved = true;
    try { el.dispatchEvent(new Event('scroll', {bubbles: true})); } catch (e) {}
  }
  const last = document.body.lastElementChild;
  if (!moved && last && last.scrollIntoView) last.scrollIntoView({block: 'end'});
  window.dispatchEvent(new Event('scroll'));
  return moved;
}
"""


# ── XHR / API DISCOVERY ───────────────────────────────────────────────────────
# The highest-leverage technique available: most infinite lists are not really "scrolling" — the
# page is calling a JSON endpoint with an offset or a cursor. Find that endpoint once and the rest
# of the list can be paginated with plain HTTP: no browser, no scrolling, no per-page model call.
#
# DELIBERATELY IMPLEMENTED IN PLAIN JS OVER THE RESOURCE TIMING API, not over CDP events:
#   · It is PASSIVE by construction. ⚠️ The CDP alternative everyone reaches for is Fetch.enable,
#     which PAUSES each request for inspection and is reported to break Cloudflare challenges
#     outright — on a scraper whose whole premise is passing those challenges, that is a bad trade.
#     (Network.enable is the safe CDP option, but it needs event plumbing that differs per driver.)
#   · It is DRIVER-AGNOSTIC. performance.getEntriesByType('resource') works identically under
#     selenium_driverless and Patchright, so P5's migration cannot silently break it.
#   · It sees what the page ACTUALLY fetched, which is the only honest source for this.
_XHR_JS = r"""
() => {
  const out = [];
  let entries = [];
  try { entries = performance.getEntriesByType('resource') || []; } catch (e) { return out; }
  for (const e of entries) {
    if (e.initiatorType !== 'xmlhttprequest' && e.initiatorType !== 'fetch') continue;
    const u = e.name || '';
    if (!u) continue;
    // Ignore the noise every page makes: analytics, fonts, images, sourcemaps.
    if (/\.(png|jpe?g|gif|webp|svg|woff2?|ttf|css|js\.map)(\?|$)/i.test(u)) continue;
    if (/google-analytics|googletagmanager|doubleclick|sentry|segment|hotjar|intercom/i.test(u)) continue;
    out.push({url: u, size: e.transferSize || 0});
  }
  return out;
}
"""

# Whether a URL's response really is a LIST endpoint is decided by fetching it FROM THE PAGE, so it
# carries the page's own origin, cookies and headers — the same request the page itself made. A
# server-side probe would arrive without them and could easily be refused, which would look like
# "not a list endpoint" and silently discard the best available shortcut.
# ⚠️ SYNCHRONOUS XHR, NOT fetch(). Measured: an `async` probe returned a JSPromise that the driver's
# execute_script cannot await — the whole discovery step failed with JSEvalException and reported
# "no endpoint", which is indistinguishable from a page that genuinely has none. Sync XHR needs no
# await, so it works through the plain execute_script both drivers expose. It is deprecated for
# production UX because it blocks the main thread; blocking a page we are about to leave is fine.
_XHR_PROBE_JS = r"""
(url) => {
  try {
    const x = new XMLHttpRequest();
    x.open('GET', url, false);            // false = synchronous
    x.withCredentials = true;
    x.send(null);
    if (x.status < 200 || x.status >= 300) return null;
    const ct = (x.getResponseHeader('content-type') || '').toLowerCase();
    if (!ct.includes('json')) return null;
    let j;
    try { j = JSON.parse(x.responseText); } catch (e) { return null; }
    // The biggest array of similar objects anywhere in the payload — the same site-agnostic rule
    // used for hydration payloads, rather than guessing at key names per site.
    let best = [], stack = [j], n = 0;
    while (stack.length && n++ < 5000) {
      const node = stack.pop();
      if (Array.isArray(node)) {
        const objs = node.filter(x => x && typeof x === 'object' && !Array.isArray(x));
        if (objs.length >= 3 && objs.length > best.length) best = objs;
        for (const x of node) if (x && typeof x === 'object') stack.push(x);
      } else if (node && typeof node === 'object') {
        for (const k of Object.keys(node)) { const v = node[k]; if (v && typeof v === 'object') stack.push(v); }
      }
    }
    if (!best.length) return null;
    return {ok: true, count: best.length, keys: Object.keys(best[0]).slice(0, 12), status: x.status};
  } catch (e) { return null; }
}
"""

# A pagination parameter in the URL is what makes an endpoint WALKABLE rather than merely readable.
_PAGE_PARAM_RX = ("offset", "page", "cursor", "after", "before", "start", "skip",
                  "from", "since", "next", "limit")


async def discover_list_endpoint(driver, log=None) -> dict:
    """The JSON endpoint behind a dynamic list, if the page used one. {} when there is none.

    Best-effort and passive — it never modifies the page, and a failure costs nothing because the
    DOM path already worked. Returns {url, count, keys, params} so the caller can decide whether
    the endpoint is walkable (a page/offset/cursor parameter) or merely readable.
    """
    found = {}
    try:
        cands = await driver.execute_script(f"return ({_XHR_JS})()")
        if not isinstance(cands, list) or not cands:
            return found
        # Biggest transfers first: the list payload is almost always the largest JSON the page pulled.
        cands.sort(key=lambda c: -(c.get("size") or 0))
        for c in cands[:8]:
            url = c.get("url") or ""
            probe = await driver.execute_script(
                f"return ({_XHR_PROBE_JS})({url!r})")
            if not isinstance(probe, dict) or not probe.get("ok"):
                continue
            low = url.lower()
            params = [p for p in _PAGE_PARAM_RX if (p + "=") in low]
            found = {"url": url, "count": probe.get("count"), "keys": probe.get("keys") or [],
                     "params": params, "walkable": bool(params)}
            if log:
                log.info(f"   🛰️  List endpoint: {url[:96]} "
                         f"({probe.get('count')} records, keys={', '.join((probe.get('keys') or [])[:5])})"
                         + (f" — walkable via {params}" if params else " — no pagination param found"))
            break
    except Exception as e:                                             # noqa: BLE001
        if log:
            log.info(f"   ·  endpoint discovery skipped ({type(e).__name__})")
    return found


def walk_endpoint(endpoint: dict, clearance=None, max_pages: int = 20, log=None) -> list:
    """Page a discovered JSON endpoint directly — NO BROWSER, NO MODEL CALL PER PAGE.

    This is where P7 and P6 meet, and it is the cheapest path in the whole scraper: once the list
    endpoint is known, pages 2..N are plain HTTP requests carrying the clearance the browser already
    earned. A 40-page crawl becomes one browser fetch and 39 JSON reads.

    Returns a list of record dicts (possibly empty). Never raises.

    ⚠️ ONLY WALKS WHAT IT CAN HONESTLY WALK. `walkable` is set when the URL carries a real
    pagination parameter we recognise; when it does not, this returns the FIRST page's records and
    stops rather than inventing a parameter. Guessing `?page=2` at an API that ignores it yields the
    same page forever, and the dedup below would end the walk anyway — but silently, after N
    pointless requests. Saying "not walkable" is the honest answer.

    ⚠️ SIGNED CURSORS ARE OUT OF REACH BY DESIGN. Many APIs HMAC their cursor or mint it per
    session; incrementing an offset there returns an error or an empty page, which the emptiness
    check below treats as the end. That is the correct outcome — the DOM path already collected the
    items, so this tier is an optimisation, never the only route.
    """
    out: list = []
    url = (endpoint or {}).get("url") or ""
    if not url or clearance is None or not clearance.available():
        return out
    params = (endpoint or {}).get("params") or []
    seen_sig: set = set()
    cur = url
    for page in range(max_pages):
        html, status = clearance.fetch(cur)
        if not html:
            break
        try:
            import json as _json
            payload = _json.loads(html)
        except Exception:                                              # noqa: BLE001
            break                                     # not JSON any more — stop, do not guess
        recs = _biggest_record_list(payload)
        if not recs:
            break                                     # an empty page IS the end of the list
        fresh = 0
        for r in recs:
            sig = _record_sig(r)
            if sig in seen_sig:
                continue                              # the API ignored our parameter and re-served
            seen_sig.add(sig)
            out.append(r)
            fresh += 1
        if fresh == 0:
            break                                     # nothing new: the walk has converged
        if not params:
            break                                     # not walkable — first page only, honestly
        cur = _bump_param(cur, params[0])
        if not cur:
            break
    if out and log:
        log.info(f"   📡 Walked the API for {len(out)} records with no browser "
                 f"({len(seen_sig)} distinct)")
    return out


def _biggest_record_list(payload) -> list:
    """The largest array of similar objects in a payload — the same site-agnostic rule used for
    hydration payloads, rather than guessing at key names per API."""
    best, stack, n = [], [payload], 0
    while stack and n < 5000:
        n += 1
        node = stack.pop()
        if isinstance(node, list):
            objs = [x for x in node if isinstance(x, dict)]
            if len(objs) >= 3 and len(objs) > len(best):
                best = objs
            stack.extend(x for x in node if isinstance(x, (list, dict)))
        elif isinstance(node, dict):
            stack.extend(v for v in node.values() if isinstance(v, (list, dict)))
    return best


def _record_sig(rec: dict) -> str:
    """A stable identity for a record, so re-served pages are recognised. Prefers a declared id;
    falls back to a hash of the record's own content — never its position in the array."""
    for k in ("id", "_id", "uuid", "key", "slug", "permalink", "url"):
        v = rec.get(k)
        if isinstance(v, (str, int)) and str(v).strip():
            return f"{k}:{v}"
    try:
        import json as _json
        blob = _json.dumps(rec, sort_keys=True, default=str)[:600]
    except Exception:                                                  # noqa: BLE001
        blob = str(rec)[:600]
    return hashlib.sha1(blob.encode("utf-8", "replace")).hexdigest()


def _bump_param(url: str, param: str) -> str:
    """Advance a numeric pagination parameter. Returns "" when it is not numeric — a cursor token
    cannot be incremented, and pretending otherwise produces a URL the API will reject."""
    from urllib.parse import urlparse, parse_qs, urlencode, urlunparse
    try:
        p = urlparse(url)
        q = parse_qs(p.query, keep_blank_values=True)
        vals = q.get(param) or []
        if not vals:
            return ""
        try:
            cur = int(str(vals[0]))
        except (TypeError, ValueError):
            return ""                                  # opaque/signed cursor — not ours to invent
        step = 1
        for k in ("limit", "per_page", "count", "size", "page_size"):
            if k in q:
                try:
                    step = max(1, int(str(q[k][0])))
                    break
                except (TypeError, ValueError):
                    pass
        # `page` counts pages; `offset`/`skip`/`start` count records.
        q[param] = [str(cur + (1 if param in ("page", "pageno", "p") else step))]
        return urlunparse(p._replace(query=urlencode(q, doseq=True)))
    except Exception:                                                  # noqa: BLE001
        return ""


def _progressed(fresh: bool, moved: bool, grew: bool) -> bool:
    """Did this round produce EVIDENCE that the list is not finished?

    ⚠️ THIS IS THE FIX FOR THE DEFECT THAT SHIPPED FOR A WHOLE PHASE, so the reasoning is here
    rather than in a commit message. The loop used to terminate on a count of rounds that yielded no
    new items, and on an infinite-scroll page that count is not evidence of anything:

        step 2: seen=20  moved=True  scrollTop=1410 of 4170   productive
        step 3: seen=20  moved=True  scrollTop=2230 of 4170   barren — STILL TRAVELLING
        step 4: seen=20  moved=True  scrollTop=3050 of 4170   barren -> 2 rounds -> "exhausted"
        step 5: seen=30                                       never reached
        step 8: seen=40, sentinel gone                        the true end

    It returned 20 of 40 items with reason="exhausted" and capped=False — the clean, complete,
    nothing-to-see receipt — while holding half the list. Because we step by a VIEWPORT rather than
    jumping to the bottom (an IntersectionObserver sentinel can be skipped clean past by a jump),
    the scroller needs ~3 steps to travel one batch, so BARREN INTERMEDIATE ROUNDS ARE STRUCTURALLY
    NORMAL. Counting them was counting travel time.

    ⚠️ THE OBVIOUS FIX IS THE WRONG ONE. Raising the barren-round threshold to 3 reads 5/5 on the
    fixture corpus, and is still wrong: the number of barren rounds between batches is
    (batch height ÷ step size), which is a property of the SITE. Any constant is right for one page
    and wrong for the next, and it fails the same silent way.

    So terminate on evidence instead. Three independent signals, ORed, all already being computed:
      · fresh — an identity we have never seen appeared. Unambiguous progress.
      · moved — a scroller actually advanced, so there is still document below us and a sentinel we
                have not reached yet. This is the generic form of "is there anything left below":
                every FINITE scroller bottoms out, and when they all have, `moved` is False.
      · grew  — the document got taller, so content arrived even if the identity probe has not
                caught up with it yet. Covers an async render slower than one settle.

    Only when NONE of the three holds has the round produced nothing left to try, and only those
    rounds count toward EXHAUST_STABLE_ROUNDS. A round that travelled is a travelling round.

    A CLICK is deliberately NOT one of these signals. On a load-more list the click acts at once, so
    a click that yields nothing IS the end of the list — that is exactly how `loadmore_exhausted`
    terminates, and treating "we pressed the button" as progress would spin it to the step cap.

    THE BACKSTOP IS NOT A THIRD HEURISTIC. When a page keeps travelling and never yields — an
    endless feed, or a secondary scroller with no bottom — the loop runs into EXHAUST_MAX_STEPS or
    EXHAUST_MAX_SEC, which set `capped=True`. That is the honest answer ("the list may hold more"),
    and it is why no "probably done by now" rule was added here: guessing is the defect above.
    """
    return bool(fresh or moved or grew)


async def exhaust(driver, log=None) -> dict:
    """Drive a dynamic list to exhaustion in place. Returns a receipt; never raises.

    The DOM is left in its final state, so the caller reads `page_source` afterwards exactly as it
    always has — no caller has to know this ran.
    """
    info = {"ran": False, "steps": 0, "items_seen": 0, "reason": "disabled",
            "kind": "none", "capped": False}
    if not EXHAUST_ENABLED:
        return info

    def _log(msg):
        if log:
            log.info(msg)

    seen: set = set()
    stable = 0
    t0 = time.time()
    info["ran"] = True
    _initial_seen = 0            # what the page showed BEFORE we touched it; set by the
                                 # first probe. Initialised here so an early raise cannot
                                 # leave `_gained` reading True against a missing name.
    # Same reason, and it is load-bearing rather than tidy: a raise on the FIRST probe happens
    # before these are assigned, and the settle below reads them — an unbound name there would make
    # `exhaust()` raise, which is the one thing it promises never to do.
    ctrl_ever = False            # a control was offered at least once
    grew_ever = False            # the document got taller at least once
    try:
        probe = await driver.execute_script(f"return ({_PROBE_JS})()")
        if not isinstance(probe, dict):
            info["reason"] = "probe_unavailable"
            return info
        seen.update(probe.get("ids") or [])
        _initial_seen = len(seen)
        # ⚠️ THE KIND IS PROVISIONAL HERE AND IS SETTLED AT THE END. There is no static option in
        # this expression, so a page that neither clicks nor grows was recorded as `infinite_scroll`
        # — MEASURED: 9 of 9 real pages came back `infinite_scroll`, including plain static tables,
        # and blog.rust-lang.org performed 32 scroll steps on a single-page index. A field whose
        # every value is the same value carries no information, and it made the receipt read as
        # though a static page had been exhaustively scrolled.
        info["kind"] = "load_more" if probe.get("hasMore") else "infinite_scroll"
        prev_height = probe.get("height") or 0
        # THE EVIDENCE THE STATIC VERDICT IS BUILT FROM, collected as it happens rather than
        # reconstructed at the end. `moved` is deliberately NOT among them: a static page SCROLLS
        # (that is the whole reason a long static table travels to the step cap), so treating
        # movement as evidence of content would make every tall page dynamic.
        ctrl_ever = bool(probe.get("hasMore"))

        for step in range(EXHAUST_MAX_STEPS):
            if time.time() - t0 > EXHAUST_MAX_SEC:
                info["reason"] = "wall_clock"
                info["capped"] = True
                break
            if len(seen) >= EXHAUST_MAX_ITEMS:
                info["reason"] = "item_cap"
                info["capped"] = True
                break
            if (probe.get("bytes") or 0) > EXHAUST_MAX_HTML_MB * 1024 * 1024:
                info["reason"] = "dom_size_cap"
                info["capped"] = True
                break

            acted = False
            # `moved` stays False on the click path ON PURPOSE — see `_progressed`: a click that
            # yields nothing is the end of a load-more list, not a reason to keep pressing.
            moved = False
            if probe.get("hasMore"):
                acted = bool(await driver.execute_script(f"return ({_CLICK_JS})()"))
            if not acted:
                # _SCROLL_JS has ALWAYS returned whether any scroller advanced; the loop simply
                # threw it away, which is how the barren-round bug survived. It is the evidence.
                moved = bool(await driver.execute_script(f"return ({_SCROLL_JS})()"))
            info["steps"] = step + 1
            await asyncio.sleep(EXHAUST_SETTLE_MS / 1000.0)

            probe = await driver.execute_script(f"return ({_PROBE_JS})()")
            if not isinstance(probe, dict):
                info["reason"] = "probe_lost"
                break
            before = len(seen)
            # THE UNIVERSAL SIGNAL: did any identity we have never seen appear? Counting nodes would
            # report "no progress" on a recycler after the very first step.
            seen.update(probe.get("ids") or [])
            height = probe.get("height") or 0
            grew = height > prev_height
            prev_height = height
            grew_ever = grew_ever or grew
            ctrl_ever = ctrl_ever or bool(probe.get("hasMore"))
            if _progressed(len(seen) > before, moved, grew):
                stable = 0
            else:
                # Nothing new, nowhere left to scroll, no new content: nothing left to TRY.
                stable += 1
                if stable >= EXHAUST_STABLE_ROUNDS:
                    info["reason"] = "exhausted"
                    break
        else:
            info["reason"] = "step_cap"
            info["capped"] = True
    except Exception as e:                                             # noqa: BLE001
        # A page that resists exhaustion must still be scraped. Never let this cost a page.
        # The "claim no verdict" half is handled ONCE, by `_no_verdict` below, which reads this
        # reason — an earlier version also forced the evidence flags here, and having two mechanisms
        # for one property is how the live one gets deleted later as the redundant-looking one.
        info["reason"] = f"error:{type(e).__name__}"
        _log(f"   ⚠️  exhaust stopped early ({type(e).__name__}: {str(e)[:80]})")

    info["items_seen"] = len(seen)

    # ── SETTLE THE KIND ─────────────────────────────────────────────────────────────────────────
    # A page that never grew, never gained an item and never had a control to click was not an
    # infinite scroll that happened to end — it was STATIC, and saying so is the difference between
    # a receipt that reports what a page is and one whose only value is the value it always has.
    # MEASURED before this: 9 of 9 real pages recorded `infinite_scroll`, blog.rust-lang.org among
    # them after 32 scroll steps on a single-page index.
    #
    # Judged on OUTCOME, not on a marker: `hasMore` is the page's own claim and a static page makes
    # no claim either way, so the only honest evidence is that nothing we did changed anything.
    #
    # ⚠️ AND THE FIRST VERSION OF THAT GATED ON `reason == "exhausted"`, WHICH IS THE ONE EXIT A
    # STATIC PAGE OFTEN DOES NOT TAKE (D6/D7). A tall static page SCROLLS, so `moved` is True on
    # every round, `_progressed` never lets `stable` accumulate, and the loop travels all the way to
    # EXHAUST_MAX_STEPS — exiting on `step_cap`, which the gate excluded. MEASURED: 4 provably
    # complete static pages (quotes_list, quotes_js ×2, python_peps) were each recorded
    # `infinite_scroll` AND `capped=True` — "the list may hold more" — after ~24s of scrolling in
    # which not one new item ever appeared.
    #
    # THAT IS A FALSE POSITIVE ON THE ONE FIELD THAT MUST NOT HAVE THEM. `capped` is the
    # no-silent-truncation signal (§0h): its whole job is to mark a page whose list we did not
    # finish, and a reader who learns it fires on complete pages learns to ignore it — which costs
    # the real truncations it exists to report.
    #
    # So the verdict is judged on the EVIDENCE, which is independent of WHY we stopped: nothing was
    # gained, the document never grew, and no control was ever offered. The exit reason is not
    # evidence about the page, it is evidence about our budget. `reason` is left untouched and still
    # reports `step_cap` honestly — only the CLAIM "the list may hold more" is retracted, because
    # nothing measured supports it. A run that threw claims nothing at all (see the except above):
    # an aborted probe has no evidence either way, and absence of evidence is not staticness.
    #
    # ⚠️ AND A VERDICT NEEDS AN OBSERVATION THAT RAN TO THE END. `probe_lost` means the probe stopped
    # returning a result mid-run (a navigation, a teardown) — we did not watch this page stop
    # changing, we stopped watching it. Seen LIVE on quotes.toscrape page 2: 30 steps, then
    # `probe_lost`, and the page was labelled `static` on evidence that had run out. The error path
    # already refuses to claim anything for exactly this reason; this is the same fact arriving by a
    # quieter route, and it is why the guard is a REASON SET rather than one `except`.
    _no_verdict = info.get("reason") in ("probe_lost", "probe_unavailable") \
        or str(info.get("reason") or "").startswith("error:")
    _gained = info["items_seen"] > _initial_seen
    if (info["steps"] and info["kind"] == "infinite_scroll" and not _no_verdict
            and not _gained and not grew_ever and not ctrl_ever):
        info["kind"] = "static"
        if info["capped"]:
            # Say it out loud rather than silently flipping a flag — a retracted truncation claim
            # is exactly the kind of change that must be visible in the log it used to appear in.
            _log(f"   ·  {info['steps']} steps on {info['reason']} produced no item, no growth and "
                 f"no control — a STATIC page, not a truncated list. Not claiming `capped`.")
            info["capped"] = False

    if info["steps"]:
        _log(f"   🔄 Exhausted {info['kind']}: {info['steps']} steps, "
             f"{info['items_seen']} distinct items, stopped on {info['reason']}"
             + (" [CAPPED — the list may hold more]" if info["capped"] else ""))
    return info
