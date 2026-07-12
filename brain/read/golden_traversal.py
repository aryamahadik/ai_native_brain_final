"""DB-free regression checks for R4 hybrid graph traversal.

Run: ``python3 -m brain.read.golden_traversal``.
The checks prove the upgrade is recall-only: structural PPR candidates are retained,
literal text units and dynamically planned integrations can be added, and no scoring
or evidence gate is bypassed here.
"""
import sys

from . import ppr


class _KG:
    def __init__(self):
        self.nodes = {sid: {"node_type": "signal"} for sid in ("ppr", "semantic", "literal", "reserve")}
        self.signals = {
            "ppr": {"integration": "github", "normalized_text": "release note"},
            "semantic": {"integration": "notion", "normalized_text": "conversion discussion"},
            "literal": {"integration": "jira", "normalized_text": "checkout promo validation failed"},
            "reserve": {"integration": "stripe", "normalized_text": "payment intent requires payment method"},
        }
        self._cosine = {"ppr": 0.50, "semantic": 0.90, "literal": 0.61, "reserve": 0.82}

    def is_signal(self, sid):
        return sid in self.nodes

    def label(self, sid):
        return self.signals[sid]["normalized_text"]

    def cosine_to(self, _qvec, sid):
        return self._cosine[sid]

    def signals_for_integration(self, integration):
        return {sid for sid, s in self.signals.items() if s["integration"] == integration}

    def topk_signals(self, _qvec, k, restrict=None):
        ids = set(restrict or self.signals)
        return [(sid, self._cosine[sid]) for sid in sorted(ids, key=lambda x: (-self._cosine[x], x))[:k]]


def main():
    fails = []

    def check(name, condition):
        print(("PASS  " if condition else "FAIL  ") + name)
        if not condition:
            fails.append(name)

    kg = _KG()
    ranked, trace = ppr._hybrid_fuse(
        kg,
        {"query": "checkout promo", "query_emb": object(), "recall_universe": {"semantic", "literal"}},
        [("ppr", 1.0)],
        priority_integrations=["stripe"],
    )
    ids = {sid for sid, _ in ranked}
    check("structural PPR candidate is retained", "ppr" in ids)
    check("literal text-unit candidate is admitted", "literal" in ids)
    check("planned-integration reserve is admitted", "reserve" in ids)
    check("fusion records lexical receipt", trace["lexical_matches"] >= 1)
    check("fusion remains bounded and explainable", trace["mode"] == "ppr+semantic+lexical-rrf"
          and trace["final_candidates"] == len(ranked))

    print(f"\n{'ALL PASS' if not fails else f'{len(fails)} FAILURE(S): ' + ', '.join(fails)}")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
