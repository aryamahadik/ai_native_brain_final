# Distance / Reachability Oracles: answering k-hop questions without traversing

**Scope of evidence.** Every number below was read out of the primary source during this
session (arXiv PDFs, VLDB/EDBT/SIGMOD PDFs, LIPIcs). Where I could not verify a figure I say so
explicitly. Nothing is recalled from memory.

---

## 1. Verdict first

A labeling oracle **is not the missing puzzle piece** for us, and the reason is not that it is
expensive — it is that it answers the wrong question. Three measured walls, in order of how
fatal they are:

1. **Exact 2-hop labeling dies at ~10⁸ edges on non-road graphs.** PLL did not finish on Orkut
   (3.1M vertices / 117M edges) at all, and on Hollywood (1.1M / 114M) it needed 31,855 s and a
   **13 GB** index for a **1.1-million-vertex** graph (Farhan et al., EDBT 2019, Tables 2–3).
2. **At 3B nodes with small-world structure, "4–8 hops" is the whole graph.** Two independent
   papers measured the distance distribution of exactly these graphs and both report essentially
   all pairs sit at distance ~2–8. A distance oracle that tells you "d(u,v)=5" for almost every
   pair carries close to zero bits of information for retrieval.
3. **Making a label scheme semantic (typed or weighted edges) is measurably catastrophic.** A
   label-constrained reachability index over a 3.0M-vertex / 102M-edge graph with only **8 edge
   labels** cost **98–103 GB** (Valstar, Fletcher, Yoshida, SIGMOD 2017, Table 2) — ~32 KB per
   vertex, versus ~3 KB/vertex for the *unlabeled* exact distance index on a comparable graph.

What *is* worth stealing is the **bounded-label landmark/highway cover** — not as an answer
oracle, but as a **µs-cost pruning filter** in front of the PPR/expansion machinery we already
have. Details in §8.

---

## 2. Exact 2-hop / hub labeling: the real numbers

The classical scheme is Cohen, Halperin, Kaplan & Zwick, *Reachability and distance queries via
2-hop labels*, SIAM J. Comput. 32(5):1338–1355, 2003 (confirmed as reference [12] of the PLL
paper and [8] of Farhan & Wang 2021). Each vertex `v` stores a label `L(v)` of (hub, distance)
pairs; `d(s,t) = min over hubs common to L(s), L(t)`. Query is a merge-join of two sorted lists.

**Pruned Landmark Labeling** (Akiba, Iwata, Yoshida, SIGMOD 2013, arXiv:1304.4661). Measured on
one Intel Xeon X5670 @ 2.93 GHz with 48 GB RAM, C++, DEGREE vertex ordering, query time averaged
over 1,000,000 random pairs (their Table 3; `LN` = average label size per vertex, shown as
normal + bit-parallel):

| dataset | \|V\| | \|E\| | build | index | query | LN | bytes/vertex |
|---|---|---|---|---|---|---|---|
| WikiTalk (social) | 2.4M | 4.7M | 61 s | 1.0 GB | 0.6 µs | 9+16 | ~417 B |
| Skitter (computer) | 1.7M | 11M | 359 s | 2.7 GB | 2.3 µs | 123+64 | ~1.6 KB |
| Flickr (social) | 1.8M | 23M | 866 s | 4.0 GB | 2.6 µs | 247+64 | ~2.2 KB |
| **Hollywood (social)** | **1.1M** | **114M** | **15,164 s** | **12 GB** | **15.6 µs** | **2,098+64** | **~10.9 KB** |
| Indochina (web) | 7.4M | 194M | 6,068 s | 22 GB | 4.1 µs | 415+64 | ~3.0 KB |

Two things jump out. First, **query time really is microseconds** — 0.5–15.6 µs against a BFS
baseline of 3.2 ms – 1.5 s on the same graphs (same table). That part of the promise is real.
Second, **label size is driven by density, not by vertex count**: Hollywood has *fewer* vertices
than Skitter but 10× the average degree (98.9 vs 13.1 per EDBT Table 1) and its labels are 17×
bigger. Vertex ordering is load-bearing and non-negotiable: PLL's Table 5 shows RANDOM ordering
gives 6,171 labels/vertex on Gnutella vs 781 for DEGREE, and RANDOM simply **DNF**s on NotreDame
and WikiTalk.

