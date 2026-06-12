# lookup_tools.py — Composable, zero-LLM record retrieval over 18 integrations

**`brain/read/lookup_tools.py`** · subsystem: Read Path · Evidence & Lookup · ~398 lines · runs in **system python3** (spawned as `brain.read.investigate_all` subprocess via `/api/investigate` SSE endpoint)

---

## What it is

`lookup_tools.py` is the pure-retrieval engine behind Atmos's "lookup" route — the fast path that answers factual questions like "latest jira tickets on DTF printing" or "all open issues about checkout errors" without spinning up the full investigation. It provides a composable, zero-LLM toolkit of four query surfaces (single-integration search, cross-integration fan-out, single-record detail, schema discovery) that compose integration filtering, keyword AND-matching, semantic cosine recall, structured-field filtering, and time-window bounding over the KG singleton that lives entirely in memory. Because every query runs against the already-loaded in-memory graph with no per-query DB round-trips and no model calls, lookup answers arrive in under a second even across all 18 integrations simultaneously.

---

## Where it sits

**Callers:**
- `brain/read/lookup_agent.py` — the agentic lookup layer that plans tool sequences and calls these functions as its action repertoire (`search_records`, `multi_integration_search`, `get_record`, `list_streams`, `distinct_field_values`).
- `brain/read/evidence_tools.py` — shares the same KG singleton; the evidence analyst layer calls into these functions for scoped event counting and sampling.
- `brain/read/investigate_all.py` — routes `R0=lookup` queries here via `lookup_agent`.

**Calls into:**
- `brain.config` — all `LOOKUP_*` knobs (limits, semantic recall depth, per-integration caps, field path catalog, integration synonyms).
- `brain.embedder` — `embedder.embed([query])` for semantic candidate generation (EmbeddingGemma 768-d, MPS-accelerated; called at most once per `multi_integration_search` invocation, result reused across the per-integration fan-out legs via the `_qvec` passthrough).
- `brain.s_mapper` — `s_mapper.map_fields(integration, stream, structured_fields)` for typed field extraction; the catalog in `config.LOOKUP_FIELD_PATHS` is authoritative and overrides `s_mapper` on contested field names.
- `kg` (graph singleton, `brain/read/kg.py`) — `.signals`, `.signals_for_integration()`, `.topk_signals()`, `.signal_timestamp()`, `.label()`, `.facts`, `.neighbors()`.

**Downstream consumers:**
- `lookup_agent.py` formats the returned dicts into agent tool receipts and SSE streamed plan cards.
- The frontend `Investigation.js` / `CaseReport.js` renders lookup results as cited record cards with timestamps, field badges, and entity links.

**DB tables touched (READ ONLY):**
- `signal_clean` (via the in-memory KG snapshot): `normalized_text`, `embed_text`, `structured_fields`, `embedding`, `integration`, `stream`, `external_id`.
- `kg_node_facts` (via `kg.facts`): predicate/value pairs surfaced in `get_record`.
- `kg_edges` (via `kg.neighbors`): `MENTIONS` and `REL_*` edges surfaced in `get_record` entity list.

No writes to any table.

---

## Code walkthrough

### Module-level constants and lookup tables

```python
_ALIASES = {"google drive": "gdrive", "g drive": "gdrive", "google docs": "gdrive",
            "microsoft teams": "teams", "ms teams": "teams"}
```
A small hard-coded alias table that normalizes common user-typed forms of integration names to their canonical slugs before any other lookup.

```python
_RESERVED_FIELDS = {lk for paths in config.LOOKUP_FIELD_PATHS.values() for lk in paths}
```
Builds the set of logical field names (`status`, `priority`, `assignee`, `title`, `labels`, `type`, `channel`, `team`, `space`, `severity`, `role`, `tags`, `author`, `owner`, `category`) that are **catalog-owned**. This prevents `s_mapper`'s generic `tail_type` logic from overwriting them — `s_mapper` conflates many things to `"status"` (zendesk `role`, sentry `platform`, datadog `tag`), so catalog entries must win.

```python
_DT_MIN = datetime.min.replace(tzinfo=timezone.utc)
_DT_MAX = datetime.max.replace(tzinfo=timezone.utc)
```
Sentinel aware datetimes used as stable sort keys for records with no derivable timestamp — ensures `None`-timestamps sort last for `latest` and first for `oldest` without raising.

