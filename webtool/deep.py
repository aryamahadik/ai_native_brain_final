"""Deep web research — the parallel-agent mode (toggled in the chat bar, Gemini-style).

PLAN → FAN OUT → SYNTHESIZE:
  1. a planner decomposes the question into N focused, non-overlapping sub-questions
  2. N research agents run IN PARALLEL (threads): each frames queries → web_search → reads the
     best pages → extracts cited findings for its sub-question
  3. a lead author synthesizes all findings into ONE comprehensive, cited report (streamed live)

Every agent streams its own live timeline (query run → sources seen → pages read → findings), so
the frontend shows the whole swarm working — like Claude / Gemini deep research. Same SearXNG
backend + same models as regular search; only the orchestration is richer. Self-contained; uses a
thread-safe Queue to merge the parallel agents' events into the single SSE stream.
"""
import json
import re
import time
from queue import Queue, Empty
from threading import Thread, BoundedSemaphore

from . import config, providers, search
from .prompt import (DEEP_PLAN_SYSTEM, DEEP_EXTRACT_SYSTEM, DEEP_SYNTH_SYSTEM, FACTCHECK_SYSTEM,
                     today_line, route_hint)


# ── planning ─────────────────────────────────────────────────────────────────────────────────
def _plan(spec, query):
    """Decompose the question into focused sub-questions (capped at DEEP_TRACKS)."""
    user = (f"Research question:\n{query}\n\nBreak it into up to {config.DEEP_TRACKS} focused, "
            f"non-overlapping sub-questions. JSON only.")
    try:
        text = providers.complete_text(spec, [{"role": "system", "content": DEEP_PLAN_SYSTEM},
                                              {"role": "user", "content": user}], effort="medium")
        m = re.search(r"\{.*\}", text or "", re.S)
        data = json.loads(m.group(0)) if m else {}
        subs = [str(s).strip() for s in (data.get("subquestions") or []) if str(s).strip()]
    except Exception:
        subs = []
    if not subs:                                   # robust fallback — never block on a bad plan
        subs = [query,
                f"{query} — latest 2026 developments and current status",
                f"{query} — key facts, numbers and data",
                f"{query} — expert analysis, research and different perspectives"]
    # de-dup + cap
    seen, out = set(), []
    for s in subs:
        k = s.lower()
        if k not in seen:
            seen.add(k); out.append(s)
        if len(out) >= config.DEEP_TRACKS:
            break
    return out


# ── one research agent (runs in its own thread) ───────────────────────────────────────────────
def _frame_queries(sub, query):
    qs = [sub]
    if config.DEEP_QUERIES_PER_TRACK >= 2 and len(sub) < 90:
        qs.append(f"{sub} latest 2026")
    return qs[:config.DEEP_QUERIES_PER_TRACK]


def _dedup(sources):
    seen, out = set(), []
    for s in sources:
        u = s.get("url")
        if u and u not in seen:
            seen.add(u); out.append(s)
    return out


def _pick_to_read(sources, k):
    """Top-k unique-domain sources to actually read in full."""
    seen_dom, out = set(), []
    for s in _dedup(sources):
        d = s.get("domain") or s.get("url")
        if d in seen_dom:
            continue
        seen_dom.add(d); out.append(s)
        if len(out) >= k:
            break
    return out


def _extract(spec, sub, sources, reads):
    ctx = []
    for r in reads:
        ctx.append(f"PAGE {r['url']} ({r.get('title','')}):\n{(r.get('text') or '')[:7000]}")
    for s in _dedup(sources)[:6]:
        ctx.append(f"SNIPPET {s['url']} ({s.get('title','')}): {s.get('snippet','')}")
    context = "\n\n".join(ctx)[:20000]
    if not context.strip():
        return "No usable sources were found for this angle."
    user = (f"{today_line()}\n\nSub-question: {sub}\n\nSources:\n{context}\n\nExtract the findings that "
            f"answer the sub-question, with inline [source](url) citations. If the sources contain a "
            f"schedule, list, table, dates, scores, or prices, REPRODUCE the actual rows/entries — do "
            f"not summarize concrete data away. Otherwise keep it concise.")
    try:
        out = providers.complete_text(spec, [{"role": "system", "content": DEEP_EXTRACT_SYSTEM},
                                             {"role": "user", "content": user}])
        return out or "No clear findings could be extracted for this angle."
    except Exception as e:                                  # noqa: BLE001 — one agent failing must not sink the run
        return f"(research for this angle failed: {str(e)[:100]})"


