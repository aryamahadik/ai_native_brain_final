# stage3b_edges.py — Deferred weak-edge writer (TEMPORAL_NEAR / REFERENCES / SIMILAR_TO)

**Location:** `brain/stage3b_edges.py` · **Subsystem:** Write Path · KG Write (§3b) · **~252 lines** · **System python3 brain pipeline** (`python3 -m brain.stage3b_edges` or invoked from `brain/run_all.py`)

---

## What it is

`stage3b_edges.py` writes the three "rank-not-assert" weak edges into the knowledge graph: `TEMPORAL_NEAR` (two signals from *different* integrations within a configurable time window), `REFERENCES` (a signal whose text literally names another signal's id — e.g. `AT-355`, `PR #42`, a git SHA), and `SIMILAR_TO` (EmbeddingGemma cosine ≥ θ over the stored 768-d vectors). These edges are deliberately *deferred* from the main §3 KG-write pass: they carry lower trust than the hard backbone edges (`REFERENCES` excepted — it has trust 1.0 because it is grounded in a literal text mention) and exist to *rank* traversal, not to *assert* facts. The stage is off by default (`BRAIN_WRITE_DEFERRED_EDGES=0`) and the read path admits these edges into Personalized PageRank only when a *second independent flag* (`READ_PPR_ADMIT_WEAK=1`) is flipped, so the frozen read path is unaffected even after this stage runs.

Every edge written carries `evidence_span`, `confidence`, `source_signal_id`, and a `valid_from` timestamp — the same provenance receipt that every hard backbone edge carries, guaranteeing the KG remains fully auditable.

---

## Where it sits

**Called by:**
- `brain/run_all.py` — registered as step `("3b_deferred", ...)`, runs after step `3_kg_write` (§3). The lambda passes `do_reset=True`.
- Directly via `python3 -m brain.stage3b_edges [--dry-run] [--reset]`.

**Calls:**
- `brain.arcade` — ArcadeDB HTTP client for `query()` (paginated SELECT) and `command()` (CREATE EDGE / DELETE).
- `brain.config` — reads `WRITE_DEFERRED_EDGES`, `EMBED_DIM`, `EDGE_TRUST`, `DEFERRED_TEMPORAL_WINDOW_H`, `DEFERRED_TEMPORAL_MAX_PER`, `DEFERRED_SIMILAR_COSINE`, `DEFERRED_SIMILAR_MAX_PER`, `DEFERRED_REF_MAX_PER`.
- `brain.read.graph._to_dt`, `_collect_scalars`, `_TS_PRIORITY` — reuses the read-path timestamp-parsing machinery so the same cross-integration field knowledge (jira `created`, stripe epoch `created`, slack `ts`, amplitude `event_time`, sentry `dateCreated`, …) drives both timestamp ordering here and temporal reasoning in the read path. No duplication.

**DB tables read:**
- `kg_nodes` — to confirm which signal_ids were actually written as graph nodes by §3.
- `signal_clean` — `signal_id`, `integration`, `normalized_text`, `structured_fields`, `external_id`, `embedding`.

**DB table written:**
- `kg_edges` — three new edge types: `TEMPORAL_NEAR`, `REFERENCES`, `SIMILAR_TO`. The §3 hard backbone (`MENTIONS`, `REL_*`, `SHARED_ENTITY`) is never touched.

**Read-path integration:**
- `brain/read/graph.py` `_PPR_EDGE_OK(et)` — the function that decides which edges are traversable in Personalized PageRank. It returns `True` for the three weak edge types only when `config.PPR_ADMIT_WEAK_EDGES` is set. This single gate means §3b can be written and inspected in the Graph Explorer without altering any live investigation behavior until the operator is ready.

---

## Code walkthrough

### Module docstring (lines 1–17)

States the three edge types, the grounding rationale for each, the default-off flag (`WRITE_DEFERRED_EDGES`), and the two-flag isolation model. Also documents the key design decision from the spec (§5): `REFERENCES` + `SHARED_ENTITY` are "hard" edges; `SIMILAR_TO` + `TEMPORAL_NEAR` are "weak, thresholded, used to rank not assert."

```python
"""§3b · DEFERRED WEAK EDGES — TEMPORAL_NEAR / REFERENCES / SIMILAR_TO.
...
Every edge carries evidence + provenance. Runs ONLY when config.WRITE_DEFERRED_EDGES
(default off → no-op…). Idempotent: reset() deletes only these three edge types,
never the §3 hard backbone."""
```

---

### `_REF_RE` (line 28)

```python
_REF_RE = re.compile(r"(?:pr\s*#?\s*\d+|#\d+|[a-z]{2,6}-\d+|\b[0-9a-f]{7,40}\b)", re.I)
```

A single compiled regex matching the four textual reference patterns that appear across the 18 integrations:
- `pr\s*#?\s*\d+` — GitHub/GitLab pull request references (`PR#42`, `PR 42`, `PR#42`).
- `#\d+` — bare issue/PR numbers (`#831`).
- `[a-z]{2,6}-\d+` — project-key ticket references (`AT-355`, `ENG-216`, `LIN-77`), covering Jira, Linear, Sentry shortIds etc. The 2–6 letter prefix is the realistic range across all tools.
- `\b[0-9a-f]{7,40}\b` — git commit SHAs (abbreviated 7-char to full 40-char).

All patterns are case-insensitive.

---

### `WEAK_EDGE_TYPES` (line 29)

```python
WEAK_EDGE_TYPES = ("TEMPORAL_NEAR", "REFERENCES", "SIMILAR_TO")
```

Constant tuple used by `reset()` for targeted deletion. Never touches any other edge type.

---

### `now_iso()` (line 32)

Returns the current UTC time as an ISO-8601 string. Used as `valid_from` on each written edge.

---

### `reset()` (lines 36–39)

```python
def reset():
    """Delete ONLY the three weak edge types (the §3 hard backbone is untouched)."""
    arcade.command("DELETE FROM kg_edges WHERE edge_type IN "
                   "['TEMPORAL_NEAR', 'REFERENCES', 'SIMILAR_TO']")
```

Idempotent cleanup: deletes precisely the three deferred types from `kg_edges`. The hard backbone (`MENTIONS`, `REL_*`, `SHARED_ENTITY`, `HAS_TOPIC`, …) is never touched. Called by `run(do_reset=True)` before a re-run, and directly via `--reset` in CLI mode.

---

### `_fetch_all(select, order_col)` (lines 42–52)

```python
def _fetch_all(select, order_col):
    out, skip = [], 0
    while True:
        rows = arcade.query(f"{select} ORDER BY {order_col} SKIP {skip} LIMIT 2000")
        ...
        skip += 2000
```

A simple paginator that SKIP/LIMIT-pages through ArcadeDB in batches of 2,000 rows. ArcadeDB has no server-side cursor, so all large fetches in the brain pipeline use this pattern. The `order_col` parameter ensures deterministic ordering across pages (no row can be skipped or double-fetched due to reordering between pages).

---

### `_ts(sf)` (lines 55–63)

```python
def _ts(sf):
    scalars = {}
    _collect_scalars(sf, scalars, depth=0, max_depth=2)
    for key in _TS_PRIORITY:
        if key in scalars:
            dt = _to_dt(scalars[key])
            if dt is not None:
                return dt
    return None
```

Extracts the best available timestamp from a `structured_fields` dict. Delegates to `brain.read.graph._collect_scalars` (recursively flatten nested JSON up to depth 2 into a flat `{canon_key: value}` dict) and `_TS_PRIORITY` (the ordered list of ~30 field names covering all 18 integrations, canonicalized to remove separators and casing). Reuses read-path code — the same timestamp knowledge that drives the KG timeline analysis also drives temporal edge detection here.

---

### `_norm_ref(rid)` (lines 66–70)

```python
def _norm_ref(rid):
    rid = rid.lower().strip()
    rid = re.sub(r"^pr\s*#?\s*", "", rid)
    return rid.lstrip("#")
```

Normalizes a matched reference string for lookup: lowercases, strips the `pr`/`pr#`/`PR #` prefix (so `PR#42` → `42`), and strips leading `#` (so `#831` → `831`). This canonical form is what gets compared against the normalized lookup key built in `_ref_keys`.

---

### `_REF_KEY_FIELDS` (line 72)

```python
_REF_KEY_FIELDS = ("key", "iid", "number", "identifier", "shortid", "id")
```

The structured-fields names that carry the human-facing id a cross-tool reference might name. Consulted by `_ref_keys` to build the lookup set per signal.

---

### `_ref_keys(sf, ext)` (lines 75–93)

```python
def _ref_keys(sf, ext):
    """Human-facing ids a 'see X' reference could name: external_id PLUS jira key /
    gitlab iid / github number / linear identifier / sentry shortId…"""
```

Builds the set of normalized id strings that, if matched by `_REF_RE` in another signal's text, would constitute a literal reference to *this* signal. It combines:
1. The `external_id` column (the pipeline-internal id — e.g. an ArcadeDB RID or a raw_id string).
2. Values from `_REF_KEY_FIELDS` in `structured_fields` — the human-visible keys like Jira's `key` (`AT-355`), GitHub's `number` (`831`), Sentry's `shortid`.

Both forms are added in lowercase and also with a leading `#` stripped. Entries shorter than 2 characters are excluded (too noisy). The docstring explicitly notes that the `external_id` alone is an *internal* id that text references never name — the structured-field keys are the real match targets.

---

### `_create_edge(frm, to, edge_type, predicate, evidence, conf, src)` (lines 96–103)

```python
def _create_edge(frm, to, edge_type, predicate, evidence, conf, src):
    arcade.command(
        "CREATE EDGE kg_edges FROM (SELECT FROM kg_nodes WHERE node_id=:f) "
        "TO (SELECT FROM kg_nodes WHERE node_id=:t) SET edge_id=:eid, edge_type=:et, "
        "predicate=:p, evidence_span=:ev, confidence=:c, source_signal_id=:s, "
        "status='active', valid_from=:vf", ...)
```

Issues an ArcadeDB `CREATE EDGE` statement targeting nodes by their `node_id` property (the stable UUID assigned at KG-write time, not the mutable RID). Every edge gets a fresh `uuid4` `edge_id`, the typed `edge_type` string, a `predicate` (the lowercase snake-case version of the edge type), the `evidence_span` (truncated to 300 characters), `confidence` from `config.EDGE_TRUST`, the `source_signal_id` of the originating signal, `status='active'`, and the `valid_from` timestamp.

---

### `_load_signal_nodes()` (lines 106–136)

```python
def _load_signal_nodes():
    """Signals that are KG nodes (those §3 wrote), with parsed fields + timestamp + vector."""
    node_ids = {r["node_id"] for r in _fetch_all(
        "SELECT node_id FROM kg_nodes WHERE node_type='signal'", "node_id")}
    rows = []
    for r in _fetch_all("SELECT signal_id, integration, normalized_text, structured_fields, "
                        "external_id, embedding FROM signal_clean", "signal_id"):
        sid = r.get("signal_id")
        if sid not in node_ids:
            continue
        ...
```

The loader that builds the in-memory record list. Key steps:

1. **Intersection guard**: fetches all `node_id` values from `kg_nodes WHERE node_type='signal'` first, then iterates `signal_clean` and keeps only records whose `signal_id` appears in that set. This ensures edges are only created between nodes that §3 actually wrote — if a signal was deduped or excluded, it has no node and cannot be linked.

2. **structured_fields parse**: if `structured_fields` is a JSON string (as ArcadeDB may return it), parses it; falls back to `{}` on any error.

3. **embedding parse**: if `embedding` is a JSON string, parses it; verifies it has exactly `config.EMBED_DIM` (768) elements before converting to `float32` numpy array. Vectors that fail validation are stored as `None` (signals with no usable embedding are excluded from SIMILAR_TO).

4. **Pre-computation**: calls `_ts(sf)` and `_ref_keys(sf, ext)` once per row so the main edge-building functions operate on pre-parsed data, not raw strings.

Returns a list of dicts with keys: `sid`, `integration`, `nt` (normalized_text), `ext` (external_id), `refkeys`, `ts`, `emb`.

---

### `_temporal(rows)` (lines 139–162)

```python
def _temporal(rows):
    """Cross-integration signals within DEFERRED_TEMPORAL_WINDOW_H, capped per signal."""
    # content gate: only link TEXT-BEARING (narrative) events…
    timed = sorted((r for r in rows if r["ts"] and len((r["nt"] or "").split()) >= 3),
                   key=lambda r: r["ts"])
    win = timedelta(hours=config.DEFERRED_TEMPORAL_WINDOW_H)
    trust = config.EDGE_TRUST.get("TEMPORAL_NEAR", 0.4)
    n = 0
    for i, a in enumerate(timed):
        cnt = 0
        for b in timed[i + 1:]:
            if b["ts"] - a["ts"] > win:
                break
            if b["integration"] == a["integration"]:
                continue   # cross-tool correlation only
            _create_edge(...)
            cnt += 1
            if cnt >= config.DEFERRED_TEMPORAL_MAX_PER:
                break
```

**Algorithm:** Sort timestamped signals; sweep with a sliding window. For each anchor signal `a`, scan forward in time until `b["ts"] - a["ts"] > win` (the window is exhausted — the sorted order makes this a clean early-exit). Two guards:

1. **Cross-integration only** (`b["integration"] == a["integration"] → continue`): the valuable temporal signal is a *cross-tool* co-occurrence — a GitHub deploy at T then a Sentry error spike at T+2h then Stripe failed charges at T+4h. Intra-stream proximity (two consecutive Slack messages) is noise and would produce an explosive O(n²) edge count within high-volume streams.

2. **Content gate** (`len(nt.split()) >= 3`): only narrative (text-bearing) signals participate. The comment in the code notes that a preliminary review measured 33k noise edges when telemetry stubs were included — structured records without real text embed near identical centroids and their temporal co-occurrence with other stubs is meaningless. Telemetry impact is a query-time event-scan concern (handled by `evidence_tools`), not a stored edge.

3. **Per-signal cap** (`DEFERRED_TEMPORAL_MAX_PER`, default 20): a signal cannot accrue unbounded edges. This prevents a very active incident window from creating O(n²) edges for one "hub" signal.

Evidence stored: the ISO-format timestamps of both signals (`a['ts'][:19] ~ b['ts'][:19]`). Confidence = `config.EDGE_TRUST["TEMPORAL_NEAR"]` (default 0.4 — lowest of the three weak types, reflecting that time proximity is the weakest form of evidence).

---

### `_references(rows)` (lines 165–189)

```python
def _references(rows):
    """Literal id in a signal's text → the signal whose external_id is that id."""
    by_ext = {}
    for r in rows:
        for k in r["refkeys"]:
            by_ext.setdefault(k, []).append(r["sid"])
    trust = config.EDGE_TRUST.get("REFERENCES", 1.0)
    n = 0
    for r in rows:
        ids = {_norm_ref(m.group(0)) for m in _REF_RE.finditer(r["nt"])}
        cnt = 0
        for rid in ids:
            if not rid or len(rid) < 2:
                continue
            for tgt in by_ext.get(rid, []):
                if tgt == r["sid"]:
                    continue
                _create_edge(r["sid"], tgt, "REFERENCES", "references", rid, trust, r["sid"])
```

**Algorithm:** Build an inverted index `by_ext: {normalized_key → [signal_ids]}` from the pre-computed `refkeys` of every signal. Then, for each signal, extract all regex matches from its `normalized_text`, normalize them with `_norm_ref`, and look each up in `by_ext`. A hit creates a `REFERENCES` edge from the referencing signal to the referenced one.

Key points:
- Self-references are explicitly excluded (`if tgt == r["sid"]: continue`).
- Trust is `EDGE_TRUST["REFERENCES"]` = **1.0** — the highest in the ladder, because the grounding is a verbatim text match, not a probabilistic model. The evidence stored is the matched id string itself.
- Per-signal cap `DEFERRED_REF_MAX_PER` (default 20) prevents a signal that is heavily referenced from causing an edge explosion.
- The two-level loop structure means a single matched id that maps to multiple target signals (e.g. the same PR number appears in many tools — unlikely but possible) is capped collectively per source signal via `cnt >= DEFERRED_REF_MAX_PER`.

---

### `_similar(rows)` (lines 193–224)

```python
def _similar(rows):
    """EmbeddingGemma cosine kNN ≥ θ over stored vectors (undirected, deduped, capped)."""
    # content gate (mirrors stage4 geometry gate): only narrative records — a templated
    # structured stub embeds near the dense centroid as NOISE (the review found 83% of
    # SIMILAR_TO edges joined two stubs, many cosine=1.000 on identical templates).
    embs = [r for r in rows if r["emb"] is not None and len((r["nt"] or "").split()) >= 3]
    ...
    mat = np.stack([r["emb"] for r in embs])
    mat = mat / (np.linalg.norm(mat, axis=1, keepdims=True) + 1e-9)
    ...
    for i in range(len(embs)):
        sims = mat @ mat[i]
        order = np.argsort(-sims)
        cnt = 0
        for j in order:
            if j == i:
                continue
            if sims[j] < thr:
                break
            a, b = embs[i]["sid"], embs[j]["sid"]
            key = (a, b) if a < b else (b, a)
            if key in seen:
                continue
            seen.add(key)
            _create_edge(...)
```

**Algorithm:**

1. **Content gate** (mirrors §4's geometry gate): only signals with `emb is not None` (usable 768-d vector) and `len(nt.split()) >= 3` (narrative text). The comment records a real measurement: without this gate, 83% of `SIMILAR_TO` edges joined two structured stubs, many with cosine=1.000 because the enrichment template produced identical strings. The gate is the same philosophy as the `TOPIC_POPULATE_MIN_WORDS` gate in stage 4.

2. **L2-normalize**: `mat / (norm + 1e-9)` so the dot product `mat @ mat[i]` gives the cosine similarity directly.

3. **Full matrix row dot-product** (`mat @ mat[i]`): computes cosine to all other nodes in one numpy operation — O(n×d) per query vector.

4. **Sorted descent + early-exit** (`np.argsort(-sims)`, then `break` when `sims[j] < thr`): scans neighbors from most- to least-similar, stopping as soon as the threshold is not met.

5. **Undirected deduplication** (`key = (a, b) if a < b else (b, a); if key in seen`): since the matrix is symmetric, the same pair would otherwise be written twice (once from `i→j`, once from `j→i`). The `seen` set keyed on a canonical pair guarantees each edge is written exactly once.

6. **Per-source cap** (`DEFERRED_SIMILAR_MAX_PER`, default 10): limits the number of neighbors any one signal can connect to.

Evidence stored: `f"cosine={float(sims[j]):.3f}"` — the exact similarity score, making the edge fully auditable. Confidence = `config.EDGE_TRUST["SIMILAR_TO"]` = 0.5.

Threshold: `config.DEFERRED_SIMILAR_COSINE` (default 0.85) — the same cosine band as the spec's "same topic" threshold and the §1.4 semantic dedup threshold.

---

### `run(dry_run=False, do_reset=False)` (lines 227–236)

```python
def run(dry_run=False, do_reset=False):
    if not config.WRITE_DEFERRED_EDGES:
        return {"skipped": "WRITE_DEFERRED_EDGES off (set BRAIN_WRITE_DEFERRED_EDGES=1 to enable)"}
    rows = _load_signal_nodes()
    if dry_run:
        return {"signals": len(rows), "dry_run": True}
    if do_reset:
        reset()
    return {"signals": len(rows), "temporal_near": _temporal(rows),
            "references": _references(rows), "similar_to": _similar(rows)}
```

The entry point used by `run_all.py`. Returns a dict with edge counts per type, or a `skipped` key if the flag is off. Note that `do_reset` triggers `reset()` *after* loading rows but *before* writing, which is the correct order — the signal data is not mutated by reset.

---

### `main()` (lines 239–251)

The CLI entry point when the module is run directly. Parses `--dry-run` and `--reset` flags. Importantly, the CLI `--reset` runs `reset()` directly and then passes `do_reset=False` to `run()` (so reset doesn't happen twice). Output is `json.dumps(..., default=str, indent=2)`.

---

## Data in → Data out

### Inputs

| Source | Fields consumed |
|---|---|
| `kg_nodes` (ArcadeDB) | `node_id` WHERE `node_type='signal'` — used as intersection guard |
| `signal_clean` (ArcadeDB) | `signal_id`, `integration`, `normalized_text`, `structured_fields`, `external_id`, `embedding` |
| `config.WRITE_DEFERRED_EDGES` | gate flag (default off) |
| `config.EDGE_TRUST` | per-type confidence weights (TEMPORAL_NEAR=0.4, SIMILAR_TO=0.5, REFERENCES=1.0) |
| `config.DEFERRED_TEMPORAL_WINDOW_H` | time window for TEMPORAL_NEAR (default 24h) |
| `config.DEFERRED_TEMPORAL_MAX_PER` | cap per anchor signal for TEMPORAL_NEAR (default 20) |
| `config.DEFERRED_SIMILAR_COSINE` | cosine threshold for SIMILAR_TO (default 0.85) |
| `config.DEFERRED_SIMILAR_MAX_PER` | cap per source signal for SIMILAR_TO (default 10) |
| `config.DEFERRED_REF_MAX_PER` | cap per source signal for REFERENCES (default 20) |
| `config.EMBED_DIM` | vector dimension validation (768) |

### Outputs

**`kg_edges` rows written** (one row per edge), fields set:

| Field | Value |
|---|---|
| `edge_id` | fresh `uuid4` |
| `edge_type` | `TEMPORAL_NEAR` / `REFERENCES` / `SIMILAR_TO` |
| `predicate` | `temporal_near` / `references` / `similar_to` |
| `evidence_span` | timestamps range (TN) / matched id string (REF) / `cosine=0.XXX` (SIM) — truncated to 300 chars |
| `confidence` | from `EDGE_TRUST` (0.4 / 1.0 / 0.5 respectively) |
| `source_signal_id` | the originating signal's `signal_id` |
| `status` | `active` |
| `valid_from` | UTC ISO-8601 timestamp at write time |

**Return value of `run()`:**
```python
{"signals": int, "temporal_near": int, "references": int, "similar_to": int}
# or {"skipped": str} when the flag is off
# or {"signals": int, "dry_run": True}
```

**No mutations** to `signal_clean`, `kg_nodes`, `kg_node_facts`, `candidate_triples`, or any other table. The §3 backbone is never touched.

---

## The moat

### Deliberate deferral with a two-flag isolation model

The fundamental insight is that weak edges are *operationally useful but epistemically risky*. Rather than baking them into the main §3 pass (where they would change the graph unconditionally for every operator), §3b makes them an opt-in layer that can be written, inspected in the Graph Explorer, and measured — without ever touching the live read path until the second independent flag `READ_PPR_ADMIT_WEAK=1` is set. This means the engineering team can audit the edge quality on real data before committing to it as a retrieval signal. A competitor building a simpler pipeline would either include weak edges unconditionally (risking noise-driven drift in answers) or exclude them entirely (losing the cross-tool correlation signal).

### Cross-integration temporal chain: the one pattern most tools miss

The `TEMPORAL_NEAR` guard (`b["integration"] == a["integration"] → skip`) is the key architectural decision. Intra-stream temporal proximity is noise (a busy Slack channel produces hundreds of consecutive messages that are temporally near but unrelated). Cross-stream temporal proximity is the *actual signal*: a GitHub commit at T, a Sentry error spike at T+2h, and Stripe failed charges at T+4h represent a real incident chain that spans three tools and is invisible to any tool-siloed analysis. This is the cross-integration linking capability articulated in the product design (§5), and §3b is its materialized form.

### Content gates calibrated on real measured outcomes

Both `_temporal` and `_similar` include content gates (`len(nt.split()) >= 3`) that were tuned on actual measurements, not intuition:
- Removing the gate from `_temporal` produced 33k noise edges in a pre-release review.
- Removing the gate from `_similar` produced 83% edges connecting structured stubs, many at cosine=1.000 on identical enrichment templates.

These gates mirror the §4 topic-geometry gate (`TOPIC_POPULATE_MIN_WORDS=3`) for the same reason: a structured signal's embedding is meaningful for ER and embedding-space retrieval, but its textual content is not rich enough to anchor a semantic similarity edge.

### Grounding receipts on every edge

Every edge written carries a machine-readable `evidence_span`:
- `TEMPORAL_NEAR`: the ISO timestamps of both signals.
- `REFERENCES`: the exact matched id string from the source text.
- `SIMILAR_TO`: `cosine=0.XXX` to three decimal places.

This makes every weak edge auditable. An operator can query `kg_edges WHERE edge_type='SIMILAR_TO'` and read exactly which cosine value justified each connection. This is the same provenance discipline as the hard backbone, applied to weak edges — rare in pipeline-built KGs.

### REFERENCES at trust 1.0: grounded by the literal text

The `REFERENCES` edge is the only "weak" edge in name only — it has the highest trust in the entire graph (`EDGE_TRUST["REFERENCES"] = 1.0`, same as the spec's "grounded by the literal text" category). The regex `_REF_RE` matches only unambiguous referential patterns (ticket keys, PR numbers, commit SHAs), not loose keywords, and the evidence is the matched string itself. A Jira issue whose body says "fixed in PR #42 / ENG-216" carries a `REFERENCES` edge that is as hard an assertion as any `SHARED_ENTITY` edge.

### Idempotency: the backbone is inviolable

`reset()` uses a WHERE clause explicitly listing only the three weak types. There is no `DELETE FROM kg_edges` (which would delete the entire backbone). The `run()` function never calls any write for nodes, `kg_node_facts`, `candidate_triples`, or `signal_clean`. A failed or misconfigured run of §3b cannot corrupt the hard KG — at worst it writes some spurious weak edges that `reset()` removes cleanly.

### Cost principle: no LLM, no model inference

The entire stage is deterministic and model-free at inference time:
- Timestamps are parsed from stored fields (a handful of string comparisons + date parsing).
- References are found by a compiled regex + hash-map lookup.
- Similarities are computed by a normalized dot-product over already-stored 768-d vectors (numpy).

The only "model" involved is EmbeddingGemma — but its vectors were computed once in §2 (embed) and are merely *read* here. Zero new model inference at §3b time. The compute is essentially free relative to the pipeline stages that run models.

---

## Website angle

- **"One graph, every tool — the cross-tool incident chain is wired automatically."** Atmos connects a GitHub deploy at T, a Sentry error spike at T+2h, and Stripe failed charges at T+4h via cross-integration temporal edges — the pattern that spans three siloed SaaS tools and is invisible to any single-tool dashboard. The concrete proof point: `TEMPORAL_NEAR` edges are *only* created between signals from *different* integrations, so the graph captures exactly the cross-tool correlations that matter.

- **"Every edge has a receipt — even the fuzzy ones."** Unlike black-box embedding pipelines, every similarity edge in Atmos carries the exact cosine score that justified it, every temporal edge carries the real event timestamps, and every reference edge carries the matched id string from the source text. Operators can audit any connection in the Graph Explorer before it influences an investigation.

- **"Safe to ship incrementally — weak edges turn on without touching live answers."** The two-flag architecture (`BRAIN_WRITE_DEFERRED_EDGES` / `READ_PPR_ADMIT_WEAK`) lets the team write, inspect, and validate these edges in production data before they reach a single user-facing investigation. Engineering confidence, not hope.
