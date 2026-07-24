"""R2/R3 — Scope + Anchor (+ R3.5 preliminary hypotheses).

The cheap, bounded ENTRY into the graph (P5: topics scope so traversal is bounded).

  R2 SCOPE   embed the query → cosine vs every topic/umbrella centroid → the top few
             topics we'll enter (above a floor; below it = out of scope). Their member
             signals form the bounded universe.
  R3 ANCHOR  per sub-question, find the seed nodes PPR will spread from: the query's
             key ENTITIES (cross-tool glue, global) + the most relevant SIGNALS inside
             scope. All by EmbeddingGemma cosine — pure ML, reproducible.
  R3.5 PRELIM HYPOTHESES  a cheap Mistral-Small pass turns the entered topics + anchor
             entities into 2-4 candidate explanations. These are the stance targets the
             Node-Jury (R5) confirms/refutes; R8 later refines them with bounded evidence.

The topic count is DYNAMIC — it reads however many topics exist now (74) or later (80).
Nothing about the corpus is hardcoded.
"""
import numpy as np

import hashlib
import json
import os
import re

from .. import config
from . import embed_client as embedder   # warm-worker embedding (falls back to local); §investigation-slowness fix
from . import llm, recall_universe

_HYP_CACHE_DIR = os.path.expanduser(os.environ.get("READ_HYP_CACHE_DIR", "~/.cache/atmos_kg"))


def _hyp_cache_key(query, sig, model, k):
    """Stable signature: same query + same KG state (sig) → same key → same cached hypotheses.
    Adding data changes the KG counts → new key → fresh hypotheses ('same until new data').
    The workspace KG db is part of the basis so two workspaces that coincidentally share the
    same query text AND the same (nodes,edges,signals) counts never read each other's cache
    (cross-tenant isolation — the cached VALUE is seeded from this workspace's topic/anchor labels)."""
    db = os.environ.get("BRAIN_DB", "atmos_kg")
    basis = f"{db}|{(query or '').strip().lower()}|{sig}|{model}|{k}"
    return hashlib.sha256(basis.encode()).hexdigest()[:24]


def _hyp_cache_get(key):
    try:
        p = os.path.join(_HYP_CACHE_DIR, f"hyp_{key}.json")
        if os.path.exists(p):
            with open(p, encoding="utf-8") as f:
                return json.load(f)
    except Exception:
        return None
    return None


def _hyp_cache_put(key, hyps):
    try:
        os.makedirs(_HYP_CACHE_DIR, exist_ok=True)
        p = os.path.join(_HYP_CACHE_DIR, f"hyp_{key}.json")
        tmp = p + f".{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(hyps, f)
        os.replace(tmp, p)
    except Exception:
        pass

# the 18 integrations (+ a few aliases) — used to detect when the user names a tool, so
# we can seed the investigation from THAT tool's records rather than a meaning-only topic
# that happens to live on a different integration.
_INTEGRATIONS = ("jira", "linear", "github", "gitlab", "zendesk", "intercom", "slack",
                 "teams", "notion", "confluence", "figma", "gdrive", "stripe", "amplitude",
                 "mixpanel", "posthog", "datadog", "sentry")
_INT_ALIASES = {"google drive": "gdrive", "g drive": "gdrive", "microsoft teams": "teams",
                "ms teams": "teams", "google docs": "gdrive"}




def _ambiguous_ok(slug, query, q_lower):
    """Common English words ('teams', 'linear', 'notion') only count as a named TOOL with
    tool-ish context: 'in/on/from/via <slug>', '<slug> ticket/issue/channel/board/page/…',
    or the capitalized product name mid-sentence in the raw query (Phase 3 — the bare-word
    match hijacked anchors and injected a wrong scope caveat + confidence downgrade)."""
    if re.search(rf"\b(?:in|on|from|via|inside|within)\s+{re.escape(slug)}\b", q_lower):
        return True
    if re.search(rf"\b{re.escape(slug)}\s+(?:ticket|issue|task|board|channel|message|page|"
                 rf"doc|docs|workspace|project|record)s?\b", q_lower):
        return True
    cap = slug.capitalize()
    for m in re.finditer(rf"\b{re.escape(cap)}\b", query or ""):
        if m.start() >= 2 and (query[m.start() - 2] not in ".!?\n"):
            return True
    return False


