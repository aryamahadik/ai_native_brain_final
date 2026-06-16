"""The generic multi-step tool-calling agent loop.

This is `webtool/agent.py::_run_single` lifted VERBATIM in structure (the proven, provider-agnostic
ReAct loop with leaked-JSON salvage + a forced-synthesis fallback) with ONE change: the hardcoded
web-only `_exec_tool` if-ladder is replaced by a `registry` lookup. So the model can chain ANY
registered tools (web, KG, investigate, memory, …) in one turn, on the same OSS models.

Entry: `run(spec, msgs, tool_names=None, trace=None)` → a generator of SSE-shaped event dicts
({type:'reasoning'|'content'|'step'|'done'|'error', ...}), identical to what `stream_web_chat` yields
and what the frontend already renders.

Transport (NVIDIA/Mistral OpenAI-compatible + Gemini native) is reused from `webtool.providers`; the
tool schemas + handlers come from `agentloop.registry`. No webtool/server runtime path is modified.
"""
import json
import os
import re
import time

from webtool import providers
from . import registry

MAX_TURNS = int(os.environ.get("AGENTLOOP_MAX_TURNS", "8"))      # max tool-call rounds before forced synth
BURST_SLEEP = float(os.environ.get("AGENTLOOP_BURST_SLEEP", "0"))  # gap between back-to-back tool calls


# ── small local helpers (copied from webtool/agent.py so this package is self-contained) ──────
def _parse_args(raw):
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw or "{}")
    except Exception:                                            # noqa: BLE001
        return {}


def _is_jsonish(text):
    """True if `text` is JUST a JSON value (a leaked tool call), not real prose."""
    t = (text or "").strip()
    if not (t.startswith("{") or t.startswith("[")):
        return False
    try:
        json.loads(t)
        return True
    except Exception:                                            # noqa: BLE001
        return bool(re.match(r"^\{.*\}$", t, re.S)) and len(t) < 600


def _salvage_leaked(text):
    """A model sometimes prints a tool call as content. Turn that bare JSON back into a real tool call
    so we execute it instead of showing it. Registry-aware (any registered tool name). Returns [call]
    or None."""
    t = (text or "").strip()
    if not (t.startswith("{") and t.endswith("}")):
        return None
    try:
        obj = json.loads(t)
    except Exception:                                            # noqa: BLE001
        m = re.search(r"\{.*\}", t, re.S)
        if not m:
            return None
        try:
            obj = json.loads(m.group(0))
        except Exception:                                        # noqa: BLE001
            return None
    if not isinstance(obj, dict):
        return None
    name = obj.get("name") or obj.get("tool") or obj.get("function")
    if name and registry.has(name):
        a = obj.get("arguments") or obj.get("args") or obj.get("input") or obj.get("parameters") or {}
        if isinstance(a, str):
            try:
                a = json.loads(a)
            except Exception:                                    # noqa: BLE001
                a = {}
        return [{"id": "salv_n", "name": name, "arguments": json.dumps(a if isinstance(a, dict) else {})}]
    # bare {"url": …} / {"query": …} shorthand for the web tools, when registered
    if isinstance(obj.get("url"), str) and registry.has("read_page"):
        return [{"id": "salv_r", "name": "read_page", "arguments": json.dumps({"url": obj["url"]})}]
    if isinstance(obj.get("query"), str) and registry.has("web_search"):
        args = {"query": obj["query"]}
        if obj.get("time_range") in ("day", "week", "month", "year"):
            args["time_range"] = obj["time_range"]
        return [{"id": "salv_s", "name": "web_search", "arguments": json.dumps(args)}]
    return None


def _emit_answer(text):
    """Stream a buffered answer out in small chunks so the frontend still types it out."""
    text = text or ""
    for i in range(0, len(text), 24):
        yield {"type": "content", "delta": text[i:i + 24]}


_SYNTH_NUDGE = (
    "Now write the FINAL answer for me: clear, comprehensive prose that DIRECTLY answers my question "
    "using ONLY what the tools returned. Cite the specific numbers/sources the tools gave back; if the "
    "evidence was thin or conflicting, say so and state your confidence. Do NOT output JSON and do NOT "
    "describe tool calls — just the answer.")


