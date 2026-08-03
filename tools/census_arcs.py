"""E8 — WHAT IS ACTUALLY IN THE ARC BUDGET? An exact type census from the cached adjacency.

THE QUESTION. The demotion lever (E3) removed 37.6% of arcs and cost no measurable recall. The
next candidate on the list was "drop the WEAK, rank-not-assert types" — `SIMILAR_TO` and
`TEMPORAL_NEAR`, which §5 of the design spec explicitly labels as edges that RANK rather than
ASSERT. Before running that ablation, the arcs have to be identified.

⚠️ THE TRAP THIS FILE EXISTS TO CLOSE. `adj.npz` stores `EDGE_TRUST[type] x confidence`, summed
over parallel arcs — but there are **TWO different EDGE_TRUST tables in this repo** and the
adjacency was built with the one that is NOT in `brain/config.py`:

    brain/config.py                   REFERENCES 1.0  SHARED_ENTITY .9  REL_ .8  MENTIONS .7
                                      SIMILAR_TO .5   TEMPORAL_NEAR .4  HAS_TOPIC .3
                                      ENTITY_TOPIC .3 SUBTOPIC_OF .2    TOPIC_AFFINITY .08

    brain/read/agentic/kgstore.py     REFERENCES 1.0  SHARED_ENTITY .9  MENTIONS .8  REL_ .7
      <- THIS ONE built adj.npz       HAS_TOPIC .55   ENTITY_TOPIC .5   SUBTOPIC_OF .5
      (kgstore.ensure_adjacency)      TOPIC_AFFINITY .35  SIMILAR_TO .4  TEMPORAL_NEAR .3

Inverting with the config table reads weight 0.50 as `SIMILAR_TO` — **11,474 arcs, 10.0% of the
graph, would have been labelled droppable weak edges when they are actually `ENTITY_TOPIC` and
`SUBTOPIC_OF`.** A weight-only inversion cannot catch that. This file therefore identifies every
arc by NODE-TYPE PAIR FIRST (from meta.json) and uses the weight only to separate the types that
can legally occupy the same pair, which makes the identification structural rather than arithmetic.

WHAT IT MEASURES
  1. an exact per-type arc census, with the residual named rather than absorbed
  2. the WEAK-tier fraction (the arcs the proposed cut would take)
  3. whether `SHARED_ENTITY` is RECOVERABLE as a 2-hop signal->entity->signal through `MENTIONS`
     — the codebase already asserts it is (`stage3_kg.py`: "the remaining same-entity signals
     still co-connect through the shared entity node (MENTIONS)"), which makes it the only large
     block of provably redundant arcs left after demotion
  4. what each candidate cut is worth in GB at 2e9, on tools/budget.py's own measured slopes

    python3 -m tools.census_arcs
"""
from __future__ import annotations

import json
import math
import os
import sys
from collections import Counter, defaultdict

import numpy as np

CACHE = os.path.expanduser("~/.cache/atmos_kg")
GB = 1024 ** 3

# The table that BUILT adj.npz. Read from the module rather than copied, so a change there can
# never silently invalidate this census.
from brain.read.agentic.kgstore import EDGE_TRUST as KG_TRUST, _DEFAULT_TRUST  # noqa: E402

# Which edge types can legally join a given (node_type, node_type) pair. Sources, all in-repo:
#   stage3_kg.py       MENTIONS signal->entity · SHARED_ENTITY signal<->signal · REL_* on the
#                      resolved triple endpoints · HAS_TOPIC/ENTITY_TOPIC/SUBTOPIC_OF from §4
#   stage3b_edges.py   TEMPORAL_NEAR / REFERENCES / SIMILAR_TO — all signal<->signal
#   stage4_topics.py   TOPIC_AFFINITY node->topic
LEGAL = {
    ("signal", "signal"):  ["SHARED_ENTITY", "REFERENCES", "SIMILAR_TO", "TEMPORAL_NEAR"],
    ("entity", "signal"):  ["MENTIONS", "REL_"],
    ("entity", "entity"):  ["REL_"],
    ("signal", "topic"):   ["HAS_TOPIC", "TOPIC_AFFINITY"],
    ("entity", "topic"):   ["ENTITY_TOPIC", "TOPIC_AFFINITY"],
    ("topic", "topic"):    ["SUBTOPIC_OF", "TOPIC_AFFINITY"],
    ("topic", "umbrella"): ["SUBTOPIC_OF", "TOPIC_AFFINITY"],
    ("signal", "umbrella"): ["HAS_TOPIC", "TOPIC_AFFINITY"],
    ("entity", "umbrella"): ["ENTITY_TOPIC", "TOPIC_AFFINITY"],
    ("umbrella", "umbrella"): ["SUBTOPIC_OF"],
}
WEAK = {"SIMILAR_TO", "TEMPORAL_NEAR"}          # §5 "rank, do not assert"
HARD = {"REFERENCES", "SHARED_ENTITY", "MENTIONS", "REL_"}
NAV = {"HAS_TOPIC", "ENTITY_TOPIC", "SUBTOPIC_OF", "TOPIC_AFFINITY"}


