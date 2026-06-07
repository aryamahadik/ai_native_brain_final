"""The generic sync engine — runs ONE connection's enabled streams through dlt → integration_raw.

`sync_connection(connection_id, ...)`:
  1. Read control plane: connections row + enabled connection_streams (joined to integration_streams
     for primary_key/cursor_field/endpoint, and integrations for dlt_source/auth_type/base_url).
  2. Open a sync_runs row (+ a sync_run_streams row per enabled stream).
  3. Build the source (registry → per-integration build_source) and run a per-connection dlt.pipeline
     through the custom arcade_integration_raw destination.
  4. Close out: mirror each stream's new cursor into connection_streams.last_cursor_value, record
     counts, close sync_run_streams + sync_runs, update connections.last_sync_*/total_records.

Decoupled from the brain entirely — it never imports brain/ and never invokes the KG build.
"""
import datetime
import json
import uuid

import dlt

from . import arcade_io, auth as authmod, config, destination as dest, registry


def _now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _load_connection(connection_id):
    c = arcade_io.one("SELECT FROM connections WHERE id = :id", {"id": connection_id})
    if not c:
        raise ValueError(f"connection '{connection_id}' not found")
    return c


def _enabled_streams(connection_id, slug, only=None):
    cs = arcade_io.query("SELECT FROM connection_streams WHERE connection_id = :c", {"c": connection_id})
    cat = {r.get("stream"): r for r in arcade_io.query(
        "SELECT FROM integration_streams WHERE integration_slug = :s", {"s": slug})}
    specs = []
    for r in cs:
        if not r.get("enabled"):
            continue
        if only and r.get("stream") not in only:
            continue
        meta = cat.get(r.get("stream"), {})
        lcv = r.get("last_cursor_value")
        specs.append(registry.StreamSpec(
            stream=r.get("stream"),
            primary_key=meta.get("primary_key"),
            cursor_field=r.get("cursor_field") or meta.get("cursor_field"),
            sync_mode=r.get("sync_mode") or meta.get("default_sync_mode") or "full_refresh",
            endpoint_path=meta.get("endpoint_path"),
            last_cursor_value=(None if lcv in (None, "None", "") else lcv),
            filters=r.get("filters") or {},
            field_map=r.get("field_map") or {},
        ))
    specs.sort(key=lambda s: s.stream)
    return specs


def _build_context(connection_id, mode, only_streams):
    conn = _load_connection(connection_id)
    slug = conn.get("integration_slug")
    integ = arcade_io.one("SELECT FROM integrations WHERE slug = :s", {"s": slug}) or {}
    streams = _enabled_streams(connection_id, slug, only_streams)
    ctx = registry.SourceContext(
        integration=slug, connection=conn, integration_row=integ, streams=streams,
        auth=authmod.build_auth(integ, conn), base_url=authmod.resolve_base_url(integ, conn),
        mode=mode, cursors={s.stream: s.last_cursor_value for s in streams})
    return ctx


def plan_connection(connection_id, mode="incremental", only_streams=None):
    """Dry-run: resolve everything + try to BUILD the source, but run NOTHING (no API calls)."""
    ctx = _build_context(connection_id, mode, only_streams)
    plan = {
        "connection_id": connection_id, "integration": ctx.integration, "base_url": ctx.base_url,
        "dlt_source": ctx.integration_row.get("dlt_source"), "mode": mode, "dry_run": True,
        "streams": [{"stream": s.stream, "sync_mode": s.sync_mode, "cursor_field": s.cursor_field,
                     "from_cursor": s.last_cursor_value, "primary_key": s.primary_key}
                    for s in ctx.streams],
    }
    if not ctx.streams:
        plan["note"] = "no enabled streams"
        return plan
    try:
        src = registry.build_source(ctx)
        res = getattr(src, "resources", None)
        avail = set(res.keys()) if hasattr(res, "keys") else None
        plan["source_built"] = True
        plan["resources"] = sorted(avail) if avail is not None else None
        # streams enabled but NOT implemented by the source — they'd be skipped on a real run
        plan["skipped_streams"] = sorted(s.stream for s in ctx.streams if avail and s.stream not in avail)
    except Exception as e:
        plan["source_built"] = False
        plan["build_error"] = f"{type(e).__name__}: {e}"
    return plan