The comparison column in the same table is the real indictment of the older hierarchical hub
labeling of Abraham, Delling, Goldberg & Werneck (ESA 2012): HHL took 10,256 s on a 1.5M-edge
web graph and **DNF (did not finish in one day or ran out of memory) on every graph above 4.7M
edges**, even with 12 cores and 96 GB.

**Extrapolation to 3×10⁹ vertices.** Even at PLL's most favourable measured density
(WikiTalk, 417 B/vertex) an exact 2-hop index is **1.25 PB**. At Skitter's density, 4.8 PB. At
Hollywood's, 32.7 PB. If you hand-wave to a 5-byte label entry and an absurdly optimistic 20
hubs/vertex you still get **300 GB** — and PLL's *measured* averages are 9–2,098, mostly ≫100 on
anything dense. Exact 2-hop labeling is not on the table at our scale by four orders of
magnitude. This is not a tuning problem.

---

## 3. What actually reaches billions: bounded-label highway cover

The only published scheme I found that has been run at our target scale is **Highway Cover
Labelling** (Farhan, Wang, Lin, McKay, *A Highly Scalable Labelling Approach for Exact Distance
Queries in Complex Networks*, EDBT 2019). Hardware: 64 AMD Opteron 6376 @ 2.30 GHz, **512 GB
RAM**, up to 64 threads.

Their largest dataset is **ClueWeb09: 2 billion vertices, 8 billion edges, max degree
599,981,958** (their Table 1). Results (Tables 2–3):

| dataset | \|V\| | \|E\| | HL build (1 thr / 64 thr) | HL index | query | ALS |
|---|---|---|---|---|---|---|
| Twitter | 42M | 1.5B | 1,380 s / 133 s | 2.8 GB | 1.424 ms | 14 |
| Friendster | 66M | 1.8B | 2,229 s / 135 s | 5.2 GB | 1.091 ms | 19 |
| uk2007 | 106M | 3.7B | 1,124 s / 110 s | 4.3 GB | 11.841 ms | 8 |
| **ClueWeb09** | **2B** | **8B** | **28,124 s / 4,236 s** | **9 GB** (4.7 GB @ 8-bit) | **0.309 ms** | **2** |

On the same runs, **PLL failed on 7 of 12 datasets** including Orkut and LiveJournal (both under
120M edges), and **IS-Label failed on every graph above 100M edges** (9 of 12). Bidirectional BFS
on Twitter took 426.949 ms and on Friendster 534.576 ms.

**The catch, and it is a big one.** Highway cover uses only 10–50 landmarks, so `ALS` is a
*constant* (2–19) — that is why the index is 9 GB instead of a petabyte. But it is therefore
**not an O(1) oracle**: the label gives an *upper bound*, and any pair not "covered" by a landmark
falls through to a **distance-bounded bidirectional BFS**. That is why query time is 0.3–11.8
**milliseconds**, not the 0.5–15.6 **microseconds** of exact PLL. Their Figure 9 (pair coverage
ratio) shows coverage near 100% on ClueWeb09 — because a web graph's top-degree landmarks are
enormous — but **very small on Friendster**, where nearly every query degenerates into search.
Scale-free web/KG topology helps here; flat social topology does not.

So the honest statement of the trade-off at 10⁹: **you can have a small index or O(1) queries,
not both.** The small-index variant is a *bounded* traversal — still qualitatively better than
unbounded 4–8-hop expansion, because the bound is proven and the search is cut off — but it is
a traversal.

---

## 4. The objection that matters most: 4–8 hops *is* the graph