```python
_FIELD_SYNONYMS = {
    "open": ("open", "opened", "active", "unresolved", "new", "to do", "todo",
             "in progress", "in_progress", "triage", "backlog", "reopened", ...),
    "closed": ("closed", "done", "resolved", "completed", "fixed", "merged", ...),
    "failed": ("failed", "failure", "declined", "error", "errored", "unsuccessful"),
    "succeeded": ("succeeded", "success", "successful", "paid", "captured", ...),
    "high": ("high", "urgent", "critical", "fatal", "error", "p1", "p0", "sev-1", ...),
    "low": ("low", "minor", "trivial", "info", "warning", "warn", "debug", "p3", ...),
}
```
Status and priority synonym expansion. When a user filters `status=open`, this table expands the match to cover Jira's `To Do`, Linear's `In Progress`, Sentry's `unresolved`, etc. — 18 tools each with their own vocabulary get resolved to 6 canonical intents. The match uses case-insensitive substring, so `"backlog"` in a Jira status still matches `"open"`.

```python
_FIELD_ALIASES = {
    "assignee": ("assignee", "owner", "assigned_to", "assigned", "author"),
    "priority": ("priority", "severity"),
    "label": ("labels", "tags", "label"),
    "state": ("status", "state"),
    ...
}
```
Field-name alias chains. GitHub has `author` not `assignee`; Sentry/Datadog have `severity` not `priority`; GitHub uses `labels` while Datadog uses `tags`. `_resolve_field` walks these chains in priority order — the first non-empty hit wins.

---

### `_present_integrations(kg)`

```python
return {(s.get("integration") or "").lower() for s in kg.signals.values()}
```
Returns the set of integration slugs actually present in the loaded KG. Used to validate user-supplied names against reality before any query.

---

### `_normalize_integrations(kg, names)`

Resolves user-supplied integration names (single string or list) to the canonical slugs that exist in the KG. Processing order:
1. Lowercase and strip each name.
2. Apply `_ALIASES` (`"google drive"` → `"gdrive"`).
3. Check directly against `_present_integrations(kg)`.
4. Fall back to `config.LOOKUP_INTEGRATION_SYNONYMS` — a config-level synonym map (e.g. `"tickets"` → `("zendesk", "intercom", "jira")`; `"errors"` → `("sentry", "datadog")`; `"analytics"` → `("amplitude", "mixpanel", "posthog")`).

Returns an empty set (meaning "all integrations") when names is empty or None. This is the clean separation between "user didn't specify" (empty set → include all) and "user typed something unrecognized" (empty set → also all, graceful).

---

### `_as_text(v)`

Recursively flattens any field value to a searchable string:
- `str` → returned as-is.
- `list` → recursively flatten each element, join with space.
- `dict` → extract the first non-None string from priority keys `["name", "displayName", "value", "label", "title", "plain_text"]`.
- `bool` / `int` / `float` → `str()`.
- `None` → `""`.

This handles the deeply nested structures returned by the 18 different APIs (Jira nested objects, Notion rich-text arrays, GitHub user dicts) uniformly.

---

### `_dig(obj, parts)`

Dot-path traversal that treats lists as transparent:
- Empty `parts` → return `obj`.
- `obj` is a list → map `_dig(el, parts)` over each element, flatten, drop empty/None.
- `obj` is a dict → recurse with `obj.get(parts[0])` and `parts[1:]`.
- Otherwise → `None`.

This powers the `config.LOOKUP_FIELD_PATHS` catalog: paths like `"fields.status.name"` (Jira), `"assignees.name"` (GitLab — the list-transparent behavior flattens the assignee array), `"labels.name"` (GitHub — same), or `"properties.Status.select.name"` (Notion nested object chain) all work with the same traversal.

---

### `_filterable_fields(kg, sid)`

Builds a `{logical_field: str_value}` dict for one record. Two-pass approach with a strict priority:

**Pass 1 — catalog (authoritative for named logical fields):**
```python
for logical, dotpaths in config.LOOKUP_FIELD_PATHS.get(integ, {}).items():
    for dp in dotpaths:
        v = _dig(sf, dp.split("."))
        txt = _as_text(v)
        if txt:
            out[logical] = txt
            break
```
For each `(integration, logical_field)` in the catalog, tries the listed dot-paths in order, taking the first non-empty value. This means Jira's `status` comes from `fields.status.name`, Datadog's from `attributes.state` or `overall_state`, etc.

