"""build.py — assemble the full ReportSpec for an initiative (deterministic).

`build_report(initiative, frozen_result, prior_report, with_narrative) -> report dict`

The report = the FROZEN investigation half (reused verbatim across regenerates) + the
LIVE initiative half (rebuilt from the current doc on every regenerate, so "Update
report" folds in new solution/statement clusters, hypotheses, evidence, and measure
readings) + an optional AI executive-summary narrative (prepended, best-effort).

Everything except the narrative is PURE/deterministic and reuses the R12 report
composer's contract helpers (brain/read/report/contract.py) so every block/section
shape matches what the frontend ReportView already renders. Nothing is fabricated —
each value traces to a real field of the investigation `result` or the initiative doc.

The returned object:
  {
    "meta": {initiative_id, human_id, name, generated_at, regenerated_at, version,
             archetype, source_thread_id, confidence, confidence_pct, has_narrative,
             section_count, status},
    "investigation": <frozen investigation ReportSpec {archetype, coverage, sections}>,
    "spec":          <the FULL ReportSpec fed verbatim to <ReportView report=spec/>>,
  }
"""

from datetime import datetime, timezone

from brain.read.report import contract as C
from brain.read.report.composer import compose as _compose_investigation


# ── premium document section ORDER (banking "initiating-coverage" flow) ───────────
# Investigation ids are the composer's; the *-live ids are this module's. Any id not
# listed sorts to the end (stable), so a new composer section still renders.
_ORDER = [
    "exec-summary",                                   # AI narrative (prepended)
    "verdict-sticky", "verdict-headline", "tldr",     # the answer
    "problem-statement",                              # live
    "kpis",                                           # impact glance
    "tracking-metric",                                # live — North-Star
    "measure-trend",                                  # live — baseline & growth
    "timeline", "causal", "evidence",                 # investigation analysis
    "territory-eng", "territory-observability",
    "territory-analytics", "territory-finance", "territory-voice",
    "impact",
    "hypotheses",                                     # live — ledger
    "solutions",                                      # live — decision
    "clusters", "source-mix",                         # live — correlated signals
    "attached-files",                                 # live — evidence files
    "ruled-out", "caveats", "actions",                # investigation honesty + next steps
    "coverage", "appendix",                           # sources + methodology
]
_ORDER_INDEX = {sid: i for i, sid in enumerate(_ORDER)}


def _iso_now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _num(v, d=0):
    if isinstance(v, bool):
        return d
    if isinstance(v, (int, float)):
        return v
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def _s(v):
    """A clean display string for an arbitrary scalar/dict value."""
    if v is None:
        return ""
    if isinstance(v, dict):
        start, end = v.get("start") or v.get("from"), v.get("end") or v.get("to")
        if start or end:
            return f"{start or '?'} → {end or 'now'}"
        return ""
    return str(v).strip()


# ── LIVE initiative sections (rebuilt from the current doc on every regenerate) ───

def _sec_problem_statement(it):
    ps = it.get("problem_statement")
    if not isinstance(ps, dict):
        return None
    parts = []
    for key, label in (("what", "What"), ("who", "Who"), ("when", "When"), ("impact", "Impact")):
        val = _s(ps.get(key))
        if val:
            parts.append(f"**{label}.** {val}")
    if not parts and _s(ps.get("text")):
        parts.append(_s(ps.get("text")))
    if not parts:
        return None
    blk = C.block("problem-statement-body", "prose", text="\n\n".join(parts), layer=1)
    return C.section("problem-statement", "prose", "Problem statement", [blk], layer=1,
                     reason="The framed problem this initiative addresses.")


def _map_assessment(raw):
    a = (raw or "").strip().lower()
    if a in ("ruled_out", "ruled-out", "refuted", "rejected", "disproven", "disproved", "false"):
        return "ruled_out"
    if a in ("likely", "primary", "confirmed", "supported", "strong", "proven", "true", "high"):
        return "likely"
    return "possible"


