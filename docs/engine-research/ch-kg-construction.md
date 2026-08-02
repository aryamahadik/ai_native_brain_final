# Knowledge-graph construction quality: what a model-free pipeline actually gives up

**Scope.** §22-entity-resolution already prices the *cost* of matching at 3×10⁹ nodes
(Ditto's ≈467 pairs/s/V100, the GPU-year math); §22-provenance already prices the
*receipt*. This chapter prices the third thing: **accuracy** — does extracting
entities, relations, and canonical schema with GLiNER-class encoders and a fixed
predicate vocabulary (CLAUDE.md §13b) lose measurable quality against doing the same
job with an LLM, and where specifically. Every number below is a real benchmark
result or my own arithmetic on one; nothing is invented, and gaps in the literature
are marked `UNVERIFIED` rather than filled in.

## 1. Entity extraction: the schema-guided encoder does not lose to the LLM — it wins

**Zaratiana, Tomeh, Holat, Charnois — "GLiNER: Generalist Model for Named Entity
Recognition using Bidirectional Transformer"**, arXiv:2311.08526 (later NAACL 2024) is
the model our own T-lane runs. Its zero-shot numbers, against ChatGPT prompted for the
same closed entity-type list:

- **OOD NER benchmark** (Table 1): GLiNER-L averages **60.9 F1** vs ChatGPT **47.5** —
  a 13.4-point gap. The largest single swing is domain-specific slot-filling: MIT
  Movie GLiNER-L **57.2** vs ChatGPT **5.3**. A bidirectional encoder that is *told*
  the schema in advance (span classification against a fixed type set) does not need
  to infer intent from a prompt the way a generative model does; it just scores spans.
- **20-dataset zero-shot benchmark** (Table 2): GLiNER-L **47.8** vs ChatGPT **36.5**
  (11.3-point gap), highest score on 13/20 datasets, and **~2 points above UniNER**
  (Zhou et al., *"UniversalNER: Targeted Distillation from Large Language Models for
  Open Named Entity Recognition"*, arXiv:2308.03279, ICLR 2024) — a 7B model
  *distilled from ChatGPT specifically for this task*, itself beating vanilla ChatGPT
  and beating Alpaca/Vicuna by "over 30 absolute F1 points on average" across 43
  datasets. So the ordering is: raw prompted LLM < LLM distilled into an open model
  for NER < a purpose-built non-autoregressive encoder, each step roughly comparable
  in size to the last but decisively ahead on the metric.
- **Multilingual zero-shot** (Table 3): GLiNER-Multi **32.9** vs ChatGPT **29.9**
  across 11 languages — the gap survives the harder setting.

**Why this generalizes rather than being a GLiNER artifact:** span classification
against a declared type inventory is a *closed-set* problem — the model never has to
decide what counts as an entity, only whether a span matches one of N known types. A
generative LLM is solving a strictly harder open-ended problem even when it is told
the same type list, because nothing in autoregressive decoding *enforces* the
constraint the way a softmax over N classes does. This is CLAUDE.md §4's "schema-
guided beats open extraction" claim, and the GLiNER numbers are the direct empirical
support for it, not an assumption.

## 2. Open relation extraction: the model-free camp wins the exact benchmark that matches our lane

The CaRB leaderboard (Bhardwaj, Aggarwal, Mausam, *"CaRB: A Crowdsourced Benchmark for
Open IE"*, EMNLP 2019, ACL Anthology D19-1651) is a useful natural experiment because
it has *both* families scored on identical data: supervised/neural extractors and
few-shot LLM prompting (the LLM rows come from a follow-up study using GPT-3.5-turbo
and LLaMA-2 with several prompting strategies, aggregated on the public leaderboard).

Top of each family (F1): **IMOJIE 56.8**, **OpenIE6 (Kolluru et al., "OpenIE6:
Iterative Grid Labeling and Coordination Analysis for Open Information Extraction",
EMNLP 2020, arXiv:2010.03147) 52.7**, DetIE/CIGL-OIE cluster 52–54, vs. best
**GPT-3.5-turbo prompting (selected demonstrations + uncertainty) 52.1**, best
**LLaMA-2-70B (selected demo + uncertainty) 51.5**. Vanilla zero-shot prompting is
markedly worse — GPT-3.5-turbo **39.1**, LLaMA-2-13B fixed-demo **33.4** — and the
oldest rule-based system on the board, Stanford OpenIE, sits at **23.0**.

Three things follow. First, **the best small, supervised, model-free OpenIE system
(IMOJIE, a seq2seq extractor with no LLM in it) beats the best few-shot LLM prompting
strategy found by 4.7 F1 points**, and beats the 70B model by 5.3. Second, LLM
performance on this task is *prompt-strategy-dependent by 13 points* (39.1 → 52.1 on
the identical model, from demonstration selection alone) — "use an LLM" is not a
fixed quality level, it is a design surface with its own tuning problem, one that a
schema-guided extractor with a closed predicate vocabulary (CLAUDE.md §13b's ~20
predicates) does not have. Third, this is the *hardest* setting for LLMs — truly open
predicate space, no schema given — which is not our setting; §3 covers what happens
once a schema is supplied, where the picture partially reverses.

## 3. Schema-guided extraction with an LLM: competitive, but the cost and hallucination profile changes the calculus

**Mihindukulasooriya et al., "Text2KGBench: A Benchmark for Ontology-Driven Knowledge
Graph Generation from Text"**, ISWC 2023 Resource Track (arXiv:2308.02357), is the
direct analog of our T-lane's job: given a fixed ontology, extract only in-schema
triples. Its two 2023-era open-weight baselines (Vicuna-13B, Alpaca-LoRA-13B) score
**F1 0.25–0.35** across the two corpora (Wikidata-TekGen, DBpedia-WebNLG) — well below
GLiNER's zero-shot NER numbers on a comparable-difficulty task — and, more relevant to
the anti-hallucination design in CLAUDE.md §7, they measured *ontology violation
directly*: subject hallucination 0.12–0.18, relation hallucination 0.07–0.17, **object
hallucination 0.17–0.38** — i.e. up to **38% of extracted triples named an object the
ontology never declared**, even when the ontology was handed to the model in the
prompt. A closed-vocabulary encoder classifier cannot produce this failure mode by
construction: an out-of-schema label is not in the softmax.

I could not find a frontier-model (GPT-4-class) replication of Text2KGBench's
hallucination measurement in this session — the reported gap is therefore
**UNVERIFIED for 2025-era models** and almost certainly narrower than 0.17–0.38 today.
What *is* verifiable at frontier-model quality is **AutoSchemaKG** (Bai, Fan, Hu,
Zong, et al. — *"AutoSchemaKG: Autonomous Knowledge Graph Construction through
Dynamic Schema Induction from Web-Scale Corpora"*, arXiv:2505.23628, HKUST-KnowComp,
ACL 2026), the largest LLM-built KG with published numbers: **900M+ nodes, 5.9B
edges from 50M documents**, schema induced with **zero manual intervention** and
scored (via BERTScore-based semantic alignment, not a held-out exact-match set) at
**92–95% alignment with human-crafted schemas**; entity-typing recall 80–95%, event
typing ~99%, relation typing ~88%; self-reported triple precision **95–99%** across
entity-entity/event-entity/event-event pairs. These are the highest LLM-construction
quality numbers found — and they come from an automated grading pipeline the same
system's own LLM participates in, which is a real caveat: it is evidence of internal
consistency between the extractor and its own judge, not an independent human audit
at that scale (none is reported).

**The downstream payoff is genuinely mixed, which matters more than the intrinsic
quality numbers.** Plugged into HippoRAG 2 for multi-hop QA: 2WikiMultihopQA EM
**65.3 vs 57.5** for the best text-only baseline (**+7.8**), but MuSiQue **31.8 vs
33.6** (**−1.8**) and HotpotQA **61.8 vs 62.8** (**−1.0**); FELM factuality **56.43 vs
56.04** (**+0.39**, essentially noise); MMLU knowledge-domain gains of 1–4 points. A
KG built end-to-end by an LLM, at 92–95% measured schema fidelity, **loses to plain
dense retrieval on two of three multi-hop benchmarks tested**. The pattern repeats one
level up: Microsoft's GraphRAG (LLM-summarized index) scores **49.6 avg F1 vs a dense
baseline's 57.0** — losing by 7.4 — while HippoRAG 2 beats NV-Embed-v2 by only
**+2.8 F1**, and LazyGraphRAG gets GraphRAG's own recall back at **0.1% of its
indexing cost**. Across four systems, LLM-built graph structure is worth somewhere
between a small loss and a +2.8-point gain over dense retrieval alone — not the large,
reliable win the construction-quality numbers alone would suggest.

## 4. Grounding: the fact-check gate is close to LLM parity at a fraction of the size

**Tang, Laban, Durrett, "MiniCheck: Efficient Fact-Checking of LLMs on Grounding
Documents"**, EMNLP 2024, arXiv:2404.10774, is the direct upgrade path CLAUDE.md §4
names for the T-lane's Step-1 NLI gate. On LLM-AggreFact (balanced accuracy, avg
across 10 sub-benchmarks): **MiniCheck-FT5 (770M) 74.7**, MiniCheck-DeBERTa (355M)
**72.6**, MiniCheck-RoBERTa (355M) **72.7**, vs **AlignScore 70.4**, **GPT-3.5-turbo
69.6**, **GPT-4 75.3**. A 770M encoder trained specifically for claim-vs-source
grounding lands **0.6 points below GPT-4** and **4.1 above GPT-3.5**, at what the
authors report as ~400× lower inference cost. §22-provenance independently confirms
the low end of this range against *generic* NLI: "generic NLI models score 61–65%
balanced accuracy on LLM-AggreFact" — i.e. a generic (not grounding-trained) DeBERTa
loses ~7–11 points to MiniCheck-DeBERTa **at the identical 355M parameter count**,
which is exactly what our own §0az fix demonstrated on a different axis: correcting
the DeBERTa-v3 tokenization (feeding `{"text":premise, "text_pair":hypothesis}`
instead of a raw `</s>`-joined string) moved AUC from **0.9342 to 0.9657** with true-
claim admit rate **81.2% → 82.2%** and false-claim admit rate **4.8% → 4.0%** at the
same threshold — a strict Pareto improvement, on our own hardware, with no LLM
involved. Grounding is the one construction stage where the published evidence and
our own measurement agree: it does not need a generative model, it needs the right
encoding.

## 5. Canonicalization: the LLM wins on messy text, loses on structured text — a real, domain-conditioned trade-off

**Peeters, Steiner & Bizer, "Entity Matching using Large Language Models"**,
arXiv:2310.11244, scores zero-shot GPT-4 against fine-tuned RoBERTa and Ditto (Li et
al., *"Deep Entity Matching with Pre-Trained Language Models"*, PVLDB 2021 — the same
system §22-entity-resolution's cost analysis is built on) across six standard
matching benchmarks. GPT-4 **wins** WDC Products (**89.61** vs Ditto 84.90, RoBERTa 77.53),
Abt-Buy (**95.78** vs 91.31), Walmart-Amazon (**89.67** vs 86.39) — heterogeneous
e-commerce listings with implicit, inconsistently-formatted fields, where matching
requires world knowledge ("Samsung Galaxy S8" ≈ "SM-G950U"). GPT-4 **loses** on
Amazon-Google (**76.38** vs Ditto's 80.07), DBLP-Scholar (**89.82** vs **94.31**), and
DBLP-ACM (**98.41** vs **99.00**) — clean, well-structured bibliographic records where
a fine-tuned matcher has an abundant, low-noise training signal. The extended WDC
leaderboard (`sota2.com/research/sota/entity-matching-on-wdc-products-test`) shows
this is not a stable "LLMs are better" fact either: across GPT-4 (89.61), GPT-4o
(87.64), Kimi K2.6 (87.2), Qwen 3.6 Plus (86.91), GPT-5.2 (**84.47** — below GPT-4 on
this specific leaderboard, reason not established, `UNVERIFIED`), down to Llama 2
(**49.06**), model choice alone swings **40 F1 points**. "Use an LLM for
canonicalization" is not a single quality level to bank on; it is a per-model,
per-domain roll.

This is the empirical case for CLAUDE.md §13c's design — canonical-key exact match
and EmbeddingGemma cosine (the structured-and-clean majority, where an encoder-only
blocker is competitive by the numbers above) resolve the bulk, and **only ambiguous
pairs escalate to an LLM adjudicator**, which is precisely the regime (messy,
underspecified, requiring world knowledge) where the LLM's win over a fine-tuned
matcher was actually measured. Escalating everything would pay the LLM tax on the
DBLP-shaped majority of a typical corpus, where it measurably loses.

**Gap, stated plainly.** CESI (Vashishth, Jain, Talukdar, *"CESI: Canonicalizing Open
Knowledge Bases using Embeddings and Side Information"*, WWW 2018) and the CLUE
framework (OpenReview `JraZDxK1ey`) are the standard non-LLM canonicalization
baselines and were checked against their GitHub README, arXiv abstract, and OpenReview
page in this session; none of the three surfaced a macro-F1 number in fetchable form.
**Their exact canonicalization accuracy is `UNVERIFIED` here** — only the methodology
(embedding + side-information clustering; CLUE claims to "consistently outperform"
baselines, without a quoted number) is confirmed.

## 6. What breaks at 3×10⁹ nodes specifically

AutoSchemaKG is the only published LLM-construction system with both a node count and
a build cost: **78,400 total GPU-hours for 900M+ nodes / 5.9B edges from 50M
documents**, i.e. **≈11,480 nodes per GPU-hour**. `[DERIVED]` Reaching 3×10⁹ nodes at
the same yield needs **≈261,300 GPU-hours ≈ 29.8 GPU-years** of extraction compute —
before ER, KG-write, or topic clustering run at all, and before accounting for the
fact that AutoSchemaKG's own per-dataset breakdown shows the yield is *not* constant
(En-Wiki: 17.1k nodes/GPU-hr; Common Crawl: 17.9k; Pes2o-Abstract: 14.8k — a ~20%
spread across corpora of different density, so 261k GPU-hours is a point estimate,
not a bound). Even at 1,000 GPUs run continuously that is **~11 days of wall clock
just for extraction**, on hardware this project's target box (8-core, 24–64 GB RAM,
no GPU farm) cannot supply at all. LLM-per-document extraction at 3×10⁹ nodes is not
"slow" in the way ANN search is slow — it is a different order of infrastructure,
structurally incompatible with the commodity-hardware target unless the LLM pass is
done once, offline, at cluster scale, and the result shipped as an immutable artifact
(the L0/L4 build-vs-serve split this dissertation's engine already assumes).

A model-free pipeline does not have this wall. GLiNER's own contribution is a
**non-autoregressive, parallel span classifier**, precisely because sequential token
generation is the LLM extraction bottleneck; on our own hardware EmbeddingGemma
already runs at **82 texts/s on a single Apple M4 GPU** (measured, this project,
CLAUDE.md §0az) for the embedding stage. `[DERIVED, order-of-magnitude only — no
published GLiNER-at-scale throughput number was found, flagged not asserted]`: even a
conservative 30–50 docs/s/GPU for combined NER+RE implies the ~167M documents
AutoSchemaKG's node-per-doc ratio (900M/50M ≈ 18) would require for 3×10⁹ nodes
complete in **single-digit weeks on one consumer GPU** — roughly three orders of
magnitude cheaper than the LLM path's GPU-year bill above. The gap does not close
with a bigger LLM; it is set by decoding cost per output token versus one forward
pass per document, and only widens as document count grows.

The second thing that does not scale is Text2KGBench's hallucination ceiling. A fixed
predicate vocabulary has **hallucination probability exactly zero by construction** —
an out-of-vocabulary predicate cannot be emitted by a closed classifier — at the fixed
cost of recall on relation types the vocabulary did not anticipate. An LLM schema
inducer trades that away for AutoSchemaKG's measured 92–95% alignment and the ability
to discover novel types, but at 0.17–0.38 object-hallucination rates on 2023 models
and an as-yet-unmeasured (`UNVERIFIED`) rate on 2025 models, and at a GPU-year bill
that scales with corpus size rather than being paid once. At 3×10⁹ nodes the
vocabulary-completeness question — "how often does the fixed 20-predicate list
actually miss a real relation the corpus expresses" — is the one this literature does
not answer for any system at this scale, ours included.

## 7. Open problems — candidate novel contributions

- **No published study measures closed-vocabulary recall against an LLM-audited
  sample at billion-node scale.** Text2KGBench measures LLM hallucination against a
  human-authored ontology; nobody measures the inverse — how much a *fixed* schema
  misses, by having an LLM re-read a bounded random sample and count relation types
  the vocabulary structurally cannot express. Directly measurable on our own corpus;
  would turn §6's "recall we're giving up" from a named gap into a number.
- **A calibrated, budget-bounded LLM-escalation policy for schema drift**, not just
  ER ambiguity. §5 already escalates ambiguous entity pairs; nothing escalates a
  *predicate* that keeps failing to match the fixed vocabulary above some frequency —
  an online detector spending LLM budget only when the closed vocabulary's rejection
  rate exceeds a threshold, echoing the capture-recapture machinery already used
  read-side (CLAUDE.md §0ba) applied instead to write-side schema completeness.
- **A GLiNER-class model trained specifically for the fixed CARTOGRAPH predicate
  vocabulary** (20 predicates, 17 entity types) rather than run zero-shot: GLiNER's
  own numbers show a 2–13 point zero-shot gap; a small amount of in-vocabulary
  supervision on our own extractions (already generated for free by the pipeline
  itself) is untested and cheap to try.
- **No system in this literature reports triple-extraction throughput per GPU at
  billion-document scale for an encoder-only extractor** — every throughput number
  found here is either LLM GPU-hours (AutoSchemaKG) or embedding-only (EmbeddingGemma,
  this project). §6's "single-digit weeks" estimate is arithmetic from an assumed
  30–50 docs/s/GPU, not a measurement — the single most decision-relevant number this
  chapter could not verify.
