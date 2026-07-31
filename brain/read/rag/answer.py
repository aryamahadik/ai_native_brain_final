"""The answer stage — intent-specific instruction, and a vote only where a vote pays.

Two measured facts drive this file.

  A reasoning PROMPT is worth +10; a reasoning BUDGET is worth +0 at 3x the latency (§0bj).
  What moved the number was telling the model the PROCEDURE — resolve each relative time word
  against its stamp, connect facts across excerpts — not giving it more tokens to think in.
  So each intent gets a procedure, and none of them get a raised reasoning_effort.

  Over-caution cost 11 points; refusal ran at 19% while the evidence was in the prompt (§0bj).
  But abstention scored 75.0% on BEAM and is worth keeping. Both are true, and the resolution is
  that the two cases are DISTINGUISHABLE from the evidence pack: when the coverage report says
  the search saturated and the anchor appears nowhere, absence is a finding; when we merely
  returned the top thirty of many, absence is ignorance. The prompts say exactly that, per intent,
  instead of applying one global posture that has to be wrong half the time.
"""
from __future__ import annotations

import os
import re
from collections import Counter

MAX_TOKENS = int(os.environ.get("RAG_ANSWER_MAX_TOKENS", "900"))
TIMEOUT = float(os.environ.get("RAG_ANSWER_TIMEOUT", "90"))
VOTES = int(os.environ.get("RAG_MCQ_VOTES", "3"))

_BASE = """You answer from an excerpt pack drawn out of a long history. Every excerpt is tagged
with its position (#N) and, where known, its session and time. Positions are ordered: a HIGHER
number happened LATER. That ordering is evidence, not decoration.

Ground every claim in the excerpts. Cite the positions you used as #N.
Answer the question that was asked, directly, in the fewest words that are complete."""

_BY_INTENT = {
    "point": """The pack contains the answer. State it plainly and name the value.
If several excerpts touch it, prefer the most specific one.""",

    "enumerate": """You are being asked for a COUNT or a COMPLETE LIST.
Work from the TIMELINE if one is present — it is the full set of mentions, in order.
List each item once with the position it came from, then give the total.
Read the [COVERAGE] line before you commit to a number: if it says the search saturated, the
count is exact and you should state it as exact. If it says units were not shown, give the count
you can see and say it is a lower bound.""",

    "order": """You are being asked about SEQUENCE. Position numbers are the ordering.
Lay the relevant events out oldest-first with their positions, then answer.
Do not reorder by importance and do not skip an intermediate step — the sequence IS the answer.""",

    # The two contracts below are written to a measured shape, not composed freehand.
    #
    # `update`: the failure mode is that in-context evidence persuades a model far LESS reliably
    # for facts that changed over time than for static ones (measured: 72.5% -> 57.7% persuaded,
    # and the same gap in three other model families). Simply having the newer value in the prompt
    # does not make the model use it. Forcing an explicit extract-sort-select pass before the
    # answer is what converts held evidence into a used answer.
    "update": """You are being asked what is TRUE NOW about something that may have changed.

Before answering, do this explicitly and briefly:
  STEP 1 — list every excerpt that states a value for the asked attribute, as
           (position, value, is-it-flagged-as-a-change).
  STEP 2 — sort those oldest to newest by position.
  STEP 3 — answer with the value from the LAST row.

Write the current value first, then name what it replaced: "X (updated from Y at #N)".
Never present a superseded value as current. If the two newest rows disagree with no ordering
between them, do not pick — report both and say which positions they came from.""",

    # `contradict`: WikiContradict measured this exact intervention on this exact failure —
    # 10.4% -> 43.8% correct on 253 human-annotated conflict instances, from changing the answer
    # CONTRACT alone: no retrieval change, no extra sampling, no larger model. The same work
    # showed models already DETECT the conflicts they fail to report (77-88%), so what was
    # missing was never comprehension, it was the instruction to say it out loud.
    "contradict": """You are being asked about something the history may state inconsistently.

If two excerpts assert incompatible things about the same subject, your FIRST sentence must say
so — "The history contains contradictory information about X." Then:
  · quote BOTH statements with their positions,
  · attribute each to when it was said,
  · do NOT pick a winner and do NOT silently prefer the more frequent one,
  · close by asking which one holds.

A confident one-sided answer to a question the history answers two ways is wrong even when the
side you picked is the true one. Read the [CONFLICTING STATEMENTS] block if present, but do not
rely on it — it is a mechanical hint and it can miss a conflict or point at a spurious one.
If the history genuinely does not conflict, answer normally and do not manufacture a conflict.""",

    "summarize": """Synthesize across the whole pack. Cover every distinct topic that appears,
not just the most frequent one. Be concrete: name the specific decisions, values and outcomes.
Structure it as short bullets, each carrying its positions.""",

    "standing": """You are being asked about an instruction or preference the user stated once and
expects to be honoured. Find the statement, quote it with its position, and say plainly what it
obliges. If a later excerpt revises it, the later one governs.""",

    "multihop": """The answer is not in any single excerpt. Identify the two or three facts that
must be combined, state each with its position, then state the conclusion they force.""",
}

