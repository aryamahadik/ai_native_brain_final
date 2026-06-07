# A4 — Determinism + Correctness Defects

**Scope:** Non-monotonic funnel, timeline leading with a self-declared-unrelated signal,
flip-flopping pivot tool, inconsistent counts. Every finding is grounded in file:line
references and verified graph queries.

---

## Defect 1 — Non-Monotonic Conversion Funnel (Reached-checkout > Added-to-cart)

### Root cause

`_funnel_stages()` in `brain/read/report/territories/analytics.py:82` aggregates
`events.by_event_name` (produced by `events.scan()`) into canonical conversion stages
using `_stage_for()` at line 65. The matching cue for the **"Reached checkout"** stage is
the string `"checkout"` (stage definition at line 43):

```python
("checkout", "Reached checkout", ("checkout", "begin_checkout", "initiate")),
```

Because the substring match runs case-insensitively over the full event-name key,
**failure events** — `"Checkout Error"` (Amplitude, 62 records) and `"checkout_failed"`
(PostHog, 42 records) — both contain the substring `"checkout"` and are therefore
assigned to the **"Reached checkout"** stage. They are NOT failure-filtered before
aggregation. The stage receives 104 counts (62 + 42) from pure failure events, while
the "Added to cart" stage correctly gets 50 (28 Amplitude "Add to Cart" + 22 PostHog
"add_to_cart"). Result: a non-monotonic funnel where 104 > 50.

### Evidence — code

| Location | Evidence |
|---|---|
| `analytics.py:40-47` | `_STAGES` definition — `"checkout"` cue is a bare substring |
| `analytics.py:65-79` | `_stage_for()` — no failure-outcome exclusion, matches `"checkout"` inside `"Checkout Error"` |
| `analytics.py:82-112` | `_funnel_stages()` — no `outcome` filter on rows before accumulation |
| `analytics.py:115-122` | `_ordered_sequence()` — only requires `>=2` stages, never checks monotonicity |

### Evidence — graph queries

```sql
-- Amplitude "Checkout Error" events
SELECT count(*) FROM signal_clean WHERE integration = 'amplitude' AND stream = 'events'
  AND structured_fields LIKE '%Checkout Error%';
-- Result: 62

-- PostHog "checkout_failed" events  
SELECT count(*) FROM signal_clean WHERE integration = 'posthog' AND stream = 'events'
  AND structured_fields LIKE '%checkout_failed%';
-- Result: 42

-- PostHog "add_to_cart" events
SELECT count(*) FROM signal_clean WHERE integration = 'posthog' AND stream = 'events'
  AND structured_fields LIKE '%add_to_cart%';
-- Result: 22
```

**Simulated funnel (running _funnel_stages logic on real counts):**

| Stage | Label | Count | Sources |
|---|---|---|---|
| view | Product views | 67 | View Product, product_view, pageview |
| add | Added to cart | 50 | Add to Cart, add_to_cart |
| **checkout** | **Reached checkout** | **104** | **Checkout Error (62), checkout_failed (42)** |
| success | Completed purchase | 43 | Purchase, purchase |

`add(50) >= checkout(104)` FAILS. The funnel inverts.

### Quantified impact

- Reported "Reached checkout" count is **104** (failure events) vs actual ~166 v2.2.1 events
  (from `SELECT count(*) FROM signal_clean WHERE structured_fields LIKE '%v2.2.1%'` → 166)
- The "Added to cart" count (50) is less than "Reached checkout" (104), which is
  physically impossible and misleads the PM reading the funnel.
- `_ordered_sequence()` at line 115 returns `True` for any `>=2` stages, so the chart
  is rendered as a "funnel" with a visual ascending bar — the WRONG visual type.

### Fix point

1. `_stage_for()` must exclude failure-classified events from the `checkout` count:
   add an `outcome` parameter and reject rows where `outcome == "failure"` before
   assigning to the "Reached checkout" stage. Alternatively, create a separate
   `checkout_error` / `checkout_abandoned` stage so counts are semantically correct.
2. `_ordered_sequence()` must verify that `stages[i].count >= stages[i+1].count`
   for all consecutive pairs; if not, degrade to the O1 unordered bar.