**Pass 2 — s_mapper (fills OTHER typed fields):**
```python
mapped = s_mapper.map_fields(integ, stream, sf)
for t in mapped.get("triples", []):
    tail, tt = t.get("tail"), t.get("tail_type")
    if tail and tt and tt not in out and tt not in _RESERVED_FIELDS:
        out[tt] = str(tail)
```
s_mapper typed triples (version, customer, money, event, person...) are added only for types NOT already in `out` and NOT in `_RESERVED_FIELDS`. The `try/except` swallows any s_mapper failure silently — the catalog result is always returned even if s_mapper crashes on an unusual record.

---

### `_record(kg, sid, score=None)`

Builds the standard record dict returned by all search functions:
```python
{
    "id": sid,
    "integration": ...,
    "stream": ...,
    "external_id": ...,
    "label": kg.label(sid),
    "text": (normalized_text or embed_text).strip()[:config.LOOKUP_TEXT_PREVIEW],  # default 600 chars
    "timestamp": ts.isoformat() if ts else None,
    "fields": _filterable_fields(kg, sid),
    "score": round(float(score), 4) if score else None,
}
```
Text preview falls back from `normalized_text` to `embed_text` (the enrichment sentence built from structured fields for route-S records that have no real text). Score is rounded to 4 decimal places.

---

### `_parse_date(s)` and `_ts_key(r)`

`_parse_date` normalizes any ISO-format date string (with or without timezone, with or without `Z` suffix) to an aware UTC datetime. Used for the `since`/`until` window filter.

`_ts_key(r)` parses the already-serialized `timestamp` string in a record dict back to an aware datetime for post-retrieval sort. The comment explains the specific correctness problem it solves:
```python
# jira emits -04:00, other tools +00:00, and string-sorting
# those mis-orders 'latest'
```
String comparison of `"2024-03-01T12:00:00-04:00"` vs `"2024-03-01T15:00:00+00:00"` (same moment) would mis-sort these; only aware datetime comparison is correct.

---

### `_field_match(have, want)` and `_resolve_field(ff, fn)`

`_field_match`: case-insensitive substring match with synonym expansion:
```python
hl = str(have).lower()
wl = str(want).lower()
return wl in hl or any(syn in hl for syn in _FIELD_SYNONYMS.get(wl, ()))
```
If `want` is a known synonym key (`"open"`, `"high"`, etc.), the expansion terms are also tested. Substring match (not equality) handles multi-word values like `"In Progress"` matching `"in_progress"`.

`_resolve_field`: walks the `_FIELD_ALIASES` chain for a requested field name, returning the first non-empty value found:
```python
for cand in _FIELD_ALIASES.get(fn, (fn,)):
    v = ff.get(cand)
    if v not in (None, ""):
        return v
return ff.get(fn)
```
A filter `assignee=alice` will find `alice` whether the record stored it under `assignee`, `owner`, `assigned_to`, `assigned`, or `author`.

---

### `_apply_sort(kg, records, sort)`

Post-retrieval sort on a list of already-built record dicts. Three modes:
- `"latest"`: sort by `_ts_key(r)` descending; `None`-timestamps sort last via `_DT_MIN`.
- `"oldest"`: sort by `_ts_key(r)` ascending; `None`-timestamps sort last via `_DT_MAX`.
- `"relevance"` (default): sort by `(score, timestamp)` descending — score is the primary key, recency is the tie-breaker.

This function is used only in the `multi_integration_search` merge step; `search_records` sorts candidate IDs directly before building records, avoiding the cost of building all records before cutting to the page.

---

### `search_records(...)` — the workhorse

```python
def search_records(kg, *, integrations=None, keywords=None, semantic_query=None,
                   field_filters=None, stream=None, since=None, until=None,
                   sort="relevance", limit=None, offset=0, _qvec=None):
```

All parameters are optional; any subset composes. Five sequential filter stages, each narrowing the candidate set:

**Stage 1 — integration + stream restrict:**
```python
ints = _normalize_integrations(kg, integrations)
restrict = None
if ints:
    restrict = set()
    for ix in ints:
        restrict |= kg.signals_for_integration(ix)
if stream:
    sset = {sid for sid, s in kg.signals.items()
            if (s.get("stream") or "").lower() == str(stream).lower()}
    restrict = (restrict & sset) if restrict is not None else sset
```
`restrict=None` means "no integration filter, all signals eligible."

**Stage 2 — candidate generation (semantic vs. full restrict):**

