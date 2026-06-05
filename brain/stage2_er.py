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
import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone

from . import arcade, config, er_matcher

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
    """Return (key_index {canonical/alias key: node_id}, nodes {node_id: rec})."""
    key_index, nodes = {}, {}
    for r in arcade.query(
        "SELECT node_id, entity_type, label, canonical_key, aliases, embedding, source_count "
        "FROM kg_nodes WHERE node_type='entity'"
    ):
        nid = r.get("node_id")
        if not nid:
            continue
        nodes[nid] = r
        if r.get("canonical_key"):
            key_index[r["canonical_key"]] = nid
        aliases = r.get("aliases") or []
        if isinstance(aliases, str):
            try:
                aliases = json.loads(aliases)
            except Exception:
                aliases = []
        for a in aliases:
            key_index.setdefault(a, nid)
    return key_index, nodes


def _collect_mentions():
    """Every (entity_type, name, source_signal_id, triple_id, role) to resolve.
    role ∈ {object(mentions), subject, object(relation)} so we can back-fill ids.
    Only ENTITY_NODE_TYPES; PROPERTY_TYPES and the signal-subject are skipped."""
    out = []
    # mentions rows: subject=signal, object=entity
    for r in arcade.query(
        "SELECT triple_id, source_signal_id, object_text, object_type "
        "FROM candidate_triples WHERE predicate='mentions' AND status='entities_extracted'"
    ):
        if r.get("object_type") in ENTITY_NODE_TYPES:
            out.append({"tid": r["triple_id"], "sid": r.get("source_signal_id"),
                        "name": r.get("object_text"), "type": r.get("object_type"), "role": "object"})
    # verified relation triples: subject + object may both be entities
    for r in arcade.query(
        "SELECT triple_id, source_signal_id, subject_text, subject_type, object_text, object_type "
        "FROM candidate_triples WHERE status='verified'"
    ):
        if r.get("subject_type") in ENTITY_NODE_TYPES:
            out.append({"tid": r["triple_id"], "sid": r.get("source_signal_id"),
                        "name": r.get("subject_text"), "type": r.get("subject_type"), "role": "subject"})
        if r.get("object_type") in ENTITY_NODE_TYPES:
            out.append({"tid": r["triple_id"], "sid": r.get("source_signal_id"),
                        "name": r.get("object_text"), "type": r.get("object_type"), "role": "object"})
    return out


def _new_node(bw, entity_type, name, key, aliases, embedding):
    nid = str(uuid.uuid4())
    bw.add(
        "INSERT INTO kg_nodes SET node_id=:nid, node_type='entity', entity_type=:et, "
        "label=:lbl, canonical_key=:ck, aliases=:al, embedding=:emb, source_count=1, "
        "first_seen=:t, provenance='stage2_er'",
        {"nid": nid, "et": entity_type, "lbl": name, "ck": key,
         "al": json.dumps(sorted(aliases)), "emb": json.dumps(embedding) if embedding else None,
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


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    import numpy as np
    key_index, nodes = _load_entities()
    mentions = _collect_mentions()
    if limit:
        mentions = mentions[:int(limit)]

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

    # per-type embedding index: {type: [(node_id, vec)]} for cosine matching.
    # Pre-seed with EXISTING entity embeddings so a later run can vector-match
    # against nodes minted in a previous run (not just this run's new ones).
    embed_index = defaultdict(list)
    for nid, rec in nodes.items():
        et = rec.get("entity_type")
        if et in EMBED_TYPES and rec.get("embedding"):
            try:
                ev = rec["embedding"]
                ev = json.loads(ev) if isinstance(ev, str) else ev
                if ev:
                    embed_index[et].append((nid, np.asarray(ev, dtype="float32")))
            except Exception:
                pass

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "mentions": len(mentions),
             "dropped": 0, "exact_merged": 0, "embed_merged": 0, "new_nodes": 0,
             "ambiguous": 0, "backfilled": 0, "by_type": defaultdict(int)}

    # resolve descriptive types with embeddings in one batch first (cheap + dedups names)
    embed_names = sorted({(m["type"], er_matcher.normalize(m["name"]))
                          for m in mentions
                          if m["type"] in EMBED_TYPES and not er_matcher.is_droppable(m["type"], m["name"])})
    name_vec = {}
    if embed_names and not dry_run:
        from . import embedder as emb
        vecs = emb.embed([n for (_t, n) in embed_names])
        for (t, n), v in zip(embed_names, vecs):
            name_vec[(t, n)] = np.asarray(v, dtype="float32")

    bw = arcade.BatchWriter(tolerant=True) if not dry_run else None

    def resolve_one(m):
        etype, name = m["type"], m["name"]
        if etype not in ENTITY_NODE_TYPES or er_matcher.is_droppable(etype, name):
            stats["dropped"] += 1
            return None
        # person first-name → full-name rewrite (unambiguous only), BEFORE keying,
        # so "arya" and "Arya Mahadik" resolve to the same canonical node.
        if etype == "person":
            nn = er_matcher.normalize(name)
            if len(nn.split()) == 1 and nn in person_first_map:
                name = person_first_map[nn]
        ck = er_matcher.canonical_key(etype, name)

        # 1) exact / alias key match (all strategies try this first)
        hit = er_matcher.match_exact(etype, name, key_index)
        if hit:
            stats["exact_merged"] += 1
            if hit in nodes:
                _bump(bw, hit, nodes[hit]) if not dry_run else None
            return hit

        strat = er_matcher.strategy_for(etype)

        # 2) embedding match for descriptive types
        if strat == "embed" and not dry_run:
            n = er_matcher.normalize(name)
            v = name_vec.get((etype, n))
            if v is not None and embed_index[etype]:
                best_nid, best = None, 0.0
                for nid2, v2 in embed_index[etype]:
                    sim = float(np.dot(v, v2))
                    if sim > best:
                        best, best_nid = sim, nid2
                if best >= config.ER_EMBED_THRESHOLD:
                    stats["embed_merged"] += 1
                    if best_nid in nodes:
                        _bump(bw, best_nid, nodes[best_nid])
                    return best_nid
                if best >= config.ER_REVIEW_LOW:
                    stats["ambiguous"] += 1
                    _queue_review(m, best)
                    # still mint a node (don't lose the entity) but flag it
            # mint new + add to embed index
            nid = _new_node(bw, etype, name, ck, er_matcher.alias_keys(etype, name) | {ck}, v.tolist() if v is not None else None)
            key_index[ck] = nid
            nodes[nid] = {"entity_type": etype, "source_count": 1}
            if v is not None:
                embed_index[etype].append((nid, v))
            stats["new_nodes"] += 1
            return nid

        # 3) exact_id / exact_norm / alias with no hit → new node
        if dry_run:
            stats["new_nodes"] += 1
            key_index[ck] = "dry"
            return "dry"
        aliases = (er_matcher.alias_keys(etype, name) | {ck}) if strat == "alias" else {ck}
        nid = _new_node(bw, etype, name, ck, aliases, None)
        key_index[ck] = nid
        for a in aliases:
            key_index.setdefault(a, nid)
        nodes[nid] = {"entity_type": etype, "source_count": 1}
        stats["new_nodes"] += 1
        return nid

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
            nid = resolve_one(m)
        except arcade.ArcadeError as e:
            stats["errors"] = stats.get("errors", 0) + 1
            continue
        if nid and nid != "dry":
            stats["by_type"][m["type"]] += 1
            if not dry_run:
                try:
                    _map(bw, m["name"], m["type"], nid, er_matcher.strategy_for(m["type"]) or "exact", 1.0, m.get("sid"))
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
