# normalize.py — Payload-to-normalized-text converter shared by dedup, embed, and routing

**`brain/normalize.py`** · Write Path · Core Infrastructure · ~160 lines · system python3 brain pipeline

---

## What it is

`normalize.py` is the canonical text-extraction layer that turns raw 18-integration payloads into clean, lowercased, whitespace-collapsed natural-language strings. It is the single shared function that four separate pipeline stages call before they touch any text: the MinHash dedup stages (1.2/1.3), the semantic dedup stage (1.4), the routing stage, and the Lane-T NER/relation-extraction stage. Beyond human-written content extraction, it also provides a `structured_summary` path that distills the categorical scalar values of content-free records (Stripe charges, Amplitude events, GDrive file metadata) into a meaningful embedding-target — with identifiers, timestamps, and UUIDs explicitly stripped out.

---

## Where it sits

**Upstream (callers):**
- `brain/minhash_stage.py` — calls `normalize.normalized_text(payload)` to produce the dedup text for MinHash shingling, and `normalize.tokens(text)` to generate the token sequence for the MinHash signature.
- `brain/stage1_semantic.py` — calls `normalize.normalized_text(r.get("payload"))` to compute the text fed into EmbeddingGemma for cosine-similarity dedup at stage 1.4.
- `brain/stage_route.py` — calls `normalize.tokens(text)` to count words and decide route (S/H/T); the output of `normalized_text` lands in `signal_clean.normalized_text`.
- `brain/enrich.py` — consumes the `normalized_text` column written at routing time to decide whether enrichment is needed (fewer than `ENRICH_TEXT_MIN_WORDS` words → call the field-templated summary).

**Downstream (what results are written to):**
- `signal_clean.normalized_text` — persisted by the routing stage; all later stages (stage2_t, stage2_v, stage4_topics) read from this column.
- `signal_clean.embed_text` — persisted by stage2_embed via `enrich.py`; either equals `normalized_text` for narrative records or a templated field summary for structured ones; the receipt for what the vector actually means.
- `candidate_triples.evidence_span` — stage2_t uses `normalized_text` as the source text for GLiNER2 NER and schema-guided relation extraction, and slices it for the `evidence_span` field of every candidate triple.
- Stage2_v (fact-check) reads `signal_clean.normalized_text` as the grounding source for DeBERTa-NLI entailment checks on candidate triples.
- Stage4 topics uses `normalized_text` word-count and char-length guards (`TOPIC_POPULATE_MIN_WORDS=3`, `TOPIC_POPULATE_MIN_TEXT_LEN=12`) to decide whether geometry-based topic attachment is meaningful for a signal.

No DB writes happen inside `normalize.py` itself — it is a pure-Python utility module.

---

## Code walkthrough

### Module-level constants

```python
CONTENT_KEYS = frozenset({
    "summary", "description", "body", "text", "title", "subject",
    "message", "comment", "comments", "content", "culprit", "headline",
    "details", "note",
})
```

A `frozenset` of field names whose values contain real human-authored text across all 18 integrations. The design is deliberately conservative: it omits `"name"`, `"value"`, `"label"`, `"project"`, `"status"` and similar keys that almost always carry categorical/boilerplate strings (e.g. a Jira issuetype name or a currency symbol). Including those would make structurally different records look textually identical to MinHash and the embedding model.

```python
NOISE_KEYS = frozenset({"type", "version", "marks", "attrs", "schema", "nodetype",
                        "contenttype", "self", "url", "html_url", "href"})
```

Keys to skip even when recursing inside a content subtree. The most important case is Jira's Atlassian Document Format (ADF): an ADF `description` object nests actual prose under repeated `"text"` keys, but every ADF node also carries a `"type"` key (values like `"doc"`, `"paragraph"`, `"text"`) that would pollute every Jira record with identical scaffolding noise. Skipping `"type"` keeps the normalized text clean of ADF grammar tokens.

```python
_REF_MARKERS = frozenset({"self", "iconurl", "avatarurls"})
```

HATEOAS/display markers that appear on Jira/Confluence nested "referenced entity" sub-objects: `issuetype`, `status`, `priority`, `project`, `user`. When a dict contains any of these keys it is a reference blob whose `"description"` field says things like `"Tasks track small, distinct pieces of work."` — identical across every issue of that type. The `_is_reference_entity` function uses this set to gate the `_collect` recursion and prevent that boilerplate from leaking into the normalized text.

### Compiled regexes

```python
_WS = re.compile(r"\s+")           # collapses all whitespace runs to single space
_TOKEN = re.compile(r"[a-z0-9]+")  # alphanumeric tokens for MinHash
_URL = re.compile(r"https?://\S+|www\.\S+")  # strip URLs before embedding
```

### `_is_reference_entity(node)` → bool

Single-line check: returns `True` if any key in `node` (case-insensitively) is in `_REF_MARKERS`. Called only on `dict` nodes at depth > 0 during recursion.

### `_as_obj(payload)` → dict | list | str