A critical design decision is documented in the code comment:
```python
# Semantic recall CAPS the pool (top-k by cosine), so it must drive candidate generation
# ONLY for a relevance sort. For latest/oldest (a recency query) capping by cosine first
# would drop genuinely-recent records that aren't similar to the query phrase — e.g.
# "latest jira tickets" missed the newest ticket because it wasn't in the top-120 by cosine.
```
For `sort="relevance"` with a semantic query: embed the query (or reuse `_qvec`), call `kg.topk_signals(qv, k=max(limit*5, LOOKUP_SEMANTIC_RECALL=120), restrict=restrict)`, store cosine scores in `scores{}`. For `sort="latest"/"oldest"`: skip semantic entirely, use the full restrict set (or all signals).

**Stage 3 — keyword AND-filter:**
```python
text = _kw_text(kg.signals.get(sid) or {})  # normalized_text + embed_text, lowercased
hits = sum(1 for kw in keywords if kw in text)
if hits == len(keywords):  # ALL keywords must match (AND semantics)
    kept.add(sid)
    scores.setdefault(sid, hits / len(keywords))
```
`_kw_text` concatenates `normalized_text` and `embed_text` (the enrichment sentence), so keywords match against both the original normalized text AND the field-value sentence generated for route-S records.

**Stage 4 — structured-field filters:**
```python
if all(_field_match(_resolve_field(ff, fn), want) for fn, want in field_filters.items()):
    kept.add(sid)
```
All field constraints must hold simultaneously (AND). `_resolve_field` handles cross-integration name aliasing; `_field_match` handles vocabulary synonyms.

**Stage 5 — date window:**
Records with no derivable timestamp are excluded when either bound is set (rather than treated as in-range — a conservative, correct default).

**Sorting and pagination — lazy record construction:**
```python
if sort == "latest":
    ordered = sorted(cand, key=lambda sid: kg.signal_timestamp(sid) or _DT_MIN, reverse=True)
...
return {
    "total": total,
    "records": [_record(kg, sid, scores.get(sid)) for sid in ordered[offset:offset + limit]],
    ...
}
```
The sort key is computed on raw signal IDs (a cheap cached timestamp lookup). `_record()` — which calls `_filterable_fields` (two-pass s_mapper traversal) — is called only for the `limit`-sized page, not all `total` candidates. This keeps the per-query cost proportional to the page size, not the result set size.

Returns:
```python
{
    "total": int,            # full result-set size before pagination
    "records": [...],        # page of _record() dicts
    "applied": {             # receipt of what filters were used
        "integrations": sorted_list | "all",
        "keywords": [...],
        "semantic": bool,
        "field_filters": {...},
        "stream": str | None,
        "since": str | None,
        "until": str | None,
        "sort": str,
    }
}
```

---

### `multi_integration_search(...)` — no-starvation cross-tool fan-out

```python
def multi_integration_search(kg, *, keywords=None, semantic_query=None, field_filters=None,
                             integrations=None, per_integration=None, total_limit=None,
                             sort="relevance", since=None, until=None):
```

Runs `search_records` for each integration independently and then merges:

```python
qv = embedder.embed([semantic_query])[0] if semantic_query else None
for ix in sorted(ints):
    r = search_records(kg, integrations=[ix], ..., _qvec=qv, limit=per_integration)
    if r["records"]:
        groups.append({"integration": ix, "count": r["total"], "records": r["records"]})
        merged.extend(r["records"])
merged = _apply_sort(kg, merged, sort)[:total_limit]
groups.sort(key=lambda g: -g["count"])
```

Key decisions:
- `qv` is computed ONCE and passed as `_qvec` to each per-integration leg — one embedding call for N integrations.
- `per_integration` (default: `LOOKUP_PER_INTEGRATION=5`) gives each tool equal depth. Without this, a high-volume integration (Jira with 300 records) would crowd out Sentry (20 records) in a global top-K.
- `total_limit` (default: `LOOKUP_FANOUT_TOTAL=40`) caps the merged global result.
- Integrations with zero matching records are excluded from `groups` (clean output — no empty buckets).
- `groups` are sorted by descending record count (most-relevant integration first in the response).

Returns:
```python
{
    "groups": [{"integration": str, "count": int, "records": [...]}],  # per-tool results
    "merged": [...],  # global top-N after cross-integration re-sort
    "integration_counts": {"jira": 12, "github": 5, ...}
}
```

