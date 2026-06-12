# recall_universe.py — Wide multi-lens recall set builder

**Location:** `brain/read/recall_universe.py` · **Subsystem:** Read Path · Recall (R3 → R4 candidate pool) · **~174 lines** · **System python3** (spawned by `/api/investigate` SSE endpoint, runs inside `brain.read.investigate_all`).

---

## What it is

`recall_universe` breaks open the hard topic boundary that otherwise makes ~71% of signals unreachable at query time. Before it existed, the investigator's candidate pool was limited to signals that had been assigned a topic during the write path — meaning every structured telemetry record (Stripe charges, Amplitude events, PostHog telemetry) and any signal HDBSCAN dropped to noise was invisible to the jury no matter how relevant it was.

The module unions five independent, purely-deterministic lenses — entity graph traversal, time-window proximity, global cosine kNN, literal reference matching, and per-integration fan-out — into a wide candidate universe that is a strict superset of the original topic set. Downstream, the reduce gate (EmbeddingGemma cosine floor + ministral-3b jury consensus + verbatim span) still decides which candidates survive; this module only widens the pool that the jury is even allowed to consider. Because it is additive-only, flag-off (`RECALL_WIDE=0`) reproduces the pre-wide byte-identical result.

---

## Where it sits

**Called by:** `brain/read/scope.py` → `build_scope()` at R3 (after topic scoping and anchor extraction). `scope.py` passes the already-built topic signal set, the query vector, the anchor entities/signals, the named integration list, and per-subquestion seeds.

**Calls into:** `kg` (the in-memory KG snapshot object — `brain/read/graph.py`): `kg.topk_signals()`, `kg.signals_for_integration()`, `kg.neighbors()`, `kg.is_signal()`, `kg.is_entity()`, `kg.cosine_to()`, `kg.signal_timestamp()`, `kg.signals`. Reads `brain/config.py` for all knobs. Makes no DB calls of its own.

**Output flows into:**
- `scope.py` returns `recall_universe` in the scope dict alongside `scope_signal_ids`.
- `brain/read/ppr.py` → `run_ppr()` (R4): appends every lens-universe signal at score 0.0 to the PPR candidate pool so they are eligible for the jury even if PPR didn't rank them.
- `brain/read/investigate_all.py` → R6 frontier logic: uses `recall_universe` as the `allowed_signals` boundary when `RECALL_FRONTIER_LOOSEN` is on, so frontier expansion covers the full lens neighborhood rather than just the topic set.

**Does not write** to ArcadeDB, `signal_clean`, or any staging table. Pure read.

---

## Code walkthrough

### Module-level regex: `_REF_RE`

```python
_REF_RE = re.compile(r"(?:pr\s*#?\d+|#\d+|[a-z]{2,6}-\d+|\b[0-9a-f]{7,40}\b)", re.I)
```

Compiled once at import. Matches four literal-reference formats found in cross-tool queries:
- `pr #42` / `pr42` — GitHub/GitLab pull request numbers.
- `#110` — generic issue/ticket number shorthands.
- `AT-355` / `ENG-220` / `CHECKOUT-4` — 2–6 uppercase letter prefix + dash + digits: Jira-style keys, Linear IDs, etc.
- `7–40 hex chars` — git SHAs (short `abc1234` through full 40-char).

Used exclusively by `_lens_reference` to extract the literal IDs the user named.

---

### `_lens_text(kg, qvec, stats) → set[signal_id]`

```python
out = {sid for sid, c in kg.topk_signals(qvec, k=config.RECALL_TEXT_K, restrict=None)
       if c >= config.RECALL_TEXT_MIN_COSINE}
```

