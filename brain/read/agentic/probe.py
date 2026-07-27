"""probe.py — the four grounded capabilities the investigator's tool belt was missing.

Everything here is PURE, READ-ONLY, deterministic code (no LLM inside) built on top of the
`KGStore`/`LazyKG` primitives that already exist. Nothing in this module invents a fact; every
function returns a receipt describing exactly how its number was produced, so the model can
quote it and a reader can re-derive it.

WHY THESE FOUR
----------------
Mapped against a real investigation, the existing 11-tool belt could FIND things and JUDGE
things but could not answer four questions a careful analyst always asks:

  1. "How are these two records actually connected?"      -> `connect`
  2. "Have I found everything relevant, or am I missing a whole corner?" -> `coverage`
  3. "What fields does this data actually have, so I can filter on real keys?" -> `field_schema`
  4. "What is different between these two groups of records?" -> `contrast`

(1) and (4) are not new analytics — `brain/read/tools.py` has had `find_path`/`compare` since
the legacy pipeline and they were simply never wired into this lane. This module reuses that
tested code and adds the bounded HYDRATION they need to work against a lazily-loaded graph.

THE SCALE RULE EVERY FUNCTION OBEYS
------------------------------------
Work is O(the set in play), never O(|V|). `connect` is a bidirectional BFS whose frontier is
capped per wave; `coverage` only ever touches the retrieved set and its 1-hop boundary;
`field_schema` reads a bounded per-stream sample. At 10M nodes every one of them costs the
same as it does at 10k — which is the only way "did I miss anything?" can stay answerable.

HOW COVERAGE CAN BE HONEST WITHOUT GROUND TRUTH
------------------------------------------------
There is no labelled answer key for "which nodes are relevant to this question", so recall
cannot be measured directly. It CAN be estimated, with stated assumptions, by treating
retrieval as a capture-recapture experiment — the same estimator ecologists use to count fish
and software teams use to estimate remaining defects from two independent inspections.

Three retrievers look for the same relevant population through genuinely different signals:

    S  semantic ANN     — embedding neighbourhood (meaning)
    L  lexical LIKE     — literal token match (exact strings the embedder blurs)
    G  graph PPR        — structural proximity to the anchors (relationships, no vocabulary)

If they were fishing an infinite pond they would rarely agree; if they have between them
caught nearly the whole pond they must overlap heavily. Chapman's bias-corrected estimator
turns that overlap into a population estimate:

    N_hat = (n1+1)(n2+1)/(m+1) - 1        for two capture sets of size n1, n2 overlapping in m

and the recall of what we hold is |held ∩ relevant| / N_hat. Two independent checks sit
alongside it because the estimator's independence assumption is only approximately true:

  * SATURATION  — does one more retrieval wave still surface anything new? A pond that keeps
                  producing new fish is not fished out, whatever the arithmetic says.
  * LEAKAGE     — of the retrieved set's own graph neighbours, how many score as relevant but
                  were never retrieved? A high number means the boundary is porous.

The verdict is deliberately the WORST of the three, and the receipt always names the
assumption, because an over-confident coverage number is worse than no number at all.
"""
from __future__ import annotations

import os
import re

from ... import config
from .. import score as score_mod
from .. import tools as legacy_tools

# ── knobs (nothing hardcoded in the hot path) ────────────────────────────────────────────
CONNECT_MAX_HOPS   = int(os.environ.get("AGENTIC_CONNECT_MAX_HOPS", "5"))
CONNECT_WAVE_CAP   = int(os.environ.get("AGENTIC_CONNECT_WAVE_CAP", "900"))   # frontier per side
CONNECT_TOTAL_CAP  = int(os.environ.get("AGENTIC_CONNECT_TOUCH_CAP", "6000")) # nodes touched
COVERAGE_K         = int(os.environ.get("AGENTIC_COVERAGE_K", "150"))         # per-retriever depth
COVERAGE_PPR_TOP   = int(os.environ.get("AGENTIC_COVERAGE_PPR_TOP", "150"))
COVERAGE_TERMS     = int(os.environ.get("AGENTIC_COVERAGE_TERMS", "3"))       # literal-net terms
COVERAGE_BOUNDARY  = int(os.environ.get("AGENTIC_COVERAGE_BOUNDARY", "600"))  # 1-hop nodes scored
COVERAGE_PROBE_SEEDS = int(os.environ.get("AGENTIC_COVERAGE_PROBE_SEEDS", "40"))
SCHEMA_MAX_PAIRS   = int(os.environ.get("AGENTIC_SCHEMA_MAX_PAIRS", "24"))
SCHEMA_MAX_KEYS    = int(os.environ.get("AGENTIC_SCHEMA_MAX_KEYS", "40"))
WEB_SIGNALS_TOP_K  = int(os.environ.get("AGENTIC_WEB_SIGNALS_TOP_K", "60"))   # rendered per call
# Bound on the scraped POPULATION read per call. A crawl can be large and every id is unioned into
# the initiative's clustering substrate, so this is capped and the cap is DECLARED in the receipt
# (`population_capped`) rather than silently truncating — the contract every receipt here carries.
WEB_SIGNALS_MAX_POP = int(os.environ.get("AGENTIC_WEB_SIGNALS_MAX_POP", "4000"))

