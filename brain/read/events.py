"""R5.5 — EVENT SCAN: telemetry quantification (the "how many users / success vs
failure" evidence the topic-scoped pipeline can't see).

Scoped to the INVESTIGATION — not global checkout/payment noise. Events must match the
query+topics by meaning AND cohere with jury survivors (shared entity, survivor cosine,
or lexical overlap). Unrelated telemetry (e.g. checkout metrics on a DTF query) is dropped.
"""
import re

import numpy as np

from .. import config, embedder

# ── field knowledge (separator-insensitive canonical keys; same convention as graph.py).
_EVENT_NAME_KEYS = ["event_type", "event", "action", "name", "type", "title"]
_ACTOR_KEYS = ["user_id", "distinct_id", "userid", "customer", "customer_id",
               "actor_id", "actorid", "person_id", "personid", "account_id",
               "accountid", "device_id", "deviceid", "uuid"]
_VERSION_KEYS = ["checkout_version", "app_version", "version", "release",
                 "shortversion", "build", "client_version"]
_PROMO_KEYS = ["promo_code", "promocode", "coupon", "coupon_code", "discount_code"]
_ERROR_KEYS = ["error", "failure_message", "failure_code", "error_message",
               "errormessage", "error_code", "errorcode", "exception"]
_STATUS_KEYS = ["status", "state", "outcome", "result", "disposition"]

_FAIL_STATUS = {"failed", "failure", "error", "errored", "declined", "decline",
                "canceled", "cancelled", "rejected", "timeout", "aborted", "crash"}
_OK_STATUS = {"succeeded", "success", "successful", "paid", "completed", "complete",
              "ok", "captured", "delivered", "resolved", "active", "won"}
_FAIL_NAME = re.compile(r"fail|error|declin|abandon|drop|cancel|crash|reject|timeout|bounce", re.I)
_OK_NAME = re.compile(r"success|complet|paid|purchase|checkout completed|order placed|converted|signup|sign up", re.I)
_STOP = frozenset(
    "the and for with are was were has have had any about what when where which that this "
    "from into your their there issues issue major tell".split()
)


def _canon(k):
    return "".join(ch for ch in str(k).lower() if ch.isalnum())


def _flatten(obj, out, depth=0, max_depth=3):
    if depth > max_depth or not isinstance(obj, dict):
        return
    nested = []
    for k, v in obj.items():
        ck = _canon(k)
        if isinstance(v, (str, int, float, bool)) or v is None:
            if ck and ck not in out:
                out[ck] = v
        elif isinstance(v, dict):
            nested.append(v)
        elif isinstance(v, list):
            nested.extend([x for x in v if isinstance(x, dict)][:2])
    for v in nested:
        _flatten(v, out, depth + 1, max_depth)


def _first(flat, keys):
    for k in keys:
        ck = _canon(k)
        if ck in flat:
            v = flat[ck]
            if v not in (None, "", []):
                return v
    return None


def _is_truthy_error(v):
    if v in (None, "", [], {}, 0, "0", False, "false", "none", "null", "n/a", "na"):
        return False
    return True


def _classify(name, flat):
    for k in _ERROR_KEYS:
        if _canon(k) in flat and _is_truthy_error(flat[_canon(k)]):
            return "failure"
    if flat.get("paid") is False or flat.get("captured") is False:
        return "failure"
    status = _first(flat, _STATUS_KEYS)
    if status is not None:
        s = str(status).strip().lower()
        if s in _FAIL_STATUS:
            return "failure"
        if s in _OK_STATUS:
            return "success"
    nm = str(name or "")
    if _FAIL_NAME.search(nm):
        return "failure"
    if _OK_NAME.search(nm):
        return "success"
    if flat.get("paid") is True or flat.get("captured") is True:
        return "success"
    return "neutral"


def _event_signal_ids(kg):
    streams = {s.strip().lower() for s in config.READ_EVENT_STREAMS}
    out = []
    for sid, s in kg.signals.items():
        if (s.get("stream") or "").strip().lower() in streams:
            out.append(sid)
    return out


