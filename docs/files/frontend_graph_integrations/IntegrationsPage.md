# IntegrationsPage.js — write-path control panel and live pipeline walkthrough

**Location:** `frontend/components/IntegrationsPage.js` · **Subsystem:** Frontend · Write-path UI · **~285 lines** · **Runs in:** Next.js 15 frontend (React 19, `.venv` server for API calls; spawns `brain.run_all` in system python3 via the server)

---

## What it is

IntegrationsPage is the PM-facing control center for the write path. It exposes two tabs: "Connect & Sync" (which mounts the full Airbyte-style field-selection tool `IntegrationConnect`) and "Run AI Brain," which lets a user launch the complete 15-stage knowledge-graph pipeline, watch each stage report its real stats live, and then trace a randomly selected real signal step by step through every stage from raw ingest to topic assignment. It is the window through which a non-engineer watches the brain build itself over 18 integrated SaaS tools — dedup → embed → route → extract (per lane) → NLI verify → entity resolve → KG write → topics — without touching a terminal.

---

## Where it sits

**Mounted by:** `frontend/app/page.js` line 790 — the tab labelled "Integrations" in the main nav renders `<IntegrationsPage theme={theme} onToggleTheme={toggleTheme} />`. It is a top-level page component; no other component composes it.

**Calls (via `@/lib/chatApi`):**
- `getIntegrations()` → `GET /api/integrations` — initial load of integration slugs + raw record counts from `integration_raw`.
- `runBrain()` → `POST /api/brain/run` — fires off the detached subprocess (`brain.run_all` in system python3, `BRAIN_DB=atmos_kg`).
- `getBrainStatus()` → `GET /api/brain/status` — polled every 1,500 ms while a run is live; returns `{running, stages:[{id, label, status, stats}], counts:{raw, signal_clean, duplicates, dedup_index, …}}`.
- `getBrainTrace(signalId?)` → `GET /api/brain/trace[?signal_id=…]` — reconstructs one signal's full 9-stage journey from the persisted ArcadeDB tables (`integration_raw`, `signal_clean`, `candidate_triples`, `kg_nodes`, `kg_edges`, `kg_node_facts`).

**Child component:** `IntegrationConnect` (mounted in the "connect" tab) — the premium field-discovery / sync UI over all 18 integrations.

**Backend endpoints it drives (in `server.py`):**
- `/api/brain/run` (POST): double-click guarded (UPSERT `brain_status` optimistically before spawning), checks `integration_raw` count, starts `subprocess.Popen` with `env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}` to guarantee the pipeline always targets `atmos_kg`.
- `/api/brain/status` (GET): reads the `brain_status` document from `atmos_kg`; the pipeline itself writes stage-level progress JSON into this document as it runs.
- `/api/brain/trace` (GET): a read-only DB reconstruction from `integration_raw`, `signal_clean`, `candidate_triples`, `kg_nodes`, `kg_edges`, `kg_node_facts` — never re-runs the pipeline.

**DB tables read (indirectly via the trace endpoint):** `integration_raw`, `signal_clean`, `candidate_triples`, `kg_nodes`, `kg_edges`, `kg_node_facts`.

---

## Code walkthrough

### `fmt(n)` — number formatter (lines 8–11)

```js
function fmt(n) {
  if (n == null) return '…';
  return n.toLocaleString();
}
```

Locale-aware number display; returns an ellipsis placeholder for null/undefined rather than "0" or "NaN" so the UI reads naturally while data is still loading.

---

### `summarize(s)` — per-stage run-log line (lines 16–37)

Converts one stage status object `{status, stats:{…}}` into a compact human string displayed next to each stage pill during and after a run. The logic is:

