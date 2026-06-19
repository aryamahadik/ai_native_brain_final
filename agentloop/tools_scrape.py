"""Agent-lane tools for AI WEB SCRAPING — the chat agent drives the whole flow conversationally.

Flow the agent runs (taught by the build-web-scrape skill + the prompt):
  1. user asks to research/scrape the web → the agent COUNTER-QUESTIONS: exact match keyword(s) to gate on,
     how many pages per site (or "all" = infinite), and the search intensity (low/med/high).
  2. web_scrape_search(query, intensity) → SearXNG → quality URLs, split into PUBLIC vs PAID (API-gated).
  3. the agent shows the paid sources and asks whether to INCLUDE them (default: skip → API route).
  4. web_scrape_start(query, match_keywords, max_pages, intensity, include_paid) → scrape starts. Each page
     passes a RELEVANCE GATE (keyword/semantic) before extraction, so only matching data is kept.
  5. web_scrape_status() → live progress (the user can also just ask "status"); web_scrape_stop() when the
     user says "stop the web search".
  6. external_scrape_search(query) → query the scraped corpus (external_scrape_sources). The agent uses THIS
     for web-scraped data, and the KG tools for the user's own internal/connected data.

These tools self-call the local FastAPI endpoints (same process) so they reuse the server's scrape state +
background task — no logic duplication. httpx is lazy-imported.
"""
import os
import hashlib
from . import registry

_SELF_URL = os.environ.get("ATMOS_SELF_URL", "http://127.0.0.1:8000").rstrip("/")
_TIMEOUT = 120

# tone the status KPI by the run state so the dashboard reads at a glance
_STATUS_TONE = {"running": "accent", "done": "ok", "stopped": "warn", "error": "bad", "idle": ""}


def _widget(spec):
    """A premium dashboard widget event (same shape as show_widget's `spec` kind)."""
    wid = "ws_" + hashlib.sha1(repr(spec).encode("utf-8", "ignore")).hexdigest()[:12]
    return {"type": "widget", "widget": {"id": wid, "title": spec.get("title") or "Web scrape",
                                         "kind": "spec", "spec": spec}}


def _status_spec(s, r):
    """Build the live-status dashboard spec from /status + /result."""
    status = s.get("status") or "idle"
    items = r.get("items") or []
    n_items, n_pages = r.get("item_count", len(items)), r.get("page_count", 0)
    # items per source domain → bars (top 8)
    by_dom = {}
    for it in items:
        host = _hosts([it.get("_url", "")], 1)[0] if it.get("_url") else "?"
        by_dom[host] = by_dom.get(host, 0) + 1
    bars = [{"label": d, "value": c, "tone": "ok"}
            for d, c in sorted(by_dom.items(), key=lambda x: -x[1])[:8]]
    # recent activity → table
    logs = s.get("logs") or []
    recent = [l for l in logs if any(k in l for k in ("Navigating", "Extracting", "extracted", "Skipping",
              "IRRELEVANT", "Duplicate", "DUPLICATE", "Searching", "After AI filter", "COMPLETE", "bypass"))][-7:]
    rows = [[(l.split("  ", 1)[-1] if "  " in l else l)[:90]] for l in recent] or [["(starting…)"]]
    label = {"running": "Scraping live", "done": "Scrape complete", "stopped": "Scrape stopped",
             "error": "Scrape error", "idle": "Idle"}.get(status, status)
    return {
        "title": f"🌐 Web scrape — {s.get('query') or ''}".strip(),
        "subtitle": label,
        "kpis": [
            {"label": "Status", "value": status.upper(), "tone": _STATUS_TONE.get(status, "")},
            {"label": "Items extracted", "value": n_items, "tone": "ok" if n_items else ""},
            {"label": "Pages scraped", "value": n_pages},
            {"label": "Sources", "value": len(by_dom)},
        ],
        "bars": bars,
        "table": {"columns": ["Recent activity"], "rows": rows},
        "note": ("Live — say “status” for an update or “stop the web search” to halt." if status == "running"
                 else "Search the collected data with external_scrape_search."),
    }


def _auth_headers():
    # the per-process internal token (set by server.py) lets these LOOPBACK self-calls pass the /api auth gate
    # — without it the cookie-less httpx call is 401'd and the scrape search/start/status never run.
    tok = os.environ.get("ATMOS_INTERNAL_TOKEN", "")
    return {"X-Atmos-Internal": tok} if tok else {}


