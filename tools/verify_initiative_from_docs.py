"""Verification gate for CREATE-AN-INITIATIVE-FROM-ATTACHED-DOCUMENTS.

    python3 -m tools.verify_initiative_from_docs

No LLM, no network, no live DB. Every gate is either a pure-function check against
`initiatives.from_docs` or a source-text assertion on the seams this feature had to touch.

WHAT THESE GATES ARE ACTUALLY PROTECTING. This feature lets the AI fill an initiative —
hypotheses, solutions, a confidence score — from files the user attached. Everything here exists
because a plausible-looking initiative built on nothing is worse than no initiative at all, and
because two create paths that thousands of existing rows came through must not shift underneath it.
Each gate names the concrete failure it prevents; several are pinned because the failure they guard
against was MEASURED during the build, not imagined.

The one gate that needs the NLI model (grounding actually discriminates) is opt-in:

    python3 -m tools.verify_initiative_from_docs --nli
"""
import inspect
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

FAILS = []
CHECKS = 0


def ck(gate, cond, msg):
    global CHECKS
    CHECKS += 1
    if not cond:
        FAILS.append(f"[{gate}] {msg}")
    return bool(cond)


def _src(fn):
    return inspect.getsource(fn)


def _code(fn):
    """The function's source with COMMENT LINES AND DOCSTRING REMOVED.

    Assert on this, not on `_src`, whenever the check is "does the code do X" — otherwise a comment
    EXPLAINING the thing being guarded against trips its own gate. Both of this file's first two
    false failures were exactly that: a comment naming the investigation's `else 0.7` fallback, and
    a comment naming `_generate_default_solutions` above the guard that wraps it. A gate that fires
    on its own documentation trains you to ignore it.
    """
    src = inspect.getsource(fn)
    try:                                       # drop the docstring
        body = src.split('"""')
        if len(body) >= 3:
            src = body[0] + '"""' + '"""'.join(body[2:])[0:0] + '"""'.join(body[2:])
    except Exception:                          # noqa: BLE001
        pass
    return "\n".join(l for l in src.splitlines() if not l.strip().startswith("#"))


def _read(path):
    with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), path)) as f:
        return f.read()


# ── G1 — THE TWO EXISTING CREATE PATHS ARE UNTOUCHED ────────────────────────────────────────────
# The whole feature is additive by design: a new route, a new module, guarded optional writes. The
# moment `create_initiative_ep` or `_is_manual_creation` changes shape, every existing initiative —
# manual and investigation — is affected by a change made for documents. This is the gate that says
# the blast radius stayed where it was put.
def g1():
    import server
    src = _src(server.create_initiative_ep)
    ck("G1", "_is_manual_creation(req)" in src, "create_initiative_ep no longer branches on _is_manual_creation")
    ck("G1", "_build_initiative_cards(_payload, result)" in src, "investigation branch lost _build_initiative_cards")
    ck("G1", "_freeze_evidence_catalog(result)" in src, "investigation branch lost _freeze_evidence_catalog")
    ck("G1", "from_docs" not in src and "from-files" not in src,
       "the document path leaked into create_initiative_ep — it must stay a separate route")
    msrc = _src(server._is_manual_creation)
    ck("G1", '("evidence_chain", "hypotheses", "grounding", "stats", "case_file", "subgraph")' in msrc,
       "_is_manual_creation's substance_keys changed")
    ck("G1", "not any(k in result for k in substance_keys)" in msrc,
       "_is_manual_creation switched away from KEY PRESENCE — a real no-evidence investigation "
       "would then be routed down the manual path")
    # the doc rubric is a SEPARATE function; the investigation rubric must be unchanged
    isrc = _src(server._build_validate_confidence)
    ck("G1", "source_kind" not in isrc,
       "the investigation confidence rubric grew a document branch — it must stay untouched")
    ck("G1", 'f("outcome_signal"' in isrc and 'f("graph_connectivity"' in isrc,
       "the investigation rubric lost a factor")


