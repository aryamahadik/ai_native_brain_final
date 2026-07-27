"""A durable identity for "which build of the graph is this".

WHY THIS EXISTS
---------------
An initiative snapshots a set of KG node ids at creation and renders them later. Nothing in the
codebase recorded WHICH build of the graph those ids came from, so a consumer could not tell
"this id is gone because the record was deleted" from "this id is gone because the whole id space
was re-minted under me". That distinction is the difference between an honest empty state and a
silently wrong one — and the project has already paid for its absence once: the
`uuid4 -> uuid5(_SIGNAL_NS, raw_id)` stabilisation was itself an unforwarded id-space migration
that left every previously-created initiative pointing at ids that can never resolve again.

WHAT IS DELIBERATELY *NOT* HERE
-------------------------------
No append-only ledger with per-build row counts. An adversarial review of that design measured the
mandated `GROUP BY` counts as a full scan costing minutes per build on a large workspace — i.e. the
bookkeeping would cost more than the build it describes, and builds would queue behind their own
metadata. Counts are already available on demand from `run_all._counts()`; they are not duplicated
here. This module writes a handful of scalars and nothing else.

THE TWO STAMPS, AND WHY BOTH ARE NEEDED
---------------------------------------
`build_id`   changes when the derived graph is rebuilt (run_all / run_incremental).
`content_rev` changes when *source content* changes underneath a stable build — an ordinary
             integration sync calls `_retire_revision`, which hard-deletes a `signal_clean` row and
             its vertex with NO build in between. A consumer that trusted `build_id` alone would
             conclude "same build, therefore nothing moved" and render a deleted record as live.
             That is a strictly worse guarantee than checking, so both must match before any
             consumer is allowed to skip verification.

`id_space` names the rule used to derive `signal_id`. It is a CONSTANT here, bumped by hand only
when that derivation changes. A mismatch means every stored id belongs to a dead namespace and
should be reported once, for the whole snapshot, instead of as N separate "record not found" rows.
"""

from __future__ import annotations

import json
import os
import uuid

from . import arcade

# Bump ONLY when the signal_id derivation changes (see brain/stage1_semantic.py `_SIGNAL_NS` and
# `_insert_signal_clean`). "v2" == uuid5(_SIGNAL_NS, raw_id); "v1" was the uuid4 era.
ID_SPACE = os.environ.get("BRAIN_ID_SPACE", "v2")

_DOC = "brain_build"


def _ensure_type(db=None):
    """Idempotent DDL. A unique index on `id` is required for the UPSERT below to find the row."""
    for ddl in (
        f"CREATE DOCUMENT TYPE {_DOC} IF NOT EXISTS",
        f"CREATE PROPERTY {_DOC}.id IF NOT EXISTS STRING",
        f"CREATE INDEX IF NOT EXISTS ON {_DOC} (id) UNIQUE",
    ):
        try:
            _cmd(ddl, None, db)
        except Exception:                                             # noqa: BLE001
            pass


def _cmd(sql, params=None, db=None):
    if db:
        return arcade.command_on(db, sql, params)
    return arcade.command(sql, params)


def _q(sql, params=None, db=None):
    if db:
        return arcade.query_on(db, sql, params)
    return arcade.query(sql, params)


def start_build(mode: str, db=None) -> str:
    """Mint + persist a new build id. Returns it so the caller can log it.

    Best-effort by design: a stamping failure must never abort a real build. A missing stamp
    degrades a consumer to "verify everything", which is correct-but-slower — the safe direction.
    """
    bid = uuid.uuid4().hex[:16]
    try:
        _ensure_type(db)
        _cmd(
            f"UPDATE {_DOC} SET id = 'current', build_id = :b, mode = :m, status = 'running', "
            f"id_space = :s, started_at = :t, finished_at = null UPSERT WHERE id = 'current'",
            {"b": bid, "m": str(mode)[:32], "s": ID_SPACE, "t": _now()}, db)
    except Exception as e:                                            # noqa: BLE001
        print("[build_stamp] start failed (non-fatal):", e, flush=True)
    return bid


def finish_build(build_id: str, status: str = "complete", db=None):
    """Close the build. `status` is 'complete' | 'halted' | 'failed' — a consumer treats anything
    other than 'complete' as "this graph may be partial", which is why the value is recorded rather
    than assumed."""
    try:
        _ensure_type(db)
        _cmd(
            f"UPDATE {_DOC} SET id = 'current', status = :st, finished_at = :t "
            f"UPSERT WHERE id = 'current'",
            {"st": str(status)[:24], "t": _now()}, db)
    except Exception as e:                                            # noqa: BLE001
        print("[build_stamp] finish failed (non-fatal):", e, flush=True)


def bump_content_rev(db=None):
    """Called by any path that mutates `signal_clean` OUTSIDE a build — i.e. an integration sync
    retiring a revision. Cheap (one UPSERT) and idempotent in effect: consumers only compare it for
    equality, never interpret its magnitude."""
    try:
        _ensure_type(db)
        row = _q(f"SELECT content_rev FROM {_DOC} WHERE id = 'current'", None, db)
        cur = 0
        if row:
            try:
                cur = int(row[0].get("content_rev") or 0)
            except (TypeError, ValueError):
                cur = 0
        _cmd(f"UPDATE {_DOC} SET id = 'current', content_rev = :r UPSERT WHERE id = 'current'",
             {"r": cur + 1}, db)
    except Exception as e:                                            # noqa: BLE001
        print("[build_stamp] content_rev bump failed (non-fatal):", e, flush=True)


def current(db=None) -> dict:
    """The stamp a consumer pins against: {build_id, content_rev, id_space, status, mode}.

    Returns {} when unavailable — and a caller MUST treat {} as "unknown, verify everything"
    rather than as "unchanged". Defaulting the other way is exactly the false-guarantee failure
    this module exists to prevent.
    """
    try:
        rows = _q(f"SELECT build_id, content_rev, id_space, status, mode, started_at, finished_at "
                  f"FROM {_DOC} WHERE id = 'current'", None, db)
    except Exception:                                                 # noqa: BLE001
        return {}
    if not rows:
        return {}
    r = rows[0] or {}
    return {
        "build_id": r.get("build_id") or "",
        "content_rev": int(r.get("content_rev") or 0),
        "id_space": r.get("id_space") or "",
        "status": r.get("status") or "",
        "mode": r.get("mode") or "",
        "started_at": r.get("started_at") or "",
        "finished_at": r.get("finished_at") or "",
    }


def _now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


if __name__ == "__main__":                                            # pragma: no cover
    print(json.dumps(current(), indent=2))