def _post(path, body):
    import httpx
    return httpx.post(f"{_SELF_URL}{path}", json=body, timeout=_TIMEOUT, headers=_auth_headers()).json()


def _get(path, params=None):
    import httpx
    return httpx.get(f"{_SELF_URL}{path}", params=params or {}, timeout=_TIMEOUT, headers=_auth_headers()).json()


def _h_search(args, trace):
    q = (args.get("query") or "").strip()
    if not q:
        yield ("__result__", "web_scrape_search needs a `query`.")
        return
    yield {"type": "step", "step": {"kind": "search", "title": "Searching the web", "detail": q}}
    try:
        # pass the already-gathered settings too so the server remembers them for a reliable start
        d = _post("/api/webscrape/search", {
            "query": q, "intensity": args.get("intensity") or "low",
            "keywords": args.get("match_keywords") or args.get("keywords") or [],
            "max_pages": args.get("max_pages", 5)})
    except Exception as e:
        yield ("__result__", f"[TOOL ERROR] web search failed ({type(e).__name__}). Tell the user the search "
                             f"didn't run; do not invent URLs.")
        return
    if not d.get("ok"):
        yield ("__result__", f"web_scrape_search error: {d.get('error')}")
        return
    paid = d.get("paid_sources") or []
    public_count = d.get("public_count") or 0
    # CACHED re-call (same query, already searched, not started yet) → do NOT re-run/re-show. The paid
    # Include/Skip question was already shown on the FRESH search; re-emitting it every time the agent or a
    # backstop re-calls search is the "again and again" bug. Just remind the agent it's awaiting the decision.
    if d.get("cached"):
        yield ("__result__",
               f"Already searched “{q}” ({public_count} public + {len(paid)} paid). The Include/Skip paid "
               "question is ALREADY on screen — do NOT search again or re-ask it. Wait for the user's "
               "answer, then call web_scrape_start with include_paid set from their choice.")
        return
    yield {"type": "step", "step": {"kind": "graph", "title": "Classified sources",
                                    "detail": f"{public_count} public · {len(paid)} paid"}}
    # EMIT the paid Include/Skip question RIGHT HERE as a tappable elicit, so it ALWAYS appears the moment a
    # search completes — the agent no longer has to remember to ask it (that handoff was where the flow stalled
    # / skipped the paid step). One atomic step: search → the paid question is on screen.
    if paid:
        prompt = (f"Found {public_count} public URL(s) plus {len(paid)} PAID / API-gated source(s) "
                  f"({', '.join(paid)}). These need their official APIs — include them, or scrape the public "
                  "sites only?")
        opts = [{"label": "Skip paid (public only)", "value": "Skip the paid sources"},
                {"label": "Include paid sources", "value": "Include the paid sources"}]
    else:
        prompt = (f"Found {public_count} public URL(s) and no paid/API-gated sources. Start the scrape?")
        opts = [{"label": "Start scraping", "value": "Start the scrape"},
                {"label": "Cancel", "value": "Cancel the scrape"}]
    eid = "scrapepaid_" + hashlib.sha1((q + repr(paid)).encode("utf-8", "ignore")).hexdigest()[:10]
    yield {"type": "elicit", "elicit": {"id": eid, "questions": [{"id": "paid", "prompt": prompt, "options": opts}]}}
    res = (f"Found {d.get('total')} quality URL(s): {public_count} PUBLIC and {len(paid)} PAID/API-gated"
           f"{(': ' + ', '.join(paid)) if paid else ''} (top: {', '.join(_hosts(d.get('public_urls'), 8))}). "
           "I have ALREADY shown the user a tappable Include/Skip question for the paid sources — do NOT ask "
           "again. When the user answers (Skip = public only, Include = also paid), call web_scrape_start with "
           "include_paid set accordingly. Briefly tell the user the sources were found and to tap their choice.")
    trace.append(("web_scrape_search", f"{d.get('total')} urls, paid={paid}"))
    yield ("__result__", res)


