"""R-Metric — Tracking-metric (North-Star) derivation. An ADDITIVE, post-answer SIDECAR.

Runs AFTER investigate_all ships its answer (em.answer_ready). It reads ONLY frozen,
deterministic investigation outputs + the live evidence_tools, and returns ONE grounded
North-Star metric for the diagnosed problem: name, definition, formula, numerator /
denominator events, window, derivation reasoning, AND the value computed at investigation
time — every number carrying its evidence_tools receipt. The value computed here IS the
natural Measure baseline.

HARD GUARANTEES
  • NO existing R0-R11 stage is touched. This is downstream of the final answer and only
    WRITES a new `tracking_metric` key into the result — it never feeds back into any stage.
  • NO hallucination. The LLM may only pick events from a CLOSED MENU of real values that
    FieldIndex/classify_events actually found in signal_clean (the grounding lock). Every
    count comes from evidence_tools' breakdown over the real keys, with a receipt.
  • Determinism (§0l/§0k). The PICK is gpt-oss at temp=0 + fixed seed; the COMPUTE is pure
    tool composition; the whole result is CACHED on (query, KG-signature, root_cause) so the
    SAME investigation yields the SAME metric run-to-run.
  • Best-effort. Any failure → None; the investigation is unaffected.

Phases:  ENUMERATE (closed menu) → PICK (one menu-locked LLM call) → COMPUTE (grounded
counts) → SCORE (deterministic suitability) → ASSEMBLE → CACHE.
"""
import hashlib
import json
import os
import re
import time

from . import evidence_tools as et
from . import llm
from .. import config

_CACHE_DIR = os.path.expanduser(os.environ.get("READ_HYP_CACHE_DIR", "~/.cache/atmos_kg"))

_TYPES = {"rate", "ratio", "percentage", "count"}
_DIRS = {"higher_better", "lower_better"}


# ── cache (same investigation → same metric; mirrors the hyp_*/evtopic_* caches) ──────
def _norm(s):
    return " ".join((s or "").strip().lower().split()).rstrip(".!?,;:")


def _cache_key(query, kg_sig, root_cause):
    # V2 (cross-tenant): fold the active workspace KG db (BRAIN_DB) into the key so two workspaces with a
    # colliding (query, kg_sig, root_cause) never read each other's grounded metric from the shared
    # ~/.cache/atmos_kg dir — mirrors scope.py hyp_* / events.py evtopic_* / chat_lookup chatlk_*.
    _db = os.environ.get("BRAIN_DB", "atmos_kg")
    basis = f"{_db}|{_norm(query)}|{kg_sig}|{_norm(root_cause)}|{getattr(config, 'METRIC_MODEL', '')}"
    return hashlib.sha256(basis.encode()).hexdigest()[:24]


def _cache_get(key, prefix="metric"):
    try:
        p = os.path.join(_CACHE_DIR, f"{prefix}_{key}.json")
        if os.path.exists(p):
            with open(p, encoding="utf-8") as f:
                return json.load(f)
    except Exception:
        return None
    return None


def _cache_put(key, val, prefix="metric"):
    try:
        os.makedirs(_CACHE_DIR, exist_ok=True)
        p = os.path.join(_CACHE_DIR, f"{prefix}_{key}.json")
        tmp = p + f".{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(val, f, default=str)
        os.replace(tmp, p)
    except Exception:
        pass


# ── window → evidence_tools time filters ──────────────────────────────────────────────
def _window_filters(window):
    """The incident ('after') window → evidence_tools time filters, or {} corpus-wide.

    The 'after' window is what measure.py's M-lines already counted over, so the metric is
    apples-to-apples with the investigation's own measured numbers."""
    if not isinstance(window, dict):
        return {}
    after = window.get("after")
    if isinstance(after, list) and len(after) == 2 and after[0] and after[1]:
        return {"time_from": after[0], "time_to": after[1]}
    return {}


# ── ENUMERATE: the closed menu of real, computable events (the anti-hallucination core) ─
def enumerate_menu(integrations, win_filters):
    """{integration → {success_events:[{value,count,dim}], failure_events, neutral_events,
    success_count, failure_count, scan_capped, truncated, recipe}}.

    Every listed value is a real event/status that exists in signal_clean with a non-zero
    count over the window (classify_events = breakdown→classify, real-key resolved). The LLM
    may pick numerator/denominator ONLY from this menu, and the per-value counts ARE the
    grounded numbers the metric is computed from (so we never count a canonical dim name
    that isn't the real field key).

    ``integrations`` accepts legacy strings or strict scope dicts containing
    ``integration``, ``streams`` and/or query-scoped ``ids``. The latter is what the
    investigator uses: a metric must be computed over the actual selected funnel, not
    every record ever written by the same connector."""
    menu = {}
    for source in integrations:
        if isinstance(source, dict):
            integ = source.get("integration")
            base = {"integrations": [integ], **({"streams": source["streams"]}
                                                if source.get("streams") else {}),
                    **({"ids": source["ids"]} if source.get("ids") else {}), **win_filters}
        else:
            integ = source
            base = {"integrations": [integ], **win_filters}
        if not integ:
            continue
        try:
            oc = et.classify_events(base, intent="both")
        except Exception:
            continue
        buckets = oc.get("buckets") or {}

        def _vals(grp):
            return [{"value": x["value"], "count": int(x.get("count") or 0), "dim": x.get("dim")}
                    for x in buckets.get(grp, []) if x.get("value") is not None]

        succ, fail, neut = _vals("success"), _vals("failure"), _vals("neutral")
        if not (succ or fail or neut):
            continue
        menu[integ] = {
            "success_events": succ, "failure_events": fail, "neutral_events": neut,
            "success_count": int(oc.get("success_count") or sum(x["count"] for x in succ)),
            "failure_count": int(oc.get("failure_count") or sum(x["count"] for x in fail)),
            "scan_capped": bool(oc.get("scan_capped")),
            "truncated": bool(oc.get("truncated")),
            # The STREAM scope this entry was counted under. _scope_and_menu carries `streams` per
            # integration precisely so a metric is not computed over every record the connector ever
            # wrote — but it was dropped before reaching the stored recipe, so measure_recompute
            # replayed each reading INTEGRATION-WIDE and every delta-vs-baseline was a scope artefact.
            "scope_streams": (list(source.get("streams") or []) if isinstance(source, dict) else []),
            # Were these counts narrowed by the QUERY-SCOPED id set? If so the baseline they produce is
            # NOT reproducible by measure_recompute (a frozen id set cannot be replayed over a future
            # window), so _compute re-counts the value id-free — see _count_replay.
            "scope_ids_used": bool(isinstance(source, dict) and source.get("ids")),
            "recipe": {"integrations": [integ],
                       **({"streams": list(source["streams"])}
                          if isinstance(source, dict) and source.get("streams") else {}),
                       **win_filters},
        }
    return menu


def _menu_for_prompt(menu):
    lines = []
    for integ, m in menu.items():
        s = ", ".join(f"{x['value']}({x['count']})" for x in m["success_events"][:14]) or "—"
        f = ", ".join(f"{x['value']}({x['count']})" for x in m["failure_events"][:14]) or "—"
        n = ", ".join(f"{x['value']}({x['count']})" for x in m["neutral_events"][:8]) or "—"
        lines.append(f"• {integ}:\n    SUCCESS events: {s}\n    FAILURE events: {f}\n    OTHER events: {n}")
    return "\n".join(lines)


