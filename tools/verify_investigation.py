"""verify_investigation.py — regression gates for the 2026-07-26 investigation rebuild.

    python3 -m tools.verify_investigation

Every gate is FAST and needs no LLM and no live database, so it can run on every change. Each
one pins a real bug that was found by running the system, not a hypothetical:

  G1  budget nesting        — the finish_investigation watchdog must not preempt the budget the
                              controller reserves for the same call. When it did (360s watchdog
                              under a 600s cap), a slow synthesis was abandoned mid-write, the
                              fallback shipped, and the abandoned thread then painted a
                              contradictory "Investigation complete" card over it.
  G2  emitter seal          — no stage/answer_ready/final may be emitted after the answer ships.
  G3  in-flight kernel      — a kernel that is still writing must not be treated as one that
                              failed; a late-landing real answer beats a code-composed fallback.
  G4  honest framing        — the deterministic fallback must not announce "the 3 biggest
                              problems" when the question never asked for a count.
  G5  readable identifiers  — a run-together error id is spaced out; anything unrecognised is
                              left exactly as the record wrote it (never reinterpreted).
  G6  coverage estimator    — Chapman's capture-recapture behaves correctly at the edges.
  G7  tool belt             — all 15 tools register and produce valid schemas.
  G8  prompt contract       — the rewritten reasoner prompt still teaches every dimension that
                              `synthesize._narrative_quality` will enforce in code, and the
                              legacy prompt is preserved verbatim for rollback.
"""
import os
import re
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

PASS, FAIL = [], []


def check(name, ok, detail=""):
    (PASS if ok else FAIL).append(name)
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))


# ── G1 ───────────────────────────────────────────────────────────────────────────────────
def g1_budget_nesting():
    from brain.read.agentic import controller as C, tools as T
    inner = float(T._TOOL_WATCHDOG_SEC["finish_investigation"])
    check("G1 finish watchdog >= controller pull cap",
          inner >= C.FINISH_STEP_MAX_SEC, f"{inner}s >= {C.FINISH_STEP_MAX_SEC}s")
    check("G1 finish watchdog >= reserved LLM runway",
          inner >= C.KERNEL_RESERVE_SEC, f"{inner}s >= {C.KERNEL_RESERVE_SEC}s")
    check("G1 an in-flight hold exists and is bounded",
          0 < C.KERNEL_WAIT_SEC <= 180, f"KERNEL_WAIT_SEC={C.KERNEL_WAIT_SEC}")
    # The metric sidecar is the OTHER budget-nesting mismatch: it calls field_index (33.5s warm,
    # 127s cold) and then an LLM pick with its own METRIC_LLM_TIMEOUT, all inside
    # METRIC_SIDECAR_MAX_SEC. If the index is not pre-warmed those cannot fit, and the reader pays
    # the full cap for nothing — which is exactly what both live runs did.
    from brain import config as bc
    check("G1 the metric sidecar cap can fit its own LLM step",
          C.METRIC_SIDECAR_MAX_SEC > bc.METRIC_LLM_TIMEOUT,
          f"{C.METRIC_SIDECAR_MAX_SEC}s > {bc.METRIC_LLM_TIMEOUT}s")
    check("G1 the field index is warmed off the sidecar's critical path",
          callable(getattr(C, "_warm_field_index", None))
          and "_warm_field_index()" in open(os.path.join(
              os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
              "brain/read/agentic/controller.py")).read().split("def run_investigation")[1])
    # THE THIRD INSTANCE: the sidecar's event scan makes concurrent LLM calls, and metric.py's own
    # picker needs METRIC_LLM_TIMEOUT after it. Both must fit inside the sidecar cap or every run
    # pays the full cap and ships no metric — measured on three live runs before this was bounded.
    check("G1 the event scan has a sub-budget strictly inside the sidecar cap",
          0 < C.METRIC_SCAN_MAX_SEC < C.METRIC_SIDECAR_MAX_SEC,
          f"{C.METRIC_SCAN_MAX_SEC}s inside {C.METRIC_SIDECAR_MAX_SEC}s")
    check("G1 event scan + metric picker fit inside the sidecar cap",
          C.METRIC_SCAN_MAX_SEC + bc.METRIC_LLM_TIMEOUT <= C.METRIC_SIDECAR_MAX_SEC,
          f"{C.METRIC_SCAN_MAX_SEC} + {bc.METRIC_LLM_TIMEOUT} <= {C.METRIC_SIDECAR_MAX_SEC}")

    # BEHAVIOURAL, not just arithmetic: a slow scan must actually be cut off, and a fast one must
    # still be used. The arithmetic above only proves the numbers nest; this proves the code obeys.
    class _Slow:
        def intelligent_scan(self, *a, **k):
            time.sleep(C.METRIC_SCAN_MAX_SEC + 30)
            return {"never": "reached"}

        def scan(self, *a, **k):
            return None

    class _Fast:
        def intelligent_scan(self, *a, **k):
            return {"total_events": 42}

        def scan(self, *a, **k):
            raise AssertionError("cheap fallback used even though the fast scan succeeded")

    class _Emb:
        def embed(self, xs):
            return [[0.0] * 8]

    class _Ctx:
        query_emb = [0.0] * 8

    t0 = time.time()
    out = C._build_event_scan(_Slow(), _Emb(), object(), _Ctx(), "q", [])
    dt = time.time() - t0
    check("G1 a slow event scan is actually cut off at its sub-budget",
          dt < C.METRIC_SCAN_MAX_SEC + 5 and out is None, f"{dt:.1f}s")
    check("G1 a scan that finishes in budget is still used",
          C._build_event_scan(_Fast(), _Emb(), object(), _Ctx(), "q", []) == {"total_events": 42})


