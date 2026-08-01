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


def _date_line(res):
    """Staleness is invisible without this. A fluctuating figure — a fuel surcharge, a price, a rate —
    read off an undated page and reported as current is the exact shape of the failure this lane
    produced. Silence reads as 'recent' to a model, so 'unknown' is stated rather than omitted, and
    the CONFIDENCE is carried because an inferred date must not be trusted like a declared one."""
    d = res.get("date")
    if not d:
        return "[PUBLISHED: unknown — this page carries no machine-readable date; do NOT assume it is current]"
    if (res.get("date_confidence") or "") == "high":
        return f"[PUBLISHED: {d} (publisher-declared, {res.get('date_source')})]"
    return f"[PUBLISHED: ~{d} (INFERRED, not publisher-declared — treat as approximate)]"


def _fmt_read(res):
    if not res.get("ok"):
        return (f"read_page({res.get('url')!r}) failed (error: {res.get('error')}). "
                f"Use the search snippet, or try a different source.")
    return f"Read {res['url']} — {res['title']}:\n{_date_line(res)}\n{res['text']}"


# Domains that serve a login/consent WALL instead of readable content — never worth a read_page (they
# return "Sign Up | LinkedIn" etc.). We still SHOW + cite them in the sources; we just don't open them.
_UNREADABLE_DOMAINS = {"linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com",
                       "pinterest.com", "tiktok.com", "quora.com"}


def _norm_dom(d):
    d = (d or "").lower().strip()
    return d[4:] if d.startswith("www.") else d


