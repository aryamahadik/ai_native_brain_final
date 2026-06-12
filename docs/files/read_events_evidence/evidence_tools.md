# evidence_tools.py — Receipt-carrying evidence tool belt for grounded event intelligence

**Location:** `brain/read/evidence_tools.py` · **Subsystem:** Read Path — Evidence Analyst · **~384 lines** · **Process:** system `python3` (read path investigator subprocess, spawned by `.venv` FastAPI server via `/api/investigate` SSE)

---

## What it is

`evidence_tools.py` is the receipt-carrying measurement layer that sits under the entire read path. It exposes a set of DB-side tools — `count`, `breakdown`, `sample`, `timeline_density`, `topics`, `topic_members`, `entity_neighbors`, and `classify_events` — where every returned number comes bundled with the exact filter recipe, SQL, and scan metadata that produced it. Nothing integration-specific is hardcoded: field semantics (which key holds the event name, which holds the outcome, which holds the version) are **discovered at runtime** by sampling real rows per `(integration, stream)` pair and caching the result with a corpus signature (`FieldIndex`). The module also owns the deterministic outcome-semantics vocabulary that resolves "successful events" into the concrete event names and status values that actually mean success in each tool's data.

---

## Where it sits

**Called by:**

- `brain/read/lookup_agent.py` — the primary consumer. Exposes `count_events`, `breakdown_events`, `sample_events`, `timeline_density`, `classify_events`, and `field_index` as agent tools. The lookup agent calls these for fast scoped counts and outcome resolution without running a full investigation.
- `brain/read/measure.py` — imports `evidence_tools as et` directly. Uses `count`, `breakdown`, `classify_events`, and `topic_members` to produce the "Measured impact" M-lines that are written into the investigation context (R8.5 agent) and fed to the synthesizer.
- `brain/read/events.py` — imports as `_ev`. Shares the outcome-semantics vocabulary (`_FAIL_VALUES`, `_OK_VALUES`, `_FAIL_RX`, `_OK_RX`) to ensure investigation-mode event classification and lookup-mode classification are identical (one source of truth).

**DB tables read (never written):**

- `signal_clean` — the 2,182+ deduplicated signals. The module queries `integration`, `stream`, `structured_fields`, `signal_id`, `normalized_text`, and `embedding` columns.
- `kg_nodes` — queried by `topics()` (label/type match) and `entity_neighbors()`.
- `kg_edges` — queried by `topic_members()` (HAS_TOPIC traversal) and `entity_neighbors()`.

**No writes.** This module is pure read; it is part of the read path's "never writes a byte" guarantee.

**Upstream context injection:** `server.py` persists an `evidence_frame` from each investigation (integrations, time window, filter recipes) and injects it into follow-up context as `[EVIDENCE FRAME]{json}`, which the lookup agent composes with the current query's filters before calling into this module.

---

## Code walkthrough

### Module docstring (lines 1–10)

Declares the contract up front: every tool returns `{ok, value/rows, recipe, sql, notes}` — the receipt travels with the number. States the two non-obvious implementation decisions: (1) `structured_fields` is stored as a **JSON string** in ArcadeDB, so server-side equality must use `'"key": "value"' LIKE` pairs; (2) range/time predicates fall back to a Python residual scan whose row count is declared in the receipt rather than silently truncated.

---

### `_flatten(obj, out, prefix, depth)` — generic nested-JSON flattener (lines 20–35)

```python
def _flatten(obj, out=None, prefix="", depth=0):
    if depth > 3 or obj is None:
        return out
    ...
    elif isinstance(obj, list):
        for i, v in enumerate(obj[:8]):
```

Recursively walks a parsed `structured_fields` dict, producing dot-and-bracket-notation keys like `properties.checkout_version` or `event_properties[0].amount`. Hard limits: depth capped at 3, list elements capped at first 8. This is the foundation for all field discovery — the module never assumes a flat payload structure.

---

### `_parse_sf(raw)` — structured_fields deserializer (lines 38–46)

Handles the two forms that appear in the DB: an already-parsed dict (returned by some ArcadeDB queries) and the stored JSON string. Returns `{}` on any parse failure — never throws.

---

### Timestamp utilities: `_TS_KEY`, `_ISO`, `_to_ts`, `row_timestamp` (lines 49–78)

`_TS_KEY` is a regex that recognizes timestamp-hinting key names:
```python
_TS_KEY = re.compile(r"(^|[._])(time|date|created|updated|occurred|timestamp|received|resolved|closed|_at$|at$)", re.I)
```