_STOP = {
    "the", "a", "an", "is", "are", "was", "were", "be", "been", "being", "of", "to", "in", "on",
    "at", "for", "with", "by", "from", "and", "or", "but", "not", "no", "we", "our", "us", "i",
    "it", "its", "this", "that", "these", "those", "why", "what", "when", "where", "who", "how",
    "which", "do", "does", "did", "can", "could", "should", "would", "has", "have", "had", "so",
    "any", "all", "most", "more", "much", "many", "some", "there", "their", "them", "they",
    "about", "into", "over", "than", "then", "now", "get", "getting", "got", "give", "me", "my",
    "show", "tell", "find", "list", "top", "biggest", "main", "leading", "issue", "issues",
    "problem", "problems", "happening", "going",
}


def query_terms(query, limit=6):
    """Content tokens from a question, for the LITERAL retriever. Deterministic: lowercase,
    split on non-word characters, drop stopwords and 1-2 character fragments, keep order,
    dedup. Longer tokens first so a distinctive term ('promovalidationerror') outranks a
    generic one ('refund') when the caller only wants a few."""
    toks = [t for t in re.split(r"[^A-Za-z0-9_.-]+", str(query or "").lower()) if len(t) >= 3]
    out, seen = [], set()
    for t in toks:
        if t in _STOP or t in seen:
            continue
        seen.add(t)
        out.append(t)
    out.sort(key=lambda t: (-len(t), t))
    return out[:limit]


# ═════════════════════════════════════════════════════════════════════════════════════════
# 1. CONNECT — how are these two records actually linked?
# ═════════════════════════════════════════════════════════════════════════════════════════
def connect(store, kg, a, b, max_hops=None, wave_cap=None, edge_types=None):
    """Find the strongest real edge path between two nodes.

    Bidirectional BFS over `store.expand` (one batched query per wave per side), so the work
    is bounded by the frontier caps rather than the graph size. Only once the two searches
    MEET do we hydrate the handful of nodes on the path and hand them to the tested
    `legacy_tools.find_path`, which re-derives the hops with their real edge types and
    evidence spans over the (now hydrated) induced graph.

    Returns {"found": bool, "hops": [...], "length": int, "touched": int, "note": str}.
    A miss is a real answer — "these two records are not connected within N hops" is
    evidence about the graph, not a failure.
    """
    max_hops = int(max_hops or CONNECT_MAX_HOPS)
    wave_cap = int(wave_cap or CONNECT_WAVE_CAP)
    a, b = str(a or "").strip(), str(b or "").strip()
    if not a or not b:
        return {"found": False, "hops": [], "length": 0, "touched": 0,
                "note": "connect needs two node ids"}
    if a == b:
        return {"found": False, "hops": [], "length": 0, "touched": 0,
                "note": "both ids are the same node"}

    # parent maps for path reconstruction; frontier sets for the meet test
    seen_a, seen_b = {a: None}, {b: None}
    front_a, front_b = [a], [b]
    meet = None
    touched = 2

    for hop in range(max_hops):
        # always expand the SMALLER frontier — the classic bidirectional-BFS win, and here it
        # also keeps the batched DB query small
        if len(front_a) <= len(front_b):
            frontier, seen_this, seen_other, side = front_a, seen_a, seen_b, "a"
        else:
            frontier, seen_this, seen_other, side = front_b, seen_b, seen_a, "b"
        if not frontier:
            break
        try:
            adj = store.expand(frontier[:wave_cap], edge_types=edge_types) or {}
        except Exception as e:                                    # noqa: BLE001
            return {"found": False, "hops": [], "length": 0, "touched": touched,
                    "note": f"graph expansion failed: {type(e).__name__}: {e}"}
        nxt = []
        for src, nbrs in adj.items():
            # strongest edges first, so a capped wave keeps the most trustworthy links
            for nb, _w in sorted(nbrs or [], key=lambda x: (-float(x[1] or 0), str(x[0]))):
                if nb in seen_this:
                    continue
                seen_this[nb] = src
                touched += 1
                if nb in seen_other:
                    meet = nb
                    break
                nxt.append(nb)
                if len(nxt) >= wave_cap or touched >= CONNECT_TOTAL_CAP:
                    break
            if meet or touched >= CONNECT_TOTAL_CAP:
                break
        if side == "a":
            front_a = nxt
        else:
            front_b = nxt
        if meet or touched >= CONNECT_TOTAL_CAP:
            break

    if not meet:
        return {"found": False, "hops": [], "length": 0, "touched": touched,
                "note": (f"no path within {max_hops} hops (searched {touched} node(s)"
                         + (f", capped at {CONNECT_TOTAL_CAP}" if touched >= CONNECT_TOTAL_CAP else "")
                         + "). These two records are not connected by a grounded edge at this "
                           "distance — say that rather than implying a link.")}

    # walk both parent chains back to their roots, stitch, then hydrate ONLY these nodes
    left, cur = [], meet
    while cur is not None:
        left.append(cur)
        cur = seen_a.get(cur)
    left.reverse()                                       # a ... meet
    right, cur = [], seen_b.get(meet)
    while cur is not None:
        right.append(cur)
        cur = seen_b.get(cur)
    path = left + right                                  # a ... meet ... b
    path = list(dict.fromkeys(path))
    try:
        kg.hydrate(path, with_edges=True, with_facts=False)
    except Exception:                                    # hydration is an optimisation, not a gate
        pass
    detailed = None
    try:
        detailed = legacy_tools.find_path(kg, a, b, max_hops=max_hops)
    except Exception:                                    # noqa: BLE001
        detailed = None
    if detailed and detailed.get("hops"):
        return {"found": True, "hops": detailed["hops"], "length": detailed["length"],
                "touched": touched, "note": ""}
    # fall back to the BFS path itself (still real edges, just without the per-hop re-derivation)
    hops = []
    for u, v in zip(path, path[1:]):
        et, span = None, None
        best = -1.0
        try:
            for nbr, e in kg.neighbors(u):
                if nbr != v:
                    continue
                from ..graph import edge_trust
                tr = edge_trust(e.get("edge_type", ""))
                if tr > best:
                    best, et, span = tr, e.get("edge_type"), e.get("evidence_span")
        except Exception:                                # noqa: BLE001
            pass
        hops.append({"from": u, "from_label": kg.label(u), "edge": et,
                     "evidence_span": span, "to": v, "to_label": kg.label(v)})
    return {"found": True, "hops": hops, "length": len(path) - 1, "touched": touched, "note": ""}


