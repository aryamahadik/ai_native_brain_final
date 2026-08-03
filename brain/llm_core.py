"""
brain.llm_core — the ONE reusable multi-provider client + fallback chain for every non-chat AI
call across the platform (initiatives, reports, pages, investigation, act, scraper, memory,
metric derivation, everything).

The chain (PRIMARY on Fireworks, FALLBACKS on OpenRouter):
    deepseek-ai/DeepSeek-V4-Flash-0731   (DeepInfra — the PRIMARY; see brain/provider.py)
      →  nvidia/nemotron-3-ultra-550b-a55b:free   (OpenRouter)
      →  nvidia/nemotron-3-super-120b-a12b:free   (OpenRouter)

Silent fallback: if a model errors BEFORE emitting content (429 key-limit, 5xx, timeout, or
bad response), the next model in the chain is tried transparently. Only the LAST model's
error propagates when the whole chain is down.

TWO PROVIDERS, ONE OpenAI-compatible shape — they differ in exactly THREE ways (all probed live,
2026-07-15; do not infer these from docs — Fireworks' own 400 message lists a WIDER union than the
model actually accepts):
  1. endpoint + key (FIREWORKS_API_KEY vs OPENROUTER_API_KEY)
  2. REASONING CONTROL — Fireworks takes a TOP-LEVEL `reasoning_effort` STRING and REJECTS
     OpenRouter's `reasoning:{...}` object (400 "Extra inputs are not permitted, field: 'reasoning'").
     OpenRouter is the mirror image. So the body is built per-provider, never shared.
  3. Fireworks' effort enum has NO 'minimal' (400s) and its 'adaptive' is MiniMax-only (400s).
     int/bool forms are rejected at the gateway ("expected 'string'") → there is NO token-budget
     form on Fireworks, unlike OpenRouter's `reasoning:{max_tokens:N}`.
Everything else llm_core sends is identical and VERIFIED on both: json_mode (response_format),
seed, top_p, temperature, max_tokens, streaming (Fireworks streams `delta.reasoning_content`,
OpenRouter `delta.reasoning` — the stream parser already reads either).

REASONING LEVEL OUTSIDE AI CHAT: pinned to MAX (`FIREWORKS_PRODUCT_EFFORT`) — the product surfaces
want the best reasoning, per an explicit product decision. A caller that deliberately turns thinking
OFF ('none'/'off') is still honored; every other caller-supplied level is RAISED to the pin. Knob:
LLMCORE_FIREWORKS_EFFORT. AI CHAT is excluded (below) — there the USER picks the level.

Excluded from this chain (intentionally):
  • AI CHAT — has its own selection UI + its own chain in server.py (`CHAT_FALLBACK_CHAIN`),
    where the user's chosen thinking level wins.
  • Mistral JURY (brain/read/llm.judge_batch) — a specialized 3B swarm with its own key pool
    and cannot be swapped for a general-purpose model.

Key handling: API keys are read LAZILY (never at import time) — several callers import this module
BEFORE `.env` is loaded, so snapshotting a key at import would leave it empty. Read per call.
"""
from __future__ import annotations

import json
import os
import re
import time
from typing import Any, Callable

import httpx

from . import provider


# ── The chain (order = capability descending) ───────────────────────────────────
# HEAD = the PRIMARY provider's model (`brain/provider.py` — DeepInfra by default).
# TAIL = the unchanged OpenRouter :free fallbacks. Switch the head with LLM_PROVIDER; the
# slug, URL, key env, output ceiling and reasoning shape all move with it.
DEEPSEEK_MODEL = provider.MODEL          # name kept: ~6 modules import it by this name
PRIMARY_MODEL = provider.MODEL           # preferred, provider-neutral alias
PRODUCT_CHAIN: list[str] = [
    PRIMARY_MODEL,
    "nvidia/nemotron-3-ultra-550b-a55b:free",
    "nvidia/nemotron-3-super-120b-a12b:free",
]

