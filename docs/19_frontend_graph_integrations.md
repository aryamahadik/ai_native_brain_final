# Frontend · KG Graph Explorer + Integrations Tool

## Thesis

The KG Graph Explorer and Integrations Tool are the two halves of Atmos's transparency
layer: one lets you see and audit the knowledge graph the brain built; the other lets you
control exactly what data flows into it. Together they turn an opaque AI pipeline into an
auditable, PM-facing product. The Graph Explorer renders the full two-layer knowledge graph —
signals, resolved entities, topics, umbrellas, and every grounded edge between them — as a
live physics-simulated force graph with integration-filter neighbor-expansion (selecting a
tool seeds on its signals and pulls their 1-hop neighbors, so the topic/navigation layer is
never dropped), per-integration golden-angle coloring, and a click-to-audit node-detail panel
that traces any node back to its original raw payload, the ER matchmaker's resolved-from
mentions, and the NLI-verified predicate facts stored in `kg_node_facts`. The Integrations
Tool is an Airbyte-style connect/field-selection/sync UI backed by a real field-discovery
engine (589 fields, 106 live streams from actual `integration_raw` payloads, merged with
4,884 curated doc fields) that exposes fill-rate bars, DOC badges for unseen fields, and a
dry-run-only sync gate — making the data boundary from raw payload to brain triple
inspectable without an engineering handoff. The moat is grounding made visible: every
number, badge, and claim on screen traces to a real DB row or measured quantity, not a
schema guess or synthetic demo.

---

## Architecture & data flow

The four components form two parallel flows — one toward the KG viewer, one toward the
ingestion configurator — both rooted in `app/page.js`:

```
app/page.js
 │
 ├─ <GraphPage />  (tab: "Graph")
 │    ├─ lib/graphApi.js
 │    │    ├─ GET /api/graph/meta      → filter rail options + KG totals
 │    │    ├─ GET /api/graph           → { nodes, links, truncated } subgraph
 │    │    │     (server: integration filter = NEIGHBOR-EXPANSION, seed 1500 / cap 5000)
 │    │    └─ GET /api/graph/node/{id} → { source, facts, inbound, outbound }
 │    ├─ react-force-graph-2d (canvas, SSR-off via next/dynamic)
 │    ├─ d3-force-3d (runtime import — forceCollide anti-overlap)
 │    └─ NodeDetail (inline sub-component — per-node audit panel)
 │
 └─ <IntegrationsPage />  (tab: "Integrations")
      ├─ [tab: "Connect & Sync"] → <IntegrationConnect />
      │    ├─ lib/integrationsApi.js
      │    │    ├─ GET /api/integrations/catalog
      │    │    ├─ GET /api/integrations/{slug}
      │    │    ├─ GET /api/integrations/{slug}/streams/{stream}/fields
      │    │    ├─ POST /api/integrations/{slug}/streams/{stream}/selection
      │    │    └─ POST /api/integrations/{slug}/sync   (always dry_run:true)
      │    └─ <FieldSelector />   (pure controlled; no direct API calls)
      │         ↓ onChange(paths | null)
      │         → debounced persist → POST /selection → ArcadeDB connection_streams.field_map
      │         → ingest/projection.py at sync time
      │         → integration_raw  (immutable input to §0–§4 write path)
      │
      └─ [tab: "Run AI Brain"] (inline in IntegrationsPage)
           ├─ POST /api/brain/run   → subprocess: python3 -m brain.run_all (BRAIN_DB=atmos_kg)
           ├─ GET  /api/brain/status  (polled 1500ms; reads brain_status doc from atmos_kg)
           └─ GET  /api/brain/trace   (read-only DB reconstruction; never re-runs)
```

Shared ArcadeDB tables read by the backend routes:

| Table | Read by |
|---|---|
| `integration_raw` | `/api/integrations/*`, `/api/brain/trace` |
| `signal_clean` | `/api/graph*`, `/api/brain/trace` |
| `candidate_triples` | `/api/brain/trace` |
| `kg_nodes`, `kg_edges` | `/api/graph*`, `/api/brain/trace` |
| `kg_node_facts` | `/api/graph/node/{id}`, `/api/brain/trace` |
| `entity_resolution_map` | `/api/graph/node/{id}` (resolved_from mentions) |
| `brain_status` | `/api/brain/status` |
| `connection_streams` | `/api/integrations/{slug}*` (field_map persistence) |

