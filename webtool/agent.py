"""The web-research agent loop: the user-picked model gets the web tools and DECIDES when to
search/read; we run the tools, stream a Claude-style timeline (query run → sources seen → site
read, each with a favicon), and let the model synthesize a cited answer. Mirrors the deep
investigation's decompose→gather→synthesize shape, but over the web instead of the graph.

Entry point: `stream_web_chat(spec, msgs, last_user, thread_id=None)` — a generator of SSE-shaped
event dicts ({type:'reasoning'|'content'|'step'|'done'|'error', ...}). Model-agnostic: NVIDIA
(gpt-oss/kimi/glm) and Gemini both supported through `providers`. Provider-agnostic by design —
swap the model, the tool stays identical.

Robustness: some models (esp. gpt-oss) sometimes emit a tool call as plain CONTENT (a bare
`{"url": …}` / `{"query": …}`). We BUFFER any answer that begins with `{`, SALVAGE it into a real
tool call, and ALWAYS finish with a clean prose answer — so a raw JSON blob never reaches the user.
"""
import json
import re
import time

from . import config, providers, search
from .prompt import (WEB_SYSTEM, FRAME_SYSTEM, SYNTH_DATA_INSTRUCTION, FACTCHECK_SYSTEM,
                     today_line, route_hint)


# ── conversation helpers ────────────────────────────────────────────────────────────────────
def _augment_system(msgs):
    """Append the web-tool instructions to the system message (or add one)."""
    out = [dict(m) for m in (msgs or [])]
    for m in out:
        if m.get("role") == "system":
            m["content"] = (m.get("content") or "") + WEB_SYSTEM
            return out
    return [{"role": "system", "content": WEB_SYSTEM.strip()}] + out


def _to_gemini(msgs):
    return providers.to_gemini(msgs)


def _parse_args(raw):
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw or "{}")
    except Exception:
        return {}


# ── leaked-tool-call salvage (the fix for the raw-JSON-answer bug) ───────────────────────────
def _is_jsonish(text):
    """True if `text` is JUST a JSON value (a leaked tool call), not real prose."""
    t = (text or "").strip()
    if not (t.startswith("{") or t.startswith("[")):
        return False
    try:
        json.loads(t)
        return True
    except Exception:
        return bool(re.match(r"^\{.*\}$", t, re.S)) and len(t) < 600


def _salvage_leaked(text):
    """A model sometimes prints a tool call as content. Turn that bare JSON back into a real
    tool call so we execute it instead of showing it. Returns [call] or None."""
    t = (text or "").strip()
    if not (t.startswith("{") and t.endswith("}")):
        return None
    try:
        obj = json.loads(t)
    except Exception:
        m = re.search(r"\{.*\}", t, re.S)
        if not m:
            return None
        try:
            obj = json.loads(m.group(0))
        except Exception:
            return None
    if not isinstance(obj, dict):
        return None
    if isinstance(obj.get("url"), str):
        return [{"id": "salv_r", "name": "read_page", "arguments": json.dumps({"url": obj["url"]})}]
    if isinstance(obj.get("query"), str):
        args = {"query": obj["query"]}
        if obj.get("time_range") in ("day", "week", "month", "year"):
            args["time_range"] = obj["time_range"]
        return [{"id": "salv_s", "name": "web_search", "arguments": json.dumps(args)}]
    name = obj.get("name") or obj.get("tool") or obj.get("function")
    if name in ("web_search", "read_page"):
        a = obj.get("arguments") or obj.get("args") or obj.get("input") or obj.get("parameters") or {}
        if isinstance(a, str):
            try:
                a = json.loads(a)
            except Exception:
                a = {}
        return [{"id": "salv_n", "name": name, "arguments": json.dumps(a if isinstance(a, dict) else {})}]
    return None


