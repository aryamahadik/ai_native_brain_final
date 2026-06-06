"""blocks/ruled_out.py — ruled_out + caveats blocks.

OWNER: ruled_out agent.

Emits the two "honesty" blocks of the detective report, from REAL fields of `result`:

1. ``ruled_out`` — the discarded theories. Built from ``result.ruled_out[]`` PLUS the
   ``result.hypotheses[]`` whose ``assessment`` is ``ruled_out`` or ``possible``. Each
   becomes one accordion item ``{hypothesis, why|rationale, evidence_for[], evidence_against[]}``
   so the frontend can expand the reasoning. This block proves the conclusion was TESTED —
   it is returned None when there is nothing discarded AND fewer than 2 hypotheses (i.e. the
   section would be vacuous), mirroring the sections.py gate.

2. ``caveats`` — the limits. Built from ``result.missing_data`` (the gaps), ``result.caveat``
   (the explicit caveat), ``result.grounding`` (pass_rate + root_cause_entailed) and
   ``result.counter_evidence[]`` — rendered as amber warning cards. It ALWAYS builds (the
   report must always state its limits honestly). Includes the MANDATORY causal caveat: when
   ``grounding.root_cause_entailed`` is false the confidence is capped at "medium" and that
   honest ceiling is surfaced as a card so the reader is never over-sold the causal claim.

GROUNDED ONLY (O1): every value traces to a field of `result`; nothing is invented. A card /
item is omitted when its source field is missing, but the caveats block itself never collapses
to None (the causal/grounding honesty card is derivable from `grounding` even when the prose
fields are empty).

DETERMINISTIC (O8): pure Python, no LLM / network / randomness / clock. All shapes come from
contract.py helpers. No chart blocks here, so pick_viz is intentionally NOT imported (per the
brief, import it only where a builder emits chart blocks).

Returns ``[ruled_out_or_None, caveats]`` — the LEAD's sections.py drops the None and routes the
caveats-kind block to the caveats section.
"""

from .. import contract as C

# Assessments that count as "discarded / not the answer" → they belong in the ruled_out block.
# "ruled_out" = explicitly rejected; "possible" = considered-but-not-the-primary (kept here so
# the reader sees every alternative theory the investigation weighed, not only the dead ones).
_DISCARDED = ("ruled_out", "possible")


def _refs(seq):
    """Clean a list of evidence refs (``F#``/``E#``) → deduped list of non-empty strings.

    None-safe (via C.safe). Order-stable. Drops blanks. Nothing invented — these are the
    exact refs the investigation attached to the hypothesis.
    """
    out, seen = [], set()
    for ref in C.safe(seq):
        r = str(ref).strip()
        if r and r not in seen:
            seen.add(r)
            out.append(r)
    return out


def _ruled_out_items(result):
    """The accordion items for the ruled_out block, grounded + de-duplicated.

    Source 1 — ``result.ruled_out[]``: ``{hypothesis, why}`` (the investigation's own
    discard list). Source 2 — ``result.hypotheses[]`` with assessment in {ruled_out, possible}:
    carries ``statement``/``rationale``/``evidence_for``/``evidence_against`` for the expandable
    reasoning. Items are keyed by their hypothesis text so the same theory appearing in both
    sources is merged (the hypotheses entry, being richer, fills in refs + assessment).
    """
    items = []
    by_text = {}  # normalized hypothesis text → index in `items` (merge duplicates)

    def _slot(text):
        key = text.lower()
        idx = by_text.get(key)
        if idx is None:
            idx = len(items)
            by_text[key] = idx
            items.append({
                "hypothesis": text,
                "why": None,
                "assessment": None,
                "evidence_for": [],
                "evidence_against": [],
                "citations": [],
            })
        return items[idx]

    # Source 1: the explicit ruled_out[] list ({hypothesis, why}).
    for ro in C.safe(result.get("ruled_out")):
        if not isinstance(ro, dict):
            continue
        text = C._clean(ro.get("hypothesis"))
        if not text:
            continue
        it = _slot(text)
        why = C._clean(ro.get("why"))
        if why and not it["why"]:
            it["why"] = why
        if it["assessment"] is None:
            it["assessment"] = "ruled_out"  # it's in the ruled_out list → it was rejected

    # Source 2: discarded/considered hypotheses (assessment ∈ {ruled_out, possible}).
    for h in C.safe(result.get("hypotheses")):
        if not isinstance(h, dict):
            continue
        assessment = str(h.get("assessment") or "").strip().lower()
        if assessment not in _DISCARDED:
            continue
        text = C._clean(h.get("statement"))
        if not text:
            continue
        it = _slot(text)
        # The hypotheses entry is the richer source — it owns the refs + assessment + rationale.
        it["assessment"] = assessment
        rationale = C._clean(h.get("rationale"))
        if rationale and not it["why"]:
            it["why"] = rationale
        ev_for = _refs(h.get("evidence_for"))
        ev_against = _refs(h.get("evidence_against"))
        if ev_for:
            it["evidence_for"] = ev_for
        if ev_against:
            it["evidence_against"] = ev_against

    # Finalize: stable per-item citation list (every ref this item points at) + drop empties.
    final = []
    all_citations, seen_cit = [], set()
    for it in items:
        if not it["hypothesis"]:
            continue
        cites = _refs(it["evidence_for"] + it["evidence_against"])
        it["citations"] = cites
        for c in cites:
            if c not in seen_cit:
                seen_cit.add(c)
                all_citations.append(c)
        final.append(it)
    return final, all_citations


