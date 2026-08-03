"""Chat context-meter + prompt-registry helpers (Claude-style token meter for the AI chat).

- count_tokens(text): live token count via the Mistral tokenizer (the user's choice), cached, with a
  safe char-ratio fallback so it NEVER raises.
- MODEL_CONTEXT: each chat model's real context window + an output reserve (so the meter shows how
  much room is left for the reply). Env-overridable.
- collect_prompts(): AUTO-DISCOVERS every system prompt in the chat stack (webtool.prompt constants +
  any passed-in extras like the chat system prompt / router prompt) with per-prompt token counts —
  nothing hardcoded, new prompts show up automatically.
- breakdown(): the meter payload — total used + per-category split (system / conversation / memory)
  vs the selected model's context, with the reserve and free space.
"""
import os

from brain import provider as _llm_provider   # the ONE provider registry
import threading

_TOK_LOCK = threading.Lock()
_TOK = None          # cached MistralTokenizer
_TOK_TRIED = False


def _tokenizer():
    global _TOK, _TOK_TRIED
    if _TOK is not None or _TOK_TRIED:
        return _TOK
    with _TOK_LOCK:
        if _TOK is None and not _TOK_TRIED:
            _TOK_TRIED = True
            try:
                from mistral_common.tokens.tokenizers.mistral import MistralTokenizer
                _TOK = MistralTokenizer.v3().instruct_tokenizer.tokenizer
            except Exception as e:                       # noqa: BLE001 — fall back to a heuristic
                print("[chat_meta] mistral tokenizer unavailable, using char heuristic:", str(e)[:120])
                _TOK = None
    return _TOK


def count_tokens(text):
    """Token count for `text` — Mistral tokenizer when available, else a ~4-chars/token heuristic.
    Never raises (a meter must not break the chat)."""
    text = text or ""
    if not text:
        return 0
    tok = _tokenizer()
    if tok is not None:
        try:
            return len(tok.encode(text, bos=False, eos=False))
        except Exception:                                # noqa: BLE001
            pass
    # heuristic fallback: blends word and char estimates (≈ tokenizer behaviour for mixed text)
    return max(1, int(len(text) / 4))


def tokenizer_name():
    return "mistral" if _tokenizer() is not None else "estimate"


# ── per-model context window + output reserve (the meter's denominator) ───────────────────────
# context = the model's full input+output window; reserve = tokens we keep free for the reply, so
# usable input ≈ context - reserve. Env-overridable (CHAT_CTX_<id>) — nothing baked in.
# Sweet spot: reserve is the model's ACTUAL max_completion_tokens (from brain/llm_core.py, cross-
# checked against OpenRouter /api/v1/models). That way the meter says "usable input = 983K" for
# DeepSeek — matching what the API actually accepts — and users can push huge context in without
# the meter falsely reading full at 131K.
_DEFAULT_RESERVE = int(os.environ.get("CHAT_CTX_RESERVE", "16384"))
MODEL_CONTEXT = {
    # === LIVE chat picker (3 models) — 1M-context, verified against OpenRouter caps ===
    # SWEET SPOT: reserve = 16K (comfortable for the largest realistic chat answer + a full dashboard
    # + tool JSON in the reply pipeline). A typical chat reply is 300-4K tokens, so 16K is plenty; the
    # remaining ~1M is USABLE INPUT — the whole conversation, memory, injected investigation, files.
    # The model's HARD output cap (65K/65K/262K) is still enforced by the API request `max_tokens`; the
    # meter's reserve is UX-side "how much room to leave", not a technical ceiling. Override per model
    # with CHAT_DEEPSEEK_RESERVE / CHAT_ULTRA_RESERVE / CHAT_NEMOTRON_RESERVE if you need huge output.
    # context comes from the provider registry so it tracks LLM_PROVIDER (DeepInfra and Fireworks
    # both serve this model at 1M, but the ceiling is a provider fact, not a model fact).
    "deepseek-v4-flash":     {"context": _llm_provider.CONTEXT, "reserve": int(os.environ.get("CHAT_DEEPSEEK_RESERVE", "16384"))},   # 1M ctx · usable input ≈ 1,032K
    "nemotron-3-ultra":      {"context": 1_000_000, "reserve": int(os.environ.get("CHAT_ULTRA_RESERVE", "16384"))},      # 1M ctx · usable input ≈ 984K
    "nemotron-3-super":      {"context": 1_000_000, "reserve": int(os.environ.get("CHAT_NEMOTRON_RESERVE", "16384"))},   # 1M ctx · usable input ≈ 984K
    # === Legacy / retired picker options, kept so a stored thread with an old model still meter-renders ===
    "gpt-oss-120b":          {"context": 131072,  "reserve": _DEFAULT_RESERVE},
    "kimi-k2.6":             {"context": 262144,  "reserve": _DEFAULT_RESERVE},
    "glm-5.1":               {"context": 200000,  "reserve": _DEFAULT_RESERVE},
    "gemini-3.1-flash-lite": {"context": 1048576, "reserve": _DEFAULT_RESERVE},
    "minimax-m3":            {"context": 1000000, "reserve": _DEFAULT_RESERVE},
    "step-3.7-flash":        {"context": 262144,  "reserve": _DEFAULT_RESERVE},   # 256K total (input+output summed, verified)
    "gemma-4-31b":           {"context": 262144,  "reserve": int(os.environ.get("CHAT_GEMMA_RESERVE", "8192"))},   # 256K ctx · 8192 max output
    "laguna-xs2":            {"context": 262144,  "reserve": int(os.environ.get("CHAT_LAGUNA_RESERVE", "32768"))}, # 256K ctx · 32768 max output
}