def _emit_answer(text):
    """Stream a buffered answer out in small chunks so the frontend still types it out."""
    text = text or ""
    for i in range(0, len(text), 24):
        yield {"type": "content", "delta": text[i:i + 24]}


_SYNTH_NUDGE = (
    "Now write the FINAL answer for me: clear, comprehensive prose (use short sections or bullets "
    "if helpful) that DIRECTLY answers my question using what you found. Cite every web fact inline "
    "as [source title](https://url). If sources conflicted or were thin, say so and state your "
    "confidence. Do NOT output JSON and do NOT describe tool calls — just the answer.")


# ── tool result formatting (what the model sees) ──────────────────────────────────────────────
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


# ── execute one tool call, yielding its timeline step(s), returning the model-facing result ────
def _exec_tool(name, args, trace):
    """Generator: yields step events; the FINAL yield is ('__result__', result_string)."""
    if name == "web_search":
        q = (args.get("query") or "").strip()
        tr = args.get("time_range") if args.get("time_range") in ("day", "week", "month", "year") else None
        # web_query and web_sources share ONE title (per query) so the frontend's upsert-by-title
        # updates the SAME row from "searching…" to "found N sources" — the live Claude-style feel.
        key = f"Web search · {q[:64]}"
        yield {"type": "step", "step": {"kind": "web_query", "title": key,
                                        "detail": q, "query": q, "time_range": tr}}
        res = search.web_search(q, args.get("max_results"), tr)
        trace.append(("search", f"{q!r}->{res.get('count', 0)}"))
        yield {"type": "step", "step": {
            "kind": "web_sources", "title": key, "query": q, "count": res.get("count", 0),
            "sources": res.get("results", []), "error": res.get("error")}}
        yield ("__result__", _fmt_search(res))
        return
    if name == "read_page":
        url = (args.get("url") or "").strip()
        res = search.read_page(url)
        trace.append(("read", f"{res.get('domain', url)}->{'ok' if res.get('ok') else res.get('error')}"))
        yield {"type": "step", "step": {
            "kind": "web_read", "title": f"Reading {res.get('domain') or 'page'}",
            "detail": res.get("title") or url, "url": url, "domain": res.get("domain", ""),
            "favicon": res.get("favicon", ""), "read": bool(res.get("ok")), "error": res.get("error")}}
        yield ("__result__", _fmt_read(res))
        return
    yield ("__result__", f"Unknown tool {name!r}. Available: {providers.tool_names()}.")


