"""blocks/verdict.py — verdict + tldr blocks (root_cause, narrative lead, confidence).

OWNER: verdict agent. Emits the detective lead: a grounded **prose verdict** block
(root_cause as the headline + the first 2-4 lead sentences of result.answer, markdown
stripped) plus a **tldr** bullet block (≤5 bullets: what / why / status from root_cause +
events + the top recommended action). The LEAD's sections.py reuses this one list across
the sticky-verdict, headline-verdict and TL;DR sections (it distributes by block kind).

GROUNDED ONLY (O1): every value traces to a real field of `result`. Nothing invented.
If `result.root_cause` is None we still return ONE honest "no conclusive cause" prose
block (built from result.missing_data / result.answer when present) so the verdict
section is never empty — the investigation always says *something* truthful.

DETERMINISTIC (O8): pure Python, no LLM / network / randomness. All shapes come from
contract.py helpers. (No chart blocks here, so pick_viz is intentionally not imported.)
"""

import re

from .. import contract as C

# Sentence splitter: break on . ! ? followed by whitespace. Good enough for the
# narrative lead (which is plain English); deterministic, no model.
_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+")
# Inline markdown the LLM sometimes leaves in the narrative (## headers, **bold**,
# leading list markers). _clean() in contract handles ** ; we strip the rest here.
_MD_HDR = re.compile(r"^\s{0,3}#{1,6}\s*", re.MULTILINE)
_LIST_MARK = re.compile(r"^\s{0,3}(?:[-*+]\s+|\d+[.)]\s+)", re.MULTILINE)

# How many lead sentences to surface in the prose verdict (the brief: 2-4).
_LEAD_MIN_SENTENCES = 2
_LEAD_MAX_SENTENCES = 4


def _lead_paragraph(answer):
    """The narrative LEAD: text up to the first markdown ``##`` section header.

    result.answer is "<lead prose>\n\n## What happened\n...". We want only the lead
    paragraph (the human one-liner), markdown-cleaned. None-safe → "".
    """
    cleaned = C._clean(answer)
    if not cleaned:
        return ""
    # Cut at the first markdown section header ("## ...") if the model emitted one.
    head = re.split(r"\n\s*#{1,6}\s", cleaned, maxsplit=1)[0]
    # Strip any stray header / list markers that survived inside the lead.
    head = _MD_HDR.sub("", head)
    head = _LIST_MARK.sub("", head)
    # Collapse internal whitespace/newlines into single spaces.
    return " ".join(head.split()).strip()


def _lead_sentences(answer, *, lo=_LEAD_MIN_SENTENCES, hi=_LEAD_MAX_SENTENCES):
    """First 2-4 sentences of the narrative lead, rejoined. Grounded in result.answer."""
    lead = _lead_paragraph(answer)
    if not lead:
        return ""
    parts = [p.strip() for p in _SENT_SPLIT.split(lead) if p.strip()]
    if not parts:
        return lead
    take = parts[:hi]
    # If the lead paragraph yielded fewer than `lo` sentences, keep what we have
    # (don't reach past the lead into the ## body — that would change meaning).
    return " ".join(take).strip()


def _root_cause_citations(result):
    """The F#/E# refs the root cause actually draws on — grounded, not invented.

    The investigation already records this: the hypothesis whose statement IS the
    root_cause carries its supporting refs in `evidence_for`. We intersect those with
    refs that genuinely appear in `evidence_chain` (so every citation resolves to a real
    registry entry). Falls back to [] when nothing matches.
    """
    root = C._clean(result.get("root_cause"))
    if not root:
        return []

    # Refs that exist in the evidence registry (cite is "F#"/"E#"; may be None).
    valid_refs = {
        str(e.get("cite")).strip()
        for e in C.safe(result.get("evidence_chain"))
        if isinstance(e, dict) and e.get("cite")
    }

    # Find the hypothesis matching the root-cause statement and take its evidence_for.
    refs = []
    seen = set()
    for h in C.safe(result.get("hypotheses")):
        if not h:
            continue
        if C._clean(h.get("statement")) == root:
            for ref in C.safe(h.get("evidence_for")):
                r = str(ref).strip()
                if r and r in valid_refs and r not in seen:
                    seen.add(r)
                    refs.append(r)
            break
    return refs


def _first_sentence(text):
    """First sentence of `text` (markdown-clean). "" when empty. Used for tldr bullets."""
    cleaned = C._clean(text)
    if not cleaned:
        return ""
    cleaned = " ".join(cleaned.split())
    parts = [p.strip() for p in _SENT_SPLIT.split(cleaned) if p.strip()]
    return parts[0] if parts else cleaned


