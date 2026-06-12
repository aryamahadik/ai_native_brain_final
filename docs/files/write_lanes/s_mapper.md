# s_mapper.py — Deterministic structured-field → typed entity + triple mapper (Lane S)

**Location:** `brain/s_mapper.py` · **Subsystem:** Write Path · Lane S extraction · **~170 lines** · **System python3 brain pipeline** (invoked by `brain/stage2_s.py`, `brain/enrich.py`, and `brain/read/lookup_tools.py`; never runs in the `.venv` FastAPI server directly)

---

## What it is

`s_mapper.py` is the **zero-model, zero-hallucination extraction engine** for Lane S — the write path's cheap, deterministic half. Given the `structured_fields` JSON of any signal from any of the 18 connected integrations, it produces a normalized set of typed entity names and `(signal → entity)` fact triples using only field-name pattern rules and a controlled vocabulary. Because it uses no model, every output is fully reproducible and every emitted triple carries the literal source field name as its evidence receipt. It is the sole reason that a Stripe charge, a Mixpanel event, and a Jira ticket can all contribute `version`, `customer`, and `event` nodes to the same shared knowledge graph without a single LLM call.

---

## Where it sits

**Upstream callers:**

| Caller | How it uses s_mapper |
|--------|---------------------|
| `brain/stage2_s.py` | Primary consumer. Iterates all `signal_clean` rows with `route ∈ {S, H}`, calls `map_fields`, writes the resulting entities and triples to `candidate_triples` (lane `S` or `H-header`). |
| `brain/enrich.py` | Calls `map_fields` to build a human-readable `embed_text` sentence for structured signals that have near-empty `normalized_text`, so those records can reach the topic layer. Re-uses the same field knowledge to produce grounded string fragments (real field values, nothing invented). |
| `brain/read/lookup_tools.py` | Calls `map_fields` at query time on any stored `structured_fields` record to discover the typed fields available for filtering (status, version, customer, person, etc.) before applying a lookup filter. This is what lets the read-path say "filter by `status=failed`" without knowing per-integration JSON shapes. |

**Downstream / outputs:**

- `candidate_triples` (ArcadeDB table) — rows written by `stage2_s.py`; each row has `predicate`, `object_text`, `object_type`, `evidence_span` (the field name), `lane`, `status`.
- `entity_resolution_map` / `kg_nodes` — populated in the later Stage 2.ER matchmaker, which resolves the entity text strings produced here into canonical KG nodes.
- `signal_clean.embed_text` — enriched embedding seed written by `enrich.py`, derived from this mapper's output.

**Configuration:** all vocabulary tables (`S_ID_FIELDS`, `S_FIELD_MAP`, `S_NESTED_PERSON`, `S_TAG_FIELDS`, `S_CONCEPT_TOKENS`, `S_PRESENCE_CONCEPTS`, `S_NESTED_FLATTEN`, `S_CONCEPT_TEXT_FIELDS`, `S_MAX_TAGS`, `S_MAX_STR_LEN`) live in `brain/config.py` under the `── Stage 2.S` block. `s_mapper.py` imports nothing else from the brain package except `config`.

---

## Code walkthrough

### Module-level regex

```python
_TOK = re.compile(r"[^a-z0-9]+")
```

A tokenizer used only in the concept-extraction step (step 5 inside `map_fields`). Splits a lowercased field value on any run of non-alphanumeric characters, yielding clean word tokens that are then tested against `S_CONCEPT_TOKENS`. This is the only regex in the file — all other matching is dictionary key lookup.

---

### `_scalar(v)` — value guard

**Signature:** `_scalar(v) -> str | None`

Converts `v` to a usable scalar string, returning `None` for anything that would produce a meaningless KG node:
- Skips `None`, `bool`, `dict`, `list` entirely (only str/numeric scalars are entities).
- Strips whitespace; returns `None` for empty strings.
- Returns `None` if `len(str(v).strip()) > config.S_MAX_STR_LEN` (default 200) — this discards absurdly long "scalar" values (e.g. a Stripe metadata blob stored in a normally-scalar field) that are not real ids or statuses.

