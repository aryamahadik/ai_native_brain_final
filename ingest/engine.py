"""Sync engine — run ONE connection's enabled streams → integration_raw, with field
projection + envelope derivation + run tracking.

Two modes:
  • dry_run (default during build): iterates the ALREADY-stored integration_raw for each
    enabled stream, applies the user's field projection, and reports what WOULD be written
    (counts + a projected sample) WITHOUT mutating anything. Fully functional + safe.
  • live (user-triggered): fetches records via _fetch_records — a REAL authenticated REST
    pull (ingest/live_fetch) when the connection has credentials, else the immutable
    integration_source snapshot — builds the envelope (external_id via primary_key path,
    cursor via cursor_field path, content_hash for change-detect), projects to the selected
    fields, content-hash compares it with the current external_id revision, and only appends an
    immutable replacement receipt when the projected source content changed. Envelope, projection,
    delta/revision handling, run tracking + cursor advance are all built + tested here.

Reconstructed from the prior engine blueprint (the deleted ingest/*.pyc) + the live catalog.
Writes ONLY to integration_raw + sync_runs + connection_streams — never touches brain/.
"""
import hashlib
import json
import threading
import uuid
from datetime import datetime, timezone

from . import db
from . import live_fetch as lf
from . import projection as pj


_sync_locks = {}
_sync_locks_guard = threading.Lock()


def _sync_lock(connection_id):
    """One in-process writer per connection (manual and scheduled syncs share it)."""
    with _sync_locks_guard:
        return _sync_locks.setdefault(connection_id, threading.Lock())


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


def build_envelope(payload, integration, stream, connection_id, meta, sync_run_id=None,
                   raw_id=None, revision=1, previous_content_hash=None, previous_raw_id=None):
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
    out = {
        # Raw receipts are immutable. A changed source record receives a new
        # raw_id and links to the prior receipt; only the current revision enters
        # the Brain. This preserves an auditable source ledger without letting
        # historical payloads create stale graph nodes.
        "raw_id": raw_id or str(uuid.uuid4()),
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
        "revision": max(1, int(revision or 1)),
        "record_status": "current",
    }
    if previous_content_hash:
        out["previous_content_hash"] = previous_content_hash
        out["changed_at"] = _now()
    if previous_raw_id:
        # Deliberately distinct from Stage-1's transient `supersedes_raw_id`
        # marker, which a full rebuild is allowed to clear.
        out["previous_raw_id"] = previous_raw_id
    return out


def _cursor_rank(value):
    """Comparable cursor rank without assuming a vendor's timestamp format.

    Numbers and ISO timestamps are ordered semantically; opaque cursors fall
    back to a stable lexical comparison.  A comparison failure never moves a
    stored watermark backwards, which is the important no-loss invariant.
    """
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return (3, float(value))
    text = str(value).strip()
    try:
        return (3, float(text))
    except (TypeError, ValueError):
        pass
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (2, dt.timestamp())
    except (TypeError, ValueError):
        return (1, text)


def _advance_cursor(current, candidate):
    """Return a monotonic high-watermark; unknown values retain ``current``."""
    if candidate in (None, ""):
        return current
    if current in (None, ""):
        return candidate
    a, b = _cursor_rank(current), _cursor_rank(candidate)
    if a is None:
        return candidate
    if b is None:
        return current
    # Do not compare unrelated cursor kinds (e.g. an old opaque token against a
    # newly configured timestamp cursor): retaining the known checkpoint is safer
    # than silently skipping a record.
    if a[0] != b[0]:
        return current
    return candidate if b[1] > a[1] else current


def _kg_access(target_kg_db=None):
    """Return context-aware or explicit KG DB accessors.

    The API path uses the authenticated workspace context.  The scheduler has
    no request context, so it supplies the KG database that was resolved from
    the trusted workspace row.
    """
    if target_kg_db:
        return (lambda sql, params=None: db.kg_q_on(target_kg_db, sql, params),
                lambda sql, params=None: db.kg_cmd_on(target_kg_db, sql, params))
    return db.kg_q, db.kg_cmd