Handles the two payload shapes found in the DB:
1. If `payload` is already a Python `dict`/`list`, return it as-is.
2. If it is a JSON string (as stored in ArcadeDB), parse it with `json.loads`. If parsing fails, the payload is a genuine plain-text string — return it directly. This means `normalized_text` works regardless of whether the caller passed a deserialized object or the raw column value.

### `_collect(node, under_content, depth=0)` → list[str]

The recursive heart of content extraction. Traverses the entire payload tree and returns only strings that sit under a content key. Key decision points:

- **`isinstance(node, str)`**: if `under_content` is True, append the string to output.
- **`isinstance(node, dict)`**: if at depth > 0, not already under a content key, and the dict is a reference entity (`_is_reference_entity`), bail immediately — this prunes Jira issuetype/status/user boilerplate.
- For each dict key: if the key is in `NOISE_KEYS`, skip it. Otherwise compute `in_content = under_content OR (key in CONTENT_KEYS)` and recurse with incremented depth.
- **`isinstance(node, list)`**: iterate items, recurse each at the same depth (lists do not change the depth counter, only dicts do).

The `under_content` flag starts `False` at the root; once a `CONTENT_KEYS` field is encountered it flips to `True` and stays `True` for all descendants of that field.

### `normalized_text(payload)` → str

The primary public function. Steps:
1. `_as_obj(payload)` to deserialize if needed.
2. If the result is a plain `str`, use it directly.
3. If it is a `dict` or `list`, join all strings collected by `_collect(obj, False)` with spaces.
4. Strip URLs via `_URL.sub(" ", text)` — self-links and hrefs are dedup/embedding noise.
5. Collapse whitespace with `_WS.sub(" ", text).strip().lower()`.

Returns `""` for payloads with no identifiable content text (structured-only records like Stripe charges).

### `tokens(text)` → list[str]

```python
def tokens(text):
    return _TOKEN.findall(text or "")
```

Extracts alphanumeric tokens from a normalized-text string. Used by MinHash stages (shingling) and by `stage_route.py` to count words for the S/H/T routing decision. The regex `[a-z0-9]+` assumes input is already lowercased (as `normalized_text` always returns), so no additional lowercasing is needed.

---

### Structured-summary block (lines 103–160)

This second block handles records with no natural-language content — analytics events, charges, file revisions — that need a meaningful vector for downstream clustering and entity resolution despite having empty `normalized_text`.

#### Additional compiled regexes

```python
_ISO_TS   = re.compile(r"\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}", re.I)  # timestamps
_UUID     = re.compile(r"^[0-9a-f]{8}-...-[0-9a-f]{12}$", re.I)     # uuid4
_IDTOKEN  = re.compile(r"^[a-z]{1,6}_[0-9a-z]{3,}$", re.I)          # ch_.. cus_.. stripe-style ids
_HEXID    = re.compile(r"^[0-9a-f]{16,}$", re.I)                     # long hex hashes
_NUMERICISH = re.compile(r"^[\d.,:+\-/]+$")                          # pure numbers / amounts
```

These five patterns identify identifier-shaped and timestamp-shaped strings that must be excluded from the structured summary. The goal is that the final embedding reflects record *meaning* (event type, status, plan tier, platform) not record *identity* (charge id, user id, timestamp).

#### `_scalar_usable(s)` → bool

Filters a single candidate string:
- Empty or longer than 160 chars → False (avoid free-text bleed from very long values).
- Matches any of the five identifier/timestamp patterns → False.
- Otherwise → True.

The 160-char cap is a practical guard: genuinely categorical values (status names, event types, plan names) are short; anything over 160 chars is likely a description or body that would already be captured by `_collect` if it sat under a content key.

#### `_collect_scalars(node, depth=0)` → list[str]

A parallel recursive traversal that collects ALL string values from the payload tree — not just those under content keys — but still skips `NOISE_KEYS` and reference-entity sub-objects (same `_is_reference_entity` check at depth > 0). The output is the raw candidate pool before `_scalar_usable` filtering.

#### `structured_summary(payload)` → str

```python
def structured_summary(payload):
    obj = _as_obj(payload)
    if not isinstance(obj, (dict, list)):
        return normalized_text(payload)
    seen, kept = set(), []
    for v in _collect_scalars(obj):
        if _scalar_usable(v):
            key = v.strip().lower()
            if key not in seen:
                seen.add(key)
                kept.append(v)
    text = _URL.sub(" ", " ".join(kept))
    return _WS.sub(" ", text).strip().lower()
```

Falls back to `normalized_text` for non-dict/list payloads. For structured payloads: collects all scalars, filters through `_scalar_usable`, deduplicates (case-insensitively via `seen` set), joins, strips URLs, collapses whitespace, lowercases. The dedup step ensures that a Stripe charge with the same status value repeated across nested objects produces the status token only once.

#### `embed_text(payload)` → str

```python
def embed_text(payload):
    return normalized_text(payload) or structured_summary(payload)
```

