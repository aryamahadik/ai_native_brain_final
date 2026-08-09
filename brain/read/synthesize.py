"""R10 — Synthesize + R11 — NLI ground-gate.

Hybrid synthesis: Mistral-Medium writes a query-aware detective briefing in flowing
prose (structured markdown sections, @timestamps, F#/E# on every claim). Mandatory
evidence anchors + full dossier constrain the LLM. Falls back to deterministic
expanded prose if the LLM output is too short or missing citations.
"""
import re

from .. import config, verifier
from . import llm, detective as detective_mod, viz as viz_mod, casefile

from .reasoner_prompt import SYSTEM as _SYSTEM   # the verbatim ATMOSPHOR read-path reasoner prompt
from . import investigator_findings as inv_findings   # deterministic pre-synth findings (world-class upgrade)


def _premise_for(ref, pack, kg):
    ep = (pack.get("event_premise") or {}).get(ref)
    if ep:
        return ep
    nid = pack["ref_to_id"].get(ref)
    if not nid:
        return ""
    cands = []
    if kg.is_signal(nid):
        s = kg.signals.get(nid, {})
        cands.append((s.get("normalized_text") or "").strip())
        cands.append((s.get("embed_text") or "").strip())
    cands.append(kg.label(nid))
    for f in pack["facts"]:
        if f["ref"] == ref and f.get("quote"):
            cands.append(str(f["quote"]).strip())
            break
    parts = []
    for c in sorted([c for c in cands if c], key=len, reverse=True):
        if any(c.lower() in p.lower() for p in parts):
            continue
        parts.append(c)
    return " ".join(parts)[:1000]



def _chain_premise(ref, cited_refs, pack, kg, budget):
    """Premise for ONE chain claim: its own cited record FIRST, then the other records the
    same hypothesis cites, to `budget` chars.

    ROOT-CAUSE FIX (2026-08-09). A causal chain claim ("the hardcoded currency caused the
    declines") is an INFERENCE over several records; `_premise_for` supplies exactly one, so
    single-premise NLI could not entail it no matter how well evidenced it was — the claim is
    true of the evidence SET and of no single member. That is not a tuning problem, it is a
    category error, and it is why `pass_rate` collapsed to 0% on document-only corpora and
    took the causal verdict down with it (all three gate reasons key on that one number).

    MEASURED on real record/claim shapes, single-ref → cited-set: true claims kept 3/6 → 6/6
    with fabrications admitted 0/4 → 0/4; a correct causal link went 0.000 → 0.990 and a
    near-verbatim restatement 0.499 → 0.996. The gate got BETTER at discriminating, which is
    the only reason this is safe to widen.

    Own-ref-first is load-bearing: truncation then only ever drops corroborating context,
    never the record the claim actually cites.
    """
    own = _premise_for(ref, pack, kg)
    parts, used = ([own], len(own)) if own else ([], 0)
    for other in cited_refs:
        if other == ref or used >= budget:
            continue
        text = _premise_for(other, pack, kg)
        if not text:
            continue
        parts.append(text)
        used += len(text) + 1
    return " ".join(parts)[:budget]


def _nli_gate_chain(chain, pack, kg):
    """Score each chain claim against the evidence its hypothesis cites.

    Returns `(rows, checked, entailed, pass_rate, unmeasured)`.

    ⚠️ AN UNRESOLVABLE PREMISE IS *UNMEASURABLE*, NOT REFUTED (root-cause fix 2026-08-09).
    `_premise_for` returns "" whenever a ref's node carries no retrievable text, and
    `verifier.entailment_scores` maps an empty premise to exactly 0.0. The old loop counted
    that into `checked` with `ok=False`, so a chain whose evidence text could not be resolved
    scored a clean `0/N = 0%` — indistinguishable on the wire from a chain whose every claim
    was tested and refuted, and it drove all three causal-gate reasons at once. That is the
    "a missing measurement must not render as a measured zero" rule, and it was the one
    number the entire causal verdict rested on.
    """
    valid = set(pack["ref_to_id"]) | set(pack.get("event_premise") or {})
    out, checked, entailed, unmeasured = [], 0, 0, 0
    rows, pairs = [], []
    tmap = detective_mod.build_ref_time_map(pack)
    # The refs this hypothesis cites, in chain order, deduped — the evidence the claims are
    # meant to follow from, and therefore the premise each one is scored against.
    cited = list(dict.fromkeys(c.get("cite") for c in chain if c.get("cite") in valid))
    budget = config.ANSWER_NLI_PREMISE_CHARS
    for c in chain:
        ref = c.get("cite")
        claim = str(c.get("claim", "")).strip()
        if not claim:
            continue
        premise = _chain_premise(ref, cited, pack, kg, budget) if ref in valid else ""
        rows.append((claim, ref if ref in valid else None, bool(premise)))
        if premise:
            pairs.append((premise, claim))
    # Phase 4: ONE batched pass. The wider premise budget is passed explicitly so the write
    # path's calibrated NLI_MAX_CHARS=400 (which gates what enters the KG) is untouched.
    scores = verifier.entailment_scores(pairs, max_chars=budget)
    si = 0
    for claim, ref, measurable in rows:
        ok, score = None, None
        if measurable:
            checked += 1
            score = round(scores[si], 3)
            si += 1
            ok = score >= config.ANSWER_NLI_ENTAIL_MIN
            entailed += int(ok)
        elif ref:
            unmeasured += 1          # cited a real ref, but no source text could be resolved
        out.append({"claim": claim, "cite": ref,
                    "node_id": pack["ref_to_id"].get(ref), "entailed": ok, "nli_score": score,
                    "unmeasured": bool(ref) and not measurable,
                    "timestamp": tmap.get(ref)})
    pass_rate = round(entailed / checked, 2) if checked else None
    return out, checked, entailed, pass_rate, unmeasured


def _narrative_contract(pack):
    """Evidence-proportional final-answer contract.

    We validate reasoning capabilities rather than a fixed report template. Sparse investigations
    can remain concise; a rich causal pack must have enough room to explain a conclusion, chronology,
    impact, alternatives, and uncertainty. This prevents a model from accepting an attractive but
    unhelpful one-paragraph summary merely because it contains three citations.
    """
    facts = pack.get("facts") or []
    event_facts = pack.get("event_facts") or []
    rich = (len(facts) >= config.SYNTH_RICH_MIN_FACTS or
            len(event_facts) >= config.SYNTH_RICH_MIN_EVENT_FACTS)
    return {
        "rich": rich,
        "min_chars": (max(config.SYNTH_NARRATIVE_MIN_CHARS, config.SYNTH_RICH_MIN_CHARS)
                      if rich else config.SYNTH_NARRATIVE_MIN_CHARS),
        "min_cites": config.SYNTH_RICH_MIN_CITES if rich else 3,
        "requires_event_cite": bool(event_facts),
        "requires_fact_cite": bool(facts),
    }


