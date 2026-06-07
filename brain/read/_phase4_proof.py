"""Phase-4 deterministic proof — causal chain builder. NO LLM (AI mechanism off). Run:
    BRAIN_DB=atmos_kg READ_TRAVERSAL_V2=1 READ_CAUSAL_AI_MECHANISM=0 python3 -m brain.read._phase4_proof
Proves: (1) ccb assembles ordered grounded steps from real KG nodes; (2) each link is
classified hard/correlational by edge trust; (3) steps are time-ordered (cause→effect);
(4) causal confidence is CAPPED at medium (no REFERENCES edge) even when the debate says
high; (5) counter-evidence merges debate + hypothesis against-points; (6) empty input → None."""
import os
os.environ.setdefault("READ_TRAVERSAL_V2", "1")
os.environ.setdefault("READ_CAUSAL_AI_MECHANISM", "0")   # deterministic — no LLM

from . import graph as g, ccb, program_exec as pe

kg = g.load()

# pick real node ids: promo-code entity + a github signal + a failed stripe charge
promo = (pe.resolve_nodes(kg, "promo-code", ("entity",)) or [None])[0]
github_sig = next((sid for sid, s in kg.signals.items() if s.get("integration") == "github"), None)
stripe_sig = next((sid for sid, s in kg.signals.items()
                   if s.get("integration") == "stripe" and s.get("stream") == "charges"
                   and (s.get("structured_fields") or {}).get("status") == "failed"), None)
assert promo and github_sig and stripe_sig, "need real promo entity + github + failed stripe nodes"
print("nodes:", kg.label(github_sig)[:30], "|", kg.label(promo)[:20], "|", kg.label(stripe_sig)[:30])

# synthetic-but-real pack: a 2-hop chain github→promo (MENTIONS) → stripe (SHARED_ENTITY)
pack = {
    "graph_chains": [{
        "from_ref": "F1", "to_ref": "F3",
        "from_time": "2026-03-01T02:00:00", "to_time": "2026-03-01T05:00:00",
        "hops": [
            {"from": github_sig, "to": promo, "edge": "MENTIONS",
             "from_label": kg.label(github_sig), "to_label": kg.label(promo),
             "evidence_span": "promo code path changed"},
            {"from": promo, "to": stripe_sig, "edge": "SHARED_ENTITY",
             "from_label": kg.label(promo), "to_label": kg.label(stripe_sig),
             "evidence_span": "same promo-code entity"},
        ],
    }],
    "timeline": [
        {"id": github_sig, "time": "2026-03-01T02:00:00", "ref": "F1", "label": kg.label(github_sig), "source": "github/commits"},
        {"id": promo,      "time": "2026-03-01T03:00:00", "ref": "F2", "label": kg.label(promo), "source": "entity"},
        {"id": stripe_sig, "time": "2026-03-01T05:00:00", "ref": "F3", "label": kg.label(stripe_sig), "source": "stripe/charges"},
    ],
    "facts": [],
}
bound = {"edges": [], "nodes": [github_sig, promo, stripe_sig], "terminals": [github_sig, stripe_sig]}
r8 = {"primary": "H1", "hypotheses": [
    {"id": "H1", "statement": "The promo-code change broke checkout validation.",
     "evidence_against": ["some failures predate the change"]}]}
debate = {"confidence": "high", "counter_evidence": ["failures also seen on an earlier version"]}

chain = ccb.build(kg, "why are checkouts dropping?", pack, bound, {}, r8, debate)
print("\n✓ causal chain built:")
print("  hypothesis:", chain["hypothesis"][:70])
print("  confidence:", chain["confidence"], "(debate said HIGH; no REFERENCES edge → capped)")
print("  stats:", chain["stats"])
for s in chain["steps"]:
    print(f"   [{s['order']}] {s['kind']:13} {s['relation']:20} conf={s['confidence']} "
          f"| {s['from']['label'][:22]} -> {s['to']['label'][:22]} | t={s['from']['time']}")
print("  counter_evidence:", [(c['source'], c['note'][:40]) for c in chain["counter_evidence"]])

assert chain["confidence"] == "medium", "high must be capped to medium without a REFERENCES edge"
assert all(s["kind"] == "hard" for s in chain["steps"]), "MENTIONS + SHARED_ENTITY are hard"
times = [s["from"]["time"] for s in chain["steps"] if s["from"]["time"]]
assert times == sorted(times), "steps must be time-ordered (cause before effect)"
assert len(chain["counter_evidence"]) == 2, "counter-evidence merges debate + hypothesis"

# empty input → None (honest)
assert ccb.build(kg, "q", {"graph_chains": [], "timeline": []}, {"edges": []}, {}, {}, {}) is None
print("\n✓ empty input → None (honest)")
print("\n✅ PHASE 4 CAUSAL CHAIN VERIFIED")
