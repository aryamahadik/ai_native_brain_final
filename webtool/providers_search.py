"""SEARCH PROVIDERS — a pluggable retrieval backend, because retrieval composition is the single
largest uncontrolled variable in this lane and right now nobody controls it.

MEASURED ON THE LIVE STACK, 2026-07-31, not inferred:
  · Of the seven engines webtool/config.py asks SearXNG for, TWO answer. brave/qwant/startpage come
    back "Suspended: too many requests" / "access denied" / "Suspended: CAPTCHA"; google and mojeek
    return ZERO results with an EMPTY `unresponsive_engines` list — a completely silent failure, so
    nothing anywhere reports that 5 of 7 configured engines contributed nothing.
  · The two that answer are bing and duckduckgo, and DuckDuckGo's web index is substantially
    Bing-derived. Measured Jaccard overlap of their result sets: 0.67 / 0.67 / 0.82 on commercial
    queries, mean 0.43 across five. So `search.rrf_fuse`'s cross-engine AGREEMENT bonus — half of our
    ranking signal — is largely measuring one index agreeing with itself. Agreement is only evidence
    when the indexes are independent.
  · Upstream SearXNG ships google as inactive and bing/mojeek/qwant/yahoo as disabled by default, and
    since Google changed bot protection in March 2026 it rejects SearXNG requests outright. A
    reCAPTCHA suspends an engine for SEVEN DAYS, which narrows results silently rather than erroring.
    This is not a configuration we can tune our way out of on a single residential IP.

WHAT THIS MODULE IS FOR. One normalised result shape and one health-reported fan-out across genuinely
independent indexes, so that (a) agreement means corroboration again, and (b) a dead backend is
visible instead of silently halving our recall.

DEGRADATION IS THE DEFAULT, NOT THE EXCEPTION. With NO API keys configured this module reports zero
providers and `search.web_search` keeps its current SearXNG+DDG behaviour byte-for-byte. Nothing here
is required; everything here is an upgrade you switch on with an env var. That matters because the
product must work for someone who never buys a search API.

PROVIDER FACTS (verified against first-party documentation on 2026-07-31 — re-check before trusting):
  brave   $5 / 1k requests, 50 QPS, GENUINELY INDEPENDENT INDEX (the reason to buy it — a real
          cross-check rather than a cheaper route to the same Bing results). count max 20, offset
          max 9. Free tier was removed Feb 2026; a card is now required.
  exa     neural/embedding retrieval; `contents.highlights` returns the relevant passage, which is
          the cheapest read-for-understanding primitive available anywhere and can replace a fetch.
  serper  resells Google's actual ranking — useful as a tie-break against Brave's own index.
          ⚠️ PRICING AND RATE LIMITS COULD NOT BE VERIFIED: serper.dev/pricing returns HTTP 404 and
          docs.serper.dev does not resolve. The request shape below is from integration docs, not
          first-party. Treat as unconfirmed until you can see a live invoice.
  tavily  alive, acquired by Nebius Feb 2026 — no longer an independent company, though the product
          continues. Kept as an option; not recommended as the sole provider for that reason.
  ⚠️ DEAD, DO NOT BUILD ON: Bing Web Search API was retired 11 Aug 2025 (Microsoft lifecycle page,
     verbatim) and existing keys return no data. Google Custom Search JSON API is CLOSED TO NEW
     CUSTOMERS with a hard EOL of 1 Jan 2027 — a new key cannot be obtained at all.
"""
import json
import os
import threading
import time
import urllib.parse

import httpx

from . import config

_TIMEOUT = float(os.environ.get("READ_WEB_PROVIDER_TIMEOUT", "12"))


def _key(name):
    return (os.environ.get(f"{name}_API_KEY") or "").strip()


def _norm(url, title, snippet, provider, rank, published=None, text=None):
    """The ONE result shape every provider is flattened into. Downstream code must never learn which
    provider a result came from in order to read it — only to weight it."""
    return {"url": (url or "").strip(), "title": (title or "").strip(),
            "snippet": (snippet or "").strip(), "provider": provider, "rank": rank,
            "published": published, "text": text,
            "domain": urllib.parse.urlparse(url or "").netloc.replace("www.", ""),
            "engine": provider}


# ── adapters ─────────────────────────────────────────────────────────────────────────────────
_BRAVE_FRESH = {"day": "pd", "week": "pw", "month": "pm", "year": "py"}


