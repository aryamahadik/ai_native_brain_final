"""EXHAUSTIVE retrieval over the KG — "every X", not "the best X".

WHY THIS EXISTS. `kg_worker._h_graph_search` is a RANKER: dense + BM25 + one graph hop, fused by
weighted RRF and cut to a hard top-40 (`kg_worker.py:531`). Ranking answers "find records about X"
well — measured nDCG@10 0.868 (§0bh) — but it structurally cannot answer "every record mentioning
X" or "in what order did these happen", because a top-k list is a sample and the question asks for
a set. §0bm measured that exact gap: `event_ordering` evidence recall **3.0%** through top-k.

WHAT IS BORROWED, AND WHAT IS DELIBERATELY NOT. `brain/read/rag/` was built and tuned on FLAT
CONVERSATION TRANSCRIPTS (BEAM-1M: +24.0 recall, p=0.0175) and measured a clean NULL on
single-document QA (LongBench v2: 57.4 -> 55.6, p=1.00). A knowledge graph is structurally closer to
the second. So only the SUBSTRATE-NEUTRAL minority is used here — the parts that touch nothing but
`text` and `ordinal`:

  WIRED   `retrieve.sweep` + `corpus.phrase_hits`  — uncapped, exact, model-free; iterates to
          saturation and REPORTS `saturated` vs `truncated`, which is the whole point.
  WIRED   the coverage/absence disclosure (re-implemented here, see DISCLOSURE below).
  ADAPTED the planner's anchors — its DETERMINISTIC `_fallback` extraction only.

  SKIPPED `planner.analyze()`  — one hosted LLM call that SELECTS the retriever. Through
          `llm_core.PRODUCT_CHAIN` (3 models x 3 attempts + backoff) its worst case is
          3*(3*45+4.5) = **418.5s inside a 120s RPC cap** (`agentloop/tools_kg.py` _RPC_TIMEOUT).
          That is the §0ba/§0bb/§0bc nested-budget defect class — an inner budget larger than its
          outer cap, failing silently. The AGENT picks the strategy instead, as a tool argument: it
          is already a native function-caller looking at the whole conversation, which is strictly
          more information than a restated question gives a second classifier (§0al, one layer down).
  SKIPPED `retrieve.multihop` — mines anchors from hop-1 TEXT, i.e. a lexical proxy for an edge.
          The KG has REAL edges with trust/confidence weighting (`kg_worker` graph leg). Replacing a
          real traversal with a proxy for one is a downgrade.
  SKIPPED `answer.py`  — a SECOND LLM inside a tool call (worst case 823.5s) that RAISES on chain
          exhaustion, and returns prose with `#N` ordinals: no recipe, no SQL, no rows_scanned. The
          agent loop already composes the answer.
  SKIPPED `ledger.py`  — up to 200 LLM calls; and the KG already has a WRITE-TIME fact store
          (`kg_node_facts`) with provenance and NLI verification. A second, unverified, LLM-extracted
          fact tier over a verified one is a grounding regression.
  SKIPPED `frame.drift` / `conflicts` / `standing_facts` — all three gate on the literal speaker
          string `"user"`. Over a KG the speakers are jira/sentry/stripe, so `standing_facts` returns
          nothing BY CONSTRUCTION, and its `_DIRECTIVE` regex (`i prefer|please|from now on`) is a
          chat-assistant instruction detector with no meaning over telemetry.
  SKIPPED `corpus.window(+/-1)` — "a pronoun's referent is in the previous turn". Over a KG,
          ordinal-adjacent nodes are a different record entirely; this would inject noise.

⚠️ NEVER import `llm_core` in this module. That is asserted by the gate, because every budget that
would break the lane comes in through it.

DISCLOSURE IS THE CONTRACT, NOT A NICETY. The lane's whole value is that a number arrives with a
reproducible recipe (§0h). `retrieve.sweep` computes three things that can each silently change the
SCOPE of the answer, and the upstream renderer surfaces none of them:
  1. it DROPS hub anchors (`report["dropped_hubs"]`) — so "how many tickets mention checkout" can
     quietly stop being about checkout;
  2. it TRUNCATES to a budget by relevance (`report["truncated"]`);
  3. `phrase_hits` falls back to the AND of stemmed tokens and then, if that is empty, to the
     RAREST TOKEN ALONE (`corpus.py`) — a scoped question quietly becomes a differently-scoped one.
Each produces a fluent, confident number about a set the user did not ask for. So this module NEVER
emits a bare total: every one of the three appears in the model-facing string, or the tool is a
downgrade on exactly the axis the lane exists to protect.
"""

