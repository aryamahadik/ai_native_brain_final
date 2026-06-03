"""R5.5 — EVENT SCAN: telemetry quantification (the "how many users / success vs
failure" evidence the topic-scoped pipeline can't see).

WHY THIS EXISTS. Structured behavioral & payment telemetry — Amplitude / Mixpanel /
PostHog events, Stripe charges + events, Sentry / Datadog events — is the GROUND TRUTH
for impact: WHO did a thing, HOW MANY of them, and whether it SUCCEEDED or FAILED. But
by design (CLAUDE.md §4) this telemetry is kept OUT of topic membership — a templated
field-dump embeds as noise — so PPR recall + the topic-scoped Node-Jury never surface
it. The result: a great causal story with NO numbers behind it ("checkouts are
dropping" but not "47 distinct users hit PromoValidationError on v2.2.1V, 0 on v2.2.0").

WHAT THIS DOES. Pure read. Scans the telemetry streams directly, selects the events
RELEVANT to the query by MEANING (EmbeddingGemma cosine over the same shared space,
reproducible), and derives — from REAL field values, nothing invented — a grounded
breakdown:
  • total relevant events + distinct actors (user_id / distinct_id / customer)
  • SUCCESS vs FAILURE vs neutral counts (from status / error / failure fields)
  • a per-event-name table, a per-version table (the v2.2.0 → v2.2.1V comparison the
    user wants), and the top affected actor IDs.

Every number is a count of real rows; every row keeps its signal_id provenance. This is
query-time evidence (P2 — derived, never stored), fed to the reasoner as numbered facts
(E1..En) it may cite, and surfaced to the UI as a table. It does NOT write the KG or
enter topics.
"""
import re

from .. import config

# ── field knowledge (separator-insensitive canonical keys; same convention as graph.py).
# We KNOW the field names across the 18 integrations (studied), we read the real VALUES.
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


def _canon(k):
    return "".join(ch for ch in str(k).lower() if ch.isalnum())


def _flatten(obj, out, depth=0, max_depth=3):
    """Collect {canon_key: scalar} from a nested dict (shallow keys win — top-level
    fields are the record's own, nested are its properties)."""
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
    """First present, non-empty value among canonicalized `keys`."""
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
    """Return 'failure' | 'success' | 'neutral' from real fields (no guessing beyond
    well-known success/failure vocab)."""
    # explicit error/failure field present and truthy → failure (strongest signal)
    for k in _ERROR_KEYS:
        if _canon(k) in flat and _is_truthy_error(flat[_canon(k)]):
            return "failure"
    # boolean paid/captured/succeeded style flags
    if flat.get("paid") is False or flat.get("captured") is False:
        return "failure"
    if flat.get("paid") is True or flat.get("captured") is True:
        # only call it success if not already flagged failed by status below
        pass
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
    """Signal ids whose stream is a telemetry stream we quantify."""
    streams = {s.strip().lower() for s in config.READ_EVENT_STREAMS}
    out = []
    for sid, s in kg.signals.items():
        if (s.get("stream") or "").strip().lower() in streams:
            out.append(sid)
    return out


def _record(kg, sid):
    """Derive the grounded per-event view from one telemetry signal."""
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
    rows = sorted(counter.items(), key=lambda x: -x[1])
    if top:
        rows = rows[:top]
    return [{"key": k, "count": v, "pct": round(100.0 * v / total, 1) if total else 0.0}
            for k, v in rows]


def scan(kg, query_emb, focus_terms=None):
    """Scan telemetry relevant to the query and return a grounded breakdown, or None
    if there isn't enough relevant telemetry to be worth surfacing.

    Relevance is EmbeddingGemma cosine(query, event-signal) ≥ floor — the same shared
    space the rest of the read path uses, so it's reproducible and meaning-based, not a
    keyword guess. `focus_terms` (anchor labels / topic keywords) can refine the query
    vector but are optional."""
    if not config.READ_EVENT_SCAN or query_emb is None:
        return None
    event_ids = set(_event_signal_ids(kg))
    if len(event_ids) < config.READ_EVENT_MIN_RELEVANT:
        return None

    # rank ALL telemetry signals by cosine to the query; keep those above the floor.
    ranked = kg.topk_signals(query_emb, k=config.READ_EVENT_MAX_SCAN, restrict=event_ids)
    floor = config.READ_EVENT_RELEVANCE_COSINE
    relevant = [(sid, c) for sid, c in ranked if c >= floor]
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

    # per-version outcome split (the v2.2.0 → v2.2.1V comparison)
    ver_split = defaultdict(lambda: Counter())
    for r in recs:
        if r["version"]:
            ver_split[r["version"]][r["outcome"]] += 1
    version_breakdown = []
    for ver, cnt in sorted(ver_split.items(), key=lambda x: -sum(x[1].values())):
        tot = sum(cnt.values())
        version_breakdown.append({
            "version": ver, "total": tot,
            "failure": cnt.get("failure", 0), "success": cnt.get("success", 0),
            "neutral": cnt.get("neutral", 0),
            "failure_pct": round(100.0 * cnt.get("failure", 0) / tot, 1) if tot else 0.0,
        })

    # top affected actors = distinct ids that appear in a FAILURE event, ranked by how
    # many failing events they had (the "these N users hit it" evidence).
    fail_actor_counts = Counter(r["actor"] for r in recs
                                if r["actor"] and r["outcome"] == "failure")
    top_actors = [{"actor": a, "failures": c}
                  for a, c in fail_actor_counts.most_common(config.READ_EVENT_TOP_ACTORS)]

    # most common error messages (real strings)
    errors = Counter(r["error"] for r in recs if r["error"])

    # a few representative failing events (with provenance) for citing — prefer the
    # user-facing ones (real actor + version + error) over null-actor infra logs.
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
    }


def evidence_lines(scan_result):
    """Render the scan into compact numbered facts (E1..En) for the reasoner/synthesis.
    Every line is a count of real telemetry rows — grounded, citable as `EVENTS`."""
    if not scan_result:
        return []
    s = scan_result
    lines = []
    lines.append(f"{s['total_events']} relevant telemetry events from "
                 f"{s['distinct_actors']} distinct users/customers — "
                 f"{s['failure_events']} failures, {s['success_events']} successes, "
                 f"{s['neutral_events']} neutral.")
    if s["failure_actor_count"]:
        lines.append(f"{s['failure_actor_count']} distinct users/customers experienced a "
                     f"FAILED event.")
    for v in s["version_breakdown"][:4]:
        lines.append(f"version {v['version']}: {v['total']} events, {v['failure']} failed "
                     f"({v['failure_pct']}%), {v['success']} succeeded.")
    for e in s["top_errors"][:3]:
        lines.append(f"error \"{e['message']}\" seen {e['count']}×.")
    for row in s["by_event_name"][:4]:
        lines.append(f"event \"{row['key']}\": {row['count']} ({row['pct']}%).")
    return lines


if __name__ == "__main__":
    from . import graph
    from .. import embedder
    kg = graph.load()
    qv = embedder.embed(["why are checkouts dropping? promo code checkout failures"])[0]
    res = scan(kg, qv)
    if not res:
        print("no relevant telemetry")
    else:
        import json
        print(json.dumps(res, indent=2, default=str))
        print("\nEVIDENCE LINES:")
        for ln in evidence_lines(res):
            print("  •", ln)