def _narrative_quality(text, pack):
    """Return `(ok, reasons, contract)` without constraining the report's natural shape."""
    contract = _narrative_contract(pack)
    if not text:
        return False, ["empty narrative"], contract
    reasons = []
    if len(text) < contract["min_chars"]:
        reasons.append(f"too short ({len(text)} chars; need {contract['min_chars']})")
    cite_kinds = re.findall(r"\((F|E)\d+\)", text)
    if len(cite_kinds) < contract["min_cites"]:
        reasons.append(f"too few citations ({len(cite_kinds)}; need {contract['min_cites']})")
    if contract["requires_fact_cite"] and "F" not in cite_kinds:
        reasons.append("no grounded-record citation")
    if contract["requires_event_cite"] and "E" not in cite_kinds:
        reasons.append("no telemetry citation")
    if contract["rich"]:
        normalized = re.sub(r"\s+", " ", text.lower())
        # These are semantic capabilities, not mandatory headers. They hold for any causal domain.
        required = {
            "confidence": r"\b(?:high|medium|low) confidence\b|\bconfidence\s*[:—-]",
            "causal account": r"\b(?:cause|causal|because|driver|mechanism|trigger|led to|resulted in)\b",
            "time/order": r"\b(?:before|after|timeline|earlier|later|within|on \w+ \d{1,2}|\d{4}-\d{2}-\d{2})\b",
            "falsifier or limitation": r"\b(?:could break|falsif|limitation|uncertain|missing|would change|cannot|not confirm)\b",
        }
        for label, pattern in required.items():
            if not re.search(pattern, normalized, re.I):
                reasons.append(f"missing {label}")
    return not reasons, reasons, contract


def _primary_evidence_chain(primary, pack):
    """Rebuild the winning hypothesis's exact cited path for NLI validation.

    The previous gate scored a writer-oriented selection of mixed survivor beats. With a large KG,
    those beats included unrelated-but-relevant context and could reject a well-supported causal path.
    R8 already records the source refs that support the winning hypothesis; checking that ledger is
    precise, auditable, and still conservative.
    """
    primary = primary or {}
    valid = set(pack.get("ref_to_id") or {}) | set(pack.get("event_premise") or {})
    refs = []
    for ref in primary.get("evidence_for") or []:
        if ref in valid and ref not in refs:
            refs.append(ref)
    facts = {f.get("ref"): f for f in (pack.get("facts") or [])}
    event_premise = pack.get("event_premise") or {}
    chain = []
    for ref in refs:
        if ref in event_premise:
            claim = str(event_premise[ref]).strip()
        else:
            fact = facts.get(ref) or {}
            claim = str(fact.get("quote") or fact.get("label") or "").strip()
        if claim:
            chain.append({"claim": claim[:900], "cite": ref})
    return chain


# Phase 1 (One Brain): the old _ruled_out_llm — a separate evidence-free LLM call that
# fabricated verification claims ("Investigation confirmed the flag is correctly set") and
# could contradict the final prose — is DELETED. The ruled-out panel now derives
# deterministically from R8's grounded per-hypothesis ledger via casefile.derive_ruled_out
# (statement + evidence_against refs + rationale, labeled per doctrine 10.9).


def _structural_confidence(pack):
    """HIGH confidence derived from the EVIDENCE STRUCTURE rather than NLI prose-scoring: a
    high-VOLUME failure concentration on one version with a clean comparison build, corroborated
    across several independent tools. This is the firewall against UNDER-confidence on a
    smoking-gun case — DeBERTa-MNLI scores a correct narrative near 0, so the chain pass_rate must
    NOT drag a strong case down. Returns 'high' or None — only ever used as a FLOOR (never a cap)."""
    scan = (pack or {}).get("event_scan") or {}
    vbs = [v for v in (scan.get("version_breakdown") or []) if isinstance(v, dict)]
    if len(vbs) < 2:
        return None

    def _n(d, k, default):                    # None-safe getter — a legitimate 0/0.0 must NOT be
        v = d.get(k, default)                 # coerced by an `or default` idiom (0.0 is falsy!).
        return default if v is None else v

    top = max(vbs, key=lambda v: _n(v, "failure", 0))
    others = [v for v in vbs if v is not top]
    if not others:
        return None
    healthy = min(others, key=lambda v: _n(v, "failure_pct", 100.0))
    strong_version = (
        _n(top, "failure_pct", 0.0) >= config.STRUCT_CONF_FAIL_PCT
        and _n(top, "total", 0) >= config.STRUCT_CONF_MIN_VERSION_TOTAL
        and _n(top, "failure", 0) >= config.STRUCT_CONF_MIN_FAILURES
        and _n(healthy, "total", 0) >= 30
        and _n(healthy, "failure_pct", 100.0) <= config.STRUCT_CONF_HEALTHY_PCT)
    tools_with_failures = sum(1 for x in (scan.get("by_integration_outcome") or [])
                              if _n(x, "failure", 0) > 0)
    if strong_version and tools_with_failures >= config.STRUCT_CONF_MIN_TOOLS:
        return "high"
    return None


def _causal_confidence_cap(pack, root_cause):
    """Return (maximum_label, reasons) for *causal mechanism* confidence.

    Strong telemetry can prove that an outcome is concentrated in a cohort/version. It cannot by
    itself prove which mechanism caused every failure. This separates those two questions and is
    intentionally domain-agnostic: it inspects dated change/symptom beats and only compares an
    error's coverage when that error is actually named by the proposed cause.
    """
    reasons = []
    facts = list((pack or {}).get("facts") or [])
    changes = [f for f in facts if detective_mod._beat_kind(f) == "deploy" and f.get("time")]
    symptoms = [f for f in facts
                if detective_mod._beat_kind(f) in ("error", "metric", "incident", "confirm")
                and f.get("time")]
    if changes and symptoms:
        first_change = min(str(f["time"]) for f in changes)
        first_symptom = min(str(f["time"]) for f in symptoms)
        if first_symptom < first_change:
            reasons.append("a relevant symptom predates the first dated candidate change")

    scan = (pack or {}).get("event_scan") or {}
    versions = [v for v in (scan.get("version_breakdown") or []) if isinstance(v, dict)]
    errors = [e for e in (scan.get("top_errors") or []) if isinstance(e, dict)]
    root = str(root_cause or "").lower()
    if versions and errors and root:
        cohort = max(versions, key=lambda v: int(v.get("failure") or 0))
        failures = int(cohort.get("failure") or 0)
        matching = [e for e in errors if str(e.get("message") or "").lower() in root]
        if failures > 0 and matching:
            count = max(int(e.get("count") or 0) for e in matching)
            if 0 <= count <= failures:
                coverage = count / failures
                if coverage < config.CAUSAL_HIGH_MIN_MECHANISM_COVERAGE:
                    reasons.append(
                        f"the named mechanism directly covers only {coverage:.1%} of the highest-failure cohort")
    return ("medium" if reasons else "high"), reasons


