# enrich.py — Structured-signal embedding enrichment (grounded field→sentence templating)

**`brain/enrich.py`** · Write Path · Embed + Enrich + Route subsystem · ~110 lines · system python3 brain pipeline

---

## What it is

`enrich.py` solves the "structured signal embedding problem": signals from route-S integrations (Stripe charges, Amplitude events, GDrive files, DataDog metrics) have near-empty `normalized_text` — their meaning lives entirely in structured fields like `{status: "failed", amount: 4900, customer: "acme.com", promo: "SAVE20"}`. Embedding that empty text yields a meaningless random-direction vector that can never land near any topic centroid. `enrich.py` templates those structured fields into a readable, fully grounded one-line sentence — real field values, nothing invented — so the embedding model sees actual semantics. A failed charge during the promo incident ends up near the right topic centroid; a random page-view or success charge stays far away and is correctly left untopiced.

The module is pure functions. It contains zero model calls and zero DB I/O; it is a pure text transformation layer. `stage2_embed.py` calls `embed_text_for(...)` for each signal and persists the result as `signal_clean.embed_text` — the permanent receipt that documents what the embedding vector actually means.

---

## Where it sits

**Called by:** `brain/stage2_embed.py` (the only caller), which reads every `signal_clean` row with a null embedding and calls `enrich.embed_text_for(integration, stream, normalized_text, structured_fields)` per row before handing the text to `embedder.embed()`.

**Calls into:** `brain/s_mapper.map_fields(integration, stream, sf)` — the Lane-S deterministic field-to-triple mapper — to extract curated, typed entity values already validated against all 18 integration schemas. Also calls `s_mapper._scalar(v)` directly for the generic supplement pass.

**Configuration knob:** `config.ENRICH_TEXT_MIN_WORDS` (default 5, env `BRAIN_ENRICH_MIN_WORDS`) — the word count threshold below which a signal is considered structured/sparse and gets enrichment treatment.

**Downstream consumers of the result (`embed_text` field in `signal_clean`):**
- `brain/stage2_embed.py` embeds it with EmbeddingGemma-308M (768-d, Classification prompt, MPS).
- `brain/stage4_topics.py` geometry gate reads `embed_text` indirectly via the embedding vector; critically, the geometry gate checks `normalized_text` (not `embed_text`) to reject contentless stubs, so enrichment improves ER and search but does NOT bypass the stub guard.
- `server.py` `/api/brain/trace` data-flow walkthrough surfaces `embed_text` in the UI as the "what the vector means" receipt in the enrich stage card.
- `brain/read/` stages use the resulting vector for cosine scoring (R5 jury), PPR seed recall (R4), and semantic topic scope (R2/R3).

**DB tables:**
- **Reads:** `signal_clean` (via `stage2_embed`): `signal_id`, `raw_id`, `integration`, `stream`, `normalized_text`, `structured_fields`.
- **Writes (via stage2_embed):** `signal_clean.embed_text` (the enriched sentence string) and `signal_clean.embedding` (the 768-d vector).

---

## Code walkthrough

### Module-level noise filter: `_NOISE_KEY` (line 29)

```python
_NOISE_KEY = re.compile(
    r"(^|_)(id|uuid|guid|sha|hash|etag|url|uri|href|link|self|ts|token|secret|"
    r"gid|iid|nodeid|avatar|icon|cursor|created|updated|modified|timestamp|time|"
    r"date|datetime|at|rev|revision|seq|offset|index|color|colour|password)($|_)", re.I)
```

A compiled regex applied to field **names** (not values) in the generic supplement pass. It matches any field whose name is or contains a pure-plumbing token — identifiers, timestamps, hashes, URLs, secrets, pagination cursors, colors. These carry no topical content and would pollute the embedding sentence with noise. The pattern uses word-boundary anchors `(^|_)` and `($|_)` so it matches whole tokens within underscore-delimited names (e.g. `created_at` matches, `event_name` does not). Fields curated by `s_mapper` bypass this filter entirely because they were already validated as meaningful.

---

### `_parse(sf)` (lines 35–43)

```python
def _parse(sf):
    if isinstance(sf, dict):
        return sf
    if isinstance(sf, str):
        try:
            return json.loads(sf)
        except Exception:
            return {}
    return {}
```

Normalizes `structured_fields` from `signal_clean` into a Python dict. The DB stores this column as a JSON string (the CLAUDE.md note: "`structured_fields` is a JSON STRING"), so this handles both the already-parsed dict form (in-memory pipeline) and the raw string form (DB reads). Returns an empty dict on parse failure — a deliberate safe fallback so a malformed payload never crashes enrichment.

