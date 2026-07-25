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

  PHASE 3 · AFFINITY COVERAGE. Any embedded signal/entity still without a verified
  topic membership gets one nearest-leaf `TOPIC_AFFINITY` edge. This is an explicit
  *navigation receipt*, not a claim that the node belongs to that topic: it never
  changes member_count and the read path only uses it as a low-score R2 recall
  bridge. The distinction keeps full graph navigability without inventing semantics.

  READS : kg_nodes (signal+entity embeddings), signal_clean (route, normalized_text),
          kg_edges (MENTIONS, for entity grounding)
  WRITES: kg_nodes (node_type='topic'|'umbrella'; centroid embedding, keywords[],
            member_count, label) ; kg_edges (HAS_TOPIC signal→topic [+method,score],
            SUBTOPIC_OF topic→umbrella, ENTITY_TOPIC entity→topic,
            TOPIC_AFFINITY signal/entity→topic [navigation-only])

Idempotent; a real run ALWAYS clears the topic layer first. Never mutates signals/
entities/non-topic edges. Cross-integration + dynamic (re-run re-clusters).
"""
import argparse
import json
import re
import uuid
from collections import defaultdict, Counter
from datetime import datetime, timezone

from . import arcade, config, vecio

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
    arcade.command("DELETE FROM kg_edges WHERE edge_type='HAS_TOPIC' OR edge_type='SUBTOPIC_OF' "
                   "OR edge_type='ENTITY_TOPIC' OR edge_type='TOPIC_AFFINITY'")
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
        e = vecio.decode(r.get("embedding"))   # dual-format (JSON or base64)
        # `is None`, NOT `not e`: decode returns a numpy array and `not <ndarray>` raises
        # "truth value of an array with more than one element is ambiguous".
        if e is None or len(e) != config.EMBED_DIM:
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
        e = vecio.decode(r.get("embedding"))   # dual-format (JSON or base64)
        # `is None`, NOT `not e`: decode returns a numpy array and `not <ndarray>` raises
        # "truth value of an array with more than one element is ambiguous".
        if e is None or len(e) != config.EMBED_DIM:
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
                         cluster_selection_epsilon=config.TOPIC_CLUSTER_EPSILON,
                         metric="euclidean", cluster_selection_method="eom")
    return cl.fit_predict(Xn)


def _cluster(Xn):
    import hdbscan
    # Determinism: this hdbscan build's HDBSCAN(...) does NOT accept random_state
    # (raises TypeError). HDBSCAN with EOM is deterministic for a FIXED matrix, so
    # re-runs over the same signals produce the same clusters; run() always resets.
    cl = hdbscan.HDBSCAN(min_cluster_size=config.TOPIC_MIN_CLUSTER_SIZE,
                         min_samples=config.TOPIC_MIN_SAMPLES,
                         cluster_selection_epsilon=config.TOPIC_CLUSTER_EPSILON,
                         metric="euclidean", cluster_selection_method="eom")
    labels = cl.fit_predict(Xn)
    return _refine_broad_clusters(Xn, labels)


def _refine_broad_clusters(Xn, labels):
    """Split only a semantically over-broad HDBSCAN parent into valid leaf topics.

    HDBSCAN is the right first pass for density/noise, but it can keep a large
    product/source-shaped region together when every record repeats the same proper
    noun. A second, deterministic average-linkage pass exposes independently dense
    themes inside an *already accepted* parent. It is guarded four ways:

    * only parents above `TOPIC_REFINE_PARENT_MIN_SIZE` are considered;
    * a child needs `TOPIC_REFINE_MIN_CLUSTER_SIZE` real records;
    * at least two children must survive; and
    * they must explain `TOPIC_REFINE_MIN_COVERAGE` of the parent.

    The residual is returned as noise, not assigned to a convenient child. The normal
    entity/geometry/affinity passes decide its later navigational path, preserving the
    distinction between a meaningful subtopic and an accidental shared word.
    """
    if not config.TOPIC_REFINE_LARGE_CLUSTERS:
        return labels
    try:
        import numpy as np
        from sklearn.cluster import AgglomerativeClustering
    except Exception:
        return labels                         # no optional sklearn → keep valid HDBSCAN result
    arr = np.asarray(labels, dtype=int).copy()
    parents = sorted(c for c in set(arr.tolist()) if c >= 0)
    next_label = (max(parents) + 1) if parents else 0
    for parent in parents:
        idx = np.where(arr == parent)[0]
        if len(idx) < config.TOPIC_REFINE_PARENT_MIN_SIZE:
            continue
        try:
            # `metric` is the modern sklearn spelling; older bundled versions use
            # `affinity`. Both retain a deterministic tree for a fixed embedding set.
            try:
                local = AgglomerativeClustering(
                    n_clusters=None, metric="cosine", linkage="average",
                    distance_threshold=config.TOPIC_REFINE_COSINE_DISTANCE,
                ).fit_predict(Xn[idx])
            except TypeError:
                local = AgglomerativeClustering(
                    n_clusters=None, affinity="cosine", linkage="average",
                    distance_threshold=config.TOPIC_REFINE_COSINE_DISTANCE,
                ).fit_predict(Xn[idx])
        except Exception:
            continue
        groups = defaultdict(list)
        for pos, child in enumerate(local):
            groups[int(child)].append(int(idx[pos]))
        children = [members for _child, members in sorted(groups.items())
                    if len(members) >= config.TOPIC_REFINE_MIN_CLUSTER_SIZE]
        coverage = sum(len(members) for members in children) / max(1, len(idx))
        if len(children) < 2 or coverage < config.TOPIC_REFINE_MIN_COVERAGE:
            continue
        # Remove the broad parent entirely. Valid children become leaf topics;
        # unsupported residuals remain noise rather than a false catch-all leaf.
        arr[idx] = -1
        for members in children:
            arr[members] = next_label
            next_label += 1
    return arr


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


def _label_from_keywords(keywords):
    """Fallback label (c-TF-IDF keyword stitch) — used only when the LLM namer can't."""
    multi = [k for k in keywords if " " in k]
    base = (multi[:2] or keywords[:3])
    return " · ".join(base).title() if base else "topic"


