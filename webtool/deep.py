"""Deep web research — iterative, LEAD-supervised, multi-wave (Gemini/Claude-style).

The old deep mode fanned out ONE blind wave of shallow agents and stopped. This rebuild adds the one
thing it lacked — a FEEDBACK LOOP — and makes every subagent as smart as normal search:

  PLAN (decision model: sub-questions + how many agents + complexity)
   └─ if 'simple' → hand back to single-pass search (no 10× waste on a trivial query)
  WAVE LOOP (up to DEEP_MAX_WAVES):
     ├─ fan out agent_count subagents IN PARALLEL — each runs the SHARED agentic research_core
     │   (frame → search → select-by-relevance → read-past-blocked → loop), dedup'd across agents
     ├─ COMPRESS each agent's reads → cited findings → append to the findings LEDGER
     └─ LEAD REVIEW (decision model): sufficient? gaps? → if real gaps + budget, run a GAP-TARGETED
        next wave on ONLY the holes; else stop
  SYNTHESIZE (the user-SELECTED model) one cited report from the ledger → FACTCHECK → Sources footer

Three model tiers (all already in providers.py): decision_spec (gpt-oss, the PLAN + every LEAD review),
worker_spec (mistral pool, the per-agent extract bulk), user spec (final report only). Cancelable at
every step via a shared threading.Event (the STOP button / client disconnect). The existing
Queue+Thread+BoundedSemaphore SSE merge is kept verbatim — only the orchestration around it is new.
"""
import json
import re
import time
from queue import Queue, Empty
from threading import Thread, BoundedSemaphore, Lock

from . import config, providers, research_core, agent, cancel as cancel_mod
from brain import provider as _provider   # the ONE provider registry (stdlib-only)
from .prompt import (DEEP_PLAN_SYSTEM, DEEP_LEAD_SYSTEM, DEEP_EXTRACT_SYSTEM, DEEP_SYNTH_SYSTEM,
                     FACTCHECK_SYSTEM, today_line, route_hint)


# ── planning (decision model): sub-questions + dynamic effort ─────────────────────────────────
def _plan(spec, query, context=""):
    """Decompose into focused sub-questions and judge EFFORT. DECONTEXTUALIZES the question against the
    conversation so a follow-up ('more of this person's posts') becomes sub-questions that NAME the
    real subject — not generic research on the topic word. Returns (subquestions, agent_count, complexity)."""
    ctx = ""
    if context:
        ctx = ("CONVERSATION SO FAR (use it to RESOLVE every pronoun/referent in the research question "
               "to the explicit subject; every sub-question must NAME that subject, never a bare "
               "pronoun or just the topic word):\n" + context + "\n\n")
    user = (ctx + f"Research question:\n{query}\n\nBreak it into up to {config.DEEP_TRACKS} focused, "
            f"non-overlapping sub-questions (each NAMING the resolved subject), and judge the effort. JSON only.")
    subs, agent_count, complexity = [], 0, "complex"
    try:
        text = providers.complete_text(spec, [{"role": "system", "content": DEEP_PLAN_SYSTEM},
                                              {"role": "user", "content": user}], effort="medium")
        m = re.search(r"\{.*\}", text or "", re.S)
        data = json.loads(m.group(0)) if m else {}
        subs = [str(s).strip() for s in (data.get("subquestions") or []) if str(s).strip()]
        complexity = str(data.get("complexity") or "complex").lower()
        try:
            agent_count = int(data.get("agent_count") or 0)
        except Exception:
            agent_count = 0
    except Exception:
        subs = []
    if not subs:                                       # robust fallback — never block on a bad plan
        subs = [query,
                f"{query} — latest 2026 developments and current status",
                f"{query} — key facts, numbers and data",
                f"{query} — expert analysis, research and different perspectives"]
        complexity = "complex"
    seen, out = set(), []
    for s in subs:
        k = s.lower()
        if k not in seen:
            seen.add(k); out.append(s)
        if len(out) >= config.DEEP_TRACKS:
            break
    if agent_count <= 0:
        agent_count = len(out)
    agent_count = max(1, min(agent_count, len(out)))
    return out, agent_count, complexity


# ── compress one agent's reads → cited findings (worker model) ────────────────────────────────
def _extract(spec, sub, dossier_text):
    context = (dossier_text or "")[:24000]
    if not context.strip():
        return "No usable sources were found for this angle."
    user = (f"{today_line()}\n\nSub-question: {sub}\n\nSources:\n{context}\n\nExtract the findings that "
            f"answer the sub-question, with inline [source title](url) citations. If the sources contain "
            f"a schedule, list, table, dates, scores, or prices, REPRODUCE the actual rows/entries — do "
            f"NOT summarize concrete data away. Otherwise keep it concise.")
    try:
        out = providers.complete_text(spec, [{"role": "system", "content": DEEP_EXTRACT_SYSTEM},
                                             {"role": "user", "content": user}])
        return out or "No clear findings could be extracted for this angle."
    except Exception as e:                             # noqa: BLE001 — one agent failing must not sink the run
        return f"(research for this angle failed: {str(e)[:100]})"


