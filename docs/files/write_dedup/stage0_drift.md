# stage0_drift.py — Schema-drift + data-quality watchdog over raw integration payloads

**`brain/stage0_drift.py`** · Write Path · ~352 lines · system python3 brain pipeline (`python3 -m brain.stage0_drift` or invoked as the first stage in `brain/run_all`)

---

## What it is

Stage 0 is a side-channel sentinel that runs BEFORE any dedup or embedding touches the data. It
reads every raw payload in `integration_raw` and performs two independent checks: (1) it infers
the current JSON schema per `(integration, stream)` pair using GenSON and diffs it against a
stored baseline to find added fields, removed fields, and type changes; (2) it measures
`missing_percent` and `invalid_percent` on a fixed set of critical envelope fields and flags any
breach. Nothing is mutated — the watchdog only reads `integration_raw` and `schema_fingerprints`,
and writes structured alerts to `pipeline_alerts`. Every alert is deduplicated by content
signature so re-runs are safe and idempotent.

---

## Where it sits

**Upstream callers:**
- `brain/run_all.py` — the full write-path orchestrator invokes Stage 0 first, before the dedup
  cascade (Stages 1.1–1.4), embedding, or KG construction.
- CLI: `python3 -m brain.stage0_drift [--dry-run]`.

**DB reads:**
- `integration_raw` — all raw payloads (18 integrations); grouped by `(integration, stream)` for
  the pair enumeration, then sampled up to `config.SAMPLE_CAP` rows per pair for inference.
- `schema_fingerprints` — the stored baseline schemas, one row per `(integration, stream)`,
  keyed by `updated_at` so the most recently updated baseline wins on duplicates.

**DB writes:**
- `pipeline_alerts` — one row per new finding (alert_type ∈ {`schema_drift`, `data_quality`};
  deduplicated by SHA-256 content signature so identical open alerts are never double-written).

