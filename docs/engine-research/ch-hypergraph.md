# Hypergraphs, factor graphs, and alternatives to the property graph

## The question, precisely

CARTOGRAPH's L0/L1 layers are built on a binary property graph: every edge connects exactly
two nodes, carries a type and a trust weight, and is what the Elias-Fano CSR (§ topology,
13.60 bits/edge measured, 44.6% of that from the offset array at our avg out-degree 2.76) is
built to store. Real facts, though, are frequently not binary. "PromoValidationError caused
checkout failures on v2.2.1, reported by three customers, fixed in commit abc123" has five
participants, not two. The literature calls this an **n-ary relational fact**, and two live
research threads argue that representing it as a genuine **hyperedge** — one edge object
connecting all five nodes at once — beats decomposing it into a handful of binary edges. This
chapter asks the question in the form that matters for a build decision: does a hyperedge
representation reduce edge count and improve retrieval on a knowledge graph shaped like ours,
**measurably**? It draws on two independent, top-venue systems that answer "yes" for
retrieval, and on the hyper-relational KG-embedding literature's own base-rate measurements to
bound how often the question even arises.

## Definitions, and the formalism that already settles half the question

A **property graph** (what ArcadeDB and our L0 store) is a set of nodes and directed, typed,
labeled edges, each edge touching exactly two nodes. A **hypergraph** generalizes this: a
hyperedge is a *set* of nodes of arbitrary size, `{v1, v2, ..., vk}`, not a pair — TypeDB's own
framing is exactly this: "property graphs are a special case of a hypergraph, where every
hyperedge happens to have exactly two participants" (TypeDB, "The case for a structured
hypergraph"). A **factor graph** is the oldest rigorous version of this idea: a bipartite graph
with two node kinds — *variable nodes* and *factor nodes* — where a factor node represents a
function (a "local function," in the original terminology) over the variables it touches, and
inference runs by message-passing (the sum-product algorithm) over that bipartite structure
(Kschischang, Frey & Loeliger, "Factor Graphs and the Sum-Product Algorithm," IEEE Trans.
Information Theory 47(2), Feb 2001, IEEE Xplore 910572). This is the same idea used 24 years
later by hypergraph-RAG systems, and knowing that matters: the "hyperedge" is not a new data
structure invented for LLM pipelines, it is a 2001-era formalism for "a fact touching k things
at once," and its **standard physical encoding has always been bipartite** — a hub node per
fact, connected to each participant by an ordinary binary edge.

This is directly checkable against the newest system in the space. HyperGraphRAG (Luo et al.,
arXiv:2503.21322, NeurIPS 2025) defines its own storage as
`GB = (VB, EB) = Φ(GH)`, where `VB = V ∪ EH` — the union of entity nodes and hyperedge nodes —
and `EB = {(eH, v) | eH ∈ EH, v ∈ VeH}` — one binary edge from each hyperedge-node to each of
its participants. **That is a hub node plus k binary edges.** It is, edge-for-edge and
node-for-node, the exact "Pattern 1" the W3C's own n-ary-relations guidance recommends for RDF:
introduce a new class/instance for the relation and connect each participant to it by a binary
property — their worked example, a 3-ary diagnosis fact, costs 3 binary triples plus one blank
node instance (W3C, "Defining N-ary Relations on the Semantic Web," TR/swbp-n-aryRelations).
So the physical-storage side of "does representing facts as hyperedges reduce edge count" has
an answer already inside the papers proposing hyperedges: **no** — a hyperedge over k
participants costs the same k edges + 1 node whether you call the hub node an "entity",
a "reified statement", or a "hyperedge". There is no edge-count win available by adopting a
hypergraph engine, because every practical hypergraph engine's own on-disk/on-wire
representation is a star expansion through a hub node, which a property graph already supports
natively with zero new node types.

## What we already have is that star expansion, for free

This matters concretely for our schema (§2, §13a-b), because we already own three kinds of hub
node that are, in this formalism, already hyperedges:

