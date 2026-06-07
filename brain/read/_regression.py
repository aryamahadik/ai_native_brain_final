"""WS6 — read-path regression harness (Phase 7c): the CI lock over every defect-replay proof.

Runs each phase's deterministic proof as an isolated subprocess and reports pass/fail; exits
non-zero on any failure. Two tiers:
  • FAST  (no KG / no live LLM): invariants + 7a + 7b logic — runs in seconds, the commit gate.
  • FULL  (needs atmos_kg + embedder): + 2 / 3 / 4 / 6 / 7c — the nightly/真 gate.

Run:  READ_TRAVERSAL_V2=1 python3 -m brain.read._regression          # fast
      READ_TRAVERSAL_V2=1 python3 -m brain.read._regression --full   # + KG proofs
"""
import os
import subprocess
import sys

FAST = [
    ("invariants (TEST_MODE structural)", "brain.read.invariants"),
    ("7a accuracy core + quick fixes",    "brain.read._phase7a_proof"),
    ("7b causal correctness + bookkeeping", "brain.read._phase7b_proof"),
]
FULL = [
    ("2 AI-plan band",        "brain.read._phase2_proof"),
    ("3 telemetry & money",   "brain.read._phase3_proof"),
    ("4 causal chain",        "brain.read._phase4_proof"),
    ("6 adaptive re-query",   "brain.read._phase6_proof"),
    ("7c event-time + discipline", "brain.read._phase7c_proof"),
]


def _run(name, mod, env):
    try:
        r = subprocess.run([sys.executable, "-m", mod], env=env,
                           capture_output=True, text=True, timeout=400)
        ok = r.returncode == 0
        print(f"  {'✓' if ok else '✗'} {name}")
        if not ok:
            tail = (r.stderr or r.stdout or "").strip().splitlines()[-4:]
            for ln in tail:
                print(f"        {ln}")
        return ok
    except Exception as e:
        print(f"  ✗ {name}: {e}")
        return False


def main():
    full = "--full" in sys.argv
    env = {**os.environ, "READ_TRAVERSAL_V2": "1",
           "BRAIN_DB": os.environ.get("BRAIN_DB", "atmos_kg")}
    suite = FAST + (FULL if full else [])
    print(f"=== read-path regression ({'FULL' if full else 'FAST'}) — {len(suite)} suites ===")
    results = [_run(name, mod, env) for name, mod in suite]
    passed = sum(results)
    print(f"\n{passed}/{len(results)} suites passed"
          + ("" if not full else " (full)"))
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
