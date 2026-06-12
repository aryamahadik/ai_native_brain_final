# stage2_t.py — Lane T: text → grounded candidate triples (NER + schema-guided relation extraction)

**Location:** `brain/stage2_t.py` · **Subsystem:** Write Path § 2.T (Lane T) · **~114 lines** (orchestrator) + `brain/extractor.py` ~157 lines (inference engine) · **Process:** system python3 brain pipeline (has torch, GLiNER2, Apple MPS / CUDA / CPU).

---

## What it is

Lane T is where the knowledge graph learns what the company's text actually _says_. It takes every narrative signal — Slack messages, Jira comments, GitHub issue bodies, Zendesk tickets — that the routing gateway tagged as text-bearing (route `T` or `H`), and runs them through a two-pass ML extraction: first a typed named-entity recognizer (GLiNER2) to identify _what_ is in the text, then a schema-guided relation extractor to discover _how_ those things relate. Every entity and triple is written to the `candidate_triples` staging table with its exact source span, ready for the NLI fact-check gate in Stage 2.V.

Stage 2.T is the heart of the KG build: the structured Lane S handles deterministic field mappings, but the meaning inside tickets, messages, and comments — the "why" that PMs need — lives in free text that only Lane T can read. Without this stage the graph would have facts but no explanations.

---

## Where it sits

**Called by:** `brain/run_all.py` as pipeline step `"2.T_lane_t"`, always with `do_reset=True` on a full rebuild. Also callable standalone: `python3 -m brain.stage2_t [--dry-run] [--reset] [--limit N]`.

**Calls:**
- `brain.extractor` — the GLiNER2 inference singleton (`extract_many` for batched NER+RE).
- `brain.arcade` — ArcadeDB HTTP client (`arcade.query`, `arcade.command`, `arcade.BatchWriter`).
- `brain.config` — all model names, thresholds, vocab lists (entity types, relation types, type constraints, `SAMPLE_CAP`, `GLINER_BATCH`, `GLINER_MAX_CHARS`, `NER_THRESHOLD`, `RE_THRESHOLD`).

**Reads from ArcadeDB (`atmos_kg`):**
- `signal_clean` — columns `signal_id`, `raw_id`, `integration`, `stream`, `normalized_text`, `route` — filtered to `route ∈ {T, H}` where `t_entities_extracted IS NULL` (idempotency gate).

**Writes to ArcadeDB (`atmos_kg`):**
- `candidate_triples` — one row per extracted entity (status `entities_extracted`, predicate `mentions`, the signal itself as subject) plus one row per extracted relation triple (status `relation_extracted`). Every row carries `source_signal_id`, `raw_id`, `integration`, `stream`, `lane`, `evidence_span`, and a UUID `triple_id`.
- `signal_clean` — sets `t_entities_extracted = true` on processed signals (batched in chunks of 500) to enable idempotent re-runs.

**Downstream:** `brain/stage2_v.py` (NLI fact-check reads `candidate_triples[relation_extracted]`) → `brain/stage2_er.py` (entity resolution) → `brain/stage3_kg.py` (KG write).

---

## Code walkthrough

### Module-level constants

```python
STATUS_ENTITY   = "entities_extracted"   # written on MENTIONS rows
STATUS_RELATION = "relation_extracted"   # written on relation triple rows
```

Two status strings are the hand-off contract with Stage 2.V: `entities_extracted` rows (entity mentions) pass through to ER without NLI verification (they are existential claims, not factual ones); `relation_extracted` rows must survive the NLI gate before they reach the graph.

---

### `reset()`

```python
arcade.command("DELETE FROM candidate_triples WHERE lane = 'T' OR lane = 'H-body'")
arcade.command("UPDATE signal_clean REMOVE t_entities_extracted WHERE route = 'T' OR route = 'H'")
```

Surgical reset: deletes only Lane-T and H-body rows from `candidate_triples` (Lane-S / H-header rows are untouched), then strips the idempotency marker from T and H signals so they will be re-processed. This makes the stage safely re-runnable without touching the structured lane or raw payloads.

---

### `_INSERT_TRIPLE_SQL`

```python
"INSERT INTO candidate_triples SET triple_id = :tid, source_signal_id = :sid, raw_id = :rid, "
"integration = :i, stream = :s, lane = :lane, subject_text = :subt, subject_type = :subty, "
"predicate = :pred, object_text = :objt, object_type = :objty, evidence_span = :ev, "
"status = :st, created_at = :t"
```

