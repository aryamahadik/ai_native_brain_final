"""Phase 1 — the One-Brain Case-File Contract.

After R10 writes the final narrative, EVERYTHING the user sees (verdict widget, timeline
panel, ruled-out panel, follow-up memory, charts) must derive from ONE place: the narrative
plus R8's grounded hypothesis ledger. This module is that place.

It does four jobs, all deterministic:
  1. parse_trailer()      — extract the machine block the synth appends AFTER its prose
                            (verdict + confidence + per-ref classification). The trailer is
                            output PACKAGING of the model's own conclusions — the doctrine
                            prompt is untouched; the instruction lives in the user message.
  2. derive_ruled_out()   — the ruled-out panel from R8's per-hypothesis evidence ledger
                            (statement + evidence_against + rationale). Replaces the old
                            _ruled_out_llm second-LLM call that fabricated verification
                            claims. Honors doctrine 10.9: absence of support is labeled
                            "unsupported", never "ruled out".
  3. select_timeline()    — timeline rows chosen BY the reasoner's citations/classifications
                            (cited ∪ classified ∪ falsifier/pre-trigger refs), chronological,
                            tagged. Falls back to the full row set when the contract is empty
                            so the panel never vanishes.
  4. strip_md() / check_arithmetic() / cited_sentences() — the ONE markdown sanitizer, the
                            "X of Y (Z%)" arithmetic post-check, and the narrative-sentence
                            extractor for narrative-level NLI.

Every function degrades gracefully: no trailer / malformed trailer / no citations → the
pre-Phase-1 behavior, byte-for-byte. Nothing here can make an investigation fail.
"""
import json
import re

VALID_CLASSES = ("causal", "background", "pre_trigger", "falsifier", "impact")

# ── 1. the ONE markdown sanitizer (backend twin of vizTheme.cleanLabel) ─────────
_MD_FENCE = re.compile(r"```[a-zA-Z]*\n?")
_MD_INLINE = (
    (re.compile(r"`([^`]*)`"), r"\1"),
    (re.compile(r"\*\*([^*]+)\*\*"), r"\1"),
    (re.compile(r"\*([^*\n]+)\*"), r"\1"),
    (re.compile(r"__([^_]+)__"), r"\1"),
    (re.compile(r"~~([^~]+)~~"), r"\1"),
    (re.compile(r"\[([^\]]*)\]\([^)]*\)"), r"\1"),
    (re.compile(r"^#{1,6}\s*", re.M), ""),
)


def strip_md(s):
    """Full markdown strip for widget labels — bold, italics, backticks, links, headers,
    fences, strikethrough. (The old strip was '**'-only — FIX 4.)"""
    s = _MD_FENCE.sub("", str(s or ""))
    for rx, rep in _MD_INLINE:
        s = rx.sub(rep, s)
    return s.strip()


# ── 2. trailer parse — the synth's machine block, appended after the prose ──────
_TRAILER_RE = re.compile(r"```casefile\s*(\{[\s\S]*?\})\s*```", re.I)
_REF_RE = re.compile(r"\(((?:F|E)\d+)\)")


def _tolerant_json(s):
    try:
        return json.loads(s)
    except Exception:
        i, j = s.find("{"), s.rfind("}")
        if 0 <= i < j:
            try:
                return json.loads(s[i:j + 1])
            except Exception:
                return None
    return None


def parse_trailer(text):
    """Split (clean_narrative, trailer_dict|None). The trailer never reaches the reader."""
    text = str(text or "")
    m = None
    for m in _TRAILER_RE.finditer(text):
        pass                                   # keep the LAST casefile block
    if not m:
        return text.strip(), None
    trailer = _tolerant_json(m.group(1))
    clean = (text[:m.start()] + text[m.end():]).strip()
    return clean, (trailer if isinstance(trailer, dict) else None)


def normalize_classes(raw, valid_refs):
    """{ref: class} keeping only known refs + known classes ('pre-trigger'→'pre_trigger')."""
    out = {}
    for k, v in (raw or {}).items() if isinstance(raw, dict) else []:
        ref = str(k).strip().upper().strip("()")
        cls = str(v).strip().lower().replace("-", "_").replace(" ", "_")
        if ref in valid_refs and cls in VALID_CLASSES:
            out[ref] = cls
    return out


def extract_cited_refs(narrative):
    """Ordered unique (F#)/(E#) refs as they appear in the prose."""
    seen, out = set(), []
    for r in _REF_RE.findall(str(narrative or "")):
        if r not in seen:
            seen.add(r)
            out.append(r)
    return out


def extract_verdict(narrative):
    """Fallback verdict = the first substantive prose sentence(s) of the answer (sanitized).
    Used only when the trailer is missing — the answer-first doctrine (14.2.1) makes the
    opening line the verdict by construction."""
    for para in str(narrative or "").split("\n\n"):
        t = strip_md(re.sub(r"\[\[CHART:[a-z_]+\]\]", "", para)).strip()
        if len(t) < 30 or t.lower().startswith(("confidence", "premise")):
            continue
        t = re.sub(r"\s+", " ", t)
        if len(t) <= 360:
            return t
        cut = t[:360].rsplit(". ", 1)[0]
        return (cut + ".") if len(cut) > 60 else t[:360]
    return ""


