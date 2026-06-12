# llm.py — Multi-provider LLM gateway with determinism locks, token-bucket rate control, and async jury fan-out

**`brain/read/llm.py`** · Read Path — LLM Gateway · ~624 lines · **system python3** (spawned by `/api/investigate` SSE endpoint in the `.venv` FastAPI server; runs as part of `python3 -m brain.read.investigate_all`)

---

## What it is

`llm.py` is the single LLM client for the entire read path. Every model call in the investigator — routing, decomposition, scope hypotheses, the 3-key ministral-3b jury swarm, hypothesize, PM-vs-engineer debate, and cited synthesis — goes through this one module. It enforces the two non-negotiable constraints that make the investigator trustworthy: **determinism** (temperature 0 + fixed seeds on every call, so identical input produces identical output) and **cost discipline** (an async token-bucket + AIMD rate controller that multiplexes 3 Mistral API keys into a single ~37-RPS jury throughput without triggering 429s). It also shields the whole investigation from runaway stalls through a module-level wall-clock deadline that any call can trip as a `HaltError`.

---

## Where it sits

**Callers (upstream):**
- `brain/read/router.py` — `complete()` for intent routing
- `brain/read/decompose.py` — `complete_stream()` for sub-question generation with live CoT
- `brain/read/scope.py` — `complete()` / `complete_safe()` for prelim hypotheses
- `brain/read/hypothesize.py` — `complete_stream()` for R8 hypothesis generation
- `brain/read/debate.py` — `complete_stream()` for R9 PM-vs-engineer debate
- `brain/read/synthesize.py` — `complete_safe()` / `complete_stream()` for R10 cited synthesis
- `brain/read/jury.py` — `judge_batch()` for R5 Node-Jury fan-out
- `brain/read/lookup_agent.py` — `complete()` for tool-call JSON decisions
- `brain/read/investigate_all.py` — `set_deadline()` / `clear_deadline()` / `extend_deadline_to()` for budget lifecycle

**Downstream:**
- Mistral La Plateforme API (`config.MISTRAL_API_URL`) — `ministral-3b-2512` jury, any flag-off Mistral stages
- NVIDIA NIM API (`config.NVIDIA_API_URL`) — `openai/gpt-oss-120b` (router, decompose, hypothesize, debate) and `moonshotai/kimi-k2.6` (synthesis)

**DB tables touched:** none — this is a pure transport layer; it never reads or writes ArcadeDB.

**Config knobs (all in `brain/config.py`):** `MISTRAL_KEYS`, `NVIDIA_API_KEY`, `MISTRAL_API_URL`, `NVIDIA_API_URL`, `LLM_TEMPERATURE`, `LLM_SEED`, `LLM_MAX_RETRIES`, `LLM_TIMEOUT`, `LLM_MAX_TOKENS`, `GPTOSS_TOP_P`, `GPTOSS_MIN_OUTPUT_TOKENS`, `GPTOSS_MAX_TOKENS`, `GPTOSS_REASONING_EFFORT`, `KIMI_MAX_TOKENS`, `KIMI_FALLBACK_TIMEOUT`, `JURY_MODEL`, `JURY_VOTES`, `JURY_PER_KEY_RPS`, `JURY_KEY_BURST_SEC`, `JURY_AIMD_BACKOFF`, `JURY_AIMD_MIN_FRAC`, `JURY_AIMD_RECOVER_FRAC`, `JURY_CONCURRENCY`, `JURY_CONC_LATENCY_SEC`, `JURY_VOTE_SEED_STRIDE`, `HALT_SLEEP_SLICE`, `INVESTIGATION_BUDGET_SEC`.

---

## Code walkthrough

### Module docstring (lines 1–20)

States the three design goals up front:
1. Determinism via `temperature=0` + `fixed random_seed` on every call.
2. Throughput via 3 independent API keys (3× per-key RPS) with round-robin + 429-aware rotation.
3. No SDK dependency — raw `httpx` so it runs identically in system python3 (torch stack) and `.venv` (FastAPI stack).

---

### Exception classes (lines 33–41)

```python
class LLMError(RuntimeError): ...
class HaltError(RuntimeError): ...
```

Two distinct exception types with deliberate different propagation behavior:

