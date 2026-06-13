"""The web-research agent loop: the user-picked model gets the web tools and DECIDES when to
search/read; we run the tools, stream a Claude-style timeline (query run → sources seen → site
read, each with a favicon), and let the model synthesize a cited answer. Mirrors the deep
investigation's decompose→gather→synthesize shape, but over the web instead of the graph.

Entry point: `stream_web_chat(spec, msgs, last_user, thread_id=None)` — a generator of SSE-shaped
event dicts ({type:'reasoning'|'content'|'step'|'done'|'error', ...}). Model-agnostic: NVIDIA
(gpt-oss/kimi/glm) and Gemini both supported through `providers`. Provider-agnostic by design —
swap the model, the tool stays identical.
"""
import json
import time

from . import config, providers, search
from .prompt import WEB_SYSTEM, route_hint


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
    """Split OpenAI-style msgs into (Gemini contents, system text)."""
    system, contents = [], []
    for m in msgs:
        role, text = m.get("role"), m.get("content") or ""
        if role == "system":
            if text:
                system.append(text)
        else:
            contents.append({"role": "model" if role == "assistant" else "user",
                             "parts": [{"text": text}]})
    return contents, "\n".join(system)


def _parse_args(raw):
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw or "{}")
    except Exception:
        return {}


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


# ── per-provider loops ────────────────────────────────────────────────────────────────────────
def _run_nvidia(spec, msgs, trace):
    messages = [dict(m) for m in msgs]
    tools = providers.nvidia_tools()
    for turn in range(config.MAX_TURNS):
        calls = None
        for kind, data in providers.stream_turn_nvidia(spec, messages, tools):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                yield {"type": "content", "delta": data}
            elif kind == "tool_calls":
                calls = data
            # 'stop' → final answer was streamed as content
        if not calls:
            return
        messages.append({"role": "assistant", "content": "", "tool_calls": [
            {"id": c["id"], "type": "function",
             "function": {"name": c["name"], "arguments": c["arguments"]}} for c in calls]})
        for c in calls:
            result = ""
            for ev in _exec_tool(c["name"], _parse_args(c["arguments"]), trace):
                if isinstance(ev, tuple) and ev[0] == "__result__":
                    result = ev[1]
                else:
                    yield ev
            messages.append({"role": "tool", "tool_call_id": c["id"], "content": result})
            time.sleep(config.BURST_SLEEP)
    # max turns hit → force a tool-free final answer
    for kind, data in providers.stream_turn_nvidia(spec, messages, tools, tool_choice="none"):
        if kind == "reasoning":
            yield {"type": "reasoning", "delta": data}
        elif kind == "content":
            yield {"type": "content", "delta": data}


def _run_gemini(spec, msgs, trace):
    contents, system = _to_gemini(msgs)
    tools = providers.gemini_tools()
    for turn in range(config.MAX_TURNS):
        calls = None
        for kind, data in providers.stream_turn_gemini(spec, contents, system, tools):
            if kind == "reasoning":
                yield {"type": "reasoning", "delta": data}
            elif kind == "content":
                yield {"type": "content", "delta": data}
            elif kind == "tool_calls":
                calls = data
        if not calls:
            return
        # the model's functionCall turn
        contents.append({"role": "model", "parts": [
            {"functionCall": {"name": c["name"], "args": _parse_args(c["arguments"])}} for c in calls]})
        resp_parts = []
        for c in calls:
            result = ""
            for ev in _exec_tool(c["name"], _parse_args(c["arguments"]), trace):
                if isinstance(ev, tuple) and ev[0] == "__result__":
                    result = ev[1]
                else:
                    yield ev
            # Gemini v1beta format (do NOT "simplify"): functionResponse.response MUST be a JSON
            # OBJECT (a bare string is rejected) and carry `name`; tool turns use role "user"
            # (v1beta Content.role accepts only "user"/"model" — no "function"/"tool" role).
            resp_parts.append({"functionResponse": {"name": c["name"], "response": {"result": result}}})
            time.sleep(config.BURST_SLEEP)
        contents.append({"role": "user", "parts": resp_parts})
    for kind, data in providers.stream_turn_gemini(spec, contents, system, tools, mode="NONE"):
        if kind == "reasoning":
            yield {"type": "reasoning", "delta": data}
        elif kind == "content":
            yield {"type": "content", "delta": data}


# ── public entry ──────────────────────────────────────────────────────────────────────────────
def stream_web_chat(spec, msgs, last_user, thread_id=None):
    """Run the web-research loop for one chat turn. Yields SSE-shaped event dicts; ends with
    {type:'done'}. If the model errors BEFORE producing any answer text, re-raises so the caller
    can fall back to a plain (non-web) stream — chat never breaks."""
    provider = (spec or {}).get("provider", "nvidia")
    msgs2 = _augment_system(msgs)
    trace = []
    produced = False
    try:
        gen = _run_gemini(spec, msgs2, trace) if provider == "gemini" else _run_nvidia(spec, msgs2, trace)
        for ev in gen:
            if ev.get("type") == "content" and ev.get("delta"):
                produced = True
            yield ev
    except Exception as e:                                       # noqa: BLE001
        if produced:
            yield {"type": "content", "delta":
                   f"\n\n_(Web search was interrupted: {str(e)[:160]}. The above reflects what I gathered.)_"}
        else:
            _trace(last_user, spec, trace, err=str(e)[:160])
            raise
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
