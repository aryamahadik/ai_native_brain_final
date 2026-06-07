"""FastAPI router for the ingestion control plane — connect, configure streams, sync, schedule.

Mounted by server.py via `app.include_router(ingest.api.router)`. Kept dependency-light: it talks
to ArcadeDB (atmos_kg) through `ingest.arcade_io` (httpx only) and SPAWNS the actual sync as a
detached `ingest.run_sync` subprocess in BRAIN_PYTHON (system python3, which has dlt) — exactly the
pattern server.py uses for `/api/brain/run`. It never imports dlt/engine, so the .venv chat server
stays free of the ML/ingestion deps.
"""
import json
import os
import subprocess
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Body
from pydantic import BaseModel

from . import arcade_io, scheduler

router = APIRouter()

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BRAIN_PYTHON = os.environ.get(
    "BRAIN_PYTHON", "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3")
KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")
SYNC_LOG = "/tmp/atmos_ingest_sync.log"


def _now():
    return datetime.now(timezone.utc).isoformat()


def _env():
    return {**os.environ, "BRAIN_DB": KG_DB}


def _spawn_sync(connection_id, mode="incremental", trigger="manual", streams=None):
    args = [BRAIN_PYTHON, "-u", "-m", "ingest.run_sync", connection_id, "--mode", mode, "--trigger", trigger]
    if streams:
        args += ["--streams", ",".join(streams)]
    logf = open(SYNC_LOG, "ab")
    subprocess.Popen(args, cwd=str(PROJECT_ROOT), stdout=logf, stderr=logf,
                     start_new_session=True, env=_env())


def _dry_run(connection_id, mode="incremental"):
    r = subprocess.run(
        [BRAIN_PYTHON, "-m", "ingest.run_sync", connection_id, "--mode", mode, "--dry-run"],
        cwd=str(PROJECT_ROOT), capture_output=True, text=True, timeout=180, env=_env())
    try:
        return json.loads(r.stdout)
    except Exception:
        return {"status": "error", "error": (r.stderr or r.stdout or "")[-800:]}


# ── catalog ──────────────────────────────────────────────────────────────────
@router.get("/api/integrations/catalog")
def catalog():
    """The integrations + integration_streams catalog that drives the connect UI."""
    integs = arcade_io.query("SELECT FROM integrations ORDER BY name")
    streams = arcade_io.query("SELECT FROM integration_streams ORDER BY integration_slug, sort_order")
    by_slug = {}
    for s in streams:
        by_slug.setdefault(s.get("integration_slug"), []).append({
            k: s.get(k) for k in ("stream", "display_name", "description", "primary_key",
                                  "cursor_field", "default_sync_mode", "default_selected",
                                  "endpoint_path", "sort_order")})
    out = []
    for it in integs:
        d = {k: it.get(k) for k in ("slug", "name", "icon", "description", "category", "auth_type",
                                    "auth_fields", "api_base_url", "api_base_url_options", "api_type",
                                    "pagination", "rate_limit_note", "docs_url", "dlt_source",
                                    "dlt_source_name", "enabled")}
        d["streams"] = by_slug.get(it.get("slug"), [])
        out.append(d)
    return {"integrations": out}


# ── connections ──────────────────────────────────────────────────────────────
def _connection_summary(c):
    cid = c.get("id")
    streams = arcade_io.query(
        "SELECT stream, enabled, sync_mode, cursor_field, last_cursor_value, last_synced_at, records_synced "
        "FROM connection_streams WHERE connection_id = :c", {"c": cid})
    return {
        "id": cid, "integration_slug": c.get("integration_slug"), "name": c.get("name"),
        "status": c.get("status"), "region": c.get("region"), "schedule": c.get("schedule"),
        "last_sync_at": c.get("last_sync_at"), "last_sync_status": c.get("last_sync_status"),
        "total_records": c.get("total_records"),
        "stream_count": len(streams),
        "enabled_count": sum(1 for s in streams if s.get("enabled")),
        "streams": streams,
        "has_credentials": bool(c.get("auth_config")),
    }