# ── 3. ruled-out from R8's grounded ledger (kills the fabricating second LLM) ───
def derive_ruled_out(hypotheses, primary_id):
    out = []
    for h in hypotheses or []:
        if h.get("id") == primary_id:
            continue
        against = [r for r in (h.get("evidence_against") or [])]
        assessment = str(h.get("assessment", "")).lower()
        # doctrine 10.9: "ruled out" needs disconfirming evidence; otherwise "unsupported"
        label = "ruled out" if (assessment == "ruled_out" and against) else \
                "unsupported by the current evidence"
        why = strip_md(h.get("rationale") or "")
        if against:
            why = (why + " " if why else "") + f"Evidence against: {', '.join(against)}."
        if not why:
            why = "No grounded record supports this hypothesis."
        out.append({"hypothesis": strip_md(h.get("statement", "")), "why": why,
                    "label": label, "id": h.get("id"),
                    "evidence_against": against, "assessment": assessment})
    return out


# ── 4. reasoner-selected, tagged timeline rows ───────────────────────────────────
def select_timeline(rows, case_file):
    """Rows the reasoner actually used — cited refs ∪ classified refs — tagged with the
    classification. Pre-trigger/falsifier rows are always kept (doctrine 14.2.3). Falls
    back to ALL rows when the contract names <2 of them (panel must never vanish)."""
    rows = list(rows or [])
    cf = case_file or {}
    classes = cf.get("ref_classes") or {}
    used = set(cf.get("refs_used") or []) | set(classes)
    if not used:
        return rows, False
    keep = []
    for r in rows:
        ref = r.get("ref")
        if ref in used:
            r = dict(r)
            r["tag"] = classes.get(ref) or "cited"
            keep.append(r)
    if len(keep) < 2:
        return rows, False              # contract too thin — show everything, untagged
    return keep, True


# ── 5. arithmetic post-check on the final answer ────────────────────────────────
# two phrasing shapes: "X of Y ... Z%"  and  "Of Y ..., X failed ... Z%"
_ARITH_XY = re.compile(
    r"(\d[\d,]{0,9})\s+(?:of|out of)\s+(?:the\s+)?(\d[\d,]{0,9})\b[^.\n%]{0,60}?[=≈(]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
)
_ARITH_YX = re.compile(
    r"\b[Oo]f\s+(?:the\s+)?(\d[\d,]{0,9})\s+[^.\n,%]{0,90}?,\s*(\d[\d,]{0,9})\s+"
    r"(?:failed|succeeded|passed|errored)\b[^.\n%]{0,60}?(\d{1,3}(?:\.\d+)?)\s*%",
)


def check_arithmetic(narrative, tolerance=0.75):
    """Find 'X of Y ... Z%' / 'Of Y, X failed ... Z%' claims; flag X/Y ≠ Z."""
    text = str(narrative or "")
    issues = []
    for rx, xi, yi, zi in ((_ARITH_XY, 1, 2, 3), (_ARITH_YX, 2, 1, 3)):
        for m in rx.finditer(text):
            try:
                x = float(m.group(xi).replace(",", ""))
                y = float(m.group(yi).replace(",", ""))
                z = float(m.group(zi))
            except ValueError:
                continue
            if y <= 0 or x > y:
                continue
            real = x / y * 100.0
            if abs(real - z) > tolerance:
                issues.append(
                    f"'{m.group(0).strip()}' — {int(x)}/{int(y)} is {real:.1f}%, not {z:g}%")
    return issues


# ── 6. narrative sentences for narrative-level NLI ───────────────────────────────
def cited_sentences(narrative, valid_refs, cap=18):
    """[(sentence, ref)] for NLI — the gate finally checks the text users READ.
    One (sentence, ref) pair per cited ref occurrence, deduped by ref, capped."""
    out, seen = [], set()
    text = re.sub(r"\[\[CHART:[a-z_]+\]\]", "", str(narrative or ""))
    for raw in re.split(r"(?<=[.!?])\s+|\n+", text):
        s = strip_md(raw).strip()
        if len(s) < 25 or s.startswith("|"):
            continue
        for ref in _REF_RE.findall(s):
            if ref in valid_refs and ref not in seen:
                seen.add(ref)
                out.append((re.sub(r"\s+", " ", s)[:420], ref))
                break
        if len(out) >= cap:
            break
    return out


# ── 7. assemble the contract ─────────────────────────────────────────────────────
def build(narrative, trailer, r8, valid_refs, confidence, verdict_source):
    refs_used = extract_cited_refs(narrative)
    classes = normalize_classes((trailer or {}).get("ref_classes"), set(valid_refs))
    return {
        "verdict_source": verdict_source,        # trailer | narrative | hypothesis
        "refs_used": refs_used,
        "ref_classes": classes,
        "confidence": confidence,
        "ruled_out": derive_ruled_out(r8.get("hypotheses"), r8.get("primary")),
    }
