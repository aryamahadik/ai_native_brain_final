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


def get_model():
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                try:
                    from gliner2 import GLiNER2
                except ImportError as e:  # pragma: no cover
                    raise RuntimeError("gliner2 is required for Lane T — pip install gliner2") from e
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

    # ── NER: {"entities": {type: [names]}} ──
    ner = m.extract_entities(text, list(config.ENTITY_TYPES), threshold=config.NER_THRESHOLD)
    ner = (ner or {}).get("entities", {}) if isinstance(ner, dict) else {}
    entities, etype = {}, {}
    for etyp, names in ner.items():
        kept = []
        for n in names or []:
            if n and n not in etype:
                etype[n] = etyp
                kept.append(n)
        if kept:
            entities[etyp] = kept

    # ── RE: {"relation_extraction": {predicate: [[head, tail], ...]}} ──
    rel = m.extract_relations(text, list(config.RELATION_TYPES), threshold=config.RE_THRESHOLD)
    rel = (rel or {}).get("relation_extraction", {}) if isinstance(rel, dict) else {}
    triples, seen = [], set()
    for pred, items in rel.items():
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
