# detective.py — Evidence dossier builder and narrative engine for R10 synthesis

**Location:** `brain/read/detective.py` · **Subsystem:** Read Path → Hypothesize → Debate → Synthesize (R8–R10) · **~732 lines** · **System python3 brain pipeline** (spawned by `POST /api/investigate`; never runs in the `.venv` FastAPI server directly)

---

## What it is

`detective.py` is the read path's evidence packaging and narrative engine. After the jury (R5) has selected survivors and the PCST bounding step (R7) has produced the tight subgraph, this module converts that raw evidence pack into a fully structured dossier — chronological timeline, trust-weighted multi-hop graph chains, grounded edge listings, sample telemetry rows, ranked key beats, and a human-readable prose narrative — so that the synthesis LLM (R10, gpt-oss-120b) receives a single, well-ordered case file rather than a bag of disconnected records. It also provides the compact representations that feed R8 (hypothesize) and R9 (PM-vs-Engineer debate). Every artifact it builds is deterministic given the same evidence pack: no models are called, no randomness is introduced.

---

## Where it sits

**Called by:**

- `brain/read/investigate_all.py` — calls `enrich_evidence_pack` at stage R7.5 (line 745) to attach the dossier artifacts to the pack in-place; then calls `build_ref_time_map` (line 49) early in the flow for timestamp indexing; and calls `build_dossier`, `build_mandatory_anchors`, `build_expanded_narrative`, `build_evidence_chain_from_pack`, and `_telemetry_prose` through `synthesize.py` at R10.
- `brain/read/synthesize.py` — the primary consumer; imports detective as `detective_mod`; calls `build_dossier` to produce the SYNTH_DOSSIER_MAX_CHARS-capped prompt context; `build_mandatory_anchors` to inject required citation beats; `build_expanded_narrative` + `build_evidence_chain_from_pack` as the deterministic LLM-fallback narrative; and `polish_narrative_cites` on the LLM-produced narrative to normalize all citation formats.
- `brain/read/debate.py` — calls `fmt_timeline_short` and `fmt_chains_block` to inject the dossier's timeline and graph chain blocks into the PM-vs-Engineer debate prompt (R9).

**Calls into:**

- `brain/read/tools.py` — `timeline(kg, node_ids, limit)` for ordered timestamp extraction; `find_path(kg, a, b)` for multi-hop trust-weighted path finding.
- `brain.config` — reads `EVIDENCE_TIMELINE_LIMIT` (40), `SYNTH_NARRATIVE_MAX_BEATS` (10), `SYNTH_DOSSIER_MAX_CHARS` (90 000), `DETECTIVE_PATH_PAIRS` (3), `DETECTIVE_SAMPLE_EVENTS` (15).
- `brain/read/digest.py` — `format_log(stage_digests)` for the stage log block in the dossier.

**DB tables accessed:** None directly. All inputs arrive via the `kg` object (ArcadeDB-backed KG accessor) and `pack`/`bound`/`reduced` dicts materialized by upstream stages. `detective.py` is read-only; it never writes a byte to any table.

**Downstream data flow:**
```
investigate_all (R7 PCST output: kg, bound, reduced, r8, debate_out)
    ↓  enrich_evidence_pack()          [mutates pack in-place]
    ↓  build_dossier()                 [→ synthesize.py prompt context]
    ↓  build_mandatory_anchors()       [→ synthesize.py anchor injection]
    ↓  build_expanded_narrative()      [→ synthesize.py fallback]
    ↓  polish_narrative_cites()        [→ final narrative cleanup]
    ↓  fmt_timeline_short / fmt_chains_block  [→ debate.py prompt]
```

---

## Code walkthrough

### `_fmt_fact(f)` (line 16)

```python
def _fmt_fact(f):
    t = f" @{f['time']}" if f.get("time") else " @time-unknown"
    q = f' — "{f["quote"]}"' if f.get("quote") else ""
    return f"{f['ref']} [{f['source']}]{t}: {f['label']}{q}"
```

Single-line serializer for a fact dict. Produces `F3 [stripe/charges] @2026-04-19T23:53: PromoValidationError raised — "discount code SAVE20 invalid"`. Used in the ALL GROUNDED FACTS block of the dossier. If `quote` is present (the verbatim `evidence_span` from the jury) it is appended after the label.