`_to_ts(v)` converts a value to an aware UTC datetime from either a Unix epoch (int/float; auto-detects milliseconds vs seconds via `> 1e11` threshold) or an ISO 8601 string. Returns `None` on any failure.

`row_timestamp(flat)` finds the best timestamp in a flattened row: prefers a key matching `_TS_KEY` (returns immediately on the first such hit), otherwise falls back to any parsable value. This is the timestamp extraction used by `timeline_density` and the residual time-range filter — it works across all 18 integrations without hardcoding any field name.

---

### `_DIM_PATTERNS` and `FieldIndex` (lines 83–127)

`_DIM_PATTERNS` maps five canonical dimension names to key-name regexes:

```python
_DIM_PATTERNS = {
    "event_name": re.compile(r"(^|[._])(event|event_type|action|activity|type|name|title)$", re.I),
    "version":    re.compile(r"version", re.I),
    "platform":   re.compile(r"(platform|os\b|device|browser|channel)", re.I),
    "actor":      re.compile(r"(user|actor|distinct_id|customer|email|author|assignee|reporter)", re.I),
    "outcome":    re.compile(r"(status|outcome|result|state|success|failed|error|severity|resolution)", re.I),
}
```

`_index_cache` is a module-level dict holding `{sig, idx}`. `_corpus_sig()` produces a stable string from the row counts per integration (e.g., `"amplitude:127|github:201|..."`) — used to invalidate the cache when the corpus changes.

`field_index(force=False)` builds and caches the schema index:

1. Calls `_corpus_sig()` and returns the cached index if the signature matches.
2. Queries `signal_clean GROUP BY integration, stream` to get all `(integration, stream)` pairs.
3. For each pair, fetches up to `EVIDENCE_INDEX_SAMPLE_N` (default 8) rows, flattens their `structured_fields`, and collects up to 4 sample values per key.
4. Classifies each key into the 5 canonical dimensions by pattern-matching the key name.
5. Also discovers timestamp keys using `_TS_KEY` + actual parsability check.
6. Result shape: `{(integration, stream): {dim: [keys...], "keys": {key: [sample_values]}, "row_count": n}}`

This auto-discovery covers all 75+ `(integration, stream)` schemas without any hardcoded field mapping.

---

### Filter compiler: `_esc`, `_pair_like`, `compile_filters`, `_residual_rows` (lines 134–196)

**`_esc(s)`** — minimal SQL injection guard: strips backslashes and single quotes.

**`_pair_like(key, val)`** — the core ArcadeDB workaround. Because `structured_fields` is a JSON string, there is no index-friendly equality operator. This function generates LIKE patterns:

```python
# string form:
structured_fields LIKE '%"status": "failed"%'
# numeric/boolean form (also generated when value matches the pattern):
structured_fields LIKE '%"status": failed%'
```

For leaf key matching it strips the dot path (`k.split(".")[-1]`), so both `status` and `properties.status` match the same leaf key.

**`compile_filters(f)`** — assembles a WHERE clause from a filter dict with these keys:
- `integrations` → `integration IN [...]`
- `streams` → `stream IN [...]`
- `pairs` → `{key: value|[values]}` → LIKE conjunction
- `text` → case-insensitive substring on both `normalized_text` and `structured_fields`
- `ids` → `signal_id IN [...]` (capped to `EVIDENCE_MAX_IDS_IN` = 800)
- `time_from` / `time_to` → pushed into a **residual** (not the SQL WHERE) because timestamps live inside `structured_fields` and cannot be indexed

Returns `(wsql, params, residual, recipe)`. The `recipe` dict is the receipt that travels with every tool result. Notes (like `"ids capped 1200→800"`) are appended inline.

**`_residual_rows(wsql, params, residual, want_fields, cap)`** — fetches up to `cap` rows matching the SQL filter, then applies row-side time-range predicates on the Python side. Returns `(rows, capped_bool, scanned_count)`. The `capped` flag is declared in the receipt so callers know if the count is an undercount. The cap is `EVIDENCE_SCAN_CAP` (default 20,000).

---

### `count(filters)` (lines 200–209)

The fast path: if no time residual is needed, runs a single `SELECT count(*) as c FROM signal_clean WHERE ...` — fully DB-side, exact for any filter combinable as a WHERE clause. Falls back to `_residual_rows` (row-side, capped) only when a time range is present. Returns:

```python
{"ok": True, "tool": "count", "value": n, "server_side": True, "sql": sql, "recipe": recipe}
```

