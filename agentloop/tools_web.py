"""Register the WEB tools (web_search + read_page) into the agentloop registry.

Schemas are copied VERBATIM from `webtool/providers.py::_param_schema`, and the handlers mirror
`webtool/agent.py::_exec_tool` (same step events: web_query → web_sources → web_read, same result
formatting), so the existing frontend timeline renders these identically and the loop behaves like the
proven web path. The handlers lazy-import `webtool` so this module is import-safe everywhere.
"""
import itertools
import os

from . import registry

# Every web step gets a GLOBALLY-UNIQUE sid. The loop tags all steps of ONE tool call with the SAME sid
# (for start/complete pairing), which would MERGE this tool's many web_query/web_sources/web_read steps
# into a single timeline row (collapsing the query variations). A distinct sid per step keeps each as its
# own row → the timeline shows each query variation → its URLs → which pages were opened.
_WSTEP = itertools.count()


def _wsid():
    return f"web{next(_WSTEP)}"


# ── result formatting (what the model sees) — verbatim from webtool/agent.py ──────────────────
def _fmt_search(res):
    q = res.get("query", "")
    if not res.get("ok") or not res.get("results"):
        return (f"web_search({q!r}) returned no usable results "
                f"(error: {res.get('error')}). Do NOT fabricate — tell the user you couldn't find "
                f"reliable current information on this.")
    lines = [f"web_search results for {q!r} ({res['count']}):"]
    for i, r in enumerate(res["results"], 1):
        lines.append(f"[{i}] {r['title']} — {r['domain']}\n    {r['url']}\n    {r['snippet']}")
    lines.append("(To read a full page for more detail, call read_page(url).)")
    return "\n".join(lines)


import re as _re


def _llm_variations(query):
    """Angle-diverse query variations from the cheap mistral worker (best quality). May raise/empty."""
    import json as _json
    from webtool import providers
    sysp = ("Expand the user's question into 2-4 DIVERSE web-search queries that approach it from DIFFERENT "
            "angles — vary the keywords, add a specific (a name+role, place, company, sub-question), or "
            "target a likely source. Each must be a concise, standalone search query (not a sentence). "
            "Return ONLY a JSON array of strings, most-important first.")
    out = providers.complete_text(providers.worker_spec(),
                                  [{"role": "system", "content": sysp},
                                   {"role": "user", "content": query}], effort="low")
    m = _re.search(r"\[.*\]", out or "", _re.S)
    return [str(x).strip() for x in _json.loads(m.group(0))] if m else []


def _deterministic_variations(query):
    """Angle variations WITHOUT any LLM — so variations still show when the mistral worker is down/rate-limited.
    A PERSON / proper-name query → profile-source angles; a substantive topic → a couple of sharpening angles."""
    q = query.strip()
    who = _re.match(r"(?:who\s+is|who's|whos|about|tell me about)\s+(.+)", q, _re.I)
    subj = (who.group(1).strip().rstrip("?.") if who else q)
    words = subj.split()
    # A SHORT query (2-4 words) is almost always an ENTITY / person / place / product name — target the
    # sources that describe an identity (LinkedIn, an official/about page, Wikipedia), NOT generic topic
    # suffixes like "2026"/"overview" which pull unrelated entities for a name.
    if who or 2 <= len(words) <= 4:
        return [q, f"{subj} linkedin", f"{subj} official website OR about", f"{subj} wikipedia"]
    return [q]                          # a longer, self-contained question — the model already framed it well


def _frame_variations(query, n):
    """Expand ONE query into up to n ANGLE-DIVERSE search queries (Perplexity-style), ALWAYS leading with the
    model's own query. Prefer the LLM-framed variations; TOP UP / fall back to deterministic ones so the user
    reliably SEES variations even when the mistral worker is unavailable."""
    query = (query or "").strip()
    if n <= 1 or not query:
        return [query] if query else []
    llm = []
    try:
        llm = [x for x in (_llm_variations(query) or []) if x and x.strip()]
    except Exception:                                       # noqa: BLE001
        llm = []
    pool = [query] + llm + _deterministic_variations(query)
    seen, ordered = set(), []
    for x in pool:
        k = (x or "").strip().lower()
        if k and k not in seen:
            seen.add(k); ordered.append(x.strip())
    return ordered[:n]