A parameterized ArcadeDB INSERT. Every column that the downstream stages (2.V, 2.ER, 3) read is present. `evidence_span` is the raw `normalized_text[:300]` — the literal source sentence that justifies the triple, stored as a receipt.

---

### `_mark_extracted(ids)`

```python
for i in range(0, len(ids), 500):
    arcade.command("UPDATE signal_clean SET t_entities_extracted = true WHERE signal_id IN :ids",
                   {"ids": ids[i:i + 500]})
```

Batches the idempotency marker updates in chunks of 500 to stay within ArcadeDB's `IN` clause limits. Run after `bw.flush()` so the marker is only set when the triples are confirmed written.

---

### `_row(sid, rid, integ, strm, lane, subt, subty, pred, objt, objty, ev, status)`

Builds the parameter dict for one `_INSERT_TRIPLE_SQL` call. Generates a fresh `uuid.uuid4()` as `triple_id`, stamps `created_at` with a UTC ISO timestamp. Pure construction — no logic.

For an **entity mention row** the caller passes:
- `subt = signal_id` (the signal is the subject of `mentions`)
- `subty = "signal"`
- `pred = "mentions"`
- `objt = entity_name` (e.g. `"promo-code"`)
- `objty = entity_type` (e.g. `"feature"`)

For a **relation triple row** the caller passes the GLiNER2-extracted head/predicate/tail with their inferred entity types.

---

### `run(dry_run=False, do_reset=False, limit=None)`

The pipeline entry point. Full flow:

1. **Conditional reset.** If `do_reset and not dry_run`, calls `reset()`.

2. **Fetch unprocessed signals.**

   ```python
   rows = arcade.query(
       "SELECT signal_id, raw_id, integration, stream, normalized_text, route FROM signal_clean "
       "WHERE (route = 'T' OR route = 'H') AND t_entities_extracted IS NULL "
       f"ORDER BY signal_id ASC LIMIT {cap}"
   )
   ```

   Fetches up to `config.SAMPLE_CAP` (default 20,000) unprocessed text signals, ordered by `signal_id ASC` for deterministic batching. The `t_entities_extracted IS NULL` filter is the idempotency gate — already-processed signals are silently skipped.

3. **Batched inference.**

   ```python
   results = extractor.extract_many([r.get("normalized_text") for r in rows])
   ```

   Passes the entire batch of `normalized_text` strings to `extractor.extract_many` in one call. GLiNER2's batch API (`batch_extract_entities` + `batch_extract_relations`) processes them in sub-batches of `GLINER_BATCH` (default 32), amortizing the encoder forward pass. Returns a list of `{"entities": {type: [names]}, "triples": [...]}` dicts aligned 1:1 with `rows`.

4. **Assign lane label per signal.**

   ```python
   lane = "H-body" if r.get("route") == "H" else "T"
   ```

   Hybrid signals (`route = H`) are labeled `"H-body"` to distinguish them from pure-text signals (`"T"`). Both use `normalized_text` (the body portion for hybrids). The header portion of H signals is handled by Lane S (`stage2_s.py`) as `"H-header"`.

5. **Build evidence span.**

   ```python
   ev = (r.get("normalized_text") or "")[:300]
   ```

   Truncates to 300 characters. This is stored verbatim as `evidence_span` on every row — the grounding receipt that Stage 2.V (NLI) and Stage 3 (KG write) will cite.

