"""R5-score — the DETERMINISTIC relevance number the jury gate runs on.

This is the single most important design choice in the Node-Jury (Lock 0): the float we
threshold on is a MEASUREMENT, not an LLM's opinion. An LLM asked "how relevant, 0-1?"
returns 0.83, then 0.71, then 0.40 for the same node — you can't build a stable gate on
that. An ML scorer returns the identical number every time.

Default scorer = EmbeddingGemma cosine(query, node), computed against ONE query vector
embedded once per investigation, over the node vectors already stored in the graph →
pure numpy, reproducible. Measured separation on our data: relevant ~0.55-0.68,
unrelated ~0.28. The optional cross-encoder path uses FlagEmbedding's bge-reranker when
installed, else falls back to cosine (the sentence-transformers CrossEncoder head gave
~0 separation on this model, so we don't trust it).
"""
import threading

import numpy as np

from .. import config

_reranker = None
_kind = None
_lock = threading.Lock()


def _try_load_reranker():
    """Load a real bge reranker via FlagEmbedding if available; else mark cosine."""
    global _reranker, _kind
    if _kind is not None:
        return
    with _lock:
        if _kind is not None:
            return
        if config.JURY_SCORER == "cross-encoder":
            try:
                from FlagEmbedding import FlagReranker
                _reranker = FlagReranker(config.JURY_SCORER_MODEL, use_fp16=False)
                _kind = "cross-encoder"
                return
            except Exception as e:
                print(f"[score] cross-encoder unavailable ({type(e).__name__}); "
                      f"using EmbeddingGemma cosine (deterministic)", flush=True)
        _kind = "cosine"


def scorer_kind():
    _try_load_reranker()
    return _kind


def score_nodes(query, query_emb, node_ids, kg):
    """Return {node_id: relevance in [0,1]}, reproducible. `query_emb` is the query
    vector embedded once by scope (reused so every node is scored against the SAME
    query vector → no per-call drift)."""
    _try_load_reranker()
    if not node_ids:
        return {}
    if _kind == "cross-encoder":
        pairs = [(query, kg.node_text(nid, 512)) for nid in node_ids]
        try:
            raw = _reranker.compute_score(pairs, normalize=True)  # FlagReranker → [0,1]
            raw = np.asarray(raw, dtype="float32").reshape(-1)
            return {nid: round(float(s), 4) for nid, s in zip(node_ids, raw)}
        except Exception as e:
            print(f"[score] reranker.compute_score failed ({e}); cosine fallback", flush=True)
    # cosine (default) — deterministic numpy over stored vectors
    return {nid: round(max(0.0, kg.cosine_to(query_emb, nid)), 4) for nid in node_ids}
