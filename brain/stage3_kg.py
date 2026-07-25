"""Stage 3 · KG WRITE — turn resolved candidate_triples into the traversable graph.

The moment the brain becomes a graph. Reads the resolved/verified candidate_triples
+ the ER entity nodes + signal_clean, and writes:

  kg_nodes (node_type='signal')   one node per signal that has any extracted content
  kg_edges:
    MENTIONS         signal → entity     (mentions rows with object_node_id)
    REL_<predicate>  entity → entity     (relation triples with BOTH node ids)
    SHARED_ENTITY    signal ↔ signal     (emergent: 2+ signals mention same entity;
                                          capped by fan-out to avoid hub explosion)
  kg_node_facts                     signal-subject relations (has_status / has_amount
                                    / has_version / ...) become facts ON the signal
                                    node — a property of the signal, not a shared node
                                    — plus every verified entity→entity triple as a
                                    fact with full provenance.

GUARDS (from review of the data):
 - half-resolved triples (an entity-type side with NULL node_id) → the missing side
   is skipped; we never create an edge to a null node.
 - self-edges (subject_node_id == object_node_id) skipped.
 - duplicate edges (same from/to/predicate) skipped via an in-memory seen-set.
 - SHARED_ENTITY only for entities with fan-out ≤ KG_SHARED_ENTITY_MAX_FANOUT.

Edges are created with ArcadeDB `CREATE EDGE ... FROM (SELECT FROM kg_nodes WHERE
node_id=:f) TO (... node_id=:t)` (node_id is UNIQUE-indexed → fast). All writes are
parameterized. Idempotent: signal nodes UPSERT by node_id; edges/facts are cleared
on --reset. NEVER mutates signal_clean / integration_raw / atmos (live).
"""
import argparse
import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone

import numpy as np

from . import arcade, config, vecio, entity_quality

ENTITY_NODE_TYPES = set(config.ENTITY_NODE_TYPES)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def reset():
    arcade.command("DELETE FROM kg_edges")                       # edges first
    arcade.command("DELETE VERTEX FROM kg_nodes WHERE node_type='signal'")  # signal nodes only (keep entity nodes)
    arcade.command("DELETE FROM kg_node_facts")
    # revert written → resolved. (verified triples that flipped to written also come
    # back as resolved — harmless: §3 reprocesses 'resolved' OR 'verified' identically,
    # and edge type depends on node-id presence, not the status label.)
    arcade.command("UPDATE candidate_triples SET status='resolved' WHERE status='written'")


# ── signal nodes ──────────────────────────────────────────────────────────────
def _signal_rows():
    """signal_clean rows that have any extracted content (are referenced by a triple)."""
    return arcade.query(
        "SELECT signal_id, integration, stream, normalized_text, structured_fields, route, embedding "
        "FROM signal_clean WHERE t_entities_extracted = true OR s_fields_extracted = true"
    )


def _web_source(r):
    """Return the favicon/link provenance for a scraped signal, if any.

    `integration='web_scrape'` describes *how* the record arrived.  The source
    domain describes *where* the evidence came from and is what the graph should
    brand on the node (e.g. reddit.com, trustpilot.com), so we preserve both.
    """
    if r.get("integration") != "web_scrape":
        return None, None
    fields = r.get("structured_fields")
    if isinstance(fields, str):
        try:
            fields = json.loads(fields)
        except Exception:
            fields = None
    if not isinstance(fields, dict):
        return None, None
    domain = str(fields.get("source_domain") or "").strip().lower()
    url = str(fields.get("source_url") or "").strip()
    return (domain or None), (url or None)


def _evidence_role(integration):
    """Stable source metadata written with every signal node.

    The query-time contract performs the stricter record/schema check. This persisted
    role makes graph navigation and future retrieval explainable without treating an
    audit stream as product telemetry.
    """
    integ = str(integration or "").strip().lower()
    roles = (
        ("product_analytics", getattr(config, "READ_PRODUCT_ANALYTICS_INTEGRATIONS", ())),
        ("transactional", getattr(config, "READ_TRANSACTIONAL_INTEGRATIONS", ())),
        ("operational", getattr(config, "READ_OPERATIONAL_INTEGRATIONS", ())),
        ("engineering", getattr(config, "READ_ENGINEERING_INTEGRATIONS", ())),
        ("narrative", getattr(config, "READ_NARRATIVE_INTEGRATIONS", ())),
    )
    for role, values in roles:
        if integ in {str(v).strip().lower() for v in values}:
            return role
    return "unknown"