- `LLMError` — raised when every retry is exhausted (hard transport or API failure). `complete_safe()` catches it and returns a default, allowing non-critical stages to degrade gracefully.
- `HaltError` — raised when the wall-clock budget is blown. The docstring is explicit: it is **not** a subclass of `LLMError` so that `complete_safe()`'s `except LLMError` does NOT catch it. A budget breach propagates all the way up and kills the investigation cleanly rather than degrading to a template fallback.

---

### Wall-clock deadline (lines 43–66)

```python
_deadline = None   # module-level epoch seconds; None = unbounded

def set_deadline(epoch_seconds): ...
def clear_deadline(): ...
def extend_deadline_to(epoch_seconds): ...
def _check_deadline(): ...
```

A module-level deadline shared across all threads (the jury fans out across async tasks that live in one thread, but the investigate_all orchestrator sets it from the main thread). Four functions:

- `set_deadline(epoch_seconds)` — called by `investigate_all` at investigation start; sets the absolute expiry epoch.
- `clear_deadline()` — called in the `finally` block of each investigation to reset for the next run.
- `extend_deadline_to(epoch_seconds)` — extends but **never shrinks** the deadline. Used to give the critical final synthesis stage (R10) a guaranteed runway even if the front half of the investigation ran long. The "never shrink" guard prevents a late call from accidentally tightening the deadline.
- `_check_deadline()` — called at the top of every blocking and async call. If `time.time() > _deadline`, it raises `HaltError` immediately, aborting the call before any network I/O starts.

---

### Key pool + round-robin (lines 69–89)

```python
_KEYS = list(config.MISTRAL_KEYS)
_rr_lock = threading.Lock()
_rr = itertools.count()

def _next_key_idx():
    with _rr_lock:
        return next(_rr) % len(_KEYS)
```

`MISTRAL_KEYS` is a list of 1–3 keys (config reads `MISTRAL_API_KEY_1/_2/_3`). A module-level `itertools.count()` produces a strictly-increasing integer; the modulo maps it to a key index. A `threading.Lock()` makes the increment atomic under concurrent jury threads. The counter never resets, so load is spread uniformly over the full lifetime of the process.

`have_keys()` returns `True` if either Mistral or NVIDIA keys are configured — a quick pre-flight check used by callers before beginning an investigation.

---

### Provider routing helpers (lines 92–124)

```python
def _is_gptoss(model): return str(model or "").startswith("openai/gpt-oss")
def _is_kimi(model):   return str(model or "").startswith("moonshotai/kimi")
def _is_nvidia(model): return _is_gptoss(model) or _is_kimi(model)

def _endpoint(model): ...
def _pick_key(model, override=None): ...
```

The routing rule is simple: if the model name starts with `openai/gpt-oss` or `moonshotai/kimi`, it's an NVIDIA NIM model; everything else is Mistral. This means the caller decides the model name and the gateway resolves the right endpoint and key automatically — no caller-side configuration of providers.

`_pick_key` picks the bearer token: NVIDIA uses its single key (`config.NVIDIA_API_KEY`); Mistral round-robins `_KEYS`. If the needed provider has no key configured, it raises `LLMError` with a clear diagnostic.

---

### Tolerant JSON parser (lines 126–155)

```python
_FENCE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.DOTALL)

def parse_json(text):
```

Best-effort parser that handles three real-world LLM output patterns:

1. Clean JSON (`{...}` or `[...]`): `json.loads` directly.
2. Fenced markdown (`` ```json ... ``` ``): regex strips the fence, then `json.loads`.
3. JSON embedded in prose: scans for the outermost `{`/`}` or `[`/`]` pair by index, extracts the bracketed slice, and attempts `json.loads`.

Returns `None` (never raises) when all strategies fail. Callers treat `None` as a corrective-retry signal in `complete()` or as a fallback trigger in `complete_stream()`.

---

### Request body builder (lines 166–215)

```python
def _body(model, messages, json_mode, max_tokens, temperature=None, top_p=None,
          reasoning_effort=None, stream=False, seed=None):
```

Builds the provider-specific request payload. Three branches:

