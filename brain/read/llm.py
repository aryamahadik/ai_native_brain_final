"""Mistral LLM client for the read path — the CONSISTENCY-critical piece.

Every call is deterministic by construction:
  • temperature = 0  AND  a FIXED random_seed  → same input → same output.
  • structured outputs are JSON-mode + CATEGORICAL (never a free float the model
    can't reproduce), and the jury takes a majority over N votes — three independent
    guards against any residual LLM jitter.

Throughput: 3 INDEPENDENT API keys (3 rate-limit buckets) are round-robined so the
Ministral-3B jury swarm hits ~3× the per-key RPS. Each key has its own min-interval
limiter; 429s back off (honoring Retry-After) and rotate the key.

Two entry points:
  • complete(...)        — one blocking call (router / decompose / hypothesize /
                           debate / synthesize). Raises LLMError on hard failure.
  • judge_batch(...)     — async fan-out for the Node-Jury (items × votes), tolerant
                           (a failed vote returns None, never crashes the batch).

No SDK dependency — raw httpx, so it behaves identically in system python3 and .venv.
"""
import asyncio
import itertools
import json
import re
import threading
import time

import httpx

from .. import config


class LLMError(RuntimeError):
    """Raised by complete() when every retry is exhausted."""


_KEYS = list(config.MISTRAL_KEYS)
_rr_lock = threading.Lock()
_rr = itertools.count()

# Rate-limit pace for BLOCKING Mistral calls (reasoning/traversal stages now on Mistral-Medium).
_mistral_last = [0.0]
_mistral_pause_lock = threading.Lock()


def _mistral_throttle():
    """Space out blocking Mistral calls by config.MISTRAL_CALL_PAUSE so the more rate-limited
    Mistral-Medium reasoning stages don't trip 429s. No-op when the pause is 0; never touches
    the async jury (own limiter) or the Qwen/OpenRouter path."""
    pause = getattr(config, "MISTRAL_CALL_PAUSE", 0.0) or 0.0
    if pause <= 0:
        return
    with _mistral_pause_lock:
        wait = _mistral_last[0] + pause - time.time()
        if wait > 0:
            time.sleep(wait)
        _mistral_last[0] = time.time()


def have_keys():
    return bool(_KEYS)


def _next_key_idx():
    """Thread-safe round-robin index into the key pool."""
    if not _KEYS:
        raise LLMError(
            "No Mistral API key configured — set MISTRAL_API_KEY_1/_2/_3 (or "
            "MISTRAL_API_KEY) in .env"
        )
    with _rr_lock:
        return next(_rr) % len(_KEYS)


# ── tolerant JSON extraction ───────────────────────────────────────────────────
_FENCE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL)


def parse_json(text):
    """Best-effort parse of an LLM string into dict/list. Returns None if hopeless.

    Handles: clean JSON · ```json fenced ``` · leading/trailing prose around a single
    {...} or [...] block. Never raises."""
    if text is None or isinstance(text, (dict, list)):
        return text
    s = str(text).strip()
    if not s:
        return None
    m = _FENCE.search(s)
    if m:
        s = m.group(1).strip()
    try:
        return json.loads(s)
    except Exception:
        pass
    # salvage the outermost bracketed block
    for o, c in (("{", "}"), ("[", "]")):
        i, j = s.find(o), s.rfind(c)
        if 0 <= i < j:
            try:
                return json.loads(s[i:j + 1])
            except Exception:
                continue
    return None


def _messages(user, system):
    msgs = []
    if system:
        msgs.append({"role": "system", "content": system})
    msgs.append({"role": "user", "content": user})
    return msgs


def _body(model, messages, json_mode, max_tokens):
    b = {
        "model": model,
        "messages": messages,
        "temperature": config.LLM_TEMPERATURE,   # 0.0
        "random_seed": config.LLM_SEED,          # fixed → reproducible
        "max_tokens": int(max_tokens or config.LLM_MAX_TOKENS),
    }
    if json_mode:
        b["response_format"] = {"type": "json_object"}
    return b


def _headers(key):
    return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def _backoff(attempt):
    return min(8.0, 0.5 * (2 ** attempt))


def _retry_after(resp, attempt):
    try:
        ra = resp.headers.get("Retry-After")
        if ra:
            return min(30.0, float(ra))
    except Exception:
        pass
    return _backoff(attempt)


def _content(resp_json):
    """Pull the assistant text out of a Mistral chat response."""
    try:
        return resp_json["choices"][0]["message"]["content"]
    except Exception as e:
        raise LLMError(f"Unexpected Mistral response shape: {str(resp_json)[:200]}") from e


# ── NVIDIA Nemotron (OpenAI-compatible) — final/deep reasoning, Mistral fallback ─
_THINK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


