"""Stage 4 · TOPICS + UMBRELLA HIERARCHY — the navigable brain layer.

Groups the KG into meaningful topics (and an umbrella→subtopic tree) so the read
path can enter through a few topics instead of thousands of nodes. Grouping is
MATH (embeddings + measured cosine) + GROUNDED shared-entity links → it can't
hallucinate a connection that isn't geometrically/relationally there; the LLM
only NAMES what the math found.

TWO PHASES (spec §6/§10 — "see the text → extract topics → populate"):

  PHASE 1 · DISCOVER topics from the TEXT-BEARING signals (route T/H — the real
  narrative). HDBSCAN on the 768-d embeddings (one shared space → cross-integration
  topics fall out for free) → leaf topics. Complete-linkage merge of leaf centroids
  → umbrella topics. c-TF-IDF keyword labels (free); Mistral names the few umbrellas.

  PHASE 2 · POPULATE every OTHER signal into those topics — GROUNDED, descending
  trust, so a topic spans ALL 18 integrations not just the text ones:
    a) ENTITY  — the signal MENTIONS an entity that is CONFIDENTLY about a topic T
                 (a clear vote winner — mega-hub entities like a version that spans
                 many topics are excluded so they can't force a wrong membership).
                 A second pass re-derives this after population to catch entities
                 that only become confident once more signals are placed.
    b) GEOMETRY — the signal has REAL multi-word text whose embedding has cosine ≥
                 floor to a leaf centroid. A 1-2 word structured stub ("events",
                 "apparel order") is REFUSED here — its embedding is meaningless, so
                 attaching it would be a hallucinated membership.
  Nothing attaches below the floor or without content → no invented membership.
  Every HAS_TOPIC edge stores its `method` (+ `score` for geometry) as a receipt.
  A signal gets exactly ONE topic (its best). member_count = ACTUAL final members.

  READS : kg_nodes (signal+entity embeddings), signal_clean (route, normalized_text),
          kg_edges (MENTIONS, for entity grounding)
  WRITES: kg_nodes (node_type='topic'|'umbrella'; centroid embedding, keywords[],
            member_count, label) ; kg_edges (HAS_TOPIC signal→topic [+method,score],
            SUBTOPIC_OF topic→umbrella, ENTITY_TOPIC entity→topic)

Idempotent; a real run ALWAYS clears the topic layer first. Never mutates signals/
entities/non-topic edges. Cross-integration + dynamic (re-run re-clusters).
"""
import argparse
import json
import re
import uuid
from collections import defaultdict, Counter
from datetime import datetime, timezone

from . import arcade, config

STOP = set("the a an and or of to in for on at is are was were be been it its this that "
           "with from by as not no after before within when then than into out over under "
           "report reports reported issue issues bug error errors customer customers user users "
           "need needs clearer can cannot still also more most some any all".split())

# only descriptive/concrete entity types carry a topic (a person/company who happened
# to touch a checkout bug is NOT "about" checkout → excluded from entity grounding).
ENTITY_TOPIC_TYPES = {"feature", "service", "product", "bug", "incident",
                      "version", "metric", "customer", "commit", "event", "file"}


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _wc(s):
    return len((s or "").split())


def reset():
    arcade.command("DELETE FROM kg_edges WHERE edge_type='HAS_TOPIC' OR edge_type='SUBTOPIC_OF' OR edge_type='ENTITY_TOPIC'")
    arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_type='topic' OR node_type='umbrella'")


# ── load ────────────────────────────────────────────────────────────────────
def _load_routes_text():
    """Per signal: route, normalized_text (discovery + keyword labels), and embed_text
    (the text actually behind the embedding). The population content gate uses
    embed_text — a structured signal whose normalized_text is sparse but whose embedding
    was built from a grounded structured-field summary (stage2_embed/enrich) is then
    correctly eligible to join a topic by geometry, instead of being wrongly rejected."""
    route, text, etext = {}, {}, {}
    for r in arcade.query("SELECT signal_id, route, normalized_text, embed_text FROM signal_clean"):
        sid = r["signal_id"]
        route[sid] = r.get("route")
        text[sid] = r.get("normalized_text") or ""
        etext[sid] = (r.get("embed_text") or r.get("normalized_text") or "")
    return route, text, etext


