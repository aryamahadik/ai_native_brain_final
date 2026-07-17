"""CODEBASE-ANALYSIS tools for the chat agent — a Claude-Code-style tool belt.

Registers the file/search/terminal tools that let the agent INVESTIGATE a real codebase the way
Claude Code does: grep the tree for a term ("the Apple Pay button"), read the matching files, list
directories, glob for files, run read-only shell/git commands, and extract a file's symbol outline.
Every tool follows the EXACT `webtool/agent.py::_exec_tool` generator contract (yield live `step`
events, end with `("__result__", text)`), so the existing frontend timeline renders each code step —
"Searched code for X", "Read file Y", "Ran: <command>" — with zero per-tool frontend changes.

SCOPE: there is deliberately NO local-project fallback.  A user must explicitly provide a repository
for chat analysis, or Act must supply the workspace's approved GitHub repository.  Every checkout is
stored beneath a hashed workspace/user/thread directory, expires after one hour, and is deleted on expiry.
This makes the code tools incapable of being prompt-injected into reading Vernais's own server checkout
or another tenant's checkout.  Reads remain path-confined to that one temporary root; nothing writes to a
codebase after it has been obtained.
"""
import contextlib
import contextvars
import hashlib
import os
import re
import shlex
import shutil
import subprocess
import threading
import time
import tempfile
import zipfile
from urllib.parse import urlparse

import httpx

from . import registry

# ── configuration / knobs ───────────────────────────────────────────────────────────────────────
# There is no default code root.  In particular, NEVER default to this application checkout: an LLM tool
# prompt can be manipulated, but it must not gain a capability to inspect the hosting product's source.
CODE_ROOT = ""
BASH_ENABLED = os.environ.get("CODE_AGENT_BASH", "0") == "1"            # run_bash OFF by default (SEC: raw shell is unsafe multi-tenant; set 1 to enable)
BASH_TIMEOUT = int(os.environ.get("CODE_AGENT_BASH_TIMEOUT", "30"))      # seconds per run_bash
OUTPUT_CAP = int(os.environ.get("CODE_AGENT_OUTPUT_CAP", "16000"))       # chars per tool result
SEARCH_MAX = int(os.environ.get("CODE_AGENT_SEARCH_MAX", "200"))         # ceiling on matches a search returns
SEARCH_DEFAULT = int(os.environ.get("CODE_AGENT_SEARCH_DEFAULT", "80"))  # default when the model doesn't ask for more (raised from 60: the model often forgets to raise it on a capped broad audit grep, so give more recall by default; OUTPUT_CAP still bounds the size)
PER_FILE_MAX = int(os.environ.get("CODE_AGENT_PER_FILE_MAX", "12"))      # matches shown per file (was 5 — too few)
READ_MAX_LINES = int(os.environ.get("CODE_AGENT_READ_MAX_LINES", "600")) # max lines per read_file
# GitHub / git repo loading (Stage 1) — clone external codebases here, sandboxed + bounded.
REPOS_DIR = os.path.expanduser(os.environ.get("CODE_AGENT_REPOS_DIR", "~/.cache/atmos_kg/user_codebases"))
CLONE_TIMEOUT = int(os.environ.get("CODE_AGENT_CLONE_TIMEOUT", "180"))   # seconds for a git clone
CLONE_MAX_MB = int(os.environ.get("CODE_AGENT_CLONE_MAX_MB", "400"))     # refuse a checkout bigger than this
CLONE_DEPTH_MAX = int(os.environ.get("CODE_AGENT_CLONE_DEPTH_MAX", "500"))  # cap on a model-requested depth
CLONE_ENABLED = os.environ.get("CODE_AGENT_CLONE", "1") == "1"
CLONE_TTL_SEC = max(60, int(os.environ.get("CODE_AGENT_CLONE_TTL_SEC", "3600")))
# FRESHNESS: re-fetch an ON-DISK checkout older than this before REUSING it for a NEW investigation, so a
# session started hours later analyzes current HEAD (not a stale snapshot → the "file is missing" trap). Only
# gates the on-disk reuse (a prior/expired session); an ACTIVE in-conversation checkout stays stable (no
# mid-investigation churn / citation drift). 0 disables (always reuse within CLONE_TTL_SEC).
CODE_AGENT_FRESH_SEC = int(os.environ.get("CODE_AGENT_FRESH_SEC", "1800"))
# only these hosts may be cloned (https only) — no arbitrary URLs, no file://, no ssh, no localhost
_GIT_HOST_RX = re.compile(r"^https://(www\.)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|"
                          r"git\.sr\.ht|gitea\.com)/[\w.\-]+/[\w.\-]+/?", re.I)
_GITHUB_REPO_RX = re.compile(r"^https://(?:www\.)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$", re.I)

# ── ACTIVE CODEBASE per isolated analysis scope ───────────────────────────────────────────────────
# The old implementation mapped only ``thread_id -> root`` and fell back to the local product checkout.
# That was not a tenant boundary: an Act worker has no chat thread (key None) and concurrent users can use
# the same thread id.  The scope below includes workspace + user + invocation, and NO scope means NO root.
_ACTIVE_REPOS = {}  # scope_key -> {root, expires_at, owner, url}; never a plain shared path
_thread_id_fn = lambda: None
_scope_fn = lambda: {}
_workspace_codebase_fn = lambda: None   # server callback → the workspace's approved codebase (Settings → Codebase)
_scope_override = contextvars.ContextVar("codebase_analysis_scope", default=None)
_repo_lock = threading.RLock()
_ensure_lock = threading.Lock()         # serializes the auto-load clone so a first code turn can't double-clone


def bind(thread_id_fn, scope_fn=None, workspace_codebase_fn=None):
    """Inject request-local identity from the server.

    ``scope_fn`` returns only metadata (workspace_id, user_id, thread_id, allowed_urls); it never accepts
    a filesystem path.  This keeps agent prompt text from changing the codebase authority.

    ``workspace_codebase_fn`` is a server-trusted callback returning the ACTIVE workspace's approved
    codebase (the repo saved in Settings → Codebase) as ``{"url", "full_name"}`` or None. It is the
    authority for chat auto-load — resolved on demand, so a non-code turn never pays for it. The model
    cannot influence it (it comes from workspace config, not prompt text), so it is safe to clone without
    the per-message allow-list that gates a user-pasted URL.
    """
    global _thread_id_fn, _scope_fn, _workspace_codebase_fn
    if callable(thread_id_fn):
        _thread_id_fn = thread_id_fn
    if callable(scope_fn):
        _scope_fn = scope_fn
    if callable(workspace_codebase_fn):
        _workspace_codebase_fn = workspace_codebase_fn


def _tid():
    override = _scope_override.get()
    if isinstance(override, dict) and override.get("thread_id"):
        return str(override["thread_id"])
    try:
        return _thread_id_fn()
    except Exception:                                                   # noqa: BLE001
        return None


def _scope():
    override = _scope_override.get()
    if isinstance(override, dict):
        return dict(override)
    try:
        value = _scope_fn()
        return dict(value) if isinstance(value, dict) else {}
    except Exception:                                                   # noqa: BLE001
        return {}


def _scope_key(scope=None):
    scope = scope or _scope()
    wid = str(scope.get("workspace_id") or "")
    uid = str(scope.get("user_id") or "")
    tid = str(scope.get("thread_id") or _tid() or "")
    # Fail closed: lack of an authenticated scope never becomes a shared "None" checkout.
    if not wid or not uid or not tid:
        return ""
    return hashlib.sha256((wid + "\x00" + uid + "\x00" + tid).encode()).hexdigest()


def _cleanup_record(key, record=None):
    with _repo_lock:
        rec = record or _ACTIVE_REPOS.pop(key, None)
        if record is not None:
            _ACTIVE_REPOS.pop(key, None)
    root = (rec or {}).get("root") if isinstance(rec, dict) else ""
    if root:
        _purge_code_index(root)
        _remove_checkout(root)


def _remove_checkout(path):
    """Delete only a checkout object itself; never follow a planted symlink during cleanup."""
    try:
        if os.path.islink(path) or (os.path.lexists(path) and not os.path.isdir(path)):
            os.unlink(path)
        else:
            shutil.rmtree(path, ignore_errors=True)
    except OSError:
        pass


def _purge_code_index(root):
    """The semantic index stores source chunks/vectors separately from the checkout.  It is part of the
    same customer-code retention boundary and must disappear with an expired temporary repository."""
    try:
        from brain.code import index as _index
        _index.forget_index(root, purge_disk=True)
    except Exception:  # noqa: BLE001 — never leave checkout deletion blocked by a cache hiccup
        pass


def _expire_scope(key):
    with _repo_lock:
        rec = _ACTIVE_REPOS.get(key)
    if rec and float(rec.get("expires_at") or 0) <= time.time():
        _cleanup_record(key, rec)


def _active_record():
    key = _scope_key()
    if not key:
        return None
    # SLIDE the expiry forward on USE, BEFORE the expiry check: CLONE_TTL_SEC is IDLE retention, NOT a
    # deadline to delete a checkout the agent is actively reading. Tearing it down mid-audit (the 1-hour TTL
    # crossing during a long sweep) caused false 'file missing' + citation drift + a reindex stall — breaking
    # the code's own stability guarantee. A checkout used every tool call never crosses the TTL mid-turn; one
    # left IDLE past the TTL is not slid (still <= now) and _expire_scope cleans it as before. This also makes
    # the background expiry Timer a no-op on an active checkout (it re-checks expires_at, now in the future).
    with _repo_lock:
        _r = _ACTIVE_REPOS.get(key)
        if isinstance(_r, dict) and _r.get("root") and float(_r.get("expires_at") or 0) > time.time():
            _r["expires_at"] = time.time() + CLONE_TTL_SEC
    _expire_scope(key)
    with _repo_lock:
        rec = _ACTIVE_REPOS.get(key)
    if not isinstance(rec, dict) or not os.path.isdir(rec.get("root") or ""):
        return None
    root = rec.get("root") or ""
    scope_root = os.path.realpath(os.path.join(REPOS_DIR, key))
    real = os.path.realpath(root)
    # A checkout root is trusted only when it is a real (non-symlink) child of its exact hashed scope.
    # This closes a local/artifact symlink from turning an otherwise-confined code read into host-file access.
    if os.path.islink(root) or not real.startswith(scope_root + os.sep):
        _cleanup_record(key, rec)
        return None
    return rec


def _workspace_codebase():
    """The active workspace's approved codebase (Settings → Codebase) as {url, full_name}, or None.
    Pulled from the server callback ON DEMAND, so a normal chat turn never triggers the lookup."""
    try:
        rec = _workspace_codebase_fn()
    except Exception:                                                   # noqa: BLE001
        return None
    if not isinstance(rec, dict):
        return None
    url = _canonical_repo_url(str(rec.get("url") or ""))
    full = str(rec.get("full_name") or "").strip()
    return {"url": url, "full_name": full} if url else None


def _human_age(sec):
    sec = max(0, int(sec or 0))
    if sec < 90:
        return "just now"
    if sec < 5400:
        return f"{max(1, sec // 60)} min"
    if sec < 172800:
        return f"{max(1, sec // 3600)} hr"
    return f"{sec // 86400} day(s)"


def codebase_note():
    """A one-line `[CODEBASE]` snapshot note for the code-turn system prompt: WHICH repo is analyzed and
    HOW OLD the checkout is — so the model qualifies every 'not found' / absence claim to the snapshot
    (the research's fix for confidently reporting a file as 'missing from the repo'). CHEAP + never-raise:
    reads the ALREADY-active checkout's metadata; it does NOT trigger a clone (returns a generic note when
    nothing is loaded yet, which still tells the model to scope absence to the checkout)."""
    try:
        wc = _workspace_codebase()
    except Exception:                                              # noqa: BLE001
        wc = None
    repo = (wc or {}).get("full_name") or "the workspace repository"
    age_txt = None
    try:
        rec = _active_record()
        root = (rec or {}).get("root")
        if root:
            ts = float((rec or {}).get("loaded_at") or 0) or os.stat(root).st_mtime
            age_txt = _human_age(time.time() - ts)
    except Exception:                                              # noqa: BLE001
        age_txt = None
    when = f", fetched {age_txt} ago" if age_txt else " (loaded when you first call a code tool)"
    return (f"[CODEBASE] You are analyzing a CHECKOUT of {repo}{when}. This snapshot may NOT include the "
            "newest pushes or uncommitted local changes. So a code tool returning 'not found' can mean "
            "'not in THIS snapshot' as easily as 'does not exist' — scope any absence claim to the snapshot "
            "(e.g. 'not present in this checkout; may exist in newer/local changes'), and never assert a "
            "file was deleted or never existed on the strength of a failed search.")


