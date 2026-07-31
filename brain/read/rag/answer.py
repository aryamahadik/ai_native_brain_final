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

# A TOKEN BUDGET THAT DOES NOT ACCOUNT FOR THINKING IS A SILENT EMPTY ANSWER.
# On Fireworks/DeepSeek `max_tokens` bounds the WHOLE completion, reasoning included (§0bc: a
# 400-token budget let the model spend all 400 thinking and emit no JSON at all, and the failure
# was invisible because nothing raised). 900 is ample with effort=none and nowhere near enough
# with effort=max. The floor scales with the effort actually requested, so turning thinking up
# cannot silently turn answers off.
_EFFORT_FLOOR = {"none": 0, "low": 1500, "medium": 3000, "high": 5000, "xhigh": 7000, "max": 9000}


def _budget(base, effort):
    return max(int(base), _EFFORT_FLOOR.get(str(effort or "none").lower(), 0))
TIMEOUT = float(os.environ.get("RAG_ANSWER_TIMEOUT", "90"))
VOTES = int(os.environ.get("RAG_MCQ_VOTES", "3"))

# THE ANSWER MODEL IS THE LARGEST UNTESTED VARIABLE IN THIS WHOLE SYSTEM.
# Everything measured so far ran on one model — the FLASH tier of one family — while three
# consecutive mechanism changes came back flat. A flat mechanism result is exactly the signal
# that the ceiling may be the reader rather than the pack, and the literature agrees: swapping
# the EXTRACTOR measured "statistically unchanged" while swapping the ANSWER model measured
# +2.08. Overridable so it can be swept without touching any other code path.
# REASONING EFFORT WAS PINNED TO "none" ON EVERY BENCHMARK RUN, which quietly capped the exact
# cells we were losing. Probed on deepseek-v4-pro with a real supersession+interval question
# ("class moved Mar 28 -> Apr 4, potluck Mar 15, how many days now?"): effort=none produced a
# rambling non-answer, medium and max both produced the correct "20". §0bj measured a reasoning
# BUDGET as worth +0 on a different provider and a different task shape, and I carried that
# conclusion across without re-testing it here — the four cells that need supersession, date
# arithmetic, contradiction and cross-session joins are precisely the ones that cannot be done
# without thinking tokens.
_EFFORT = os.environ.get("RAG_ANSWER_EFFORT", "none").strip() or "none"
_MODEL = os.environ.get("RAG_ANSWER_MODEL", "").strip()
_CHAIN = [_MODEL] if _MODEL else None

_BASE = """You answer from an excerpt pack drawn out of a long history. Every excerpt is tagged
with its position (#N) and, where known, its session and time. Positions are ordered: a HIGHER
number happened LATER. That ordering is evidence, not decoration.

Ground every claim in the excerpts. Cite the positions you used as #N.

Lead with the direct answer. Never restate the question, never narrate your search, and never
add anything the excerpts do not say."""

