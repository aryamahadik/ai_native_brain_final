"""agentloop tool registry — the single source of truth for the chat agent's tools.

Each registered tool is `{description, parameters(JSON-schema), handler}`. The handler is a GENERATOR
matching the EXACT contract `webtool/agent.py::_exec_tool` already uses:

    def handler(args: dict, trace: list) -> generator:
        yield {"type": "step", "step": {"kind": ..., "title": ..., ...}}   # live timeline events
        ...
        yield ("__result__", result_string)                               # the model-facing result

Because that contract is identical to webtool's, the generic loop (agentloop/loop.py) and the existing
frontend timeline render ANY registered tool with zero per-tool changes. Adding a tool (KG count,
deep_investigate, memory, MCP) is one `register()` call.

The wire-format builders mirror `webtool/providers.py` so the SAME schemas reach every OSS model
(NVIDIA OpenAI-compatible) and Gemini (native functionDeclarations).

NOTE (Phase 0): this registry is ADDITIVE. It is the source of truth for the NEW agent loop only;
the existing `webtool` web path keeps its own `providers._param_schema` untouched. The two are
unified in a later phase once the agent lane is wired and tested.
"""

_REGISTRY = {}   # name -> {"description": str, "parameters": dict, "handler": generator-fn}


def register(name, *, description, parameters, handler):
    """Register (or replace) a tool. `handler(args, trace)` is the _exec_tool-shaped generator."""
    _REGISTRY[name] = {"description": description, "parameters": parameters, "handler": handler}


def unregister(name):
    _REGISTRY.pop(name, None)


def has(name):
    return name in _REGISTRY


def names():
    return list(_REGISTRY)


def get(name):
    return _REGISTRY.get(name)


def handler(name):
    t = _REGISTRY.get(name)
    return t["handler"] if t else None


def _selected(only):
    return [n for n in (only if only is not None else names()) if n in _REGISTRY]


def nvidia_tools(only=None):
    """OpenAI-compatible tool schemas (NVIDIA gpt-oss/kimi/glm/minimax + Mistral)."""
    return [{"type": "function",
             "function": {"name": n, "description": _REGISTRY[n]["description"],
                          "parameters": _REGISTRY[n]["parameters"]}}
            for n in _selected(only)]


def gemini_tools(only=None):
    """Gemini native functionDeclarations. Gemini REJECTS a functionDeclaration whose parameters has empty
    `properties` ('should be non-empty for OBJECT type') — so for a param-less tool (use_local_codebase,
    web_scrape_stop, …) DROP the `parameters` key entirely (a parameterless declaration is valid). Without
    this, the whole Gemini agent/code lane 400s the moment such a tool is offered."""
    out = []
    for n in _selected(only):
        params = _REGISTRY[n]["parameters"] or {}
        decl = {"name": n, "description": _REGISTRY[n]["description"]}
        if params.get("properties"):                          # only attach parameters when there ARE some
            decl["parameters"] = params
        out.append(decl)
    return out