def _ensure_active_codebase():
    """Auto-load the workspace's approved codebase (Settings → Codebase) into this scope's checkout when
    nothing is active yet — so the chat's code tools work WITHOUT the user pasting a repository URL, the
    same repo Act uses. No-op unless a workspace codebase is configured. Returns the checkout root or None.

    The URL comes from workspace configuration via the trusted server callback, never from model/prompt
    text, so it does NOT go through the per-message allow-list that gates a user-pasted clone. A private
    repo is fetched with the connected GitHub token via the same authenticated-archive path Act uses."""
    if not CLONE_ENABLED:
        return None
    wc = _workspace_codebase()
    if not wc:
        return None
    clean = wc["url"]
    key, dest = _scoped_dest(clean)
    if not key or not dest:
        return None
    with _ensure_lock:
        rec = _active_record()                      # double-checked: another thread may have just loaded it
        if rec:
            return rec.get("root")
        if os.path.islink(dest):
            _remove_checkout(dest)
        # Reuse an on-disk checkout only if it is FRESH ENOUGH; a stale one (a session resumed hours later)
        # is dropped so the re-fetch below pulls current HEAD — bounding "analyzed an old snapshot" staleness.
        if os.path.isdir(dest):
            try:
                _stale = CODE_AGENT_FRESH_SEC > 0 and (time.time() - os.stat(dest).st_mtime) > CODE_AGENT_FRESH_SEC
            except Exception:                                          # noqa: BLE001
                _stale = False
            if _stale:
                # rebuild the semantic index against the FRESH bytes — else codebase_search would serve
                # stale chunks while read_file shows new bytes (line drift → the citation gate misfires).
                _purge_code_index(dest)
                _remove_checkout(dest)
            elif _set_active_checkout(key, dest, clean):               # fresh enough → reuse in-scope
                return dest
        if os.path.exists(dest):
            _remove_checkout(dest)
        os.makedirs(os.path.dirname(dest), mode=0o700, exist_ok=True)
        # authority to load the workspace repo (incl. a private one via the connected token) — github_repo
        # is set from trusted workspace config, so _github_archive_checkout's owner/repo match succeeds.
        scope = {**_scope(), "github_repo": wc["full_name"]}
        try:
            if _github_archive_checkout(clean, dest, scope):
                _set_active_checkout(key, dest, clean)
                return dest
        except Exception:                                              # noqa: BLE001 — fall through to a public clone
            _remove_checkout(dest)
        # public fallback: an unauthenticated shallow clone (a public repo saved in Settings)
        clean_git = clean if clean.endswith(".git") else clean + ".git"
        try:
            out = subprocess.run(
                ["git", "-c", "core.hooksPath=/dev/null", "clone", "--depth", "1", "--single-branch", clean_git, dest],
                capture_output=True, text=True, timeout=CLONE_TIMEOUT, env=_git_env())
        except Exception:                                              # noqa: BLE001
            _remove_checkout(dest)
            return None
        if out.returncode != 0:
            _remove_checkout(dest)
            return None
        _n, mb, _langs = _repo_meta(dest)
        if mb > CLONE_MAX_MB:
            _remove_checkout(dest)
            return None
        _set_active_checkout(key, dest, clean)
        return dest


def _active_root():
    rec = _active_record()
    if rec:
        return rec.get("root")
    # Nothing cloned yet — auto-load the workspace's approved codebase (Settings → Codebase) if one is
    # configured. This is what lets a chat code question "just work" after saving a repo in Settings.
    return _ensure_active_codebase()


def _codebase_required_message():
    # If a workspace codebase IS configured, auto-load already tried and failed — say so, don't tell the
    # user to paste a URL they shouldn't need. Only ask for a URL when no workspace repo is set.
    if _workspace_codebase():
        return ("Your workspace codebase is selected in Settings → Codebase, but it could not be loaded — "
                "usually the GitHub connection expired or the repository is unavailable. Reconnect GitHub "
                "(or re-select the repository) in Settings → Codebase, or paste an https repository URL here "
                "to analyze that instead.")
    return ("No codebase is connected. Choose your GitHub repository in Settings → Codebase (it is then used "
            "automatically here), or include an https repository URL in your message to analyze that one. "
            "Vernais's own server source is never available to this tool.")


@contextlib.contextmanager
def analysis_scope(*, workspace_id, user_id, thread_id, allowed_urls=None, github_repo=""):
    """Temporarily bind a non-chat analysis worker to exactly one tenant/user invocation.

    Act calls this around its background code agent.  The caller supplies an approved GitHub ``owner/repo``;
    the agent still has to use ``clone_repo`` and cannot switch to a local path or another URL.
    """
    scope = {
        "workspace_id": str(workspace_id or ""), "user_id": str(user_id or ""),
        "thread_id": str(thread_id or ""), "allowed_urls": list(allowed_urls or []),
        "github_repo": str(github_repo or ""),
    }
    token = _scope_override.set(scope)
    try:
        yield
    finally:
        _scope_override.reset(token)

# Directories that are noise for code analysis — never searched/walked. Includes data/secret dirs
# (.chat_backup, .cache) so the code agent can't read tenant chat backups or local caches.
_SKIP_DIRS = {".git", "node_modules", ".next", "__pycache__", ".venv", "venv", "dist", "build",
              ".cache", ".pytest_cache", ".mypy_cache", "coverage", ".turbo", "out", ".vercel",
              "site-packages", ".idea", ".vscode", ".chat_backup", ".atmos-searxng", ".ppocr-venv"}

# SECRETS / sensitive files the code agent must NOT read, search, list, or cat — even though they sit
# inside the repo root. This is the load-bearing protection for a code-analysis tool that runs on the
# SERVER: without it, `read_file('.env')` / `cat .env` would hand the model the API keys, DB creds, and
# encryption keys. Matched on the basename (case-insensitive).
#
# TWO TIERS (the fix for the "secretbox.py is missing" hallucination): the old single regex blocked ANY
# basename containing `secret`/`creds`/`token`/`password` — which also hid legitimate SOURCE CODE like
# `secretbox.py`, `db_creds.py`, `password_reset.py`, `token_service.py`, `credentials_form.jsx`. The code
# tools then returned "not found" for real files and the agent confidently reported them as ABSENT.
#   • TIER 1 — ALWAYS block, regardless of extension: real credential/key/config/DATA files that hold
#     secret VALUES or tenant data (`.env`, `*.pem/.key/...`, `id_rsa`, `creds.json`, `.jsonl`, `.db`, …).
#     These are never source code, so blocking them can't hide code the agent needs.
#   • TIER 2 — a secret-ish NAME (`secret`/`credential`/`creds`/`token`/`apikey`/`password`) blocks ONLY a
#     NON-SOURCE file (`secrets.json`, `credentials.yaml`, `api_keys.txt`). A file with a SOURCE extension
#     (`.py/.js/.ts/.go/…`) is a module to READ — its secret VALUES live in the .env/.json/.pem TIER-1
#     files, which stay blocked. So `secretbox.py` is now readable; `secrets.json` is still blocked.
_ALWAYS_BLOCK_RX = re.compile(
    r"(?i)(^\.env($|\.)|(^|\.)env\.(local|production|development|prod)$|^\.envrc$|"
    r"\.(pem|key|p12|pfx|keystore|jks)$|(^|_)id_rsa|(^|_)id_ed25519|"
    r"\.npmrc$|\.pypirc$|\.netrc$|\.htpasswd$|"
    # chat/data backups (cross-tenant) — .chat_backup files, JSONL dumps, raw backup files (SEC-003)
    r"^chat_messages\.jsonl$|^chat_conversations\.jsonl$|\.jsonl$|\.bak$|backup|"
    # per-workspace scrape corpora/state dumped at the repo root (V025/V031)
    r"^scrape_ws.*\.json$|^_webscrape.*\.json$|^_scrape_.*\.json$|"
    r"_enc_key$|\.enc_key$|service.?account.*\.json$|\.sqlite\d?$|\.db$)")
# a secret-ish NAME — blocks only when the file is NOT source code (see _is_sensitive). `creds?` is bounded
# so `credit_card`/`accreditation` don't match; `token`/`password` bounded so `tokenizer.py` still reads.
_NAME_SECRET_RX = re.compile(
    r"(?i)(secret|credential|(^|[._-])creds?([._-]|$)|"
    r"(^|[._-])(tokens?|api[_-]?keys?|passwd|passwords?)([._-]|$))")
# recognized SOURCE-CODE extensions — a secret-NAMED file with one of these is a module to read, not a
# secret to hide (its values are in the tier-1 config/data files, which stay blocked).
_SOURCE_EXTS = frozenset({
    ".py", ".pyi", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".go", ".rs", ".java",
    ".kt", ".kts", ".scala", ".rb", ".php", ".c", ".cc", ".cpp", ".cxx", ".h", ".hh", ".hpp", ".cs",
    ".swift", ".m", ".mm", ".sh", ".bash", ".zsh", ".lua", ".r", ".pl", ".pm", ".ex", ".exs", ".clj",
    ".cljs", ".dart", ".groovy", ".gradle", ".vue", ".svelte", ".astro", ".elm", ".erl", ".hs", ".fs",
})


def _is_sensitive(path):
    base = os.path.basename(path or "")
    if _ALWAYS_BLOCK_RX.search(base):
        return True                                          # real credential/key/data file — never source
    if _NAME_SECRET_RX.search(base):
        # a secret-ish NAME hides the file ONLY when it is NOT source code — so `secretbox.py`,
        # `password_reset.py`, `token_service.py` (modules to read) pass, while `secrets.json`,
        # `credentials.yaml`, `api_keys.txt` (values) stay blocked.
        return os.path.splitext(base)[1].lower() not in _SOURCE_EXTS
    return False


# ── CONTENT-LEVEL SECRET REDACTION ────────────────────────────────────────────────────────────────
# The two-tier _is_sensitive fix lets the agent READ source files (the point of code analysis). But a
# source file can HARDCODE a secret VALUE (an `API_KEY = "sk-..."`, a pasted private key) — which would
# then be streamed to the LLM. So redact the secret VALUE on read (keep the code readable): strictly safer
# than the old filter, which sent hardcoded secrets in any NORMALLY-named file straight through. Line-count
# preserving (each line → one line) so read_file line numbers / citations never drift.
_PEM_BEGIN = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")
_PEM_END = re.compile(r"-----END [A-Z0-9 ]*PRIVATE KEY-----")
_SECRET_LINE_RULES = [
    (re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), "[REDACTED-AWS-KEY]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}\b"), "[REDACTED-JWT]"),
    (re.compile(r"\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{24,}|xox[baprs]-[A-Za-z0-9-]{12,}|"
                r"gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{24,}|"
                r"SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|(?:sk|rk|pk)_live_[A-Za-z0-9]{16,}|"
                r"glpat-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{20,}|dckr_pat_[A-Za-z0-9_-]{16,})\b"),
     "[REDACTED-SECRET]"),
]
# a secret-NAMED variable assigned a hardcoded string literal (≥12 chars)
_SECRET_ASSIGN_RX = re.compile(
    r"(?i)((?:password|passwd|secret|secret_key|api[_-]?key|apikey|access[_-]?key|private[_-]?key|"
    r"client[_-]?secret|auth[_-]?token|bearer[_-]?token)\s*[:=]\s*)(['\"])([^'\"\n]{12,})\2")


def _redact_assign(m):
    val = m.group(3)
    low = val.lower()
    # keep env refs / placeholders / obvious non-secrets readable — redact only a real-looking literal
    if " " in val or any(t in low for t in ("env", "os.", "process.", "getenv", "your", "xxx", "changeme",
                                            "placeholder", "example", "dummy", "sample", "<", "{{", "${",
                                            "todo", "none", "null", "redacted")):
        return m.group(0)
    return f"{m.group(1)}{m.group(2)}[REDACTED SECRET]{m.group(2)}"


def _redact_secret_lines(lines):
    """Redact secret VALUES in a list of raw lines (keepends-style). Returns a SAME-LENGTH list so line
    numbers are preserved. Never raises."""
    try:
        out, in_pem = [], False
        for ln in lines:
            nl = "\n" if ln.endswith("\n") else ""
            if in_pem:
                if _PEM_END.search(ln):
                    in_pem = False
                    out.append(ln)
                else:
                    out.append("[REDACTED PRIVATE KEY]" + nl)
                continue
            if _PEM_BEGIN.search(ln):
                in_pem = True
                out.append(ln)
                continue
            red = ln
            for rx, repl in _SECRET_LINE_RULES:
                red = rx.sub(repl, red)
            red = _SECRET_ASSIGN_RX.sub(_redact_assign, red)
            out.append(red)
        return out
    except Exception:                                              # noqa: BLE001 — redaction must never break a read
        return lines


def _redact_secrets(text):
    return "".join(_redact_secret_lines((text or "").splitlines(keepends=True)))


_DOC_EXTS = (".md", ".mdx", ".markdown", ".rst", ".txt", ".adoc")


def _is_doc(rel):
    """A documentation/markdown file (may describe STALE/renamed code) — surfaced AFTER real source so the
    model answers 'where is X in the code' from actual source, not a stale doc (the blue-border MISS)."""
    low = (rel or "").lower().replace("\\", "/")
    return low.endswith(_DOC_EXTS) or low.startswith("docs/") or "/docs/" in low


def _cmd_touches_secret(cmd):
    """True if ANY token of a shell command is a sensitive file (the regex is basename-anchored, so we
    must split the command and check each argument — `cat .env` would otherwise slip past a raw search)."""
    for tok in re.split(r"[\s|;&<>()'\"]+", cmd or ""):
        if tok.strip() and _is_sensitive(os.path.basename(tok.strip())):  # basename keeps the leading dot of .env
            return True
    return False
