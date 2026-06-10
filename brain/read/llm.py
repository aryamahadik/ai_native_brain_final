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


class HaltError(RuntimeError):
    """The whole investigation has blown its wall-clock budget (a stalled / rate-limited endpoint).
    Deliberately NOT an LLMError so it propagates straight past complete_safe()'s `except LLMError`
    and the stream fallbacks — aborting the run cleanly instead of degrading to a fallback answer."""


# ── per-investigation wall-clock deadline (epoch seconds; None = unbounded) ─────
# run() sets this at the start of each investigation; complete()/complete_stream() check it before
# every call so a stalled run HALTS at the budget instead of hanging. Module-level + a lock because
# the jury fans out across threads, but only the main investigation thread sets/clears it.
_deadline = None

def set_deadline(epoch_seconds):
    global _deadline
    _deadline = epoch_seconds

def clear_deadline():
    global _deadline
    _deadline = None

def _check_deadline():
    if _deadline is not None and time.time() > _deadline:
        raise HaltError("investigation wall-clock budget exceeded")


_KEYS = list(config.MISTRAL_KEYS)
_rr_lock = threading.Lock()
_rr = itertools.count()


def have_keys():
    # True if EITHER provider is configured — Mistral (jury + flag-off stages) or
    # NVIDIA gpt-oss (flag-on stages). The per-call key picker enforces the specific
    # one and errors clearly if the needed provider's key is missing.
    return bool(_KEYS) or bool(config.NVIDIA_API_KEY)


def _next_key_idx():
    """Thread-safe round-robin index into the key pool."""
    if not _KEYS:
        raise LLMError(
            "No Mistral API key configured — set MISTRAL_API_KEY_1/_2/_3 (or "
            "MISTRAL_API_KEY) in .env"
        )
    with _rr_lock:
        return next(_rr) % len(_KEYS)


# ── provider routing: gpt-oss-120b → NVIDIA NIM, everything else → Mistral ───────
def _is_gptoss(model):
    return str(model or "").startswith("openai/gpt-oss")


def _is_kimi(model):
    return str(model or "").startswith("moonshotai/kimi")


def _is_nvidia(model):
    # NVIDIA build models are org/name (openai/gpt-oss-120b, moonshotai/kimi-k2.6);
    # Mistral La Plateforme models have no slash (ministral-3b-2512).
    return _is_gptoss(model) or _is_kimi(model)


def _endpoint(model):
    if _is_nvidia(model):
        return config.NVIDIA_API_URL.rstrip("/") + "/chat/completions"
    return config.MISTRAL_API_URL


def _pick_key(model, override=None):
    """Bearer key for this model's provider. NVIDIA uses its single key; Mistral
    round-robins the pool. Raises LLMError if the needed provider has no key."""
    if override:
        return override
    if _is_nvidia(model):
        if not config.NVIDIA_API_KEY:
            raise LLMError("NVIDIA_API_KEY not set — required for the NVIDIA-hosted stages "
                           "(gpt-oss / kimi; set it in .env)")
        return config.NVIDIA_API_KEY
    return _KEYS[_next_key_idx()]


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


