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

from . import arcade, config, drain, normalize

NUM_PERM = 128
SHINGLE_K = 3

# ── SHARED PERMUTATION ARRAY (perf, 2026-07-25) ──────────────────────────────────────────
# `MinHash(num_perm=128)` REGENERATES a (2, 128) random permutation array on every call — and
# this module built one per record, twice (§1.2 and §1.3), plus one per seeded survivor.
# MEASURED (min-of-300, this box):
#     MinHash(num_perm=128)                          277.2 us
#     MinHash(num_perm=128, permutations=_PERM)        1.1 us   = 252x
#     MinHash(num_perm=128, hashvalues=hv)           278.8 us
#     MinHash(..., hashvalues=hv, permutations=_PERM)  0.5 us   = 558x
# The permutations are seeded deterministically from num_perm, so a shared array produces
# BYTE-IDENTICAL signatures — verified with np.array_equal against the old path (see
# tools/verify_minhash_equivalence.py). Marked read-only so a future caller cannot silently
# corrupt every signature in the process; datasketch only reads it.
_PERM = MinHash(num_perm=NUM_PERM).permutations
try:
    _PERM.flags.writeable = False
except Exception:      # pragma: no cover — tuple/immutable in a future datasketch
    pass


def _mh(hashvalues=None):
    """A MinHash sharing the process-wide permutation array (see _PERM)."""
    if hashvalues is None:
        return MinHash(num_perm=NUM_PERM, permutations=_PERM)
    return MinHash(num_perm=NUM_PERM, hashvalues=hashvalues, permutations=_PERM)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def shingles(text):
    """Set of word 3-shingles; empty when there are fewer than 3 tokens."""
    toks = normalize.tokens(text)
    if len(toks) < SHINGLE_K:
        return set()
    return {" ".join(toks[i:i + SHINGLE_K]) for i in range(len(toks) - SHINGLE_K + 1)}


def build_minhash(shingle_set):
    # update_batch does the same hashing in one vectorized pass instead of a Python loop:
    # MEASURED 456.0 us -> 123.3 us (3.7x) over 200 shingles, output byte-identical.
    m = _mh()
    if shingle_set:
        m.update_batch([s.encode("utf-8") for s in shingle_set])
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
    # PERF (2026-07-25): this used to SELECT the whole table (every stored 128-int signature)
    # and discard non-matching scopes in Python — at 500k that is gigabytes transferred to keep
    # one integration's slice. `integration` and `stream` ARE indexed on signal_dedup_index, so
    # push the filter into SQL. The IN-pair is an over-approximation (it admits cross products
    # of the two lists), so the exact `sk not in scope_keys` test below is still required.
    # The ORDER BY moved to Python: seed ORDER decides WHICH survivor a later row collapses
    # onto, so it must be deterministic — sorting here guarantees that independently of
    # whatever order the DB returns.
    ints = sorted({k[0] for k in scope_keys if k[0] is not None})
    strs = sorted({k[1] for k in scope_keys if k[1] is not None})
    where, params = f"{sig_column} IS NOT NULL", {}
    if ints:
        where += " AND integration IN :ints"
        params["ints"] = ints
    if strs:
        where += " AND stream IN :strs"
        params["strs"] = strs
    rows = arcade.query(
        f"SELECT first_seen_raw_id, integration, stream, external_id, {sig_column} "
        f"FROM signal_dedup_index WHERE {where}", params or None)
    rows = sorted(rows, key=lambda r: str(r.get("first_seen_raw_id") or ""))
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
        mh = _mh(hashvalues=np.array(sig, dtype=np.uint64))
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