Farhan & Wang (arXiv:2102.08529) Table 2 reports measured **average distance**: Twitter 3.6,
Hollywood 3.9, Orkut 4.2, Friendster 5.0, Skitter 5.1, UK 6.9, ClueWeb09 7.4, Indochina 7.7. The
EDBT paper's Figure 6 caption says the same thing — "most of pairs of vertices in these networks
have a small distance ranging from 2 to 8" — and PLL's own Figure 2c/2d shows the identical
picture on its eleven graphs.

Our brief says "4–8 hop questions in milliseconds". On a 3-billion-node small-world graph, the
**4–8-hop neighbourhood of any seed is a constant fraction of the entire graph.** A distance
oracle would faithfully return `d = 5` for essentially every pair we ask about. The set is not
bounded, the answer is not selective, and no oracle can fix that — it is a property of the data,
not of the index.

This is the single most important finding in this dive: **hop count is the wrong bounding
predicate at billion scale.** The correct bounding predicate is *relevance mass decay* — which is
exactly what Andersen–Chung–Lang local-push PPR already gives us, with its O(1/(α·ε)) work bound
independent of |V|. We should stop framing the problem as "k-hop reachability" and keep framing
it as "top-k relevance from a seed set".

---

## 5. Can a labeling scheme be made *semantic*? Measured: no

**Typed edges (label-constrained reachability, LCR).** Valstar, Fletcher & Yoshida, *Landmark
Indexing for Evaluation of Label-Constrained Reachability Queries*, SIGMOD 2017. Their Table 2
(index size in MB, indexing time in s):

| dataset | \|V\| | \|E\| | \|L\| | LI build | LI index | LI⁺ index |
|---|---|---|---|---|---|---|
| webGoogle | 875k | 5.1M | 8 | 5,887 s | 33.9 GB | 33.5 GB |
| socPokec | 1.6M | 30.6M | 8 | 9,762 s | 77.2 GB | 75.7 GB |
| **wikiLinks(fr)** | **3.0M** | **102.3M** | **8** | **24,873 s** | **98.1 GB** | **103.4 GB** |

That is **~32 KB per vertex at \|L\| = 8** — an order of magnitude worse than the *unlabeled*
exact distance index on a comparable graph (Indochina: 7.4M/194M → 22 GB → ~3 KB/vertex). Their
baselines FULL-LI and ZOU **timed out on 10 of 13 real datasets**. Their §6.3 states the mechanism
outright: the number of minimal label sets connecting a typical pair "is exponential in \|L\|
when D is large". Our KG's controlled vocabulary is ~19 predicates plus 5 structural edge types
(CLAUDE.md §13b) — i.e. **|L| ≈ 24, three times past the point where this already costs 32 KB per
vertex.** At 3B vertices that is ~98 PB. Dead.

The query side is not a rescue either. Their Table 3 gives DBFS baselines in µs and LI⁺ speedups:
wikiLinks(fr) 3,120 µs ÷ 44.54 ≈ 70 µs, socPokec 1,290 µs ÷ 10.81 ≈ 119 µs — decent, but for
**false** (unreachable) queries LI⁺'s speedup is frequently **below 1.0** (socPokec 0.25,
webGoogle 0.57, zhishihudong 6.21 but wikiLinks 0.42), i.e. the index is often *slower* than just
running the search.

**Weighted / trust-weighted edges.** PLL §6 ("Variants and Extensions") is explicit: weighted
graphs require pruned **Dijkstra** rather than BFS, and "**bit-parallel labeling cannot be used
for weighted graphs**" — which removes the 32/64-way speedup that made PLL tractable in the first
place. Directed graphs need two labels per vertex (`L_OUT`, `L_IN`) and two BFS sweeps, doubling
everything. Our edge-trust weighting (EDGE_TRUST) and typed predicates therefore land on the two
extensions the literature measures as most expensive.

**Conclusion for §5:** a semantic oracle is not available. What *is* available is an **unweighted,
untyped structural oracle used strictly as a filter**, with trust/type/PPR semantics applied to
the surviving candidate set. That separation is the design.

---

## 6. Is there a "top-k relevant nodes from a seed set" oracle?

