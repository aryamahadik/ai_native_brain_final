# C5 — Detective, Events, Integration Plan, Report Composer

**Slice:** `brain/read/detective.py` · `brain/read/events.py` · `brain/read/integration_plan.py` ·
`brain/read/report/composer.py` · `brain/read/report/sections.py` · `brain/read/report/territories/` ·
`brain/read/report/viz_select.py` · `brain/read/report/blocks/`

**Audit date:** 2026-06-06

---

## 1. Module Purposes and Pipeline Position

| Module | Stage | Role |
|---|---|---|
| `detective.py` | R10 helper | Builds the chronological dossier fed to Mistral-Medium for synthesis: timeline, graph chains, bound-edge lines, telemetry samples, narrative beats, evidence chain |
| `events.py` | R5.5 | Scans telemetry/payment streams; derives quantified impact (event counts, version split, errors, affected users) |
| `integration_plan.py` | R3.2 | Ranks 18 integrations for this query (no LLM, no ML inference); advisory only — PPR ignores it |
| `report/composer.py` | R12 | Deterministic entry point: `compose(result) -> ReportSpec`; builds `ctx`, calls `build_sections()` |
| `report/sections.py` | R12 | Fixed ordered gating of all report sections; section LAYERS contract (L1/L2/L3) |
| `report/territories/` | R12 | Five territory panels (eng/observability/analytics/finance/voice); each deterministic, grounded-only |
| `report/viz_select.py` | R12 | Pure chart picker: data_shape + intent + territory → `(primary, [alts])` |
| `report/blocks/` | R12 | Individual block builders (kpis, impact, causal, evidence, timeline, verdict, ruled_out) |

---

## 2. Algorithm Walkthrough — How the Causal Chain + Timeline Are Built

### 2.1 detective.py: building the dossier

**Entry:** `enrich_evidence_pack()` (detective.py:149) is called in `investigate_all.py` after
R7 (PCST bound). It attaches three detective artifacts to the evidence pack, then
`build_dossier()` (line 179) assembles the full text fed to Mistral-Medium at R10.

**Step 1 — Chronological timeline** (`build_chronological_timeline`, line 79):
- Collects all survivor node IDs (`reduced.survivors`) plus any Steiner/bound nodes.
- Calls `tools.timeline(kg, node_ids, limit)` which derives per-signal timestamps by calling
  `kg.signal_timestamp(sid)` — a query-time parse of `structured_fields` across all 18 integrations.
- Sorts: timed events chronologically, then unstamped facts appended (capped at 12 extra).
- **No LLM.** Purely timestamp-driven.

**Step 2 — Graph chains** (`build_graph_chains`, line 47):
- Calls `_pick_path_pairs(kg, terminals, max_pairs=3)` (line 22) to select which pairs of
  terminal (PCST bound) nodes to trace a path between.
- For each pair, calls `tools.find_path(kg, a, b)` → shortest trust-weighted path.
- **Hardcoded pair-selection:** `_pick_path_pairs` classifies terminals by hardcoded integration sets:
  - `deploy_ints = {"github", "gitlab", "figma"}` (detective.py:26)
  - `fail_ints = {"stripe", "amplitude", "mixpanel", "posthog", "sentry", "zendesk", "datadog"}` (detective.py:27)
  - Pair = first deploy terminal → first fail terminal. This is a rigid "deploy-to-failure" story shape
    baked in as a constant — it will mis-pair terminals for non-incident queries.

**Step 3 — Bound edge lines** (`format_bound_edges`, line 108):
- Formats up to 30 bound subgraph edges as text lines with timestamps and evidence spans.
- Used verbatim in the dossier for the synthesis LLM.

**Step 4 — Telemetry samples** (`format_telemetry_samples`, line 130):
- Renders individual failed telemetry rows from `event_scan.sample_failures[:DETECTIVE_SAMPLE_EVENTS]`.
- `DETECTIVE_SAMPLE_EVENTS = 15` (config.py:589).

**Step 5 — Narrative beat selection** (`_pick_key_beats`, line 392):
- The core of the LLM fallback narrative. Scores and selects up to `SYNTH_NARRATIVE_MAX_BEATS = 10` (config.py:585) facts per kind.
- See §3.3 for the hardcoded scoring rules.

