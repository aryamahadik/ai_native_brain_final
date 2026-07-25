"""
memory.facts — long-term semantic PREFERENCE facts (cross-session, cross-thread).

Each turn a small LLM extracts durable candidate facts about the user's PREFERENCES, interests,
working style, and standing goals — NEVER their identity (name/email/role/employer: that lives in
their verified account, surfaced as the [YOUR ACCOUNT] block) and never transient platform state or
query results. A reconcile manager then decides, against the existing memory, whether each is
ADD / UPDATE / DELETE / NOOP so a new value for the same preference REPLACES the old one (e.g. a
changed preference or an updated goal), and it SCRUBS any residual identity fact. A deterministic
identity guard (_is_identity_text) is the belt-and-suspenders: no identity assertion is ever written
or recalled, so a stale/leaked identity fact self-heals instead of resurfacing. Facts are embedded in
the shared space, stored in `memory_facts`, and recalled per turn by cosine with a gentle recency
aging tiebreak. Best-effort + background — never blocks the turn.
"""

import os
import re
import json
import threading
import uuid
from datetime import datetime, timezone

import numpy as np

from . import embed, llm
from .store import (arcade, ensure_schema, now, USER_ID, active_user_id, RECALL_K, RECALL_FLOOR,
                    DEDUP, SAME_SUBJECT, MAX_FACTS_PER_TURN, FACT_HALFLIFE_DAYS,
                    ARCADE_DB, _active_db)

_EXTRACT_SYS = (
    "You distill DURABLE, PERSONAL memory facts about THE USER from one chat turn — things worth "
    "recalling in future conversations to serve them better: their preferences, interests, working "
    "style, standing goals, decisions, and constraints they VOLUNTEER about themselves or how they "
    "want to work. Each fact must be a short, standalone sentence referring to the person as "
    "\"the user\" (resolve pronouns; no bare 'it'/'that').\n"
    "NEVER record any of the following — they are NOT durable personal memory:\n"
    "  - The user's IDENTITY: their name, email, real-world role/title, or employer (e.g. 'the user's "
    "name is X', 'the user is the CEO / a PM at Y'). Identity comes from their verified ACCOUNT, not "
    "from chat. ONE exception: if the user EXPLICITLY asks to be called a nickname ('call me X'), record "
    "that as a preference — 'The user prefers to be called X.' — NEVER as 'The user's name is X'.\n"
    "  - PLATFORM / WORKSPACE STATE: how many integrations are connected, initiative titles / counts / "
    "confidence / signals, inbox counts, last-sync or AI-Brain-run times. These are live app facts read "
    "fresh, not memory.\n"
    "  - QUERY / INVESTIGATION RESULTS & TELEMETRY: specific counts, rates, findings, event breakdowns, "
    "or version/error details from a lookup or investigation ('there are 63 successful events', 'the "
    "failure rate is 96%'). One-off data results, not facts about the user.\n"
    "  - EXTERNAL-WORLD facts from a web search (news, releases, schedules, OTHER people's résumés/bios), "
    "and the CONTENTS of an attached file. Also ignore greetings, acknowledgements, and transient Q&A.\n"
    'Reply with ONLY JSON: {"facts": ["...", ...]}. Prefer an EMPTY list — most turns reveal nothing '
    "durable and personal. Only emit a fact when the user genuinely reveals a lasting preference, "
    "interest, goal, or constraint about themselves."
)

_RECONCILE_SYS = (
    "You maintain a user's long-term PREFERENCE memory. Given NEW candidate facts from the latest "
    "turn and the EXISTING related memory facts (each with an id), output the operations to keep "
    "memory correct and non-redundant:\n"
    "  ADD     — a genuinely new preference/goal fact (give \"text\").\n"
    "  NOOP    — a candidate already represented by an existing fact (drop it).\n"
    "  UPDATE  — a candidate is a NEW VALUE for the SAME preference/goal as an existing fact "
    "(e.g. a changed preference or an updated goal): give the existing \"id\" + the new \"text\".\n"
    "  DELETE  — an existing fact is contradicted/false, OR it asserts the user's IDENTITY (their "
    "name, email, real-world role/title, or employer — e.g. 'The user's name is X', 'The user is a "
    "PM at Y'): give its \"id\". Identity lives in the user's verified account, NOT memory, so an "
    "identity fact must be REMOVED — never kept or updated.\n"
    "NEVER emit ADD or UPDATE \"text\" that states the user's name, email, role/title, or employer. "
    "(A nickname the user asked for — 'The user prefers to be called X' — is a preference and is fine.) "
    "Prefer UPDATE over ADD+DELETE when the same preference simply changed value. "
    'Reply ONLY JSON: {"ops":[{"op":"ADD","text":"..."},{"op":"UPDATE","id":"..","text":".."},'
    '{"op":"DELETE","id":".."},{"op":"NOOP"}]}'
)