# ── G2 — THE GROUNDING LOCK: a quote that is not in the documents cannot become evidence ────────
# This is the anti-hallucination core. A model asked to cite will sometimes produce a fluent,
# plausible sentence the file never contained; if that becomes a citation, the initiative is a
# fabrication wearing a receipt. Matching is deliberately fold-based (punctuation/whitespace/case
# insensitive) so a real quote survives a curly quote or a PDF line break, and deliberately
# length-floored so a generic fragment cannot vouch for anything.
def g2():
    from initiatives import from_docs as fd
    doc = ("Since the v2.2.1 release on 14 March, checkout conversion has fallen from 92% to 61% "
           "for customers who apply a promo code.\n\n"
           "The middleware treats promo codes as case-sensitive, so SAVE20 succeeds while save20 throws.\n\n"
           "Support has received 143 tickets referencing “code not working” in the same window.")
    ex = fd.build_excerpts([{"name": "r.md", "text": doc, "ext": "md"}])
    for e in ex:
        e["_fold"] = fd._fold(e["text"])
    by = {e["_fold"]: e for e in ex}
    real = [
        ("verbatim", "The middleware treats promo codes as case-sensitive, so SAVE20 succeeds while save20 throws."),
        ("smart quotes", 'Support has received 143 tickets referencing "code not working" in the same window.'),
        ("line-wrapped", "checkout conversion has fallen from 92% to 61%\nfor customers who apply a promo code"),
        ("truncated", "The middleware treats promo codes as case-sensitive, so SAVE20 succeeds…"),
    ]
    fake = [
        ("plausible invention", "The team rolled back v2.2.1 on 15 March after the incident review."),
        ("invented number", "Revenue fell by $2.3M during the incident window."),
        ("generic fragment", "checkout fails"),
        ("empty", ""),
    ]
    for label, q in real:
        ck("G2", fd._locate_quote(q, ex, by) is not None,
           f"a REAL quote was rejected ({label}) — real evidence would be silently discarded")
    for label, q in fake:
        ck("G2", fd._locate_quote(q, ex, by) is None,
           f"a FABRICATED quote was accepted ({label}) — this is the hallucination the gate exists to stop")
    ck("G2", fd._locate_quote("a" * 20, ex, by) is None, "the minimum-length floor is not enforced")


# ── G3 — CONFIDENCE IS CAPPED, AND THE CAP IS ENFORCED IN BOTH HALVES ───────────────────────────
# Documents are self-reported: a PRD asserting a cause is evidence of what a team believes, not a
# measurement of production. "high" must therefore be unreachable no matter how well the quotes
# entail. The second half matters just as much — `apply_file_update` re-derives the label from a
# percentage (`high if new_pct >= 75`), so attaching the very documents the initiative was derived
# from would have pushed it past the ceiling and double-counted the same paragraphs.
def g3():
    from initiatives import from_docs as fd
    import server
    ck("G3", fd.CONFIDENCE_CAP == "medium", "the documents-only confidence ceiling moved off 'medium'")
    for pr, ent, checked in ((1.0, 50, 50), (0.99, 9, 9), (0.86, 6, 7)):
        lbl, _ = fd._confidence_for(pr, ent, 8, checked)
        ck("G3", lbl != "high", f"perfect grounding produced '{lbl}' — documents alone can never be 'high'")
    sig = inspect.signature(server._process_initiative_file).parameters
    ck("G3", "allow_update" in sig, "_process_initiative_file lost its allow_update opt-out")
    ck("G3", sig["allow_update"].default is True,
       "allow_update no longer defaults True — every EXISTING upload caller would change behaviour")
    ck("G3", "INITIATIVE_AUTO_UPDATE and allow_update" in _src(server._process_initiative_file),
       "the auto-update gate no longer honours allow_update — the confidence cap becomes decorative")
    ck("G3", "allow_update=False" in _src(server._spawn_initiative_docs_build),
       "the document build stopped suppressing auto-update: attaching its own source documents "
       "would re-count them and break the medium ceiling")