def _count_from_menu(menu, integ, events):
    """Sum the grounded per-value menu counts for the chosen events of ONE integration.
    Returns {count, rows, dim, integration, capped} or None if any event is off-menu (the
    grounding lock: an invented event can never be counted)."""
    m = menu.get(integ)
    if not m:
        return None
    by_value = {}
    for grp in ("success_events", "failure_events", "neutral_events"):
        for x in m.get(grp, []):
            by_value[str(x["value"])] = x
    rows, total, dim = [], 0, None
    for ev in events:
        x = by_value.get(str(ev))
        if x is None:
            return None
        rows.append({"value": x["value"], "count": x["count"], "dim": x.get("dim")})
        total += x["count"]
        dim = dim or x.get("dim")
    return {"count": total, "rows": rows, "dim": dim, "integration": integ,
            "capped": bool(m.get("scan_capped"))}


# ── PICK: one tightly-scoped, menu-locked LLM call (temp=0, seeded → deterministic) ────
_PICK_SYSTEM = (
    "You are a senior product-analytics lead. For a diagnosed problem you choose exactly ONE "
    "North-Star tracking metric that best measures whether the problem is improving over time. "
    "You output STRICT JSON only — no prose outside the JSON.\n\n"
    "HARD RULES:\n"
    "1. You may ONLY reference event values that appear VERBATIM in the EVENT MENU. Never "
    "invent an event name. If you want a 'started/total' denominator that is not in the menu, "
    "use the sum of the relevant success + failure events that ARE in the menu.\n"
    "2. Prefer a RATE/RATIO (a conversion or success rate) when the menu supports a sensible "
    "numerator and denominator. Use a COUNT (e.g. failures over time, lower_better) only when "
    "no meaningful ratio exists.\n"
    "3. The numerator and denominator events must come from the SAME integration.\n"
    "4. For a conversion/success rate the numerator events MUST be a subset of the denominator "
    "events (the denominator is the whole funnel; the numerator is the part that succeeded).\n"
    "5. Explain in plain words WHY this metric tracks THIS problem."
)

_PICK_OUTPUT = (
    "Output JSON EXACTLY in this shape:\n"
    "{\n"
    '  "metric_name": "short human name",\n'
    '  "definition": "one sentence describing what it measures",\n'
    '  "type": "rate" | "ratio" | "percentage" | "count",\n'
    '  "direction": "higher_better" | "lower_better",\n'
    '  "numerator":   {"integration": "<menu integration>", "events": ["<menu value>", ...]},\n'
    '  "denominator": {"integration": "<menu integration>", "events": ["<menu value>", ...]},\n'
    '  "derivation_reasoning": "2-4 sentences: why THIS metric for THIS problem, and what the numerator/denominator represent"\n'
    "}\n"
    'For type "count", set "denominator" to null.'
)


def _pick(query, partial, menu):
    subs = [s for s in ((partial or {}).get("sub_questions") or []) if isinstance(s, str)]
    root_cause = (partial or {}).get("root_cause") or ""
    primary_id = (partial or {}).get("primary") or ""
    prim_stmt = ""
    for h in (partial or {}).get("hypotheses") or []:
        if isinstance(h, dict) and h.get("id") == primary_id:
            prim_stmt = h.get("statement") or h.get("text") or ""
            break
    user = (
        f"PROBLEM: {query}\n"
        f"ROOT CAUSE: {root_cause[:600]}\n"
        f"SUB-QUESTIONS: {('; '.join(subs))[:600]}\n"
        f"LEADING HYPOTHESIS: {prim_stmt[:400]}\n\n"
        f"EVENT MENU (the ONLY events you may use; counts are over the incident window):\n"
        f"{_menu_for_prompt(menu)}\n\n"
        f"{_PICK_OUTPUT}"
    )
    try:                              # give the post-synth metric call its own runway (extend-only)
        llm.extend_deadline_to(time.time() + float(getattr(config, "METRIC_LLM_TIMEOUT", 30)) + 5)
    except Exception:
        pass
    try:
        out = llm.complete(
            user, model=getattr(config, "METRIC_MODEL", config.GPTOSS_MODEL), system=_PICK_SYSTEM,
            json_mode=True, max_tokens=int(getattr(config, "METRIC_MAX_TOKENS", 8000)),
            temperature=0, reasoning_effort=getattr(config, "METRIC_REASONING_EFFORT", "low"),
            timeout=float(getattr(config, "METRIC_LLM_TIMEOUT", 30)))
    except Exception as e:
        print("[metric] pick LLM failed:", str(e)[:120])
        return None
    if isinstance(out, str):
        out = llm.parse_json(out)
    return out if isinstance(out, dict) else None


def _menu_values(menu, integ):
    out = set()
    for grp in ("success_events", "failure_events", "neutral_events"):
        for x in (menu.get(integ) or {}).get(grp, []):
            out.add(str(x["value"]))
    return out


def _valid_spec(spec, menu):
    if not isinstance(spec, dict) or spec.get("type") not in _TYPES:
        return False
    if spec.get("direction") not in _DIRS:
        spec["direction"] = "lower_better" if spec.get("type") == "count" else "higher_better"
    num = spec.get("numerator")
    if not (isinstance(num, dict) and num.get("integration") in menu
            and isinstance(num.get("events"), list) and num["events"]):
        return False
    if not all(str(e) in _menu_values(menu, num["integration"]) for e in num["events"]):
        return False
    if spec["type"] != "count":
        den = spec.get("denominator")
        if not (isinstance(den, dict) and den.get("integration") in menu
                and isinstance(den.get("events"), list) and den["events"]):
            return False
        if not all(str(e) in _menu_values(menu, den["integration"]) for e in den["events"]):
            return False
    return True


# ── deterministic fallback (no LLM) — fully grounded ──────────────────────────────────
def _fallback_spec(menu):
    """Success rate of the highest-volume outcome-classified integration; failure count if only
    failures classify. Grounded, LLM-free — fires when the LLM is unreachable or off-menu."""
    best, best_tot = None, -1
    for integ, m in menu.items():
        tot = (m.get("success_count") or 0) + (m.get("failure_count") or 0)
        if tot > best_tot:
            best, best_tot = integ, tot
    if not best or best_tot <= 0:
        return None
    m = menu[best]
    succ = [x["value"] for x in m["success_events"]]
    fail = [x["value"] for x in m["failure_events"]]
    if succ and fail:
        return {
            "metric_name": f"{best} success rate",
            "definition": f"Share of classified {best} events that succeed (vs fail) in the window.",
            "type": "rate", "direction": "higher_better",
            "numerator": {"integration": best, "events": succ},
            "denominator": {"integration": best, "events": succ + fail},
            "derivation_reasoning": (
                f"Deterministic fallback: {best} carries the most outcome-classified events in scope, so "
                f"its success rate is the clearest grounded signal of whether the problem is improving."),
            "_source": "deterministic_fallback",
        }
    if fail or succ:
        vals = fail or succ
        lower = bool(fail)
        return {
            "metric_name": f"{best} {'failure' if lower else 'event'} volume",
            "definition": f"Count of {'failed ' if lower else ''}{best} events in the window"
                          f" ({'lower' if lower else 'higher'} is better).",
            "type": "count", "direction": "lower_better" if lower else "higher_better",
            "numerator": {"integration": best, "events": vals}, "denominator": None,
            "derivation_reasoning": (
                f"Deterministic fallback: {best} is the highest-volume integration with classifiable "
                f"events in scope, so its event volume is the trackable signal."),
            "_source": "deterministic_fallback",
        }
    return None


