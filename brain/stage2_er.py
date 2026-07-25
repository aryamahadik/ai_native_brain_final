"""Stage 2.ER · MATCHMAKER — resolve entity mentions to canonical KG nodes.

The cross-integration linchpin: collapses the same real-world thing seen in
different sources (stripe "Acme Corp" + zendesk "acme.com" → ONE node; v2.2.1v
across jira+github+stripe → ONE node) so facts land on shared entities and the
graph connects across integrations.

  READS : candidate_triples (status='verified' + status='entities_extracted')
          — every entity mention = a `mentions` row's object, plus the
            subject/object of verified relation triples.
          kg_nodes (existing entity nodes), entity_resolution_map (prior mappings)
  WRITES: kg_nodes (new entity nodes, node_type='entity', typed, canonical_key,
            aliases[], embedding, source_count, provenance)
          entity_resolution_map (mention_text+type → node_id, method, confidence)
          candidate_triples.subject_node_id / object_node_id (back-filled),
            status 'verified' → 'resolved'

CONSERVATIVE (config.ER_*): stopword/digit/length guards drop non-entities; only
ENTITY_NODE_TYPES resolve (PROPERTY_TYPES stay as raw facts); merge only on
exact/alias/high-cosine evidence; ambiguous → review_queue, never force-merge.
Deterministic within a run (mentions processed in stable order). Idempotent;
--reset clears ER output. Never mutates signal_clean / integration_raw.
"""
import argparse
import hashlib
import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone

import numpy as np

from . import arcade, config, vecio, entity_quality, er_matcher

ENTITY_NODE_TYPES = set(config.ENTITY_NODE_TYPES)
EMBED_TYPES = {t for t, s in config.ER_TYPE_STRATEGY.items() if s == "embed"}


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    # kg_nodes is a VERTEX type → must use DELETE VERTEX (DELETE FROM is doc-only).
    arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_type = 'entity'")
    arcade.command("DELETE FROM entity_resolution_map")
    # ArcadeDB forbids SET + REMOVE in one UPDATE → two statements.
    arcade.command("UPDATE candidate_triples SET status='verified' WHERE status='resolved'")
    arcade.command("UPDATE candidate_triples REMOVE subject_node_id, object_node_id WHERE status='verified'")
    try:
        arcade.command("DELETE FROM review_queue WHERE stage='2.ER'")
    except Exception:
        pass


# ── load existing canonical entities into in-memory indexes ───────────────────
def _load_entities():
    """Return (key_index {canonical/alias key: [node_id...]}, nodes {node_id: rec})."""
    key_index, nodes = {}, {}

    def add(key, nid):
        if key and nid not in key_index.setdefault(key, []):
            key_index[key].append(nid)

    for r in arcade.query(
        "SELECT node_id, entity_type, label, canonical_key, aliases, embedding, source_count "
        "FROM kg_nodes WHERE node_type='entity'"
    ):
        nid = r.get("node_id")
        if not nid:
            continue
        nodes[nid] = r
        if r.get("canonical_key"):
            canonical = r["canonical_key"]
            add(canonical, nid)
            # Context-split entities retain a distinct storage key but are still
            # candidates for the same base name on later runs.
            if "::sense::" in canonical:
                add(canonical.split("::sense::", 1)[0], nid)
        aliases = r.get("aliases") or []
        if isinstance(aliases, str):
            try:
                aliases = json.loads(aliases)
            except Exception:
                aliases = []
        for a in aliases:
            add(a, nid)
    return key_index, nodes


