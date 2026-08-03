"""Gate for the exhaustive sweep tool (brain/read/kg_sweep.py) and its wiring.

No LLM, no live DB, no network. Run: `python3 -m tools.verify_kg_sweep`

What this protects, in order of how badly it would fail silently:
  G1 kg_sweep never reaches an LLM. Every budget that could break the lane arrives through
     `llm_core`: the rag planner's worst case through the 3-model x 3-attempt chain is 418.5s
     inside a 120s RPC cap, and answer.py's is 823.5s inside a 300s turn. Import-level absence is
     the only enforceable form of "unreachable".
  G2 the budgets NEST. This repo has five documented instances of an inner budget exceeding its
     outer cap, each failing silently by discarding finished work (§0ba/§0bb/§0bc).
  G3 flag OFF is STRUCTURAL: not registered -> the model never sees the schema -> the tool-schema
     prompt prefix is byte-identical, which also preserves the ~99.99% prompt-cache hit (§0ax).
  G4 anchors are deterministic and model-free.
  G5 the DISCLOSURE contract: a sweep can silently change the SCOPE of an answer three ways
     (dropped hub anchors, truncation, the rarest-token fallback). A bare total is a downgrade on
     exactly the axis the lookup lane exists to protect (§0h receipts).
  G6 the worker respawns when this file changes, or it silently serves old code.
"""
from __future__ import annotations

import ast
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# ⚠️ A MEASUREMENT BELONGS TO AN INTERPRETER (§0bu). The kg_worker and the chat server run under
# SYSTEM python3.12, which is where `bm25s` (the lexical leg) is installed — `.venv` does NOT have
# it, so running this gate there makes the sparse path degrade silently and look like a code fault.
# Compare sys.prefix, never realpath: a venv's bin/python is a symlink to the base interpreter, so
# realpath makes the two look identical and the warning would never fire.
try:
    import bm25s  # noqa: F401
except Exception:
    print(f"NOTE  bm25s is absent from this interpreter ({sys.prefix}).\n"
          f"      The worker runs under system python3; run this gate there for a true result.\n")

_P = _F = 0


def check(gate, cond, msg):
    global _P, _F
    if cond:
        _P += 1
        print(f"PASS  {gate} {msg}")
    else:
        _F += 1
        print(f"FAIL  {gate} {msg}")


SRC = (ROOT / "brain" / "read" / "kg_sweep.py").read_text(encoding="utf-8")

# ── G1 · no LLM, and none of the speaker-keyed / LLM halves of the rag package ────────────────
print("\n-- G1 no LLM reachable --")
tree = ast.parse(SRC)
imports = []
for n in ast.walk(tree):
    if isinstance(n, (ast.Import, ast.ImportFrom)):
        imports.append((getattr(n, "module", "") or "") + " " + " ".join(a.name for a in n.names))
blob = " ".join(imports)
check("G1", "llm_core" not in blob, "kg_sweep does not import llm_core")
for banned in ("planner", "answer", "ledger", "frame"):
    check("G1", banned not in blob, f"kg_sweep does not import rag.{banned}")
check("G1", "retrieve" in blob and "corpus" in blob,
      "it DOES import the substrate-neutral halves (retrieve, corpus)")

# ── G2 · budget nesting ───────────────────────────────────────────────────────────────────────
print("\n-- G2 budgets nest --")
from brain.read import kg_sweep as KS          # noqa: E402
import agentloop.tools_kg as TK                # noqa: E402
from agentloop import loop as LOOP             # noqa: E402

rpc = float(TK._RPC_TIMEOUT)                   # noqa: SLF001
turn = float(getattr(LOOP, "MAX_SEC", 300))
check("G2", KS.MAX_SEC < rpc, f"sweep deadline {KS.MAX_SEC}s < RPC timeout {rpc}s")
check("G2", rpc < turn, f"RPC timeout {rpc}s < agent turn cap {turn}s")
check("G2", KS.BUILD_MAX_SEC < 90, f"corpus build {KS.BUILD_MAX_SEC}s < worker boot budget 90s")

# ── G3 · flag OFF is structural + prompt-prefix parity ────────────────────────────────────────
print("\n-- G3 flag parity --")


def _snapshot(flag):
    os.environ["RAG_SWEEP_TOOL"] = flag
    for m in [k for k in sys.modules if k.startswith("agentloop")]:
        sys.modules.pop(m, None)
    import agentloop.registry as R
    import agentloop.tools_kg as T
    R._REGISTRY.clear()                        # noqa: SLF001
    T.register_all()
    names = sorted(R._REGISTRY)                # noqa: SLF001
    return names, {n: json.dumps(R.nvidia_tools([n]), sort_keys=True) for n in names}


