"""Recall universe (Phases 2-3) — the WIDE multi-lens recall set.

Today the investigator's candidate set is hard-bounded by topic membership, so the ~71%
of signals that are untopiced are unreachable. This module unions 5 GROUNDED lenses (no
LLM, no writes) into the set of signals the recall MAY consider:

  1. by-entity     — multi-hop neighborhood of the anchor entities (NOT topic-bounded)
  2. by-time       — signals whose derived timestamp falls in the anchor time window
  3. by-text       — EmbeddingGemma cosine kNN over ALL signal vectors (incl. untopiced)
  4. by-reference  — signals whose text contains a literal id named in the query
  5. by-integration— the named tool's signals

WIDE is a strict SUPERSET of today's topic set (it never drops it), and downstream it only
ADDS jury candidates — the reduce gate (ml≥floor AND consensus AND span) still decides
survivors, so flag-off (RECALL_WIDE=0) is byte-identical and flag-on can only surface more
grounded evidence, never a spurious survivor.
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


def _lens_reference(kg, query, stats):
    ids = {m.group(0).lower() for m in _REF_RE.finditer(query or "")}
    out = set()
    if ids:
        for sid, s in kg.signals.items():
            nt = (s.get("normalized_text") or "").lower()
            if any(i in nt for i in ids):
                out.add(sid)
                if len(out) >= config.RECALL_REF_MAX:
                    break
    stats["reference"] = len(out)
    return out


def _lens_integration(kg, named, stats):
    out = set(kg.signals_for_integration(named))
    stats["integration"] = len(out)
    return out


def _lens_entity(kg, anchors, per_subq, stats):
    """Multi-hop signal neighborhood of the anchor entities (cross-tool glue, no topic bound)."""
    seeds = {e["id"] for e in (anchors or {}).get("entities", []) if e.get("id")}
    for sq in (per_subq or []):
        for nid in (sq.get("seeds") or {}):
            if kg.is_entity(nid):
                seeds.add(nid)
    out, frontier, visited = set(), set(seeds), set(seeds)
    for _hop in range(config.RECALL_ENTITY_HOPS):
        nxt = set()
        for eid in frontier:
            for nbr, _e in kg.neighbors(eid, ["SHARED_ENTITY", "MENTIONS", "REL_"]):
                if kg.is_signal(nbr):
                    out.add(nbr)
                    if len(out) >= config.RECALL_ENTITY_MAX:
                        stats["entity"] = len(out)
                        return out
                elif kg.is_entity(nbr) and nbr not in visited:
                    nxt.add(nbr)
        visited |= nxt
        frontier = nxt
        if not frontier:
            break
    stats["entity"] = len(out)
    return out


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
    lo, hi = min(times) - pad, max(times) + pad
    out = set()
    for sid in kg.signals:
        ts = kg.signal_timestamp(sid)
        if ts and lo <= ts <= hi:
            out.add(sid)
            if len(out) >= config.RECALL_TIME_MAX:
                break
    stats["time"] = len(out)
    stats["time_window"] = (lo, hi)
    return out


def _cap_by_cosine(kg, qvec, u, keep, maxn):
    """Keep the topic set + the highest-cosine remainder (meaning-aware cap, not arbitrary)."""
    keep = set(keep) & u
    rest = sorted(u - keep, key=lambda sid: -kg.cosine_to(qvec, sid))
    room = max(0, maxn - len(keep))
    return keep | set(rest[:room])


def build(kg, query, qvec, scope_signals, named_integration, anchors=None, per_subq=None):
    """Return (universe: set[signal_id], lens_stats: dict).

    Flag-OFF (RECALL_WIDE False AND TRAVERSAL_V2 False): returns (scope_signals, {})
    UNCHANGED — today's topic-bounded set, byte-identical. Flag-ON (either flag): the union
    of the 5 lenses (a strict superset). TRAVERSAL_V2 turns the wide gather on by default."""
    if not (config.RECALL_WIDE or config.TRAVERSAL_V2):
        return set(scope_signals), {}
    u = set(scope_signals)
    stats = {"topic": len(scope_signals)}
    u |= _lens_text(kg, qvec, stats)
    u |= _lens_reference(kg, query, stats)
    if named_integration:
        u |= _lens_integration(kg, named_integration, stats)
    if anchors:
        u |= _lens_entity(kg, anchors, per_subq, stats)
        u |= _lens_time(kg, anchors, stats)
    stats["total"] = len(u)
    if len(u) > config.RECALL_UNIVERSE_MAX:
        u = _cap_by_cosine(kg, qvec, u, scope_signals, config.RECALL_UNIVERSE_MAX)
        stats["capped"] = len(u)
    return u, stats
