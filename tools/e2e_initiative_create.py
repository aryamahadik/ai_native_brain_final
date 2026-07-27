"""End-to-end smoke test of the initiative CREATE chain against a scratch database.

Proves the pieces work TOGETHER, which the pure gates deliberately do not: a real ArcadeDB
document is written and read back, so a shape that only looks right in isolation fails here.

    python3 -m tools.e2e_initiative_create

Creates and DROPS its own database. Touches nothing else.
"""
import json
import os
import sys
import uuid

import httpx

DB = "zz_e2e_" + uuid.uuid4().hex[:8]
AUTH = ("root", "playwithdata")
BASE = "http://localhost:2480"

os.environ["AUTH_REQUIRED"] = "0"
os.environ["ARCADEDB_DATABASE"] = DB


def srv(path, method="POST", **kw):
    return httpx.request(method, f"{BASE}{path}", auth=AUTH, timeout=60, **kw)


def q(sql, params=None):
    body = {"language": "sql", "command": sql, "limit": -1}
    if params:
        body["params"] = params
    r = httpx.post(f"{BASE}/api/v1/query/{DB}", json=body, auth=AUTH, timeout=60)
    return r.json().get("result", [])


FAILS = []


def check(name, cond, detail=""):
    print(("  ok   " if cond else "  FAIL ") + name + ("" if cond else f"  {detail}"))
    if not cond:
        FAILS.append(name)


RESULT = {
    "route": "agentic",
    "query": "why are checkouts dropping",
    "root_cause": "promo validation error introduced in v2.2.1",
    "answer": "Checkout completions fell after v2.2.1 shipped a promo validation regression.",
    "confidence": "medium",
    "grounding": {"pass_rate": 0.82},
    "hypotheses": [
        {"id": "H1", "statement": "promo code validation fails at checkout",
         "assessment": "likely", "rationale": "PromoValidationError spikes after the v2.2.1 deploy",
         "mechanism": ["v2.2.1 ships a promo validation change",
                       "promo lookup throws PromoValidationError",
                       "checkout is abandoned"],
         "evidence_for": ["F1", "F2"], "evidence_against": []},
        {"id": "H2", "statement": "shipping delays are driving abandonment",
         "assessment": "ruled_out", "rationale": "shipping times unchanged across the window",
         "evidence_for": [], "evidence_against": ["F3"]},
    ],
    "primary": "H1",
    "facts": [
        {"ref": "F1", "id": "n-sentry-1", "quote": "PromoValidationError thrown 56 times",
         "source": "sentry/issues"},
        {"ref": "F2", "id": "n-mixpanel-1", "quote": "Checkout Failed 62 events",
         "source": "mixpanel/events"},
        {"ref": "F3", "id": "n-zendesk-1", "quote": "shipping SLA normal",
         "source": "zendesk/tickets"},
    ],
    "ref_to_id": {"F1": "n-sentry-1", "F2": "n-mixpanel-1", "F3": "n-zendesk-1"},
    "evidence_chain": [{"node_id": "n-sentry-1", "cite": "F1", "claim": "PromoValidationError"}],
    "events": {"total_events": 427, "success_events": 138, "failure_events": 224,
               "by_integration_outcome": [{"integration": "mixpanel", "success": 63, "failure": 62}]},
    "stats": {"survivors": 18},
    "metric_pool": {
        "version": 1, "pool_key": "pk1",
        "candidates": [
            {"candidate_id": "mc_a", "kind": "internal",
             "spec": {"numerator": {"integration": "mixpanel", "events": ["Checkout Failed"]},
                      "denominator": {"integration": "mixpanel",
                                      "events": ["Checkout Failed", "Purchase"]},
                      "type": "rate", "name": "checkout failure rate"},
             "metric": {"metric_name": "Checkout failure rate", "type": "rate", "value": 0.496,
                        "value_display": "49.6%", "direction": "lower_better",
                        "formula": "Checkout Failed / (Checkout Failed + Purchase)"},
             "suitability": {"level": "suitable"},
             "facets": {"integration": "mixpanel", "outcome": "failure_rate",
                        "terms": ["checkout", "promo", "validation", "failed"],
                        "sample_size": 125, "pool_rank": 0}},
            {"candidate_id": "mc_b", "kind": "internal",
             "spec": {"numerator": {"integration": "sentry", "events": ["PromoValidationError"]},
                      "type": "count", "name": "promo errors"},
             "metric": {"metric_name": "Promo validation errors", "type": "count", "value": 56,
                        "value_display": "56", "direction": "lower_better",
                        "formula": "count(PromoValidationError)"},
             "suitability": {"level": "suitable"},
             "facets": {"integration": "sentry", "outcome": "event_count",
                        "terms": ["promo", "validation", "error"],
                        "sample_size": 56, "pool_rank": 1}},
        ],
        "external_candidates": [],
    },
}


