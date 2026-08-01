"""The actual search + page-read primitives. `web_search` wires into the user's self-hosted
SearXNG JSON API (NOT rebuilt — just called); `read_page` fetches one result's readable text so
the model (and the timeline) can show "what site was actually READ" vs merely "seen as a snippet".

Both are RECEIPT-CARRYING and GRACEFUL: any failure returns an empty/error payload (never raises),
so a down SearXNG or a 403 page degrades the answer instead of breaking the chat turn.
"""
import contextlib
import contextvars
import html as _html
import ipaddress
import re
import socket
import threading
import time
import random
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

import httpx

from . import config, extract

try:
    # F113: shared outbound-read RPS ceiling + per-turn/per-domain fetch budget (enforced at the
    # read_page choke point below). If the primitive is missing, per-turn caps still apply.
    from security import ratelimit as _ratelimit
except Exception:  # pragma: no cover — degrade gracefully
    _ratelimit = None

try:
    # SEC-005 / F050: robust SSRF guard — re-validates every redirect hop (decimal/ipv6/dns aware);
    # `safe_get` additionally PINS the connection by re-checking the real peer IP after connect, which
    # is what actually closes the DNS-rebinding/TOCTOU gap that a plain validate-then-reconnect leaves.
    from security.net_guard import assert_public_url, safe_get, SsrfError
except Exception:  # pragma: no cover — fail safe: fall back to the local is_public_url check below
    assert_public_url = None
    safe_get = None

    class SsrfError(Exception):
        pass


_REDIRECT_CODES = (301, 302, 303, 307, 308)
_MAX_REDIRECTS = 5

# F051: hard per-fetch body-size cap (bytes) — bound memory so a multi-GB / slow-loris page body can't
# be buffered whole into RAM and OOM the shared chat server. Honors config.READ_MAX_BYTES if set, else
# 4 MB (ample for a text page; READ_MAX_CHARS truncation happens afterward on the capped body).
_READ_MAX_BYTES = int(getattr(config, "READ_MAX_BYTES", 4 * 1024 * 1024))
# F051: bound TOTAL concurrent outbound page reads across ALL turns/tracks (not just per turn), so the
# deep-research fan-out (tracks × waves × READ_CONCURRENCY) can't stack unbounded simultaneous fetches.
_GLOBAL_READ_SEM = threading.BoundedSemaphore(int(getattr(config, "GLOBAL_READ_CONCURRENCY", 40)))


def _assert_public(url):
    """SEC-005: gate a URL before connecting. Prefer security.net_guard.assert_public_url
    (handles decimal/ipv6/dns); fall back to the local is_public_url. Raises SsrfError on block."""
    if assert_public_url is not None:
        assert_public_url(url)                 # raises SsrfError if internal/blocked
        return
    if not is_public_url(url):
        raise SsrfError("url is not a public address (blocked private/localhost/metadata host)")


class _CappedResp:
    """Minimal response view (status/headers/text) for the local httpx fallback path, carrying a body
    that was streamed under the F051 size cap. Exposes the same .status_code/.headers/.text surface the
    read callers use, so it is interchangeable with an httpx / requests Response."""
    __slots__ = ("status_code", "headers", "text", "content")

    def __init__(self, status_code, headers, text, content=b""):
        self.status_code = status_code
        self.headers = headers
        self.text = text
        # RAW BYTES, and they are load-bearing for any BINARY source. `text` is this body decoded with
        # errors="replace", so every non-UTF8 byte has already become U+FFFD — re-encoding that yields
        # corrupted bytes. A PDF fed through that path extracts to garbage, which is exactly what
        # happened: read_page returned PDF text with ZERO rate figures while extracting the same
        # document directly returned 148 dollar figures and 8,526 rate cells, deterministically.
        # Anything that must see the ORIGINAL octets (PDF, image, archive) reads `content`.
        self.content = content


def _get_no_redirect(client, url, headers, params=None, max_bytes=None):
    """SEC-005 + F051: httpx GET that follows redirects MANUALLY, re-validating every hop's Location
    against the SSRF guard before connecting, and STREAMS the final body under a hard byte cap (so a
    huge/slow body can't be buffered whole into RAM). `client` MUST be built with
    follow_redirects=False. Returns a _CappedResp. Raises SsrfError if any hop (including the initial
    url) is not a public address, the body exceeds the cap, or after too many redirects.

    NOTE: this local path re-resolves DNS at connect (a residual rebinding TOCTOU); it runs ONLY when
    security.net_guard.safe_get is unavailable. The primary read path pins the peer IP via safe_get."""
    if max_bytes is None:
        max_bytes = _READ_MAX_BYTES
    current = url
    for _hop in range(_MAX_REDIRECTS + 1):
        _assert_public(current)                # validate BEFORE every connection
        with client.stream("GET", current, headers=headers, params=params) as r:
            if r.status_code in _REDIRECT_CODES and "location" in r.headers:
                current = str(httpx.URL(current).join(r.headers["location"]))
                params = None                  # only the first request carries query params
                continue
            clen = r.headers.get("content-length")
            if clen and clen.strip().isdigit() and int(clen) > max_bytes:
                raise SsrfError(f"response body exceeds cap ({max_bytes} bytes)")
            total, chunks = 0, []
            for chunk in r.iter_bytes(65536):
                total += len(chunk)
                if total > max_bytes:
                    raise SsrfError(f"response body exceeds cap ({max_bytes} bytes)")
                chunks.append(chunk)
            body = b"".join(chunks)
            enc = r.encoding or "utf-8"
            try:
                text = body.decode(enc, errors="replace")
            except (LookupError, UnicodeDecodeError):
                text = body.decode("utf-8", errors="replace")
            return _CappedResp(r.status_code, r.headers, text, body)
    raise SsrfError("too many redirects")


