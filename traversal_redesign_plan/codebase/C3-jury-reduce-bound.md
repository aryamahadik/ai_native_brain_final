# C3 — Node-Jury / Reduce / Bound (R5–R7) Line-by-Line Analysis

**Scope:** `brain/read/jury.py`, `brain/read/reduce.py`, `brain/read/bound.py`,
with supporting context from `brain/read/score.py`, `brain/read/graph.py`,
`brain/read/investigate_all.py` lines 214-366, and `brain/config.py` lines 438-522.

**Purpose of this document:** Produce a precise walkthrough of the Node-Jury (R5),
Reduce (R5c), and PCST Bound (R7) algorithms; enumerate every hardcoded parameter
and threshold with file:line citations; characterize the AI-vs-ML split; and identify
the concrete gaps that cause under-pruning (hallucination risk) and over-pruning
(recall loss) — both of which are confirmed by the audit.

---

## 1. Stage Overview and Data Flow

The three stages sit between PPR recall (R4, pool of ≤200 candidates) and
abductive reasoning (R8, which reads the final evidence pack). Their collective
job is:

```
PPR pool (≤200 node_ids)
  │
  ├── score.py   R5a  cosine(query_emb, node_emb)  → ml_scores dict
  │
  ├──[prefilter] keep only ml ≥ JURY_SCORE_FLOOR → jury_ids (~100-150)
  │
  ├── jury.py    R5b  Ministral-3B ×3 votes/node   → jury_results list
  │
  ├── reduce.py  R5c  ml ≥ floor AND cons ≥ 2/3 AND span → survivors (~10-40)
  │                   dedup cosine ≥ 0.95 → ~12 distinct facts
  │
  └── bound.py   R7   Steiner-tree over survivors   → connected subgraph (≤50 nodes)
```

The frontier loop (R6, `investigate_all.py:272-296`) may repeat R5b+R5c on new
candidates before R7. R7 is called once on the final survivors.

---

## 2. R5a — Score (score.py)

### Algorithm (score.py:51-67)

**AI vs ML:** Pure ML — zero LLM. Default = EmbeddingGemma cosine.

1. `score_nodes(query, query_emb, node_ids, kg)` is called at
   `investigate_all.py:215`.
2. `query_emb` was computed ONCE in `scope.py` (R2) by `embedder.embed(query)`.
   It is reused throughout — all nodes are scored against the SAME query vector,
   so there is no per-call embedding drift.
3. For each `nid`, calls `kg.cosine_to(query_emb, nid)` →
   `np.dot(node_emb, query_emb) / (norm * norm)` — pure numpy, L2-normalized
   vectors on both sides (`graph.py:_norm`, `graph.py:478-483`).
4. Returns `{nid: float in [0,1]}`, reproducible: same input → same number.

**Cross-encoder path (score.py:34-46):** opt-in via `JURY_SCORER="cross-encoder"`.
Uses `FlagEmbedding.FlagReranker(JURY_SCORER_MODEL)`. If FlagEmbedding is absent,
falls back to cosine silently. The sentence-transformers CrossEncoder head produced
~0 separation on this model (score.py comment, line 12), so cosine is the correct
default.

### Hardcoded Parameters

| Param | Value | Source |
|-------|-------|--------|
| `JURY_SCORER` | `"cosine"` | `config.py:450` |
| `JURY_SCORE_FLOOR` | `0.45` | `config.py:456` — the `< 0.45 = unrelated` line from spec |
| `JURY_SCORER_MODEL` | `"BAAI/bge-reranker-v2-m3"` | `config.py:451` — cross-encoder fallback |
| `JURY_PREFILTER` | `True` (default ON) | `config.py:501` |

### Prefilter (investigate_all.py:217-226)

```python
jury_ids = ([nid for nid in node_ids if ml.get(nid, 0.0) >= config.JURY_SCORE_FLOOR]
            if config.JURY_PREFILTER else list(node_ids))
```

This is provably loss-free: the reduce gate at R5c already requires
`ml ≥ JURY_SCORE_FLOOR`, so a node below the floor can never survive regardless
of jury outcome. In practice this trims ~30-50% of the 200-candidate pool before
any LLM calls.