# Per-model REAL API caps. max_out = the model's ACTUAL max_completion_tokens.
# ⚠️ The primary's entry comes from the provider profile, NOT a literal — the ceiling is
# provider-specific (Fireworks 131,072 vs DeepInfra 65,536 for the SAME DeepSeek model) and
# DeepInfra returns HTTP 200 for an over-ceiling request then clamps silently, so a stale
# literal here truncates long generations with no error anywhere.
_MODEL_META: dict[str, dict[str, int]] = {
    PRIMARY_MODEL:                               {"context": provider.CONTEXT,
                                                  "max_out": provider.MAX_OUTPUT},
    "nvidia/nemotron-3-ultra-550b-a55b:free":     {"context": 1_000_000, "max_out":  65_536},
    "nvidia/nemotron-3-super-120b-a12b:free":     {"context": 1_000_000, "max_out": 262_144},
}
_DEFAULT_MAX_OUT = 32_768   # fallback for a model absent from the meta table

OPENROUTER_URL = provider.PROFILES["openrouter"]["url"]
FIREWORKS_URL = provider.CHAT_URL        # name kept for back-compat; value = the ACTIVE primary URL

# The primary provider's accepted `reasoning_effort` enum, from the profile.
FIREWORKS_EFFORTS = provider.EFFORTS      # back-compat name
PRIMARY_EFFORTS = provider.EFFORTS
# Reasoning level for every NON-CHAT product call (see module docstring). Pinned MAX.
FIREWORKS_PRODUCT_EFFORT = provider.PRODUCT_EFFORT
# PERF (#8): a stable Fireworks prompt-cache affinity key for the product chain (investigation
# synthesize/hypothesize/debate/metric, initiatives, reports, …). §0ax measured that WITHOUT it
# Fireworks round-robins replicas and re-prefills our stable system prefix on EVERY call (cached=0),
# a ~2.3× first-token cost; the `user` field pins the account's cached prefix to one replica (99.99%
# reuse) — it sends NO real user id and Fireworks isolates caches per account. Distinct from the chat
# lane's key ('atmos-chat', §0ax) so the two prompt families don't evict each other. '' disables.
FIREWORKS_CACHE_KEY = os.environ.get("LLMCORE_FIREWORKS_CACHE_KEY", "atmos-product")
DEFAULT_TIMEOUT = float(os.environ.get("LLMCORE_TIMEOUT", "90"))
DEFAULT_RETRIES_PER_MODEL = int(os.environ.get("LLMCORE_RETRIES_PER_MODEL", "2"))   # 429/5xx before falling to next
RETRY_BASE_SEC = float(os.environ.get("LLMCORE_RETRY_BASE", "1.5"))


class LLMCoreError(RuntimeError):
    """Raised only when the ENTIRE chain (every model × every retry) failed."""


# ── provider routing ────────────────────────────────────────────────────────────
def _provider_for(model: str) -> str:
    """Which provider serves `model`. DECLARED, never inferred from the slug shape.

    The old rule ("starts with accounts/" = Fireworks, any other slash = OpenRouter) cannot
    decide this any more: DeepInfra addresses the primary as `deepseek-ai/DeepSeek-V4-Flash-0731`,
    which is shaped exactly like an OpenRouter slug. Under that rule the primary would have been
    given OpenRouter's key and its `reasoning:{...}` body — a hard 400 on a string-effort gateway.

    Order matters: the ACTIVE primary wins first (whatever its slug looks like), then an
    unambiguous legacy Fireworks path, then the OpenRouter fallback family."""
    m = str(model or "")
    if m == provider.MODEL:
        return provider.PRIMARY
    if m.startswith("accounts/"):          # unambiguous Fireworks addressing
        return "fireworks"
    return "openrouter"


def is_primary(model: str) -> bool:
    """True when `model` is served by the PRIMARY provider (vs the OpenRouter fallbacks)."""
    return _provider_for(model) != "openrouter"


# Back-compat: this used to mean "served by the string-effort primary gateway", which is exactly
# what is_primary means now. Kept so no caller has to change.
is_fireworks = is_primary


# ── key + endpoint ──────────────────────────────────────────────────────────────
def _api_key(model: str = "") -> str:
    """Read the provider key for `model` LAZILY — never at module import (would snapshot pre-dotenv)."""
    return provider.api_key(_provider_for(model))


def _key_name(model: str = "") -> str:
    return provider.profile(_provider_for(model))["key_env"]