def _research_track(i, sub, spec, query, emit, sem, trace):
    label = f"Agent {i + 1}"
    sources = []
    for qi, qq in enumerate(_frame_queries(sub, query)):
        key = f"{label} · {qq[:46]}"               # query + its sources share a title → merge into one row
        emit({"type": "step", "step": {"kind": "web_query", "title": key, "detail": qq,
                                       "query": qq, "track": i, "agent": label}})
        res = search.web_search(qq, config.DEEP_RESULTS_PER_Q)
        trace.append(("search", f"{qq[:36]!r}->{res.get('count', 0)}"))
        emit({"type": "step", "step": {"kind": "web_sources", "title": key, "query": qq,
                                       "count": res.get("count", 0), "sources": res.get("results", []),
                                       "error": res.get("error"), "track": i, "agent": label}})
        sources += res.get("results", [])
    reads = []
    for src in _pick_to_read(sources, config.DEEP_READ_PER_TRACK):
        emit({"type": "step", "step": {"kind": "web_read", "title": f"{label} · read {src['domain']}",
                                       "detail": src.get("title", ""), "url": src["url"],
                                       "domain": src.get("domain", ""), "favicon": src.get("favicon", ""),
                                       "track": i, "agent": label}})
        pg = search.read_page(src["url"])
        if pg.get("ok"):
            reads.append(pg)
            trace.append(("read", src.get("domain", "")))
    with sem:   # throttle concurrent model calls (free-tier safe); a 429-backoff inside holds the slot BY DESIGN
        findings = _extract(spec, sub, sources, reads)
    preview = re.sub(r"\s+", " ", findings).strip()
    emit({"type": "step", "step": {"kind": "deep_finding", "title": f"{label} · findings",
                                   "sub": sub, "detail": preview[:280] + ("…" if len(preview) > 280 else ""),
                                   "findings": findings, "track": i, "agent": label}})
    return {"sub": sub, "findings": findings, "sources": _dedup(sources)[:8]}


# ── synthesis (streamed live) ─────────────────────────────────────────────────────────────────
def _collect_sources(results, limit=24):
    """Deduped, numbered list of every source the agents surfaced — the citation registry."""
    seen, out = set(), []
    for r in results:
        for s in (r or {}).get("sources", []):
            u = s.get("url")
            if u and u not in seen:
                seen.add(u); out.append(s)
                if len(out) >= limit:
                    return out
    return out


def _synthesize_stream(spec, query, results, sources):
    brief = []
    for r in results:
        if r and r.get("findings"):
            brief.append(f"## {r['sub']}\n{r['findings']}")
    block = "\n\n".join(brief)[:40000]
    srcblock = "\n".join(f"[{i + 1}] {s.get('title', '') or s.get('domain', '')} — {s['url']}"
                         for i, s in enumerate(sources))
    user = (f"{today_line()}\n\nOriginal question:\n{query}\n\nFindings from {len(brief)} parallel "
            f"research agents:\n\n{block}\n\nNUMBERED SOURCES (cite claims inline using these numbers as "
            f"[n]):\n{srcblock}\n\nWrite the final comprehensive report now. Cite EVERY factual claim "
            f"inline as [n]. Do not append your own sources list — a numbered Sources section is added "
            f"automatically.")
    messages = [{"role": "system", "content": DEEP_SYNTH_SYSTEM}, {"role": "user", "content": user}]
    prov = (spec or {}).get("provider")
    if prov == "gemini":
        contents, system = providers.to_gemini(messages)
        gen = providers.stream_turn_gemini(spec, contents, system, tools=None, mode="NONE")
    elif prov == "mistral":
        gen = providers.stream_turn_mistral(spec, messages, tools=None, tool_choice="none")
    else:
        gen = providers.stream_turn_nvidia(spec, messages, tools=None, tool_choice="none")
    for kind, data in gen:
        if kind == "reasoning":
            yield {"type": "reasoning", "delta": data}
        elif kind == "content":
            yield {"type": "content", "delta": data}