# ── one subagent (runs in its own thread) — now fully agentic via research_core ───────────────
def _research_track(i, sub, wspec, dspec, query, emit, sem, cancel, seen_urls, seen_queries, lock, trace):
    label = f"Agent {i + 1}"
    meta = {"track": i, "agent": label}
    g = research_core.gather(sub, [sub], wspec, dspec, emit, cancel, seen_urls, seen_queries, lock,
                             max_rounds=config.DEEP_SUBAGENT_ROUNDS, target_reads=config.DEEP_READ_PER_TRACK,
                             label=f"{label} · ", step_meta=meta)
    trace.append(("reads", g.get("read_count", 0)))
    if cancel.is_set():
        return {"sub": sub, "findings": "(stopped)", "sources": g["sources"][:8], "read": g.get("read_count", 0)}
    context = "\n\n".join(g["dossier"])[:24000]
    with sem:   # throttle concurrent worker calls (free-tier safe); the pool's per-key wait IS the pause
        findings = _extract(wspec, sub, context)
    preview = re.sub(r"\s+", " ", findings).strip()
    emit({"type": "step", "step": {"kind": "deep_finding", "title": f"{label} · findings", "sub": sub,
                                   "detail": preview[:280] + ("…" if len(preview) > 280 else ""),
                                   "findings": findings, "track": i, "agent": label}})
    return {"sub": sub, "findings": findings, "sources": g["sources"][:8], "read": g.get("read_count", 0)}


# ── one parallel wave (keeps the proven Queue+Thread+SENT merge) ──────────────────────────────
def _run_wave(objectives, wspec, dspec, query, cancel, seen_urls, seen_queries, lock, sem, trace, out_results):
    """Fan out one wave of subagents (one per objective), YIELD their merged live events, and append
    each objective's result dict to out_results."""
    q = Queue()
    SENT = object()
    results = [None] * len(objectives)

    def worker(idx, sub):
        try:
            results[idx] = _research_track(idx, sub, wspec, dspec, query, q.put, sem, cancel,
                                           seen_urls, seen_queries, lock, trace)
        except Exception as e:                         # noqa: BLE001
            results[idx] = {"sub": sub, "findings": f"(failed: {str(e)[:100]})", "sources": [], "read": 0}
            q.put({"type": "step", "step": {"kind": "deep_finding", "title": f"Agent {idx + 1} · error",
                                            "agent": f"Agent {idx + 1}", "sub": sub,
                                            "detail": str(e)[:140], "track": idx, "error": True}})
        finally:
            q.put(SENT)

    threads = [Thread(target=worker, args=(i, s), daemon=True) for i, s in enumerate(objectives)]
    for t in threads:
        t.start()
    done = 0
    deadline = time.time() + max(len(threads) * config.DEEP_TRACK_TIMEOUT * 0.5, config.DEEP_TRACK_TIMEOUT) + 60
    while done < len(threads):
        if cancel.is_set():
            break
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
    for t in threads:
        t.join(timeout=5)
    while True:                                         # final-drain so no queued event is lost
        try:
            ev = q.get_nowait()
        except Empty:
            break
        if ev is not SENT:
            yield ev
    out_results.extend([r for r in results if r is not None])


# ── LEAD review (decision model): gap detection + sufficiency ─────────────────────────────────
def _lead_review(dspec, query, ledger, urls_read, wave):
    block = "\n\n".join(f"[{i + 1}] {r['sub']}\n{r.get('findings', '')}" for i, r in enumerate(ledger))[:30000]
    user = (f"{today_line()}\n\nQUESTION: {query}\n\nFINDINGS SO FAR (after wave {wave + 1}, "
            f"{urls_read} pages read):\n{block}\n\nReturn the JSON.")
    try:
        out = providers.complete_text(dspec, [{"role": "system", "content": DEEP_LEAD_SYSTEM},
                                              {"role": "user", "content": user}], effort="medium")
        m = re.search(r"\{.*\}", out or "", re.S)
        d = json.loads(m.group(0)) if m else {}
        return {"sufficient": bool(d.get("sufficient", True)),
                "confidence": float(d.get("confidence") or 0.0),
                "gaps": [str(x).strip() for x in (d.get("gaps") or []) if str(x).strip()][:6],
                "followup": [str(x).strip() for x in (d.get("followup") or []) if str(x).strip()][:config.DEEP_TRACKS],
                "reason": str(d.get("reason") or "")[:200]}
    except Exception:                                  # noqa: BLE001 — a failed review → finalize, don't loop
        return {"sufficient": True, "confidence": 1.0, "gaps": [], "followup": [], "reason": "review unavailable"}


