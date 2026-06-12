# er_matcher.py — Pure-logic entity-resolution decision engine

**`brain/er_matcher.py`** · Write Path · ~116 lines · system python3 brain pipeline (imported by `brain/stage2_er.py` and `brain/embed_nodes.py`)

---

## What it is

`er_matcher.py` is the stateless, model-free decision layer for entity resolution. It encodes every rule for deciding whether a raw entity mention (a name string + entity type from Lane S or Lane T extraction) should match an existing canonical KG node, receive alias treatment, or be rejected outright as noise. It never touches the database or the embedder — it provides pure functions that `stage2_er.py` calls in a tight loop: normalize a name, decide if it is droppable junk, compute a stable dedup key, generate alias keys, and look up an exact or alias match against an in-memory index. The design is deliberately conservative: a wrong merge (collapsing two distinct real-world things into one node) is treated as worse than a miss, so every guard is tuned to err on the side of minting a new node rather than forcing a spurious merge.

---

## Where it sits

**Upstream callers:**
- `brain/stage2_er.py` — the main Stage 2.ER matchmaker loop. Imports all six public symbols (`normalize`, `is_droppable`, `canonical_key`, `alias_keys`, `strategy_for`, `match_exact`). Every entity mention collected from `candidate_triples` passes through these helpers before any DB write.
- `brain/embed_nodes.py` — uses `er_matcher.normalize` to clean entity labels before embedding them.

**Imports only:**
- `brain/config` — reads `ER_MIN_NAME_LEN`, `ER_MAX_NAME_LEN`, `ER_STOPWORDS`, `ER_DROP_PURE_DIGIT_TYPES`, `ER_VERSION_STOPWORDS`, `ER_TYPE_STRATEGY`, and (indirectly via the caller) `ER_EMBED_THRESHOLD`, `ER_REVIEW_LOW`.
- `re` — compiled regex patterns for punctuation stripping, whitespace collapsing, digit detection, email parsing, and alphanumeric presence checking.

**Downstream effect:** every decision this module makes determines whether a mention becomes a new `kg_nodes` entity, increments an existing one's `source_count`, or is silently dropped. That in turn controls which `MENTIONS` and `REL_*` edges get written in Stage 3, which entities the Topic layer can propagate through, and ultimately which cross-integration connections the read-path PPR traversal can follow.

**No DB tables read or written directly by this file.** The caller manages all persistence; this module is pure Python functions.

---

## Code walkthrough

### Module-level compiled regexes (lines 24–28)

```python
_PUNCT    = re.compile(r"[^\w\s.@/-]")
_WS       = re.compile(r"\s+")
_DIGITS   = re.compile(r"^\d+$")
_EMAIL    = re.compile(r"[\w.+-]+@([\w.-]+)")
_HAS_ALNUM = re.compile(r"[a-z0-9]")
```

Five patterns compiled once at import time. `_PUNCT` keeps word characters, whitespace, and the characters `.@/-` (needed for emails, domains, semver strings like `v2.2.1`). `_DIGITS` detects a mention that is nothing but digits (used as a type-specific guard). `_EMAIL` captures the domain group from an email address. `_HAS_ALNUM` ensures a post-normalized name contains at least one letter or digit — pure-punctuation strings like `@@@` or `...` are not entities.

---

### `normalize(name)` — lines 31–36

```python
def normalize(name):
    s = _PUNCT.sub(" ", (name or "").lower().replace("_", " "))
    return _WS.sub(" ", s).strip()
```

**Purpose:** produces a stable, comparison-safe form of any entity name. The pipeline step by step:
1. `(name or "").lower()` — safe on None; forces lowercase.
2. `.replace("_", " ")` — splits snake_case: `checkout_failed` → `checkout failed`. This is the key cross-integration normalization: PostHog emits `checkout_failed` (snake_case), Mixpanel/Amplitude emit `Checkout Failed` (Title Case). After normalization both become `checkout failed` and resolve to one node.
3. `_PUNCT.sub(" ", ...)` — strips stray punctuation (`!`, `#`, `*`, etc.) but preserves `.`, `@`, `/`, `-` (needed for emails like `a@x.com`, domains like `acme.com`, semver like `v2.2.1`).
4. `_WS.sub(" ", s).strip()` — collapses multiple spaces from the substitutions to a single space and strips the edges.

This single function is called by every subsequent helper, by `stage2_er.py` in the mention-processing loop, and by `embed_nodes.py` for label cleaning.

---

### `is_droppable(entity_type, name)` — lines 39–53

