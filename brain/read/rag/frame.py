"""Evidence framing — the fix for the failures that are NOT retrieval failures.

BEAM-1M measured two abilities where we retrieve the evidence and then answer wrong:

    knowledge_update          81.8% evidence recall  ->  41.7% judged
    contradiction_resolution  58.9% evidence recall  ->  16.7% judged

Four times in five we already had the superseding fact in the prompt. What we handed the model
was thirty excerpts in relevance order, in which "I'm on Postgres" (message 12) and "we moved to
Planetscale" (message 340) sit side by side with no indication that one replaces the other. The
model is not being asked to notice a change; it is being asked to notice a change from evidence
that has had the ordering — the only signal that encodes change — stripped out of it.

So this module does three deterministic things before the model sees anything, with no extra
model call:

  1. CHRONOLOGY. Evidence is emitted in corpus order with its ordinal, never in relevance order.
  2. TIMELINE. For each anchor, every mention in sequence with a tight excerpt, so a value that
     moves is visible as a sequence rather than inferable from a pile.
  3. FLAGS. A value-drift check (does the earliest mention assert a different value than the
     latest?) and a polarity check (does one mention negate what another asserts?). Each flag is
     a POINTER — "these ordinals disagree, look" — never a conclusion. Deciding what the conflict
     means is the model's job; noticing that there is one is cheap and mechanical, and we were
     losing points because nothing was doing it.

Deliberately heuristic and deliberately loud about it: a flag is a prompt to look, so a false
positive costs the model one glance, while a false negative costs the whole answer.
"""
from __future__ import annotations

import os
import re

from .corpus import norm

EXCERPT = int(os.environ.get("RAG_EXCERPT_CHARS", "160"))
MAX_TIMELINE = int(os.environ.get("RAG_TIMELINE_MAX", "40"))
# Past ~60 full-text units the model gets worse, not better (our own LoCoMo depth sweep):
#   depth 30 -> 80%   depth 60 -> 85%   depth 90 -> 83%   depth 120 -> 82%   full context -> 82%
# The cap was 55, which sat just under our own measured optimum for no recorded reason. Set to the
# measured peak. (Raising it further is measurably WORSE, so this is a maximum, not a floor.)
MAX_EVIDENCE = int(os.environ.get("RAG_MAX_EVIDENCE", "60"))
# A negation must be within this many chars of the anchor to count as negating IT.
NEG_WINDOW = int(os.environ.get("RAG_NEG_WINDOW", "90"))

# A value the user might state and later change.
#
# DATES ARE FIRST BECAUSE THEY WERE MISSING, and that was the single most consequential omission
# in this file. Measured case: "when is the cooking class with Karen scheduled?" — the class was
# moved from March 28 to April 4, we answered March 28, and no drift flag fired because nothing
# here could see a date as a VALUE. Rescheduling is the most ordinary supersession a conversation
# contains; a change detector blind to dates is blind to most of what changes.
_VALUE = re.compile(
    r"""(?i:\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?
           (?:,?\s*\d{4})?))                     # March 28 / Apr 4th, 2026
      | (?i:\b(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*
           (?:,?\s*\d{4})?))                     # 28 March
      | \b(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}(?:/\d{2,4})?)      # 2026-04-04, 4/4/26
      | (?i:\b(\d{1,2}(?::\d{2})?\s?(?:am|pm)))  # 5pm, 5:30 pm
      | (?i:\b((?:mon|tues|wednes|thurs|fri|satur|sun)day)\b)
      | (v?\d+\.\d+(?:\.\d+)*[A-Za-z]*)          # 2.2.1, v6.1.0, 1.4b
      | (\d+(?:[.,]\d+)?\s?%)                    # 93%
      | ([$£€]\s?\d+(?:[.,]\d+)?)                # $3.45
      | (\d+(?:[.,]\d+)?\s?(?:ms|s|sec|min|mins|minutes?|h|hr|hours?|days?|weeks?|months?|years?|k|m|gb|mb|kb|tb))
      | "([^"]{2,40})"                           # "quoted"
      | '([^']{2,40})'
      | \b([A-Z][a-z0-9]+(?:[A-Z][A-Za-z0-9]+)+)\b   # CamelCase
      | \b([a-z][a-z0-9]*(?:[._-][a-z0-9]+){1,3})\b  # dotted.or_snake-case
    """, re.VERBOSE)   # NOT global IGNORECASE — see below