def _named_integrations(query, available=None):
    """ALL integrations the query explicitly names, in query order (Phase 3 — the old
    single-tool tuple-order pick one-sided cross-tool questions like 'did the github
    deploy cause the stripe failures?'). Ambiguous common-word slugs (config.INT_AMBIGUOUS)
    require tool-ish context; `available` (the corpus's integration set) drops tools with
    no data when provided. Returns [] when none named."""
    q = (query or "").lower()
    hits = {}                                    # slug → first position in the query
    for alias, slug in _INT_ALIASES.items():
        i = q.find(alias)
        if i >= 0:
            hits[slug] = min(hits.get(slug, 1 << 30), i)
    for s in _INTEGRATIONS:
        m = re.search(rf"\b{re.escape(s)}\b", q)
        if not m:
            continue
        if s in config.INT_AMBIGUOUS and not _ambiguous_ok(s, query, q):
            continue
        hits[s] = min(hits.get(s, 1 << 30), m.start())
    out = [s for s, _ in sorted(hits.items(), key=lambda kv: kv[1])]
    if available is not None:
        out = [s for s in out if s in available]
    return out




def _topic_signals(kg, topic_id):
    """Signals reachable from one entered topic, split by evidence strength.

    `HAS_TOPIC` is verified membership and is always eligible. `TOPIC_AFFINITY`
    is a score-carrying navigation link assigned only to otherwise-unclassified
    nodes. We admit a bounded high-score slice so topic-first recall is complete
    without turning a weak nearest-neighbour into a semantic assertion.
    """
    strong, affinity = set(), []
    for nid, edge in kg.neighbors(topic_id, ["HAS_TOPIC", "TOPIC_AFFINITY"]):
        if not kg.is_signal(nid):
            continue
        if edge.get("edge_type") == "HAS_TOPIC":
            strong.add(nid)
            continue
        try:
            score = float(edge.get("score") or 0.0)
        except (TypeError, ValueError):
            score = 0.0
        if score >= config.SCOPE_TOPIC_AFFINITY_MIN_COSINE:
            affinity.append((score, nid))
    affinity.sort(key=lambda x: (-x[0], x[1]))
    cap = max(0, int(config.SCOPE_TOPIC_AFFINITY_MAX_PER_TOPIC))
    selected = {nid for _score, nid in affinity[:cap]}
    return strong, selected, len(affinity)


def _anchors_for(kg, qvec, restrict_sigs, k):
    """Seed nodes for one (sub-)question: top entities (global — the cross-tool glue) +
    top signals (restricted to the in-scope / named-integration set when given)."""
    ents = kg.topk_entities(qvec, k=k)
    sigs = kg.topk_signals(qvec, k=k, restrict=restrict_sigs or None)
    if not sigs and restrict_sigs:               # restriction too tight → fall back to global
        sigs = kg.topk_signals(qvec, k=k)
    return ents, sigs


def _seed_dict(ents, sigs):
    """PPR personalization vector: seed → weight (clamped cosine). Entities are the
    cross-tool glue, so give them a slight edge over individual signals."""
    seeds = {}
    for nid, c in ents:
        seeds[nid] = max(seeds.get(nid, 0.0), max(0.0, c) * 1.1)
    for nid, c in sigs:
        seeds[nid] = max(seeds.get(nid, 0.0), max(0.0, c))
    return seeds


