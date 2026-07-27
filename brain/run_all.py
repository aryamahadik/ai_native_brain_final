"""Full write-path pipeline runner — the frontend "Run AI Brain" button triggers this.

Runs the WHOLE write path end to end over the current integration_raw, raw → KG → topics:
  reset → §0 drift → 1.1 exact → 1.2 tight → 1.3 loose → 1.4 semantic → §2 embed →
  routing → §2.S lane-S → §2.T lane-T → §2.V verify → §2.ER resolve → embed nodes →
  §3 KG write → §4 topics + umbrellas

Each invocation is a FRESH rebuild: every stage clears its own derived output first
(via its tested reset), so re-running never duplicates. integration_raw payloads +
connections are NEVER touched. Per-stage progress + live counts are written to the
`brain_status` singleton doc in ArcadeDB so server.py / the frontend can poll it.

Must run in SYSTEM python3 (has torch + GLiNER2 + NLI + EmbeddingGemma). server.py
launches it as a detached subprocess; or run directly:  python3 -m brain.run_all
"""
import json
import os
import threading
import time
import traceback
from datetime import datetime, timezone

from . import (arcade, build_stamp, schema, stopflag, stage0_drift, stage1_exact,
               stage1_minhash_tight,
               stage1_minhash_loose, stage1_semantic, stage2_embed, stage_route,
               stage2_scrape_scope, stage2_s, stage2_t, stage2_v, stage2_er, embed_nodes, stage3_kg,
               stage4_topics, stage3b_edges)


# ── PARALLEL MODEL PRE-WARM ───────────────────────────────────────────────────
# The three heavy encoders each cost ~30-60s to load on first use, and today they load LAZILY the
# moment their stage first runs — so that latency lands INSIDE §1.4 (EmbeddingGemma), §2.T (GLiNER2)
# and §2.V (DeBERTa-NLI), stalling the visible stage. The early stages (§1.1 exact + §1.2/§1.3
# MinHash, ~3 min) are model-FREE CPU work, so we kick off the loads in a background thread at
# pipeline start: the models warm DURING that CPU work and each stage's own get_model() then returns
# the already-resident singleton instantly. Ordered by first use (EmbeddingGemma soonest). Fully
# best-effort — any load error is swallowed and the stage loads it lazily as before. Serialized by
# the shared MODEL_LOAD_LOCK, so this can never race a stage's own load (the meta-tensor fix, §0au).
# Accuracy-preserving: identical models, only loaded EARLIER; nothing about the outputs changes.
def _prewarm_models():
    def _run():
        for name, load in (("EmbeddingGemma", _warm_embed),
                           ("GLiNER2", _warm_gliner),
                           ("DeBERTa-NLI", _warm_nli)):
            t0 = time.time()
            try:
                load()
                print(f"[run_all] pre-warmed {name} in {time.time() - t0:.1f}s", flush=True)
            except Exception as e:
                print(f"[run_all] pre-warm {name} skipped ({type(e).__name__}: {e})", flush=True)
    th = threading.Thread(target=_run, name="brain-prewarm", daemon=True)
    th.start()
    return th


def _prewarm_ann():
    """PERF (investigation cold-start, the #1 speed fix): build the read-path ANN vector index NOW,
    at the END of the write path — OFF the interactive investigation path. The agentic investigator's
    scope_topics otherwise triggers a ~47-117s HNSW build on the FIRST query per workspace (and after
    any rebuild that changes the node count), a cold stall the user sees as "stuck on Scoping topics".
    Building it here makes that a ~1-3s mmap at query time. Best-effort — a failure never fails the
    brain run (the investigator still builds it lazily as a fallback). Uses the run's BRAIN_DB workspace."""
    t0 = time.time()
    try:
        from .read.agentic import kgstore
        kgstore.get_store().ensure_ann()      # get_store() resolves BRAIN_DB (this run's workspace KG)
        print(f"[run_all] ANN vector index warmed in {time.time() - t0:.1f}s "
              f"(investigation scope is now instant)", flush=True)
    except Exception as e:
        print(f"[run_all] ANN warm skipped ({type(e).__name__}: {e}) — "
              f"the investigator will build it lazily on first use", flush=True)