def _has_named_mechanism_in_evidence(pack, path_chain=None):
    """True when the evidence pack contains a NAMED, high-volume mechanism (a specific error
    string that appears many times AND is referenced in either the top-errors telemetry or a
    grounded fact). This is the domain-agnostic 'smoking-gun mechanism' test — an error name
    that recurs across the corpus, backed by a source document that mentions it. Independent
    of DeBERTa NLI, which scores correct free prose near 0."""
    scan = (pack or {}).get("event_scan") or {}
    errors = [e for e in (scan.get("top_errors") or []) if isinstance(e, dict)]
    if not errors:
        return False
    top = errors[0]
    if int(top.get("count") or 0) < config.STRUCT_CONF_MIN_FAILURES // 2:
        return False
    err_name = str(top.get("message") or "").strip().lower()
    if len(err_name) < 6:
        return False
    facts = (pack or {}).get("facts") or []
    for f in facts:
        blob = (str(f.get("label") or "") + " " + str(f.get("quote") or "")).lower()
        if err_name in blob:
            return True
    for row in (path_chain or []):
        if err_name in str(row.get("claim") or "").lower():
            return True
    return False


def _qualitative_corroboration(pack, path_chain, pass_rate):
    """Document-sourced analogue of the telemetry `smoking_gun` — returns (ok, detail).

    WHY THIS EXISTS (2026-08-09). The only override on the causal gate was `smoking_gun`, and
    it requires `_structural_confidence == "high"`, which requires a VERSION COHORT (≥2
    versions, ≥50 tagged events, ≥85% failure against a ≤15% healthy build, ≥3 tools). A
    Jira/Slack/Confluence/Linear corpus cannot produce a version breakdown at all, so for a
    document-only investigation the escape hatch was unreachable BY CONSTRUCTION and the whole
    verdict fell back to DeBERTa entailment of free prose — which this file already documents
    in three places as scoring a correct narrative near 0. That combination withholds the
    verdict on every qualitative investigation regardless of how strong the documents are.

    The qualitative equivalent of "≥3 independent tools reporting one named error" is
    "independent tools reporting one mechanism": several distinct SOURCE RECORDS, from more
    than one connected tool, on the hypothesis's own causal path.

    This is NOT a bypass. It still requires a grounding FLOOR — if not one claim on the path
    is entailed by the evidence it cites, the verdict is still withheld. And confidence is
    still capped downstream by `_causal_confidence_cap`, so a corroborated qualitative case
    lands at medium, never high.
    """
    rows = [r for r in (path_chain or []) if str(r.get("cite") or "").startswith("F")]
    refs = {str(r.get("cite")) for r in rows}
    if len(refs) < config.QUAL_CORROB_MIN_RECORDS:
        return False, None
    # Independent tools: the connected source each cited record came from (jira, slack, ...).
    by_ref = {str(f.get("ref")): f for f in (pack or {}).get("facts") or []}
    sources = {str((by_ref.get(r) or {}).get("source") or "").split("/")[0].strip().lower()
               for r in refs}
    sources.discard("")
    if len(sources) < config.QUAL_CORROB_MIN_SOURCES:
        return False, None
    # Grounding FLOOR — corroboration substitutes for a HIGH entailment rate, never for all of
    # it. A path where nothing at all entails stays withheld.
    if pass_rate is None or pass_rate < config.QUAL_CORROB_MIN_GROUNDED:
        return False, None
    return True, (f"{len(refs)} source records across {len(sources)} independent tools "
                  f"({', '.join(sorted(sources))})")