# ── COMPUTE: grounded counts (sum the real per-value menu counts) ──────────────────────
_REPLAY_CACHE = {}          # (db, integ, streams, window) -> ({value: count}, capped)
_REPLAY_CACHE_MAX = 64


def _replay_cache_key(integ, streams, win_filters):
    """Keyed on what the QUERY actually depends on — and on the workspace DB.

    Omitting the DB would let one workspace's counts answer another's, which is the tenant
    boundary this codebase enforces by contextvar rather than by row scoping.
    """
    try:
        from auth import context as _auth_ctx
        db = _auth_ctx.active_kg_db() or os.environ.get("BRAIN_DB") or ""
    except Exception:                                            # noqa: BLE001
        db = os.environ.get("BRAIN_DB") or ""
    win = tuple(sorted((k, str(v)) for k, v in (win_filters or {}).items()))
    return (str(db), str(integ), tuple(sorted(str(s) for s in (streams or []))), win)


def _count_replay(integ, streams, values, win_filters):
    """Count the chosen event values EXACTLY as measure_recompute will replay them: integration +
    streams + window, summing the per-value classify counts — deliberately WITHOUT the query-scoped
    `ids`.

    WHY: the menu is counted id-scoped (that is the grounding lock that stops the LLM picking an
    unrelated event from the same connector), but a frozen id set cannot be replayed over a FUTURE
    window — measure_recompute only has integration+streams+window. Freezing an id-scoped baseline and
    then reading a stream-scoped population guarantees a spurious delta on the very FIRST reading, so
    the growth trend is a scope artefact rather than real movement. The invariant restored here is:
    THE BASELINE MUST BE PRODUCED BY THE SAME RECIPE THE READINGS REPLAY.
    Returns None on any failure → the caller keeps the id-scoped count (no worse than before)."""
    # `classify_events` depends ONLY on (integration, streams, window) — `values` is applied
    # afterwards as pure arithmetic over the returned buckets. Deriving a metric POOL calls this
    # twice per candidate (numerator + denominator), so 12 candidates over 4 integrations issued
    # 24 identical-by-filter scans: MEASURED 76.1s, and it sat in front of the answer. Caching the
    # buckets per distinct filter is output-identical by construction (same `by`, same `values`
    # arithmetic) and collapses those 24 scans to one per (integration, streams, window).
    _ck = _replay_cache_key(integ, streams, win_filters)
    _hit = _REPLAY_CACHE.get(_ck)
    if _hit is not None:
        by, _capped = _hit
    else:
        flt = {"integrations": [integ], **({"streams": list(streams)} if streams else {}),
               **(win_filters or {})}
        try:
            oc = et.classify_events(flt, intent="both")
        except Exception as e:                                   # noqa: BLE001
            print("[metric] replay count failed:", str(e)[:120])
            return None
        by = {}
        for grp in ("success", "failure", "neutral"):
            for x in ((oc.get("buckets") or {}).get(grp) or []):
                if x.get("value") is not None:
                    by[str(x["value"])] = int(x.get("count") or 0)
        _capped = bool(oc.get("scan_capped") or oc.get("truncated"))
        if len(_REPLAY_CACHE) >= _REPLAY_CACHE_MAX:
            _REPLAY_CACHE.clear()                                 # bounded; a pool run refills it
        _REPLAY_CACHE[_ck] = (by, _capped)
    if not any(str(v) in by for v in values):
        return None
    return {"count": sum(by.get(str(v), 0) for v in values),
            # the PER-VALUE counts too, so the receipt the PM sees ("show the math") adds up to the
            # value instead of showing the superseded id-scoped rows beside a replay-scoped total.
            "per_value": {str(v): by.get(str(v), 0) for v in values},
            # `_capped`, not `oc` — on a cache HIT there is no `oc` in scope at all.
            "capped": bool(_capped)}


def _replay_faithful(menu, integ, side, win_filters):
    """If this integration's menu entry was ID-scoped, swap in the replay-faithful count."""
    m = menu.get(integ) or {}
    if not m.get("scope_ids_used"):
        return side                                              # no ids → already reproducible
    rp = _count_replay(integ, m.get("scope_streams") or [], [r["value"] for r in side["rows"]], win_filters)
    if not rp:
        return side
    # Rebuild the per-value rows from the SAME replay that produced the total — otherwise the stored
    # receipt showed id-scoped rows next to a replay-scoped count and the math visibly didn't add up.
    _pv = rp.get("per_value") or {}
    rows = [{**r, "count": _pv.get(str(r.get("value")), r.get("count"))} for r in side["rows"]]
    return {**side, "count": rp["count"], "rows": rows,
            "capped": bool(side.get("capped")) or rp["capped"]}


def _compute(spec, menu, window):
    win_after = (window or {}).get("after") if isinstance(window, dict) else None
    integ_n = spec["numerator"]["integration"]
    num = _count_from_menu(menu, integ_n, spec["numerator"]["events"])
    if not num:
        return None
    _wf = _window_filters(window)
    num = _replay_faithful(menu, integ_n, num, _wf)   # baseline == what a reading will recompute
    out = {"numerator": {
        "integration": integ_n, "dim": num["dim"], "count": num["count"],
        "events": [r["value"] for r in num["rows"]], "rows": num["rows"], "capped": num["capped"],
        # `streams` rides along so measure_recompute replays the SAME population the baseline was
        # counted over (see enumerate_menu's scope_streams note).
        "recipe": {"integration": integ_n, "dim": num["dim"], "method": "breakdown_sum",
                   "values": [r["value"] for r in num["rows"]], "window": win_after,
                   **({"streams": list((menu.get(integ_n) or {}).get("scope_streams") or [])}
                      if (menu.get(integ_n) or {}).get("scope_streams") else {})}}}
    if spec["type"] == "count" or not spec.get("denominator"):
        out["denominator"] = None
        out["value"] = num["count"]
        return out
    integ_d = spec["denominator"]["integration"]
    den = _count_from_menu(menu, integ_d, spec["denominator"]["events"])
    if not den:
        return None
    den = _replay_faithful(menu, integ_d, den, _wf)
    out["denominator"] = {
        "integration": integ_d, "dim": den["dim"], "count": den["count"],
        "events": [r["value"] for r in den["rows"]], "rows": den["rows"], "capped": den["capped"],
        "recipe": {"integration": integ_d, "dim": den["dim"], "method": "breakdown_sum",
                   "values": [r["value"] for r in den["rows"]], "window": win_after,
                   **({"streams": list((menu.get(integ_d) or {}).get("scope_streams") or [])}
                      if (menu.get(integ_d) or {}).get("scope_streams") else {})}}
    out["value"] = round(num["count"] / den["count"], 4) if den["count"] else None
    return out


def _computed_ok(computed):
    """A computed metric is USABLE (and lockable as a baseline) only when it produced a real numeric
    value. A rate whose denominator is 0 in the measure window returns a dict with value=None — that
    is un-lockable (_metric_is_lockable rejects it), so the caller must fall back to a metric that
    does carry a value rather than surface a permanently-un-lockable 'candidate'."""
    return bool(computed) and computed.get("value") is not None


