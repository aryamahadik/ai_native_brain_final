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

# Outcome vocabulary is SHARED with the lookup resolver (evidence_tools) — ONE source of
# truth, so the investigation's measured impact and a data-lookup classify events identically
# (incl. the user's "add-to-cart = checkout success" rule). events.py keeps its richer
# field-level checks (error keys, paid/captured booleans) on top of the shared name/value sets.
from . import evidence_tools as _ev
_FAIL_STATUS = _ev._FAIL_VALUES | {"aborted", "crash"}
_OK_STATUS = _ev._OK_VALUES | {"ok"}
_FAIL_NAME = _ev._FAIL_RX
_OK_NAME = _ev._OK_RX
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

    recs = [_record(kg, sid) for sid, _ in relevant]
    return _build_result(recs, {
        "method": "cosine+coherence",
        "candidates_scored": len(ranked),
        "rejected_off_story": rejected,
        "survivor_count": len(survivor_ids),
        "focus_terms": focus[:8],
        "priority_integrations": list(priority_integrations or [])[:6],
        "relevance_floor": floor,
    })


# Transactional streams = the canonical per-event record for payments/orders. The generic
# webhook/log streams below MIRROR them (Stripe `events` = charge.* webhooks duplicating
# `charges`), so when BOTH appear for one integration we keep the transactional record and
# drop the mirror — otherwise that integration's outcome is double-counted (the "stripe
# failures = 30 vs the true 17" over-count seen in testing).
_TXN_STREAMS = {"charges", "transactions", "invoices", "subscriptions", "disputes",
                "refunds", "payment_intents", "payments", "orders"}
_MIRROR_STREAMS = {"events", "logs"}


def _dedup_mirror_streams(recs):
    """Drop an integration's webhook/log records when it ALSO contributed a transactional
    stream to this scope (they mirror the same outcome). Reversible via READ_EVENT_DEDUP_WEBHOOKS.
    Telemetry-only tools (amplitude/mixpanel/posthog: `events`, no transactional stream) are
    untouched — their `events` ARE the primary record."""
    if not getattr(config, "READ_EVENT_DEDUP_WEBHOOKS", True):
        return recs
    txn_integs = {r.get("integration") for r in recs
                  if (r.get("stream") or "").strip().lower() in _TXN_STREAMS and r.get("integration")}
    if not txn_integs:
        return recs
    return [r for r in recs
            if not ((r.get("stream") or "").strip().lower() in _MIRROR_STREAMS
                    and r.get("integration") in txn_integs)]


def _build_result(recs, scope_meta):
    """Aggregate a set of telemetry records → the measured-impact dict (outcome split, version
    breakdown, errors, actors, samples). Shared by the cosine scan and the graph-grounded scan
    so both produce the identical shape + identical (resolver-consistent) classification."""
    from collections import Counter, defaultdict
    recs = _dedup_mirror_streams(recs)          # remove mirror-webhook double-counts (Stage 2)
    total = len(recs)
    by_outcome = Counter(r["outcome"] for r in recs)
    by_name = Counter(r["name"] for r in recs)
    by_integration = Counter(f"{r['integration']}/{r['stream']}" for r in recs)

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
            "version": ver, "total": tot, "classified_total": classified,
            "failure": cnt.get("failure", 0), "success": cnt.get("success", 0),
            "neutral": cnt.get("neutral", 0),
            "failure_pct": round(100.0 * cnt.get("failure", 0) / tot, 1) if tot else 0.0,
            "failure_pct_classified": (
                round(100.0 * cnt.get("failure", 0) / classified, 1) if classified else 0.0),
        })

    # per-integration outcome split (for the "outcomes by integration" chart)
    int_split = defaultdict(lambda: Counter())
    for r in recs:
        int_split[r["integration"]][r["outcome"]] += 1
    by_integration_outcome = [
        {"integration": ig, "success": c.get("success", 0), "failure": c.get("failure", 0),
         "neutral": c.get("neutral", 0), "total": sum(c.values())}
        for ig, c in sorted(int_split.items(), key=lambda x: (-sum(x[1].values()), str(x[0])))
        if ig][:10]

    # success-event type breakdown (so "how many of each success type" is chartable too)
    success_by_name = Counter(r["name"] for r in recs if r["outcome"] == "success" and r["name"])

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
         "error": r["error"], "time": r["time"]} for r in fails[:8]]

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
        "by_integration_outcome": by_integration_outcome,
        "success_by_name": [{"name": n, "count": c} for n, c in success_by_name.most_common(6)],
        "top_errors": [{"message": m, "count": c} for m, c in errors.most_common(6)],
        "top_affected_actors": top_actors,
        "sample_failures": sample_failures,
        # EVERY scoped record (compact) so a FOLLOW-UP can enumerate exactly what the investigation
        # measured ('what are those 63 successful events') — written to a thread cache by the runner
        # and popped from the shipped result so it never bloats the wire/frontend. One source of truth.
        "scope_records": [{"id": r["id"], "integration": r["integration"], "stream": r["stream"],
                           "name": r["name"], "outcome": r["outcome"], "version": r["version"],
                           "actor": r["actor"], "time": r["time"]} for r in recs],
        "relevance_floor": scope_meta.get("relevance_floor"),
        "scope": {k: v for k, v in scope_meta.items() if k != "relevance_floor"},
    }


