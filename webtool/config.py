"""webtool config — every knob is a READ_WEB_* env var with a measured default, mirroring
brain/config.py's convention (os.environ.get(KEY, default) + one-line purpose). NOTHING is
hardcoded; flip any of these in .env without touching code.

This package runs IN-PROCESS in the chat server's framework python (.venv) — it must NEVER
import torch / brain / the embedder. Only stdlib + httpx (already a server dependency).
"""
import os


def _flag(key, default="1"):
    """env truthy flag: '1'/'true' on, '0'/'false'/'' off (same shape as brain/config.py)."""
    return os.environ.get(key, default).strip().lower() not in ("0", "false", "no", "")


# ── Master switch ──────────────────────────────────────────────────────────────────────
# When ON, the model the user picks in the UI gets a web_search tool and decides when to use
# it (Claude/GPT/Gemini "web search on" behavior). OFF → chat behaves exactly as before.
WEB_SEARCH = _flag("READ_WEB_SEARCH", "1")

# ── SearXNG backend (the user's self-hosted instance — wire the URL in .env) ─────────────
# The JSON API: <URL>/search?q=...&format=json . The instance MUST have `json` enabled in its
# settings.yml (`search.formats: [html, json]`) or it returns 403 on format=json.
SEARXNG_URL = os.environ.get("READ_WEB_SEARXNG_URL", "http://localhost:8080").rstrip("/")
SEARXNG_ENGINES = os.environ.get("READ_WEB_SEARXNG_ENGINES", "")   # e.g. "google,duckduckgo,bing"; "" = instance default
SAFESEARCH = int(os.environ.get("READ_WEB_SAFESEARCH", "1"))       # 0 off · 1 moderate · 2 strict
SEARCH_LANG = os.environ.get("READ_WEB_LANGUAGE", "en")

# ── Result shaping ───────────────────────────────────────────────────────────────────────
MAX_RESULTS = int(os.environ.get("READ_WEB_MAX_RESULTS", "6"))     # results returned per search
SNIPPET_MAX = int(os.environ.get("READ_WEB_SNIPPET_MAX", "320"))   # chars of each result snippet
READ_PAGE = _flag("READ_WEB_READ_PAGE", "1")                       # expose the read_page tool too
READ_MAX_CHARS = int(os.environ.get("READ_WEB_READ_MAX_CHARS", "6000"))  # cap of a fetched page's text

# Favicon/logo for the timeline — Google's free favicon service (what Claude effectively uses).
# {domain} is substituted with the result's hostname. Configurable so you can self-host later.
FAVICON_TMPL = os.environ.get(
    "READ_WEB_FAVICON_TMPL", "https://www.google.com/s2/favicons?domain={domain}&sz=64")

# ── Agent loop ───────────────────────────────────────────────────────────────────────────
MAX_TURNS = int(os.environ.get("READ_WEB_MAX_TURNS", "6"))         # tool-call turns before a forced answer
MAX_TOKENS_OUT = int(os.environ.get("READ_WEB_MAX_TOKENS_OUT", "8000"))  # per model turn (thinking + answer)
TEMPERATURE = float(os.environ.get("READ_WEB_TEMPERATURE", "0.3"))  # low → stable query framing + grounded prose
BURST_SLEEP = float(os.environ.get("READ_WEB_BURST_SLEEP", "0.4"))  # gap between tool calls in a turn (eases SearXNG bursts); model-API 429s are handled by exp-backoff in providers._open_with_backoff

# ── HTTP timeouts + 429 backoff (Gemini free tier ≈ 10-15 RPM / 1,500 RPD) ──────────────
HTTP_TIMEOUT = float(os.environ.get("READ_WEB_HTTP_TIMEOUT", "12"))      # SearXNG / read_page GET
MODEL_TIMEOUT = float(os.environ.get("READ_WEB_MODEL_TIMEOUT", "90"))    # one model turn (stream)
MAX_RETRIES = int(os.environ.get("READ_WEB_MAX_RETRIES", "4"))           # 429 / 5xx retries
BACKOFF_BASE = float(os.environ.get("READ_WEB_BACKOFF_BASE", "1.6"))     # exp base: base**attempt seconds
BACKOFF_CAP = float(os.environ.get("READ_WEB_BACKOFF_CAP", "30"))        # max single backoff sleep
BACKOFF_JITTER = float(os.environ.get("READ_WEB_BACKOFF_JITTER", "0.5")) # +up to this many seconds of jitter

# ── Provider endpoints / keys (read from the SAME env the server uses — no circular import) ─
NVIDIA_CHAT_URL = os.environ.get("NVIDIA_CHAT_URL", "https://integrate.api.nvidia.com/v1/chat/completions")
NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY", "")
GEMINI_BASE = os.environ.get("GEMINI_BASE", "https://generativelanguage.googleapis.com/v1beta")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")

# User agent for read_page (some sites 403 a bare client).
USER_AGENT = os.environ.get(
    "READ_WEB_USER_AGENT",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36 Atmosphor/1.0")


def enabled():
    """True if the web-search tool path should run for chat turns."""
    return WEB_SEARCH
