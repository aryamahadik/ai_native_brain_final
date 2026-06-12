# schema_overlay.py — Curated schema annotation layer parsed from the master markdown doc

**`ingest/schema_overlay.py`** · Ingestion subsystem · ~237 lines · `.venv` FastAPI server (imported by `ingest/schema.py`, which is called from `ingest/api_routes.py` during field-tree construction)

---

## What it is

`schema_overlay.py` parses a single 18-integration markdown reference document (`schemas/integrations_schema.md`) into structured per-stream field metadata: human descriptions, declared nullability, enum/format constraints, nested subfield tables, and edge-case notes. This curated layer is the annotation half of the unified field schema — it annotates what `field_discovery.py` proves exists in the real data, so the field-selection UI and projection layer can surface rich context (descriptions, edge-case warnings, nullable flags) without inventing anything. A field documented here but absent from real payloads is flagged `seen_in_data: false`; a field discovered in data but missing from the doc still appears, grounded by discovery alone.

---

## Where it sits

**Upstream data source:** `schemas/integrations_schema.md` — a ~163-`##`-section markdown file covering all 18 integrations (originally delivered as `amplitude.md`, hence the name mismatch noted in the module docstring). Also reads `integration_streams` from ArcadeDB to identify which integration slug each block of the doc belongs to.

**Called by:**
- `ingest/schema.py` — `schema.py` imports `schema_overlay as so` and calls `so.for_stream(slug, stream)` to pull curated metadata for each discovered field, then merges it onto the discovery result.
- `ingest/api_routes.py` — indirectly, via the `schema.py` call chain that powers `GET /api/integrations/{slug}/streams/{stream}/fields`.

**Calls nothing at runtime** beyond `brain.arcade.query` (one-time catalog read on first parse) and Python stdlib (`os`, `re`).

**ArcadeDB table read:** `integration_streams` — `SELECT integration_slug, stream` — used only for slug voting (which markdown block belongs to which integration slug). Never written.

**Output shape:** a nested dict `{slug → {stream_name → {fields, subfields, edge_cases, endpoint, source}}}` held in a process-level mtime-invalidated cache. The `for_stream(slug, stream)` helper returns one stream's dict or `None`.

---

## Code walkthrough

### Module-level constants and cache

```python
DEFAULT_DOC = os.environ.get(
    "INGEST_SCHEMA_DOC",
    "/Users/aryamahadik/Documents/final_ai_brain/schemas/integrations_schema.md")
```

The schema doc path is overridable via `INGEST_SCHEMA_DOC` env var; default is the repo-local path. This is the only configuration knob the module exposes.

```python
_SKIP_SECTIONS = {
    "cross-object relationships & identifiers",
    "integration-wide exceptions, gotchas & dynamic fields",
    "sources", "shared: user object", "shared sub-object reference",
    "pagination (all list endpoints)", ...
}
```

A set of `##`-section titles that are documentation prose rather than stream schemas. Any `##`-header whose normalized name is in this set is silently skipped during block parsing. This prevents integration-wide preamble or cross-cutting notes from being mistakenly treated as a stream.

```python
_cache = {"path": None, "mtime": None, "data": None}
```

A process-level dict cache keyed on `(path, mtime)`. Updated on every successful parse. Since `load()` checks `os.path.getmtime(path)` before returning cached data, editing the schema doc on disk automatically invalidates the cache on the next request — no server restart required.

---

### `_strip_cell(c)` — markdown cell cleaner

```python
def _strip_cell(c):
    return c.strip().strip("`").replace("\\|", "|").strip()
```

Strips whitespace, removes backtick code fences (field names in the doc are written as `` `field_name` ``), and unescapes `\|` (which markdown uses to embed a literal pipe inside a table cell). Applied to every cell in every parsed table row.

---

### `_split_row(line)` — table row splitter

```python
def _split_row(line):
    parts = line.strip().strip("|").split("|")
    return [_strip_cell(p) for p in parts]
```

Strips the outer `|` delimiters from a markdown table row, then splits on `|` to get individual cells. The `_strip_cell` call on each part handles backticks and escaped pipes. Returns a list of clean strings positionally indexed as columns.

---

### `_is_divider(line)` — separator row detector

```python
def _is_divider(line):
    return bool(re.match(r"^\s*\|?\s*:?-{2,}", line)) and set(line.strip()) <= set("|-: ")
