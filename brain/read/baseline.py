"""baseline.py — capture the FROZEN read-path baseline on the golden queries (Phase 0).

Before any Traversal-V2 change, snapshot the CURRENT (TRAVERSAL_V2=0) behavior on the
golden set so later phases can prove no regression with the flag OFF, and measure the
gain with it ON. The fingerprint is the set of fields the redesign promises not to break
(route / confidence / contributing integrations / counts). PURE READ — runs the existing
investigate_all pipeline and records its result; touches nothing.

Run (system python3, has torch + the read path):
    BRAIN_DB=atmos_kg python3 -m brain.read.baseline            # capture → baseline.json
    BRAIN_DB=atmos_kg python3 -m brain.read.baseline --check     # diff current vs saved

Writes/reads: traversal_redesign_plan/baseline.json (override with --out PATH).
"""
import json
import os
import sys
import time

# The golden cases (T1 §9.2): the canonical under-reach + anti-overfit + off-domain + lookup.
GOLDEN = [
    ("TC1", "why are checkouts dropping?"),
    ("TC2", "what recent deploy could have caused checkout failures?"),
    ("TC3", "who is impacted and how many users?"),
    ("TC4", "why is print quality degrading?"),
    ("TC5", "are there shipping delays affecting customers?"),
    ("TC6", "why is the coffee machine making that noise?"),
    ("TC7", "show me Stripe charges that failed recently"),
]

_DEFAULT_OUT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "traversal_redesign_plan", "baseline.json",
)


def _safe_len(x):
    try:
        return len(x)
    except Exception:
        return 0


def _contributing_integrations(result):
    """Best-effort, stable set of integrations that contributed (the §10 coverage signal)."""
    plan = (result or {}).get("integration_plan") or {}
    ints = set()
    for r in plan.get("integrations") or []:
        if isinstance(r, dict) and r.get("integration"):
            ints.add(r["integration"])
    if not ints:
        cov = ((result or {}).get("report") or {}).get("coverage") or {}
        for r in cov.get("contributed") or []:
            if isinstance(r, dict) and r.get("integration"):
                ints.add(r["integration"])
    if not ints:
        sub = (result or {}).get("subgraph") or {}
        for n in sub.get("nodes") or []:
            if isinstance(n, dict) and n.get("integration"):
                ints.add(n["integration"])
    return sorted(ints)


def fingerprint(result):
    """The comparable, deterministic slice of a result the redesign must not regress."""
    r = result or {}
    conf = r.get("confidence")
    conf_level = conf.get("level") if isinstance(conf, dict) else conf
    ev = r.get("events") or {}
    gr = r.get("grounding") or {}
    return {
        "route": r.get("route"),
        "confidence": conf_level,
        "root_cause_present": bool(r.get("root_cause")),
        "integrations": _contributing_integrations(r),
        "n_integrations": len(_contributing_integrations(r)),
        "n_evidence": _safe_len(r.get("evidence_chain")),
        "n_timeline": _safe_len(r.get("timeline")),
        "n_subgraph_nodes": _safe_len((r.get("subgraph") or {}).get("nodes")),
        "events": {k: ev.get(k) for k in
                   ("total_events", "failure_events", "success_events",
                    "neutral_events", "distinct_actors", "failure_actor_count")},
        "grounding": {k: gr.get(k) for k in ("checked", "entailed", "pass_rate",
                                             "root_cause_entailed", "root_cause_score")},
    }


def capture(out=_DEFAULT_OUT):
    os.environ.setdefault("BRAIN_DB", "atmos_kg")
    from . import investigate_all  # lazy — pulls in the full read path + models
    snap = {"captured_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "brain_db": os.environ.get("BRAIN_DB"), "cases": {}}
    for tc, query in GOLDEN:
        t0 = time.time()
        try:
            result = investigate_all.run(query, stream=False)
            fp = fingerprint(result)
            fp["seconds"] = round(time.time() - t0, 1)
            snap["cases"][tc] = {"query": query, "fingerprint": fp}
            print(f"[{tc}] {query!r} → route={fp['route']} conf={fp['confidence']} "
                  f"ints={fp['n_integrations']} evidence={fp['n_evidence']} ({fp['seconds']}s)")
        except Exception as e:
            snap["cases"][tc] = {"query": query, "error": repr(e)}
            print(f"[{tc}] ERROR: {e!r}")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w") as f:
        json.dump(snap, f, indent=2)
    print(f"\nBaseline written → {out}")
    return snap


def check(out=_DEFAULT_OUT):
    if not os.path.exists(out):
        print(f"No baseline at {out} — run without --check first.")
        return False
    with open(out) as f:
        saved = json.load(f)
    os.environ.setdefault("BRAIN_DB", "atmos_kg")
    from . import investigate_all
    drift = 0
    for tc, query in GOLDEN:
        base = (saved.get("cases", {}).get(tc) or {}).get("fingerprint")
        if not base:
            print(f"[{tc}] no saved fingerprint — skipped")
            continue
        cur = fingerprint(investigate_all.run(query, stream=False))
        diffs = []
        for key in ("route", "confidence", "root_cause_present", "n_integrations",
                    "n_evidence", "n_timeline", "n_subgraph_nodes"):
            if base.get(key) != cur.get(key):
                diffs.append(f"{key}: {base.get(key)} → {cur.get(key)}")
        lost = sorted(set(base.get("integrations") or []) - set(cur.get("integrations") or []))
        if lost:
            diffs.append(f"integrations LOST: {lost}")
        if diffs:
            drift += 1
            print(f"[{tc}] DRIFT: " + " · ".join(diffs))
        else:
            print(f"[{tc}] stable")
    print(f"\n{drift} case(s) drifted from baseline.")
    return drift == 0


if __name__ == "__main__":
    out = _DEFAULT_OUT
    if "--out" in sys.argv:
        out = sys.argv[sys.argv.index("--out") + 1]
    if "--check" in sys.argv:
        sys.exit(0 if check(out) else 1)
    capture(out)
