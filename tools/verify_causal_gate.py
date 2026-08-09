"""Gate: the R11 causal-evidence firewall admits a well-evidenced QUALITATIVE case and
still withholds a fabricated or thin one.

    PYTHONPATH=. python3 tools/verify_causal_gate.py          # structural only, no torch
    PYTHONPATH=. python3 tools/verify_causal_gate.py --nli    # + the real DeBERTa checks

WHY THIS EXISTS. A live investigation over a Jira/Slack/Confluence corpus returned the
"I cannot verify a root cause" template with THREE stated reasons. All three reduced to one
measurement — `pass_rate >= ANSWER_CAUSAL_MIN_GROUNDING` — and that measurement was taken
against the wrong premise: `_premise_for` scores a causal claim against ONE cited record,
though a causal claim is an inference over the SET a hypothesis cites. Measured, a correct
causal link scored 0.000 single-ref and 0.990 against the cited set. The only override
(`smoking_gun`) needs a version cohort, which a document corpus cannot produce, so the
qualitative path was unreachable by construction.

G1 premise construction   G2 one deficit, stated once   G3 qualitative corroboration fires
G4 the firewall still holds   G5 prior contracts preserved   G6 confidence still capped
"""
import sys

sys.path.insert(0, ".")
from brain import config                                     # noqa: E402
from brain.read import synthesize                            # noqa: E402

FAILS = []


class StubKG:
    """Stands in for the graph so this gate needs no ArcadeDB. `_premise_for` then falls
    through to the fact's own quote, which is the text a real signal node carries anyway."""

    def is_signal(self, _nid):
        return False

    def label(self, _nid):
        return ""


def check(name, ok, detail=""):
    print(("PASS  " if ok else "FAIL  ") + name + (f"   [{detail}]" if detail else ""))
    if not ok:
        FAILS.append(name)


# ── a REAL qualitative pack: documents from several tools, no telemetry at all ──────────
def qual_pack():
    facts = [
        {"ref": "F1", "source": "slack/messages", "time": None,
         "label": "upgrade fee is hardcoded to usd in the checkout component",
         "quote": "just noticed the upgrade fee is hardcoded to usd in the checkout "
                  "component. uk users are confused"},
        {"ref": "F2", "source": "jira/issues", "time": None,
         "label": "the $49 upgrade fee is showing as $79 on the mobile web checkout",
         "quote": "the $49 upgrade fee is showing as $79 on the mobile web checkout"},
        {"ref": "F3", "source": "intercom/conversations", "time": None,
         "label": "my hsa card was declined at checkout",
         "quote": "my hsa card was declined at checkout ... it's valid and has funds"},
        {"ref": "F4", "source": "confluence/pages", "time": None,
         "label": "convert upgrade fee to member local currency before charging",
         "quote": "convert upgrade fee to member local currency before charging (2025-02-20)"},
    ]
    return {"facts": facts, "ref_to_id": {f["ref"]: f"n{i}" for i, f in enumerate(facts, 1)},
            "event_premise": {}, "event_facts": [], "event_scan": {}}


CHAIN = [{"claim": "The upgrade fee is hardcoded to USD in the checkout component.", "cite": "F1"},
         {"claim": "Users were shown an incorrect upgrade fee amount on mobile web.", "cite": "F2"},
         {"claim": "Valid cards are being declined at checkout.", "cite": "F3"},
         {"claim": "The hardcoded USD amount causes non-US cards to be declined.", "cite": "F4"}]

# One tool only — corroboration must NOT fire on a single source echoing itself.
ONE_SOURCE = [dict(r, cite=f"F{i}") for i, r in enumerate(CHAIN, 1)]


def one_source_pack():
    p = qual_pack()
    for f in p["facts"]:
        f["source"] = "jira/issues"
    return p


# ── G1 · premise construction ───────────────────────────────────────────────────────────
def g1():
    pack, kg = qual_pack(), StubKG()
    cited = ["F1", "F2", "F3", "F4"]
    prem = synthesize._chain_premise("F1", cited, pack, kg, config.ANSWER_NLI_PREMISE_CHARS)
    own = synthesize._premise_for("F1", pack, kg)
    check("G1 premise leads with the claim's OWN cited record",
          prem.startswith(own[:40]) and len(own) > 0)
    check("G1 premise carries the other records the hypothesis cites",
          all(k in prem for k in ("79", "declined", "local currency")))
    check("G1 premise is bounded by the answer budget",
          len(prem) <= config.ANSWER_NLI_PREMISE_CHARS)
    tight = synthesize._chain_premise("F1", cited, pack, kg, 60)
    check("G1 truncation drops corroboration, never the cited record",
          len(tight) <= 60 and tight.startswith(own[:30]))
    check("G1 the write path's calibrated truncation is untouched",
          config.NLI_MAX_CHARS == 400,
          f"NLI_MAX_CHARS={config.NLI_MAX_CHARS}")


