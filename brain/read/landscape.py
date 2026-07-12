"""Grounded topic/voice landscape synthesis for deep investigations.

This is intentionally NOT a causal incident writer. It uses the same jury survivors
and final NLI verifier as RJR, but answers "what are people discussing about X?" as
a bounded, source-aware inventory. A single complaint can therefore never become a
claimed system-wide root cause or a telemetry incident.
"""
from collections import Counter
import re

from .. import config, verifier
from . import llm


_SYSTEM = (
    "You are a rigorous voice-of-customer research analyst. The user asks what people are "
    "discussing about a subject. This is an INVENTORY, not a root-cause investigation. Group ONLY "
    "the supplied direct records into 2–5 distinct discussion themes. A theme must cite one or more "
    "F# records and its summary must be a conservative paraphrase of those records. Preserve mixed "
    "evidence: praise, concern, comparison, and product-information are separate themes when present. "
    "Never claim a theme is dominant, widespread, caused by something, or represents all users unless "
    "the supplied records explicitly establish that. Do not turn record metadata into telemetry. "
    "Reply only with JSON: {\"themes\":[{\"title\":\"short theme\",\"summary\":\"grounded "
    "sentence\",\"refs\":[\"F1\"]}],\"coverage_note\":\"one cautious sentence\"}."
)


def _premise(kg, fact):
    nid = fact.get("id")
    chunks = []
    if nid and kg.is_signal(nid):
        chunks.append((kg.signals.get(nid) or {}).get("normalized_text") or "")
        chunks.append((kg.signals.get(nid) or {}).get("embed_text") or "")
    chunks.append(fact.get("label") or "")
    chunks.append(fact.get("quote") or "")
    return " ".join(str(x).strip() for x in chunks if x).strip()[:1600]


def _fallback_themes(facts):
    """One literal fact per row is always safer than an invented grouping."""
    return [{"title": "Direct discussion record", "summary": str(f.get("label") or "").strip(),
             "refs": [f.get("ref")], "entailed": None, "nli_score": None}
            for f in facts if f.get("ref") and f.get("label")]


def _clean_themes(raw, facts, kg):
    by_ref = {f["ref"]: f for f in facts if f.get("ref")}
    out, seen = [], set()
    for item in (raw or [])[:5]:
        if not isinstance(item, dict):
            continue
        title = re.sub(r"\s+", " ", str(item.get("title") or "").strip())[:80]
        summary = re.sub(r"\s+", " ", str(item.get("summary") or "").strip())[:420]
        refs = [str(r).upper() for r in (item.get("refs") or []) if str(r).upper() in by_ref]
        refs = list(dict.fromkeys(refs))[:5]
        key = (title.lower(), summary.lower())
        if not title or not summary or not refs or key in seen:
            continue
        seen.add(key)
        # A theme can summarize multiple sources. Keep it only when at least one cited
        # direct record entails the proposed wording; otherwise fall back to literal rows.
        scores = verifier.entailment_scores([(_premise(kg, by_ref[r]), summary) for r in refs])
        best = max(scores, default=0.0)
        if best < config.ANSWER_NLI_ENTAIL_MIN:
            continue
        out.append({"title": title, "summary": summary, "refs": refs,
                    "entailed": True, "nli_score": round(best, 3)})
    return out


def analyze(kg, query, pack, bound, subjects):
    """Return a complete, NLI-grounded landscape result from direct jury survivors."""
    facts = list(pack.get("facts") or [])
    if not facts:
        return {"route": "investigation", "analysis_mode": "landscape", "query": query,
                "answer": "I found no direct records for this discussion topic.", "root_cause": None,
                "confidence": "none", "evidence_chain": [], "themes": [], "grounding": {}}

    facts_text = "\n".join(
        f"{f['ref']} [{f.get('source') or '?'}] {f.get('label') or ''}" for f in facts)
    raw = llm.complete_stream(
        f"USER QUESTION: {query}\nSUBJECT TERMS: {', '.join(subjects) or '(none)'}\n\n"
        f"DIRECT, JURY-GROUNDED RECORDS:\n{facts_text}\n\nJSON:",
        model=config.SYNTH_MODEL, system=_SYSTEM, json_mode=True, max_tokens=1000,
        reasoning_effort="high", default=None)
    themes = _clean_themes(raw.get("themes") if isinstance(raw, dict) else [], facts, kg)
    if not themes:
        themes = _fallback_themes(facts)

    sources = Counter((f.get("source") or "unknown").split("/", 1)[0] for f in facts)
    source_text = ", ".join(f"{n} {name}" for name, n in sorted(sources.items()))
    source_count = len(sources)
    direct_count = len(facts)
    confidence = "medium" if direct_count >= 8 and source_count >= 2 else "low"
    lines = ["## What the available records discuss", ""]
    for theme in themes:
        refs = ", ".join(theme["refs"])
        lines.append(f"- **{theme['title']}** — {theme['summary']} ({refs})")
    lines += ["", "## Evidence coverage", "",
              f"This is based on **{direct_count}** direct matching record(s) across {source_text or 'no identified source'}. "
              "It is a discussion inventory, not a prevalence estimate or a causal verdict."]
    if source_count < 2:
        lines.append("Only one source contributed direct matches, so this cannot establish what the broader user base is talking about.")
    if "web_scrape" not in sources:
        lines.append("No direct matching web-scrape record was present in this KG snapshot; web-wide claims are therefore excluded.")
    coverage = str(raw.get("coverage_note") or "").strip() if isinstance(raw, dict) else ""
    if coverage and len(coverage) <= 320:
        lines.append(coverage)

    by_ref = {f["ref"]: f for f in facts}
    chain = []
    for theme in themes:
        ref = theme["refs"][0]
        fact = by_ref.get(ref) or {}
        chain.append({"claim": theme["summary"], "cite": ref, "node_id": fact.get("id"),
                      "entailed": theme.get("entailed"), "nli_score": theme.get("nli_score")})
    return {
        "route": "investigation", "analysis_mode": "landscape", "query": query,
        "answer": "\n".join(lines), "root_cause": None, "confidence": confidence,
        "evidence_chain": chain, "themes": themes, "hypotheses": [], "primary": None,
        "ruled_out": [], "missing_data": (
            "More independent customer-voice sources or direct web-scrape records are needed to estimate prevalence."),
        "counter_evidence": [], "caveat": None, "timeline": pack.get("timeline") or [],
        "subgraph": {"nodes": [], "edges": bound.get("edges") or []}, "events": None,
        "grounding": {"checked": sum(1 for t in themes if t.get("nli_score") is not None),
                      "entailed": sum(1 for t in themes if t.get("entailed") is True),
                      "pass_rate": None},
        "source_coverage": {"direct_records": direct_count, "by_source": dict(sources),
                            "web_scrape_present": "web_scrape" in sources},
    }