def _record(kg, sid):
    s = kg.signals.get(sid) or {}
    sf = s.get("structured_fields") or {}
    flat = {}
    _flatten(sf, flat)
    name = _first(flat, _EVENT_NAME_KEYS) or s.get("stream") or "event"
    actor = _first(flat, _ACTOR_KEYS)
    version = _first(flat, _VERSION_KEYS)
    promo = _first(flat, _PROMO_KEYS)
    err = _first(flat, _ERROR_KEYS)
    outcome = _classify(name, flat)
    ts = kg.signal_timestamp(sid)
    return {
        "id": sid, "integration": s.get("integration"), "stream": s.get("stream"),
        "name": str(name)[:60], "actor": (str(actor) if actor is not None else None),
        "version": (str(version) if version is not None else None),
        "promo": (str(promo) if promo not in (None, "") else None),
        "error": (str(err)[:120] if _is_truthy_error(err) else None),
        "outcome": outcome,
        "time": ts.isoformat()[:19] if ts else None,
    }


def _table(counter, total, top=None):
    rows = sorted(counter.items(), key=lambda x: (-x[1], str(x[0])))
    if top:
        rows = rows[:top]
    return [{"key": k, "count": v, "pct": round(100.0 * v / total, 1) if total else 0.0}
            for k, v in rows]


def _scoped_query_vec(query_emb, query_text=None, focus_terms=None):
    """Blend query embedding with topic/anchor context so telemetry matches the investigation."""
    if query_emb is None:
        return None
    q = np.asarray(query_emb, dtype="float32")
    q = q / (np.linalg.norm(q) or 1.0)
    parts = []
    if query_text:
        parts.append(str(query_text).strip())
    if focus_terms:
        parts.extend(str(t).strip() for t in focus_terms[:12] if t)
    if not parts:
        return q
    ctx = " ".join(parts)
    ctx_vec = np.asarray(embedder.embed([ctx])[0], dtype="float32")
    ctx_vec = ctx_vec / (np.linalg.norm(ctx_vec) or 1.0)
    w = config.READ_EVENT_SCOPE_BLEND
    blended = (1.0 - w) * q + w * ctx_vec
    blended = blended / (np.linalg.norm(blended) or 1.0)
    return blended


def _query_tokens(query_text=None, focus_terms=None):
    """Significant tokens from the question + scoped topics/anchors (for lexical gate)."""
    blob = " ".join([str(query_text or "")] + [str(t) for t in (focus_terms or [])])
    low = blob.lower()
    tokens = set(re.findall(r"[a-z0-9]{3,}", low))
    tokens |= {t.lower() for t in re.findall(r"\b[A-Z]{2,6}\b", blob)}
    return {t for t in tokens if t not in _STOP and len(t) >= 3}


def _event_text_blob(kg, sid):
    s = kg.signals.get(sid) or {}
    parts = [
        s.get("normalized_text") or "",
        s.get("embed_text") or "",
        kg.label(sid),
        str(s.get("structured_fields") or "")[:600],
    ]
    rec = _record(kg, sid)
    parts.extend([rec.get("name") or "", rec.get("error") or ""])
    return " ".join(str(p) for p in parts if p).lower()


def _lexical_overlap(kg, sid, tokens):
    if not tokens:
        return False
    blob = _event_text_blob(kg, sid)
    return any(t in blob for t in tokens)


def _pair_cosine(kg, a, b):
    na, nb = kg.get(a), kg.get(b)
    if not na or not nb or na.get("emb") is None or nb.get("emb") is None:
        return 0.0
    va, vb = na["emb"], nb["emb"]
    return float(np.dot(va, vb) / ((np.linalg.norm(va) or 1.0) * (np.linalg.norm(vb) or 1.0)))


def _linked_entities(kg, node_ids):
    out = set()
    for nid in node_ids or []:
        if nid not in kg.nodes:
            continue
        for nbr, _e in kg.neighbors(nid):
            if kg.is_entity(nbr):
                out.add(nbr)
    return out


def _shares_entity(kg, sid, survivor_entities):
    if not survivor_entities:
        return False
    for nbr, _e in kg.neighbors(sid):
        if nbr in survivor_entities:
            return True
    return False


def _max_survivor_cosine(kg, sid, survivor_ids):
    best = 0.0
    for nid in survivor_ids or []:
        if nid == sid:
            return 1.0
        best = max(best, _pair_cosine(kg, sid, nid))
    return best


