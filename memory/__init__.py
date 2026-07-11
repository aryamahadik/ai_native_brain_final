"""
Chat memory layer (OSS/free, ArcadeDB-backed) — package entry + orchestrator.

Public API (what server.py calls — unchanged across the build):
    recall_context(thread_id, query) -> str      # memory block injected into the system prompt
    remember_turn(thread_id, user, assistant)    # learn from a finished turn (background-safe)
    store_case_file(thread_id, payload) -> handle # ►► SEAM ◄◄ investigation wires here later
    get_case_file(handle, version=None) -> dict|None
    active_header(thread_id) -> str

Tiers (focused modules): store (db+schema+config), embed (shared EmbeddingGemma), llm
(extraction/reconcile/compaction), facts (long-term semantic), session (working turns +
compaction), profile (synthesized bio), casefile (heavy-data artifact store), refs (structured
index + micro-tools), grounding (two-step span grounding + self-consistency gate), freshness
(staleness bridge + supersession), episodic (P2-safe cross-session digest). This file only
ORCHESTRATES them — pure read/observe of the conversation; never writes the KG.
"""

from .store import MEMORY_ENABLED
from . import facts, casefile, session, profile, grounding, freshness, episodic, datalookup, store
from .casefile import store_case_file, get_case_file, active_header, case_file_header  # noqa: F401

__all__ = ["recall_context", "remember_turn", "store_case_file", "get_case_file",
           "active_header", "case_file_header", "data_lookup"]


def data_lookup(thread_id, query):
    """EXACT, consistent, funnel-scoped answer to a data-count/list/breakdown follow-up, computed
    by filtering the investigation's cached scoped events. None if not a data lookup / no scope —
    then the caller falls back to the static investigation context. Pure + in-process (no torch)."""
    if not MEMORY_ENABLED:
        return None
    try:
        return datalookup.lookup(thread_id, query)
    except Exception as e:
        print("[memory] data_lookup error:", e)
        return None


def _case_file_block(thread_id, query):
    """The heavy-data block for a thread with an active case file: a lazy freshness check, the
    orientation header (or a STALE notice), a supersession note, and — when fresh — the exact
    grounded verbatim spans for this query with the confidence/ruled-out constraints. '' if the
    thread has no active case file."""
    pin = casefile.active_pin(thread_id)
    if not pin:
        return ""
    try:
        freshness.check_freshness(thread_id)   # lazy pull-based invalidation; may mark STALE
    except Exception as e:
        print("[memory] freshness error:", e)
    parts = []
    try:
        note = freshness.supersession_note(thread_id)
        if note:
            parts.append(note)
    except Exception as e:
        print("[memory] supersession note error:", e)
    header = casefile.active_header(thread_id)   # STALE notice if stale, else the header
    if header:
        parts.append(header)
    try:
        g = grounding.ground_followup(thread_id, query)
        if g and g.get("mode") == "grounded" and g.get("block"):
            parts.append(g["block"])
    except Exception as e:
        print("[memory] grounding error:", e)
    return "\n\n".join(p for p in parts if p)


def recall_context(thread_id, query):
    """The memory block prepended to the system prompt for this turn, in cache-stable order:
    PROFILE → FACTS → earlier-conversation COMPACTION → active CASE FILE (header + grounded
    spans, freshness-checked) → else a P2-safe EPISODIC advisory. '' when there's nothing.
    Every tier is best-effort and isolated — one failing never breaks the turn."""
    if not MEMORY_ENABLED:
        return ""
    # Per (workspace-db, signed-in user): scope the profile + facts injected into THIS turn's system
    # prompt to the current member, so member B never recalls member A's private facts/bio within a
    # shared workspace (I028/I038). Resolved on the request thread where the active_user contextvar is
    # set; falls back to the legacy 'default' only when genuinely unscoped (unauth / AUTH_REQUIRED=0).
    uid = store.active_user_id()
    blocks = []
    try:
        prof = profile.profile_text(user_id=uid)
        if prof:
            blocks.append("[USER PROFILE]\n" + prof)
    except Exception as e:
        print("[memory] profile recall error:", e)
    try:
        f = facts.recall_facts(query, user_id=uid)
        if f:
            blocks.append("[WHAT YOU REMEMBER ABOUT THE USER]\n" + "\n".join(f"- {x}" for x in f))
    except Exception as e:
        print("[memory] facts recall error:", e)
    try:
        comp = session.compaction_block(thread_id)
        if comp:
            blocks.append(comp)
    except Exception as e:
        print("[memory] compaction recall error:", e)
    cf_block = _case_file_block(thread_id, query)
    if cf_block:
        blocks.append(cf_block)
    else:
        try:
            adv = episodic.advisory_note(query)   # only when this thread has no active case file
            if adv:
                blocks.append(adv)
        except Exception as e:
            print("[memory] episodic advisory error:", e)
    return "\n\n".join(blocks)


def remember_turn(thread_id, user_text, assistant_text):
    """Learn from a finished turn: reconcile long-term facts, rebuild the profile if they
    changed, and roll up older turns into the thread's compaction summary. Daemon-thread safe.
    (Case-file storage + episodic digest happen in store_case_file — the investigation seam.)"""
    if not MEMORY_ENABLED:
        return
    # Same per-user partition as recall (see recall_context). This runs inside the request's copied
    # context (server._spawn_remember_turn → copy_context().run), so active_user_id() resolves to the
    # signing member here on the daemon thread — write and read stay symmetric under 'default'.
    uid = store.active_user_id()
    changed = facts.remember_turn(thread_id, user_text, assistant_text, user_id=uid) or 0
    if changed:
        try:
            profile.rebuild(user_id=uid)
        except Exception as e:
            print("[memory] profile rebuild error:", e)
    try:
        session.maybe_compact(thread_id)
    except Exception as e:
        print("[memory] compaction error:", e)