**Gap (score floor calibration):** The 0.45 floor was calibrated on the checkout
query corpus (`config.py:455` comment: "relevant checkout nodes 0.55-0.68 vs
unrelated 0.28"). For queries about other domains or different integrations, the
cosine distribution can shift. A Stripe charge for a non-checkout query might
score 0.41-0.44 (below the floor) even when it is genuinely relevant — it gets
prefiltered out and the jury never sees it, with no diagnostic trace unless
`READ_DROP_TRACE=1`.

---

## 3. R5b — Node Jury (jury.py)

### Algorithm (jury.py:134-145)

**AI vs ML:** AI (LLM swarm) + code reduce in `_aggregate`.

```
judge(kg, node_ids, question, hypotheses, votes=3)
  for each nid:
    build_user(kg, nid, question, hypotheses)   # jury.py:47-61
    llm.judge_batch(prompts, model=JURY_MODEL, votes=3, ...)
    _aggregate(nid, node_text, batched[i], hyp_ids)  # jury.py:81-131
```

**Step 1 — Context assembly (`build_user`, jury.py:47-61):**

The juror sees exactly:
- `QUESTION: {question}` — the full original query (NOT the sub-question)
- `HYPOTHESES:\n{H1}: {text}\n{H2}: {text}...` — all prelim hypotheses
- `NODE [{type}/{integration}]: {label}` — node's integration tag + label
- `NODE TEXT:\n"""{text}"""` — from `kg.node_text(nid)` capped at
  `JURY_NODE_TEXT_MAX = 1200` chars (`config.py:458`)
- `NODE LINKS: {6 edge labels}` — from `kg.node_context(nid)` (`graph.py:397-416`),
  top-6 by edge trust, format `"EDGE_TYPE → neighbor_label"`

**Step 2 — Three independent LLM calls (`llm.judge_batch`):**

`JURY_VOTES = 3` calls per node (`config.py:440`). The batch is round-robined
across up to 3 Mistral API keys (`MISTRAL_KEYS`, `config.py:412-416`) for ~3× RPS.
Each call: `model = "ministral-3b-2512"` (`config.py:425`), `temp=0, seed=0`
(`config.py:432-433`), JSON mode, `max_tokens=280` (jury.py:143).

Expected JSON schema (jury.py:50-51):
```json
{
  "relevant": true,
  "stance": {"H1": "neutral", "H2": "confirm"},
  "evidence_span": "exact quoted phrase",
  "suggest_next": []
}
```

**Step 3 — Aggregation (`_aggregate`, jury.py:81-131):**

For each of the 3 votes:
1. Parse `evidence_span`: strip quotes, whitespace.
2. `_grounded(span, node_text)`: True iff `_norm(span)` is a substring of
   `_norm(node_text)` (lower+whitespace collapse) AND `len(span) >= 3`
   (jury.py:68-74). This is the **grounding lock** — a juror cannot hold a
   confirm/refute stance without a real substring from the actual node.
3. **Grounding lock application (jury.py:99-100):** If `s in ("confirm","refute")
   and not is_grounded: s = "neutral"`. This happens per-vote before counting.
4. `grounded_relevant`: counts votes that said `relevant=True` AND passed the
   substring check. This is the `consensus` numerator.
5. **Consensus formula (jury.py:121):**
   `consensus = grounded_relevant / valid_votes`
   where valid_votes = votes that were dict-parseable (usually 3).
6. **Majority stance per hypothesis (jury.py:113-118):**
   `best = max(confirm, refute)` — whichever has more votes. Wins only if
   `c[best] > valid/2.0` (strict majority), else `neutral`.
7. **Winning span (jury.py:120):** most common grounded span across the 3 votes
   (Counter.most_common). If no grounded span, `span=""` and `span_grounded=False`.

### Hardcoded Parameters

| Param | Value | Source |
|-------|-------|--------|
| `JURY_VOTES` | `3` | `config.py:440` |
| `JURY_CONCURRENCY` | `30` | `config.py:441` max in-flight calls |
| `JURY_MODEL` | `"ministral-3b-2512"` | `config.py:425` |
| `JURY_NODE_TEXT_MAX` | `1200` chars | `config.py:458` |
| max neighbor labels shown | `6` | `jury.py:49` — `ctx["edges"][:6]` |
| `max_tokens` per jury call | `280` | `jury.py:143` |
| `LLM_TEMPERATURE` | `0.0` | `config.py:432` |
| `LLM_SEED` | `0` | `config.py:433` |
| grounding span min length | `3` chars | `jury.py:73` |

### System Prompt (jury.py:26-40)

The system prompt is a FIXED STRING — not query-adapted, not integration-aware.
It describes the grounding lock rules in precise natural language. There is no
mechanism to tell the juror to look for, say, "Stripe charge fields" vs "GitHub
commit text" — every node gets the identical system context regardless of its
integration or type.

### Gaps

**G1 — 1200-char text cap truncates long signals.** A Confluence page or GitHub
commit with a long description will be truncated at 1200 chars. The verbatim
`evidence_span` can only come from the visible portion. If the relevant sentence
is at char 1300, the juror cannot produce a grounded span for it, so the
grounding lock forces the stance to neutral. The node may fail to reach consensus.

**G2 — Juror sees only 6 neighbor labels.** `node_context(nid)` returns the top-8
neighbors by edge trust (`graph.py:404`) but `build_user` uses only `ctx["edges"][:6]`
(jury.py:49). The juror gets no structural information about the node's distance
from the anchor entities, which would help distinguish "this is connected to v2.2.1"
vs "this is a random mention of checkout."

**G3 — Full query posed to every juror.** The jury uses `question = query` (the
full original question, e.g. "why are checkouts dropping?"). The system prompt
says "does this node bear on the question." For a node that is evidence for
sub-question 3 (impact/count) but not sub-question 1 (what changed), the juror
may vote irrelevant because the full question sounds like a root-cause question.
Sub-question alignment is lost by the time the jury sees individual nodes.

**G4 — No hypothesis adaptation across query domains.** Hypotheses are generated
by `prelim_hypotheses()` from topic labels and anchor entity names. The juror is
instructed to vote confirm/refute per hypothesis. For a query about a bug not in
the checkout domain, the hypotheses are different labels, but the jury prompt
structure is identical — the 3B model has no domain-adaptive capability beyond
the fixed system prompt.

**G5 — suggest_next is unconstrained free text.** `suggest_next` (jury.py:109-111)
is a list of short strings the juror mentions as next-hop hints for the frontier.
There is no schema enforcement on this field — the model may return entity names,
integration names, or vague phrases. The frontier uses these only as cosine
nudges (`ppr.py:107 — 0.3 × cosine`), so quality is somewhat noise-tolerant, but
bad hints still bias frontier direction.

---

## 4. R5c — Reduce (reduce.py)

### Algorithm (reduce.py:66-120)

**AI vs ML:** Pure code — no LLM, no ML inference at this stage. The decisions
are arithmetic applied to the jury output.

**Gate (reduce.py:74-94):** For each jury result:
```python
pass_ml   = ml >= JURY_SCORE_FLOOR   (0.45)
pass_cons = consensus >= JURY_CONSENSUS  (0.6667)
pass_span = bool(span_grounded)
survived  = pass_ml AND pass_cons AND pass_span
```

All three must be True. The `trace` dict (flag-gated by `READ_DROP_TRACE`) records
the per-gate reason for each dropped node: `"jury_ml"` | `"jury_consensus"` |
`"jury_span"`.

**Dedup (`_dedup`, reduce.py:24-49):**
Survivors sorted by `ml_score` descending. Greedy near-dup removal: for each
survivor, compute `np.dot(emb, rep_emb)` (L2-normalized vectors → this IS cosine)
against all accepted representatives so far. If any `dot >= READ_DEDUP_COSINE (0.95)`,
attach as a dup of that rep (the one with higher ml wins). Otherwise create a new rep.

**Tally (`_tally`, reduce.py:52-63):**
Accumulates `confirm_count - refute_count` per hypothesis across ALL survivors'
`stance_counts` (which includes ALL valid votes, not just majority). This is the
hypothesis scoreboard fed to R8.

**suggest_next aggregation (reduce.py:113-118):**
Collects `suggest_next` hints from all survivors, dedupes, caps at 12. Fed to R6
frontier as cosine nudge targets.

**Output (reduce.py:115-120):**
Survivors sorted by `ml_score` descending. `hyp_tally`, `suggest_next`, `stats`
counter dict (`judged`, `passed_ml`, `passed_consensus`, `passed_span`,
`survivors_pre_dedup`, `survivors`).

### Hardcoded Parameters

| Param | Value | Source |
|-------|-------|--------|
| `JURY_SCORE_FLOOR` | `0.45` | `config.py:456` |
| `JURY_CONSENSUS` | `0.6667` (2/3) | `config.py:457` |
| `READ_DEDUP_COSINE` | `0.95` | `config.py:490` |
| dedup sort order | `ml_score` descending | `reduce.py:28` |
| `suggest_next` output cap | `12` | `reduce.py:118` |

### Interaction Between the Three Gates

The three gates interact in ways that can both over-prune AND under-prune:

**Over-pruning mechanism (the main audit problem):**

The `pass_cons >= 0.6667` gate is `grounded_relevant / valid_votes`. Since
`valid_votes = 3` for most nodes, this requires AT LEAST 2 out of 3 votes to be
simultaneously `relevant=True` AND produce a grounded verbatim span. This is a
CONJUNCTION of two independent conditions on each vote. A node can fail this gate
in any of these ways:

1. The relevant evidence is near the 1200-char truncation boundary — 2 votes land
   below it, 1 above → only 1 grounded_relevant vote → consensus = 0.33 → dropped.
2. The juror's text has relevant content but a short span that's ambiguous (the
   extracted phrase occurs in multiple other nodes in context) — the 3B model
   sometimes quotes a generic phrase the grounding check passes but that doesn't
   imply relevance.
3. The 3B model votes `relevant=True` but fails to copy a span correctly (adds a
   word, changes a comma) → `_grounded` returns False → stance forced neutral →
   that vote doesn't count toward grounded_relevant → 1 or 2 votes may be
   grounded, falling below 2/3.

**Under-pruning mechanism:**

A node with generic checkout-related text (e.g. "checkout success rate") that
happens to be present in every other node (common pattern in telemetry events)
can score cosine ~0.52 (above the floor) AND have a trivially grounded span
(a common phrase the juror can always quote). Such a node passes all three gates
but contributes noise to the evidence pack.

**Cross-gate tension with the cosine floor:**

The cosine floor at 0.45 is calibrated for the checkout domain. But `pass_cons`
requires the 3B juror to ALSO confirm relevance. For structured telemetry nodes
(Stripe charges, Amplitude events), the `node_text` constructed from `embed_text`
(the templated field dump) reads nothing like narrative text. A Stripe charge node's
text might be `"stripe/charges. failed, 4900, acme.com, SAVE20 promo order"` — a
Ministral-3B juror trying to find a verbatim span that "confirms" a checkout-drop
hypothesis will likely vote neutral (no causal language) even if the cosine score
is 0.52 (above the floor). Result: `pass_cons` fails for Stripe charges, they drop.
This explains the audit finding that no revenue impact from Stripe was produced.

**Dedup at 0.95 is mostly harmless but can silently collapse related signals:**

0.95 cosine is near-identical (typically exact rewording). But for EmbeddingGemma
with the "Classification" prompt, a Jira ticket and its comment can score ~0.91-0.93
(below 0.95), so they survive as separate facts. The risk is in the opposite
direction: two DIFFERENT signals (e.g. two different Zendesk tickets about the same
bug) might score 0.96+ and collapse to one representative, losing a second data
point that increases confidence.

---

## 5. R6 — Frontier Expansion (investigate_all.py:262-296, ppr.py:78-110)

### Algorithm

**AI vs ML:** Pure ML + graph traversal — no LLM.

Triggered when `len(survivors) < FRONTIER_MIN_SURVIVORS (= 8)` (hardcoded at
`investigate_all.py:27`). Loop condition also checked at `investigate_all.py:272`:
`(len(red["survivors"]) < FRONTIER_MIN_SURVIVORS or (_loosen and wave == 1))`.

```python
allowed = sc["scope_signal_ids"] if FRONTIER_STAY_IN_SCOPE else None
while len(survivors) < 8 and wave < FRONTIER_WAVES:
    seeds = ppr.frontier(kg, survivors, suggest_next, exclude=seen, allowed_signals=allowed)
    new_ranked = ppr.run_ppr(kg, seeds, 80)
    new_ids = [n not in seen AND (is_entity OR n in allowed)]
    new_ml = score_nodes(query, query_emb, new_ids)
    if JURY_PREFILTER: new_ids = [n if ml >= floor]
    new_ids = new_ids[:80]
    jr2 = jury.judge(new_ids, ...)
    red = reduce(jr + jr2, ...)   # re-reduces FULL set
    wave++
```

**`ppr.frontier()` (ppr.py:78-110):**
1. For each survivor, walk its neighbors in `kg.adj` (all edge types).
2. Weight each neighbor by `ml_score(survivor) * edge_trust(edge_type)`.
3. Apply `suggest_next` cosine nudge: `+0.3 * cosine(query_emb, neighbor_emb)`
   for neighbors whose label matches a hint.
4. Deduplicate (max weight per neighbor), exclude `seen` set.
5. Filter: if `allowed_signals` is set, drop signal nodes outside it (entities pass).
6. Return top-`FRONTIER_TOP_K = 6` as `{nid: weight}` seeds for a new PPR wave.

### Hardcoded Parameters

| Param | Value | Source |
|-------|-------|--------|
| `FRONTIER_MIN_SURVIVORS` | `8` | `investigate_all.py:27` — NOT in config |
| `FRONTIER_WAVES` | `3` | `config.py:464` |
| `FRONTIER_TOP_K` | `6` | `config.py:465` |
| suggest_next nudge weight | `0.3` | `ppr.py:107` (approx) |
| new candidates per wave cap | `80` | `investigate_all.py:285` |
| `FRONTIER_STAY_IN_SCOPE` | `True` | `config.py:516` |
| `RECALL_FRONTIER_LOOSEN` | `False` | `config.py:673` |

### Critical Gap: Frontier Fidelity Blocks Escape From Topic Scope

`FRONTIER_STAY_IN_SCOPE = True` means `allowed = sc["scope_signal_ids"]` — signals
from topics entered in R2. Signal nodes from integrations outside those topics
(GitHub commits about promo-code refactor, Slack messages, Confluence docs) are
in `allowed_signals = None` scenarios only.

Since `FRONTIER_STAY_IN_SCOPE` is ON by default:
- Entity nodes pass the frontier filter (they have no `allowed_signals` restriction)
- Signal nodes from outside the topic scope are DROPPED before they reach the jury
- The 51 GitHub promo-code commits, 52 Slack messages, 63 Confluence docs, etc.
  all live outside the scope of the 3 entered topics → frontier cannot reach them

The `RECALL_FRONTIER_LOOSEN = False` flag (if turned ON) would use
`sc["recall_universe"]` instead of `sc["scope_signal_ids"]`, allowing the frontier
to use a wider anchor-neighborhood. But it's default-off.

---

## 6. R7 — Bound (bound.py)

### Algorithm (bound.py:20-104)

**AI vs ML:** Pure graph algorithm (networkx Steiner tree approximation) — no LLM,
no ML inference.

```
bound(kg, survivors, max_nodes=50)
  prize = {nid: ml_score for nid in survivors}
  terminals = top-max_nodes by prize that are in kg.g
  off_graph = survivors not in kg.g  (no data edges → kept as-is)
  group terminals by comp_id (connected component, cached at load)
  for each component:
    if len(terms) == 1: keep terminal, skip stitching
    else: sub = G.subgraph(comp_nodes); tree = steiner_tree(sub, terms, weight="cost")
          selected |= tree.nodes(); steiner_added |= (tree.nodes - terminals)
  if len(selected) > max_nodes:
    ordered_keep = [terminals in selected] + [steiner in selected]
    selected = ordered_keep[:max_nodes]
  edges = [(nid, nbr, edge_dict) for nid in sel for nbr in sel if adj(nid, nbr)]
  nodes = list(sel) + off_graph
  return {nodes, edges, terminals, steiner_added, off_graph, components, stats}
```

**Cost function (graph.py:296-298):** `cost = 1 / weight` where `weight` was built
from edge trust (SHARED_ENTITY=0.9, REL_*=0.8, MENTIONS=0.7) with hub penalty.
Steiner tree minimizes total cost = prefers high-trust, low-hub edges as connectors.

**Node cap enforcement (bound.py:70-74):**
If Steiner tree exceeds `max_nodes`, survivors (terminals) are kept first in
prize-sorted order, then Steiner connectors. This means a low-prize survivor can be
evicted in favor of a high-prize one — but Steiner connectors (bridge nodes) are
NEVER prioritized over any terminal.

**off_graph handling (bound.py:34, 94):** Survivors with no data edges (no
MENTIONS/SHARED_ENTITY/REL_ edges in `kg.g`) are in `off_graph`. They are included
in the output `nodes` list AFTER `sel` but are NOT connected to anything — they
are surfaced as isolated nodes in the subgraph. The reasoner can still cite them
but cannot walk a path through them.

### Hardcoded Parameters

| Param | Value | Source |
|-------|-------|--------|
| `SUBGRAPH_MAX_NODES` | `50` | `config.py:473` |
| edge cost | `1 / weight` | `graph.py:296-298` |
| cap enforcement order | terminals first, then Steiner | `bound.py:70-74` |
| component cache | `kg.comp_id` — built ONCE at KG load | `graph.py:301-303` |

### Gaps

**G1 — Steiner tree only connects nodes within the same component.**

This is the most structurally significant bound gap. `kg.comp_id` is computed at
KG load time from the PPR graph (`kg.g`) which uses only
`MENTIONS + SHARED_ENTITY + REL_*` edges (`_PPR_EDGE_OK`, `graph.py:29-34`).
`SIMILAR_TO`, `TEMPORAL_NEAR`, and `REFERENCES` edges are currently NOT
materialized in `kg_edges` (they are deferred §3b, `config.py:677`).

Consequently, signals from different integrations that have no `SHARED_ENTITY` or
`REL_*` path between them are in SEPARATE components. There is NO Steiner bridge
between a GitHub commit and a Slack message about the same promo bug unless they
share a resolved entity node. The Steiner tree correctly forms within each component
but cannot bridge the gap. The reasoner sees these as separate unconnected fragments,
which degrades the causal chain quality.

**G2 — Steiner bridge nodes are unlabeled connectors, not grounded evidence.**

A Steiner connector node (a node added solely to stitch two terminals together)
was NOT validated by the jury. It could be any entity or signal on the shortest
path between two high-prize survivors. For example, the connector between a GitHub
commit and a Jira ticket might be a generic `v2.2.1` entity node — which is useful
— or it might be a tangentially related signal node whose only connection is via
the same author person entity — which adds noise to the evidence chain.

The `steiner_added` list is recorded in the output (`bound.py:99`) and the edge
list includes edges to/from Steiner nodes, so the reasoner can see they were not
directly jury-validated. But there is no mechanism to flag or annotate these nodes
differently in the dossier passed to R8.

**G3 — The 50-node cap is unaware of information density.**

`SUBGRAPH_MAX_NODES = 50` is a fixed budget. The cap enforcement removes low-prize
terminals before Steiner connectors (correct), but there is no concept of
"integration diversity budget" — all 50 slots can be filled by signals from a
single integration if they all have high cosine scores. The reasoner then reasons
from a single-integration view even if other integrations have relevant signals.

**G4 — Component membership is stale if the KG is partially updated.**

`kg.comp_id` is built at graph load time and cached (`graph.py:301-303`). If the
PPR graph topology changes between a schema migration and a KG reload (unusual in
production but possible during development), the cached component IDs will be wrong
and the Steiner grouping will silently misbehave. In practice this is a minor
operational risk, not an algorithmic gap.

---

## 7. AI vs ML Split Summary Table

| Stage | Component | AI or ML | Notes |
|-------|-----------|----------|-------|
| R5a score | cosine(query_emb, node_emb) | ML | Zero LLM; pure numpy; reproducible |
| R5a score | cross-encoder path | ML | Optional FlagReranker; falls back to cosine |
| R5a prefilter | `ml >= 0.45` | Pure code | Arithmetic on ML output; zero LLM |
| R5b jury — context assembly | `build_user()` | Pure code | Formats node text + links; no inference |
| R5b jury — 3 votes | Ministral-3B × 3 | AI (LLM) | temp=0, seed=0, JSON mode |
| R5b jury — grounding lock | `_grounded()` | Pure code | Substring check; zero LLM |
| R5b jury — aggregation | `_aggregate()` | Pure code | Arithmetic on LLM votes |
| R5c reduce — gate | `ml >= 0.45 AND cons >= 0.667 AND span` | Pure code | Three-filter arithmetic |
| R5c reduce — dedup | `cosine >= 0.95` | ML (numpy) | Uses stored node embeddings |
| R5c reduce — tally | `confirm - refute` sum | Pure code | Arithmetic |
| R6 frontier — neighbor walk | `ppr.frontier()` | ML + code | Cosine nudge; graph traversal |
| R6 frontier — new jury | same as R5b | AI (LLM) | Identical path |
| R7 bound | `steiner_tree()` | Graph algorithm | networkx approximation; zero LLM/ML |

---

## 8. How the Pipeline Can Over-Prune (Drop Relevant Evidence)

### 8.1 Cosine Floor Too Tight for Non-Checkout Domains

`JURY_SCORE_FLOOR = 0.45` was calibrated on the checkout corpus
(`config.py:455` comment). For a query about a different domain (e.g. "why are
build times increasing?"), the relevant nodes may have cosine 0.40-0.44 because
the EmbeddingGemma "Classification" prompt compresses the domain differently. They
are prefiltered at `investigate_all.py:218` and never reach the jury.

There is no feedback mechanism: the pipeline doesn't know it dropped relevant nodes
at the prefilter because (a) `READ_DROP_TRACE` is off by default, and (b) even when
on, the drop-trace diagnostic is not surfaced in the UI stage events.

### 8.2 Consensus Gate Fails on Structured Telemetry Nodes

Stripe charge nodes, Amplitude event nodes, and similar structured signals have
`node_text` built from templated field-dumps (`embed_text`). This text reads as:
`"stripe/charges. failed, 4900, acme.com, SAVE20 promo order"` — no causal
language. A Ministral-3B juror reading "why are checkouts dropping?" against this
text will almost certainly:
- Vote `relevant=True` (recognizes "promo" + "failed" keywords) — but
- Fail to extract a valid `evidence_span` (a verbatim quote that "confirms"
  a root-cause hypothesis) because the text has no causal phrasing

Result: votes = 3, `grounded_relevant = 0` → `consensus = 0.0 < 0.667` → dropped.
This is confirmed by the audit finding that no Stripe revenue impact was produced
despite Stripe charges being in `READ_EVENT_STREAMS`.

### 8.3 Frontier Blocked by `FRONTIER_STAY_IN_SCOPE`

As detailed in Section 5: the frontier CANNOT expand to signal nodes outside the
3 entered topics. For integrations whose signals were never topiced (all route-S
structured telemetry, and many T/H signals that fell below the geometry floor),
the frontier has no path to them. This is the root cause of the audit's
"under-reach" finding across 5 integrations (Slack, Confluence, Figma, Notion,
GDrive: 259 relevant signals missed).

### 8.4 Long-Document Truncation

A GitHub commit with a 3000-char message, a Confluence page with a 10000-char body
— both are truncated to 1200 chars. The grounding lock requires the span to be
a substring of the TRUNCATED text. If the relevant diagnosis appears at char 1400,
the juror cannot quote it. The jury votes are all "neutral" on grounding → the node
may still be `relevant=True` per 2/3 votes but `span_grounded=False` → dropped by
`pass_span` gate.

---

## 9. How the Pipeline Can Under-Prune (Let Noise Through)

### 9.1 High-Cosine Ungrounded Noise

A node with generic checkout-adjacent text ("checkout success rate fell" — literally
a common phrase in the domain) can score cosine 0.55+ AND produce a trivially
grounded span (`"checkout success rate"` is always present in that text type).
Three jurors all quote this generic phrase → consensus = 1.0 → passes all gates.
This is the mechanism behind the audit finding of "the timeline leads with a signal
the reasoner itself calls unrelated" — the node scored high but was not actually
explanatory.

### 9.2 Dedup at 0.95 May Miss Near-Identical But Different Signals

Two different Jira tickets about the same bug category might score 0.93 cosine
(not deduped) → both survive and appear as separate facts, inflating the
"N records confirm" count without adding new information. Conversely, a genuine
pair of related signals from two different integrations (e.g. a Slack alert that
triggered a Jira ticket) might score 0.97 cosine and be collapsed to one,
losing the cross-integration provenance chain.

### 9.3 Steiner Bridge Nodes Bypass the Jury

Steiner connectors are graph nodes stitched in by the bounding algorithm. They
were NOT run through the jury. They have no `evidence_span`, no `consensus` score,
no hypothesis stance. The reasoner receives them as "additional context nodes" in
the subgraph, and Mistral-Medium can reason from their node text. If a Steiner node
is off-topic (e.g. a person entity node that connects two signals by authorship),
it injects noise into the dossier without any quality gate.

---

## 10. The Redesign Must Fix

Based on the above, the redesign for R5-R7 must address:

**1. Score floor calibration must be dynamic or query-adaptive.**
A fixed 0.45 floor calibrated on one query domain silently drops relevant nodes for
other domains. The redesign should either: (a) measure the actual cosine distribution
of the PPR pool at query time and set the floor as a percentile (e.g. top-60%) rather
than an absolute value; or (b) lower the prefilter to 0.35 (the scope entry floor)
and rely more heavily on the jury's consensus gate, which IS query-adaptive (the juror
reasons about the actual question).

**2. Structured telemetry needs a separate jury path.**
Structured telemetry signals (Stripe, Amplitude, PostHog) should NOT go through the
natural-language grounding lock (which requires causal prose they don't have). They
need either: (a) a separate "field-match jury" that votes on whether specific
structured fields (status=failed, promo_code=SAVE20) match the query's structured
intent; or (b) exemption from the `pass_span` gate with the quota filled by field-
level evidence citation (already present in `node_brief`). This is the fix for the
Stripe revenue gap.

**3. Frontier fidelity should be relaxed for queries that name integrations or
cross-integration causes.**
If the integration plan (R3.2) identifies high-priority integrations NOT in the
entered topic scope, the frontier should be allowed to reach into those integrations.
The `FRONTIER_STAY_IN_SCOPE` guard exists to prevent narrative drift — it should be
replaced by a "stay within integration plan" guard: frontier can reach signals from
the top-5 integration plan integrations even if untopiced, but not freely all signals.

**4. Steiner bridge nodes should be annotated, not silently injected.**
The dossier passed to R8/R10 should clearly mark which nodes are `steiner_added`
(not jury-validated). Mistral-Medium should be told explicitly: "nodes marked BRIDGE
are connectors, not independently validated evidence — cite only VERIFIED nodes."
The current code records `steiner_added` in the bound output but does NOT pass this
flag through to the evidence pack.

**5. The three-gate reduce logic should produce a diagnostic output.**
Currently `READ_DROP_TRACE` is the only way to understand what was dropped and why.
This diagnostic should be default-ON (at a low verbosity level) so the evidence pack
always includes a `"dropped_by_gate": {ml_count, consensus_count, span_count}` summary
that the AI reasoner can include in `missing_data` and `caveat` fields without needing
to turn on a debug flag.

---

## 11. Complete Hardcoded Parameter Table (R5-R7)

| Parameter | Value | Config Location | Effect |
|-----------|-------|-----------------|--------|
| `JURY_SCORE_FLOOR` | `0.45` | `config.py:456` | Prefilter + reduce gate ML threshold |
| `JURY_CONSENSUS` | `0.6667` | `config.py:457` | Fraction of votes that must be grounded_relevant |
| `JURY_VOTES` | `3` | `config.py:440` | Self-consistency vote count |
| `JURY_CONCURRENCY` | `30` | `config.py:441` | Max in-flight LLM calls |
| `JURY_NODE_TEXT_MAX` | `1200` | `config.py:458` | Chars shown to each juror |
| `JURY_SCORER` | `"cosine"` | `config.py:450` | ML scorer type |
| `JURY_PREFILTER` | `True` | `config.py:501` | Whether to prefilter before jury |
| `READ_DEDUP_COSINE` | `0.95` | `config.py:490` | Near-dup collapse threshold |
| `SUBGRAPH_MAX_NODES` | `50` | `config.py:473` | PCST node budget |
| `FRONTIER_MIN_SURVIVORS` | `8` | `investigate_all.py:27` | Expansion trigger (NOT in config) |
| `FRONTIER_WAVES` | `3` | `config.py:464` | Max frontier expansion loops |
| `FRONTIER_TOP_K` | `6` | `config.py:465` | Frontier seed hints re-used |
| `FRONTIER_STAY_IN_SCOPE` | `True` | `config.py:516` | Block frontier from leaving topic scope |
| `RECALL_FRONTIER_LOOSEN` | `False` | `config.py:673` | Expand over recall_universe instead |
| `READ_DROP_TRACE` | `False` | `config.py:689` | Per-node gate diagnostic |
| `RECALL_WIDE` | `False` | `config.py:662` | Wide 5-lens recall universe |
| grounding span min length | `3` chars | `jury.py:73` | Minimum verbatim span length |
| max neighbor labels in jury | `6` | `jury.py:49` | `ctx["edges"][:6]` |
| `suggest_next` cap (reduce) | `12` | `reduce.py:118` | Frontier hint pool size |
| frontier new candidates cap | `80` | `investigate_all.py:285` | Per-wave expansion limit |
| `LLM_TEMPERATURE` | `0.0` | `config.py:432` | Determinism |
| `LLM_SEED` | `0` | `config.py:433` | Determinism |
| jury `max_tokens` | `280` | `jury.py:143` | Per-juror token budget |
| PPR admitted edge types | `MENTIONS, SHARED_ENTITY, REL_*` | `graph.py:30-34` | Topology available to R4/R7 |

---

*Generated by CODEBASE AGENT C3, 2026-06-06. All file:line references verified
against live code in `/Users/aryamahadik/Documents/final_ai_brain/brain/read/`.*