def _h_start(args, trace):
    q = (args.get("query") or "").strip()
    if not q:
        yield ("__result__", "web_scrape_start needs a `query`.")
        return
    body = {
        "query": q,
        "max_pages": args.get("max_pages", 5),
        "intensity": args.get("intensity") or "low",
        "match_keywords": args.get("match_keywords") or [],
        "include_paid": bool(args.get("include_paid")),
        "agent_confirm_gate": True,                        # enforce: can't start in the same turn as the search
    }
    yield {"type": "step", "step": {"kind": "tool", "title": "Starting web scrape", "detail": q}}
    try:
        d = _post("/api/webscrape/start", body)
    except Exception as e:
        yield ("__result__", f"[TOOL ERROR] could not start the scrape ({type(e).__name__}).")
        return
    if d.get("error") == "CONFIRM_FIRST":
        # The gate blocked a same-turn start — you searched but haven't let the user decide on paid sources.
        paid = d.get("paid_sources") or []
        yield ("__result__",
               f"NOT started yet — you must confirm with the user first. I found {d.get('public_count', 0)} "
               f"public source(s)" + (f" and {len(paid)} PAID/API-gated source(s): {', '.join(paid)}. "
               f"CALL ask_user_input now with tappable 'Include' / 'Skip' options asking whether to include "
               f"those paid sources, then call web_scrape_start again on the NEXT turn." if paid else
               f" and no paid sources. Briefly confirm with the user that you're starting, then call "
               f"web_scrape_start again on the next turn.") + " Do NOT re-run web_scrape_search.")
        return
    if not d.get("ok"):
        yield ("__result__", f"web_scrape_start error: {d.get('error')}")
        return
    kw = body["match_keywords"]
    # "scrape started" plan widget (premium confirmation of what's running)
    n_public = d.get("public_count") or 0
    yield _widget({
        "title": f"🌐 Web scrape started — {q}",
        "subtitle": "Running in the background",
        "kpis": [
            {"label": "Status", "value": "RUNNING", "tone": "accent"},
            {"label": "Pages / site", "value": str(body["max_pages"])},
            {"label": "Public URLs", "value": n_public or "—"},
            {"label": "Paid included", "value": "Yes" if body["include_paid"] else "No",
             "tone": "warn" if body["include_paid"] else ""},
        ],
        "table": {"columns": ["Setting", "Value"], "rows": [
            ["Relevance keywords", ", ".join(kw) if kw else "semantic only"],
            ["Variation intensity", body["intensity"]],
            ["Scrape id", str(d.get("scrape_id"))],
        ]},
        "note": "Say “status” for live progress or “stop the web search” to halt.",
    })
    res = (f"Web scrape STARTED (id {d.get('scrape_id')}). It is now opening each public URL one-by-one, "
           f"applying the relevance gate ({'keywords: ' + ', '.join(kw) if kw else 'semantic only'}) before "
           f"extracting, capped at {body['max_pages']} page(s)/site. A 'scrape started' dashboard is shown "
           f"above. Tell the user it's running and they can ask for 'status' or say 'stop the web search' "
           f"anytime. Do NOT call web_scrape_status repeatedly in this same turn — it takes minutes; report "
           f"that it started.")
    trace.append(("web_scrape_start", d.get("scrape_id")))
    yield ("__result__", res)


def _h_status(args, trace):
    yield {"type": "step", "step": {"kind": "count", "title": "Checking scrape status"}}
    try:
        s = _get("/api/webscrape/status")
        r = _get("/api/webscrape/result")
    except Exception as e:
        yield ("__result__", f"[TOOL ERROR] status check failed ({type(e).__name__}).")
        return
    yield _widget(_status_spec(s, r))                       # premium live-status dashboard
    logs = s.get("logs") or []
    recent = [l for l in logs if any(k in l for k in ("Navigating", "Extracting", "extracted", "Skipping",
              "IRRELEVANT", "Duplicate", "Searching", "After AI filter", "COMPLETE"))][-6:]
    res = (f"Scrape status: {s.get('status')} — {r.get('item_count', 0)} item(s) extracted from "
           f"{r.get('page_count', 0)} page(s) so far. (A live status dashboard is shown above.)\n"
           f"Recent activity:\n  " + "\n  ".join(recent or ["(starting…)"]))
    yield ("__result__", res)


def _h_stop(args, trace):
    yield {"type": "step", "step": {"kind": "tool", "title": "Stopping web scrape"}}
    try:
        _post("/api/webscrape/stop", {})
    except Exception as e:
        yield ("__result__", f"[TOOL ERROR] stop failed ({type(e).__name__}).")
        return
    yield ("__result__", "Web scrape STOPPED. The data collected so far is kept and searchable via "
                         "external_scrape_search.")


