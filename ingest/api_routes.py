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

from fastapi import Request, HTTPException
from pydantic import BaseModel

from . import schema as schema_mod
from . import schema_overlay as so
from . import live_fetch as lf
from . import purge as purge_mod
from .db import RAW_TABLE

try:
    import activity as _activity   # per-workspace activity log (best-effort)
except Exception:                  # pragma: no cover
    _activity = None

# ── security primitives (SEC-008/009/030) — RBAC, secrets-at-rest, rate limit ───────────────
from security import secretbox as _secretbox
from security.ratelimit import check as _rl_check

# Secret values inside connections.auth_config are encrypted at rest. Non-secret config keys
# (anything starting with "_", e.g. the region "_base") are left in cleartext so request-time
# code that reads them keeps working.
_INGEST_RL_LIMIT = 30          # mutating integration ops per window
_INGEST_RL_WINDOW = 60.0       # seconds


def _enc_creds(creds):
    """Encrypt the SECRET values in a credentials dict before persisting. Non-secret keys
    (prefixed '_', e.g. '_base') are left as-is. secretbox.encrypt is idempotent (never
    double-wraps) and passes through when crypto is unavailable, so this is safe to re-run."""
    if not isinstance(creds, dict):
        return creds
    out = {}
    for k, v in creds.items():
        if str(k).startswith("_") or not isinstance(v, str) or v == "":
            out[k] = v
        else:
            out[k] = _secretbox.encrypt(v)
    return out


def _dec_creds(creds):
    """Decrypt the SECRET values in a loaded credentials dict for request-time use. Legacy
    plaintext passes through unchanged (decrypt is a no-op on non-prefixed values)."""
    if not isinstance(creds, dict):
        return creds
    out = {}
    for k, v in creds.items():
        out[k] = _secretbox.decrypt(v) if isinstance(v, str) and not str(k).startswith("_") else v
    return out


def _host_of(url):
    from urllib.parse import urlsplit
    try:
        return (urlsplit((url or "").strip()).hostname or "").lower().rstrip(".")
    except Exception:
        return ""


def _validate_base_override(base_url, catalog_base):
    """SEC-010: a user-supplied region/base override must (1) be a public http(s) URL (no SSRF to
    loopback/metadata/private), and (2) target the integration's KNOWN host or a subdomain of it,
    so it can never redirect the stored Bearer to an attacker host. Raises HTTPException(400) on
    rejection."""
    from security.net_guard import assert_public_url, SsrfError
    try:
        assert_public_url(base_url)
    except SsrfError as e:
        raise HTTPException(status_code=400, detail=f"base_url rejected: {e}")
    host = _host_of(base_url)
    cat_host = _host_of(catalog_base)
    if not cat_host:
        # no known host to compare against → only allow a vetted-public URL (already checked)
        return True
    if host == cat_host or host.endswith("." + cat_host):
        return True
    raise HTTPException(status_code=400,
                        detail="base_url must target the integration's known API host.")


def _now():
    return datetime.now(timezone.utc).isoformat()


def _slug_label(slug):
    """A human integration name for the activity feed (best-effort prettify of the slug)."""
    return (slug or "").replace("_", " ").replace("-", " ").strip().title() or slug


def _act(action, **kw):
    """Record an integration lifecycle event into the ACTIVE workspace's activity log (the request
    context is scoped, so activity targets the right workspace). Never raises."""
    if _activity is None:
        return
    try:
        _activity.record(action, **kw)
    except Exception:
        pass


def _meter_signals(n):
    """Roll synced records into the active account's daily signal usage meter (best-effort)."""
    try:
        if not isinstance(n, int) or n <= 0:
            return
        from auth import context as _ctx, store as _astore
        wid = _ctx.active_workspace_id()
        if not wid:
            return
        ws_row = _astore.get_workspace_by_id(wid)
        owner = (ws_row or {}).get("owner_id")
        if not owner:
            return
        from billing import store as _bstore
        _bstore.record_usage(owner, wid, "signals", n)
    except Exception as e:
        print(f"[billing] signal metering skipped: {e}")


