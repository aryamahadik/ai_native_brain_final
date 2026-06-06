"""sections.py — section gating + fixed order (the LEAD owns this).

`build_sections(result, ctx) -> [Section]` calls every block / territory builder with
(result, ctx), wraps the returned Block | [Block] | None into a Section via
contract.section() with the right id/kind/title/reason/layer/provenance/confidence/
actions, gates each per the AGENT_BRIEF "Section order + gating" table, and drops any
section whose builders all returned None. The order is FIXED:

  verdict(sticky) → verdict(headline) → tldr → kpis → timeline → causal → evidence →
  territories(obs/analytics/finance/voice) → impact → ruled_out → caveats → actions →
  coverage → appendix

Every Section carries a `reason` string (WHY it exists for THIS query — auditability).
Pure code, deterministic, no LLM.
"""

from . import contract as C

# ── THE DISCLOSURE CONTRACT (single source of truth) ──────────────────────────
# Every section's progressive-disclosure layer, by IMPORTANCE, lives here — not
# scattered across the C.section() calls below. The frontend renders disclosure
# GENERICALLY off `layer` (L1 visible · L2 collapsed accordion · L3 toggle), so
# this map IS the contract:
#   L1 (default visible): kpis, causal, actions  — the case the analyst reads
#                         first (impact glance → how it connects → what to do).
#   L2 (collapsed accordion): timeline, evidence, every territory-*, impact,
#                         ruled-out, caveats, coverage — the supporting detail,
#                         one click away. The timeline lives here on purpose: at
#                         40+ timed events it dominated the answer when inline, so
#                         it folds into a dropdown the reader opens (presentation
#                         only — the timed events / pivots are unchanged).
#   L3 (toggle group): appendix — methodology/extras behind a single quiet button.
# The prose sections (verdict-sticky/headline, tldr) keep L1 but are SUPPRESSED on
# the frontend in chat (leadWithProse=false) since InvestigationAnswer already
# showed the prose — so their layer is moot, kept L1 for the standalone preview.
# Any section id not listed defaults to L2 (a safe "semi-important" middle).
SECTION_LAYERS = {
    # L1 — default visible
    "verdict-sticky": 1,
    "verdict-headline": 1,
    "tldr": 1,
    "kpis": 1,
    "causal": 1,
    "actions": 1,
    # L2 — collapsed accordion
    "timeline": 2,  # 40+ timed events → fold into a dropdown (presentation only)
    "evidence": 2,
    "territory-eng": 2,
    "territory-observability": 2,
    "territory-analytics": 2,
    "territory-finance": 2,
    "territory-voice": 2,
    "impact": 2,
    "ruled-out": 2,
    "caveats": 2,
    "coverage": 2,
    # L3 — toggle group
    "appendix": 3,
}

# Fallback layer for any section id not explicitly mapped above.
_DEFAULT_LAYER = 2


def layer_for(section_id):
    """The disclosure layer for a section id (the DISCLOSURE CONTRACT lookup).

    Centralized so the section builders never hardcode a layer inline — change the
    map above, not the call sites. Unknown ids fall back to L2 (semi-important).
    """
    return SECTION_LAYERS.get(section_id, _DEFAULT_LAYER)


# Block builders (each: build(result, ctx) -> Block | [Block] | None).
from .blocks.verdict import build as verdict_build
from .blocks.kpis import build as kpis_build
from .blocks.timeline import build as timeline_build
from .blocks.causal import build as causal_build
from .blocks.evidence import build as evidence_build
from .blocks.impact import build as impact_build
from .blocks.ruled_out import build as ruled_out_build

# Territory builders (each: build(result, ctx) -> Block | [Block] | None).
from .territories.eng import build as eng_build
from .territories.observability import build as observability_build
from .territories.analytics import build as analytics_build
from .territories.finance import build as finance_build
from .territories.voice import build as voice_build


def _as_blocks(out):
    """Normalize a builder return (Block | [Block] | None) into a clean [Block]."""
    if out is None:
        return []
    if isinstance(out, list):
        return [b for b in out if b is not None]
    return [out]


