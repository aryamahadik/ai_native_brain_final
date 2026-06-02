# Atmos — The Company-Brain Knowledge Graph & AI Investigator

> A PM-facing AI that answers **"why is X happening?"** across 18 SaaS tools by building a
> knowledge graph from all your data, then *investigating* it like a human analyst — forming
> theories, ruling out alternatives, and proving every claim — instead of reading everything
> or guessing with an LLM.
>
> **Two halves:** a **WRITE PATH** (built & running) that turns raw data into a grounded
> knowledge graph + topic layer, and a **READ PATH** (built, verified, hardened) that reasons over it to
> produce cited, root-cause answers.

---

## Table of Contents

1. [The Problem & The Big Idea](#1-the-problem--the-big-idea)
2. [System Overview (one diagram)](#2-system-overview)
3. [Core Principles (the rules everything obeys)](#3-core-principles)
4. [The Knowledge Graph Schema](#4-the-knowledge-graph-schema)
5. [WRITE PATH — raw data → KG → topics (BUILT)](#5-write-path)
6. [READ PATH — query → root-cause answer (DESIGNED)](#6-read-path-the-investigator)
7. [The Node-Jury Algorithm (the novel core)](#7-the-node-jury-algorithm)
8. [The Anti-Hallucination Firewall](#8-the-anti-hallucination-firewall)
9. [Why This Is Novel (the research-backed case)](#9-why-this-is-novel)
10. [Build Plan — files, stages, order](#10-build-plan)
11. [Evaluation — how we prove it works](#11-evaluation)
12. [Failure Modes & Mitigations](#12-failure-modes)
13. [The Model Stack](#13-the-model-stack)
14. [Research Foundation (cited, verified)](#14-research-foundation)
15. [Worked Example, end-to-end](#15-worked-example)
16. [Glossary](#16-glossary)

---

## 1. The Problem & The Big Idea

A product manager's reality lives across **18 disconnected tools**: Jira, Linear, GitHub,
GitLab, Zendesk, Intercom, Slack, Teams, Notion, Confluence, Figma, Google Drive, Stripe,
Amplitude, Mixpanel, PostHog, Datadog, Sentry. When checkout breaks, the *cause* is a GitHub
commit, the *symptom* is a Sentry error, the *impact* is failed Stripe charges, and the
*complaints* are Zendesk tickets — four tools, no link between them.

**The naive fix fails twice:**
- *Read everything with an LLM* → 100k+ records blow past any context window, cost a fortune, and the model hallucinates connective tissue.
- *Vector-search RAG* → retrieves similar-looking chunks but can't trace a multi-hop causal chain across tools.

**The big idea — a two-layer knowledge graph + an investigator:**

1. **Build a graph** where every record is a node, resolved real-world things (a version
   `v2.2.1v`, a `promo-code`, a customer) are shared entity nodes that **glue tools together**,
   and every connection is a grounded, provenance-carrying edge.
2. **Add a topic layer** on top — ML-discovered clusters that let the AI *enter* through a few
   topics instead of seeing 100k nodes.
3. **Investigate, don't retrieve.** A read path that decomposes the question, lets cheap ML
   find the relevant slice, a swarm of cheap LLMs ground-filter it, and one strong LLM reasons
   over the survivors — returning a **root-cause hypothesis with its evidence chain and its
   counter-evidence**, never an asserted fact.

**The unbreakable rule: NO HALLUCINATION.** Every node, edge, and fact carries a receipt
(source record + exact text span + which check passed). Causality is **never stored** — it's
*derived at query time* as an evidence-backed hypothesis with confidence and counter-evidence.

---

## 2. System Overview

```
                          18 SAAS INTEGRATIONS
   Jira·Linear·GitHub·GitLab·Zendesk·Intercom·Slack·Teams·Notion·Confluence
   ·Figma·GDrive·Stripe·Amplitude·Mixpanel·PostHog·Datadog·Sentry
                                  │
                                  ▼  raw API payloads (3,555 records)
   ╔══════════════════ WRITE PATH (BUILT) ════════════════════════════╗
   ║  §0 drift watchdog → §1 dedup cascade → §2 embed → routing →       ║
   ║  §2.S/§2.T/§2.H lane extraction → §2.V NLI verify → §2.ER resolve → ║
   ║  §3 KG write → §4 topic discovery + naming                         ║
   ╚═══════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
   ┌─────────────────── THE KNOWLEDGE GRAPH (atmos_kg) ────────────────┐
   │  Layer 1: Signal nodes + resolved Entity nodes                     │
   │           + grounded edges (MENTIONS, SHARED_ENTITY, REL_*,        │
   │             REFERENCES, TEMPORAL_NEAR, SIMILAR_TO)                  │
   │  Layer 2: Topic + Umbrella nodes (ML-discovered, ML-named)         │
   │           + HAS_TOPIC / SUBTOPIC_OF / ENTITY_TOPIC edges           │
   │  ~2,900 nodes · ~13,500 edges · ~75 topics · every edge has        │
   │  provenance                                                        │
   └───────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
   ╔══════════════════ READ PATH (BUILT & VERIFIED) ══════════════════╗
   ║  "why are checkouts dropping?"                                     ║
   ║   R0 route → R1 decompose → R2 scope → R3 anchor →                 ║
   ║   R4 PageRank (recall) → R5 ★Node-Jury★ → R6 frontier → R7 bound → ║
   ║   R8 hypothesize → R9 PM⚔Eng debate → R10 synthesize → R11 NLI gate║
   ╚═══════════════════════════════════════════════════════════════════╝
                                  │
                                  ▼
        ROOT-CAUSE ANSWER = hypothesis + evidence chain + counter-evidence
                            + confidence + "what data is missing"
                            (every claim cited; causality derived, never stored)
```

**Two databases on one ArcadeDB server** (`http://localhost:2480`):
- `atmos` — the live chat DB (never touched by the KG build).
- `atmos_kg` — where the whole KG is built. The brain reads `BRAIN_DB=atmos_kg`.

---

## 3. Core Principles

These are the non-negotiable rules. Every design choice traces back to one of them.

| # | Principle | Why |
|---|---|---|
| **P1** | **No hallucination — receipts on everything.** Every node/edge/fact carries source id + exact text span + which check passed. | The product is *trust*. An unverifiable answer is worse than none. |
| **P2** | **Causality is never stored — only derived.** The KG holds grounded pieces (two records share `v2.2.1v`; an error spike is `TEMPORAL_NEAR` a deploy). "X caused Y" is a *query-time hypothesis* with evidence + counter-evidence. | Correlation ≠ causation. Storing causal claims bakes in errors permanently. |
| **P3** | **Cheap encoders on the bulk; LLM only on the hard ~5%.** GLiNER2/NLI/EmbeddingGemma (CPU/MPS, ~free) process every record; LLMs run only on ambiguous cases. | At 100k+ scale, an LLM-per-record is bankruptcy. This is *the* cost principle. |
| **P4** | **Schema-guided extraction.** Fixed entity types + fixed predicate vocabulary. The model can only emit *sanctioned* relations. | The single biggest lever against hallucination — the model can't invent a relation type. |
| **P5** | **Two layers, pointing at each other.** Topics *scope* (so traversal is bounded); direct edges make traversal *rich* (so it's not too coarse). Neither alone works. | Topics-only can't trace commit→bug→ticket; edges-only explodes at scale. |
| **P6** | **Breadth is free and global; depth is expensive and focused.** Cheap ML ranks thousands of nodes in one pass; the strong LLM reasons over the ~30-50 that survive. | The read-path version of P3 — and what makes it both accurate *and* affordable. |
| **P7** | **Route per query.** A simple lookup ("show Sentry errors") skips the graph entirely; only a "why" question gets the full investigation. | Research-proven: the graph *hurts* simple lookups by 11-24 accuracy points (injects redundant context). |

---

## 4. The Knowledge Graph Schema

### Node types
- **Signal** — one clean record post-dedup (a Jira issue, a Slack message, a Stripe charge).
  Carries `normalized_text`, `embed_text`, `embedding` (768-d), `route ∈ {S,H,T}`, provenance.
- **Entity** — a **resolved** real-world thing (`Acme Corp`, `checkout-service`, `promo-code`,
  `v2.2.1v`, a person, a customer). Entity Resolution collapses `stripe:"Acme Corp"` +
  `zendesk:"acme.com"` → **one** node. **Entities are the cross-integration glue.**
- **Topic** — ML-discovered cluster (`Checkout Promovalidationerror Thrown`).
- **Umbrella** — a parent grouping of related topics (`Checkout Promo Validation Errors`).

### Edge types — every edge carries `type · evidence · confidence · provenance`
| Edge | Meaning | Grounded by |
|---|---|---|
| `Signal —MENTIONS→ Entity` | extraction found this entity in the record | the extracted span |
| `Signal —REFERENCES→ Signal` | text literally says "see PR #42 / commit abc / AT-355" | the literal text (highest trust) |
| `Signal —SHARED_ENTITY→ Signal` | both records resolve to the same entity | the ER match (high trust) |
| `Signal —SIMILAR_TO→ Signal` | embedding cosine ≥ θ | measured (weak — ranks, doesn't assert) |
| `Signal —TEMPORAL_NEAR→ Signal` | events within a time window | measured timestamps (weak) |
| `Entity —REL_<predicate>→ Entity` | extracted triple (`promo-code —part_of→ checkout`) | the fixed predicate vocabulary |
| `Signal —HAS_TOPIC→ Topic` | record belongs to topic (method: cluster/entity/geometry) | clustering / shared entity / cosine |
| `Topic —SUBTOPIC_OF→ Umbrella` | topic hierarchy | centroid agglomeration |
| `Entity —ENTITY_TOPIC→ Topic` | entity's dominant topic | grounded vote |

**Edge-trust ladder (descending):** `REFERENCES (1.0) > SHARED_ENTITY (0.9) > REL_* (0.8) >
SIMILAR_TO (0.5) > TEMPORAL_NEAR (0.4)`. Hard edges *assert*; weak edges *rank, not assert*.
This ladder weights traversal in the read path.

### Controlled vocabulary (what makes nodes/edges meaningful)
- **Entity types:** company · person · customer · product · feature · service · version · bug ·
  incident · metric · event · file · commit.
- **Predicates (ONLY these become edges — the hallucination cap):** causes · caused_by · fixes ·
  fixed_in · affects · blocks · depends_on · part_of · belongs_to · reported_by · assigned_to ·
  owns · mentions · references · impacts · occurs_at · has_status · has_version · relates_to.

---

## 5. WRITE PATH

**Status: BUILT, VERIFIED, RUNNING.** One button ("Run AI Brain") runs all 15 stages end to
end on `atmos_kg`. Each stage is idempotent (clears its own output first), provenance-stamped,
and never mutates the raw payloads.

```
reset → §0 drift → §1.1 exact → §1.2 tight → §1.3 loose → §1.4 semantic →
§2 embed → routing → §2.S → §2.T → §2.V → §2.ER → embed_nodes → §3 KG → §4 topics
```

### §0 — Drift watchdog
Infers a JSON schema per (integration, stream), diffs vs a baseline → `schema_drift` alerts;
runs data-quality assertions (missing %, invalid %) on envelope fields. Writes only alerts,
never touches data.

### §1 — Dedup cascade (3,555 raw → ~2,150 unique survivors)
A 4-stage funnel, cheapest first:
- **§1.1 Exact** — XXH3_128 hash over canonical payload + 64-byte collision guard. Byte-identical dups collapse.
- **§1.2 Tight near-dup** — MinHash-LSH at θ=0.90.
- **§1.3 Loose near-dup** — MinHash-LSH at θ=0.70.
- **§1.4 Semantic** — EmbeddingGemma cosine ≥ 0.85 (HNSW index). Catches reworded duplicates.

Duplicates are **preserved and traceable** in `integration_raw` (never deleted) — only the
survivor advances.

### §2 — Embed + route
- **Embed** — every survivor gets a 768-d EmbeddingGemma vector (one shared space → cross-tool
  comparison is free). **Key trick — structured enrichment:** a record with near-empty text (a
  Stripe charge) is templated into a readable sentence from its fields
  (`"stripe charges. failed, 4900, acme.com, SAVE20 promo order"`) and *that* is embedded.
  Fully grounded (real field values), stored as `embed_text`.
- **Route** — each record is classified `S` / `H` / `T`:
  - **S (Structured)** ~70% — DB-like fields (charges, events, metrics). → Lane S.
  - **T (Text)** — free narrative (messages, comments). → Lane T (the hard reasoning).
  - **H (Hybrid)** — structured header + text body (issues, tickets, PRs). → **split** across both.

### §2.S / §2.T — the three lanes (extraction)
- **Lane S (deterministic, model-free, zero hallucination):** each known field maps to a typed
  entity + a fixed-vocabulary relation (`status→has_status`, `amount→has_amount`,
  `customer→belongs_to`). The field name is the evidence.
- **Lane T (the heart):** GLiNER2 does **typed NER** (you *define* the entity types → far less
  open-ended than a raw LLM), then **schema-guided relation extraction** restricted to the fixed
  predicate vocabulary. The model can emit sanctioned relations only.
- **Lane H (the splitter):** header fields → Lane S, body text → Lane T, **same signal id** —
  the two halves rejoin at KG write. Nothing is lost.

### §2.V — NLI fact-check (the grounding gate)
Each text-lane triple is checked: *does the source sentence entail this triple?* (DeBERTa-NLI).
Unsupported → **rejected** (never enters the KG). Structured-lane triples are field-grounded →
auto-verified. Borderline → review queue.

### §2.ER — Entity resolution (the matchmaker, the linchpin)
Each entity mention is matched to **one canonical node** — by exact key, EmbeddingGemma cosine,
or alias rules (domain/email/name). Type-aware and conservative (a wrong merge is worse than a
miss). This is what makes `stripe:"Acme Corp"` and `zendesk:"acme.com"` the **same node** — the
cross-integration glue.

### §3 — KG write
Writes Signal nodes + grounded edges (`MENTIONS`, `REL_<predicate>`, `SHARED_ENTITY` emerges
automatically when two signals resolve to one entity) + verified facts, each with provenance.

### §4 — Topic discovery + naming (two phases)
**Phase 1 · DISCOVER** — HDBSCAN on the 768-d embeddings of text-bearing signals → leaf topics;
complete-linkage agglomeration of centroids → umbrellas.

**Phase 2 · POPULATE every other signal, grounded, descending trust:**
- **entity** — a signal joins the dominant topic of its mentioned entities (≥60% concentration,
  with a hub-guard so a spread-out entity can't force a wrong bucket).
- **geometry** — nearest topic centroid if cosine ≥ floor **AND** the record has real content.
- **structured self-clustering** — leftover events/charges (Amplitude, Stripe…) cluster among
  themselves into behavioral topics ("Mixpanel · Add to Cart Events", "Stripe · Succeeded
  Charges"). HDBSCAN density is the noise filter — one-offs stay untopiced.

**Naming — pure ML, no LLM (KeyBERT-style):** candidate phrases from real member text are
embedded with EmbeddingGemma and ranked by cosine to the topic centroid → the phrase whose
*meaning* best matches the cluster. A **polarity guard** (problem-word lexicon) ensures a
failure cluster is never named a "success" (this fixed a real bug: a checkout-incident cluster
was being called "Checkout Success" because those words appeared, even though the text said the
rate *fell*). Structured topics are named from their dominant `event_type`/`status` field.
Fully grounded, instant, no context limit, no hallucination.

**Real result:** ~75 topics / ~5 umbrellas, ~96% signal coverage, every membership edge carries
its method + score, 0 contentless-stub attachments, live `atmos` untouched.

### Live observability (the walkthrough)
The frontend shows, for **one random record per run**, its real journey through every stage —
input → output → "feeds the next stage ↓" — including the **per-lane mechanics** (how H splits
into header/body, how S maps fields, how T does NER→RE). Reconstructed read-only from the DB.

---

## 6. READ PATH — The Investigator

**Status: BUILT, VERIFIED & HARDENED (2026-06-02).** Implemented in `brain/read/` (16 modules),
exposed at `POST /api/investigate` (SSE), and wired into the AI-chat section (live timeline +
cited case file). Verified end-to-end on the real KG and reviewed by 6 parallel agents
(optimization · bugs · performance · correctness · edge-cases across 18 integrations ·
LLM-consistency) — correctness PASS on all anti-hallucination locks; determinism confirmed.
Real notes: the deterministic scorer is EmbeddingGemma cosine (the cached cross-encoder gave ~0
separation), the jury floor is calibrated to 0.45, and event timestamps are derived at query
time from `structured_fields`. Hardened so there is **no path to a confident-wrong answer**:
a no-data exit, frontier fidelity (can't drift off the entered topics), integration-name
anchoring, an NLI-checked root cause (causal claims cap at "medium", never "high"), and an
off-domain/nonsense chat refusal. This is where the brain becomes *intelligent* — not a search
box, but an analyst.

### The core algorithm: **Recall → Jury → Reason (RJR)**

> PageRank proposes by *structure*; a swarm of cheap grounded LLMs filters by *meaning* and
> extracts the evidence; deterministic code funnels thousands of nodes down to ~12 verified
> facts; one strong LLM reasons over the survivors — theorizing, ruling out alternatives, and
> proving every claim before it speaks.

### The 11 stages, in 4 phases

```
USER QUERY  "why are checkouts dropping?"
│
══ PHASE A · SCOUT  (cheap; decide what we're doing) ═══════════════════
├─ R0 ROUTER       Mistral-Small: lookup vs investigation?  [P7]
│                  lookup → plain retrieval, exit.  why → continue.
├─ R1 DECOMPOSE    Mistral-Small → 3-5 sub-questions          ← BIGGEST LEVER
│                  (what changed? · error signature? · impact? · timeline?)
├─ R2 TOPIC SCOPE  EmbeddingGemma: query vs topic centroids → top 2-3 topics
├─ R3 ANCHOR       resolve query entities → seed nodes inside scope
│
══ PHASE B · MAP  (cheap ML; NO reasoning LLM) ════════════════════════
├─ R4 RECALL       Personalized PageRank per sub-question, parallel,
│   (PPR)          edge-trust weighted + hub-penalty → ~200 candidate nodes
│
├─ R5 ★NODE JURY★  hybrid, 1 per node, parallel — ML scores, LLM judges:
│                  • ML scorer (cross-encoder / cosine): reproducible relevance ← the GATE
│                  • Ministral-3B ×3 votes (temp=0, categorical): stance + evidence_span
│                    + suggest_next   (~37/sec across 3 keys)
│     ↓ deterministic CODE reduce (no LLM): ML-threshold + LLM-vote-tally + dedup
│     → ~40 grounded survivors
│
├─ R6 FRONTIER     aggregate suggest_next votes → re-seed PPR (consensus, not greedy)
│                  loop R4→R6 ≤ 3 waves, or until jury says "evidence sufficient"
│
├─ R7 BOUND        PCST → connected ~30-50 node subgraph + provenance
│
══ PHASE C · INVESTIGATE  (strong LLM; abductive) ═════════════════════
├─ R8 HYPOTHESIZE  Mistral-Medium reads SUMMARIES → 2-4 competing root causes;
│                  each hypothesis gets a ledger (evidence for / against)
│
══ PHASE D · JUDGE  (trust gates) ═════════════════════════════════════
├─ R9 DEBATE       PM-lens ⚔ Engineer-lens on the EVIDENCE → score hypotheses
├─ R10 SYNTHESIZE  Mistral-Medium → cited answer (citation REQUIRED per sentence)
└─ R11 GROUND-GATE DeBERTa-NLI / MiniCheck: each sentence entailed by its cite?
                   → ANSWER = hypothesis + evidence chain + counter-evidence
                     + confidence + "missing data".  Causality DERIVED, never stored.
```

### The graph toolbox (LLM calls, ML executes — all cheap/free)
The investigator never walks node-by-node (that's the expensive, drift-prone trap). It calls
**tools**; cheap ML executes them:

| Tool | What ML does (no LLM inside) |
|---|---|
| `scope(query)` | EmbeddingGemma cosine → topic centroids |
| `rank_relevant(seeds)` | Personalized PageRank over trust-weighted edges |
| `neighbors(node, edge_type)` | indexed edge lookup |
| `find_path(A, B)` | trust-weighted shortest path |
| `timeline(topic\|nodes)` | sort by timestamp + follow TEMPORAL_NEAR ← *"why now?"* |
| `compare(A, B)` | set-intersect shared entities/edges |
| `expand_node(id)` | fetch full payload **on demand** (progressive disclosure) |
| `explore_topic(t)` | **re-seed PPR from a topic with no current path** ← the disconnected-node escape hatch |

**The disconnected-events case:** when the investigator's hunch points at nodes with no
edge-path ("show me those Stripe charges even though nothing links them yet"),
`explore_topic` / `rank_relevant` fetches them **by meaning** (embedding similarity), not by
path. If they corroborate, a `TEMPORAL_NEAR` / `SHARED_ENTITY` link is *proposed at query time*
— the graph stays honest (nothing stored), but the investigator isn't trapped by missing edges.

---

## 7. The Node-Jury Algorithm

**This is the novel core.** It directly fixes the #1 weakness research found in PageRank
retrieval: **~50% of its failures come from the graph-search step itself** — because PageRank
ranks by *structure* (who's connected), blind to *meaning* (does this node actually bear on the
question?).

### The insight
- **A per-node agent as a NAVIGATOR** (decide go-left-or-right) = **wrong.** Sequential walking
  compounds drift, gets stuck in local optima, and a 3B model is too weak to steer.
- **A per-node agent as a JUDGE** (read this node, score it, extract its evidence) =
  **excellent.** Judging is embarrassingly parallel with **zero drift** — each node is a fresh
  context, no hop-to-hop compounding. And a cheap LLM *can* judge meaning where PageRank can't.

### The critical design fix — ML produces the SCORE, the LLM produces the JUDGMENT

A naive jury asks the LLM for a `relevance: 0.0-1.0` float. **This is unreliable: an LLM is
stochastic — asked the same node twice it returns 0.83, then 0.71, then 0.40.** You cannot build
a stable `≥ 0.6` gate on a number that wobbles. An ML model, by contrast, returns the *identical*
score every time. So we **split the job along the determinism line** — each model does only what
it is reliable at:

| Sub-task | Who | Why | Reproducible? |
|---|---|---|---|
| **relevance SCORE** (the number the gate runs on) | **ML — deterministic** | cross-encoder reranker *or* EmbeddingGemma `cosine(query, node)` | ✅ same input → same score, always |
| **stance** (CONFIRM / REFUTE / NEUTRAL per hypothesis) | **LLM — categorical** | a 3B model is stable at coarse buckets, *not* at "0.71 vs 0.73" false precision | ✅ buckets reproduce; floats don't |
| **evidence_span** (the exact quote) | **LLM — extractive** | grounding; a quote is a quote regardless of run | ✅ a span is a span; vote fixes a flip |
| **suggest_next** (next-hop hint) | **LLM — categorical** | aggregated across jurors, never trusted alone | ✅ consensus absorbs noise |

So **the float you gate on is never the LLM's opinion — it's a deterministic measurement.** The
LLM only contributes *meaning* (stance + grounded quote), exactly where its stochasticity doesn't
matter. Three further guards make even the LLM parts stable:
- **`temperature = 0`** on every juror call → near-deterministic LLM output.
- **Categorical, not numeric, LLM output** → a model can't calibrate a float but is consistent on
  CONFIRM/REFUTE/NEUTRAL.
- **3-vote majority** → converts any residual jitter into a stable consensus (self-consistency).

This is the same principle as the whole system (P3/P6): **let the deterministic model emit the
measurable thing; let the stochastic model emit the judgment thing; let voting clean up the
rest.**

### Per-node step (the hybrid jury)
```
ML SCORER (deterministic, run first, ~free):
    score = cross_encoder(query, node_text)        # or cosine(query_emb, node_emb)
    → reproducible relevance in [0,1]; THIS is what the gate thresholds.

LLM JUROR (Ministral-3B, temperature=0, 3 independent votes, categorical+grounded):
  INPUT:  user question + the N hypotheses +
          THIS node's {label, type, normalized_text/fields, its edges, integration}
  OUTPUT (forced JSON — NO float):
    { stance:        {H1:"confirm|refute|neutral", H2:..., H3:...},
      evidence_span: "<EXACT quote from THIS node>",        // ← grounding lock
      suggest_next:  ["follow SHARED_ENTITY → v2.2.1v commit"] }  // a HINT, not a jump

  HARD RULE: a non-NEUTRAL stance REQUIRES a non-empty evidence_span quoted verbatim.
             No span → that stance is discarded.
             A 3B model cannot take a position it cannot quote → hallucination floor.
```

### The reduce (deterministic CODE — this is what prevents the 2000-node hallucination)
```python
survivors = [n for n in nodes
             if n.ml_score >= 0.6                              # ← ML score: reproducible gate
             and n.stance_votes_nonneutral >= ceil(2/3 * VOTES)  # ← LLM consensus (2 of 3)
             and n.evidence_span]                              # grounding required
survivors  = dedup_by_evidence(survivors)        # cheap-embed cluster overlapping spans
hyp_tally  = {H: sum(confirms) - sum(refutes) for each hypothesis}   # vote arithmetic
frontier   = top_k(aggregate(n.suggest_next for n in survivors))    # consensus, not greedy
```
**The gate is two filters, each from the model that's reliable at it:**
- **`ml_score ≥ 0.6`** — a *confidence threshold* from the **deterministic ML scorer** (same node
  → same number, every run). This is the stable backbone.
- **`≥ 2/3 stance agreement`** — a *consensus filter* over the **3 LLM jurors** (an
  agreement count, not a score), so one noisy juror can't push a junk node through.

Both must pass: *confident enough (ML) AND enough jurors agree (LLM).*

**2,000 nodes → 40 survivors → ~12 distinct grounded facts.** The 240k tokens of raw judgments
are processed by **arithmetic, not by an LLM reading prose.** Only the distilled facts reach the
final reasoner. **The swarm's job is to DELETE, not accumulate.**

### Throughput (with 3 Mistral API keys)
Ministral-3B = 12.5 RPS/key → **3 keys ≈ 37.5 RPS** (round-robin across 3 *independent* per-key
rate limiters with 429-backoff). The token limit (1.3M/min/key) is the other ceiling; at ~2k
tokens/call you're token-bound at 1 vote, comfortably under both at 3 votes.

| pool size | 3 votes each | 1 vote each |
|---|---|---|
| ~200 (topic-scoped, typical) | **~16 s** | ~5 s |
| ~600 (loose scope) | ~48 s | ~16 s |
| **2,900 (entire graph)** | **~4 min** | ~80 s |

→ **You can afford 3 votes on EVERY node** for full self-consistency. Cost is not the
constraint; the only ceiling is 3B false-positives, mitigated by (a) grounded-span requirement,
(b) 3-vote consensus, (c) 3B does breadth / Medium does depth.

### Why it's more accurate (the honest case)
1. Fixes PageRank's #1 failure — semantic relevance catches what structural connectivity misses.
2. Self-consistency — 3 independent votes beat one judgment.
3. No drift — parallel independent judgments don't compound errors like a sequential walker.
4. Consensus frontier — expand where *many* jurors point, not where *one* greedily jumps → escapes local optima.
5. Grounded by construction — every judgment quotes a real span; a weak model can't fake relevance.

---

## 8. The Anti-Hallucination Firewall

Five locks, defense in depth. The question *"won't the final AI hallucinate from seeing 2000
nodes?"* is answered by the funnel: **the final AI never sees 2000 nodes.**

```
2000 nodes
   │ each → ML scorer (deterministic float)  +  Ministral-3B ×3 (stance + grounded quote)
   ▼
240k tokens of judgments   ← NEVER goes to a reasoning LLM
   │ ★ deterministic CODE: ML-score threshold + LLM-vote-tally + dedup ★
   ▼
~40 survivors → cluster overlapping evidence
   ▼
~12 DISTINCT grounded facts (each = one quoted span + node-id)
   ▼
FINAL LLM sees: query + hypotheses + 12 facts ≈ 3-4k tokens   ← NOT 240k
```

| Lock | Where | What it stops |
|---|---|---|
| **0. ML scores, LLM judges** | R5 | the relevance gate runs on a *deterministic* ML score, not a wobbly LLM float — reproducible filtering |
| **1. Grounded jury** | R5 | a node can't take a stance without a quoted span (temp=0, categorical) |
| **2. Code-funnel** | R5-reduce | 2000 judgments reduced by arithmetic, not an LLM reading prose |
| **3. Hierarchical map-reduce** | R5/R6 | if survivors > ~15: cluster → 1 grounded paragraph each → final LLM sees ~15, never the pile |
| **4. Citation-required synthesis** | R10 | every sentence carries a node-id or it's auto-dropped |
| **5. NLI output gate** | R11 | each sentence must be entailed by its cited evidence (DeBERTa/MiniCheck) |

**Plus the design stance (P2):** causality is **derived at query time** as a hypothesis with
counter-evidence + confidence + "missing data" — never asserted, never stored. The residual risk
(over-connecting correlation into a causal story) is handled by *framing*, not by context size.

---

## 9. Why This Is Novel

Three things, combined, that no single published system does:

1. **Hybrid grounded Node-Jury reranker** — deterministic ML produces the relevance *score*
   (reproducible — solves the LLM-float-wobble problem), while a swarm of cheap LLMs each read
   one node and output a per-hypothesis *stance* + a *quoted evidence span* + a *next-hop vote*.
   Standard rerankers (cross-encoders) score relevance and extract nothing; pure-LLM jurors give
   unstable scores. Ours splits the job along the determinism line — ML scores, LLM judges,
   voting cleans up — so it reranks AND extracts AND votes, parallel, zero-drift, grounded, and
   reproducible.
2. **Consensus frontier expansion** — collective navigation (aggregate the jury's next-hop votes
   and re-seed PageRank) instead of one greedy agent walking. Escapes local optima.
3. **The funnel as anti-hallucination** — code collapses thousands of nodes into ~12 pre-verified
   facts; the strong LLM only *arranges* already-verified evidence.

Every individual component is research-proven (see §14). **The assembly is the innovation** —
no paper evaluates this exact stack on a multi-source incident KG.

**The differentiators that make it a product, not a demo:**
- **It shows its work** — the answer is a replayable case file (root cause + evidence chain you
  can click back onto the graph + ruled-out hypotheses + confidence). *Auditability is the
  product.*
- **It says "I don't know"** — a grounded KG can prove a negative ("no Stripe data links these
  charges to the deploy — confidence medium, here's the gap"). LLM-over-docs can't do this
  honestly.
- **It's proactive** — Hawkes-process burst detection auto-launches an investigation when the
  graph shows an anomaly ("checkout dropped 31% an hour ago — here's the likely cause,
  unprompted"). The demo that gets funded.
- **It compounds** — every investigation is logged; recurring incident types build playbooks
  ("last time checkout dropped it was a promo regression — check that first"). A data moat.

---

## 10. Build Plan

New package `brain/read/`, endpoints in `server.py`, a frontend Investigator panel. Mirrors the
write-path conventions (idempotent, provenance, ArcadeDB over HTTP, ML models in system python3).

### Config additions (`brain/config.py`)
```python
READ_ROUTER_MODEL  = "mistral-small-2506"      # route + decompose
JURY_MODEL         = "ministral-3b-2512"       # the node swarm (stance + evidence_span only)
JURY_SCORER        = "cross-encoder"            # deterministic relevance score (or "cosine")
SYNTH_MODEL        = "mistral-medium-2505"     # hypotheses + synthesis
JURY_KEYS          = [MISTRAL_API_KEY_1, _2, _3]   # 3 INDEPENDENT rate-limit buckets
JURY_PER_KEY_RPS   = 12                         # stay under 12.5 with headroom
JURY_VOTES         = 3                          # self-consistency on the FULL pool
JURY_TEMPERATURE   = 0.0                        # near-deterministic LLM output
JURY_SCORE_FLOOR   = 0.6                        # ML-score gate (reproducible)
PPR_TOP_N          = 200                        # candidate pool per sub-question
SURVIVOR_RELEVANCE = 0.6
SUBGRAPH_MAX_NODES = 50                         # PCST target
FRONTIER_WAVES     = 3                          # max expansion loops
EDGE_TRUST = {"REFERENCES":1.0, "SHARED_ENTITY":0.9, "REL_":0.8,
              "SIMILAR_TO":0.5, "TEMPORAL_NEAR":0.4}
```

### Files & stages (READ → DO → WRITE)
| file | stage | READ → DO → WRITE |
|---|---|---|
| `brain/read/router.py` | R0 | query → Mistral-Small classify → `{route, reason}` |
| `brain/read/decompose.py` | R1 | query → Mistral-Small → `sub_questions[]` |
| `brain/read/scope.py` | R2–R3 | query embed → cosine vs `kg_nodes[topic].embedding` → top topics + anchors |
| `brain/read/ppr.py` | R4, R6 | anchors + trust-weighted `kg_edges` → Personalized PageRank → ranked node-ids (hub-penalty by degree) |
| `brain/read/score.py` | R5-score | candidates → **deterministic ML** (cross-encoder / EmbeddingGemma cosine) → reproducible relevance score per node (the gate's number) |
| `brain/read/jury.py` | R5-judge | candidates + hypotheses → **parallel Ministral-3B** (asyncio, 3 keys, 3 votes, temp=0, categorical) → stance + evidence_span + suggest_next |
| `brain/read/reduce.py` | R5-reduce, R6 | ML scores + LLM judgments → **deterministic** ML-threshold + LLM-vote-tally + dedup → survivors + hyp_tally + frontier |
| `brain/read/bound.py` | R7 | survivors + edges → PCST connected subgraph |
| `brain/read/investigate.py` | R8 | subgraph summaries → Mistral-Medium → hypotheses + ledgers; uses `tools.py` |
| `brain/read/debate.py` | R9 | evidence → PM-agent ⚔ Eng-agent (2 Mistral-Medium calls) → scored |
| `brain/read/synthesize.py` | R10–R11 | winner + chain → cited answer → NLI-gate (reuse `verifier.py`) → final |
| `brain/read/tools.py` | — | the ML-executed graph toolbox |
| `brain/read/investigate_all.py` | orchestrator | wires R0→R11, streams progress like `run_all.py` |

### Endpoints (`server.py`)
- `POST /api/investigate` — SSE streaming the 11 stages live (like the brain-trace walkthrough).
- `GET  /api/investigate/{id}` — replay a saved investigation.

### Frontend
An Investigator panel: query box → live stage stream → answer as an **interactive case file**
(root cause + clickable evidence chain on the graph + ruled-out hypotheses + confidence +
missing-data).

### Build order — ship value early, layer the rest
- **Phase 1 — "It works" (fundable demo):** R0 + R1 + R2 + R4 + R7 + R10 + R11. A topic-scoped
  investigator answering "why" with citations. *No jury yet* — proves the spine.
- **Phase 2 — "It's accurate" (the novel core):** add R5 Node-Jury + reduce + R6 consensus
  frontier. Measure the lift over Phase 1.
- **Phase 3 — "It's trustworthy" (human-like):** add R8 hypotheses + R9 debate + counter-evidence
  + "missing data" abstention. The differentiator.
- **Phase 4 — "It's proactive":** `hawkes_priors` burst detection auto-launches investigations.

---

## 11. Evaluation

**The eval is the moat AND the hard part. Build it alongside, not after.** You can't tune what
you can't measure.

**Golden incident set** — ~20-30 past incidents with known root causes (you have the data; the
v2.2.1v promo break is one). Grade each investigation on:
- **Root-cause correct?** — did it name the real cause.
- **Evidence faithful?** — does every cited span exist and support the claim (auto-checkable via NLI).
- **Alternatives ruled out correctly?** — did it kill the right hypotheses.
- **Calibrated?** — when it says "high confidence," is it right; when "missing data," is it honestly so.

This is also the **regression guard** — every architecture change re-runs the golden set.
*Research warning:* even academic benchmarks have ~50% label noise, so your own curated incident
set is what actually proves it works.

---

## 12. Failure Modes & Mitigations

| Risk | Mitigation (built-in) |
|---|---|
| **Correlation ≠ causation** | answer is a *hypothesis* + counter-evidence + confidence; never stored (P2) |
| **Hub nodes** (`v2.2.1v` becomes a highway) | degree-penalty in PPR weighting (same hub-guard as topic naming) |
| **PPR bad seeds = ~50% of its errors** | the Node-Jury *is* the fix — semantic relevance catches structural misses |
| **LLM gives inconsistent confidence scores** (0.83 vs 0.71 vs 0.40 for the same node) | the gate runs on a **deterministic ML score** (cross-encoder/cosine), not the LLM's float; the LLM only emits a *categorical* stance + quote (temp=0) |
| **3B false positives** | grounded-span required + 3-vote consensus + ML-score gate + 3B breadth / Medium depth |
| **Funnel drops a real node** (false negative) | consensus frontier gives dropped-but-relevant nodes a 2nd wave |
| **Lost-in-the-middle** (too much context) | code-funnel + hierarchical map-reduce → final LLM never sees >~15 items |
| **Simple query over-graphed** | R0 router sends lookups to plain retrieval (graph hurts those 11-24 pts) |
| **Disconnected nodes** (no path) | `explore_topic` re-seeds PPR by meaning, not path |

---

## 13. The Model Stack

**Everything is already cached / available — zero new infrastructure.** All ML runs in system
`python3` (torch + MPS on Apple Silicon); the chat server runs in `.venv`.

| Model | Role | Where |
|---|---|---|
| **EmbeddingGemma-308M** (768-d, MPS) | embeddings, ER blocking, topic geometry, query scope | write + read |
| **GLiNER2** | typed NER + schema-guided relation extraction | write (Lane T) |
| **DeBERTa-NLI** (+ MiniCheck/HHEM upgrade path) | grounding gate (write) + answer gate (read) | write + read |
| **HippoRAG / Personalized PageRank** | structural recall over the graph | read (R4) |
| **Cross-encoder reranker** (or EmbeddingGemma cosine) | **deterministic** node relevance score — the jury's reproducible gate | read (R5-score) |
| **HDBSCAN / Leiden / c-TF-IDF / KeyBERT** | topic discovery + naming | write (§4) |
| **Mistral-Small-2506** | routing + decomposition | read (R0/R1) |
| **Ministral-3B-2512** | the Node-Jury swarm (3 keys, ~37 RPS) | read (R5) |
| **Mistral-Medium-2505** | hypotheses + debate + synthesis | read (R8/R9/R10) |
| **ArcadeDB** | graph store (SQL MATCH/TRAVERSE; edges via `outV()`/`inV()`) | both |

**The cost principle in one line:** cheap CPU/MPS encoders + a swarm of cheap 3B LLMs do the
breadth (thousands of nodes, near-free, parallel, no drift); the strong Medium model does the
depth (a handful of hypotheses + one debate over ~40 nodes). Never an expensive LLM per record.

---

## 14. Research Foundation

Findings below survived **adversarial verification** (3 independent skeptic votes per claim;
2/3 refutes kills it). 32 primary sources fetched, 157 claims extracted, 25 verified, 6 killed.

| Finding | Evidence (verified 3-0) | Source |
|---|---|---|
| **Decomposition is the #1 lever** — bigger than graph retrieval itself | StepChain: decomposition *alone* +15.56 EM vs graph-retrieval *alone* +1.33 EM; combined → 57.67/68.53 EM/F1 (SOTA) | arXiv 2510.02827 |
| **Personalized PageRank is the proven cheap-execution layer** | HippoRAG 2: 48.6 F1 MuSiQue, 90.4 Recall@5 2Wiki; one deterministic pass; ~5× cheaper than agentic. *Caveat: ~50% of its failures come from the PPR step itself* | arXiv 2502.14802 |
| **Route per query — the graph HURTS simple lookups** | GraphRAG-Bench: vanilla RAG beats GraphRAG by 11-24 pts on fact-retrieval; flips on complex multi-hop (HippoRAG2 53.4% vs 42.9%) | arXiv 2506.05690 |
| **Best recipe = graph structure + text vectors, vector-filter topics BEFORE the LLM** | VLDB-2025 benchmark: recombination → new SOTA (VGraphRAG 59.7); CheapRAG vector-filters communities → 100× token cut (353,889→3,784) at better quality | arXiv 2503.04338 |
| **GNN reranker lets a 7B LLM match a frontier model** | GNN-RAG: WebQSP Hit 90.7% with a 7B LLM vs ToG+GPT-4 82.6%. *Known failure: empty on disconnected subgraphs → needs a fallback* | arXiv 2405.20139 |
| **Bound the subgraph explicitly with PCST** | G-Retriever: Prize-Collecting Steiner Tree, near-linear, 83-99% token reduction, connected explainable subgraph | arXiv 2402.07630 |
| **Bounded agentic iteration when you DO need it** | ToG-2: depth D=3, width W=3, stop when LLM judges evidence sufficient; ToG-FinQA 34% vs vanilla RAG 0%. *Trade-off: ~100× the tokens of PPR — reserve for hard multi-hop* | arXiv 2407.10805 |

**Killed claims (refuted 2/3+):** the original ToG-1.0 "SOTA on 6/9 datasets" (0-3), its
CoT-gain numbers (1-2), and the "GNN-RAG +8.9-15.5pt" delta (1-2) — excluded as unreliable.

**Honest scope gap:** the verified pool covered routing, decomposition, PPR, PCST, scoping, and
the simple-query penalty well. The **hypothesis-first abductive layer, multi-agent debate,
observability-RCA (RCAgent/Hawkes), and the Node-Jury itself were NOT directly benchmarked** —
they are the *innovative bets*, consistent with the cost principle, to be proven on your own
golden eval. That's precisely why they're novel.

**Benchmark caveats:** most numbers come from open-domain Wikipedia QA (HotpotQA, MuSiQue,
2WikiMultiHop, WebQSP), not enterprise root-cause — transfer is plausible but unproven; some are
author-reported on a fast-moving 2025 leaderboard. The *architectural patterns* are stable; the
exact leaderboard will move.

---

## 15. Worked Example

**Query:** *"why are checkouts dropping?"*

**R0 Router** → "why" + "dropping" → **investigation** (not a lookup). Continue.

**R1 Decompose** → (a) what changed near checkout? (b) error signature? (c) customer/$ impact?
(d) timeline?

**R2 Scope** → query embedding vs topic centroids → top scope:
`Checkout Conversion Dropped · Success Rate Fell` (0.71), `Checkout Promovalidationerror Thrown`
(0.66). *(Real topics the namer produced.)*

**R3 Anchor** → entities `promo-code`, `v2.2.1v`, `checkout-service`.

**R4 Recall (PPR, parallel, no LLM)** → per sub-question, trust-weighted + hub-penalized:
- (a) GitHub commit "refactor promo-code validation", deploy event May 20
- (b) Sentry `PromoValidationError`, Datadog `checkout.success_rate`
- (c) 46 Stripe `failed` charges, 8 Zendesk "promo rejected" tickets
- (d) TEMPORAL_NEAR chain: deploy → error spike → charge failures
→ ~200 candidate nodes.

**R5 Node-Jury (hybrid, ~16 s)** → a deterministic ML scorer (cross-encoder) gives each node a
*reproducible* relevance number, while Ministral-3B (3 keys, 3 votes, temp=0) gives each node a
*stance* (confirm/refute/neutral per hypothesis) + a *quoted span*. Code gates on
`ml_score ≥ 0.6 AND 2/3 jurors agree AND has a span` → ~40 grounded survivors → ~12 distinct
facts. Vote tally: H1 strongly confirmed, H2/H3 weak.

**R6 Frontier** → jurors' `suggest_next` votes converge on the deploy commit → 2nd PPR wave pulls
the commit's diff + the feature-flag gap. Sufficient.

**R7 Bound** → PCST → connected ~35-node subgraph + provenance.

**R8 Hypothesize (Mistral-Medium)** →
- **H1:** v2.2.1v promo-validation refactor broke checkout
- **H2:** Stripe payment-provider outage
- **H3:** unrelated promo-config change

**R8 tools test for AND against:**
- `timeline()` → errors start **12 min AFTER** the deploy, not before → **kills H3**
- `find_path(failed_charges → stripe_status)` → no Stripe incident; failures are promo-coded → **kills H2**
- `compare(commit, error)` → both carry `v2.2.1v` + `promo-code` → **confirms H1**

**R9 Debate** → PM-lens: "impact real — 31% drop, 46 failed orders, 8 tickets." Engineer-lens:
"causation or correlation? 12-min lag + shared entity + no Stripe outage = causal-likely, not
certain." Reconciled.

**R10 + R11 Synthesize + NLI-gate** →

> **Root cause (hypothesis, high confidence):** the **v2.2.1v deploy at 10:02** — the promo-code
> validation refactor (commit `a3f…`) — broke checkout. Success rate fell **92% → 61%** within
> ~12 min, threw `PromoValidationError` (Sentry), caused **46 failed Stripe charges** and **8
> Zendesk complaints**, all carrying `v2.2.1v` + `promo-code`.
>
> **Evidence chain:** `commit a3f → fixed_in → v2.2.1v → deployed 10:02 → TEMPORAL_NEAR → error
> spike 10:14 → TEMPORAL_NEAR → 46 failed charges 10:20` *(every hop cited to a source signal)*.
>
> **Ruled out:** Stripe outage (no provider incident; failures are promo-coded) · pre-existing
> config (errors postdate the deploy).
>
> **Confidence / missing data:** lag is correlational not proven-causal — recommend a v2.2.1v
> rollback test. No feature-flag log to confirm rollout %.

That last line — *what it's not sure about and what data is missing* — is the trust feature no
"chat with your data" tool ships. **Causality was derived here, at query time, with its evidence
and its doubts — never stored as fact.**

---

## 16. Glossary

- **Signal** — one clean record (post-dedup) from any integration.
- **Entity** — a resolved real-world thing shared across tools (the cross-integration glue).
- **Topic / Umbrella** — ML-discovered cluster / parent grouping; the navigation layer.
- **Route (S/H/T)** — Structured / Hybrid / Text — decides which extraction lane a record takes.
- **Provenance** — the receipt on every node/edge/fact (source id + exact span + which check passed).
- **PPR (Personalized PageRank)** — ranks all graph nodes by relevance to seed nodes, one pass.
- **Node-Jury** — the hybrid layer that grounds + filters candidate nodes in parallel: a
  *deterministic ML scorer* produces the reproducible relevance number (the gate), while a *swarm
  of cheap LLMs* (3 votes, temp=0) produces the categorical stance + the quoted evidence span.
- **Self-consistency** — running the same LLM judgment multiple times and taking the majority, to
  cancel out a stochastic model's per-run noise.
- **PCST (Prize-Collecting Steiner Tree)** — bounds the retrieved subgraph to a connected ~30-50 nodes.
- **Abductive reasoning** — inference to the best explanation: hypothesize → test → revise.
- **RJR** — Recall → Jury → Reason, the read-path core algorithm.
- **NLI gate** — Natural-Language-Inference check that an answer sentence is entailed by its cited evidence.
- **atmos / atmos_kg** — the live chat DB / the knowledge-graph DB (the build target).

---

> **One-line summary of the whole system:** Turn 18 tools of messy data into a grounded
> knowledge graph (write path), then investigate it like an analyst — cheap ML finds the
> relevant slice, a swarm of cheap LLMs grounds and filters it, one strong LLM reasons over the
> survivors — and answer "why?" with a cited root-cause hypothesis that shows its work, rules out
> alternatives, and admits what it doesn't know.
>
> *Write path: built & verified. Read path: designed (this document). No hallucination, ever —
> by construction.*
