"""Stage 2 · TIER-1 EMBED (EmbeddingGemma-308M, shared instance)  (node n-modernbert)

Fills signal_clean.embedding (768-d) for every survivor — the embedding used
downstream for search, clustering, entity resolution and kg_node labels.

  READS : signal_clean (embedding IS NULL), signal_dedup_index (to reuse 1.4 vectors)
  WRITES: signal_clean.embedding

Efficiency: the 1.4 semantic gate already embedded the text-bearing survivors, so
their vectors are REUSED from signal_dedup_index.semantic_embedding (matched by
raw_id). The structured / no-text survivors (analytics events, charges, revisions)
were never embedded; they are embedded fresh from a structured-field summary so
they still get a meaningful vector instead of an empty-string degenerate one.

Same model + same prompt as Stage 1.4 → one shared 768-d vector space (zero dim
drift). Idempotent (only rows with null embedding are processed); --reset clears.
"""
import argparse
import json
import math

from . import arcade, config, embedder, normalize

STAGE = "stage2_embed"


def reset():
    arcade.command("UPDATE signal_clean REMOVE embedding")


def _load_reuse_map():
    """{raw_id: 768-d list} from the embeddings 1.4 already computed."""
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


def _embed_text_for(row):
    """Derive the text to embed from the stored signal_clean fields."""
    nt = (row.get("normalized_text") or "").strip()
    if nt:
        return nt
    sf = row.get("structured_fields")
    if sf:
        summary = normalize.structured_summary(sf)
        if summary:
            return summary
    # last resort: integration/stream so the vector is at least typed, never empty
    return f"{row.get('integration') or ''} {row.get('stream') or ''}".strip()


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
             "reused": 0, "embedded_fresh": 0, "written": 0}

    # split into reuse vs fresh-embed
    fresh_rows, fresh_texts = [], []
    final = {}  # signal_id -> unit-norm 768-d list
    for r in rows:
        rid = r.get("raw_id")
        if rid in reuse:
            final[r["signal_id"]] = _normalize_vec(reuse[rid])  # re-normalize (1.4 rounded)
            stats["reused"] += 1
        else:
            fresh_rows.append(r)
            fresh_texts.append(_embed_text_for(r))

    if fresh_texts:
        vecs = embedder.embed(fresh_texts)
        for r, v in zip(fresh_rows, vecs):
            final[r["signal_id"]] = _normalize_vec(v)
        stats["embedded_fresh"] = len(fresh_rows)

    if not dry_run:
        for sid, vec in final.items():
            arcade.command(
                "UPDATE signal_clean SET embedding = :emb WHERE signal_id = :sid",
                {"emb": json.dumps(vec), "sid": sid},
            )
            stats["written"] += 1

    return stats


def main():
    ap = argparse.ArgumentParser(description="Stage 2 · embed signal_clean (EmbeddingGemma 768-d)")
    ap.add_argument("--dry-run", action="store_true", help="compute without writing")
    ap.add_argument("--reset", action="store_true", help="clear signal_clean.embedding first")
    ap.add_argument("--limit", type=int, default=None, help="cap rows processed")
    args = ap.parse_args()
    print(json.dumps(run(dry_run=args.dry_run, do_reset=args.reset, limit=args.limit), indent=2, default=str))


if __name__ == "__main__":
    main()