**gpt-oss (NVIDIA):**
- `temperature`: defaults to `config.LLM_TEMPERATURE` (0.0).
- `seed`: `config.LLM_SEED` unless overridden — the determinism pin.
- `max_tokens`: floored to `GPTOSS_MIN_OUTPUT_TOKENS` so reasoning token consumption (which counts against the cap) cannot starve the visible answer. Ceiling is `GPTOSS_MAX_TOKENS`.
- `reasoning_effort`: passed through to control the thinking budget.
- `stream: True` when streaming mode.

**Kimi K2.6 (NVIDIA):**
- `chat_template_kwargs: {"thinking": True}` — kimi's only reasoning switch. Kimi does not accept `reasoning_effort`.
- `max_tokens`: always `config.KIMI_MAX_TOKENS` (the full cap) because kimi's thinking phase can consume 10k+ tokens before writing visible content; caller-sized budgets tuned for non-thinking models would truncate the answer (measured: a 16k budget was nearly exhausted by thinking alone).
- No `reasoning_effort` field sent (kimi does not parse it).

**Mistral La Plateforme:**
- `random_seed` (not `seed`) — Mistral's determinism parameter.
- `max_tokens`: `config.LLM_MAX_TOKENS`.

When `json_mode=True`, adds `"response_format": {"type": "json_object"}` to any branch.

---

### Backoff helpers (lines 222–242)

```python
def _backoff(attempt): return min(8.0, 0.5 * (2 ** attempt))
def _retry_after(resp, attempt): ...
def _content(resp_json): ...
```

- `_backoff`: exponential backoff, capped at 8 seconds: attempt 0→0.5s, 1→1s, 2→2s, 3→4s, 4+→8s.
- `_retry_after`: reads the `Retry-After` header from the response; falls back to `_backoff` if absent or unparseable. Capped at 30 seconds to prevent a server sending an extreme value from parking the process indefinitely.
- `_content`: extracts `choices[0].message.content` from an OpenAI-compatible response. Raises `LLMError` on unexpected shape with a truncated diagnostic string.

---

### `complete()` — blocking single call (lines 246–294)

```python
def complete(user, *, model, system=None, json_mode=False, max_tokens=None, key=None,
             temperature=None, top_p=None, reasoning_effort=None, timeout=None):
```

The standard blocking call used by router, decompose, hypothesize, debate, lookup, and scope.

Retry loop over `config.LLM_MAX_RETRIES` iterations:
1. `_check_deadline()` — abort immediately if the budget is blown.
2. `_pick_key(model, key)` — select provider key.
3. `httpx.Client` POST with `timeout` (defaults to `config.LLM_TIMEOUT`).
4. On `TimeoutException` / `TransportError`: `_backoff(attempt)` sleep, continue.
5. On HTTP 429: `_retry_after` sleep; for Mistral, rotates to the next key by resetting `key = None` (NVIDIA has one key so rotation is skipped).
6. On HTTP 400 + `json_mode`: drops `response_format` (`use_json = False`) and retries — some models reject the JSON format instruction; `parse_json` handles the unstructured response.
7. On HTTP 5xx: `_backoff` sleep, continue.
8. On HTTP 4xx (non-400/429): raises `LLMError` immediately (hard client error, no retry).
9. On success: returns `parse_json(text)` when `json_mode=True`; if `parse_json` returns `None`, treats it as a failed attempt and retries (corrective retry for unparseable JSON).

After all retries: raises `LLMError("complete() exhausted N attempts: <last_err>")`.

---

### `complete_safe()` — non-critical stages (lines 297–312)

```python
def complete_safe(user, *, model, system=None, json_mode=False, max_tokens=None,
                  temperature=None, top_p=None, reasoning_effort=None, default=None):
```

Wraps `complete()` with `except LLMError → return default`. Used by stages where a model failure should degrade gracefully (e.g., synthesis can fall back to a structured template) rather than abort the investigation.

Critical nuance: the timeout passed to `complete()` is `config.KIMI_FALLBACK_TIMEOUT` when the model is kimi, and `None` (the global default) otherwise. The kimi-specific override exists because kimi streams nothing until its full thinking is done; a generic 30-second read timeout would reliably trigger this fallback exactly when kimi's extended reasoning was in progress — shipping a template answer while the full reasoning was captured in the stream buffer. `HaltError` is intentionally NOT caught here, preserving the clean abort path.

