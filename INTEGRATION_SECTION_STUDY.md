# Atmos V2 — Integrations Section: Engineering Study

> **What this is.** A single, navigable deep-study of the entire "Integrations" section of Atmos V2 — the PM-facing AI investigator's *write-path control surface*. It covers the React frontend (the `IntegrationsPage` shell, the "Run AI Brain" control, the live 15-stage status poller, the per-signal data-flow walkthrough, the CSS/theming system, and the API-client + nav wiring), the four FastAPI endpoints that back it (`/api/integrations`, `/api/brain/run`, `/api/brain/status`, `/api/brain/trace`), and the `brain/` pipeline they drive (`run_all.py` → 16-entry PIPELINE: reset + 15 write-path stages, from dedup through KG construction and topic discovery). It is synthesized from 15 independent aspect studies (5 frontend, 10 backend/pipeline), de-duplicated and cross-linked. All `path:line` citations are verbatim and clickable. Where findings flagged conflicts or gaps, they are called out inline.

---

## Architecture overview — the end-to-end picture

The Integrations section is the operator's window into the *write path*: the machinery that turns 3,555 raw SaaS payloads into a grounded knowledge graph. It is a thin, self-contained React surface bolted onto a FastAPI server, which in turn drives a detached Python ML pipeline. The most important architectural fact to internalize first is the **two-database firewall**: the live chat DB is `atmos`; the brain's knowledge graph lives in a separate `atmos_kg` database. The two are reached through deliberately distinct code paths and env vars, and they can never cross-contaminate (see Cross-cutting Themes).

**The three layers.**

1. **Frontend** — `frontend/components/IntegrationsPage.js` is a single `'use client'` component owning *all* state for the section (it receives only `theme`/`onToggleTheme` as props). It is mounted by the root shell `frontend/app/page.js` under an early-return branch when `activeSection === 'integrations'` (`frontend/app/page.js:730`), alongside the left-nav `MasterPanel`. No chat machinery (Sidebar, message list, Investigation timeline) is mounted in that branch — the integrations page gets a clean DOM, while chat state is preserved in closures on `App`. All four API calls go through `frontend/lib/chatApi.js` (`getIntegrations`, `runBrain`, `getBrainStatus`, `getBrainTrace`).

2. **Backend endpoints** (all in `server.py`). The server holds *two* ArcadeDB query helpers: `arcade_query()`/`arcade_command()` → live `atmos` (`server.py:71`), and `arcade_kg()` → `atmos_kg` (`server.py:80`). The four integrations endpoints are: `GET /api/integrations` (`server.py:586`, overview counts — reads **`atmos`**), `POST /api/brain/run` (`server.py:659`, subprocess spawn — reads/writes **`atmos_kg`**), `GET /api/brain/status` (`server.py:719`, progress poll — reads **`atmos_kg`**), and `GET /api/brain/trace` (`server.py:1144`, walkthrough reconstruction — reads **`atmos_kg`**).

3. **Pipeline** — `brain/run_all.py` is the orchestrator. Its `PIPELINE` list (`brain/run_all.py:52`) has 16 entries: a global `reset` followed by 15 write-path stages (§0 drift → §1.1–1.4 dedup → §2 embed → routing → §2.S/T/V/ER lanes → §2.ERb embed-nodes → §3 KG write → §3b deferred edges → §4 topics). It runs as a *detached system-python3 subprocess* and writes a singleton `brain_status` document into `atmos_kg` after every stage. Every brain module reaches ArcadeDB only through `brain/arcade.py`, whose target DB is `config.ARCADE_DB = os.environ.get("BRAIN_DB", "atmos_kg")` (`brain/config.py:18`).

**Lifecycle A — loading the page.** When the user navigates to Integrations, `IntegrationsPage` mounts and its mount `useEffect` (`frontend/components/IntegrationsPage.js:102`) fires two parallel fetches: `getIntegrations()` (populates the stats strip + integration grid from `atmos`) and `getBrainTrace()` (loads a random per-signal walkthrough from `atmos_kg`, if any run has happened). The cleanup function clears the poll timer on unmount. There is **no** continuous background polling at idle — `/api/brain/status` is only polled once a run is started.

**Lifecycle B — clicking Run AI Brain.** `onRun` (`frontend/components/IntegrationsPage.js:123`) sets an optimistic `running=true` (which disables the button), resets the `seenRunning` latch, and calls `runBrain()` → `POST /api/brain/run`. The backend handler (`server.py:659`) runs a layered safety gauntlet *before* spawning: (1) reads `brain_status` from `atmos_kg`; if `running=true` and not stale (PID alive via `os.kill(pid,0)`), returns `already_running`; (2) an empty-data guard counts `integration_raw` in `atmos_kg` and returns `no_data` if 0; (3) writes an **optimistic** `running` marker (with idempotent DDL ensuring the `brain_status` type + UNIQUE index exist) so a near-simultaneous second click is blocked even before the subprocess starts; (4) spawns `subprocess.Popen([BRAIN_PYTHON, "-u", "-m", "brain.run_all"], …, env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}, start_new_session=True)` (`server.py:700`); (5) if the spawn raises, the marker is rolled back to `spawn_failed`. The server returns immediately. The frontend `pollLoop` (`frontend/components/IntegrationsPage.js:108`) then self-reschedules every 1500 ms via `setTimeout`, fetching `/api/brain/status` and re-rendering the 15-stage progress grid. It exits only when `seenRunning.current && !s.running` (the latch guarantees it has positively observed a running state before treating `running:false` as completion), at which point it re-fetches `getIntegrations()` and a fresh `getBrainTrace()`. Inside the subprocess, `run_all()` writes its real PID on the first flush, then after each stage flushes per-stage status + a 9-field live KG-count snapshot to `brain_status`.

**Lifecycle C — opening a data-flow walkthrough.** The walkthrough is a pure, read-only forensic *reconstruction* — it never re-runs any pipeline code or loads any ML model. `getBrainTrace()` → `GET /api/brain/trace` (`server.py:1144`). When no `signal_id` is given, the handler builds a route-weighted random "bag" (H=5, T=3, S=2), preferring signals that have *both* extracted triples and a topic, and picks one. It then fires ~9–11 read queries against `atmos_kg` (`signal_clean`, `integration_raw`, `candidate_triples`, `kg_nodes`, `kg_edges`, `kg_node_facts`) and assembles an ordered list of stage cards: 9 cards for route S/T, **11 for route H** (the splitter expands stage 5 into split + 5a + 5b). The NLI scores, lane assignments, topic method, and entity labels are all read back verbatim from their stored columns. The frontend renders each card through a universal recursive `Field` renderer that handles scalars, chip arrays, shallow objects, and deeply-nested JSON payloads.

**Which DB is touched where.** `GET /api/integrations` reads **`atmos`** (this is a flagged quirk — its `kg_nodes`/`kg_edges` counts come from the wrong DB and are effectively 0/dead). `POST /api/brain/run`, `GET /api/brain/status`, and `GET /api/brain/trace` all read/write **`atmos_kg`**. The entire `brain/` pipeline writes only to `atmos_kg` (enforced by the `BRAIN_DB` injection). `integration_raw` payloads are **never** mutated by any stage — only cascade-marker columns are stripped on reset.

---

## Table of contents