_STOP_LITE = frozenset("the and for with are was why how many what when from into your their "
                       "there about events event records dropping drop issue issues".split())

# Outcome ADJECTIVES ("successful", "unsuccessful", "failed") are a FILTER on events, not a funnel
# SUBJECT — they must NOT bias which TOPICS get selected. If they do, the scope comes back
# outcome-incomplete: "successful events" picks only the success-side topics and drops the
# Checkout-Failed topic, so a later "failed/unsuccessful" follow-up over that cached scope wrongly
# returns 0. Stripping them keeps topic selection OUTCOME-NEUTRAL (the funnel always carries BOTH
# sides) and makes the selection cache key outcome-agnostic, so "successful X" and "failed X" map to
# the SAME complete funnel scope. The outcome itself is filtered downstream (answer_over / classify).
_OUTCOME_ADJ_RX = re.compile(r"\b(?:un)?su?c+es+ful\w*\b|\bsucceed\w*\b|\bfailed\b", re.I)


def _outcome_neutral(text):
    """Drop success/failure ADJECTIVES from a query so topic selection isn't biased to one side."""
    return re.sub(r"\s+", " ", _OUTCOME_ADJ_RX.sub(" ", text or "")).strip()


def _event_topics(kg, event_ids, min_events=None):
    """Every TOPIC whose members include telemetry events → {tid, label, events, samples,
    succ, fail}. The success/failure sample mix + example event names let the selector judge
    which topics belong to the query's funnel (the KG clusters success vs failure SEPARATELY —
    e.g. 'Purchase Events' vs 'Checkout PromoValidationError' — so both sides must be pickable)."""
    min_events = int(min_events or getattr(config, "READ_EVENT_TOPIC_MIN", 3))
    out = []
    for tid, node in kg.nodes.items():
        if (node or {}).get("node_type") not in ("topic", "umbrella"):
            continue
        members = [n for n, _ in kg.neighbors(tid) if n in event_ids]
        if len(members) < min_events:
            continue
        names, s, f = [], 0, 0
        for m in members[:8]:
            r = _record(kg, m)
            if r["name"] and r["name"] not in names:
                names.append(r["name"])
            if r["outcome"] == "success":
                s += 1
            elif r["outcome"] == "failure":
                f += 1
        out.append({"tid": tid, "label": kg.label(tid) or "", "events": members,
                    "samples": names[:4], "succ": s, "fail": f})
    out.sort(key=lambda t: str(t["tid"]))   # stable order → deterministic listing + selection cache
    return out


