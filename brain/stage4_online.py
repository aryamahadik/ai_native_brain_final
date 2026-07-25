"""§4-online · ONLINE topic assignment — join NEW signals to EXISTING topics (no re-cluster).

The batch topic stage (stage4_topics) is whole-corpus HDBSCAN: it BIRTHS topics + names them and
must run periodically (the manual full rebuild). This module is its streaming complement — the
"online join" half of the DenStream shape the spec (§6) prescribes: each new signal first tries to
join an EXISTING topic through entity evidence or high-confidence geometry and writes ONE HAS_TOPIC
edge. If neither is justified, it receives ONE score-carrying TOPIC_AFFINITY link instead: universal
topic navigation without falsely claiming membership. It NEVER resets, NEVER births a topic, NEVER
re-clusters — so a streamed signal is navigable immediately, while genuinely-novel themes wait for
the next batch re-cluster to form a new topic (exactly the spec's "online join + periodic batch").

Idempotent: signals/entities that already have either verified membership or an affinity edge are
skipped; a re-run is a no-op. No-op entirely when no topics exist yet (a fresh workspace before its
first batch topic pass). Reuses stage4_topics' _edge / floor knobs. Targets BRAIN_DB (the workspace
KG). Additive — flag TOPIC_ONLINE (default ON).
"""
import argparse
import json
from collections import Counter, defaultdict

from . import arcade, config
from .stage4_topics import _confident_topic, _edge, _set_member_count, _top_affinity_indices


def _load_topic_centroids():
    import numpy as np
    tids, vecs = [], []
    for t in arcade.query("SELECT node_id, embedding FROM kg_nodes "
                          "WHERE node_type='topic' AND embedding IS NOT NULL ORDER BY node_id ASC"):
        emb = t.get("embedding")
        if isinstance(emb, str):
            try:
                emb = json.loads(emb)
            except Exception:
                emb = None
        if not emb:
            continue
        tids.append(t["node_id"])
        vecs.append(emb)
    if not tids:
        return tids, None
    C = np.asarray(vecs, dtype="float32")
    C = C / (np.linalg.norm(C, axis=1, keepdims=True) + 1e-9)
    return tids, C


def _topiced_signal_ids():
    """Signal node ids that already carry a HAS_TOPIC edge (indexed scalar endpoints)."""
    out = set()
    try:
        for r in arcade.query("SELECT from_node_id AS sid FROM kg_edges WHERE edge_type='HAS_TOPIC'"):
            if r.get("sid"):
                out.add(r["sid"])
    except Exception:
        pass
    return out


def _edge_source_ids(edge_type, node_type=None):
    """Source node ids with a particular topic-layer edge, optionally by node type."""
    out = set()
    try:
        rows = arcade.query(
            "SELECT from_node_id AS sid FROM kg_edges WHERE edge_type=:et", {"et": edge_type})
        ids = sorted({r["sid"] for r in rows if r.get("sid")})
        if not node_type:
            return set(ids)
        # node_type lives on the vertex; resolve it by the UNIQUE node_id index instead of
        # dereferencing outV() per edge.
        for off in range(0, len(ids), 400):
            for r in arcade.query(
                    "SELECT node_id FROM kg_nodes WHERE node_id IN :ids AND node_type=:nt",
                    {"ids": ids[off:off + 400], "nt": node_type}):
                if r.get("node_id"):
                    out.add(r["node_id"])
    except Exception:
        pass
    return out


def _member_count(tid):
    try:
        r = arcade.query("SELECT count(*) AS c FROM kg_edges WHERE edge_type='HAS_TOPIC' "
                         "AND to_node_id = :t", {"t": tid})
        return (r[0].get("c") if r else 0) or 0
    except Exception:
        return None


