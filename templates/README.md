# Demo template datasets

A **template dataset** is a fully-built knowledge graph exported once and imported into a blank
workspace with **one click** — the whole 17-stage write path is already run, so a new user can try
AI investigation immediately. No AI-Brain re-run, no models loaded on import.

Engine: [`brain/template_data.py`](../brain/template_data.py).
Button: Integrations → **Add dataset** (imports into the *current* workspace's KG).

## What's here

```
templates/<name>/
  manifest.json           # tables, row counts, label, description
  kg_nodes.ndjson.gz      # VERTEX — embeddings kept (rounded to 4dp: lossless for cosine)
  kg_edges.ndjson.gz      # EDGE   — rebuilt on import by from_node_id/to_node_id (no RID reliance)
  signal_clean.ndjson.gz  # embeddings STRIPPED (the read path never loads signal embeddings)
  integration_raw.ndjson.gz · kg_node_facts.ndjson.gz · entity_resolution_map.ndjson.gz
```

Deliberately omitted (write-path staging, not needed for a static read-only demo):
`candidate_triples`, `signal_dedup_index`, `review_queue`, run-state docs.

## Regenerate the bundle (dev, from a built KG)

```bash
python3 -m brain.template_data export --db atmos_kg --out templates/whoop_demo
```

## Import manually (the button does this per-workspace via the API)

```bash
python3 -m brain.template_data import --dir templates/whoop_demo --kg ws_<slug>_kg
```

Refuses a populated KG unless `--force`. Verified: 21,473 nodes + 66,078 edges + 191,201 rows
import in ~33s; edges physically reconnect (0 dangling), embeddings decode to unit vectors, and
`brain.read.graph.load()` builds cleanly — so investigation works with zero brain re-run.