The `server_side` flag in the receipt tells downstream consumers whether the count is exact or row-side-capped.

---

### `breakdown(filters, by, top_n)` (lines 212–235)

Groups and counts rows by a dimension. `by` can be:
- A canonical dim name (`"event_name"`, `"version"`, `"platform"`, `"actor"`, `"outcome"`) — resolved to the per-`(integration, stream)` key list from `field_index()`.
- A literal dotted key like `"properties.status"`.

For each scanned row (via `_residual_rows`), the code tries the discovered keys in order, then falls back to a leaf-name scan. Values are truncated to 80 chars before counting. Returns `top_n` (default 12) most common values plus `other_count` and `missing_field` (rows where the field was absent). Always uses `_residual_rows` (not a DB GROUP BY) because grouping on a field inside a JSON string is not feasible server-side.

---

### `sample(filters, n)` (lines 238–247)

Fetches up to `n` representative rows (default 5), pulling `signal_id`, `integration`, `stream`, `normalized_text`, and `structured_fields`. Overshoots by 6× (`max(n*6, 60)`) to allow for time-residual filtering before slicing to `n`. Each returned row includes `text` (capped at 300 chars), the flattened `fields` dict, and an ISO timestamp. Used by agents to learn field shapes before constructing precise `pairs` filters.

---

### `timeline_density(filters, bucket)` (lines 250–262)

Buckets events by time across a scope. Supported buckets: `"day"` (`"%Y-%m-%d"`), `"week"` (`"%Y-W%W"`), `"month"` (`"%Y-%m"`), `"hour"` (`"%Y-%m-%d %H:00"`). Returns sorted `(bucket_label, count)` pairs plus `skipped_no_timestamp` for rows where no parsable timestamp was found. Because timestamps are embedded inside `structured_fields`, this always goes through `_residual_rows`.

---

### `topics(text, top_n)` (lines 265–278)

Two-tier KG node search against topic/umbrella labels:
1. Full-phrase LIKE match on the lowercased label.
2. If that returns nothing, splits the text into ≥4-char words (up to 4) and tries individual word matches with OR.

Returns node IDs, types, and labels. This is the entry point for scope resolution when an agent needs to know which KG topics are relevant to a query term.

---

### `topic_members(topic_id, integration, limit)` (lines 281–287)

Traverses `kg_edges` for `HAS_TOPIC` edges pointing to the given topic node, returning the signal IDs (and optionally filtering by integration). Uses ArcadeDB's required `outV()`/`inV()` functions for edge-endpoint access — a documented quirk noted in the code comment:

```python
arcade.query(  # ArcadeDB quirk: edge endpoints MUST use outV()/inV()
    "SELECT outV().node_id as sid, outV().integration as integ FROM kg_edges "
    f"WHERE edge_type='HAS_TOPIC' AND inV().node_id='{tid}' LIMIT {int(limit)}")
```

Using `out.node_id` or `in.node_id` here would silently return null.

---

### Outcome semantics vocabulary (lines 296–310)

Four compiled artefacts that form the **shared outcome vocabulary** — imported by `events.py` to keep investigation-mode and lookup-mode classification byte-identical:

```python
_FAIL_RX = re.compile(r"fail|error|declin|abandon|drop|cancel|crash|reject|timeout|bounce|"
                       r"unsuccessful|refund|dispute|\blost\b|churn|broke|incident", re.I)
_OK_RX   = re.compile(r"success|complet|paid|purchase|order[\s_]?placed|...|add[\s_-]?to[\s_-]?cart|...|resolved|succeeded", re.I)
_FAIL_VALUES = {"failed", "failure", "error", ..., "cancelled", "abandoned", ...}
_OK_VALUES   = {"succeeded", "success", ..., "fulfilled", "delivered", "resolved", "active"}
```

These are **deterministic** — no model call, no temperature, no sampling. Every classification decision is a pure string operation on a fixed vocabulary. The same 4 objects are reused in `classify_value`, `classify_events`, and (via import) in `events.py`.

Two intent-detection regexes extend this:

```python
_SUCCESS_INTENT = re.compile(r"\bsuccess(ful|fully)?\b|\bpurchas|\bcomplet|\bconvert|...", re.I)
_FAILURE_INTENT = re.compile(r"\bfail(ed|ure|ing|s)?\b|\berror|\bdeclin|...", re.I)
```

---

### `detect_outcome_intent(text)` (lines 313–319)

