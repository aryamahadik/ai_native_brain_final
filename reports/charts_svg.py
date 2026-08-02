"""charts_svg.py — accent hand-off for the PDF report palette.

This module ONCE rendered ReportSpec chart blocks to inline SVG. That renderer
(`chart_to_html` + 12 private drawers) was removed in the 2026-08 dead-code campaign:
its only caller was `html_render._blk_chart`, part of the legacy section renderer
deleted in the same pass, and `reports/executive_template.py` now draws its own charts
(`_bar_chart` / `_trend_chart` / `_render_chart`).

All that remains is `set_accent`, which `executive_template.py:329` still calls.
"""


_ACCENT = "#2251ff"   # themable per report — set_accent() matches the chart to the report palette
# ── WHAT WAS REMOVED (2026-08 dead-code campaign) ───────────────────────────────────────────
# `chart_to_html` and its 12 private drawers (_line/_bar_vertical/_donut/_table/_ramp/_lab/…)
# plus the GRID/INK/INK2/INK3 palette constants. `chart_to_html`'s only caller was
# `html_render._blk_chart`, part of the legacy section renderer deleted in the same pass, and
# `reports/executive_template.py` ships its OWN chart renderer (_bar_chart / _trend_chart /
# _render_chart). Recoverable from tag `deadcode-baseline-2026-08-02`.
#
# `set_accent` below is now VESTIGIAL BUT LIVE: executive_template.py:329 still calls it, so it
# must stay, but nothing reads `_ACCENT` any more. Removing the call site too is a change to a
# live module, not a cleanup — left for a deliberate decision.

def set_accent(color):
    """Point the PDF charts at the report's palette accent (module-level; the PDF subprocess
    renders one report at a time, so this is safe). charts_svg is only used by the PDF renderer."""
    global _ACCENT
    if isinstance(color, str) and color.strip():
        _ACCENT = color.strip()