---

### 2.2 events.py: impact number derivation

**Entry:** `scan()` (events.py:258) called from `investigate_all.py:329`.

**Gate chain:**
1. `_event_signal_ids(kg)` — finds all signals whose `stream` is in `READ_EVENT_STREAMS`
   (`"events,charges,event_segmentation,logs,transactions"`, config.py:536).
2. `kg.topk_signals(qvec, k=READ_EVENT_MAX_SCAN=800)` — cosine top-800 from telemetry signals.
3. Cosine floor: `READ_EVENT_RELEVANCE_COSINE = 0.40` (config.py:539) — signals below this are dropped.
4. **Coherence gate** (`_passes_coherence_gate`, line 226) — signal must satisfy at least one of:
   - `_max_survivor_cosine >= READ_EVENT_SURVIVOR_COSINE (0.38)` (cosine to any PPR survivor)
   - `_shares_entity` (neighbors share an entity with a survivor)
   - `_lexical_overlap` (query tokens appear in event text blob)
   - `evt_int in survivor_integrations` (same integration as any survivor)
   - `evt_int in priority_integrations AND lexical_overlap` (priority plan + lexical)
5. If `len(relevant) < READ_EVENT_MIN_RELEVANT (5)` → return None.

**Funnel derivation (events.py → analytics.py):**
- `events.scan()` produces `by_event_name = Counter(r["name"] for r in recs)` — raw counts of each
  event type label (e.g. `{"Checkout Error": 62, "Add to Cart": 28, ...}`).
- `analytics.py:_funnel_stages()` maps each `by_event_name` key to a canonical stage via `_stage_for()`.
- `_stage_for()` (analytics.py:65) matches substrings of the event name against stage cue lists.

**The non-monotonic funnel bug (G5):**
- `_STAGES` at analytics.py:40 includes `("checkout", "Reached checkout", ("checkout", "begin_checkout", "initiate"))`.
- The Amplitude event `"Checkout Error"` contains the substring `"checkout"` → it maps to the
  `checkout` stage.
- Actual Amplitude data: `Checkout Error: 62`, `Add to Cart: 28`, `View Product: 27`, `Purchase: 27`.
- Resulting funnel: `Product views=27 → Added to cart=28 → Reached checkout=62 → Completed purchase=27`.
- **62 > 28 is impossible in a real funnel.** The `checkout` stage count is inflated because error
  events (multiple per user, error-name contains "checkout") are conflated with unique users reaching
  the checkout stage. `_stage_for` has no concept of "error events are not stage completion events."

---

## 3. Hardcoded Parameters and Rules

### 3.1 detective.py — HARDCODED list

| Location | Hardcoded value | What it does |
|---|---|---|
| detective.py:26 | `deploy_ints = {"github", "gitlab", "figma"}` | Integration classification for causal-chain pair selection |
| detective.py:27 | `fail_ints = {"stripe", "amplitude", "mixpanel", "posthog", "sentry", "zendesk", "datadog"}` | Same; "failure" side of pair |
| detective.py:272-275 | `"customers report", "button unresponsive", "cannot complete", "discount code", "promovalidation", "success rate", "abandoning cart"` | Strings that make a commit beat kind `"confirm"` instead of `"deploy"` |
| detective.py:279 | `"v2." in lbl` | Commits with "v2." in label → kind `"deploy"` |
| detective.py:283 | `"sentry" in src or "error" in lbl or "promovalidation" in lbl or "500" in lbl` | Source classification as `"error"` kind |
| detective.py:285 | `"success rate" in lbl or "conversion" in lbl or "fell from" in lbl or "dropped" in lbl` | Source classification as `"metric"` kind |
| detective.py:287-288 | `"cart total" in lbl or "postmortem" in lbl or "wrong when" in lbl` | Source classification as `"confirm"` kind |
| detective.py:317 | `_METRIC_BOILER = re.compile(r"checkout success rate fell from \d+% to \d%[^.]*\.?\s*", re.I)` | Boilerplate strip regex — checkout-specific |
| detective.py:318-322 | `"multiple customers report"`, `"after the v2.2.1v deploy"`, `"the common factor is"` | Three more checkout-specific boilerplate strips |
| detective.py:378 | `checkout_q = query_tokens & {"checkout", "promo", "conversion", "cart", "drop", "dropping"}` | Relevance scoring: detect "checkout-style" query |
| detective.py:379 | `any(t in blob for t in ("checkout", "promo", "promovalidation", "cart", "conversion"))` | Detect checkout-domain content |
| detective.py:381-385 | `"stock", "fulfilled", "shipped", "carrier", "package", "fulfilment", "shipment", "tracking", "missing from profile"` | **`-12` score penalty** for logistics words on checkout queries |
| detective.py:387 | `any(x in blob for x in ("92%", "61%", "95.7%", "success rate", "conversion dropped"))` | **`+3` score bonus** for specific hardcoded percentages |
| detective.py:666 | `"The turning point aligns with a code change in the v2.2.1v window"` | Hardcoded narrative boilerplate in `build_expanded_narrative()` |
| config.py:585 | `SYNTH_NARRATIVE_MAX_BEATS = 10` | Max fact beats in narrative |
| config.py:588 | `DETECTIVE_PATH_PAIRS = 3` | Max causal chain pairs |
| config.py:589 | `DETECTIVE_SAMPLE_EVENTS = 15` | Sample failure rows shown |

