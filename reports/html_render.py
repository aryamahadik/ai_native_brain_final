"""Compatibility entry point for stored ReportSpec → print-ready executive HTML.

`render_report_html` delegates to :mod:`reports.executive_template`, the dedicated
report projection shared with the Reports product direction. Pure Python, no network
or model calls.

WHAT USED TO BE HERE: an older section/chapter renderer — 23 helper functions, 9
constants, a 171-line ``_CSS`` blob and the ``_RENDER``/``_WIDE`` dispatch tables.
The module docstring claimed they were kept "to keep historical utility imports
safe". Measured: no such import exists anywhere in the repo, and an AST walk from
this module's only public entry point reached exactly ONE of its 33 top-level
symbols — every other one was unreachable. ``reports/pdf_render.py`` imports only
``render_report_html``, and ``executive_template`` ships its own CSS and its own
chart renderer. Removed 2026-08; recoverable from tag ``deadcode-baseline-2026-08-02``.
"""

from .executive_template import render_executive_report_html


def render_report_html(report, logo_data_uri=None):
    """Compatibility entry point used by the PDF renderer.

    Kept as a shim rather than folded into ``pdf_render`` because that module runs as a
    SUBPROCESS — a bad import there surfaces as a failed PDF download, not a traceback.
    """
    return render_executive_report_html(report, logo_data_uri=logo_data_uri)