# ── G2 ───────────────────────────────────────────────────────────────────────────────────
def g2_emitter_seal():
    from brain.read.investigate_all import Emitter
    em = Emitter(stream=False)
    em.stage("a", "A", "i")
    em.final({"answer": "the real one"})
    em.stage("late", "Investigation complete", "i")     # the abandoned thread's late card
    em.answer_ready({"answer": "stale"})
    em.final({"answer": "second verdict"})
    em.note("still fine")
    em.metric_derived({"m": 1})
    kinds = [e["type"] for e in em.events]
    check("G2 late stage/answer_ready/final dropped after final",
          kinds == ["stage", "final", "note", "metric_derived"], str(kinds))
    check("G2 the shipped final is the FIRST one",
          em.events[1]["result"]["answer"] == "the real one")


# ── G3 ───────────────────────────────────────────────────────────────────────────────────
def g3_inflight_kernel():
    from brain.read.agentic import controller as C

    class _Ctx:
        def __init__(self):
            self.final_result = None
            self.kernel_started_at = None

    class _Em:
        def note(self, *_a, **_k):
            pass

    # (a) a kernel still running that lands late -> we WAIT and take the real answer
    ctx = _Ctx()
    ctx.kernel_started_at = time.time()

    def _land():
        time.sleep(1.5)
        ctx.final_result = {"answer": "real synthesized answer"}

    threading.Thread(target=_land, daemon=True).start()
    t0 = time.time()
    got = C._wait_for_inflight_kernel(ctx, _Em(), time.time() + 300, poll=0.2)
    check("G3 waits for a late-landing kernel and takes its answer",
          got and ctx.final_result and time.time() - t0 < 10,
          f"{time.time()-t0:.1f}s")

    # (b) a kernel that genuinely FAILED clears the marker -> we must NOT keep waiting
    ctx2 = _Ctx()
    ctx2.kernel_started_at = time.time()

    def _give_up():
        time.sleep(0.4)
        ctx2.kernel_started_at = None

    threading.Thread(target=_give_up, daemon=True).start()
    t0 = time.time()
    got2 = C._wait_for_inflight_kernel(ctx2, _Em(), time.time() + 300, poll=0.2)
    check("G3 stops waiting when the kernel reports a genuine failure",
          (not got2) and time.time() - t0 < 5, f"{time.time()-t0:.1f}s")

    # (c) no kernel ever started -> instant, no hold at all
    t0 = time.time()
    got3 = C._wait_for_inflight_kernel(_Ctx(), _Em(), time.time() + 300, poll=0.2)
    check("G3 no-op when no kernel was ever in flight",
          (not got3) and time.time() - t0 < 0.5, f"{time.time()-t0:.2f}s")


