# Atmos — Master Product & Engineering Overview

> **The company brain.** A PM‑facing AI investigator that sits over 18 SaaS tools, builds a
> provenance‑grounded knowledge graph of everything happening across them, and answers
> *"why is X happening?"* with a cited, NLI‑verified root‑cause case file — in ~45 seconds,
> without a human reading any of the underlying data.

This is the **entry point** to the full codebase documentation. It states what the product is,
how it works end‑to‑end, and — most importantly for building the website — it consolidates the
**five moats** that make Atmos hard to copy, each backed by concrete proof points pulled from the
code. Every claim here traces to a per‑file deep‑dive under [`docs/files/`](files/) and a subsystem
chapter ([`01`–`25`](README.md)).

---

## 1. What Atmos is

A product manager asks, in plain English: *"Why are checkouts dropping?"* Atmos:

1. **Routes** the question (chat vs. fast lookup vs. full investigation).
2. **Decomposes** it into diagnostic angles, **scopes** into the 2–3 most relevant topic clusters of a knowledge graph built from all 18 tools.
3. **Recalls** candidate evidence via Personalized PageRank, then runs a **Node‑Jury** (a deterministic ML score + an LLM juror swarm + a verbatim‑evidence grounding lock) to keep only provably relevant records.
4. **Hypothesizes** competing root causes from a query‑time timeline, **debates** them (PM vs. Engineer), and **synthesizes** a cited answer that is **fact‑checked by NLI** before it ships.
5. **Renders** a structured case file: a verdict with an auditable confidence badge, a cross‑tool causal chain, measured impact (failure counts, $ at risk, version cohort), ruled‑out hypotheses, an 18‑tool coverage strip, and evidence‑backed action buttons.

Every number on screen carries a **receipt** (the exact SQL filter recipe), every claim a **citation chip** (one click to the raw source payload), and every causal edge an **NLI‑verified provenance span**. Causes are never stored as facts — they are **derived at query time** as evidence‑backed hypotheses with counter‑evidence.

**Elevator line:** *"One question, 18 tools, one cited answer that doesn't hallucinate — provably."*

---

## 2. The problem

Modern product teams run on 15–20 SaaS tools (Stripe, Jira, GitHub, Zendesk, Sentry, Datadog, Mixpanel, Amplitude, Slack, Notion, Figma, PostHog, Google Drive, Linear, Intercom, HubSpot, …). When something breaks, the "why" is *spread across* those tools — a GitHub deploy, a Sentry error spike, Stripe failed charges, a Jira ticket, a Zendesk complaint — and **no single dashboard sees the whole chain.** A PM today either pings five engineers or spends hours stitching tabs together. General‑purpose "chat with your data" tools answer confidently but **hallucinate** — they have no grounding firewall, no cross‑tool entity resolution, and no determinism.

Atmos is built to be the opposite: **grounded, cross‑tool, deterministic, and auditable.**

---

## 3. The big idea — two paths, one graph

```
  18 SaaS APIs                WRITE PATH (build the brain)                 READ PATH (use the brain)
  ───────────                 ───────────────────────────                 ─────────────────────────
  Stripe  Jira                §0 drift watchdog                           R0  route  (chat/lookup/investigate)
  GitHub  Sentry              §1 dedup cascade  (3,555 → 2,182)           R1  decompose → sub‑questions
  Mixpanel Datadog    ──►      §2 embed + route (S/H/T)          ──►       R2/R3 topic‑scope + anchors + hypotheses
  Zendesk Slack               §2 lanes  (S: rules · T: GLiNER2 NER+RE)     R4  Personalized PageRank recall
  Notion  Figma               §2.V NLI fact‑check (DeBERTa)               R5  NODE‑JURY  (ML score + LLM votes + span)
  … 18 total                  §2.ER entity resolution (the matchmaker)    R6/R7 consensus frontier + PCST bound
                              §3 KG write (nodes + grounded edges)        R8  hypothesize (from a query‑time timeline)
       integration_raw  ──►   §3b weak edges (TEMPORAL/REFERENCES/SIM)    R8.5 evidence agent (ReAct, grounding‑locked)
       (immutable)            §4 topics  (HDBSCAN → umbrellas, c‑TF‑IDF)  R9  PM⚔Engineer debate
                                                                          R10 cited synthesis
                              ══►  atmos_kg  (the two‑layer graph)  ══►    R11 DeBERTa‑NLI answer gate
                                                                          R12 deterministic report compose
```

**Two layers, pointing at each other** (the GraphRAG / HippoRAG pattern):