# ── G2 · one deficit, stated once ───────────────────────────────────────────────────────
def g2():
    # The exact live failure: qualitative pack, nothing entailed.
    v = synthesize._causal_evidence_gate(qual_pack(), 0.0, False, None, CHAIN)
    check("G2 an ungrounded chain is still withheld", v["status"] == "hypothesis_only")
    joined = " ".join(v["reasons"]).lower()
    check("G2 the redundant path/chain restatement is gone",
          "hypothesis-ledger causal path" not in joined, f"{len(v['reasons'])} reason(s)")
    check("G2 the grounding deficit is stated at most once",
          sum(1 for r in v["reasons"] if "entailed" in r.lower()) <= 1)
    check("G2 the deficit names the threshold the reader must clear",
          "needed" in joined)


# ── G3 · qualitative corroboration fires ────────────────────────────────────────────────
def g3():
    ok, detail = synthesize._qualitative_corroboration(qual_pack(), CHAIN, 0.50)
    check("G3 corroboration fires on multi-tool documentary evidence", ok, str(detail))
    v = synthesize._causal_evidence_gate(qual_pack(), 0.50, False, None, CHAIN)
    check("G3 a corroborated qualitative case now reaches a verdict",
          v["status"] == "verified", str(v.get("verified_by")))
    check("G3 the verdict records WHICH route allowed it",
          "independent tools" in str(v.get("verified_by", "")))


# ── G4 · the firewall still holds ───────────────────────────────────────────────────────
def g4():
    # Nothing entailed at all -> withheld, however many documents corroborate.
    ok, _ = synthesize._qualitative_corroboration(qual_pack(), CHAIN, 0.0)
    check("G4 zero entailment is never rescued by corroboration", not ok)
    ok, _ = synthesize._qualitative_corroboration(qual_pack(), CHAIN, None)
    check("G4 an unmeasurable chain is never rescued", not ok)
    # A single tool echoing itself is not corroboration.
    ok, _ = synthesize._qualitative_corroboration(one_source_pack(), ONE_SOURCE, 0.50)
    check("G4 one tool repeating itself is not corroboration", not ok)
    # Too few records.
    ok, _ = synthesize._qualitative_corroboration(qual_pack(), CHAIN[:2], 0.50)
    check("G4 a two-record path is not corroboration", not ok)
    # Model prose with no source record behind it (E-refs only, no F).
    ok, _ = synthesize._qualitative_corroboration(
        qual_pack(), [{"claim": "x", "cite": "E1"}] * 5, 0.90)
    check("G4 telemetry-only refs cannot stand in for source records", not ok)
    # A pack with no facts cannot corroborate.
    ok, _ = synthesize._qualitative_corroboration({"facts": []}, CHAIN, 0.90)
    check("G4 an empty pack cannot corroborate", not ok)


# ── G8 · an unresolvable premise is UNMEASURABLE, not refuted ───────────────────────────
def g8():
    pack, kg = qual_pack(), StubKG()
    # A pack whose refs resolve to NO retrievable source text. This is what produced the live
    # "only 0% of the causal claim chain was NLI-entailed": _premise_for returns "",
    # entailment_scores maps an empty premise to exactly 0.0, and the old loop counted that
    # as a checked-and-failed claim.
    blind = {"facts": [{"ref": f["ref"], "source": f["source"], "label": "", "quote": ""}
                       for f in pack["facts"]],
             "ref_to_id": pack["ref_to_id"], "event_premise": {}, "event_facts": [],
             "event_scan": {}}
    rows, checked, entailed, pr, unmeasured = synthesize._nli_gate_chain(CHAIN, blind, kg)
    check("G8 unresolvable premises are excluded from the denominator", checked == 0,
          f"checked={checked}")
    check("G8 they are counted and reported as unmeasured", unmeasured == len(CHAIN),
          f"unmeasured={unmeasured}")
    check("G8 no measurement is reported as a rate of zero", pr is None, f"pass_rate={pr}")
    check("G8 each unmeasured row is flagged for the reader",
          all(r["unmeasured"] and r["entailed"] is None for r in rows))
    v = synthesize._causal_evidence_gate(blind, pr, False, None, CHAIN,
                                         checked=checked, unmeasured=unmeasured)
    check("G8 an untestable chain is still withheld", v["status"] == "hypothesis_only")
    joined = " ".join(v["reasons"]).lower()
    check("G8 the reason says NOT VERIFIABLE, not 'entailed 0%'",
          "could not be retrieved" in joined and "0%" not in joined, v["reasons"][0][:70])

    # NOTE: with a cited-SET premise, one record carrying text makes every claim on the path
    # measurable — that is correct, the claims are scored against the evidence the hypothesis
    # actually cites. So the thin case is a chain with only ONE claim, not a pack with one
    # populated fact.
    #
    # The opposite risk this fix creates: excluding unmeasurable claims from the denominator
    # means a lone entailed claim would otherwise read as a perfect 100%.
    rows, checked, entailed, pr, unmeasured = synthesize._nli_gate_chain(CHAIN[:1], pack, kg)
    check("G8 a one-claim chain is MEASURED (not silently unmeasured)",
          checked == 1 and unmeasured == 0, f"checked={checked} unmeasured={unmeasured}")
    # Force a perfect rate so this proves the FLOOR is what withholds the verdict, not a low
    # score — otherwise the check would pass for the wrong reason.
    v = synthesize._causal_evidence_gate(pack, 1.0, True, None, CHAIN[:1],
                                         checked=1, unmeasured=0)
    check("G8 a 100% rate over ONE claim cannot carry a causal verdict",
          v["status"] == "hypothesis_only", f"pass_rate=1.0 checked=1")
    # ...and the floor must not fire once enough claims really were measured.
    v = synthesize._causal_evidence_gate(qual_pack(), 0.75, True, None, CHAIN,
                                         checked=4, unmeasured=0)
    check("G8 the floor does not block a genuinely measured chain",
          v["status"] == "verified", str(v.get("verified_by")))