def _endpoint(model: str) -> str:
    return provider.chat_url(_provider_for(model))


def __getattr__(name: str):
    """Some legacy imports do `llm_core.API_KEY` — return the LIVE value (OpenRouter's, the
    historical meaning of that name)."""
    if name == "API_KEY":
        return _api_key()
    raise AttributeError(name)


def _headers(model: str = "") -> dict:
    # Attribution headers are an OpenRouter-only concern; the profile owns that flag.
    return provider.headers(_provider_for(model))


# Extra completion budget granted ON TOP of the caller's max_tokens when thinking is ON.
# WHY (measured, and it fails SILENTLY): reasoning tokens are billed against the COMPLETION budget,
# so a small max_tokens is spent THINKING and the answer comes back empty. Live on
# deepseek-v4-flash-0731 at reasoning_effort=max, one fixed classify prompt:
#     max_tokens=60  -> reasoning 85 chars, content '{}'          <-- valid JSON, NO answer
#     max_tokens=150 -> reasoning 39 chars, content '{"s":"negative"}'
# and `finish_reason` is **"stop"** in BOTH cases, so nothing downstream can tell the difference.
# Reasoning length is also highly variable (measured 405-6209 chars ≈ 100-1550 tokens on a harder
# prompt), so a 160-token caller is not merely at risk — it is the common case for a hard input.
# ~18 call sites pass max_tokens <= 400 (act/people, memory/profile, read/decompose, read/scope …).
# This is the §0bc "a 400-token budget for a model that must think" defect, and it PRE-DATES the
# provider swap — `LLMCORE_FIREWORKS_EFFORT` has defaulted to 'max' since §0aw.
# HEADROOM rather than read/llm.py's flat 6000-token FLOOR on purpose: a floor discards the caller's
# intent (a 160-token cap means "answer briefly"), while headroom gives thinking its own room and
# leaves the answer budget exactly as the caller set it. Still clamped by the provider ceiling.
REASONING_HEADROOM = int(os.environ.get("LLMCORE_REASONING_HEADROOM", "2048"))


def _cap_max_tokens(model: str, requested: int | None, reasoning_on: bool = False) -> int:
    """Clamp the caller's max_tokens to the model's REAL cap, plus thinking headroom.

    `reasoning_on` adds REASONING_HEADROOM so thinking cannot eat the answer (see above)."""
    meta = _MODEL_META.get(model) or {}
    cap = int(meta.get("max_out") or _DEFAULT_MAX_OUT)
    if requested is None or requested <= 0:
        return cap
    want = int(requested) + (REASONING_HEADROOM if reasoning_on else 0)
    return min(want, cap)


def _product_effort(reasoning_effort: str | None, model: str = "") -> str:
    """The reasoning level for a NON-CHAT product call.

    Product decision: everything outside AI chat reasons at MAX (`provider.PRODUCT_EFFORT`). An
    explicit OFF from the caller is still honored — 'thinking at max' must not switch thinking ON
    where a caller deliberately disabled it (e.g. a pure writing/formatting pass). Any other
    caller level is RAISED to the pin. This also keeps a level the gateway would reject
    (Fireworks 400s on 'minimal') or silently ignore (DeepInfra accepts any string) off the wire."""
    if str(reasoning_effort or "").strip().lower() in ("off", "none", "disabled", "false"):
        return "none"
    return provider.normalize_effort(provider.PRODUCT_EFFORT,
                                     default="max", name=_provider_for(model))


_fireworks_effort = _product_effort          # back-compat alias


