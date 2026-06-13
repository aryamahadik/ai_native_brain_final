"""Provider-agnostic tool-calling turns. ONE shared tool catalog (web_search + read_page) is
translated into each provider's wire format, so the SAME tools work no matter which model the
user picked — only the query framing differs per model (exactly the requirement).

Each `stream_turn_*` is a generator that yields, live:
    ('reasoning', text)  · ('content', text)
and finally ONE terminal item:
    ('tool_calls', [ {id, name, arguments(str-json)} , ... ])   when the model wants tools
    ('stop', None)                                              when it just answered

NVIDIA = OpenAI-compatible (gpt-oss / kimi / glm).  Gemini = Google native functionDeclarations.
"""
import json
import time
import random

import httpx

from . import config


# ── the tool catalog (single source of truth) ─────────────────────────────────────────────
def _param_schema():
    return {
        "web_search": {
            "description": ("Search the live public web via SearXNG. Use for external/public/"
                            "current information that is NOT in the user's own connected data. "
                            "Returns title, url and snippet for each result."),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "A focused search query (not the user's words verbatim)."},
                    "max_results": {"type": "integer", "description": f"How many results (default {config.MAX_RESULTS})."},
                    "time_range": {"type": "string", "enum": ["day", "week", "month", "year"],
                                   "description": "Restrict to recent results for time-sensitive queries."},
                },
                "required": ["query"],
            },
        },
        "read_page": {
            "description": ("Fetch the full readable text of ONE web page (a url from web_search "
                            "results) when the snippet isn't enough to answer accurately."),
            "parameters": {
                "type": "object",
                "properties": {"url": {"type": "string", "description": "The http(s) URL to read."}},
                "required": ["url"],
            },
        },
    }


def tool_names():
    names = ["web_search"]
    if config.READ_PAGE:
        names.append("read_page")
    return names


def nvidia_tools():
    sch = _param_schema()
    return [{"type": "function", "function": {"name": n, "description": sch[n]["description"],
                                              "parameters": sch[n]["parameters"]}}
            for n in tool_names()]


def gemini_tools():
    sch = _param_schema()
    return [{"name": n, "description": sch[n]["description"], "parameters": sch[n]["parameters"]}
            for n in tool_names()]


# ── shared backoff for the INITIAL connect (mid-stream errors surface, not retried) ─────────
def _open_with_backoff(client, method, url, **kw):
    last = None
    for attempt in range(config.MAX_RETRIES):
        try:
            stream = client.stream(method, url, **kw)
            r = stream.__enter__()
            if r.status_code == 429 or 500 <= r.status_code < 600:
                body = r.read().decode("utf-8", "ignore")[:200]
                last = f"HTTP {r.status_code}: {body}"
                stream.__exit__(None, None, None)
                if attempt < config.MAX_RETRIES - 1:
                    delay = min(config.BACKOFF_CAP, config.BACKOFF_BASE ** attempt)
                    time.sleep(delay + random.uniform(0, config.BACKOFF_JITTER))
                    continue
                raise RuntimeError(last)
            if r.status_code != 200:
                body = r.read().decode("utf-8", "ignore")[:300]
                stream.__exit__(None, None, None)
                raise RuntimeError(f"HTTP {r.status_code}: {body}")
            return stream, r
        except (httpx.TransportError, httpx.TimeoutException) as e:
            last = f"{type(e).__name__}: {str(e)[:120]}"
            if attempt < config.MAX_RETRIES - 1:
                delay = min(config.BACKOFF_CAP, config.BACKOFF_BASE ** attempt)
                time.sleep(delay + random.uniform(0, config.BACKOFF_JITTER))
                continue
            raise RuntimeError(last)
    raise RuntimeError(last or "connect failed")