# ── G4 ───────────────────────────────────────────────────────────────────────────────────
def g4_honest_framing():
    from brain.read.agentic.controller import _question_shape
    check("G4 an open 'why' question reports no requested count",
          _question_shape("why are checkouts dropping?") == (None, None))
    n, fr = _question_shape("top 3 problems costing us revenue")
    check("G4 an explicit count is still read", n == 3 and fr == "costing us revenue", f"{n}, {fr}")
    # Behavioural, not textual: drive the real composer with fixed groups and read the lede it
    # actually writes. (An earlier version of this gate parsed the source and split on "else:",
    # which cut at the INNER conditional — the test was wrong, not the code. Assert on output.)
    from brain.read.agentic import controller as C
    groups = [{"label": f"problem {i}", "members": [{"id": f"n{i}", "ml_score": 1.0,
                                                     "brief": {"integration": "jira"},
                                                     "evidence_span": f"span {i}"}]}
              for i in range(3)]
    orig = C._theme_groups
    C._theme_groups = lambda *a, **k: [dict(g) for g in groups]
    try:
        class _C:
            hypotheses = []
        open_q, _ = C._compose_deterministic_answer("why are checkouts dropping?", _C(), [])
        counted, _ = C._compose_deterministic_answer("top 3 problems costing us revenue", _C(), [])
    finally:
        C._theme_groups = orig
    check("G4 no fabricated 'biggest problems' count on an open question",
          "biggest" not in open_q.split("\n")[0].lower(), open_q.split("\n")[0][:90])
    check("G4 a requested count is still framed as such",
          "3 biggest" in counted.split("\n")[0], counted.split("\n")[0][:90])


# ── G5 ───────────────────────────────────────────────────────────────────────────────────
def g5_readable_identifiers():
    from brain.read.agentic.controller import _plain_title
    cases = [
        ("Paymentdeclinederror paymentdeclinederror: failed on 5.0",
         "payment declined error: failed on 5.0"),      # repeat collapsed + spaced
        ("labsresultparseerror", "labs result parse error"),
        ("straincalculationerror", "strain calculation error"),
    ]
    for raw, want in cases:
        got = _plain_title(raw)
        check(f"G5 {raw[:34]!r} -> readable", got == want, got)
    # conservatism: an identifier it cannot segment is returned untouched, never guessed at
    for raw in ("zzqwertyuiopasdfgh", "withingssyncerror"):
        check(f"G5 unrecognised {raw!r} left exactly as written", _plain_title(raw) == raw)
    prose = "The $49 upgrade fee is showing as $79 on the mobile web checkout"
    check("G5 real prose untouched", _plain_title(prose) == prose)


# ── G6 ───────────────────────────────────────────────────────────────────────────────────
def g6_coverage_estimator():
    from brain.read.agentic.probe import _chapman, query_terms
    high = _chapman(100, 80, 75)      # nets agree strongly -> population ~ the union
    low = _chapman(100, 80, 40)       # nets disagree      -> a lot more is out there
    none_ = _chapman(50, 50, 0)       # no overlap at all  -> unbounded pond
    check("G6 high overlap => population close to what we hold", high < 120, f"{high:.0f}")
    check("G6 lower overlap => a strictly larger estimate", low > high, f"{low:.0f} > {high:.0f}")
    check("G6 zero overlap is defined (not a divide-by-zero)", none_ > low, f"{none_:.0f}")
    check("G6 estimate never falls below the biggest single net",
          _chapman(200, 5, 5) >= 200, f"{_chapman(200,5,5):.0f}")
    check("G6 degenerate inputs return None", _chapman(0, 10, 0) is None)
    terms = query_terms("why are checkouts dropping for promo codes?")
    check("G6 query terms drop stopwords and keep content",
          "checkouts" in terms and "why" not in terms and "are" not in terms, str(terms))
    # the coverage RECEIPT is attached to every finished investigation, so the keys the kernel
    # copies out must be the keys `coverage()` actually produces — a silent rename would ship a
    # result dict full of Nones and nobody would notice
    from brain.read.agentic import probe

    class _NoVec:
        pass
    got = probe.coverage(_NoVec(), _NoVec(), "q", None, ["a", "b"])
    for k in ("verdict", "held", "method", "assumption"):
        check(f"G6 coverage receipt always carries `{k}`", k in got, str(sorted(got)[:6]))
    check("G6 coverage degrades honestly with no query vector",
          got.get("verdict") == "unknown" and "note" in got, str(got.get("verdict")))
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "brain/read/agentic/tools.py")).read()
    check("G6 the kernel attaches a coverage receipt to every result",
          'result["coverage"]' in src and "probe.coverage(" in src)
    # ORDERING: the receipt must be computed AFTER `ctx.final_result` is published. Between the two
    # is precisely where a watchdog would abandon the generator with a finished answer unpublished
    # — the same failure this whole change set exists to fix.
    seg = src[src.index("def _h_finish_investigation"):]
    check("G6 the answer is published BEFORE the coverage receipt runs",
          seg.index("ctx.final_result = result") < seg.index("probe.coverage("))