# HOW MUCH TO SAY IS A PER-ABILITY QUESTION, and guessing it cost real points in both directions.
#
# The grader scores a list of atomic criteria, and MEASURED on the real BEAM rubrics the list
# length varies by a factor of seven:
#
#     knowledge_update  1.17   "LLM response should state: 2 hours and 45 minutes"
#     abstention        1.17   "there is no information related to the cooking class"
#     temporal          1.75   "should state: 43 days" + "from March 15 till April 17"
#     contradiction     4.00
#     summarization     6.67
#     event_ordering    7.92
#
# So a single global instruction is wrong for most cells whichever way it points. "Answer in the
# fewest words" scores 1 of 3 on temporal, whose gold is "43 days between the potluck on March 15
# and the brunch on April 27" — we were answering a bare "43". But the opposite instruction is
# equally wrong on knowledge_update, where the rubric wants ONLY the current value and every extra
# clause is dilution: stating "3 hours (updated from 2h45)" puts the superseded value in the
# PREFIX of the graded passage, and injected material at the prefix was measured at -30pt against
# -5pt at the suffix. Length now follows the rubric.
_LENGTH = {
    # KEYS MUST BE INTENTS, NOT BENCHMARK ABILITY NAMES. The first version of this table keyed
    # on "temporal" and "contradict" — and "temporal" is not one of the eight intents, so that
    # entry was dead code while every temporal question fell through to `enumerate` and was told
    # "list every item with its position, then the total". For "how many days between X and Y"
    # that is the wrong instruction, and it cost -16.7 on temporal_reasoning; `standing` getting
    # a one-line directive against a 2.83-criteria rubric cost -22.1 on preference_following.
    # A directive keyed to a name the router never emits is silent: nothing errors, the cell just
    # quietly gets someone else's instruction.
    "point": "\nOne or two sentences: the value itself, plus the specific date, name or quantity "
             "it rests on. Not a description of where it is.",
    "update": "\nAnswer with THE CURRENT VALUE ITSELF as the very first thing you write, in one "
              "sentence. Do not open with the old value. If what it replaced is worth noting, "
              "that goes in a trailing clause at the END — never before the answer.",
    "standing": "\nQuote the instruction, say what it obliges, and name any specifics it "
                "mentions (amounts, formats, limits). Two or three sentences.",
    "multihop": "\nGive the answer AND each specific fact it was combined from, with its value.",
    "contradict": "\nState the conflict, then BOTH values with their positions.",
    "enumerate": "\nIf an [INTERVALS COMPUTED IN CODE] block is present this is a QUANTITY "
                 "question: give that number and the two dates it came from, and do not list "
                 "anything. Otherwise list every item with its position, then the total.",
    "order": "\nGive the full sequence oldest-first, each step named with its date or position.",
    "summarize": "\nCover every distinct topic. Each bullet names concrete decisions and values.",
}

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

Then write ONLY the current value as your answer. The grader is looking for that value and
nothing else, so do not lead with what it replaced and do not narrate the change — a superseded
value sitting in front of the answer is read as part of the answer. If it genuinely matters, note
the replacement in a short trailing clause.
If the two newest rows disagree with no ordering between them, do not pick — report both.""",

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

# Both halves of this are load-bearing and they pull against each other on purpose.
# Over-caution measured at 11 points lost (19% refusal with the evidence in hand), and
# under-caution took abstention from 33.3% to 0.0% once retrieval got aggressive enough that
# every pack looks full. The resolution is that the two cases are DISTINGUISHABLE from the
# COVERAGE line, so the instruction points at that line instead of setting a global posture.
_ABSTAIN = """
Read the [COVERAGE] line first.
  · If it says the searched terms appear NOWHERE in the history, then the history genuinely does
    not contain this. Write EXACTLY ONE sentence saying there is no information about it in the
    conversation, and STOP. Do not list what you searched, do not tour the nearest excerpts, do
    not add a helpful summary of adjacent material — that is scored as an answer, and it is the
    wrong one. A fluent answer to a question the history never addressed is the worst output you
    can produce.
  · Otherwise the evidence is here. Do not refuse merely because no single excerpt restates the
    question: if the facts are present and only need to be combined, ordered, or read in
    sequence, answer them."""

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


# CHAIN-OF-NOTE: triage the excerpts OUT LOUD before answering.
#
# Measured on LongMemEval with retrieval held PERFECT, so it is purely a reading-strategy
# effect and cannot be confused with a retrieval gain: GPT-4o NL+Direct 0.862 -> NL+CoN 0.910;
# Llama-3.1-70B 0.744 -> 0.848. Up to 10.2 absolute points for ~200-500 extra output tokens in
# the SAME call.
#
# One trap worth naming: in the same figure, rendering the evidence as JSON with a DIRECT answer
# scored 0.822 — WORSE than plain prose. JSON only wins in combination with CoN (0.924). So the
# structure is not what helps; the explicit triage is. Our pack is prose-shaped, which is the
# right half of that pair to be on.
#
# The published protocol notes every excerpt. At our pack size that is ~55 lines of output before
# a word of answer, so relevant excerpts get one short line each and the irrelevant ones are
# dismissed together — keeping the mechanism (say which evidence counts, before using it) without
# paying for a per-excerpt essay.
_CHAIN_OF_NOTE = """
Before answering, write a short NOTES block:
  NOTES:
    #<id> — one clause on what this excerpt contributes, and its position/date
    ... one line per excerpt that actually bears on the question ...
    ignored: #<id>, #<id>, ...   (the rest, no explanation needed)