def _impact_bullet(result):
    """A grounded "impact" bullet from result.events (failed events / affected actors).

    Returns "" if the event counts aren't present (then no bullet — O1).
    """
    ev = result.get("events") or {}
    fails = ev.get("failure_events")
    actors = ev.get("failure_actor_count")
    try:
        fails = int(fails) if fails is not None else None
    except Exception:
        fails = None
    try:
        actors = int(actors) if actors is not None else None
    except Exception:
        actors = None
    if fails and actors:
        return f"Impact: {fails} failed checkout events across {actors} affected users."
    if fails:
        return f"Impact: {fails} failed checkout events recorded."
    if actors:
        return f"Impact: {actors} users hit a failed checkout."
    return ""


def _status_bullet(result):
    """A grounded "status" bullet from confidence + grounding. Always returns text."""
    conf = C.conf_from_result(result)
    lvl = conf.get("level") or "unverifiable"
    why = conf.get("why")
    if why:
        return f"Status: {lvl} confidence — {why}."
    return f"Status: {lvl} confidence in this conclusion."


def _action_bullet(result):
    """The top recommended action, grounded in the change tool that shipped the regression.

    Uses integration_plan.change_tools (where the deploy came from) when present; this is
    a real field of `result`, not an invented recommendation. "" if no change tool.
    """
    plan = result.get("integration_plan") or {}
    change_tools = C.safe(plan.get("change_tools"))
    tool = next((str(t).strip() for t in change_tools if str(t).strip()), "")
    if tool:
        return f"Next: review the {tool} change history to confirm and roll back the regression."
    return ""


def _tldr_bullets(result):
    """≤5 grounded bullets: what · why · impact · status · next action.

    what+why come from the root_cause / lead; impact from events; status from grounding;
    next from change_tools. Every bullet traces to a field of `result`; empties dropped.
    """
    bullets = []

    root = C._clean(result.get("root_cause"))
    lead = _lead_paragraph(result.get("answer"))

    # WHAT — the headline outcome (first sentence of the narrative lead).
    what = _first_sentence(lead)
    if what:
        bullets.append(what)

    # WHY — the root cause itself (only if it adds something beyond `what`).
    if root and root != what:
        bullets.append(f"Root cause: {root}")

    # IMPACT — grounded event counts.
    impact = _impact_bullet(result)
    if impact:
        bullets.append(impact)

    # STATUS — confidence + grounding (always available).
    bullets.append(_status_bullet(result))

    # NEXT — top action from the change tool.
    nxt = _action_bullet(result)
    if nxt:
        bullets.append(nxt)

    # Cap at 5, de-dupe while preserving order.
    out, seen = [], set()
    for b in bullets:
        b = b.strip()
        if b and b not in seen:
            seen.add(b)
            out.append(b)
        if len(out) >= 5:
            break
    return out


def build(result, ctx):
    """Return a LIST of verdict blocks (prose verdict + tldr), or a single-element list
    with an honest "no conclusive cause" prose block when result.root_cause is None.

    Block kinds: ``prose`` (the verdict; sections.py shows it in the sticky+headline
    verdict sections) and ``prose`` with a ``bullets`` payload (the TL;DR). The composer
    drops None entries, so an empty section never renders.
    """
    result = result or {}
    conf = C.conf_from_result(result)
    root = C._clean(result.get("root_cause"))

    blocks = []

    if root:
        # ── Prose verdict: root_cause as the headline, lead sentences as the body.
        lead = _lead_sentences(result.get("answer"))
        blocks.append(C.block(
            "verdict-prose", "prose",
            title=root,                       # the root cause IS the headline
            reason="The grounded answer to the question.",
            citations=_root_cause_citations(result),
            confidence=conf,
            layer=1,
            text=lead or root,                # body = narrative lead (fallback to root)
            headline=root,                    # explicit headline for the frontend
            role="verdict",
        ))
    else:
        # ── No conclusive cause — stay honest (O1). Surface what we *do* know.
        missing = C._clean(result.get("missing_data"))
        lead = _lead_sentences(result.get("answer"))
        body = lead or (
            f"The available evidence is not conclusive. Missing: {missing}"
            if missing else
            "I have no conclusive evidence for a single root cause."
        )
        blocks.append(C.block(
            "verdict-prose", "prose",
            title="No conclusive cause",
            reason="The evidence does not entail a single grounded root cause.",
            citations=[],
            confidence=conf,
            layer=1,
            text=body,
            headline="No conclusive cause",
            role="verdict",
        ))

    # ── TL;DR bullets (always; status bullet guarantees ≥1).
    bullets = _tldr_bullets(result)
    if bullets:
        blocks.append(C.block(
            "verdict-tldr", "prose",
            title="TL;DR",
            reason="A one-glance summary of what, why, impact and next step.",
            citations=_root_cause_citations(result),
            confidence=conf,
            layer=1,
            bullets=bullets,
            role="tldr",
        ))

    return blocks or None
