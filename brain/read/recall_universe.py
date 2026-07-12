"""Recall universe (Phases 2-3) — the WIDE multi-lens recall set.

The investigator enters through ranked topics first. Strong topic membership is augmented
by scored `TOPIC_AFFINITY` links for otherwise-unclassified embedded records; this module
then unions 5 additional GROUNDED lenses (no LLM, no writes) into the set of signals the
recall MAY consider. The lenses remain essential for literal references, named tools and
time-local evidence that a broad topic centroid should not decide alone:

  1. by-entity     — multi-hop neighborhood of the anchor entities (NOT topic-bounded)
  2. by-time       — signals whose derived timestamp falls in the anchor time window
  3. by-text       — EmbeddingGemma cosine kNN over ALL signal vectors (incl. untopiced)
  4. by-reference  — signals whose text contains a literal id named in the query
  5. by-integration— the named tool's signals

WIDE is a strict SUPERSET of the topic-first set (it never drops it), and downstream it only
ADDS jury candidates — the reduce gate (ml≥floor AND consensus AND span) still decides
survivors, so flag-off (RECALL_WIDE=0) preserves topic-first recall and flag-on can only
surface more grounded evidence, never a spurious survivor.
"""
import re
from datetime import timedelta

from .. import config

# PR#42 · #110 · AT-355 / ENG-220 / CHECKOUT-4 · 7-40 char hex sha — the literal refs §5 grounds on
_REF_RE = re.compile(r"(?:pr\s*#?\d+|#\d+|[a-z]{2,6}-\d+|\b[0-9a-f]{7,40}\b)", re.I)


def _lens_text(kg, qvec, stats):
    """Global cosine kNN over ALL signals (the direct fix for untopiced-unreachable)."""
    out = {sid for sid, c in kg.topk_signals(qvec, k=config.RECALL_TEXT_K, restrict=None)
           if c >= config.RECALL_TEXT_MIN_COSINE}
    stats["text"] = len(out)
    return out


def _lens_reference(kg, query, qvec, stats):
    ids = {m.group(0).lower() for m in _REF_RE.finditer(query or "")}
    out = set()
    if ids:
        for sid, s in sorted(kg.signals.items()):
            nt = (s.get("normalized_text") or "").lower()
            if any(i in nt for i in ids):
                out.add(sid)
    # Phase 3: over-cap keeps the most query-relevant matches (cosine, id tie-break) —
    # never the lexicographically-first signal_ids the old break-at-cap iteration kept.
    if len(out) > config.RECALL_REF_MAX:
        out = set(sorted(out, key=lambda sid: (-kg.cosine_to(qvec, sid), sid))
                  [:config.RECALL_REF_MAX])
    stats["reference"] = len(out)
    return out


def _lens_integration(kg, named_list, stats):
    """Union of ALL named tools' signals (Phase 3 — multi-tool queries)."""
    out = set()
    for named in (named_list or []):
        out |= set(kg.signals_for_integration(named) or set())
    stats["integration"] = len(out)
    return out


def _lens_entity(kg, qvec, anchors, per_subq, stats):
    """Multi-hop signal neighborhood of the anchor entities (cross-tool glue, no topic bound).
    Phase 3: deterministic traversal (sorted iteration) and an over-cap that keeps the most
    query-relevant signals — the old early-return kept whichever set-iteration order hit first."""
    seeds = {e["id"] for e in (anchors or {}).get("entities", []) if e.get("id")}
    for sq in (per_subq or []):
        for nid in (sq.get("seeds") or {}):
            if kg.is_entity(nid):
                seeds.add(nid)
    out, frontier, visited = set(), set(seeds), set(seeds)
    hard_stop = config.RECALL_ENTITY_MAX * 4     # traversal bound; relevance-capped below
    for _hop in range(config.RECALL_ENTITY_HOPS):
        nxt = set()
        for eid in sorted(frontier):
            for nbr, _e in kg.neighbors(eid, ["SHARED_ENTITY", "MENTIONS", "REL_"]):
                if kg.is_signal(nbr):
                    out.add(nbr)
                elif kg.is_entity(nbr) and nbr not in visited:
                    nxt.add(nbr)
            if len(out) >= hard_stop:
                break
        visited |= nxt
        frontier = nxt
        if not frontier or len(out) >= hard_stop:
            break
    if len(out) > config.RECALL_ENTITY_MAX:
        out = set(sorted(out, key=lambda sid: (-kg.cosine_to(qvec, sid), sid))
                  [:config.RECALL_ENTITY_MAX])
    stats["entity"] = len(out)
    return out