def _territory_blocks(out):
    """Normalize a TERRITORY builder return into a clean [Block].

    The four territory builders return three different shapes (each owns its file):
      - voice.py        → [Block]                              (already a block list)
      - observability /
        finance.py      → {"title", "blocks", "territory"}     (a panel-wrapper dict)
      - analytics.py    → a Section dict from contract.section (carries "blocks")
    A Section/panel dict is NOT itself a Block — feeding it whole into a section would
    yield a block with no id/kind/chart. So when the return is a dict that carries an
    inner ``blocks`` list, unwrap to that list; otherwise fall back to _as_blocks
    (a bare Block or [Block]). Always returns a flat [Block] (Nones dropped).
    """
    if out is None:
        return []
    if isinstance(out, list):
        return [b for b in out if b is not None]
    if isinstance(out, dict) and isinstance(out.get("blocks"), list):
        # panel/section wrapper → its grounded inner blocks
        return [b for b in out["blocks"] if b is not None]
    return [out]


def _timed_event_count(result):
    """How many timeline events carry a real timestamp (gating for the timeline section)."""
    return sum(1 for e in C.safe(result.get("timeline"))
               if isinstance(e, dict) and e.get("time"))


def _causal_ok(result):
    """Causal section gate: a graph_chain with ≥2 hops, OR a subgraph with ≥3 connected nodes."""
    for ch in C.safe(result.get("graph_chains")):
        if isinstance(ch, dict) and len(C.safe(ch.get("hops"))) >= 2:
            return True
    sub = result.get("subgraph") or {}
    edges = C.safe(sub.get("edges"))
    if not edges:
        return False
    connected = set()
    for e in edges:
        if not isinstance(e, dict):
            continue
        if e.get("from"):
            connected.add(e["from"])
        if e.get("to"):
            connected.add(e["to"])
    return len(connected) >= 3


def _has_impact_data(result):
    """Impact section gate: events has version_breakdown | by_event_name | top_errors."""
    ev = result.get("events") or {}
    return bool(C.safe(ev.get("version_breakdown")) or C.safe(ev.get("by_event_name"))
                or C.safe(ev.get("top_errors")))


def _kpis_ok(result):
    """KPI section gate: events.total_events > 0 OR a money/stripe signal is in scope."""
    ev = result.get("events") or {}
    total = ev.get("total_events")
    # Coerce defensively — total_events is an int in real output, but a stray str/None
    # must not crash the whole composer on a raw `> 0` (mirrors the _num() guards the
    # kpis/impact builders already use).
    if isinstance(total, bool):
        total = 0
    elif not isinstance(total, (int, float)):
        try:
            total = float(total)
        except (TypeError, ValueError):
            total = 0
    if total > 0:
        return True
    return "stripe" in (result.get("_ctx_scoped_tools") or set())


