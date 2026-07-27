# Initiative End-to-End Fix Plan
### Overview · Identify · Validate · Decide · Measure — plus two surgical investigation tools

**Status:** plan for review. No code written yet.
**Scope:** everything from "Generate initiative" through Measure. **Act is NOT touched.** The
investigation is touched only by two additive tools + the result contract it emits.

---

## 0a. MEASURED ON YOUR LIVE DATABASE — read this first

Two facts I verified directly against the running ArcadeDB. They reframe the whole problem, and
neither was previously known.

**① YOUR ONE LIVE INITIATIVE IS 100% DANGLING.**
`IN-5` ("Promo-code validation defect causing checkout abandonment") in `ws_atmosphor` references
**670 distinct signal ids. Every one is a uuid v4. All 12,956 rows in `signal_clean` are uuid v5.
0 of 670 resolve — in either database.**

The `uuid4 → uuid5(_SIGNAL_NS, raw_id)` stabilisation (CLAUDE.md §0az) was itself **an unforwarded
id-space migration**. Every initiative created before it points at an id space that no longer
exists. This single fact explains a large share of what you are seeing: blank evidence panels,
"View records" showing nothing, empty clusters, dead deep-links. It is not only that the code
re-derives from missing sources — **the stored ids themselves are already void.**

Compounding it: `ws_atmosphor_kg` (the workspace KG the initiative is isolated to) contains
**0 `signal_clean` rows**. The real graph lives in the global `atmos_kg`. So even with correct ids,
workspace isolation would return nothing. **Any fix must include a migration + a backfill, or the
existing initiative stays empty no matter how good the new code is.**

**② A STALE INDEX IS LIVE ON `kg_nodes.node_type` AND RETURNS WRONG ROWS RIGHT NOW.**

```
SELECT count(*) FROM kg_nodes WHERE node_type='signal'   ->  12957
   ... fetching those same rows returns  12955 signal + 2 UMBRELLA
SELECT node_type, count(*) FROM kg_nodes GROUP BY node_type -> signal: 12955  (correct)
```

This is the exact defect class CLAUDE.md §0h documents for `signal_clean` — now live on `kg_nodes`.
Every `WHERE node_type=…` filter in `/api/data`, `/api/graph` and the facets is reading it. **Fix:
DROP+CREATE the index, and use `GROUP BY` for any count that must be exact** (measured 768 ms).

---

## 0. THE DIAGNOSIS — one structural defect, then the specific breaks

A 40-agent study plus direct verification found **145 defects (26 critical, 54 high)**. Almost all
of them are downstream of a single architectural mistake:

> **The initiative is a LIVE VIEW over an ephemeral investigation, not a SNAPSHOT of it.**

The initiative persists a thin projection and re-derives everything else on every read — from four
sources that, on the shipped code path, **do not exist**:

| The initiative reads… | Reality on the shipped (agentic) investigator |
|---|---|
| `memory.casefile.active_pin(thread_id)` → the case file | **Never written.** The chat lane is `ephemeral` and `return`s at `server.py:18680`, *before* the `memory.store_case_file` call at `:18698`. |
| `result["events"]` (14 call sites) | **Key does not exist.** `brain/read/agentic/tools.py:2591-2628` never emits it. |
| `result["subgraph"]` (7 call sites) | **Key does not exist.** Same place. |
| `_read_scope_cache(thread_id)` | **Unreachable.** The button posts the chat `remoteId`; the investigation minted its own `uuid4()` at `server.py:18490`. |

So: evidence collapses to the literal string `"Grounded fact cited in the investigation."`
(`server.py:6674`), event counts read 0, `event_signal_ids` is always `[]`, alignment is recomputed
by cosine on every open, and hypothesis/solution cards are LLM-rebuilt on first view.

**The fix is to invert ownership.** At the moment "Generate initiative" is clicked, build ONE
complete, self-contained snapshot — every node id, every evidence row's metadata, every alignment,
the locked metric — and persist it. Every later read becomes a pure projection. Post-initiative
evidence then **mutates that snapshot** instead of living in a parallel, read-only universe.

### 0.1 Why post-initiative evidence "does nothing"

It was **deliberately disabled**. Three independent layers block it today:

1. `_route_solution_cluster_to_decide` (`server.py:9295`) is a no-op returning
   `{"routed": True, "review_only": True}` — it mutates nothing.
2. `_integrate_solution_clusters_into_decide` (`server.py:9309`) is a *"Retired compatibility
   no-op"* returning `0`.
3. `_reconcile_post_creation_decide_artifacts` actively **deletes** legacy post-creation solution
   artifacts on every read.

And the only function that could create a solution — `initiatives.store.add_solution`
(`store.py:1834`) — has **zero callers repo-wide**. `attach_signal_to_solution` (`store.py:1871`)
rejects post-creation signals. So every solution's `attachments` is permanently `[]`, which means
solution confidence is permanently `null` and the whole worth-it/not-worth-it engine is inert.

### 0.2 Why one taxonomy cell is unreachable

`_classify_signal_v3` enforces "coherence": *a solution MUST be related* (`server.py:9913-9916`),
reinforced by the prompt (`:9878-9880`). So **`unrelated+solution` is collapsed to `statement`** at
classification time and can never exist — which is precisely the cell you need for "unrelated
solutions go to Decide as a new unrelated solution."

*(Adversarial pass correction: I initially said two cells were unreachable. Verified: exactly
**one** is — `unrelated+solution`. `noise` being forced to `unrelated` is consistent with your
spec, since noise stops at Identify either way.)*

### 0.3 Why Decide says BEST FIT and RULED OUT on the same row

Two independent computations that never consult each other:

- **BEST FIT** — `_attach_solution_hyp_fit` (`server.py:7942`) picks `best_fit_hyp_id` from
  `from_hyp_id` (tier 1) or raw **cosine similarity** (tier 2). Its own docstring: *"Computed fresh
  on every read, NOT persisted."* It **never reads `assessment`**.
- **RULED OUT** — the card's `status` string, set purely from `assessment` at `server.py:7057`.

Three aggravating factors: the solution-generating LLM is never told which hypotheses were ruled
out; the deterministic fallback `_template_solutions` mints one solution *per hypothesis* including
ruled-out ones and force-links each; and `_stamp_grounded` overrides a deliberate "addresses no
hypothesis" answer by forcing the solution onto the primary.

`assessment` is present on every card and is **never read anywhere in the initiatives frontend**.

---

## 1. DECISIONS — ANSWERED BY THE USER (binding)

**D1 — Unrelated statements → Identify ONLY. CONFIRMED.**
They sit in Identify. They never create a hypothesis, never reach Validate or Decide, and never
change any confidence. Unrelated **solutions** still flow to Decide (§Phase 4).

**D2 — METRICS: a derived POOL, allocated PER INITIATIVE. (REVISED — supersedes the earlier
"one simple metric" instruction.)**

Each initiative carries **four slots**:

| slot | meaning |
|---|---|
| `northstar` | the single primary metric for THIS initiative's problem |
| `supporting_1` | a dependent/contributing metric |
| `supporting_2` | a second dependent/contributing metric |
| `external_web` | **always present as a slot.** Carries ONLY web-scraped KG signals. Empty (but present and honest) when the workspace has no `web_scrape` data. |

The investigation derives a **POOL** of candidate metrics — deliberately **more than any one
initiative needs** — because one investigation may become N initiatives.