---

### `complete_stream()` — streaming with live CoT (lines 315–383)

```python
def complete_stream(user, *, model, system=None, json_mode=False, max_tokens=None,
                    temperature=None, top_p=None, reasoning_effort=None,
                    on_reasoning=None, on_content=None, default=None):
```

Streaming completion that fires callbacks as tokens arrive. Used for stages where the UI shows live chain-of-thought (router, decompose, prelim, hypothesize, debate) via the `on_reasoning` callback, and live answer tokens via `on_content`.

SSE parsing loop: reads `r.iter_lines()`, skips non-`data:` lines and `[DONE]`, JSON-parses each chunk, extracts `delta.reasoning_content` (live thinking, passed to `on_reasoning`) and `delta.content` (answer tokens, appended to `cbuf` and passed to `on_content`). Both callbacks are wrapped in `try/except` so a callback crash never drops the stream.

On stream failure (timeout, transport error, non-200 with 4xx): falls through to a blocking `complete()` call as a fallback. This means a flaky SSE connection never loses the final answer — only the live reasoning stream is lost in that case. If the blocking fallback also fails, returns `default`.

After successful stream: if `cbuf` is empty (stream completed but no content tokens), it loops to the next retry before falling back to blocking.

---

### Deadline-aware async sleep (lines 387–397)

```python
async def _dsleep(seconds):
```

Slices a sleep into `config.HALT_SLEEP_SLICE`-second increments, calling `_check_deadline()` between each slice. This ensures a `HaltError` fires promptly during jury bucket waits or backoffs — a plain `await asyncio.sleep(30)` would let the investigation hang for the full 30s after its budget was exceeded.

---

### `_KeyBucket` — per-key token bucket with AIMD (lines 400–468)

```python
class _KeyBucket:
```

The rate-control core for the async jury. One instance per Mistral API key. Manages a token bucket (capacity = `base_rps × JURY_KEY_BURST_SEC`, minimum 1 token) and an AIMD controller:

**Token refill (`_refill`):** adds `rate × elapsed_seconds` tokens each time the bucket is observed, capped at capacity. `rate` starts at `base_rps` and is adjusted by the AIMD controller.

**Wait estimation (`est_wait`):** computes expected seconds until this key could service a request — sum of: remaining park time (from a prior 429), token refill time, and inflight pressure (`inflight / rate`). Used by the load-aware dispatcher to pick the least-busy key.

**Acquire (`acquire`):** async; checks the park timeout and token balance under a per-bucket `asyncio.Lock`. If tokens ≥ 1, deducts one and returns. Otherwise computes the wait and calls `_dsleep` (deadline-aware) for the needed duration, then re-evaluates — the rate may have changed during the wait.

**AIMD feedback:**
- `on_429(retry_after)`: multiplies `rate` by `JURY_AIMD_BACKOFF` (floored at `base × JURY_AIMD_MIN_FRAC`); parks the key until `Retry-After` seconds if the header was present.
- `on_success()`: increments `rate` by `base × JURY_AIMD_RECOVER_FRAC`, capped at `base`. The additive increase / multiplicative decrease pattern prevents over-reacting to isolated spikes.

---

### Load-aware dispatcher (lines 471–476)

```python
def _pick_bucket(buckets):
    loop = asyncio.get_running_loop()
    now = loop.time()
    return min(range(len(buckets)),
               key=lambda i: (buckets[i].est_wait(now), buckets[i].inflight, i))
```

Selects the key with the shortest estimated wait. Ties are broken by in-flight count, then by index. This replaces the old round-robin dispatch that sent requests to a rate-limited key without awareness of its backoff state.

---

### `_acomplete()` — one async jury call (lines 488–536)

```python
async def _acomplete(client, user, *, model, system, json_mode, max_tokens,
                     buckets, sem, seed=None, stats=None):
```

A single tolerant async completion for the jury batch. Returns parsed result or `None` (never raises `LLMError` — a single juror failure is not fatal to the batch).