Yes, it exists, and it is **seconds, not microseconds**. The closest analogue is **HubPPR**
(Wang et al., *Effective Indexing for Approximate Personalized PageRank*, PVLDB vol. 10 p. 205).
Measured on one Intel Xeon 2.4 GHz with **256 GB RAM**, α = 0.2, index deliberately sized at **5×
the graph** (their Table 4):

| dataset | \|V\| | \|E\| | preprocessing | index |
|---|---|---|---|---|
| Orkut | 3.1M | 117.2M | 6,500 s | 4.7 GB |
| Twitter | 41.7M | 1.5B | 41,100 s | 29.8 GB |
| **UKWeb** | **105.9M** | **3.7B** | **62,700 s** | **77.0 GB** |

Their headline top-k result: "on UKWeb dataset, which includes 3.7 billion edges, **TM-Hub can
answer the top-k PPR query with only 6 seconds** when |T| = 800". Recall is >95% on most datasets
once k ≥ 8. The competing index-based methods are worse in the way that matters: BiPPR-I "consume
an enormous amount of space, and thus are only feasible on the smaller DBLP and Web-St datasets
under 256 GB memory capacity"; BEAR-Approx's index is **400× the graph** on DBLP with >24 h
preprocessing and recall collapsing to **0.35** at |T| = 1600.

**Read this as validation of our current design.** There is no O(1) top-k-relevance oracle at
billion scale in the literature. The best indexed method costs 5× the graph in space and answers
in seconds. Our local-push ACL PPR — index-free, work bounded by 1/(α·ε) rather than by |V| — is
already competitive with the published state of the art for this specific question, and it is
*cheaper* because it stores nothing. Do not replace it with an index.

---

## 7. Which variants survive continuous updates?

Farhan & Wang, arXiv:2102.08529 (2021), single thread, Xeon W-2175 @ 2.50 GHz, 512 GB, 1,000
sampled edge insertions per graph. Their Table 1:

| dataset | IncHL⁺ update | IncFD update | IncPLL update | IncHL⁺ labels | IncPLL labels |
|---|---|---|---|---|---|
| Flickr | 0.006 ms | 0.074 ms | 1.73 ms | 34 MB | 3.69 GB |
| Hollywood | 0.031 ms | 0.101 ms | **48 ms** | 27 MB | 12.58 GB |
| Indochina | 5.443 ms | 158 ms | **2,018 ms** | 81 MB | 18.64 GB |
| IT (41M/1.2B) | 95.92 ms | 224 ms | — | 854 MB | — |
| ClueWeb09 (1.7B/7.8B) | **40.68 ms** | — | — | 163 GB (\|R\|=150) | — |

Findings that transfer directly:

- **Bounded-label schemes survive; exact 2-hop does not.** IncPLL failed on 7 of 12 datasets;
  IncFD failed on ClueWeb09. IncHL⁺ ran on all 12 including a 7.8-billion-edge graph.
- **Exact incremental labeling leaks.** The paper states plainly: "For IncPLL, the labelling
  sizes may increase because IncPLL does not remove outdated and redundant entries." An index
  that grows monotonically under a streaming write path — which ours is (§0aj) — is
  disqualifying on its own.
- **Deletions were still open.** Their conclusion: "In future, we plan to further investigate the
  effects of decremental updates." A fully dynamic follow-up exists (Farhan et al., *Efficient
  maintenance of highway cover labelling for distance queries on large dynamic graphs*, World Wide
  Web j., DOI 10.1007/s11280-023-01146-2, 2023) — **I confirmed it exists but could not retrieve
  its numbers** (Springer 303-redirects to an auth endpoint). Related: D'Angelo, D'Emidio &
  Frigioni, *Fully Dynamic 2-Hop Cover Labeling*, ACM JEA 24(1), 2019; Zeng et al., *Efficient
  Maintenance of 2-Hop Labeling Index on Dynamic Graphs*, PVLDB vol. 18 p. 2005. Numbers for
  those three: **not verified**.
- Update cost scales as O(|R| × m·d) with m = affected vertices — so it is bounded by landmark
  count, which is the knob we would control.