# ── single-tier loop: the SELECTED model does the whole tool loop (used when the worker is off) ──
def _run_single(spec, msgs, trace):
    provider = (spec or {}).get("provider", "nvidia")
    if provider == "gemini":
        contents, system = _to_gemini(msgs)
        st = {"contents": contents, "system": system}
        gtools = providers.gemini_tools()

        def stream(tc):
            return providers.stream_turn_gemini(spec, st["contents"], st["system"], tools=gtools,
                                                mode=("NONE" if tc == "none" else "AUTO"))

        def record(calls, results):
            st["contents"].append({"role": "model", "parts": [
                {"functionCall": {"name": c["name"], "args": _parse_args(c["arguments"])}} for c in calls]})
            st["contents"].append({"role": "user", "parts": [
                {"functionResponse": {"name": c["name"], "response": {"result": r}}}
                for c, r in zip(calls, results)]})

        def nudge(text):
            st["contents"].append({"role": "user", "parts": [{"text": text}]})
    else:
        messages = list(msgs)
        ntools = providers.nvidia_tools()

        def stream(tc):
            return providers.stream_turn_nvidia(spec, messages, tools=ntools, tool_choice=tc)

        def record(calls, results):
            messages.append({"role": "assistant", "content": "", "tool_calls": [
                {"id": c["id"], "type": "function",
                 "function": {"name": c["name"], "arguments": c["arguments"]}} for c in calls]})
            for c, r in zip(calls, results):
                messages.append({"role": "tool", "tool_call_id": c["id"], "content": r})

        def nudge(text):
            messages.append({"role": "user", "content": text})

    for _turn in range(config.MAX_TURNS):
        calls, live, buf, first, suspect = None, [], [], None, False
        for kind, data in stream("auto"):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                if first is None and data.strip():
                    first = data.lstrip()[0]
                    suspect = (first == "{")     # a leaked tool call begins with '{'
                if suspect:
                    buf.append(data)             # BUFFER — don't show suspect JSON live
                else:
                    live.append(data)
                    yield {"type": "content", "delta": data}   # stream real prose live
            elif kind == "tool_calls":
                calls = data
        buffered, streamed = "".join(buf).strip(), "".join(live).strip()
        if not calls and suspect and buffered:
            calls = _salvage_leaked(buffered)    # turn a leaked-JSON "answer" back into a tool call
        if calls:
            results = []
            for c in calls:
                res = ""
                for ev in _exec_tool(c["name"], _parse_args(c["arguments"]), trace):
                    if isinstance(ev, tuple) and ev[0] == "__result__":
                        res = ev[1]
                    else:
                        yield ev
                results.append(res)
                time.sleep(config.BURST_SLEEP)
            record(calls, results)
            continue
        final = streamed or buffered
        if final and not _is_jsonish(final):
            if suspect:                          # buffered prose was never streamed → emit now
                yield from _emit_answer(final)
            return
        break                                    # empty / leaked-JSON → guaranteed synthesis below

    # GUARANTEE a clean prose answer. Apply the SAME leaked-JSON guard here, and RETRY once if the
    # model returns EMPTY (reasoning ate the budget) — low reasoning_effort makes attempt 1 reliable.
    nudge(_SYNTH_NUDGE)
    answered = False
    for _attempt in range(2):
        sbuf, slive, sfirst, ssus = [], [], None, False
        for kind, data in stream("none"):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                if sfirst is None and data.strip():
                    sfirst = data.lstrip()[0]
                    ssus = (sfirst == "{")
                if ssus:
                    sbuf.append(data)
                else:
                    slive.append(data)
                    yield {"type": "content", "delta": data}
        if "".join(slive).strip():
            answered = True
            break                                    # streamed real prose live
        buffered = "".join(sbuf).strip()
        if buffered and not _is_jsonish(buffered):
            yield from _emit_answer(buffered)
            answered = True
            break                                    # buffered prose (started with '{' but isn't JSON)
        nudge("Write the answer now in plain prose — be direct and use the data you already gathered. No JSON.")
    if not answered:
        yield from _emit_answer("Here's what I found from the sources below — I couldn't fully compose "
                                "it into a summary, but the key sources are listed.")


# ── provider-aware streaming for a tool-free ANSWER turn (the selected model) ───────────────────
def _synth_stream(spec, messages):
    prov = (spec or {}).get("provider")
    if prov == "gemini":
        contents, system = _to_gemini(messages)
        return providers.stream_turn_gemini(spec, contents, system, tools=None, mode="NONE")
    if prov == "mistral":
        return providers.stream_turn_mistral(spec, messages, tools=None, tool_choice="none")
    return providers.stream_turn_nvidia(spec, messages, tools=None, tool_choice="none")


def _stream_answer(spec, messages):
    """Stream a final prose answer from the SELECTED model (no tools). Buffers suspect-{…} output,
    retries once if empty, never lets raw JSON through."""
    msgs = [dict(m) for m in messages]
    answered = False
    for _attempt in range(2):
        sbuf, slive, sfirst, ssus = [], [], None, False
        for kind, data in _synth_stream(spec, msgs):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                if sfirst is None and data.strip():
                    sfirst = data.lstrip()[0]
                    ssus = (sfirst == "{")
                if ssus:
                    sbuf.append(data)
                else:
                    slive.append(data)
                    yield {"type": "content", "delta": data}
        if "".join(slive).strip():
            answered = True
            break
        buffered = "".join(sbuf).strip()
        if buffered and not _is_jsonish(buffered):
            yield from _emit_answer(buffered)
            answered = True
            break
        msgs.append({"role": "user", "content": "Write the answer now in plain prose — be direct, "
                                                "use the data, cite sources, no JSON."})
    if not answered:
        yield from _emit_answer("Here's what I found from the sources below — I couldn't fully compose "
                                "it into a summary, but the key sources are listed.")


