"""Provider-agnostic tool-calling turns. ONE shared tool catalog (web_search + read_page) is
translated into each provider's wire format, so the SAME tools work no matter which model the
user picked — only the query framing differs per model (exactly the requirement).

Each `stream_turn_*` is a generator that yields, live:
    ('reasoning', text)  · ('content', text)
and finally ONE terminal item:
    ('tool_calls', [ {id, name, arguments(str-json)} , ... ])   when the model wants tools
    ('stop', None)                                              when it just answered

NVIDIA = OpenAI-compatible (gpt-oss / kimi / glm).  Gemini = Google native functionDeclarations.
Mistral = OpenAI-compatible too (the WORKER tier, mistral-small) with a MULTI-KEY rate-limited pool.
"""
import json
import time
import random
import threading

import httpx

from . import config
from brain import provider as _provider   # the ONE provider registry (stdlib-only)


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


# ── shared OpenAI-compatible stream parser (NVIDIA + Mistral, identical SSE shape) ───────────
def _parse_openai_stream(r):
    """Yield ('reasoning'|'content', text) deltas, then a terminal ('tool_calls', [..]) | ('stop', None)."""
    acc = {}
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
        # PROVIDER ERROR DELIVERED *INSIDE* A 200 STREAM — the silent-failure bug.
        # OpenRouter can return HTTP 200 and then stream an error frame instead of choices; measured live:
        #   {"error":{"message":"Upstream error from Nvidia: ResourceExhausted: Worker local total request
        #             limit reached (38/32)","code":502}}
        # HTTP 200 sails past `_open_with_backoff` (it only inspects the status), and this frame carries NO
        # `choices`, so the delta lookup below silently produced {} → the round ended as a bare ('stop', None)
        # → the loop saw an EMPTY round → NO exception → the agent lane's `errored` stayed False → THE
        # PER-MODEL FALLBACK NEVER FIRED. The user got "I ran the tools but couldn't compose a clean summary"
        # (or a truncated reply presented as complete, when the error arrived after some content) while two
        # healthy fallback models sat unused. This is the shape of the "intermittent, can't-reproduce"
        # failures: it only fires when a provider is momentarily exhausted.
        # RAISING converts it into the failure the stack already knows how to handle: agentloop propagates →
        # the agent lane catches → errored=True → it retries the next model in the chain. If content already
        # streamed, `got` is True so the lane correctly refuses to splice — but the error is now LOGGED
        # instead of masquerading as a complete answer.
        if isinstance(d, dict) and d.get("error"):
            _e = d["error"]
            _msg = (_e.get("message") if isinstance(_e, dict) else str(_e)) or "unknown provider error"
            _code = _e.get("code") if isinstance(_e, dict) else None
            raise RuntimeError(f"provider error{f' {_code}' if _code else ''}: {str(_msg)[:200]}")
        delta = ((d.get("choices") or [{}])[0]).get("delta") or {}
        if delta.get("reasoning_content") or delta.get("reasoning"):   # NVIDIA/Mistral use reasoning_content; OpenRouter uses reasoning
            yield ("reasoning", delta.get("reasoning_content") or delta.get("reasoning"))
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
    if acc:
        calls = [acc[i] for i in sorted(acc) if acc[i].get("name")]
        if calls:
            yield ("tool_calls", calls)
            return
    yield ("stop", None)


