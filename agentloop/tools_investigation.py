"""Agent tool: `investigation_read(section)` — on-demand access to sections of the prior
investigation persisted in THIS chat thread.

The chat prompt already carries a compact HEADER + the sections the current turn most likely
needs (server.py's `_thread_investigation_context`, which is query-aware and Claude-Code-style
in what it pulls). This tool lets the agent PULL any section it decides it still needs — the
full telemetry blob, the whole step trace, evidence spans, counter-evidence, timeline — WITHOUT
inflating every follow-up's context.

Registered by `agentloop.__init__`; the server BINDS the payload resolver via `bind(loader_fn,
thread_id_fn, renderer_fn)` so this module stays import-safe (no circular server import).

The tool NEVER returns text the payload doesn't contain — the model can only cite what is
grounded. If a section is empty for this investigation, we say so (no fabrication).
"""
from . import registry

_LOADER_FN = lambda _tid: None                # noqa: E731  → returns the persisted `investigation` dict
_THREAD_ID_FN = lambda: None                  # noqa: E731  → current chat thread id
_RENDERER_FN = lambda bucket, res, stages, cap: ""   # noqa: E731 → server's _inv_section_text
_HEADER_FN = lambda res: ""                   # noqa: E731 → server's _inv_header_block

# The section vocabulary MUST stay in sync with server._INV_SECTION_KEYWORDS / _inv_section_text.
_SECTIONS = ("telemetry", "errors", "versions", "integrations", "timeline", "steps",
             "conclusion", "hypotheses", "evidence", "counter", "header", "all")

_DEFAULT_CAP = 12000    # per-section char cap when the model calls this tool


def bind(loader_fn=None, thread_id_fn=None, renderer_fn=None, header_fn=None):
    global _LOADER_FN, _THREAD_ID_FN, _RENDERER_FN, _HEADER_FN
    if callable(loader_fn):
        _LOADER_FN = loader_fn
    if callable(thread_id_fn):
        _THREAD_ID_FN = thread_id_fn
    if callable(renderer_fn):
        _RENDERER_FN = renderer_fn
    if callable(header_fn):
        _HEADER_FN = header_fn


def _safe(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except Exception:
        return None


def _handle(args, trace):
    section = (args.get("section") or "").strip().lower() or "conclusion"
    if section not in _SECTIONS:
        yield ("__result__", f"Unknown section {section!r}. Valid: {', '.join(_SECTIONS)}.")
        return
    tid = _safe(_THREAD_ID_FN)
    inv = _safe(_LOADER_FN, tid) if tid else None
    if not inv:
        yield ("__result__", "No prior investigation exists in this thread — nothing to read.")
        return
    res = (inv or {}).get("result") or {}
    stages = (inv or {}).get("stages") or []
    yield {"type": "step", "step": {"kind": "graph", "title": "Reading investigation",
                                    "detail": f"section: {section}"}}
    try: cap = int(args.get("max_chars") or _DEFAULT_CAP)
    except Exception: cap = _DEFAULT_CAP
    cap = max(500, min(cap, 40000))
    if section == "header":
        txt = _safe(_HEADER_FN, res) or ""
        trace.append(("investigation_read", "header"))
        yield ("__result__", txt or "No header available for this investigation.")
        return
    if section == "all":
        parts = [(_safe(_HEADER_FN, res) or "")]
        for b in ("telemetry", "errors", "versions", "integrations", "timeline", "steps",
                  "conclusion", "hypotheses", "evidence", "counter"):
            t = _safe(_RENDERER_FN, b, res, stages, cap // 3)
            if t:
                parts.append(t)
        trace.append(("investigation_read", "all"))
        yield ("__result__", ("\n\n".join(p for p in parts if p))[:cap * 3])
        return
    txt = _safe(_RENDERER_FN, section, res, stages, cap) or ""
    trace.append(("investigation_read", section))
    if not txt:
        yield ("__result__", f"The prior investigation has no data for section {section!r} "
                             f"(nothing to cite; do not invent).")
        return
    yield ("__result__", txt)


def register_all():
    registry.register(
        "investigation_read",
        description=("Read a section of the PRIOR INVESTIGATION persisted in THIS chat thread. Use "
                     "when the follow-up needs data the compact investigation-header in your context "
                     "doesn't cover — full measured telemetry, the whole step trace, timeline events, "
                     "top errors, version breakdown, evidence chain, counter-evidence, or the full "
                     "conclusion. Prefer the SPECIFIC section over 'all'. Every byte returned is "
                     "grounded in the investigation payload — you can cite it. If the section is "
                     "empty for this investigation the tool says so; do not fabricate."),
        parameters={"type": "object",
                    "properties": {
                        "section": {"type": "string",
                                    "enum": list(_SECTIONS),
                                    "description": "Which slice to pull. 'header' = compact anchor. "
                                                   "'all' = whole payload (rarely needed)."},
                        "max_chars": {"type": "integer",
                                      "description": "Optional cap on returned length (default 12000)."}},
                    "required": ["section"]},
        handler=_handle)