**Problem:** Every `_beat_kind()`, `_relevance_score()`, `_body_key()`, and `build_expanded_narrative()`
function is tuned for the checkout/v2.2.1/PromoValidationError incident. For any other query domain
(shipping, billing, onboarding, DTF printing), the beat scoring and narrative templates produce wrong
orderings and irrelevant boilerplate.

### 3.2 events.py — hardcoded field knowledge lists

| Constant | Location | Values |
|---|---|---|
| `_EVENT_NAME_KEYS` | events.py:15 | `["event_type", "event", "action", "name", "type", "title"]` |
| `_ACTOR_KEYS` | events.py:16-18 | 14 field names for user identity |
| `_VERSION_KEYS` | events.py:19-20 | `["checkout_version", "app_version", "version", "release", "shortversion", "build", "client_version"]` — note `checkout_version` listed first |
| `_PROMO_KEYS` | events.py:21-22 | `["promo_code", "promocode", "coupon", "coupon_code", "discount_code"]` |
| `_ERROR_KEYS` | events.py:22-23 | 8 field names for error fields |
| `_STATUS_KEYS` | events.py:24 | `["status", "state", "outcome", "result", "disposition"]` |
| `_FAIL_STATUS` | events.py:26-27 | Set of 12 failure status strings |
| `_OK_STATUS` | events.py:28-29 | Set of 12 success status strings |
| `_FAIL_NAME` | events.py:30 | Regex for error event names |
| `_OK_NAME` | events.py:31 | Regex for success event names incl. `"checkout completed"` hardcoded |
| `READ_EVENT_STREAMS` | config.py:536-538 | `"events,charges,event_segmentation,logs,transactions"` |
| `READ_EVENT_RELEVANCE_COSINE` | config.py:539 | `0.40` |
| `READ_EVENT_SURVIVOR_COSINE` | config.py:540 | `0.38` |
| `READ_EVENT_SCOPE_BLEND` | config.py:541 | `0.55` |
| `READ_EVENT_MAX_SCAN` | config.py:542 | `800` |
| `READ_EVENT_MIN_RELEVANT` | config.py:543 | `5` |

### 3.3 integration_plan.py — hardcoded scoring and classification

| Constant | Location | Values |
|---|---|---|
| `_INTENT_RULES` | integration_plan.py:19-36 | 8 (regex, integration list, reason) triples; entirely hardcoded patterns |
| Named bonus | integration_plan.py:63 | `+4.0` for explicit integration naming |
| Density bonus | integration_plan.py:73 | `min(2.5, cnt/scope_size * 8.0)` |
| Semantic bonus | integration_plan.py:96 | `avg_cosine * 2.5` |
| Score threshold | integration_plan.py:103 | `< 0.45` → excluded from plan |
| `_TELEMETRY` | integration_plan.py:38 | `frozenset({"amplitude", "mixpanel", "posthog", "stripe"})` |
| `_ERRORS` | integration_plan.py:39 | `frozenset({"sentry", "datadog"})` |
| `_CHANGES` | integration_plan.py:40 | `frozenset({"github", "gitlab", "linear"})` |
| Voice tools | integration_plan.py:123-124 | `("zendesk", "intercom", "slack", "teams")` — hardcoded in-line |
| `INTEGRATION_PLAN_TOP` | config.py:560 | `8` — max integrations in plan |