# ═════════════════════════════════════════════════════════════════════════════════════════
# 2. COVERAGE — have I found everything relevant?
# ═════════════════════════════════════════════════════════════════════════════════════════
def _chapman(n1, n2, m):
    """Chapman's bias-corrected Lincoln-Petersen population estimate.

    Plain Lincoln-Petersen (n1*n2/m) is undefined at m=0 and badly biased at small overlap;
    Chapman's +1 correction is the standard fix and is defined everywhere. Returns None when
    the inputs cannot support an estimate at all."""
    if n1 <= 0 or n2 <= 0:
        return None
    est = ((n1 + 1.0) * (n2 + 1.0) / (m + 1.0)) - 1.0
    return max(est, float(max(n1, n2)))          # can never be fewer than what one net caught


def coverage(store, kg, query, query_vec, held_ids, anchor_ids=None, floor=None,
             k=None, terms=None):
    """Estimate how much of the relevant evidence the run currently holds.

    `held_ids` is everything retrieved so far this run (candidates + survivors).
    Returns a receipt dict — see the module docstring for the method. Never raises.
    """
    floor = float(floor if floor is not None else config.JURY_SCORE_FLOOR)
    k = int(k or COVERAGE_K)
    held = [str(n) for n in dict.fromkeys(held_ids or []) if n]
    out = {
        "held": len(held), "floor": floor, "method": "capture-recapture + saturation + leakage",
        "assumption": ("the three retrievers are treated as independent samples of the same "
                       "relevant population; they use different signals (meaning / literal text / "
                       "graph structure) but are not perfectly independent, so the estimate is "
                       "indicative, not exact"),
    }
    if query_vec is None:
        out["verdict"] = "unknown"
        out["note"] = "no query vector available — coverage cannot be estimated this run"
        return out

    # ── the three independent nets ───────────────────────────────────────────────────────
    nets = {}
    try:
        nets["semantic"] = [n for n, _ in store.semantic(query_vec, k=k)]
    except Exception:                                              # noqa: BLE001
        nets["semantic"] = []
    try:
        # MEASURED: a lexical LIKE sweep is a full label scan — ~2s per term on a 21k-node KG.
        # Coverage only needs enough literal hits to overlap-test against, so it uses the most
        # DISTINCTIVE few terms rather than the six `search_kg` allows.
        tl = (terms if terms else query_terms(query))[:COVERAGE_TERMS]
        nets["lexical"] = [n for n, _ in store.lexical(tl, k=k)] if tl else []
    except Exception:                                              # noqa: BLE001
        nets["lexical"] = []
    seeds = [str(n) for n in (anchor_ids or held)[:24] if n]
    try:
        # MEASURED on the live atmos_kg (24 seeds): `local_ppr` = 239s, `ppr` (exact, on the
        # cached CSR adjacency) = well under a second. Local push is bounded by 1/(alpha*eps),
        # which is a big number, and each wave pays a batched DB round-trip for a frontier of
        # thousands — the matrix path pays neither. (Same choice `expand_graph` makes.)
        #
        # BUT `ppr` BUILDS that adjacency on first use (measured 71s on a contended DB), and a
        # coverage check must never be the call that pays a one-time index build — it has the
        # tightest budget of any tool and blowing it loses the whole check. So: use the matrix
        # only if it is ALREADY resident, otherwise fall back to a deliberately shallow local
        # push (2 waves) that is bounded by round-trips rather than by 1/(alpha*eps). A
        # shallower graph net makes the estimate more conservative, never wrong — a smaller
        # capture set can only lower the estimated recall.
        if seeds and getattr(store, "_adj", None) is not None:
            nets["graph"] = [n for n, _ in store.ppr(seeds, top_n=COVERAGE_PPR_TOP)]
        elif seeds:
            nets["graph"] = [n for n, _ in store.local_ppr(
                seeds, top_n=COVERAGE_PPR_TOP, max_waves=2, max_touch=4000)]
            out["graph_net"] = "shallow local push (adjacency matrix not yet built)"
        else:
            nets["graph"] = []
    except Exception:                                              # noqa: BLE001
        nets["graph"] = []

    # ── score everything ONCE against the same query vector, then keep the relevant ──────
    universe = list(dict.fromkeys([n for net in nets.values() for n in net] + held))
    if not universe:
        out["verdict"] = "unknown"
        out["note"] = "no candidates to assess"
        return out
    try:
        scores = score_mod.score_nodes(query, query_vec, universe, kg)
    except Exception as e:                                         # noqa: BLE001
        out["verdict"] = "unknown"
        out["note"] = f"scoring failed: {type(e).__name__}: {e}"
        return out

    rel = {n for n in universe if float(scores.get(n, 0.0)) >= floor}
    caps = {name: {n for n in ids if n in rel} for name, ids in nets.items()}
    held_rel = {n for n in held if n in rel}
    out["relevant_seen"] = len(rel)
    out["held_relevant"] = len(held_rel)
    out["nets"] = {name: len(s) for name, s in caps.items()}

    # ── (a) capture-recapture over every usable PAIR, median for robustness ──────────────
    ests, pairs = [], {}
    names = [n for n in ("semantic", "lexical", "graph") if len(caps.get(n) or ()) >= 3]
    for i, x in enumerate(names):
        for y in names[i + 1:]:
            A, B = caps[x], caps[y]
            m = len(A & B)
            est = _chapman(len(A), len(B), m)
            if est:
                pairs[f"{x}~{y}"] = {"n1": len(A), "n2": len(B), "overlap": m,
                                     "estimated_population": round(est, 1)}
                ests.append(est)
    est_pop = None
    if ests:
        ests.sort()
        mid = len(ests) // 2
        est_pop = ests[mid] if len(ests) % 2 else (ests[mid - 1] + ests[mid]) / 2.0
    out["pairs"] = pairs
    if est_pop:
        out["estimated_relevant_total"] = round(est_pop, 1)
        out["estimated_recall"] = round(min(1.0, len(held_rel) / est_pop), 3) if est_pop > 0 else None

    # ── (b) saturation: did these nets surface anything the run does NOT already hold? ───
    fresh = rel - set(held)
    out["new_relevant_found"] = len(fresh)
    out["saturation"] = (round(1.0 - (len(fresh) / max(len(rel), 1)), 3)) if rel else None
    out["new_relevant_ids"] = sorted(fresh, key=lambda n: -float(scores.get(n, 0.0)))[:25]

    # ── (c) leakage: relevant-scoring 1-hop neighbours that were never retrieved ─────────
    leak_n, boundary_n = 0, 0
    try:
        probe_seeds = sorted(held_rel or set(held),
                             key=lambda n: -float(scores.get(n, 0.0)))[:COVERAGE_PROBE_SEEDS]
        if probe_seeds:
            adj = store.expand(probe_seeds) or {}
            boundary = []
            for _src, nbrs in adj.items():
                for nb, _w in (nbrs or []):
                    if nb not in held and nb not in universe:
                        boundary.append(nb)
            boundary = list(dict.fromkeys(boundary))[:COVERAGE_BOUNDARY]
            boundary_n = len(boundary)
            if boundary:
                bs = score_mod.score_nodes(query, query_vec, boundary, kg)
                leaked = [n for n in boundary if float(bs.get(n, 0.0)) >= floor]
                leak_n = len(leaked)
                out["boundary_relevant_ids"] = sorted(
                    leaked, key=lambda n: -float(bs.get(n, 0.0)))[:25]
    except Exception:                                              # noqa: BLE001
        boundary_n = 0
    out["boundary_checked"] = boundary_n
    out["boundary_relevant"] = leak_n

    # ── the verdict: the WORST of the three signals, never the flattering one ────────────
    reasons, level = [], "good"

    def _worse(a, b):
        order = {"good": 0, "partial": 1, "thin": 2, "unknown": 3}
        return a if order[a] >= order[b] else b

    if out.get("estimated_recall") is not None:
        r = out["estimated_recall"]
        if r < 0.5:
            level = _worse(level, "thin")
            reasons.append(f"capture-recapture puts the held set at about {int(r*100)}% of the "
                           f"estimated {out['estimated_relevant_total']:.0f} relevant records")
        elif r < 0.8:
            level = _worse(level, "partial")
            reasons.append(f"about {int(r*100)}% of the estimated relevant records are held")
    if len(fresh) > 0:
        frac = len(fresh) / max(len(rel), 1)
        if frac > 0.35:
            level = _worse(level, "thin")
            reasons.append(f"{len(fresh)} relevant record(s) surfaced that this run has not "
                           f"retrieved yet — retrieval is not saturated")
        elif frac > 0.12:
            level = _worse(level, "partial")
            reasons.append(f"{len(fresh)} relevant record(s) are still new")
    if leak_n > 0 and boundary_n:
        lf = leak_n / max(boundary_n, 1)
        if lf > 0.25:
            level = _worse(level, "thin")
            reasons.append(f"{leak_n} of {boundary_n} graph neighbours of the current evidence "
                           f"also score as relevant but were never pulled in")
        elif lf > 0.08:
            level = _worse(level, "partial")
            reasons.append(f"{leak_n} relevant neighbour(s) sit just outside the retrieved set")
    if not names:
        level = "unknown"
        reasons.append("too few retrievers returned enough results to estimate coverage")

    out["verdict"] = level
    out["reasons"] = reasons
    if level == "good":
        out["recommendation"] = ("Coverage looks saturated — another search of the same kind is "
                                 "unlikely to change the answer. Judge what you have and conclude.")
    elif level == "unknown":
        out["recommendation"] = ("Coverage could not be estimated. Fall back on judgement: if two "
                                 "different search angles keep returning the same records, you are "
                                 "probably done.")
    else:
        hint = []
        if out.get("new_relevant_ids"):
            hint.append("read/judge the specific ids listed in `new_relevant_ids`")
        if out.get("boundary_relevant_ids"):
            hint.append("expand_graph from your strongest evidence to pull in "
                        "`boundary_relevant_ids`")
        if (caps.get("lexical") and not caps.get("semantic")) or \
           (caps.get("semantic") and not caps.get("lexical")):
            hint.append("try the other search mode — one of semantic/lexical found nothing")
        out["recommendation"] = ("Keep going: " + "; ".join(hint or ["widen the search angle"]) + ".")
    return out