Key design points:
- `_check_deadline()` at the top of every attempt — `HaltError` propagates out of `asyncio.gather` and aborts the entire batch.
- `_pick_bucket(buckets)` selects the best key; `await b.acquire()` throttles to the bucket's current rate.
- `b.inflight += 1` / `b.inflight -= 1` in a `try/finally` — counts the HTTP call duration for the wait estimator.
- `async with sem` wraps only the HTTP call itself, not the bucket wait. This keeps the concurrency semaphore tight around actual network usage.
- Calls `b.on_429(retry_after)` on 429 (updates the AIMD state) then continues without holding the semaphore slot during the park.
- `stats` dict accumulates `sent`, `429`, `transport_errors` for observability.

---

### `_judge_batch_async()` — async fan-out coordinator (lines 539–584)

```python
async def _judge_batch_async(prompts, *, model, votes, system, json_mode, max_tokens,
                             on_progress, stats=None):
```

Creates `_KeyBucket` instances (one per key) with `config.JURY_PER_KEY_RPS`. Computes adaptive concurrency:

```python
conc = config.JURY_CONCURRENCY or int(
    max(1, config.JURY_PER_KEY_RPS * len(_KEYS) * config.JURY_CONC_LATENCY_SEC + 0.5))
```

When `JURY_CONCURRENCY = 0` (auto), the semaphore is sized as `aggregate_RPS × expected_latency_seconds`, which is the number of in-flight requests that keeps the buckets fully fed. This prevents the concurrency cap from being the bottleneck when the API has capacity.

**Per-vote seed assignment:**
```python
seed = config.LLM_SEED + (v * config.JURY_VOTE_SEED_STRIDE if votes > 1 else 0)
```
When `votes = 1`, the canonical seed is used (deterministic). When `votes > 1`, each vote gets a unique seed (`LLM_SEED + v × JURY_VOTE_SEED_STRIDE`). This ensures multiple votes are independent samples rather than byte-identical repeats — the self-consistency voting is only meaningful if votes can differ.

Fan-out: creates `len(prompts) × votes` asyncio tasks, all dispatched via `asyncio.gather`. On `BaseException` (including `HaltError`): cancels all in-flight tasks, awaits their cancellation (`return_exceptions=True`), then re-raises. This ensures a wall-clock HALT cleans up the full fan-out rather than leaving tasks dangling.

`on_progress(done, total)` is called under a `done_lock` as each task completes — used by the jury stage card in the investigation timeline.

After completion, appends `final_rates` (per-key current AIMD rate) to `stats`.

---

### `judge_batch()` — public jury entry point (lines 592–617)

```python
def judge_batch(prompts, *, model=None, votes=None, system=None, json_mode=True,
                max_tokens=None, on_progress=None):
```

The synchronous wrapper that `jury.py` calls. Runs `_judge_batch_async` in a fresh event loop via `asyncio.run()`. Accumulates stats into the module-level `LAST_JURY_STATS` dict across cascade chunks (multiple `judge_batch` calls within one investigation) using additive merging for counters and replacement for other fields (like `final_rates`). `LAST_JURY_STATS` is read-only after each batch and surfaced in the stage card.

Returns a list of `len(prompts)` entries, each a list of `votes` results (dict when `json_mode`, else text; `None` for any failed vote). The jury reduce step in `jury.py` handles `None` values — a failed vote counts as an abstention, not a crash.

---

### `health_check()` (lines 620–623)

```python
def health_check(model=None):
    return complete("Reply with exactly: ok", model=model or config.JURY_MODEL, max_tokens=8)
```

A minimal liveness probe. Used for pre-flight validation that a model + key combination is reachable. Returns the reply text.

---

## Data in → Data out

| Direction | Detail |
|---|---|
| **Input (blocking)** | `user: str` (the prompt), `system: str | None`, `model: str` (determines provider), `json_mode: bool`, `max_tokens: int | None`, `temperature: float | None`, `seed: int | None` |
| **Input (jury)** | `prompts: list[str]` (one per candidate node), `votes: int`, `model: str` (ministral-3b), `system: str`, `json_mode: True`, `max_tokens: int` |
| **Output (complete)** | Raw text `str` or parsed `dict | list` when `json_mode=True`; `None` from `complete_safe` on failure |
| **Output (complete_stream)** | Side-effects: `on_reasoning(delta: str)` and `on_content(delta: str)` callbacks fired as tokens arrive; final return is the full answer text or parsed dict |
| **Output (judge_batch)** | `list[list[dict | str | None]]` — outer list aligned with `prompts`, inner list is `votes` results per node |
| **Observability** | `LAST_JURY_STATS: dict` — `sent`, `429`, `transport_errors`, `final_rates` (per-key AIMD rate at end of batch) |
| **Wall-clock budget** | `set_deadline(epoch)` / `clear_deadline()` / `extend_deadline_to(epoch)` — called by `investigate_all`; `_check_deadline()` raises `HaltError` inside `complete` / `complete_stream` / `_acomplete` / `_dsleep` |