def _entity_topic_votes(signal_ids, topic_ids):
    """Grounded existing-topic evidence for only the incoming orphan signals.

    A full topic build derives `ENTITY_TOPIC` only for entities whose historical
    topic votes have a clear winner (the hub guard). The old streaming pass ignored
    that hard-won evidence and tried geometry alone, which left a new scrape record
    untopiced even after it resolved to an existing company/product/bug. Reusing the
    entity→topic receipt is stronger than a cosine guess and is bounded to this batch.
    """
    by_signal, entity_ids = defaultdict(set), set()
    ids = sorted({sid for sid in signal_ids if sid})
    for off in range(0, len(ids), 400):
        try:
            rows = arcade.query(
                "SELECT from_node_id as sid, to_node_id as entity_id FROM kg_edges "
                "WHERE edge_type='MENTIONS' AND from_node_id IN :ids",
                {"ids": ids[off:off + 400]},
            )
        except Exception:
            continue
        for r in rows:
            sid, eid = r.get("sid"), r.get("entity_id")
            if sid and eid:
                by_signal[sid].add(eid)
                entity_ids.add(eid)

    entity_topics = defaultdict(set)
    entities = sorted(entity_ids)
    for off in range(0, len(entities), 400):
        try:
            rows = arcade.query(
                "SELECT from_node_id as entity_id, to_node_id as topic_id FROM kg_edges "
                "WHERE edge_type='ENTITY_TOPIC' AND from_node_id IN :ids",
                {"ids": entities[off:off + 400]},
            )
        except Exception:
            continue
        for r in rows:
            eid, tid = r.get("entity_id"), r.get("topic_id")
            if eid and tid in topic_ids:
                entity_topics[eid].add(tid)

    votes = {}
    for sid, ents in by_signal.items():
        counter = Counter()
        for eid in ents:
            # one entity contributes one vote per topic, regardless of how many old
            # signals established that entity→topic receipt
            for tid in entity_topics.get(eid, ()):
                counter[tid] += 1
        votes[sid] = counter
    return votes