def _ruled_out_block(result):
    """The ``ruled_out`` accordion block, or None when there's nothing to show.

    O1 gate (mirrors sections.py): None when ``ruled_out`` is empty AND there are < 2
    hypotheses — that's the only state where a "ruled out" section would be vacuous. When
    we DO have ≥1 ruled_out entry or ≥2 hypotheses but the discarded/possible set happens to
    be empty (e.g. all hypotheses are "likely"), we still return None for THIS block — there
    is genuinely no discarded theory to render — and the caveats block carries the honesty.
    """
    n_ruled = len(C.safe(result.get("ruled_out")))
    n_hyp = len(C.safe(result.get("hypotheses")))
    # The brief's gate: ruled_out block is None if ruled_out empty AND < 2 hypotheses.
    if n_ruled == 0 and n_hyp < 2:
        return None

    items, citations = _ruled_out_items(result)
    if not items:
        # Nothing was actually discarded → no ruled_out content to render.
        return None

    return C.block(
        "ruled-out-list", "ruled_out",
        title="Ruled out",
        reason="The theories the investigation tested and discarded, with the reasoning.",
        citations=citations,
        confidence=C.conf_from_result(result),
        layer=2,
        items=items,
    )


# ── Caveats ─────────────────────────────────────────────────────────────────────────────
# An amber warning card. `severity` drives the frontend tint; "warn" is the default amber.

def _card(id, kind, title, body, *, severity="warn", citations=None, detail=None):
    """One caveat card (a plain dict, JSON-serializable). `kind` tags the card's origin
    (causal | grounding | missing_data | counter_evidence) for frontend grouping."""
    card = {
        "id": str(id),
        "kind": str(kind),
        "severity": severity,
        "title": C._clean(title),
        "body": C._clean(body),
        "citations": [str(c) for c in C.safe(citations)],
    }
    if detail is not None:
        card["detail"] = detail
    return card


def _grounding_cards(result):
    """The MANDATORY causal/grounding honesty cards, derived from result.grounding.

    - When ``root_cause_entailed`` is False: the causal-ceiling card — confidence caps at
      "medium" because the root-cause sentence is not directly entailed by any cited source.
      This reflects ``grounding.root_cause_entailed`` honestly and prefers the investigation's
      own ``result.caveat`` wording when present.
    - Always (when grounding was actually run, checked > 0): a grounding-rate card stating how
      many cited claims were entailed (pass_rate), so the reader sees the verification strength.
    """
    cards = []
    grounding = result.get("grounding") or {}
    checked = grounding.get("checked")
    entailed = grounding.get("entailed")
    pass_rate = grounding.get("pass_rate")
    rc_entailed = grounding.get("root_cause_entailed")
    rc_score = grounding.get("root_cause_score")

    # ── Causal ceiling — the non-negotiable honesty card.
    if rc_entailed is False:
        # Prefer the investigation's explicit caveat sentence; fall back to a grounded default.
        caveat_text = C._clean(result.get("caveat"))
        body = caveat_text or (
            "The root-cause statement is not directly entailed by a cited source."
        )
        # Make the confidence ceiling explicit and honest.
        body = (
            f"{body} Confidence is therefore capped at medium — the causal claim is supported "
            "by correlation, not by a source that states it verbatim."
        )
        detail = None
        if isinstance(rc_score, (int, float)):
            detail = {"root_cause_entailed": False,
                      "root_cause_score": round(float(rc_score), 3)}
        cards.append(_card(
            "caveat-causal", "causal",
            "Causal claim is correlation, not entailment",
            body, severity="warn", detail=detail,
        ))
    elif rc_entailed is True:
        # Honest the other way too: the root cause IS directly entailed (rare but real).
        detail = None
        if isinstance(rc_score, (int, float)):
            detail = {"root_cause_entailed": True,
                      "root_cause_score": round(float(rc_score), 3)}
        cards.append(_card(
            "caveat-causal", "causal",
            "Root cause is directly entailed by a cited source",
            "A cited source verbatim supports the root-cause statement.",
            severity="info", detail=detail,
        ))

    # ── Grounding pass-rate — how strong the overall verification was.
    if isinstance(checked, (int, float)) and checked:
        try:
            ch = int(checked)
            en = int(entailed) if entailed is not None else 0
        except (TypeError, ValueError):
            ch, en = None, None
        if ch:
            rate_txt = ""
            if isinstance(pass_rate, (int, float)):
                rate_txt = f" ({round(float(pass_rate) * 100)}% pass rate)"
            cards.append(_card(
                "caveat-grounding", "grounding",
                "Grounding strength",
                f"{en} of {ch} cited claims were entailed by their source{rate_txt}. "
                "Unentailed claims are correlated context, not proof.",
                severity="info",
                detail={"checked": ch, "entailed": en,
                        "pass_rate": (round(float(pass_rate), 3)
                                      if isinstance(pass_rate, (int, float)) else None)},
            ))
    return cards