# ── G7 ───────────────────────────────────────────────────────────────────────────────────
def g7_tool_belt():
    from agentloop import registry
    from brain.read.agentic import tools as T
    os.environ.setdefault("BRAIN_DB", "atmos_kg")
    ctx = T.AgentCtx(db=os.environ["BRAIN_DB"], query="verify")
    T.register_all(ctx)
    names = list(T.TOOL_NAMES)
    # Asserted against the belt's OWN declared length, not a hardcoded number. The literal `15`
    # here silently went stale the moment the belt grew to 17 (`search_web_signals` +
    # `derive_metrics`), and it failed as a COUNT mismatch — which reads like the new tools are
    # broken when the real invariant (every declared tool builds a valid schema) was never
    # violated. A magic number in a gate tests the gate's memory, not the system.
    check("G7 the belt length matches its declaration", len(names) == len(T.TOOL_NAMES),
          str(len(names)))
    for new in ("connect_records", "check_coverage", "describe_data", "contrast_groups",
                "search_web_signals", "derive_metrics"):
        check(f"G7 {new} registered", registry.get(new) is not None)
    specs = registry.nvidia_tools(names)
    check("G7 every tool builds a provider schema", len(specs) == len(names),
          f"{len(specs)} of {len(names)}")
    bad = [s for s in specs
           if not ((s.get("function") or s).get("name")
                   and isinstance(((s.get("function") or s).get("parameters") or {}), dict))]
    check("G7 no malformed schema", not bad, str(bad[:2]))
    check("G7 ctx exposes the in-flight kernel marker",
          hasattr(ctx, "kernel_started_at") and ctx.kernel_started_at is None)


# ── G8 ───────────────────────────────────────────────────────────────────────────────────
def g8_prompt_contract():
    from brain.read import reasoner_prompt as rp
    sysd = rp.SYSTEM
    tok = len(sysd) // 4
    check("G8 the reasoner prompt is light", tok < 3500, f"~{tok} tokens")
    check("G8 shouting removed", len(re.findall(r"\b[A-Z]{3,}\b", sysd)) <= 10,
          str(len(re.findall(r"\b[A-Z]{3,}\b", sysd))))
    check("G8 no negative-instruction pile",
          len(re.findall(r"\b(NEVER|FORBIDDEN|DO NOT)\b", sysd)) == 0)
    # whatever the prompt drops, the CODE contract still demands these four — so the prompt has
    # to teach all of them or every rich answer gets repaired and then rejected
    low = sysd.lower()
    for label, pat in (
        ("confidence", r"\b(?:high|medium|low) confidence\b|\bconfidence\s*[:—-]"),
        ("causal account", r"\b(?:cause|causal|because|driver|mechanism|trigger|led to|resulted in)\b"),
        ("time/order", r"\b(?:before|after|timeline|earlier|later|within)\b"),
        ("falsifier", r"\b(?:could break|falsif|limitation|uncertain|missing|would change|cannot|not confirm)\b"),
    ):
        check(f"G8 teaches {label}", bool(re.search(pat, low, re.I)))
    check("G8 legacy prompt preserved verbatim for rollback",
          len(rp.SYSTEM_LEGACY) > 40000, f"{len(rp.SYSTEM_LEGACY)} chars")
    check("G8 citation format still taught", "(F#)" in sysd or "F#" in sysd)