def _brave(query, n, time_range=None):
    k = _key("BRAVE_SEARCH")
    if not k:
        return [], "no BRAVE_SEARCH_API_KEY"
    params = {"q": query, "count": min(int(n), 20), "country": "us",
              "search_lang": config.SEARCH_LANG, "safesearch": "moderate" if config.SAFESEARCH else "off"}
    if time_range in _BRAVE_FRESH:
        params["freshness"] = _BRAVE_FRESH[time_range]
    try:
        r = httpx.get("https://api.search.brave.com/res/v1/web/search", params=params,
                      headers={"Accept": "application/json", "X-Subscription-Token": k},
                      timeout=_TIMEOUT)
        if r.status_code != 200:
            return [], f"brave http {r.status_code}"
        data = r.json()
    except Exception as e:                                    # noqa: BLE001
        return [], f"brave {type(e).__name__}"
    out = []
    for i, w in enumerate((data.get("web") or {}).get("results") or []):
        out.append(_norm(w.get("url"), w.get("title"), w.get("description"), "brave", i,
                         published=w.get("age") or w.get("page_age")))
    return out, None


def _exa(query, n, time_range=None):
    k = _key("EXA")
    if not k:
        return [], "no EXA_API_KEY"
    body = {"query": query, "numResults": min(int(n), 25), "type": "auto"}
    if config.EXA_CONTENTS:
        # `highlights` returns the passages Exa judges relevant. This is the cheapest
        # read-for-understanding primitive in the stack — it can stand in for a full fetch on a page
        # that blocks automated reading, which is a real and frequent failure here.
        body["contents"] = {"highlights": {"numSentences": 3, "highlightsPerUrl": 3}}
    try:
        r = httpx.post("https://api.exa.ai/search", json=body,
                       headers={"x-api-key": k, "Content-Type": "application/json"},
                       timeout=_TIMEOUT)
        if r.status_code != 200:
            return [], f"exa http {r.status_code}"
        data = r.json()
    except Exception as e:                                    # noqa: BLE001
        return [], f"exa {type(e).__name__}"
    out = []
    for i, w in enumerate(data.get("results") or []):
        hl = w.get("highlights") or []
        out.append(_norm(w.get("url"), w.get("title"), " … ".join(hl)[:600] or (w.get("text") or "")[:600],
                         "exa", i, published=w.get("publishedDate"),
                         text=(w.get("text") or None)))
    return out, None


def _serper(query, n, time_range=None):
    k = _key("SERPER")
    if not k:
        return [], "no SERPER_API_KEY"
    body = {"q": query, "num": min(int(n), 20)}
    if time_range in ("day", "week", "month", "year"):
        body["tbs"] = {"day": "qdr:d", "week": "qdr:w", "month": "qdr:m", "year": "qdr:y"}[time_range]
    try:
        r = httpx.post("https://google.serper.dev/search", json=body,
                       headers={"X-API-KEY": k, "Content-Type": "application/json"}, timeout=_TIMEOUT)
        if r.status_code != 200:
            return [], f"serper http {r.status_code}"
        data = r.json()
    except Exception as e:                                    # noqa: BLE001
        return [], f"serper {type(e).__name__}"
    out = []
    for i, w in enumerate(data.get("organic") or []):
        out.append(_norm(w.get("link"), w.get("title"), w.get("snippet"), "serper", i,
                         published=w.get("date")))
    return out, None


def _tavily(query, n, time_range=None):
    k = _key("TAVILY")
    if not k:
        return [], "no TAVILY_API_KEY"
    body = {"query": query, "max_results": min(int(n), 20),
            "search_depth": config.TAVILY_DEPTH, "include_answer": False}
    try:
        r = httpx.post("https://api.tavily.com/search", json=body,
                       headers={"Authorization": f"Bearer {k}", "Content-Type": "application/json"},
                       timeout=_TIMEOUT)
        if r.status_code != 200:
            return [], f"tavily http {r.status_code}"
        data = r.json()
    except Exception as e:                                    # noqa: BLE001
        return [], f"tavily {type(e).__name__}"
    out = []
    for i, w in enumerate(data.get("results") or []):
        out.append(_norm(w.get("url"), w.get("title"), w.get("content"), "tavily", i,
                         published=w.get("published_date")))
    return out, None


ADAPTERS = {"brave": _brave, "exa": _exa, "serper": _serper, "tavily": _tavily}

# Which providers hold their OWN crawl index. Only these count toward independent corroboration:
# serper resells Google and tavily's results are largely sourced rather than self-crawled, so two of
# them agreeing is one index speaking twice — the exact mistake bing+duckduckgo already makes here.
INDEPENDENT = frozenset(("brave", "exa"))


