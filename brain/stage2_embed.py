"""Stage 2 · TIER-1 EMBED (EmbeddingGemma-308M, shared instance)  (node n-modernbert)

Fills signal_clean.embedding (768-d) for every survivor — the vector used downstream
for search, clustering, entity resolution, topic geometry and kg_node labels.

  READS : signal_clean (embedding IS NULL), signal_dedup_index (to reuse 1.4 vectors)
  WRITES: signal_clean.embedding  AND  signal_clean.embed_text (the exact text that
          was embedded — the receipt for what the vector means; reused by §4 topics'
          content gate and the UI/walkthrough)

Two text regimes (see brain/enrich.py):
  • NARRATIVE survivors (rich normalized_text) → their 1.4 semantic vector is REUSED
    (same model, same prompt space, computed from the same normalized_text) — fast,
    zero drift. embed_text = normalized_text.
  • STRUCTURED survivors (sparse text — charges, events, files) were never embedded
    by 1.4; they are embedded FRESH from a GROUNDED structured-field summary so they
    get a meaningful vector (and can reach a topic) instead of an empty-string one.
    embed_text = that summary.

Same model + same prompt as Stage 1.4 → one shared 768-d vector space (zero dim
drift). Idempotent (only rows with null embedding are processed); --reset clears
both embedding and embed_text.
"""
import argparse
import json
import math

from . import arcade, config, embedder, enrich

STAGE = "stage2_embed"


def reset():
    arcade.command("UPDATE signal_clean REMOVE embedding")
    arcade.command("UPDATE signal_clean REMOVE embed_text")


def _load_reuse_map():
    """{raw_id: 768-d list} from the embeddings 1.4 already computed (narrative
    survivors only — structured records were never semantically embedded)."""
    rows = arcade.query(
        "SELECT first_seen_raw_id, semantic_embedding FROM signal_dedup_index "
        "WHERE semantic_embedding IS NOT NULL"
    )
    out = {}
    for r in rows:
        rid, emb = r.get("first_seen_raw_id"), r.get("semantic_embedding")
        if not rid or not emb:
            continue
        try:
            vec = json.loads(emb) if isinstance(emb, str) else emb
        except Exception:
            continue
        if isinstance(vec, list) and len(vec) == config.EMBED_DIM:
            out[rid] = vec
    return out


def _normalize_vec(vec):
    n = math.sqrt(sum(float(x) * float(x) for x in vec)) or 1.0
    return [round(float(x) / n, 6) for x in vec]


def run(dry_run=False, do_reset=False, limit=None):
    if do_reset and not dry_run:
        reset()

    cap = int(limit or config.SAMPLE_CAP)
    rows = arcade.query(
        "SELECT signal_id, raw_id, integration, stream, normalized_text, structured_fields "
        f"FROM signal_clean WHERE embedding IS NULL LIMIT {cap}"
    )
    reuse = _load_reuse_map()

    stats = {"dry_run": dry_run, "reset": bool(do_reset), "survivors": len(rows),
             "reused": 0, "embedded_fresh": 0, "enriched": 0, "written": 0}

    # Decide each survivor's embed_text, and whether we can reuse its 1.4 vector.
    # Reuse ONLY when the embed_text is exactly the normalized_text (narrative) — an
    # enriched structured signal must be embedded fresh from its new summary text.
    final = {}            # signal_id -> unit-norm 768-d list (reused)
    final_text = {}       # signal_id -> embed_text (all rows)
    fresh_rows, fresh_texts = [], []
    for r in rows:
        nt = (r.get("normalized_text") or "")
        et = enrich.embed_text_for(r.get("integration"), r.get("stream"),
                                   nt, r.get("structured_fields"))
        final_text[r["signal_id"]] = et
        if et.strip() != nt.strip():
            stats["enriched"] += 1
        rid = r.get("raw_id")
        if et.strip() == nt.strip() and rid in reuse:
            final[r["signal_id"]] = _normalize_vec(reuse[rid])  # re-normalize (1.4 rounded)
            stats["reused"] += 1
        else:
            fresh_rows.append(r)
            fresh_texts.append(et[:config.EMBED_MAX_CHARS])

    if fresh_texts:
        if dry_run:
            stats["examples"] = [
                {"integration": r.get("integration"), "stream": r.get("stream"),
                 "normalized_text": (r.get("normalized_text") or "")[:60],
                 "embed_text": final_text[r["signal_id"]][:200]}
                for r in fresh_rows
                if final_text[r["signal_id"]].strip() != (r.get("normalized_text") or "").strip()
            ][:8]
        else:
            # embedder.embed defaults prompt_name to config.EMBED_PROMPT (the
            # Classification prompt — same space as 1.4, so reused + fresh align).
            vecs = embedder.embed(fresh_texts, batch_size=config.EMBED_BATCH)
            for r, v in zip(fresh_rows, vecs):
                final[r["signal_id"]] = _normalize_vec(v)
        stats["embedded_fresh"] = len(fresh_rows)

    if not dry_run:
        bw = arcade.BatchWriter()
        for sid, vec in final.items():
            bw.add("UPDATE signal_clean SET embedding = :emb, embed_text = :t WHERE signal_id = :sid",
                   {"emb": json.dumps(vec), "t": final_text.get(sid, ""), "sid": sid})
            stats["written"] += 1
        bw.flush()

    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 2 · embed signal_clean (EmbeddingGemma 768-d)")
    ap.add_argument("--dry-run", action="store_true", help="compute without writing")
    ap.add_argument("--reset", action="store_true", help="clear signal_clean.embedding + embed_text first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