- **Layer 1 — the data graph.** `Signal` + resolved `Entity` nodes; grounded edges (`MENTIONS`, `REL<predicate>`, `REFERENCES`, `SHARED_ENTITY`, `TEMPORAL_NEAR`, `SIMILAR_TO`). This is where *"5 Jira issues connect to a GitHub commit via `v2.2.1`"* lives.
- **Layer 2 — the topic layer.** ML‑discovered topic + umbrella hierarchy that **scopes** Layer 1 so the AI never sees 100k+ nodes; it enters through topics, then traverses the direct edges *inside that scope*.

**The whole system is split across two processes for safety:** the brain pipeline runs in **system `python3`** (with torch/EmbeddingGemma on Apple MPS) targeting the **isolated `atmos_kg`** database; the chat server runs in **`.venv`** (no torch) and never touches the knowledge‑graph DB except read‑only. The live `atmos` (chat history) and `atmos_kg` (the graph) are **architecturally separated** — a pipeline run cannot corrupt a conversation, and a server crash can't destabilize a model.

---

## 4. The five moats (the consolidated moat map)

This is the heart of the product story. Everything else is execution. There are **five moats**, and they compound — a competitor must replicate *all five together* because each depends on the others.

### Moat 1 — The Hallucination Firewall

**Claim:** *Atmos cannot state a fact it can't prove, or a cause it can't ground — by construction, not by prompt.*

The firewall is enforced at **every layer**, mechanically:

| Layer | The enforcement | Proof in code |
|---|---|---|
| **Vocabulary** | The KG can only contain **8 predicates** and **14 entity types** — a closed set declared in `config.py`. No model can emit an unsanctioned edge. | `RELATION_TYPES`, `ENTITY_TYPES`, `RELATION_TYPE_CONSTRAINTS` |
| **Extraction** | Lane T's GLiNER2 NER+RE is *conditioned on* the fixed vocab at call time — open‑ended hallucination is structurally impossible, not statistically unlikely. ~70% of signals (Lane S) use **zero‑model deterministic field rules** (hallucination rate = 0). | `extractor.py`, `s_mapper.py` |
| **Grounding gate (write)** | Every free‑text triple is **DeBERTa‑v3 NLI‑checked** against its source sentence (threshold 0.55, calibrated on real data where grounded triples score 0.93–0.99). Unsupported → rejected. | `stage2_v.py`, `verifier.py` |
| **Provenance** | Every node/edge/fact carries `source_signal_id` + `source_raw_id` + verbatim `evidence_span` (≤300 chars) + `confidence` + `check_passed`. | `stage3_kg.py` |
| **No stored causality** | *"X caused Y"* is **never stored** unless the text literally says it. Causes are derived at query time (Moat 5). | architectural |
| **Grounding gate (read)** | The Node‑Jury requires a **verbatim evidence_span** — no span → neutral vote. The ReAct agent's `valid_ids` grows *only* from tool returns, so fabricated node IDs are mechanically discarded before synthesis. The final answer is **NLI‑gated** (R11). | `jury.py`, `agent.py`, `verifier.py` |
| **Six code‑level exits** | The orchestrator has six independent, non‑LLM‑overridable hallucination exits: no‑data exit, frontier fidelity, named‑tool scope fidelity, NLI gate, off‑domain refusal, thread routing. | `investigate_all.py` |
| **Visible at the glass** | Citation chips render as **inert badges** when no KG `node_id` resolves; the confidence badge is suppressed when there's no evidence; ruled‑out hypotheses and missing data are surfaced, not hidden. | `Message.js`, `RuledOut.js`, `Caveats.js` |

**Website headline:** *"Answers that don't hallucinate — provably. Six independent code‑level checks, not prompt engineering."*

### Moat 2 — The Cost Principle

**Claim:** *Atmos runs the cheap encoders on the bulk and the LLM only on the hard ~5% — so it stays accurate, fast, and affordable at 100k+ signal scale.*

- **Routing** 65% of signals costs **zero model inference** — a single O(1) policy‑table dict lookup (`stage_route.py`).
- **Dedup** cascades by cost: XXH3 hash (free) → MinHash‑LSH (CPU) → EmbeddingGemma cosine (MPS) — **zero LLM calls** in the entire dedup subsystem; the GPU only sees a corpus already cleaned by two near‑zero‑cost gates.
- **Extraction** is GLiNER2 + DeBERTa on Apple MPS (near‑free); the LLM (Mistral‑Small) runs **only on ambiguous ER pairs and topic naming** — never per‑signal.
- **NLI** auto‑verifies structured facts at 0.95 with no model call; inference is reserved for free‑text only, and all NLI calls are batched (16× on the gate path).
- **Topic naming** is one batched LLM call *after* membership is assigned — not one per topic.
- **The jury** multiplexes 3 Mistral keys via an AIMD token‑bucket scheduler → ~37 RPS, **590–607 calls vs. 1,908 (−69%)** with a banded cascade + provably loss‑free pre‑filter, **0× rate‑limit incidents**.