# ── REMOVED: _load_reuse_sigs (2026-07-25) ───────────────────────────────────────────────
# Stage 1.3 used to bulk-load Stage 1.2's persisted signatures to avoid re-shingling. That
# optimization's whole premise was that rebuilding a MinHash is expensive — and it WAS, at
# ~278 us a pop, entirely because of the regenerated permutation array. With _PERM shared,
# `_mh(hashvalues=...)` costs 0.5 us and a full re-shingle+hash costs ~123 us, so recomputing
# all 6,885 signatures is under a second.
# Meanwhile the loader itself was measured at 39.34 s to save ~1.5 s: it issued chunked
# `WHERE first_seen_raw_id IN :ids` queries (500 ids at a time) against what was then an
# UNINDEXED column — O(n/500) full table scans, i.e. O(n^2).
# It is deleted rather than merely re-pointed, for a second reason: it was the only IN-list
# query shape against first_seen_raw_id, and IN + index is precisely the combination that
# produced wrong counts in the CLAUDE.md §0h incident. Removing it keeps the new index's
# exposure to `= :param` equality only.
def _run_stage_batch(threshold, status_in, status_out, dedup_stage, sig_column,
                     dry_run=False, do_reset=False, limit=None, incremental=False,
                     reuse_sig_column=None):   # reuse_sig_column: accepted+ignored
    """Run one MinHash near-dup stage.

    Reads integration_raw rows at `status_in` (to process) plus `status_out`
    (already-committed survivors, pre-seeded for crash-safe resume). Dedup is
    scoped per (integration, stream) — near-dups are NEVER collapsed across
    integrations, so the same problem surfacing in multiple sources stays as
    separate signals for the read-path to correlate.

    Survivors advance to `status_out` and get their signature stored in
    `sig_column`; near-dups become 'duplicate' (dedup_stage, duplicate_of_raw_id).

    `reuse_sig_column` is accepted for call-site compatibility and IGNORED — signatures are
    now recomputed directly (see the REMOVED note above; it is faster than fetching them).
    """
    if do_reset and not dry_run:
        _reset(status_in, status_out, dedup_stage, sig_column)

    cap = int(limit or config.BATCH_ROWS)
    # BATCHING NOTE (2026-07-25): the `OR pipeline_status = :so` arm pulls already-committed
    # survivors in so they can act as collapse targets (crash-safe resume). Under the drain
    # loop that arm is what would make each batch re-read every prior survivor's full payload —
    # O(n^2) transfer. When `incremental` is set (every batch after the first) the survivors
    # arrive far more cheaply as PERSISTED SIGNATURES via _load_survivor_sig_seeds, so we then
    # fetch ONLY the unprocessed rows. Same collapse targets, a fraction of the bytes.
    if incremental:
        rows = arcade.query(
            "SELECT raw_id, integration, stream, external_id, payload, pipeline_status "
            "FROM integration_raw WHERE pipeline_status = :si "
            f"ORDER BY fetched_at ASC, raw_id ASC LIMIT {cap}",
            {"si": status_in},
        )
    else:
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

    stats = {
        "dry_run": dry_run, "reset": bool(do_reset), "threshold": threshold,
        "scanned": len(rows), "scopes": len(scopes), "survivors": 0,
        "near_dups": 0, "no_text_passthrough": 0, "kept_existing": 0,
        "seeded_survivors": sum(len(v) for v in seed_by_scope.values()),
    }

    bw = arcade.BatchWriter() if not dry_run else None
    for scope_key, members in scopes.items():
        items = list(seed_by_scope.get(scope_key, []))
        for order, r in members:
            rid = r["raw_id"]
            pre = (r.get("pipeline_status") == status_out)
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


# ── BATCH DRAIN (2026-07-25) ──────────────────────────────────────────────────────────────
# The body above used to run ONCE with LIMIT SAMPLE_CAP (20,000), so a corpus larger than that
# was silently deduped in part and reported as complete. It is now the per-BATCH unit.
#
# CORRECTNESS — the part that actually matters here: splitting dedup into batches is only safe
# if a near-dup in batch 2 can still collapse onto its survivor from batch 1. That is exactly
# what `incremental=True` does — _load_survivor_sig_seeds pre-seeds each scope's LSH with the
# PERSISTED signatures of already-committed survivors. So every batch after the first is forced
# incremental regardless of what the caller asked for. Verified by tools/verify_drain_equivalence.py:
# a batched run must produce the SAME survivor/duplicate verdicts as a single-batch run.
def run_stage(threshold, status_in, status_out, dedup_stage, sig_column,
              dry_run=False, do_reset=False, limit=None, incremental=False,
              reuse_sig_column=None):
    if dry_run:
        return _run_stage_batch(threshold, status_in, status_out, dedup_stage, sig_column,
                                dry_run=True, do_reset=do_reset, limit=limit,
                                incremental=incremental)

    def _remaining():
        return arcade.count("SELECT count(*) as c FROM integration_raw WHERE pipeline_status = :si",
                            {"si": status_in})

    first = {"v": True}

    def _fetch(_batch, is_first):
        # do_reset must force the first pass — otherwise the reset inside _run_stage_batch
        # never runs when the watermark is already empty.
        if is_first and do_reset:
            return [1]
        return [1] if _remaining() > 0 else []

    def _process(_rows, _is_first):
        st = _run_stage_batch(
            threshold, status_in, status_out, dedup_stage, sig_column,
            dry_run=False, do_reset=(do_reset and first["v"]), limit=limit,
            # after the first batch, prior survivors MUST seed the LSH (see note above)
            incremental=(incremental or not first["v"]))
        first["v"] = False
        return st

    return drain.drain(_fetch, _process, remaining=_remaining, batch_rows=1,
                       label=f"minhash[{dedup_stage}]")
