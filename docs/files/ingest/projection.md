# projection.py — payload field-projection for user-selected sync fields

**`ingest/projection.py`** · Ingestion subsystem (Airbyte-style field discovery & sync) · ~85 lines · runs inside the `.venv` FastAPI server (imported by `ingest/engine.py` and `ingest/api_routes.py`; no heavy deps, no torch required).

---

## What it is

`projection.py` is the field-filtering kernel of the ingestion pipeline. When a user picks a subset of fields in the Connect & Sync UI, this module applies that selection to every raw API payload before it is written to `integration_raw`, ensuring only the chosen dotted paths survive — while unconditionally preserving the primary key and cursor fields so records remain addressable and incremental sync continues to work. If the user selects "all fields", the module is a transparent passthrough. The module is intentionally pure and dependency-free: no DB access, no LLM calls, no side effects — just a deterministic payload transformation.

---

## Where it sits

**Upstream (callers):**

- `ingest/engine.py` — imports `projection as pj`; calls `pj.selection_for(field_map, pk, cursor_field)` to decode the stored selection, then `pj.project(payload, selected, keep_always=keep)` on every record during `sync_connection()` (both dry-run and live paths).
- `ingest/api_routes.py` — imports `projection as _pj` in the `/api/integrations/{slug}/sync` fallback path; applies `_pj.project(pl, selected, keep_always=keep)` to a single sample record to show the user which keys would be kept (`projected_keys`) and how many would be dropped (`dropped_keys`).

**Downstream (what projection feeds):**

- In **dry-run mode**: projected payload keys are returned in the sync API response as `projected_keys` (up to 20) + `dropped_keys`. Nothing is written to the DB.
- In **live mode**: projected payloads are passed to `engine.build_envelope()` → upserted into `integration_raw.payload`. The KG write path (`brain/`) reads only `integration_raw` and therefore only ever sees the projected, already-filtered payload.

**Field source:**

- `connection_streams.field_map` (ArcadeDB) — a JSON blob with a `"selected"` key holding the list of dotted paths the user checked in the FieldSelector UI. `selection_for()` reads this blob and extracts the list (or `None` for "all").
- `integration_streams.primary_key` and `.cursor_field` — the always-keep paths, preventing accidental drops of identity/cursor fields.

**Nothing in `brain/` imports `projection.py` directly** — the module is strictly a write-path concern.

---

## Code walkthrough

### `_split(path)` — dotted path → parts list

```python
def _split(path):
    return [p for p in path.split(".") if p]
```

Splits a dotted string like `"fields.status"` or `"labels.name"` into `["fields", "status"]` or `["labels", "name"]`. Filters empty strings so a leading/trailing dot or double dot is tolerated.

---

### `_ensure(dst, key)` — lazy nested dict creation

```python
def _ensure(dst, key):
    if key not in dst or not isinstance(dst[key], dict):
        dst[key] = {}
    return dst[key]
```

Ensures `dst[key]` is a dict, creating it if absent or if a non-dict value is already there (i.e., a previously copied scalar conflicts with a later path descending through the same key). Returns the child dict. Used by `_copy_path` before recursing into nested objects.

---

### `_copy_path(src, dst, parts)` — recursive structural copy of one path

The most algorithmically significant function in the module. Copies a single dotted path from the source payload into the destination dict, preserving the original nesting structure. Returns `True` if at least one value was copied.

```python
def _copy_path(src, dst, parts):
```

**Step-by-step logic:**

1. **Base case — empty `parts`:** returns `False` immediately (nothing to copy).

2. **`src` is a list (array-of-objects path, e.g. `labels.name`):**
   ```python
   if isinstance(src, list):
       copied = False
       for i, el in enumerate(src):
           while len(dst) <= i:
               dst.append({} if isinstance(el, (dict, list)) else None)
           if isinstance(el, dict):
               if _copy_path(el, dst[i] if isinstance(dst[i], dict) else {}, parts):
                   copied = True
       return copied
   ```
   Builds a **parallel output list**: for each element of `src`, extends `dst` to the same length (padding with `{}` for dict/list elements, `None` for scalars), then recursively calls `_copy_path` on the element. This is the mechanism behind GitHub `labels.name` — the path descends into every label dict and picks out the `name` field, yielding an array of names in the output.