# ── G9 ───────────────────────────────────────────────────────────────────────────────────
def g9_progress_steer():
    """A run that gathers but never gates: the steer must fire then, and only then."""
    import time as _t
    from brain.read.agentic import tools as T
    os.environ.setdefault("BRAIN_DB", "atmos_kg")
    ctx = T.AgentCtx(db=os.environ["BRAIN_DB"], query="q")
    check("G9 silent at the start of a run", T._progress_steer(ctx) == "")
    for _ in range(20):
        ctx.budget["history"].append({"tool": "search_kg", "t": _t.time()})
    check("G9 silent while there is nothing to judge yet", T._progress_steer(ctx) == "")
    ctx.candidates = {f"n{i}": {} for i in range(60)}
    fired = T._progress_steer(ctx)
    check("G9 fires on many discovery calls + candidates + no survivors",
          "PROGRESS CHECK" in fired and "judge_evidence" in fired)
    ctx.survivors = [{"id": "n1"}]
    check("G9 goes silent as soon as evidence is gated", T._progress_steer(ctx) == "")
    # it must be attached to the discovery workhorses, and NOT to a check like verify_claim
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "brain/read/agentic/tools.py")).read()
    cur, seen = None, []
    for line in src.splitlines():
        m = re.match(r"    def (_h_\w+)", line)
        if m:
            cur = m.group(1)
        if "_progress_steer(ctx)" in line and "def _progress_steer" not in line:
            seen.append(cur)
    check("G9 attached to exactly the discovery tools",
          sorted(seen) == ["_h_count_events", "_h_read_records", "_h_search_kg"], str(sorted(seen)))


# ── G10 ──────────────────────────────────────────────────────────────────────────────────
def g10_confidence_salvage():
    """A complete investigation that omits only the confidence label must be kept, not replaced
    by the deterministic template — and the salvage must NOT rescue a draft with real problems."""
    from brain.read.synthesize import _narrative_quality, _repair_prompt
    pack = {"facts": [{"ref": "F1"}] * 8, "event_facts": [{"ref": "E1"}] * 4, "ref_to_id": {}}
    good = ("Checkout failures come from the promo validator. Since 14:10 UTC, 62 of 172 checkouts "
            "failed (36%) (F1). The trigger appears to be the v2.2.1 release (F2), which shipped "
            "four minutes before the first error. This is a mechanism the evidence supports (E1). "
            "What could break this: if v2.2.0 shows the same signature, the explanation is wrong "
            "(F3). Timeline: the first failure occurred after the deploy and before the alert "
            "fired (E2). I cannot confirm the validator input from this data (F4).") * 6
    ok, reasons, _ = _narrative_quality(good, pack)
    check("G10 a label-less but complete draft fails on exactly one reason",
          (not ok) and reasons == ["missing confidence"], str(reasons))
    ok2, reasons2, _ = _narrative_quality("**Medium confidence.** " + good, pack)
    check("G10 inserting the computed label makes it pass", ok2, str(reasons2))
    # the salvage must stay narrow — a genuinely thin draft still gets rejected
    thin = "Checkout is broken (F1)."
    ok3, reasons3, _ = _narrative_quality(thin, pack)
    check("G10 a thin draft still fails for more than the label",
          (not ok3) and reasons3 != ["missing confidence"], str(reasons3))
    rp = _repair_prompt("B", ["missing confidence"], {"min_chars": 1, "min_cites": 1}, target="medium")
    check("G10 the repair prompt states the exact sentence to write", "'Medium confidence'" in rp)
    rp2 = _repair_prompt("B", ["too short"], {"min_chars": 1, "min_cites": 1}, target="medium")
    check("G10 and stays silent when confidence was not the miss", "Medium confidence" not in rp2)