_n0, _s0 = _snapshot("0")
_n1, _s1 = _snapshot("1")
_n0b, _s0b = _snapshot("0")
os.environ["RAG_SWEEP_TOOL"] = "0"

check("G3", "graph_sweep" not in _n0, f"flag OFF: graph_sweep is NOT registered ({len(_n0)} tools)")
check("G3", "graph_sweep" in _n1, f"flag ON: graph_sweep IS registered ({len(_n1)} tools)")
check("G3", "graph_search" in _n0 and "graph_search" in _n1, "graph_search registered either way")
check("G3", (_n0, _s0) == (_n0b, _s0b), "flag OFF is reproducible across reloads")
check("G3", set(_n1) - set(_n0) == {"graph_sweep"}, "flag ON adds EXACTLY graph_sweep")
_drift = [n for n in _n0 if _s0[n] != _s1.get(n)]
check("G3", not _drift, f"every pre-existing tool schema is byte-identical with the flag on {_drift or ''}")

# the third gate — reachability from the agent's tool-name list
_SRV = (ROOT / "server.py").read_text(encoding="utf-8")
check("G3", 'names.append("graph_sweep")' in _SRV and 'RAG_SWEEP_TOOL' in _SRV,
      "server.py appends graph_sweep to the agent tool names under the flag")

# ── G4 · deterministic, model-free anchors ────────────────────────────────────────────────────
print("\n-- G4 anchors --")
_a1 = KS.anchors_from("list every record mentioning v2.2.1v in order")
_a2 = KS.anchors_from("list every record mentioning v2.2.1v in order")
check("G4", _a1 == _a2, f"anchor extraction is deterministic -> {_a1}")
check("G4", "v2.2.1v" in _a1, "a version token survives extraction")
check("G4", KS.anchors_from("x", ["PromoValidationError"]) == ["PromoValidationError"],
      "caller-supplied anchors win over extraction")
check("G4", all(w not in KS.anchors_from("show me all of the every list") for w in ("all", "every", "list")),
      "aggregation/stop words are not treated as anchors")

# ── G5 · the disclosure contract ──────────────────────────────────────────────────────────────
print("\n-- G5 disclosure --")
for token, why in [
    ("dropped_hubs", "hub anchors that were dropped (a silent scope change)"),
    ("truncated", "truncation vs completeness"),
    ("saturated", "the saturation claim"),
    ("found", "the total found, not just the shown count"),
]:
    check("G5", token in SRC, f"the result carries `{token}` — {why}")
check("G5", "EVERY record" in SRC and "NOT the complete set" in SRC,
      "complete and incomplete are worded DIFFERENTLY, not both as a bare count")
check("G5", "exhaustive, not a ranking miss" in SRC,
      "absence is stated as a FACT (phrase_hits is exact), not as an empty ranking")
check("G5", "of {len(stamped)} timestamped" in SRC,
      "the chronology DECLARES its cap instead of calling a capped list 'every mention'")
# AST, not substring: the docstring DOCUMENTS skipping window(), so a text search matches its own
# explanation. (§0aw hit this exact trap — assert on code references, never on substrings.)
_calls = {ast.unparse(n.func) for n in ast.walk(tree)
          if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)}
check("G5", not any(c.endswith(".window") for c in _calls),
      "corpus.window(+-1) is never CALLED (ordinal adjacency is meaningless over a KG)")

# ── G6 · the worker cannot serve stale code ───────────────────────────────────────────────────
print("\n-- G6 worker freshness --")
_KW = (ROOT / "brain" / "read" / "kg_worker.py").read_text(encoding="utf-8")
check("G6", '"kg_sweep.py"' in _KW, "kg_sweep.py is in the worker's _code_sig fingerprint")
check("G6", 'kg_sweep.py' in _SRV, "kg_sweep.py is in server.py's _KG_WORKER_DEP_FILES")
check("G6", '"graph_sweep": _h_graph_sweep' in _KW, "the handler is registered in _HANDLERS")
check("G6", "graph_sweep is not enabled" in _KW, "the handler itself refuses when the flag is off")
check("G6", "_h_graph_search" in _KW and "W_DENSE" in _KW,
      "graph_search and the tuned fusion weights are still present (untouched)")

print("\n" + "=" * 70)
print(f"{_P} passed, {_F} failed")
sys.exit(1 if _F else 0)