**Website headline:** *"We never charge your AI budget to sort data. Flat cost structure from 2k to 100k+ signals."*

### Moat 3 — Determinism

**Claim:** *Same question, same data → same answer. Every time.*

- `temp=0` + a fixed `LLM_SEED` are enforced **in the request builder with no bypass path** (`llm.py`); jury votes get genuinely independent per‑vote seeds.
- The dominant source of run‑to‑run variance — the **prelim‑hypothesis lottery** (hosted gpt‑oss is non‑deterministic even at temp=0+seed) — is closed by a **cryptographic cache** keyed on `(query, KG‑state‑signature)`: re‑running the same query on the same graph reuses byte‑identical hypotheses and sub‑questions → identical jury input → **the same survivors**. New data changes the signature → fresh hypotheses ("same until new data"). This killed the measured 14↔38 survivor swing.
- Dedup is byte‑reproducible: fixed `random_seed=100`, single‑threaded HNSW, sorted insertion order.
- The entire **R12 report compose is pure Python** — no LLM, no network, no randomness; the same result dict always produces a byte‑identical report.
- A **regression harness** (`eval_harness.py`) fingerprints every investigation (route, confidence band, survivor‑id set, hypothesis assessments) and machine‑checks it against every code change in under 3 minutes.

**Website headline:** *"Stable AI behavior — machine‑proven. Run it twice, get the same root cause."*

### Moat 4 — Cross‑Integration Linking

**Claim:** *18 tools become one connected graph automatically — no per‑integration join rules to write.*

- **One shared 768‑d EmbeddingGemma space** for all 18 integrations (`embedder.py` singleton + L2 normalization). Every cosine threshold (0.85 dedup, 0.88 ER, 0.55 topic floor, 0.45 jury gate) is calibrated in **one geometry** — cross‑tool similarity is *meaningful*, not a hand‑coded rule. Jira checkout failures and Stripe declined charges measure 0.56–0.65 apart and cluster automatically.
- **Entity resolution** (`stage2_er.py` + `er_matcher.py`) collapses `stripe:"Acme Corp"` + `zendesk:"acme.com"` + `jira:reporter a.mahadik@acme.com` into **one canonical node**, using type‑namespaced keys + a curated stopword list + a conservative 0.88 cosine threshold (a wrong merge is treated as worse than a miss). `SHARED_ENTITY` edges then **emerge for free** — add a 19th integration and the graph extends with no new code. Live, the `v2.2.1` entity spans 13 integrations.
- The same field vocabulary (`s_mapper.py`) serves both the write path *and* the read‑path lookup tool — the filter UI and the KG writes are always consistent.

**Website headline:** *"18 tools, one knowledge map. Cross‑tool causality in a single diagram — no integration rules to write."*

### Moat 5 — Query‑Time Causality

**Claim:** *Grounded facts are stored; the "why" is derived live, with evidence and counter‑evidence.*

Storing *"the cart‑fix commit caused the promo failure"* would be a hallucination — the data doesn't literally say it. Instead Atmos stores only the **grounded pieces** (both `SHARED_ENTITY` on `v2.2.1`; the error spike `TEMPORAL_NEAR` the deploy) and **derives the causal story at query time** as a hypothesis with: an evidence chain (cited), a query‑time timeline (causality must show cause *before* effect), a PM‑vs‑Engineer adversarial debate, surfaced counter‑evidence, and a final DeBERTa‑NLI entailment check that **caps confidence at medium** when the root‑cause sentence isn't verbatim‑entailed. The confidence badge is wired to the **NLI pass‑rate** (e.g. "7 of 9 claims entailed by a cited source"), never an LLM self‑label.

**Website headline:** *"Atmos shows its work — every theory it tested and exactly why it kept or rejected each one."*

---

## 5. The technology stack

| Layer | Technology | Role |
|---|---|---|
| **Embeddings** | EmbeddingGemma‑308M (768‑d, Apple MPS) | one shared vector space for dedup, ER, topics, retrieval scoring |
| **NER + relation extraction** | GLiNER2 (schema‑guided) | Lane T text → typed entities + fixed‑predicate triples |
| **Grounding / fact‑check** | DeBERTa‑v3 MNLI (+ LettuceDetect) | write‑path triple gate + read‑path answer gate |
| **Jury swarm** | Ministral‑3B (3 API keys, ~37 RPS) | categorical relevance votes at temp=0 + verbatim span |
| **Reasoning LLM** | NVIDIA gpt‑oss‑120b (router/decompose/prelim/hypothesize/debate) + a pinned final model | the hard ~5% |
| **Topic discovery** | HDBSCAN + complete‑linkage + c‑TF‑IDF | leaf topics → umbrellas → free labels |
| **Graph store** | ArcadeDB (SQL `MATCH`/`TRAVERSE`, not Cypher) | `atmos_kg` two‑layer graph |
| **Retrieval** | NetworkX Personalized PageRank (HippoRAG), PCST bound | bounded subgraph recall |
| **Backend** | FastAPI (SSE), system‑python3 subprocesses | API surface + ML isolation |
| **Frontend** | Next.js 15 · React 19 · react‑force‑graph‑2d · recharts · react‑markdown | chat, KG explorer, dynamic report, integrations tool |