```

Detects the `|---|---|---|` divider row that separates the markdown table header from its data rows. The regex requires at least two dashes (`:?-{2,}`); the set check ensures the entire line consists only of `|`, `-`, `:`, and space characters. Both conditions must hold to avoid accidentally treating content rows as dividers.

---

### `_parse_nullable(cell)` — nullability flag parser

```python
def _parse_nullable(cell):
    c = (cell or "").strip().lower()
    if c.startswith("yes") or c.startswith("optional") or "nullable" in c:
        return True
    if c.startswith("no") or c.startswith("required") or c.startswith("never"):
        return False
    return None
```

Maps the free-form `Nullable / Optional` column to a Python `True / False / None`. Returns `None` when the cell is ambiguous (empty, unknown phrasing) so the merge layer in `schema.py` can distinguish "declared nullable" from "not documented". String matching is case-insensitive and prefix-based to handle variants like `"Yes — absent if..."` or `"No — always present"`.

---

### `_parse_field_table(lines, i)` — core table parser

This is the most complex function and the one that had to be carefully hardened.

**Signature:** `_parse_field_table(lines, i) → (fields_list | None, next_index)`

Always returns a `next_index` that advances past the header line — the critical invariant is "never re-hit the same line" regardless of success or failure.

**Column layout detection (fuzzy, not positional):**

```python
def col(*names):
    for n in names:
        for j, h in enumerate(low):
            if n in h:
                return j
    return None
ti = col("type")
di = col("description", "desc", "mean", "what", "summary")
if di is None:
    di = 2 if ti is not None else 1     # no type col → col 1 is the description
```

This is the fix for a known bug documented in the comment: many sub-tables are 2-column `| Field | What it means |` with **no type column**. Earlier code defaulted `type` to column index 1, which caused the description text to be stored as the type (e.g. the gdrive `capabilities` object's children were assigned type `"can"` from truncated description text). The fix: `ti = col("type")` returns `None` when no type-named column exists, and the description index `di` is then set to column 1 rather than 2. If there is no description column either, the fallback applies based on whether a type column was found.

The full column-index map `ci` covers: `type`, `desc`, `null`, `fmt` (enum/format/units/values), `notes`.

**Row parsing loop:**

```python
while j < len(lines):
    ln = lines[j]
    if not ln.strip().startswith("|"):
        break
    if _is_divider(ln):
        j += 1
        continue
    cells = _split_row(ln)
    ...
    fields.append({
        "name": name, "type": get(ci["type"]), "description": get(ci["desc"]),
        "nullable": _parse_nullable(get(ci["null"])), "format": get(ci["fmt"]),
        "notes": get(ci["notes"]),
    })
```

Reads rows until a non-pipe line is encountered (end of table). Divider rows are skipped. Each data row is split into cells; missing columns return `""` via the safe `get(idx)` helper. The result is a list of field dicts with keys `name, type, description, nullable, format, notes`.

---

### `_parse(path)` — full document parser

This is the top-level parsing function that produces the complete overlay dict.

**Step 1 — catalog load for slug voting:**

```python
for r in arcade.query("SELECT integration_slug, stream FROM integration_streams"):
    stream2slug.setdefault(r["stream"], set()).add(r["integration_slug"])
```

Builds a reverse map `stream_name → set of known slugs` from the live ArcadeDB catalog. This is used to identify which integration slug each block of the markdown doc belongs to, grounded in real catalog data rather than guessed from doc titles.

**Step 2 — integration boundary detection:**

```python
bounds = [i for i, l in enumerate(lines) if l.strip().lower() == "## sources"]
blocks, start = [], 0
for end in bounds + ([n] if (not bounds or bounds[-1] < n - 1) else []):
    blocks.append((start, end))
    start = end + 1
```

Each `## Sources` line is treated as a hard integration boundary. The doc has 18 such lines (one per integration), yielding 18 blocks. The logic handles both the boundaries found and the final block after the last `## Sources` line.

**Step 3 — per-block slug identification by voting:**

```python
votes = {}
for name, _, _ in sections:
    for slug in stream2slug.get(name, []):
        votes[slug] = votes.get(slug, 0) + 1
slug = max(votes, key=votes.get) if votes else None
```