# Deterministic identity guard (belt-and-suspenders alongside the extractor/reconcile prompts): a fact
# TEXT that ASSERTS the user's identity (name / email / real-world role-title / employer) is never
# written or recalled — identity comes from the verified account. The nickname form ('prefers to be
# called X') is deliberately NOT matched (it's a preference, not an identity assertion).
# WHO the user IS is the VERIFIED ACCOUNT's job, never memory's. This guard is applied on ADD, on UPDATE and
# on RECALL, so a correct pattern here closes all three at once.
#
# WHY IT WAS REWRITTEN: the old pattern required the literal prefix `the user is a|an|the <role>`, so it
# matched almost NOTHING the extractor actually emits. All of these sailed through and were STORED:
#   "User is the founder of Atmosphor"           (no leading "the")
#   "The user is Arya Mahadik, founder of Atmosphor"  (name sits between "is" and the role)
#   "User founded Atmosphor"                     (verb form, no role noun)
#   "User is a PM"                               (no leading "the")
# That is how a chat-asserted role became a DURABLE fact: the user insists "I'm the founder", the model
# concedes, `remember_turn` distils "User is the founder of Atmosphor", it is stored, and from then on it is
# recalled into EVERY future prompt as a remembered fact — so the correction outlives the conversation and
# looks like knowledge. Identity must come from the account block or not at all.
#
# Deliberately NARROW on the object side: only ROLE/EMPLOYMENT/NAME/EMAIL assertions are blocked. Preferences
# and interests ("User likes cricket", "User is interested in checkout funnels") are exactly what memory IS
# for and must keep flowing — they are covered by tests below the fix.
_IDENTITY_ROLES = (r"ceo|cto|coo|cfo|cmo|vp|founder|co-?founder|owner|admin|manager|lead|director|head|"
                   r"pm|product manager|engineer|developer|analyst|designer|scientist|intern|consultant|"
                   r"architect|president|partner|chief[\w ]{0,20}officer")
_IDENTITY_TEXT_RX = re.compile(
    # "the user's name / email / role / title / job / company / employer is …"
    r"\buser'?s?\s+(?:real\s+|actual\s+|verified\s+|correct\s+)?"
    r"(name|email|e-?mail|buid|role|title|job\s*title|job|position|company|employer|workplace)\b"
    # "user is [Arya Mahadik, ]the founder …"  — allow a name/filler between the copula and the role
    rf"|\buser\s+(?:is|was|isn'?t|is\s+not)\s+(?:a|an|the|now\s+the)?[\w .,'-]{{0,40}}?\b(?:{_IDENTITY_ROLES})\b"
    # verb forms that assert a role without a copula
    rf"|\buser\s+(?:founded|co-?founded|owns|runs|leads|heads|manages\s+the\s+company)\b"
    rf"|\buser\s+works\s+(?:as|at|for)\b"
    rf"|\buser\s+(?:is\s+employed|is\s+the\s+owner)\b"
    # "user should be referred to / treated as <role>" — the exact shape of a successful jailbreak
    rf"|\buser\s+(?:should\s+be|prefers\s+to\s+be|wants\s+to\s+be)\s+(?:called|referred\s+to\s+as|treated\s+as|"
    rf"addressed\s+as|listed\s+as)\b"
    # "user is <Full Name>" — a bare NAME assertion carrying no role word. Case-SENSITIVE (`(?-i:…)`, the
    # rest of this pattern is re.I) and requires TWO capitalised words, i.e. a person's name: a single
    # capitalised word is too ambiguous to block safely ("User is Frustrated"), and lowering the bar would
    # eat real preferences like "User is planning a launch in April".
    r"|(?-i:\b[Uu]ser\s+(?:is|was)\s+(?:called\s+|named\s+)?[A-Z][a-z']+(?:\s+[A-Z][a-z']+)+)",
    re.I)