def _h_external_search(args, trace):
    q = (args.get("query") or "").strip()
    yield {"type": "step", "step": {"kind": "list", "title": "Searching scraped web data", "detail": q}}
    try:
        d = _get("/api/webscrape/lookup", {"q": q, "limit": args.get("limit") or 20})
    except Exception as e:
        yield ("__result__", f"[TOOL ERROR] external scrape lookup failed ({type(e).__name__}).")
        return
    items = d.get("items") or []
    if not items:
        yield ("__result__", f"No scraped web data matches '{q}' (corpus = {d.get('total_corpus', 0)} items). "
                             f"If nothing has been scraped yet, tell the user to run a web scrape first.")
        return
    lines = [f"{d.get('match_count')} of {d.get('total_corpus')} scraped item(s) match '{q}':"]
    for it in items[:20]:
        host = _hosts([it.get("_url", "")], 1)[0] if it.get("_url") else ""
        snippet = (it.get("text") or it.get("title") or "").replace("\n", " ")[:160]
        sent = f" [{it.get('sentiment')}]" if it.get("sentiment") else ""
        lines.append(f"  • ({host}){sent} {snippet}")
    trace.append(("external_scrape_search", f"{d.get('match_count')} hits"))
    yield ("__result__", "\n".join(lines))


def _hosts(urls, n):
    out = []
    for u in (urls or [])[:n]:
        try:
            from urllib.parse import urlparse
            out.append(urlparse(u).netloc.replace("www.", ""))
        except Exception:
            out.append(u)
    return out


def register_all():
    registry.register(
        "web_scrape_search",
        description=("Search the live web for a topic and get QUALITY URLs split into PUBLIC (scrapable) vs "
                     "PAID/API-gated sources. Call this FIRST when the user wants to research/scrape the web — "
                     "then show the paid sources and confirm match-keywords, pages, and intensity before "
                     "web_scrape_start. Does NOT scrape yet."),
        parameters={"type": "object",
                    "properties": {"query": {"type": "string"},
                                   "intensity": {"type": "string", "enum": ["none", "low", "med", "high"]},
                                   "match_keywords": {"type": "array", "items": {"type": "string"},
                                                      "description": "the relevance-gate keywords the user confirmed"},
                                   "max_pages": {"description": "the pages-per-site the user confirmed (int or 'all')"},
                                   "keywords": {"type": "array", "items": {"type": "string"}}},
                    "required": ["query"]},
        handler=_h_search)

    registry.register(
        "web_scrape_start",
        description=("START scraping the public URLs found by web_scrape_search. Each page must pass a "
                     "RELEVANCE GATE (the match_keywords / semantic) before its data is extracted, so only "
                     "relevant data is kept. `max_pages` is per-site (an integer, or 'all' for infinite "
                     "pagination). `include_paid`=true also scrapes the API-gated sources (only if the user "
                     "opted in). Runs in the background — report that it started, don't block."),
        parameters={"type": "object",
                    "properties": {"query": {"type": "string"},
                                   "match_keywords": {"type": "array", "items": {"type": "string"},
                                                      "description": "Exact keywords a page must match to be scraped."},
                                   "max_pages": {"description": "Per-site page cap (int) or 'all' for infinite."},
                                   "intensity": {"type": "string", "enum": ["none", "low", "med", "high"]},
                                   "include_paid": {"type": "boolean"}},
                    "required": ["query"]},
        handler=_h_start)

    registry.register(
        "web_scrape_status",
        description=("Live status of the running web scrape — how many items/pages so far + recent activity. "
                     "Call when the user asks 'status'/'how's it going'. Don't poll it repeatedly in one turn."),
        parameters={"type": "object", "properties": {}, "required": []},
        handler=_h_status)

    registry.register(
        "web_scrape_stop",
        description="Stop the running web scrape (when the user says 'stop the web search/scrape'). Data so far is kept.",
        parameters={"type": "object", "properties": {}, "required": []},
        handler=_h_stop)

    registry.register(
        "external_scrape_search",
        description=("Search the SCRAPED WEB DATA (external_scrape_sources) — the corpus collected by the web "
                     "scraper. Use THIS for any question about the web-scraped data (reviews, opinions, what "
                     "people said online). For the user's OWN connected/internal data use the kg_* tools "
                     "instead — never confuse the two."),
        parameters={"type": "object",
                    "properties": {"query": {"type": "string"}, "limit": {"type": "integer"}},
                    "required": ["query"]},
        handler=_h_external_search)