# ── NVIDIA (OpenAI-compatible) ─────────────────────────────────────────────────────────────
def stream_turn_nvidia(spec, messages, tools=None, tool_choice="auto", effort=None, light=False):
    body = {
        "model": spec["id"], "messages": messages,
        "temperature": config.TEMPERATURE, "top_p": 1.0,
        "max_tokens": min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT),
        "stream": True, **(spec.get("extra") or {}),
    }
    if "reasoning_effort" in body:                # HONOR the spec's reasoning_effort (gpt-oss=medium for the
        #   agent/code lane); an explicit `effort` arg overrides; only a spec WITHOUT one falls to the default.
        body["reasoning_effort"] = effort or body.get("reasoning_effort") or config.REASONING_EFFORT
    if light:
        # FINAL-SYNTHESIS mode: STOP the model thinking so it actually WRITES the answer. Reasoning-heavy
        # models (GLM enable_thinking, Kimi thinking, MiniMax thinking_mode) otherwise spend the entire token
        # budget on reasoning_content and emit NO content → "thinking stops, answer never drafts". This makes
        # the final answer MODEL-AGNOSTIC: every model drafts a reply on the synthesis call.
        if "reasoning_effort" in body:
            body["reasoning_effort"] = "low"
        _ctk = body.get("chat_template_kwargs")
        if isinstance(_ctk, dict):
            _ctk = dict(_ctk)                     # copy — never mutate the shared spec.extra
            if "enable_thinking" in _ctk:
                _ctk["enable_thinking"] = False   # GLM-5.1
            if "thinking" in _ctk:
                _ctk["thinking"] = False          # Kimi
            if "thinking_mode" in _ctk:
                _ctk["thinking_mode"] = "disabled"  # MiniMax
            body["chat_template_kwargs"] = _ctk
    if tools and tool_choice != "none":
        body["tools"] = tools
        body["tool_choice"] = tool_choice
    _nv_key = (config.NVIDIA_API_KEY or "").strip()
    if not _nv_key:
        raise RuntimeError("NVIDIA_API_KEY is empty — cannot call NVIDIA (Bearer would be illegal).")
    headers = {"Authorization": f"Bearer {_nv_key}",
               "Content-Type": "application/json", "Accept": "text/event-stream"}
    timeout = httpx.Timeout(connect=10.0, read=config.MODEL_TIMEOUT, write=15.0, pool=10.0)
    with httpx.Client(timeout=timeout) as c:
        stream, r = _open_with_backoff(c, "POST", config.NVIDIA_CHAT_URL, headers=headers, json=body)
        try:
            yield from _parse_openai_stream(r)
        finally:
            stream.__exit__(None, None, None)


# ── OpenRouter (OpenAI-compatible) — lets a web answer synthesize on an OpenRouter chat model ─────
def stream_turn_openrouter(spec, messages, tools=None, tool_choice="auto", effort=None, light=False):
    body = {
        "model": spec["id"], "messages": messages,
        "temperature": config.TEMPERATURE, "top_p": 1.0,
        "max_tokens": min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT),
        "stream": True, **(spec.get("extra") or {}),
    }
    _tools_on = bool(tools) and tool_choice != "none"
    if light:
        # WEB SYNTH (a writing task) — DISABLE reasoning so the model WRITES instead of thinking ~90s first
        # (measured: {effort:'low'} barely helped at 84s; {enabled:False} → first token at 3.5s).
        body["reasoning"] = {"enabled": False}
    elif _tools_on:
        # AGENT-LOOP tool round — the model must PLAN which tool/file to hit. Disabling reasoning entirely
        # made nemotron fast but DUMB (it grabbed the frontend 'Investigation*' files instead of the backend
        # pipeline). So CAP reasoning by default: enough budget to plan, without the 90s burn. 0 → fully off.
        #
        # BUT the CALLER'S EXPLICIT CHOICE WINS. `spec["extra"]["reasoning"]` is what the chat bar's
        # thinking/effort picker resolves to (server `_apply_thinking`). This branch used to overwrite it
        # unconditionally, so the user's setting NEVER reached the API — the picker was decorative on every
        # tool turn, which under ALWAYS-AGENTIC is every turn. In particular "thinking OFF" was unreachable,
        # and OFF is the one reasoning control that verifiably works on these models (→ 0 reasoning tokens).
        # NOTE: `effort` and `max_tokens` are MUTUALLY EXCLUSIVE on OpenRouter — sending both is rejected
        # ("Only one of reasoning.effort and reasoning.max_tokens"), so we forward one OR the other, never a
        # merge. The `{"max_tokens": …}` cap therefore applies only when the caller expressed no preference.
        _spec_reasoning = (spec.get("extra") or {}).get("reasoning")
        if isinstance(_spec_reasoning, dict) and _spec_reasoning:
            body["reasoning"] = _spec_reasoning
        else:
            _rmax = config.OPENROUTER_AGENT_REASONING_MAX
            body["reasoning"] = {"max_tokens": _rmax} if _rmax > 0 else {"enabled": False}
    if _tools_on:
        body["tools"] = tools
        body["tool_choice"] = tool_choice
    _or_key = (config.OPENROUTER_API_KEY or "").strip()
    if not _or_key:
        raise RuntimeError(
            "OPENROUTER_API_KEY is empty — cannot call OpenRouter (Bearer would be illegal)."
        )
    headers = {"Authorization": f"Bearer {_or_key}",
               "Content-Type": "application/json", "Accept": "text/event-stream",
               "HTTP-Referer": "https://atmosphor.local", "X-Title": "Vernais"}
    timeout = httpx.Timeout(connect=10.0, read=config.MODEL_TIMEOUT, write=15.0, pool=10.0)
    with httpx.Client(timeout=timeout) as c:
        stream, r = _open_with_backoff(c, "POST", config.OPENROUTER_CHAT_URL, headers=headers, json=body)
        try:
            yield from _parse_openai_stream(r)
        finally:
            stream.__exit__(None, None, None)