def _fmt_read(res):
    if not res.get("ok"):
        return (f"read_page({res.get('url')!r}) failed (error: {res.get('error')}). "
                f"Use the search snippet, or try a different source.")
    return f"Read {res['url']} — {res['title']}:\n{res['text']}"


# Domains that serve a login/consent WALL instead of readable content — never worth a read_page (they
# return "Sign Up | LinkedIn" etc.). We still SHOW + cite them in the sources; we just don't open them.
_UNREADABLE_DOMAINS = {"linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com",
                       "pinterest.com", "tiktok.com", "quora.com"}


def _norm_dom(d):
    d = (d or "").lower().strip()
    return d[4:] if d.startswith("www.") else d


def _pick_reads(merged, n):
    """Pick up to n results to OPEN — from DISTINCT domains, skipping known login-wall/unreadable domains,
    so we read n genuinely-informative pages (not two LinkedIn login screens). Falls back to distinct
    domains regardless of the denylist if everything readable was skipped."""
    seen, picks = set(), []
    for r in merged:
        d = _norm_dom(r.get("domain"))
        if not r.get("url") or d in _UNREADABLE_DOMAINS or d in seen:
            continue
        seen.add(d); picks.append(r)
        if len(picks) >= n:
            return picks
    for r in merged:                    # nothing readable left → allow denylisted, still distinct-domain
        d = _norm_dom(r.get("domain"))
        if not r.get("url") or d in seen:
            continue
        seen.add(d); picks.append(r)
        if len(picks) >= n:
            break
    return picks


# ── handlers (the _exec_tool generator contract) ──────────────────────────────────────────────
def _web_search(args, trace):
    """WORLD-CLASS web research (Perplexity/Claude style), fully visible in the timeline:
    1. EXPAND the query into several ANGLE-DIVERSE variations (each shown as a `web_query` step).
    2. SEARCH each variation (each variation's URLs shown as a `web_sources` step).
    3. MERGE + dedup the URLs across variations.
    4. OPEN (read) the top pages (each shown as a `web_read` step) and feed their text to the answer.
    So the user sees: the query variations tried → the URLs found → which URLs were opened."""
    from webtool import search
    q = (args.get("query") or "").strip()
    tr = args.get("time_range") if args.get("time_range") in ("day", "week", "month", "year") else None
    max_q = int(os.environ.get("AGENT_WEB_MAX_QUERIES", "3"))
    variations = _frame_variations(q, max_q) or [q]
    # 1+2) run each query variation, showing it + its URLs in the timeline; merge results in FIRST-SEEN
    #      order (this MUST match the server's citation numbering, which also dedups web_sources by url).
    merged, seen, any_ok = [], set(), False
    for vq in variations:
        key = f"Web search · {vq[:64]}"
        yield {"type": "step", "step": {"kind": "web_query", "title": key, "sid": _wsid(),
                                        "detail": vq, "query": vq, "time_range": tr}}
        res = search.web_search(vq, args.get("max_results"), tr)
        trace.append(("search", f"{vq!r}->{res.get('count', 0)}"))
        rlist = res.get("results") or []
        any_ok = any_ok or bool(res.get("ok") and rlist)
        yield {"type": "step", "step": {
            "kind": "web_sources", "title": key, "query": vq, "count": res.get("count", 0),
            "sources": rlist, "error": res.get("error"), "sid": _wsid()}}
        for r in rlist:
            u = r.get("url")
            if u and u not in seen:
                seen.add(u); merged.append(r)
    # 3) format the merged, numbered result list the model cites as [n]
    if not merged:
        yield ("__result__", f"web_search({q!r}) and its variations returned no usable results. Do NOT "
                             f"fabricate — tell the user you couldn't find reliable current info on this.")
        return
    lines = [f"web_search — {len(variations)} quer{'y' if len(variations) == 1 else 'ies'} "
             f"({', '.join(repr(v) for v in variations)}), {len(merged)} unique results:"]
    for i, r in enumerate(merged, 1):
        lines.append(f"[{i}] {r.get('title', '')} — {r.get('domain', '')}\n    {r.get('url', '')}\n    {r.get('snippet', '')}")
    out = ["\n".join(lines)]
    # 4) OPEN (read) the top merged pages from DISTINCT, readable domains → visible web_read steps + text.
    n_read = int(os.environ.get("AGENT_WEB_AUTOREAD", "2"))
    cap = int(os.environ.get("AGENT_WEB_READ_CAP", "2500"))
    _num = {r.get("url"): i for i, r in enumerate(merged, 1)}   # url → its [n] citation number
    reads = []
    for r in _pick_reads(merged, n_read):
        u = r.get("url")
        pg = search.read_page(u)
        trace.append(("read", f"{pg.get('domain', u)}->{'ok' if pg.get('ok') else pg.get('error')}"))
        yield {"type": "step", "step": {
            "kind": "web_read", "title": f"Reading {pg.get('domain') or 'page'}", "sid": _wsid(),
            "detail": pg.get("title") or u, "url": u, "domain": pg.get("domain", ""),
            "favicon": pg.get("favicon", ""), "read": bool(pg.get("ok")), "error": pg.get("error")}}
        if pg.get("ok") and pg.get("text"):
            reads.append(f"--- Read [{_num.get(u, '?')}] {pg.get('title') or u} ({pg.get('domain', '')}) ---\n{pg['text'][:cap]}")
    if reads:
        out.append("\nFULL PAGE CONTENT (read from the top results — cite each fact as a plain [n] by its "
                   "result number above; if this still doesn't answer the question, web_search again with a "
                   "DIFFERENT angle):\n\n" + "\n\n".join(reads))
    yield ("__result__", "\n".join(out))


