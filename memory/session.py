"""
memory.session — session/working-turn memory + rolling compaction (ArcadeDB, no Redis).

The durable per-thread turn store IS `chat_messages` (already persisted). This module reads
it (authoritative working window) and, for long threads, folds the OLDER turns — the ones
that fall outside the working window the client resends — into a rolling summary so context
isn't lost. Compaction runs in the background after a turn; the summary is injected on the
next turns.
"""

import uuid

from . import llm
from .store import arcade, ensure_schema, now, SESSION_TURNS, COMPACT_AFTER

_COMPACT_SYS = (
    "Maintain a tight running summary of the EARLIER part of a conversation (<=180 words), "
    "preserving decisions, stable facts, open threads, and any investigation context. If a "
    "PRIOR summary is given, MERGE the new older turns into it (don't repeat). Plain prose, "
    "no preamble."
)


def _turns(thread_id, order="ASC", limit=None):
    lim = f" LIMIT {int(limit)}" if limit else ""
    rows = arcade(f"SELECT role, text, created_at, seq FROM chat_messages "
                  f"WHERE conversation_id=:c ORDER BY created_at {order}, seq {order}{lim}",
                  {"c": thread_id})
    return [{"role": r.get("role"), "text": r.get("text") or ""} for r in rows]


def recent_turns(thread_id, limit=None):
    """The working window — the most recent `limit` turns, oldest-first."""
    if not thread_id:
        return []
    ensure_schema()
    rows = _turns(thread_id, order="DESC", limit=limit or SESSION_TURNS)
    rows.reverse()
    return rows


def turn_count(thread_id):
    if not thread_id:
        return 0
    try:
        rows = arcade("SELECT count(*) AS c FROM chat_messages WHERE conversation_id=:c",
                      {"c": thread_id})
        return int(rows[0].get("c", 0)) if rows else 0
    except Exception:
        return 0


def maybe_compact(thread_id):
    """If the thread is longer than the working window, fold the aged-out older turns into
    the rolling summary (incrementally — only turns not yet covered). Background-safe."""
    if not thread_id:
        return
    ensure_schema()
    turns = _turns(thread_id, order="ASC")
    cutoff = len(turns) - SESSION_TURNS          # oldest turns to keep compacted
    if cutoff <= 0 or len(turns) <= COMPACT_AFTER:
        return
    prior = arcade("SELECT summary, up_to FROM memory_compaction WHERE thread_id=:t "
                   "ORDER BY created_at DESC LIMIT 1", {"t": thread_id})
    prior_summary = (prior[0].get("summary") if prior else "") or ""
    prior_up_to = int(prior[0].get("up_to", 0)) if prior else 0
    if cutoff <= prior_up_to:
        return                                    # already covered
    convo = "\n".join(f"{t['role']}: {t['text']}" for t in turns[prior_up_to:cutoff])[:8000]
    user = (f"PRIOR summary:\n{prior_summary}\n\n" if prior_summary else "") + f"OLDER turns to fold in:\n{convo}"
    summary = llm.complete([{"role": "system", "content": _COMPACT_SYS},
                            {"role": "user", "content": user}], max_tokens=400).strip()
    if not summary:
        return
    arcade("INSERT INTO memory_compaction SET id=:id, thread_id=:t, summary=:s, up_to=:u, created_at=:c",
           {"id": str(uuid.uuid4()), "t": thread_id, "s": summary, "u": cutoff, "c": now()},
           kind="command")


def compaction_block(thread_id):
    """The rolling summary of earlier turns for this thread, '' if none."""
    if not thread_id:
        return ""
    ensure_schema()
    try:
        rows = arcade("SELECT summary FROM memory_compaction WHERE thread_id=:t "
                      "ORDER BY created_at DESC LIMIT 1", {"t": thread_id})
    except Exception:
        return ""
    s = (rows[0].get("summary") if rows else "") or ""
    return ("[EARLIER IN THIS CONVERSATION]\n" + s) if s else ""