# ── EMBEDDING-BASED naming (KeyBERT-style — pure ML, no LLM, no API, no context limit) ──
# A topic's name should be the phrase whose MEANING best matches the cluster, not the most
# FREQUENT keyword (frequency mislabeled an incident "Checkout Success" because those words
# appeared even though the text says the rate FELL). Method: extract candidate phrases from
# the topic's real member text, embed them with EmbeddingGemma (already loaded), and pick the
# phrase(s) closest to the topic CENTROID by cosine. A deterministic polarity guard ensures a
# problem-dominated cluster is never named with a success/neutral phrase. Fully grounded
# (labels are real phrases from the data → zero hallucination), one batched embed pass (fast
# on MPS), no per-topic API round-trip.

# words that signal a PROBLEM (so a failure/drop cluster gets a problem-flavored name, never
# "...Success"). Lowercased substring match against candidate phrases + member text.
_PROBLEM_WORDS = frozenset(
    "fail failed failing failure error errors bug bugs broken break breaks breaking crash "
    "crashed outage down drop dropped fell falling decline declined declining regression "
    "delay delayed delays slow slower timeout exception defect defective cracking missing "
    "lost reject rejected declined cannot unable wrong incorrect invalid stuck blocked "
    "abandon abandoned complaint refund refunded chargeback degraded degradation 500 throttle "
    "throttled stockout shortage backorder overdue past_due void canceled cancelled".split())
# generic phrase tokens that make a weak topic name on their own → down-weighted as the FULL name
_WEAK_NAME_TOKENS = frozenset(
    "event events events. com thumb update request common factor but page view item record "
    "thing data signal signals integration value status type total number id".split())
_CAND_RE = re.compile(r"[a-z][a-z0-9][a-z0-9-]*")