---

### `_pick_path_pairs(kg, terminals, max_pairs=3)` (line 22)

Selects up to `max_pairs` terminal-node pairs that form a plausible causal story to path-find across.

**Algorithm:**
1. Partitions terminals by integration into `deploy_ints` (`{"github", "gitlab", "figma"}`) and `fail_ints` (`{"stripe", "amplitude", "mixpanel", "posthog", "sentry", "zendesk", "datadog"}`).
2. If both sides have members, adds `(deploys[0], fails[0])` as the first pair — the canonical deploy→failure arc.
3. Calls `tools.timeline(kg, terminals, limit=50)` and if ≥2 timestamped terminals exist, adds the pair `(earliest, latest)` — the widest temporal span, which tends to bracket the incident window.
4. Falls back to `(terminals[0], terminals[1])` if still under `max_pairs`.
5. De-duplicates pairs via a `seen` set of sorted tuples to prevent the same pair being path-found twice.

The integration partition is hardcoded; it encodes product knowledge that a GitHub commit is more likely a cause than a Sentry error.

---

### `build_graph_chains(kg, bound, pack, max_pairs=None)` (line 47)

Turns the selected terminal pairs into human-readable multi-hop path strings.

For each pair produced by `_pick_path_pairs`, calls `tools.find_path(kg, a, b)` which returns a `{"hops": [...]}` dict where each hop has `from`, `to`, `from_label`, `to_label`, `edge` (edge type), and optionally `evidence_span`. Constructs a line per hop:

```
F1 [github/commits/cart-bug-fix…] --REFERENCES--> F4 [jira/issues/AT-399…] "fixed in #42"
```

Evidence spans are truncated to 80 chars. Timestamps are derived via `kg.signal_timestamp(node_id)` and serialized to `isoformat()[:19]` (second precision). Returns a list of chain dicts with `from_ref`, `to_ref`, `from_time`, `to_time`, `hops`, `text`. The `text` field is the pre-formatted multi-line string injected into the dossier's GRAPH CHAINS block.

---

### `build_chronological_timeline(kg, pack, bound, reduced, limit=None)` (line 79)

Builds the master ordered timeline of all relevant nodes.

**Steps:**
1. Collects node IDs from jury survivors (`reduced["survivors"]`) and PCST-bound nodes (`bound["nodes"]`), deduplicating.
2. Calls `tools.timeline(kg, node_ids, limit=limit+20)` (limit defaults to `EVIDENCE_TIMELINE_LIMIT=40`) which returns rows sorted oldest→newest with `id`, `iso` timestamp, `integration`, `stream`, `label`.
3. Truncates to `limit` rows, maps each to `ref` (via `pack["ref_to_id"]` inverted), `time`, `source` (`integration/stream`), `label`, `id`.
4. Collects up to 12 `unstamped` facts (from `pack["facts"]`) that have no timestamp and were not in the timeline rows — appended after the dated entries.

Output: a flat list of `{ref, time, source, label, id}` dicts, oldest-first, untimestamped last.

---

### `format_bound_edges(kg, bound, pack, limit=30)` (line 108)

Serializes the PCST subgraph's internal edges into readable lines.

For each edge in `bound["edges"]` (up to 30), emits:

```
F2 @2026-04-17T14:22 [github/commits cart-bug-fix…] --SHARED_ENTITY--> F7 @2026-04-19T22:41 [stripe/charges…] span="promo code SAVE20 used"
```

Fields: `from`, `to` → refs via `id_to_ref`; timestamps via `kg.signal_timestamp`; edge type from `e["type"]` or `e["predicate"]` or `"link"`; evidence span truncated to 90 chars if present.

---

### `format_telemetry_samples(event_scan, limit=None)` (line 130)

Formats individual failed event rows from the telemetry scan (from `evidence_tools`/`events.intelligent_scan`).

For each row in `event_scan["sample_failures"]` up to `DETECTIVE_SAMPLE_EVENTS=15`:

```
@2026-04-19T23:54 [mixpanel/events] actor=user_8821 version=v2.2.1v promo=SAVE20 — PromoValidationError
```