def _browser_headers(url=None):
    """A REAL browser's header set. Many sites/CDNs (Cloudflare, Akamai, WAFs) 403 a request
    that sends only User-Agent + Accept — the tell is the MISSING Sec-Fetch-*/Accept-Language/
    sec-ch-ua headers that every real Chrome sends. Sending the full set is what makes a plain
    HTTP fetch behave like `curl` with browser headers and unblocks most of the pages that were
    failing. Deliberately does NOT set Accept-Encoding: httpx negotiates that from the codecs
    actually installed (brotli may be absent on a lean Ubuntu box) — overriding it can yield a
    body we cannot decode. Same-origin Referer helps on sites that gate deep links."""
    h = {
        "User-Agent": config.USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,"
                  "image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "Cache-Control": "max-age=0",
    }
    if url:
        try:
            u = httpx.URL(url)
            h["Referer"] = f"{u.scheme}://{u.host}/"
            h["Sec-Fetch-Site"] = "same-origin"
        except Exception:                                      # noqa: BLE001
            pass
    return h


def _safe_fetch(url, headers, timeout, max_bytes=None):
    """SSRF- + DNS-rebinding-safe GET with a hard body-size cap for a MODEL-CHOSEN url (F050 + F051).
    Primary: security.net_guard.safe_get — validates the url AND every redirect hop and PINS the
    connection by re-checking the ACTUAL connected peer IP (closes the DNS-rebinding TOCTOU that a
    plain validate-then-reconnect leaves open), while capping the body. Fallback (net_guard / requests
    unavailable): the local httpx manual-redirect path, also byte-capped. Returns a response exposing
    .status_code/.headers/.text. Raises SsrfError on an unsafe hop or an oversized body.

    The `_GLOBAL_READ_SEM` here bounds TOTAL concurrent outbound reads process-wide (F051); it is held
    only for the fetch (released across the caller's retry backoff sleeps)."""
    if max_bytes is None:
        max_bytes = _READ_MAX_BYTES
    with _GLOBAL_READ_SEM:
        if safe_get is not None:
            try:
                return safe_get(url, timeout=timeout, headers=headers, max_bytes=max_bytes)
            except RuntimeError:
                pass                           # `requests` not installed → degrade to local httpx path
        with httpx.Client(timeout=timeout, follow_redirects=False) as c:
            return _get_no_redirect(c, url, headers, max_bytes=max_bytes)


# ── helpers ──────────────────────────────────────────────────────────────────────────────
def domain_of(url):
    try:
        net = urlparse(url).netloc or ""
        return net[4:] if net.startswith("www.") else net
    except Exception:
        return ""


def favicon_for(url):
    d = domain_of(url)
    return config.FAVICON_TMPL.format(domain=d) if d else ""


def _clip(text, n):
    text = re.sub(r"\s+", " ", (text or "")).strip()
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


def _sleep_backoff(attempt):
    delay = min(config.BACKOFF_CAP, config.BACKOFF_BASE ** attempt)
    time.sleep(delay + random.uniform(0, config.BACKOFF_JITTER))


def is_public_url(url):
    """SSRF guard: read_page fetches a URL the MODEL chose, server-side. Block anything that
    resolves to localhost / private / link-local (incl. cloud metadata 169.254.169.254) /
    reserved / multicast — so a confused or adversarial tool call can't probe internal services.
    Public http(s) URLs pass; anything we can't confirm public is rejected (fail-closed)."""
    try:
        parts = urlparse(url)
        host = parts.hostname or ""
    except Exception:
        return False
    if parts.scheme not in ("http", "https") or not host:
        return False
    h = host.lower().strip(".")
    if h == "localhost" or h.endswith((".local", ".internal", ".lan", ".localhost")):
        return False
    try:
        infos = socket.getaddrinfo(host, None)            # resolve A/AAAA; reject if ANY is non-public
    except Exception:
        return False
    for info in infos:
        ip = (info[4][0] or "").split("%")[0]             # strip IPv6 zone id
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            return False
        if addr.version == 6 and addr.ipv4_mapped is not None:
            addr = addr.ipv4_mapped                       # F050: unwrap ::ffff:127.0.0.1 → re-check as v4
        if (addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved
                or addr.is_multicast or addr.is_unspecified):
            return False
    return True


# ── SearXNG search ─────────────────────────────────────────────────────────────────────────
# day|week|month|year → the ddgs `timelimit` codes. SearXNG takes the long form, ddgs the short one.
_DDG_TIMELIMIT = {"day": "d", "week": "w", "month": "m", "year": "y"}


def _ddg_results(query, n, time_range=None):
    """Direct DuckDuckGo (ddgs lib) → normalized result rows. A SECOND source merged into web_search so
    recall doesn't collapse when SearXNG's other engines are CAPTCHA/rate-suspended. Fail-open: [] on any
    error (incl. ddgs not installed / DDG rate-limit).

    `time_range` is forwarded as ddgs' `timelimit`. It used to be dropped here while SearXNG got it, so a
    recency-limited search still merged undated DDG pages — and because SearXNG's engines are often
    CAPTCHA-suspended, DDG is usually the half that fills the results. A caller asking for "this week"
    was getting anything."""
    try:
        from ddgs import DDGS
    except Exception:
        try:
            from duckduckgo_search import DDGS   # older package name
        except Exception:
            return []
    try:
        tl = _DDG_TIMELIMIT.get(time_range or "")
        kw = {"max_results": n}
        if tl:
            kw["timelimit"] = tl
        try:
            # SPEED: the default ddgs internal timeout is long (~7s); passing a short timeout makes it
            # return in ~1.2s (measured) with no recall loss. Falls back for an older lib without the kwarg.
            rows = DDGS(timeout=config.DDG_TIMEOUT).text(query, **kw) or []
        except TypeError:
            # an older lib without `timeout` and/or `timelimit` — retry with only what it accepts
            try:
                rows = DDGS().text(query, **kw) or []
            except TypeError:
                rows = DDGS().text(query, max_results=n) or []
    except Exception:
        return []
    out = []
    for row in rows:
        u = (row.get("href") or row.get("url") or "").strip()
        if not u:
            continue
        out.append({
            "title": _clip(row.get("title") or domain_of(u) or u, 160),
            "url": u,
            "snippet": _clip(row.get("body") or row.get("snippet") or "", config.SNIPPET_MAX),
            "domain": domain_of(u),
            "favicon": favicon_for(u),
            "engine": "duckduckgo-direct",
        })
    return out