At "Generate initiative", after the AI proposes how many initiatives the investigation contains
(1, 2, 3, …) and the user picks, **each created initiative is ALLOCATED its own four slots from the
pool**, chosen by relevance to *that* initiative's specific problem. Two initiatives from one
investigation get **different north-star metrics**, each appropriate to its own issue.

This replaces the current `_scoped_result` shallow copy, which shares one unscoped
`tracking_metric` across every split initiative.

**D3 — NO regeneration from the same chat thread. CONFIRMED.**
Once an initiative exists for a thread, the user **cannot** regenerate it from that thread. They
must either **delete the initiative** and regenerate, or **run a new investigation**. The UI must
say exactly that, with both actions offered. The current `_maybe_refresh_existing` silent-refresh
behaviour is removed.

**D4 — Cluster identity across KG rebuilds: build it to data-warehouse standard.**
User direction: *"how do big data corporations, data lake or Snowflake, do this — I want that
level, considering all cases, edge cases and exceptions."* Designed in **§Phase 9**, after the
deep study. Not a "show a note" patch — a real identity/versioning/lineage design.

---

## PHASE 0 — Freeze the investigation→initiative contract

**Goal:** make the four missing inputs real, so nothing downstream is built on sand. This phase
alone fixes several symptoms outright.

| # | Change | Files |
|---|---|---|
| 0.1 | Emit `events` on the agentic result. The event scan **already runs** for the metric (`_build_event_scan`) — attach its output to the result instead of discarding it. Fixes `_derive`'s event totals, `tc.e`, `source_mix` outcome overlay, and impact. | `brain/read/agentic/tools.py` (finish result), `controller.py` |
| 0.2 | Emit `event_signal_ids` (the measured-event scope) directly on the result, so `derive_identify` no longer depends on the unreachable per-thread scope cache. | same |
| 0.3 | Emit `subgraph` **or** delete the seven dead readers. Recommendation: **delete the readers** — `evidence_chain` + `ref_to_id` already carry the survivor set, and the validate graph can be built from them. Cheaper and honest. | `initiatives/store.py:570`, `server.py:4563-4567,4712-4734` |
| 0.4 | Copy `graph_chains` into the result (computed at `detective.py:152`, never copied) so the report's causal block stops being empty. | `agentic/tools.py:2602-2618` |
| 0.5 | Make the four result exit paths emit a **consistent key set**; add a contract assertion test. | `agentic/tools.py:2447,2591`, `controller.py:1181,1835` |
| 0.6 | Stop depending on the case file entirely (see Phase 2.1). Also fix the ephemeral lane to store it anyway for chat follow-ups, and make the button carry the **investigation's** thread id. | `server.py:18670-18700`, `generate-initiative-button.tsx` |

**Verification:** a contract test that runs a real investigation and asserts every key the
initiative builder reads is present and non-empty.

---

## PHASE 1 — Two new investigation tools (surgical, additive)

**The registration recipe (4 edits — one hard-crashes the module at import if missed):**
1. `TOOL_NAMES` tuple — `brain/read/agentic/tools.py:191-203`
2. the `assert len(TOOL_NAMES) == 15` — **`tools.py:203`** (must be bumped to 17)
3. the tool-count string in `brain/read/agentic/prompt.py:73` + the teaching list
4. the JSON schema block (`parameters={...}`) around `tools.py:2668+`, the handler `_h_<name>`
   generator, and a `_TOOL_WATCHDOG_SEC` entry at `tools.py:948`

### 1.1 `scan_web_signals` — the web-signal KG scanner

> **Framing correction from the adversarial pass:** scraped nodes are *already reachable* —
> `search_kg` accepts `integrations`, so `search_kg(integrations=['web_scrape'])` works today. The
> problem is **discoverability and guarantee**, not capability: the model almost never chooses it
> (the study measured 34 discovery calls in one run with `judge_evidence` never called at all). So
> this tool earns its place through (a) being **kernel-run on every investigation**, (b) carrying a
> **receipt**, and (c) **unioning its finds into the result**. Build it as a thin, guaranteed
> wrapper over the existing retrieval, not as a new retrieval stack.

- Implementation home: **`brain/read/agentic/probe.py`** (the template the four newest tools use).
- Retrieval: `KGStore.semantic(integrations=['web_scrape'])` — the primitive already exists
  (`kgstore.py:300-345`).
- Returns: node ids + text + source domain + a **receipt** (the exact filter that reproduces it).
- **Run automatically by the kernel on every investigation**, using the `check_coverage` precedent
  (`tools.py:2629-2654`) — the study showed the model reliably *doesn't* choose such a tool when
  discovery tools look cheaper. Also model-callable.
- **Critical ride-through:** its finds must be UNIONed into `external_signals._node_ids`
  (`tools.py:2525-2541`), or they never reach the initiative.
- **Remove the 60-id cap** at `external_signals.py:399` — it silently truncates every crawl.
- Must respect the ordering rule: publish `ctx.final_result` FIRST, attach after.

### 1.2 `derive_metrics` — derive the METRIC POOL during the investigation (D2)

- Replaces the post-answer sidecar (`controller.py:1031/1092`) entirely — the sidecar is deleted.
- **Derives a POOL, not one metric.** Enumerate the grounded event menu once
  (`evidence_tools.classify_events`), then pick **K candidate metrics** (K sized to the number of
  distinct problems the investigation found — see §2.9 — with a floor of ~6 so a 3-way split always
  has enough to allocate). Every candidate is **menu-locked**: the LLM may only choose events
  FieldIndex actually found. That grounding lock is the anti-hallucination guarantee and must stay.
- Each pool entry carries the full receipt: `name`, `definition`, `type`, `direction`, `formula`,
  `numerator`/`denominator` (events · count · recipe), `value`, `value_display`, `window`,
  `suitability`, `derivation_reasoning`, and a `role_hint ∈ {northstar, supporting, external_web}`.
- **The `external_web` candidates are derived from KG `web_scrape` signals** — NOT from the
  process-global latest-scrape file the current external slot reads (`server.py:5897-5931`), which
  is outside the initiative's substrate and reverts to an unrelated crawl. This is what makes the
  external slot part of the same unified signal set as everything else.
- **Hard dependency:** metric derivation needs the **FULL graph**. Handing it `ctx.kg` (LazyKG)
  silently under-scans instead of failing. Must use the full KG.
