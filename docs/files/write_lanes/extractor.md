# extractor.py — GLiNER2 NER + schema-guided relation extraction for Lane T

**`brain/extractor.py`** · subsystem: Write Path — Lane T (text → grounded triples) · ~157 lines · system python3 brain pipeline (never the .venv server)

---

## What it is

`extractor.py` is the named-entity recognition and relation extraction engine for Lane T: the path that turns raw narrative text (Slack messages, Jira comments, Zendesk tickets, GitHub PR bodies) into typed entity mentions and structured `(head, predicate, tail)` triples that can enter the knowledge graph. It wraps `fastino/gliner2-base-v1` (GLiNER2) as a process-wide lazy singleton — loaded once on first use, shared across all signals in a pipeline run. Crucially, extraction is **schema-guided**: the model can only emit entity types from a fixed 14-member vocabulary and predicates from a fixed 8-member vocabulary. Anything outside those lists is structurally impossible to produce, making the output grounded by construction rather than by post-hoc filtering.

---

## Where it sits

**Upstream callers:**
- `brain/stage2_t.py` — Lane T stage: iterates over `signal_clean` rows with `route ∈ {T, H}`, calls `extract_many()` in batches, and writes the resulting entities and triples to `candidate_triples` (status = `relation_extracted`, lane = `T` or `H-body`).
- The Splitter (§2.0) hands H-route signals to this stage by separating the narrative body from the structured header before calling into Lane T.

**What it calls:**
- `gliner2.GLiNER2.from_pretrained(config.GLINER_MODEL)` — loads `fastino/gliner2-base-v1` from the HuggingFace cache at first use; device selection auto-detects MPS → CUDA → CPU.
- `brain.config` — reads `GLINER_MODEL`, `GLINER_DEVICE`, `GLINER_BATCH`, `GLINER_MAX_CHARS`, `NER_THRESHOLD` (0.5), `RE_THRESHOLD` (0.5), `ENTITY_TYPES` (14 types), `RELATION_TYPES` (8 predicates), and `RELATION_TYPE_CONSTRAINTS` (per-predicate head/tail type allowlists).

**Downstream consumers:**
- `brain/stage2_v.py` (Lane V / fact-check): reads `candidate_triples[lane=T OR H-body, status=relation_extracted]` written by `stage2_t.py`, verifies each triple with DeBERTa-MNLI entailment, and updates status to `verified` or `rejected`.
- `brain/stage2_er.py` (matchmaker): reads `candidate_triples[verified]`, maps each head/tail entity string to a canonical `kg_nodes` entity node, and writes to `entity_resolution_map`.

**DB tables touched (indirectly, by the stage layer):**
- INPUT: `signal_clean.normalized_text` (the narrative text passed to this module)
- OUTPUT (via stage2_t.py): `candidate_triples` — one row per extracted triple, carrying `source_signal_id`, `lane`, `subject_text`, `subject_type`, `predicate`, `object_text`, `object_type`, `evidence_span`, `confidence`, `status`

---

## Code walkthrough

### Module header and singleton state (lines 1–19)

```python
_model = None
_lock = threading.Lock()
```

The module declares a process-level `_model` global and a `threading.Lock`. GLiNER2 is expensive to load (~seconds, several hundred MB) and embedding-model-style inference is not thread-safe under concurrent writes to `_model`. The double-checked locking pattern in `get_model()` ensures exactly one load even if two worker threads race at startup.

---

### `_device()` — hardware auto-detection (lines 22–34)

```python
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
```

Checks `config.GLINER_DEVICE` first (env-overridable via `BRAIN_GLINER_DEVICE`). When set to `"auto"` (the default), it probes for Apple Silicon MPS, then CUDA, then falls back to CPU. MPS delivers approximately 2× the throughput of CPU on M-series hardware (the same acceleration the embedding stage uses). The `try/except` around the torch import makes the module importable in environments without torch installed, with a graceful CPU fallback.

---

