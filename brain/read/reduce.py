"""R5-reduce — the deterministic funnel (NO LLM). This is what prevents the
"final AI hallucinates from 2000 nodes" failure: the final reasoner never sees the
pile. Thousands of judgments collapse to ~12 grounded facts by ARITHMETIC.

The gate is two filters, each from the model that's reliable at it (BOTH must pass):
  • ml_score ≥ floor      — a reproducible confidence threshold from the DETERMINISTIC
                            scorer (same node → same number).
  • consensus ≥ 2/3       — an agreement COUNT over the 3 LLM jurors (relevant AND
                            grounded), so one noisy juror can't push a junk node through.
  • span_grounded         — the survivor carries a real verbatim quote (its receipt).

Then: dedup overlapping evidence (the same finding said four times → one fact), tally
the hypothesis votes (Σ confirm − Σ refute), and aggregate the next-hop hints for the
consensus frontier. Output = a handful of distinct grounded facts + a hypothesis
scoreboard.
"""
from collections import Counter

import numpy as np

from .. import config


# Every caller renders this receipt, including the legitimate no-candidate/no-data path.  A
# Counter omits keys never incremented, which previously made an empty jury crash the whole
# investigation while formatting the timeline instead of returning the intended no-evidence result.
_STATS_KEYS = (
    "judged", "vote_errors", "all_votes_failed", "passed_ml", "passed_consensus",
    "passed_span", "rescued_subfloor", "survivors_pre_dedup", "survivors",
)


def _dedup(survivors, kg, thr=None):
    """Greedy dedup by node-embedding cosine (vectors are L2-normalized → dot = cosine).
    Highest ml_score wins the representative slot; near-dups attach to it."""
    thr = thr if thr is not None else config.READ_DEDUP_COSINE
    survivors = sorted(survivors, key=lambda r: (-r.get("ml_score", 0.0), str(r.get("id") or "")))
    reps = []
    for r in survivors:
        emb = (kg.get(r["id"]) or {}).get("emb")
        placed = False
        if emb is not None:
            for rep in reps:
                remb = (kg.get(rep["id"]) or {}).get("emb")
                if remb is not None and float(np.dot(emb, remb)) >= thr:
                    rep["dup_ids"].append(r["id"])
                    rep["dup_count"] += 1
                    placed = True
                    break
        if not placed:
            # COPY the survivor dict before adding dedup counters — the originals are
            # shared with the jury-results list, and the frontier loop re-runs reduce()
            # over them; mutating in place would double-count dup_count on later waves.
            rep = dict(r)
            rep["dup_count"] = 1
            rep["dup_ids"] = []
            reps.append(rep)
    return reps


def _tally(survivors, hypotheses):
    """Hypothesis scoreboard: Σ confirm − Σ refute across survivors' votes."""
    t = {h["id"]: {"text": h["text"], "confirm": 0, "refute": 0, "score": 0}
         for h in hypotheses}
    for s in survivors:
        for hid, c in (s.get("stance_counts") or {}).items():
            if hid in t:
                t[hid]["confirm"] += c.get("confirm", 0)
                t[hid]["refute"] += c.get("refute", 0)
    for hid in t:
        t[hid]["score"] = t[hid]["confirm"] - t[hid]["refute"]
    return t


