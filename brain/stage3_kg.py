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

from . import arcade, config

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
        "SELECT signal_id, integration, stream, normalized_text, route, embedding "
        "FROM signal_clean WHERE t_entities_extracted = true OR s_fields_extracted = true"
    )


def _signal_upsert_stmt(r):
    label = (r.get("normalized_text") or r.get("stream") or "signal")[:config.KG_SIGNAL_LABEL_LEN]
    return (
        "UPDATE kg_nodes SET node_id=:nid, node_type='signal', label=:lbl, integration=:i, "
        "stream=:s, route=:rt, embedding=:emb, provenance='stage3_kg', created_at=:t, updated_at=:t "
        "UPSERT WHERE node_id=:nid",
        {"nid": r["signal_id"], "lbl": label, "i": r.get("integration"), "s": r.get("stream"),
         "rt": r.get("route"), "emb": r.get("embedding"), "t": now_iso()})


# ── edges ─────────────────────────────────────────────────────────────────────
def _edge_stmt(from_id, to_id, edge_type, predicate, evidence, conf, sig_id, raw_id, tid):
    return (
        "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
        "TO (SELECT FROM kg_nodes WHERE node_id=:t) SET edge_id=:eid, edge_type=:et, "
        "predicate=:p, evidence_span=:ev, confidence=:c, source_signal_id=:sid, "
        "source_raw_id=:rid, triple_id=:tid, status='active', valid_from=:vf",
        {"f": from_id, "t": to_id, "eid": str(uuid.uuid4()), "et": edge_type, "p": predicate,
         "ev": (evidence or "")[:300], "c": conf, "sid": sig_id, "rid": raw_id, "tid": tid,
         "vf": now_iso()})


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


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    stats = {"dry_run": dry_run, "reset": bool(do_reset),
             "signal_nodes": 0, "mentions_edges": 0, "entity_edges": 0,
             "shared_entity_edges": 0, "signal_facts": 0, "entity_facts": 0,
             "skipped_half": 0, "skipped_self": 0, "skipped_dup": 0}
    bw = None if dry_run else arcade.BatchWriter()

    # 1) signal nodes (only signals that produced content)
    sig_rows = _signal_rows()
    if limit:
        sig_rows = sig_rows[:int(limit)]
    valid_signals = set()
    sig_integ = {}
    for r in sig_rows:
        valid_signals.add(r["signal_id"])
        sig_integ[r["signal_id"]] = r.get("integration")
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

        # ── MENTIONS: signal → entity ──
        if pred == "mentions":
            onid = tr.get("object_node_id")
            if not onid:                       # entity was dropped (stopword/junk) → skip
                stats["skipped_half"] += 1
                continue
            if edge_once(sid, onid, "MENTIONS", "mentions", ev, conf, sid, rid, tid):
                stats["mentions_edges"] += 1
                ent_mentions[onid].add(sid)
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
                    ent_mentions[onid].add(sid)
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

    # 3) SHARED_ENTITY: signals co-mentioning the same entity. A SMALL entity → full pairwise
    #    (capped). A HUB entity (mentioned by many signals — exactly the common cross-integration
    #    themes, e.g. a checkout/promo bug) is NO LONGER skipped: skipping dropped precisely the
    #    cross-tool links the graph needs most. Instead we connect ONE representative signal per
    #    integration to every other (the cross-integration backbone), bounded by definition; the
    #    remaining same-entity signals still co-connect through the shared entity node (MENTIONS).
    cap = config.KG_SHARED_ENTITY_MAX_PER_ENTITY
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
            key = (a, b, "shared_entity")
            if key in edge_seen:
                continue
            edge_seen.add(key)
            if not dry_run:
                bw.add(*_edge_stmt(a, b, "SHARED_ENTITY", "shared_entity", ent_id, 1.0, None, None, None))
            stats["shared_entity_edges"] += 1
            made += 1

    if not dry_run:
        bw.flush()
        arcade.command("UPDATE candidate_triples SET status='written' WHERE status='resolved'")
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
