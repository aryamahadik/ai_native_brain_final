"""Question-shape and direct-evidence guards for the read path.

An investigation can be a causal diagnosis ("why did X happen?") or a research
landscape ("what are people saying about X?").  Both deserve the full evidence
discipline, but a landscape must not be coerced into a single root cause or broad
event telemetry.  This module deliberately uses the user's wording only to select
the *analysis shape*; it never names a product, source, or domain.
"""
import re


_LANDSCAPE_RX = re.compile(
    r"\b(?:what|which|how)\b[\s\S]{0,80}\b(?:users?|customers?|people|community|reviewers?|"
    r"buyers?|clients?)\b[\s\S]{0,80}\b(?:talk(?:ing|ed)?|say(?:ing)?|discuss(?:ing|ed)?|"
    r"mention(?:ing|ed)?|feel(?:ing)?|report(?:ing|ed)?)\b"
    r"|\b(?:voice of customer|customer feedback|discussion themes?|conversation (?:about|around)|"
    r"sentiment (?:about|around))\b",
    re.I,
)

# Conversation scaffolding, not the subject being researched.  Domain terms are
# intentionally NOT listed here: the remaining terms come entirely from the user.
_NOISE = frozenset({
    "a", "an", "and", "are", "also", "about", "be", "can", "could", "deep", "do", "does",
    "for", "full", "give", "hi", "i", "investigate", "investigation", "is", "it", "me", "of",
    "on", "please", "tell", "that", "the", "their", "this", "to", "u", "us", "users", "user",
    "what", "when", "where", "who", "why", "with", "you", "your", "people", "customers",
    "customer", "talk", "talking", "talked", "saying", "say", "discuss", "discussing",
    "mentioned", "mention", "feedback", "review", "reviews", "community", "conversation",
    "sentiment", "report", "reporting",
})


def analysis_mode(query):
    """Return ``landscape`` for a voice/topic inventory; otherwise ``causal``."""
    return "landscape" if _LANDSCAPE_RX.search(str(query or "")) else "causal"


def subject_terms(query, limit=4):
    """Extract normalized, user-supplied subject terms without product-specific rules."""
    out, seen = [], set()
    for token in re.findall(r"[a-z0-9][a-z0-9._-]*", str(query or "").lower()):
        token = token.strip("._-")
        if len(token) < 2 or token in _NOISE or token in seen:
            continue
        seen.add(token)
        out.append(token)
        if len(out) >= max(1, int(limit)):
            break
    return out


def direct_match(text, terms):
    """True when a record carries the requested subject, not only a graph neighbor.

    Multi-term subjects require at least two independent terms (or all available
    terms when there are only one/two). This blocks a record about ``Jiffy`` alone
    from becoming evidence for ``Jiffy DTF`` while retaining a truthful fallback
    for one-word subjects.
    """
    terms = [str(t).lower() for t in (terms or []) if t]
    if not terms:
        return False
    norm = " ".join(re.findall(r"[a-z0-9][a-z0-9._-]*", str(text or "").lower()))
    hits = sum(bool(re.search(rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])", norm)) for t in terms)
    return hits >= (1 if len(terms) == 1 else min(2, len(terms)))


def direct_evidence_span(text, terms, max_chars=460):
    """Return a literal context window containing every direct-match subject term.

    A discussion inventory has an unusually strong, auditable admission receipt: its
    record must contain the user's multi-term subject in the source text itself.
    Preserve that receipt as a verbatim quote so a small classification model cannot
    erase otherwise valid evidence merely because it mistakes a topic inventory for a
    causal hypothesis test.
    """
    raw = str(text or "")
    wanted = [str(t).lower() for t in (terms or []) if t]
    if not raw or not wanted:
        return ""
    positions = []
    for term in wanted:
        match = re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", raw, re.I)
        if not match:
            return ""
        positions.append((match.start(), match.end()))
    start = min(s for s, _ in positions)
    end = max(e for _, e in positions)
    width = max(80, int(max_chars))
    if end - start >= width:
        return raw[start:end].strip()
    spare = width - (end - start)
    left = max(0, start - spare // 2)
    right = min(len(raw), end + (spare - (start - left)))
    if right - left < width and left > 0:
        left = max(0, right - width)
    return raw[left:right].strip()


def direct_signal_ids(kg, query):
    """Every direct text match in the loaded KG, stable by ID for reproducibility."""
    terms = subject_terms(query)
    ids = []
    for nid in sorted(kg.signals):
        if direct_match(kg.node_text(nid), terms):
            ids.append(nid)
    return ids, terms
