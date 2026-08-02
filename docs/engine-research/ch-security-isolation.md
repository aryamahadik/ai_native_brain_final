# Security, isolation, and compliance at multi-tenant billion scale

**Embedding inversion (Vec2Text), membership inference against retrieval systems, minimal-perfect-hashing's
static-key-set limit, Kafka's log-compaction GDPR precedent, GDPR primary text, and AWS KMS/AES-NI cost
arithmetic — read for their own numbers, then applied (assumptions and arithmetic shown) to CARTOGRAPH's L0–L4
design. `WebSearch` was exhausted this session; every citation was fetched via `WebFetch` from the arXiv
abstract/HTML mirror, the regulation's own text (gdpr-info.eu), a vendor pricing page, and a published
benchmark. NIST SP 800-88's exact "Cryptographic Erase" wording could not be extracted this session — flagged
**UNVERIFIED**, not silently assumed. Everything else is **PUBLISHED** (cited), **DERIVED** (arithmetic shown),
or **PROPOSED** (this chapter's own design).

## 1. The isolation boundary is moving, and that changes what "leak" means

The production system this dissertation extends already isolates tenants by database: one ArcadeDB database
*pair* per workspace, routed by a request-scoped contextvar, **no per-row scoping** — the database boundary is
the security boundary. It is hardened (Argon2id, HttpOnly+SameSite cookies, sessions stored only as
`sha256(token)`, atomic token consumption, a per-request membership re-check, fail-closed on no-workspace), but
it has a measured ceiling: an *empty* workspace costs 97 MB, 515 files, 384 file descriptors, so
database-pair-per-tenant collapses on fd exhaustion at roughly **2,730 tenants**, independent of node count
(this project's own measurement).

That number is not a footnote. **DERIVED:** at 3×10⁹ nodes, using this project's own sizing example (a
1 M-node tenant costs 27.6 MB in the L4 CSR representation), the corpus divides into
**3×10⁹ ÷ 1×10⁶ ≈ 3,000 tenants** at that average size — almost exactly on the measured 2,730-tenant collapse
point. The isolation redesign (namespace-per-tenant over a shared tiered store, tenant id as a physical object
key rather than a database) is forced by the same arithmetic driving everything else in this design.

That move also changes the audit story. "Tenant A cannot read tenant B's data" is trivial to prove to a SOC 2
auditor when the boundary is a database (separate files, separate process memory, separate fds). It is not
trivial when the boundary is a byte range inside one shared, 4 KB-paged CSR artifact served by one long-running
process holding many tenants' topology co-resident in one address space. The evidence shifts from "show me the
database ACLs" to "prove by construction that no input can make the tenant-id-to-offset code read outside its
extent." That code path is the highest-value attack surface identified here, addressed before anything
ML-shaped.

## 2. Cross-tenant leakage vectors

**2.1 Confused-deputy failure in the ranged GET — the realistic one for this architecture.** L4's efficiency
case rests on shipping "a tenant's whole CSR in one ranged GET." Once tenant boundaries are enforced by
application code rather than by a separate `open()` call, a single off-by-one in the extent-length computation,
a signed/unsigned wraparound in the ordinal-to-offset arithmetic, or an MPH-derived id from tenant A's delta
level colliding with tenant B's id space after a partial rebuild, becomes a **direct cross-tenant read**, not a
crash. **PROPOSED:** every MPH-ordinal dereference should pass through a checked base+extent register, computed
once per request from the resolved tenant id and never trusted from the request payload, fuzzed specifically
for boundary-adjacent ids after every rebuild — a memory-safety problem before it is a cryptography problem.

**2.2 A shared ANN structure amplifies exactly the mechanism ACORN measures.** ACORN (Patel, Guestrin, Kraft,
Zaharia; read from the primary PDF) is a correctness/performance paper about predicate filtering over
HNSW-family graphs, but its mechanism is on point: a graph built without knowledge of a predicate must expand
its search scope to compensate for candidates it cannot see, because post-filtering a selective predicate is
expensive. **DERIVED from that mechanism, not claimed by the paper:** if L1's centroid pyramid were ever pooled
across tenants — tenancy implemented as a predicate filtered post-hoc over one shared graph, rather than as
L4's physical namespace — then tenant A's retrieval quality would depend on tenant B's vectors as waypoints,
and the cost signature (latency, search-scope expansion) would leak the relative size and clustering of other
tenants' corpora as a timing side channel. L4 avoids this only if the commitment is honored at every level:
**the centroid pyramid must be built per-namespace, never pooled**, or ACORN's own cost mechanism turns from a
latency tax into a leak.

**2.3 Embedding inversion makes "full-precision vector co-located in the same 4 KB sector" a liability.**
Morris, Kuleshov, Shmatikov, Rush, "Text Embeddings Reveal (Almost) As Much As Text" (arXiv:2310.06816, EMNLP
2023): a multi-step iterative correction-and-re-embed method (Vec2Text) recovers **92% of 32-token inputs
exactly** from the embedding vector alone, and separately recovers full names from clinical-note embeddings.
Zhuang, Koopman, Chu, Zuccon (arXiv:2402.12784) measured it per-model: GTR-base **94.0% exact match / 97.9
BLEU**; DPR variants **43.0–64.4% exact match**; **product quantization collapses this to 0.0% exact match /
2.2–2.5 BLEU** — aggressive lossy compression is itself a strong inversion defense, essentially by accident.
L1's own full-precision vector, co-located for reranking, is the single most information-dense object
CARTOGRAPH stores per node; if §2.1's failure mode ever exposes it across a tenant boundary, the exposure is a
near-verbatim reconstruction of the source text, not "some numbers."

**2.4 Membership inference against the L3 evidence pack.** L3 hands an LLM a bounded, retrieved evidence pack
for synthesis — the exact surface Liu et al. measured in "Is My Data in Your Retrieval Database? Membership
Inference Attacks Against RAG" (arXiv:2405.20446): a crafted prompt determines whether a document is present in
the retrieval corpus at **average AUC-ROC 0.80 black-box / 0.90 gray-box**, peaking at **0.99**. This needs no
bug in the isolation code — only ordinary API access to a synthesis endpoint sharing a model, cache, or
prompt log with another tenant's evidence pack — and it directly answers the question a GDPR Article 15 request
or a competitor would want answered: "was my data used here."

**2.5 Side channels, briefly.** Shared NVMe/page cache: a large tenant's working set can evict a co-tenant's
hot pages purely by querying (availability, not confidentiality, but real given the design's shared io_uring
path). Ranged-GET transfer time leaks a coarse population-size signal to a co-tenant observing latency — weak,
listed for completeness, not treated as load-bearing here.

## 3. Per-tenant encryption, and what it actually costs

Standard shape: envelope encryption, a per-tenant KEK in a KMS/HSM wrapping DEKs that do the real work locally.
AWS KMS pricing (fetched directly): **$1/key/month** per key, **$0.03/10,000 requests**
(Encrypt/Decrypt/GenerateDataKey), 20,000 free requests/month/account.

**DERIVED:** 3,000 tenant KEKs cost **3,000 × $1 = $3,000/month** — negligible next to the RAM/NVMe budget this
dissertation otherwise optimizes in dollars-per-billion-nodes. The request cost matters only if the design is
naive: KMS should be called *only* to unwrap a cached KEK, never per page. **Illustrative:** re-fetching every
tenant's KEK hourly is 3,000 × 24 × 30 ≈ **2.16M requests/month ≈ $6.48/month** — cheap, provided KMS-on-
cache-miss-only is a hard architectural rule. The actual per-page decrypt is local AES-256-GCM: **2,957 MB/s
per core** with AES-NI on an Intel Xeon Gold 5412U (calomel.org benchmark, fetched directly) — a full L3
evidence pack decrypts in low single-digit microseconds, immaterial against a sub-100ms retrieval budget.

The real cost is structural: AEAD ciphertext expands by 28 bytes (12-byte nonce + 16-byte GCM tag) per
encrypted unit. L0's I/O design depends on 4–8 KB physically-aligned pages; wrapping each page in GCM either
breaks that alignment or forces one authenticated unit per page — fine for tenant-level confidentiality, but,
as §4 shows, the wrong granularity for deletion. The classical alternative for whole-page encryption is XTS
(BitLocker, LUKS): unauthenticated, length-preserving, but it buys uniform page confidentiality, not
independent per-record revocability. Page-aligned XTS versus record-level AEAD is exactly the fork the
deletion problem forces a decision on.

## 4. Deletion in an immutable artifact — the hard part

**4.1 Why the structures resist it.** Elias-Fano is a monotone, cumulative gap encoding: deleting one element
mid-sequence changes every subsequent gap, so it is a re-encode of everything after that point, not an
in-place op. Minimal perfect hashing is worse in a different way. Lehmann, Mueller, Pagh, Pibiri, Sanders,
Vigna, Walzer, "Modern Minimal Perfect Hashing: A Survey" (arXiv:2506.06536, read from the primary PDF): MPHFs
are framed from the first paragraph around a *fixed* set ("when the key set is static, a perfect hash function
can be used to directly index the hash table"), and its "Further Applications" section is explicit about
change: in router flow-lookup tables, "partially dynamic PHFs get rebuilt only if they change too much" — the
field's accepted answer is periodic rebuild, not incremental repair — and it separately notes genuinely
incremental retrieval structures are "not based on perfect hashing" at all. L0's `u64` ordinals are exactly
MPH-mapped. This is the field's own published position: the structures chosen for compression cannot forget
one element without touching the whole artifact.

**4.2 A published, converged-on precedent.** Kafka's log compaction is the closest analog to "immutable base +
delta." A delete is a tombstone; Confluent's documentation (fetched directly): the tombstone is retained for
`delete.retention.ms`, **default 24 hours**, after which it is merely *eligible* for removal — "this
compaction deadline is not a hard guarantee since it is still subjected to the availability of log cleaner
threads." Confluent's own GDPR blog (fetched directly) treats that timing as insufficient alone and cites the
field's actual answer (Daniel Lebrero's approach): encrypt PII fields per-subject with individual keys in a
separate compacted topic, so "only the encryption key has to be deleted" — tombstone-and-wait becomes physical
hygiene, not the compliance action. CARTOGRAPH's base+delta shape arrives at the same fork every append-only
log at this scale reaches, and the industry's converged answer is crypto-shredding.

**4.3 The regulatory clock.** GDPR Article 17(1) (gdpr-info.eu, fetched verbatim): erasure "without undue
delay." Article 12(3): controllers must act "within one month of receipt... extended by two further months
where necessary" — a ~3-month statutory ceiling to *act and inform*, read by regulators as materially tighter
than that backstop in the ordinary case. "Erasure" is a legal effect (data rendered inaccessible / no longer
processed), not necessarily an instruction to zero specific bytes by a specific hour — the gap crypto-shredding
fills. Several independent secondary sources (fetched) describe crypto-shredding as recognized by the EDPB, UK
ICO, and French CNIL; **I could not pull that primary guidance text this session — flagged UNVERIFIED at the
primary-source level.** NIST SP 800-88 is widely characterized as recognizing "Cryptographic Erase" under its
*Purge* sanitization category; two attempts to fetch the primary PDF returned corrupted text — **its exact
conditions are UNVERIFIED here** and should not be quoted as confirmed.

**4.4 What this costs, quantified.** The naive fix — independently key and authenticate *every node* — is
computable, and it is worse than it looks. **DERIVED:** 3×10⁹ nodes × 28 bytes AEAD overhead = **84 GB**,
larger than the entire 26 GB compressed topology this design fits in RAM — a **3.2× blowup** over the topology
budget it would sit beside. It cannot be the default. **PROPOSED** (a synergy the KG schema already provides,
not a new mechanism): CARTOGRAPH's entity vocabulary already types nodes as `person`, `customer`, and others —
exactly what GDPR calls personal data. Only nodes of those types, plus `Signal` nodes reachable from them by a
`MENTIONS`/`SHARED_ENTITY` edge, need an independent per-subject DEK; the rest stays under coarser tenant/shard
page encryption, paying none of the 84 GB. Finding that reachable set reuses existing infrastructure: this
project's own measurement shows L2's local push staying flat at **29,411 pushes (4.4% of the theoretical
bound)** as the corpus scaled 11×, projecting to roughly **81,000 nodes touched at 3×10⁹ (0.0027% of the
corpus)** — enumerating "everything connected to this person" for an erasure request is an L2 traversal, not a
full-corpus scan. Two rules follow directly from §2.3's numbers: (a) **the embedding vector must live inside
the same erasure boundary as the text it was computed from** — Vec2Text's 92% exact-match recovery means a
shredded payload with an independently-readable vector has not actually been erased; and (b) a **roaring-bitmap
tombstone of dead node ids, consulted at every read**, is the immediate compliance action (parallel to Kafka's
tombstone), independent of when key destruction or the next physical rebuild happens. Physical bytes persist
until the next base rebuild; that cadence is therefore, for the first time in this design, an explicit
compliance-relevant operating parameter — bounded materially under the ~1–3 month ceiling (weekly or better is
proposed as the working target, not measured), monitored like a p99 SLA, and reported as audit evidence
alongside the tombstone bitmap and key-destruction log.

## 5. Audit trails pull in the opposite direction

SOC 2's logical-access/monitoring criteria expect durable, tamper-evident logs; one compliance-tooling source
(fetched, not an AICPA primary text) cites a common operational default of **15-month** retention. Such a log
necessarily names who accessed what — if it names a data subject rather than a pseudonym, it is itself personal
data subject to the same Article 17 duty. The fix needs no new mechanism: an audit record should reference the
subject's **DEK identifier and a content hash**, never the raw payload. The moment that DEK is destroyed for an
erasure request, the log's reference to that subject becomes unintelligible in the same crypto-shredding sense
as the underlying record — the log keeps its evidentiary value (who did what, when, provably unmodified)
without independently holding personal data that outlives the erasure it helps prove happened.

## 6. What the immutable-artifact design costs, directly

Versus a mutable row store, this design gives up: (1) **instant sub-tenant erasure** — Pinecone's documentation
(fetched directly) advertises namespace deletion as "lightweight and almost instant," and L4 gives CARTOGRAPH
the identical property *at tenant granularity*, but that says nothing about erasing one person's data inside a
live tenant's namespace, the harder and more common request. (2) A **mandatory, selective per-subject AEAD
layer** the corpus did not otherwise need, sized to avoid the naive 84 GB/3.2× blowup. (3) A **new operating
parameter** — bounded base-rebuild cadence — that must be designed, monitored, and reported as compliance
evidence, where a mutable store has no equivalent (it can just delete the row). (4) A **pseudonymized audit
design**, so the record-of-access does not itself become an un-erasable copy of the thing it audits. (5),
honestly, **residual physical bytes**: between key destruction and the next base rebuild, unintelligible
ciphertext remains on NVMe — an accepted, documented compromise under crypto-shredding/log-compaction
precedent, but only if the rebuild-cadence SLA in §4.4 is actually met and audited.

## Honest limits

§2's ML-side attacks (Vec2Text, the RAG membership-inference numbers) were not measured against CARTOGRAPH's
own MRL-64 int8 centroids or Extended RaBitQ 4–5 bit postings — they are published numbers against
full-precision dense embeddings and generic RAG, cited to establish the threat class and rough magnitude;
this system's specific exposure is open work. EDPB/ICO/CNIL recognition of crypto-shredding and NIST SP
800-88's exact conditions are corroborated only at the secondary-source level this session (two direct PDF
attempts on SP 800-88 failed) and need primary-text re-verification before use in an actual compliance filing.
The 84 GB/3.2× figure is a worst-case bound ruling out the naive uniform design, not the proposed selective
scheme's actual overhead — that depends on the fraction of nodes typed `person`/`customer` in a real corpus, an
open measurement. §2.1's confused-deputy risk is this chapter's own threat-model reasoning (PROPOSED), not
drawn from a disclosed vector-database breach; none was found. The 15-month SOC 2 figure and CC6/CC7 framing
are general characterization plus one compliance blog, not the AICPA Trust Services Criteria text itself.