**Key classification problem:** The four territory buckets (`_TELEMETRY`, `_ERRORS`, `_CHANGES`, voice)
are static. Figma → never in `change_tools`. Confluence/Notion/GDrive → never in any territory.
A Figma design change can't feed the "eng" territory; a Confluence postmortem can't feed the "voice"
territory. The 8 intent rules are also checkout/incident-biased.

### 3.4 analytics.py — hardcoded funnel stages

```python
# analytics.py:40-47
_STAGES = (
    ("view",     "Product views",        ("product_view", "page_view", "view", "viewed", "browse")),
    ("add",      "Added to cart",        ("add_to_cart", "add to cart", "addtocart", "cart")),
    ("checkout", "Reached checkout",     ("checkout", "begin_checkout", "initiate")),
    ("success",  "Completed purchase",   ("purchase", "charge.succeeded", ...)),
)
```

These four stages are a pure e-commerce funnel. For a SaaS onboarding, an ad-tech, or a B2B CRM query,
none of these stage labels or cue strings apply. The `_stage_for()` function returns `None` for all
events → `_funnel_stages()` returns [] → no funnel block. The analytics territory silently produces
nothing, giving no signal to the PM that analytics data existed but didn't fit the hardcoded model.

### 3.5 sections.py — territory gating

| Territory | Gate condition | Gated by |
|---|---|---|
| `territory-eng` | `plan.change_tools ∩ scoped_tools` | `_scoped(plan.get("change_tools"))` at sections.py:273 |
| `territory-observability` | `plan.error_tools ∩ scoped_tools` | sections.py:276 |
| `territory-analytics` | `plan.telemetry_tools ∩ scoped_tools` | sections.py:280 |
| `territory-finance` | `"stripe" in scoped_tools` | sections.py:284 |
| `territory-voice` | `plan.voice_tools ∩ scoped_tools` | sections.py:288 |

`scoped_tools` (composer.py:43) = union of `plan.integrations ∪ plan.telemetry_tools ∪ plan.error_tools ∪ plan.change_tools ∪ plan.voice_tools ∪ subgraph_integrations ∪ timeline_integrations`.

**Result:** Since `scoped_tools` includes the plan's lane lists unconditionally, territory *gates* are
almost always open for a checkout query (stripe → finance gate open; amplitude/mixpanel → analytics gate
open; etc.). The real problem is not the gate but the territory *builders* finding no data in
`result.subgraph` or `result.events` because upstream traversal missed those signals.

---

## 4. The Funnel-Stage Bug — Detailed Walkthrough

**File:** `brain/read/report/territories/analytics.py:65-79` (`_stage_for`)

**Data path:**
1. Amplitude has 180 signals. Real event type distribution from the DB:
   - `Checkout Error`: 62
   - `Search`: 36
   - `Add to Cart`: 28
   - `View Product`: 27
   - `Purchase`: 27
2. `events.scan()` → `by_event_name = [{"key":"Checkout Error","count":62}, {"key":"Add to Cart","count":28}, ...]`
3. `_stage_for("Checkout Error")` → iterates reversed _STAGES (most-specific first: success→checkout→add→view).
   `"checkout"` is a substring of `"Checkout Error"` → returns stage `"checkout"`.
4. `_funnel_stages()` accumulates: `{checkout: 62, add: 28, view: 27, success: 27}`.
5. Funnel output: `Product views=27 → Added to cart=28 → Reached checkout=62 → Completed purchase=27`.

**Why this is wrong:**
- `Checkout Error` is an error-event (fires on each failure attempt, multiple times per user), not a
  stage-completion event. There can be many more error events than unique users who ever reached checkout.
- The stage label `"Reached checkout"` implies unique users; the count 62 is error occurrences.
- Result: `added=28 < reached=62` — a non-monotonic funnel that is mathematically impossible in reality.

