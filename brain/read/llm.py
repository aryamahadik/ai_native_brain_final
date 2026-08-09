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

def extend_deadline_to(epoch_seconds):
    """Extend (never shrink) the running deadline. Lets a late critical stage (the cited
    answer) claim a guaranteed runway regardless of front-half spend; no-op when unbounded."""
    global _deadline
    if _deadline is not None and epoch_seconds > _deadline:
        _deadline = epoch_seconds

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


def _is_openrouter(model):
    # OpenRouter serves the read-path reasoning model (nvidia/nemotron-3-super-...). Any
    # org/model SLUG that is NOT a NVIDIA build model (gpt-oss / kimi) routes to OpenRouter;
    # Mistral models have no slash and stay on Mistral.
    m = str(model or "")
    return ("/" in m) and not _is_gptoss(m) and not _is_kimi(m)


def _endpoint(model):
    if _is_openrouter(model):
        return config.OPENROUTER_API_URL
    if _is_nvidia(model):
        return config.NVIDIA_API_URL.rstrip("/") + "/chat/completions"
    return config.MISTRAL_API_URL


def _pick_key(model, override=None):
    """Bearer key for this model's provider. OpenRouter + NVIDIA use a single key each;
    Mistral round-robins the pool. Raises LLMError if the needed provider has no key."""
    if override:
        return override
    if _is_openrouter(model):
        if not getattr(config, "OPENROUTER_API_KEY", ""):
            raise LLMError("OPENROUTER_API_KEY not set — required for the Nemotron read-path "
                           "stages (set it in .env)")
        return config.OPENROUTER_API_KEY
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


def _apply_repair(parsed, repair):
    """Run a caller-supplied schema-repair callback over a successfully-parsed JSON
    payload. Small/cheap models drift on shape (the agentic jury already had to repair
    a measured ministral drift where `evidence_span` landed nested one level inside
    `stance` instead of at the schema's top level — see agentic/tools.py's
    `_judge_normalized`). `repair(parsed)` lets a NEW call site correct a KNOWN drift
    pattern instead of silently shipping a wrong-shaped answer. Any exception in
    `repair`, or a falsy/absent `repair`, returns the ORIGINAL parse unchanged — repair
    must never turn a good parse into a crash or a loss of data."""
    if repair is None:
        return parsed
    try:
        fixed = repair(parsed)
        return parsed if fixed is None else fixed
    except Exception:
        return parsed


def make_flex_repair(*expected_keys):
    """Build a `repair()` callback (for `complete(..., json_mode=True, repair=...)`) that
    promotes an EXPECTED top-level key found one level deeper back up to the top level —
    the single most common small-model drift pattern (see `_apply_repair`'s docstring).
    Never invents a value: only copies an EXISTING nested value up, and only when the top
    level is missing it. A no-op on anything that isn't a dict, or when nothing is missing."""
    def _repair(parsed):
        if not isinstance(parsed, dict) or not expected_keys:
            return parsed
        missing = [k for k in expected_keys if k not in parsed]
        if not missing:
            return parsed
        out = dict(parsed)
        for v in parsed.values():
            if isinstance(v, dict):
                for k in missing:
                    if k not in out and k in v:
                        out[k] = v[k]
        return out
    return _repair


def _messages(user, system):
    msgs = []
    if system:
        msgs.append({"role": "system", "content": system})
    msgs.append({"role": "user", "content": user})
    return msgs