# ── synthesis + sources + factcheck ──────────────────────────────────────────────────────────
def _collect_sources(results, limit=30):
    seen, out = set(), []
    for r in results:
        for s in (r or {}).get("sources", []):
            u = s.get("url")
            if u and u not in seen:
                seen.add(u); out.append(s)
                if len(out) >= limit:
                    return out
    return out


def _synthesize_stream(spec, query, results, sources, cancel):
    brief = [f"## {r['sub']}\n{r['findings']}" for r in results if r and r.get("findings")]
    block = "\n\n".join(brief)[:48000]
    # Inline [n] citations stay in the body; only the appended end-of-answer Sources LIST is dropped
    # (gated on ANSWER_SOURCES below) — the UI sources widget already lists every source.
    srcblock = "\n".join(f"[{i + 1}] {s.get('title', '') or s.get('domain', '')} — {s['url']}"
                         for i, s in enumerate(sources))
    cite = (f"\n\nNUMBERED SOURCES (cite claims inline using these numbers as [n]):\n{srcblock}\n\n"
            f"Write the final comprehensive report now. Cite EVERY factual claim inline as [n]. Do NOT "
            f"write your own Sources list at the end — the sources are shown to the user separately in the UI.")
    user = (f"{today_line()}\n\nOriginal question:\n{query}\n\nFindings from {len(brief)} parallel "
            f"research agents:\n\n{block}{cite}")
    messages = [{"role": "system", "content": DEEP_SYNTH_SYSTEM}, {"role": "user", "content": user}]
    prov = (spec or {}).get("provider")
    if prov == "gemini":
        contents, system = providers.to_gemini(messages)
        gen = providers.stream_turn_gemini(spec, contents, system, tools=None, mode="NONE")
    elif prov == "mistral":
        gen = providers.stream_turn_mistral(spec, messages, tools=None, tool_choice="none")
    elif _provider.is_primary(prov):   # the DEFAULT chat model — else it hits NVIDIA → 404 → no report
        gen = providers.stream_turn_primary(spec, messages, tools=None, tool_choice="none", light=True)
    else:
        gen = providers.stream_turn_nvidia(spec, messages, tools=None, tool_choice="none")
    for kind, data in gen:
        if cancel.is_set():
            break
        if kind == "reasoning":
            yield {"type": "reasoning", "delta": data}
        elif kind == "content":
            yield {"type": "content", "delta": data}


def _fallback_report(query, results):
    parts = [f"Here's what the research agents gathered on **{query}**:\n"]
    any_f = False
    for r in results:
        f = (r or {}).get("findings", "")
        if f and "No usable" not in f and not f.startswith("("):
            any_f = True
            parts.append(f"\n**{r['sub']}**\n{f}")
    if not any_f:
        return ("I ran the research but couldn't gather reliable web results for this — the search "
                "returned little usable material. I won't guess; try rephrasing or a narrower question.")
    return "\n".join(parts)


def _factcheck_yield(wspec, query, findings_block, report):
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
    except Exception:                                  # noqa: BLE001
        issues = []
    if issues:
        yield {"type": "step", "step": {"kind": "web_factcheck", "title": "Fact-check",
                                        "detail": "; ".join(issues), "issues": issues}}
        note = ("\n\n> ⚠️ **Fact-check:** double-check these (not fully supported by the sources): "
                + "; ".join(issues))
        for i in range(0, len(note), 24):
            yield {"type": "content", "delta": note[i:i + 24]}