def scope(kg, query, sub_questions=None):
    """Build the bounded entry frame. Returns a dict (see module docstring)."""
    floor = config.SCOPE_MIN_TOPIC_COSINE
    # Phase 3: ALL named tools, query-ordered; availability-checked against the corpus
    # (a named tool with zero records is dropped — only the named candidates are probed,
    # so this stays O(#named), never O(#integrations)).
    named_all = _named_integrations(query)
    named_sigs_by_tool = {s: kg.signals_for_integration(s) for s in named_all}
    named_list = [s for s in named_all if named_sigs_by_tool.get(s)]
    named = named_list[0] if named_list else None   # back-compat single-tool view

    # batch-embed the query + all sub-questions in ONE encode call (cheaper than N calls)
    qs = list(sub_questions or []) or [query]
    texts = [query] + [q for q in qs if q != query]
    vecs = embedder.embed(texts)
    qvec = vecs[0]
    vec_of = {texts[i]: vecs[i] for i in range(len(texts))}

    # R2 — enter the top topics/umbrellas above the floor
    ranked = kg.topk_topics(qvec, k=max(config.SCOPE_TOP_TOPICS * 3, 8))
    topics = []
    for tid, c in ranked:
        if c < floor:
            break
        n = kg.get(tid)
        topics.append({"id": tid, "label": kg.label(tid), "cosine": round(c, 3),
                       "node_type": n.get("node_type")})
        if len(topics) >= config.SCOPE_TOP_TOPICS:
            break
    if not topics and ranked:                    # always enter at least the best topic
        tid, c = ranked[0]
        topics = [{"id": tid, "label": kg.label(tid), "cosine": round(c, 3),
                   "node_type": kg.get(tid).get("node_type"),
                   "below_floor": True}]         # honesty: forced entry, weak match

    # R2 topic-first entry: take verified members first, then a bounded, scored
    # affinity slice for the previously-unclassified tail. Topics therefore choose
    # the evidence universe BEFORE anchors/PPR traverse the factual graph.
    scope_signals = set()
    topic_scope = {}

    def add_topic_members(tid, label=None):
        strong, affinity, eligible_affinity = _topic_signals(kg, tid)
        scope_signals.update(strong)
        scope_signals.update(affinity)
        prev = topic_scope.setdefault(tid, {"label": label or kg.label(tid), "strong": 0,
                                            "affinity": 0, "affinity_eligible": 0})
        prev["strong"] += len(strong)
        prev["affinity"] += len(affinity)
        prev["affinity_eligible"] += eligible_affinity

    for t in topics:
        add_topic_members(t["id"], t.get("label"))
        if t["node_type"] == "umbrella":         # umbrella → pull its subtopics' members too
            for sub_id, _e in kg.neighbors(t["id"], ["SUBTOPIC_OF"]):
                if kg.node_type(sub_id) == "topic":
                    add_topic_members(sub_id)

    # if the user named tool(s), fold ALL their records into scope (so the frontier can
    # explore them) and seed anchors from their UNION — a cross-tool question anchors on
    # every named tool, not just the first one in a hardcoded tuple (Phase 3).
    named_sigs = set()
    for s in named_list:
        named_sigs |= named_sigs_by_tool.get(s) or set()
    if named_sigs:
        scope_signals = scope_signals | named_sigs
    restrict_sigs = named_sigs or scope_signals

    # R3 — anchors per sub-question (each drives its own PPR wave)
    per_subq = []
    for q in qs:
        sv = vec_of.get(q, qvec)
        ents, sigs = _anchors_for(kg, sv, restrict_sigs, config.SCOPE_TOP_ANCHORS)
        per_subq.append({"q": q, "emb": sv, "seeds": _seed_dict(ents, sigs),
                         "entities": ents, "signals": sigs})

    # overall anchors (the query itself) — used for display + as a global fallback wave
    o_ents, o_sigs = _anchors_for(kg, qvec, restrict_sigs, config.SCOPE_TOP_ANCHORS)
    anchors = {
        "entities": [{"id": e, "label": kg.label(e), "cosine": round(c, 3)} for e, c in o_ents],
        "signals": [{"id": s, "label": kg.label(s), "cosine": round(c, 3)} for s, c in o_sigs],
    }

    # Recall universe (Phases 2-3) — flag-OFF returns the topic set unchanged (byte-identical);
    # flag-ON unions the 5 grounded lenses so untopiced/cross-topic signals can reach the jury.
    universe, lens_stats = recall_universe.build(
        kg, query, qvec, scope_signals, named_list, anchors=anchors, per_subq=per_subq)

    return {
        "query": query,
        "query_emb": qvec,
        "topics": topics,
        "topic_scope": {tid: data for tid, data in sorted(topic_scope.items())},
        "scope_signal_ids": scope_signals,
        "named_integration": named,              # back-compat: first named tool
        "named_integrations": named_list,        # Phase 3: ALL named tools, query order
        "anchors": anchors,
        "seeds": _seed_dict(o_ents, o_sigs),
        "per_subq": per_subq,
        "recall_universe": universe,
        "lens_stats": lens_stats,
    }


