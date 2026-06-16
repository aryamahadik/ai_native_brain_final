"""Register the WEB tools (web_search + read_page) into the agentloop registry.

Schemas are copied VERBATIM from `webtool/providers.py::_param_schema`, and the handlers mirror
`webtool/agent.py::_exec_tool` (same step events: web_query → web_sources → web_read, same result
formatting), so the existing frontend timeline renders these identically and the loop behaves like the
proven web path. The handlers lazy-import `webtool` so this module is import-safe everywhere.
"""
from . import registry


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


def _fmt_read(res):
    if not res.get("ok"):
        return (f"read_page({res.get('url')!r}) failed (error: {res.get('error')}). "
                f"Use the search snippet, or try a different source.")
    return f"Read {res['url']} — {res['title']}:\n{res['text']}"


# ── handlers (the _exec_tool generator contract) ──────────────────────────────────────────────
def _web_search(args, trace):
    from webtool import search
    q = (args.get("query") or "").strip()
    tr = args.get("time_range") if args.get("time_range") in ("day", "week", "month", "year") else None
    key = f"Web search · {q[:64]}"
    yield {"type": "step", "step": {"kind": "web_query", "title": key,
                                    "detail": q, "query": q, "time_range": tr}}
    res = search.web_search(q, args.get("max_results"), tr)
    trace.append(("search", f"{q!r}->{res.get('count', 0)}"))
    yield {"type": "step", "step": {
        "kind": "web_sources", "title": key, "query": q, "count": res.get("count", 0),
        "sources": res.get("results", []), "error": res.get("error")}}
    yield ("__result__", _fmt_search(res))


def _read_page(args, trace):
    from webtool import search
    url = (args.get("url") or "").strip()
    res = search.read_page(url)
    trace.append(("read", f"{res.get('domain', url)}->{'ok' if res.get('ok') else res.get('error')}"))
    yield {"type": "step", "step": {
        "kind": "web_read", "title": f"Reading {res.get('domain') or 'page'}",
        "detail": res.get("title") or url, "url": url, "domain": res.get("domain", ""),
        "favicon": res.get("favicon", ""), "read": bool(res.get("ok")), "error": res.get("error")}}
    yield ("__result__", _fmt_read(res))


# ── schemas (verbatim from webtool/providers.py::_param_schema) ────────────────────────────────
def register_all():
    from webtool import config as wcfg
    registry.register(
        "web_search",
        description=("Search the live public web via SearXNG. Use for external/public/current "
                     "information that is NOT in the user's own connected data. Returns title, url and "
                     "snippet for each result."),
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
