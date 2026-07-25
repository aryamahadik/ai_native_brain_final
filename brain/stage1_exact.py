"""Stage 1.1 · EXACT DEDUP + update detection  (canvas node: n-sha)

XXH3_128 over the canonical payload, with a 64-char guard against hash collisions.

  READS : integration_raw (unprocessed rows), signal_dedup_index
  WRITES: signal_dedup_index (one row per unique content identity)
          integration_raw.pipeline_status  — a STATUS MARKER ONLY; payloads are
          never read-modified-written here.

Three flows from the spec:

  1. byte-exact dup  -> bump seen_count on the existing identity and mark the raw
     row pipeline_status='duplicate'. STOP (does not enter the cascade).

  2. update (same entity re-fetched with new content) -> supersede the prior
     revision. OFF by default (UPDATABLE_STREAMS is empty) because:
       - external_id is NOT a universally-unique entity key. gdrive/revisions
         shares one file id ("44") across three distinct revision records; keying
         updates on external_id there would collapse and DESTROY real history.
       - an initial rebuild is a single sync snapshot with no genuine re-fetches.
     The mechanism is implemented and tested; enable it per (integration:stream)
     only once that stream's external_id is known to be a unique mutable-entity id.
     Records classified as updates are marked 'update_revision' + supersedes_raw_id
     and handed to the survivor stage (which owns signal_clean writes).

  3. brand-new -> create a content identity row, mark pipeline_status='b1_done',
     continue to Stage 1.2.

Crash-safe + idempotent: existing identities are loaded on start; a record that
created its own identity but crashed before being marked is recognised as itself
and simply resumed. Re-running only touches still-unprocessed rows. `reset=True`
clears Stage-1.1 output for a clean rebuild.
"""
import argparse
import json
from datetime import datetime, timezone

from . import arcade, config, drain

STATUS_NEW = "b1_done"
STATUS_DUP = "duplicate"
STATUS_UPDATE = "update_revision"
STATUS_ERROR = "error_no_payload"
DEDUP_STAGE_EXACT = "exact"
GUARD_LEN = 64

# Opt-in update detection. Entries are "integration:stream". Empty by design —
# see Flow 2 in the module docstring. Do not populate without confirming that the
# stream's external_id uniquely identifies a single mutable entity.
UPDATABLE_STREAMS = frozenset()

# "already ran §1.1 (or beyond)" — skipped on re-scan. Includes the downstream cascade
# statuses (b2_done/b3_done/clean) so an INCREMENTAL re-run (no global reset) never
# re-"self"-resumes a committed survivor back to b1_done and re-cascades it into a
# duplicate signal_clean row. No-op for a full rebuild: _reset() clears every marker to
# None first, so no row ever carries these statuses when §1.1 runs there.
_PROCESSED = {STATUS_NEW, STATUS_DUP, STATUS_UPDATE, STATUS_ERROR, "b2_done", "b3_done", "clean"}


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _xxh():
    try:
        import xxhash
    except ImportError as e:  # pragma: no cover - environment guard
        raise RuntimeError(
            "xxhash is required for Stage 1.1 — install with: .venv/bin/pip install xxhash"
        ) from e
    return xxhash


def canonical(payload):
    """Stable serialization of a payload for hashing.

    Returns None only when the payload is genuinely unusable (null / not
    serializable). Key order is normalized so logically-identical payloads hash
    identically regardless of how the source serialized them."""
    if payload is None:
        return None
    if isinstance(payload, str):
        try:
            obj = json.loads(payload)      # JSON-encoded string -> parsed form
        except Exception:
            obj = payload                  # genuine plain-string content
    else:
        obj = payload
    try:
        return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                          ensure_ascii=False, default=str)
    except Exception:
        return None


def content_hash(canon):
    return _xxh().xxh3_128_hexdigest(canon.encode("utf-8"))


def guard_of(canon):
    return canon[:GUARD_LEN]


# ── dedup-index state ────────────────────────────────────────────────────────
def load_index():
    """{content_hash: [identity, ...]} from signal_dedup_index.

    A list per hash so a (vanishingly rare) collision between two distinct
    payloads can coexist, disambiguated by the guard prefix."""
    rows = arcade.query(
        "SELECT @rid as rid, content_hash, guard_prefix, integration, stream, "
        "external_id, first_seen_raw_id, seen_count FROM signal_dedup_index"
    )
    index = {}
    for r in rows:
        h = r.get("content_hash")
        if not h:
            continue
        index.setdefault(h, []).append({
            "rid": r.get("rid") or r.get("@rid"),
            "guard": r.get("guard_prefix"),
            "integration": r.get("integration"),
            "stream": r.get("stream"),
            "external_id": r.get("external_id"),
            "first_seen_raw_id": r.get("first_seen_raw_id"),
            "seen_count": int(r.get("seen_count") or 1),
        })
    return index


