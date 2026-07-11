"""
memory.store — config hub + ArcadeDB client + schema for the whole memory package.

One place for every knob, the DB connection, and the table bootstrap. No Redis: the
chat DB (`atmos`) holds every memory tier (facts, case files, refs, ledger, profile,
compaction, episodic). All tiers are best-effort and never raise into the request path.
"""

import os
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

# Self-contained: load .env so import order vs. server.py never matters.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# ── ArcadeDB (chat DB) ───────────────────────────────────────────────────────
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")  # read-only, for freshness
ARCADE_AUTH = get_arcade_auth()

# Per-workspace isolation: every memory tier (facts, profile, casefiles, episodic, …) lives in the
# ACTIVE workspace's DB, so a new workspace starts with NO memory of any other. The auth middleware
# sets this contextvar per request; memory reads it at call time and falls back to the global atmos
# when unscoped (unauthenticated paths / AUTH_REQUIRED=0 / a process with no request context).
try:
    from auth import context as _ws_context
except Exception:
    _ws_context = None


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_kg_db():
    try:
        return _ws_context.active_kg_db() if _ws_context else None
    except Exception:
        return None


def _active_user():
    try:
        return _ws_context.active_user() if _ws_context else None
    except Exception:
        return None


def _auth_required():
    # Multi-tenant mode. When OFF (the single-user escape hatch) the global-atmos fallback is the
    # intended behaviour; when ON, an unscoped WRITE is a routing miss and must fail closed.
    return os.environ.get("AUTH_REQUIRED", "1") not in ("0", "false", "False", "")


# Legacy single-user fallback key. Prefer active_user_id() (per (workspace-db, user)) so one
# member's private remembered facts/profile never surface in another member's chat.
USER_ID = os.environ.get("MEMORY_USER_ID", "default")


def active_user_id():
    """The signed-in user's id for per-user memory partitioning, else the legacy USER_ID constant.

    facts / profile / episodic rows should key on THIS instead of the process-constant USER_ID, so
    within a shared workspace one member's private facts + synthesized profile are NOT recalled into
    another member's chat (finding I028/I038). Falls back to USER_ID when unscoped (unauthenticated
    jobs / AUTH_REQUIRED=0 single-user)."""
    u = _active_user()
    if isinstance(u, dict):
        uid = u.get("id")
        if uid:
            return str(uid)
    return USER_ID

# ── LLM (NVIDIA free endpoint; reused for extraction / reconcile / compaction) ──
NVIDIA_CHAT_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY", "")
EXTRACT_MODEL = os.environ.get("MEMORY_EXTRACT_MODEL", "openai/gpt-oss-120b")

# ── Knobs ──────────────────────────────────────────────────────────────────────
MEMORY_ENABLED = os.environ.get("MEMORY_ENABLED", "1") != "0"
RECALL_K = int(os.environ.get("MEMORY_RECALL_K", "6"))               # facts injected / turn
# Query→fact recall floor. Measured on EmbeddingGemma's Classification prompt (the project
# default): related query/fact pairs land ~0.39-0.56, clearly-unrelated ~0.22, so 0.38 recalls
# genuine matches while keeping noise out. (The 0.45 "unrelated" line is for topic clustering,
# not query→fact retrieval.) The always-on profile covers identity regardless.
RECALL_FLOOR = float(os.environ.get("MEMORY_RECALL_FLOOR", "0.38"))
DEDUP = float(os.environ.get("MEMORY_DEDUP", "0.92"))               # cosine "same statement"
SAME_SUBJECT = float(os.environ.get("MEMORY_SAME_SUBJECT", "0.60"))  # cosine "about the same thing"
MAX_FACTS_PER_TURN = int(os.environ.get("MEMORY_MAX_FACTS_PER_TURN", "5"))
HEADER_MAX_CHARS = int(os.environ.get("MEMORY_HEADER_MAX_CHARS", "1200"))  # ~300 tokens
FACT_HALFLIFE_DAYS = float(os.environ.get("MEMORY_FACT_HALFLIFE_DAYS", "120"))  # recall aging