def _load_text_signals(route, text):
    """text-bearing (route T/H) signals with embeddings + normalized_text — the
    DISCOVERY substrate.

    KNOWN ARTIFACT (upstream, not fixed here): some integrations (e.g. Linear) reuse
    an IDENTICAL boilerplate `description`; because normalize concatenates
    title+description those embeddings sit close and can co-cluster. That's an
    EMBEDDING-time issue (de-weight shared boilerplate upstream); labels here are
    title-inclusive (_keywords reads the full text), which mitigates the symptom."""
    import numpy as np
    ids, X, txt, integ = [], [], [], []
    for r in arcade.query("SELECT node_id, integration, embedding FROM kg_nodes WHERE node_type='signal' AND embedding IS NOT NULL"):
        nid = r["node_id"]
        if route.get(nid) not in ("T", "H"):
            continue
        t = (text.get(nid) or "").strip()
        if len(t) < config.TOPIC_MIN_TEXT_LEN:
            continue
        e = r.get("embedding"); e = json.loads(e) if isinstance(e, str) else e
        if not e or len(e) != 768:
            continue
        ids.append(nid); X.append(e); txt.append(t); integ.append(r.get("integration"))
    Xn = None
    if X:
        X = np.asarray(X, dtype="float32")
        Xn = X / (np.linalg.norm(X, axis=1, keepdims=True) + 1e-9)
    return ids, Xn, txt, integ


def _load_all_signals(route):
    """EVERY signal with an embedding (all routes, all 18 integrations) — the
    POPULATION substrate. Returns ids, normalized matrix, integrations, routes."""
    import numpy as np
    ids, X, integ, rts = [], [], [], []
    for r in arcade.query("SELECT node_id, integration, embedding FROM kg_nodes WHERE node_type='signal' AND embedding IS NOT NULL"):
        nid = r["node_id"]
        e = r.get("embedding"); e = json.loads(e) if isinstance(e, str) else e
        if not e or len(e) != 768:
            continue
        ids.append(nid); X.append(e); integ.append(r.get("integration")); rts.append(route.get(nid))
    Xn = None
    if X:
        X = np.asarray(X, dtype="float32")
        Xn = X / (np.linalg.norm(X, axis=1, keepdims=True) + 1e-9)
    return ids, Xn, integ, rts


def _cluster_structured(Xn):
    """HDBSCAN over route-S enriched embeddings → behavioral/transaction clusters.
    Larger min_cluster_size than text (structured records are dense + repetitive, so
    we want a handful of solid behavioral topics, not dozens of fragments). Noise (-1)
    is the honesty filter — a one-off record that groups with nothing stays untopiced."""
    import hdbscan
    cl = hdbscan.HDBSCAN(min_cluster_size=config.TOPIC_STRUCT_MIN_CLUSTER_SIZE,
                         min_samples=config.TOPIC_MIN_SAMPLES,
                         metric="euclidean", cluster_selection_method="eom")
    return cl.fit_predict(Xn)


def _cluster(Xn):
    import hdbscan
    # Determinism: this hdbscan build's HDBSCAN(...) does NOT accept random_state
    # (raises TypeError). HDBSCAN with EOM is deterministic for a FIXED matrix, so
    # re-runs over the same signals produce the same clusters; run() always resets.
    cl = hdbscan.HDBSCAN(min_cluster_size=config.TOPIC_MIN_CLUSTER_SIZE,
                         min_samples=config.TOPIC_MIN_SAMPLES,
                         metric="euclidean", cluster_selection_method="eom")
    return cl.fit_predict(Xn)


def _keywords(texts, n=None):
    """c-TF-IDF-ish: top distinctive terms across a cluster's texts (free label)."""
    n = n or config.TOPIC_LABEL_KEYWORDS
    cnt = Counter()
    for t in texts:
        seen = set()
        for w in re.findall(r"[a-z][a-z0-9-]{2,}", (t or "").lower()):
            if w in STOP or w in seen:
                continue
            seen.add(w)
            cnt[w] += 1
        toks = [w for w in re.findall(r"[a-z][a-z0-9-]{2,}", (t or "").lower()) if w not in STOP]
        for i in range(len(toks) - 1):
            cnt[toks[i] + " " + toks[i + 1]] += 1
    ranked = sorted(cnt.items(), key=lambda kv: (-(kv[1] + (1 if " " in kv[0] else 0)), kv[0]))
    return [w for w, _ in ranked[:n]]