---

## 8. The cheap win: reachability as a boolean pre-filter

Reachability (no distance) is dramatically cheaper than distance. **O'Reach** (Hanauer, Schulz &
Trummer, SEA 2021, LIPIcs 10.4230/LIPIcs.SEA.2021.13, code at github.com/o-reach/O-Reach)
"support[s] a large portion of reachability queries in constant time using a **linear-sized**
reachability index", and reports the nice detail that cache effects can make a query faster than
a single memory access into a materialised reachability matrix. GRAIL (Yıldırım, Chaoji & Zaki,
VLDB 2010) is the classic linear-time/linear-space interval-labeling scheme; it answers
"unreachable" in constant time and falls back to search otherwise. I did **not** obtain per-graph
byte/vertex or µs figures for either (ACM returned 403; the 2023 reachability-indexing survey
arXiv:2311.03542 turned out to contain only asymptotic bounds, no measurements).

Qualitatively this is still the right shape for us: a **linear-sized, no-false-negative filter**
that kills impossible candidates before any hydration happens.

---

## 9. The reframing our hardware forces: seeks, not bytes

At 3×10⁹ nodes, nothing fits. The EDBT Table 1 convention (each edge in both adjacency lists at
8 bytes) puts ClueWeb09's 8B edges at 55 GB of raw adjacency; a 3B-node KG at our observed
density would be in the same order. **On a 24–64 GB box, the graph itself is NVMe-resident**, so
the correct metric is not index bytes but **random reads per query**.

That inverts part of the ranking above. The PLL paper anticipated it exactly: "our querying
algorithm only refers to two contiguous regions. Thus, if the index is disk resident, we can
answer queries with **two disk seeks**, which would be still much faster than an in-memory BFS."
A large-label 2-hop index is *seek-optimal*. A small-label highway cover is *byte-optimal* but
degrades into a bounded bidirectional BFS — i.e. into many scattered random reads — which on NVMe
is far worse than its RAM-resident millisecond numbers suggest.

Neither is free; the point is that the choice must be made on seek count, and I have not seen
that measurement published for either scheme. (My working assumption of ~80–100 µs per QD1 4 KB
NVMe read is **not** a citation — I did not measure it this session.)

---

## 10. Concrete recommendation for our stack

**Reject:** exact 2-hop / PLL / HHL (PB-scale index, DNF at 10⁸ edges); label-constrained
reachability over our 24-predicate vocabulary (32 KB/vertex at |L|=8, exponential in |L|);
Contraction Hierarchies and CRP (road-network techniques; CCH's own abstract — Dibbelt, Strasser
& Wagner, arXiv:1402.0402 — scopes them to "large road and game maps", and the hierarchy they
exploit does not exist in a scale-free KG; I did **not** verify road-network CH latencies this
session and will not quote any).

**Adopt (as a filter, not an answer):** a **bounded-landmark highway cover**, |R| ≈ 20–50, ALS
constant. Measured cost basis: 4.5 B/vertex on ClueWeb09 (2B/8B, 9 GB), 41–79 B/vertex on
uk2007/Friendster. Extrapolated to 3B nodes that is **~14–240 GB** — NVMe-resident, plausibly
partially RAM-cacheable. Use it for exactly two things: (a) an *upper bound* on d(anchor,
candidate) to terminate PPR/expansion early with a proof rather than a heuristic; (b) an O(1)
"is this candidate plausibly near any anchor" rejection test before hydrating a node through
LazyKG. Build cost basis: 4,236 s on 64 threads for 8B edges — but note that was on a 512 GB
machine, and **the 8-core/24-64 GB build is the unverified risk**; the construction is |R|
independent BFS sweeps, so it is streamable/externalisable, which is the thing to prototype
first.

**Keep unchanged:** local-push ACL PPR for top-k-from-seed (§6 — the indexed alternative is 5×
graph size and seconds), and the hybrid dense+BM25+RRF retrieval that already measures nDCG@10
0.846. The oracle layer should feed *candidates* into that scorer, never replace it.