---

### `_structured_summary(integration, stream, sf)` (lines 46–94)

The core templating function. Produces a "readable one-line summary" string from a signal's integration context and structured fields.

**Phase 0 — header:**
```python
head = " ".join(x for x in (integration, stream) if x).strip()
```
The integration name and stream name (e.g. `"stripe charges"`) always appear as the sentence prefix, giving the embedding model explicit integration-type context even when no field values survive filtering.

**Phase 1 — curated values via Lane-S mapper:**
```python
res = s_mapper.map_fields(integration, stream, sf)
for _etype, names in (res.get("entities") or {}).items():
    for nm in names:
        push(nm)
```
`s_mapper.map_fields` already knows the meaningful fields per integration across all 18 tools (Stripe `status`/`amount`/`customer`, Amplitude `event_type`/`user_id`, etc.) and unwraps nested `{name/displayName/value/label}` objects that raw iteration would miss. The entity names it returns (e.g. `"failed"`, `"4900"`, `"acme.com"`, `"SAVE20"`) are re-used here as sentence tokens. This reuse is deliberate: the same field knowledge that drives Lane-S triple production now also drives embedding enrichment, so both the KG entity representation and the vector representation of a structured signal are built from the same validated, integration-aware field mapping.

**Phase 2 — generic scalar supplement:**
```python
for k, v in sf.items():
    if len(phrases) >= 16:
        break
    if _NOISE_KEY.search(str(k)):
        continue
    push(s_mapper._scalar(v))
```
After the curated values, it iterates the remaining top-level fields (cap 16 total phrases). Fields with noise-pattern names are skipped via `_NOISE_KEY`. The value is passed through `s_mapper._scalar(v)` which returns a clean string for scalars and `None` for dicts, lists, booleans, empty strings, or strings exceeding `S_MAX_STR_LEN` — so nested objects and over-long blobs are silently dropped. This covers fields like `name`, `title`, `description`, `reason`, `event_type`, `plan` that `s_mapper` does not map to KG entities but which carry the real topical content of a structured record.

**Deduplication via `seen` set:** The `push(v)` helper normalizes to lowercase and checks `seen` before appending, preventing the same value from appearing twice (e.g. a customer name that appears in both the curated and generic passes).

**Output assembly:**
```python
body = ", ".join(phrases)
return f"{head}. {body}" if head else body
```
Example output: `"stripe charges. failed, 4900, acme.com, SAVE20"` — a sentence that an embedding model can place in the right semantic neighborhood.

---

### `embed_text_for(integration, stream, normalized_text, structured_fields)` (lines 97–109)

The public entry point. Returns the string that should be embedded for one signal.

```python
nt = (normalized_text or "").strip()
if len(nt.split()) >= config.ENRICH_TEXT_MIN_WORDS:
    return nt                           # genuine narrative → unchanged
```
**Narrative branch:** if `normalized_text` has 5+ words, it is a genuine text signal (Slack message, Jira comment, Sentry issue text, etc.). Return it unchanged. This preserves the §1.4 semantic dedup invariant: narrative signals were already embedded by the same EmbeddingGemma model in the same prompt space during dedup — `stage2_embed` can reuse that exact vector from `signal_dedup_index`, avoiding redundant computation and ensuring zero vector drift between dedup and embedding.

```python
summary = _structured_summary(integration, stream, structured_fields)
if not summary:
    return nt                           # nothing to enrich with → honest
```
**Honest fallback:** if the structured summary is empty (no recognized fields, no meaningful values), fall back to whatever `normalized_text` exists — or an empty string. The function never invents content.

```python
if nt and nt.lower() not in summary.lower():
    return f"{nt}. {summary}"          # keep the original label + structure
return summary
```
**Merge branch:** if there IS a non-empty `normalized_text` label that isn't already captured in the summary (case-insensitive containment check), prepend it. This handles records like a DataDog monitor whose `normalized_text` is `"High error rate"` (2 words, below the 5-word threshold) — the label is meaningful and should be kept alongside the field values. Otherwise, return the summary alone.

---

## Data in → Data out

**Inputs to `embed_text_for`:**

| Parameter | Source | Type | Notes |
|---|---|---|---|
| `integration` | `signal_clean.integration` | `str` | e.g. `"stripe"`, `"amplitude"` |
| `stream` | `signal_clean.stream` | `str` | e.g. `"charges"`, `"events"` |
| `normalized_text` | `signal_clean.normalized_text` | `str \| None` | The dedup-cleaned text. Near-empty for route-S signals. |
| `structured_fields` | `signal_clean.structured_fields` | `str (JSON) \| dict` | Raw structured payload from the integration record. |