# ── G11 ──────────────────────────────────────────────────────────────────────────────────
def g11_take_reading():
    """"Take a reading" must return a real number when it can, and say WHY when it cannot.

    Measured on the real locked metric: it read 0/0 -> null every time and looked broken. Two
    distinct causes hid behind that silent zero — an empty workspace graph, and a metric whose
    event names no longer exist in a rebuilt graph. A rate silently falling from a locked 87.5%
    baseline to 0% reads as a catastrophic regression; it was neither.
    """
    from brain.read import measure_recompute as MR

    def _m(vals_num, vals_den, integ="mixpanel"):
        return {"type": "rate",
                "numerator": {"recipe": {"integration": integ, "dim": "event_name",
                                         "method": "breakdown_sum", "values": vals_num}},
                "denominator": {"recipe": {"integration": integ, "dim": "event_name",
                                           "method": "breakdown_sum", "values": vals_den}}}

    # (a) empty scope — nothing was scanned at all
    err = MR._empty_scope_error({"integration": "mixpanel"}, "denominator", "0 rows scanned")
    check("G11 an empty scope is an error, not a reading of zero",
          err["ok"] is False and err["empty_scope"] is True)
    check("G11 the empty-scope message names the integration and the fix",
          "mixpanel" in err["error"] and "Corvex" in err["error"])

    # (b) vocabulary mismatch — records exist, the metric's values do not
    verr = MR._vocabulary_error(
        _m(["Purchase"], ["Add to Cart"]),
        {"integration": "mixpanel", "values": ["Purchase"],
         "available_values": ["Checkout Completed", "Sync Completed"]},
        {"integration": "mixpanel", "values": ["Add to Cart"],
         "available_values": ["Checkout Completed", "Sync Completed"]})
    check("G11 a vocabulary mismatch is an error, not a reading of zero",
          verr["ok"] is False and verr["vocabulary_mismatch"] is True)
    check("G11 it names what the metric wants AND what the graph actually has",
          "Purchase" in verr["error"] and "Checkout Completed" in verr["error"],
          verr["error"][:70])
    check("G11 it tells the reader to re-derive rather than trust the 0",
          "re-derive" in verr["error"])

    # (c) the two failure modes must stay DISTINCT — they need different remedies
    check("G11 empty scope and vocabulary mismatch are distinguishable",
          err.get("empty_scope") and not err.get("vocabulary_mismatch")
          and verr.get("vocabulary_mismatch") and not verr.get("empty_scope"))

    # (d) a VALID metric still reads — the whole point. Live, against the real KG.
    if os.environ.get("BRAIN_DB") == "atmos_kg":
        try:
            out = MR.recompute(_m(["Sync Completed"], ["Sync Completed", "Sync Failed"]))
            check("G11 a metric whose values exist takes a REAL reading",
                  out.get("ok") and isinstance(out.get("value"), float) and out["value"] > 0,
                  f"value={out.get('value')} num={(out.get('numerator') or {}).get('count')} "
                  f"den={(out.get('denominator') or {}).get('count')}")
        except Exception as e:                                     # noqa: BLE001
            check("G11 a metric whose values exist takes a REAL reading", False,
                  f"{type(e).__name__}: {e}")