- **Signal-as-hyperedge.** Every T-lane extraction pass runs against ONE `signal_id` and emits
  `MENTIONS` and `REL_<predicate>` edges from that signal to every entity it names. The set of
  entities one signal mentions/relates *is* a hyperedge over those entities, with the Signal
  node playing the hub role HyperGraphRAG's `eH` plays. We pay for this today, at write time,
  as part of §3 KG write — no incremental edge cost from calling it a hyperedge.
- **Entity-as-hyperedge (`SHARED_ENTITY`).** Stage 2.ER already collapses `stripe:"Acme Corp"`
  and `zendesk:"acme.com"` onto one node; every signal that resolves to `v2.2.1` fans in on
  that one Entity node. The set of signals sharing an entity is a hyperedge over those
  signals, with the Entity node as hub — this is precisely the mechanism StarE and HINGE
  build a whole embedding architecture to recover from *reified* RDF, and we get it from
  ordinary ER.
- **Topic-as-hyperedge.** `HAS_TOPIC` fans N signals into one Topic/Umbrella node — a soft,
  embedding-derived hyperedge over "signals about this incident."

None of these required a new node *type*; they required deciding that some nodes are
join-points and letting fan-in edges accumulate on them, which is what property-graph design
has always done and what a hypergraph engine's own storage format reduces to under the hood.

## What genuinely differs: retrieval and scoring behavior, not the bits on disk

If storage is identical, where do the reported gains come from? Two independent, real,
verifiable results say: from treating the k-participant bundle as **one retrieval/reasoning
unit** instead of reconstructing it from k separately-scored binary hits.

**HyperGraphRAG** (NeurIPS 2025) reports, across medicine/agriculture/CS/law/mix domains
(Table 2): F1 **35.35** vs StandardRAG's 27.90 and (Microsoft) GraphRAG's 17.60; retrieval
similarity 70.19 vs 62.57; generation-eval 59.35 vs 55.66 — a **+7.45 F1 / +7.62 R-S / +3.69
G-E** gain over chunk-based RAG, growing to +8.6/+8.8/+4.4 specifically on binary-source
questions and presumably more on genuinely n-ary ones. Its own ablation (Fig. 4, Medicine
domain) shows the hyperedge-retrieval component is the single largest lever: removing it drops
F1 from 35.4 to **26.4**, a bigger fall than removing entity retrieval (→29.8) or chunk fusion
(→29.2). On CS, its extracted graph has 19,913 entities and **26,902 hyperedges** against
GraphRAG's 1,449 entities / 930 communities on the same corpus — GraphRAG's community layer is
much coarser than HyperGraphRAG's per-fact hyperedges, which is a different design point than
ours (our Topic layer is explicitly the coarse navigational layer, §1, with Signal/Entity as
the fine layer underneath it — HyperGraphRAG conflates what we split).

**Hyper-RAG** (Feng et al., arXiv:2504.08758, published in Nature Communications) is the
sharper result for our purposes because it reports the metric that matters to a bounded
evidence pack: behavior **under increasing query complexity**. On its NeurologyCorp corpus
(1,790 chunks, 1.97M tokens, ~13,000 low-order + ~4,000 high-order extracted correlations —
**23.5% of extracted facts are genuinely n-ary, 76.5% are plain pairs**) it measures accuracy
at single/two/three-stage nested-question difficulty: baseline GPT-4o-mini 75.2/74.0/72.8,
Hyper-RAG 85.0/84.3/83.7 — a relative improvement that *grows* with nesting depth
(12.7%→14.3%→15.0%), while LightRAG's advantage over the plain baseline *shrinks* as questions
get harder. Averaged over six LLMs, Hyper-RAG beats direct LLM use by 12.3%, GraphRAG by 6.3%,
LightRAG by 6.0%, and — validated across nine further datasets — beats LightRAG by 35.5% under
a selection-based assessment. **This is the honest core of the "hyperedge helps" claim: not
storage, but resilience when an answer genuinely depends on several participants being
retrieved and scored together, which gets structurally harder for a top-k binary-edge retriever
as the number of required co-participants grows** (each additional required participant is
another independent chance to miss one in a flat top-k pull).