3. **`src` is not a dict, or `key` is missing:** returns `False` — path simply absent, silently skipped.

4. **`parts` has one segment (leaf copy):**
   ```python
   if len(parts) == 1:
       dst[key] = val
       return True
   ```
   Assigns the leaf value directly — scalars, lists, nested objects all go in unchanged.

5. **`val` is a list (nested array mid-path):** builds a new list `sub`, recurses into it, assigns if anything was copied.

6. **`val` is a dict (nested object):** uses `_ensure(dst, key)` to create/reuse the child dict, then recurses.

7. **`val` is a scalar but `parts` still has depth:** returns `False` — path cannot descend further.

**Key properties:**
- Never mutates `src`.
- Handles Jira's deep nesting (`fields.status.name`), GitHub's arrays (`labels.name`), Amplitude's dollar-prefixed keys (`$insert_id` — dollar sign is just a regular Python dict key, handled transparently).
- Missing paths are silently skipped rather than raising, so a selection built against one schema version doesn't error when a field is absent on a particular record.

---

### `project(payload, selected_paths, keep_always=())` — top-level projection

```python
def project(payload, selected_paths, keep_always=()):
```

The public entry point called by `engine.py` and `api_routes.py`.

**Logic:**

1. **`selected_paths is None` → identity passthrough:**
   ```python
   if selected_paths is None:
       return payload
   ```
   The "all fields" case — no copy, no allocation, returns the original dict unchanged.

2. **Non-dict payload → passthrough:** if the payload itself isn't a dict (edge case for malformed records), return as-is.

3. **Merge selection + always-keep, deduplicate:**
   ```python
   paths = list(dict.fromkeys([p for p in (list(selected_paths) + list(keep_always)) if p]))
   ```
   `dict.fromkeys` preserves insertion order while deduplicating. The primary key and cursor field paths are appended after the user's selection so they always survive even if the user didn't explicitly check them.

4. **Redundant-child pruning (ancestor subsumption):**
   ```python
   sel = set(paths)
   minimal = [p for p in paths
              if not any(p != q and p.startswith(q + ".") for q in sel)]
   ```
   If both `"fields"` and `"fields.status"` are selected, `"fields.status"` is a child of `"fields"` — copying `"fields"` already copies the whole subtree including `status`. The child path is removed from `minimal` to avoid double-copying. The check uses `q + "."` (not just `q`) to avoid false matches like `"fieldsExtra"` matching `"fields"`.

5. **Path-by-path structural copy:**
   ```python
   out = {}
   for p in minimal:
       _copy_path(payload, out, _split(p))
   return out
   ```
   Iterates the minimal path set and copies each into a fresh `out` dict.

**Return value:** a new dict containing only the projected fields. The original `payload` is never mutated.

---

### `selection_for(field_map, primary_key=None, cursor_field=None)` — decode `connection_streams.field_map`

```python
def selection_for(field_map, primary_key=None, cursor_field=None):
```

A thin helper that bridges the DB representation to the `project()` interface.

- **`field_map`** is the parsed JSON blob from `connection_streams.field_map`. If it's a dict, extracts `field_map.get("selected")` — either a list of dotted paths, or `None` if the key is absent.
- **`keep`** is constructed as a tuple of `(primary_key, cursor_field)` with `None` values filtered out.
- Returns `(selected, keep)` — both inputs to `project()`.

```python
selected = None
if isinstance(field_map, dict):
    selected = field_map.get("selected")
keep = tuple(p for p in (primary_key, cursor_field) if p)
return selected, keep
```

When `selected` is `None` (field_map absent or has no `"selected"` key), `project()` will return the payload unchanged. This cleanly handles both "connection not configured" and "all fields selected" without special casing in the caller.

---

## Data in → Data out

### Inputs