def web_search(query, max_results=None, time_range=None):
    """Query SearXNG (+ a merged direct-DuckDuckGo source) and return clean results. Returns:
        {"ok": bool, "query": str, "results": [{title,url,snippet,domain,favicon,engine}],
         "count": int, "source": "searxng", "error": str|None, "recipe": {...}}
    `time_range` ∈ {day,week,month,year} — applied to BOTH sources (SearXNG `time_range`, ddgs
    `timelimit`); ignored if unset.
    Never raises — on any failure returns ok=False with an empty results list."""
    query = (query or "").strip()
    n = max_results or config.MAX_RESULTS
    if not query:
        return {"ok": False, "query": query, "results": [], "count": 0,
                "source": "searxng", "error": "empty query", "recipe": {}}

    params = {
        "q": query,
        "format": "json",
        "safesearch": config.SAFESEARCH,
        "language": config.SEARCH_LANG,
    }
    if config.SEARXNG_ENGINES:
        params["engines"] = config.SEARXNG_ENGINES
    if time_range in ("day", "week", "month", "year"):
        params["time_range"] = time_range
    url = f"{config.SEARXNG_URL}/search"
    recipe = {"endpoint": url, "params": dict(params), "max_results": n}

    # ── PAID PROVIDERS FIRST, when the operator configured any ───────────────────────────────
    # This is an ADDITIVE fast path, not a replacement: with no keys set `configured()` is empty and
    # execution falls straight through to the SearXNG+DDG code below, byte-for-byte as before. The
    # reason it leads rather than merges-at-the-end is corroboration — Brave and Exa crawl their OWN
    # indexes, so two of them agreeing on a URL is genuine independent support, whereas our SearXNG
    # engines are bing and a Bing-derived DuckDuckGo (measured Jaccard 0.43) agreeing with themselves.
    # SearXNG is still merged underneath for recall; it is demoted from the answer's backbone to a
    # free supplementary tier, which is what its measured reliability supports.
    prov_meta = None
    if getattr(config, "SEARCH_PROVIDERS", ""):
        try:
            from . import providers_search
            if providers_search.configured():
                pr = providers_search.multi_search(query, n=n, time_range=time_range)
                prov_meta = {"providers_used": pr["providers_used"],
                             "independent_count": pr["independent_count"],
                             "errors": pr["errors"]}
                if pr["degraded"]:
                    _warn_degraded(pr["degraded"])
                if pr["results"]:
                    prov_rows = [{"title": r.get("title", ""), "url": r["url"],
                                  "snippet": r.get("snippet", ""), "domain": domain_of(r["url"]),
                                  "favicon": favicon_for(r["url"]), "engine": r.get("provider", ""),
                                  "providers": r.get("providers") or [],
                                  "independent_agreement": r.get("independent_agreement", 0)}
                                 for r in pr["results"] if r.get("url")]
                    if len(prov_rows) >= n:
                        return {"ok": True, "query": query, "results": prov_rows[:n],
                                "count": min(len(prov_rows), n), "source": "+".join(pr["providers_used"]),
                                "error": None, "recipe": {**recipe, "providers": pr["providers_used"]},
                                "engines": pr["providers_used"], "degraded": pr["degraded"],
                                "providers": prov_meta}
                    # Short of quota → keep them and let SearXNG top up below.
                    params["_prov_rows"] = prov_rows
        except Exception as e:                                 # noqa: BLE001 — a provider fault must never
            _warn_degraded(f"search providers failed ({type(e).__name__}) — falling back to searxng")
    prov_rows = params.pop("_prov_rows", [])

    # SPEED: fire SearXNG and the direct-DuckDuckGo source CONCURRENTLY. SearXNG's google/brave/startpage
    # engines are frequently CAPTCHA/rate-suspended, so DDG nearly always merges — running them in parallel
    # makes ONE search cost max(searxng, ddg) instead of the SUM (the old sequential merge). If SearXNG alone
    # fills the quota the DDG result is simply ignored (it ran for nothing but added no wall-clock).
    with ThreadPoolExecutor(max_workers=2) as ex:
        f_sx = ex.submit(_searxng_results, query, n, params, url)
        f_ddg = ex.submit(_ddg_results, query, config.DDG_MAX, time_range) if config.DDG_MERGE else None
        out, sx_err = f_sx.result()
        ddg = []
        if f_ddg is not None:
            try:
                ddg = f_ddg.result()
            except Exception:                                  # noqa: BLE001 — DDG is a bonus source, never fatal
                ddg = []

    # Provider rows lead (independent indexes); SearXNG fills the remainder for recall.
    if prov_rows:
        have = {r["url"] for r in prov_rows}
        out = prov_rows + [r for r in out if r["url"] not in have]
    seen = {r["url"] for r in out}
    src = ("+".join(prov_meta["providers_used"]) + "+searxng") if prov_meta and prov_rows else (
        "searxng" if out else "")
    # MERGE DDG for NEW urls — recall doesn't collapse when SearXNG's other engines are suspended.
    if ddg and len(out) < n:
        added = 0
        for row in ddg:
            if len(out) >= n:
                break
            if row["url"] in seen:
                continue
            seen.add(row["url"]); out.append(row); added += 1
        if added:
            src = (src + "+ddg") if src else "ddg"
    # Total failure only when BOTH sources came up empty.
    if not out:
        return {"ok": False, "query": query, "results": [], "count": 0, "source": "searxng",
                "error": sx_err or "no results", "recipe": recipe}
    # DEGRADATION IS REPORTED, NOT SWALLOWED. This is the fix for the incident that produced this code:
    # the SearXNG container sat Exited(0) for SIX DAYS and every search silently fell through to
    # DuckDuckGo-only — still returning ok=True with a plausible result list, so nothing anywhere said
    # the search backend was dead. That is this codebase's documented worst bug class, "a failure that
    # looks like a success". `degraded` names the condition, `engines` counts distinct responding
    # engines, and a single-engine result is logged ONCE per condition so it is visible in the server log
    # without spamming it. Callers may surface it; nothing is hidden.
    engines = {r.get("engine") for r in out if r.get("engine")}
    degraded = None
    if sx_err:
        degraded = f"searxng unavailable ({sx_err}) — results are DuckDuckGo-only"
    elif len(engines) <= 1:
        degraded = f"only one search engine responded ({', '.join(engines) or 'unknown'}) — " \
                   "cross-engine agreement ranking is inactive"
    if degraded:
        _warn_degraded(degraded)
    return {"ok": True, "query": query, "results": out, "count": len(out),
            "source": src or "searxng", "error": None, "recipe": recipe,
            "engines": sorted(e for e in engines), "degraded": degraded}


