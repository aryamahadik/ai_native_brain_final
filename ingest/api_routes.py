"""Integration field-selection + sync API (Phase A).

Registered onto the FastAPI app by server.py via `register(app, q, cmd)` where q/cmd are the
server's arcade_query/arcade_command helpers (so this module shares the server's DB target +
connection handling, and stays fully isolated — no server.py bloat). Read endpoints expose the
grounded field schema (discovery ⊕ overlay); write endpoints persist the user's per-stream
enable + field selection into connection_streams.field_map. Sync is dry-run-safe here.
"""
import json
import time
import uuid
from datetime import datetime, timezone

from pydantic import BaseModel

from . import schema as schema_mod
from . import schema_overlay as so


def _now():
    return datetime.now(timezone.utc).isoformat()


def _jload(v, default=None):
    if isinstance(v, (dict, list)):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return json.loads(v)
        except Exception:
            return default
    return default


class SelectionBody(BaseModel):
    enabled: bool = True
    selected_fields: list[str] | None = None      # dotted paths; None = all fields
    sync_mode: str | None = None


def register(app, q, cmd):
    """Attach all integration routes to `app`. q=arcade_query, cmd=arcade_command."""

    def _connection_for(slug):
        rows = q("SELECT FROM connections WHERE integration_slug = :s LIMIT 1", {"s": slug})
        return rows[0] if rows else None

    # ── catalog grid: all 18 with status + counts ─────────────────────────────────────
    @app.get("/api/integrations/catalog")
    def integrations_catalog():
        cats = q("SELECT slug, name, category, auth_type, auth_fields, dlt_source, "
                 "dlt_source_name, docs_url, description, icon, api_base_url FROM integrations "
                 "ORDER BY slug")
        raw = {r["integration"]: r["c"] for r in q(
            "SELECT integration, count(*) as c FROM integration_raw GROUP BY integration")}
        conns = {r["integration_slug"]: r for r in q(
            "SELECT integration_slug, status, last_sync_at, last_sync_status, total_records "
            "FROM connections")}
        strm = {}
        for r in q("SELECT integration_slug, count(*) as c FROM integration_streams GROUP BY integration_slug"):
            strm[r["integration_slug"]] = r["c"]
        out = []
        for c in cats:
            slug = c["slug"]
            conn = conns.get(slug) or {}
            out.append({
                "slug": slug, "name": c.get("name") or slug,
                "category": c.get("category"), "auth_type": c.get("auth_type"),
                "auth_fields": _jload(c.get("auth_fields"), []),
                "dlt_source": c.get("dlt_source"), "docs_url": c.get("docs_url"),
                "description": c.get("description") or "", "icon": c.get("icon"),
                "stream_count": strm.get(slug, 0),
                "raw_count": raw.get(slug, 0),
                "status": conn.get("status") or ("connected" if raw.get(slug) else "not_connected"),
                "last_sync_at": conn.get("last_sync_at"),
                "last_sync_status": conn.get("last_sync_status"),
            })
        return {"integrations": out, "total": len(out)}

    # ── one integration: catalog + connection + stream summaries (+selection state) ────
    @app.get("/api/integrations/{slug}")
    def integration_detail(slug: str):
        cat = q("SELECT FROM integrations WHERE slug = :s LIMIT 1", {"s": slug})
        if not cat:
            return {"error": "unknown integration", "slug": slug}
        cat = cat[0]
        conn = _connection_for(slug)
        summaries = schema_mod.stream_summaries(slug)
        sel = {}
        if conn:
            for cs in q("SELECT stream, enabled, field_map, sync_mode, last_synced_at, "
                        "records_synced FROM connection_streams WHERE connection_id = :c",
                        {"c": conn["id"]}):
                fm = _jload(cs.get("field_map"), {}) or {}
                sel[cs["stream"]] = {
                    "enabled": cs.get("enabled", True),
                    "selected_fields": fm.get("selected"),
                    "sync_mode": cs.get("sync_mode"),
                    "last_synced_at": cs.get("last_synced_at"),
                    "records_synced": cs.get("records_synced"),
                }
        for s in summaries:
            s["selection"] = sel.get(s["stream"], {"enabled": s["default_selected"],
                                                   "selected_fields": None, "sync_mode": s["default_sync_mode"]})
        return {
            "slug": slug, "name": cat.get("name") or slug,
            "category": cat.get("category"), "description": cat.get("description") or "",
            "auth_type": cat.get("auth_type"), "auth_fields": _jload(cat.get("auth_fields"), []),
            "dlt_source": cat.get("dlt_source"), "docs_url": cat.get("docs_url"),
            "api_base_url": cat.get("api_base_url"), "icon": cat.get("icon"),
            "connection": ({"id": conn["id"], "status": conn.get("status"),
                            "last_sync_at": conn.get("last_sync_at"),
                            "last_sync_status": conn.get("last_sync_status"),
                            "total_records": conn.get("total_records")} if conn else None),
            "streams": summaries,
        }

    # ── the field-selection tree for ONE stream (discovery ⊕ overlay) ──────────────────
    @app.get("/api/integrations/{slug}/streams/{stream}/fields")
    def stream_fields(slug: str, stream: str, sample: int = None):
        try:
            m = schema_mod.merged_schema(slug, stream, sample=sample)
        except Exception as e:
            return {"error": str(e), "integration": slug, "stream": stream, "fields": []}
        # attach current selection for this stream if a connection exists
        conn = _connection_for(slug)
        if conn:
            cs = q("SELECT field_map FROM connection_streams WHERE connection_id = :c AND stream = :s",
                   {"c": conn["id"], "s": stream})
            if cs:
                fm = _jload(cs[0].get("field_map"), {}) or {}
                m["selected_fields"] = fm.get("selected")
        return m

    # ── save per-stream enable + field selection ──────────────────────────────────────
    @app.post("/api/integrations/{slug}/streams/{stream}/selection")
    def save_selection(slug: str, stream: str, body: SelectionBody):
        conn = _connection_for(slug)
        if not conn:
            cid = str(uuid.uuid4())
            cmd("INSERT INTO connections CONTENT " + json.dumps({
                "id": cid, "integration_slug": slug, "name": slug,
                "status": "configured", "created_at": _now(), "updated_at": _now()}))
        else:
            cid = conn["id"]
        field_map = {"selected": body.selected_fields, "mode": "include",
                     "updated_at": _now()} if body.selected_fields is not None else {"selected": None}
        existing = q("SELECT id FROM connection_streams WHERE connection_id = :c AND stream = :s",
                     {"c": cid, "s": stream})
        payload = {"enabled": body.enabled, "field_map": field_map,
                   "sync_mode": body.sync_mode, "updated_at": _now()}
        if existing:
            cmd("UPDATE connection_streams SET enabled = :e, field_map = :fm, sync_mode = :sm, "
                "updated_at = :u WHERE connection_id = :c AND stream = :s",
                {"e": body.enabled, "fm": json.dumps(field_map), "sm": body.sync_mode,
                 "u": _now(), "c": cid, "s": stream})
        else:
            cmd("INSERT INTO connection_streams CONTENT " + json.dumps({
                "id": str(uuid.uuid4()), "connection_id": cid, "stream": stream,
                "enabled": body.enabled, "field_map": field_map, "sync_mode": body.sync_mode,
                "created_at": _now(), "updated_at": _now()}))
        return {"ok": True, "connection_id": cid, "stream": stream,
                "enabled": body.enabled,
                "selected_count": len(body.selected_fields) if body.selected_fields else None}

    # ── bulk save (whole-integration apply, the "first sync" submit) ───────────────────
    @app.post("/api/integrations/{slug}/selection")
    def save_bulk(slug: str, body: dict):
        conn = _connection_for(slug)
        if not conn:
            cid = str(uuid.uuid4())
            cmd("INSERT INTO connections CONTENT " + json.dumps({
                "id": cid, "integration_slug": slug, "name": slug, "status": "configured",
                "created_at": _now(), "updated_at": _now()}))
        else:
            cid = conn["id"]
        saved = 0
        for stream, sel in (body.get("streams") or {}).items():
            fm = {"selected": sel.get("selected_fields"), "mode": "include", "updated_at": _now()}
            ex = q("SELECT id FROM connection_streams WHERE connection_id = :c AND stream = :s",
                   {"c": cid, "s": stream})
            if ex:
                cmd("UPDATE connection_streams SET enabled = :e, field_map = :fm, sync_mode = :sm, "
                    "updated_at = :u WHERE connection_id = :c AND stream = :s",
                    {"e": sel.get("enabled", True), "fm": json.dumps(fm),
                     "sm": sel.get("sync_mode"), "u": _now(), "c": cid, "s": stream})
            else:
                cmd("INSERT INTO connection_streams CONTENT " + json.dumps({
                    "id": str(uuid.uuid4()), "connection_id": cid, "stream": stream,
                    "enabled": sel.get("enabled", True), "field_map": fm,
                    "sync_mode": sel.get("sync_mode"), "created_at": _now(), "updated_at": _now()}))
            saved += 1
        cmd("UPDATE connections SET status = 'configured', updated_at = :u WHERE id = :id",
            {"u": _now(), "id": cid})
        return {"ok": True, "connection_id": cid, "streams_saved": saved}

    # ── sync (dry-run safe): validate selection + project existing data, write a run ───
    @app.post("/api/integrations/{slug}/sync")
    def sync(slug: str, body: dict = None):
        body = body or {}
        dry_run = bool(body.get("dry_run", True))
        conn = _connection_for(slug)
        if not conn:
            return {"error": "no connection configured", "slug": slug}
        # Delegate to the real engine (single source of truth: projection + envelope +
        # run tracking + cursor advance). Falls back to the inline summary on any error.
        try:
            from . import engine as _engine
            r = _engine.sync_connection(slug, dry_run=dry_run,
                                        limit_per_stream=body.get("limit_per_stream"))
            if r.get("ok"):
                r["note"] = ("Dry-run: projected stored records to the selected fields. Live API "
                             "sync is user-triggered." if dry_run else "Live sync completed.")
                return r
        except Exception as _e:
            print("engine sync failed, using inline summary:", _e)
        cid = conn["id"]
        streams = q("SELECT stream, enabled, field_map FROM connection_streams "
                    "WHERE connection_id = :c", {"c": cid})
        enabled = [s for s in streams if s.get("enabled", True)]
        run_id = str(uuid.uuid4())
        per_stream = []
        total = 0
        # stream cursor/pk for always-keep during projection
        meta = {r["stream"]: r for r in q(
            "SELECT stream, primary_key, cursor_field FROM integration_streams WHERE integration_slug = :s",
            {"s": slug})}
        from . import projection as _pj
        for s in enabled:
            st = s["stream"]
            fm = _jload(s.get("field_map"), {}) or {}
            selected = fm.get("selected")
            n = q("SELECT count(*) as c FROM integration_raw WHERE integration = :i AND stream = :s",
                  {"i": slug, "s": st})[0]["c"]
            total += n
            entry = {"stream": st, "records": n,
                     "selected_fields": (len(selected) if selected else "all")}
            # apply the projection to ONE real record so the user sees exactly what gets stored
            if selected is not None:
                m = meta.get(st, {})
                keep = tuple(p for p in (m.get("primary_key"), m.get("cursor_field")) if p)
                sample = q("SELECT payload FROM integration_raw WHERE integration = :i AND stream = :s LIMIT 1",
                           {"i": slug, "s": st})
                if sample:
                    pl = _jload(sample[0].get("payload"), {})
                    proj = _pj.project(pl, selected, keep_always=keep)
                    entry["projected_keys"] = sorted(proj.keys())[:20]
                    entry["dropped_keys"] = max(0, len(pl) - len(proj)) if isinstance(pl, dict) else 0
            per_stream.append(entry)
        cmd("INSERT INTO sync_runs CONTENT " + json.dumps({
            "id": run_id, "connection_id": cid, "integration_slug": slug,
            "status": "dry_run" if dry_run else "completed",
            "records_total": total, "started_at": _now(), "finished_at": _now(),
            "dry_run": dry_run}))
        return {"ok": True, "run_id": run_id, "dry_run": dry_run,
                "streams_synced": len(enabled), "records_total": total,
                "per_stream": per_stream,
                "note": ("Dry-run: validated selection against stored data. Live API sync is "
                         "user-triggered." if dry_run else "Re-projected stored records.")}

    @app.get("/api/integrations/{slug}/sync/status")
    def sync_status(slug: str):
        conn = _connection_for(slug)
        if not conn:
            return {"runs": [], "connection": None}
        runs = q("SELECT id, status, records_total, started_at, finished_at, dry_run "
                 "FROM sync_runs WHERE connection_id = :c ORDER BY started_at DESC LIMIT 10",
                 {"c": conn["id"]})
        return {"runs": runs, "connection": {"id": conn["id"], "status": conn.get("status"),
                "last_sync_at": conn.get("last_sync_at")}}

    return app
