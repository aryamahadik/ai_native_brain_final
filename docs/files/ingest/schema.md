# schema.py — Unified field schema: discovery ⊕ curated overlay merge

**Location:** `ingest/schema.py` · **Subsystem:** Ingestion · Airbyte-style Field Discovery & Sync · **~196 lines** · Runs in the **.venv FastAPI server** (imported by `ingest/api_routes.py`, which is registered onto `server.py`).

---

## What it is

`schema.py` is the merge layer that produces the final, authoritative field tree for every `(integration, stream)` pair shown in the field-selection UI. It fuses two complementary sources: `field_discovery` (ground truth for existence and real shape — types, fill-rate, sample values, nesting — derived from actual stored payloads) and `schema_overlay` (curated human-authored descriptions, nullability declarations, enums, edge-case notes, and sub-table documentation from the master schema markdown). The product of this merge is the single payload that drives the Airbyte-style field-checkbox UI and that the projection layer reads when syncing records. Nothing is invented: a field that exists in the overlay but was never seen in sampled data is shown but flagged `seen_in_data: false`; a field seen in data but absent from the overlay is shown as-is from discovery.

---

## Where it sits

**Upstream (what calls schema.py):**
- `ingest/api_routes.py` — calls `merged_schema(slug, stream)` from `GET /api/integrations/{slug}/streams/{stream}/fields` to serve the full field tree to the frontend; calls `stream_summaries(slug)` from `GET /api/integrations/{slug}` for the integration overview panel.

**Downstream (what schema.py calls):**
- `ingest/field_discovery.py` — `fd.discover(slug, stream, sample, cursor_field, primary_key)` — walks up to 400 real `integration_raw` payloads and returns a discovered field tree with types, fill-rates, sample values, and nesting.
- `ingest/schema_overlay.py` — `so.for_stream(slug, stream)` / `so.load()` — parses the master schema markdown (`schemas/integrations_schema.md`) and returns structured field metadata (descriptions, nullability, enums, edge-cases, sub-table rows) keyed by field name.
- `brain/arcade.py` — `arcade.query(...)` — direct ArcadeDB SQL read to fetch `integration_streams` catalog rows (stream display names, descriptions, primary keys, cursor fields, sync modes, sort order) and `integration_raw` record counts.

**DB tables read (never written):**
- `integration_streams` — per-stream catalog (slug, stream, display_name, description, primary_key, cursor_field, default_sync_mode, default_selected, endpoint_path, sort_order).
- `integration_raw` — raw payloads; only counts queried in `stream_summaries`.

**React frontend:**
- `components/integrations/FieldSelector.js` — renders the recursive tri-state checkbox field tree produced by `merged_schema`; uses `seen_in_data`, `description`, `fill_rate`, `is_id`, `is_cursor`, `curated_type`, `dynamic_key`, `children`, `edge_cases`, and `documented_unseen_count` from the shape returned here.

---

## Code walkthrough

### Module docstring and imports

```python
from . import field_discovery as fd
from . import schema_overlay as so
from brain import arcade
```

The module imports are intentionally minimal. `brain.arcade` is used only for the catalog SQL — no embedding models, no LLMs, no write operations. Everything runs synchronously in the FastAPI request thread.

---

### `_WILDCARD` regex and `_is_wildcard(name)`

```python
_WILDCARD = re.compile(r"^\s*<[^>]+>\s*$")

def _is_wildcard(name):
    return bool(_WILDCARD.match(name or ""))
```

The curated schema markdown uses angle-bracket rows like `<custom_key>` or `<locale_code>` to document dynamic-key maps (e.g. a dict whose keys are locale strings). These are documentation annotations about the parent field's structure, not concrete selectable fields. `_is_wildcard` is called at every point where the overlay's field rows are processed; matching rows are never emitted as field nodes. Instead, when a wildcard row is encountered under a sub-table, the parent node receives a `dynamic_key` annotation:

```python
node["dynamic_key"] = {"key": f["name"], "value_type": f.get("type", ""), "description": f.get("description", "")}
```