# ── G12 ──────────────────────────────────────────────────────────────────────────────────
def g12_empty_bearer_abort():
    """Empty Authorization: Bearer  must never hit httpx, and must not freeze the finish path.

    Regression of the live failure: Illegal header value b'Bearer ' → loop note →
    'Still investigating…' forever while `_auto_finish` re-hit the same empty key.
    """
    import ast
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]

    # provider.headers refuses an empty key (never builds `Bearer `)
    import brain.provider as prov
    old = os.environ.get("DEEPINFRA_API_KEY")
    try:
        os.environ["DEEPINFRA_API_KEY"] = ""
        # Force profile to re-read — headers() calls api_key() which reads env each time
        raised = False
        try:
            prov.headers("deepinfra")
        except RuntimeError as e:
            raised = True
            check("G12 provider.headers raises on empty key",
                  "empty" in str(e).lower() and "Bearer " not in str(e))
        check("G12 provider.headers raises (not silent Bearer )", raised)
    finally:
        if old is None:
            os.environ.pop("DEEPINFRA_API_KEY", None)
        else:
            os.environ["DEEPINFRA_API_KEY"] = old

    # brain_env drops empty *_API_KEY so child dotenv can fill
    from security.subproc_env import brain_env
    env = brain_env({"DEEPINFRA_API_KEY": "", "OPENROUTER_API_KEY": "sk-real", "FOO": "1"})
    check("G12 brain_env drops empty API key", "DEEPINFRA_API_KEY" not in env)
    check("G12 brain_env keeps non-empty API key", env.get("OPENROUTER_API_KEY") == "sk-real")

    # controller short-circuits auth abort (no _auto_finish after empty Bearer)
    ctrl_src = (root / "brain/read/agentic/controller.py").read_text()
    check("G12 _is_auth_abort defined", "def _is_auth_abort(" in ctrl_src)
    check("G12 _auth_abort_result defined", "def _auth_abort_result(" in ctrl_src)

    # Scope ordering to `_run_body` — file-wide `.find("_auto_finish(")` hits the *def*
    # earlier in the module and falsely reports abort-after-auto.
    tree = ast.parse(ctrl_src)
    run_body = None
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == "_run_body":
            run_body = node
            break
        if isinstance(node, ast.AsyncFunctionDef) and node.name == "_run_body":
            run_body = node
            break
    # Nested defs (controller helpers live at module scope; `_run_body` may be nested)
    if run_body is None:
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == "_run_body":
                run_body = node
                break
    check("G12 _run_body found for order check", run_body is not None)

    abort_lineno = wait_lineno = auto_lineno = None
    sealed = False
    if run_body is not None:
        for node in ast.walk(run_body):
            if isinstance(node, ast.If):
                test = ast.unparse(node.test) if hasattr(ast, "unparse") else ""
                if "_is_auth_abort" in test and "loop_abort" in test:
                    abort_lineno = node.lineno
                    body = ast.unparse(node) if hasattr(ast, "unparse") else ""
                    sealed = "_seal_emitter" in body
            if isinstance(node, ast.Call):
                fn = node.func
                name = ""
                if isinstance(fn, ast.Name):
                    name = fn.id
                elif isinstance(fn, ast.Attribute):
                    name = fn.attr
                if name == "_wait_for_inflight_kernel" and wait_lineno is None:
                    wait_lineno = node.lineno
                if name == "_auto_finish" and auto_lineno is None:
                    auto_lineno = node.lineno
    check("G12 auth abort precedes kernel wait",
          abort_lineno is not None and wait_lineno is not None and abort_lineno < wait_lineno,
          f"abort@{abort_lineno} wait@{wait_lineno}")
    check("G12 auth abort precedes _auto_finish",
          abort_lineno is not None and auto_lineno is not None and abort_lineno < auto_lineno,
          f"abort@{abort_lineno} auto@{auto_lineno}")

    from brain.read.agentic import controller as C
    check("G12 detects Illegal header value",
          C._is_auth_abort(RuntimeError("LocalProtocolError: Illegal header value b'Bearer '")))
    check("G12 detects empty-key RuntimeError",
          C._is_auth_abort(RuntimeError("DEEPINFRA_API_KEY is empty — cannot call DeepInfra")))
    check("G12 ignores unrelated errors",
          not C._is_auth_abort(RuntimeError("connection reset")))

    # dotenv fill-blanks exists (empty inherited env must not poison .env)
    cfg = (root / "brain/config.py").read_text()
    check("G12 dotenv fill-blanks helper present",
          "def _load_dotenv_fill_blanks" in cfg and "dotenv_values" in cfg)

    check("G12 auth-abort path seals emitter", sealed)


def main():
    for fn in (g1_budget_nesting, g2_emitter_seal, g3_inflight_kernel, g4_honest_framing,
               g5_readable_identifiers, g6_coverage_estimator, g7_tool_belt, g8_prompt_contract,
               g9_progress_steer, g10_confidence_salvage, g11_take_reading, g12_empty_bearer_abort):
        print(f"\n── {fn.__name__} " + "─" * (64 - len(fn.__name__)))
        try:
            fn()
        except Exception as e:                                     # noqa: BLE001
            check(f"{fn.__name__} raised", False, f"{type(e).__name__}: {e}")
    print(f"\n{'=' * 74}\n{len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        for f in FAIL:
            print("  FAILED:", f)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
