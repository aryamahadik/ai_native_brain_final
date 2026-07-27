"""Incremental write-path runner — drain ONLY new signals into the KG, no full rebuild.

The streaming counterpart to brain.run_all. It runs the SAME stages, but WITHOUT the global
_reset() and with every stage called do_reset=False, so each stage's own watermark selects
only the newly-arrived rows and marks them forward:

  integration_raw.pipeline_status  raw → b1_done → b2_done → b3_done → clean   (§1.1–§1.4)
  signal_clean.embedding IS NULL / route IS NULL / *_extracted IS NULL         (§2 embed/route/S/T)
  candidate_triples.status          relation_extracted → verified → resolved → written  (§2.V/§2.ER/§3)

Every stage is idempotent + crash-safe: a re-run skips already-marked rows, so re-processing
one signal is safe. §1.2/§1.3/§1.4 run in INCREMENTAL mode (they seed their dedup index from
the persisted signatures/embeddings of existing 'clean' survivors), so a streamed record dedups
against the WHOLE prior corpus, not just its own batch.

DELIBERATELY OMITTED vs run_all:
  • the global _reset() (that is the full-rebuild teardown — the manual "Run AI Brain" button)
  • §0 drift (diagnostic watchdog; run it on the full rebuild)
  • §3b deferred weak edges (flag-off; and O(N²) — not a per-signal op)
  • §4 batch topic DISCOVERY (whole-corpus HDBSCAN births + names topics — the manual full rebuild
    owns that). Instead we run §4-ONLINE (stage4_online): geometry-join each new signal to the nearest
    EXISTING topic centroid ≥ floor. So streamed signals get a topic immediately; genuinely-novel
    themes form a new topic only at the next batch re-cluster — the spec's "online join + periodic batch".

Progress is written to a SEPARATE `brain_auto_status` singleton so it never collides with the
manual full-rebuild singleton (`brain_status`). Targets BRAIN_DB (the active workspace KG).

Run:  python3 -m brain.run_incremental        (system python3 — torch/GLiNER2/NLI/EmbeddingGemma)
      python3 -m brain.run_incremental --force  (ignore a live full-rebuild marker)
"""
import argparse
import json
import os
import time
import traceback
from datetime import datetime, timezone

from . import (arcade, build_stamp, schema, stage1_exact, stage1_minhash_tight,
               stage1_minhash_loose,
               stage1_semantic, stage2_embed, stage_route, stage2_s, stage2_t, stage2_v,
               stage2_scrape_scope, stage2_er, embed_nodes, stage3_kg, stage4_online)

STATUS_DOC = "brain_auto_status"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


# (id, label, callable) — every stage do_reset=False; the dedup stages incremental=True so
# they seed from the standing corpus. Same order/dependency chain as run_all, minus the
# reset + drift + deferred-edges + topics (see module docstring).
PIPELINE = [
    ("1.1_exact", "§1.1 · Exact dedup (incremental)", lambda: stage1_exact.run(do_reset=False)),
    ("1.2_tight", "§1.2 · MinHash tight (survivor-seeded)", lambda: stage1_minhash_tight.run(do_reset=False, incremental=True)),
    ("1.3_loose", "§1.3 · MinHash loose (survivor-seeded)", lambda: stage1_minhash_loose.run(do_reset=False, incremental=True)),
    ("1.4_semantic", "§1.4 · Semantic dedup (survivor-seeded)", lambda: stage1_semantic.run(do_reset=False, incremental=True)),
    ("2_embed", "§2 · Embed new signals", lambda: stage2_embed.run(do_reset=False)),
    ("2.scrape_scope", "§2 · Web text relevance + source-identity admission", lambda: stage2_scrape_scope.run(do_reset=False)),
    ("routing", "§1 · Route new signals (S/H/T)", lambda: stage_route.run(do_reset=False)),
    ("2.S_lane_s", "§2.S · Lane S — structured → triples", lambda: stage2_s.run(do_reset=False)),
    ("2.T_lane_t", "§2.T · Lane T — NER + relations", lambda: stage2_t.run(do_reset=False)),
    ("2.V_verify", "§2.V · Fact-check (NLI grounding)", lambda: stage2_v.run(do_reset=False)),
    ("2.ER_resolve", "§2.ER · Entity resolution (append)", lambda: stage2_er.run(do_reset=False)),
    ("2.ERb_embed_nodes", "§2.ERb · Embed new entity nodes", lambda: embed_nodes.run(do_reset=False)),
    ("3_kg_write", "§3 · KG write — new nodes + edges + facts", lambda: stage3_kg.run(do_reset=False)),
    ("4_topics_online", "§4-online · Join new signals to existing topics", lambda: stage4_online.run()),
]