def _body(model, messages, json_mode, max_tokens, temperature=None, top_p=None,
          reasoning_effort=None, stream=False, seed=None):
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
            "seed": config.LLM_SEED if seed is None else int(seed),    # reproducible at temp 0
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
            "seed": config.LLM_SEED if seed is None else int(seed),
            "chat_template_kwargs": {"thinking": True},
        }
        if stream:
            b["stream"] = True
    elif _is_openrouter(model):
        # OpenRouter (Nemotron 3 Super) — OpenAI-compatible. Reasoning via OpenRouter's unified
        # `reasoning: {effort}` param. Reuse the gpt-oss token discipline (thinking tokens count
        # against the completion budget, so floor the cap) + the determinism seed.
        b = {
            "model": model,
            "messages": messages,
            "temperature": temp,
            "top_p": config.GPTOSS_TOP_P if top_p is None else top_p,
            "max_tokens": min(max(int(max_tokens or config.GPTOSS_MAX_TOKENS),
                                  config.GPTOSS_MIN_OUTPUT_TOKENS), config.GPTOSS_MAX_TOKENS),
            "seed": config.LLM_SEED if seed is None else int(seed),
        }
        _eff = reasoning_effort or config.GPTOSS_REASONING_EFFORT
        if _eff:
            b["reasoning"] = {"effort": _eff}
        if stream:
            b["stream"] = True
    else:
        b = {
            "model": model,
            "messages": messages,
            "temperature": temp,
            "random_seed": config.LLM_SEED if seed is None else int(seed),  # fixed → reproducible (per-vote when votes>1)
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


# ── Mistral-jury check (kept isolated from the product chain) ───────────────────
def _is_mistral_jury(model):
    """True when the model is a Mistral La Plateforme model (no slash in slug) — the JURY tier
    still routes through Mistral's own key pool + AIMD scheduler below. Every OTHER read-path
    model (routing / decompose / hypothesize / synth / metric) now funnels through the product
    fallback chain in `brain.llm_core`."""
    return bool(model) and "/" not in str(model)


def _route_small(model, max_tokens, small):
    """D6 cheap-lane override: when a call site opts in (`small=True`) AND the lane is
    enabled (`config.SMALL_CALLS_ENABLED`), force the model to `config.SMALL_MODEL`
    (the chain primary — slash-ful, so it funnels through `brain.llm_core` like every
    other call; a slash-less `READ_SMALL_MODEL` pin reverts to the legacy Mistral-key-pool
    jury path for rollback) and default `max_tokens` to
    `config.SMALL_MAX_TOKENS` when the caller didn't specify one. `small=False` (the
    default) or the lane disabled → returns `(model, max_tokens)` UNCHANGED, so every
    existing caller is byte-identical."""
    if small and config.SMALL_CALLS_ENABLED:
        model = config.SMALL_MODEL
        if max_tokens is None:
            max_tokens = config.SMALL_MAX_TOKENS
    return model, max_tokens


# ── blocking single call (low-volume stages) ────────────────────────────────────
def complete(user, *, model, system=None, json_mode=False, max_tokens=None, key=None,
             temperature=None, top_p=None, reasoning_effort=None, timeout=None,
             small=False, repair=None, seed=None):
    """One blocking chat completion. EVERY model funnels through the product chain
    (`brain.llm_core.call_llm_with_fallback` — the ONE model: deepseek-v4-flash on DeepInfra).
    The single deliberate exception is the R5 Node-Jury: its slash-less slug
    (`config.JURY_MODEL`, default ministral-3b-2512) keeps the Mistral-key-pool path
    (specialized 3B swarm, independent keys/rate — so jury votes survive a primary-provider
    outage and stay cheap); an explicit slash-ful `READ_JURY_MODEL` pin folds the jury back
    into the chain.

    `small=True` (opt-in, default False) routes this ONE call to `SMALL_MODEL` (the same
    single model) regardless of `model=` — for genuinely small/structured calls
    (classification, ranking, dedup, short JSON/enum picks); see `_route_small`. `repair=` is
    an optional `dict -> dict` callback applied to a successful json_mode parse (see
    `_apply_repair` / `make_flex_repair`) to tolerate schema drift. `seed=` overrides the
    canonical fixed seed (per-vote samples use it).

    Returns parsed dict/list when json_mode=True, else the raw text string.
    Raises LLMError only after all retries are exhausted."""
    model, max_tokens = _route_small(model, max_tokens, small)
    messages = _messages(user, system)
    # NON-JURY → the product chain. Preserves the caller's JSON/timeout/effort/max_tokens.
    if not _is_mistral_jury(model):
        try:
            from .. import llm_core
        except Exception as e:
            raise LLMError(f"llm_core unavailable: {e}") from e
        try:
            text = llm_core.call_llm_with_fallback(
                messages,
                max_tokens=max_tokens,
                reasoning_effort=reasoning_effort,
                seed=config.LLM_SEED if seed is None else int(seed),
                json_mode=bool(json_mode),
                temperature=(config.LLM_TEMPERATURE if temperature is None else float(temperature)),
                top_p=(1.0 if top_p is None else float(top_p)),
                timeout=timeout,
            )
        except llm_core.LLMCoreError as e:
            raise LLMError(str(e)) from e
        if json_mode:
            parsed = parse_json(text)
            if parsed is None:
                raise LLMError(f"unparseable JSON: {str(text)[:160]}")
            return _apply_repair(parsed, repair)
        return text
    # LEGACY Mistral-jury path — survives ONLY for an explicit slash-less READ_JURY_MODEL/
    # READ_SMALL_MODEL pin (rollback). Both constants now default to the chain primary, so
    # the chain branch above is the daily path.
    use_json = json_mode
    last_err = None
    for attempt in range(config.LLM_MAX_RETRIES):
        _check_deadline()   # halt the whole run if it already blew its budget (don't start a new call)
        k = _pick_key(model, key)
        try:
            with httpx.Client(timeout=timeout or config.LLM_TIMEOUT) as c:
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
            key = None  # rotate Mistral key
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
            return _apply_repair(parsed, repair)
        return text
    raise LLMError(f"complete() exhausted {config.LLM_MAX_RETRIES} attempts: {last_err}")


def complete_safe(user, *, model, system=None, json_mode=False, max_tokens=None,
                  temperature=None, top_p=None, reasoning_effort=None, default=None,
                  small=False, repair=None):
    """complete() that swallows LLMError and returns `default` — for non-critical
    stages where degrading gracefully beats crashing the whole investigation.

    `small=`/`repair=` — see `complete()`; passed straight through."""
    try:
        # Thinking models (kimi) stream nothing in blocking mode until COMPLETE — the
        # generic 30s read timeout guaranteed this fallback failed exactly when it was
        # needed (stream hiccup → fallback timeout → template shipped). Give it the
        # model-appropriate budget instead.
        _to = config.KIMI_FALLBACK_TIMEOUT if _is_kimi(model) else None
        return complete(user, model=model, system=system, json_mode=json_mode,
                        max_tokens=max_tokens, temperature=temperature, top_p=top_p,
                        reasoning_effort=reasoning_effort, timeout=_to,
                        small=small, repair=repair)
    except LLMError as e:
        print(f"[llm] stream+fallback exhausted for {model}: {e}", flush=True)
        return default


# ── streaming completion (gpt-oss) — streams reasoning_content + content ─────────
def complete_stream(user, *, model, system=None, json_mode=False, max_tokens=None,
                    temperature=None, top_p=None, reasoning_effort=None,
                    on_reasoning=None, on_content=None, default=None,
                    small=False, repair=None):
    """Streaming chat completion. EVERY model streams through the product chain
    (`brain.llm_core.stream_llm_with_fallback` — the ONE model, DeepSeek V4 Flash on DeepInfra);
    only an explicit slash-less slug keeps the legacy Mistral path. Calls on_reasoning(delta) /
    on_content(delta) as tokens arrive; returns the final answer text (parsed if json_mode).
    On any stream failure the wrapper retries the chain BEFORE any content byte is emitted, and
    falls back to the blocking complete() only when the chain streams empty.

    `small=True` routes to the cheap ministral-3b lane (see `complete()` / `_route_small`);
    `repair=` tolerant-JSON callback applied to a successful json_mode parse."""
    model, max_tokens = _route_small(model, max_tokens, small)
    messages = _messages(user, system)
    if not _is_mistral_jury(model):
        try:
            from .. import llm_core
        except Exception as e:
            print(f"[llm] llm_core unavailable in stream: {e}", flush=True)
            return default
        try:
            text = llm_core.stream_llm_with_fallback(
                messages,
                on_reasoning=on_reasoning,
                on_content=on_content,
                max_tokens=max_tokens,
                reasoning_effort=reasoning_effort,
                seed=config.LLM_SEED,
                json_mode=bool(json_mode),
                temperature=(config.LLM_TEMPERATURE if temperature is None else float(temperature)),
                top_p=(1.0 if top_p is None else float(top_p)),
            )
        except llm_core.LLMCoreError:
            text = ""
        if text.strip():
            if json_mode:
                p = parse_json(text)
                return _apply_repair(p, repair) if p is not None else default
            return text
        # nothing streamed → one blocking attempt via the chain
        try:
            return complete(user, model=model, system=system, json_mode=json_mode,
                            max_tokens=max_tokens, temperature=temperature, top_p=top_p,
                            reasoning_effort=reasoning_effort, repair=repair)
        except LLMError:
            return default
    # LEGACY Mistral path — only for an explicit slash-less pin (rollback).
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
                        rc = delta.get("reasoning_content") or delta.get("reasoning")   # OpenRouter/Nemotron uses `reasoning`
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
                return _apply_repair(p, repair) if p is not None else default
            return text
        # nothing streamed → loop retries, then blocking fallback below
    try:
        return complete(user, model=model, system=system, json_mode=json_mode,
                        max_tokens=max_tokens, temperature=temperature, top_p=top_p,
                        reasoning_effort=reasoning_effort, repair=repair)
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


def _retry_after_header(r):
    """Parse a numeric Retry-After header → seconds (None when absent/unparseable)."""
    try:
        v = r.headers.get("retry-after")
        return float(v) if v else None
    except (TypeError, ValueError):
        return None


async def _acomplete(client, user, *, model, system, json_mode, max_tokens,
                     buckets, sem, seed=None, stats=None):
    """One async completion for the batch. Tolerant: returns parsed result or None.

    Phase 2: deadline-checked on EVERY attempt (the jury is ~99% of all LLM calls — it must
    honor the wall-clock HALT like every other path); load-aware key pick; token-bucket
    pacing with AIMD; all sleeps happen OUTSIDE the concurrency slot."""
    messages = _messages(user, system)
    use_json = json_mode
    for attempt in range(config.LLM_MAX_RETRIES):
        _check_deadline()                       # HaltError propagates → whole batch aborts
        idx = _pick_bucket(buckets)
        b = buckets[idx]
        await b.acquire()                       # deadline-aware (sliced) wait
        b.inflight += 1
        try:
            async with sem:                     # the slot covers ONLY the HTTP call
                try:
                    r = await client.post(config.MISTRAL_API_URL, headers=_headers(_KEYS[idx]),
                                          json=_body(model, messages, use_json, max_tokens,
                                                     seed=seed))
                except (httpx.TimeoutException, httpx.TransportError):
                    r = None
        finally:
            b.inflight -= 1
        if r is None:
            if stats is not None:
                stats["transport_errors"] = stats.get("transport_errors", 0) + 1
            await _dsleep(_backoff(attempt))
            continue
        if stats is not None:
            stats["sent"] = stats.get("sent", 0) + 1
        if r.status_code == 429:
            if stats is not None:
                stats["429"] = stats.get("429", 0) + 1
            b.on_429(_retry_after_header(r) or _backoff(attempt))
            continue                            # the park/backoff is inside the bucket — no slot held
        if r.status_code == 400 and use_json:
            use_json = False
            continue
        if r.status_code >= 500:
            await _dsleep(_backoff(attempt))
            continue
        if r.status_code >= 400:
            return None  # hard client error on one juror → drop this vote
        b.on_success()
        text = _content(r.json())
        return parse_json(text) if json_mode else text
    return None


async def _judge_batch_async(prompts, *, model, votes, system, json_mode, max_tokens,
                             on_progress, stats=None):
    buckets = [_KeyBucket(config.JURY_PER_KEY_RPS) for _ in _KEYS]
    # Adaptive concurrency (0 = auto): slots = aggregate bucket RPS × expected latency, so
    # the semaphore never under-feeds the buckets — the buckets stay the (429-safe) governor.
    conc = config.JURY_CONCURRENCY or int(
        max(1, config.JURY_PER_KEY_RPS * len(_KEYS) * config.JURY_CONC_LATENCY_SEC + 0.5))
    sem = asyncio.Semaphore(max(1, conc))
    results = [[None] * votes for _ in prompts]
    total = len(prompts) * votes
    done = 0
    done_lock = asyncio.Lock()

    async with httpx.AsyncClient(timeout=config.LLM_TIMEOUT) as client:
        async def one(i, v):
            nonlocal done
            # votes>1 → each vote gets its OWN seed so self-consistency is real samples,
            # not byte-identical repeats; votes==1 keeps the canonical seed (deterministic).
            seed = config.LLM_SEED + (v * config.JURY_VOTE_SEED_STRIDE if votes > 1 else 0)
            res = await _acomplete(client, prompts[i], model=model, system=system,
                                   json_mode=json_mode, max_tokens=max_tokens,
                                   buckets=buckets, sem=sem, seed=seed, stats=stats)
            results[i][v] = res
            if on_progress:
                async with done_lock:
                    done += 1
                    try:
                        on_progress(done, total)
                    except Exception:
                        pass

        tasks = [asyncio.create_task(one(i, v))
                 for i in range(len(prompts))
                 for v in range(votes)]
        try:
            await asyncio.gather(*tasks)
        except BaseException:
            # HaltError (or anything fatal) → cancel the in-flight fan-out CLEANLY, then
            # propagate so the investigation's graceful-halt path takes over.
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
    if stats is not None:
        stats["final_rates"] = [round(b.rate, 2) for b in buckets]
    return results


# Observability for the last jury batch (read-only after a batch): sent / 429 /
# transport_errors / final per-key AIMD rates. The stage card surfaces these.
LAST_JURY_STATS = {}


def judge_batch(prompts, *, model=None, votes=None, system=None, json_mode=True,
                max_tokens=None, on_progress=None):
    """Run the jury over `prompts`, `votes` times each.

    JURY tiers are the ONE deliberate small-call exception to the single-model brain: the
    slash-less default `config.JURY_MODEL` (ministral-3b-2512) takes the Mistral multi-key
    AIMD fan-out — independent keys/rates, immune to a primary-provider outage, ~1.5s for
    3 votes. Every OTHER read-path model (routing / decompose / hypothesize / agent / synth /
    metric — slash-ful) funnels through `complete()` → `brain.llm_core` → the ONE chain
    primary (DeepSeek V4 Flash on DeepInfra), with per-vote seeds. An explicit slash-ful
    READ_JURY_MODEL pin folds the jury back into the chain (rollback lane).

    Returns a list aligned with `prompts`; each entry is a list of `votes` results
    (parsed dict when json_mode, else text; None for any vote that failed). Never
    raises on individual failures — the reduce step tolerates Nones. HaltError (the
    investigation wall-clock budget) DOES propagate — the jury honors the HALT."""
    if not prompts:
        return []
    model = model or config.JURY_MODEL
    votes = votes or config.JURY_VOTES
    if "/" not in str(model):            # legacy Mistral-jury fan-out (explicit slash-less pin)
        if not _KEYS:
            raise LLMError("No Mistral API key configured for the jury")
        stats = {}
        try:
            return asyncio.run(_judge_batch_async(
                prompts, model=model, votes=votes, system=system, json_mode=json_mode,
                max_tokens=max_tokens, on_progress=on_progress, stats=stats))
        finally:
            # accumulate across cascade chunks / frontier waves within one investigation
            for k, v in stats.items():
                if isinstance(v, (int, float)) and isinstance(LAST_JURY_STATS.get(k), (int, float)):
                    LAST_JURY_STATS[k] = LAST_JURY_STATS[k] + v
                else:
                    LAST_JURY_STATS[k] = v
    return _judge_batch_primary(prompts, model=model, votes=votes, system=system,
                                json_mode=json_mode, max_tokens=max_tokens,
                                on_progress=on_progress)


def _judge_batch_primary(prompts, *, model, votes, system, json_mode, max_tokens, on_progress):
    """The single-model jury: `prompts` × `votes` threaded calls through `complete()` — every
    vote on the ONE brain (the product chain, DeepInfra by default). votes>1 keeps its
    per-vote seeds so the samples are genuine self-consistency votes (same design as the old
    Mistral fan-out); votes==1 keeps the canonical reproducible seed. A modest worker cap
    respects the gateway's per-account concurrency; the chain retries 429/5xx internally, so a
    failed vote surfaces as None and is counted as `vote_errors` downstream."""
    from concurrent.futures import ThreadPoolExecutor
    total = len(prompts) * votes
    results = [[None] * votes for _ in prompts]
    done, errs = [0], [0]
    done_lock = threading.Lock()

    def one(i, v):
        seed = config.LLM_SEED + (v * config.JURY_VOTE_SEED_STRIDE if votes > 1 else 0)
        try:
            results[i][v] = complete(prompts[i], model=model, system=system,
                                     json_mode=json_mode, max_tokens=max_tokens,
                                     reasoning_effort="none",   # temp-0 categorical pick — thinking is pure waste + would eat the 280-token budget
                                     seed=seed)
        except HaltError:
            raise
        except LLMError:
            errs[0] += 1
            results[i][v] = None
        with done_lock:
            done[0] += 1
            if on_progress:
                try:
                    on_progress(done[0], total)
                except Exception:
                    pass

    workers = max(1, min(total, config.JURY_CONCURRENCY or 8))
    executor = ThreadPoolExecutor(max_workers=workers)
    try:
        futures = [executor.submit(one, i, v)
                   for i in range(len(prompts)) for v in range(votes)]
        for f in futures:
            try:
                f.result()              # HaltError propagates → clean batch abort
            except HaltError:
                raise
            except Exception:
                pass
    finally:
        executor.shutdown(wait=False)
    # observability receipt for the stage card (same keys as the Mistral fan-out reports)
    LAST_JURY_STATS["sent"] = total - errs[0]
    LAST_JURY_STATS["transport_errors"] = errs[0]
    LAST_JURY_STATS["429"] = LAST_JURY_STATS.get("429", 0)
    LAST_JURY_STATS["final_rates"] = []
    return results