def _build_body(model: str, messages: list, *, max_tokens: int | None,
                reasoning_effort: str | None, seed: int | None,
                json_mode: bool, temperature: float, top_p: float,
                stream: bool, extra: dict | None) -> dict:
    # REASONING — the one genuinely provider-specific field (see module docstring). The two shapes
    # are mutually fatal, so the profile writes it rather than an if-ladder here. Resolved BEFORE
    # the body so max_tokens can be given thinking headroom (see _cap_max_tokens).
    _pname = _provider_for(model)
    _eff = _product_effort(reasoning_effort, model)
    _thinking = _eff != "none"
    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "top_p": top_p,
        "max_tokens": _cap_max_tokens(model, max_tokens, _thinking),
        "stream": bool(stream),
    }
    provider.apply_reasoning(body, _eff, on=_thinking, name=_pname)
    # PERF (#8): prompt-cache affinity — setdefault so an explicit spec value always wins.
    if provider.profile(_pname)["cache_key"] and FIREWORKS_CACHE_KEY:
        body.setdefault("user", FIREWORKS_CACHE_KEY)
    if seed is not None:
        body["seed"] = int(seed)
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    if isinstance(extra, dict):
        # caller-supplied raw body params (e.g. structured_outputs, stop, response_format override)
        body.update(extra)
    return body


def _is_retryable(status: int) -> bool:
    return status in (429, 500, 502, 503, 504)


# ── ONE model, blocking ─────────────────────────────────────────────────────────
def call_llm(model: str, messages: list, *,
             max_tokens: int | None = None,
             reasoning_effort: str | None = "medium",
             seed: int | None = None,
             json_mode: bool = False,
             temperature: float = 0.0,
             top_p: float = 1.0,
             timeout: float | None = None,
             extra: dict | None = None) -> str:
    """One blocking call to `model` on OpenRouter. Returns the assistant text (empty string
    if content is empty). Raises `LLMCoreError` on any HTTP/transport/parse failure that
    survives DEFAULT_RETRIES_PER_MODEL retries — the caller (`call_llm_with_fallback`) then
    moves to the next model in the chain."""
    if not _api_key(model):
        raise LLMCoreError(f"{_key_name(model)} not set in environment")
    body = _build_body(model, messages, max_tokens=max_tokens,
                       reasoning_effort=reasoning_effort, seed=seed,
                       json_mode=json_mode, temperature=temperature,
                       top_p=top_p, stream=False, extra=extra)
    _timeout = httpx.Timeout(connect=10.0, read=float(timeout or DEFAULT_TIMEOUT),
                             write=10.0, pool=10.0)
    # Was reasoning actually REQUESTED on the wire? Derive it from the BODY, not the caller's
    # argument: `_fireworks_effort` raises a caller's level to the product pin, and `None` means
    # "reason at the pin" on Fireworks but "no reasoning field" on OpenRouter.
    reasoning_on = bool(body.get("reasoning")) or str(body.get("reasoning_effort") or "none").lower() != "none"
    last_err: str = ""
    with httpx.Client(timeout=_timeout) as c:
        for attempt in range(max(1, DEFAULT_RETRIES_PER_MODEL + 1)):
            try:
                r = c.post(_endpoint(model), headers=_headers(model), json=body)
            except (httpx.TimeoutException, httpx.TransportError) as e:
                last_err = f"{type(e).__name__}: {e}"
                if attempt < DEFAULT_RETRIES_PER_MODEL:
                    time.sleep(RETRY_BASE_SEC * (attempt + 1))
                    continue
                raise LLMCoreError(f"{model} transport: {last_err}") from e
            if r.status_code == 200:
                try:
                    d = r.json()
                    choice = (d.get("choices") or [{}])[0] or {}
                    msg = choice.get("message") or {}
                    content = (msg.get("content") or "").strip()
                    # Fireworks names it reasoning_content, OpenRouter reasoning (see module docstring).
                    reasoned = bool(msg.get("reasoning_content") or msg.get("reasoning"))
                    finish = choice.get("finish_reason")
                except Exception as e:
                    raise LLMCoreError(f"{model} parse: {type(e).__name__}") from e
                # TRUNCATED MID-REASONING (measured on Fireworks/DeepSeek, 2026-07-26): when max_tokens
                # runs out BEFORE the model closes its chain-of-thought, the provider emits NO reasoning
                # field at all and returns the RAW partial CoT in `content` — indistinguishable from an
                # answer to every caller downstream, which is how "We are given a document…" ended up
                # written into Pages blocks. Reject it so the chain falls to the next model instead.
                # Deliberately NARROW: a completion that CLOSED its reasoning carries the reasoning field
                # (a `length` cut there is a genuine partial ANSWER → kept), and a reasoning-off call
                # never has one (→ kept).
                if finish == "length" and reasoning_on and not reasoned and content:
                    raise LLMCoreError(f"{model}: truncated during reasoning "
                                       f"(max_tokens={body.get('max_tokens')}) — content is chain-of-thought")
                return content
            if _is_retryable(r.status_code) and attempt < DEFAULT_RETRIES_PER_MODEL:
                last_err = f"HTTP {r.status_code}"
                time.sleep(RETRY_BASE_SEC * (attempt + 1))
                continue
            # non-retryable OR retries exhausted → propagate a short error (body-scrubbed)
            raise LLMCoreError(f"{model} HTTP {r.status_code}")
    raise LLMCoreError(f"{model}: exhausted retries ({last_err})")


