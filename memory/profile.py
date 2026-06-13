"""
memory.profile — a stable, synthesized per-user profile document.

A short bio synthesized from the long-term facts (identity, role, what they work on, key
preferences). It's the blueprint's compaction/profile tier: a stable prefix injected every
turn, complementing the relevance-recalled atomic facts. Rebuilt only when facts change.
"""

import uuid

from . import llm
from .store import arcade, ensure_schema, now, USER_ID, PROFILE_MAX_CHARS

_PROFILE_SYS = (
    "Write a 2-4 sentence profile of the user from the stored facts below — who they are, "
    "their role, what they work on, and key preferences. Plain prose, no preamble, no bullet "
    "points. If the facts are sparse, write only what's supported."
)


def rebuild():
    """Resynthesize the profile from all current facts (called after facts change)."""
    ensure_schema()
    rows = arcade("SELECT text FROM memory_facts WHERE user_id=:u", {"u": USER_ID})
    texts = [r["text"] for r in rows if r.get("text")]
    arcade("DELETE FROM memory_profile WHERE user_id=:u", {"u": USER_ID}, kind="command")
    if not texts:
        return ""
    body = "\n".join(f"- {t}" for t in texts)[:4000]
    prof = llm.complete([{"role": "system", "content": _PROFILE_SYS},
                         {"role": "user", "content": body}], max_tokens=220).strip()[:PROFILE_MAX_CHARS]
    if not prof:
        return ""
    arcade("INSERT INTO memory_profile SET id=:id, user_id=:u, text=:x, updated_at=:c",
           {"id": str(uuid.uuid4()), "u": USER_ID, "x": prof, "c": now()}, kind="command")
    return prof


def profile_text():
    """The current profile doc, '' if none."""
    ensure_schema()
    try:
        rows = arcade("SELECT text FROM memory_profile WHERE user_id=:u ORDER BY updated_at DESC LIMIT 1",
                      {"u": USER_ID})
    except Exception:
        return ""
    return ((rows[0].get("text") if rows else "") or "")