# ── G5 · prior contracts preserved ──────────────────────────────────────────────────────
def g5():
    weak = synthesize._causal_evidence_gate({"event_scan": {}}, 0.20, False, None)
    direct = synthesize._causal_evidence_gate({"event_scan": {}}, 0.80, True, None)
    check("G5 weak causal chain remains hypothesis only", weak["status"] == "hypothesis_only")
    check("G5 directly grounded qualitative cause remains possible",
          direct["status"] == "verified")
    rich = synthesize._causal_evidence_gate(
        {"event_scan": {"evidence_contract": {"eligible_for_business_metrics": True}}},
        1.0, True, None, [{"claim": "c", "cite": "F2"}, {"claim": "c", "cite": "E2"}])
    check("G5 the telemetry-eligible grounded path still verifies", rich["status"] == "verified")


# ── G6 · confidence is still capped ─────────────────────────────────────────────────────
def g6():
    # A qualitative pack has no version cohort, so structural confidence must stay None and
    # the causal cap must never hand a document-only case a "high" label by this route.
    check("G6 a document-only pack yields no structural confidence",
          synthesize._structural_confidence(qual_pack()) is None)
    check("G6 corroboration does not set the telemetry smoking-gun flag",
          synthesize._causal_evidence_gate(qual_pack(), 0.50, False, None, CHAIN)["smoking_gun"]
          is False)


# ── G7 · the real model (opt-in: loads DeBERTa) ─────────────────────────────────────────
def g7():
    from brain import verifier
    pack, kg = qual_pack(), StubKG()
    cited = ["F1", "F2", "F3", "F4"]
    claims = [(r["cite"], r["claim"]) for r in CHAIN]
    single = verifier.entailment_scores(
        [(synthesize._premise_for(c, pack, kg), t) for c, t in claims])
    setp = verifier.entailment_scores(
        [(synthesize._chain_premise(c, cited, pack, kg, config.ANSWER_NLI_PREMISE_CHARS), t)
         for c, t in claims], max_chars=config.ANSWER_NLI_PREMISE_CHARS)
    thr = config.ANSWER_NLI_ENTAIL_MIN
    r_single = sum(1 for s in single if s >= thr) / len(single)
    r_set = sum(1 for s in setp if s >= thr) / len(setp)
    print(f"      single-ref pass_rate={r_single:.2f}   cited-set pass_rate={r_set:.2f}")
    check("G7 the cited-set premise recovers true claims the single ref cannot",
          r_set > r_single, f"{r_single:.2f} -> {r_set:.2f}")
    # Fabrications that RECOMBINE real entities are the real risk of a wider premise.
    fabs = ["The checkout outage was caused by an expired TLS certificate.",
            "The $79 upgrade fee was refunded to all affected members.",
            "The local-currency fix was deployed and resolved all declines.",
            "The upgrade fee is hardcoded to EUR in the checkout component."]
    fs = verifier.entailment_scores(
        [(synthesize._chain_premise("F1", cited, pack, kg, config.ANSWER_NLI_PREMISE_CHARS), f)
         for f in fabs], max_chars=config.ANSWER_NLI_PREMISE_CHARS)
    admitted = [f for f, s in zip(fabs, fs) if s >= thr]
    check("G7 the wider premise admits no fabrication", not admitted,
          f"{len(admitted)}/{len(fabs)} admitted")
    check("G7 a long premise does not error the model", all(isinstance(s, float) for s in setp))


if __name__ == "__main__":
    for fn in (g1, g2, g3, g4, g5, g6, g8):
        fn()
    if "--nli" in sys.argv:
        g7()
    else:
        print("SKIP  G7 real-model checks (pass --nli to run; loads DeBERTa)")
    print(f"\n{'ALL PASS' if not FAILS else f'{len(FAILS)} FAILURE(S): ' + ', '.join(FAILS)}")
    sys.exit(1 if FAILS else 0)