# ── two-tier: the WORKER (mistral) gathers evidence, the SELECTED model writes the answer ────────
# Questions ABOUT the assistant (its capabilities/tools) or explicit "don't search" instructions must
# NEVER trigger a web search — answer them directly. (NOT a request to search FOR something.)
_NO_SEARCH_RX = re.compile(
    r"\b(don'?t|do\s+not|dont)\s+(run|search|google|browse|do\s+(a\s+)?(web\s*)?search|actually\s+(run|search))\b"
    r"|\bjust\s+tell\b"
    r"|\bwhat\s+can\s+(you|u)\s+do\b|\bwho\s+are\s+(you|u)\b|\bwhat\s+are\s+(you|u)r\s+(capabilit|abilit|tool|feature)"
    r"|\b(do|does)\s+(you|u)\s+have\b[^?]{0,40}\b(abilit\w*|capab\w*|access|feature|web\s*search|tool)"
    r"|\bare\s+(you|u)\s+(able|capable)\b",
    re.I)


def _frame_search_queries(wspec, query):
    """ONE mistral call: decide whether a web search is needed + frame 1-3 focused queries.
    Returns [] for greetings / own-data / capability-meta / 'don't search' (no search), else the
    query list. Deterministic JSON — NO multi-turn tool-calling (mistral-small narrates tool calls as
    text, which breaks a tool loop)."""
    if _NO_SEARCH_RX.search(query or ""):
        return []                                           # meta/capability/self or explicit "don't search"
    try:
        out = providers.complete_text(wspec, [{"role": "system", "content": FRAME_SYSTEM},
                                              {"role": "user", "content": today_line() + "\n\n" + query}])
        m = re.search(r"\{.*\}", out or "", re.S)
        data = json.loads(m.group(0)) if m else {}
        qs = [str(q).strip() for q in (data.get("queries") or []) if str(q).strip()]
        return qs[:config.REGULAR_MAX_QUERIES]
    except Exception:                                       # noqa: BLE001 — on a worker error, search the raw query
        return [query] if len((query or "").split()) >= 3 else []


def _pick_read(sources, k):
    """Top-k unique-domain sources to read in full (data-richest authoritative pages first)."""
    seen_dom, seen_url, out = set(), set(), []
    for s in sources:
        u, d = s.get("url"), s.get("domain") or s.get("url")
        if not u or u in seen_url or d in seen_dom:
            continue
        seen_url.add(u); seen_dom.add(d); out.append(s)
        if len(out) >= k:
            break
    return out