**Downstream:**
- Stage 0 findings are advisory — the rest of the pipeline (`stage1_exact`, `stage1_minhash`,
  `stage1_semantic`, `stage2_embed`, etc.) runs regardless of alert presence. Alerts surface to
  operators (or to the frontend's pipeline status panel) so field removals or mass-null spikes
  are visible before they silently corrupt the KG.

**No imports from the rest of `brain/`** besides `arcade` (the ArcadeDB HTTP client) and
`config` (thresholds). No ML models, no network calls to LLMs — pure Python + GenSON.

---

## Code walkthrough

### Module-level constants

```python
ALERT_SCHEMA_DRIFT = "schema_drift"
ALERT_DATA_QUALITY = "data_quality"

_SEV_RANK = {"low": 1, "medium": 2, "high": 3}
_KIND_SEVERITY = {
    "field_added":   "low",
    "type_widened":  "low",
    "field_removed": "high",
    "type_changed":  "high",
}
```

Four drift-finding kinds are recognized. `field_added` and `type_widened` (a type that now
permits MORE values, e.g. `string → [string, null]`) are low-severity — the pipeline can
absorb them. `field_removed` and `type_changed` (a type that now permits DIFFERENT values) are
high-severity — they can silently corrupt downstream extraction. The `_SEV_RANK` dict is used
throughout to compare severities numerically rather than with string comparisons.

---

### `now_iso()`

```python
def now_iso():
    return datetime.now(timezone.utc).isoformat()
```

Produces a UTC ISO-8601 timestamp used in every `pipeline_alerts` insert. Always UTC
(`timezone.utc`) so alert timestamps are unambiguous across environments.

---

### `infer_schema(objects)` — GenSON schema inference

```python
def infer_schema(objects):
    from genson import SchemaBuilder
    builder = SchemaBuilder()
    added = 0
    for obj in objects:
        if isinstance(obj, (dict, list)):
            builder.add_object(obj)
            added += 1
    if added == 0:
        return None
    return builder.to_schema()
```

Takes a list of raw payload dicts (or lists) and runs GenSON's `SchemaBuilder` over all of
them, accumulating a single merged JSON Schema. Non-dict/non-list values are silently skipped
(guards against null payloads). Returns `None` if no valid objects were found — the caller
checks for `None` and skips the drift comparison. The `genson` import is guarded at call time
with a descriptive `RuntimeError` so a missing package fails loudly, not silently.

---

### `_types(node)` — flatten type annotations

```python
def _types(node):
    out = set()
    t = node.get("type")
    if isinstance(t, str):
        out.add(t)
    elif isinstance(t, list):
        out.update(t)
    for sub in node.get("anyOf") or []:
        out |= _types(sub)
    return frozenset(out)
```

JSON Schema allows `"type"` to be a string, a list, or expressed as `anyOf` branches. This
helper normalizes all three forms into a single `frozenset` of type names so `diff_schema` can
compare them with set arithmetic. Returns an empty `frozenset` for non-dict nodes.

---

### `_object_props(node)` — merge properties through anyOf

```python
def _object_props(node):
    props = dict(node.get("properties") or {})
    for sub in node.get("anyOf") or []:
        if isinstance(sub, dict):
            for k, v in (sub.get("properties") or {}).items():
                props.setdefault(k, v)
    return props
```

Handles a key GenSON quirk: fields that are sometimes `null` (e.g. Jira `priority`, `assignee`)
are emitted as `anyOf: [{"type": "null"}, {"type": "object", "properties": {...}}]`. Without
this helper, `diff_schema` would see `properties` as empty for that field and emit a mass
`field_removed` finding every time a new schema is inferred from data where those fields happen
to be present. `setdefault` is used so the top-level `properties` block wins over `anyOf`
branches on key conflicts.

---

### `_items(node)` — extract array item schema through anyOf

```python
def _items(node):
    if isinstance(node.get("items"), dict):
        return node["items"]
    for sub in node.get("anyOf") or []:
        if isinstance(sub, dict) and isinstance(sub.get("items"), dict):
            return sub["items"]
    return None
```

Mirrors `_object_props` for array fields — looks for `"items"` directly on the node first,
then inside `anyOf` branches. Used by `diff_schema` to recurse into array element schemas.

---

### `_join(path, key)` — dot-path builder

```python
def _join(path, key):
    return f"{path}.{key}" if path else key
```

Produces dot-notation paths (`metadata.user.email`, `line_items.[].amount`) for drift findings
so operators can see exactly which nested field changed.

---

### `diff_schema(old, new, path="", depth=0)` — recursive schema differ

This is the heart of the schema-drift check. Signature:

```python
def diff_schema(old, new, path="", depth=0):
    findings = []
    if depth > config.SCHEMA_DIFF_MAX_DEPTH or not isinstance(old, dict) or not isinstance(new, dict):
        return findings
    ...
```

**Depth guard:** recursion stops at `config.SCHEMA_DIFF_MAX_DEPTH` (default 6). This prevents
pathologically deep schemas (e.g. deeply nested Notion page trees) from consuming unbounded
stack or producing thousands of findings.

**Type diff (lines 123–130):**
```python
old_t, new_t = _types(old), _types(new)
if old_t and new_t and old_t != new_t:
    kind = "type_widened" if new_t > old_t else "type_changed"
    findings.append({
        "kind": kind, "path": path or "(root)",
        "from": sorted(old_t), "to": sorted(new_t),
    })
```
If both nodes have a type annotation and they differ, it classifies the change: if the new type
set is a strict superset of the old one (the field now also accepts `null` or an additional
type), it is `type_widened` (low severity — backward-compatible). Any other divergence is
`type_changed` (high severity — potentially breaking).

**Property diff (lines 132–138):**
```python
old_props, new_props = _object_props(old), _object_props(new)
for key in sorted(new_props.keys() - old_props.keys()):
    findings.append({"kind": "field_added", "path": _join(path, key)})
for key in sorted(old_props.keys() - new_props.keys()):
    findings.append({"kind": "field_removed", "path": _join(path, key)})
for key in sorted(old_props.keys() & new_props.keys()):
    findings.extend(diff_schema(old_props[key], new_props[key], _join(path, key), depth + 1))
```
Fields present in the new schema but not the baseline → `field_added`. Fields in the baseline
but gone from the current schema → `field_removed` (high severity — the pipeline was relying
on them). Shared fields are diffed recursively. All key iterations are over `sorted(...)` sets
for deterministic output ordering.

**Array item diff (lines 140–142):**
```python
old_items, new_items = _items(old), _items(new)
if isinstance(old_items, dict) and isinstance(new_items, dict):
    findings.extend(diff_schema(old_items, new_items, _join(path, "[]"), depth + 1))
```
Recurses into array item schemas when both the old and new node have one, appending `[]` to
the path (e.g. `line_items.[].unit_amount`).

---

### `_max_severity(findings, kind_key="kind")` — aggregate severity

```python
def _max_severity(findings, kind_key="kind"):
    worst = "low"
    for f in findings:
        sev = _KIND_SEVERITY.get(f.get(kind_key), "low") if kind_key == "kind" else f.get("severity", "low")
        if _SEV_RANK[sev] > _SEV_RANK[worst]:
            worst = sev
    return worst
```

Walks all findings and returns the worst severity. The `kind_key` parameter lets it work for
both schema-drift findings (look up severity from `_KIND_SEVERITY` by `kind` key) and
data-quality findings (which carry an explicit `severity` field). Used to stamp each alert row.

---

### `_field_valid(field, value)` — per-field validity rule

```python
def _field_valid(field, value):
    if value is None:
        return False
    if field == "payload":
        return isinstance(value, dict) and len(value) > 0
    return isinstance(value, str) and value.strip() != ""
```

Two validity rules: `payload` must be a non-empty dict (an empty `{}` payload is structurally
present but useless to downstream stages); all other critical fields must be a non-empty,
non-whitespace string. The simplicity is deliberate — these are envelope-level checks on fields
the pipeline genuinely requires, not deep semantic validation.

---

### `assess_quality(rows)` — data-quality assertion pass

```python
def assess_quality(rows):
    findings = []
    total = len(rows)
    if total == 0:
        return findings
    for field in config.CRITICAL_FIELDS:
        missing = invalid = 0
        for r in rows:
            present = field in r and r[field] is not None
            if not present:
                missing += 1
            elif not _field_valid(field, r[field]):
                invalid += 1
        missing_pct = round(missing / total * 100, 3)
        invalid_pct = round(invalid / total * 100, 3)
        if missing_pct >= config.MISSING_PCT_MAX:
            findings.append({"field": field, "check": "missing_percent",
                             "pct": missing_pct, "threshold": config.MISSING_PCT_MAX, "severity": "high"})
        if invalid_pct >= config.INVALID_PCT_MAX:
            findings.append({"field": field, "check": "invalid_percent",
                             "pct": invalid_pct, "threshold": config.INVALID_PCT_MAX, "severity": "high"})
    return findings
```

Iterates the sampled rows once per critical field. `config.CRITICAL_FIELDS` is
`("raw_id", "integration", "stream", "content_hash", "payload")`. Note: `external_id` is
deliberately absent — it is legitimately null for analytics event/metric streams and is only
used for update-detection in Stage 1.1, so a null there is not a data-quality failure.

Thresholds from `config`: `MISSING_PCT_MAX = 5.0` (alert when ≥5% of rows are missing the
field) and `INVALID_PCT_MAX = 1.0` (alert when ≥1% of present values fail the validity rule).
These implement the Soda-Core equivalent in pure Python — Soda Core has no ArcadeDB connector.

---

### `load_baselines()` — read stored schema fingerprints

```python
def load_baselines():
    rows = arcade.query(
        "SELECT integration, stream, inferred_schema, updated_at "
        "FROM schema_fingerprints ORDER BY updated_at ASC"
    )
    out = {}
    for r in rows:
        ...
        out[(integ, stream)] = schema  # later (newer) overwrites earlier
    return out
```

Loads all baseline schemas from `schema_fingerprints` ordered by `updated_at ASC`, so later
(newer) rows overwrite earlier ones — on duplicate keys for a `(integration, stream)` pair,
the most recent baseline wins. The `inferred_schema` column is stored as a JSON string and
parsed here. Malformed JSON rows are silently skipped (they cannot provide a valid diff
baseline anyway).

Returns a `dict` keyed by `(integration, stream)` tuples mapping to parsed schema dicts.

---

### `_signature(alert_type, scope, findings)` — content-based dedup key

```python
def _signature(alert_type, scope, findings):
    blob = json.dumps({"t": alert_type, "s": scope, "f": findings}, sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]
```

Produces a 16-hex-char SHA-256 fingerprint of the alert's full content. `sort_keys=True`
ensures the same finding set always produces the same signature regardless of dict iteration
order. `default=str` handles any non-serializable values gracefully. Only the first 16 chars
are used — sufficient for dedup without excessive length in the stored payload.

---

### `_open_signatures(scope, alert_type)` — fetch existing open alert signatures

```python
def _open_signatures(scope, alert_type):
    rows = arcade.query(
        "SELECT payload FROM pipeline_alerts "
        "WHERE scope = :sc AND alert_type = :at AND status = 'open'",
        {"sc": scope, "at": alert_type},
    )
    sigs = set()
    for r in rows:
        try:
            sigs.add((json.loads(r.get("payload") or "{}")).get("signature"))
        except Exception:
            pass
    return sigs
```

Queries all open alerts for the given `(scope, alert_type)` pair and extracts their stored
signatures from the `payload` JSON column. The `try/except` around the JSON parse tolerates
malformed payload strings (e.g. from a partial write) without crashing the dedup check.

---

### `write_alert(alert_type, subtype, scope, severity, related_id, payload_obj, dry_run)` — idempotent alert writer

```python
def write_alert(alert_type, subtype, scope, severity, related_id, payload_obj, dry_run):
    sig = payload_obj.get("signature")
    if sig and sig in _open_signatures(scope, alert_type):
        return "skipped"   # identical open alert already present
    if dry_run:
        return "would_write"
    arcade.command(
        "INSERT INTO pipeline_alerts SET "
        "alert_id = :aid, alert_type = :at, subtype = :sub, scope = :sc, "
        "severity = :sev, status = 'open', related_id = :rel, payload = :pl, created_at = :c",
        { ... }
    )
    return "written"
```

Three outcomes, returned as a string: `"skipped"` (identical content already open — idempotent
re-run safety), `"would_write"` (dry-run mode — no DB write), or `"written"` (new row
inserted). The alert row stores:
- `alert_id`: UUID v4
- `alert_type`: `"schema_drift"` or `"data_quality"`
- `subtype`: the specific finding kind (`"field_removed"`, `"missing_percent"`, etc.)
- `scope`: `"{integration}:{stream}"` string (e.g. `"stripe:charges"`)
- `severity`: worst severity among all findings in this alert
- `status`: always `"open"` on insert (resolution is a separate operator action)
- `related_id`: the field path or field name that triggered the worst finding
- `payload`: full JSON blob including findings list + content signature
- `created_at`: UTC ISO timestamp

---

### `run(dry_run=False, only=None)` — main orchestrator

The top-level function called by `run_all` and the CLI. Signature:

```python
def run(dry_run=False, only=None):
```

`only` is an optional iterable of `(integration, stream)` tuples used in tests or targeted
re-checks to restrict the scan to specific pairs.

**Step 1 — enumerate pairs (line 265–268):**
```python
pairs = arcade.query(
    "SELECT integration, stream, count(*) as c FROM integration_raw "
    "GROUP BY integration, stream"
)
baselines = load_baselines()
```
Fetches the distinct `(integration, stream)` pairs and their row counts in a single query.
Loads all baselines in one round-trip. Both reads happen before the per-pair loop.

**Step 2 — summary structure (lines 271–278):**
```python
summary = {
    "dry_run": dry_run,
    "pairs_total": 0, "pairs_checked": 0, "no_baseline": 0,
    "drift_alerts": {"written": 0, "would_write": 0, "skipped": 0},
    "quality_alerts": {"written": 0, "would_write": 0, "skipped": 0},
    "findings": [],
}
```
Tracks how many pairs were seen vs. checked (the `only` filter can skip some), how many had
no baseline (cannot diff without one), and per-outcome counts for both alert types.

**Step 3 — per-pair loop (lines 281–337):**

For each `(integration, stream)` pair:

1. **Sample up to `config.SAMPLE_CAP` rows** (default 20,000) with a `LIMIT` clause:
   ```python
   rows = arcade.query(
       "SELECT raw_id, integration, stream, external_id, content_hash, payload "
       f"FROM integration_raw WHERE integration = :i AND stream = :s LIMIT {cap}",
       {"i": integ, "s": stream},
   )
   sampled = len(rows) < total
   ```
   `sampled` is stored in the alert payload so operators know the inference was on a subset.

2. **Schema drift check (lines 300–321):**
   - Only runs if a baseline exists for this pair. Pairs without a baseline increment
     `no_baseline` and skip to quality checks.
   - Calls `infer_schema([r.get("payload") for r in rows])` to get the current schema.
   - Calls `diff_schema(baselines[(integ, stream)], current)` to produce the findings list.
   - If there are findings, computes the worst severity, picks the worst individual finding as
     the `related_id`, builds the payload + signature, and calls `write_alert`.

3. **Data-quality check (lines 323–337):**
   - Calls `assess_quality(rows)` against `config.CRITICAL_FIELDS`.
   - If there are breaching fields, similarly builds a payload + signature and calls `write_alert`.

Returns the populated `summary` dict.

---

### `main()` — CLI entry point

```python
def main():
    ap = argparse.ArgumentParser(description="Stage 0 · schema-drift + data-quality watchdog")
    ap.add_argument("--dry-run", action="store_true", help="compute findings without writing alerts")
    args = ap.parse_args()
    summary = run(dry_run=args.dry_run)
    print(json.dumps(summary, indent=2, default=str))
```

Parses one flag (`--dry-run`), calls `run()`, and prints the summary as indented JSON to
stdout. The `default=str` serializer ensures any non-JSON-serializable values (e.g. datetime
objects) are rendered as strings without crashing.

---

## Data in → Data out

**Inputs:**

| Source | Fields read |
|---|---|
| `integration_raw` | `raw_id`, `integration`, `stream`, `external_id`, `content_hash`, `payload` — up to `SAMPLE_CAP` (20,000) rows per `(integration, stream)` |
| `schema_fingerprints` | `integration`, `stream`, `inferred_schema` (JSON string), `updated_at` |
| `config` | `MISSING_PCT_MAX` (5.0), `INVALID_PCT_MAX` (1.0), `CRITICAL_FIELDS`, `SAMPLE_CAP` (20,000), `SCHEMA_DIFF_MAX_DEPTH` (6) |
| CLI / caller | `dry_run` flag, optional `only` set of `(integration, stream)` tuples |

**Outputs:**

| Destination | Shape |
|---|---|
| `pipeline_alerts` (DB write, skipped in dry-run) | One row per new finding: `alert_id` (UUID), `alert_type`, `subtype`, `scope` (`integration:stream`), `severity` (low/medium/high), `status` (`open`), `related_id` (field path or name), `payload` (JSON: integration, stream, total, sampled, findings list, signature), `created_at` (UTC ISO) |
| Return value / stdout | `summary` dict: `dry_run`, `pairs_total`, `pairs_checked`, `no_baseline`, `drift_alerts` (written/would_write/skipped counts), `quality_alerts` (same), `findings` (list of {scope, type, severity, result, detail}) |

**What it does NOT write:** `integration_raw` is never modified. `schema_fingerprints` is read
but never updated by this stage (baseline updates are a separate management operation). No
staging tables or KG tables are touched.

---

## The moat

**Silent corruption prevention, not just monitoring.** The brain pipeline ingests data from 18
different SaaS APIs, each with its own schema evolution cadence. A Stripe API change that
removes `payment_method_details.card.network` would silently zero out that field in every
charge record — S-lane extraction would stop emitting version/entity nodes for affected
charges, and the KG would develop a quiet gap. Stage 0 catches this before the pipeline
processes a single byte, and it does so with zero LLM calls, zero network calls to external
services, and no model weights — just GenSON + pure Python.

**The anyOf / nullable trap.** GenSON correctly emits `anyOf: [null, {type: object, properties:
{...}}]` for fields that are sometimes null. Without `_object_props` and `_items` threading
through `anyOf`, a schema inferred from one set of records (where `assignee` happened to be
non-null) would differ from one inferred from records where it was often null — producing a
mass false-positive `field_removed` storm that would drown real alerts. This is a non-obvious
implementation detail that a naive JSON Schema differ would miss.

**Idempotent re-runs, zero alert inflation.** The SHA-256 content signature (over
`{alert_type, scope, findings}` with `sort_keys=True`) means re-running Stage 0 on the same
data emits zero duplicate alert rows. This is critical in a pipeline that is explicitly
designed to be `--reset`-able and re-run on every `Run AI Brain` invocation.

**Structured-field sampling cap (20,000 rows, DECLARED in payload).** At the 917,623-row scale
the pipeline is verified against, inferring a schema from all rows would be prohibitively slow.
The `SAMPLE_CAP` applies a `LIMIT` at the DB layer, and the `sampled` boolean is persisted in
every alert payload so operators know the finding may not cover the full stream. This is an
honest, declared limitation rather than a hidden one — consistent with the provenance-on-every-fact doctrine.

**Severity ladder calibrated to pipeline impact.** `field_removed` and `type_changed` are
`high` because downstream stages (S-lane field mapping, ER, topics) actively rely on specific
field presence. `field_added` and `type_widened` are `low` because they are additive and the
pipeline absorbs them gracefully. This prevents alert fatigue on noisy low-severity changes
while keeping high-severity signals visible.

**Zero LLM, zero model, zero cost.** Stage 0 is entirely deterministic and runs on a commodity
Python process. The cost principle — cheap encoders on the bulk, LLM only on the hard ~5% —
applies here at the extreme end: this stage costs nothing per signal beyond the ArcadeDB round-trip.

---

## Website angle

- **"Knows when your integrations change — before your data does."**
  Atmos watches all 18 connected tools for schema drift and data-quality breaks every time the
  brain runs, and surfaces alerts with exact field paths and severity levels. No alert fatigue —
  re-runs never produce duplicate rows, and low-severity additions are distinguished from
  high-severity removals.

- **"Built-in data observability with zero external tooling."**
  A Soda-Core-equivalent quality assertion layer (missing ≤5%, invalid ≤1% on critical fields)
  runs entirely in Python against ArcadeDB — no separate data-quality platform, no additional
  connectors, no LLM compute.

- **"Every alert is an audit receipt."**
  Each `pipeline_alerts` row stores the complete findings list, the content signature, and
  whether the check ran on a sampled subset — so every alert is traceable and reproducible, not
  a black-box notification.