def run(dry_run=False, limit=None):
    if not config.TOPIC_ONLINE:
        return {"skipped": "TOPIC_ONLINE off"}
    import numpy as np

    tids, Cmat = _load_topic_centroids()
    if not tids:
        return {"skipped": "no_topics", "assigned": 0}   # fresh workspace → batch stage births topics first

    topiced = _topiced_signal_ids()
    affinity_linked = _edge_source_ids("TOPIC_AFFINITY", "signal")
    sigs = arcade.query(
        "SELECT node_id, embedding, label FROM kg_nodes "
        "WHERE node_type='signal' AND embedding IS NOT NULL")
    new_sigs = [s for s in sigs if s["node_id"] not in topiced and s["node_id"] not in affinity_linked]
    if limit:
        new_sigs = new_sigs[:int(limit)]

    floor = config.TOPIC_NOISE_RESCUE_COSINE      # same floor the batch geometry pass uses for text
    stats = {"dry_run": dry_run, "topics": len(tids), "untopiced_signals": len(new_sigs),
             "assigned": 0, "entity_assigned": 0, "entity_ambiguous": 0,
             "below_floor": 0, "too_short": 0, "affinity_assigned": 0,
             "entity_affinity_assigned": 0}
    member_delta = defaultdict(int)
    bw = arcade.BatchWriter() if not dry_run else None

    # First use existing entity→topic receipts (the full pipeline's strongest
    # population mechanism). A new signal sharing e.g. the canonical `jiffy`,
    # `print quality`, or `checkout` entity enters the same known topic immediately.
    topic_ids = set(tids)
    entity_votes = _entity_topic_votes([s.get("node_id") for s in new_sigs], topic_ids)
    entity_assigned = set()
    geometry_assigned = set()
    for s in new_sigs:
        sid = s.get("node_id")
        votes = entity_votes.get(sid, Counter())
        if not votes:
            continue
        tid = _confident_topic(votes)
        if not tid:
            stats["entity_ambiguous"] += 1
            continue
        total = sum(votes.values()) or 1
        score = votes[tid] / total
        stats["assigned"] += 1
        stats["entity_assigned"] += 1
        member_delta[tid] += 1
        entity_assigned.add(sid)
        if not dry_run:
            _edge(sid, tid, "HAS_TOPIC", method="entity_online", score=score)

    for s in new_sigs:
        if s.get("node_id") in entity_assigned:
            continue
        # content gate: mirror the batch geometry gate (≥3 words, ≥12 chars of real text; the signal
        # node's label is normalized_text[:120], a faithful proxy)
        label = (s.get("label") or "").strip()
        if len(label.split()) < 3 or len(label) < 12:
            stats["too_short"] += 1
            continue
        emb = s.get("embedding")
        if isinstance(emb, str):
            try:
                emb = json.loads(emb)
            except Exception:
                emb = None
        if not emb:
            continue
        v = np.asarray(emb, dtype="float32")
        v = v / (np.linalg.norm(v) + 1e-9)
        sims = Cmat @ v
        j = int(np.argmax(sims))
        best = float(sims[j])
        if best < floor:
            stats["below_floor"] += 1
            continue
        stats["assigned"] += 1
        member_delta[tids[j]] += 1
        geometry_assigned.add(s["node_id"])
        if not dry_run:
            _edge(s["node_id"], tids[j], "HAS_TOPIC", method="geometry_online", score=best)

    # A low-confidence/no-content record must NOT be promoted to verified topic
    # membership simply to make coverage look complete. It still gets a nearest-topic
    # navigation receipt, which gives R2 a route through the graph while preserving
    # its cosine and non-membership semantics for UI/audit/read-time thresholds.
    if config.TOPIC_AFFINITY:
        strong = entity_assigned | geometry_assigned
        for s in new_sigs:
            sid = s.get("node_id")
            if not sid or sid in strong:
                continue
            emb = s.get("embedding")
            if isinstance(emb, str):
                try:
                    emb = json.loads(emb)
                except Exception:
                    emb = None
            if not emb:
                continue
            v = np.asarray(emb, dtype="float32")
            if v.shape != (Cmat.shape[1],):
                continue
            v = v / (np.linalg.norm(v) + 1e-9)
            sims = Cmat @ v
            for j in _top_affinity_indices(sims, config.TOPIC_AFFINITY_TOP_K):
                if not dry_run:
                    _edge(sid, tids[j], "TOPIC_AFFINITY", method="semantic_nearest_online",
                          score=float(sims[j]))
                stats["affinity_assigned"] += 1

        # Entity resolution may add a canonical entity even when no verified dominant
        # entity→topic vote exists yet. Bind it to its nearest topic as navigation
        # context now; the periodic batch may later promote it to ENTITY_TOPIC only
        # when its historical evidence is concentrated enough.
        entity_topic = _edge_source_ids("ENTITY_TOPIC", "entity")
        entity_affinity = _edge_source_ids("TOPIC_AFFINITY", "entity")
        rows = arcade.query("SELECT node_id, embedding FROM kg_nodes "
                            "WHERE node_type='entity' AND embedding IS NOT NULL")
        for row in rows:
            eid = row.get("node_id")
            if not eid or eid in entity_topic or eid in entity_affinity:
                continue
            emb = row.get("embedding")
            if isinstance(emb, str):
                try:
                    emb = json.loads(emb)
                except Exception:
                    emb = None
            if not emb:
                continue
            v = np.asarray(emb, dtype="float32")
            if v.shape != (Cmat.shape[1],):
                continue
            v = v / (np.linalg.norm(v) + 1e-9)
            sims = Cmat @ v
            for j in _top_affinity_indices(sims, config.TOPIC_AFFINITY_TOP_K):
                if not dry_run:
                    _edge(eid, tids[j], "TOPIC_AFFINITY", method="entity_semantic_nearest_online",
                          score=float(sims[j]))
                stats["entity_affinity_assigned"] += 1

    # refresh member_count for touched topics (recompute from the actual edge set — accurate + idempotent)
    if not dry_run:
        for tid in member_delta:
            n = _member_count(tid)
            if n is not None:
                _set_member_count(tid, n)
    return stats


def main():
    ap = argparse.ArgumentParser(description="§4-online · join new signals to existing topics")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
