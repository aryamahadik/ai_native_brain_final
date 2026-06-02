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


# ── blocking single call (low-volume stages) ────────────────────────────────────
def complete(user, *, model, system=None, json_mode=False, max_tokens=None, key=None):
    """One blocking chat completion.

    Returns parsed dict/list when json_mode=True, else the raw text string.
    Retries on 429 (rotates key) / 5xx / timeout / unparseable-JSON. Raises LLMError
    only after all retries are exhausted."""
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