def _passes_coherence_gate(kg, sid, survivor_ids, survivor_entities, tokens, survivor_integrations,
                           priority_integrations=None, anchor_entities=None, anchor_window=None):
    """Telemetry must connect to the jury's grounded story — not random global events.
    WIDE re-anchor (flag): also admit events tied to an ANCHOR entity / time window."""
    if not survivor_ids and not anchor_entities and not anchor_window:
        return True
    reasons = []
    if _max_survivor_cosine(kg, sid, survivor_ids) >= config.READ_EVENT_SURVIVOR_COSINE:
        reasons.append("survivor_cosine")
    if _shares_entity(kg, sid, survivor_entities):
        reasons.append("shared_entity")
    if tokens and _lexical_overlap(kg, sid, tokens):
        reasons.append("lexical")
    evt_int = (kg.get(sid) or {}).get("integration")
    if evt_int and evt_int in survivor_integrations:
        reasons.append("survivor_integration")
    pri = set(priority_integrations or [])
    if evt_int and evt_int in pri and tokens and _lexical_overlap(kg, sid, tokens):
        reasons.append("priority_integration")
    # WIDE re-anchor — admit an event tied to an anchor entity or in the anchor time window
    # (strict superset; flag-off both are None so this changes nothing).
    if anchor_entities:
        anchor_ids = {a.get("id") for a in anchor_entities if isinstance(a, dict) and a.get("id")}
        if anchor_ids and any(nbr in anchor_ids for nbr, _e in kg.neighbors(sid)):
            reasons.append("anchor_entity")
    if anchor_window:
        ts = kg.signal_timestamp(sid)
        if ts is not None and anchor_window[0] <= ts <= anchor_window[1]:
            reasons.append("anchor_window")
    return bool(reasons)


def scan(kg, query_emb, focus_terms=None, query_text=None, survivor_ids=None,
         sub_questions=None, priority_integrations=None, anchor_entities=None, anchor_window=None):
    """Scan telemetry relevant to THIS investigation.

    Two gates: (1) cosine to scoped query+topics ≥ floor; (2) coherence with jury
    survivors — shared entity, survivor cosine, lexical overlap, or same integration.
    Returns None when no telemetry genuinely matches (honest skip, not checkout noise)."""
    if not config.READ_EVENT_SCAN or query_emb is None:
        return None
    event_ids = set(_event_signal_ids(kg))
    if len(event_ids) < config.READ_EVENT_MIN_RELEVANT:
        return None

    focus = list(focus_terms or [])
    if sub_questions:
        focus.extend(sub_questions[:4])
    qvec = _scoped_query_vec(query_emb, query_text=query_text, focus_terms=focus)
    tokens = _query_tokens(query_text, focus)
    survivor_ids = list(dict.fromkeys(survivor_ids or []))
    survivor_entities = _linked_entities(kg, survivor_ids)
    survivor_integrations = {
        (kg.get(nid) or {}).get("integration")
        for nid in survivor_ids if kg.is_signal(nid)
    } - {None}

    ranked = kg.topk_signals(qvec, k=config.READ_EVENT_MAX_SCAN, restrict=event_ids)
    floor = config.READ_EVENT_RELEVANCE_COSINE
    relevant, rejected = [], 0
    for sid, c in ranked:
        if c < floor:
            break
        if not _passes_coherence_gate(kg, sid, survivor_ids, survivor_entities,
                                      tokens, survivor_integrations, priority_integrations,
                                      anchor_entities, anchor_window):
            rejected += 1
            continue
        relevant.append((sid, c))
    if len(relevant) < config.READ_EVENT_MIN_RELEVANT:
        return None

    from collections import Counter, defaultdict
    recs = [_record(kg, sid) for sid, _ in relevant]
    total = len(recs)

    by_outcome = Counter(r["outcome"] for r in recs)
    by_name = Counter(r["name"] for r in recs)
    by_integration = Counter(f"{r['integration']}/{r['stream']}" for r in recs)
    by_version = Counter(r["version"] for r in recs if r["version"])

    actors = {r["actor"] for r in recs if r["actor"]}
    failure_actors = {r["actor"] for r in recs if r["actor"] and r["outcome"] == "failure"}

    ver_split = defaultdict(lambda: Counter())
    for r in recs:
        if r["version"]:
            ver_split[r["version"]][r["outcome"]] += 1
    version_breakdown = []
    for ver, cnt in sorted(ver_split.items(), key=lambda x: (-sum(x[1].values()), str(x[0]))):
        tot = sum(cnt.values())
        classified = cnt.get("failure", 0) + cnt.get("success", 0)
        version_breakdown.append({
            "version": ver, "total": tot,
            "classified_total": classified,
            "failure": cnt.get("failure", 0), "success": cnt.get("success", 0),
            "neutral": cnt.get("neutral", 0),
            "failure_pct": round(100.0 * cnt.get("failure", 0) / tot, 1) if tot else 0.0,
            "failure_pct_classified": (
                round(100.0 * cnt.get("failure", 0) / classified, 1) if classified else 0.0
            ),
        })

    fail_actor_counts = Counter(r["actor"] for r in recs
                                if r["actor"] and r["outcome"] == "failure")
    top_actors = [{"actor": a, "failures": c}
                  for a, c in fail_actor_counts.most_common(config.READ_EVENT_TOP_ACTORS)]

    errors = Counter(r["error"] for r in recs if r["error"])

    fails = [r for r in recs if r["outcome"] == "failure"]
    fails.sort(key=lambda r: (-(bool(r["actor"]) + bool(r["version"]) + bool(r["error"])),
                              r["time"] or ""))
    sample_failures = [
        {"id": r["id"], "integration": r["integration"], "stream": r["stream"],
         "name": r["name"], "actor": r["actor"], "version": r["version"],
         "error": r["error"], "time": r["time"]}
        for r in fails[:8]
    ]

    return {
        "total_events": total,
        "distinct_actors": len(actors),
        "failure_events": by_outcome.get("failure", 0),
        "success_events": by_outcome.get("success", 0),
        "neutral_events": by_outcome.get("neutral", 0),
        "failure_actor_count": len(failure_actors),
        "by_event_name": _table(by_name, total, top=10),
        "by_source": _table(by_integration, total, top=8),
        "by_outcome": _table(by_outcome, total),
        "version_breakdown": version_breakdown,
        "top_errors": [{"message": m, "count": c} for m, c in errors.most_common(6)],
        "top_affected_actors": top_actors,
        "sample_failures": sample_failures,
        "relevance_floor": floor,
        "scope": {
            "candidates_scored": len(ranked),
            "rejected_off_story": rejected,
            "survivor_count": len(survivor_ids),
            "focus_terms": focus[:8],
            "priority_integrations": list(priority_integrations or [])[:6],
        },
    }