Fields used: `time`, `actor`, `version`, `error`/`name`, `integration`, `stream`, `promo` (optional).

---

### `enrich_evidence_pack(kg, pack, bound, reduced, top_k=None)` (line 149)

The single entry-point called by `investigate_all` at stage R7.5. Mutates the pack dict in-place by adding four keys:

- `pack["timeline"]` ← `build_chronological_timeline(...)`
- `pack["graph_chains"]` ← `build_graph_chains(...)`
- `pack["bound_edge_lines"]` ← `format_bound_edges(...)`
- `pack["telemetry_sample_lines"]` ← `format_telemetry_samples(...)` (only if `pack["event_scan"]` exists)

This is the only function called before both debate (R9) and synthesis (R10) — everything downstream reads from `pack` after this call.

---

### `_fmt_timeline_block(timeline)` / `_fmt_chains_block(chains)` (lines 159, 168)

Two private formatters that serialize the timeline and chain lists into the multi-line text blocks injected into the dossier. Public aliases `fmt_timeline_short` and `fmt_chains_block` (lines 247–253) expose these for debate.py.

Timeline format: `  @2026-04-17T14:22 [github/commits] F1 cart-bug-fix: version v2.2.1v released…`

Chain format:
```
CHAIN 1: F1 @2026-04-17T14:22 → F4 @2026-04-19T23:53
  F1 [cart-bug-fix…] --SHARED_ENTITY--> F4 [PromoValidationError…] "SAVE20 invalid"
```

---

### `build_dossier(kg, query, pack, bound, r8, debate_out, agent_out=None, stage_digests=None)` (line 179)

The core dossier assembler. Produces one comprehensive prompt-context string for the R10 synthesis LLM.

**Section order (each separated by a `═══` header):**
1. `QUESTION:` — the raw user query.
2. `CHRONOLOGICAL TIMELINE` — `_fmt_timeline_block(pack["timeline"])`.
3. `GRAPH CHAINS` — `_fmt_chains_block(pack["graph_chains"])`.
4. `BOUND SUBGRAPH EDGES` — `"\n".join(pack["bound_edge_lines"])`.
5. `ALL GROUNDED FACTS` — `_fmt_fact(f)` for each fact in `pack["facts"]`.
6. `TELEMETRY AGGREGATES` — `E#` refs with their line strings from `pack["event_facts"]`.
7. `SAMPLE USER/EVENT ROWS` (optional) — from `pack["telemetry_sample_lines"]`.
8. `WINNING HYPOTHESIS` + `OTHER HYPOTHESES` — from `r8["hypotheses"]`, selecting the primary by `r8["primary"]` id; falls back to `r8["hypotheses"][0]`.
9. `AGENT EXPLORATION` (optional) — `agent_out["summary"]` + up to 8 findings + 8 tool steps (from the R8.5 evidence agent).
10. `STAGE LOG` — `digest_mod.format_log(stage_digests)`.
11. `DEBATE REVIEW` — PM view, Engineer view, confidence, missing_data, counter_evidence from `debate_out`.

**Truncation:** if the assembled string exceeds `SYNTH_DOSSIER_MAX_CHARS` (90 000), it is hard-truncated with `"\n… [dossier truncated for context limit]"`.

---

### `_fact_body(f)` (line 257)

Picks the best readable text for a fact. Prefers `f["quote"]` (the verbatim evidence span) if ≥20 chars, otherwise falls back to `f["label"]`. Truncates at 140 chars on a word boundary (`rsplit(" ", 1)[0] + "…"`). Used throughout the narrative and beat-selection logic.

---

### `_beat_kind(f)` (line 268)

Classifies a fact into one of seven narrative kinds: `pr`, `deploy`, `incident`, `error`, `metric`, `confirm`, `default`. Uses `f["source"]` (the `integration/stream` string) and `f["label"]` string matching.

Key rule: commits whose label contains customer-symptom language (`"customers report"`, `"button unresponsive"`, `"promovalidation"`, `"discount code"`, etc.) are classified as `"confirm"`, not `"deploy"` — this prevents them from being treated as a root cause event. All other commits with `"deploy"`, `"release"`, or `"v2."` in the label fall into `"deploy"`.

---

### `_ordered_fact_beats(pack)` (line 292)

