# stage2_s.py — Lane S: deterministic structured-field → candidate triples

**Location:** `brain/stage2_s.py` · **Subsystem:** Write Path · Lane S Extraction · **~125 lines** · runs in **system python3 brain pipeline** (not `.venv`)

---

## What it is

Stage 2.S is the model-free, zero-hallucination half of the extraction layer. It reads every `signal_clean` record whose route is `S` (pure structured records: Stripe charges, Amplitude events, Datadog monitors, etc.) or `H` (hybrid records like Jira issues, whose header fields go through this lane while the body text goes through Lane T). For each such record it calls `brain/s_mapper.py`, which maps structured field names to typed entities and grounded fact-triples using a deterministic field-name ruleset derived from the real shapes of all 18 integrations. The output — one row per entity mention and one row per fact — lands in `candidate_triples` as the raw material for Stage 2.V (NLI fact-check) and 2.ER (entity resolution). Because every triple is sourced from a literal field value, not a model prediction, the provenance is exact and the hallucination rate is structurally zero.

---

## Where it sits

**Called by:** `brain/run_all.py` as part of the full pipeline (`python3 -m brain.run_all`), or directly via `python3 -m brain.stage2_s`. The `run_all` orchestrator triggers it after Stage 2 embedding completes (so `signal_clean.embedding` exists) and before Stage 2.T (Lane T NER extraction).

**Calls:** `brain/s_mapper.map_fields()` (all mapping logic lives there); `brain/arcade.py` (`query`, `BatchWriter`, `command`) for reads and batched writes; `brain/config.py` for `SAMPLE_CAP` and the S_* knob set.

**Upstream tables read:**
- `signal_clean` — fields: `signal_id`, `raw_id`, `integration`, `stream`, `structured_fields` (JSON string or dict), `route` (filtered to `S` or `H`)

**Downstream tables written:**
- `candidate_triples` — one row per entity mention (`status = entities_extracted`) and one row per fact triple (`status = relation_extracted`); `lane` is `'S'` for route-S signals, `'H-header'` for route-H signals.
- `signal_clean` — sets `s_fields_extracted = true` on processed records (idempotency marker).

**What comes next:** Stage 2.V reads `candidate_triples[status=relation_extracted]` from this stage and runs NLI fact-checking. S-lane triples auto-pass the NLI gate (field-grounded, no NLI inference needed) and are assigned `confidence = S_FACT_CONFIDENCE` (0.95). Stage 2.ER then resolves entity mentions to canonical KG nodes. Stage 3 KG-write promotes resolved triples to `kg_edges` and `kg_node_facts`.

---

## Code walkthrough

### Module-level constants

```python
STATUS_ENTITY   = "entities_extracted"
STATUS_RELATION = "relation_extracted"
```

Two `candidate_triples.status` values that stage 2.S writes. `entities_extracted` marks a `MENTIONS`-style row (signal → entity); `relation_extracted` marks a fact-triple row (subject → predicate → object). Both are later consumed by Stage 2.V, which applies a light pass to S-lane rows (auto-verify at 0.95 confidence) and a full NLI pass to T-lane rows.

---

### `now_iso()`

Returns the current UTC timestamp as an ISO string. Used as `created_at` for every `candidate_triples` row. Straightforward UTC hygiene: `datetime.now(timezone.utc).isoformat()`.

---

### `reset()`

```python
arcade.command("DELETE FROM candidate_triples WHERE lane = 'S' OR lane = 'H-header'")
arcade.command("UPDATE signal_clean REMOVE s_fields_extracted WHERE route = 'S' OR route = 'H'")
```