# ── R3.5 preliminary hypotheses (stance targets for the jury) ────────────────────
_HYP_SYSTEM = (
    "You are a product analyst forming candidate explanations BEFORE examining the evidence "
    "in detail. Given the question plus the topics and entities the system found relevant, "
    "propose 2 to 4 candidate root-cause HYPOTHESES. STRICT REQUIREMENTS:\n"
    "1. Each hypothesis names exactly ONE distinct, specific cause — NEVER combine two "
    "unrelated causes with 'or' (e.g. do not write 'payment processor or discount code').\n"
    "2. Make them mutually exclusive and individually testable — each could be independently "
    "CONFIRMED or REFUTED by a single piece of evidence.\n"
    "3. You MAY (and should) reference the specific versions, services, or entities provided "
    "— they are CANDIDATES to test, not confirmed facts — to make each hypothesis concrete. "
    "Do NOT invent names/versions/numbers that are not provided.\n"
    "4. Include the single most likely INTERNAL cause AND at least one genuine ALTERNATIVE "
    "(an external/third-party cause, or a pre-existing/unrelated issue).\n"
    "Reply with ONLY JSON: {\"hypotheses\": [{\"id\": \"H1\", \"text\": \"...\"}, ...]}.\n\n"
    "Example —\n"
    "Question: why are checkouts dropping?\n"
    "Topics: Checkout Conversion Dropped; Promo Validation Checkout\n"
    "Entities: v2.2.1v, promo-code, checkout-service, Stripe\n"
    "{\"hypotheses\": ["
    "{\"id\": \"H1\", \"text\": \"The v2.2.1v release's promo-code validation change is throwing errors and blocking checkout.\"}, "
    "{\"id\": \"H2\", \"text\": \"A Stripe payment-processor outage is declining otherwise-valid charges.\"}, "
    "{\"id\": \"H3\", \"text\": \"A pre-existing fulfilment or shipping failure is suppressing checkout completion.\"}]}"
)


# Deterministic per-sample reasoning lenses (Phase 5): diversity by FRAMING, not random
# seeds — each sample is nudged to weigh a different cause family, so the union covers
# more relevance hooks for the jury. Sample 0 is always neutral (today's exact prompt).
_HYP_LENSES = (
    "",
    "Weigh OPERATIONAL, vendor/material, fulfillment and external/third-party causes at "
    "least as seriously as code causes when forming your candidates.",
    "Weigh CODE, deploy, release, configuration and data-pipeline causes at least as "
    "seriously as operational causes when forming your candidates.",
)


def _hyp_texts_dedup(texts):
    """Union-dedup by embedding cosine (config.HYP_DEDUP_COSINE); first phrasing wins.
    Falls back to case-insensitive exact dedup if embedding fails. Deterministic."""
    texts = [t for t in texts if t]
    if len(texts) <= 1:
        return texts
    try:
        vecs = embedder.embed(texts)
        kept, kept_vecs = [], []
        for t, v in zip(texts, vecs):
            if any(float(np.dot(v, kv)) >= config.HYP_DEDUP_COSINE for kv in kept_vecs):
                continue
            kept.append(t)
            kept_vecs.append(v)
        return kept
    except Exception:
        seen, kept = set(), []
        for t in texts:
            k = " ".join(t.lower().split())
            if k not in seen:
                seen.add(k)
                kept.append(t)
        return kept