1. **Short-circuits on terminal states**: `running → 'running…'`, `pending → 'queued'`, `failed → 'failed'`.
2. **Preferred-field scan**: iterates a hardcoded ordered list of 27 salient stat keys — `survivors, new_signals, exact_dups, near_dups, semantic_dups, embedded, embedded_fresh, reused, enriched, routed, S, H, T, relations, entities, verified, rejected, resolved, distinct_entity_nodes, nodes, edges, facts, leaf_topics, struct_topics, umbrellas, signals_with_topic, coverage_pct, has_topic_cluster, errors` — and picks the first numeric hits from `s.stats`.
3. **Fallback sweep**: continues over all remaining `stats` keys to fill up to 3 parts total.
4. Joins up to 3 parts with ` · `; falls back to `'done'` if nothing numeric was found.

The result means every one of the 15 pipeline stages surfaces its own real headline metric (e.g., `2,182 survivors`, `658 distinct entity nodes`, `29 coverage pct`) rather than a generic word — it reads like a log line but inside a styled badge.

---

### `itemStr(x)` — item-to-string serializer for trace chips (lines 41–48)

Used inside `Field` to render a single item in an array value (a triple, a fact, a name string, etc.):

- `x.s && x.p` → `"subject —predicate→ object"` (extracted triple shape).
- `x.triple` → `"triple-string · status · nli-label score"` (candidate_triple summary shape).
- `x.p !== undefined && x.v !== undefined` → `"predicate: value"` (fact shape).
- Otherwise → `JSON.stringify(x)` (raw fallback).

---

### `Field({ label, value })` — recursive field renderer (lines 52–70)

Renders one labeled input/output field in a trace stage card. Handles four value shapes:

- **null/empty** → muted dash.
- **Array** → a row of `wt-chip` spans; each chip text produced by `itemStr`. Empty array → `'none'`.
- **Shallow object** (no deep-nested values) → recursive `<Field>` sub-fields grid (`wt-subfields`).
- **Deep object** (any value is itself a non-array object) → `<pre class="wt-json">` with indented JSON (used for raw payloads).
- **Primitive** → plain text div.

"Deep vs shallow" is detected by: `entries.some(([, v]) => v && typeof v === 'object' && !Array.isArray(v))`. This ensures that a raw API payload (deeply nested) is shown as JSON, while a flat `{verified: 12, rejected: 3}` object is shown as labeled sub-fields.

---

### `StageCard({ stage, last })` — single walkthrough stage card (lines 72–84)

Renders one card in the "watch one record flow" trace. Each card shows:
- A title (e.g., `"5b · H-body → Lane T"`).
- `Field` for `stage.input` and `stage.output`.
- An optional `stage.note` (plain-text annotation explaining the algorithm).
- If not the last card, a `"feeds the next stage ↓"` connector.

---

### `IntegrationsPage({ theme, onToggleTheme })` — root component (lines 86–285)

**State:**
- `tab` — `'connect'` | `'brain'` (default `'connect'`).
- `data` — response from `getIntegrations()`: `{total_raw, signals, integrations:[{slug, raw_count}]}`.
- `running` — boolean set true when a brain run is in flight.
- `status` — latest polled `brain_status` object: `{running, stages, counts, error?}`.
- `error` — top-level error string if `/api/brain/run` fails.
- `pollTimer` (ref) — `setTimeout` handle; cleared on unmount.
- `seenRunning` (ref) — tracks whether the current poll loop has ever seen `s.running === true`; used to distinguish "pipeline is still warming up" from "pipeline has completed."
- `trace` — the reconstructed 9-stage walkthrough object for one signal.
- `traceLoading` — boolean for the "Picking…" state on the "Another example" button.

**`rollTrace()`** (lines 97–102): sets `traceLoading`, calls `getBrainTrace()` (no signal_id → server picks a random rich example), stores result in `trace` if valid.

**`useEffect` (lines 104–108):** On mount, loads the integration list (`getIntegrations`) and a trace example (`getBrainTrace`). Returns a cleanup that clears the poll timer.

**`pollLoop()` (lines 110–123):** Recursive async polling, called after `onRun`. Every iteration:
1. Calls `getBrainStatus()` and updates `status`.
2. Sets `seenRunning.current = true` once the server reports `s.running`.
3. **Termination condition:** `seenRunning.current && !s.running` — the pipeline was seen running and has now stopped. On this condition: clears `running`, re-fetches integration counts and a fresh trace example, then **returns** (ends recursion).
4. Otherwise, schedules itself again at 1,500 ms.