# ── The PRIMARY gateway (OpenAI-compatible) — DeepInfra by default, see brain/provider.py ──────
def stream_turn_primary(spec, messages, tools=None, tool_choice="auto", effort=None, light=False):
    """Mirror of `stream_turn_openrouter` — same body, same backoff, same stream parser
    (`_parse_openai_stream` already reads `delta.reasoning_content`, which is what both DeepInfra
    and Fireworks emit). The endpoint, key and reasoning SHAPE come from the provider registry, so
    switching providers is `LLM_PROVIDER=` and nothing in this function changes.

    The ONE genuinely provider-specific field is the reasoning control, and the shapes are not
    interchangeable: a string-effort gateway takes a TOP-LEVEL `reasoning_effort` STRING and
    Fireworks hard-400s OpenRouter's `reasoning:{...}` object ("Extra inputs are not permitted").
    Neither has a token-budget form, so OpenRouter's `{max_tokens: N}` cap maps to a thinking RUNG.

    Verified live on DeepInfra (2026-08-02) AND Fireworks (2026-07-15): native tool_calls ✓,
    streamed tool_calls ✓, `reasoning_effort:'none'` → exactly 0 reasoning ✓, field order
    reasoning → content → tool_calls ✓."""
    extra = dict(spec.get("extra") or {})
    extra.pop("provider", None)          # OpenRouter-only provider pin — not a primary-gateway field
    _pname = spec.get("provider") if not _provider.is_primary(spec.get("provider")) else None
    body = {
        "model": spec["id"], "messages": messages,
        "temperature": config.TEMPERATURE, "top_p": 1.0,
        # Two ceilings: the web turn's own budget AND the provider's hard output cap. DeepInfra
        # returns 200 for an over-cap request and clamps SILENTLY, so the provider cap is enforced
        # here rather than trusted to the gateway.
        "max_tokens": _provider.cap_output(
            min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT), _pname),
        "stream": True, **extra,
    }
    _tools_on = bool(tools) and tool_choice != "none"
    if light:
        # WEB SYNTH (a writing task) — thinking OFF so the model WRITES immediately. DELIBERATE and
        # NOT raised to the product max pin: 'none' is the one verified 0-reasoning switch, and
        # turning it on here only adds latency to a pass that is not reasoning about anything.
        _provider.apply_reasoning(body, "none", on=False, name=_pname)
    elif _tools_on and "reasoning_effort" not in body and "reasoning" not in body:
        # Tool round with NO explicit user choice → the pinned planning rung. The chat picker's
        # choice arrives via spec['extra'] and wins.
        _provider.apply_reasoning(body, config.PRIMARY_AGENT_EFFORT, name=_pname)
    if _tools_on:
        body["tools"] = tools
        body["tool_choice"] = tool_choice
    # Prompt-cache affinity (§0ax) — without it the gateway re-prefills our ~14k-token prefix on
    # EVERY turn. setdefault so an explicit spec value always wins.
    if _provider.profile(_pname)["cache_key"] and config.FIREWORKS_CACHE_KEY:
        body.setdefault("user", config.FIREWORKS_CACHE_KEY)
    # Key read LAZILY at call time — a module-level snapshot would capture a pre-dotenv empty string.
    headers = _provider.headers(_pname, stream=True)
    timeout = httpx.Timeout(connect=10.0, read=config.MODEL_TIMEOUT, write=15.0, pool=10.0)
    with httpx.Client(timeout=timeout) as c:
        stream, r = _open_with_backoff(c, "POST", _provider.chat_url(_pname), headers=headers, json=body)
        try:
            yield from _parse_openai_stream(r)
        finally:
            stream.__exit__(None, None, None)


# Back-compat: the historical name for "the primary gateway streamer".
stream_turn_fireworks = stream_turn_primary


