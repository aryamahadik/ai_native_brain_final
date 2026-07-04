"""initiatives.launches — the DELIVERY → Launches view.

Aggregate EVERY initiative's Measure North-Star metric into a single post-ship-outcomes
payload. The source of truth is the initiative's own `tracking_metric` (derived + computed at
investigation time by brain/read/metric.py) and, once the PM locks it, its `measure` block
(frozen metric + immutable baseline + a growth series of readings). This module is PURE, read-only
shaping over the initiative list — no DB, no LLM, no network — so it is trivially testable and is
the ONE place the outcome-graph math lives (mirrors the old frontend measureGraph.js, now grounded
server-side).

Two tiers, both real:
  • TRACKED  — the metric is locked. It carries a baseline and (0+) readings → a green/red
               outcome graph. Drives the header counts + the By owner/impact/product breakdowns
               (exactly like the app-2 Launches design).
  • CANDIDATE — the metric was derived but not yet locked. Surfaced so the page is never empty and
               the PM can one-click "Lock & track" to promote it into the tracked grid.
"""

_IMPACT_LABEL = {"high": "High", "medium": "Medium", "low": "Low"}
_IMPACT_ORDER = {"high": 0, "medium": 1, "low": 2}
# a locked metric whose direction is unset defaults per type (see metric.py)
_LOWER_DEFAULT = {"count"}