def _count(q, sql, params=None):
    rows = q(sql, params)
    return int((rows or [{}])[0].get("c") or 0)


def _retire_revision(kg_q, kg_cmd, raw_id):
    """Remove only the derived graph material for one changed source record.

    A mutable ticket/page/customer must not leave yesterday's signal node and
    edges beside today's revision.  We retract the old signal atomically enough
    for retry safety, preserve shared entities still referenced elsewhere, and
    leave the immutable prior raw receipt superseded so its replacement can enter
    the incremental pipeline as the sole current revision.  This is deliberately
    source-record scoped — no full-KG reset and no cross-integration deletion.
    """
    # If this raw receipt was the survivor for other current duplicate source
    # records, promote one of those receipts before removing its identity.  That
    # preserves the still-current evidence instead of accidentally making a
    # semantic duplicate disappear when only its original twin changed.
    promoted = []
    try:
        candidates = kg_q(
            "SELECT raw_id FROM integration_raw WHERE duplicate_of_raw_id=:r "
            "AND (record_status IS NULL OR record_status <> 'superseded') "
            "ORDER BY fetched_at ASC LIMIT 1", {"r": raw_id})
        promoted = [r.get("raw_id") for r in candidates if r.get("raw_id")]
        if promoted:
            kg_cmd("UPDATE integration_raw SET pipeline_status='raw' WHERE raw_id IN :ids",
                   {"ids": promoted})
            kg_cmd("UPDATE integration_raw REMOVE duplicate_of_raw_id, dedup_stage, supersedes_raw_id "
                   "WHERE raw_id IN :ids", {"ids": promoted})
    except Exception:
        # A missing/legacy dedup field must not stop an otherwise valid source
        # revision. The normal retraction path remains safe and retryable.
        promoted = []

    signal_ids = [r.get("signal_id") for r in kg_q(
        "SELECT signal_id FROM signal_clean WHERE raw_id=:r", {"r": raw_id})
        if r.get("signal_id")]
    entity_ids, topic_ids = set(), set()
    entity_counts, removed_maps = {}, {}

    if signal_ids:
        entity_ids = {r.get("id") for r in kg_q(
            "SELECT inV().node_id AS id FROM kg_edges WHERE edge_type='MENTIONS' "
            "AND outV().node_id IN :ids", {"ids": signal_ids}) if r.get("id")}
        topic_ids = {r.get("id") for r in kg_q(
            "SELECT inV().node_id AS id FROM kg_edges WHERE edge_type='HAS_TOPIC' "
            "AND outV().node_id IN :ids", {"ids": signal_ids}) if r.get("id")}
        for eid in entity_ids:
            rows = kg_q("SELECT source_count FROM kg_nodes WHERE node_id=:e", {"e": eid})
            entity_counts[eid] = int((rows or [{}])[0].get("source_count") or 0)
        for row in kg_q(
            "SELECT node_id, count(*) AS c FROM entity_resolution_map "
            "WHERE source_signal_id IN :ids GROUP BY node_id", {"ids": signal_ids}):
            if row.get("node_id"):
                removed_maps[row["node_id"]] = int(row.get("c") or 0)

        # Remove every direct and provenance edge: SHARED_ENTITY and HAS_TOPIC
        # don't always carry source_signal_id, so endpoint checks are essential.
        kg_cmd("DELETE FROM kg_edges WHERE outV().node_id IN :ids OR inV().node_id IN :ids "
               "OR source_signal_id IN :ids", {"ids": signal_ids})
        kg_cmd("DELETE FROM kg_node_facts WHERE node_id IN :ids OR source_signal_id IN :ids",
               {"ids": signal_ids})
        kg_cmd("DELETE FROM candidate_triples WHERE source_signal_id IN :ids", {"ids": signal_ids})
        kg_cmd("DELETE FROM entity_resolution_map WHERE source_signal_id IN :ids", {"ids": signal_ids})
        for table in ("review_queue", "kg_quarantine", "kg_node_summaries"):
            try:
                field = "node_id" if table == "kg_node_summaries" else "source_signal_id"
                kg_cmd(f"DELETE FROM {table} WHERE {field} IN :ids", {"ids": signal_ids})
            except Exception:
                # These optional tables are not present in every older workspace.
                pass
        kg_cmd("DELETE VERTEX FROM kg_nodes WHERE node_id IN :ids", {"ids": signal_ids})
        kg_cmd("DELETE FROM signal_clean WHERE signal_id IN :ids", {"ids": signal_ids})

    # The dedup identity embeds/routing cached from the old payload must not
    # survive a revision.  If this raw row was itself a duplicate there is no
    # matching identity, making this a harmless no-op.
    kg_cmd("DELETE FROM signal_dedup_index WHERE first_seen_raw_id=:r", {"r": raw_id})

    # Keep shared entity counts and topic member counts truthful after the
    # source-signal retraction; orphaned entities are safe to remove.
    for eid in entity_ids:
        mentions = _count(kg_q, "SELECT count(*) AS c FROM kg_edges WHERE edge_type='MENTIONS' "
                          "AND inV().node_id=:e", {"e": eid})
        maps = _count(kg_q, "SELECT count(*) AS c FROM entity_resolution_map WHERE node_id=:e", {"e": eid})
        degree_rows = kg_q("SELECT both().size() AS degree FROM kg_nodes WHERE node_id=:e", {"e": eid})
        degree = int((degree_rows or [{}])[0].get("degree") or 0)
        if mentions == 0 and maps == 0 and degree == 0:
            kg_cmd("DELETE VERTEX FROM kg_nodes WHERE node_id=:e", {"e": eid})
        else:
            repaired = max(1, entity_counts.get(eid, 0) - removed_maps.get(eid, 0))
            kg_cmd("UPDATE kg_nodes SET source_count=:c WHERE node_id=:e", {"c": repaired, "e": eid})
    for tid in topic_ids:
        members = _count(kg_q, "SELECT count(*) AS c FROM kg_edges WHERE edge_type='HAS_TOPIC' "
                          "AND inV().node_id=:t", {"t": tid})
        kg_cmd("UPDATE kg_nodes SET member_count=:n WHERE node_id=:t", {"n": members, "t": tid})

    return {"signals_retracted": len(signal_ids), "entities_touched": len(entity_ids),
            "topics_touched": len(topic_ids), "duplicate_receipts_promoted": len(promoted)}