---

### `get_record(kg, signal_id)` — full single-record detail

```python
rec = _record(kg, signal_id)
rec["structured_fields"] = s.get("structured_fields") if isinstance(s.get("structured_fields"), dict) else {}
rec["facts"] = [{"predicate": f.get("predicate"), "value": f.get("value")}
                for f in (kg.facts.get(signal_id) or [])]
rec["entities"] = sorted({kg.label(nbr) for nbr, _e in kg.neighbors(signal_id, ["MENTIONS", "REL_"])})
```

Extends the standard `_record` dict with:
- Full `structured_fields` dict (the raw JSON payload from the integration, not just the preview text).
- `facts`: the KG-verified triples from `kg_node_facts` (predicate + value pairs proved by NLI).
- `entities`: the canonical labels of all entities this signal MENTIONS or has a REL edge to, as a sorted deduped list.

The doc comment notes: "Mirrors the /api/graph/node payload so the frontend panel works." This means the lookup detail view and the KG graph explorer show the same depth of information about a signal.

---

### `list_streams(kg, integration)` — schema discovery

```python
ix = _norm1(kg, integration)
sids = kg.signals_for_integration(ix)
streams, fields = {}, set()
for sid in sids:
    st = (kg.signals.get(sid) or {}).get("stream") or "?"
    streams[st] = streams.get(st, 0) + 1
for sid in list(sids)[:30]:  # sample 30 records for field names
    fields.update(_filterable_fields(kg, sid).keys())
return {
    "integration": ix,
    "streams": [{"stream": s, "count": n} for s, n in sorted(streams.items(), key=lambda x: -x[1])],
    "filterable_fields": sorted(fields)
}
```

Counts records per stream and samples up to 30 records to discover which filterable fields are actually populated. Used by the lookup agent to learn a tool's schema before planning a search (e.g., "what streams does Jira have? what fields can I filter on?").

---

### `distinct_field_values(kg, integration, field, stream=None, limit=40)` — vocabulary enumeration

```python
for sid in kg.signals_for_integration(ix):
    v = _filterable_fields(kg, sid).get(fl)
    if v not in (None, ""):
        counts[str(v)] = counts.get(str(v), 0) + 1
vals = sorted(counts.items(), key=lambda x: -x[1])[:limit]
return {"field": field, "values": [{"value": v, "count": n} for v, n in vals]}
```

Enumerates the actual values present for a given field in a given integration, frequency-sorted. For example, Jira `status` → `[{value: "Done", count: 45}, {value: "In Progress", count: 23}, ...]`. Used by the lookup agent to map a user's intent (e.g., "open issues") to the integration's actual vocabulary before filtering.

---

## Data in → Data out

**Inputs:**

| Source | Fields consumed |
|--------|----------------|
| KG singleton (`kg.signals`) | `integration`, `stream`, `external_id`, `normalized_text`, `embed_text`, `structured_fields`, `embedding` (via `topk_signals`) |
| KG timestamps (`kg.signal_timestamp`) | Derived from `structured_fields` at query time (95.6% coverage across 18 integrations) |
| KG facts (`kg.facts`) | `predicate`, `value` (get_record only) |
| KG edges (`kg.neighbors`) | `MENTIONS`, `REL_*` edge targets (get_record only) |
| `config.LOOKUP_FIELD_PATHS` | Per-integration dot-path catalog for 14 integration × field combos |
| `config.LOOKUP_INTEGRATION_SYNONYMS` | `"tickets"` → `(zendesk, intercom, jira)`, etc. |
| `config.LOOKUP_*` limits | `MAX_LIMIT=50`, `DEFAULT_LIMIT=20`, `PER_INTEGRATION=5`, `FANOUT_TOTAL=40`, `SEMANTIC_RECALL=120`, `TEXT_PREVIEW=600` |

**Outputs:**

| Function | Return shape |
|----------|-------------|
| `search_records` | `{total: int, records: [_record], applied: {receipt}}` |
| `multi_integration_search` | `{groups: [{integration, count, records}], merged: [_record], integration_counts: {str: int}}` |
| `get_record` | `_record` + `{structured_fields, facts, entities}` |
| `list_streams` | `{integration, streams: [{stream, count}], filterable_fields: [str]}` |
| `distinct_field_values` | `{field, values: [{value, count}]}` |