def _warm_embed():
    from . import embedder
    embedder.get_model()


def _warm_gliner():
    from . import extractor
    extractor.get_model()


def _warm_nli():
    from . import verifier
    verifier.get_pipe()


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _reset():
    """Wipe derived tables + clear cascade markers. Keeps integration_raw payloads
    and all connection/config tables."""
    schema.ensure_schema()   # G1: guarantee all write-path types/indexes exist (no-op if present)
    # G2: a STALE index makes a stage's reset match ZERO rows and then time out — this is what
    # failed a real production run at §2.S. Detect + rebuild before any stage runs. Cheap, safe
    # (an index is derived data), and skippable with BRAIN_INDEX_REPAIR=0.
    try:
        _ix = schema.repair_stale_indexes()
        if _ix.get("stale"):
            print(f"[run_all] repaired {_ix.get('repaired')} stale index(es) of "
                  f"{_ix.get('checked')} checked", flush=True)
    except Exception as _e:
        print(f"[run_all] index repair skipped ({type(_e).__name__}: {_e})", flush=True)
    arcade.command("DELETE FROM signal_dedup_index")
    arcade.command("DELETE FROM signal_clean")
    try:
        arcade.command("DELETE FROM pipeline_alerts")
    except Exception:
        pass
    arcade.command("UPDATE integration_raw REMOVE pipeline_status, dedup_stage, "
                   "duplicate_of_raw_id, supersedes_raw_id")
    return {"cleared": ["signal_dedup_index", "signal_clean", "pipeline_alerts", "integration_raw markers"]}


# (id, label, callable). Callables use safe defaults — the global reset already
# cleared everything, and stages cascade by pipeline_status, so no per-stage reset.
# Each §2–§4 stage clears its OWN output first via do_reset=True (its tested reset),
# so a re-run is always a clean rebuild. embed_nodes backfills (do_reset=False — ER
# just minted fresh entity nodes with no embedding). stage4 self-resets the topic
# layer. The §0–§1 stages cascade by pipeline_status after the global _reset.
PIPELINE = [
    ("reset", "Reset derived tables (keep integration_raw + connections)", _reset),
    ("0_drift", "§0 · Schema-drift + data-quality watchdog", stage0_drift.run),
    ("1.1_exact", "§1.1 · Exact dedup — XXH3_128 + 64B guard", stage1_exact.run),
    ("1.2_tight", "§1.2 · Near-dup — MinHash-LSH tight (θ=0.90)", stage1_minhash_tight.run),
    ("1.3_loose", "§1.3 · Near-dup — MinHash-LSH loose (θ=0.70)", stage1_minhash_loose.run),
    ("1.4_semantic", "§1.4 · Semantic dedup — EmbeddingGemma (θ=0.85, HNSW)", stage1_semantic.run),
    ("2_embed", "§2 · Embed signals — EmbeddingGemma 768-d", stage2_embed.run),
    ("2.scrape_scope", "§2 · Web text relevance + source-identity admission", lambda: stage2_scrape_scope.run(do_reset=True)),
    ("routing", "§1 · Signal Routing Gateway — route S/H/T (4-layer)", stage_route.run),
    ("2.S_lane_s", "§2.S · Lane S — structured fields → triples", lambda: stage2_s.run(do_reset=True)),
    ("2.T_lane_t", "§2.T · Lane T — GLiNER2 NER + schema-guided relations", lambda: stage2_t.run(do_reset=True)),
    ("2.V_verify", "§2.V · Fact-check — NLI grounding gate", lambda: stage2_v.run(do_reset=True)),
    ("2.ER_resolve", "§2.ER · Entity resolution — matchmaker", lambda: stage2_er.run(do_reset=True)),
    ("2.ERb_embed_nodes", "§2.ERb · Embed entity nodes — EmbeddingGemma 768-d", lambda: embed_nodes.run(do_reset=False)),
    ("3_kg_write", "§3 · KG write — signal nodes + grounded edges + facts", lambda: stage3_kg.run(do_reset=True)),
    ("3b_deferred", "§3b · Deferred weak edges — TEMPORAL_NEAR / REFERENCES / SIMILAR_TO (flag-gated)", lambda: stage3b_edges.run(do_reset=True)),
    ("4_topics", "§4 · Topics + umbrella hierarchy (discover → populate)", lambda: stage4_topics.run()),
]