def _signal_upsert_stmt(r):
    label = (r.get("normalized_text") or r.get("stream") or "signal")[:config.KG_SIGNAL_LABEL_LEN]
    source_domain, source_url = _web_source(r)
    return (
        "UPDATE kg_nodes SET node_id=:nid, node_type='signal', label=:lbl, integration=:i, "
        "stream=:s, route=:rt, embedding=:emb, source_domain=:sd, source_url=:su, evidence_role=:er, "
        "provenance='stage3_kg', created_at=:t, updated_at=:t "
        "UPSERT WHERE node_id=:nid",
        {"nid": r["signal_id"], "lbl": label, "i": r.get("integration"), "s": r.get("stream"),
         "rt": r.get("route"), "emb": r.get("embedding"), "sd": source_domain,
         "su": source_url, "er": _evidence_role(r.get("integration")), "t": now_iso()})


# ── edges ─────────────────────────────────────────────────────────────────────
def _edge_stmt(from_id, to_id, edge_type, predicate, evidence, conf, sig_id, raw_id, tid):
    # from_node_id / to_node_id are MATERIALIZED copies of the edge endpoints (2026-07-25).
    # ArcadeDB cannot index a traversal function, so `WHERE inV().node_id IN :ids` is a FULL
    # edge scan with a per-edge vertex dereference — MEASURED at 5,556 ms for ONE 400-id chunk
    # against 79,650 edges, i.e. ~2.7 min for stage2_er._entity_contexts alone at 13k rows, and
    # quadratic (entities x edges) beyond that. Storing the endpoints as plain indexed STRING
    # columns turns every one of those reads into an index lookup.
    # The graph topology is unchanged — these are redundant scalars alongside the real edge,
    # written in the same statement, so they cannot drift.
    return (
        "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
        "TO (SELECT FROM kg_nodes WHERE node_id=:t) SET edge_id=:eid, edge_type=:et, "
        "predicate=:p, evidence_span=:ev, confidence=:c, source_signal_id=:sid, "
        "source_raw_id=:rid, triple_id=:tid, status='active', valid_from=:vf, "
        "from_node_id=:f, to_node_id=:t",
        {"f": from_id, "t": to_id, "eid": str(uuid.uuid4()), "et": edge_type, "p": predicate,
         "ev": (evidence or "")[:300], "c": conf, "sid": sig_id, "rid": raw_id, "tid": tid,
        "vf": now_iso()})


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


def _fact_stmt(node_id, predicate, value, value_type, sig_id, evidence, conf, check):
    return (
        "INSERT INTO kg_node_facts SET fact_id=:fid, node_id=:nid, predicate=:p, value=:v, "
        "value_type=:vt, source_signal_id=:sid, evidence_span=:ev, confidence=:c, "
        "check_passed=:chk, created_at=:t",
        {"fid": str(uuid.uuid4()), "nid": node_id, "p": predicate, "v": value, "vt": value_type,
         "sid": sig_id, "ev": (evidence or "")[:300], "c": conf, "chk": check, "t": now_iso()})


def _hub_pairs(sigs, sig_integ):
    """Cross-integration backbone for a HUB entity (too many mentions to fully connect): one
    representative signal per integration, interconnected, so EVERY tool that mentions the entity
    is linked to the rest — bounded (≤ #integrations choose 2) and cross-integration by
    construction. A few same-integration extras hang off the first rep so a dense single-tool
    cluster isn't an isolated singleton. The bulk still co-connects via the shared entity node."""
    rep, extra = {}, []
    for s in sigs:
        ig = sig_integ.get(s) or "?"
        if ig not in rep:
            rep[ig] = s
        else:
            extra.append(s)
    reps = sorted(rep.values())
    pairs = [(reps[i], reps[j]) for i in range(len(reps)) for j in range(i + 1, len(reps))]
    if reps:
        anchor = reps[0]
        pairs.extend((anchor, s) for s in extra[:config.KG_SHARED_ENTITY_MAX_FANOUT])
    return pairs


