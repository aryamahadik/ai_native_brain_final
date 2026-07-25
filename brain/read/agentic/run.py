"""run.py — CLI / importable entrypoint for the agentic investigator, drop-in compatible with
`brain.read.investigate_all`.

    python3 -m brain.read.agentic.run "why are checkouts dropping?"          # NDJSON stream
    python3 -m brain.read.agentic.run --pretty "why are checkouts dropping?" # human view

Same outer contract as `investigate_all.py` on purpose — this module is meant to be swappable
in place of it in a spawn command (`server.py` currently spawns
`python3 -u -m brain.read.investigate_all <query> [--context-file PATH]`; pointing that same
spawn at `brain.read.agentic.run` instead needs no other change):

  * `run(query, context="", stream=True, emit=None)` — same signature, same shape of final
    result dict (see `controller.run_investigation` / `tools.py`'s `finish_investigation`).
  * CLI flags: positional query words, `--context-file PATH`, `--pretty`.
  * Env contract: `BRAIN_DB` (workspace KG — resolved automatically by `KGStore`/`brain.config`
    at import time, I9), `READ_THREAD_ID` (accepted for interface parity with
    `investigate_all.py`'s per-thread event cache; this rebuild does not itself use it — see
    the honest note in the module docstring below), `READ_FORCE_ROUTE` (accepted; this module
    only implements the INVESTIGATION lane — see note below), `READ_SERVER_SPAWN` (SIGINT is
    ignored exactly like `investigate_all.main()`, since a server-spawned run is controlled by
    SIGKILL, not an external Ctrl-C).

HONEST SCOPE NOTE (read before assuming full parity)
------------------------------------------------------
This module always runs the agentic investigation lane — it does not reimplement
`investigate_all.py`'s R0 router (chat / lookup / investigation) or its event-scan telemetry
(§0k "Measured impact" / M-line sidecar), tracking-metric derivation, visualizations, or report
composer. `READ_FORCE_ROUTE` is read (so a caller that sets it does not error) but has no
effect here beyond that — every query run through this entrypoint is treated as an
investigation. `READ_THREAD_ID` is likewise read for env-contract compatibility but this
rebuild has no event-scan cache to key by it. Everything the LOCKED KERNEL actually needs —
the grounded evidence pack, hypotheses, debate, NLI-gated synthesis, confidence, causal
status — is real, not stubbed; what's out of scope is the OPTIONAL sidecars `investigate_all.py`
bolts on after those.
"""
import argparse
import os
import signal

# BUGFIX (found running this exact CLI standalone): `controller` imports `agentloop.loop`
# BEFORE it imports `brain.config` — and `agentloop.loop` drags in `webtool.providers` ->
# `webtool.config`, which reads `FIREWORKS_API_KEY = os.environ.get(...)` as a MODULE-LEVEL
# constant at IMPORT TIME with no `load_dotenv()` of its own. In the long-running chat server
# this is harmless (server.py calls `load_dotenv()` at its own top before anything else gets
# imported), but a fresh standalone process running `python3 -m brain.read.agentic.run "..."`
# has an empty os.environ for these keys at that point, so the constant freezes to "" and every
# Fireworks call 400s with "Illegal header value b'Bearer '" — the loop then (correctly, per
# I7) reports an honest 0-survivor no-data result, but only because the model was never
# actually reachable, not because the KG had no evidence. Importing `brain.config` FIRST here
# (its own module body calls `load_dotenv(ROOT / ".env")`) guarantees `os.environ` is fully
# populated before ANY downstream module — including third-party ones this file doesn't control
# the import order of — reads it. Mirrors `investigate_all.py`'s own import order (`from ..
# import config` is its first project import) for the exact same reason.
from ... import config as _brain_config  # noqa: F401  (import-order fix — see note above)

from . import controller


def run(query, context="", stream=True, emit=None):
    """Investigate `query`. Returns the final result dict (also streamed via `emit` when
    `emit` is given; a fresh `investigate_all.Emitter(stream=stream)` is built otherwise) —
    the SAME outer signature and result shape as `investigate_all.run`."""
    em = emit or controller.Emitter(stream=stream)
    db = os.environ.get("BRAIN_DB")   # already governs KGStore/AgentCtx resolution (I9); passed
    #                                    explicitly here only so a caller importing this module
    #                                    directly (rather than via the env-driven CLI) still
    #                                    gets the same targeting without having to know that.
    budget_env = os.environ.get("READ_AGENTIC_BUDGET_SEC") or os.environ.get("READ_INVESTIGATION_BUDGET_SEC")
    budget_sec = float(budget_env) if budget_env else None
    return controller.run_investigation(query, context=context, emit=em, db=db,
                                        budget_sec=budget_sec)


def main():
    # Server-spawned runs are non-interactive and can be killed mid-synthesis by a stray
    # external SIGINT; the server controls this process with SIGKILL instead (mirrors
    # investigate_all.main()'s identical guard, verbatim, for drop-in parity).
    if os.environ.get("READ_SERVER_SPAWN") == "1":
        signal.signal(signal.SIGINT, signal.SIG_IGN)

    ap = argparse.ArgumentParser()
    ap.add_argument("query", nargs="*")
    ap.add_argument("--pretty", action="store_true", help="human-readable, not NDJSON")
    ap.add_argument("--context-file", default=None,
                    help="path to a file holding the thread memory/context (UTF-8)")
    args = ap.parse_args()
    q = " ".join(args.query) or "why are checkouts dropping?"
    context = ""
    if args.context_file:
        try:
            with open(args.context_file, "r", encoding="utf-8") as f:
                context = f.read()
        except Exception:
            context = ""

    if args.pretty:
        em = controller.Emitter(stream=False)
        res = run(q, context=context, stream=False, emit=em)
        for ev in em.events:
            if ev["type"] == "stage":
                print(f"\n[{ev['t']:5.1f}s] ▸ {ev['title']}  ({ev['status']})")
                if ev.get("cot"):
                    print(f"        💭 {ev['cot']}")
        print("\n" + "═" * 70)
        print("ROOT CAUSE:", res.get("root_cause"))
        print("CONFIDENCE:", res.get("confidence"))
        print("\nANSWER:\n", res.get("answer"))
        if res.get("evidence_chain"):
            print("\nEVIDENCE CHAIN:")
            for c in res["evidence_chain"]:
                mark = "✓" if c.get("entailed") else ("✗" if c.get("entailed") is False else "·")
                print(f"  {mark} {c.get('claim','')}  [{c.get('cite')}]")
        if res.get("ruled_out"):
            print("\nRULED OUT:")
            for ro in res["ruled_out"]:
                print(f"  ✗ {ro.get('hypothesis','')} — {ro.get('why','')}")
        print("\nMISSING DATA:", res.get("missing_data"))
        print("GROUNDING:", res.get("grounding"))
    else:
        run(q, context=context, stream=True)


if __name__ == "__main__":
    main()