def _select_event_topics(query_text, topics, survivor_topic_ids):
    """Pick the event topics relevant to the query — the LLM's job (it knows 'Purchase events'
    and 'Checkout-failed events' are two sides of the SAME checkout funnel; cosine/labels can't).
    Survivor topics are always kept (grounded). Falls back to query-term label matching.

    CONSISTENCY: hosted gpt-oss is non-deterministic even at temp=0, so a SINGLE pick would drop a
    funnel topic on some runs (e.g. the Mixpanel·Purchase topic → mixpanel success flips 63↔30 / the
    scope swings 153↔120 run-to-run). Fix: run the pick K times CONCURRENTLY and UNION (the relevant
    topics are picked by the large majority, so the union is stable + complete), then CACHE the union
    on (query, topic-listing signature) so the SAME question on the SAME KG returns the IDENTICAL
    selection every run — 'same query → same events'. Survivor topics are layered on top (not cached,
    they're already grounded)."""
    chosen = {t["tid"] for t in topics if t["tid"] in (survivor_topic_ids or set())}
    if not topics:
        return chosen
    # OUTCOME-NEUTRAL selection: an outcome adjective in the query ("successful"/"failed") must not
    # decide the FUNNEL — it would drop the opposite side and make the scope outcome-incomplete. Pick
    # the funnel from the subject only; the outcome is filtered later. (Cache key is neutral too, so
    # "successful X" and "failed X" share ONE complete funnel scope — consistent + both-sided.)
    sel_query = _outcome_neutral(query_text) or (query_text or "")
    listing = "\n".join(
        f"{i}: {t['label']}  | e.g. {', '.join(t['samples']) or 'n/a'}  "
        f"| {t['succ']}✓/{t['fail']}✗ in sample, {len(t['events'])} records"
        for i, t in enumerate(topics))

    import os as _os
    import json as _json
    import hashlib as _hl
    from pathlib import Path as _Path

    # cache the LLM picks (as tids) on (workspace KG db + normalized query + topic listing) — same
    # query+KG ⇒ identical. The BRAIN_DB prefix makes per-workspace cache isolation EXPLICIT (matches
    # scope.py's hyp cache) so two workspaces with an identical query + topic listing never share a
    # cache file in the host-global ~/.cache/atmos_kg dir (cross-tenant isolation).
    use_cache = getattr(config, "READ_EVENT_TOPIC_CACHE", True)
    _db = _os.environ.get("BRAIN_DB", "atmos_kg")
    sig = _hl.sha1((_db + "|" + re.sub(r"\s+", " ", (sel_query or "").strip().lower()) + "|" + listing
                    ).encode("utf-8")).hexdigest()[:16]
    cdir = _Path(_os.path.expanduser("~/.cache/atmos_kg"))
    cpath = cdir / f"evtopic_{sig}.json"
    valid_tids = {t["tid"] for t in topics}
    if use_cache and cpath.exists():
        try:
            cached = _json.loads(cpath.read_text(encoding="utf-8"))
            chosen.update(tid for tid in cached if tid in valid_tids)
            if chosen:
                return chosen
        except Exception:
            pass

    picks = set()  # tids the LLM selected (unioned over K samples)
    try:
        from . import llm
        if llm.have_keys():
            sys_p = (
                "You choose which telemetry EVENT TOPICS are relevant to a data question. Pick "
                "EVERY topic whose events are part of the SAME process/funnel the question is "
                "about — INCLUDE BOTH the success-side and the failure-side event topics of that "
                "funnel (for a CHECKOUT question that means purchase / add-to-cart / page-view "
                "event topics AND checkout-failed / promo-error / declined topics). EXCLUDE "
                "topics about a different subject (e.g. shipping, defects, unrelated tools). "
                'Return ONLY JSON {"topics":[<indices>]}.')
            usr = (f"Question: {sel_query}\n\nEvent topics:\n{listing}\n\n"
                   "Indices of the topics whose events are relevant to this question:")
            timeout = getattr(config, "READ_EVENT_TOPIC_SELECT_TIMEOUT", 25)

            def _one(_):
                out = llm.complete(usr, model=config.GPTOSS_MODEL, system=sys_p, json_mode=True,
                                   max_tokens=400, temperature=0, reasoning_effort="low", timeout=timeout)
                if isinstance(out, str):
                    out = _json.loads(out)
                idxs = out.get("topics", []) if isinstance(out, dict) else (out if isinstance(out, list) else [])
                return {topics[i]["tid"] for i in idxs if isinstance(i, int) and 0 <= i < len(topics)}

            K = max(1, int(getattr(config, "READ_EVENT_TOPIC_SAMPLES", 3)))
            if K == 1:
                picks |= _one(0)
            else:
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=K) as ex:
                    for got in ex.map(_one, range(K)):
                        picks |= (got or set())
    except Exception as e:
        print("event-topic LLM select failed:", str(e)[:80])

    chosen |= picks
    if not chosen:                              # fallback: query-term label match (outcome-neutral)
        terms = {w for w in re.findall(r"[a-z]{4,}", (sel_query or "").lower()) if w not in _STOP_LITE}
        for t in topics:
            if any(term in t["label"].lower() for term in terms):
                chosen.add(t["tid"])
    if use_cache and picks:                     # persist the union so re-runs are identical
        try:
            cdir.mkdir(parents=True, exist_ok=True)
            cpath.write_text(_json.dumps(sorted(picks)), encoding="utf-8")
        except Exception:
            pass
    return chosen


