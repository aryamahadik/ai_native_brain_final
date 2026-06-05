"""GLiNER2 extractor — NER + relation extraction for Lane T. Lazy singleton.

Verified GLiNER2 (fastino/gliner2-base-v1) API:
  - NER: m.extract_entities(text, ENTITY_TYPES, threshold)
         -> {"entities": {type: [names]}}
  - RE:  m.extract_relations(text, RELATION_TYPES, threshold)
         -> {"relation_extraction": {predicate: [[head, tail], ...]}}

Both take plain lists (the model does its own internal NER for relations); the
head/tail entity TYPES are recovered by mapping the relation strings back to the
NER pass. Schema-guided (fixed entity types + fixed predicate list) keeps it
grounded — the model can only emit sanctioned types/predicates.
"""
import threading

from . import config

_model = None
_lock = threading.Lock()


def _device():
    dev = getattr(config, "GLINER_DEVICE", "auto")
    if dev and dev != "auto":
        return dev
    try:
        import torch
        if torch.backends.mps.is_available():
            return "mps"
        if torch.cuda.is_available():
            return "cuda"
    except Exception:
        pass
    return "cpu"


def get_model():
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                try:
                    from gliner2 import GLiNER2
                except ImportError as e:  # pragma: no cover
                    raise RuntimeError("gliner2 is required for Lane T — pip install gliner2") from e
                dev = _device()
                try:                              # GPU (MPS/CUDA) ~2× CPU; fall back if unsupported
                    _model = GLiNER2.from_pretrained(config.GLINER_MODEL, map_location=dev)
                except Exception:
                    _model = GLiNER2.from_pretrained(config.GLINER_MODEL)
    return _model


def _pair(item):
    """Normalize a relation item to (head, tail) — GLiNER2 returns [head, tail] lists,
    but tolerate dict form too."""
    if isinstance(item, (list, tuple)) and len(item) >= 2:
        return item[0], item[1]
    if isinstance(item, dict):
        return item.get("head"), item.get("tail")
    return None, None


def extract(text):
    """Return {'entities': {type: [names]}, 'triples': [{head, head_type, predicate, tail, tail_type}]}.
    Empty/garbage text -> empty result (never raises on bad input)."""
    text = (text or "").strip()
    if not text:
        return {"entities": {}, "triples": []}
    text = text[:config.GLINER_MAX_CHARS]
    m = get_model()
    ner = m.extract_entities(text, list(config.ENTITY_TYPES), threshold=config.NER_THRESHOLD)
    ner = (ner or {}).get("entities", {}) if isinstance(ner, dict) else {}
    rel = m.extract_relations(text, list(config.RELATION_TYPES), threshold=config.RE_THRESHOLD)
    rel = (rel or {}).get("relation_extraction", {}) if isinstance(rel, dict) else {}
    return _postprocess(ner, rel)


def extract_many(texts, batch_size=None):
    """Batched NER+RE over many texts (GLiNER2's batch API — same per-text result as extract(),
    just ~2× faster by amortizing the encoder). Returns a list aligned 1:1 with `texts`. Empty
    texts map to empty results; a batch-API hiccup falls back to per-text for that chunk."""
    bs = int(batch_size or getattr(config, "GLINER_BATCH", 32) or 32)
    prepped = [(t or "").strip()[:config.GLINER_MAX_CHARS] for t in texts]
    results = [{"entities": {}, "triples": []} for _ in prepped]
    nonempty = [(i, t) for i, t in enumerate(prepped) if t]
    if not nonempty:
        return results
    m = get_model()
    ET, RT = list(config.ENTITY_TYPES), list(config.RELATION_TYPES)
    for k in range(0, len(nonempty), bs):
        chunk = nonempty[k:k + bs]
        sub = [t for _, t in chunk]
        try:
            ners = m.batch_extract_entities(sub, ET, threshold=config.NER_THRESHOLD)
            rels = m.batch_extract_relations(sub, RT, threshold=config.RE_THRESHOLD)
        except Exception:                          # batch API hiccup -> per-text fallback
            ners = [m.extract_entities(t, ET, threshold=config.NER_THRESHOLD) for t in sub]
            rels = [m.extract_relations(t, RT, threshold=config.RE_THRESHOLD) for t in sub]
        for (i, _), nr, rr in zip(chunk, ners, rels):
            ner = (nr or {}).get("entities", {}) if isinstance(nr, dict) else {}
            rel = (rr or {}).get("relation_extraction", {}) if isinstance(rr, dict) else {}
            results[i] = _postprocess(ner, rel)
    return results


def _postprocess(ner, rel):
    """Shared NER/RE cleanup — entity dedup + type map, then triple filtering (self-loops,
    type-constraint guard, dedup). Used by BOTH extract() and extract_many() so the single and
    batched paths produce byte-identical results."""
    entities, etype = {}, {}
    for etyp, names in (ner or {}).items():
        kept = []
        for n in names or []:
            if n and n not in etype:
                etype[n] = etyp
                kept.append(n)
        if kept:
            entities[etyp] = kept
    triples, seen = [], set()
    for pred, items in (rel or {}).items():
        for item in items or []:
            head, tail = _pair(item)
            if not head or not tail:
                continue
            if _norm(head) == _norm(tail):       # drop self-loops (cart bug -> cart bug)
                continue
            ht, tt = etype.get(head, "entity"), etype.get(tail, "entity")
            if not _type_ok(pred, ht, tt):       # drop type-mismatched guesses
                continue
            key = (_norm(head), pred, _norm(tail))
            if key in seen:
                continue
            seen.add(key)
            triples.append({"head": head, "head_type": ht, "predicate": pred,
                            "tail": tail, "tail_type": tt})
    return {"entities": entities, "triples": triples}


def _norm(s):
    return (s or "").strip().lower()


def _type_ok(pred, head_type, tail_type):
    """Candidate-level structural guard: does this triple's head/tail type fit the
    predicate? Unknown predicate or None-constraint side -> allowed. Entities GLiNER
    found under a relation but not in the NER pass get head_type/tail_type='entity',
    which we allow through (Stage 2.V will judge them)."""
    c = config.RELATION_TYPE_CONSTRAINTS.get(pred)
    if not c:
        return True
    for side, t in (("head", head_type), ("tail", tail_type)):
        allowed = c.get(side)
        if allowed is not None and t != "entity" and t not in allowed:
            return False
    return True