Then write ANSWER: and answer using ONLY the excerpts you marked relevant.
If two relevant excerpts conflict, the one at the LATER position is the current state — say so
and name both. Keep the notes terse; the answer is what matters."""

CHAIN_OF_NOTE = os.environ.get("RAG_CHAIN_OF_NOTE", "0") not in ("0", "", "false", "no")


def _strip_notes(text):
    """Return just the answer. The notes are a thinking scaffold, not output for a reader."""
    t = str(text or "")
    for marker in ("\nANSWER:", "ANSWER:"):
        i = t.rfind(marker)
        if i >= 0:
            return t[i + len(marker):].strip() or t.strip()
    return t.strip()


def answer(question, evidence, *, intent="point", extra="", seed=7, max_tokens=None,
           chain_of_note=None):
    from ... import llm_core
    con = CHAIN_OF_NOTE if chain_of_note is None else bool(chain_of_note)
    working = intent in _WORKING_INTENTS or con
    sys = (_BASE + "\n\n" + _BY_INTENT.get(intent, _BY_INTENT["point"])
           + _LENGTH.get(intent, "") + _ABSTAIN)
    if con:
        sys += "\n" + _CHAIN_OF_NOTE
    if working:
        sys += _HANDOFF
    if extra:
        sys += "\n\n" + extra
    raw = llm_core.call_llm_with_fallback(
        [{"role": "system", "content": sys},
         {"role": "user", "content": f"{evidence}\n\nQUESTION: {question}\n\nANSWER:"}],
        max_tokens=_budget(max_tokens or (MAX_TOKENS + 500 if working else MAX_TOKENS), _EFFORT),
        timeout=TIMEOUT,
        temperature=0.0, seed=seed, reasoning_effort=_EFFORT, chain=_CHAIN) or ""
    return _strip_notes(raw) if working else raw


# Intents whose contract asks the model to SHOW WORKING before answering.
#
# THIS SET EXISTS BECAUSE THE WORKING WAS BEING GRADED. The `update` contract says "STEP 1 — list
# every excerpt stating a value; STEP 2 — sort oldest to newest; STEP 3 — answer from the last
# row", and nothing removed that table from the reply. So a rubric judge received an extraction
# worksheet with the answer somewhere inside it, and knowledge_update scored 37.5% — BELOW the
# 50.0% of a plain baseline with no scaffold at all, despite 87.6% evidence recall. The procedure
# was helping the model and hurting the score at the same time.
#
# §0bj already measured the underlying principle: a reasoning PROMPT is worth +10 while a
# reasoning BUDGET is worth 0. Telling the model the procedure works. Making the reader read it
# does not. So the working is still requested — it is just terminated by an explicit marker and
# cut away before anyone sees it.
_WORKING_INTENTS = {"update", "order", "enumerate", "multihop", "contradict"}

_HANDOFF = """

Do the working above first, then write a line containing only:
ANSWER:
and after it give the answer by itself — complete, self-contained, and readable without the
working. Everything before that line is discarded, so do not put the answer only in the working."""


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
                max_tokens=_budget(max_tokens or MAX_TOKENS, _EFFORT), timeout=TIMEOUT,
                temperature=0.0 if i == 0 else 0.35, seed=seed + i * 101,
                reasoning_effort=_EFFORT, chain=_CHAIN) or ""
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
