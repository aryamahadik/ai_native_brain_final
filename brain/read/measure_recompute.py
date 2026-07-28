"""Measure snapshot recompute — re-run a LOCKED tracking metric's recipe over a window to
produce ONE growth reading. Runs in a workspace-scoped subprocess (BRAIN_DB set by the server,
exactly like investigate_all) so it reads the right workspace's signal_clean.

Pure evidence_tools SQL — NO LLM, NO embedder. Deterministic + byte-faithful to the baseline
method: breakdown by the stored canonical dim, sum the stored event values. The metric's
per-side `recipe` ({integration, dim, values, method}) is the contract written at derivation
time (brain/read/metric.py); this replays it over a fresh window.

Usage:  echo '{"metric": <locked metric def>, "window": ["isoLo","isoHi"]}' | python3 -m brain.read.measure_recompute
  window is optional → defaults to the metric's own baseline ('after') window (a faithful
  reproduction; an automated hourly reading passes a CURRENT window instead).
Prints ONE json line: {ok, value, numerator, denominator, window, computed_at} | {ok:false, error}.
"""
import json
import sys
import time

from . import evidence_tools as et
from .. import config


# ── DATA WATERMARK ───────────────────────────────────────────────────────────
# The single most-repeated rule across five independent research lanes: ANCHOR THE WINDOW TO THE
# DATA, NEVER TO wall-clock now(). A reading that ends at now() over a corpus whose newest event is
# ten days old measures the empty tail — measured on this graph, a [now-14d, now] window caught 1 of
# 400 posthog rows, and a rate computed from that single event published a 27.9-POINT REGRESSION.
# The watermark is the newest event time actually present in the metric's own scope; every current
# reading ends there. (Streaming systems call this a completeness watermark; dbt calls the refusal
# side of it a freshness gate.)
_WATERMARK_CACHE = {}


def _knob(name, default):
    import os as _os
    try:
        return type(default)(_os.environ.get(name) or default)
    except Exception:                                                     # noqa: BLE001
        return default


def data_watermark(recipe):
    """Where this metric's data actually ENDS. Returns {watermark, oldest, days, buckets, capped,
    no_timestamp} or None.

    Scoped exactly like the count itself (integration + streams) so the anchor belongs to the same
    population the metric measures — a graph-wide max would let a chatty unrelated integration drag
    another metric's window past its own data. Day resolution is deliberate: it is the resolution
    the comparison windows use, and it makes the value stable across readings taken minutes apart.
    """
    integ = recipe.get("integration")
    if not integ:
        return None
    streams = tuple(str(s) for s in (recipe.get("streams") or []))
    key = (integ, streams)
    if key in _WATERMARK_CACHE:
        return _WATERMARK_CACHE[key]
    flt = {"integrations": [integ]}
    if streams:
        flt["streams"] = list(streams)
    out = None
    try:
        # NO time filter — we are asking where the data ends, so windowing it would beg the question.
        dens = et.timeline_density(flt, bucket="day")
        buckets = [b for b in (dens.get("rows") or []) if b and b[0]]
        if buckets:
            out = {"watermark": buckets[-1][0], "oldest": buckets[0][0],
                   "days": len(buckets), "buckets": buckets[-40:],
                   "capped": bool(dens.get("capped")),
                   "no_timestamp": int(dens.get("skipped_no_timestamp") or 0),
                   "rows_scanned": int(dens.get("rows_scanned") or 0)}
    except Exception:                                                     # noqa: BLE001
        out = None
    _WATERMARK_CACHE[key] = out
    return out