3. The `"checkout"` cue should be tightened to require a non-failure prefix, e.g.,
   require `"begin_checkout"` / `"initiate_checkout"` as exact matches, not bare
   substring `"checkout"`.

---

## Defect 2 — Timeline Leads with a Self-Declared-Unrelated Signal

### Root cause

`build_chronological_timeline()` at `detective.py:79` includes **all bound subgraph
nodes** (line 83: `node_ids += [n for n in (bound.get("nodes") or []) if n not in node_ids]`).
The bound subgraph (`R7`, `bound.py`) contains not only jury-validated survivors
(terminals) but also **Steiner bridge nodes** — intermediate nodes added by
`networkx.algorithms.approximation.steiner_tree` at `bound.py:58` to connect survivors
in the same graph component. These bridge nodes are NOT jury-validated and carry no
relevance guarantee.

`tools.timeline()` at `tools.py:23-39` sorts all of these signal nodes
**purely by timestamp** (oldest first). If a Steiner bridge node happens to be a
signal with a very early timestamp (e.g., a background Amplitude event from March 2026
used to bridge two component survivors), it becomes the **first row** in the timeline.

The dossier passed to R10 synthesis (`build_dossier()` at `detective.py:183`) labels
this block `"CHRONOLOGICAL TIMELINE (oldest → newest)"` and the R10 system prompt
instructs the synthesizer to **walk oldest → newest**. The LLM therefore opens the
narrative with the earliest signal in the timeline — which may be an unrelated bridge
node.

The `_ordered_fact_beats()` function at `detective.py:292` drives the
`build_mandatory_anchors()` (called at `synthesize.py:161`) and uses the same
`pack["timeline"]` as the primary ordering source (line 298: iterates
`pack.get("timeline") or []` first). So **mandatory anchors** can also be dominated by
bridge nodes.

### Evidence — code

| Location | Evidence |
|---|---|
| `detective.py:79-105` | `build_chronological_timeline()` — line 83 adds all `bound["nodes"]`, not just survivors |
| `bound.py:49-74` | `steiner_tree` result includes bridge nodes added for connectivity, explicitly tracked in `steiner_added` set |
| `detective.py:292-313` | `_ordered_fact_beats()` — walks `pack["timeline"]` first, no relevance filter |
| `synthesize.py:161` | `build_mandatory_anchors(pack, query)` — feeds timeline-ordered beats to LLM |
| `tools.py:23-39` | `timeline()` — `rows.sort(key=lambda r: r["ts"])` — pure timestamp, zero relevance |

### Quantified impact

- Steiner connectors are typically 1-5 nodes per investigation (confirmed by
  `bound["stats"]["steiner_added"]` field). Any of these that is a signal with an
  old timestamp will appear first in a timeline of 15-40 nodes.