def _sec_hypotheses(it):
    hyps = it.get("hypotheses") or it.get("hypotheses_src") or []
    if not isinstance(hyps, list) or not hyps:
        return None
    primary = it.get("primary_hyp_id") or ""
    items = []
    for i, h in enumerate(hyps):
        if not isinstance(h, dict):
            continue
        stmt = _s(h.get("statement") or h.get("text") or h.get("title"))
        if not stmt:
            continue
        is_primary = bool(h.get("id") and h.get("id") == primary)
        assess = "likely" if is_primary else _map_assessment(h.get("assessment") or h.get("verdict") or h.get("status"))
        why = _s(h.get("rationale") or h.get("reasoning") or h.get("detail") or h.get("why"))
        ef, ea = h.get("evidence_for_n"), h.get("evidence_against_n")
        counts = []
        if isinstance(ef, (int, float)):
            counts.append(f"{int(ef)} supporting")
        if isinstance(ea, (int, float)):
            counts.append(f"{int(ea)} countering")
        if counts:
            why = (why + " " if why else "") + "(" + " · ".join(counts) + " signals)"
        items.append({
            "hypothesis": stmt + (" — primary" if is_primary else ""),
            "assessment": assess,
            "why": why,
            "evidence_for": [], "evidence_against": [],
        })
    if not items:
        return None
    blk = C.block("hypotheses-list", "ruled_out", title="Hypotheses & assessment", items=items, layer=1)
    return C.section("hypotheses", "ruled_out", "Hypotheses & assessment", [blk], layer=1,
                     reason="Every hypothesis the investigation raised, with its current standing and evidence weight.")


def _sec_solutions(it):
    sols = it.get("solutions") or it.get("solutions_src") or []
    if not isinstance(sols, list) or not sols:
        return None
    current = it.get("current_solution_id") or ""
    blocks = [C.block("solutions-intro", "prose",
                      text="The candidate resolutions evaluated for this initiative, strongest first. "
                           "The selected direction is marked.", layer=1)]
    for i, s in enumerate(sols):
        if not isinstance(s, dict):
            continue
        stmt = _s(s.get("statement") or s.get("title")) or f"Solution {i + 1}"
        detail = _s(s.get("detail") or s.get("body") or s.get("rationale"))
        is_cur = bool(s.get("id") and s.get("id") == current)
        head = ("✓ " if is_cur else "") + stmt + (" — selected" if is_cur else "")
        body = detail or stmt
        atts = s.get("attachments")
        if isinstance(atts, list) and atts:
            # a shipped report says "1 supporting signal", never "1 signal(s)" — the rest of
            # this pipeline already pluralises properly (see report/coverage.py)
            body = body + f"\n\n**{len(atts)} supporting signal{'' if len(atts) == 1 else 's'} attached.**"
        blocks.append(C.block(f"solution-{i}", "prose", title=head, text=body, layer=1))
    if len(blocks) < 2:
        return None
    return C.section("solutions", "prose", "Solutions & decision", blocks, layer=1,
                     reason="The decided direction and the alternatives weighed to get there.")


def _sec_tracking_metric(it):
    tm = it.get("tracking_metric")
    if not isinstance(tm, dict) or not tm.get("metric_name"):
        return None
    blocks = []
    kpis = [C.kpi(_s(tm.get("metric_name")) or "North-star",
                  _s(tm.get("value_display")) or _s(tm.get("value")) or "—",
                  intent="neutral")]
    ms = tm.get("metric_set") if isinstance(tm.get("metric_set"), dict) else {}
    for m in (ms.get("supporting") or [])[:3]:
        if isinstance(m, dict) and m.get("metric_name"):
            kpis.append(C.kpi(_s(m.get("metric_name")),
                              _s(m.get("value_display")) or _s(m.get("value")) or "—", intent="neutral"))
    blocks.append(C.block("tm-kpis", "kpi_row", kpis=kpis, layer=1))
    lines = []
    if _s(tm.get("definition")):
        lines.append(_s(tm.get("definition")))
    if _s(tm.get("formula")):
        lines.append(f"**Formula.** `{_s(tm.get('formula'))}`")
    num = tm.get("numerator") if isinstance(tm.get("numerator"), dict) else {}
    den = tm.get("denominator") if isinstance(tm.get("denominator"), dict) else {}
    if num.get("count") is not None or den.get("count") is not None:
        lines.append(f"**Computed.** numerator = {num.get('count')} · denominator = {den.get('count')}")
    if _s(tm.get("direction")):
        lines.append(f"**Target direction.** {_s(tm.get('direction'))}")
    if _s(tm.get("window")):
        lines.append(f"**Window.** {_s(tm.get('window'))}")
    if _s(tm.get("derivation_reasoning")):
        lines.append(_s(tm.get("derivation_reasoning")))
    if lines:
        blocks.append(C.block("tm-detail", "prose", title="How this metric is defined",
                              text="\n\n".join(lines), layer=1))
    return C.section("tracking-metric", "kpi_row", "North-star tracking metric", blocks, layer=1,
                     reason="The single metric this initiative moves — its math and current reading.")


