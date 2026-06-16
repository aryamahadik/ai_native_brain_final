"""Register the CONVERSATION-MEMORY tools (conversation_search + recent_chats) into the registry.

These let the agent recall the user's OWN past chats — the system-prompt capability "search prior
conversations." They read the live `atmos` chat tables (`chat_messages` / `chat_conversations`, the
same ones the server persists to) through `memory.store.arcade` (which defaults to the `atmos` DB) and
best-effort `memory.episodic` for semantic recall of past investigations. Everything is wrapped so a
sub-query failure degrades to a partial/empty result — a memory tool must never crash the loop.

ADDITIVE (Phase 0): registered for the new agent loop only; nothing in the live chat/web path calls
these until they're wired in a later phase.
"""
import re

from . import registry


def _norm_ts(v):
    """Best-effort sortable key for the mixed timestamp formats the chat tables carry."""
    return str(v or "")


# ── conversation_search ───────────────────────────────────────────────────────────────────────
def _conversation_search(args, trace):
    q = (args.get("query") or "").strip()
    k = max(1, min(int(args.get("max_results") or 6), 20))
    yield {"type": "step", "step": {"kind": "memory_search",
                                    "title": f"Searching past chats · {q[:48]}", "detail": q}}
    blocks = []

    # 1) semantic recall of past INVESTIGATIONS (best-effort; needs the embedder warm)
    try:
        from memory import episodic
        sem = episodic.recall(q, k=min(k, 5)) or []
        if sem:
            lines = ["Related past investigations:"]
            for r in sem:
                fresh = "" if r.get("fresh", True) else " (data may be stale)"
                lines.append(f"  • {(r.get('question') or '').strip()[:160]}{fresh}")
            blocks.append("\n".join(lines))
    except Exception as e:                                       # noqa: BLE001
        trace.append(("conv_search", f"episodic skipped: {type(e).__name__}"))

    # 2) keyword scan over the user's chat messages (the reliable path)
    try:
        from memory import store
        kws = [w for w in re.findall(r"[A-Za-z0-9][A-Za-z0-9\-]{2,}", q.lower())][:3] or [q[:24]]
        seen, rows = set(), []
        for kw in kws:
            res = store.arcade(
                "SELECT conversation_id, role, text, created_at FROM chat_messages "
                "WHERE text LIKE :kw ORDER BY created_at DESC LIMIT :lim",
                {"kw": f"%{kw}%", "lim": k * 2}) or []
            for r in res:
                key = (r.get("conversation_id"), (r.get("text") or "")[:60])
                if key not in seen:
                    seen.add(key)
                    rows.append(r)
            if len(rows) >= k:
                break
        # title lookup per conversation, so the model can name the thread
        titles = {}
        for cid in {r.get("conversation_id") for r in rows if r.get("conversation_id")}:
            try:
                tr = store.arcade("SELECT title FROM chat_conversations WHERE id=:c LIMIT 1", {"c": cid}) or []
                titles[cid] = (tr[0].get("title") if tr else None) or "(untitled)"
            except Exception:                                   # noqa: BLE001
                titles[cid] = "(untitled)"
        if rows:
            lines = [f"Matching messages from prior chats (query {q!r}):"]
            for r in rows[:k]:
                who = r.get("role", "?")
                snippet = re.sub(r"\s+", " ", (r.get("text") or "")).strip()[:200]
                lines.append(f"  • [{titles.get(r.get('conversation_id'), '?')} · {who}] {snippet}")
            blocks.append("\n".join(lines))
        trace.append(("conv_search", f"{q!r}->{len(rows)} msgs"))
    except Exception as e:                                       # noqa: BLE001
        trace.append(("conv_search", f"keyword scan failed: {type(e).__name__}"))

    yield ("__result__", "\n\n".join(blocks) if blocks
           else f"No prior conversations found matching {q!r}.")


# ── recent_chats ──────────────────────────────────────────────────────────────────────────────
def _recent_chats(args, trace):
    n = max(1, min(int(args.get("n") or 10), 50))
    yield {"type": "step", "step": {"kind": "memory_search", "title": "Recent chats", "detail": ""}}
    try:
        from memory import store
        # No ORDER BY on chat_conversations (its [updated_at] index is intentionally dropped — it's a
        # volatile, externally-rebuilt table); fetch a window and sort in python.
        rows = store.arcade(
            "SELECT id, title, created_at, updated_at FROM chat_conversations LIMIT 400") or []
        rows.sort(key=lambda r: _norm_ts(r.get("updated_at") or r.get("created_at")), reverse=True)
        top = rows[:n]
        if not top:
            yield ("__result__", "No previous chats found.")
            return
        lines = [f"Your {len(top)} most recent chats:"]
        for r in top:
            lines.append(f"  • {(r.get('title') or '(untitled)').strip()[:120]}")
        trace.append(("recent_chats", f"{len(top)}"))
        yield ("__result__", "\n".join(lines))
    except Exception as e:                                       # noqa: BLE001
        trace.append(("recent_chats", f"failed: {type(e).__name__}"))
        yield ("__result__", f"Could not list recent chats ({type(e).__name__}).")


# ── registration ──────────────────────────────────────────────────────────────────────────────
def register_all():
    registry.register(
        "conversation_search",
        description=("Search the user's OWN past conversations and investigations for relevant prior "
                     "context (what was discussed/decided/found before). Use when the user refers to "
                     "something from earlier or you need history you don't have in the current thread."),
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What to look for in past chats."},
                "max_results": {"type": "integer", "description": "How many matches to return (default 6)."},
            },
            "required": ["query"],
        },
        handler=_conversation_search,
    )
    registry.register(
        "recent_chats",
        description="List the user's most recent conversation threads (titles), newest first.",
        parameters={
            "type": "object",
            "properties": {"n": {"type": "integer", "description": "How many recent chats (default 10)."}},
            "required": [],
        },
        handler=_recent_chats,
    )