**`_record` shape:**
```python
{
    "id": str,
    "integration": str,
    "stream": str,
    "external_id": str,
    "label": str,
    "text": str,         # up to 600 chars
    "timestamp": str,    # ISO 8601 aware, or null
    "fields": {str: str},# logical_field → str_value
    "score": float | None
}
```

---

## The moat

**Cross-integration vocabulary unification without a schema.** The fundamental problem is that 18 different SaaS tools each invented their own field names and status vocabularies. `lookup_tools.py` solves this with three interlocking mechanisms: (1) `config.LOOKUP_FIELD_PATHS` — a catalog grounded in the actual `structured_fields` payloads stored during ingestion, not invented; (2) `_FIELD_ALIASES` — field-name aliasing across integration shapes; (3) `_FIELD_SYNONYMS` — status/priority vocabulary expansion. A user can type `status=open` and the query correctly matches Jira `"To Do"`, Linear `"In Progress"`, Sentry `"unresolved"`, GitHub `"open"`, and Datadog `"active"` in one pass. This would silently fail for any system that either normalizes into a rigid schema (losing integration-specific nuance) or requires per-tool queries (no cross-tool answer).

**Semantic recall without per-query LLM cost.** The EmbeddingGemma vector is already materialized in the KG for every signal. `topk_signals` is a pre-built ANN index over these vectors. A semantic lookup over 2,182 signals costs one embedding call (the query phrase) plus an in-memory dot-product scan — no API call, no latency tail. The `_qvec` passthrough in `multi_integration_search` embeds the query exactly once and reuses the vector across all 18 per-integration legs.

**Recency queries cannot be broken by semantic relevance caps.** The code contains an explicit, measured fix:
```python
# "latest jira tickets" missed the newest ticket because it wasn't in the top-120 by cosine.
```
For `sort="latest"` or `"oldest"`, semantic pre-filtering is bypassed entirely — the full filtered set is used, and cosine scoring is irrelevant to the result. This is a correctness guarantee: recency and relevance are orthogonal axes and must be handled orthogonally.

**Lazy record construction prevents O(N) cost on large result sets.** Sorting is done on raw signal IDs using only cheap pre-cached keys (KG timestamp, cosine score). The expensive `_filterable_fields` traversal (two-pass s_mapper + catalog) is called only for the `limit`-sized page. For a lookup returning `total=450` but `limit=20`, the field extraction cost is 20 records, not 450.

**No-starvation cross-tool fan-out.** `multi_integration_search` enforces `per_integration=5` as a per-tool depth before global merging. Without this, a high-volume integration (Jira with 300 matching records) would occupy all 40 slots in the global result, making it impossible to surface a relevant Sentry error alongside Jira issues. The equal-depth-then-merge pattern is the correct algorithm for cross-tool "what's happening everywhere?" queries.

**s_mapper override protection.** The `_RESERVED_FIELDS` guard prevents `s_mapper`'s generic `tail_type` from polluting the catalog-owned fields. Without it, `s_mapper` would overwrite the correct `status` for zendesk (from `ticket_state`) with its own `"status"` type inferred from an unrelated field. This was a real identified failure mode, documented in the code.

**Timezone-aware sort across heterogeneous tools.** Jira timestamps use `-04:00` offsets; most other tools use `+00:00`. String-sorting these ISO strings would mis-order records at timezone boundaries. The `_ts_key` aware datetime parse is the only correct solution, and it is applied uniformly across the codebase through this single helper.

---

## Website angle

- **"Ask about any tool, in plain English."** A user can type "open high-priority jira and linear tickets from this week" and get a unified, correctly filtered answer — without writing a query, knowing field names, or navigating 18 separate dashboards. The proof point: a single call to `multi_integration_search` with `status=open`, `priority=high`, `since=this week` resolves across Jira `"To Do"/"In Progress"`, Linear `"In Progress"/"Triage"`, Sentry `"unresolved"`, and GitHub `"open"` simultaneously.
- **"Sub-second answers with zero LLM cost."** The retrieval layer runs entirely in memory against the pre-built KG snapshot — one embedding call (milliseconds on MPS) + in-memory scan. No per-query API calls, no hallucination risk from a generative model answering a factual question. Speed and correctness are the same architectural decision.
- **"Every answer cites its source."** The `applied` receipt returned with every search result is a machine-readable record of exactly which filters, integrations, semantic flags, and sort were used — so the lookup agent can cite its methodology, and a PM can reproduce or refine any result.