def _caveats_block(result):
    """The ``caveats`` block — amber warning cards. ALWAYS builds (honesty is non-optional).

    Cards, in order: (1) the mandatory grounding/causal honesty cards (from result.grounding +
    result.caveat); (2) missing-data card (from result.missing_data); (3) one card per
    counter-evidence item (from result.counter_evidence[]). Every card is grounded; cards whose
    source field is empty are simply omitted. The grounding card guarantees the block is never
    empty for a real investigation, but as a final safety net we still emit a generic honesty
    card if (improbably) nothing else materialized.
    """
    cards = []
    citations = []

    # (1) MANDATORY grounding + causal honesty cards.
    cards.extend(_grounding_cards(result))

    # (2) Missing data — what we could NOT see.
    missing = C._clean(result.get("missing_data"))
    if missing:
        cards.append(_card(
            "caveat-missing", "missing_data",
            "Missing data",
            missing, severity="warn",
        ))

    # (3) Counter-evidence — facts that cut against the conclusion (one card each).
    for i, ce in enumerate(C.safe(result.get("counter_evidence"))):
        text = C._clean(ce)
        if not text:
            continue
        # Surface any F#/E# refs embedded in the counter-evidence sentence as citations.
        refs = _grounded_refs_in(text, result)
        cards.append(_card(
            f"caveat-counter-{i}", "counter_evidence",
            "Counter-evidence",
            text, severity="warn", citations=refs,
        ))
        for r in refs:
            if r not in citations:
                citations.append(r)

    # Safety net: a real investigation always has grounding, but never return an empty block.
    if not cards:
        cards.append(_card(
            "caveat-none", "grounding",
            "Confidence and limits",
            "This conclusion is based on the available evidence; treat it as a best-supported "
            "hypothesis, not a proven fact.",
            severity="warn",
        ))

    return C.block(
        "caveats-cards", "caveats",
        title="Caveats & gaps",
        reason="The limits, missing data and counter-evidence — stated so the report stays honest.",
        citations=citations,
        confidence=C.conf_from_result(result),
        layer=2,
        cards=cards,
    )


def _grounded_refs_in(text, result):
    """Extract F#/E# refs that appear in `text` AND exist in the evidence registry.

    Grounding guard: a citation is kept only if that ref is a real cited claim in
    ``result.evidence_chain`` (so the chip resolves to an actual registry entry). Deterministic
    regex scan, order-stable, de-duplicated. Nothing invented — the refs come from the
    counter-evidence sentence the investigation itself wrote.
    """
    import re
    valid = {
        str(e.get("cite")).strip()
        for e in C.safe(result.get("evidence_chain"))
        if isinstance(e, dict) and e.get("cite")
    }
    out, seen = [], set()
    for m in re.findall(r"\b([FE]\d+)\b", text or ""):
        if m in valid and m not in seen:
            seen.add(m)
            out.append(m)
    return out


def build(result, ctx):
    """Return ``[ruled_out_or_None, caveats]``.

    - ruled_out block: None when ``result.ruled_out`` is empty AND there are < 2 hypotheses,
      or when nothing was actually discarded; otherwise an accordion of discarded/possible
      theories with rationale + evidence refs.
    - caveats block: ALWAYS a block — amber warning cards for missing_data, the explicit
      caveat, the grounding pass-rate, the mandatory causal ceiling, and each counter-evidence.

    The LEAD's sections.py drops the None (ruled-out section) and reuses the caveats-kind block
    (caveats section).
    """
    result = result or {}
    return [_ruled_out_block(result), _caveats_block(result)]