def _pid_alive(pid):
    try:
        os.kill(int(pid), 0)
        return True
    except (ProcessLookupError, ValueError, TypeError):
        return False
    except PermissionError:
        return True   # exists, not ours


def _full_rebuild_running():
    """True iff a manual full rebuild (brain_status) is live — an incremental run must not
    write the same derived tables concurrently. A crashed/stale marker (dead pid) doesn't block."""
    try:
        r = arcade.query("SELECT state FROM brain_status WHERE id='current'")
        if not r:
            return False
        st = json.loads(r[0].get("state") or "{}")
        if not st.get("running"):
            return False
        pid = st.get("pid")
        if pid and not _pid_alive(pid):
            return False
        return True
    except Exception:
        return False


def _incremental_run_running():
    """True iff another incremental writer owns this KG's auto-status lease.

    Most calls arrive through ``auto_pipeline.trigger`` which already checks the
    marker, but scrape ingestion can invoke this runner directly.  Keeping the
    guard at the write-path boundary prevents those two legitimate entry points
    from concurrently mutating dedup/KG tables.
    """
    try:
        r = arcade.query(f"SELECT state FROM {STATUS_DOC} WHERE id='current'")
        if not r:
            return False
        st = json.loads(r[0].get("state") or "{}")
        if not st.get("running"):
            return False
        pid = st.get("pid")
        # A live marker from this process is impossible for normal calls, but
        # treating it as in-flight is still the safe non-reentrant behavior.
        return not pid or _pid_alive(pid)
    except Exception:
        return False


def has_pending():
    """Cheap check: is there any un-drained work? Conservative (over-count → a harmless no-op
    run; never under-count). Covers dedup entry, direct signal_clean inserts (scrape, Phase 1),
    and mid-cascade triples."""
    def c(sql):
        try:
            return arcade.count(sql) or 0
        except Exception:
            return 0
    raw = c("SELECT count(*) as c FROM integration_raw WHERE pipeline_status='raw' "
            "OR pipeline_status='b1_done' OR pipeline_status='b2_done' OR pipeline_status='b3_done'")
    sc = c("SELECT count(*) as c FROM signal_clean WHERE embedding IS NULL "
           "OR (integration='web_scrape' AND embedding IS NOT NULL AND scrape_scope_status IS NULL) "
           "OR (route IS NULL AND (integration <> 'web_scrape' OR scrape_scope_status='admitted')) "
           "OR ((t_entities_extracted IS NULL AND s_fields_extracted IS NULL) "
           "AND (integration <> 'web_scrape' OR scrape_scope_status='admitted'))")
    tr = c("SELECT count(*) as c FROM candidate_triples WHERE status='entities_extracted' "
           "OR status='relation_extracted' OR status='verified' OR status='resolved'")
    return raw + sc + tr


def _counts():
    def c(sql):
        try:
            return arcade.count(sql)
        except Exception:
            return None
    return {
        "raw": c("SELECT count(*) as c FROM integration_raw WHERE record_status IS NULL "
                 "OR record_status <> 'superseded'"),
        "signal_clean": c("SELECT count(*) as c FROM signal_clean"),
        "triples": c("SELECT count(*) as c FROM candidate_triples"),
        "entities": c("SELECT count(*) as c FROM kg_nodes WHERE node_type='entity'"),
        "kg_nodes": c("SELECT count(*) as c FROM kg_nodes"),
        "kg_edges": c("SELECT count(*) as c FROM kg_edges"),
        "topics": c("SELECT count(*) as c FROM kg_nodes WHERE node_type='topic' OR node_type='umbrella'"),
    }


def _ensure_type():
    for ddl in (
        f"CREATE DOCUMENT TYPE {STATUS_DOC} IF NOT EXISTS",
        f"CREATE PROPERTY {STATUS_DOC}.id IF NOT EXISTS STRING",
        f"CREATE INDEX IF NOT EXISTS ON {STATUS_DOC} (id) UNIQUE",
    ):
        try:
            arcade.command(ddl)
        except Exception:
            pass


