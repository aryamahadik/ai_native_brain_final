"""Stage 1.4 · SEMANTIC DEDUP (EmbeddingGemma-308M, θ=0.85, HNSW)  (node n-minilm)

The final dedup gate: collapse records that MEAN the same thing even when worded
differently — what MinHash 1.2/1.3 can't catch. Each record's content text is
embedded with the shared EmbeddingGemma model; near-neighbors are found with a
per-scope HNSW index (cosine, M=16) and collapsed at cosine >= 0.85. Surviving
records become rows in signal_clean.

  in : pipeline_status='b3_done'
  out: survivor    -> 'clean'      (+ a new signal_clean row)
       semantic dup-> 'duplicate'  (dedup_stage='semantic', duplicate_of_raw_id)
  writes: signal_dedup_index.semantic_embedding (text survivors) ; signal_clean rows

Scoped per (integration, stream) — never collapses across integrations, so the
same problem surfacing in several sources stays as separate signals for the
read-path to correlate. Structured / no-text records are NOT embedded (embedding
"apparel order" would merge distinct charges); they pass straight through to
signal_clean. Deterministic (earliest by fetched_at survives; single-threaded,
fixed-seed HNSW). Idempotent; --reset rebuilds Stage-1.4 output.
"""
import argparse
import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone

from . import arcade, config, drain, embedder, minhash_stage, normalize, vecio

# Fixed namespace for deterministic signal ids (see _insert_signal_clean). Any constant UUID
# works; it must never change, or every signal_id changes with it.
_SIGNAL_NS = uuid.UUID("6f1d0b1e-8a3c-4f9e-9c2a-000000000001")

DEDUP_STAGE = "semantic"
STATUS_IN = "b3_done"
STATUS_CLEAN = "clean"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _has_text(text):
    # same gate as the MinHash stages: >=3 tokens (>=1 word-3-shingle)
    return len(minhash_stage.shingles(text)) >= 1


def reset():
    """Remove Stage-1.4 output: signal_clean rows, semantic marks, embeddings.
    (1.4 is currently the only creator of signal_clean rows.)"""
    arcade.command("DELETE FROM signal_clean")
    arcade.command("UPDATE integration_raw SET pipeline_status = 'b3_done' WHERE pipeline_status = 'clean'")
    arcade.command("UPDATE integration_raw SET pipeline_status = 'b3_done' WHERE dedup_stage = 'semantic'")
    arcade.command("UPDATE integration_raw REMOVE dedup_stage, duplicate_of_raw_id WHERE dedup_stage = 'semantic'")
    arcade.command("UPDATE signal_dedup_index REMOVE semantic_embedding")


def _hnsw_dedup(items, threshold, seed=None):
    """Greedy per-scope semantic dedup. items: [{key, order, vec(np|None)}].
    Returns {key: ('survivor'|'dup', dup_of_key_or_None)} — deterministic.

    Survivors are added to the HNSW index in order; each later record collapses
    onto its nearest survivor when cosine >= threshold, else becomes a survivor.

    `seed` (incremental mode): a list of {key, vec, ext} for EXISTING 'clean'
    survivors of this scope. They are added to the index FIRST (older → a new record
    collapses onto them, never vice-versa) but are NOT re-emitted in the result, so a
    streamed record dedups against the whole prior corpus, not just its own batch.
    seed=None/[] reproduces the original batch-only behavior byte-for-byte."""
    import hnswlib

    guard = config.DEDUP_EXTERNAL_ID_IDENTITY
    seed = seed or []
    text_items = [it for it in items if it["vec"] is not None]
    result = {}
    index = None
    label_to_key = {}
    label_to_ext = {}
    next_label = 0
    if text_items or seed:
        index = hnswlib.Index(space="cosine", dim=config.EMBED_DIM)
        index.init_index(max_elements=len(seed) + len(text_items), M=config.HNSW_M,
                         ef_construction=config.HNSW_EF_CONSTRUCTION, random_seed=100)
        index.set_num_threads(1)
        # pre-seed committed survivors (labels 0..len(seed)-1) so new records collapse onto them
        for s in seed:
            index.add_items(s["vec"].reshape(1, -1), [next_label])
            label_to_key[next_label] = s["key"]
            label_to_ext[next_label] = s.get("ext")
            next_label += 1

    for it in sorted(items, key=lambda x: (x["order"], x["key"])):
        if it["vec"] is None:
            result[it["key"]] = ("survivor", None)
            continue
        vec = it["vec"].reshape(1, -1)
        ext = it.get("ext")
        if next_label == 0:
            index.add_items(vec, [0]); label_to_key[0] = it["key"]; label_to_ext[0] = ext; next_label = 1
            result[it["key"]] = ("survivor", None)
            continue
        index.set_ef(max(64, next_label))
        labels, dists = index.knn_query(vec, k=1)
        sim = 1.0 - float(dists[0][0])
        nlab = int(labels[0][0])
        # external_id is identity: never collapse two DISTINCT non-empty external_ids
        blocked = guard and ext and label_to_ext.get(nlab) and ext != label_to_ext.get(nlab)
        if sim >= threshold and not blocked:
            result[it["key"]] = ("dup", label_to_key[nlab])
        else:
            index.add_items(vec, [next_label]); label_to_key[next_label] = it["key"]
            label_to_ext[next_label] = ext; next_label += 1
            result[it["key"]] = ("survivor", None)
    return result