# ═════════════════════════════════════════════════════════════════════════════════════════
# 3. FIELD SCHEMA — what can I actually filter on?
# ═════════════════════════════════════════════════════════════════════════════════════════
def data_overview(max_rows=None):
    """CHEAP orientation: which integrations and streams exist, and how big each one is.

    MEASURED: the full field index samples every (integration, stream) pair and cost 127s cold
    on the live KG — far too slow to be the FIRST thing an investigator calls just to find out
    what data exists. This is one GROUP BY (tens of ms) and answers that question directly;
    the expensive per-field sampling then happens only for the one integration the model
    actually decides to filter on. Progressive disclosure, not a cheaper approximation.
    """
    max_rows = int(max_rows or 120)
    from ...arcade import query
    try:
        rows = query("SELECT integration, stream, count(*) as c FROM signal_clean "
                     "GROUP BY integration, stream") or []
    except Exception as e:                                         # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}", "integrations": []}
    by = {}
    for r in rows:
        integ = str(r.get("integration") or "").strip()
        if not integ:
            continue
        c = int(r.get("c") or 0)
        slot = by.setdefault(integ, {"integration": integ, "records": 0, "streams": []})
        slot["records"] += c
        slot["streams"].append({"stream": r.get("stream"), "records": c})
    out = sorted(by.values(), key=lambda x: (-x["records"], x["integration"]))
    for o in out:
        o["streams"].sort(key=lambda s: (-(s["records"] or 0), str(s["stream"])))
    return {"integrations": out[:max_rows],
            "total_records": sum(o["records"] for o in out),
            "total_integrations": len(out)}