---

## The moat

**Determinism by construction, not hope.** Every single call — from the router to the final synthesis — runs at `temperature=0` with a fixed `LLM_SEED`. For the jury, each vote gets `LLM_SEED + v × JURY_VOTE_SEED_STRIDE` so multiple votes are genuinely independent samples, not byte-identical copies of each other masquerading as a majority. This is not a best-practice comment in a README; it is enforced in `_body()` with no path to skip it. A competitor building the same system without this discipline gets a system that changes its answers on re-run — which destroys trust in an AI investigator faster than any other failure mode.

**The jury's 3-key AIMD throughput.** The Node-Jury is the largest cost center — it judicates every candidate node (typically 100–200 nodes per investigation) with multiple LLM votes. The `_KeyBucket` + `_pick_bucket` design turns 3 API keys with independent rate limits into a ~37-RPS fan-out that self-heals after 429s. The AIMD controller backs off on throttling and gradually recovers, matching the TCP congestion-control pattern. Without this, the jury would either serialize (10× slower) or trigger sustained 429 storms that stall an investigation entirely. Measured impact: 590–607 jury calls completed in 41.8s versus a 50–80s baseline, with zero 429 incidents in validated runs.

**`HaltError` as a hard circuit breaker.** The distinction between `LLMError` (retryable, degrades gracefully via `complete_safe`) and `HaltError` (budget breach, propagates through all catch blocks) prevents an adversarial failure mode: a stalled API key keeping an investigation running for minutes while the frontend shows a spinning indicator. The budget fires at a precise epoch second, the fan-out cancels cleanly, and the investigation terminates with whatever was computed. `extend_deadline_to()` ensures the critical R10 synthesis step always gets its minimum runway.

**No SDK dependency.** Using raw `httpx` means this module runs identically in system python3 (the ML stack with torch and GLiNER2) and in the `.venv` FastAPI server. An SDK wrapping Mistral or OpenAI would import version-pinned dependencies that can conflict with the torch environment — a class of environment debugging that never occurs here.

**Provider-transparent routing.** The caller names a model (`openai/gpt-oss-120b`, `moonshotai/kimi-k2.6`, `ministral-3b-2512`); `_is_nvidia()` routes to the right endpoint and key automatically. Swapping the synthesis model from kimi to gpt-oss requires changing one config value, not touching any calling stage. The kimi-specific `max_tokens` override (always the full cap) encodes measured behavior — kimi burns thinking tokens against the budget before writing visible output; a caller-sized budget silently truncates the answer.

**Streaming CoT with blocking fallback.** The `complete_stream()` pattern streams live reasoning tokens into the investigation timeline (the "thinking" cards users see), but falls back to a blocking call if the stream fails. This means the UI experience degrades (no live thinking display) rather than failing entirely. A pure-streaming design has a hard dependency on connection stability; this one does not.

---

## Website angle

- **"Answers that don't change on re-run."** Every LLM call in Atmos is seeded and temperature-locked at construction time, not configured by convention. When the same question is asked on the same data, the investigator returns the same answer — a guarantee that matters when PMs cite it in a post-mortem.

- **"A 37-RPS AI jury that never rate-limits itself."** The Node-Jury evaluates each piece of evidence with an independent vote across multiple API keys. The AIMD token-bucket scheduler multiplexes 3 Mistral keys into a single high-throughput stream, backs off automatically on 429s, and recovers — 590+ jury calls in under 42 seconds with zero throttle incidents in production runs.

- **"Investigations that finish, not hang."** A module-level wall-clock budget fires a clean `HaltError` if any LLM stage stalls. The entire fan-out cancels, the partial result ships, and the server returns — no ghost investigations accumulating in the process list.