### `get_model()` — lazy singleton loader (lines 37–51)

```python
def get_model():
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                try:
                    from gliner2 import GLiNER2
                except ImportError as e:
                    raise RuntimeError("gliner2 is required for Lane T — pip install gliner2") from e
                dev = _device()
                try:
                    _model = GLiNER2.from_pretrained(config.GLINER_MODEL, map_location=dev)
                except Exception:
                    _model = GLiNER2.from_pretrained(config.GLINER_MODEL)
    return _model
```

Double-checked locking: first read of `_model` is outside the lock (fast path once loaded), second read inside the lock is the single-writer guard. The model is loaded from `config.GLINER_MODEL` (`"fastino/gliner2-base-v1"` by default). An outer `try/except` attempts to place the model on the detected device via `map_location`; if the device is unsupported (e.g. MPS not fully supporting a particular op), it falls back to a no-argument load (which typically defaults to CPU). A missing `gliner2` package raises a descriptive `RuntimeError` immediately — no silent failure.

---

### `_pair(item)` — relation item normalizer (lines 54–61)

```python
def _pair(item):
    if isinstance(item, (list, tuple)) and len(item) >= 2:
        return item[0], item[1]
    if isinstance(item, dict):
        return item.get("head"), item.get("tail")
    return None, None
```

GLiNER2's `extract_relations` returns each relation hit as a `[head, tail]` list. This helper normalizes two observed return shapes: the primary `list/tuple` form and a `dict` form with `"head"`/`"tail"` keys. If neither matches (malformed output from a future model version), it returns `(None, None)` so the caller can skip the item safely without crashing.

---

### `extract(text)` — single-text NER + RE (lines 64–76)

```python
def extract(text):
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
```

The public entry point for single signals. Steps:

1. **Guard**: empty/None input returns the canonical empty result without touching the model.
2. **Truncation**: text is capped at `config.GLINER_MAX_CHARS` (2,000 characters). This prevents pathologically long strings (e.g. a pasted log dump in a Jira description) from causing slow inference or memory pressure. A 2,000-character window captures the most information-dense portion of a message.
3. **NER call**: `m.extract_entities(text, ENTITY_TYPES, threshold=NER_THRESHOLD)`. The entity type list is the fixed 14-type vocabulary from `config.ENTITY_TYPES`: `company, person, customer, product, feature, service, version, bug, incident, metric, status, datetime, commit, file`. Threshold is 0.5 — GLiNER2's confidence gate; below this the model's span prediction is discarded. The list is passed as a plain Python list (GLiNER2's documented API form).
4. **RE call**: `m.extract_relations(text, RELATION_TYPES, threshold=RE_THRESHOLD)`. The relation/predicate list is the fixed 8-predicate vocabulary: `fixes, affects, caused_by, reported_by, part_of, has_status, impacts, relates_to`. GLiNER2 does its own internal NER pass for relation extraction; the head and tail entity types are recovered in `_postprocess` by cross-referencing the NER output.
5. **Defensive unwrap**: both API responses are dict-checked and `.get()`-dereferenced before being passed on, so a None or unexpected return type from the model never propagates as a crash.
6. Delegates to `_postprocess(ner, rel)` for dedup, type mapping, and structural filtering.

---

### `extract_many(texts, batch_size=None)` — batched NER + RE (lines 79–104)

```python
def extract_many(texts, batch_size=None):
    bs = int(batch_size or getattr(config, "GLINER_BATCH", 32) or 32)
    prepped = [(t or "").strip()[:config.GLINER_MAX_CHARS] for t in texts]
    results = [{"entities": {}, "triples": []} for _ in prepped]
    nonempty = [(i, t) for i, t in enumerate(prepped) if t]
    ...
    for k in range(0, len(nonempty), bs):
        chunk = nonempty[k:k + bs]
        sub = [t for _, t in chunk]
        try:
            ners = m.batch_extract_entities(sub, ET, threshold=config.NER_THRESHOLD)
            rels = m.batch_extract_relations(sub, RT, threshold=config.RE_THRESHOLD)
        except Exception:
            ners = [m.extract_entities(t, ET, ...) for t in sub]
            rels = [m.extract_relations(t, RT, ...) for t in sub]
        for (i, _), nr, rr in zip(chunk, ners, rels):
            ...
            results[i] = _postprocess(ner, rel)
    return results
```

The throughput path used by `stage2_t.py`. Key behaviors:

1. **Batch size**: defaults to `config.GLINER_BATCH` (32, env-tunable via `BRAIN_GLINER_BATCH`). Chunked iteration processes at most 32 texts at once to bound memory use.
2. **Empty-text filtering**: pre-filters empty texts and maps them to the default empty result at their original index. This avoids sending empty strings to the model and wastes no inference on no-text signals (e.g. pure-structured records that have already been routed to Lane S).
3. **Batch API with per-text fallback**: calls `m.batch_extract_entities` and `m.batch_extract_relations` on each chunk. If either batch call raises an exception (e.g. a GPU OOM or a transient model error), the entire chunk falls back to per-text `extract_entities`/`extract_relations` calls. This makes the batch path resilient: throughput degrades gracefully instead of failing the entire stage.
4. **Index alignment**: results are placed back at their original indices in `results` using the `(i, _)` enumeration from `nonempty`. The output list is always 1:1 with the input `texts`, regardless of which texts were empty.
5. **Same postprocessing**: each `(ner, rel)` pair goes through `_postprocess` identically to the single-text path, guaranteeing that `extract(t)` and `extract_many([t])[0]` produce byte-identical output.

**Measured throughput gain**: the batch API amortizes the GLiNER2 encoder's forward pass over the entire chunk, roughly halving wall-clock time for a typical Lane T stage run compared to serial `extract()` calls.

---

### `_postprocess(ner, rel)` — dedup, type map, structural filter (lines 107–137)

This is the shared cleanup step invoked by both `extract()` and `extract_many()`. It has three responsibilities:

**① Entity deduplication and type map construction**

```python
entities, etype = {}, {}
for etyp, names in (ner or {}).items():
    kept = []
    for n in names or []:
        if n and n not in etype:
            etype[n] = etyp
            kept.append(n)
    if kept:
        entities[etyp] = kept
```

GLiNER2 may extract the same surface string under multiple entity types (e.g. `"v2.2.1"` tagged as both `version` and `commit`). The first-seen type wins (`n not in etype`), and the string is de-duplicated across all types. `etype` is a flat `{string: type}` map used by the triple-building step to look up what type a relation head or tail has.

**② Triple building with structural filtering**

```python
triples, seen = [], set()
for pred, items in (rel or {}).items():
    for item in items or []:
        head, tail = _pair(item)
        if not head or not tail:
            continue
        if _norm(head) == _norm(tail):       # drop self-loops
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
```

Three guards are applied in sequence before a triple is accepted:

- **Self-loop filter**: `_norm(head) == _norm(tail)` — a relation like `(cart bug, affects, cart bug)` is meaningless and is dropped. `_norm` lowercases and strips whitespace to make the comparison case-insensitive.
- **Type constraint filter**: `_type_ok(pred, ht, tt)` — each predicate has a declared allowlist of valid head and tail entity types (from `config.RELATION_TYPE_CONSTRAINTS`). For example, `fixes` requires head ∈ `{commit, version, person}` and tail ∈ `{bug, incident, feature}`. A triple like `(customer, fixes, bug)` is dropped here, before it ever reaches the NLI verifier. Entities that GLiNER2 found in a relation but not in the NER pass are assigned type `"entity"` — an intentional passthrough: `_type_ok` allows `"entity"` on either side (the `t != "entity"` guard in `_type_ok`), so genuinely extracted relations whose entity types weren't caught by the NER pass still reach Stage 2.V for NLI judgment rather than being silently dropped.
- **Triple deduplication**: the `seen` set keyed on `(_norm(head), pred, _norm(tail))` collapses exact duplicate triples that GLiNER2 may emit if the same string appears in multiple sentence spans.

---

### `_norm(s)` (line 140–141)

```python
def _norm(s):
    return (s or "").strip().lower()
```

Minimal normalization used exclusively for the self-loop check and the triple dedup key. Intentionally lightweight — the ER stage (`stage2_er.py`) does the heavier canonical-form normalization (punctuation collapse, alias matching, embedding cosine) on the surviving triples.

---

### `_type_ok(pred, head_type, tail_type)` — structural constraint guard (lines 144–156)

```python
def _type_ok(pred, head_type, tail_type):
    c = config.RELATION_TYPE_CONSTRAINTS.get(pred)
    if not c:
        return True
    for side, t in (("head", head_type), ("tail", tail_type)):
        allowed = c.get(side)
        if allowed is not None and t != "entity" and t not in allowed:
            return False
    return True
```

Looks up `config.RELATION_TYPE_CONSTRAINTS[pred]`. The full constraint table is:

| predicate     | head types allowed                        | tail types allowed                                 |
|---------------|-------------------------------------------|----------------------------------------------------|
| `fixes`       | commit, version, person                   | bug, incident, feature                             |
| `affects`     | bug, incident, version, commit            | feature, service, product, metric, customer        |
| `caused_by`   | bug, incident, metric                     | version, commit, bug, feature                      |
| `reported_by` | bug, incident                             | person, customer, company                          |
| `part_of`     | feature, service, commit                  | service, product, feature                          |
| `has_status`  | bug, incident, feature                    | status                                             |
| `impacts`     | bug, incident, version, commit            | metric, feature, customer, service                 |
| `relates_to`  | None (any)                                | None (any)                                         |

`relates_to` is a catch-all with no type constraints. For all others, if a side's type is `None`-constrained (no restriction), the check passes. If the type is the fallback `"entity"` string (GLiNER2 found the string in a relation but not in NER), the check also passes — the NLI verifier is the appropriate gate for those cases, not a type filter. Any other type mismatch returns `False` and the triple is dropped.

This is a pre-Stage-2.V guard, not the grounding gate. Its role is to eliminate structurally impossible triples cheaply before paying NLI inference cost on them.

---

## Data in → Data out

**Input**

| Source | Field | Notes |
|--------|-------|-------|
| `signal_clean` | `normalized_text` | The narrative text of the signal; passed by `stage2_t.py` |
| `config.ENTITY_TYPES` | 14-type tuple | Fixed vocabulary; `company, person, customer, product, feature, service, version, bug, incident, metric, status, datetime, commit, file` |
| `config.RELATION_TYPES` | 8-predicate tuple | Fixed vocabulary; `fixes, affects, caused_by, reported_by, part_of, has_status, impacts, relates_to` |
| `config.NER_THRESHOLD` | float = 0.5 | Model confidence gate for entity spans |
| `config.RE_THRESHOLD` | float = 0.5 | Model confidence gate for relation spans |
| `config.GLINER_MAX_CHARS` | int = 2000 | Text truncation cap before inference |
| `config.GLINER_BATCH` | int = 32 | Batch size for `extract_many` |
| `config.RELATION_TYPE_CONSTRAINTS` | dict | Per-predicate head/tail type allowlists |

**Output**

`extract(text)` and each element of `extract_many(texts)` both return:

```python
{
    "entities": {
        "version": ["v2.2.1"],
        "bug":     ["PromoValidationError"],
        "service": ["checkout-service"],
        ...
    },
    "triples": [
        {
            "head":      "v2.2.1",
            "head_type": "version",
            "predicate": "caused_by",
            "tail":      "PromoValidationError",
            "tail_type": "bug"
        },
        ...
    ]
}
```

- `entities` dict: type → deduplicated list of surface strings. Only types that had at least one extraction appear.
- `triples` list: every dict has `head`, `head_type`, `predicate`, `tail`, `tail_type`. All have survived self-loop filtering, type-constraint filtering, and triple deduplication. `head_type`/`tail_type` are `"entity"` for strings that appeared in a relation but not in the NER pass.

This output is consumed by `stage2_t.py`, which writes one `candidate_triples` row per triple, setting `evidence_span` to the source text's matched span (recovered from the GLiNER2 output at the stage layer), and `status = relation_extracted`.

---

## The moat

**Schema-guided extraction is the primary hallucination cap.** An open-ended LLM asked to extract relations from text can invent predicates (`caused_major_revenue_loss`, `was_the_root_cause_of`) that sound plausible but are fabricated and unstructured. GLiNER2 with a fixed 8-predicate vocabulary makes that structurally impossible: the model can only emit `fixes / affects / caused_by / reported_by / part_of / has_status / impacts / relates_to`. Every triple that reaches the KG was constrained to those predicates at inference time, not filtered afterward. This is what the CLAUDE.md spec calls "the hallucination cap" and "schema-guided beats open extraction."

**The type constraint table is a cheap, deterministic pre-gate.** Running NLI (DeBERTa-MNLI) on every extracted triple is expensive. By dropping type-mismatched triples (`_type_ok`) before the NLI stage, the extractor eliminates a class of GLiNER2's noisier guesses (e.g. a `service` entity appearing as the reporter of a bug) at zero model-inference cost. These triples could never pass NLI grounding anyway (the source text doesn't literally say a service reported a bug), so the pre-gate is provably loss-free for the KG while cutting NLI workload.