# ── Mistral (OpenAI-compatible) — the WORKER tier, multi-key rate-limited pool ───────────────
class _MistralPool:
    """Round-robin over the Mistral keys with a per-key min-interval (≤ MISTRAL_RPS req/s/key); the
    per-key lock also serializes that key so a streamed call can't burst. Prefers a FREE key."""
    def __init__(self, keys, rps):
        self.keys = list(keys) or [""]
        self.min_interval = 1.0 / max(rps, 0.1)
        self._locks = {k: threading.Lock() for k in self.keys}
        self._last = {k: 0.0 for k in self.keys}
        self._rr = 0
        self._rrlock = threading.Lock()

    def _wait(self, key):
        gap = self.min_interval - (time.time() - self._last[key])
        if gap > 0:
            time.sleep(gap)

    def acquire(self):
        n = len(self.keys)
        with self._rrlock:
            start = self._rr % n
            self._rr += 1
        for off in range(n):                       # grab a FREE key if one exists
            key = self.keys[(start + off) % n]
            if self._locks[key].acquire(blocking=False):
                self._wait(key)
                return key, self._locks[key]
        key = self.keys[start]                      # all busy → block on the round-robin pick
        self._locks[key].acquire()
        self._wait(key)
        return key, self._locks[key]

    def release(self, key, lock):
        self._last[key] = time.time()
        lock.release()


_MPOOL = None
_MPOOL_LOCK = threading.Lock()


def _mpool():
    global _MPOOL
    if _MPOOL is None:
        with _MPOOL_LOCK:
            if _MPOOL is None:
                _MPOOL = _MistralPool(config.MISTRAL_KEYS, config.MISTRAL_RPS)
    return _MPOOL


def stream_turn_mistral(spec, messages, tools=None, tool_choice="auto", effort=None, light=False):
    body = {
        "model": spec["id"], "messages": messages,
        "temperature": config.WORKER_TEMPERATURE, "top_p": 1.0,
        "max_tokens": min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT),
        "stream": True,
    }
    if tools and tool_choice != "none":
        body["tools"] = tools
        body["tool_choice"] = tool_choice
    key, lock = _mpool().acquire()
    try:
        _ms_key = (key or "").strip()
        if not _ms_key:
            raise RuntimeError("Mistral API key is empty — cannot call Mistral (Bearer would be illegal).")
        headers = {"Authorization": f"Bearer {_ms_key}", "Content-Type": "application/json",
                   "Accept": "text/event-stream"}
        timeout = httpx.Timeout(connect=10.0, read=config.MODEL_TIMEOUT, write=15.0, pool=10.0)
        with httpx.Client(timeout=timeout) as c:
            stream, r = _open_with_backoff(c, "POST", config.MISTRAL_API_URL, headers=headers, json=body)
            try:
                yield from _parse_openai_stream(r)
            finally:
                stream.__exit__(None, None, None)
    finally:
        _mpool().release(key, lock)


def worker_spec():
    """The mistral-small worker spec used for search / gather / extract."""
    return {"provider": "mistral", "id": config.WORKER_MODEL, "max_tokens": config.MAX_TOKENS_OUT, "extra": {}}


def decision_spec():
    """The web-search DECISION model (query planning + read selection + 'enough?') — the same
    single brain as everything else by default (the chain primary, DeepInfra). The provider is
    DECLARED from the registry: the active primary slug → the primary gateway; a legacy
    ':free'/'openrouter/' slug → OpenRouter; otherwise NVIDIA. Falls back to the worker spec if
    the required key isn't configured."""
    import os
    m = str(config.DECISION_MODEL or "")
    if m == _provider.MODEL or _provider.is_primary(m):
        return {"provider": _provider.PRIMARY, "id": m, "max_tokens": config.MAX_TOKENS_OUT, "extra": {}}
    if m.endswith(":free") or m.startswith("openrouter/"):
        if config.OPENROUTER_API_KEY:
            return {"provider": "openrouter", "id": m, "max_tokens": config.MAX_TOKENS_OUT, "extra": {}}
        return worker_spec()
    if not os.environ.get("NVIDIA_API_KEY"):
        return worker_spec()
    return {"provider": "nvidia", "id": m, "max_tokens": config.MAX_TOKENS_OUT, "extra": {}}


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