Within a block, each `##`-section name is looked up in the stream-to-slug map. The slug that matches the most stream names in the block wins. This is robust to doc sections that use slightly different naming — as long as the plurality of stream names match the catalog, the correct slug is selected. Blocks with zero votes (no streams matching the catalog) are silently skipped.

**Step 4 — per-stream section parsing:**

Each stream section spans `[hidx+1, next_section_header)`. Within that range, the parser dispatches on three patterns:

1. **Main field table** — a line starting with `|` and containing "field", "key", or "property" in the header triggers `_parse_field_table`. Fields are stored in `stream_fields` with `setdefault` so the first occurrence wins if the same name appears twice.

2. **Nested subfield section** — a `### stream.path (...)` header where the title contains a `.` triggers subfield parsing:

   ```python
   sm = re.match(r"^###\s+([\w.$\[\]]+)", ln)
   if sm and "." in sm.group(1):
       parent = sm.group(1).split(".", 1)[1].rstrip(".")
   ```

   The parent path is extracted by splitting on the first `.` (e.g. `events.event_properties` → parent = `event_properties`). The parser then scans forward to find the next `|`-starting table under the `###` header and parses it via `_parse_field_table`. The critical line:

   ```python
   i = next_i    # advance PAST the sub-table
   continue      # so the main-table branch can't re-grab it as flat top-level fields
   ```

   Without this advance, the main-table branch in the outer loop would re-encounter the sub-table's header row and parse its rows as flat top-level fields — the "subtable-leak" bug described in CLAUDE.md. The fix is to jump `i` past the sub-table and `continue` the outer loop.

3. **Edge-case bullets** — lines matching `**Edge cases` trigger collection of subsequent `- bullet` lines until a `**Source` or `##` boundary:

   ```python
   if re.match(r"^\*\*Edge cases", ln):
       t = i + 1
       while t < min(send, n) and not lines[t].startswith("**Source") and not lines[t].startswith("##"):
           b = lines[t].strip()
           if b.startswith("- "):
               edge_cases.append(b[2:].strip())
   ```

4. **Source URL** — a `**Source` line is regex-searched for an `https?://` URL which is stored as the `source` field for the stream.

**Output per stream:**

```python
ov[sname] = {
    "endpoint": endpoint,
    "fields": stream_fields,        # {field_name → field_dict}
    "subfields": subfields,         # {parent_path → [field_dicts]}
    "edge_cases": edge_cases,       # [str]
    "source": source,               # URL string or ""
}
```

---

### `load(path=None)` — mtime-cached entry point

```python
def load(path=None):
    path = path or DEFAULT_DOC
    if not os.path.exists(path):
        return {}
    mtime = os.path.getmtime(path)
    if _cache["path"] == path and _cache["mtime"] == mtime and _cache["data"] is not None:
        return _cache["data"]
    data = _parse(path)
    _cache.update(path=path, mtime=mtime, data=data)
    return data
```

Returns the full overlay dict, reparsing only when the file has changed on disk. The `mtime` check means the schema doc can be edited and the server automatically picks up the changes on the next request, with no restart required. If the file does not exist, returns an empty dict rather than raising.

---

### `for_stream(slug, stream, path=None)` — single-stream accessor

```python
def for_stream(slug, stream, path=None):
    return (load(path).get(slug) or {}).get(stream)
```

The public API used by `schema.py`. Returns the curated metadata dict for a single `(slug, stream)` pair, or `None` if the pair is not documented. The `or {}` guard prevents a `KeyError` when a slug is present in the catalog but has no overlay entry.

---

## Data in → Data out

**Inputs:**
- `schemas/integrations_schema.md` (filesystem, `DEFAULT_DOC` or `INGEST_SCHEMA_DOC` env) — the flat markdown file containing all 18 integrations' curated schemas. Structure: per-integration block bounded by `## Sources` lines; within each block, `##`-level stream sections containing `| Field | Type | Description | Nullable | Enum/Format | Notes |` tables, `###`-level nested subfield tables, `**Edge cases**` bullet lists, `**Source**` URL lines.
- ArcadeDB `integration_streams` table — `integration_slug`, `stream` columns — read once per process lifetime for slug voting. Never written.

