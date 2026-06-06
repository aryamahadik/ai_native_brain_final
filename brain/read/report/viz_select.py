"""viz_select.py — deterministic chart picker for the R12 Report Composer.

OWNER: viz agent.

`pick_viz` is PURE and DETERMINISTIC: it maps a *data shape* (+ the section's
intent/territory + simple cardinality signals) to a primary chart type and an
interchangeable menu of alternatives. It NEVER touches `result`, makes no LLM /
network call, and uses no randomness — the same arguments always yield the same
`(primary, [alts])`.

Grounding (O1) is the CALLER's job: a block builder derives `data_shape` from REAL
fields of `result` and only calls `pick_viz` once it actually has that data. The
picker's own honesty rule is the mirror of that: if it is handed a `data_shape` it
has no chart for, it returns `(None, [])` — the caller then renders no chart rather
than inventing one.

Decision order (per AGENT_BRIEF §"pick_viz"):
  1. TERRITORY OVERRIDE — the territory + intent forces a signature chart:
       finance  + composition → "waterfall"
       analytics + flow       → "funnel"
       observability + trend  → "annotated_line"  (deploy-marker overlay)
  2. DECISION MATRIX — best chart for an (intent, data_shape) pair.
  3. SHAPE DEFAULT — first chart in SHAPE_CHARTS[data_shape].
  4. CARDINALITY GUARDS — swap on size:
       a category "bar" with cardinality > BAR_TO_TREEMAP → "treemap"
       a multi-line "line"/"annotated_line" with n_series > MULTILINE_TO_SMALL_MULTIPLES
         → "small_multiples"
The chosen primary is always surfaced FIRST, followed by the rest of that shape's
interchangeable menu (de-duplicated, order-stable).
"""

# ---------------------------------------------------------------------------
# Interchangeability map: data_shape -> [viable chart types], best-default first.
# A block stores BOTH the picked primary and these alternatives so the frontend
# can offer a swap menu without re-deriving anything. The lists are ordered so
# that SHAPE_CHARTS[shape][0] is a sane default when no override/matrix fires.
# ---------------------------------------------------------------------------
SHAPE_CHARTS = {
    # time series — one value over time
    "[time,value]": ["line", "area", "step", "column", "annotated_line"],
    # time series split by a category (multi-series)
    "[time,value,category]": [
        "multi_line", "stacked_area", "small_multiples", "line", "area",
    ],
    # categorical magnitude — count/amount per category
    "[category,value]": ["bar", "column", "lollipop", "donut", "treemap", "table"],
    # ordered funnel stages — count surviving each stage
    "[stage,count]": ["funnel", "bar", "sankey", "waterfall"],
    # flow between nodes — value moving source -> target
    "[source,target,value]": ["sankey", "flow", "chord", "table"],
    # part-to-whole / running composition contributions
    "[parent,child,value]": ["waterfall", "treemap", "sunburst", "stacked_bar", "table"],
    # cohort split — failure/success per version
    "[version,outcome,count]": [
        "grouped_bar", "stacked_bar", "bar", "heatmap", "table",
    ],
    # magnitude per named entity (top errors, top actors, …)
    "[entity,value]": ["bar", "lollipop", "treemap", "table"],
}

# ---------------------------------------------------------------------------
# Decision matrix: (intent, data_shape) -> preferred primary chart.
# Intent is the section's analytic goal. Only pairs where a specific chart beats
# the shape default are listed; everything else falls through to SHAPE_CHARTS.
# Intent vocabulary: trend | composition | comparison | flow | distribution |
#                    ranking | correlation | relationship | breakdown
# ---------------------------------------------------------------------------
DECISION_MATRIX = {
    # --- time series ---
    ("trend", "[time,value]"): "annotated_line",
    ("comparison", "[time,value]"): "column",
    ("trend", "[time,value,category]"): "multi_line",
    ("composition", "[time,value,category]"): "stacked_area",
    ("comparison", "[time,value,category]"): "multi_line",

    # --- categorical magnitude ---
    ("comparison", "[category,value]"): "bar",
    ("ranking", "[category,value]"): "bar",
    ("composition", "[category,value]"): "donut",
    ("breakdown", "[category,value]"): "donut",
    ("distribution", "[category,value]"): "column",

    # --- funnel stages ---
    ("flow", "[stage,count]"): "funnel",
    ("trend", "[stage,count]"): "funnel",
    ("comparison", "[stage,count]"): "bar",
    ("composition", "[stage,count]"): "waterfall",

    # --- flow ---
    ("flow", "[source,target,value]"): "sankey",
    ("relationship", "[source,target,value]"): "sankey",

    # --- composition / part-to-whole ---
    ("composition", "[parent,child,value]"): "waterfall",
    ("breakdown", "[parent,child,value]"): "treemap",

    # --- version cohort split ---
    ("comparison", "[version,outcome,count]"): "grouped_bar",
    ("composition", "[version,outcome,count]"): "stacked_bar",
    ("breakdown", "[version,outcome,count]"): "stacked_bar",

    # --- entity magnitude ---
    ("ranking", "[entity,value]"): "bar",
    ("comparison", "[entity,value]"): "bar",
    ("distribution", "[entity,value]"): "lollipop",
}

# ---------------------------------------------------------------------------
# Territory overrides: (territory, intent) -> signature chart (highest priority).
# These are the brief's named overrides; they win over the matrix so a territory
# panel always shows its canonical chart when its intent matches.
# ---------------------------------------------------------------------------
TERRITORY_OVERRIDES = {
    ("finance", "composition"): "waterfall",
    ("analytics", "flow"): "funnel",
    ("observability", "trend"): "annotated_line",
}