def build_sections(result, ctx):
    """Build the ordered, gated list of Sections. Returns [Section] (Nones dropped)."""
    result = result or {}
    ctx = ctx or {}
    scoped = ctx.get("scoped_tools") or set()
    deploy_markers = ctx.get("deploy_markers") or []
    conf = ctx.get("conf")  # confidence dict the composer built once
    plan = result.get("integration_plan") or {}
    section_actions = ((ctx.get("coverage") or {}) and (ctx.get("actions") or {})) or {}
    # `actions` is delivered via ctx (composer builds it once); section_actions keyed by id.
    sect_acts = (ctx.get("actions") or {}).get("section_actions", {})

    sections = []

    def add(sec):
        if sec is not None:
            sections.append(sec)

    # ── 0/1 verdict lead — DISTRIBUTE the blocks (verdict_build emits a
    #     role=verdict prose [hero line + narrative] AND a role=tldr bullet
    #     block). The old code dumped BOTH into three sections, so the answer
    #     rendered three times. Split: the verdict prose leads; the bullets are
    #     the TL;DR. The redundant "headline" restatement is dropped.
    vblocks = _as_blocks(verdict_build(result, ctx))
    verdict_blocks = [b for b in vblocks if (b or {}).get("role") != "tldr"]
    tldr_blocks = [b for b in vblocks if (b or {}).get("role") == "tldr"]

    add(C.section(
        "verdict-sticky", "verdict",
        title="Verdict", blocks=(verdict_blocks or vblocks), layer=layer_for("verdict-sticky"),
        reason="Every investigation leads with its grounded answer.",
        confidence=conf, provenance=[plan.get("primary")] if plan.get("primary") else None,
        actions=sect_acts.get("verdict-sticky"),
    ))

    # ── 1 tldr — the scannable bullets only (when present) ─────────────────────
    if tldr_blocks:
        add(C.section(
            "tldr", "prose",
            title="TL;DR", blocks=tldr_blocks, layer=layer_for("tldr"),
            reason="A one-glance summary before the detail.",
            actions=sect_acts.get("tldr"),
        ))

    # ── 3 kpis — events.total_events>0 OR $ ───────────────────────────────────
    if _kpis_ok(result):
        add(C.section(
            "kpis", "kpi_row",
            title="Impact at a glance", blocks=_as_blocks(kpis_build(result, ctx)),
            layer=layer_for("kpis"), reason="Headline metrics quantify the impact.",
            provenance=plan.get("telemetry_tools"),
            actions=sect_acts.get("kpis"),
        ))

    # ── 4 timeline — ≥2 timed events ──────────────────────────────────────────
    if _timed_event_count(result) >= 2:
        add(C.section(
            "timeline", "timeline",
            title="Timeline", blocks=_as_blocks(timeline_build(result, ctx)),
            layer=layer_for("timeline"),
            reason="Ordering the events pins down when the regression began.",
            actions=sect_acts.get("timeline"),
        ))

    # ── 5 causal — graph_chains w/ ≥2 hops OR subgraph ≥3 connected ────────────
    if _causal_ok(result):
        add(C.section(
            "causal", "causal_chain",
            title="How it connects", blocks=_as_blocks(causal_build(result, ctx)),
            layer=layer_for("causal"),
            reason="The evidence graph links the change to the failures.",
            actions=sect_acts.get("causal"),
        ))

    # ── 6 evidence — len(evidence_chain) ≥ 1 ──────────────────────────────────
    if len(C.safe(result.get("evidence_chain"))) >= 1:
        add(C.section(
            "evidence", "evidence_table",
            title="Evidence", blocks=_as_blocks(evidence_build(result, ctx)),
            layer=layer_for("evidence"),
            reason="Each claim is shown with its source and entailment check.",
            actions=sect_acts.get("evidence"),
        ))

    # ── 7 territories — one per territory with scoped data ─────────────────────
    # obs gated on error_tools∩scope, analytics on telemetry_tools∩scope,
    # finance on 'stripe' scoped, voice on voice_tools∩scope.
    def _scoped(tools):
        return bool(set(C.safe(tools)) & set(scoped))

    # Each entry: (id, territory, title, builder, gate_open, reason, prov_tools).
    # `prov_tools` = the territory's tool-set; the section's provenance is grounded
    # as prov_tools ∩ scoped (the tools that actually fed it) when the builder does
    # not supply its own provenance (the list-returning builders: eng/obs/voice).
    territory_specs = [
        # Eng first: in the detective order the CHANGE comes before the symptom.
        ("territory-eng", "eng", "What changed",
         eng_build, _scoped(plan.get("change_tools")),
         "Code and work-item changes from the change tools in scope.",
         C.safe(plan.get("change_tools"))),
        ("territory-observability", "observability", "Observability",
         observability_build, _scoped(plan.get("error_tools")),
         "Error and event telemetry from the monitoring tools in scope.",
         C.safe(plan.get("error_tools")) or ["datadog", "sentry"]),
        ("territory-analytics", "analytics", "Product analytics",
         analytics_build, _scoped(plan.get("telemetry_tools")),
         "Behavioral funnel and cohort data from the analytics tools in scope.",
         ["amplitude", "mixpanel", "posthog"]),
        ("territory-finance", "finance", "Revenue impact",
         finance_build, "stripe" in scoped,
         "Failed-charge and decline data from Stripe.",
         ["stripe"]),
        ("territory-voice", "voice", "Voice of customer",
         voice_build, _scoped(plan.get("voice_tools")),
         "Ticket and message volume from the support tools in scope.",
         C.safe(plan.get("voice_tools"))),
    ]
    for sid, terr, title, builder, gate, reason, prov_tools in territory_specs:
        if not gate:
            continue
        out = builder(result, ctx)
        t_blocks = _territory_blocks(out)
        if not t_blocks:
            # Gate was open but the builder found nothing grounded → no section (O1).
            continue
        # If the builder returned a panel/section wrapper, honor its own title /
        # provenance / confidence so the wrapper metadata isn't lost on unwrap.
        t_title = title
        t_prov = None
        t_conf = conf
        if isinstance(out, dict):
            t_title = out.get("title") or title
            t_prov = out.get("provenance")
            if out.get("confidence") is not None:
                t_conf = out.get("confidence")
        # Grounded provenance fallback: the territory's tools that are actually in
        # scope (order-stable). Only when the builder didn't supply its own.
        if not t_prov:
            t_prov = [t for t in prov_tools if t in scoped]
        add(C.section(
            sid, "chart", title=t_title, blocks=t_blocks,
            layer=layer_for(sid), territory=terr, reason=reason,
            provenance=t_prov, confidence=t_conf,
            actions=sect_acts.get(sid),
        ))

    # ── 8 impact — events has version_breakdown|by_event_name|top_errors ──────
    if _has_impact_data(result):
        add(C.section(
            "impact", "chart",
            title="Measured impact", blocks=_as_blocks(impact_build(result, ctx)),
            layer=layer_for("impact"), reason="Charts quantify who and what was affected.",
            provenance=plan.get("telemetry_tools"),
            actions=sect_acts.get("impact"),
        ))

    # ── 9 ruled_out — len(ruled_out)≥1 OR ≥2 hypotheses ───────────────────────
    # ruled_out_build returns [ruled_out_block_or_None, caveats_block]; the ruled-out
    # section takes ONLY the ruled_out-kind block (the caveats-kind block is routed to
    # the caveats section below). Without this filter the caveats block leaks in here.
    if len(C.safe(result.get("ruled_out"))) >= 1 or len(C.safe(result.get("hypotheses"))) >= 2:
        ro_blocks = [b for b in _as_blocks(ruled_out_build(result, ctx))
                     if b and b.get("kind") != "caveats"]
        add(C.section(
            "ruled-out", "ruled_out",
            title="Ruled out", blocks=ro_blocks,
            layer=layer_for("ruled-out"),
            reason="Showing the discarded theories proves the conclusion was tested.",
            actions=sect_acts.get("ruled-out"),
        ))

    # ── 10 caveats — always (honest) ──────────────────────────────────────────
    # ruled_out_build may emit BOTH a ruled_out block and a caveats block; the
    # caveats section reuses the caveats-kind blocks it returns.
    cav_blocks = [b for b in _as_blocks(ruled_out_build(result, ctx))
                  if b and b.get("kind") == "caveats"]
    add(C.section(
        "caveats", "caveats",
        title="Caveats & gaps", blocks=cav_blocks, layer=layer_for("caveats"),
        reason="Stating the limits and missing data keeps the report honest.",
        actions=sect_acts.get("caveats"),
    ))

    # ── 11 actions — always ───────────────────────────────────────────────────
    primary_actions = (ctx.get("actions") or {}).get("primary", [])
    if primary_actions:
        add(C.section(
            "actions", "actions",
            title="Recommended actions",
            blocks=[C.block("actions-list", "actions", title="Next steps",
                            actions=primary_actions, layer=layer_for("actions"))],
            layer=layer_for("actions"),
            reason="Concrete next steps tied to the tools in scope.",
            actions=primary_actions,
        ))

    # ── 12 coverage — always ──────────────────────────────────────────────────
    cov = ctx.get("coverage") or {}
    if cov.get("trust_line") or cov.get("contributed") or cov.get("empty"):
        add(C.section(
            "coverage", "coverage_strip",
            title="Sources",
            blocks=[C.block("coverage-strip", "coverage_strip", title="Data coverage",
                            coverage=cov, layer=layer_for("coverage"))],
            layer=layer_for("coverage"),
            reason="Showing which of the 18 sources contributed grounds the answer.",
        ))

    # ── 13 appendix — always (collapsed, layer 3) ─────────────────────────────
    appendix_blocks = []
    _appendix_layer = layer_for("appendix")
    if result.get("missing_data"):
        appendix_blocks.append(C.block(
            "appendix-missing", "prose", title="What we could not see",
            text=str(result.get("missing_data")), layer=_appendix_layer))
    if C.safe(result.get("sub_questions")):
        appendix_blocks.append(C.block(
            "appendix-subq", "prose", title="Sub-questions investigated",
            items=[str(s) for s in C.safe(result.get("sub_questions"))], layer=_appendix_layer))
    add(C.section(
        "appendix", "prose",
        title="Appendix", blocks=appendix_blocks, layer=_appendix_layer,
        reason="Supporting detail kept out of the main flow.",
    ))

    return sections