# ── G4 — "WE COULD NOT CHECK" MUST NEVER READ AS "YOUR DOCUMENTS SUPPORT NOTHING" ───────────────
# When the verifier is unavailable every entailment flag is None, so the entailed COUNT is 0 —
# indistinguishable from a genuine no-support verdict unless the unavailable case is tested FIRST.
# Getting this order wrong tells the user their files contained no supporting evidence, which is a
# false statement about their files produced by a check that never ran. The DeBERTa load failure
# this guards against is a documented, observed event (§0au meta-tensor race), not a hypothetical.
#
# THIS GATE ALSO HID A BUG, AND THAT IS WHY IT NOW ASSERTS A SHAPE PRODUCTION CAN ACTUALLY EMIT.
# It used to probe the two cases as `_confidence_for(None, …, 0)` and `_confidence_for(0.0, …, 0)`.
# But `build_result` computes `pass_rate = round(entailed/checked, 2) if checked else None`, so a
# `pass_rate` of 0.0 with `checked == 0` is UNREACHABLE — and inside `_confidence_for`,
# `pass_rate is None` and `not checked` were therefore the SAME predicate. Whichever came first won
# every time, the other branch was dead, and both a missing verifier and a genuine "nothing citable"
# verdict returned "low" → an unmeasured 45% (`store._CONF_PCT["low"]`) on the arc meter.
# The distinction is now an explicit `unchecked=` argument, so the gate passes the REAL shape
# (`pass_rate=None, checked=0`) and separates the two cases by that flag.
def g4():
    from initiatives import from_docs as fd
    lbl, why = fd._confidence_for(None, 0, 2, 0, unchecked=True)
    ck("G4", lbl == "low", f"NLI-unavailable produced '{lbl}' instead of a held-low label")
    ck("G4", "unavailable" in why.lower(),
       "the NLI-unavailable reason does not say the check was missing — it reads as a finding about the files")
    ck("G4", "no claim" not in why.lower(),
       "an NLI outage is being reported as 'no claim was entailed', which is a false statement about the documents")
    # The real "nothing could be located" shape — pass_rate None because checked is 0, verifier fine.
    lbl2, why2 = fd._confidence_for(None, 0, 2, 0, unchecked=False)
    ck("G4", lbl2 == "none" and "nothing to verify" in why2.lower(),
       "a run where no quote could be located does not say so (the branch is dead again)")
    ck("G4", fd._confidence_for(0.0, 0, 2, 5)[0] == "none", "checked-but-nothing-entailed should be 'none'")
    ck("G4", fd._confidence_for(0.33, 1, 2, 3)[0] == "low", "weak grounding should be 'low'")
    ck("G4", fd._confidence_for(0.86, 6, 2, 7)[0] == "medium", "strong grounding should reach 'medium'")
    # STRUCTURAL: nobody may re-derive "we could not check" from `pass_rate` again — that is what
    # made the two indistinguishable. The build must pass the verifier's real availability through.
    ck("G4", "unchecked=(scores is None)" in _src(fd.build_result),
       "build_result stopped telling _confidence_for whether the verifier actually ran")
    # ...and an UNMEASURED run must never publish a percentage. The label may be held low; the
    # number may not be invented. `_CONF_PCT['low']` is 45 — the exact figure users saw.
    import server
    ck("G4", 'result.get("confidence_measured")' in _src(server._spawn_initiative_docs_build),
       "the document build no longer gates confidence_pct on a real measurement — an unchecked "
       "run will publish the band constant (45%) as if it had been measured")


