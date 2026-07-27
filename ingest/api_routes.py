"""Integration field-selection + sync API (Phase A).

Registered onto the FastAPI app by server.py via `register(app, q, cmd)` where q/cmd are the
server's arcade_query/arcade_command helpers (so this module shares the server's DB target +
connection handling, and stays fully isolated — no server.py bloat). Read endpoints expose the
grounded field schema (discovery ⊕ overlay); write endpoints persist the user's per-stream
enable + field selection into connection_streams.field_map. Sync is dry-run-safe here.
"""
import hashlib
import hmac
import json
import os
import secrets
import uuid
from datetime import datetime, timezone

from fastapi import Request, HTTPException
from pydantic import BaseModel

from . import schema as schema_mod
from . import live_fetch as lf
from . import purge as purge_mod
from . import db
from .db import RAW_TABLE   # KG_DB deliberately not imported: webhook ingest never defaults to the global KG (I055)
from brain import arcade as _arcade   # explicit-DB targeting (auth-DB governance + webhook workspace writes)

_AUTH_DB = os.environ.get("ARCADEDB_AUTH_DATABASE", "atmos_auth")

# ── demo TEMPLATE dataset (a pre-built KG imported into a blank workspace — no AI-Brain re-run) ──
# Bundles live in <repo>/templates/<name>/ (manifest.json + *.ndjson.gz), shipped in git.
import threading as _threading
_TEMPLATES_DIR = os.environ.get(
    "TEMPLATES_DIR",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "templates"))
_TEMPLATE_JOBS = {}                 # kg_db -> {state,done,total,stage,error,result}
_TEMPLATE_LOCK = _threading.Lock()  # guards _TEMPLATE_JOBS + the "one import per KG" decision

_WEBHOOK_MAX_BODY = int(os.environ.get("INGEST_WEBHOOK_MAX_BODY", str(1_000_000)))   # 1 MB inbound cap
_WEBHOOK_MAX_EVENTS = int(os.environ.get("INGEST_WEBHOOK_MAX_EVENTS", "500"))         # events per delivery
_WEBHOOK_RL_LIMIT = int(os.environ.get("INGEST_WEBHOOK_RL_LIMIT", "120"))             # inbound deliveries per window
_WEBHOOK_RL_WINDOW = float(os.environ.get("INGEST_WEBHOOK_RL_WINDOW", "60"))          # seconds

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


def _enc_webhook(wh):
    """SEC-009 parity with auth_config: encrypt the webhook token+secret at rest before persisting.
    secretbox.encrypt is idempotent (never double-wraps) and passes through when crypto is
    unavailable, so this is safe to re-run and never corrupts existing rows."""
    if not isinstance(wh, dict):
        return wh
    out = dict(wh)
    for k in ("token", "secret"):
        v = out.get(k)
        if isinstance(v, str) and v:
            out[k] = _secretbox.encrypt(v)
    return out


def _dec_webhook(wh):
    """Decrypt the webhook token+secret for in-request use. Legacy plaintext (no sb1: prefix)
    passes through unchanged."""
    if not isinstance(wh, dict):
        return wh
    out = dict(wh)
    for k in ("token", "secret"):
        v = out.get(k)
        if isinstance(v, str) and v:
            out[k] = _secretbox.decrypt(v)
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


class SettingsBody(BaseModel):
    name: str | None = None                         # rename the connection
    auto_sync_interval: str | None = None           # off | 15m | 1h | 6h | 24h
    paused: bool | None = None                       # pause auto-sync


class WebhookBody(BaseModel):
    action: str = "enable"                          # enable | disable | rotate
    stream: str | None = None                        # which stream inbound events land in


class VisibilityBody(BaseModel):
    private: bool                                    # True = restrict to my account only


class TemplateLoadBody(BaseModel):
    name: str = "whoop_demo"                          # which bundle under <repo>/templates/
    force: bool = False                               # import even if the KG already has data


# ── demo TEMPLATE helpers (module-level: an import targets an EXPLICIT kg_db, no request ctx) ──
def _template_manifest(name):
    """Read a bundle's manifest, or None. `name` is sanitised to a single path segment."""
    safe = os.path.basename((name or "").strip()) or "whoop_demo"
    path = os.path.join(_TEMPLATES_DIR, safe, "manifest.json")
    if not os.path.isfile(path):
        return None
    try:
        with open(path, encoding="utf-8") as fh:
            m = json.load(fh)
        m["_dir"] = os.path.join(_TEMPLATES_DIR, safe)
        m.setdefault("name", safe)
        m["total_rows"] = sum(int(t.get("count", 0)) for t in m.get("tables", []))
        return m
    except Exception:
        return None


def _list_templates():
    """Every shippable bundle under _TEMPLATES_DIR (a subdir with a readable manifest.json)."""
    out = []
    try:
        for entry in sorted(os.listdir(_TEMPLATES_DIR)):
            m = _template_manifest(entry)
            if m:
                out.append({"name": m["name"], "label": m.get("label", m["name"]),
                            "description": m.get("description", ""),
                            "total_rows": m["total_rows"],
                            "tables": [{"name": t["name"], "count": t.get("count", 0)} for t in m.get("tables", [])]})
    except FileNotFoundError:
        pass
    return out


