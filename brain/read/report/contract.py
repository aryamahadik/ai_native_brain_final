"""contract.py — the shared helper API for the R12 Report Composer (the LEAD owns this).

Every block / territory / coverage / actions builder imports these helpers so that all
ReportSpec shapes are consistent and JSON-serializable. The helpers are PURE:
- no LLM, no network, no randomness, no Date.now()
- they return plain dicts/lists (never dataclasses, never sets, never datetimes)
- they never raise on bad/missing input — they degrade to a safe default

Shapes follow AGENT_BRIEF.md exactly. See that file for the contract.
"""

import re
from datetime import datetime, date

# Months for the date-first formatter (fmt_dt). Index 1..12.
_MONTHS = (
    "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)

# Markdown bold leak the LLM sometimes emits in labels/topic names ("**foo**").
_BOLD_RE = re.compile(r"\*\*+")


def safe(seq):
    """Return a real list; [] if `seq` is None. Pass-through for existing lists/tuples.

    Defensive: anything non-iterable (or a str/bytes/dict, which we do NOT want to
    silently splat into characters/keys) collapses to []. Builders use this so a
    missing field never explodes a list comprehension.
    """
    if seq is None:
        return []
    if isinstance(seq, list):
        return seq
    if isinstance(seq, tuple):
        return list(seq)
    # str/bytes/dict/set or scalars: not a sequence we want to iterate element-wise.
    return []


def _clean(text):
    """Strip ALL leaked markdown (bold, italics, backticks, links, headers, fences,
    strikethrough) via the ONE shared sanitizer — Phase 1 / FIX 4. None-safe → ''."""
    if text is None:
        return ""
    from .. import casefile
    return casefile.strip_md(text)


def fmt_dt(iso):
    """Format an ISO8601 timestamp DATE-FIRST: "May 22, 2026 · 14:32" (per D2).

    Never raises. On any bad/missing/unparseable input returns "" (or, for a
    plain string we cannot parse, the cleaned string itself so nothing is lost).
    A date-only value renders without the time ("May 22, 2026").
    """
    if iso is None:
        return ""
    # Already a datetime/date object?
    if isinstance(iso, datetime):
        dt = iso
    elif isinstance(iso, date):
        return f"{_MONTHS[iso.month]} {iso.day}, {iso.year}"
    else:
        s = str(iso).strip()
        if not s:
            return ""
        # Normalize a trailing Z and any 'T' separator for fromisoformat.
        norm = s.replace("Z", "+00:00").replace("T", " ").strip()
        dt = None
        # Try full ISO parse first, then a few common explicit formats.
        for parser in (
            lambda v: datetime.fromisoformat(v),
            lambda v: datetime.strptime(v, "%Y-%m-%d %H:%M:%S"),
            lambda v: datetime.strptime(v, "%Y-%m-%d %H:%M"),
            lambda v: datetime.strptime(v, "%Y-%m-%d"),
        ):
            try:
                dt = parser(norm)
                break
            except Exception:
                continue
        if dt is None:
            # Unparseable: return the cleaned original rather than raising.
            return _clean(s)
    try:
        out = f"{_MONTHS[dt.month]} {dt.day}, {dt.year}"
        # Append the clock only when there's a meaningful time component.
        if dt.hour or dt.minute or dt.second:
            out += f" · {dt.hour:02d}:{dt.minute:02d}"
        return out
    except Exception:
        return ""


def confidence(level, score=None, why=None):
    """A confidence dict: {"level", "score", "why"}.

    level normalized to one of high|medium|low|unverifiable (anything else → unverifiable).
    score coerced to float|None. why cleaned (markdown-stripped) or None.
    """
    lvl = str(level).strip().lower() if level is not None else "unverifiable"
    if lvl not in ("high", "medium", "low", "unverifiable"):
        lvl = "unverifiable"
    sc = None
    if score is not None:
        try:
            sc = round(float(score), 3)
        except Exception:
            sc = None
    w = _clean(why) or None
    return {"level": lvl, "score": sc, "why": w}


def conf_from_result(result):
    """Map result.confidence + result.grounding into a confidence dict.

    Uses the investigation's own confidence label as the level, and surfaces the
    grounding pass_rate as the score plus a short human "why". Never raises.
    """
    result = result or {}
    level = result.get("confidence") or "none"
    # The investigation uses "none" for no-evidence; map it to unverifiable here.
    if str(level).lower() == "none":
        level = "unverifiable"
    grounding = result.get("grounding") or {}
    score = grounding.get("pass_rate")
    checked = grounding.get("checked")
    entailed = grounding.get("entailed")
    why = None
    if checked:
        why = f"{entailed} of {checked} claims entailed by a cited source"
        if grounding.get("root_cause_entailed") is False:
            why += "; root cause not directly entailed"
    return confidence(level, score=score, why=why)


def block(id, kind, *, title=None, reason=None, citations=None,
          confidence=None, layer=2, **payload):
    """A Block dict. `kind` ∈ {prose|kpi_row|chart|graph|timeline|causal_chain|
    evidence_table|coverage_strip|ruled_out|caveats|actions}.

    Any kind-specific payload is passed as keyword args and merged in
    (e.g. block(..., kpis=[...]) or block(..., rows=[...])).
    """
    b = {
        "id": str(id),
        "kind": str(kind),
        "title": _clean(title) or None if title is not None else None,
        "reason": _clean(reason) or None if reason is not None else None,
        "citations": [str(c) for c in safe(citations)],
        "confidence": confidence,
        "layer": layer,
    }
    # Merge kind-specific payload (e.g. chart, kpis, rows, lanes, nodes, edges…).
    for k, v in payload.items():
        b[k] = v
    return b


def chart_block(id, *, type, data, data_shape, title=None, reason=None,
                alternatives=None, encoding=None, territory=None,
                citations=None, confidence=None, layer=2):
    """A Block of kind=="chart" with the standard chart payload (see AGENT_BRIEF).

    chart = {type, alternatives, data_shape, data, encoding, territory}. The primary
    `type` and its interchangeable `alternatives` both ride along so the frontend can
    offer the menu. `encoding` carries x/y/color + annotations (deploy markers).
    """
    chart = {
        "type": str(type),
        "alternatives": [str(a) for a in safe(alternatives)],
        "data_shape": str(data_shape),
        "data": data if data is not None else {},
        "encoding": encoding if encoding is not None else {},
        "territory": territory,
    }
    return block(
        id, "chart", title=title, reason=reason, citations=citations,
        confidence=confidence, layer=layer, chart=chart,
    )


def kpi(label, value, *, delta=None, unit=None, intent="neutral", spark=None):
    """A single KPI tile for a kpi_row block.

    intent ∈ {neutral|good|bad|warn} drives the frontend color. `spark` is an
    optional list of numbers for a sparkline. Nothing here is computed — callers
    pass already-grounded values.
    """
    it = str(intent).strip().lower() if intent is not None else "neutral"
    if it not in ("neutral", "good", "bad", "warn"):
        it = "neutral"
    return {
        "label": _clean(label),
        "value": value,
        "delta": delta,
        "unit": unit,
        "intent": it,
        "spark": safe(spark) if spark is not None else None,
    }


def action(id, label, kind, *, target=None, icon=None):
    """An Action chip. kind ∈ {primary|secondary|tertiary|danger}."""
    k = str(kind).strip().lower() if kind is not None else "secondary"
    if k not in ("primary", "secondary", "tertiary", "danger"):
        k = "secondary"
    return {
        "id": str(id),
        "label": _clean(label),
        "kind": k,
        "target": target,
        "icon": icon,
    }


def section(id, kind, title, blocks, *, reason="", when=None, layer=1,
            territory=None, provenance=None, confidence=None, actions=None):
    """A Section dict wrapping ≥1 Block. Returns None if `blocks` is empty or all-None.

    Drops any None entries from `blocks`; if nothing survives, the whole section is
    skipped (the composer just won't append a None). This is the O1 "no block without
    data → no section" rule enforced in one place.
    """
    real_blocks = [b for b in safe(blocks) if b is not None]
    if not real_blocks:
        return None
    return {
        "id": str(id),
        "kind": str(kind),
        "title": _clean(title) or None if title is not None else None,
        "when": _clean(when) or None if when is not None else None,
        "layer": layer,
        "reason": _clean(reason),
        "territory": territory,
        "provenance": [str(p) for p in safe(provenance)],
        "confidence": confidence,
        "actions": [a for a in safe(actions) if a is not None],
        "blocks": real_blocks,
    }