**The actual correct funnel counts** (if stage-completion events were mapped):
- `View Product (27) → Add to Cart (28) → Purchase (27)` — monotonic, no checkout step.
- `Checkout Error (62)` is a separate failure metric, not a funnel stage.

**Root fix needed:** `_stage_for` must distinguish error events (name contains "error", "fail", etc.)
from stage-completion events. The cue lists for each stage must exclude error-suffixed names, or
_classify the event as error/success_ before assigning to a funnel stage.

---

## 5. Territory Under-Coverage — Where the Hardcoded Classification Fails

### 5.1 The voice territory misses Slack, Confluence, Figma, Notion, GDrive

From the audit: 259 relevant signals in 5 integrations (Slack 52, Confluence 63, Figma 50, Notion 45,
GDrive 49) were missed. These are NOT missing from the graph — they have HAS_TOPIC edges and entity
links. They are missed by traversal (G8 in the pipeline map) and thus absent from `result.subgraph`
and `result.timeline`.

**How each territory builder uses result.subgraph/result.timeline:**
- `voice.py:build()` → collects voice signals from `result.subgraph.nodes` + `result.timeline` (voice.py:104-163).
  If Slack signals weren't surfaced → no voice entries → returns `None`.
- `eng.py:build()` → collects change signals from `result.subgraph.nodes` + `result.timeline` (eng.py:119-159).
  GitHub commits missed by traversal → no eng entries for those commits.
- Every territory builder follows the same pattern: it reads `result.subgraph` and `result.timeline`,
  not the KG directly. Under-reach upstream = under-data downstream.

**Classification problem (Confluence/Notion/GDrive):**
- `integration_plan._CHANGES = {"github", "gitlab", "linear"}` (line 40).
- Confluence, Notion, GDrive appear in `_INTENT_RULES` doc pattern (line 33-34) but are assigned to
  `("confluence", "notion", "gdrive")` — which is not `_CHANGES`, `_ERRORS`, `_TELEMETRY`, or the
  voice list.
- They end up in `integration_plan.integrations` list but not in any territory lane list
  (`change_tools / error_tools / telemetry_tools / voice_tools`).
- `scoped_tools` includes them (via `plan.integrations`), but no territory panel's gate fires for them.
- **Result:** Confluence postmortems, Notion design docs, and GDrive runbooks never appear in ANY
  territory panel. They can only show in the generic `evidence_table` section — IF they were surfaced
  as survivors at all (they weren't in the audit).

### 5.2 The eng territory misses 51 GitHub commits (G2)

- GitHub is in `_CHANGES` and in `plan.change_tools` → eng gate is open.
- BUT: eng.py:119 reads from `result.subgraph.nodes` filtered to `gated_tools`. If only 3/51 commits
  were PPR survivors, `result.subgraph` carries only those 3. The other 48 are invisible to the eng panel.
- Root cause: those 48 commits are in a separate graph component (no SHARED_ENTITY/REL_* edges to the
  main topic component), so PPR never reaches them. `FRONTIER_STAY_IN_SCOPE=1` blocks frontier expansion
  to them.

### 5.3 The finance territory is silently dead code (G3 — extended)

The finance panel requires `stripe` scoped AND real dollar amounts in `result.events.sample_failures`.

**The real bug:** `events._record()` (events.py:107-127) returns only:
`{id, integration, stream, name, actor, version, promo, error, outcome, time}`.

`finance._failed_charge_rows()` (finance.py:117-130) calls `_is_stripe_money_row(row)` → `_amount(row)`.
`_amount()` (finance.py:72) looks for `_AMOUNT_FIELDS` = `("amount_usd", "amount_dollars", "amount", ...)`.

**None of those fields are in the `_record()` output.** `events._record()` does not extract dollar
amounts at all. Therefore `_failed_charge_rows()` always returns `[]`, and `finance.build()` always
returns `None` regardless of whether Stripe charges are scoped.

**Secondary bug (even if fixed):** Stripe's `amount` field is in CENTS (Stripe API standard: `amount=5084`
= $50.84). `finance._amount()` treats `"amount"` as dollars without dividing by 100 (only `*_cents`
suffix fields get the `/100` conversion). This means a fixed implementation would still report 100×
inflated dollar amounts.