def _read_page(args, trace):
    from webtool import search
    url = (args.get("url") or "").strip()
    res = search.read_page(url)
    trace.append(("read", f"{res.get('domain', url)}->{'ok' if res.get('ok') else res.get('error')}"))
    yield {"type": "step", "step": {
        "kind": "web_read", "title": f"Reading {res.get('domain') or 'page'}", "sid": _wsid(),
        "detail": res.get("title") or url, "url": url, "domain": res.get("domain", ""),
        "favicon": res.get("favicon", ""), "read": bool(res.get("ok")), "error": res.get("error")}}
    yield ("__result__", _fmt_read(res))


# ── schemas (verbatim from webtool/providers.py::_param_schema) ────────────────────────────────
def register_all():
    from webtool import config as wcfg
    registry.register(
        "web_search",
        description=("Search the live public web via SearXNG AND automatically READ the top result pages "
                     "(a real research pass, not just snippets) — returns each result's title/url/snippet "
                     "PLUS the full text read from the top pages. Use for external/public/current info NOT "
                     "in the user's connected data. If the pages don't fully answer the question, call "
                     "web_search again with a DIFFERENT, more specific query."),
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "A focused search query (not the user's words verbatim)."},
                "max_results": {"type": "integer", "description": f"How many results (default {wcfg.MAX_RESULTS})."},
                "time_range": {"type": "string", "enum": ["day", "week", "month", "year"],
                               "description": "Restrict to recent results for time-sensitive queries."},
            },
            "required": ["query"],
        },
        handler=_web_search,
    )
    if wcfg.READ_PAGE:
        registry.register(
            "read_page",
            description=("Fetch the full readable text of ONE web page (a url from web_search results) "
                         "when the snippet isn't enough to answer accurately."),
            parameters={
                "type": "object",
                "properties": {"url": {"type": "string", "description": "The http(s) URL to read."}},
                "required": ["url"],
            },
            handler=_read_page,
        )