def _fallback_report(query, results):
    parts = [f"Here's what the research agents gathered on **{query}**:\n"]
    any_f = False
    for r in results:
        if r and r.get("findings") and "No usable" not in r["findings"]:
            any_f = True
            parts.append(f"\n**{r['sub']}**\n{r['findings']}")
    if not any_f:
        return ("I ran the research but couldn't gather reliable web results for this — the search "
                "returned little usable material. I won't guess; try rephrasing or a narrower question.")
    return "\n".join(parts)


# ── fact-check: verify the report vs the agents' findings ─────────────────────────────────────
def _factcheck_yield(wspec, query, findings_block, report):
    """Worker fact-check of the report vs the gathered findings; yields a fact-check step + an inline
    note ONLY if it finds unsupported claims or overcautious hedges the sources contradict."""
    if not (config.FACTCHECK and report.strip() and findings_block.strip()):
        return
    user = (f"{today_line()}\n\nQUESTION: {query}\n\nSOURCES (agent findings):\n{findings_block[:30000]}\n\n"
            f"ANSWER:\n{report[:7000]}\n\nReturn the JSON.")
    try:
        out = providers.complete_text(wspec, [{"role": "system", "content": FACTCHECK_SYSTEM},
                                              {"role": "user", "content": user}])
        m = re.search(r"\{.*\}", out or "", re.S)
        d = json.loads(m.group(0)) if m else {}
        issues = [str(x).strip() for x in (d.get("unsupported") or []) if str(x).strip()]
        issues += [str(x).strip() for x in (d.get("overcautious") or []) if str(x).strip()]
        issues = issues[:5]
    except Exception:                                       # noqa: BLE001
        issues = []
    if issues:
        yield {"type": "step", "step": {"kind": "web_factcheck", "title": "Fact-check",
                                        "detail": "; ".join(issues), "issues": issues}}
        note = ("\n\n> ⚠️ **Fact-check:** double-check these (not fully supported by the sources): "
                + "; ".join(issues))
        for i in range(0, len(note), 24):
            yield {"type": "content", "delta": note[i:i + 24]}