def _collect_mentions():
    """Every (entity_type, name, source_signal_id, triple_id, role) to resolve.
    role ∈ {object(mentions), subject, object(relation)} so we can back-fill ids.
    Only ENTITY_NODE_TYPES; PROPERTY_TYPES and the signal-subject are skipped."""
    out = []
    # mentions rows: subject=signal, object=entity
    for r in arcade.query(
        "SELECT triple_id, source_signal_id, object_text, object_type, evidence_span, lane "
        "FROM candidate_triples WHERE predicate='mentions' AND status='entities_extracted'"
    ):
        if r.get("object_type") in ENTITY_NODE_TYPES:
            out.append({"tid": r["triple_id"], "sid": r.get("source_signal_id"),
                        "name": r.get("object_text"), "type": r.get("object_type"), "role": "object",
                        "evidence": r.get("evidence_span"), "lane": r.get("lane")})
    # verified relation triples: subject + object may both be entities
    for r in arcade.query(
        "SELECT triple_id, source_signal_id, subject_text, subject_type, object_text, object_type, evidence_span, lane "
        "FROM candidate_triples WHERE status='verified'"
    ):
        if r.get("subject_type") in ENTITY_NODE_TYPES:
            out.append({"tid": r["triple_id"], "sid": r.get("source_signal_id"),
                        "name": r.get("subject_text"), "type": r.get("subject_type"), "role": "subject",
                        "evidence": r.get("evidence_span"), "lane": r.get("lane")})
        if r.get("object_type") in ENTITY_NODE_TYPES:
            out.append({"tid": r["triple_id"], "sid": r.get("source_signal_id"),
                        "name": r.get("object_text"), "type": r.get("object_type"), "role": "object",
                        "evidence": r.get("evidence_span"), "lane": r.get("lane")})
    return out


def _new_node(bw, entity_type, name, key, aliases, embedding):
    nid = str(uuid.uuid4())
    bw.add(
        "INSERT INTO kg_nodes SET node_id=:nid, node_type='entity', entity_type=:et, "
        "label=:lbl, canonical_key=:ck, aliases=:al, embedding=:emb, source_count=1, "
        "first_seen=:t, provenance='stage2_er'",
        {"nid": nid, "et": entity_type, "lbl": name, "ck": key,
         "al": json.dumps(sorted(aliases)), "emb": (vecio.encode(embedding) if embedding is not None and len(embedding) else None),
         "t": now_iso()},
    )
    return nid


def _bump(bw, nid, rec):
    # buffered in order AFTER the node's INSERT, so its WHERE finds the row (sqlscript runs
    # statements sequentially); a node's final source_count is the last bump's value.
    rec["source_count"] = int(rec.get("source_count") or 1) + 1
    bw.add("UPDATE kg_nodes SET source_count=:c WHERE node_id=:nid",
           {"c": rec["source_count"], "nid": nid})


def _map(bw, mention, etype, nid, method, conf, sid):
    bw.add(
        "INSERT INTO entity_resolution_map SET map_id=:mid, mention_text=:m, mention_type=:t, "
        "node_id=:nid, method=:meth, confidence=:c, source_signal_id=:sid, created_at=:ts",
        {"mid": str(uuid.uuid4()), "m": mention, "t": etype, "nid": nid,
         "meth": method, "c": conf, "sid": sid, "ts": now_iso()},
    )


def _backfill(bw, tid, role, nid):
    col = "subject_node_id" if role == "subject" else "object_node_id"
    bw.add(f"UPDATE candidate_triples SET {col}=:nid, status='resolved' WHERE triple_id=:tid",
           {"nid": nid, "tid": tid})


def _as_vector(value):
    """Dual-format vector decode (JSON or base64) — see brain/vecio."""
    return vecio.decode(value)


def _as_vector_legacy(value):
    try:
        raw = json.loads(value) if isinstance(value, str) else value
        vec = np.asarray(raw, dtype="float32")
        return vec if vec.size == config.EMBED_DIM else None
    except Exception:
        return None


def _signal_contexts(signal_ids):
    """Load the semantic context vector for each source signal in bounded reads."""
    out = {}
    ids = sorted({sid for sid in signal_ids if sid})
    for off in range(0, len(ids), 400):
        for row in arcade.query("SELECT signal_id, embedding FROM signal_clean WHERE signal_id IN :ids",
                                {"ids": ids[off:off + 400]}):
            vec = _as_vector(row.get("embedding"))
            if vec is not None and row.get("signal_id"):
                out[row["signal_id"]] = vec
    return out