# ── G5 — NO FABRICATED GROUNDING NUMBER, EVER ───────────────────────────────────────────────────
# `_build_validate_confidence` (the investigation rubric) does `gr = float(pr) if isinstance(...)
# else 0.7` — a missing pass_rate silently awards 70% grounded and ~18 of 25 points. A document
# result must never be scored by that fallback: either a real NLI rate exists, or the factor is 0
# and says "not checked".
def g5():
    from initiatives import from_docs as fd   # noqa: F401 — importing it IS this gate's check
    import server
    dcode = _code(server._build_validate_confidence_docs)
    ck("G5", "else 0.7" not in dcode,
       "the document rubric grew the investigation's default grounding rate — it must never assume one")
    ck("G5", 'gr = float(pr) if has_pr else 0.0' in dcode,
       "an unchecked document run no longer scores grounding at zero")
    ck("G5", "not checked" in dcode, "the document rubric no longer says when grounding was not checked")

    ident = {"cluster_signals": [{"id": "doc_a_1", "integration": "document"}]}
    unchecked = {"grounding": {"checked": 0, "entailed": 0, "pass_rate": None},
                 "doc_stats": {"documents": 1, "excerpts": 3, "grounded_excerpts": 0},
                 "hypotheses": [{"id": "H1", "evidence_for": ["F1"]}], "evidence_chain": []}
    out = server._build_validate_confidence_docs(unchecked, ident)
    gf = [f for f in out["factors"] if f["key"] == "grounding_strength"][0]
    ck("G5", gf["score"] == 0, f"unchecked grounding scored {gf['score']} — it must score 0, not be assumed")
    ck("G5", out["overall"] < 40, f"an entirely unverified document set scored {out['overall']}% overall")
    ck("G5", out.get("basis") == "documents", "the document rubric does not declare its basis")

    # the factors must still sum to 100 so `overall` is a real percentage
    ck("G5", sum(f["max"] for f in out["factors"]) == 100,
       "the document factor weights no longer sum to 100 — `overall` stops being a percentage")
    # ...and no factor may carry node_ids, or the Validate bar deep-links into an empty Data view
    for f in out["factors"]:
        ck("G5", not f.get("node_ids"),
           f"factor {f['key']} carries node_ids — document ids are not KG records, so the bar would "
           "link to a Data view that matches nothing")

    # a real rate is honoured verbatim
    checked_res = {"grounding": {"checked": 4, "entailed": 3, "pass_rate": 0.75},
                   "doc_stats": {"documents": 2, "excerpts": 20, "grounded_excerpts": 3},
                   "hypotheses": [{"id": "H1", "evidence_for": ["F1"]}],
                   "evidence_chain": [{"cite": "F1", "entailed": True}]}
    out2 = server._build_validate_confidence_docs(checked_res, ident)
    gf2 = [f for f in out2["factors"] if f["key"] == "grounding_strength"][0]
    ck("G5", gf2["score"] == round(0.75 * 35), f"a real pass_rate was not scored verbatim ({gf2['score']})")


# ── G6 — THE SIGNAL COUNT IS EVIDENCE, NOT PARAGRAPHS ───────────────────────────────────────────
# `finish_build` sets `signals` from `signals_total`, and `store._derive` turns >=150 signals into
# impact "high". Emitting every excerpt as a signal node would make a long PRD with four verified
# quotes read as "Signals 200, HIGH impact" — a number the product treats as "how much evidence is
# behind this". Only the passages actually cited are signals; everything read is reported separately.
def g6():
    from initiatives import from_docs as fd
    doc = "\n\n".join(f"Paragraph {i} says something specific and long enough to be a real excerpt "
                      f"about the checkout system and its behaviour under load." for i in range(60))
    quote = "Paragraph 3 says something specific and long enough to be a real excerpt about the checkout system and its behaviour under load."
    fake = json.dumps({"root_cause": "rc", "summary": "s", "hypotheses": [
        {"statement": "A statement.", "assessment": "likely", "rationale": "r", "mechanism": ["a"],
         "evidence": [{"quote": quote, "supports": "Paragraph 3 says something about the checkout system."}]}]})
    res = fd.build_result([{"name": "prd.md", "text": doc, "ext": "md"}], "T",
                          llm_fn=lambda m, **k: fake, analysis=json.loads(fake))
    nodes = res["subgraph"]["nodes"]
    ck("G6", len(nodes) == 1,
       f"{len(nodes)} signal nodes emitted for 1 cited passage — the signal count is inflated by "
       "every paragraph read, which drives impact and the headline Signals number")
    ck("G6", res["read_stats"]["excerpts_read"] > 10,
       "the number of passages actually read is no longer reported")
    ck("G6", res["stats"]["candidates"] == len(nodes),
       "stats.candidates disagrees with the emitted signal set")
    ck("G6", not res["subgraph"]["edges"],
       "the document subgraph grew edges — there is no graph behind a document, and the confidence "
       "rubric scores connectivity from the edge count")


