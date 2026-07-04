"""reports — the premium, persisted Initiative Report.

When an initiative is created from an investigation, a full report is assembled that
holds ALL of the initiative's data end-to-end (the frozen investigation findings PLUS
the live initiative state: hypotheses, solutions, correlated signal clusters, the
North-Star tracking metric, the measure baseline/trend, attached evidence files). The
report is stored as a schemaless `report` field ON the initiative doc (one canonical,
regenerable report per initiative — the same storage pattern as tracking_metric/measure).

- build.py     — the deterministic ReportSpec assembler (reuses brain/read/report's
                 pure composer for the investigation half + adds the live-state sections).
- narrative.py — an ADDITIVE, best-effort AI pass (Nemotron-3-Super via OpenRouter) that
                 reads the assembled section headers + data and writes the premium
                 executive-summary narrative. Never inside the deterministic composer.
- service.py   — build_for_initiative()/regenerate()/get_report(): load the initiative,
                 assemble, and persist via initiatives.store.set_report.
- pdf.py       — render a stored report to a premium (JPMorgan/Morgan-Stanley-style) PDF
                 via Playwright headless Chromium (a system-python3 subprocess) driving a
                 Jinja2 HTML/CSS template. Regenerate-on-download; low compute, high fidelity.

Nothing here fabricates data — every value traces to a real field of the investigation
result or the initiative doc; the LLM only arranges + narrates the grounded structure.
"""

from .service import build_for_initiative, regenerate, get_report, ensure_report  # noqa: F401
from .build import build_report  # noqa: F401