The two-flag pattern (`seenRunning` ref + `s.running`) prevents false early-termination: the server sets `running: true` optimistically before the subprocess has actually started, so a first poll at `running: false` before the `seenRunning` flag is set correctly keeps waiting.

**`onRun()` (lines 125–137):** Click handler for the "Run AI Brain" button:
1. Sets `running: true`, clears prior `status` and `error`.
2. Resets `seenRunning.current = false`.
3. Calls `runBrain()` (`POST /api/brain/run`).
4. If the response is not `ok` and not `already_running`, aborts (`running: false`, sets error).
5. Otherwise, starts `pollLoop()`.

**`counts` / `stats` (lines 139–145):** Derives the four summary statistics from live `status.counts` (during/after a run) with fallback to the initial `data` (static load). Displayed as accent-highlighted stat tiles.

**Render (lines 147–284):** Two-tab layout:

- **Tab bar** (lines 161–169): Two buttons, `'Connect & Sync'` and `'Run AI Brain'`. Active tab is underlined with `var(--accent,#6c8cff)`.

- **"Connect & Sync" tab** (lines 172–176): Mounts `<IntegrationConnect />` without any props — that component manages its own state (field discovery, stream selection, sync).

- **"Run AI Brain" tab** (lines 177–280):
  - **Hero section** (lines 179–196): Eyebrow `"Write path · knowledge graph"`, headline `"Run the AI Brain"`, description string that interpolates `fmt(data?.total_raw)` to show the live raw record count. The primary CTA button shows a spinner (CSS `intg-spinner`) while running and a bolt icon at rest; disabled while `running`.
  - **Stats row** (lines 198–205): Four tiles — Raw records, Signals (clean), Duplicates, Dedup index — displayed with `fmt()`. Raw records tile has `intg-stat--accent` class.
  - **Error banner** (lines 207–211): Shown when `error` is set; CSS class `intg-result--error`.
  - **Stage list** (lines 213–237): Rendered when `status.stages.length > 0`. Shows a summary line (pipeline state + counts chain: `raw → dedup index → clean (dups)`), then maps each stage to a pill `intg-stage intg-stage--{status}` with a staggered CSS `animationDelay: i * 30ms`. Each pill shows:
    - A status indicator: spinning `intg-spinner--sm` if running, check icon if done, X icon if failed, or the integer stage index.
    - `s.label` — the stage name.
    - `summarize(s)` — the real stat line.
  - **Walkthrough section** (lines 239–262): Rendered when `trace?.stages?.length > 0`. Shows:
    - A header with title + sub-text and an "Another example" button (calls `rollTrace()`; shows `'Picking…'` while loading).
    - An identity bar with `trace.integration`, `trace.route`, and `trace.label`.
    - A column of `StageCard` components for all stages in `trace.stages`, with `last` passed to the final card to suppress the "feeds the next stage ↓" connector.
  - **Sources grid** (lines 264–279): Section headed `"Sources · N integrations · raw payloads"` followed by an `intg-grid` of cards for each integration in `data.integrations`. Each card shows the first-letter logo avatar, the slug name, the raw record count, and a green dot "Synced" indicator. Cards animate in with staggered `animationDelay: Math.min(idx, 12) * 22ms`.

---

## Data in → Data out

**Inputs (props):**
- `theme: 'dark' | 'light'` — drives the toggle-theme button icon (sun vs moon).
- `onToggleTheme: () => void` — callback to the parent's theme state.

**API inputs (fetched, not props):**
- `GET /api/integrations` → `{total_raw: number, signals: number, integrations: [{slug, raw_count}]}`.
- `GET /api/brain/status` → `{running: boolean, stages: [{id, label, status, stats:{…}}], counts:{raw, signal_clean, duplicates, dedup_index, …}, error?: string}`.
- `GET /api/brain/trace` → `{signal_id, integration, stream, route, label, stages:[{key, title, input, output, note}]}`.

