"""agentloop — a generic, provider-agnostic, multi-tool agent loop for the chat layer.

The ONE reusable ReAct loop (lifted from the proven `webtool` web agent) + a tool REGISTRY, so chat
can chain ANY registered tool (web, KG, memory, …) on the same OSS models. This package is ADDITIVE:
importing it does NOT touch the live `webtool`/`server` runtime paths — it only populates its own
registry. Wiring the loop into chat happens in Phase 1, behind a flag.

Public surface:
    from agentloop import run, registry, prompts
    for ev in run(spec, msgs):   # ev = {type: reasoning|content|step|...}
        ...
"""
from . import registry, prompts          # noqa: F401
from . import code_verify                  # noqa: F401 — citation verifier (code grounding gate)
from .loop import run                      # noqa: F401

_REGISTERED = False


def register_builtin_tools():
    """Idempotently register the Phase-0 built-in tools. Each module's failure is isolated so one bad
    import can't deprive the loop of the others."""
    global _REGISTERED
    if _REGISTERED:
        return
    _REGISTERED = True
    # ⚠️ The module must appear in BOTH tuples — adding it to only the import and not the loop
    # registers nothing, silently.
    from . import (tools_web, tools_chat, tools_kg, tools_artifacts, tools_knowledge,
                   tools_scrape, tools_code, tools_investigation, tools_docs, tools_lc)
    for mod in (tools_web, tools_chat, tools_kg, tools_artifacts, tools_knowledge,
                tools_scrape, tools_code, tools_investigation, tools_docs, tools_lc):
        try:
            mod.register_all()
        except Exception as e:              # noqa: BLE001 — never let a tool-registration error break import
            print(f"[agentloop] {mod.__name__}.register_all() failed: {type(e).__name__}: {e}")


# Register on import so `agentloop.registry.names()` is populated for any consumer.
register_builtin_tools()

__all__ = ["run", "registry", "prompts", "register_builtin_tools"]