def _template_worker(kg_db, bundle_dir, name):
    """Background import: stream the bundle into kg_db, publishing progress to _TEMPLATE_JOBS."""
    from brain import template_data as _td

    def prog(done, total, stage):
        with _TEMPLATE_LOCK:
            j = _TEMPLATE_JOBS.get(kg_db)
            if j:
                j.update(done=done, total=total, stage=stage)

    try:
        res = _td.import_template(bundle_dir, kg_db, progress=prog, force=True)  # guard already checked
        with _TEMPLATE_LOCK:
            _TEMPLATE_JOBS[kg_db] = {"state": "done", "name": name, "done": res.get("rows", 0),
                                     "total": res.get("rows", 0), "stage": "done", "result": res, "error": None}
    except Exception as e:  # pragma: no cover
        with _TEMPLATE_LOCK:
            _TEMPLATE_JOBS[kg_db] = {"state": "error", "name": name, "stage": "error",
                                     "error": str(e)[:300], "done": 0, "total": 0}
        print(f"[template] import into {kg_db} failed: {e}")


def register(app, q, cmd):
    """Attach all integration routes to `app`. q=arcade_query, cmd=arcade_command."""

    def _active_wsid():
        """Current request's workspace id (or None when unscoped). Best-effort — never raises."""
        try:
            from auth import context as _ctx
            return _ctx.active_workspace_id()
        except Exception:
            return None

    def _active_user():
        """Current request's user id (or None when unscoped). Best-effort — never raises."""
        try:
            from auth import context as _ctx
            return _ctx.active_user()
        except Exception:
            return None

    def _connection_for(slug):
        """The connection row for ``slug`` for the current requester.

        PRIVACY MODEL (the per-account privacy toggle). A connection flagged ``owner_only`` is
        visible ONLY to its owner account, from ANY of that owner's workspaces — never to other
        accounts, even inside a shared workspace. A SHARED connection keeps the existing
        per-workspace scoping (workspace_id == active workspace). A private connection owned by
        another account is invisible here, so its detail / credentials / sync are all denied.
        Legacy NULL-workspace rows stay invisible in a scoped request (unchanged).
        """
        # SOC 2: tenant isolation is enforced in SQL by ingest.scope (the single enforcement point),
        # NOT by post-fetch Python filtering, and FAILS CLOSED on an unscoped multi-tenant read
        # (never "the first tenant's" connection). Deterministic winner: the caller's own private row,
        # else the newest-updated shared row in the active workspace.
        from . import scope
        return scope.first_connection(q, slug, _active_wsid(), _active_user())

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
            # NEW IAM model (integrations.manage = admin-only). The legacy auth.roles check granted
            # Engineer manage_integrations by default — the exact bug that let a non-admin sync/purge.
            from iam import authz as _authz
            ok = "integrations.manage" in _authz.effective_for_ctx(ctx)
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
        # grid reflects real synced data, not the static seed. I052: count the ACTIVE WORKSPACE's KG
        # (db.kg_q → ws_<slug>_kg.integration_raw), NOT the global atmos, so a blank workspace shows 0
        # instead of the shared-seed counts. Fail-soft to {} (a fresh workspace KG may lack the type).
        try:
            raw = {r["integration"]: r["c"] for r in db.kg_q(
                f"SELECT integration, count(*) as c FROM {RAW_TABLE} "
                "WHERE record_status IS NULL OR record_status <> 'superseded' GROUP BY integration")}
        except Exception as _e:
            print("catalog raw_count (workspace KG) failed:", _e)
            raw = {}
        _wid = _active_wsid()
        _uid = _active_user()
        # SOC 2: the visible connections are SQL-scoped to the active tenant by ingest.scope and FAIL
        # CLOSED (empty) on an unscoped multi-tenant request — never a fetch-all + Python filter.
        from . import scope
        _connection_rows = scope.visible_connections(q, _wid, _uid)
        # newest-wins if a workspace holds duplicate rows for a slug → deterministic status.
        conns = {}
        for r in sorted(_connection_rows,
                        key=lambda x: scope._neg_ts(x.get("updated_at") or x.get("created_at"))):
            conns.setdefault(r["integration_slug"], r)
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
                            "name": conn.get("name") or cat.get("name") or slug,
                            "last_sync_at": conn.get("last_sync_at"),
                            "last_sync_status": conn.get("last_sync_status"),
                            "total_records": conn.get("total_records"),
                            "has_credentials": bool(_jload(conn.get("auth_config"), None)),
                            "credentials_masked": _mask(_jload(conn.get("auth_config"), {})),
                            "last_test_at": conn.get("last_test_at"),
                            "last_test_status": conn.get("last_test_status"),
                            # persisted settings (were previously cosmetic/local-only)
                            "auto_sync_interval": conn.get("auto_sync_interval") or "off",
                            "paused": bool(conn.get("paused")),
                            "webhook_enabled": bool((_jload(conn.get("webhook"), {}) or {}).get("enabled")),
                            # per-account privacy toggle: owner_only + whether the current user owns it
                            "owner_only": bool(conn.get("owner_only")),
                            "is_owner": (not conn.get("owner_user_id")) or conn.get("owner_user_id") == _active_user()} if conn else None),
            "streams": summaries,
        }

    # ── the field-selection tree for ONE stream (discovery ⊕ overlay) ──────────────────
    @app.get("/api/integrations/{slug}/streams/{stream}/fields")
    def stream_fields(slug: str, stream: str, sample: int = None):
        try:
            m = schema_mod.merged_schema(slug, stream, sample=sample)
        except Exception as e:
            # Log the internal detail (SQL/DB error) server-side; return a generic client message so
            # ArcadeDB SQL / schema internals aren't disclosed to the caller.
            print(f"stream_fields schema load failed for {slug}/{stream}: {e}")
            return {"error": "Could not load field schema", "integration": slug, "stream": stream, "fields": []}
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
    def save_selection(slug: str, stream: str, request: Request, body: SelectionBody):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC (mutates connection config)
        _rl(ctx, "selection")                          # SEC-030 rate limit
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
    def save_bulk(slug: str, request: Request, body: dict):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC (mutates connection config)
        _rl(ctx, "selection")                          # SEC-030 rate limit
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
        # The engine is the only source of truth for projection, immutable revisions,
        # cursor advancement, and the incremental-pipeline handoff. Never fall back to
        # an older inline path: that would bypass its per-connection write lock and
        # could create a second concurrent raw-data writer.
        try:
            from . import engine as _engine
            r = _engine.sync_connection(slug, dry_run=dry_run,
                                        limit_per_stream=body.get("limit_per_stream"),
                                        connection_id=conn["id"])   # I053: pin the caller-owned row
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
                    # AUTO-PIPELINE fast path: only genuinely new/changed source records can
                    # create pending KG work.  Replayed overlap is intentionally a zero-write
                    # sync and must never wake the model worker.  The worker itself waits for
                    # the first completed full Brain build before it drains deltas.
                    if int(r.get("records_added") or 0) + int(r.get("records_changed") or 0) > 0:
                        try:
                            from brain import auto_pipeline as _auto
                            from auth import context as _actx
                            r["incremental_queued"] = bool(_auto.trigger(_actx.active_kg_db()))
                        except Exception as _te:
                            print("auto-pipeline trigger (sync hook) failed:", _te)
                return r
            return r
        except Exception as _e:
            print("engine sync failed:", _e)
            return {"ok": False, "slug": slug,
                    "error": "Sync could not start. Please retry; no fallback writer was used."}

    @app.get("/api/integrations/{slug}/sync/status")
    def sync_status(slug: str):
        conn = _connection_for(slug)
        if not conn:
            return {"runs": [], "connection": None}
        runs = q("SELECT id, status, records_total, started_at, finished_at, dry_run, "
                 "stream_results, run_source, error_count "
                 "FROM sync_runs WHERE connection_id = :c ORDER BY started_at DESC LIMIT 60",
                 {"c": conn["id"]})
        for r in runs:
            r["stream_results"] = _jload(r.get("stream_results"), [])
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
            _wid = _active_wsid()
            _own = conn.get("owner_user_id") or ctx.get("user_id")   # claim ownership on (re)connect
            if _wid and not conn.get("workspace_id"):
                # I054: a scoped workspace writing credentials CLAIMS a legacy (workspace_id-NULL)
                # connection so two workspaces can never share one row's stored creds / webhook target.
                cmd("UPDATE connections SET auth_config = :a, status = 'connected', workspace_id = :wid, "
                    "owner_user_id = :own, updated_at = :u WHERE id = :id",
                    {"a": creds_json, "wid": _wid, "own": _own, "u": _now(), "id": cid})
            else:
                cmd("UPDATE connections SET auth_config = :a, status = 'connected', "
                    "owner_user_id = :own, updated_at = :u WHERE id = :id",
                    {"a": creds_json, "own": _own, "u": _now(), "id": cid})
        else:
            cid = str(uuid.uuid4())
            cmd("INSERT INTO connections CONTENT " + json.dumps({
                "id": cid, "integration_slug": slug, "name": slug, "status": "connected",
                "workspace_id": _active_wsid(),
                "owner_user_id": ctx.get("user_id"), "owner_only": False,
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
            # INBOX: a connection that stopped authenticating is exactly what the `integration`
            # template renders (tool + status + a Reconnect button) — and nothing produced it, so a
            # broken integration was silent until someone opened the Integrations page. Only on
            # FAILURE, and deduped per slug+status so a repeated test does not spam.
            if not res.get("live"):
                try:
                    import server as _srv
                    _srv._inbox_notify(
                        ctx.get("user_id") if isinstance(ctx, dict) else None, "integration",
                        title=f"{cat[0].get('name') or slug} needs reconnecting",
                        body=str(res.get("message") or "The connection did not authenticate.")[:280],
                        dedup_key=f"integration:{slug}:failed",
                        meta={"tool": cat[0].get("name") or slug, "status": "failed", "slug": slug})
                except Exception as _e:                               # noqa: BLE001 — never fatal
                    print(f"[ingest] integration inbox notify failed: {type(_e).__name__}: {_e}")
        return {"ok": True, **res}

    # ── disconnect: tear the connection down (data is purged separately) ────────────────
    @app.post("/api/integrations/{slug}/disconnect")
    def disconnect(slug: str, request: Request):
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC
        _rl(ctx, "disconnect")                         # SEC-030 rate limit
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

    # ── visibility: per-account privacy toggle ──────────────────────────────────────────
    @app.post("/api/integrations/{slug}/visibility")
    def set_visibility(slug: str, request: Request, body: VisibilityBody):
        """When `private` is True, restrict this integration to the OWNER account only — visible in
        any of the owner's workspaces, hidden from every other account/workspace. When False it is
        shared (today's per-workspace behavior). Only the owner (or the manager who claims an
        unowned legacy connection) may change it."""
        ctx = _require_manage_integrations(request)   # SEC-008b RBAC
        _rl(ctx, "visibility")                         # SEC-030 rate limit
        conn = _connection_for(slug)
        if not conn:
            return {"ok": False, "error": "not connected", "slug": slug}
        uid = ctx.get("user_id")
        owner = conn.get("owner_user_id")
        if owner and uid and owner != uid:
            return {"ok": False, "error": "Only the account that owns this integration can change its visibility."}
        cmd("UPDATE connections SET owner_only = :p, owner_user_id = :o, updated_at = :u WHERE id = :id",
            {"p": bool(body.private), "o": owner or uid, "u": _now(), "id": conn["id"]})
        _act("integration.visibility",
             title=f"{'Restricted' if body.private else 'Shared'} {_slug_label(slug)}", category="integration",
             detail=("Made private to this account only" if body.private else "Shared across the workspace"),
             target_type="integration", target_id=slug, target_label=_slug_label(slug))
        return {"ok": True, "slug": slug, "private": bool(body.private)}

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
            # Log the internal detail server-side; return a generic client message (no DB/SQL leak).
            print(f"integration purge failed for {slug}: {e}")
            return {"ok": False, "slug": slug, "error": "purge failed"}

    # ══════════════════════════════════════════════════════════════════════════════════════
    #  ETL detail tabs — Events · Settings · Permissions · Webhooks (Airbyte / n8n grade)
    # ══════════════════════════════════════════════════════════════════════════════════════

    def _require_view(request):
        """Read-level gate: a signed-in user. The Integrations SECTION is already nav-gated to
        elevated roles, so signed-in is the right floor here (mirrors the other read endpoints)."""
        from auth.deps import require_user
        return require_user(request)

    def _can_manage(request):
        """Non-raising counterpart of _require_manage_integrations (SEC-008b) — True when the caller
        may manage integrations. Used to decide whether a READER is allowed to see write-capability
        secrets (the webhook token+signing secret). Mirrors the manage gate's legacy-global fallback:
        an unscoped session (no active workspace) keeps the pre-isolation behavior."""
        try:
            from auth.deps import require_user
            ctx = require_user(request)
        except Exception:
            return False
        if not ctx.get("workspace_id"):
            return True                           # unscoped: legacy global behavior
        try:
            from iam import authz as _authz
            return "integrations.manage" in _authz.effective_for_ctx(ctx)
        except Exception:
            return False

    def _safe_id(i):
        return isinstance(i, str) and 0 < len(i) <= 64 and i.replace("-", "").replace("_", "").isalnum()

    # ── EVENTS: the ingested-records feed (real integration_raw, workspace-scoped) ──────
    @app.get("/api/integrations/{slug}/events")
    def integration_events(slug: str, request: Request, stream: str = "", search: str = "",
                           page: int = 1, page_size: int = 40):
        _require_view(request)
        page = max(1, int(page or 1)); page_size = max(1, min(int(page_size or 40), 100))
        off = (page - 1) * page_size
        where, params = ["integration = :s", "(record_status IS NULL OR record_status <> 'superseded')"], {"s": slug}
        if stream:
            where.append("stream = :st"); params["st"] = stream
        if (search or "").strip():
            where.append("external_id.toLowerCase() LIKE :q"); params["q"] = f"%{search.strip().lower()}%"
        wc = " WHERE " + " AND ".join(where)
        events, total, streams = [], 0, []
        try:
            tc = db.kg_q(f"SELECT count(*) as c FROM {RAW_TABLE}{wc}", params)
            total = (tc[0]["c"] if tc else 0) or 0
            rows = db.kg_q(f"SELECT raw_id, stream, external_id, fetched_at, pipeline_status, payload "
                           f"FROM {RAW_TABLE}{wc} ORDER BY fetched_at DESC SKIP {off} LIMIT {page_size}", params)
            for r in rows:
                events.append({"raw_id": r.get("raw_id"), "stream": r.get("stream"),
                               "external_id": r.get("external_id"), "fetched_at": r.get("fetched_at"),
                               "pipeline_status": r.get("pipeline_status"),
                               "payload": _jload(r.get("payload"), r.get("payload"))})
            for s in db.kg_q(f"SELECT stream, count(*) as c FROM {RAW_TABLE} WHERE integration = :s "
                             "AND (record_status IS NULL OR record_status <> 'superseded') "
                             "GROUP BY stream ORDER BY c DESC", {"s": slug}):
                if s.get("stream"):
                    streams.append({"stream": s["stream"], "count": s["c"]})
        except Exception as e:
            print("integration_events failed:", e)
        total_pages = max(1, (total + page_size - 1) // page_size)
        return {"events": events, "total": total, "page": page, "page_size": page_size,
                "total_pages": total_pages, "has_more": page < total_pages, "streams": streams}

    # ── SETTINGS: persist connection name + auto-sync schedule + pause (was cosmetic) ───
    @app.post("/api/integrations/{slug}/settings")
    def integration_settings(slug: str, request: Request, body: SettingsBody):
        ctx = _require_manage_integrations(request)
        _rl(ctx, "settings")
        conn = _connection_for(slug)
        if not conn:
            return {"ok": False, "error": "no connection", "slug": slug}
        sets, params = [], {"id": conn["id"]}
        if body.name is not None and body.name.strip():
            sets.append("name = :nm"); params["nm"] = body.name.strip()[:80]
        if body.auto_sync_interval is not None:
            iv = body.auto_sync_interval if body.auto_sync_interval in ("off", "15m", "1h", "6h", "24h") else "off"
            sets.append("auto_sync_interval = :asi"); params["asi"] = iv
        if body.paused is not None:
            sets.append("paused = :pz"); params["pz"] = bool(body.paused)
        if not sets:
            return {"ok": True, "slug": slug, "note": "nothing to update"}
        sets.append("updated_at = :u"); params["u"] = _now()
        cmd(f"UPDATE connections SET {', '.join(sets)} WHERE id = :id", params)
        _act("integration.settings_updated", title=f"Updated {_slug_label(slug)} settings",
             category="integration", detail="Connection settings changed",
             target_type="integration", target_id=slug, target_label=_slug_label(slug))
        return {"ok": True, "slug": slug, "updated": [s.split(" =")[0] for s in sets if "updated_at" not in s]}

    # ── PERMISSIONS: credentials/access + who can manage (RBAC governance) ──────────────
    def _governance(wid):
        out = {"members": [],
               "policy": "Owners and admins can connect, sync, disconnect and purge this integration. "
                         "All workspace members can view its synced data."}
        if not wid:
            return out
        try:
            mem = _arcade.query_on(_AUTH_DB, "SELECT user_id, role FROM workspace_members WHERE workspace_id = :w",
                                   {"w": wid}) or []
            ids = [m.get("user_id") for m in mem if _safe_id(m.get("user_id"))]
            users = {}
            if ids:
                inlist = ",".join(f"'{i}'" for i in ids)
                for u in _arcade.query_on(_AUTH_DB, f"SELECT id, name, email, avatar FROM users WHERE id IN [{inlist}]") or []:
                    users[u.get("id")] = u
            from iam import authz as _authz
            for m in mem:
                uid = m.get("user_id"); u = users.get(uid, {})
                try:
                    can_manage = "integrations.manage" in _authz.effective_for_member(uid, wid)
                except Exception:
                    can_manage = (m.get("role") in ("owner", "admin"))
                out["members"].append({
                    "user_id": uid, "name": u.get("name") or u.get("email") or "Member",
                    "email": u.get("email"), "avatar": u.get("avatar"),
                    "role": m.get("role") or "member", "can_manage": can_manage, "can_view": True})
            out["members"].sort(key=lambda x: (not x["can_manage"], (x.get("name") or "").lower()))
        except Exception as e:
            print("integration governance failed:", e)
        return out

    @app.get("/api/integrations/{slug}/permissions")
    def integration_permissions(slug: str, request: Request):
        ctx = _require_view(request)
        conn = _connection_for(slug)
        cat = q("SELECT auth_type, auth_fields, docs_url FROM integrations WHERE slug = :s LIMIT 1", {"s": slug})
        cat = cat[0] if cat else {}
        creds = _dec_creds(_jload(conn.get("auth_config"), {})) if conn else {}
        return {
            "slug": slug,
            "auth_type": cat.get("auth_type"),
            "auth_fields": _jload(cat.get("auth_fields"), []),
            "credential_keys": _mask(creds),
            "has_credentials": bool(creds),
            "docs_url": cat.get("docs_url"),
            "last_test_at": conn.get("last_test_at") if conn else None,
            "last_test_status": conn.get("last_test_status") if conn else None,
            "governance": _governance(ctx.get("workspace_id") if isinstance(ctx, dict) else _active_wsid()),
        }

    # ── WEBHOOKS: inbound real-time ingestion (token-gated receiver + delivery log) ─────
    def _ensure_wh_types():
        try:
            cmd("CREATE DOCUMENT TYPE webhook_deliveries IF NOT EXISTS")
        except Exception:
            pass

    def _webhook_url(slug, token):
        base = (os.environ.get("WEBHOOK_PUBLIC_BASE") or os.environ.get("AUTH_APP_URL") or "").rstrip("/")
        # default to the API origin the frontend already talks to (server default :8000)
        base = base or "http://localhost:8000"
        return f"{base}/api/webhooks/ingest/{slug}/{token}"

    def _log_delivery(slug, cid, wid, status, nbytes, records, error):
        _ensure_wh_types()
        try:
            cmd("INSERT INTO webhook_deliveries CONTENT " + json.dumps({
                "id": str(uuid.uuid4()), "integration_slug": slug, "connection_id": cid,
                "workspace_id": wid, "received_at": _now(), "status": status,
                "bytes": int(nbytes or 0), "records": int(records or 0), "error": (error or "")[:300]}))
        except Exception as e:
            print("webhook delivery log failed:", e)

    @app.get("/api/integrations/{slug}/webhook")
    def webhook_get(slug: str, request: Request):
        _require_view(request)
        conn = _connection_for(slug)
        # SEC-009: token+secret are stored encrypted at rest — decrypt for in-request use.
        wh = _dec_webhook(_jload(conn.get("webhook"), {})) if conn else {}
        deliveries, stats = [], {"total": 0, "delivered": 0, "rejected": 0, "records": 0}
        if conn:
            try:
                _ensure_wh_types()
                deliveries = q("SELECT received_at, status, bytes, records, error FROM webhook_deliveries "
                               "WHERE connection_id = :c ORDER BY received_at DESC LIMIT 40", {"c": conn["id"]}) or []
                for d in q("SELECT status, records FROM webhook_deliveries WHERE connection_id = :c", {"c": conn["id"]}) or []:
                    stats["total"] += 1
                    if d.get("status") == "delivered":
                        stats["delivered"] += 1; stats["records"] += (d.get("records") or 0)
                    else:
                        stats["rejected"] += 1
            except Exception as e:
                print("webhook_get failed:", e)
        enabled = bool(wh.get("enabled"))
        token = wh.get("token")
        # SEC-008b: the receiver URL embeds the unguessable ingest token and the raw HMAC signing
        # secret are WRITE capabilities (they let a holder POST events into integration_raw). Only a
        # manage-capable caller may see them; a plain viewer gets delivery stats + has_secret only.
        can_manage = _can_manage(request)
        return {"slug": slug, "enabled": enabled, "connected": bool(conn),
                "url": (_webhook_url(slug, token) if (enabled and token) else None) if can_manage else None,
                "has_secret": bool(wh.get("secret")),
                "secret": (wh.get("secret") if enabled else None) if can_manage else None,  # shown so the user can configure the sender
                "can_manage": can_manage,
                "stream": wh.get("stream") or "webhook",
                "created_at": wh.get("created_at"),
                "deliveries": deliveries, "stats": stats}

    @app.post("/api/integrations/{slug}/webhook")
    def webhook_config(slug: str, request: Request, body: WebhookBody):
        ctx = _require_manage_integrations(request)
        _rl(ctx, "webhook")
        conn = _connection_for(slug)
        if not conn:
            return {"ok": False, "error": "connect the integration first", "slug": slug}
        # SEC-009: decrypt the stored token/secret for in-memory use; re-encrypt before persisting.
        wh = _dec_webhook(_jload(conn.get("webhook"), {})) or {}
        action = (body.action or "enable").lower()
        if action == "disable":
            wh["enabled"] = False
        else:
            if action == "rotate" or not wh.get("token"):
                wh["token"] = secrets.token_urlsafe(24)
                wh["secret"] = secrets.token_urlsafe(32)
            wh["enabled"] = True
            wh["stream"] = (body.stream or wh.get("stream") or "webhook")[:60]
            wh["kg_db"] = db._kg_db()                     # capture the workspace KG so the unauth receiver can target it
            wh["workspace_id"] = _active_wsid()
            wh.setdefault("created_at", _now())
        _wid = _active_wsid()
        if _wid and not conn.get("workspace_id"):
            # I054: claim a legacy (workspace_id-NULL) row so two workspaces can't share/clobber its
            # webhook kg_db target; owned/unscoped rows are updated unchanged.
            cmd("UPDATE connections SET webhook = :wb, workspace_id = :wid, updated_at = :u WHERE id = :id",
                {"wb": json.dumps(_enc_webhook(wh)), "wid": _wid, "u": _now(), "id": conn["id"]})
        else:
            cmd("UPDATE connections SET webhook = :wb, updated_at = :u WHERE id = :id",
                {"wb": json.dumps(_enc_webhook(wh)), "u": _now(), "id": conn["id"]})
        _act("integration.webhook_" + ("disabled" if action == "disable" else "configured"),
             title=f"{'Disabled' if action == 'disable' else 'Configured'} {_slug_label(slug)} webhook",
             category="integration", target_type="integration", target_id=slug, target_label=_slug_label(slug))
        token = wh.get("token")
        return {"ok": True, "slug": slug, "enabled": bool(wh.get("enabled")),
                "url": _webhook_url(slug, token) if (wh.get("enabled") and token) else None,
                "secret": wh.get("secret") if wh.get("enabled") else None,
                "stream": wh.get("stream")}

    @app.post("/api/integrations/{slug}/webhook/test")
    def webhook_test(slug: str, request: Request):
        """Fire a synthetic delivery through the real receiver so the user can verify the pipe end-to-end."""
        ctx = _require_manage_integrations(request)
        _rl(ctx, "webhook")
        conn = _connection_for(slug)
        wh = _dec_webhook(_jload(conn.get("webhook"), {})) if conn else {}
        if not (conn and wh.get("enabled") and wh.get("token")):
            return {"ok": False, "error": "enable the webhook first"}
        sample = {"id": f"test-{uuid.uuid4().hex[:8]}", "_test": True, "message": "Vernais webhook test event", "at": _now()}
        n = _ingest_webhook_events(slug, conn, wh, [sample], nbytes=len(json.dumps(sample)))
        return {"ok": True, "ingested": n, "sample": sample}

    def _ingest_webhook_events(slug, conn, wh, events, nbytes):
        """Write inbound webhook events into the mapped workspace's integration_raw + log the delivery."""
        stream = wh.get("stream") or "webhook"
        cid = conn["id"]; wid = wh.get("workspace_id")
        # I055: NEVER default inbound tenant events to the GLOBAL atmos_kg. webhook_config always
        # captures kg_db at enable time; a config missing it (pre-existing/hand-made/migrated) is
        # re-derived from the stored workspace_id, and FAILS CLOSED (skip) rather than mis-route the
        # events into the shared global KG where unscoped/global readers could see them.
        kg = wh.get("kg_db")
        if not kg and wid:
            try:
                from auth import store as _astore
                kg = (_astore.get_workspace_by_id(wid) or {}).get("kg_db_name")
            except Exception as _e:
                print("webhook kg_db re-derive failed:", _e)
        if not kg:
            _log_delivery(slug, cid, wid, "rejected", nbytes, 0, "no target workspace KG (kg_db missing)")
            return 0
        n = 0
        try:
            _arcade.command_on(kg, f"CREATE DOCUMENT TYPE {RAW_TABLE} IF NOT EXISTS")
        except Exception:
            pass
        for ev in (events or [])[:_WEBHOOK_MAX_EVENTS]:
            if not isinstance(ev, dict):
                ev = {"value": ev}
            ext = str(ev.get("id") or ev.get("uuid") or ev.get("key")
                      or hashlib.sha256(json.dumps(ev, sort_keys=True, default=str).encode()).hexdigest()[:24])
            env = {"raw_id": str(uuid.uuid4()), "connection_id": cid, "integration": slug,
                   "stream": stream, "external_id": ext, "payload": ev,
                   "content_hash": hashlib.sha256(json.dumps(ev, sort_keys=True, default=str).encode()).hexdigest()[:32],
                   "fetched_at": _now(), "ingest_source": "webhook", "pipeline_status": "raw"}
            try:
                _arcade.command_on(kg, f"DELETE FROM {RAW_TABLE} WHERE integration = :i AND stream = :s AND external_id = :e",
                                   {"i": slug, "s": stream, "e": ext})
                _arcade.command_on(kg, f"INSERT INTO {RAW_TABLE} CONTENT " + json.dumps(env, default=str))
                n += 1
            except Exception as e:
                print("webhook ingest row failed:", e)
        _log_delivery(slug, cid, wid, "delivered", nbytes, n, None)
        return n

    @app.get("/api/integrations/{slug}/webhook/deliveries")
    def webhook_deliveries(slug: str, request: Request):
        _require_view(request)
        conn = _connection_for(slug)
        if not conn:
            return {"deliveries": []}
        _ensure_wh_types()
        rows = q("SELECT received_at, status, bytes, records, error FROM webhook_deliveries "
                 "WHERE connection_id = :c ORDER BY received_at DESC LIMIT 60", {"c": conn["id"]}) or []
        return {"deliveries": rows}

    # ── the UNAUTHENTICATED inbound receiver (token-gated; workspace resolved from the token) ──
    @app.post("/api/webhooks/ingest/{slug}/{token}")
    async def webhook_receiver(slug: str, token: str, request: Request):
        # SEC-030: the token gate is not an abuse control — rate-limit the unauthenticated receiver
        # per source-IP + slug BEFORE the DB scan, so slug-enumeration/flood spam is cheap to reject.
        try:
            _ip = request.client.host if request.client else "?"
        except Exception:
            _ip = "?"
        _rl_check(f"webhook:{slug}:{_ip}", _WEBHOOK_RL_LIMIT, _WEBHOOK_RL_WINDOW)
        raw = await request.body()
        if len(raw) > _WEBHOOK_MAX_BODY:
            raise HTTPException(status_code=413, detail="payload too large")
        # find the connection whose ENABLED webhook token matches (token is the unguessable gate).
        # SEC-009: the stored token/secret are encrypted at rest — decrypt before comparing/HMAC.
        conn, wh = None, None
        for c in (q("SELECT id, webhook FROM connections WHERE integration_slug = :s", {"s": slug}) or []):
            w = _dec_webhook(_jload(c.get("webhook"), {})) or {}
            if w.get("enabled") and w.get("token") and hmac.compare_digest(str(w.get("token")), str(token)):
                conn, wh = c, w; break
        if not conn:
            raise HTTPException(status_code=404, detail="webhook not found")
        # per-connection throttle bounds the accepted deliveries that feed the brain pipeline
        _rl_check(f"webhook:conn:{conn['id']}", _WEBHOOK_RL_LIMIT, _WEBHOOK_RL_WINDOW)
        # HMAC verification (X-Atmos-Signature / X-Hub-Signature-256: sha256=<hex>).
        # V021/V029: when a signing secret IS configured, a valid signature is REQUIRED — an
        # unsigned (or mismatched) delivery is rejected so the secret actually binds payload
        # origin/integrity. The unguessable path token remains the mandatory first factor; the
        # signature check is skipped only when no secret is configured for the connection.
        secret = wh.get("secret")
        sig = (request.headers.get("x-atmos-signature") or request.headers.get("x-hub-signature-256") or "").strip()
        if secret:
            expected = "sha256=" + hmac.new(str(secret).encode(), raw, hashlib.sha256).hexdigest()
            if not sig or not hmac.compare_digest(expected, sig):
                _log_delivery(slug, conn["id"], wh.get("workspace_id"), "rejected", len(raw), 0,
                              "missing signature" if not sig else "bad signature")
                raise HTTPException(status_code=401, detail="signature required")
        try:
            payload = json.loads(raw or b"{}")
        except Exception:
            payload = {"_raw": raw.decode("utf-8", "replace")[:10000]}
        events = payload if isinstance(payload, list) else [payload]
        n = _ingest_webhook_events(slug, conn, wh, events, nbytes=len(raw))
        return {"ok": True, "ingested": n}

    # ── DEMO TEMPLATE DATASET — one-click import of a pre-built KG into THIS workspace ──────────
    # A blank workspace can load a fully-built knowledge graph (all 17 write-path stages already
    # run) so a new user can try AI investigation immediately — NO AI-Brain re-run, no models.
    @app.get("/api/integrations/template/catalog")
    def template_catalog(request: Request):
        """Available demo bundles + whether THIS workspace's KG is already populated (import guard)."""
        _require_manage_integrations(request)
        try:
            existing = db.kg_q("SELECT count(*) as c FROM kg_nodes")
            has_data = int((existing[0] or {}).get("c", 0)) > 0 if existing else False
        except Exception:
            has_data = False
        with _TEMPLATE_LOCK:
            j = _TEMPLATE_JOBS.get(db._kg_db())
            job = dict(j) if j else None      # result is a tiny summary dict — safe to return
        return {"templates": _list_templates(), "workspace_has_data": has_data, "job": job}

    @app.post("/api/integrations/template/load")
    def template_load(request: Request, body: TemplateLoadBody):
        """Kick off (background) an import of bundle `body.name` into the active workspace's KG.

        ANY signed-in member of the workspace may load the sample into THEIR OWN workspace. It was
        gated on `integrations.manage`, which is elevated and in none of the shipped presets — so an
        invited teammate could not try the product at all. The action is scoped to the caller's own
        active workspace (the KG db comes from the request context, never from the request body),
        and it writes only the demo bundle, so the blast radius is the demo data itself.
        """
        from auth.deps import require_user
        ctx = require_user(request)
        _rl(ctx, "template_load")
        kg_db = db._kg_db()                                  # resolve NOW (request is scoped)
        m = _template_manifest(body.name)
        if not m:
            raise HTTPException(status_code=404, detail=f"No template dataset named '{body.name}'.")
        # ALWAYS A REPLACE. There is no useful "append" here: the bundle carries its own primary
        # keys and integration_raw.raw_id is uniquely indexed, so importing on top of existing rows
        # could only ever fail with a duplicate-key error. Making the caller pass `force` to reach
        # that failure was a flag whose only outcomes were "refuse" and "crash". The importer now
        # clears the tables the bundle owns first, so pressing the button twice just works.
        with _TEMPLATE_LOCK:
            cur = _TEMPLATE_JOBS.get(kg_db)
            if cur and cur.get("state") == "running":
                return {"started": False, "already_running": True, "job": dict(cur)}
            _TEMPLATE_JOBS[kg_db] = {"state": "running", "name": body.name, "done": 0,
                                     "total": m["total_rows"], "stage": "starting", "error": None}
        t = _threading.Thread(target=_template_worker, args=(kg_db, m["_dir"], body.name), daemon=True)
        t.start()
        _act("template_loaded", title=m.get("label", body.name),
             detail=f"Loading the {m.get('label', body.name)} ({m['total_rows']} rows)",
             category="integration", meta={"template": body.name, "rows": m["total_rows"]})
        return {"started": True, "total": m["total_rows"], "name": body.name}

    @app.get("/api/integrations/template/status")
    def template_status(request: Request):
        """Progress of the current workspace's template import (in-process, single-worker)."""
        _require_manage_integrations(request)
        with _TEMPLATE_LOCK:
            j = _TEMPLATE_JOBS.get(db._kg_db())
            job = dict(j) if j else None
        pct = 0
        if job and job.get("total"):
            pct = min(100, round(100 * (job.get("done", 0) / job["total"])))
        return {"job": job, "pct": pct}

    return app
