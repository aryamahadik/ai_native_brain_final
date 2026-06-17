"""
Atmos backend API — workspaces, products, and scrape runs.
"""

import asyncio
import base64
import hashlib
import hmac
import html
import json
import logging
import math
import os
import re
import secrets
import sys
import time
from collections import Counter
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse, PlainTextResponse
from pydantic import BaseModel, Field
import uvicorn
from brain.phase1 import (
    iso_or_none,
    relative_ago,
    to_float,
    to_int,
)
from brain.config import load_brain_providers_config
from brain.phase3 import Phase3IngestPipeline, classify_signal_track, normalize_text, stable_content_hash
from brain.phase4 import Phase4Runtime, load_phase4_config
from brain.phase5 import Phase5Runtime, load_phase5_config
from brain.phase6 import Phase6Runtime, load_phase6_config, phase6_decide_score
from brain.phase7 import Phase7Runtime, load_phase7_config
from brain.phase8 import Phase8Runtime, load_phase8_config
from brain.phase9 import Phase9Runtime, load_phase9_config
from brain.phase10 import Phase10Runtime, load_phase10_config
from brain.phase11 import Phase11Runtime, load_phase11_config
from brain.phase12 import Phase12Runtime, load_phase12_config
from brain.phase13 import Phase13Runtime, load_phase13_config
from brain.phase14 import Phase14Runtime, load_phase14_config
from brain.providers import BrainProviders

try:
    from apscheduler.schedulers.asyncio import AsyncIOScheduler
    from apscheduler.triggers.cron import CronTrigger
    from apscheduler.triggers.date import DateTrigger
    from apscheduler.triggers.interval import IntervalTrigger

    _HAS_SCHEDULER = True
except ImportError:
    IntervalTrigger = None  # type: ignore
    _HAS_SCHEDULER = False
    log_startup = logging.getLogger(__name__)
    log_startup.warning("apscheduler not installed — recurring schedules will be skipped. Run: pip install apscheduler")

load_dotenv(Path(__file__).parent / ".env")

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger(__name__)

SUPABASE_DB_URL = os.getenv("SUPABASE_DB_URL", "")
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_SERVICE_KEY = os.getenv("SUPABASE_SERVICE_KEY", "")
SCHEMA_PREFIX = "atmos_"
DEFAULT_SCHEMA = "atmos_default"
SCHEMA_TEMPLATE_PATH = Path(__file__).parent / "schema.sql"
AUTH_SECRET = os.getenv("AUTH_SECRET") or os.getenv("JWT_SECRET") or "dev-auth-secret-change-me"
AUTH_TOKEN_TTL_SECONDS = int(os.getenv("AUTH_TOKEN_TTL_SECONDS", str(60 * 60 * 24 * 14)))
DEV_AUTH_BYPASS = os.getenv("DEV_AUTH_BYPASS", "0").strip().lower() in ("1", "true", "yes", "on")
DEV_AUTH_USER_ID = os.getenv("DEV_AUTH_USER_ID", "dev-local-user").strip() or "dev-local-user"
DEV_AUTH_EMAIL = os.getenv("DEV_AUTH_EMAIL", "dev@local.atmos").strip() or "dev@local.atmos"
DEV_AUTH_NAME = os.getenv("DEV_AUTH_NAME", "Local Developer").strip() or "Local Developer"
_BRAIN_PROVIDERS: BrainProviders | None = None
_PHASE3_PIPELINE: Phase3IngestPipeline | None = None
_PHASE4_RUNTIME: Phase4Runtime | None = None
_PHASE5_RUNTIME: Phase5Runtime | None = None
_PHASE6_RUNTIME: Phase6Runtime | None = None
_PHASE7_RUNTIME: Phase7Runtime | None = None
_PHASE8_RUNTIME: Phase8Runtime | None = None
_PHASE9_RUNTIME: Phase9Runtime | None = None
_PHASE10_RUNTIME: Phase10Runtime | None = None
_PHASE11_RUNTIME: Phase11Runtime | None = None
_PHASE12_RUNTIME: Phase12Runtime | None = None
_PHASE13_RUNTIME: Phase13Runtime | None = None
_PHASE14_RUNTIME: Phase14Runtime | None = None

# Initialize Supabase client for Auth
def _get_supabase_client():
    from supabase import create_client
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env")
    return create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)

ROLE_DEFINITIONS: dict[str, dict[str, Any]] = {
    "owner": {"label": "Owner", "rank": 100},
    "admin": {"label": "Admin", "rank": 80},
    "product_manager": {"label": "Product Manager", "rank": 60},
    "editor": {"label": "Editor", "rank": 50},
    "analyst": {"label": "Analyst", "rank": 40},
    "support": {"label": "Support", "rank": 35},
    "viewer": {"label": "Viewer", "rank": 10},
}

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "owner": {"workspace.delete", "billing.manage", "members.manage", "members.invite", "integrations.manage", "data.write", "data.read"},
    "admin": {"members.manage", "members.invite", "integrations.manage", "data.write", "data.read"},
    "product_manager": {"integrations.manage", "data.write", "data.read"},
    "editor": {"data.write", "data.read"},
    "analyst": {"data.write", "data.read"},
    "support": {"data.write", "data.read"},
    "viewer": {"data.read"},
}


def _scrape_headless_from_env() -> bool:
    """Chrome for background scrapes: visible by default on macOS/Windows; headless on Linux.

    Override with SCRAPER_HEADLESS=1 (headless) or SCRAPER_HEADLESS=0 (visible) on any OS.
    """
    v = os.getenv("SCRAPER_HEADLESS", "").strip().lower()
    if v in ("1", "true", "yes", "on"):
        return True
    if v in ("0", "false", "no", "off"):
        return False
    return sys.platform.startswith("linux")


_DB_POOL = None
_AUTH_DOMAIN_READY = False
_MIGRATIONS_APPLIED_SCHEMAS: set[str] = set()
_STAGE4_LEDGER_READY_SCHEMAS: set[str] = set()


@contextmanager
def _wd_conn():
    if not SUPABASE_DB_URL:
        raise RuntimeError("SUPABASE_DB_URL not set in .env")
    global _DB_POOL
    if _DB_POOL is None:
        from psycopg2.pool import ThreadedConnectionPool
        _DB_POOL = ThreadedConnectionPool(
            1,
            int(os.getenv("DB_POOL_MAXCONN", "12")),
            SUPABASE_DB_URL,
            keepalives=1,
            keepalives_idle=30,
            keepalives_interval=10,
            keepalives_count=5,
        )
    conn = _DB_POOL.getconn()
    try:
        yield conn
        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        _DB_POOL.putconn(conn)


def _is_db_unreachable(exc: BaseException) -> bool:
    """True for typical network / DNS / Postgres-down errors from psycopg2."""
    mod = type(exc).__module__ or ""
    name = type(exc).__name__
    if mod.startswith("psycopg2") and name in ("OperationalError", "InterfaceError"):
        return True
    return False


def _db_unreachable_hint(exc: BaseException) -> str:
    msg = str(exc).lower()
    if "could not translate host name" in msg or "name or service not known" in msg:
        return (
            "Database hostname did not resolve (DNS). Check Wi‑Fi/VPN/DNS, and that "
            "SUPABASE_DB_URL in .env uses a valid Supabase host (Project Settings → Database)."
        )
    if "connection refused" in msg:
        return "Connection refused — wrong port/host or Postgres not accepting connections."
    if "timeout" in msg or "timed out" in msg:
        return "Connection timed out — firewall, VPN, or Supabase may be blocking access."
    return "Cannot reach the database. Verify SUPABASE_DB_URL and network connectivity."


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", (text or "").lower().strip())
    s = s.strip("_")
    return s[:40] or "product"


def _workspace_schema_from_name(name: str) -> str:
    return f"{SCHEMA_PREFIX}{_slugify(name)}"


def _is_valid_schema_name(schema: str) -> bool:
    if not schema:
        return False
    if not schema.startswith(SCHEMA_PREFIX):
        return False
    return bool(re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", schema))


def _schema_from_request(request: Request) -> str:
    schema = (
        request.headers.get("X-Workspace-Schema")
        or request.query_params.get("workspaceSchema")
        or DEFAULT_SCHEMA
    ).strip().lower()
    if not _is_valid_schema_name(schema):
        return DEFAULT_SCHEMA
    return schema


def _brain_arch_mode() -> str:
    """
    Architecture execution mode:
    - legacy  : phase-path only
    - hybrid  : phase-path + v3 enrichment
    - v3_only : strict v3 enrichment path for Stage 4..13 adoption
    """
    # Default to strict v3 unless explicitly overridden.
    raw = (os.getenv("BRAIN_ARCH_MODE", "v3_only") or "").strip().lower()
    if raw in {"legacy", "phase", "phase_only"}:
        return "legacy"
    if raw in {"v3", "v3_only", "strict_v3", "strict"}:
        return "v3_only"
    return "hybrid"


def _brain_v3_enabled() -> bool:
    return _brain_arch_mode() in {"hybrid", "v3_only"}


def _brain_v3_only() -> bool:
    return _brain_arch_mode() == "v3_only"


def _ensure_workspace_registry(cur):
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS public.atmos_workspaces (
            id            TEXT PRIMARY KEY,
            name          TEXT NOT NULL,
            schema_name   TEXT NOT NULL UNIQUE,
            created_at    TIMESTAMPTZ DEFAULT now()
        )
        """
    )


def _ensure_auth_domain(cur):
    global _AUTH_DOMAIN_READY
    if _AUTH_DOMAIN_READY:
        return
    _ensure_workspace_registry(cur)
    # Note: auth_users table removed - using Supabase Auth instead
    # workspace_memberships now references Supabase Auth user IDs (uuid) as TEXT
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS public.workspace_memberships (
            id              TEXT PRIMARY KEY,
            user_id         TEXT NOT NULL,
            workspace_id    TEXT NOT NULL REFERENCES public.atmos_workspaces(id) ON DELETE CASCADE,
            schema_name     TEXT NOT NULL,
            role            TEXT NOT NULL DEFAULT 'viewer',
            status          TEXT NOT NULL DEFAULT 'active',
            created_at      TIMESTAMPTZ DEFAULT now(),
            updated_at      TIMESTAMPTZ DEFAULT now(),
            UNIQUE (user_id, workspace_id)
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS public.workspace_invite_codes (
            id              TEXT PRIMARY KEY,
            workspace_id    TEXT NOT NULL REFERENCES public.atmos_workspaces(id) ON DELETE CASCADE,
            schema_name     TEXT NOT NULL,
            code_hash       TEXT NOT NULL UNIQUE,
            role            TEXT NOT NULL DEFAULT 'viewer',
            created_by      TEXT,
            active          BOOLEAN DEFAULT true,
            expires_at      TIMESTAMPTZ,
            max_uses        INT DEFAULT 25,
            used_count      INT DEFAULT 0,
            created_at      TIMESTAMPTZ DEFAULT now()
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS public.workspace_join_requests (
            id              TEXT PRIMARY KEY,
            workspace_id    TEXT NOT NULL REFERENCES public.atmos_workspaces(id) ON DELETE CASCADE,
            schema_name     TEXT NOT NULL,
            user_id         TEXT NOT NULL,
            requested_role  TEXT NOT NULL DEFAULT 'viewer',
            invite_code_id  TEXT REFERENCES public.workspace_invite_codes(id) ON DELETE SET NULL,
            status          TEXT NOT NULL DEFAULT 'pending',
            requested_at    TIMESTAMPTZ DEFAULT now(),
            decided_at      TIMESTAMPTZ,
            decided_by      TEXT,
            UNIQUE (workspace_id, user_id, status)
        )
        """
    )

    # One-time compatibility cleanup for older installs that still had FK
    # constraints pointing to public.auth_users.
    cur.execute(
        """
        DO $$
        DECLARE
            rec RECORD;
        BEGIN
            FOR rec IN
                SELECT c.conname AS conname, format('%I.%I', n.nspname, t.relname) AS full_table_name
                FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                JOIN pg_class rt ON rt.oid = c.confrelid
                JOIN pg_namespace rn ON rn.oid = rt.relnamespace
                WHERE c.contype = 'f'
                  AND rn.nspname = 'public'
                  AND rt.relname = 'auth_users'
                  AND n.nspname = 'public'
                  AND t.relname IN ('workspace_memberships', 'workspace_join_requests')
            LOOP
                EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', rec.full_table_name, rec.conname);
            END LOOP;
        END $$;
        """
    )

    _AUTH_DOMAIN_READY = True


def _normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def _normalize_role(role: str | None, default: str = "viewer") -> str:
    key = re.sub(r"[^a-z0-9]+", "_", (role or default).strip().lower()).strip("_")
    return key if key in ROLE_DEFINITIONS else default


def _role_label(role: str | None) -> str:
    key = _normalize_role(role)
    return ROLE_DEFINITIONS.get(key, ROLE_DEFINITIONS["viewer"])["label"]


def _role_allows(role: str | None, capability: str) -> bool:
    key = _normalize_role(role)
    return capability in ROLE_PERMISSIONS.get(key, set())


def _new_id(prefix: str) -> str:
    return prefix + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")[:20] + secrets.token_hex(3)


def _password_hash(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("ascii"), 240_000)
    return f"pbkdf2_sha256$240000${salt}${base64.b64encode(dk).decode('ascii')}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        alg, rounds_s, salt, expected = (stored or "").split("$", 3)
        if alg != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("ascii"), int(rounds_s))
        actual = base64.b64encode(dk).decode("ascii")
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64url_decode(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def _sign_token_payload(payload_b64: str) -> str:
    return _b64url(hmac.new(AUTH_SECRET.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).digest())


def _make_auth_token(user_id: str) -> str:
    payload = {
        "uid": user_id,
        "exp": int(datetime.now(timezone.utc).timestamp()) + AUTH_TOKEN_TTL_SECONDS,
    }
    payload_b64 = _b64url(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    return f"{payload_b64}.{_sign_token_payload(payload_b64)}"


def _parse_auth_token(token: str) -> str | None:
    try:
        payload_b64, sig = token.split(".", 1)
        if not hmac.compare_digest(sig, _sign_token_payload(payload_b64)):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp") or 0) < int(datetime.now(timezone.utc).timestamp()):
            return None
        uid = str(payload.get("uid") or "")
        return uid or None
    except Exception:
        return None


def _auth_token_from_request(request: Request) -> str:
    auth = request.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth.split(" ", 1)[1].strip()
    return ""


_AUTH_USER_CACHE: dict[str, tuple[float, dict[str, Any] | None]] = {}
_AUTH_USER_CACHE_TTL = 60.0  # seconds


def _dev_user_info() -> dict[str, Any]:
    return {
        "id": DEV_AUTH_USER_ID,
        "email": DEV_AUTH_EMAIL,
        "name": DEV_AUTH_NAME,
        "createdAt": None,
        "lastLoginAt": None,
    }


def _current_user(cur, request: Request) -> dict[str, Any] | None:
    """Get current user from Supabase Auth JWT token, with a short in-process cache
    so polled endpoints (e.g. chat sync) don't re-verify on every request."""
    import time as _time
    token = _auth_token_from_request(request)
    if not token:
        if DEV_AUTH_BYPASS:
            return _dev_user_info()
        return None
    cached = _AUTH_USER_CACHE.get(token)
    now = _time.time()
    if cached and (now - cached[0]) < _AUTH_USER_CACHE_TTL:
        return cached[1]
    try:
        sb = _get_supabase_client()
        sb.postgrest.auth(token)
        auth_response = sb.auth.get_user(token)
        if not auth_response or not auth_response.user:
            cached_prev = _AUTH_USER_CACHE.get(token)
            if cached_prev and cached_prev[1] and (now - cached_prev[0]) < max(120.0, _AUTH_USER_CACHE_TTL * 2):
                return cached_prev[1]
            _AUTH_USER_CACHE[token] = (now, None)
            return None
        user = auth_response.user
        info = {
            "id": user.id,
            "email": user.email,
            "name": user.user_metadata.get("name", user.email.split("@")[0]) if user.user_metadata else user.email.split("@")[0],
            "createdAt": user.created_at if hasattr(user, 'created_at') else None,
            "lastLoginAt": user.last_sign_in_at if hasattr(user, 'last_sign_in_at') else None,
        }
        _AUTH_USER_CACHE[token] = (now, info)
        # Opportunistic cleanup
        if len(_AUTH_USER_CACHE) > 256:
            stale = [k for k, (ts, _v) in _AUTH_USER_CACHE.items() if (now - ts) > _AUTH_USER_CACHE_TTL]
            for k in stale:
                _AUTH_USER_CACHE.pop(k, None)
        return info
    except Exception:
        # Transient Supabase auth API failures (e.g., brief 403/5xx) should not
        # immediately eject an otherwise active session. Fall back to a recent
        # cached identity for a short grace window.
        cached_fallback = _AUTH_USER_CACHE.get(token)
        if cached_fallback and cached_fallback[1] and (now - cached_fallback[0]) < max(300.0, _AUTH_USER_CACHE_TTL * 10):
            return cached_fallback[1]
        return None


def _membership_row_to_dict(row) -> dict[str, Any]:
    return {
        "id": row[0],
        "workspace_id": row[1],
        "schema": row[2],
        "role": row[3],
        "roleLabel": _role_label(row[3]),
        "workspace": {"id": row[1], "name": row[4], "schema": row[2]},
    }


def _get_membership(cur, user_id: str, *, schema: str | None = None, workspace_id: str | None = None) -> dict[str, Any] | None:
    _ensure_auth_domain(cur)
    params: list[Any] = [user_id]
    where = "m.user_id=%s AND m.status='active'"
    if schema:
        where += " AND m.schema_name=%s"
        params.append(schema)
    if workspace_id:
        where += " AND m.workspace_id=%s"
        params.append(workspace_id)
    cur.execute(
        f"""
        SELECT m.id, m.workspace_id, m.schema_name, m.role, w.name
        FROM public.workspace_memberships m
        JOIN public.atmos_workspaces w ON w.id=m.workspace_id
        WHERE {where}
        ORDER BY m.created_at ASC
        LIMIT 1
        """,
        tuple(params),
    )
    row = cur.fetchone()
    return _membership_row_to_dict(row) if row else None


def _workspace_auth(cur, request: Request, *, capability: str = "data.read") -> tuple[str, dict[str, Any], dict[str, Any], JSONResponse | None]:
    user = _current_user(cur, request)
    if not user:
        return DEFAULT_SCHEMA, {}, {}, JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
    schema = _schema_from_request(request)
    token = _auth_token_from_request(request)
    if DEV_AUTH_BYPASS and not token:
        dev_membership = {
            "id": "dev-membership",
            "workspace_id": "dev-workspace",
            "schema": schema,
            "role": "owner",
            "roleLabel": _role_label("owner"),
            "workspace": {"id": "dev-workspace", "name": "Local Dev Workspace", "schema": schema},
        }
        return schema, user, dev_membership, None
    membership = _get_membership(cur, user["id"], schema=schema)
    if not membership:
        return schema, user, {}, JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
    if capability and not _role_allows(membership.get("role"), capability):
        return schema, user, membership, JSONResponse({"ok": False, "error": "Insufficient workspace permissions"}, status_code=403)
    return schema, user, membership, None


def _ensure_workspace_member(cur, schema: str, user: dict[str, Any], role: str) -> str:
    from psycopg2 import sql as pgsql

    _ensure_product_domain(cur, schema)
    member_id = "mem_" + str(user["id"])
    s = pgsql.Identifier(schema)
    cur.execute(
        pgsql.SQL(
            """
            INSERT INTO {s}.workspace (id, name)
            VALUES ('default', %s)
            ON CONFLICT (id) DO NOTHING
            """
        ).format(s=s),
        (schema.replace("_", " ").title(),),
    )
    cur.execute(
        pgsql.SQL(
            """
            INSERT INTO {s}.members (id, workspace_id, name, display_name, email, initials, role)
            VALUES (%s, 'default', %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
              name=EXCLUDED.name,
              display_name=EXCLUDED.display_name,
              email=EXCLUDED.email,
              role=EXCLUDED.role
            """
        ).format(s=s),
        (
            member_id,
            user.get("name") or user.get("email"),
            user.get("name") or user.get("email"),
            user.get("email"),
            _initials(user.get("name") or user.get("email") or "U"),
            _role_label(role),
        ),
    )
    return member_id


def _initials(name: str) -> str:
    parts = re.findall(r"[A-Za-z0-9]+", name or "")
    return "".join(p[0].upper() for p in parts[:2]) or "U"


# ── Live chat persistence ────────────────────────────────────────────
_CHAT_TABLES_READY = False
_DEFAULT_OPEN_CHANNEL_CACHE: set[str] = set()


def _ensure_chat_tables(cur):
    global _CHAT_TABLES_READY
    if _CHAT_TABLES_READY:
        return
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS public.chat_channels (
            id              TEXT PRIMARY KEY,
            workspace_id    TEXT NOT NULL REFERENCES public.atmos_workspaces(id) ON DELETE CASCADE,
            name            TEXT NOT NULL,
            kind            TEXT NOT NULL DEFAULT 'open',
            owner_id        TEXT,
            participant_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            purpose         TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """
    )
    cur.execute("CREATE INDEX IF NOT EXISTS idx_chat_channels_ws ON public.chat_channels(workspace_id)")
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS public.chat_messages (
            id              TEXT PRIMARY KEY,
            channel_id      TEXT NOT NULL REFERENCES public.chat_channels(id) ON DELETE CASCADE,
            workspace_id    TEXT NOT NULL,
            user_id         TEXT NOT NULL,
            user_name       TEXT,
            user_email      TEXT,
            text            TEXT NOT NULL,
            parent_id       TEXT,
            reactions       JSONB NOT NULL DEFAULT '{}'::jsonb,
            pinned          BOOLEAN NOT NULL DEFAULT false,
            deleted         BOOLEAN NOT NULL DEFAULT false,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """
    )
    cur.execute("CREATE INDEX IF NOT EXISTS idx_chat_messages_channel ON public.chat_messages(channel_id, created_at)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_chat_messages_updated ON public.chat_messages(channel_id, updated_at)")
    _CHAT_TABLES_READY = True


def _ensure_default_open_channel(cur, workspace_id: str) -> str:
    ch_id = "ch_open_" + workspace_id
    if workspace_id in _DEFAULT_OPEN_CHANNEL_CACHE:
        return ch_id
    cur.execute(
        "SELECT id FROM public.chat_channels WHERE workspace_id=%s AND kind='open' ORDER BY created_at ASC LIMIT 1",
        (workspace_id,),
    )
    row = cur.fetchone()
    if row:
        _DEFAULT_OPEN_CHANNEL_CACHE.add(workspace_id)
        return row[0]
    cur.execute(
        """
        INSERT INTO public.chat_channels (id, workspace_id, name, kind, owner_id, participant_ids, purpose)
        VALUES (%s, %s, 'Open channel', 'open', NULL, '[]'::jsonb, 'Visible to everyone in this workspace.')
        ON CONFLICT (id) DO NOTHING
        """,
        (ch_id, workspace_id),
    )
    _DEFAULT_OPEN_CHANNEL_CACHE.add(workspace_id)
    return ch_id


def _channel_is_visible(kind: str, owner_id: str | None, participant_ids: list, user_id: str) -> bool:
    if (kind or "").lower() == "open":
        return True
    if owner_id and owner_id == user_id:
        return True
    return user_id in (participant_ids or [])


def _channel_row_to_dict(row) -> dict:
    return {
        "id": row[0],
        "name": row[1],
        "kind": row[2],
        "ownerId": row[3],
        "participantIds": list(row[4] or []),
        "purpose": row[5] or "",
        "createdAt": row[6].isoformat() if row[6] else None,
        "messageCount": row[7] if len(row) > 7 else 0,
    }


def _message_row_to_dict(row) -> dict:
    created_at = row[9]
    updated_at = row[10]
    return {
        "id": row[0],
        "channelId": row[1],
        "userId": row[2],
        "userName": row[3] or "",
        "userEmail": row[4] or "",
        "text": row[5] or "",
        "parentId": row[6],
        "reactions": dict(row[7] or {}),
        "pinned": bool(row[8]),
        "ts": int(created_at.timestamp() * 1000) if created_at else 0,
        "updatedTs": int(updated_at.timestamp() * 1000) if updated_at else 0,
    }


def _ms_to_dt(ms: int):
    if not ms or ms <= 0:
        return None
    return datetime.fromtimestamp(int(ms) / 1000.0, tz=timezone.utc)


class ChatChannelCreateBody(BaseModel):
    name: str = ""
    participantIds: list[str] = []


class ChatPostBody(BaseModel):
    text: str = ""
    parentId: str | None = None


class ChatReactionBody(BaseModel):
    emoji: str = ""


class ChatParticipantBody(BaseModel):
    userId: str = ""


def _invite_code_hash(code: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9]", "", code or "").upper()
    return hmac.new(AUTH_SECRET.encode("utf-8"), clean.encode("ascii"), hashlib.sha256).hexdigest()


def _new_invite_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(8))


def _run_schema_template(cur, schema_name: str):
    if not SCHEMA_TEMPLATE_PATH.exists():
        raise RuntimeError(f"schema template not found: {SCHEMA_TEMPLATE_PATH}")
    raw = SCHEMA_TEMPLATE_PATH.read_text(encoding="utf-8")
    # Remove SQL comment-only lines for safer statement splitting.
    no_comments = "\n".join(
        line for line in raw.splitlines() if not line.strip().startswith("--")
    )
    templated = no_comments.replace("atmos_data", schema_name)
    for stmt in templated.split(";"):
        q = stmt.strip()
        if not q:
            continue
        cur.execute(q)


def _run_migrations(cur, schema_name: str):
    """Apply incremental schema migrations to an existing workspace schema.
    Each migration is idempotent — safe to run on every startup."""
    from psycopg2 import sql as pgsql

    # Some hosted Postgres setups enforce low default statement_timeout.
    # Lift it for migration statements so one-time schema upgrades can finish.
    # Use session-level timeout (not SET LOCAL) because we commit between steps.
    try:
        cur.execute("SET statement_timeout = 0")
        cur.execute("SET lock_timeout = '20s'")
    except Exception:
        pass

    safe_schema = "".join(ch if ch.isalnum() else "_" for ch in schema_name)

    # Migration 1: add embedding vector column (requires pgvector; skip if not installed)
    try:
        cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
        cur.connection.commit()
    except Exception as ext_err:
        log.warning(f"[migration] pgvector extension not available, skipping embedding column: {ext_err}")
        cur.connection.rollback()
    else:
        cur.execute(
            """
            SELECT column_name FROM information_schema.columns
            WHERE table_schema=%s AND table_name='signals' AND column_name='embedding'
            """,
            (schema_name,),
        )
        if not cur.fetchone():
            log.info(f"[migration] Adding embedding column to {schema_name}.signals")
            try:
                cur.execute(
                    pgsql.SQL("ALTER TABLE {s}.signals ADD COLUMN IF NOT EXISTS embedding vector(1024)")
                    .format(s=pgsql.Identifier(schema_name))
                )
                index_name = f"idx_signals_embedding_{safe_schema}"
                cur.execute(
                    pgsql.SQL(
                        "CREATE INDEX IF NOT EXISTS {idx} "
                        "ON {schema}.signals USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)"
                    ).format(idx=pgsql.Identifier(index_name), schema=pgsql.Identifier(schema_name))
                )
                log.info(f"[migration] embedding column + ivfflat index added to {schema_name}.signals")
            except Exception as col_err:
                log.warning(f"[migration] Could not add embedding column to {schema_name}.signals: {col_err}")
                cur.connection.rollback()

    # Migration 2: NON-partial unique (product_id, content_hash) — required for
    # INSERT ... ON CONFLICT (PostgreSQL does not infer partial unique indexes).
    uq = f"uq_{safe_schema}_signals_product_content"
    try:
        s = pgsql.Identifier(schema_name)
        ix = pgsql.Identifier(uq)
        cur.execute(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = %s AND indexname = %s",
            (schema_name, uq),
        )
        idrow = cur.fetchone()
        need_create = idrow is None
        if idrow and idrow[0] and " where " in (idrow[0] or "").lower():
            log.info(f"[migration] Replacing partial unique index {uq} with full index (ON CONFLICT support)")
            cur.execute(pgsql.SQL("DROP INDEX IF EXISTS {sch}.{ix}").format(sch=s, ix=ix))
            need_create = True

        if need_create:
            cur.execute(
                pgsql.SQL(
                    """
                    DELETE FROM {s}.signals AS a
                    USING {s}.signals AS b
                    WHERE a.id > b.id
                      AND a.product_id = b.product_id
                      AND a.content_hash = b.content_hash
                      AND a.content_hash IS NOT NULL
                      AND btrim(a.content_hash::text) <> ''
                    """
                ).format(s=s)
            )
            n_dup = cur.rowcount or 0
            if n_dup:
                log.info(
                    f"[migration] removed {n_dup} duplicate signal row(s) in {schema_name}.signals "
                    f"(kept lowest id per product_id+content_hash)"
                )

            cur.execute(
                pgsql.SQL(
                    "CREATE UNIQUE INDEX IF NOT EXISTS {ix} ON {s}.signals (product_id, content_hash)"
                ).format(ix=ix, s=s)
            )
            log.info(
                f"[migration] unique index on (product_id, content_hash) for {schema_name}.signals"
            )
        cur.connection.commit()
    except Exception as uq_err:
        log.warning(f"[migration] unique index for signal dedup skipped/failed: {uq_err}")
        cur.connection.rollback()

    # Migration 3: DLT/integration sync bookkeeping used by Integration Detail.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.integration_sync_runs (
                    id                TEXT PRIMARY KEY,
                    integration_slug  TEXT NOT NULL REFERENCES {s}.integrations(slug) ON DELETE CASCADE,
                    status            TEXT NOT NULL DEFAULT 'queued',
                    mode              TEXT DEFAULT 'manual',
                    dry_run           BOOLEAN DEFAULT false,
                    rows_loaded       INT DEFAULT 0,
                    rows_mapped       INT DEFAULT 0,
                    error             TEXT,
                    logs              JSONB DEFAULT '[]'::jsonb,
                    load_info         JSONB DEFAULT '{{}}'::jsonb,
                    started_at        TIMESTAMPTZ DEFAULT now(),
                    ended_at          TIMESTAMPTZ
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("ALTER TABLE {s}.integrations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()").format(s=s)
        )
        cur.connection.commit()
    except Exception as int_err:
        log.warning(f"[migration] integration sync tables skipped/failed: {int_err}")
        cur.connection.rollback()

    # Migration 4: phase-3 ingest lineage + fact/entity persistence.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.signal_lineage (
                    id                  BIGSERIAL PRIMARY KEY,
                    product_id          TEXT NOT NULL REFERENCES {s}.products(id) ON DELETE CASCADE,
                    signal_id           BIGINT REFERENCES {s}.signals(id) ON DELETE SET NULL,
                    canonical_signal_id BIGINT REFERENCES {s}.signals(id) ON DELETE SET NULL,
                    content_hash        TEXT,
                    decision            TEXT NOT NULL, -- novel | duplicate
                    decision_stage      TEXT NOT NULL, -- dedup_sha | dedup_minhash | dedup_semantic | novel
                    reason              TEXT,
                    bloom_hit           BOOLEAN DEFAULT false,
                    minhash_score       NUMERIC(6,4),
                    semantic_score      NUMERIC(6,4),
                    minhash_signature   TEXT,
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.atomic_facts (
                    id                  BIGSERIAL PRIMARY KEY,
                    product_id          TEXT NOT NULL REFERENCES {s}.products(id) ON DELETE CASCADE,
                    signal_id           BIGINT NOT NULL REFERENCES {s}.signals(id) ON DELETE CASCADE,
                    subject             TEXT NOT NULL,
                    predicate           TEXT NOT NULL,
                    object              TEXT NOT NULL,
                    confidence          NUMERIC(6,4) DEFAULT 0.5,
                    evidence_text       TEXT,
                    source_model        TEXT,
                    validity_start      TIMESTAMPTZ DEFAULT now(),
                    validity_end        TIMESTAMPTZ,
                    invalidated_by_fact_id BIGINT REFERENCES {s}.atomic_facts(id) ON DELETE SET NULL,
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.resolved_entities (
                    id                  BIGSERIAL PRIMARY KEY,
                    product_id          TEXT NOT NULL REFERENCES {s}.products(id) ON DELETE CASCADE,
                    entity_key          TEXT NOT NULL,
                    entity_type         TEXT NOT NULL,
                    canonical_name      TEXT NOT NULL,
                    aliases             JSONB DEFAULT '[]'::jsonb,
                    match_confidence    NUMERIC(6,4) DEFAULT 0.5,
                    source_method       TEXT,
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now(),
                    updated_at          TIMESTAMPTZ DEFAULT now(),
                    UNIQUE (product_id, entity_key)
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.signal_entities (
                    id                  BIGSERIAL PRIMARY KEY,
                    signal_id           BIGINT NOT NULL REFERENCES {s}.signals(id) ON DELETE CASCADE,
                    entity_id           BIGINT NOT NULL REFERENCES {s}.resolved_entities(id) ON DELETE CASCADE,
                    role                TEXT DEFAULT 'mentioned',
                    confidence          NUMERIC(6,4) DEFAULT 0.5,
                    created_at          TIMESTAMPTZ DEFAULT now(),
                    UNIQUE (signal_id, entity_id, role)
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.signal_lineage(product_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_signal_lineage_prod"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.atomic_facts(signal_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_atomic_facts_signal"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.resolved_entities(product_id, entity_type)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_resolved_entities_prod_type"), s=s)
        )
        cur.connection.commit()
    except Exception as phase3_err:
        log.warning(f"[migration] phase-3 ingest tables skipped/failed: {phase3_err}")
        cur.connection.rollback()

    # Migration 5: phase-4 evidence provenance (vector+graph traceability).
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.evidence_provenance (
                    id                  BIGSERIAL PRIMARY KEY,
                    product_id          TEXT NOT NULL REFERENCES {s}.products(id) ON DELETE CASCADE,
                    signal_id           BIGINT REFERENCES {s}.signals(id) ON DELETE SET NULL,
                    content_hash        TEXT,
                    vector_backend      TEXT, -- qdrant
                    vector_collection   TEXT,
                    vector_point_id     TEXT,
                    vector_embed_model  TEXT,
                    graph_backend       TEXT, -- memgraph
                    graph_signal_key    TEXT,
                    graph_fact_keys     JSONB DEFAULT '[]'::jsonb,
                    graph_entity_keys   JSONB DEFAULT '[]'::jsonb,
                    temporal_window     JSONB DEFAULT '{{}}'::jsonb,
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.evidence_provenance(product_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_evidence_prov_prod"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.evidence_provenance(signal_id)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_evidence_prov_signal"), s=s)
        )
        cur.connection.commit()
    except Exception as phase4_err:
        log.warning(f"[migration] phase-4 evidence provenance table skipped/failed: {phase4_err}")
        cur.connection.rollback()

    # Migration 6: phase-7 causal/change-point/correlation artifacts.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase7_change_points (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    metric_id           BIGINT REFERENCES {s}.metric_definitions(id) ON DELETE CASCADE,
                    detector            TEXT NOT NULL,
                    detected_on         DATE,
                    score               NUMERIC(12,6),
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase7_causal_runs (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    metric_id           BIGINT REFERENCES {s}.metric_definitions(id) ON DELETE CASCADE,
                    method              TEXT NOT NULL,
                    status              TEXT NOT NULL DEFAULT 'ok',
                    estimate            NUMERIC(18,6),
                    ci_low              NUMERIC(18,6),
                    ci_high             NUMERIC(18,6),
                    p_value             NUMERIC(18,6),
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase7_correlation_tags (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    signal_id           BIGINT REFERENCES {s}.signals(id) ON DELETE CASCADE,
                    launch_id           TEXT REFERENCES {s}.launches(id) ON DELETE SET NULL,
                    tag_type            TEXT NOT NULL, -- launch|deploy|flag
                    lag_hours           NUMERIC(12,4),
                    confidence          NUMERIC(8,6),
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase7_change_points(initiative_id, metric_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p7_cp"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase7_causal_runs(initiative_id, metric_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p7_causal"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase7_correlation_tags(initiative_id, signal_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p7_corr"), s=s)
        )
        cur.connection.commit()
    except Exception as phase7_err:
        log.warning(f"[migration] phase-7 tables skipped/failed: {phase7_err}")
        cur.connection.rollback()

    # Migration 7: phase-8 orchestration/lake/feature-store artifacts.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase8_lineage_snapshots (
                    id                  BIGSERIAL PRIMARY KEY,
                    snapshot_id         TEXT NOT NULL UNIQUE,
                    workspace_id        TEXT,
                    local_path          TEXT,
                    s3_bucket           TEXT,
                    s3_key              TEXT,
                    payload             JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase8_feature_rows (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    feature_ts          TIMESTAMPTZ DEFAULT now(),
                    feature_payload     JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase8_budget_checks (
                    id                  BIGSERIAL PRIMARY KEY,
                    llm_spend_usd       NUMERIC(16,4),
                    llm_cap_usd         NUMERIC(16,4),
                    scrape_spend_usd    NUMERIC(16,4),
                    scrape_cap_usd      NUMERIC(16,4),
                    alerts              JSONB DEFAULT '[]'::jsonb,
                    within_budget       BOOLEAN DEFAULT true,
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase8_observability_metrics (
                    id                  BIGSERIAL PRIMARY KEY,
                    metric_key          TEXT NOT NULL,
                    metric_value        NUMERIC(20,6),
                    labels              JSONB DEFAULT '{{}}'::jsonb,
                    recorded_at         TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase8_lineage_snapshots(created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p8_snap"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase8_feature_rows(initiative_id, created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p8_feat"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase8_budget_checks(created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p8_budget"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase8_observability_metrics(metric_key, recorded_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p8_obs"), s=s)
        )
        cur.connection.commit()
    except Exception as phase8_err:
        log.warning(f"[migration] phase-8 tables skipped/failed: {phase8_err}")
        cur.connection.rollback()

    # Migration 8: phase-9 hardening + acceptance artifacts.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase9_replay_runs (
                    id                  BIGSERIAL PRIMARY KEY,
                    run_id              TEXT NOT NULL UNIQUE,
                    product_id          TEXT REFERENCES {s}.products(id) ON DELETE SET NULL,
                    requested_signals   INT NOT NULL,
                    processed_signals   INT NOT NULL,
                    duplicates          INT NOT NULL DEFAULT 0,
                    p95_latency_ms      NUMERIC(16,4),
                    metadata            JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase9_acceptance_reports (
                    id                  BIGSERIAL PRIMARY KEY,
                    replay_run_id       BIGINT REFERENCES {s}.phase9_replay_runs(id) ON DELETE SET NULL,
                    acceptance          JSONB DEFAULT '{{}}'::jsonb,
                    compliance          JSONB DEFAULT '{{}}'::jsonb,
                    production_gate     JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase9_replay_runs(created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p9_replay"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.phase9_acceptance_reports(created_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_p9_accept"), s=s)
        )
        cur.connection.commit()
    except Exception as phase9_err:
        log.warning(f"[migration] phase-9 tables skipped/failed: {phase9_err}")
        cur.connection.rollback()

    # Migration 9: phase-10..14 artifacts.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase10_decision_scores (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    solution_id         BIGINT REFERENCES {s}.solutions(id) ON DELETE CASCADE,
                    score_payload       JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase11_explainability_runs (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    trace_payload       JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase12_causal_scores (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    score_payload       JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase13_act_outputs (
                    id                  BIGSERIAL PRIMARY KEY,
                    initiative_id       BIGINT REFERENCES {s}.initiatives(id) ON DELETE CASCADE,
                    output_payload      JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.phase14_optimizer_runs (
                    id                  BIGSERIAL PRIMARY KEY,
                    mode                TEXT,
                    decision_payload    JSONB DEFAULT '{{}}'::jsonb,
                    created_at          TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.connection.commit()
    except Exception as phase10_14_err:
        log.warning(f"[migration] phase-10..14 tables skipped/failed: {phase10_14_err}")
        cur.connection.rollback()

    # Migration 10: stage-4 enrichment progress ledger to avoid repeat full re-backfills.
    try:
        s = pgsql.Identifier(schema_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {s}.stage4_signal_enrichment (
                    signal_id          BIGINT PRIMARY KEY REFERENCES {s}.signals(id) ON DELETE CASCADE,
                    product_id         TEXT NOT NULL REFERENCES {s}.products(id) ON DELETE CASCADE,
                    status             TEXT NOT NULL DEFAULT 'ok',
                    track              TEXT,
                    accepted_count     INT DEFAULT 0,
                    review_count       INT DEFAULT 0,
                    rejected_count     INT DEFAULT 0,
                    violation_count    INT DEFAULT 0,
                    facts_inserted     INT DEFAULT 0,
                    error              TEXT,
                    metadata           JSONB DEFAULT '{{}}'::jsonb,
                    last_run_at        TIMESTAMPTZ DEFAULT now(),
                    created_at         TIMESTAMPTZ DEFAULT now(),
                    updated_at         TIMESTAMPTZ DEFAULT now()
                )
                """
            ).format(s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.stage4_signal_enrichment(product_id, last_run_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_s4_enrich_prod_run"), s=s)
        )
        cur.execute(
            pgsql.SQL("CREATE INDEX IF NOT EXISTS {ix} ON {s}.stage4_signal_enrichment(status, updated_at DESC)")
            .format(ix=pgsql.Identifier(f"idx_{safe_schema}_s4_enrich_status"), s=s)
        )
        cur.connection.commit()
    except Exception as stage4_prog_err:
        log.warning(f"[migration] stage-4 enrichment ledger skipped/failed: {stage4_prog_err}")
        cur.connection.rollback()


def _ensure_product_domain(cur, schema_name: str):
    global _MIGRATIONS_APPLIED_SCHEMAS
    from psycopg2 import sql
    # If key table from comprehensive schema exists, run lightweight migrations only.
    cur.execute("SELECT to_regclass(%s)", (f"{schema_name}.graph_views",))
    exists = cur.fetchone()[0] is not None
    if exists:
        # Incremental migrations — run once per process to avoid request-path
        # migration retries during normal polling traffic.
        if schema_name not in _MIGRATIONS_APPLIED_SCHEMAS:
            _run_migrations(cur, schema_name)
            _MIGRATIONS_APPLIED_SCHEMAS.add(schema_name)
        return

    # Self-heal older bootstrap schemas where scrapes.id was BIGSERIAL
    # but new comprehensive schema expects TEXT ids.
    cur.execute(
        """
        SELECT data_type
        FROM information_schema.columns
        WHERE table_schema=%s AND table_name='scrapes' AND column_name='id'
        """,
        (schema_name,),
    )
    row = cur.fetchone()
    if row and row[0] != "text":
        cur.execute(sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE").format(sql.Identifier(schema_name)))
        cur.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema_name)))

    _run_schema_template(cur, schema_name)
    _run_migrations(cur, schema_name)
    _MIGRATIONS_APPLIED_SCHEMAS.add(schema_name)


class CreateProductBody(BaseModel):
    name: str = Field(min_length=1)
    color: str = "#3A4CCC"
    description: str | None = None
    url: str | None = None
    keywords: list[str] = Field(default_factory=list)
    stores: list[str] = Field(default_factory=list)


class CreateWorkspaceBody(BaseModel):
    name: str = Field(min_length=1)


class AuthSignupBody(BaseModel):
    name: str = ""
    email: str = Field(min_length=3)
    password: str = Field(min_length=6)


class AuthLoginBody(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


class AuthRefreshBody(BaseModel):
    refresh_token: str = Field(min_length=8)


class InviteCodeBody(BaseModel):
    role: str = "viewer"
    expires_in_days: int = 7
    max_uses: int = 25


class JoinRequestBody(BaseModel):
    code: str = Field(min_length=8, max_length=16)


class JoinDecisionBody(BaseModel):
    role: str | None = None


class CreateScrapeBody(BaseModel):
    # Scope
    product_id: str
    initiative_id: str | None = None
    search_query: str = ""
    keywords: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    language: str = "English"
    region: str = "Global"
    date_range: str = "Last 30 days"
    incremental: bool = True
    # Sources
    free_sources: list[str] = Field(default_factory=list)
    paid_sources: list[str] = Field(default_factory=list)
    captcha_allowed_domains: list[str] = Field(default_factory=list)
    captcha_blocked_domains: list[str] = Field(default_factory=list)
    preflight_urls: list[str] = Field(default_factory=list)
    # De-dup
    dedup_exclude_seen: bool = True
    dedup_refetch_edited: bool = False
    # Schedule
    schedule_mode: str = "Run once, now"      # "Run once, now" | "Schedule once for later" | "Recurring — daily" | etc.
    run_at: str = "09:00"                     # HH:MM
    timezone: str = "America/New_York"
    cron_expr: str = "0 9 * * 1"
    notify_email: bool = True
    notify_slack: bool = False
    notify_webhook: bool = False
    # Scrape tuning (max_pages: int = cap per URL; str "all" = follow next-page until exhausted)
    intensity: str = "low"
    max_pages: int | str = 12
    use_official_apis: bool = False
    pagination_enabled: bool = True


class IngestSignalBody(BaseModel):
    product_id: str = Field(min_length=1)
    scrape_id: str | None = None
    source: str = Field(min_length=1, default="external")
    source_id: str | None = None
    author: str | None = None
    customer: str | None = None
    customer_email: str | None = None
    company: str | None = None
    url: str | None = None
    title: str | None = None
    content: str = Field(min_length=1)
    lang: str | None = None
    sentiment: str | None = None
    sentiment_score: float | None = None
    polarity: str | None = None
    engagement: int | None = 0
    internal: bool = False
    metadata: dict[str, Any] = Field(default_factory=dict)


class Phase7CorrelationBody(BaseModel):
    initiative_id: str
    window_hours: int = 48


class Phase7MeasureRunBody(BaseModel):
    initiative_id: str
    metric_id: int
    method: str = "auto"  # auto|tfcausalimpact|econml|causalml|dowhy|pysyncon|scpi


class Phase8SnapshotBody(BaseModel):
    product_id: str | None = None
    include_counts: bool = True
    upload_s3: bool = True


class Phase8FeatureMaterializeBody(BaseModel):
    product_id: str | None = None
    initiative_id: str | None = None


class Phase9ReplayBody(BaseModel):
    product_id: str
    signals: int = 1000
    include_duplicates_ratio: float = 0.15


class Phase9AcceptanceBody(BaseModel):
    replay_run_id: int
    bug_gate_passed: bool = True


class Phase10ScoreBody(BaseModel):
    initiative_id: str


class Phase11TraceBody(BaseModel):
    initiative_id: str
    node_limit: int = 250


class Phase12RealtimeBody(BaseModel):
    initiative_id: str
    correlation_confidence: float = 0.0
    change_score: float = 0.0
    evidence_strength: float = 0.0


class Phase13ActBody(BaseModel):
    initiative_id: str
    summary: str = ""


class Phase14OptimizeBody(BaseModel):
    days_live: int = 0
    replay_events: int = 0


class Phase5ReclusterBody(BaseModel):
    product_id: str | None = None
    lookback_days: int | None = None
    min_signals: int | None = None


class Phase5CleanupTitlesBody(BaseModel):
    product_id: str | None = None
    limit: int = 500


class Phase5PruneNoiseBody(BaseModel):
    product_id: str | None = None
    limit: int = 1000
    archive_zero_signal: bool = True


class CaptchaCheckBody(BaseModel):
    search_query: str = ""
    keywords: list[str] = Field(default_factory=list)
    public_sources: list[str] = Field(default_factory=list)


class ChatAgentMessage(BaseModel):
    role: str
    content: str


class ChatAgentBody(BaseModel):
    message: str = Field(min_length=1)
    scrape_ids: list[str] = Field(default_factory=list)
    history: list[ChatAgentMessage] = Field(default_factory=list)
    model: str = ""


class LiveChatSummaryBody(BaseModel):
    channel_name: str = ""
    transcript: str = Field(min_length=1)
    estimated_tokens: int = 0
    model: str = "mistral-small-2603"


class DraftReportBody(BaseModel):
    message: str = Field(min_length=1)
    scrape_ids: list[str] = Field(default_factory=list)
    history: list[ChatAgentMessage] = Field(default_factory=list)
    model: str = ""


class IntegrationConnectBody(BaseModel):
    account_ref: str = ""
    base_url: str = ""
    api_endpoint: str = ""
    email: str = ""
    api_token: str = ""
    api_key: str = ""
    initial_sync_window: str = "30d"
    sync_frequency: str = "15m"


class IntegrationSettingsBody(BaseModel):
    sync_frequency: str | None = None
    paused: bool | None = None
    retention_policy: str | None = None
    dedupe: bool | None = None
    auto_promote: bool | None = None
    ai_classifier: bool | None = None
    redact_pii: bool | None = None


class IntegrationResourcePatch(BaseModel):
    external_id: str
    sync_enabled: bool = True


class IntegrationResourcesBody(BaseModel):
    resources: list[IntegrationResourcePatch] = Field(default_factory=list)


class IntegrationProductsBody(BaseModel):
    product_ids: list[str] = Field(default_factory=list)


class FieldMappingItem(BaseModel):
    source_path: str
    target_path: str


class FieldMappingsBody(BaseModel):
    mappings: list[FieldMappingItem] = Field(default_factory=list)


class IntegrationSyncBody(BaseModel):
    dry_run: bool = False
    limit: int = 1000
    mode: str = "manual"


ALLOWED_CHAT_MODELS = {
    "mistral-small-2603",
    "mistral-large-2512",
    "mistral-medium-2508",
    "mistral-small-2506",
    "magistral-medium-2509",
    "magistral-small-2509",
    "ministral-14b-2512",
    "ministral-8b-2512",
    "ministral-3b-2512",
    "devstral-2512",
    "codestral-2508",
}


def _resolve_chat_model(requested: str | None) -> str:
    requested = (requested or "").strip()
    if requested in ALLOWED_CHAT_MODELS:
        return requested
    return "mistral-small-2603"


def _get_brain_providers() -> BrainProviders:
    global _BRAIN_PROVIDERS
    if _BRAIN_PROVIDERS is None:
        cfg = load_brain_providers_config()
        _BRAIN_PROVIDERS = BrainProviders(cfg)
    return _BRAIN_PROVIDERS


def _get_phase3_pipeline() -> Phase3IngestPipeline:
    global _PHASE3_PIPELINE
    if _PHASE3_PIPELINE is None:
        _PHASE3_PIPELINE = Phase3IngestPipeline(_get_brain_providers())
    return _PHASE3_PIPELINE


def _get_phase4_runtime() -> Phase4Runtime | None:
    global _PHASE4_RUNTIME
    if _PHASE4_RUNTIME is None:
        cfg = load_phase4_config()
        if not cfg.enabled:
            return None
        _PHASE4_RUNTIME = Phase4Runtime(_get_brain_providers(), cfg)
    return _PHASE4_RUNTIME


def _get_phase5_runtime() -> Phase5Runtime | None:
    global _PHASE5_RUNTIME
    if _PHASE5_RUNTIME is None:
        cfg = load_phase5_config()
        if not cfg.enabled:
            return None
        _PHASE5_RUNTIME = Phase5Runtime(cfg)
    return _PHASE5_RUNTIME


def _get_phase6_runtime() -> Phase6Runtime | None:
    global _PHASE6_RUNTIME
    if _PHASE6_RUNTIME is None:
        cfg = load_phase6_config()
        if not cfg.enabled:
            return None
        _PHASE6_RUNTIME = Phase6Runtime(_get_brain_providers(), cfg)
    return _PHASE6_RUNTIME


def _get_phase7_runtime() -> Phase7Runtime | None:
    global _PHASE7_RUNTIME
    if _PHASE7_RUNTIME is None:
        cfg = load_phase7_config()
        if not cfg.enabled:
            return None
        _PHASE7_RUNTIME = Phase7Runtime(cfg)
    return _PHASE7_RUNTIME


def _get_phase8_runtime() -> Phase8Runtime | None:
    global _PHASE8_RUNTIME
    if _PHASE8_RUNTIME is None:
        cfg = load_phase8_config()
        if not cfg.enabled:
            return None
        _PHASE8_RUNTIME = Phase8Runtime(cfg)
    return _PHASE8_RUNTIME


def _get_phase9_runtime() -> Phase9Runtime | None:
    global _PHASE9_RUNTIME
    if _PHASE9_RUNTIME is None:
        cfg = load_phase9_config()
        if not cfg.enabled:
            return None
        _PHASE9_RUNTIME = Phase9Runtime(cfg)
    return _PHASE9_RUNTIME


def _get_phase10_runtime() -> Phase10Runtime | None:
    global _PHASE10_RUNTIME
    if _PHASE10_RUNTIME is None:
        cfg = load_phase10_config()
        if not cfg.enabled:
            return None
        _PHASE10_RUNTIME = Phase10Runtime(cfg)
    return _PHASE10_RUNTIME


def _get_phase11_runtime() -> Phase11Runtime | None:
    global _PHASE11_RUNTIME
    if _PHASE11_RUNTIME is None:
        cfg = load_phase11_config()
        if not cfg.enabled:
            return None
        _PHASE11_RUNTIME = Phase11Runtime(cfg)
    return _PHASE11_RUNTIME


def _get_phase12_runtime() -> Phase12Runtime | None:
    global _PHASE12_RUNTIME
    if _PHASE12_RUNTIME is None:
        cfg = load_phase12_config()
        if not cfg.enabled:
            return None
        _PHASE12_RUNTIME = Phase12Runtime(cfg)
    return _PHASE12_RUNTIME


def _get_phase13_runtime() -> Phase13Runtime | None:
    global _PHASE13_RUNTIME
    if _PHASE13_RUNTIME is None:
        cfg = load_phase13_config()
        if not cfg.enabled:
            return None
        _PHASE13_RUNTIME = Phase13Runtime(_get_brain_providers(), cfg)
    return _PHASE13_RUNTIME


def _get_phase14_runtime() -> Phase14Runtime | None:
    global _PHASE14_RUNTIME
    if _PHASE14_RUNTIME is None:
        cfg = load_phase14_config()
        if not cfg.enabled:
            return None
        _PHASE14_RUNTIME = Phase14Runtime(cfg)
    return _PHASE14_RUNTIME


if _HAS_SCHEDULER:
    _scheduler = AsyncIOScheduler(timezone="UTC")
else:
    _scheduler = None

_INTEGRATION_SYNC_EXECUTOR = None

# At most this many automatic syncs start per scheduler wake (avoids stampedes).
_MAX_AUTO_SYNCS_PER_TICK = 2


def _get_integration_sync_executor():
    """Thread pool for integration sync jobs (manual + scheduled) so HTTP workers are not blocked."""
    global _INTEGRATION_SYNC_EXECUTOR
    if _INTEGRATION_SYNC_EXECUTOR is None:
        import concurrent.futures

        _INTEGRATION_SYNC_EXECUTOR = concurrent.futures.ThreadPoolExecutor(
            max_workers=4, thread_name_prefix="int_sync"
        )
    return _INTEGRATION_SYNC_EXECUTOR


def _normalize_sync_frequency(freq: str | None) -> str:
    """Minimum automatic interval is 5m; legacy 1m maps to 5m."""
    if not freq:
        return "15m"
    key = str(freq).strip().lower().replace(" ", "")
    if key in ("1m", "1min"):
        return "5m"
    return str(freq).strip() or "15m"


def _sync_frequency_to_seconds(freq: str) -> int | None:
    """Map UI sync_frequency to seconds. None = manual / off. Minimum interval 5m."""
    if not freq:
        return None
    key = _normalize_sync_frequency(freq).lower().replace(" ", "")
    mapping = {
        "5m": 300,
        "15m": 900,
        "1h": 3600,
        "6h": 21600,
        "24h": 86400,
    }
    if key in ("manual", "off", "none", "disabled"):
        return None
    return mapping.get(key)


def _iter_workspace_schemas(cur) -> list[str]:
    """Schema names that may host integrations (from workspace registry)."""
    schemas: list[str] = []
    try:
        cur.execute("SELECT schema_name FROM public.atmos_workspaces ORDER BY created_at ASC NULLS LAST")
        for (sn,) in cur.fetchall():
            if sn and str(sn).strip() and str(sn) not in schemas:
                schemas.append(str(sn).strip())
    except Exception:
        pass
    if not schemas:
        schemas = [DEFAULT_SCHEMA]
    return schemas


def _launch_integration_sync(
    schema: str,
    slug: str,
    *,
    dry_run: bool = False,
    limit: int = 1000,
    mode: str = "manual",
) -> str | None:
    """Insert a queued sync run and execute it on the integration thread pool. Returns run_id or None."""
    if not SUPABASE_DB_URL:
        return None
    from psycopg2 import sql as pgsql

    run_id = "isr" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")[:20]
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.integration_sync_runs
                            (id, integration_slug, status, mode, dry_run, logs)
                        VALUES (%s, %s, 'queued', %s, %s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        run_id,
                        slug,
                        mode,
                        dry_run,
                        json.dumps(
                            [{"ts": datetime.now(timezone.utc).isoformat(), "level": "INFO", "message": "Sync queued"}]
                        ),
                    ),
                )
                conn.commit()
    except Exception as e:
        log.warning("integration sync enqueue failed %s/%s: %s", schema, slug, e)
        return None
    _get_integration_sync_executor().submit(_run_integration_sync, schema, slug, run_id, dry_run, limit)
    return run_id


def _run_integration_scheduler_tick() -> None:
    """Start due integration syncs (capped per tick to avoid stampedes)."""
    if not SUPABASE_DB_URL:
        return
    now = datetime.now(timezone.utc)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                try:
                    _ensure_workspace_registry(cur)
                except Exception:
                    pass
                schemas = _iter_workspace_schemas(cur)
                conn.commit()
    except Exception as e:
        log.warning("integration scheduler: could not list workspaces: %s", e)
        schemas = [DEFAULT_SCHEMA]

    from psycopg2 import sql as pgsql

    candidates: list[tuple[str, str, str]] = []  # (schema, slug, frequency_label)
    for schema in schemas:
        try:
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    _ensure_integration_domain(cur, schema)
                    s = pgsql.Identifier(schema)
                    cur.execute(
                        pgsql.SQL(
                            "SELECT slug, last_synced_at, config FROM {sch}.integrations WHERE connected IS TRUE"
                        ).format(sch=s)
                    )
                    rows = cur.fetchall()
                    last_run_end: dict[str, Any] = {}
                    if rows:
                        slugs = [r[0] for r in rows]
                        cur.execute(
                            pgsql.SQL(
                                """
                                SELECT integration_slug, MAX(ended_at) AS mx
                                FROM {sch}.integration_sync_runs
                                WHERE integration_slug = ANY(%s) AND ended_at IS NOT NULL
                                GROUP BY integration_slug
                                """
                            ).format(sch=s),
                            (slugs,),
                        )
                        last_run_end = {r[0]: r[1] for r in cur.fetchall() if r[0] is not None}
                    for slug, last_synced_at, config in rows:
                        if not _integration_by_slug(slug):
                            continue
                        cfg = _safe_json(config, {}) if config is not None else {}
                        if cfg.get("paused"):
                            continue
                        freq = _normalize_sync_frequency((cfg.get("sync_frequency") or "15m").strip())
                        sec = _sync_frequency_to_seconds(freq)
                        if sec is None:
                            continue
                        cur.execute(
                            pgsql.SQL(
                                """
                                SELECT 1 FROM {sch}.integration_sync_runs
                                WHERE integration_slug=%s AND status IN ('queued','running')
                                LIMIT 1
                                """
                            ).format(sch=s),
                            (slug,),
                        )
                        if cur.fetchone():
                            continue
                        lt_candidates: list[Any] = []
                        if last_synced_at is not None:
                            lt0 = last_synced_at
                            if getattr(lt0, "tzinfo", None) is None:
                                lt0 = lt0.replace(tzinfo=timezone.utc)
                            lt_candidates.append(lt0)
                        le = last_run_end.get(slug)
                        if le is not None:
                            if getattr(le, "tzinfo", None) is None:
                                le = le.replace(tzinfo=timezone.utc)
                            lt_candidates.append(le)
                        if not lt_candidates:
                            due = True
                        else:
                            lt = max(lt_candidates)
                            due = lt + timedelta(seconds=sec) <= now
                        if due:
                            candidates.append((schema, slug, freq))
                    conn.commit()
        except Exception:
            log.exception("integration scheduler tick failed for schema %s", schema)

    candidates.sort(key=lambda x: (x[0], x[1]))
    for schema, slug, freq_used in candidates[:_MAX_AUTO_SYNCS_PER_TICK]:
        log.info("integration auto-sync: starting %s / %s (frequency=%s)", schema, slug, freq_used)
        _launch_integration_sync(schema, slug, dry_run=False, limit=1000, mode="scheduled")


async def _integration_scheduler_job() -> None:
    await asyncio.to_thread(_run_integration_scheduler_tick)


def _run_phase5_nightly_tick() -> None:
    """Nightly canonical re-cluster + promotion pass across workspaces/products."""
    if not SUPABASE_DB_URL:
        return
    phase5 = _get_phase5_runtime()
    if phase5 is None or not phase5.config.nightly_enabled:
        return
    try:
        from psycopg2 import sql as pgsql

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                try:
                    _ensure_workspace_registry(cur)
                except Exception:
                    pass
                schemas = _iter_workspace_schemas(cur)
                conn.commit()

        for schema in schemas:
            try:
                with _wd_conn() as conn:
                    with conn.cursor() as cur:
                        _ensure_product_domain(cur, schema)
                        cur.execute(
                            pgsql.SQL("SELECT id FROM {s}.products ORDER BY created_at DESC").format(
                                s=pgsql.Identifier(schema)
                            )
                        )
                        product_ids = [str(r[0]) for r in (cur.fetchall() or []) if r and r[0]]
                        for pid in product_ids:
                            out = phase5.nightly_recluster(
                                cur=cur,
                                schema=schema,
                                product_id=pid,
                            )
                            log.info(
                                "[phase5/nightly] %s %s -> mode=%s signals=%s clusters=%s promoted=%s",
                                schema,
                                pid,
                                out.get("mode"),
                                out.get("signals"),
                                out.get("clusters_updated"),
                                out.get("promoted_or_attached"),
                            )
                        conn.commit()
            except Exception as e:
                log.warning("[phase5/nightly] schema %s failed: %s", schema, e)
    except Exception as e:
        log.warning("[phase5/nightly] tick failed: %s", e)


async def _phase5_nightly_scheduler_job() -> None:
    await asyncio.to_thread(_run_phase5_nightly_tick)


def _run_phase8_snapshot_tick() -> None:
    if not SUPABASE_DB_URL:
        return
    phase8 = _get_phase8_runtime()
    if phase8 is None:
        return
    try:
        from psycopg2 import sql as pgsql

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                try:
                    _ensure_workspace_registry(cur)
                except Exception:
                    pass
                schemas = _iter_workspace_schemas(cur)
                conn.commit()

        for schema in schemas:
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    _ensure_product_domain(cur, schema)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.signals").format(s=pgsql.Identifier(schema)))
                    signals = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.atomic_facts").format(s=pgsql.Identifier(schema)))
                    facts = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.resolved_entities").format(s=pgsql.Identifier(schema)))
                    entities = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.initiatives").format(s=pgsql.Identifier(schema)))
                    initiatives = int((cur.fetchone() or [0])[0] or 0)
                    snap = phase8.build_lineage_snapshot(
                        schema=schema,
                        workspace_id=None,
                        stats={
                            "signals": signals,
                            "facts": facts,
                            "entities": entities,
                            "initiatives": initiatives,
                        },
                    )
                    local_path = phase8.write_local_snapshot(snap)
                    s3 = phase8.upload_snapshot_s3(snap)
                    iceberg = phase8.write_iceberg_snapshot(snap)
                    snap["iceberg"] = iceberg
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.phase8_lineage_snapshots
                                (snapshot_id, workspace_id, local_path, s3_bucket, s3_key, payload)
                            VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (
                            snap["snapshot_id"],
                            None,
                            local_path,
                            s3.get("bucket"),
                            s3.get("key"),
                            json.dumps(snap),
                        ),
                    )
                    conn.commit()
    except Exception as e:
        log.warning("[phase8/snapshot] tick failed: %s", e)


async def _phase8_snapshot_scheduler_job() -> None:
    await asyncio.to_thread(_run_phase8_snapshot_tick)


def _run_phase8_budget_tick() -> None:
    if not SUPABASE_DB_URL:
        return
    phase8 = _get_phase8_runtime()
    if phase8 is None:
        return
    try:
        from psycopg2 import sql as pgsql

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                try:
                    _ensure_workspace_registry(cur)
                except Exception:
                    pass
                schemas = _iter_workspace_schemas(cur)
                conn.commit()

        for schema in schemas:
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    _ensure_product_domain(cur, schema)
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT COALESCE(SUM(cost_cents),0)
                            FROM {s}.report_runs
                            WHERE created_at >= date_trunc('month', now())
                            """
                        ).format(s=pgsql.Identifier(schema))
                    )
                    report_cents = float((cur.fetchone() or [0])[0] or 0.0)
                    scrape_spend = report_cents / 100.0
                    llm_spend = 0.0  # Provider-level ledger is in-memory today; persisted ledger comes in Phase-9 hardening.
                    chk = phase8.budget_check(llm_spend_usd=llm_spend, scrape_spend_usd=scrape_spend)
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.phase8_budget_checks
                                (llm_spend_usd, llm_cap_usd, scrape_spend_usd, scrape_cap_usd, alerts, within_budget, metadata)
                            VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s::jsonb)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (
                            chk.get("llm_spend_usd"),
                            chk.get("llm_cap_usd"),
                            chk.get("scrape_spend_usd"),
                            chk.get("scrape_cap_usd"),
                            json.dumps(chk.get("alerts") or []),
                            bool(chk.get("within_budget")),
                            json.dumps({"checked_at": chk.get("checked_at")}),
                        ),
                    )
                    conn.commit()
    except Exception as e:
        log.warning("[phase8/budget] tick failed: %s", e)


async def _phase8_budget_scheduler_job() -> None:
    await asyncio.to_thread(_run_phase8_budget_tick)


@asynccontextmanager
async def _app_lifespan(app: FastAPI):
    global _INTEGRATION_SYNC_EXECUTOR
    if _scheduler:
        _scheduler.start()
        log.info("APScheduler started")
        if IntervalTrigger and SUPABASE_DB_URL:
            phase8_rt = _get_phase8_runtime()
            streaming_mode = (phase8_rt.config.streaming_mode if phase8_rt is not None else "inproc").strip().lower()
            if streaming_mode == "flink_kafka":
                log.info("Integration in-process scheduler disabled (PHASE8_STREAMING_MODE=flink_kafka)")
            else:
                _scheduler.add_job(
                    _integration_scheduler_job,
                    trigger=IntervalTrigger(seconds=60),
                    id="__atmos_integration_sync_tick",
                    replace_existing=True,
                    max_instances=1,
                    coalesce=True,
                    misfire_grace_time=180,
                )
                log.info(
                    "Integration auto-sync: tick every 60s, max %s run(s)/tick, minimum interval 5m",
                    _MAX_AUTO_SYNCS_PER_TICK,
                )
        if CronTrigger and SUPABASE_DB_URL:
            phase5 = _get_phase5_runtime()
            if phase5 is not None and phase5.config.nightly_enabled:
                _scheduler.add_job(
                    _phase5_nightly_scheduler_job,
                    trigger=CronTrigger(hour=2, minute=0),
                    id="__atmos_phase5_nightly_recluster",
                    replace_existing=True,
                    max_instances=1,
                    coalesce=True,
                    misfire_grace_time=3600,
                )
                log.info("Phase-5 nightly recluster scheduled daily at 02:00 UTC")
        if IntervalTrigger and SUPABASE_DB_URL:
            phase8 = _get_phase8_runtime()
            if phase8 is not None:
                _scheduler.add_job(
                    _phase8_snapshot_scheduler_job,
                    trigger=IntervalTrigger(hours=6),
                    id="__atmos_phase8_snapshot_tick",
                    replace_existing=True,
                    max_instances=1,
                    coalesce=True,
                    misfire_grace_time=1800,
                )
                _scheduler.add_job(
                    _phase8_budget_scheduler_job,
                    trigger=IntervalTrigger(hours=24),
                    id="__atmos_phase8_budget_tick",
                    replace_existing=True,
                    max_instances=1,
                    coalesce=True,
                    misfire_grace_time=3600,
                )
                log.info("Phase-8 snapshot tick scheduled every 6h; budget tick every 24h")
    yield
    if _scheduler and _scheduler.running:
        _scheduler.shutdown(wait=False)
    if _INTEGRATION_SYNC_EXECUTOR is not None:
        try:
            _INTEGRATION_SYNC_EXECUTOR.shutdown(wait=False, cancel_futures=False)
        except Exception:
            pass
        _INTEGRATION_SYNC_EXECUTOR = None


app = FastAPI(lifespan=_app_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def auth_workspace_middleware(request: Request, call_next):
    if request.method == "OPTIONS":
        return await call_next(request)
    path = request.url.path
    if not path.startswith("/api/") or path.startswith("/api/auth/") or path == "/api/health":
        return await call_next(request)
    # Live chat routes perform their own workspace auth and are polled often.
    # Skipping this duplicate middleware DB pass keeps two-browser chat snappy.
    if re.fullmatch(r"/api/workspaces/[^/]+/chat(?:/.*)?", path):
        return await call_next(request)
    if not SUPABASE_DB_URL:
        return await call_next(request)
    token = _auth_token_from_request(request)
    if DEV_AUTH_BYPASS and not token:
        request.state.user = _dev_user_info()
        schema = _schema_from_request(request)
        request.state.membership = {
            "id": "dev-membership",
            "workspace_id": "dev-workspace",
            "schema": schema,
            "role": "owner",
            "roleLabel": _role_label("owner"),
            "workspace": {"id": "dev-workspace", "name": "Local Dev Workspace", "schema": schema},
        }
        return await call_next(request)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                request.state.user = user
                schema = request.headers.get("X-Workspace-Schema") or request.query_params.get("workspaceSchema")
                if schema:
                    schema = _schema_from_request(request)
                    membership = _get_membership(cur, user["id"], schema=schema)
                    if not membership:
                        return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                    request.state.membership = membership
                    capability = "data.read"
                    if request.method not in ("GET", "HEAD"):
                        capability = "integrations.manage" if "/api/integrations" in path else "data.write"
                    if capability and not _role_allows(membership.get("role"), capability):
                        return JSONResponse({"ok": False, "error": "Insufficient workspace permissions"}, status_code=403)
    except Exception as e:
        log.exception("auth middleware failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)
    return await call_next(request)


@app.post("/api/auth/signup")
async def auth_signup(body: AuthSignupBody):
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Supabase not configured"}, status_code=503)
    email = _normalize_email(body.email)
    password = body.password or ""
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return JSONResponse({"ok": False, "error": "Enter a valid email address"}, status_code=400)
    if len(password) < 6:
        return JSONResponse({"ok": False, "error": "Password must be at least 6 characters"}, status_code=400)
    name = (body.name or email.split("@", 1)[0]).strip()
    try:
        sb = _get_supabase_client()
        # Sign up with Supabase Auth
        auth_response = sb.auth.sign_up({
            "email": email,
            "password": password,
            "options": {
                "data": {"name": name}
            }
        })
        if not auth_response or not auth_response.user:
            return JSONResponse({"ok": False, "error": "Signup failed"}, status_code=400)
        user = {
            "id": auth_response.user.id,
            "email": auth_response.user.email,
            "name": name
        }
        # Return Supabase session token
        session_token = auth_response.session.access_token if auth_response.session else None
        refresh_token = auth_response.session.refresh_token if auth_response.session else None
        return {"ok": True, "token": session_token, "refresh_token": refresh_token, "user": user}
    except Exception as e:
        log.exception("signup failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/auth/login")
async def auth_login(body: AuthLoginBody):
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Supabase not configured"}, status_code=503)
    email = _normalize_email(body.email)
    password = body.password or ""
    try:
        sb = _get_supabase_client()
        # Sign in with Supabase Auth
        auth_response = sb.auth.sign_in_with_password({
            "email": email,
            "password": password
        })
        if not auth_response or not auth_response.user:
            return JSONResponse({"ok": False, "error": "Invalid email or password"}, status_code=401)
        user = auth_response.user
        name = user.user_metadata.get("name", user.email.split("@")[0]) if user.user_metadata else user.email.split("@")[0]
        # Return Supabase session token
        session_token = auth_response.session.access_token if auth_response.session else None
        refresh_token = auth_response.session.refresh_token if auth_response.session else None
        return {
            "ok": True,
            "token": session_token,
            "refresh_token": refresh_token,
            "user": {
                "id": user.id,
                "email": user.email,
                "name": name
            }
        }
    except Exception as e:
        log.exception("login failed: %s", e)
        return JSONResponse({"ok": False, "error": "Invalid email or password"}, status_code=401)


@app.post("/api/auth/refresh")
async def auth_refresh(body: AuthRefreshBody):
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Supabase not configured"}, status_code=503)
    refresh_token = (body.refresh_token or "").strip()
    if not refresh_token:
        return JSONResponse({"ok": False, "error": "Missing refresh token"}, status_code=400)
    try:
        sb = _get_supabase_client()
        auth_response = sb.auth.refresh_session(refresh_token)
        if not auth_response or not auth_response.user or not auth_response.session:
            return JSONResponse({"ok": False, "error": "Session expired"}, status_code=401)
        user = auth_response.user
        name = user.user_metadata.get("name", user.email.split("@")[0]) if user.user_metadata else user.email.split("@")[0]
        session_token = auth_response.session.access_token
        next_refresh = auth_response.session.refresh_token or refresh_token
        return {
            "ok": True,
            "token": session_token,
            "refresh_token": next_refresh,
            "user": {
                "id": user.id,
                "email": user.email,
                "name": name,
            },
        }
    except Exception as e:
        log.warning("auth refresh failed: %s", e)
        return JSONResponse({"ok": False, "error": "Session expired"}, status_code=401)


@app.get("/api/auth/me")
async def auth_me(request: Request):
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        if DEV_AUTH_BYPASS:
            schema = _schema_from_request(request)
            return {
                "ok": True,
                "user": _dev_user_info(),
                "memberships": [
                    {
                        "id": "dev-membership",
                        "workspace_id": "dev-workspace",
                        "schema": schema,
                        "role": "owner",
                        "roleLabel": _role_label("owner"),
                        "workspace": {"id": "dev-workspace", "name": "Local Dev Workspace", "schema": schema},
                    }
                ],
                "roles": ROLE_DEFINITIONS,
            }
        return JSONResponse({"ok": False, "error": "Supabase not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                token = _auth_token_from_request(request)
                if DEV_AUTH_BYPASS and not token:
                    schema = _schema_from_request(request)
                    memberships = [
                        {
                            "id": "dev-membership",
                            "workspace_id": "dev-workspace",
                            "schema": schema,
                            "role": "owner",
                            "roleLabel": _role_label("owner"),
                            "workspace": {"id": "dev-workspace", "name": "Local Dev Workspace", "schema": schema},
                        }
                    ]
                    return {"ok": True, "user": user, "memberships": memberships, "roles": ROLE_DEFINITIONS}
                _ensure_auth_domain(cur)
                cur.execute(
                    """
                    SELECT m.id, m.workspace_id, m.schema_name, m.role, w.name
                    FROM public.workspace_memberships m
                    JOIN public.atmos_workspaces w ON w.id=m.workspace_id
                    WHERE m.user_id=%s AND m.status='active'
                    ORDER BY m.created_at ASC
                    """,
                    (user["id"],),
                )
                memberships = [_membership_row_to_dict(r) for r in cur.fetchall()]
        return {"ok": True, "user": user, "memberships": memberships, "roles": ROLE_DEFINITIONS}
    except Exception as e:
        log.exception("auth me failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/auth/logout")
async def auth_logout(request: Request):
    token = _auth_token_from_request(request)
    if token and SUPABASE_URL and SUPABASE_SERVICE_KEY:
        try:
            sb = _get_supabase_client()
            sb.auth.sign_out()
        except Exception:
            pass
    return {"ok": True}


@app.get("/api/health")
async def health(request: Request):
    if not SUPABASE_DB_URL:
        return {"ok": True, "db_configured": False}
    try:
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)
        cfg = load_brain_providers_config()
        return {
            "ok": True,
            "db_configured": True,
            "schema": schema,
            "models": {
                "embedding_provider": cfg.embedding_provider,
                "rerank_provider": cfg.rerank_provider,
                "qwen_embed_configured": bool(cfg.qwen_embed_url and cfg.qwen_embed_api_key),
                "mistral_embed_configured": bool(cfg.mistral_embed_url and cfg.mistral_embed_api_key),
                "mistral_chat_configured": bool(cfg.mistral_chat_url and cfg.mistral_api_key),
                "qwen_rerank_configured": bool(cfg.qwen_rerank_url and cfg.qwen_rerank_api_key),
            },
            "dev_auth_bypass": DEV_AUTH_BYPASS,
        }
    except Exception as e:
        if _is_db_unreachable(e):
            return JSONResponse(
                {
                    "ok": False,
                    "db_configured": True,
                    "error": str(e),
                    "hint": _db_unreachable_hint(e),
                },
                status_code=503,
            )
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/metrics")
async def metrics_endpoint(request: Request):
    """Prometheus scrape endpoint (intentionally unauthenticated for local observability)."""

    def _metric_name(raw: str) -> str:
        n = re.sub(r"[^a-zA-Z0-9_]", "_", (raw or "").strip())
        n = re.sub(r"_+", "_", n).strip("_").lower()
        if not n:
            n = "unknown_metric"
        if n[0].isdigit():
            n = f"m_{n}"
        return f"atmos_{n}"

    lines: list[str] = []
    lines.append("# HELP atmos_up Atmos backend process is up (1=up).")
    lines.append("# TYPE atmos_up gauge")
    lines.append("atmos_up 1")
    lines.append("# HELP atmos_scheduler_running APScheduler running state (1=running).")
    lines.append("# TYPE atmos_scheduler_running gauge")
    lines.append(f"atmos_scheduler_running {1 if (_scheduler and _scheduler.running) else 0}")

    phase8 = _get_phase8_runtime()
    if phase8 is not None:
        mode = (phase8.config.streaming_mode or "inproc").strip().lower() or "inproc"
        lines.append("# HELP atmos_streaming_mode_info Streaming mode info metric.")
        lines.append("# TYPE atmos_streaming_mode_info gauge")
        lines.append(f'atmos_streaming_mode_info{{mode="{mode}"}} 1')

    if SUPABASE_DB_URL:
        try:
            from psycopg2 import sql as pgsql

            schema = _schema_from_request(request)
            latest: dict[str, float] = {}
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    _ensure_product_domain(cur, schema)
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT metric_key, metric_value
                            FROM {s}.phase8_observability_metrics
                            ORDER BY recorded_at DESC
                            LIMIT 300
                            """
                        ).format(s=pgsql.Identifier(schema))
                    )
                    for key, val in (cur.fetchall() or []):
                        k = str(key or "").strip()
                        if not k or k in latest:
                            continue
                        latest[k] = to_float(val, 0.0)
            for key, val in latest.items():
                mk = _metric_name(key)
                lines.append(f"# TYPE {mk} gauge")
                lines.append(f"{mk} {val}")
        except Exception:
            # Never fail scrape endpoint due to DB or schema issues.
            lines.append("# HELP atmos_metrics_db_export_error DB-backed metrics export error flag.")
            lines.append("# TYPE atmos_metrics_db_export_error gauge")
            lines.append("atmos_metrics_db_export_error 1")

    return PlainTextResponse("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4; charset=utf-8")


@app.get("/api/workspaces")
async def list_workspaces(request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        token = _auth_token_from_request(request)
        if DEV_AUTH_BYPASS and not token:
            schema = _schema_from_request(request)
            return {
                "ok": True,
                "workspaces": [
                    {
                        "id": "dev-workspace",
                        "name": "Local Dev Workspace",
                        "schema": schema,
                        "createdAt": None,
                        "role": "owner",
                        "roleLabel": _role_label("owner"),
                    }
                ],
            }
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required", "workspaces": []}, status_code=401)
                _ensure_auth_domain(cur)
                cur.execute(
                    """
                    SELECT w.id, w.name, w.schema_name, w.created_at, m.role
                    FROM public.atmos_workspaces w
                    JOIN public.workspace_memberships m ON m.workspace_id=w.id
                    WHERE m.user_id=%s AND m.status='active'
                    ORDER BY m.created_at ASC, w.created_at DESC
                    """,
                    (user["id"],),
                )
                rows = cur.fetchall()
        return {
            "ok": True,
            "workspaces": [
                {
                    "id": r[0],
                    "name": r[1],
                    "schema": r[2],
                    "createdAt": r[3].isoformat() if r[3] else None,
                    "role": r[4],
                    "roleLabel": _role_label(r[4]),
                }
                for r in rows
            ],
        }
    except Exception as e:
        if _is_db_unreachable(e):
            log.warning("list workspaces: DB unreachable — %s", e)
            return JSONResponse(
                {
                    "ok": False,
                    "error": str(e),
                    "hint": _db_unreachable_hint(e),
                    "workspaces": [],
                },
                status_code=503,
            )
        log.exception("list workspaces failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e), "workspaces": []}, status_code=500)


@app.post("/api/workspaces")
async def create_workspace(body: CreateWorkspaceBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    name = body.name.strip()
    if not name:
        return JSONResponse({"error": "Workspace name is required"}, status_code=400)
    try:
        from psycopg2 import sql
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                _ensure_auth_domain(cur)
                base_schema = _workspace_schema_from_name(name)
                schema = base_schema
                suffix = 2
                while True:
                    cur.execute(
                        "SELECT 1 FROM information_schema.schemata WHERE schema_name=%s",
                        (schema,),
                    )
                    if cur.fetchone() is None:
                        break
                    schema = f"{base_schema}_{suffix}"
                    suffix += 1
                cur.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
                _ensure_product_domain(cur, schema)
                workspace_id = "w" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")[:20]
                cur.execute(
                    """
                    INSERT INTO public.atmos_workspaces (id, name, schema_name)
                    VALUES (%s, %s, %s)
                    """,
                    (workspace_id, name, schema),
                )
                cur.execute(
                    """
                    INSERT INTO public.workspace_memberships (id, user_id, workspace_id, schema_name, role)
                    VALUES (%s, %s, %s, %s, 'owner')
                    """,
                    (_new_id("wmem"), user["id"], workspace_id, schema),
                )
                _ensure_workspace_member(cur, schema, user, "owner")
                conn.commit()
        return {"ok": True, "workspace": {"id": workspace_id, "name": name, "schema": schema, "role": "owner", "roleLabel": "Owner"}}
    except Exception as e:
        log.exception(f"create workspace failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.delete("/api/workspaces/{workspace_id}")
async def delete_workspace(workspace_id: str, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                _ensure_auth_domain(cur)
                cur.execute(
                    "SELECT name, schema_name FROM public.atmos_workspaces WHERE id=%s",
                    (workspace_id,),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"error": "Workspace not found"}, status_code=404)
                name, schema_name = row
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership or not _role_allows(membership.get("role"), "workspace.delete"):
                    return JSONResponse({"ok": False, "error": "Only workspace owners can delete workspaces"}, status_code=403)
                if schema_name == DEFAULT_SCHEMA:
                    return JSONResponse({"error": "Default workspace cannot be deleted"}, status_code=400)

                cur.execute(
                    sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE").format(sql.Identifier(schema_name))
                )
                cur.execute("DELETE FROM public.atmos_workspaces WHERE id=%s", (workspace_id,))
        return {"ok": True, "deleted": {"id": workspace_id, "name": name, "schema": schema_name}}
    except Exception as e:
        log.exception(f"delete workspace failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.get("/api/workspaces/{workspace_id}/team")
async def workspace_team(workspace_id: str, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                # Get memberships and fetch user details from atmos_data.members table in the workspace schema
                cur.execute(
                    """
                    SELECT m.id, m.user_id, m.role, m.created_at, m.schema_name
                    FROM public.workspace_memberships m
                    WHERE m.workspace_id=%s AND m.status='active'
                    ORDER BY
                      CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                      m.created_at ASC
                    """,
                    (workspace_id,),
                )
                membership_rows = cur.fetchall()
                members = []
                for r in membership_rows:
                    # Try to get member details from atmos_data.members table
                    # Member IDs are stored as "mem_" + user_id
                    schema = r[4] if r[4] else f"atmos_{workspace_id}"
                    user_id = r[1]
                    member_table_id = "mem_" + str(user_id)
                    try:
                        cur.execute(
                            f"""
                            SELECT name, display_name, email, initials FROM {schema}.members WHERE id=%s
                            """,
                            (member_table_id,),
                        )
                        member_row = cur.fetchone()
                        if member_row:
                            name = member_row[1] or member_row[0] or user_id
                            email = member_row[2] or ""
                            initials = member_row[3] or _initials(name)
                        else:
                            name = user_id
                            email = ""
                            initials = _initials(user_id)
                    except Exception:
                        name = user_id
                        email = ""
                        initials = _initials(user_id)
                    members.append({
                        "id": user_id,  # Frontend expects user ID as id for lookups
                        "membershipId": r[0],
                        "userId": user_id,
                        "name": name,
                        "email": email,
                        "role": r[2],
                        "roleLabel": _role_label(r[2]),
                        "initials": initials,
                        "joinedAt": r[3].isoformat() if r[3] else None,
                    })
                pending = []
                if _role_allows(membership.get("role"), "members.manage"):
                    cur.execute(
                        """
                        SELECT jr.id, jr.user_id, jr.requested_role, jr.requested_at
                        FROM public.workspace_join_requests jr
                        WHERE jr.workspace_id=%s AND jr.status='pending'
                        ORDER BY jr.requested_at DESC
                        """,
                        (workspace_id,),
                    )
                    rows = cur.fetchall()
                    pending = []
                    for r in rows:
                        user_id = r[1]
                        # Try to get user info from Supabase Auth
                        try:
                            sb = _get_supabase_client()
                            auth_user = sb.auth.admin.get_user_by_id(user_id)
                            email = auth_user.user.email if auth_user and auth_user.user else ""
                            name = auth_user.user.user_metadata.get("name", email.split("@")[0]) if auth_user and auth_user.user and auth_user.user.user_metadata else (email.split("@")[0] if email else user_id)
                        except Exception:
                            email = ""
                            name = user_id
                        pending.append({
                            "id": r[0],
                            "name": name,
                            "email": email,
                            "requestedRole": r[2],
                            "requestedRoleLabel": _role_label(r[2]),
                            "requestedAt": r[3].isoformat() if r[3] else None,
                        })
        return {"ok": True, "members": members, "pendingRequests": pending, "membership": membership, "roles": ROLE_DEFINITIONS}
    except Exception as e:
        log.exception("workspace team failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


# ── Brain v3.0 pipeline endpoints ─────────────────────────────────────
# Stage 4 ingest, Stage 4R review queue, Stage 6 KG audit + quarantine,
# Stage 7 GNN gate, Stage 9 hybrid search, Stage 10 decision score,
# Stage 11 explainability, Stage 12 causal scoring, Stage 13 Act render.

_BRAIN_PROVIDERS = None
_BRAIN_STAGE4 = None
_BRAIN_STAGE7 = None
_BRAIN_STAGE9 = None
_BRAIN_STAGE11 = None
_BRAIN_STAGE12 = None
_BRAIN_STAGE13 = None


def _get_brain_providers():
    global _BRAIN_PROVIDERS
    if _BRAIN_PROVIDERS is not None:
        return _BRAIN_PROVIDERS
    try:
        from brain.config import load_brain_providers_config
        from brain.providers import BrainProviders
        _BRAIN_PROVIDERS = BrainProviders(load_brain_providers_config())
    except Exception as e:
        log.warning("brain providers unavailable: %s", e)
        _BRAIN_PROVIDERS = None
    return _BRAIN_PROVIDERS


def _get_stage4():
    global _BRAIN_STAGE4
    if _BRAIN_STAGE4 is not None:
        return _BRAIN_STAGE4
    from brain import Stage4Runtime
    _BRAIN_STAGE4 = Stage4Runtime(providers=_get_brain_providers())
    return _BRAIN_STAGE4


def _get_stage7():
    global _BRAIN_STAGE7
    if _BRAIN_STAGE7 is None:
        from brain import Stage7Gate
        _BRAIN_STAGE7 = Stage7Gate()
    return _BRAIN_STAGE7


def _get_stage9():
    global _BRAIN_STAGE9
    if _BRAIN_STAGE9 is None:
        from brain import Stage9Search
        _BRAIN_STAGE9 = Stage9Search(providers=_get_brain_providers())
    return _BRAIN_STAGE9


def _get_stage11():
    global _BRAIN_STAGE11
    if _BRAIN_STAGE11 is None:
        from brain import Stage11Explainer
        _BRAIN_STAGE11 = Stage11Explainer()
    return _BRAIN_STAGE11


def _get_stage12():
    global _BRAIN_STAGE12
    if _BRAIN_STAGE12 is None:
        from brain import Stage12Causal
        _BRAIN_STAGE12 = Stage12Causal()
    return _BRAIN_STAGE12


def _get_stage13():
    global _BRAIN_STAGE13
    if _BRAIN_STAGE13 is None:
        from brain import Stage13Act
        providers = _get_brain_providers()
        _BRAIN_STAGE13 = Stage13Act(providers) if providers else None
    return _BRAIN_STAGE13


class BrainIngestBody(BaseModel):
    integration: str
    payload: Any
    signal_id: str | None = None
    workspace_id: str | None = None
    text_fields_hint: list[str] | None = None


class BrainStage4BackfillBody(BaseModel):
    product_id: str | None = None
    limit: int = 1500
    force: bool = False
    max_seconds: int = 300


@app.post("/api/brain/stage4/ingest")
async def brain_stage4_ingest(body: BrainIngestBody):
    try:
        runtime = _get_stage4()
        result = await runtime.process_signal(
            integration=body.integration,
            payload=body.payload,
            signal_id=body.signal_id,
            workspace_id=body.workspace_id,
            text_fields_hint=body.text_fields_hint,
        )
        return {"ok": True, "result": result.to_dict()}
    except Exception as e:
        log.exception("stage4 ingest failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/brain/stage4/backfill")
async def brain_stage4_backfill(body: BrainStage4BackfillBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        lim = max(50, min(10000, int(body.limit or 1500)))
        processed = 0
        failed = 0
        accepted = 0
        reviews = 0
        facts_inserted = 0
        errors: list[dict[str, Any]] = []
        workspace_id: str | None = None
        rows: list[tuple[Any, ...]] = []
        skipped_preprocessed = 0
        max_seconds = max(30, min(3600, int(body.max_seconds or 300)))
        started_at = time.monotonic()
        timed_out = False

        # Step 1) authorize + snapshot candidate rows quickly.
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                workspace_id = (membership or {}).get("workspace_id")
                _ensure_product_domain(cur, schema)
                _ensure_stage4_enrichment_table(cur, schema)

                where = []
                params: list[Any] = []
                # By default, skip signals already processed by stage-4 enrichment.
                where.append("(%s OR se.signal_id IS NULL)")
                params.append(bool(body.force))
                if body.product_id:
                    cur.execute(
                        pgsql.SQL("SELECT id FROM {s}.products WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                        (body.product_id,),
                    )
                    if not cur.fetchone():
                        return JSONResponse({"ok": False, "error": "Product not found"}, status_code=404)
                    where.append("sig.product_id=%s")
                    params.append(body.product_id)

                cond = f"WHERE {' AND '.join(where)}" if where else ""
                cur.execute(
                    pgsql.SQL(
                        f"""
                        SELECT
                            sig.id, sig.product_id, sig.scrape_id, sig.source, sig.source_id, sig.author,
                            sig.customer, sig.customer_email, sig.company, sig.url, sig.title, sig.content, sig.lang,
                            sig.sentiment, sig.sentiment_score, sig.polarity, sig.engagement, sig.internal, sig.metadata,
                            se.signal_id AS stage4_done
                        FROM {{s}}.signals sig
                        LEFT JOIN {{s}}.stage4_signal_enrichment se ON se.signal_id = sig.id
                        {cond}
                        ORDER BY COALESCE(sig.scraped_at, sig.created_at) DESC NULLS LAST, sig.id DESC
                        LIMIT %s
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    tuple(params + [lim]),
                )
                rows = cur.fetchall() or []

        # Step 2) process rows one-by-one; keep DB transactions short.
        for r in rows:
            if (time.monotonic() - started_at) >= max_seconds:
                timed_out = True
                break
            sid = int(r[0])
            stage4_done = r[19]
            if stage4_done is not None and not bool(body.force):
                skipped_preprocessed += 1
                continue
            content = normalize_text(r[11] or "")
            if not content:
                skipped_preprocessed += 1
                continue
            payload = IngestSignalBody(
                product_id=str(r[1]),
                scrape_id=r[2],
                source=str(r[3] or "external"),
                source_id=r[4],
                author=r[5],
                customer=r[6],
                customer_email=r[7],
                company=r[8],
                url=r[9],
                title=r[10],
                content=content,
                lang=r[12],
                sentiment=r[13],
                sentiment_score=to_float(r[14], 0.0) if r[14] is not None else None,
                polarity=r[15],
                engagement=to_int(r[16], 0),
                internal=bool(r[17]),
                metadata=(r[18] if isinstance(r[18], dict) else {}),
            )
            try:
                with _wd_conn() as conn:
                    with conn.cursor() as cur:
                        out = await _run_stage4_v3_signal_enrichment(
                            cur=cur,
                            schema=schema,
                            body=payload,
                            signal_id=sid,
                            workspace_id=workspace_id,
                            content=content,
                        )
                processed += 1
                accepted += int(out.get("accepted_count") or 0)
                reviews += int(out.get("review_count") or 0)
                facts_inserted += int(out.get("facts_inserted") or 0)
            except Exception as row_err:
                failed += 1
                try:
                    with _wd_conn() as conn:
                        with conn.cursor() as cur:
                            _ensure_stage4_enrichment_table(cur, schema)
                            _record_stage4_enrichment(
                                cur=cur,
                                schema=schema,
                                signal_id=sid,
                                product_id=str(r[1]),
                                status="error",
                                track=None,
                                error=str(row_err),
                                metadata={"source": str(r[3] or "external"), "url": r[9]},
                            )
                except Exception:
                    pass
                if len(errors) < 25:
                    errors.append({"signal_id": sid, "error": str(row_err)})

        return {
            "ok": True,
            "schema": schema,
            "workspace_id": workspace_id,
            "mode": _brain_arch_mode(),
            "force": bool(body.force),
            "timed_out": bool(timed_out),
            "max_seconds": int(max_seconds),
            "elapsed_seconds": int(max(0, round(time.monotonic() - started_at))),
            "processed": processed,
            "skipped_preprocessed": skipped_preprocessed,
            "failed": failed,
            "accepted_triples": accepted,
            "review_items": reviews,
            "facts_inserted": facts_inserted,
            "errors": errors,
        }
    except Exception as e:
        log.exception("stage4 backfill failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/brain/stage4/review")
async def brain_stage4_review_list(workspace_id: str | None = None, limit: int = 50):
    try:
        from brain import list_pending
        items = list_pending(workspace_id=workspace_id, limit=int(limit))
        return {"ok": True, "items": [i.to_dict() for i in items]}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainReviewDecideBody(BaseModel):
    item_id: int
    decision: str
    reviewer_id: str | None = None
    note: str | None = None


@app.post("/api/brain/stage4/review/decide")
async def brain_stage4_review_decide(body: BrainReviewDecideBody):
    try:
        from brain import review_decide
        out = review_decide(
            item_id=body.item_id,
            decision=body.decision,
            reviewer_id=body.reviewer_id,
            note=body.note,
        )
        return out
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/brain/stage4/review/stats")
async def brain_stage4_review_stats(workspace_id: str | None = None):
    try:
        from brain import review_stats
        return review_stats(workspace_id=workspace_id)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/brain/stage6/audit")
async def brain_stage6_audit(cadence: str = "hourly"):
    try:
        from brain import run_audit
        return run_audit(cadence=cadence)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/brain/stage6/quarantine/stats")
async def brain_stage6_quarantine_stats(workspace_id: str | None = None):
    try:
        from brain import quarantine_stats
        return quarantine_stats(workspace_id=workspace_id)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainQuarantineDecideBody(BaseModel):
    edge_id: int
    decision: str
    reviewer_id: str | None = None


@app.post("/api/brain/stage6/quarantine/decide")
async def brain_stage6_quarantine_decide(body: BrainQuarantineDecideBody):
    try:
        from brain import review_quarantined
        return review_quarantined(
            edge_id=body.edge_id,
            decision=body.decision,
            reviewer_id=body.reviewer_id,
        )
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainGateEvalBody(BaseModel):
    gnn_precision_at_10: float
    symbolic_precision_at_10: float
    note: str = ""


@app.get("/api/brain/stage7/status")
async def brain_stage7_status():
    try:
        return {"ok": True, "status": _get_stage7().status().to_dict()}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/brain/stage7/evaluation")
async def brain_stage7_evaluation(body: BrainGateEvalBody):
    try:
        gate = _get_stage7()
        status = gate.record_evaluation(
            gnn_precision_at_10=body.gnn_precision_at_10,
            symbolic_precision_at_10=body.symbolic_precision_at_10,
            note=body.note,
        )
        return {"ok": True, "status": status.to_dict()}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainSearchAddBody(BaseModel):
    documents: list[dict[str, Any]]


@app.post("/api/brain/stage9/index")
async def brain_stage9_index(body: BrainSearchAddBody):
    try:
        s9 = _get_stage9()
        for d in body.documents:
            did = str(d.get("id") or "")
            txt = str(d.get("text") or "")
            if did and txt:
                s9.add_document(did, txt)
        return {"ok": True, "indexed": len(body.documents)}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainSearchQueryBody(BaseModel):
    query: str
    top_k: int = 5


@app.post("/api/brain/stage9/search")
async def brain_stage9_search(body: BrainSearchQueryBody):
    try:
        s9 = _get_stage9()
        hits = await s9.search(body.query, top_k=int(body.top_k))
        return {"ok": True, "hits": [h.to_dict() for h in hits]}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainScoreBody(BaseModel):
    confidence: float
    evidence_count: int
    rollout_hours: float
    risk_score: float
    quality_delta: float
    cost_treatment: list[float] | None = None
    cost_outcome: list[float] | None = None
    cost_confounders: list[list[float]] | None = None
    time_history: list[float] | None = None


@app.post("/api/brain/stage10/score")
async def brain_stage10_score(body: BrainScoreBody):
    try:
        from brain import score_decision, DecisionInputs
        result = score_decision(DecisionInputs(
            confidence=body.confidence,
            evidence_count=body.evidence_count,
            rollout_hours=body.rollout_hours,
            risk_score=body.risk_score,
            quality_delta=body.quality_delta,
            cost_treatment=body.cost_treatment,
            cost_outcome=body.cost_outcome,
            cost_confounders=body.cost_confounders,
            time_history=body.time_history,
        ))
        return {"ok": True, "result": result.to_dict()}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainExplainBody(BaseModel):
    initiative_id: int | str
    nodes: list[dict[str, Any]]
    edges: list[dict[str, Any]]
    evidence: list[dict[str, Any]] | None = None


@app.post("/api/brain/stage11/explain")
async def brain_stage11_explain(body: BrainExplainBody):
    try:
        s11 = _get_stage11()
        return s11.build_trace(
            initiative_id=body.initiative_id,
            nodes=body.nodes,
            edges=body.edges,
            evidence=body.evidence or [],
        )
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainCausalRealtimeBody(BaseModel):
    target: str
    variables: dict[str, list[float]]
    treatment: str | None = None


@app.post("/api/brain/stage12/realtime")
async def brain_stage12_realtime(body: BrainCausalRealtimeBody):
    try:
        s12 = _get_stage12()
        return {"ok": True, "result": s12.realtime_score(
            target=body.target,
            variables=body.variables,
            treatment=body.treatment,
        )}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainCausalBatchBody(BaseModel):
    variables: dict[str, list[float]]


@app.post("/api/brain/stage12/batch")
async def brain_stage12_batch(body: BrainCausalBatchBody):
    try:
        s12 = _get_stage12()
        return {"ok": True, "result": s12.batch_dag(variables=body.variables)}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainActBody(BaseModel):
    task: str
    title: str
    summary: str = ""
    evidence: list[str] = []
    citations: list[str] | None = None
    kg_facts: list[str] | None = None


class BrainAutoSchemaEvalBody(BaseModel):
    integration: str
    payload: dict[str, Any]


@app.post("/api/brain/autoschema/evaluate")
async def brain_autoschema_evaluate(body: BrainAutoSchemaEvalBody):
    try:
        from brain import AutoSchema
        return AutoSchema().evaluate_payload(integration=body.integration, payload=body.payload)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/brain/autoschema/fields")
async def brain_autoschema_fields(integration: str):
    try:
        from brain import AutoSchema
        a = AutoSchema()
        return {"ok": True, "integration": integration,
                "field_type_map": a.field_type_map(integration),
                "text_fields": a.text_fields(integration)}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainAutoSchemaSeedBody(BaseModel):
    integration: str
    fields: dict[str, str]   # field_name -> "text" | "structured"


@app.post("/api/brain/autoschema/seed")
async def brain_autoschema_seed(body: BrainAutoSchemaSeedBody):
    try:
        from brain import AutoSchema
        return AutoSchema().seed_from_dict(body.integration, body.fields)
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/brain/stage7/train")
async def brain_stage7_train():
    """Train R-GAT on the current KG snapshot and record evaluation against the gate."""
    try:
        import asyncio
        from brain import Stage7GNN
        gnn = Stage7GNN(gate=_get_stage7())
        result = await asyncio.to_thread(gnn.train_and_evaluate)
        return result
    except Exception as e:
        log.exception("stage7 train failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/brain/encoders/loaded")
async def brain_encoders_loaded():
    try:
        from brain import loaded_models
        return {"ok": True, "loaded": loaded_models()}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/brain/encoders/unload_idle")
async def brain_encoders_unload(idle_seconds: float = 600.0):
    try:
        from brain import unload_idle
        return {"ok": True, "dropped": unload_idle(idle_seconds=idle_seconds)}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


class BrainCausalLearnBody(BaseModel):
    variables: dict[str, list[float]]
    algorithm: str = "pc"   # pc | fci | ges


@app.post("/api/brain/stage12/learn")
async def brain_stage12_learn(body: BrainCausalLearnBody):
    try:
        import asyncio
        from brain import learn_dag_real, CausalLearnConfig
        result = await asyncio.to_thread(
            learn_dag_real,
            variables=body.variables,
            config=CausalLearnConfig(algorithm=body.algorithm),
        )
        return {"ok": True, "result": result}
    except Exception as e:
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/brain/stage13/render")
async def brain_stage13_render(body: BrainActBody):
    try:
        s13 = _get_stage13()
        if s13 is None:
            return JSONResponse({"ok": False, "error": "Mistral provider not configured"}, status_code=503)
        result = await s13.render(
            task=body.task,
            title=body.title,
            summary=body.summary,
            evidence=body.evidence,
            citations=body.citations,
            kg_facts=body.kg_facts,
        )
        return {"ok": True, "result": result.to_dict()}
    except Exception as e:
        log.exception("stage13 render failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


# ── Live chat endpoints ────────────────────────────────────────────────
def _chat_user_label(user: dict) -> tuple[str, str]:
    name = (user.get("name") or "").strip() or (user.get("email") or "").split("@")[0] or "Member"
    email = (user.get("email") or "").strip()
    return name, email


def _chat_lookup_member(cur, schema: str, user_id: str) -> tuple[str, str]:
    """Best-effort lookup of name/email from the workspace members table.
    Uses a savepoint so a failure (missing schema/table) cannot abort the outer transaction."""
    if not schema or not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", schema):
        return "", ""
    member_id = "mem_" + str(user_id)
    try:
        cur.execute("SAVEPOINT chat_member_lookup")
    except Exception:
        return "", ""
    try:
        cur.execute(
            f"SELECT COALESCE(display_name, name, ''), COALESCE(email, '') FROM {schema}.members WHERE id=%s",
            (member_id,),
        )
        row = cur.fetchone()
        cur.execute("RELEASE SAVEPOINT chat_member_lookup")
        if row:
            return row[0] or "", row[1] or ""
    except Exception:
        try:
            cur.execute("ROLLBACK TO SAVEPOINT chat_member_lookup")
            cur.execute("RELEASE SAVEPOINT chat_member_lookup")
        except Exception:
            pass
    return "", ""


@app.get("/api/workspaces/{workspace_id}/chat/sync")
async def chat_sync(workspace_id: str, request: Request, channelId: str = "", messagesSince: int = 0, lite: int = 0):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                default_channel_id = _ensure_default_open_channel(cur, workspace_id)
                conn.commit()

                channels_out: list[dict] = []
                if not lite:
                    cur.execute(
                        """
                        SELECT c.id, c.name, c.kind, c.owner_id, c.participant_ids, c.purpose, c.created_at,
                               (SELECT COUNT(*) FROM public.chat_messages m WHERE m.channel_id=c.id AND m.deleted=false) AS msg_count
                        FROM public.chat_channels c
                        WHERE c.workspace_id=%s
                        ORDER BY CASE c.kind WHEN 'open' THEN 0 ELSE 1 END, c.created_at ASC
                        """,
                        (workspace_id,),
                    )
                    for row in cur.fetchall():
                        if not _channel_is_visible(row[2], row[3], list(row[4] or []), user["id"]):
                            continue
                        channels_out.append(_channel_row_to_dict(row))

                messages_out: list[dict] = []
                if not channelId:
                    channelId = default_channel_id
                if channelId:
                    cur.execute(
                        "SELECT kind, owner_id, participant_ids FROM public.chat_channels WHERE id=%s AND workspace_id=%s",
                        (channelId, workspace_id),
                    )
                    chan = cur.fetchone()
                    if chan and _channel_is_visible(chan[0], chan[1], list(chan[2] or []), user["id"]):
                        since_dt = _ms_to_dt(messagesSince) if not lite else None
                        if since_dt is not None:
                            cur.execute(
                                """
                                SELECT id, channel_id, user_id, user_name, user_email, text, parent_id, reactions, pinned, created_at, updated_at
                                FROM public.chat_messages
                                WHERE channel_id=%s AND deleted=false AND updated_at > %s
                                ORDER BY created_at ASC
                                """,
                                (channelId, since_dt),
                            )
                        elif lite:
                            cur.execute(
                                """
                                SELECT * FROM (
                                    SELECT id, channel_id, user_id, user_name, user_email, text, parent_id, reactions, pinned, created_at, updated_at
                                    FROM public.chat_messages
                                    WHERE channel_id=%s AND deleted=false
                                    ORDER BY created_at DESC
                                    LIMIT 80
                                ) x
                                ORDER BY created_at ASC
                                """,
                                (channelId,),
                            )
                        else:
                            cur.execute(
                                """
                                SELECT * FROM (
                                    SELECT id, channel_id, user_id, user_name, user_email, text, parent_id, reactions, pinned, created_at, updated_at
                                    FROM public.chat_messages
                                    WHERE channel_id=%s AND deleted=false
                                    ORDER BY created_at DESC
                                    LIMIT 300
                                ) x
                                ORDER BY created_at ASC
                                """,
                                (channelId,),
                            )
                        messages_out = [_message_row_to_dict(r) for r in cur.fetchall()]

                me_name, me_email = _chat_user_label(user)
                return {
                    "ok": True,
                    "channels": channels_out,
                    "messages": messages_out,
                    "serverTime": int(datetime.now(timezone.utc).timestamp() * 1000),
                    "me": {"id": user["id"], "name": me_name, "email": me_email},
                }
    except Exception as e:
        log.exception("chat sync failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/chat/channels")
async def chat_create_channel(workspace_id: str, body: ChatChannelCreateBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    name = (body.name or "").strip() or "Private chat"
    participant_ids = [str(p).strip() for p in (body.participantIds or []) if str(p).strip()]
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                ch_id = _new_id("ch")
                merged = sorted(set([user["id"], *participant_ids]))
                cur.execute(
                    """
                    INSERT INTO public.chat_channels (id, workspace_id, name, kind, owner_id, participant_ids, purpose)
                    VALUES (%s, %s, %s, 'private', %s, %s::jsonb, 'Invite-only workspace chat.')
                    """,
                    (ch_id, workspace_id, name, user["id"], json.dumps(merged)),
                )
                conn.commit()
                cur.execute(
                    """
                    SELECT id, name, kind, owner_id, participant_ids, purpose, created_at, 0
                    FROM public.chat_channels WHERE id=%s
                    """,
                    (ch_id,),
                )
                row = cur.fetchone()
                return {"ok": True, "channel": _channel_row_to_dict(row)}
    except Exception as e:
        log.exception("chat create channel failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/chat/channels/{channel_id}/messages")
async def chat_post_message(workspace_id: str, channel_id: str, body: ChatPostBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    text = (body.text or "").strip()
    if not text:
        return JSONResponse({"ok": False, "error": "Message text is required"}, status_code=400)
    if len(text) > 8000:
        return JSONResponse({"ok": False, "error": "Message is too long"}, status_code=400)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                cur.execute(
                    "SELECT kind, owner_id, participant_ids FROM public.chat_channels WHERE id=%s AND workspace_id=%s",
                    (channel_id, workspace_id),
                )
                chan = cur.fetchone()
                if not chan:
                    return JSONResponse({"ok": False, "error": "Channel not found"}, status_code=404)
                if not _channel_is_visible(chan[0], chan[1], list(chan[2] or []), user["id"]):
                    return JSONResponse({"ok": False, "error": "You cannot post in this channel"}, status_code=403)

                # Keep send path short; team/profile hydration resolves richer labels separately.
                u_name = (user.get("name") or "").strip() or (user.get("email") or "").split("@")[0] or "Member"
                u_email = user.get("email") or ""

                msg_id = _new_id("msg")
                parent_id = (body.parentId or "").strip() or None
                if parent_id:
                    cur.execute("SELECT 1 FROM public.chat_messages WHERE id=%s AND channel_id=%s", (parent_id, channel_id))
                    if not cur.fetchone():
                        return JSONResponse({"ok": False, "error": "Parent message not found"}, status_code=400)
                cur.execute(
                    """
                    INSERT INTO public.chat_messages (id, channel_id, workspace_id, user_id, user_name, user_email, text, parent_id)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING id, channel_id, user_id, user_name, user_email, text, parent_id, reactions, pinned, created_at, updated_at
                    """,
                    (msg_id, channel_id, workspace_id, user["id"], u_name, u_email, text, parent_id),
                )
                row = cur.fetchone()
                cur.execute(
                    "UPDATE public.chat_channels SET updated_at=now() WHERE id=%s",
                    (channel_id,),
                )
                conn.commit()
                return {"ok": True, "message": _message_row_to_dict(row)}
    except Exception as e:
        log.exception("chat post failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/chat/messages/{message_id}/reactions")
async def chat_toggle_reaction(workspace_id: str, message_id: str, body: ChatReactionBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    emoji = (body.emoji or "").strip()
    if not emoji:
        return JSONResponse({"ok": False, "error": "Emoji is required"}, status_code=400)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                cur.execute(
                    """
                    SELECT m.id, m.channel_id, m.reactions, c.kind, c.owner_id, c.participant_ids
                    FROM public.chat_messages m JOIN public.chat_channels c ON c.id=m.channel_id
                    WHERE m.id=%s AND m.workspace_id=%s
                    """,
                    (message_id, workspace_id),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Message not found"}, status_code=404)
                if not _channel_is_visible(row[3], row[4], list(row[5] or []), user["id"]):
                    return JSONResponse({"ok": False, "error": "Cannot react in this channel"}, status_code=403)
                reactions = dict(row[2] or {})
                lst = list(reactions.get(emoji, []) or [])
                if user["id"] in lst:
                    lst = [x for x in lst if x != user["id"]]
                else:
                    lst.append(user["id"])
                if lst:
                    reactions[emoji] = lst
                else:
                    reactions.pop(emoji, None)
                cur.execute(
                    "UPDATE public.chat_messages SET reactions=%s::jsonb, updated_at=now() WHERE id=%s",
                    (json.dumps(reactions), message_id),
                )
                conn.commit()
                return {"ok": True, "reactions": reactions}
    except Exception as e:
        log.exception("chat reaction failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/chat/messages/{message_id}/pin")
async def chat_toggle_pin(workspace_id: str, message_id: str, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                cur.execute(
                    """
                    SELECT m.pinned, c.kind, c.owner_id, c.participant_ids
                    FROM public.chat_messages m JOIN public.chat_channels c ON c.id=m.channel_id
                    WHERE m.id=%s AND m.workspace_id=%s
                    """,
                    (message_id, workspace_id),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Message not found"}, status_code=404)
                if not _channel_is_visible(row[1], row[2], list(row[3] or []), user["id"]):
                    return JSONResponse({"ok": False, "error": "Cannot pin in this channel"}, status_code=403)
                cur.execute(
                    "UPDATE public.chat_messages SET pinned=NOT pinned, updated_at=now() WHERE id=%s RETURNING pinned",
                    (message_id,),
                )
                pinned = cur.fetchone()[0]
                conn.commit()
                return {"ok": True, "pinned": bool(pinned)}
    except Exception as e:
        log.exception("chat pin failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/chat/channels/{channel_id}/participants")
async def chat_add_participant(workspace_id: str, channel_id: str, body: ChatParticipantBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    target_id = (body.userId or "").strip()
    if not target_id:
        return JSONResponse({"ok": False, "error": "userId required"}, status_code=400)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                cur.execute(
                    "SELECT kind, owner_id, participant_ids FROM public.chat_channels WHERE id=%s AND workspace_id=%s",
                    (channel_id, workspace_id),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Channel not found"}, status_code=404)
                if row[0] != "private" or row[1] != user["id"]:
                    return JSONResponse({"ok": False, "error": "Only the channel owner can add participants"}, status_code=403)
                participants = list(row[2] or [])
                if target_id not in participants:
                    participants.append(target_id)
                    cur.execute(
                        "UPDATE public.chat_channels SET participant_ids=%s::jsonb, updated_at=now() WHERE id=%s",
                        (json.dumps(participants), channel_id),
                    )
                    conn.commit()
                return {"ok": True, "participantIds": participants}
    except Exception as e:
        log.exception("chat add participant failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.delete("/api/workspaces/{workspace_id}/chat/channels/{channel_id}/participants/{user_id}")
async def chat_remove_participant(workspace_id: str, channel_id: str, user_id: str, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership:
                    return JSONResponse({"ok": False, "error": "You do not have access to this workspace"}, status_code=403)
                _ensure_chat_tables(cur)
                cur.execute(
                    "SELECT kind, owner_id, participant_ids FROM public.chat_channels WHERE id=%s AND workspace_id=%s",
                    (channel_id, workspace_id),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Channel not found"}, status_code=404)
                if row[0] != "private":
                    return JSONResponse({"ok": False, "error": "Cannot leave open channel"}, status_code=400)
                # Owner can remove anyone except themselves; members can only remove themselves.
                is_owner = row[1] == user["id"]
                if user_id != user["id"] and not is_owner:
                    return JSONResponse({"ok": False, "error": "Only the owner can remove other members"}, status_code=403)
                participants = [p for p in (row[2] or []) if p != user_id]
                cur.execute(
                    "UPDATE public.chat_channels SET participant_ids=%s::jsonb, updated_at=now() WHERE id=%s",
                    (json.dumps(participants), channel_id),
                )
                # If the owner left, delete the channel entirely.
                if user_id == row[1]:
                    cur.execute("DELETE FROM public.chat_channels WHERE id=%s", (channel_id,))
                conn.commit()
                return {"ok": True, "participantIds": participants, "channelDeleted": user_id == row[1]}
    except Exception as e:
        log.exception("chat remove participant failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/invite-codes")
async def create_invite_code(workspace_id: str, body: InviteCodeBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    role = _normalize_role(body.role)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if not membership or not _role_allows(membership.get("role"), "members.invite"):
                    return JSONResponse({"ok": False, "error": "Only owners/admins can create invite codes"}, status_code=403)
                if _normalize_role(membership.get("role")) == "admin" and role in ("owner", "admin"):
                    return JSONResponse({"ok": False, "error": "Admins cannot invite owners or other admins"}, status_code=403)
                code = _new_invite_code()
                for _ in range(5):
                    cur.execute("SELECT 1 FROM public.workspace_invite_codes WHERE code_hash=%s", (_invite_code_hash(code),))
                    if not cur.fetchone():
                        break
                    code = _new_invite_code()
                expires = datetime.now(timezone.utc) + timedelta(days=max(1, min(int(body.expires_in_days or 7), 30)))
                cur.execute(
                    """
                    INSERT INTO public.workspace_invite_codes
                      (id, workspace_id, schema_name, code_hash, role, created_by, expires_at, max_uses)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING id, created_at
                    """,
                    (
                        _new_id("wic"),
                        workspace_id,
                        membership["schema"],
                        _invite_code_hash(code),
                        role,
                        user["id"],
                        expires,
                        max(1, min(int(body.max_uses or 25), 100)),
                    ),
                )
                row = cur.fetchone()
                conn.commit()
        return {
            "ok": True,
            "inviteCode": {
                "id": row[0],
                "code": code,
                "role": role,
                "roleLabel": _role_label(role),
                "expiresAt": expires.isoformat(),
                "createdAt": row[1].isoformat() if row[1] else None,
            },
        }
    except Exception as e:
        log.exception("create invite code failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/join-requests")
async def create_join_request(body: JoinRequestBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    code = re.sub(r"[^A-Za-z0-9]", "", body.code or "").upper()
    if len(code) != 8:
        return JSONResponse({"ok": False, "error": "Enter the 8-character workspace code"}, status_code=400)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                user = _current_user(cur, request)
                if not user:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                _ensure_auth_domain(cur)
                cur.execute(
                    """
                    SELECT ic.id, ic.workspace_id, ic.schema_name, ic.role, w.name
                    FROM public.workspace_invite_codes ic
                    JOIN public.atmos_workspaces w ON w.id=ic.workspace_id
                    WHERE ic.code_hash=%s
                      AND ic.active IS TRUE
                      AND (ic.expires_at IS NULL OR ic.expires_at > now())
                      AND (ic.max_uses IS NULL OR ic.used_count < ic.max_uses)
                    """,
                    (_invite_code_hash(code),),
                )
                invite = cur.fetchone()
                if not invite:
                    return JSONResponse({"ok": False, "error": "Invalid or expired workspace code"}, status_code=404)
                invite_id, workspace_id, schema, role, workspace_name = invite
                existing = _get_membership(cur, user["id"], workspace_id=workspace_id)
                if existing:
                    return {"ok": True, "status": "already_member", "workspace": existing["workspace"], "role": existing["role"], "roleLabel": existing["roleLabel"]}
                cur.execute(
                    """
                    SELECT id, status FROM public.workspace_join_requests
                    WHERE workspace_id=%s AND user_id=%s AND status='pending'
                    LIMIT 1
                    """,
                    (workspace_id, user["id"]),
                )
                pending = cur.fetchone()
                if pending:
                    return {"ok": True, "status": "pending", "requestId": pending[0], "workspace": {"id": workspace_id, "name": workspace_name, "schema": schema}}
                request_id = _new_id("wjr")
                cur.execute(
                    """
                    INSERT INTO public.workspace_join_requests
                      (id, workspace_id, schema_name, user_id, requested_role, invite_code_id, status)
                    VALUES (%s, %s, %s, %s, %s, %s, 'pending')
                    """,
                    (request_id, workspace_id, schema, user["id"], role, invite_id),
                )
                cur.execute("UPDATE public.workspace_invite_codes SET used_count=used_count+1 WHERE id=%s", (invite_id,))
                conn.commit()
        return {"ok": True, "status": "pending", "requestId": request_id, "workspace": {"id": workspace_id, "name": workspace_name, "schema": schema}, "requestedRole": role, "requestedRoleLabel": _role_label(role)}
    except Exception as e:
        log.exception("create join request failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/workspaces/{workspace_id}/join-requests")
async def list_join_requests(workspace_id: str, request: Request):
    return await workspace_team(workspace_id, request)


@app.post("/api/workspaces/{workspace_id}/join-requests/{request_id}/approve")
async def approve_join_request(workspace_id: str, request_id: str, body: JoinDecisionBody, request: Request):
    if not SUPABASE_DB_URL or not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return JSONResponse({"ok": False, "error": "Database not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                decider = _current_user(cur, request)
                if not decider:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, decider["id"], workspace_id=workspace_id)
                if not membership or not _role_allows(membership.get("role"), "members.manage"):
                    return JSONResponse({"ok": False, "error": "Only owners/admins can approve join requests"}, status_code=403)
                cur.execute(
                    """
                    SELECT jr.user_id, jr.schema_name, jr.requested_role
                    FROM public.workspace_join_requests jr
                    WHERE jr.id=%s AND jr.workspace_id=%s AND jr.status='pending'
                    """,
                    (request_id, workspace_id),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Pending request not found"}, status_code=404)
                user_id = row[0]
                schema_name = row[1]
                role = _normalize_role(body.role or row[2])
                if _normalize_role(membership.get("role")) == "admin" and role in ("owner", "admin"):
                    return JSONResponse({"ok": False, "error": "Admins cannot grant owner/admin access"}, status_code=403)
                # Fetch user details from Supabase Auth for creating workspace member
                try:
                    sb = _get_supabase_client()
                    # Get user from Supabase Auth using admin API (requires service role key)
                    auth_user = sb.auth.admin.get_user_by_id(user_id)
                    email = auth_user.user.email if auth_user and auth_user.user else ""
                    name = auth_user.user.user_metadata.get("name", email.split("@")[0]) if auth_user and auth_user.user and auth_user.user.user_metadata else email.split("@")[0]
                except Exception:
                    email = ""
                    name = user_id
                user = {"id": user_id, "email": email, "name": name}
                cur.execute(
                    """
                    INSERT INTO public.workspace_memberships (id, user_id, workspace_id, schema_name, role, status)
                    VALUES (%s, %s, %s, %s, %s, 'active')
                    ON CONFLICT (user_id, workspace_id) DO UPDATE SET
                      role=EXCLUDED.role,
                      status='active',
                      updated_at=now()
                    """,
                    (_new_id("wmem"), user_id, workspace_id, schema_name, role),
                )
                _ensure_workspace_member(cur, schema_name, user, role)
                cur.execute(
                    """
                    UPDATE public.workspace_join_requests
                    SET status='approved', decided_at=now(), decided_by=%s
                    WHERE id=%s
                    """,
                    (decider["id"], request_id),
                )
                conn.commit()
        return {"ok": True}
    except Exception as e:
        log.exception("approve join request failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/workspaces/{workspace_id}/join-requests/{request_id}/reject")
async def reject_join_request(workspace_id: str, request_id: str, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"ok": False, "error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                decider = _current_user(cur, request)
                if not decider:
                    return JSONResponse({"ok": False, "error": "Authentication required"}, status_code=401)
                membership = _get_membership(cur, decider["id"], workspace_id=workspace_id)
                if not membership or not _role_allows(membership.get("role"), "members.manage"):
                    return JSONResponse({"ok": False, "error": "Only owners/admins can reject join requests"}, status_code=403)
                cur.execute(
                    """
                    UPDATE public.workspace_join_requests
                    SET status='rejected', decided_at=now(), decided_by=%s
                    WHERE id=%s AND workspace_id=%s AND status='pending'
                    """,
                    (decider["id"], request_id, workspace_id),
                )
                conn.commit()
        return {"ok": True}
    except Exception as e:
        log.exception("reject join request failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/products")
async def list_products(request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)
                _ensure_integration_domain(cur, schema)
                conn.commit()
                cur.execute(
                    sql.SQL(
                        """
                        SELECT p.id, p.name, p.slug, p.color, p.description, p.website, p.created_at,
                               COALESCE(json_agg(DISTINCT k.keyword) FILTER (WHERE k.keyword IS NOT NULL), '[]'::json) AS keywords,
                               COALESCE(json_agg(DISTINCT s.store_url) FILTER (WHERE s.store_url IS NOT NULL), '[]'::json) AS stores,
                               (SELECT COUNT(*)   FROM {schema}.signals sig WHERE sig.product_id = p.id) AS signal_count,
                               (SELECT COUNT(*)   FROM {schema}.scrapes sc  WHERE sc.product_id  = p.id) AS scrape_count,
                               (SELECT COUNT(*)   FROM {schema}.signals sig
                                WHERE sig.product_id = p.id
                                  AND sig.scraped_at >= NOW() - INTERVAL '30 days') AS signals_30d,
                               (SELECT ROUND(AVG(sig.sentiment_score) * 100)
                                FROM {schema}.signals sig
                                WHERE sig.product_id = p.id
                                  AND sig.sentiment_score IS NOT NULL) AS avg_confidence,
                               (SELECT COUNT(DISTINCT pi.integration_slug)
                                FROM {schema}.product_integrations pi
                                WHERE pi.product_id = p.id
                                  AND COALESCE(pi.resource_key, '*') = '*') AS integration_source_count,
                               (SELECT COALESCE(
                                    json_agg(
                                        json_build_object(
                                            'slug', i.slug,
                                            'name', i.name,
                                            'category', i.category,
                                            'connected', i.connected
                                        ) ORDER BY i.name
                                    ),
                                    '[]'::json
                                )
                                FROM {schema}.product_integrations pi
                                INNER JOIN {schema}.integrations i ON i.slug = pi.integration_slug
                                WHERE pi.product_id = p.id
                                  AND COALESCE(pi.resource_key, '*') = '*'
                               ) AS integration_sources
                        FROM {schema}.products p
                        LEFT JOIN {schema}.product_keywords k ON k.product_id = p.id
                        LEFT JOIN {schema}.product_store_links s ON s.product_id = p.id
                        GROUP BY p.id, p.name, p.slug, p.color, p.description, p.website, p.created_at
                        ORDER BY p.created_at DESC
                        """
                    ).format(schema=sql.Identifier(schema))
                )
                rows = cur.fetchall()

        def _json_list(val):
            if val is None:
                return []
            if isinstance(val, list):
                return val
            if isinstance(val, str):
                try:
                    out = json.loads(val)
                    return out if isinstance(out, list) else []
                except Exception:
                    return []
            return []

        return {
            "ok": True,
            "products": [
                {
                    "id": r[0],
                    "name": r[1],
                    "tablePrefix": r[2],
                    "schema": schema,
                    "color": r[3] or "#3A4CCC",
                    "description": r[4],
                    "url": r[5],
                    "keywords": r[7] if isinstance(r[7], list) else (r[7] or []),
                    "stores": r[8] if isinstance(r[8], list) else (r[8] or []),
                    "createdAt": r[6].isoformat() if r[6] else None,
                    "signal_count": int(r[9] or 0),
                    "scrape_count": int(r[10] or 0),
                    "signals_30d": int(r[11] or 0),
                    "avg_confidence": int(r[12]) if r[12] is not None else None,
                    "integration_source_count": int(r[13] or 0),
                    "integration_sources": _json_list(r[14]),
                }
                for r in rows
            ],
        }
    except Exception as e:
        if _is_db_unreachable(e):
            log.warning("list products: DB unreachable — %s", e)
            return JSONResponse(
                {
                    "ok": False,
                    "error": str(e),
                    "hint": _db_unreachable_hint(e),
                    "products": [],
                },
                status_code=503,
            )
        log.exception("list products failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e), "products": []}, status_code=500)


@app.post("/api/products")
async def create_product(body: CreateProductBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)

    name = body.name.strip()
    if not name:
        return JSONResponse({"error": "Product name is required"}, status_code=400)

    try:
        from psycopg2 import sql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)

                base_slug = _slugify(name)
                slug = base_slug
                suffix = 2
                while True:
                    cur.execute(
                        sql.SQL("SELECT 1 FROM {}.products WHERE slug=%s").format(sql.Identifier(schema)),
                        (slug,),
                    )
                    if cur.fetchone() is None:
                        break
                    slug = f"{base_slug}_{suffix}"
                    suffix += 1

                product_id = "p" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")[:20]
                cur.execute(
                    sql.SQL(
                        """
                        INSERT INTO {}.products (id, slug, name, color, description, website)
                        VALUES (%s, %s, %s, %s, %s, %s)
                        """
                    ).format(sql.Identifier(schema)),
                    (product_id, slug, name, body.color, body.description, body.url),
                )

                for kw in {k.strip() for k in (body.keywords or []) if k and k.strip()}:
                    cur.execute(
                        sql.SQL(
                            """
                            INSERT INTO {}.product_keywords (product_id, keyword)
                            VALUES (%s, %s)
                            ON CONFLICT (product_id, keyword) DO NOTHING
                            """
                        ).format(sql.Identifier(schema)),
                        (product_id, kw),
                    )

                for store_url in {s.strip() for s in (body.stores or []) if s and s.strip()}:
                    cur.execute(
                        sql.SQL(
                            """
                            INSERT INTO {}.product_store_links (product_id, store_url)
                            VALUES (%s, %s)
                            ON CONFLICT (product_id, store_url) DO NOTHING
                            """
                        ).format(sql.Identifier(schema)),
                        (product_id, store_url),
                    )

        return {
            "ok": True,
            "product": {
                "id": product_id,
                "name": name,
                "tablePrefix": slug,
                "schema": schema,
                "color": body.color,
                "description": body.description,
                "url": body.url,
                "keywords": [k.strip() for k in (body.keywords or []) if k and k.strip()],
                "stores": [s.strip() for s in (body.stores or []) if s and s.strip()],
            },
        }
    except Exception as e:
        log.exception(f"create product failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.delete("/api/products/{product_id}")
async def delete_product(product_id: str, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)
                cur.execute(
                    sql.SQL("SELECT name, slug FROM {}.products WHERE id=%s").format(sql.Identifier(schema)),
                    (product_id,),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"error": "Product not found"}, status_code=404)
                product_name, slug = row
                cur.execute(
                    sql.SQL("DELETE FROM {}.products WHERE id=%s").format(sql.Identifier(schema)),
                    (product_id,),
                )

        return {
            "ok": True,
            "deleted": {"id": product_id, "name": product_name, "tablePrefix": slug, "schema": schema},
        }
    except Exception as e:
        log.exception(f"delete product failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.get("/api/products/{product_id}/stats")
async def product_stats(product_id: str, request: Request):
    """Live stats for a single product: signal totals, scrape count, daily history."""
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                conn.commit()
                # Total signals + scrapes + avg confidence
                cur.execute(
                    pgsql.SQL("""
                        SELECT
                            (SELECT COUNT(*) FROM {s}.signals WHERE product_id=%s) AS total_signals,
                            (SELECT COUNT(*) FROM {s}.scrapes  WHERE product_id=%s) AS total_scrapes,
                            (SELECT COUNT(*) FROM {s}.signals  WHERE product_id=%s
                               AND scraped_at >= NOW() - INTERVAL '30 days') AS signals_30d,
                            (SELECT COUNT(*) FROM {s}.initiatives WHERE product_id=%s) AS initiative_count,
                            (SELECT ROUND(AVG(sentiment_score) * 100)
                             FROM {s}.signals
                             WHERE product_id=%s AND sentiment_score IS NOT NULL) AS avg_confidence
                    """).format(s=pgsql.Identifier(schema)),
                    (product_id, product_id, product_id, product_id, product_id),
                )
                row = cur.fetchone()
                if row:
                    total_signals, total_scrapes, signals_30d, initiative_count, avg_confidence_raw = row
                else:
                    total_signals, total_scrapes, signals_30d, initiative_count, avg_confidence_raw = 0, 0, 0, 0, None
                avg_confidence = int(avg_confidence_raw) if avg_confidence_raw is not None else None

                # Daily signal counts for the last 30 days (sparkline data)
                cur.execute(
                    pgsql.SQL("""
                        SELECT DATE_TRUNC('day', scraped_at)::date AS day, COUNT(*) AS cnt
                        FROM {s}.signals
                        WHERE product_id=%s AND scraped_at >= NOW() - INTERVAL '30 days'
                        GROUP BY day ORDER BY day
                    """).format(s=pgsql.Identifier(schema)),
                    (product_id,),
                )
                daily_rows = cur.fetchall()

                # Recent scrape runs for this product
                cur.execute(
                    pgsql.SQL("""
                        SELECT id, name, status, started_at, ended_at, cost_usd,
                               metadata->>'search_query' AS query
                        FROM {s}.scrapes
                        WHERE product_id=%s
                        ORDER BY started_at DESC NULLS LAST
                        LIMIT 10
                    """).format(s=pgsql.Identifier(schema)),
                    (product_id,),
                )
                scrape_rows = cur.fetchall()

                # Sentiment breakdown
                cur.execute(
                    pgsql.SQL("""
                        SELECT sentiment, COUNT(*) FROM {s}.signals
                        WHERE product_id=%s
                        GROUP BY sentiment
                    """).format(s=pgsql.Identifier(schema)),
                    (product_id,),
                )
                sentiment_rows = cur.fetchall()

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT COALESCE(
                            json_agg(
                                json_build_object(
                                    'slug', i.slug,
                                    'name', i.name,
                                    'category', i.category,
                                    'connected', i.connected
                                ) ORDER BY i.name
                            ),
                            '[]'::json
                        )
                        FROM {s}.product_integrations pi
                        INNER JOIN {s}.integrations i ON i.slug = pi.integration_slug
                        WHERE pi.product_id = %s AND COALESCE(pi.resource_key, '*') = '*'
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (product_id,),
                )
                raw_sources = cur.fetchone()[0]
                if isinstance(raw_sources, str):
                    try:
                        integration_sources = json.loads(raw_sources)
                    except Exception:
                        integration_sources = []
                elif isinstance(raw_sources, list):
                    integration_sources = raw_sources
                else:
                    integration_sources = []
                if not isinstance(integration_sources, list):
                    integration_sources = []
                integration_source_count = len(integration_sources)

        # Build a 30-slot daily array (fill gaps with 0)
        from datetime import date, timedelta
        today = date.today()
        daily_map = {str(r[0]): int(r[1]) for r in daily_rows}
        sparkline = [daily_map.get(str(today - timedelta(days=29 - i)), 0) for i in range(30)]

        sentiment = {r[0]: int(r[1]) for r in sentiment_rows if r[0]}

        recent_scrapes = []
        for r in scrape_rows:
            sid, name, status, started_at, ended_at, cost, query = r
            secs = int((ended_at - started_at).total_seconds()) if started_at and ended_at else None
            recent_scrapes.append({
                "id": sid, "name": name, "status": status,
                "started": started_at.isoformat() if started_at else None,
                "duration": f"{secs // 60}m {secs % 60:02d}s" if secs else None,
                "cost": float(cost or 0),
                "query": query,
            })

        return {
            "ok": True,
            "stats": {
                "total_signals": int(total_signals or 0),
                "signals_30d": int(signals_30d or 0),
                "total_scrapes": int(total_scrapes or 0),
                "initiative_count": int(initiative_count or 0),
                "avg_confidence": avg_confidence,
                "sentiment": sentiment,
                "sparkline": sparkline,
                "recent_scrapes": recent_scrapes,
                "integration_source_count": int(integration_source_count or 0),
                "integration_sources": integration_sources,
            },
        }
    except Exception as e:
        log.exception(f"product stats failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


def _looks_like_confluence_or_heavy_html(s: str) -> bool:
    if not s:
        return False
    if re.search(r"<\s*ac:", s, re.I):
        return True
    if re.search(r"<\s*ri:", s, re.I):
        return True
    if re.search(r"&lt;\s*ac:", s, re.I):
        return True
    if re.search(r"&lt;\s*ri:", s, re.I):
        return True
    if re.search(r"&lt;\s*h[1-6]\b", s, re.I):
        return True
    if re.search(r"&lt;\s*/?\s*(p|div|table|span|ul|ol)\b", s, re.I):
        return True
    if len(re.findall(r"&lt;", s, flags=re.I)) >= 4:
        return True
    return False


def _integration_preview_plain(text: Any, max_len: int = 600) -> str:
    """Readable preview for Confluence storage / escaped HTML in integration bodies."""
    if text is None:
        return ""
    s = str(text).strip()
    if not s:
        return ""
    if not _looks_like_confluence_or_heavy_html(s):
        return (s[:max_len] + "…") if len(s) > max_len else s
    t = html.unescape(s)
    t = re.sub(r"(?is)<script.*?</script>", " ", t)
    t = re.sub(r"(?is)<style.*?</style>", " ", t)
    t = re.sub(r"(?i)</(p|div|h[1-6]|li|tr|table|section)\s*>", "\n", t)
    t = re.sub(r"(?i)<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</(ul|ol)>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = html.unescape(t)
    t = t.replace("\u00a0", " ")
    t = re.sub(r"[ \t]+\n", "\n", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    t = re.sub(r"[ \t]{2,}", " ", t)
    t = "\n".join(line.strip() for line in t.split("\n")).strip()
    if len(t) > max_len:
        return t[:max_len] + "…"
    return t


def _ilike_pattern(q: str) -> str:
    if not q:
        return "%"
    esc = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{esc}%"


def _json_list_value(val: Any) -> list[Any]:
    if val is None:
        return []
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


@app.get("/api/data/unified")
async def data_unified(request: Request):
    """Unified paginated view: web-scraped signals + integration_records with shared dynamic columns."""
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    qp = request.query_params
    try:
        page = max(1, int(qp.get("page") or "1"))
        page_size = min(100, max(1, int(qp.get("page_size") or "50")))
    except ValueError:
        page, page_size = 1, 50
    offset = (page - 1) * page_size
    dataset = (qp.get("dataset") or "all").lower()
    if dataset not in ("all", "signals", "internal"):
        dataset = "all"
    search_scope = (qp.get("search_scope") or "all").lower()
    if search_scope not in ("all", "signals", "internal"):
        search_scope = "all"
    q = (qp.get("q") or "").strip()
    product_id = (qp.get("product_id") or "").strip()
    integration_slug = (qp.get("integration_slug") or "").strip()
    source = (qp.get("source") or "").strip()
    date_from = (qp.get("date_from") or "").strip()
    date_to = (qp.get("date_to") or "").strip()
    polarity = (qp.get("polarity") or "").strip()
    sentiment = (qp.get("sentiment") or "").strip()
    stream_name = (qp.get("stream_name") or "").strip()
    attr_key = (qp.get("attr_key") or "").strip()
    attr_value = (qp.get("attr_value") or "").strip()

    from psycopg2 import sql as pgsql

    schema = _schema_from_request(request)
    sch = pgsql.Identifier(schema)
    like = _ilike_pattern(q) if q else None

    def scope_applies_signals() -> bool:
        if not q:
            return False
        return search_scope in ("all", "signals")

    def scope_applies_internal() -> bool:
        if not q:
            return False
        return search_scope in ("all", "internal")

    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_product_domain(cur, schema)
                _ensure_integration_domain(cur, schema)
                conn.commit()

                sig_conds: list[str] = []
                sig_params: list[Any] = []
                if product_id:
                    sig_conds.append("s.product_id = %s")
                    sig_params.append(product_id)
                if integration_slug:
                    sig_conds.append("s.integration_slug = %s")
                    sig_params.append(integration_slug)
                if source:
                    sig_conds.append("s.source ILIKE %s")
                    sig_params.append(_ilike_pattern(source))
                if date_from:
                    sig_conds.append("s.scraped_at >= %s::timestamptz")
                    sig_params.append(date_from)
                if date_to:
                    sig_conds.append("s.scraped_at <= %s::timestamptz")
                    sig_params.append(date_to)
                if polarity:
                    sig_conds.append("s.polarity = %s")
                    sig_params.append(polarity)
                if sentiment:
                    sig_conds.append("s.sentiment = %s")
                    sig_params.append(sentiment)
                if attr_key and attr_value:
                    sig_conds.append("(s.metadata->>%s = %s)")
                    sig_params.extend([attr_key, attr_value])
                if q and scope_applies_signals():
                    sig_conds.append(
                        "("
                        "s.title ILIKE %s ESCAPE '\\' OR s.content ILIKE %s ESCAPE '\\' OR "
                        "s.author ILIKE %s ESCAPE '\\' OR COALESCE(s.source,'') ILIKE %s ESCAPE '\\' OR "
                        "COALESCE(s.url,'') ILIKE %s ESCAPE '\\' OR COALESCE(s.customer,'') ILIKE %s ESCAPE '\\' OR "
                        "COALESCE(s.metadata::text,'') ILIKE %s ESCAPE '\\'"
                        ")"
                    )
                    for _ in range(7):
                        sig_params.append(like)

                ir_conds: list[str] = []
                ir_params: list[Any] = []
                if product_id:
                    ir_conds.append("ir.product_id = %s")
                    ir_params.append(product_id)
                if integration_slug:
                    ir_conds.append("ir.integration_slug = %s")
                    ir_params.append(integration_slug)
                if stream_name:
                    ir_conds.append("ir.stream_name ILIKE %s")
                    ir_params.append(_ilike_pattern(stream_name))
                if date_from:
                    ir_conds.append("ir.synced_at >= %s::timestamptz")
                    ir_params.append(date_from)
                if date_to:
                    ir_conds.append("ir.synced_at <= %s::timestamptz")
                    ir_params.append(date_to)
                if attr_key and attr_value:
                    ir_conds.append("(ir.mapped_payload->>%s = %s)")
                    ir_params.extend([attr_key, attr_value])
                if q and scope_applies_internal():
                    ir_conds.append(
                        "("
                        "ir.title ILIKE %s ESCAPE '\\' OR ir.body ILIKE %s ESCAPE '\\' OR "
                        "COALESCE(ir.author,'') ILIKE %s ESCAPE '\\' OR ir.integration_slug ILIKE %s ESCAPE '\\' OR "
                        "COALESCE(ir.source_id,'') ILIKE %s ESCAPE '\\' OR COALESCE(ir.url,'') ILIKE %s ESCAPE '\\' OR "
                        "COALESCE(ir.mapped_payload::text,'') ILIKE %s ESCAPE '\\'"
                        ")"
                    )
                    for _ in range(7):
                        ir_params.append(like)

                sig_where = (" AND " + " AND ".join(sig_conds)) if sig_conds else ""
                ir_where = (" AND " + " AND ".join(ir_conds)) if ir_conds else ""
                sig_where_sql = pgsql.SQL(sig_where) if sig_where else pgsql.SQL("")
                ir_where_sql = pgsql.SQL(ir_where) if ir_where else pgsql.SQL("")

                count_sig = 0
                count_ir = 0
                if dataset in ("all", "signals"):
                    cur.execute(
                        pgsql.SQL("SELECT COUNT(*) FROM {sch}.signals s WHERE 1=1").format(sch=sch) + sig_where_sql,
                        tuple(sig_params),
                    )
                    count_sig = int(cur.fetchone()[0] or 0)
                if dataset in ("all", "internal"):
                    cur.execute(
                        pgsql.SQL("SELECT COUNT(*) FROM {sch}.integration_records ir WHERE 1=1").format(sch=sch)
                        + ir_where_sql,
                        tuple(ir_params),
                    )
                    count_ir = int(cur.fetchone()[0] or 0)
                total = (count_sig + count_ir) if dataset == "all" else (count_sig if dataset == "signals" else count_ir)

                need_sig = dataset in ("all", "signals")
                need_ir = dataset in ("all", "internal")

                sig_sql = (
                    pgsql.SQL(
                        """
                        SELECT
                            'signal'::text AS row_kind,
                            s.id::text AS row_id,
                            s.scraped_at AS occurred_at,
                            s.product_id,
                            COALESCE(p.name, s.product_id) AS product_name,
                            COALESCE(s.source, 'Web scrape') AS src,
                            COALESCE(s.title, '') AS title,
                            LEFT(COALESCE(s.content, ''), 600) AS preview,
                            COALESCE(s.author, '') AS author,
                            COALESCE(s.url, '') AS url,
                            (
                                COALESCE(s.metadata, '{{}}'::jsonb)
                                || jsonb_build_object(
                                    'sentiment', to_jsonb(COALESCE(s.sentiment, '')),
                                    'polarity', to_jsonb(COALESCE(s.polarity, '')),
                                    'scrape_id', to_jsonb(COALESCE(s.scrape_id::text, '')),
                                    'integration_slug', to_jsonb(COALESCE(s.integration_slug::text, '')),
                                    'engagement', to_jsonb(s.engagement),
                                    'tags', COALESCE(to_jsonb(s.tags), '[]'::jsonb)
                                )
                            ) AS extras
                        FROM {sch}.signals s
                        LEFT JOIN {sch}.products p ON p.id = s.product_id
                        WHERE 1=1
                        """
                    ).format(sch=sch)
                    + sig_where_sql
                )

                ir_sql = (
                    pgsql.SQL(
                        """
                        SELECT
                            'internal'::text AS row_kind,
                            ir.id::text AS row_id,
                            ir.synced_at AS occurred_at,
                            ir.product_id,
                            COALESCE(p2.name, ir.product_id) AS product_name,
                            ir.integration_slug AS src,
                            COALESCE(ir.title, '') AS title,
                            LEFT(COALESCE(ir.body, ''), 600) AS preview,
                            COALESCE(ir.author, '') AS author,
                            COALESCE(ir.url, '') AS url,
                            (
                                COALESCE(ir.mapped_payload, '{{}}'::jsonb)
                                || jsonb_build_object(
                                    'stream_name', to_jsonb(ir.stream_name),
                                    'source_id', to_jsonb(COALESCE(ir.source_id, ''))
                                )
                            ) AS extras
                        FROM {sch}.integration_records ir
                        LEFT JOIN {sch}.products p2 ON p2.id = ir.product_id
                        WHERE 1=1
                        """
                    ).format(sch=sch)
                    + ir_where_sql
                )

                if need_sig and need_ir:
                    union_sql = sig_sql + pgsql.SQL(" UNION ALL ") + ir_sql
                    list_params: list[Any] = [*sig_params, *ir_params]
                elif need_sig:
                    union_sql = sig_sql
                    list_params = list(sig_params)
                elif need_ir:
                    union_sql = ir_sql
                    list_params = list(ir_params)
                else:
                    return JSONResponse(
                        {
                            "ok": True,
                            "page": page,
                            "page_size": page_size,
                            "total": 0,
                            "dynamic_columns": [],
                            "rows": [],
                        }
                    )

                outer = (
                    pgsql.SQL("SELECT * FROM (")
                    + union_sql
                    + pgsql.SQL(") u ORDER BY u.occurred_at DESC NULLS LAST LIMIT %s OFFSET %s")
                )
                cur.execute(outer, tuple(list_params) + (page_size, offset))
                colnames = [d[0] for d in (cur.description or [])]
                raw_rows = cur.fetchall() or []

                rows_out: list[dict[str, Any]] = []
                max_dyn = 40

                for tup in raw_rows:
                    row = dict(zip(colnames, tup))
                    ex = row.get("extras")
                    if isinstance(ex, str):
                        try:
                            ex = json.loads(ex)
                        except Exception:
                            ex = {}
                    elif ex is None:
                        ex = {}
                    elif not isinstance(ex, dict):
                        ex = {}
                    oa = row.get("occurred_at")
                    pv = row.get("preview")
                    if row.get("row_kind") == "internal" and pv:
                        pv = _integration_preview_plain(pv, 600)
                    rows_out.append(
                        {
                            "row_kind": row.get("row_kind"),
                            "row_id": row.get("row_id"),
                            "occurred_at": oa.isoformat() if hasattr(oa, "isoformat") else oa,
                            "product_id": row.get("product_id"),
                            "product_name": row.get("product_name"),
                            "src": row.get("src"),
                            "title": row.get("title"),
                            "preview": pv,
                            "author": row.get("author"),
                            "url": row.get("url"),
                            "extras": ex,
                        }
                    )

                dyn_keys: set[str] = set()
                for r in rows_out:
                    for k in (r.get("extras") or {}):
                        dyn_keys.add(str(k))
                dynamic_columns = sorted(dyn_keys)[:max_dyn]

                return JSONResponse(
                    {
                        "ok": True,
                        "page": page,
                        "page_size": page_size,
                        "total": total,
                        "dataset": dataset,
                        "search_scope": search_scope,
                        "dynamic_columns": dynamic_columns,
                        "rows": rows_out,
                    }
                )
    except Exception as e:
        log.exception("data_unified failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


def _insert_scrape_run(schema: str, scrape_id: str, body: CreateScrapeBody) -> None:
    """Insert a scrape run record into Supabase."""
    from psycopg2 import sql as pgsql
    with _wd_conn() as conn:
        with conn.cursor() as cur:
            # Store source counts in metadata JSONB (not separate columns in schema)
            meta = json.dumps({
                "free_source_count": len(body.free_sources),
                "paid_source_count": len(body.paid_sources),
                "free_sources": body.free_sources,
                "paid_sources": body.paid_sources,
                "captcha_allowed_domains": body.captcha_allowed_domains,
                "captcha_blocked_domains": body.captcha_blocked_domains,
                "preflight_url_count": len(body.preflight_urls),
                "search_query": body.search_query,
            })
            cur.execute(
                pgsql.SQL(
                    """
                    INSERT INTO {schema}.scrapes
                        (id, product_id, name, status,
                         keywords, exclusions,
                         language, region, date_range, incremental,
                         dedup_exclude_seen, dedup_refetch_edited,
                         schedule_mode, run_at, timezone, cron_expr,
                         notify_email, notify_slack, notify_webhook,
                         metadata, started_at)
                    VALUES (%s, %s, %s, 'running',
                            %s, %s,
                            %s, %s, %s, %s,
                            %s, %s,
                            %s, %s::time, %s, %s,
                            %s, %s, %s,
                            %s::jsonb, now())
                    ON CONFLICT (id) DO NOTHING
                    """
                ).format(schema=pgsql.Identifier(schema)),
                (
                    scrape_id,
                    body.product_id,
                    body.search_query or f"Scrape {scrape_id[:8]}",
                    body.keywords or [],
                    body.exclusions or [],
                    body.language,
                    body.region,
                    body.date_range,
                    body.incremental,
                    body.dedup_exclude_seen,
                    body.dedup_refetch_edited,
                    body.schedule_mode,
                    body.run_at or "09:00",
                    body.timezone,
                    body.cron_expr,
                    body.notify_email,
                    body.notify_slack,
                    body.notify_webhook,
                    meta,
                ),
            )


async def _run_scrape_job(schema: str, scrape_id: str, body: CreateScrapeBody) -> None:
    """Background task: run the AI web scraper and update Supabase."""
    from psycopg2 import sql as pgsql
    try:
        from ai_web_scraper import ai_web_scraper as _scrape
    except ImportError as e:
        log.error(f"ai_web_scraper import failed: {e}")
        return

    output_file = f"scrape_{scrape_id}.json"
    hl = _scrape_headless_from_env()
    log.info(f"[{scrape_id}] Starting scrape job — query: {body.search_query!r} (Chrome headless={hl})")
    if not hl:
        log.info(f"[{scrape_id}] Chrome window should appear — if startup hangs, quit Google Chrome and retry, or set SCRAPER_HEADLESS=1")

    try:
        result = await _scrape(
            query=body.search_query,
            output_filename=output_file,
            max_pages=body.max_pages,
            headless=hl,
            use_filters=True,
            intensity=body.intensity,
            keywords=body.keywords,
            exclusions=body.exclusions,
            free_sources=body.free_sources,
            paid_sources=body.paid_sources,
            captcha_allowed_domains=body.captcha_allowed_domains,
            captcha_blocked_domains=body.captcha_blocked_domains,
            preflight_urls=body.preflight_urls,
            use_official_apis=body.use_official_apis,
            pagination_enabled=body.pagination_enabled,
            dedup_exclude_seen=body.dedup_exclude_seen,
            dedup_refetch_edited=body.dedup_refetch_edited,
            # Phase 3.1: disable legacy direct signal insertion in scraper.
            # We ingest through canonical phase-3 path below.
            product_id=None,
            scrape_id=None,
            workspace_schema=schema,
        )
        log.info(f"[{scrape_id}] Scrape complete (raw extract): {result}")

        # Canonical phase-3 ingest from scrape output JSON
        ing_stats = {
            "processed": 0,
            "novel": 0,
            "duplicate": 0,
            "errors": 0,
        }
        output_path = Path(__file__).parent / output_file
        pages = []
        if output_path.exists():
            try:
                pages = json.loads(output_path.read_text(encoding="utf-8"))
            except Exception as read_err:
                log.warning(f"[{scrape_id}] Could not read scrape output for phase-3 ingest: {read_err}")

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_product_domain(cur, schema)
                for page in (pages or []):
                    page_url = str(page.get("url") or "").strip()
                    host = ""
                    try:
                        host = urlparse(page_url).netloc.replace("www.", "")
                    except Exception:
                        host = ""
                    page_data = page.get("data") or {}
                    items = page_data.get("items") if isinstance(page_data, dict) else []
                    if not isinstance(items, list):
                        continue
                    for it in items:
                        if not isinstance(it, dict):
                            continue
                        content = normalize_text(str(it.get("text") or it.get("content") or ""))
                        if not content:
                            continue
                        ing_stats["processed"] += 1
                        try:
                            signal_body = IngestSignalBody(
                                product_id=body.product_id,
                                scrape_id=scrape_id,
                                source=host or "web",
                                source_id=str(it.get("id") or it.get("source_id") or "") or None,
                                author=str(it.get("author") or "") or None,
                                url=page_url or None,
                                title=str(it.get("title") or "") or None,
                                content=content,
                                lang=str(it.get("lang") or "en") or None,
                                sentiment=str(it.get("sentiment") or "") or None,
                                sentiment_score=(float(it.get("confidence")) if it.get("confidence") is not None else None),
                                polarity=str(it.get("type") or "") or None,
                                engagement=(int(it.get("engagement") or 0) if str(it.get("engagement") or "").strip() else 0),
                                internal=False,
                                metadata={
                                    "rating": it.get("rating"),
                                    "scale": it.get("scale"),
                                    "date": it.get("date"),
                                    "phase3_ingested_from": "scrape_output",
                                },
                            )
                            out = await _phase3_ingest_signal_with_cursor(cur, schema, signal_body, workspace_id=None)
                            dec = ((out or {}).get("result") or {}).get("decision")
                            if dec == "duplicate":
                                ing_stats["duplicate"] += 1
                            else:
                                ing_stats["novel"] += 1
                        except Exception as item_err:
                            ing_stats["errors"] += 1
                            log.warning(f"[{scrape_id}] phase-3 ingest item failed: {item_err}")

                # Final scrape status update now that canonical ingest is done.
                cur.execute(
                    pgsql.SQL(
                        """
                        UPDATE {schema}.scrapes
                        SET status='completed',
                            ended_at=now(),
                            total_signals=%s,
                            dedup_excluded=%s,
                            metadata = COALESCE(metadata, '{{}}'::jsonb) || %s::jsonb
                        WHERE id=%s
                        """
                    ).format(schema=pgsql.Identifier(schema)),
                    (
                        int(ing_stats["novel"]),
                        int(ing_stats["duplicate"]),
                        json.dumps({"phase3_ingest": ing_stats}),
                        scrape_id,
                    ),
                )
                conn.commit()

        result["signals_pushed"] = int(ing_stats["novel"])
        result["ingest_stats"] = {
            "inserted": int(ing_stats["novel"]),
            "skipped_duplicate": int(ing_stats["duplicate"]),
            "errors": int(ing_stats["errors"]),
            "processed": int(ing_stats["processed"]),
        }
        log.info(f"[{scrape_id}] Canonical phase-3 ingest done: {result['ingest_stats']}")
    except Exception as e:
        log.exception(f"[{scrape_id}] Scrape failed: {e}")
        # Update status to failed
        try:
            from psycopg2 import sql as pgsql
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        pgsql.SQL(
                            "UPDATE {schema}.scrapes SET status='failed', ended_at=now() WHERE id=%s"
                        ).format(schema=pgsql.Identifier(schema)),
                        (scrape_id,),
                    )
        except Exception:
            pass


def _schedule_mode_to_cron(body: CreateScrapeBody) -> str | None:
    """Convert wizard schedule mode to a cron expression, or None for one-off."""
    mode = body.schedule_mode
    hh, mm = (body.run_at.split(":") + ["00"])[:2]
    if mode == "Recurring — daily":
        return f"{mm} {hh} * * *"
    if mode == "Recurring — weekly":
        return f"{mm} {hh} * * 1"
    if mode == "Recurring — monthly":
        return f"{mm} {hh} 1 * *"
    if mode == "Custom cron":
        return body.cron_expr
    return None


# ─── DLT integration helpers/endpoints ────────────────────────────────────────

def _integration_catalog():
    from dlt_integrations import INTEGRATION_CATALOG
    return INTEGRATION_CATALOG


def _integration_by_slug(slug: str) -> dict[str, Any] | None:
    return next((i for i in _integration_catalog() if i["slug"] == slug), None)


def _safe_json(v: Any, default):
    if v is None:
        return default
    if isinstance(v, (dict, list)):
        return v
    try:
        return json.loads(v)
    except Exception:
        return default


def _sql_safe_name(value: str, fallback: str = "records") -> str:
    name = re.sub(r"[^a-zA-Z0-9_]+", "_", (value or "").strip().lower()).strip("_")
    if not name:
        name = fallback
    if name[0].isdigit():
        name = f"t_{name}"
    return name[:60]


def _ensure_integration_tables(cur, schema: str) -> bool:
    """Ensure integration-only tables without running unrelated product migrations."""
    from psycopg2 import sql as pgsql

    cur.execute("SELECT to_regclass(%s)", (f"{schema}.integrations",))
    if cur.fetchone()[0] is None:
        return False
    s = pgsql.Identifier(schema)
    cur.execute(
        pgsql.SQL(
            """
            CREATE TABLE IF NOT EXISTS {s}.integration_sync_runs (
                id                TEXT PRIMARY KEY,
                integration_slug  TEXT NOT NULL REFERENCES {s}.integrations(slug) ON DELETE CASCADE,
                status            TEXT NOT NULL DEFAULT 'queued',
                mode              TEXT DEFAULT 'manual',
                dry_run           BOOLEAN DEFAULT false,
                rows_loaded       INT DEFAULT 0,
                rows_mapped       INT DEFAULT 0,
                error             TEXT,
                logs              JSONB DEFAULT '[]'::jsonb,
                load_info         JSONB DEFAULT '{{}}'::jsonb,
                started_at        TIMESTAMPTZ DEFAULT now(),
                ended_at          TIMESTAMPTZ
            )
            """
        ).format(s=s)
    )
    cur.execute(
        pgsql.SQL("ALTER TABLE {s}.integrations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()").format(s=s)
    )
    cur.execute(
        pgsql.SQL(
            """
            CREATE TABLE IF NOT EXISTS {s}.product_integrations (
                id               BIGSERIAL PRIMARY KEY,
                product_id       TEXT NOT NULL REFERENCES {s}.products(id) ON DELETE CASCADE,
                integration_slug TEXT NOT NULL REFERENCES {s}.integrations(slug) ON DELETE CASCADE,
                resource_key     TEXT,
                created_at       TIMESTAMPTZ DEFAULT now(),
                UNIQUE (product_id, integration_slug, resource_key)
            )
            """
        ).format(s=s)
    )
    cur.execute(
        pgsql.SQL(
            """
            CREATE TABLE IF NOT EXISTS {s}.integration_records (
                id                 BIGSERIAL PRIMARY KEY,
                product_id         TEXT REFERENCES {s}.products(id) ON DELETE SET NULL,
                integration_slug   TEXT NOT NULL REFERENCES {s}.integrations(slug) ON DELETE CASCADE,
                stream_name        TEXT NOT NULL,
                raw_schema         TEXT NOT NULL,
                raw_table          TEXT NOT NULL,
                source_id          TEXT,
                title              TEXT,
                body               TEXT,
                author             TEXT,
                url                TEXT,
                tags               TEXT[],
                mapped_payload     JSONB DEFAULT '{{}}'::jsonb,
                raw_payload        JSONB DEFAULT '{{}}'::jsonb,
                record_hash        TEXT NOT NULL,
                synced_at          TIMESTAMPTZ DEFAULT now(),
                created_at         TIMESTAMPTZ DEFAULT now(),
                updated_at         TIMESTAMPTZ DEFAULT now(),
                UNIQUE (integration_slug, stream_name, record_hash)
            )
            """
        ).format(s=s)
    )
    cur.execute(
        pgsql.SQL(
            """
            CREATE TABLE IF NOT EXISTS {s}.integration_evidence (
                id                    BIGSERIAL PRIMARY KEY,
                product_id            TEXT REFERENCES {s}.products(id) ON DELETE SET NULL,
                integration_record_id BIGINT REFERENCES {s}.integration_records(id) ON DELETE CASCADE,
                source_slug           TEXT NOT NULL,
                source_stream         TEXT NOT NULL,
                source_id             TEXT,
                title                 TEXT,
                content               TEXT,
                evidence_type         TEXT DEFAULT 'integration_record',
                metadata              JSONB DEFAULT '{{}}'::jsonb,
                created_at            TIMESTAMPTZ DEFAULT now(),
                UNIQUE (integration_record_id)
            )
            """
        ).format(s=s)
    )
    cur.execute(
        pgsql.SQL("CREATE INDEX IF NOT EXISTS {idx} ON {s}.integration_records (integration_slug, stream_name)")
        .format(idx=pgsql.Identifier(f"idx_{_sql_safe_name(schema)}_integration_records_source"), s=s)
    )
    cur.execute(
        pgsql.SQL("CREATE INDEX IF NOT EXISTS {idx} ON {s}.integration_evidence (source_slug, source_stream)")
        .format(idx=pgsql.Identifier(f"idx_{_sql_safe_name(schema)}_integration_evidence_source"), s=s)
    )
    return True


def _ensure_integration_raw_catalog(cur, slug: str, source_catalog: list[dict[str, Any]] | None) -> tuple[str, list[dict[str, str]]]:
    """Create Airbyte-like raw source schema/tables, e.g. dlt_jira.issues."""
    from psycopg2 import sql as pgsql
    from dlt_integrations import DEFAULT_SOURCE_CATALOGS

    raw_schema = f"dlt_{_sql_safe_name(slug)}"
    catalog = source_catalog or DEFAULT_SOURCE_CATALOGS.get(slug) or [{"name": "records", "destination_table": "records"}]
    cur.execute(pgsql.SQL("CREATE SCHEMA IF NOT EXISTS {raw}").format(raw=pgsql.Identifier(raw_schema)))
    streams: list[dict[str, str]] = []
    for stream in catalog:
        stream_name = _sql_safe_name(stream.get("name") or stream.get("destination_table") or "records")
        table_name = _sql_safe_name(stream.get("destination_table") or stream_name)
        cur.execute(
            pgsql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {raw}.{table} (
                    id               BIGSERIAL PRIMARY KEY,
                    integration_slug TEXT NOT NULL,
                    stream_name      TEXT NOT NULL,
                    source_id        TEXT,
                    record_hash      TEXT NOT NULL,
                    raw_payload      JSONB NOT NULL DEFAULT '{{}}'::jsonb,
                    synced_at        TIMESTAMPTZ DEFAULT now(),
                    created_at       TIMESTAMPTZ DEFAULT now(),
                    updated_at       TIMESTAMPTZ DEFAULT now(),
                    UNIQUE (record_hash)
                )
                """
            ).format(raw=pgsql.Identifier(raw_schema), table=pgsql.Identifier(table_name))
        )
        streams.append({"stream": stream_name, "table": table_name})
    return raw_schema, streams


def _record_identity(record: dict[str, Any]) -> str:
    for key in ("key", "id", "uuid", "source_id"):
        value = record.get(key)
        if value is not None:
            return str(value)
    return ""


def _upsert_raw_record(cur, raw_schema: str, table_name: str, slug: str, stream_name: str, record: dict[str, Any], record_hash: str):
    from psycopg2 import sql as pgsql

    cur.execute(
        pgsql.SQL(
            """
            INSERT INTO {raw}.{table}
                (integration_slug, stream_name, source_id, record_hash, raw_payload, synced_at, updated_at)
            VALUES (%s, %s, %s, %s, %s::jsonb, now(), now())
            ON CONFLICT (record_hash) DO UPDATE SET
                raw_payload=EXCLUDED.raw_payload,
                synced_at=now(),
                updated_at=now()
            """
        ).format(raw=pgsql.Identifier(raw_schema), table=pgsql.Identifier(table_name)),
        (slug, stream_name, _record_identity(record), record_hash, json.dumps(record)),
    )


def _normalize_mapping_rows(rows: list[tuple[str, str]]) -> list[dict[str, str]]:
    from dlt_integrations import normalize_mapping

    seen: set[tuple[str, str]] = set()
    out: list[dict[str, str]] = []
    for source, target in rows:
        source, target = normalize_mapping(source, target)
        if not source or not target or (source, target) in seen:
            continue
        seen.add((source, target))
        out.append({"source_path": source, "target_path": target})
    return out


def _default_disconnected_integration_config(slug: str) -> dict[str, Any]:
    """Fresh catalog-shaped config after a hard disconnect (no credentials)."""
    from dlt_integrations import DEFAULT_SOURCE_CATALOGS, DEFAULT_SOURCE_SCHEMAS

    item = next((x for x in _integration_catalog() if x["slug"] == slug), {})
    return {
        "sync_frequency": "15m",
        "paused": True,
        "retention_policy": "90 days",
        "api_endpoint": item.get("default_endpoint", "/"),
        "settings": {
            "dedupe": True,
            "auto_promote": False,
            "ai_classifier": True,
            "redact_pii": True,
        },
        "source_schema": list(DEFAULT_SOURCE_SCHEMAS.get(slug, [])),
        "source_catalog": json.loads(json.dumps(DEFAULT_SOURCE_CATALOGS.get(slug, []))),
    }


def _reseed_integration_slug(cur, schema: str, slug: str) -> None:
    """Default field mappings + resources for one slug (after row deletes)."""
    from psycopg2 import sql as pgsql
    from dlt_integrations import DEFAULT_FIELD_MAPPINGS, DEFAULT_RESOURCES, normalize_mapping

    s = pgsql.Identifier(schema)
    for src, tgt in DEFAULT_FIELD_MAPPINGS.get(slug, []):
        src, tgt = normalize_mapping(src, tgt)
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.integration_field_mappings (integration_slug, source_path, target_path)
                VALUES (%s, %s, %s)
                ON CONFLICT DO NOTHING
                """
            ).format(s=s),
            (slug, src, tgt),
        )
    for r in DEFAULT_RESOURCES.get(slug, []):
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.integration_resources
                    (integration_slug, resource_kind, external_id, name, item_count, sync_enabled, pinned, metadata)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                ON CONFLICT (integration_slug, resource_kind, external_id) DO NOTHING
                """
            ).format(s=s),
            (
                slug,
                "projects" if slug == "jira" else "resources",
                r.get("external_id"),
                r.get("name"),
                r.get("count", 0),
                r.get("sync_enabled", True),
                r.get("pinned", False),
                json.dumps(r.get("metadata") or {}),
            ),
        )


def _purge_integration_workspace(cur, schema: str, slug: str) -> None:
    """Remove all workspace data for an integration, including the raw dlt_* schema."""
    from psycopg2 import sql as pgsql

    s = pgsql.Identifier(schema)
    raw_schema = f"dlt_{_sql_safe_name(slug)}"
    raw_ident = pgsql.Identifier(raw_schema)

    cur.execute(pgsql.SQL("DELETE FROM {s}.integration_sync_runs WHERE integration_slug=%s").format(s=s), (slug,))
    cur.execute(
        pgsql.SQL(
            """
            DELETE FROM {s}.integration_evidence
            WHERE source_slug=%s
               OR integration_record_id IN (SELECT id FROM {s}.integration_records WHERE integration_slug=%s)
            """
        ).format(s=s),
        (slug, slug),
    )
    cur.execute(pgsql.SQL("DELETE FROM {s}.integration_records WHERE integration_slug=%s").format(s=s), (slug,))
    cur.execute(pgsql.SQL("DELETE FROM {s}.integration_field_mappings WHERE integration_slug=%s").format(s=s), (slug,))
    cur.execute(pgsql.SQL("DELETE FROM {s}.integration_resources WHERE integration_slug=%s").format(s=s), (slug,))
    cur.execute(pgsql.SQL("DELETE FROM {s}.product_integrations WHERE integration_slug=%s").format(s=s), (slug,))
    cur.execute("SELECT to_regclass(%s)", (f"{schema}.integration_events",))
    if cur.fetchone()[0]:
        cur.execute(pgsql.SQL("DELETE FROM {s}.integration_events WHERE integration_slug=%s").format(s=s), (slug,))
    cur.execute(pgsql.SQL("DROP SCHEMA IF EXISTS {raw} CASCADE").format(raw=raw_ident))


def _ensure_integration_domain(cur, schema: str):
    """Seed integration catalog/default resources/mappings for this workspace."""
    from psycopg2 import sql as pgsql
    from dlt_integrations import DEFAULT_FIELD_MAPPINGS, DEFAULT_RESOURCES, DEFAULT_SOURCE_CATALOGS, DEFAULT_SOURCE_SCHEMAS, normalize_mapping

    if not _ensure_integration_tables(cur, schema):
        _ensure_product_domain(cur, schema)
    s = pgsql.Identifier(schema)
    slugs = [item["slug"] for item in _integration_catalog()]
    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.integrations WHERE slug = ANY(%s)").format(s=s), (slugs,))
    seeded_integrations = cur.fetchone()[0] or 0
    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.integration_field_mappings WHERE integration_slug = ANY(%s)").format(s=s), (slugs,))
    seeded_mappings = cur.fetchone()[0] or 0
    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.integration_resources WHERE integration_slug = ANY(%s)").format(s=s), (slugs,))
    seeded_resources = cur.fetchone()[0] or 0
    if seeded_integrations >= len(slugs) and seeded_mappings >= len(slugs) and seeded_resources >= len(slugs):
        return
    for item in _integration_catalog():
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.integrations
                    (slug, name, category, auth_method, scopes, config)
                VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                ON CONFLICT (slug) DO UPDATE SET
                    name=EXCLUDED.name,
                    category=EXCLUDED.category,
                    auth_method=COALESCE({s}.integrations.auth_method, EXCLUDED.auth_method),
                    config=EXCLUDED.config || COALESCE({s}.integrations.config, '{{}}'::jsonb)
                """
            ).format(s=s),
            (
                item["slug"],
                item["name"],
                item.get("cat"),
                item.get("auth_method") or "api_token",
                [],
                json.dumps({
                    "sync_frequency": "15m",
                    "paused": False,
                    "retention_policy": "90 days",
                    "api_endpoint": item.get("default_endpoint", "/"),
                    "settings": {
                        "dedupe": True,
                        "auto_promote": False,
                        "ai_classifier": True,
                        "redact_pii": True,
                    },
                    "source_schema": DEFAULT_SOURCE_SCHEMAS.get(item["slug"], []),
                    "source_catalog": DEFAULT_SOURCE_CATALOGS.get(item["slug"], []),
                }),
            ),
        )
        cur.execute(
            pgsql.SQL(
                """
                UPDATE {s}.integrations
                SET config=jsonb_set(COALESCE(config, '{{}}'::jsonb), '{{source_schema}}', %s::jsonb, true)
                WHERE slug=%s
                  AND (
                    NOT (COALESCE(config, '{{}}'::jsonb) ? 'source_schema')
                    OR jsonb_typeof(config->'source_schema') <> 'array'
                    OR CASE
                        WHEN jsonb_typeof(config->'source_schema') = 'array'
                        THEN jsonb_array_length(config->'source_schema')
                        ELSE 0
                      END = 0
                  )
                """
            ).format(s=s),
            (json.dumps(DEFAULT_SOURCE_SCHEMAS.get(item["slug"], [])), item["slug"]),
        )
        cur.execute(
            pgsql.SQL(
                """
                UPDATE {s}.integrations
                SET config=jsonb_set(COALESCE(config, '{{}}'::jsonb), '{{source_catalog}}', %s::jsonb, true)
                WHERE slug=%s
                  AND (
                    NOT (COALESCE(config, '{{}}'::jsonb) ? 'source_catalog')
                    OR jsonb_typeof(config->'source_catalog') <> 'array'
                    OR CASE
                        WHEN jsonb_typeof(config->'source_catalog') = 'array'
                        THEN jsonb_array_length(config->'source_catalog')
                        ELSE 0
                      END = 0
                  )
                """
            ).format(s=s),
            (json.dumps(DEFAULT_SOURCE_CATALOGS.get(item["slug"], [])), item["slug"]),
        )
        cur.execute(
            pgsql.SQL(
                """
                UPDATE {s}.integrations
                SET config=jsonb_set(COALESCE(config, '{{}}'::jsonb), '{{api_endpoint}}', %s::jsonb, true)
                WHERE slug=%s
                  AND NOT (COALESCE(config, '{{}}'::jsonb) ? 'api_endpoint')
                """
            ).format(s=s),
            (json.dumps(item.get("default_endpoint", "/")), item["slug"]),
        )
        for src, tgt in DEFAULT_FIELD_MAPPINGS.get(item["slug"], []):
            src, tgt = normalize_mapping(src, tgt)
            cur.execute(
                pgsql.SQL(
                    """
                    INSERT INTO {s}.integration_field_mappings
                        (integration_slug, source_path, target_path)
                    VALUES (%s, %s, %s)
                    ON CONFLICT DO NOTHING
                    """
                ).format(s=s),
                (item["slug"], src, tgt),
            )
        for r in DEFAULT_RESOURCES.get(item["slug"], []):
            cur.execute(
                pgsql.SQL(
                    """
                    INSERT INTO {s}.integration_resources
                        (integration_slug, resource_kind, external_id, name, item_count, sync_enabled, pinned, metadata)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    ON CONFLICT (integration_slug, resource_kind, external_id) DO NOTHING
                    """
                ).format(s=s),
                (
                    item["slug"],
                    "projects" if item["slug"] == "jira" else "resources",
                    r.get("external_id"),
                    r.get("name"),
                    r.get("count", 0),
                    r.get("sync_enabled", True),
                    r.get("pinned", False),
                    json.dumps(r.get("metadata") or {}),
                ),
            )


def _fmt_last_sync_short(ts: Any) -> str:
    """Human-readable last sync for integrations list (en-US style)."""
    if not ts:
        return "—"
    if isinstance(ts, str):
        try:
            t = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except Exception:
            return "—"
    else:
        t = ts
    try:
        return t.strftime("%b %d, %I:%M %p")
    except Exception:
        return "—"


def _integration_operational_stats(cur, schema: str, slug: str) -> dict[str, Any]:
    """Counts + health derived from integration_records and integration_sync_runs."""
    from psycopg2 import sql as pgsql

    sch = pgsql.Identifier(schema)
    hour_cap = 5000

    cur.execute(
        pgsql.SQL(
            """
            SELECT COUNT(*) FROM {sch}.integration_records
            WHERE integration_slug = %s
              AND (synced_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date
            """
        ).format(sch=sch),
        (slug,),
    )
    events_today = int(cur.fetchone()[0] or 0)

    cur.execute(
        pgsql.SQL(
            """
            SELECT COUNT(*) FROM {sch}.integration_records
            WHERE integration_slug = %s AND synced_at >= NOW() - INTERVAL '1 hour'
            """
        ).format(sch=sch),
        (slug,),
    )
    hour_used = int(cur.fetchone()[0] or 0)
    rate_pct = min(100.0, (hour_used / float(hour_cap)) * 100.0) if hour_cap else 0.0

    cur.execute(
        pgsql.SQL(
            """
            SELECT COUNT(*) FILTER (WHERE status = 'completed'),
                   COUNT(*) FILTER (WHERE status = 'failed')
            FROM {sch}.integration_sync_runs
            WHERE integration_slug = %s
              AND ended_at IS NOT NULL
              AND started_at >= NOW() - INTERVAL '30 days'
            """
        ).format(sch=sch),
        (slug,),
    )
    completed, failed = cur.fetchone()
    completed = int(completed or 0)
    failed = int(failed or 0)
    denom = completed + failed
    uptime_pct: float | None
    if denom <= 0:
        uptime_pct = None
    else:
        uptime_pct = round(100.0 * completed / denom, 2)

    cur.execute(
        pgsql.SQL(
            """
            SELECT percentile_disc(0.95) WITHIN GROUP (
              ORDER BY EXTRACT(EPOCH FROM (ended_at - started_at)) * 1000.0
            )
            FROM {sch}.integration_sync_runs
            WHERE integration_slug = %s
              AND status = 'completed'
              AND ended_at IS NOT NULL AND started_at IS NOT NULL
              AND ended_at > started_at
              AND started_at >= NOW() - INTERVAL '30 days'
            """
        ).format(sch=sch),
        (slug,),
    )
    row = cur.fetchone()
    latency_p95 = int(round(float(row[0]))) if row and row[0] is not None else None

    cur.execute(
        pgsql.SQL(
            """
            SELECT stream_name, COUNT(*)::bigint AS cnt, MAX(synced_at) AS last_at
            FROM {sch}.integration_records
            WHERE integration_slug = %s AND synced_at >= NOW() - INTERVAL '30 days'
            GROUP BY stream_name
            ORDER BY cnt DESC
            LIMIT 40
            """
        ).format(sch=sch),
        (slug,),
    )
    event_types = [
        {
            "type": (r[0] or "record"),
            "direction": "inbound",
            "count_30d": int(r[1] or 0),
            "last_at": r[2].isoformat() if r[2] else None,
        }
        for r in cur.fetchall()
    ]

    return {
        "events_today": events_today,
        "events_last_hour": hour_used,
        "rate_limit_hour_cap": hour_cap,
        "rate_limit_pct": round(rate_pct, 1),
        "uptime_30d_pct": uptime_pct,
        "latency_p95_ms": latency_p95,
        "event_types": event_types,
    }


def _load_integration_detail(cur, schema: str, slug: str) -> dict[str, Any] | None:
    from psycopg2 import sql as pgsql
    from dlt_integrations import DEFAULT_SOURCE_CATALOGS, TARGET_FIELDS, dlt_status, flatten_catalog_fields, mask_config

    s = pgsql.Identifier(schema)
    cur.execute(
        pgsql.SQL(
            """
            SELECT slug, name, category, connected, auth_method, account_ref,
                   installed_at, last_synced_at, scopes, config
            FROM {s}.integrations
            WHERE slug=%s
            """
        ).format(s=s),
        (slug,),
    )
    row = cur.fetchone()
    if not row:
        return None
    config = _safe_json(row[9], {})
    cur.execute(
        pgsql.SQL(
            """
            SELECT resource_kind, external_id, name, item_count, sync_enabled, pinned, last_synced_at, metadata
            FROM {s}.integration_resources
            WHERE integration_slug=%s
            ORDER BY pinned DESC, name ASC
            """
        ).format(s=s),
        (slug,),
    )
    resources = [
        {
            "resource_kind": r[0],
            "external_id": r[1],
            "id": r[1],
            "name": r[2],
            "count": r[3] or 0,
            "sync_enabled": bool(r[4]),
            "sync": bool(r[4]),
            "pinned": bool(r[5]),
            "last_synced_at": r[6].isoformat() if r[6] else None,
            "metadata": _safe_json(r[7], {}),
        }
        for r in cur.fetchall()
    ]
    cur.execute(
        pgsql.SQL(
            """
            SELECT p.id, p.name, p.slug, p.color, p.description,
                   (pi.product_id IS NOT NULL) AS enabled,
                   COALESCE(ir.cnt, 0) AS record_count
            FROM {s}.products p
            LEFT JOIN {s}.product_integrations pi
              ON pi.product_id=p.id
             AND pi.integration_slug=%s
             AND COALESCE(pi.resource_key, '*')='*'
            LEFT JOIN (
                SELECT product_id, COUNT(*) AS cnt
                FROM {s}.integration_records
                WHERE integration_slug=%s
                GROUP BY product_id
            ) ir ON ir.product_id=p.id
            ORDER BY p.created_at ASC
            """
        ).format(s=s),
        (slug, slug),
    )
    product_access = [
        {
            "id": r[0],
            "name": r[1],
            "slug": r[2],
            "color": r[3],
            "description": r[4],
            "enabled": bool(r[5]),
            "record_count": int(r[6] or 0),
        }
        for r in cur.fetchall()
    ]
    cur.execute(
        pgsql.SQL(
            """
            SELECT source_path, target_path
            FROM {s}.integration_field_mappings
            WHERE integration_slug=%s
            ORDER BY source_path ASC
            """
        ).format(s=s),
        (slug,),
    )
    mappings = _normalize_mapping_rows(cur.fetchall())
    cur.execute(
        pgsql.SQL(
            """
            SELECT id, status, mode, dry_run, rows_loaded, rows_mapped, error, logs, load_info, started_at, ended_at
            FROM {s}.integration_sync_runs
            WHERE integration_slug=%s
            ORDER BY started_at DESC
            LIMIT 20
            """
        ).format(s=s),
        (slug,),
    )
    runs = [
        {
            "id": r[0],
            "status": r[1],
            "mode": r[2],
            "dry_run": r[3],
            "rows_loaded": r[4],
            "rows_mapped": r[5],
            "error": r[6],
            "logs": _safe_json(r[7], []),
            "load_info": _safe_json(r[8], {}),
            "started_at": r[9].isoformat() if r[9] else None,
            "ended_at": r[10].isoformat() if r[10] else None,
        }
        for r in cur.fetchall()
    ]
    stats = _integration_operational_stats(cur, schema, slug)
    ib_uid = str(config.get("installed_by_user_id") or "").strip() or None
    ib_name = str(config.get("installed_by_name") or "").strip() or None
    ib_email = str(config.get("installed_by_email") or "").strip() or None
    return {
        "slug": row[0],
        "name": row[1],
        "cat": row[2],
        "connected": bool(row[3]),
        "auth_method": row[4],
        "account_ref": row[5],
        "installed_at": row[6].isoformat() if row[6] else None,
        "installed_by": {"id": ib_uid, "name": ib_name, "email": ib_email},
        "last_synced_at": row[7].isoformat() if row[7] else None,
        "scopes": row[8] or [],
        "config": mask_config(config),
        "sync_frequency": _normalize_sync_frequency(config.get("sync_frequency", "15m")),
        "paused": bool(config.get("paused", False)),
        "retention_policy": config.get("retention_policy", "90 days"),
        "settings": config.get("settings") or {},
        "source_schema": config.get("source_schema") or flatten_catalog_fields(DEFAULT_SOURCE_CATALOGS.get(row[0], [])),
        "source_catalog": config.get("source_catalog") or DEFAULT_SOURCE_CATALOGS.get(row[0], []),
        "target_schema": [{"path": f} for f in TARGET_FIELDS],
        "resources": resources,
        "product_access": product_access,
        "field_mappings": mappings,
        "sync_runs": runs,
        "dlt": dlt_status(),
        "stats": stats,
    }


def _run_integration_sync(schema: str, slug: str, run_id: str, dry_run: bool = False, limit: int = 1000):
    """Run DLT extraction and Prism mapping for any configured integration."""
    from psycopg2 import sql as pgsql
    from dlt_integrations import (
        DEFAULT_FIELD_MAPPINGS,
        collect_source_schema,
        dlt_materialize_records,
        fetch_github_issues,
        fetch_gitlab_issues,
        fetch_jira_issues,
        fetch_generic_records,
        fetch_posthog_events,
        fetch_sentry_issues,
        fetch_teams_graph_records,
        integration_primary_stream,
        integration_row_display_text,
        map_record_to_objects,
        stable_hash,
    )
    logs: list[dict[str, Any]] = []
    phase3_stats = {"processed": 0, "novel": 0, "duplicate": 0, "errors": 0}

    def add_log(level: str, msg: str):
        logs.append({"ts": datetime.now(timezone.utc).isoformat(), "level": level, "message": msg})

    try:
        s = pgsql.Identifier(schema)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                cur.execute(
                    pgsql.SQL("UPDATE {s}.integration_sync_runs SET status='running', logs=%s::jsonb WHERE id=%s").format(s=s),
                    (json.dumps(logs + [{"ts": datetime.now(timezone.utc).isoformat(), "level": "INFO", "message": "Sync started"}]), run_id),
                )
                conn.commit()

                detail = _load_integration_detail(cur, schema, slug)
                if not detail:
                    raise RuntimeError(f"Unknown integration: {slug}")
                cur.execute(pgsql.SQL("SELECT config FROM {s}.integrations WHERE slug=%s").format(s=s), (slug,))
                config = _safe_json(cur.fetchone()[0], {})

                cur.execute(
                    pgsql.SQL("SELECT external_id FROM {s}.integration_resources WHERE integration_slug=%s AND sync_enabled=true").format(s=s),
                    (slug,),
                )
                resource_ids = [r[0] for r in cur.fetchall() if r[0]]
                cur.execute(
                    pgsql.SQL("SELECT source_path, target_path FROM {s}.integration_field_mappings WHERE integration_slug=%s").format(s=s),
                    (slug,),
                )
                mapping_rows = _normalize_mapping_rows(cur.fetchall())
                mappings = [(m["source_path"], m["target_path"]) for m in mapping_rows] or DEFAULT_FIELD_MAPPINGS.get(slug, [])

                if slug == "jira":
                    add_log("INFO", f"Fetching Jira issues for {len(resource_ids)} project(s)")
                    records = fetch_jira_issues(config, resource_ids, limit=limit)
                elif slug == "github":
                    add_log(
                        "INFO",
                        f"Fetching GitHub issues ({len(resource_ids)} repo filter(s); falls back to user-visible /issues if empty)",
                    )
                    records = fetch_github_issues(config, resource_ids, limit=limit)
                elif slug == "gitlab":
                    add_log(
                        "INFO",
                        f"Fetching GitLab issues ({len(resource_ids)} project filter(s); falls back to /api/v4/issues if empty)",
                    )
                    records = fetch_gitlab_issues(config, resource_ids, limit=limit)
                elif slug == "sentry":
                    add_log("INFO", "Fetching Sentry issues for the first accessible organization (falls back to projects list)")
                    records = fetch_sentry_issues(config, resource_ids, limit=limit)
                elif slug == "posthog":
                    add_log("INFO", "Fetching PostHog project events (falls back to /api/projects/ list)")
                    records = fetch_posthog_events(config, resource_ids, limit=limit)
                elif slug == "teams":
                    add_log("INFO", "Fetching Microsoft Teams channel messages when Graph allows (falls back to joinedTeams)")
                    records = fetch_teams_graph_records(config, resource_ids, limit=limit)
                else:
                    add_log("INFO", f"Fetching {slug} records from configured REST endpoint")
                    records = fetch_generic_records(slug, config, resource_ids, limit=limit)

                materialized, load_info = dlt_materialize_records(slug, records)
                source_schema = collect_source_schema(slug, materialized)
                rows_mapped = 0
                raw_schema, raw_streams = _ensure_integration_raw_catalog(cur, slug, detail.get("source_catalog") or config.get("source_catalog") or [])
                primary_stream = integration_primary_stream(slug, raw_streams)
                add_log("INFO", f"Raw destination ready: {raw_schema}.{primary_stream['table']}")

                if not dry_run:
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT p.id
                            FROM {s}.products p
                            JOIN {s}.product_integrations pi
                              ON pi.product_id=p.id
                             AND pi.integration_slug=%s
                             AND COALESCE(pi.resource_key, '*')='*'
                            ORDER BY p.created_at ASC
                            LIMIT 1
                            """
                        ).format(s=s),
                        (slug,),
                    )
                    product_row = cur.fetchone()
                    product_id = product_row[0] if product_row else None
                    if not product_id:
                        add_log("INFO", "No product access enabled; synced records will stay source-level until a product is added.")
                    for rec in materialized:
                        mapped = map_record_to_objects(rec, mappings)
                        integration_record = mapped.get("integration_record") or {}
                        integration_evidence = mapped.get("integration_evidence") or {}
                        initiative = mapped["initiative"]
                        if slug == "stripe" and isinstance(rec, dict):
                            eid = rec.get("id")
                            if eid and str(eid).startswith("evt_") and not integration_record.get("url"):
                                integration_record = {
                                    **integration_record,
                                    "url": f"https://dashboard.stripe.com/events/{eid}",
                                }
                                mapped["integration_record"] = integration_record
                        ext_id = integration_record.get("source_id") or initiative.get("external_id") or rec.get("key") or rec.get("id")

                        def _row_txt(v: Any) -> str:
                            if v is None:
                                return ""
                            return str(v).strip()

                        disp_title, disp_body = integration_row_display_text(
                            slug, rec if isinstance(rec, dict) else {}, mapped
                        )
                        title = (
                            _row_txt(integration_evidence.get("title"))
                            or _row_txt(integration_record.get("title"))
                            or _row_txt(initiative.get("title"))
                        )
                        if not title or title == _row_txt(ext_id) or (len(title) > 60 and title.startswith("{")):
                            title = disp_title
                        content = _row_txt(integration_evidence.get("content")) or _row_txt(integration_record.get("body"))
                        if not content or (len(content) > 80 and content.startswith("{")):
                            content = (disp_body or "")[:8000]
                        if not title:
                            title = (_row_txt(ext_id) or disp_title or "record")[:500]
                        if not content:
                            content = (disp_body or "")[:8000]
                        record_hash = stable_hash(slug, primary_stream["stream"], ext_id, title, content, json.dumps(rec, sort_keys=True, default=str)[:2000])
                        tags = integration_record.get("tags") if isinstance(integration_record.get("tags"), list) else []
                        _upsert_raw_record(cur, raw_schema, primary_stream["table"], slug, primary_stream["stream"], rec, record_hash)
                        cur.execute(
                            pgsql.SQL(
                                """
                                INSERT INTO {s}.integration_records
                                    (product_id, integration_slug, stream_name, raw_schema, raw_table, source_id,
                                     title, body, author, url, tags, mapped_payload, raw_payload, record_hash,
                                     synced_at, updated_at)
                                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, now(), now())
                                ON CONFLICT (integration_slug, stream_name, record_hash) DO UPDATE SET
                                    title=EXCLUDED.title,
                                    body=EXCLUDED.body,
                                    author=EXCLUDED.author,
                                    url=EXCLUDED.url,
                                    tags=EXCLUDED.tags,
                                    mapped_payload=EXCLUDED.mapped_payload,
                                    raw_payload=EXCLUDED.raw_payload,
                                    synced_at=now(),
                                    updated_at=now()
                                RETURNING id
                                """
                            ).format(s=s),
                            (
                                product_id,
                                slug,
                                primary_stream["stream"],
                                raw_schema,
                                primary_stream["table"],
                                str(ext_id or ""),
                                title,
                                content,
                                integration_record.get("author") or initiative.get("owner"),
                                integration_record.get("url") or rec.get("self") or rec.get("url"),
                                tags,
                                json.dumps(mapped),
                                json.dumps(rec),
                                record_hash,
                            ),
                        )
                        integration_record_id = cur.fetchone()[0]
                        if title or content:
                            cur.execute(
                                pgsql.SQL(
                                    """
                                    INSERT INTO {s}.integration_evidence
                                        (product_id, integration_record_id, source_slug, source_stream, source_id,
                                         title, content, metadata)
                                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                                    ON CONFLICT (integration_record_id) DO UPDATE SET
                                        title=EXCLUDED.title,
                                        content=EXCLUDED.content,
                                        metadata=EXCLUDED.metadata
                                    """
                                ).format(s=s),
                                (
                                    product_id,
                                    integration_record_id,
                                    slug,
                                    primary_stream["stream"],
                                    str(ext_id or ""),
                                    title,
                                    content,
                                    json.dumps({"mapped": mapped, "raw_schema": raw_schema, "raw_table": primary_stream["table"]}),
                                ),
                            )
                        # Phase 3.1: canonical signal ingest for integration evidence.
                        if product_id and (title or content):
                            phase3_stats["processed"] += 1
                            try:
                                ib = IngestSignalBody(
                                    product_id=product_id,
                                    scrape_id=None,
                                    source=f"integration:{slug}",
                                    source_id=str(ext_id or "") or None,
                                    author=(integration_record.get("author") or initiative.get("owner") or None),
                                    customer=None,
                                    customer_email=None,
                                    company=None,
                                    url=(integration_record.get("url") or rec.get("self") or rec.get("url")),
                                    title=title or None,
                                    content=content or title or "",
                                    lang="en",
                                    sentiment=None,
                                    sentiment_score=None,
                                    polarity=str(integration_evidence.get("evidence_type") or "") or None,
                                    engagement=0,
                                    internal=True,
                                    metadata={
                                        "integration_slug": slug,
                                        "stream_name": primary_stream["stream"],
                                        "integration_record_id": integration_record_id,
                                        "phase3_ingested_from": "integration_sync",
                                    },
                                )
                                ing_out = asyncio.run(_phase3_ingest_signal_with_cursor(cur, schema, ib, workspace_id=None))
                                decision = ((ing_out or {}).get("result") or {}).get("decision")
                                if decision == "duplicate":
                                    phase3_stats["duplicate"] += 1
                                elif decision == "skipped_source_not_enabled":
                                    add_log("INFO", f"Skipped record {ext_id}: integration source not enabled for product {product_id}")
                                else:
                                    phase3_stats["novel"] += 1
                            except Exception as ing_err:
                                phase3_stats["errors"] += 1
                                add_log("WARN", f"Phase-3 ingest skipped for record {ext_id}: {str(ing_err)[:220]}")
                        rows_mapped += 1

                config["source_schema"] = source_schema
                config["last_load_info"] = load_info
                config["phase3_last_ingest"] = phase3_stats
                cur.execute(
                    pgsql.SQL(
                        """
                        UPDATE {s}.integrations
                        SET last_synced_at=now(), config=%s::jsonb, updated_at=now()
                        WHERE slug=%s
                        """
                    ).format(s=s),
                    (json.dumps(config), slug),
                )
                add_log(
                    "INFO",
                    f"Phase-3 ingest: processed={phase3_stats['processed']} novel={phase3_stats['novel']} duplicate={phase3_stats['duplicate']} errors={phase3_stats['errors']}",
                )
                add_log("INFO", f"DLT materialized {len(materialized)} row(s); mapped {rows_mapped}")
                cur.execute(
                    pgsql.SQL(
                        """
                        UPDATE {s}.integration_sync_runs
                        SET status='completed', rows_loaded=%s, rows_mapped=%s, logs=%s::jsonb,
                            load_info=%s::jsonb, ended_at=now()
                        WHERE id=%s
                        """
                    ).format(s=s),
                    (len(materialized), rows_mapped, json.dumps(logs), json.dumps(load_info), run_id),
                )
                conn.commit()
    except Exception as e:
        quiet_http = False
        try:
            import requests

            if isinstance(e, requests.exceptions.HTTPError) and e.response is not None:
                quiet_http = e.response.status_code in (401, 403, 404, 429)
        except Exception:
            pass
        if quiet_http:
            log.warning(
                "integration sync failed %s/%s: HTTP %s — %s",
                schema,
                slug,
                e.response.status_code,
                str(e)[:400],
            )
        elif isinstance(e, ValueError) and slug == "slack":
            log.warning("integration sync failed %s/%s — %s", schema, slug, str(e)[:900])
        else:
            log.exception("integration sync failed: %s", e)
        try:
            from psycopg2 import sql as pgsql
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    logs.append({"ts": datetime.now(timezone.utc).isoformat(), "level": "ERROR", "message": str(e)})
                    cur.execute(
                        pgsql.SQL(
                            "UPDATE {s}.integration_sync_runs SET status='failed', error=%s, logs=%s::jsonb, ended_at=now() WHERE id=%s"
                        ).format(s=pgsql.Identifier(schema)),
                        (str(e), json.dumps(logs), run_id),
                    )
                    conn.commit()
        except Exception:
            pass


@app.get("/api/integrations")
async def list_integrations(request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                conn.commit()
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT slug, name, category, connected, account_ref, last_synced_at, config
                        FROM {s}.integrations
                        ORDER BY category, name
                        """
                    ).format(s=pgsql.Identifier(schema))
                )
                rows = []
                for slug, name, cat, connected, account_ref, last_synced_at, config in cur.fetchall():
                    cfg = _safe_json(config, {})
                    rows.append({
                        "slug": slug,
                        "name": name,
                        "cat": cat,
                        "connected": bool(connected),
                        "account_ref": account_ref,
                        "synced": _fmt_last_sync_short(last_synced_at),
                        "last_synced_at": last_synced_at.isoformat() if last_synced_at else None,
                        "paused": bool(cfg.get("paused", False)),
                        "sync_frequency": _normalize_sync_frequency(cfg.get("sync_frequency", "15m")),
                    })
                return {"ok": True, "schema": schema, "integrations": rows}
    except Exception as e:
        log.exception(f"list integrations failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/integrations/{slug}")
async def get_integration(slug: str, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not _integration_by_slug(slug):
        return JSONResponse({"ok": False, "error": "Unknown integration"}, status_code=404)
    try:
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                conn.commit()
                detail = _load_integration_detail(cur, schema, slug)
                if not detail:
                    return JSONResponse({"ok": False, "error": "Integration not found"}, status_code=404)
                return {"ok": True, "integration": detail}
    except Exception as e:
        log.exception(f"get integration failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/integrations/{slug}/live-events")
async def get_integration_live_events(slug: str, request: Request, limit: int = 50):
    """Recent ingested rows for Live event stream UI."""
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not _integration_by_slug(slug):
        return JSONResponse({"ok": False, "error": "Unknown integration"}, status_code=404)
    lim = max(1, min(int(limit or 50), 100))
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                conn.commit()
                sch = pgsql.Identifier(schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, stream_name, source_id, title, body, synced_at
                        FROM {sch}.integration_records
                        WHERE integration_slug = %s
                        ORDER BY synced_at DESC NULLS LAST
                        LIMIT %s
                        """
                    ).format(sch=sch),
                    (slug, lim),
                )
                events = []
                for rid, stream_name, source_id, title, body, synced_at in cur.fetchall():
                    summary = (title or body or "").strip().replace("\n", " ")
                    if len(summary) > 220:
                        summary = summary[:217] + "…"
                    events.append(
                        {
                            "type": stream_name or "record",
                            "id": (source_id or str(rid))[:96],
                            "summary": summary or "—",
                            "ts": synced_at.isoformat() if synced_at else None,
                        }
                    )
                return {"ok": True, "events": events}
    except Exception as e:
        log.exception(f"live-events failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/integrations/{slug}/connect")
async def connect_integration(slug: str, body: IntegrationConnectBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not _integration_by_slug(slug):
        return JSONResponse({"ok": False, "error": "Unknown integration"}, status_code=404)
    try:
        from psycopg2 import sql as pgsql
        from dlt_integrations import discover_generic, discover_jira, normalize_integration_config
        catalog_item = _integration_by_slug(slug) or {}
        schema = _schema_from_request(request)
        config = {
            "account_ref": body.account_ref or body.base_url,
            "base_url": body.base_url or body.account_ref,
            "api_endpoint": body.api_endpoint or catalog_item.get("default_endpoint", "/"),
            "email": body.email,
            "api_token": body.api_token or body.api_key,
            "api_key": body.api_key or body.api_token,
            "initial_sync_window": body.initial_sync_window,
            "sync_frequency": _normalize_sync_frequency(body.sync_frequency),
            "paused": False,
            "retention_policy": "90 days",
            "settings": {
                "dedupe": True,
                "auto_promote": False,
                "ai_classifier": True,
                "redact_pii": True,
            },
        }
        config = normalize_integration_config(slug, config)
        config["sync_frequency"] = _normalize_sync_frequency(config.get("sync_frequency", "15m"))
        ident = (config.get("email") or config.get("username") or "").strip()
        secret = (config.get("api_token") or config.get("api_key") or "").strip()
        if slug == "mixpanel" and not ident:
            return JSONResponse(
                {
                    "ok": False,
                    "error": "Mixpanel requires the service account username in the Email / username field (not your login email). Pair it with the service account secret in API token. See Mixpanel: Organization or Project settings → Service Accounts.",
                },
                status_code=400,
            )
        if slug in ("jira", "confluence") and not ident:
            return JSONResponse(
                {
                    "ok": False,
                    "error": "Atlassian requires your Atlassian account email in Email / username and an API token (from id.atlassian.com) in API token — not your Atlassian password.",
                },
                status_code=400,
            )
        if slug == "zendesk" and not ident:
            return JSONResponse(
                {
                    "ok": False,
                    "error": "Zendesk requires the agent email that signs in to Support in Email / username, plus an Admin Center API token in API token.",
                },
                status_code=400,
            )
        if slug == "amplitude" and not ident:
            return JSONResponse(
                {
                    "ok": False,
                    "error": "Amplitude requires the project API key in Email / username and the secret key in API token (HTTP Basic). Use account URL https://amplitude.com (or your org’s documented API host).",
                },
                status_code=400,
            )
        if slug == "datadog" and not ident:
            return JSONResponse(
                {
                    "ok": False,
                    "error": "Datadog requires the Application key in Email / username and the API key in API token (DD-APPLICATION-KEY / DD-API-KEY). Use the regional api host, e.g. https://api.datadoghq.com or https://api.datadoghq.eu.",
                },
                status_code=400,
            )
        if slug == "datadog" and not secret:
            return JSONResponse({"ok": False, "error": "Datadog API key (API token field) is required alongside the Application key."}, status_code=400)
        try:
            discovered = discover_jira(config) if slug == "jira" else discover_generic(slug, config)
        except Exception as e:
            import requests
            if isinstance(e, requests.HTTPError):
                status = e.response.status_code if e.response is not None else None
                hint = ""
                try:
                    if e.response is not None and (e.response.text or "").strip():
                        raw = (e.response.text or "").strip()[:500]
                        try:
                            j = json.loads(raw)
                            msg = None
                            err_o = j.get("error")
                            if isinstance(err_o, dict):
                                msg = err_o.get("message") or err_o.get("status")
                            elif isinstance(err_o, str):
                                msg = j.get("error_description") or err_o
                            if not msg:
                                msg = j.get("error_description")
                            if msg:
                                hint = str(msg).strip()[:280]
                        except Exception:
                            hint = raw[:280]
                except Exception:
                    pass
                if status in (401, 403):
                    parts = [
                        f"{catalog_item.get('name', slug)} rejected the credentials (HTTP {status}).",
                        "Check the token, scopes, and account URL.",
                    ]
                    if hint:
                        parts.append(f"Vendor: {hint}")
                    if slug == "gdrive" and status == 401:
                        parts.append(
                            "The Client secret from Google Cloud is not a Bearer token. "
                            "Paste a valid access_token, or JSON with client_id, client_secret, and refresh_token from an OAuth flow with Drive scope."
                        )
                    return JSONResponse({"ok": False, "error": " ".join(parts)}, status_code=status)
                return JSONResponse(
                    {
                        "ok": False,
                        "error": f"{catalog_item.get('name', slug)} discovery failed with HTTP {status or 'error'}."
                        + (f" Vendor: {hint}" if hint else ""),
                    },
                    status_code=400,
                )
            if isinstance(e, ValueError):
                return JSONResponse({"ok": False, "error": str(e)}, status_code=400)
            if isinstance(e, requests.RequestException):
                return JSONResponse({"ok": False, "error": f"{catalog_item.get('name', slug)} discovery could not reach the account URL: {e}"}, status_code=400)
            raise
        config["source_schema"] = discovered.get("source_schema", [])
        config["source_catalog"] = discovered.get("source_catalog", [])
        config["discovery_mode"] = discovered.get("mode", "template")
        if discovered.get("sample_rows") is not None:
            config["sample_rows"] = discovered.get("sample_rows")
        if slug == "mixpanel":
            from dlt_integrations import resolve_mixpanel_project_id

            mpid = resolve_mixpanel_project_id(config)
            if mpid is not None:
                config["mixpanel_project_id"] = mpid
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                s = pgsql.Identifier(schema)
                cur.execute(
                    pgsql.SQL("SELECT installed_at, config FROM {s}.integrations WHERE slug=%s").format(s=s),
                    (slug,),
                )
                prev_row = cur.fetchone()
                prev_cfg = _safe_json(prev_row[1] if prev_row else None, {})
                if not isinstance(prev_cfg, dict):
                    prev_cfg = {}
                # Who installed this connector (per workspace). Preserve across login switches / reconnects.
                if prev_cfg.get("installed_by_user_id") or str(prev_cfg.get("installed_by_name") or "").strip():
                    config["installed_by_user_id"] = prev_cfg.get("installed_by_user_id")
                    config["installed_by_name"] = str(prev_cfg.get("installed_by_name") or "").strip()
                    config["installed_by_email"] = str(prev_cfg.get("installed_by_email") or "").strip()
                else:
                    user = _current_user(cur, request) or {}
                    uid = str(user.get("id") or "").strip()
                    em = str(user.get("email") or "").strip()
                    nm = str(user.get("name") or "").strip() or em
                    if uid or em or nm:
                        config["installed_by_user_id"] = uid
                        config["installed_by_name"] = nm
                        config["installed_by_email"] = em
                cur.execute(
                    pgsql.SQL(
                        """
                        UPDATE {s}.integrations
                        SET connected=true, account_ref=%s, installed_at=COALESCE(installed_at, now()),
                            config=COALESCE(config, '{{}}'::jsonb) || %s::jsonb,
                            updated_at=now()
                        WHERE slug=%s
                        """
                    ).format(s=s),
                    (body.account_ref or body.base_url, json.dumps(config), slug),
                )
                for r in discovered.get("resources", []):
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.integration_resources
                              (integration_slug, resource_kind, external_id, name, item_count, sync_enabled, pinned, metadata)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                            ON CONFLICT (integration_slug, resource_kind, external_id) DO UPDATE SET
                              name=EXCLUDED.name,
                              item_count=EXCLUDED.item_count,
                              metadata=EXCLUDED.metadata
                            """
                        ).format(s=s),
                        (
                            slug,
                            "projects" if slug == "jira" else "resources",
                            r.get("external_id"),
                            r.get("name"),
                            r.get("count", 0),
                            r.get("sync_enabled", True),
                            r.get("pinned", False),
                            json.dumps(r.get("metadata") or {}),
                        ),
                    )
                conn.commit()
                return {"ok": True, "integration": _load_integration_detail(cur, schema, slug), "discovery": discovered}
    except Exception as e:
        log.exception(f"connect integration failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/integrations/{slug}/disconnect")
async def disconnect_integration(slug: str, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        body: dict[str, Any] = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        confirm_delete_all_data = bool(body.get("confirm_delete_all_data"))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                if confirm_delete_all_data:
                    _purge_integration_workspace(cur, schema, slug)
                    _reseed_integration_slug(cur, schema, slug)
                    cfg = _default_disconnected_integration_config(slug)
                    cur.execute(
                        pgsql.SQL(
                            """
                            UPDATE {s}.integrations
                            SET connected=false, account_ref=NULL, installed_at=NULL, last_synced_at=NULL,
                                config=%s::jsonb, updated_at=now()
                            WHERE slug=%s
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (json.dumps(cfg), slug),
                    )
                else:
                    cur.execute(
                        pgsql.SQL(
                            """
                            UPDATE {s}.integrations
                            SET connected=false, account_ref=NULL,
                                config=(COALESCE(config, '{{}}'::jsonb) - 'api_token' - 'token' - 'api_key') || '{{"paused": true}}'::jsonb,
                                updated_at=now()
                            WHERE slug=%s
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (slug,),
                    )
                conn.commit()
                return {"ok": True, "integration": _load_integration_detail(cur, schema, slug)}
    except Exception as e:
        log.exception(f"disconnect integration failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.patch("/api/integrations/{slug}/settings")
async def patch_integration_settings(slug: str, body: IntegrationSettingsBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                cur.execute(pgsql.SQL("SELECT config FROM {s}.integrations WHERE slug=%s").format(s=pgsql.Identifier(schema)), (slug,))
                row = cur.fetchone()
                cfg = _safe_json(row[0] if row else {}, {})
                settings = cfg.get("settings") or {}
                for key in ("sync_frequency", "paused", "retention_policy"):
                    val = getattr(body, key)
                    if val is not None:
                        if key == "sync_frequency":
                            val = _normalize_sync_frequency(str(val))
                        cfg[key] = val
                for key in ("dedupe", "auto_promote", "ai_classifier", "redact_pii"):
                    val = getattr(body, key)
                    if val is not None:
                        settings[key] = val
                cfg["settings"] = settings
                cur.execute(
                    pgsql.SQL("UPDATE {s}.integrations SET config=%s::jsonb, updated_at=now() WHERE slug=%s").format(s=pgsql.Identifier(schema)),
                    (json.dumps(cfg), slug),
                )
                conn.commit()
                return {"ok": True, "integration": _load_integration_detail(cur, schema, slug)}
    except Exception as e:
        log.exception(f"patch integration settings failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.patch("/api/integrations/{slug}/resources")
async def patch_integration_resources(slug: str, body: IntegrationResourcesBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                for r in body.resources:
                    cur.execute(
                        pgsql.SQL(
                            """
                            UPDATE {s}.integration_resources
                            SET sync_enabled=%s
                            WHERE integration_slug=%s AND external_id=%s
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (r.sync_enabled, slug, r.external_id),
                    )
                    if cur.rowcount == 0:
                        cur.execute(
                            pgsql.SQL(
                                """
                                INSERT INTO {s}.integration_resources
                                    (integration_slug, resource_kind, external_id, name, sync_enabled)
                                VALUES (%s, %s, %s, %s, %s)
                                ON CONFLICT (integration_slug, resource_kind, external_id) DO UPDATE SET
                                    sync_enabled=EXCLUDED.sync_enabled
                                """
                            ).format(s=pgsql.Identifier(schema)),
                            (slug, "projects" if slug == "jira" else "resources", r.external_id, r.external_id, r.sync_enabled),
                        )
                conn.commit()
                return {"ok": True, "integration": _load_integration_detail(cur, schema, slug)}
    except Exception as e:
        log.exception(f"patch integration resources failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.patch("/api/integrations/{slug}/products")
async def patch_integration_products(slug: str, body: IntegrationProductsBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not _integration_by_slug(slug):
        return JSONResponse({"ok": False, "error": "Unknown integration"}, status_code=404)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        product_ids = [p for p in body.product_ids if p]
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                s = pgsql.Identifier(schema)
                cur.execute(pgsql.SQL("DELETE FROM {s}.product_integrations WHERE integration_slug=%s AND COALESCE(resource_key, '*')='*'").format(s=s), (slug,))
                for product_id in product_ids:
                    cur.execute(
                        pgsql.SQL("SELECT 1 FROM {s}.products WHERE id=%s").format(s=s),
                        (product_id,),
                    )
                    if not cur.fetchone():
                        continue
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.product_integrations (product_id, integration_slug, resource_key)
                            VALUES (%s, %s, '*')
                            ON CONFLICT DO NOTHING
                            """
                        ).format(s=s),
                        (product_id, slug),
                    )
                conn.commit()
                return {"ok": True, "integration": _load_integration_detail(cur, schema, slug)}
    except Exception as e:
        log.exception(f"patch integration products failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/integrations/{slug}/field-mappings")
async def get_field_mappings(slug: str, request: Request):
    return await get_integration(slug, request)


@app.patch("/api/integrations/{slug}/field-mappings")
async def patch_field_mappings(slug: str, body: FieldMappingsBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_integration_domain(cur, schema)
                s = pgsql.Identifier(schema)
                cur.execute(pgsql.SQL("DELETE FROM {s}.integration_field_mappings WHERE integration_slug=%s").format(s=s), (slug,))
                for m in body.mappings:
                    if not m.source_path or not m.target_path:
                        continue
                    from dlt_integrations import normalize_mapping
                    source_path, target_path = normalize_mapping(m.source_path, m.target_path)
                    cur.execute(
                        pgsql.SQL(
                            "INSERT INTO {s}.integration_field_mappings (integration_slug, source_path, target_path) VALUES (%s, %s, %s)"
                        ).format(s=s),
                        (slug, source_path, target_path),
                    )
                conn.commit()
                return {"ok": True, "integration": _load_integration_detail(cur, schema, slug)}
    except Exception as e:
        log.exception(f"patch field mappings failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/integrations/{slug}/sync")
async def sync_integration(slug: str, body: IntegrationSyncBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not _integration_by_slug(slug):
        return JSONResponse({"ok": False, "error": "Unknown integration"}, status_code=404)
    try:
        schema = _schema_from_request(request)
        run_id = _launch_integration_sync(
            schema, slug, dry_run=body.dry_run, limit=body.limit, mode=body.mode or "manual"
        )
        if not run_id:
            return JSONResponse({"ok": False, "error": "Could not queue sync run"}, status_code=500)
        return {"ok": True, "sync_run_id": run_id, "status": "queued"}
    except Exception as e:
        log.exception(f"sync integration failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


# ─── Scrape API endpoints ─────────────────────────────────────────────────────

def _load_chat_scrape_signals(schema: str, scrape_ids: list[str], limit: int = 120) -> list[dict[str, Any]]:
    """Load scrape signals for the chat agent from Supabase, falling back to live JSON files.

    If the current chat has no attached scrape id, use the latest scraped Supabase
    signals so follow-up questions can still reference previous scrape runs.
    """
    clean_ids = [s for s in dict.fromkeys(scrape_ids or []) if s]
    rows_out: list[dict[str, Any]] = []
    if SUPABASE_DB_URL:
        try:
            from psycopg2 import sql as pgsql
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    if clean_ids:
                        cur.execute(
                            pgsql.SQL(
                                """
                                SELECT scrape_id, source, title, content, sentiment, url, scraped_at
                                FROM {schema}.signals
                                WHERE scrape_id = ANY(%s)
                                ORDER BY scraped_at DESC NULLS LAST, created_at DESC NULLS LAST
                                LIMIT %s
                                """
                            ).format(schema=pgsql.Identifier(schema)),
                            (clean_ids, limit),
                        )
                    else:
                        cur.execute(
                            pgsql.SQL(
                                """
                                SELECT scrape_id, source, title, content, sentiment, url, scraped_at
                                FROM {schema}.signals
                                WHERE scrape_id IS NOT NULL
                                ORDER BY scraped_at DESC NULLS LAST, created_at DESC NULLS LAST
                                LIMIT %s
                                """
                            ).format(schema=pgsql.Identifier(schema)),
                            (limit,),
                        )
                    for scrape_id, source, title, content, sentiment, url, scraped_at in cur.fetchall():
                        rows_out.append({
                            "scrape_id": scrape_id,
                            "source": source,
                            "title": title,
                            "content": content,
                            "sentiment": sentiment,
                            "url": url,
                            "scraped_at": scraped_at.isoformat() if scraped_at else None,
                        })
        except Exception as e:
            log.warning(f"chat agent Supabase signal load failed: {e}")

    if rows_out:
        return rows_out

    # Running scrapes may only have the local JSON output so far.
    if clean_ids:
        local_paths = [Path(__file__).parent / f"scrape_{scrape_id}.json" for scrape_id in clean_ids]
    else:
        local_paths = sorted(Path(__file__).parent.glob("scrape_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:3]

    for path in local_paths:
        if not path.exists() or path.name.endswith("_status.json"):
            continue
        scrape_id = path.stem.replace("scrape_", "", 1)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for entry in (data if isinstance(data, list) else []):
            url = entry.get("url", "")
            source = ""
            try:
                from urllib.parse import urlparse as _urlparse
                source = _urlparse(url).netloc.replace("www.", "")
            except Exception:
                source = "unknown"
            page_data = entry.get("data") or {}
            items = page_data.get("items", [])
            if not isinstance(items, list):
                continue
            for item in items:
                if not isinstance(item, dict):
                    continue
                text = item.get("text") or item.get("review_text") or item.get("title") or ""
                if not text:
                    continue
                rows_out.append({
                    "scrape_id": scrape_id,
                    "source": source,
                    "title": item.get("title"),
                    "content": text,
                    "sentiment": item.get("sentiment"),
                    "url": url,
                    "scraped_at": None,
                })
                if len(rows_out) >= limit:
                    return rows_out
    return rows_out


@app.post("/api/chat/agent")
async def chat_agent(body: ChatAgentBody, request: Request):
    """Mistral-backed chat agent with optional current-thread scrape context."""
    user_msg = body.message.strip()
    if not user_msg:
        return JSONResponse({"ok": False, "error": "Message is required"}, status_code=400)

    schema = _schema_from_request(request)
    scrape_ids = [s for s in dict.fromkeys(body.scrape_ids or []) if s]
    model = _resolve_chat_model(body.model)
    signals = _load_chat_scrape_signals(schema, scrape_ids)
    loaded_scrape_ids = [s for s in dict.fromkeys(str(row.get("scrape_id")) for row in signals if row.get("scrape_id"))]
    context_scope = "current chat scrape ids" if scrape_ids else "latest workspace scrapes"

    # Short deterministic greetings should not waste model latency.
    if re.fullmatch(r"\s*(hi|hello|hey|yo|sup|hola)\s*[!.?]*\s*", user_msg, flags=re.I):
        return {
            "ok": True,
            "answer": "Hi. How can I help you with reports, scrapes, or the data in this chat?",
            "used_scrape_ids": loaded_scrape_ids or scrape_ids,
            "context_scope": context_scope,
            "signal_count": len(signals),
            "model": model,
        }

    history = [
        {"role": m.role, "content": m.content[:1000]}
        for m in (body.history or [])[-10:]
        if m.role in ("user", "assistant") and m.content
    ]
    signal_context = "\n".join(
        f"- scrape={s.get('scrape_id')} source={s.get('source')} sentiment={s.get('sentiment') or 'unknown'} "
        f"title={s.get('title') or ''} content={(s.get('content') or '')[:700]} url={s.get('url') or ''}"
        for s in signals[:80]
    ) or "(No scrape signals are available for this chat yet.)"

    prompt = f"""You are the chat agent inside a product-intelligence app.
Answer conversationally and directly. Do not create report-template cards in text.
If the user asks about scrape data, use the scrape signal context below.
If current-thread scrape ids are none but latest workspace scrape signals are present, use those and clearly say you are using the latest scraped data from the workspace.
If there is not enough scrape data anywhere, say that and suggest waiting for the live scrape to finish.
If the user asks to create/run/find a report, say you can help and ask for the report goal if unclear.

Current thread scrape ids: {scrape_ids or "none"}
Loaded scrape context: {context_scope}
Loaded scrape ids: {loaded_scrape_ids or "none"}

Recent chat history:
{json.dumps(history, indent=2)}

Scrape signal context:
{signal_context}

User message:
{user_msg}
"""
    try:
        from ai_web_scraper import generate_content_with_intelligent_fallback
        answer = await asyncio.to_thread(
            generate_content_with_intelligent_fallback,
            model,
            prompt,
            False,
        )
        return {
            "ok": True,
            "answer": (answer or "").strip() or "I’m here. What would you like to inspect?",
            "used_scrape_ids": loaded_scrape_ids or scrape_ids,
            "context_scope": context_scope,
            "signal_count": len(signals),
            "model": model,
        }
    except Exception as e:
        log.exception(f"chat agent failed: {e}")
        fallback = "I’m here. "
        if signals:
            fallback += f"I can see {len(signals)} scraped signal(s) from {context_scope}, but Mistral failed to answer just now."
        else:
            fallback += "I do not see scraped data attached to this chat or in the latest workspace scrapes yet."
        return {
            "ok": True,
            "answer": fallback,
            "used_scrape_ids": loaded_scrape_ids or scrape_ids,
            "context_scope": context_scope,
            "signal_count": len(signals),
            "model": model,
            "error": str(e),
        }


@app.post("/api/live-chat/summarize")
async def live_chat_summarize(body: LiveChatSummaryBody, request: Request):
    transcript = (body.transcript or "").strip()
    if not transcript:
        return JSONResponse({"ok": False, "error": "Transcript is required"}, status_code=400)
    estimated = max(1, int(body.estimated_tokens or (len(transcript) / 4)))
    if estimated > 190_000:
        return JSONResponse({"ok": False, "error": "Transcript is too large. Limit is 190k estimated tokens."}, status_code=400)
    model = _resolve_chat_model(body.model or "mistral-small-2603")
    channel_name = (body.channel_name or "Live chat").strip()[:120]
    prompt = f"""You summarize one workspace live-chat transcript. Be factual and tight.

Hard rules:
- 60–110 words total. Never above 130 words.
- No markdown (no **, no # headings). No numbered lists like "1.".
- Do not invent meetings, syncs, roadmaps, trackers, or stakeholder actions that are not clearly implied by the transcript.
- Ban generic consulting filler (e.g. "next steps", "ensure alignment", "relevant project tracker", "schedule a quick sync", "if unresolved") unless those exact plans appear in the transcript.

Format (use this shape only; each line starts with "- "):

- Snapshot: <one sentence: what actually happened or was said>
- Decisions: <short; or exactly "None.">
- Blockers: <short; or exactly "None.">
- Follow-ups: <only items grounded in the transcript; or exactly "None.">

If the thread is only greetings/welcome with no substance, reply with exactly this one line (nothing else):
- Snapshot: No substantive discussion in this thread yet.

Channel: {channel_name}
Estimated input tokens: {estimated}

Transcript:
{transcript}
"""
    try:
        from ai_web_scraper import generate_content_with_intelligent_fallback
        summary = await asyncio.to_thread(
            generate_content_with_intelligent_fallback,
            model,
            prompt,
            False,
        )
        return {
            "ok": True,
            "summary": (summary or "").strip() or "No summary was generated.",
            "estimated_tokens": estimated,
            "model": model,
        }
    except Exception as e:
        log.exception("live chat summarize failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/reports/draft")
async def draft_report_agent(body: DraftReportBody, request: Request):
    """Use Mistral to convert a report request into a clean report spec, not a copied command."""
    user_msg = body.message.strip()
    if not user_msg:
        return JSONResponse({"ok": False, "error": "Message is required"}, status_code=400)

    schema = _schema_from_request(request)
    scrape_ids = [s for s in dict.fromkeys(body.scrape_ids or []) if s]
    model = _resolve_chat_model(body.model)
    signals = _load_chat_scrape_signals(schema, scrape_ids, limit=40)
    signal_context = "\n".join(
        f"- source={s.get('source')} sentiment={s.get('sentiment') or 'unknown'} "
        f"title={s.get('title') or ''} content={(s.get('content') or '')[:500]}"
        for s in signals[:30]
    ) or "(No current-thread scrape signals available.)"

    prompt = f"""You are a senior product-analytics agent that drafts report specs.
The user may phrase a command badly. Infer the actual report intent and produce a polished, actionable report.

Do NOT copy command words like "create a report", "new report", "no create", "please", "show me" into the report title.
Convert feature/task wording into an analysis question.

Allowed categories:
- PA = Product Analytics / usage / funnels / behavior
- PM = Project Management / Jira / roadmap / tickets
- FIN = Finance / checkout / revenue / payments
- CS = Customer Support / tickets / support themes
- OBS = Observability / errors / latency
- EXT = External/public feedback / reviews/social/web
- EXP = Experiments / A/B tests
- CB = Code/Deploy/PR activity

Examples:
User: "create a new report adding Apple Pay button"
Report title: "Apple Pay Button Impact"
Question: "Is adding an Apple Pay button likely to improve checkout conversion, or are users showing friction around wallet payments?"
Categories: ["PA", "FIN", "CS"]

User: "report if apple pay button is not good"
Report title: "Apple Pay Button Risk"
Question: "Is the Apple Pay button creating checkout friction or negative user outcomes?"
Categories: ["PA", "FIN", "CS"]

Current scrape context (if relevant):
{signal_context}

User request:
{user_msg}

Return ONLY valid JSON:
{{
  "title": "short title, no command words",
  "question": "clear analytical question ending with ?",
  "insight": "one sentence explaining what this report will help decide",
  "cats": ["PA", "FIN"],
  "pattern": "kpi-trio" | "funnel-split" | "cohort" | "source-comparison",
  "output": "~900 rows (estimated)"
}}"""
    try:
        from ai_web_scraper import generate_content_with_intelligent_fallback
        raw = await asyncio.to_thread(
            generate_content_with_intelligent_fallback,
            model,
            prompt,
            True,
        )
        text = (raw or "").strip()
        if text.startswith("```"):
            parts = text.split("```")
            text = parts[1] if len(parts) > 1 else text
            if text.startswith("json"):
                text = text[4:]
        spec = json.loads(text.strip())
        allowed = {"PA", "PM", "FIN", "CS", "OBS", "EXT", "EXP", "CB"}
        cats = [c for c in spec.get("cats", []) if c in allowed]
        if not cats:
            cats = ["PA", "PM"]
        title = re.sub(r"\b(create|new|report|please|show me|no create)\b", "", str(spec.get("title") or ""), flags=re.I)
        title = re.sub(r"\s+", " ", title).strip(" -:") or "Custom Analysis"
        question = str(spec.get("question") or "").strip()
        if not question.endswith("?"):
            question += "?"
        return {
            "ok": True,
            "draft": {
                "title": title[:80],
                "question": question[:220],
                "insight": str(spec.get("insight") or "Purpose-built analysis for this decision.")[:260],
                "cats": cats[:4],
                "pattern": spec.get("pattern") if spec.get("pattern") in ("kpi-trio", "funnel-split", "cohort", "source-comparison") else "funnel-split",
                "output": str(spec.get("output") or "~900 rows (estimated)")[:80],
            },
            "used_scrape_ids": scrape_ids,
            "signal_count": len(signals),
            "model": model,
        }
    except Exception as e:
        log.exception(f"draft report agent failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/scrapes/captcha-check")
async def check_scrape_captcha(body: CaptchaCheckBody):
    """Quick preflight: search selected public domains and classify open vs captcha-gated."""
    effective_query = (body.search_query or " ".join(body.keywords or [])).strip()
    if not effective_query:
        return JSONResponse({"ok": False, "error": "Search query or keyword required"}, status_code=400)

    try:
        from ai_web_scraper import captcha_preflight_check
        result = await captcha_preflight_check(
            query=effective_query,
            public_sources=body.public_sources,
            keywords=body.keywords,
        )
        return {"ok": True, **result}
    except Exception as e:
        log.exception(f"captcha preflight failed: {e}")
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/scrapes")
async def create_scrape(body: CreateScrapeBody, request: Request, background_tasks: BackgroundTasks):
    """Launch a new scrape run from the wizard."""
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)

    schema = _schema_from_request(request)
    scrape_id = "sc" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")[:20]

    # Validate product exists before inserting
    try:
        from psycopg2 import sql as pgsql
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL("SELECT id FROM {}.products WHERE id=%s").format(pgsql.Identifier(schema)),
                    (body.product_id,),
                )
                if cur.fetchone() is None:
                    # Auto-pick first available product if the passed id is invalid
                    cur.execute(pgsql.SQL("SELECT id FROM {}.products LIMIT 1").format(pgsql.Identifier(schema)))
                    row = cur.fetchone()
                    if row:
                        body = body.model_copy(update={"product_id": row[0]})
                    else:
                        return JSONResponse({"error": "No products found in this workspace. Create a product first."}, status_code=400)
    except Exception as e:
        log.exception(f"product validation failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)

    try:
        _insert_scrape_run(schema, scrape_id, body)
    except Exception as e:
        log.exception(f"insert scrape run failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)

    mode = body.schedule_mode
    cron_expr = _schedule_mode_to_cron(body)

    if mode == "Run once, now":
        # Fire immediately in the background
        background_tasks.add_task(_run_scrape_job, schema, scrape_id, body)

    elif mode == "Schedule once for later":
        # Parse run_at as today's time in given timezone, or next day if already passed
        try:
            if _scheduler:
                import pytz
                tz = pytz.timezone(body.timezone)
                now_local = datetime.now(tz)
                hh, mm = (body.run_at.split(":") + ["00"])[:2]
                run_dt = now_local.replace(hour=int(hh), minute=int(mm), second=0, microsecond=0)
                if run_dt <= now_local:
                    from datetime import timedelta
                    run_dt += timedelta(days=1)
                _scheduler.add_job(
                    _run_scrape_job,
                    trigger=DateTrigger(run_date=run_dt),
                    args=[schema, scrape_id, body],
                    id=scrape_id,
                    replace_existing=True,
                )
                log.info(f"[{scrape_id}] Scheduled once for {run_dt}")
            else:
                background_tasks.add_task(_run_scrape_job, schema, scrape_id, body)
        except Exception as e:
            log.warning(f"Scheduler error, running now: {e}")
            background_tasks.add_task(_run_scrape_job, schema, scrape_id, body)

    elif cron_expr:
        # Recurring — register a cron job in APScheduler
        try:
            if _scheduler:
                _scheduler.add_job(
                    _run_scrape_job,
                    trigger=CronTrigger.from_crontab(cron_expr, timezone=body.timezone),
                    args=[schema, scrape_id, body],
                    id=scrape_id,
                    replace_existing=True,
                )
                log.info(f"[{scrape_id}] Registered cron: {cron_expr}")
            else:
                background_tasks.add_task(_run_scrape_job, schema, scrape_id, body)
        except Exception as e:
            log.warning(f"Cron registration error, running now: {e}")
            background_tasks.add_task(_run_scrape_job, schema, scrape_id, body)
    else:
        background_tasks.add_task(_run_scrape_job, schema, scrape_id, body)

    return {"ok": True, "scrape_id": scrape_id, "status": "queued", "schema": schema}


@app.get("/api/scrapes")
async def list_scrapes(request: Request):
    """List all scrape runs for the active workspace."""
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT s.id, s.product_id, s.name, s.status,
                               COALESCE((s.metadata->>'free_source_count')::int, 0),
                               COALESCE((s.metadata->>'paid_source_count')::int, 0),
                               (SELECT COUNT(*) FROM {schema}.signals sig WHERE sig.scrape_id = s.id),
                               COALESCE(s.cost_usd, 0),
                               s.started_at, s.ended_at,
                               p.name AS product_name, p.color AS product_color,
                               COALESCE(s.metadata, '{{}}'::jsonb)
                        FROM {schema}.scrapes s
                        LEFT JOIN {schema}.products p ON p.id = s.product_id
                        ORDER BY s.started_at DESC NULLS LAST
                        LIMIT 200
                        """
                    ).format(schema=pgsql.Identifier(schema))
                )
                rows = cur.fetchall()

        def _dur(started, ended):
            if not started or not ended:
                return None
            secs = int((ended - started).total_seconds())
            m, s = divmod(secs, 60)
            return f"{m}m {s:02d}s"

        def _ago(dt):
            if not dt:
                return None
            if dt.tzinfo is None:
                from datetime import timezone as _tz
                dt = dt.replace(tzinfo=_tz.utc)
            secs = int((datetime.now(timezone.utc) - dt).total_seconds())
            if secs < 60:
                return "just now"
            if secs < 3600:
                return f"{secs // 60}m ago"
            if secs < 86400:
                return f"{secs // 3600}h ago"
            return f"{secs // 86400}d ago"

        import json as _json

        def _count_signals_from_file(sid: str) -> int:
            """Count individual items in the live scrape JSON (used while running)."""
            p = Path(__file__).parent / f"scrape_{sid}.json"
            if not p.exists():
                return 0
            try:
                data = _json.loads(p.read_text())
                total = 0
                for entry in (data if isinstance(data, list) else []):
                    items = (entry.get("data") or {}).get("items", [])
                    total += sum(1 for it in (items if isinstance(items, list) else []) if isinstance(it, dict))
                return total
            except Exception:
                return 0

        scrapes = []
        for r in rows:
            (
                sid, product_id, name, status, free_cnt, paid_cnt, total_signals, cost,
                started_at, ended_at, p_name, p_color, meta_raw,
            ) = r
            if isinstance(meta_raw, dict):
                meta = meta_raw
            elif isinstance(meta_raw, str) and meta_raw.strip():
                try:
                    meta = _json.loads(meta_raw)
                except Exception:
                    meta = {}
            else:
                meta = {}
            # For running/queued scrapes Supabase has no signals yet — count from file
            if status in ("running", "queued"):
                signal_count = _count_signals_from_file(sid)
            else:
                signal_count = int(total_signals or 0)
            cand = meta.get("ingest_candidates")
            ins = meta.get("ingest_inserted")
            dup = meta.get("ingest_skipped_duplicate")
            dup_pct = meta.get("ingest_dup_pct")
            scrapes.append({
                "id": sid,
                "product_id": product_id,
                "product_name": p_name or "Unknown product",
                "product_color": p_color or "var(--ink-400)",
                "name": name,
                "status": status or "queued",
                "sources": {"free": free_cnt or 0, "paid": paid_cnt or 0},
                "deltas": signal_count,
                "ingest": {
                    "candidates": cand,
                    "inserted": ins,
                    "skipped_duplicate": dup,
                    "dup_pct": dup_pct,
                },
                "cost": float(cost or 0),
                "started": _ago(started_at),
                "started_at": started_at.isoformat() if started_at else None,
                "duration": _dur(started_at, ended_at),
                "output_file": f"scrape_{sid}.json",
            })

        return {"ok": True, "scrapes": scrapes, "schema": schema}
    except Exception as e:
        if _is_db_unreachable(e):
            log.warning("list scrapes: DB unreachable — %s", e)
            return JSONResponse(
                {
                    "ok": False,
                    "error": str(e),
                    "hint": _db_unreachable_hint(e),
                    "scrapes": [],
                    "schema": _schema_from_request(request),
                },
                status_code=503,
            )
        log.exception("list scrapes failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e), "scrapes": []}, status_code=500)


@app.delete("/api/scrapes/{scrape_id}")
async def delete_scrape(scrape_id: str, request: Request):
    """Delete a scrape run + all its signals from Supabase, and the local JSON file."""
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                # Cascade-delete signals first (FK), then the scrape row
                cur.execute(
                    pgsql.SQL("DELETE FROM {s}.signals WHERE scrape_id=%s")
                    .format(s=pgsql.Identifier(schema)),
                    (scrape_id,),
                )
                signals_deleted = cur.rowcount
                cur.execute(
                    pgsql.SQL("DELETE FROM {s}.scrapes WHERE id=%s")
                    .format(s=pgsql.Identifier(schema)),
                    (scrape_id,),
                )
                scrape_deleted = cur.rowcount

        # Also remove the local JSON / status files if they exist
        for suffix in ("", "_status"):
            p = Path(__file__).parent / f"scrape_{scrape_id}{suffix}.json"
            try:
                p.unlink(missing_ok=True)
            except Exception:
                pass

        return {
            "ok": True,
            "scrape_id": scrape_id,
            "signals_deleted": signals_deleted,
            "scrape_deleted": scrape_deleted,
        }
    except Exception as e:
        log.exception(f"delete scrape failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.post("/api/scrapes/{scrape_id}/stop")
async def stop_scrape(scrape_id: str, request: Request):
    """Request stop for a running scrape and mark it stopped in DB."""
    try:
        from ai_web_scraper import request_stop
        request_stop()
    except ImportError:
        pass
    # Update DB status to stopped
    if SUPABASE_DB_URL:
        try:
            from psycopg2 import sql as pgsql
            schema = _schema_from_request(request)
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        pgsql.SQL(
                            "UPDATE {schema}.scrapes SET status='stopped', ended_at=now() WHERE id=%s"
                        ).format(schema=pgsql.Identifier(schema)),
                        (scrape_id,),
                    )
        except Exception as e:
            log.warning(f"stop_scrape DB update failed: {e}")
    return {"ok": True, "message": "Stop signal sent"}


@app.get("/api/scrapes/{scrape_id}/logs")
async def get_scrape_logs(scrape_id: str):
    """Return current in-memory scraper logs (shared across the active run)."""
    try:
        from ai_web_scraper import get_logs
        logs = get_logs(300)
        return {"ok": True, "logs": logs}
    except ImportError:
        return {"ok": True, "logs": ["Scraper module not available"]}


@app.get("/api/scrapes/{scrape_id}/download")
async def download_scrape(scrape_id: str, request: Request):
    """Download the output JSON for a scrape run."""
    output_file = Path(__file__).parent / f"scrape_{scrape_id}.json"
    if not output_file.exists():
        return JSONResponse({"error": "Output file not found — scrape may still be running"}, status_code=404)
    return FileResponse(
        path=str(output_file),
        media_type="application/json",
        filename=f"scrape_{scrape_id}.json",
    )


@app.get("/api/scrapes/{scrape_id}/signals")
async def list_scrape_signals(scrape_id: str, request: Request):
    """
    List signals for a scrape run.
    - While running  → parse directly from the live JSON file on disk (real-time)
    - After complete → read from Supabase (where they were pushed on finish)
    """
    import json as _json
    from urllib.parse import urlparse as _urlparse

    # ── Helper: parse items out of the scrape JSON file ─────────────────────
    def _signals_from_json(scrape_id: str) -> list[dict]:
        path = str(Path(__file__).parent / f"scrape_{scrape_id}.json")
        if not os.path.exists(path):
            return []
        try:
            with open(path) as f:
                data = _json.load(f)
        except Exception:
            return []

        signals = []
        idx = 0
        for entry in (data if isinstance(data, list) else []):
            url = entry.get("url", "")
            source = _urlparse(url).netloc.replace("www.", "") if url else "unknown"
            page_data = entry.get("data") or {}
            items = page_data.get("items", [])
            if not isinstance(items, list):
                continue
            for item in items:
                if not isinstance(item, dict):
                    continue
                text = item.get("text") or item.get("review_text") or item.get("title") or ""
                if not text:
                    continue
                signals.append({
                    "id": f"{scrape_id}_{idx}",
                    "source": source,
                    "url": url,
                    "title": item.get("title"),
                    "content": text,
                    "sentiment": item.get("sentiment"),
                    "score": item.get("confidence"),
                    "scraped_at": None,
                    "type": item.get("type"),
                    "rating": item.get("rating"),
                })
                idx += 1
        return signals

    # ── Check current status from Supabase (or fall back to JSON) ───────────
    scrape_status = None
    if SUPABASE_DB_URL:
        try:
            from psycopg2 import sql as pgsql
            schema = _schema_from_request(request)
            with _wd_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        pgsql.SQL("SELECT status FROM {schema}.scrapes WHERE id=%s")
                        .format(schema=pgsql.Identifier(schema)),
                        (scrape_id,),
                    )
                    row = cur.fetchone()
                    scrape_status = row[0] if row else None
        except Exception:
            pass

    # ── Running → serve from live JSON file ─────────────────────────────────
    if scrape_status in (None, "running", "queued"):
        return {"ok": True, "source": "file", "signals": _signals_from_json(scrape_id)}

    # ── Completed/stopped → serve from Supabase ──────────────────────────────
    if not SUPABASE_DB_URL:
        return {"ok": True, "source": "file", "signals": _signals_from_json(scrape_id)}

    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, source, content, title, sentiment,
                               sentiment_score, url, scraped_at
                        FROM {schema}.signals
                        WHERE scrape_id=%s
                        ORDER BY scraped_at DESC
                        LIMIT 500
                        """
                    ).format(schema=pgsql.Identifier(schema)),
                    (scrape_id,),
                )
                rows = cur.fetchall()

        # If Supabase is empty (push may have failed), fall back to JSON
        if not rows:
            return {"ok": True, "source": "file_fallback", "signals": _signals_from_json(scrape_id)}

        return {
            "ok": True,
            "source": "supabase",
            "signals": [
                {
                    "id": r[0], "source": r[1], "content": r[2], "title": r[3],
                    "sentiment": r[4], "score": float(r[5]) if r[5] else None,
                    "url": r[6], "scraped_at": r[7].isoformat() if r[7] else None,
                }
                for r in rows
            ],
        }
    except Exception as e:
        log.exception(f"list signals failed: {e}")
        # Final fallback — always return something from file
        return {"ok": True, "source": "file_fallback", "signals": _signals_from_json(scrape_id)}


@app.get("/api/signals/lake")
async def signals_lake(request: Request):
    """
    Universal data lake: per-source breakdown of raw vs deduplicated signal counts.
    Dedup key = content_hash (identical content across any scrape run is collapsed).
    """
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _ensure_workspace_registry(cur)
                _ensure_product_domain(cur, schema)

                # Per-source: raw count, unique (content_hash dedup), scrape runs, last ingest
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT
                            source,
                            COUNT(*)                            AS raw_count,
                            COUNT(DISTINCT content_hash)        AS unique_count,
                            COUNT(*) - COUNT(DISTINCT content_hash) AS dupes_removed,
                            COUNT(DISTINCT scrape_id)           AS scrape_count,
                            MAX(scraped_at)                     AS last_updated
                        FROM {s}.signals
                        WHERE source IS NOT NULL
                        GROUP BY source
                        ORDER BY unique_count DESC
                        """
                    ).format(s=pgsql.Identifier(schema))
                )
                rows = cur.fetchall()

                # Grand totals
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT
                            COUNT(*)                          AS raw_total,
                            COUNT(DISTINCT content_hash)      AS unique_total,
                            COUNT(*) - COUNT(DISTINCT content_hash) AS dupes_total,
                            MAX(scraped_at)                   AS last_ingest
                        FROM {s}.signals
                        """
                    ).format(s=pgsql.Identifier(schema))
                )
                totals = cur.fetchone()

        def _ago(dt):
            if not dt: return None
            if dt.tzinfo is None:
                from datetime import timezone as _tz
                dt = dt.replace(tzinfo=_tz.utc)
            secs = int((datetime.now(timezone.utc) - dt).total_seconds())
            if secs < 60: return "just now"
            if secs < 3600: return f"{secs // 60}m ago"
            if secs < 86400: return f"{secs // 3600}h ago"
            return f"{secs // 86400}d ago"

        sources = [
            {
                "source": r[0],
                "raw_count": int(r[1]),
                "unique_count": int(r[2]),
                "dupes_removed": int(r[3]),
                "scrape_count": int(r[4]),
                "last_updated": _ago(r[5]),
            }
            for r in rows
        ]

        grand_raw = int(totals[0] or 0) if totals else 0
        grand_unique = int(totals[1] or 0) if totals else 0
        grand_dupes = int(totals[2] or 0) if totals else 0
        last_ingest = _ago(totals[3]) if totals else None

        return {
            "ok": True,
            "totals": {
                "raw": grand_raw,
                "unique": grand_unique,
                "dupes_removed": grand_dupes,
                "last_ingest": last_ingest,
            },
            "sources": sources,
        }
    except Exception as e:
        log.exception(f"signals lake failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.get("/api/dedup-stats")
async def dedup_stats(product_id: str, request: Request):
    """
    For the scrape wizard's De-duplication step.
    Returns how many signals already exist for this product,
    broken down by scrape run count and unique URL count.
    """
    if not SUPABASE_DB_URL:
        return JSONResponse({"ok": True, "prior_signals": 0, "prior_scrapes": 0, "prior_urls": 0})
    try:
        from psycopg2 import sql as pgsql
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT
                            COUNT(*)                    AS total_signals,
                            COUNT(DISTINCT scrape_id)   AS scrape_count,
                            COUNT(DISTINCT url)         AS unique_urls,
                            COUNT(DISTINCT content_hash) AS unique_hashes
                        FROM {s}.signals
                        WHERE product_id = %s
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (product_id,),
                )
                row = cur.fetchone()

        total, scrapes, urls, hashes = row if row else (0, 0, 0, 0)
        # Overlap estimate: signals with same content_hash that a new run would skip
        overlap_est = max(0, int(total or 0) - int(hashes or 0))

        return {
            "ok": True,
            "prior_signals": int(total or 0),
            "prior_scrapes": int(scrapes or 0),
            "prior_urls": int(urls or 0),
            "unique_hashes": int(hashes or 0),
            "overlap_estimate": overlap_est,
        }
    except Exception as e:
        log.exception(f"dedup stats failed: {e}")
        return JSONResponse({"ok": True, "prior_signals": 0, "prior_scrapes": 0, "prior_urls": 0})


def _stage4_integration_key_from_source(source: str | None) -> str:
    raw = str(source or "").strip().lower()
    if raw.startswith("integration:"):
        raw = raw.split(":", 1)[1].strip()
    if "://" in raw:
        try:
            host = (urlparse(raw).netloc or "").strip().lower()
            raw = host or raw
        except Exception:
            pass
    raw = raw.split("/", 1)[0].strip()
    raw = raw.replace(".", "_").replace("-", "_")
    raw = re.sub(r"[^a-z0-9_]+", "_", raw).strip("_")
    return raw or "external"


def _stage4_payload_from_ingest(body: IngestSignalBody, *, content: str) -> dict[str, Any]:
    return {
        "product_id": body.product_id,
        "scrape_id": body.scrape_id,
        "source": body.source,
        "source_id": body.source_id,
        "author": body.author,
        "customer": body.customer,
        "customer_email": body.customer_email,
        "company": body.company,
        "url": body.url,
        "title": body.title or "",
        "content": content,
        "lang": body.lang,
        "sentiment": body.sentiment,
        "sentiment_score": body.sentiment_score,
        "polarity": body.polarity,
        "engagement": int(body.engagement or 0),
        "internal": bool(body.internal),
        "metadata": dict(body.metadata or {}),
    }


def _persist_stage4_triples_as_facts(
    *,
    cur,
    schema: str,
    product_id: str,
    signal_id: int,
    triples: list[Any],
    source: str | None,
    url: str | None,
) -> int:
    inserted = 0
    for tr in triples:
        subj = str(getattr(tr, "subject", "") or "").strip()
        pred = str(getattr(tr, "predicate", "") or "").strip()
        obj = str(getattr(tr, "object", "") or "").strip()
        if not subj or not pred or not obj:
            continue
        cur.execute(
            f"""
            SELECT 1
            FROM {schema}.atomic_facts
            WHERE signal_id=%s AND subject=%s AND predicate=%s AND object=%s
            LIMIT 1
            """,
            (signal_id, subj, pred, obj),
        )
        if cur.fetchone():
            continue
        cur.execute(
            f"""
            INSERT INTO {schema}.atomic_facts
                (product_id, signal_id, subject, predicate, object, confidence, evidence_text, source_model, validity_start, metadata)
            VALUES
                (%s, %s, %s, %s, %s, %s, %s, %s, now(), %s::jsonb)
            """,
            (
                product_id,
                signal_id,
                subj,
                pred,
                obj,
                0.85,
                "",
                "stage4_v3",
                json.dumps({"source": source, "url": url}),
            ),
        )
        inserted += 1
    return inserted


def _record_stage4_enrichment(
    *,
    cur,
    schema: str,
    signal_id: int,
    product_id: str,
    status: str,
    track: str | None = None,
    accepted_count: int = 0,
    review_count: int = 0,
    rejected_count: int = 0,
    violation_count: int = 0,
    facts_inserted: int = 0,
    error: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    payload = metadata if isinstance(metadata, dict) else {}
    cur.execute(
        f"""
        INSERT INTO {schema}.stage4_signal_enrichment
            (
                signal_id, product_id, status, track,
                accepted_count, review_count, rejected_count, violation_count, facts_inserted,
                error, metadata, last_run_at, updated_at
            )
        VALUES
            (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, now(), now())
        ON CONFLICT (signal_id)
        DO UPDATE SET
            product_id = EXCLUDED.product_id,
            status = EXCLUDED.status,
            track = EXCLUDED.track,
            accepted_count = EXCLUDED.accepted_count,
            review_count = EXCLUDED.review_count,
            rejected_count = EXCLUDED.rejected_count,
            violation_count = EXCLUDED.violation_count,
            facts_inserted = EXCLUDED.facts_inserted,
            error = EXCLUDED.error,
            metadata = EXCLUDED.metadata,
            last_run_at = now(),
            updated_at = now()
        """,
        (
            int(signal_id),
            str(product_id),
            str(status),
            str(track or ""),
            int(accepted_count or 0),
            int(review_count or 0),
            int(rejected_count or 0),
            int(violation_count or 0),
            int(facts_inserted or 0),
            (str(error)[:1000] if error else None),
            json.dumps(payload),
        ),
    )


def _ensure_stage4_enrichment_table(cur, schema: str) -> None:
    global _STAGE4_LEDGER_READY_SCHEMAS
    if schema in _STAGE4_LEDGER_READY_SCHEMAS:
        return
    cur.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {schema}.stage4_signal_enrichment (
            signal_id          BIGINT PRIMARY KEY REFERENCES {schema}.signals(id) ON DELETE CASCADE,
            product_id         TEXT NOT NULL REFERENCES {schema}.products(id) ON DELETE CASCADE,
            status             TEXT NOT NULL DEFAULT 'ok',
            track              TEXT,
            accepted_count     INT DEFAULT 0,
            review_count       INT DEFAULT 0,
            rejected_count     INT DEFAULT 0,
            violation_count    INT DEFAULT 0,
            facts_inserted     INT DEFAULT 0,
            error              TEXT,
            metadata           JSONB DEFAULT '{{}}'::jsonb,
            last_run_at        TIMESTAMPTZ DEFAULT now(),
            created_at         TIMESTAMPTZ DEFAULT now(),
            updated_at         TIMESTAMPTZ DEFAULT now()
        )
        """
    )
    cur.execute(
        f"CREATE INDEX IF NOT EXISTS idx_{schema.replace('-', '_')}_s4_enrich_prod_run ON {schema}.stage4_signal_enrichment(product_id, last_run_at DESC)"
    )
    cur.execute(
        f"CREATE INDEX IF NOT EXISTS idx_{schema.replace('-', '_')}_s4_enrich_status ON {schema}.stage4_signal_enrichment(status, updated_at DESC)"
    )
    _STAGE4_LEDGER_READY_SCHEMAS.add(schema)


async def _run_stage4_v3_signal_enrichment(
    *,
    cur,
    schema: str,
    body: IngestSignalBody,
    signal_id: int,
    workspace_id: str | None,
    content: str,
) -> dict[str, Any]:
    runtime = _get_stage4()
    integration = _stage4_integration_key_from_source(body.source)
    payload = _stage4_payload_from_ingest(body, content=content)
    stage4_result = await runtime.process_signal(
        integration=integration,
        payload=payload,
        signal_id=str(signal_id),
        workspace_id=workspace_id,
        text_fields_hint=["title", "content"],
    )

    accepted = list(stage4_result.triples_accepted or [])
    review_ids = list(stage4_result.triples_review_ids or [])
    rejected_count = len(stage4_result.triples_rejected or [])
    violation_count = len(stage4_result.violations or [])

    kg_write: dict[str, Any] = {"ok": False, "mode": "stage6_write_skipped"}
    if accepted:
        try:
            from brain import write_triples

            wr = write_triples(workspace_id=workspace_id, triples=accepted, confidence=0.85)
            kg_write = {
                "ok": True,
                "inserted_nodes": int(getattr(wr, "inserted_nodes", 0) or 0),
                "inserted_edges": int(getattr(wr, "inserted_edges", 0) or 0),
                "contradicted_edges": int(getattr(wr, "contradicted_edges", 0) or 0),
                "quarantined_edges": int(getattr(wr, "quarantined_edges", 0) or 0),
            }
        except Exception as kg_err:
            kg_write = {"ok": False, "error": str(kg_err)}

    stage9_indexed = False
    try:
        s9 = _get_stage9()
        s9.add_document(f"signal:{int(signal_id)}", f"{str(body.title or '').strip()} {content}".strip())
        stage9_indexed = True
    except Exception:
        stage9_indexed = False

    # Persist facts last so long external calls (KG write/indexing) do not hold an
    # open transaction with pending writes.
    _ensure_stage4_enrichment_table(cur, schema)
    facts_inserted = _persist_stage4_triples_as_facts(
        cur=cur,
        schema=schema,
        product_id=body.product_id,
        signal_id=int(signal_id),
        triples=accepted,
        source=body.source,
        url=body.url,
    )
    _record_stage4_enrichment(
        cur=cur,
        schema=schema,
        signal_id=int(signal_id),
        product_id=body.product_id,
        status="ok",
        track=stage4_result.decision.track,
        accepted_count=len(accepted),
        review_count=len(review_ids),
        rejected_count=rejected_count,
        violation_count=violation_count,
        facts_inserted=facts_inserted,
        metadata={
            "integration": integration,
            "kg_write_ok": bool(kg_write.get("ok")),
            "stage9_indexed": bool(stage9_indexed),
        },
    )

    return {
        "ok": True,
        "integration": integration,
        "track": stage4_result.decision.track,
        "accepted_count": len(accepted),
        "review_count": len(review_ids),
        "rejected_count": rejected_count,
        "violation_count": violation_count,
        "facts_inserted": facts_inserted,
        "kg_write": kg_write,
        "stage9_indexed": stage9_indexed,
    }


async def _phase3_ingest_signal_with_cursor(
    cur,
    schema: str,
    body: IngestSignalBody,
    workspace_id: str | None = None,
) -> dict[str, Any]:
    """
    Internal phase-3 canonical ingest used by:
    - /api/signals/ingest route
    - scrape background ingestion
    - integration sync ingestion
    """
    from psycopg2 import sql as pgsql

    content = normalize_text(body.content)
    if not content:
        raise ValueError("content is required")

    phase3 = _get_phase3_pipeline()
    content_hash = stable_content_hash(content)
    signal_track = classify_signal_track(
        source=body.source,
        metadata=body.metadata,
        content=content,
    )
    arch_mode = _brain_arch_mode()

    cur.execute(
        pgsql.SQL("SELECT id FROM {s}.products WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
        (body.product_id,),
    )
    if not cur.fetchone():
        raise ValueError("Product not found")

    # Guardrail: integration-origin signals may only be ingested for products that
    # explicitly have that integration enabled in product_integrations.
    src = str(body.source or "").strip().lower()
    integration_slug = None
    if src.startswith("integration:"):
        slug = src.split(":", 1)[1].strip()
        integration_slug = slug or None
        if slug:
            cur.execute(
                pgsql.SQL(
                    """
                    SELECT 1
                    FROM {s}.product_integrations pi
                    WHERE pi.product_id=%s
                      AND pi.integration_slug=%s
                      AND COALESCE(pi.resource_key, '*')='*'
                    LIMIT 1
                    """
                ).format(s=pgsql.Identifier(schema)),
                (body.product_id, slug),
            )
            if not cur.fetchone():
                return {
                    "result": {
                        "decision": "skipped_source_not_enabled",
                        "reason": "integration_not_enabled_for_product",
                        "integration_slug": slug,
                    }
                }

    dedup = await phase3.dedup_cascade(
        cur=cur,
        schema=schema,
        product_id=body.product_id,
        content=content,
        content_hash=content_hash,
        source=body.source,
    )

    if dedup.decision == "duplicate" and dedup.canonical_signal_id is not None:
        cur.execute(
            pgsql.SQL(
                """
                UPDATE {s}.signals
                SET metadata = COALESCE(metadata, '{{}}'::jsonb) || jsonb_build_object(
                    'dedup_count',
                    (
                        CASE
                            WHEN COALESCE(metadata->>'dedup_count','') ~ '^[0-9]+$'
                                THEN (metadata->>'dedup_count')::int
                            ELSE 0
                        END
                    ) + 1,
                    'last_dedup_at', now()
                )
                WHERE id=%s
                """
            ).format(s=pgsql.Identifier(schema)),
            (dedup.canonical_signal_id,),
        )
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.signal_lineage
                    (product_id, signal_id, canonical_signal_id, content_hash, decision, decision_stage, reason, bloom_hit, minhash_score, semantic_score, minhash_signature, metadata)
                VALUES
                    (%s, NULL, %s, %s, 'duplicate', %s, %s, %s, %s, %s, %s, %s::jsonb)
                """
            ).format(s=pgsql.Identifier(schema)),
            (
                body.product_id,
                dedup.canonical_signal_id,
                content_hash,
                dedup.stage,
                dedup.reason,
                bool(dedup.bloom_hit),
                dedup.minhash_score,
                dedup.semantic_score,
                dedup.minhash_signature,
                json.dumps(
                    {
                        "source": body.source,
                        "source_id": body.source_id,
                        "url": body.url,
                        "simhash64": dedup.simhash64,
                    }
                ),
            ),
        )
        return {
            "result": {
                "decision": "duplicate",
                "decision_stage": dedup.stage,
                "canonical_signal_id": dedup.canonical_signal_id,
                "content_hash": content_hash,
                "bloom_hit": bool(dedup.bloom_hit),
                "minhash_score": dedup.minhash_score,
                "semantic_score": dedup.semantic_score,
            }
        }

    signal_metadata = dict(body.metadata or {})
    signal_metadata["signal_track"] = signal_track
    emb_vec, emb_provider = await phase3._embed_t1(content)
    signal_metadata["phase3_embed_provider"] = emb_provider
    if dedup.simhash64:
        signal_metadata["simhash64"] = dedup.simhash64
    vector_literal = None
    if emb_vec:
        vector_literal = "[" + ",".join(f"{float(x):.8f}" for x in emb_vec) + "]"

    scraped_at_dt = None
    if body.scraped_at:
        try:
            scraped_at_dt = datetime.fromisoformat(body.scraped_at.replace("Z", "+00:00"))
        except Exception:
            scraped_at_dt = None

    signal_id: int | None = None
    cur.execute("SAVEPOINT sp_signal_insert_with_embedding")
    try:
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.signals
                    (product_id, scrape_id, source, source_id, author, customer, customer_email, company, url, title, content, content_hash,
                     lang, sentiment, sentiment_score, polarity, engagement, internal, integration_slug, metadata, embedding, scraped_at)
                VALUES
                    (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::vector, COALESCE(%s, now()))
                RETURNING id
                """
            ).format(s=pgsql.Identifier(schema)),
            (
                body.product_id,
                body.scrape_id,
                body.source,
                body.source_id,
                body.author,
                body.customer,
                body.customer_email,
                body.company,
                body.url,
                body.title,
                content,
                content_hash,
                body.lang,
                body.sentiment,
                body.sentiment_score,
                body.polarity,
                int(body.engagement or 0),
                bool(body.internal),
                integration_slug,
                json.dumps(signal_metadata),
                vector_literal,
                scraped_at_dt,
            ),
        )
        row = cur.fetchone()
        signal_id = int(row[0]) if row else None
        cur.execute("RELEASE SAVEPOINT sp_signal_insert_with_embedding")
    except Exception:
        # Common case in local/dev: embedding dimension mismatch vs schema vector dim.
        cur.execute("ROLLBACK TO SAVEPOINT sp_signal_insert_with_embedding")
        cur.execute("RELEASE SAVEPOINT sp_signal_insert_with_embedding")
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.signals
                    (product_id, scrape_id, source, source_id, author, customer, customer_email, company, url, title, content, content_hash,
                     lang, sentiment, sentiment_score, polarity, engagement, internal, integration_slug, metadata, scraped_at)
                VALUES
                    (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, COALESCE(%s, now()))
                RETURNING id
                """
            ).format(s=pgsql.Identifier(schema)),
            (
                body.product_id,
                body.scrape_id,
                body.source,
                body.source_id,
                body.author,
                body.customer,
                body.customer_email,
                body.company,
                body.url,
                body.title,
                content,
                content_hash,
                body.lang,
                body.sentiment,
                body.sentiment_score,
                body.polarity,
                int(body.engagement or 0),
                bool(body.internal),
                integration_slug,
                json.dumps(signal_metadata),
                scraped_at_dt,
            ),
        )
        row = cur.fetchone()
        signal_id = int(row[0]) if row else None

    if not signal_id:
        raise RuntimeError("signal insert failed")

    cur.execute(
        pgsql.SQL(
            """
            INSERT INTO {s}.signal_lineage
                (product_id, signal_id, canonical_signal_id, content_hash, decision, decision_stage, reason, bloom_hit, minhash_score, semantic_score, minhash_signature, metadata)
            VALUES
                (%s, %s, %s, %s, 'novel', %s, %s, %s, %s, %s, %s, %s::jsonb)
            """
        ).format(s=pgsql.Identifier(schema)),
        (
            body.product_id,
            signal_id,
            signal_id,
            content_hash,
            dedup.stage,
            dedup.reason,
            bool(dedup.bloom_hit),
            dedup.minhash_score,
            dedup.semantic_score,
            dedup.minhash_signature,
            json.dumps({"source": body.source, "source_id": body.source_id, "simhash64": dedup.simhash64}),
        ),
    )

    facts, fact_meta = await phase3.extract_atomic_facts(
        content=content,
        title=body.title,
        source=body.source,
        metadata=signal_metadata,
        signal_track=signal_track,
    )
    for f in facts:
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.atomic_facts
                    (product_id, signal_id, subject, predicate, object, confidence, evidence_text, source_model, validity_start, metadata)
                VALUES
                    (%s, %s, %s, %s, %s, %s, %s, %s, now(), %s::jsonb)
                """
            ).format(s=pgsql.Identifier(schema)),
            (
                body.product_id,
                signal_id,
                f.get("subject"),
                f.get("predicate"),
                f.get("object"),
                float(f.get("confidence", 0.5)),
                f.get("evidence_text"),
                fact_meta.get("mode"),
                json.dumps({"source": body.source, "url": body.url}),
            ),
        )

    entities, er_meta = phase3.resolve_entities(
        signal_row={
            "author": body.author,
            "customer": body.customer,
            "customer_email": body.customer_email,
            "company": body.company,
        },
        facts=facts,
    )

    resolved_entity_ids: list[int] = []
    for ent in entities:
        cur.execute(
            pgsql.SQL(
                """
                INSERT INTO {s}.resolved_entities
                    (product_id, entity_key, entity_type, canonical_name, aliases, match_confidence, source_method, metadata, updated_at)
                VALUES
                    (%s, %s, %s, %s, %s::jsonb, %s, %s, %s::jsonb, now())
                ON CONFLICT (product_id, entity_key)
                DO UPDATE SET
                    canonical_name = EXCLUDED.canonical_name,
                    aliases = (
                        SELECT jsonb_agg(DISTINCT x)
                        FROM jsonb_array_elements_text(COALESCE(resolved_entities.aliases, '[]'::jsonb) || EXCLUDED.aliases) AS x
                    ),
                    match_confidence = GREATEST(COALESCE(resolved_entities.match_confidence, 0), COALESCE(EXCLUDED.match_confidence, 0)),
                    source_method = EXCLUDED.source_method,
                    metadata = COALESCE(resolved_entities.metadata, '{{}}'::jsonb) || EXCLUDED.metadata,
                    updated_at = now()
                RETURNING id
                """
            ).format(s=pgsql.Identifier(schema)),
            (
                body.product_id,
                ent["entity_key"],
                ent["entity_type"],
                ent["canonical_name"],
                json.dumps([ent["alias_name"]]),
                float(ent["match_confidence"]),
                er_meta.get("mode"),
                json.dumps({"source": body.source}),
            ),
        )
        er_row = cur.fetchone()
        if er_row:
            eid = int(er_row[0])
            resolved_entity_ids.append(eid)
            cur.execute(
                pgsql.SQL(
                    """
                    INSERT INTO {s}.signal_entities (signal_id, entity_id, role, confidence)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (signal_id, entity_id, role) DO NOTHING
                    """
                ).format(s=pgsql.Identifier(schema)),
                (signal_id, eid, "mentioned", float(ent["match_confidence"])),
            )

    # v3 enrichment path: Stage 4 router/extraction/verification -> Stage 6 KG -> Stage 9 index.
    v3_enrichment: dict[str, Any] = {"ok": False, "mode": "v3_disabled"}
    if _brain_v3_enabled():
        try:
            v3_enrichment = await _run_stage4_v3_signal_enrichment(
                cur=cur,
                schema=schema,
                body=body,
                signal_id=int(signal_id),
                workspace_id=workspace_id,
                content=content,
            )
        except Exception as v3_err:
            v3_enrichment = {"ok": False, "error": str(v3_err)}

    # Phase-4 sync: Qdrant hybrid index + Memgraph temporal graph + provenance.
    phase4_vector: dict[str, Any] = {"ok": False, "mode": "phase4_disabled"}
    phase4_graph: dict[str, Any] = {"ok": False, "mode": "phase4_disabled"}
    phase4_runtime = _get_phase4_runtime()
    if phase4_runtime is not None and not _brain_v3_only():
        phase4_vector = await phase4_runtime.upsert_hybrid_signal(
            signal_id=int(signal_id),
            workspace_id=None,
            product_id=body.product_id,
            content=content,
            title=body.title,
            source=body.source,
            metadata=signal_metadata,
            created_at=scraped_at_dt.isoformat() if scraped_at_dt else None,
        )
        phase4_graph = await phase4_runtime.write_temporal_graph(
            workspace_id=None,
            product_id=body.product_id,
            signal_id=int(signal_id),
            source=body.source,
            content_hash=content_hash,
            title=body.title,
            content=content,
            facts=facts,
            entities=entities,
            created_at=scraped_at_dt.isoformat() if scraped_at_dt else None,
        )

        # Keep ingest durable even if provenance write fails (missing table, etc.).
        cur.execute("SAVEPOINT sp_phase4_provenance")
        try:
            from psycopg2 import sql as pgsql

            cur.execute(
                pgsql.SQL(
                    """
                    INSERT INTO {s}.evidence_provenance
                        (product_id, signal_id, content_hash, vector_backend, vector_collection, vector_point_id, vector_embed_model,
                         graph_backend, graph_signal_key, graph_fact_keys, graph_entity_keys, temporal_window, metadata)
                    VALUES
                        (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s::jsonb, %s::jsonb)
                    """
                ).format(s=pgsql.Identifier(schema)),
                (
                    body.product_id,
                    signal_id,
                    content_hash,
                    "qdrant" if phase4_vector.get("ok") else None,
                    load_phase4_config().qdrant_collection if phase4_vector.get("ok") else None,
                    str(signal_id) if phase4_vector.get("ok") else None,
                    str(phase4_vector.get("embed_provider") or ""),
                    "memgraph" if phase4_graph.get("ok") else None,
                    f"signal:{signal_id}" if phase4_graph.get("ok") else None,
                    json.dumps(
                        [
                            "fact:" + hashlib.sha1(
                                f"{body.product_id}|{str(f.get('subject') or '').strip()}|{str(f.get('predicate') or '').strip()}|{str(f.get('object') or '').strip()}".encode(
                                    "utf-8"
                                )
                            ).hexdigest()
                            for f in facts
                            if str(f.get("subject") or "").strip() and str(f.get("predicate") or "").strip() and str(f.get("object") or "").strip()
                        ]
                    ),
                    json.dumps([f"entity:{ent.get('entity_key')}" for ent in entities if ent.get("entity_key")]),
                    json.dumps(
                        {
                            "validity_start": scraped_at_dt.isoformat() if scraped_at_dt else datetime.now(timezone.utc).isoformat(),
                            "validity_end": None,
                        }
                    ),
                    json.dumps(
                        {
                            "source": body.source,
                            "phase4_vector": phase4_vector,
                            "phase4_graph": phase4_graph,
                        }
                    ),
                ),
            )
            cur.execute("RELEASE SAVEPOINT sp_phase4_provenance")
        except Exception:
            cur.execute("ROLLBACK TO SAVEPOINT sp_phase4_provenance")
            cur.execute("RELEASE SAVEPOINT sp_phase4_provenance")
    elif _brain_v3_only():
        phase4_vector = {"ok": False, "mode": "skipped_v3_only"}
        phase4_graph = {"ok": False, "mode": "skipped_v3_only"}

    # Phase-5 sync: online cluster assignment + promotion/confidence updates.
    phase5_cluster: dict[str, Any] = {"ok": False, "mode": "phase5_disabled"}
    phase5_runtime = _get_phase5_runtime()
    if phase5_runtime is not None and signal_id is not None:
        try:
            phase5_cluster = phase5_runtime.online_assign_and_promote(
                cur=cur,
                schema=schema,
                workspace_id=workspace_id,
                signal_id=int(signal_id),
                product_id=body.product_id,
                source=body.source,
                title=body.title,
                content=content,
                polarity=body.polarity,
                sentiment_score=body.sentiment_score,
                internal=bool(body.internal),
            )
        except Exception as phase5_err:
            phase5_cluster = {"ok": False, "error": str(phase5_err)}

    # Phase-6 auto-warm: when an initiative is linked/created, precompute Validate/Decide artifacts
    # so Identify/Validate/Decide tabs render rich data immediately after new signals land.
    phase6_autowarm: dict[str, Any] = {"ok": False, "mode": "phase6_disabled"}
    phase6_runtime = _get_phase6_runtime()
    if phase6_runtime is not None and signal_id is not None:
        try:
            warm_iid = None
            if isinstance(phase5_cluster, dict):
                raw_iid = phase5_cluster.get("initiative_id")
                if raw_iid is not None:
                    warm_iid = int(raw_iid)
            if warm_iid is None:
                cur.execute(
                    pgsql.SQL("SELECT initiative_id FROM {s}.signals WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                    (int(signal_id),),
                )
                row_i = cur.fetchone()
                if row_i and row_i[0] is not None:
                    warm_iid = int(row_i[0])
            if warm_iid is not None:
                validate_meta = await phase6_runtime.prepare_validate_evidence(cur=cur, schema=schema, initiative_id=warm_iid)
                decide_meta = await phase6_runtime.prepare_decide_recommendations(cur=cur, schema=schema, initiative_id=warm_iid)
                phase6_autowarm = {"ok": True, "initiative_id": warm_iid, "validate": validate_meta, "decide": decide_meta}
        except Exception as phase6_err:
            phase6_autowarm = {"ok": False, "error": str(phase6_err)}

    return {
        "result": {
            "decision": "novel",
            "architecture_mode": arch_mode,
            "decision_stage": dedup.stage,
            "signal_id": signal_id,
            "canonical_signal_id": signal_id,
            "content_hash": content_hash,
            "facts_count": len(facts),
            "entities_count": len(resolved_entity_ids),
            "embed_provider": emb_provider,
            "v3_enrichment": v3_enrichment,
            "phase4_vector": phase4_vector,
            "phase4_graph": phase4_graph,
            "phase5_cluster": phase5_cluster,
            "phase6_autowarm": phase6_autowarm,
        }
    }


@app.post("/api/signals/ingest")
async def ingest_signal(body: IngestSignalBody, request: Request):
    """
    Phase-3 canonical ingest API:
    - dedup cascade (SHA -> Bloom -> MinHash -> semantic)
    - atomic fact extraction
    - entity resolution
    - lineage + fact/entity persistence
    """
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)

    schema = _schema_from_request(request)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                out = await _phase3_ingest_signal_with_cursor(
                    cur,
                    schema,
                    body,
                    workspace_id=(membership or {}).get("workspace_id"),
                )
                return {
                    "ok": True,
                    "workspace_id": (membership or {}).get("workspace_id"),
                    "schema": schema,
                    **out,
                }
    except ValueError as ve:
        msg = str(ve)
        code = 404 if "Product not found" in msg else 400
        return JSONResponse({"ok": False, "error": msg}, status_code=code)
    except Exception as e:
        log.exception("phase3 ingest failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/vector/search")
async def vector_search(product_id: str, q: str, request: Request, limit: int = 12):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    query = normalize_text(q)
    if not product_id or not query:
        return JSONResponse({"ok": False, "error": "product_id and q are required"}, status_code=400)
    phase4 = _get_phase4_runtime()
    if phase4 is None:
        return JSONResponse({"ok": False, "error": "Phase-4 runtime disabled"}, status_code=503)

    schema = _schema_from_request(request)
    try:
        from psycopg2 import sql as pgsql

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL("SELECT id FROM {s}.products WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                    (product_id,),
                )
                if not cur.fetchone():
                    return JSONResponse({"ok": False, "error": "Product not found"}, status_code=404)
        rows = await phase4.search_hybrid(product_id=product_id, query=query, limit=limit)
        return {
            "ok": True,
            "schema": schema,
            "workspace_id": (membership or {}).get("workspace_id"),
            "product_id": product_id,
            "query": query,
            "results": rows,
        }
    except Exception as e:
        log.exception("vector search failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/graph/time-travel")
async def graph_time_travel(product_id: str, at_ts: str, request: Request, limit: int = 250):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not product_id or not at_ts:
        return JSONResponse({"ok": False, "error": "product_id and at_ts are required"}, status_code=400)
    phase4 = _get_phase4_runtime()
    if phase4 is None:
        return JSONResponse({"ok": False, "error": "Phase-4 runtime disabled"}, status_code=503)

    schema = _schema_from_request(request)
    try:
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
        out = await phase4.what_was_true_at(product_id=product_id, at_ts=at_ts, limit=limit)
        return {
            "ok": bool(out.get("ok")),
            "schema": schema,
            "workspace_id": (membership or {}).get("workspace_id"),
            **out,
        }
    except Exception as e:
        log.exception("graph time-travel failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/evidence/provenance")
async def evidence_provenance(product_id: str, request: Request, signal_id: int | None = None, limit: int = 100):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    if not product_id:
        return JSONResponse({"ok": False, "error": "product_id is required"}, status_code=400)

    schema = _schema_from_request(request)
    lim = max(1, min(1000, int(limit)))
    try:
        from psycopg2 import sql as pgsql

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                cond = "product_id=%s"
                params: list[Any] = [product_id]
                if signal_id is not None:
                    cond += " AND signal_id=%s"
                    params.append(int(signal_id))

                cur.execute(
                    pgsql.SQL(
                        f"""
                        SELECT id, signal_id, content_hash, vector_backend, vector_collection, vector_point_id, vector_embed_model,
                               graph_backend, graph_signal_key, graph_fact_keys, graph_entity_keys, temporal_window, metadata, created_at
                        FROM {{s}}.evidence_provenance
                        WHERE {cond}
                        ORDER BY created_at DESC
                        LIMIT %s
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    tuple(params + [lim]),
                )
                rows = cur.fetchall() or []

        items = []
        for r in rows:
            items.append(
                {
                    "id": int(r[0]),
                    "signal_id": int(r[1]) if r[1] is not None else None,
                    "content_hash": r[2],
                    "vector_backend": r[3],
                    "vector_collection": r[4],
                    "vector_point_id": r[5],
                    "vector_embed_model": r[6],
                    "graph_backend": r[7],
                    "graph_signal_key": r[8],
                    "graph_fact_keys": r[9] if isinstance(r[9], list) else [],
                    "graph_entity_keys": r[10] if isinstance(r[10], list) else [],
                    "temporal_window": r[11] if isinstance(r[11], dict) else {},
                    "metadata": r[12] if isinstance(r[12], dict) else {},
                    "created_at": r[13].isoformat() if r[13] else None,
                }
            )
        return {
            "ok": True,
            "schema": schema,
            "workspace_id": (membership or {}).get("workspace_id"),
            "product_id": product_id,
            "signal_id": signal_id,
            "provenance": items,
        }
    except Exception as e:
        log.exception("evidence provenance failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase5/recluster")
async def phase5_recluster(body: Phase5ReclusterBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase5 = _get_phase5_runtime()
    if phase5 is None:
        return JSONResponse({"ok": False, "error": "Phase-5 runtime disabled"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                product_ids: list[str] = []
                if body.product_id:
                    cur.execute(
                        pgsql.SQL("SELECT id FROM {s}.products WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                        (body.product_id,),
                    )
                    if not cur.fetchone():
                        return JSONResponse({"ok": False, "error": "Product not found"}, status_code=404)
                    product_ids = [str(body.product_id)]
                else:
                    cur.execute(
                        pgsql.SQL("SELECT id FROM {s}.products ORDER BY created_at DESC").format(s=pgsql.Identifier(schema))
                    )
                    product_ids = [str(r[0]) for r in (cur.fetchall() or []) if r and r[0]]

                outputs: list[dict[str, Any]] = []
                for pid in product_ids:
                    out = phase5.nightly_recluster(
                        cur=cur,
                        schema=schema,
                        product_id=pid,
                        lookback_days=body.lookback_days,
                        min_signals=body.min_signals,
                    )
                    outputs.append({"product_id": pid, **out})
                conn.commit()

        return {
            "ok": True,
            "schema": schema,
            "workspace_id": (membership or {}).get("workspace_id"),
            "results": outputs,
        }
    except Exception as e:
        log.exception("phase5 recluster failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase5/cleanup-titles")
async def phase5_cleanup_titles(body: Phase5CleanupTitlesBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase5 = _get_phase5_runtime()
    if phase5 is None:
        return JSONResponse({"ok": False, "error": "Phase-5 runtime disabled"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                product_id = body.product_id
                if product_id:
                    cur.execute(
                        pgsql.SQL("SELECT id FROM {s}.products WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                        (product_id,),
                    )
                    if not cur.fetchone():
                        return JSONResponse({"ok": False, "error": "Product not found"}, status_code=404)
                out = phase5.cleanup_low_quality_titles(
                    cur=cur,
                    schema=schema,
                    product_id=product_id,
                    limit=max(20, min(2000, int(body.limit or 500))),
                )
                conn.commit()
        return {
            "ok": True,
            "schema": schema,
            "workspace_id": (membership or {}).get("workspace_id"),
            **(out or {}),
        }
    except Exception as e:
        log.exception("phase5 cleanup titles failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase5/prune-noise")
async def phase5_prune_noise(body: Phase5PruneNoiseBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase5 = _get_phase5_runtime()
    if phase5 is None:
        return JSONResponse({"ok": False, "error": "Phase-5 runtime disabled"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                product_id = body.product_id
                if product_id:
                    cur.execute(
                        pgsql.SQL("SELECT id FROM {s}.products WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                        (product_id,),
                    )
                    if not cur.fetchone():
                        return JSONResponse({"ok": False, "error": "Product not found"}, status_code=404)
                out = phase5.prune_noisy_initiatives(
                    cur=cur,
                    schema=schema,
                    product_id=product_id,
                    limit=max(50, min(5000, int(body.limit or 1000))),
                    archive_zero_signal=bool(body.archive_zero_signal),
                )
                conn.commit()
        return {
            "ok": True,
            "schema": schema,
            "workspace_id": (membership or {}).get("workspace_id"),
            **(out or {}),
        }
    except Exception as e:
        log.exception("phase5 prune noise failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/initiatives")
async def list_initiatives(
    request: Request,
    product_id: str = "",
    stage: str = "",
    status: str = "",
    type: str = "",
    include_archived: int = 0,
    limit: int = 200,
    offset: int = 0,
):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        limit = max(1, min(500, int(limit)))
        offset = max(0, int(offset))

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                conds: list[str] = []
                params: list[Any] = []
                if product_id:
                    conds.append("i.product_id = %s")
                    params.append(product_id)
                if stage:
                    conds.append("i.stage = %s")
                    params.append(stage)
                if status:
                    conds.append("i.status = %s")
                    params.append(status)
                if type:
                    conds.append("i.type = %s")
                    params.append(type)
                if not int(include_archived):
                    conds.append("COALESCE(i.status, 'active') <> 'archived'")
                where_sql = (" WHERE " + " AND ".join(conds)) if conds else ""

                count_sql = pgsql.SQL("SELECT COUNT(*) FROM {s}.initiatives i").format(s=pgsql.Identifier(schema)) + pgsql.SQL(where_sql)
                cur.execute(count_sql, tuple(params))
                count_row = cur.fetchone()
                total = to_int(count_row[0] if count_row else 0, 0)

                query = (
                    pgsql.SQL(
                        """
                        SELECT
                            i.id, i.title, i.product_id, i.type, i.stage, i.status, i.category, i.impact,
                            i.confidence, i.signals_count, i.internal_count, i.owner_id, i.updated_at, i.created_at,
                            i.tc_cost, i.tc_quality, i.tc_time, i.description, i.estimated_loss,
                            p.name AS product_name, p.color AS product_color,
                            m.name AS owner_name,
                            COALESCE((SELECT COUNT(*) FROM {s}.initiative_clusters ic WHERE ic.initiative_id=i.id), 0) AS clusters_count,
                            COALESCE((SELECT COUNT(*) FROM {s}.hypotheses h WHERE h.initiative_id=i.id), 0) AS hypotheses_count,
                            COALESCE((SELECT COUNT(*) FROM {s}.solutions so WHERE so.initiative_id=i.id), 0) AS solutions_count,
                            COALESCE((SELECT COUNT(*) FROM {s}.signals sg WHERE sg.initiative_id=i.id), 0) AS live_signals_count,
                            COALESCE((SELECT COUNT(*) FROM {s}.signals sg WHERE sg.initiative_id=i.id AND sg.internal=true), 0) AS live_internal_count
                        FROM {s}.initiatives i
                        LEFT JOIN {s}.products p ON p.id=i.product_id
                        LEFT JOIN {s}.members m ON m.id=i.owner_id
                        """
                    ).format(s=pgsql.Identifier(schema))
                    + pgsql.SQL(where_sql)
                    + pgsql.SQL(" ORDER BY i.updated_at DESC NULLS LAST, i.created_at DESC LIMIT %s OFFSET %s")
                )
                cur.execute(query, tuple(params) + (limit, offset))
                rows = cur.fetchall() or []

        items: list[dict[str, Any]] = []
        for r in rows:
            stored_signals = to_int(r[9], 0)
            live_signals = to_int(r[25], 0)
            signals_count = stored_signals if stored_signals > 0 else live_signals

            stored_internal = to_int(r[10], 0)
            live_internal = to_int(r[26], 0)
            internal_count = stored_internal if stored_internal > 0 else live_internal

            confidence_pct = max(0, min(100, to_int(r[8], 0)))
            tc = [to_int(r[14], 0), to_int(r[15], 0), to_int(r[16], 0)]
            updated_ts = r[12] or r[13]

            items.append(
                {
                    "id": f"i{r[0]}",
                    "id_num": to_int(r[0], 0),
                    "name": r[1],
                    "title": r[1],
                    "product": r[2],
                    "productName": r[19] or "Unknown product",
                    "productColor": r[20] or "#7f8c8d",
                    "type": r[3] or "Problem",
                    "stage": r[4] or "Discovered",
                    "status": r[5] or "active",
                    "category": r[6],
                    "impact": r[7],
                    "confidence": confidence_pct,
                    "signals": signals_count,
                    "signals_count": signals_count,
                    "internal": internal_count,
                    "internal_count": internal_count,
                    "owner": r[11],
                    "ownerName": r[21],
                    "tc": tc,
                    "description": r[17],
                    "estimated_loss": r[18],
                    "clusters_count": to_int(r[22], 0),
                    "hypotheses_count": to_int(r[23], 0),
                    "solutions_count": to_int(r[24], 0),
                    "updatedAt": iso_or_none(updated_ts),
                    "updated": relative_ago(updated_ts),
                    "createdAt": iso_or_none(r[13]),
                }
            )

        return {
            "ok": True,
            "workspace_id": (membership or {}).get("workspace_id"),
            "schema": schema,
            "total": total,
            "limit": limit,
            "offset": offset,
            "initiatives": items,
        }
    except Exception as e:
        log.exception("list initiatives failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e), "initiatives": []}, status_code=500)


@app.get("/api/initiatives/{initiative_id}")
async def get_initiative_detail(initiative_id: str, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        try:
            iid = int(str(initiative_id).lstrip("iI"))
        except ValueError:
            return JSONResponse({"ok": False, "error": "Invalid initiative id"}, status_code=400)

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT
                            i.id, i.title, i.product_id, i.type, i.stage, i.status, i.category, i.impact,
                            i.confidence, i.signals_count, i.internal_count, i.owner_id, i.updated_at, i.created_at,
                            i.tc_cost, i.tc_quality, i.tc_time, i.description, i.estimated_loss,
                            i.priority, i.metadata,
                            p.name AS product_name, p.color AS product_color,
                            m.name AS owner_name
                        FROM {s}.initiatives i
                        LEFT JOIN {s}.products p ON p.id=i.product_id
                        LEFT JOIN {s}.members m ON m.id=i.owner_id
                        WHERE i.id=%s
                        LIMIT 1
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                r = cur.fetchone()
                if not r:
                    return JSONResponse({"ok": False, "error": "Initiative not found"}, status_code=404)

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT c.id, c.title, c.summary, c.size, c.severity, c.last_signal_at, c.velocity, c.status
                        FROM {s}.initiative_clusters ic
                        JOIN {s}.clusters c ON c.id=ic.cluster_id
                        WHERE ic.initiative_id=%s
                        ORDER BY c.updated_at DESC NULLS LAST, c.created_at DESC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                cluster_rows = cur.fetchall() or []
                if not cluster_rows:
                    # Fallback: derive cluster links from initiative-bound signals when initiative_clusters has not been materialized yet.
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT
                                c.id,
                                c.title,
                                c.summary,
                                COALESCE(c.size, COUNT(s.id)) AS size,
                                c.severity,
                                COALESCE(c.last_signal_at, MAX(COALESCE(s.scraped_at, s.created_at))) AS last_signal_at,
                                COALESCE(c.velocity, 0) AS velocity,
                                COALESCE(c.status, 'open') AS status
                            FROM {s}.signals s
                            JOIN {s}.clusters c ON c.id = s.cluster_id
                            WHERE s.initiative_id=%s
                            GROUP BY c.id, c.title, c.summary, c.size, c.severity, c.last_signal_at, c.velocity, c.status
                            ORDER BY last_signal_at DESC NULLS LAST, size DESC
                            LIMIT 100
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid,),
                    )
                    cluster_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT sig.id, sig.cluster_id, sig.source, sig.author, sig.title, sig.content, sig.sentiment, sig.polarity, sig.engagement, sig.url, sig.scraped_at, sig.internal
                        FROM {s}.signals sig
                        WHERE sig.initiative_id=%s
                          AND (
                            COALESCE(sig.source, '') NOT LIKE 'integration:%%'
                            OR EXISTS (
                                SELECT 1
                                FROM {s}.product_integrations pi
                                WHERE pi.product_id=%s
                                  AND pi.integration_slug = split_part(COALESCE(sig.source, ''), ':', 2)
                                  AND COALESCE(pi.resource_key, '*')='*'
                            )
                          )
                        ORDER BY scraped_at DESC NULLS LAST
                        LIMIT 300
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, r[2]),
                )
                signal_rows = cur.fetchall() or []
                if not signal_rows:
                    # Last-resort fallback: pull recent product signals to avoid blank Identify/Overview surfaces on fresh initiatives.
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT sig.id, sig.cluster_id, sig.source, sig.author, sig.title, sig.content, sig.sentiment, sig.polarity, sig.engagement, sig.url, sig.scraped_at, sig.internal
                            FROM {s}.signals sig
                            WHERE sig.product_id=%s
                              AND (
                                COALESCE(sig.source, '') NOT LIKE 'integration:%%'
                                OR EXISTS (
                                    SELECT 1
                                    FROM {s}.product_integrations pi
                                    WHERE pi.product_id=%s
                                      AND pi.integration_slug = split_part(COALESCE(sig.source, ''), ':', 2)
                                      AND COALESCE(pi.resource_key, '*')='*'
                                )
                              )
                            ORDER BY scraped_at DESC NULLS LAST, created_at DESC
                            LIMIT 300
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (r[2], r[2]),
                    )
                    signal_rows = cur.fetchall() or []

                # Reconcile cluster links: initiative_clusters can lag behind signal re-clustering.
                # Always include clusters referenced by this initiative's signals so Identify stays complete.
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT DISTINCT sig.cluster_id
                        FROM {s}.signals sig
                        WHERE sig.initiative_id=%s
                          AND sig.cluster_id IS NOT NULL
                          AND (
                            COALESCE(sig.source, '') NOT LIKE 'integration:%%'
                            OR EXISTS (
                                SELECT 1
                                FROM {s}.product_integrations pi
                                WHERE pi.product_id=%s
                                  AND pi.integration_slug = split_part(COALESCE(sig.source, ''), ':', 2)
                                  AND COALESCE(pi.resource_key, '*')='*'
                            )
                          )
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, r[2]),
                )
                signal_cluster_ids = {to_int(x[0], 0) for x in (cur.fetchall() or []) if to_int(x[0], 0) > 0}
                linked_cluster_ids = {to_int(c[0], 0) for c in (cluster_rows or []) if to_int(c[0], 0) > 0}
                missing_cluster_ids = sorted(signal_cluster_ids - linked_cluster_ids)
                if missing_cluster_ids:
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT id, title, summary, size, severity, last_signal_at, velocity, status
                            FROM {s}.clusters
                            WHERE id = ANY(%s)
                            ORDER BY updated_at DESC NULLS LAST, created_at DESC
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (missing_cluster_ids,),
                    )
                    cluster_rows = list(cluster_rows or []) + list(cur.fetchall() or [])

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, kind, label, sub, url, status, nav_target, created_at
                        FROM {s}.initiative_linked_items
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        LIMIT 50
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                linked_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, label, text, confidence, anchored, status, created_at
                        FROM {s}.hypotheses
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                hypo_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, when_relative, who_id, what, due_date, done, created_at
                        FROM {s}.initiative_next_actions
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                next_action_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, title, likelihood, impact, owner_id, mitigation, status, created_at
                        FROM {s}.initiative_risks
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                risk_rows = cur.fetchall() or []

                cluster_ids = [to_int(c[0], 0) for c in cluster_rows if to_int(c[0], 0) > 0]
                cluster_source_rows = []
                cluster_polarity_rows = []
                if cluster_ids:
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT cluster_id, source_name, count
                            FROM {s}.cluster_sources
                            WHERE cluster_id = ANY(%s)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (cluster_ids,),
                    )
                    cluster_source_rows = cur.fetchall() or []

                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT cluster_id, polarity, count
                            FROM {s}.cluster_polarity
                            WHERE cluster_id = ANY(%s)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (cluster_ids,),
                    )
                    cluster_polarity_rows = cur.fetchall() or []

        stored_signals = to_int(r[9], 0)
        live_signals = len(signal_rows)
        signals_count = stored_signals if stored_signals > 0 else live_signals
        confidence_pct = max(0, min(100, to_int(r[8], 0)))
        tc = [to_int(r[14], 0), to_int(r[15], 0), to_int(r[16], 0)]
        updated_ts = r[12] or r[13]

        initiative_payload = {
            "id": f"i{r[0]}",
            "id_num": to_int(r[0], 0),
            "name": r[1],
            "title": r[1],
            "product": r[2],
            "productName": r[21] or "Unknown product",
            "productColor": r[22] or "#7f8c8d",
            "type": r[3] or "Problem",
            "stage": r[4] or "Discovered",
            "status": r[5] or "active",
            "category": r[6],
            "impact": r[7],
            "confidence": confidence_pct,
            "signals": signals_count,
            "signals_count": signals_count,
            "internal": to_int(r[10], 0),
            "owner": r[11],
            "ownerName": r[23],
            "tc": tc,
            "description": r[17],
            "estimated_loss": r[18],
            "priority": r[19],
            "metadata": r[20] if isinstance(r[20], dict) else {},
            "updatedAt": iso_or_none(updated_ts),
            "updated": relative_ago(updated_ts),
            "createdAt": iso_or_none(r[13]),
        }

        clusters = [
            {
                "id": f"c{to_int(c[0], 0)}",
                "id_num": to_int(c[0], 0),
                "title": c[1],
                "summary": c[2],
                "size": to_int(c[3], 0),
                "severity": c[4],
                "lastSignalAt": iso_or_none(c[5]),
                "velocity": to_float(c[6], 0.0),
                "status": c[7],
            }
            for c in cluster_rows
        ]

        latest_signals = [
            {
                "id": f"s{to_int(s[0], 0)}",
                "id_num": to_int(s[0], 0),
                "cluster_id_num": to_int(s[1], 0),
                "cluster_id": (f"c{to_int(s[1], 0)}" if to_int(s[1], 0) > 0 else None),
                "source": s[2],
                "author": s[3],
                "title": s[4],
                "content": s[5],
                "sentiment": s[6],
                "polarity": s[7],
                "engagement": to_int(s[8], 0),
                "url": s[9],
                "scraped_at": iso_or_none(s[10]),
                "internal": bool(s[11]),
            }
            for s in signal_rows
        ]

        cluster_source_map: dict[int, dict[str, int]] = {}
        for cid, src, cnt in (cluster_source_rows or []):
            cid_i = to_int(cid, 0)
            if cid_i <= 0:
                continue
            bucket = cluster_source_map.setdefault(cid_i, {})
            key = str(src or "Unknown")
            bucket[key] = bucket.get(key, 0) + to_int(cnt, 0)

        cluster_polarity_map: dict[int, dict[str, int]] = {}
        for cid, pol, cnt in (cluster_polarity_rows or []):
            cid_i = to_int(cid, 0)
            if cid_i <= 0:
                continue
            bucket = cluster_polarity_map.setdefault(cid_i, {})
            key = str(pol or "Complaint")
            bucket[key] = bucket.get(key, 0) + to_int(cnt, 0)

        # Backfill per-cluster source/polarity from recent signals when aggregate tables are sparse.
        for sig in latest_signals:
            cid_i = to_int(sig.get("cluster_id_num"), 0)
            if cid_i <= 0:
                continue
            src_bucket = cluster_source_map.setdefault(cid_i, {})
            src_key = str(sig.get("source") or "Unknown")
            src_bucket[src_key] = src_bucket.get(src_key, 0) + 1

            pol_bucket = cluster_polarity_map.setdefault(cid_i, {})
            pol_key = str(sig.get("polarity") or "Complaint")
            pol_bucket[pol_key] = pol_bucket.get(pol_key, 0) + 1

        clusters = [
            {
                **c,
                "source_mix": cluster_source_map.get(to_int(c.get("id_num"), 0), {}),
                "polarity_breakdown": cluster_polarity_map.get(to_int(c.get("id_num"), 0), {}),
            }
            for c in clusters
        ]

        if not clusters and latest_signals:
            # Synthetic cluster so Identify can still render meaningfully before nightly canonical recluster runs.
            synthetic_size = len(latest_signals)
            synthetic_title = (initiative_payload.get("name") or "Detected signal cluster").strip()
            synthetic_summary = (
                (initiative_payload.get("description") or "")
                or (latest_signals[0].get("content") or latest_signals[0].get("title") or "")
            )[:220]
            dominant_polarity = Counter((x.get("polarity") or "Complaint") for x in latest_signals).most_common(1)[0][0]
            sev = "High" if dominant_polarity in ("Bug", "Complaint") and synthetic_size >= 20 else ("Med" if synthetic_size >= 8 else "Low")
            clusters = [
                {
                    "id": "c_synth_1",
                    "id_num": 0,
                    "title": synthetic_title,
                    "summary": synthetic_summary,
                    "size": synthetic_size,
                    "severity": sev,
                    "lastSignalAt": latest_signals[0].get("scraped_at"),
                    "velocity": round(float(synthetic_size) / 7.0, 3),
                    "status": "open",
                    "source_mix": dict(Counter((x.get("source") or "Unknown") for x in latest_signals)),
                    "polarity_breakdown": dict(Counter((x.get("polarity") or "Complaint") for x in latest_signals)),
                }
            ]

        # If only a single parent cluster is linked, synthesize child theme clusters from signal text
        # so Identify can show grouped issue tiles (parent + sub-clusters) instead of a single bucket.
        if len(clusters) <= 1 and len(latest_signals) >= 8:
            problem_hints = {
                "fail", "failed", "failing", "error", "errors", "broken", "crash", "declined", "decline",
                "timeout", "stuck", "loop", "missing", "cannot", "cant", "unable", "latency", "slow",
                "bug", "issue", "issues", "refund", "chargeback", "cancel", "canceled", "return", "returns",
            }
            stop = {
                "the", "and", "for", "with", "that", "this", "from", "have", "your", "you", "are", "was", "were",
                "been", "into", "onto", "over", "under", "after", "before", "they", "their", "there", "here",
                "about", "just", "very", "really", "only", "also", "what", "when", "where", "why", "how", "then",
                "than", "them", "theyre", "cant", "dont", "doesnt", "didnt", "would", "could", "should", "will",
                "app", "site", "website", "review", "reviews", "product", "products", "service", "customer", "quality",
            }
            noise = {
                "jiffy", "jiffyshirts", "shirts", "shirt", "dtf", "transfer", "transfers", "promo", "coupon", "code",
                "discount", "shipping", "order", "orders", "overall", "rating", "summary", "great", "good", "excellent",
                "fantastic", "highly", "needs", "welcome", "combo", "purchase", "purchases", "starting", "starts",
                "today", "list", "quick", "easy", "perfect", "small", "business", "wholesale", "blank", "affordable",
            }

            sig_tokens: list[tuple[dict[str, Any], list[str]]] = []
            bigram_count: Counter[str] = Counter()
            for sig in latest_signals:
                pol = str(sig.get("polarity") or "").strip().lower()
                text = f"{sig.get('title') or ''} {sig.get('content') or ''}".lower()
                toks = [t for t in re.findall(r"[a-z0-9']{3,}", text) if t not in stop and t not in noise and not t.isdigit()]
                if not toks:
                    continue
                if pol not in ("bug", "complaint") and not any(t in problem_hints for t in toks):
                    continue
                sig_tokens.append((sig, toks))
                local_bigrams = {" ".join((toks[i], toks[i + 1])) for i in range(0, max(0, len(toks) - 1))}
                for bg in local_bigrams:
                    bigram_count[bg] += 1

            strong_bigrams = []
            for bg, cnt in bigram_count.most_common(20):
                if cnt < 2:
                    continue
                if any(t in problem_hints for t in bg.split()):
                    strong_bigrams.append(bg)
            theme_groups: dict[str, list[dict[str, Any]]] = {}
            for sig, toks in sig_tokens:
                local = {" ".join((toks[i], toks[i + 1])) for i in range(0, max(0, len(toks) - 1))}
                selected = ""
                best_cnt = 0
                for bg in strong_bigrams:
                    if bg in local:
                        cnt = bigram_count.get(bg, 0)
                        if cnt > best_cnt:
                            selected = bg
                            best_cnt = cnt
                if not selected:
                    issue = [t for t in toks if t in problem_hints]
                    if len(issue) >= 2:
                        selected = " ".join(issue[:2])
                    elif issue:
                        selected = issue[0]
                    else:
                        selected = " ".join(toks[:2]) if len(toks) >= 2 else toks[0]
                label = " ".join(w.capitalize() for w in selected.split())[:140]
                if len(label.split()) < 2:
                    continue
                theme_groups.setdefault(label, []).append(sig)

            parent_id = clusters[0]["id"] if clusters else "c_synth_1"
            child_clusters: list[dict[str, Any]] = []
            for idx, (label, rows) in enumerate(sorted(theme_groups.items(), key=lambda kv: len(kv[1]), reverse=True)[:6], start=1):
                if len(rows) < 2:
                    continue
                pol = Counter((x.get("polarity") or "Complaint") for x in rows)
                src = Counter((x.get("source") or "Unknown") for x in rows)
                dominant = pol.most_common(1)[0][0] if pol else "Complaint"
                sev = "High" if dominant in ("Bug", "Complaint") and len(rows) >= 5 else ("Med" if len(rows) >= 3 else "Low")
                summary = ""
                for x in rows:
                    snippet = (x.get("content") or x.get("title") or "").strip()
                    if snippet:
                        summary = snippet[:220]
                        break
                child_clusters.append(
                    {
                        "id": f"c_sub_{idx}",
                        "id_num": -(idx),
                        "title": label,
                        "summary": summary,
                        "size": len(rows),
                        "severity": sev,
                        "lastSignalAt": rows[0].get("scraped_at"),
                        "velocity": round(float(len(rows)) / 7.0, 3),
                        "status": "open",
                        "parent_id": parent_id,
                        "source_mix": dict(src),
                        "polarity_breakdown": dict(pol),
                    }
                )

            if child_clusters:
                clusters = [clusters[0], *child_clusters] if clusters else child_clusters

        # Identify metadata pack (used directly by frontend).
        src_counts = Counter((x.get("source") or "Unknown") for x in latest_signals)
        top_sources = [k for k, _v in src_counts.most_common(3)]
        unique_authors = len({(x.get("author") or "").strip().lower() for x in latest_signals if (x.get("author") or "").strip()})
        latest_ts = None
        for s in latest_signals:
            ts = s.get("scraped_at")
            if ts and (latest_ts is None or ts > latest_ts):
                latest_ts = ts
        when_text = f"Last signal {relative_ago(datetime.fromisoformat(latest_ts.replace('Z', '+00:00'))) if latest_ts else initiative_payload.get('updated', 'recently')}" if latest_ts else f"Updated {initiative_payload.get('updated', 'recently')}"
        impact_text = (
            initiative_payload.get("estimated_loss")
            or f"{initiative_payload.get('impact', 'Medium')} impact · {initiative_payload.get('signals_count', 0)} linked signals"
        )
        metadata = {
            "who": f"{max(1, unique_authors)} authors across {max(1, len(src_counts))} sources" + (f" ({', '.join(top_sources)})" if top_sources else ""),
            "what": initiative_payload.get("description") or (clusters[0]["summary"] if clusters else initiative_payload.get("name")),
            "when": when_text,
            "impact": impact_text,
        }

        linked_items = [
            {
                "id": f"li{to_int(li[0], 0)}",
                "id_num": to_int(li[0], 0),
                "kind": li[1],
                "label": li[2],
                "sub": li[3],
                "url": li[4],
                "status": li[5],
                "navTarget": li[6],
                "createdAt": iso_or_none(li[7]),
            }
            for li in linked_rows
        ]

        hypotheses = [
            {
                "id": f"h{to_int(h[0], 0)}",
                "id_num": to_int(h[0], 0),
                "label": h[1],
                "text": h[2],
                "confidence": max(0, min(100, to_int(h[3], 0))),
                "anchored": bool(h[4]),
                "status": h[5],
                "createdAt": iso_or_none(h[6]),
            }
            for h in hypo_rows
        ]

        next_actions = [
            {
                "id": f"na{to_int(n[0], 0)}",
                "id_num": to_int(n[0], 0),
                "when": n[1],
                "who": n[2],
                "what": n[3],
                "dueDate": iso_or_none(n[4]),
                "done": bool(n[5]),
                "createdAt": iso_or_none(n[6]),
            }
            for n in next_action_rows
        ]

        risks = [
            {
                "id": f"rk{to_int(k[0], 0)}",
                "id_num": to_int(k[0], 0),
                "title": k[1],
                "likelihood": k[2],
                "impact": k[3],
                "owner": k[4],
                "mitigation": k[5],
                "status": k[6],
                "createdAt": iso_or_none(k[7]),
            }
            for k in risk_rows
        ]

        return {
            "ok": True,
            "workspace_id": (membership or {}).get("workspace_id"),
            "schema": schema,
            "initiative": initiative_payload,
            "overview": {
                "clusters": clusters,
                "latest_signals": latest_signals,
                "linked_items": linked_items,
                "next_actions": next_actions,
                "risks": risks,
                "hypotheses": hypotheses,
                "metadata": metadata,
                "description": initiative_payload.get("description") or (clusters[0]["summary"] if clusters else ""),
                "counts": {
                    "clusters": len(clusters),
                    "signals": len(latest_signals),
                    "linked_items": len(linked_items),
                    "hypotheses": len(hypotheses),
                },
            },
        }
    except Exception as e:
        log.exception("initiative detail failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/validate/evidence")
async def validate_evidence(initiative_id: str, request: Request, node_limit: int = 250, include_archived: int = 0):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        try:
            iid = int(str(initiative_id).lstrip("iI"))
        except ValueError:
            return JSONResponse({"ok": False, "error": "Invalid initiative id"}, status_code=400)

        node_limit = max(10, min(1000, int(node_limit)))
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                init_cond = "id=%s"
                if not int(include_archived):
                    init_cond += " AND COALESCE(status, 'active') <> 'archived'"
                cur.execute(
                    pgsql.SQL(
                        f"SELECT id, title, product_id, confidence, stage FROM {{s}}.initiatives WHERE {init_cond} LIMIT 1"
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                init_row = cur.fetchone()
                if not init_row:
                    return JSONResponse({"ok": False, "error": "Initiative not found"}, status_code=404)

                product_id = init_row[2]
                phase6 = _get_phase6_runtime()
                phase6_meta: dict[str, Any] = {"ok": False, "mode": "phase6_disabled"}
                if phase6 is not None:
                    phase6_meta = await phase6.prepare_validate_evidence(
                        cur=cur,
                        schema=schema,
                        initiative_id=iid,
                    )

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, node_key, node_type, label, status, source_category, shape, size, color,
                               parent_node_key, attributes, created_at
                        FROM {s}.graph_nodes
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        LIMIT %s
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, node_limit),
                )
                node_rows = cur.fetchall() or []
                node_keys = [n[1] for n in node_rows if n[1]]

                edge_rows: list[tuple] = []
                if node_keys:
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT id, from_node_key, to_node_key, relation_type, ui_kind, strength, weight, attributes, created_at
                            FROM {s}.graph_edges
                            WHERE product_id=%s
                              AND from_node_key = ANY(%s)
                              AND to_node_key = ANY(%s)
                            ORDER BY created_at DESC
                            LIMIT 3000
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (product_id, node_keys, node_keys),
                    )
                    edge_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, initiative_id, hypothesis_id, graph_node_id, kind, text, source, author_id, created_at
                        FROM {s}.evidence_notes
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        LIMIT 1000
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                evidence_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, label, text, confidence, anchored, status, tags, created_at
                        FROM {s}.hypotheses
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                hypo_rows = cur.fetchall() or []

                corr_rows = []
                try:
                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT id, signal_id, launch_id, tag_type, lag_hours, confidence, metadata, created_at
                            FROM {s}.phase7_correlation_tags
                            WHERE initiative_id=%s
                            ORDER BY created_at DESC
                            LIMIT 300
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid,),
                    )
                    corr_rows = cur.fetchall() or []
                except Exception:
                    corr_rows = []

        nodes = [
            {
                "id": f"gn{to_int(n[0], 0)}",
                "id_num": to_int(n[0], 0),
                "nodeKey": n[1],
                "nodeType": n[2],
                "label": n[3] or n[1],
                "status": n[4],
                "sourceCategory": n[5],
                "shape": n[6],
                "size": to_float(n[7], 0.0),
                "color": n[8],
                "parentNodeKey": n[9],
                "attributes": n[10] if isinstance(n[10], dict) else {},
                "createdAt": iso_or_none(n[11]),
            }
            for n in node_rows
        ]

        edges = [
            {
                "id": f"ge{to_int(e[0], 0)}",
                "id_num": to_int(e[0], 0),
                "from": e[1],
                "to": e[2],
                "relationType": e[3],
                "uiKind": e[4],
                "strength": to_float(e[5], 1.0),
                "weight": to_float(e[6], 1.0),
                "attributes": e[7] if isinstance(e[7], dict) else {},
                "createdAt": iso_or_none(e[8]),
            }
            for e in edge_rows
        ]

        evidence = [
            {
                "id": f"ev{to_int(ev[0], 0)}",
                "id_num": to_int(ev[0], 0),
                "initiativeId": ev[1],
                "hypothesisId": ev[2],
                "graphNodeId": ev[3],
                "kind": ev[4],
                "text": ev[5],
                "source": ev[6],
                "authorId": ev[7],
                "createdAt": iso_or_none(ev[8]),
            }
            for ev in evidence_rows
        ]

        hypotheses = [
            {
                "id": f"h{to_int(h[0], 0)}",
                "id_num": to_int(h[0], 0),
                "label": h[1],
                "text": h[2],
                "confidence": max(0, min(100, to_int(h[3], 0))),
                "anchored": bool(h[4]),
                "status": h[5],
                "tags": _json_list_value(h[6]),
                "createdAt": iso_or_none(h[7]),
            }
            for h in hypo_rows
        ]

        correlations = [
            {
                "id": f"corr{to_int(c[0], 0)}",
                "id_num": to_int(c[0], 0),
                "signal_id": f"s{to_int(c[1], 0)}" if c[1] is not None else None,
                "launch_id": c[2],
                "tag_type": c[3],
                "lag_hours": to_float(c[4], 0.0),
                "confidence": max(0.0, min(1.0, to_float(c[5], 0.0))),
                "metadata": c[6] if isinstance(c[6], dict) else {},
                "createdAt": iso_or_none(c[7]),
                # UI-friendly aliases consumed by StageValidate correlation renderer.
                "a": "Signal spike",
                "b": str(c[3] or "Event").capitalize(),
                "r": max(-1.0, min(1.0, (to_float(c[5], 0.0) * 2.0) - 1.0)),
                "lag": f"{round(to_float(c[4], 0.0), 2)}h",
                "trust": "high" if to_float(c[5], 0.0) >= 0.75 else ("medium" if to_float(c[5], 0.0) >= 0.5 else "low"),
                "note": f"{str(c[3] or 'event').capitalize()} correlation at {round(to_float(c[4], 0.0), 2)}h lag",
                "how": {
                    "headline": f"Temporal correlation detected for {str(c[3] or 'event').lower()}",
                    "mechanism": "Correlation tag generated from Phase-7 time-window matching.",
                    "signal": f"Lag {round(to_float(c[4], 0.0), 2)}h · confidence {round(to_float(c[5], 0.0) * 100, 1)}%",
                    "coverage": "Backed by signal-event timestamp overlap.",
                    "confounders": "Causality not yet confirmed.",
                    "verdict": "Preliminary correlation",
                },
            }
            for c in corr_rows
        ]

        return {
            "ok": True,
            "workspace_id": (membership or {}).get("workspace_id"),
            "schema": schema,
            "initiative": {
                "id": f"i{to_int(init_row[0], 0)}",
                "id_num": to_int(init_row[0], 0),
                "title": init_row[1],
                "product": init_row[2],
                "confidence": max(0, min(100, to_int(init_row[3], 0))),
                "stage": init_row[4],
            },
            "graph": {
                "nodes": nodes,
                "edges": edges,
            },
            "evidence": evidence,
            "hypotheses": hypotheses,
            "correlations": correlations,
            "summary": {
                "node_count": len(nodes),
                "edge_count": len(edges),
                "evidence_count": len(evidence),
                "hypotheses_count": len(hypotheses),
                "correlation_count": len(correlations),
                "phase6": phase6_meta,
            },
        }
    except Exception as e:
        log.exception("validate evidence failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/decide/recommendations")
async def decide_recommendations(initiative_id: str, request: Request, top_k: int = 10, include_archived: int = 0):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        try:
            iid = int(str(initiative_id).lstrip("iI"))
        except ValueError:
            return JSONResponse({"ok": False, "error": "Invalid initiative id"}, status_code=400)

        top_k = max(1, min(50, int(top_k)))
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                init_cond = "id=%s"
                if not int(include_archived):
                    init_cond += " AND COALESCE(status, 'active') <> 'archived'"
                cur.execute(
                    pgsql.SQL(
                        f"SELECT id, title, impact, confidence, stage FROM {{s}}.initiatives WHERE {init_cond} LIMIT 1"
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                init_row = cur.fetchone()
                if not init_row:
                    return JSONResponse({"ok": False, "error": "Initiative not found"}, status_code=404)

                phase6 = _get_phase6_runtime()
                phase6_meta: dict[str, Any] = {"ok": False, "mode": "phase6_disabled"}
                if phase6 is not None:
                    phase6_meta = await phase6.prepare_decide_recommendations(
                        cur=cur,
                        schema=schema,
                        initiative_id=iid,
                    )

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT
                            id, title, summary, cost_score, quality_score, time_score, match_score,
                            impact, tags, selected, acceptance_criteria, estimated_eng, estimated_design,
                            estimated_qa, estimated_cost, estimated_mrr_impact, payback_days, created_at
                        FROM {s}.solutions
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                sol_rows = cur.fetchall() or []

        out: list[dict[str, Any]] = []
        base_impact = init_row[2]
        for s in sol_rows:
            tags = _json_list_value(s[8])
            tag_set = {str(t).strip().lower() for t in tags}
            reversibility = 0.85 if tag_set.intersection({"fallback", "rollback", "flag", "instrumentation", "monitoring"}) else 0.65
            score = phase6_decide_score(
                impact=s[7] or base_impact,
                confidence=max(0.0, min(1.0, to_float(s[6], 50.0) / 100.0)),
                speed=max(0.1, 1.0 - (max(1, min(10, to_int(s[5], 5))) / 12.0)),
                reversibility=reversibility,
                effort=max(0.1, min(1.0, max(1, min(10, to_int(s[3], 5))) / 10.0)),
                risk=max(0.1, min(1.0, 1.0 - (max(1, min(10, to_int(s[4], 6))) / 10.0))),
            )
            out.append(
                {
                    "id": f"sol{to_int(s[0], 0)}",
                    "id_num": to_int(s[0], 0),
                    "title": s[1],
                    "summary": s[2] or "",
                    "cost_score": to_int(s[3], 0),
                    "quality_score": to_int(s[4], 0),
                    "time_score": to_int(s[5], 0),
                    "match_score": to_int(s[6], 0),
                    "impact": s[7] or base_impact,
                    "tags": tags,
                    "selected": bool(s[9]),
                    "acceptance_criteria": _json_list_value(s[10]),
                    "estimated_eng": s[11],
                    "estimated_design": s[12],
                    "estimated_qa": s[13],
                    "estimated_cost": to_float(s[14], 0.0),
                    "estimated_mrr_impact": to_float(s[15], 0.0),
                    "payback_days": to_int(s[16], 0),
                    "createdAt": iso_or_none(s[17]),
                    "decision_score": score,
                }
            )
        out.sort(key=lambda x: (x.get("decision_score") or 0), reverse=True)
        out = out[:top_k]

        return {
            "ok": True,
            "workspace_id": (membership or {}).get("workspace_id"),
            "schema": schema,
            "initiative": {
                "id": f"i{to_int(init_row[0], 0)}",
                "id_num": to_int(init_row[0], 0),
                "title": init_row[1],
                "impact": init_row[2],
                "confidence": max(0, min(100, to_int(init_row[3], 0))),
                "stage": init_row[4],
            },
            "top_k": top_k,
            "recommendations": out,
            "phase6": phase6_meta,
        }
    except Exception as e:
        log.exception("decide recommendations failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e), "recommendations": []}, status_code=500)


@app.post("/api/phase7/correlation/tag")
async def phase7_correlation_tag(body: Phase7CorrelationBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase7 = _get_phase7_runtime()
    if phase7 is None:
        return {"ok": False, "mode": "phase7_disabled"}
    try:
        from psycopg2 import sql as pgsql

        iid = int(str(body.initiative_id).lstrip("iI"))
        window_h = max(1, min(24 * 14, int(body.window_hours or 48)))
        schema = _schema_from_request(request)
        created = 0
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                cur.execute(
                    pgsql.SQL("SELECT id, product_id FROM {s}.initiatives WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                init_row = cur.fetchone()
                if not init_row:
                    return JSONResponse({"ok": False, "error": "Initiative not found"}, status_code=404)
                product_id = init_row[1]

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, COALESCE(scraped_at, created_at) AS ts
                        FROM {s}.signals
                        WHERE initiative_id=%s OR cluster_id IN (
                            SELECT cluster_id FROM {s}.initiative_clusters WHERE initiative_id=%s
                        )
                        ORDER BY COALESCE(scraped_at, created_at) DESC
                        LIMIT 2000
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, iid),
                )
                sig_rows = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, COALESCE(launched_at, release_date::timestamptz, created_at) AS ts, detected_via
                        FROM {s}.launches
                        WHERE (initiative_id=%s OR product_id=%s)
                        ORDER BY COALESCE(launched_at, release_date::timestamptz, created_at) DESC
                        LIMIT 200
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, product_id),
                )
                launch_rows = cur.fetchall() or []

                # Optional deploy/flag events inferred from launch log
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, created_at, kind, title
                        FROM {s}.launch_log
                        WHERE initiative_id=%s
                          AND COALESCE(kind,'') IN ('launch','flag','rollback')
                        ORDER BY created_at DESC
                        LIMIT 500
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                log_rows = cur.fetchall() or []

                for sid, sts in sig_rows:
                    if sts is None:
                        continue
                    # correlate against launches
                    for lid, lts, detected_via in launch_rows:
                        if lts is None:
                            continue
                        c = phase7.correlate_signal_time(signal_ts=sts, event_ts=lts, window_hours=window_h)
                        if not c.get("matched"):
                            continue
                        cur.execute(
                            pgsql.SQL(
                                """
                                INSERT INTO {s}.phase7_correlation_tags
                                    (initiative_id, signal_id, launch_id, tag_type, lag_hours, confidence, metadata)
                                VALUES
                                    (%s, %s, %s, 'launch', %s, %s, %s::jsonb)
                                """
                            ).format(s=pgsql.Identifier(schema)),
                            (
                                iid,
                                int(sid),
                                str(lid),
                                float(c.get("lag_hours") or 0.0),
                                float(c.get("confidence") or 0.0),
                                json.dumps({"window_hours": window_h, "detected_via": detected_via}),
                            ),
                        )
                        created += 1
                    # correlate against launch-log deploy/flag
                    for _, ets, kind, title in log_rows:
                        if ets is None:
                            continue
                        c = phase7.correlate_signal_time(signal_ts=sts, event_ts=ets, window_hours=window_h)
                        if not c.get("matched"):
                            continue
                        tag_type = "flag" if str(kind or "").strip().lower() == "flag" else "deploy"
                        cur.execute(
                            pgsql.SQL(
                                """
                                INSERT INTO {s}.phase7_correlation_tags
                                    (initiative_id, signal_id, launch_id, tag_type, lag_hours, confidence, metadata)
                                VALUES
                                    (%s, %s, NULL, %s, %s, %s, %s::jsonb)
                                """
                            ).format(s=pgsql.Identifier(schema)),
                            (
                                iid,
                                int(sid),
                                tag_type,
                                float(c.get("lag_hours") or 0.0),
                                float(c.get("confidence") or 0.0),
                                json.dumps({"window_hours": window_h, "event_kind": kind, "event_title": title}),
                            ),
                        )
                        created += 1
        return {"ok": True, "initiative_id": iid, "created_tags": created, "window_hours": window_h}
    except Exception as e:
        log.exception("phase7 correlation tag failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/measure/run")
async def phase7_measure_run(body: Phase7MeasureRunBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase7 = _get_phase7_runtime()
    if phase7 is None:
        return {"ok": False, "mode": "phase7_disabled"}
    try:
        from psycopg2 import sql as pgsql

        iid = int(str(body.initiative_id).lstrip("iI"))
        metric_id = int(body.metric_id)
        method = (body.method or "auto").strip().lower()
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT observed_on, value
                        FROM {s}.metric_observations
                        WHERE metric_id=%s
                        ORDER BY observed_on ASC
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (metric_id,),
                )
                obs = cur.fetchall() or []
                if len(obs) < 8:
                    return JSONResponse({"ok": False, "error": "Not enough observations"}, status_code=400)

                values = [to_float(r[1], 0.0) for r in obs]
                dates = [r[0] for r in obs]
                stream_cp = phase7.detect_streaming_changepoints(values)
                batch_cp = phase7.detect_batch_changepoints(values)

                # Persist CPs
                for cp in (stream_cp.get("changes") or []):
                    idx = max(0, min(len(dates) - 1, int(cp.get("index") or 0)))
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.phase7_change_points
                                (initiative_id, metric_id, detector, detected_on, score, metadata)
                            VALUES
                                (%s, %s, %s, %s, %s, %s::jsonb)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (
                            iid,
                            metric_id,
                            stream_cp.get("detector") or "river",
                            dates[idx],
                            to_float(cp.get("delta"), 0.0),
                            json.dumps(cp),
                        ),
                    )
                for cp in (batch_cp.get("changes") or []):
                    idx = max(0, min(len(dates) - 1, int(cp.get("index") or 0)))
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.phase7_change_points
                                (initiative_id, metric_id, detector, detected_on, score, metadata)
                            VALUES
                                (%s, %s, %s, %s, %s, %s::jsonb)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (
                            iid,
                            metric_id,
                            batch_cp.get("detector") or "ruptures",
                            dates[idx],
                            to_float(cp.get("value"), 0.0),
                            json.dumps(cp),
                        ),
                    )

                # Intervention split at first batch CP if available; else midpoint.
                split_idx = len(values) // 2
                if batch_cp.get("changes"):
                    split_idx = max(1, min(len(values) - 1, int((batch_cp["changes"][0] or {}).get("index") or split_idx)))
                pre = values[:split_idx]
                post = values[split_idx:]

                causal = phase7.run_causal_job(method=method, pre_values=pre, post_values=post)
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase7_causal_runs
                            (initiative_id, metric_id, method, status, estimate, ci_low, ci_high, p_value, metadata)
                        VALUES
                            (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                        RETURNING id
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        iid,
                        metric_id,
                        str(causal.get("method") or method),
                        "ok" if bool(causal.get("ok")) else "failed",
                        causal.get("estimate"),
                        causal.get("ci_low"),
                        causal.get("ci_high"),
                        causal.get("p_value"),
                        json.dumps({"stream_cp": stream_cp, "batch_cp": batch_cp, "raw_method": method, "meta": causal.get("meta")}),
                    ),
                )
                run_id = int((cur.fetchone() or [0])[0] or 0)
        return {"ok": True, "run_id": run_id, "stream_cp": stream_cp, "batch_cp": batch_cp, "causal": causal}
    except Exception as e:
        log.exception("phase7 measure run failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/measure/summary")
async def phase7_measure_summary(initiative_id: str, request: Request, metric_id: int | None = None):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        iid = int(str(initiative_id).lstrip("iI"))
        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                metric_filter = ""
                params: list[Any] = [iid]
                if metric_id is not None:
                    metric_filter = " AND metric_id=%s "
                    params.append(int(metric_id))

                cur.execute(
                    pgsql.SQL(
                        f"""
                        SELECT id, metric_id, detector, detected_on, score, metadata, created_at
                        FROM {{s}}.phase7_change_points
                        WHERE initiative_id=%s {metric_filter}
                        ORDER BY created_at DESC
                        LIMIT 200
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    tuple(params),
                )
                cps = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        f"""
                        SELECT id, metric_id, method, status, estimate, ci_low, ci_high, p_value, metadata, created_at
                        FROM {{s}}.phase7_causal_runs
                        WHERE initiative_id=%s {metric_filter}
                        ORDER BY created_at DESC
                        LIMIT 100
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    tuple(params),
                )
                runs = cur.fetchall() or []

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, signal_id, launch_id, tag_type, lag_hours, confidence, metadata, created_at
                        FROM {s}.phase7_correlation_tags
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        LIMIT 1000
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                corr = cur.fetchall() or []

        return {
            "ok": True,
            "initiative_id": iid,
            "metric_id": metric_id,
            "change_points": [
                {
                    "id": int(r[0]),
                    "metric_id": int(r[1]) if r[1] is not None else None,
                    "detector": r[2],
                    "detected_on": str(r[3]) if r[3] is not None else None,
                    "score": to_float(r[4], 0.0),
                    "metadata": r[5] or {},
                    "created_at": iso_or_none(r[6]),
                }
                for r in cps
            ],
            "causal_runs": [
                {
                    "id": int(r[0]),
                    "metric_id": int(r[1]) if r[1] is not None else None,
                    "method": r[2],
                    "status": r[3],
                    "estimate": to_float(r[4], 0.0),
                    "ci_low": to_float(r[5], 0.0) if r[5] is not None else None,
                    "ci_high": to_float(r[6], 0.0) if r[6] is not None else None,
                    "p_value": to_float(r[7], 0.0) if r[7] is not None else None,
                    "metadata": r[8] or {},
                    "created_at": iso_or_none(r[9]),
                }
                for r in runs
            ],
            "correlations": [
                {
                    "id": int(r[0]),
                    "signal_id": int(r[1]) if r[1] is not None else None,
                    "launch_id": r[2],
                    "tag_type": r[3],
                    "lag_hours": to_float(r[4], 0.0),
                    "confidence": to_float(r[5], 0.0),
                    "metadata": r[6] or {},
                    "created_at": iso_or_none(r[7]),
                }
                for r in corr
            ],
        }
    except Exception as e:
        log.exception("phase7 measure summary failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/phase8/orchestration/status")
async def phase8_orchestration_status(request: Request):
    phase8 = _get_phase8_runtime()
    if phase8 is None:
        return {"ok": False, "mode": "phase8_disabled"}
    out = phase8.orchestration_status()
    out["scheduler_running"] = bool(_scheduler and _scheduler.running)
    return out


@app.post("/api/phase8/lake/snapshot")
async def phase8_lake_snapshot(body: Phase8SnapshotBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase8 = _get_phase8_runtime()
    if phase8 is None:
        return {"ok": False, "mode": "phase8_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, membership, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                stats: dict[str, Any] = {}
                if body.include_counts:
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.signals").format(s=pgsql.Identifier(schema)))
                    stats["signals"] = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.atomic_facts").format(s=pgsql.Identifier(schema)))
                    stats["atomic_facts"] = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.resolved_entities").format(s=pgsql.Identifier(schema)))
                    stats["resolved_entities"] = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.initiatives").format(s=pgsql.Identifier(schema)))
                    stats["initiatives"] = int((cur.fetchone() or [0])[0] or 0)
                    cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.clusters").format(s=pgsql.Identifier(schema)))
                    stats["clusters"] = int((cur.fetchone() or [0])[0] or 0)

                snap = phase8.build_lineage_snapshot(
                    schema=schema,
                    workspace_id=(membership or {}).get("workspace_id"),
                    stats=stats,
                )
                local_path = phase8.write_local_snapshot(snap)
                s3 = phase8.upload_snapshot_s3(snap) if body.upload_s3 else {"ok": False, "reason": "upload_disabled"}
                iceberg = phase8.write_iceberg_snapshot(snap)
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase8_lineage_snapshots
                            (snapshot_id, workspace_id, local_path, s3_bucket, s3_key, payload)
                        VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        snap["snapshot_id"],
                        (membership or {}).get("workspace_id"),
                        local_path,
                        s3.get("bucket"),
                        s3.get("key"),
                        json.dumps(snap),
                    ),
                )
        return {"ok": True, "snapshot": snap, "local_path": local_path, "s3": s3, "iceberg": iceberg}
    except Exception as e:
        log.exception("phase8 lake snapshot failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase8/features/materialize")
async def phase8_features_materialize(body: Phase8FeatureMaterializeBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase8 = _get_phase8_runtime()
    if phase8 is None:
        return {"ok": False, "mode": "phase8_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        iid_filter: int | None = None
        if body.initiative_id:
            iid_filter = int(str(body.initiative_id).lstrip("iI"))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                where = ["1=1"]
                params: list[Any] = []
                if body.product_id:
                    where.append("i.product_id=%s")
                    params.append(body.product_id)
                if iid_filter is not None:
                    where.append("i.id=%s")
                    params.append(iid_filter)
                cur.execute(
                    pgsql.SQL(
                        f"""
                        SELECT
                            i.id, i.confidence, i.signals_count, i.stage, i.impact,
                            COALESCE((SELECT COUNT(*) FROM {{s}}.initiative_clusters ic WHERE ic.initiative_id=i.id),0) AS cluster_count
                        FROM {{s}}.initiatives i
                        WHERE {' AND '.join(where)}
                        ORDER BY i.updated_at DESC NULLS LAST, i.id DESC
                        LIMIT 1000
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    tuple(params),
                )
                rows = cur.fetchall() or []
                init_rows = [
                    {
                        "id": int(r[0]),
                        "confidence": to_float(r[1], 0.0),
                        "signals_count": to_float(r[2], 0.0),
                        "stage": r[3] or "",
                        "impact": r[4] or "Medium",
                        "cluster_count": to_float(r[5], 0.0),
                    }
                    for r in rows
                ]
                feats = phase8.build_feature_rows(initiative_rows=init_rows)
                for f in feats:
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.phase8_feature_rows
                                (initiative_id, feature_ts, feature_payload)
                            VALUES (%s, now(), %s::jsonb)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (int(f["initiative_id"]), json.dumps(f)),
                    )

                feast_status = phase8.materialize_feast_features(rows=feats)

        return {"ok": True, "materialized_rows": len(feats), "feast": feast_status}
    except Exception as e:
        log.exception("phase8 feature materialize failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase8/budget/check")
async def phase8_budget_check(request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase8 = _get_phase8_runtime()
    if phase8 is None:
        return {"ok": False, "mode": "phase8_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT COALESCE(SUM(cost_cents),0)
                        FROM {s}.report_runs
                        WHERE created_at >= date_trunc('month', now())
                        """
                    ).format(s=pgsql.Identifier(schema))
                )
                scrape_spend_usd = to_float(cur.fetchone()[0], 0.0) / 100.0
                llm_spend_usd = 0.0
                chk = phase8.budget_check(llm_spend_usd=llm_spend_usd, scrape_spend_usd=scrape_spend_usd)
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase8_budget_checks
                            (llm_spend_usd, llm_cap_usd, scrape_spend_usd, scrape_cap_usd, alerts, within_budget, metadata)
                        VALUES
                            (%s, %s, %s, %s, %s::jsonb, %s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        chk.get("llm_spend_usd"),
                        chk.get("llm_cap_usd"),
                        chk.get("scrape_spend_usd"),
                        chk.get("scrape_cap_usd"),
                        json.dumps(chk.get("alerts") or []),
                        bool(chk.get("within_budget")),
                        json.dumps({"checked_at": chk.get("checked_at")}),
                    ),
                )
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase8_observability_metrics(metric_key, metric_value, labels)
                        VALUES
                            ('phase8.budget.within_budget', %s, %s::jsonb),
                            ('phase8.budget.alert_count', %s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        1.0 if chk.get("within_budget") else 0.0,
                        json.dumps({"source": "phase8", "schema": schema}),
                        float(len(chk.get("alerts") or [])),
                        json.dumps({"source": "phase8", "schema": schema}),
                    ),
                )
        return chk
    except Exception as e:
        log.exception("phase8 budget check failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/phase8/observability/summary")
async def phase8_observability_summary(request: Request, limit: int = 100):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        lim = max(1, min(1000, int(limit)))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT metric_key, metric_value, labels, recorded_at
                        FROM {s}.phase8_observability_metrics
                        ORDER BY recorded_at DESC
                        LIMIT %s
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (lim,),
                )
                metrics = cur.fetchall() or []
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, snapshot_id, local_path, s3_bucket, s3_key, created_at
                        FROM {s}.phase8_lineage_snapshots
                        ORDER BY created_at DESC
                        LIMIT 20
                        """
                    ).format(s=pgsql.Identifier(schema))
                )
                snaps = cur.fetchall() or []
        return {
            "ok": True,
            "metrics": [
                {
                    "metric_key": r[0],
                    "metric_value": to_float(r[1], 0.0),
                    "labels": r[2] or {},
                    "recorded_at": iso_or_none(r[3]),
                }
                for r in metrics
            ],
            "recent_snapshots": [
                {
                    "id": int(r[0]),
                    "snapshot_id": r[1],
                    "local_path": r[2],
                    "s3_bucket": r[3],
                    "s3_key": r[4],
                    "created_at": iso_or_none(r[5]),
                }
                for r in snaps
            ],
        }
    except Exception as e:
        log.exception("phase8 observability summary failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase9/replay/run")
async def phase9_replay_run(body: Phase9ReplayBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase9 = _get_phase9_runtime()
    if phase9 is None:
        return {"ok": False, "mode": "phase9_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        requested = max(1, min(phase9.config.max_replay_signals, int(body.signals)))
        dup_ratio = max(0.0, min(0.95, float(body.include_duplicates_ratio)))
        run_id = "p9run_" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")

        latencies: list[float] = []
        duplicates = 0
        processed = 0

        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.write")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.clusters WHERE product_id=%s").format(s=pgsql.Identifier(schema)), (body.product_id,))
                cluster_before = int((cur.fetchone() or [0])[0] or 0)

                cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.initiatives WHERE product_id=%s").format(s=pgsql.Identifier(schema)), (body.product_id,))
                init_before = int((cur.fetchone() or [0])[0] or 0)

                base_templates = [
                    "Card declined on mobile Safari after 3DS redirect",
                    "Apple Pay option missing in checkout flow",
                    "Checkout success rate dropped after recent deploy",
                    "Users report loop on payment confirmation page",
                    "Refund status not updating in account history",
                    "Slow load time on subscription manage page",
                    "Pricing page mismatch after feature flag change",
                ]
                sources = ["reddit", "x", "app_store", "zendesk", "internal"]

                for i in range(requested):
                    is_dup = i > 0 and (i / max(1, requested)) < dup_ratio and (i % 3 == 0)
                    tmpl = base_templates[i % len(base_templates)]
                    content = tmpl if is_dup else f"{tmpl} [replay-{run_id}-{i}]"
                    signal = IngestSignalBody(
                        product_id=body.product_id,
                        source=sources[i % len(sources)],
                        source_id=f"replay-{run_id}-{i}",
                        title=f"Replay signal {i}",
                        content=content,
                        internal=(i % 5 == 0),
                        metadata={"phase9_replay": True, "run_id": run_id, "i": i},
                    )
                    t0 = time.perf_counter()
                    out = await _phase3_ingest_signal_with_cursor(cur, schema, signal, workspace_id=None)
                    dt_ms = (time.perf_counter() - t0) * 1000.0
                    latencies.append(dt_ms)
                    processed += 1
                    if ((out or {}).get("result") or {}).get("decision") == "duplicate":
                        duplicates += 1

                cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.clusters WHERE product_id=%s").format(s=pgsql.Identifier(schema)), (body.product_id,))
                cluster_after = int((cur.fetchone() or [0])[0] or 0)
                cur.execute(pgsql.SQL("SELECT COUNT(*) FROM {s}.initiatives WHERE product_id=%s").format(s=pgsql.Identifier(schema)), (body.product_id,))
                init_after = int((cur.fetchone() or [0])[0] or 0)

                p95_ms = 0.0
                if latencies:
                    s = sorted(latencies)
                    idx = min(len(s) - 1, max(0, int(round(0.95 * (len(s) - 1)))))
                    p95_ms = float(s[idx])

                # "closed" proxy in this codebase = not open.
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT COUNT(*) FROM {s}.initiatives
                        WHERE product_id=%s AND COALESCE(status,'open') <> 'open'
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (body.product_id,),
                )
                closed_count = int((cur.fetchone() or [0])[0] or 0)

                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase9_replay_runs
                            (run_id, product_id, requested_signals, processed_signals, duplicates, p95_latency_ms, metadata)
                        VALUES
                            (%s, %s, %s, %s, %s, %s, %s::jsonb)
                        RETURNING id
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        run_id,
                        body.product_id,
                        requested,
                        processed,
                        duplicates,
                        p95_ms,
                        json.dumps(
                            {
                                "dup_ratio": dup_ratio,
                                "cluster_before": cluster_before,
                                "cluster_after": cluster_after,
                                "initiative_before": init_before,
                                "initiative_after": init_after,
                                "initiatives_promoted": max(0, init_after - init_before),
                                "initiatives_closed": closed_count,
                            }
                        ),
                    ),
                )
                replay_id = int((cur.fetchone() or [0])[0] or 0)
        return {
            "ok": True,
            "replay_run_id": replay_id,
            "run_id": run_id,
            "requested_signals": requested,
            "processed_signals": processed,
            "duplicates": duplicates,
            "p95_latency_ms": round(p95_ms, 3),
        }
    except Exception as e:
        log.exception("phase9 replay run failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase9/acceptance/evaluate")
async def phase9_acceptance_evaluate(body: Phase9AcceptanceBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase9 = _get_phase9_runtime()
    if phase9 is None:
        return {"ok": False, "mode": "phase9_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)

                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, run_id, product_id, requested_signals, processed_signals, duplicates, p95_latency_ms, metadata
                        FROM {s}.phase9_replay_runs
                        WHERE id=%s
                        LIMIT 1
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (int(body.replay_run_id),),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Replay run not found"}, status_code=404)

                meta = row[7] or {}
                acceptance = phase9.acceptance_metrics(
                    replay_requested=int(row[3] or 0),
                    replay_processed=int(row[4] or 0),
                    dedup_duplicates=int(row[5] or 0),
                    p95_latency_ms=to_float(row[6], 0.0),
                    cluster_before=int((meta or {}).get("cluster_before") or 0),
                    cluster_after=int((meta or {}).get("cluster_after") or 0),
                    initiatives_promoted=int((meta or {}).get("initiatives_promoted") or 0),
                    initiatives_closed=int((meta or {}).get("initiatives_closed") or 0),
                    bug_gate_passed=bool(body.bug_gate_passed),
                )
                compliance = phase9.architecture2_compliance(
                    signals_replayed=int(row[4] or 0),
                    has_phase4=_get_phase4_runtime() is not None,
                    has_phase5=_get_phase5_runtime() is not None,
                    has_phase6=_get_phase6_runtime() is not None,
                    has_phase7=_get_phase7_runtime() is not None,
                    has_phase8=_get_phase8_runtime() is not None,
                    has_phase10=_get_phase10_runtime() is not None,
                    has_phase11=_get_phase11_runtime() is not None,
                    has_phase12=_get_phase12_runtime() is not None,
                    has_phase13=_get_phase13_runtime() is not None,
                    has_phase14=_get_phase14_runtime() is not None,
                )
                gate = phase9.production_gate(acceptance=acceptance, compliance=compliance)

                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase9_acceptance_reports
                            (replay_run_id, acceptance, compliance, production_gate)
                        VALUES (%s, %s::jsonb, %s::jsonb, %s::jsonb)
                        RETURNING id
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (
                        int(body.replay_run_id),
                        json.dumps(acceptance),
                        json.dumps(compliance),
                        json.dumps(gate),
                    ),
                )
                rid = int((cur.fetchone() or [0])[0] or 0)

        return {
            "ok": True,
            "acceptance_report_id": rid,
            "acceptance": acceptance,
            "compliance": compliance,
            "production_gate": gate,
        }
    except Exception as e:
        log.exception("phase9 acceptance evaluate failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/phase9/acceptance/latest")
async def phase9_acceptance_latest(request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, replay_run_id, acceptance, compliance, production_gate, created_at
                        FROM {s}.phase9_acceptance_reports
                        ORDER BY created_at DESC
                        LIMIT 1
                        """
                    ).format(s=pgsql.Identifier(schema))
                )
                row = cur.fetchone()
                if not row:
                    return {"ok": True, "report": None}
        return {
            "ok": True,
            "report": {
                "id": int(row[0]),
                "replay_run_id": int(row[1]) if row[1] is not None else None,
                "acceptance": row[2] or {},
                "compliance": row[3] or {},
                "production_gate": row[4] or {},
                "created_at": iso_or_none(row[5]),
            },
        }
    except Exception as e:
        log.exception("phase9 acceptance latest failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.get("/api/architecture/v3/status")
async def architecture_v3_status(request: Request):
    mode = _brain_arch_mode()
    return {
        "ok": True,
        "architecture_mode": mode,
        "v3_enabled": _brain_v3_enabled(),
        "v3_only": _brain_v3_only(),
        "ingest_route": "v3_only_enriched" if mode == "v3_only" else ("hybrid_enriched" if mode == "hybrid" else "legacy_phase"),
        "v3_stage_runtimes": {
            "stage4": _get_stage4() is not None,
            "stage6": True,
            "stage7": _get_stage7() is not None,
            "stage9": _get_stage9() is not None,
            "stage10": True,
            "stage11": _get_stage11() is not None,
            "stage12": _get_stage12() is not None,
            "stage13": _get_stage13() is not None,
        },
        "stages": {
            "phase3": _get_phase3_pipeline() is not None,
            "phase4": _get_phase4_runtime() is not None,
            "phase5": _get_phase5_runtime() is not None,
            "phase6": _get_phase6_runtime() is not None,
            "phase7": _get_phase7_runtime() is not None,
            "phase8": _get_phase8_runtime() is not None,
            "phase9": _get_phase9_runtime() is not None,
            "phase10": _get_phase10_runtime() is not None,
            "phase11": _get_phase11_runtime() is not None,
            "phase12": _get_phase12_runtime() is not None,
            "phase13": _get_phase13_runtime() is not None,
            "phase14": _get_phase14_runtime() is not None,
        },
        "streaming_mode": (load_phase8_config().streaming_mode if _get_phase8_runtime() is not None else "disabled"),
    }


@app.post("/api/phase10/score")
async def phase10_score(body: Phase10ScoreBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase10 = _get_phase10_runtime()
    if phase10 is None and not _brain_v3_only():
        return {"ok": False, "mode": "phase10_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        iid = int(str(body.initiative_id).lstrip("iI"))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, title, COALESCE(match_score,0), COALESCE(cost_score,5), COALESCE(time_score,5), COALESCE(quality_score,5)
                        FROM {s}.solutions
                        WHERE initiative_id=%s
                        ORDER BY id ASC
                        LIMIT 200
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                rows = cur.fetchall() or []
                if not rows:
                    return {"ok": True, "initiative_id": iid, "scores": []}
                payload = []
                for r in rows:
                    payload.append(
                        {
                            "solution_id": int(r[0]),
                            "title": r[1] or "",
                            "confidence": max(0.0, min(1.0, to_float(r[2], 0.0) / 100.0)),
                            "evidence_count": int(max(1, round(to_float(r[5], 5.0) * 2))),
                            "causal_estimate": max(-1.0, min(1.0, (to_float(r[3], 5.0) - 5.0) / 5.0)),
                            "rollout_hours": max(4.0, to_float(r[4], 5.0) * 8.0),
                            "risk_score": max(0.0, min(1.0, (10.0 - to_float(r[5], 5.0)) / 10.0)),
                            "quality_delta": max(-1.0, min(1.0, (to_float(r[5], 5.0) - 5.0) / 5.0)),
                        }
                    )
                if _brain_v3_only():
                    from brain import DecisionInputs, score_decision, opportunity_size

                    ranked = []
                    for p in payload:
                        ds = score_decision(
                            DecisionInputs(
                                confidence=to_float(p.get("confidence"), 0.0),
                                evidence_count=to_int(p.get("evidence_count"), 0),
                                rollout_hours=to_float(p.get("rollout_hours"), 0.0),
                                risk_score=to_float(p.get("risk_score"), 0.0),
                                quality_delta=to_float(p.get("quality_delta"), 0.0),
                            )
                        )
                        quality_impact = max(0.0, min(1.0, 0.5 + (0.5 * to_float(p.get("quality_delta"), 0.0))))
                        time_impact = max(0.0, min(1.0, 1.0 / (1.0 + math.log1p(max(0.0, to_float(p.get("rollout_hours"), 0.0) * ds.time_multiplier)))))
                        opp = opportunity_size(
                            positive_outcome_signal=quality_impact,
                            evidence_count=to_int(p.get("evidence_count"), 0),
                            confidence=to_float(p.get("confidence"), 0.0),
                        )
                        row = dict(p)
                        row.update(
                            {
                                "cost_impact": round(ds.cost_impact, 6),
                                "cost_method": ds.cost_method,
                                "time_impact": round(time_impact, 6),
                                "quality_impact": round(quality_impact, 6),
                                "opportunity_size": opp["size"],
                                "final_score": round(ds.score, 6),
                                "score_components": ds.components,
                                "time_multiplier": round(ds.time_multiplier, 6),
                                "mode": "stage10_v3",
                            }
                        )
                        ranked.append(row)
                    ranked.sort(key=lambda x: x.get("final_score", 0.0), reverse=True)
                    for i, row in enumerate(ranked, start=1):
                        row["rank"] = i
                else:
                    ranked = phase10.rank_solutions(solutions=payload)
                for row in ranked:
                    cur.execute(
                        pgsql.SQL(
                            """
                            INSERT INTO {s}.phase10_decision_scores(initiative_id, solution_id, score_payload)
                            VALUES (%s, %s, %s::jsonb)
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid, int(row["solution_id"]), json.dumps(row)),
                    )
        return {"ok": True, "initiative_id": iid, "scores": ranked}
    except Exception as e:
        log.exception("phase10 score failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase11/trace")
async def phase11_trace(body: Phase11TraceBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase11 = _get_phase11_runtime()
    if phase11 is None and not _brain_v3_only():
        return {"ok": False, "mode": "phase11_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        iid = int(str(body.initiative_id).lstrip("iI"))
        lim = max(20, min(2000, int(body.node_limit)))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL("SELECT product_id FROM {s}.initiatives WHERE id=%s LIMIT 1").format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                irow = cur.fetchone()
                if not irow:
                    return JSONResponse({"ok": False, "error": "Initiative not found"}, status_code=404)
                product_id = str(irow[0] or "")

                # Resolve available columns at runtime; older/newer schemas differ.
                cur.execute(
                    """
                    SELECT table_name, column_name
                    FROM information_schema.columns
                    WHERE table_schema=%s
                      AND table_name IN ('graph_nodes','graph_edges')
                    """,
                    (schema,),
                )
                col_rows = cur.fetchall() or []
                cols_by_table: dict[str, set[str]] = {"graph_nodes": set(), "graph_edges": set()}
                for tr in col_rows:
                    tname = str(tr[0] or "")
                    cname = str(tr[1] or "")
                    if tname in cols_by_table and cname:
                        cols_by_table[tname].add(cname)

                node_cols = cols_by_table.get("graph_nodes", set())
                edge_cols = cols_by_table.get("graph_edges", set())

                node_order_col = "updated_at" if "updated_at" in node_cols else "created_at"
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT node_key, node_type, label, attributes
                        FROM {s}.graph_nodes
                        WHERE initiative_id=%s
                        ORDER BY {order_col} DESC NULLS LAST
                        LIMIT %s
                        """
                    ).format(s=pgsql.Identifier(schema), order_col=pgsql.SQL(node_order_col)),
                    (iid, lim),
                )
                nrows = cur.fetchall() or []
                node_keys = [r[0] for r in nrows if r and r[0]]

                rel_expr = "relation_type" if "relation_type" in edge_cols else ("relation" if "relation" in edge_cols else "'RELATED_TO'")
                kind_expr = "ui_kind" if "ui_kind" in edge_cols else ("edge_type" if "edge_type" in edge_cols else "''")
                conf_expr = "strength" if "strength" in edge_cols else ("confidence" if "confidence" in edge_cols else "1.0")
                edge_order_col = "updated_at" if "updated_at" in edge_cols else "created_at"

                if node_keys:
                    if "initiative_id" in edge_cols:
                        cur.execute(
                            pgsql.SQL(
                                """
                                SELECT from_node_key, to_node_key,
                                       {rel_expr} AS relation,
                                       {kind_expr} AS edge_kind,
                                       {conf_expr} AS edge_conf
                                FROM {s}.graph_edges
                                WHERE initiative_id=%s
                                ORDER BY {order_col} DESC NULLS LAST
                                LIMIT %s
                                """
                            ).format(
                                s=pgsql.Identifier(schema),
                                rel_expr=pgsql.SQL(rel_expr),
                                kind_expr=pgsql.SQL(kind_expr),
                                conf_expr=pgsql.SQL(conf_expr),
                                order_col=pgsql.SQL(edge_order_col),
                            ),
                            (iid, lim * 2),
                        )
                    else:
                        cur.execute(
                            pgsql.SQL(
                                """
                                SELECT from_node_key, to_node_key,
                                       {rel_expr} AS relation,
                                       {kind_expr} AS edge_kind,
                                       {conf_expr} AS edge_conf
                                FROM {s}.graph_edges
                                WHERE product_id=%s
                                  AND from_node_key = ANY(%s)
                                  AND to_node_key = ANY(%s)
                                ORDER BY {order_col} DESC NULLS LAST
                                LIMIT %s
                                """
                            ).format(
                                s=pgsql.Identifier(schema),
                                rel_expr=pgsql.SQL(rel_expr),
                                kind_expr=pgsql.SQL(kind_expr),
                                conf_expr=pgsql.SQL(conf_expr),
                                order_col=pgsql.SQL(edge_order_col),
                            ),
                            (product_id, node_keys, node_keys, lim * 2),
                        )
                    erows = cur.fetchall() or []
                else:
                    erows = []
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, COALESCE(kind,''), COALESCE(text,'')
                        FROM {s}.evidence_notes
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        LIMIT 50
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                evid = cur.fetchall() or []
                if _brain_v3_only():
                    stage11 = _get_stage11()
                    trace = stage11.build_trace(
                        initiative_id=iid,
                        nodes=[{"id": r[0], "type": r[1], "label": r[2], "attributes": r[3] or {}} for r in nrows],
                        edges=[{"from": r[0], "to": r[1], "predicate": (r[2] or "RELATED_TO"), "edge_type": r[3], "confidence": to_float(r[4], 0.0)} for r in erows],
                        evidence=[{"id": int(r[0]), "title": r[1] or "", "summary": r[2] or ""} for r in evid],
                    )
                    trace["mode"] = "stage11_v3"
                else:
                    trace = phase11.build_trace(
                        initiative_id=iid,
                        nodes=[{"key": r[0], "type": r[1], "label": r[2], "attributes": r[3] or {}} for r in nrows],
                        edges=[{"from": r[0], "to": r[1], "relation": r[2], "type": r[3], "confidence": to_float(r[4], 0.0)} for r in erows],
                        evidence=[{"id": int(r[0]), "title": r[1] or "", "summary": r[2] or ""} for r in evid],
                    )
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase11_explainability_runs(initiative_id, trace_payload)
                        VALUES (%s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, json.dumps(trace)),
                )
        return trace
    except Exception as e:
        log.exception("phase11 trace failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase12/causal/realtime")
async def phase12_causal_realtime(body: Phase12RealtimeBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase12 = _get_phase12_runtime()
    if phase12 is None and not _brain_v3_only():
        return {"ok": False, "mode": "phase12_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        iid = int(str(body.initiative_id).lstrip("iI"))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                if _brain_v3_only():
                    stage12 = _get_stage12()

                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT confidence
                            FROM {s}.phase7_correlation_tags
                            WHERE initiative_id=%s
                            ORDER BY created_at DESC
                            LIMIT 256
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid,),
                    )
                    corr_vals = [max(0.0, min(1.0, to_float(r[0], 0.0))) for r in (cur.fetchall() or [])]

                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT score
                            FROM {s}.phase7_change_points
                            WHERE initiative_id=%s
                            ORDER BY created_at DESC
                            LIMIT 256
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid,),
                    )
                    cp_vals = [max(0.0, min(1.0, abs(to_float(r[0], 0.0)))) for r in (cur.fetchall() or [])]

                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT estimate
                            FROM {s}.phase7_causal_runs
                            WHERE initiative_id=%s
                            ORDER BY created_at DESC
                            LIMIT 256
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid,),
                    )
                    caus_vals = [max(0.0, min(1.0, abs(to_float(r[0], 0.0)))) for r in (cur.fetchall() or [])]

                    if not corr_vals:
                        corr_vals = [max(0.0, min(1.0, to_float(body.correlation_confidence, 0.0)))] * 12
                    if not cp_vals:
                        cp_vals = [max(0.0, min(1.0, to_float(body.change_score, 0.0)))] * 12
                    if not caus_vals:
                        caus_vals = [max(0.0, min(1.0, to_float(body.evidence_strength, 0.0)))] * 12

                    v3_out = stage12.realtime_score(
                        target="change_score",
                        treatment="correlation_confidence",
                        variables={
                            "correlation_confidence": corr_vals,
                            "change_score": cp_vals,
                            "evidence_strength": caus_vals,
                        },
                    )
                    mb_conf = max(
                        0.0,
                        min(1.0, to_float(((v3_out.get("markov_boundary") or {}).get("confidence")), 0.0)),
                    )
                    legacy_score = max(
                        0.0,
                        min(
                            1.0,
                            0.45 * max(0.0, min(1.0, to_float(body.correlation_confidence, 0.0)))
                            + 0.35 * max(0.0, min(1.0, to_float(body.change_score, 0.0)))
                            + 0.20 * max(0.0, min(1.0, to_float(body.evidence_strength, 0.0))),
                        ),
                    )
                    score = max(0.0, min(1.0, 0.60 * mb_conf + 0.40 * legacy_score))
                    payload = {
                        "initiative_id": iid,
                        "mode": "stage12_v3",
                        "score": round(score, 6),
                        "is_causal_candidate": bool(v3_out.get("is_causal_candidate", False)),
                        "tier": to_int(v3_out.get("tier"), 1),
                        "markov_boundary": v3_out.get("markov_boundary") or {},
                        "dowhy": v3_out.get("dowhy"),
                    }
                else:
                    out = phase12.realtime_score(
                        correlation_confidence=body.correlation_confidence,
                        change_score=body.change_score,
                        evidence_strength=body.evidence_strength,
                    )
                    payload = {"initiative_id": iid, **out}
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase12_causal_scores(initiative_id, score_payload)
                        VALUES (%s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, json.dumps(payload)),
                )
        return {"ok": True, **payload}
    except Exception as e:
        log.exception("phase12 causal realtime failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase13/act/render")
async def phase13_act_render(body: Phase13ActBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase13 = _get_phase13_runtime()
    if phase13 is None and not _brain_v3_only():
        return {"ok": False, "mode": "phase13_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        iid = int(str(body.initiative_id).lstrip("iI"))
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                cur.execute(
                    pgsql.SQL("SELECT COALESCE(title,''), COALESCE(description,'') FROM {s}.initiatives WHERE id=%s LIMIT 1").format(
                        s=pgsql.Identifier(schema)
                    ),
                    (iid,),
                )
                row = cur.fetchone()
                if not row:
                    return JSONResponse({"ok": False, "error": "Initiative not found"}, status_code=404)
                cur.execute(
                    pgsql.SQL(
                        """
                        SELECT id, COALESCE(text,''), COALESCE(kind,'')
                        FROM {s}.evidence_notes
                        WHERE initiative_id=%s
                        ORDER BY created_at DESC
                        LIMIT 20
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid,),
                )
                evid = cur.fetchall() or []
                evidence = [((r[1] or "") + " " + (r[2] or "")).strip() for r in evid if ((r[1] or "") + (r[2] or "")).strip()]

                if _brain_v3_only():
                    stage13 = _get_stage13()
                    if stage13 is None:
                        return {"ok": False, "mode": "stage13_v3_unavailable"}
                    task = (os.getenv("PHASE13_DEFAULT_TASK", "prd") or "prd").strip().lower()
                    if task not in {"prd", "pr", "figma", "email"}:
                        task = "prd"

                    cur.execute(
                        pgsql.SQL(
                            """
                            SELECT af.subject, af.predicate, af.object
                            FROM {s}.atomic_facts af
                            JOIN {s}.signals sg ON sg.id = af.signal_id
                            WHERE sg.initiative_id=%s
                            ORDER BY af.created_at DESC
                            LIMIT 40
                            """
                        ).format(s=pgsql.Identifier(schema)),
                        (iid,),
                    )
                    fact_rows = cur.fetchall() or []
                    kg_facts = [
                        f"{str(fr[0] or '').strip()} {str(fr[1] or '').strip()} {str(fr[2] or '').strip()}".strip()
                        for fr in fact_rows
                        if str(fr[0] or "").strip() and str(fr[1] or "").strip() and str(fr[2] or "").strip()
                    ]
                    citations = [f"E{to_int(r[0], 0)}" for r in evid if r and r[0] is not None]
                    act = await stage13.render(
                        task=task,
                        title=row[0] or "",
                        summary=body.summary or row[1] or "",
                        evidence=evidence,
                        citations=citations,
                        kg_facts=kg_facts,
                    )
                    out = {"ok": True, "mode": "stage13_v3", **act.to_dict()}
                else:
                    out = await phase13.render_action_plan(
                        initiative_title=row[0] or "",
                        summary=body.summary or row[1] or "",
                        evidence=evidence,
                    )
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase13_act_outputs(initiative_id, output_payload)
                        VALUES (%s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (iid, json.dumps(out)),
                )
        return out
    except Exception as e:
        log.exception("phase13 act render failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


@app.post("/api/phase14/optimize")
async def phase14_optimize(body: Phase14OptimizeBody, request: Request):
    if not SUPABASE_DB_URL:
        return JSONResponse({"error": "SUPABASE_DB_URL not configured"}, status_code=503)
    phase14 = _get_phase14_runtime()
    if phase14 is None:
        return {"ok": False, "mode": "phase14_disabled"}
    try:
        from psycopg2 import sql as pgsql

        schema = _schema_from_request(request)
        with _wd_conn() as conn:
            with conn.cursor() as cur:
                _, _, _, auth_err = _workspace_auth(cur, request, capability="data.read")
                if auth_err:
                    return auth_err
                _ensure_product_domain(cur, schema)
                out = phase14.optimization_mode(days_live=int(body.days_live), replay_events=int(body.replay_events))
                cur.execute(
                    pgsql.SQL(
                        """
                        INSERT INTO {s}.phase14_optimizer_runs(mode, decision_payload)
                        VALUES (%s, %s::jsonb)
                        """
                    ).format(s=pgsql.Identifier(schema)),
                    (str(out.get("mode") or ""), json.dumps(out)),
                )
        return {"ok": True, **out}
    except Exception as e:
        log.exception("phase14 optimize failed: %s", e)
        return JSONResponse({"ok": False, "error": str(e)}, status_code=500)


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8765, reload=False)