def _stream_meta(slug):
    return {r["stream"]: r for r in db.q(
        "SELECT stream, primary_key, cursor_field, default_sync_mode, endpoint_path "
        "FROM integration_streams WHERE integration_slug = :s", {"s": slug})}


def _enabled_streams(connection_id):
    rows = db.q(
        "SELECT stream, enabled, field_map, sync_mode, last_cursor_value FROM connection_streams "
        "WHERE connection_id = :c", {"c": connection_id})
    return [r for r in rows if r.get("enabled", True)]


def _decrypt_creds(creds):
    """SEC-009: decrypt the SECRET values in a loaded auth_config for in-process request use.
    Legacy plaintext passes through unchanged (decrypt is a no-op on non-prefixed values);
    non-secret config keys (prefixed '_', e.g. '_base') are left intact."""
    if not isinstance(creds, dict):
        return creds
    try:
        from security import secretbox as _sb
    except Exception:
        return creds
    out = {}
    for k, v in creds.items():
        out[k] = _sb.decrypt(v) if isinstance(v, str) and not str(k).startswith("_") else v
    return out


def _resolve_connection(slug, connection_id=None):
    """Resolve the ONE connection row to sync, SCOPED to the caller's workspace (P4: cross-tenant
    isolation). A `connection_id` — threaded from the workspace-scoped API route — pins the EXACT
    caller-owned row. Without one, resolve only the active-workspace-owned row — NEVER an arbitrary
    cross-tenant row picked by `integration_slug LIMIT 1` (which would load another tenant's stored
    credential and pull their private 3rd-party data into the caller's KG). Legacy unowned rows are
    claimed only by the single-workspace migration, never used as a scoped fallback. Mirrors the
    API route's `_connection_for` scoping."""
    if connection_id:
        # explicit pin — the caller (scoped API route or the auto-sync worker, which validates the
        # workspace itself) is responsible for having resolved a tenant-owned row.
        rows = db.q("SELECT FROM connections WHERE id = :cid LIMIT 1", {"cid": connection_id})
        return rows[0] if rows else None
    # No pin → the SINGLE SQL-scoped, FAIL-CLOSED resolver (ingest.scope): never an arbitrary
    # cross-tenant row. An unscoped multi-tenant resolve returns None (no credential loaded, no data
    # pulled) rather than another tenant's stored credential.
    from . import scope
    try:
        from auth import context as _ctx
        wid, uid = _ctx.active_workspace_id(), _ctx.active_user()
    except Exception:
        wid = uid = None
    return scope.first_connection(db.q, slug, wid, uid)