def _gather(wspec, msgs, trace, dossier):
    """DETERMINISTIC gather: mistral frames the queries (one call), then we search + read the
    authoritative pages, appending search results + full page texts to `dossier`. Yields the live
    timeline (query → sources → reads). Empty dossier = no web search was needed."""
    query = next((m["content"] for m in reversed(msgs) if m.get("role") == "user"), "")
    queries = _frame_search_queries(wspec, query)
    if not queries:
        return                                              # greeting / own-data → no search
    all_sources = []
    for q in queries:
        key = f"Web search · {q[:64]}"
        yield {"type": "step", "step": {"kind": "web_query", "title": key, "detail": q, "query": q}}
        res = search.web_search(q, config.MAX_RESULTS)
        trace.append(("search", f"{q[:40]!r}->{res.get('count', 0)}"))
        yield {"type": "step", "step": {"kind": "web_sources", "title": key, "query": q,
                                        "count": res.get("count", 0), "sources": res.get("results", []),
                                        "error": res.get("error")}}
        all_sources += res.get("results", [])
        dossier.append(_fmt_search(res))
    for src in _pick_read(all_sources, config.REGULAR_READ_N):    # read the real pages for grounded data
        yield {"type": "step", "step": {"kind": "web_read", "title": f"Reading {src.get('domain') or 'page'}",
                                        "detail": src.get("title", ""), "url": src["url"],
                                        "domain": src.get("domain", ""), "favicon": src.get("favicon", "")}}
        try:
            pg = search.read_page(src["url"])
        except Exception as e:                          # read_page is meant to never raise, but a single
            pg = {"ok": False, "error": f"{type(e).__name__}: {str(e)[:100]}"}  # page must NEVER break the search
        if pg.get("ok"):
            trace.append(("read", f"{src.get('domain', '')}({pg.get('via', '')})"))
            dossier.append(f"PAGE {pg['url']} ({pg.get('title', '')}):\n{pg.get('text', '')}")
        else:
            trace.append(("read-fail", src.get("domain", "")))
            dossier.append(f"PAGE {src['url']} ({src.get('title', '')}): COULD NOT BE READ — "
                           f"{pg.get('error')}. Only this source's search snippet is available: "
                           f"{src.get('snippet', '')}")


def _synth_messages(msgs, dossier):
    """Base conversation with the gathered evidence + answer rules appended to the user's question."""
    data = ("\n\n---\n\n".join(dossier))[:config.DOSSIER_MAX_CHARS]
    out = [dict(m) for m in (msgs or [])]
    for m in reversed(out):
        if m.get("role") == "user":
            m["content"] = (m["content"] + "\n\n" + today_line() + "\n\n"
                            + SYNTH_DATA_INSTRUCTION + "\n\n" + data)
            break
    return out


def _factcheck(wspec, query, dossier, answer):
    """Verify the drafted answer against the gathered sources (worker call). Returns a short list of
    issues (unsupported claims + overcautious hedges contradicted by the sources); [] if clean."""
    if not (config.FACTCHECK and answer.strip() and dossier):
        return []
    data = ("\n\n---\n\n".join(dossier))[:config.DOSSIER_MAX_CHARS]
    user = (f"{today_line()}\n\nQUESTION: {query}\n\nSOURCES:\n{data}\n\nANSWER:\n{answer[:6000]}\n\n"
            "Return the JSON.")
    try:
        out = providers.complete_text(wspec, [{"role": "system", "content": FACTCHECK_SYSTEM},
                                              {"role": "user", "content": user}])
        m = re.search(r"\{.*\}", out or "", re.S)
        d = json.loads(m.group(0)) if m else {}
        issues = [str(x).strip() for x in (d.get("unsupported") or []) if str(x).strip()]
        issues += [str(x).strip() for x in (d.get("overcautious") or []) if str(x).strip()]
        return issues[:5]
    except Exception:                                       # noqa: BLE001
        return []


