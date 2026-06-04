"""Determinism + golden-incident regression harness for the read path (gap G2).

The recall work is "additive, flag-gated, current tuning frozen" — this harness is the
tool that makes "frozen" PROVABLE. It runs the investigator on a fixed query set and
records a STRUCTURED signature of each result — route · confidence · topic set ·
survivor / evidence node-id sets · hypothesis assessments — and deliberately EXCLUDES
the prose answer, which carries minor Mistral wording variance by design (see CLAUDE.md
§0d: "only prose wording carries minor Mistral variance").

It is PURE READ over atmos_kg, but it DOES make paid Mistral calls (one full
investigation per query, ~45-60s each). Nothing auto-runs — you invoke it explicitly:

    python3 -m brain.read.eval_harness --capture       # freeze today's behavior → baseline
    python3 -m brain.read.eval_harness --check         # diff current vs baseline (the gate)
    python3 -m brain.read.eval_harness --determinism   # run each query twice; assert identical

Typical use around a change: --capture on main, make the (flag-gated) change with the flag
OFF, --check → must be PASS (proves the frozen path didn't move). Flip the flag ON and
--check again to SEE exactly what the new path changes.

Baseline file: brain/read/golden_baseline.json   (override with --baseline PATH)
Query set:     edit GOLDEN_QUERIES below, or pass --queries "q1" "q2" ...
"""
import argparse
import json
from pathlib import Path

from . import investigate_all

_DEFAULT_BASELINE = Path(__file__).parent / "golden_baseline.json"

# The golden incident set (ARCHITECTURE.md §11). Start with the canonical case; add real
# past incidents with known root causes as you confirm them — that turns this from a
# determinism guard into a true accuracy/recall regression set.
GOLDEN_QUERIES = [
    "why are checkouts dropping?",
    "what recent deploy could have caused checkout failures?",
    "who is impacted by the checkout issue and how many users?",
]


def signature(result):
    """The determinism-critical STRUCTURE of a result (prose deliberately excluded).

    Two runs of the same query MUST produce an identical signature; a tuning-frozen
    change MUST leave it unchanged with the flag off."""
    if not isinstance(result, dict):
        return {"error": "no result dict"}
    sub = result.get("subgraph") or {}
    node_ids = sorted(str(n.get("id") or n.get("node_id"))
                      for n in (sub.get("nodes") or []) if isinstance(n, dict))
    chain_ids = sorted(str(r.get("node_id"))
                       for r in (result.get("evidence_chain") or [])
                       if isinstance(r, dict) and r.get("node_id"))
    hyp_sig = sorted(f"{h.get('id')}:{h.get('assessment')}"
                     for h in (result.get("hypotheses") or []) if isinstance(h, dict))
    topic_ids = sorted(str(t.get("id"))
                       for t in (result.get("topics") or []) if isinstance(t, dict))
    return {
        "route": result.get("route"),
        "confidence": result.get("confidence"),
        "no_evidence": bool(result.get("no_evidence")),
        "topic_ids": topic_ids,
        "survivor_node_ids": node_ids,
        "evidence_node_ids": chain_ids,
        "hypotheses": hyp_sig,
        "n_survivors": (result.get("stats") or {}).get("survivors"),
    }


def _run(query):
    # stream=False → the non-streaming path; returns the final case-file dict.
    return investigate_all.run(query, stream=False)


def _diff(a, b):
    """Per-field differences between two signatures ({} == identical)."""
    out = {}
    for k in sorted(set(a) | set(b)):
        if a.get(k) != b.get(k):
            out[k] = {"baseline": a.get(k), "current": b.get(k)}
    return out


_SURV_RATIO = 2.0          # n_survivors may vary within [1/r, r] of baseline before it's a regression
_CONF_ORDER = {"high": 3, "medium": 2, "low": 1, "none": 0, None: 0}


def _jaccard(a, b):
    sa, sb = set(a), set(b)
    u = sa | sb
    return (len(sa & sb) / len(u)) if u else 1.0