**Outputs:**
- `POST /api/brain/run` (triggered by `onRun`).
- Rendered UI:
  - Stats tiles: `total_raw`, `signal_clean`, `duplicates`, `dedup_index`.
  - Stage list: 15 stage pills with live status + real stat summaries.
  - Trace walkthrough: 9-card sequential flow for one signal.
  - Integration source grid: 18 cards with slug + record count.

---

## The moat

**Full-pipeline observability without a terminal.** The 15-stage write path runs in a separate process (`system python3`, `brain.run_all`) that touches `torch`, `EmbeddingGemma`, `GLiNER2`, `DeBERTa-NLI`, ArcadeDB — none of which are accessible from the browser. `IntegrationsPage` bridges this gap without leaking implementation details, showing per-stage real stats (not synthetic progress) polled from the ArcadeDB `brain_status` document the pipeline itself writes. A PM can watch the dedup cascade collapse 3,555 records to 2,182 survivors and see `entities · relations · verified / rejected · coverage_pct` per stage, live.

**Double-click safety on a destructive operation.** `POST /api/brain/run` UPSERTs an optimistic `running: true` marker into ArcadeDB *before* the subprocess spawns. A second click within milliseconds hits the guard and gets `already_running`, preventing a concurrent run that would corrupt the KG tables (all of which are reset-and-rebuilt). The `seenRunning` ref pattern in the poll loop prevents false early-exit before the pipeline has even started.

**Per-lane extraction transparency.** The trace walkthrough does not invent a generic "5 · Extraction" card. For a route-H signal it emits three cards — Splitter, 5a (H-header → Lane S, field-to-predicate map, model-free), 5b (H-body → Lane T, GLiNER2 NER then schema-guided RE). A route-S signal gets the deterministic field-map card; a route-T signal gets the NER + schema-guided RE card. This makes the hallucination firewall legible: a user can see that Lane S produces triples from field names (evidence = field name, zero invention) while Lane T uses a fixed predicate vocabulary (the model can only emit sanctioned relations). Competitors whose pipelines are opaque can make no equivalent claim.

**Grounding receipts are surfaced, not hidden.** The trace's verify card shows per-triple `nli_label / nli_score / status` — the DeBERTa-NLI check that gates every text-lane triple. A user can see that 3 out of 8 triples were `rejected` and why. The KG write card shows MENTIONS/REL/SHARED_ENTITY edge counts and sample facts. The topic card shows the assignment method (`cluster`, `entity`, `geometry`) and the cosine score if geometric. Every number traces to a real DB row.

**Random-but-weighted demo selection.** `rollTrace()` does not hard-code an example. The server samples from signals weighted H×5, T×3, S×2, restricted to those that have both candidate triples AND a topic (so the walkthrough always shows a rich 9-stage journey). This means the demo regenerates meaningfully after every brain run as the KG content changes — it is not a canned screenshot.

**Cross-integration coverage is structurally visible.** The sources grid always maps to the live `data.integrations` array returned from `integration_raw` counts. If a new integration is synced, a new card appears automatically. The stat tiles show exact dedup numbers so a user can see the pipeline's effect on their specific data, not a demo dataset.

---

## Website angle

- **"Watch the AI build the knowledge graph — live."** The Run AI Brain panel shows every one of the 15 pipeline stages reporting real numbers (not a progress bar) as it runs: 2,182 survivors · 658 entity nodes · 29% topic coverage — all from your data, across all 18 tools, in one click.

- **"Trace any record through the brain, step by step."** The random-signal walkthrough shows the exact path a real Jira issue (or Stripe charge, or Slack message) takes from raw payload → dedup → embed → lane routing → GLiNER2 extraction → NLI fact-check → entity resolution → KG write → topic assignment. Every input, output, and algorithmic note is reconstructed from the actual database tables — nothing is simulated.

- **"PM-readable transparency into an enterprise AI pipeline."** The same hallucination controls that govern the write path (fixed predicate vocab, NLI grounding gate, entity resolution receipts) are surfaced directly in the UI. A product manager can see not just what the brain concluded, but which triples were rejected and why — making AI-generated graph knowledge auditable without engineering intervention.