_DEGRADED_SEEN = {}
_DEGRADED_LOCK = threading.Lock()


def _warn_degraded(msg, every=300.0):
    """Log a search-degradation condition at most once per `every` seconds per distinct message — loud
    enough to notice a dead backend the same day, quiet enough not to drown the log on every query."""
    now = time.time()
    with _DEGRADED_LOCK:
        if now - _DEGRADED_SEEN.get(msg, 0.0) < every:
            return
        _DEGRADED_SEEN[msg] = now
    print(f"[webtool.search] DEGRADED: {msg}", flush=True)


def _searxng_results(query, n, params, url):
    """SearXNG fetch (retry + backoff on 429/transient). Returns (results_list, error_str_or_None). Never
    raises — split out so web_search can run it CONCURRENTLY with the DDG source."""
    last_err = None
    for attempt in range(config.MAX_RETRIES):
        try:
            with httpx.Client(timeout=config.HTTP_TIMEOUT, follow_redirects=True) as c:
                r = c.get(url, params=params, headers={"User-Agent": config.USER_AGENT,
                                                       "Accept": "application/json"})
            if r.status_code == 429:
                last_err = "searxng 429 rate-limited"; _sleep_backoff(attempt); continue
            if r.status_code != 200:
                hint = " (enable `json` in SearXNG settings: search.formats:[html,json])" if r.status_code == 403 else ""
                return [], f"searxng HTTP {r.status_code}{hint}"
            data = r.json()
            break
        except Exception as e:                                  # noqa: BLE001 — degrade, never crash a turn
            last_err = f"{type(e).__name__}: {str(e)[:120]}"
            if attempt < config.MAX_RETRIES - 1:
                _sleep_backoff(attempt); continue
            return [], last_err or "searxng unreachable"
    else:
        return [], last_err or "searxng unreachable"

    out, seen = [], set()
    for row in (data.get("results") or []):
        u = (row.get("url") or "").strip()
        if not u or u in seen:
            continue
        seen.add(u)
        out.append({
            "title": _clip(row.get("title") or domain_of(u) or u, 160),
            "url": u,
            "snippet": _clip(row.get("content") or "", config.SNIPPET_MAX),
            "domain": domain_of(u),
            "favicon": favicon_for(u),
            "engine": row.get("engine") or "",
        })
        if len(out) >= n:
            break
    return out, None


def _norm_engine(name):
    """Canonical engine identity for agreement counting: 'duckduckgo-direct' and 'duckduckgo' are the
    SAME upstream engine reached two ways, not two independent votes."""
    e = (name or "").strip().lower()
    for suf in ("-direct", " direct"):
        if e.endswith(suf):
            e = e[: -len(suf)]
    return e.strip()


def _engine_family(name):
    """The INDEX behind an engine, which is what agreement must be counted over.

    Normalising 'duckduckgo-direct' -> 'duckduckgo' was only half the problem: duckduckgo's index is
    itself largely Bing-derived (MEASURED mean Jaccard 0.43 with bing, 0.67-0.82 on commercial
    queries), and startpage resells Google. Counting them as separate votes inflates agreement for a
    URL that one index found — and on a commercial query the thing a single index is most confident
    about is the SEO page engineered for it, so the bonus was actively promoting content farms.
    Unknown engines map to themselves, which is the safe default: a new engine is assumed independent
    until someone measures otherwise, and over-counting a genuinely new index is the milder error.
    """
    e = _norm_engine(name)
    return getattr(config, "ENGINE_FAMILY", {}).get(e, e)


def rrf_fuse(result_lists, k=60):
    """Reciprocal Rank Fusion over multiple ranked result lists (model-free, ~0 cost). A URL that
    surfaces across MORE query angles — and from more engines — floats to the top. Returns the
    de-duplicated results ordered by fused score. Used to fuse the multi-lane query fan-out into one
    agreement-ranked read-candidate pool so the read budget is spent on corroborated pages."""
    scores, engines, by_url = {}, {}, {}
    for lst in (result_lists or []):
        for rank, s in enumerate(lst or [], 1):
            u = (s or {}).get("url")
            if not u:
                continue
            scores[u] = scores.get(u, 0.0) + 1.0 / (k + rank)
            # NORMALISE the engine label before counting agreement. SearXNG labels its DuckDuckGo
            # results "duckduckgo" while our merged direct-DDG source labels them "duckduckgo-direct";
            # treating those as two distinct engines would award a cross-engine AGREEMENT bonus to a URL
            # that only ONE engine ever found. Agreement must mean independent corroboration.
            # Count the INDEX FAMILY, not the engine label — bing and duckduckgo are one index.
            eng = _engine_family(s.get("engine") or "")
            if eng:
                engines.setdefault(u, set()).add(eng)
            if u not in by_url:
                by_url[u] = s
    for u in scores:                                       # small cross-engine agreement bonus
        scores[u] += 0.5 / k * max(0, len(engines.get(u, ())) - 1)
    return sorted(by_url.values(), key=lambda s: -scores.get(s.get("url"), 0.0))