# ── G7 — THE SYNTHESIZED RESULT SURVIVES THE REAL CONSUMERS ─────────────────────────────────────
# The entire design is "produce an investigation-shaped result and reuse the existing build". That
# only holds if the real normalizer accepts it. This runs the ACTUAL `_normalize_raw_hyps` and
# `store._derive` over a synthesized result rather than asserting on its shape by eye.
def g7():
    from initiatives import from_docs as fd
    from initiatives import store
    import server
    doc = ("The middleware treats promo codes as case-sensitive, so SAVE20 succeeds while save20 throws. "
           "This was introduced in the v2.2.1 release and affects every promotional checkout.")
    fake = {"root_cause": "Case-sensitive promo validation.", "summary": "Summary text.",
            "hypotheses": [{"statement": "Case-sensitive validation rejects lower-case codes.",
                            "assessment": "likely", "rationale": "Because the middleware is case-sensitive.",
                            "mechanism": ["v2.2.1 ships middleware", "codes compared case-sensitively",
                                          "lower-case codes throw"],
                            "evidence": [{"quote": "The middleware treats promo codes as case-sensitive, so SAVE20 succeeds while save20 throws.",
                                          "supports": "The middleware treats promo codes as case-sensitive."}]}]}
    res = fd.build_result([{"name": "a.md", "text": doc, "ext": "md"}], "Fix promo codes", analysis=fake)
    for k in ("query", "root_cause", "confidence", "grounding", "hypotheses", "evidence_chain",
              "ref_to_id", "facts", "subgraph", "stats", "source_kind"):
        ck("G7", k in res, f"the synthesized result is missing `{k}` — a build consumer reads it")
    ck("G7", res["source_kind"] == "documents", "source_kind is not the documents discriminator")
    ck("G7", "events" not in res,
       "the result grew an `events` key — there is no telemetry behind a document and the outcome "
       "factor would be scored against invented numbers")

    norm = server._normalize_raw_hyps(res["hypotheses"])
    ck("G7", len(norm) == 1, "the real hypothesis normalizer dropped a document hypothesis")
    ck("G7", norm[0]["mechanism"], "the causal mechanism was dropped by the normalizer")
    ck("G7", norm[0]["evidence_for"] == ["F1"], f"evidence refs were not preserved: {norm[0]['evidence_for']}")
    ck("G7", norm[0]["assessment"] == "likely", "the assessment was not preserved")

    d = store._derive(res)
    ck("G7", d["confidence"] in ("none", "low", "medium"),
       f"_derive produced an off-vocabulary confidence: {d['confidence']!r}")
    ck("G7", d["confidence_pct"] is not None, "no confidence percentage was derived")
    ck("G7", d["confidence_pct"] <= 76,
       f"the derived percentage {d['confidence_pct']} exceeds the medium band ceiling")

    # every cited ref must resolve — a dangling ref is a citation to nothing
    for h in res["hypotheses"]:
        for r in h["evidence_for"]:
            ck("G7", r in res["ref_to_id"], f"hypothesis cites {r}, which is not in ref_to_id")
    chain_refs = {c["cite"] for c in res["evidence_chain"]}
    ck("G7", chain_refs <= set(res["ref_to_id"]), "the evidence chain cites a ref outside the closed vocabulary")


# ── G8 — A SHARED PASSAGE IS JUDGED PER HYPOTHESIS ──────────────────────────────────────────────
# Two hypotheses may cite the same passage and make DIFFERENT claims about it. Keying the claim on
# the ref alone let the last one overwrite the others, so a well-supported hypothesis was scored
# against a different hypothesis's overreaching sentence and marked unverified for someone else's
# mistake. This was a real bug, caught by running the gate.
def g8():
    src = _read("initiatives/from_docs.py")
    ck("G8", "claim_of[(f\"H{i + 1}\", ref)]" in src,
       "per-quote claims are no longer keyed by (hypothesis, ref) — a shared passage lets one "
       "hypothesis's claim overwrite another's")
    ck("G8", "claim_of.get((h[\"id\"], ref))" in src,
       "the NLI pair no longer looks the claim up per hypothesis")
    ck("G8", "claim_of_ref" not in src, "the old ref-only claim map is still present")