| Source | Field | Type | Description |
|---|---|---|---|
| `connection_streams.field_map` (ArcadeDB, parsed JSON) | `selected` | `list[str] \| None` | Dotted paths the user checked; `None` = all fields |
| `integration_streams.primary_key` | — | `str \| None` | Always-keep PK path (may be compound `"a,b"` — handled in `engine.py`) |
| `integration_streams.cursor_field` | — | `str \| None` | Always-keep cursor path for incremental sync |
| `integration_raw.payload` (parsed JSON dict) | — | `dict` | Raw API record to be projected |

### Outputs

| Destination | Type | Description |
|---|---|---|
| Return value of `project()` | `dict` | New payload containing only selected + always-keep paths, with original nesting preserved |
| `engine.sync_connection()` result | `projected_keys: list[str]` (dry-run) | First 20 top-level keys of the projected payload, shown in sync response |
| `api_routes.py` sync response | `projected_keys`, `dropped_keys` | Preview of what will be kept/dropped for the user |
| `integration_raw.payload` (live mode) | projected dict, JSON-serialized | Only this module's output is ever written to the DB |

---

## The moat

**1. Correctness for every real-world schema shape, not just the happy path.**
The three integration shape variants that break naive projection — deep Jira nesting (`fields.assignee.displayName`), GitHub array-of-objects (`labels.name`), and Amplitude dollar-prefixed keys (`$insert_id`) — are all explicitly handled. A naive `payload[key]` walk fails on every one of these. The array-of-objects case is especially subtle: the output must be a parallel list of projected elements, not a flat merge or an error. The recursive `_copy_path` correctly builds a new list of projected dicts, matching the original array structure. This means a downstream consumer (the KG write path) always gets a structurally valid record.

**2. Identity fields are unforgeable.**
The `keep_always` mechanism in `project()` and the `selection_for()` helper guarantee that primary key and cursor fields are preserved even if the user deselects them. Without this, incremental sync would break: the cursor field determines where the next sync resumes, and the primary key drives the upsert dedup. A competitor's naive "just store what the user selected" implementation silently corrupts sync state.

**3. Ancestor subsumption is correct and explicit.**
When a parent path and a child path are both selected, copying the parent already includes the child subtree. The `minimal` computation removes the redundant child before iterating, preventing double-traversal and keeping the output structurally clean. Without this, a user selecting both `"fields"` and `"fields.status"` would either get an error or an unexpected output shape.

**4. Passthrough is a first-class case (zero overhead).**
`selected_paths is None` returns the original payload object immediately — no copy, no allocation. This means the "all fields" default (the common case for newly configured integrations) incurs literally zero cost. The engine path is the same regardless; there is no "if all_fields: skip_projection" branch in the callers.

**5. The separation of concerns prevents brain/ pollution.**
`projection.py` is the single place where field selection is enforced. Because `integration_raw.payload` only ever contains the projected result, the entire KG write path (`brain/`) is structurally insulated from user field choices — it never needs to know what a user selected or didn't. Any field that arrives in `brain/` is guaranteed to have been explicitly kept. This is a clean write-once, read-many invariant.

**6. Pure, stateless, dependency-free = trivially testable and auditable.**
No DB, no network, no LLM, no randomness. Given the same `(payload, selected_paths, keep_always)` inputs, the output is always the same. This makes it safe to call during the sync preview (dry-run) and from the live engine path with no risk of side effects. It also means the 22-agent audit of the ingestion layer could verify field-projection correctness entirely from the source code — no infrastructure needed.

---

## Website angle

- **"Choose exactly what data enters your brain — down to the nested field."**
  Atmos's field selector lets you pick individual dotted paths (e.g. Jira `fields.assignee.displayName`, GitHub `labels.name`) from a live field tree; the projection engine enforces that selection precisely on every record before storage. Identity fields are always preserved so incremental sync never breaks.

- **"Airbyte-style field selection, built natively into the knowledge graph pipeline."**
  Unlike generic ETL tools that store every field and filter at query time, Atmos projects at write time: only selected fields reach `integration_raw`, and therefore only selected fields can influence the KG. This bounds storage, reduces noise in the graph, and gives PMs explicit control over what the AI reasons over.

- **"Zero projection overhead on the default path."**
  When all fields are selected (the default), Atmos's projection layer is a transparent passthrough — no copy, no allocation. The design principle: users who haven't configured field selection pay nothing.