def model_context(model):
    base = MODEL_CONTEXT.get(model) or {"context": 131072, "reserve": _DEFAULT_RESERVE}
    # allow per-model env override, e.g. CHAT_CTX_minimax_m3=1000000
    env = os.environ.get("CHAT_CTX_" + str(model).replace("-", "_").replace(".", "_"))
    ctx = int(env) if (env and env.isdigit()) else base["context"]
    return {"context": ctx, "reserve": base["reserve"]}


# ── prompt registry — auto-discover every chat prompt + its token cost ────────────────────────
def collect_prompts(extras=None):
    """Every system prompt in the chat stack with its token count. Auto-discovers webtool.prompt's
    UPPERCASE string constants (so a NEW prompt appears automatically) + any passed-in extras
    {name: (scope, text)}. Returns [{name, scope, tokens, chars, preview, text}] sorted by tokens."""
    out = []
    seen = set()

    def add(name, scope, text):
        text = text or ""
        if not isinstance(text, str) or len(text.strip()) < 40 or name in seen:
            return
        seen.add(name)
        out.append({"name": name, "scope": scope, "tokens": count_tokens(text), "chars": len(text),
                    "preview": text.strip()[:160], "text": text})

    for name, (scope, text) in (extras or {}).items():
        add(name, scope, text)
    try:
        import webtool.prompt as wp
        for name in dir(wp):
            v = getattr(wp, name)
            if name.isupper() and isinstance(v, str):
                add(name, "webtool", v)
    except Exception as e:                                # noqa: BLE001
        print("[chat_meta] webtool.prompt scan failed:", str(e)[:100])
    out.sort(key=lambda p: -p["tokens"])
    return out


# ── the live meter payload ────────────────────────────────────────────────────────────────────
def breakdown(system_text, messages, model, memory_text="", system_tokens=None):
    """Token usage for the NEXT turn's context, Claude-meter style. Categories:
       system (the system prompt) · conversation (all user+assistant msgs) · memory (recalled facts /
       injected context). vs the model's context window, minus an output reserve = free space.
       `system_tokens` (optional) overrides the system count with the WHOLE chat prompt-stack total
       (every prompt the chat uses), so the meter matches the 'Prompts' tab instead of counting only
       the single system_text."""
    cat = {
        "system": system_tokens if system_tokens is not None else count_tokens(system_text or ""),
        "conversation": sum(count_tokens(m.get("content", "")) for m in (messages or [])
                            if m.get("role") in ("user", "assistant")),
        "memory": count_tokens(memory_text or ""),
    }
    used = sum(cat.values())
    mc = model_context(model)
    context, reserve = mc["context"], mc["reserve"]
    usable = max(1, context - reserve)
    # Every slice (system · conversation · memory · reserve · free) is a fraction of the FULL context
    # window, so they sum to exactly 100% (system+conv+mem+reserve+free == context). The main meter %
    # is input-used vs the whole window — matching the "<used> / <context>" head text exactly.
    free = max(0, context - reserve - used)
    return {
        "model": model, "tokenizer": tokenizer_name(),
        "used": used, "context": context, "reserve": reserve,
        "usable": usable, "free": free,
        "pct": round(100.0 * used / context, 1),
        "categories": [
            {"key": "conversation", "label": "Conversation", "tokens": cat["conversation"], "color": "#6c8cff"},
            {"key": "system", "label": "System prompt", "tokens": cat["system"], "color": "#3fb6a8"},
            {"key": "memory", "label": "Memory & context", "tokens": cat["memory"], "color": "#c79a3f"},
            {"key": "reserve", "label": "Output reserve", "tokens": reserve, "color": "#8a8f98"},
            {"key": "free", "label": "Free space", "tokens": free, "color": "#3a3d44"},
        ],
    }
