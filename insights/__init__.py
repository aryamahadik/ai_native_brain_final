"""Review-insights pipeline: probe → measure → (model writes the narrative) → render.

The split is the architecture: `analysis.measure()` produces numbers and never interprets;
the model produces judgement and never types a number into markup; `render.build()` merges them
against a fixed template. See analysis.py and render.py.
"""
from . import analysis, render          # noqa: F401