def prelim_hypotheses(query, sub_questions, topic_labels, anchor_labels, on_reasoning=None,
                      cache_sig="", mode="causal"):
    """Cheap candidate explanations for the jury to score against. Never raises.

    DETERMINISM (root fix): the jury anchors relevance to these hypotheses, but they are made
    by HOSTED gpt-oss which is non-deterministic even at temp=0+seed (provider batching/float)
    — the dominant cause of run-to-run survivor swings (14↔38). We now CACHE the hypothesis set
    on a stable (query + KG-state) signature, so re-running the same query on the same data
    reuses the IDENTICAL hypotheses → identical jury input → SAME survivors. New data changes
    the KG signature → fresh hypotheses (exactly 'same every time until new data is added').

    Phase 5: config.HYP_SAMPLES lens-diverse samples, unioned + embedding-deduped, capped at
    config.HYP_MAX. SAMPLES=1 reproduces the old single call exactly."""
    # A topic/voice landscape is not an incident. The jury still needs a stance
    # target, but it is direct relevance to the requested discussion—not a made-up
    # deploy, outage, or root cause.
    if mode == "landscape":
        subject = (query or "the requested topic").strip().rstrip("?")
        return [{"id": "H1", "text": f"This record directly describes the discussion around {subject}."}]
    k = max(1, config.HYP_SAMPLES)
    _ck = _hyp_cache_key(query, cache_sig, config.READ_ROUTER_MODEL, k) if cache_sig else None
    if _ck and getattr(config, "HYP_CACHE", True):
        _cached = _hyp_cache_get(_ck)
        if _cached:
            return _cached
    tl = ", ".join(topic_labels[:6]) or "(none)"
    al = ", ".join(anchor_labels[:12]) or "(none)"
    sq = "; ".join(sub_questions[:5])
    base = (f"Question: {query}\nSub-questions: {sq}\nRelevant topics: {tl}\n"
            f"Relevant entities: {al}")
    k = max(1, config.HYP_SAMPLES)

    def _one(lens, cb=None):
        user = base + (f"\nFraming note: {lens}" if lens else "") + "\nJSON:"
        out = llm.complete_stream(user, model=config.READ_ROUTER_MODEL, system=_HYP_SYSTEM,
                                  json_mode=True, max_tokens=320,
                                  on_reasoning=cb, default=None)
        texts = []
        if isinstance(out, dict):
            for h in out.get("hypotheses") or []:
                text = str(h.get("text") if isinstance(h, dict) else h).strip()
                if len(text) >= 8:
                    texts.append(text)
        return texts

    lenses = [_HYP_LENSES[i % len(_HYP_LENSES)] for i in range(k)]
    if k == 1:
        all_texts = _one(lenses[0], on_reasoning)
    else:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=k) as ex:
            futs = [ex.submit(_one, lens, on_reasoning if i == 0 else None)
                    for i, lens in enumerate(lenses)]      # only the neutral sample streams
            results = [f.result() for f in futs]
        all_texts = [t for sample in results for t in sample]   # sample-0 phrasing first

    texts = _hyp_texts_dedup(all_texts)[:max(1, config.HYP_MAX)]
    hyps = [{"id": f"H{i + 1}", "text": t} for i, t in enumerate(texts)]
    if not hyps:   # deterministic fallback — LLM chain returned nothing usable
        # ROOT-CAUSE FIX (regression 2026-07-14): the OLD fallback shipped generic H1/H2/H3 that
        # IGNORED the scope's topics + anchors — the jury voted on hollow stance targets, and R8
        # frequently picked the null H3 ("pre-existing or unrelated issue is being mistaken"),
        # which sent the whole investigation into a "cannot verify" verdict for a case the
        # evidence CLEARLY supported. The specific fallback below composes concrete H1/H2/H3
        # from what R2/R3 already discovered — real topic + real entity anchors — so even a
        # cold LLM day yields USABLE stance targets. Order matters: the SPECIFIC internal-cause
        # H1 leads (it wins the tally when true), external H2 next, null H3 LAST + narrowly
        # phrased so it doesn't out-score a strong specific.
        q = query.rstrip("?")
        primary_topic = (topic_labels[:1] or [""])[0]
        # dedupe (case-insensitive) so "Checkout Error, checkout, checkout, checkout" doesn't leak
        # — the anchor list often contains near-duplicates from the scope's entity extractor.
        _seen, _ta = set(), []
        for a in (anchor_labels or []):
            if not a or not str(a).strip():
                continue
            k = str(a).strip().lower()
            if k in _seen:
                continue
            _seen.add(k)
            _ta.append(str(a).strip())
            if len(_ta) >= 4:
                break
        anchor_str = ", ".join(_ta) if _ta else ""
        topic_note = f" in the {primary_topic!r} area" if primary_topic else ""
        anchor_note = f" (touching {anchor_str})" if anchor_str else ""
        hyps = [
            {"id": "H1",
             "text": f"A recent internal change{topic_note}{anchor_note} — a deploy, "
                     f"config change, or release — caused {q}."},
            {"id": "H2",
             "text": f"An external / third-party factor (a provider outage, integration "
                     f"failure, or upstream dependency){topic_note} caused {q}."},
            {"id": "H3",
             "text": (f"A pre-existing issue{anchor_note} predating the window "
                      f"is being surfaced now (not caused by a recent change) for {q}.")},
        ]
    if _ck and getattr(config, "HYP_CACHE", True) and hyps:
        _hyp_cache_put(_ck, hyps)        # persist so the SAME query+KG reuses these next run
    return hyps


if __name__ == "__main__":
    import json
    from . import graph
    kg = graph.load()
    sc = scope(kg, "why are checkouts dropping?",
               ["What recent deploy touched checkout?", "What is the error signature?",
                "Who is impacted?", "When did it start?"])
    print("ENTERED TOPICS:")
    for t in sc["topics"]:
        print(f"  {t['cosine']}  [{t['node_type']}] {t['label']}")
    print("scope signals:", len(sc["scope_signal_ids"]))
    print("\nOVERALL ANCHOR ENTITIES:", [a["label"] for a in sc["anchors"]["entities"]])
    print("ANCHOR SIGNALS (top 3):", [a["label"][:50] for a in sc["anchors"]["signals"][:3]])
    print("\nPER-SUBQ seed counts:", [(p["q"][:30], len(p["seeds"])) for p in sc["per_subq"]])
    labels = [a["label"] for a in sc["anchors"]["entities"]]
    hyps = prelim_hypotheses("why are checkouts dropping?",
                             ["What recent deploy touched checkout?"],
                             [t["label"] for t in sc["topics"]], labels)
    print("\nPRELIM HYPOTHESES:")
    print(json.dumps(hyps, indent=2))