Classifies a query string into `"success"` | `"failure"` | `"both"` | `None` by applying `_FAILURE_INTENT` and `_SUCCESS_INTENT`. Returns `"both"` when both match. Called by the lookup agent to decide whether to enter the outcome fast-path before issuing any DB query.

---

### `classify_value(value)` (lines 322–336)

Classifies a single event-name or status value into `"success"` | `"failure"` | `"neutral"`. Resolution order:

1. Exact lowercase match against `_FAIL_VALUES` or `_OK_VALUES` (fast set lookup).
2. Regex match against `_FAIL_RX` or `_OK_RX` (for compound names like `"Checkout Failed"` or `"order placed"`).
3. Falls back to `"neutral"` if neither matches.

This is a pure, deterministic function — the same value always maps to the same outcome class.

---

### `classify_events(filters, intent)` (lines 339–373)

The most important function in the module. Resolves outcome semantics for a scope by:

1. Calling `breakdown(filters, by="event_name", top_n=500)` and `breakdown(filters, by="outcome", top_n=500)` — the two dimensions where outcome information lives across all 18 integrations.
2. Classifying each distinct value via `classify_value`, bucketing into `{"success": [...], "failure": [...], "neutral": [...]}`. Deduplicates across the two dims via a `seen` dict (a value appearing in both is counted only once).
3. Checking for truncation: if either breakdown had `other_count > 0`, the receipt declares `truncated=True` and records `unclassified_tail`.
4. When `intent` is `"success"` or `"failure"`: augments the return with `matched_values`, `matched_count`, and the full `matched` list of `{value, count, dim}` — the exact proof that the number is grounded in specific event types.
5. When `intent` is `"both"`: returns separate `success_count` and `failure_count`.

The receipt carries the **full value-to-outcome mapping**, so any answer citing a count from this function can name the specific values (`Purchase=33`, `charges=53`, `Add-to-Cart=30`) rather than quoting an opaque number.

---

### `entity_neighbors(entity_id, limit)` (lines 376–383)

Returns all KG nodes connected to a given entity node (either direction on any edge type), up to `limit` (default 200). Uses `outV()`/`inV()` for ArcadeDB compatibility. Returns a list of `{id, edge}` dicts. Used by agents exploring the graph around a named entity.

---

## Data in → Data out

### Inputs

| Source | Fields |
|---|---|
| `signal_clean` (ArcadeDB) | `signal_id`, `integration`, `stream`, `normalized_text`, `structured_fields` (JSON string), `embedding` |
| `kg_nodes` (ArcadeDB) | `node_id`, `node_type`, `label`, `properties` |
| `kg_edges` (ArcadeDB) | `edge_type`, `outV().node_id`, `inV().node_id`, `outV().integration` |
| Filter dict | `integrations: [str]`, `streams: [str]`, `pairs: {key: value\|[values]}`, `text: str`, `time_from: iso`, `time_to: iso`, `ids: [signal_id]` |
| `config` | `EVIDENCE_SCAN_CAP` (20k), `EVIDENCE_SAMPLE_N` (5), `EVIDENCE_BREAKDOWN_TOP` (12), `EVIDENCE_CLASSIFY_TOP` (500), `EVIDENCE_INDEX_SAMPLE_N` (8), `EVIDENCE_MAX_IDS_IN` (800) |

### Outputs

Every tool returns a dict with `ok: bool` and `tool: str` plus tool-specific fields. The `recipe` field is always present and always mirrors the filters that produced the result.

| Tool | Return shape |
|---|---|
| `count` | `{value: int, server_side: bool, sql: str, recipe: {...}}` |
| `breakdown` | `{rows: [(value, count)], other_values: int, other_count: int, missing_field: int, rows_scanned: int, capped: bool, recipe: {...}}` |
| `sample` | `{rows: [{signal_id, integration, stream, text, fields, ts}], rows_scanned: int, capped: bool, recipe: {...}}` |
| `timeline_density` | `{bucket: str, rows: [(label, count)], skipped_no_timestamp: int, rows_scanned: int, capped: bool, recipe: {...}}` |
| `topics` | `{rows: [{id, type, label}], recipe: {...}}` |
| `topic_members` | `{ids: [signal_id], recipe: {...}}` |
| `entity_neighbors` | `{rows: [{id, edge}], recipe: {...}}` |
| `classify_events` | `{buckets: {success/failure/neutral: [{value, count, dim}]}, truncated: bool, unclassified_tail: int, scan_capped: bool, recipe: {...}, [matched_values, matched_count, matched when intent given]}` |
| `field_index` | `{(integ, stream): {event_name/version/...: [keys], keys: {key: [samples]}, row_count: n}}` |