def _causal_evidence_gate(pack, pass_rate, path_grounded, structural_confidence, path_chain=None,
                          *, checked=None, unmeasured=0):
    """Decide whether the evidence can support a causal *verdict*.

    Narrative records are valuable for surfacing a mechanism, but a claim that one
    caused a product outcome requires product/transaction outcome telemetry as well as
    a sufficiently grounded evidence chain.  This does not hide uncertainty: it turns
    a causal answer into a clearly labelled hypothesis and states the missing test.

    STRUCTURAL-OVERRIDE (regression fix 2026-07-14): a case with STRONG structural evidence
    (STRUCT_CONF thresholds all cleared: e.g. 96% failure on one version vs 0% on another,
    ≥3 tools reporting, ≥30 failures, ≥50 version total) AND a NAMED high-volume mechanism
    (a specific error string appearing ≥15× and referenced in a source document) is a
    'smoking-gun' case. DeBERTa-MNLI scores correct free prose near 0, so keying the causal
    verdict on chain-NLI alone silently withholds the verdict on THE strongest cases. When
    both conditions hold we allow the verdict — the confidence CAP is still enforced by
    `_causal_confidence_cap` downstream (medium/high depending on mechanism coverage), so
    we never overstate; we just stop labelling a smoking-gun as 'cannot verify'.

    QUALITATIVE ROUTE (2026-08-09). There are now THREE routes to a verdict, one per shape of
    evidence a real investigation can have: a grounded chain over its cited evidence, the
    telemetry smoking-gun above, or `_qualitative_corroboration` — independent tools reporting
    the same mechanism in documents. The third exists because the smoking-gun needs a VERSION
    COHORT, so a Jira/Slack/Confluence corpus could not reach any override and every
    document-only investigation was withheld regardless of how strong its records were.

    Two other measurement defects fixed at the same time, both of which drove this gate:
      · the chain was scored against ONE cited record when a causal claim is an inference over
        the SET a hypothesis cites (see `_chain_premise`);
      · an UNRESOLVABLE premise was counted as a refuted claim (see `_nli_gate_chain`), which
        is what produced a clean "0% entailed" on a chain that was never actually tested.
    And the three reasons this returned were ONE measurement stated three times — `chain_grounded`
    and `path_grounded` are the same comparison, and `qualitative_causal_proof` requires both — so
    a reader saw three independent evidentiary failures where one test had been run.
    """
    scan = (pack or {}).get("event_scan") or {}
    contract = scan.get("evidence_contract") or {}
    reasons = []
    # `checked is None` = a caller that does not track measurability (the narrow contract tests
    # and external callers); those keep the original semantics exactly.
    enough_measured = checked is None or checked >= config.ANSWER_MIN_MEASURED_CLAIMS
    chain_grounded = (pass_rate is not None
                      and pass_rate >= config.ANSWER_CAUSAL_MIN_GROUNDING
                      and enough_measured)
    # A direct, well-grounded source statement can establish a qualitative mechanism
    # (for example, an incident report explicitly identifying its defect) even when a
    # workspace has no analytics connector. Otherwise a business/outcome investigation
    # needs aligned product/transaction telemetry; generic tickets alone are hypotheses.
    # A causal path is grounded when its R8 hypothesis-ledger records clear NLI. This is stronger
    # than NLI-testing an arbitrary assortment of prose beats, yet never treats a model-written
    # conclusion itself as a source document.
    # `None` preserves the narrow DB-free contract test / external callers that pass an already
    # validated qualitative path but do not materialize its rows. Real investigations always supply
    # `path_chain`, where a concrete F-record is required.
    has_mechanism_record = (bool(path_grounded) if path_chain is None else
                            any(str(row.get("cite") or "").startswith("F")
                                for row in path_chain))
    qualitative_causal_proof = chain_grounded and path_grounded and has_mechanism_record
    # STRUCTURAL SMOKING-GUN — strong version-cohort structure + a named high-volume mechanism
    # referenced in a source doc is causal proof, independent of NLI-on-free-prose noise.
    smoking_gun = (structural_confidence == "high"
                   and _has_named_mechanism_in_evidence(pack, path_chain))
    qual_ok, qual_detail = _qualitative_corroboration(pack, path_chain, pass_rate)

    # THREE independent routes to a causal verdict, one per shape of evidence a real
    # investigation can have: a grounded chain over eligible telemetry, a telemetry
    # smoking gun, or corroborating documents across independent tools.
    if qualitative_causal_proof and (contract.get("eligible_for_business_metrics")
                                     or has_mechanism_record):
        verified_by = "a grounded causal chain over its cited evidence"
    elif smoking_gun:
        verified_by = "a named high-volume mechanism concentrated in one cohort"
    elif qual_ok:
        verified_by = f"corroborating records across independent tools — {qual_detail}"
    else:
        verified_by = None

    if verified_by is None:
        # ONE deficit stated ONCE. Previously this appended three reasons that ALL reduced to
        # the same `pass_rate >= ANSWER_CAUSAL_MIN_GROUNDING` test — `chain_grounded` and
        # `path_grounded` are literally the same comparison, and `qualitative_causal_proof`
        # requires both. A reader saw three independent evidentiary failures where the system
        # had made one measurement, which overstates the deficit and hides what to fix.
        if not chain_grounded:
            need = int(config.ANSWER_CAUSAL_MIN_GROUNDING * 100)
            if pass_rate is None or not enough_measured:
                # NOT the same fact as a low score, and it must never be reported as one: the
                # source text behind these citations could not be retrieved, so the chain was
                # never actually tested.
                reasons.append(
                    f"the causal chain could not be verified — the source text behind its "
                    f"citations could not be retrieved for "
                    f"{unmeasured or 'all'} of its claims")
            else:
                reasons.append(
                    f"the causal chain is not sufficiently supported by the records it cites "
                    f"(only {int(pass_rate * 100)}% of its claims were entailed; {need}% needed)")
        if not contract.get("eligible_for_business_metrics") and not has_mechanism_record:
            reasons.append("no product-aligned behavioral or transaction telemetry passed the "
                           "evidence contract, and no source record names the mechanism")
        if not reasons:                       # grounded, but not corroborated by any route
            reasons.append("the evidence supports the individual observations but not the causal "
                           "link between them")
    return {
        "verdict_allowed": not reasons,
        "status": "verified" if not reasons else "hypothesis_only",
        "reasons": reasons,
        "smoking_gun": smoking_gun,
        "qualitative_corroboration": qual_ok,
        "verified_by": verified_by,
    }


def _repair_prompt(base_prompt, quality_reasons, contract, target=None):
    """One bounded rewrite request when a final writer returned an under-specified answer.

    `target` is the computed confidence label. Naming it here matters: "missing confidence" is by
    far the most common miss, and telling the model the exact sentence to write fixes it far more
    reliably than telling it what was wrong (state what to do, not what not to do — the same
    principle the system prompt was rewritten around)."""
    # Name the MISSING PIECE concretely rather than restating the complaint. MEASURED on a live
    # run, a draft was rejected for "missing confidence; missing falsifier or limitation; too few
    # citations" — three abstract labels the writer has no obvious way to act on. Each of these
    # says exactly what sentence to add, which is the difference between a repair that works and
    # one that returns the same draft (state what to do, not what went wrong).
    fixes = []
    joined = " ".join(quality_reasons).lower()
    if target and "confidence" in joined:
        fixes.append(f"Include the sentence '{target.title()} confidence' with the evidence reason "
                     f"for it, in your own words.")
    if "falsifier" in joined or "limitation" in joined:
        fixes.append("Add one sentence naming the concrete observation that would show this "
                     "conclusion is wrong, and one naming what you could not check.")
    if "citation" in joined:
        fixes.append(f"Attach a (F#)/(E#) ref to each load-bearing claim until at least "
                     f"{contract['min_cites']} appear — use only refs you were given.")
    if "causal account" in joined:
        fixes.append("Write the chain explicitly: what happened, what it caused, and how you know "
                     "each link.")
    if "time/order" in joined:
        fixes.append("State the order of events with their dates, and whether anything relevant "
                     "predates the trigger.")
    fix = (" " + " ".join(fixes)) if fixes else ""
    return (
        base_prompt
        + "\n\nQUALITY REVIEW — your prior draft was not displayable because it was "
        + "; ".join(quality_reasons)
        + "." + fix
        + " Rewrite the COMPLETE investigation now. Do not mention this review or summarize the "
          "draft. Preserve all grounding, but provide the causal account, chronology, competing "
          "explanations, and what would change the conclusion. Use at least "
        + str(contract["min_chars"])
        + " visible characters and at least "
        + str(contract["min_cites"])
        + " inline F#/E# citations. Keep the required casefile trailer."
    )