# ── the CHAIN, blocking ─────────────────────────────────────────────────────────
def call_llm_with_fallback(messages: list, *,
                           max_tokens: int | None = None,
                           reasoning_effort: str | None = "medium",
                           seed: int | None = None,
                           json_mode: bool = False,
                           temperature: float = 0.0,
                           top_p: float = 1.0,
                           timeout: float | None = None,
                           extra: dict | None = None,
                           chain: list[str] | None = None,
                           return_model: bool = False) -> str | tuple[str, str]:
    """Try each model in the chain (default `PRODUCT_CHAIN`). Returns the FIRST non-empty
    answer. Silently walks past a model that errors or returns empty; the fallback is
    server-log-only (never a visible surface). If EVERY model in the chain fails, raises
    `LLMCoreError` with the last model's error.

    With `return_model=True`, returns `(content, model_used)` so the caller can attribute /
    log which model actually answered.
    """
    order = list(chain) if chain else list(PRODUCT_CHAIN)
    last_err: str = "chain empty"
    for i, model in enumerate(order):
        try:
            content = call_llm(model, messages, max_tokens=max_tokens,
                               reasoning_effort=reasoning_effort, seed=seed,
                               json_mode=json_mode, temperature=temperature,
                               top_p=top_p, timeout=timeout, extra=extra)
        except LLMCoreError as e:
            last_err = str(e)
            print(f"[llm_core] {model} failed → falling back "
                  f"({'next' if i + 1 < len(order) else 'chain exhausted'}) — {last_err}",
                  flush=True)
            continue
        if content:
            return (content, model) if return_model else content
        # empty content — treat like a soft failure, try next model
        print(f"[llm_core] {model} returned empty → falling back", flush=True)
        last_err = f"{model} empty response"
    raise LLMCoreError(f"every model in the chain failed: {last_err}")


# ── ONE model, streaming ────────────────────────────────────────────────────────
def stream_llm(model: str, messages: list, *,
               on_reasoning: Callable[[str], None] | None = None,
               on_content: Callable[[str], None] | None = None,
               max_tokens: int | None = None,
               reasoning_effort: str | None = "medium",
               seed: int | None = None,
               json_mode: bool = False,
               temperature: float = 0.0,
               top_p: float = 1.0,
               timeout: float | None = None,
               extra: dict | None = None) -> str:
    """Stream one model. Calls `on_reasoning(delta)` for `reasoning`/`reasoning_content` and
    `on_content(delta)` for `content` deltas. Returns the assembled content string. Raises
    `LLMCoreError` on failure — caller may retry with the next model via the fallback wrapper."""
    if not _api_key(model):
        raise LLMCoreError(f"{_key_name(model)} not set in environment")
    body = _build_body(model, messages, max_tokens=max_tokens,
                       reasoning_effort=reasoning_effort, seed=seed,
                       json_mode=json_mode, temperature=temperature,
                       top_p=top_p, stream=True, extra=extra)
    _timeout = httpx.Timeout(connect=10.0, read=float(timeout or DEFAULT_TIMEOUT),
                             write=10.0, pool=10.0)
    buf: list[str] = []
    try:
        with httpx.Client(timeout=_timeout) as c:
            with c.stream("POST", _endpoint(model), headers=_headers(model), json=body) as r:
                if r.status_code != 200:
                    r.read()
                    raise LLMCoreError(f"{model} HTTP {r.status_code}")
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
                    delta = (d.get("choices") or [{}])[0].get("delta") or {}
                    rc = delta.get("reasoning") or delta.get("reasoning_content")
                    if rc and on_reasoning:
                        try: on_reasoning(rc)
                        except Exception: pass
                    ct = delta.get("content")
                    if ct:
                        buf.append(ct)
                        if on_content:
                            try: on_content(ct)
                            except Exception: pass
    except (httpx.TimeoutException, httpx.TransportError) as e:
        raise LLMCoreError(f"{model} transport: {type(e).__name__}") from e
    return "".join(buf).strip()