def _run_two_tier(spec, msgs, trace):
    wspec = providers.worker_spec()
    dossier = []
    yield from _gather(wspec, msgs, trace, dossier)
    if not dossier:                                # nothing to search (greeting / own-data) → answer normally
        yield from _stream_answer(spec, msgs)
        return
    # SELECTED model synthesizes from the gathered evidence. A slow model (e.g. heavy-thinking
    # minimax) can read-time-out its synthesis stream AFTER the gather already succeeded — that used
    # to crash the whole web turn (it looked like it "stopped" at the last page read). Now: if the
    # selected model errors BEFORE producing any answer text, retry synthesis on the FAST WORKER model
    # over the SAME evidence, so the web answer still lands and the search is never broken.
    synth_msgs = _synth_messages(msgs, dossier)
    answer_parts = []
    try:
        for ev in _stream_answer(spec, synth_msgs):
            if ev.get("type") == "content" and ev.get("delta"):
                answer_parts.append(ev["delta"])
            yield ev
    except Exception as e:                                       # noqa: BLE001 — selected model died mid-synthesis
        if answer_parts:                                        # already streamed some answer → keep it, note the cut
            yield {"type": "content", "delta": f"\n\n_(synthesis was cut short: {str(e)[:120]})_"}
        else:                                                   # nothing yet → fall back to the fast worker model
            trace.append(("synth-fallback", type(e).__name__))
            for ev in _stream_answer(wspec, synth_msgs):
                if ev.get("type") == "content" and ev.get("delta"):
                    answer_parts.append(ev["delta"])
                yield ev
    # FACT-CHECK the drafted answer against the gathered sources (worker); flag anything unsupported
    query = next((m["content"] for m in reversed(msgs) if m.get("role") == "user"), "")
    issues = _factcheck(wspec, query, dossier, "".join(answer_parts))
    if issues:
        trace.append(("factcheck", f"{len(issues)} flagged"))
        yield {"type": "step", "step": {"kind": "web_factcheck", "title": "Fact-check",
                                        "detail": "; ".join(issues), "issues": issues}}
        yield from _emit_answer("\n\n> ⚠️ **Fact-check:** double-check these (not fully supported by "
                                "the gathered sources): " + "; ".join(issues))


def _run(spec, msgs, trace):
    """Worker tier (mistral gather → selected-model answer) when enabled; else the single-tier loop."""
    if config.use_worker():
        yield from _run_two_tier(spec, msgs, trace)
    else:
        yield from _run_single(spec, msgs, trace)


# ── public entry ──────────────────────────────────────────────────────────────────────────────
def stream_web_chat(spec, msgs, last_user, thread_id=None):
    """Run the web-research loop for one chat turn. Yields SSE-shaped event dicts; ends with
    {type:'done'}. If the model errors BEFORE producing any answer text, re-raises so the caller
    can fall back to a plain (non-web) stream — chat never breaks."""
    msgs2 = _augment_system(msgs)
    trace = []
    produced = False
    sources, seen = [], set()
    try:
        for ev in _run(spec, msgs2, trace):
            if ev.get("type") == "step":
                for s in (ev.get("step", {}).get("sources") or []):
                    u = s.get("url")
                    if u and u not in seen:
                        seen.add(u); sources.append(s)
            elif ev.get("type") == "content" and ev.get("delta"):
                produced = True
            yield ev
    except Exception as e:                                       # noqa: BLE001
        if produced:
            yield {"type": "content", "delta":
                   f"\n\n_(Web search was interrupted: {str(e)[:160]}. The above reflects what I gathered.)_"}
        else:
            _trace(last_user, spec, trace, err=str(e)[:160])
            raise
    # verifiable sources footer — only when we actually searched the web AND produced an answer
    if produced and sources:
        foot = ["\n\n**Sources**"]
        for i, s in enumerate(sources[:8], 1):
            foot.append(f"{i}. [{s.get('title') or s.get('domain') or s['url']}]({s['url']})")
        footer = "\n".join(foot)
        for i in range(0, len(footer), 24):
            yield {"type": "content", "delta": footer[i:i + 24]}
    _trace(last_user, spec, trace)
    yield {"type": "done"}


def _trace(last_user, spec, trace, err=None):
    """One inspectable log line per turn: the deciding signal + every web action taken."""
    hint = route_hint(last_user or "")
    q = (last_user or "").strip().replace("\n", " ")
    if len(q) > 90:
        q = q[:90] + "…"
    acts = "; ".join(f"{a}:{d}" for a, d in trace) or "none"
    suffix = f" ERROR={err}" if err else ""
    print(f"[webtool] model={(spec or {}).get('id', '?')} lean={hint['lean']} "
          f"signal={hint['signal']!r} q={q!r} actions=[{acts}]{suffix}", flush=True)