def _shared_pairs_already_written():
    """Undirected SHARED_ENTITY pairs already in the graph.

    Incremental jobs are deliberately restart-safe.  Persisted pair checking also
    prevents an incoming scrape batch from writing the same relationship again if
    a prior worker flushed its edges just before a process interruption.
    """
    out = set()
    try:
        # indexed scalar endpoints, not inV()/outV() (unindexable -> full edge scan)
        rows = arcade.query(
            "SELECT from_node_id as a, to_node_id as b FROM kg_edges "
            "WHERE edge_type='SHARED_ENTITY'"
        )
        for r in rows:
            a, b = r.get("a"), r.get("b")
            if a and b and a != b:
                out.add(tuple(sorted((a, b))))
    except Exception:
        pass
    return out


def _historical_mentions(entity_ids):
    """Existing signal neighbours grouped by canonical entity id.

    Stage 3 previously built SHARED_ENTITY pairs only from the candidate triples in
    the *current* incremental job.  A new scraped signal could therefore resolve
    to an old entity and still miss direct links to all historical signals that
    already mention that entity.  The MENTIONS edges are the durable graph index;
    consulting them here makes the relationship append-only and cross-run.
    """
    # PERF (2026-07-25): was a single query projecting outV().<prop>, i.e. a full kg_edges scan
    # with a vertex dereference per edge. Now split into (1) an INDEXED endpoint lookup on the
    # materialized from_node_id/to_node_id columns and (2) one kg_nodes fetch per DISTINCT signal
    # by its UNIQUE node_id index — which also de-duplicates the property reads (a signal
    # mentioning 12 entities used to have its embedding re-read 12 times).
    by_entity, integrations, vectors, source_urls = defaultdict(set), {}, {}, {}
    ids = sorted({x for x in entity_ids if x})
    pairs = []
    for off in range(0, len(ids), 400):
        try:
            pairs += [(r.get("sid"), r.get("entity_id")) for r in arcade.query(
                "SELECT from_node_id as sid, to_node_id as entity_id FROM kg_edges "
                "WHERE edge_type='MENTIONS' AND to_node_id IN :ids",
                {"ids": ids[off:off + 400]})]
        except Exception:
            continue

    sig_ids = sorted({s for s, _e in pairs if s})
    props = {}
    for off in range(0, len(sig_ids), 400):
        try:
            for row in arcade.query(
                    "SELECT node_id, integration, embedding, source_url FROM kg_nodes "
                    "WHERE node_id IN :ids", {"ids": sig_ids[off:off + 400]}):
                if row.get("node_id"):
                    props[row["node_id"]] = row
        except Exception:
            continue

    for sid, eid in pairs:
        if not (sid and eid):
            continue
        by_entity[eid].add(sid)
        row = props.get(sid)
        if row is None:
            continue
        integrations[sid] = row.get("integration")
        source_urls[sid] = row.get("source_url")
        vec = _as_vector(row.get("embedding"))
        if vec is not None:
            vectors[sid] = vec
    return by_entity, integrations, vectors, source_urls


def _canonical_entity_meta(entity_ids):
    """Canonical labels/types win over the wording of any one mention.

    Multiple surface forms ("soft", "soft feel", "softness") can resolve to one
    node. Linkability must be judged from that canonical node, not whichever phrase
    Arcade happened to return first, otherwise a generic entity can sneak back into
    SHARED_ENTITY through a more verbose alias.
    """
    out = {}
    ids = sorted({nid for nid in entity_ids if nid})
    for off in range(0, len(ids), 400):
        for row in arcade.query("SELECT node_id, entity_type, label FROM kg_nodes WHERE node_id IN :ids",
                                {"ids": ids[off:off + 400]}):
            if row.get("node_id"):
                out[row["node_id"]] = (row.get("entity_type"), row.get("label"))
    return out