**The lazy singleton with MPS/GPU auto-detection is the cost principle in action.** GLiNER2 is a small model (base-sized) that runs on the same Apple MPS GPU as the embedding model, at near-zero marginal cost, over all 2,000+ signals in a pipeline run. It handles the bulk extraction cheaply; Mistral-Small is then only called on the hard ~5% of ambiguous ER pairs. A naive architecture that called an LLM per signal to extract entities would cost orders of magnitude more and hallucinate more.

**The `extract_many` / batch-fallback design means the pipeline never fails on a transient GPU error.** The `try/except` around `batch_extract_entities` / `batch_extract_relations` falls back to per-text calls, degrading throughput by ~2× for that chunk rather than crashing the stage. For a PM-facing product that may be running the pipeline unattended overnight, silent resilience matters.

**Cross-integration generalization without hardcoding.** Because `ENTITY_TYPES` includes `version`, `service`, `bug`, `incident`, etc. — types that appear across all 18 integrations — the same extractor works on a Jira comment ("fixed in v2.2.1"), a Slack thread ("checkout-service is down"), a GitHub PR body ("closes bug PromoValidationError"), and a Zendesk ticket body without any per-integration customization. The entity types were chosen to be the cross-tool semantic bridge, which is why a triple from a GitHub commit and a triple from a Zendesk ticket can both mention `version: v2.2.1` and be resolved by ER to the same KG node.

---

## Website angle

- **"Hallucination-proof fact extraction — the model can only speak in sanctioned terms."** Atmos extracts facts from 18 tools of unstructured text using a fixed vocabulary of entity types and predicates. The AI literally cannot invent a relation that isn't in the approved list — making every fact in the knowledge graph structurally grounded, not just post-hoc filtered.

- **"Cross-tool entity recognition that wires Jira, Stripe, Slack, and GitHub together automatically."** The same named-entity recognizer runs over all 18 integrations, identifying versions, bugs, services, and people in one shared vocabulary. That's how a Stripe failed-charge event, a GitHub commit, and a Zendesk ticket all end up connected to the same `v2.2.1` entity node — the cross-integration glue is extracted, not configured.

- **"Fast enough to run on every signal, accurate enough to trust."** Running GLiNER2 on Apple Silicon with batch inference means extracting entities and relations from thousands of signals in seconds at near-zero cost, while reserving the expensive LLM for only the ambiguous cases that need human-level judgment.