def sync_connection(connection_id, trigger="manual", mode="incremental",
                    dry_run=False, only_streams=None):
    if dry_run:
        return plan_connection(connection_id, mode, only_streams)

    ctx = _build_context(connection_id, mode, only_streams)
    if not ctx.streams:
        return {"status": "noop", "reason": "no enabled streams", "connection_id": connection_id}

    run_id = str(uuid.uuid4())
    started = _now()
    arcade_io.command("INSERT INTO sync_runs CONTENT " + json.dumps({
        "id": run_id, "connection_id": connection_id, "trigger": trigger, "mode": mode,
        "started_at": started, "created_at": started, "status": "running",
        "records_total": 0, "error": None}, default=str))
    srs = {}
    for s in ctx.streams:
        sid = str(uuid.uuid4())
        srs[s.stream] = sid
        arcade_io.command("INSERT INTO sync_run_streams CONTENT " + json.dumps({
            "id": sid, "sync_run_id": run_id, "stream": s.stream, "started_at": _now(),
            "status": "running", "records": 0, "error": None}, default=str))

    dest.reset_stats()
    pipe = dlt.pipeline(
        pipeline_name=ctx.connection.get("dlt_pipeline_name") or f"atmos_{ctx.integration}_{connection_id[:8]}",
        destination=dest.arcade_integration_raw(connection_id=connection_id,
                                                integration=ctx.integration, sync_run_id=run_id),
        dataset_name=f"atmos_{ctx.integration}")

    run_status, run_err, skipped = "success", None, set()
    try:
        src = registry.build_source(ctx)
        avail = set(src.resources.keys()) if hasattr(getattr(src, "resources", None), "keys") else set(ctx.stream_names)
        run_streams = [s for s in ctx.stream_names if s in avail]
        skipped = set(ctx.stream_names) - set(run_streams)  # enabled but not implemented by this source
        if run_streams:
            pipe.run(src.with_resources(*run_streams))
    except Exception as e:
        run_status, run_err = "error", f"{type(e).__name__}: {e}"[:800]

    total = 0
    for s in ctx.streams:
        if s.stream in skipped:
            arcade_io.command(
                "UPDATE sync_run_streams SET status = 'skipped', records = 0, finished_at = :f, error = :e WHERE id = :id",
                {"f": _now(), "e": "stream not implemented by source", "id": srs[s.stream]})
            continue
        st = dest.RUN_STATS.get(s.stream, {})
        written = st.get("inserted", 0) + st.get("updated", 0)
        total += written
        updates = {"records_synced": written, "last_synced_at": _now()}
        if s.cursor_field:
            row = arcade_io.one(
                "SELECT max(cursor_value) as mx FROM integration_raw "
                "WHERE connection_id = :c AND stream = :s AND sync_run_id = :r",
                {"c": connection_id, "s": s.stream, "r": run_id})
            mx = (row or {}).get("mx")
            if mx not in (None, "None"):
                updates["last_cursor_value"] = str(mx)
        set_sql = ", ".join(f"{k} = :{k}" for k in updates)
        params = dict(updates, c=connection_id, s=s.stream)
        arcade_io.command(f"UPDATE connection_streams SET {set_sql} WHERE connection_id = :c AND stream = :s", params)
        arcade_io.command(
            "UPDATE sync_run_streams SET status = :st, records = :n, finished_at = :f, error = :e WHERE id = :id",
            {"st": ("success" if run_status == "success" else run_status), "n": written,
             "f": _now(), "e": (run_err if run_status != "success" else None), "id": srs[s.stream]})

    arcade_io.command(
        "UPDATE sync_runs SET status = :st, records_total = :n, finished_at = :f, error = :e WHERE id = :id",
        {"st": run_status, "n": total, "f": _now(), "e": run_err, "id": run_id})
    arcade_io.command("UPDATE connections SET last_sync_at = :t, last_sync_status = :st WHERE id = :id",
                      {"t": _now(), "st": run_status, "id": connection_id})
    tot = arcade_io.count("SELECT count(*) as c FROM integration_raw WHERE connection_id = :c", {"c": connection_id})
    arcade_io.command("UPDATE connections SET total_records = :n WHERE id = :id", {"n": tot, "id": connection_id})

    return {"status": run_status, "run_id": run_id, "records_total": total,
            "error": run_err, "skipped_streams": sorted(skipped), "stream_stats": dict(dest.RUN_STATS)}