def stream_turn_gemini(spec, contents, system, tools=None, mode="AUTO", light=False):
    body = {
        "contents": contents,
        "generationConfig": {
            "temperature": config.TEMPERATURE,
            "maxOutputTokens": min(spec.get("max_tokens", config.MAX_TOKENS_OUT), config.MAX_TOKENS_OUT),
            # light = the FINAL synthesis call: minimize thinking so it WRITES the answer (model-agnostic).
            "thinkingConfig": {"thinkingLevel": ("low" if light else "high"), "includeThoughts": not light},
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
    last_sig = None                                  # Gemini 3.x THINKING models return an opaque
    #   `thoughtSignature` on the part carrying a functionCall; it MUST be echoed back in the next request
    #   or the API 400s ("Function call is missing a thought_signature"). Capture it per call.
    text_buf = []                                    # Gemini flash-lite returns NO thought-summary parts
    #   (verified) — its plan narration arrives as ordinary text BEFORE a functionCall. Buffer text and
    #   classify at round-end: if this round ends in a tool call, that text was the model THINKING about
    #   its plan → surface it as `reasoning` (so the timeline shows think→search→think); if there's no tool
    #   call, it's the final answer → `content`. (An explicit thought-summary part, if ever returned, is
    #   emitted as reasoning immediately.)
    with httpx.Client(timeout=timeout) as c:
        stream, r = _open_with_backoff(c, "POST", url, headers=headers, json=body)
        try:
            for d in _gemini_objects(r):
                if isinstance(d, dict) and d.get("error"):
                    raise RuntimeError(f"Gemini error: {json.dumps(d['error'])[:200]}")
                parts = (((d.get("candidates") or [{}])[0]).get("content") or {}).get("parts") or []
                for part in parts:
                    _sig = part.get("thoughtSignature")
                    if _sig:
                        last_sig = _sig
                    if "functionCall" in part and part["functionCall"]:
                        fc = part["functionCall"]
                        # use this part's own signature, else the most recent thought signature seen
                        calls.append({"name": fc.get("name", ""), "args": fc.get("args") or {},
                                      "thought_signature": _sig or last_sig})
                        continue
                    text = part.get("text")
                    if text:
                        if part.get("thought"):
                            yield ("reasoning", text)      # an explicit thought summary (rare on lite)
                        else:
                            text_buf.append(text)
        finally:
            stream.__exit__(None, None, None)
    buffered = "".join(text_buf)
    if calls:
        # normalize to the same shape as NVIDIA (arguments as a json string; synthesize ids) — carry the
        # thought_signature so the loop can replay it on the model turn it rebuilds.
        norm = [{"id": f"gem_{i}", "name": c["name"], "arguments": json.dumps(c["args"]),
                 "thought_signature": c.get("thought_signature")}
                for i, c in enumerate(calls) if c.get("name")]
        if norm:
            if buffered.strip():
                yield ("reasoning", buffered)              # text before the tool call = the plan/thinking
            yield ("tool_calls", norm)
            return
    if buffered:
        yield ("content", buffered)                        # no tool call → this was the final answer
    yield ("stop", None)


# ── shared helpers used by the deep-research engine (no tool-calling, just text) ─────────────
def to_gemini(msgs):
    """Split OpenAI-style msgs into (Gemini contents, system text)."""
    system, contents = [], []
    for m in (msgs or []):
        role, text = m.get("role"), m.get("content") or ""
        if role == "system":
            if text:
                system.append(text)
        else:
            contents.append({"role": "model" if role == "assistant" else "user",
                             "parts": [{"text": text}]})
    return contents, "\n".join(system)


def complete_text(spec, messages, effort=None):
    """Blocking, tool-free completion → the final assistant text. Provider-agnostic; reuses the
    streaming turns + their 429 backoff and just concatenates the content. `effort` overrides the
    reasoning effort for this call (the PLAN wants more reasoning than the default 'low')."""
    parts = []
    prov = (spec or {}).get("provider")
    if prov == "gemini":
        contents, system = to_gemini(messages)
        gen = stream_turn_gemini(spec, contents, system, tools=None, mode="NONE")
    elif prov == "mistral":
        gen = stream_turn_mistral(spec, messages, tools=None, tool_choice="none")
    elif prov == "openrouter":
        gen = stream_turn_openrouter(spec, messages, tools=None, tool_choice="none")
    elif _provider.is_primary(prov):
        gen = stream_turn_primary(spec, messages, tools=None, tool_choice="none")
    else:
        gen = stream_turn_nvidia(spec, messages, tools=None, tool_choice="none", effort=effort)
    for kind, data in gen:
        if kind == "content":
            parts.append(data)
    return "".join(parts).strip()