# ── read one page (so the timeline can show "actually read this site") ──────────────────────
# Drop whole chrome/noise blocks (tag + their inner content), not just the tags.
_TAG_DROP = re.compile(
    r"(?is)<(script|style|noscript|template|svg|head|nav|header|footer|aside|form|button|"
    r"select|iframe|picture|figure|dialog|label)[^>]*>.*?</\1>")
_COMMENT = re.compile(r"(?s)<!--.*?-->")
_CELL = re.compile(r"(?is)</(td|th)\s*>")
_ROW = re.compile(r"(?is)</(p|div|li|h[1-6]|tr|section|article|thead|tbody|table|ul|ol|dl)\s*>")
_BR = re.compile(r"(?is)<br\s*/?>")
_TAGS = re.compile(r"(?s)<[^>]+>")
_WS = re.compile(r"[ \t\r\f\v]+")
_NL = re.compile(r"\n\s*\n\s*")


def _strip_html(raw):
    """HTML → clean PLAIN TEXT for the LLM: scripts/styles/nav/header/footer/forms removed entirely,
    table rows kept readable (cells separated, rows on their own line), no raw tags survive."""
    raw = _COMMENT.sub(" ", raw)
    raw = _TAG_DROP.sub(" ", raw)
    raw = _CELL.sub("  |  ", raw)              # table cells stay separated → "date | opponent | time"
    raw = _ROW.sub("\n", raw)                  # rows/blocks break onto their own line
    raw = _BR.sub("\n", raw)
    raw = _TAGS.sub(" ", raw)                  # any remaining tags → gone
    raw = _html.unescape(raw)
    raw = _WS.sub(" ", raw)
    raw = re.sub(r" *\| *(\| *)+", " | ", raw)  # collapse empty table cells
    raw = _NL.sub("\n\n", raw)
    return raw.strip()


def _result(url, ok, title="", text="", error=None, via=None,
            date=None, date_source="none", date_confidence="none", extract_method=None):
    """A read result. The date fields are ADDITIVE (older callers ignore them) and carry a RECEIPT:
    `date_confidence` is 'high' only for a publisher-declared field (JSON-LD / meta), 'medium' for an
    inferred one. A model must be able to tell "published 2026-07-20" from "we guessed 2026-07-20" —
    the pipeline previously returned NO date at all (measured 0/30 reads), which is why a fluctuating
    figure could be quoted with no sense of how old it was."""
    return {"ok": ok, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
            "title": title or (domain_of(url) if ok else ""), "text": text,
            "chars": len(text), "error": error, "via": via,
            "date": date, "date_source": date_source, "date_confidence": date_confidence,
            "extract_method": extract_method}


_BLOCK_HINTS = ("sign in to continue", "join now", "authwall", "log in to linkedin",
                "please enable javascript", "are you a robot", "captcha", "access denied",
                "enable cookies to continue", "you need to sign in")


_STEALTH_LOCK = threading.Lock()
_STEALTH_USED = [0]


def _stealth_html(url, timeout=None):
    """LAST-RESORT fetch through the repo's stealth-Chrome scraper, for pages plain HTTP cannot get.

    WHY THIS EXISTS — measured, and it is the difference between a real answer and an invented one.
    Of six authoritative sources for a real shipping question, FOUR were unreachable over httpx:
    bbb.org 403, trustpilot.com 403, ups.com ReadTimeout, and the FedEx rate card (PDF, fixed
    separately). Those are precisely the pages a good analysis cites — a dated BBB complaint, a
    carrier's own surcharge page. A model that cannot see them does not report less; it reports a
    plausible substitute, which is the fabricated-precision failure.

    ⚠️ PLAIN CURL DOES NOT WORK HERE and was measured before building this: with full browser headers,
    Accept-Language and Sec-Fetch-*, bbb.org and trustpilot.com still returned 403. Cloudflare-class
    protection fingerprints the TLS/HTTP2 stack, not the header set, so no amount of header spoofing
    from httpx or curl gets through. A real browser does: stealth Chrome returned 1,103,690 chars from
    Trustpilot and 237,403 from ups.com, in 5.7s and 4.1s.

    IT IS DELIBERATELY A LAST RESORT. It launches a real browser, the scraper's driver is a PROCESS
    SINGLETON (so concurrent calls would fight over one Chrome — hence the lock), and it is capped per
    process. Never the default path; only for a page that already failed and is worth the cost.
    """
    if not config.STEALTH_FALLBACK:
        return None
    if _STEALTH_USED[0] >= config.STEALTH_MAX_PER_PROCESS:
        return None
    if not _STEALTH_LOCK.acquire(timeout=config.STEALTH_LOCK_WAIT):
        return None                                           # another stealth fetch in flight → skip
    try:
        import asyncio
        import ai_web_scraper as _s
        tmo = float(timeout or config.STEALTH_TIMEOUT)
        out = {}

        def _runner():
            # ⚠️ TWO THINGS ARE LOAD-BEARING HERE, both found by measurement rather than reading.
            # (1) `asyncio.set_event_loop(loop)` — selenium_driverless resolves the running loop
            #     internally, and a loop created WITHOUT installing it made every CDP call hang
            #     ("got no response for method: Page.getFrameTree within 10 seconds"). The same fetch
            #     worked from a plain asyncio.run() in the main thread, which is exactly what made
            #     this look like a site problem when it was a loop-binding problem.
            # (2) The scraper's driver is a MODULE-LEVEL SINGLETON whose CDP websocket is bound to
            #     the loop that created it. Reusing it from a different loop fails the same way, so
            #     the driver is reset before and after — one Chrome launch per rescue is the price of
            #     correctness on a path that only runs for a page we otherwise could not read at all.
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

            async def _go():
                with contextlib.suppress(Exception):
                    await _s._reset_driver()
                d = await _s._get_driver()
                await d.get(url, timeout=tmo)
                await asyncio.sleep(config.STEALTH_SETTLE)     # let the JS challenge resolve
                return await d.page_source

            try:
                out["html"] = loop.run_until_complete(
                    asyncio.wait_for(_go(), timeout=tmo + config.STEALTH_SETTLE + 25))
            except Exception as e:                            # noqa: BLE001
                out["err"] = f"{type(e).__name__}: {str(e)[:90]}"
            finally:
                with contextlib.suppress(Exception):
                    loop.run_until_complete(_s._reset_driver())
                with contextlib.suppress(Exception):
                    loop.close()

        t = threading.Thread(target=_runner, daemon=True, name="stealth-read")
        t.start()
        t.join(timeout=tmo + config.STEALTH_SETTLE + 45)
        html = out.get("html")
        if out.get("err"):
            print(f"[webtool.search] stealth fetch failed for {url[:60]} ({out['err']})", flush=True)
        if html and len(html) > 500:
            _STEALTH_USED[0] += 1
            return html
        return None
    except Exception as e:                                    # noqa: BLE001 — degrade, never raise
        print(f"[webtool.search] stealth fetch failed for {url[:60]} "
              f"({type(e).__name__}: {str(e)[:100]})", flush=True)
        return None
    finally:
        _STEALTH_LOCK.release()