def _sec_measure(it):
    m = it.get("measure")
    if not isinstance(m, dict) or not m.get("locked"):
        return None
    slots = m.get("metrics") if isinstance(m.get("metrics"), list) else []
    main = None
    for s in slots:
        if isinstance(s, dict) and (s.get("role") == "northstar" or s.get("slot_id") == "main"):
            main = s
            break
    if not main and slots and isinstance(slots[0], dict):
        main = slots[0]
    if not main and isinstance(m.get("metric"), dict):
        main = {"metric": m.get("metric"), "baseline": m.get("baseline") or {}, "snapshots": m.get("snapshots") or []}
    if not isinstance(main, dict):
        return None
    baseline = main.get("baseline") if isinstance(main.get("baseline"), dict) else {}
    snaps = [s for s in (main.get("snapshots") or []) if isinstance(s, dict)]
    blocks = []
    kpis = [C.kpi("Baseline", _s(baseline.get("value_display")) or _s(baseline.get("value")) or "—", intent="neutral")]
    if snaps:
        latest = snaps[-1]
        delta = latest.get("delta_from_baseline")
        kpis.append(C.kpi("Latest", _s(latest.get("value_display")) or _s(latest.get("value")) or "—",
                          delta=delta if isinstance(delta, (int, float)) else None, intent="neutral"))
    kpis.append(C.kpi("Readings", len(snaps), intent="neutral"))
    blocks.append(C.block("measure-kpis", "kpi_row", kpis=kpis, layer=1))
    series = []
    if baseline.get("value") is not None:
        series.append({"time": _s(baseline.get("at")) or "Baseline", "value": _num(baseline.get("value"))})
    for s in snaps:
        if s.get("value") is not None:
            series.append({"time": _s(s.get("at")), "value": _num(s.get("value"))})
    if len(series) >= 2:
        y_label = _s((main.get("metric") or {}).get("metric_name")) or "Value"
        blocks.append(C.chart_block("measure-trend-chart", type="area",
                                    data={"series": series, "y_label": y_label},
                                    data_shape="[time,value]", encoding={"x": "time", "y": "value"},
                                    alternatives=["line", "step", "table"], layer=1))
    status = _s(m.get("status")) or "tracking"
    return C.section("measure-trend", "chart", "Measure — baseline & trend", blocks, layer=1,
                     reason=f"The locked metric's baseline and its growth since ({status}).")


def _sec_clusters(it):
    cl = it.get("clusters")
    if not isinstance(cl, list) or not cl:
        return None
    lines = []
    for c in cl:
        if not isinstance(c, dict):
            continue
        title = _s(c.get("title") or c.get("label") or c.get("name")) or "Cluster"
        n = (c.get("size") or c.get("count")
             or len(c.get("signal_ids") or []) or len(c.get("members") or []))
        related = c.get("related")
        tag = " · related" if related is True else (" · unrelated" if related is False else "")
        _n = int(_num(n))
        lines.append(f"- **{title}** — {_n} signal{'' if _n == 1 else 's'}{tag}")
    if not lines:
        return None
    blk = C.block("clusters-list", "prose", text="\n".join(lines), layer=1)
    return C.section("clusters", "prose", "Correlated signal clusters", [blk], layer=1,
                     reason="The grouped signals the investigation clustered as related to this problem.")


def _sec_source_mix(it):
    sm = it.get("source_mix")
    if not isinstance(sm, list):
        return None
    series = []
    for m in sm:
        if isinstance(m, dict) and m.get("integration"):
            series.append({"category": _s(m.get("integration")), "value": _num(m.get("total"))})
    series = [s for s in series if s["value"]]
    if len(series) < 2:
        return None
    blk = C.chart_block("source-mix-chart", type="bar", data={"series": series},
                        data_shape="[category,value]",
                        encoding={"x": "category", "y": "value", "color": "category"},
                        alternatives=["column", "lollipop", "table"], layer=1)
    return C.section("source-mix", "chart", "Signal coverage by source", [blk], layer=1,
                     reason="How the analyzed signals break down across the connected tools.")


