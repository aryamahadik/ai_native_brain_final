"""Shared MinHash near-dup core for Stage 1.2 (tight, θ=0.90) and Stage 1.3
(loose, θ=0.70). Both stages share this module per the spec.

Pipeline: normalized text -> word 3-shingles -> 128-perm MinHash -> LSH at the
stage threshold.

The "2-pass" fix (eliminates within-batch leakage): every signature is inserted
into the LSH BEFORE any querying, so two near-dups in the same batch can't slip
past each other depending on processing order. Pass 2 then collapses each record
onto the EARLIEST surviving near-neighbor, and confirms the match with an exact
MinHash similarity check (the LSH only proposes candidates). Collapsing only
against confirmed survivors (not against other dups) keeps it deterministic and
avoids transitive over-merging.

Records with too little text to form a shingle are passed through as survivors —
structured records are deduped by content-hash at Stage 1.1, not here.
"""
import json
from collections import defaultdict
from datetime import datetime, timezone

from datasketch import MinHash, MinHashLSH

from . import arcade, config, normalize

NUM_PERM = 128
SHINGLE_K = 3


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def shingles(text):
    """Set of word 3-shingles; empty when there are fewer than 3 tokens."""
    toks = normalize.tokens(text)
    if len(toks) < SHINGLE_K:
        return set()
    return {" ".join(toks[i:i + SHINGLE_K]) for i in range(len(toks) - SHINGLE_K + 1)}


def build_minhash(shingle_set):
    m = MinHash(num_perm=NUM_PERM)
    for s in shingle_set:
        m.update(s.encode("utf-8"))
    return m


def sig_to_list(m):
    return [int(x) for x in m.hashvalues]


def make_item(key, order, text, preexisting_survivor=False, external_id=None):
    """Build the per-record item assign_near_dups expects."""
    sh = shingles(text)
    has_text = len(sh) >= 1
    return {
        "key": key,
        "order": order,
        "minhash": build_minhash(sh) if has_text else None,
        "has_text": has_text,
        "preexisting_survivor": preexisting_survivor,
        "ext": str(external_id) if external_id not in (None, "") else None,
    }


def assign_near_dups(items, threshold):
    """Assign every item in ONE scope to survivor / dup / keep.

    items: dicts from make_item (each key unique within the scope).
    Returns {key: (verdict, dup_of_key_or_None)} where verdict is
    'survivor' | 'dup' | 'keep' ('keep' = an already-committed survivor)."""
    lsh = MinHashLSH(threshold=threshold, num_perm=NUM_PERM)
    for it in items:
        if it["has_text"]:
            lsh.insert(it["key"], it["minhash"])

    guard = config.DEDUP_EXTERNAL_ID_IDENTITY
    survivors = {}   # key -> (order, minhash, ext)
    result = {}
    for it in sorted(items, key=lambda x: (x["order"], x["key"])):
        key = it["key"]

        if it.get("preexisting_survivor"):
            survivors[key] = (it["order"], it["minhash"], it.get("ext"))
            result[key] = ("keep", None)
            continue

        if not it["has_text"]:
            result[key] = ("survivor", None)
            survivors[key] = (it["order"], it["minhash"], it.get("ext"))
            continue

        best = None  # (order, key) of the earliest confirmed survivor match
        for cand in lsh.query(it["minhash"]):
            if cand == key or cand not in survivors:
                continue
            s_order, s_mh, s_ext = survivors[cand]
            # external_id is identity: never collapse two DISTINCT non-empty external_ids
            if guard and it.get("ext") and s_ext and it["ext"] != s_ext:
                continue
            if s_mh is not None and it["minhash"].jaccard(s_mh) >= threshold:
                if best is None or s_order < best[0]:
                    best = (s_order, cand)

        if best is not None:
            result[key] = ("dup", best[1])
        else:
            result[key] = ("survivor", None)
            survivors[key] = (it["order"], it["minhash"], it.get("ext"))

    return result