_ABSTAIN = """
If the pack does not contain the answer, say so plainly and briefly — do not construct a
plausible one. Say what you DID find that was closest. But do not refuse merely because no single
excerpt restates the question: if the facts are present and only need to be combined or read in
order, answer."""

_MCQ = """You answer a multiple-choice question from an excerpt pack drawn out of a long document.

Method:
  1. Read the options. Note what each one would REQUIRE the document to say.
  2. Go through the excerpts for evidence for and against each option.
  3. Eliminate the options the excerpts contradict.
  4. Choose the best-supported survivor.

The excerpts are a retrieved subset, so the decisive sentence may be missing. That is not a
reason to refuse or to guess blindly — reason from what IS present, use elimination, and commit
to the most likely option. Exactly one option is correct.

End your reply with the single letter A, B, C or D on its own final line, and nothing after it."""


def answer(question, evidence, *, intent="point", extra="", seed=7, max_tokens=None):
    from ... import llm_core
    sys = _BASE + "\n\n" + _BY_INTENT.get(intent, _BY_INTENT["point"]) + _ABSTAIN
    if extra:
        sys += "\n\n" + extra
    return llm_core.call_llm_with_fallback(
        [{"role": "system", "content": sys},
         {"role": "user", "content": f"{evidence}\n\nQUESTION: {question}\n\nANSWER:"}],
        max_tokens=int(max_tokens or MAX_TOKENS), timeout=TIMEOUT,
        temperature=0.0, seed=seed, reasoning_effort="none") or ""


def _letter(s):
    """The last standalone A-D in the reply. Anchored so a stray 'A' inside a word cannot win,
    and read from the END because the instruction puts the verdict on the final line."""
    m = re.findall(r"(?:^|[^A-Za-z])([A-D])(?:[^A-Za-z]|$)", str(s or "").strip())
    return m[-1] if m else "?"


def answer_mcq(question, options, evidence, *, votes=None, seed=7, max_tokens=None):
    """Answer a 4-way MCQ. Returns (letter, detail).

    Self-consistency is applied ONLY here. On an open answer, three samples give three wordings
    a judge scores separately and nothing is gained; on a 4-way choice the samples vote on the
    same discrete symbol, which is exactly the shape majority voting was built for. Votes are
    drawn at distinct seeds — same seed, temperature 0, would just produce the same sample
    three times and cost three calls for one vote.
    """
    from ... import llm_core
    n = int(votes if votes is not None else VOTES)
    opts = "\n".join(f"{L}. {o}" for L, o in zip("ABCD", options))
    user = f"{evidence}\n\nQUESTION:\n{question}\n{opts}\n\nReason, then give the letter:"
    picks, first = [], ""
    for i in range(max(1, n)):
        try:
            r = llm_core.call_llm_with_fallback(
                [{"role": "system", "content": _MCQ}, {"role": "user", "content": user}],
                max_tokens=int(max_tokens or MAX_TOKENS), timeout=TIMEOUT,
                temperature=0.0 if i == 0 else 0.35, seed=seed + i * 101,
                reasoning_effort="none") or ""
        except Exception:
            continue
        first = first or r
        L = _letter(r)
        if L in "ABCD":
            picks.append(L)
        # Unanimous after two -> a third cannot change it. Save the call.
        if len(picks) >= 2 and len(set(picks)) == 1 and n > 2 and i >= 1:
            break
    if not picks:
        return "?", {"votes": [], "text": first}
    c = Counter(picks)
    top = c.most_common()
    # Tie -> trust the temperature-0 sample, which is the reproducible one.
    if len(top) > 1 and top[0][1] == top[1][1]:
        return picks[0], {"votes": picks, "tied": True, "text": first}
    return top[0][0], {"votes": picks, "tied": False, "text": first}