# ── the CHAIN, streaming ────────────────────────────────────────────────────────
def stream_llm_with_fallback(messages: list, *,
                             on_reasoning: Callable[[str], None] | None = None,
                             on_content: Callable[[str], None] | None = None,
                             max_tokens: int | None = None,
                             reasoning_effort: str | None = "medium",
                             seed: int | None = None,
                             json_mode: bool = False,
                             temperature: float = 0.0,
                             top_p: float = 1.0,
                             timeout: float | None = None,
                             extra: dict | None = None,
                             chain: list[str] | None = None,
                             return_model: bool = False) -> str | tuple[str, str]:
    """Streaming variant of `call_llm_with_fallback`. Falls back only BEFORE any content
    byte has been forwarded to `on_content` (splicing two streams into the same UI event
    would produce two answers glued together — same rule as the AI-chat lane).

    The wrapper enforces this by buffering `on_content` calls until the model emits its
    first byte; once forwarded, further errors from that model propagate."""
    order = list(chain) if chain else list(PRODUCT_CHAIN)
    last_err: str = "chain empty"
    for i, model in enumerate(order):
        emitted_content = False

        def _oc(delta, _m=model):
            nonlocal emitted_content
            emitted_content = True
            if on_content:
                try: on_content(delta)
                except Exception: pass

        def _or(delta, _m=model):
            if on_reasoning:
                try: on_reasoning(delta)
                except Exception: pass

        try:
            text = stream_llm(model, messages,
                              on_reasoning=_or, on_content=_oc,
                              max_tokens=max_tokens, reasoning_effort=reasoning_effort,
                              seed=seed, json_mode=json_mode, temperature=temperature,
                              top_p=top_p, timeout=timeout, extra=extra)
        except LLMCoreError as e:
            last_err = str(e)
            if emitted_content:
                # partial answer already streamed to the caller — cannot splice a second attempt
                raise
            print(f"[llm_core:stream] {model} failed → falling back "
                  f"({'next' if i + 1 < len(order) else 'chain exhausted'}) — {last_err}",
                  flush=True)
            continue
        if text:
            return (text, model) if return_model else text
        if emitted_content:
            # unlikely (stream emitted bytes but returned empty) — treat as success anyway
            return ("", model) if return_model else ""
        print(f"[llm_core:stream] {model} returned empty → falling back", flush=True)
        last_err = f"{model} empty response"
    raise LLMCoreError(f"every model in the chain failed: {last_err}")


# ── JSON convenience ────────────────────────────────────────────────────────────
_FENCE_RX = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL)


def parse_json_lenient(text: str) -> Any:
    """Best-effort parse of an LLM string into dict/list. Handles clean JSON, ```json fences,
    and prose surrounding the outermost {…} / […]. Returns None on hopeless input."""
    if text is None or isinstance(text, (dict, list)):
        return text
    s = str(text).strip()
    if not s:
        return None
    m = _FENCE_RX.search(s)
    if m:
        s = m.group(1).strip()
    try:
        return json.loads(s)
    except Exception:
        pass
    for o, c in (("{", "}"), ("[", "]")):
        i, j = s.find(o), s.rfind(c)
        if 0 <= i < j:
            try:
                return json.loads(s[i:j + 1])
            except Exception:
                continue
    return None


def call_llm_json(messages: list, **kwargs) -> Any:
    """`call_llm_with_fallback` with json_mode=True + lenient parsing. Returns dict/list or None."""
    kwargs.setdefault("json_mode", True)
    kwargs["return_model"] = False
    try:
        text = call_llm_with_fallback(messages, **kwargs)
    except LLMCoreError:
        return None
    return parse_json_lenient(text)