def resolve_window(recipe, spec):
    """Turn a window INTENT into real bounds against the data, and say why.

    `spec` = {mode, span_days, max_age_days, floor}. The rules, each from a practice that several
    research lanes named independently:
      · the window ENDS at the data watermark, never at now()
      · it starts at watermark - span_days, so it is a full-length window of real data
      · it can never reach further back than max_age_days (the owner's "don't pull in 1-2 year old
        data") nor before `floor` (the lock time — evidence from before the fix is not evidence
        about the fix)
      · if the newest data is older than stale_days, the corpus itself is stale and the honest
        answer is to refuse rather than to measure the empty tail
    Returns {window, watermark, stale, age_days, reason} — `window` None means do not compute.
    """
    from datetime import datetime, timedelta, timezone
    wm = data_watermark(recipe)
    if not wm or not wm.get("watermark"):
        return {"window": None, "watermark": None, "stale": False,
                "reason": "no dated records in this metric's scope"}
    try:
        hi = datetime.strptime(wm["watermark"], "%Y-%m-%d").replace(tzinfo=timezone.utc) + timedelta(days=1)
    except Exception:                                                     # noqa: BLE001
        return {"window": None, "watermark": wm.get("watermark"), "stale": False,
                "reason": "unparsable watermark"}
    now = datetime.now(timezone.utc)
    age_days = max(0, (now - hi).days)
    stale_days = int(spec.get("stale_days") or _knob("MEASURE_STALE_DAYS", 45))
    span = float(spec.get("span_days") or _knob("MEASURE_WINDOW_SPAN_D", 14))
    max_age = float(spec.get("max_age_days") or _knob("MEASURE_MAX_AGE_D", 120))
    lo = hi - timedelta(days=span)
    # HARD FLOORS — these are what stop an old corpus being read as current.
    floor_age = now - timedelta(days=max_age)
    if lo < floor_age:
        lo = floor_age
    fl = spec.get("floor")
    if fl:
        try:
            f = datetime.fromisoformat(str(fl).replace("Z", "+00:00"))
            if f.tzinfo is None:
                f = f.replace(tzinfo=timezone.utc)
            if f > lo:
                lo = f
        except Exception:                                                 # noqa: BLE001
            pass
    if lo >= hi:                       # the floors ate the whole window
        return {"window": None, "watermark": wm["watermark"], "stale": True, "age_days": age_days,
                "reason": (f"the newest record in scope is {age_days} days old, which is outside "
                           f"the {int(max_age)}-day measurement horizon")}
    if age_days > stale_days:
        return {"window": None, "watermark": wm["watermark"], "stale": True, "age_days": age_days,
                "reason": (f"this data stopped {age_days} days ago (nothing newer than "
                           f"{wm['watermark']}), so there is nothing current to measure — "
                           f"sync this integration and read again")}
    return {"window": [lo.isoformat(), hi.isoformat()], "watermark": wm["watermark"],
            "stale": False, "age_days": age_days, "oldest": wm.get("oldest"),
            "reason": f"window anchored to the newest data ({wm['watermark']}), span {int(span)}d"}