def _host(url):
    """Bare hostname from a URL, '' when there isn't one. Used only for display grouping."""
    try:
        from urllib.parse import urlparse
        return (urlparse(str(url or "")).hostname or "").lower()
    except Exception:                                                 # noqa: BLE001
        return ""


def web_signals(store, kg, query, query_vec=None, top_k=None, scrape_id=None):
    """What the OUTSIDE WORLD said about this query — scraped pages, as ordinary KG signals.

    WHY THIS IS ITS OWN TOOL when `search_kg(integrations=['web_scrape'])` can already retrieve
    the same rows: DISCOVERABILITY and GUARANTEE, not capability. Measured across live runs, the
    model overwhelmingly reaches for whichever discovery tool looks cheapest at the moment of
    choice and never thinks to scope a search to the scraped corpus — so external voice, when a
    workspace had any, simply never entered the reasoning. This tool is therefore ALSO run by the
    kernel on every investigation (the `check_coverage` precedent), which is what makes external
    evidence a property of the run rather than of the model's mood.

    It returns real `signal_id`s (never quotes alone) so the finish kernel can union them into
    `external_signals._node_ids`, which is the ONLY channel by which a scraped signal reaches the
    initiative's clustering substrate. A tool that returned prose would look useful and change
    nothing downstream.

    Ranking is by embedding similarity to the query when a vector is available, falling back to
    literal term overlap — so an empty embedder degrades the ORDER, never the membership.
    """
    top_k = int(top_k or WEB_SIGNALS_TOP_K)
    terms = query_terms(query, limit=6)
    out = {"present": False, "total": 0, "returned": 0, "signals": [], "domains": [],
           "terms": terms, "scrape_id": scrape_id or "", "ranked_by": "none"}
    # THE POPULATION COMES FROM THE DB, NOT FROM `kg.signals`.
    #
    # `kg.signals` is a `_LazyMap` — a DEMAND-loaded dict whose `.items()` yields only the ids some
    # earlier step happened to hydrate. Iterating it as though it were the corpus therefore found
    # ZERO scraped rows on every real run (measured: total=0 while the graph held 7 web_scrape
    # signal nodes and `external_scan` independently found 8). Nothing raised: the function
    # returned its honest-looking "no web_scrape signals in this workspace" note, so the tool
    # looked like it was reporting an empty corpus rather than failing to read a full one, and
    # `kernel_web_scan` was never set. `LazyKG.signals_for_integration` builds its index the same
    # way and is inert for the same reason — do not switch to it.
    #
    # One bounded, workspace-scoped query for the id list, then hydrate through the lazy map (which
    # is exactly what it is for). Same population the rest of the run reasons over, because it is
    # the same `kg_nodes` table the graph is loaded from.
    rows = []
    _embs = {}                  # node_id -> vector, read in the SAME query as the population
    if store is not None:
        try:
            from brain.arcade import query_on as _q
            db = getattr(store, "db", None) or os.environ.get("BRAIN_DB") or "atmos_kg"
            # `embedding` rides along in the SAME query. It is NOT reachable any other way:
            # `store.fetch_nodes` does not return it, so `kg.nodes[nid]["emb"]` is always None and
            # the embedding-ranking branch below could never engage — the function's own docstring
            # promised similarity ranking that was structurally unreachable, and it silently fell
            # back to term overlap on every call. One query, no extra round trip.
            got = _q(db, "SELECT node_id, embedding FROM kg_nodes WHERE node_type='signal' "
                         f"AND integration='web_scrape' ORDER BY node_id "
                         f"LIMIT {int(WEB_SIGNALS_MAX_POP)}") or []
            ids = [str(r.get("node_id")) for r in got if r.get("node_id")]
            try:
                from brain import vecio as _vecio
                for r in got:
                    nid, raw = str(r.get("node_id") or ""), r.get("embedding")
                    if not nid or raw is None:
                        continue
                    v = _vecio.decode(raw)
                    # `decode` returns an ndarray — `if not v` raises "truth value of an array is
                    # ambiguous" (CLAUDE.md §0az). Compare against None explicitly.
                    if v is not None:
                        _embs[nid] = v
            except Exception:                                         # noqa: BLE001
                pass                      # ranking degrades to term overlap; membership unchanged
            out["population_capped"] = len(ids) >= int(WEB_SIGNALS_MAX_POP)
            for nid in ids:
                try:
                    n = kg.signals.get(nid)      # lazy map: loads this one row on demand
                except Exception:                                     # noqa: BLE001
                    n = None
                # A node with no hydrated text still counts as part of the corpus and can still be
                # returned by id — the ids are the only thing the finish kernel actually needs.
                rows.append((nid, n or {}))
            out["source"] = "db"
        except Exception as e:                                        # noqa: BLE001
            out["query_error"] = f"{type(e).__name__}: {e}"
    if not rows:
        # FALLBACK — whatever the graph already holds. Reached when there is no store to ask, the
        # query failed, or the workspace genuinely has no scraped nodes (in which case the map is
        # empty too, so the honest-empty answer is unchanged). It can only ADD rows the DB pass
        # missed, never remove one, so the primary path stays authoritative.
        try:
            for nid, n in (getattr(kg, "signals", None) or {}).items():
                if str((n or {}).get("integration") or "") == "web_scrape":
                    rows.append((str(nid), n))
            if rows:
                out["source"] = "graph"
        except Exception as e:                                        # noqa: BLE001
            return {**out, "error": f"{type(e).__name__}: {e}"}
    out["total"] = len(rows)
    if not rows:
        # Honest empty: "this workspace has no scraped data" is a real answer, not a failure.
        return {**out, "note": "no web_scrape signals in this workspace"}
    out["present"] = True

    # FIELD NAMES MATTER: a `kg.signals` row is
    # {signal_id, normalized_text, embed_text, structured_fields, integration, stream, route,
    #  external_id} (graph._load_signals). It carries NO `label`, NO `text`, NO `fields` and NO
    # `embedding`. Reading those names returns None for every row, so ranking is inert and every
    # result renders blank — with nothing raising to say so. The vector lives on the NODE
    # (`kg.nodes[signal_id]["emb"]`), which is a different dict.
    def _text(n):
        return str(n.get("normalized_text") or n.get("embed_text") or "")

    def _sf(n):
        sf = n.get("structured_fields")
        return sf if isinstance(sf, dict) else {}

    nodes = getattr(kg, "nodes", None) or {}

    scored = []
    if query_vec is not None:
        try:
            import numpy as _np
            qv = _np.asarray(query_vec, dtype="float32")
            qn = float(_np.linalg.norm(qv)) or 1.0
            for nid, n in rows:
                # Prefer the vector read alongside the population; `kg.nodes` never carries one.
                v = _embs.get(nid)
                if v is None:
                    v = (nodes.get(nid) or {}).get("emb")
                if v is None:
                    continue
                v = _np.asarray(v, dtype="float32")
                d = float(_np.linalg.norm(v))
                if not d:
                    continue
                scored.append((float(qv @ v) / (qn * d), nid, n))
            if scored:
                out["ranked_by"] = "embedding"
        except Exception:                                             # noqa: BLE001
            scored = []
    if not scored:
        # Literal fallback — term overlap over the normalized text. Deterministic and free.
        for nid, n in rows:
            t = _text(n).lower()
            hit = sum(1 for w in terms if w in t)
            scored.append((float(hit), nid, n))
        out["ranked_by"] = "terms" if terms else "unranked"
    # Sort on a TOTAL order (score, then id) so the same corpus always yields the same slice —
    # this list is persisted onto an initiative, so an unstable tail would show as phantom drift.
    scored.sort(key=lambda x: (-x[0], x[1]))
    from collections import Counter as _C
    dom = _C()
    for sc, nid, n in scored[:top_k]:
        f = _sf(n)
        d = str(f.get("source_domain") or _host(f.get("source_url") or ""))
        if d:
            dom[d] += 1
        out["signals"].append({
            "node_id": nid,
            "score": round(float(sc), 4),
            "domain": d,
            "title": str(f.get("source_item_title") or "")[:120],
            "text": _text(n)[:240],
        })
    out["returned"] = len(out["signals"])
    out["domains"] = [{"host": h, "count": c} for h, c in dom.most_common(10)]
    # No silent truncation — the same contract every other receipt in this codebase carries.
    out["capped"] = len(scored) > top_k
    return out


