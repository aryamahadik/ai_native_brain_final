"""The SHARED agentic research engine — ONE 'search smart → read the RIGHT pages → loop if not
enough' core, reused by every deep-research subagent (and available to normal search).

This is the fix for 'deep was worse than normal'. The old deep per-agent gather was a fixed
2-query, top-2-by-DOMAIN, single serial read, no-second-round blind pass. This core instead runs the
SAME agentic loop normal search uses — it reuses agent.py's proven helpers (_frame_search_queries,
_select_reads relevance selection, _safe_read read-past-blocked) — so each subagent: searches, lets
the LLM pick the pages worth reading BY RELEVANCE, reads PAST blocked pages concurrently until it has
enough, and loops up to max_rounds. Cancelable at every step; dedups URLs + queries across ALL
subagents (shared sets + lock) so no page or query is ever repeated within one deep run.
"""
import re
from concurrent.futures import ThreadPoolExecutor

from . import agent, config, search


def _norm(s):
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def gather(objective, seed_queries, wspec, dspec, emit, cancel, seen_urls, seen_queries, lock,
           max_rounds=2, target_reads=3, label="", step_meta=None, budget=None):
    """Agentic gather for ONE objective → {"dossier":[str…], "sources":[{…}…], "read_count":int}.

    objective    – the (sub-)question driving relevance selection.
    seed_queries – first-round queries (usually [objective]); later rounds come from _select_reads.
    emit(ev)     – stream a timeline event (q.put for deep / a yield-bridge for normal).
    cancel       – threading.Event; checked before every round/search/read → returns partial on set.
    seen_urls/seen_queries/lock – SHARED across subagents so nothing is searched/read twice.
    label        – title prefix for this agent's steps ("Agent 3 · "). step_meta – extra step fields
                   (track/agent) for the frontend swarm grouping.
    budget       – F113: a SHARED thread-safe per-turn outbound-fetch budget (a search._TurnOutboundBudget
                   from search.new_turn_budget()) the deep orchestrator passes to EVERY subagent/wave so the
                   AGGREGATE outbound fetch count is bounded PER USER-TURN, not per track (deep fans out
                   ≈ DEEP_TRACKS·waves·rounds·reads pages). Its .consume(url) is thread-safe across the
                   parallel subagent fan-out. None = uncapped (byte-identical to the pre-budget gather).
    """
    meta = step_meta or {}
    queries = [q for q in (seed_queries or [objective]) if q] or [objective]
    all_results, by_url, read_urls, dossier = [], {}, set(), []
    rounds = max(1, max_rounds)

    def _step(d):
        emit({"type": "step", "step": {**d, **meta}})

    for rnd in range(rounds):
        if cancel.is_set():
            break
        round_lists = []
        for q in queries:
            if cancel.is_set():
                break
            qn = _norm(q)
            with lock:                                  # never search the same query twice across agents
                if qn in seen_queries:
                    continue
                seen_queries.add(qn)
            title = f"{label}{q[:54]}"
            _step({"kind": "web_query", "title": title, "detail": q, "query": q})
            res = search.web_search(q, config.MAX_RESULTS)
            _step({"kind": "web_sources", "title": title, "query": q, "count": res.get("count", 0),
                   "sources": res.get("results", []), "error": res.get("error")})
            round_lists.append(res.get("results", []))
            dossier.append(agent._fmt_search(res))
        # RRF-fuse this round's lanes → agreement-ranked candidate pool (corroborated URLs first)
        fused = search.rrf_fuse(round_lists, config.RRF_K) if config.RRF_FUSE else [s for lst in round_lists for s in lst]
        for s in fused:
            u = s.get("url")
            if u and u not in by_url:
                by_url[u] = s
                all_results.append(s)
        if cancel.is_set():
            break
        # SELECT which pages to read (LLM, by relevance) — excluding anything ANY agent already read.
        with lock:
            globally_read = set(seen_urls)
        unread = [r for r in all_results if r.get("url") and r["url"] not in read_urls
                  and r["url"] not in globally_read]
        try:
            candidates, enough, more = agent._select_reads(dspec, objective, unread)
        except Exception:                               # noqa: BLE001 — never let one agent's selector sink the run
            candidates, enough, more = unread[:target_reads * 2], True, []
        candidates = [c for c in candidates if c.get("url") and c["url"] not in read_urls]
        # READ DOWN the ranked candidates until target SUCCESSFUL reads (skip blocked), CONCURRENT.
        target = max(1, target_reads)
        batch = max(1, config.READ_CONCURRENCY)
        got, ci, budget_stop = 0, 0, False
        while ci < len(candidates) and got < target and not cancel.is_set() and not budget_stop:
            # F113: fill the next read chunk UNDER the shared per-turn outbound budget — charge each URL
            # BEFORE it's fetched (thread-safe consume, so parallel subagents share ONE aggregate tally).
            # A per-domain cap SKIPS that host and tries the next candidate; the per-turn cap STOPS reading.
            chunk = []
            while ci < len(candidates) and len(chunk) < batch:
                src = candidates[ci]
                ci += 1
                if budget is not None:
                    ok, why = budget.consume(src["url"])
                    if not ok:
                        if "per-domain" in (why or ""):
                            continue
                        budget_stop = True
                        break
                chunk.append(src)
            if not chunk:
                break
            for src in chunk:
                read_urls.add(src["url"])
                with lock:
                    seen_urls.add(src["url"])
                _step({"kind": "web_read", "title": f"{label}read {src.get('domain') or 'page'}",
                       "detail": src.get("title", ""), "url": src["url"],
                       "domain": src.get("domain", ""), "favicon": src.get("favicon", "")})
            with ThreadPoolExecutor(max_workers=min(len(chunk), batch)) as ex:
                pages = list(ex.map(lambda s: (s, agent._safe_read(s["url"])), chunk))
            ok_pages = [(s, pg) for s, pg in pages if pg.get("ok")]
            distilled = {}                              # Reason-in-Documents: keep only objective-relevant spans
            if ok_pages:
                with ThreadPoolExecutor(max_workers=min(len(ok_pages), batch)) as ex:
                    distilled = dict(ex.map(
                        lambda sp: (sp[1]["url"], agent._distill(wspec, objective, sp[1].get("title", ""), sp[1].get("text", ""))),
                        ok_pages))
            for src, pg in pages:
                if pg.get("ok"):
                    got += 1
                    snip = distilled.get(pg["url"], "")
                    if snip:                            # drop irrelevant (NONE) pages from the dossier
                        dossier.append(f"PAGE {pg['url']} ({pg.get('title', '')}):\n{snip}")
                else:
                    dossier.append(f"PAGE {src['url']} ({src.get('title', '')}): COULD NOT BE READ — "
                                   f"{pg.get('error')}. Only the snippet is available: {src.get('snippet', '')}")
        if enough or not more or rnd >= rounds - 1 or cancel.is_set() or budget_stop:
            break
        queries = more
    seen, sources = set(), []
    for s in all_results:
        u = s.get("url")
        if u and u not in seen:
            seen.add(u)
            sources.append(s)
    return {"dossier": dossier, "sources": sources, "read_count": len(read_urls)}
