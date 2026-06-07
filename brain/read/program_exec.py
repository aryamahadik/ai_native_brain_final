"""program_exec.py — deterministic executor of a verified TraversalProgram (Phase 2, E1-E4).

Given a verified program (an LLM-or-default artifact = DATA) + the KG, gather candidate
signals by running TYPED graph primitives — ZERO LLM in the selection loop, fully
deterministic, every result a real KG node:

  E1 TypedSetQuery  — a clause's `via`: MENTIONS->E / SHARED_ENTITY*{h} / HAS_TOPIC->T /
                      REL_<pred>->E / SEED (integration seed)
  E2 FieldPredicate — `where` predicates evaluated on parsed structured_fields (the Stripe-$
                      / version / status win — Phase-1 lenses do NOT read fields)
  E3 EntityPivot    — MENTIONS/REL_ neighbors of a NAMED hub (bypasses the PPR hub-penalty)
  E4 FindCommon     — signals sharing TWO named entities

execute(kg, program, qvec) -> (candidate_ids:set, stats:list). Never raises; an
unresolvable clause yields {} (and is logged in stats), so a partial/odd program only
ever gathers LESS, never crashes. Read-only.
"""
from .. import config


# ── label → node-id index (entity / topic / umbrella), cached on the KG ──────────
def label_index(kg):
    idx = getattr(kg, "_prog_label_index", None)
    if idx is not None:
        return idx
    idx = {}
    for nid, n in kg.nodes.items():
        if n.get("node_type") in ("entity", "topic", "umbrella"):
            lab = (n.get("label") or "").strip().lower()
            if lab:
                idx.setdefault(lab, []).append(nid)
            for a in (n.get("aliases") or []):
                al = str(a).strip().lower()
                if al:
                    idx.setdefault(al, []).append(nid)
    try:
        kg._prog_label_index = idx
    except Exception:
        pass
    return idx


def resolve_nodes(kg, label, types=("entity",), limit=8):
    """Resolve a label → matching node_ids (exact lower → alias → substring fallback)."""
    if not label:
        return []
    idx = label_index(kg)
    key = str(label).strip().lower()
    typed = lambda nid: kg.nodes.get(nid, {}).get("node_type") in types
    hits = [nid for nid in idx.get(key, []) if typed(nid)]
    if hits:
        return hits[:limit]
    out = []
    for lab, nids in idx.items():
        if key and (key in lab or lab in key):
            out += [nid for nid in nids if typed(nid)]
            if len(out) >= limit:
                break
    return out[:limit]


def _signals_via(kg, seed_ids, edge_types, hops, cap):
    """BFS from seeds over edge_types, collecting SIGNAL nodes (entity hops traversed)."""
    out, frontier, visited = set(), set(seed_ids), set(seed_ids)
    for _ in range(max(1, hops)):
        nxt = set()
        for nid in frontier:
            for nbr, _e in kg.neighbors(nid, edge_types):
                if kg.is_signal(nbr):
                    out.add(nbr)
                    if len(out) >= cap:
                        return out
                elif nbr not in visited:
                    nxt.add(nbr)
        visited |= nxt
        frontier = nxt
        if not frontier:
            break
    return out


def entity_pivot(kg, labels, hops=1, cap=600):
    """E3 — signals that MENTION / REL_-relate to the named entity hubs (bypasses the
    PPR hub-penalty that crushes a dense hub like promo-code)."""
    seeds = []
    for lab in (labels or []):
        seeds += resolve_nodes(kg, lab, types=("entity",))
    if not seeds:
        return set()
    return _signals_via(kg, seeds, ["MENTIONS", "REL_", "SHARED_ENTITY"], hops, cap)


def find_common(kg, label_a, label_b, cap=400):
    """E4 — signals that touch BOTH named entities (the cross-tool glue)."""
    a = entity_pivot(kg, [label_a], hops=1, cap=cap)
    b = entity_pivot(kg, [label_b], hops=1, cap=cap)
    return a & b


def topic_members(kg, label, cap=600):
    """E1 HAS_TOPIC — signals under a topic, or (umbrella) under all its subtopics."""
    out = set()
    for tid in resolve_nodes(kg, label, types=("topic", "umbrella")):
        node = kg.nodes.get(tid, {})
        if node.get("node_type") == "umbrella":
            # umbrella → child topics (SUBTOPIC_OF) → their HAS_TOPIC signals + direct members
            child_topics = [nbr for nbr, e in kg.neighbors(tid, ["SUBTOPIC_OF"])
                            if kg.nodes.get(nbr, {}).get("node_type") == "topic"]
            for t in child_topics + [tid]:
                for nbr, e in kg.neighbors(t, ["HAS_TOPIC"]):
                    if kg.is_signal(nbr):
                        out.add(nbr)
                        if len(out) >= cap:
                            return out
        else:
            for nbr, e in kg.neighbors(tid, ["HAS_TOPIC"]):
                if kg.is_signal(nbr):
                    out.add(nbr)
                    if len(out) >= cap:
                        return out
    return out