# ── SCORE: deterministic suitability (no LLM) ─────────────────────────────────────────
def _suitability(spec, computed, window):
    typ = spec["type"]
    num = computed["numerator"]["count"]
    den = (computed.get("denominator") or {}).get("count")
    val = computed.get("value")
    checks = {}
    win_src = str((window or {}).get("source") or "") if isinstance(window, dict) else ""
    checks["has_window"] = bool(win_src) and not win_src.startswith("none")
    if typ == "count":
        N = num
        checks["nonzero"] = num > 0
        checks["sensible_value"] = num >= 0
    else:
        N = den or 0
        checks["nonzero_denominator"] = bool(den and den > 0)
        if typ in ("rate", "percentage"):
            checks["sensible_value"] = bool(val is not None and 0.0 <= val <= 1.0)
        else:
            checks["sensible_value"] = bool(val is not None and val >= 0)
        if den:
            checks["numerator_le_denominator"] = num <= den
    capped = bool(computed["numerator"].get("capped")
                  or (computed.get("denominator") or {}).get("capped"))
    checks["not_capped"] = not capped

    min_n = int(getattr(config, "METRIC_MIN_SAMPLE", 10))
    confidence = "high" if N >= 100 else ("medium" if N >= min_n else "low")

    sane = checks.get("sensible_value", False) and checks.get("numerator_le_denominator", True)
    nonzero = checks.get("nonzero", False) or checks.get("nonzero_denominator", False)
    if not (sane and nonzero):
        level = "not_measurable"
    elif checks["has_window"] and confidence in ("medium", "high"):
        level = "suitable"
    else:
        level = "suggestive"
    return {"level": level, "confidence": confidence, "sample_size": int(N or 0),
            "checks": checks, "capped": capped}


# ── delta / value formatting (shared by _assemble + _apply_delta) ─────────────────────
def _fmt_value(typ, v):
    if v is None:
        return "—"
    if typ in ("rate", "percentage") and isinstance(v, (int, float)):
        return f"{round(v * 100, 1)}%"
    if typ == "ratio" and isinstance(v, (int, float)):
        return f"{round(v, 3)}"
    return f"{v}"


def _delta_display(typ, value, ref):
    """(delta, display) for value vs a reference (target or before-window value). pp for
    rate/percentage, raw for count/ratio. None if either side is non-numeric."""
    if not (isinstance(value, (int, float)) and isinstance(ref, (int, float))):
        return None
    d = value - ref
    if typ in ("rate", "percentage"):
        pp = round(d * 100, 1)
        return (round(d, 4), f"{'+' if pp >= 0 else ''}{pp}pp")
    dd = int(d) if float(d).is_integer() else round(d, 3)
    return (round(d, 4), f"{'+' if dd >= 0 else ''}{dd}")


def _delta_dir(direction, delta):
    """good/bad/neutral w.r.t. the metric's DIRECTION — never inferred from the sign alone."""
    if not isinstance(delta, (int, float)) or delta == 0:
        return "neutral"
    up = delta > 0
    if direction == "higher_better":
        return "good" if up else "bad"
    return "bad" if up else "good"    # lower_better


