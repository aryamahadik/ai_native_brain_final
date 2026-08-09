"""THE single place that decides WHICH provider serves the PRIMARY model.

Before this module the provider was decided in ~10 places at once: a base URL in
`brain/config.py` AND `webtool/config.py` AND `server.py`, a key env var beside each of
them, a model slug in six modules, and a literal `== "fireworks"` in five dispatchers.
Switching providers meant editing all of them, and §0aw records the failure mode when one
is missed: every dispatcher has an `else -> NVIDIA` fall-through, so a MISSED site does not
raise — it silently 404s onto a model that was never asked for.

Now: change `LLM_PROVIDER` (env) or `PRIMARY` (below) and every one of those sites follows.

    LLM_PROVIDER=deepinfra   # default
    LLM_PROVIDER=fireworks   # instant rollback, nothing else to edit

WHY A REGISTRY AND NOT SLUG-SNIFFING. The old router keyed on the slug SHAPE —
`is_fireworks(m) = m.startswith("accounts/")`, everything-else-with-a-slash = OpenRouter.
That is no longer decidable: DeepInfra addresses this model as
`deepseek-ai/DeepSeek-V4-Flash-0731`, which is structurally identical to an OpenRouter slug
(`nvidia/nemotron-3-ultra-550b-a55b:free`). Under the old rule the primary model would have
been handed OpenRouter's URL, OpenRouter's key, and OpenRouter's `reasoning:{...}` body —
the last of which is a hard 400 on a top-level-`reasoning_effort` provider. Provider is now
DECLARED, never inferred.

REASONING SHAPES ARE MUTUALLY FATAL, which is why `apply_reasoning` exists rather than a
generic body merge:
  · `effort_style="string"` (DeepInfra, Fireworks) -> top-level `reasoning_effort: "max"`.
    Fireworks hard-400s the object form ("Extra inputs are not permitted, field: 'reasoning'").
  · `effort_style="object"` (OpenRouter) -> `reasoning: {...}`. Fireworks/DeepInfra reject
    or ignore it.

DEPENDENCY-FREE ON PURPOSE (stdlib only, imports nothing from `brain`). `webtool` keeps its
brain imports lazy + fail-soft (§0au), and this module is imported at module scope by
`webtool/config.py`, `server.py` and the brain packages alike — a real dependency here would
create an import cycle or drag torch into a web request.

MEASURED ON DeepInfra 2026-08-02, deepseek-ai/DeepSeek-V4-Flash-0731 (probed, not read):
  · wire format is byte-identical to the Fireworks path — native `tool_calls`, streamed
    `delta.reasoning_content`, field order reasoning -> content -> tool_calls, `json_mode`,
    `seed`, `top_p` and the `user` cache key all accepted.
  · `max_output_tokens` is 65,536 — HALF of Fireworks' 131,072. Context is the same 1M.
    ⚠️ DeepInfra returns HTTP 200 for `max_tokens=131072` anyway (it validates nothing and
    clamps silently), so the ceiling MUST be enforced here or a long generation is truncated
    with no error anywhere. This is why `max_output` is a declared number and not a guess.
  · `reasoning_effort` is a reliable ON/OFF switch: omitted -> 0 reasoning chars (5/5),
    `"none"` -> 0 (5/5), any other value -> reasoning present.
  · ⚠️ the RUNGS ARE NOISE. n=5 per level on one fixed prompt, reasoning chars:
    low median 1469 · medium 1256 · high 773 · max 1218 — overlapping and NOT monotonic
    (range 405-6209). Identical to what §0av/§0aw measured on Fireworks. So `max` buys
    thinking-ON, not measurably more thinking than `low`. Do not promise a felt difference
    between rungs; ON vs OFF is the real control.
  · DeepInfra accepts EVERY effort string including ones Fireworks rejects ('minimal'), so
    an invalid level fails SILENTLY here. `normalize_effort` is what keeps a bad value from
    reaching the wire.
"""

from __future__ import annotations

import os