def trust(t):
    return _DEFAULT_TRUST if t == "REL_" else KG_TRUST[t]


def load(db="atmos_kg"):
    import scipy.sparse as sp
    d = os.path.join(CACHE, "ann", db)
    A = sp.load_npz(os.path.join(d, "adj.npz")).tocsr()
    adj_ids = json.load(open(os.path.join(d, "adj.json")))["ids"]
    meta = json.load(open(os.path.join(d, "meta.json")))
    tmap = dict(zip(meta["ids"], meta["types"]))
    ts = np.array([tmap.get(n, "?") for n in adj_ids])
    return A, adj_ids, ts


def classify(A, ts):
    """Attribute every CSR entry to a set of edge types.

    An entry's weight is a SUM over parallel edges, so the honest output per arc is the set of
    types that can account for it, not a single label. Three verdicts:

      exact    the weight equals one legal trust value at confidence 1.0        -> that type
      single   the weight lies in (0.1*t, t] for exactly ONE legal type         -> that type
      multi    the weight exceeds every legal single-edge maximum               -> a sum; the
               dominant type is reported and the arc is flagged as compound
    """
    src = np.repeat(np.arange(A.shape[0]), np.diff(A.indptr))
    dst = A.indices
    w = np.round(A.data.astype("float64"), 6)
    label = np.empty(len(w), dtype=object)
    verdict = np.empty(len(w), dtype=object)
    for i in range(len(w)):
        key = tuple(sorted((ts[src[i]], ts[dst[i]])))
        legal = LEGAL.get(key)
        if legal is None:
            label[i], verdict[i] = "?", "unknown-pair"
            continue
        x = w[i]
        exact = [t for t in legal if abs(x - trust(t)) < 1e-9]
        if len(exact) >= 1:
            # SUBTOPIC_OF and ENTITY_TOPIC share trust 0.5; the pair type separates them, and if
            # two survive on one pair they are reported jointly rather than guessed between.
            label[i], verdict[i] = "+".join(exact), "exact"
            continue
        # a single edge of type t at confidence c gives w = t*c with c clamped to [0.1, 1.0]
        fits = [t for t in legal if 0.1 * trust(t) - 1e-9 <= x <= trust(t) + 1e-9]
        if len(fits) == 1:
            label[i], verdict[i] = fits[0], "single"
        elif fits:
            label[i], verdict[i] = "+".join(fits), "ambiguous"
        else:
            hi = max(trust(t) for t in legal)
            label[i] = "+".join(legal) if x > hi else "?"
            verdict[i] = "compound" if x > hi else "unexplained"
    return src, dst, w, label, verdict