def _strip_think(text):
    """A reasoning model may inline its <think>…</think> in content — keep only the answer."""
    return _THINK.sub("", text or "").strip()


def _is_oai_provider(model):
    """A provider-prefixed model id (contains '/') uses an OpenAI-compatible endpoint
    (NVIDIA / OpenRouter). Bare ids (e.g. mistral-medium-2505) → the Mistral path."""
    return "/" in (model or "")


def _provider_for(model):
    """(kind, base_url, api_key) for a provider-prefixed model.

    Routing (order matters):
      • a model carrying an OpenRouter variant TAG (":free", ":thinking", ":nitro", …) → OpenRouter,
        even if it is an "nvidia/…"/nemotron id — those tags are an OpenRouter-only convention.
      • a bare "nvidia/…" or *nemotron* id WITH NVIDIA_API_KEY configured → NVIDIA's own endpoint.
      • anything else with a '/' (qwen/…, openrouter/…, untagged nemotron w/o a NVIDIA key) → OpenRouter.
    """
    m = (model or "").lower()
    if ":" not in m and (m.startswith("nvidia/") or "nemotron" in m) and config.NVIDIA_API_KEY:
        return ("nvidia", config.NVIDIA_BASE_URL, config.NVIDIA_API_KEY)
    return ("openrouter", config.OPENROUTER_BASE_URL, config.OPENROUTER_API_KEY)


def _oai_headers(provider, api_key):
    h = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    if provider == "openrouter":
        h["X-Title"] = "Atmos"                  # OpenRouter app attribution (optional)
    return h


def _oai_body(provider, model, messages, json_mode, max_tokens, stream):
    answer_room = int(max_tokens or config.NVIDIA_MAX_TOKENS)  # tokens for the ANSWER (ex-thinking)
    b = {
        "model": model,
        "messages": messages,
        "temperature": config.NVIDIA_TEMPERATURE,
        "top_p": config.NVIDIA_TOP_P,
        "max_tokens": answer_room,
        "seed": config.LLM_SEED,                # best-effort reproducibility on a thinking model
        "stream": stream,
    }
    if config.NVIDIA_ENABLE_THINKING:
        if provider == "nvidia":
            b["chat_template_kwargs"] = {"enable_thinking": True}
            b["reasoning_budget"] = config.NVIDIA_REASONING_BUDGET
        else:                                   # OpenRouter exposes reasoning via `reasoning`
            budget = int(config.NVIDIA_REASONING_BUDGET)
            b["reasoning"] = {"max_tokens": budget}
            # reasoning + answer SHARE the completion cap on OpenRouter — request room for BOTH so a
            # long chain-of-thought never starves the answer (clamped to the model's output cap).
            cap = int(getattr(config, "NVIDIA_OUTPUT_CAP", 65536))
            b["max_tokens"] = min(answer_room + budget, cap)
    if json_mode:
        # OpenRouter reasoning models often don't accept response_format (an unsupported param can
        # 400) — rely on the "Reply ONLY JSON" system prompt + parse_json(). NVIDIA-direct keeps it.
        if provider != "openrouter":
            b["response_format"] = {"type": "json_object"}
    return b


def _complete_oai(user, *, model, system, json_mode, max_tokens):
    """Blocking call to an OpenAI-compatible reasoning endpoint (NVIDIA / OpenRouter). Raises
    LLMError on hard failure (the caller falls back to Mistral). Reasoning is slow → long timeout."""
    provider, base_url, api_key = _provider_for(model)
    if not api_key:
        raise LLMError(f"No API key configured for {provider}")
    messages = _messages(user, system)
    url = base_url.rstrip("/") + "/chat/completions"
    headers = _oai_headers(provider, api_key)
    use_json = json_mode
    last_err = None
    for attempt in range(config.LLM_MAX_RETRIES):
        try:
            with httpx.Client(timeout=config.NVIDIA_TIMEOUT) as c:
                r = c.post(url, headers=headers,
                           json=_oai_body(provider, model, messages, use_json, max_tokens, False))
        except (httpx.TimeoutException, httpx.TransportError) as e:
            last_err = e
            time.sleep(_backoff(attempt))
            continue
        if r.status_code == 429:
            last_err = LLMError("429 rate-limited")
            time.sleep(_retry_after(r, attempt))
            continue
        if r.status_code == 400 and use_json:
            use_json = False           # endpoint rejected response_format → drop, lean on parse_json
            continue
        if r.status_code >= 500:
            last_err = LLMError(f"{provider} {r.status_code}")
            time.sleep(_backoff(attempt))
            continue
        if r.status_code >= 400:
            raise LLMError(f"{provider} {r.status_code}: {r.text[:300]}")
        text = _strip_think(_content(r.json()))     # message.content (reasoning ignored)
        if json_mode:
            parsed = parse_json(text)
            if parsed is None:
                last_err = LLMError(f"unparseable JSON: {str(text)[:160]}")
                continue
            return parsed
        return text
    raise LLMError(f"_complete_oai({provider}) exhausted {config.LLM_MAX_RETRIES} attempts: {last_err}")