The frontend never writes to ArcadeDB directly. All mutations flow through server.py endpoints.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`GraphPage.js`](files/frontend_graph_integrations/GraphPage.md) | Interactive force-graph explorer for the full two-layer KG | Integration filter uses server-side neighbor-expansion so topic/umbrella nodes are never dropped; every node click audits provenance to the raw payload and ER receipts |
| [`IntegrationsPage.js`](files/frontend_graph_integrations/IntegrationsPage.md) | Write-path control panel: Run AI Brain + live pipeline walkthrough + sources grid | 15-stage run log shows each stage's REAL stat line (survivors/entities/coverage_pct) polled from the ArcadeDB brain_status doc the pipeline itself writes |
| [`IntegrationConnect.js`](files/frontend_graph_integrations/IntegrationConnect.md) | Airbyte-style catalog, stream config, and field-selection shell for all 18 integrations | Sync button is hard-wired to dry_run:true; field inventory is grounded in real discovered payloads (589 fields / 106 streams), not API docs alone |
| [`FieldSelector.js`](files/frontend_graph_integrations/FieldSelector.md) | Recursive tri-state field-selection tree for one integration stream | Search matches across name + description + descendant paths; `null` = all-fields compact sentinel avoids storing 50–100 explicit paths per stream at 917k-row scale |

---

## Deep dive

### GraphPage.js

`GraphPage` renders the two-layer knowledge graph (signals, entities, topics, umbrellas, and all
edge types) as a physics-simulated `react-force-graph-2d` canvas. The filter rail is driven
entirely by `/api/graph/meta` — real node-type counts, the live integration list, entity-type
taxonomy, and edge-type inventory — so filters never go stale. The integration filter is
non-trivial: selecting "stripe" seeds the backend query on Stripe signals and expands to their
1-hop neighbors (entities + topics), with a seed cap of 1,500 and neighbor cap of 5,000. This
was a hard-won fix; the prior flat filter silently dropped topic/umbrella nodes (which carry no
`integration` field) and produced blank graphs.

The color system is a deliberate information design. Signal nodes use golden-angle hue spacing
(`i * 137.508° mod 360`, fixed S/L band `47% 62%`) so all 18 integrations are maximally
separated while reading as one visual class. Entity nodes use a semantically grouped categorical
palette (warm tones for people/companies, cool for product/service/feature, reds/purple for
bugs/incidents). Topic/umbrella nodes are amber (`#f5a623` / `#f6c46a`) so the KG's navigation
layer always pops. Because the `<canvas>` element cannot read CSS variables, every per-theme
color (background, label, six edge-type alpha blends) is pre-resolved in a `THEME.dark` /
`THEME.light` lookup table, kept in sync by a `MutationObserver` on `data-theme` — so a theme
toggle never leaves the canvas on the wrong background.

The cleverest engineering decision is the two-stage auto-fit: an interim `zoomToFit(400, 70)` at
500 ms gives an immediate "something appeared" response while the simulation is settling, and the
authoritative fit fires only at `onEngineStop`, at which point `fittedRef.current` is locked.
Neither `ResizeObserver` callbacks nor the interim call set the flag, so a user's manual
zoom/pan is never overwritten after load. The `NodeDetail` panel closes the auditability loop:
every node click fetches `/api/graph/node/{id}` to show normalized signal text, the
per-integration curated field summary (18 different `SUMMARY_KEYS` maps verified against real
payload shapes), the ER matchmaker's "resolved from N mention(s)" provenance list, and up to 40
NLI-verified `kg_node_facts` predicate–value pairs — all without leaving the graph view.

### IntegrationsPage.js

`IntegrationsPage` is the PM-facing control center for the write path, combining two tabs: the
Airbyte-style field-selection tool (`IntegrationConnect`) and the "Run AI Brain" panel. The Run
AI Brain panel fires `POST /api/brain/run`, which UPSERTs an optimistic `running: true` marker
in ArcadeDB before spawning the subprocess (`python3 -m brain.run_all`, env-pinned to
`BRAIN_DB=atmos_kg`). This double-click guard is consequential: the 15-stage pipeline resets
and rebuilds KG tables, so a concurrent run would corrupt them. The poll loop uses a `seenRunning`
ref pattern to avoid false early-exit: it waits until it has seen `s.running === true` at least
once before treating a subsequent `running: false` as completion, correctly bridging the gap
between optimistic server marker and actual subprocess start.