def _candidate_phrases(texts, max_terms=400):
    """N-gram (1–3 word) candidate phrases for a topic, drawn from its real member text.
    Frequency-filtered to keep distinctive phrases; stopwords stripped at the edges."""
    cnt = Counter()
    for t in texts[:600]:
        toks = [w for w in _CAND_RE.findall((t or "").lower())]
        toks = [w for w in toks if len(w) >= 3]
        for nlen in (1, 2, 3):
            for i in range(len(toks) - nlen + 1):
                gram = toks[i:i + nlen]
                if gram[0] in STOP or gram[-1] in STOP:
                    continue
                if all(g in STOP for g in gram):
                    continue
                cnt[" ".join(gram)] += 1
    # keep multiword phrases preferentially (more descriptive), then frequent unigrams
    ranked = sorted(cnt.items(), key=lambda kv: (-(kv[1] + (2 if " " in kv[0] else 0)), kv[0]))
    return [p for p, _ in ranked[:max_terms]]


def _titlecase(s):
    small = {"a", "an", "and", "or", "the", "of", "to", "in", "for", "on", "at", "by", "vs"}
    parts = s.split()
    out = []
    for i, w in enumerate(parts):
        if w.replace("-", "").isupper() and len(w) <= 5:  # keep acronyms / versions (V2, SLO, DTF)
            out.append(w.upper() if w.isalpha() else w)
        elif i > 0 and w.lower() in small:
            out.append(w.lower())
        else:
            out.append(w[:1].upper() + w[1:])
    return " ".join(out)


def _embed_name_topics(named):
    """ML namer. `named` = [{tnid, centroid(np 768 unit), texts[list]}]. Returns {tnid: name}.

    For each topic: rank candidate phrases by cosine(phrase_embedding, topic_centroid) — the
    phrase whose MEANING best matches the cluster. Compose a 2-part name from the top phrases
    (deduping overlapping words). Polarity guard: if the cluster is problem-dominated, require
    a problem-flavored phrase in the name (append the strongest problem phrase if missing) so a
    failure is never labeled a success. All-ML, batched, grounded. Never raises → falls back to
    keyword labels for any topic it can't name."""
    out = {}
    try:
        import numpy as np
        from . import embedder
    except Exception:
        return out
    # gather all candidate phrases across topics, embed ONCE (batched), then score per topic.
    per_topic = []
    vocab = {}
    for it in named:
        tnid = it["tnid"]; texts = it.get("texts") or []
        cands = _candidate_phrases(texts)
        if not cands:
            continue
        # problem-dominance: fraction of member texts containing a problem word
        probc = sum(1 for t in texts if any(w in (t or "").lower() for w in _PROBLEM_WORDS))
        problem = (len(texts) > 0 and probc / len(texts) >= 0.30)
        per_topic.append({"tnid": tnid, "centroid": it["centroid"], "cands": cands, "problem": problem})
        for p in cands:
            vocab.setdefault(p, None)
    if not vocab:
        return out
    phrases = list(vocab.keys())
    try:
        vecs = embedder.embed(phrases, batch_size=getattr(config, "EMBED_BATCH", 64))
    except Exception:
        return out
    pv = {p: np.asarray(vecs[i], dtype="float32") for i, p in enumerate(phrases)}
    for p in phrases:
        n = np.linalg.norm(pv[p]) + 1e-9
        pv[p] = pv[p] / n

    def score(p, centroid):
        return float(pv[p] @ centroid)

    for pt in per_topic:
        cen = pt["centroid"]
        ranked = sorted(pt["cands"], key=lambda p: -score(p, cen))
        if not ranked:
            continue
        # primary = best meaning-match phrase; secondary = next best that adds NEW words
        primary = ranked[0]
        pwords = set(primary.split())
        secondary = None
        for p in ranked[1:8]:
            if not (set(p.split()) & pwords) and p not in primary:
                secondary = p; break
        # polarity guard — if problem-dominated but neither phrase conveys a problem, pull in
        # the highest-ranked problem phrase so we never name a failure a success.
        has_problem = any(any(w in ph.lower() for w in _PROBLEM_WORDS)
                          for ph in (primary, secondary or ""))
        if pt["problem"] and not has_problem:
            for p in ranked:
                if any(w in p.lower() for w in _PROBLEM_WORDS):
                    secondary = p; break
        name_parts = [primary] + ([secondary] if secondary else [])
        name = " · ".join(_titlecase(p) for p in name_parts)
        # avoid an all-weak name (e.g. "Events · Com") → keep, but the finalizer's keyword
        # fallback covers the empty case; here we just ensure non-empty.
        if name.strip():
            out[pt["tnid"]] = name[:80]
    return out


