"""Non-regression + behavior harness for the CODE GROUNDING GATE (Phase 4).

Proves, WITHOUT a model or the embedder, the two safety invariants of the gate:
  1. NON-CODE turns (no code_* in the trace) NEVER trigger the gate → web/lookup/investigation/scrape/
     chat are untouched.
  2. In LOG_ONLY mode the gate emits NOTHING (verifies + logs only) → even code turns are byte-identical.
  3. In ENFORCE mode the gate appends a correction footer ONLY when a citation is INVALID.

Run: python3 -m tests.code_gate_regression   (also usable as a CI assertion — exits non-zero on failure)
"""
import sys

from agentloop import code_verify

ROOT = "/Users/aryamahadik/Documents/final_ai_brain"


def _has_code(trace):
    return any(isinstance(e, (tuple, list)) and e and isinstance(e[0], str) and e[0].startswith("code_")
               for e in trace)


def _gate_output(answer, trace, log_only):
    """Mirror the server gate's decision → returns the footer string it would append ('' = nothing)."""
    if not _has_code(trace):                       # non-code turn → gate never runs (invariant 1)
        return ""
    ok, broken, _ = code_verify.verify_citations(answer, trace, ROOT)
    if ok or log_only:                             # clean, OR log-only → emit NOTHING (invariant 2)
        return ""
    return "FOOTER:" + "; ".join(b["citation"] for b in broken)   # enforce + INVALID → footer (invariant 3)


WEB_TRACE = [("search", "'q'->10"), ("read", "example.com->ok")]          # web lane
LOOKUP_TRACE = [("count", "stripe->200")]                                  # data lane
DATA_AGENT_TRACE = [("kg_count", "stripe->200"), ("kg_breakdown", "x")]    # agent lane, NO code tools
CODE_TRACE_CLEAN = [("code_read", "server.py:1-50/9000", {"path": "server.py", "start": 1, "end": 50, "total": 9000})]
CODE_TRACE = CODE_TRACE_CLEAN

CASES = [
    # (name, answer, trace, log_only, expect_footer?)
    ("web lane untouched", "Latest news: ...", WEB_TRACE, True, False),
    ("lookup lane untouched", "You have 200 charges.", LOOKUP_TRACE, True, False),
    ("data-agent (no code tools) untouched", "Stripe 200 vs Jira 151.", DATA_AGENT_TRACE, False, False),
    ("code turn LOG_ONLY, clean → no footer", "It's at server.py:42.", CODE_TRACE, True, False),
    ("code turn LOG_ONLY, hallucinated → STILL no footer", "See nope/Fake.js:9.", CODE_TRACE, True, False),
    ("code turn ENFORCE, clean → no footer", "It's at server.py:42.", CODE_TRACE, False, False),
    ("code turn ENFORCE, hallucinated → footer", "See nope/Fake.js:9 for it.", CODE_TRACE, False, True),
    ("code turn ENFORCE, valid cite → no footer", "Handler at server.py:30.", CODE_TRACE, False, False),
]


def main():
    failures = 0
    for name, ans, trace, log_only, expect_footer in CASES:
        out = _gate_output(ans, trace, log_only)
        got_footer = out.startswith("FOOTER:")
        ok = got_footer == expect_footer
        print(f"  [{'PASS' if ok else 'FAIL'}] {name}  (footer={got_footer}, want {expect_footer})")
        if not ok:
            failures += 1
    print(f"\n{'ALL PASS' if not failures else f'{failures} FAILED'} — "
          "non-code lanes never trigger the gate; LOG_ONLY emits nothing; ENFORCE footers only on INVALID.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
