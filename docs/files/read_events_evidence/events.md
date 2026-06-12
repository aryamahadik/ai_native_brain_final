# events.py — Investigation-scoped telemetry quantifier

**Location:** `brain/read/events.py` · **Subsystem:** Read Path — Evidence Tools + Event Intelligence · **~611 lines** · **Process:** system python3 (spawned by `/api/investigate` SSE; PURE READ — never writes to the KG or any DB)

---

## What it is

`events.py` is the telemetry quantification layer of the Investigator. When a user asks "why are checkouts dropping?", the reasoning pipeline surfaces narrative evidence (jury survivors, entity links) but has no built-in way to measure *how many* events failed, which versions, which users, or which error messages appeared. This module fills that gap: it takes the jury's grounded output, traverses the knowledge graph to find the telemetry events structurally tied to that investigation (shared entity, shared topic), classifies each event as success/failure/neutral via a discovered outcome vocabulary, and returns a rich aggregated breakdown. It operates as stage R5.5 in the full RJR pipeline.

It provides two retrieval strategies — a graph-grounded, LLM-topic-selected primary path (`intelligent_scan`) and a cosine+coherence fallback (`scan`) — both converging on a single shared aggregator (`_build_result`) so investigation-reported counts are always identical to what the lookup agent would return for the same query.

---

## Where it sits

**Called by:**
- `brain/read/investigate_all.py` at R5.5 (after jury reduction, before PCST bound): `events_mod.intelligent_scan(...)` is the primary; `events_mod.scan(...)` is the legacy/fallback for small corpora.
- `investigate_all.py` also passes `event_scan` directly into the final result dict (keys `"events"` at lines 876 and 900) which feeds `measure.py`, the synthesis prompt, and the frontend `ImpactCharts`.

**Calls into:**
- `brain/read/evidence_tools.py` — imports `_FAIL_VALUES`, `_OK_VALUES`, `_FAIL_RX`, `_OK_RX` directly; shares the outcome vocabulary as a single source of truth.
- `brain/embedder` — calls `embedder.embed([ctx])` in `_scoped_query_vec` to build a blended query vector.
- `brain/config` — reads all `READ_EVENT_*` and `EVENTS_*` knobs (all env-overridable, nothing hardcoded).
- `brain/read/llm` — calls `llm.complete(...)` inside `_select_event_topics` to ask the LLM to pick relevant event topics from an enumerated list.
- `brain/read/graph` — traverses `kg.neighbors(nid)`, `kg.get(sid)`, `kg.is_entity(nid)`, `kg.signal_timestamp(sid)`, `kg.topk_signals(qvec, ...)`, `kg.label(tid)`.

**DB tables accessed (read-only):** `kg_nodes` (topics/umbrellas/entities/signals), `kg_edges` (neighbor traversal), `signal_clean` (structured_fields, normalized_text, embed_text, integration, stream).

**Downstream consumers:**
- `investigate_all.py` — stage "events" card streamed as SSE to the frontend.
- `synthesize.py` / `measure.py` — `evidence_lines(scan_result)` renders numbered E-facts (E1, E2…) fed into the reasoner's synthesis prompt.
- Frontend `ImpactCharts` (recharts) — renders `version_breakdown`, `by_integration_outcome`, `success_by_name`, `top_errors`, `sample_failures` as live charts.

---

## Code walkthrough

### Module-level constants and vocabulary import

```python
_EVENT_NAME_KEYS = ["event_type", "event", "action", "name", "type", "title"]
_ACTOR_KEYS      = ["user_id", "distinct_id", "userid", "customer", ...]
_VERSION_KEYS    = ["checkout_version", "app_version", "version", "release", ...]
_PROMO_KEYS      = ["promo_code", "promocode", "coupon", ...]
_ERROR_KEYS      = ["error", "failure_message", "failure_code", "error_message", ...]
_STATUS_KEYS     = ["status", "state", "outcome", "result", "disposition"]
```

These key-lists are separator-insensitive canonical aliases for each semantic dimension (event name, actor identity, version, promo code, error, status). They are checked in order via `_first(flat, keys)` after all keys are canonicalized with `_canon(k)` (strips non-alphanumeric, lowercases).

