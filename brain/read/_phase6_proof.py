"""Phase-6 deterministic proof — adaptive re-query (sub-question gaps). Run:
    BRAIN_DB=atmos_kg READ_TRAVERSAL_V2=1 python3 -m brain.read._phase6_proof
Proves: (1) a sub-question with no survivor is flagged as a gap; (2) a RELEVANT unanswered
sub-question pulls grounded scoped candidates (fillable); (3) an OFF-DOMAIN sub-question pulls
~nothing (honestly recorded, never fabricated); (4) the gap is JSON-safe (no numpy emb leaks)."""
import os
os.environ.setdefault("READ_TRAVERSAL_V2", "1")
os.environ.setdefault("READ_ADAPTIVE_REQUERY", "1")

import json
from . import graph as g, critic
from .. import embedder

kg = g.load()
scope_ids = list(kg.signals.keys())[:400]
scope = {
    "sub_questions": [
        "why did promo code validation fail at checkout",
        "what is the capital of france and its weather forecast",
    ],
    "query_emb": embedder.embed(["why are checkouts dropping due to promo codes"])[0],
    "scope_signal_ids": scope_ids,
    "anchors": {"entities": []},
}

gaps = critic.subquestion_gaps(kg, [], scope)   # no survivors → both unanswered
print(f"✓ subquestion_gaps with 0 survivors → {len(gaps)} gap(s):")
for gp in gaps:
    print(f"   {gp['id']}: best_survivor_cos={gp['best']}  «{gp['label'][:50]}»")
assert len(gaps) == 2, "both sub-questions should be gaps when there are no survivors"

# candidate pull per sub-question (the re-query)
relevant = next(gp for gp in gaps if "promo" in gp["label"])
offdomain = next(gp for gp in gaps if "france" in gp["label"])
rel_cand = critic._gap_candidates(kg, "why are checkouts dropping", relevant, scope, set())
off_cand = critic._gap_candidates(kg, "why are checkouts dropping", offdomain, scope, set())
print(f"\n✓ re-query candidate pull (scoped, cosine ≥ {0.55}):")
print(f"   RELEVANT  (promo@checkout) → {len(rel_cand)} grounded candidate(s)")
print(f"   OFF-DOMAIN (france weather) → {len(off_cand)} candidate(s)")
assert len(rel_cand) > 0, "a relevant unanswered sub-question must pull grounded candidates"
assert len(off_cand) < len(rel_cand), "off-domain sub-question must pull far fewer / none"

# JSON-safety of the gap shape that reaches the frontend (no numpy emb)
clean = critic._clean_gap(relevant)
json.dumps(clean)   # raises if numpy leaked
print(f"\n✓ gap is JSON-safe for SSE: {clean}")
assert "emb" not in clean, "embedding must be stripped before leaving the loop"

print("\n✅ PHASE 6 ADAPTIVE RE-QUERY VERIFIED")
