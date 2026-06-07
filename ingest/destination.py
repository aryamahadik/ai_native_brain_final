"""The custom dlt destination `arcade_integration_raw` — the single load seam for all 18 sources.

dlt extracts + lightly normalizes (max_table_nesting=0 + direct naming keep records unflattened
with original field names); this destination upserts each record into the `integration_raw`
envelope in ArcadeDB (atmos_kg). All per-integration variety lives upstream in the source builder;
loading is uniform here.

Idempotent merge (answers the user's "re-sync" question):
  • Records key on (connection_id, stream, external_id).
  • Already present + same content_hash  → SKIP (no-op; clean re-sync).
  • Already present + changed content_hash → UPDATE in place (same raw_id) AND reset
    pipeline_status to PIPELINE_STATUS_NEW so the brain reprocesses the genuine update.
  • Not present                          → INSERT a fresh raw_id (pipeline_status = new).
  • external_id null (analytics aggregates) → dedupe by content_hash so re-sync stays idempotent.
NEVER resets pipeline_status on an unchanged row (the brain owns that lifecycle downstream).
"""
import datetime
import json
import uuid

import dlt

from . import arcade_io, config, envelope

# Per-run, per-stream counters the engine reads after pipeline.run (same process).
RUN_STATS = {}


def reset_stats():
    RUN_STATS.clear()


def _bump(stream, key, n=1):
    RUN_STATS.setdefault(stream, {"inserted": 0, "updated": 0, "unchanged": 0})[key] += n


# (integration, stream) -> (primary_key, cursor_field) cache from the catalog.
_CATALOG = {}


def _stream_keys(integration, stream):
    k = (integration, stream)
    if k not in _CATALOG:
        row = arcade_io.one(
            "SELECT primary_key, cursor_field FROM integration_streams "
            "WHERE integration_slug = :i AND stream = :s", {"i": integration, "s": stream})
        _CATALOG[k] = ((row or {}).get("primary_key"), (row or {}).get("cursor_field"))
    return _CATALOG[k]


def _chunks(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


def _now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _write_batch(connection_id, integration, sync_run_id, stream, items):
    if not items:
        return
    pk, cf = _stream_keys(integration, stream)
    now = _now()

    derived = []
    for it in items:
        it = dict(it)
        load_id = it.pop("_dlt_load_id", None)
        it.pop("_dlt_id", None)
        d = envelope.derive(integration, stream, it, pk, cf)
        derived.append((it, d, load_id))

    # one lookup of existing keyed rows for this batch
    ext_ids = sorted({d["external_id"] for _, d, _ in derived if d["external_id"] is not None})
    existing = {}
    cid_lit = json.dumps(connection_id)
    stream_lit = json.dumps(stream)
    for chunk in _chunks(ext_ids, 200):
        in_list = json.dumps(chunk, ensure_ascii=False)
        rows = arcade_io.query(
            f"SELECT @rid as rid, external_id, content_hash, pipeline_status FROM integration_raw "
            f"WHERE connection_id = {cid_lit} AND stream = {stream_lit} AND external_id IN {in_list}")
        for r in rows:
            existing[str(r.get("external_id"))] = r

    bw = arcade_io.BatchWriter()
    for it, d, load_id in derived:
        eid, ch = d["external_id"], d["content_hash"]
        if eid is not None and eid in existing:
            prev = existing[eid]
            if prev.get("content_hash") == ch:
                _bump(stream, "unchanged")
                continue
            bw.add(
                "UPDATE integration_raw SET payload = :p, content_hash = :h, cursor_value = :cv, "
                "cursor_field = :cf, sync_run_id = :sr, dlt_load_id = :dl, fetched_at = :fa, "
                "pipeline_status = :ps WHERE @rid = :rid",
                {"p": it, "h": ch, "cv": d["cursor_value"], "cf": cf, "sr": sync_run_id,
                 "dl": load_id, "fa": now, "ps": config.PIPELINE_STATUS_NEW, "rid": prev.get("rid")})
            _bump(stream, "updated")
            continue

        if eid is None:
            # keyless stream: dedupe by content_hash so re-sync is idempotent
            dup = arcade_io.one(
                f"SELECT @rid as rid FROM integration_raw WHERE connection_id = {cid_lit} "
                f"AND stream = {stream_lit} AND content_hash = {json.dumps(ch)} LIMIT 1")
            if dup:
                _bump(stream, "unchanged")
                continue

        bw.insert("integration_raw", {
            "raw_id": str(uuid.uuid4()), "integration": integration, "stream": stream,
            "external_id": eid, "payload": it, "content_hash": ch,
            "cursor_field": cf, "cursor_value": d["cursor_value"],
            "connection_id": connection_id, "sync_run_id": sync_run_id, "dlt_load_id": load_id,
            "ingest_batch_id": None, "fetched_at": now, "pipeline_status": config.PIPELINE_STATUS_NEW,
        })
        _bump(stream, "inserted")
    bw.flush()


@dlt.destination(batch_size=config.DEST_BATCH, name="arcade_integration_raw",
                 naming_convention="direct", max_table_nesting=0,
                 skip_dlt_columns_and_tables=False)
def arcade_integration_raw(items, table, connection_id: str = "", integration: str = "",
                           sync_run_id: str = ""):
    """dlt custom destination. Bind run context at instantiation:
        destination=arcade_integration_raw(connection_id=..., integration=..., sync_run_id=...)"""
    name = table["name"]
    if name.startswith("_dlt"):
        return  # dlt's internal bookkeeping tables (_dlt_loads/_dlt_pipeline_state/_dlt_version) — not a stream
    _write_batch(connection_id, integration, sync_run_id, name, list(items))