# ^ The date alternatives carry their own (?i:...) scope on purpose. A global re.IGNORECASE makes
# the CamelCase and dotted-identifier alternatives match ordinary lowercase words, so "moved",
# "deployed", "rescheduled" and "costs" all register as VALUES — and drift then fires on the verb
# rather than on the thing that changed. Same failure shape as the conflict detector firing on
# assistant boilerplate: a detector that flags everything tells you nothing.

_NEG = re.compile(
    r"\b(never|not|no longer|isn'?t|aren'?t|wasn'?t|weren'?t|don'?t|doesn'?t|didn'?t|"
    r"haven'?t|hasn'?t|hadn'?t|won'?t|can'?t|cannot|couldn'?t|without|stopped|dropped|"
    r"abandoned|removed|reverted|rolled back)\b", re.I)
_SWITCH = re.compile(
    r"\b(now|currently|these days|switched|migrated|moved (?:to|from)|upgraded|downgraded|"
    r"replaced|instead of|changed (?:to|from)|updated to|going with|settled on|ended up)\b", re.I)


def _excerpt(text, anchor, width=None):
    w = int(width or EXCERPT)
    t = " ".join(str(text or "").split())
    i = norm(t).find(norm(anchor)) if anchor else -1
    if i < 0:
        return t[:w] + ("…" if len(t) > w else "")
    a = max(0, i - w // 3)
    b = min(len(t), i + len(anchor) + (2 * w) // 3)
    return ("…" if a else "") + t[a:b] + ("…" if b < len(t) else "")


def _values(text):
    out = []
    for m in _VALUE.finditer(str(text or "")):
        v = next((g for g in m.groups() if g), None)
        if v and len(v) > 1:
            out.append(v.strip())
    seen, uniq = set(), []
    for v in out:
        k = norm(v)
        if k not in seen:
            seen.add(k)
            uniq.append(v)
    return uniq[:8]


def timeline(corpus, anchors, ordinals=None, cap=None):
    """Every mention of each anchor, in order, as `#ord — excerpt`.

    Scoped to `ordinals` when given (the retrieved set), else the whole corpus — for an `update`
    question the whole corpus is the right scope, because the point is to see the value move.
    """
    cap = int(cap or MAX_TIMELINE)
    scope = set(ordinals) if ordinals is not None else None
    out = {}
    for a in anchors:
        hits = sorted(corpus.phrase_hits(a))
        if scope is not None:
            inside = [o for o in hits if o in scope]
            hits = inside or hits
        if not hits:
            continue
        rows = hits if len(hits) <= cap else hits[: cap // 2] + hits[-(cap - cap // 2):]
        out[a] = [(o, _excerpt(corpus.units[o].text, a)) for o in rows]
    return out


def drift(corpus, anchors, ordinals=None, prefer_user=True):
    """Flag a value that MOVED.

    Two shapes, and the second is the common one — missing it was a real bug caught by the very
    first smoke test:

      SAME anchor, different value   "we're on v2.1" ... later ... "we're on v2.4"
      DIFFERENT anchors              "I'm using Postgres" ... later ... "we migrated to
                                     Planetscale". Nothing repeats, so a per-anchor check sees
                                     one mention each and reports no change — while a human
                                     reads the pair as the single most important fact in the
                                     history. That is precisely the knowledge_update failure.

    The cross-anchor pass keys on SWITCH LANGUAGE ("moved to", "now", "instead of", "replaced")
    rather than on a repeated token, and spans all anchors together.
    """
    flags = []
    scope = set(ordinals) if ordinals is not None else None

    def _scoped(a):
        h = sorted(corpus.phrase_hits(a))
        h = ([o for o in h if o in scope] or h) if scope is not None else h
        # A value the USER stated is what can be superseded; assistant prose restating an
        # option is not the user changing their mind. Same reasoning as conflicts().
        if prefer_user:
            us = [o for o in h if str(corpus.units[o].speaker or '').lower() == 'user']
            if len(us) >= 2:
                return us
        return h

    for a in anchors:
        hits = _scoped(a)
        if len(hits) < 2:
            continue
        first, last = hits[0], hits[-1]
        vf = set(map(norm, _values(corpus.units[first].text)))
        vl = set(map(norm, _values(corpus.units[last].text)))
        moved = any(_SWITCH.search(corpus.units[o].text) for o in hits)
        if (vf and vl and vf != vl) or moved:
            flags.append({
                "anchor": a, "first": first, "last": last,
                "first_excerpt": _excerpt(corpus.units[first].text, a),
                "last_excerpt": _excerpt(corpus.units[last].text, a),
                "switch_language": moved,
            })

    # Cross-anchor: the value moved from one named thing to another.
    seen = {f["anchor"] for f in flags}
    spread: list[tuple[int, str]] = []
    for a in anchors:
        for o in _scoped(a):
            spread.append((o, a))
    spread.sort()
    if len(spread) >= 2:
        switched = [(o, a) for o, a in spread if _SWITCH.search(corpus.units[o].text)]
        (fo, fa), (lo, la) = spread[0], spread[-1]
        if switched and fa != la and not (seen & {fa, la}):
            flags.append({
                "anchor": f"{fa} -> {la}", "first": fo, "last": lo,
                "first_excerpt": _excerpt(corpus.units[fo].text, fa),
                "last_excerpt": _excerpt(corpus.units[lo].text, la),
                "switch_language": True, "cross_anchor": True,
            })
    return flags


def _negates_anchor(text, anchor, window=None):
    """Is the negation ABOUT the anchor, or merely in the same paragraph?

    "Freeze excess food, such as cooked meals, ... do not refreeze" contains both `cooked meals`
    and a negation, and means nothing about whether the user has ever cooked. Requiring the
    negation to sit close to the anchor mention is what separates "I have never cooked meals"
    from a long unit that happens to contain both tokens.
    """
    w = int(window if window is not None else NEG_WINDOW)
    t = str(text or "")
    tn = norm(t)
    an = norm(anchor)
    starts = []
    i = tn.find(an)
    while i >= 0:
        starts.append(i)
        i = tn.find(an, i + 1)
    if not starts:                       # anchor matched by token-AND, not literally
        return bool(_NEG.search(t))
    for s in starts:
        seg = t[max(0, s - w): s + len(anchor) + w]
        if _NEG.search(seg):
            return True
    return False


def conflicts(corpus, anchors, ordinals=None, question=None):
    """Flag anchors asserted in one place and negated in another.

    THE FIRST VERSION OF THIS FUNCTION PRODUCED CONFIDENT NOISE, which is worse than producing
    nothing: it took the first unit in the set containing any negation word and the first
    containing none. On a real BEAM question ("have I ever cooked for my family?") that selected
    two pieces of generic assistant advice about freezing pre-cooked meals, while the actual
    contradiction — the user saying "I've never cooked for my family before" at #182, and
    elsewhere that they cook for a family of five — sat in the retrieved set, unflagged. The
    model was handed a flag pointing at the wrong pair and answered "Yes" with four citations.

    Three tests now have to pass, and each removes a distinct class of false positive:
      PROXIMITY  the negation must be near the anchor, not merely in the same unit.
      SPEAKER    prefer what the USER said. A contradiction in a conversation is between the
                 user's own claims; assistant text is advice, and advice that contains "don't"
                 is not the user contradicting themselves. This one test removes most of it.
      RELEVANCE  among survivors, pick the pair closest to the question, not the pair that
                 happens to come first in the corpus.
    """
    out = []
    scope = set(ordinals) if ordinals is not None else None
    sims = corpus.dense_scores(question) if question is not None else None

    def _pick(cands):
        if not cands:
            return []
        users = [o for o in cands if str(corpus.units[o].speaker or "").lower() == "user"]
        pool = users or cands
        if sims is not None:
            pool = sorted(pool, key=lambda o: -float(sims[o]))
        return pool[:3]

    for a in anchors:
        hits = sorted(corpus.phrase_hits(a))
        if scope is not None:
            hits = [o for o in hits if o in scope] or hits
        neg = [o for o in hits if _negates_anchor(corpus.units[o].text, a)]
        pos = [o for o in hits if o not in set(neg)]
        pos, neg = _pick(pos), _pick(neg)
        if pos and neg:
            out.append({
                "anchor": a,
                "asserted": pos, "negated": neg,
                "asserted_excerpt": _excerpt(corpus.units[pos[0]].text, a),
                "negated_excerpt": _excerpt(corpus.units[neg[0]].text, a),
            })
    return out


_DIRECTIVE = re.compile(
    r"\b(?:"
    r"i (?:prefer|like|want|need|hate|don'?t like|always|never|usually|tend to)"
    r"|(?:please|make sure|be sure to|remember to|from now on|going forward|in future)"
    r"|(?:i'?d like you to|i want you to|can you always|could you always|stick to|keep it)"
    r"|(?:my (?:preference|rule|style|constraint|budget|goal|target|deadline) is)"
    r"|(?:don'?t|do not|never) (?:give|show|use|include|suggest|mention|recommend)"
    r")\b", re.I)
_SENT = re.compile(r"(?<=[.!?])\s+|\n+")
STANDING_MAX = int(os.environ.get("RAG_STANDING_MAX", "14"))


def standing_facts(corpus, cap=None):
    """The user's standing instructions and preferences, extracted deterministically.

    THE 'NOT-A-CHUNK' FAILURE CLASS. Three BEAM abilities fail for a reason no retriever can fix:
    instruction_following (12.5% evidence recall), preference_following (33.3%), summarization
    (18.8%). The thing being asked about is a PROPERTY OF THE WHOLE CONVERSATION — a rule the
    user stated once, in passing, three hundred turns ago, in wording that shares almost nothing
    with the question that later tests it ("how should you format this?" vs "please keep answers
    short"). Similarity search is structurally the wrong instrument: there is nothing to be
    similar TO.

    LIGHT's answer is a scratchpad maintained by an LLM over the whole history. Ours is a regex
    over first-person directive language, run once at index time, costing no model call — because
    a standing instruction is one of the most syntactically marked things a person says, and at
    1M tokens an LLM pass over every turn is the expensive way to find a pattern that announces
    itself. Precision is the risk, not recall, so this is capped and always LABELLED as candidate
    material rather than asserted as governing.
    """
    cap = int(cap or STANDING_MAX)
    got: list[tuple[int, str]] = []
    seen: set[str] = set()
    for u in corpus.units:
        if str(u.speaker or "").lower() not in ("user", "", "none"):
            continue
        for s in _SENT.split(u.text or ""):
            s = " ".join(s.split())
            if not (12 <= len(s) <= 240) or not _DIRECTIVE.search(s):
                continue
            k = norm(s)[:80]
            if k in seen:
                continue
            seen.add(k)
            got.append((u.ordinal, s))
    if len(got) <= cap:
        return got
    # Keep the earliest (a rule is usually set up front) and the latest (a rule can be revised).
    return got[: cap // 2] + got[-(cap - cap // 2):]


def build(corpus, ordinals, *, anchors=(), intent="point", report=None, char_budget=48000,
          question=None, max_evidence=None, standing=True, ledger_block=""):
    """Render the evidence pack the answer stage reads. Returns (text, meta)."""
    ordinals = sorted(set(int(o) for o in ordinals))
    max_evidence = int(max_evidence or MAX_EVIDENCE)
    parts: list[str] = []

    # The ledger goes FIRST, above everything. Its facts are already resolved — supersession
    # closed, contradictions marked, dates normalised — so they are the only part of the pack
    # that answers rather than evidences. Position matters: injected material at the prefix
    # was measured at -30pt vs -5pt at the suffix, and the thing we WANT weighted that heavily
    # is the pre-computed answer, not a stale excerpt.
    if ledger_block:
        parts.append(ledger_block)

    if report:
        if report.get("truncated"):
            parts.append(
                f"[COVERAGE] {report['found']} units mention this; showing the {report['returned']} "
                f"most relevant. {report['truncated']} NOT shown — a count or a complete list "
                f"cannot be stated with certainty from this set.")
        elif report.get("saturated"):
            parts.append(
                f"[COVERAGE] Search saturated: this is EVERY unit in the history that mentions "
                f"{', '.join(report.get('anchors') or []) or 'the subject'}"
                + (f" (and {', '.join(report['mined'])})" if report.get("mined") else "")
                + f" — {report['returned']} units. A count or a complete list CAN be stated.")

    # FRAME FOR EVERY INTENT, not just the ones we classified as needing it.
    #
    # The framing blocks used to be gated on intent, and that made the highest-value signal in
    # the pipeline conditional on a guess. Measured failure: "how long does my meal prep usually
    # take?" was classified `summarize` (defensible — it asks for a typical value), so no
    # timeline was built, and the model answered 3 hours from the most-repeated excerpt while
    # the correct answer, 2h45, was the LATEST one. The classifier was wrong in a small way and
    # the answer was wrong in a total way.
    #
    # These blocks cost no model call and a few hundred characters. A timeline on a question
    # that did not need one is ignorable; a missing timeline on a question that did is a wrong
    # answer. So they always run, and only hub anchors are excluded — those produce noise flags
    # rather than signal.
    frame_anchors = [a for a in anchors if not corpus.is_hub(a)] if anchors else []

    # ABSENCE IS A FINDING, AND IT HAS TO BE STATED OR IT IS INVISIBLE.
    #
    # Measured regression: making retrieval much more aggressive took abstention from 33.3% to
    # 0.0%. Nothing about absence changed — what changed is that the pack is now always FULL.
    # Every question comes back with fifty units of loosely-related material, so "I don't have
    # this" stops being a reading the model can reach: it is staring at a page of evidence.
    # Better retrieval made honest ignorance harder to express, which is the opposite of what
    # better retrieval should do.
    #
    # The fix is that a search which ran and found NOTHING is positive evidence, and the pack has
    # to carry it. `phrase_hits` is exact and exhaustive, so "none of these terms occur anywhere"
    # is a fact, not a guess — and it is exactly the fact the abstention answer needs.
    if anchors:
        missing = [a for a in anchors if not corpus.phrase_hits(a)]
        if missing and len(missing) == len(anchors):
            parts.append(
                "[COVERAGE] NONE of the things asked about appear anywhere in this history: "
                + ", ".join(f"'{a}'" for a in anchors)
                + ". The search was exact and exhaustive, so this is positive evidence of "
                  "ABSENCE, not a retrieval miss. The excerpts below are the nearest available "
                  "material and probably do not answer the question.")
        elif missing:
            parts.append("[COVERAGE] Not found anywhere in this history: "
                         + ", ".join(f"'{a}'" for a in missing) + ".")

    if frame_anchors:
        tl = timeline(corpus, frame_anchors, ordinals) if intent != "point" else {}
        if tl:
            parts.append("[TIMELINE — every mention, oldest first]")
            for a, rows in tl.items():
                parts.append(f"  {a}:")
                parts.extend(f"    #{o} — {ex}" for o, ex in rows)

        df = drift(corpus, frame_anchors, ordinals)
        if df:
            parts.append("[CHANGED OVER TIME — the later statement may supersede the earlier one]")
            for f in df:
                parts.append(f"  {f['anchor']}: EARLIEST #{f['first']} \"{f['first_excerpt']}\"")
                parts.append(f"  {' ' * len(f['anchor'])}  LATEST   #{f['last']} \"{f['last_excerpt']}\"")

        cf = conflicts(corpus, frame_anchors, ordinals, question=question)
        if cf:
            parts.append("[CONFLICTING STATEMENTS — the history disagrees with itself]")
            for c in cf:
                parts.append(f"  {c['anchor']}: ASSERTED #{c['asserted'][0]} \"{c['asserted_excerpt']}\"")
                parts.append(f"  {' ' * len(c['anchor'])}  NEGATED  #{c['negated'][0]} \"{c['negated_excerpt']}\"")

    # COMPLETENESS AND FOCUS ARE DIFFERENT JOBS, so they get different parts of the pack.
    #
    # The sweep is a recall instrument: asked about a subject it returns every unit that mentions
    # it, which was 260 units on a real BEAM question where the baseline's ranker returned 30.
    # Recall went UP and the answers got WORSE — the model, handed 260 excerpts, replied to a
    # contradiction question by listing forty-two ordinals and asserting they all agreed.
    #
    # That is not a surprise, it is our own measured curve: on LoCoMo, depth 30 -> 80%,
    # 60 -> 85%, 90 -> 83%, 120 -> 82%, entire-context -> 82%. Past roughly sixty units more
    # evidence is more distractor. A retriever that reports 100% recall into a prompt the model
    # cannot read has moved the failure, not fixed it.
    #
    # So the TIMELINE above carries completeness — one tight line per mention, cheap to scan,
    # and it is what a count or an ordering is read off. The EVIDENCE below carries focus — the
    # most relevant units at full text, and no more of them than the model can actually use.
    # Selection is by relevance; RENDERING stays chronological, because order is the signal.
    body_ords = ordinals
    dropped_for_focus = 0
    if len(ordinals) > max_evidence and question is not None:
        # A CROSS-ENCODER PICKS THE SURVIVORS WHEN ONE IS AVAILABLE.
        # Cutting by dense cosine re-uses the retriever's own score to judge the retriever's own
        # output, which adds no information. A cross-encoder reads query and passage together —
        # a different judgement, and the standard tool for this exact step. Fail-open: if it is
        # off or unreachable, this falls straight back to the cosine cut.
        picked = None
        try:
            from . import rerank as _rr
            picked = _rr.order(question, ordinals, lambda o: corpus.units[o].text)
        except Exception:
            picked = None
        if picked is not None:
            body_ords = sorted(picked[:max_evidence])
        else:
            sims = corpus.dense_scores(question)
            body_ords = sorted(sorted(ordinals, key=lambda o: -float(sims[o]))[:max_evidence])
        dropped_for_focus = len(ordinals) - len(body_ords)
    elif len(ordinals) > max_evidence:
        body_ords = ordinals[:max_evidence]
        dropped_for_focus = len(ordinals) - len(body_ords)

    head = f"[EVIDENCE — {len(body_ords)} units at full text, in chronological order"
    head += (f"; {dropped_for_focus} further matching units are listed in the TIMELINE above]"
             if dropped_for_focus else "]")
    if standing and intent in ("standing", "summarize", "point", "multihop"):
        sf = standing_facts(corpus)
        if sf:
            parts.append("[STANDING INSTRUCTIONS & PREFERENCES the user stated at some point — "
                         "candidate material, verify against the excerpts before relying on one]")
            parts.extend(f"  #{o} — {t}" for o, t in sf)

    parts.append(head)
    body, used, shown = [], 0, 0
    for o in body_ords:
        r = corpus.units[o].rendered()
        if used + len(r) > char_budget:
            break
        body.append(r)
        used += len(r) + 1
        shown += 1
    parts.extend(body)
    if shown < len(body_ords):
        parts.append(f"[…{len(body_ords) - shown} further units omitted for length]")

    return "\n".join(parts), {"units": len(ordinals), "shown": shown, "chars": used,
                              "focused_out": dropped_for_focus}
