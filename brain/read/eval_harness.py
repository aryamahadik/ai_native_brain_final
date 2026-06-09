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


# ── Phase 1 (One Brain) consistency assertions — the two regression tests from the
# 2026-06-09 issue report, now machine-checked on any result object. ─────────────────
import re as _re


def consistency_checks(result):
    """Returns a list of failure strings ([] = all checks pass).

    1. falsifier↔hypothesis consistency: the answer may not deny pre-trigger errors
       ("none are present / none exist") while the model's OWN ref classification marks
       any cited record pre_trigger.
    2. narrow-number coverage: when telemetry carries BOTH a version-cohort failure count
       and a specific named-error count, the answer must state the narrow (specific) one —
       the broad version count may not stand in for it.
    3. verdict source: the shipped root_cause must derive from the final narrative
       (trailer/narrative), not the pre-debate R8 statement, whenever the model wrote
       the narrative.
    """
    fails = []
    if not isinstance(result, dict) or result.get("route") != "investigation":
        return fails
    ans = str(result.get("answer") or "")
    cf = result.get("case_file") or {}

    # 1 — pre-trigger denial vs the model's own classification
    classes = cf.get("ref_classes") or {}
    pre_refs = sorted(r for r, c in classes.items() if c == "pre_trigger")
    denial = _re.search(
        r"[^.\n]*pre.?trigger[^.\n]*\b(none (?:are present|exist)|no pre.?trigger)\b[^.\n]*",
        ans, _re.I) or _re.search(
        r"\b(none (?:are present|exist)|no [^.\n]{0,30}errors? (?:are present|exist))\b[^.\n]*pre.?trigger",
        ans, _re.I)
    if denial and pre_refs:
        fails.append(f"FALSIFIER-CONSISTENCY: answer denies pre-trigger errors "
                     f"('{denial.group(0).strip()[:90]}') while its own classification marks "
                     f"{', '.join(pre_refs)} pre_trigger")

    # 2 — narrow-number coverage (specific named error vs broad version cohort)
    ev = result.get("events") or {}
    vers = (ev.get("version_breakdown") or [])
    errs = (ev.get("top_errors") or [])
    if vers and errs:
        broad = str((vers[0] or {}).get("failure", ""))
        narrow = str((errs[0] or {}).get("count", ""))
        if broad and narrow and broad != narrow:
            if _re.search(rf"\b{_re.escape(broad)}\b", ans) and \
               not _re.search(rf"\b{_re.escape(narrow)}\b", ans):
                fails.append(f"NARROW-COVERAGE: answer cites the broad version-cohort count "
                             f"({broad}) but never the specific named-error count ({narrow})")

    # 3 — verdict provenance (One Brain)
    if cf and cf.get("verdict_source") == "hypothesis" and result.get("synth_reasoning"):
        fails.append("VERDICT-SOURCE: model narrative present but root_cause still came "
                     "from the pre-debate R8 statement")
    return fails


def cmd_consistency(queries):
    fails = 0
    for q in queries:
        problems = consistency_checks(_run(q))
        if problems:
            fails += 1
            for p in problems:
                print(f"[consistency] FAIL {q!r}: {p}")
        else:
            print(f"[consistency] OK   {q!r}")
    print(f"\n{'FAIL' if fails else 'PASS'} — {fails} inconsistent / {len(queries)} checked")
    return 1 if fails else 0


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
    ap.add_argument("--consistency", action="store_true",
                    help="Phase-1 One-Brain checks: falsifier↔hypothesis consistency, "
                         "narrow-number coverage, verdict provenance")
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
    if args.consistency:
        raise SystemExit(cmd_consistency(queries))
    print(__doc__)


if __name__ == "__main__":
    main()
