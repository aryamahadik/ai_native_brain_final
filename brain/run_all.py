"""Full write-path pipeline runner — the frontend "Run AI Brain" button triggers this.

Runs §0–§1 end to end over the current integration_raw:
  reset → §0 drift → 1.1 exact → 1.2 tight → 1.3 loose → 1.4 semantic → §2 embed

Each invocation is a FRESH run: derived tables are wiped first (integration_raw
payloads + connections are preserved), then every signal flows raw → signal_clean.
Per-stage progress + live counts are written to the `brain_status` singleton doc
in ArcadeDB so server.py / the frontend can poll it.

Must run in SYSTEM python3 (has torch + sentence-transformers). server.py launches
it as a detached subprocess; or run directly:  python3 -m brain.run_all
"""
import json
import traceback
from datetime import datetime, timezone

from . import (arcade, stage0_drift, stage1_exact, stage1_minhash_tight,
               stage1_minhash_loose, stage1_semantic, stage2_embed, stage_route)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _reset():
    """Wipe derived tables + clear cascade markers. Keeps integration_raw payloads
    and all connection/config tables."""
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
PIPELINE = [
    ("reset", "Reset derived tables (keep integration_raw + connections)", _reset),
    ("0_drift", "§0 · Schema-drift + data-quality watchdog", stage0_drift.run),
    ("1.1_exact", "§1.1 · Exact dedup — XXH3_128 + 64B guard", stage1_exact.run),
    ("1.2_tight", "§1.2 · Near-dup — MinHash-LSH tight (θ=0.90)", stage1_minhash_tight.run),
    ("1.3_loose", "§1.3 · Near-dup — MinHash-LSH loose (θ=0.70)", stage1_minhash_loose.run),
    ("1.4_semantic", "§1.4 · Semantic dedup — EmbeddingGemma (θ=0.85, HNSW)", stage1_semantic.run),
    ("2_embed", "§2 · Embed signals — EmbeddingGemma 768-d", stage2_embed.run),
    ("routing", "§1 · Signal Routing Gateway — route S/H/T (4-layer)", stage_route.run),
]


def _counts():
    def c(sql):
        try:
            return arcade.count(sql)
        except Exception:
            return None
    return {
        "raw": c("SELECT count(*) as c FROM integration_raw"),
        "dedup_index": c("SELECT count(*) as c FROM signal_dedup_index"),
        "signal_clean": c("SELECT count(*) as c FROM signal_clean"),
        "duplicates": c("SELECT count(*) as c FROM integration_raw WHERE pipeline_status = 'duplicate'"),
    }


def _ensure_type():
    # a unique index on id is required for the UPSERT below to retrieve the singleton
    for ddl in (
        "CREATE DOCUMENT TYPE brain_status IF NOT EXISTS",
        "CREATE PROPERTY brain_status.id IF NOT EXISTS STRING",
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


def run_all():
    _ensure_type()
    state = {
        "running": True, "started_at": now_iso(), "finished_at": None,
        "current": None, "error": None,
        "stages": [{"id": sid, "label": lbl, "status": "pending", "stats": None} for sid, lbl, _ in PIPELINE],
        "counts": _counts(),
    }
    _flush(state)
    by_id = {s["id"]: s for s in state["stages"]}

    try:
        for sid, _lbl, fn in PIPELINE:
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
    except Exception as e:
        state["error"] = f"{type(e).__name__}: {e}"
        if state["current"] and state["current"] in by_id:
            by_id[state["current"]]["status"] = "failed"
        state["running"] = False
        state["finished_at"] = now_iso()
        _flush(state)
        print("[run_all] FAILED:\n" + traceback.format_exc(), flush=True)
        raise

    state["current"] = None
    state["running"] = False
    state["finished_at"] = now_iso()
    state["counts"] = _counts()
    _flush(state)
    print("[run_all] complete:", json.dumps(state["counts"]), flush=True)
    return state


if __name__ == "__main__":
    run_all()