def _count_recipe(recipe, window):
    integ = recipe.get("integration")
    dim = recipe.get("dim")
    values = [str(v) for v in (recipe.get("values") or [])]
    if not (integ and values):
        return None
    flt = {"integrations": [integ]}
    # STREAM SCOPE. The menu the baseline was counted from is scoped per (integration, streams) —
    # _scope_and_menu carries `streams` precisely so a metric is not computed over "every record the
    # connector ever wrote". Replaying integration-wide would count a different population than the
    # baseline, making every delta_from_baseline a scope artefact rather than a real movement.
    if recipe.get("streams"):
        flt["streams"] = [str(s) for s in recipe["streams"]]
    if window and window[0] and window[1]:
        flt["time_from"], flt["time_to"] = window[0], window[1]

    # RECORD-VOLUME metrics (metric.py::_volume_fallback_metric) count ROWS, not event values, so they
    # must replay through evidence_tools.count. Sending them through classify_events below would count
    # a completely different population — and before this branch existed they failed the
    # `integ and values` guard outright, so a locked volume metric could never take a single reading.
    if (recipe.get("method") or "") == "count":
        cflt = {**flt, "integrations": [str(x) for x in (recipe.get("integrations") or [integ]) if x]}
        if recipe.get("text"):
            cflt["text"] = recipe["text"]
        try:
            c = et.count(cflt) or {}
        except Exception as e:                                   # noqa: BLE001
            print("[measure_recompute] volume count failed:", str(e)[:120])
            return None
        n = c.get("value")                                        # count() returns it under "value"
        if not isinstance(n, int):
            return None
        return {"count": n, "dim": "record", "integration": integ, "values": values,
                "capped": bool((c.get("recipe") or {}).get("capped")),
                "matched": {(values[0] if values else "record"): n}}
    # FAITHFUL to the derivation (brain/read/metric.py::_count_from_menu): classify_events resolves the
    # REAL field key + counts each value; we sum the stored values. A plain breakdown-by-canonical-dim
    # MISSES the real nested field key (§0h/§0af) — for a status-dim metric (stripe succeeded/failed) it
    # undercounts, so the first reading would show a spurious delta vs the baseline. classify == baseline.
    try:
        oc = et.classify_events(flt, intent="both")
        by_value = {}
        for grp in ("success", "failure", "neutral"):
            for x in ((oc.get("buckets") or {}).get(grp) or []):
                if x.get("value") is not None:
                    by_value[str(x["value"])] = int(x.get("count") or 0)
        if any(v in by_value for v in values):
            total = sum(by_value.get(v, 0) for v in values)
            return {"count": total, "dim": dim, "integration": integ, "values": values,
                    "capped": bool(oc.get("scan_capped") or oc.get("truncated")),
                    "matched": {v: by_value.get(v, 0) for v in values}}
        # VOCABULARY MISMATCH — the scope has records, but NOT ONE of the metric's event values
        # appears among them. MEASURED on the real locked metric: it counts "Purchase" and
        # "Add to Cart", while this graph's mixpanel events are "Checkout Completed",
        # "Band Added to Cart", "Sync Completed" — the graph was rebuilt from a different dataset
        # after the metric was locked. Summing to 0 here is arithmetically right and completely
        # misleading: it renders as "your conversion collapsed to zero" when the truth is "this
        # metric is measuring something this graph no longer contains". Carry the mismatch so the
        # caller can say which it is, and show what IS there.
        if by_value:
            return {"count": 0, "dim": dim, "integration": integ, "values": values,
                    "capped": bool(oc.get("scan_capped") or oc.get("truncated")),
                    "matched": {v: 0 for v in values}, "rows_scanned": None,
                    "vocabulary_mismatch": True,
                    "available_values": sorted(by_value, key=lambda k: -by_value[k])[:12]}
    except Exception as e:
        print("[measure_recompute] classify failed, falling back to breakdown:", str(e)[:120])
    # fallback: breakdown by the stored canonical dim (legacy path)
    if not dim:
        return None
    bd = et.breakdown(flt, by=dim, top_n=int(getattr(config, "EVIDENCE_CLASSIFY_TOP", 500)))
    counts = {str(k): int(v) for k, v in (bd.get("rows") or [])}
    total = sum(counts.get(v, 0) for v in values)
    return {"count": total, "dim": dim, "integration": integ, "values": values,
            "capped": bool(bd.get("capped")), "rows_scanned": bd.get("rows_scanned"),
            "matched": {v: counts.get(v, 0) for v in values}}


def _empty_scope_error(recipe, side, sides):
    """An EMPTY SCOPE is not a reading of zero — it is the absence of anything to read.

    MEASURED (2026-07-26) on a real locked metric: the baseline froze at 7/8 = 87.5% from real
    mixpanel counts, and every later reading came back 0/0 -> value None. Cause: the initiative
    lives in a workspace whose KG holds 0 signals, while the metric was derived against a KG that
    held 12,956. `rows_scanned == 0` says the WHERE matched NO ROWS AT ALL — a different fact from
    "rows exist and none of them were a Purchase", which IS a legitimate reading of zero.

    Silently returning `value: null` for the first case is what made "Take a reading" look broken:
    the button worked (3s, ok), it just had nothing to count and never said so. Distinguishing the
    two is the whole fix — a real zero is recorded, an empty scope is reported.
    """
    integ = recipe.get("integration")
    streams = recipe.get("streams")
    where = f"{integ}" + (f"/{','.join(str(s) for s in streams)}" if streams else "")
    return {
        "ok": False, "empty_scope": True, "side": side,
        "integration": integ, "streams": streams,
        "error": (f"no records at all for {where} in this workspace's knowledge graph "
                  f"({sides}), so there is nothing to measure. The metric was locked against a "
                  f"knowledge graph that had this data. Run the AI Brain in THIS workspace so its "
                  f"graph carries {integ} records, then take a reading again."),
    }


def _vocabulary_error(metric, num, den):
    """The scope has records but the metric's event names are not among them.

    Distinct from an empty scope, and it must NOT be reported as a reading of zero: a rate that
    silently drops from a locked 87.5% baseline to 0% reads as a catastrophic regression, when the
    real story is that the graph was rebuilt from different data and this metric now measures
    something that is not in it. Naming the values that ARE present is what makes the message
    actionable — the reader can see immediately that "Purchase" became "Checkout Completed".
    """
    integ = num.get("integration") or den.get("integration")
    want = sorted(set((num.get("values") or []) + (den.get("values") or [])))
    have = (num.get("available_values") or den.get("available_values") or [])[:8]
    return {
        "ok": False, "vocabulary_mismatch": True, "integration": integ,
        "wanted_values": want, "available_values": have,
        "error": (f"this metric counts {', '.join(repr(w) for w in want)} in {integ}, but none of "
                  f"those appear in the knowledge graph any more. What {integ} actually records "
                  f"now: {', '.join(repr(h) for h in have)}. The graph was rebuilt from different "
                  f"data after this metric was locked, so it is measuring something that is no "
                  f"longer there — unlock and re-derive the metric rather than reading it as 0."),
    }