This means the UI can show "this object has dynamic string keys" without fabricating a false concrete child.

---

### `_clean_type(curated)` — prose-type normalization

```python
def _clean_type(curated):
    if not curated:
        return "unknown"
    c = curated.strip()
    low = c.lower()
    if "," in c or " or " in low:
        return "unknown"
    first = (c.split()[0].rstrip(",.").lower() if c.split() else "")
    return first or "unknown"
```

The curated Type column in the schema markdown sometimes holds prose like `"string, integer, ... or list"` or `"array of objects (map)"`. Serving this raw would produce truncated garbage like `"string,"` in the type field. `_clean_type` classifies:
- Multi-type prose (contains `","` or `" or "`) → `"unknown"` (ambiguous; the full prose is still stored separately in `curated_type` for display).
- Single-word or leading-word types (e.g. `"array of X"` → `"array"`, `"object (map)"` → `"object"`) → the first word, lowercased and stripped of trailing punctuation.

The full original string is always preserved in `curated_type`; `type` is the normalized machine-readable tag.

---

### `_streams_cache` and `_catalog_streams(slug)`

```python
_streams_cache = {"data": None}

def _catalog_streams(slug):
    rows = arcade.query(
        "SELECT stream, display_name, description, primary_key, cursor_field, "
        "default_sync_mode, default_selected, endpoint_path, sort_order "
        "FROM integration_streams WHERE integration_slug = :s ORDER BY sort_order",
        {"s": slug})
    return rows
```

Fetches catalog metadata for all streams belonging to a given integration, ordered by `sort_order`. The `_streams_cache` dict is defined at module level but not actively used by this function (it is a stub for a future per-process cache; the current implementation re-queries on each call). The result is converted to a dict keyed by stream name inside `merged_schema` and `stream_summaries`.

---

### `_curated_node(name, parent_path, fmeta, primary_key, cursor_field)` — unseen-field node factory

```python
def _curated_node(name, parent_path, fmeta, primary_key=None, cursor_field=None):
    path = (parent_path + "." + name) if parent_path else name
    return {
        "name": name, "path": path,
        "type": _clean_type(fmeta.get("type")),
        "types": [], "fill_rate": 0.0, "present_rate": 0.0,
        "nullable": fmeta.get("nullable"), "nullable_declared": fmeta.get("nullable"),
        "samples": [], "is_cursor": path == cursor_field, "is_id": path == primary_key,
        "description": fmeta.get("description") or "", "format": fmeta.get("format") or "",
        "notes": fmeta.get("notes") or "", "curated_type": fmeta.get("type") or "",
        "seen_in_data": False,
    }
```

Builds a field node for a field documented in the curated overlay but never seen in the sampled real payloads. Key properties:
- `fill_rate: 0.0`, `present_rate: 0.0`, `samples: []` — the honest signal that this field has no observed data.
- `seen_in_data: False` — the explicit flag the UI renders as a DOC badge.
- `is_cursor` and `is_id` are computed by comparing the dotted path to the catalog's declared `cursor_field` and `primary_key`, so even unseen fields can be correctly badged if they are the declared sync cursor or PK.
- `type` is passed through `_clean_type`; the full prose is preserved in `curated_type`.

---

### `_annotate(node, ovfields, ovsubs, parent_path, is_top)` — recursive overlay attachment

This is the most structurally important function in the file. It walks a discovered field tree (produced by `field_discovery`) and attaches curated overlay metadata recursively, also nesting curated sub-table entries as children.

```python
def _annotate(node, ovfields, ovsubs, parent_path="", is_top=True):
```

**Step 1 — top-level annotation (depth-0 only):**

```python
meta = (ovfields.get(node["name"]) or ovfields.get(node["name"].lstrip("$"))) if is_top else None
```