# Binary / non-code extensions skipped by the python search fallback.
_SKIP_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf", ".zip", ".gz", ".tar",
             ".woff", ".woff2", ".ttf", ".otf", ".eot", ".mp4", ".mov", ".mp3", ".lock", ".map",
             ".pyc", ".so", ".dylib", ".bin", ".class", ".jar"}

# Catastrophic / system-mutating shell patterns refused by run_bash (read & git analysis stay allowed).
_BASH_DENY = re.compile(
    r"(?i)(\brm\s+-[a-z]*[rf]|\brmdir\b|\bmkfs|\bdd\s+if=|:\(\)\s*\{|>\s*/dev/(?!null\b)|\bshutdown\b|\breboot\b|"
    r"\bhalt\b|\bpoweroff\b|\bkillall\b|\bpkill\b|\bkill\s+-9\b|\bchmod\s+-R\b|\bchown\s+-R\b|\bsudo\b|"
    r"\bsu\s|\bmv\s+~|\bmv\s+/|>\s*/etc/|\btruncate\b|\bgit\s+(push|reset\s+--hard|clean\s+-[a-z]*f|"
    r"checkout\s+\.|stash\s+drop)|\bnpm\s+(install|i|ci|publish)|\byarn\s+(add|install)|\bpip\s+install|"
    r"\bpip3\s+install|\bbrew\s+(install|uninstall)|\bapt(-get)?\s+(install|remove)|"
    # pipe into ANY interpreter/shell (not just sh/bash) — `… | python`/`| node`/`| perl` is code execution
    r"\|\s*(sh|bash|zsh|ksh|fish|python3?|ruby|node|deno|bun|perl|php|awk|gawk|tcl|lua|Rscript)\b|"
    r"\bnc\s+-|\bmkfifo\b|\bcrontab\b|\beval\b|\bexec\b)")
# STANDALONE-command denylist (SEC-001/SEC-002): the _BASH_DENY pipe-into rule only catches `… | python`,
# NOT a DIRECT invocation (`python3 -c …`, `node -e …`, `curl http://…`). Refuse interpreter binaries
# (arbitrary code execution) AND network/egress binaries (exfiltration) when they appear as a COMMAND —
# at the start of the line or right after a separator (; && || | & or a leading `(`/subshell). Read-only
# inspection commands (ls/cat/grep/find/git/head/tail/wc/tree/rg/sed/sort/uniq/diff…) are unaffected.
# git fetch over the network stays available via the separate, host-allowlisted clone_repo path.
_BASH_STANDALONE_DENY = re.compile(
    r"(?i)(?:^|[;&|]|&&|\|\||\()\s*"
    r"(?:env\s+\S+=\S+\s+)*"                                   # skip leading VAR=val assignments
    r"(?:command\s+|exec\s+|nohup\s+|time\s+|\\)?"             # skip common wrappers
    r"(?:/\S*/)?"                                              # skip an absolute path prefix (/usr/bin/python3)
    r"(sh|bash|zsh|ksh|fish|dash|csh|tcsh|env|xargs|watch|parallel|make|nice|timeout|stdbuf|setsid|"
    r"script|expect|"                                          # shells + command RUNNERS/wrappers → re-entry
    r"python|python2|python3|node|nodejs|deno|bun|ruby|perl|php|awk|gawk|lua|luajit|tclsh|Rscript|"
    r"osascript|groovy|scala|ghc|runghc|"                      # interpreters → arbitrary code execution
    r"curl|wget|nc|ncat|socat|ssh|scp|sftp|ftp|tftp|telnet|"   # network / egress / exfil binaries
    r"nslookup|dig|host)"
    r"(?=$|[\s;&|<>'\"])")                                     # only when it's the command token, not a substring
# run_bash gets a SCRUBBED env — NEVER {**os.environ}, which would let `env`/`printenv`/`echo $NVIDIA_API_KEY`
# dump every API key + DB password into the chat answer. Only non-secret shell essentials pass through, so
# there is simply nothing sensitive in the subprocess environment to leak (the load-bearing secret fix).
_BASH_ENV = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM",
                                        "SHELL", "USER", "TZ") if k in os.environ}
_BASH_ENV.update({"GIT_PAGER": "cat", "PAGER": "cat", "GIT_TERMINAL_PROMPT": "0"})


def _git_env():
    """A SCRUBBED env for `git clone` (SEC-034) — NEVER {**os.environ}, which leaks EVERY secret (API
    keys, DB passwords, encryption keys) into the git subprocess. Only PATH/HOME shell essentials +
    any GIT_* the host already set pass through; non-interactive + no system/global config + no hooks
    so a malicious repo can't run a hook or read a credential helper."""
    env = dict(_BASH_ENV)
    env.update({k: v for k, v in os.environ.items() if k.startswith("GIT_")})
    env.update({"GIT_TERMINAL_PROMPT": "0", "GIT_ASKPASS": "echo", "GCM_INTERACTIVE": "never",
                "GIT_CONFIG_NOSYSTEM": "1"})
    return env
# Best-effort path confinement on shell=True: refuse commands that reference sensitive SYSTEM paths or
# common credential files anywhere on the host (true multi-tenant confinement needs a sandbox / BASH off).
_BASH_PATH_DENY = re.compile(
    r"(?i)(/etc/|/private/etc/|/var/|/root/|/proc/|/sys/|(^|[\s'\"=])~?/?\.ssh\b|/\.aws\b|/\.gnupg\b|"
    r"\.config/|\bid_rsa\b|\bid_ed25519\b|\bauthorized_keys\b|\bknown_hosts\b|\.pem\b|\.netrc\b|"
    r"/\.docker/config|aws/credentials)")
# Shell constructs that let a benign-looking command HIDE a denied one (`echo $(rm -rf /)`, backticks,
# process substitution) or WRITE a file. run_bash is READ-ONLY inspection — it never needs command
# substitution or output redirection — so these are refused, which closes the denylist-bypass the review
# found. Safe stderr redirects (2>/dev/null, 2>&1) ARE allowed; a pipe (|) into head/grep/wc is fine.
_BASH_SAFE_REDIR = ("2>/dev/null", "2>&1", "1>&2", "&>/dev/null", "2>&-", "2> /dev/null")


def _bash_injection(cmd):
    safe = cmd
    for tok in _BASH_SAFE_REDIR:
        safe = safe.replace(tok, " ")
    # after removing the allowed stderr forms, any remaining substitution/process-sub/redirect is unsafe
    return bool(re.search(r"\$\(|`|<\(|>\(|>>|>", safe))


# ── run_bash POSITIVE ALLOWLIST + path confinement (SEC: F001/F002/F011/F053) ─────────────────────
# A denylist over shell=True can NOT be made sound: `sh -c '…'` / `env python3 …` / `echo url | xargs
# curl` re-enter an interpreter, a NEWLINE 2nd line hides a command from the position-anchored denylist,
# and glob/quote/$-indirection (`cat .en*`, `cat .en''v`, `c=.env;cat $c`) or an absolute path
# (`cat /Users/x/y`) read a secret the basename check can't see. run_bash is READ-ONLY inspection, so we
# ADD a positive allowlist: the leading binary of EVERY sub-command must be a known read-only tool, no
# control chars / $-expansion, and every path argument must stay inside the active root. sed/awk are
# DELIBERATELY excluded (`sed -i` writes, `awk`/`sed …e` execute — awk is also in the interpreter deny).
# NOTE: `xxd` is DELIBERATELY excluded (V4) — `xxd -r` + a 2nd positional WRITE a file (RCE via overwriting
# an imported module under uvicorn reload); `od`/`strings` cover read-only hex/string inspection. `sort` and
# `uniq` stay but their output-file mechanisms (`sort -o`, `uniq IN OUT`) are refused in _check_subcommand.
_BASH_ALLOW = {
    "ls", "cat", "head", "tail", "wc", "grep", "egrep", "fgrep", "rg", "find", "sort",
    "uniq", "diff", "stat", "file", "echo", "printf", "git", "cut", "tr", "nl", "tac", "column",
    "fold", "fmt", "realpath", "dirname", "basename", "readlink", "which", "type", "date", "pwd",
    "du", "comm", "join", "paste", "rev", "seq", "cmp", "look", "od", "strings", "expand",
    "unexpand", "jq",
}
_BASH_WRAPPERS = {"command", "nohup", "time", "builtin"}                 # benign prefixes to skip
_GIT_NET_SUB = {"clone", "fetch", "pull", "push", "remote", "ls-remote", "submodule"}  # network git → refuse
# Read-only git subcommands the code agent may run. Anything else (incl. an unknown = a repo-defined ALIAS)
# is refused — an alias whose value starts with '!' runs the raw string in /bin/sh (V001/V013 RCE).
_GIT_READONLY_SUB = {"log", "show", "diff", "blame", "status", "rev-parse", "ls-files", "ls-tree",
                     "cat-file", "describe", "shortlog", "rev-list", "name-rev", "symbolic-ref",
                     "for-each-ref", "grep", "reflog", "whatchanged", "count-objects", "var", "help",
                     "show-ref", "merge-base", "diff-tree", "diff-index"}
# git GLOBAL options that re-enter a shell or escape the root — -c key=val (alias '!', core.fsmonitor,
# diff.external, core.pager, core.sshCommand), -C/--git-dir/--work-tree (dir escape), --exec-path (V001/V013).
# NOTE: -p/--paginate are NOT here — they only invoke the pager, which _BASH_ENV forces to `cat` (harmless),
# and blocking them breaks legit read-only `git log -p` / `git cat-file -p`. The real vector is -O/
# --open-files-in-pager (OVERRIDES the pager with an arbitrary command → sh -c), handled in _check_subcommand.
_GIT_DANGER_FLAG = re.compile(r"(?i)^(-c|-C|--config(-env)?|--exec-path|--namespace|--git-dir|--work-tree)(=.*)?$")
_ASSIGN_RX = re.compile(r"^[A-Za-z_]\w*=")                              # a leading VAR=val assignment
# V4: catch -fprint0 too (a WRITE action) and drop the brittle \b (never matched between 't' and '0').
_FIND_EXEC_RX = re.compile(r"(?i)^-(exec|execdir|ok|okdir|delete|fls|fprintf|fprint0|fprint)(?=$|[=\s])")
# V5 (GENERAL, not per-tool): any long flag that makes an allowlisted tool SPAWN A PROGRAM or WRITE A FILE
# without a shell metachar → refused for EVERY sub-command. This is the class fix for the run_bash
# allowlist whack-a-mole (rg --pre / --hostname-bin / --search-zip, sort|tar --compress-program, git
# --output, any --<x>-program/-bin/-cmd/-command, --output/--output-file). Short ambiguous flags (-o, -z,
# -C) mean READ for some tools (grep -o/-C null-sep/context, sort -z) so they stay TOOL-SCOPED, not here.
_DANGER_ARG_RX = re.compile(
    r"(?i)^--(pre|pre-glob|hostname-bin|search-zip|compress-program|use-compress-program|"
    r"output|output-file|[a-z][a-z0-9-]*-(program|bin|cmd|command))(=.*)?$")


def _path_token_safe(tok, root, real_root):
    """One argv token must not reference a path OUTSIDE the active root or a secret (SEC: F011/F053).
    Absolute/home paths are refused; a glob is expanded and each match re-checked; a relative path is
    realpath-confined so `../` can't escape and `cat .en*` can't glob to `.env`."""
    if not tok or tok.startswith("-"):
        return True
    if tok in ("/dev/null", "/dev/stdin", "/dev/stdout", "/dev/stderr"):
        return True
    if tok.startswith("/") or tok.startswith("~"):
        return False                                                    # absolute / home path → outside the repo
    if any(ch in tok for ch in "*?[]"):                                 # a glob → expand + re-check each match
        try:
            import glob as _glob
            matches = _glob.glob(os.path.join(root, tok), recursive=True)
        except Exception:                                               # noqa: BLE001
            return False
        for m in matches:
            real = os.path.realpath(m)
            if not (real == real_root or real.startswith(real_root + os.sep)) or _is_sensitive(real):
                return False
        return True
    if "/" in tok or tok.startswith("."):                              # a plain path → confine + sensitivity
        real = os.path.realpath(os.path.join(root, tok))
        if not (real == real_root or real.startswith(real_root + os.sep)) or _is_sensitive(real):
            return False
        # V4: mirror _resolve — never read OR write a path inside a skip dir (.git/config, .cache,
        # .chat_backup cross-tenant dumps). Blocks `git log --output=.git/config` and reads of .git internals.
        inside = os.path.relpath(real, real_root)
        if inside != "." and any(part in _SKIP_DIRS for part in inside.split(os.sep)):
            return False
    return True