The `summarize(s)` function is the cleverest detail: it scans a hardcoded ordered list of 27
salient stat keys (`survivors, embedded, routed, S, H, T, verified, rejected,
distinct_entity_nodes, coverage_pct, ...`) and picks the first numeric hits from each stage's
`s.stats` — so a dedup stage shows `2,182 survivors`, an extraction stage shows
`658 distinct entity nodes`, a topics stage shows `29 coverage pct`. Every stage reports its own
real headline metric rather than a generic "done." The walkthrough section (`/api/brain/trace`)
reconstructs a real signal's 9-stage journey entirely from DB tables — never re-running the
pipeline — and for route-H signals explicitly emits three cards (Splitter, 5a H-header → Lane S,
5b H-body → Lane T), making the hallucination firewall legible: a user can see that Lane S
produces triples from field names (zero invention) while Lane T uses a fixed predicate vocabulary
(the model can only emit sanctioned relations, so field name = evidence_span for structured lane,
and `nli_label / nli_score / status` per triple for text lane). The random example is weighted
(H×5, T×3, S×2) and restricted to signals with both candidate triples and a topic, so the demo
always shows a rich journey and regenerates meaningfully after every brain run.

### IntegrationConnect.js

`IntegrationConnect` is the state machine behind the Connect & Sync tab. It presents all 18
integrations through a two-screen flow: a catalog grid (live `raw_count` from `integration_raw`,
`StatusPill` driven by `it.status`) and a per-integration detail screen (sidebar with stream list
+ sync controls; main panel with `FieldSelector`). The `connected` count in the stats header uses
`raw_count > 0` rather than a status string — grounding: an integration "counts" only if data
has actually landed.

The `persist()` callback debounces at 400 ms and immediately sets `saved: 'saving'` before the
API call, transitions to `saved: 'saved'` on success, and auto-clears after 1,800 ms — so rapid
checkbox toggles coalesce into one API call and the user always sees the correct save state
without a separate "Save" button that can be forgotten. The detail fetch uses the standard `live`
flag pattern (`let live = true; return () => { live = false; }`) to prevent state mutations on
unmounted components, which matters because the catalog ↔ detail navigation is fast. The most
defensible product decision is that `doSync()` is hard-wired to `dry_run: true` — the "Sync now"
button validates projections and returns a `{ streams_synced, records_total }` count without
committing any data movement. This is a safety gate: a misconfigured field selection that would
corrupt the write path is caught before touching `integration_raw`, which is the immutable
input to the entire §0–§4 brain pipeline.

### FieldSelector.js

`FieldSelector` is a pure controlled component: it has no API calls, only `schema`, `value`, and
`onChange` props. It renders the merged field tree from `ingest/schema.py` (discovery + curated
overlay fused) as a recursive tri-state checkbox tree. The `collectPaths(field, acc)` function
handles both `field.children` (plain nested objects) and `field.element?.children` (array-typed
fields, e.g. Stripe `line_items[]` sub-fields) — mirroring the backend schema shape exactly.