# ── G9 — THE BACKGROUND BUILD'S LIFECYCLE AND ITS RESUME ────────────────────────────────────────
# `build_input` is the resume payload for BOTH kinds of background build, and they are not
# interchangeable. Without the discriminator a restart silently re-runs the INVESTIGATION derivation
# over a document payload and produces a wrong initiative with no error anywhere. And a crash BEFORE
# synthesis has no analysis to resume — resuming that would ship an initiative stating the documents
# did not explain the problem, which is a claim about files nothing ever opened.
def g9():
    import server
    from initiatives import store
    wsrc = _src(server._resume_or_finalize_stale_build)
    ck("G9", 'source_kind") or "") == "documents"' in wsrc,
       "the watchdog no longer discriminates document builds — a restart would run the investigation "
       "derivation over document input")
    ck("G9", "_spawn_initiative_docs_build" in wsrc, "the watchdog cannot resume a document build")
    ck("G9", 'isinstance(result.get("grounding"), dict)' in wsrc,
       "the watchdog no longer refuses to resume a PRE-SYNTHESIS document build — it would produce "
       "an initiative claiming the documents explained nothing, about files never read")

    fsrc = _src(store.finish_build)
    ck("G9", 'if key not in fields:' in fsrc,
       "finish_build's optional columns are no longer presence-guarded — the investigation resume "
       "path would start writing empty cards over its own lazy-build contract")
    for col in ("evidence_catalog", "hypotheses", "solutions", "confidence", "confidence_pct"):
        ck("G9", col in fsrc, f"finish_build can no longer land `{col}`")
    ck("G9", 'existing.get("build_status") not in ("pending", "running")' in fsrc,
       "finish_build lost its terminal guard — a cancelled or failed build could be resurrected as ready")

    esrc = _src(server.create_initiative_from_files_ep)
    ck("G9", "_require_workspace_member()" in esrc, "the document route is not membership-gated")
    ck("G9", "_ratelimit_heavy" in esrc, "the document route is not rate-limited")
    ck("G9", "_initiative_create_lock" in esrc, "the document create is not serialized with the other create paths")
    ck("G9", "_INITIATIVE_DOC_MAX_TOTAL_BYTES" in esrc,
       "the total staged upload size is unbounded — the bytes are held for the whole background build")
    ck("G9", "build_result" not in esrc and "extract_text" not in esrc,
       "extraction or synthesis is running in the REQUEST — both are unbounded in practice, so the "
       "request can outlive a proxy timeout and the user retries into a duplicate initiative")
    bsrc = _src(server._spawn_initiative_docs_build)
    ck("G9", "_auth_ctx.set_active" in bsrc and "_auth_ctx.reset_active" in bsrc,
       "the document build thread does not bind/reset the workspace contextvars — it would read or "
       "write the wrong database, silently")
    ck("G9", "set_build_input" in bsrc,
       "the finished analysis is not stashed for resume — a crash after synthesis would discard it")
    ck("G9", "mark_build_cancelled" in bsrc, "the document build ignores a cancel request")
    # The two payload consumers disagree on this key's name and each defaults to {} silently.
    # finish_build reads `ident` (it writes signals_list/signals_total/source_mix); the card builder
    # reads `identify`. Passing only one produced an initiative with an EMPTY Identify tab and no
    # error — found by a live DB round-trip, so it is pinned here rather than left to be re-found.
    ck("G9", '"ident": ident, "identify": ident' in _code(server._spawn_initiative_docs_build),
       "the document build passes only one spelling of the identify substrate — finish_build and "
       "_build_initiative_cards read DIFFERENT keys, so one of them silently gets {}")