# ── blocking single call (low-volume stages) ────────────────────────────────────
def complete(user, *, model, system=None, json_mode=False, max_tokens=None, key=None):
    """One blocking chat completion.

    Returns parsed dict/list when json_mode=True, else the raw text string.
    Retries on 429 (rotates key) / 5xx / timeout / unparseable-JSON. Raises LLMError
    only after all retries are exhausted. NVIDIA-model ids route to the Nemotron endpoint
    and fall back to Mistral (SYNTH_FALLBACK_MODEL) if it errors, so a call never hard-fails."""
    if _is_oai_provider(model):
        try:
            return _complete_oai(user, model=model, system=system,
                                 json_mode=json_mode, max_tokens=max_tokens)
        except LLMError:
            if not _KEYS:
                raise                       # no Mistral fallback available → surface the error
            model = config.SYNTH_FALLBACK_MODEL   # provider down → Mistral-Medium, continue below
    _mistral_throttle()                     # pace the rate-limited Mistral-Medium reasoning calls
    messages = _messages(user, system)
    use_json = json_mode
    last_err = None
    for attempt in range(config.LLM_MAX_RETRIES):
        k = key or _KEYS[_next_key_idx()]
        try:
            with httpx.Client(timeout=config.LLM_TIMEOUT) as c:
                r = c.post(config.MISTRAL_API_URL, headers=_headers(k),
                           json=_body(model, messages, use_json, max_tokens))
        except (httpx.TimeoutException, httpx.TransportError) as e:
            last_err = e
            time.sleep(_backoff(attempt))
            continue

        if r.status_code == 429:
            last_err = LLMError("429 rate-limited")
            time.sleep(_retry_after(r, attempt))
            key = None  # rotate
            continue
        if r.status_code == 400 and use_json:
            # some models reject response_format — drop it and lean on parse_json
            use_json = False
            continue
        if r.status_code >= 500:
            last_err = LLMError(f"Mistral {r.status_code}")
            time.sleep(_backoff(attempt))
            continue
        if r.status_code >= 400:
            raise LLMError(f"Mistral {r.status_code}: {r.text[:300]}")

        text = _content(r.json())
        if json_mode:
            parsed = parse_json(text)
            if parsed is None:
                last_err = LLMError(f"unparseable JSON: {str(text)[:160]}")
                continue  # corrective retry
            return parsed
        return text
    raise LLMError(f"complete() exhausted {config.LLM_MAX_RETRIES} attempts: {last_err}")


def complete_safe(user, *, model, system=None, json_mode=False, max_tokens=None, default=None):
    """complete() that swallows LLMError and returns `default` — for non-critical
    stages where degrading gracefully beats crashing the whole investigation."""
    try:
        return complete(user, model=model, system=system, json_mode=json_mode,
                        max_tokens=max_tokens)
    except LLMError:
        return default


# ── streaming completion (live reasoning) ───────────────────────────────────────
def _stream_oai(user, *, model, system, json_mode, max_tokens, on_reasoning, on_content):
    """Stream an OpenAI-compatible reasoning endpoint (NVIDIA / OpenRouter), invoking
    on_reasoning(delta)/on_content(delta) as chunks arrive. NVIDIA streams thinking under
    `reasoning_content`, OpenRouter under `reasoning` — both handled. Returns the final
    parsed result (json) or text. Raises LLMError on failure."""
    provider, base_url, api_key = _provider_for(model)
    if not api_key:
        raise LLMError(f"No API key configured for {provider}")
    messages = _messages(user, system)
    url = base_url.rstrip("/") + "/chat/completions"
    headers = _oai_headers(provider, api_key)
    body = _oai_body(provider, model, messages, json_mode, max_tokens, True)
    parts = []
    with httpx.Client(timeout=config.NVIDIA_TIMEOUT) as c:
        with c.stream("POST", url, headers=headers, json=body) as r:
            if r.status_code >= 400:
                raise LLMError(f"{provider} stream {r.status_code}")
            for line in r.iter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    delta = (json.loads(data).get("choices") or [{}])[0].get("delta") or {}
                except Exception:
                    continue
                rc = delta.get("reasoning_content") or delta.get("reasoning")
                if rc and on_reasoning:
                    try:
                        on_reasoning(rc)
                    except Exception:
                        pass
                cc = delta.get("content")
                if cc:
                    parts.append(cc)
                    if on_content:
                        try:
                            on_content(cc)
                        except Exception:
                            pass
    text = _strip_think("".join(parts))
    if json_mode:
        parsed = parse_json(text)
        if parsed is None:
            raise LLMError(f"unparseable JSON stream: {str(text)[:160]}")
        return parsed
    return text