def _load_survivor_sig_seeds(sig_column, scope_keys, seen_raw_ids):
    """Incremental mode: committed survivors' PERSISTED MinHash signatures, grouped by
    (integration, stream), only for the batch's scopes. A final survivor is 'clean' (past
    status_out) so it's absent from the normal seed set (status_in OR status_out); loading
    its stored signature lets a streamed near-dup collapse onto it instead of surviving as
    a duplicate. Reconstructs the MinHash from the stored hashvalues (no re-shingling). Rows
    already in the batch are excluded (dedup). No-op after a full rebuild (sig column wiped)."""
    import numpy as np
    seeds = defaultdict(list)
    if not scope_keys:
        return seeds
    rows = arcade.query(
        f"SELECT first_seen_raw_id, integration, stream, external_id, {sig_column} "
        f"FROM signal_dedup_index WHERE {sig_column} IS NOT NULL ORDER BY first_seen_raw_id ASC"
    )
    i = 0
    for s in rows:
        sk = (s.get("integration"), s.get("stream"))
        if sk not in scope_keys:
            continue
        rid = s.get("first_seen_raw_id")
        if rid in seen_raw_ids:
            continue
        sig = s.get(sig_column)
        if isinstance(sig, str):
            try:
                sig = json.loads(sig)
            except Exception:
                sig = None
        if not sig:
            continue
        i += 1
        mh = MinHash(num_perm=NUM_PERM, hashvalues=np.array(sig, dtype=np.uint64))
        seeds[sk].append({
            "key": rid, "order": -i, "minhash": mh, "has_text": True,
            "preexisting_survivor": True,
            "ext": (str(s.get("external_id")) if s.get("external_id") not in (None, "") else None),
        })
    return seeds


# ── shared stage orchestration (used by Stage 1.2 tight + Stage 1.3 loose) ─────
def _reset(status_in, status_out, dedup_stage, sig_column):
    """Revert this stage's output back to status_in (payloads untouched)."""
    arcade.command("UPDATE integration_raw SET pipeline_status = :si WHERE pipeline_status = :so",
                   {"si": status_in, "so": status_out})
    arcade.command("UPDATE integration_raw SET pipeline_status = :si WHERE dedup_stage = :ds",
                   {"si": status_in, "ds": dedup_stage})
    arcade.command("UPDATE integration_raw REMOVE dedup_stage, duplicate_of_raw_id WHERE dedup_stage = :ds",
                   {"ds": dedup_stage})
    # sig_column is an internal constant, never user input -> safe to inline
    arcade.command(f"UPDATE signal_dedup_index REMOVE {sig_column}")


def _load_reuse_sigs(reuse_sig_column, raw_ids):
    """PERF (2026-07-24): bulk-load a PRIOR stage's persisted 128-perm signatures for `raw_ids`.

    Stage 1.3 (loose) reads exactly Stage 1.2's (tight) survivors and would otherwise re-shingle +
    re-hash every one from scratch — but the MinHash signature is a function of ONLY the 3-word
    shingles + NUM_PERM, and BOTH stages use the identical shingles and NUM_PERM (only the LSH
    query threshold differs). integration_raw payloads are immutable and normalize is deterministic,
    so the tight signature Stage 1.2 already stored IS bit-for-bit the signature Stage 1.3 would
    recompute. Reconstructing it from the stored hashvalues (no shingling, no 128-perm hashing —
    the stage's dominant cost) is therefore an exact reuse, not an approximation. Any row missing a
    stored signature (no-text passthroughs never persist one) falls back to a fresh make_item."""
    import numpy as np
    sigs = {}
    for i in range(0, len(raw_ids), 500):
        chunk = raw_ids[i:i + 500]
        rows = arcade.query(
            f"SELECT first_seen_raw_id, {reuse_sig_column} FROM signal_dedup_index "
            f"WHERE first_seen_raw_id IN :ids AND {reuse_sig_column} IS NOT NULL",
            {"ids": chunk},
        )
        for s in rows:
            sig = s.get(reuse_sig_column)
            if isinstance(sig, str):
                try:
                    sig = json.loads(sig)
                except Exception:
                    sig = None
            if sig:
                sigs[s.get("first_seen_raw_id")] = MinHash(
                    num_perm=NUM_PERM, hashvalues=np.array(sig, dtype=np.uint64))
    return sigs


