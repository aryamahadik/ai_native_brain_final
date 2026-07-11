"""
memory.episodic — P2-safe cross-session investigation memory (refs only).

A digest of each investigation that is SAFE to carry across sessions because it stores ONLY:
  question · intent embedding · cited node-id fingerprint · artifact handle.
It NEVER stores the concluded cause or confidence — by construction the table has no such
column, so a stale conclusion can't leak. Recall is ADVISORY only: "we've investigated this
area before — here's the handle, possibly superseded", staleness-checked against the current
KG before it's shown, and NEVER merged into the active grounding substrate. The causal answer
is always re-derived from a (re-fetched) live case file.
"""

import json
import uuid

import numpy as np

from . import embed
from .store import arcade, ensure_schema, now, USER_ID, EPISODIC_FLOOR

try:                                             # per-user partition resolver (round-2/3); older stores lack it
    from .store import active_user_id as _active_user_id
except Exception:                                # pragma: no cover
    _active_user_id = lambda: None               # noqa: E731


def _uid(user_id=None):
    """Per-USER partition key (V003-class): the signed-in user within the active workspace DB, so member B
    never recalls member A's investigation digests. Falls back to the request contextvar, then 'default'
    (unscoped/AUTH_REQUIRED=0). Mirrors facts._uid."""
    return user_id or _active_user_id() or USER_ID


def record(thread_id, payload, handle, user_id=None):
    """Write the P2-safe digest for a stored case file. No cause/confidence, ever."""
    q = ((payload or {}).get("query") or "").strip()
    if not q:
        return
    ensure_schema()
    if not embed.ensure_model():
        return
    from . import casefile
    node_ids = casefile.cited_node_ids(payload)
    vec = embed.embed(q)
    arcade(
        "INSERT INTO episodic_investigations SET id=:id, user_id=:u, thread_id=:t, question=:q, "
        "intent=:e, node_fingerprint=:n, handle=:h, created_at=:c",
        {"id": str(uuid.uuid4()), "u": _uid(user_id), "t": thread_id or "", "q": q,
         "e": json.dumps([round(float(z), 6) for z in vec]),
         "n": json.dumps(node_ids), "h": handle, "c": now()},
        kind="command",
    )


def recall(query, k=3, floor=None, user_id=None):
    """Advisory list of similar PAST investigations: [{question, handle, fresh}]. Never any
    cause/confidence. Staleness-checked. Returns [] (and warms) if the model is cold."""
    floor = EPISODIC_FLOOR if floor is None else floor
    if not (query or "").strip():
        return []
    ensure_schema()
    if not embed.ready():
        embed.warm_async()
        return []
    try:
        rows = arcade("SELECT question, intent, node_fingerprint, handle FROM episodic_investigations "
                      "WHERE user_id=:u", {"u": _uid(user_id)})
        qv = embed.embed(query)
    except Exception as e:
        print("[memory] episodic recall failed:", e)
        return []
    scored = []
    for r in rows:
        try:
            ev = np.asarray(json.loads(r.get("intent") or "[]"), dtype="float32")
        except Exception:
            continue
        if ev.size:
            s = embed.cosine(qv, ev)
            if s >= floor:
                scored.append((s, r))
    scored.sort(key=lambda x: x[0], reverse=True)
    from . import freshness
    out, seen = [], set()
    for _, r in scored:
        h = r.get("handle")
        if not h or h in seen:
            continue
        seen.add(h)
        try:
            nids = json.loads(r.get("node_fingerprint") or "[]")
        except Exception:
            nids = []
        fresh = True
        if nids:
            present, reachable = freshness._present(nids)
            if reachable:
                fresh = len([n for n in nids if n not in present]) / max(1, len(nids)) <= freshness.FRESH_MAX_MISSING
        out.append({"question": r.get("question"), "handle": h, "fresh": fresh})
        if len(out) >= k:
            break
    return out


def advisory_note(query):
    """Advisory block for a new question that resembles past investigations, '' if none.
    Carries questions + handles only — no past conclusions."""
    rec = recall(query)
    if not rec:
        return ""
    lines = ["[PRIOR INVESTIGATIONS — advisory only; do NOT state past conclusions as fact, "
             "re-derive specifics from the case file]"]
    for r in rec:
        tag = "" if r["fresh"] else " (may be superseded/stale)"
        lines.append(f"- Previously investigated: \"{r['question']}\" → case file {r['handle']}{tag}")
    return "\n".join(lines)