def _check_subcommand(words, root, real_root):
    i = 0
    while i < len(words) and os.path.basename(words[i]) in _BASH_WRAPPERS:
        i += 1                                                          # skip benign wrappers (command/nohup/time/builtin)
    words = words[i:]
    if not words:
        return True                                                     # an empty group is harmless
    # V6: refuse a leading VAR=val env assignment. With shell=True the shell APPLIES it to the allowlisted
    # binary's environment, and git/rg honor env vars that spawn a program — GIT_EXTERNAL_DIFF runs via
    # `sh -c`, plus RIPGREP_CONFIG_PATH / GIT_PAGER / GIT_SSH* / LD_* / DYLD_* / BASH_ENV / IFS — i.e.
    # arbitrary RCE on an allowlisted read-only tool. A read-only inspector never needs an inline assignment.
    if _ASSIGN_RX.match(words[0]):
        return False
    leading = os.path.basename(words[0]).lower()
    if leading not in _BASH_ALLOW:
        return False                                                    # shells/env/xargs/interpreters/net → refuse
    # V6: bare `-` (stdin) enables `uniq - OUT` and other stdin→output-positional WRITES; never needed for
    # read-only inspection, so refuse it for every tool.
    if any(w == "-" for w in words[1:]):
        return False
    # V6: recursion that DEFEATS ignore/hidden reads the repo-root .env (a hidden, gitignored regular file)
    # even though `.` is a non-sensitive token. grep -r doesn't honor ignore at all; rg's default DOES skip
    # hidden+gitignored files (so plain `rg pat` is fine) — only its ignore-defeating flags reach secrets.
    if leading in ("grep", "egrep", "fgrep") and any(
            w in ("--recursive", "-d", "--directories")
            or (w.startswith("-") and not w.startswith("--") and "r" in w[1:].lower())  # -r/-R even inside a cluster (-rh/-rn)
            for w in words[1:]):
        return False                                                    # use rg / code_search (ignore-honoring) for a recursive search
    if leading == "rg" and any(
            w == "--hidden" or w == "--unrestricted" or w.startswith("--no-ignore")
            or (w.startswith("-") and not w.startswith("--") and "u" in w[1:]) for w in words[1:]):
        return False                                                    # rg --hidden/--no-ignore/-u* would read .env / gitignored secrets
    # V5: GENERAL exec-a-program / write-a-file flag denylist (rg --pre, sort --compress-program, git
    # --output, any --*-program/-bin/-cmd/-command, --output*) — applied to EVERY tool, not per-tool.
    if any(_DANGER_ARG_RX.match(w) for w in words[1:]):
        return False
    # tool-SCOPED short flags that mean exec/write here but READ elsewhere (grep -o/-C, sort -z are fine):
    if leading == "rg" and any(w in ("-z", "--search-zip") for w in words[1:]):
        return False                                                    # ripgrep zip-search spawns a decompressor
    if leading == "file" and any(w in ("-C", "--compile") for w in words[1:]):
        return False                                                    # file -C compiles/writes a magic DB
    if leading == "find" and any(_FIND_EXEC_RX.match(w) for w in words[1:]):
        return False                                                    # find -exec/-delete/-fprint* → code exec / file WRITE
    # V7: -L/-H/-follow dereference symlinks DURING the walk, so an in-root symlink (planted by a cloned repo)
    # walks find/du OUT of the confined root and lists external path names. Arg-confinement can't see this.
    if leading == "find" and any(w in ("-L", "-H", "-follow") for w in words[1:]):
        return False
    if leading == "du" and any(w in ("-L", "-H", "-D", "--dereference", "--dereference-args") for w in words[1:]):
        return False
    # V4: refuse tool-native OUTPUT-FILE mechanisms (no shell `>` needed) — writing into the root can
    # overwrite server.py / an imported module → RCE under uvicorn reload. run_bash is READ-ONLY.
    if leading == "sort" and any(w == "-o" or w.startswith("-o") or w.startswith("--output") for w in words[1:]):
        return False                                                    # sort -o FILE / --output=FILE writes
    if leading == "uniq" and len([w for w in words[1:] if not w.startswith("-") and not w.isdigit()]) >= 2:
        return False                                                    # uniq INPUT OUTPUT — the 2nd positional is written
    if leading == "git":
        for w in words[1:]:                                             # V001/V013: -c/-C/--config/--exec-path re-enter /bin/sh (alias '!', hooks) or escape root
            # V2-1: `git grep -O<pager>` / `--open-files-in-pager=<pager>` runs the pager via `sh -c` →
            # a per-command shell-exec that bypasses GIT_PAGER=cat. Refuse it (all attached/`=`/spaced forms).
            if (w.lower() in _GIT_NET_SUB or _GIT_DANGER_FLAG.match(w)
                    or w.startswith("-O") or w.startswith("--open-files-in-pager")
                    or w == "--output" or w.startswith("--output=")):   # V4: git --output=FILE writes a file
                return False
            # V3: `git show/cat-file <rev>:<path>` reads a file from the OBJECT DB, bypassing the on-disk
            # _is_sensitive gate. The slash form (HEAD:config/secret.key) is caught by _path_token_safe's
            # basename check, but a no-slash object path (HEAD:.env) is not — so confine it here too.
            if not w.startswith("-") and ":" in w and _is_sensitive(os.path.basename(w.split(":", 1)[1])):
                return False
        subs = [w for w in words[1:] if not w.startswith("-")]          # the subcommand (or an alias name)
        if subs and subs[0].lower() not in _GIT_READONLY_SUB:
            return False                                                # only read-only git subcommands; an unknown name = a shell-exec alias → refuse
    for w in words[1:]:
        cands = [w] + ([w.split("=", 1)[1]] if w.startswith("-") and "=" in w else [])
        if any(not _path_token_safe(c, root, real_root) for c in cands):
            return False
    return True