def complete_stream(user, *, model, system=None, json_mode=False, max_tokens=None,
                    on_reasoning=None, on_content=None, default=None):
    """Like complete_safe, but STREAMS a reasoning model's live thinking via the callbacks.
    NVIDIA models stream reasoning_content + content; non-NVIDIA models (or a NVIDIA failure)
    fall back to one blocking complete() (no live tokens). Never raises — returns `default`."""
    if _is_oai_provider(model):
        try:
            return _stream_oai(user, model=model, system=system, json_mode=json_mode,
                               max_tokens=max_tokens, on_reasoning=on_reasoning,
                               on_content=on_content)
        except LLMError:
            if not _KEYS:
                return default
            model = config.SYNTH_FALLBACK_MODEL   # provider stream failed → Mistral, no live tokens
    try:
        return complete(user, model=model, system=system, json_mode=json_mode, max_tokens=max_tokens)
    except LLMError:
        return default


# ── async fan-out for the Node-Jury ─────────────────────────────────────────────
class _KeyLimiter:
    """Per-key min-interval limiter. Created inside the running loop so its lock
    binds to the right event loop."""

    def __init__(self, rps):
        self.interval = (1.0 / rps) if (rps and rps > 0) else 0.0
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def acquire(self):
        if self.interval <= 0:
            return
        async with self._lock:
            loop = asyncio.get_running_loop()
            now = loop.time()
            if self._next > now:
                await asyncio.sleep(self._next - now)
                now = loop.time()
            self._next = now + self.interval


async def _acomplete(client, user, *, model, system, json_mode, max_tokens,
                     limiters, sem, key_counter):
    """One async completion for the batch. Tolerant: returns parsed result or None."""
    messages = _messages(user, system)
    use_json = json_mode
    for attempt in range(config.LLM_MAX_RETRIES):
        idx = next(key_counter) % len(_KEYS)
        await limiters[idx].acquire()
        async with sem:
            try:
                r = await client.post(config.MISTRAL_API_URL, headers=_headers(_KEYS[idx]),
                                      json=_body(model, messages, use_json, max_tokens))
            except (httpx.TimeoutException, httpx.TransportError):
                await asyncio.sleep(_backoff(attempt))
                continue
        if r.status_code == 429:
            await asyncio.sleep(_retry_after(r, attempt))
            continue
        if r.status_code == 400 and use_json:
            use_json = False
            continue
        if r.status_code >= 500:
            await asyncio.sleep(_backoff(attempt))
            continue
        if r.status_code >= 400:
            return None  # hard client error on one juror → drop this vote
        text = _content(r.json())
        return parse_json(text) if json_mode else text
    return None


async def _judge_batch_async(prompts, *, model, votes, system, json_mode, max_tokens,
                             on_progress):
    limiters = [_KeyLimiter(config.JURY_PER_KEY_RPS) for _ in _KEYS]
    sem = asyncio.Semaphore(max(1, config.JURY_CONCURRENCY))
    key_counter = itertools.count()
    results = [[None] * votes for _ in prompts]
    total = len(prompts) * votes
    done = 0
    done_lock = asyncio.Lock()

    async with httpx.AsyncClient(timeout=config.LLM_TIMEOUT) as client:
        async def one(i, v):
            nonlocal done
            res = await _acomplete(client, prompts[i], model=model, system=system,
                                   json_mode=json_mode, max_tokens=max_tokens,
                                   limiters=limiters, sem=sem, key_counter=key_counter)
            results[i][v] = res
            if on_progress:
                async with done_lock:
                    done += 1
                    try:
                        on_progress(done, total)
                    except Exception:
                        pass

        await asyncio.gather(*[one(i, v)
                               for i in range(len(prompts))
                               for v in range(votes)])
    return results


def judge_batch(prompts, *, model=None, votes=None, system=None, json_mode=True,
                max_tokens=None, on_progress=None):
    """Fan out `prompts` × `votes` async calls across the key pool.

    Returns a list aligned with `prompts`; each entry is a list of `votes` results
    (parsed dict when json_mode, else text; None for any vote that failed). Never
    raises on individual failures — the reduce step tolerates Nones."""
    if not prompts:
        return []
    model = model or config.JURY_MODEL
    votes = votes or config.JURY_VOTES
    if not _KEYS:
        raise LLMError("No Mistral API key configured for the jury")
    return asyncio.run(_judge_batch_async(
        prompts, model=model, votes=votes, system=system, json_mode=json_mode,
        max_tokens=max_tokens, on_progress=on_progress))


def health_check(model=None):
    """Tiny live call to confirm a model + key work. Returns the reply text."""
    return complete("Reply with exactly: ok", model=model or config.JURY_MODEL,
                    max_tokens=8)
