"""Phase-7b deterministic proof — causal correctness + bookkeeping. Mocked LLM/embedder (fast).
Run: READ_TRAVERSAL_V2=1 python3 -m brain.read._phase7b_proof
Proves: WS7 prelim IDs namespaced P# (no collision with verdict H#); WS3 per-link verify drops
coincidental + caps causal to literal-text edges; WS8 distinct-content dedupes echoed sources;
WS9b coverage reconciler clears a gap the answer addresses."""
import os
os.environ.setdefault("READ_TRAVERSAL_V2", "1")

from brain import config
config.TRAVERSAL_V2 = True

# ── WS7: preliminary hypotheses are P# (fallback path, no LLM) ────────────────────
from brain.read import scope
scope.llm.complete_safe = lambda *a, **k: None     # force the deterministic fallback frame
hyps = scope.prelim_hypotheses("why are checkouts dropping?", ["q1"], ["checkout"], ["promo"])
ids = [h["id"] for h in hyps]
print("WS7 prelim IDs:", ids)
assert all(i.startswith("P") for i in ids), "prelim theories must be P# (not H#)"
print("✓ WS7 — prelim P# never collides with the verdict's H# (no 'H1 refuted + H1 likely')\n")

# ── WS3: per-link causal verify — drop coincidental, cap causal to literal-text edges ──
from brain.read import ccb
ccb.llm.have_keys = lambda: True
ccb.llm.complete_safe = lambda *a, **k: {"verdicts": {"0": "causal", "1": "coincidental", "2": "causal"}}
steps = [
    {"order": 0, "from": {"label": "commit"}, "to": {"label": "v2.2.1"}, "edge": "REFERENCES",
     "kind": "hard", "evidence_span": "fixed in", "confidence": 0.8},
    {"order": 1, "from": {"label": "sizing chart"}, "to": {"label": "hoodie"}, "edge": "SHARED_ENTITY",
     "kind": "correlational", "evidence_span": None, "confidence": 0.2},
    {"order": 2, "from": {"label": "promo"}, "to": {"label": "charge"}, "edge": "MENTIONS",
     "kind": "correlational", "evidence_span": None, "confidence": 0.5},
]
out = ccb._ai_verify_links("why checkouts drop", steps, "v2.2.1 broke promo")
kept = [(s["from"]["label"], s["kind"], s.get("verified")) for s in out]
print("WS3 kept links:", kept)
assert len(out) == 2, "coincidental link (sizing→hoodie) must be dropped"
assert out[0]["verified"] == "causal" and out[0]["kind"] == "hard", "REFERENCES link can be causal"
assert out[1]["verified"] == "correlational", "MENTIONS 'causal' verdict downgraded (no literal text)"
print("✓ WS3 — coincidental dropped; causal only on literal-text edges (no upgrade)\n")

# ── WS8: distinct-content dedupes echoed canned sentences ────────────────────────
from brain.read import reconcile, coverage
class _KG:
    signals = {
        "a": {"normalized_text": "checkout success rate fell from 92% to 61% after v2.2.1v"},
        "b": {"normalized_text": "checkout success rate fell from 92% to 61% after v2.2.1v"},  # echo
        "c": {"normalized_text": "checkout success rate fell from 92% to 61% after v2.2.1v"},  # echo
        "d": {"normalized_text": "promo validation error thrown at checkout.validatepromocode"},
    }
    def label(self, n): return ""
dc = coverage._distinct_content(_KG(), ["a", "b", "c", "d"])
print(f"WS8 distinct_content: {dc} (4 records, but only 2 distinct findings)")
assert dc == 2, "echoed sentence counts once → 2 distinct, not 4"
print("✓ WS8 — corroboration counts distinct findings, not echoes (no inflated '18 sources')\n")

# ── WS9b: coverage reconciler clears a gap the answer addresses ───────────────────
gaps = [{"kind": "subquestion", "label": "which customers are affected and how many"},
        {"kind": "subquestion", "label": "what is the root architecture of the billing service"}]
ledger = {"telemetry": {"distinct_actors": 180, "failure_actor_count": 164}, "timeline_span": None}
rc = reconcile.reconcile_coverage(gaps, "180 distinct users hit a failure.", ledger,
                                  embed_fn=lambda xs: [None] * len(xs))   # no embedder → ledger-only
print("WS9b cleared:", [g["label"][:30] for g in rc["cleared"]])
print("WS9b still open:", [g["label"][:30] for g in rc["still_open"]])
assert len(rc["cleared"]) == 1 and "how many" in rc["cleared"][0]["label"]
assert len(rc["still_open"]) == 1
print("✓ WS9b — a gap the answer addresses (counts) is CLEARED; the genuine gap stays open")

print("\n✅ PHASE 7b (WS3 · WS7 · WS8 · WS9b) VERIFIED")