class _VecIndex:
    """Per-entity-type vector index: ONE matmul instead of a Python dot-product loop.

    The ER embedding match used to be `for nid2, v2 in embed_index[etype]: np.dot(v, v2)` —
    a pure-Python loop over EVERY existing entity of that type, per mention. That is
    O(mentions x entities) with Python-level overhead on each pair; at 500k it is one of the
    dominant costs. Stacking the vectors once and doing `M @ v` pushes the whole comparison
    into BLAS. (Same fix already shipped in memory/facts.py, §0ax.)

    OUTPUT-IDENTICAL tie-breaking: the old loop used `if sim > best` (STRICT), so on a tie it
    kept the EARLIER entry; np.argmax also returns the FIRST maximum. And because `best`
    started at 0.0 and only moved on a strictly-greater value, a max of <= 0 left best_nid
    None — `best()` reproduces that exactly. Both ER thresholds (ER_EMBED_THRESHOLD=0.88,
    ER_REVIEW_LOW=0.80) are far above 0, so no branch can observe a difference either way.

    The stacked matrix is rebuilt lazily only after an append, so minting new entities
    mid-run stays correct without re-stacking on every lookup.
    """
    __slots__ = ("ids", "_vecs", "_mat")

    def __init__(self):
        self.ids = []
        self._vecs = []
        self._mat = None

    def __len__(self):
        return len(self.ids)

    def append(self, nid, vec):
        self.ids.append(nid)
        self._vecs.append(np.asarray(vec, dtype="float32"))
        self._mat = None            # invalidate; re-stacked on next best()

    def best(self, v):
        """(best_node_id, best_similarity), or (None, 0.0) when nothing scores above 0."""
        if not self.ids:
            return None, 0.0
        if self._mat is None or self._mat.shape[0] != len(self._vecs):
            self._mat = np.vstack(self._vecs)
        sims = self._mat @ np.asarray(v, dtype="float32")
        j = int(np.argmax(sims))
        s = float(sims[j])
        return (self.ids[j], s) if s > 0.0 else (None, 0.0)


