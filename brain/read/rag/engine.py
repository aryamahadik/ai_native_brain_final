"""The engine: analyze -> route -> retrieve -> frame -> answer.

The one architectural claim this file makes: RETRIEVAL STRATEGY IS A FUNCTION OF THE QUESTION,
and picking it is worth more than tuning any single retriever. Measured motivation, on BEAM-1M
with one fixed top-30 hybrid across all ten abilities:

    event_ordering        3.0% evidence recall
    instruction_following 12.5%
    summarization         18.5%

Those three are not ranking failures. Ranking answers "which units match best"; they ask
"which units are ALL of them", "where is the one thing said once, long ago", "what does the
whole span cover". Same corpus, same encoder, same fusion — different question shape, and the
fixed strategy was structurally unable to serve them.

So: one cheap classification call, then one of five retrievers, then deterministic framing that
restores the ordering signal the pack had been throwing away, then an intent-specific answer.
"""
from __future__ import annotations

import os
import time

# Import the NAMES, not the modules. `from . import analyze` resolves against the package
# namespace, where __init__ also binds `analyze` to the FUNCTION — so which object you get
# depends on __init__'s line order. That is a landmine, and it is the second time this package
# has stepped on it (see the note in __init__ about `retrieve`). Names cannot be shadowed.
from . import ledger as _ledger   # noqa: F401 — binds the SUBMODULE name (see the shadowing note above)
from .planner import EXHAUSTIVE as _EXHAUSTIVE
from .planner import analyze as _analyze_fn
from . import answer as _answer
from . import frame as _frame
from . import retrieve as _retrieve

K_POINT = int(os.environ.get("RAG_K_POINT", "320"))
K_SUMMARIZE = int(os.environ.get("RAG_K_SUMMARIZE", "800"))
K_MULTIHOP = int(os.environ.get("RAG_K_MULTIHOP", "260"))
WINDOW_BEFORE = int(os.environ.get("RAG_WINDOW_BEFORE", "1"))
WINDOW_AFTER = int(os.environ.get("RAG_WINDOW_AFTER", "1"))
# Cap on the classifier-independent anchor union; above this the anchors are not a subject.
SAFETY_SWEEP_MAX = int(os.environ.get("RAG_SAFETY_SWEEP_MAX", "2200"))
# LongBench v2 Fig 4: ~32k retrieved tokens beats a 128k full context by +4.1 points, and we
# were sitting at ~9k — on the steep part of that curve, paying for the wrong thing.
K_MCQ = int(os.environ.get("RAG_K_MCQ", "64"))
MCQ_EVIDENCE = int(os.environ.get("RAG_MCQ_EVIDENCE", "64"))
# Slots reserved for EACH option's own evidence before fusion allocates the rest.
OPTION_QUOTA = int(os.environ.get("RAG_OPTION_QUOTA", "6"))