```python
def is_droppable(entity_type, name):
    n = normalize(name)
    if not n or len(n) < config.ER_MIN_NAME_LEN or len(n) > config.ER_MAX_NAME_LEN:
        return True
    if not _HAS_ALNUM.search(n):
        return True
    if n in config.ER_STOPWORDS:
        return True
    if entity_type in config.ER_DROP_PURE_DIGIT_TYPES and _DIGITS.match(n):
        return True
    if entity_type == "version" and n in config.ER_VERSION_STOPWORDS:
        return True
    return False
```

**Five sequential guards, all deterministic, no model:**

1. **Length bounds** (`ER_MIN_NAME_LEN=2`, `ER_MAX_NAME_LEN=80`): drops single characters and any string longer than 80 chars (not an entity name; likely a description that leaked through extraction).

2. **Alphanumeric presence** (`_HAS_ALNUM`): drops punctuation-only tokens (`@@@`, `///`, `...`) that GLiNER2 occasionally extracts.

3. **Stopword list** (`config.ER_STOPWORDS`): a frozenset of ~50 terms that are structurally inevitable in enterprise SaaS data but are not real shared entities: `"customer"`, `"production"`, `"issue"`, `"bug"`, `"service"`, `"feature"`, `"product"`, `"team"`, `"ai"`, `"unknown"`, etc. These appear in every integration and would create massive hub nodes that connect everything to everything (while meaning nothing). The list was built from a real cross-integration mention study, not guessed.

4. **Pure-digit version guard** (`ER_DROP_PURE_DIGIT_TYPES = {"version"}`): GLiNER2 frequently mis-types bare numeric build numbers (`2104`, `3173`) as `version`. A pure-digit string is never a semantic version string (those contain dots and letters like `v2.2.1`), so these are dropped.

5. **Version-specific stopword list** (`ER_VERSION_STOPWORDS`): git branch names and generic refs — `"main"`, `"master"`, `"develop"`, `"head"`, `"staging"`, `"production"`, `"latest"`, `"stable"`, etc. — that GLiNER2 mis-types as `version` because they appear near version numbers in commits and deploy logs. Observed live: `"main"` had 120 mentions and would have polluted the version cluster. This is surgical: it applies only to `entity_type == "version"`, so a product legitimately named `"Main"` in another type is unaffected.

**Called from:** `stage2_er.py` in two places — once when building the embed-names batch to avoid embedding droppable names, and once per mention inside `resolve_one` before any index lookup.

---

### `canonical_key(entity_type, name)` — lines 56–60

```python
def canonical_key(entity_type, name):
    n = normalize(name)
    return f"{entity_type}::{n}"
```

**Purpose:** produces the stable dedup key used as the primary lookup key in the in-memory `key_index` dict and stored as `kg_nodes.canonical_key`. Namespaced by `entity_type` so `checkout` (a `service`) and `checkout` (a `product`) get different keys and are NOT merged into one node. This is a deliberate design choice: a `service::checkout` node and a `product::checkout` node are structurally distinct objects in the KG.

---

### `email_domain(name)` — lines 64–66

```python
def email_domain(name):
    m = _EMAIL.search(name or "")
    return m.group(1).lower() if m else None
```

**Purpose:** extracts the domain from an email address string, returning `None` if no email is present. Used internally by `alias_keys`. The `_EMAIL` regex captures group(1) = the domain portion (`[\w.-]+`).

---

### `alias_keys(entity_type, name)` — lines 69–97

The most complex function in the module. Generates additional lookup keys beyond `canonical_key` for entity types that use the `"alias"` strategy (`person`, `company`, `customer`). Each key is namespaced by the mention's own type to prevent cross-type false merges.

**For email-bearing mentions:**

```python
local = name.split("@", 1)[0].lower()
local = _WS.sub(" ", _PUNCT.sub(" ", local.replace(".", " ").replace("_", " "))).strip()
if local and _HAS_ALNUM.search(local):
    keys.add(f"{entity_type}::{local}")
```

The email local part (e.g., `a.mahadik` from `a.mahadik@company.com`) is itself normalized (dots and underscores replaced with spaces → `a mahadik`) and added as an alias key. This links `a.mahadik@x.com` to `A Mahadik` — both produce `person::a mahadik`.

```python
if entity_type in ("company", "customer"):
    head = dom.split(".")[0].strip()
    if head and _HAS_ALNUM.search(head):
        keys.add(f"{entity_type}::{head}")
```

Domain head (e.g., `acme` from `acme.com`) is added as a company/customer alias. **Critically, this block is gated on `entity_type in ("company", "customer")`** — a `person` mention with an email never emits a `company::` key. Without this guard, `a.mahadik@acme.com` would produce `company::acme` and potentially merge with the Acme Corp company node, collapsing a person into the company they work at. The code comment explicitly names this as "the worst false-merge."