from __future__ import annotations

import os
import re
import time

# The rag package is imported for its SUBSTRATE-NEUTRAL retrieval primitives only.
from .rag import retrieve as _retrieve
from .rag.corpus import Corpus, norm

# Longest per-node text indexed into the corpus. The postings pass is one Python scan over this, so
# it bounds both build time and memory.
TEXT_CAP = int(os.environ.get("KG_SWEEP_TEXT_CAP", "4000"))
# Cooperative in-handler deadline. LOAD-BEARING: `agentloop/loop.py` `_exec` is a bare
# `yield from h(args, trace)` with NO per-tool watchdog, and kg_worker's `_LOCK` is process-wide, so
# an overrunning sweep blocks kg_count/graph_search for EVERY concurrent workspace while /health
# stays green (so the server will not recycle it). Nothing above can pre-empt this call.
#   MAX_SEC (20) < _RPC_TIMEOUT (120) < AGENTLOOP_MAX_SEC (300)
MAX_SEC = float(os.environ.get("KG_SWEEP_MAX_SEC", "20"))
# Corpus build ceiling at worker startup. The worker binds its port only AFTER loading, so an
# overrun fails the WHOLE lane, not just this tool. Must fit inside AGENT_KG_WORKER_BOOT_SEC (90)
# alongside KG.load + field_index + embedder warm + BM25.
BUILD_MAX_SEC = float(os.environ.get("KG_SWEEP_BUILD_MAX_SEC", "30"))
# Chronology rows shown. The upstream frame labels its equivalent "every mention" while keeping only
# head-20 + tail-20 — an undeclared cap presented as complete. Here the cap is always stated.
TIMELINE_MAX = int(os.environ.get("KG_SWEEP_TIMELINE_MAX", "40"))
MAX_LIST = int(os.environ.get("KG_SWEEP_MAX_LIST", "40"))

_STOP = {
    "the", "a", "an", "and", "or", "of", "in", "on", "for", "to", "is", "are", "was", "were", "be",
    "with", "at", "by", "from", "as", "that", "this", "it", "all", "every", "list", "show", "me",
    "what", "which", "how", "many", "much", "did", "do", "does", "have", "has", "had", "our", "my",
    "give", "find", "get", "there", "their", "them", "they", "we", "us", "you", "order", "when",
}
_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._\-/]{1,}")


def anchors_from(query: str, extra=()) -> list[str]:
    """DETERMINISTIC anchor extraction — the planner's `_fallback`, without the LLM call.

    Caller-supplied anchors win: the agent named the concrete things, and it saw the conversation.
    Everything else is a content-word fallback so a query with no explicit anchors still sweeps."""
    out, seen = [], set()
    for a in list(extra or []):
        a = str(a or "").strip()
        if a and norm(a) not in seen:
            seen.add(norm(a))
            out.append(a)
    if out:
        return out[:8]
    for m in _TOKEN.finditer(str(query or "")):
        w = m.group(0)
        if len(w) < 3 or w.lower() in _STOP or norm(w) in seen:
            continue
        seen.add(norm(w))
        out.append(w)
    return out[:8]