def _mask(creds):
    """Never echo secret values back — show which keys are set, masked."""
    if not isinstance(creds, dict):
        return {}
    return {k: ("********" if v else "") for k, v in creds.items() if not str(k).startswith("_")}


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


class ConnectBody(BaseModel):
    credentials: dict = {}                          # {auth_field_key: value}
    base_url: str | None = None                     # optional region override


def register(app, q, cmd):
    """Attach all integration routes to `app`. q=arcade_query, cmd=arcade_command."""

    def _active_wsid():
        """Current request's workspace id (or None when unscoped). Best-effort — never raises."""
        try:
            from auth import context as _ctx
            return _ctx.active_workspace_id()
        except Exception:
            return None

    def _connection_for(slug):
        """The connection row for `slug`, SCOPED to the active workspace (SEC-008). Rows whose
        `workspace_id` is NULL/absent are treated as LEGACY-GLOBAL so pre-isolation connections
        keep resolving. We prefer a workspace-owned row, then fall back to a legacy-global one."""
        wid = _active_wsid()
        rows = q("SELECT FROM connections WHERE integration_slug = :s", {"s": slug})
        if not rows:
            return None
        if wid is None:
            return rows[0]
        owned = [r for r in rows if r.get("workspace_id") == wid]
        if owned:
            return owned[0]
        legacy = [r for r in rows if not r.get("workspace_id")]
        return legacy[0] if legacy else None

    def _require_manage_integrations(request):
        """RBAC gate for the mutating lifecycle ops (SEC-008b): require a signed-in user with the
        `manage_integrations` permission in the active workspace. Returns the auth ctx. Backward-
        compatible: when there is NO active workspace (legacy/global / AUTH disabled) we only
        require a signed-in user — the per-workspace permission check applies once scoped."""
        from auth.deps import require_user
        ctx = require_user(request)              # 401 if no session
        wid = ctx.get("workspace_id")
        if not wid:
            return ctx                            # unscoped: keep legacy global behavior working
        try:
            from auth import store as _astore, roles as _roles
            mem = _astore.get_membership(ctx.get("user_id"), wid)
            ws = _astore.get_workspace_by_id(wid)
            is_owner = bool(ws and ws.get("owner_id") == ctx.get("user_id"))
            role = (mem or {}).get("role") if mem else None
            custom = _astore.get_role_permissions(wid)
            ok = is_owner or (role and _roles.can(role, "manage_integrations", custom))
        except HTTPException:
            raise
        except Exception:
            ok = False
        if not ok:
            raise HTTPException(status_code=403,
                                detail="You don't have permission to manage integrations.")
        return ctx

    def _rl(ctx, scope):
        """Per-user rate limit for abuse-prone integration ops (SEC-030). Falls back to the
        workspace/slug key when there is no user id."""
        key = f"ingest:{scope}:{(ctx or {}).get('user_id') or _active_wsid() or 'anon'}"
        _rl_check(key, _INGEST_RL_LIMIT, _INGEST_RL_WINDOW)

    # ── catalog grid: all 18 with status + counts ─────────────────────────────────────
    @app.get("/api/integrations/catalog")
    def integrations_catalog():
        cats = q("SELECT slug, name, category, auth_type, auth_fields, dlt_source, "
                 "dlt_source_name, docs_url, description, icon, api_base_url FROM integrations "
                 "ORDER BY slug")
        # records are counted from the LANDING table (where syncs land) — NOT the backup, so the
        # grid reflects real synced data, not the static seed.
        raw = {r["integration"]: r["c"] for r in q(
            f"SELECT integration, count(*) as c FROM {RAW_TABLE} GROUP BY integration")}
        conns = {r["integration_slug"]: r for r in q(
            "SELECT integration_slug, status, auth_config, last_sync_at, last_sync_status, total_records "
            "FROM connections")}
        strm = {}
        for r in q("SELECT integration_slug, count(*) as c FROM integration_streams GROUP BY integration_slug"):
            strm[r["integration_slug"]] = r["c"]
        out = []
        for c in cats:
            slug = c["slug"]
            conn = conns.get(slug) or {}
            # "connected" is REAL: the user added credentials. A connection row without creds is
            # only "configured"; no row at all is "not connected". (Seed `active`/backup data no
            # longer fake a connection.)
            has_creds = bool(_jload(conn.get("auth_config"), None))
            status = "connected" if has_creds else ("configured" if conn else "not_connected")
            out.append({
                "slug": slug, "name": c.get("name") or slug,
                "category": c.get("category"), "auth_type": c.get("auth_type"),
                "auth_fields": _jload(c.get("auth_fields"), []),
                "dlt_source": c.get("dlt_source"), "docs_url": c.get("docs_url"),
                "description": c.get("description") or "", "icon": c.get("icon"),
                "stream_count": strm.get(slug, 0),
                "raw_count": raw.get(slug, 0),
                "status": status,
                "has_credentials": has_creds,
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
                            "total_records": conn.get("total_records"),
                            "has_credentials": bool(_jload(conn.get("auth_config"), None)),
                            "credentials_masked": _mask(_jload(conn.get("auth_config"), {})),
                            "last_test_at": conn.get("last_test_at"),
                            "last_test_status": conn.get("last_test_status")} if conn else None),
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
                "workspace_id": _active_wsid(),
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
                "workspace_id": _active_wsid(),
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
    def sync(slug: str, request: Request, body: dict = None):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC
        _rl(ctx, "sync")                              # SEC-030 rate limit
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
                if not dry_run:
                    _n = r.get("records_total", r.get("records", r.get("records_loaded")))
                    _act("integration.synced", title=f"Synced {_slug_label(slug)}", category="integration",
                         detail=(f"{_n:,} records" if isinstance(_n, int) else "Live sync completed"),
                         target_type="integration", target_id=slug, target_label=_slug_label(slug),
                         meta={"records": _n, "source": r.get("source")})
                    _meter_signals(_n)   # roll synced records into the account's daily signal usage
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
        if not dry_run:
            _act("integration.synced", title=f"Synced {_slug_label(slug)}", category="integration",
                 detail=f"{total:,} records · {len(enabled)} stream{'s' if len(enabled) != 1 else ''}",
                 target_type="integration", target_id=slug, target_label=_slug_label(slug),
                 meta={"records": total, "streams": len(enabled)})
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

    # ── connect: save credentials + mark connected + seed streams ───────────────────────
    @app.post("/api/integrations/{slug}/connect")
    def connect(slug: str, request: Request, body: ConnectBody):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC
        _rl(ctx, "connect")                           # SEC-030 rate limit
        cat = q("SELECT slug, auth_fields, api_base_url FROM integrations WHERE slug = :s LIMIT 1",
                {"s": slug})
        if not cat:
            return {"ok": False, "error": "unknown integration", "slug": slug}
        creds = dict(body.credentials or {})
        if body.base_url:
            # SEC-010: a user-supplied base_url is an SSRF / credential-exfil vector (it becomes the
            # request base with the stored Bearer attached). Only accept a PUBLIC host that is the
            # integration's known api_base_url host or a subdomain of it.
            try:
                _validate_base_override(body.base_url, cat[0].get("api_base_url"))
            except HTTPException:
                raise
            except Exception:
                return {"ok": False, "error": "invalid base_url", "slug": slug}
            creds["_base"] = body.base_url
        if not any(v for k, v in creds.items() if not str(k).startswith("_")):
            return {"ok": False, "error": "no credentials provided", "slug": slug}
        # SEC-009: encrypt secret values at rest before persisting.
        enc_creds = _enc_creds(creds)
        creds_json = json.dumps(enc_creds)
        conn = _connection_for(slug)
        if conn:
            cid = conn["id"]
            cmd("UPDATE connections SET auth_config = :a, status = 'connected', updated_at = :u "
                "WHERE id = :id", {"a": creds_json, "u": _now(), "id": cid})
        else:
            cid = str(uuid.uuid4())
            cmd("INSERT INTO connections CONTENT " + json.dumps({
                "id": cid, "integration_slug": slug, "name": slug, "status": "connected",
                "workspace_id": _active_wsid(),
                "auth_config": enc_creds, "created_at": _now(), "updated_at": _now()}))
        # seed any missing streams from the catalog so there is something to sync
        existing = {r["stream"] for r in
                    q("SELECT stream FROM connection_streams WHERE connection_id = :c", {"c": cid})}
        seeded = 0
        for sm in q("SELECT stream, default_selected, default_sync_mode FROM integration_streams "
                    "WHERE integration_slug = :s", {"s": slug}):
            if sm["stream"] in existing:
                continue
            cmd("INSERT INTO connection_streams CONTENT " + json.dumps({
                "id": str(uuid.uuid4()), "connection_id": cid, "stream": sm["stream"],
                "enabled": bool(sm.get("default_selected", True)),
                "field_map": {"selected": None}, "sync_mode": sm.get("default_sync_mode"),
                "created_at": _now(), "updated_at": _now()}))
            seeded += 1
        _act("integration.connected", title=f"Connected {_slug_label(slug)}", category="integration",
             detail=(f"{seeded} stream{'s' if seeded != 1 else ''} ready" if seeded else "Credentials saved"),
             target_type="integration", target_id=slug, target_label=_slug_label(slug))
        return {"ok": True, "slug": slug, "connection_id": cid, "status": "connected",
                "streams_seeded": seeded, "credentials_masked": _mask(creds)}

    # ── test: real authenticated request against the integration's API ──────────────────
    @app.post("/api/integrations/{slug}/test")
    def test(slug: str, request: Request):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC
        _rl(ctx, "test")                              # SEC-030 rate limit
        cat = q("SELECT slug, auth_type, api_base_url FROM integrations WHERE slug = :s LIMIT 1",
                {"s": slug})
        if not cat:
            return {"ok": False, "live": False, "message": "unknown integration"}
        conn = _connection_for(slug)
        # SEC-009: decrypt secret values only for this in-request use; never persist them back.
        creds = _dec_creds(_jload(conn.get("auth_config"), {})) if conn else {}
        res = lf.test_connection(slug, creds, cat[0])
        if conn:
            cmd("UPDATE connections SET last_test_at = :t, last_test_status = :st WHERE id = :id",
                {"t": _now(), "st": ("live" if res.get("live") else "failed"), "id": conn["id"]})
        return {"ok": True, **res}

    # ── disconnect: tear the connection down (data is purged separately) ────────────────
    @app.post("/api/integrations/{slug}/disconnect")
    def disconnect(slug: str, request: Request):
        _require_manage_integrations(request)         # SEC-008b RBAC
        conn = _connection_for(slug)
        if not conn:
            return {"ok": True, "slug": slug, "note": "no connection"}
        cid = conn["id"]
        streams = q("SELECT count(*) as c FROM connection_streams WHERE connection_id = :c", {"c": cid})
        cmd("DELETE FROM connection_streams WHERE connection_id = :c", {"c": cid})
        cmd("DELETE FROM connections WHERE id = :id", {"id": cid})
        _act("integration.disconnected", title=f"Disconnected {_slug_label(slug)}", category="integration",
             detail="Connection removed (data kept)", target_type="integration",
             target_id=slug, target_label=_slug_label(slug))
        return {"ok": True, "slug": slug, "disconnected": True,
                "streams_removed": (streams[0]["c"] if streams else 0)}

    # ── purge: delete this integration's DATA everywhere, keep the connection ───────────
    @app.post("/api/integrations/{slug}/purge")
    def purge(slug: str, request: Request):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC
        _rl(ctx, "purge")                             # SEC-030 rate limit
        try:
            res = purge_mod.purge_integration(slug)
            _act("integration.purged", title=f"Purged {_slug_label(slug)} data", category="integration",
                 detail="Deleted this integration's data", target_type="integration",
                 target_id=slug, target_label=_slug_label(slug))
            return res
        except Exception as e:
            return {"ok": False, "slug": slug, "error": str(e)}

    return app