def _bash_allowed(cmd):
    """POSITIVE allowlist gate for run_bash — the sound replacement for a shell=True denylist. True only
    if the command is a read-only inspection tree confined to the active root; False → refuse. Closes the
    shell/env/xargs (F001), newline-2nd-line (F002), glob/quote/$-indirection (F011) and absolute-path
    (F053) bypasses. Kept alongside the denylists as belt-and-suspenders."""
    if not cmd:
        return False
    if any(ch in cmd for ch in "\n\r\f\v\0"):                          # F002: a 2nd line bypasses anchored denylists
        return False
    if "$" in cmd:                                                     # F011/V030: reject ALL $-expansion incl. ANSI-C $'\x2e\x65\x6e\x76' (bash expands it to .env after shlex)
        return False
    if "{" in cmd or "}" in cmd:                                       # V002: brace expansion `cat {.env,x}` reaches secrets past the basename/glob checks
        return False
    safe = cmd
    for tok in _BASH_SAFE_REDIR:                                       # drop the SAFE stderr redirects so shlex is clean
        safe = safe.replace(tok, " ")
    try:
        lex = shlex.shlex(safe, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        tokens = list(lex)
    except ValueError:
        return False                                                   # unbalanced quotes / malformed → refuse
    root = _active_root()
    if not root:
        return False
    real_root = os.path.realpath(root)
    sub = []
    for tok in tokens + [";"]:                                         # sentinel flushes the final sub-command
        if tok and all(ch in ";|&()" for ch in tok):                  # a shell operator → sub-command boundary
            if not _check_subcommand(sub, root, real_root):
                return False
            sub = []
        else:
            sub.append(tok)
    return True


# ── path helpers (confine reads/listing to the ACTIVE codebase root) ──────────────────────────────
def _resolve(rel, root=None):
    """Resolve a user-supplied path against the active root; return abs path or None if it escapes the
    root. Uses os.path.realpath (NOT abspath) so a SYMLINK inside the repo pointing OUTSIDE (e.g. a link
    to /etc/passwd or another workspace) is resolved to its real target and then rejected — abspath would
    pass the boundary check on the symlink's own in-root path and then open() would follow it out."""
    root = root or _active_root()
    if not root or not os.path.isdir(root):
        return None
    real_root = os.path.realpath(root)
    rel = (rel or "").strip().lstrip("/")
    p = os.path.realpath(os.path.join(root, rel)) if rel else real_root
    if not (p == real_root or p.startswith(real_root + os.sep)) or _is_sensitive(p):
        return None
    # SEC-003: _SKIP_DIRS only suppressed directory WALKING — a DIRECT read/cat of a file INSIDE one
    # (e.g. .chat_backup/chat_messages.jsonl = global cross-tenant chat, or .cache/.git internals) still
    # resolved. Reject if ANY component of the in-root path is a skip dir, so those files can never open.
    inside = os.path.relpath(p, real_root)
    if inside != "." and any(part in _SKIP_DIRS for part in inside.split(os.sep)):
        return None
    return p


def _rel(p, root=None):
    try:
        base = root or _active_root()
        return os.path.relpath(p, base) if base else ""
    except Exception:                                            # noqa: BLE001
        return p or ""


def _cap(text):
    text = text or ""
    if len(text) > OUTPUT_CAP:
        return text[:OUTPUT_CAP] + f"\n… [truncated — {len(text) - OUTPUT_CAP} more chars]"
    return text


# ── Grep — search file contents with ripgrep, exactly like Claude Code (NO python fallback) ───────
def _rg_path():
    return shutil.which("rg")


def _code_search(args, trace):
    query = (args.get("query") or "").strip()
    sub = (args.get("path") or "").strip()
    # REGEX BY DEFAULT, exactly like Claude Code's Grep (ripgrep). So `contact|Contact`, `log.*error`,
    # `def \w+` all work as the model expects. `literal=true` (or regex=false) searches a special-char
    # string literally; an INVALID regex falls back to a literal search automatically (never errors out).
    literal = bool(args.get("literal") or args.get("fixed")) or args.get("regex") is False
    word = bool(args.get("word"))                                       # whole-word match (kills substring noise)
    ftype = (args.get("file_type") or "").strip().lstrip(".").lower()    # scope to one extension, e.g. 'py'
    context = max(0, min(int(args.get("context") if args.get("context") is not None else 2), 6))
    max_results = min(int(args.get("max_results") or SEARCH_DEFAULT), SEARCH_MAX)  # default 60, raise up to 200
    root = _resolve(sub) or _active_root()
    yield {"type": "step", "step": {"kind": "code_search", "title": f"Grep “{query[:60]}”",
                                    "detail": (f"in {_rel(root)}" if sub else "across the codebase"),
                                    "query": query, "path": _rel(root)}}
    if not query:
        yield ("__result__", "code_search needs a non-empty `query`.")
        return
    if not root:
        yield ("__result__", _codebase_required_message())
        return
    matches = []
    rg = _rg_path()
    if not rg:                                        # Grep IS ripgrep (exactly like Claude Code) — NO fallback
        yield ("__result__", "ripgrep (`rg`) is required for code search but isn't installed. Install it: "
                             "`brew install ripgrep` (macOS) or `apt-get install ripgrep` (Linux).")
        return

    def _run_rg(fixed):
        # `--max-count` = the PER-FILE cap (12). The GLOBAL cap (max_results) is enforced in python below —
        # NOT a 2nd `-m` here (`-m` IS `--max-count`, so passing both made one file flood max_results matches
        # and starve the rest). -S = smart-case (like Claude Code).
        c = [rg, "--line-number", "--no-heading", "--color", "never", "--max-count", str(PER_FILE_MAX), "-S"]
        if fixed:                                          # regex is the DEFAULT (like ripgrep); -F only on request
            c.append("--fixed-strings")
        if word:
            c.append("-w")
        for d in _SKIP_DIRS:
            c += ["-g", f"!{d}"]
        if ftype:
            c += ["-g", f"*.{ftype}"]
        c += [query, root]
        return subprocess.run(c, capture_output=True, text=True, timeout=BASH_TIMEOUT, cwd=root)
    try:
        out = _run_rg(literal)
        if out.returncode == 2 and not literal and "regex parse error" in (out.stderr or "").lower():
            out = _run_rg(True)                            # an INVALID regex → literal search (never errors out)
    except Exception as e:                                            # noqa: BLE001
        yield ("__result__", f"ripgrep failed: {type(e).__name__}: {str(e)[:120]}")
        return
    for ln in (out.stdout or "").splitlines():
        m = re.match(r"^(.*?):(\d+):(.*)$", ln)
        if m and not _is_sensitive(m.group(1)):               # never surface secret-file hits
            matches.append((_rel(m.group(1)), int(m.group(2)), m.group(3).rstrip()[:300]))
        if len(matches) >= max_results:
            break
    capped = len(matches) >= max_results                                 # hit the cap → tell the model there may be more
    n_files = len({m[0] for m in matches})
    # 3-tuple trace (Phase 3): the files this search touched, so a cite of a searched file isn't "unread"
    trace.append(("code_search", f"{query!r}->{len(matches)}", {"files": sorted({m[0] for m in matches})}))
    # SOURCE-FIRST: real code is ground truth; docs/.md may describe stale/renamed code. List source matches
    # before doc matches, and warn when matches are doc-heavy — so the model never answers from a stale doc.
    src_m = [m for m in matches if not _is_doc(m[0])]
    doc_m = [m for m in matches if _is_doc(m[0])]
    ordered = src_m + doc_m                               # source first
    # RICH step (Phase 1): "N matches in M files" + the actual HITS (file:line: text) so the FRONTEND shows
    # the matched lines + which files matched, exactly like Claude Code's grep.
    _md = f"{len(matches)} match{'es' if len(matches) != 1 else ''}"
    if n_files:
        _md += f" in {n_files} file{'s' if n_files != 1 else ''}"
    if capped:
        _md += " (capped)"
    # SURFACE the first few hit LINES in the step so the timeline shows WHAT matched (file:line: text),
    # not just a count — the user sees the actual hits inline, like Claude Code's grep result.
    _hits = [{"file": f, "line": ln, "text": _redact_secrets(txt.strip())[:160]} for (f, ln, txt) in ordered[:8]]
    yield {"type": "step", "step": {"kind": "code_search", "title": f"Grep “{query[:60]}”",
                                    "detail": _md, "query": query, "matches": len(matches),
                                    "match_files": n_files, "capped": capped, "path": _rel(root),
                                    "hits": _hits}}
    if not matches:
        yield ("__result__", f"No matches for {query!r} in {_rel(root)}. This is NOT evidence the thing is "
                             "absent — the term may be phrased differently in the code. Try another angle: a "
                             "synonym, a partial token, a regex with `|` alternatives or `\\w+`, a different "
                             "casing, or find_files by name / codebase_search the concept. Do not conclude "
                             "something is missing from a single empty grep.")
        return
    by_file = {}
    for f, ln, txt in ordered:
        by_file.setdefault(f, {})[ln] = _redact_secrets(txt)         # redact hardcoded secret values in shown matches
    lines = [f"Found {len(matches)} match(es) for {query!r} in {len(by_file)} file(s):"]
    # Capped notice goes at the TOP so it SURVIVES _cap()'s end-truncation — a broad grep (esp. with context)
    # can exceed OUTPUT_CAP and get its tail (which used to hold this notice + late matches) cut; putting the
    # "there are MORE" warning up top means the model always sees that the result is partial.
    if capped:
        lines.append(f"⚠ CAPPED at {len(matches)} matches — there are MORE (and if this output is long, later "
                     f"matches below may be truncated). YOU decide: to see them ALL, re-run with a higher "
                     f"`max_results` (up to {SEARCH_MAX}); to just locate the code, narrow with a specific "
                     "query, a `path` scope, `word=true`, or a `file_type`. NEVER conclude from a capped result.")
    if doc_m and not src_m:
        lines.append("⚠ ALL matches are in DOCS/.md files (which may be STALE or describe renamed/deleted "
                     "code). For the REAL code, search SOURCE: re-run with a `file_type` (js/py/css/ts) or a "
                     "`path` like 'frontend/' — do NOT answer 'where is X in the code' from a doc.")
    elif doc_m and src_m:
        lines.append(f"(Showing {len(src_m)} SOURCE match(es) first; {len(doc_m)} doc/.md match(es) follow — "
                     "docs may be stale, prefer the source files for code answers.)")
    for f, mlns in by_file.items():
        lines.append(f"\n{f}:")
        flines = []
        if context:
            ap = _resolve(f)                                  # re-read for context (confined + non-sensitive already)
            if ap and os.path.isfile(ap):
                try:
                    with open(ap, "r", encoding="utf-8", errors="ignore") as fh:
                        flines = _redact_secret_lines(fh.readlines())   # redact secret values in context lines
                except Exception:                             # noqa: BLE001
                    flines = []
        if not flines:                                        # no context available → just the match lines
            for ln in sorted(mlns):
                lines.append(f"  {ln}: {mlns[ln]}")
            continue
        shown, prev = set(), 0
        for ml in sorted(mlns):
            lo, hi = max(1, ml - context), min(len(flines), ml + context)
            if prev and lo > prev + 1:
                lines.append("  ⋯")                            # gap between match windows
            for i in range(lo, hi + 1):
                if i in shown:
                    continue
                shown.add(i)
                mark = ">" if i in mlns else " "
                lines.append(f" {mark}{i:>5}  {flines[i - 1].rstrip()[:200]}")
            prev = hi
    lines.append("\n(Lines marked '>' are the matches. Use read_file(path, start, end) for the full region.)")
    yield ("__result__", _cap("\n".join(lines)))


# ── read_file — read a file (optionally a line range), numbered like an editor ────────────────────
def _read_file(args, trace):
    path = (args.get("path") or "").strip()
    p = _resolve(path)
    start = max(1, int(args.get("start") or 1))
    end = args.get("end")
    if not p or not os.path.isfile(p):
        yield {"type": "step", "step": {"kind": "code_read", "title": f"Read {os.path.basename(path)}",
                                        "detail": "not found", "path": path}}
        yield ("__result__", f"read_file: no file at {path!r} in this checkout. This is NOT evidence the "
                             f"file doesn't exist — the path or name may differ. Locate it: "
                             f"find_files({os.path.basename(path)!r}) (bare name), list_dir on its parent "
                             "directory, or code_search a symbol it should contain. Never conclude a file "
                             "is absent from a single failed read.")
        return
    try:
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            all_lines = f.readlines()
    except Exception as e:                                       # noqa: BLE001
        yield {"type": "step", "step": {"kind": "code_read", "title": f"Read {os.path.basename(path)}",
                                        "detail": "read failed", "path": path}}
        yield ("__result__", f"read_file({path!r}) failed: {type(e).__name__}: {e}")
        return
    total = len(all_lines)
    all_lines = _redact_secret_lines(all_lines)              # redact hardcoded secret VALUES (same line count)
    end = int(end) if end else min(start + READ_MAX_LINES - 1, total)
    end = min(end, start + READ_MAX_LINES - 1, total)
    chunk = all_lines[start - 1:end]
    # Build the numbered body line-by-line UNDER the output cap, so the SHOWN content's last line MATCHES the
    # footer's continue-point. (The old `_cap(header+body)` truncated MID-body but the footer still said
    # 'continue from end+1' → the model skipped the silently-dropped lines. eff_end = the last line shown.)
    _hdr0 = f"{path} (lines {start}-{end} of {total}):\n"
    budget = max(400, OUTPUT_CAP - len(_hdr0) - 120)            # leave room for header + the continue footer
    out_lines, eff_end, used = [], start - 1, 0
    preview = []                                                # a small {n,t} preview for the chat timeline's code box
    for i, ln in enumerate(chunk, start):
        row = f"{i:>5}\t{ln.rstrip(chr(10))[:500]}\n"
        if used + len(row) > budget and out_lines:             # next line would overflow → stop cleanly here
            break
        out_lines.append(row)
        if len(preview) < 12:                                  # cap the visual preview so the timeline stays tidy
            preview.append({"n": i, "t": ln.rstrip(chr(10))[:200]})
        used += len(row)
        eff_end = i
    body = "".join(out_lines)
    # RICH step + trace use the EFFECTIVE end (what was actually shown), so a cite/continue is never off.
    # `lines` (a capped {n,t} preview) drives the chat timeline's code OutBox (ro-code).
    yield {"type": "step", "step": {"kind": "code_read", "title": f"Read {os.path.basename(path)}",
                                    "detail": f"lines {start}–{eff_end} of {total}", "path": path,
                                    "start_line": start, "end_line": eff_end, "total_lines": total,
                                    "lines": preview}}
    trace.append(("code_read", f"{path}:{start}-{eff_end}/{total}",
                  {"path": _rel(p), "start": start, "end": eff_end, "total": total}))
    header = f"{path} (lines {start}-{eff_end} of {total}):\n"
    footer = ""
    if eff_end < total:                                         # PARTIAL — continue from the REAL last shown line
        footer = f"\n… {total - eff_end} more line(s). Call read_file('{path}', {eff_end + 1}) to continue."
    yield ("__result__", header + body + footer)


# ── list_dir — list a directory (dirs first), like `ls` ───────────────────────────────────────────
def _list_dir(args, trace):
    path = (args.get("path") or "").strip()
    p = _resolve(path)
    yield {"type": "step", "step": {"kind": "code_list", "title": f"Listed {path or '/'}",
                                    "detail": "", "path": path}}
    if not p or not os.path.isdir(p):
        yield ("__result__", f"list_dir: {path!r} is not a directory inside the codebase.")
        return
    try:
        entries = sorted(os.listdir(p))
    except Exception as e:                                       # noqa: BLE001
        yield ("__result__", f"list_dir({path!r}) failed: {type(e).__name__}: {e}")
        return
    dirs, files = [], []
    for e in entries:
        if e in _SKIP_DIRS or e.startswith(".DS") or _is_sensitive(e):
            continue
        (dirs if os.path.isdir(os.path.join(p, e)) else files).append(e)
    # merge an `entries` list onto the code_list step (upsert by title) → the chat timeline's tree OutBox.
    _tree = [f"{d}/" for d in dirs] + list(files)
    yield {"type": "step", "step": {"kind": "code_list", "title": f"Listed {path or '/'}",
                                    "detail": f"{len(dirs)} dirs · {len(files)} files", "path": path,
                                    "entries": _tree[:24]}}
    trace.append(("code_list", f"{path or '/'}->{len(dirs)}d {len(files)}f"))
    out = [f"{_rel(p)}/  ({len(dirs)} dirs, {len(files)} files):"]
    out += [f"  {d}/" for d in dirs]
    out += [f"  {f}" for f in files]
    yield ("__result__", _cap("\n".join(out)))


# ── Glob — find files by glob pattern, exactly like Claude Code (src/**/*.ts, *.py, recursive) ─────
def _find_files(args, trace):
    pattern = (args.get("pattern") or args.get("glob") or "").strip()
    sub = (args.get("path") or "").strip()
    root = _resolve(sub) or _active_root()
    yield {"type": "step", "step": {"kind": "code_find", "title": f"Glob {pattern}",
                                    "detail": (f"in {_rel(root)}" if sub else ""), "pattern": pattern}}
    if not pattern:
        yield ("__result__", "Glob needs a `pattern` — a glob like `**/*.ts`, `src/**/*.js`, `*.py`, or "
                             "`Checkout*` (a bare word matches that substring anywhere).")
        return
    if not root:
        yield ("__result__", _codebase_required_message())
        return
    import glob as _glob
    # SEC (F049): strip absolute + '..'/'.' path components so a glob like `../../../etc/*` can't escape the
    # active root (the result loop below ALSO realpath-confines every match, defeating ../ AND symlinks).
    pattern = "/".join(seg for seg in re.split(r"[\\/]+", pattern) if seg not in ("", ".", ".."))
    if not pattern:
        yield {"type": "step", "step": {"kind": "code_find", "title": "Glob", "detail": "invalid", "pattern": ""}}
        yield ("__result__", "Glob needs a pattern INSIDE the codebase — parent-directory escapes (`../`) "
                             "and absolute paths are not allowed.")
        return
    # bare token (no glob meta, no slash) → match it as a substring anywhere; bare `*.ext` → also recurse
    if not any(ch in pattern for ch in "*?[/"):
        pats = [f"**/*{pattern}*"]
    elif "/" not in pattern and "**" not in pattern:
        pats = [pattern, f"**/{pattern}"]
    else:
        pats = [pattern]
    real_root = os.path.realpath(root)
    found, seen = [], set()
    for pat in pats:
        for ap in _glob.glob(os.path.join(root, pat), recursive=True):
            if not os.path.isfile(ap):
                continue
            real = os.path.realpath(ap)                   # SEC (F049): drop any match resolving OUTSIDE the root
            if not (real == real_root or real.startswith(real_root + os.sep)):
                continue
            rel = _rel(ap)
            if rel in seen or any(part in _SKIP_DIRS for part in rel.split(os.sep)) or _is_sensitive(real):
                continue
            seen.add(rel)
            found.append(ap)
            if len(found) >= 400:
                break
        if len(found) >= 400:
            break
    found.sort(key=lambda p: -os.path.getmtime(p))       # most-recently-modified first, like Claude Code's Glob
    rels = [_rel(p) for p in found]
    trace.append(("code_find", f"{pattern!r}->{len(rels)}"))
    # COMPLETION step — shows the result COUNT next to the Glob command (was emitting no completion at all).
    yield {"type": "step", "step": {"kind": "code_find", "title": f"Glob {pattern}",
                                    "detail": (f"{len(rels)} file{'s' if len(rels) != 1 else ''}" if rels else "no files"),
                                    "pattern": pattern, "count": len(rels)}}
    if not rels:
        yield ("__result__", f"No files match glob {pattern!r} in {_rel(root)}. A no-match here means THIS "
                             "pattern found nothing — NOT that the file is absent from the repo. Try another "
                             "angle before concluding anything: the bare filename, a different casing or "
                             "extension, a broader `**/` pattern, a parent path, or code_search for a symbol "
                             "the file would contain. One failed glob is not proof a file is missing.")
        return
    yield ("__result__", _cap(f"{len(rels)} file(s) matching {pattern!r} (most recent first):\n" + "\n".join(rels)))


# ── code_outline — cheap symbol map of a file (functions/classes/components) ──────────────────────
_OUTLINE_RX = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?"
    r"(?P<kind>def|class|function|const|let|var|interface|type|enum|struct|fn|func|public|private)\s+"
    r"(?P<name>[A-Za-z_$][\w$]*)|"
    r"^\s*(?P<comp>[A-Z][\w$]*)\s*[:=]\s*(?:React\.)?(?:memo|forwardRef|\()|"   # React components
    r"^\s*(?P<arrow>[A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>")        # arrow fns