def _pdf_title(url):
    """A readable title from the filename — a PDF rarely carries a usable <title>."""
    name = urlparse(url or "").path.rsplit("/", 1)[-1] or "document.pdf"
    return re.sub(r"[_\-]+", " ", name[:-4] if name.lower().endswith(".pdf") else name).strip()[:200]


def _pdf_text(data, url=None):
    """Bytes -> text, reusing the SAME extractor the chat-attachment path uses (chat_files), so the
    PDF ladder (pdfminer -> MarkItDown -> Kreuzberg, plus the scanned-PDF OCR fallback) is maintained
    in ONE place rather than forked here. Returns "" on any failure — a PDF that will not extract is
    reported as unreadable, never as an empty successful read, because a silently-empty source is how
    a model ends up with nothing to ground a number on and invents one instead."""
    try:
        import chat_files
        res = chat_files.extract_text(_pdf_title(url) + ".pdf", data)
        if isinstance(res, dict):
            return (res.get("text") or "").strip() if res.get("ok", True) else ""
        return (res or "").strip()
    except Exception as e:                                    # noqa: BLE001 — degrade, never raise
        print(f"[webtool.search] pdf extract failed ({type(e).__name__}: {str(e)[:120]})", flush=True)
        return ""


def _jina_read(url):
    """Read via r.jina.ai — renders JS, returns clean markdown, bypasses many bot-blocks. This is the
    'actually read the page' path. Returns {title,text} or None (failed / blocked / too thin)."""
    headers = {"User-Agent": config.USER_AGENT, "Accept": "text/plain", "X-Return-Format": "markdown"}
    if config.JINA_API_KEY:
        headers["Authorization"] = f"Bearer {config.JINA_API_KEY}"
    for attempt in range(2):
        try:
            # SEC-005/F050/F051: peer-IP-pinned fetch (re-validates every redirect hop, defeats
            # DNS-rebinding TOCTOU, and caps the body). The reader endpoint is the seed; redirects
            # off the reader are re-checked too.
            r = _safe_fetch(config.JINA_READER_URL + url, headers, config.JINA_TIMEOUT)
            if r.status_code == 429:
                _sleep_backoff(attempt); continue
            if r.status_code != 200:
                return None
            raw = r.text or ""
            if "Warning: Target URL returned error" in raw or "error 999" in raw:
                return None                                  # the site blocked even Jina (e.g. LinkedIn)
            m = re.search(r"Markdown Content:\s*(.*)", raw, re.S)
            content = (m.group(1) if m else raw).strip()
            tm = re.search(r"^Title:\s*(.*)$", raw, re.M)
            title = _clip(tm.group(1) if tm else "", 200)
            if len(content) < 100:                           # too thin to be the real page
                return None
            return {"title": title, "text": content}
        except Exception:                                    # noqa: BLE001
            if attempt < 1:
                _sleep_backoff(attempt); continue
            return None
    return None


_SENSITIVE_QS_KEYS = frozenset((
    "token", "access_token", "refresh_token", "id_token", "api_key", "apikey", "api-key",
    "auth", "authorization", "key", "secret", "client_secret", "password", "passwd", "pwd",
    "sig", "signature", "session", "sessionid", "session_id", "sid", "jwt", "bearer", "code",
    "otp", "credential", "credentials", "x-api-key"))
_SENSITIVE_QS_SUBSTR = ("token", "secret", "password", "passwd", "apikey", "api_key",
                        "signature", "session", "bearer", "oauth")


def _url_is_sensitive(url):
    """F112: True if `url` may carry a secret/PII that must NOT be handed to the external r.jina.ai
    reader — embedded credentials (user:pass@host) or a token-like query parameter. Such URLs are read
    via the in-house httpx path only, keeping their secrets off a third-party SaaS."""
    try:
        parts = urlparse(url)
    except Exception:
        return True                            # unparseable → be conservative, keep it in-house
    if parts.username or parts.password:
        return True
    q = (parts.query or "").lower()
    if not q:
        return False
    for pair in re.split(r"[&;]", q):
        k = pair.split("=", 1)[0].strip()
        if not k:
            continue
        if k in _SENSITIVE_QS_KEYS or any(sub in k for sub in _SENSITIVE_QS_SUBSTR):
            return True
    return False