The same shape shows up in embedding, at more extreme margins where the labeled-participant
role actually matters to the scoring function. **StarE** (Galkin et al., "Message Passing for
Hyper-Relational Knowledge Graphs," EMNLP 2020) treats each qualifier as a first-class
message-passing input rather than a reified sub-fact, and on their own WD50K benchmark scores
MRR **0.349** vs a triple-only baseline's 0.275 (+27% relative), widening to **123%** relative
Hits@1 gain (0.588 vs 0.276) on WD50K(100), the split built entirely from facts whose meaning
depends on their qualifiers. On JF17K, StarE's 0.574 MRR beats the prior hyper-relational SOTA
HINGE's 0.449. **None of this is a storage effect — StarE's own memory footprint is stated as
scaling `O(|E| + |Q|)`, linear in qualifier count, i.e. exactly the same order as k binary
edges.** The gain is entirely in how the scoring function treats co-participation as one signal
instead of k independent ones.

## The honest cost: latency, and a construction discipline we deliberately reject

Hyper-RAG measured its own retrieval latency against LightRAG on the same 50-query set:
plain RAG **0.033s**, LightRAG **0.676s**, full Hyper-RAG **0.723s** — the hypergraph retriever
is **7% slower than the binary-graph baseline it beats on accuracy**, which is why the authors
shipped Hyper-RAG-Lite (drops the hyperedge-vector diffusion step, keeps entity retrieval only)
at 0.315s — 2× faster, at a reduced but still positive 3.3% edge over LightRAG. That trade —
give back most of the hyperedge machinery to hold latency down — is itself evidence that full
hyperedge traversal is not close to free even in a system built around it.

More importantly for us: both HyperGraphRAG (construction: 3.084s and $0.0063 per 1k tokens)
and Hyper-RAG extract *every* correlation, low- and high-order, via an LLM call per chunk. This
directly contradicts our §11 cost principle — cheap encoders (GLiNER2, EmbeddingGemma) on the
bulk, LLM only on the hard ~5% (ambiguous ER, topic naming) — and our §13d discipline of
schema-guided, fixed-predicate-vocabulary extraction specifically to avoid an LLM-per-signal
cost at scale. Adopting either paper's construction pipeline verbatim would mean paying an LLM
call per chunk for facts that our own extractor already gets from a cheap GLiNER2 pass, for
a benefit (§ above) that only applies to the n-ary minority of facts.

## How big is that minority, really?

This bounds the entire question. Across every real corpus measured in this literature, most
facts are plain binary triples and a minority — never a majority — are genuinely n-ary:

| corpus | genuinely n-ary (has qualifiers / high-order) |
|---|---:|
| Wikidata, Aug 2019, 734M statements (StarE paper) | **17.4%** (128M) |
| WD50K (StarE's own curated benchmark, 236,507 statements) | 13.6% |
| WikiPeople, after removing literal-only statements | <3% |
| JF17K (widely flagged for ~44.5% train/test leakage — an outlier) | 45.9% |
| Hyper-RAG's NeurologyCorp (LLM-extracted, 17,000 correlations) | 23.5% |

Two independently measured, non-overlapping corpora (Wikidata's real-world statements and
Hyper-RAG's LLM-extracted medical corpus) land within 6 points of each other — **roughly
15-24% of real facts are genuinely n-ary; 76-85% are exactly what our existing
`REL_<predicate>` binary triple vocabulary (§13b: causes, fixes, part_of, reported_by, ...)
already captures perfectly.** JF17K's 45.9% is a documented outlier with known train/test
contamination and should not anchor a design decision.

## The storage arithmetic we would be trading against

Say a genuinely n-ary fact has k participants. Encoded as a hub node (what we already do, and
what a hypergraph engine's own bipartite encoding reduces to): **k edges + 1 node.** Encoded by
**clique expansion** — the other classical option, connecting every pair of participants
directly, used when a system wants pairwise edges without a hub node (Zhou, Huang & Schölkopf,
"Learning with Hypergraphs: Clustering, Classification, and Embedding," NIPS 2006, which
formalizes the clique-expansion/star-expansion equivalence for hypergraph Laplacians) — a
k-ary fact costs `C(k,2) = k(k-1)/2` edges. DERIVED, illustratively, at a conservative
participant count of k=4 (our checkout-incident example above has 5): clique expansion is 6
edges vs star expansion's 4 — 50% more edges, **per fact**, purely from the encoding choice,
with zero new information (the pairwise edges are all implied by co-membership in the hub).
At our measured 13.60 bits/edge topology cost and a corpus where ~20% of facts are n-ary, that
is real, avoidable RAM at 3e9-node scale for information a single hub-node property already
carries. This is a second, independent argument (beyond retrieval behavior) that if a hyperedge
representation is ever adopted, it must be the hub-node form we already have — clique expansion
is strictly dominated on both edge count and information content.

## What RDF-star solves that we do not have as a problem

A separate but easily conflated question is **edge annotation** — attaching confidence,
provenance, or a timestamp to a single binary fact — which classic RDF reification handles by
turning 1 triple into 3-4 (`rdf:Statement`/`rdf:subject`/`rdf:predicate`/`rdf:object`) and which
RDF-star (standardized as part of RDF 1.2, supported by GraphDB/Stardog/Jena/Oxigraph) fixes by
letting a triple itself be the subject of another triple, avoiding reification's blow-up. Our
system never has this cost: ArcadeDB edges are property-bearing objects natively —
`kg_edges.evidence_span/confidence/source_signal_id` (§13a) already carry exactly what RDF-star
was built to attach, at zero extra edges. **The RDF-star problem is a consequence of choosing a
triple store; it does not exist in a property graph**, and it should not be read as an argument
for hypergraphs — it is orthogonal, and we already have its answer for free.

## Verdict and a concrete, cheap next step

Measured directly against our own KG: **UNVERIFIED** — we have not run a head-to-head benchmark
of hub-node retrieval vs an explicit hyperedge structure on our corpus, and the honest answer to
"does it help, measurably, here" is that no one has measured it here. What the literature
supports, transitively: (1) a hyperedge's own best-practice physical encoding is the hub-node
star expansion we already build via Signal/Entity/Topic — adopting an explicit hypergraph
engine would not reduce edge count, by the hyperedge papers' own storage formalism; (2) the real
gains reported (HyperGraphRAG +7.45 F1, Hyper-RAG +6-15pp, StarE up to 123% relative Hits@1) come
from treating co-participation as one retrieval/scoring unit, which is a *behavior* our
`graph_search` (§0br) does not currently have — a query landing on one entity hub one-hops to
every attached signal, but nothing marks which of those signals were extracted **together**
(same source, same LLM call, genuinely co-occurring) versus merely sharing that entity
incidentally.

**Proposed, additive, near-zero-cost:** tag co-extracted triples from one T-lane call with a
shared `fact_group_id` at write time (a property on existing rows — the k triples already exist
and already share `source_signal_id`; this adds no new edges or nodes, only a group key). At
read time, `graph_search`/coverage checks (§0h) can then materialize and score a whole
role-bundle as a unit rather than reconstructing it from independently-ranked hits, and this is
directly testable against `tools/bench_retrieval.py`'s existing pooled-judgment harness (§0bh)
on the subset of queries whose gold evidence spans multiple co-participants — exactly the
"three-stage nested" regime where Hyper-RAG's advantage was largest. That is the honest scope of
this chapter's proposal: not a new node type, not a new storage format, a group key on rows we
already write, evaluated against a harness we already have.