# ── public entry ──────────────────────────────────────────────────────────────────────────────
def stream_deep_research(spec, msgs, last_user, thread_id=None):
    """Run a parallel deep-research pass for one chat turn. Yields SSE-shaped event dicts; ends
    with {type:'done'}. Never raises out (a failed agent degrades to fewer findings)."""
    query = (last_user or "").strip()
    trace = []
    # WORKER tier (mistral-small, multi-key) does the PLAN + per-agent GATHER/EXTRACT; the SELECTED
    # model `spec` only writes the final synthesis. Falls back to `spec` if the worker is disabled.
    wspec = providers.worker_spec() if config.use_worker() else spec
    yield {"type": "reasoning", "delta": "Planning the research — breaking this into focused angles…\n"}
    subs = _plan(wspec, query)
    yield {"type": "step", "step": {"kind": "deep_plan", "title": f"Research plan · {len(subs)} angles",
                                    "query": query, "subquestions": subs}}

    q = Queue()
    SENT = object()
    results = [None] * len(subs)
    sem = BoundedSemaphore(max(1, config.DEEP_LLM_CONCURRENCY))

    def worker(idx, sub):
        try:
            results[idx] = _research_track(idx, sub, wspec, query, q.put, sem, trace)
        except Exception as e:                              # noqa: BLE001
            results[idx] = {"sub": sub, "findings": f"(failed: {str(e)[:100]})", "sources": []}
            q.put({"type": "step", "step": {"kind": "deep_finding", "title": f"Agent {idx + 1} · error",
                                            "agent": f"Agent {idx + 1}", "sub": sub,
                                            "detail": str(e)[:140], "track": idx, "error": True}})
        finally:
            q.put(SENT)

    threads = [Thread(target=worker, args=(i, s), daemon=True) for i, s in enumerate(subs)]
    for t in threads:
        t.start()

    # Deadline SCALES with the agent count — agents run in parallel, but a few slow ones (serialized
    # by the LLM throttle + 429 backoff) can push the tail out; stay generous so research isn't cut short.
    done = 0
    deadline = time.time() + max(len(threads) * config.DEEP_TRACK_TIMEOUT * 0.5, config.DEEP_TRACK_TIMEOUT) + 90
    while done < len(threads):
        try:
            ev = q.get(timeout=0.5)
        except Empty:
            if time.time() > deadline:
                break
            continue
        if ev is SENT:
            done += 1
        else:
            yield ev
    # let stragglers finish, then FINAL-DRAIN everything they queued so NO event is lost on a deadline break
    for t in threads:
        t.join(timeout=5)
    while True:
        try:
            ev = q.get_nowait()
        except Empty:
            break
        if ev is not SENT:
            yield ev
    incomplete = [i + 1 for i, r in enumerate(results) if r is None]
    if incomplete:                                          # surface partial coverage instead of hiding it
        print(f"[webtool DEEP] {len(incomplete)}/{len(threads)} agents timed out: {incomplete}", flush=True)
        yield {"type": "step", "step": {"kind": "deep_finding", "agent": "System",
               "title": f"⚠ {len(incomplete)} agent(s) timed out",
               "detail": f"Agents {incomplete} didn't finish in time — the report is built from the rest."}}

    yield {"type": "reasoning", "delta": "\nSynthesizing every agent's findings into one cited report…\n"}
    sources = _collect_sources([r for r in results if r])
    report_parts = []
    got = False
    try:
        for ev in _synthesize_stream(spec, query, [r for r in results if r], sources):
            if ev.get("type") == "content" and ev.get("delta"):
                got = True
                report_parts.append(ev["delta"])
            yield ev
    except Exception as e:                                  # noqa: BLE001
        print("[webtool deep] synthesis failed:", str(e)[:160], flush=True)
    if not got:
        report = _fallback_report(query, results)
        report_parts.append(report)
        for i in range(0, len(report), 24):
            yield {"type": "content", "delta": report[i:i + 24]}

    # FACT-CHECK the report against the agents' findings (worker); flag anything unsupported/overcautious
    findings_block = "\n\n".join(f"{r['sub']}: {r['findings']}"
                                 for r in results if r and r.get("findings"))
    for issue_note in _factcheck_yield(wspec, query, findings_block, "".join(report_parts)):
        yield issue_note

    # DETERMINISTIC sources list — every claim stays verifiable even if the model drops inline [n]s.
    if sources:
        foot = ["\n\n## Sources"]
        for i, s in enumerate(sources, 1):
            label = s.get("title") or s.get("domain") or s["url"]
            foot.append(f"{i}. [{label}]({s['url']})")
        footer = "\n".join(foot)
        for i in range(0, len(footer), 24):
            yield {"type": "content", "delta": footer[i:i + 24]}

    _trace_deep(query, spec, subs, trace)
    yield {"type": "done"}


def _trace_deep(query, spec, subs, trace):
    hint = route_hint(query or "")
    qd = (query or "").strip().replace("\n", " ")
    if len(qd) > 80:
        qd = qd[:80] + "…"
    acts = len([1 for a, _ in trace if a == "search"]), len([1 for a, _ in trace if a == "read"])
    print(f"[webtool DEEP] model={(spec or {}).get('id', '?')} agents={len(subs)} "
          f"searches={acts[0]} reads={acts[1]} lean={hint['lean']} q={qd!r}", flush=True)