def _entity_contexts(entity_ids):
    """Load existing MENTIONS contexts per entity for context-aware exact matching.

    PERF (2026-07-25) — this was the single most expensive query in the write path.
    It used to read `SELECT inV().node_id, outV().embedding FROM kg_edges WHERE
    edge_type='MENTIONS' AND inV().node_id IN :ids`. ArcadeDB cannot index a traversal
    function, so EVERY 400-id chunk was a full scan of kg_edges plus a vertex dereference
    per edge: MEASURED 5,556 ms per chunk against 79,650 edges = ~2.7 min per ER pass at
    13k rows, growing as (entities x edges).

    Now it is two INDEX lookups: the edge endpoints come from the materialized
    from_node_id/to_node_id columns, then the mentioning signals' vectors come from
    kg_nodes by its UNIQUE node_id index. Same rows, same vectors, same order per entity —
    only the access path changed (proven by tools/verify_er_contexts.py).
    """
    out = defaultdict(list)
    ids = sorted({nid for nid in entity_ids if nid})
    if not ids:
        return out

    # 1 · edge endpoints, via the indexed scalar columns (no traversal function)
    pairs = []
    for off in range(0, len(ids), 400):
        pairs += [(r.get("from_node_id"), r.get("to_node_id")) for r in arcade.query(
            "SELECT from_node_id, to_node_id FROM kg_edges "
            "WHERE edge_type='MENTIONS' AND to_node_id IN :ids",
            {"ids": ids[off:off + 400]})]

    # 2 · the mentioning signal nodes' embeddings, by UNIQUE-indexed node_id.
    #     Fetched once per distinct signal even when it mentions many entities.
    sig_ids = sorted({f for f, _t in pairs if f})
    vecs = {}
    for off in range(0, len(sig_ids), 400):
        for row in arcade.query("SELECT node_id, embedding FROM kg_nodes WHERE node_id IN :ids",
                                {"ids": sig_ids[off:off + 400]}):
            v = _as_vector(row.get("embedding"))
            if v is not None and row.get("node_id"):
                vecs[row["node_id"]] = v

    for f, t in pairs:
        v = vecs.get(f)
        if v is not None and t:
            out[t].append(v)
    return out


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    key_index, nodes = _load_entities()
    # Lane extractors legitimately emit status/datetime/money mentions.  Those
    # are signal-local properties, not canonical graph entities, so ER does not
    # collect them.  Mark them terminal before deciding whether the incremental
    # pipeline has more work; otherwise they remain `entities_extracted` forever
    # and every scrape worker pointlessly re-runs ER/Stage 3.
    non_node_ids = []
    for r in arcade.query(
        "SELECT triple_id, object_type FROM candidate_triples "
        "WHERE predicate='mentions' AND status='entities_extracted'"
    ):
        if r.get("object_type") not in ENTITY_NODE_TYPES and r.get("triple_id"):
            non_node_ids.append(r["triple_id"])
    if not dry_run:
        for off in range(0, len(non_node_ids), 400):
            arcade.command(
                "UPDATE candidate_triples SET status='dropped' WHERE triple_id IN :ids "
                "AND status='entities_extracted'",
                {"ids": non_node_ids[off:off + 400]},
            )
    mentions = _collect_mentions()
    # DETERMINISTIC MENTION ORDER (2026-07-25). The docstring has always claimed "mentions
    # processed in stable order", but there was no sort: `_collect_mentions` returns raw DB row
    # order from two un-ORDERed queries. Order MATTERS here — the first mention of a name mints
    # the canonical node and later ones merge INTO it, so a different order can produce a
    # different (still valid, but different) entity set run-to-run.
    # Sorted on content-derived, run-stable fields. `sid` is now itself deterministic
    # (stage1_semantic uses uuid5 over raw_id), so this ordering is reproducible across
    # rebuilds; triple_id is the last resort tiebreak and only separates otherwise-identical
    # mentions, where the choice cannot change the outcome.
    mentions.sort(key=lambda m: (str(m.get("sid") or ""), str(m.get("type") or ""),
                                 str(m.get("name") or ""), str(m.get("role") or ""),
                                 str(m.get("tid") or "")))
    if limit:
        mentions = mentions[:int(limit)]
    # Entity text is not enough to identify a real-world referent. Keep the source
    # signal embedding as a second, independent receipt for every non-identifier
    # merge (e.g. two different meanings of the same product/company word).
    signal_context = _signal_contexts(m.get("sid") for m in mentions)
    entity_context = _entity_contexts(nodes.keys())

    # Person first-name → full-name merge map (fixes "arya" / "Arya Mahadik" split).
    # Build full names (≥2 tokens) seen for persons; a bare single-token person name
    # is rewritten to the full name ONLY when EXACTLY ONE full name starts with that
    # token (unambiguous). If two people share a first name ("john smith"/"john doe"),
    # the token "john" stays its own node — conservative, no wrong merge.
    person_full = set()
    for m in mentions:
        if m["type"] == "person":
            nn = er_matcher.normalize(m["name"])
            if nn and len(nn.split()) >= 2:
                person_full.add(nn)
    first_to_full = {}
    for full in person_full:
        first = full.split()[0]
        if first in first_to_full:
            first_to_full[first] = None     # ambiguous → don't merge this first name
        else:
            first_to_full[first] = full
    person_first_map = {k: v for k, v in first_to_full.items() if v}

    # per-type embedding index for cosine matching (see _VecIndex — one matmul, not a Python loop).
    # Pre-seed with EXISTING entity embeddings so a later run can vector-match
    # against nodes minted in a previous run (not just this run's new ones).
    embed_index = defaultdict(_VecIndex)
    for nid, rec in nodes.items():
        et = rec.get("entity_type")
        if et in EMBED_TYPES and rec.get("embedding"):
            try:
                ev = rec["embedding"]
                ev = json.loads(ev) if isinstance(ev, str) else ev
                if ev:
                    embed_index[et].append(nid, np.asarray(ev, dtype="float32"))
            except Exception:
                pass

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "mentions": len(mentions),
             "dropped": 0, "non_node_dropped": len(non_node_ids),
             "exact_merged": 0, "embed_merged": 0, "new_nodes": 0,
             "context_merged": 0, "context_split": 0, "ambiguous": 0,
             "backfilled": 0, "by_type": defaultdict(int)}

    # resolve descriptive types with embeddings in one batch first (cheap + dedups names)
    embed_names = sorted({(m["type"], er_matcher.normalize(m["name"]))
                          for m in mentions
                          if m["type"] in EMBED_TYPES and not er_matcher.is_droppable(m["type"], m["name"])
                          and entity_quality.is_resolvable(m["type"], m["name"])})
    name_vec = {}
    if embed_names and not dry_run:
        from . import embedder as emb
        vecs = emb.embed([n for (_t, n) in embed_names])
        for (t, n), v in zip(embed_names, vecs):
            name_vec[(t, n)] = np.asarray(v, dtype="float32")

    bw = arcade.BatchWriter(tolerant=True) if not dry_run else None

    def index_add(key, nid):
        if key and nid not in key_index.setdefault(key, []):
            key_index[key].append(nid)

    def context_candidate(candidates, mention):
        """Pick an existing sense only when source contexts agree.

        Explicit source-subject anchors and stable identifiers are already grounded
        more strongly than text similarity, so they intentionally bypass this gate.
        """
        if not candidates:
            return None, 0.0, False
        anchored = mention.get("evidence") == "scrape_subject"
        if anchored or not entity_quality.requires_context(mention["type"], mention["name"]):
            return candidates[0], 1.0, False
        vec = signal_context.get(mention.get("sid"))
        if vec is None:
            return None, 0.0, True
        best_id, best = None, -1.0
        for nid in candidates:
            for prior in entity_context.get(nid, []):
                score = float(np.dot(vec, prior))
                if score > best:
                    best_id, best = nid, score
        if best_id is not None and best >= config.ER_CONTEXT_COSINE:
            return best_id, best, True
        return None, max(best, 0.0), True

    def add_context(nid, mention):
        vec = signal_context.get(mention.get("sid"))
        if vec is not None:
            entity_context[nid].append(vec)

    def mint(etype, name, base_key, aliases, vector, mention, split=False):
        storage_key = base_key
        stored_aliases = set(aliases)
        if split:
            digest = hashlib.sha1(
                f"{mention.get('sid', '')}|{mention.get('tid', '')}|{base_key}".encode("utf-8")
            ).hexdigest()[:12]
            storage_key = f"{base_key}::sense::{digest}"
            # Do not persist the ambiguous base name as an alias. It remains an
            # in-memory candidate bucket and is disambiguated by semantic context.
            stored_aliases = {storage_key}
            stats["context_split"] += 1
        nid = _new_node(bw, etype, name, storage_key, stored_aliases,
                        vector.tolist() if vector is not None else None)
        index_add(base_key, nid)
        index_add(storage_key, nid)
        for alias in stored_aliases:
            index_add(alias, nid)
        nodes[nid] = {"entity_type": etype, "source_count": 1}
        add_context(nid, mention)
        stats["new_nodes"] += 1
        return nid

    def resolve_one(m):
        etype, name = m["type"], m["name"]
        if (etype not in ENTITY_NODE_TYPES or er_matcher.is_droppable(etype, name)
                or not entity_quality.is_resolvable(etype, name)):
            stats["dropped"] += 1
            return "__dropped__", "dropped"
        # person first-name → full-name rewrite (unambiguous only), BEFORE keying,
        # so "arya" and "Arya Mahadik" resolve to the same canonical node.
        if etype == "person":
            nn = er_matcher.normalize(name)
            if len(nn.split()) == 1 and nn in person_first_map:
                name = person_first_map[nn]
        ck = er_matcher.canonical_key(etype, name)

        # 1) exact / alias candidates, then context-aware sense selection.
        hits = er_matcher.match_exact_candidates(etype, name, key_index)
        hit, _context_score, used_context = context_candidate(hits, {**m, "name": name, "type": etype})
        if hit:
            stats["exact_merged"] += 1
            if used_context:
                stats["context_merged"] += 1
            if hit in nodes:
                _bump(bw, hit, nodes[hit]) if not dry_run else None
            add_context(hit, m)
            return hit, "exact_context" if used_context else "exact"

        strat = er_matcher.strategy_for(etype)

        # 2) embedding match for descriptive types
        v = None
        if strat == "embed" and not dry_run:
            n = er_matcher.normalize(name)
            v = name_vec.get((etype, n))
            if v is not None and len(embed_index[etype]):
                best_nid, best = embed_index[etype].best(v)
                if best >= config.ER_EMBED_THRESHOLD:
                    context_hit, _score, used_context = context_candidate([best_nid], m)
                    if context_hit:
                        stats["embed_merged"] += 1
                        if used_context:
                            stats["context_merged"] += 1
                        if context_hit in nodes:
                            _bump(bw, context_hit, nodes[context_hit])
                        add_context(context_hit, m)
                        return context_hit, "embed_context" if used_context else "embed"
                if best >= config.ER_REVIEW_LOW:
                    stats["ambiguous"] += 1
                    _queue_review(m, best)
                    # still mint a node (don't lose the entity) but flag it
            # Mint a separate sense when an exact string existed but its source
            # context was incompatible; otherwise mint the normal canonical entity.
            nid = mint(etype, name, ck, er_matcher.alias_keys(etype, name) | {ck}, v, m, split=bool(hits))
            if v is not None:
                embed_index[etype].append(nid, v)
            return nid, "new_context_sense" if hits else "new"

        # 3) exact_id / exact_norm / alias with no hit → new node
        if dry_run:
            stats["new_nodes"] += 1
            index_add(ck, "dry")
            return "dry", "dry"
        aliases = (er_matcher.alias_keys(etype, name) | {ck}) if strat == "alias" else {ck}
        nid = mint(etype, name, ck, aliases, None, m, split=bool(hits))
        return nid, "new_context_sense" if hits else "new"

    def _queue_review(m, score):
        if dry_run:
            return
        try:
            arcade.command(
                "INSERT INTO review_queue SET review_id=:rid, stage='2.ER', triple_id=:tid, "
                "reason='ambiguous_entity', mention_text=:m, mention_type=:t, score=:s, created_at=:ts",
                {"rid": str(uuid.uuid4()), "tid": m["tid"], "m": m["name"], "t": m["type"],
                 "s": round(float(score), 4), "ts": now_iso()},
            )
        except Exception:
            pass

    for m in mentions:
        try:
            nid, method = resolve_one(m)
        except arcade.ArcadeError:
            stats["errors"] = stats.get("errors", 0) + 1
            continue
        if nid == "__dropped__":
            # A rejected stopword/junk mention is terminal. Leaving it at
            # `entities_extracted` made every later incremental pass treat it as
            # fresh work forever, which also polluted the incoming-bridge set.
            if not dry_run:
                bw.add("UPDATE candidate_triples SET status='dropped' WHERE triple_id=:tid "
                       "AND status='entities_extracted'", {"tid": m["tid"]})
            continue
        if nid and nid != "dry":
            stats["by_type"][m["type"]] += 1
            if not dry_run:
                try:
                    _map(bw, m["name"], m["type"], nid, method, 1.0, m.get("sid"))
                    _backfill(bw, m["tid"], m["role"], nid)
                    stats["backfilled"] += 1
                except arcade.ArcadeError:
                    stats["errors"] = stats.get("errors", 0) + 1

    if not dry_run:
        bw.flush()
        stats["errors"] = stats.get("errors", 0) + bw.errors
    stats["by_type"] = dict(stats["by_type"])
    stats["distinct_entity_nodes"] = arcade.count("SELECT count(*) as c FROM kg_nodes WHERE node_type='entity'") if not dry_run else None
    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 2.ER · entity-resolution matchmaker")
    ap.add_argument("--dry-run", action="store_true", help="resolve + count without writing")
    ap.add_argument("--reset", action="store_true", help="clear ER output first")
    ap.add_argument("--limit", type=int, default=None, help="cap mentions processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