def run_stage(threshold, status_in, status_out, dedup_stage, sig_column,
              dry_run=False, do_reset=False, limit=None, incremental=False,
              reuse_sig_column=None):
    """Run one MinHash near-dup stage.

    Reads integration_raw rows at `status_in` (to process) plus `status_out`
    (already-committed survivors, pre-seeded for crash-safe resume). Dedup is
    scoped per (integration, stream) — near-dups are NEVER collapsed across
    integrations, so the same problem surfacing in multiple sources stays as
    separate signals for the read-path to correlate.

    Survivors advance to `status_out` and get their signature stored in
    `sig_column`; near-dups become 'duplicate' (dedup_stage, duplicate_of_raw_id).

    `reuse_sig_column` (Stage 1.3): reuse a prior stage's persisted signatures
    instead of recomputing them from scratch — see `_load_reuse_sigs`.
    """
    if do_reset and not dry_run:
        _reset(status_in, status_out, dedup_stage, sig_column)

    cap = int(limit or config.SAMPLE_CAP)
    rows = arcade.query(
        "SELECT raw_id, integration, stream, external_id, payload, pipeline_status FROM integration_raw "
        "WHERE pipeline_status = :si OR pipeline_status = :so "
        f"ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}",
        {"si": status_in, "so": status_out},
    )

    scopes = defaultdict(list)
    for idx, r in enumerate(rows):
        scopes[(r.get("integration"), r.get("stream"))].append((idx, r))

    # INCREMENTAL: seed each scope with committed ('clean') survivors' persisted signatures
    # so a streamed near-dup collapses onto the prior corpus, not just its own batch. No-op
    # in a full rebuild (sig column wiped by reset → empty seeds).
    seed_by_scope = {}
    if incremental:
        seen = {r.get("raw_id") for r in rows}
        seed_by_scope = _load_survivor_sig_seeds(sig_column, set(scopes.keys()), seen)

    # PERF: reuse the prior stage's persisted signatures for this batch's rows (see _load_reuse_sigs).
    reuse_sigs = {}
    if reuse_sig_column:
        reuse_sigs = _load_reuse_sigs(reuse_sig_column, [r["raw_id"] for r in rows])

    stats = {
        "dry_run": dry_run, "reset": bool(do_reset), "threshold": threshold,
        "scanned": len(rows), "scopes": len(scopes), "survivors": 0,
        "near_dups": 0, "no_text_passthrough": 0, "kept_existing": 0,
        "seeded_survivors": sum(len(v) for v in seed_by_scope.values()),
        "reused_sigs": len(reuse_sigs),
    }

    bw = arcade.BatchWriter() if not dry_run else None
    for scope_key, members in scopes.items():
        items = list(seed_by_scope.get(scope_key, []))
        for order, r in members:
            rid = r["raw_id"]
            pre = (r.get("pipeline_status") == status_out)
            mh = reuse_sigs.get(rid)
            if mh is not None:
                # exact reuse of the prior stage's signature (text-bearing survivor)
                items.append({
                    "key": rid, "order": order, "minhash": mh, "has_text": True,
                    "preexisting_survivor": pre,
                    "ext": (str(r.get("external_id")) if r.get("external_id") not in (None, "") else None),
                })
            else:
                text = normalize.normalized_text(r.get("payload"))
                items.append(make_item(rid, order, text, preexisting_survivor=pre,
                                       external_id=r.get("external_id")))

        verdicts = assign_near_dups(items, threshold)

        for it in items:
            verdict, dup_of = verdicts[it["key"]]
            raw_id = it["key"]
            if verdict == "keep":
                stats["kept_existing"] += 1
                continue
            if verdict == "dup":
                stats["near_dups"] += 1
                if not dry_run:
                    bw.add(
                        "UPDATE integration_raw SET pipeline_status = 'duplicate', "
                        "dedup_stage = :ds, duplicate_of_raw_id = :dof WHERE raw_id = :r",
                        {"ds": dedup_stage, "dof": dup_of, "r": raw_id},
                    )
                continue
            # survivor
            stats["survivors"] += 1
            if not it["has_text"]:
                stats["no_text_passthrough"] += 1
            if not dry_run:
                bw.add("UPDATE integration_raw SET pipeline_status = :s WHERE raw_id = :r",
                       {"s": status_out, "r": raw_id})
                if it["minhash"] is not None:
                    bw.add(
                        f"UPDATE signal_dedup_index SET {sig_column} = :sig, updated_at = :t "
                        "WHERE first_seen_raw_id = :r",
                        {"sig": json.dumps(sig_to_list(it["minhash"])), "t": now_iso(), "r": raw_id},
                    )

    if not dry_run:
        bw.flush()
    return stats