# ── E2 field predicates (the Stripe-$ / version / status win) ────────────────────
def _get_path(d, path):
    cur = d
    for p in str(path).split("."):
        if isinstance(cur, dict):
            cur = cur.get(p)
        else:
            return None
    return cur


def _eval_pred(sf, pred):
    if not isinstance(pred, dict):
        return True
    val = _get_path(sf, pred.get("field", ""))
    op = (pred.get("op") or "eq").lower()
    want = pred.get("value")
    if op == "exists":
        return val is not None
    if val is None:
        return False
    if op in ("gt", "lt", "gte", "lte"):
        try:
            nval, nwant = float(val), float(want)
        except (TypeError, ValueError):
            return False
        return {"gt": nval > nwant, "lt": nval < nwant,
                "gte": nval >= nwant, "lte": nval <= nwant}[op]
    sval, swant = str(val).lower(), str(want).lower()
    if op == "eq":
        return sval == swant
    if op == "ne":
        return sval != swant
    if op == "contains":
        return swant in sval
    if op == "in":
        opts = want if isinstance(want, list) else [want]
        return any(str(w).lower() == sval for w in opts)
    return False


def _passes_where(kg, sid, where):
    if not where:
        return True
    sf = (kg.signals.get(sid, {}) or {}).get("structured_fields") or {}
    return all(_eval_pred(sf, p) for p in where)


def _integration_seed(kg, integration, stream=None):
    out = set()
    swant = (stream or "").strip().lower()
    for sid in kg.signals_for_integration(integration):   # already case-insensitive
        if swant and ((kg.signals.get(sid, {}) or {}).get("stream") or "").lower() != swant:
            continue
        out.add(sid)
    return out


def _topk_by_cosine(kg, qvec, ids, k):
    if not k or len(ids) <= k or qvec is None:
        return set(ids)
    ranked = sorted(ids, key=lambda s: -(kg.cosine_to(qvec, s) or 0.0))
    return set(ranked[:k])


def _run_clause(kg, clause, qvec):
    """Execute one typed clause → set of signal ids. Defensive; unknown via → {}."""
    via = str(clause.get("via") or "").strip()
    integration = clause.get("integration")
    stream = clause.get("stream")
    where = clause.get("where") or []
    k = clause.get("k")
    got = set()

    for tok in (via.split("|") if via else ["SEED"]):
        tok = tok.strip()
        if not tok or tok.upper() == "SEED":
            if integration:
                got |= _integration_seed(kg, integration, stream)
        elif tok.upper().startswith("MENTIONS->") or tok.upper().startswith("REL_"):
            target = tok.split("->", 1)[1].strip() if "->" in tok else ""
            got |= entity_pivot(kg, [target], hops=1)
        elif "SHARED_ENTITY" in tok.upper():
            hops = 2 if "{2}" in tok else 1
            pivots = clause.get("entity_pivots") or []
            got |= entity_pivot(kg, pivots, hops=hops)
        elif tok.upper().startswith("HAS_TOPIC->"):
            got |= topic_members(kg, tok.split("->", 1)[1].strip())

    # integration / stream filter (when a via produced cross-tool signals) — case-insensitive
    if integration:
        iwant, swant = integration.strip().lower(), (stream or "").strip().lower()
        got = {s for s in got
               if ((kg.signals.get(s, {}) or {}).get("integration") or "").lower() == iwant
               and (not swant or ((kg.signals.get(s, {}) or {}).get("stream") or "").lower() == swant)}
    # field predicates (E2)
    if where:
        got = {s for s in got if _passes_where(kg, s, where)}
    # cap by cosine
    if k:
        got = _topk_by_cosine(kg, qvec, got, int(k))
    return got


def execute(kg, program, qvec):
    """Run a verified program → (candidate_ids:set, stats:list[clause-id → count])."""
    ids, stats = set(), []
    if not program:
        return ids, stats
    entry = program.get("entry") or {}

    # entry entity-pivots (E3) + umbrella/topics (E1)
    piv = entity_pivot(kg, entry.get("entity_pivots") or [])
    if piv:
        ids |= piv
        stats.append({"clause": "entry.entity_pivots", "count": len(piv)})
    for lab in ([entry.get("umbrella")] if entry.get("umbrella") else []) + (entry.get("topics") or []):
        tm = topic_members(kg, lab)
        if tm:
            ids |= tm
            stats.append({"clause": f"entry.topic:{lab}", "count": len(tm)})

    # typed clauses
    for cl in (program.get("clauses") or []):
        try:
            got = _run_clause(kg, cl, qvec)
        except Exception:
            got = set()
        ids |= got
        stats.append({"clause": cl.get("id") or cl.get("via") or "?",
                      "lens": cl.get("lens"), "count": len(got)})

    cap = int(getattr(config, "PROGRAM_EXEC_MAX", 5000))
    if len(ids) > cap:
        ids = _topk_by_cosine(kg, qvec, ids, cap)
    return ids, stats