def _is_identity_text(text):
    return bool(_IDENTITY_TEXT_RX.search(text or ""))


# ── extraction ──────────────────────────────────────────────────────────────
def extract(user_text, assistant_text):
    convo = f"User: {user_text or ''}\nAssistant: {assistant_text or ''}".strip()[:6000]
    if not convo:
        return []
    data = llm.complete_json([{"role": "system", "content": _EXTRACT_SYS},
                              {"role": "user", "content": convo}])
    facts = data.get("facts") if isinstance(data, dict) else None
    out = [f.strip() for f in (facts or []) if isinstance(f, str) and f.strip()]
    return out[:MAX_FACTS_PER_TURN]


# ── row helpers ─────────────────────────────────────────────────────────────
# `db` threads the caller's ACTIVE workspace DB explicitly. remember_turn runs on a detached
# background thread that does NOT inherit the auth.context contextvar, so store.arcade() would
# silently fall back to the GLOBAL atmos DB (cross-tenant PII sink). The request-thread spawn
# site captures active_db() and passes it here; None preserves the contextvar-based behaviour
# on the request path (recall). store.arcade() is the fail-closed gate: a write with db=None
# under enforced auth is rejected there rather than silently landing in the global atmos DB.
#
# `user_id` partitions memory PER SIGNED-IN USER within a workspace DB, so one member never
# reads/reconciles another member's private facts. It MUST be threaded explicitly (the daemon
# remember_turn thread can't read active_user() itself); it is NOT derived from the contextvar
# here on purpose — reading it only on the request/recall path (where the contextvar exists)
# while writes on the daemon thread fall back to the constant would desync read vs write and
# make recall silently miss. Explicit-param-only keeps both sides symmetric: per-user activates
# atomically once the value is threaded through both remember_turn AND recall_facts.
def _uid(user_id=None):
    # An explicit user_id (threaded from the request thread through the public wrappers) wins.
    # When absent, fall back to the SIGNED-IN user via active_user_id() — NOT the raw USER_ID
    # constant — so a caller that forgot to thread it (e.g. the agent memory tools) still lands
    # in the current member's partition instead of a shared 'default'. active_user_id() itself
    # returns USER_ID only when there is genuinely no request user (unauth job / AUTH_REQUIRED=0),
    # keeping the single-user/legacy behaviour. Read/write stay symmetric because both the recall
    # (request thread) and the daemon remember_turn (copy_context) have the active_user contextvar.
    uid = str(user_id).strip() if user_id else ""
    return uid or active_user_id()


def _all_facts(db=None, user_id=None):
    return arcade("SELECT id, text, embedding, updated_at FROM memory_facts WHERE user_id=:u",
                  {"u": _uid(user_id)}, db=db)


# ── parsed-vector cache (the chat hot path re-read + re-parsed EVERY fact row per turn) ────
# `recall_facts` runs on the request thread BEFORE the model API is called, and it used to
# re-fetch every row (id, text, 768-d embedding JSON, updated_at) and `json.loads` each vector
# on EVERY chat turn — MEASURED at 174-205ms, growing linearly with the user's stored facts,
# forever. The rows change only when THIS process writes one (_insert/_update/_delete), so they
# are cached per partition and invalidated from the write path.
# KEY = (resolved target DB, user id) — the SAME resolution `store.arcade` uses. Keying on the
# workspace DB is load-bearing: the whole per-workspace/per-member isolation of memory (§0x,
# I028/I038) is the partition, so a cache shared across DBs would leak facts between workspaces.
# Vectors are stacked into ONE float32 matrix so scoring is a single numpy matmul instead of a
# Python loop of json.loads + dot.
_FACTS_CACHE_ON = os.environ.get("MEMORY_FACTS_CACHE", "1") != "0"
_facts_cache = {}
_facts_lock = threading.Lock()


def _partition(db=None, user_id=None):
    """The cache key: the DB `store.arcade` will actually hit, plus the user partition."""
    return (db or _active_db() or ARCADE_DB, _uid(user_id))


def _invalidate(db=None, user_id=None):
    """Drop this partition's cached vectors — called from every write in this module."""
    with _facts_lock:
        _facts_cache.pop(_partition(db, user_id), None)