def _exec(name, args, trace):
    """Execute one registered tool call, yielding its timeline step(s); the FINAL yield is
    ('__result__', result_string). Mirrors webtool/agent.py::_exec_tool but registry-driven."""
    h = registry.handler(name)
    if h is None:
        yield ("__result__", f"Unknown tool {name!r}. Available: {registry.names()}.")
        return
    try:
        yield from h(args, trace)
    except Exception as e:                                       # noqa: BLE001 — a tool error must not crash the loop
        yield ("__result__", f"{name} failed: {type(e).__name__}: {str(e)[:160]}")


# ── the loop (structure lifted from webtool/agent.py::_run_single) ─────────────────────────────
def run(spec, msgs, tool_names=None, trace=None, cancel_fn=None):
    """Generic agent loop. `spec` = a model spec ({provider,id,max_tokens,extra}); `msgs` = the
    OpenAI-style message list (system + conversation); `tool_names` = which registered tools to expose
    (None = all); `cancel_fn` = optional callable → True to stop (a STOP button). Yields SSE event
    dicts."""
    if trace is None:
        trace = []

    def _stop():
        try:
            return bool(cancel_fn and cancel_fn())
        except Exception:                                       # noqa: BLE001
            return False

    provider = (spec or {}).get("provider", "nvidia")

    if provider == "gemini":
        contents, system = providers.to_gemini(msgs)
        st = {"contents": contents, "system": system}
        gtools = registry.gemini_tools(tool_names)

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
        ntools = registry.nvidia_tools(tool_names)
        _turn_fn = providers.stream_turn_mistral if provider == "mistral" else providers.stream_turn_nvidia

        def stream(tc):
            return _turn_fn(spec, messages, tools=ntools, tool_choice=tc)

        def record(calls, results):
            messages.append({"role": "assistant", "content": "", "tool_calls": [
                {"id": c["id"], "type": "function",
                 "function": {"name": c["name"], "arguments": c["arguments"]}} for c in calls]})
            for c, r in zip(calls, results):
                messages.append({"role": "tool", "tool_call_id": c["id"], "content": r})

        def nudge(text):
            messages.append({"role": "user", "content": text})

    for _turn in range(MAX_TURNS):
        if _stop():
            return
        calls, live, buf, first, suspect = None, [], [], None, False
        for kind, data in stream("auto"):
            if _stop():
                return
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
                    yield {"type": "content", "delta": data}
            elif kind == "tool_calls":
                calls = data
        buffered, streamed = "".join(buf).strip(), "".join(live).strip()
        if not calls and suspect and buffered:
            calls = _salvage_leaked(buffered)
        if calls:
            results = []
            for c in calls:
                res = ""
                for ev in _exec(c["name"], _parse_args(c["arguments"]), trace):
                    if isinstance(ev, tuple) and ev[0] == "__result__":
                        res = ev[1]
                    else:
                        yield ev
                results.append(res)
                if BURST_SLEEP:
                    time.sleep(BURST_SLEEP)
            record(calls, results)
            continue
        final = streamed or buffered
        if final and not _is_jsonish(final):
            if suspect:                          # buffered prose was never streamed → emit now
                yield from _emit_answer(final)
            return
        break                                    # empty / leaked-JSON → guaranteed synthesis below

    # GUARANTEE a clean prose answer (RETRY once if the model returns EMPTY — reasoning ate the budget).
    if _stop():
        return
    nudge(_SYNTH_NUDGE)
    answered = False
    for _attempt in range(2):
        if _stop():
            return
        sbuf, slive, sfirst, ssus = [], [], None, False
        for kind, data in stream("none"):
            if _stop():
                return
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
        nudge("Write the answer now in plain prose — be direct and use the data you already gathered. No JSON.")
    if not answered:
        yield from _emit_answer("Here's what I found from the tools above — I couldn't fully compose it "
                                "into a summary, but the key results are shown.")