This is the universal pre-flight called by every subsequent helper before emitting an entity.

---

### `_nested_name(obj, inner_keys)` — person/object unwrapper

**Signature:** `_nested_name(obj, inner_keys) -> str | None`

Handles the common pattern where a field's value is a nested object (or a list of them) representing a person or customer, rather than a plain string. Logic:
1. If `obj` is a list, takes the first element (handles `owners`, `assignees`).
2. If `obj` is not a dict after that, returns `None`.
3. Iterates `inner_keys` in order, trying both the given casing and `.lower()`, calling `_scalar` on each candidate value. Returns the first non-None result.

The `inner_keys` for each field are curated in `config.S_NESTED_PERSON` — e.g. for a `user` field the order is `("login", "name", "displayName", "real_name", "username")`, matching GitHub, Jira, Slack, and other common API shapes.

---

### `_field_value(v)` — scalar-or-nested-object unifier

**Signature:** `_field_value(v) -> str | None`

The value extractor for entries in `S_FIELD_MAP`. Jira's `status`, `priority`, and similar fields are nested objects like `{"name": "In Progress", "id": "3"}` rather than plain scalars. Without this helper they'd be silently skipped (since `_scalar` returns `None` for dicts). Logic:
1. Calls `_scalar(v)` — returns immediately if `v` is already a usable string/number.
2. Falls back to `_nested_name(v, ("name", "displayName", "value", "label"))` — the four canonical inner-key names that cover Jira status/priority, Linear state, and similar patterns.

This is the core reason `status: {"name": "In Progress"}` correctly emits a `has_status` triple pointing to `"In Progress"`.

---

### `_unwrap(integration, fields)` — three-layer field flattening

**Signature:** `_unwrap(integration, fields) -> dict`

The pre-processing step that normalises the wildly varied nesting of structured fields across 18 integrations before the generic rules can be applied. Three distinct transformations, applied in order:

**1. Jira `fields.*` unwrap:**
```python
if integration == "jira" and isinstance(fields.get("fields"), dict):
    merged = dict(fields["fields"])
    for k in ("key", "id"):
        if k in fields:
            merged.setdefault(k, fields[k])
    fields = merged
```
Jira's REST API wraps almost all issue data under a nested `fields` key. This hoists those sub-fields to the top level while preserving the top-level `key` and `id` values (so the Jira ticket key `AT-355` is not lost).

**2. Stripe event `data.object.*` unwrap:**
```python
if isinstance(fields.get("data"), dict) and isinstance(fields["data"].get("object"), dict):
    merged = dict(fields)
    for k, v in fields["data"]["object"].items():
        merged.setdefault(k, v)
    fields = merged
```
Stripe webhook events wrap the actual charge/invoice object under `data.object`. Without this, a Stripe event record would show only opaque envelope fields (`type`, `created`, `id`); the real `status`, `amount`, `customer`, and `metadata` live one level deeper.