**Evidence:** Confirmed by querying the KG — `stripe/charges` sample:
`amount=5084 → "Checkout with promo code" — Promo validation failed during checkout`.
5084 cents = $50.84. The `amount` field is not in `_record()` output, so it never reaches `finance.py`.

---

## 6. AI vs ML Split in This Slice

| Component | AI or ML | Details |
|---|---|---|
| `detective.py` (all functions) | Pure code (no AI, no ML) | Deterministic; only calls `tools.timeline()`, `tools.find_path()`, string operations |
| `events.py:scan()` | ML (cosine) + pure code | `kg.topk_signals()` = numpy dot product; `_passes_coherence_gate()` = code; no LLM |
| `events.py:_classify()` | Pure code | Status/name string matching; no ML |
| `integration_plan.py:plan_integrations()` | Pure code (deterministic) | Counter additions; regex; `kg.topk_signals()` for semantic bonus but no learning |
| `report/composer.py` | Pure code | No LLM, no ML |
| `report/sections.py` | Pure code | Gate conditions are all code predicates |
| `report/territories/*.py` | Pure code | All grounded-only field reads from `result` dict |
| `report/viz_select.py` | Pure code | Static decision matrix + territory overrides |
| `report/blocks/*.py` | Pure code | Grounded field reads + `pick_viz()` |

**The R10 synthesis LLM** (Mistral-Medium) uses the dossier `build_dossier()` assembles from detective
and events output. The LLM is responsible for the final narrative prose. The bugs above mean the dossier
is missing key data (no Stripe revenue, wrong funnel counts, wrong beat scoring for non-checkout domains),
so even a well-performing LLM will synthesize from an incomplete/incorrect picture.

---

## 7. Gaps and Where the Redesign Must Change Each

### GAP-C5-1 — Funnel stage conflates error events with completion events (CRITICAL)

**Location:** `analytics.py:40-79` (`_STAGES`, `_stage_for`, `_funnel_stages`)

**Problem:** `"Checkout Error"` maps to the `checkout` stage because `"checkout"` is a substring.
Error events are multi-per-user; completion events are once-per-user. Count conflation produces a
non-monotonic funnel (62 reached-checkout > 28 added-to-cart).

**Fix direction:** Before mapping to a stage, classify the event as error/failure vs completion:
1. If the event name matches `_FAIL_NAME` pattern (already in events.py:30) → it is an error event.
   Do NOT assign it to a completion stage. Instead count it as a "failure at stage X" metric, separate
   from the funnel progression.
2. Alternatively, require the cue match to be at the START of the event name (word-boundary), not a
   substring match, so `"Checkout Error"` → no match (no stage), and `"Checkout Started"` → checkout stage.
3. Or maintain a separate `_ERROR_STAGE_CUES` list that maps to a "failures" counter (not funnel stage),
   shown alongside the funnel but not folded into it.

### GAP-C5-2 — Finance territory permanently broken (CRITICAL)

**Location:** `events.py:107-127` (`_record`), `report/territories/finance.py:117-130` (`_failed_charge_rows`)

**Problem:** `_record()` does not extract dollar `amount` from `structured_fields`. `finance.py`
`_failed_charge_rows()` can never find dollar data. Finance territory ALWAYS returns None.

**Secondary:** Even if fixed, Stripe `amount` is in CENTS; `_amount()` treats `"amount"` as dollars
(only `*_cents` suffixes get `/100`). Dollar amounts would be 100× inflated.

**Fix direction:**
1. Add `amount` extraction to `_record()` in `events.py`: `"amount"` field + unit-awareness
   (detect `"currency": "usd"` and check if the value looks like cents vs dollars by magnitude).
2. Fix `finance._amount()` to handle the cents→dollars conversion for Stripe's `amount` field:
   check if `structured_fields.currency == "usd"` and `amount > 100` (heuristic for cents) or add
   a per-integration amount-unit configuration.

### GAP-C5-3 — detective.py beat scoring is checkout-domain hardcoded

**Location:** `detective.py:268-388` (`_beat_kind`, `_relevance_score`, `_body_key`, boilerplate regexes)