def main():
    A, adj_ids, ts = load()
    n, m = A.shape[0], A.nnz
    print(f"CACHED ADJACENCY  {n:,} nodes / {m:,} arcs  ({m/n:.2f} stored arcs per node)")
    print(f"node types: " + "  ".join(f"{k} {v:,}" for k, v in Counter(ts).most_common()))
    print(f"\ntrust table in force (brain/read/agentic/kgstore.py): "
          + "  ".join(f"{k} {v}" for k, v in KG_TRUST.items()) + f"  REL_* {_DEFAULT_TRUST}")

    src, dst, w, label, verdict = classify(A, ts)

    print(f"\n{'='*78}\n(a) ARC CENSUS BY EDGE TYPE\n{'='*78}")
    print(f"  {'attributed type(s)':<34}{'arcs':>10}{'share':>9}   tier")
    tot = Counter()
    for lab, c in Counter(label).most_common():
        parts = set(lab.replace("REL_", "REL_").split("+"))
        tier = ("WEAK" if parts & WEAK else
                "hard" if parts <= HARD else
                "navigational" if parts <= NAV else "mixed")
        print(f"  {lab:<34}{c:>10,}{100*c/m:>8.2f}%   {tier}")
        tot[tier] += c
    print(f"\n  {'verdict':<34}" + "".join(f"{k}={v:,}  " for k, v in Counter(verdict).most_common()))
    print(f"\n  {'TIER TOTALS':<34}")
    for k in ("hard", "navigational", "WEAK", "mixed"):
        print(f"    {k:<32}{tot.get(k,0):>10,}{100*tot.get(k,0)/m:>8.2f}%")

    # ── the weak-tier upper bound ────────────────────────────────────────────
    # SIMILAR_TO / TEMPORAL_NEAR / REFERENCES are signal<->signal ONLY (stage3b_edges.py builds
    # exactly those three and all three are signal-to-signal). So an ABSOLUTE upper bound on the
    # weak-tier arc count is the number of signal|signal arcs whose weight is even COMPATIBLE
    # with containing one, i.e. anything other than the exact SHARED_ENTITY value.
    ss = np.array([tuple(sorted((ts[a], ts[b]))) == ("signal", "signal")
                   for a, b in zip(src, dst)])
    se_exact = ss & (np.abs(w - trust("SHARED_ENTITY")) < 1e-9)
    print(f"\n  signal|signal arcs                     {int(ss.sum()):>10,}")
    print(f"    exactly SHARED_ENTITY (0.9, conf 1.0){int(se_exact.sum()):>10,}"
          f"   <- stage3_kg.py writes confidence 1.0 literally")
    print(f"    anything else (weak-COMPATIBLE)      {int((ss & ~se_exact).sum()):>10,}"
          f"   <- HARD UPPER BOUND on SIMILAR_TO+TEMPORAL_NEAR+REFERENCES")

    # ── (c) SHARED_ENTITY 2-hop recoverability ───────────────────────────────
    print(f"\n{'='*78}\n(c) IS SHARED_ENTITY REDUNDANT? 2-hop signal->entity->signal via MENTIONS"
          f"\n{'='*78}")
    ent_of = defaultdict(set)                       # signal idx -> set(entity idx)
    for a, b in zip(src, dst):
        if ts[a] == "signal" and ts[b] == "entity":
            ent_of[a].add(b)
    se_pairs = [(a, b) for a, b in zip(src, dst)
                if ts[a] == "signal" and ts[b] == "signal"]
    covered, shares, uncovered_deg = 0, [], []
    ent_fanout = Counter()
    for a, b in zip(src, dst):
        if ts[a] == "signal" and ts[b] == "entity":
            ent_fanout[b] += 1
    for a, b in se_pairs:
        common = ent_of.get(a, set()) & ent_of.get(b, set())
        if common:
            covered += 1
            shares.append(min(ent_fanout[e] for e in common))
        else:
            uncovered_deg.append(len(ent_of.get(a, ())) + len(ent_of.get(b, ())))
    print(f"  SHARED_ENTITY arcs                       {len(se_pairs):>10,}")
    print(f"  recoverable as a 2-hop through MENTIONS  {covered:>10,}   {100*covered/max(len(se_pairs),1):.2f}%")
    print(f"  NOT recoverable (no common entity)       {len(se_pairs)-covered:>10,}   "
          f"{100*(len(se_pairs)-covered)/max(len(se_pairs),1):.2f}%")
    if shares:
        s = np.array(shares)
        print(f"  cost of the detour — fan-out of the cheapest shared entity:")
        print(f"    median {np.median(s):.0f}   p90 {np.percentile(s,90):.0f}   "
              f"p99 {np.percentile(s,99):.0f}   max {s.max()}")
        print(f"    (a 2-hop must scan that entity's whole adjacency to re-derive one neighbour)")

    # ── (c) GB accounting ────────────────────────────────────────────────────
    print(f"\n{'='*78}\n(c) WHAT EACH CUT IS WORTH AT 2e9\n{'='*78}")
    topic = np.array([ts[a] in ("topic", "umbrella") or ts[b] in ("topic", "umbrella")
                      for a, b in zip(src, dst)])
    base = int((~topic).sum())
    print(f"  post-demotion arc budget: {base:,} arcs / {n:,} nodes = {base/n:.3f} arcs/node\n")
    cuts = [
        ("nothing (post-demotion baseline)", np.zeros(m, dtype=bool)),
        ("weak types (SIMILAR_TO+TEMPORAL_NEAR)", ss & ~se_exact),
        ("SHARED_ENTITY (all)", ss & se_exact),
        ("SHARED_ENTITY (2-hop-recoverable only)", _recoverable_mask(src, dst, ts, ent_of)),
        ("REL_ entity<->entity", np.array([ts[a] == "entity" and ts[b] == "entity"
                                           for a, b in zip(src, dst)])),
    ]
    print(f"  {'cut':<42}{'arcs cut':>10}{'deg':>7}{'bits/arc':>10}{'stream':>9}{'total':>9}")
    for name, cm in cuts:
        cut = int((cm & ~topic).sum())
        deg = (base - cut) / n
        gb, bpa = gb_at_2e9(max(deg, 0.02))
        print(f"  {name:<42}{cut:>10,}{deg:>7.3f}{bpa:>10.2f}"
              f"{(2e9*deg*bpa/8)/GB:>8.1f}G{gb:>8.1f}G"
              + ("  FITS" if gb <= 13 else ""))
    print(f"\n  budget model: tools/budget.py path-A slopes — bits/arc {BPA_AT_333} at degree 3.33,")
    print(f"  {DEG_SLOPE} per doubling of degree; fixed {FIXED_GB} GB of Elias-Fano + MPH + centroids.")
    return 0


def _recoverable_mask(src, dst, ts, ent_of):
    out = np.zeros(len(src), dtype=bool)
    for i, (a, b) in enumerate(zip(src, dst)):
        if ts[a] == "signal" and ts[b] == "signal" and (ent_of.get(a, set()) & ent_of.get(b, set())):
            out[i] = True
    return out


BPA_AT_333, DEG_SLOPE, FIXED_GB = 26.6, -1.38, 3.85


def gb_at_2e9(degree):
    bpa = BPA_AT_333 - DEG_SLOPE * math.log2(degree / 3.33)
    return (2e9 * degree * bpa / 8) / GB + FIXED_GB, bpa


if __name__ == "__main__":
    sys.exit(main())
