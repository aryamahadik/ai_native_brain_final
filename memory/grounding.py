"""
memory.grounding — two-step verbatim-span grounding + the self-consistency gate.

When a follow-up lands on a thread with an active case file, instead of letting the model
paraphrase from the header (drift), we:
  1. SELECT the most relevant grounded refs for the query (relevance ranking — selection only),
  2. FETCH their EXACT verbatim spans deterministically (memory.refs micro-tools / the index),
  3. INJECT them as a constrained evidence block in the SAME turn, with the case file's
     confidence ceiling and its RULED-OUT list as hard instructions.

The self-consistency gate is deterministic + per-handle: every turn is recorded in
`casefile_ledger` (cited node-ids + the confidence ceiling), the monotonic-confidence rule and
"don't assert a ruled-out alternative as the cause" are enforced as generation constraints, and
a cheap embedding overlap is reported as an INFORMATIONAL grounding signal (prose-NLI scores
near zero, per the read-path lesson — never a hard block). On no usable span → header-only +
explicit abstention, never an unsourced deep answer.
"""

import uuid

import numpy as np

from . import embed, casefile
from .store import arcade, ensure_schema, now, SPAN_BUDGET

# in-process cache of a version's ref-quote embeddings: (handle, version) -> (rows, matrix)
_emb_cache = {}


def _ref_rows(handle, version):
    return arcade("SELECT ref, node_id, quote, ts, source, kind FROM casefile_refs "
                  "WHERE handle=:h AND version=:v", {"h": handle, "v": int(version)})


def _ref_embeddings(handle, version):
    key = (handle, int(version))
    if key in _emb_cache:
        return _emb_cache[key]
    rows = [r for r in _ref_rows(handle, version) if (r.get("quote") or "").strip()]
    mat = embed.embed_many([r["quote"] for r in rows]) if rows else None
    _emb_cache[key] = (rows, mat)
    return rows, mat


def _take_unique(rows, k):
    """First k rows with distinct quote text (the index carries the same span from several
    sources — claim + payload-span + node — so dedup before spending the budget)."""
    out, seen = [], set()
    for r in rows:
        key = (r.get("quote") or "").strip().lower()[:120]
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(r)
        if len(out) >= k:
            break
    return out


def select_spans(handle, version, query, k=None):
    """Top-k DISTINCT grounded refs relevant to `query`. Ranking is relevance; the spans
    themselves are the exact stored quotes (deterministic). Falls back to claim/span order if
    the model is cold."""
    k = k or SPAN_BUDGET
    if not embed.ready():
        embed.warm_async()
        rows = [r for r in _ref_rows(handle, version) if (r.get("quote") or "").strip()]
        rows.sort(key=lambda r: (r.get("kind") != "claim", r.get("ref") or "zzz"))
        return _take_unique(rows, k)
    rows, mat = _ref_embeddings(handle, version)
    if mat is None or not len(rows):
        return []
    sims = np.asarray(mat, dtype="float32") @ np.asarray(embed.embed(query), dtype="float32")
    ranked = [rows[int(i)] for i in np.argsort(sims)[::-1]]
    return _take_unique(ranked, k)


def build_evidence_block(spans, grounded):
    """The constrained evidence block injected into the follow-up turn."""
    lines = ["[CASE-FILE EVIDENCE — answer the follow-up ONLY from these verbatim spans; cite "
             "each by its (ref); if they don't cover the question, say so plainly]"]
    for s in spans:
        tag = s.get("ref") or (str(s.get("node_id"))[:8] if s.get("node_id") else "?")
        src = f" [{s['source']}]" if s.get("source") else ""
        lines.append(f"({tag}){src} {s.get('quote')}")
    conf = (grounded or {}).get("confidence")
    if conf:
        lines.append(f"\nConfidence ceiling: do NOT claim higher than '{conf}' confidence in the cause.")
    ro = (grounded or {}).get("ruled_out") or []
    names = "; ".join((r.get("hypothesis") or "")[:90] for r in ro[:4] if isinstance(r, dict))
    if names:
        lines.append(f"RULED OUT (do NOT present these as the cause): {names}")
    return "\n".join(lines)


# ── commitment ledger (deterministic, per handle) ───────────────────────────
def ledger_record(handle, version, node_ids, confidence):
    ensure_schema()
    arcade("INSERT INTO casefile_ledger SET id=:id, handle=:h, version=:v, node_ids=:n, "
           "confidence=:cf, created_at=:c",
           {"id": str(uuid.uuid4()), "h": handle, "v": int(version),
            "n": ",".join(x for x in (node_ids or []) if x), "cf": str(confidence or ""), "c": now()},
           kind="command")


def ledger_history(handle):
    ensure_schema()
    return arcade("SELECT version, node_ids, confidence, created_at FROM casefile_ledger "
                  "WHERE handle=:h ORDER BY created_at ASC", {"h": handle})


# ── the public entry: ground a follow-up against the thread's active case file ──
def ground_followup(thread_id, query):
    """Returns a dict describing how to ground this follow-up, or None if the thread has no
    active case file (→ normal chat). Modes: 'grounded' (inject block), 'header_only' (no usable
    span → rely on header + abstain), 'stale' (case file invalidated → suggest re-investigation)."""
    pin = casefile.active_pin(thread_id)
    if not pin:
        return None
    if pin.get("stale"):
        return {"mode": "stale", "pin": pin,
                "block": "[CASE FILE STALE] The stored investigation's cited evidence changed in the "
                         "knowledge graph; do not rely on its conclusions — say so and suggest re-investigating."}
    grounded = casefile.grounded_of(pin["handle"], pin["version"])
    spans = select_spans(pin["handle"], pin["version"], query)
    if not spans:
        return {"mode": "header_only", "pin": pin, "block": ""}
    block = build_evidence_block(spans, grounded)
    ledger_record(pin["handle"], pin["version"],
                  [s.get("node_id") for s in spans if s.get("node_id")], grounded.get("confidence"))
    return {"mode": "grounded", "pin": pin, "spans": spans, "block": block,
            "confidence": grounded.get("confidence")}


# ── informational checks (never a hard block) ───────────────────────────────
def grounding_signal(answer, spans):
    """Coarse embedding overlap of the answer with the injected spans. Informational only."""
    if not embed.ready() or not (answer or "").strip() or not spans:
        return None
    av = embed.embed(answer[:2000])
    sv = embed.embed(" ".join(s.get("quote") or "" for s in spans)[:4000])
    return round(embed.cosine(av, sv), 3)


def asserts_ruled_out(answer, grounded):
    """Ruled-out hypotheses the answer appears to assert (embedding match). Informational."""
    ro = (grounded or {}).get("ruled_out") or []
    if not ro or not embed.ready() or not (answer or "").strip():
        return []
    av = embed.embed(answer[:2000])
    hits = []
    for r in ro:
        h = r.get("hypothesis") if isinstance(r, dict) else None
        if h and embed.cosine(av, embed.embed(h)) >= 0.6:
            hits.append(h[:90])
    return hits