# ── F113: outbound-fetch budget (the read_page choke point) ──────────────────────────────────
# read_page is the SINGLE outbound choke point for BOTH the web and deep-research lanes, so the
# budget lives here. It bounds (a) a server-wide outbound-read RPS ceiling shared across both lanes
# (protects the egress IP from blocklisting), and (b) a per-TURN cap on distinct URLs read + a
# per-DOMAIN cap (the strongest lever against pointing one turn at a single victim host as an
# origin-hiding proxy / reflected-request amplifier). read_page has no request context, so the
# per-turn budget is threaded either as an explicit `budget=` arg (thread-robust across the concurrent
# read fan-out) or via the `_TURN_BUDGET` contextvar a caller binds with `turn_budget()`.
class _TurnOutboundBudget:
    """Thread-safe per-turn outbound-read tally. `consume(url)` reserves one fetch and returns
    (allowed, reason). A URL already counted this turn re-consumes for free (a retry/re-read of the
    SAME target is not a new distinct fetch). A cap of 0 disables that individual limit."""
    __slots__ = ("_lock", "_urls", "_domains", "max_urls", "max_per_domain")

    def __init__(self, max_urls, max_per_domain):
        self._lock = threading.Lock()
        self._urls = set()
        self._domains = {}
        self.max_urls = max(0, int(max_urls or 0))
        self.max_per_domain = max(0, int(max_per_domain or 0))

    def consume(self, url):
        dom = domain_of(url) or url
        with self._lock:
            if url in self._urls:                       # a repeat target isn't a new distinct fetch
                return True, None
            if self.max_urls and len(self._urls) >= self.max_urls:
                return False, f"per-turn read budget reached ({self.max_urls} distinct URLs)"
            if self.max_per_domain and self._domains.get(dom, 0) >= self.max_per_domain:
                return False, f"per-domain read budget reached ({self.max_per_domain} for {dom})"
            self._urls.add(url)
            self._domains[dom] = self._domains.get(dom, 0) + 1
            return True, None


_TURN_BUDGET = contextvars.ContextVar("webtool_outbound_budget", default=None)


def new_turn_budget():
    """A fresh per-turn budget from the configured caps, or None when the budget is disabled / both
    per-turn caps are unlimited (nothing to track — the global RPS ceiling still applies)."""
    if not getattr(config, "OUTBOUND_BUDGET_ENABLED", True):
        return None
    mu = int(getattr(config, "OUTBOUND_MAX_READS_PER_TURN", 0) or 0)
    md = int(getattr(config, "OUTBOUND_MAX_PER_DOMAIN", 0) or 0)
    if mu <= 0 and md <= 0:
        return None
    return _TurnOutboundBudget(mu, md)


def current_turn_budget():
    """The per-turn budget bound to the current context (None outside a web/deep turn)."""
    return _TURN_BUDGET.get()


@contextlib.contextmanager
def turn_budget(budget=None):
    """Bind a per-turn outbound budget for the duration of a web/deep turn (pass one from
    new_turn_budget() or let it create one). The concurrent read fan-out must EITHER run inside this
    context via contextvars.copy_context() OR pass the budget object to read_page(url, budget=...) so
    worker threads share the SAME tally — a plain contextvar does NOT cross a ThreadPoolExecutor."""
    if budget is None:
        budget = new_turn_budget()
    token = _TURN_BUDGET.set(budget)
    try:
        yield budget
    finally:
        try:
            _TURN_BUDGET.reset(token)
        except Exception:                               # pragma: no cover
            pass


