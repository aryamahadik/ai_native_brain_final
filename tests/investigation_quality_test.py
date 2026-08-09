"""Fast regression checks for evidence-proportional investigation synthesis.

Run with ``PYTHONPATH=. python3 tests/investigation_quality_test.py``. These tests are
deliberately model- and database-free: they lock the writer contract and causal-gate
selection semantics that prevent a rich investigation from becoming a cited one-liner.
"""
import unittest
from unittest.mock import patch

from brain.read import detective, synthesize


def _rich_pack():
    facts = [
        {"ref": f"F{i}", "source": "test/records", "label": f"release record {i}",
         "quote": "", "time": None}
        for i in range(1, 9)
    ]
    return {
        "facts": facts,
        "ref_to_id": {f["ref"]: f"n{i}" for i, f in enumerate(facts, 1)},
        "event_premise": {
            "E1": "120 affected events were measured in the incident window.",
            "E2": "Version release-42 failed 80 of 100 classified events.",
            "E3": "The comparison version failed 0 of 100 classified events.",
        },
        "event_facts": [
            {"ref": "E1", "line": "120 affected events were measured in the incident window."},
            {"ref": "E2", "line": "Version release-42 failed 80 of 100 classified events."},
            {"ref": "E3", "line": "The comparison version failed 0 of 100 classified events."},
        ],
    }