**For bare domain mentions (no `@`):**

```python
elif "." in n and " " not in n and entity_type in ("company", "customer"):
    head = n.split(".")[0].strip()
    if head and _HAS_ALNUM.search(head):
        keys.add(f"{entity_type}::{head}")
```

A mention like `acme.com` (no email prefix, no spaces, contains a dot) is treated as a bare domain and its head (`acme`) is added as a company/customer alias. Only for `company` and `customer` types.

**Return:** a `set` of string keys, possibly empty. The caller (`match_exact` and `stage2_er._new_node`) unions this with `{canonical_key}` to get the complete alias set for a node.

---

### `strategy_for(entity_type)` — lines 100–101

```python
def strategy_for(entity_type):
    return config.ER_TYPE_STRATEGY.get(entity_type)
```

A one-line passthrough that looks up the matching strategy for a given entity type. Returns one of `"exact_id"`, `"exact_norm"`, `"alias"`, `"embed"`, or `None` if the type is not in the strategy map. The four strategies, as defined in `config.ER_TYPE_STRATEGY`:

| Strategy | Types | Behavior |
|---|---|---|
| `exact_id` | `commit` | Case-insensitive exact canonical key only. A commit SHA is a stable id; no fuzzy matching is ever appropriate. |
| `exact_norm` | `version`, `bug`, `event`, `file` | Normalized exact string equality. `v2.2.1v == V2.2.1V` because normalize lowercases; `Add to Cart == add to cart`. No alias expansion. |
| `alias` | `customer`, `company`, `person` | Exact normalized key first, then the alias set from `alias_keys`. Email/domain bridging lives here. |
| `embed` | `feature`, `service`, `product`, `incident`, `metric` | Exact normalized key first, then EmbeddingGemma cosine ≥ `ER_EMBED_THRESHOLD` (0.88). The embed comparison itself is done by the caller `stage2_er.py` (needs the model + live index); `er_matcher` only labels the strategy. |

---

### `match_exact(entity_type, name, index)` — lines 104–115

```python
def match_exact(entity_type, name, index):
    ck = canonical_key(entity_type, name)
    if ck in index:
        return index[ck]
    if strategy_for(entity_type) == "alias":
        for ak in alias_keys(entity_type, name):
            if ak in index:
                return index[ak]
    return None
```

**Purpose:** tries the cheapest possible match — a dict lookup — before any embedding or review-queue logic. The `index` argument is the in-memory `key_index` built from the live `kg_nodes` table by `stage2_er._load_entities()`.

Step 1: compute the canonical key and check the index. This catches every case where the same string (normalized) has been seen before, regardless of casing or punctuation variation.

Step 2: only if the entity type uses the `"alias"` strategy, iterate over the alias keys. The iteration order over `alias_keys()`'s returned `set` is non-deterministic in theory, but since the index returns the first match, and an ambiguous alias (same alias pointing to two different nodes) cannot exist (the index is built with `setdefault` in the caller, meaning first-writer wins), the result is stable.

Returns the matched `node_id` string, or `None` if no exact/alias match found.

---

## Data in → Data out

**Inputs consumed by callers:**
- Raw entity mention: `(entity_type: str, name: str)` pairs collected from `candidate_triples` rows (fields `object_text`/`object_type` for `mentions` rows; `subject_text`/`subject_type`/`object_text`/`object_type` for `verified` relation rows).
- `key_index: dict[str, str]` — in-memory map from canonical/alias key → `node_id`, built from `kg_nodes WHERE node_type='entity'` at stage start.
- `config.*` — the ER configuration constants (thresholds, stopwords, strategy map).

**Outputs returned by this module:**
- `normalize(name)` → `str` — lowercased, punctuation-stripped, whitespace-collapsed name.
- `is_droppable(entity_type, name)` → `bool` — True if the mention should not become a KG node.
- `canonical_key(entity_type, name)` → `str` — stable namespaced dedup key (e.g., `"version::v2.2.1v"`), written to `kg_nodes.canonical_key`.
- `alias_keys(entity_type, name)` → `set[str]` — extra lookup keys, written to `kg_nodes.aliases` (as JSON array) and registered in `key_index`.
- `strategy_for(entity_type)` → `str | None` — strategy label used by caller to branch logic.
- `match_exact(entity_type, name, index)` → `str | None` — `node_id` of matched existing entity, or None.