The outcome vocabulary is **imported from `evidence_tools`**, not redefined:

```python
_FAIL_STATUS = _ev._FAIL_VALUES | {"aborted", "crash"}
_OK_STATUS   = _ev._OK_VALUES   | {"ok"}
_FAIL_NAME   = _ev._FAIL_RX
_OK_NAME     = _ev._OK_RX
```

This import is the single source of truth guarantee: the investigation's measured "17 stripe failures" and the lookup agent's "17 stripe failures" are always the same number.

---

### `_canon(k)` — key canonicalizer

```python
def _canon(k):
    return "".join(ch for ch in str(k).lower() if ch.isalnum())
```

Removes separators (`_`, `-`, `.`) and lowercases. `checkout_version` and `checkoutVersion` both become `checkoutversion` and match the same key-list entry. Used everywhere structured_fields keys are compared.

---

### `_flatten(obj, out, depth, max_depth)` — nested dict flattener

Recursively flattens a structured_fields dict into a `{canonicalized_key: value}` flat map, capped at `max_depth=3`. Lists are expanded up to 2 items deep. Nested dicts are queued breadth-first. The output is a clean `{str: scalar}` dict consumed by `_first` and `_classify`.

---

### `_first(flat, keys)` — priority key resolver

```python
def _first(flat, keys):
    for k in keys:
        ck = _canon(k)
        if ck in flat:
            v = flat[ck]
            if v not in (None, "", []):
                return v
    return None
```

Returns the first non-null, non-empty value for any key in the priority-ordered list. Used to extract event name, actor ID, version, promo code, and error from a flattened record.

---

### `_is_truthy_error(v)` — error truthiness check

```python
def _is_truthy_error(v):
    if v in (None, "", [], {}, 0, "0", False, "false", "none", "null", "n/a", "na"):
        return False
    return True
```

Guards against integrations that always emit an `error` key with a null/falsy value when there is no error. Without this check, a Mixpanel event with `{"error": null}` would be classified as a failure.

---

### `_classify(name, flat)` — outcome classifier (the heart of outcome semantics)

```python
def _classify(name, flat):
    # 1. Error field present and truthy → failure
    for k in _ERROR_KEYS:
        if _canon(k) in flat and _is_truthy_error(flat[_canon(k)]):
            return "failure"
    # 2. Explicit paid/captured=False boolean → failure
    if flat.get("paid") is False or flat.get("captured") is False:
        return "failure"
    # 3. Status field matches known fail/ok vocabulary
    status = _first(flat, _STATUS_KEYS)
    if status is not None:
        s = str(status).strip().lower()
        if s in _FAIL_STATUS: return "failure"
        if s in _OK_STATUS:   return "success"
    # 4. Event name matches fail/ok regex (shared with evidence_tools)
    if _FAIL_NAME.search(nm): return "failure"
    if _OK_NAME.search(nm):   return "success"
    # 5. paid/captured=True boolean → success
    if flat.get("paid") is True or flat.get("captured") is True:
        return "success"
    return "neutral"
```

Priority cascade: error keys (strongest signal) → boolean payment flags → status field string → event name regex → boolean payment flags (positive). This order matters: a Stripe charge with `status=failed` AND `error=card_declined` resolves on step 1 before even reaching the status check.

Outcome is **DISCOVERED from the data structure** — "failed" and "succeeded" are almost never literal values; they live in event names (`Purchase` = success, `Checkout Failed` = failure), status fields (`status=succeeded`), or booleans (`paid=False`). No hardcoded list of integrations is consulted.

---

### `_event_signal_ids(kg)` — telemetry signal filter

```python
streams = {s.strip().lower() for s in config.READ_EVENT_STREAMS}
```

Filters `kg.signals` to only those whose `stream` matches the configured event stream set (default: `amplitude/events`, `mixpanel/events`, `posthog/events`, `stripe/charges`, `stripe/payment_intents`, etc.). Returns a list of signal IDs that are telemetry events rather than narrative records (jira issues, slack messages, etc.).

---

### `_record(kg, sid)` — per-signal record extractor