def _code_outline(args, trace):
    path = (args.get("path") or "").strip()
    p = _resolve(path)
    yield {"type": "step", "step": {"kind": "code_outline", "title": f"Outlined {path}", "path": path}}
    if not p or not os.path.isfile(p):
        yield ("__result__", f"code_outline: {path!r} is not a file inside the codebase.")
        return
    try:
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            lines = f.readlines()
    except Exception as e:                                       # noqa: BLE001
        yield ("__result__", f"code_outline({path!r}) failed: {type(e).__name__}: {e}")
        return
    syms = []
    for i, ln in enumerate(lines, 1):
        m = _OUTLINE_RX.match(ln)
        if m:
            name = m.group("name") or m.group("comp") or m.group("arrow")
            kind = m.group("kind") or ("component" if m.group("comp") else "fn")
            if name:
                syms.append(f"  {i:>5}  {kind:<10} {name}")
    trace.append(("code_outline", f"{path}->{len(syms)}"))
    if not syms:
        yield ("__result__", f"{path}: no top-level symbols detected ({len(lines)} lines). "
                             "Read it with read_file to see its structure.")
        return
    yield ("__result__", _cap(f"{path} — {len(syms)} symbols ({len(lines)} lines):\n" + "\n".join(syms)))


# ── run_bash — a real terminal, scoped + guarded (read/analysis/git allowed) ──────────────────────
def _run_bash(args, trace):
    cmd = (args.get("command") or "").strip()
    yield {"type": "step", "step": {"kind": "code_bash", "title": "Ran command",
                                    "detail": cmd[:160], "command": cmd}}
    if not cmd:
        yield ("__result__", "run_bash needs a `command`.")
        return
    if not _active_root():
        yield ("__result__", _codebase_required_message())
        return
    if not BASH_ENABLED:
        yield ("__result__", "The shell tool is disabled in this deployment. Use code_search / read_file / "
                             "find_files / trace_calls to inspect the code instead.")
        return
    # V6 STRUCTURAL BOUNDARY: a denylist over shell=True cannot be proven sound — each audit round surfaced a
    # NEW quirk (grep -r reads .env, GIT_EXTERNAL_DIFF execs via sh -c, uniq - writes a file, tool --pre/
    # --compress-program spawn a program). So even when enabled, run_bash FAILS CLOSED in PRODUCTION unless
    # the operator attests an external sandbox (container/nsjail/seccomp — no secrets, no network). The
    # allowlist below stays as hardened defense-in-depth for dev; default-OFF + this guard is the real boundary.
    # Broadened prod detection (V7): match many conventional env vars AND non-exact values ('prod' substring /
    # 'live') so a prod deployment that names its env differently still fails closed.
    _prod = any(("prod" in (os.getenv(k, "").strip().lower()) or os.getenv(k, "").strip().lower() == "live")
                for k in ("ATMOS_ENV", "ENV", "ENVIRONMENT", "NODE_ENV", "APP_ENV", "DEPLOY_ENV",
                          "FLASK_ENV", "RAILS_ENV", "DJANGO_ENV"))
    if _prod and os.getenv("CODE_AGENT_BASH_SANDBOX", "").strip().lower() not in ("1", "true", "yes"):
        yield ("__result__", "run_bash is disabled in production without an attested external sandbox "
                             "(set CODE_AGENT_BASH_SANDBOX=1 only when it runs in a container/nsjail with no "
                             "secrets and no network). Use code_search / read_file / find_files instead.")
        return
    if (not _bash_allowed(cmd) or _BASH_DENY.search(cmd) or _BASH_STANDALONE_DENY.search(cmd)
            or _bash_injection(cmd) or _cmd_touches_secret(cmd) or _BASH_PATH_DENY.search(cmd)):
        trace.append(("code_bash", "DENIED"))
        yield ("__result__", f"Refused to run {cmd!r}: it is destructive/system-mutating, invokes a code "
                             "INTERPRETER (python/node/ruby/perl/php/awk/lua/Rscript — arbitrary code "
                             "execution is not allowed) or a NETWORK/egress tool (curl/wget/nc/ssh/scp/"
                             "dig — no outbound connections), references a SECRET file (.env, keys, "
                             "credentials) or a sensitive system path (/etc, ~/.ssh, ~/.aws, …), or uses "
                             "shell constructs that can hide a dangerous command (command substitution "
                             "$()/``, output redirection, pipe-to-interpreter, sudo, installs). This is a "
                             "READ-ONLY code-analysis terminal scoped to the codebase — use plain "
                             "inspection: grep, find, cat a SOURCE file, git log/diff/blame, wc, head, "
                             "tail, ls (a pipe into head/grep/wc is fine).")
        return
    try:
        # SCRUBBED env (no secrets) — see _BASH_ENV. Never {**os.environ}.
        out = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=BASH_TIMEOUT,
                             cwd=_active_root(), env=_BASH_ENV)
    except subprocess.TimeoutExpired:
        trace.append(("code_bash", "timeout"))
        yield ("__result__", f"Command timed out after {BASH_TIMEOUT}s: {cmd!r}. Narrow it (add a path, "
                             "a head/tail, or a more specific grep).")
        return
    except Exception as e:                                       # noqa: BLE001
        yield ("__result__", f"run_bash failed: {type(e).__name__}: {e}")
        return
    trace.append(("code_bash", f"{cmd[:40]}->exit {out.returncode}"))
    # merge `output` + `exit` onto the code_bash step (upsert by title) → the chat timeline's bash OutBox.
    _bo = []
    if out.stdout:
        _bo += out.stdout.rstrip().split("\n")
    if out.stderr:
        _bo += ["[stderr]"] + out.stderr.rstrip().split("\n")
    if not _bo:
        _bo = ["(no output)"]
    yield {"type": "step", "step": {"kind": "code_bash", "title": "Ran command",
                                    "detail": f"exit {out.returncode}", "command": cmd,
                                    "output": _bo[:20], "exit": out.returncode}}
    parts = [f"$ {cmd}", f"(exit {out.returncode})"]
    if out.stdout:
        parts.append(out.stdout.rstrip())
    if out.stderr:
        parts.append("[stderr]\n" + out.stderr.rstrip())
    if not out.stdout and not out.stderr:
        parts.append("(no output)")
    yield ("__result__", _cap("\n".join(parts)))


# ── trace_calls / find_definition / find_references — the call graph (Phase C) ────────────────────
def _trace_calls(args, trace):
    sym = (args.get("symbol") or "").strip()
    if not sym:
        yield {"type": "step", "step": {"kind": "code_trace", "title": "Traced calls", "symbol": sym}}
        yield ("__result__", "trace_calls needs a `symbol` (a function/class/component name).")
        return
    if not _active_root():
        yield ("__result__", _codebase_required_message())
        return
    from brain.code import navigate as _nav
    g = _nav.trace_calls(sym, root=_active_root())
    # RICH step (Phase 1): "1 def · 7 callers · 4 callees"
    nd, nc, ne = len(g["definitions"]), len(g["callers"]), len(g["callees"])
    yield {"type": "step", "step": {"kind": "code_trace", "title": f"Traced calls · {sym}",
                                    "detail": f"{nd} def · {nc} caller{'s' if nc != 1 else ''} · {ne} callee{'s' if ne != 1 else ''}",
                                    "symbol": sym, "callers_n": nc, "callees_n": ne, "defs_n": nd}}
    trace.append(("code_trace", f"{sym}->{len(g['callers'])}c"))
    out = [f"Call graph for `{sym}`:"]
    if g["definitions"]:
        out.append("\nDEFINED:")
        for d in g["definitions"][:8]:
            out.append(f"  {d['file']}:{d['line']}  {d['text']}")
    else:
        out.append("\nDEFINED: (no definition found — it may be imported from a library or named differently)")
    out.append(f"\nCALLED BY ({len(g['callers'])} reference{'s' if len(g['callers']) != 1 else ''}):")
    for c in g["callers"][:30]:
        out.append(f"  {c['file']}:{c['line']}  {c['text']}")
    if g["callees"]:
        out.append("\nIT CALLS: " + ", ".join(g["callees"]))
    yield ("__result__", _cap("\n".join(out)))


def _find_definition(args, trace):
    sym = (args.get("symbol") or "").strip()
    yield {"type": "step", "step": {"kind": "code_trace", "title": f"Found definition · {sym}", "symbol": sym}}
    if not sym:
        yield ("__result__", "find_definition needs a `symbol`.")
        return
    if not _active_root():
        yield ("__result__", _codebase_required_message())
        return
    from brain.code import navigate as _nav
    defs = _nav.find_definition(sym, root=_active_root())
    trace.append(("code_def", f"{sym}->{len(defs)}"))
    if not defs:
        yield ("__result__", f"No definition found for {sym!r} (it may be imported, dynamic, or named differently).")
        return
    out = [f"{len(defs)} definition(s) of `{sym}`:"] + [f"  {d['file']}:{d['line']}  {d['text']}" for d in defs]
    yield ("__result__", _cap("\n".join(out)))


def _find_references(args, trace):
    sym = (args.get("symbol") or "").strip()
    yield {"type": "step", "step": {"kind": "code_trace", "title": f"Found references · {sym}", "symbol": sym}}
    if not sym:
        yield ("__result__", "find_references needs a `symbol`.")
        return
    if not _active_root():
        yield ("__result__", _codebase_required_message())
        return
    from brain.code import navigate as _nav
    refs = _nav.find_references(sym, root=_active_root())
    trace.append(("code_ref", f"{sym}->{len(refs)}"))
    if not refs:
        yield ("__result__", f"No references found for {sym!r}.")
        return
    out = [f"{len(refs)} reference(s) to `{sym}`:"] + [f"  {r['file']}:{r['line']}  {r['text']}" for r in refs]
    yield ("__result__", _cap("\n".join(out)))


# ── clone_repo — explicit user/approved repo only; into one-hour tenant storage ───────────────────
_LANG_BY_EXT = {".py": "Python", ".js": "JavaScript", ".jsx": "JavaScript", ".ts": "TypeScript",
                ".tsx": "TypeScript", ".go": "Go", ".rb": "Ruby", ".java": "Java", ".rs": "Rust",
                ".c": "C", ".h": "C", ".cpp": "C++", ".cc": "C++", ".cs": "C#", ".php": "PHP",
                ".swift": "Swift", ".kt": "Kotlin", ".scala": "Scala", ".css": "CSS", ".html": "HTML",
                ".sh": "Shell", ".sql": "SQL", ".md": "Markdown"}


def _repo_meta(path):
    """(file_count, size_mb, top-language string) for a cloned repo — bounded walk."""
    n, size, langs = 0, 0, {}
    for dp, dn, fn in os.walk(path):
        dn[:] = [d for d in dn if d not in _SKIP_DIRS]
        for f in fn:
            n += 1
            ext = os.path.splitext(f)[1].lower()
            if ext in _LANG_BY_EXT:
                langs[_LANG_BY_EXT[ext]] = langs.get(_LANG_BY_EXT[ext], 0) + 1
            try:
                size += os.path.getsize(os.path.join(dp, f))
            except OSError:
                pass
    top = ", ".join(f"{k}" for k, _ in sorted(langs.items(), key=lambda kv: -kv[1])[:4]) or "mixed"
    return n, size / (1024 * 1024), top


def _canonical_repo_url(url):
    """Normalize only a plain https repo URL; never turn arbitrary text into an authority."""
    raw = (url or "").strip().rstrip("/")
    if raw.endswith(".git"):
        raw = raw[:-4]
    if not _GIT_HOST_RX.match(raw + "/"):
        return ""
    parts = urlparse(raw)
    if parts.scheme.lower() != "https" or parts.username or parts.password or parts.query or parts.fragment:
        return ""
    return f"https://{parts.hostname.lower()}{parts.path.rstrip('/')}"


def _scope_allows_url(url):
    """A model cannot invent a repository authority: it must exactly match a URL supplied by the user
    this turn, or the single repository selected by the workspace for an Act worker."""
    clean = _canonical_repo_url(url)
    scope = _scope()
    allowed = {_canonical_repo_url(x) for x in (scope.get("allowed_urls") or [])}
    allowed.discard("")
    return clean if clean and clean in allowed else ""


def _scoped_dest(clean):
    key = _scope_key()
    if not key:
        return "", ""
    # Names never contain raw workspace/user/thread/repo identifiers.  Permissions 0700 make the temporary
    # directory unreadable by sibling OS users even before application-level scope checks run.
    root = os.path.join(REPOS_DIR, key)
    os.makedirs(root, mode=0o700, exist_ok=True)
    try:
        os.chmod(root, 0o700)
    except OSError:
        pass
    return key, os.path.join(root, hashlib.sha256(clean.encode()).hexdigest()[:32])


def _disk_expiry(dest):
    """Expiry for a checkout restored after a process restart.  Directory mtime is set only when the
    checkout is created, never on a read, so reopening it cannot stretch the one-hour retention period."""
    try:
        return float(os.stat(dest).st_mtime) + CLONE_TTL_SEC
    except OSError:
        return 0.0