def _umbrellas(leaf_ids, centroids, threshold=None):
    """Greedy COMPLETE-LINKAGE merge of leaf centroids into umbrella groups.

    Complete-linkage requires a leaf to be ≥ threshold to EVERY existing member
    before it joins (single-linkage chained everything into one blob on this dense
    data). Greedy + deterministic (leaves arrive largest-first). Groups of size ≥2
    become umbrellas. Returns ({cluster_id: umbrella_index}, n_umbrellas)."""
    import numpy as np
    n = len(leaf_ids)
    if n < 2:
        return {}, 0
    thr = config.TOPIC_UMBRELLA_COSINE if threshold is None else threshold
    C = np.asarray([centroids[l] for l in leaf_ids], dtype="float32")
    sim = C @ C.T
    groups = []  # each: list of leaf-INDICES (into 0..n-1)
    for i in range(n):
        placed = False
        for g in groups:
            if all(sim[i][j] >= thr for j in g):
                g.append(i); placed = True; break
        if not placed:
            groups.append([i])
    out, uix = {}, 0
    for g in groups:
        if len(g) >= 2:
            for m in g:
                out[leaf_ids[m]] = uix
            uix += 1
    return out, uix


# ── LLM naming (optional, degrades to keyword label) ──────────────────────────
def _clean_name(s):
    """Strip markdown (**bold**, `code`, # headings), quotes, and a leading
    'Topic:'/'Title:' prefix from an LLM name — the source of the `**...**` 'letters
    not complete' UI artifact."""
    if not s:
        return s
    s = re.sub(r"[*`_#]+", "", s)
    s = s.strip().strip('"').strip("'").strip()
    s = re.sub(r"^(topic|title|name)\s*[:\-]\s*", "", s, flags=re.I)
    return s.strip()


def _llm_name(keywords, examples):
    try:
        import os
        from mistralai import Mistral
        key = os.environ.get("MISTRAL_API_KEY") or os.environ.get("MISTRAL_API_KEY_1")
        if not key:
            return None
        client = Mistral(api_key=key)
        prompt = ("Name this cluster of company signals as a SHORT topic title (3-6 words, "
                  "Title Case, no quotes, no markdown). Keywords: " + ", ".join(keywords[:8]) +
                  ". Examples:\n- " + "\n- ".join(e[:90] for e in examples[:3]))
        r = client.chat.complete(model="mistral-small-2506",
                                 messages=[{"role": "user", "content": prompt}], max_tokens=24, temperature=0.2)
        name = (r.choices[0].message.content or "").strip().splitlines()[0]
        return _clean_name(name)[:60] or None
    except Exception:
        return None


def _label_from_keywords(keywords):
    multi = [k for k in keywords if " " in k]
    base = (multi[:2] or keywords[:3])
    return " · ".join(base).title() if base else "topic"


# ── write helpers ─────────────────────────────────────────────────────────────
def _new_topic(node_type, label, keywords, centroid, member_count):
    nid = str(uuid.uuid4())
    arcade.command(
        "INSERT INTO kg_nodes SET node_id=:nid, node_type=:nt, label=:lbl, keywords=:kw, "
        "embedding=:emb, member_count=:mc, provenance='stage4_topics', created_at=:t",
        {"nid": nid, "nt": node_type, "lbl": _clean_name(label)[:80], "kw": json.dumps(keywords),
         "emb": json.dumps([round(float(x), 6) for x in centroid]) if centroid is not None else None,
         "mc": member_count, "t": now_iso()},
    )
    return nid


def _set_member_count(node_id, n):
    arcade.command("UPDATE kg_nodes SET member_count=:m WHERE node_id=:n", {"m": int(n), "n": node_id})


def _edge(from_id, to_id, edge_type, method=None, score=None):
    arcade.command(
        "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
        "TO (SELECT FROM kg_nodes WHERE node_id=:t) "
        "SET edge_id=:eid, edge_type=:et, status='active', valid_from=:vf, method=:m, score=:s",
        {"f": from_id, "t": to_id, "eid": str(uuid.uuid4()), "et": edge_type,
         "vf": now_iso(), "m": method, "s": (round(float(score), 4) if score is not None else None)},
    )