# ── the registry ────────────────────────────────────────────────────────────────
# Each profile is everything that differs between providers, in one place. Add a provider by
# adding an entry; nothing outside this file needs to learn its name.
PROFILES: dict[str, dict] = {
    "deepinfra": {
        "label":        "DeepInfra",
        "url_env":      "DEEPINFRA_API_URL",
        "url":          "https://api.deepinfra.com/v1/openai/chat/completions",
        "key_env":      "DEEPINFRA_API_KEY",
        "model_env":    "DEEPINFRA_MODEL",
        "model":        "deepseek-ai/DeepSeek-V4-Flash-0731",
        # RETIRED 2026-08-02 — '' ON PURPOSE. Images are read by LOCAL PaddleOCR (PP-OCRv6_medium,
        # `ppocr_extract.py`), which is free, private, and the only image path in the product. This
        # used to name Qwen/Qwen3-VL-235B-A22B-Instruct; it measured well but it is a PAID remote
        # call for a job already done on-box, and it was the only thing in the upload path that sent
        # user image bytes off the machine.
        # ⚠️ RESTORING TAKES THREE STEPS, NOT ONE. Naming a model here and setting CHAT_VISION_ENABLED
        # is NOT enough: the CALL SITE is gone too — `chat_artifacts.py:267-273` no longer invokes
        # chat_vision at all, so the flag alone does nothing. See the restore note there.
        "vision_model": "",
        # Sibling endpoints on the same gateway. `embed_model` is the SAME EmbeddingGemma the local
        # encoder runs (`brain.embedder`), VERIFIED live: 768-d, and cosine(checkout, payroll)=0.304,
        # matching the ≈0.30 "unrelated" band §6 calibrated on the local model. Same vector space, so
        # remote and local embeddings are interchangeable — the ONE property that makes this safe to
        # switch (a DIFFERENT embedding model would silently invalidate the whole corpus, §0au).
        "embed_url":    "https://api.deepinfra.com/v1/openai/embeddings",
        # '' ON PURPOSE — embeddings run LOCALLY (brain.embedder). This is only the model you would
        # have to name explicitly via RAG_EMBED_MODEL, and it is the ONE safe value here because it
        # is the same EmbeddingGemma the local encoder runs (same 768-d vector space).
        "embed_model":  "",   # safe explicit value if ever needed: google/embeddinggemma-300m
        "rerank_url":   "",            # ⚠️ DeepInfra serves NO rerank model (probed: zero matches)
        "context":      1_048_576,
        "max_output":   65_536,      # provider-declared; requesting more returns 200 and clamps
        "effort_style": "string",
        "efforts":      ("none", "low", "medium", "high", "xhigh", "max"),
        # ⚠️ MEASURED 2026-08-02: DeepInfra's prompt cache is AUTOMATIC and prefix-based — a control
        # run WITHOUT the `user` field cached identically (1024/1336 prompt tokens, cost 2.6x lower).
        # So this hint is a harmless no-op here; it is kept because it IS load-bearing on the
        # Fireworks rollback path (§0ax: 99.99% reuse, first-token 3.51s -> 1.18s).
        "cache_key":    True,
        "attribution":  False,       # OpenRouter-only HTTP-Referer/X-Title headers
    },
    "fireworks": {
        "label":        "Fireworks",
        "url_env":      "FIREWORKS_API_URL",
        "url":          "https://api.fireworks.ai/inference/v1/chat/completions",
        "key_env":      "FIREWORKS_API_KEY",
        "model_env":    "FIREWORKS_DEEPSEEK_MODEL",
        "model":        "accounts/fireworks/models/deepseek-v4-flash-0731",
        "vision_model": "",            # retired with the deepinfra one — local PaddleOCR owns images
        "embed_url":    "https://api.fireworks.ai/inference/v1/embeddings",
        "embed_model":  "",            # no default — set RAG_EMBED_MODEL explicitly on this gateway
        "rerank_url":   "https://api.fireworks.ai/inference/v1/rerank",
        "context":      1_048_576,
        "max_output":   131_072,
        "effort_style": "string",
        "efforts":      ("none", "low", "medium", "high", "xhigh", "max"),  # NO 'minimal' — hard 400
        "cache_key":    True,
        "attribution":  False,
    },
    "openrouter": {                  # the FALLBACK family (nemotron :free) — never the primary
        # ⚠️ NOT SELECTABLE AS THE PRIMARY, and the flag below is what ENFORCES that rather than
        # just asserting it in a comment. Membership in PROFILES is NOT permission: this entry
        # exists because `llm_core` reads PROFILES["openrouter"]["url"] to reach the fallbacks,
        # so it cannot simply be removed. Without the flag, LLM_PROVIDER=openrouter passed the
        # `not in PROFILES` guard and installed a rate-limited :free FALLBACK as the system-wide
        # primary — and PRODUCT_CHAIN then degenerates to 2 distinct models on the SAME gateway,
        # defeating the cross-provider spanning the chain exists for. Silently, at 200.
        "primary_ok":   False,
        "label":        "OpenRouter",
        "url_env":      "OPENROUTER_API_URL",
        "url":          "https://openrouter.ai/api/v1/chat/completions",
        "key_env":      "OPENROUTER_API_KEY",
        "model_env":    "OPENROUTER_MODEL",
        "model":        "nvidia/nemotron-3-ultra-550b-a55b:free",
        "vision_model": "",            # no vision model wired on this gateway
        "embed_url":    "",
        "embed_model":  "",
        "rerank_url":   "",
        "context":      1_000_000,
        "max_output":   65_536,
        "effort_style": "object",
        "efforts":      ("none", "low", "medium", "high", "xhigh", "max"),
        "cache_key":    False,
        "attribution":  True,
    },
}