def _insert_signal_clean(bw, rec):
    params = {
        # DETERMINISTIC signal_id (2026-07-25) — was uuid.uuid4(), regenerated on EVERY run.
        # That single random value was the root of the pipeline's run-to-run graph drift:
        # stage3 builds SHARED_ENTITY pairs from `sorted(signal_ids)` and then TRUNCATES at
        # KG_SHARED_ENTITY_MAX_FANOUT, so sorting freshly-random ids re-ordered the list and cut
        # a DIFFERENT subset every rebuild (MEASURED: kg_edges 4829 vs 4806 on identical input,
        # with the model caches disabled — i.e. not a caching artifact).
        # uuid5 over the raw_id is stable across runs, still globally unique (raw_id is unique
        # per signal_clean row), and needs no migration: signal_clean is dropped and rebuilt on
        # every run anyway, and everything referencing a signal_id is rebuilt with it.
        "sid": str(uuid.uuid5(_SIGNAL_NS, str(rec["raw_id"]))), "rid": rec["raw_id"],
        "i": rec.get("integration"), "s": rec.get("stream"),
        "nt": rec["_text"], "sf": json.dumps(rec.get("payload"), ensure_ascii=False, default=str),
        "t": now_iso(),
    }
    cols = ("signal_id=:sid, raw_id=:rid, integration=:i, stream=:s, "
            "normalized_text=:nt, structured_fields=:sf, revision=1, "
            "version_status='current', is_split=false, created_at=:t")
    ext = rec.get("external_id")
    if ext is not None:
        params["e"] = ext
        cols += ", external_id=:e"
    bw.add(f"INSERT INTO signal_clean SET {cols}", params)


def _load_survivor_seeds(scope_keys):
    """Existing 'clean' survivors' semantic vectors, grouped by (integration, stream) —
    only for the scopes present in the current batch. Feeds the incremental HNSW so a new
    record dedups against the whole prior corpus. Empty after a full rebuild (reset wiped
    signal_dedup_index.semantic_embedding), so it's a no-op there."""
    import numpy as np
    seed_by_scope = defaultdict(list)
    if not scope_keys:
        return seed_by_scope
    # PERF (2026-07-25): same fix as minhash_stage._load_survivor_sig_seeds — this pulled EVERY
    # stored 768-float embedding and filtered in Python. At 500k that is ~1.5 GB of JSON per
    # call, for a sync that may touch one scope. `integration`/`stream` are indexed; push the
    # filter down. The IN-pair over-approximates (cross product), so the exact scope test below
    # still runs. Sorted in Python so seed ORDER — which decides which survivor a later record
    # collapses onto — is deterministic regardless of DB row order.
    ints = sorted({k[0] for k in scope_keys if k[0] is not None})
    strs = sorted({k[1] for k in scope_keys if k[1] is not None})
    where, params = "semantic_embedding IS NOT NULL", {}
    if ints:
        where += " AND integration IN :ints"
        params["ints"] = ints
    if strs:
        where += " AND stream IN :strs"
        params["strs"] = strs
    _rows = arcade.query(
        "SELECT first_seen_raw_id, integration, stream, external_id, semantic_embedding "
        f"FROM signal_dedup_index WHERE {where}", params or None)
    for s in sorted(_rows, key=lambda r: str(r.get("first_seen_raw_id") or "")):
        sk = (s.get("integration"), s.get("stream"))
        if sk not in scope_keys:
            continue
        emb = vecio.decode(s.get("semantic_embedding"))   # dual-format (JSON or base64)
        if emb is None:
            continue
        seed_by_scope[sk].append({
            "key": s.get("first_seen_raw_id"),
            "vec": np.asarray(emb, dtype="float32"),
            "ext": (str(s.get("external_id")) if s.get("external_id") not in (None, "") else None),
        })
    return seed_by_scope