**Problem:**
- `_beat_kind()` contains 8 checkout/promo-specific strings in conditional logic (lines 272-288).
- `_relevance_score()` has a checkout-query detector (line 378) and a `+3` score bonus for the literal
  strings `"92%"`, `"61%"`, `"95.7%"` (line 387) — specific to one historical incident.
- `_body_key()` strips checkout-specific boilerplate patterns (lines 316-322) — wrong for other domains.
- `build_expanded_narrative()` hardcodes `"v2.2.1v window"` in the prose (line 666).

**Impact:** For any query other than "why are checkouts dropping", beat selection is wrong. Shipping
facts get `-12` penalty; "customer reports" in a logistics context get downgraded; the v2.2.1v narrative
prose appears regardless of the actual version.

**Fix direction:**
- Make `_beat_kind()` generic: commit messages → "deploy"; error telemetry → "error"; aggregate
  metrics → "metric"; customer reports → "incident". Remove all checkout-specific string tests.
- Remove the `"92%"/"61%"/"95.7%"` bonus literals — replace with a general "contains a percentage
  or hard number" heuristic.
- Remove the logistics penalty list — use query token presence (tokens not in query → lower score)
  instead of a hardcoded keyword blacklist.
- Remove the `"v2.2.1v window"` narrative boilerplate; replace with a template parameterized on the
  actual entity label from the evidence pack.

### GAP-C5-4 — Confluence/Notion/GDrive/Figma absent from all territory panels

**Location:** `integration_plan.py:38-40` (classification constants), `sections.py:269-291` (territory specs)

**Problem:** Confluence, Notion, GDrive are never in any territory lane list. A postmortem in
Confluence, a spec in Notion, or a PRD in GDrive never appears in any territory panel. They also
never get surfaced as survivors (G8 under-reach) so they can't appear in `evidence_table` either.

**Fix direction:**
- Add Confluence/Notion/GDrive to `voice_tools` (they are narrative context sources, closest to voice)
  OR create a new territory for them.
- At minimum, include them in the `territory-voice` classification so their postmortems and runbooks
  can surface alongside support signals.
- Figma should be in `change_tools` for the eng territory (design changes are part of the change trail).

### GAP-C5-5 — _pick_path_pairs causal chain is hardcoded to deploy-to-failure story shape

**Location:** `detective.py:22-44` (`_pick_path_pairs`)

**Problem:** The function hardcodes `deploy_ints = {"github", "gitlab", "figma"}` and `fail_ints`
to select causal chain terminals. For a query about "why are users churning?" or "what caused the MRR
drop?", no "deploy" terminal will be found, so the function falls back to first/last by time — which
is an arbitrary pairing, not a meaningful causal choice.

**Fix direction:** Replace the hardcoded integration classification with a query-context-aware pairing.
The integration plan already classifies integrations into change/error/voice/telemetry lanes for this
query. Use `plan.change_tools ∩ terminal_integrations` vs `plan.error_tools ∪ plan.telemetry_tools ∩
terminal_integrations` at runtime. If neither lane has terminals, fall back to chronologically first
and last timed terminals (the current fallback is already there).

### GAP-C5-6 — Integration plan is advisory only; territory gates depend on it but PPR doesn't

**Location:** `integration_plan.py:55-125`, `investigate_all.py` (PPR call has no integration steering)

**Problem:** The integration plan is computed at R3.2 and correctly identifies high-priority
integrations (e.g. Stripe for checkout queries). But the plan feeds only: (a) the R8.5 agent stage,
(b) events.scan() priority_integrations, (c) the territory gate classification in composer.py. It does
NOT feed R4 PPR — the actual traversal seeds come entirely from cosine-anchors in the topic scope.