def _struct_topic_label(sids, sig_fields, sig_integ):
    """Exact name for a structured/event self-cluster topic from its members' real FIELDS —
    the dominant event_type/event/status + the dominant integration. e.g. amplitude events
    that are mostly 'Checkout Failed' → "Amplitude · Checkout Failed Events"; stripe charges
    mostly status 'failed' → "Stripe · Failed Charges". Returns "" if no clear field signal
    (the ML embedding namer then handles it)."""
    kinds, integs, streams = Counter(), Counter(), Counter()
    for sid in sids:
        f = sig_fields.get(sid) or {}
        k = (f.get("event") or f.get("event_type") or f.get("status")
             or f.get("outcome") or f.get("action") or "")
        if isinstance(k, str) and k.strip():
            kinds[k.strip()] += 1
        ig = sig_integ.get(sid)
        if ig:
            integs[ig] += 1
        st = (f.get("__stream__") or "")
        if st:
            streams[st] += 1
    if not integs:
        return ""
    integ = integs.most_common(1)[0][0]
    noun = (streams.most_common(1)[0][0] if streams else "").rstrip("s").title() or "Records"
    if kinds:
        kind, kn = kinds.most_common(1)[0]
        share = kn / max(1, sum(kinds.values()))
        if share >= 0.55:                      # one dominant event/outcome → name it precisely
            kt = _titlecase(kind.replace("_", " "))
            return f"{integ.title()} · {kt} {noun}s"[:80]
    return f"{integ.title()} {noun}s"[:80]      # mixed events → tool + record-type bucket


def _finalize_name(raw, fallback_kw, used):
    """Final label = the ML name if present, else the c-TF-IDF keyword label; then made
    GLOBALLY UNIQUE (UI / read path address topics by name) by appending a distinguishing
    keyword or a counter on collision."""
    nm = _clean_name(raw or "") or _label_from_keywords(fallback_kw)
    if nm.lower() in used:
        placed = False
        for extra in (fallback_kw or []):
            cand = f"{nm} · {extra.title()}"
            if cand.lower() not in used and extra.lower() not in nm.lower():
                nm = cand; placed = True; break
        if not placed:
            i = 2
            while f"{nm} ({i})".lower() in used:
                i += 1
            nm = f"{nm} ({i})"
    used.add(nm.lower())
    return nm[:80]


# ── write helpers ─────────────────────────────────────────────────────────────
# PERF (2026-07-24): the HAS_TOPIC / SUBTOPIC_OF / ENTITY_TOPIC / TOPIC_AFFINITY edges + the
# member-count updates were one `arcade.command` (HTTP round-trip) EACH — ~one per signal plus one
# per entity, i.e. ~15-30k serial round-trips at 12k signals, this stage's dominant wall-clock.
# `_BW` (a module-level BatchWriter set for the duration of run()) buffers EDGE + member-count
# writes and flushes them as sqlscript batches (~200x fewer round-trips). Topic NODE inserts
# (`_new_topic`) stay IMMEDIATE and un-batched — they are few (~dozens of topics) and each edge's
# `SELECT FROM kg_nodes WHERE node_id=:f/:t` must find its endpoints, so the node must be committed
# before its edges are buffered. Byte-identical: topic assignment is decided in memory (sig_topic /
# topic_members) before any write; batching changes only transport, not which edges exist.
_BW = None