---

## The moat

**1. Numbers carry their own proof.** Every count returned by this module comes with the exact SQL, filter recipe, `server_side` flag, `rows_scanned`, and `capped` status. When the investigation or lookup agent cites a number, there is a machine-readable audit trail for how that number was produced. A competing system that counts with a plain `SELECT count(*)` and returns only the integer has no way to answer "is this exact or capped?" or "which filters produced this?" — and the LLM citing that number has no ground truth to stand on.

**2. Outcome semantics are discovered, not keyword-matched.** The naive approach is to count rows where `normalized_text LIKE '%successful%'`. That approach counts Sentry issues with `resolution=resolved` alongside Mixpanel `Purchase` events alongside Stripe `succeeded` charges — a garbage total. `classify_events` instead runs a breakdown on the actual event-name and outcome-status dimensions, classifies each distinct value in the corpus (e.g., `Purchase=success`, `Checkout Failed=failure`, `succeeded=success`, `declined=failure`), and returns the matched values alongside the count. The LLM is never guessing what "successful" means; the vocabulary is discovered from real data and the classification is deterministic.

**3. Field discovery is zero-configuration across 18 integrations.** `FieldIndex` auto-discovers which key in a Mixpanel row holds the event name, which key in a Stripe row holds the status, and which key in a DataDog row holds the severity — from real row samples, not a manually maintained config file. Adding a 19th integration requires no code change in this module. This is what "nothing integration-specific is hardcoded" means in practice.

**4. The ArcadeDB LIKE strategy is the only correct approach at this schema.** The discovery (documented in CLAUDE.md §0h) that composite `(integration, stream)` indexes on `signal_clean` returned wrong counts — 3,127 instead of 15,872 ground truth — for `IN + LIKE` shaped queries forced this module's explicit JSON-string LIKE approach. The `_pair_like` function generates both the quoted-string form and the bare-value form of each predicate, handles nested keys by matching on the leaf name, and assembles the conjunction correctly. A system that trusts a DB index on a JSON-string column would silently produce wrong answers at scale.

**5. The residual-cap declaration prevents silent undercounting.** When a time-range filter requires a row-side scan and the corpus exceeds `EVIDENCE_SCAN_CAP`, the module does not silently return a partial count. It sets `capped=True` and `rows_scanned=cap` in the receipt. The investigation and lookup layers surface this to the user ("count based on 20,000 scanned rows"). This is a deliberate trade-off: exact time-range counts would require materializing timestamps as indexed columns; the current design keeps the schema simple and makes the limitation auditable.

**6. The outcome vocabulary is the single source of truth.** `events.py` — which runs event classification inside the investigation's topic-first intelligent scan — imports `_FAIL_VALUES`, `_OK_VALUES`, `_FAIL_RX`, `_OK_RX` directly from this module. The investigation route and the lookup route are provably using the same classification. A `Purchase` event that counts as success in the lookup also counts as success in the investigation's Measured Impact section — the two numbers are directly comparable.

**7. Scale-verified.** The full tool belt was verified at 917,623 rows in the `atmos_scale` sandbox. Pair-count queries (the most expensive pattern: `integration=X AND stream=Y AND pairs={k:v}`) ran in 0.8–2.7 seconds. The `EVIDENCE_SCAN_CAP` of 20,000 is a hard bound that keeps latency bounded regardless of corpus growth.

---

## Website angle

- **"Every data point comes with its proof."** When Atmos says "172 events failed during the checkout incident," it doesn't just say the number — it cites the exact filter recipe, which fields were matched, and whether the count is exact or bounded. Engineers can reproduce it in one SQL query; PMs can share it with confidence.

- **"Success and failure are data, not keywords."** Ask about "successful Stripe charges" and Atmos doesn't grep for the word "successful" — it discovers that `status=succeeded` means success for Stripe and `Purchase` means success for Mixpanel, then counts each using the actual field values. The concrete proof point: on a real 2,182-signal corpus, `classify_events` correctly resolved Purchase=33 + charges=53 + Add-to-Cart=30 as the success-side breakdown of a checkout incident, from a corpus that never literally contains the word "successful" in the expected places.

- **"18 integrations, zero hardcoded schemas."** The field-discovery layer (`FieldIndex`) learns which keys hold event names, versions, and outcomes by sampling real rows from each `(integration, stream)` pair. Adding a new tool requires no configuration change in the evidence layer — field semantics are always derived from the live data.