The `is_top` guard is the fix for a bug found in the 22-agent audit: a nested field (e.g. `jira fields.description`) must not inherit the annotation of the top-level `description` field. Without the guard, any nested field whose leaf name matched a top-level curated field would silently receive the wrong type and description (`curated_type` collision). By passing `is_top=False` on all recursive calls, only depth-0 fields see `ovfields`. The `lstrip("$")` handles Amplitude's dollar-prefixed fields (`$insert_id` → lookup as `insert_id`).

When `meta` is found, four attributes are stamped onto the node:
- `description` — human-authored field explanation
- `nullable_declared` — declared nullability (distinct from `nullable`, which is inferred from real data)
- `format` — e.g. `"ISO 8601"`, `"Unix ms"`
- `notes` — edge-case or gotcha text
- `curated_type` — the full original type cell string

**Step 2 — `seen_in_data: True`** is set unconditionally for all discovered nodes (they were found in real data).

**Step 3 — sub-table lookup:**

```python
sub_table = ovsubs.get(node["name"]) or ovsubs.get(node["path"])
```

The overlay's sub-table dict is keyed by either the leaf field name or the full dotted path. This handles cases where the same name appears at multiple depths (e.g. Notion `properties`).

**Step 4 — annotate existing children:**

```python
for ch in children:
    cm = sub_meta.get(ch["name"])
    if cm:
        ch["description"] = cm.get("description") or ch.get("description", "")
        ...
    _annotate(ch, ovfields, ovsubs, node["path"], is_top=False)
```

Each child discovered in real payloads gets its curated sub-table annotation (description, nullability, curated_type) if a matching sub-table row exists. Recursion continues depth-first with `is_top=False` to prevent the collision bug at all depths.

**Step 5 — append documented-but-unseen children:**

```python
if sub_table:
    for f in sub_table:
        if _is_wildcard(f["name"]):
            node["dynamic_key"] = {...}
            continue
        if f["name"] not in have:
            children.append(_curated_node(f["name"], node["path"], f))
```

Sub-table rows that were never seen in the sampled payloads are appended as `_curated_node` children with `seen_in_data: False`. Wildcard rows are converted to `dynamic_key` annotations on the parent. This is what makes e.g. GDrive's `capabilities` object show all its documented boolean flags in the UI even if not all were present in the 400-record sample.

**Step 6 — recurse into array element schema:**

```python
if node.get("element"):
    _annotate(node["element"], ovfields, ovsubs, node["path"], is_top=False)
```

For array-of-objects fields, `field_discovery` produces an `element` subnode representing the object schema inside the array. The overlay annotation is applied there too.

---

### `merged_schema(slug, stream, sample=None)` — the primary public function

```python
def merged_schema(slug, stream, sample=None):
```

This is what `api_routes.py` calls for `GET /api/integrations/{slug}/streams/{stream}/fields`. It orchestrates all the pieces:

1. **Fetch catalog row** for the stream (display name, PK, cursor field, sync mode).
2. **Run field discovery:** `fd.discover(slug, stream, sample=sample, cursor_field=..., primary_key=...)` — walks up to 400 real payloads from `integration_raw` and returns a field tree.
3. **Fetch overlay:** `so.for_stream(slug, stream)` — returns `{fields: {...}, subfields: {...}, endpoint: "...", edge_cases: [...], ...}`.
4. **Annotate discovered fields:** iterate `disc["fields"]`, call `_annotate(node, ovfields, ovsubs)` on each, collect names into `seen`.
5. **Append documented-but-unseen fields:**

```python
unseen = []
for fname, fmeta in ovfields.items():
    if fname in seen or fname.lstrip("$") in seen:
        continue
    if _is_wildcard(fname):
        continue
    node = _curated_node(fname, "", fmeta, pk, cf)
    sub = ovsubs.get(fname)
    if sub:
        kids = []
        for f in sub:
            if _is_wildcard(f["name"]):
                node["dynamic_key"] = {...}
                continue
            kids.append(_curated_node(f["name"], fname, f))
        if kids:
            node["children"] = kids
        if node["type"] in ("unknown", ""):
            node["type"] = "object"
    unseen.append(node)
```

