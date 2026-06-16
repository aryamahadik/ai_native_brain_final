"""Phase 3 agent tools — skills + durable memory (the "knows how + remembers" layer).

- read_skill(name): load a playbook body on demand (the directory of triggers is in the system prompt).
- memory_search(query): recall durable facts the assistant has learned about the user/their workspace.
- memory_write(text): save a durable fact the user asked to remember (a standing preference/directive).

memory_* wrap `memory.facts` (semantic facts over EmbeddingGemma) — the server process has the embedder.
All degrade gracefully (a cold embedder / DB error returns an honest message, never a crash).
"""
from . import registry, skills

_THREAD_ID_FN = lambda: None           # noqa: E731  (injected by the server for write provenance)


def bind(thread_id_fn=None):
    global _THREAD_ID_FN
    if callable(thread_id_fn):
        _THREAD_ID_FN = thread_id_fn


def _safe_tid():
    try:
        return _THREAD_ID_FN()
    except Exception:
        return None


def _read_skill(args, trace):
    name = (args.get("name") or "").strip()
    body = skills.read_skill(name) if name else None
    if not body:
        avail = ", ".join(s["name"] for s in skills.list_skills())
        yield ("__result__", f"No skill named {name!r}. Available skills: {avail or '(none)'}.")
        return
    trace.append(("read_skill", name))
    yield ("__result__", f"SKILL {name}:\n{body}")


def _memory_search(args, trace):
    q = (args.get("query") or "").strip()
    yield {"type": "step", "step": {"kind": "graph", "title": "Searching memory", "detail": q[:60]}}
    try:
        from memory import facts
        hits = facts.recall_facts(q, k=int(args.get("k") or 6)) or []
    except Exception as e:                                  # noqa: BLE001
        yield ("__result__", f"[TOOL ERROR] memory search failed ({type(e).__name__}).")
        return
    trace.append(("memory_search", f"{len(hits)} hit(s)"))
    if not hits:
        yield ("__result__", f"No remembered facts match {q!r}. (Memory may still be warming up.)")
        return
    yield ("__result__", "Remembered facts:\n" + "\n".join(f"  • {h}" for h in hits))


def _memory_write(args, trace):
    text = (args.get("text") or "").strip()
    if not text:
        yield ("__result__", "memory_write needs `text` — the durable fact to remember.")
        return
    try:
        from memory import facts
        from memory import embed
        if not embed.ready():
            embed.warm_async()
            yield ("__result__", "Memory is warming up — note saved on a best-effort basis; ask me to "
                                 "re-save in a moment if it doesn't stick.")
            return
        facts._insert(_safe_tid(), text[:500], embed.embed(text[:500]))
    except Exception as e:                                  # noqa: BLE001
        yield ("__result__", f"[TOOL ERROR] could not save that to memory ({type(e).__name__}).")
        return
    trace.append(("memory_write", text[:60]))
    yield ("__result__", f"Saved to memory: {text[:120]}")


def register_all():
    if skills.list_skills():
        registry.register(
            "read_skill",
            description=("Load a playbook (a step-by-step skill) by name when its trigger — listed in the "
                         "SKILLS directory in your system prompt — matches the current task. Read it "
                         "BEFORE doing the task and follow it."),
            parameters={"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]},
            handler=_read_skill)
    registry.register(
        "memory_search",
        description=("Recall durable facts the assistant has learned about the user or their workspace "
                     "(standing preferences, directives, prior decisions). Use when the user refers to "
                     "something they told you before that isn't in this conversation."),
        parameters={"type": "object",
                    "properties": {"query": {"type": "string"}, "k": {"type": "integer"}},
                    "required": ["query"]},
        handler=_memory_search)
    registry.register(
        "memory_write",
        description=("Save a durable fact the user explicitly asked you to remember (a standing "
                     "preference or directive that should persist across conversations). Do NOT use for "
                     "transient turn details."),
        parameters={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
        handler=_memory_write)