def corpus_for_kg(KG, sparse=None, dense_ids=None, dense_M=None, deadline=None):
    """Build a Corpus over the RESIDENT KG. No DB access, no model, no embedding.

    Everything needed is already in the worker: `KG.load()` pulls FULL untruncated
    `normalized_text` into RAM, `node_text()` renders it at any cap, and the worker already holds a
    unit-normalised dense matrix and a persisted BM25 index. So the only NEW structure is the
    postings map — one Python pass over text.

    ⚠️ `index(dense=True)` would RE-EMBED every unit (batches of 16, ~82 texts/s MPS) — ~276s for
    22.6k nodes, on every restart, uncached. We assign the worker's existing matrix instead. Without
    `_mat`, `dense_scores` returns zeros and the sweep's truncation cut becomes arbitrary; without
    `_bm25`, the seed ranker silently collapses to nothing.
    """
    t0 = time.perf_counter()
    c = Corpus(f"kg_{getattr(KG, 'sig', '')}")

    def _ts(nid, n):
        if n.get("node_type") != "signal":
            return None
        try:
            return KG.signal_timestamp(nid)
        except Exception:
            return None

    rows = []
    for nid, n in KG.nodes.items():
        rows.append((_ts(nid, n), str(nid), n))
    # ORDINAL = CHRONOLOGICAL RANK. Ordinal is load-bearing in the corpus, and over a KG the arrow of
    # time is the signal timestamp. Untimestamped nodes (entities, topics) sort last with a str(nid)
    # tiebreak, so the order is TOTAL and deterministic run to run.
    rows.sort(key=lambda r: (r[0] is None, r[0] or "", r[1]))

    for ts, nid, n in rows:
        if deadline and time.perf_counter() > deadline:
            raise TimeoutError("corpus build exceeded its budget")
        try:
            txt = KG.node_text(nid, TEXT_CAP) or ""
        except Exception:
            txt = ""
        if not txt.strip():
            continue
        # speaker STAYS None — every speaker-keyed frame feature is deliberately unused here.
        c.add(txt, uid=nid, ts=ts, block=(n.get("integration") or None))

    # postings ONLY. dense/sparse are assigned from what the worker already built.
    c.index(dense=False, sparse=False, postings=True)

    if sparse is not None:
        # Same key space: sparse_index is keyed by node_id and Corpus uids ARE node_ids.
        c._bm25 = sparse                                          # noqa: SLF001
    if dense_M is not None and dense_ids is not None:
        try:
            import numpy as _np
            pos = {str(nid): i for i, nid in enumerate(dense_ids)}
            idx, keep = [], []
            for u in c.units:
                p = pos.get(str(u.uid))
                if p is not None:
                    idx.append(p)
                    keep.append(u.ordinal)
            if idx:
                sub = dense_M[_np.asarray(idx, dtype="int64")]
                # A node with no embedding gets a zero row, so ordinals stay aligned 1:1 with units.
                M = _np.zeros((len(c.units), sub.shape[1]), dtype="float32")
                M[_np.asarray(keep, dtype="int64")] = sub
                c._mat = M                                        # noqa: SLF001
        except Exception as e:                                    # noqa: BLE001
            print(f"[kg_sweep] dense reuse failed (truncation cut degrades): "
                  f"{type(e).__name__}: {e}", flush=True)
    print(f"[kg_sweep] corpus ready: {len(c.units):,} units, "
          f"{time.perf_counter() - t0:.1f}s", flush=True)
    return c


def _label(KG, nid, cap=110):
    try:
        t = (KG.node_text(nid, cap) or KG.label(nid) or "").strip()
    except Exception:
        t = str(nid)
    return " ".join(t.split())[:cap]