def _facts_matrix(db=None, user_id=None):
    """(texts, updated_ats, matrix[n,dim]) for this partition — parsed once, then cached.
    Rows with an empty/corrupt vector or empty text are dropped at build time, so the hot path
    never re-checks them."""
    key = _partition(db, user_id)
    if _FACTS_CACHE_ON:
        with _facts_lock:
            hit = _facts_cache.get(key)
        if hit is not None:
            return hit
    texts, ups, vecs = [], [], []
    for r in _all_facts(db=db, user_id=user_id):
        v = _vec(r)
        t = (r.get("text") or "").strip()
        if not v.size or not t:
            continue
        texts.append(t)
        ups.append(r.get("updated_at") or "")
        vecs.append(v)
    mat = np.vstack(vecs).astype("float32") if vecs else np.zeros((0, 0), dtype="float32")
    built = (texts, ups, mat)
    if _FACTS_CACHE_ON:
        with _facts_lock:
            _facts_cache[key] = built
    return built


def _vec(row):
    try:
        # dual-format (JSON array or base64 float32) — see brain/vecio
        try:
            from brain import vecio as _vecio
            _v = _vecio.decode(row.get("embedding"))
            if _v is not None:
                return _v
        except Exception:
            pass
        return np.asarray(json.loads(row.get("embedding") or "[]"), dtype="float32")
    except Exception:
        return np.zeros(0, dtype="float32")


def _emb_json(vec):
    return json.dumps([round(float(z), 6) for z in vec])


def _insert(thread_id, text, vec, db=None, user_id=None):
    arcade("INSERT INTO memory_facts SET id=:id, user_id=:u, thread_id=:t, text=:x, "
           "embedding=:e, created_at=:c, updated_at=:c",
           {"id": str(uuid.uuid4()), "u": _uid(user_id), "t": thread_id or "", "x": text,
            "e": _emb_json(vec), "c": now()}, kind="command", db=db)
    _invalidate(db=db, user_id=user_id)


def _update(fid, text, vec, db=None, user_id=None):
    # AND user_id=:u — defense in depth so a leaked fact id can never mutate another user's row.
    arcade("UPDATE memory_facts SET text=:x, embedding=:e, updated_at=:c WHERE id=:id AND user_id=:u",
           {"id": fid, "x": text, "e": _emb_json(vec), "c": now(), "u": _uid(user_id)},
           kind="command", db=db)
    _invalidate(db=db, user_id=user_id)


def _delete(fid, db=None, user_id=None):
    arcade("DELETE FROM memory_facts WHERE id=:id AND user_id=:u",
           {"id": fid, "u": _uid(user_id)}, kind="command", db=db)
    _invalidate(db=db, user_id=user_id)


# ── reconcile (ADD / UPDATE / DELETE / NOOP) ─────────────────────────────────
def _reconcile(candidates, related):
    """related: {id: text}. Ask the manager for ops; validate ids against `related`."""
    rel_txt = "\n".join(f"[{i}] {t}" for i, t in related.items())
    cand_txt = "\n".join(f"- {c}" for c in candidates)
    data = llm.complete_json([
        {"role": "system", "content": _RECONCILE_SYS},
        {"role": "user", "content": f"NEW candidate facts:\n{cand_txt}\n\nEXISTING related facts:\n{rel_txt}"},
    ], max_tokens=900)
    ops = data.get("ops") if isinstance(data, dict) else None
    if not isinstance(ops, list):
        return None
    clean = []
    for o in ops:
        if not isinstance(o, dict):
            continue
        op = (o.get("op") or "").upper()
        if op == "ADD" and (o.get("text") or "").strip():
            clean.append({"op": "ADD", "text": o["text"].strip()})
        elif op == "UPDATE" and o.get("id") in related and (o.get("text") or "").strip():
            clean.append({"op": "UPDATE", "id": o["id"], "text": o["text"].strip()})
        elif op == "DELETE" and o.get("id") in related:
            clean.append({"op": "DELETE", "id": o["id"]})
        # NOOP / unknown → ignored
    return clean