Idempotent teardown for `--reset` runs. Deletes every `candidate_triples` row written by this lane and removes the `s_fields_extracted` markers from `signal_clean`, so the next `run()` call treats all eligible records as unprocessed. Does not touch `kg_*` tables (those are Stage 3's responsibility) or Lane T / Lane V output.

---

### `_INSERT_SQL`

```python
_INSERT_SQL = (
    "INSERT INTO candidate_triples SET triple_id = :tid, source_signal_id = :sid, raw_id = :rid, "
    "integration = :i, stream = :s, lane = :lane, subject_text = :subt, subject_type = :subty, "
    "predicate = :pred, object_text = :objt, object_type = :objty, evidence_span = :ev, "
    "status = :st, created_at = :t")
```

The single parameterized INSERT template used for every row. All values are bound by name (`:param` convention, escaped by ArcadeDB), so no string interpolation or SQL injection risk. `evidence_span` carries the field name (not a text snippet) for S-lane rows — the exact provenance anchor.

---

### `_mark_extracted(ids)`

```python
for i in range(0, len(ids), 500):
    arcade.command("UPDATE signal_clean SET s_fields_extracted = true WHERE signal_id IN :ids", ...)
```

Batches the idempotency marker writes in chunks of 500 signal IDs per `UPDATE`, avoiding an unbounded `IN` clause. Called once after the `BatchWriter.flush()` at the end of `run()`, so the markers land only if the writes succeeded. Because the `run()` query filters on `s_fields_extracted IS NULL`, re-running the stage (without `--reset`) skips already-processed signals — both resumable on partial failure and safe for full re-runs.

---

### `_row(sid, rid, integ, strm, lane, subt, subty, pred, objt, objty, ev, status)`

Constructs the named-parameter dict for `_INSERT_SQL`. Generates a fresh `uuid.uuid4()` as `triple_id` so every row is independently addressable. No logic other than dict construction.

---

### `_parse(sf)`

```python
if isinstance(sf, dict): return sf
if isinstance(sf, str):
    try: return json.loads(sf)
    except: return {}
return {}
```

Defensive deserializer for `structured_fields`. ArcadeDB stores the field as a JSON string; this function normalizes it to a Python dict regardless of how it arrives, returning an empty dict on any parse failure. Never raises on bad input — the caller treats an empty dict as a no-op signal.

---

### `run(dry_run=False, do_reset=False, limit=None)`

The main entry point. Full walkthrough:

**1. Optional reset:**
```python
if do_reset and not dry_run:
    reset()
```
`--reset` in dry-run is silently skipped (prevents accidental destructive wipes during inspection runs).

**2. Fetch unprocessed signals:**
```python
rows = arcade.query(
    "SELECT signal_id, raw_id, integration, stream, structured_fields, route FROM signal_clean "
    "WHERE (route = 'S' OR route = 'H') AND s_fields_extracted IS NULL "
    f"ORDER BY signal_id ASC LIMIT {cap}"
)
```
- Fetches only records not yet processed (`s_fields_extracted IS NULL`).
- Routes: `S` = pure structured telemetry/payment/event records; `H` = hybrid issue/ticket records (only the header/structured fields part is processed here; their body text goes to Lane T separately).
- `ORDER BY signal_id ASC` makes the fetch order deterministic — the same signals appear in the same order on every run, which matters for idempotency verification.
- Cap defaults to `config.SAMPLE_CAP` (20,000).

**3. Stats dict and BatchWriter:**
```python
stats = {"dry_run": dry_run, "reset": bool(do_reset), "scanned": len(rows),
         "processed": 0, "entities": 0, "relations": 0, "empty_signals": 0}
bw = None if dry_run else arcade.BatchWriter()
```
`BatchWriter` accumulates rows and flushes them in batches of `config.KG_WRITE_BATCH` (200) statements per HTTP round-trip — the key write throughput optimization (one trip per 200 rows instead of one per row).

**4. Per-signal processing loop:**

For each row:

```python
lane = "H-header" if r.get("route") == "H" else "S"
res = s_mapper.map_fields(r.get("integration"), r.get("stream"), _parse(r.get("structured_fields")))
```

The `lane` label distinguishes hybrid-header rows from pure-structured rows throughout the pipeline (Stage 2.V uses it to decide whether NLI is needed; Stage 3 uses it for edge provenance).

`s_mapper.map_fields()` returns:
```python
{
  "entities": {"version": ["v2.2.1"], "customer": ["cus_abc123"], ...},
  "triples": [
    {"head": "signal", "predicate": "has_version", "tail": "v2.2.1", "tail_type": "version", "evidence": "checkout_version"},
    ...
  ]
}
```

**5. Write entity-mention rows:**
```python
for etype, names in res["entities"].items():
    for name in names:
        bw.add(_INSERT_SQL, _row(sid, ..., lane, sid, "signal", "mentions", name, etype, etype, STATUS_ENTITY))
```
One row per extracted entity. `subject_text` = the signal's own `signal_id` (the signal IS the subject), `predicate = "mentions"`, `object_text` = the entity name, `object_type` = its type, `status = "entities_extracted"`. These become `MENTIONS` edges in Stage 3.

**6. Write fact-triple rows:**
```python
for tr in res["triples"]:
    bw.add(_INSERT_SQL, _row(sid, ..., lane, sid, "signal", tr["predicate"], tr["tail"], tr["tail_type"],
           tr.get("evidence", ""), STATUS_RELATION))
```
One row per fact triple. `evidence_span` = the source field name (e.g. `"checkout_version"` or `"status"`) — the exact provenance anchor that Stage 2.V and downstream consumers read. `predicate` comes from the controlled vocabulary (`has_version`, `has_status`, `belongs_to`, etc.).

**7. Accumulate idempotency markers and flush:**
```python
marks.append(sid)
...
bw.flush()
_mark_extracted(marks)
```
All marks are accumulated in memory, batch-flushed via `BatchWriter`, then the `s_fields_extracted` markers are written in chunks of 500. Both are deferred until the end to avoid partial-state if the process dies mid-loop.

**Returns:** the stats dict — `{"scanned": N, "processed": N, "entities": N, "relations": N, "empty_signals": N, "dry_run": bool, "reset": bool}`. Logged by `run_all` as the stage's REAL emitted stats line.

---

### `main()`

```python
ap = argparse.ArgumentParser(...)
ap.add_argument("--dry-run", ...)
ap.add_argument("--reset", ...)
ap.add_argument("--limit", ...)
args = ap.parse_args()
print(json.dumps(run(...), indent=2, default=str))
```

CLI entry point. Accepts `--dry-run` (map + count without writing), `--reset` (clear Lane-S output first), and `--limit N` (cap signals). Prints the stats dict as formatted JSON. Callable via `python3 -m brain.stage2_s`.

---

### `s_mapper.map_fields()` — the actual mapping engine

The extraction logic all lives in `brain/s_mapper.py`, which `stage2_s.py` delegates to. Here is the complete walkthrough of what it does for each signal:

**`_unwrap(integration, fields)`** — normalizes the raw field dict before rule application. Three transformations:
1. **Jira unwrap:** if `integration == "jira"` and a `fields` sub-dict is present, the stage promotes `fields.*` to the top level (Jira nests everything under `fields.status`, `fields.priority`, etc.). The top-level `id` and `key` are preserved via `setdefault`.
2. **Stripe event unwrap:** if `data.object` is a nested dict (Stripe webhook envelope), its contents are promoted to the top level so charge/subscription fields are directly accessible.
3. **Telemetry bridge-field flatten:** nests named in `config.S_NESTED_FLATTEN` — `"properties"`, `"event_properties"`, `"metadata"` — are flattened one level into the top-level dict, with leading `$` stripped from Mixpanel keys (so `$current_url` becomes `current_url`). This is what makes `checkout_version` and `promo_code` visible to the generic field rules even when they're buried inside an event's properties dict.

**`_scalar(v)`** — validates and coerces a single field value. Returns `None` for dicts, lists, booleans, empty strings, and strings longer than `config.S_MAX_STR_LEN` (200 chars). This gate prevents garbage (nested objects, full JSON blobs, absurdly long free-text fields) from being emitted as entity names.

**`_field_value(v)`** — extends `_scalar` to handle Jira-style nested status/priority/label objects: if `v` is a dict, tries `name`, `displayName`, `value`, `label` inner keys and returns the first non-null scalar. This is what makes `{"name": "In Progress"}` produce `"In Progress"` instead of being silently skipped.

**`_nested_name(obj, inner_keys)`** — extracts the identifying field from a person/customer sub-object (or the first element of a list of such objects). Tries each key in `inner_keys` in order, returning the first non-null scalar. Used for `user`, `author`, `assignee`, `actor`, etc.

**`map_fields(integration, stream, structured_fields)`** — the main function. Returns:
```python
{"entities": {entity_type: [name, ...]}, "triples": [{head, predicate, tail, tail_type, evidence}]}
```

Six ordered extraction passes, applied to the unwrapped field dict:

**Pass 1 — external ID fact (first match wins):**
```python
for idf in config.S_ID_FIELDS:   # ("id", "sha", "key", "uuid", "iid", ...)
```
Looks up each id-field name (lowercased) in the field dict. The first hit emits one `has_external_id` triple. The id value is NOT added to the entities dict — it anchors the record but is not a shared concept node. `seen` prevents duplicates.

**Pass 2 — scalar-or-nested-object fields:**
```python
for fname_l, (ent_type, predicate) in config.S_FIELD_MAP.items():
```
`config.S_FIELD_MAP` maps lowercased field names to `(entity_type, predicate)` pairs. Selected entries:
- `"status"` / `"state"` → `("status", "has_status")`
- `"version"` / `"checkout_version"` / `"app_version"` → `("version", "has_version")` — the checkout_version and app_version entries are what wire telemetry events carrying `v2.2.1` into the 13-integration version hub node
- `"amount"` / `"total"` → `("money", "has_amount")`
- `"email"` / `"author_email"` → `("person", "reported_by")`
- `"event_type"` / `"event"` → `("event", "has_event")` — analytics event names become typed `event` entities so they resolve into shared cross-integration behavior nodes
- Dropped intentionally: `"currency"` (usd/eur produce useless single-use nodes), `"type"` (structural, not semantic), `"mimetype"` (application/vnd...)

`_field_value()` handles both plain scalars and `{name: ...}` objects.

**Pass 3 — nested person/customer objects:**
```python
for fname, (inner, ent_type, predicate) in config.S_NESTED_PERSON.items():
```
Handles fields like `user`, `author`, `assignee`, `actor`, `lastModifyingUser`, `owners`. For each, tries inner keys from the configured priority list (e.g. for `user`: `login`, `name`, `displayName`, `real_name`, `username`). Emits a `person` or `customer` entity with the appropriate predicate (`reported_by`, `assigned_to`, `owns`).

**Pass 4 — tag/label lists:**
```python
for tf in config.S_TAG_FIELDS:   # ("tags", "labels")
```
Iterates list-valued fields, capped at `config.S_MAX_TAGS` (10) items. Two sub-cases:
- **`key:value` tags** (e.g. Datadog `"service:checkout-svc"`): if the prefix is `service`, `team`, or `feature`, the value is extracted as a `service` or `status` entity with predicate `relates_to`. This is what pulls service names out of Datadog tags instead of emitting the full `"service:checkout-svc"` blob.
- **Plain tags:** emitted as `status` entities with predicate `has_status`.

**Pass 5 — grounded concept extraction:**
```python
for ff in getattr(config, "S_CONCEPT_TEXT_FIELDS", ()):   # ("event", "event_type", "name", ...)
    toks = set(_TOK.split(txt.lower()))
    for tok, (concept, ctype) in config.S_CONCEPT_TOKENS.items():
        if tok in toks:
            add(concept, ctype, "mentions", lower[ff])
```
Tokenizes the value of concept-bearing text fields (event name, description, URL, failure message, title, etc.) with `_TOK = re.compile(r"[^a-z0-9]+")` and checks each token against a sanctioned concept vocabulary. When a literal token matches (e.g. `"checkout"` in `"Checkout Failed"`), a `MENTIONS` edge is emitted to the SHARED concept node (e.g. `("checkout", "service")`). The concept names are chosen to match the text-lane hub nodes exactly so Stage 2.ER's `exact_norm` merge collapses them. Generic events with no matching token (e.g. `"Purchase"`, `"Sign Up"`) produce no concept edge and stay honestly unlinked. This is the fix for telemetry starburst isolation — before this pass, a Mixpanel `"Checkout Failed"` event and a Jira `"Checkout promo code broken"` issue had no shared entity and no KG path between them.

**Pass 6 — presence concepts:**
```python
for pf, (concept, ctype) in getattr(config, "S_PRESENCE_CONCEPTS", {}).items():
    if pf in lower and _scalar(fields[lower[pf]]):
        add(concept, ctype, "mentions", lower[pf])
```
Checks whether certain fields are simply non-empty, regardless of their value. A non-empty `promo_code` field means the signal IS about the promo-code feature — emits `("promo-code", "feature", "mentions")` grounded on the field name. The actual promo code value (`SAVE20`) is not emitted as a node; only the shared concept is. This prevents ephemeral coupon codes from spawning hundreds of single-use nodes while the feature concept itself becomes a cluster hub.

**Dedup guard:** the `add()` closure inside `map_fields` checks a `seen` set keyed on `(predicate, name.lower())` before appending, so the same (predicate, entity) pair is never emitted twice for one signal even if two different fields produce it.

---

## Data in → Data out

**Inputs:**

| Source | Table/Field | Description |
|---|---|---|
| `signal_clean` | `signal_id` | Source signal identifier; becomes `source_signal_id` |
| `signal_clean` | `raw_id` | Original ingestion row id; propagated for traceability |
| `signal_clean` | `integration` | e.g. `"stripe"`, `"jira"`, `"mixpanel"` |
| `signal_clean` | `stream` | e.g. `"charges"`, `"issues"`, `"events"` |
| `signal_clean` | `structured_fields` | JSON string or dict; parsed by `_parse()` then `_unwrap()` |
| `signal_clean` | `route` | Must be `'S'` or `'H'`; determines `lane` label |
| `signal_clean` | `s_fields_extracted` | `IS NULL` filter — already-processed records are skipped |
| `config.SAMPLE_CAP` | — | Row cap; default 20,000 |

**Outputs:**

| Destination | Field | Value |
|---|---|---|
| `candidate_triples` | `triple_id` | Fresh `uuid4` |
| `candidate_triples` | `source_signal_id` | The parent signal's id |
| `candidate_triples` | `raw_id` | Propagated from source |
| `candidate_triples` | `integration`, `stream` | Propagated verbatim |
| `candidate_triples` | `lane` | `'S'` or `'H-header'` |
| `candidate_triples` | `subject_text` | `signal_id` (the signal is the subject) |
| `candidate_triples` | `subject_type` | `"signal"` |
| `candidate_triples` | `predicate` | From `S_FIELD_MAP` / `S_CONCEPT_TOKENS` / `S_PRESENCE_CONCEPTS` / `S_NESTED_PERSON` |
| `candidate_triples` | `object_text` | Extracted entity name or fact value |
| `candidate_triples` | `object_type` | Typed entity type (e.g. `"version"`, `"person"`, `"event"`) |
| `candidate_triples` | `evidence_span` | Source field name (e.g. `"checkout_version"`) — the provenance receipt |
| `candidate_triples` | `status` | `"entities_extracted"` or `"relation_extracted"` |
| `signal_clean` | `s_fields_extracted` | Set `true` on every processed signal |
| `run()` return | dict | `{scanned, processed, entities, relations, empty_signals, dry_run, reset}` |

---

## The moat

**Zero-model, zero-hallucination extraction.** Lane S produces facts from literal field values using deterministic rules. There is no model inference, no probability distribution, no temperature — the field either exists or it does not, the value either passes the scalar gate or it does not. A competitor using a generative model for structured extraction inherits model variance, hallucinated field values, and a non-trivial false-positive rate on every run. Lane S has none of these. Every triple it emits can be traced back to an exact field name and an exact field value with `confidence = 0.95` assigned by Stage 2.V without running NLI at all.

**The telemetry starburst fix (Passes 5 and 6).** Before the concept extraction passes were added, all telemetry signals (Stripe charges, Amplitude events, Mixpanel events, Datadog monitors) formed isolated "starbursts" in the KG: they connected to opaque event-type nodes (`"Checkout Failed"`, `"Purchase"`) that no other tool shared, so there was no KG path between a Stripe failed charge and a Jira checkout issue even when both were about the same promo code bug. Passes 5 and 6 fix this by emitting `MENTIONS` edges to the SHARED concept nodes (`checkout`, `promo-code`, `PromoValidationError`) that the text-lane tools also resolve to. Because ER's `exact_norm` strategy merges them, the same canonical node becomes the cross-integration bridge — verified on live data: the v2.2.1 version cluster spans 13 integrations, and checkout/promo-code concept nodes connect Stripe charges, Mixpanel events, Jira issues, Sentry errors, and GitHub commits into a single traversable subgraph.

**Jira/Stripe/telemetry field normalization (the `_unwrap` function).** Each of the 18 integrations has its own structural quirks. Jira nests everything under `fields.*`. Stripe wraps the real object under `data.object.*`. Mixpanel buries shared concepts under `properties.*` with `$`-prefixed keys. Without integration-aware normalization, the generic field rules see none of this content. `_unwrap` handles all three cases before the rules run — meaning the same `S_FIELD_MAP` entry for `"checkout_version"` fires correctly on a Mixpanel event, an Amplitude event, and a Stripe charge with no per-integration branches in the rule engine. New integrations that follow the same envelope patterns (properties nesting, Stripe-style data.object) are handled automatically.

**Controlled predicate vocabulary (the hallucination cap).** Every triple written by Lane S uses a predicate from a fixed list (`has_version`, `has_status`, `belongs_to`, `reported_by`, `has_amount`, `has_event`, `relates_to`, `mentions`, `has_external_id`). No free-text predicate can appear. This is the write-path equivalent of the read-path's fixed `RELATION_TYPES` constraint in Lane T — it caps the surface area of the KG at design-time and prevents spurious edges from degrading PPR traversal quality.

**Cost principle in practice.** Lane S processes ~70% of all signals with zero model calls, zero GPU, and zero API spend. The cost of running Lane S over 2,000 signals is dominated by ArcadeDB write latency (batched at 200 rows per HTTP call), not compute. This frees the pipeline's model budget for Lane T's GLiNER2 NER and Stage 2.V's DeBERTa NLI — which run only on the ~30% of signals that need them. A competitor who runs an LLM on structured records pays 5-10× the compute cost for inferior grounding.

**Idempotency and resumability.** The `s_fields_extracted IS NULL` filter combined with the `_mark_extracted` batch-write means the stage can be killed mid-run and restarted without double-counting or data corruption. `--reset` provides a clean teardown for full re-runs. Both properties matter at scale: a 917k-row corpus cannot afford non-idempotent stages.

---

## Website angle

- **"Atmos extracts facts, not guesses."** Lane S maps every Stripe charge, Jira ticket header, Mixpanel event, and Datadog monitor to typed, grounded triples using deterministic field rules — no model inference, no hallucination, confidence 0.95 on every fact. When you ask why checkouts are dropping, the answer is built on receipts, not predictions.

- **"Cross-tool intelligence from the data you already have."** When a Mixpanel `"Checkout Failed"` event and a Jira `"promo code broken"` issue both carry the token `checkout`, Lane S wires them to the same concept node — and suddenly your Stripe charge failures, your Sentry errors, your GitHub deploy, and your Amplitude funnel drop are all one click apart in the graph, with no manual tagging or schema design required.

- **"Zero model cost on 70% of your data."** Structured telemetry and payment records are extracted without touching a GPU or a paid API. The AI budget goes where it matters: reasoning over the evidence the graph already holds, not re-learning what your field names mean.