**Frontend**
1. [FE · IntegrationsPage component (shell, state, data fetch, grid)](#1-fe--integrationspage-component-shell-state-data-fetch-grid)
2. [FE · Run AI Brain control + live 15-stage status polling](#2-fe--run-ai-brain-control--live-15-stage-status-polling)
3. [FE · Data-flow walkthrough renderer (per-signal journey)](#3-fe--data-flow-walkthrough-renderer-per-signal-journey)
4. [FE · IntegrationsPage.css — visual system, layout, theming, animations](#4-fe--integrationspagecss--visual-system-layout-theming-animations)
5. [FE · API client (chatApi.js) + page.js/MasterPanel wiring](#5-fe--api-client-chatapijs--pagejsmasterpanel-wiring)

**Backend / Pipeline**
6. [BE · /api/integrations endpoint (overview + counts)](#6-be--apiintegrations-endpoint-overview--counts)
7. [BE · /api/brain/run endpoint (subprocess spawn + safety hardening)](#7-be--apibrainrun-endpoint-subprocess-spawn--safety-hardening)
8. [BE · /api/brain/status endpoint (polling, brain_status doc)](#8-be--apibrainstatus-endpoint-polling-brain_status-doc)
9. [BE · /api/brain/trace endpoint (journey reconstruction)](#9-be--apibraintrace-endpoint-journey-reconstruction)
10. [Pipeline · run_all.py orchestrator (15-stage sequence, status, reset)](#10-pipeline--run_allpy-orchestrator-15-stage-sequence-status-reset)
11. [Pipeline · dedup cascade + drift watchdog (stage0 + stage1.x)](#11-pipeline--dedup-cascade--drift-watchdog-stage0--stage1x)
12. [Pipeline · Lane processing (S/T/V/ER → candidate_triples)](#12-pipeline--lane-processing-stver--candidate_triples)
13. [Pipeline · embedding + routing + structured enrichment](#13-pipeline--embedding--routing--structured-enrichment)
14. [Pipeline · KG write + deferred edges + topics (Stage 3, 3b, 4)](#14-pipeline--kg-write--deferred-edges--topics-stage-3-3b-4)
15. [Infra · ArcadeDB client + schema + config knobs + wipe](#15-infra--arcadedb-client--schema--config-knobs--wipe)

[Cross-cutting themes](#cross-cutting-themes) · [Consolidated gotchas / safety mechanisms](#consolidated-gotchas--safety-mechanisms) · [File index](#file-index)

---

# Frontend

## 1. FE · IntegrationsPage component (shell, state, data fetch, grid)

`IntegrationsPage` (`frontend/components/IntegrationsPage.js:85`) is the entire section in one `'use client'` component. It receives **no domain data as props** — only `theme` and `onToggleTheme` (cosmetic, owned by the root shell at `frontend/app/page.js:730`). It fetches everything itself on mount and renders five logical sub-sections in one scrollable column: a sticky header with a theme toggle, a hero (the Run button + copy), a 4-cell stats strip, an optional live stage list, the data-flow walkthrough, and the 18-card integrations grid.

**State** (`frontend/components/IntegrationsPage.js:86–93`): `data` (the `/api/integrations` response), `running` (optimistic flag), `status` (latest `/api/brain/status` payload), `error` (start-time-only error from `runBrain`), `trace` (the walkthrough JSON), `traceLoading`. Two refs: `pollTimer` (holds the `setTimeout` handle for cleanup) and `seenRunning` (the completion latch — see §2).

**Mount effect** (`frontend/components/IntegrationsPage.js:102`) parallel-fetches `getIntegrations().then(setData)` and `getBrainTrace()` (sets `trace` only if `!t.error`), and wires cleanup to `clearTimeout(pollTimer.current)`.

**Data fetch.** `getIntegrations()` (`frontend/lib/chatApi.js:27`) hits `/api/integrations`, whose handler (`server.py:586`) reads the **live `atmos` DB** via `arcade_query` for per-integration counts and `total_raw`, plus `signals` (`signal_clean`), `kg_nodes`, `kg_edges`. Crucial separation: `data` comes from `atmos`; the live `status.counts` shown *during* a run come from `atmos_kg`.

**Stats strip** (`frontend/components/IntegrationsPage.js:137–143`): a derived 4-cell array — `Raw records` (`data.total_raw`, accent), `Signals (clean)` (`counts.signal_clean ?? data?.signals`), `Duplicates` (`counts.duplicates`), `Dedup index` (`counts.dedup_index`). The `??` chain means clean-signal count is live during a run and falls back to the integrations API otherwise; `Duplicates`/`Dedup index` show `…` (via `fmt()`) before any run. All values flow through `fmt()` (`frontend/components/IntegrationsPage.js:7`), which renders `null/undefined` as `…`.

**Integrations grid** (`frontend/components/IntegrationsPage.js:246–261`): a section header (`Sources · N integrations · raw payloads`, fallback `?? 18`) above an `auto-fill` grid. Each card: keyed by `i.slug`, a letter-avatar logo (first char uppercased — no image files), the slug name, `fmt(i.raw_count)`, and an always-green decorative "Synced" dot (no live connectivity check). `animationDelay` is `Math.min(idx, 12) * 22ms` — capped at index 12.

**Helper functions** (module-level, not exported): `fmt` (`:7`), `summarize` (`:15`, see §2), `itemStr` (`:40`, see §3), `Field` (`:51`, see §3), `StageCard` (`:71`, see §3). The walkthrough sub-components are deliberately co-located here because they are tightly coupled to `trace` state and `itemStr`.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `IntegrationsPage` | `frontend/components/IntegrationsPage.js:85` | Default export; owns all state/effects, renders header+hero+stats+stages+walkthrough+grid |
| `useEffect (mount)` | `frontend/components/IntegrationsPage.js:102` | Parallel-fetches integrations + trace; cleans up poll timer |
| `pollLoop` | `frontend/components/IntegrationsPage.js:108` | Self-rescheduling 1500 ms status poller (see §2) |
| `onRun` | `frontend/components/IntegrationsPage.js:123` | Run button handler — optimistic state + `runBrain()` + start poll |
| `rollTrace` | `frontend/components/IntegrationsPage.js:95` | "Another example" re-roll of a random trace |
| `summarize` | `frontend/components/IntegrationsPage.js:15` | Stage object → compact 2–3 metric string |
| `fmt` | `frontend/components/IntegrationsPage.js:7` | Null-safe number formatter (`…` for null) |
| `Field` | `frontend/components/IntegrationsPage.js:51` | Recursive value renderer (see §3) |
| `StageCard` | `frontend/components/IntegrationsPage.js:71` | One walkthrough card (see §3) |
| `seenRunning (ref)` | `frontend/components/IntegrationsPage.js:91` | Completion latch (see §2) |
| `integrations_overview` | `server.py:586` | Backend handler — live `atmos` counts |

**Open questions (carried from findings).** `/api/integrations` returns `kg_nodes`/`kg_edges` but the component never renders them — intended for a future KG stats sub-section? The grid has no click handler — was per-integration drill-down planned? The "Synced" dot is unconditional — is there a real sync-health signal? `rollTrace` always fetches random — was per-signal pinning intended (the API supports `?signal_id=`)?

---

## 2. FE · Run AI Brain control + live 15-stage status polling

The Run-AI-Brain UX is the single surface that triggers the whole write path and streams per-stage progress. It spans the React frontend, the thin `chatApi.js` adapter, and a process-level progress protocol (`brain/run_all.py` writing to the `brain_status` doc in `atmos_kg`).

**Run button.** `onRun` (`frontend/components/IntegrationsPage.js:123`): sets `running=true`, clears `status`/`error`, resets `seenRunning.current=false`, calls `runBrain()` (`frontend/lib/chatApi.js:35` — bare `POST /api/brain/run`, no body), and on `r.ok || r.status === 'already_running'` starts `pollLoop()`. The `already_running` status is treated as a **soft success** — the component latches onto the existing run's progress. The button (`:170`) is `disabled={running}` and gains `intg-run-btn--running` (opacity 0.62, `cursor:not-allowed`, spinner). Because `setRunning(true)` precedes `await runBrain()`, the button locks visually the instant it is clicked.

**Two-layer double-click guard.** *Frontend:* `disabled={running}` blocks a second click. *Backend:* `POST /api/brain/run` (`server.py:659`) reads the `brain_status` singleton; if `running=true` and not stale, returns `already_running` without spawning. The server writes an **optimistic** running marker *before* `subprocess.Popen` (`server.py:682–697`) so a second request arriving in the same window still sees `running=true`. The marker has shape `{running:True, current:"starting", stages:[], counts:{}}` and notably **no `pid`** (the PID is written only by the subprocess's first flush). The frontend's `disabled` is a UX convenience; the backend is the authoritative guard.

**Polling loop.** `pollLoop` (`frontend/components/IntegrationsPage.js:108`) is a recursive `setTimeout` (NOT a `setInterval`): each tick fetches `/api/brain/status`, and on non-null result calls `setStatus(s)`; if `s.running` sets `seenRunning.current=true`; the **exit condition** is `seenRunning.current && !s.running` (both must hold — the latch distinguishes "run not started yet" from "run completed"); otherwise `pollTimer.current = setTimeout(pollLoop, 1500)`. Because it's recursive, there's never overlapping polling, and a slow fetch simply delays the next tick. On a network error, `getBrainStatus()` returns `null` (`frontend/lib/chatApi.js:45`), the `if (s)` guard skips the state update, and the loop continues — no error is surfaced for poll failures.

**Stage grid renderer** (`frontend/components/IntegrationsPage.js:195–219`): renders only when `status?.stages?.length > 0`. Each stage is `intg-stage intg-stage--{status}` where status ∈ `pending|running|done|failed`; CSS implements the four visual states. Three slots per row: number/icon, `s.label` (the human stage description from `PIPELINE`), and `summarize(s)`. Stagger `animationDelay: ${i * 30}ms`. The result header shows a live funnel `raw → dedup index → clean (N dups)` from `status.counts`.

**`summarize()` helper** (`frontend/components/IntegrationsPage.js:15`) converts a stage object into the live run-log line: `'running…'`/`'queued'`/`'failed'` for non-done states; for done stages it picks the top 2–3 numeric values using a **preferred-fields priority list** (`survivors, new_signals, exact_dups, … leaf_topics, coverage_pct, errors`) that maps 1:1 to the stats each stage emits, then fills remaining slots from any other numeric fields, capped at 3, joined with `·`, underscores → spaces.

**Status object shape** (written by `brain/run_all.py` `_flush` after every stage): `{running, pid, started_at, finished_at, current, error, stages:[{id,label,status,stats,started_at,finished_at}], counts:{raw,dedup_index,signal_clean,duplicates,triples,entities,kg_nodes,kg_edges,topics}}`. `run_all.py:_counts()` queries all 9 count fields from `atmos_kg` after every stage.

**Post-run refresh.** On loop exit, `getIntegrations()` (`:115`) and `getBrainTrace()` (`:116`) are both re-fetched — the only automatic in-session refresh.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `onRun` | `frontend/components/IntegrationsPage.js:123` | Run handler; treats `already_running` as soft success |
| `pollLoop` | `frontend/components/IntegrationsPage.js:108` | Recursive 1500 ms poller; exits on `seenRunning && !running` |
| `summarize` | `frontend/components/IntegrationsPage.js:15` | Stage → 2–3 metric string via preferred-fields list |
| `seenRunning` | `frontend/components/IntegrationsPage.js:91` | Completion latch ref |
| `brain_run` | `server.py:659` | Spawns subprocess; optimistic marker; PID-based guard |
| `brain_status` | `server.py:719` | Reads `brain_status` from `atmos_kg`, returns verbatim |
| `_brain_marker_stale` | `server.py:638` | Crashed-run detection (PID or 120 s grace) |
| `_flush` | `brain/run_all.py:104` | UPSERTs full state into `brain_status` after each stage |
| `_counts` | `brain/run_all.py:72` | Live 9-count snapshot from `atmos_kg` |
| `runBrain` | `frontend/lib/chatApi.js:35` | `POST /api/brain/run` |
| `getBrainStatus` | `frontend/lib/chatApi.js:45` | `GET /api/brain/status`, null on failure |

**Stats-key mismatches (flagged by the finding).** Two `summarize()` preferred-fields entries appear to be effectively dead: (a) `S`/`H`/`T` — the routing stage returns `by_route` as a *nested* sub-dict, not flattened to top level, so `typeof st['S'] === 'number'` never matches; the routing summary falls back to `routed`. (b) `nodes`/`edges`/`facts` — stage 3 actually emits `kg_nodes_total`/`kg_edges_total`/`kg_facts_total`, so the preferred pass never fires for KG-write; those metrics surface only via the lower-priority fallback numeric sweep. Both are cosmetic (correct numbers still render, just not always the intended headline).

**Open questions.** No mount-time resume: navigating away mid-run and back shows `running=false` and does not auto-resume polling — should `onMount` check `brain_status` and resume? Poll cadence is hardcoded 1500 ms (~100–200 round-trips per run) — is SSE/websocket push planned?

---

## 3. FE · Data-flow walkthrough renderer (per-signal journey)

The walkthrough is the pedagogical centrepiece: after a run (or on first load) it picks one real signal from `atmos_kg` and shows exactly how that record travelled the write path — what entered, what exited, why. It is entirely read-only; the backend reconstructs from persisted tables (see §9).

**Fetch lifecycle.** `getBrainTrace(signalId?)` (`frontend/lib/chatApi.js:54`) — plain `GET /api/brain/trace` (random) or `?signal_id=X` (pinned, currently unused from UI), returns JSON or `null`. Three fetch moments: mount (`frontend/components/IntegrationsPage.js:104`), run-finish inside `pollLoop` (`:116`), and the "Another example" button (`rollTrace`, `:95`, sets `traceLoading` while pending). The `.wt` block is suppressed until `trace?.stages?.length > 0` (`:221`).

**Trace object shape.** `{signal_id, integration, stream, route, label, stages:[{key, title, input, output, note}]}`. Stages number **9 for S/T routes** (4 universal + 1 extraction + verify/resolve/kgwrite/topic); for **route H, stage 5 expands to THREE cards** (split + 5a H-header + 5b H-body), giving **11 cards**. The "15 stages" in the hero copy refers to the pipeline's internal `run_all` count, not the walkthrough card count (see gotchas).

**Identity strip** (`:233–236`): three spans — `wt-id-int` (integration pill), `wt-id-route` (mono route badge), `wt-id-label` (truncated signal label).

**`StageCard`** (`frontend/components/IntegrationsPage.js:71`): title + `<Field label="in">` + `<Field label="out">` + optional note + a `feeds the next stage ↓` connector (suppressed when `last`, computed as `i === trace.stages.length - 1`).

**`Field` — universal recursive renderer** (`frontend/components/IntegrationsPage.js:51`). Decision tree: `null`/`""` → `—`; non-empty array → `wt-chips` of `wt-chip` spans (each via `itemStr`); empty array → `none`; **deep object** (any value is itself a non-array object) → `<pre className="wt-json">` with `JSON.stringify(…, 2)`; shallow object → `wt-subfields` of recursive `<Field>`; scalar → `wt-val`. The depth check (`:61`) is what auto-routes the raw API payload (stage 1's `output: {payload: {…}}`) into the scrollable JSON block — there is **no explicit raw-JSON toggle button**; the 220 px max-height is the only collapse mechanism. `Field` is recursive but has no depth limit; in practice the JSON branch fires at the first deep level, preventing runaway recursion.

**`itemStr` — chip stringifier** (`frontend/components/IntegrationsPage.js:40`). Branch order matters: `null` → `""`; primitive → `String(x)`; `x.s && x.p` (triple) → `"subject —predicate→ object"`; `x.triple` (NLI sample) → `"triple · status · nli score"`; `x.p !== undefined && x.v !== undefined` (fact) → `"predicate: value"`; fallback → `JSON.stringify`. Because the triple branch (`x.s && x.p`) precedes the fact branch (`x.p && x.v`), a `{s,p,o}` triple is never mis-caught as a fact.

**Per-lane / per-stage detail** is driven entirely by the backend's stage `output` shapes (see §9): route-S `extract_s` shows field→triple maps; route-T `extract_t` shows GLiNER2 NER + schema-guided RE; route-H shows the Splitter + 5a/5b. Stage 6 (`verify`) renders `samples` (first 8) as NLI chips; stage 7 (`resolve`) shows resolved entity labels; stage 8 (`kgwrite`) shows mixed scalars/arrays (signal node, MENTIONS count, REL edges, SHARED_ENTITY count, facts); stage 9 (`topic`) is a plain string with optional umbrella.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `itemStr` | `frontend/components/IntegrationsPage.js:40` | Item → compact chip string; branch order: triple before fact |
| `Field` | `frontend/components/IntegrationsPage.js:51` | Universal recursive value renderer |
| `StageCard` | `frontend/components/IntegrationsPage.js:71` | One stage card + feeds-next connector |
| `rollTrace` | `frontend/components/IntegrationsPage.js:95` | "Another example" handler (always random) |
| `getBrainTrace` | `frontend/lib/chatApi.js:54` | Plain GET (not SSE); optional `signal_id` |

**Gotchas (carried).** Card count is variable (9 or 11) — the JSX `map` has no hardcoded count assumption, so the `last` connector logic is always correct. No way from the UI to pin a specific signal. `embed_text` shows in stage 3 only when it differs from `normalized_text` — so for narrative T/H signals (where they're identical) it's null and only structured (S) signals show the enriched templated sentence. The "Another example" button has no client-side dedup — the same signal can repeat across rolls if the rich pool is small.

---

## 4. FE · IntegrationsPage.css — visual system, layout, theming, animations

`frontend/components/IntegrationsPage.css` (278 lines) is **fully token-driven**: it never defines its own custom properties — it consumes 43 distinct `var()` references from the design-system cascade (`frontend/app/design-system.css` → imported by `frontend/app/globals.css`). It styles four zones: a fixed header, a scrollable hero+stats+progress column, an auto-fill integration grid, and the `wt-*` walkthrough panel. There are **zero responsive breakpoints** — responsiveness is intrinsic.

**Cascade chain.** `globals.css` `@import`s `design-system.css`, which defines all `:root` tokens and `[data-theme="dark"]` overrides plus `@keyframes fadeIn/fadeUp/spin`. `IntegrationsPage.css` reads only — so dark/light theming is automatic: `--canvas` flips `#ffffff`↔`#161617`, `--accent` `#0066cc`↔`#2997ff`, etc. The theme state machine lives in `frontend/app/page.js:102–110` (reads `localStorage('theme')`, default `'dark'`, writes `data-theme` on `<html>`); the toggle button uses `topbar-btn` from `App.css` (not a class in this file).

**Layout.** `.intg-page` (`:1`): root flex column, `height:100vh`, `overflow:hidden`, `fadeIn` entrance, `min-width:0` to prevent flexbox blowout. `.intg-header` (`:13`): sticky chrome, hairline border-bottom. `.intg-scroll` (`:24`): the scrollable area. `.intg-content` (`:25`): `max-width:880px`, centered, 32 px section gaps.

**Hero / run button.** `.intg-run-btn` (`:56–76`): 38 px, accent background, own triple transition (transform+background+box-shadow), hover lift, `--ring` focus. `.intg-run-btn--running` (opacity 0.62, `cursor:not-allowed`) is a *separate* visual lock from the HTML `disabled` — both must be applied together. `.intg-spinner` (`:79`): border-trick 15 px circle, `spin 0.7s linear infinite`. `.intg-spinner--sm` (`:160`): 13 px accent-colored variant inside stage numbers.

**Stats / stages.** `.intg-stats` (`:91`): 4-column grid, hairline-between-cells via first-child exclusion, `overflow:hidden` to clip rounded corners. `.intg-stage--{state}` (`:149–158`): `pending` (opacity 0.5), `running` (accent-weak fill), `done` (green success circle + check), `failed` (danger ring). Per-row stagger `animationDelay: ${i * 30}ms` is injected by JS (`:205`), not CSS `:nth-child` — the CSS alone does not reproduce the stagger.

**Grid.** `.intg-grid` (`:177`): `repeat(auto-fill, minmax(184px, 1fr))` — 4 columns at 880 px, reflowing to 1 on mobile with no media query. Card stagger `Math.min(idx, 12) * 22ms` (JS, `:252`).

**Walkthrough.** All `wt-*` classes (`:207–278`): `.wt` (slowest `fadeUp` at `--dur-4`=0.5 s, last to settle), `.wt-chip` (mono pill, sunken bg), `.wt-json` (scrollable `<pre>`, max-height 220 px, `overflow-x:auto`), `.wt-note` (dashed top-border), `.wt-feed` (uppercase connector). `.wt-subfields .wt-flabel` widens the label column from 38 px → 104 px for nested key-value pairs.

**Reduced-motion safety.** `globals.css:119–130` caps all animation to 0.01 ms under `prefers-reduced-motion`, but `:126–129` **explicitly exempts** `.intg-spinner` and `.intg-spinner--sm` (functional loading indicators) — if those class names ever change, the spinner freezes invisibly.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `.intg-page` | `frontend/components/IntegrationsPage.css:1` | Root flex column, full-height, fadeIn |
| `.intg-run-btn` | `frontend/components/IntegrationsPage.css:28-76` | Run CTA with 3-state visual |
| `.intg-spinner` / `--sm` | `frontend/components/IntegrationsPage.css:79-87, 160-163` | Border spinner (button + stage variants) |
| `.intg-stage--{state}` | `frontend/components/IntegrationsPage.css:149-158` | Live pipeline row states |
| `.intg-grid` | `frontend/components/IntegrationsPage.css:177` | auto-fill grid, implicit responsiveness |
| `.wt` | `frontend/components/IntegrationsPage.css:208` | Walkthrough container (dur-4 fadeUp) |
| `.wt-json` | `frontend/components/IntegrationsPage.css:268-273` | Scrollable code block (max-height 220 px) |
| design-system `:root` | `frontend/app/design-system.css:14-119` | All 43 tokens + dark overrides |
| `@keyframes` + reduced-motion | `frontend/app/globals.css:138-143, 126-129` | Animation defs + spinner exemption |

**Gotchas / open questions.** No `@media` queries — the hero flex row has no wrap rule, so below ~360 px the button and title squeeze rather than stack. `.wt-json` has `overflow-x:auto` but no `overflow-y` — very long payloads overflow vertically (intentional growth, or missing `overflow-y`?). The `.ic` base (18 px, from `design-system.css:1490`) is overridden per-usage (16 px in run btn, 11 px in stage num, 13 px in reroll). Is the app desktop-only?

---

## 5. FE · API client (chatApi.js) + page.js/MasterPanel wiring

`frontend/lib/chatApi.js` is the project's single shared HTTP client (covers both chat and brain endpoints). `frontend/app/page.js` is the root `'use client'` shell holding `theme` and `activeSection` state. `frontend/components/MasterPanel.js` is the fixed left nav raising `onSectionChange`. Together these are the entire routing + API surface that puts the section on screen.

**chatApi.js.** `API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000'` (`frontend/lib/chatApi.js:3`) — the only place the backend host is declared. Error philosophy: every function wraps `fetch` in try/catch and returns a typed sentinel (`null`, `[]`, or `{ok:false, message}`) — no exceptions surface. The four integrations functions: `getIntegrations()` (`:27`, returns JSON or `null`), `runBrain()` (`:35`, returns `{ok, status, message}` or `{ok:false, message}`; its error message includes the `API_BASE` it tried — `:41`), `getBrainStatus()` (`:45`, JSON or `null`), `getBrainTrace(signalId)` (`:54`, JSON or `null`; omits the query string when `signalId` is falsy). Chat-only exports (`listThreads`, `getThreadMessages`, `deleteThread`, `getTokenBudget`) are imported by `page.js:17` for the Chat section, not Integrations.

**page.js routing.** `theme` state (`:102`, hydrated from `localStorage`, syncs `data-theme` on `<html>`); `activeSection` state (`:113`, four legal values: `chat`/`integrations`/`graph`/`review`). The integrations branch is a **full early-return** (`frontend/app/page.js:730`): it renders `<MasterPanel … reviewCount={3} />` + `<IntegrationsPage theme onToggleTheme />` with **no Sidebar, ChatInput, message list, or Investigation timeline mounted**. Chat state hooks stay alive on `App` (preserved across section switches) but the DOM is clean. `reviewCount` is hardcoded at 3 (the Review section is a "Coming soon" stub).

**MasterPanel.** `SECTIONS` array (`frontend/components/MasterPanel.js:7`) defines the four tabs (chat/integrations/review/graph) with SVG sprite icon IDs. Nav click (`:53`) directly calls `onSectionChange(section.id)` → `setActiveSection` — no routing library, pure React state. Collapsed state (`:16`) is `localStorage`-only and does NOT affect `activeSection`. Review badge (`:61`) shows `reviewCount` only when `> 0`.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `getIntegrations` | `frontend/lib/chatApi.js:27` | `GET /api/integrations` |
| `runBrain` | `frontend/lib/chatApi.js:35` | `POST /api/brain/run` |
| `getBrainStatus` | `frontend/lib/chatApi.js:45` | `GET /api/brain/status`, null on fail |
| `getBrainTrace` | `frontend/lib/chatApi.js:54` | `GET /api/brain/trace[?signal_id=x]` |
| `App (default export)` | `frontend/app/page.js:100` | Root shell; theme + activeSection |
| `integrations branch` | `frontend/app/page.js:730` | Early-return; MasterPanel + IntegrationsPage |
| `MasterPanel` | `frontend/components/MasterPanel.js:14` | Left nav; `onSectionChange`; localStorage collapse |
| `SECTIONS` | `frontend/components/MasterPanel.js:7` | The 4 tab definitions |

**Gotchas.** `getIntegrations` reads `kg_nodes`/`kg_edges` from `atmos` (likely 0 — the KG lives in `atmos_kg`); only `total_raw` and `signals` are reliable. `getBrainTrace`/`getBrainStatus` correctly target `atmos_kg`. **No `AbortController`** anywhere — `pollLoop` is cancelled via `clearTimeout` on unmount, but in-flight fetches resolve against an unmounted component (harmless no-op in React 18). The double-click guard spans client+server; a POST-response network blip could theoretically desync them, but the server PID check is authoritative.

---

# Backend / Pipeline

## 6. BE · /api/integrations endpoint (overview + counts)

`GET /api/integrations` (`server.py:586`) is the section's primary data-load. It answers two questions: global counts, and which integrations have data + their raw-record counts. The frontend calls it on mount and after every run.

**Which DB.** This is the most important nuance. `_count` (`server.py:578`) calls **`arcade_query`** (→ `atmos`, set by `ARCADEDB_DATABASE=atmos` in `.env`), *not* `arcade_kg` (→ `atmos_kg`). All five queries in the endpoint target the **live `atmos` DB**. Since the brain pipeline writes its KG to `atmos_kg`, the `kg_nodes`/`kg_edges` counts here read from the wrong DB and are effectively 0 (silently — `_count` swallows table-not-found errors and returns 0).

**The queries.** (1) per-integration GROUP BY `SELECT integration, count(*) as c FROM integration_raw GROUP BY integration ORDER BY c DESC` (`server.py:590`; null integrations filtered in Python); (2) `total_raw` = `count(*) FROM integration_raw`; (3) `signals` = `count(*) FROM signal_clean`; (4)+(5) `kg_nodes`/`kg_edges` counts. ArcadeDB has no `count(DISTINCT)`, so all are plain `count(*)`.

**Response shape.** `{total_raw, signals, kg_nodes, kg_edges, integrations:[{slug, raw_count}…]}` — sorted by `raw_count DESC`. No per-stream breakdown (only integration-level totals).

**Error handling.** The GROUP BY is wrapped in try/except (→ `[]`); each `_count` independently catches and returns 0. The endpoint always returns HTTP 200 with zeroed fields on failure.

**What drives the UI.** `total_raw` → "Raw records" chip + hero copy; `signals` → "Signals (clean)" fallback (live `status.counts.signal_clean` takes `??` priority); `kg_nodes`/`kg_edges` → **not rendered anywhere** (dead weight in current UI); `integrations[]` → the grid.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `_count` | `server.py:578` | Runs SQL via `arcade_query` (atmos), extracts `c`, 0 on error |
| `integrations_overview` | `server.py:586` | The handler — GROUP BY + four counts |
| `arcade_query` | `server.py:71` | POST to `/api/v1/query/{ARCADE_DB}` = `atmos` |
| `arcade_kg` | `server.py:80` | POST to `/api/v1/query/{ARCADE_KG_DB}` = `atmos_kg` |

**Gotchas / open questions.** Wrong DB for KG counts (flagged repeatedly). `kg_nodes`/`kg_edges` are returned but unused. The `?? 18` grid fallback is a placeholder before fetch. No per-stream breakdown (e.g. stripe/charges vs stripe/subscriptions). Should this endpoint use `arcade_kg` for KG counts? Is `atmos` guaranteed to hold `integration_raw`/`signal_clean` in production, or only `atmos_kg`?

---

## 7. BE · /api/brain/run endpoint (subprocess spawn + safety hardening)

`POST /api/brain/run` (`server.py:659`) is the sole trigger for the destructive 15-stage write path. It is fire-and-forget (returns immediately; progress via `/api/brain/status`) and is wrapped in **four independent safety layers** plus an empty-data guard.

**Helper — `_read_brain_status()`** (`server.py:603`): reads `SELECT state, updated_at FROM brain_status WHERE id='current'` via `arcade_kg()` (NOT `arcade_query` — the pipeline writes progress to `atmos_kg`). Parses `state` JSON, injects `_updated_at`. Returns `None` on empty/error.

**Safety Layer 1 — stale-run detection.** `_pid_alive(pid)` (`server.py:621`) uses `os.kill(pid, 0)`: `ProcessLookupError` (ESRCH) → `False` (crashed); `PermissionError` (EPERM) → `True` (alive, foreign); other `OSError` → `False`. `_brain_marker_stale(status, grace_seconds=120)` (`server.py:638`): if PID present, stale iff not alive; if no PID (the optimistic window before the subprocess flushes), stale only if `_updated_at` is older than 120 s; if `_updated_at` missing/unparseable, conservatively `False`.

**Safety Layer 2 — double-click guard (optimistic marker).** The guard check (`server.py:667–673`): if `running=true` and not stale, return `{"ok":False, "status":"already_running"}`. The optimistic write (`server.py:682–697`) runs *before* spawn: idempotent DDL (`CREATE DOCUMENT TYPE brain_status IF NOT EXISTS`, `CREATE PROPERTY brain_status.id IF NOT EXISTS STRING`, `CREATE INDEX IF NOT EXISTS ON brain_status (id) UNIQUE` — the UNIQUE index is required for the UPSERT to find the singleton), then `UPDATE … UPSERT WHERE id='current'` with `{running:True, current:"starting", stages:[], counts:{}}`. All DDL/DML wrapped in try/except and silently swallowed — a marker-write failure is non-fatal (worst case: guard ineffective for that run; spawn still happens).

**Safety Layer 3 — database isolation lock (most critical).** `env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}` (`server.py:703`), where `ARCADE_KG_DB = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")` (`server.py:51`). Inside the subprocess, `brain/config.py:18` resolves `ARCADE_DB = os.environ.get("BRAIN_DB", "atmos_kg")`. A **dedicated `BRAIN_DB` var** is used (not `ARCADEDB_DATABASE`) specifically because `.env` sets `ARCADEDB_DATABASE=atmos` and `load_dotenv` inside the subprocess would otherwise override the target back to the live chat DB. All pipeline writes therefore land in `atmos_kg`, never `atmos`.

**Safety Layer 4 — spawn-failure rollback** (`server.py:705–714`): if `Popen` raises, the marker is immediately overwritten to `{running:False, current:"spawn_failed"}` so future runs aren't permanently blocked; returns `spawn_failed`.

**Guard 5 — empty-data** (`server.py:675–681`): counts `integration_raw` in **`atmos_kg`** (via `arcade_kg`); if 0, returns `no_data`. The count is echoed in the success response as `raw_count`.

**Spawn details** (`server.py:700–704`): `[BRAIN_PYTHON, "-u", "-m", "brain.run_all"]`. `BRAIN_PYTHON` (`server.py:57`) defaults to the macOS system python3 (has torch/GLiNER2/EmbeddingGemma; the server's `.venv` does NOT). `-u` for unbuffered logs; `-m brain.run_all` for relative imports; `cwd=PROJECT_ROOT`; stdout/stderr → `/tmp/atmos_brain_run.log` (append mode, no rotation); `start_new_session=True` to detach (survives server death; manual kill needed if it hangs). The `Popen` object is discarded — lifecycle is tracked via `brain_status`, not the handle.

**Subprocess PID registration.** `run_all()` (`brain/run_all.py:111`) writes `pid=os.getpid()` on its first `_flush` (`brain/run_all.py:113–119`), closing the gap in the no-PID staleness window: once flushed, `_brain_marker_stale` switches from the 120 s timestamp heuristic to the reliable PID liveness check.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `brain_run` | `server.py:659` | Orchestrates all guards, writes optimistic marker, spawns |
| `_read_brain_status` | `server.py:603` | Reads `brain_status` from atmos_kg (arcade_kg) |
| `_pid_alive` | `server.py:621` | `os.kill(pid,0)` liveness probe |
| `_brain_marker_stale` | `server.py:638` | PID or 120 s grace staleness decision |
| `run_all` | `brain/run_all.py:111` | Subprocess entry; writes PID; iterates PIPELINE |
| `ARCADE_DB` | `brain/config.py:18` | `BRAIN_DB` resolution — the isolation mechanism |

**Gotchas / open questions.** The 120 s no-PID grace is hardcoded — a very slow cold-start (loading GLiNER2 from scratch) could miss the PID flush within 120 s, letting a second click incorrectly clear a "stale" run and spawn a duplicate. If `BRAIN_PYTHON` points at the *wrong* python (e.g. `.venv` without torch), `Popen` succeeds and the rollback never fires — but the subprocess fails on import and self-clears via the pipeline's own error path. No max-runtime guard: a hung pipeline holds `running=true` + live PID forever (manual recovery only). The server does not watch the subprocess exit code — failure is detected only via `brain_status.running=False` + `error` on the next poll.

---

## 8. BE · /api/brain/status endpoint (polling, brain_status doc)

`GET /api/brain/status` (`server.py:719`) is the polling heartbeat. It is intentionally thin: one DB read and a passthrough return. The complexity lives in the writer (`run_all.py`) and the staleness helpers (shared with `/api/brain/run`).

**The endpoint** (`server.py:719–725`): calls `_read_brain_status()`; if `None`, returns a never-run placeholder `{running:False, started:False, stages:[], counts:{}, message:"No brain run yet…"}`; otherwise returns the raw state dict. **Critically, it does NOT call `_brain_marker_stale()`** — the stale downgrade is used only in the POST path to decide whether to clear a blocking marker. The GET endpoint never mutates state and never downgrades `running=true` to `false`. Consequence: a crashed subprocess (after the optimistic pre-PID write) leaves `running=true` in the status response *indefinitely* until a new POST clears it via the stale check. The frontend just stops polling when the component unmounts.

**The `brain_status` singleton.** ArcadeDB `DOCUMENT TYPE brain_status`, UNIQUE index on `id`, singleton `id='current'`, schema `{id, state (JSON string), updated_at}`. The `state` field is a JSON *string* (not a nested document — ArcadeDB UPSERT with nested objects was unreliable), so writer does `json.dumps`, reader does `json.loads`. The DB-level `updated_at` column is promoted into the parsed dict as `_updated_at` for the staleness helpers.

**Writer contract** (`brain/run_all.py`). Phase 1: the server's pre-spawn optimistic marker (no `pid`). Phase 2: `run_all`'s first `_flush` (`:113–119`) adds `pid`, `started_at`, all 16 stages as `pending`, and the 9-count snapshot. Per-stage: `status="running"` + flush before; `status="done"` + `finished_at` + `stats` + fresh `_counts()` after. Failure (`:136–143`): failed stage marked, `error="ExcType: message"`, `running=False`, flush, then re-raise. Success: `current=None`, `running=False`, final counts.

**`_flush`** (`brain/run_all.py:104`): `UPDATE brain_status SET id='current', state=:s, updated_at=:t UPSERT WHERE id='current'`. **`_counts`** (`brain/run_all.py:72`): nine counters (raw, dedup_index, signal_clean, duplicates, triples, entities, kg_nodes, kg_edges, topics), each try/except → `None` on error (so a missing table never aborts the flush; the frontend must handle null values — only `signal_clean` has a `?? data?.signals` fallback).

**Frontend.** `getBrainStatus()` returns `null` on error. `pollLoop` (1500 ms recursive `setTimeout`, not `setInterval`) tracks `seenRunning.current` (a ref) and exits on `running→not-running`, then re-fetches integrations + trace.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `brain_status` | `server.py:719` | The GET endpoint — raw passthrough |
| `_read_brain_status` | `server.py:603` | Parse `state`, inject `_updated_at` |
| `_pid_alive` / `_brain_marker_stale` | `server.py:621 / 638` | Staleness (POST-path only) |
| `_flush` / `_counts` / `_ensure_type` | `brain/run_all.py:104 / 72 / 91` | Writer + count snapshot + idempotent DDL |

**Gotchas / open questions.** The GET never self-heals a stale marker. The `seenRunning` ref resets on remount — a completed run viewed after a section-switch-and-back will NOT re-trigger the completion re-fetch (its state is in a ref, not React state). `brain/arcade.py` uses a pooled keep-alive client; `server.py`'s `arcade_kg()` is per-call `httpx.post` (no pool) — but because `state` is one atomic UPSERT of the whole JSON string, the reader always sees a consistent old-or-new snapshot. Should `_read_brain_status` add a max-age self-heal? Should the 120 s grace be a config constant? No backoff in `pollLoop` — it hammers every 1500 ms if the server is down until unmount.

---

## 9. BE · /api/brain/trace endpoint (journey reconstruction)

`brain_trace` (`server.py:1144`) is a **read-only, synchronous** FastAPI GET that reconstructs one signal's complete write-path journey purely from persisted `atmos_kg` tables — nothing is re-run, no ML model is loaded.

**DB target.** Every query goes through the inner `kq` wrapper (`server.py:1153`): `try: return arcade_kg(sql, p) except: return []`. `arcade_kg` (`server.py:80`) POSTs to `/api/v1/query/atmos_kg`. The exception-swallowing is intentional resilience — a failing query yields `[]` (empty stage output) rather than a 500.

**Signal selection** (`server.py:1159–1180`). With no `signal_id`: build a `trip` set (signals with ≥1 `candidate_triples` row, cap 20,000), a `topical` set (signals with a `HAS_TOPIC` edge via `outV().node_id`, cap 20,000), and a `by_route` map from `signal_clean` (cap 5,000). For each route in `(H→5, T→3, S→2)`, "rich" candidates = in both `trip` AND `topical`, with fallback tiers (trip-only → any-in-route). Up to 400 candidates per pool are **replicated by weight** (`pool_rt[:400] * weight`) and concatenated into `bag`; `random.choice(bag)` picks the winner. Final fallback: any signal; if none, `{"error":"no signals available", "stages":[]}`.

**Bulk fetch** (`server.py:1182–1231`): ~8 queries — `signal_clean` (full record), `integration_raw` (original payload, JSON-parsed via `json.loads`), `integration_raw` COUNT of `duplicate_of_raw_id=raw_id` (the dup count, via `_kg_count` `server.py:741`), `kg_nodes` (signal node), `candidate_triples` (≤80 triples), `kg_edges` (≤120 outbound), `kg_node_facts` (≤60), the `HAS_TOPIC` edge, and the `SUBTOPIC_OF` umbrella edge (a *second* query fired only after `topic0["tid"]` exists — avoids a null umbrella for leaf topics).

**Local partitioning** (`server.py:1227–1248`): `verified` (status ∈ verified/resolved/written), `rejected`, `ent_edges` (MENTIONS), `rel_edges` (`REL_*`), `shared` (SHARED_ENTITY); `by_lane` dict `{S, H-header, H-body, T}` using the stored `lane` field. Helpers: `_trip` (`:1239`, one triple → `{s,p,o,type,evidence,status}`), `_mentions` (`:1243`, sorted unique `"text (type)"` from `predicate=="mentions"`), `_relations` (`:1247`, ≤12 non-mention triples).

**Stage assembly.** Stages 1–4 always present; stage 5 route-dependent (S → `extract_s`; T → `extract_t`; H → split + `extract_h_header` + `extract_h_body`); stages 6–9 always appended. So **9 cards for S/T, 11 for H**. Highlights: stage 3 (`embed`) shows `embed_text` only when it differs from `normalized_text` (`server.py:1270`) — i.e. only enriched structured records. Stage 6 (`verify`) returns `{verified, rejected, samples:[…first 8…]}` with real stored `nli_label`/`nli_score`. Stage 7 (`resolve`) lists ≤20 `inV().label` entity names from MENTIONS edges. Stage 8 (`kgwrite`) is a mixed object. Stage 9 (`topic`) reconstructs a `how` description from the stored `method` (cluster/entity/geometry) + cosine score, framing untopiced signals as correct behavior. The top-level `label` uses `node0.get("label")` from `kg_nodes`, falling back to `normalized_text[:80]` (`server.py:1351`).

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `brain_trace` | `server.py:1144` | The read-only reconstruction handler |
| `kq (inner wrapper)` | `server.py:1153` | Exception-swallowing arcade_kg wrapper |
| `_kg_count` | `server.py:741` | `count(*)` via arcade_kg → int |
| `by_lane partitioning` | `server.py:1235` | `{S, H-header, H-body, T}` from stored `lane` |
| `_mentions` / `_relations` / `_trip` | `server.py:1243 / 1247 / 1239` | Triple normalizers for the stage cards |

**Gotchas / open questions.** ArcadeDB edge access uses `outV().node_id` / `inV().label` throughout (`server.py:1166, 1214, 1218, 1223`) — `out.x`/`in.x` would silently return null. The `dup_count` uses `_kg_count` (no exception swallow, 30 s timeout) — a DB error there propagates as an unhandled exception and crashes the request, unlike the `kq`-wrapped stage queries (should it use `kq`?). Weighted replication can repeat the same signal on consecutive rolls if the rich pool is small. `by_lane.setdefault` silently ignores mis-labeled lanes (e.g. `H-Header` vs `H-header`). The 5,000/20,000 caps mean recent signals fall outside the selection window at scale. No caching — each roll fires 9+ synchronous queries. **Stage-count gap (flagged):** the spec says "15 stages" but only 9–11 cards are reconstructed — are stages 1–4 each multiple sub-stages in the numbering, or are reset/drift/sub-dedup stages simply not reconstructed?

---

## 10. Pipeline · run_all.py orchestrator (15-stage sequence, status, reset)

`brain/run_all.py` is the single entry-point for the entire write path. It executes the ordered stages, writes per-stage progress + live KG counts to `brain_status` after every stage, and is the only module that must be started by `server.py`.

**Target DB (the safety seal).** `brain/config.py:18` `ARCADE_DB = os.environ.get("BRAIN_DB", "atmos_kg")` — deliberately a *different* env var from `ARCADEDB_DATABASE` (which `.env` sets to `atmos`). `server.py:703` re-enforces with `env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}`. A locked two-key system: chat server = `atmos`, write path = `atmos_kg`; they cannot cross-contaminate.

**System python3.** `BRAIN_PYTHON` (`server.py:57`) → the macOS system install carrying torch/sentence-transformers/GLiNER2/DeBERTa-NLI/EmbeddingGemma. The server's `.venv` lacks these. Spawned detached, logs to `/tmp/atmos_brain_run.log`.

**The PIPELINE tuple** (`brain/run_all.py:52`) — **16 entries** = 1 reset + 15 pipeline stages, each `(id, label, callable)`, in exact order:

| # | ID | What it does (clears → produces) |
|---|---|---|
| 1 | `reset` | `_reset()` — wipes derived tables, strips `integration_raw` markers, runs `schema.ensure_schema()` |
| 2 | `0_drift` | §0 schema-drift + data-quality watchdog → `pipeline_alerts` |
| 3 | `1.1_exact` | XXH3_128 exact dedup → `signal_dedup_index`, `integration_raw.pipeline_status` |
| 4 | `1.2_tight` | MinHash-LSH tight θ=0.90 → `b2_done`/`duplicate` |
| 5 | `1.3_loose` | MinHash-LSH loose θ=0.70 → `b3_done`/`duplicate` |
| 6 | `1.4_semantic` | EmbeddingGemma θ=0.85 HNSW → `signal_clean` survivors |
| 7 | `2_embed` | EmbeddingGemma 768-d → `signal_clean.embedding` + `embed_text` |
| 8 | `routing` | 4-layer S/H/T → `signal_clean.route` + `signal_dedup_index.route` cache |
| 9 | `2.S_lane_s` | structured fields → triples → `candidate_triples` (S/H-header) |
| 10 | `2.T_lane_t` | GLiNER2 NER + schema RE → `candidate_triples` (T/H-body, +evidence_span) |
| 11 | `2.V_verify` | NLI grounding gate → `verified/rejected/needs_review` + `review_queue` |
| 12 | `2.ER_resolve` | matchmaker → `kg_nodes` (entities) + `entity_resolution_map` + backfilled node_ids |
| 13 | `2.ERb_embed_nodes` | `embed_nodes.run(do_reset=False)` — backfill entity embeddings |
| 14 | `3_kg_write` | signal nodes + MENTIONS/REL/SHARED_ENTITY edges + facts |
| 15 | `3b_deferred` | TEMPORAL_NEAR/REFERENCES/SIMILAR_TO weak edges (flag-gated, default no-op) |
| 16 | `4_topics` | HDBSCAN discover → grounded populate → HAS_TOPIC/SUBTOPIC_OF/ENTITY_TOPIC |

**`_reset()`** (`brain/run_all.py:31`): preserves `integration_raw` payloads + connection/config tables + `brain_status` itself. Wipes: `schema.ensure_schema()` first, then `DELETE FROM signal_dedup_index`, `DELETE FROM signal_clean`, `DELETE FROM pipeline_alerts` (try/except), and `UPDATE integration_raw REMOVE pipeline_status, dedup_stage, duplicate_of_raw_id, supersedes_raw_id`. The §2–§4 stages additionally call their own `reset()` via `do_reset=True` (a per-stage belt-and-suspenders). Stage 13 uses `do_reset=False` because ER just minted fresh nodes with no embeddings (re-resetting would re-embed already-embedded ER nodes via a slightly different path → cosine drift).

**`_ensure_type` / `_flush`** (`brain/run_all.py:91 / 104`): `_ensure_type` creates the `brain_status` type + UNIQUE index on `id` (required for the UPSERT). `_flush` UPSERTs the full JSON-serialized state. **`run_all()` loop** (`:111–152`): initial `{running:True, pid:os.getpid(), stages:[…pending…]}`; per stage, set `running`, flush, call `fn()`, set `done`, store `stats`, re-fetch `_counts()`, flush, print to log. On exception: set `error`, mark `failed`, `running=False`, flush, **re-raise** (no retry; subprocess exits non-zero with full traceback in the log). On success: `current=None`, `running=False`, final counts.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `PIPELINE` | `brain/run_all.py:52` | The ordered 16-entry sequence |
| `run_all` | `brain/run_all.py:111` | Main loop; flushes after each stage; re-raises on failure |
| `_reset` | `brain/run_all.py:31` | Global wipe preserving raw payloads + connections |
| `_flush` / `_counts` / `_ensure_type` | `brain/run_all.py:104 / 72 / 91` | Status writer + count snapshot + DDL |
| `ARCADE_DB` | `brain/config.py:18` | `BRAIN_DB` resolution |
| `ensure_schema` | `brain/schema.py:78` | Idempotent type/index bootstrap |
| `stage3b_edges.run` | `brain/stage3b_edges.py:227` | No-op unless `WRITE_DEFERRED_EDGES=True` |

**Gotchas / open questions.** **Stage-count convention:** PIPELINE has 16 entries (reset + 15), but CLAUDE.md says "15 stages"; the reset gets its own `brain_status.stages` entry, so the frontend shows 16 rows — a labeling convention, not a bug. `stage3b_edges` is always in PIPELINE but a no-op by default (its `reset()` still runs, deleting zero rows) — should it be excluded when the flag is off to avoid the misleading running/done flash? `brain_status.state` is a double-serialized JSON string in a string column — callers must `json.dumps`/`json.loads`. The UNIQUE index on `brain_status.id` is required or every `_flush` creates a NEW doc. §1.4 semantic dedup on MPS is mildly non-deterministic (2148–2182 survivors run-to-run; each run internally consistent). Is there a partial-write inconsistency window between a crash and the next run's reset?

---

## 11. Pipeline · dedup cascade + drift watchdog (stage0 + stage1.x)

A 5-stage funnel (stage0 drift watchdog + 4 layered dedup gates) reduces 3,555 `integration_raw` payloads to ~2,148–2,182 unique survivors in `signal_clean`. Every record's fate is a `pipeline_status` marker on `integration_raw`; duplicates are preserved in place with a `duplicate_of_raw_id` back-pointer — nothing is ever deleted.

**Stage 0 — drift watchdog** (`brain/stage0_drift.py`). A side-channel health check: READS `integration_raw` + `schema_fingerprints`, WRITES `pipeline_alerts` — never mutates payloads. Two checks: (1) **schema drift** (`diff_schema`, `:116`) via GenSON-inferred JSON Schema per `(integration, stream)`, diffed against baselines; findings `field_added`/`type_widened` (low), `field_removed`/`type_changed` (high). It is **anyOf-aware** (`_object_props`, `:84`) so Jira's `null | {object}` pattern doesn't produce mass false removals; depth-capped at `SCHEMA_DIFF_MAX_DEPTH=6`. (2) **data-quality** (`assess_quality`, `:167`) — `missing_percent`/`invalid_percent` for `CRITICAL_FIELDS = (raw_id, integration, stream, content_hash, payload)`; `external_id` is deliberately excluded (legitimately null for analytics streams). Idempotency: alert content SHA-256 fingerprinted; identical open alerts skipped. Sampling capped at `SAMPLE_CAP=20000`.

**Stage 1.1 — exact dedup** (`brain/stage1_exact.py`). Canonical JSON (`json.dumps(sort_keys=True)`, `:70`) → `xxhash.xxh3_128_hexdigest` (`:92`), with a 64-char `guard_prefix` (collision protection — same hash + different guard coexist). Three flows: exact-dup (bump `seen_count`, mark `duplicate`, set `duplicate_of_raw_id`, stop), update/supersede (opt-in; `UPDATABLE_STREAMS=frozenset()` — **deliberately empty**), brand-new (`b1_done`, advance). Crash-safe resume: `first_seen_raw_id == raw_id` detected as `"self"` re-mark. Processing order `fetched_at ASC, raw_id ASC` (earliest is canonical).

**Shared MinHash engine** (`brain/minhash_stage.py`). Both 1.2 and 1.3 delegate to `run_stage` (`:128`). Word 3-shingles from `normalize.tokens`. **2-pass design:** ALL signatures inserted into `MinHashLSH` *before* any querying (eliminates within-batch ordering leakage); pass 2 confirms each candidate with an exact Jaccard check (`:102` — LSH only proposes; Jaccard gates). **Scope isolation:** dedup is per `(integration, stream)` — a Jira and a Slack message with identical text become two signals. No-text passthrough: `has_text=False` records (<3 word tokens) are survivors unconditionally (deduped by content-hash in 1.1). **external_id identity guard** (`:99`): if `DEDUP_EXTERNAL_ID_IDENTITY` is on (default), two records with distinct non-empty `external_id` are never collapsed even at Jaccard ≥ threshold.

**Stage 1.2 tight** (θ=0.90, `b1→b2`) / **1.3 loose** (θ=0.70, `b2→b3`) — thin wrappers over the shared engine.

**Stage 1.4 — semantic dedup** (`brain/stage1_semantic.py`) — the only stage that writes `signal_clean`. Reads `b3_done`. `_has_text` gate (same <3-token test). `embedder.embed()` with `prompt_name='Classification'`, L2-normalized; auto MPS→CUDA→CPU. HNSW (`space='cosine'`, `M=16`, `ef_construction=200`, `random_seed=100`, single-threaded). Greedy by `fetched_at ASC`; merge if cosine ≥ `SEMANTIC_THRESHOLD=0.85`. Same external_id guard (`:89`). `_insert_signal_clean` (`:99`) writes the canonical row (`signal_id` UUID, `raw_id`, `integration`, `stream`, `normalized_text`, `structured_fields`, `revision=1`, `version_status='current'`).

**Survivor flow.** Driven by `pipeline_status`: `(none)` → `b1_done` → `b2_done` → `b3_done` → `clean` (or `duplicate` + `dedup_stage` + `duplicate_of_raw_id` at any gate). The full trail (which gate caught each dup) is exploited by the data-flow walkthrough.

**Normalize module** (`brain/normalize.py`): shared `normalized_text(payload)` (`:86`) recursively collects CONTENT_KEYS, skips NOISE_KEYS and referenced-entity sub-objects (`_REF_MARKERS`), strips URLs, lowercases. Structured-only records yield short/empty text by design.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `diff_schema` / `assess_quality` | `brain/stage0_drift.py:116 / 167` | anyOf-aware drift diff + quality assertions |
| `canonical` / `mark_raw` | `brain/stage1_exact.py:70 / 147` | Stable JSON hash + status marker writer |
| `assign_near_dups` / `run_stage` | `brain/minhash_stage.py:67 / 128` | 2-pass LSH with external_id guard |
| `_hnsw_dedup` / `run` / `_insert_signal_clean` | `brain/stage1_semantic.py:53 / 116 / 99` | Greedy cosine dedup + signal_clean writer |
| `normalized_text` | `brain/normalize.py:86` | Shared payload → content text |
| `embed` | `brain/embedder.py:58` | Singleton EmbeddingGemma encode |
| `DEDUP_EXTERNAL_ID_IDENTITY` | `brain/config.py:79` | The anti-over-collapse guard flag |

**Gotchas / open questions.** **MPS non-determinism** → 2,148–2,182 survivors (HNSW seed + single-thread determinize the index, but float scheduling near 0.85 varies). `UPDATABLE_STREAMS` empty by design (gdrive/revisions reuses file id "44" for 3 distinct revisions). **external_id-identity guard is built and proven (default ON) but a full Run AI Brain rebuild with it applied was deferred as of 2026-06-04** — open question: does `signal_clean` still contain ~1,407 incorrectly-collapsed records? `SAMPLE_CAP=20000` is shared between stage0 sampling and stage1.x row limits — silent stop beyond 20,000 rows at scale. `schema_fingerprints` baselines must be pre-seeded (no seeding script shown). `_reset()` clears `pipeline_alerts` every run (alerts don't accumulate).

---

## 12. Pipeline · Lane processing (S/T/V/ER → candidate_triples)

Stages 2.S, 2.T, 2.V, 2.ER transform the ~2,182 `signal_clean` records into typed, grounded, entity-resolved candidate facts in `candidate_triples` — the knowledge-extraction core.

**candidate_triples lifecycle.** Rows start `entities_extracted` (mentions) or `relation_extracted` (relations). Relations advance `relation_extracted` → (2.V) `verified|needs_review|rejected` → (2.ER) `resolved` → (3.KG) `written`. Schema written by identical `_INSERT_*_SQL` in both `stage2_s.py:38` and `stage2_t.py:37`: `triple_id, source_signal_id, raw_id, integration, stream, lane, subject_text, subject_type, predicate, object_text, object_type, evidence_span, status, created_at`; later stages add `nli_score, confidence, check_passed, verified_at, subject_node_id, object_node_id`.

**Lane S — deterministic field→triple** (`brain/stage2_s.py`, `brain/s_mapper.py`). Reads `signal_clean WHERE (route='S' OR route='H') AND s_fields_extracted IS NULL`. Lane label `'S'` (route S) or `'H-header'` (route H). `s_mapper.map_fields` (`brain/s_mapper.py:87`) applies six passes: (1) external-ID fact (`S_ID_FIELDS`); (2) scalar/`{name}` field → typed entity via the 40-entry `S_FIELD_MAP`; (3) nested person/customer objects (`S_NESTED_PERSON`); (4) tag/label lists (Datadog `service:checkout-svc` colon-split); (5) **grounded concept extraction** — `S_CONCEPT_TOKENS` (14 curated tokens like `checkout→(checkout,service)`, `promo→(promo-code,feature)`) — the fix that lets Amplitude/Mixpanel events link to the shared concept nodes Jira/GitHub text tools discuss; (6) presence-concept (a present `promo_code` field emits a MENTIONS regardless of value). Key preprocessing `_unwrap()` (`brain/s_mapper.py:56`) flattens Jira `fields.*`, Stripe `data.object.*`, analytics `properties`/`event_properties`/`metadata` before rules run. Idempotency via `s_fields_extracted=true`. MENTIONS rows use `subject_text = signal_id`.

**Lane T — GLiNER2 NER + schema-guided RE** (`brain/stage2_t.py`, `brain/extractor.py`). Reads `(route='T' OR route='H') AND t_entities_extracted IS NULL`. Lane `'T'`/`'H-body'`. **Batched:** all texts → `extractor.extract_many()` (`brain/extractor.py:79`, GLiNER2 batch API, `GLINER_BATCH=32`, truncated to `GLINER_MAX_CHARS=2000`). Model `fastino/gliner2-base-v1`, lazy singleton, MPS/CUDA/CPU. **Controlled vocab — the hallucination cap:** 14 fixed `ENTITY_TYPES`, 8 fixed `RELATION_TYPES` (fixes, affects, caused_by, reported_by, part_of, has_status, impacts, relates_to). **Structural type-constraint guard** (`_type_ok`, `brain/extractor.py:144` + `RELATION_TYPE_CONSTRAINTS`) drops type-mismatched triples before staging. `_postprocess` (`brain/extractor.py:107`) — shared by single/batched paths for byte-identical output: entity dedup, self-loop removal, type check, triple dedup. Evidence = first 300 chars of `normalized_text`. Relation subject = the GLiNER2 head entity text (not the signal id).

**Lane V — NLI fact-check** (`brain/stage2_v.py`, `brain/verifier.py`). Reads `status='relation_extracted'` (mentions rows SKIPPED — not claims). Two paths: structured lanes (S/H-header) auto-verified at `S_FACT_CONFIDENCE=0.95`, `check_passed='field_grounded'` (no NLI — "don't burn compute NLI-ing a Stripe amount"); text lanes (T/H-body) get real NLI. `verifier.verify_triple` (`brain/verifier.py:69`): `verbalize(subject, predicate, obj)` → `entailment_score(premise, hypothesis)` → verdict (`≥NLI_ENTAIL_KEEP=0.55` verified; `≥NLI_REVIEW_LOW=0.35` needs_review + `review_queue`; below rejected). Model `MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli`, premise truncated to `NLI_MAX_CHARS=400`. `review_queue` write wrapped in try/except (side-channel, never blocks the gate).

**Lane ER — matchmaker** (`brain/stage2_er.py`, `brain/er_matcher.py`). Reads two pools: mentions rows + verified relation triples (subject + object). Only `ENTITY_NODE_TYPES` processed (`PROPERTY_TYPES` like status/money/datetime/external_id skipped — they stay raw facts). Pre-processing: (1) person first-name dedup (unambiguous single→full merge; conservative on collisions); (2) batch-embed all `EMBED_TYPES` names; (3) in-memory `key_index` + `embed_index` loaded from DB (enables cross-run merging). Per-type strategy (`ER_TYPE_STRATEGY`): `exact_id` (commit), `exact_norm` (version/bug/event/file), `alias` (customer/company/person — email local-part/domain, never person→company), `embed` (incident/feature/service/product/metric — cosine ≥ `ER_EMBED_THRESHOLD=0.88`). `resolve_one` (`brain/stage2_er.py:203`): `is_droppable` guard → `match_exact` → embed cosine (ambiguous 0.80–0.88 → review_queue AND still mint, never lose the entity) → mint new node. Writes: new `kg_nodes` (entity), `entity_resolution_map`, backfilled `candidate_triples.{subject,object}_node_id`, status `resolved`. Uses `tolerant=True` BatchWriter.

**Cross-integration grounding.** Lane S concept tokens (`checkout`, `cart`, `promo-code`) emit MENTIONS to the SAME shared node Lane T's NER extracts from Jira/GitHub text; ER's `exact_norm` then merges them → `SHARED_ENTITY` edge in stage 3. The `v2.2.1v` version node assembles from GitHub `ref` (Lane S), Jira text (Lane T), Stripe nested `checkout_version` (Lane S `_unwrap`) → one canonical node connecting 13 integrations.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `s_mapper.map_fields` / `_unwrap` | `brain/s_mapper.py:87 / 56` | 6-pass deterministic field→triple; nesting flatten |
| `extractor.extract_many` / `_postprocess` / `_type_ok` | `brain/extractor.py:79 / 107 / 144` | Batched GLiNER2; shared cleanup; type-constraint guard |
| `verifier.verify_triple` / `verbalize` | `brain/verifier.py:69 / 50` | NLI verdict + verbalization |
| `stage2_er resolve_one` / `_collect_mentions` | `brain/stage2_er.py:203 / 78` | Per-mention resolution; two-pool collection |
| `er_matcher.normalize` / `is_droppable` / `alias_keys` | `brain/er_matcher.py:32 / 39 / 69` | Pure ER logic helpers |
| `BatchWriter` | `brain/arcade.py:130` | sqlscript-batched writes (see §15) |

**Gotchas / open questions.** Hybrid (H) signals are processed by BOTH lanes simultaneously (same `source_signal_id`, separate idempotency markers). Lane S MENTIONS use `signal_id` as subject; Lane T relations use the GLiNER2 head — ER's `_collect_mentions` handles both via the `predicate` check. The NLI verbalization is extremely simple (`"subject predicate_with_spaces object"`) — thresholds calibrated on real data (good triples 0.93–0.99). ER's `tolerant=True` means `distinct_entity_nodes` is authoritative, not `new_nodes`. Person alias deliberately omits a company-domain alias (prevents person→company collapse). NLI premise (400 chars) ≠ stored evidence_span (300 chars) — by design. **Mistral-Small ambiguous-ER adjudication is specced (CLAUDE.md §13c) but NOT implemented** — ambiguous pairs just go to review_queue + mint. `S_CONCEPT_TOKENS` is a hardcoded 14-token vocab — extending it requires code changes.

---

## 13. Pipeline · embedding + routing + structured enrichment

A single EmbeddingGemma-308M instance (768-d, MPS-accelerated, "Classification" prompt) is the shared vector backbone for dedup, routing, ER, topic geometry, and read-path search. A 4-layer routing gateway assigns S/H/T, and a grounded structured-enrichment step templates sparse records into readable `embed_text`.

**EmbeddingGemma singleton** (`brain/embedder.py`). One instance of `google/embeddinggemma-300m` (768-d), lazy-loaded on first `embed()` via a `threading.Lock` double-check (`:15–55`); never triggered by import. `_resolve_device` (`:19`) probes MPS → CUDA → CPU (M4 → MPS, ~2× CPU, cosine=1.0 identical). `EMBED_PROMPT='Classification'` (`brain/config.py:57`) — measured best separation (same-meaning ~0.84 vs different ~0.47); graceful fallback if the prompt name is unrecognized. Output: L2-normalized float32 `[N, 768]` (cosine == dot product). Batch 64.

**Stage 2 embedding** (`brain/stage2_embed.py`). Reads `signal_clean WHERE embedding IS NULL`. **Two regimes** (`:84–97`): (1) **narrative survivors** (route T/H, rich `normalized_text`) — `enrich.embed_text_for` returns `normalized_text` unchanged; the §1.4 HNSW vector already exists, reused by matching `raw_id` → `first_seen_raw_id` (`:38–56`) and re-normalized via `_normalize_vec` (`:59`, corrects the 6-decimal storage rounding) → **zero embedding drift**; `embed_text = normalized_text`. (2) **structured survivors** (route S, sparse text) — `enrich.embed_text_for` returns a templated summary, embedded **fresh** in one batched call (truncated to `EMBED_MAX_CHARS=2000`); `embed_text = the summary`. The reuse check is strict: only when `et.strip() == nt.strip()` AND `raw_id` is in the reuse map.

**Routing gateway** (`brain/stage_route.py`). Four layers, highest-confidence first: **L4 memory** (`:126`) — `{first_seen_raw_id: route}` cache from `signal_dedup_index` (confidence 1.0, handles re-runs); **L1 policy** (`:61`, `:88`) — a curated ~75-entry `(integration:stream) → route` table from real profiling (confidence 0.95, the production path); **L2/L3 key + naturalness** (`:94`) — for unknown streams, `S_KEYS`/`T_KEYS` field-name intersection + `text_bytes/payload_bytes` ratio (≥0.45 → T; <4 words → S). Route semantics: S (~65%, no narrative, Lane S deterministic), T (pure text, Lane T NER+RE), H (issues/tickets/PRs, both lanes). L4 cache write-back (`:152`) for future re-syncs.

**Structured enrichment** (`brain/enrich.py`). Route-S signals have near-empty `normalized_text` (99.9% have <3 words), so their raw embedding is noise (the old 0.1% S-coverage). `embed_text_for` (`:97`): if `normalized_text` ≥ `ENRICH_TEXT_MIN_WORDS=5` words → return unchanged; else `_structured_summary` (`:46`) — curated typed values via `s_mapper.map_fields` (same field knowledge as Lane S) + a noise-filtered scalar supplement (`_NOISE_KEY` regex drops ids/urls/timestamps/hashes), prefixed with `integration stream.` context (e.g. `"stripe charges. failed, 4900, acme.com, SAVE20 promo order"`), capped at 16 phrases. Fully grounded (every value is a literal field value).

**The critical design decision — embed_text does NOT feed topic geometry** (`brain/config.py:363–370`). The §4 geometry gate keys on `normalized_text` for T/H signals (NOT `embed_text`), and uses a higher 0.60 floor (`TOPIC_STRUCT_GEOMETRY_COSINE`) for route S checking `embed_text` word count. Reason: even after enrichment, a 1–2 word stub embeds near the dense centroid and would trivially clear 0.55 (the "318 stub edges" bug). Structured records reach topics ONLY via the **entity-grounding path** (shared resolved entity with ≥60% topic-vote concentration). Pure telemetry stays honestly untopiced.

**Entity-node embedding backfill** (`brain/embed_nodes.py`). ER only embeds `embed`-strategy types; exact-matched types (person/version/customer/…) get NO vector from ER. `embed_nodes.run` (`:28`) reads `kg_nodes WHERE node_type='entity' AND embedding IS NULL` and encodes labels in one batched call. **Normalization consistency** (`:49`): labels normalized via `er_matcher.normalize` — the SAME normalization ER applies to embed-strategy nodes, so `checkout_failed`/`Checkout Failed` map identically (without this, two nodes for the same concept sit ~0.06 cosine apart and split topic clusters). Runs as stage 13 with `do_reset=False`.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `embedder.embed` / `_resolve_device` | `brain/embedder.py:58 / 19` | Core encode (L2-norm); MPS>CUDA>CPU |
| `stage2_embed.run` / `_load_reuse_map` / `_normalize_vec` | `brain/stage2_embed.py:64 / 38 / 59` | Reuse narrative, embed structured fresh |
| `stage_route.classify` / `POLICY` / `run` | `brain/stage_route.py:88 / 61 / 116` | L1 policy + L2/L3 fallback + L4 cache |
| `enrich.embed_text_for` / `_structured_summary` / `_NOISE_KEY` | `brain/enrich.py:97 / 46 / 29` | Pure text-for-embedding decision |
| `embed_nodes.run` | `brain/embed_nodes.py:28` | Entity embedding backfill (er_matcher.normalize) |

**Gotchas / open questions.** `embed_text ≠ topic input` for text routes (geometry reads `normalized_text`). The §1.4 reuse map is keyed on `raw_id` (not `signal_id`). Structured signals bypassed §1.4 embedding entirely — their `raw_id` is absent from the reuse map (always fresh-embed path). `EMBED_PROMPT='Classification' or None` (`brain/config.py:57`) — empty-string env correctly disables. L4 cache requires `do_reset=True` to invalidate. `embed_nodes` MUST use `er_matcher.normalize` on labels. Routing runs AFTER embedding in PIPELINE (counter-intuitive but the embed step uses `enrich.embed_text_for`, not the route). Has the Classification prompt been validated at sub-sentence (entity-label) granularity? Was the 0.60 structured-geometry threshold re-validated on the full 3,555-signal set?

---

## 14. Pipeline · KG write + deferred edges + topics (Stage 3, 3b, 4)

Stages 3, 3b, 4 turn resolved candidate triples into a traversable graph with grounded topic clusters.

**Stage 3 — KG write** (`brain/stage3_kg.py`). Reads `signal_clean WHERE t_entities_extracted=true OR s_fields_extracted=true` and `candidate_triples WHERE status IN ('resolved','verified')`. **Signal nodes flushed FIRST** (`:138–139`) so edge sub-SELECTs resolve. Three edge classes: **MENTIONS** (signal→entity, only when `object_node_id` non-null; dropped-entity triples → `skipped_half`); **REL_\<predicate\>** — branches on `subject_type`: a `signal` subject (e.g. `has_status`) becomes a `kg_node_facts` row (signal-local property), not an edge (a REL edge is also written if the object resolves); both-resolved → entity→entity `REL_` edge + provenance fact; half-resolved → `skipped_half`; **SHARED_ENTITY** (signal↔signal) materialized from the `ent_mentions` co-mention map — small entities (fan-out ≤ `KG_SHARED_ENTITY_MAX_FANOUT=40`) get full pairwise (capped at 200); **hub entities** use `_hub_pairs` (`:95`) — one representative signal per integration, cross-integration backbone bounded by #integrations, no O(n²) explosion. Dedup via `edge_seen` set + `edge_once` closure (`:152`); self-edges rejected; predicate strings sanitized (whitespace collapsed). `reset()` (`:45`): `DELETE FROM kg_edges`, delete only signal-type nodes (entities survive), clear facts, revert `written`→`resolved`.

**Stage 3b — deferred weak edges** (`brain/stage3b_edges.py`). Guarded at entry by `WRITE_DEFERRED_EDGES` (default OFF → immediate no-op return, `:228`). **TEMPORAL_NEAR** (`:139`): time-sorted, content gate (≥3 words — "linking every telemetry stub floods the graph; 33k noise edges measured"), within `DEFERRED_TEMPORAL_WINDOW_H=24h`, **cross-integration only**, capped 20/signal, confidence `EDGE_TRUST['TEMPORAL_NEAR']=0.4`. **REFERENCES** (`:165`): `_REF_RE` scans `normalized_text` for literal ids (`pr #\d+`, `#\d+`, `[a-z]{2,6}-\d+`, 7–40 hex), confidence 1.0 (literal-grounded). **SIMILAR_TO** (`:192`): narrative-only (≥3 words — "83% of SIMILAR_TO edges joined two stubs, cosine=1.000 on identical templates"), matrix cosine kNN ≥ `DEFERRED_SIMILAR_COSINE=0.85`, undirected dedup, cap 10/signal. Read-side admission is a SEPARATE flag `PPR_ADMIT_WEAK_EDGES` (also default OFF) — these edges can be materialized and inspected in the Graph Explorer without changing read-path behavior.

**Stage 4 — topics** (`brain/stage4_topics.py`). **Phase 1 DISCOVER** (T/H only): substrate = `kg_nodes` signals with embeddings, route T/H, `≥TOPIC_MIN_TEXT_LEN=10` chars; HDBSCAN (`min_cluster_size=8` tuned up from 5, EOM, `cluster_selection_epsilon=0.18`, **no `random_state`** — this build raises on it; determinism from fixed-matrix EOM). Centroids = L2-normed member means. Umbrellas via greedy **complete-linkage** merge (`_umbrellas`, `:179`) at `TOPIC_UMBRELLA_COSINE=0.55` (complete-linkage chosen because single-linkage chained everything into one blob). c-TF-IDF keyword labels; **ML naming deferred to after Phase 2** (`:499`) so the namer sees the FULL cluster. KeyBERT-style embedding namer (`_embed_name_topics`, `:290`) with a polarity guard (`_PROBLEM_WORDS`) so a problem cluster isn't named with a success phrase. **Phase 2 POPULATE**: (a) entity-vote pass (`:611`) — aggregate votes across MENTIONed entities; `_confident_topic` (`:442`) requires the top topic ≥60% (the **hub guard** — a mega-hub like `v2.2.1` across 5 topics is rejected); only `ENTITY_TOPIC_TYPES` vote (person/company excluded). (b) geometry pass (`:639`) — T/H check `normalized_text` ≥3 words AND ≥12 chars, floor 0.56; S check `embed_text` ≥3 words, floor 0.60. **The content gate on `normalized_text` (not `embed_text`) is the key anti-hallucination fix.** (a2) second entity pass after geometry. (c) structured self-clustering (`:671`) — leftover route-S signals, HDBSCAN at `min_cluster_size=20`, field-derived names. **Coverage ~29%:** T=100%, H=99.5%, route-S ≈0% via geometry (structured reaches topics only via shared-entity grounding; pure telemetry stays untopiced). `member_count` finalized to ACTUAL members; ENTITY_TOPIC edges written for entities ≥60% concentrated.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `stage3_kg.run` / `reset` / `_hub_pairs` / `edge_once` | `brain/stage3_kg.py:116 / 45 / 95 / 152` | KG write; hub backbone; edge dedup |
| `stage3b_edges.run` / `_temporal` / `_similar` | `brain/stage3b_edges.py:227 / 139 / 192` | Flag-gated weak edges with content gates |
| `stage4_topics.run` / `_cluster` / `_umbrellas` / `_confident_topic` | `brain/stage4_topics.py:460 / 149 / 179 / 442` | Two-phase discover+populate; hub guard |
| `stage4_topics.entity_pass` / `_embed_name_topics` | `brain/stage4_topics.py:611 / 290` | Grounded populate; KeyBERT namer |

**Gotchas / open questions.** ArcadeDB edge endpoints use `outV()`/`inV()` (`:587`). Signal nodes MUST flush before edges. Hubs are NOT skipped (changed behavior) — `_hub_pairs` connects one signal per integration. The content gate keys `normalized_text`, NOT `embed_text` (the 318-stub bug). HDBSCAN determinism (no `random_state`) but MPS-varying survivor counts → slightly different clusters. Topic naming deferred (avoids mislabeling). `WRITE_DEFERRED_EDGES` and `PPR_ADMIT_WEAK_EDGES` are separate flags. `ENTITY_TOPIC_TYPES` includes `customer` (also an ER stopword) — too generic? Structured self-clustering needs ≥20 — fallback for small coherent groups?

---

## 15. Infra · ArcadeDB client + schema + config knobs + wipe

**`brain/arcade.py` — the single pooled HTTP client.** Every brain stage imports `from . import arcade` and calls only `query`/`command`/`script`/`BatchWriter`. A module-level `_client()` (`:32`) lazily creates one keep-alive `httpx.Client` (8+16 connections), registered with `@atexit` (`:43`) — shared for the whole subprocess (vs ~50 ms/call without pooling). `_post()` (`:53`) builds the URL `f"{config.ARCADE_URL}/api/v1/{kind}/{config.ARCADE_DB}"` — `config.ARCADE_DB` = `BRAIN_DB` = `atmos_kg`. Retries connection-level errors up to `HTTP_RETRIES=3` with exponential backoff; application errors raise `ArcadeError` with the first 500 chars of the SQL. Public surface: `query` (`:95`), `command` (`:100`), `script` (`:105`, multi-statement sqlscript), `count` (`:110`), `content_insert_sql` (`:122`, param-free `INSERT … CONTENT {json}`).

**`BatchWriter`** (`brain/arcade.py:130`): the primary KG-write primitive. Buffers `(sql, params)`, auto-flushes at `batch_size` (default `KG_WRITE_BATCH=200`). `_render()` (`:179`) renames params `:k` → `:k__bN`, **sorts keys longest-first before substitution** (`:186` — prevents `:x` matching inside `:xy`), merges into one `params`, calls `script()` (one round-trip for 200 statements). On batch error, **falls back to per-statement** (the sqlscript is atomic in ArcadeDB, so fallback starts clean); `tolerant=False` (default) re-raises on individual failures. Works as a context manager (auto-flush on clean exit).

**`brain/schema.py` — idempotent DDL bootstrap.** Historically `atmos_kg` was provisioned by cloning `atmos`; a fresh/partial DB had no types, so the first UPSERT (which needs a UNIQUE index to locate the row) silently failed. `ensure_schema()` (`:78`) closes this: for each of **13 `TYPES`** (`:20`, documents + `kg_nodes` vertex + `kg_edges` edge) it runs `CREATE TYPE/PROPERTY/INDEX IF NOT EXISTS`. DDL ordering (`_ORDER`, `:54`) is documents → vertices → edges. **11 `UNIQUE_KEYS`** (`:38`) declare the per-type unique index each UPSERT/dedup depends on (`integration_raw` deliberately has none — seeded by ingestion). Errors are counted but suppressed (`:89–100`) so a benign "already exists" never aborts a run. `--check` mode compares live `schema:types`/`schema:indexes` without writing. Called as the first step of `_reset()` (`brain/run_all.py:34`).

**`brain/wipe_kg.py` — safe pipeline reset.** Explicit allowlists for BOTH keep and wipe (not "delete everything except X"). **KEEP** (`:26`, 14 types: raw payloads, connections, chat tables, `schema_fingerprints`, `query_log`). **WIPE** (`:35`, 16 types in edges-before-vertices order — `kg_edges` before `kg_nodes`; vertices use `DELETE VERTEX FROM`). Safety: (1) **overlap guard** (`:74` — `SystemExit` if any type is in both); (2) **UNKNOWN reporting** (any DB type in neither list is printed and left untouched — prevents silent deletion of new tables); (3) SCRATCH cleanup of stray test types via `DROP TYPE UNSAFE`; (4) dry-run default (requires `--yes`). After wiping, strips `integration_raw` markers (payloads never touched).

**`brain/config.py` — every knob (env-overridable).** ArcadeDB: `ARCADE_DB` (`:18`, the safety line — `BRAIN_DB` not `ARCADEDB_DATABASE`), `HTTP_TIMEOUT=30`, `HTTP_RETRIES=3`. Embedding: `EMBED_MODEL`, `EMBED_DIM=768`, `EMBED_PROMPT="Classification"`, `EMBED_BATCH=64`, `EMBED_MAX_CHARS=2000`. Enrichment: `ENRICH_TEXT_MIN_WORDS=5`. Dedup: `SEMANTIC_THRESHOLD=0.85`, `DEDUP_EXTERNAL_ID_IDENTITY=True`. Lane T: `GLINER_BATCH=32`, 14 `ENTITY_TYPES`, 8 `RELATION_TYPES`, `RELATION_TYPE_CONSTRAINTS` (`:109`). NLI: `NLI_ENTAIL_KEEP=0.55`, `NLI_REVIEW_LOW=0.35`, `S_FACT_CONFIDENCE=0.95`. ER: `ER_EMBED_THRESHOLD=0.88`, `ER_REVIEW_LOW=0.80`, `ER_STOPWORDS`, `ER_VERSION_STOPWORDS`, `ER_TYPE_STRATEGY`. KG write: `KG_WRITE_BATCH=200`, `KG_SHARED_ENTITY_MAX_FANOUT=40`. Topics: `TOPIC_MIN_CLUSTER_SIZE=8`, `TOPIC_UMBRELLA_COSINE=0.55`, `TOPIC_POPULATE_MIN_WORDS=3`, `TOPIC_POPULATE_MIN_TEXT_LEN=12`. Read path: `JURY_SCORE_FLOOR=0.45`, `PPR_ALPHA=0.85`, `WRITE_DEFERRED_EDGES=False`, `EDGE_TRUST` (`:479`).

**The atmos_kg vs atmos firewall.** `server.py` has `arcade_query`/`arcade_command` (→ `atmos`) and `arcade_kg` (→ `atmos_kg`, `:80`). The brain subprocess (and the read-path investigator, `server.py:1527`) is spawned with `BRAIN_DB=atmos_kg` injected. `brain/config.py` reads `BRAIN_DB` *specifically* so `.env`'s `ARCADEDB_DATABASE=atmos` can't leak through `load_dotenv`. There is no code path by which `brain/arcade.py` can write to the live chat DB.

**Key symbols**

| Symbol | Location | Role |
|---|---|---|
| `_post` / `_client` | `brain/arcade.py:53 / 32` | HTTP dispatch (BRAIN_DB URL); pooled keep-alive client |
| `BatchWriter` / `_render` | `brain/arcade.py:130 / 179` | sqlscript batching; longest-first param substitution |
| `content_insert_sql` | `brain/arcade.py:122` | param-free CONTENT insert |
| `ensure_schema` / `TYPES` / `UNIQUE_KEYS` | `brain/schema.py:78 / 20 / 38` | Idempotent DDL; 13 types; 11 unique indexes |
| `wipe_kg.run` / `KEEP` / `WIPE` | `brain/wipe_kg.py:71 / 26 / 35` | Allowlist reset; overlap guard; UNKNOWN report |
| `ARCADE_DB` / `KG_WRITE_BATCH` | `brain/config.py:18 / 328` | DB selection; batch size |
| `arcade_kg` | `server.py:80` | Server-side KG query (always atmos_kg) |

**Gotchas / open questions.** `BRAIN_DB` vs `ARCADEDB_DATABASE` — if someone adds `BRAIN_DB=atmos` to `.env` the safety breaks silently (no runtime assertion that `ARCADE_DB != 'atmos'`). ArcadeDB edge access requires `outV()`/`inV()`; no `count(DISTINCT)`; UPSERT needs a pre-existing UNIQUE index. `BatchWriter._render` longest-first sort is load-bearing. `wipe_kg.WIPE` ordering (edges before vertices) is mandatory. `schema.py` suppresses ALL DDL errors (even genuinely wrong DDL). `server.py`'s `arcade_kg()` is a bare per-call `httpx.post` (no pool/retry) — heavy Graph Explorer load goes through the un-pooled path. `wipe_kg.WIPE` includes apparently dead types (`hypotheses`, `hawkes_priors`, `evidence_links`, `signal_candidate`, `clusters`) not in `schema.py:TYPES` — prunable? Should there be a startup guard raising if `BRAIN_DB` resolves to `atmos`?

---

## Cross-cutting themes

1. **The atmos_kg / atmos firewall (the deepest invariant).** Two ArcadeDB databases, reached by deliberately distinct code paths. Server side: `arcade_query`/`arcade_command` → `atmos` (chat); `arcade_kg` → `atmos_kg` (KG + pipeline state). Brain side: everything through `brain/arcade.py`, locked to `BRAIN_DB=atmos_kg`. The use of a *dedicated* `BRAIN_DB` env var (not `ARCADEDB_DATABASE`) is the linchpin — it survives `load_dotenv` inside the subprocess. The one leak risk: `/api/integrations` reads KG counts from `atmos` (wrong DB → effectively 0). There is no runtime assertion guarding against `BRAIN_DB=atmos`.

2. **Anti-hallucination firewall (grounded facts vs query-time hypotheses).** Multiple layered caps: GLiNER2's fixed 14-entity / 8-predicate vocab; the structural `RELATION_TYPE_CONSTRAINTS` pre-filter; DeBERTa-NLI grounding gate (text lanes) with auto-verify for field-grounded structured facts; ER's `is_droppable` + stopword guards; the topic geometry content-gate that keys on `normalized_text` (not the enriched `embed_text`) to block contentless stubs; the entity hub-guard (≥60% vote concentration). Causal/explanatory claims are never stored — only grounded pieces (SHARED_ENTITY, TEMPORAL_NEAR) — the "why" is derived at query time by the read path.

3. **Idempotent, reproducible rebuilds.** Every stage is `--reset`-able and re-runnable. `run_all._reset()` does a global wipe (preserving raw payloads + connections + `brain_status`); §2–§4 stages additionally self-reset via `do_reset=True` (except `embed_nodes`, `do_reset=False`). `schema.ensure_schema()` guarantees types/indexes before any write. The one source of run-to-run variance is §1.4 semantic dedup on MPS (2148–2182 survivors); each run is internally consistent.

4. **Provenance / receipts on everything.** Nothing enters the KG without a receipt: `candidate_triples` carries `evidence_span`, `nli_score`, `confidence`, `check_passed`, `lane`, `source_signal_id`; `kg_node_facts` carries the same; duplicates carry `duplicate_of_raw_id` + `dedup_stage`; `signal_clean.embed_text` is the receipt for what each vector means; `HAS_TOPIC` edges store `method` (cluster/entity/geometry) + cosine `score`. This full trail is exactly what the data-flow walkthrough reconstructs.

5. **The poll-a-singleton-doc status model.** The frontend never holds a process handle. The brain subprocess writes a single `brain_status` document (id='current', JSON-string `state` column) after every stage; the server reads it verbatim; the frontend self-reschedules a 1500 ms `setTimeout` poll. The `seenRunning` latch + the optimistic pre-spawn marker + PID-based staleness detection (with a 120 s no-PID grace) make this robust to double-clicks and crashes — but the status GET deliberately never self-heals a stale marker (only the run POST does).

6. **Read-only forensic reconstruction.** The walkthrough (`/api/brain/trace`) never re-runs any pipeline code or loads any model — it reassembles a signal's journey purely from persisted columns, with all NLI scores / lane labels / topic methods read back verbatim. Route H expands to 11 cards (splitter + 5a/5b); S/T are 9.

7. **The cost principle in practice.** Cheap encoders (GLiNER2, DeBERTa-NLI, EmbeddingGemma — all MPS/CPU, batched) run on the bulk; the LLM is reserved for the hard ~5% (topic-umbrella naming; ambiguous-ER adjudication is specced but NOT yet implemented). One shared 768-d EmbeddingGemma instance backs dedup, embed, ER blocking, topic geometry, and read-path search — zero dimension drift is the non-negotiable invariant, and narrative vectors are *reused* from §1.4 rather than re-computed.

8. **Cross-integration entity bridging is free in one vector space.** Lane S concept tokens emit MENTIONS to the SAME canonical nodes Lane T's NER extracts, so ER's `exact_norm` merges an Amplitude event and a Jira ticket onto one `checkout` node → a SHARED_ENTITY edge. This only works because canonical keys are namespaced by entity_type (`service::checkout`) and labels are normalized identically across ER strategies and the `embed_nodes` backfill.

---

## Consolidated gotchas / safety mechanisms

**Highest-value safety mechanisms (know these first):**

- **Database isolation lock** — `env={**os.environ, "BRAIN_DB": ARCADE_KG_DB}` at `server.py:703` + `brain/config.py:18`. The single point that keeps the pipeline off the live chat DB. No runtime assertion guards against `BRAIN_DB=atmos`.
- **Two-layer double-click guard** — frontend `disabled={running}` (UX) + backend optimistic pre-spawn marker with idempotent DDL (`server.py:682–697`, authoritative). The marker has no PID until the subprocess flushes.
- **`seenRunning` latch** (`frontend/components/IntegrationsPage.js:91`) — distinguishes "not started" from "completed"; without it, a stale terminal status would exit the poll loop on the first tick.
- **Stale-run / crash recovery** — `_pid_alive` (`os.kill(pid,0)`) + `_brain_marker_stale` (120 s no-PID grace). Used only in the run POST, never in the status GET.
- **Spawn-failure rollback** (`server.py:705–714`) and **empty-data guard** (`server.py:675–681`, counts `atmos_kg`).
- **`integration_raw` is immutable** — only marker columns are stripped on reset; payloads are never mutated by any stage.
- **external_id-identity guard** (`brain/config.py:79`, default ON) — blocks collapsing distinct Jira keys / records with distinct `external_id`. Built + proven, but the full Run-AI-Brain rebuild applying it was deferred (2026-06-04).
- **Topic geometry content-gate keys on `normalized_text`, NOT `embed_text`** — the anti-stub fix that removed the 318 spurious structured-stub topic edges.
- **wipe_kg overlap guard + UNKNOWN reporting** — prevents wiping a kept table or silently deleting a new one.
- **UNIQUE index required before UPSERT** — `schema.ensure_schema()` and the inline DDL in `/api/brain/run` both provision `brain_status.id`; missing index → every flush creates a new doc.

**Traps / quirks an engineer will hit:**

- **ArcadeDB edge endpoints require `outV()`/`inV()`** — `out.x`/`in.x` silently return null (no error). Pervasive across `server.py` and `brain/stage4_topics.py`.
- **No `count(DISTINCT)`** in ArcadeDB; **vertices need `DELETE VERTEX FROM`** (not `DELETE FROM`).
- **`brain_status.state` is double-serialized** (JSON string in a string column).
- **`/api/integrations` reads `atmos`** → its `kg_nodes`/`kg_edges` are ~0 and unused; only `total_raw`/`signals` are reliable from that endpoint.
- **Status GET never self-heals a stale marker** — a crash after the optimistic pre-PID write leaves `running=true` until a new POST clears it.
- **`summarize()` dead preferred-fields** — `S`/`H`/`T` (routing's nested `by_route`) and `nodes`/`edges`/`facts` (stage 3 emits `*_total`) never hit the preferred path; cosmetic only.
- **No `AbortController`** in `chatApi.js`; **no mount-time resume** of polling; **no poll backoff**.
- **`pool_rt[:400] * weight`** replication in `/api/brain/trace` can repeat the same signal on consecutive rolls; the `dup_count` uses `_kg_count` (un-swallowed) so a DB error there crashes the request.
- **MPS non-determinism** → 2148–2182 survivors → slightly varying cluster counts.
- **HDBSCAN raises on `random_state`** in this build; determinism comes from fixed-matrix EOM.
- **`embed_nodes` MUST use `er_matcher.normalize`** on labels or two nodes for one concept diverge ~0.06 cosine and split clusters.
- **`stage3b_edges` is always in PIPELINE** but a no-op by default (still runs a zero-row `reset()`).
- **`SAMPLE_CAP=20000`** is shared between stage0 sampling and stage1.x row limits — silent stop beyond 20,000 rows at scale.
- **No `@media` queries** in the CSS; the hero flex row doesn't wrap below ~360 px; `.wt-json` has no `overflow-y`.
- **Reduced-motion spinner exemption** (`globals.css:126–129`) is keyed on the class names `.intg-spinner`/`.intg-spinner--sm` — renaming them freezes the spinner invisibly.
- **No max-runtime guard** — a hung pipeline holds `running=true` + live PID forever (manual kill only); the server does not watch the subprocess exit code.
- **Mistral-Small ambiguous-ER adjudication is specced but not implemented**; **`UPDATABLE_STREAMS` is empty by design**.

---

## File index

| Path | Role |
|---|---|
| `frontend/components/IntegrationsPage.js` | The entire Integrations section: state, effects, run control, poll loop, walkthrough renderers (`Field`/`StageCard`/`itemStr`), stats strip, integration grid |
| `frontend/components/IntegrationsPage.css` | All `intg-*` and `wt-*` styles; token-driven (43 design-system vars), zero breakpoints, four visual zones |
| `frontend/lib/chatApi.js` | Single HTTP client — `getIntegrations`/`runBrain`/`getBrainStatus`/`getBrainTrace` (+ chat helpers); typed sentinels on error |
| `frontend/app/page.js` | Root shell — owns `theme`/`activeSection`; early-return integrations branch (`:730`) mounts MasterPanel + IntegrationsPage |
| `frontend/components/MasterPanel.js` | Left nav — `SECTIONS` array; `onSectionChange`; localStorage-only collapse; review badge |
| `frontend/app/design-system.css` | Source of all CSS tokens consumed by IntegrationsPage.css; `[data-theme="dark"]` overrides |
| `frontend/app/globals.css` | Imports design-system; defines `@keyframes fadeIn/fadeUp/spin`; reduced-motion spinner exemption |
| `frontend/app/App.css` | `topbar-btn` (theme toggle) + `.ic` SVG utility used in the header |
| `server.py` | FastAPI backend — `arcade_query`/`arcade_kg`; `/api/integrations` (`:586`), `/api/brain/run` (`:659`), `/api/brain/status` (`:719`), `/api/brain/trace` (`:1144`); staleness helpers; spawns brain + investigator subprocesses with `BRAIN_DB` injected |
| `brain/run_all.py` | Pipeline orchestrator — 16-entry `PIPELINE` (`:52`); `_reset`/`_flush`/`_counts`/`_ensure_type`; writes `brain_status`; re-raises on failure |
| `brain/config.py` | All knobs — `ARCADE_DB` (`:18`, the `BRAIN_DB` safety line); every stage threshold, model name, controlled vocab, read-path constant |
| `brain/arcade.py` | Pooled keep-alive ArcadeDB HTTP client — `query`/`command`/`script`/`count`/`content_insert_sql` + `BatchWriter` (sqlscript batching) |
| `brain/schema.py` | Idempotent DDL bootstrap — 13 `TYPES`, 11 `UNIQUE_KEYS`; `ensure_schema()` + `--check` |
| `brain/wipe_kg.py` | Safe pipeline reset — explicit KEEP/WIPE allowlists, overlap guard, UNKNOWN report, dry-run default |
| `brain/stage0_drift.py` | §0 schema-drift + data-quality watchdog (GenSON, anyOf-aware) → `pipeline_alerts` (read-only on payloads) |
| `brain/stage1_exact.py` | §1.1 XXH3_128 exact dedup + 64-char guard → `signal_dedup_index`, `pipeline_status` |
| `brain/minhash_stage.py` | Shared 2-pass MinHash-LSH engine (word 3-shingles, Jaccard gate, external_id guard, scope isolation) |
| `brain/stage1_minhash_tight.py` | §1.2 MinHash tight (θ=0.90) wrapper |
| `brain/stage1_minhash_loose.py` | §1.3 MinHash loose (θ=0.70) wrapper |
| `brain/stage1_semantic.py` | §1.4 EmbeddingGemma + HNSW semantic dedup (θ=0.85) → writes `signal_clean` |
| `brain/normalize.py` | Shared payload → `normalized_text` extractor (CONTENT/NOISE/REF keys, URL strip, lowercase) |
| `brain/embedder.py` | Singleton EmbeddingGemma loader — L2-normalized, MPS/CUDA/CPU auto, "Classification" prompt |
| `brain/stage2_embed.py` | §2 embed — reuse §1.4 narrative vectors, embed structured fresh; writes `embedding` + `embed_text` |
| `brain/stage_route.py` | §1 4-layer routing gateway (L4 cache / L1 policy / L2-L3 heuristic) → `route` S/H/T |
| `brain/enrich.py` | Structured `embed_text` decision — templated grounded summary via `s_mapper` + noise-filtered scalars |
| `brain/stage2_s.py` | §2.S Lane S orchestrator → `candidate_triples` (S/H-header) |
| `brain/s_mapper.py` | Deterministic field→triple rules for 18 integrations (6 passes, `_unwrap` nesting flatten) |
| `brain/stage2_t.py` | §2.T Lane T orchestrator → `candidate_triples` (T/H-body, +evidence_span) |
| `brain/extractor.py` | GLiNER2 lazy singleton — batched NER + schema-guided RE + type-constraint guard + dedup |
| `brain/stage2_v.py` | §2.V NLI fact-check gate → verified/rejected/needs_review + `review_queue` |
| `brain/verifier.py` | DeBERTa-v3-MNLI lazy singleton — `verbalize` → `entailment_score` → `verify_triple` |
| `brain/stage2_er.py` | §2.ER matchmaker → entity `kg_nodes` + `entity_resolution_map` + backfilled node_ids |
| `brain/er_matcher.py` | Pure ER logic — `normalize`/`is_droppable`/`canonical_key`/`alias_keys`/`match_exact` |
| `brain/embed_nodes.py` | §2.ERb entity-node embedding backfill (uses `er_matcher.normalize`) |
| `brain/stage3_kg.py` | §3 KG write — signal nodes, MENTIONS/REL/SHARED_ENTITY edges (hub backbone), facts |
| `brain/stage3b_edges.py` | §3b deferred weak edges — TEMPORAL_NEAR/REFERENCES/SIMILAR_TO (flag-gated, default no-op) |
| `brain/stage4_topics.py` | §4 topics — HDBSCAN discover + grounded populate (entity-vote hub-guard, geometry content-gate) |