def _set_active_checkout(key, dest, clean, expires_at=None):
    with _repo_lock:
        old = _ACTIVE_REPOS.get(key)
        # Reusing the same checkout must not reset retention.  The original expiry survives until deletion.
        prior_expiry = (old or {}).get("expires_at") if (old or {}).get("root") == dest else None
        expires = float(expires_at or prior_expiry or _disk_expiry(dest) or (time.time() + CLONE_TTL_SEC))
        # loaded_at = when this checkout's BYTES were actually fetched (its dir mtime), preserved across
        # reuse — powers the [CODEBASE] snapshot-age note (codebase_note) so the model can qualify staleness.
        prior_loaded = (old or {}).get("loaded_at") if (old or {}).get("root") == dest else None
        try:
            loaded_at = float(prior_loaded or (os.stat(dest).st_mtime if os.path.isdir(dest) else time.time()))
        except Exception:                                          # noqa: BLE001
            loaded_at = time.time()
        if expires <= time.time():
            old = None
            _ACTIVE_REPOS.pop(key, None)
        else:
            _ACTIVE_REPOS[key] = {"root": dest, "expires_at": expires, "url": clean, "loaded_at": loaded_at}
    if expires <= time.time():
        _purge_code_index(dest)
        _remove_checkout(dest)
        return False
    if old and old.get("root") != dest:
        _purge_code_index(old.get("root") or "")
        _remove_checkout(old.get("root") or "")

    # Timers are deliberately best-effort; _active_record also enforces expiry synchronously before every
    # read.  Thus a timer delay/restart can never expose an expired checkout, and an idle checkout is still
    # physically removed at the one-hour point in a running server.
    timer = threading.Timer(max(1, expires - time.time() + 1), _expire_scope, args=(key,))
    timer.daemon = True
    timer.start()
    return True


def _cleanup_expired_disk_checkouts():
    """Best-effort crash/restart cleanup.  Active records are in memory, so only stale disk directories
    need scanning; every path is under the dedicated hashed storage root, never a repo path from a user."""
    try:
        if not os.path.isdir(REPOS_DIR):
            return
        now = time.time()
        for scope in os.scandir(REPOS_DIR):
            if not scope.is_dir(follow_symlinks=False):
                continue
            for checkout in os.scandir(scope.path):
                if checkout.is_dir(follow_symlinks=False) and checkout.stat(follow_symlinks=False).st_mtime + CLONE_TTL_SEC <= now:
                    _purge_code_index(checkout.path)
                    _remove_checkout(checkout.path)
            try:
                if not os.listdir(scope.path):
                    os.rmdir(scope.path)
            except OSError:
                pass
    except OSError:
        pass


# Process restart must not turn an in-memory expiry timer into indefinite retention.
_cleanup_expired_disk_checkouts()


def _safe_extract_github_zip(archive, dest):
    """Extract a GitHub archive without Zip Slip/symlink hazards and under the ordinary checkout cap."""
    try:
        zf = zipfile.ZipFile(archive)
    except Exception as e:
        raise RuntimeError(f"GitHub returned an invalid repository archive ({type(e).__name__})")
    infos = [i for i in zf.infolist() if not i.is_dir()]
    if not infos:
        raise RuntimeError("The selected repository archive is empty")
    # GitHub zipballs wrap all files in one generated top-level directory; remove it so every code tool sees
    # ordinary repo-relative paths.  A malformed archive with multiple roots remains safe but preserves paths.
    roots = {i.filename.split("/", 1)[0] for i in infos if "/" in i.filename}
    strip = next(iter(roots)) if len(roots) == 1 else ""
    total = 0
    os.makedirs(dest, mode=0o700, exist_ok=True)
    for info in infos:
        # Reject symlinks, absolute paths and traversal before touching the filesystem.
        mode = (info.external_attr >> 16) & 0o170000
        if mode == 0o120000:
            raise RuntimeError("The repository archive contains a symbolic link and was refused")
        name = info.filename.replace("\\", "/").lstrip("/")
        if strip and name.startswith(strip + "/"):
            name = name[len(strip) + 1:]
        if not name or any(piece in ("", ".", "..") for piece in name.split("/")):
            raise RuntimeError("The repository archive contains an unsafe path and was refused")
        total += int(info.file_size or 0)
        if total > CLONE_MAX_MB * 1024 * 1024:
            raise RuntimeError(f"The repository is larger than the {CLONE_MAX_MB} MB analysis cap")
        target = os.path.realpath(os.path.join(dest, name))
        real_dest = os.path.realpath(dest)
        if not target.startswith(real_dest + os.sep):
            raise RuntimeError("The repository archive contains an unsafe path and was refused")
        os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
        with zf.open(info, "r") as src, open(target, "wb") as out:
            shutil.copyfileobj(src, out, length=1024 * 1024)
    return total / (1024 * 1024)


def _github_archive_checkout(clean, dest, scope):
    """Use the already-connected, workspace-scoped GitHub token for the approved Act repository.

    The token never enters a URL, subprocess environment, command line, tool result, or checkout.  GitHub's
    API delivers an archive; extraction is local/read-only and intentionally does not retain git credentials.
    """
    m = _GITHUB_REPO_RX.match(clean)
    approved = str((scope or {}).get("github_repo") or "").strip().lower()
    if not m or approved != f"{m.group(1)}/{m.group(2)}".lower():
        return False
    try:
        from act import github_dev
        token = github_dev._token()
    except Exception:
        token = ""
    if not token:
        raise RuntimeError("The selected repository needs the workspace GitHub connection, but no token is available")
    api = f"https://api.github.com/repos/{m.group(1)}/{m.group(2)}/zipball"
    headers = {"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}",
               "X-GitHub-Api-Version": "2022-11-28"}
    try:
        # github_dev's transport pins api.github.com after net_guard validation; redirects are handled manually
        # and accepted only for GitHub's fixed codeload host (no user-controlled egress).
        with github_dev._pinned_client() as c:
            first = c.get(api, headers=headers)
        if first.status_code not in (301, 302, 303, 307, 308):
            raise RuntimeError(f"GitHub archive request failed (HTTP {first.status_code})")
        location = first.headers.get("location") or ""
        parsed = urlparse(location)
        if parsed.scheme != "https" or parsed.hostname != "codeload.github.com":
            raise RuntimeError("GitHub returned an unexpected archive host")
        archive_path = None
        fd, archive_path = tempfile.mkstemp(prefix=".archive-", suffix=".zip", dir=os.path.dirname(dest))
        try:
            os.chmod(archive_path, 0o600)
            with os.fdopen(fd, "wb") as archive, httpx.Client(timeout=CLONE_TIMEOUT, follow_redirects=False, trust_env=False) as c:
                with c.stream("GET", location) as response:
                    if response.status_code != 200:
                        raise RuntimeError(f"GitHub archive download failed (HTTP {response.status_code})")
                    declared = int(response.headers.get("content-length") or 0)
                    if declared and declared > CLONE_MAX_MB * 1024 * 1024:
                        raise RuntimeError(f"The repository is larger than the {CLONE_MAX_MB} MB analysis cap")
                    size = 0
                    for chunk in response.iter_bytes():
                        size += len(chunk)
                        if size > CLONE_MAX_MB * 1024 * 1024:
                            raise RuntimeError(f"The repository is larger than the {CLONE_MAX_MB} MB analysis cap")
                        archive.write(chunk)
            _safe_extract_github_zip(archive_path, dest)
        finally:
            try:
                if archive_path:
                    os.unlink(archive_path)
            except OSError:
                pass
        return True
    except Exception:
        shutil.rmtree(dest, ignore_errors=True)
        raise


def _clone_repo(args, trace):
    url = (args.get("url") or "").strip()
    # DEPTH (model-controlled): default shallow (1 commit, fast — enough for code analysis). The model can
    # request more history (an int, capped at CLONE_DEPTH_MAX) or 'full' when it needs git log/blame over
    # time. _depth_args is the git flag list.
    _d = args.get("depth")
    if str(_d).lower() in ("full", "all", "0", "-1"):
        _depth_args, _depth_label = ["--no-single-branch"], "full history"
    elif _d:
        try:
            _n = max(1, min(int(_d), CLONE_DEPTH_MAX))
        except (TypeError, ValueError):
            _n = 1
        _depth_args, _depth_label = (["--depth", str(_n), "--single-branch"], f"depth {_n}")
    else:
        _depth_args, _depth_label = (["--depth", "1", "--single-branch"], "shallow")
    yield {"type": "step", "step": {"kind": "code_clone", "title": f"Cloning {url[:70]}",
                                    "detail": f"git clone ({_depth_label})", "url": url}}
    if not CLONE_ENABLED:
        yield ("__result__", "Cloning external repos is disabled in this deployment.")
        return
    clean = _scope_allows_url(url)
    if not clean:
        yield ("__result__", "Refused to clone that repository. A clone must exactly match an https repository URL "
                             "the user supplied in this message, or the workspace-approved Act repository. "
                             "No local/server codebase can be selected.")
        return
    key, dest = _scoped_dest(clean)
    if not key or not dest:
        yield ("__result__", "No authenticated workspace/user analysis scope is available, so the repository was not cloned.")
        return
    clean_git = clean if clean.endswith(".git") else clean + ".git"
    name = clean.split("/")[-1].replace(".git", "")
    if os.path.islink(dest):
        _remove_checkout(dest)
    if os.path.isdir(dest) and _set_active_checkout(key, dest, clean):  # reuse only inside THIS user/workspace/thread scope
        n, mb, langs = _repo_meta(dest)
        trace.append(("code_clone", f"reuse {name}", {"root": dest}))
        yield {"type": "step", "step": {"kind": "code_clone", "title": f"Loaded {name}",
                                        "detail": f"{n} files · {langs}", "url": url}}
        yield ("__result__", f"Loaded the already-cloned **{name}** ({n} files · {langs}). This "
                             "conversation's code tools now analyze THIS repo for up to one hour — use code_search / "
                             "read_file / trace_calls / list_dir. The temporary checkout is isolated to your workspace "
                             "and user, then deleted automatically.")
        return
    os.makedirs(os.path.dirname(dest), mode=0o700, exist_ok=True)
    if os.path.exists(dest):
        _remove_checkout(dest)
    # An approved GitHub repository (normally private) is fetched as an authenticated archive.  Other explicit
    # user URLs stay public, unauthenticated git clones.  Neither route ever receives a token from the model.
    try:
        if _github_archive_checkout(clean, dest, _scope()):
            _set_active_checkout(key, dest, clean)
            n, mb, langs = _repo_meta(dest)
            trace.append(("code_clone", f"github-archive {name}", {"root": dest}))
            yield {"type": "step", "step": {"kind": "code_clone", "title": f"Loaded {name}",
                                            "detail": f"{n} files · {mb:.0f} MB · {langs}", "url": clean}}
            yield ("__result__", f"Loaded the approved GitHub repository **{name}** ({n} files · {langs}). "
                                 f"It is isolated to this workspace/user and deleted automatically in one hour.")
            return
    except Exception as e:
        yield ("__result__", f"Could not load the approved GitHub repository: {str(e)[:220]}")
        return
    try:
        out = subprocess.run(
            # -c core.hooksPath=/dev/null → a cloned repo can NEVER run a hook; scrubbed env (SEC-034).
            ["git", "-c", "core.hooksPath=/dev/null", "clone"] + _depth_args + [clean_git, dest],
            capture_output=True, text=True, timeout=CLONE_TIMEOUT,
            env=_git_env())
    except subprocess.TimeoutExpired:
        shutil.rmtree(dest, ignore_errors=True)
        yield ("__result__", f"Clone timed out after {CLONE_TIMEOUT}s — the repo may be very large or the "
                             "network is slow. Try a smaller repo.")
        return
    except Exception as e:                                      # noqa: BLE001
        shutil.rmtree(dest, ignore_errors=True)
        yield ("__result__", f"Clone failed: {type(e).__name__}: {str(e)[:140]}")
        return
    if out.returncode != 0:
        shutil.rmtree(dest, ignore_errors=True)
        err = (out.stderr or "").strip().splitlines()[-1][:200] if out.stderr else "unknown error"
        yield ("__result__", f"Clone failed: {err}. Only PUBLIC repos are supported (this tool does not "
                             "authenticate, so private repos can't be cloned).")
        return
    n, mb, langs = _repo_meta(dest)
    if mb > CLONE_MAX_MB:
        shutil.rmtree(dest, ignore_errors=True)
        yield ("__result__", f"The repo is too large ({mb:.0f} MB > {CLONE_MAX_MB} MB cap). Pick a smaller "
                             "repo, or raise CODE_AGENT_CLONE_MAX_MB.")
        return
    _set_active_checkout(key, dest, clean)
    trace.append(("code_clone", f"{name}->{n}f", {"root": dest}))
    yield {"type": "step", "step": {"kind": "code_clone", "title": f"Cloned {name}",
                                    "detail": f"{n} files · {mb:.0f} MB · {langs}", "url": url}}
    yield ("__result__", f"Cloned **{name}** from {clean} ({n} files · {mb:.0f} MB · {langs}). This "
                         "conversation's code tools now analyze THIS repo for up to one hour. It is isolated to "
                         "your workspace/user and then deleted automatically. Start with list_dir or code_search.")