# ── G10 — AN INCONCLUSIVE DOCUMENT SET MUST NOT BE LAUNDERED INTO CONTENT ───────────────────────
# The synthesizer is explicitly allowed to answer "these files do not explain the problem". Both
# downstream generators would turn that into content if simply called: the problem-statement
# fallback emits "An issue surfaced by the investigation" (no investigation ran), and that non-empty
# string then defeats `_generate_default_solutions`' own guard, so the model is asked for fixes with
# an empty root cause and invents them from the title the user typed. VERIFIED: the guard evaluates
# False with the fallback in place.
def g10():
    import server
    bcode = _code(server._spawn_initiative_docs_build)
    ck("G10", "_grounded" in bcode,
       "the document build no longer checks whether the documents established anything")
    ck("G10", "if _grounded:" in bcode and "solutions_src = []" in bcode,
       "an inconclusive document set still runs the solution generator — it would invent fixes from "
       "the initiative title")
    ck("G10", "_generate_default_solutions" in bcode
       and bcode.index("if _grounded:") < bcode.index("_generate_default_solutions"),
       "the solution generator is not behind the grounded check")
    ck("G10", bcode.index("if _grounded:") < bcode.index("_generate_problem_statement"),
       "the problem-statement generator is not behind the grounded check — its fallback writes "
       "'An issue surfaced by the investigation' into an initiative no investigation produced")
    # the real predicate, replayed: a truthy fallback `what` defeats the real guard
    ps_fallback_what = "An issue surfaced by the investigation"
    root, query = "", "Some title the user typed"
    problem = (ps_fallback_what or root or query or "").strip()
    ck("G10", bool(problem),
       "the premise of this gate no longer holds — re-check _generate_default_solutions' guard")


# ── G11 — THE DOCUMENT EVIDENCE CATALOG IS NOT KG-HYDRATED ──────────────────────────────────────
# `_freeze_evidence_catalog` stamps `resolved: bool(m)` from a `signal_clean` lookup. A document
# passage is not a KG row, so every ref would come back resolved:False — a flag that means "this
# citation pointed at a record the graph could not produce", which the UI renders as the
# record-is-gone state. A document citation IS resolved: the evidence is the quote, and it is present.
def g11():
    import server
    bsrc = _src(server._spawn_initiative_docs_build)
    ck("G11", "_docs_evidence_catalog(result)" in bsrc,
       "the document build uses the KG-hydrating freeze — every citation would render as unresolved")
    ck("G11", "_freeze_evidence_catalog" not in bsrc,
       "the document build still calls the KG-hydrating catalog builder")
    csrc = _src(server._docs_evidence_catalog)
    ck("G11", "signal_meta" not in csrc, "the document catalog performs a pointless KG lookup")
    ck("G11", 'row["resolved"] = bool(row.get("quote") or row.get("claim"))' in csrc,
       "document citations are not marked resolved from their own quote")

    # the pure mapping must actually produce rows for a synthesized result
    from initiatives import from_docs as fd
    doc = "The middleware treats promo codes as case-sensitive, so SAVE20 succeeds while save20 throws."
    res = fd.build_result([{"name": "a.md", "text": doc + " " + doc, "ext": "md"}], "T",
                          analysis={"root_cause": "rc", "summary": "s", "hypotheses": [
                              {"statement": "S.", "assessment": "likely", "rationale": "r", "mechanism": ["m"],
                               "evidence": [{"quote": doc, "supports": "The middleware is case-sensitive."}]}]})
    cat = server._docs_evidence_catalog(res)
    ck("G11", cat, "the document evidence catalog is empty for a grounded result")
    for ref, row in cat.items():
        ck("G11", row.get("resolved") is True, f"{ref} is not marked resolved")
        ck("G11", row.get("integration") == server.DOC_SIGNAL_INTEGRATION,
           f"{ref} does not carry the document integration slug")