def _body(model, messages, json_mode, max_tokens, temperature=None, top_p=None,
          reasoning_effort=None, stream=False):
    """Provider-aware request body. gpt-oss (NVIDIA) takes top_p + reasoning_effort
    + `seed`; Mistral takes `random_seed`. temperature defaults to the determinism
    lock (0.0) so existing callers stay byte-identical until they pass one."""
    temp = config.LLM_TEMPERATURE if temperature is None else temperature
    if _is_gptoss(model):
        b = {
            "model": model,
            "messages": messages,
            "temperature": temp,
            "top_p": config.GPTOSS_TOP_P if top_p is None else top_p,
            # gpt-oss reasoning tokens count against the completion budget — floor the cap so a
            # small answer size (sized for Mistral) isn't starved by the thinking; ceiling = model max.
            "max_tokens": min(max(int(max_tokens or config.GPTOSS_MAX_TOKENS),
                                  config.GPTOSS_MIN_OUTPUT_TOKENS), config.GPTOSS_MAX_TOKENS),
            "seed": config.LLM_SEED,                                   # reproducible at temp 0
            "reasoning_effort": reasoning_effort or config.GPTOSS_REASONING_EFFORT,
        }
        if stream:
            b["stream"] = True
    elif _is_kimi(model):
        # Kimi K2.6 (NVIDIA): MAX reasoning = chat_template_kwargs {"thinking": true} — kimi's only
        # reasoning switch (probed: thinking off by default; no effort gradations; reasoning_effort is
        # NOT kimi's param so it is not sent). Thinking streams as delta.reasoning_content like gpt-oss.
        # Thinking tokens count against max_tokens and kimi at full thinking burns 10k+ before writing,
        # so kimi ALWAYS gets the full cap — a caller-sized budget (tuned for non-thinking models)
        # starves the visible answer into a truncated stub (measured: 16k → thinking ate ~all of it).
        b = {
            "model": model,
            "messages": messages,
            "temperature": temp,
            "top_p": config.GPTOSS_TOP_P if top_p is None else top_p,
            "max_tokens": config.KIMI_MAX_TOKENS,
            "seed": config.LLM_SEED,
            "chat_template_kwargs": {"thinking": True},
        }
        if stream:
            b["stream"] = True
    else:
        b = {
            "model": model,
            "messages": messages,
            "temperature": temp,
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
    """Pull the assistant text out of an OpenAI-compatible chat response (Mistral
    and NVIDIA gpt-oss share the same shape)."""
    try:
        return resp_json["choices"][0]["message"]["content"]
    except Exception as e:
        raise LLMError(f"Unexpected response shape: {str(resp_json)[:200]}") from e


# ── blocking single call (low-volume stages) ────────────────────────────────────
def complete(user, *, model, system=None, json_mode=False, max_tokens=None, key=None,
             temperature=None, top_p=None, reasoning_effort=None):
    """One blocking chat completion (Mistral or gpt-oss, routed by model name).

    Returns parsed dict/list when json_mode=True, else the raw text string.
    Retries on 429 (rotates the Mistral key) / 5xx / timeout / unparseable-JSON.
    Raises LLMError only after all retries are exhausted."""
    messages = _messages(user, system)
    use_json = json_mode
    last_err = None
    for attempt in range(config.LLM_MAX_RETRIES):
        _check_deadline()   # halt the whole run if it already blew its budget (don't start a new call)
        k = _pick_key(model, key)
        try:
            with httpx.Client(timeout=config.LLM_TIMEOUT) as c:
                r = c.post(_endpoint(model), headers=_headers(k),
                           json=_body(model, messages, use_json, max_tokens,
                                      temperature, top_p, reasoning_effort))
        except (httpx.TimeoutException, httpx.TransportError) as e:
            last_err = e
            time.sleep(_backoff(attempt))
            continue

        if r.status_code == 429:
            last_err = LLMError("429 rate-limited")
            time.sleep(_retry_after(r, attempt))
            if not _is_nvidia(model):
                key = None  # rotate Mistral key (NVIDIA has a single key)
            continue
        if r.status_code == 400 and use_json:
            # some models reject response_format — drop it and lean on parse_json
            use_json = False
            continue
        if r.status_code >= 500:
            last_err = LLMError(f"{model} {r.status_code}")
            time.sleep(_backoff(attempt))
            continue
        if r.status_code >= 400:
            raise LLMError(f"{model} {r.status_code}: {r.text[:300]}")

        text = _content(r.json())
        if json_mode:
            parsed = parse_json(text)
            if parsed is None:
                last_err = LLMError(f"unparseable JSON: {str(text)[:160]}")
                continue  # corrective retry
            return parsed
        return text
    raise LLMError(f"complete() exhausted {config.LLM_MAX_RETRIES} attempts: {last_err}")


def complete_safe(user, *, model, system=None, json_mode=False, max_tokens=None,
                  temperature=None, top_p=None, reasoning_effort=None, default=None):
    """complete() that swallows LLMError and returns `default` — for non-critical
    stages where degrading gracefully beats crashing the whole investigation."""
    try:
        return complete(user, model=model, system=system, json_mode=json_mode,
                        max_tokens=max_tokens, temperature=temperature, top_p=top_p,
                        reasoning_effort=reasoning_effort)
    except LLMError:
        return default


# ── streaming completion (gpt-oss) — streams reasoning_content + content ─────────
def complete_stream(user, *, model, system=None, json_mode=False, max_tokens=None,
                    temperature=None, top_p=None, reasoning_effort=None,
                    on_reasoning=None, on_content=None, default=None):
    """Streaming chat completion. Calls on_reasoning(delta) for the model's live
    thinking (gpt-oss reasoning_content) and on_content(delta) for answer tokens as
    they arrive; returns the final answer text (parsed if json_mode). On any stream
    failure it falls back to the blocking complete() so a flaky stream never loses
    the answer — only the live reasoning won't have streamed."""
    messages = _messages(user, system)
    for attempt in range(config.LLM_MAX_RETRIES):
        _check_deadline()   # halt the whole run if it already blew its budget (don't start a new call)
        try:
            k = _pick_key(model)
        except LLMError:
            return default
        body = _body(model, messages, json_mode, max_tokens, temperature, top_p,
                     reasoning_effort, stream=True)
        cbuf = []
        try:
            with httpx.Client(timeout=config.LLM_TIMEOUT) as c:
                with c.stream("POST", _endpoint(model), headers=_headers(k), json=body) as r:
                    if r.status_code != 200:
                        r.read()
                        if r.status_code == 429:
                            time.sleep(_retry_after(r, attempt)); continue
                        if r.status_code >= 500:
                            time.sleep(_backoff(attempt)); continue
                        break  # 4xx → stop streaming, fall back to blocking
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
                        delta = (d.get("choices") or [{}])[0].get("delta", {}) or {}
                        rc = delta.get("reasoning_content")
                        if rc and on_reasoning:
                            try:
                                on_reasoning(rc)
                            except Exception:
                                pass
                        ct = delta.get("content")
                        if ct:
                            cbuf.append(ct)
                            if on_content:
                                try:
                                    on_content(ct)
                                except Exception:
                                    pass
        except (httpx.TimeoutException, httpx.TransportError):
            time.sleep(_backoff(attempt)); continue
        text = "".join(cbuf)
        if text.strip():
            if json_mode:
                p = parse_json(text)
                return p if p is not None else default
            return text
        # nothing streamed → loop retries, then blocking fallback below
    try:
        return complete(user, model=model, system=system, json_mode=json_mode,
                        max_tokens=max_tokens, temperature=temperature, top_p=top_p,
                        reasoning_effort=reasoning_effort)
    except LLMError:
        return default


# ── async fan-out for the Node-Jury (Phase 2: token-bucket + AIMD scheduler) ─────
async def _dsleep(seconds):
    """Deadline-aware sleep: slices long waits so a wall-clock HALT fires promptly even
    while a request is waiting on a bucket/backoff/Retry-After."""
    remaining = max(0.0, float(seconds))
    slice_s = max(0.05, config.HALT_SLEEP_SLICE)
    while remaining > 0:
        _check_deadline()
        step = min(slice_s, remaining)
        await asyncio.sleep(step)
        remaining -= step
    _check_deadline()


class _KeyBucket:
    """Per-key token bucket with AIMD rate control.

    • refill at `rate` tokens/s, capacity = base_rate × JURY_KEY_BURST_SEC (≥1 token)
    • on_429(): rate ×= JURY_AIMD_BACKOFF (floored at base × JURY_AIMD_MIN_FRAC) and the
      key is parked until Retry-After when the server sent one
    • on_success(): rate += base × JURY_AIMD_RECOVER_FRAC, capped at base
    Created inside the running loop so the lock binds to the right event loop."""

    def __init__(self, base_rps):
        self.base = max(0.0, float(base_rps or 0.0))
        self.rate = self.base
        self.capacity = max(1.0, self.base * max(0.0, config.JURY_KEY_BURST_SEC))
        self.tokens = self.capacity
        self.parked_until = 0.0          # absolute loop-time; set by Retry-After
        self.inflight = 0
        self._last = None
        self._lock = asyncio.Lock()

    def _refill(self, now):
        if self._last is None:
            self._last = now
        if self.rate > 0:
            self.tokens = min(self.capacity, self.tokens + (now - self._last) * self.rate)
        self._last = now

    def est_wait(self, now):
        """Estimated seconds until this key could send (for load-aware dispatch)."""
        if self.base <= 0:
            return 0.0
        wait = max(0.0, self.parked_until - now)
        tokens = min(self.capacity, self.tokens + max(0.0, now - (self._last or now)) * max(self.rate, 1e-9))
        if tokens < 1.0 and self.rate > 0:
            wait += (1.0 - tokens) / self.rate
        # queue pressure: each in-flight request implies ~1/rate seconds of future spend
        wait += self.inflight / max(self.rate, 1e-9)
        return wait

    async def acquire(self):
        if self.base <= 0:               # unlimited (no rate configured)
            return
        while True:
            async with self._lock:
                loop = asyncio.get_running_loop()
                now = loop.time()
                park = self.parked_until - now
                if park <= 0:
                    self._refill(now)
                    if self.tokens >= 1.0:
                        self.tokens -= 1.0
                        return
                    wait = (1.0 - self.tokens) / max(self.rate, 1e-9)
                else:
                    wait = park
            await _dsleep(min(wait, 5.0))   # re-evaluate after the wait (rate may have changed)

    def on_429(self, retry_after=None):
        self.rate = max(self.base * config.JURY_AIMD_MIN_FRAC,
                        self.rate * config.JURY_AIMD_BACKOFF)
        if retry_after and retry_after > 0:
            try:
                loop = asyncio.get_running_loop()
                self.parked_until = max(self.parked_until, loop.time() + float(retry_after))
            except RuntimeError:
                pass

    def on_success(self):
        if self.base > 0:
            self.rate = min(self.base, self.rate + self.base * config.JURY_AIMD_RECOVER_FRAC)


def _pick_bucket(buckets):
    """Load-aware dispatch: the key with the shortest estimated wait (ties → fewest in-flight)."""
    loop = asyncio.get_running_loop()
    now = loop.time()
    return min(range(len(buckets)),
               key=lambda i: (buckets[i].est_wait(now), buckets[i].inflight, i))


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