def field_schema(integration=None, stream=None, max_pairs=None, max_keys=None, sample_n=None):
    """The REAL structured-field keys (with sample values) for ONE integration (or stream).

    WHY THIS DOES NOT REUSE `evidence_tools.field_index()` (which computes exactly this):
    that function builds the index for EVERY (integration, stream) pair in the workspace and
    only then lets a caller filter it — measured at 127s cold on the live KG, and it blew this
    tool's 150s watchdog when the database was under load, even for a single integration. The
    per-pair sampling below is the same computation (same `_flatten`/`_parse_sf` helpers, same
    dimension patterns, so the keys it reports are identical) restricted at the SQL level to
    the pairs actually asked for — a few hundred milliseconds instead of two minutes. The
    global index is still the right thing for `count_events`, which genuinely needs all of it.
    """
    max_pairs = int(max_pairs or SCHEMA_MAX_PAIRS)
    max_keys = int(max_keys or SCHEMA_MAX_KEYS)
    from .. import evidence_tools
    from ...arcade import query
    sample_n = int(sample_n or getattr(config, "EVIDENCE_INDEX_SAMPLE_N", 60))

    want_i = str(integration).strip().lower() if integration else None
    want_s = str(stream).strip().lower() if stream else None
    where, params = [], {}
    if want_i:
        where.append("integration = :i")
        params["i"] = want_i
    if want_s:
        where.append("stream = :s")
        params["s"] = want_s
    wsql = (" WHERE " + " AND ".join(where)) if where else ""
    try:
        pairs = query("SELECT integration, stream, count(*) as c FROM signal_clean"
                      + wsql + " GROUP BY integration, stream", params or None) or []
    except Exception as e:                                         # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}", "streams": []}
    pairs = sorted(pairs, key=lambda r: (-(int(r.get("c") or 0)), str(r.get("integration"))))
    rows = []
    for p in pairs[:max_pairs]:
        integ, strm = p.get("integration"), p.get("stream")
        if not integ:
            continue
        try:
            srows = query("SELECT structured_fields FROM signal_clean "
                          "WHERE integration = :i AND stream = :s LIMIT " + str(sample_n),
                          {"i": integ, "s": strm}) or []
        except Exception:                                          # noqa: BLE001
            srows = []
        keys = {}
        for r in srows:
            flat = evidence_tools._flatten(evidence_tools._parse_sf(r.get("structured_fields")))
            for kk, vv in flat.items():
                vals = keys.setdefault(kk, [])
                if len(vals) < 4 and vv not in vals:
                    vals.append(vv)
        dims = {d: [k for k in keys if pat.search(k)][:6]
                for d, pat in evidence_tools._DIM_PATTERNS.items()}
        dims["time"] = [k for k in keys
                        if evidence_tools._TS_KEY.search(k)
                        and any(evidence_tools._to_ts(v) for v in keys[k])][:4]
        # a key with more distinct sample values is more useful as a filter dimension
        ordered = sorted(keys.items(), key=lambda kv: (-len(kv[1] or []), kv[0]))[:max_keys]
        rows.append({
            "integration": integ, "stream": strm, "row_count": p.get("c"),
            "outcome_keys": (dims.get("outcome") or [])[:6],
            "time_keys": (dims.get("time") or [])[:4],
            "actor_keys": (dims.get("actor") or [])[:4],
            "version_keys": (dims.get("version") or [])[:4],
            "fields": [{"key": kk, "samples": [str(v)[:60] for v in (vv or [])[:3]]}
                       for kk, vv in ordered],
            "field_count": len(keys),
        })
    return {"streams": rows, "truncated_streams": max(0, len(pairs) - len(rows)),
            "total_streams": len(pairs)}