def reduce(jury_results, ml_scores, kg, hypotheses, trace=None, ml_floor_exempt=None):
    """Apply the two-filter gate, dedup, tally. Returns survivors + scoreboard + stats.
    If `trace` (a dict) is given, record each node's per-gate decision for the drop-trace
    diagnostic (gap G9) — flag-gated by the caller, zero cost when None.

    `ml_floor_exempt` (Phase 2): node ids whose ml-floor check is waived — the wide-recall
    sub-floor rescue, when the caller explicitly enables it. Their gate is jury consensus +
    verbatim span ONLY (the grounding lock still applies); nothing is exempt by default."""
    floor = config.JURY_SCORE_FLOOR
    need = config.JURY_CONSENSUS
    exempt = ml_floor_exempt or set()
    stats = Counter()
    kept = []
    for r in jury_results:
        stats["judged"] += 1
        stats["vote_errors"] += int(r.get("vote_errors", 0) or 0)
        if not r.get("votes"):
            stats["all_votes_failed"] += 1     # node never effectively judged (429/timeout storm)
        ml = float(ml_scores.get(r["id"], 0.0))
        r["ml_score"] = ml
        rescued = r["id"] in exempt and ml < floor
        pass_ml = (ml >= floor) or (r["id"] in exempt)
        pass_cons = r.get("consensus", 0.0) >= need
        pass_span = bool(r.get("span_grounded"))
        stats["passed_ml"] += int(pass_ml)
        stats["passed_consensus"] += int(pass_cons)
        stats["passed_span"] += int(pass_span)
        survived = pass_ml and pass_cons and pass_span
        if survived:
            kept.append(r)
            if rescued:
                stats["rescued_subfloor"] += 1
        if trace is not None:
            trace[r["id"]] = {
                "judged": True, "recalled": True, "ml_score": round(ml, 4), "passed_ml": pass_ml,
                "rescued": rescued,
                "consensus": round(float(r.get("consensus", 0.0)), 3),
                "passed_consensus": pass_cons, "passed_span": pass_span, "survived": survived,
                "stage_dropped": ("survived" if survived else "jury_ml" if not pass_ml
                                  else "jury_consensus" if not pass_cons else "jury_span"),
            }
    stats["survivors_pre_dedup"] = len(kept)
    survivors = _dedup(kept, kg)
    stats["survivors"] = len(survivors)
    if trace is not None:                       # near-dups folded away after the gate
        for s in survivors:
            for d in s.get("dup_ids", []):
                if d in trace:
                    trace[d]["survived"] = False
                    trace[d]["stage_dropped"] = "dedup"

    # attach a citation-friendly brief + the winning stance to each survivor
    for s in survivors:
        s["brief"] = kg.node_brief(s["id"])
        nonneutral = {h: v for h, v in (s.get("stance") or {}).items() if v != "neutral"}
        s["verdict"] = nonneutral

    hyp_tally = _tally(survivors, hypotheses)
    hints = []
    for s in survivors:
        hints.extend(s.get("suggest_next", []))
    # Materialize a stable, zero-valued receipt.  Empty recall is normal for a fresh workspace
    # or a query outside its data—not an exceptional investigation failure.
    stats_out = dict(stats)
    for key in _STATS_KEYS:
        stats_out.setdefault(key, 0)

    return {
        "survivors": sorted(survivors, key=lambda r: -r.get("ml_score", 0.0)),
        "hyp_tally": hyp_tally,
        "suggest_next": list(dict.fromkeys(hints))[:12],
        "stats": stats_out,
    }


if __name__ == "__main__":
    import time
    from . import graph, scope as scope_mod, ppr as ppr_mod, score as score_mod, jury as jury_mod
    kg = graph.load()
    q = "why are checkouts dropping?"
    subs = ["What recent deploy or release touched checkout?",
            "What error or failure signature appears during checkout?",
            "Which customers, orders, or payments are affected and how many?",
            "When did the drop begin and what preceded it?"]
    sc = scope_mod.scope(kg, q, subs)
    hyps = scope_mod.prelim_hypotheses(q, subs, [t["label"] for t in sc["topics"]],
                                       [a["label"] for a in sc["anchors"]["entities"]])
    pool, _ = ppr_mod.ppr_recall(kg, sc)
    node_ids = [nid for nid, _ in pool]
    print(f"scoring {len(node_ids)} candidates…")
    ml = score_mod.score_nodes(q, sc["query_emb"], node_ids, kg)
    print("judging (this runs the full jury — ~600 calls)…")
    t = time.time()
    seen = {"n": 0}
    jr = jury_mod.judge(kg, node_ids, q, hyps,
                        on_progress=lambda d, tot: seen.update(n=d))
    print(f"jury done in {time.time()-t:.1f}s ({seen['n']} calls)")
    out = reduce(jr, ml, kg, hyps)
    print("\nFUNNEL:", out["stats"])
    print("\nHYPOTHESIS SCOREBOARD:")
    for hid, v in sorted(out["hyp_tally"].items(), key=lambda x: -x[1]["score"]):
        print(f"  {hid} score={v['score']:+d} (c{v['confirm']}/r{v['refute']}) — {v['text'][:60]}")
    print(f"\nSURVIVORS ({len(out['survivors'])}):")
    for s in out["survivors"][:18]:
        print(f"  ml={s['ml_score']:.3f} cons={s['consensus']:.2f} x{s.get('dup_count',1)} "
              f"{s['verdict']} | {kg.label(s['id'])[:50]}")
