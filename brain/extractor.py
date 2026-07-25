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
import json

from . import config, model_cache, stopflag
from .embedder import MODEL_LOAD_LOCK, _apply_thread_budget  # ONE shared load lock across all torch models (§0au meta-tensor race)

_model = None
_lock = MODEL_LOAD_LOCK   # serialize GLiNER2's load with EmbeddingGemma/DeBERTa (background pre-warm safety)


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
                _apply_thread_budget()   # CPU thread budget, see embedder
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
    ET, RT = list(config.ENTITY_TYPES), list(config.RELATION_TYPES)

    # ── CACHE (2026-07-25) ───────────────────────────────────────────────────────────────
    # GLiNER2's output is a pure function of (model, entity types, relation types, thresholds,
    # text) — and §2.T is the single most expensive stage in the pipeline because it runs TWO
    # encoder passes per text. Payloads are immutable, so a rebuild re-extracts text whose
    # answer we already have. The key covers every input that can change the result, so a
    # threshold or vocabulary change misses rather than returning a stale answer.
    # Identical texts are collapsed to ONE model call (a re-post or boilerplate description is
    # common), then fanned back out.
    _sig = (config.GLINER_MODEL, ET, RT, config.NER_THRESHOLD, config.RE_THRESHOLD,
            config.GLINER_MAX_CHARS)
    ck = {t: model_cache.key("gliner2", *[json.dumps(x, default=str) for x in _sig], t)
          for _i, t in nonempty}
    hits = model_cache.get_many(list(ck.values())) if model_cache.enabled() else {}
    todo = []
    for i, t in nonempty:
        got = hits.get(ck[t])
        if isinstance(got, dict) and "entities" in got:
            results[i] = got
        else:
            todo.append((i, t))
    if not todo:
        return results
    # collapse duplicate texts so the model sees each distinct string once
    seen_t, nonempty = set(), []
    for i, t in todo:
        if t not in seen_t:
            seen_t.add(t)
            nonempty.append((i, t))
    dup_of = {}
    for i, t in todo:
        dup_of.setdefault(t, []).append(i)

    m = get_model()

    # ── LENGTH BUCKETING (2026-07-25) ────────────────────────────────────────────────────
    # A transformer batch is padded to its LONGEST member, so mixing a 5-word slack message
    # with a 400-word jira description makes every short text cost as much as the long one.
    # gliner2 uses DataLoader(shuffle=False) and does NOT sort, so we sort here: adjacent
    # texts get similar lengths, padding waste collapses.
    # OUTPUT-IDENTICAL — per-text extraction does not depend on batch composition, and the
    # original order is restored via the stable `i` index that already rides along.
    nonempty.sort(key=lambda it: len(it[1]))

    for k in range(0, len(nonempty), bs):
        # STOP checkpoint. §2.T is the pipeline's longest stage (~46 min for 5,481 texts on the
        # production VPS), and one drain batch is up to BATCH_ROWS texts — so a between-batches
        # check alone still leaves "Stop" unresponsive for a long time. Checking per chunk gives
        # ~64-text granularity. Whatever has been extracted so far is already buffered/committed
        # by the caller, and unprocessed signals keep t_entities_extracted NULL, so the next run
        # resumes exactly here.
        if stopflag.check():
            print(f"[extractor] STOP requested — halting after {k} of {len(nonempty)} texts.",
                  flush=True)
            break
        chunk = nonempty[k:k + bs]
        sub = [t for _, t in chunk]
        try:
            # batch_size MUST be forwarded: gliner2's own default is 8, so GLINER_BATCH only
            # ever controlled this outer Python slice — the model still ran 8 at a time, and
            # the config comment claiming "32->64 better MPS saturation" described an effect
            # that could not have occurred.
            #
            # HONEST MEASUREMENT (interleaved A/B, 24 real signals, min-of-3): model batch 8 =
            # 1.30s vs 64 = 1.12s min, medians 1.40s vs 1.34s, and 64 won only 1/3 pairs. So on
            # THIS corpus batch size is ~NEUTRAL — our normalized_text averages 89 chars, which
            # leaves almost nothing to amortize. Forwarding it is therefore about making the
            # knob mean what it says (and about CPU memory safety), NOT about a speedup; do not
            # expect one. Capped by GLINER_MODEL_BATCH because a big batch of a LONG text
            # inflates the padded matrix, which matters on the CPU-only production box.
            mbs = max(1, min(len(sub), int(getattr(config, "GLINER_MODEL_BATCH", 16))))
            ners = m.batch_extract_entities(sub, ET, batch_size=mbs,
                                            threshold=config.NER_THRESHOLD)
            rels = m.batch_extract_relations(sub, RT, batch_size=mbs,
                                             threshold=config.RE_THRESHOLD)
        except Exception:                          # batch API hiccup -> per-text fallback
            ners = [m.extract_entities(t, ET, threshold=config.NER_THRESHOLD) for t in sub]
            rels = [m.extract_relations(t, RT, threshold=config.RE_THRESHOLD) for t in sub]
        writes = []
        for (i, txt), nr, rr in zip(chunk, ners, rels):
            ner = (nr or {}).get("entities", {}) if isinstance(nr, dict) else {}
            rel = (rr or {}).get("relation_extraction", {}) if isinstance(rr, dict) else {}
            out = _postprocess(ner, rel)
            for j in dup_of.get(txt, [i]):        # fan the one result back to every duplicate
                results[j] = out
            writes.append((ck[txt], out))
        if model_cache.enabled():
            model_cache.put_many(writes)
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