# ── ASSEMBLE: the full "see the math" object ──────────────────────────────────────────
def _assemble(spec, computed, window, integrations, suit, key, kg_sig, *,
              role=None, slot_id=None, target=None):
    typ = spec["type"]
    num, den, val = computed["numerator"], computed.get("denominator"), computed.get("value")
    if typ in ("rate", "percentage") and isinstance(val, (int, float)):
        value_display = f"{round(val * 100, 1)}%"
    elif typ == "ratio" and isinstance(val, (int, float)):
        value_display = f"{round(val, 3)}"
    elif val is not None:
        value_display = f"{val}"
    else:
        value_display = "—"
    num_str = " + ".join(str(e) for e in num["events"])
    name = spec.get("metric_name") or "Tracking metric"
    if den:
        formula = f"{name} = ({num_str}) / ({' + '.join(str(e) for e in den['events'])})"
    else:
        formula = f"{name} = count({num_str})"
    scope = sorted({num["integration"]} | ({den["integration"]} if den else set()))
    out = {
        "metric_name": name,
        "definition": spec.get("definition") or "",
        "type": typ,
        "direction": spec.get("direction") or ("lower_better" if typ == "count" else "higher_better"),
        "formula": formula,
        "numerator": num,
        "denominator": den,
        "value": val,
        "value_display": value_display,
        "window": window if isinstance(window, dict) else {},
        "scope_integrations": scope,
        "candidate_integrations": [x.get("integration") if isinstance(x, dict) else x
                                   for x in integrations],
        "derivation_reasoning": spec.get("derivation_reasoning") or "",
        "suitability": suit,
        "confidence": suit.get("confidence"),
        "source": spec.get("_source", "investigation_sidecar"),
        "config_snapshot": {
            "EVIDENCE_SCAN_CAP": int(getattr(config, "EVIDENCE_SCAN_CAP", 20000)),
            "MEASURE_WINDOW_PAD_H": float(getattr(config, "MEASURE_WINDOW_PAD_H", 24)),
            "MEASURE_WINDOW_SPAN_D": float(getattr(config, "MEASURE_WINDOW_SPAN_D", 14)),
            "model": getattr(config, "METRIC_MODEL", ""),
            "data_source": "signal_clean",
        },
        "kg_sig": kg_sig,
        "cache_key": key,
        "derived_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    # slot identity + optional target (additive; absent on the legacy single-metric path so its
    # output stays byte-identical when METRIC_SET_ENABLE=0). delta is filled later by _apply_delta.
    if role is not None:
        out["role"] = role
    if slot_id is not None:
        out["slot_id"] = slot_id
    if target is not None:
        out["target"] = target
        _td = _delta_display(typ, val, target) if isinstance(val, (int, float)) else None
        if _td:
            out["target_display"], out["delta"], out["delta_display"], out["delta_direction"] = (
                _fmt_value(typ, target), _td[0], _td[1], _delta_dir(out["direction"], _td[0]))
    return out


# ── scope + menu (extracted so the single metric AND the set share ONE enumeration) ─────
def _scope_and_menu(query, partial, event_scan, measure_window):
    """Select the event-bearing integrations, the incident window, and the closed event menu.
    Returns (integrations, window, menu) or (None, None, None) when nothing is measurable."""
    frame = (partial or {}).get("evidence_frame") or {}
    contract = (event_scan or {}).get("evidence_contract") or {}
    # Never fall back from business telemetry to survivor documents/tickets.  That was
    # how a GitHub audit event could become a North-Star metric.  A metric is optional;
    # an unsupported metric is worse than none.
    if not contract.get("eligible_for_business_metrics"):
        return None, None, None
    sources = []
    for raw in contract.get("metric_sources") or []:
        integ = raw.get("integration") if isinstance(raw, dict) else raw
        if not integ:
            continue
        # IDs are supplied per integration by the telemetry contract.  They preserve
        # the query-selected funnel after scope_records has been moved to follow-up
        # memory, avoiding an integration-wide, unrelated-event metric.
        src = {"integration": integ, "streams": list(raw.get("streams") or []),
               "ids": list(raw.get("ids") or [])}
        sources.append(src)
    integrations = sources[: int(getattr(config, "MEASURE_MAX_INTEGRATIONS", 6))]
    if not integrations:
        return None, None, None
    window = measure_window or frame.get("window") or {}
    win_filters = _window_filters(window)
    try:
        menu = enumerate_menu(integrations, win_filters)
    except Exception as e:
        print("[metric] enumerate failed:", str(e)[:120])
        menu = {}
    if not menu:
        return integrations, window, None
    return integrations, window, menu


def _derive_one(spec, query, partial, menu, window, integrations, key, kg_sig, *,
                role=None, slot_id=None):
    """PICK (when spec is None) → validate → fallback → COMPUTE → SCORE → ASSEMBLE. Returns
    (metric, spec) or (None, None). Shared by the single metric and every set slot."""
    if spec is None:                                   # northstar: pick from the menu
        spec = _pick(query, partial, menu)
        if not _valid_spec(spec, menu):
            spec = _fallback_spec(menu)
    if not (isinstance(spec, dict) and _valid_spec(spec, menu)):
        return None, None
    try:
        computed = _compute(spec, menu, window)
    except Exception as e:
        print("[metric] compute failed:", str(e)[:120])
        computed = None
    # A picked metric that computes to a NULL value (e.g. a rate whose denominator is 0 in the
    # measure window) is un-lockable — its baseline can't be frozen, so the whole Measure lock
    # silently refuses. For the NORTH-STAR (main) slot, fall back to the deterministic grounded
    # metric (a real count / success-rate on the highest-volume integration) which always carries a
    # value; a SUPPORTING slot with a null value is simply dropped (never gates the lock).
    if not _computed_ok(computed) and spec.get("_source") != "deterministic_fallback" \
            and (role in (None, "northstar") or slot_id in (None, "main")):
        fb = _fallback_spec(menu)
        if fb and _valid_spec(fb, menu):
            try:
                fb_computed = _compute(fb, menu, window)
            except Exception:
                fb_computed = None
            if _computed_ok(fb_computed):
                spec, computed = fb, fb_computed
    if not _computed_ok(computed):
        return None, None
    suit = _suitability(spec, computed, window)
    metric = _assemble(spec, computed, window, integrations, suit, key, kg_sig,
                       role=role, slot_id=slot_id)
    return metric, spec


# ── entry point (single metric — UNCHANGED behavior/contract) ─────────────────────────
def _volume_fallback_metric(query, partial, event_scan, measure_window, key, kg_sig, *, scope=None):
    """GROUNDED last-resort North-Star when there is NO business-event funnel (a ticket/complaint/document
    problem, e.g. 'membership backlash'): a COUNT of the records the problem is about (lower is better —
    fewer complaints/incidents = improving). Uses evidence_tools.count over the investigation's frame
    (integrations + a problem keyword), so it's a real receipt-backed number, and it's ALWAYS available so
    the PM gets a trackable metric even without conversion telemetry. Honest — labeled a VOLUME proxy, never
    presented as a conversion rate. Returns a metric object (via _assemble) or None."""
    # SCOPE. `scope` is an explicit override used by the MENU-EXISTS call sites: when real business
    # telemetry was resolved but no usable rate came out of it, the volume proxy must still count THAT
    # telemetry — not the jury's survivor documents. Falling back from telemetry to confluence/jira
    # records is exactly what _scope_and_menu refuses to do ("a GitHub audit event must never become a
    # North-Star"), and routing around it here would have reintroduced that. Only the genuinely
    # no-telemetry path uses the survivor frame, which is the whole point of that path.
    frame = (partial or {}).get("evidence_frame") or {}
    integs = [x for x in (scope or []) if x][:6]
    if not integs:
        integs = [x for x in (frame.get("integrations") or []) if x][:6]
    if not integs:
        bio = (event_scan or {}).get("by_integration_outcome") or []
        integs = [m.get("integration") for m in bio if isinstance(m, dict) and m.get("integration")][:6]
    if not integs:
        return None
    window = measure_window or frame.get("window") or {}
    # KEYWORD LADDER, then DROP THE THEME — the same shape as the chat lookup's theme ladder.
    # Taking only the single top keyword was wrong twice over on real queries: _theme_keywords
    # returned the PLURAL 'checkouts' (0 matching records, while 'checkout' matched 2) and, for
    # "why is there membership backlash", the stopword 'there' (0 records). Either way a 0-match
    # keyword produced NO metric at all — worse than an honest unfiltered count of the very records
    # the investigation was scoped to. So: try each candidate keyword in rank order, keep the first
    # that actually matches something, and if none do, count the frame's records with no text filter.
    base = {"integrations": integs}
    base.update(_window_filters(window) or {})
    # Each candidate is probed as-is AND de-pluralised, because `text` matching is literal: the real
    # case that motivated this ladder was 'checkouts' (0 records) vs 'checkout' (2). Order preserves
    # the keyword ranking, with the singular tried immediately after its plural.
    kw_list = []
    for _k in (_theme_keywords(query, partial, cap=4) or []):
        for _v in (_k, _k[:-1] if len(_k) > 4 and _k.endswith("s") and not _k.endswith("ss") else None):
            if _v and _v not in kw_list:
                kw_list.append(_v)
    # BOUNDED. Each probe is a full server-side count over signal_clean — MEASURED at seconds on a
    # real corpus (and ~20s on a loaded box), so an unbounded ladder would add minutes to what is a
    # post-answer sidecar. Cap the number of probes AND the wall clock; whatever has not been tried by
    # then falls through to the single unfiltered count below, which still yields a grounded metric.
    _max_probes = int(getattr(config, "METRIC_VOLUME_PROBES", 3))
    _deadline = time.time() + float(getattr(config, "METRIC_VOLUME_PROBE_SEC", 45))
    chosen_kw, c = "", None
    for k in kw_list[:_max_probes]:
        if time.time() > _deadline:
            print("[metric] volume fallback: probe budget spent, using the unfiltered frame count")
            break
        try:
            probe = et.count({**base, "text": k}) or {}
        except Exception as e:                                 # noqa: BLE001
            print("[metric] volume fallback probe failed:", str(e)[:120])
            continue
        if isinstance(probe.get("value"), int) and probe["value"] > 0:
            chosen_kw, c = k, probe
            break
    if c is None:
        try:
            c = et.count(base) or {}
        except Exception as e:                                 # noqa: BLE001
            print("[metric] volume fallback count failed:", str(e)[:120])
            return None
    kw = [chosen_kw] if chosen_kw else []
    # evidence_tools.count() returns the number under "value" (with the filter recipe under "recipe"
    # and the scan-cap flag inside it) — NOT "count". Reading the wrong key made `n` None on EVERY
    # call, so this whole fallback silently returned None and the PM still saw "No tracking metric
    # yet". Verified against the live KG: count({'integrations': ['sentry']}) -> {'value': 600, ...}.
    n = c.get("value")
    if not isinstance(n, int) or n <= 0:
        return None
    lead = integs[0]
    ev_label = (kw[0] if kw else "record")
    name = (f"{kw[0].title()} record volume" if kw else "Related-record volume")
    spec = {
        "metric_name": name, "type": "count", "direction": "lower_better",
        "definition": (f"Count of records tied to this problem across {', '.join(integs)}"
                       + (f" matching '{kw[0]}'" if kw else "") + ". Lower is better — the goal is to reduce them."),
        "derivation_reasoning": ("No business-event funnel was available (this problem is evidenced by "
                                 "records/tickets, not conversion telemetry), so the North-Star tracks the "
                                 "VOLUME of related records — a grounded proxy the PM watches shrink."),
        "numerator": {"integration": lead, "events": [ev_label]}, "denominator": None,
        "_source": "volume_fallback",
    }
    computed = {
        "numerator": {"integration": lead, "dim": "record", "count": n, "events": [ev_label],
                      # `capped` lives INSIDE the recipe on the row-side residual path (count() only
                      # sets it there); a server-side count is never capped. Surfacing it honestly is
                      # the §0h no-silent-truncation rule.
                      "rows": [], "capped": bool((c.get("recipe") or {}).get("capped")),
                      # RECIPE SHAPE IS A CONTRACT with measure_recompute._count_recipe, which requires
                      # `integration` + `values` and otherwise rejects the metric as "numerator recipe
                      # missing" — i.e. the metric could be locked but could NEVER take a reading.
                      # `method: "count"` also tells the replay to use evidence_tools.count (a RECORD
                      # count) rather than classify_events (which counts event values — a different
                      # population entirely), so a snapshot is apples-to-apples with this baseline.
                      "recipe": {"integration": lead, "dim": "record", "method": "count",
                                 "integrations": list(integs), "values": [ev_label],
                                 **({"text": chosen_kw} if chosen_kw else {}),
                                 "window": (window or {}).get("after") if isinstance(window, dict) else None}},
        "denominator": None, "value": n,
    }
    suit = _suitability(spec, computed, window)
    return _assemble(spec, computed, window, [{"integration": i} for i in integs], suit, key, kg_sig,
                     role="northstar", slot_id="main")


def derive_tracking_metric(kg, query, partial, event_scan, *, cache_sig="",
                           measure_window=None, measured_receipts=None):
    """Derive ONE grounded North-Star tracking metric for the diagnosed problem, computed at
    investigation time. Returns the metric object (see _assemble) or None. Never raises into
    the caller for an expected failure; the investigation result is unaffected either way."""
    if not getattr(config, "METRIC_DERIVE", True):
        return None
    # Validate the current evidence contract before reading a cache.  Otherwise an old
    # metric created before the contract existed could be replayed for the same query.
    integrations, window, menu = _scope_and_menu(query, partial, event_scan, measure_window)
    if not menu:
        # NO business-event funnel → fall back to a grounded VOLUME-of-related-records metric so the PM
        # always gets a trackable North-Star (a ticket/complaint problem is still measurable by count).
        _rc = (partial or {}).get("root_cause") or ""
        return _volume_fallback_metric(query, partial, event_scan, measure_window,
                                       _cache_key(query, cache_sig, _rc), cache_sig)
    root_cause = (partial or {}).get("root_cause") or ""
    key = _cache_key(query, cache_sig, root_cause)
    if getattr(config, "METRIC_CACHE", True):
        cached = _cache_get(key)
        if cached is not None:
            return cached

    spec = _pick(query, partial, menu)
    if not _valid_spec(spec, menu):
        spec = _fallback_spec(menu)
    if not spec:
        # The menu existed but produced nothing usable (an all-NEUTRAL funnel makes _fallback_spec
        # return None, or the pick was off-menu and every candidate failed to compute). Fall back to
        # the SAME grounded record-volume North-Star the no-menu branch uses rather than shipping the
        # PM no metric at all — an honest count they can watch shrink beats an empty Measure tab.
        return _volume_fallback_metric(query, partial, event_scan, measure_window, key, cache_sig,
                                       scope=list(menu.keys()))

    try:
        computed = _compute(spec, menu, window)
    except Exception as e:
        print("[metric] compute failed:", str(e)[:120])
        computed = None
    # retry once via the grounded fallback when compute FAILED or produced a null value (an
    # un-lockable rate — see _computed_ok); the fallback always carries a real value.
    if not _computed_ok(computed) and spec.get("_source") != "deterministic_fallback":
        fb = _fallback_spec(menu)
        if fb:
            spec = fb
            try:
                computed = _compute(spec, menu, window)
            except Exception:
                computed = None
    if not _computed_ok(computed):
        # The menu existed but produced nothing usable (an all-NEUTRAL funnel makes _fallback_spec
        # return None, or the pick was off-menu and every candidate failed to compute). Fall back to
        # the SAME grounded record-volume North-Star the no-menu branch uses rather than shipping the
        # PM no metric at all — an honest count they can watch shrink beats an empty Measure tab.
        return _volume_fallback_metric(query, partial, event_scan, measure_window, key, cache_sig,
                                       scope=list(menu.keys()))

    suit = _suitability(spec, computed, window)
    metric = _assemble(spec, computed, window, integrations, suit, key, cache_sig)
    if getattr(config, "METRIC_CACHE", True):
        _cache_put(key, metric)
    return metric


# ══════════════════════════════════════════════════════════════════════════════════════
# METRIC SET — north-star MAIN + 2 SUPPORTING (internal, menu-locked) + 1 EXTERNAL.
# Additive + backward compatible: returns the SAME north-star object derive_tracking_metric
# returns, with a nested `metric_set = {northstar, supporting[], external|null}`. Every metric is
# grounded (supporting comes from the SAME closed menu; external is a grounded definition whose
# value the server fills from the scraped corpus). METRIC_SET_ENABLE=0 → single-metric behavior.
# ══════════════════════════════════════════════════════════════════════════════════════
_STOPWORDS = frozenset("""
the a an and or of to in on for with without why how what when where which who whom whose is are was
were be been being do does did done has have had our my your their its this that these those from at by
as it they them we you i not no yes drop dropping drops fall falling fell rise rising spike spiking issue
issues problem problems error errors failing failed fail fails happening happen going gone recent recently
last week weeks month months day days users user rate rates increase decrease change changed why's about
over under more less than into out get got getting new old some any all lot much many
""".split())


def _theme_keywords(query, partial, cap=6):
    """Deterministic, grounded theme keywords from the query + root cause — for matching external
    mentions. Distinctive content tokens only (drops generic investigation words). No LLM, no invention."""
    text = f"{query or ''} {(partial or {}).get('root_cause') or ''}"
    out, seen = [], set()
    for t in re.findall(r"[A-Za-z][A-Za-z0-9]{2,}", text.lower()):
        if len(t) < 4 or t in _STOPWORDS or t in seen:
            continue
        seen.add(t)
        out.append(t)
        if len(out) >= cap:
            break
    return out


def _spec_identity(spec):
    """A hashable identity for dedup. A failure-rate (same events, flipped direction OR a different
    denominator) is a DISTINCT metric from the success-rate, so direction + denominator are part of it."""
    num = (spec or {}).get("numerator") or {}
    den = (spec or {}).get("denominator") or {}
    return (num.get("integration"), tuple(sorted(str(e) for e in (num.get("events") or []))),
            (spec or {}).get("type"), (spec or {}).get("direction"),
            den.get("integration"), tuple(sorted(str(e) for e in (den.get("events") or []))))


def _dedup_specs(ns_spec, supp_specs):
    """Keep supporting specs distinct from the north-star and from each other (by computed identity)."""
    seen = {_spec_identity(ns_spec)} if ns_spec else set()
    out = []
    for s in supp_specs:
        idr = _spec_identity(s)
        if idr in seen:
            continue
        seen.add(idr)
        out.append(s)
    return out


# ── SUPPORTING pick: one menu-locked LLM call for N metrics distinct from the north-star ──
_SUPP_SYSTEM = (
    "You are a senior product-analytics lead. A North-Star metric has ALREADY been chosen for a "
    "diagnosed problem. You now choose SUPPORTING metrics that give a fuller picture of the SAME "
    "problem over time. Output STRICT JSON only — no prose outside the JSON.\n\n"
    "HARD RULES:\n"
    "1. Use ONLY event values that appear VERBATIM in the EVENT MENU. Never invent an event name.\n"
    "2. Each supporting metric MUST be DISTINCT from the North-Star and from every other supporting "
    "metric — a different outcome, funnel step, or integration.\n"
    "3. Prefer (a) the COMPLEMENTARY outcome of the North-Star (e.g. the failure rate if the North-Star "
    "is a success rate) and (b) a metric on a DIFFERENT funnel step / integration present in the menu.\n"
    "4. The numerator and denominator events come from the SAME integration; for a rate the numerator "
    "events are a subset of the denominator events.\n"
    "5. Prefer a RATE/RATIO; use a COUNT (lower_better) only when no meaningful ratio exists."
)


def _pick_supporting(query, partial, menu, northstar, n):
    ns = northstar or {}
    ns_line = f"{ns.get('metric_name', '?')} — {ns.get('formula', '')}"
    out_shape = (
        'Output JSON EXACTLY:\n'
        '{"supporting": [\n'
        '  {"metric_name":"...","definition":"...","type":"rate|ratio|percentage|count",'
        '"direction":"higher_better|lower_better",'
        '"numerator":{"integration":"<menu integration>","events":["<menu value>"]},'
        '"denominator":{"integration":"<menu integration>","events":["<menu value>"]},'
        '"derivation_reasoning":"why this supports tracking the problem"}\n'
        f'  ... (exactly {n} DISTINCT metrics)\n]}}\n'
        'For a "count" metric set "denominator" to null.'
    )
    user = (
        f"PROBLEM: {query}\n"
        f"NORTH-STAR (already chosen — do NOT repeat it): {ns_line}\n"
        f"ROOT CAUSE: {((partial or {}).get('root_cause') or '')[:500]}\n\n"
        f"EVENT MENU (the ONLY events you may use; counts over the incident window):\n"
        f"{_menu_for_prompt(menu)}\n\n"
        f"Choose EXACTLY {n} supporting metrics.\n{out_shape}"
    )
    try:
        llm.extend_deadline_to(time.time() + float(getattr(config, "METRIC_LLM_TIMEOUT", 30)) + 5)
    except Exception:
        pass
    try:
        raw = llm.complete(
            user, model=getattr(config, "METRIC_MODEL", config.GPTOSS_MODEL), system=_SUPP_SYSTEM,
            json_mode=True, max_tokens=int(getattr(config, "METRIC_SET_MAX_TOKENS", 12000)),
            temperature=0, reasoning_effort=getattr(config, "METRIC_REASONING_EFFORT", "low"),
            timeout=float(getattr(config, "METRIC_LLM_TIMEOUT", 30)))
    except Exception as e:
        print("[metric] supporting pick failed:", str(e)[:120])
        return []
    if isinstance(raw, str):
        raw = llm.parse_json(raw)
    specs = (raw or {}).get("supporting") if isinstance(raw, dict) else None
    return [s for s in (specs or []) if isinstance(s, dict)]


def _fallback_supporting(menu, exclude_specs, n):
    """Grounded, LLM-free supporting specs (failure rate · 2nd-integration success rate · top-failure
    count), skipping any that collide with the north-star or already-kept specs. Never fabricates —
    returns fewer than n when the menu can't support more distinct metrics."""
    excl = {_spec_identity(s) for s in exclude_specs if isinstance(s, dict)}
    ranked = sorted(menu.items(),
                    key=lambda kv: -((kv[1].get("success_count") or 0) + (kv[1].get("failure_count") or 0)))
    cands = []
    if ranked:                                          # (1) failure rate of the top integration
        integ, m = ranked[0]
        succ = [x["value"] for x in m["success_events"]]
        fail = [x["value"] for x in m["failure_events"]]
        if fail:
            cands.append({"metric_name": f"{integ} failure rate",
                          "definition": f"Share of classified {integ} events that FAIL in the window.",
                          "type": "rate", "direction": "lower_better",
                          "numerator": {"integration": integ, "events": fail},
                          "denominator": {"integration": integ, "events": succ + fail},
                          "derivation_reasoning": f"Complement of the success signal on {integ} — a rising failure share flags regression.",
                          "_source": "deterministic_fallback"})
    if len(ranked) > 1:                                 # (2) 2nd integration's success rate
        integ, m = ranked[1]
        succ = [x["value"] for x in m["success_events"]]
        fail = [x["value"] for x in m["failure_events"]]
        if succ and fail:
            cands.append({"metric_name": f"{integ} success rate",
                          "definition": f"Share of classified {integ} events that succeed in the window.",
                          "type": "rate", "direction": "higher_better",
                          "numerator": {"integration": integ, "events": succ},
                          "denominator": {"integration": integ, "events": succ + fail},
                          "derivation_reasoning": f"A second funnel/integration ({integ}) in scope — a broader read on the same problem.",
                          "_source": "deterministic_fallback"})
    if ranked:                                          # (3) top failure-event volume
        integ, m = ranked[0]
        fails = m.get("failure_events") or []
        if fails:
            top = fails[0]["value"]
            cands.append({"metric_name": f"{integ} {top} volume",
                          "definition": f"Count of {top} events on {integ} in the window (lower is better).",
                          "type": "count", "direction": "lower_better",
                          "numerator": {"integration": integ, "events": [top]}, "denominator": None,
                          "derivation_reasoning": f"The single highest-volume failure event ({top}) — a direct count to watch fall.",
                          "_source": "deterministic_fallback"})
    out = []
    for s in cands:
        idr = _spec_identity(s)
        if idr in excl:
            continue
        excl.add(idr)
        out.append(s)
        if len(out) >= n:
            break
    return out


def _apply_delta(metric, spec, menu_before, window):
    """Set delta = value_after − value_before on a metric, grounded from the incident BEFORE window
    (no-op if a target-delta is already set or the before window/menu is absent)."""
    if not (isinstance(metric, dict) and metric.get("delta") is None and isinstance(spec, dict)):
        return
    before_pair = (window or {}).get("before") if isinstance(window, dict) else None
    if not (menu_before and isinstance(before_pair, (list, tuple)) and len(before_pair) == 2
            and before_pair[0] and before_pair[1]):
        return
    try:
        before = _compute(spec, menu_before, {"after": before_pair})
    except Exception:
        before = None
    if not before or before.get("value") is None:
        return
    td = _delta_display(metric.get("type"), metric.get("value"), before.get("value"))
    if not td:
        return
    metric["before_value"] = before.get("value")
    metric["before_value_display"] = _fmt_value(metric.get("type"), before.get("value"))
    metric["delta"], metric["delta_display"] = td[0], td[1]
    metric["delta_direction"] = _delta_dir(metric.get("direction"), td[0])


def _external_slot(query, partial, window, key, kg_sig):
    """The EXTERNAL-data metric DEFINITION (grounded theme keywords + recipe). value is None here —
    the server fills it in-process from the scraped corpus (the subprocess can't see it). Returns
    None when the external metric is disabled."""
    if not getattr(config, "METRIC_EXTERNAL_ENABLE", True):
        return None
    if str(getattr(config, "METRIC_EXTERNAL_SOURCE", "scrape")).lower() in ("none", ""):
        return None
    kws = _theme_keywords(query, partial)
    theme = kws[0] if kws else "the affected area"
    after = (window or {}).get("after") if isinstance(window, dict) else None
    name = "Negative external mentions"
    return {
        "metric_name": name,
        "definition": f"Count of negative mentions of {theme} across scraped external/web sources in the window.",
        "type": "count", "direction": "lower_better",
        "formula": f"{name} = count(external items matching [{', '.join(kws) or theme}] with negative sentiment)",
        "numerator": {"integration": "web", "dim": None, "count": None, "events": [], "rows": [],
                      "capped": False,
                      "recipe": {"source": "external_scrape", "keywords": kws,
                                 "method": "external_negative_count", "window": after}},
        "denominator": None,
        "value": None, "value_display": "—",
        "window": window if isinstance(window, dict) else {},
        "scope_integrations": ["web"], "candidate_integrations": ["web"],
        "derivation_reasoning": (
            "External signal: negative mentions of the affected area across public/web sources, tracked "
            "alongside the internal telemetry to catch reputation / user-sentiment impact the connected "
            "tools can't see. Grounded in the scraped corpus; awaits an external source when none is present."),
        "suitability": {"level": "suggestive", "confidence": "low", "sample_size": 0, "checks": {}, "capped": False},
        "confidence": "low",
        "source": "external_definition",
        "external_source": {"tool": "scrape", "keywords": kws, "query": (query or "")[:200], "window": after},
        "role": "external", "slot_id": "external", "status": "pending",
        "config_snapshot": {"data_source": "external_scrape_sources",
                            "model": getattr(config, "METRIC_MODEL", ""),
                            "window_days": float(getattr(config, "METRIC_EXTERNAL_WINDOW_D", 7)),
                            # the reading window resolver reads MEASURE_WINDOW_SPAN_D → give it the
                            # external 7-day "this week" span (not the 14-day telemetry default).
                            "MEASURE_WINDOW_SPAN_D": float(getattr(config, "METRIC_EXTERNAL_WINDOW_D", 7))},
        "kg_sig": kg_sig, "cache_key": key,
        "derived_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


def derive_metric_set(kg, query, partial, event_scan, *, cache_sig="",
                      measure_window=None, measured_receipts=None, deadline_ts=None):
    """Derive the 4-metric SET: north-star MAIN + up-to-N SUPPORTING (internal, menu-locked) + 1
    EXTERNAL (grounded definition; the server fills its value in-process). Returns the north-star
    object with a nested `metric_set` — top-level fields STAY the north-star (backward compatible) —
    or None when no north-star is derivable. Best-effort per slot; a failing slot never sinks the rest."""
    if not getattr(config, "METRIC_DERIVE", True):
        return None
    if not getattr(config, "METRIC_SET_ENABLE", True):     # flag off → byte-identical single metric
        return derive_tracking_metric(kg, query, partial, event_scan, cache_sig=cache_sig,
                                      measure_window=measure_window, measured_receipts=measured_receipts)
    # Same cache-safety invariant as the single-metric path.
    integrations, window, menu = _scope_and_menu(query, partial, event_scan, measure_window)
    if not menu:
        # NO business-event funnel → the grounded VOLUME-of-related-records fallback (lower is better), so
        # a ticket/complaint problem still gets a trackable North-Star. Returned as a bare north-star (no
        # supporting/external slots — those need the event menu the volume fallback doesn't have).
        _rc0 = (partial or {}).get("root_cause") or ""
        return _volume_fallback_metric(query, partial, event_scan, measure_window,
                                       _cache_key(query, cache_sig, _rc0), cache_sig)
    root_cause = (partial or {}).get("root_cause") or ""
    n_supp = int(getattr(config, "METRIC_SUPPORTING_COUNT", 2))
    ext_src = str(getattr(config, "METRIC_EXTERNAL_SOURCE", "scrape"))
    skey = _cache_key(query, f"{cache_sig}|setv2|{n_supp}|{ext_src}", root_cause)
    if getattr(config, "METRIC_CACHE", True):
        cached = _cache_get(skey, prefix="metricset")
        if cached is not None:
            return cached

    # ── north-star (identical pick to the single-metric path) ──
    ns_metric, ns_spec = _derive_one(None, query, partial, menu, window, integrations, skey,
                                     cache_sig, role="northstar", slot_id="main")
    if not ns_metric:
        # The menu existed but produced nothing usable (an all-NEUTRAL funnel makes _fallback_spec
        # return None, or the pick was off-menu and every candidate failed to compute). Fall back to
        # the SAME grounded record-volume North-Star the no-menu branch uses rather than shipping the
        # PM no metric at all — an honest count they can watch shrink beats an empty Measure tab.
        # scope=menu.keys(): stay on the resolved TELEMETRY, never fall back to the jury's survivor
        # documents (the invariant _scope_and_menu enforces).
        return _volume_fallback_metric(query, partial, event_scan, measure_window,
                                       _cache_key(query, cache_sig, root_cause), cache_sig,
                                       scope=list(menu.keys()))

    # ── supporting (LLM pick → validate → dedup → grounded fallback pad; never fabricated) ──
    supp_metrics, supp_specs = [], []
    try:
        picked = _pick_supporting(query, partial, menu, ns_metric, n_supp)
        distinct = _dedup_specs(ns_spec, [s for s in picked if _valid_spec(s, menu)])[:n_supp]
        if len(distinct) < n_supp:
            distinct += _fallback_supporting(menu, [ns_spec] + distinct, n_supp - len(distinct))
        for i, s in enumerate(distinct[:n_supp]):
            m, sp = _derive_one(s, query, partial, menu, window, integrations, skey, cache_sig,
                                role="supporting", slot_id=f"support_{i}")
            if m:
                supp_metrics.append(m)
                supp_specs.append(sp)
    except Exception as e:
        print("[metric] supporting derive failed:", str(e)[:120])

    # ── deltas: value_after vs value_before, grounded from the incident BEFORE window (one extra
    # menu enumeration shared across all internal slots).
    # BUDGET-AWARE (2026-07-26): this second enumeration is the single most expensive OPTIONAL step
    # in the derivation, and when the sidecar ran out of time here the ENTIRE metric set was
    # abandoned — so a cosmetic "how it moved" annotation was costing the initiative its whole
    # Measure baseline. Skip it when the caller's deadline is close; `_apply_delta` simply doesn't
    # run and every metric value/formula/receipt is unchanged. ──
    try:
        before_pair = (window or {}).get("before") if isinstance(window, dict) else None
        _delta_on = getattr(config, "METRIC_DELTA_ENABLE", True)
        _runway = (deadline_ts - time.time()) if deadline_ts else float("inf")
        if _delta_on and _runway < float(getattr(config, "METRIC_DELTA_MIN_SEC", 35.0)):
            print(f"[metric] delta skipped — {_runway:.0f}s left; keeping the metric set instead.")
            _delta_on = False
        if _delta_on and before_pair and len(before_pair) == 2 and before_pair[0] and before_pair[1]:
            menu_before = enumerate_menu(integrations, _window_filters({"after": before_pair}))
            _apply_delta(ns_metric, ns_spec, menu_before, window)
            for m, sp in zip(supp_metrics, supp_specs):
                _apply_delta(m, sp, menu_before, window)
    except Exception as e:
        print("[metric] delta compute failed:", str(e)[:120])

    # ── external (definition only; the server fills the value in-process) ──
    external = None
    try:
        external = _external_slot(query, partial, window, skey, cache_sig)
    except Exception as e:
        print("[metric] external slot failed:", str(e)[:120])

    # ── attach the set (northstar COPY without metric_set to avoid a self-referential cycle) ──
    ns_copy = {k: v for k, v in ns_metric.items() if k != "metric_set"}
    ns_metric["metric_set"] = {
        "version": 2,
        "northstar": ns_copy,
        "supporting": supp_metrics,
        "external": external,
        "partial": len(supp_metrics) < n_supp,
    }
    if getattr(config, "METRIC_CACHE", True):
        _cache_put(skey, ns_metric, prefix="metricset")
    return ns_metric
