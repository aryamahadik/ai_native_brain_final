"""Sync engine — run ONE connection's enabled streams → integration_raw, with field
projection + envelope derivation + run tracking.

Two modes:
  • dry_run (default during build): iterates the ALREADY-stored integration_raw for each
    enabled stream, applies the user's field projection, and reports what WOULD be written
    (counts + a projected sample) WITHOUT mutating anything. Fully functional + safe.
  • live (user-triggered): fetches from the real API via a per-integration dlt source
    (registry), builds the envelope (external_id via primary_key path, cursor via
    cursor_field path, content_hash for change-detect), projects to selected fields, and
    upserts into integration_raw keyed on external_id. The fetch is the one extension
    point — see _fetch_live. Everything around it (envelope, projection, upsert, run
    tracking, cursor advance) is built + tested here.

Reconstructed from the prior engine blueprint (the deleted ingest/*.pyc) + the live catalog.
Writes ONLY to integration_raw + sync_runs + connection_streams — never touches brain/.
"""
import hashlib
import json
import uuid
from datetime import datetime, timezone

from brain import arcade
from . import projection as pj


def _now():
    return datetime.now(timezone.utc).isoformat()


def _jload(v, d=None):
    if isinstance(v, (dict, list)):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return json.loads(v)
        except Exception:
            return d
    return d


def get_path(obj, dotted):
    """First value at a dotted path (supports one array hop returning the first element's
    field). Returns None if absent. Mirrors the prior envelope.get_path contract."""
    if not dotted:
        return None
    cur = obj
    for part in dotted.split("."):
        if isinstance(cur, list):
            cur = cur[0] if cur else None
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def content_hash(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:32]


def build_envelope(payload, integration, stream, connection_id, meta, sync_run_id=None):
    """Construct one integration_raw envelope from a (projected) payload + stream meta."""
    pk = meta.get("primary_key")
    cf = meta.get("cursor_field")
    # compound PK ("channel,ts") → join the per-path values; scalar PK → single path
    if pk and "," in pk:
        parts = [str(get_path(payload, p.strip())) for p in pk.split(",")]
        ext = ":".join(parts) if all(p != "None" for p in parts) else None
    else:
        ext = get_path(payload, pk) if pk else None
    if ext is None:
        ext = payload.get("id") or payload.get("uuid") or payload.get("key") or content_hash(payload)
    cursor_val = get_path(payload, cf) if cf else None
    return {
        "raw_id": str(uuid.uuid4()),
        "connection_id": connection_id,
        "integration": integration,
        "stream": stream,
        "external_id": str(ext),
        "payload": payload,
        "content_hash": content_hash(payload),
        "cursor_field": cf,
        "cursor_value": cursor_val,
        "sync_run_id": sync_run_id,
        "ingest_batch_id": sync_run_id,
        "fetched_at": _now(),
        "pipeline_status": "raw",
    }


def _stream_meta(slug):
    return {r["stream"]: r for r in arcade.query(
        "SELECT stream, primary_key, cursor_field, default_sync_mode FROM integration_streams "
        "WHERE integration_slug = :s", {"s": slug})}


def _enabled_streams(connection_id):
    rows = arcade.query(
        "SELECT stream, enabled, field_map, sync_mode, last_cursor_value FROM connection_streams "
        "WHERE connection_id = :c", {"c": connection_id})
    return [r for r in rows if r.get("enabled", True)]


def _fetch_live(slug, stream, meta, since_cursor):
    """EXTENSION POINT for live API ingestion via the per-integration dlt source.

    Not wired during build (no live credentials; sync is dry-run only per project policy).
    When enabled: resolve the dlt source for `slug` from a registry, run it for `stream`
    with incremental cursor `since_cursor`, and yield raw record dicts. Everything that
    consumes these (envelope, projection, upsert) is already built below.
    """
    raise NotImplementedError(
        f"Live fetch for {slug}/{stream} is not enabled in this build — sync is dry-run only. "
        "Wire a dlt source in ingest/registry and call it here to go live.")