# session / compaction / profile
SESSION_TURNS = int(os.environ.get("MEMORY_SESSION_TURNS", "20"))       # working-window turns
COMPACT_AFTER = int(os.environ.get("MEMORY_COMPACT_AFTER", "24"))       # summarize beyond this
PROFILE_MAX_CHARS = int(os.environ.get("MEMORY_PROFILE_MAX_CHARS", "700"))

# grounding / ledger
SPAN_BUDGET = int(os.environ.get("MEMORY_SPAN_BUDGET", "6"))            # max spans injected / turn

# episodic
EPISODIC_FLOOR = float(os.environ.get("MEMORY_EPISODIC_FLOOR", "0.55"))  # advisory recall line


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


# ── DB client ────────────────────────────────────────────────────────────────
_CLIENT = None


def _pooled_client():
    """One shared, connection-pooled httpx client, reused across chat turns, daemon remember_turn
    threads and threadpool readers (httpx's sync Client is thread-safe). Avoids a fresh TCP+TLS
    handshake on every DB call — recall_context alone fires 5+ per turn."""
    global _CLIENT
    if _CLIENT is None:
        _CLIENT = httpx.Client(auth=ARCADE_AUTH, timeout=30,
                               limits=httpx.Limits(max_connections=20, max_keepalive_connections=10))
    return _CLIENT


def arcade(sql, params=None, kind="query", db=None):
    """Run one SQL statement against the chat DB (or `db`). kind='command' for writes.

    ISOLATION: reads MAY fall back to the global atmos when unscoped (the AUTH_REQUIRED=0
    single-user path / unauthenticated jobs). WRITES FAIL CLOSED — if no DB is bound (neither an
    explicit `db` nor the active-workspace contextvar) while auth is enforced, refuse the write
    rather than silently commit it into the shared global atmos (a cross-tenant PII sink). A
    routing miss — e.g. a detached daemon thread that lost the request contextvar — must be LOUD,
    not a silent cross-tenant write. The fix at the call site is to capture active_db() on the
    request thread and pass it as db=. (arcade() already raises on HTTP errors, so callers already
    tolerate a raise; the memory tiers stay best-effort by wrapping their ops.)"""
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    verb = "command" if kind == "command" else "query"
    active = _active_db()
    if kind == "command" and not db and not active and _auth_required():
        raise RuntimeError(
            "memory.store.arcade: refusing a WRITE with no active workspace DB while auth is "
            "enforced (routing miss) — pass db=active_db() captured on the request thread; not "
            "writing to global atmos to avoid a cross-tenant leak")
    target = db or active or ARCADE_DB   # the active workspace's DB, else global atmos
    r = _pooled_client().post(f"{ARCADE_URL}/api/v1/{verb}/{target}", json=body)
    r.raise_for_status()
    return r.json().get("result", [])


def arcade_kg(sql, params=None):
    """Read the knowledge-graph DB — the active workspace's KG, else global atmos_kg (freshness)."""
    return arcade(sql, params, kind="query", db=_active_kg_db() or ARCADE_KG_DB)


# ── Schema bootstrap (idempotent; all tiers) ─────────────────────────────────
_TYPES = [
    "memory_facts",            # long-term semantic facts
    "casefile_artifacts",      # heavy-data case files (versioned by handle)
    "casefile_refs",           # typed index of a case file's native refs (micro-tools)
    "casefile_ledger",         # per-handle commitment ledger (self-consistency)
    "memory_profile",          # synthesized per-user profile doc
    "memory_compaction",       # rolling per-thread summary of older turns
    "episodic_investigations", # P2-safe cross-session investigation digests (refs only)
    "agent_artifacts",         # generic agent artifacts (dashboards, drafts, reports) — versioned by handle
]
# Tracked PER target DB — each workspace's DB needs its own memory types ensured the first time
# memory is used there (the schema clone usually provisions them, but this is the safety net).
_schema_ready_dbs = set()
_schema_lock = threading.Lock()


def ensure_schema():
    target = _active_db() or ARCADE_DB
    if target in _schema_ready_dbs:
        return
    with _schema_lock:
        if target in _schema_ready_dbs:
            return
        try:
            for t in _TYPES:
                arcade(f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS", kind="command")
            _schema_ready_dbs.add(target)
        except Exception as e:
            print("[memory] ensure_schema failed:", e)