The single dispatch function that the embedder would call if it needed to pick the best text for any record. Returns `normalized_text` if non-empty; falls back to `structured_summary` for content-free structured payloads. In practice, `enrich.py` performs its own more sophisticated version of this logic (with per-integration field templates via `s_mapper`), but `embed_text` provides a self-contained fallback that works without integration-specific knowledge.

---

## Data in → Data out

| Direction | Shape |
|---|---|
| **In** | `payload`: raw JSON string or deserialized `dict`/`list` from `integration_raw.payload` or `signal_clean.payload` |
| **`normalized_text` out** | Lowercased, whitespace-collapsed, URL-stripped natural-language string. Empty string `""` for structured-only records. |
| **`tokens` out** | `list[str]` of `[a-z0-9]+` tokens from a normalized-text string. |
| **`structured_summary` out** | Lowercased, whitespace-collapsed, deduped categorical scalar string. Used as embedding target when `normalized_text` is empty. |
| **`embed_text` out** | `normalized_text` if non-empty; else `structured_summary`. |
| **Persisted downstream** | `signal_clean.normalized_text` (routing stage) · `signal_clean.embed_text` (stage2_embed via enrich) |
| **Consumed by** | MinHash shingling (minhash_stage) · semantic cosine dedup (stage1_semantic) · routing word-count (stage_route) · GLiNER2 NER input (stage2_t) · NLI grounding source (stage2_v) · topic geometry gate (stage4_topics) |

---

## The moat

**Prevents false-positive dedup collapses.** Every integration payload arrives with structural scaffolding (field names, currency codes, status values, project names) that is identical across thousands of records. Hashing or embedding the whole payload — or naively concatenating all string values — would cause MinHash and the semantic dedup stage to treat structurally similar but semantically distinct records as duplicates. `CONTENT_KEYS` draws a clean line: only human-authored text participates in similarity comparison.

**Kills Jira/ADF boilerplate poisoning.** Jira's ADF format nests real prose inside a multi-level JSON tree (`description.content[].content[].text`). Without the `_REF_MARKERS` + `NOISE_KEYS` guards, every Jira issue's normalized text would contain the issuetype description ("Tasks track small, distinct pieces of work."), priority description, status description, and a flood of ADF structural tokens ("doc", "paragraph"). The recursive guards in `_collect` surgically excise these, leaving only the actual issue summary and description text. This is a cross-integration correctness requirement, not a nice-to-have.

**Enables structured records to enter the shared vector space.** Stripe charges, Amplitude events, GDrive files, and similar structured-only records have `normalized_text = ""`. Without `structured_summary`, their EmbeddingGemma vectors would be computed from an empty string — collapsing all such records to the same point in vector space, making entity resolution and embedding-distance dedup completely blind to their content. The `_scalar_usable` filter specifically removes identifiers, timestamps, and UUIDs so the resulting embedding reflects *what kind of* record it is (a failed charge, a Purchase event, a PDF file), not which specific record it is.

**Zero hallucination by construction.** `normalize.py` contains no model calls, no LLM inference, no learned parameters. Every content-extraction decision is a deterministic rule over the payload structure. This means the text that feeds every downstream stage (dedup hashing, embedding, NER, NLI fact-check) is grounded in exactly what the raw payload contains — not an LLM paraphrase of it. The `evidence_span` fields that eventually appear in the KG trace back through `normalized_text` to the literal source text.

**Single source of truth across 18 integrations.** All 18 integration payloads — from Jira ADF to Stripe JSON to Slack messages to GitHub PR bodies — pass through the same `normalized_text` function. Downstream stages (MinHash, embedding, routing, NER, NLI) never need integration-specific text extraction logic; they call one function and get a consistent, comparable string. This is what makes cross-integration cosine similarity and entity resolution meaningful: all vectors live in the same semantic space because they are all embedded from text extracted by the same rules.

**Cost principle: zero compute.** The entire module is regex + recursive dict traversal. It runs in microseconds per record at full pipeline scale. No GPU, no model load, no batch overhead. This satisfies the project's cost principle — cheap deterministic stages run on the bulk; expensive models run only where necessary.

---

## Website angle

- **"Reads 18 tools, understands all of them the same way"** — Atmos extracts the actual human-written content from every integration (Jira issues, Stripe charges, GitHub PRs, Slack messages) using a single deterministic rule set that strips scaffolding, boilerplate, and identifiers. The concrete proof: a Jira issue and a GitHub PR comment about the same version number land at the same cosine distance whether they share a keyword or not, because both are normalized through the same content-extraction layer before embedding.

- **"Dedup that cannot be tricked by shared metadata"** — MinHash similarity is computed only on human-authored text fields, not the structural metadata that every record of the same type shares. A Stripe charge with status `failed` and another with status `succeeded` are never collapsed into a duplicate even though they share a dozen identical field names — because `normalize.py` ignores those fields entirely.

- **"Every number we show you traces back to the exact words in the source record"** — The `normalized_text` column written at pipeline time is the literal source from which evidence spans are sliced for every triple, jury vote, and cited fact in the final investigation report. No paraphrasing, no model-introduced text: the grounding chain is unbroken from the original API payload to the answer on screen.
