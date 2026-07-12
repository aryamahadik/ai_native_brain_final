"""Fast regression checks for the investigation telemetry boundary.

Run: ``python3 -m brain.read.golden_telemetry_contract``.
These are deliberately DB-free: a generic ``events`` stream must never turn an
engineering audit record into a business outcome, while normal analytics and a
well-shaped custom connector remain supported.
"""
from datetime import datetime, timezone
import sys

from . import events, synthesize, measure, investigate_all


class _KG:
    def __init__(self):
        self.signals = {
            "gh": {
                "integration": "github", "stream": "events",
                "structured_fields": {"type": "PushEvent", "actor": {"id": "dev-1"}},
            },
            "stripe_customer": {
                "integration": "stripe", "stream": "events",
                "structured_fields": {"type": "customer.updated", "data": {"object": {
                    "name": "Pro billing", "currency": "usd"}}},
            },
            "analytics": {
                "integration": "mixpanel", "stream": "events",
                "structured_fields": {"event": "Checkout Failed", "distinct_id": "u-7",
                                      "status": "failed"},
            },
            "custom": {
                "integration": "storefront_custom", "stream": "events",
                "structured_fields": {"event_type": "Order Paid", "customer_id": "c-9",
                                      "outcome": "succeeded", "order_id": "o-2"},
            },
        }

    def signal_timestamp(self, _sid):
        return datetime(2026, 7, 1, tzinfo=timezone.utc)


def main():
    kg = _KG()
    eligible = set(events._event_signal_ids(kg))
    fails = []

    def check(name, value):
        print(("PASS  " if value else "FAIL  ") + name)
        if not value:
            fails.append(name)

    check("GitHub audit events are excluded", "gh" not in eligible)
    check("Stripe customer-update webhook is excluded", "stripe_customer" not in eligible)
    check("Mixpanel product event is accepted", "analytics" in eligible)
    check("Well-shaped unknown connector is accepted", "custom" in eligible)
    audit = events.telemetry_contract_summary(kg)
    check("audit exposes rejected engineering role", audit.get("rejected", {}).get("source_role:engineering") == 1)
    check("audit exposes exactly two eligible business records", audit.get("eligible_records") == 2)

    weak = synthesize._causal_evidence_gate({"event_scan": {}}, 0.20, False, None)
    direct = synthesize._causal_evidence_gate({"event_scan": {}}, 0.80, True, None)
    check("weak causal chain becomes hypothesis only", weak.get("status") == "hypothesis_only")
    check("directly grounded qualitative cause remains possible", direct.get("status") == "verified")

    skipped_measure = measure.run(None, {}, {}, [], event_scan=None)
    check("M0 is not mislabelled as a measurement", not skipped_measure["measured"]
          and skipped_measure["skip_reason"] == "no_eligible_business_telemetry")

    em = investigate_all.Emitter(stream=False)
    withheld = {
        "causal_status": "hypothesis_only",
        "grounding": {"causal_gate_reasons": ["no valid outcome telemetry", "weak chain"]},
    }
    investigate_all._emit_causal_gate_trace(
        em, withheld,
        {"hypotheses": [{"id": "H1", "statement": "Candidate cause", "evidence_for": ["F1"]}]},
        {"summary": "speculative graph prose", "steps": [{"tool": "search", "input": {}}]},
        {"missing_data": "outcome series"},
    )
    cards = {e["stage"]: e for e in em.events if e.get("type") == "stage"}
    check("withheld verdict rewrites the hypothesis trace", cards.get("hypothesize", {}).get("title")
          == "Candidate explanations — causal verdict withheld")
    check("rewritten trace labels candidates unverified", cards.get("hypothesize", {}).get("detail", {})
          .get("hypotheses", [{}])[0].get("assessment") == "unverified")

    print(f"\n{'ALL PASS' if not fails else f'{len(fails)} FAILURE(S): ' + ', '.join(fails)}")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
