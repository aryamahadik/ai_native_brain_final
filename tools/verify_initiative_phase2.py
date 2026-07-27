"""Phase 2 gate — compute-at-creation, frozen evidence, and one alignment truth.

Pure: no LLM, no live DB, no network.

    python3 -m tools.verify_initiative_phase2

Every gate here corresponds to a defect that shipped and failed SILENTLY — the initiative opened,
it just showed placeholder evidence, a contradictory alignment, or a metric nobody could lock.
"""
from __future__ import annotations

import inspect
import os
import sys

os.environ.setdefault("AUTH_REQUIRED", "0")

FAILS = []
CHECKS = [0]


def check(name, cond, detail=""):
    CHECKS[0] += 1
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name} {detail}")
        FAILS.append(name)


def _result():
    return {
        "query": "why are checkouts dropping",
        "root_cause": "promo validation error in v2.2.1",
        "confidence": "medium", "grounding": {"pass_rate": 0.8},
        "hypotheses": [
            {"id": "H1", "statement": "promo code validation fails at checkout",
             "assessment": "likely", "rationale": "errors spike after v2.2.1",
             "evidence_for": ["F1", "F2"], "evidence_against": []},
            {"id": "H2", "statement": "shipping delays cause abandonment",
             "assessment": "ruled_out", "rationale": "no correlation",
             "evidence_for": [], "evidence_against": ["F3"]},
        ],
        "primary": "H1",
        "facts": [{"ref": "F1", "id": "n1", "quote": "PromoValidationError thrown",
                   "source": "sentry/issues"},
                  {"ref": "F2", "id": "n2", "quote": "checkout failed 62 times",
                   "source": "mixpanel/events"},
                  {"ref": "F3", "id": "n3", "quote": "shipping normal",
                   "source": "zendesk/tickets"}],
        "ref_to_id": {"F1": "n1", "F2": "n2", "F3": "n3"},
    }


def g1_catalog_frozen():
    """Evidence must be a stored property of the initiative, not re-derived from a case file the
    chat lane never writes."""
    print("G1 — frozen evidence catalog")
    import server
    cat = server._freeze_evidence_catalog(_result())
    check("catalog covers every cited ref", set(cat) >= {"F1", "F2", "F3"}, f"got {sorted(cat)}")
    check("every row carries a node_id", all(v.get("node_id") for v in cat.values()))
    check("every row carries an integration slug",
          all(v.get("integration_slug") for v in cat.values()),
          str({k: v.get("integration_slug") for k, v in cat.items()}))
    check("rows report whether the KG resolved them",
          all("resolved" in v for v in cat.values()))
    check("no row falls back to the placeholder claim",
          not any("Grounded fact cited" in str(v.get("claim") or "") for v in cat.values()))


def g2_catalog_preferred_on_read():
    """The read path must prefer the frozen catalog and only fall back for legacy rows."""
    print("G2 — read path prefers the frozen catalog")
    import server
    src = inspect.getsource(server._evidence_catalog_for)
    check("prefers the stored catalog", 'it.get("evidence_catalog")' in src)
    check("case file is only a fallback", "_investigation_payload" in src and "if frozen:" in src)
    frozen = {"F1": {"ref": "F1", "node_id": "n1", "integration": "sentry"}}
    cat, payload = server._evidence_catalog_for({"evidence_catalog": frozen})
    check("stored catalog is returned as-is", cat == frozen)
    check("no case-file lookup when frozen exists", payload == {})
    body = inspect.getsource(server.initiative_hypotheses_ep)
    check("hypotheses endpoint uses the helper", "_evidence_catalog_for(it)" in body)


def g3_alignment_truth():
    """A solution can never be BEST FIT to a hypothesis the investigation RULED OUT."""
    print("G3 — one alignment truth (best-fit never ruled-out)")
    import server
    src = inspect.getsource(server._attach_solution_hyp_fit)
    check("alignment reads assessment", 'h.get("assessment")' in src)
    check("ruled-out set is computed", "ruled_out = {" in src)
    check("tier-1 grounded link is gated on eligibility", "ok = grounded and grounded in eligible" in src)
    check("tier-2 cosine only considers live hypotheses",
          'live = [f for f in fit if f["id"] in eligible]' in src)
    check("all-ruled-out leaves the slot empty, honestly",
          "every hypothesis was ruled out" in src)

    cards = [{"id": "S1", "statement": "fix promo validation", "from_hyp_id": "H2",
              "origin": "default"}]
    it = {"hypotheses_src": _result()["hypotheses"], "primary_hyp_id": "H1",
          "hypotheses": [], "hypotheses_v": 0}
    server._attach_solution_hyp_fit(cards, it)
    check("a solution linked to a ruled-out hypothesis is NOT aligned to it",
          cards[0].get("best_fit_hyp_id") != "H2",
          f"got {cards[0].get('best_fit_hyp_id')}")
    check("and the reason is surfaced, not silent", bool(cards[0].get("alignment_note")))