def _counts():
    def c(sql):
        try:
            return arcade.count(sql)
        except Exception:
            return None
    return {
        "raw": c("SELECT count(*) as c FROM integration_raw WHERE record_status IS NULL "
                 "OR record_status <> 'superseded'"),
        "dedup_index": c("SELECT count(*) as c FROM signal_dedup_index"),
        "signal_clean": c("SELECT count(*) as c FROM signal_clean"),
        "duplicates": c("SELECT count(*) as c FROM integration_raw WHERE pipeline_status = 'duplicate' "
                        "AND (record_status IS NULL OR record_status <> 'superseded')"),
        "triples": c("SELECT count(*) as c FROM candidate_triples"),
        "entities": c("SELECT count(*) as c FROM kg_nodes WHERE node_type = 'entity'"),
        "kg_nodes": c("SELECT count(*) as c FROM kg_nodes"),
        "kg_edges": c("SELECT count(*) as c FROM kg_edges"),
        "topics": c("SELECT count(*) as c FROM kg_nodes WHERE node_type = 'topic' OR node_type = 'umbrella'"),
    }


def _ensure_type():
    # a unique index on id is required for the UPSERT below to retrieve the singleton
    for ddl in (
        "CREATE DOCUMENT TYPE brain_status IF NOT EXISTS",
        "CREATE PROPERTY brain_status.id IF NOT EXISTS STRING",
        "CREATE PROPERTY brain_status.stop IF NOT EXISTS BOOLEAN",   # force-stop control flag
        "CREATE INDEX IF NOT EXISTS ON brain_status (id) UNIQUE",
    ):
        try:
            arcade.command(ddl)
        except Exception:
            pass


def _flush(state):
    arcade.command(
        "UPDATE brain_status SET id = 'current', state = :s, updated_at = :t UPSERT WHERE id = 'current'",
        {"s": json.dumps(state, default=str), "t": now_iso()},
    )


# ── FORCE STOP ────────────────────────────────────────────────────────────────
# Two independent paths, so a stop is BOTH clean and immediate:
#   1. Cooperative flag — /api/brain/stop sets brain_status.stop=true (a SEPARATE column the
#      per-stage `_flush` never overwrites). `_stop_requested()` is checked between stages, so the
#      run halts at the next boundary having finished the current stage's writes cleanly. This is a
#      module global too (the SIGTERM handler sets it) so a long stage that polls it can bail early.
#   2. Hard kill — /api/brain/stop also SIGTERMs the run's process group; the handler below flips
#      the flag and lets the loop unwind to a clean "stopped" flush, and a follow-up SIGKILL (after
#      a grace) guarantees the process dies even if a C-level model call is uninterruptible.
# A hard kill mid-stage is SAFE: every stage is idempotent + self-resetting and a re-run is a full
# clean rebuild, so partial writes are discarded by the next run's reset. No corruption risk.
_STOP = False


def _stop_requested():
    """True if a force-stop was requested (the SIGTERM handler flag OR the DB control column).

    Delegates to the SHARED, throttled flag so that a stop observed here is also visible to every
    long-running inner loop (brain/stopflag) — previously the two were separate and only this
    between-stages check existed."""
    if _STOP:
        stopflag.request_stop("signal")
        return True
    return stopflag.check(force=True)


def _install_stop_handler():
    import signal

    def _on_term(signum, frame):
        global _STOP
        _STOP = True   # let the between-stages / in-stage checks unwind to a clean 'stopped' flush
        # Latch the SHARED flag too, so long stages polling it (drain loops, model loops) bail at
        # their next checkpoint instead of running to completion first.
        stopflag.request_stop("signal")
    for _sig in (signal.SIGTERM, signal.SIGINT):
        try:
            signal.signal(_sig, _on_term)
        except Exception:
            pass