**Result:** PPR traverses from topic-scoped anchors regardless of what the integration plan says.
Stripe is in the plan as `score=4.0` for a checkout query, but PPR never seeds toward Stripe charges
(they're route=S, untopiced, in a separate component). The plan is produced but its traversal impact
is near-zero.

**Fix direction:** The redesign should connect the integration plan to seed augmentation. If Stripe
is the top-priority integration, inject its top-scoring signals as PPR seeds (upweighted by plan score)
rather than relying on topic-scope to reach them.

---

## 8. Territory Panel Dependency Map

All five territory panels feed from the same upstream `result` dict fields:

```
result.subgraph.nodes    → eng.py (change signals), voice.py (voice signals), causal.py (DAG nodes)
result.timeline          → eng.py, voice.py, causal.py (timestamps + refs)
result.events            → analytics.py (by_event_name, version_breakdown), finance.py (sample_failures)
                           observability.py (top_errors, version_breakdown, sample_failures)
                           kpis.py (total_events, failure_events, distinct_actors)
                           impact.py (version_breakdown, by_event_name, top_errors)
result.integration_plan  → all territories (gate conditions via scoped_tools + change_tools etc.)
result.evidence_chain    → analytics.py, observability.py, impact.py (grounded citations)
```

**If upstream traversal misses signals**, every downstream territory panel that reads from `result.subgraph`
loses data proportionally. There is no direct KG access in any territory builder — they are all
post-processing stages that work exclusively on what the traversal already assembled.

---

## 9. Summary Table — All Hardcoded Parameters

| Param | Value | Location | Impact |
|---|---|---|---|
| `deploy_ints` | `{"github","gitlab","figma"}` | detective.py:26 | Causal chain terminal classification |
| `fail_ints` | `{"stripe","amplitude","posthog","sentry","zendesk","datadog"}` | detective.py:27 | Same |
| Boilerplate strips | checkout/v2.2.1v/multiple customers | detective.py:316-322 | Near-dup dedup for checkout only |
| Relevance bonuses | `"92%","61%","95.7%"` | detective.py:387 | Score inflation for one incident |
| Logistics penalty | `"stock","fulfilled","shipped",...` | detective.py:381-385 | `-12` score for checkout queries |
| `v2.2.1v` narrative text | literal string | detective.py:666 | Always emitted in fallback narrative |
| Funnel stages | 4 e-commerce stages | analytics.py:40-47 | Only works for e-commerce checkout |
| `_TELEMETRY` | `{amplitude,mixpanel,posthog,stripe}` | integration_plan.py:38 | Territory lane classification |
| `_ERRORS` | `{sentry,datadog}` | integration_plan.py:39 | Same |
| `_CHANGES` | `{github,gitlab,linear}` | integration_plan.py:40 | Same; Figma/Confluence excluded |
| `READ_EVENT_STREAMS` | `"events,charges,..."` | config.py:536 | What streams are scanned |
| `SYNTH_NARRATIVE_MAX_BEATS` | 10 | config.py:585 | Max narrative facts |
| `DETECTIVE_PATH_PAIRS` | 3 | config.py:588 | Causal chain pairs |
| Finance dead code | `_record()` has no `amount` | events.py:107-127 | Finance panel permanently None |
| Stripe cents bug | `amount` treated as dollars | finance.py:72-89 | 100× dollar inflation if fixed naively |

---

## 4-Line Summary of Biggest Issues

1. **Non-monotonic funnel (CRITICAL):** `analytics.py:_stage_for` maps `"Checkout Error"` to the `checkout` stage via substring match; 62 error events > 28 add-to-cart events produces an impossible funnel. Fix: error-name events must not count as stage-completion events.

2. **Finance territory permanently dead (CRITICAL):** `events._record()` (events.py:107-127) never extracts dollar `amount` from `structured_fields`; `finance._failed_charge_rows()` always finds `[]`; the finance panel always returns `None`. Secondary: Stripe's `amount` field is in cents, but `finance._amount()` would treat it as dollars (100× inflation). Both bugs are in the data contract between events.py and finance.py.

3. **All territory panels are downstream of upstream under-reach:** Every territory builder reads exclusively from `result.subgraph` and `result.events`; if PPR+jury missed 259 signals from Slack/Confluence/Figma/Notion/GDrive (G8), all five territory panels silently produce `None` regardless of whether those integrations are in scope. The territory gates are not the bottleneck — the traversal is.

4. **detective.py beat-scoring and narrative are checkout-domain hardcoded:** `_beat_kind()`, `_relevance_score()`, `_body_key()`, and the fallback `build_expanded_narrative()` contain checkout-specific strings, a literal `"v2.2.1v window"` boilerplate, hardcoded percentages `"92%"/"61%"/"95.7%"` as score bonuses, and a logistics-word penalty list — none of which generalize to other query domains; they must be replaced with query-parameterized logic.
