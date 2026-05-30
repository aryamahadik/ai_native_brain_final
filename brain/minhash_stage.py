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
from datasketch import MinHash, MinHashLSH

from . import normalize

NUM_PERM = 128
SHINGLE_K = 3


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


def make_item(key, order, text, preexisting_survivor=False):
    """Build the per-record item assign_near_dups expects."""
    sh = shingles(text)
    has_text = len(sh) >= 1
    return {
        "key": key,
        "order": order,
        "minhash": build_minhash(sh) if has_text else None,
        "has_text": has_text,
        "preexisting_survivor": preexisting_survivor,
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

    survivors = {}   # key -> (order, minhash)
    result = {}
    for it in sorted(items, key=lambda x: (x["order"], x["key"])):
        key = it["key"]

        if it.get("preexisting_survivor"):
            survivors[key] = (it["order"], it["minhash"])
            result[key] = ("keep", None)
            continue

        if not it["has_text"]:
            result[key] = ("survivor", None)
            survivors[key] = (it["order"], it["minhash"])
            continue

        best = None  # (order, key) of the earliest confirmed survivor match
        for cand in lsh.query(it["minhash"]):
            if cand == key or cand not in survivors:
                continue
            s_order, s_mh = survivors[cand]
            if s_mh is not None and it["minhash"].jaccard(s_mh) >= threshold:
                if best is None or s_order < best[0]:
                    best = (s_order, cand)

        if best is not None:
            result[key] = ("dup", best[1])
        else:
            result[key] = ("survivor", None)
            survivors[key] = (it["order"], it["minhash"])

    return result