def _run_batch(dry_run=False, do_reset=False, limit=None, incremental=False):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.BATCH_ROWS)
    rows = arcade.query(
        "SELECT raw_id, integration, stream, external_id, payload FROM integration_raw "
        f"WHERE pipeline_status = '{STATUS_IN}' ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}"
    )

    for r in rows:
        r["_text"] = normalize.normalized_text(r.get("payload"))
        r["_has_text"] = _has_text(r["_text"])
        r["_vec"] = None

    text_rows = [r for r in rows if r["_has_text"]]
    if text_rows:
        vecs = embedder.embed([r["_text"] for r in text_rows])
        for r, v in zip(text_rows, vecs):
            r["_vec"] = v

    scopes = defaultdict(list)
    for idx, r in enumerate(rows):
        scopes[(r.get("integration"), r.get("stream"))].append((idx, r))

    # INCREMENTAL: seed each scope's HNSW with existing survivors so a streamed record
    # dedups against the whole prior corpus (fixes the batch-local gap). No-op in a full rebuild.
    seed_by_scope = _load_survivor_seeds(set(scopes.keys())) if incremental else {}

    stats = {
        "dry_run": dry_run, "reset": bool(do_reset), "incremental": bool(incremental),
        "scanned": len(rows), "scopes": len(scopes), "embedded": len(text_rows),
        "seeded_survivors": sum(len(v) for v in seed_by_scope.values()),
        "survivors": 0, "semantic_dups": 0, "no_text_passthrough": 0,
    }

    bw = arcade.BatchWriter() if not dry_run else None
    for scope_key, members in scopes.items():
        items = [{"key": r["raw_id"], "order": order, "vec": r["_vec"],
                  "ext": (str(r.get("external_id")) if r.get("external_id") not in (None, "") else None)}
                 for order, r in members]
        verdicts = _hnsw_dedup(items, config.SEMANTIC_THRESHOLD, seed=seed_by_scope.get(scope_key))
        by_id = {r["raw_id"]: r for _, r in members}

        for key, (verdict, dup_of) in verdicts.items():
            rec = by_id[key]
            if verdict == "dup":
                stats["semantic_dups"] += 1
                if not dry_run:
                    bw.add(
                        "UPDATE integration_raw SET pipeline_status = 'duplicate', "
                        "dedup_stage = :ds, duplicate_of_raw_id = :dof WHERE raw_id = :r",
                        {"ds": DEDUP_STAGE, "dof": dup_of, "r": key},
                    )
                continue
            # survivor
            stats["survivors"] += 1
            if rec["_vec"] is None:
                stats["no_text_passthrough"] += 1
            if not dry_run:
                if rec["_vec"] is not None:
                    bw.add(
                        "UPDATE signal_dedup_index SET semantic_embedding = :emb, updated_at = :t "
                        "WHERE first_seen_raw_id = :r",
                        {"emb": vecio.encode(rec["_vec"]),
                         "t": now_iso(), "r": key},
                    )
                _insert_signal_clean(bw, rec)
                bw.add("UPDATE integration_raw SET pipeline_status = :s WHERE raw_id = :r",
                       {"s": STATUS_CLEAN, "r": key})

    if not dry_run:
        bw.flush()
    return stats



# ── BATCH DRAIN (2026-07-25) — see brain/drain.py and the note in minhash_stage.run_stage.
# Batches after the first run incremental=True so the per-scope HNSW is pre-seeded with the
# vectors of already-committed survivors; without that a semantic near-dup landing in a later
# batch would survive instead of collapsing.
def run(dry_run=False, do_reset=False, limit=None, incremental=False):
    if dry_run:
        return _run_batch(dry_run=True, do_reset=do_reset, limit=limit, incremental=incremental)

    def _remaining():
        return arcade.count(f"SELECT count(*) as c FROM integration_raw "
                            f"WHERE pipeline_status = '{STATUS_IN}'")

    first = {"v": True}

    def _fetch(_b, is_first):
        # do_reset must force the first pass — see the note in stage2_embed.run.
        if is_first and do_reset:
            return [1]
        return [1] if _remaining() > 0 else []

    def _process(_rows, _f):
        st = _run_batch(dry_run=False, do_reset=(do_reset and first["v"]), limit=limit,
                        incremental=(incremental or not first["v"]))
        first["v"] = False
        return st

    return drain.drain(_fetch, _process, remaining=_remaining, batch_rows=1,
                       label="1.4_semantic")


def main():
    ap = argparse.ArgumentParser(description="Stage 1.4 · semantic dedup (EmbeddingGemma, θ=0.85, HNSW)")
    ap.add_argument("--dry-run", action="store_true", help="embed + classify without writing")
    ap.add_argument("--reset", action="store_true", help="remove Stage-1.4 output first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows scanned")
    ap.add_argument("--incremental", action="store_true", help="seed HNSW from existing survivors (stream mode)")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit,
                         incremental=args.incremental), indent=2, default=str))


if __name__ == "__main__":
    main()