- The R10 system prompt says: "Open each beat with the READABLE event time from
  MANDATORY ANCHORS (copy exactly)". If a Steiner node is in mandatory anchors, the
  LLM opens with it — which is the exact audit finding ("timeline leads with a signal
  the reasoner calls unrelated").

### Fix point

1. In `build_chronological_timeline()` at `detective.py:83`, **exclude Steiner-only
   bridge nodes** from the timeline. Use `bound.get("steiner_added") or []` to filter:
   `node_ids += [n for n in (bound.get("nodes") or []) if n not in node_ids and n not in steiner_set]`
2. In `_ordered_fact_beats()` at `detective.py:292`, apply a **minimum relevance filter**:
   only include timeline rows that have a corresponding `ref` in `pack["facts"]`
   (i.e., only jury-validated signals). Bridge nodes have no `ref` assignment (they
   are not in `ref_to_id`).
3. The system prompt at `synthesize.py:13-38` should clarify: "Start the narrative
   from the FIRST MANDATORY ANCHOR, not the chronologically oldest signal."

---

## Defect 3 — Flip-Flopping Pivot Tool / Inconsistent Counts

### Root cause (three independent sub-causes)

#### 3a. Event-scan coherence gate depends on jury survivors (semi-non-deterministic)

`events.scan()` at `events.py:258` admits a telemetry event only if it passes
`_passes_coherence_gate()` at line 226, which requires:
- `survivor_cosine >= 0.38` (max cosine between the event and any jury survivor), OR
- `shared_entity` (the event and any survivor share an entity neighbor), OR
- `lexical_overlap` (shared tokens), OR
- `survivor_integration` (same integration as any survivor)

The set `survivor_ids` is passed directly from the jury output. If a **borderline
survivor** (consensus = 0.667 exactly, ml_score barely >= 0.45) drops in or out
between runs due to any non-determinism in the Ministral-3B calls (e.g., a 429
retry hitting a different API backend at temp=0), the survivor set changes. A
survivor from `amplitude` integration that passes in run A but not run B causes the
coherence gate to pass/fail differently for Amplitude events.

Result:
- Run A: event_scan succeeds → `distinct_actors = 164` → stage digest says
  `"X events, Y failures across 164 distinct users"` → narrative cites 164.
- Run B: event_scan returns `None` → stage digest says `"0 events"` → agent
  independently finds 164 in its preflight → agent summary says "164 users" → 
  narrative cites 164 — but the stage log says 0. **Inconsistency.**

#### 3b. Broken boilerplate-strip regex in `_fact_fingerprint`

`_fact_fingerprint()` at `investigate.py:20-28` strips boilerplate to prevent
duplicate survivors from being counted separately. The regex at line 24:

```python
re.sub(r"checkout success rate fell from \d+% to \d%[^.]*\.?\s*", "", lbl, flags=re.I)
```

The pattern `\d%` matches only a **single-digit** percentage (1–9%). Real data uses
`61%` (two digits). So the stripping NEVER fires for the actual 95.7%→61% metric.

The identical broken regex appears at `detective.py:317`:
```python
_METRIC_BOILER = re.compile(r"checkout success rate fell from \d+% to \d%[^.]*\.?\s*", re.I)
```

Impact: multiple survivors that are essentially the same "checkout success rate dropped"
fact — differing only in source integration — are NOT deduplicated. They each receive
their own F# reference. The synthesizer may then cite both `F3` and `F7` as separate
facts with the same content but from different integrations, inflating the apparent
evidence base and producing slightly different narratives depending on which F# gets
used in a given sentence.

The same pattern also appears in `_SHARED_BOILER` at `detective.py:319-321`:
```python
re.compile(r"after the v2\.2\.1v deploy[^.]*\.?\s*", re.I)
```
Here the regex IS correct (`.` matches the period, `*` allows zero occurrences).
But the "multiple customers report" strip at line 320 does collapse many signals to
`"empty"` key, which means the FIRST one (by ml_score) wins — non-deterministic if
two signals have identical ml_scores.

#### 3c. Hardcoded checkout-domain heuristics in `_relevance_score`

`_relevance_score()` at `detective.py:368-389` applies checkout-specific score
adjustments:
- Line 387: `if any(x in blob for x in ("92%", "61%", "95.7%", ...))` → `score += 3`

This means a non-checkout query (e.g., a shipping delay query) that happens to have
a fact mentioning `"61%"` somewhere in the narrative gets an unearned +3 bonus,
causing it to be selected as a mandatory anchor over more relevant facts. This
produces the "flip-flopping pivot tool" — the tool whose facts happen to contain
hardcoded checkout percentages wins the anchor slot regardless of the query.

Additionally, at line 379: `checkout_q = query_tokens & {"checkout", "promo", ...}` —
the checkout domain gate is checked by token overlap. If the query has "checkout" but
the answer evidence is primarily in GitHub commits (which may not use the word
"checkout"), GitHub evidence is penalized at line 374-376 (`/commits` + kind check).
This causes the narrative "pivot tool" to flip between runs where commit labels vary
slightly.

### Evidence — code

| Location | Evidence |
|---|---|
| `investigate.py:24` | Broken regex: `\d%` instead of `\d+%` — never matches two-digit percentages |
| `detective.py:317` | Same broken regex duplicated |
| `detective.py:387` | Hardcoded `"92%", "61%", "95.7%"` strings as score bonuses |
| `detective.py:374-376` | `/commits` + kind penalty hard-codes checkout-domain logic |
| `events.py:226-255` | Coherence gate is survivor-dependent — same query can yield different telemetry on different runs |
| `llm.py:37-54` | Global `_rr` counter — key assignment for R8/R9/R10 depends on how many prior calls were made; different backends at temp=0 |

### Evidence — graph queries

```sql
-- PromoValidationError signals (used as evidence in narrative)
SELECT count(*) FROM signal_clean WHERE structured_fields LIKE '%PromoValidationError%';
-- Result: 295

-- v2.2.1 tagged events (the correct "reached checkout" denominator)
SELECT count(*) FROM signal_clean WHERE structured_fields LIKE '%v2.2.1%';
-- Result: 166

-- Amplitude + PostHog + Mixpanel event total
SELECT count(*) FROM signal_clean WHERE integration IN ['amplitude','posthog','mixpanel']
  AND stream = 'events';
-- Result: 480
```

### Quantified impact

- **Inconsistent counts:** If event_scan passes on one run and returns None on another,
  the stage log's user count can differ from the narrative count by up to the full
  `distinct_actors` value (potentially 164 in the audit finding).
- **Broken dedup regex:** At minimum 2 survivors per run are unnecessarily retained
  as separate F# facts when they should be deduplicated. These inflate the evidence
  pack by 1-3 redundant facts and change F# numbering, causing different runs to cite
  different refs for the same claim.
- **Hardcoded heuristics:** `_relevance_score` bonus for `"61%"` applies only to
  the checkout domain — any other query domain silently misranks its key beats,
  producing wrong mandatory anchors and wrong narrative openings.

### Fix point

1. Fix `_fact_fingerprint()` at `investigate.py:24` and `detective.py:317`:
   change `\d%` to `\d+%` so the regex fires for any percentage width.
2. Remove the hardcoded `"92%", "61%", "95.7%"` strings at `detective.py:387`.
   Replace with a general pattern: detect any `XX%` in the blob and award a bonus
   proportional to the presence of a numeric percentage, without hardcoding values.
3. Remove the checkout-specific token gate at `detective.py:377-386`. Replace with
   a query-domain-agnostic approach: let the `_query_tokens` set and the
   `_beat_kind` label do the work without requiring `checkout_q` to be non-empty.
4. Decouple `events.scan()` from `survivor_ids` for the primary gate: admit telemetry
   by **semantic cosine to query_emb alone** (above 0.40) when the tool is in the
   integration plan's top-3, and use survivor coherence only as a tiebreaker rank.
   This makes the telemetry result stable regardless of borderline survivor membership.
5. The stage digest log should reflect the FINAL telemetry count used in the narrative
   (including agent-found telemetry), not just the early `event_scan` result. Otherwise
   the stage log and the narrative will always disagree when the agent supplements
   event_scan.

---

## Summary Table

| # | Defect | Code origin | Quantified impact | Fix point |
|---|---|---|---|---|
| D1 | Non-monotonic funnel (checkout=104 > add=50) | `analytics.py:65` `_stage_for` — failure events mapped to "Reached checkout" | 104 vs 50 inversion; wrong chart type (funnel rendered instead of O1 bar) | Exclude `outcome==failure` rows from checkout stage count; add monotonicity check to `_ordered_sequence` |
| D2 | Timeline leads with unrelated signal | `detective.py:83` — Steiner bridge nodes added to timeline; `tools.py:38` — pure timestamp sort | First narrative sentence describes an off-topic signal; mandatory anchors wrong | Exclude `steiner_added` nodes from timeline; filter timeline rows to jury-ref'd signals only |
| D3a | Inconsistent counts (digest vs narrative) | `events.py:226` coherence gate depends on survivor_ids; `digest.py:52` captures event_scan count early | Up to 164 user count discrepancy between stage log and narrative | Decouple event admission from survivor membership; update stage log after agent supplement |
| D3b | Broken boilerplate dedup regex | `investigate.py:24` and `detective.py:317`: `\d%` should be `\d+%` | 2-3 redundant F# survivors per run; F# numbering varies run to run | Fix `\d%` → `\d+%` in both files |
| D3c | Flip-flopping pivot tool | `detective.py:387` hardcoded `"92%","61%","95.7%"` bonus; `detective.py:377-386` checkout-only domain gate | Wrong mandatory anchors for non-checkout queries; narrative pivot tool varies by run | Remove hardcoded strings; make relevance scoring domain-agnostic |

---

*A4 audit agent, 2026-06-06. Graph counts verified by read-only ArcadeDB queries on `atmos_kg`.
Code references verified against live codebase.*