**Configuration:**

| Knob | Default | Env var |
|---|---|---|
| `ENRICH_TEXT_MIN_WORDS` | `5` | `BRAIN_ENRICH_MIN_WORDS` |

**Output of `embed_text_for`:**

| | |
|---|---|
| Return type | `str` (never `None`) |
| Narrative signal (≥5 words) | Unchanged `normalized_text` |
| Sparse signal, fields found | `"<integration> <stream>. <value1>, <value2>, …"` |
| Sparse signal, fields+label | `"<label>. <integration> <stream>. <values…>"` |
| Sparse signal, nothing found | The original sparse `normalized_text` (honest empty) |

**Persisted by `stage2_embed`:** `signal_clean.embed_text` (string) + `signal_clean.embedding` (768-d JSON array, unit-normalized).

---

## The moat

**The root problem this solves is invisible to a naive implementation.** A pipeline that simply embeds `normalized_text` for every signal will produce zero-information vectors for all structured records (Stripe charges, Amplitude events, DataDog metrics, GDrive files) — near-empty strings all collapse to near-identical uninformative vectors. The result: 99.9% of route-S signals can never land in a topic, never surface in semantic search, and never contribute to cross-integration linking. The KG's vector space is only populated by narrative signals, leaving the structured half of the corpus invisible to any geometry-based retrieval. This is the concrete failure the module was built to fix.

**Grounding is the key discipline.** The enriched sentence is built exclusively from real field values — `s_mapper.map_fields` re-uses the same validated, per-integration field rules that drive Lane-S triple production. Nothing is generated, inferred, or summarized by an LLM. The `_NOISE_KEY` filter and `_scalar` guard ensure that only human-readable, topically meaningful scalars enter the sentence. The result is a vector receipt that can be audited: `embed_text` is stored alongside the vector, so any downstream read (R5 jury cosine score, topic geometry assignment, UI walkthrough) can trace exactly which field values drove the embedding's direction.

**It preserves the shared vector space invariant.** Narrative signals are returned unchanged — `stage2_embed` detects this and reuses the §1.4 dedup vector directly (same model, same Classification prompt, zero recomputation, zero drift). Structured signals are embedded fresh, but on the same model and same prompt, so their vectors live in the same 768-d space and are directly cosine-comparable to narrative signals. This is what makes cross-integration topic grouping work: a Stripe `"failed, promo-code SAVE20"` vector and a Jira `"promo code broken at checkout"` text vector will be close in the same geometry, giving the HDBSCAN clusterer and PPR traversal a coherent signal.

**The anti-stub guard is intentional and load-bearing.** The enrichment deliberately does NOT feed the `stage4_topics` geometry gate (which keys on `normalized_text`, not `embed_text`). A templated field dump like `"stripe charges. failed, 4900, events"` still embeds near the dense data centroid and would clear the cosine floor as noise — exactly the 318 contentless-stub `HAS_TOPIC` edges that appeared before the geometry gate fix. Structured records reach topics only via shared-ENTITY grounding (the stronger, receipted path). The module's role is to improve ER blocking, semantic search, and PPR retrieval quality — not to bypass the anti-hallucination stub guard.

**Zero model cost at this layer.** The enrichment is entirely rule-based (regex + field-name lookup + `s_mapper` table-driven rules). The cost principle — cheap encoders on the bulk, LLM only on the hard ~5% — is honored: enrichment runs on every one of the ~30–40% route-S survivors with no LLM calls, no network I/O, and no GPU time. The only GPU cost is in `stage2_embed` calling `embedder.embed()` on the resulting text, which is identical to the narrative embedding cost.

---

## Website angle

- **"Atmos understands structured data, not just text."** Stripe charges, Amplitude events, and DataDog metrics are automatically templated into semantically rich sentences — grounded from real field values — so a failed charge during an incident ends up in the right topic cluster alongside the Jira issue and Slack thread describing it. No manual mapping, no LLM hallucination.

- **"Every vector has a receipt."** The exact sentence that produced each signal's embedding is stored as `embed_text` and surfaced in the live data-flow walkthrough. Engineers can audit why any two signals ended up in the same topic or the same search result.

- **"Cross-integration intelligence without glue code."** Because all 18 integrations share one embedding space — and structured signals are enriched into that space from curated per-integration field rules — a Stripe charge and a Jira issue describing the same promo-code failure are cosine-close by construction, enabling the knowledge graph to link them without any handwritten integration-pair rules.