def recompute(metric, window=None, window_spec=None):
    typ = metric.get("type")
    num_r = (metric.get("numerator") or {}).get("recipe") or {}
    # A window SPEC is an intent ("the last N days of real data"), resolved HERE because this is the
    # only process that can see where the data actually ends. Sending absolute bounds computed from
    # the server's wall clock is what produced a window past the end of the corpus.
    resolved = None
    if window_spec:
        resolved = resolve_window(num_r, window_spec)
        if not resolved.get("window"):
            return {"ok": False, "stale_data": True, "watermark": resolved.get("watermark"),
                    "age_days": resolved.get("age_days"), "error": resolved.get("reason")}
        window = resolved["window"]
    num = _count_recipe(num_r, window)
    if not num:
        return {"ok": False, "error": "numerator recipe missing"}
    out = {"ok": True, "type": typ, "numerator": num, "window": window,
           "computed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    if resolved:
        out["watermark"] = resolved.get("watermark")
        out["window_age_days"] = resolved.get("age_days")
        out["window_reason"] = resolved.get("reason")
    if typ == "count" or not metric.get("denominator"):
        out["denominator"] = None
        out["value"] = num["count"]
        # A count metric over a scope that matched no rows at all is an empty scope, not a zero.
        if num.get("rows_scanned") == 0:
            return _empty_scope_error(num_r, "numerator", "0 rows scanned")
        return out
    den_r = (metric.get("denominator") or {}).get("recipe") or {}
    den = _count_recipe(den_r, window)
    if not den:
        return {"ok": False, "error": "denominator recipe missing"}
    out["denominator"] = den
    # The DENOMINATOR is what decides whether a rate is measurable at all: an empty denominator
    # scope means the population being measured is not present in this graph.
    if den.get("rows_scanned") == 0 and num.get("rows_scanned") == 0:
        return _empty_scope_error(den_r, "denominator", "0 rows scanned on both sides")
    if num.get("vocabulary_mismatch") and den.get("vocabulary_mismatch"):
        return _vocabulary_error(metric, num, den)
    out["value"] = round(num["count"] / den["count"], 4) if den["count"] else None
    return out


def _internal_only(metric):
    """A metric whose numerator recipe is external (scrape/web) is NOT recomputable here — this
    subprocess only sees signal_clean via BRAIN_DB. Guard so a misrouted external recipe fails
    loudly instead of counting garbage over signal_clean."""
    src = ((metric.get("numerator") or {}).get("recipe") or {}).get("source")
    return not (src and src not in ("signal_clean", None))


def main():
    try:
        req = json.loads(sys.stdin.read() or "{}")
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"bad input: {e}"}))
        return
    # ── BATCH: recompute every internal slot of a locked set in ONE process (one BRAIN_DB resolve,
    # one arcade warm-up). External slots are recomputed in-process by the server, not here. ──
    if isinstance(req.get("metrics"), list):
        out = []
        for item in req["metrics"]:
            m = item.get("metric") or {}
            if not _internal_only(m):
                out.append({"id": item.get("id"), "ok": False,
                            "error": "non-internal recipe not recomputable here"})
                continue
            try:
                r = recompute(m, item.get("window") or ((m.get("window") or {}).get("after")),
                              window_spec=item.get("window_spec"))
            except Exception as e:
                r = {"ok": False, "error": str(e)[:200]}
            r["id"] = item.get("id")
            out.append(r)
        print(json.dumps({"ok": True, "results": out}, default=str))
        return
    # ── SINGLE (verbatim legacy path — the reading endpoint's original contract) ──
    metric = req.get("metric") or {}
    window = req.get("window") or ((metric.get("window") or {}).get("after"))
    try:
        res = recompute(metric, window)
    except Exception as e:
        res = {"ok": False, "error": str(e)[:200]}
    print(json.dumps(res, default=str))


if __name__ == "__main__":
    main()