# ═════════════════════════════════════════════════════════════════════════════════════════
# 4. CONTRAST — what do these two groups share, and what tells them apart?
# ═════════════════════════════════════════════════════════════════════════════════════════
def contrast(kg, a_ids, b_ids, top_n=12):
    """Entities/topics shared by group A and group B, and the ones unique to each.

    The cheap structural answer to "what do the failing records have that the working ones
    don't?" — computed from real MENTIONS/SHARED_ENTITY edges, never inferred from text.
    """
    a_ids = [str(n) for n in dict.fromkeys(a_ids or []) if n][:120]
    b_ids = [str(n) for n in dict.fromkeys(b_ids or []) if n][:120]
    if not a_ids or not b_ids:
        return {"error": "contrast needs two non-empty groups of node ids"}
    try:
        kg.hydrate(a_ids + b_ids, with_edges=True, with_facts=False)
    except Exception:                                              # noqa: BLE001
        pass

    def _nbrs(ids):
        counts = {}
        for nid in ids:
            try:
                for nb, _e in kg.neighbors(nid):
                    if kg.node_type(nb) == "signal":
                        continue                                   # a shared signal isn't a trait
                    counts[nb] = counts.get(nb, 0) + 1
            except Exception:                                      # noqa: BLE001
                continue
        return counts

    ca, cb = _nbrs(a_ids), _nbrs(b_ids)
    sa, sb = set(ca), set(cb)

    def _rows(ids, ca_, cb_, na, nb):
        out = []
        for nid in ids:
            n = kg.get(nid) or {}
            out.append({
                "id": nid, "label": kg.label(nid), "type": n.get("node_type"),
                "entity_type": n.get("entity_type"),
                "in_a": ca_.get(nid, 0), "in_b": cb_.get(nid, 0),
                "a_rate": round(ca_.get(nid, 0) / max(na, 1), 3),
                "b_rate": round(cb_.get(nid, 0) / max(nb, 1), 3),
            })
        return out

    na, nb = len(a_ids), len(b_ids)
    shared = _rows(sa & sb, ca, cb, na, nb)
    only_a = _rows(sa - sb, ca, cb, na, nb)
    only_b = _rows(sb - sa, ca, cb, na, nb)
    # rank a distinguishing trait by how lopsided it is, then by how common it is in its group
    only_a.sort(key=lambda r: (-(r["a_rate"] - r["b_rate"]), -r["in_a"], str(r["id"])))
    only_b.sort(key=lambda r: (-(r["b_rate"] - r["a_rate"]), -r["in_b"], str(r["id"])))
    shared.sort(key=lambda r: (-(r["in_a"] + r["in_b"]), str(r["id"])))
    return {"group_a_size": na, "group_b_size": nb,
            "shared": shared[:top_n], "only_in_a": only_a[:top_n], "only_in_b": only_b[:top_n]}