_CONF_RX_PAIR = [
    # "high confidence" / "medium confidence" / "low confidence" (any case)
    (re.compile(r"\b(?:high|medium|low)\s+confidence\b", re.I), "pair"),
    # "Confidence: HIGH" / "confidence — medium" / "confidence: low" (label AFTER "confidence")
    (re.compile(r"\bconfidence\s*[:=—–-]\s*(?:high|medium|low)\b", re.I), "colon"),
]


def _align_narrative_confidence(narrative, confidence):
    """Keep every reader-facing confidence label aligned with the computed case-file confidence.

    Handles BOTH orderings (`high confidence` AND `Confidence: HIGH`) and rewrites ALL
    occurrences (not just the first) — a badge/prose mismatch appears when the model wrote its
    own confidence and the downstream cap disagrees. Previously the regex missed
    `Confidence: HIGH` (colon form) so a medium badge would sit next to a HIGH prose label."""
    if not narrative:
        return narrative or ""
    text = str(narrative)
    conf = str(confidence or "low").lower()
    pair_label = f"{conf.title()} confidence"                  # "Medium confidence"
    colon_label = f"Confidence: {conf.upper()}"                # "Confidence: MEDIUM"
    for rx, kind in _CONF_RX_PAIR:
        text = rx.sub(pair_label if kind == "pair" else colon_label, text)
    return text


def _hypothesis_only_narrative(query, pack, reasons):
    """A deterministic, citation-preserving fallback when a causal result would overstate
    the evidence.  It reports the records, not a model's speculative causal prose."""
    facts = (pack or {}).get("facts") or []
    lines = [
        "## Verdict",
        f"I cannot verify a root cause for **{query}** from the connected evidence. The current "
        "records may suggest a hypothesis, but they do not establish that it caused the reported outcome.",
        "",
        "## What is grounded",
    ]
    for f in facts[:6]:
        ref = f.get("ref") or "source"
        source = f.get("source") or "connected source"
        label = str(f.get("label") or f.get("quote") or "record").strip()
        if label:
            lines.append(f"- {source}: {label[:340]} ({ref})")
    if len(lines) == 4:
        lines.append("- No directly citable source records were retained.")
    lines += [
        "",
        "## What would verify it",
        "Connect product analytics or transaction events for the affected funnel, then compare the "
        "outcome before and after the suspected change with a defined denominator and time window.",
        "",
        "## Why the verdict is limited",
    ]
    lines.extend(f"- {reason}." for reason in reasons)
    return "\n".join(lines)