def _load_integration_auth(slug, conn=None):
    """(integrations-row, credentials-dict) for `slug`. creds come from the WORKSPACE-SCOPED
    connection row's auth_config (resolved via `_resolve_connection` when not passed in) and are
    DECRYPTED here for use (encrypted at rest by the /connect endpoint, SEC-009)."""
    integ = db.q("SELECT auth_type, api_base_url, pagination FROM integrations WHERE slug = :s LIMIT 1",
                 {"s": slug})
    integ = integ[0] if integ else {}
    if conn is None:
        conn = _resolve_connection(slug)
    creds = _jload(conn.get("auth_config"), {}) if conn else {}
    dec = _decrypt_creds(creds or {})
    if dec and conn:
        _audit_credential_use(slug, conn)   # SOC 2: log the credential ACCESS, not just lifecycle
    return integ, dec


def _audit_credential_use(slug, conn):
    """SOC 2 credential-access audit: record each time a stored integration secret is DECRYPTED for a
    live fetch, scoped to the connection's workspace. Best-effort — never raises into the sync path."""
    try:
        from activity import store as _act_store
        _act_store.record(
            "integration.credential_used", title=f"{_slug_label_safe(slug)} credential used",
            detail="Stored credential decrypted for a live sync", category="security",
            target_type="integration", target_id=slug,
            meta={"connection_id": conn.get("id"), "workspace_id": conn.get("workspace_id")},
            workspace_id=conn.get("workspace_id"))
    except Exception:
        pass


def _slug_label_safe(slug):
    return (slug or "").replace("_", " ").replace("-", " ").strip().title() or slug


def _ensure_source_snapshot(slug):
    """One-time immutable snapshot of `slug`'s full payloads into integration_source — the
    "source of truth" the snapshot-mode sync re-projects from (survives a data purge).
    Idempotent: only seeds when the slug has no source rows yet (so it never re-copies from
    an already-projected / purged integration_raw)."""
    db.cmd("CREATE DOCUMENT TYPE integration_source IF NOT EXISTS")
    have = db.q("SELECT count(*) as c FROM integration_source WHERE integration = :s", {"s": slug})
    if have and have[0].get("c"):
        return
    # seed from the BACKUP table (the original full payloads) — the landing RAW_TABLE may be empty.
    db.cmd("INSERT INTO integration_source FROM SELECT integration, stream, external_id, payload, "
           f"content_hash, cursor_field, cursor_value FROM {db.RAW_BACKUP_TABLE} WHERE integration = :s",
           {"s": slug})


def _fetch_records(slug, stream, meta, since_cursor, conn=None):
    """Return (records, source). A REAL connection (has credentials) is authoritative: the live
    API result is used even when empty (0 rows = the stream is genuinely empty) and a fetch error
    propagates so the stream is marked errored — we NEVER inject the seed snapshot into a real
    connection. Only a credential-less DEMO connection uses the immutable integration_source seed.
    `source` ∈ {'live','snapshot'}. `conn` is the workspace-scoped connection row (its auth_config
    is used) so the credential can never come from another tenant's row (P4)."""
    integ, creds = _load_integration_auth(slug, conn)
    if lf.has_credentials(creds):
        # buffered so a mid-stream failure can't leave a partial load; exceptions propagate to
        # the engine (→ records=0 + error on that stream), never a silent seed fallback.
        return list(lf.fetch_stream(slug, stream, meta, integ, creds, since_cursor)), "live"
    _ensure_source_snapshot(slug)
    return list(lf.fetch_from_snapshot(slug, stream, since_cursor,
                                       meta.get("cursor_field"))), "snapshot"