def _use_local_codebase(args, trace):
    yield {"type": "step", "step": {"kind": "code_clone", "title": "Local codebase unavailable",
                                    "detail": "server source is protected"}}
    yield ("__result__", "Vernais's local server codebase is intentionally unavailable to AI analysis. "
                         "Provide a repository URL to analyze a temporary, isolated checkout instead.")


# ── codebase_search — SEMANTIC search (Cursor's codebase_search): hybrid BM25 + EmbeddingGemma ──
# The big upgrade over grep-only: for a fuzzy/conceptual question ("where is the checkout flow
# handled", "how does auth work") this finds the right functions even when the exact token isn't in
# the query. De grades to BM25-only if the embedder is cold. Index is mtime-incremental + cached.
def _codebase_search(args, trace):
    from brain.code import index as _idx
    query = (args.get("query") or "").strip()
    sub = (args.get("path") or "").strip()
    k = int(args.get("k") or _idx.DEFAULT_K)
    root = _resolve(sub) or _active_root()
    yield {"type": "step", "step": {"kind": "code_semantic", "title": f"Semantic search · {query[:60]}",
                                    "detail": (f"in {_rel(root)}" if sub else "across the codebase"),
                                    "query": query, "path": _rel(root)}}
    if not query:
        yield ("__result__", "codebase_search needs a non-empty `query` (a natural-language phrase or a "
                             "symbol/term). It returns the most RELEVANT code chunks even when the exact "
                             "word isn't in the code — use it for 'where is X handled / how does Y work'.")
        return
    if not root:
        yield ("__result__", _codebase_required_message())
        return
    hits = _idx.search_code(query, root, k=k, path_filter=(sub or None))
    if not hits:
        yield {"type": "step", "step": {"kind": "code_semantic", "title": f"Semantic search · {query[:60]}",
                                        "detail": "no hits", "query": query, "matches": 0, "path": _rel(root)}}
        yield ("__result__", f"No semantically similar code found for {query!r}. The index may be empty, "
                             "the embedder may be cold (falling back to lexical-only), or the concept may "
                             "be phrased differently. Try code_search (grep) with concrete tokens, or "
                             "rephrase the query with the actual domain nouns the code would use.")
        return
    # RICH completion step: "8 chunks in 5 files (dense+bm25)"
    n_files = len({h["path"] for h in hits})
    top = hits[0]
    _md = f"{len(hits)} chunk{'s' if len(hits) != 1 else ''} in {n_files} file{'s' if n_files != 1 else ''}"
    if top.get("dense"):
        _md += " (semantic)"
    # normalized {file,line,text} hits → the chat timeline's match OutBox (same shape as code_search)
    _hits = [{"file": h["path"], "line": h["start"],
              "text": _redact_secrets((h.get("text") or h.get("snippet") or h.get("symbol") or ""))[:160]} for h in hits[:8]]
    yield {"type": "step", "step": {"kind": "code_semantic", "title": f"Semantic search · {query[:60]}",
                                    "detail": _md, "query": query, "matches": len(hits),
                                    "match_files": n_files, "path": _rel(root),
                                    "top": f"{top['path']}:{top['start']}-{top['end']}",
                                    "score": top.get("score"), "hits": _hits}}
    trace.append(("code_semantic", f"{query!r}->{len(hits)}",
                  {"files": sorted({h["path"] for h in hits})}))
    lines = [f"Top {len(hits)} code chunk(s) for {query!r} (ranked by semantic + lexical relevance):"]
    for r, h in enumerate(hits, 1):
        loc = f"{h['path']}:{h['start']}-{h['end']}"
        sym = f" — `{h['symbol']}`" if h.get("symbol") else ""
        lines.append(f"\n{r}. {loc}{sym}  (score {h['score']})")
        # the chunk text's first line is its own `path:start-end symbol` header (kept for embedding context);
        # drop it here so we don't echo the location twice — show just the code body.
        body = h["text"]
        nl = body.find("\n")
        body = body[nl + 1:] if nl >= 0 else body
        lines.append(_redact_secrets(body)[:1400])
    lines.append("\n(These are the most relevant code regions. Use read_file(path, start, end) to open the "
                 "full region, or code_search (grep) to pinpoint exact lines.)")
    yield ("__result__", _cap("\n".join(lines)))


# ── repo_map — a bounded file-tree + orientation view (Aider's repo-map / Cursor's file tree) ─────
def _repo_map(args, trace):
    from brain.code import index as _idx
    sub = (args.get("path") or "").strip()
    root = _resolve(sub) or _active_root()
    yield {"type": "step", "step": {"kind": "code_outline", "title": f"Mapped {_rel(root)}",
                                    "detail": "file tree", "path": _rel(root)}}
    if not root:
        yield ("__result__", _codebase_required_message())
        return
    tree = _idx.repo_map(root)
    trace.append(("code_map", f"{_rel(root)}->tree"))
    yield ("__result__", tree)


# ── registration ──────────────────────────────────────────────────────────────────────────────────
def register_all():
    if CLONE_ENABLED:
        registry.register(
            "clone_repo",
            description=("Load an EXTERNAL code repository by its exact https URL, but ONLY when that URL was "
                         "explicitly supplied by the user in the current message or is the one workspace-approved "
                         "Act repository. The temporary checkout is isolated to the requesting workspace/user and "
                         "deleted after one hour. Never use this to select a local/server path. After it succeeds, "
                         "the code tools operate only on that checkout. Public URLs use a shallow clone; an approved "
                         "GitHub repo can use the workspace connection without exposing its token."),
            parameters={"type": "object", "properties": {
                "url": {"type": "string", "description": "The https repo URL, e.g. https://github.com/owner/name."},
                "depth": {"type": "string", "description": "Optional. History depth: omit for fast shallow (current code only); a number like '50' for that many commits; 'full' for the entire history (needed only for git log/blame analysis — slower/bigger)."}},
                "required": ["url"]},
            handler=_clone_repo)
    registry.register(
        "code_search",
        description=("Search the CODEBASE with a REGEX, exactly like Claude Code's grep (ripgrep). Use this "
                     "FIRST to LOCATE code — a UI element ('Apple Pay button'), a function, variable, error "
                     "string, or API call. The `query` is a REGULAR EXPRESSION by default: `foo|bar` = OR "
                     "(e.g. `contact|Contact`, though smart-case already matches both casings), `.` `.*` "
                     "`\\b` `\\w+` `^` `$` all work. Smart-case: case-insensitive unless the query has an "
                     "uppercase letter. Returns matching files with line numbers AND surrounding code (match "
                     "marked '>'). To search a string with regex metacharacters LITERALLY (e.g. `arr[0]`, "
                     "`a.b.c`, `foo(bar)`), set literal=true. An invalid regex auto-falls-back to literal — a "
                     "search never errors."),
        parameters={"type": "object", "properties": {
            "query": {"type": "string", "description": "A REGEX to find (ripgrep/Python syntax). `a|b`=OR, `.`=any char, `\\b`=word boundary."},
            "path": {"type": "string", "description": "Optional subdirectory to scope the search (e.g. 'frontend/components')."},
            "literal": {"type": "boolean", "description": "Search `query` as a LITERAL string (escape regex metacharacters) — use for code like `arr[0]` or `a.b.c`."},
            "word": {"type": "boolean", "description": "Whole-word match only (e.g. 'auth' won't match 'authorize') — cuts substring noise."},
            "file_type": {"type": "string", "description": "Scope to one extension, e.g. 'py', 'js', 'tsx'."},
            "context": {"type": "integer", "description": "Lines of surrounding code to show around each match (default 2, max 6; 0 = just the line)."},
            "max_results": {"type": "integer", "description": f"Max matches to return (default {SEARCH_DEFAULT}, raise up to {SEARCH_MAX} if a result is capped and you need them all)."}},
            "required": ["query"]},
        handler=_code_search)
    registry.register(
        "read_file",
        description=("Read a file from the codebase, with line numbers, to inspect the actual code. "
                     "Optionally pass start/end line numbers (from code_search) to read just that region."),
        parameters={"type": "object", "properties": {
            "path": {"type": "string", "description": "Repo-relative file path (e.g. 'frontend/components/Checkout.js')."},
            "start": {"type": "integer", "description": "First line to read (1-based)."},
            "end": {"type": "integer", "description": "Last line to read."}},
            "required": ["path"]},
        handler=_read_file)
    registry.register(
        "list_dir",
        description="List the contents of a directory in the codebase (folders first), to explore structure.",
        parameters={"type": "object", "properties": {
            "path": {"type": "string", "description": "Repo-relative directory (empty = repo root)."}},
            "required": []},
        handler=_list_dir)
    registry.register(
        "find_files",
        description=("GLOB — find files by path/name pattern, exactly like Claude Code's Glob. Supports "
                     "recursive globs: `**/*.ts`, `src/**/*.js`, `*.py`, `Checkout*`; a bare word matches "
                     "that substring in a filename anywhere. Results are sorted most-recently-modified first. "
                     "Use to locate files by NAME; use code_search (Grep) to search file CONTENTS."),
        parameters={"type": "object", "properties": {
            "pattern": {"type": "string", "description": "A glob pattern, e.g. `src/**/*.tsx`, `*.py`, `Checkout*`."},
            "path": {"type": "string", "description": "Optional subdirectory to scope the glob."}},
            "required": ["pattern"]},
        handler=_find_files)
    registry.register(
        "code_outline",
        description=("List the functions, classes, and components defined in a file (with line numbers) — "
                     "a fast structural map before reading the whole thing."),
        parameters={"type": "object", "properties": {
            "path": {"type": "string", "description": "Repo-relative file path."}},
            "required": ["path"]},
        handler=_code_outline)
    registry.register(
        "run_bash",
        description=("Run a READ-ONLY shell command inside the codebase (a real terminal, like Claude "
                     "Code). Use for inspection the other tools don't cover: `git log`/`git diff`/`git "
                     "blame`, `grep`/`rg`, `find`, `wc -l`, `head`/`tail`, `cat`. Destructive or "
                     "system-changing commands (rm, mkfs, shutdown, sudo, installs, pipe-to-shell) are "
                     "refused. Output is capped; commands time out."),
        parameters={"type": "object", "properties": {
            "command": {"type": "string", "description": "The shell command to run (runs at the repo root)."}},
            "required": ["command"]},
        handler=_run_bash)
    registry.register(
        "trace_calls",
        description=("Build a 1-hop CALL GRAPH for a function/class/component: where it's DEFINED, who "
                     "CALLS it (callers), and what IT calls (callees). Use to understand how code connects "
                     "— 'trace the checkout handler', 'what calls authMiddleware', 'follow this function'."),
        parameters={"type": "object", "properties": {
            "symbol": {"type": "string", "description": "The function/class/component name to trace."}},
            "required": ["symbol"]},
        handler=_trace_calls)
    registry.register(
        "find_definition",
        description="Find where a symbol (function, class, component, constant) is DEFINED in the codebase.",
        parameters={"type": "object", "properties": {
            "symbol": {"type": "string", "description": "The symbol name."}}, "required": ["symbol"]},
        handler=_find_definition)
    registry.register(
        "find_references",
        description="Find every place a symbol is USED / called / imported across the codebase.",
        parameters={"type": "object", "properties": {
            "symbol": {"type": "string", "description": "The symbol name."}}, "required": ["symbol"]},
        handler=_find_references)
    registry.register(
        "codebase_search",
        description=("SEMANTIC codebase search (like Cursor's codebase_search) — find the most RELEVANT "
                     "code regions for a NATURAL-LANGUAGE question or a fuzzy concept, even when the exact "
                     "token isn't in the code. Hybrid: EmbeddingGemma dense similarity + BM25 lexical. "
                     "Use this FIRST for conceptual questions: 'where is the checkout flow handled', 'how "
                     "does the auth middleware work', 'what traces an error from the UI to the DB', 'find "
                     "the code that schedules a sync'. Returns ranked code chunks with path:line ranges + "
                     "the actual code, so you can read_file the top hit to confirm. For an EXACT string/"
                     "symbol/regex, code_search (grep) is more precise — use codebase_search to DISCOVER "
                     "the right area, then code_search/read_file to PINPOINT. Index is built on first use "
                     "(a few seconds) and cached; subsequent searches are instant."),
        parameters={"type": "object", "properties": {
            "query": {"type": "string", "description": "A natural-language phrase or concept (e.g. 'where the checkout form is submitted', 'how errors get retried'). Domain nouns the code would use help (checkout, retry, webhook)."},
            "path": {"type": "string", "description": "Optional subdirectory to scope (e.g. 'frontend/components')."},
            "k": {"type": "integer", "description": "Max chunks to return (default 8, raise up to 20 if the first set is thin and you need more candidates)."}},
            "required": ["query"]},
        handler=_codebase_search)
    registry.register(
        "repo_map",
        description=("A bounded FILE-TREE view of the codebase (or a subdirectory) so you can orient "
                     "BEFORE searching — the project's layout at a glance. Use it first when you have no "
                     "idea where to start, then codebase_search / code_search to drill in. Cheap, no "
                     "indexing. (Aider's repo-map / Cursor's file tree.)"),
        parameters={"type": "object", "properties": {
            "path": {"type": "string", "description": "Optional subdirectory (empty = repo root)."}},
            "required": []},
        handler=_repo_map)