@router.get("/api/connections")
def list_connections():
    conns = arcade_io.query("SELECT FROM connections ORDER BY integration_slug")
    return {"connections": [_connection_summary(c) for c in conns]}


@router.get("/api/connections/{cid}")
def get_connection(cid: str):
    c = arcade_io.one("SELECT FROM connections WHERE id = :id", {"id": cid})
    if not c:
        return {"error": "not_found"}
    return _connection_summary(c)


class ConnectionIn(BaseModel):
    integration_slug: str
    name: Optional[str] = None
    auth_config: dict = {}
    region: Optional[str] = None
    api_base_url: Optional[str] = None


def _seed_streams(connection_id, slug):
    """Idempotently create connection_streams rows from the integration_streams catalog."""
    have = {r.get("stream") for r in arcade_io.query(
        "SELECT stream FROM connection_streams WHERE connection_id = :c", {"c": connection_id})}
    cat = arcade_io.query("SELECT FROM integration_streams WHERE integration_slug = :s ORDER BY sort_order", {"s": slug})
    created = 0
    for s in cat:
        if s.get("stream") in have:
            continue
        arcade_io.command("INSERT INTO connection_streams CONTENT " + json.dumps({
            "id": str(uuid.uuid4()), "connection_id": connection_id, "stream": s.get("stream"),
            "enabled": bool(s.get("default_selected")), "sync_mode": s.get("default_sync_mode") or "full_refresh",
            "cursor_field": s.get("cursor_field"), "last_cursor_value": None, "last_synced_at": None,
            "records_synced": 0, "filters": {}, "field_map": s.get("default_field_map") or {},
            "created_at": _now(), "updated_at": _now()}, default=str))
        created += 1
    return created


@router.post("/api/connections")
def create_connection(body: ConnectionIn):
    integ = arcade_io.one("SELECT slug, name, api_base_url FROM integrations WHERE slug = :s",
                          {"s": body.integration_slug})
    if not integ:
        return {"error": "unknown_integration", "slug": body.integration_slug}
    existing = arcade_io.one("SELECT id FROM connections WHERE integration_slug = :s", {"s": body.integration_slug})
    cid = existing.get("id") if existing else str(uuid.uuid4())
    doc = {"id": cid, "integration_slug": body.integration_slug,
           "name": body.name or integ.get("name"), "auth_config": body.auth_config or {},
           "region": body.region, "api_base_url": body.api_base_url or integ.get("api_base_url"),
           "status": "active", "schedule": "manual", "updated_at": _now()}
    if existing:
        sets = ", ".join(f"{k} = :{k}" for k in ("name", "auth_config", "region", "api_base_url", "status", "updated_at"))
        arcade_io.command(f"UPDATE connections SET {sets} WHERE id = :id", dict(doc, id=cid))
    else:
        doc["created_at"] = _now()
        doc["dlt_pipeline_name"] = f"atmos_{body.integration_slug}_{cid[:8]}"
        arcade_io.command("INSERT INTO connections CONTENT " + json.dumps(doc, default=str))
    seeded = _seed_streams(cid, body.integration_slug)
    return {"ok": True, "id": cid, "created": not existing, "streams_seeded": seeded}


@router.post("/api/connections/{cid}/streams/seed")
def seed_streams(cid: str):
    c = arcade_io.one("SELECT integration_slug FROM connections WHERE id = :id", {"id": cid})
    if not c:
        return {"error": "not_found"}
    return {"ok": True, "seeded": _seed_streams(cid, c.get("integration_slug"))}


class StreamPatch(BaseModel):
    stream: str
    enabled: Optional[bool] = None
    sync_mode: Optional[str] = None
    filters: Optional[dict] = None
    field_map: Optional[dict] = None


