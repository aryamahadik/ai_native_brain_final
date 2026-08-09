"""Least-privilege environments for spawned subprocesses.

Every subprocess the server spawns used to inherit the FULL process environment
(`env={**os.environ, ...}`) — every LLM API key, ArcadeDB password, the at-rest encryption
keys (ATMOS_SECRET_KEY / LIVECHAT_ENC_KEY), the internal RPC token, OAuth/SMTP creds, etc.
That is a least-privilege gap: a subprocess that never needs a secret should not be able to
read it (e.g. from /proc/self/environ) if it is ever compromised.

Two helpers replace the blanket `{**os.environ}`:

  brain_env(extra)   — for TRUSTED, first-party read-path / pipeline subprocesses
                       (investigate_all, kg_worker, chat_lookup, run_all, ingest_scrape, …).
                       Returns the full env MINUS product secrets they never touch (live-chat /
                       Matrix / meetings / email / OAuth / integration creds). KEEPS the LLM keys,
                       ArcadeDB creds, ATMOS_INTERNAL_TOKEN (kg_worker RPC), ATMOS_SECRET_KEY and
                       every BRAIN_*/READ_* config var — so the subprocess still works. This is
                       defense-in-depth, not a functional change.

  untrusted_env(...) — for subprocesses that parse ATTACKER-controlled input: the web scraper
                       (remote pages via headless Chrome), PP-OCR (uploaded images/PDFs), and the
                       Playwright PDF renderer. Returns ONLY safe system vars + an explicit
                       allowlist of the config/keys that subprocess actually needs. ArcadeDB
                       creds, ATMOS_SECRET_KEY, LIVECHAT_ENC_KEY, ATMOS_INTERNAL_TOKEN, OAuth,
                       SMTP, and every unrelated key are WITHHELD — so a parser 0-day in
                       Chromium/Paddle cannot read them.
"""
import os

# Product secrets a read-path / brain / pipeline subprocess never uses — dropped as
# defense-in-depth. Deliberately NOT here (these subprocesses need them): the LLM keys
# (MISTRAL/FIREWORKS/OPENROUTER/NVIDIA/GEMINI/JINA), ARCADEDB_* creds, ATMOS_SECRET_KEY,
# ATMOS_INTERNAL_TOKEN, and all BRAIN_*/READ_* config.
_BRAIN_SECRET_DENYLIST = frozenset({
    # live-chat / Matrix / meetings — a brain/read-path job never touches real-time chat or calls
    "LIVECHAT_ENC_KEY", "MATRIX_ACCESS_TOKEN", "MATRIX_AS_TOKEN", "MATRIX_HS_TOKEN",
    "MATRIX_REGISTRATION_TOKEN", "MEETING_AGENT_TOKEN", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET",
    "LIVEKIT_URL", "TENOR_API_KEY", "GIPHY_API_KEY",
    # email / OAuth / integration-connector creds
    "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "RESEND_API_KEY",
    "GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_REDIRECT_URI",
    "AIRBYTE_CLIENT_ID", "AIRBYTE_CLIENT_SECRET", "AXON_API_KEY", "SUPABASE_DB_URL",
})

# Non-secret system / runtime vars every child needs regardless of its job.
_SYSTEM_KEEP = frozenset({
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "PWD", "TZ", "TERM", "DISPLAY",
    "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE",
    "TMPDIR", "TMP", "TEMP",
    "PYTHONPATH", "PYTHONHOME", "PYTHONUNBUFFERED", "PYTHONIOENCODING", "PYTHONDONTWRITEBYTECODE",
    "VIRTUAL_ENV", "CONDA_PREFIX",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "NODE_EXTRA_CA_CERTS",
    "HF_HOME", "HF_HUB_CACHE", "TRANSFORMERS_CACHE", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
    "PLAYWRIGHT_BROWSERS_PATH", "MallocNanoZone", "OBJC_DISABLE_INITIALIZE_FORK_SAFETY",
})


def brain_env(extra=None):
    """Full env minus clearly-unrelated product secrets. For trusted first-party subprocesses.

    Empty `*_API_KEY` values are DROPPED (not forwarded as ''). Child processes load .env with
    override=False; an inherited blank key counts as set and blocks the real key from .env —
    which produced `Authorization: Bearer ` and froze the investigation agent loop.
    """
    env = {k: v for k, v in os.environ.items() if k not in _BRAIN_SECRET_DENYLIST}
    if extra:
        env.update(extra)
    for k in list(env):
        if k.endswith("_API_KEY") and not str(env.get(k) or "").strip():
            env.pop(k, None)
    return env


def untrusted_env(allow_names=(), allow_prefixes=(), extra=None):
    """Safe system vars + ONLY the explicitly-allowed config/keys. For attacker-input subprocesses.

    allow_names    — exact env-var names this subprocess needs (beyond the system baseline).
    allow_prefixes — env-var name prefixes to allow (e.g. 'SCRAPER_' pulls in every SCRAPER_* knob)
                     WITHOUT hand-listing each one; secrets are simply never given a prefix.
    extra          — values injected/overridden for this run (log paths, flags, …).
    """
    names = _SYSTEM_KEEP | set(allow_names)
    prefixes = tuple(allow_prefixes)
    env = {}
    for k, v in os.environ.items():
        if k in names or (prefixes and k.startswith(prefixes)):
            env[k] = v
    if extra:
        env.update(extra)
    return env