# ── NVIDIA (OpenAI-compatible) ─────────────────────────────────────────────────────────────
def stream_turn_nvidia(spec, messages, tools=None, tool_choice="auto"):
    body = {
        "model": spec["id"], "messages": messages,
        "temperature": config.TEMPERATURE, "top_p": 1.0,
        "max_tokens": min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT),
        "stream": True, **(spec.get("extra") or {}),
    }
    if tools and tool_choice != "none":
        body["tools"] = tools
        body["tool_choice"] = tool_choice
    headers = {"Authorization": f"Bearer {config.NVIDIA_API_KEY}",
               "Content-Type": "application/json", "Accept": "text/event-stream"}
    timeout = httpx.Timeout(connect=10.0, read=config.MODEL_TIMEOUT, write=15.0, pool=10.0)
    acc = {}   # index -> {id,name,arguments}
    with httpx.Client(timeout=timeout) as c:
        stream, r = _open_with_backoff(c, "POST", config.NVIDIA_CHAT_URL, headers=headers, json=body)
        try:
            for line in r.iter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    d = json.loads(data)
                except Exception:
                    continue
                choice = (d.get("choices") or [{}])[0]
                delta = choice.get("delta") or {}
                if delta.get("reasoning_content"):
                    yield ("reasoning", delta["reasoning_content"])
                if delta.get("content"):
                    yield ("content", delta["content"])
                for tc in (delta.get("tool_calls") or []):
                    i = tc.get("index", 0)
                    e = acc.setdefault(i, {"id": "", "name": "", "arguments": ""})
                    if tc.get("id"):
                        e["id"] = tc["id"]
                    fn = tc.get("function") or {}
                    if fn.get("name"):
                        e["name"] = fn["name"]
                    if fn.get("arguments"):
                        e["arguments"] += fn["arguments"]
        finally:
            stream.__exit__(None, None, None)
    if acc:
        calls = [acc[i] for i in sorted(acc) if acc[i].get("name")]
        if calls:
            yield ("tool_calls", calls)
            return
    yield ("stop", None)


# ── Gemini (native) ────────────────────────────────────────────────────────────────────────
def _gemini_objects(r):
    """Decode balanced JSON objects from a streamGenerateContent?alt=sse response (Gemini embeds
    literal newlines inside JSON, so line-by-line SSE parsing drops them)."""
    dec = json.JSONDecoder()
    buf = ""
    for chunk in r.iter_text():
        if not chunk:
            continue
        buf += chunk
        while True:
            start = buf.find("{")
            if start == -1:
                buf = ""
                break
            try:
                obj, end = dec.raw_decode(buf, start)
            except json.JSONDecodeError:
                buf = buf[start:]
                break
            yield obj
            buf = buf[end:]


def stream_turn_gemini(spec, contents, system, tools=None, mode="AUTO"):
    body = {
        "contents": contents,
        "generationConfig": {
            "temperature": config.TEMPERATURE,
            "maxOutputTokens": min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT),
            "thinkingConfig": {"thinkingLevel": "high", "includeThoughts": True},
        },
    }
    if (system or "").strip():
        body["systemInstruction"] = {"parts": [{"text": system}]}
    if tools and mode != "NONE":
        body["tools"] = [{"functionDeclarations": tools}]
        body["toolConfig"] = {"functionCallingConfig": {"mode": "AUTO"}}
    elif mode == "NONE":
        body["toolConfig"] = {"functionCallingConfig": {"mode": "NONE"}}
    url = f"{config.GEMINI_BASE}/models/{spec['id']}:streamGenerateContent?alt=sse"
    headers = {"x-goog-api-key": config.GEMINI_API_KEY, "Content-Type": "application/json"}
    timeout = httpx.Timeout(connect=10.0, read=config.MODEL_TIMEOUT, write=15.0, pool=10.0)
    calls = []
    with httpx.Client(timeout=timeout) as c:
        stream, r = _open_with_backoff(c, "POST", url, headers=headers, json=body)
        try:
            for d in _gemini_objects(r):
                if isinstance(d, dict) and d.get("error"):
                    raise RuntimeError(f"Gemini error: {json.dumps(d['error'])[:200]}")
                parts = (((d.get("candidates") or [{}])[0]).get("content") or {}).get("parts") or []
                for part in parts:
                    if "functionCall" in part and part["functionCall"]:
                        fc = part["functionCall"]
                        calls.append({"name": fc.get("name", ""), "args": fc.get("args") or {}})
                        continue
                    text = part.get("text")
                    if text:
                        yield ("reasoning" if part.get("thought") else "content", text)
        finally:
            stream.__exit__(None, None, None)
    if calls:
        # normalize to the same shape as NVIDIA (arguments as a json string; synthesize ids)
        norm = [{"id": f"gem_{i}", "name": c["name"], "arguments": json.dumps(c["args"])}
                for i, c in enumerate(calls) if c.get("name")]
        if norm:
            yield ("tool_calls", norm)
            return
    yield ("stop", None)