Any overlay field not already in the discovered set is built with `_curated_node`. If it has a curated sub-table, those sub-fields become its children (and if the parent type was ambiguous, it is promoted to `"object"` since having sub-fields implies it is one). Wildcard sub-rows become `dynamic_key` annotations, not child nodes.

6. **Assemble and return the envelope:**

```python
return {
    "integration": slug, "stream": stream,
    "display_name": ..., "description": ...,
    "primary_key": ..., "cursor_field": ...,
    "default_sync_mode": ..., "endpoint": ..., "source_url": ...,
    "edge_cases": ov.get("edge_cases") or [],
    "records_sampled": disc["records_sampled"], "total_records": disc["total_records"],
    "field_count": len(fields), "discovered_count": len(disc["fields"]),
    "documented_unseen_count": len(unseen),
    "fields": fields,
}
```

`field_count` = total (discovered + overlay-only). `discovered_count` = how many came from real data. `documented_unseen_count` = how many were added from the overlay but never seen. `edge_cases` is the per-stream array of exception notes from the overlay (rendered in the UI's edge-case drawer).

---

### `stream_summaries(slug)` — lightweight integration overview

```python
def stream_summaries(slug):
```

Used by `GET /api/integrations/{slug}` to populate the stream toggle list (names, counts, sync modes, default-selected state) without paying the cost of full field discovery on every stream. For each stream from `_catalog_streams`:

- Queries `integration_raw` for the live record count (`SELECT count(*) ... WHERE integration = :i AND stream = :s`).
- Fetches the overlay for that stream (`ov_all.get(st, {})`) to get `curated_field_count`.
- Returns a flat summary dict: stream name, display name, description, PK, cursor field, sync mode, default-selected, total records, curated field count, endpoint path.

No field trees are built here — it is deliberately cheap. The heavy `merged_schema` is only called when the user actually clicks into a stream to select fields.

---

## Data in → Data out

### Inputs

| Source | What is read |
|---|---|
| `integration_streams` (ArcadeDB) | `stream`, `display_name`, `description`, `primary_key`, `cursor_field`, `default_sync_mode`, `default_selected`, `endpoint_path`, `sort_order` |
| `integration_raw` (ArcadeDB, via `field_discovery`) | Up to 400 raw payload rows per (integration, stream) for type inference, fill-rate, and sample values |
| `integration_raw` (ArcadeDB, via `stream_summaries`) | `count(*)` only — record count per (integration, stream) |
| `schemas/integrations_schema.md` (via `schema_overlay`) | Curated field metadata: descriptions, nullability, types, enums, formats, notes, sub-tables, edge-cases, endpoint paths, source URLs |

### Outputs

**`merged_schema(slug, stream)` returns a dict:**

```
{
  integration: str,
  stream: str,
  display_name: str,
  description: str,
  primary_key: str | None,
  cursor_field: str | None,
  default_sync_mode: str | None,
  endpoint: str,
  source_url: str,
  edge_cases: list[str],
  records_sampled: int,
  total_records: int,
  field_count: int,
  discovered_count: int,
  documented_unseen_count: int,
  fields: list[FieldNode]
}
```

Each `FieldNode`:

```
{
  name: str,
  path: str,              # dotted path (e.g. "fields.description")
  type: str,              # normalized machine-readable type
  curated_type: str,      # original prose from the overlay
  types: list[str],       # all JSON types seen in real data (discovery)
  fill_rate: float,       # 0.0–1.0, fraction of records with a non-null value
  present_rate: float,    # fraction of records where field key exists
  nullable: bool | None,  # inferred from data
  nullable_declared: bool | None,  # from overlay
  samples: list,          # up to 5 distinct sample values
  is_cursor: bool,
  is_id: bool,
  description: str,
  format: str,
  notes: str,
  seen_in_data: bool,     # False = documented-but-unseen (DOC badge in UI)
  children: list[FieldNode],  # for object fields
  element: FieldNode | None,  # for array-of-objects fields
  dynamic_key: {key, value_type, description} | absent
}
```

**`stream_summaries(slug)` returns a list of lightweight dicts:**

```
[{
  stream: str,
  display_name: str,
  description: str,
  primary_key: str | None,
  cursor_field: str | None,
  default_sync_mode: str | None,
  default_selected: bool,
  total_records: int,
  curated_field_count: int,
  endpoint: str
}, ...]
```

---

## The moat

**1. Grounding by construction — no invented fields.** Every field node is either (a) directly observed in real stored payloads (discovery is the source of truth for existence) or (b) flagged `seen_in_data: False` with zero fill-rate. There is no path through this code that emits a field as real without it having been seen in actual data. Competitors who ship a schema tool based on static docs or LLM inference cannot make this guarantee: their UIs silently show fields that don't exist in the customer's actual data, breaking downstream sync configs.

**2. The `is_top` nesting guard eliminates curated-type inheritance pollution.** Without this guard, any nested field whose leaf name coincidentally matched a top-level curated field would inherit the wrong type, description, and nullability — a silent data corruption found and fixed in the 22-agent audit. This one-line architectural decision (`meta = ... if is_top else None`) prevents a whole class of schema merge bugs that naive overlay implementations hit at the level of deeply nested APIs like Jira (`fields.description`, `fields.assignee.displayName`, etc.).

**3. Wildcard-row discipline prevents dynamic-key maps from leaking as fake concrete fields.** APIs like Amplitude events and Figma variables use runtime-determined key names (`<locale_code>`, `<custom_key>`). A naive table parser emits these as real field names, producing UI checkboxes for `<locale_code>` that mean nothing. The `_is_wildcard` gate converts them to parent-level `dynamic_key` metadata — the correct representation — with zero false field nodes.

**4. Documented-but-unseen coverage maintains schema completeness without lying.** A 400-record sample may miss a field that only appears in edge cases (e.g. a refund-specific Stripe field). Rather than silently dropping it, the merge appends it as `seen_in_data: False`. The user sees the full documented surface area of the API, can choose to select fields speculatively, and the UI is honest about what has and has not been observed. This is the correct Airbyte-style behavior and requires the two-layer architecture (discovery + overlay) that this module stitches together.

**5. `stream_summaries` decouples cheap catalog browsing from expensive field discovery.** Full field trees for 106 live streams across 18 integrations would be prohibitive to compute on the integration overview page. By making `stream_summaries` a separate, count-only code path, the UI can render the full integration panel (all streams, record counts, sync modes) in milliseconds; the heavy `merged_schema` computation is deferred until the user actually opens a stream to select fields.

**6. Sub-table nesting produces a navigable field hierarchy, not a flat dump.** Without `_annotate`'s sub-table logic, GDrive's `capabilities` object (a map of ~30 boolean flags), Jira's `fields` object (100+ subfields), or Notion's `properties` would show as a single opaque blob or a flat list of leaked top-level names. The recursive nesting makes these navigable in the UI's checkbox tree, enabling precise field selection for wide API schemas that would be unusable in a flat list.

---

## Website angle

- **"Every field you see, we've actually seen in your data."** The field-selection UI is grounded on real stored payloads from your 18 connected tools — not a static API spec. Fill-rate bars, sample values, and the "DOC" badge for rarely-seen fields are computed from your actual records, so you select fields with confidence, not guesswork.
- **"Deep schemas, not flat dumps."** Nested objects like Stripe charge metadata, Jira issue fields, and GDrive file capabilities are presented as navigable trees with inline descriptions and nullability flags — not as hundreds of indistinguishable top-level columns. Engineers configure sync in one place; PMs understand what they're selecting.
- **"The hardest 18 APIs, handled."** Dynamic-key maps (Amplitude's custom event properties, Figma variables), dollar-prefixed fields, array-of-object nesting, and integration-specific edge cases are all surfaced correctly in the same unified tree, with curated notes from a 4,884-field reviewed schema doc merged onto the real discovered shape.
