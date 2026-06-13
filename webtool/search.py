"""The actual search + page-read primitives. `web_search` wires into the user's self-hosted
SearXNG JSON API (NOT rebuilt — just called); `read_page` fetches one result's readable text so
the model (and the timeline) can show "what site was actually READ" vs merely "seen as a snippet".

Both are RECEIPT-CARRYING and GRACEFUL: any failure returns an empty/error payload (never raises),
so a down SearXNG or a 403 page degrades the answer instead of breaking the chat turn.
"""
import html as _html
import ipaddress
import re
import socket
import time
import random
from urllib.parse import urlparse

import httpx

from . import config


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
        if (addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved
                or addr.is_multicast or addr.is_unspecified):
            return False
    return True


# ── SearXNG search ─────────────────────────────────────────────────────────────────────────
def web_search(query, max_results=None, time_range=None):
    """Query SearXNG and return clean results. Returns:
        {"ok": bool, "query": str, "results": [{title,url,snippet,domain,favicon,engine}],
         "count": int, "source": "searxng", "error": str|None, "recipe": {...}}
    `time_range` ∈ {day,week,month,year} (passed through to SearXNG; ignored if unset).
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

    last_err = None
    for attempt in range(config.MAX_RETRIES):
        try:
            with httpx.Client(timeout=config.HTTP_TIMEOUT, follow_redirects=True) as c:
                r = c.get(url, params=params, headers={"User-Agent": config.USER_AGENT,
                                                       "Accept": "application/json"})
            if r.status_code == 429:
                last_err = "searxng 429 rate-limited"; _sleep_backoff(attempt); continue
            if r.status_code != 200:
                # 403 here almost always = JSON format not enabled in SearXNG settings.yml
                hint = " (enable `json` in SearXNG settings: search.formats:[html,json])" if r.status_code == 403 else ""
                return {"ok": False, "query": query, "results": [], "count": 0, "source": "searxng",
                        "error": f"searxng HTTP {r.status_code}{hint}", "recipe": recipe}
            data = r.json()
            break
        except Exception as e:                                  # noqa: BLE001 — degrade, never crash a turn
            last_err = f"{type(e).__name__}: {str(e)[:120]}"
            if attempt < config.MAX_RETRIES - 1:
                _sleep_backoff(attempt); continue
            return {"ok": False, "query": query, "results": [], "count": 0, "source": "searxng",
                    "error": last_err or "searxng unreachable", "recipe": recipe}
    else:
        return {"ok": False, "query": query, "results": [], "count": 0, "source": "searxng",
                "error": last_err or "searxng unreachable", "recipe": recipe}

    out = []
    seen = set()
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
    return {"ok": True, "query": query, "results": out, "count": len(out),
            "source": "searxng", "error": None, "recipe": recipe}


# ── read one page (so the timeline can show "actually read this site") ──────────────────────
_TAG_DROP = re.compile(r"(?is)<(script|style|noscript|template|svg|head)[^>]*>.*?</\1>")
_TAGS = re.compile(r"(?s)<[^>]+>")
_WS = re.compile(r"[ \t\r\f\v]+")
_NL = re.compile(r"\n\s*\n\s*")


def _strip_html(raw):
    raw = _TAG_DROP.sub(" ", raw)
    raw = re.sub(r"(?is)</(p|div|li|h[1-6]|tr|section|article|br)\s*>", "\n", raw)
    raw = _TAGS.sub(" ", raw)
    raw = _html.unescape(raw)
    raw = _WS.sub(" ", raw)
    raw = _NL.sub("\n\n", raw)
    return raw.strip()


def read_page(url):
    """Fetch a single URL and return its readable text (capped). Returns:
        {"ok": bool, "url": str, "domain": str, "favicon": str, "title": str,
         "text": str, "chars": int, "error": str|None}
    Never raises."""
    url = (url or "").strip()
    if not url.lower().startswith(("http://", "https://")):
        return {"ok": False, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
                "title": "", "text": "", "chars": 0, "error": "url must be http(s)"}
    if not is_public_url(url):
        return {"ok": False, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
                "title": "", "text": "", "chars": 0,
                "error": "url must be a public address (blocked private/localhost/metadata host)"}
    last_err = None
    for attempt in range(config.MAX_RETRIES):
        try:
            with httpx.Client(timeout=config.HTTP_TIMEOUT, follow_redirects=True) as c:
                r = c.get(url, headers={"User-Agent": config.USER_AGENT,
                                        "Accept": "text/html,application/xhtml+xml"})
            if r.status_code == 429:
                last_err = "429 rate-limited"; _sleep_backoff(attempt); continue
            if r.status_code != 200:
                return {"ok": False, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
                        "title": "", "text": "", "chars": 0, "error": f"HTTP {r.status_code}"}
            ctype = (r.headers.get("content-type") or "").lower()
            if "html" not in ctype and "text" not in ctype:
                return {"ok": False, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
                        "title": "", "text": "", "chars": 0, "error": f"non-text content ({ctype[:40]})"}
            raw = r.text
            break
        except Exception as e:                                  # noqa: BLE001
            last_err = f"{type(e).__name__}: {str(e)[:120]}"
            if attempt < config.MAX_RETRIES - 1:
                _sleep_backoff(attempt); continue
            return {"ok": False, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
                    "title": "", "text": "", "chars": 0, "error": last_err or "fetch failed"}
    else:
        return {"ok": False, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
                "title": "", "text": "", "chars": 0, "error": last_err or "fetch failed"}

    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", raw)
    title = _clip(_html.unescape(m.group(1)) if m else "", 200)
    text = _strip_html(raw)
    if len(text) > config.READ_MAX_CHARS:
        text = text[: config.READ_MAX_CHARS].rstrip() + "…"
    return {"ok": True, "url": url, "domain": domain_of(url), "favicon": favicon_for(url),
            "title": title or domain_of(url), "text": text, "chars": len(text), "error": None}
