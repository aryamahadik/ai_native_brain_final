"""brain.code — the lightweight codebase-navigation layer for the chat code agent.

NO embeddings, NO ML model, NO index (removed — they were too heavy and Claude Code proves you don't
need them). Just a regex CALL-GRAPH navigator (definitions / references / callers / callees) that powers
the `find_definition` / `find_references` / `trace_calls` tools in `agentloop/tools_code.py`. Everything
else (grep, read, glob, terminal) lives in tools_code.py directly. All pure-Python, near-zero memory.
"""
from . import navigate          # noqa: F401

__all__ = ["navigate"]
