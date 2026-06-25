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
    basis = f"{_norm(query)}|{kg_sig}|{_norm(root_cause)}|{getattr(config, 'METRIC_MODEL', '')}"
    return hashlib.sha256(basis.encode()).hexdigest()[:24]


def _cache_get(key):
    try:
        p = os.path.join(_CACHE_DIR, f"metric_{key}.json")
        if os.path.exists(p):
            with open(p, encoding="utf-8") as f:
                return json.load(f)
    except Exception:
        return None
    return None


def _cache_put(key, val):
    try:
        os.makedirs(_CACHE_DIR, exist_ok=True)
        p = os.path.join(_CACHE_DIR, f"metric_{key}.json")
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
    that isn't the real field key)."""
    menu = {}
    for integ in integrations:
        base = {"integrations": [integ], **win_filters}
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
            "recipe": {"integrations": [integ], **win_filters},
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
def _compute(spec, menu, window):
    win_after = (window or {}).get("after") if isinstance(window, dict) else None
    integ_n = spec["numerator"]["integration"]
    num = _count_from_menu(menu, integ_n, spec["numerator"]["events"])
    if not num:
        return None
    out = {"numerator": {
        "integration": integ_n, "dim": num["dim"], "count": num["count"],
        "events": [r["value"] for r in num["rows"]], "rows": num["rows"], "capped": num["capped"],
        "recipe": {"integration": integ_n, "dim": num["dim"], "method": "breakdown_sum",
                   "values": [r["value"] for r in num["rows"]], "window": win_after}}}
    if spec["type"] == "count" or not spec.get("denominator"):
        out["denominator"] = None
        out["value"] = num["count"]
        return out
    integ_d = spec["denominator"]["integration"]
    den = _count_from_menu(menu, integ_d, spec["denominator"]["events"])
    if not den:
        return None
    out["denominator"] = {
        "integration": integ_d, "dim": den["dim"], "count": den["count"],
        "events": [r["value"] for r in den["rows"]], "rows": den["rows"], "capped": den["capped"],
        "recipe": {"integration": integ_d, "dim": den["dim"], "method": "breakdown_sum",
                   "values": [r["value"] for r in den["rows"]], "window": win_after}}
    out["value"] = round(num["count"] / den["count"], 4) if den["count"] else None
    return out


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


# ── ASSEMBLE: the full "see the math" object ──────────────────────────────────────────
def _assemble(spec, computed, window, integrations, suit, key, kg_sig):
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
    return {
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
        "candidate_integrations": list(integrations),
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


# ── entry point ───────────────────────────────────────────────────────────────────────
def derive_tracking_metric(kg, query, partial, event_scan, *, cache_sig="",
                           measure_window=None, measured_receipts=None):
    """Derive ONE grounded North-Star tracking metric for the diagnosed problem, computed at
    investigation time. Returns the metric object (see _assemble) or None. Never raises into
    the caller for an expected failure; the investigation result is unaffected either way."""
    if not getattr(config, "METRIC_DERIVE", True):
        return None
    root_cause = (partial or {}).get("root_cause") or ""
    key = _cache_key(query, cache_sig, root_cause)
    if getattr(config, "METRIC_CACHE", True):
        cached = _cache_get(key)
        if cached is not None:
            return cached

    frame = (partial or {}).get("evidence_frame") or {}
    # PREFER the integrations that carry real, outcome-classified EVENTS over time (the measurable
    # telemetry — mixpanel/stripe/posthog/…), highest event volume first. A North-Star metric must
    # be computed over ACTUAL events, NOT the survivor doc/ticket tools (confluence/jira/notion) that
    # merely DESCRIBE the incident (their "events" are wiki-page titles the outcome regex happens to
    # classify). Fall back to the survivor frame only when the investigation surfaced no telemetry.
    bio = [m for m in ((event_scan or {}).get("by_integration_outcome") or [])
           if isinstance(m, dict) and m.get("integration")
           and (int(m.get("success") or 0) + int(m.get("failure") or 0)) > 0]
    event_integs = [m["integration"] for m in sorted(bio, key=lambda m: -int(m.get("total") or 0))]
    frame_integs = [i for i in (frame.get("integrations") or []) if i]
    integrations = list(dict.fromkeys(event_integs or frame_integs))[: int(getattr(config, "MEASURE_MAX_INTEGRATIONS", 6))]
    if not integrations:
        return None

    window = measure_window or frame.get("window") or {}
    win_filters = _window_filters(window)

    try:
        menu = enumerate_menu(integrations, win_filters)
    except Exception as e:
        print("[metric] enumerate failed:", str(e)[:120])
        menu = {}
    if not menu:
        return None

    spec = _pick(query, partial, menu)
    if not _valid_spec(spec, menu):
        spec = _fallback_spec(menu)
    if not spec:
        return None

    try:
        computed = _compute(spec, menu, window)
    except Exception as e:
        print("[metric] compute failed:", str(e)[:120])
        computed = None
    if not computed and spec.get("_source") != "deterministic_fallback":   # retry once via fallback
        fb = _fallback_spec(menu)
        if fb:
            spec = fb
            try:
                computed = _compute(spec, menu, window)
            except Exception:
                computed = None
    if not computed:
        return None

    suit = _suitability(spec, computed, window)
    metric = _assemble(spec, computed, window, integrations, suit, key, cache_sig)
    if getattr(config, "METRIC_CACHE", True):
        _cache_put(key, metric)
    return metric