# The ACTIVE primary. One env var; one default.
PRIMARY: str = (os.environ.get("LLM_PROVIDER") or "deepinfra").strip().lower()
# Two DIFFERENT rejections, said differently — a profile we do not have, and a profile that exists
# but is fallback-only. Reporting the second as "unknown" would be a lie about a name we do know.
# A profile must OPT IN to being the primary. Membership alone is not enough: 'openrouter' is a
# key in PROFILES (it is the fallback family), so the old `not in PROFILES` check happily let
# LLM_PROVIDER=openrouter install a ':free' rate-limited FALLBACK as the system-wide primary —
# exactly what that profile's own comment says must never happen.
if PRIMARY not in PROFILES:                     # never boot onto a provider we have no profile for
    print(f"[provider] unknown LLM_PROVIDER={PRIMARY!r} — falling back to 'deepinfra'", flush=True)
    PRIMARY = "deepinfra"
elif not PROFILES[PRIMARY].get("primary_ok", True):
    print(f"[provider] LLM_PROVIDER={PRIMARY!r} is a FALLBACK-only gateway and cannot serve the "
          f"primary — falling back to 'deepinfra'", flush=True)
    PRIMARY = "deepinfra"

_P = PROFILES[PRIMARY]

# ── LEGACY ALIASES — the anti-regression device, and the reason a missed site is survivable.
# Dispatchers historically compared against the literal "fireworks". `is_primary()` answers True
# for the ACTIVE name AND for every legacy label, so a `spec["provider"]` string that predates this
# module (persisted in a thread, built by a caller I did not find) still routes to the primary
# streamer instead of falling through to NVIDIA -> 404. Costs nothing; removes a whole failure class.
_LEGACY_PRIMARY_NAMES = {"fireworks", "deepinfra", "primary"}

# ── module-level constants (import-time is fine for config; KEYS are lazy — see api_key) ───────
MODEL: str = os.environ.get(_P["model_env"]) or _P["model"]
CHAT_URL: str = os.environ.get(_P["url_env"]) or _P["url"]
KEY_ENV: str = _P["key_env"]
LABEL: str = _P["label"]
CONTEXT: int = int(_P["context"])
MAX_OUTPUT: int = int(_P["max_output"])
EFFORTS: tuple = tuple(_P["efforts"])
EFFORT_STYLE: str = _P["effort_style"]

# Reasoning level for every NON-CHAT product call. Pinned MAX by explicit product decision.
# An explicit OFF from a caller is still honored (see normalize_effort) — raising thinking must
# not switch it ON where a caller deliberately disabled it (a pure writing/formatting pass).
PRODUCT_EFFORT: str = (os.environ.get("LLM_PRODUCT_EFFORT") or "max").strip().lower()

# Prompt-cache affinity key. §0ax measured that WITHOUT it a per-account cache round-robins
# replicas and re-prefills the whole system prefix every turn (~2.3x first-token cost). A CONSTANT
# is deliberate: the cached prefix is our SHARED system prompt, so one key = maximum reuse, and it
# sends no real user identifier. '' disables.
CACHE_KEY: str = os.environ.get("LLM_CACHE_KEY", "atmos-chat") if _P["cache_key"] else ""


def profile(name: str | None = None) -> dict:
    """The profile dict for `name` (default: the active primary)."""
    return PROFILES.get((name or PRIMARY).strip().lower(), _P)


def is_primary(name: str | None) -> bool:
    """True when `name` denotes the PRIMARY provider — the active name or any legacy alias.

    Accepting the aliases is what makes a missed dispatch site a no-op instead of a silent 404."""
    return str(name or "").strip().lower() in _LEGACY_PRIMARY_NAMES


def api_key(name: str | None = None) -> str:
    """Read the provider key LAZILY — never at import (that would snapshot a pre-dotenv env)."""
    return os.environ.get(profile(name)["key_env"], "") or ""


def chat_url(name: str | None = None) -> str:
    p = profile(name)
    return os.environ.get(p["url_env"]) or p["url"]


def headers(name: str | None = None, stream: bool = False) -> dict:
    """Build provider auth headers. NEVER emits `Authorization: Bearer ` with an empty key —
    httpx raises LocalProtocolError('Illegal header value b\\'Bearer \\'') on that shape, which
    is what froze the investigation lane when a parent exported KEY='' and dotenv refused to
    overwrite it (empty counts as set under load_dotenv(override=False))."""
    p = profile(name)
    key = (api_key(name) or "").strip()
    if not key:
        env = p["key_env"]
        raise RuntimeError(
            f"{env} is empty — cannot call {p['label']}. "
            f"Set it in .env (an empty inherited env var blocks dotenv fill)."
        )
    h = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if stream:
        h["Accept"] = "text/event-stream"
    if p["attribution"]:                 # OpenRouter-only; other gateways just ignore/noise on them
        h["HTTP-Referer"] = "https://atmosphor.local"
        h["X-Title"] = "Vernais"
    return h