def _densest_window(times, keep_frac):
    """Shortest window covering ceil(keep_frac·n) of the timestamps — the densest anchor
    cluster. One stale outlier anchor can no longer stretch the window by months (Phase 3).
    Edge cases: n==1 → that instant; keep_frac→ k clamped to [1, n]."""
    ts = sorted(times)
    n = len(ts)
    if n == 1:
        return ts[0], ts[0]
    k = max(2, min(n, int(keep_frac * n + 0.9999)))   # ceil(keep_frac·n), clamped to [2, n]
    best_i, best_span = 0, ts[k - 1] - ts[0]
    for i in range(0, n - k + 1):
        span = ts[i + k - 1] - ts[i]
        if span < best_span:
            best_i, best_span = i, span
    return ts[best_i], ts[best_i + k - 1]


def _lens_time(kg, anchors, stats):
    times = []
    for s in (anchors or {}).get("signals", []):
        ts = kg.signal_timestamp(s["id"]) if s.get("id") else None
        if ts:
            times.append(ts)
    if not times:
        stats["time"] = 0
        stats["time_window"] = None
        return set()
    pad = timedelta(hours=config.RECALL_TIME_WINDOW_H)
    keep = max(0.0, min(1.0, 1.0 - config.RECALL_TIME_TRIM_FRAC))
    lo0, hi0 = _densest_window(times, keep)
    lo, hi = lo0 - pad, hi0 + pad
    center = lo + (hi - lo) / 2
    matched = []
    for sid in sorted(kg.signals):
        ts = kg.signal_timestamp(sid)
        if ts and lo <= ts <= hi:
            matched.append((sid, ts))
    # Phase 3: over-cap keeps the signals NEAREST the window center (id tie-break) —
    # never the first-N-by-signal_id the old break-at-cap iteration kept.
    if len(matched) > config.RECALL_TIME_MAX:
        matched.sort(key=lambda p: (abs(p[1] - center), p[0]))
        matched = matched[:config.RECALL_TIME_MAX]
    out = {sid for sid, _ in matched}
    stats["time"] = len(out)
    stats["time_window"] = (lo, hi)
    stats["time_anchor_cluster"] = (lo0, hi0)
    return out


def _cap_by_cosine(kg, qvec, u, keep, maxn):
    """Keep the topic set + the highest-cosine remainder (meaning-aware cap, not arbitrary)."""
    keep = set(keep) & u
    rest = sorted(u - keep, key=lambda sid: (-kg.cosine_to(qvec, sid), sid))
    room = max(0, maxn - len(keep))
    return keep | set(rest[:room])


def build(kg, query, qvec, scope_signals, named_integrations, anchors=None, per_subq=None):
    """Return (universe: set[signal_id], lens_stats: dict).

    `named_integrations` accepts a list (Phase 3) or a single slug/None (back-compat).
    Flag-OFF (config.RECALL_WIDE False): returns (scope_signals, {}) UNCHANGED — today's
    topic-bounded set, byte-identical. Flag-ON: the union of the 5 lenses (a superset)."""
    if not config.RECALL_WIDE:
        return set(scope_signals), {}
    named_list = (named_integrations if isinstance(named_integrations, (list, tuple))
                  else ([named_integrations] if named_integrations else []))
    u = set(scope_signals)
    stats = {"topic": len(scope_signals)}
    u |= _lens_text(kg, qvec, stats)
    u |= _lens_reference(kg, query, qvec, stats)
    if named_list:
        u |= _lens_integration(kg, named_list, stats)
    if anchors:
        u |= _lens_entity(kg, qvec, anchors, per_subq, stats)
        u |= _lens_time(kg, anchors, stats)
    stats["total"] = len(u)
    if len(u) > config.RECALL_UNIVERSE_MAX:
        u = _cap_by_cosine(kg, qvec, u, scope_signals, config.RECALL_UNIVERSE_MAX)
        stats["capped"] = len(u)
    return u, stats