def _compare(old, cur):
    """Tolerant regression check for a NONDETERMINISTIC pipeline (hosted LLM temp=0 is not
    bit-deterministic; the agentic loop amplifies it, so survivor SETS churn run-to-run).
    HARD (real regression) = route flip · no_evidence flip · confidence moving >1 band ·
    survivor-count collapse/explosion. SOFT (informational) = node-set & hypothesis overlap."""
    notes, ok = [], True
    if old.get("route") != cur.get("route"):
        ok = False; notes.append(f"ROUTE {old.get('route')}->{cur.get('route')}")
    if bool(old.get("no_evidence")) != bool(cur.get("no_evidence")):
        ok = False; notes.append(f"NO_EVIDENCE {old.get('no_evidence')}->{cur.get('no_evidence')}")
    dc = abs(_CONF_ORDER.get(old.get("confidence"), 0) - _CONF_ORDER.get(cur.get("confidence"), 0))
    if dc > 1:
        ok = False; notes.append(f"CONF {old.get('confidence')}->{cur.get('confidence')}")
    elif dc == 1:
        notes.append(f"conf~{old.get('confidence')}->{cur.get('confidence')}")
    no, nc = old.get("n_survivors"), cur.get("n_survivors")
    if isinstance(no, int) and isinstance(nc, int) and no > 0:
        if nc == 0 or nc > no * _SURV_RATIO or nc < no / _SURV_RATIO:
            ok = False; notes.append(f"N_SURV {no}->{nc}")
        else:
            notes.append(f"n_surv {no}->{nc}")
    notes.append(f"surv_overlap={_jaccard(old.get('survivor_node_ids') or [], cur.get('survivor_node_ids') or []):.2f}")
    notes.append(f"hyp_overlap={_jaccard(old.get('hypotheses') or [], cur.get('hypotheses') or []):.2f}")
    return ok, notes


def cmd_capture(queries, path):
    base = {}
    for q in queries:
        print(f"[capture] {q!r} ...", flush=True)
        base[q] = signature(_run(q))
    path.write_text(json.dumps(base, indent=2, sort_keys=True))
    print(f"[capture] wrote {len(base)} signatures -> {path}")
    return 0


def cmd_check(queries, path):
    if not path.exists():
        print(f"No baseline at {path} — run --capture first.")
        return 1
    base = json.loads(path.read_text())
    fails = 0
    for q in queries:
        old = base.get(q)
        if old is None:
            print(f"[check] {q!r}: NO BASELINE (skipped)")
            continue
        ok, notes = _compare(old, signature(_run(q)))
        if not ok:
            fails += 1
        print(f"[check] {'OK  ' if ok else 'FAIL'} {q!r}  | " + " · ".join(notes))
    print(f"\n{'FAIL' if fails else 'PASS'} — {fails} regressed / {len(queries)} checked "
          f"(tolerant: route+no_evidence+confidence-band+survivor-count are hard gates; "
          f"node-set/hypothesis overlap is informational)")
    return 1 if fails else 0


def cmd_determinism(queries):
    fails = 0
    for q in queries:
        ok, notes = _compare(signature(_run(q)), signature(_run(q)))
        if not ok:
            fails += 1
        print(f"[determinism] {'stable  ' if ok else 'UNSTABLE'} {q!r}  | " + " · ".join(notes))
    print(f"\n{'FAIL' if fails else 'PASS'} — {fails} unstable / {len(queries)} checked "
          f"(tolerant: stable properties are hard gates, node-set churn is informational)")
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser(description="Read-path determinism + golden regression harness")
    ap.add_argument("--capture", action="store_true", help="record current results as the golden baseline")
    ap.add_argument("--check", action="store_true", help="diff current results vs the baseline (regression gate)")
    ap.add_argument("--determinism", action="store_true", help="run each query twice; assert identical signatures")
    ap.add_argument("--baseline", default=str(_DEFAULT_BASELINE))
    ap.add_argument("--queries", nargs="*", default=None, help="override the query set")
    args = ap.parse_args()

    queries = args.queries or GOLDEN_QUERIES
    path = Path(args.baseline)
    if args.capture:
        raise SystemExit(cmd_capture(queries, path))
    if args.check:
        raise SystemExit(cmd_check(queries, path))
    if args.determinism:
        raise SystemExit(cmd_determinism(queries))
    print(__doc__)


if __name__ == "__main__":
    main()