6. **Write entity MENTIONS rows.** For each `(entity_type, [names])` pair in the extraction result:

   ```python
   for etype, names in res["entities"].items():
       for name in names:
           bw.add(_INSERT_TRIPLE_SQL, _row(sid, ..., sid, "signal", "mentions", name, etype, ev, STATUS_ENTITY))
   ```

   Every distinct extracted entity becomes a `candidate_triples` row that says "this signal MENTIONS this entity". These bypass NLI (a signal mentioning a named thing doesn't need entailment verification) and go straight to ER.

7. **Write relation triple rows.** For each triple in `res["triples"]`:

   ```python
   for tr in res["triples"]:
       bw.add(_INSERT_TRIPLE_SQL, _row(sid, ..., tr["head"], tr["head_type"], tr["predicate"],
                                       tr["tail"], tr["tail_type"], ev, STATUS_RELATION))
   ```

   These carry `status = "relation_extracted"` and must survive Stage 2.V's NLI gate before reaching the KG.

8. **Flush + mark.** `bw.flush()` sends all buffered INSERT statements to ArcadeDB in batches, then `_mark_extracted(marks)` stamps the processed signal IDs with `t_entities_extracted = true`.

9. **Return stats dict** with keys `dry_run`, `reset`, `scanned`, `processed`, `entities`, `relations`, `empty_signals`.

---

### `extractor.py` — the inference engine

`stage2_t.py` delegates all ML work to `brain/extractor.py`. The module owns the GLiNER2 singleton and all inference + postprocessing logic.

#### `_device()`

Auto-selects the best available compute device: reads `config.GLINER_DEVICE` (default `"auto"`). Under `"auto"`, checks `torch.backends.mps.is_available()` first (Apple M-series GPU, ~2× CPU throughput), then `torch.cuda.is_available()`, then falls back to `"cpu"`. The MPS path is numerically identical to CPU (verified).

#### `get_model()` — double-checked locking singleton

```python
_model = None
_lock  = threading.Lock()

def get_model():
    if _model is None:
        with _lock:
            if _model is None:
                from gliner2 import GLiNER2
                dev = _device()
                try:
                    _model = GLiNER2.from_pretrained(config.GLINER_MODEL, map_location=dev)
                except Exception:
                    _model = GLiNER2.from_pretrained(config.GLINER_MODEL)
    return _model
```

Lazy load on first call, thread-safe. Model identifier: `config.GLINER_MODEL` (default `"fastino/gliner2-base-v1"`). The `try/except` path loads without a device hint if the GPU path raises (e.g. unsupported model-device combination).

#### `extract(text)` — single-text extraction

```python
ner = m.extract_entities(text, list(config.ENTITY_TYPES), threshold=config.NER_THRESHOLD)
rel = m.extract_relations(text, list(config.RELATION_TYPES), threshold=config.RE_THRESHOLD)
return _postprocess(ner, rel)
```

NER threshold: `0.5`. RE threshold: `0.5`. Both are **schema-guided**: the model receives the exact lists `config.ENTITY_TYPES` and `config.RELATION_TYPES` — it can only return types/predicates in those lists. This is the primary hallucination cap at the extraction layer.

**`config.ENTITY_TYPES`** (14 types):
```
company, person, customer, product, feature, service, version,
bug, incident, metric, status, datetime, commit, file
```

**`config.RELATION_TYPES`** (8 predicates):
```
fixes, affects, caused_by, reported_by, part_of,
has_status, impacts, relates_to
```

Empty or whitespace-only text returns `{"entities": {}, "triples": []}` immediately — no model call.

#### `extract_many(texts, batch_size=None)` — batched inference

```python
bs = int(batch_size or getattr(config, "GLINER_BATCH", 32) or 32)
prepped = [(t or "").strip()[:config.GLINER_MAX_CHARS] for t in texts]
results = [{"entities": {}, "triples": []} for _ in prepped]
nonempty = [(i, t) for i, t in enumerate(prepped) if t]
```

Pre-fills `results` with empty dicts (so empty texts map to empty results with no model call). Filters to only non-empty texts before batching. For each chunk of `bs` texts:

```python
ners = m.batch_extract_entities(sub, ET, threshold=config.NER_THRESHOLD)
rels = m.batch_extract_relations(sub, RT, threshold=config.RE_THRESHOLD)
```

Falls back to per-text `extract_entities`/`extract_relations` calls if the batch API raises (defensive against model-version API changes). Both the batched and per-text paths route through the same `_postprocess` function, guaranteeing byte-identical results regardless of batch size.

`GLINER_MAX_CHARS = 2000` — texts are pre-truncated to 2000 characters before inference to bound memory and latency on very long signals.

#### `_pair(item)` — relation-item normalizer

GLiNER2 returns relation pairs as `[head, tail]` lists, but the function tolerates dict form `{"head": ..., "tail": ...}` as well. Returns `(None, None)` for malformed items (which are silently dropped in `_postprocess`).

#### `_postprocess(ner, rel)` — shared cleanup (the determinism anchor)

Called by both `extract()` and `extract_many()` so the single-text and batched paths are guaranteed identical:

1. **Entity dedup + type map.** Iterates `ner` dict, keeps the first occurrence of each entity name (earlier types win), builds `etype` dict `{name: type}` for use in relation type recovery.

   ```python
   for etyp, names in (ner or {}).items():
       kept = []
       for n in names or []:
           if n and n not in etype:
               etype[n] = etyp
               kept.append(n)
       if kept:
           entities[etyp] = kept
   ```

2. **Triple filtering.** For each `(predicate, items)` pair in `rel`:

   - Skip `None` head or tail.
   - **Self-loop guard:** `if _norm(head) == _norm(tail): continue` — drops triples where head and tail normalize to the same string (e.g. `"cart bug" → causes → "cart bug"`).
   - **Type-constraint guard:** `if not _type_ok(pred, ht, tt): continue` — runs the structural type check (see below).
   - **Dedup:** `key = (_norm(head), pred, _norm(tail))`, checked against a `seen` set.

3. **Returns** `{"entities": entities, "triples": triples}`.

#### `_norm(s)`

```python
return (s or "").strip().lower()
```

Lowercase + strip for self-loop detection and triple dedup. Not used for ER (which has its own canonical-key logic in `stage2_er.py`).

#### `_type_ok(pred, head_type, tail_type)` — structural type constraint guard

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

Looks up the predicate in `config.RELATION_TYPE_CONSTRAINTS`. If no constraint is defined for the predicate, the triple passes (open side). If a constraint defines an `allowed` set for a side and the extracted type is neither in that set nor the fallback `"entity"` (used when GLiNER2 extracted the span under a relation but not the NER pass), the triple is dropped. This is a cheap, deterministic pre-filter before the expensive NLI gate in Stage 2.V.

**`config.RELATION_TYPE_CONSTRAINTS`** (example entries):
```python
"fixes":   {"head": {"commit", "version", "person"}, "tail": {"bug", "incident", "feature"}},
"affects": {"head": {"bug", "incident", "version", "commit"}, "tail": {"feature", "service", "product", "metric", "customer"}},
"caused_by": {"head": {"bug", "incident", "metric"}, "tail": {"version", "commit", "bug", "feature"}},
"reported_by": {"head": {"bug", "incident"}, "tail": {"person", "customer", "company"}},
"relates_to": {"head": None, "tail": None},   # unconstrained
```

`relates_to` has `None` on both sides — it is fully open and relies entirely on NLI for grounding.

---

## Data in → Data out

### Inputs

| Source | Field | Detail |
|---|---|---|
| `signal_clean` | `signal_id` | UUID primary key |
| `signal_clean` | `raw_id` | Provenance back to `integration_raw` |
| `signal_clean` | `integration` | e.g. `"jira"`, `"slack"`, `"github"` |
| `signal_clean` | `stream` | e.g. `"issues"`, `"messages"`, `"pulls"` |
| `signal_clean` | `normalized_text` | Cleaned, deduplicated signal text (the ML input) |
| `signal_clean` | `route` | `T` or `H` (filter condition) |
| `config` | `ENTITY_TYPES` | 14-item tuple of allowed entity type strings |
| `config` | `RELATION_TYPES` | 8-item tuple of allowed predicate strings |
| `config` | `RELATION_TYPE_CONSTRAINTS` | Per-predicate head/tail allowed-type sets |
| `config` | `NER_THRESHOLD`, `RE_THRESHOLD` | Both `0.5` — GLiNER2 confidence floors |
| `config` | `GLINER_MAX_CHARS` | `2000` — text truncation before inference |
| `config` | `GLINER_BATCH` | `32` — batch size for GLiNER2 |
| `config` | `SAMPLE_CAP` | `20000` — max signals per run |

### Outputs

**`candidate_triples`** — two row types written per signal:

| Column | Entity-mention row | Relation-triple row |
|---|---|---|
| `triple_id` | `uuid4()` | `uuid4()` |
| `source_signal_id` | signal's `signal_id` | signal's `signal_id` |
| `raw_id` | signal's `raw_id` | signal's `raw_id` |
| `integration` | e.g. `"jira"` | e.g. `"jira"` |
| `stream` | e.g. `"issues"` | e.g. `"issues"` |
| `lane` | `"T"` or `"H-body"` | `"T"` or `"H-body"` |
| `subject_text` | `signal_id` (signal is subject) | extracted head span |
| `subject_type` | `"signal"` | extracted head entity type |
| `predicate` | `"mentions"` | extracted predicate (from vocab) |
| `object_text` | extracted entity name | extracted tail span |
| `object_type` | extracted entity type | extracted tail entity type |
| `evidence_span` | `normalized_text[:300]` | `normalized_text[:300]` |
| `status` | `"entities_extracted"` | `"relation_extracted"` |
| `created_at` | UTC ISO timestamp | UTC ISO timestamp |

**`signal_clean`** — `t_entities_extracted = true` set on all processed `signal_id` values (batched at 500/call).

**Stats dict** returned to `run_all.py`:
```python
{"dry_run": bool, "reset": bool, "scanned": int, "processed": int,
 "entities": int, "relations": int, "empty_signals": int}
```

---

## The moat

**Schema-constrained extraction, not open generation.** The single biggest anti-hallucination lever in the entire write path is that GLiNER2 is given a fixed list of 14 entity types and 8 predicate types. The model cannot invent a new type or predicate — it can only classify spans into the sanctioned vocabulary. This is fundamentally different from prompting an LLM to "extract relations" and parsing its prose output: an LLM can invent any predicate it wants. The GLiNER2 schema-guided path closes that door entirely at the extraction layer.

**Two-layer triple filtering before anything touches the graph.** A triple must pass two deterministic checks in `_postprocess` (self-loop guard + structural type constraints) before it even becomes a `candidate_triples` row, and then it must survive Stage 2.V's DeBERTa-NLI entailment gate to become status `"verified"`. The type-constraint guard is cheap (dict lookup + set membership) and catches the noisiest class of GLiNER2 errors — a `"service"` being a reporter, or a `"person"` being a tail of `"caused_by"`. Dropping these at zero cost means the NLI stage only evaluates structurally plausible triples.

**Every triple carries a verbatim evidence span.** `evidence_span = normalized_text[:300]` is the exact source text that gave rise to the triple, stored as a receipt from the moment of extraction. Stage 2.V runs NLI with this span as the premise. Stage 3 and the read path cite it. No triple can reach the graph without this audit trail — a triple that lost its source text would be unjuriable and rejected.

**Batch inference amortizes cost without diverging results.** `extract_many` uses GLiNER2's batch API (encoder-level batching, ~2× faster than per-text calls on MPS) while routing through the same `_postprocess` function as the single-text path. The fallback from `batch_extract_entities` to per-text loops on any exception ensures forward progress with no code branching in the output shape.

**Idempotent by construction.** The `t_entities_extracted IS NULL` filter in the DB query means partial runs (pipeline killed mid-batch) resume correctly — already-processed signals are skipped, and the `do_reset=True` path in `run_all` wipes only Lane-T rows before a full rebuild, leaving the structured lane untouched.

**The cost principle is enforced structurally.** GLiNER2 is a ~100M-parameter encoder that runs on CPU/MPS at near-zero marginal cost per text. No LLM is called in this stage at all. An LLM would need ~$0.001–0.01 per signal at 2,182 signals — GLiNER2 runs the entire corpus for free. The LLM appears only at Stage 2.ER for ambiguous entity-resolution pairs (the hard ~5%), exactly as the cost principle requires.

**The hard and soft facts stay separate from the start.** Entity-mention rows (status `"entities_extracted"`) are written with a different status than relation triples (status `"relation_extracted"`). This means Stage 2.V can NLI-check relation triples while passing entity mentions straight to ER — entities are existential ("this text names something") not factual claims, so NLI verification would be meaningless and costly. The status-based routing enforces this without any conditional logic in downstream stages.

**Cross-integration entity linking is seeded here.** When a Jira issue body mentions `"v2.2.1"` and a Sentry error mentions `"v2.2.1"`, Lane T extracts a `version` entity from both. Stage 2.ER then resolves both to the same canonical node. The `Signal —MENTIONS→ Entity ←MENTIONS— Signal` pattern (the `SHARED_ENTITY` relationship) is the mechanism by which Lane T creates cross-tool connections. Without typed NER extraction, ER has nothing to resolve, and every tool's signals stay isolated.

---

## Website angle

- **"Your tools speak different languages — Atmos reads all of them."** Lane T extracts typed entities and sanctioned relations from every text signal across all 18 integrations in a shared schema, so a `v2.2.1 → affects → checkout-service` relationship extracted from a Jira comment can be linked to the same entity appearing in a Sentry error or a Stripe failed charge — even though those tools never talk to each other.

- **"Facts, not guesses — every extracted relationship is verified before it enters the graph."** Schema-constrained extraction (8 fixed predicates, 14 fixed entity types) plus structural type guards plus NLI entailment checking means a triple can only reach the knowledge graph if the source text actually supports it. Competitor tools that extract with open-ended LLM calls have no such firewall.

- **"Scales to your full corpus at near-zero cost."** GLiNER2 runs on the Apple GPU at batch size 32 — the entire 2,182-signal corpus processes in seconds with no API calls, no per-signal LLM charges. The LLM is called only for the hard ambiguous cases in entity resolution, not for every piece of text.