Produces a chronologically ordered, deduplicated fact list by:
1. Timeline order first — walks `pack["timeline"]` in order, appending facts whose `ref` matches.
2. Remaining timed facts — sorted by `f["time"]`.
3. Untimestamped facts — appended last.

This is the input list for `_pick_key_beats` and the narrative builders.

---

### Deduplication / noise-filter machinery (lines 316–343)

Three supporting helpers used by `_pick_key_beats`:

**`_METRIC_BOILER` / `_SHARED_BOILER` (lines 316–322):** compiled regexes that strip incident boilerplate from fact text before near-duplicate keying. Patterns:
- `_METRIC_BOILER`: `"checkout success rate fell from \d+% to \d%..."` — strips the repeated metric sentence that appears in every postmortem signal.
- `_SHARED_BOILER`: `"multiple customers report..."`, `"after the v2.2.1v deploy..."`, `"the common factor is..."`.

**`_body_key(text)` (line 325):** applies all boilerplate regexes, lowercases, strips non-alphanumeric, returns the first 14 words as the dedup key. Two facts with the same `_body_key` are treated as near-duplicates and only the first is kept.

**`_metric_key(f)` (line 335):** detects metric-drop facts (containing two percentage figures and `"success rate"` or `"conversion dropped"`). Returns a stable key like `"metric:92%->61%"` so that the same metric drop reported by multiple sources (e.g., Datadog AND Amplitude) appears only once in the narrative.

---

### `_source_tier(f)` (line 346)

Scores source credibility on a 1–5 scale for narrative citation preference:
- 5: customer-facing signals — events, incidents, tickets, conversations, slack, zendesk, intercom, sentry.
- 4: pull_requests / merge_requests.
- 3: commits (when classified as `deploy`).
- 2: commits classified as anything other than `deploy`.
- 1: commits classified as `confirm` (customer symptom in commit title — likely a copy-paste of a Slack message, lowest signal).

---

### `_query_tokens(query)` (line 362)

Tokenizes the query into a stop-word-filtered set of 4+ char lowercase tokens. Stop words: `{"why", "what", "when", "where", "which", "how", "are", "our", "the", "and", "for"}`. Used by `_relevance_score` to count how many query terms appear in a fact's text.

---

### `_relevance_score(f, query_tokens)` (line 368)

Composite relevance scorer for beat selection. Sums:
- Token overlap: +1 per query token found in `_fact_body(f) + f["label"]`.
- Kind bonus: `pr=4`, `deploy=3`, `error=3`, `metric=3`, `incident=2`, `confirm=1`, `default=0`.
- Source tier weight: `_source_tier(f) * 0.4`.
- Penalizes: commits classified as non-deploy/non-confirm lose 6 points (`score -= 6`).
- Checkout-query guard: if the query contains checkout/promo/conversion/cart/drop tokens but the fact does not, AND the fact mentions fulfilment/shipping/stock vocabulary, subtract 12. This prevents shipping-delay facts from polluting checkout-failure answers.
- Hard number bonus: +3 if the fact mentions specific percentages (`"92%"`, `"61%"`, `"95.7%"`) or `"success rate"` / `"conversion dropped"`.

---

### `_pick_key_beats(beats, query, max_beats=None)` (line 392)

The central beat-selection function. Selects up to `SYNTH_NARRATIVE_MAX_BEATS=10` diverse, high-signal facts for the narrative and mandatory-anchor list.

**Algorithm:**
1. Scores all beats with `_relevance_score`, breaking ties by `_source_tier` then `time`.
2. Two-pass selection:
   - **Priority pass:** iterates `priority_kinds = ("pr", "deploy", "incident", "error", "metric", "confirm", "default")` in order; for each kind, takes the top-scored fact of that kind that passes both `_body_key` dedup and `_metric_key` dedup. Ensures at least one PR, one deploy, one error, etc. appear when available.
   - **Fill pass:** fills remaining slots from the ranked list, still gated by dedup checks.
3. Final sort: chronological by `f["time"]` (untimestamped fall to end via sentinel `"9999"`).
4. Truncates to `max_beats`.

---

### `_fmt_beat_line(f, role=None)` / `_role_for_beat(f, idx, kind, prev_kind)` (lines 436, 447)

