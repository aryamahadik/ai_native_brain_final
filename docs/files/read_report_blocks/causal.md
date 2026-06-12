# causal.py — Causal chain block: swimlane lanes + evidence DAG from graph_chains + subgraph

**`brain/read/report/blocks/causal.py`** · Read Path · Report Composer · ~378 lines · system python3 (spawned by `/api/investigate` SSE endpoint, runs inside `python3 -m brain.read.investigate_all`)

---

## What it is

`causal.py` is the block builder that turns the investigation's curated evidence graph into the **"How it connects"** section of the report — a dual-representation view of the causal chain. It takes the `graph_chains` (trust-weighted, multi-hop paths linking a deploy event to downstream failures, pre-computed in `detective.py`) and the PCST-bounded `subgraph`, and builds two complementary structures: a **swimlane view** (events grouped by integration on a shared clock) and a **directed acyclic graph (DAG)** (nodes + edges with provenance). Every node, edge, and step traces to a real KG relationship — nothing is invented. No LLM, no network, no randomness; the same input always produces the identical block.

---

## Where it sits

**Call chain (read path):**

```
/api/investigate  (server.py, .venv FastAPI)
  └── spawns: python3 -m brain.read.investigate_all
        └── R10 synthesis + R11 NLI gate → result dict
              └── brain/read/report/composer.py  compose(result)
                    └── brain/read/report/sections.py  build_sections(result, ctx)
                          ├── _causal_ok(result)          [gate check]
                          └── causal_build(result, ctx)   [THIS FILE]
                                └── brain/read/report/contract.py  block()/safe()/_clean()/fmt_dt()
```

**Upstream producers this file reads:**

| Field on `result` | Producer | What it contains |
|---|---|---|
| `result["graph_chains"]` | `brain/read/detective.py` `build_graph_chains()` | Trust-weighted shortest paths (networkx) between terminal nodes (deploy → failure), each with `hops:[{from, from_label, edge, evidence_span, to, to_label}]` and `from_time`/`to_time` from KG timestamps |
| `result["subgraph"]` | `brain/read/viz.py` (PCST bound, R7) | `{nodes:[{id, type, label, integration, stream}], edges:[{from, to, type, predicate, evidence_span, confidence}]}` — the PCST-bounded subgraph |
| `result["timeline"]` | `brain/read/detective.py` `build_chronological_timeline()` | Ordered event list `[{id, ref, time, source:"integration/stream", label}]` — supplies the shared ISO clock |
| `ctx["scoped_tools"]` | `brain/read/report/composer.py` `_scoped_tools()` | Set of integration names in scope for this investigation |
| `ctx["conf"]` | `brain/read/report/composer.py` → `contract.conf_from_result()` | Confidence dict `{level, score, why}` |

**Downstream consumers:**

- `brain/read/report/sections.py` `build_sections()` wraps the returned block in a `"causal"` section (id=`"causal"`, kind=`"causal_chain"`, layer=1 — **default-visible in L1 disclosure**).
- The `ReportSpec` JSON is streamed to the frontend via SSE and consumed by `CaseReport.js` (renders the swimlane + DAG visualization).

**Does not read from ArcadeDB** — the KG traversal was already done upstream (in `detective.py` / `tools.find_path`). This builder operates purely on the already-assembled `result` dict.

---

## Code walkthrough

### Module-level constants (lines 33–41)

```python
_DASHED = "SIMILAR_TO"
_DOTTED = "TEMPORAL_NEAR"
_OPACITY_MIN = 0.35
_OPACITY_MAX = 1.0
_OPACITY_DEFAULT = 0.6
```

Two semantic groups of edges receive distinct visual treatments (per AGENT_BRIEF §9.3). `SIMILAR_TO` (cosine-similarity edges, the weakest form of grounding) renders dashed. `TEMPORAL_NEAR` (time-window co-occurrence) renders dotted. Everything else — `REFERENCES` (literal cross-tool text citations), `SHARED_ENTITY` (two signals resolved to the same entity), `REL_<predicate>` (schema-guided extracted triples from Lane T), and `MENTIONS` — renders solid, signaling a hard, asserted relationship.

Opacity is clamped to `[0.35, 1.0]` so a low-confidence edge is still visible (floor 0.35) and a fully-confident edge doesn't wash out (ceiling 1.0). Edges without a stored confidence default to 0.6.

---

### `_edge_style(edge_type)` (lines 44–52)