def intelligent_scan(kg, query_text=None, query_emb=None, survivor_ids=None, focus_terms=None,
                     priority_integrations=None, anchor_window=None):
    """TOPIC-FIRST, LLM-selected event retrieval (the intelligent path). The KG groups events
    into topics, and crucially clusters SUCCESS vs FAILURE events of the same funnel into
    SEPARATE topics that share no entity — so survivor-traversal alone is failure-biased and
    cosine matches the wrong subject. Instead: (1) enumerate every event topic with a
    success/failure sample; (2) let the LLM SELECT the topics that belong to the query's funnel
    (both sides); (3) scope = those topics' events ∪ the survivors' own connected events;
    (4) classify each event TYPE by outcome (shared resolver) and aggregate. This is the
    'pick the relevant event topics → sample to confirm → take the totals' flow.
    Returns scan()'s shape; None when too few relevant events."""
    if not config.READ_EVENT_SCAN:
        return None
    event_ids = set(_event_signal_ids(kg))
    survivor_ids = list(dict.fromkeys(survivor_ids or []))
    if not event_ids:
        return None

    # survivor topics + entities (always-kept grounding)
    survivor_topics, survivor_entities = set(), set()
    for sid in survivor_ids:
        for nbr, _et in kg.neighbors(sid):
            nt = (kg.get(nbr) or {}).get("node_type")
            if nt == "entity":
                survivor_entities.add(nbr)
            elif nt in ("topic", "umbrella"):
                survivor_topics.add(nbr)

    # 1+2. enumerate event topics → LLM selects the query's funnel topics (both success+failure)
    topics = _event_topics(kg, event_ids)
    selected = _select_event_topics(query_text, topics, survivor_topics)
    tmap = {t["tid"]: t for t in topics}

    # 3. scope = selected topics' events ∪ survivors' own + entity-connected events
    scope = {s for s in survivor_ids if s in event_ids}
    for tid in selected:
        if tid in tmap:
            scope.update(tmap[tid]["events"])
    hub_max = int(getattr(config, "READ_EVENT_ENTITY_HUB_MAX", 400))
    for ent in survivor_entities:
        nbrs = [n for n, _ in kg.neighbors(ent) if n in event_ids]
        if len(nbrs) <= hub_max:
            scope.update(nbrs)

    if len(scope) < config.READ_EVENT_MIN_RELEVANT:
        return None

    # Scale guard + determinism: SORT the scope by signal_id (stable order, not set-iteration
    # order) and bound the in-memory aggregation at READ_EVENT_MAX_SCAN. Below the cap the counts
    # are exact; above it (huge corpora) we aggregate a deterministic prefix and flag it — the
    # post-R8 DB-aggregate measure pass carries the exact verdict numbers at million-row scale.
    max_scan = int(getattr(config, "READ_EVENT_AGG_MAX", 20000))
    scope_list = sorted(scope)
    scope_total = len(scope_list)
    capped = scope_total > max_scan
    if capped:
        scope_list = scope_list[:max_scan]
    recs = [_record(kg, sid) for sid in scope_list]
    return _build_result(recs, {
        "method": "topic-selected (LLM picks the funnel topics) + survivor expansion",
        "survivor_count": len(survivor_ids),
        "event_topics_available": len(topics),
        "topics_selected": len(selected),
        "selected_topic_labels": [tmap[t]["label"] for t in sorted(selected)[:10] if t in tmap],
        "scope_total": scope_total,
        "scope_capped": capped,
        "focus_terms": list(focus_terms or [])[:8],
        "priority_integrations": list(priority_integrations or [])[:6],
        "relevance_floor": None,
    })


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