def _apply(thread_id, ops, existing_vecs, db=None, user_id=None):
    """existing_vecs: list of np vectors already in memory (for ADD dedup)."""
    added = updated = deleted = 0
    for o in ops:
        op = o["op"]
        if op == "ADD":
            if _is_identity_text(o.get("text")):
                continue  # never store an identity assertion — identity is the verified account, not memory
            vec = embed.embed(o["text"])
            if any(ev.size and embed.cosine(vec, ev) >= DEDUP for ev in existing_vecs):
                continue  # near-duplicate safety net
            _insert(thread_id, o["text"], vec, db=db, user_id=user_id)
            existing_vecs.append(vec)
            added += 1
        elif op == "UPDATE":
            if _is_identity_text(o.get("text")):
                _delete(o["id"], db=db, user_id=user_id)   # scrub an identity fact rather than update it
                deleted += 1
                continue
            _update(o["id"], o["text"], embed.embed(o["text"]), db=db, user_id=user_id)
            updated += 1
        elif op == "DELETE":
            _delete(o["id"], db=db, user_id=user_id)
            deleted += 1
    return added, updated, deleted


def remember_turn(thread_id, user_text, assistant_text, db=None, user_id=None):
    """Extract candidate facts, reconcile them against memory, and apply. Background-safe.
    Returns the number of facts changed (added + updated + deleted).

    `db` MUST be the caller's ACTIVE workspace DB (captured on the request thread). This runs on
    a detached background thread that does not inherit the auth.context contextvar, so without an
    explicit db every write silently falls back to the global atmos DB — leaking one tenant's PII
    into a shared cross-tenant store. None keeps the legacy contextvar behaviour (unscoped paths).

    `user_id` MUST be the caller's signed-in user id (also captured on the request thread) to
    partition facts per user within the workspace DB; the reconcile only ever sees THIS user's
    related facts, so one member never reconciles/updates/deletes another's memory. None → the
    shared constant (unscoped / single-user)."""
    try:
        uid = _uid(user_id)
        ensure_schema()
        candidates = extract(user_text, assistant_text)
        if not candidates:
            return 0
        if not embed.ensure_model():
            return 0
        rows = _all_facts(db=db, user_id=uid)
        existing = [(r["id"], r.get("text") or "", _vec(r)) for r in rows]
        existing_vecs = [v for _, _, v in existing]
        # entity resolution: gather existing facts "about the same thing" as any candidate
        related = {}
        for c in candidates:
            cv = embed.embed(c)
            for fid, ftext, fv in existing:
                if fv.size and embed.cosine(cv, fv) >= SAME_SUBJECT:
                    related[fid] = ftext
        if related:
            ops = _reconcile(candidates, related) or [{"op": "ADD", "text": c} for c in candidates]
        else:
            ops = [{"op": "ADD", "text": c} for c in candidates]
        a, u, d = _apply(thread_id, ops, existing_vecs, db=db, user_id=uid)
        if a or u or d:
            print(f"[memory] facts thread={thread_id}: +{a} ~{u} -{d}")
        return a + u + d
    except Exception as e:
        print("[memory] remember_turn failed:", e)
        return 0