**What it does:** calls `kg.topk_signals` with `restrict=None` (no topic boundary) to find the `RECALL_TEXT_K` (default 200) signals whose 768-d EmbeddingGemma vector is closest to the query vector. Keeps only those with cosine ≥ `RECALL_TEXT_MIN_COSINE` (default 0.45 — calibrated to the spec's "unrelated" line on real data: relevant signals score 0.55–0.68, unrelated 0.28).

This is the **direct fix for untopiced-unreachable**: structured telemetry records (Stripe charges, Amplitude events) were embedded with enriched `embed_text` sentences like "stripe charges. failed, 4900, acme.com, SAVE20 promo" and their vectors sit near the right conceptual centroid — but they never got a topic because the topic write-path gates on `normalized_text` length (§4 content gate). This lens finds them by vector without that gate.

Records its output size in `stats["text"]`.

---

### `_lens_reference(kg, query, qvec, stats) → set[signal_id]`

```python
ids = {m.group(0).lower() for m in _REF_RE.finditer(query or "")}
out = set()
if ids:
    for sid, s in sorted(kg.signals.items()):   # sorted for determinism
        nt = (s.get("normalized_text") or "").lower()
        if any(i in nt for i in ids):
            out.add(sid)
```

**What it does:** extracts all literal reference strings from the user query via `_REF_RE`, then does a substring scan across every signal's `normalized_text`. A signal that literally contains the referenced ID (e.g. "Fixes AT-355" or "commit abc1234") is included regardless of topic membership.

**Over-cap (Phase 3 fix):** if more than `RECALL_REF_MAX` (default 400) signals match, it keeps the most query-relevant rather than lexicographic-first:

```python
if len(out) > config.RECALL_REF_MAX:
    out = set(sorted(out, key=lambda sid: (-kg.cosine_to(qvec, sid), sid))
              [:config.RECALL_REF_MAX])
```

This is a deliberate determinism fix — the old code broke at the cap using set-iteration order (undefined), which caused different signals to be included on different runs. Now it always keeps the top-cosine matches, with `sid` as a stable tie-break.

Records `stats["reference"]`.

---

### `_lens_integration(kg, named_list, stats) → set[signal_id]`

```python
out = set()
for named in (named_list or []):
    out |= set(kg.signals_for_integration(named) or set())
```

**What it does:** when the query names a specific tool (e.g. "in Stripe", "from Jira"), unions ALL signals from that integration into the candidate pool. Handles multi-tool queries (Phase 3) by iterating a list rather than a single slug.

This prevents integration-name-aware anchoring from being undermined: without this lens, a query about "Stripe failures" would only see Stripe signals that happened to be topiced. With it, all 300+ Stripe signals are jury candidates — the jury itself will filter to relevant ones.

Records `stats["integration"]`.

---

### `_lens_entity(kg, qvec, anchors, per_subq, stats) → set[signal_id]`

**Signature:** takes the `anchors` dict (entities and signals from R3 scope), and `per_subq` (per-subquestion anchor seeds from decompose), the query vector, and the KG.

**Seed collection:**

```python
seeds = {e["id"] for e in (anchors or {}).get("entities", []) if e.get("id")}
for sq in (per_subq or []):
    for nid in (sq.get("seeds") or {}):
        if kg.is_entity(nid):
            seeds.add(nid)
```

Collects entity node IDs from both the global anchor set and per-subquestion seeds.

**BFS traversal:**

```python
hard_stop = config.RECALL_ENTITY_MAX * 4     # traversal bound; relevance-capped below
for _hop in range(config.RECALL_ENTITY_HOPS):
    nxt = set()
    for eid in sorted(frontier):             # sorted for determinism
        for nbr, _e in kg.neighbors(eid, ["SHARED_ENTITY", "MENTIONS", "REL_"]):
            if kg.is_signal(nbr):
                out.add(nbr)
            elif kg.is_entity(nbr) and nbr not in visited:
                nxt.add(nbr)
        if len(out) >= hard_stop:
            break
    visited |= nxt
    frontier = nxt
    if not frontier or len(out) >= hard_stop:
        break
```

Walks `RECALL_ENTITY_HOPS` (default 2) hops from the anchor entities, following `SHARED_ENTITY`, `MENTIONS`, and any `REL_`-prefixed edge. Signals found at any hop are added to the output; new entities become the next-hop frontier.

The `hard_stop = RECALL_ENTITY_MAX * 4` sets a traversal ceiling (default 6,000 nodes reached) before the relevance cap below trims to `RECALL_ENTITY_MAX` (1,500). The `sorted(frontier)` call is a Phase 3 determinism fix — BFS over an unsorted set would visit entity neighbors in arbitrary Python dict order, producing different traversal paths across runs.

**Over-cap (Phase 3 fix):**

```python
if len(out) > config.RECALL_ENTITY_MAX:
    out = set(sorted(out, key=lambda sid: (-kg.cosine_to(qvec, sid), sid))
              [:config.RECALL_ENTITY_MAX])
```

Keeps the 1,500 signals most semantically close to the query (cosine descending, `sid` tie-break). The old code broke at the cap keeping whichever signals the set-iteration order happened to visit first — a source of run-to-run survivor variance.

This lens is the **cross-integration glue**: because `SHARED_ENTITY` edges connect a Jira issue and a Stripe charge that both mention `v2.2.1`, traversing those edges from the version entity finds the Stripe charge even though it has no topic. Records `stats["entity"]`.

---

### `_densest_window(times, keep_frac) → (lo, hi)`

```python
ts = sorted(times)
n = len(ts)
if n == 1:
    return ts[0], ts[0]
k = max(2, min(n, int(keep_frac * n + 0.9999)))   # ceil(keep_frac·n), clamped to [2, n]
best_i, best_span = 0, ts[k - 1] - ts[0]
for i in range(0, n - k + 1):
    span = ts[i + k - 1] - ts[i]
    if span < best_span:
        best_i, best_span = i, span
return ts[best_i], ts[best_i + k - 1]
```

**What it does:** finds the shortest window (minimum-span contiguous subarray) that covers `ceil(keep_frac * n)` of the anchor timestamps. This is a sliding-window minimum problem solved in O(n) over the sorted timestamps.

**Why it exists (Phase 3 fix):** the previous time window was `[min(anchor_times) - pad, max(anchor_times) + pad]`. A single stale anchor (e.g. a months-old signal that happened to be cosine-close to the query) would stretch this window by months, admitting thousands of unrelated background records. By trimming `keep_frac = 1 - RECALL_TIME_TRIM_FRAC` (default 0.75, so 25% trimmed) of the anchor timestamps and taking the densest subcluster, one outlier can no longer distort the window.

Edge cases: `n == 1` returns that instant; `k` is clamped to `[2, n]` so the formula never requests a 1-timestamp window from a 2+ timestamp set.

---

### `_lens_time(kg, anchors, stats) → set[signal_id]`

**What it does:** derives a time window from the anchor signals' timestamps (extracted from `structured_fields` at query time — the KG stores no event clock), applies the densest-window algorithm, pads by `RECALL_TIME_WINDOW_H` (default ±72 hours), then finds all signals in the KG whose timestamp falls inside that padded window.

```python
pad = timedelta(hours=config.RECALL_TIME_WINDOW_H)
keep = max(0.0, min(1.0, 1.0 - config.RECALL_TIME_TRIM_FRAC))
lo0, hi0 = _densest_window(times, keep)
lo, hi = lo0 - pad, hi0 + pad
center = lo + (hi - lo) / 2
matched = []
for sid in sorted(kg.signals):    # sorted for determinism
    ts = kg.signal_timestamp(sid)
    if ts and lo <= ts <= hi:
        matched.append((sid, ts))
```

**Over-cap (Phase 3 fix):**

```python
if len(matched) > config.RECALL_TIME_MAX:
    matched.sort(key=lambda p: (abs(p[1] - center), p[0]))
    matched = matched[:config.RECALL_TIME_MAX]
```

If more than `RECALL_TIME_MAX` (default 800) signals fall in the window, keeps those nearest the window center (temporal proximity, `sid` tie-break). The old code broke at the cap retaining whichever signals appeared first in `signal_id` order.

Stats output: `stats["time"]` = count; `stats["time_window"] = (lo, hi)`; `stats["time_anchor_cluster"] = (lo0, hi0)` (the pre-pad densest cluster boundary, useful for debugging why a window was or wasn't tight).

Records `0` and `None` if no anchor timestamps are available.

---

### `_cap_by_cosine(kg, qvec, u, keep, maxn) → set[signal_id]`

```python
keep = set(keep) & u
rest = sorted(u - keep, key=lambda sid: (-kg.cosine_to(qvec, sid), sid))
room = max(0, maxn - len(keep))
return keep | set(rest[:room])
```

**What it does:** meaning-aware global cap over the full union. Guarantees the original topic set (`keep`) is fully preserved regardless of size, then fills the remaining slots (`maxn - len(keep)`) with the highest-cosine non-topic signals. This ensures that switching `RECALL_WIDE` on never drops a signal that the old topic-bounded path would have included — it can only add candidates.

Used as the final step in `build()` when the union exceeds `RECALL_UNIVERSE_MAX` (default 5,000).

---

### `build(kg, query, qvec, scope_signals, named_integrations, anchors=None, per_subq=None) → (set[signal_id], dict)`

The public entry point. Called by `scope.py`.

**Flag-off fast path:**

```python
if not config.RECALL_WIDE:
    return set(scope_signals), {}
```

When `RECALL_WIDE=0`, returns the topic set unchanged with an empty stats dict. Byte-identical to the pre-wide path.

**Multi-tool normalization (back-compat):**

```python
named_list = (named_integrations if isinstance(named_integrations, (list, tuple))
              else ([named_integrations] if named_integrations else []))
```

Accepts either a list (Phase 3 multi-tool) or a single slug/`None` (legacy callers).

**Union assembly:**

```python
u = set(scope_signals)                        # always starts with today's topic set
stats = {"topic": len(scope_signals)}
u |= _lens_text(kg, qvec, stats)              # global kNN — never topic-bounded
u |= _lens_reference(kg, query, qvec, stats)  # literal IDs in query
if named_list:
    u |= _lens_integration(kg, named_list, stats)  # all signals of named tool(s)
if anchors:
    u |= _lens_entity(kg, qvec, anchors, per_subq, stats)  # entity neighborhood
    u |= _lens_time(kg, anchors, stats)       # temporal window
stats["total"] = len(u)
```

The entity and time lenses are conditional on `anchors` being present (they have no useful output without anchor nodes). The integration lens is conditional on a tool being named. Text and reference always run when the flag is on.

**Final global cap:**

```python
if len(u) > config.RECALL_UNIVERSE_MAX:
    u = _cap_by_cosine(kg, qvec, u, scope_signals, config.RECALL_UNIVERSE_MAX)
    stats["capped"] = len(u)
```

Cap is only applied when the union exceeds 5,000 signals, and it always preserves the topic set in full.

Returns `(universe: set[signal_id], lens_stats: dict)`. `lens_stats` keys: `topic`, `text`, `reference`, `integration` (conditional), `entity` (conditional), `time` (conditional), `time_window` (conditional), `time_anchor_cluster` (conditional), `total`, `capped` (only if capped).

---

## Data in → Data out

**Inputs:**
- `kg` — in-memory KG snapshot (loaded from ArcadeDB cache, `~/.cache/atmos_kg/`); provides `signals` dict, `topk_signals()`, `neighbors()`, `cosine_to()`, `signal_timestamp()`, `signals_for_integration()`, `is_signal()`, `is_entity()`.
- `query` — raw user query string (used by `_lens_reference` for regex extraction).
- `qvec` — 768-d EmbeddingGemma query vector (numpy array; used by `_lens_text`, `_lens_entity` cap, `_lens_reference` cap, `_cap_by_cosine`).
- `scope_signals` — `set[signal_id]` of signals assigned to the scoped topics (output of R2 cosine topic match in `scope.py`). This is the baseline the wide universe must be a superset of.
- `named_integrations` — single slug string, list of slugs, or `None` (from R0 router's integration detection).
- `anchors` — dict with `"entities": [{id, label, cosine}]` and `"signals": [{id, label, cosine}]` (from R3 anchor extraction in `scope.py`).
- `per_subq` — list of per-subquestion dicts, each with `"seeds": {node_id: weight}` (from R1 decompose + R3 per-subquestion anchors in `scope.py`).

**Config knobs read:** `RECALL_WIDE`, `RECALL_TEXT_K` (200), `RECALL_TEXT_MIN_COSINE` (0.45), `RECALL_REF_MAX` (400), `RECALL_ENTITY_HOPS` (2), `RECALL_ENTITY_MAX` (1500), `RECALL_TIME_WINDOW_H` (72), `RECALL_TIME_MAX` (800), `RECALL_TIME_TRIM_FRAC` (0.25), `RECALL_UNIVERSE_MAX` (5000). All env-overridable.

**Outputs:**
- `universe: set[signal_id]` — the wide candidate pool; a superset of `scope_signals` when `RECALL_WIDE=1`, or equal to `scope_signals` when `RECALL_WIDE=0`.
- `lens_stats: dict` — per-lens counts + time-window bounds; stored in the scope dict and surfaced in the investigation's diagnostic metadata.

**Downstream consumers:**
- `ppr.py` → `run_ppr()` appends `recall_universe` signals at score 0.0 into the jury candidate pool.
- `investigate_all.py` → R6 frontier uses `recall_universe` as the `allowed_signals` boundary.
- `scope.py` persists the full scope dict (including `recall_universe` + `lens_stats`) for any stage that needs it.

---

## The moat

**The 71% reachability problem.** Topic-bounded recall is structurally blind to the majority of signals: structured telemetry (Stripe charges, Amplitude/Mixpanel events, PostHog logs) is kept out of topic membership by design (the write-path `TOPIC_POPULATE_MIN_WORDS` content gate rejects them to avoid noisy geometry attachment). They are, however, often the most direct evidence for impact questions — the number of failed charges, the funnel event volume, the version-tagged errors. Without this module, those records are simply not in the pool no matter how relevant they are. A competing system that scopes candidates purely by topic membership will silently miss the quantitative ground truth.

**Grounding without an LLM.** All five lenses are deterministic and receipt-carrying — cosine similarity over precomputed 768-d vectors (zero per-query model inference beyond the initial query embedding), BFS over materialized graph edges, substring match, timestamp comparison. There is no LLM call in this module and no invented signal; every candidate is reachable via a concrete, auditable path (entity traversal, text similarity, literal reference, time proximity, integration membership). This satisfies the cost principle: the wide recall is "free" compared to the jury that follows it.

**Run-to-run determinism.** The Phase 3 over-cap fixes converted three sources of non-determinism — `_lens_reference`, `_lens_entity`, and `_lens_time` all previously broke at their caps using Python set-iteration order, producing different candidates across otherwise identical runs. Now every over-cap sorts by `(-cosine, sid)` or `(abs(ts - center), sid)`, making the trimmed set identical given the same query + KG snapshot. This is critical because the jury's survivors must be stable enough for the PM to trust the answer.

**Outlier-resistant time window.** The `_densest_window` algorithm prevents a single stale cosine-close anchor (months-old, topically adjacent but temporally irrelevant) from stretching the time window by months and flooding the pool with background noise. The sliding-window minimum over the densest `75%` of anchor timestamps is a concrete algorithmic choice that cannot be replaced by a simpler `min/max` without reintroducing the drift-window failure mode observed in pre-Phase 3 runs.

**Flag-off backward compatibility.** The strict additive contract (`RECALL_WIDE=0` → byte-identical result; `RECALL_WIDE=1` → superset) means the module can be turned on in production without regression risk. The final `_cap_by_cosine` enforces this: the original topic set is always preserved at the full-cap step.

**Cross-integration linking.** The entity-neighborhood lens walks `SHARED_ENTITY` and `REL_` edges — the graph's hard cross-tool links. A Stripe charge node connected to a Jira issue via `SHARED_ENTITY(v2.2.1)` is reachable from the Jira side of the graph without topic membership. This is why a checkout investigation can surface payment failure data: the entity graph connects them structurally, not by keyword coincidence.

---

## Website angle

- **"Atmos investigates across 100% of your data, not just the topicized 29%.** The read path uses five independent graph lenses — entity neighborhoods, time windows, semantic kNN, literal references, and per-tool scans — to ensure no relevant signal is structurally invisible, regardless of whether it was assigned a topic at write time."

- **"Every recall decision is auditable and LLM-free.** The candidate pool is built from deterministic, precomputed signals: 768-d cosine similarity, materialized graph edge traversal, regex, and timestamp comparison. No model call can fabricate a candidate; every signal in the pool is traceable to a concrete path through the knowledge graph."

- **"Stripe knows what Jira knows.** Entity-neighborhood traversal follows the knowledge graph's cross-tool edges — a `SHARED_ENTITY` link between a failed charge and a deploy commit puts both records in the same investigation even though they come from different tools and neither has a shared topic label."
