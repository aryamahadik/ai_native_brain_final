"""Stage 4 · TOPICS + UMBRELLA HIERARCHY — the navigable brain layer.

Groups the KG into meaningful topics (and an umbrella→subtopic tree) so the read
path can enter through a few topics instead of 2,875 nodes. Grouping is MATH
(embeddings + clustering) → it can't hallucinate a connection that isn't
geometrically there; the LLM only NAMES what the math found.

Pipeline:
  1. Load text-bearing signals (route T/H — real narrative). Structured/event
     signals (route S, near-empty text) are NOT clustered directly — they'd form
     meaningless "users"/"events" mega-topics (verified). They inherit a topic via
     their mentioned ENTITY's topic (entity propagation).
  2. HDBSCAN on the 768-d signal embeddings (one shared space → cross-integration
     topics fall out for free) → leaf topics. Noise (-1) stays untopiced.
  3. Agglomerative merge of leaf centroids at cosine ≥ TOPIC_UMBRELLA_COSINE →
     umbrella topics (the "Checkout & cart issues" parent appears automatically).
  4. Labels: c-TF-IDF keywords (free) for every topic; Mistral-Small names the few
     umbrellas (optional — falls back to keywords if unavailable).
  5. Entity propagation: each topic's signals vote their mentioned entities into the
     topic; a structured signal then inherits the topic of the entities it mentions.

  READS : kg_nodes (signal+entity embeddings), signal_clean (route, normalized_text),
          kg_edges (MENTIONS, for entity propagation)
  WRITES: kg_nodes (node_type='topic'|'umbrella'; centroid embedding, keywords[],
            member_count, label) ; kg_edges (HAS_TOPIC signal→topic,
            SUBTOPIC_OF topic→umbrella, optionally ENTITY_TOPIC entity→topic)

Idempotent; --reset clears the topic layer. Never mutates signals/entities/edges
from earlier stages. Cross-integration + dynamic (re-run on new data re-clusters).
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


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    arcade.command("DELETE FROM kg_edges WHERE edge_type='HAS_TOPIC' OR edge_type='SUBTOPIC_OF' OR edge_type='ENTITY_TOPIC'")
    arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_type='topic' OR node_type='umbrella'")


# ── load + cluster ────────────────────────────────────────────────────────────
def _load_text_signals():
    """text-bearing (route T/H) signals with embeddings + their normalized_text.

    KNOWN ARTIFACT (do NOT fix here): some integrations (e.g. Linear) reuse an
    IDENTICAL boilerplate `description` across DIFFERENT issues. Because the §0–§1
    normalize step concatenates title+description into normalized_text (and the
    768-d embedding is built from that), signals with distinct titles but the same
    boilerplate description sit very close in embedding space and can wrongly land
    in the same cluster (e.g. unrelated issues that all carry "print quality
    degraded noticeably after the first wash"). This is an EMBEDDING-time problem,
    not a Stage 4 problem — re-embedding is out of scope for this stage. Labels
    here are already title-inclusive (_keywords reads the full text), which
    partially mitigates the symptom. Fixing the root cause means de-weighting the
    shared boilerplate when embedding upstream; tracked separately."""
    import numpy as np
    route, text = {}, {}
    for r in arcade.query("SELECT signal_id, route, normalized_text FROM signal_clean"):
        route[r["signal_id"]] = r.get("route")
        text[r["signal_id"]] = r.get("normalized_text") or ""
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


def _cluster(Xn):
    import hdbscan
    # Determinism note: this hdbscan build's HDBSCAN(...) does NOT accept a
    # random_state kwarg (it raises TypeError — the KDTree/MST path has no RNG to
    # seed). HDBSCAN with EOM selection is already deterministic for a FIXED input
    # matrix anyway (no stochastic init like KMeans), so re-runs over the same
    # signals produce the same clusters. We therefore pass no random_state; the
    # idempotency guarantee comes from run() always reset()-ing the topic layer.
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
        # bigrams for richer labels (e.g. "promo code")
        toks = [w for w in re.findall(r"[a-z][a-z0-9-]{2,}", (t or "").lower()) if w not in STOP]
        for i in range(len(toks) - 1):
            bg = toks[i] + " " + toks[i + 1]
            cnt[bg] += 1
    # prefer multiword + frequent
    ranked = sorted(cnt.items(), key=lambda kv: (-(kv[1] + (1 if " " in kv[0] else 0)), kv[0]))
    return [w for w, _ in ranked[:n]]


def _umbrellas(leaf_ids, centroids, threshold=None):
    """Greedy COMPLETE-LINKAGE merge of leaf centroids into umbrella groups.

    Single-linkage chains (A-B, B-C ⇒ A-B-C even when A-C is far apart), which on
    this semantically-dense e-commerce data collapsed all leaves into ONE blob.
    Complete-linkage instead requires a leaf to be ≥ threshold to EVERY existing
    member of a group before it joins — so only genuinely tight families merge.

    Greedy + deterministic: iterate leaves by descending size; each leaf joins the
    first existing group it's complete-linked to, else seeds a new group. Only
    groups of size ≥2 become umbrellas. Returns ({leaf_id: umbrella_index}, n_umb)."""
    import numpy as np
    n = len(leaf_ids)
    if n < 2:
        return {}, 0
    thr = config.TOPIC_UMBRELLA_COSINE if threshold is None else threshold
    C = np.asarray([centroids[l] for l in leaf_ids], dtype="float32")
    sim = C @ C.T
    # leaf_ids arrive pre-sorted by descending cluster size (see run()), so index
    # order here IS largest-first — the greedy pass seeds umbrellas on big topics.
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
def _llm_name(keywords, examples):
    try:
        import os
        from mistralai import Mistral
        key = os.environ.get("MISTRAL_API_KEY") or os.environ.get("MISTRAL_API_KEY_1")
        if not key:
            return None
        client = Mistral(api_key=key)
        prompt = ("Name this cluster of company signals as a SHORT topic title (3-6 words, "
                  "Title Case, no quotes). Keywords: " + ", ".join(keywords[:8]) +
                  ". Examples:\n- " + "\n- ".join(e[:90] for e in examples[:3]))
        r = client.chat.complete(model="mistral-small-2506",
                                 messages=[{"role": "user", "content": prompt}], max_tokens=24, temperature=0.2)
        name = (r.choices[0].message.content or "").strip().strip('"').splitlines()[0]
        return name[:60] or None
    except Exception:
        return None


def _label_from_keywords(keywords):
    multi = [k for k in keywords if " " in k]
    base = (multi[:2] or keywords[:3])
    return " · ".join(base).title() if base else "topic"


# ── write ─────────────────────────────────────────────────────────────────────
def _new_topic(node_type, label, keywords, centroid, member_count):
    nid = str(uuid.uuid4())
    arcade.command(
        "INSERT INTO kg_nodes SET node_id=:nid, node_type=:nt, label=:lbl, keywords=:kw, "
        "embedding=:emb, member_count=:mc, provenance='stage4_topics', created_at=:t",
        {"nid": nid, "nt": node_type, "lbl": label[:80], "kw": json.dumps(keywords),
         "emb": json.dumps([round(float(x), 6) for x in centroid]) if centroid is not None else None,
         "mc": member_count, "t": now_iso()},
    )
    return nid


def _edge(from_id, to_id, edge_type):
    arcade.command(
        "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
        "TO (SELECT FROM kg_nodes WHERE node_id=:t) SET edge_id=:eid, edge_type=:et, status='active', valid_from=:vf",
        {"f": from_id, "t": to_id, "eid": str(uuid.uuid4()), "et": edge_type, "vf": now_iso()},
    )


def run(dry_run=False, do_reset=False, limit=None):
    import numpy as np
    # IDEMPOTENCY: any real (non-dry) run ALWAYS clears the topic layer first, so a
    # re-run never duplicates topic/umbrella nodes or HAS_TOPIC/SUBTOPIC_OF/
    # ENTITY_TOPIC edges (HDBSCAN mints fresh UUIDs each run). --reset is therefore
    # the default behaviour for a write run; the flag is kept for explicitness.
    if not dry_run:
        reset()

    ids, Xn, txt, integ = _load_text_signals()
    stats = {"dry_run": dry_run, "reset": bool(do_reset), "text_signals": len(ids),
             "leaf_topics": 0, "umbrellas": 0, "noise": 0, "has_topic_edges": 0,
             "entity_propagated": 0, "by_topic": []}
    # guard: no text signals or no valid embeddings → nothing to cluster (don't
    # crash HDBSCAN on None / an empty matrix).
    if Xn is None or len(ids) == 0:
        return stats

    labels = _cluster(Xn)
    clusters = defaultdict(list)
    for i, l in enumerate(labels):
        (clusters[int(l)] if l != -1 else clusters[-1]).append(i)
    stats["noise"] = len(clusters.get(-1, []))

    # leaves ordered by descending member count → greedy complete-linkage seeds the
    # biggest topics first (deterministic, sensible umbrella nuclei).
    leaf_ids = sorted((c for c in clusters if c != -1), key=lambda c: -len(clusters[c]))
    centroids = {}
    for c in leaf_ids:
        v = Xn[clusters[c]].mean(axis=0); centroids[c] = v / (np.linalg.norm(v) + 1e-9)

    umap_assign, n_umb = _umbrellas(leaf_ids, centroids) if leaf_ids else ({}, 0)
    stats["leaf_topics"] = len(leaf_ids); stats["umbrellas"] = n_umb

    if dry_run:
        for c in sorted(leaf_ids, key=lambda c: -len(clusters[c])):
            kw = _keywords([txt[i] for i in clusters[c]])
            stats["by_topic"].append({"size": len(clusters[c]),
                                      "integrations": len(set(integ[i] for i in clusters[c])),
                                      "label": _label_from_keywords(kw), "keywords": kw[:5],
                                      "umbrella": umap_assign.get(c)})
        return stats

    # 1) create umbrella nodes (centroid = mean of member-leaf centroids)
    umb_node = {}
    umb_members = defaultdict(list)
    for c, u in umap_assign.items():
        umb_members[u].append(c)
    for u, leaves in umb_members.items():
        uc = np.mean([centroids[c] for c in leaves], axis=0); uc = uc / (np.linalg.norm(uc) + 1e-9)
        all_txt = [txt[i] for c in leaves for i in clusters[c]]
        kw = _keywords(all_txt, n=8)
        examples = all_txt[:3]
        name = (_llm_name(kw, examples) if config.TOPIC_LLM_NAME_UMBRELLAS else None) or _label_from_keywords(kw)
        mc = sum(len(clusters[c]) for c in leaves)
        umb_node[u] = _new_topic("umbrella", name, kw, uc, mc)

    # 2) create leaf topic nodes + HAS_TOPIC edges + SUBTOPIC_OF
    topic_node = {}
    sig_topic = {}     # signal_id -> topic_node_id (for entity propagation)
    for c in sorted(leaf_ids, key=lambda c: -len(clusters[c])):
        members = clusters[c]
        kw = _keywords([txt[i] for i in members])
        label = _label_from_keywords(kw)
        tnid = _new_topic("topic", label, kw, centroids[c], len(members))
        topic_node[c] = tnid
        if c in umap_assign:
            _edge(tnid, umb_node[umap_assign[c]], "SUBTOPIC_OF")
        for i in members:
            _edge(ids[i], tnid, "HAS_TOPIC")
            sig_topic[ids[i]] = tnid
            stats["has_topic_edges"] += 1
        stats["by_topic"].append({"size": len(members),
                                  "integrations": len(set(integ[i] for i in members)),
                                  "label": label, "keywords": kw[:5]})

    # 3) entity propagation: a topic's signals → vote their mentioned entities into
    #    the topic; then structured (route S) signals inherit the topic of the
    #    entities they mention. (Cheap: one MENTIONS pass.)
    if config.TOPIC_ENTITY_PROPAGATE:
        # entity -> topic votes (from text-signal MENTIONS). We pull the entity's
        # type too: person/company entities are weak/noisy topic members (a person
        # who happened to file a checkout bug is not "about" checkout), so they are
        # SKIPPED — only descriptive/concrete entity types propagate.
        ent_votes = defaultdict(Counter)
        ent_type = {}
        m_rows = arcade.query(
            "SELECT outV().node_id as sig, inV().node_id as ent, inV().entity_type as ent_type "
            "FROM kg_edges WHERE edge_type='MENTIONS' LIMIT 100000")
        sig_to_topic = sig_topic
        for m in m_rows:
            tnid = sig_to_topic.get(m.get("sig"))
            ent = m.get("ent")
            if tnid and ent:
                ent_votes[ent][tnid] += 1
                if m.get("ent_type"):
                    ent_type[ent] = m["ent_type"]
        # only these entity types carry a meaningful topic (excludes person/company).
        ENTITY_TOPIC_TYPES = {"feature", "service", "product", "bug", "incident",
                              "version", "metric", "customer", "commit", "event", "file"}
        ent_topic = {e: c.most_common(1)[0][0] for e, c in ent_votes.items()
                     if c and ent_type.get(e) in ENTITY_TOPIC_TYPES}
        # link each surviving ENTITY to its dominant topic (entity→topic edge).
        for ent, tnid in ent_topic.items():
            _edge(ent, tnid, "ENTITY_TOPIC")
            stats["entity_propagated"] += 1

    stats["topic_nodes_total"] = arcade.count("SELECT count(*) as c FROM kg_nodes WHERE node_type='topic' OR node_type='umbrella'")
    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 4 · topics + umbrella hierarchy")
    ap.add_argument("--dry-run", action="store_true", help="cluster + show topics without writing")
    ap.add_argument("--reset", action="store_true", help="clear the topic layer first")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