def _confident_topic(counter):
    """The dominant topic of an entity's vote Counter, ONLY if its votes are
    CONCENTRATED on one topic. This is the hub guard: a mega-hub entity whose
    mentions spray across many topics (a version touched by checkout AND cart AND
    promo…) has low share on its top topic → REJECTED, so it can't force its many
    signals into one arbitrary bucket. But an entity grounded by even a SINGLE clear
    mention (share 1.0) IS used — that's a real, grounded link, and keeping it is how
    the topic layer stays dense across all 18 integrations without inventing anything.
    Threshold: top topic must hold ≥60% of the entity's votes."""
    if not counter:
        return None
    total = sum(counter.values())
    top_t, top_n = counter.most_common(1)[0]
    if (top_n / total) >= 0.6:
        return top_t
    return None


def run(dry_run=False, do_reset=False, limit=None):
    import numpy as np
    if not dry_run:
        reset()  # idempotency: a real run always rebuilds the topic layer from scratch

    route, text, etext = _load_routes_text()
    ids, Xn, txt, integ = _load_text_signals(route, text)
    stats = {"dry_run": dry_run, "reset": bool(do_reset), "text_signals": len(ids),
             "leaf_topics": 0, "umbrellas": 0, "noise": 0, "struct_topics": 0,
             "has_topic_cluster": 0, "has_topic_entity": 0, "has_topic_geometry": 0,
             "entity_topic_edges": 0, "signals_total": 0, "signals_with_topic": 0,
             "coverage_pct": 0.0, "by_topic": []}
    if Xn is None or len(ids) == 0:
        return stats

    # ── PHASE 1 · DISCOVER ────────────────────────────────────────────────────
    labels = _cluster(Xn)
    clusters = defaultdict(list)
    for i, l in enumerate(labels):
        clusters[int(l)].append(i)
    stats["noise"] = len(clusters.get(-1, []))

    leaf_ids = sorted((c for c in clusters if c != -1), key=lambda c: -len(clusters[c]))
    centroids = {}
    for c in leaf_ids:
        v = Xn[clusters[c]].mean(axis=0); centroids[c] = v / (np.linalg.norm(v) + 1e-9)

    umap_assign, n_umb = _umbrellas(leaf_ids, centroids) if leaf_ids else ({}, 0)
    stats["leaf_topics"] = len(leaf_ids); stats["umbrellas"] = n_umb

    if dry_run:
        for c in leaf_ids:
            kw = _keywords([txt[i] for i in clusters[c]])
            stats["by_topic"].append({"size": len(clusters[c]),
                                      "integrations": len(set(integ[i] for i in clusters[c])),
                                      "label": _label_from_keywords(kw), "keywords": kw[:5],
                                      "umbrella": umap_assign.get(c)})
        return stats

    # 1a) umbrella nodes (centroid = mean of member-leaf centroids)
    umb_node = {}
    umb_members = defaultdict(list)
    for c, u in umap_assign.items():
        umb_members[u].append(c)
    for u, leaves in umb_members.items():
        uc = np.mean([centroids[c] for c in leaves], axis=0); uc = uc / (np.linalg.norm(uc) + 1e-9)
        all_txt = [txt[i] for c in leaves for i in clusters[c]]
        kw = _keywords(all_txt, n=8)
        name = (_llm_name(kw, all_txt[:3]) if config.TOPIC_LLM_NAME_UMBRELLAS else None) or _label_from_keywords(kw)
        umb_node[u] = _new_topic("umbrella", name, kw, uc, sum(len(clusters[c]) for c in leaves))

    # 1b) leaf topic nodes + cluster HAS_TOPIC + SUBTOPIC_OF. De-dup labels so the
    # UI / read path can address a topic by name (several clusters share keywords).
    topic_node = {}
    leaf_order = []
    sig_topic = {}
    topic_members = Counter()
    used_labels = set()

    def _uniq_label(kw):
        base = _label_from_keywords(kw)
        if base not in used_labels:
            used_labels.add(base); return base
        for extra in kw:
            cand = f"{base} · {extra.title()}"
            if cand not in used_labels and extra.title() not in base:
                used_labels.add(cand); return cand
        i = 2
        while f"{base} ({i})" in used_labels:
            i += 1
        cand = f"{base} ({i})"; used_labels.add(cand); return cand

    for c in leaf_ids:
        members = clusters[c]
        kw = _keywords([txt[i] for i in members])
        tnid = _new_topic("topic", _uniq_label(kw), kw, centroids[c], len(members))
        topic_node[c] = tnid
        leaf_order.append(tnid)
        if c in umap_assign:
            _edge(tnid, umb_node[umap_assign[c]], "SUBTOPIC_OF")
        for i in members:
            _edge(ids[i], tnid, "HAS_TOPIC", method="cluster")
            sig_topic[ids[i]] = tnid
            topic_members[tnid] += 1
            stats["has_topic_cluster"] += 1
        stats["by_topic"].append({"size": len(members),
                                  "integrations": len(set(integ[i] for i in members)),
                                  "label": _clean_name(_label_from_keywords(kw)), "keywords": kw[:5]})

    Cmat = np.asarray([centroids[c] for c in leaf_ids], dtype="float32")  # (K, 768)

    def nearest(vec):
        if Cmat.shape[0] == 0:
            return None, -1.0
        sims = Cmat @ vec
        j = int(np.argmax(sims))
        return leaf_order[j], float(sims[j])

    # ── grounding maps (from MENTIONS) ────────────────────────────────────────
    ent_type = {}
    sig_entities = defaultdict(list)
    for m in arcade.query(
            "SELECT outV().node_id as sig, inV().node_id as ent, inV().entity_type as ent_type "
            "FROM kg_edges WHERE edge_type='MENTIONS' LIMIT 200000"):
        sig, ent = m.get("sig"), m.get("ent")
        if not ent:
            continue
        if sig:
            sig_entities[sig].append(ent)
        if m.get("ent_type"):
            ent_type[ent] = m["ent_type"]

    def ent_distributions():
        """entity → Counter(topic → votes), tallied over the signals CURRENTLY topic'd
        that mention it (descriptive entity types only). The raw evidence behind both
        entity grounding and the ENTITY_TOPIC labels."""
        dist = defaultdict(Counter)
        for s, tn in sig_topic.items():
            for e in sig_entities.get(s, []):
                if ent_type.get(e) in ENTITY_TOPIC_TYPES:
                    dist[e][tn] += 1
        return dist

    # ── PHASE 2 · POPULATE every other signal (grounded) ──────────────────────
    all_ids, allXn, _all_integ, all_rt = _load_all_signals(route)

    def entity_pass(dist):
        """Attach each orphan signal to the dominant topic of its AGGREGATED entity
        evidence — the sum of its mentioned entities' topic-vote distributions — when
        that aggregate concentrates on one topic (≥60% via _confident_topic). This is
        signal-level grounding: it uses ALL of a signal's real entity mentions, so a
        structured Stripe charge sharing `v2.2.1v`+`promo-code`+`checkout-service` with
        text signals inherits their topic. The hub guard still applies to the AGGREGATE,
        so a lone spread-out hub entity can't drag a signal into a wrong bucket."""
        placed = 0
        for sid in all_ids:
            if sid in sig_topic:
                continue
            agg = Counter()
            for e in sig_entities.get(sid, []):
                agg.update(dist.get(e, {}))
            dom = _confident_topic(agg)
            if dom:
                _edge(sid, dom, "HAS_TOPIC", method="entity")
                sig_topic[sid] = dom; topic_members[dom] += 1
                stats["has_topic_entity"] += 1; placed += 1
        return placed

    if allXn is not None:
        idx = {sid: k for k, sid in enumerate(all_ids)}
        # a1) entity-grounded from the discovery (text-cluster) signals
        entity_pass(ent_distributions())

        # b) GEOMETRY → nearest TEXT topic, with a route-aware gate + floor:
        #    • TEXT signals (route T/H) — gate on real normalized_text prose (a 1-2 word
        #      stub embeds near the dense centroid → noise); floor = noise-rescue cosine.
        #    • STRUCTURED signals (route S) — gate on the enriched embed_text having real
        #      content (≥ TOPIC_STRUCT_MIN_WORDS, which blocks the old 1-2 word stubs),
        #      and require the HIGHER measured "meaningful" floor (0.60): a 'checkout_failed'
        #      event (cos ~0.65 to the checkout topic) joins it, routine funnel telemetry
        #      (cos <0.60) does not. So events become CONNECTED, grounded, no noise.
        for sid in all_ids:
            if sid in sig_topic:
                continue
            k = idx[sid]
            if all_rt[k] in ("T", "H"):
                nt = (text.get(sid) or "").strip()
                if len(nt) < config.TOPIC_POPULATE_MIN_TEXT_LEN or _wc(nt) < config.TOPIC_POPULATE_MIN_WORDS:
                    continue
                floor = config.TOPIC_NOISE_RESCUE_COSINE
            else:
                if _wc(etext.get(sid)) < config.TOPIC_STRUCT_MIN_WORDS:
                    continue
                floor = config.TOPIC_STRUCT_GEOMETRY_COSINE
            tnid, cos = nearest(allXn[k])
            if tnid and cos >= floor:
                _edge(sid, tnid, "HAS_TOPIC", method="geometry", score=cos)
                sig_topic[sid] = tnid; topic_members[tnid] += 1
                stats["has_topic_geometry"] += 1

        # a2) SECOND entity pass — more signals are now topic'd, so entities gain evidence.
        entity_pass(ent_distributions())

        # c) STRUCTURED SELF-CLUSTERING — the leftover route-S signals (events/charges/
        #    files that didn't join a TEXT topic) cluster AMONG THEMSELVES into their OWN
        #    behavioral/transaction topics ("Add To Cart", "Successful Charges", "Page
        #    Views"…). This is the "first data → its topic; next data → join or create"
        #    behavior applied to structured data. HDBSCAN density IS the noise filter: only
        #    ≥ min_cluster_size genuinely-similar records form a topic; one-offs stay out.
        struct_pool = [sid for sid in all_ids
                       if all_rt[idx[sid]] == "S" and sid not in sig_topic
                       and _wc(etext.get(sid)) >= config.TOPIC_STRUCT_MIN_WORDS]
        if len(struct_pool) >= config.TOPIC_STRUCT_MIN_CLUSTER_SIZE:
            SX = np.asarray([allXn[idx[s]] for s in struct_pool], dtype="float32")
            slabels = _cluster_structured(SX)
            sclusters = defaultdict(list)
            for i, l in enumerate(slabels):
                if l != -1:
                    sclusters[int(l)].append(i)
            for c in sorted(sclusters, key=lambda c: -len(sclusters[c])):
                members = sclusters[c]
                kw = _keywords([etext.get(struct_pool[i], "") for i in members])
                v = SX[members].mean(axis=0); v = v / (np.linalg.norm(v) + 1e-9)
                tnid = _new_topic("topic", _uniq_label(kw), kw, v, len(members))
                stats["struct_topics"] += 1
                for i in members:
                    sid = struct_pool[i]
                    _edge(sid, tnid, "HAS_TOPIC", method="cluster")
                    sig_topic[sid] = tnid; topic_members[tnid] += 1
                    stats["has_topic_cluster"] += 1

    # ENTITY_TOPIC edges (entity → its own dominant topic) — per-entity hub guard, from
    # the FINAL distributions so the label reflects all grounded evidence.
    if config.TOPIC_ENTITY_PROPAGATE:
        for e, c in ent_distributions().items():
            dom = _confident_topic(c)
            if dom:
                _edge(e, dom, "ENTITY_TOPIC")
                stats["entity_topic_edges"] += 1

    # ── finalize member_count = ACTUAL members (cluster + entity + geometry) ───
    for tnid, n in topic_members.items():
        _set_member_count(tnid, n)
    for u, leaves in umb_members.items():
        _set_member_count(umb_node[u], sum(topic_members.get(topic_node[c], 0) for c in leaves))

    stats["signals_total"] = len(all_ids)
    stats["signals_with_topic"] = len(sig_topic)
    stats["coverage_pct"] = round(100.0 * len(sig_topic) / max(1, len(all_ids)), 1)
    stats["topic_nodes_total"] = arcade.count(
        "SELECT count(*) as c FROM kg_nodes WHERE node_type='topic' OR node_type='umbrella'")
    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 4 · topics + umbrella hierarchy (discover → populate)")
    ap.add_argument("--dry-run", action="store_true", help="cluster + show topics without writing")
    ap.add_argument("--reset", action="store_true", help="clear the topic layer first")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