```python
def _edge_style(edge_type):
    t = (edge_type or "").strip().upper()
    if t == _DASHED:
        return "dashed"
    if t == _DOTTED:
        return "dotted"
    return "solid"
```

None-safe lookup. Any unrecognized edge type (including `REL_causes`, `REL_blocks`, `MENTIONS`, `SHARED_ENTITY`) falls through to `"solid"` — the asserted-hard default.

---

### `_opacity(conf)` (lines 55–71)

```python
def _opacity(conf):
    if conf is None:
        return _OPACITY_DEFAULT
    try:
        c = float(conf)
    except (TypeError, ValueError):
        return _OPACITY_DEFAULT
    if c < 0.0: c = 0.0
    elif c > 1.0: c = 1.0
    return round(_OPACITY_MIN + (_OPACITY_MAX - _OPACITY_MIN) * c, 3)
```

Linear interpolation from stored `confidence` (0..1 float from the KG edge's NLI-grounded confidence score) to render opacity in `[0.35, 1.0]`. Deterministic and clamped; invalid inputs degrade to the default. The `round(..., 3)` keeps the JSON output stable.

---

### `_chains_with_two_hops(result)` (lines 74–80)

```python
def _chains_with_two_hops(result):
    out = []
    for ch in C.safe(result.get("graph_chains")):
        if isinstance(ch, dict) and len(C.safe(ch.get("hops"))) >= 2:
            out.append(ch)
    return out
```

Filters `graph_chains` to chains that have at least two hops — i.e., chains that actually trace through an intermediate node, not just a single direct edge between two terminals. A single-hop chain is too thin to show a meaningful causal story. Uses `C.safe()` so a missing or non-list field degrades to an empty list without raising.

---

### `_node_index(result)` (lines 83–126)

```python
def _node_index(result):
    idx = {}
    sub = result.get("subgraph") or {}
    for n in C.safe(sub.get("nodes")):
        ...
        idx[n["id"]] = {
            "label": C._clean(n.get("label")),
            "integration": n.get("integration"),
            "stream": n.get("stream"),
            "type": n.get("type"),
            "time": None, "ref": None,
        }
    for e in C.safe(result.get("timeline")):
        ...
        if e.get("time") and not rec.get("time"):
            rec["time"] = e.get("time")
        if e.get("ref") and not rec.get("ref"):
            rec["ref"] = e.get("ref")
        if not rec.get("integration") and e.get("source"):
            head = str(e["source"]).split("/", 1)[0].strip()
            if head and "(" not in head:
                rec["integration"] = head
    return idx
```

Builds a `node_id → metadata` lookup by merging two sources: (1) `subgraph.nodes` which carries `label`, `integration`, `stream`, `type` from the KG; and (2) `timeline` which adds the real ISO clock time and the `F#`/`E#` citation ref. The two-pass overlay strategy means every node gets the best available data from both sources — subgraph for structural KG metadata, timeline for clock. The `source` field on timeline entries is `"integration/stream"` format; the `split("/", 1)[0]` extracts the integration name, with a guard against nodes whose source contains a parenthetical (an entity-type annotation).

Labels are passed through `C._clean()` (which calls `casefile.strip_md()`) to remove any leaked markdown (`**bold**`, `` `code` ``, etc.) that the LLM may have injected into labels.

---

### `_collect_dag(chains, node_idx, result)` (lines 129–216)

The core assembly function. Builds the complete node list and edge list for the DAG from two sources:

**Phase 1 — chain hops (lines 173–189):**
```python
for ch in chains:
    hops = C.safe(ch.get("hops"))
    for h in hops:
        _remember_node(h.get("from"), h.get("from_label"))
        _remember_node(h.get("to"),   h.get("to_label"))
        _remember_edge(h.get("from"), h.get("to"),
                       h.get("edge"), h.get("evidence_span"), None)
    # Chain endpoint times as fallback
    if hops:
        first = hops[0].get("from") if isinstance(hops[0], dict) else None
        last  = hops[-1].get("to")  if isinstance(hops[-1], dict) else None
        if first and ch.get("from_time"):
            node_time.setdefault(first, ch.get("from_time"))
        if last and ch.get("to_time"):
            node_time.setdefault(last, ch.get("to_time"))
```

Iterates the curated chain hops verbatim. For each hop, registers both endpoints and the directed edge. Note that `confidence=None` is passed for chain hops — these are the pre-filtered, curated paths from `detective.py` and `tools.find_path()`, which selected edges by trust weight but don't carry an explicit float confidence on the hop dict. The chain's `from_time`/`to_time` (derived from KG `signal_timestamp()`) fills in times for the first/last nodes using `setdefault` (never overwrites a better timeline time).

**Phase 2 — subgraph intra-DAG edges (lines 192–199):**
```python
sub = result.get("subgraph") or {}
for e in C.safe(sub.get("edges")):
    frm, to = e.get("from"), e.get("to")
    if frm in seen_nodes and to in seen_nodes:
        _remember_edge(frm, to, e.get("type"),
                       e.get("evidence_span"), e.get("confidence"))
```

Adds subgraph edges only when **both endpoints are already DAG nodes**. This is the anti-explosion guard: the PCST subgraph may carry 200+ `SHARED_ENTITY` edges (because a shared version string like `v2.2.1` connects to many signals), but only edges that connect nodes already brought in by the chain hops are included. This keeps the DAG bounded and focused on the incident path, not the full neighborhood. Subgraph edges carry real `confidence` from the KG (NLI-grounded for `REL_<pred>` edges, or a computed similarity score for `SIMILAR_TO`).

**Deduplication:** The inner `_remember_edge` helper uses a `(from, to, edge_type, evidence_span)` key in `seen_edges` to deduplicate. The same edge appearing in both a chain hop and the subgraph is only emitted once.

**Node materialization (lines 203–215):**
```python
for nid in node_ids:
    info = node_idx.get(nid, {})
    label = info.get("label") or node_label.get(nid) or ""
    time  = info.get("time") or node_time.get(nid)
    nodes.append({
        "id": nid, "label": label,
        "integration": info.get("integration"),
        "time": time, "type": info.get("type"),
        "ref": info.get("ref"),
    })
```

Materializes nodes in first-seen insertion order (stable, deterministic). Label resolution: `node_idx` (from subgraph + timeline) is primary; the hop's inline `from_label`/`to_label` is the fallback. Time resolution: timeline first, chain endpoint fallback. Insertion order is preserved throughout (Python dict ordered since 3.7).

**Edge materialization (lines 161–171):**
```python
edges.append({
    "from": frm, "to": to, "edge": etype,
    "evidence_span": C._clean(span) or None,
    "confidence": (round(float(conf), 3) if isinstance(conf, (int, float)) else None),
    "style": _edge_style(etype),
    "opacity": _opacity(conf),
})
```

Every edge carries its `evidence_span` (the verbatim text fragment from the KG that grounds the edge), `confidence` (rounded to 3 decimal places), and the derived visual properties `style` and `opacity`.

---

### `_swimlane(nodes, ctx)` (lines 219–260)

```python
def _swimlane(nodes, ctx):
    scoped = ctx.get("scoped_tools") or set()
    lanes_map = {}
    for n in nodes:
        integ = n.get("integration")
        if not integ:
            continue
        if scoped and integ not in scoped:
            continue
        ...
        lanes_map[integ].append({
            "id": n["id"], "label": n.get("label") or "",
            "time": n.get("time"),
            "time_label": C.fmt_dt(n.get("time")) if n.get("time") else None,
            "ref": n.get("ref"),
        })
    lanes = []
    for integ in order:
        evs = lanes_map[integ]
        timed   = sorted((e for e in evs if e.get("time")), key=lambda e: e["time"])
        untimed = [e for e in evs if not e.get("time")]
        lanes.append({"integration": integ, "events": timed + untimed})
    return lanes
```

Groups DAG nodes into per-integration swimlanes. Two important behaviors:

1. **Scope filter**: only integrations present in `ctx["scoped_tools"]` get a lane. When `scoped_tools` is empty (fallback), any integration from the subgraph gets a lane. Nodes without an integration (resolved entities like `v2.2.1`, a person, or a promo code) are deliberately excluded — they live only in the DAG.

2. **Chronological sort**: within each lane, timed events are sorted ascending by ISO string (which sorts lexicographically identically to chronological order for ISO 8601). Untimed events are appended after in stable insertion order. The `time_label` is the human-readable `"May 22, 2026 · 14:32"` format from `C.fmt_dt()`.

Lane order follows first-seen insertion order from the node list, which itself follows chain-hop order — so the swimlane order reflects the causal narrative's node order, not an alphabetical sort.

---

### `_steps(chains)` (lines 263–287)

```python
def _steps(chains):
    steps = []
    for ci, ch in enumerate(chains):
        for hi, h in enumerate(C.safe(ch.get("hops"))):
            steps.append({
                "chain": ci, "hop": hi,
                "from": h.get("from"),       "from_label": C._clean(h.get("from_label")),
                "edge": edge,                 "evidence_span": span,
                "to": h.get("to"),           "to_label": C._clean(h.get("to_label")),
                "style": _edge_style(edge),
            })
    return steps
```

Produces ordered hop cards for sequential display. Each step is a `(from → [edge: evidence_span] → to)` triple read verbatim from the curated chain hops. `chain` and `hop` indices allow grouping by chain on the frontend. Labels are cleaned via `C._clean()`. These are the "step-by-step" walkthrough cards, distinct from the DAG (which shows the full graph structure) and the swimlane (which shows integration-lane layout).

---

### `_citations(chains, nodes)` (lines 290–305)

```python
def _citations(chains, nodes):
    cites = []
    seen = set()
    def _add(ref):
        if ref and ref not in seen:
            seen.add(ref); cites.append(ref)
    for ch in chains:
        _add(ch.get("from_ref"))
        _add(ch.get("to_ref"))
    for n in nodes:
        _add(n.get("ref"))
    return cites
```

Collects all `F#`/`E#` refs touched by the chains (terminal node refs) and the materialized DAG nodes. Deduped in first-seen order. These become the block's `citations` array — the citation chips the frontend renders alongside the section header.

---

### `build(result, ctx)` (lines 308–377) — the public entry point

```python
def build(result, ctx):
    result = result or {}
    ctx    = ctx    or {}

    chains = _chains_with_two_hops(result)
    node_idx = _node_index(result)
    nodes, edges = _collect_dag(chains, node_idx, result)

    # Gate check
    connected = set()
    for e in edges:
        connected.add(e["from"]); connected.add(e["to"])
    has_chain    = len(chains) >= 1
    has_subgraph = len(connected) >= 3
    if not (has_chain or has_subgraph):
        sub = result.get("subgraph") or {}
        raw_connected = set()
        for e in C.safe(sub.get("edges")):
            if e.get("from"): raw_connected.add(e["from"])
            if e.get("to"):   raw_connected.add(e["to"])
        if len(raw_connected) < 3:
            return None
        return None   # connected subgraph but no grounded chain edges to draw

    if not nodes:
        return None

    lanes  = _swimlane(nodes, ctx)
    steps  = _steps(chains)
    cites  = _citations(chains, nodes)
    dag    = {"nodes": nodes, "edges": edges}
    reason = ("Tracing the verified edges from the change to the failures — every link is "
              "an edge in the evidence graph with its source span.")

    return C.block(
        "causal_chain", "causal_chain",
        title="How it connects",
        reason=reason,
        citations=cites,
        confidence=ctx.get("conf"),
        layer=2,
        lanes=lanes,
        dag=dag,
        steps=steps,
    )
```

**Gate logic (two-tier):** The primary gate is `has_chain OR has_subgraph`. `has_chain` = at least one chain with ≥2 hops survived `_chains_with_two_hops`. `has_subgraph` = the assembled DAG edges connect ≥3 distinct nodes. This mirrors `sections.py`'s `_causal_ok()` check — both gates use the same threshold so the section is never included when the block would be empty.

A last-resort fallback checks the raw subgraph directly (≥3 connected nodes there) but immediately returns `None` when that condition holds but no grounded chain/edges were assembled — the rationale is explicit in the comment: "We have a connected subgraph but no curated chains/edges to draw — nothing grounded to render in a causal DAG → None (honest; another section covers it)." Honesty over padding.

The returned block is `kind="causal_chain"` with `layer=2` (the block level; the containing section has `layer=1` — default-visible). The block carries `lanes`, `dag`, `steps` as kind-specific payload merged via `C.block()`.

---

## Data in → Data out

### Inputs

| Source | Field | Shape |
|---|---|---|
| `result` | `graph_chains` | `[{from_ref, to_ref, from_time, to_time, text, hops:[{from, from_label, edge, evidence_span, to, to_label}]}]` |
| `result` | `subgraph` | `{nodes:[{id, type, label, integration, stream}], edges:[{from, to, type, predicate, evidence_span, confidence}]}` |
| `result` | `timeline` | `[{id, ref, time:ISO8601, source:"integration/stream", label}]` |
| `ctx` | `scoped_tools` | `set(str)` — integration names in scope |
| `ctx` | `conf` | `{level, score, why}` confidence dict |

### Outputs

Returns `None` (block dropped) or a `Block` dict:

```python
{
  "id": "causal_chain",
  "kind": "causal_chain",
  "title": "How it connects",
  "reason": "Tracing the verified edges from the change...",
  "citations": ["F3", "F7", "E2"],          # F#/E# refs
  "confidence": {"level": "medium", ...},
  "layer": 2,
  "lanes": [                                # swimlane
    {
      "integration": "github",
      "events": [
        {"id": "sig_abc", "label": "...", "time": "2026-03-15T14:22:00",
         "time_label": "Mar 15, 2026 · 14:22", "ref": "F3"}
      ]
    },
    {"integration": "stripe", "events": [...]}
  ],
  "dag": {
    "nodes": [
      {"id": "sig_abc", "label": "cart bug fix commit", "integration": "github",
       "time": "2026-03-15T14:22:00", "type": "signal", "ref": "F3"}
    ],
    "edges": [
      {"from": "sig_abc", "to": "ent_promo42", "edge": "SHARED_ENTITY",
       "evidence_span": "promo-code SAVE20", "confidence": 0.87,
       "style": "solid", "opacity": 0.914}
    ]
  },
  "steps": [
    {"chain": 0, "hop": 0, "from": "sig_abc", "from_label": "cart bug fix commit",
     "edge": "SHARED_ENTITY", "evidence_span": "promo-code SAVE20",
     "to": "ent_promo42", "to_label": "promo-code SAVE20", "style": "solid"}
  ]
}
```

---

## The moat

**1. No invented structure — every edge is a provenance receipt.** The DAG is assembled exclusively from `graph_chains` (edges from `tools.find_path`, which traversed the real KG built by the NLI-verified Lane T pipeline) and `subgraph` edges. The anti-explosion filter (`frm in seen_nodes and to in seen_nodes`) ensures the 200+ `SHARED_ENTITY` edges that may exist in the PCST subgraph never inflate the causal graph into noise — only intra-DAG edges ride along. A competing product that constructs causal graphs with an LLM would hallucinate plausible-looking but unsupported edges; this system can only render edges that the write-path NLI gate passed with a provenance span.

**2. Deterministic, zero-cost, zero-LLM.** The entire block is pure Python algebra over already-assembled data structures. No model call, no network call, no randomness. The same investigation result always produces the identical DAG. This matters for auditability: a PM can re-run the report at any time and compare block-for-block.

**3. Visual honesty about evidence strength.** The `style`/`opacity` encoding is not cosmetic — it directly represents the epistemological status of each edge. `SIMILAR_TO` (weakest: cosine similarity) is dashed; `TEMPORAL_NEAR` (time co-occurrence) is dotted; `REFERENCES`/`SHARED_ENTITY`/`REL_*` (directly asserted by grounded extraction) are solid. Opacity scales linearly with the stored NLI-grounded confidence score. A user can see at a glance which connections are hard facts vs soft correlations.

**4. Scope-aware swimlanes prevent cross-tool confusion.** The `ctx["scoped_tools"]` filter ensures lanes only show integrations the investigation was scoped to. An investigation focused on Stripe + GitHub won't render a Jira swimlane even if Jira nodes exist in the PCST subgraph as background context. This maps the causal narrative to the tools the PM actually cares about for this query.

**5. Honest absence.** If no ≥2-hop chain exists and the subgraph has fewer than 3 connected nodes, the block returns `None` and the section is silently dropped. The system never renders a single-edge "causal" diagram as if it were a causal chain. The final fallback branch ("connected subgraph but no curated chains/edges to draw → None, honest") makes the decision explicit in code. Alternative systems pad with a LLM-generated narrative when graph data is thin; this system stays silent.

---

## Website angle

- **"Every link is an evidence receipt, not a guess."** The causal chain diagram only renders edges that passed the write-path NLI verification gate — each edge carries the exact text span that grounds it. Competitors using LLM-generated causal graphs cannot offer this guarantee.

- **"See exactly how a deploy connected to a spike in failed charges — across GitHub, Stripe, and Jira on one timeline."** The swimlane view places events from all tools on a shared clock derived from real event timestamps, not imputed or averaged. Users see the multi-integration causal story as it actually happened.

- **"Dashed lines mean 'correlation'; solid lines mean 'evidence'."** The visual encoding is honest — `SIMILAR_TO` edges (cosine similarity) render dashed; entity-shared and reference edges render solid. Opacity scales with NLI confidence. PMs can literally see how strong each link in the chain is.