def _sec_files(it, target=None):
    iid = it.get("id")
    if not iid:
        return None
    try:
        from initiatives import files as _files
        docs = _files.list_files(iid, target=target) or []
    except Exception:
        docs = []
    lines = []
    for f in docs[:20]:
        if not isinstance(f, dict):
            continue
        name = _s(f.get("name") or f.get("title")) or "File"
        ex = _s(f.get("excerpt") or f.get("preview"))
        lines.append(f"- **{name}**" + (f" — {ex[:180]}" if ex else ""))
    if not lines:
        return None
    blk = C.block("files-list", "prose", text="\n".join(lines), layer=1)
    return C.section("attached-files", "prose", "Attached evidence files", [blk], layer=1,
                     reason="The documents the PM attached as additional evidence.")


def _live_sections(it, target=None):
    """All the initiative-state sections, in build order (Nones dropped)."""
    out = [
        _sec_problem_statement(it),
        _sec_tracking_metric(it),
        _sec_measure(it),
        _sec_hypotheses(it),
        _sec_solutions(it),
        _sec_clusters(it),
        _sec_source_mix(it),
        _sec_files(it, target=target),
    ]
    return [s for s in out if s is not None]


# ── the FROZEN investigation half ─────────────────────────────────────────────────

def _investigation_from_snapshot(it):
    """Legacy fallback: no investigation result on hand → synth a verdict + KPI section
    from the initiative's own snapshot so a report is never empty."""
    snap = it.get("snapshot") if isinstance(it.get("snapshot"), dict) else {}
    root = _s(snap.get("root_cause")) or _s(it.get("name"))
    sections = []
    if root:
        # No assessment yet (manual initiative, no signals) => no confidence badge on the verdict.
        # Inventing "medium" here put a confident-looking label on a report backed by nothing.
        conf = (C.confidence(it.get("confidence"),
                             score=(_num(it.get("confidence_pct")) / 100.0)
                             if it.get("confidence_pct") else None)
                if it.get("confidence") else None)
        primary = _s(snap.get("primary_hypothesis"))
        text = primary or _s(snap.get("query")) or root
        blk = C.block("verdict-prose", "prose", title=root, text=text, headline=root,
                      role="verdict", confidence=conf, layer=1)
        sections.append(C.section("verdict-sticky", "verdict", "Verdict", [blk], layer=1,
                                  confidence=conf, reason="The initiative's grounded finding."))
    ev = snap.get("events") if isinstance(snap.get("events"), dict) else {}
    kpis = []
    if ev.get("total") is not None:
        kpis.append(C.kpi("Events analyzed", int(_num(ev.get("total"))), intent="neutral"))
    if ev.get("failed"):
        kpis.append(C.kpi("Failures", int(_num(ev.get("failed"))), intent="bad"))
    if ev.get("succeeded"):
        kpis.append(C.kpi("Successes", int(_num(ev.get("succeeded"))), intent="good"))
    if it.get("signals"):
        kpis.append(C.kpi("Grounded signals", int(_num(it.get("signals"))), intent="neutral"))
    if kpis:
        sections.append(C.section("kpis", "kpi_row", "Impact at a glance",
                                  [C.block("kpis", "kpi_row", kpis=kpis, layer=1)], layer=1,
                                  reason="Headline counts from the initiative."))
    return {"archetype": "initiative", "coverage": _coverage_from_initiative(it), "sections": sections}


def _coverage_from_initiative(it):
    sm = it.get("source_mix") if isinstance(it.get("source_mix"), list) else []
    contributed = []
    for m in sm:
        if isinstance(m, dict) and m.get("integration"):
            contributed.append({"integration": _s(m.get("integration")), "count": int(_num(m.get("total"))),
                                "streams": [], "reasons": []})
    trust = f"{len(contributed)} of 18 sources contributed to this initiative." if contributed else ""
    return {"total_tools": 18, "contributed": contributed, "empty": [], "trust_line": trust}