---

## 6. The product surfaces (what the user sees → website feature sections)

| Surface | What it is | Backing chapters |
|---|---|---|
| **Investigator chat** | Ask a "why" question → watch the live 14‑stage reasoning timeline (streamed chain‑of‑thought) → get a cited case file with clickable F‑chips (KG facts) and E‑chips (telemetry). | [07–11](README.md), [17](17_frontend_chat_core.md), [18](18_frontend_chat_shell.md) |
| **Dynamic case‑file report** | A structured, LLM‑composed‑then‑deterministically‑rendered report: verdict, KPIs, cross‑tool causal DAG, measured impact charts, ruled‑out theories, 18‑tool coverage strip, evidence‑backed actions. | [12–14](README.md), [20–23](README.md) |
| **KG Graph Explorer** | A live, physics‑simulated force graph of the whole two‑layer KG; filter by tool/entity/edge type; click any node to audit it back to its raw payload + ER receipts + NLI‑verified facts. | [11](11_read_graph_llm.md), [19](19_frontend_graph_integrations.md) |
| **Integrations / Connect & Sync** | Airbyte‑style field‑selection over all 18 tools, grounded on real payloads (589 fields / 106 streams) + a 4,884‑field curated overlay; fill‑rate bars, DOC badges, dry‑run sync. | [15](15_ingest.md), [19](19_frontend_graph_integrations.md) |
| **Run‑AI‑Brain + data‑flow walkthrough** | One button rebuilds the whole graph (15 stages, live counts); a per‑signal walkthrough traces a real record raw→dedup→embed→route→extract→verify→resolve→KG‑write→topic. | [01–06](README.md), [16](16_server.md) |

---

## 7. By the numbers (proof points for the website)

- **18** SaaS integrations, **one** 768‑d embedding space.
- **3,555** raw payloads → **2,182** unique signals (1,373 dups blocked — **38.6%** redundancy removed) → **~658** canonical entities → **~33 topics / 5 umbrellas**.
- **8** predicates · **14** entity types — the closed KG vocabulary (the structural hallucination cap).
- **~45–60 s** for a full investigation; **−69%** LLM calls via the banded jury cascade (590–607 vs. 1,908); **0×** rate‑limit incidents.
- **0.2 s** KG load (21× faster via signature‑validated pickle cache); **200×** fewer DB round‑trips via batch writes.
- **Scale‑verified at 917,623 rows** — exact counts, pair queries in 0.8–2.7 s.
- Grounded‑triple NLI scores **0.93–0.99** vs. hallucinated **~0**; ER merge threshold **0.88**; jury relevance floor **0.45**.

---

## 8. How to turn this into a website (recommended section map)

1. **Hero** — *"The company brain. Ask why. Get a cited answer across 18 tools."* (Moats 1 + 4.)
2. **The problem** — the 20‑tab stitching problem; confident‑but‑wrong generic AI. (§2 above.)
3. **How it works** — the two‑path diagram (§3) as an interactive scrolly: write path builds the graph, read path investigates it.
4. **The five moats** — five feature panels, each with the headline + the proof point from §4. This is the differentiation section.
5. **See it live** — embed the four product surfaces (§6): the live investigation timeline, the case‑file report, the KG explorer, the connect‑&‑sync tool.
6. **Trust & grounding** — a dedicated section on the hallucination firewall (the table in Moat 1) — this is the enterprise‑sales centerpiece.
7. **By the numbers** — the proof‑point grid (§7).
8. **Architecture / for engineers** — link the per‑subsystem chapters for technical buyers.

Each subsystem chapter already ends with a **"For the website"** block of drop‑in headlines + proof points — mine those for copy.

---

## 9. The documentation map

- **[`README.md`](README.md)** — the full clickable index (25 chapters + 137 file deep‑dives).
- **Chapters `01`–`25`** — one polished narrative per subsystem (thesis · architecture flow · files table · deep dive · moats · website blurbs).
- **[`docs/files/<subsystem>/<file>.md`](files/)** — the 137 exhaustive, line‑by‑line per‑file deep‑dives (every function, threshold, model, SQL, regex + the moat + the website angle).

Reading order for a newcomer: this overview → the chapter for whatever surface you're building → the file docs when you need exact behavior.

---

*Generated by a 162‑agent documentation workflow that read every line of ~145 code files (~37K LOC) and wrote ~47K lines of documentation. Source of truth for the Atmos product website + engineering docs.*