def _flush(state):
    try:
        arcade.command(
            f"UPDATE {STATUS_DOC} SET id='current', state=:s, updated_at=:t UPSERT WHERE id='current'",
            {"s": json.dumps(state, default=str), "t": now_iso()},
        )
    except Exception:
        pass


def run_incremental(force=False, on_progress=None):
    """Drain all currently-pending new signals into the KG (append-only). Returns the final
    state dict. Safe to call repeatedly (a poller does); a no-op when nothing is pending.

    `on_progress` is an optional best-effort observer used by the live scrape bridge
    to mirror the actual per-stage status into its worker receipt. It never changes
    pipeline behavior or turns a reporting failure into a write-path failure.
    """
    def emit(state):
        if not callable(on_progress):
            return
        try:
            on_progress(state)
        except Exception:
            pass

    schema.ensure_schema()
    _ensure_type()

    if not force and _full_rebuild_running():
        state = {"skipped": "full_rebuild_running"}
        emit(state)
        return state

    if _incremental_run_running():
        state = {"skipped": "incremental_run_running"}
        emit(state)
        return state

    if not has_pending():
        state = {"running": False, "skipped": "no_pending", "finished_at": now_iso(), "counts": _counts()}
        _flush(state)
        emit(state)
        return state

    # An incremental drain APPENDS — it never re-mints an existing signal's id — but it does add
    # nodes, so a consumer holding a pinned set still needs to know the graph moved under it.
    build_id = build_stamp.start_build("incremental")
    state = {
        "running": True, "mode": "incremental", "pid": os.getpid(),
        "started_at": now_iso(), "finished_at": None, "current": None, "error": None,
        "build_id": build_id,
        "stages": [{"id": sid, "label": lbl, "status": "pending", "stats": None} for sid, lbl, _ in PIPELINE],
        "counts": _counts(),
    }
    _flush(state)
    emit(state)
    by_id = {s["id"]: s for s in state["stages"]}

    try:
        for sid, _lbl, fn in PIPELINE:
            state["current"] = sid
            by_id[sid]["status"] = "running"
            by_id[sid]["started_at"] = now_iso()
            _flush(state)
            emit(state)
            print(f"[run_incremental] {sid} running...", flush=True)
            stats = fn()
            by_id[sid]["status"] = "done"
            by_id[sid]["finished_at"] = now_iso()
            by_id[sid]["stats"] = stats
            state["counts"] = _counts()
            _flush(state)
            emit(state)
            print(f"[run_incremental] {sid} done: {json.dumps(stats, default=str)}", flush=True)
    except Exception as e:
        state["error"] = f"{type(e).__name__}: {e}"
        if state["current"] and state["current"] in by_id:
            by_id[state["current"]]["status"] = "failed"
        state["running"] = False
        state["finished_at"] = now_iso()
        _flush(state)
        emit(state)
        build_stamp.finish_build(build_id, "failed")
        print("[run_incremental] FAILED:\n" + traceback.format_exc(), flush=True)
        raise

    state["current"] = None
    state["running"] = False
    state["finished_at"] = now_iso()
    state["counts"] = _counts()
    _flush(state)
    emit(state)
    build_stamp.finish_build(build_id, "complete")
    # PERF (#1): streaming ingest changed the node count → the ANN index (node-count keyed) is now
    # stale. Rebuild it HERE, off the interactive path, so the next investigation's scope_topics is a
    # fast mmap instead of a ~47-117s cold HNSW build. Best-effort — never fails the drain.
    try:
        t0 = time.time()
        from .read.agentic import kgstore
        kgstore.get_store().ensure_ann(rebuild=True)   # node count moved → force a refresh
        print(f"[run_incremental] ANN vector index refreshed in {time.time() - t0:.1f}s", flush=True)
    except Exception as e:
        print(f"[run_incremental] ANN refresh skipped ({type(e).__name__}: {e})", flush=True)
    print("[run_incremental] complete:", json.dumps(state["counts"]), flush=True)
    return state


def main():
    ap = argparse.ArgumentParser(description="Incremental write-path runner (drain new signals → KG)")
    ap.add_argument("--force", action="store_true", help="run even if a full rebuild marker is live")
    args = ap.parse_args()
    print(json.dumps(run_incremental(force=args.force), indent=2, default=str))


if __name__ == "__main__":
    main()