**Outputs:**
- Return value of `load()`: `dict[str, dict[str, dict]]` with shape:
  ```
  {
    "amplitude": {
      "events": {
        "endpoint": "GET https://...",
        "fields": {
          "$insert_id": {"name": "$insert_id", "type": "string", "description": "...",
                         "nullable": True, "format": "...", "notes": "..."},
          ...
        },
        "subfields": {
          "event_properties": [{"name": "...", ...}, ...],
          "user_properties":  [{"name": "...", ...}, ...]
        },
        "edge_cases": ["Dollar-sign prefix is literal...", ...],
        "source": "https://www.docs.developers.amplitude.com/..."
      },
      "users": {...},
      ...
    },
    "stripe": {...},
    ...
  }
  ```
- Return value of `for_stream(slug, stream)`: one stream's dict from the above structure, or `None`.
- Nothing is written to ArcadeDB or to disk.

---

## The moat

**Grounding without fabrication.** The overlay does not generate descriptions or invent field semantics — it parses them verbatim from a human-authored reference document that was hand-curated against 18 real API docs. Every description, nullable flag, enum value, and edge-case note in the UI is a direct parse of that document. The `seen_in_data: false` flag (set by `schema.py`) makes the boundary explicit: the UI shows the documentation but visually distinguishes fields never observed in real payloads. This is the anti-hallucination discipline applied to schema metadata, not just KG facts.

**The slug-identification algorithm prevents misattribution.** Rather than relying on doc section titles to match integration names (fragile, drift-prone), the parser votes stream names against the live `integration_streams` catalog. The plurality-slug approach means renaming an integration in the doc without updating the catalog still produces the correct attribution as long as most stream names match. A naive parser would silently attach all of Stripe's field descriptions to Amplitude the moment the section header changed.

**The subtable-leak fix and the type-column detection fix prevent garbage metadata.** Both bugs were real and caught through the 22-agent audit described in CLAUDE.md: (1) without the `i = next_i; continue` advance after parsing a `###` sub-table, the sub-table rows leaked as flat top-level fields under the wrong names (the gdrive `capabilities` children surfaced as top-level fields with type `"can"` from truncated description text); (2) without the `ti = col("type")` null-check, a 2-column `| Field | What it means |` table stored the description string as the type. Both bugs were silent — they produced valid-looking but wrong data that would have misled users in the field-selection UI and downstream projection. The fixes are defensive: they handle the real structural diversity of the 18-integration doc rather than assuming a single table format.

**Mtime-based cache invalidation enables live doc editing.** The overlay is expensive to re-parse (163 sections, ~4,884 documented fields, 342 subtables) but changes to the markdown doc are picked up automatically on the next request without a server restart. This matters during integration onboarding: a PM can edit the schema doc to add edge-case notes or correct a nullable flag, and the field-selection UI reflects the change immediately.

**Cost discipline.** The entire parse is pure Python string/regex operations — no LLM, no embedding model, no network call beyond the single ArcadeDB catalog read at first parse. Once cached, `for_stream` is a dict lookup. The curated annotations are human-authored once; the parser just reads them. This is the cost principle applied at schema layer: the expensive human curation happens once offline; the runtime path is near-free.

**Scale through document structure, not hardcoding.** The 18 integration boundaries, stream sections, and subfield hierarchies are discovered structurally from the document (`## Sources` as boundaries, `##` as streams, `###` with `.` as subfields) rather than hardcoded per-integration. Adding a 19th integration means updating the markdown doc and the catalog; no code changes required.

---

## Website angle

- **"18 integrations, every field explained — automatically."** Atmos parses its own curated API reference (113 stream sections, 4,884 documented fields across Stripe, Jira, GitHub, Zendesk, Sentry, Mixpanel, Amplitude, and 11 more) and surfaces descriptions, nullability, enums, and edge-case warnings directly in the field-selection UI — without a data engineer manually configuring each connector.

- **"Docs-grounded, not LLM-hallucinated."** Every field description in Atmos's field picker traces back to a verbatim parse of the human-curated API reference. Fields documented but never seen in real data are visually flagged (`DOC` badge) so users always know what is real vs. theoretical — the same anti-hallucination discipline that governs the KG applies to the schema layer.

- **"Live doc editing, zero restart."** The schema overlay is mtime-invalidated: edit the reference doc on disk and the field-selection UI reflects the change on the next request. No redeployment, no cache flush, no engineering ticket required.