def _flush_stopped(state, by_id):
    """Write a clean 'stopped' receipt (running=false) so the UI shows the run as force-stopped
    rather than crashed, and a later run isn't blocked by a stale running marker."""
    state["running"] = False
    state["stopped"] = True
    state["finished_at"] = now_iso()
    if state.get("current") and state["current"] in by_id and by_id[state["current"]]["status"] == "running":
        by_id[state["current"]]["status"] = "stopped"
    try:
        state["counts"] = _counts()
    except Exception:
        pass
    _flush(state)
    # clear the control flag so the NEXT run starts clean
    try:
        arcade.command("UPDATE brain_status SET stop = false UPSERT WHERE id = 'current'")
    except Exception:
        pass
    print("[run_all] STOPPED by request.", flush=True)


def run_all():
    _ensure_type()
    _install_stop_handler()
    # Warm the heavy encoders in the background so their load overlaps the model-free early stages.
    _prewarm_models()
    stopflag.reset()   # a stale latch from a prior in-process run must not halt this one
    # clear any stale stop flag from a prior run so this fresh run isn't halted immediately
    try:
        arcade.command("UPDATE brain_status SET stop = false UPSERT WHERE id = 'current'")
    except Exception:
        pass
    # Stamp the build BEFORE any stage runs. A consumer that pinned the previous build_id must see
    # it change the moment this run starts destroying the old derived graph — not when it finishes —
    # because the whole middle of a full rebuild is a torn window where signal_clean has been
    # deleted but the vertices have not (run_all._reset vs stage3_kg.reset are ~14 stages apart).
    build_id = build_stamp.start_build("full")
    state = {
        "running": True, "mode": "full", "initialized": False, "pid": os.getpid(),
        "started_at": now_iso(), "finished_at": None, "build_id": build_id,
        "current": None, "error": None, "stopped": False,
        "stages": [{"id": sid, "label": lbl, "status": "pending", "stats": None} for sid, lbl, _ in PIPELINE],
        "counts": _counts(),
    }
    _flush(state)
    by_id = {s["id"]: s for s in state["stages"]}

    try:
        for sid, _lbl, fn in PIPELINE:
            # FORCE STOP — honored at every stage boundary (a hard kill covers mid-stage).
            if _stop_requested():
                _flush_stopped(state, by_id)
                return state
            state["current"] = sid
            by_id[sid]["status"] = "running"
            by_id[sid]["started_at"] = now_iso()
            _flush(state)
            print(f"[run_all] {sid} running...", flush=True)
            stats = fn()
            by_id[sid]["status"] = "done"
            by_id[sid]["finished_at"] = now_iso()
            by_id[sid]["stats"] = stats
            state["counts"] = _counts()
            _flush(state)
            print(f"[run_all] {sid} done: {json.dumps(stats, default=str)}", flush=True)
    except KeyboardInterrupt:
        # a SIGINT/SIGTERM landed mid-stage → clean stopped receipt, no scary traceback.
        _flush_stopped(state, by_id)
        return state
    except Exception:
        # Do NOT surface the raw exception (ArcadeDB errors embed the offending
        # SQL template + internal DB detail) to clients via /api/brain/status.
        # Persist a generic message; the full traceback is logged server-side below.
        state["error"] = f"Stage {state['current']} failed — see server logs"
        if state["current"] and state["current"] in by_id:
            by_id[state["current"]]["status"] = "failed"
        state["running"] = False
        state["finished_at"] = now_iso()
        _flush(state)
        print("[run_all] FAILED:\n" + traceback.format_exc(), flush=True)
        raise

    state["current"] = None
    state["running"] = False
    # PERF: warm the investigation ANN index now, so scope_topics is instant at query time (#1).
    _prewarm_ann()
    # This durable receipt is the bootstrap boundary used by the automatic path:
    # the very first imported snapshot waits for an explicit full Brain run;
    # subsequent sync deltas may safely drain incrementally.
    state["initialized"] = True
    state["finished_at"] = now_iso()
    state["counts"] = _counts()
    _flush(state)
    # Close the stamp with the run's REAL outcome. A stopped/errored run leaves a graph that may be
    # partial, and a consumer must be able to tell that from a clean one — so the status is recorded
    # rather than assumed 'complete'.
    build_stamp.finish_build(build_id,
                             "halted" if state.get("stopped") else
                             ("failed" if state.get("error") else "complete"))
    print("[run_all] complete:", json.dumps(state["counts"]), flush=True)
    return state


if __name__ == "__main__":
    run_all()