**3. Analytics telemetry `properties` / `event_properties` / `metadata` flatten (the cross-integration fix):**
```python
out = dict(fields)
for nest in getattr(config, "S_NESTED_FLATTEN", ()):
    sub = fields.get(nest)
    if isinstance(sub, dict):
        for k, v in sub.items():
            out.setdefault(k.lstrip("$") if isinstance(k, str) else k, v)
return out
```
`config.S_NESTED_FLATTEN = ("properties", "event_properties", "metadata")`. Mixpanel, Amplitude, and PostHog store cross-integration bridge fields — `checkout_version`, `promo_code`, `$current_url` — inside these nested objects. By surfacing them (with Mixpanel's `$` prefix stripped), the field rules for `checkout_version` and `promo_code` can now match. `setdefault` guarantees top-level keys always win: if a field appears both top-level and in the nest, the top-level value prevails.

This unwrap is **the structural fix that broke telemetry's isolated "starburst" pattern**: before it, Mixpanel and Amplitude events contained no shared concept references from Lane S's perspective; after it, a `promo_code: "SAVE20"` inside `properties` becomes a top-level field that triggers both the `checkout_version` / `promo_code` entity rules and the concept-token rules, wiring the event into the same shared nodes as Jira issues and GitHub commits.

---

### `map_fields(integration, stream, structured_fields)` — the main extraction function

**Signature:** `map_fields(integration, stream, structured_fields) -> {"entities": {type: [names]}, "triples": [...]}`

This is the public API. Returns the structured extraction result or an empty dict pair on any bad input. Never raises. The body proceeds through six ordered steps inside a single function scope with a shared deduplication `seen` set (a set of `(predicate, name.lower())` pairs) to prevent duplicate triples from the same signal.

**Internal `add(name, ent_type, predicate, evidence)` closure:**
The single write-path for both `entities` dict and `triples` list:
- Skips `None` or empty names.
- Registers the entity type in the `etype` dict (first type seen wins; same name emitted by two steps keeps its first type).
- Appends the name to `entities[ent_type]`.
- Only adds the triple if `(predicate, name.lower())` is not already in `seen` — deduplicating across all six steps.
- Always sets `"head": "signal"` as a placeholder (resolved by `stage2_s.py` to the real signal id).

---

**Step 1: External ID fact**

```python
for idf in config.S_ID_FIELDS:
    if idf in lower:
        val = _scalar(fields[lower[idf]])
        if val:
            triples.append({"head": "signal", "predicate": "has_external_id",
                            "tail": val, "tail_type": "external_id", "evidence": lower[idf]})
            break
```

`S_ID_FIELDS = ("id", "sha", "key", "uuid", "iid", "number", "identifier", "shortid", ...)` — 14 id-like field names, priority-ordered. The first match wins (`break`). The value is emitted as a `has_external_id` fact with `tail_type = "external_id"` — deliberately not an entity node (see `config.PROPERTY_TYPES`; `external_id` is a signal-local property, not a shared KG node). This records the business identity of the record (e.g. Jira key `AT-355`, GitHub SHA, Stripe charge `ch_xxx`) without creating a cluttering node.

Note: `lower` is a pre-built `{lowercased_field_name: original_field_name}` dict that makes all matching case-insensitive without re-lowercasing in every loop.

---

**Step 2: `S_FIELD_MAP` scalar-or-{name} fields**

```python
for fname_l, (ent_type, predicate) in config.S_FIELD_MAP.items():
    if fname_l in lower:
        add(_field_value(fields[lower[fname_l]]), ent_type, predicate, lower[fname_l])
```

`S_FIELD_MAP` has ~40 entries mapping lowercased field names to `(entity_type, predicate)` pairs. The full vocabulary covers:
- **Status/state:** `status`, `state`, `overall_state`, `ticket_state`, `level`, `priority`, `prioritylabel` → `("status", "has_status")`
- **Version/release:** `version`, `shortversion`, `ref`, `checkout_version`, `app_version`, `release` → `("version", "has_version")`. The comment here is precise: `checkout_version` and `app_version` are the bridge fields surfaced by `_unwrap`'s nested flatten. A Mixpanel event carrying `properties.checkout_version = "v2.2.1V"` becomes a `has_version` triple after unwrapping, wiring it to the same `v2.2.1` entity hub as the Jira issues and Sentry errors.
- **Money:** `amount`, `amount_captured`, `amount_due`, `amount_paid`, `total`, `balance` → `("money", "has_amount")`. Money is a `PROPERTY_TYPE`, not an entity node — it stays as a fact on the signal.
- **Customer (string form):** `customer` → `("customer", "belongs_to")`
- **People by email/name:** `email`, `mail`, `author_email`, `author_name`, `committer_name`, `creator`, `displayname`, `real_name`, `publicname` → `("person", "reported_by")`
- **Categorical/domain:** `category`, `industry` → `("status", ...)`, `event_type`, `event` → `("event", "has_event")`, `platform`, `stage`, `role`, `jobtitle` → `("status", "relates_to")`

Notably **absent** from `S_FIELD_MAP` are `currency`, `type`, and `mimetype` — deliberately excluded with the comment "produce useless single-use nodes". These are structural fields whose values (`usd`, `charge`, `application/vnd...`) are not meaningful KG entities.

---

**Step 3: Nested person/customer objects**

```python
for fname, (inner, ent_type, predicate) in config.S_NESTED_PERSON.items():
    for fl in (fname.lower(),):
        if fl in lower:
            add(_nested_name(fields[lower[fl]], inner), ent_type, predicate, lower[fl])
```

`S_NESTED_PERSON` covers 7 fields whose values are objects rather than strings:

| Field | Inner keys tried (in order) | Entity type | Predicate |
|-------|---------------------------|-------------|-----------|
| `user` | `login, name, displayName, real_name, username` | `person` | `reported_by` |
| `author` | `name, login, displayName, username` | `person` | `reported_by` |
| `assignee` | `name, displayName, login, email` | `person` | `assigned_to` |
| `creator` | `name, displayName, login` | `person` | `reported_by` |
| `lastModifyingUser` | `displayName, name` | `person` | `reported_by` |
| `actor` | `login, name, displayName` | `person` | `reported_by` |
| `owners` | `displayName, emailAddress, name` | `person` | `owns` |

The inner-key priority ordering is intentional: GitHub uses `login` as the canonical human identifier; Jira uses `displayName`; both work from the same rule.

---

**Step 4: Tag/label list fields**

```python
for tf in config.S_TAG_FIELDS:
    if tf in lower:
        val = fields[lower[tf]]
        if isinstance(val, list):
            for item in val[:config.S_MAX_TAGS]:
                raw = _scalar(item) or _nested_name(item, ("name", "title"))
                if raw and ":" in raw:
                    pfx, _, v = raw.partition(":")
                    if pfx.strip().lower() in ("service", "team", "feature") and v.strip():
                        add(v.strip(), "service" if pfx.strip().lower() != "team" else "status",
                            "relates_to", lower[tf])
                        continue
                add(raw, "status", "has_status", lower[tf])
```

`S_TAG_FIELDS = ("tags", "labels")`. Cap: `S_MAX_TAGS = 10` per signal.

Each item is either a plain string tag or a `{name: ...}` object. The special case handles Datadog-style `key:value` tags like `"service:checkout-svc"` or `"team:platform"`. When the prefix is `service`, `team`, or `feature`, the **value** becomes the entity (typed appropriately) rather than the raw `"service:checkout-svc"` blob — this is what allows a Datadog monitor tag to resolve to the same `checkout-svc` service node that Sentry or GitHub might reference by name. Plain tags fall through to `("status", "has_status")`.

---

**Step 5: Grounded concept extraction from text fields**

```python
for ff in getattr(config, "S_CONCEPT_TEXT_FIELDS", ()):
    if ff in lower:
        txt = _scalar(fields[lower[ff]])
        if not txt:
            continue
        toks = set(_TOK.split(txt.lower()))
        for tok, (concept, ctype) in config.S_CONCEPT_TOKENS.items():
            if tok in toks:
                add(concept, ctype, "mentions", lower[ff])
```

`S_CONCEPT_TEXT_FIELDS = ("event", "event_type", "name", "description", "failure_message", "failure_reason", "query", "current_url", "url", "title", "subject", "slug", "topic", "reason")` — the fields most likely to contain a business concept name as part of their value.

`S_CONCEPT_TOKENS` maps literal word tokens to `(shared_concept_node_text, entity_type)`:

| Token | Concept node | Entity type |
|-------|-------------|-------------|
| `checkout` | `"checkout"` | `service` |
| `cart` | `"cart"` | `product` |
| `promo`, `promocode`, `discount`, `validatepromocode` | `"promo-code"` | `feature` |
| `promovalidationerror` | `"promovalidationerror"` | `bug` |
| `shipping` | `"shipping"` | `service` |
| `refund` | `"refund"` | `service` |
| `inventory` | `"inventory"` | `service` |
| `payment` | `"payment"` | `service` |
| `login` | `"login"` | `feature` |
| `signup` | `"signup"` | `feature` |
| `search` | `"search"` | `feature` |

The tokenizer (`_TOK.split(txt.lower())`) splits on all non-alphanumeric runs, so `"Checkout Failed"` → `{"checkout", "failed"}` matches `checkout`; `"PromoValidationError"` → `{"promovalidationerror"}` matches directly; `"$current_url": "https://shop.com/checkout/confirm"` → `{"https", "shop", "com", "checkout", "confirm"}` matches `checkout`.

The concept node text and entity type are **chosen to match the existing text-side hub node** so that Stage 2.ER's `exact_norm` merge collapses them: a Lane T extraction of `"checkout"` as a `service` entity from a Jira comment and a Lane S emission of `"checkout"` as a `service` entity from a Mixpanel event name both resolve to the same `checkout` service node. This is the cross-integration bridge.

**Critical guarantee:** a generic event like `"Purchase"` or `"Sign Up"` with no concept token in `S_CONCEPT_TOKENS` emits **no concept `MENTIONS` edge** at all. The signal stays honestly unlinked to the concept layer rather than being spuriously connected. This is what the code comments call the "grounded" property of this step.

---

**Step 6: Presence-concept grounding**

```python
for pf, (concept, ctype) in getattr(config, "S_PRESENCE_CONCEPTS", {}).items():
    if pf in lower and _scalar(fields[lower[pf]]):
        add(concept, ctype, "mentions", lower[pf])
```

`S_PRESENCE_CONCEPTS = {"promo_code": ("promo-code", "feature"), "promocode": ("promo-code", "feature"), "coupon": ("promo-code", "feature")}`.

This step fires not on the field's **value** but on its **presence**: if a `promo_code` field exists and is non-empty (has any usable value), that signal is about the promo-code feature — the field's existence is itself the evidence. It emits `"promo-code"` as the concept node, **not** the raw coupon code string like `"SAVE20"`. This is the correct grounding: `"SAVE20"` is a one-off value; `"promo-code"` is the shared business concept that links Stripe charges, Mixpanel events, and Jira issues together.

---

## Data in → Data out

**Inputs:**

| Parameter | Type | Source |
|-----------|------|--------|
| `integration` | `str` | `signal_clean.integration` (e.g. `"jira"`, `"stripe"`, `"mixpanel"`) |
| `stream` | `str` | `signal_clean.stream` (e.g. `"issues"`, `"charges"`, `"events"`) — accepted but not currently used inside the mapper; present for future per-stream overrides |
| `structured_fields` | `dict` (or JSON string / `None`) | `signal_clean.structured_fields` — the raw API payload's field map |

**Configuration tables consumed (read-only):**

`config.S_ID_FIELDS`, `config.S_FIELD_MAP`, `config.S_NESTED_PERSON`, `config.S_TAG_FIELDS`, `config.S_MAX_TAGS`, `config.S_MAX_STR_LEN`, `config.S_NESTED_FLATTEN`, `config.S_CONCEPT_TEXT_FIELDS`, `config.S_CONCEPT_TOKENS`, `config.S_PRESENCE_CONCEPTS`

**Output (return value):**

```python
{
  "entities": {
    "version": ["v2.2.1V"],
    "status":  ["failed"],
    "customer": ["cus_abc123"],
    "service": ["checkout"],
    "feature": ["promo-code"],
    ...
  },
  "triples": [
    {"head": "signal", "predicate": "has_version",   "tail": "v2.2.1V",     "tail_type": "version",  "evidence": "checkout_version"},
    {"head": "signal", "predicate": "has_status",    "tail": "failed",      "tail_type": "status",   "evidence": "status"},
    {"head": "signal", "predicate": "mentions",      "tail": "checkout",    "tail_type": "service",  "evidence": "event"},
    {"head": "signal", "predicate": "mentions",      "tail": "promo-code",  "tail_type": "feature",  "evidence": "promo_code"},
    ...
  ]
}
```

`head` is always the literal string `"signal"` — resolved by the calling stage to the real `signal_id`. The `evidence` field is the source field name (deterministic provenance receipt). The `tail_type` values are drawn exclusively from the controlled entity-type vocabulary in `config.ENTITY_TYPES` (or `"external_id"`, `"status"`, `"money"` for property-type entries).

**DB writes (via `stage2_s.py`, not s_mapper itself):** `candidate_triples` rows with `lane = 'S'` or `'H-header'`, `status = 'entities_extracted'` (entity mentions) or `'relation_extracted'` (fact triples). `signal_clean.s_fields_extracted` set to `true` for idempotency.

---

## The moat

**Pure rules = zero hallucination on the cheap path.** Lane S handles approximately 70% of all signals (route S) plus the headers of every H-signal. It does this with no model call, no probability, and no randomness. Every triple that leaves this mapper has a deterministic receipt: the field name that produced it. There is no mechanism for the mapper to invent a fact that is not literally present in the structured fields. This is a structural impossibility — not a statistical one — which is qualitatively different from anything a model-based extractor can claim.

**Cross-integration entity linking without a model.** The `_unwrap` + concept-token steps solve a problem that looks trivial but breaks naive approaches: a Mixpanel event named `"Checkout Failed"` and a Jira issue titled `"Promo validation error at checkout"` and a Stripe charge with `metadata.promo_code = "SAVE20"` are about the same business incident, but they share no common field names. The mapper bridges them by: (1) surfacing nested `properties.checkout_version` into the top-level field space; (2) tokenizing `event = "Checkout Failed"` to emit a `mentions` edge to the canonical `checkout` service node; (3) detecting `promo_code` field presence to emit a `mentions` edge to the `promo-code` feature node. All three signals now share entity nodes. Stage 2.ER merges those nodes. The cross-integration `SHARED_ENTITY` edges emerge from co-mention, with zero LLM involvement. A competitor building on a general-purpose LLM extraction pipeline would require prompt engineering, repeated model calls, and NLI verification for every signal to achieve what this mapper does in microseconds per record.

**The cost principle in practice.** Lane S processes records at pure Python speed — a few microseconds each. On a corpus of 2,182 signals it runs in seconds, not minutes, producing the backbone of the KG (version nodes, status facts, customer-belongs-to edges) before any model has been loaded. This means the expensive models (GLiNER2, DeBERTa-NLI, EmbeddingGemma) are reserved for the genuinely hard cases: Lane T text signals and fact-check verification. The cost curve scales linearly with signal count, not with token count or model batch size.

**Determinism across pipeline runs.** Because the mapper is pure functions over dictionaries with no randomness, re-running the pipeline on identical data produces byte-identical `candidate_triples` rows from Lane S. This matters for the pre-jury determinism guarantee described in CLAUDE.md §0l: the entity nodes and their concept attachments are the same every run, so the KG signature (used to invalidate the hypothesis cache) is stable unless data actually changes.

**Dual use: write path AND read path.** The mapper is imported by `brain/read/lookup_tools.py` at query time to discover what fields a stored signal carries — without any re-extraction or schema declaration. This means the read path's filter UI ("show me Jira issues with status=In Progress") is always consistent with what was written to the KG, because both use the same field mapping code. Adding a new integration means updating the config tables once; the mapper serves both paths immediately.

**Deliberate non-extraction.** The code explicitly comments what it does NOT map: `currency`, `type`, `mimetype`, `membershiptype`. These produce "useless single-use nodes" with no cross-signal linking value. The presence-concept mechanism (step 6) emits the canonical concept node rather than the raw field value precisely to avoid the same problem: `"SAVE20"` as a KG node would appear once; `"promo-code"` as a KG node appears across 13 integrations. The discipline of not over-extracting is as important as what gets extracted.

---

## Website angle

- **"Zero hallucination on 70% of your data"** — Lane S processes the bulk of structured records with pure field-name rules and a controlled vocabulary, guaranteeing every fact carries a literal field receipt. No model, no probability, no fabrication — structurally impossible, not statistically unlikely.

- **"One codebase bridges 18 tools"** — The `_unwrap` + concept-token mechanism connects a Mixpanel event, a Stripe charge, and a Jira issue to the same knowledge graph node (e.g. `checkout`, `promo-code`, `v2.2.1`) without per-integration extractors or LLM calls. The cross-tool incident story emerges from shared entity co-mention, not from a model making inferences.

- **"Speed that scales"** — Lane S runs in seconds on thousands of records at pure Python speed, reserving model compute (GLiNER2, NLI, EmbeddingGemma) for the genuinely hard extraction cases. The cheap path is also the most reliable path.