`_fmt_beat_line`: renders a single timeline bullet as `**Role** — @timestamp: body (F#)`. Role is omitted if None.

`_role_for_beat`: assigns a human role label based on beat position and kind: `"Early signal"` (idx==0), `"Code change"` (pr), `"Deploy"` (first deploy), `"Customer reports"` (incident), `"Error signature"` (error), `"Impact metric"` (metric), `"Corroboration"` (confirm). Used by the frontend `TimelineDiagram` Role badges.

---

### `_compact_telemetry_block(pack)` (line 465)

Generates a short bullet list (max 5 items) from the event scan, used in narrative contexts that cannot accommodate the full E-facts table. Logic:

1. If no `event_scan`, falls back to up to 4 `event_facts` line strings.
2. Otherwise, emits (with `E#` refs from `_telemetry_refs`):
   - Distinct failed-user count.
   - Per-version failure rate bullets.
   - Top error message bullets (up to 3).
   - Top event-name occurrence.

---

### `format_readable_time(iso_or_dt)` (line 500)

Converts an ISO timestamp string or datetime object to human-readable prose: `"April 19, 2026 at 11:53 PM UTC"`. Handles `Z` suffix and `+HH:MM` offsets. Falls back to `str(iso_or_dt)[:19]` on parse failure. The synthesis LLM is instructed to copy this format verbatim rather than reformatting timestamps itself.

---

### `build_ref_time_map(pack)` (line 522)

Builds a `{ref: iso_time}` dict from both `pack["facts"]` and `pack["timeline"]` rows, with facts taking precedence over timeline rows (facts carry jury-verified provenance). Timestamps are truncated to second precision (`[:19]`). Used by `polish_narrative_cites` and by `investigate_all` (line 49) for early time-indexing.

---

### Citation normalization machinery (lines 536–553)

Two compiled regexes and the `polish_narrative_cites` function:

```python
_ISO_CITE_RE = re.compile(r"@(\d{4}-\d{2}-\d{2}T[\d:.]+)\s*\(([FE]\d+)\)")
_BARE_REF_RE = re.compile(r"(?<!\()(?<![@.\d])([FE]\d+)\b(?!\))")
```

`_ISO_CITE_RE` matches legacy `@2026-04-19T23:53 (F3)` patterns left by the LLM and replaces them with `"April 19, 2026 at 11:53 PM UTC (F3)"` using `format_readable_time`. `_BARE_REF_RE` wraps any bare `F#` or `E#` reference that is not already parenthesized (negative lookbehind: not preceded by `(`, `@`, `.`, or digit) into `(F#)` form. Both run on the LLM-produced narrative in `polish_narrative_cites`.

---

### `build_mandatory_anchors(pack, query)` (line 556)

Produces the anchor block injected into the synthesis prompt to force citation of the most important facts. Calls `_ordered_fact_beats → _pick_key_beats` to select up to `SYNTH_NARRATIVE_MAX_BEATS` key facts, then formats each as:

```
  • April 17, 2026 at 2:22 PM UTC [github/commits] cart-bug-fix released (F1)
```

The synthesis LLM is told these anchors MUST appear in the narrative.

---

### `_telemetry_refs(scan)` (line 566)

Computes the correct E# assignment for each telemetry line by simulating the ordering used in `events.evidence_lines()` — E1 = totals line; E2 = failure-actor line (if `scan["failure_actor_count"]` is non-zero); then E3+ for version breakdown entries; then errors. Returns `{"actor": "E2"|None, "versions": ["E3", "E4", ...], "errors": ["E5", ...]}`. This avoids the prior bug where hardcoded `E2/E3+i/E5+i` offsets pointed at the wrong ref whenever the actor line was absent or there were not exactly two version entries.

---

### `_telemetry_prose(pack)` (line 591)

Produces one readable impact paragraph:

> "Telemetry confirms the scope: **47 distinct users** hit a failed checkout event (E2); version **v2.2.1v** failed **74%** of 183 version-tagged events (143 failures, 183 with explicit pass/fail) (E3); **PromoValidationError** appeared 62 times (E5). The failure is concentrated on the bad release, not the prior version."