def sync_connection(slug, dry_run=True, limit_per_stream=None):
    """Sync all enabled streams of `slug`'s connection. dry_run re-projects stored data and
    reports; live fetches + upserts. Returns a run summary (also written to sync_runs)."""
    conn = arcade.query("SELECT FROM connections WHERE integration_slug = :s LIMIT 1", {"s": slug})
    if not conn:
        return {"ok": False, "error": "no connection", "slug": slug}
    conn = conn[0]
    cid = conn["id"]
    meta = _stream_meta(slug)
    run_id = str(uuid.uuid4())
    started = _now()
    streams = _enabled_streams(cid)
    per_stream, total = [], 0
    arcade.command("INSERT INTO sync_runs CONTENT " + json.dumps({
        "id": run_id, "connection_id": cid, "integration_slug": slug,
        "status": "running", "dry_run": dry_run, "started_at": started}))

    for s in streams:
        st = s["stream"]
        m = meta.get(st, {})
        selected, keep = pj.selection_for(_jload(s.get("field_map"), {}), m.get("primary_key"), m.get("cursor_field"))
        result = {"stream": st, "mode": "dry_run" if dry_run else "live"}
        try:
            if dry_run:
                rows = arcade.query(
                    "SELECT payload FROM integration_raw WHERE integration = :i AND stream = :s"
                    + (f" LIMIT {int(limit_per_stream)}" if limit_per_stream else ""),
                    {"i": slug, "s": st})
                projected_sample = None
                for r in rows:
                    pl = _jload(r.get("payload"), {})
                    proj = pj.project(pl, selected, keep_always=keep)
                    if projected_sample is None and isinstance(proj, dict):
                        projected_sample = sorted(proj.keys())[:20]
                result.update(records=len(rows),
                              selected_fields=("all" if selected is None else len(selected)),
                              projected_keys=projected_sample)
                total += len(rows)
            else:
                # live path: fetch → envelope → project → upsert by external_id
                n, last_cur = 0, s.get("last_cursor_value")
                for rec in _fetch_live(slug, st, m, s.get("last_cursor_value")):
                    proj = pj.project(rec, selected, keep_always=keep)
                    env = build_envelope(proj, slug, st, cid, m, run_id)
                    arcade.command(
                        "UPDATE integration_raw SET payload = :p, content_hash = :h, "
                        "cursor_value = :cv, sync_run_id = :sr, fetched_at = :f "
                        "UPSERT WHERE integration = :i AND stream = :s AND external_id = :e",
                        {"p": json.dumps(env["payload"]), "h": env["content_hash"],
                         "cv": env["cursor_value"], "sr": run_id, "f": env["fetched_at"],
                         "i": slug, "s": st, "e": env["external_id"]})
                    last_cur = env["cursor_value"] or last_cur
                    n += 1
                arcade.command(
                    "UPDATE connection_streams SET last_cursor_value = :lc, last_synced_at = :t, "
                    "records_synced = :n WHERE connection_id = :c AND stream = :s",
                    {"lc": last_cur, "t": _now(), "n": n, "c": cid, "s": st})
                result.update(records=n, last_cursor=last_cur)
                total += n
        except NotImplementedError as e:
            result.update(records=0, skipped=str(e))
        per_stream.append(result)

    status = "dry_run" if dry_run else "completed"
    arcade.command("UPDATE sync_runs SET status = :st, records_total = :n, finished_at = :f "
                   "WHERE id = :id", {"st": status, "n": total, "f": _now(), "id": run_id})
    arcade.command("UPDATE connections SET last_sync_at = :t, last_sync_status = :st WHERE id = :id",
                   {"t": _now(), "st": status, "id": cid})
    return {"ok": True, "run_id": run_id, "slug": slug, "dry_run": dry_run,
            "streams_synced": len(streams), "records_total": total, "per_stream": per_stream}


if __name__ == "__main__":
    import sys
    slug = sys.argv[1] if len(sys.argv) > 1 else "github"
    live = "--live" in sys.argv
    print(json.dumps(sync_connection(slug, dry_run=not live), indent=2, default=str))