class InvestigationQualityTests(unittest.TestCase):
    def test_rich_evidence_rejects_a_cited_one_paragraph_summary(self):
        pack = _rich_pack()
        short = (
            "Medium confidence: the release was the likely driver because errors followed it (F1). "
            "It happened after the deploy (F2), and telemetry shows impact (E1)."
        )
        ok, reasons, contract = synthesize._narrative_quality(short, pack)
        self.assertFalse(ok)
        self.assertTrue(contract["rich"])
        self.assertTrue(any("too short" in reason for reason in reasons))

    def test_rich_evidence_accepts_an_adaptive_full_investigation_without_fixed_headers(self):
        pack = _rich_pack()
        body = (
            "Medium confidence: the release is the leading driver because the failure mechanism "
            "appears after the change and aligns with the measured outcome (F1) (F2) (E1). "
            "Before the release, the comparable workflow was stable; after it, the incident window "
            "contains the reported failures, so the temporal order supports the proposed mechanism "
            "without proving every individual event (F3) (F4) (E2). "
            "The causal account remains bounded: a correlated configuration change or a separate "
            "dependency incident could break this interpretation, and the missing request traces "
            "would distinguish those alternatives (F5) (F6) (E3). "
        )
        # Long prose is intentional: the contract measures substantive reasoning, not headings.
        full = body * 9 + "The remaining evidence is consistent with this limited conclusion (F7) (F8)."
        ok, reasons, _ = synthesize._narrative_quality(full, pack)
        self.assertTrue(ok, reasons)

    def test_causal_gate_uses_the_winning_hypothesis_path_not_unrelated_context(self):
        pack = _rich_pack()
        primary = {"evidence_for": ["F2", "E2"]}
        chain = synthesize._primary_evidence_chain(primary, pack)
        self.assertEqual([row["cite"] for row in chain], ["F2", "E2"])
        verdict = synthesize._causal_evidence_gate(
            {"event_scan": {"evidence_contract": {"eligible_for_business_metrics": True}}},
            1.0, True, None, chain,
        )
        self.assertEqual(verdict["status"], "verified")

    def test_writer_selection_is_not_checkout_specific(self):
        error = detective._beat_kind({"source": "sentry/errors", "label": "CheckoutWorker timeout"})
        metric = detective._beat_kind({"source": "datadog/metrics", "label": "Activation completion rate dropped"})
        self.assertEqual(error, "error")
        self.assertEqual(metric, "metric")

    def test_version_mention_is_not_mistaken_for_a_deployment_artifact(self):
        symptom = detective._beat_kind({
            "source": "github/issues", "label": "Conversion dropped after version 2.4.0",
        })
        release = detective._beat_kind({
            "source": "github/releases", "label": "Released version 2.4.0 with a new auth handler",
        })
        self.assertEqual(symptom, "metric")
        self.assertEqual(release, "deploy")

    def test_fallback_surfaces_pre_trigger_conflict_and_never_falsely_rules_out(self):
        pack = {
            "facts": [
                {"ref": "F1", "source": "support/tickets", "label": "checkout failures reported",
                 "quote": "", "time": "2026-05-16T17:27:00"},
                {"ref": "F2", "source": "github/commits", "label": "refactored validation handler",
                 "quote": "", "time": "2026-05-20T11:23:00"},
                {"ref": "F3", "source": "support/tickets", "label": "gateway decline reported",
                 "quote": "", "time": "2026-05-25T06:21:00"},
            ],
            "timeline": [],
        }
        answer = detective.build_expanded_narrative(
            pack, "Why are checkouts dropping?", "A validation regression is the leading driver.",
            hypotheses=[
                {"id": "H1", "statement": "A validation regression is the leading driver.",
                 "assessment": "likely", "evidence_for": ["F2", "(F3)"], "evidence_against": []},
                {"id": "H2", "statement": "A payment provider issue is the cause.",
                 "assessment": "ruled_out", "evidence_for": ["F3"], "evidence_against": []},
            ],
            debate_out={"confidence": "medium", "counter_evidence": [
                "Shipping delays and return policy issues may affect conversion.",
                "The dated rollout timestamp is missing.",
            ], "missing_data": "Request traces are needed."},
        )
        self.assertIn("## Temporal limitation", answer)
        self.assertIn("precedes the dated candidate trigger", answer)
        self.assertIn("(F2) (F3)", answer)
        self.assertIn("Unsupported By The Current Evidence", answer)
        self.assertNotIn("Shipping delays", answer)

    def test_only_actual_counter_evidence_reaches_the_falsifier_section(self):
        kept = detective._relevant_counter_evidence([
            "Promo eligibility check throwing 500 at checkout.",
            "A promo-code issue predates the rollout, so this may be a separate contributor.",
            "Shipping delays and return policy issues may affect conversion.",
        ], "Why are checkouts dropping?", "Promo-code validation is the leading mechanism.")
        self.assertEqual(kept, [
            "A promo-code issue predates the rollout, so this may be a separate contributor.",
        ])

    def test_outcome_correlation_cannot_upgrade_an_incomplete_causal_mechanism_to_high(self):
        pack = {
            "facts": [
                {"ref": "F1", "source": "support/tickets", "label": "checkout error reported",
                 "quote": "", "time": "2026-05-16T10:00:00"},
                {"ref": "F2", "source": "github/commits", "label": "refactored promo validation",
                 "quote": "", "time": "2026-05-20T10:00:00"},
            ],
            "event_scan": {
                "version_breakdown": [
                    {"version": "v1", "failure": 0, "success": 120, "total": 120, "failure_pct": 0},
                    {"version": "v2", "failure": 183, "success": 7, "total": 190, "failure_pct": 96.3},
                ],
                "top_errors": [{"message": "PromoValidationError", "count": 62}],
            },
        }
        cap, reasons = synthesize._causal_confidence_cap(
            pack, "PromoValidationError in promo validation caused checkout failures.")
        self.assertEqual(cap, "medium")
        self.assertTrue(any("predates" in reason for reason in reasons))
        self.assertTrue(any("33.9%" in reason for reason in reasons))
        self.assertEqual(
            synthesize._align_narrative_confidence("**High confidence.** A result.", "medium"),
            "**Medium confidence.** A result.",
        )

    def test_weak_final_draft_gets_one_grounded_repair_before_fallback(self):
        pack = _rich_pack()
        pack["event_scan"] = {"evidence_contract": {"eligible_for_business_metrics": False}}
        r8 = {
            "evidence_pack": pack,
            "primary": "H1",
            "hypotheses": [{"id": "H1", "statement": "Release regression is the likely driver.",
                              "evidence_for": ["F1", "E1"], "evidence_against": [],
                              "assessment": "likely", "rationale": ""}],
        }
        brief = "Medium confidence: a release likely caused the issue (F1) (E1)."
        complete = (
            "Medium confidence: the release is the leading driver because the mechanism appears after "
            "the change and matches the observed impact (F1) (F2) (E1). Before the release the comparable "
            "flow was stable, while later evidence records the failure pattern (F3) (F4) (E2). The causal "
            "account is still bounded because a configuration change could break this explanation; missing "
            "request traces would change the conclusion (F5) (F6) (E3). "
        ) * 9
        complete += "\n```casefile\n{\"verdict\": \"Release regression is the likely driver.\", \"confidence\": \"medium\", \"ref_classes\": {\"F1\": \"causal\", \"E1\": \"impact\"}}\n```"
        calls = []

        class KG:
            def is_signal(self, _node_id):
                return False

            def label(self, _node_id):
                return ""

        def fake_complete(*args, **kwargs):
            calls.append(args[0])
            return brief if len(calls) == 1 else complete

        with patch.object(synthesize.llm, "have_keys", return_value=True), \
             patch.object(synthesize.llm, "complete_stream", side_effect=fake_complete), \
             patch.object(synthesize.verifier, "entailment_scores",
                          side_effect=lambda pairs, **kw: [1.0] * len(pairs)), \
             patch.object(synthesize.viz_mod, "chart_menu", return_value=[]):
            result = synthesize.synthesize(
                KG(), "Why did activation fall?", r8,
                {"confidence": "medium", "missing_data": "request traces", "counter_evidence": []},
            )
        self.assertEqual(len(calls), 2)
        self.assertEqual(result["case_file"]["synth_status"], "repaired")
        self.assertEqual(result["causal_status"], "verified")


if __name__ == "__main__":
    unittest.main()