- **Budget nesting (this codebase's documented recurring defect — 5 prior instances):** at the
  default 150s watchdog this tool is *structurally guaranteed* to be abandoned. Give it an explicit
  watchdog derived from its own inner budgets and **assert the nesting at import**.
- Pass a real `measure_window` so every metric is time-scoped. Today every metric is corpus-wide,
  which silently disables the suitability check and makes every `delta_from_baseline` meaningless
  against the 14-day reading window.
- Result key: `metric_pool` (list). `tracking_metric` stays as the allocated per-initiative object,
  written at create (§2.9).

> **Corrections from the adversarial pass** (I had two of these wrong):
> • The sidecar is **not** lost after `final` — `_run_metric_sidecar` is a **blocking join on the
>   line immediately before `em.final`** (`controller.py:2178-2179`). Moving it into a tool is still
>   right (it makes the pool part of the reasoned run and removes a whole cap), but "the metric is
>   emitted too late" was wrong.
> • The 12s `METRIC_SCAN_MAX_SEC` join is a **deliberate, documented sub-budget already accounted
>   for in `_metric_sidecar_floor`** — it is a tail risk, not an un-asserted nesting inversion. The
>   new tool still needs its own asserted watchdog, but this is not a 5th instance of that defect.
> • **Constraint that survives:** external-metric enrichment is **server-side only** and wired to
>   exactly two relay events (`metric_derived`, `final`). Moving derivation earlier changes which
>   event carries it — the relay must be rewired or the external slot silently empties.

---

## PHASE 2 — Compute everything at Generate-initiative (the snapshot)

**Goal:** one atomic build; every later read is a pure projection.

| # | Change |
|---|---|
| 2.1 | **Build + persist the evidence catalog at create.** `_build_evidence_catalog` already produces exactly the right rows (ref → `node_id`, `integration`, `stream`, `label`, `quote`, `time`) from `result["facts"]` + `ref_to_id` + `ref_meta` — all of which the result *does* carry. Run it once at create, store as `evidence_catalog` on the doc. **This single change kills the "Grounded fact cited" class, the case-file dependency, and the cross-investigation contamination.** |
| 2.2 | **Build + persist hypothesis CARDS at create** (LLM polish runs once, not per view). Store `hypotheses` + `hypotheses_v` + `hyp_polish`. |
| 2.3 | **Build + persist solution CARDS + the alignment matrix at create** (see Phase 5 for the alignment fix). Store `solutions` + `solutions_v` + per-solution `hyp_fit`/`best_fit_hyp_id`. |
| 2.4 | Persist `cluster_signals` (currently computed then thrown away), the full `event_signal_ids`, and the **complete** web-signal set. |
| 2.5 | **Make every GET pure.** Delete from read paths: `_rededup_solution_signals` (EmbeddingGemma + O(n²) NLI + DB writes on a GET), the inline LLM signal labelling, the 16-file re-ingest migration, `_backfill_post_statement_evidence`, `_reconcile_post_creation_decide_artifacts`, the lazy `_generate_default_solutions` backfill, and the per-read `_attach_solution_hyp_fit` embedding pass. Move any still-needed migration to a one-shot at create/upgrade. |
| 2.6 | **Kill the 4-5s Overview/Identify freshness poll** (`InitiativesPage.js:2233-2250`) — it re-runs the entire heavy detail path forever while the tab is open. Replace with an event-driven refresh on mutation. |
| 2.7 | `list_initiatives` — add column projection + a LIMIT (currently fetches every full document). |
| 2.8 | Raise `_normalize_raw_hyps` cap from 8 to `_HYP_MAX` (24) so post-initiative hypotheses stop silently vanishing and the routing loop stops re-minting them. |
| 2.9 | **METRIC ALLOCATION (D2)** — new `brain/read/metric_alloc.py` (~200 lines, **no LLM, no DB, no I/O** — a pure function of the frozen pool + frozen group definitions, so it runs in the split endpoint's request thread). Detail in §2.9a below. |
| 2.10 | **Fix `_scoped_result`** (`server.py:5410`): it shallow-copies, so `tracking_metric`, `external_signals`, `facts`, `ref_meta`, `coverage`, `stats`, `grounding` are currently shared **unscoped** across every split initiative. Each split must get its own allocated metrics (2.9), its own evidence catalog subset, and its own external-signal subset. |
| 2.11 | **D3 — block regeneration.** Remove `_maybe_refresh_existing`. `POST /api/initiatives` on a thread that already has an initiative returns a structured refusal the UI renders as: *"This chat already produced initiative IN-N. To regenerate, delete it first — or run a new investigation."* with both actions wired. |

**Verification:** instrument the detail/hypotheses/solutions GETs and assert **zero** LLM calls,
zero embedder calls, zero writes. Assert a cold open renders fully in one request.

### 2.9a — The metric pool + allocation, concretely

**The structural move: candidates are GENERATED BY CODE; the LLM only names and ranks.**
This makes the anti-hallucination lock *free* (a candidate built from menu values cannot be
off-menu — `_valid_spec` becomes an assertion, not a filter), collapses **two** LLM calls to
**one**, and keeps the pool reproducible when the model is unreachable.

**Pool generation** — `metric.enumerate_pool_candidates(menu)`. For each integration's
success/failure/neutral sets, emit six deterministic shapes: success_rate, failure_rate,
per-failure rate, per-failure count, per-success count, volume count (top-K per event,
`METRIC_POOL_PER_EVENT=3`). "Numerator ⊆ denominator" and "single integration" hold **by
construction**. Raw yield ≈70 → dedup by the existing `_spec_identity` → **rank before computing**
(compute is the only expensive part) on a pure key `(-outcome_priority, -sample_size,
-integration_rank, candidate_id)` → truncate to `METRIC_POOL_SIZE=12`. Compute with a memoised
`_count_replay` keyed `(integration, streams, values, window)`, so the shared `S+F` denominator
collapses the classify calls to ≈ `POOL_SIZE + n_integrations`.

**The single LLM call** returns only `{candidate_id, metric_name, definition,
derivation_reasoning, preference 0..100}` for ids it recognises. It **may not add, remove or alter
a numerator/denominator**; unknown ids are dropped; omitted ones keep their deterministic template
name. So an LLM failure changes *names and ordering preference only* — never membership, never a
number. (This is the repo's own §0l doctrine: keep hosted models off the load-bearing path.)

**Allocation scoring**, per group `g = {label, hyp_ids}` — a weighted token bag from the group's
hypothesis statements (w3), `mechanism[]` steps (w2), evidence-signal labels (w1), group label
(w2), and `root_cause` (w1, constant so it never breaks ties):

```
score(c,g) = 0.45 * weighted_term_overlap
           + 0.25 * (c.integration ∈ g.integrations)
           + 0.20 * {suitable 1.0, suggestive 0.6, not_measurable 0.0}
           + 0.10 * outcome_affinity(failure-shaped candidate ↔ failure-shaped group)
```
Rounded to 6 dp before comparison so float noise can never reorder.

**Assignment:**
- **north-star — globally exclusive.** All `(g,c)` pairs sorted on a *total* order
  `(-score, pool_rank, candidate_id, group_index)`, greedily taken when neither side is used.
  |G|≤4 × |P|≤12 = 48 pairs, so greedy on a total order is deterministic and indistinguishable
  from optimal at this size — Hungarian isn't worth the dependency.
  **Pool exhaustion:** remaining groups get their best already-used candidate, stamped
  `{"exclusive": false, "shared_with": [...], "degraded": "pool_exhausted"}` — honest degradation
  beats fabricating a fifth metric or leaving a group unlockable.
- **supporting_1/2 — per group, may repeat across groups.** Excluding its own north-star and any
  `_spec_identity` collision with it (so "success rate" and "failure rate" of the same funnel can't
  both be picked). Cross-group reuse is **deliberate**: the complementary failure rate genuinely is
  the right supporting metric for two related initiatives, and forcing exclusivity there would push
  a group onto a worse metric to satisfy a constraint nobody asked for. **Only the north-star is a
  one-owner identity.**
- **external_web — ALWAYS emitted.** Scored on term overlap alone; when the external pool is empty
  the slot still ships with `status:"no_external_data"` and a `reason ∈ {no_scraped_corpus,
  off_topic, …}`. Derived from **KG `web_scrape` signals** via the existing
  `external_signals._fetch_rows` path (one bounded scoped SELECT, memoised, measured 2.5s) —
  **never** the process-global scrape file that `_enrich_external_metric` reads today.

Eligibility filter mirrors `_computed_ok` **and** `_metric_is_lockable`, so a null-valued
north-star can never silently block the whole Measure lock.

---

## PHASE 2b — OVERVIEW (the first screen you named)

Overview is where the locked metrics land and where the initiative's headline numbers live. Four
verified defects, all fixed here:

| # | Defect | Fix |
|---|---|---|
| 2b.1 | The **4-5s freshness poll** re-runs the entire heavy detail path forever while Overview or Identify is open (`InitiativesPage.js:2233-2250` → `server.py:3679`). This is the single largest cost in the product. | Replace with a cheap freshness endpoint (Phase 7.1) + event-driven refresh on mutation. |
| 2b.2 | The **"Correlations" stat is hardwired to 0** — `data.validate.corr` is never produced by any backend path (`validate` is only ever `{graph, confidence}`). | Delete the stat with the Correlations subsystem (Phase 7.4), or replace with a real number. |
| 2b.3 | **Metrics don't render** — `tracking_metric` is `{}` whenever the sidecar was abandoned, and there is **no repair path** (it is written only by the create INSERT, and the UI hides the Lock button when empty, so the initiative is permanently stuck). | Phase 1.2 makes derivation part of the run; Phase 2.9 allocates the four slots; add re-derivation. |
| 2b.4 | Event counts read **0** on every chat-created initiative because `result["events"]` does not exist. | Phase 0.1. |

The four allocated metric slots (north-star, two supporting, external-web) render on Overview with
their formula receipt, and are the same objects Measure later tracks — one source of truth.

---

## PHASE 3 — Validate: real evidence + node detail

| # | Change |
|---|---|
| 3.1 | Render pre-initiative evidence from the persisted catalog: integration logo, label, quote, time, outcome — instead of `F1`/`F3`. The frontend is **already correct**; it renders the logo and the full KG record whenever `integration_slug` + `node_id` are supplied. |
| 3.2 | Lift `useKgNode` + `KgNodeMeta` out of `HypothesesView.js` into a shared module (`KgNodeMeta` is not currently exported) so **Decide can reuse the same detail panel** — Decide has none today. |
| 3.3 | Post-initiative evidence rows: render source (livechat/page/transcript), a **kind** badge (statement/solution/noise), a **relatedness** badge, and click→detail. Requires storing the KG node id where one exists (web_scrape signals *do* live in the KG but are currently unreachable from these rows). |
| 3.4 | Surface *why* a post-evidence row is unlinked — today it silently renders "None linked yet" for six different reasons. |
| 3.5 | Give E-refs (telemetry) an honest source chip; they can never have an integration logo by construction. |

---

## PHASE 4 — Post-initiative routing engine (the growth engine)

**Goal:** the ticket grows. Implement the full 6-cell taxonomy, at attach time, synchronously.

**4.1 — Extend the classifier to 6 cells.** Remove the "a solution MUST be related" coherence clamp
(`server.py:9902-9916`) and the prompt hard rule (`:9878-9880`). Emit `relatedness ∈ {related,
unrelated}` × `kind ∈ {statement, solution, noise}` independently. Keep the deterministic
degenerate-text floor (a greeting is never a solution) and the content-hash cache.

**4.2 — Routing table (implemented, not aspirational):**

| cell | destination | effect |
|---|---|---|
| related + solution | **Decide** | align to an existing solution → group it (`×N`); else **create a new solution** |
| related + statement | **Validate** | attach to best-fitting hypothesis + **raise its confidence**; fits none → **create a hypothesis** |
| related + noise | Identify only | no confidence change, no onward flow |
| unrelated + solution | **Decide** | align to an existing solution; else create a new one **labeled "unrelated"** |
| unrelated + statement | Identify only | (per D1) |
| unrelated + noise | Identify only | no confidence change |

**4.3 — Un-retire the Decide carry.** Replace the two no-ops with a real
`route_post_solution_to_decide`: match against existing solutions (embedding + NLI, using the
**correct `[SEP]` pair encoding** — the Decide guard still uses the broken `</s>` encoding that
`brain/verifier.py` documents as wrong), then either group or call `add_solution` (which finally
gets its first caller). Add a `provenance` field (`post_initiative`, `unrelated`) and a real
`group_count`.

**4.4 — Make attachments real.** `attach_signal_to_solution` must accept post-creation signals.
This is what unblocks solution confidence, worth-it/not-worth-it, and impact scoring — all three of
which are currently structurally inert because `attachments` is permanently `[]`.

**4.5 — Loosen the statement gates.** Today a supporting statement only raises confidence if it
*also* clears a 0.55 cosine match **and** an LLM stance of support/counter; hypothesis creation
additionally requires a 0.72 model-confidence floor. Both drop real evidence silently. Re-tune and
make every drop visible.

**4.6 — Fix the double-count.** A post-initiative supporting statement is counted **twice** on every
non-primary hypothesis (`server.py:7038-7040` and `:7046-7050`).

**4.7 — Fix the misleading Identify copy.** For `kind === "solution"` the UI says solutions "move to
Validate as signals you score against hypotheses" — it attaches the scoring semantics to the wrong
kind. Rewrite both post-phase subtitles to match the routing table above.

**4.8 — THE CONFIDENCE PROPAGATION CHAIN (this is the "ticket keeps growing" mechanic).**
Today this chain is broken at every link. Build it as one explicit, auditable pipeline:

```
post-initiative signal
   → (related + statement)  → attaches to hypothesis H
        → H.confidence_pct rises        (evidence count + source diversity, bounded)
   → H's confidence feeds every solution ANCHORED to H
        → solution.confidence / priority rises
   → the initiative's confidence is recomputed from its hypotheses
        → initiative.confidence_pct_effective rises
noise / unrelated-statement → contributes NOTHING at any link
```

Specific defects this must fix, all verified:
- **Solution confidence is permanently `null` for every initiative created by current code.** The
  gate requires direct attached evidence, and `attach_signal_to_solution`'s only call site
  (`server.py:8450`) is unreachable for a new initiative — so `attachments` is always `[]`. This is
  documented as deliberate, but it makes the entire worth-it engine inert. Phase 4.4 unblocks it.
- **Two confidence formulas anchor the two numbers on the same page** and on the shipped
  investigator they can never agree: `_hyp_overall` (`server.py:7072-7079`) vs
  `_initiative_base_conf` (`:7224-7250`). Collapse to ONE.
- **A supporting statement is counted twice** on every non-primary hypothesis (`:7038-7040` and
  `:7046-7050`).
- **Displayed vs counted post-evidence are two different computations** over two different inputs —
  a row shown as "Supporting" may contribute nothing, and vice versa. Worse,
  `_enrich_hypothesis_statement_evidence` classifies against the AI's **relatedness prose**, not the
  signal's own text (`:6838-6848`).
- **`apply_file_update` destroys the band-anchor invariant** (`store.py:2053-2068`), re-labelling
  with different cut points and desynchronising the Validate factor bars from their own total.
- **"Mark as evidence" promises routing it cannot do** — the target keys are popped
  (`:10143-10146`), so it can never reach a hypothesis or change confidence, while the UI says it will.

---

## PHASE 5 — Decide: one alignment truth

**5.1 — Eliminate the contradiction at its root.** ONE alignment computation, computed at create,
**persisted**, and **assessment-aware**: a `ruled_out` hypothesis can never be `best_fit_hyp_id`.
Also: tell the solution-generating LLM which hypotheses were ruled out; stop `_template_solutions`
minting a solution per ruled-out hypothesis; stop `_stamp_grounded` overriding a deliberate
"addresses no hypothesis".

**5.2 — Render `assessment`.** It is on every card and read nowhere. Fix `HYP_STATUS_TONE`
(`DecideView.js:26-31`) — it contains none of the four strings the server actually emits, so
"RULED OUT" currently renders in a random hash-derived hue instead of danger red.

**5.3 — Grouping: extend, don't build.** *(Correction: my earlier claim that `×N` is a
same-source duplicate count was **refuted**.)* `_rededup_solution_signals` already folds by **same
meaning** — `_decide_same_solution` (`server.py:8791`) = embedding cosine **+** an NLI check. So a
real semantic grouping engine exists. Two gaps remain: (a) the fold happens **on every read**
instead of once at ingest (Phase 2.5), and (b) the folded group never becomes a Decide **solution**
— it dies in the review queue (Phase 4.3). Reuse the existing fold; fix where it runs and where it
lands.

**5.5 — Fix the NLI encoding.** `_decide_contradiction` (`server.py:7561-7577`) is the **last code
path in the repo** still feeding DeBERTa the mis-tokenized `f"{premise}</s>{hyp}"` single-string
form. `brain/verifier.py:58-67` documents this exact encoding as out-of-distribution and measured
the fix as a strict Pareto improvement (AUC 0.9342 → 0.9657). Since this NLI call is the **only**
thing preventing two opposite interventions from merging into one solution, it is load-bearing.

**5.4 — Let an aligned proposal actually be accepted** without requiring its solution to be the
*current* one, and make "Accept" attach it to the solution rather than skipping Decide and creating
an Act task.

---

## PHASE 6 — Measure: track the locked metric

**6.1 — Lock all four slots, per slot.** Today `_metric_is_lockable` gates the **entire set** on the
north-star's value alone — a set whose north-star computed `None` (denominator 0) but whose
supporting slots have real values locks **nothing**. Change to **per-slot lockability**: each slot
freezes its own baseline independently; a slot with no value locks as `pending` with an honest
reason rather than sinking the other three. `external_web` with no web data locks as
`no_web_data` — present, visible, and not an error.

Measure then renders four tracked series (north-star prominent, two supporting, one external-web),
each with its own baseline, snapshots and delta.

**6.2 — A repair path.** `tracking_metric` is written **only** by the create INSERT, and the UI
hides the Lock button when it is empty — so a metric-less initiative is permanently stuck. Add
re-derivation.

**6.3 — Window consistency.** The baseline is counted corpus-wide but every reading uses a 14-day
window, so every `delta_from_baseline` is meaningless. Fix by giving the metric a real window at
derivation (Phase 1.2) and using the same window for baseline and readings.

**6.4 — Ship → Measure.** Take an **immediate first reading** at Ship (today the series stays empty
for up to an hour). Close the second path that reaches `stage=='measure'` without arming
monitoring. Make the status actually become `shipped`.

**6.5 — Per-initiative reading interval (new).** Add `measure.interval` ∈ `{1m, 5m, 10m, manual}`
with: a UI control in `MeasureView.js`; persistence on the measure object; a scheduler that honours
per-initiative cadence (the current poller is a single global hourly knob); idempotent snapshots
keyed by bucket; and per-workspace scoping. Also un-hide the manual "Take a reading" button
pre-ship.

---

## PHASE 7 — Dead code + performance

**Verified dead (safe to delete):**
- The **entire async build subsystem**: `create_pending`, `finish_build`, `set_build_status`,
  `get_build_status`, `request_build_cancel`, `mark_build_cancelled`, `fail_build`,
  `list_stale_builds`, `bump_build_attempt`, `_spawn_initiative_build`, the build watchdog, and the
  frontend's `pollBuild`/build-status UI. `create_pending` has zero callers; `_spawn_initiative_build`
  is only reachable from a watchdog that can never find a stale row.
- `_integrate_solution_clusters_into_decide` (retired no-op) — replaced by Phase 4.3.
- `_worth_band` (zero callers), and the dead `derive_identify` branches that read `subgraph` /
  `scope_records` on the shipped path.

**Bugs to fix in passing:**
- `POST /api/initiatives/{iid}/decide/proceed` **does not exist** but the UI calls it — a live
  "Proceed to Decide" button 404s.
- Initiative discussion messages live in a **process-global Python dict** — they vanish on reload
  and are **shared across workspaces**. (Tenant-isolation issue; fix or remove.)
- Switch the cluster drill-down to the **existing, correct, currently unused server-side endpoint**
  `GET /api/initiatives/{iid}/cluster/{idx}/records` (`server.py:4095`) — it is order-preserving and
  paginates properly, where the CustomEvent deep-link does neither.
  *(**Correction:** my earlier claim that the `node_ids` query string is truncated at ~64 KB was
  **refuted** — uvicorn runs on httptools, which has no request-line/header size limit; a live
  195 KB GET with 5,000 uuids returns 200. Truncation is not a reason. Order and pagination are.)*
- **Add indexes on `initiatives(id)` and `initiative_files(initiative_id)`.** Both types declare
  **zero** indexes today, so every `WHERE id=:id` / `WHERE initiative_id=:iid` is a full type scan
  (`EXPLAIN: SCAN WITH FILTER BUCKET`). The project's no-index rule is specific to `signal_clean`
  (CLAUDE.md §0h) and does **not** apply here — this is a large, safe win on every initiative read.
- **Migrate the server read path to the materialized `kg_edges` endpoint columns.** The write path
  added and backfilled `from_node_id`/`to_node_id`/`edge_type` (verified 66,078/66,078 populated and
  indexed), but `server.py` still uses `outV()`/`inV()` traversal functions, which cannot use an
  index (CLAUDE.md §0az measured 12-66× on exactly this).
- Cluster membership is proven against `signal_clean` but `/api/data` queries `kg_nodes` — two
  different populations, so some cluster members can never be shown. Reconcile.
- Quarantined scraped rows enter Identify but have no KG node → same problem. Filter on
  `scrape_scope_status`.
- Give `web_scrape` a real **globe logo** (one already exists) instead of the neutral "W" chip, and
  a `LOOKUP_FIELD_PATHS` entry so its records resolve metadata like every other integration.
- **Un-cap `_signal_cluster`** (`initiatives/files.py:342`): it hardcodes `sample: sigs[:40]` and
  `signals: sigs[:40]` with no knob, while `count`/`ids_total` and the solution/statement/noise
  tallies are computed from the **full** list. Both post-initiative consumers (Validate's evidence
  projection, Decide's review queue) read only the capped 40 — so beyond 40 signals the counts and
  the rows disagree, and evidence silently disappears.
- **Fix `derive_identify` ordering bias:** web_scrape ids are appended **last** and then the list is
  truncated at `INITIATIVE_SIGNALS_CAP=120`, so scraped signals are structurally first to be cut
  from `signals_list`. (Latent today; becomes real the moment the 60-cap is lifted.) Interleave or
  cap per source instead of appending.

---

## PHASE 8 — Scrape → KG → investigation ordering

**Today the entire ordering guarantee lives in browser JavaScript**
(`investigation-gate-card.tsx:192-237`), and **every** exit path from its wait loop dispatches the
investigation anyway — including timeout, ownership loss, and KG-ingest **failure**. The server has
no precondition at all.

**Confirmed mechanism:** after `SCRAPE_KG_MAX_DRAINS=3` (`server.py:18984`) the coordinator reports
`status="complete"` (`:19099-19111`) **even when the worker receipt still carries
`chain_skipped`/`pending_after`** — and the gate card branches on that status. So "complete" is a
**bounded give-up**, not a completion. `drain_attempts` is also never reset when a new pass is
scheduled, so the re-queue budget is burned by mid-scrape passes and unrelated workspace work.

**Fix:** move the gate server-side. The investigation request carries a `require_scrape_id`; the
server blocks until that scrape's KG ingest is **genuinely** drained (`pending_after == 0` and no
`chain_skipped`), or fails the run with an honest error rather than silently investigating an
incomplete graph. Report `partial` as a distinct status from `complete`. Reset `drain_attempts` per
scheduled pass.

---

## PHASE 9 — Signal identity, versioning & lineage (D4, warehouse-grade)

Designed against the live DB. The shape is **Kimball + MDM**, not Iceberg: we have one mutable
graph store and no immutable file layer, so we buy the guarantee with a **materialized manifest**
and an **xref**, not with snapshot files.

### 9.1 Three keys (only one is new)

| role | value | today |
|---|---|---|
| **Business (natural) key** | `(integration, stream, external_id)` | already computed at ingest from the stream's declared `primary_key`, incl. compound (`ingest/engine.py:77-86`); the revision path **already** keys its content-hash comparison on exactly this triple (`:490-499`). Measured **99.94% unique** — 12,948 distinct for 12,956 rows, **8 real collisions** (e.g. `slack/channels/C_ENG_IOS` has two current rows). Needs a `content_hash` tiebreaker. |
| **Surrogate / version key** | `signal_id = uuid5(_SIGNAL_NS, raw_id)` — **UNCHANGED** | `brain/stage1_semantic.py:127`; stays `kg_nodes.node_id` |
| **Durable key (NEW)** | `sref = uuid5(_SREF_NS, "integration\|stream\|external_id")` | what an initiative pins |

The critical insight: **`signal_id` is a VERSION key doing a DURABLE key's job.** `raw_id` is
`uuid4()` minted per *ingest revision* (`ingest/engine.py:93`), so editing a Jira ticket
hard-deletes the old row and vertex (`:249-250`) and mints a new id — **no rebuild required.**
The lineage to repair this **already exists with zero readers**: `previous_raw_id` is written at
`ingest/engine.py:115` and read by nothing.

### 9.2 Two new structures

- **`signal_ref`** (workspace KG) — the MDM xref: `sref` → current `signal_id`/`raw_id`, plus
  `content_hash`, `status ∈ {current, superseded_source, purged}`, and a bounded
  `prev_signal_ids` forwarding ring (cap 5). **Deliberately survives `run_all._reset()`** — it is
  the only derived table that does.
- **`kg_builds`** (workspace KG) — an append-only build ledger: `build_id` (UNIQUE), monotonic
  `seq`, `mode`, `status`, `kg_sig`, **`id_space`**, counts, `drain{remaining, stalled}`.
  `_kg_signature()` (`server.py:5154`) is ~90% of this already and is simply never persisted.

- **`initiatives.pin`** — the materialized manifest stamped at create: per reference
  `{sref, signal_id, integration, stream, external_id, content_hash, label, build_id}`.
  **186 bytes/entry measured** → a 670-reference initiative costs ~125 KB. **O(pin), never
  O(graph)** — that is the central property.

### 9.3 The 5-state resolution ladder (never silently drops)

| state | meaning |
|---|---|
| `current` | resolves — render normally |
| `superseded → <new_id>` | the source record was edited; follow `superseded_by_raw_id` forward, **capped at 10 hops** (a corrupt chain must not loop), then `chain_truncated` |
| `present_not_in_graph` | in `signal_clean`, not in `kg_nodes`. Sub-classified from columns already on the fetched row: `quarantined` (web_scrape + `scrape_scope_status`) vs `not_drained` (transient if head build is `running`; **permanent** if complete/halted with `drain.remaining > 0`) |
| `id_space_mismatch` | the uuid4→uuid5 case. **Whole-pin short circuit** — report it once, not 670 times |
| `gone` | purged or genuinely absent |

**Tier A fast path:** when `pin.build_id == head kg_builds.build_id`, drift is impossible by
construction — render immediately, run **zero** queries. That is the common case for a fresh
initiative, so the normal path costs nothing.

### 9.4 Hard prerequisites (each independently shippable, do first)

1. **ONE-LINE FIX — `brain/ingest_scrape.py:217`.** It mints `signal_id = str(uuid.uuid4())` while
   `stage1_semantic.py:127` uses `uuid5(_SIGNAL_NS, raw_id)`. **Verified.** Every scraped signal
   reference is therefore guaranteed lost on the next rebuild. Changing it to the uuid5 form makes
   the re-mint produce the identical value — nothing else needs to change.
2. **Repair the live stale index** on `kg_nodes.node_type` (§0a②) — DROP+CREATE. A resolver built
   on a stale index computes wrong drift. **Hard prerequisite, not hygiene.**
3. **Persist `build_id`** at the end of `run_all`/`run_incremental`. Free; every later step reads it.

### 9.5 Edge cases the design must handle (all verified present today)

- **Torn rebuild window:** `_reset` deletes `signal_clean` (`run_all.py:107`) while
  `stage3_kg.reset()` deletes the signal vertices ~14 stages later — for the whole rebuild the two
  populations disagree. Refuse to pin, and refuse to resolve, while head build is `running`.
- **Config-only churn:** `content_hash` is computed over the **projected** payload, so changing
  field selection in the Ingestion UI mints new ids from byte-identical source content.
- **Threshold churn:** changing a dedup threshold or the embedding model re-partitions near-dup
  clusters on the next full rebuild → **mass survivor re-election → mass id churn from a config
  edit, with no migration and no warning.** This must at minimum be detected and reported.
- **Webhooks bypass revision tracking entirely** — the receiver DELETEs by business key and INSERTs
  a fresh `uuid4` raw_id with no content-hash comparison and no `_retire_revision`.
- **Entity and topic ids are hopeless by construction** — both are `uuid4()` and both are
  wholesale-deleted and re-minted on every full rebuild (`stage2_er.py:122/:45`,
  `stage4_topics.py:505/:78`). A pinned entity id is **guaranteed** dangling. Validate must resolve
  entities by label, or stop pinning them.
- **Synthetic ids** (`__problem__`, `__cluster_N`, `server.py:4593-4601`) — tag at pin time and
  exclude from resolution. 7 of the live initiative's references are these.
- **Never count by `node_type` through indexed equality** (§0a②). `GROUP BY` only.
- **Assert the returned row count against the IN-list length** — `/api/data` silently truncates at
  `nids[:5000]`, which would otherwise read as drift.

### 9.6 ⚠️ ADVERSARIAL PASS: 8 OF 9 LENSES RETURNED **BROKEN** — mandatory revisions

I attacked the designs above with 9 independent adversarial agents (data-loss, scale, concurrency).
**Eight came back BROKEN.** The design is *not* shippable as first drafted. Every revision below is
required; I have verified the load-bearing ones myself.

**R9.1 — The prescribed mitigation destroys the index it protects.** The design said to register
`signal_ref.sref` in `repair_stale_indexes`. That loop collects every index where `cols == [col]`
**without checking `unique`** (`brain/schema.py:236`) and DROPs them — silently destroying the
UNIQUE constraint, after which ArcadeDB rejects UPSERT. **Fix: never register `signal_ref` there.**

**R9.2 — The durable key is NOT unique, so UPSERT is unavailable.** *I measured it:*
**12,956 rows → 12,948 distinct `(integration, stream, external_id)` → 8 keys with 2 rows
(0.06%), 0 null external_ids.** (The attacker claimed "half the mapping" — that is wrong; the real
number is 8. But 8 is enough: a UNIQUE index cannot be created, and ArcadeDB UPSERT requires one.)
**Fix: non-unique index + the DELETE-by-key-then-INSERT CONTENT pattern the ingest layer already
uses (§0t), plus a deterministic tiebreak on `(content_hash, raw_id)` and an explicit `ambiguous`
flag.** Never silently pick a winner.

**R9.3 — Tier A's "zero queries" is a FALSE guarantee, and worse than today's code.**
`build_id` equality does **not** imply no drift: `_retire_revision` hard-deletes a `signal_clean`
row and its vertex during an ordinary **sync**, with no build in between. So a deleted record would
render as live behind a confident zero-query fast path. **Fix: a `content_rev` counter bumped by
BOTH the brain and the sync path; Tier A requires both `build_id` and `content_rev` to match.**

**R9.4 — The manifest must NOT live inline on the initiative document.** `list_initiatives` does
`SELECT *` with no projection, so 500 initiatives × a ~1 MB manifest makes the list endpoint
unloadable. **Fix: a separate `initiative_pin` type keyed by initiative id, never touched by list
queries** (this also subsumes the Phase 7 projection fix).

**R9.5 — Three O(n) operations must be deleted from the design.** (a) Preloading `signal_ref` into
a dict (~500-600 B/row → GB at 10M). (b) `GROUP BY sref` for repair — `sref` is high-cardinality, so
it returns one group per row. (c) The `superseded` lookup as a **per-entry full table scan**
(measured ~10 s/entry at scale → Tier C never completes). **Fix: bounded chunked IN-lookups only,
and an index on the forwarding column.**

**R9.6 — Stop resolving entity/topic ids by label.** Entity ids are `uuid4` and wholesale re-minted
every rebuild; label collisions are massive (an entity named `events` has ~2M candidates). Guessing
produces **wrong attribution rendered confidently** — strictly worse than today. **Fix: report
`entity_rebuilt` and stop pinning entity ids in Validate; pin the signals, resolve entities live.**

**R9.7 — Two operational traps.** (a) Clicking **Stop** during a rebuild leaves a `running` head
build forever, and "refuse to pin while running" then **permanently denies initiative creation**
with no operator-visible cause — needs a staleness timeout + recovery. (b) `split_initiative_ep`
**deletes the existing initiative first** (`server.py:5452-5458` → `delete_initiative`), destroying
its Measure snapshots. Splitting must never delete a shipped initiative's series.

### 9.6b — Metric design revisions (same pass)

- **The memo key does not match the function it memoises** → the compute budget is under-sized ~4×.
- **At scale every menu count is a truncated, arbitrarily-ordered 20k slice** unless `limit=-1` is
  actually in force (§0az) — so a locked baseline would be a ratio over an arbitrary sample.
  **Assert the row count against the expectation; never lock a metric derived from a capped scan.**
- **The hourly Measure poller is already over budget at 1 slot; 500 initiatives × 4 slots breaks
  it.** Needs slot-aware batching with shared reads per recipe — this is a hard prerequisite for
  the four-slot model, not a follow-up.
- **Allocation needs a minimum-score floor.** With 12 candidates and 3 groups, exhaustion never
  fires, so a third group silently receives a badly-matched north-star. Add a floor and stamp
  `degraded: "poor_match"` rather than pretending it fits.
- **The external slot must freeze its window and use it for BOTH baseline and readings.** Today the
  baseline is computed with no window while readings use 7d, and `_fetch_rows` caps at 4000
  `ORDER BY created_at DESC` — so the scrape backing the baseline **ages out** and the metric
  silently starts measuring a different corpus.

### 9.6c — Honest assessment

Phase 9 is the **riskiest** phase in this plan and the least ready. The three-key model and the
resolution ladder are sound in shape, but the first draft's cost model and its uniqueness
assumption were both wrong. **Recommendation: ship Phases 0-8 first** — they fix everything you
demonstrated — and treat Phase 9 as a separate, independently-reviewed project. The three
prerequisites in §9.4 (the one-line scrape-id fix, the stale-index repair, persisting `build_id`)
are cheap, independently correct, and worth doing immediately regardless.

### 9.7 Migration (additive, no backfill of history)

Shadow-write `signal_ref` first, changing nothing else. Ledger starts empty — `brain_status` is a
singleton holding only the last run, so prior builds are **not recoverable**, and the plan says so
rather than papering over it. New initiatives get `pin`; **the existing `IN-5` is honestly
unrecoverable** (§0a①) and should be reported as `id_space_mismatch` with a one-click rebuild,
not silently shown as empty.

---

## CONFLICT RESOLUTIONS (two drafts disagreed — my rulings)

**R1 — Synchronous build vs. revived async build.**
Draft Phase 2 says *"revive the async build state machine and route every create through it."*
Draft Phase 7 says *"DELETE the async build subsystem."* They cannot both land.

**Ruling: REVIVE it.** Your requirement is *"everything computes at click; opening is instant"* —
that is satisfied either way, because the computation still happens at click. But the build already
costs 4 LLM calls + HDBSCAN + an embedding pass, and Phase 2 **adds** hypothesis cards, solution
cards, the evidence catalog and the alignment matrix. Synchronously that is a 30-60s+ blocked POST
on a button press. The async path gives the same guarantee with a progress UI — and the frontend
**already has that banner built** (`InitiativesPage.js:2196-2250`), currently dead. Phase 7 then
deletes only the genuinely-dead remnants (the stale-build watchdog resume path), not the machine.

**R2 — "Delete the metric SET" vs. your D2 revision.**
Draft Phase 0 steps 5-6 say *"DELETE the metric SET — one simple metric only"* and add a
`lock_metric` tool. Those drafts were written against your **earlier** instruction.
**Ruling: your D2 revision wins.** Keep four slots, derive a POOL, allocate per initiative
(§D2, §1.2, §2.9). The draft's *mechanism* is still correct and is adopted: derive+freeze **inside
the finish kernel** as a belt tool, delete the post-answer sidecar, extend the budget-nesting
assertion. Only the "one metric" scope is overridden.

---

## IMPLEMENTATION STEPS (from the 8 grounded drafts, ordered)

### Phase 0 — contract + 2 kernel-run tools
1. Fix the web-signal reader: workspace-explicit SQL, a real node-id cap, honest off-topic receipt
2. Add `search_web_signals` as belt tool #16, **run from the KERNEL** so coverage is guaranteed
3. Build the per-ref evidence CATALOG in the kernel; resolve each hypothesis's F#/E# to real node ids
4. Emit the cluster-ready signal id set so `derive_identify` stops guessing through three dead branches
5. ~~Delete the metric SET~~ → **derive the metric POOL** (R2)
6. Add `derive_metrics` as belt tool #17, derive+freeze **inside the finish kernel**, delete the sidecar
7. Extend the budget-nesting assertion to cover the new inline metric
8. Freeze the contract: ONE normalizer at the single chokepoint every result path passes through
9. Verification gate — extend the existing suite, no LLM, no live DB

### Phase 1 — scrape-first ordering + web signals first-class
1. Scrape-SCOPED drain accounting in the ingest worker (the correctness core)
2. Coordinator: a real terminal state + a **progress-gated** (not try-capped) re-queue
3. Server-side readiness that survives the process-global scrape state
4. Pin the investigation to the scrape it was commissioned for
5. **Server-side ordering guard on `/api/investigate`** — the actual enforcement
6. Carry the scrape id through the chat command lane
7. Gate card waits for `ready`, not for `complete`
8. Web signals branded by their **real source site** across table, drawer, facets, export
9. Verification harness + deletions

### Phase 2 — one-shot build
1. Widen the persisted document with the fields the build must write
2. Freeze the ref→node evidence catalog at build time — **kills the case-file dependency**
3. Extract ONE shared `_build_initiative_payload`, replacing four duplicated derivation blocks
4. Revive the async build state machine; route every create through it (R1)
5. Make the stored alignment matrix honest — no BEST FIT on a RULED OUT hypothesis
6. Persist the Identify→Data deep-link filter and a usable cluster sample
7. Delete every lazy recompute on the read paths
8. Idempotent re-generate + explicit rebuild through the same builder *(bounded by D3: no
   regeneration from the same thread — this is the admin/repair path, not a user action)*
9. Progress UX + kill the Overview/Identify recompute poll
10. Verification harness + legacy-row convergence check

### Phase 3 — Validate
1. Freeze a hydrated ref→node catalog at Generate-initiative time
2. Expose a public, workspace-scoped signal-metadata resolver
3. Read the frozen catalog; case-file lookup becomes a lazy **legacy** fallback
4. Persist enriched cards; build at create so first view makes **zero** LLM calls
5. Uncap `signal_clusters` for server-side consumers; stamp relatedness on each signal
6. Rewrite `_enrich_hypothesis_statement_evidence` to be **receipt-driven** (delete the read-time prose classifier)
7. Wire the per-hypothesis confidence bump onto the gauge
8. Frontend: post-initiative row badges (source · kind · relatedness) + click-to-detail
9. Verify the pre-initiative row end-to-end (**no frontend change expected** — it is already correct)

### Phase 4 — post-initiative routing engine
1. Split the classifier into two INDEPENDENT axes (one cached AI call, unchanged cost)
2. Persisted verdict carries both axes + an explicit route; delete the second LLM call
3. **Open the solution ledger to post-initiative writes** (store)
4. Rewrite the router as the explicit 6-cell table
5. Surface grouped solutions (×N); retire the review-only queue
6. Validate reads the LEDGER receipts instead of re-classifying correlation prose
7. Delete every read-time re-route
8. Unrelated-statement → **Identify-only** (D1, confirmed) + an explicit human escalation
9. Confidence contract: only receipted **related statements** move the number; noise and solutions never do
10. Frontend: render the two axes and the four destinations
11. One-shot migration + deterministic verification harness

### Phase 5 — Decide
1. ONE assessment-aware alignment function, fed by the hypothesis CARDS
2. Wire it in, persist on the card, bump the build version
3. **Never generate a solution aimed at a ruled-out hypothesis**
4. Upstream: the investigation must not return a ruled-out primary
5. Frontend: one verdict pill per row; RULED OUT never suppressed; conflict surfaced
6. Store: extended `add_solution` + a proposal (grouping) writer
7. Route post-initiative proposals into Decide (grouping + the unrelated label); stop minting routing hypotheses
8. Reviews read the persisted routing receipt; expose the real group count
9. Worth-it/effort computed server-side from the confidence components so the two can never disagree
10. Delete the retired Decide stubs and the endpoint that 404s
11. `tools/verify_decide.py` (pure — no LLM, no DB)

### Phase 6 — Measure
1. Scheduler state in the measure doc + two materialized scalar scheduling columns
2. Guarantee lockability: drop value-less slots, **never lose the north-star**, record WHY when nothing locks
3. Route the Act Ship handoff through the one writer; **arm the first reading immediately**
4. Interval-aware, race-free, bounded snapshot append
5. The interval endpoint + reading-scope plumbing
6. Rebuild the poller as a **due-driven scheduler** with a bounded query, an in-flight guard, and an asserted budget nesting
7. UI: cadence control, live next-reading countdown, honest not-lockable state
8. Verification tool: prove recipe replay, bucketing and scheduler arithmetic without an LLM

### Phase 7 — dead code + performance
1. Cheap Identify-freshness endpoint — stop the poll re-running the whole heavy detail GET
2. Make the initiative GET routes **side-effect-free**
3. Delete the async-build **remnants** (per R1, not the machine)
4. **DELETE the Correlations subsystem** — `CorrelationsView.js` is imported but never rendered
5. Collapse the confidence computations to ONE base; delete the structurally inert solution-corroboration boost
6. Delete the remaining grep-proven-dead symbols and unused imports
7. DB access paths: projection + LIMIT, the N+1, the triple `list_files`, **and the missing
   `initiatives`/`initiative_files` indexes**
8. Nested-budget invariant + the one remaining broken NLI pair encoding
9. `tools/verify_initiative_phase7.py`

---

## SEQUENCING

**Do these three FIRST — cheap, independently correct, immediately valuable:**
1. `brain/ingest_scrape.py:217` `uuid4` → `uuid5(_SIGNAL_NS, raw_id)` (one line)
2. Repair the live stale index on `kg_nodes.node_type` (DROP+CREATE) — it is returning wrong rows now
3. Persist `build_id` at the end of `run_all` / `run_incremental`

**Then the main chain.** Phases 0 → 1 → 2 are hard-ordered (contract, then tools, then snapshot):
- **2b** (Overview) falls out of 2 + 6.
- **3, 5, 6** are independent of each other and can run in parallel after 2.
- **4** depends on 2 (it mutates the snapshot) and on 5.1 (it needs one alignment truth).
- **7** is gated on 2 — deleting a lazy builder before its create-time write exists turns a slow
  field into a missing one. Each Phase-7 deletion lands behind a check that the write exists.
- **8** is independent throughout.
- **9** is deliberately LAST and should be re-reviewed as its own project (§9.6c). It is the only
  phase whose first draft failed adversarial review.

**Phase 9 does not block anything else** — Phases 0-8 fix every symptom you demonstrated. But note
§0a①: your existing `IN-5` will stay empty until either Phase 9's migration ships or it is
regenerated from a fresh investigation, because its 670 stored ids belong to a dead id space.

Each phase ends with an **executable verification**, not a claim. The repo's existing pattern
(`tools/verify_all.py`, `tools/verify_investigation.py`) is the model: pure gates, no LLM, no live
DB where possible.
