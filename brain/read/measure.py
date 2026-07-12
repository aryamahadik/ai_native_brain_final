"""Measure-then-write (Phase 2, pass 2): after R8 names a trigger, derive the incident
windows FROM the reasoner's own trigger record and measure exactly what the verdict needs
— per-window counts, per-version and per-event breakdowns — as receipt-carrying M-lines.

Deterministic (pure tool composition, no LLM). Every line carries its filter recipe via
evidence_tools receipts; integrations are the SURVIVORS' integrations (scope-true for all
18 tools, none hardcoded). Edge cases: no trigger found → recall window, labeled; no
timestamp on trigger → skipped with a note; empty scope → honest empty result.
"""
from datetime import timedelta

from . import evidence_tools as et
from .. import config


def _trigger_ts(kg, r8, pack):
    """Timestamp of the record R8 cited as trigger (ledger ref → pack fact → kg ts)."""
    refs = []
    led = (r8 or {}).get("ledger") or {}
    for key in ("trigger", "trigger_ref", "trigger_refs"):
        v = led.get(key)
        if isinstance(v, str):
            refs.append(v)
        elif isinstance(v, list):
            refs += [x for x in v if isinstance(x, str)]
    ref_to_id = (pack or {}).get("ref_to_id") or {}
    for ref in refs:
        nid = ref_to_id.get(ref.strip().upper())
        if nid:
            ts = kg.signal_timestamp(nid) if hasattr(kg, "signal_timestamp") else None
            if ts:
                return ts, ref.strip().upper()
    return None, None


def run(kg, r8, pack, survivors, recall_window=None, event_scan=None):
    """→ {lines: [str], receipts: [dict], window: {...}} — appended to the evidence pack."""
    # ``measured`` is deliberately distinct from ``lines``. A line can be an honest
    # M0 skip/explanation; it must never be presented as "1 measured count" or fed to
    # synthesis as quantitative evidence.
    out = {"lines": [], "receipts": [], "window": None, "measured": False,
           "skip_reason": None}
    contract = (event_scan or {}).get("evidence_contract") or {}
    sources = [s for s in (contract.get("metric_sources") or [])
               if isinstance(s, dict) and s.get("integration")]
    # Measurements are quantitative claims. Narrative/engineering survivor records may
    # explain a suspected mechanism, but must never be counted as behavioral outcomes.
    if not contract.get("eligible_for_business_metrics") or not sources:
        out["lines"].append(
            "M0: no product/transaction telemetry passed the evidence contract — "
            "no impact metric was measured.")
        out["skip_reason"] = "no_eligible_business_telemetry"
        return out

    ts, trig_ref = _trigger_ts(kg, r8, pack)
    if ts is None:
        # R8's ledger carries no machine-readable trigger ref → derive the incident window
        # from the SURVIVORS' own timestamps (the jury's grounded set): densest span start
        # acts as the trigger moment. Deterministic, available pre-synthesis.
        stamps = sorted(t for t in (kg.signal_timestamp(s.get("id")) for s in (survivors or []))
                        if t is not None)
        if len(stamps) >= 3:
            k = max(1, int(len(stamps) * 0.8))
            best = min(range(len(stamps) - k + 1), key=lambda i: stamps[i + k - 1] - stamps[i])
            ts, trig_ref = stamps[best], f"survivor cluster ({len(stamps)} stamped survivors)"
    pad_h = float(getattr(config, "MEASURE_WINDOW_PAD_H", 24.0))
    span_d = float(getattr(config, "MEASURE_WINDOW_SPAN_D", 14.0))
    if ts:
        lo, hi = ts - timedelta(hours=pad_h), ts + timedelta(days=span_d)
        pre_lo = ts - timedelta(days=span_d)
        out["window"] = {"source": f"trigger {trig_ref}", "trigger_ts": ts.isoformat(),
                         "after": [lo.isoformat(), hi.isoformat()],
                         "before": [pre_lo.isoformat(), ts.isoformat()]}
    elif recall_window and recall_window[0] is not None:
        lo, hi = recall_window
        pre_lo = None
        out["window"] = {"source": "recall window (no trigger timestamp found)",
                         "after": [str(lo), str(hi)]}
    else:
        lo = hi = pre_lo = None
        out["window"] = {"source": "none — corpus-wide (no trigger, no recall window)"}

    n = 1
    for source in sources[: int(getattr(config, "MEASURE_MAX_INTEGRATIONS", 6))]:
        integ = source["integration"]
        base = {"integrations": [integ],
                **({"streams": source["streams"]} if source.get("streams") else {}),
                **({"ids": source["ids"]} if source.get("ids") else {})}
        try:
            total = et.count(base)
            out["receipts"].append(total)
            line = f"M{n}: {integ} records in corpus = {total['value']}"
            if lo is not None:
                after = et.count({**base, "time_from": lo.isoformat(), "time_to": hi.isoformat()})
                out["receipts"].append(after)
                line += f"; in incident window = {after['value']}"
                if pre_lo is not None:
                    before = et.count({**base, "time_from": pre_lo.isoformat(), "time_to": lo.isoformat()})
                    out["receipts"].append(before)
                    line += f"; in the equal window BEFORE the trigger = {before['value']}"
            out["lines"].append(line + ".")
            n += 1
            # grounded outcome split — classify this integration's event types into
            # success/failure (same semantics the lookup route uses) so the reasoner gets a
            # measured "X succeeded / Y failed" fact, not a guess from event labels.
            try:
                oc = et.classify_events({**base, **({"time_from": lo.isoformat(), "time_to": hi.isoformat()}
                                                    if lo is not None else {})}, intent="both")
                if oc.get("success_count") or oc.get("failure_count"):
                    out["receipts"].append(oc)
                    succ = ", ".join(f"{x['value']}({x['count']})" for x in oc["buckets"]["success"][:4]) or "none"
                    fail = ", ".join(f"{x['value']}({x['count']})" for x in oc["buckets"]["failure"][:4]) or "none"
                    out["lines"].append(f"M{n}: {integ} outcomes — {oc.get('success_count',0)} successful "
                                        f"[{succ}], {oc.get('failure_count',0)} failed [{fail}] "
                                        f"(classified from event types, not labeled in data).")
                    n += 1
            except Exception:
                pass
            for dim in ("event_name", "version"):
                bd = et.breakdown({**base, **({"time_from": lo.isoformat(), "time_to": hi.isoformat()}
                                              if lo is not None else {})}, by=dim, top_n=6)
                if bd.get("rows"):
                    out["receipts"].append(bd)
                    pretty = ", ".join(f"{k}={v}" for k, v in bd["rows"])
                    extra = f" (+{bd['other_values']} other values, {bd['other_count']} records)" if bd.get("other_values") else ""
                    out["lines"].append(f"M{n}: {integ} by {dim} in window: {pretty}{extra}"
                                        f" [scanned {bd['rows_scanned']}{', CAPPED' if bd.get('capped') else ''}].")
                    n += 1
        except Exception as e:
            out["lines"].append(f"M{n}: {integ} NOT measured ({str(e)[:80]}).")
            n += 1
    out["measured"] = bool(out["receipts"])
    if not out["measured"]:
        out["skip_reason"] = "no_quantitative_receipts"
    return out
