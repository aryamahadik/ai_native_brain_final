"""
memory.casefile — the heavy-data tier: investigation case files stored ONCE by handle.

Store-once, versioned, content-addressed by handle (ArcadeDB, no Redis). On store we split
the result by TRUST CLASS:
  • GROUNDED (the only citable substrate) — evidence_chain (claims+node_id+cite+timestamp),
    evidence_payload (the (F#)-tagged verbatim spans), timeline rows, subgraph nodes, events
    (measured numbers), ruled_out / counter_evidence, ref_classes, evidence_frame.
  • DISPLAY-ONLY (never a citation source) — answer/root_cause/synth_reasoning/hypotheses prose.
A compact ~300-token hypothesis-framed HEADER is carried in context on follow-ups; only the
active case file's header is hot, and a turn pins ONE version (active_pin) so two versions are
never mixed mid-answer.

►► SEAM ◄◄  store_case_file() is the hook the investigation route will call with its final
result dict. Until then nothing calls it, so no header is ever injected.

Structured-ref index + micro-tools live in memory.refs; supersession/version-diff in
memory.freshness — both read the GROUNDED substrate this module persists.
"""

import json
import uuid

from .store import arcade, ensure_schema, now, HEADER_MAX_CHARS

# Fields that are the citable substrate (grounded). Everything else in the result —
# answer, root_cause, synth_reasoning, hypotheses, charts — is display-only.
_GROUNDED_KEYS = ("evidence_chain", "timeline", "events", "ruled_out", "counter_evidence",
                  "evidence_payload", "evidence_frame", "external_signals")


def cited_node_ids(payload):
    """The case file's OWN cited node-id set — the freshness key. Prefer the ACTUALLY-cited
    nodes (evidence_chain + timeline); fall back to subgraph nodes if those are absent."""
    p = payload or {}
    ids = []
    for ec in (p.get("evidence_chain") or []):
        if isinstance(ec, dict) and ec.get("node_id"):
            ids.append(str(ec["node_id"]))
    for tl in (p.get("timeline") or []):
        if isinstance(tl, dict) and tl.get("id"):
            ids.append(str(tl["id"]))
    if not ids:
        for n in ((p.get("subgraph") or {}).get("nodes") or []):
            nid = n.get("id") or n.get("node_id")
            if nid:
                ids.append(str(nid))
    seen, out = set(), []
    for i in ids:
        if i not in seen:
            seen.add(i)
            out.append(i)
    return out


def grounded_substrate(payload):
    """Extract the citable substrate (trust-class GROUNDED) from a result dict."""
    p = payload or {}
    g = {k: p.get(k) for k in _GROUNDED_KEYS if p.get(k) is not None}
    g["nodes"] = (p.get("subgraph") or {}).get("nodes") or []
    cf = p.get("case_file") or {}
    if cf.get("ref_classes"):
        g["ref_classes"] = cf["ref_classes"]
    g["confidence"] = p.get("confidence")
    g["caveat"] = p.get("caveat")
    return g


def case_file_header(payload, handle=""):
    """Compact (~300-token) hypothesis-framed header. Every field optional; causality is
    framed as a query-time hypothesis, never asserted as stored fact."""
    p = payload or {}
    lines = [f"[ACTIVE INVESTIGATION · case file {handle}]" if handle else "[ACTIVE INVESTIGATION]"]
    if p.get("query"):
        lines.append(f"Question: {p['query']}")
    hyp = p.get("root_cause") or (p.get("answer") or "").strip().split("\n")[0]
    if hyp:
        lines.append(f"Working hypothesis (NOT established fact): {hyp[:300]}")
    conf, caveat = p.get("confidence"), p.get("caveat")
    if conf or caveat:
        lines.append("Confidence: " + " — ".join(s for s in [str(conf) if conf else "", caveat or ""] if s))
    fr = p.get("evidence_frame") or {}
    scope = []
    if fr.get("integrations"):
        ints = fr["integrations"]
        scope.append(", ".join(ints) if isinstance(ints, list) else str(ints))
    if fr.get("window"):
        w = fr["window"]
        scope.append(w.get("source") if isinstance(w, dict) else str(w))
    if scope:
        lines.append("Scope: " + " · ".join(s for s in scope if s))
    ev = p.get("events") or {}
    if ev.get("total_events"):
        lines.append(f"Measured: {ev.get('total_events')} events "
                     f"({ev.get('failure_events', '?')} failed / {ev.get('success_events', '?')} ok)")
    if p.get("missing_data"):
        lines.append(f"Missing data: {str(p['missing_data'])[:200]}")
    nodes = cited_node_ids(p)
    if nodes:
        lines.append("Cited nodes: " + ", ".join(nodes[:8]) + (f" (+{len(nodes) - 8} more)" if len(nodes) > 8 else ""))
    lines.append("Sections on request: answer, evidence_chain, ruled_out, timeline, counter_evidence.")
    lines.append("Grounding rule: to answer specifics, cite the exact case-file span — never invent.")
    return "\n".join(lines)[:HEADER_MAX_CHARS]


def _next_version(handle):
    try:
        rows = arcade("SELECT version FROM casefile_artifacts WHERE handle=:h ORDER BY version DESC LIMIT 1",
                      {"h": handle})
        return (int(rows[0]["version"]) + 1) if rows else 1
    except Exception:
        return 1


