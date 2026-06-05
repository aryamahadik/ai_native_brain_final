"""Stage 2.ERb · entity-node embedding backfill.

ER only computes embeddings for the cosine-matched ("embed strategy") types
(feature/service/product/metric/incident). Exact-matched types (person, version,
customer, company, bug, event, file, commit) get NO vector from ER. But §4 topic
clustering and the §6 read-path semantic retrieval need EVERY entity node to have
a 768-d embedding — otherwise those nodes are invisible to clustering/traversal.

This stage embeds the `label` of every entity node missing an embedding, using the
ONE shared EmbeddingGemma instance (same vector space as signals & ER, so topics
are cross-comparable). Batched single encode call (cheap). Idempotent: only fills
NULL embeddings; the already-embedded nodes are untouched. --reset re-embeds all.

  READS : kg_nodes (node_type='entity', embedding IS NULL)
  WRITES: kg_nodes.embedding (768-d)
"""
import argparse
import json

from . import arcade, config


def _missing(reset):
    where = "node_type='entity'" if reset else "node_type='entity' AND embedding IS NULL"
    return arcade.query(f"SELECT node_id, label, entity_type FROM kg_nodes WHERE {where}")


def run(dry_run=False, do_reset=False, limit=None):
    rows = _missing(do_reset)
    if limit:
        rows = rows[: int(limit)]

    # only embed nodes with a usable label
    todo = [r for r in rows if (r.get("label") or "").strip()]
    skipped = len(rows) - len(todo)

    stats = {"dry_run": dry_run, "reset": bool(do_reset),
             "candidates": len(rows), "to_embed": len(todo),
             "skipped_no_label": skipped, "written": 0}

    if dry_run or not todo:
        return stats

    from . import embedder as emb
    from . import er_matcher
    # normalize the label the SAME way ER does for its embed-type nodes, so all 706
    # node vectors live in one consistent text space (else cos≈0.94 between a
    # normalized ER node and a raw-label backfill node → splits topic clusters).
    labels = [er_matcher.normalize(r["label"]) or r["label"].strip() for r in todo]
    vecs = emb.embed(labels)   # batched, MPS, L2-normalized 768-d

    bw = arcade.BatchWriter()
    for r, v in zip(todo, vecs):
        bw.add("UPDATE kg_nodes SET embedding = :emb WHERE node_id = :nid",
               {"emb": json.dumps([round(float(x), 6) for x in v]), "nid": r["node_id"]})
        stats["written"] += 1
    bw.flush()

    stats["entity_nodes_total"] = arcade.count("SELECT count(*) as c FROM kg_nodes WHERE node_type='entity'")
    stats["entity_nodes_with_embedding"] = arcade.count(
        "SELECT count(*) as c FROM kg_nodes WHERE node_type='entity' AND embedding IS NOT NULL")
    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 2.ERb · entity-node embedding backfill")
    ap.add_argument("--dry-run", action="store_true", help="count without embedding/writing")
    ap.add_argument("--reset", action="store_true", help="re-embed ALL entity nodes")
    ap.add_argument("--limit", type=int, default=None, help="cap nodes processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