_CLAMP_WARNED = False


def _warn_clamp(req: int, cap: int, name: str | None) -> None:
    global _CLAMP_WARNED
    _CLAMP_WARNED = True
    print(f"[provider] max_tokens {req} exceeds {profile(name)['label']} ceiling {cap} — clamped. "
          f"Long generations will stop at {cap} tokens.", flush=True)


def cap_output(requested: int | None, name: str | None = None) -> int:
    """Clamp to the provider's REAL output ceiling.

    Load-bearing on DeepInfra: it returns 200 for an over-ceiling `max_tokens` and clamps
    silently, so without this a caller asking for 131k gets a truncated answer and no error."""
    cap = int(profile(name)["max_output"])
    if requested is None or int(requested) <= 0:
        return cap
    req = int(requested)
    if req > cap and not _CLAMP_WARNED:
        # Say it ONCE. Silence here is how a truncated long generation looks like a model that
        # simply stopped early — the provider returns 200 and clamps without a word.
        _warn_clamp(req, cap, name)
    return min(req, cap)


def normalize_effort(effort: str | None, *, default: str | None = None,
                     name: str | None = None) -> str:
    """Map a caller's level onto one this provider actually accepts.

    OFF is preserved as 'none' — 'thinking at max' must never switch thinking ON where a caller
    deliberately turned it off. An unknown level falls back rather than reaching the wire, because
    DeepInfra accepts any string silently and Fireworks hard-400s on the wrong one."""
    e = str(effort or "").strip().lower()
    if e in ("off", "none", "disabled", "false"):
        return "none"
    efforts = profile(name)["efforts"]
    if e in efforts:
        return e
    d = str(default or PRODUCT_EFFORT or "max").strip().lower()
    return d if d in efforts else "max"


def apply_reasoning(extra: dict, effort: str | None, *, on: bool = True,
                    name: str | None = None) -> dict:
    """Write the reasoning control for `name` into `extra`, in THAT provider's shape.

    Mutates and returns `extra`. The two shapes are mutually fatal (see the module docstring), so
    the foreign one is always removed rather than left for the gateway to reject."""
    p = profile(name)
    eff = "none" if not on else normalize_effort(effort, name=name)
    if p["effort_style"] == "string":
        extra.pop("reasoning", None)                       # object form 400s on a string provider
        extra["reasoning_effort"] = eff
    else:
        extra.pop("reasoning_effort", None)
        extra["reasoning"] = {"enabled": False} if eff == "none" else {"effort": eff}
    return extra


def spec(model: str | None = None, *, max_tokens: int | None = None,
         effort: str | None = None, on: bool = True, extra: dict | None = None) -> dict:
    """A ready-to-stream spec for the PRIMARY provider, in the shape every dispatcher expects.

    `provider` is stamped with PRIMARY so `is_primary()` matches downstream."""
    ex = dict(extra or {})
    apply_reasoning(ex, effort if effort is not None else PRODUCT_EFFORT, on=on)
    return {"provider": PRIMARY, "id": model or MODEL,
            "max_tokens": cap_output(max_tokens), "extra": ex}


def embed_url(name: str | None = None) -> str:
    """The embeddings endpoint on this gateway ('' = none)."""
    return os.environ.get("LLM_EMBED_URL") or profile(name)["embed_url"]


def embed_model(name: str | None = None) -> str:
    """The remote embedding model ('' = use the LOCAL encoder). Must stay in the same vector space
    as `brain.embedder` — see the deepinfra profile note."""
    return os.environ.get("RAG_EMBED_MODEL", "").strip() or profile(name)["embed_model"]


def rerank_url(name: str | None = None) -> str:
    """The rerank endpoint on this gateway ('' = this provider has none)."""
    return os.environ.get("LLM_RERANK_URL") or profile(name)["rerank_url"]


def vision_model(name: str | None = None) -> str:
    """The image-understanding model on this gateway. The PRIMARY text model has no vision
    (`supports_image_input: false` on both DeepInfra and Fireworks), so this is deliberately a
    separate slug rather than a capability of MODEL."""
    return os.environ.get("CHAT_VISION_MODEL") or profile(name)["vision_model"]


def describe() -> str:
    return (f"{LABEL} · model={MODEL} · ctx={CONTEXT} · max_out={MAX_OUTPUT} "
            f"· effort={EFFORT_STYLE}/{PRODUCT_EFFORT} · key_env={KEY_ENV}")