Uses `_telemetry_refs` for correct E# assignments and `zip` pairing to avoid index-out-of-bounds. Called by `synthesize.py` (line 164) to inject measured impact into the synthesis prompt.

---

### `_opening_for_query(query, root_cause)` (line 617)

Generates the opening sentence of the expanded narrative:

> "**why are checkouts dropping?** The evidence points to one main story: a v2.2.1v promo-code validation regression. Below is the chronological case file from your connected tools — each claim is tied to a grounded record (F#) or measured telemetry (E#)."

Strips a leading `"The "` from `root_cause` if present, and strips trailing `?` from the query.

---

### `build_expanded_narrative(pack, query, root_cause)` (line 629)

The deterministic LLM-fallback narrative. If the synthesis LLM fails or is bypassed, this produces a structured Markdown response from pure code logic.

**Structure:**
1. Opening line from `_opening_for_query`.
2. `## What happened` — buckets key beats into four phases (`early`/`change`/`break`/`impact`) by `_beat_kind`; writes prose sentences per phase using `format_readable_time` for dates.
3. `## Measured impact` — appends `_telemetry_prose(pack)` if event scan data exists.
4. `## Verdict` — the `root_cause` string stripped of leading `"The "`.

Returns a multi-section Markdown string. `build_chronological_narrative` (line 690) is a public alias.

---

### `build_evidence_chain_from_pack(pack, query="")` (line 695)

Builds the structured `chain` list for the casefile contract: `[{"claim": "On April 17...", "cite": "F1"}, ...]`. Used by `synthesize.py` as the deterministic fallback evidence chain.

1. Selects key beats via `_pick_key_beats`.
2. Formats each as `"On <time>, <body>."` or just `<body>` if no timestamp.
3. Appends telemetry chain entries — distinct failed users (E2), version breakdown entries (E3+), error entries (E5+) — but only if the corresponding E# ref exists in `pack["event_facts"]` (checked via a `have` set). This avoids citing a ref that does not exist in the issued pack.

---

## Data in → Data out

### Inputs

| Name | Type | Source | Key fields used |
|---|---|---|---|
| `kg` | KG accessor object | ArcadeDB-backed, built in R4 | `.signal_timestamp(id)`, `.is_signal(id)`, `.label(id)` |
| `pack` | dict | Built by `packer.py` (R6 consensus) | `facts`, `event_facts`, `event_scan`, `ref_to_id`, `timeline` (added here) |
| `bound` | dict | PCST output (R7) | `nodes`, `edges`, `terminals` |
| `reduced` | dict | Jury reduce output (R5) | `survivors` (list of `{id, ...}`) |
| `r8` | dict | Hypothesize output (R8) | `hypotheses` list, `primary` id, `evidence_pack` |
| `debate_out` | dict | Debate output (R9) | `pm_view`, `eng_view`, `confidence`, `missing_data`, `counter_evidence` |
| `agent_out` | dict or None | R8.5 evidence agent | `summary`, `findings`, `steps` |
| `stage_digests` | list or None | Stage log collector | Per-stage emit lines |

### Outputs

| Function | Output type | Consumed by |
|---|---|---|
| `enrich_evidence_pack` | Mutates `pack` in-place (adds `timeline`, `graph_chains`, `bound_edge_lines`, `telemetry_sample_lines`) | `synthesize.py`, `debate.py` |
| `build_dossier` | `str` (up to 90 000 chars) | R10 synthesis LLM prompt context |
| `build_mandatory_anchors` | `str` (bullet list) | R10 synthesis LLM anchor injection |
| `build_expanded_narrative` | `str` (Markdown) | `synthesize.py` fallback narrative |
| `build_evidence_chain_from_pack` | `list[{claim, cite}]` | `casefile.py` chain contract |
| `polish_narrative_cites` | `str` | Final LLM narrative in synthesize.py |
| `fmt_timeline_short` / `fmt_chains_block` | `str` | `debate.py` R9 prompt |
| `build_ref_time_map` | `dict[ref→iso]` | `investigate_all.py` early time indexing |
| `format_readable_time` | `str` or `None` | Inline in narrative sentences |
| `_telemetry_prose` | `str` | `synthesize.py` impact paragraph injection |

---

## The moat