# PERF (2026-07-24): every write below takes an optional BatchWriter. When one is passed (the
# run() path) the statement is buffered and flushed as a sqlscript batch — ONE HTTP round-trip per
# ~200 statements instead of one per row (was ~24k serial round-trips for a 12k-row rebuild). This
# is BYTE-IDENTICAL: the in-memory `index`/`seen_count` drive every dedup verdict and are updated
# regardless of flush timing; buffered statements run IN ORDER inside the sqlscript (INSERT-before-
# bump, cumulative last-write-wins seen_count preserved); and insert_identity's `@rid` return is
# stored in index[...]["rid"] but never read anywhere (matching uses first_seen_raw_id + guard), so
# discarding it in the batch path changes nothing.
def insert_identity(h, guard, integration, stream, external_id, raw_id, bw=None):
    ts = now_iso()
    sql = ("INSERT INTO signal_dedup_index SET content_hash = :h, guard_prefix = :g, "
           "integration = :i, stream = :s, external_id = :e, first_seen_raw_id = :r, "
           "seen_count = 1, created_at = :t, updated_at = :t")
    params = {"h": h, "g": guard, "i": integration, "s": stream, "e": external_id, "r": raw_id, "t": ts}
    if bw is not None:
        bw.add(sql, params)
        return None
    res = arcade.command(sql, params)
    return (res[0].get("@rid") if res else None)


def bump_seen(first_seen_raw_id, new_count, bw=None):
    # first_seen_raw_id is unique per identity (the raw row that created it).
    sql = ("UPDATE signal_dedup_index SET seen_count = :c, updated_at = :t "
           "WHERE first_seen_raw_id = :r")
    params = {"c": int(new_count), "t": now_iso(), "r": first_seen_raw_id}
    if bw is not None:
        bw.add(sql, params)
        return
    arcade.command(sql, params)


def mark_raw(raw_id, status, duplicate_of=None, dedup_stage=None, supersedes=None, bw=None):
    sets = ["pipeline_status = :st"]
    params = {"st": status, "r": raw_id}
    if duplicate_of is not None:
        sets.append("duplicate_of_raw_id = :dof")
        params["dof"] = duplicate_of
    if dedup_stage is not None:
        sets.append("dedup_stage = :ds")
        params["ds"] = dedup_stage
    if supersedes is not None:
        sets.append("supersedes_raw_id = :sup")
        params["sup"] = supersedes
    sql = f"UPDATE integration_raw SET {', '.join(sets)} WHERE raw_id = :r"
    if bw is not None:
        bw.add(sql, params)
        return
    arcade.command(sql, params)


def reset():
    """Clear Stage-1.1 output for a clean rebuild (does not touch payloads)."""
    arcade.command("DELETE FROM signal_dedup_index")
    arcade.command(
        "UPDATE integration_raw REMOVE pipeline_status, duplicate_of_raw_id, "
        "dedup_stage, supersedes_raw_id"
    )