def synthesize(kg, query, r8, debate_out, stage_digests=None, bound=None, agent_out=None,
               on_reasoning=None):
    pack = r8["evidence_pack"]
    primary = next((h for h in r8["hypotheses"] if h["id"] == r8["primary"]),
                   r8["hypotheses"][0] if r8["hypotheses"] else None)
    if primary is None:
        rc = "Inconclusive — no hypotheses could be formed from the evidence."
        return {"root_cause": rc, "confidence": "low", "narrative": rc, "evidence_chain": [],
                "ruled_out": [], "missing_data": debate_out.get("missing_data", ""),
                "counter_evidence": debate_out.get("counter_evidence", []), "caveat": None,
                "grounding": {"checked": 0, "entailed": 0, "pass_rate": None}}

    ruled = [h for h in r8["hypotheses"] if h is not primary]
    # R8's statement is the PRE-narrative hypothesis — used to brief the model and as the
    # last-resort verdict fallback. The shipped root_cause is derived from the FINAL
    # narrative below (One Brain: the verdict widgets/memory must match the prose).
    r8_statement = str(primary.get("statement", "")).strip() or "Inconclusive."
    root_cause = r8_statement
    verdict_source = "hypothesis"
    fallback_narrative = detective_mod.build_expanded_narrative(
        pack, query, root_cause, hypotheses=r8.get("hypotheses"), debate_out=debate_out)
    fallback_chain = detective_mod.build_evidence_chain_from_pack(pack, query=query)
    hypothesis_chain = _primary_evidence_chain(primary, pack)

    narrative = fallback_narrative
    # Validate the source path selected by R8 whenever it is available; the broad, diverse chain
    # remains the transparent fallback for a degraded reasoner run.
    raw_chain = hypothesis_chain or fallback_chain
    trailer = None
    ruled_out = casefile.derive_ruled_out(r8["hypotheses"], r8.get("primary"))
    synth_reasoning = ""        # gpt-oss live reasoning (the REAL chain-of-thought) — captured below
    evidence_payload = ""       # the ONE consolidated payload actually sent to the model

    synth_status = "no_llm"
    if llm.have_keys():
        dossier = detective_mod.build_dossier(
            kg, query, pack, bound or {}, r8, debate_out,
            agent_out=agent_out, stage_digests=stage_digests,
        )
        anchors = detective_mod.build_mandatory_anchors(pack, query)
        tel = detective_mod._telemetry_prose(pack)  # noqa: SLF001 — shared formatter
        # GROUNDED chart menu — the real charts available for THIS investigation (data is
        # pre-computed by viz.py; the model only chooses WHICH + WHERE, never the data).
        menu = viz_mod.chart_menu(kg, query, pack, bound or {},
                                  r8.get("hypotheses"), pack.get("event_scan"))
        menu_text = ("\n".join(f"  [[CHART:{m['ref']}]] — {m['desc']}" for m in menu)
                     if menu else "  (no charts available for this question)")
        # Strong cohort telemetry establishes outcome association. It must clear the independent
        # mechanism/time cap before it can become *causal* high confidence.
        _sc_pre = _structural_confidence(pack)
        _causal_cap_pre, _cap_reasons_pre = _causal_confidence_cap(pack, root_cause)
        # WORLD-CLASS UPGRADE: give the writer a CONVERGED confidence target for EVERY case, not
        # just strong-structure ones. Without a target model calibration diverges wildly
        # (DeepSeek→MEDIUM correctly, Nemotron→LOW over-cautious for the same evidence). The
        # target is the framework's own math: cap the confidence at whatever `_causal_confidence_cap`
        # returned. A model may go LOWER only for a specific, evidence-cited reason NOT already
        # captured by the framework's caveats (which are: mechanism coverage %, temporal integrity,
        # missing artifact, structural strength). Upgrading ABOVE the target is forbidden.
        _tgt = _causal_cap_pre if _sc_pre == "high" else _causal_cap_pre   # always a target now
        # WORLD-CLASS UPGRADE: pre-compute deterministic sharp findings the model would otherwise
        # miss half the time (anomalies · prior context · M/E-line inconsistencies). Injected
        # into the prompt so ANY model converges on the same rigor — closes the DeepSeek/Nemotron
        # divergence gap. See investigator_findings.py for the ground-truth rationale.
        try:
            _findings_block = inv_findings.build_findings_block(pack, r8, kg=kg, query=query)
        except Exception as _fe:                              # noqa: BLE001 — never break synth on a helper
            print(f"[synth] investigator_findings failed (soft): {type(_fe).__name__}: {_fe}", flush=True)
            _findings_block = ""
        user = (
            f"USER QUESTION: {query}\n\n"
            f"GROUNDED RECORDS (cite the relevant ones by their (F#) ref; bucket unrelated "
            f"clusters as background per your instructions — do NOT force every one in):\n"
            f"{anchors}\n\n"
            f"TELEMETRY SUMMARY:\n{tel or '(none)'}\n\n"
            + ((_findings_block + "\n\n") if _findings_block else "")
            # Phase 2 measure-then-write: M-lines are EXACT DB counts measured from the
            # trigger-derived window AFTER reasoning — cite them verbatim like E-lines.
            + (("MEASURED COUNTS (M-lines — exact, receipt-backed; window: "
                + str((pack.get('measure_window') or {}).get('source', '')) + "):\n"
                + "\n".join(pack.get('measured') or []) + "\n\n")
               if pack.get('measured') else "")
            # EXTERNAL WEB SIGNAL — grounded "what people are saying online" from the scraped
            # external corpus ingested for this investigation. Weave it in as the voice-of-customer
            # dimension (a distinct EXTERNAL perspective, not internal telemetry); cite it as such.
            + (("EXTERNAL WEB SIGNAL (what people are saying online — grounded in scraped sources):\n"
                + pack.get('external_summary') + "\n\n")
               if pack.get('external_summary') else "")
            + ("NUMBERS DISCIPLINE: when version, cohort, or time-window telemetry is available, "
               "lead with the relevant concentration as 'X of Y = Z%'; if you ALSO cite a cross-tool "
               "total, label exactly what it counts. Never present two different totals as if they "
               "were one number. Copy identifiers, build names, and dates exactly as evidenced; do "
               "not re-case, abbreviate, or normalize them.\n\n")
            # TONE, NOT SUBSTANCE (2026-07-26). This block used to shout — "MUST"/"MUST NOT"/
            # "DO NOT" in caps — which (a) contradicted the calm register the system prompt now
            # teaches, and instruction CONFLICT is handled worse by models than either instruction
            # alone, and (b) is the documented negative-instruction pattern that backfires. The
            # CONSTRAINT is unchanged and is anyway enforced downstream in code by
            # `_align_narrative_confidence`, which rewrites every label to this same computed
            # value. What the block actually needs to buy is that the model's PROSE argues
            # consistently with that label — stating the target and the reasoning behind it does
            # that better than ordering compliance.
            + ((f"CONFIDENCE FOR THIS CASE: {_tgt.lower()}.\n"
                + (f"That level comes from the evidence structure — {'; '.join(_cap_reasons_pre)}. "
                   f"Those weaknesses are already counted, so write your reasoning around them "
                   f"rather than deducting for them a second time. "
                   if _cap_reasons_pre else
                   f"The cohort concentration is strong and the named mechanism covers most of the "
                   f"failure cohort, which is what supports that level. ")
                + f"Write '{_tgt.title()} confidence' and give the evidence reason for it in your "
                  f"own words. If you find a weakness this misses — a source-provenance problem, an "
                  f"anomalous record you can name, a contradictory measurement — go lower and say "
                  f"which one; that is the only reason to move off it.\n\n")
               if _tgt else
               ("CONFIDENCE: rate your confidence in the causal attribution honestly, and treat any "
                "inferred secondary detail as a precision caveat rather than the headline.\n\n"))
            +
            f"PRIMARY HYPOTHESIS: {root_cause}\n"
            f"RULE OUT: {', '.join(h['id'] for h in ruled) or 'none'}\n\n"
            f"FULL DOSSIER:\n{dossier}\n\n"
            f"VISUAL MENU — GROUNDED charts you MAY place (their data is REAL + pre-computed; you do "
            f"NOT author chart data). Where a chart genuinely helps the reader understand a point, put "
            f"its marker ON ITS OWN LINE right AFTER the paragraph it supports. Use ONLY these refs, "
            f"never invent a chart, and place one only when it adds understanding (skip if the prose is "
            f"already clear):\n{menu_text}\n\n"
            f"Write your investigation NOW — markdown prose (NO JSON), exactly per your system "
            f"instructions. Cite (F#)/(E#) from the evidence; readable UTC datetimes only; and place "
            f"[[CHART:ref]] markers from the menu where a visual aids understanding.\n\n"
            # The reader explicitly wants the what-came-before picture whenever it exists —
            # surface doctrine 14.1 as a standing expectation (packaging, not doctrine change).
            f"PRIOR-CONTEXT EXPECTATION: if any grounded records PREDATE the incident window "
            f"(earlier signals, background quality/process/fulfillment issues), include the "
            f"doctrine's brief prior-context element as its OWN clearly-titled section (e.g. "
            f"'Prior context') — descriptive only, never in the causal chain, per your "
            f"instructions. Omit it ONLY when no pre-incident records exist in the evidence.\n\n"
            # Phase 1 (One Brain): machine PACKAGING of the model's own conclusions, appended AFTER
            # the prose so widgets/memory consume the SAME verdict + record classification the reader
            # sees. This is harness output formatting — the doctrine system prompt is untouched.
            f"FINALLY — after your complete investigation, append EXACTLY ONE fenced block labeled "
            f"`casefile` containing ONLY this JSON (it is machine packaging of YOUR OWN text above; "
            f"introduce NOTHING new in it; it is stripped before display):\n"
            f"```casefile\n"
            f'{{"verdict": "<your final verdict, one or two sentences, copied faithfully from your '
            f'answer above>", "confidence": "<high|medium|low — the same label you stated>", '
            f'"ref_classes": {{"F1": "causal", "E1": "impact"}}}}\n'
            f"```\n"
            f"ref_classes is REQUIRED and must be NON-EMPTY: one entry for EVERY (F#)/(E#) ref you "
            f"cited above (plain keys like \"F3\"/\"E2\"), each value EXACTLY one of these five "
            f"strings: \"causal\" (part of the cause→effect account) | \"background\" (context, not "
            f"causal) | \"pre_trigger\" (predates the trigger; the trigger cannot explain it) | "
            f"\"falsifier\" (cited in what-could-break-this) | \"impact\" (telemetry/impact "
            f"measurement)."
        )
        evidence_payload = user    # store the exact consolidated payload BEFORE it goes to the LLM
        _rbuf = []
        def _capture(delta):
            _rbuf.append(delta)
            if on_reasoning:
                try:
                    on_reasoning("".join(_rbuf))   # forward FULL accumulated reasoning (live CoT)
                except Exception:
                    pass
        # RAW PROSE — the model writes its investigation as markdown (json_mode=False), exactly per
        # the verbatim system prompt. NO JSON envelope. The model produces ONLY the narrative;
        # root_cause / evidence_chain / ruled_out stay DETERMINISTIC (from the pack above) so
        # grounding + confidence stay reproducible and the rendered text is the model's RAW output.
        # FINAL cited answer — Kimi K2.6 with max reasoning (thinking:true, set provider-side in
        # llm._body). Same verbatim system prompt, same evidence payload, same temp — model swap only.
        # reasoning_effort stays for the env-override path back to gpt-oss (kimi ignores it).
        attempt_prompt = user
        quality_reasons = []
        contract = _narrative_contract(pack)
        for attempt in range(max(0, config.SYNTH_REPAIR_ATTEMPTS) + 1):
            out = llm.complete_stream(attempt_prompt, model=config.FINAL_MODEL, system=_SYSTEM,
                                      json_mode=False, max_tokens=config.SYNTH_MAX_TOKENS,
                                      temperature=config.SYNTH_TEMP, reasoning_effort="high",
                                      on_reasoning=_capture, default=None)
            raw_out = out.strip() if isinstance(out, str) else ""
            # Phase 1: split the machine trailer off the prose BEFORE the quality check — the
            # reader never sees it; the contract consumes it.
            cand, candidate_trailer = casefile.parse_trailer(raw_out)
            ok, quality_reasons, contract = _narrative_quality(cand, pack)
            # SALVAGE A MISSING LABEL RATHER THAN THE WHOLE INVESTIGATION (2026-07-26).
            # MEASURED on a live run: deepseek streamed empty twice, llm_core fell through to the
            # next model in the chain, and THAT model wrote a complete, well-cited, correctly
            # structured investigation which was thrown away for one reason — "missing confidence"
            # — and replaced by the deterministic template. That is a bad trade: the reader lost a
            # real analysis over a label the framework had already computed itself.
            # This is NOT relaxing the gate. It only fires when the confidence sentence is the
            # SOLE failure, and the label it inserts is `_tgt`/the computed confidence — the same
            # value `_align_narrative_confidence` would overwrite the model's own label with a few
            # lines below. Nothing about the evidence, citations or NLI gate changes.
            if (not ok) and quality_reasons == ["missing confidence"] and cand and _tgt:
                cand = (f"**{_tgt.title()} confidence.** " + cand.lstrip())
                ok, quality_reasons, contract = _narrative_quality(cand, pack)
                if ok:
                    print(f"[synth] narrative was complete but omitted the confidence label — "
                          f"inserted the computed '{_tgt}' rather than discarding the answer",
                          flush=True)
            if ok:
                narrative, trailer = cand, candidate_trailer
                synth_status = "ok" if attempt == 0 else "repaired"
                break
            if attempt < max(0, config.SYNTH_REPAIR_ATTEMPTS):
                attempt_prompt = _repair_prompt(user, quality_reasons, contract, target=_tgt)
                continue
            trailer = None              # never trust packaging from a rejected narrative
            synth_status = "gate_failed:" + "; ".join(quality_reasons)
            print(f"[synth] model narrative REJECTED → deterministic fallback "
                  f"({synth_status})", flush=True)
        synth_reasoning = "".join(_rbuf).strip()

    narrative = detective_mod.polish_narrative_cites(narrative, pack)

    # ── One Brain: the shipped verdict comes from the FINAL narrative ──────────────
    # Priority: the model's own trailer verdict → the narrative's opening verdict
    # (answer-first doctrine) → R8's statement (deterministic-fallback runs only).
    _tv = casefile.strip_md((trailer or {}).get("verdict") or "")
    if len(_tv) >= 30:
        root_cause, verdict_source = _tv[:500], "trailer"
    elif narrative is not fallback_narrative:
        _nv = casefile.extract_verdict(narrative)
        if len(_nv) >= 30:
            root_cause, verdict_source = _nv, "narrative"

    chain, checked, entailed, pass_rate, unmeasured = _nli_gate_chain(raw_chain, pack, kg)
    if unmeasured:
        print(f"[synth] {unmeasured} chain claim(s) had no retrievable source text — counted as "
              f"UNMEASURED, not as failed (pass_rate {pass_rate} over {checked} measured)",
              flush=True)

    # ── Narrative-level NLI (the gate finally checks the text users READ) ─────────
    valid_refs = set(pack["ref_to_id"]) | set(pack.get("event_premise") or {})
    nar_checked = nar_entailed = 0
    nar_pass = None
    if narrative is not fallback_narrative:
        nar_pairs = [( _premise_for(ref, pack, kg), sent)
                     for sent, ref in casefile.cited_sentences(narrative, valid_refs)]
        nar_pairs = [(p, s) for p, s in nar_pairs if p]
        nar_checked = len(nar_pairs)
        for sc_ in verifier.entailment_scores(nar_pairs):   # Phase 4: batched
            if sc_ >= config.ANSWER_NLI_ENTAIL_MIN:
                nar_entailed += 1
        nar_pass = round(nar_entailed / nar_checked, 2) if nar_checked else None

    # The model states its confidence per the verbatim prompt. Trailer label first (it is the
    # model's own statement, machine-readable), then the prose regex, then debate fallback.
    _tc = str((trailer or {}).get("confidence", "")).strip().lower()
    if _tc in ("high", "medium", "low"):
        confidence = _tc
    else:
        _mc = re.search(r"confidence[\s\S]{0,80}?\b(high|medium|low)\b", narrative, re.I)
        confidence = _mc.group(1).lower() if _mc else debate_out["confidence"]
    rc_score = 0.0
    if root_cause:
        all_facts = pack.get("facts") or []
        event_facts = pack.get("event_facts") or []
        rc_refs = [f["ref"] for f in all_facts[:14]] + [e["ref"] for e in event_facts[:8]]
        rc_pairs = [(p, root_cause) for p in (_premise_for(r, pack, kg) for r in rc_refs) if p]
        rc_scores = verifier.entailment_scores(rc_pairs)    # Phase 4: batched
        rc_score = max(rc_scores, default=0.0)

    rc_grounded = rc_score >= config.ANSWER_NLI_ENTAIL_MIN
    # The causal firewall keys its decision on the NLI-checked path the hypothesis actually used.
    # `rc_grounded` remains an informative prose-statement diagnostic, never the sole source of
    # truth for a causal conclusion.
    path_grounded = bool(raw_chain) and pass_rate is not None and \
        pass_rate >= config.ANSWER_CAUSAL_MIN_GROUNDING
    # Structural evidence proves the outcome association. A separate cap controls whether the
    # named causal mechanism can inherit that high confidence.
    struct_conf = _structural_confidence(pack)
    causal_cap, causal_cap_reasons = _causal_confidence_cap(pack, root_cause)
    strong = (struct_conf == "high" and causal_cap == "high")
    caveat = None
    # ── deterministic arithmetic post-check on the answer ("X of Y ... Z%") ────────
    arith_issues = casefile.check_arithmetic(narrative)
    if arith_issues:
        caveat = ("Arithmetic check: " + "; ".join(arith_issues[:2]) +
                  (" (and more)" if len(arith_issues) > 2 else "") + ".")
    # Weak-CHAIN-grounding caveat — keyed on the chain pass rate (the calibrated metric). DeBERTa
    # scores correct free prose near 0, so it is SUPPRESSED when the evidence STRUCTURE is strong
    # (a 90%+ single-version failure concentration across ≥3 tools is not "weakly grounded" just
    # because an NLI model can't entail the prose). Without strong structure it still surfaces.
    if pass_rate is not None and pass_rate < config.ANSWER_GROUNDING_DOWNGRADE and not strong:
        caveat = ((caveat + " ") if caveat else "") + \
            "Grounding is weak — several claims could not be verified against their sources."
    if confidence == "high" and causal_cap != "high":
        confidence = causal_cap
        caveat = ((caveat + " ") if caveat else "") + \
            "Causal confidence capped at medium: " + "; ".join(causal_cap_reasons) + "."
    # The root-cause NLI cap (high→medium) also yields to strong structural evidence.
    if root_cause and not rc_grounded and confidence == "high" and not strong:
        confidence = "medium"
        caveat = (caveat + " " if caveat else "") + \
            "The root-cause statement is not directly entailed by a cited source."
    # NOTE: we deliberately do NOT force-upgrade a model "medium" to "high" on strong structure —
    # the model's "medium" is its OWN calibrated call (e.g. "deploy timestamp inferred; a pre-trigger
    # record exists") and is STATED in the prose, so overriding the badge to "high" would contradict
    # the answer the user reads (a badge/prose mismatch). `strong` is used ONLY to suppress the FALSE
    # NLI "grounding weak" caveat above (DeBERTa scores a correct narrative near 0) and to protect a
    # model-stated "high" from an NLI-noise downgrade — never to overstate the model's own call.

    # ── Causal-claim firewall ────────────────────────────────────────────────────
    # The previous system merely added a caveat when 2/10 claims were supported, yet
    # still shipped a medium-confidence root cause.  This gate changes that outcome:
    # facts remain visible, but the causal claim is explicitly withheld until the
    # necessary outcome telemetry and grounding exist.
    # ROOT-CAUSE FIX (regression 2026-07-14): pass the RAW `struct_conf` — not the
    # `"high" if strong else None` mask — so the gate's smoking-gun override can fire on cases
    # with strong structure but medium mechanism coverage (e.g. 96.3% v-cohort failure with a
    # named error covering only 33.9%). The `strong` flag conflates two independent tests
    # (outcome-association AND full mechanism coverage) — using it to gate the gate silently
    # masked strong structural evidence exactly when the smoking-gun path was most needed.
    # Confidence is still capped downstream at whatever `_causal_confidence_cap` returns.
    causal_gate = _causal_evidence_gate(
        pack, pass_rate, path_grounded, struct_conf, raw_chain,
        checked=checked, unmeasured=unmeasured)
    if not causal_gate["verdict_allowed"]:
        root_cause = ("Unverified hypothesis — the connected records describe possible friction, "
                      "but do not establish a causal explanation for the outcome.")
        narrative = _hypothesis_only_narrative(query, pack, causal_gate["reasons"])
        confidence = "low"
        verdict_source = "causal_evidence_guard"
        caveat = ((caveat + " ") if caveat else "") + \
            "Causal conclusion withheld: " + "; ".join(causal_gate["reasons"]) + "."
        # Do not retain unsupported causal chain cards alongside an explicit no-verdict.
        chain = [row for row in chain if row.get("entailed")]
        ruled_out = []

    # A deterministic post-check can lower the model's label; repair the visible prose as well so
    # users never see “High confidence” next to a medium/low case-file badge.
    narrative = _align_narrative_confidence(narrative, confidence)
    # HOUSE STYLE — commas, not dashes. Deterministic rather than a prompt rule, because this
    # project measured that negated instructions are the shape models comply with least (§0ba).
    # Code spans are preserved; see brain/textstyle.py.
    try:
        from brain.textstyle import strip_dashes as _sd
        narrative = _sd(narrative)
    except Exception:                                                 # noqa: BLE001
        pass

    # ── the One-Brain contract — every widget/memory consumer reads THIS ───────────
    case_file = casefile.build(narrative, trailer, r8, valid_refs, confidence, verdict_source)
    case_file["arithmetic_issues"] = arith_issues
    case_file["synth_status"] = synth_status   # ok | empty | gate_failed:* | no_llm
    case_file["r8_statement"] = r8_statement

    return {
        "root_cause": root_cause,
        "confidence": confidence,
        "narrative": narrative,
        "evidence_chain": chain,
        "ruled_out": ruled_out,
        "missing_data": debate_out["missing_data"],
        "counter_evidence": debate_out["counter_evidence"],
        "caveat": caveat,
        "case_file": case_file,
        "causal_status": causal_gate["status"],
        "grounding": {"checked": checked, "entailed": entailed, "pass_rate": pass_rate,
                      "unmeasured": unmeasured,
                      "narrative_checked": nar_checked, "narrative_entailed": nar_entailed,
                      "narrative_pass_rate": nar_pass,
                      "root_cause_entailed": rc_grounded, "root_cause_score": round(rc_score, 3),
                      "path_grounded": path_grounded,
                      "path_refs": [row.get("cite") for row in raw_chain],
                      "causal_status": causal_gate["status"],
                      "causal_gate_reasons": causal_gate["reasons"]},
        "reasoning": synth_reasoning,
        "evidence_payload": evidence_payload,
    }