def _new_topic(node_type, label, keywords, centroid, member_count):
    nid = str(uuid.uuid4())
    arcade.command(   # IMMEDIATE — edges reference this node by id, so it must exist first
        "INSERT INTO kg_nodes SET node_id=:nid, node_type=:nt, label=:lbl, keywords=:kw, "
        "embedding=:emb, member_count=:mc, provenance='stage4_topics', created_at=:t",
        {"nid": nid, "nt": node_type, "lbl": _clean_name(label)[:80], "kw": json.dumps(keywords),
         "emb": json.dumps([round(float(x), 6) for x in centroid]) if centroid is not None else None,
         "mc": member_count, "t": now_iso()},
    )
    return nid


def _set_member_count(node_id, n):
    sql = "UPDATE kg_nodes SET member_count=:m WHERE node_id=:n"
    params = {"m": int(n), "n": node_id}
    if _BW is not None:
        _BW.add(sql, params)
        return
    arcade.command(sql, params)


def _edge(from_id, to_id, edge_type, method=None, score=None):
    sql = ("CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
           "TO (SELECT FROM kg_nodes WHERE node_id=:t) "
           "SET edge_id=:eid, edge_type=:et, status='active', valid_from=:vf, method=:m, score=:s, "
           "from_node_id=:f, to_node_id=:t")   # indexed endpoints, see stage3_kg._edge_stmt
    params = {"f": from_id, "t": to_id, "eid": str(uuid.uuid4()), "et": edge_type,
              "vf": now_iso(), "m": method, "s": (round(float(score), 4) if score is not None else None)}
    if _BW is not None:
        _BW.add(sql, params)
        return
    arcade.command(sql, params)


def _stop_check(i, every=1500):
    """Cooperative force-stop inside stage4's long write loops: every `every` iterations, read the
    brain_status.stop control flag; if set, flush the pending batch (leaving a consistent partial
    graph — the next run resets it anyway) and raise to unwind to run_all's clean 'stopped' receipt.
    Cheap (one read per `every` iters). The SIGTERM hard-kill is the backstop for the C-level
    HDBSCAN fit, which can't be interrupted cooperatively."""
    if i % every:
        return
    try:
        r = arcade.query("SELECT stop FROM brain_status WHERE id = 'current'")
        if r and r[0].get("stop"):
            if _BW is not None:
                try:
                    _BW.flush()
                except Exception:
                    pass
            raise KeyboardInterrupt("stage4 force-stopped")
    except KeyboardInterrupt:
        raise
    except Exception:
        pass