def _rank_for_reading(merged, query):
    """Order the merged pool by AUTHORITY as well as relevance before spending the read budget.

    THIS LANE IS THE DEFAULT CHAT LANE (`CHAT_ALWAYS_AGENTIC=1` — "the single agentic loop IS the
    chat"), and until now it picked which pages to open in raw SEARCH-ENGINE ORDER: the first N
    distinct domains the engines happened to return. That is precisely how a research turn ends up
    reading twelve SEO affiliate pages and zero carrier sources.

    MEASURED over 5 live queries on the sibling lane, this ordering moved authoritative sources in the
    top-5 from 4 to 13 and first-party from 4 to 11, with content farms unchanged — it re-orders what
    was already retrieved rather than inventing anything. Fail-open: any error keeps the input order,
    because a ranking improvement must never be able to break a working search.
    """
    try:
        from webtool import config as wcfg, rerank, sources
        if not getattr(wcfg, "AUTHORITY_ENABLED", True):
            return merged
        ranked = rerank.rerank(query, [dict(r) for r in merged], top_k=len(merged))
        return sources.blend_rank(ranked, query)
    except Exception:                                        # noqa: BLE001 — never break the search
        return merged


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
    # ── HARD PER-TURN SEARCH BUDGET ──────────────────────────────────────────────────────────
    # MEASURED on a live turn: the model called web_search FIVE times and the turn took 310 SECONDS.
    # Published measurement says this is not just slow, it is less accurate: as tool calls scale from
    # 2 to 150, citation fact-check accuracy falls ~42% while link-validity stays above 92% — the
    # citations keep LOOKING right while becoming wrong — with the optimum near seven searches. The
    # sibling lane got a numeric budget (webtool/queryplan) and this one, which is the DEFAULT chat
    # lane, never did. Prompt steering is documented as insufficient here, so this is a hard cap.
    # `trace` is per-turn, so counting its search entries is the turn-scoped budget with no new state.
    done = sum(1 for t in (trace or []) if isinstance(t, (list, tuple)) and t and t[0] == "search")
    cap = int(os.environ.get("AGENT_WEB_MAX_SEARCHES", "6"))
    if done >= cap:
        # Refuse, but tell the model WHY and what to do — a bare error makes it retry or fabricate.
        yield ("__result__",
               f"SEARCH BUDGET REACHED — {done} searches have already run this turn (cap {cap}). Do "
               f"NOT search again. Answer now from the pages you have already read, and state plainly "
               f"which parts of the question the evidence does not cover rather than guessing at them.")
        return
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
    # AUTHORITY-ORDER the pool before anything downstream spends the read budget on it.
    merged = _rank_for_reading(merged, q)
    lines = [f"web_search — {len(variations)} quer{'y' if len(variations) == 1 else 'ies'} "
             f"({', '.join(repr(v) for v in variations)}), {len(merged)} unique results:"]
    for i, r in enumerate(merged, 1):
        tier = r.get("authority_tier")
        # Show the tier so the model can weigh a source rather than treating every row as equivalent.
        tag = f" · {tier}" if tier else ""
        lines.append(f"[{i}] {r.get('title', '')} — {r.get('domain', '')}{tag}\n    {r.get('url', '')}\n    {r.get('snippet', '')}")
    out = ["\n".join(lines)]
    # 4) OPEN (read) the top merged pages from DISTINCT, readable domains → visible web_read steps + text.
    # DEPTH: 2 pages × 2,500 head-truncated characters was FIVE THOUSAND characters of evidence for an
    # entire research turn, in the default chat lane. `clip_head_tail` exists because head-only
    # truncation was measured firing on 37.9% of reads, and a page's methodology note, disclaimer and
    # footnotes live at the BOTTOM — which is exactly how a modelled estimate gets read as a live rate.
    n_read = int(os.environ.get("AGENT_WEB_AUTOREAD", "4"))
    cap = int(os.environ.get("AGENT_WEB_READ_CAP", "9000"))
    _num = {r.get("url"): i for i, r in enumerate(merged, 1)}   # url → its [n] citation number
    reads, read_pages = [], []
    picks = _pick_reads(merged, n_read)
    # ── ANNOUNCE BEFORE FETCHING, AND FETCH CONCURRENTLY ─────────────────────────────────────
    # MEASURED on a live turn: three repeating **54-second** windows of total silence, each between
    # the last `web_sources` step and the first `web_read` step. Cause: the "Reading X" step was
    # yielded AFTER `search.read_page(u)` returned, and the reads ran SEQUENTIALLY — so 4 pages at
    # ~13.5s each is 54s during which the UI has nothing new to show and the turn looks frozen. The
    # user's report was exactly that. (Pre-existing, but I made it worse by raising AUTOREAD 2->4.)
    # The sibling lane (webtool/agent.py::_gather) already does this correctly; this now matches it:
    # every step is announced FIRST so the timeline moves immediately, then the fetches run in one
    # concurrent wave so wall-clock is the SLOWEST page, not the SUM.
    for r in picks:
        yield {"type": "step", "step": {
            "kind": "web_read", "title": f"Reading {_norm_dom(r.get('domain')) or 'page'}",
            "sid": _wsid(), "detail": r.get("title") or r.get("url"), "url": r.get("url"),
            "domain": r.get("domain", ""), "favicon": r.get("favicon", "")}}
    fetched = []
    if picks:
        import concurrent.futures as _cf
        # ── THE WAVE HAS A DEADLINE ──────────────────────────────────────────────────────────
        # COMPUTED from this module's own retry policy and CONFIRMED against a live measurement:
        # HTTP_TIMEOUT 12s × MAX_RETRIES 4, plus backoff, is a **55-second** worst case for ONE page —
        # and the measured stall was 53s. So a single dead or bot-walled site can hold an entire turn
        # hostage, which is the residual freeze after the announce-and-parallelise fix. We wait a
        # bounded time, then proceed with whatever landed and TELL the model which pages did not
        # finish, so missing evidence is visible rather than silently absent.
        # NOTE: shutdown(wait=False) is required — a `with` block would re-block on exit for exactly
        # the stragglers we just decided not to wait for, making the deadline a no-op.
        _dl = float(os.environ.get("AGENT_WEB_READ_DEADLINE", "25"))
        _ex = _cf.ThreadPoolExecutor(max_workers=min(len(picks), 6))
        _futs = {_ex.submit(search.read_page, s.get("url")): s for s in picks}
        _done, _late = 0, []
        try:
            _it = _cf.as_completed(_futs, timeout=_dl)
            while True:
                try:
                    _f = next(_it)
                except StopIteration:
                    break
                s = _futs[_f]
                try:
                    pg = _f.result()
                except Exception as e:                       # noqa: BLE001 — one page never sinks the wave
                    pg = {"ok": False, "url": s.get("url"), "error": f"{type(e).__name__}"}
                fetched.append((s, pg))
                _done += 1
                # REPORT EACH PAGE AS IT LANDS. The announce-then-fetch fix above made the read steps
                # appear instantly, but the wave itself still ran silently — MEASURED as a 55s window
                # with no new event, which reads as a freeze exactly like the one it replaced. A slow
                # page holds the whole wave, so without this the user cannot tell "still downloading"
                # from "hung". Progress here is real, not cosmetic: it is one event per completed fetch.
                yield {"type": "step", "step": {
                    "kind": "web_read_done", "sid": _wsid(),
                    "title": f"Read {_done}/{len(picks)} · {_norm_dom(pg.get('domain') or s.get('domain')) or 'page'}",
                    "detail": (pg.get("title") or "") if pg.get("ok") else (pg.get("error") or "could not be read"),
                    "url": s.get("url"), "domain": pg.get("domain", ""),
                    "read": bool(pg.get("ok")), "error": pg.get("error")}}
        except _cf.TimeoutError:
            _late = [s.get("url") for f, s in _futs.items() if not f.done()]
        finally:
            _ex.shutdown(wait=False, cancel_futures=True)
        if _late:
            trace.append(("read-timeout", f"{len(_late)} page(s) exceeded {_dl:.0f}s"))
            yield {"type": "step", "step": {
                "kind": "web_read_done", "sid": _wsid(),
                "title": f"Skipped {len(_late)} slow page{'s' if len(_late) != 1 else ''}",
                "detail": f"did not respond within {_dl:.0f}s — answering from the {_done} page(s) that did",
                "read": False, "error": "timeout"}}
    for r, pg in fetched:
        u = r.get("url")
        trace.append(("read", f"{pg.get('domain', u)}->{'ok' if pg.get('ok') else pg.get('error')}"))
        if pg.get("ok") and pg.get("text"):
            try:
                from webtool import extract as _ex, config as _wc
                # A PDF gets the DOCUMENT budget, not the web-page one — otherwise read_page's larger
                # PDF cap is undone here and the rate card is trimmed back to a fragment.
                _cap = max(cap, int(getattr(_wc, "PDF_MAX_CHARS", cap))) if pg.get("via") == "pdf" else cap
                body = _ex.clip_head_tail(pg["text"], _cap)
            except Exception:                                # noqa: BLE001
                body = pg["text"][:cap]
            reads.append(f"--- Read [{_num.get(u, '?')}] {pg.get('title') or u} ({pg.get('domain', '')}) ---\n"
                         f"{_date_line(pg)}\n{body}")
            read_pages.append({"url": u, "title": pg.get("title", ""), "text": body,
                               "date": pg.get("date"), "authority_tier": r.get("authority_tier")})
    if reads:
        # THE SNIPPET-CITATION CONTRACT IS NOW EXPLICIT. Every merged result above carries an [n], and
        # the old text told the model to "cite each fact as a plain [n] by its result number" — which
        # authorised citing a page that was never opened. A snippet is a POINTER to evidence, not
        # evidence; a number lifted from one and cited is unverifiable by construction, and that is
        # the documented failure ("numbers pasted from tables without reading the methodology").
        out.append("\nFULL PAGE CONTENT — these are the ONLY sources whose facts you may state as "
                   "established, and the ONLY [n] you may cite. A result above that was NOT read is a "
                   "SNIPPET: you may follow it with another read_page, but you may not report a number "
                   "or claim from it as fact. If the answer needs a page you have not opened, open it.\n\n"
                   + "\n\n".join(reads))
    # CONFLICT + PROVENANCE over what was actually read. Deterministic (no model call): a page that
    # calls its own figures modelled/estimated, and two sources whose numbers disagree, are both
    # invisible to a model reading eight pages of prose. Published measurement: one supporting passage
    # -> 82.9-97.6% correct; two CONTRADICTORY passages with a naive prompt -> 2.1-10%, most of which
    # is recovered simply by telling the model the conflict is there.
    if len(read_pages) > 1:
        try:
            from webtool import verify as _v
            _pages, conflicts, notes = _v.assess(read_pages)
            if notes:
                out.append(notes)
                trace.append(("conflict", f"{len(conflicts)} numeric disagreement(s)"))
        except Exception:                                    # noqa: BLE001 — never sink a good search
            pass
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