def store_case_file(thread_id, payload):
    """►► SEAM ◄◄  Store an investigation result as a versioned, immutable, trust-class-tagged
    artifact and make it the active case file for `thread_id`. Returns the stable handle.
    Also indexes the grounded refs (for the micro-tools) and records a version-diff on
    supersession — both via sibling modules to keep this one focused."""
    ensure_schema()
    query = (payload or {}).get("query") or ""
    handle = uuid.uuid5(uuid.NAMESPACE_URL, f"{thread_id}:{query}").hex[:16]
    version = _next_version(handle)
    header = case_file_header(payload, handle)
    node_ids = cited_node_ids(payload)
    grounded = grounded_substrate(payload)
    try:
        arcade("UPDATE casefile_artifacts SET is_active=false WHERE thread_id=:t",
               {"t": thread_id}, kind="command")
    except Exception:
        pass
    arcade(
        "INSERT INTO casefile_artifacts SET id=:id, handle=:h, thread_id=:t, version=:v, "
        "payload=:p, grounded=:g, header=:hd, node_ids=:n, confidence=:cf, stale=false, "
        "is_active=true, created_at=:c",
        {"id": str(uuid.uuid4()), "h": handle, "t": thread_id, "v": version,
         "p": json.dumps(payload or {}), "g": json.dumps(grounded), "hd": header,
         "n": json.dumps(node_ids), "cf": str((payload or {}).get("confidence") or ""), "c": now()},
        kind="command",
    )
    # build the deterministic ref index for the micro-tools (best-effort)
    try:
        from . import refs
        refs.index_case_file(handle, version, payload)
    except Exception as e:
        print("[memory] ref index failed:", e)
    # reactive supersession: record the version-diff vs the prior version
    if version > 1:
        try:
            from . import freshness
            freshness.record_supersession(handle, version)
        except Exception as e:
            print("[memory] supersession diff failed:", e)
    # P2-safe episodic digest (refs only). Backgrounded — it embeds the question, which can
    # trigger a cold model load; the store path itself stays fast (artifact + ref index are
    # model-free and already done).
    try:
        import threading
        import contextvars
        from . import episodic
        # SEC (I002-class): snapshot the request's workspace contextvars and run episodic.record inside a
        # copy — a bare Thread does NOT inherit them, so store._active_db() would fall back to the GLOBAL
        # atmos DB (cross-tenant episodic-memory sink). Mirrors server._spawn_remember_turn.
        _ctx = contextvars.copy_context()
        threading.Thread(target=lambda: _ctx.run(episodic.record, thread_id, payload, handle),
                         daemon=True).start()
    except Exception as e:
        print("[memory] episodic record failed:", e)
    return handle


def _row(handle, version=None, thread_id=None):
    # Object-level scoping: when `thread_id` is supplied the read is bound to the owning
    # thread so a (derivable) handle alone can't read another thread's case file. Values are
    # always parameterized; the WHERE clause is assembled from fixed literals only.
    where = "handle=:h"
    params = {"h": handle}
    if thread_id:
        where += " AND thread_id=:t"
        params["t"] = thread_id
    if version is not None:
        rows = arcade(f"SELECT FROM casefile_artifacts WHERE {where} AND version=:v LIMIT 1",
                      {**params, "v": int(version)})
    else:
        rows = arcade(f"SELECT FROM casefile_artifacts WHERE {where} ORDER BY version DESC LIMIT 1",
                      params)
    return rows[0] if rows else None


def get_case_file(handle, version=None, thread_id=None):
    """Read a stored case file by handle. When `thread_id` is provided the read is SCOPED to
    that owning thread (object-level authz): the caller must supply the owning thread_id, so a
    handle — which is a derivable uuid5 over thread_id:query, not a capability secret — cannot
    by itself read another thread's case file within the workspace. Returns None on mismatch."""
    ensure_schema()
    row = _row(handle, version, thread_id)
    if not row:
        return None
    for col, empty in (("payload", "{}"), ("grounded", "{}"), ("node_ids", "[]")):
        try:
            row[col] = json.loads(row.get(col) or empty)
        except Exception:
            pass
    return row


def grounded_of(handle, version=None, thread_id=None):
    """The trust-class GROUNDED substrate of a stored case file (what micro-tools cite).
    Pass `thread_id` to scope the read to the owning thread (see get_case_file)."""
    cf = get_case_file(handle, version, thread_id)
    return (cf or {}).get("grounded") or {}


def active_pin(thread_id):
    """Pin the thread's active case file for a whole turn: {handle, version, stale} or None.
    Read once at turn start so a mid-turn supersession can't mix two versions."""
    if not thread_id:
        return None
    ensure_schema()
    try:
        rows = arcade("SELECT handle, version, stale FROM casefile_artifacts "
                      "WHERE thread_id=:t AND is_active=true ORDER BY version DESC LIMIT 1",
                      {"t": thread_id})
    except Exception:
        return None
    if not rows:
        return None
    r = rows[0]
    return {"handle": r.get("handle"), "version": int(r.get("version", 1)), "stale": bool(r.get("stale"))}


def active_header(thread_id):
    """The header for the thread's active (non-stale) case file, '' if none."""
    if not thread_id:
        return ""
    ensure_schema()
    try:
        rows = arcade("SELECT header, stale FROM casefile_artifacts WHERE thread_id=:t AND is_active=true "
                      "ORDER BY version DESC LIMIT 1", {"t": thread_id})
    except Exception:
        return ""
    if not rows:
        return ""
    if rows[0].get("stale"):
        # freshness bridge flagged it — surface a stale notice instead of trusting the header
        return ("[ACTIVE INVESTIGATION — STALE]\nThe stored case file's cited evidence changed "
                "in the knowledge graph; its conclusions may be out of date. Re-investigate to refresh.")
    return rows[0].get("header") or ""