**Change the framing:** stop specifying "4–8 hop" queries. On a 3B-node small-world graph the
measured mean distance is 3.6–7.7 and 2–8 hops covers essentially all pairs. Bound by relevance
mass, edge trust and topic scope — never by hop count.

---

## 11. What I could not verify (flagged, low confidence)

- Numbers for the 2023 fully-dynamic highway-cover paper (Springer auth wall), D'Angelo et al.
  JEA 2019, and Zeng et al. PVLDB 18 — existence and titles confirmed, figures **not** read.
- O'Reach / GRAIL / BFL per-graph index bytes and query µs (ACM 403; the survey arXiv:2311.03542
  contains only asymptotics).
- All Contraction Hierarchies / CRP / transit-node-routing latencies. I read only the CCH
  abstract. **No CH numbers are quoted anywhere above, deliberately.**
- PSL (Li et al., *Scaling Distance Labeling on Small-World Networks*, SIGMOD 2019, DOI
  10.1145/3299869.3319877), DH-Index (Zeng et al., PVLDB vol. 17 p. 2641) and canonical hub
  labeling (Lakhotia et al., PVLDB vol. 13 p. 492) — located but not read; these are the three
  most likely places to find a *better* build-time story than EDBT'19's, and are the obvious next
  reads.
- The ClueWeb09 "163 GB" IncHL⁺ labelling figure is at |R| = 150 landmarks (vs 20 elsewhere) and
  on a 1.7B/7.8B preprocessing of the graph rather than EDBT's 2B/8B; treat it as
  order-of-magnitude only.

## Sources

- Akiba, Iwata, Yoshida. *Fast Exact Shortest-Path Distance Queries on Large Networks by Pruned Landmark Labeling*. SIGMOD 2013. https://arxiv.org/abs/1304.4661 (PDF read: Tables 3–5, §6, §7)
- Farhan, Wang, Lin, McKay. *A Highly Scalable Labelling Approach for Exact Distance Queries in Complex Networks*. EDBT 2019. https://openproceedings.org/2019/conf/edbt/EDBT19_paper_88.pdf (Tables 1–3, §6)
- Farhan, Wang. *Efficient Maintenance of Distance Labelling for Incremental Updates in Large Dynamic Graphs*. arXiv:2102.08529, 2021. https://arxiv.org/abs/2102.08529 (Tables 1–2, §6–7)
- Valstar, Fletcher, Yoshida. *Landmark Indexing for Evaluation of Label-Constrained Reachability Queries*. SIGMOD 2017. https://gfletche.win.tue.nl/papers-final/valstar-et-al-SIGMOD2017.pdf (Tables 1–4, §6.3)
- Wang et al. *Effective Indexing for Approximate Personalized PageRank* (HubPPR). PVLDB vol. 10, p. 205. https://www.vldb.org/pvldb/vol10/p205-wang.pdf (Tables 2–4, §7)
- Hanauer, Schulz, Trummer. *O'Reach: Even Faster Reachability in Large Graphs*. SEA 2021. https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.SEA.2021.13
- Dibbelt, Strasser, Wagner. *Customizable Contraction Hierarchies*. arXiv:1402.0402, 2014. https://arxiv.org/abs/1402.0402 (abstract only)
- Cohen, Halperin, Kaplan, Zwick. *Reachability and distance queries via 2-hop labels*. SIAM J. Comput. 32(5):1338–1355, 2003 (bibliographic detail confirmed via two independent reference lists)
- Abraham, Delling, Goldberg, Werneck. *Hierarchical hub labelings for shortest paths*. ESA 2012 (measured as the DNF baseline in PLL Table 3)
- Yıldırım, Chaoji, Zaki. *GRAIL: Scalable Reachability Index for Large Graphs*. VLDB 2010. http://www.cs.rpi.edu/~zaki/PaperDir/VLDB10.pdf (located, not read)
- *Indexing Techniques for Graph Reachability Queries*. arXiv:2311.03542v2 (survey; asymptotics only, no measurements)