def _bridge_targets(origin, candidates, integrations):
    """Choose bounded historical neighbours while preserving source diversity."""
    cands = sorted({s for s in candidates if s and s != origin})
    cap = int(config.KG_SHARED_ENTITY_MAX_FANOUT)
    if len(cands) <= cap:
        return cands
    # Hubs are useful, but joining a new record to 1,000 old records is not. Keep
    # one deterministic representative per integration first, then fill remaining
    # capacity deterministically. This retains cross-source reach without a starburst.
    reps, rest = {}, []
    for sid in cands:
        integ = integrations.get(sid) or "?"
        if integ not in reps:
            reps[integ] = sid
        else:
            rest.append(sid)
    return (sorted(reps.values()) + rest)[:cap]


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    stats = {"dry_run": dry_run, "reset": bool(do_reset),
             "signal_nodes": 0, "mentions_edges": 0, "entity_edges": 0,
             "shared_entity_edges": 0, "signal_facts": 0, "entity_facts": 0,
             "existing_signal_bridges": 0, "existing_bridge_entities": 0,
             "skipped_half": 0, "skipped_self": 0, "skipped_dup": 0,
             "shared_entity_suppressed": 0, "shared_entity_context_suppressed": 0}
    bw = None if dry_run else arcade.BatchWriter()

    # 1) signal nodes (only signals that produced content)
    sig_rows = _signal_rows()
    if limit:
        sig_rows = sig_rows[:int(limit)]
    valid_signals = set()
    sig_integ = {}
    signal_vectors = {}
    signal_source_urls = {}
    for r in sig_rows:
        valid_signals.add(r["signal_id"])
        sig_integ[r["signal_id"]] = r.get("integration")
        vec = _as_vector(r.get("embedding"))
        if vec is not None:
            signal_vectors[r["signal_id"]] = vec
        _, source_url = _web_source(r)
        if source_url:
            signal_source_urls[r["signal_id"]] = source_url
        stats["signal_nodes"] += 1
        if not dry_run:
            bw.add(*_signal_upsert_stmt(r))
    if not dry_run:
        bw.flush()    # flush signal nodes so the edge sub-SELECTs below resolve them

    # 2) pull resolved/verified triples once
    triples = arcade.query(
        "SELECT triple_id, source_signal_id, source_raw_id, lane, subject_text, subject_type, "
        "subject_node_id, predicate, object_text, object_type, object_node_id, evidence_span, "
        "nli_score, confidence, check_passed, status FROM candidate_triples "
        "WHERE status='resolved' OR status='verified'"
    )

    edge_seen = set()        # (from,to,predicate) dedup
    ent_mentions = defaultdict(set)   # entity_node_id -> set(signal_id) for SHARED_ENTITY
    entity_meta = {}          # entity_node_id -> (type, label) for bridge-quality decisions
    # Only `resolved` triples were completed by the CURRENT ER pass.  `verified`
    # triples from earlier passes are read so property-only facts can still be
    # written, but they are historical evidence — treating them as fresh removes
    # their signals from the new→old bridge candidate set.
    fresh_signal_ids = set()
    processed_triple_ids = set()
    shared_pairs = _shared_pairs_already_written()

    def edge_once(f, t, etype, pred, ev, conf, sid, rid, tid):
        if not f or not t:
            return False
        if f == t:
            stats["skipped_self"] += 1
            return False
        key = (f, t, pred)
        if key in edge_seen:
            stats["skipped_dup"] += 1
            return False
        edge_seen.add(key)
        if not dry_run:
            bw.add(*_edge_stmt(f, t, etype, pred, ev, conf, sid, rid, tid))
        return True

    for tr in triples:
        sid = tr.get("source_signal_id")
        rid = tr.get("source_raw_id")
        tid = tr.get("triple_id")
        # sanitize predicate: trim + collapse internal whitespace so edge_type is
        # always clean (guards against stray newlines/spaces → REL_has_status_ junk)
        pred = " ".join((tr.get("predicate") or "").split()).replace(" ", "_") or "relates_to"
        conf = tr.get("confidence")
        ev = tr.get("evidence_span")
        # only operate on signals that became nodes
        if sid not in valid_signals:
            continue
        if tid:
            processed_triple_ids.add(tid)
        if tr.get("status") == "resolved":
            fresh_signal_ids.add(sid)

        # ── MENTIONS: signal → entity ──
        if pred == "mentions":
            onid = tr.get("object_node_id")
            if not onid:                       # entity was dropped (stopword/junk) → skip
                stats["skipped_half"] += 1
                continue
            if edge_once(sid, onid, "MENTIONS", "mentions", ev, conf, sid, rid, tid):
                stats["mentions_edges"] += 1
                entity_meta.setdefault(onid, (tr.get("object_type"), tr.get("object_text")))
                if entity_quality.is_linkable_across_signals(tr.get("object_type"), tr.get("object_text")):
                    ent_mentions[onid].add(sid)
                else:
                    stats["shared_entity_suppressed"] += 1
            continue

        # ── relation triples ──
        snid = tr.get("subject_node_id")
        onid = tr.get("object_node_id")
        stype = tr.get("subject_type")
        otype = tr.get("object_type")

        if stype == "signal":
            # signal-subject relation = a FACT on the signal node (has_status/has_amount/…)
            # + if the object resolved to an entity, also a typed signal→entity edge.
            if not dry_run:
                bw.add(*_fact_stmt(sid, pred, tr.get("object_text"), otype, sid, ev,
                                   conf, tr.get("check_passed") or "field_grounded"))
            stats["signal_facts"] += 1
            if onid:
                if edge_once(sid, onid, "REL_" + pred, pred, ev, conf, sid, rid, tid):
                    stats["entity_edges"] += 1
                    entity_meta.setdefault(onid, (otype, tr.get("object_text")))
                    if entity_quality.is_linkable_across_signals(otype, tr.get("object_text")):
                        ent_mentions[onid].add(sid)
                    else:
                        stats["shared_entity_suppressed"] += 1
            continue

        # entity-subject relation → entity→entity edge (needs BOTH node ids)
        if snid and onid:
            if edge_once(snid, onid, "REL_" + pred, pred, ev, conf, sid, rid, tid):
                stats["entity_edges"] += 1
            # fact is recorded independent of edge-dedup (provenance must not be lost
            # when a parallel triple already made the edge)
            if not dry_run:
                bw.add(*_fact_stmt(snid, pred, tr.get("object_text"), otype, sid, ev, conf,
                                   tr.get("check_passed") or "nli_entailment"))
            stats["entity_facts"] += 1
        else:
            stats["skipped_half"] += 1   # one entity side unresolved → no dangling edge

    # Canonical entity metadata can differ from the raw mention wording ("soft feel"
    # resolves to the generic feature "softness"). Always apply the graph-bridge
    # policy to the canonical node before forming pairs.
    entity_meta.update(_canonical_entity_meta(ent_mentions.keys()))
    for ent_id in list(ent_mentions):
        etype, label = entity_meta.get(ent_id, (None, None))
        if not entity_quality.is_linkable_across_signals(etype, label):
            stats["shared_entity_suppressed"] += len(ent_mentions[ent_id])
            del ent_mentions[ent_id]

    # 3) SHARED_ENTITY: signals co-mentioning the same *discriminative* entity. Generic
    # category words still have grounded MENTIONS receipts, but never create a dense and
    # misleading all-to-all bridge between unrelated signals.
    #    (capped). A HUB entity (mentioned by many signals — exactly the common cross-integration
    #    themes, e.g. a checkout/promo bug) is NO LONGER skipped: skipping dropped precisely the
    #    cross-tool links the graph needs most. Instead we connect ONE representative signal per
    #    integration to every other (the cross-integration backbone), bounded by definition; the
    #    remaining same-entity signals still co-connect through the shared entity node (MENTIONS).
    cap = config.KG_SHARED_ENTITY_MAX_PER_ENTITY

    def context_ok(a, b, ent_id):
        etype, label = entity_meta.get(ent_id, (None, None))
        if not entity_quality.requires_context(etype, label):
            return True
        av, bv = signal_vectors.get(a), signal_vectors.get(b)
        if av is None or bv is None:
            return False
        return float(np.dot(av, bv)) >= config.KG_SHARED_ENTITY_CONTEXT_COSINE

    def shared_once(a, b, ent_id):
        if not a or not b or a == b:
            return False
        # Multiple extracted items on one web page are evidence from the same
        # document, not an independently corroborating signal relationship.
        # MENTIONS preserve the receipts without drawing a tight self-cluster.
        if (sig_integ.get(a) == "web_scrape" and sig_integ.get(b) == "web_scrape"
                and signal_source_urls.get(a)
                and signal_source_urls.get(a) == signal_source_urls.get(b)):
            stats["shared_entity_same_source_suppressed"] = (
                stats.get("shared_entity_same_source_suppressed", 0) + 1)
            return False
        pair = tuple(sorted((a, b)))
        if pair in shared_pairs:
            return False
        if not context_ok(a, b, ent_id):
            stats["shared_entity_context_suppressed"] += 1
            return False
        shared_pairs.add(pair)
        if not dry_run:
            bw.add(*_edge_stmt(a, b, "SHARED_ENTITY", "shared_entity", ent_id, 1.0, None, None, None))
        stats["shared_entity_edges"] += 1
        return True

    for ent_id, sigs in ent_mentions.items():
        sl = sorted(sigs)
        if len(sl) < 2:
            continue
        if len(sl) <= config.KG_SHARED_ENTITY_MAX_FANOUT:
            pairs = [(sl[i], sl[j]) for i in range(len(sl)) for j in range(i + 1, len(sl))]
        else:
            pairs = _hub_pairs(sl, sig_integ)
            stats["hub_entities"] = stats.get("hub_entities", 0) + 1
        made = 0
        for a, b in pairs:
            if made >= cap:
                break
            if shared_once(a, b, ent_id):
                made += 1

    # 4) INCREMENTAL HISTORY BRIDGE: direct new↔old SHARED_ENTITY edges. The
    # regular loop above only sees candidate triples resolved *this* run, so without
    # this lookup a new web review can touch the canonical "Jiffy" entity but remain
    # visually/rank-wise disconnected from existing Jiffy support, product and event
    # signals. MENTIONS still provides the graph path; these bounded direct edges make
    # the cross-run relationship explicit and immediately traversable.
    if ent_mentions and fresh_signal_ids:
        historical, historical_integ, historical_vectors, historical_source_urls = _historical_mentions(ent_mentions.keys())
        signal_vectors.update(historical_vectors)
        sig_integ.update(historical_integ)
        signal_source_urls.update({sid: url for sid, url in historical_source_urls.items() if url})
        for ent_id, fresh in ent_mentions.items():
            old = historical.get(ent_id, set()) - fresh_signal_ids
            if not old:
                continue
            made_here = 0
            for sid in sorted(fresh & fresh_signal_ids):
                for old_sid in _bridge_targets(sid, old, historical_integ):
                    if made_here >= cap:
                        break
                    if shared_once(sid, old_sid, ent_id):
                        stats["existing_signal_bridges"] += 1
                        made_here += 1
                if made_here >= cap:
                    break
            if made_here:
                stats["existing_bridge_entities"] += 1

    if not dry_run:
        bw.flush()
        # A verified triple has now been materialized just like a resolved one.
        # Leaving it `verified` makes every later incremental pass mistake its
        # old source signal for an incoming record, which blocks the history
        # bridge. Scope the transition to triples we actually handled.
        for off in range(0, len(processed_triple_ids), 400):
            arcade.command(
                "UPDATE candidate_triples SET status='written' WHERE triple_id IN :ids "
                "AND (status='resolved' OR status='verified')",
                {"ids": sorted(processed_triple_ids)[off:off + 400]},
            )
        stats["kg_nodes_total"] = arcade.count("SELECT count(*) as c FROM kg_nodes")
        stats["kg_edges_total"] = arcade.count("SELECT count(*) as c FROM kg_edges")
        stats["kg_facts_total"] = arcade.count("SELECT count(*) as c FROM kg_node_facts")
    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 3 · KG write (nodes + edges + facts)")
    ap.add_argument("--dry-run", action="store_true", help="compute without writing")
    ap.add_argument("--reset", action="store_true", help="clear KG write output first")
    ap.add_argument("--limit", type=int, default=None, help="cap signals processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
