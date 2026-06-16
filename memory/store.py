"""
memory.store — config hub + ArcadeDB client + schema for the whole memory package.

One place for every knob, the DB connection, and the table bootstrap. No Redis: the
chat DB (`atmos`) holds every memory tier (facts, case files, refs, ledger, profile,
compaction, episodic). All tiers are best-effort and never raise into the request path.
"""

import os
import time
import json
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv

# Self-contained: load .env so import order vs. server.py never matters.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# ── ArcadeDB (chat DB) ───────────────────────────────────────────────────────
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")  # read-only, for freshness
ARCADE_AUTH = (os.environ.get("ARCADEDB_USER", "root"), os.environ.get("ARCADEDB_PASSWORD", "playwithdata"))

# Single-user app (no auth yet) — scope facts/profile/episodic by a stable id so the
# schema is multi-tenant-ready without forcing auth today.
USER_ID = os.environ.get("MEMORY_USER_ID", "default")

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
NLI_FLOOR = float(os.environ.get("MEMORY_NLI_FLOOR", "0.5"))           # claim-vs-span entailment

# episodic
EPISODIC_FLOOR = float(os.environ.get("MEMORY_EPISODIC_FLOOR", "0.55"))  # advisory recall line


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


# ── DB client ────────────────────────────────────────────────────────────────
def arcade(sql, params=None, kind="query", db=None):
    """Run one SQL statement against the chat DB (or `db`). kind='command' for writes."""
    body = {"command": sql, "language": "sql"}
    if params:
        body["params"] = params
    verb = "command" if kind == "command" else "query"
    target = db or ARCADE_DB
    r = httpx.post(f"{ARCADE_URL}/api/v1/{verb}/{target}", json=body, auth=ARCADE_AUTH, timeout=30)
    r.raise_for_status()
    return r.json().get("result", [])


def arcade_kg(sql, params=None):
    """Read the knowledge-graph DB (atmos_kg) — used only by the freshness bridge."""
    return arcade(sql, params, kind="query", db=ARCADE_KG_DB)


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
_schema_ready = threading.Event()


def ensure_schema():
    if _schema_ready.is_set():
        return
    try:
        for t in _TYPES:
            arcade(f"CREATE DOCUMENT TYPE {t} IF NOT EXISTS", kind="command")
        _schema_ready.set()
    except Exception as e:
        print("[memory] ensure_schema failed:", e)