**Written downstream (by `stage2_er.py` using these return values):**
- `kg_nodes` (VERTEX): new rows with `node_id`, `node_type='entity'`, `entity_type`, `label`, `canonical_key`, `aliases` (JSON), `embedding`, `source_count`, `first_seen`, `provenance='stage2_er'`.
- `entity_resolution_map`: rows with `mention_text`, `mention_type`, `node_id`, `method` (the strategy string), `confidence`, `source_signal_id`.
- `candidate_triples`: `subject_node_id` / `object_node_id` back-filled; `status` updated to `'resolved'`.
- `review_queue`: ambiguous embed-range mentions (cosine in `[ER_REVIEW_LOW, ER_EMBED_THRESHOLD)`) flagged with `stage='2.ER'` and the cosine score.

---

## The moat

**Cross-integration linking without hallucination.** The hardest problem in a multi-SaaS brain is not extracting facts from individual tools — it is knowing that `stripe:"Acme Corp"` and `zendesk:"acme.com"` and `jira:reported_by "a.mahadik@acme.com"` are all the SAME company. Without this, every integration is an island and the KG cannot answer "why are this customer's checkouts failing?" `er_matcher` is the exact module that collapses those islands into a shared entity node that PPR can traverse. No competitor with a per-tool AI integration layer can produce this cross-tool traversal without an equivalent ER system.

**Conservative-by-design merge prevents the "everything is connected" hallucination.** The most common failure mode in knowledge graph construction is over-merging: a permissive ER system collapses `"service"` (a stopword appearing in every tool) into a hub node with 2,000 MENTIONS edges, making it look like every event in the system is about the same "service." The `ER_STOPWORDS` set, the digit guard, the version branch guard, and the `ER_EMBED_THRESHOLD` of 0.88 (validated against real data showing near-duplicates need a high bar — `"approval step"` and `"escalation path"` should NOT merge) are all calibrated to prevent this. A wrong merge is hard to detect and permanently corrupts the graph topology; a missed merge only means two nodes exist where one would be cleaner.

**The alias architecture prevents the person-into-company collapse.** The `entity_type` namespacing of all keys — including the deliberate suppression of `company::` alias emission for `person` type mentions — closes a specific, insidious false-merge path. If an email address emitted a domain-head alias without type scoping, every person at a company would be an alias of the company node. The code comment names this failure mode explicitly; the fix is in six lines of the `alias_keys` function.

**Zero model cost for the bulk.** All six functions in this module are pure Python with no ML inference. `normalize`, `is_droppable`, `canonical_key`, `alias_keys`, and `match_exact` run at dict-lookup speed for the dominant case (exact/alias match). The embedding comparison (`embed` strategy, `ER_EMBED_THRESHOLD=0.88`) is done in the caller only for the `~5%` of descriptive entity types (`feature`, `service`, `product`, `incident`, `metric`) that cannot be matched by string equality — and only when there is no exact key hit. This is the cost principle applied to ER: deterministic O(1) logic gates every mention before any vector math touches it.

**Determinism.** No LLM, no randomness, no sampling. The same input mention always produces the same key, the same droppable decision, the same alias set. This means the ER stage is fully reproducible and its output is auditable — every entity node's `canonical_key` and `aliases` array in `kg_nodes` tells you exactly how it was matched.

**Snake-case / Title-case vocabulary unification.** The `normalize` function's `replace("_", " ")` step is the single line that makes PostHog's `checkout_failed` resolve to the same entity as Mixpanel's `Checkout Failed`. Without it, the KG would have two separate checkout event nodes — one per integration — and topic clustering, PPR traversal, and the investigator would never surface the cross-tool co-occurrence that makes the root-cause answer possible.

---

## Website angle

- **"One brain across all your tools — not 18 isolated data silos."** Atmos resolves the same customer, version, and service across Stripe, Jira, GitHub, Zendesk, and 14 other integrations into a single shared entity. When a promo-code bug shows up in Sentry, the graph already knows it is the same promo code in the Stripe failed charges and the Jira ticket — no human tagging required. `er_matcher.py` is the module that makes this possible, encoding type-aware alias rules (email domain bridging, snake/Title-case normalization) calibrated on real data from all 18 integrations.

- **"Conservative by design: merges only on strong evidence, never hallucinates connections."** The entity resolution layer is tuned to err on the side of minting a new node rather than forcing a spurious merge. A curated stopword list (built from cross-integration mention studies, not guessed) drops ~50 generic terms like `"customer"`, `"production"`, and `"bug"` that appear in every tool and would otherwise create false hub nodes connecting everything to everything. Embedding-based merges require cosine ≥ 0.88 — a threshold validated on real entity pairs.

- **"Every entity merge is audited and reversible."** Every resolved mention is recorded in `entity_resolution_map` with the exact method used (`exact_norm`, `alias`, `embed`) and a confidence score. Ambiguous near-matches (cosine 0.80–0.88) go to a `review_queue` rather than being silently forced. The canonical key and alias array on every `kg_nodes` entity node show exactly how it was built.