@router.patch("/api/connections/{cid}/streams")
def patch_streams(cid: str, patches: list[StreamPatch] = Body(...)):
    n = 0
    for p in patches:
        updates = {"updated_at": _now()}
        for k in ("enabled", "sync_mode", "filters", "field_map"):
            v = getattr(p, k)
            if v is not None:
                updates[k] = v
        sets = ", ".join(f"{k} = :{k}" for k in updates)
        arcade_io.command(f"UPDATE connection_streams SET {sets} WHERE connection_id = :c AND stream = :s",
                          dict(updates, c=cid, s=p.stream))
        n += 1
    return {"ok": True, "updated": n}


class ScheduleIn(BaseModel):
    schedule: str  # 'manual' | 'off' | 'hourly' | 'daily' | 'weekly' | 'every:<n><m|h|d>'


@router.put("/api/connections/{cid}/schedule")
def set_schedule(cid: str, body: ScheduleIn):
    interval = scheduler.parse_schedule(body.schedule)
    arcade_io.command("UPDATE connections SET schedule = :s, updated_at = :u WHERE id = :id",
                      {"s": body.schedule, "u": _now(), "id": cid})
    return {"ok": True, "schedule": body.schedule, "interval_seconds": interval,
            "auto": interval is not None}


# ── sync ─────────────────────────────────────────────────────────────────────
class SyncIn(BaseModel):
    mode: str = "incremental"   # 'incremental' | 'backfill'
    streams: Optional[list] = None


@router.post("/api/connections/{cid}/sync")
def sync(cid: str, body: SyncIn = SyncIn()):
    c = arcade_io.one("SELECT id FROM connections WHERE id = :id", {"id": cid})
    if not c:
        return {"error": "not_found"}
    _spawn_sync(cid, mode=body.mode, trigger="manual", streams=body.streams)
    return {"ok": True, "status": "started", "connection_id": cid, "mode": body.mode}


@router.post("/api/connections/sync-all")
def sync_all(body: SyncIn = SyncIn()):
    conns = arcade_io.query("SELECT id FROM connections WHERE status = 'active'")
    for c in conns:
        _spawn_sync(c.get("id"), mode=body.mode, trigger="sync_all")
    return {"ok": True, "status": "started", "count": len(conns), "mode": body.mode}


@router.post("/api/connections/{cid}/sync/dry-run")
def sync_dry_run(cid: str, body: SyncIn = SyncIn()):
    return _dry_run(cid, mode=body.mode)


@router.get("/api/connections/{cid}/sync/status")
def sync_status(cid: str):
    run = arcade_io.one(
        "SELECT FROM sync_runs WHERE connection_id = :c ORDER BY started_at DESC LIMIT 1", {"c": cid})
    if not run:
        return {"running": False, "status": "never", "streams": []}
    sstreams = arcade_io.query(
        "SELECT stream, status, records, error, started_at, finished_at FROM sync_run_streams "
        "WHERE sync_run_id = :r ORDER BY started_at", {"r": run.get("id")})
    return {
        "running": run.get("status") == "running",
        "status": run.get("status"), "run_id": run.get("id"), "trigger": run.get("trigger"),
        "mode": run.get("mode"), "started_at": run.get("started_at"),
        "finished_at": run.get("finished_at"), "records_total": run.get("records_total"),
        "error": run.get("error"), "streams": sstreams,
    }


@router.get("/api/connections/{cid}/activity")
def activity(cid: str, limit: int = 30):
    runs = arcade_io.query(
        "SELECT id, status, trigger, mode, started_at, finished_at, records_total, error "
        "FROM sync_runs WHERE connection_id = :c ORDER BY started_at DESC LIMIT :n",
        {"c": cid, "n": int(limit)})
    return {"runs": runs}


@router.get("/api/ingest/scheduler/due")
def scheduler_due():
    """Connections currently due for an auto-sync (the scheduler tick reads this; never auto-fires here)."""
    return scheduler.tick(spawn=False)