def sweep_answer(KG, corpus, query, anchors=(), integrations=(), timeline=False, deadline=None):
    """Exhaustive sweep -> (text, steps, receipt, data), the same 4-tuple every handler returns.

    The string ALWAYS carries found/returned/truncated/saturated, the dropped hub anchors and the
    mined aliases — see DISCLOSURE in the module docstring."""
    t0 = time.perf_counter()
    anc = anchors_from(query, anchors)
    if not anc:
        return ("[TOOL ERROR] graph_sweep needs something concrete to sweep for — pass `anchors` "
                "(a version, an error class, a service, a ticket key).", [], None, None)

    ords, rep = _retrieve.sweep(corpus, query, anc)
    if deadline and time.perf_counter() > deadline:
        return ("[TOOL ERROR] graph_sweep exceeded its time budget; nothing was returned. Narrow "
                "the anchors, or use graph_search for a ranked sample.", [], None, None)

    uids = [corpus.units[o].uid for o in ords if 0 <= o < len(corpus.units)]
    if integrations:
        want = {str(i).strip().lower() for i in integrations if str(i).strip()}
        keep = []
        for o, u in zip(ords, uids):
            n = KG.nodes.get(u) or {}
            if str(n.get("integration") or "").lower() in want:
                keep.append((o, u))
        ords = [o for o, _ in keep]
        uids = [u for _, u in keep]

    found, returned = int(rep.get("found", 0)), len(uids)
    truncated, saturated = int(rep.get("truncated", 0)), bool(rep.get("saturated"))
    dropped = list(rep.get("dropped_hubs") or [])
    mined = list(rep.get("mined") or [])

    # ── the model-facing string. Completeness claim FIRST, because it is what a count means.
    if saturated and not truncated:
        head = (f"{returned} record(s) — this is EVERY record matching {anc} "
                f"(the sweep saturated: another round found nothing new).")
    elif truncated:
        head = (f"{returned} record(s) shown of {found} found — TRUNCATED, {truncated} not shown "
                f"(cut by relevance to the query). This is NOT the complete set; the total found "
                f"is {found}.")
    else:
        head = (f"{returned} record(s) matching {anc}. The sweep stopped at its round limit before "
                f"saturating, so treat this as a lower bound, not a complete set.")
    if integrations:
        head += f" Filtered to {', '.join(sorted(integrations))} (from {len(ords) and found or found} pre-filter)."

    notes = []
    if dropped:
        # THE SCOPE CHANGE THE UPSTREAM RENDERER HIDES.
        notes.append(f"⚠️ SCOPE: dropped {dropped} as too common to sweep on (each matches a large "
                     f"share of the graph), so this answer is NOT scoped by {'/'.join(dropped)}.")
    if mined:
        notes.append(f"Also followed related terms found in the matches: {', '.join(mined[:8])}.")
    if not returned:
        # Exact and exhaustive, so absence is a FACT — strictly stronger than a ranker's empty list.
        head = (f"NONE. No record anywhere in the graph contains {anc}"
                + (f" within {', '.join(sorted(integrations))}" if integrations else "")
                + ". This is exhaustive, not a ranking miss — those terms do not occur.")

    lines = []
    for u in uids[:MAX_LIST]:
        n = KG.nodes.get(u) or {}
        src = f"{n.get('integration') or '?'}/{n.get('stream') or n.get('node_type') or '?'}"
        lines.append(f"· [{src}] {_label(KG, u)}")
    if returned > MAX_LIST:
        lines.append(f"… and {returned - MAX_LIST} more (listed {MAX_LIST} of {returned}).")

    tl = []
    if timeline:
        stamped = [(corpus.by_uid[u].ts, u) for u in uids if u in corpus.by_uid and corpus.by_uid[u].ts]
        stamped.sort()
        shown = stamped[:TIMELINE_MAX]
        # The cap is DECLARED. Calling a capped list "every mention" is the exact contract inversion
        # this module exists to avoid.
        tl.append(f"[CHRONOLOGY — oldest first, {len(shown)} of {len(stamped)} timestamped]")
        for ts, u in shown:
            tl.append(f"  {ts}  {_label(KG, u, 80)}")
        if len(stamped) < returned:
            tl.append(f"  ({returned - len(stamped)} matched record(s) carry no derivable timestamp "
                      f"and are not in this chronology.)")

    ms = (time.perf_counter() - t0) * 1000.0
    text = "\n".join([head] + ([""] + notes if notes else []) + ([""] + lines if lines else [])
                     + ([""] + tl if tl else []))
    steps = [{"kind": "graph", "title": f"Swept the graph · {returned} record(s)",
              "detail": f"{ms:.0f}ms · {'saturated' if saturated else 'round-limited'}"
                        + (f" · {truncated} truncated" if truncated else "")}]
    receipt = {"query": query, "anchors": anc, "found": found, "returned": returned,
               "truncated": truncated, "saturated": saturated, "dropped_hubs": dropped,
               "mined": mined, "integrations": list(integrations) or "all",
               "ms": round(ms, 1), "node_ids": uids[:200], "exhaustive": True}
    data = ({"columns": ["Source", "Record"],
             "rows": [[f"{(KG.nodes.get(u) or {}).get('integration') or '?'}", _label(KG, u, 90)]
                      for u in uids[:30]]} if uids else None)
    return text, steps, receipt, data