**1. Cross-integration dot-connection, grounded in the KG edge schema.**
`build_graph_chains` traces multi-hop paths (GitHub commit → SHARED_ENTITY → Stripe charge → TEMPORAL_NEAR → Sentry error) using only edges that were written to the KG with a receipt (`evidence_span`, `confidence`, `source_signal_id`). The LLM at R10 is handed the literal chain text — not asked to infer it. A competitor building on raw embeddings alone cannot produce a cited `"commit F1 --SHARED_ENTITY(v2.2.1v)--> charge F4"` path because they have no graph to traverse.

**2. Near-duplicate suppression before the LLM ever sees the evidence.**
The `_body_key` / `_metric_key` / `_METRIC_BOILER` machinery strips incident boilerplate and deduplicates near-identical facts at the beat-selection stage. Without this, a "success rate fell from 92% to 61%" sentence that appears in every postmortem signal (copied across Slack, Notion, Jira, Sentry) would consume the entire max_beats budget and leave the LLM with nothing but repetitions. The LLM cannot do this dedup itself reliably — it would either summarize into one line (losing citations) or repeat the same number ten times with ten different refs.

**3. Correct E# references via dynamic offset computation.**
`_telemetry_refs` computes the E# assignment by simulating the `events.evidence_lines()` ordering at documentation time, not at hardcode time. The prior hardcoded `E2/E3+i/E5+i` offsets produced wrong citations whenever the actor line was absent or the version count differed from two — the LLM cited "E3" for a version stat that was actually "E4". The fix is purely deterministic: no model involved, just arithmetic over the scan dict structure.

**4. Deterministic fallback narrative — zero LLM dependency for the prose skeleton.**
`build_expanded_narrative` produces a complete, properly structured, date-accurate Markdown case file from pure code. If the synthesis LLM fails, times out, or returns unusable output, the product still returns a cited, phase-structured narrative to the PM. The fallback uses the same `_pick_key_beats` scoring, `format_readable_time` dates, and `_telemetry_prose` impact paragraph as the main path — so there is no quality cliff between "LLM worked" and "LLM failed".

**5. Citation normalization as a hallucination barrier.**
`polish_narrative_cites` runs after the LLM produces its narrative. The two regexes catch both legacy `@ISO (F#)` timestamps (which the LLM sometimes emits when it copies a timestamp verbatim from the dossier) and bare `F3` refs (which appear without parentheses when the LLM writes naturally). Both are normalized before the narrative reaches the frontend. This means the frontend's citation renderer and the NLI gate (R11) always see `(F3)` form, never ambiguous bare refs.

**6. No randomness introduced.**
`detective.py` calls no models and uses no random state. Given the same `kg`, `pack`, `bound`, `reduced`, and `r8` dicts, every function returns byte-identical output. This is what makes the dossier a stable input to the synthesis LLM — the jury (R5) is already deterministic via `temp=0+fixed seed`; detective.py extends that determinism through to the R10 prompt boundary.

**7. Context budget management.**
The 90 000-char hard truncation in `build_dossier` is a safety net, but the real budget discipline is the `SYNTH_NARRATIVE_MAX_BEATS=10` beat cap and the `limit=30` edge cap in `format_bound_edges`. A naive approach of dumping all jury survivors into the prompt would fill the context window and force the LLM into generic summarization. By selecting 10 structurally diverse, query-relevant beats in chronological order, the dossier fits in a fraction of the context window while containing the highest-signal evidence.

---

## Website angle

- **"Cross-tool root cause in one cited timeline"** — Atmos automatically traces a GitHub deploy through to Stripe charge failures and Sentry errors, presenting the complete chain as a cited, chronological case file — not a vague AI summary. Every bullet is tied to a real record (`F#`) or measured count (`E#`) with a timestamp.

- **"Evidence, not hallucination"** — Before any answer reaches a PM, the detective engine deduplicates near-identical facts from 18 tools, eliminates boilerplate, and ensures every telemetry stat cites the correct source reference. The synthesis model is handed a pre-verified dossier — it can only cite what the KG actually contains.

- **"Always a cited answer, even when the AI is down"** — The deterministic fallback narrative means the product returns a properly structured, date-accurate case file from pure code if the synthesis LLM is unavailable — same citations, same phase structure, same impact paragraph.