Produces a normalized dict for one signal:

```python
{"id": sid, "integration": ..., "stream": ..., "name": str(name)[:60],
 "actor": ..., "version": ..., "promo": ..., "error": str(err)[:120],
 "outcome": outcome, "time": ts.isoformat()[:19]}
```

Calls `_flatten` on `structured_fields`, then `_first` for each dimension, then `_classify` for outcome. The `name` field is truncated to 60 chars; `error` to 120 chars. `time` comes from `kg.signal_timestamp(sid)` which derives timestamps from `structured_fields` at query time (the KG stores no event clock — per the spec's "derive, never store" principle, 95.6% coverage across 18 integrations).

---

### `_table(counter, total, top)` — percentage table builder

```python
rows = sorted(counter.items(), key=lambda x: (-x[1], str(x[0])))
return [{"key": k, "count": v, "pct": round(100.0 * v / total, 1)} for k, v in rows]
```

Produces a sorted, percentage-annotated breakdown table. Used for `by_event_name`, `by_source`, `by_outcome`.

---

### `_scoped_query_vec(query_emb, query_text, focus_terms)` — blended query vector

```python
w = config.READ_EVENT_SCOPE_BLEND   # default 0.55
blended = (1.0 - w) * q + w * ctx_vec
blended = blended / (np.linalg.norm(blended) or 1.0)
```

Builds a search vector that blends the raw query embedding (weight 0.45) with a context embedding of query text + up to 12 focus terms (weight 0.55). This shifts the vector toward the investigation's topic scope so cosine retrieval finds events topically related to the investigation, not just the raw query literal.

---

### `_query_tokens(query_text, focus_terms)` — lexical token set

```python
tokens = set(re.findall(r"[a-z0-9]{3,}", low))
tokens |= {t.lower() for t in re.findall(r"\b[A-Z]{2,6}\b", blob)}
return {t for t in tokens if t not in _STOP and len(t) >= 3}
```

Extracts significant 3+ character lowercase tokens plus short uppercase acronyms from query and focus terms. Used by the coherence gate's lexical overlap check. Stopwords in `_STOP` are excluded.

---

### `_event_text_blob(kg, sid)` — event text blob for lexical matching

Concatenates `normalized_text`, `embed_text`, the KG label, up to 600 chars of `structured_fields`, the event name, and the error field into a single lowercase string. Used by `_lexical_overlap` to check whether an event's content contains any of the query's significant tokens.

---

### `_lexical_overlap(kg, sid, tokens)` — token overlap check

Returns `True` if any query token appears in the event's text blob. One of the four coherence gates in `_passes_coherence_gate`.

---

### `_pair_cosine(kg, a, b)` — embedding cosine between two KG nodes

Computes the cosine similarity between the 768-d EmbeddingGemma vectors of two KG nodes (signals or entities). Returns 0.0 if either node lacks an embedding. Used by `_max_survivor_cosine`.

---

### `_linked_entities(kg, node_ids)` — entity neighbors of a node set

Returns the set of entity-type neighbor node IDs for all nodes in `node_ids`. Used to collect all entities connected to the jury survivors — the shared-entity coherence gate checks whether an event shares any of these.

---

### `_shares_entity(kg, sid, survivor_entities)` — shared entity check

Walks the event signal's KG neighbors and returns `True` if any neighbor node is in the survivor entity set. This is the strongest coherence signal: an event that shares a resolved entity (e.g. `v2.2.1`, `promo-code`, `checkout-service`) with a jury survivor is structurally tied to the investigation.

---

### `_max_survivor_cosine(kg, sid, survivor_ids)` — max cosine to any survivor

Returns the maximum 768-d cosine similarity between the candidate event and any jury survivor signal. Shortcircuits to 1.0 if `sid == nid` (event is itself a survivor). Threshold from `config.READ_EVENT_SURVIVOR_COSINE` (default 0.38).

---

### `_passes_coherence_gate(...)` — multi-signal coherence filter

The gating function for the fallback `scan` path. An event must satisfy at least ONE of six conditions:

1. **`survivor_cosine`**: `max_cosine(event, survivors) >= 0.38` (embedding similarity to a survivor).
2. **`shared_entity`**: shares a resolved entity node with any survivor.
3. **`lexical`**: any query token appears in the event's text blob.
4. **`survivor_integration`**: the event's integration appears in the set of survivor signal integrations.
5. **`priority_integration`**: event is from a priority integration AND has lexical overlap.
6. **`anchor_entity`** / **`anchor_window`**: WIDE re-anchor path — admit events tied to an anchor entity or falling inside the anchor time window.

If no survivor or anchor context is available, all events pass (permissive fallback).

```python
return bool(reasons)
```

The reasons list is not returned — only presence/absence. This is a hard gate: events that pass zero conditions are dropped.

---

### `scan(kg, query_emb, ...)` — cosine+coherence fallback scan

**Signature:** `scan(kg, query_emb, focus_terms, query_text, survivor_ids, sub_questions, priority_integrations, anchor_entities, anchor_window) → dict | None`

The legacy retrieval path. Used only for small corpora (`kg.signals <= EVENTS_LEGACY_MAX_ROWS = 50,000`) when `intelligent_scan` returns nothing.

Steps:
1. Skip entirely if `READ_EVENT_SCAN=0` or `query_emb is None`.
2. Collect all telemetry signal IDs via `_event_signal_ids`.
3. Build the blended query vector and token set.
4. Collect survivor entities and integration names.
5. Call `kg.topk_signals(qvec, k=READ_EVENT_MAX_SCAN=800, restrict=event_ids)` for cosine ranking.
6. Walk ranked signals: stop when `cosine < READ_EVENT_RELEVANCE_COSINE` (default 0.40); drop events that fail `_passes_coherence_gate`.
7. If `len(relevant) < READ_EVENT_MIN_RELEVANT` (5), return `None` (honest skip).
8. Call `_build_result(recs, scope_meta)`.

The `scope_meta` dict captures: method, candidates_scored, rejected_off_story count, survivor_count, focus_terms, priority_integrations, relevance_floor — everything needed to audit or reproduce the result.

---

### `_TXN_STREAMS`, `_MIRROR_STREAMS`, `_dedup_mirror_streams(recs)` — webhook double-count guard

```python
_TXN_STREAMS  = {"charges", "transactions", "invoices", "subscriptions", ...}
_MIRROR_STREAMS = {"events", "logs"}
```

Stripe's `events` stream is a webhook mirror of `charges`. If both are in scope, counting both produces double-counted outcomes (the "stripe failures = 30 vs true 17" bug observed in testing). `_dedup_mirror_streams` detects integrations that contributed a transactional stream (`charges`) and removes their mirror records (`events`/`logs`).

Telemetry-only tools — Amplitude, Mixpanel, PostHog — have `events` as their primary stream (no transactional alternative), so they pass through untouched.

Controlled by `config.READ_EVENT_DEDUP_WEBHOOKS` (default `True`).

---

### `_build_result(recs, scope_meta)` — shared aggregator (the single source of truth)

**Called by both `scan` and `intelligent_scan`** — this is the key design decision that keeps investigation counts consistent with lookup counts.

Takes a list of `_record(...)` dicts and `scope_meta`, and returns the full measured-impact dict:

```python
{
    "total_events": int,
    "distinct_actors": int,
    "failure_events": int,
    "success_events": int,
    "neutral_events": int,
    "failure_actor_count": int,
    "by_event_name": [{"key", "count", "pct"}, ...],      # top 10
    "by_source": [{"key", "count", "pct"}, ...],          # top 8, key = "integration/stream"
    "by_outcome": [{"key", "count", "pct"}, ...],
    "version_breakdown": [{
        "version", "total", "classified_total",
        "failure", "success", "neutral",
        "failure_pct",            # of total tagged
        "failure_pct_classified"  # of events with explicit pass/fail only
    }, ...],
    "by_integration_outcome": [{"integration", "success", "failure", "neutral", "total"}, ...],  # top 10
    "success_by_name": [{"name", "count"}, ...],           # top 6
    "top_errors": [{"message", "count"}, ...],             # top 6
    "top_affected_actors": [{"actor", "failures"}, ...],   # top READ_EVENT_TOP_ACTORS (12)
    "sample_failures": [8 richest failure records],
    "relevance_floor": float | None,
    "scope": {...scope_meta minus relevance_floor...},
}
```

Two `failure_pct` fields are computed: one over all tagged events (the denominator the synthesis will cite), and one over only events with an explicit pass/fail outcome (no neutral dilution). This is the "one denominator per E-line" doctrine from Phase 1 — each E-line states one clear fraction so the NLI gate can verify arithmetic without the model recombining packed five-number sentences.

Failure samples are sorted by richness (`-(bool(actor)+bool(version)+bool(error))` then time) so the 8 selected samples maximally illustrate the failure pattern.

---

### `_event_topics(kg, event_ids, min_events)` — topic enumeration for selector

```python
for tid, node in kg.nodes.items():
    if node.get("node_type") not in ("topic", "umbrella"):
        continue
    members = [n for n, _ in kg.neighbors(tid) if n in event_ids]
    if len(members) < min_events: continue
    ...
    out.append({"tid": tid, "label": ..., "events": members,
                "samples": names[:4], "succ": s, "fail": f})
```

Enumerates every KG topic/umbrella node that contains at least `min_events` (default `READ_EVENT_TOPIC_MIN=3`) telemetry events. For each, samples up to 8 member records to compute `succ`/`fail` counts and collect representative event names. This success/failure sample mix is fed to the LLM selector so it can distinguish "Purchase Events" (success-side) from "Checkout PromoValidationError" (failure-side) — both belonging to the same checkout funnel.

---

### `_select_event_topics(query_text, topics, survivor_topic_ids)` — LLM funnel topic selector

The intelligent path's key judgment call. The KG clusters success events and failure events of the same funnel into **separate entity-disjoint topics** (because they share no entities — a successful Purchase has no error entity; a failed checkout does). Cosine alone cannot span this gap. An LLM can.

The selector builds a numbered listing:
```
0: Purchase Events  | e.g. Purchase, Add to Cart  | 33✓/0✗ in sample, 63 records
1: Checkout PromoValidationError  | e.g. Checkout Failed  | 0✓/62✗ in sample, 62 records
```

Then calls `llm.complete(...)` with:
- `model=config.GPTOSS_MODEL` (gpt-oss-120b)
- `json_mode=True` — the response is already a parsed dict (`{"topics": [0, 1]}`)
- `temperature=0, reasoning_effort="low", timeout=25s`

System prompt instructs the LLM to pick EVERY topic from the SAME process/funnel — explicitly including both success-side and failure-side topics — and to exclude topics about different subjects.

Fallback (no LLM keys or timeout): query-term label matching on 4+ char non-stopword terms.

Survivor topics are always kept regardless of LLM selection (grounding).

Note: `json_mode` returns a parsed dict, not a string — the code handles both via `isinstance(out, str)` check before `json.loads`.

---

### `intelligent_scan(kg, query_text, query_emb, survivor_ids, focus_terms, priority_integrations, anchor_window)` — the primary retrieval path

**The recommended entry point when `EVENTS_INTELLIGENT=1`.**

```
1. Collect survivor topics + entities (always-kept grounding).
2. Enumerate event topics (_event_topics) → let LLM pick the funnel's topics (_select_event_topics).
3. scope = selected topics' events ∪ survivors (as events) ∪ entity-connected events
   (hub guard: skip entities with >400 event neighbors to avoid generic over-pulling).
4. Scale guard: sort scope by signal_id (determinism), cap at READ_EVENT_AGG_MAX=20,000.
5. Build records for each scoped signal → _build_result.
```

Scale + determinism detail:
```python
scope_list = sorted(scope)          # stable sort — not set-iteration order
scope_total = len(scope_list)
capped = scope_total > max_scan
if capped:
    scope_list = scope_list[:max_scan]
```

When capped, `scope_capped=True` is recorded in `scope_meta` so the downstream synthesis knows the aggregation is a deterministic prefix and the DB measure pass (`measure.py`) carries the exact numbers.

Returns `None` when `len(scope) < READ_EVENT_MIN_RELEVANT`.

The `scope_meta` includes: method string, survivor_count, event_topics_available, topics_selected, selected_topic_labels (up to 10, sorted), scope_total, scope_capped, focus_terms, priority_integrations.

---

### `evidence_lines(scan_result)` — numbered E-facts for synthesis

Converts the `scan_result` dict into a list of compact natural-language facts for the reasoner prompt:

```
E1: 427 scoped telemetry events from 203 distinct users/customers — 287 failures, 92 successes, 48 neutral.
E2: 201 distinct users/customers experienced a FAILED event.
E3: version v2.2.1: 183 failed of 209 version-tagged events = 87.6% of tagged.
E4: version v2.2.1: 183 failed of 190 events with an explicit pass/fail outcome = 96.3% of classified.
E5: error "PromoValidationError" seen 62×.
E6: event "Checkout Failed": 62 (14.5%).
```

The version block deliberately emits TWO lines (one with `total` denominator, one with `classified` denominator) to prevent the synthesis model from constructing a fraction from the wrong denominator. This is the "one denominator per E-line" doctrine that prevents the NLI gate from missing an arithmetic error.

---

## Data in → Data out

### Inputs

| Source | Field | Used by |
|---|---|---|
| `kg.signals[sid]` | `integration`, `stream`, `structured_fields`, `normalized_text`, `embed_text` | `_record`, `_event_text_blob` |
| `kg.nodes[nid]` | `node_type` (topic/umbrella/entity/signal), `emb` (768-d float32) | `intelligent_scan`, `_pair_cosine`, `_linked_entities` |
| `kg.neighbors(nid)` | edge traversal | `_linked_entities`, `_shares_entity`, `intelligent_scan` |
| `kg.signal_timestamp(sid)` | derived timestamp from `structured_fields` | `_record`, `_passes_coherence_gate` |
| `kg.topk_signals(qvec, k, restrict)` | cosine-ranked signal list | `scan` |
| `kg.label(tid)` | display label for a topic node | `_event_topics`, `intelligent_scan` |
| `config.READ_EVENT_*` | floor thresholds, stream list, caps | all functions |
| `query_emb` | 768-d float32 query vector | `scan`, `_scoped_query_vec` |
| `query_text` | raw query string | `_query_tokens`, `_select_event_topics`, `intelligent_scan` |
| `survivor_ids` | list of jury-grounded signal IDs | both scan functions |
| `focus_terms` | topic labels + anchor labels from scope stage | `_scoped_query_vec`, `_query_tokens` |

### Outputs

Both `scan` and `intelligent_scan` return a single dict (or `None`):

| Key | Type | Description |
|---|---|---|
| `total_events` | int | Total scoped events after dedup |
| `failure_events` / `success_events` / `neutral_events` | int | Outcome split |
| `distinct_actors` / `failure_actor_count` | int | Unique affected users |
| `by_event_name` | list of {key, count, pct} | Top 10 event names |
| `by_source` | list of {key, count, pct} | Top 8 integration/stream pairs |
| `version_breakdown` | list of version objects | Per-version failure rate (two denominators) |
| `by_integration_outcome` | list | Per-integration success/failure split |
| `success_by_name` | list of {name, count} | Top 6 success event types |
| `top_errors` | list of {message, count} | Top 6 error strings |
| `top_affected_actors` | list of {actor, failures} | Top 12 failing users |
| `sample_failures` | list of 8 records | Richest failure examples |
| `scope` | dict | Full scope metadata (method, counts, topic labels, caps) |

`evidence_lines(scan_result)` returns `list[str]` — numbered natural-language facts for the synthesis prompt.

---

## The moat

**1. Outcome semantics are discovered, not keyword-matched.** The `_classify` cascade checks error fields, boolean payment flags, status strings, and event name regexes in priority order. "Success" and "failure" live in completely different places across 18 integrations (a Mixpanel `Purchase` event name vs a Stripe `status=failed` vs an Amplitude `Checkout Failed` event type vs a raw `{"paid": false}`). A naive keyword scan would misclassify most of them. The cascade is shared verbatim with `evidence_tools.py` — investigation counts and lookup counts are arithmetically identical by construction.

**2. Graph-grounded scope prevents the "checkout noise" failure mode.** Before this module existed, the investigation could pull all 900k rows of global telemetry and match whatever was topically closest — returning checkout metrics for a Datadog query. `intelligent_scan` enters from the jury survivors, traverses the KG to events sharing resolved entities (same version, same promo code, same service) or sitting in the same topic, and classifies only those events. The scope is determined by real graph relationships, not a cosine sweep. The hub guard (`READ_EVENT_ENTITY_HUB_MAX=400`) prevents a generic entity like `v2.2.1` — which appears in thousands of signals — from pulling an unbounded neighborhood.

**3. The LLM topic selector bridges the funnel split.** The KG deliberately clusters "Purchase Events" (success) and "Checkout PromoValidationError" (failure) into separate entity-disjoint topics because they share no entities. Cosine retrieval seeded from failure survivors would find only failures — returning 7 successes against a true 138. The `_select_event_topics` call gives gpt-oss-120b a labeled enumeration (topic name + sample event names + success/failure counts) and asks it to pick both sides of the same funnel. This cannot be done by a heuristic; it requires understanding that "Purchase" and "Checkout Failed" describe the same checkout process from opposite outcome perspectives.

**4. Webhook double-count is eliminated at source.** Stripe publishes both `charges` (transactional record) and `events` (webhook mirror of the same charges). Without `_dedup_mirror_streams`, a checkout investigation counting both would report 30 failures instead of the true 17. The dedup logic is integration-agnostic: it checks structural stream categories (`_TXN_STREAMS` vs `_MIRROR_STREAMS`), so it would catch the same pattern from any future integration without code changes. Telemetry-only tools (Amplitude, Mixpanel, PostHog) have `events` as their primary — they are explicitly preserved.

**5. Scale and determinism are engineered together.** `intelligent_scan` sorts the scope by signal_id (not set-iteration order) before applying the cap — the same 20,000 records are selected on every run. When capped, `scope_capped=True` is flagged in the receipt so downstream stages know to lean on the DB-side measure pass for exact numbers. This matches the system's overall determinism doctrine (temp=0, fixed seeds, sorted iterations everywhere).

**6. The one-denominator E-line doctrine prevents synthesis hallucination.** `evidence_lines` emits two separate version lines (one denominator: total tagged; one denominator: classified-only) rather than a packed five-number sentence. A packed sentence like "183/209 = 87.6% of tagged, 96.3% of classified" could be recombined into 183/96.3 ≈ 190 by the synthesis model. The NLI gate also cannot verify arithmetic from a packed sentence — it can only verify the premise "183 of 209 failed". Two clean lines each contain one checkable fraction.

**7. The honest `None` return prevents hallucinated telemetry.** Both scan functions return `None` (never an empty aggregation, never a fabricated zero) when fewer than `READ_EVENT_MIN_RELEVANT` events pass the scope gates. The investigation then streams "No behavioral/payment telemetry matched this investigation's grounded evidence — skipping unrelated checkout metrics so they don't pollute the answer." This is the no-data exit anti-hallucination lock.

---

## Website angle

- **"Atmos counts the right events, not all of them."** For any "why is X dropping?" question, Atmos traces the knowledge graph from the grounded root cause back to the exact telemetry events — purchases, charges, checkout events — that share the same version, promo code, or service entity. It reports failure rates (87.6% for v2.2.1), affected user counts, and top errors. Not aggregate checkout noise: the events structurally connected to the incident.

- **"Success and failure are understood, not guessed."** Across 18 SaaS integrations, every tool records outcomes differently — Mixpanel in event names, Stripe in status fields, Amplitude in boolean flags. Atmos discovers the outcome vocabulary from the data and applies it uniformly, so "Purchase" = success and "Checkout Failed" = failure without any per-integration configuration. The same number you see in the investigation report is the same number the lookup returns.

- **"Cross-funnel coverage by design."** The KG separates success-side and failure-side telemetry into distinct topic clusters. Atmos uses an LLM to explicitly select both sides of the checkout funnel — so the measured impact covers 92 successful purchases alongside 287 failures, not just the failing side a naive similarity search would find.