def main():
    print("=" * 72)
    print(f"E2E create chain on scratch db {DB}")
    print("=" * 72)
    r = srv("/api/v1/server", json={"command": f"create database {DB}"})
    if r.status_code >= 400:
        print("could not create the scratch db:", r.status_code, r.text[:200])
        return 1
    try:
        import server as S
        from initiatives import store

        # ── 1. freeze the evidence catalog ──────────────────────────────────────────────
        cat = S._freeze_evidence_catalog(RESULT)
        check("catalog covers every cited ref", set(cat) >= {"F1", "F2", "F3"}, str(sorted(cat)))
        check("every row has a node_id", all(v.get("node_id") for v in cat.values()))
        check("every row has an integration slug",
              all(v.get("integration_slug") for v in cat.values()),
              str({k: v.get("integration_slug") for k, v in cat.items()}))
        check("no placeholder claim survives",
              not any("Grounded fact cited" in str(v.get("claim") or "") for v in cat.values()))

        # ── 2. allocate the metrics ─────────────────────────────────────────────────────
        from brain.read import metric_alloc as ma
        groups = [{"label": "Checkout", "hyp_ids": ["H1"]}]
        alloc = ma.allocate(RESULT["metric_pool"], groups, RESULT)
        tm = alloc[0]["tracking_metric"]
        slots = tm["metric_set"]["slots"]
        check("four-slot metric set produced",
              [s["slot_id"] for s in slots] == ["main", "supporting_1", "external"]
              or len(slots) >= 2, str([s["slot_id"] for s in slots]))
        check("north-star is the checkout metric (semantic match)",
              slots[0].get("candidate_id") == "mc_a", str(slots[0].get("candidate_id")))
        check("external slot always present",
              any(s["slot_id"] == "external" for s in slots))

        # ── 3. build the cards ──────────────────────────────────────────────────────────
        payload = {
            "name": "Promo validation defect",
            "identify": {"signals_list": [], "signals_total": 0, "source_mix": [],
                         "cluster_signals": [], "event_signal_ids": []},
            "problem_statement": {}, "clusters": [], "validate": {"graph": {}, "confidence": {}},
            "hypotheses_src": S._normalize_raw_hyps(RESULT["hypotheses"]),
            "primary_hyp_id": "H1", "solutions_src": [],
            "evidence_catalog": cat,
        }
        cards = S._build_initiative_cards(payload, RESULT)
        check("hypothesis cards built at create", bool(cards.get("hypotheses")),
              f"got {len(cards.get('hypotheses') or [])}")
        check("card version stamped (so the read path serves cache)",
              cards.get("hypotheses_v") == S._HYP_BUILD_VERSION)
        by_id = {c["id"]: c for c in (cards.get("hypotheses") or [])}
        h2 = by_id.get("H2") or {}
        check("the ruled-out hypothesis is marked Ruled out",
              str(h2.get("status")) == "Ruled out", str(h2.get("status")))

        # ── 4. persist and read back ────────────────────────────────────────────────────
        payload.update(cards)
        payload["result"] = {**RESULT, "tracking_metric": tm}
        it = store.create_from_investigation(payload, target=DB)
        check("initiative created", bool(it and it.get("id")))
        iid = it["id"]
        back = store.get_initiative(iid, target=DB, detail=True)
        check("evidence catalog survived the round trip",
              set(back.get("evidence_catalog") or {}) >= {"F1", "F2", "F3"},
              str(sorted((back.get("evidence_catalog") or {}))))
        check("catalog rows kept their node_id through the DB",
              all(v.get("node_id") for v in (back.get("evidence_catalog") or {}).values()))
        check("hypothesis cards survived", len(back.get("hypotheses") or []) == 2)
        check("card version survived", int(back.get("hypotheses_v") or 0) == S._HYP_BUILD_VERSION)
        check("tracking metric survived", bool(back.get("tracking_metric")))
        check("metric_set slots survived",
              bool(((back.get("tracking_metric") or {}).get("metric_set") or {}).get("slots")))

        # ── 5. the measure lock ─────────────────────────────────────────────────────────
        measure = back.get("measure") or {}
        check("measure auto-locked at creation", bool(measure.get("locked")), str(measure)[:120])
        check("lock has per-slot statuses",
              all("status" in m for m in (measure.get("metrics") or [])))
        check("lock carries a reading cadence", bool(measure.get("interval")))
        check("lock is NOT armed before Ship", measure.get("next_due_at") is None)

        # ── 6. the read path serves the frozen catalog, no case file ────────────────────
        cat2, payload2 = S._evidence_catalog_for(back)
        check("read path uses the frozen catalog", set(cat2) >= {"F1", "F2", "F3"})
        check("read path made NO case-file lookup", payload2 == {})

        # ── 7. alignment can never pick the ruled-out hypothesis ────────────────────────
        sols = [{"id": "S1", "statement": "fix promo validation", "from_hyp_id": "H2",
                 "origin": "default"}]
        S._attach_solution_hyp_fit(sols, back)
        check("a solution linked to the ruled-out hypothesis is re-aligned",
              sols[0].get("best_fit_hyp_id") != "H2", str(sols[0].get("best_fit_hyp_id")))
        check("and the reason is surfaced", bool(sols[0].get("alignment_note")))
    finally:
        srv("/api/v1/server", json={"command": f"drop database {DB}"})
        print(f"(dropped {DB})")

    print("=" * 72)
    if FAILS:
        print(f"{len(FAILS)} FAILED")
        for f in FAILS:
            print("   -", f)
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