def read_page(url, budget=None):
    """Read a URL's full readable text (capped). Jina reader first (clean, JS-rendered), raw httpx
    fallback. Returns {ok,url,domain,favicon,title,text,chars,error,via}. On a hard bot-block / login
    wall (e.g. LinkedIn HTTP 999) returns ok=False with a CLEAR error so the model won't guess.
    Never raises. `budget` (optional) = a per-turn _TurnOutboundBudget threaded through the concurrent
    read fan-out; when omitted it falls back to the contextvar bound by turn_budget()."""
    url = (url or "").strip()
    if not url.lower().startswith(("http://", "https://")):
        return _result(url, False, error="url must be http(s)")
    # SEC-005/F050: gate the initial url with the robust guard (decimal/ipv6/dns aware). Redirect
    # hops are re-validated AND the peer IP is pinned per-request inside _safe_fetch below.
    try:
        _assert_public(url)
    except SsrfError as e:
        return _result(url, False, error=f"url must be a public address (blocked: {str(e)[:80]})")

    # F113: outbound-fetch budget — this is the single web+deep read choke point. Enforce the global
    # RPS ceiling then the per-turn distinct-URL / per-domain caps BEFORE any fetch. FAIL CLOSED — on a
    # deny return a blocked result WITHOUT fetching (never raise).
    if getattr(config, "OUTBOUND_BUDGET_ENABLED", True):
        rps = getattr(config, "OUTBOUND_GLOBAL_RPS", 0) or 0
        if rps > 0 and _ratelimit is not None and not _ratelimit.allowed(
                "web_outbound", limit=int(rps), window=1):
            return _result(url, False, error="outbound web-read rate limit reached — try again shortly")
        _budget = budget if budget is not None else current_turn_budget()
        if _budget is not None:
            _ok, _why = _budget.consume(url)
            if not _ok:
                return _result(url, False, error=f"outbound read budget exhausted ({_why})")

    # 1) Jina reader (primary) — the real "read the page" path. F112: never proxy a url that may carry
    # a secret/PII (embedded creds or a token-like query param) through the external r.jina.ai reader —
    # those are read via the in-house httpx path (step 2) only.
    if config.USE_JINA and not _url_is_sensitive(url):
        j = _jina_read(url)
        if j:
            # Same head+tail rule as the in-house path — Jina returns rendered markdown (no HTML), so no
            # date can be recovered here; the result is honestly marked undated rather than assumed fresh.
            text = extract.clip_head_tail(j["text"], config.READ_MAX_CHARS)
            return _result(url, True, title=j["title"], text=text, via="jina",
                           extract_method="jina")

    # 2) raw httpx fallback
    last_err = None
    _via = "httpx"   # becomes 'stealth' when the browser rescue supplied the HTML (receipt honesty)
    raw = None
    for attempt in range(config.MAX_RETRIES):
        try:
            # SEC-005/F050/F051: peer-IP-pinned fetch (re-validates every redirect hop, defeats
            # DNS-rebinding TOCTOU, caps the body). Follows redirects internally & safely.
            r = _safe_fetch(url, _browser_headers(url), config.HTTP_TIMEOUT)
            if r.status_code == 429:
                last_err = "429 rate-limited"; _sleep_backoff(attempt); continue
            if r.status_code == 999 or r.status_code == 403:
                # Bot-walled. Try a REAL browser once before giving up — measured, this is the
                # difference between reading the actual BBB complaint / Trustpilot review and
                # inventing a substitute for it.
                _sh = _stealth_html(url)
                if _sh:
                    raw, _via = _sh, "stealth"
                    break
                return _result(url, False, error=f"blocked by site bot-protection (HTTP {r.status_code}) — "
                               f"this site can't be read automatically (often needs login)")
            if r.status_code != 200:
                return _result(url, False, error=f"HTTP {r.status_code}")
            ctype = (r.headers.get("content-type") or "").lower()
            # ── PDFs ARE PRIMARY SOURCES, AND WE WERE THROWING THEM AWAY ─────────────────────
            # MEASURED: `FedEx_Standard_List_Rates_2026.pdf` — the actual published rate card, and the
            # #2 organic result for "FedEx ground shipping rates 2026" — returned
            # "non-text content (application/pdf)" and contributed NOTHING. Rate cards, tariffs,
            # regulatory notices, standards and financial filings are overwhelmingly PDFs, so the
            # single most authoritative document for a whole class of questions was unreadable.
            # That is not a cosmetic gap: a model that cannot reach the real rate table will produce
            # a plausible one instead, which is exactly the fabricated-precision failure being fixed.
            # The extractor is REUSED from chat_files (pdfminer/MarkItDown/Kreuzberg ladder, already
            # in production for chat attachments) rather than adding a second PDF path to maintain.
            if "pdf" in ctype or url.lower().split("?")[0].endswith(".pdf"):
                body = getattr(r, "content", None) or (r.text or "").encode("utf-8", "ignore")
                txt = _pdf_text(body, url)
                if txt:
                    return _result(url, True, title=_pdf_title(url), text=extract.clip_head_tail(
                        txt, config.PDF_MAX_CHARS), via="pdf", extract_method="pdf")
                return _result(url, False, error="PDF could not be text-extracted (likely a scan)")
            if "html" not in ctype and "text" not in ctype:
                return _result(url, False, error=f"non-text content ({ctype[:40]})")
            raw = r.text
            break
        except SsrfError as e:                                  # SEC-005/F051: an unsafe redirect hop OR an oversized body — stop, don't retry
            msg = str(e)
            if "cap" in msg or "max_bytes" in msg:
                return _result(url, False, error="page too large to read safely (exceeds size cap)")
            return _result(url, False, error=f"redirect to a non-public address blocked ({msg[:80]})")
        except Exception as e:                                  # noqa: BLE001
            last_err = f"{type(e).__name__}: {str(e)[:120]}"
            if attempt < config.MAX_RETRIES - 1:
                _sleep_backoff(attempt); continue
            # Final attempt exhausted (ups.com measured as a repeatable ReadTimeout over httpx while a
            # real browser fetched it in 4.1s) — a slow, JS-heavy site is worth one browser try.
            _sh = _stealth_html(url)
            if _sh:
                raw, _via = _sh, "stealth"
                break
            return _result(url, False, error=last_err or "fetch failed")
    if raw is None:
        return _result(url, False, error=last_err or "fetch failed")

    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", raw)
    title = _clip(_html.unescape(m.group(1)) if m else "", 200)
    # MAIN-CONTENT EXTRACTION (trafilatura, regex as the fallback) + the page's PUBLICATION DATE.
    # Measured on 12 live result pages: 21% less text overall with tables preserved, nav-word hits in the
    # opening 600 chars halved (16 -> 8), and a date recovered on 12/12 where the old path returned none.
    # The regex text is still computed and handed in so `extract` can keep it when trafilatura's precision
    # filter under-extracts a page (some doc/SPA sites) — we pick the better result per page, not per faith.
    regex_text = _strip_html(raw)
    ex = extract.extract(raw, url=url, regex_fallback=regex_text)
    text = ex.get("text") or regex_text
    title = ex.get("title") or title
    low = text[:1500].lower()
    if len(text) < 200 and any(h in low for h in _BLOCK_HINTS):
        return _result(url, False, error="page requires login / blocks automated reading (only a snippet is public)")
    # HEAD+TAIL truncation: a page's methodology note, disclaimer and footnotes live at the BOTTOM, and
    # head-only truncation was silently deleting them on 37.9% of successful reads — the exact mechanism
    # by which a modelled estimate gets quoted as a live measured rate.
    text = extract.clip_head_tail(text, config.READ_MAX_CHARS)
    return _result(url, True, title=title, text=text, via=_via,
                   date=ex.get("date"), date_source=ex.get("date_source", "none"),
                   date_confidence=ex.get("date_confidence", "none"),
                   extract_method=ex.get("method"))