# ── G12 — THE DOCUMENT SOURCE IS RENDERABLE ─────────────────────────────────────────────────────
# A signal whose integration slug resolves to no logo falls to a neutral letter chip everywhere in
# the product. The `web_scrape` entry in the same map exists because of exactly this bug; the
# document source needs the same treatment or every attached-file signal is unidentifiable.
def g12():
    import server
    from initiatives import from_docs as fd
    ck("G12", fd.DOC_INTEGRATION == server.DOC_SIGNAL_INTEGRATION,
       "the document integration slug has drifted between the synthesizer and the server")
    logos = _read("frontend/lib/integrationLogos.js")
    ck("G12", re.search(r"^\s{2}document:\s*\{", logos, re.M),
       "frontend/lib/integrationLogos.js has no `document` entry — every attached-file signal "
       "renders as a neutral letter chip")
    ck("G12", "INTEGRATION_SLUGS" in logos, "the integration catalog array is missing")
    m = re.search(r"const INTEGRATION_SLUGS\s*=\s*\[(.*?)\]", logos, re.S)
    ck("G12", m and "'document'" not in m.group(1) and '"document"' not in m.group(1),
       "`document` was added to INTEGRATION_SLUGS — that array is the catalog of the 18 CONNECTED "
       "integrations and drives the connect UI")


# ── G13 — THE UI ROUTES FILES TO THE DOCUMENT PATH AND NOTHING ELSE CHANGES ─────────────────────
def g13():
    page = _read("frontend/components/initiatives/InitiativesPage.js")
    api = _read("frontend/lib/initiativesApi.js")
    ck("G13", "createInitiativeFromFiles" in api, "the document create client is missing")
    ck("G13", "/api/initiatives/from-files" in api, "the client does not call the document route")
    ck("G13", "if (files.length) {" in page,
       "the modal no longer branches on attached files — the no-files path must stay the original call")
    ck("G13", "result: { query: name.trim(), root_cause: name.trim() }" in page,
       "the ORIGINAL no-files manual create call changed — that path must be byte-identical")
    ck("G13", 'build_status !== "ready"' in page,
       "a still-building initiative is not opened, so the user cannot watch the analysis arrive")
    ck("G13", "NEWINI_MAX_FILES" in page, "the modal does not bound the number of attached files")


# ── G14 (opt-in, --nli) — THE GATE ACTUALLY DISCRIMINATES ───────────────────────────────────────
# The measurement that decided the design. Checking a hypothesis STATEMENT against a quote does not
# work (a true hypothesis scored 0.003 and a fabricated one 0.006 — no signal at all). Checking the
# PER-QUOTE claim does. If this inverts, the confidence number stops meaning anything.
def g14():
    from brain import verifier
    prem = ("Engineering traced the regression to PromoValidationError being raised inside the new "
            "validation middleware. The middleware treats promo codes as case-sensitive, so SAVE20 "
            "succeeds while save20 throws.")
    true_claim = "The validation middleware treats promo codes as case-sensitive, so SAVE20 succeeds while save20 throws."
    false_claims = ["Database connection pool exhaustion was dropping checkout sessions.",
                    "Promo codes are compared case-insensitively.",
                    "The payroll system failed to run on the 30th."]
    sc = verifier.entailment_scores([(prem, true_claim)] + [(prem, f) for f in false_claims])
    t, fs = sc[0], sc[1:]
    ck("G14", t >= 0.5, f"a true per-quote claim scored {t:.3f} — below the entailment gate")
    ck("G14", max(fs) < 0.1, f"a false claim scored {max(fs):.3f} — the gate admits fabrications")
    ck("G14", t > max(fs) * 10, f"separation collapsed (true {t:.3f} vs false {max(fs):.3f})")


GATES = [("G1", g1), ("G2", g2), ("G3", g3), ("G4", g4), ("G5", g5), ("G6", g6), ("G7", g7),
         ("G8", g8), ("G9", g9), ("G10", g10), ("G11", g11), ("G12", g12), ("G13", g13)]


def main():
    want_nli = "--nli" in sys.argv
    gates = GATES + ([("G14", g14)] if want_nli else [])
    for name, fn in gates:
        try:
            fn()
        except Exception as e:                                        # noqa: BLE001
            import traceback
            FAILS.append(f"[{name}] RAISED {type(e).__name__}: {e}\n{traceback.format_exc(limit=3)}")
    print(f"\ninitiative-from-documents: {len(gates)} gates, {CHECKS} checks")
    if not want_nli:
        print("  (G14 — the NLI discrimination measurement — skipped; run with --nli to include it)")
    if FAILS:
        print(f"\n{len(FAILS)} FAILED:\n")
        for f in FAILS:
            print("  " + f)
        return 1
    print("  ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