def retrieve(corpus, question, plan=None, *, k=None, options=None):
    """Route to a retriever. Returns (ordinals, report).

    `options` (a multiple-choice question's answer choices) are retrieval queries in their own
    right — see the note in `ask`.
    """
    plan = plan or _analyze_fn(question)
    intent = plan["intent"]
    anchors, subs = plan["anchors"], plan["subqueries"]
    report = {"intent": intent, "strategy": ""}

    # OPTION-AWARE RETRIEVAL. For a multiple-choice question the four choices carry most of the
    # retrievable content — the stem is often "which of the following is true about X" while the
    # discriminating nouns live in the options. Retrieving on the question alone searches for the
    # wrong text. Each option is fused in as its own query so the pack contains the evidence that
    # CONFIRMS and the evidence that REFUTES, which is what elimination needs. (LongBench v2's own
    # reference harness concatenates the choices into the retrieval query; we go further and give
    # each one its own ranking so a single long option cannot dominate the fused list.)
    per_option: dict[str, list[int]] = {}
    if options:
        subs = list(subs) + [f"{question} {o}" for o in options if str(o).strip()]
        # PER-OPTION QUOTA. Fusing the four option-queries is necessary but not sufficient: RRF
        # is a popularity vote, so an option whose evidence is scarce — often the correct one on
        # a hard item — can be outvoted into the discard pile by three distractors that each
        # match a lot of text. Elimination cannot rule out an option whose evidence never made
        # the pack. So each option is guaranteed its own top-Q slots before fusion decides the
        # rest, which makes the pack ARGUMENTATIVELY complete rather than merely relevant.
        for i, o in enumerate(options):
            if str(o).strip():
                per_option[str(i)] = _retrieve.rank(corpus, [f"{question} {o}"], k=OPTION_QUOTA)

    if intent in _EXHAUSTIVE and anchors:
        ords, rep = _retrieve.sweep(corpus, question, anchors, subs)
        report.update(rep)
        report["strategy"] = "sweep"
    elif intent == "summarize":
        # Coverage AND the ranked pool. `cover` alone is diverse but narrow, and a summarization
        # gold set averages 26 ids spread across the whole conversation — measured at 43.4% recall
        # on MMR alone, and MMR maximises spread, not completeness. Unioning the wide ranked pool
        # is what turns a representative sample into something approaching the actual span.
        ords = sorted(set(_retrieve.cover(corpus, question, k=int(k or K_SUMMARIZE)))
                      | set(_retrieve.rank(corpus, [question, *subs], k=int(k or K_SUMMARIZE))))
        report["strategy"] = "cover+rank"
    elif intent == "multihop":
        ords = _retrieve.multihop(corpus, question, subs, k=int(k or K_MULTIHOP), anchors=anchors)
        report["strategy"] = "multihop"
    else:
        ords = _retrieve.rank(corpus, [question, *subs], k=int(k or K_POINT))
        report["strategy"] = "rank"

    # RECALL MUST NOT DEPEND ON THE CLASSIFIER BEING RIGHT.
    #
    # Measured failure: "how long does my meal prep usually take?" is a knowledge_update question
    # whose answer is the LATEST of several stated durations. The classifier called it
    # `summarize` — a defensible reading — so it retrieved by coverage, never saw the unit
    # containing "2 hours and 45 minutes", and answered 3 hours from the two it did see. One
    # arguable classification, one completely wrong answer.
    #
    # So the anchor sweep is unioned in for EVERY intent, not only the exhaustive ones. It is
    # lexical, needs no model, and costs a set union. The classifier now decides only how the
    # evidence is FRAMED and how the answer is INSTRUCTED — both of which degrade gracefully when
    # it is wrong — while what gets retrieved no longer hinges on a judgement call.
    #
    # Bounded: hub anchors are excluded, and the focus cap downstream keeps the prompt readable,
    # so a wide union raises recall without re-creating the 260-unit pack that made answers worse.
    if anchors and report["strategy"] != "sweep":
        extra: set[int] = set()
        for a in anchors:
            if not corpus.is_hub(a):
                extra |= corpus.phrase_hits(a)
        if extra and len(extra) <= SAFETY_SWEEP_MAX:
            before = len(ords)
            ords = sorted(set(ords) | extra)
            report["safety_sweep_added"] = len(ords) - before

    if per_option:
        before = len(ords)
        for lst in per_option.values():
            ords = sorted(set(ords) | set(lst))
        report["option_quota_added"] = len(ords) - before

    if intent in ("point", "multihop", "standing"):
        # A pronoun's referent is in the previous turn; an answer's elaboration is in the next.
        # Only for intents whose packs are small enough to afford the widening.
        ords = corpus.window(ords, WINDOW_BEFORE, WINDOW_AFTER)
    report["returned"] = len(ords)
    return ords, report


def ask(corpus, question, *, options=None, plan=None, char_budget=48000, votes=None, seed=7):
    """Full pipeline. `options` (4 strings) switches to MCQ mode. Returns a dict."""
    t0 = time.perf_counter()
    plan = plan or _analyze_fn(question, seed=seed)
    t_plan = time.perf_counter()

    ords, report = retrieve(corpus, question, plan, options=options,
                            k=(K_MCQ if options else None))
    t_ret = time.perf_counter()

    # THE LEDGER: facts resolved at write time, so supersession / contradiction / date
    # arithmetic are looked up rather than reasoned about. Attached to the corpus so a
    # conversation is only extracted once.
    lb = ""
    led = getattr(corpus, "_ledger", None)
    if led is not None:
        terms = list(plan["anchors"]) + ([plan["attribute"]] if plan.get("attribute") else [])
        lb = led.render(terms or [question])
        if plan["intent"] in ("temporal", "multihop", "point") or "how many days" in str(question).lower():
            iv = led.interval_days(terms or [question])
            if iv:
                lb += ("\n  [INTERVALS COMPUTED IN CODE — use these numbers, do not re-derive]\n"
                       + "\n".join(f"    {a.attribute} ({a.when}) -> {b.attribute} ({b.when}) = {d} days"
                                    for a, b, d in iv[:5]))

    ev, meta = _frame.build(corpus, ords, anchors=plan["anchors"], intent=plan["intent"],
                            report=report, char_budget=char_budget, question=question,
                            max_evidence=(MCQ_EVIDENCE if options else None),
                            ledger_block=lb)
    if options:
        letter, detail = _answer.answer_mcq(question, options, ev, votes=votes, seed=seed)
        text = detail.get("text", "")
    else:
        letter, detail = None, {}
        text = _answer.answer(question, ev, intent=plan["intent"], seed=seed)
    t_end = time.perf_counter()

    return {
        "answer": text, "letter": letter, "plan": plan, "report": report,
        "ordinals": ords, "evidence_chars": meta["chars"], "vote": detail.get("votes"),
        "ms": {"plan": (t_plan - t0) * 1000, "retrieve": (t_ret - t_plan) * 1000,
               "answer": (t_end - t_ret) * 1000, "total": (t_end - t0) * 1000},
    }