def _investigation_spec(it, frozen_result, prior_report):
    """The frozen investigation ReportSpec. Reused verbatim on regenerate (a snapshot of
    the original investigation, which never changes); freshly composed at create; a
    snapshot-derived fallback for legacy initiatives that predate report shipping."""
    if isinstance(prior_report, dict):
        inv = prior_report.get("investigation")
        if isinstance(inv, dict) and inv.get("sections"):
            return inv
    if isinstance(frozen_result, dict):
        rep = frozen_result.get("report")
        if isinstance(rep, dict) and rep.get("sections"):
            return rep
        try:
            spec = _compose_investigation(frozen_result)
            if isinstance(spec, dict) and spec.get("sections"):
                return spec
        except Exception as e:
            print("[reports] investigation compose failed (fallback to snapshot):", e)
    return _investigation_from_snapshot(it)


def _order_sections(sections):
    """Stable premium ordering by section id (unknown ids keep composer order, at the end)."""
    return sorted(
        [s for s in sections if isinstance(s, dict)],
        key=lambda s: _ORDER_INDEX.get(s.get("id"), len(_ORDER) + 1),
    )


# ── public entry point ────────────────────────────────────────────────────────────

def build_report(initiative, frozen_result=None, prior_report=None, with_narrative=True,
                 target=None, now=None, new_revision=False):
    """Assemble the full report for an initiative. Deterministic except the optional,
    best-effort AI narrative pass. Returns {meta, investigation, spec}.

    new_revision — True only for an explicit user "Update report". The version bumps then;
    the auto-build's sync + narrative-enrich passes (new_revision=False) are the SAME initial
    generation, so they stay version 1 and leave regenerated_at unset."""
    it = initiative or {}
    now = now or _iso_now()

    investigation = _investigation_spec(it, frozen_result, prior_report)
    inv_sections = [s for s in (investigation.get("sections") or []) if isinstance(s, dict)]
    live = _live_sections(it, target=target)
    sections = _order_sections(inv_sections + live)

    archetype = investigation.get("archetype") or "initiative"
    coverage = investigation.get("coverage") or _coverage_from_initiative(it)
    spec = {"archetype": archetype, "coverage": coverage, "sections": sections}

    has_narrative = False
    if with_narrative:
        try:
            from . import narrative as _nar
            exec_sec = _nar.executive_summary(it, spec)
            if exec_sec:
                spec["sections"] = [exec_sec] + spec["sections"]
                has_narrative = True
        except Exception as e:
            print("[reports] narrative pass failed (non-fatal):", e)

    prior_meta = (prior_report or {}).get("meta") if isinstance(prior_report, dict) else {}
    prior_meta = prior_meta if isinstance(prior_meta, dict) else {}
    prior_version = int(_num(prior_meta.get("version")))
    had_prior = bool(prior_meta.get("generated_at"))
    version = (prior_version + 1) if new_revision else (prior_version or 1)
    regenerated_at = now if (new_revision and had_prior) else prior_meta.get("regenerated_at")

    meta = {
        "initiative_id": it.get("id") or "",
        "human_id": it.get("human_id") or "",
        "name": it.get("name") or "",
        "product_name": it.get("product_name") or "",
        "generated_at": prior_meta.get("generated_at") or now,
        "regenerated_at": regenerated_at,
        "version": version,
        "archetype": archetype,
        "source_thread_id": (it.get("source") or {}).get("thread_id") or "",
        # An initiative with no assessment (manual, no signals yet) must NOT be reported as
        # "medium / 0%" — that is a fabricated signal. Ship it absent and let the renderers
        # show an honest "not yet assessed".
        "confidence": it.get("confidence") or None,
        "confidence_pct": (int(_num(it.get("confidence_pct")))
                           if it.get("confidence_pct") is not None else None),
        "impact": it.get("impact") or "medium",
        "category": it.get("category") or "",
        "signals": int(_num(it.get("signals"))),
        "owner": it.get("owner") if isinstance(it.get("owner"), dict) else {},
        "has_narrative": has_narrative,
        "section_count": len(spec["sections"]),
        "status": "ready",
    }
    return {"meta": meta, "investigation": investigation, "spec": spec}