The tri-state state is computed entirely from the `selected` Set and descendant count
(`selCount === 0 → off`, `=== descendants.length → on`, otherwise `partial`) with no local
checked state, so "Select All" and "None" toolbar buttons update the entire tree correctly
in one render cycle. The `null` = all-fields compaction in `emit()` is a scale guard: rather
than persisting explicit lists of 50–100 paths per stream across 18 integrations at 917k+
rows, a full selection is stored as `null` (zero-overhead passthrough in `projection.py`).
The `FillBar` component (`ig-fill--low` amber below 40%, grey at 0%) makes sparse fields
immediately obvious before they end up in the KG as misleading nulls — a grounding decision
surfaced at the moment the user is making a selection. The edge-cases drawer (`schema.edge_cases`,
collapsed `<details>`) surfaces curated stream-level gotchas (e.g. "zendesk ticket_metrics is
full-refresh only", "slack uses compound PKs") inline at field-selection time, preventing a class
of misconfigured syncs that would otherwise require an engineering escalation.

---

## Moats in this subsystem

- **Integration filter as neighbor-expansion, not flat attribute filter.** Selecting a single
  tool seeds on its signals and pulls 1-hop neighbors (seed cap 1,500 / neighbor cap 5,000),
  so topic and umbrella nodes — which carry no `integration` field — are always included.
  The prior flat filter silently produced blank graphs; this fix was measured and verified.

- **Every node is auditable to its raw payload and ER receipts.** The NodeDetail panel exposes
  normalized signal text, 18-integration curated `SUMMARY_KEYS` field maps, the resolved-from
  mention list from `entity_resolution_map`, and up to 40 NLI-verified `kg_node_facts` pairs —
  all in one click, no terminal required.

- **Label hygiene as a data-integrity control.** `cleanLabel` strips `**bold**` and backtick
  markdown leaked from LLM-generated topic names; `shortLabel` word-boundary truncates. Without
  these, topic node labels render as `**Checkout Failures**` with literal asterisks — a subtle
  corruption that undermines trust in every downstream visualization.

- **Deterministic, semantically-meaningful color assignment at scale.** Golden-angle hue spacing
  (`i * 137.508°`) guarantees maximal perceptual separation across all 18 integrations; the
  semantic entity palette (warm = people, cool = product surface, red/purple = problems) lets a
  user read the character of a cluster from color mix alone.

- **Canvas theme-reactivity without CSS variable access.** Pre-resolved `THEME.dark`/`THEME.light`
  lookup tables + `MutationObserver` on `data-theme` keep the canvas palette in sync reactively;
  polling or manual toggling would leave the canvas on the wrong background.

- **Auto-fit that doesn't steal the user's view.** The `fittedRef` flag is set ONLY at
  `onEngineStop` — not at `ResizeObserver` callbacks or the interim 500 ms fit — so a user's
  manually panned/zoomed view is never reset after the initial settle.

- **Full write-path observability without a terminal.** `summarize(s)` scans 27 ordered stat
  keys per stage and surfaces the real headline metric live (e.g. `2,182 survivors`,
  `658 distinct entity nodes`), polled from the ArcadeDB `brain_status` doc the pipeline itself
  writes — not synthetic progress.

- **Double-click safety on a destructive operation.** `POST /api/brain/run` UPSERTs an optimistic
  `running: true` marker before subprocess spawn; `seenRunning` ref prevents false early-exit
  before the pipeline has started. Concurrent runs cannot corrupt the KG tables.

- **Per-lane extraction transparency in the trace walkthrough.** Route-H signals render three
  explicit cards (Splitter / 5a H-header → Lane S / 5b H-body → Lane T) reconstructed from
  real DB tables — never re-run — making the hallucination firewall legible: field name =
  evidence_span for Lane S; fixed predicate vocab + `nli_label/nli_score` per triple for Lane T.

- **Grounded field inventory, not a schema guesser.** `FieldSelector` renders the product of
  589 real-payload-discovered fields merged with 4,884 curated doc fields; DOC badges flag
  documented-but-unseen fields; `FillBar` flags sparse fields amber below 40% fill rate.
  Phantom fields are visible before they cause silent data-quality problems downstream.

- **Sync gate as safety-by-default.** `doSync()` is hard-wired to `dry_run: true` — the "Sync
  now" button validates projections and counts records ready, never committing data movement
  before the user has confirmed. Misconfigured field selections are caught before touching
  `integration_raw`, the immutable brain pipeline input.

- **`null` = all-fields compaction as a scale guard.** `FieldSelector.emit()` normalizes a
  full selection back to `null`, which `projection.py` interprets as a zero-overhead passthrough
  — no unnecessary payload transformation at 917k+ row scale.

- **Selection persistence round-trips through the server.** `sel` in `IntegrationConnect` is
  initialised from the server's saved `st.selection`, not session storage — so multi-person PM
  teams share a consistent field configuration.

---

## For the website

- **"See exactly how your company brain connects — and audit every claim."**
  Proof point: click any node in the graph to read the original source payload, the NLI-verified
  facts extracted from it, and the list of raw mentions across tools that the ER matchmaker merged
  into one canonical entity. Every claim is traceable without leaving the screen.

- **"18 tools, one graph — cross-integration relationships made visible."**
  Proof point: a Stripe charge, a GitHub commit, and three Jira issues all resolving to the same
  `v2.2.1` entity node is the entity resolution system made tangible. The "resolved from N
  mentions" panel shows exactly which raw text from each tool was merged — proof the brain
  understood the connection, not coincidence.

- **"Watch the AI build the knowledge graph — live, with real numbers."**
  Proof point: the Run AI Brain panel shows every one of the 15 pipeline stages reporting its
  actual stat line as it runs (2,182 survivors · 658 entity nodes · 29% topic coverage), polled
  from the database the pipeline itself writes into.

- **"Trace any record through the brain, step by step."**
  Proof point: the signal walkthrough shows the exact path a real Jira issue (or Stripe charge,
  or Slack message) takes from raw payload → dedup → embed → lane routing → GLiNER2 extraction →
  NLI fact-check → entity resolution → KG write → topic assignment — every input, output, and
  algorithmic note reconstructed from actual database tables, nothing simulated.

- **"Know exactly what goes into your AI brain — grounded in your actual data."**
  Proof point: 589 fields discovered from real payloads, merged with 4,884 curated schema
  fields — fill-rate bars show which fields actually carry signal, DOC badges flag
  documented-but-absent fields, and a dry-run gate validates projections before any data moves.

- **"PM-readable transparency into an enterprise AI pipeline."**
  Proof point: the same hallucination controls governing the write path (fixed predicate vocab,
  NLI grounding gate, entity resolution receipts) are surfaced directly in the UI — a product
  manager can see not just what the brain concluded, but which triples were rejected and why,
  without engineering intervention.