def g4_generator_avoids_ruled_out():
    """The three upstream causes of the contradiction: the prompt, the template fallback, and the
    forced stamp."""
    print("G4 — generator never targets a ruled-out hypothesis")
    import server
    src = inspect.getsource(server._generate_default_solutions)
    check("prompt excludes ruled-out hypotheses", "_live_hyps" in src and "RULED OUT" in src)
    check("template fallback iterates live hypotheses only", "for h in _live_hyps[:4]" in src)
    check("a ruled-out primary is replaced", "if primary_id in _ruled" in src)
    check("stamp drops a ruled-out link", "hid not in hyp_ids or hid in _ruled" in src)
    check("a deliberate 'addresses none' is respected", "deliberate_none" in src)


def g5_cards_at_create():
    """Cards + alignment are built at create, so opening a tab is a pure read."""
    print("G5 — cards built at creation")
    import server
    from initiatives import store
    src = inspect.getsource(server.create_initiative_ep)
    check("create builds cards", "_build_initiative_cards(_payload, result)" in src)
    check("create freezes the catalog", "_freeze_evidence_catalog(result)" in src)
    check("create allocates metrics", "metric_alloc" in src)
    dsrc = inspect.getsource(store.create_from_investigation)
    check("store persists the catalog", '"evidence_catalog": payload.get("evidence_catalog")' in dsrc)
    check("store persists hypothesis cards", '"hypotheses": payload.get("hypotheses")' in dsrc)
    check("store persists solution cards", '"solutions": payload.get("solutions")' in dsrc)
    check("card versions come from the payload, not hardcoded 0",
          '"hypotheses_v": _int(payload.get("hypotheses_v"))' in dsrc)
    shp = inspect.getsource(store._shape)
    check("catalog is exposed on detail", 'out["evidence_catalog"]' in shp)


def g6_split_allocates():
    """Each split initiative gets its OWN metrics and its OWN evidence catalog."""
    print("G6 — split scoping")
    import server
    src = inspect.getsource(server.split_initiative_ep)
    check("split allocates per group", "_malloc.allocate" in src)
    check("split assigns the group's metric", 'scoped["tracking_metric"] = _gtm' in src)
    # `allocate` always returns four slots (the external one ships even when empty), so an empty
    # pool yields a TRUTHY but unlockable placeholder. Assigning that over a real metric is how a
    # working metric becomes unlockable and Measure ends up with nothing.
    check("split will not overwrite a real metric with an unlockable placeholder",
          "_metric_is_lockable(_gtm)" in src)
    check("split freezes a per-group catalog", "_freeze_evidence_catalog(scoped)" in src)
    check("split builds cards per group", "_build_initiative_cards(_p, scoped)" in src)


def g7_no_regeneration():
    """D3 — a second Generate on the same thread must refuse, not silently overwrite the snapshot."""
    print("G7 — regeneration blocked (D3)")
    import server
    src = inspect.getsource(server.create_initiative_ep)
    check("silent refresh is gone", "_maybe_refresh_existing(existing, req)" not in src)
    check("refusal explains the two safe actions", "delete_and_regenerate" in src)
    check("refusal names the existing initiative", "human_id" in src)