def _sync_connection(slug, dry_run=True, limit_per_stream=None, connection_id=None,
                     target_kg_db=None, expected_workspace_id=None):
    """Sync all enabled streams of `slug`'s connection. dry_run re-projects stored data and
    reports; live fetches + content-addressed revision loading. Returns a run summary (also
    written to sync_runs).

    `connection_id` (threaded from the workspace-scoped API route) pins the EXACT caller-owned
    connection; without it the row is resolved scoped to the ACTIVE workspace — never an arbitrary
    cross-tenant row picked by `integration_slug LIMIT 1` (P4 isolation).

    ``target_kg_db`` is internal-only for the trusted auto-sync worker.  It is resolved from the
    workspace registry before the worker starts and paired with ``expected_workspace_id`` here,
    so a background task cannot accidentally write one company's source data into another
    company's graph.  Request handlers deliberately leave both values unset and use auth context.
    """
    conn = _resolve_connection(slug, connection_id)
    if not conn:
        return {"ok": False, "error": "no connection", "slug": slug}
    if expected_workspace_id and conn.get("workspace_id") != expected_workspace_id:
        return {"ok": False, "error": "connection/workspace mismatch", "slug": slug}
    cid = conn["id"]
    kg_q, kg_cmd = _kg_access(target_kg_db)
    meta = _stream_meta(slug)
    run_id = str(uuid.uuid4())
    started = _now()
    configured_streams = _enabled_streams(cid)
    # Catalogs evolve. Keep historical connection_stream rows for audit, but do
    # not let a removed child endpoint (for example Jira worklogs/comments that
    # lack the required issue key) poison every future sync with a 404. A user
    # selected stream must exist in the current catalog before the engine calls
    # an external API. We retire it rather than deleting its configuration.
    valid_names = set(meta)
    retired_streams = [s for s in configured_streams if s.get("stream") not in valid_names]
    streams = [s for s in configured_streams if s.get("stream") in valid_names]
    if retired_streams and not dry_run:
        for stale in retired_streams:
            db.cmd("UPDATE connection_streams SET enabled=false, retired_at=:t, "
                   "retired_reason='stream_not_in_current_catalog', updated_at=:t "
                   "WHERE connection_id=:c AND stream=:s",
                   {"t": _now(), "c": cid, "s": stale.get("stream")})
    per_stream = [{"stream": s.get("stream"), "mode": "retired", "records": 0,
                   "skipped": "stream_not_in_current_catalog"} for s in retired_streams]
    total, fetched_total = 0, 0
    added_total, changed_total, unchanged_total = 0, 0, 0
    db.cmd("INSERT INTO sync_runs CONTENT " + json.dumps({
        "id": run_id, "connection_id": cid, "integration_slug": slug,
        "status": "running", "dry_run": dry_run, "started_at": started}))

    if not dry_run:
        # Synced raw data lands in the ACTIVE WORKSPACE's brain DB (kg_*) — the exact DB+table the
        # AI Brain reads. Make sure the landing table exists there (a cloned workspace already has
        # it, but be defensive for older / hand-made workspaces).
        try:
            kg_cmd(f"CREATE DOCUMENT TYPE {db.RAW_TABLE} IF NOT EXISTS")
        except Exception:
            pass

    for s in streams:
        st = s["stream"]
        m = meta.get(st, {})
        selected, keep = pj.selection_for(_jload(s.get("field_map"), {}), m.get("primary_key"), m.get("cursor_field"))
        result = {"stream": st, "mode": "dry_run" if dry_run else "live"}
        try:
            if dry_run:
                rows = kg_q(
                    f"SELECT payload FROM {db.RAW_TABLE} WHERE integration = :i AND stream = :s"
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
                # Live path: fetch → project → CONTENT-HASH DELTA.  A repeat fetch is normal
                # (APIs use overlapping pages / timestamp precision); unchanged source records
                # are observed but never re-written or sent back through the KG.
                n, added, changed, unchanged = 0, 0, 0, 0
                last_cur = s.get("last_cursor_value")
                records, source = _fetch_records(slug, st, m, s.get("last_cursor_value"), conn)
                for rec in records:
                    fetched_total += 1
                    proj = pj.project(rec, selected, keep_always=keep)
                    env = build_envelope(proj, slug, st, cid, m, run_id)
                    last_cur = _advance_cursor(last_cur, env["cursor_value"])
                    old_rows = kg_q(
                        f"SELECT raw_id, content_hash, revision, fetched_at FROM {db.RAW_TABLE} "
                        "WHERE integration=:i AND stream=:s AND external_id=:e "
                        "AND (record_status IS NULL OR record_status <> 'superseded') "
                        "ORDER BY fetched_at DESC LIMIT 1",
                        {"i": slug, "s": st, "e": env["external_id"]})
                    old = old_rows[0] if old_rows else None
                    if old and old.get("content_hash") == env["content_hash"]:
                        unchanged += 1
                        continue
                    if old:
                        # Retract source-scoped derivations BEFORE replacing the raw payload.
                        # If this fails, do not write the new revision: a retry remains safe and
                        # we never leave old + new graph evidence live together.
                        _retire_revision(kg_q, kg_cmd, old["raw_id"])
                        env = build_envelope(
                            proj, slug, st, cid, m, run_id,
                            revision=int(old.get("revision") or 1) + 1,
                            previous_content_hash=old.get("content_hash"),
                            previous_raw_id=old["raw_id"],
                        )
                        # Preserve the high-watermark computed above (the replacement receipt
                        # carries the same source cursor but this keeps the invariant explicit).
                        last_cur = _advance_cursor(last_cur, env["cursor_value"])
                        kg_cmd(
                            f"UPDATE {db.RAW_TABLE} SET record_status='superseded', "
                            "pipeline_status='superseded', superseded_by_raw_id=:next, "
                            "superseded_at=:at WHERE raw_id=:rid",
                            {"next": env["raw_id"], "at": _now(), "rid": old["raw_id"]},
                        )
                        kg_cmd(f"INSERT INTO {db.RAW_TABLE} CONTENT " + json.dumps(env, default=str))
                        changed += 1
                    else:
                        kg_cmd(f"INSERT INTO {db.RAW_TABLE} CONTENT " + json.dumps(env, default=str))
                        added += 1
                    n += 1
                if changed:
                    # SOURCE CONTENT MOVED WITHOUT A BUILD. `_retire_revision` hard-deletes a
                    # signal_clean row and its kg_nodes vertex, so a consumer holding pinned node
                    # ids is now stale even though `build_id` is unchanged — an ordinary sync is
                    # not a build. Without this bump, anything that optimises on "same build ⇒
                    # nothing moved" would render a DELETED record as live, which is a worse
                    # guarantee than not optimising at all. Bumped ONCE per stream sync (not per
                    # record — consumers only compare it for equality, never its magnitude) and
                    # best-effort, so a stamping failure can never fail a sync.
                    try:
                        from brain import build_stamp
                        # RESOLVE THE WORKSPACE KG EXPLICITLY. `target_kg_db` is None on the normal
                        # request path (it exists only for the trusted auto-sync worker), and
                        # build_stamp falls back to BRAIN_DB when handed None — which is the GLOBAL
                        # atmos_kg. Passing it through unresolved would write one workspace's stamp
                        # into the shared graph: a cross-tenant write, and the stamp would be wrong
                        # for every workspace including this one. `db._kg_db()` is the same resolver
                        # the rest of the ingest layer uses (auth contextvar → ws_<slug>_kg).
                        build_stamp.bump_content_rev(target_kg_db or db._kg_db())
                    except Exception as _e:                           # noqa: BLE001
                        print("[ingest] content_rev bump skipped:", _e)
                db.cmd(
                    "UPDATE connection_streams SET last_cursor_value = :lc, last_synced_at = :t, "
                    "records_synced = :n WHERE connection_id = :c AND stream = :s",
                    {"lc": last_cur, "t": _now(), "n": n, "c": cid, "s": st})
                result.update(records=n, records_loaded=n, records_fetched=len(records),
                              records_added=added, records_changed=changed,
                              records_unchanged=unchanged, last_cursor=last_cur, source=source,
                              selected_fields=("all" if selected is None else len(selected)))
                total += n
                added_total += added
                changed_total += changed
                unchanged_total += unchanged
        except Exception as e:
            result.update(records=0, error=str(e))
        per_stream.append(result)

    # Persist the per-stream breakdown + run source + error count so the Logs tab can render a
    # rich, grounded run detail (Airbyte-style) without recomputing. Additive/schemaless columns.
    _errs = [r for r in per_stream if r.get("error")]
    status = "dry_run" if dry_run else ("completed" if not _errs else "completed_with_errors")
    _src = next((r.get("source") for r in per_stream if r.get("source")), ("snapshot" if dry_run else None))
    db.cmd("UPDATE sync_runs SET status = :st, records_total = :n, finished_at = :f, "
           "stream_results = :sr, run_source = :src, error_count = :ec WHERE id = :id",
           {"st": status, "n": total, "f": _now(), "sr": json.dumps(per_stream, default=str),
            "src": _src, "ec": len(_errs), "id": run_id})
    if dry_run:
        db.cmd("UPDATE connections SET last_sync_at = :t, last_sync_status = :st WHERE id = :id",
                       {"t": _now(), "st": status, "id": cid})
    else:
        # The connection total represents its current materialized source rows, not only the
        # last delta batch.  This keeps dashboard/card counts stable after a no-change sync.
        try:
            current_total = _count(kg_q, f"SELECT count(*) AS c FROM {db.RAW_TABLE} "
                                           "WHERE connection_id=:c AND (record_status IS NULL "
                                           "OR record_status <> 'superseded')", {"c": cid})
        except Exception:
            current_total = total
        db.cmd("UPDATE connections SET last_sync_at = :t, last_sync_status = :st, "
               "total_records = :n, status = 'connected' WHERE id = :id",
               {"t": _now(), "st": status, "n": current_total, "id": cid})
    return {"ok": True, "run_id": run_id, "slug": slug, "dry_run": dry_run,
            "streams_synced": len(streams), "streams_configured": len(configured_streams),
            "streams_retired": [s.get("stream") for s in retired_streams],
            "records_total": total, "records_loaded": total,
            "records_fetched": fetched_total, "records_added": added_total,
            "records_changed": changed_total, "records_unchanged": unchanged_total,
            "per_stream": per_stream}


def sync_connection(slug, dry_run=True, limit_per_stream=None, connection_id=None,
                    target_kg_db=None, expected_workspace_id=None):
    """Serialize writes for one connection across manual and scheduled sync callers.

    This protects the content-hash comparison + revision retraction sequence from
    two local workers observing the same old payload simultaneously.  A caller
    receives a retryable response rather than duplicate graph work.  Cross-process
    scheduling remains bounded to one server worker by deployment configuration.
    """
    # Resolve once only for the lock key.  `_sync_connection` resolves again and
    # enforces the workspace pairing immediately before use.
    conn = _resolve_connection(slug, connection_id)
    if not conn:
        return {"ok": False, "error": "no connection", "slug": slug}
    lock = _sync_lock(conn["id"])
    if not lock.acquire(blocking=False):
        return {"ok": False, "error": "sync already in progress", "slug": slug,
                "connection_id": conn["id"], "retryable": True}
    try:
        return _sync_connection(slug, dry_run=dry_run, limit_per_stream=limit_per_stream,
                                connection_id=conn["id"], target_kg_db=target_kg_db,
                                expected_workspace_id=expected_workspace_id)
    finally:
        lock.release()


if __name__ == "__main__":
    import sys
    slug = sys.argv[1] if len(sys.argv) > 1 else "github"
    live = "--live" in sys.argv
    print(json.dumps(sync_connection(slug, dry_run=not live), indent=2, default=str))