def _num(v):
    """A real finite number (not a bool, not None)."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    return None


def _fmt_value(metric_type, value):
    """Human display for a metric value when no stored display exists (fallback)."""
    if value is None:
        return "—"
    if metric_type in ("rate", "percentage") and isinstance(value, (int, float)):
        return f"{round(value * 100, 1)}%"
    if metric_type == "ratio" and isinstance(value, (int, float)):
        return f"{round(value, 3)}"
    if isinstance(value, (int, float)) and abs(value) >= 1000:
        return f"{value:,.0f}"
    return f"{value}"


def _window_label(window):
    a = (window or {}).get("after") if isinstance(window, dict) else None
    if isinstance(a, list) and len(a) == 2 and a[0] and a[1]:
        return f"{str(a[0])[:10]} → {str(a[1])[:10]}"
    return ""


def _delta(base, current, metric_type, direction):
    """(delta_display, delta_pct, good) for a series with a real baseline + current.

    good = did the metric move the direction we WANT? Rate/percentage → shown in percentage-points
    (the honest unit for a rate); count/ratio → relative %; a base of 0 → absolute change."""
    if base is None or current is None:
        return "", None, None
    lower_better = direction == "lower_better"
    good = (current < base) if lower_better else (current > base)
    diff = current - base
    sign = "+" if diff >= 0 else "−"
    if metric_type in ("rate", "percentage"):
        pp = round(diff * 100, 1)
        pct = round((diff / base) * 100, 1) if base else None
        return f"{'+' if pp >= 0 else '−'}{abs(pp)}pp", pct, good
    if base:
        pct = round((diff / base) * 100, 1)
        return f"{'+' if pct >= 0 else '−'}{abs(pct)}%", pct, good
    # base == 0 (e.g. recovered revenue $0 → $X) — a relative % is undefined; show the absolute move
    return f"{sign}{_fmt_value(metric_type, abs(diff))}", None, good


def _owner(init):
    o = init.get("owner") if isinstance(init.get("owner"), dict) else {}
    return {
        "id": o.get("id") or o.get("name") or "",
        "name": o.get("name") or "",
        "avatar": o.get("avatar") or "",
        "initials": o.get("initials") or "",
    }


def _shape_metric(init):
    """Turn ONE initiative into a launch-metric object (or None if it has no derivable metric).

    Prefers the LOCKED measure (frozen metric + baseline + snapshot series); falls back to the
    unlocked candidate `tracking_metric`."""
    measure = init.get("measure") if isinstance(init.get("measure"), dict) else {}
    tm = init.get("tracking_metric") if isinstance(init.get("tracking_metric"), dict) else {}
    locked = bool(measure.get("locked"))
    metric = measure.get("metric") if locked and isinstance(measure.get("metric"), dict) else tm
    if not metric or not metric.get("metric_name"):
        return None
    # a metric needs a value to plot — a rate/ratio needs a numeric value; a count metric's value
    # is its count (0 is legitimate). Reject a metric with nothing computed.
    mtype = metric.get("type") or "rate"
    direction = metric.get("direction") or ("lower_better" if mtype in _LOWER_DEFAULT else "higher_better")

    owner = _owner(init)
    base_common = {
        "initiative_id": init.get("id"),
        "human_id": init.get("human_id") or "",
        "initiative_name": init.get("name") or "",
        "product_name": init.get("product_name") or "",
        "impact": (init.get("impact") or "medium"),
        "owner": owner,
        "label": metric.get("metric_name"),
        "metric_type": mtype,
        "direction": direction,
        "definition": metric.get("definition") or "",
        "formula": metric.get("formula") or "",
        "window_label": _window_label(metric.get("window")),
        "suitability": (metric.get("suitability") or {}).get("level") or "",
        "derivation_reasoning": metric.get("derivation_reasoning") or "",
        "derived_at": metric.get("derived_at") or "",
    }

    if not locked:
        # CANDIDATE — derived but not tracked yet. One point, neutral, promotable.
        val = _num(metric.get("value"))
        disp = metric.get("value_display") or _fmt_value(mtype, val)
        series = [val] if val is not None else []
        return {
            **base_common,
            "tracked": False,
            "status": "candidate",
            "series": series,
            "points": ([{"label": "derived", "value": val, "display": disp}] if val is not None else []),
            "baseline": disp,
            "current": disp,
            "delta": "candidate",
            "delta_pct": None,
            "good": None,
            "reading_count": 0,
            "shipped_at": "",
            "can_lock": val is not None or mtype == "count",
            "can_read": False,
        }

    # TRACKED — locked measure with a baseline + a growth series.
    baseline = measure.get("baseline") if isinstance(measure.get("baseline"), dict) else {}
    snaps = [s for s in (measure.get("snapshots") or []) if isinstance(s, dict)]
    base_val = _num(baseline.get("value"))
    if base_val is None:
        base_val = _num(metric.get("value"))
    base_disp = baseline.get("value_display") or metric.get("value_display") or _fmt_value(mtype, base_val)

    points = []
    if base_val is not None:
        points.append({"label": "baseline", "value": base_val,
                       "display": base_disp, "at": baseline.get("locked_at") or ""})
    for s in snaps:
        v = _num(s.get("value"))
        if v is None:
            continue
        points.append({"label": "reading", "value": v,
                       "display": s.get("value_display") or _fmt_value(mtype, v), "at": s.get("at") or ""})
    # relabel the ends the way the spark reads them
    for i, p in enumerate(points):
        p["label"] = "baseline" if i == 0 else ("latest" if i == len(points) - 1 else f"reading {i + 1}")

    series = [p["value"] for p in points]
    reading_count = len(snaps)
    status = measure.get("status") or "tracking"

    if len(series) >= 2:
        cur_val = series[-1]
        cur_disp = points[-1]["display"]
        delta_disp, delta_pct, good = _delta(base_val, cur_val, mtype, direction)
        return {
            **base_common,
            "tracked": True,
            "status": status,
            "series": series,
            "points": points,
            "baseline": base_disp,
            "current": cur_disp,
            "delta": delta_disp,
            "delta_pct": delta_pct,
            "good": good,
            "reading_count": reading_count,
            "shipped_at": measure.get("locked_at") or "",
            "can_lock": False,
            "can_read": True,
        }

    # locked but no reading yet — awaiting the first data point (neutral).
    return {
        **base_common,
        "tracked": True,
        "status": "awaiting",
        "series": series,
        "points": points,
        "baseline": base_disp,
        "current": base_disp,
        "delta": "awaiting",
        "delta_pct": None,
        "good": None,
        "reading_count": 0,
        "shipped_at": measure.get("locked_at") or "",
        "can_lock": False,
        "can_read": True,
    }


def _live_owner_avatars(rows):
    """Map each distinct owner id → the user's CURRENT avatar id (from atmos_auth users). The owner is
    stored on the initiative at create and its avatar can be missing (older docs) or STALE (the user changed
    their avatar later), so we resolve the live one at read time — the frontend then renders the user's real
    chosen avatar instead of a name-seed fallback. Fail-open per id (unresolvable → keep whatever was stored).
    Never raises."""
    ids = set()
    for r in rows:
        o = r.get("owner") if isinstance(r, dict) else None
        if isinstance(o, dict) and o.get("id"):
            ids.add(o["id"])
    out = {}
    if not ids:
        return out
    try:
        from auth import store as _auth_store
    except Exception:                                                # noqa: BLE001
        return out
    for uid in ids:
        try:
            u = _auth_store.get_user_by_id(uid)
            if u and u.get("avatar"):
                out[uid] = u["avatar"]
        except Exception:                                            # noqa: BLE001
            continue
    return out


def build_launches(items):
    """Full Launches payload from the initiative list (skips archived).

    Returns { ok, metrics, candidates, counts, by_owner, by_impact, by_product, initiative_count }.
    `metrics` = tracked (locked) outcome graphs; `candidates` = derivable-but-unlocked. Breakdown
    counts are computed over the TRACKED set (the post-ship-outcome semantics)."""
    tracked, candidates = [], []
    for it in (items or []):
        if not isinstance(it, dict) or it.get("archived"):
            continue
        m = _shape_metric(it)
        if not m:
            continue
        (tracked if m["tracked"] else candidates).append(m)

    # Overwrite each owner's avatar with the user's LIVE avatar (the stored one is missing/stale) so every
    # owner surface — the By-owner rail, the filter chips, the cards — shows the real chosen avatar.
    live_avatars = _live_owner_avatars(tracked + candidates)
    if live_avatars:
        for m in (tracked + candidates):
            o = m.get("owner")
            if isinstance(o, dict) and o.get("id") in live_avatars:
                o["avatar"] = live_avatars[o["id"]]

    # stable, meaningful order: regressing first (needs attention), then by |delta|, then name
    def _rank(m):
        good = m.get("good")
        sev = 0 if good is False else (1 if good is None else 2)
        mag = abs(m.get("delta_pct") or 0)
        return (sev, -mag, m.get("label") or "")
    tracked.sort(key=_rank)
    candidates.sort(key=lambda m: m.get("label") or "")

    n_improving = sum(1 for m in tracked if m.get("good") is True)
    n_regressing = sum(1 for m in tracked if m.get("good") is False)
    n_awaiting = sum(1 for m in tracked if m.get("good") is None)

    def _tally(keyfn):
        agg = {}
        for m in tracked:
            k = keyfn(m)
            if k is None or k == "":
                continue
            agg[k] = agg.get(k, 0) + 1
        return agg

    owner_agg = {}
    for m in tracked:
        o = m["owner"]
        k = o["id"]
        if not k:
            continue
        row = owner_agg.setdefault(k, {"key": k, "name": o["name"] or k, "avatar": o["avatar"], "count": 0})
        row["count"] += 1
    by_owner = sorted(owner_agg.values(), key=lambda r: (-r["count"], r["name"]))

    impact_agg = _tally(lambda m: m.get("impact"))
    by_impact = sorted(
        [{"key": k, "label": _IMPACT_LABEL.get(k, k.title()), "count": c} for k, c in impact_agg.items()],
        key=lambda r: _IMPACT_ORDER.get(r["key"], 9),
    )

    prod_agg = _tally(lambda m: m.get("product_name"))
    by_product = sorted(
        [{"name": k, "count": c} for k, c in prod_agg.items()],
        key=lambda r: (-r["count"], r["name"]),
    )

    initiative_count = len({m["initiative_id"] for m in tracked})

    return {
        "ok": True,
        "metrics": tracked,
        "candidates": candidates,
        "counts": {
            "all": len(tracked),
            "improving": n_improving,
            "regressing": n_regressing,
            "awaiting": n_awaiting,
            "candidates": len(candidates),
        },
        "by_owner": by_owner,
        "by_impact": by_impact,
        "by_product": by_product,
        "initiative_count": initiative_count,
    }