def g8_metric_allocation():
    """North-star exclusivity, honest degradation, and an always-present external slot."""
    print("G8 — metric allocation")
    from brain.read import metric_alloc as ma

    def cand(cid, integ, terms, rank):
        return {"candidate_id": cid,
                "spec": {"numerator": {"integration": integ, "events": [cid]},
                         "denominator": {"integration": integ, "events": [cid, "z"]},
                         "type": "rate"},
                "metric": {"metric_name": cid, "value": 0.5, "value_display": "50%", "type": "rate"},
                "suitability": {"level": "suitable"},
                "facets": {"integration": integ, "outcome": "failure_rate", "terms": terms,
                           "pool_rank": rank}}

    result = {"root_cause": "x", "hypotheses": [
        {"id": "H1", "statement": "checkout promo validation fails"},
        {"id": "H2", "statement": "shipping delay causes abandonment"},
        {"id": "H3", "statement": "payment charge declines rising"}]}
    groups = [{"label": "Checkout", "hyp_ids": ["H1"]},
              {"label": "Shipping", "hyp_ids": ["H2"]},
              {"label": "Payments", "hyp_ids": ["H3"]}]
    pool = {"pool_key": "pk", "candidates": [
        cand("c1", "mixpanel", ["checkout", "promo", "validation"], 0),
        cand("c2", "stripe", ["charge", "payment", "decline"], 1),
        cand("c3", "zendesk", ["shipping", "delay", "abandonment"], 2)],
        "external_candidates": []}
    al = ma.allocate(pool, groups, result)
    north = [a["tracking_metric"]["metric_set"]["slots"][0]["candidate_id"] for a in al]
    check("every group gets a north-star", len(north) == 3 and all(north))
    check("north-stars are exclusive across the split", len(set(north)) == 3, str(north))
    check("allocation is semantically right (checkout->mixpanel)", north[0] == "c1", str(north))
    check("allocation is deterministic",
          [a["tracking_metric"]["metric_set"]["slots"][0]["candidate_id"]
           for a in ma.allocate(pool, groups, result)] == north)
    check("external slot always present",
          all(a["tracking_metric"]["metric_set"]["slots"][-1]["slot_id"] == "external" for a in al))
    check("empty external slot is explicit, not omitted",
          all(a["tracking_metric"]["metric_set"]["slots"][-1].get("status") == "no_external_data"
              for a in al))
    # exhaustion
    small = {"pool_key": "p", "candidates": [cand("only", "mixpanel", ["checkout"], 0)],
             "external_candidates": []}
    al2 = ma.allocate(small, groups, result)
    degs = [a["tracking_metric"]["metric_set"]["slots"][0].get("degraded") for a in al2]
    check("pool exhaustion is stamped, not hidden", degs.count("pool_exhausted") == 2, str(degs))
    # poor match must gate on RELEVANCE, not on free suitability points
    bad = {"pool_key": "p", "candidates": [cand("z", "datadog", ["kubernetes", "pod"], 0)],
           "external_candidates": []}
    n = ma.allocate(bad, [groups[0]], result)[0]["tracking_metric"]["metric_set"]["slots"][0]
    check("an unrelated north-star is stamped poor_match", n.get("degraded") == "poor_match",
          f"deg={n.get('degraded')} rel={n.get('relevance')}")
    good = ma.allocate(pool, [groups[0]], result)[0]["tracking_metric"]["metric_set"]["slots"][0]
    check("a related north-star is NOT stamped", good.get("degraded") is None)
    # value-less candidates can never win a slot (they would make Measure unlockable)
    nullc = cand("n1", "mixpanel", ["checkout"], 0)
    nullc["metric"]["value"] = None
    check("value-less candidates are filtered out",
          ma._usable({"candidates": [nullc]}) == [])

    # ── MEASUREMENT IDENTITY. A rate and its complement are ONE number seen twice; a third event
    # over the same base is a genuinely different metric. Keying identity on the denominator alone
    # conflated them and silently dropped legitimate supporting metrics; keying exclusivity on
    # candidate_id let a mirror pair pose as two distinct north-stars across a split.
    def _rate(cid, num, den, terms, rank):
        return {"candidate_id": cid,
                "spec": {"numerator": {"integration": "mixpanel", "events": num},
                         "denominator": {"integration": "mixpanel", "events": den},
                         "type": "rate"},
                "metric": {"metric_name": cid, "value": 0.5, "value_display": "50%", "type": "rate"},
                "suitability": {"level": "suitable"},
                "facets": {"integration": "mixpanel", "outcome": "failure_rate",
                           "terms": terms, "pool_rank": rank}}
    D = ["Purchase", "Checkout Failed"]
    succ = _rate("succ", ["Purchase"], D, ["checkout", "purchase"], 0)
    fail = _rate("fail", ["Checkout Failed"], D, ["checkout", "failed"], 1)
    cart = _rate("cart", ["Add to Cart"], D, ["cart", "checkout"], 2)
    check("a rate and its complement are recognised as one measurement", ma._is_mirror(succ, fail))
    check("a different event over the same base is NOT a mirror", not ma._is_mirror(succ, cart))
    check("identity distinguishes different numerators", ma._ident(succ) != ma._ident(cart))
    one = ma.allocate({"pool_key": "p", "candidates": [succ, fail, cart], "external_candidates": []},
                      [{"label": "A", "hyp_ids": ["H1"]}],
                      {"hypotheses": [{"id": "H1", "statement": "checkout failing badly"}]})
    ids = [s.get("candidate_id") for s in one[0]["tracking_metric"]["metric_set"]["slots"]
           if s.get("candidate_id")]
    check("a mirror pair is never both selected for one initiative",
          not ({"succ", "fail"} <= set(ids)), str(ids))
    check("a genuinely different metric over the same base survives", "cart" in ids, str(ids))
    two = ma.allocate({"pool_key": "p", "candidates": [succ, fail], "external_candidates": []},
                      [{"label": "A", "hyp_ids": ["H1"]}, {"label": "B", "hyp_ids": ["H2"]}],
                      {"hypotheses": [{"id": "H1", "statement": "checkout failing"},
                                      {"id": "H2", "statement": "checkout purchases"}]})
    check("a mirror pair cannot pose as two distinct north-stars across a split",
          any(a["tracking_metric"]["metric_set"]["slots"][0].get("degraded") == "pool_exhausted"
              for a in two))


def main():
    print("=" * 72)
    print("Phase 2 verification — snapshot at creation, evidence, alignment, metrics")
    print("=" * 72)
    for fn in (g1_catalog_frozen, g2_catalog_preferred_on_read, g3_alignment_truth,
               g4_generator_avoids_ruled_out, g5_cards_at_create, g6_split_allocates,
               g7_no_regeneration, g8_metric_allocation):
        try:
            fn()
        except Exception as e:                                        # noqa: BLE001
            FAILS.append(f"{fn.__name__} raised")
            print(f"  FAIL {fn.__name__} raised {type(e).__name__}: {e}")
    print("=" * 72)
    print(f"{CHECKS[0]} checks, {len(FAILS)} failed")
    if FAILS:
        for f in FAILS:
            print("   -", f)
        return 1
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