# ── public entry ──────────────────────────────────────────────────────────────────────────────
def stream_deep_research(spec, msgs, last_user, thread_id=None, cancel=None):
    """Iterative LEAD-supervised deep research for one chat turn. Yields SSE-shaped event dicts; ends
    with {type:'done'}. On a trivial question yields {type:'route_single'} so the caller falls back to
    single-pass search. Cancelable via the shared `cancel` Event (STOP button / disconnect)."""
    query = (last_user or "").strip()
    trace = []
    if cancel is None:
        cancel = cancel_mod.register(thread_id)
    wspec = providers.worker_spec() if config.use_worker() else spec     # mistral pool: per-agent extract
    dspec = providers.decision_spec()                                    # gpt-oss: plan + every lead review

    context = agent._convo_context(msgs)                                 # resolve 'this/his/those' → real subject
    # PLANNING happens BEFORE the research — emit it as route_thought so the UI renders it ABOVE the
    # Deep-research box (the timeline reads: plan → research box → synthesis reasoning), not below it.
    yield {"type": "route_thought", "delta": "Planning the research — breaking this into focused angles…\n"}
    subs, agent_count, complexity = _plan(dspec, query, context)
    yield {"type": "step", "step": {"kind": "deep_plan", "title": f"Research plan · {len(subs)} angles",
                                    "query": query, "subquestions": subs, "complexity": complexity}}
    # MODE GATE — a trivial question doesn't need a research team; hand back to single-pass search.
    if complexity == "simple" or agent_count <= 1:
        yield {"type": "route_single"}
        return

    seen_urls, seen_queries, lock = set(), set(), Lock()
    sem = BoundedSemaphore(max(1, config.DEEP_LLM_CONCURRENCY))
    ledger = []
    objectives = subs[:agent_count]
    t0 = time.time()
    total_reads = 0

    for wave in range(config.DEEP_MAX_WAVES):
        if cancel.is_set() or (time.time() - t0) > config.DEEP_BUDGET_SEC:
            break
        if wave > 0:
            yield {"type": "step", "step": {"kind": "deep_round", "title": f"Research wave {wave + 1}",
                                            "detail": "Filling the gaps: " + "; ".join(objectives)[:200],
                                            "round": wave + 1, "next_queries": objectives}}
        wave_results = []
        yield from _run_wave(objectives, wspec, dspec, query, cancel, seen_urls, seen_queries, lock,
                             sem, trace, wave_results)
        ledger.extend(wave_results)
        reads_now = sum(r.get("read", 0) for r in wave_results)
        total_reads += reads_now
        if (cancel.is_set() or wave >= config.DEEP_MAX_WAVES - 1
                or (time.time() - t0) > config.DEEP_BUDGET_SEC - 20):
            break
        if reads_now < config.DEEP_MIN_NEW:            # no-progress guard — stop regardless of the LLM
            break
        review = _lead_review(dspec, query, ledger, len(seen_urls), wave)
        yield {"type": "step", "step": {"kind": "deep_reflect", "title": f"Lead review · wave {wave + 1}",
                                        "detail": review["reason"] or ("sufficient" if review["sufficient"] else "; ".join(review["gaps"])[:180]),
                                        "sufficient": review["sufficient"], "confidence": review["confidence"],
                                        "gaps": review["gaps"]}}
        if (review["sufficient"] or review["confidence"] >= config.DEEP_STOP_CONF
                or not review["followup"]):
            break
        nxt = [o for o in review["followup"] if re.sub(r"\s+", " ", o.lower()) not in seen_queries]
        objectives = nxt[:agent_count] or review["followup"][:agent_count]

    if not cancel.is_set():
        yield {"type": "reasoning", "delta": "\nSynthesizing every agent's findings into one cited report…\n"}
    sources = _collect_sources([r for r in ledger if r])
    report_parts = []
    got = False
    if not cancel.is_set():
        try:
            for ev in _synthesize_stream(spec, query, [r for r in ledger if r], sources, cancel):
                if ev.get("type") == "content" and ev.get("delta"):
                    got = True
                    report_parts.append(ev["delta"])
                yield ev
        except Exception as e:                         # noqa: BLE001
            print("[webtool deep] synthesis failed:", str(e)[:160], flush=True)
    if not got:
        report = (_fallback_report(query, ledger) if not cancel.is_set()
                  else "(stopped — partial findings only)")
        report_parts.append(report)
        for i in range(0, len(report), 24):
            yield {"type": "content", "delta": report[i:i + 24]}

    if cancel.is_set():
        note = f"\n\n_(stopped early — {len(ledger)} angles, {len(seen_urls)} sources gathered)_"
        for i in range(0, len(note), 24):
            yield {"type": "content", "delta": note[i:i + 24]}
    else:
        findings_block = "\n\n".join(f"{r['sub']}: {r['findings']}" for r in ledger if r and r.get("findings"))
        for ev in _factcheck_yield(wspec, query, findings_block, "".join(report_parts)):
            yield ev
        if sources and config.ANSWER_SOURCES:   # default OFF — the UI sources widget already lists them
            foot = ["\n\n## Sources"]
            for i, s in enumerate(sources, 1):
                label = s.get("title") or s.get("domain") or s["url"]
                foot.append(f"{i}. [{label}]({s['url']})")
            footer = "\n".join(foot)
            for i in range(0, len(footer), 24):
                yield {"type": "content", "delta": footer[i:i + 24]}

    _trace_deep(query, spec, subs, trace, total_reads)
    cancel_mod.clear(thread_id)
    yield {"type": "done"}


def _trace_deep(query, spec, subs, trace, reads):
    hint = route_hint(query or "")
    qd = (query or "").strip().replace("\n", " ")
    if len(qd) > 80:
        qd = qd[:80] + "…"
    print(f"[webtool DEEP] model={(spec or {}).get('id', '?')} agents={len(subs)} reads={reads} "
          f"lean={hint['lean']} q={qd!r}", flush=True)