# ---------------------------------------------------------------------------
# RENDERABLE CHART TYPES — the chart types the FRONTEND has a renderer for
# (ChartBlock + catCharts/lineCharts). Anything we hand the UI MUST be in this
# set, or the ChartSwitcher would offer (and the chart could fall back to) a
# "no renderer" type. So `pick_viz` filters BOTH the primary AND the
# alternatives through this set as its final step: a non-renderable primary is
# swapped for the first renderable chart in the shape's menu, and every
# non-renderable alternative is dropped. This keeps the interchangeability menu
# honest (only charts the UI can actually draw) without changing any pick that
# was already renderable. Determinism is preserved — the filter is a pure,
# order-stable mapping. Keep this in sync with the frontend renderer set
# (frontend/components/report/blocks/ChartBlock.js + charts/*).
# ---------------------------------------------------------------------------
RENDERABLE_CHARTS = frozenset({
    "line", "annotated_line", "area", "step",
    "bar", "grouped_bar", "stacked_bar", "column",
    "donut", "funnel", "lollipop", "table",
})

# Cardinality-guard thresholds (the brief's "bar→treemap if >20; multi-line→
# small_multiples if n>7"). Tunable constants, not magic numbers in the logic.
BAR_TO_TREEMAP = 20
MULTILINE_TO_SMALL_MULTIPLES = 7

# Chart types treated as "a bar" for the >20 treemap guard.
_BARLIKE = ("bar", "column", "lollipop")
# Chart types treated as "multi-line" for the >7 small-multiples guard.
_MULTILINE = ("line", "annotated_line", "multi_line", "area", "step", "stacked_area")


def _norm(s):
    """Lowercase + strip a label; None/"" -> "". Pure, never raises."""
    if s is None:
        return ""
    return str(s).strip().lower()


def _menu_for(data_shape):
    """The interchangeable chart menu for a shape, or [] if the shape is unknown."""
    return list(SHAPE_CHARTS.get(data_shape, []))


def _renderable_fallback(primary, menu):
    """A RENDERABLE primary for this shape: keep `primary` if the UI can draw it,
    else the first renderable chart in the shape's menu, else "table".

    Never returns a non-renderable type. Pure + deterministic (order-stable over
    the shape menu). This is what stops the composer ever picking a `waterfall` /
    `sankey` / `treemap` / `heatmap` primary the frontend has no renderer for.
    """
    if primary in RENDERABLE_CHARTS:
        return primary
    for c in menu:
        if c in RENDERABLE_CHARTS:
            return c
    return "table"


def _order(primary, menu):
    """Return (primary, [alternatives]) — primary first, then the rest of the shape's
    menu — with EVERY type filtered to the frontend-renderable set (de-duplicated,
    order-stable).

    The primary is coerced to a renderable type via `_renderable_fallback` (so a
    matrix/override pick the UI can't draw is swapped for a drawable one). The
    alternatives keep only renderable charts other than the primary, so the
    ChartSwitcher menu never offers a "no renderer" option. Nothing here is random
    or data-derived — same inputs → same output (O8).
    """
    primary = _renderable_fallback(primary, menu)
    alts = [c for c in menu if c != primary and c in RENDERABLE_CHARTS]
    return (primary, alts)


def pick_viz(data_shape, intent, territory, n_series=1, cardinality=0):
    """Pick a chart for `data_shape` → ``(primary_chart, [alternative_charts])``.

    Pure & deterministic. Arguments:
      data_shape  one of the SHAPE_CHARTS keys, e.g. "[stage,count]". Unknown /
                  missing shape → ``(None, [])`` (the caller renders no chart).
      intent      the section's analytic goal (trend|composition|comparison|flow|
                  ranking|breakdown|distribution|relationship|...). Free-form;
                  unmatched intents simply fall through to the shape default.
      territory   observability|analytics|finance|voice|... | None. Combined with
                  intent it can force a signature chart (territory override).
      n_series    number of series in the data (drives the multi-line guard).
      cardinality number of categories/bars (drives the bar→treemap guard).

    Selection order: territory override → decision matrix → shape default →
    cardinality guards. The primary is always returned first, then the rest of the
    shape's interchangeable menu as alternatives.
    """
    shape = "" if data_shape is None else str(data_shape).strip()
    menu = _menu_for(shape)
    if not menu:
        # Unknown / empty shape: nothing to draw. Honest no-chart (mirrors O1).
        return (None, [])

    it = _norm(intent)
    terr = _norm(territory)

    # Coerce the size signals defensively (caller may pass None/str).
    try:
        n = int(n_series)
    except (TypeError, ValueError):
        n = 1
    try:
        card = int(cardinality)
    except (TypeError, ValueError):
        card = 0

    # 1) Territory override (highest priority).
    primary = TERRITORY_OVERRIDES.get((terr, it))

    # 2) Decision matrix by (intent, data_shape).
    if primary is None:
        primary = DECISION_MATRIX.get((it, shape))

    # 3) Shape default (first viable chart for the shape).
    if primary is None:
        primary = menu[0]

    # 4) Cardinality guards — swap the primary on size.
    #    a) a bar-like chart with too many categories → treemap (denser).
    if primary in _BARLIKE and card > BAR_TO_TREEMAP and "treemap" in menu:
        primary = "treemap"
    #    b) a multi-line chart with too many series → small multiples.
    elif primary in _MULTILINE and n > MULTILINE_TO_SMALL_MULTIPLES \
            and "small_multiples" in menu:
        primary = "small_multiples"

    return _order(primary, menu)