def configured():
    """Providers with a key present, in the operator's declared preference order."""
    want = [p.strip().lower() for p in (config.SEARCH_PROVIDERS or "").split(",") if p.strip()]
    return [p for p in want if p in ADAPTERS and _key({"brave": "BRAVE_SEARCH", "exa": "EXA",
                                                       "serper": "SERPER", "tavily": "TAVILY"}[p])]


_HEALTH = {}
_HEALTH_LOCK = threading.Lock()


def health():
    with _HEALTH_LOCK:
        return dict(_HEALTH)


def _record(provider, ok, err=None, n=0, secs=0.0):
    with _HEALTH_LOCK:
        h = _HEALTH.setdefault(provider, {"ok": 0, "fail": 0, "last_error": None, "last_n": 0,
                                          "last_secs": 0.0})
        h["ok" if ok else "fail"] += 1
        h["last_n"], h["last_secs"] = n, round(secs, 3)
        if err:
            h["last_error"] = err


def search_one(provider, query, n=10, time_range=None):
    fn = ADAPTERS.get(provider)
    if not fn:
        return [], f"unknown provider {provider}"
    t0 = time.time()
    rs, err = fn(query, n, time_range)
    _record(provider, bool(rs), err, len(rs), time.time() - t0)
    return rs, err


def multi_search(query, n=10, time_range=None, providers=None):
    """Fan out across configured providers CONCURRENTLY and return one fused, deduped list.

    Returns {results, providers_used, independent_count, errors, degraded}. `degraded` is a human
    sentence or None — never a silent condition. This lane's documented worst failure mode is "a
    failure that looks like a success", and a search backend that quietly halves its coverage is
    exactly that: the result list still looks plausible, so nothing downstream can tell.
    """
    ps = providers if providers is not None else configured()
    if not ps:
        return {"results": [], "providers_used": [], "independent_count": 0,
                "errors": {}, "degraded": "no search provider configured"}

    from concurrent.futures import ThreadPoolExecutor
    lists, errors = {}, {}
    with ThreadPoolExecutor(max_workers=min(len(ps), 4)) as ex:
        futs = {ex.submit(search_one, p, query, n, time_range): p for p in ps}
        for f, p in futs.items():
            try:
                rs, err = f.result()
            except Exception as e:                            # noqa: BLE001 — one provider never sinks the fan-out
                rs, err = [], f"{type(e).__name__}"
            if rs:
                lists[p] = rs
            if err:
                errors[p] = err

    fused = rrf(list(lists.values()))
    used = sorted(lists)
    indep = sum(1 for p in used if p in INDEPENDENT)
    degraded = None
    if not used:
        degraded = f"every configured provider failed ({', '.join(f'{k}: {v}' for k, v in errors.items())})"
    elif indep < 2:
        degraded = (f"only {indep} independent index responded ({', '.join(used)}) — cross-provider "
                    f"agreement is not corroboration here")
    return {"results": fused, "providers_used": used, "independent_count": indep,
            "errors": errors, "degraded": degraded}


def rrf(lists, k=60):
    """Reciprocal Rank Fusion with a TRUE cross-index agreement count.

    Unlike search.rrf_fuse — which counts SearXNG's engine labels, where bing and duckduckgo are
    ~one index (measured mean Jaccard 0.43, up to 0.82 on commercial queries) — `providers` here are
    separately-crawled indexes, so a URL found by two of them is genuinely corroborated. The bonus is
    therefore applied only across INDEPENDENT providers.
    """
    scores, by_url, provs = {}, {}, {}
    for lst in lists or []:
        for rank, r in enumerate(lst or []):
            u = r.get("url")
            if not u:
                continue
            scores[u] = scores.get(u, 0.0) + 1.0 / (k + rank)
            provs.setdefault(u, set()).add(r.get("provider") or "")
            if u not in by_url:
                by_url[u] = dict(r)
    for u, s in scores.items():
        indep = len(provs[u] & INDEPENDENT)
        if indep > 1:
            scores[u] = s * (1.0 + config.PROVIDER_AGREEMENT_BONUS * (indep - 1))
        by_url[u]["providers"] = sorted(p for p in provs[u] if p)
        by_url[u]["independent_agreement"] = indep
        by_url[u]["fusion_score"] = round(scores[u], 6)
    return [by_url[u] for u in sorted(scores, key=lambda x: -scores[x])]


def status_line():
    """One line for a health endpoint or a startup log."""
    ps = configured()
    if not ps:
        return ("search providers: NONE configured — using SearXNG+DuckDuckGo only. "
                "Set BRAVE_SEARCH_API_KEY (+ READ_WEB_SEARCH_PROVIDERS=brave) for an independent index.")
    return f"search providers: {', '.join(ps)} (independent: {sorted(set(ps) & INDEPENDENT) or 'none'})"