def _top_affinity_indices(sims, k):
    """Deterministic top-k topic positions, high cosine first then stable topic order.

    An affinity is intentionally always available for an embedded orphan. Its score
    remains on the edge, so downstream readers can apply a stricter threshold without
    pretending that a weak nearest neighbour is verified membership.
    """
    import numpy as np
    if sims is None or len(sims) == 0:
        return []
    # mergesort preserves the leaf topic's stable build order for cosine ties.
    return [int(i) for i in np.argsort(-sims, kind="mergesort")[:max(1, int(k))]]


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
    global _BW
    import numpy as np
    if not dry_run:
        reset()  # idempotency: a real run always rebuilds the topic layer from scratch
    # PERF: batch all EDGE + member-count writes (nodes stay immediate). None under dry_run.
    _BW = None if dry_run else arcade.BatchWriter()

    route, text, etext = _load_routes_text()
    ids, Xn, txt, integ = _load_text_signals(route, text)
    stats = {"dry_run": dry_run, "reset": bool(do_reset), "text_signals": len(ids),
             "leaf_topics": 0, "umbrellas": 0, "noise": 0, "struct_topics": 0,
             "has_topic_cluster": 0, "has_topic_entity": 0, "has_topic_geometry": 0,
             "entity_topic_edges": 0, "topic_affinity_signal_edges": 0,
             "topic_affinity_entity_edges": 0, "signals_total": 0,
             "signals_with_topic": 0, "signals_with_affinity": 0,
             "signals_topic_navigable": 0, "coverage_pct": 0.0,
             "affinity_coverage_pct": 0.0, "by_topic": []}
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

    # Naming is DEFERRED to the very end (content-aware ML namer): per topic node we collect
    # its keyword fallback (topic_kw), its unit centroid (topic_centroid — what the namer
    # matches phrases against), and its member texts (topic_texts — the phrase source). We
    # name once EVERY member (incl. events/charges) is attached, so the namer sees the whole
    # cluster and a checkout-INCIDENT is never mislabeled "success".
    topic_kw = {}
    topic_texts = defaultdict(list)
    topic_centroid = {}
    struct_label = {}   # tnid → exact field-derived label for structured/event topics

    # structured-field + integration per signal — feeds the structured-topic field namer.
    sig_fields, sig_integ = {}, {}
    for r in arcade.query("SELECT signal_id, integration, stream, structured_fields FROM signal_clean"):
        sid = r["signal_id"]
        sig_integ[sid] = r.get("integration")
        sf = r.get("structured_fields")
        if isinstance(sf, str):
            try:
                sf = json.loads(sf)
            except Exception:
                sf = {}
        if isinstance(sf, dict):
            sf = dict(sf)
            sf["__stream__"] = r.get("stream") or ""
            sig_fields[sid] = sf

    # 1a) umbrella nodes (centroid = mean of member-leaf centroids). Keyword label is a
    # placeholder; the real name is assigned at the END from full member content.
    umb_node = {}
    umb_members = defaultdict(list)
    for c, u in umap_assign.items():
        umb_members[u].append(c)
    for u, leaves in umb_members.items():
        uc = np.mean([centroids[c] for c in leaves], axis=0); uc = uc / (np.linalg.norm(uc) + 1e-9)
        all_txt = [txt[i] for c in leaves for i in clusters[c]]
        kw = _keywords(all_txt, n=8)
        nid = _new_topic("umbrella", _label_from_keywords(kw), kw, uc, sum(len(clusters[c]) for c in leaves))
        umb_node[u] = nid
        topic_kw[nid] = kw
        topic_texts[nid] = list(all_txt)
        topic_centroid[nid] = uc

    # 1b) leaf topic nodes + cluster HAS_TOPIC + SUBTOPIC_OF. Keyword label is a
    # placeholder; the real (content-aware) name is assigned at the END.
    topic_node = {}
    leaf_order = []
    sig_topic = {}
    topic_members = Counter()

    def member_text(sid):
        """Best descriptive text for a member: the narrative normalized_text for a T/H
        signal, the enriched embed_text (event/charge summary) for a structured one."""
        t = (text.get(sid) or "").strip()
        return t if len(t.split()) >= 3 else (etext.get(sid) or t)

    for c in leaf_ids:
        members = clusters[c]
        kw = _keywords([txt[i] for i in members])
        tnid = _new_topic("topic", _label_from_keywords(kw), kw, centroids[c], len(members))
        topic_node[c] = tnid
        leaf_order.append(tnid)
        topic_kw[tnid] = kw
        topic_centroid[tnid] = centroids[c]
        if c in umap_assign:
            _edge(tnid, umb_node[umap_assign[c]], "SUBTOPIC_OF")
        for i in members:
            _edge(ids[i], tnid, "HAS_TOPIC", method="cluster")
            sig_topic[ids[i]] = tnid
            topic_members[tnid] += 1
            topic_texts[tnid].append(txt[i])
            stats["has_topic_cluster"] += 1
        stats["by_topic"].append({"size": len(members),
                                  "integrations": len(set(integ[i] for i in members)),
                                  "keywords": kw[:5]})

    Cmat = np.asarray([centroids[c] for c in leaf_ids], dtype="float32")  # (K, 768)

    def nearest(vec):
        if Cmat.shape[0] == 0:
            return None, -1.0
        sims = Cmat @ vec
        j = int(np.argmax(sims))
        return leaf_order[j], float(sims[j])

    # ── grounding maps (from MENTIONS) ────────────────────────────────────────
    # PERF + CORRECTNESS (2026-07-25): this used inV()/outV() (unindexable -> full edge scan with
    # a per-edge vertex deref) AND its `LIMIT 200000` was dead code — ArcadeDB's HTTP API capped
    # the result at 20,000 rows regardless, so with 24,706 MENTIONS edges this silently dropped
    # 19% of the entity votes that decide topic membership. Both are fixed: indexed scalar
    # endpoints, and arcade.query() no longer truncates (see brain/arcade.py::_post).
    ent_type = {}
    sig_entities = defaultdict(list)
    mentions = arcade.query(
        "SELECT from_node_id as sig, to_node_id as ent FROM kg_edges WHERE edge_type='MENTIONS'")
    for m in mentions:
        sig, ent = m.get("sig"), m.get("ent")
        if not ent:
            continue
        if sig:
            sig_entities[sig].append(ent)
    # entity_type once per DISTINCT entity, by UNIQUE node_id index (was re-read per edge)
    ent_ids = sorted({e for e in (m.get("ent") for m in mentions) if e})
    for off in range(0, len(ent_ids), 400):
        for row in arcade.query("SELECT node_id, entity_type FROM kg_nodes WHERE node_id IN :ids",
                                {"ids": ent_ids[off:off + 400]}):
            if row.get("node_id") and row.get("entity_type"):
                ent_type[row["node_id"]] = row["entity_type"]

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
        for _si, sid in enumerate(all_ids):
            _stop_check(_si)
            if sid in sig_topic:
                continue
            agg = Counter()
            for e in sig_entities.get(sid, []):
                agg.update(dist.get(e, {}))
            dom = _confident_topic(agg)
            if dom:
                _edge(sid, dom, "HAS_TOPIC", method="entity")
                sig_topic[sid] = dom; topic_members[dom] += 1
                topic_texts[dom].append(member_text(sid))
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
        for _si, sid in enumerate(all_ids):
            _stop_check(_si)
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
                topic_texts[tnid].append(member_text(sid))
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
                mtexts = [etext.get(struct_pool[i], "") for i in members]
                kw = _keywords(mtexts)
                v = SX[members].mean(axis=0); v = v / (np.linalg.norm(v) + 1e-9)
                tnid = _new_topic("topic", _label_from_keywords(kw), kw, v, len(members))
                topic_kw[tnid] = kw
                topic_texts[tnid].extend(mtexts)
                topic_centroid[tnid] = v
                # structured/event topic → its most accurate name is the dominant
                # event_type/status FIELD + integration ("Mixpanel · Checkout Failed Events",
                # "Stripe · Failed Charges"). Captured here, applied in the naming pass.
                struct_label[tnid] = _struct_topic_label([struct_pool[i] for i in members],
                                                         sig_fields, sig_integ)
                stats["struct_topics"] += 1
                for i in members:
                    sid = struct_pool[i]
                    _edge(sid, tnid, "HAS_TOPIC", method="cluster")
                    sig_topic[sid] = tnid; topic_members[tnid] += 1
                    stats["has_topic_cluster"] += 1

    # ── NAME every topic + umbrella, NOW that all members are attached (so the namer
    #    sees the FULL cluster — a checkout-incident is never mislabeled "success"). ──
    #    • structured/event topics → exact field-derived label (dominant event/status + tool)
    #    • text/umbrella topics → embedding-based ML namer (phrase closest to centroid, with
    #      a polarity guard so a problem cluster gets a problem name)
    #    • anything unnamed → c-TF-IDF keyword fallback. Then made globally unique.
    text_named = [{"tnid": tn, "centroid": topic_centroid[tn], "texts": topic_texts.get(tn, [])}
                  for tn in topic_kw if tn not in struct_label and tn in topic_centroid]
    ml_names = _embed_name_topics(text_named)            # one batched embed pass (fast)
    used_names = set()
    # name in a stable order (largest first) so collisions resolve deterministically
    order = sorted(topic_kw.keys(), key=lambda tn: -topic_members.get(tn, 0))
    for tn in order:
        raw = struct_label.get(tn) or ml_names.get(tn)   # field label > ML name > keyword
        final = _finalize_name(raw, topic_kw.get(tn, []), used_names)
        arcade.command("UPDATE kg_nodes SET label=:l WHERE node_id=:n", {"l": final, "n": tn})

    # ENTITY_TOPIC edges (entity → its own dominant topic) — per-entity hub guard, from
    # the FINAL distributions so the label reflects all grounded evidence.
    entity_with_topic = set()
    if config.TOPIC_ENTITY_PROPAGATE:
        for e, c in ent_distributions().items():
            dom = _confident_topic(c)
            if dom:
                _edge(e, dom, "ENTITY_TOPIC")
                entity_with_topic.add(e)
                stats["entity_topic_edges"] += 1

    # ── PHASE 3 · universal, non-assertive topic affinity ────────────────────
    # Strong membership above is deliberately selective. It is the truth layer.
    # This pass gives every remaining *embedded* signal/entity a labelled nearest
    # topic for R2 navigation, preserving the score/method so it can never be
    # mistaken for evidence or inflate topic membership. The next full run clears
    # and recomputes these links with the rebuilt topic centroids.
    affinity_signals = set()
    if config.TOPIC_AFFINITY and Cmat is not None and len(leaf_order):
        for i, sid in enumerate(all_ids):
            _stop_check(i)
            if sid in sig_topic:
                continue
            sims = Cmat @ allXn[i]
            for j in _top_affinity_indices(sims, config.TOPIC_AFFINITY_TOP_K):
                _edge(sid, leaf_order[j], "TOPIC_AFFINITY",
                      method="semantic_nearest", score=float(sims[j]))
                stats["topic_affinity_signal_edges"] += 1
            affinity_signals.add(sid)

        # Entity membership remains deliberately high-precision (`ENTITY_TOPIC`).
        # Every other embedded entity receives the same transparent navigation edge,
        # which lets the investigator enter a topic then discover its relevant
        # entity context without conflating a nearest embedding with a fact.
        for row in arcade.query("SELECT node_id, embedding FROM kg_nodes "
                                "WHERE node_type='entity' AND embedding IS NOT NULL"):
            eid = row.get("node_id")
            if not eid or eid in entity_with_topic:
                continue
            emb = row.get("embedding")
            if isinstance(emb, str):
                try:
                    emb = json.loads(emb)
                except Exception:
                    emb = None
            if not emb:
                continue
            vec = np.asarray(emb, dtype="float32")
            if vec.shape != (Cmat.shape[1],):
                continue
            vec = vec / (np.linalg.norm(vec) + 1e-9)
            sims = Cmat @ vec
            for j in _top_affinity_indices(sims, config.TOPIC_AFFINITY_TOP_K):
                _edge(eid, leaf_order[j], "TOPIC_AFFINITY",
                      method="entity_semantic_nearest", score=float(sims[j]))
                stats["topic_affinity_entity_edges"] += 1

    # ── finalize member_count = ACTUAL members (cluster + entity + geometry) ───
    for tnid, n in topic_members.items():
        _set_member_count(tnid, n)
    for u, leaves in umb_members.items():
        _set_member_count(umb_node[u], sum(topic_members.get(topic_node[c], 0) for c in leaves))

    # flush the batched edge/count writes, then release the module-level writer.
    if _BW is not None:
        _BW.flush()
        _BW = None

    stats["signals_total"] = len(all_ids)
    stats["signals_with_topic"] = len(sig_topic)
    stats["signals_with_affinity"] = len(affinity_signals)
    stats["signals_topic_navigable"] = len(sig_topic) + len(affinity_signals)
    stats["coverage_pct"] = round(100.0 * len(sig_topic) / max(1, len(all_ids)), 1)
    stats["affinity_coverage_pct"] = round(
        100.0 * (len(sig_topic) + len(affinity_signals)) / max(1, len(all_ids)), 1)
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