def evidence_lines(scan_result):
    """Render the scan into compact numbered facts (E1..En) for the reasoner/synthesis."""
    if not scan_result:
        return []
    s = scan_result
    lines = []
    lines.append(f"{s['total_events']} scoped telemetry events from "
                 f"{s['distinct_actors']} distinct users/customers — "
                 f"{s['failure_events']} failures, {s['success_events']} successes, "
                 f"{s['neutral_events']} neutral.")
    if s["failure_actor_count"]:
        lines.append(f"{s['failure_actor_count']} distinct users/customers experienced a "
                     f"FAILED event.")
    for v in s["version_breakdown"][:4]:
        cls = v.get("classified_total", v["failure"] + v["success"])
        # ONE denominator per E-line (Phase 1 / doctrine 13.3): the old packed five-number
        # sentence let the synthesis recombine X/Y/Z% into an arithmetically wrong rate —
        # and the NLI premise was the same packed line, so the gate could not catch it.
        lines.append(
            f"version {v['version']}: {v['failure']} failed of {v['total']} "
            f"version-tagged events = {v['failure_pct']}% of tagged."
        )
        if cls and cls != v["total"]:
            lines.append(
                f"version {v['version']}: {v['failure']} failed of {cls} events with an "
                f"explicit pass/fail outcome = "
                f"{v.get('failure_pct_classified', v['failure_pct'])}% of classified."
            )
    for e in s["top_errors"][:3]:
        lines.append(f"error \"{e['message']}\" seen {e['count']}×.")
    for row in s["by_event_name"][:4]:
        lines.append(f"event \"{row['key']}\": {row['count']} ({row['pct']}%).")
    return lines


if __name__ == "__main__":
    from . import graph
    kg = graph.load()
    q = "why are checkouts dropping? promo code checkout failures"
    qv = embedder.embed([q])[0]
    res = scan(kg, qv, query_text=q, focus_terms=["checkout", "promo code"])
    if not res:
        print("no relevant telemetry")
    else:
        import json
        print(json.dumps(res, indent=2, default=str))