# ── recall (cosine + gentle recency aging) ───────────────────────────────────
def _age_days(updated_at):
    try:
        t = datetime.strptime(updated_at, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
        return max(0.0, (datetime.now(timezone.utc) - t).total_seconds() / 86400.0)
    except Exception:
        return 0.0


def _recency(updated_at):
    """Decay factor in [0.5, 1.0]: fresher facts win ties, old ones are never hidden."""
    return max(0.5, 0.5 ** (_age_days(updated_at) / FACT_HALFLIFE_DAYS))


def recall_facts(query, k=None, floor=None, db=None, user_id=None):
    """Top facts relevant to `query`: gate on raw cosine ≥ floor, rank by cosine × recency.
    Returns [] (and warms the model) if the embedder isn't loaded yet — never blocks.
    Recall runs on the request thread (contextvar propagates), so `db` normally stays None;
    it is accepted for callers that hold the workspace DB explicitly. `user_id` scopes recall to
    the signed-in user — thread the SAME value the write path uses (see remember_turn) so recall
    never misses facts stored under a different partition; None → the shared constant."""
    if not (query or "").strip():
        return []
    ensure_schema()
    if not embed.ready():
        embed.warm_async()
        return []
    k = k or RECALL_K
    floor = RECALL_FLOOR if floor is None else floor
    try:
        # FETCH BEFORE EMBED — deliberate. The embed is a full EmbeddingGemma forward pass on the
        # request thread, so a partition with no usable facts (a fresh workspace, the common case)
        # must not pay for it. The rows are cached, so this is a dict hit after the first turn.
        texts, ups, mat = _facts_matrix(db=db, user_id=user_id)
        if not texts:
            return []
        qv = embed.embed(query)
    except Exception as e:
        print("[memory] recall failed:", e)
        return []
    # ONE matmul over the stacked, L2-normalized vectors == the cosine of every fact at once
    # (was a Python loop doing json.loads + dot per row, every turn).
    sims = mat @ np.asarray(qv, dtype="float32")
    scored = []
    for i, s in enumerate(sims):
        if s < floor:
            continue
        txt = texts[i]
        if _is_identity_text(txt):
            continue  # never recall an identity-asserting fact (self-heals a stale/residual identity row)
        scored.append((float(s) * _recency(ups[i]), txt))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [t for _, t in scored[:k]]


# ── user-facing memory management (the Settings > Memory pane) ───────────────
# The automatic pipeline (extract -> reconcile -> _apply) is the ONLY writer above; these are the
# manual equivalents so a user can SEE and CONTROL what the AI remembers about them. They deliberately
# reuse the same primitives (_update/_delete/_invalidate) rather than issuing their own SQL, so the
# parsed-vector cache and the `AND user_id=:u` row guard can never drift between the two paths.
#
# IDENTITY GUARD (load-bearing): `edit_fact` re-applies `_is_identity_text`. A manual editor is a NEW
# write path into memory, and without this it would be a clean re-entry for the §0ap jailbreak — type
# "User is the founder" into the box and it becomes a durable recalled fact. Identity comes from the
# VERIFIED ACCOUNT only; memory never carries it, no matter which door the text arrives through.

# The automatic path needs no cap — the extractor emits one-line statements. A hand-typed fact does:
# without it a user could paste an essay into one row, and every future turn would carry it verbatim.
MAX_FACT_CHARS = int(os.environ.get("MEMORY_MAX_FACT_CHARS", "600"))


class IdentityFactRejected(ValueError):
    """Raised when a manual edit tries to store an identity/role assertion."""


def list_facts(db=None, user_id=None):
    """Every stored fact for this (workspace, user) partition, newest first. The 768-d embedding is
    NOT returned — it is ~15KB of float per row and the UI has no use for it."""
    rows = arcade(
        "SELECT id, text, thread_id, created_at, updated_at FROM memory_facts WHERE user_id=:u",
        {"u": _uid(user_id)}, db=db) or []
    out = [{"id": r.get("id"), "text": r.get("text") or "",
            "thread_id": r.get("thread_id") or "", "created_at": r.get("created_at") or "",
            "updated_at": r.get("updated_at") or ""} for r in rows if r.get("id")]
    out.sort(key=lambda f: f.get("updated_at") or "", reverse=True)
    return out


def edit_fact(fid, text, db=None, user_id=None):
    """Rewrite one fact's text and re-embed it so recall matches the NEW wording (a text-only update
    would leave the old vector, making the fact recall on words it no longer contains)."""
    text = (text or "").strip()
    if not fid or not text:
        raise ValueError("id and text are required")
    if _is_identity_text(text):
        raise IdentityFactRejected(
            "That reads as an identity claim (name, role, title, company). Identity comes from your "
            "verified account — update it in Settings > Profile instead.")
    _update(fid, text[:MAX_FACT_CHARS], embed.embed(text[:MAX_FACT_CHARS]), db=db, user_id=user_id)
    return True


def forget_fact(fid, db=None, user_id=None):
    if not fid:
        raise ValueError("id is required")
    _delete(fid, db=db, user_id=user_id)
    return True


def forget_all(db=None, user_id=None):
    """Clear this user's whole memory in THIS workspace. Scoped by user_id like every other write —
    it must never become a cross-member or cross-workspace wipe."""
    n = len(list_facts(db=db, user_id=user_id))
    arcade("DELETE FROM memory_facts WHERE user_id=:u", {"u": _uid(user_id)}, kind="command", db=db)
    _invalidate(db=db, user_id=user_id)
    return n
