"""Question-shape and direct-evidence guards for the read path.

An investigation can be a causal diagnosis ("why did X happen?") or a research
landscape ("what are people saying about X?").  Both deserve the full evidence
discipline, but a landscape must not be coerced into a single root cause or broad
event telemetry.  This module deliberately uses the user's wording only to select
the *analysis shape*; it never names a product, source, or domain.
"""
import os
import re

from .. import arcade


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


# ── scale guard for the full-corpus scan below ────────────────────────────────────
# direct_signal_ids() is the legacy landscape path's stand-in for PPR recall: it must
# see the WHOLE corpus (a topic inventory that silently dropped signals would be a
# grounding regression), but scanning every in-memory signal's node_text() in a Python
# loop is O(all signals) — a wall at 100k-500k. Above the threshold below, candidate ids
# are first narrowed SERVER-SIDE (a bounded, parameterized LIKE over signal_clean —
# same shape as the tested KGStore.lexical() in brain/read/agentic/kgstore.py, not
# imported here to avoid pulling the agentic package into the legacy path). This is a
# PRE-FILTER ONLY: every id it returns is still re-checked below with the exact same
# direct_match()/node_text() the in-memory path always used, so a candidate it
# surfaces can never be accepted or rejected differently than before. The only way
# this can narrow recall is the (capped, logged) SQL result itself — never silent.
# HARD RULE (CLAUDE.md): no new ArcadeDB index on signal_clean — bounded WHERE+LIMIT only.
QUESTION_MODE_DIRECT_SQL_MIN_SIGNALS = int(
    os.environ.get("QUESTION_MODE_DIRECT_SQL_MIN_SIGNALS", "5000"))
QUESTION_MODE_DIRECT_SQL_CAP = int(
    os.environ.get("QUESTION_MODE_DIRECT_SQL_CAP", "20000"))


def _resolve_db():
    """Same DB resolution the rest of the read path uses (workspace isolation, I9):
    the investigation subprocess is spawned with BRAIN_DB set to the active workspace's
    KG (see brain/read/graph.py::_cache_path / brain/read/agentic/kgstore.py::KGStore)."""
    return os.environ.get("BRAIN_DB") or "atmos_kg"


def _like_term(term):
    # ArcadeDB's SQL parser rejects a `LIKE … ESCAPE` clause (verified elsewhere in this
    # codebase — brain/read/evidence_tools.py::_like_escape), so wildcard characters are
    # stripped from the bound value instead: a stray '%'/'_' in a subject term can't widen
    # the SQL-side match into a scan-everything wildcard. direct_match() below still makes
    # the real (exact, word-bounded) decision, so this is purely a candidate-pool quality
    # knob, not a correctness dependency.
    return str(term).replace("%", "").replace("_", "").replace("\\", "")


def _db_candidate_signal_ids(terms, cap):
    """Bounded, parameterized literal-term prefilter over signal_clean.

    Returns ``(ids, truncated)`` on success, or ``None`` when the DB path is
    unavailable (falls back to the full in-memory scan — never a silent empty
    result). Matches against ``normalized_text`` (the same primary text
    ``node_text()`` reads), ``structured_fields`` (the raw per-record field JSON —
    the closest server-side proxy for the NLI-extracted facts ``node_text()`` also
    folds in) and ``embed_text`` (the templated fallback used when
    ``normalized_text`` is near-empty) — OR'd across every supplied term, so this can
    only ever return a SUPERSET of what a full scan would keep.
    """
    like_terms = [t for t in (terms or []) if t][:6]
    if not like_terms:
        return None
    where, params = [], {}
    for i, t in enumerate(like_terms):
        params[f"t{i}"] = f"%{_like_term(t)}%"
        where.append(
            f"(normalized_text.toLowerCase() LIKE :t{i} "
            f"OR structured_fields.toLowerCase() LIKE :t{i} "
            f"OR embed_text.toLowerCase() LIKE :t{i})")
    cap = max(1, int(cap))
    sql = ("SELECT signal_id FROM signal_clean WHERE (" + " OR ".join(where) + ") "
           f"LIMIT {cap + 1}")
    try:
        rows = arcade.query_on(_resolve_db(), sql, params) or []
    except Exception as e:
        print(f"[question_mode] direct-match SQL prefilter unavailable ({e}) — "
              f"falling back to the full in-memory scan", flush=True)
        return None
    ids = [r.get("signal_id") for r in rows if r.get("signal_id")]
    truncated = len(ids) > cap
    if truncated:
        print(f"[question_mode] direct-match SQL prefilter capped at {cap} candidate "
              f"signal(s) — more rows matched the literal term(s); some direct evidence "
              f"may be missed on this run. Raise QUESTION_MODE_DIRECT_SQL_CAP if this "
              f"recurs.", flush=True)
        ids = ids[:cap]
    return ids, truncated


def direct_signal_ids(kg, query):
    """Every direct text match in the loaded KG, stable by ID for reproducibility.

    A corpus at or below QUESTION_MODE_DIRECT_SQL_MIN_SIGNALS signals scans
    in-memory exactly as before (byte-identical results). Above that threshold,
    candidate ids are first narrowed server-side (see _db_candidate_signal_ids);
    every candidate is then re-checked with the SAME direct_match()/node_text()
    the in-memory path always used, so the per-record verdict never changes —
    only the number of records paid for in the Python loop does.
    """
    terms = subject_terms(query)
    if not terms:
        return [], terms
    signals = getattr(kg, "signals", None) or {}
    candidate_pool = None
    if len(signals) > QUESTION_MODE_DIRECT_SQL_MIN_SIGNALS:
        db_result = _db_candidate_signal_ids(terms, QUESTION_MODE_DIRECT_SQL_CAP)
        if db_result is not None:
            candidate_pool = db_result[0]
    pool = sorted(candidate_pool) if candidate_pool is not None else sorted(signals)
    ids = [nid for nid in pool if direct_match(kg.node_text(nid), terms)]
    return ids, terms