# ── orchestrator ─────────────────────────────────────────────────────────────
def _run_batch(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    index = load_index()
    # entity map for update detection — only maintained when a stream opts in.
    entity = {}
    if UPDATABLE_STREAMS:
        for entries in index.values():
            for e in entries:
                if f"{e['integration']}:{e['stream']}" in UPDATABLE_STREAMS and e["external_id"]:
                    entity[(e["integration"], e["stream"], e["external_id"])] = {
                        "content_hash": next(h for h, v in index.items() if e in v),
                        "first_seen_raw_id": e["first_seen_raw_id"],
                    }

    cap = int(limit or config.BATCH_ROWS)
    # ── BLIND-INGEST FIX (2026-07-25) ────────────────────────────────────────────────────
    # This query used to have NO pipeline_status predicate, so with a `LIMIT cap` it returned
    # the OLDEST `cap` rows — every one of which is already in _PROCESSED and skipped by the
    # loop below. Result: once integration_raw exceeded `cap` (20,000) rows, a workspace
    # NEVER admitted a newly-synced record to the cascade again. That silently breaks the
    # whole streaming write path (§0aj) at 20k rows, not at 100k.
    # The predicate mirrors the in-Python `status in _PROCESSED` skip exactly, so the set of
    # rows actually PROCESSED is unchanged — only which rows the LIMIT selects changes.
    # Note the added parentheses around the record_status OR: without them the new AND would
    # bind to only the right-hand side of the OR and silently widen the filter.
    rows = arcade.query(
        "SELECT raw_id, integration, stream, external_id, payload, pipeline_status "
        "FROM integration_raw "
        "WHERE (record_status IS NULL OR record_status <> 'superseded') "
        "  AND (pipeline_status IS NULL OR NOT (pipeline_status IN :done)) "
        f"ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}",
        {"done": sorted(_PROCESSED)},
    )

    stats = {
        "dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
        "processed": 0, "already_done": 0, "new_signals": 0, "exact_dups": 0,
        "resumed": 0, "updates": 0, "errors": 0, "hash_collisions": 0,
    }

    # PERF: one BatchWriter for all writes → ~200x fewer HTTP round-trips (byte-identical output).
    bw = arcade.BatchWriter() if not dry_run else None

    for rec in rows:
        status = rec.get("pipeline_status")
        if status in _PROCESSED:
            stats["already_done"] += 1
            continue

        raw_id = rec.get("raw_id")
        integration = rec.get("integration")
        stream = rec.get("stream")
        external_id = rec.get("external_id")
        stats["processed"] += 1

        canon = canonical(rec.get("payload"))
        if canon is None:
            stats["errors"] += 1
            if not dry_run:
                mark_raw(raw_id, STATUS_ERROR, bw=bw)
            continue

        h = content_hash(canon)
        g = guard_of(canon)
        entries = index.get(h)

        # ── Flow 1: exact dup (+ crash-resume of self) ──
        matched = None
        if entries:
            for e in entries:
                if e["first_seen_raw_id"] == raw_id:
                    matched = ("self", e)
                    break
                if e["guard"] == g:
                    matched = ("dup", e)
                    break
            if matched is None:
                # hash present but no guard match -> true collision, distinct payload
                stats["hash_collisions"] += 1

        if matched and matched[0] == "self":
            stats["resumed"] += 1
            if not dry_run:
                mark_raw(raw_id, STATUS_NEW, bw=bw)
            continue

        if matched and matched[0] == "dup":
            e = matched[1]
            e["seen_count"] += 1
            stats["exact_dups"] += 1
            if not dry_run:
                bump_seen(e["first_seen_raw_id"], e["seen_count"], bw=bw)
                mark_raw(raw_id, STATUS_DUP, duplicate_of=e["first_seen_raw_id"],
                         dedup_stage=DEDUP_STAGE_EXACT, bw=bw)
            continue

        # ── Flow 2: update / supersede (opt-in per stream; default never fires) ──
        if f"{integration}:{stream}" in UPDATABLE_STREAMS and external_id:
            key = (integration, stream, external_id)
            prior = entity.get(key)
            if prior and prior["content_hash"] != h:
                stats["updates"] += 1
                if not dry_run:
                    insert_identity(h, g, integration, stream, external_id, raw_id, bw=bw)
                    mark_raw(raw_id, STATUS_UPDATE, supersedes=prior["first_seen_raw_id"], bw=bw)
                index.setdefault(h, []).append({
                    "rid": None, "guard": g, "integration": integration, "stream": stream,
                    "external_id": external_id, "first_seen_raw_id": raw_id, "seen_count": 1,
                })
                entity[key] = {"content_hash": h, "first_seen_raw_id": raw_id}
                continue

        # ── Flow 3: brand-new content identity ──
        stats["new_signals"] += 1
        rid = insert_identity(h, g, integration, stream, external_id, raw_id, bw=bw) if not dry_run else None
        index.setdefault(h, []).append({
            "rid": rid, "guard": g, "integration": integration, "stream": stream,
            "external_id": external_id, "first_seen_raw_id": raw_id, "seen_count": 1,
        })
        if UPDATABLE_STREAMS and f"{integration}:{stream}" in UPDATABLE_STREAMS and external_id:
            entity[(integration, stream, external_id)] = {"content_hash": h, "first_seen_raw_id": raw_id}
        if not dry_run:
            mark_raw(raw_id, STATUS_NEW, bw=bw)

    if bw is not None:
        bw.flush()
    stats["identities"] = sum(len(v) for v in index.values())
    return stats



# ── BATCH DRAIN (2026-07-25) — see brain/drain.py.
# Safe to batch without extra seeding: _run_batch reloads the content-identity index from
# signal_dedup_index at the top of every call, so batch 2 already sees batch 1's identities and
# a byte-exact duplicate spanning batches still collapses.
def run(dry_run=False, do_reset=False, limit=None):
    if dry_run:
        return _run_batch(dry_run=True, do_reset=do_reset, limit=limit)

    def _remaining():
        return arcade.count(
            "SELECT count(*) as c FROM integration_raw "
            "WHERE (record_status IS NULL OR record_status <> 'superseded') "
            "  AND (pipeline_status IS NULL OR NOT (pipeline_status IN :done))",
            {"done": sorted(_PROCESSED)})

    first = {"v": True}

    def _fetch(_b, is_first):
        # do_reset must force the first pass — see the note in stage2_embed.run.
        if is_first and do_reset:
            return [1]
        return [1] if _remaining() > 0 else []

    def _process(_rows, _f):
        st = _run_batch(dry_run=False, do_reset=(do_reset and first["v"]), limit=limit)
        first["v"] = False
        return st

    return drain.drain(_fetch, _process, remaining=_remaining, batch_rows=1, label="1.1_exact")


def main():
    ap = argparse.ArgumentParser(description="Stage 1.1 · XXH3_128 exact dedup + update detection")
    ap.add_argument("--dry-run", action="store_true", help="classify without writing")
    ap.add_argument("--reset", action="store_true", help="clear Stage-1.1 output first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows scanned")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
