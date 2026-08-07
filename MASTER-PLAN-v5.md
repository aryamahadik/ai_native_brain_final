# Vernais KG — Master Plan v5
## What we are building, what we claim, what we concede, and what would prove us wrong

**Status:** five research passes, the pass-5 integration simulation, the pass-6 self-audit, **and
passes 7 through 12.**
Pass 1 (17 modules) · pass 2 (9) · pass 3 (11 audit) · pass 4 (10 gap-closing) ·
pass 5 (`PASS5-00-INTEGRATION-SIMULATION.md` — 21 findings, 6 blocking) · pass 6 (self-audit, 8
findings) · **pass 7 (external read — 7 repairs, §0.4)** · ⭐ **pass 8 (the 8 open rows — 7 closed, 1
closed by half, §0.6)** · ⭐⭐ **pass 9 (the owner's reading — five findings, one class, §0.7)** ·
⭐ **pass 10 (self-audit of pass 9 — seven findings, §0.8)** ·
⭐⭐ **pass 11 (the last uncovered path to a confident-wrong answer, §0.9)** ·
⛔ **pass 12 (external review of 9–11 — two real defects in P11-1, §0.10).**

⭐⭐ **Every specification conflict any pass has found is now closed.** ⛔ **Read §14 before treating that
as good news** — it is the list of nine things no further editing can fix, and the first is that **not
one number in this document has been measured on our data.**

⭐ **Pass 9 is the first finding that came from the owner rather than from a reader auditing the text**,
and it found a whole class the eight prior passes missed — **not a contradiction, an *absence*.** That
is the more interesting kind of defect, and §0.7 says why the audit method could not have surfaced it.

**This file supersedes `Final MASTER-PLAN-v4.md`.** v1, v2, v3 **and v4** are retained unedited so
every change can be argued on its own. **Do not edit them.** ⭐ **v4 was frozen by its first external
reading, exactly as §0.3 said it would be** — which is why these repairs are here and not in it.

⚠️ **What pass 7 was, precisely.** An **agent** read v4 end to end and returned findings. That is a
genuine outside reading and it found seven things; **it is not the independent *human* review §8.9
asks for, and it does not discharge it.** Treat this as pass 7, not as the end of the sequence.

**What remains is building — plus eleven measurements that need no engineering (§7 Phase 0.5) and the
experiments in §9.**

> ⚠️ **Read §0.2 and §0.5 first.** Pass 5 surfaced six decisions that were properly the owner's; they
> were decided on instruction and each is listed with the alternative it displaced. ⭐ **Pass 7 surfaced
> one more — and did *not* decide it (§0.5).** Nothing else in this plan was decided by anyone but the
> research.

⭐ **On this version's structure.** v4 replaced v3's ledger with its own. **v5 does not:** §0.1–§0.3 are
retained verbatim because the body still cites `F-*` and `P6-*` by name, and deleting the key would
orphan forty-odd references. **§0.4 is the new ledger.** Pass 7's findings are `R-*`.

---

# 0. What passes 5, 6, 7, 8 and 9 changed

## 0.0 ⭐ The one-paragraph summary of pass 7

**Nothing pass 7 found is architectural.** The two-semiring split, the templated renderer, the receipt
rule, the LLM policy and the invariant set all survive unchanged in kind. **All seven repairs sit
*below* the architecture** — they are cost models, mechanization, and one calibration corpus. That is
the finding: v4's remaining risk was never in what it decided, it was in the four places it decided
something and then costed it with a number nobody had. ⚠️ **Three of the seven repairs introduce new
holes of their own, and each is stated where it occurs rather than left for pass 8.**

## 0.1 The pass-5 repair ledger

| # | Finding | Repair | § |
|---|---|---|---|
| **F-1** | ⛔ **The plan used two confidence semirings** — Viterbi in §3.1, Gödel in §4.5 — and B4 asserted they were the same object. `0.8×0.8=0.64` vs `min(0.8,0.8)=0.8`. It **silently voided conformal calibration** | ⭐⭐ **Viterbi is named the confidence semiring. Gödel is named the enumeration semiring.** One polynomial, two labelled homomorphisms, one traversal | §2.2, §3.1, §4.2 |
| **F-2** | ⭐ **Gödel's `⊗` is idempotent ⇒ MultiDijkstra applies.** C2 §1.2 checked only Viterbi and tropical. But `min` has **no depth decay**, so Gödel cannot close the residual gap | ⭐ Each semiring does the job only it can. MultiDijkstra becomes the **path**-shape evidence algorithm, ⚠️ **gated on one primary read** | §2.2, §4.6 |
| **F-3** | `1 ⊕ a = 1` ⇎ `a ⊕ a⊗b = a` without distributivity — which the **learned channel lacks** | Absorption's **minimality is a provenance-channel property only**. Stated, and made invariant 35 | §2.2, §6 |
| **F-4** | ⛔ **The answer renderer read attacker-controllable spans**, so §2.4's *"none reads attacker-controllable text"* was false about the only generative model in the path | ⭐⭐ **The renderer is templated.** No generative model remains in the production path. §2.4 becomes true | §4.11, §5 |
| **F-5** | ⛔ Invariant 26 (*"confidence may never decrease"*) was unscoped and **forbade the retraction §3.3 requires** | Scoped to **within one emission sequence**. Across panes a decrease is **mandatory** when the derivation weakens | §6 |
| **F-6** | ⛔ **Erasure can manufacture a false negative claim** — crypto-shred the counterexample and closed-world negation derives it, with a valid receipt | Completeness derivations **abstain over tombstones**. Reason code 7 re-scoped. Seed operator 13 | §3.6, §3.10, §4.7, §9.3 |
| **F-7** | Invariant 18 named abstention codes; **`verify` outcomes, the diff stream and latency leak the same thing** | Generalized to **status, outcome class, error type and latency** | §6 |
| **F-8** | **Shared rule bodies are a schema side channel** — the *set* of bodies is tenant-derived, and A5's induced relations are not vendor-shared | Bodies cross **only if every relation is vendor-declared.** Machine-checkable, same CI test as invariant 9 | §3.8, §6 |
| **F-9** | **Streaming defeats C11's uniform-response tenancy fix** — pass 3 wrote it against request/response, pass 4 made it streamed | ⭐ **Scope resolves at submit time**, before any traversal | §4.9, §5 |
| **F-10** | **A6 enforced temporal ordering over A3's partial order**, where the constraint is satisfiable-but-not-entailed | Fires **only on disjoint intervals**. Overlap raises reason code 1 | §3.6 |
| **F-11** | `POST /receipts/verify` is an **amplification primitive** — a cheap POST triggers a read-path derivation | Authenticated, rate-limited per receipt and principal, **queued** | §4.9 |
| **F-12** | ⚠️ **The claim ledger puts the read path on the write path, unbounded.** Cluster split intersects every claim by construction. In no scale backlog | ⭐ **A three-way re-derivation trigger** (antichain for withdrawals; scope, version-pin and tombstone tests for the rest), plus an active-set boundary; splits **invalidate**, not re-derive. ⛔ **Self-corrected — the first draft used the antichain alone and would have gone silent on backfill** | §3.3, §8.3 |
| **F-13** | **Type-system churn silently invalidates B7's Hawkes model** — `K²` functions indexed by a type system that no longer exists | Type promotion **gates on causal re-estimation**, or B7 abstains for affected types. Type splits enter the migration catalog | §3.7, §4.7 |
| **F-14** | ⛔ **"Hub quarantine" named two mechanisms and only one was built.** ER purity is write-time; treewidth, recall and latency are read-time and specified nowhere | Split into **ER hub veto** (built) and **traversal degree cap** (to design). Three of four claimed payoffs depend on the second | §3.2, §3.7, §4.5 |
| **F-15** | ⛔ **Search completeness was false as written** — A\*Net prunes *before* the frontier forms — and it ships inside a customer-verifiable receipt | Renamed **`explored_completeness`**, restated over the visited frontier, with the pruning budget in the same field | §4.2, §4.9 |
| **F-16** | Invariant 27 (*"no path-free model serves the read path"*) would fail **BLINK, the NLI gate and Neural Logical Indices** | Reworded to **authority**, which is A1 §0.3's original rule | §6 |
| **F-17** | **Multi-seed score combination is undefined on the learned channel**, and every investigation is multi-seed | Max over passes, recorded as a **labelled non-semiring operation** | §4.5 |
| **F-18** | **`bound` is displayed as a confidence and is not the calibrated object** — conformal was calibrated on converged answers | ⭐ **Calibrated per emission index** | §3.1, §4.2 |
| **F-19** | **Performativity control has structurally incomplete coverage**, and partial correction is worse than none | `system_recommended` is a **lower bound on contamination**, not a partition. Delivery-window contamination added | §4.10 |
| **F-20** | ⚠️ **Where rules fire was unspecified** — and it decides whether the recall floor is needed | ⭐ **Rules fire over the full graph.** They are a **degree-blind second derivation source** | §4.4, §4.5 |
| **F-21** | **Degraded extraction is not re-executable** — the receipt recorded `(extractor, version)` but not which of two extractions produced the span | `source_signal_id` gains **`mode`** | §3.9 |
| **C-12** | Absorption ⇒ acyclicity is a property of the **result**, not of the data structure | A **cycle-elimination pass** is budgeted before k-best parsing. Absorption's 7th payoff is real, not free | §2.2, §4.6 |

## 0.2 ⚠️ The six decisions made on the owner's behalf

Pass 5 flagged these as the owner's. They were decided on instruction. **Each is listed with what it
displaced — reverse any of them in one edit.**

| # | Decision taken | What it displaced | Reverse if |
|---|---|---|---|
| 1 | ⭐⭐ **Viterbi = confidence. Gödel = enumeration.** | Naming one semiring for everything, or leaving it implicit | You want a single number end to end and will accept losing either the closing bound or MultiDijkstra |
| 2 | ⭐ **`explored_completeness`**, stated over the visited frontier | Keeping the stronger wording | Never. The stronger wording is false and it ships in a signed artifact |
| 3 | ⭐⭐ **Template the renderer** | A generative renderer over `system-derived` fields only (option 2), or the status quo (closed) | The templated copy is unacceptable in the demo. **Option 2 is the fallback; the status quo is not** |
| 4 | **Invariant 26 scoped to one emission sequence** | Leaving it global | Never. Global forbids honest retraction |
| 5 | ⭐ **Rules fire over the full graph** | Firing over the A\*Net-visited subgraph | Full-graph rule firing measures too slow — then the degree-stratified budget in §4.5 becomes load-bearing again |
| 6 | **Hub quarantine split in two** | Continuing to treat it as one lever | Never. They are different operations with opposite requirements |

⚠️ **Decision 1 carries one unverified precondition.** MultiDijkstra's availability in Gödel rests on
EDBT'21 Table 1 *as quoted in A1 §5* — that ⊗-idempotence is its **only** extra requirement. The
arithmetic of `min` is certain; that reading is not. **§7 Phase 0.5 test 8 is the check, and Eppstein
remains the fallback until it passes.** Nothing else in the decision depends on it: the
Viterbi/Gödel split stands either way.

## 0.3 ⭐ The pass-6 self-audit — checking the repairs against each other

§8.9 warned that **v4's nine new invariants had never been checked pairwise against the original 34 or
against each other**, and that the two residuals visible on a ten-minute re-read would not be the last.
**That audit was then run.** Eight further findings, **two of them conflicts between invariants this
version itself introduced.**

| # | Finding | Repair | § |
|---|---|---|---|
| **P6-1** | ⛔ **Invariant 39 contradicts invariant 33.** Gating rule-body sharing on *"every relation is **vendor-declared**"* requires the reasoning layer to know **which vendor** a relation came from. **Invariant 33 forbids exactly that** | ⭐ The gate tests A5's existing **`source_kind == declared` boolean**, never a vendor identity. **Machinery A5 already specified; no vendor name enters the reasoning layer** | §3.8, §6 |
| **P6-2** | ⛔ **Invariant 38 contradicts invariants 18 and 19.** *"Abstain **or state the erasure**"* — but **stating an erasure confirms a record existed**, which is precisely what 19 forbids for scopes and 18 forbids across the tenancy boundary | ⭐ The receipt states **that the completeness region contains an erasure, never which record or scope.** An out-of-scope tombstone returns the **uniform response** (18), never a reason code | §3.6, §3.10, §6 |
| **P6-3** | ⚠️ **§5's inherited permission table contradicts invariant 40.** It permitted generative **intent classification** and generative **entity linking as candidate generator** — both read the **tenant-authored question**, which invariant 40 now forbids | ⭐ **B1 is encoder-only, stated**: intent classifier + BLINK bi-encoder/cross-encoder, both BERT. This is what B1 §1 always specified; §5 simply never caught up | §4.1, §5 |
| **P6-4** | ⚠️ **Invariant 21 does not say which reading the score-gap compares against.** Against the Gödel enumeration it measures something else entirely | The gap is **learned score vs the Viterbi `bound`**. Stated | §6 |
| **P6-5** | ⚠️ **Invariants 12, 29 and 42 are three gates on one promotion** and nothing says they compose | Promotion requires **all three**: compatibility class, churn gate, and causal re-estimation | §3.7, §6 |
| **P6-6** | ⚠️ **Invariant 43's stale-marking does not notify the action log**, so an action taken on a claim later retracted is not traceable — which invariant 31 and seed operator 8 both assume | Stale-marking **notifies the intervention log**; affected actions are enumerable | §3.3, §4.10 |
| **P6-7** | ⚠️ **B7's confounder-proposal niche has no stated input restriction** under invariant 40 | It reads **event *type* names only** — structural, tier 1. Never instance data, and per P2-B7 it stays **blind to the suspected cause** | §2.4 |
| **P6-8** | Invariant 1's compressed wording still names Gödel only as the fuzzy-logic choice | Superseded by invariant 35, which gives Gödel its second job | §6 |
| ⭐ **P6-A** | **The two residuals from §8.9, fixed.** WSMS responsibility was computed over a **Gödel**-selected set while confidence was **Viterbi** — two derivation sets shown side by side | ⭐⭐ **One selected derivation set. Three readings of it** (§4.6). New invariant 44 | §3.1, §4.6, §6 |
| ⭐ **P6-B** | §4.11 abstained into **reason code 2** (*ambiguous question*) when no template matched — but an unrenderable **finding** is not an ambiguous **question** | ⭐ **Not an abstention at all.** The derivation succeeded; only the narration failed. **Structured fallback**, flagged `unrendered`. No code is consumed | §4.11 |

⚠️ **On the versioning convention.** Those edits were made **in v4 rather than in a new v5**, on the
grounds that *"the first external reading of v4 freezes it."* ⭐ **That reading has now happened, so v4
is frozen and this is v5.** The rule worked as written.

⛔ **And the §8.9 warning is not retired by this.** A self-audit finds what its author's blind spots
allow. It found two invariant-vs-invariant conflicts in ninety minutes; an independent pass would find
more. ⭐ **Pass 7 found seven, and three of the four it went looking for were exactly where §8.3 said
they would be — which is the good news about §8.3, not about v4.**

## 0.4 ⭐ The pass-7 repair ledger

**All seven are cost-model, mechanization or corpus repairs. None changes an architectural decision.**

| # | Finding | Repair | § |
|---|---|---|---|
| **R-1** | ⛔ **The claim ledger still re-derives eagerly for two of five correction classes**, and §8.3 rates its steady-state cost *"plausibly the largest unproven item."* v4's own mitigation only skips *withdrawals outside the support*, while **backfill is the steady state and uses a coarse scope test that over-triggers** | ⭐⭐ **Lazy by default, universally. Nothing re-derives eagerly, ever.** Every class marks stale; derivation happens on next access. The three-way classifier survives — it now decides **what to mark, not what to run.** ⚠️ **Two holes this opens are repaired in place:** erasure's legal clock, and the action gate on a never-accessed stale claim | §3.3, §4.10, §6 |
| **R-2** | ⛔ **Full-graph rule firing — v4's self-declared "weakest load-bearing assertion."** A ≤3-atom body over 10⁷ nodes is a multi-way join at query time, it is the recall floor **and** on the critical path, and the cost model is unestablished | ⭐⭐ **Materialize firings incrementally at write time.** Query-time firing becomes an index read over materialized heads — the thing v4's first draft *claimed* it was, now made true by construction. ⭐ **Standard IVM, and its cost profile matches §3.3's correction profile exactly** (semi-naive on additions, DRed on withdrawals). Degree-blindness is preserved, so the recall floor holds | §4.3, §4.4, §4.5 |
| **R-3** | ⛔ **The traversal degree cap was named, budgeted against twice, and never specified.** Three payoffs and two budgets waiting on a mechanism with no design | ⭐ **Designed: reachable-but-not-expandable, with a per-tenant degree threshold θ and an incident-edge expansion budget b.** ⚠️ **And a defect v4 could not have: the cap changes `explored_completeness`, so θ and b must be pinned in the receipt** or invariant 11 fails and re-execution stops being three-way | §3.7, §4.2, §4.3, §6 |
| **R-4** | ⛔ **Per-emission-index conformal is statistically dead at `n ≈ 30–70`.** Eight-ish strata over ~50 postmortems is ~6 samples each. **"Honest confidence" is a headline claim in §1.1 resting on it** | ⭐⭐ **The calibration corpus becomes §9.3's adversarial seeds**, which are derived from real postmortems and generated at volume. Real postmortems move from *calibration* set to *coverage-validation* set, which is the correct split. ⚠️ **Circularity repaired in place: calibration and scoring use disjoint operator families**, fixed in advance | §3.1, §4.8, §6, §9.3 |
| **R-5** | ⚠️ **Seven invariants are unmechanized** (§6.1) and nothing stops an eighth. **An invariant that is not a test is a comment**, and this program has 48 of them | ⭐ **Each of the seven gets a named check, a location and a failure mode** (§6.1 rewritten). ⭐⭐ **Plus the meta-fix: no invariant may be added without a mechanization row** — invariant 48, and it is the one that stops §6.1 regrowing | §6.1 |
| **R-6** | ⚠️ **§8.8 identified the shared-word failure mode, named five instances, and prescribed a glossary — which was never written.** Three severe pass-5 findings came from this | ⭐ **The glossary is written (§13), fourteen terms**, plus the commit-time rule. ⭐ *"Hub quarantine"* is **retired as a term**, not just split | §8.8, §13 |
| **R-7** | ⚠️ **§8.9's three ⛔ rows were still unchecked**, and one of them — *"a rule firing outside an asserted-complete region"* — **is made more pressing by R-2**, because materialized firings persist | ⭐ **Carried forward explicitly rather than closed.** R-2 adds a fourth: **a materialized firing whose support was erased is a stored derived fact with no support** (§3.10). ⛔ **The independent human review is now a numbered action** (§10) | §3.10, §8.9, §10 |

⭐ **What pass 7 checked and did *not* find fault with**, stated so the absence is not mistaken for
oversight: the Viterbi/Gödel split and invariant 44 (arithmetic, and correct); the templated renderer
and invariant 40; the receipt rule as method oracle; the eight reason codes; the three-tier LLM policy;
the concessions in §1.3. ⚠️ **§1.2's scoreboard was not independently verified** — it rests on vendor
behaviour nobody in this document has tested.

## 0.5 ⚠️ The decision pass 7 surfaced and did **not** take

| Decision | Why it is now forced | Whose it is |
|---|---|---|
| ⭐ **§11.1 decision 4 — "stand up adversarial seeding now?"** | ⛔ **R-4 makes seeding the calibration corpus.** Calibration is Phase 1; seeding was scheduled Phase 5. **The answer can no longer be "later" without also reverting R-4 and accepting `n ≈ 30–70` stratified eight ways** | **Yours.** Pass 7 states the consequence and stops there |

⭐ **This is the one thing v4's §0.2 precedent would have permitted deciding, and pass 7 declined.** Six
decisions were already taken on the owner's behalf; a seventh, taken by a different reader in a
different pass, is how a plan stops being the owner's.

## 0.6 ⭐⭐ Pass 8 — the eight open rows, closed

> ### §8.9 carried four rows forward and §8.10 opened four more. **All eight are specification questions, so all eight are answerable by reasoning.** Seven close. One closes by half, and the other half is a measurement.

⭐ **On the versioning convention, again.** These edits are **in v5**, by the §0.3 precedent: v5 has
been read only by its author and the pass-7 agent, in one session, and nobody has argued against it.
**The first external reading of v5 freezes it.**

| # | Open row | ⭐ Resolution | § |
|---|---|---|---|
| **R8-1** | ⛔ **R-1 × invariant 26.** A stale claim re-derives on access. If the user sees the stale `bound` and then a lower one, that is a decrease **inside what feels like one interaction**, which 26 forbids | ⭐ **A stale claim is never displayed with its stale bound.** Access **resolves staleness before the first emission**, and what is emitted is a **new pane from emission index 0**. The old bound survives as labelled history. ⭐ **26 was already correct across panes; the defect was that v5 never said when the pane boundary falls.** Invariant 49 | §3.3, §6 |
| **R8-2** | ⛔ **R-2 × A6.** May a rule fire outside an asserted-complete region? §3.6 forbids *mining* there and is silent on *firing* — and R-2 made firings **persist** | ⭐ **Split by body, because the two halves have different requirements.** A body with a **negated atom** is a closed-world derivation and fires **only inside a complete region**. A **purely positive** body fires **anywhere** — provenance soundness never needed completeness. ⚠️ **The other half does not close: the *mined confidence* is a statistic over the mining region**, so a head grounded outside it carries an extrapolated number. **Heads are tagged with the completeness class of their grounding, and whether confidence transfers is a §4.8 measurement, not a claim.** Invariant 50 | §3.6, §4.4, §6 |
| **R8-3** | ⛔ **R-2 × the migration catalog.** What does a type split do to a materialized head? | ⭐⭐ **It generalizes the erasure sweep into one invalidation sweep with four triggers** — erasure, type split, cluster split, signal withdrawal — **all dirtying heads by the same index lookup.** ⭐ **This is a better object than the four separate mechanisms it replaces**, and it is why the row was worth chasing. Invariant 51 | §3.7, §3.10, §6 |
| **R8-4** | ⚠️ **R-3 × WSMS.** Responsibility over a truncated frontier | ⭐ **Not a conflict — a scoping omission.** Invariant 44 already makes confidence, evidence and responsibility **readings of one selected set**, so the cap narrows all three identically and cannot desynchronize them. **Responsibility inherits the frontier scope and is labelled with the same `traversal_params`** | §3.1, §4.6 |
| **R8-5** | ⚠️ **R-4 × §9.5.** The score-gap validation draws from the same seed pool conformal was fitted on | ⭐ **§9.5 draws from the scoring family only.** ⛔ **A gap measured against a bound fitted on the same cases would look well-behaved for the wrong reason.** No third family needed — invariant 47 extended | §9.5, §6 |
| **R8-6** | ⚠️ **Invariant 44 never checked against the other 43** (open since pass 6, which created it) | ⭐ **Checked. No conflicts, two things worth stating**: (a) 44 vs **35** — *"Gödel `ℓ`-best **∪ the Viterbi optimum**"* **looks like** combining the semirings and is not: selection is a set operation, valuation is purely Viterbi, enumeration is purely Gödel, **and no number mixes**; (b) 44 vs **21** — because the optimum is in the set, the `bound` **is** the global Viterbi optimum, so the score-gap compares against an exact object rather than a bound | §4.6, §6 |
| **R8-7** | ⛔ **Submit-time scope resolution** unchecked against the `declared_*` interfaces and MCP callers | ⛔ **A real gap: F-9 named *one* endpoint.** ⭐ **Uniform scope failure generalizes to all five**, including `POST /sources/declared` and `POST /receipts/verify`. ⭐⭐ **And the MCP finding F-9 could not have: a tool surface that varies by scope leaks scope before any call is made.** The MCP tool list is **static and scope-invariant**; scope resolves per invocation. Invariant 52 | §4.9, §6 |
| **R8-8** | ⛔ **Pane re-firing on a claim whose support was erased between panes** (open since pass 6) | ⭐ **Closed by R-1, at no cost.** Erasure **withdraws the claim eagerly**, so there is no claim left for a pane to re-fire on; a later access is a **fresh derivation**, which meets invariant 38's tombstone check and abstains or discloses. ⭐ *The row was open for two passes and the repair that closed it was made for a different reason* | §3.3, §3.10 |

⭐ **Four new invariants, 49–52 — and each carries its §6.1 mechanization row, because invariant 48 now
requires it.** ⚠️ **That rule was written one pass ago and this is the first time it bound anything.**

⛔ **What pass 8 did *not* do.** It resolved specification conflicts. **It measured nothing, read no
primary, and took no owner decision** — see §14, which is the honest list of what no further editing
can close.

## 0.7 ⭐⭐ Pass 9 — the evidence carries a strength and never a shape

> ### The owner asked one question — *"if a fact is old and nobody has updated it, does traversal give it less weight?"* — and the answer was **no, and there is nowhere in the emission to say so.** Chasing that found **four more of the same kind.**

⚠️ **On the versioning convention, and it deserves an answer rather than a silence.** §0.6 says *"the
first external reading of v5 freezes it."* ⛔ **Pass 9 is a reading by the owner, and these edits are in
v5.** ⭐ **The justification, and reverse it if you disagree:** the freeze rule exists so that a document
does not change under a reviewer's feet mid-review. **The owner is not a reviewer of the plan — the
owner is who the plan is for**, and their findings are the author's to fold in, which is what §0.2's
whole decision ledger already assumes. ⭐ **What freezes v5 is action 13 — the independent human review
that §8.9 has asked for since pass 5 and that has still never happened.**

⭐ **Why eight passes missed it, and this is the useful part.** Every prior pass audited the document
**against itself**: invariant vs invariant, term vs term, cost model vs claim. **That method finds
contradictions and is structurally blind to absences.** Nothing in §6 conflicted with anything, because
the missing field conflicts with nothing — **it simply is not there.** ⚠️ **§8.9's audit trail has been
measuring the wrong quantity: it counts contradictions found per pass and reports the rate falling,
which says nothing about the class it cannot see.**

### **The class, in one sentence: every emission says how *strong* the evidence is, and nothing says what *shape* it has.**

⭐ **`bound` answers "how well supported."** ⛔ **Nothing answers: is it current · is it independent · is
it contested · was it read cleanly · was it declared or inferred.** Five different questions, and a
user reading `bound: 0.84` cannot distinguish **one crisp declared fact observed this morning** from
**five records that all quote one stale, contested, degraded-extraction source.** ⚠️ **Under `⊕ = max`
those two produce the *same number*, which is correct arithmetic and a misleading answer.**

| # | Finding | ⭐ Repair | § |
|---|---|---|---|
| **R9-1** | ⛔ **No fact has a freshness reading.** A state fact whose valid-time interval is still **open** and whose source stopped refreshing eighteen months ago is presented at full confidence as current. §3.3's staleness machinery governs **delivered claims**, never **facts in the graph** — a different object, and the word already means the first thing | ⭐⭐ **A retrieval-time qualifier, not a KG change and not a decay term.** Only **open-interval state facts** are eligible — an event fact never rots. Threshold **derived per `(source, stream)` from the observed refresh rate**, never a global constant. ⛔ **Called `unrefreshed`, never "stale"** (§13). Invariants 53, 54 | §4.6, §4.9, §13 |
| **R9-2** | ⛔ **Derivative support is counted as independent support.** Five records that all quote one upstream record are five monomials in the polynomial and read as five sources. ⚠️ **The antichain does not catch this** — it removes ⪰-*subsumed* monomials, and one record citing another is a different relation entirely | ⭐ **Report support after collapsing the reference closure.** *"Confidence 0.84, 7 records, **2 independent**"* — and the count is a separate field, because folding it into `bound` is what invariant 35 exists to forbid. Invariant 55 | §4.6, §4.9 |
| **R9-3** | ⛔⛔ **`max` silently picks a winner when two in-scope sources disagree** — and §2.5 names *"18 contradicting sources"* as **our own setting**. A6 already detects the contradiction and **nothing surfaces it.** The user sees the winner and never learns there was a fight | ⭐ **Disclose contestation as a field.** ⛔ **In-scope contradictions only** — an out-of-scope one is invisible, per invariants 18 and 19; ⚠️ **this is P6-2's trap and it is caught in advance rather than in pass 10.** ⭐ **Not an abstention code** (P6-B: the derivation succeeded). Invariant 56 | §3.6, §4.6, §4.9 |
| **R9-4** | ⚠️ **Extraction mode and `source_kind` are pinned for re-execution and invisible at read time.** F-21 put `mode` in `source_signal_id` so a degraded document re-executes; **it never made "this quote came from the degraded fallback" something a reader can see.** A5's declared-vs-induced boolean has the same shape | ⭐ **Both ride on every presented span.** ⛔ **`source_kind` is the boolean, never a vendor identity** — invariant 33, and this is P6-1's trap in a second location. Invariant 57 | §3.5, §3.9, §4.6 |
| **R9-5** | ⛔ **The repair for the other four is itself a hazard.** Five qualifiers on every answer is **caveat blindness**, and §8.6's own automation-bias finding says the review stream must be *"filtered checkpoints, not the raw feed."* ⚠️ **An ignored caveat is worse than no caveat, because it launders the disclosure** | ⭐⭐ **Two channels.** The **receipt always carries every qualifier** (machine-readable, verifiable, re-executable). The **rendered answer surfaces one only when it crosses its threshold.** Mechanical, not a judgment call — and it matches the receipt-vs-render split §4.11 already has. Invariant 53 | §4.6, §4.9, §4.11 |

⭐ **What makes all five cheap: every field already exists.** Valid-time intervals (A3), the reference
relation (A5), A6's contradiction detectors, `mode` (F-21), `source_kind` (A5). ⭐⭐ **Nothing new is
stored and nothing is recomputed** — this is a read of state the write path already keeps, which is why
it lands in §4.6 and not in §3.

⛔ **What pass 9 did *not* close, stated rather than buried.**

1. ⚠️ **The `(source, stream)` refresh-rate distribution is an unmeasured number** and it is a **build
   input**, exactly like `θ`. **Phase 0.5 test 9.**
2. ⛔ **Whether five qualifiers help or harm is a product question with no test** — it joins
   templated-renderer copy quality in §14 as a thing a human looks at and judges.
3. ⚠️ **Invariants 53–57 have not been checked pairwise against the other fifty-two.** ⭐ **That is the
   position invariant 44 was in after pass 6, and it took two passes to clear** — §8.11.

⭐ **R9-6 — one leftover found in passing, and it says something about R-6.** §9.3's ninth seed operator read
*"low-degree under **quarantine**"* — ⛔ **a word R-6 formally retired**, because it named two mechanisms
with opposite requirements (F-14). **Corrected to *"under the traversal degree cap"***, which is what it
meant. ⚠️ **The glossary rule was installed one pass ago and stops *new* ambiguity; it does not sweep the
existing text.** ⭐ **A retiring commit needs a grep, not just a rule** — one line in the contribution
guide, and it is the cheapest thing on this page.

## 0.8 ⭐⭐ Pass 10 — pass 9 specified *what* the qualifiers are and never *when* they behave

> ### §0.7 defined five fields, five inputs and five meanings. **It defined almost no behaviour.** When a qualifier appears, when it may be withdrawn, what makes evidence "load-bearing", what happens when three fire at once, and what any of it costs — **none of that was written**, and one of the gaps is a defect this document already fixed once.

⭐ **The precedent is pass 6**, which audited v4's own repairs and found two invariant-vs-invariant
conflicts the author had just introduced. ⚠️ **The same thing happened here, and the sharpest finding is
a repeat of a bug §0.6 closed one pass earlier** — which is the strongest argument in this file for the
rule that a repair must be audited by the pass after it, every time, without exception.

| # | Finding | ⭐ Repair | § |
|---|---|---|---|
| **P10-1** | ⛔⛔ **R8-1 re-introduced, one field over — the worst of the seven.** The selected set *grows* across emissions, so a fact that was sole support at emission 2 is one of seven by emission 6, and a contested fact can drop out of the set entirely. ⚠️ **A caveat the user already read can silently vanish while the `bound` rises** — a reassuring number climbing while a warning disappears, which is a *worse* version of the experience invariant 26 exists to prevent. **Invariant 26 governs the bound; nothing governed the qualifiers** | ⭐⭐ **Monotone-in-caution, and the asymmetry is the point.** A qualifier may be **added freely** — new caution is always safe to surface — and may be **cleared only with a stated resolution that persists** (*"contested · resolved at emission 4, the contradicting record was superseded"*). ⭐ **Same shape as R8-1's own fix**: the prior state survives as labelled history, never as a silent deletion. Invariant 58 | §4.6, §6 |
| **P10-2** | ⛔ **"Load-bearing" is used four times — reason code 3, the action gate, the render threshold, a seed operator — and defined nowhere.** ⚠️ **Four consumers of an undefined term is §8.8's shared-word failure being *created*, not inherited** | ⭐⭐ **Defined, and the object was already computed.** Evidence is load-bearing when its **WSMS responsibility over the selected set** is ≥ a pinned `ρ`. ⭐ **Responsibility is literally *"how much does this answer depend on this record"*** — it is invariant 44's third reading, it is Shapley-equivalent and tractable, and it inherits the frontier scope for free (R8-4). **One definition, four consumers.** Invariant 59 | §3.1, §4.6, §6 |
| **P10-3** | ⛔ **R9-5's two-channel repair rests on thresholds, and pass 9 specified one of five.** `currency` had a real mechanism; `independence`, `contestation`, `extraction_mode` and `origin` had none. ⚠️ **The repair for the caveat-blindness hazard was itself unimplementable** | ⭐ **All five now derive from P10-2 plus one relative test.** `contestation` / `extraction_mode` surface when the span is load-bearing. `independence` surfaces when the support is **sole** (`independent == 1`) **or** when the independent/record **ratio** falls below a pinned floor — ⭐ **relative, because the harm is the *gap* between apparent and real breadth**, and 7-of-1 is the lie while 7-of-6 is not | §4.6, §6 |
| **P10-4** | ⛔ **No composition rule** — and the multi-qualifier case is **precisely** the one R9-5 was written for. Three caveats at once is the wallpaper failure arriving | ⭐ **Rank by the responsibility of the evidence each attaches to; surface the highest; state the count of the rest; the receipt carries all.** ⭐ **The ordering uses a number already computed** (P10-2), so it is not a new judgment call. Invariant 60 | §4.6, §6 |
| **P10-5** | ⛔ **I called the reference closure *"bounded by `ℓ`"* and the contested lookup *"an index read"* — neither established.** ⚠️⚠️ **This is F-20's exact mistake, made one hour after reading it**: *"a first draft called full-graph firing an indexed lookup, not a traversal — that is not established."* ⛔ **And the closure genuinely is not bounded by the set: five presented records citing one *unpresented* parent must still collapse, so the walk leaves the selected set** | ⭐ **The closure depth is a declared parameter `d`, pinned in the receipt, and a truncated closure is disclosed** — exactly as `pruning_budget` discloses a truncated frontier. ⚠️ **Stated plainly: truncation *over-states* independence, which is the unsafe direction**, so the disclosure is not optional. ⭐ `currency` / `extraction_mode` / `origin` are field reads and genuinely free; **`contestation` is one lookup per presented span and is NOT claimed cheap** — §8.3 | §4.6, §8.3 |
| **P10-6** | ⚠️ **`origin` is 100% noise for exactly the customers who need it most.** §3.10's three `declared_*` interfaces *"all return empty by default"* — so a tenant with no dbt, no semantic layer and no IdP gets `origin: inferred` on **every span**, which fires constantly and carries zero information | ⭐ **`origin` renders only when the tenant has a non-empty declared layer** — i.e. only when *"declared"* is an achievable value. ⭐ **Data-derived, not a magic number**, and it stays in the receipt regardless. ⚠️ **Same conditionality §1.2 already carries for the S1/S2/S4/S5 beats**, now stated where it bites | §3.10, §4.6 |
| **P10-7** | ⚠️ **The three pass-9 seed operators test the qualifiers and not the *hazard*.** Nothing checked that a non-load-bearing qualifier stays **out** of the render — R9-5's failure mode had no operator | ⭐ **Operator 17, bidirectional like R9-3's**: one load-bearing qualified record among several non-load-bearing ones. **Pass condition: exactly one surfaces, the count states the rest, the receipt carries all** | §9.3 |

⭐ **Checked while here, so pass 11 does not have to.** **Tenancy (18):** qualifier computation happens
after submit-time scope resolution (F-9, invariant 52), so every input is in-scope and no timing varies
with data the caller cannot see. **Re-execution (11, 28):** `ρ`, `d` and the currency threshold are
pinned, so a receipt re-executed under different ones reports *"versions moved"* rather than an
unclassifiable difference. **Rule-derived evidence (R-2):** a materialized head carries its grounding's
`source_signal_id`s, so all five qualifiers apply to it identically — ⚠️ **but `currency` is evaluated at
read time against a head materialized at write time**, and whether a head needs its own currency tag is
**left open and listed in §8.11**, not assumed.

⛔ **What pass 10 did *not* do.** ⚠️ **It measured nothing.** ⭐ **And it did not touch the recall
chain** — qualifiers describe the evidence that *was* found and say nothing about what was missed, so a
well-qualified answer resting on a fraction of the relevant evidence will now **look more trustworthy
than before.** ⛔ **That is a real hazard created by this work and it belongs in §8.3.**

## 0.9 ⭐⭐ Pass 11 — the last uncovered path to a confident-wrong answer

> ### §0.8's own closing paragraph named the gap and then left it open. **Every route to a confident-wrong answer is now closed except one: the traversal can miss the evidence entirely, and nothing in the emission says so.**

⭐ **Where the program actually stands, stated as a checklist rather than a mood.** A confident-wrong
answer can arrive by: fabrication (⭐ closed — no LLM writes anything), an unsupported claim (⭐ closed —
receipts), a stale or contested fact presented as clean (⭐ closed — pass 9), a caveat that vanished
while the reader watched (⭐ closed — pass 10), a false negative over an erasure (⭐ closed — F-6), or a
leak across a tenancy boundary (⭐ closed — invariants 18, 52, 56).
⛔⛔ **And: the search never reached the evidence, so the answer is a beautifully-proved statement about
the wrong 40% of the graph.** ⚠️ **That one is wide open, and passes 9 and 10 made it *worse* by
surrounding a thin answer with five honest-looking quality signals.**

| # | Finding | ⭐ Repair | § |
|---|---|---|---|
| **P11-1** | ⛔⛔ **Recall is unobservable at answer time — the headline finding.** `explored_completeness` certifies *"no better derivation **within the visited frontier**"*; `data_completeness` certifies *"we enumerated N records in scope C."* ⚠️ **Neither says anything about whether the frontier was the right SHAPE.** A traversal that pruned the true cause reports a clean bound over a frontier that never contained the answer — and every other honesty mechanism in the program **reinforces** that answer rather than questioning it | ⭐⭐ **A `recall_estimate` on every investigation, by capture-recapture over the three independent retrievers** (meaning · literal · graph), cross-checked by saturation and by relevant-but-unretrieved neighbours; verdict is the **worst** of the three. ⭐ **`O(set in play)`, never a whole-graph sweep** — the only shape that survives at scale. ⛔ **It is an ESTIMATE and is labelled one** — it is not a third completeness clock (§13). ⭐ **A thin estimate on a NEGATIVE claim raises reason code 3**, because absence plus poor coverage is exactly what that code already means. Invariant 61 | §4.2, §4.7, §4.9, §13 |
| **P11-2** | ⛔ **`independence` (invariant 55) silently over-states whenever reference extraction misses a citation** — and over-stating support is the unsafe direction. ⚠️ **Pass 9 assumed the reference relation is reliably extracted and never made it a *target*.** It is write-path, so it cannot be retrofitted without re-extracting the corpus | ⭐ **The reference relation becomes a NAMED extraction target with its own measured recall**, not an incidental member of A5's vocabulary. ⛔ **Until that recall is measured, `independence` declares its collapse a LOWER BOUND** — *"at least this derivative, possibly more"* — which is the honest direction | §3.5, §4.6, §6 |
| **P11-3** | ⚠️ **The program has asserted an unestablished cost model THREE times** — F-20 (full-graph firing *"an indexed lookup"*), R-2's write amplification, P10-5 (*"bounded by `ℓ`"*, *"an index read"*). ⛔ **Twice it was caught by the next pass; once it was caught by the author quoting F-20 at himself.** §8.3 carries eight unproven cost items and there is no mechanism that drains it | ⭐⭐ **Every stage emits its own cost, from the first line of code.** ⭐ **An observability requirement, not an optimization** — §8.3's list then drains itself as the system runs, instead of needing a measurement project later. ⭐ **Parallel to invariant 48**: 48 stops §6.1 regrowing, this stops §8.3 regrowing. Invariant 63 | §7, §8.3, §6 |
| **P11-4** | ⚠️ **The receipt format and verifier are open-sourced "eventually."** §S13 rates portability a **BEAT** and nothing schedules it | ⭐ **Publish in Phase 1, when the format stabilizes.** ⭐⭐ **Nobody else has a portable proof format, and the window is open only while that stays true** — publishing after a competitor ships one makes you a follower of your own idea. ⭐ **Near-zero marginal cost: §4.9 level 3 already requires building the verifier**; publishing it is a licence and a repo | §7, §12 |

⭐ **Why P11-1 is the one that matters, in one line.** ⛔ **Every other honesty mechanism describes the
evidence in hand. None of them can see the evidence that was never reached** — so recall is the only
remaining place a fully-compliant, fully-receipted, calibrated, qualified answer can still be badly
wrong. ⚠️ **And it is exactly the failure a user cannot detect**, because everything on screen is true.

⛔ **What pass 11 did *not* do.** ⚠️ **It measured nothing** — P11-1 adds the *instrument*, not the
reading. ⭐ **It also deliberately added nothing else.** §0.8 already put the invariant count near what a
small team can build and keep true; **three of these four are one field, one target and one discipline,
and the fourth is a calendar change.** ⛔ **The correct next action is still Phase 0.5, and it has been
for three passes.**

## 0.10 ⛔ Pass 12 — P11-1 was built on two retrievers that do not exist, and its bias runs the wrong way

> ### An external reading of passes 9–11 checked the integration points rather than the prose. **Passes 9 and 10 survived intact. P11-1 did not** — and one of its two defects is the exact pattern P11-3 named **in the same pass.**

⛔⛔ **The uncomfortable summary.** P11-3 wrote: *"this program has asserted an unestablished cost model
three times."* ⚠️ **P11-1 is the fourth**, it was written in the same pass as that sentence, and it is
**worse than the other three** — F-20, R-2 and P10-5 all mis-stated a *cost*, which a measurement can
settle. **P11-1 mis-stated an *architecture*, and no measurement fixes a component that was never
specified.**

| # | Finding | ⭐ Repair | § |
|---|---|---|---|
| **P12-1** | ⛔⛔ **The three retrievers do not exist in this document.** P11-1 specified capture-recapture over *"ANN over embeddings · lexical match · bounded PPR from the anchors."* ⚠️ **Verified: `PPR` occurs exactly once in 2,371 lines — inside P11-1's own block. `BM25`: zero. `lexical`: that block plus an unrelated invariant about lexicon strings.** ⛔ **The specified read path is BLINK → A\*Net traversal → materialized rule heads. There is no lexical retriever and no PPR retriever anywhere in §4** — and §10 action 17 compounded it by saying *"the three retrievers you already have"* | ⭐⭐ **Re-derived over the three derivation sources the plan ACTUALLY specifies** — and they are a better basis than the invented ones, because **the plan already establishes that two of them have OPPOSITE bias** (§4.4: rules are *"a degree-blind second derivation source"*). ⛔ **A lexical leg is real scope, deliberately NOT taken here** and listed as the escalation if the estimator proves too weak. Invariant 61 rewritten | §4.2, §6, §10 |
| **P12-2** | ⛔⛔ **The bias runs the unsafe direction, and P11-1's caveat understated it as a footnote.** The arithmetic: positively-correlated captures inflate the overlap `m`; `N̂ = n₁n₂/m` therefore **deflates**; recall = found/`N̂` therefore **inflates.** ⚠️⚠️ **And §4.5's compounding chain is still on the page** — *"the answer is low-degree × A\*Net prunes using those same weak representations"* — so **the captures fail together precisely on low-degree, weakly-represented nodes**, which is the exact population the estimate exists to detect. ⛔ **As written, the mechanism billed as closing the last path to a confident-wrong answer returns its most reassuring number in the one case it was built for** | ⭐⭐ **The capture-recapture leg yields an UPPER BOUND on recall, declared as one**, until retriever independence is measured. ⭐ **Exactly the discipline P11-2 already applied to `independence`** (a lower bound on derivative support) — **same shape, opposite direction, and the symmetry is the tell that it is the right repair** | §4.2, §6, §13 |
| **P12-3** | ⚠️ **"Worst of three" treated the probes as equally trustworthy, and they are not.** ⭐ **Found while repairing P12-2:** only capture-recapture assumes independence. **Saturation is partly corrupted by the same correlation** — three correlated retrievers stop finding new things *at the same time*, so a covered region reads as a covered graph. ⭐ **Leakage assumes nothing about the retrievers at all**: it reads the graph structure around what was kept | ⭐ **A stated trust order — leakage > saturation > capture-recapture — and the verdict is still the worst of the three.** ⭐⭐ **Worst-of-three was accidentally right for a reason P11-1 never articulated: the over-stating leg can never win a minimum.** ⚠️ **It is only *partial* protection, which is why P12-2's upper bound is still required** | §4.2, §6 |
| **P12-4** | ⚠️ **Sixty-three invariants, seven of them review-enforced only** — flagged independently by the pass-11 author and the pass-12 reviewer, which is the signal worth acting on | ⭐ **Named as a standing risk in §8.3 rather than fixed with another invariant** — ⛔ *adding a rule to control rule-growth is the joke that writes itself.* ⭐⭐ **And P12-1/2/3 are absorbed by AMENDING invariant 61 rather than adding 64, 65 and 66** — three findings, zero net new invariants | §8.3, §6 |

⭐ **What pass 12 checked and did NOT fault**, stated so the absence is not read as oversight: pass 9's
five qualifiers and pass 10's seven behaviour repairs both survived integration review intact — ⭐ **the
collision-avoidance was deliberate and it held.** `unrefreshed` correctly refuses to reuse `stale`
(R-1 owns that word); P10-1 correctly identified invariant 26 as governing the bound and nothing
governing the qualifiers; P10-2 correctly reused WSMS rather than inventing a threshold; and
`recall_estimate` is correctly kept out of `bound` and correctly refused the word *"complete."*
⭐ **Invariant 48 bound all eleven new invariants to mechanization rows.**

⛔ **The lesson, and it is about method rather than content.** ⚠️ **P11-1's error came from importing a
design that works in a DIFFERENT system** — a shipped hybrid retriever — **and not checking whether this
document contains its parts.** ⭐ **The pass-12 reviewer found it in one grep.** ⛔ **So the check that
was missing is mechanical and cheap: every component a repair depends on must be named somewhere else
in this document, or declared as new scope in the same breath.** ⭐ **That check is now §6.1's row for
invariant 61, and it generalizes — it is the reason to run a grep before writing "the X you already
have."**

---

# 1. The claim

## 1.1 What we claim

> ### **Vernais is the only system in this space that *derives* its answer instead of generating it — so every claim carries a minimal, re-executable proof, an honest confidence, and the ability to say "the data cannot answer this."** It runs over cross-source evidence including the unstructured half no warehouse holds, and it sits on top of whatever semantic layer the customer already maintains rather than replacing it.

| Clause | Rests on | Status |
|---|---|---|
| *derives, not generates* | ⭐⭐ **No LLM anywhere in the production path** (§5) — strengthened in v4 | ⭐ **Architecturally uncontested** |
| *minimal, re-executable proof* | Absorptive provenance + re-execution + third-party soundness verification (§4.9) | ⭐ Uncontested |
| *honest confidence* | ⭐ **Viterbi reading, calibrated per emission index**; ⛔ no LLM self-report | ⭐ Uncontested **architecturally** · ⚠️ **and the calibration is only as good as its corpus (R-4)** — v4 rested it on ~6 samples per stratum; v5 rests it on seeds, and therefore on seed–real-fault coupling (§8.3) |
| *can say it does not know* | **Eight** abstention reason codes (§4.7) | ⭐ Uncontested |
| *cross-source, unstructured* | 18 connectors + A9 + GLiNER2 spans | ⚠️ **UNTESTED — and it decides whether the other four matter** |
| *sits on top of the declared layer* | §2.7 | v3 |

⚠️ **The scoping sentence, and it is not optional.** §4.9's own bound: **the receipt certifies the
reasoning, not the world.** A source system can be wrong, a credential can be blind, and §3.10 shows
erasure can remove a counterexample. **What is guaranteed is soundness of derivation given the
evidence, plus calibrated abstention. Any claim beyond that would be the first false claim the product
makes.**

**Why the first four are uncontested:** every shipped competitor puts a generative model at the centre
and competes on grounding quality — Palantir at **inference** (AIP Logic edits the Ontology), the
memory category at **construction**, the warehouse vendors at **decomposition**. **None can co-compute
a derivation, because none derives.**

## 1.2 The scoreboard

`P` Palantir · `M` memory category · `W` warehouse + LLM · `V` Vernais.

| # | Service | P | M | W | V |
|---|---|---|---|---|---|
| S1 | Vocabulary | ⭐ | — | ⭐ | ⭐ **BEAT via consumption** (§2.7) |
| S2 | Axioms | ⭐ | ⛔ | ⭐ | ⭐ **BEAT via consumption** |
| S3 | **Deductive closure** | LLM | ⛔ | LLM | ⭐ **uncontested** |
| S4 | Identity | ⭐ | ⛔ LLM | ⭐ | ⭐ **BEAT** — consumed identity dimensions as declared vetoes |
| S5 | Query contract | ⭐ | ⛔ | ⭐ | ✅ **CLOSE via consumption** |
| S6 | **Explainability** | dataset lineage | episode ptr | SQL readable | ⭐ **uncontested** |
| S7 | Governance | ⭐ | ⛔ | ⭐ | ⚠️ **CLOSE if staffed** · ⭐ BEAT on a **measured catch rate** |
| S8 | Action / writeback | ⭐⭐ | ⛔ | ~ | ⛔ **CONCEDED** (kinetic layer) · ⭐ **BEAT on receipted escalation** |
| S9 | **Operational serving** | ⭐ | ⭐ | ⭐⭐ | ✅ **CLOSE** on first-emission (~200–400 ms) · ⭐ **BEAT on what it means** |
| S10 | **Developer surface** | ⭐ | ⭐ | ⭐⭐ | ✅ **CLOSE** (5 endpoints) · ⭐ **BEAT on `verify`** |
| S11 | Change management | ⭐ | ⛔ | ⭐ | ✅ **CLOSE** — compatibility classes, `_TRANSITIVE` |
| S12 | Org coordination | ⭐⭐ | ⛔ | ⭐ | ⛔ **CONCEDED** · ⭐ **BEAT on arbitration** (§4.10) |
| S13 | Portability | ⛔ | ⭐ | ⭐ | ⭐ **BEAT** — open-source the format and verifier |
| S14 | **Fact provenance** | convention | ptr | ⛔ | ⭐ **uncontested** |
| S15 | **Uncertainty / abstention** | ⛔ LLM score | ~ | ⛔ | ⭐ **uncontested** |
| S16 | **Temporal correctness** | ⛔ | ⭐ bi-temporal | ⛔ | ⭐ narrowly — intervals + `ε` + partial order |

⚠️ **Two rows remain conceded, one is conditional on staffing, and the S1/S2/S4/S5 beats are
conditional on the customer *having* a declared layer** (§3.10 — all three interfaces default to
empty; a customer with none still works, more slowly).

## 1.3 What we concede

| Conceded | To | The one-sentence reason |
|---|---|---|
| ⛔ **S8's kinetic layer** | Palantir | Multi-step orchestration, side effects, dynamic security and edge-system writeback is a decade of platform engineering and we are not building it |
| ⛔ **S12's coordination function** | Palantir | A shared referent is earned through adoption over years, and an induced artifact is *harder* to negotiate over because there is no author to argue with |
| **Aggregate "what happened"** | Warehouse | A `GROUP BY` is cheaper and more general. ⭐ **We consume the number and explain it** (§2.7) |
| ⚠️ **S7, if unstaffed** | Palantir | §8.7 — a ratification process with no reviewers is not governance |
| ⭐ **Fluent adaptive prose** | Any LLM product | ⭐ **New in v4.** §4.11 templates the renderer. We trade phrasing range for the removal of the last injection surface, and it is the right trade |

⭐ **Arbitration is not coordination and we will not blur them.** We settle *specific* disagreements
about *specific* claims (§4.10). That is real, differentiated, and smaller.

## 1.4 The losing condition

> **We abandon or fundamentally re-position if any of the following holds:**
>
> 1. ⭐ **The wedge measurement (§7 Phase 0.5, test 2) shows root-cause evidence is mostly
>    warehouse-queryable.** Then the honest response is a different product, not a faster one.
> 2. **Fewer than ~20 usable postmortems per target tenant.** ⭐ The corpus is **doubly load-bearing** —
>    the eval set *and* the seed generator (§9.3).
> 3. **Adversarial seeding shows we assert confidently on seeded-unanswerable cases at a rate
>    comparable to a grounded LLM.**
> 4. **The first emission cannot be made fast and legible**, and the buyer requires a synchronous tool
>    call.
>
> **All four are measurable before the system exists.**

---

# 2. The seven ideas that decide everything

## 2.1 The receipt rule is the method-selection oracle — and the moat

Every fact carries `source_signal_id` + verbatim span + confidence. It pruned the literature before we
read it: ❌ pure embedding scorers, few-shot KGC, query-embedding CQA. ✅ path reasoners, rule miners,
neural-symbolic decomposition.

⭐ **It has now fired five times.** The fourth was ⛔ **distillation to an MLP — the field's largest
published serving speedup — is unavailable to us, because a distilled model has no paths** (§4.2).
⭐ **The fifth is new in v4:** it disqualifies the **generative answer renderer** (§4.11). The renderer
was the last place a generative model survived, it was justified by an *output* gate rather than an
input guarantee, and the receipt rule says an output filter is not a receipt.

⭐ **Pass 3's finding stands, and pass 5 sharpened it: it was adopted as a constraint, it turned out to
be the product, and it is still finding things four passes later.**

## 2.2 ⭐⭐ Absorption is the load-bearing algebra — and it names a **class**, not an object

A semiring is **absorptive (0-closed)** iff `1 ⊕ a = 1`, so `a* = 1`, cycles collapse, recursion
terminates. Absorptive polynomials are **⪰-antichains of monomials**.

> ⛔ **Pass 5's central correction. "Absorptive semiring" is a *class*. Viterbi and Gödel are both in
> it, they are different objects, and they disagree numerically. The plan used both and called them
> one.**

**The two members we use, and what each is for:**

| | **Viterbi** `([0,1], max, ×)` | **Gödel** `([0,1], max, min)` |
|---|---|---|
| 0-closed | ✅ | ✅ |
| Totally ordered ⇒ **Dijkstra** | ✅ | ✅ |
| `⊗` **idempotent** ⇒ **MultiDijkstra** | ⛔ `0.8² = 0.64` | ⭐ ✅ `min(a,a) = a` |
| `⊗` **strictly** decreasing ⇒ depth decay | ⭐ ✅ | ⛔ `min` is only weakly decreasing |
| **Job in v4** | ⭐ **Confidence, `bound`, residual gap, the ARA\*/EES schedule.** The calibrated object | ⭐ **Evidence enumeration, the antichain, WSMS responsibility, B4's logical layer** |

⭐ **They compose at zero extra cost, because A1 §1's architecture already says so:** compute the
provenance circuit **once**, then specialize by homomorphism. **One polynomial, two labelled readings,
one traversal.** ⚠️ **They must never be collapsed into one number** — the ℓ-best evidence set is
Gödel-ranked while the displayed confidence is Viterbi-valued, and that is stated in the receipt.

**Absorption's payoffs, re-audited:**

| # | Where | What it decides | Pass-5 verdict |
|---|---|---|---|
| 1 | A1 | Provenance composes across hops and stays finite | ✅ |
| 2 | B2 | Aggregate must be **max-style** | ✅ on **termination** only — see below |
| 3 | B3 | Rule aggregation non-redundancy | ✅ |
| 4 | B4 | Fuzzy logic must be **Gödel** | ⭐ ✅ **and it now has a second job** (§4.6) |
| 5 | B6 | Evidence selection — PCST deleted | ✅ |
| 6 | D2 | **Monotone refinement** — a partial derivation is a *sound bound* | ✅ **in Viterbi only** |
| 7 | D10 | **Acyclicity** for k-best derivation enumeration | ⚠️ **Partial — see below** |

⛔ **Correction (F-3).** `1 ⊕ a = 1` and `a ⊕ a⊗b = a` are equivalent **only under distributivity**
(`a ⊕ a⊗b = a⊗(1 ⊕ b) = a`). ⚠️ **C9 established the learned channel is not distributive.** So on the
learned channel, max-aggregation gives **termination** and gives **no minimality at all**.
⭐ **Absorption's minimality is a provenance-channel property, permanently** (invariant 35).

⚠️ **Correction (C-12).** `a* = 1` makes the **⪰-maximal monomials** cycle-free. That is a property of
the *result*, not of the data structure Huang & Chiang consumes. **Budget an explicit cycle-elimination
pass.** The seventh payoff is real; it is not free.

## 2.3 Topology beats size

Cost is governed by **treewidth, degree skew, context density** — not node count. Mohri handles a
4.3M-vertex road network and **times out after 48 h on a 3,783-vertex social graph.**

⭐ **Degree skew is also the latency lever** — the GNN-systems literature and B5's retrieval finding
describe the same asymmetry. ⚠️ **And pass 5 found the lever itself is unbuilt** (§3.7, F-14).

## 2.4 The four niches — and now there are three

Vendor-doc extraction · candidate proposal · naming (cosmetic) · ⛔ ~~edge rendering~~.

> ⭐⭐ **v4 removes the fourth.** §4.11 templates the answer renderer. **No generative model runs in the
> production path.** The remaining three: **none inside the derivation, none reads
> attacker-controllable text** — and unlike v3, **that sentence is now true.**

⭐ **Each surviving niche's input, stated explicitly (P6-7)** — because invariant 40 makes the input, not
the output, the thing to check:

| Niche | Reads | Never reads |
|---|---|---|
| **Vendor-doc extraction** | Vendor-authored documentation | Any tenant byte |
| **Candidate proposal** (B3 rules, A6 constraints, ⭐ **B7 confounders**) | ⭐ **Type and relation *names* only — structural, tier 1.** B7's confounder proposal additionally stays **blind to the suspected cause** (P2-B7, sycophancy) | ⛔ Instance data, spans, values |
| **Naming** (A4) | Type signatures | ⛔ Instance data; and a name may never become a key |

Test for any proposal: *which niche?* If none — T3, prohibited. ⭐ **And then: what does it read?**

## 2.5 Our setting, and nine benchmark critiques

Event stream · 18 contradicting sources · **ER is the whole problem** · vendor APIs are a free partial
ontology · completeness is knowable · task is **causal diagnosis**.

**No public benchmark measures our task.** Nine independent critiques: entity matching · dynamic
graphs · sampled MRR · KG inverse leakage · KGFM half-link leakage · simulated causal DAGs ·
LongMemEval as a category mismatch · text-to-SQL annotation errors · A\*Net/NBFNet negative patterns.

## 2.6 The moat is the prohibition discipline

C8 checked five headline claims: **four published, zero refuted, every decision confirmed.**

> **Nearly every individual mechanism is known, correct and already in a literature. What is not
> published is the composition — and specifically the set of things we refuse to do.**

⚠️ **The honest counterweight (§8.4):** two independent communities bet the other way.

⭐ **And pass 5 added a fifth lesson to the through-line:** the defects are not only *between* modules,
they are **inside words every module shares**. *"Absorptive semiring"* named a class. *"Hub
quarantine"* named two mechanisms. *"Complete"* named two clocks. **Ask not only who else writes this
variable, but whether everyone means the same thing by the word.**

## 2.7 Don't infer what you can look up

| Artifact a human already maintains | What we take | Rows |
|---|---|---|
| **IdP** | Non-human identity, org structure | S4 |
| **dbt / MetricFlow** | **Typed entity keys + join paths** | S4, S5 |
| **Semantic layers** (Cortex, Unity Catalog) | Vocabulary, cardinalities, relationships | S1, S2 |
| **A Palantir ontology** (via their MCP) | Object types, link types, primary keys | S1, S4, S5 |
| **The customer's metrics layer** | The aggregate itself — **explain it, do not recompute it** | aggregates |
| **Vendor API schemas** | Declared types and relations | S1 |

⭐ **It settles what three passes left open.** Pass 1's hybrid was *"induce S1/S3/S6, declare S4/S5"* —
and never said where the declared half comes from. **Answer: not from us.**

⚠️ **One risk, mitigated architecturally (§3.10):** sitting on a platform makes you a feature it can
absorb. Two things blunt it — neither incumbent can add S3/S6/S14/S15 without abandoning the
generative answer, and **we depend on no single artifact.**

---

# 3. Write path

## 3.1 A1 · Provenance and calibration

| Decision | Detail |
|---|---|
| **Receipt object** | Absorptive provenance polynomial over `source_signal_id`s `[G4]` |
| ⭐⭐ **The confidence semiring — NAMED (F-1)** | **Viterbi `([0,1], max, ×)`.** Confidence, `bound`, and the residual gap are Viterbi readings, and **nothing else is presented as a confidence** |
| ⭐⭐ **The enumeration semiring — NAMED (F-1, F-2)** | **Gödel `([0,1], max, min)`.** Gödel **selects** the `ℓ`-best derivations (§4.6) and is B4's logical layer. ⚠️ **The two are never collapsed; the receipt states which reading produced which field** |
| ⭐ **One selected set — REPAIRED (P6-A)** | ⛔ **v4's first draft let confidence and evidence come from different derivation sets.** ⭐ **Confidence, the presented evidence, and WSMS responsibility are now all readings of the *same* Gödel-selected set** — confidence and responsibility in Viterbi over that set, evidence as its antichain (§4.6, invariant 44). Still a sound lower bound; still monotone |
| **Storage** | Provenance circuit, semiring at read time. **ProvSQL is the reference architecture and a differential-test oracle** `[G3]` |
| **Tractable fragment** | 0-closed **+ total order** — the Dijkstra class `[G2]`. ⭐ **Both named semirings qualify** |
| **Aggregates** | ProvSQL implements it as **`semimod` gates plus a root aggregate gate** — two extra gate types in the circuit we are already building |
| **Comparative claims** | ⛔ **Never extend to a ring** — it destroys absorption. **The receipt for a comparative claim is a *pair* of aggregate receipts plus the comparison** |
| **Responsibility** | **WSMS** — Shapley-equivalent, **tractable**, computed over **B6's antichain**. ⛔ Raw Shapley is **#P-hard** |
| **Security semiring** | ⚠️ A **detection** control, not an inference-prevention barrier |
| ⭐ **Calibration — REPAIRED (F-18), corpus REPAIRED (R-4)** | ⛔ **v3 calibrated converged answers and displayed a partial-derivation `bound`.** Different distributions, so coverage did not transfer. ⭐ **Conformal is fitted per emission index** — layer-`ℓ` bounds calibrated against layer-`ℓ` outcomes. ⛔ **v4 then said the cost was "stratification, not collection" — which was the error.** Stratifying `n ≈ 30–70` over eight indices leaves ~6 samples each; the collection problem was the whole problem. ⭐⭐ **The calibration corpus is now §9.3's adversarial seeds** (R-4, below). **Both label sources retained**: span verification ⚠️ *"untested hypothesis"* and disambiguation choices (which label *parses*, not facts) |
| **Receipts pin versions** | Type-system, ER-cluster, model-artifact and declared-artifact versions (§4.9) ⭐ **plus the read-path traversal parameters `θ` and `b` (R-3, §3.7)** — they change what was explored, so a receipt without them is not re-executable |

> ### ⭐⭐ REPAIRED (R-4) — the calibration corpus, and why the postmortems cannot be it
>
> ⛔ **The arithmetic v4 did not do.** §8.9 rates per-emission-index coverage *"thin."* It is worse than
> thin. Losing condition 2 sets the floor at **~20 postmortems**; §4.8 designs for `n ≈ 30–70`; F-18
> stratifies conformal across **eight-ish emission indices**. That is **≈4–9 calibration points per
> stratum.** Split-conformal at 90% coverage needs `n ≥ 19` *per stratum* before the guarantee is even
> defined. ⚠️ **The headline claim in §1.1 is *honest confidence*, and in v4 it rested on six samples.**
>
> ### **The rule: conformal is calibrated on adversarially seeded cases; real postmortems validate coverage and are never calibrated on.**
>
> ⭐ **Why this is not a workaround but the better design.** §9.3 already establishes that **seeds are
> derived from real postmortems, not invented** — so the distribution is inherited, not assumed. And
> seeds are **generated**, so `n` per stratum is a budget decision rather than a corpus limit. **The
> program already pays for this corpus for a different reason; R-4 spends it twice.**
>
> | Set | Role | Size |
> |---|---|---|
> | ⭐ **Seeded cases, calibration family** | **Fit** the per-index conformal quantiles | Generated to target — hundreds per stratum |
> | ⭐ **Seeded cases, scoring family** | Mutation score / catch rate (§9.3) | Generated |
> | ⭐ **Real postmortems** `n ≈ 30–70` | ⭐ **Validate** that empirical coverage matches the nominal level, and §9.1's primary A/B | Untouched by fitting |
>
> ⛔ **The circularity this creates, and the repair.** Calibrating on seeds and scoring catch rate on
> seeds is fitting and grading on one distribution. ⭐ **The eighteen operators are partitioned into a
> calibration family and a scoring family, disjoint and fixed before either is run** (invariant 47).
> A case built by a calibration-family operator may never enter a score.
>
> ⚠️ **The exchangeability caveat, stated rather than discovered.** Conformal's guarantee needs
> calibration and deployment cases exchangeable. **Seeded cases are deliberately harder than typical.**
> The bias therefore runs toward **conservative** bounds — intervals too wide, coverage above nominal —
> ⭐ **which is the safe direction for a product whose primary metric is the rate of confident false
> claims.** ⛔ **It is still a bias, and the postmortem validation set is what measures it.** If empirical
> coverage on real cases exceeds nominal by a wide margin, the seeds are too hard and the mix needs
> softening; that is a tuning loop, not a failure.
>
> ⚠️ **Consequence for the build order: seeding moves from Phase 5 to Phase 1** (§7), and §11.1
> decision 4 is no longer deferrable (§0.5).

## 3.2 A2 · Entity resolution

| Decision | Detail |
|---|---|
| ⚠️ **Never take transitive closure** | Pair-F1 collapses **0.540 → 0.000** below ~0.9 precision `[G3]` |
| **Verified merge** | **Center assignment**, no edge propagation; k=3 cross-cluster re-score with hard vetoes |
| **Declared constraints are matching dependencies** | **MDs** are the published formalism; [ERBlox](https://arxiv.org/pdf/1508.06013) combines them with ML |
| **Consume identity dimensions** | A warehouse's `dim_users` is a declared veto source. **Consuming it beats inducing it** |
| **Declared-but-verifiable** | Declared constraints get veto authority **and** are checked against observed data |
| ⚠️ **Guard against LLM-generated artifacts** | The **statistical check is the control**; `declared_by` git provenance is a prior; ⚠️ it does not fully close |
| **Zero labels** | ZeroER `[G3, primary unread]` |
| ⭐ **Hubs — RENAMED (F-14)** | ⛔ *"Hub quarantine"* named two operations. **This one is the ER hub veto**: density + bridge cluster repair at ER time, so a shared mailbox never merges two people. **Connect the IdP** `[G2]`. ⚠️ **It buys ER purity and nothing else** — treewidth, retrieval bias and latency are §3.7's *traversal degree cap*, which is a different, unbuilt mechanism |
| **ER is valid-time-scoped** | Invariant 23 |
| **Temporal identity · event-vs-entity dedup · asymmetric cardinality** | All three sit at the A2×A3 boundary |

## 3.3 A3 · Time, and the claim ledger

Intervals not points · per-connector calibrated `ε` · a **partial order**, so *"the data cannot order
these events"* is a first-class answer · **ORD-Horn** at the query layer · watermarked event-time
ingest `[G2]` · bitemporal property graph `[G3 — tested at 10k vertices]` · **edges carry independent
valid time** · corrections close a TT interval and open a new one.

**The claim ledger.** Every delivered answer is recorded as `(question, answer, receipt, TT,
recipient)`. **Claims are panes** — Dataflow's answer to late data — so one mechanism closes retraction
and completeness-under-late-data.

> ### ⭐ REPAIRED (F-12) — the ledger was unbounded, and on the wrong path
>
> ⛔ v3: *"a correction re-derives **every claim whose receipt intersects it**."* Corrections are the
> steady state (TT closes, backfill, ER re-cluster, type re-induction, erasure, declared-artifact
> change), each re-derivation costs a **read path**, and §3.7's own first migration-catalog entry —
> **cluster split** — intersects every claim referencing that entity by construction. **No memo costed
> it and it was in no scale backlog.**
>
> ⭐ **v4 repaired this into a three-way classifier — and left two of five classes re-deriving eagerly.**
> §8.3 then rated the residual *"plausibly the largest unproven item in the program."* ⚠️ **It was
> right, and the fix is smaller than the diagnosis.**

> ### ⭐⭐ REPAIRED AGAIN (R-1) — lazy by default, universally
>
> ⛔ **v4's classifier still ran a read path synchronously for two classes** (withdrawal-in-antichain,
> erasure), and its affordability rested on the antichain skipping a third. ⚠️ **But §4.6 states the
> antichain is `ℓ`-best over the *explored* subgraph — "its authority is narrower than one test" — and
> §3.3 itself concedes the scope test for additions over-triggers.** So the cost bound depended on the
> weakest object in the chain doing the most work.
>
> ### **The rule: no correction ever triggers a derivation. Every class marks. Derivation happens on next access, or never. The classifier survives — it decides *what to mark*, not *what to run*.**
>
> | Correction class | Test | ⭐ Marks |
> |---|---|---|
> | **Withdrawal / weakening**, signal **in** the antichain | Antichain membership | ⚠️ **stale** |
> | **Withdrawal / weakening**, signal **outside** the antichain | Antichain membership | ⭐ **nothing** — the best derivation is untouched, so `bound` is unchanged |
> | ⭐ **Addition** — backfill, late data, a new record | **Scope overlap**: does the new signal fall inside the claim's queried entity neighbourhood and time window? | ⚠️ **stale** |
> | ⭐ **Version move** — model or declared artifact | Version pin (invariant 28) | ⚠️ **stale** |
> | ⭐ **Erasure** | Tombstone in scope (§3.10, F-6) | ⛔ **withdrawn** — eagerly, and see below |
>
> ⭐⭐ **Why this is strictly better and not merely cheaper.** Under lazy marking, **a claim nobody
> reads again costs nothing regardless of its class.** That single property retires three separate
> worries at once:
>
> 1. ⭐ **The scope test's over-triggering becomes free.** v4 called over-triggering *"the correct
>    direction to err"* and then had to defend its cost. Marking a claim stale that did not need it
>    costs one boolean.
> 2. ⭐ **The antichain stops being load-bearing for affordability.** It still classifies withdrawals
>    exactly, and it is still the equivalent-seed detector (§9.3) — **but the program's cost model no
>    longer rests on the object §4.6 warns has narrow authority.** That is the real win.
> 3. ⭐ **The cost bound becomes a number you already have.** v4's savings claim was *"withdrawals
>    outside the support, and it must be measured."* ⭐ **The new bound is the claim re-access rate**,
>    which the ledger records by construction from day one.
>
> ⛔ **Hole 1 this opens — erasure has a legal clock, and lazy does not.** GDPR/UK-GDPR erasure cannot
> wait for someone to re-open an investigation. ⭐ **The repair splits the eager part from the expensive
> part: the tombstone write and the claim *withdrawal* are eager; the *re-derivation* is lazy.**
> Withdrawing a claim is a ledger write, not a read path — **the obligation is discharged by withdrawal,
> not by producing a replacement answer.** The replacement, if anyone wants one, is derived on access
> and may raise reason code 7 (§3.6).
>
> ⛔ **Hole 2 this opens — a stale claim nobody re-reads is a stale claim nobody corrects**, and §4.10's
> action gate plus invariant 31 assume currency. ⚠️ **Staleness from an *addition* is not a version
> move, so *"versions current"* does not catch it.** ⭐ **The repair: `closed evidence` now explicitly
> requires `not stale`, and any escalation referencing a stale claim re-derives before the gate opens**
> (invariant 31, amended). Combined with P6-6's intervention-log notification, an action taken on a
> claim that later goes stale remains enumerable, and a *new* action on an already-stale claim is
> blocked rather than warned about.
>
> **Two mechanisms still bound the marking itself:**
>
> 1. **Active-set boundary.** Only claims still relied on (delivered within a retention window, or
>    referenced by an open initiative) are eligible for marking at all.
> 2. ⭐ **Stale-marking notifies the intervention log (P6-6).** Invariant 31 and seed operator 8 both
>    assume every action taken on a later-retracted claim is enumerable. ⚠️ **Marking a claim stale
>    without telling the action log breaks that assumption silently**, which is the worst way for it to
>    break.
>
> ⛔ **Why the antichain governs withdrawals only.** An earlier draft said *"a correction to a signal
> **not in the ⪰-maximal support** cannot change the answer."* ⚠️ **True only for corrections that
> remove or weaken evidence. False for additions** — and **backfill is the steady state.** A newly
> arrived signal was in no derivation, so it is in no antichain, so the test skips it, **while the new
> evidence may create a derivation better than the one we delivered.** ⚠️ **And the antichain is
> `ℓ`-best over the *explored* subgraph** (§4.6), so it cannot speak for derivations never explored.

> ### ⭐ REPAIRED (R8-1) — where the pane boundary falls, and it was never stated
>
> ⛔ **Lazy re-derivation puts a decrease where a user experiences one interaction.** They open a claim
> whose bound was `0.81`; access re-derives; the honest new bound is `0.62`. ⚠️ **Invariant 26 permits
> that *across panes* and forbids it *within an emission sequence* — and v5 never said which one this
> is.** Watching a number fall while you look at it is the exact experience 26 exists to prevent, and it
> would have been built the wrong way by default, because displaying the cached bound first is the
> obvious implementation.
>
> ### **The rule: staleness resolves *before* the first emission. A stale claim is never displayed with its stale bound. Access re-derives, then emits a new pane from emission index 0.**
>
> ⭐ **The prior bound is not hidden — it is shown as *labelled history*, with its own TT**, which is
> what the claim ledger is for. **A revision the user can see the shape of is the product; a number
> that slides while they read is a bug.** Invariant 49.
>
> ⭐ **And it composes with F-18's per-index calibration for free:** the new pane starts at index 0, so
> the index-0 calibrator applies, exactly as it would for a fresh investigation. **No new calibration
> stratum appears.**

⭐ **Steady-state ledger cost leaves the scale backlog as a *storm* risk and re-enters it as a *staleness*
risk** (§8.3). ⚠️ **The failure mode moved rather than vanishing:** the system can no longer fall over
under a correction storm, and it can now accumulate a large population of stale claims that are true
only as of their delivery time. **Stale-claim population and re-access rate become monitored numbers,
and the first is a product-quality signal, not an infrastructure one.**

## 3.4 A4 · Types

FCA only for polymorphism `[G4]` · PG-HIVE as the workhorse · `k ≤ 5` bisimulation depth `[G3]` ·
data-aware bisimulation is **PSPACE-complete**, so enforce a **locality bound** · version, diff, pin.

⚠️ **`k` ≠ `K`** — `k` is bisimulation depth; **`K` is B7's event-type count**, a **declared bounded
projection** of the type system, not the FCA lattice.

⭐ **The parameterized family is a coordination-adjacent feature** (§4.10).

⚠️ **New in v4 (F-13): a type-system promotion is a causal-model event.** See §3.7.

## 3.5 A5 · Relations

⛔ Never reify · qualifiers first-class `[G3]` · one canonical direction, materialized inverses
**tagged** · split `source_kind` declared vs extracted · GLiNER2 for the long tail.

> ### ⭐ PROMOTED (P11-2) — the reference relation is an extraction TARGET, not an incidental predicate
>
> ⚠️ **Invariant 55's `independence` collapses the reference closure** — *"A cites B"* — to report how
> many **distinct** sources support an answer. ⛔ **Pass 9 assumed that relation is reliably extracted
> and never made it a target.** A missed citation does not fail loudly; **it silently reports two
> independent sources where there is one**, and over-stating support is the unsafe direction.
>
> ⛔ **And it cannot be retrofitted.** Extraction is write-path; recovering missed citations means
> re-extracting the corpus, and Phase 0.5 test 5 exists because a 90-day-old span may no longer resolve.
>
> ⭐ **The reference relation is a named extraction target with its own measured recall**, alongside the
> entity types — not a member of the vocabulary that happens to fire. ⭐ **Until that recall is measured,
> `independence` declares its collapse a LOWER BOUND** — *"at least this much is derivative, possibly
> more"* — which errs toward under-claiming breadth. **Invariant 62.**



⚠️ **Inverse-relation mechanism:** inflation occurs at **non-idempotent `⊕` — B3's Noisy-Or**
(`1−0.2·0.2 = 0.96`), not in the Viterbi reading (`x⊗x = 0.64` — *deflation*). **The invariant targets
the aggregation step.**

⭐ **New consequence (F-8):** A5's **induced cross-source relations are not vendor-shared**, which is
what makes §3.8's rule-body sharing rule necessary.

## 3.6 A6 · Constraints, completeness, and negation

⭐ **Mined constraints are detectors, never validators. Architectural, not configurable.**

⭐ **Completeness is a derived fact, not an oracle output.** The provable primitive is
`enumerated(source, stream, as-of source-time T, scope = credential C, count N)`. Valid-time
completeness and negation are **derivations over it**, naming their assumptions (`ε`, scope).

⭐ **Scope is in every negative claim's receipt** — ⚠️ stating *that* an unreadable scope existed,
**never which one** (invariant 19).

> ### ⭐ REPAIRED (F-10) — temporal ordering could not be enforced over a partial order
>
> ⛔ v3 made temporal ordering the **one** mined class with enforcement authority, justified as
> *"violations are genuine data bugs — clock skew, timezone errors."* ⚠️ **A3's entire contribution is
> that clock skew is modelled as uncertainty, not treated as an error**, and for overlapping intervals
> *"resolved after created"* is **satisfiable but not entailed** — enforcement has no defined
> semantics.
>
> **Temporal-ordering constraints fire only when the intervals are disjoint** (an entailed violation).
> **Overlapping intervals raise abstention reason code 1**, not a violation. The constraint is provable
> again, and it reuses machinery already in the plan.

> ### ⭐ REPAIRED (F-6) — erasure could manufacture a negative claim
>
> ⛔ Negation is a **closed-world** derivation inside an asserted-complete region. Crypto-shred the one
> record that was the counterexample and the closure has a **hole**, not a neutral absence:
>
> ```
> Before:  12 enumerated; one is a reply    → "someone responded"   ✅
> After:   12 enumerated; the reply is gone → "nobody responded"    ⛔ valid receipt, false claim
> ```
>
> Reason code 7 covered erasure removing support for a **positive** claim — the opposite direction.
>
> ### **The rule: any completeness derivation whose scope contains a keyref tombstone must abstain (reason code 7, re-scoped), or record *that* the region contains an erasure — ⛔ never which record, and never which scope.**
>
> The tombstone is what makes this cheap: §3.10 already keeps it. Seed operator 13 tests it (§9.3).
> ⭐ **An out-of-scope tombstone returns invariant 18's uniform response and no reason code at all.**
>
> ⛔ **Why the disclosure half is worded that narrowly (P6-2).** A first draft said *"abstain **or state
> the erasure in the receipt**."* ⚠️ **Naming an erased record confirms a record existed** — which
> invariant 19 forbids for scopes (*"state that an unreadable scope existed, never which"*) and
> invariant 18 forbids across the tenancy boundary. **The disclosure fix for one failure mode created
> another**, and the repair is to apply invariant 19's existing discipline to a second kind of hole.

**Per-class authority** is otherwise unchanged: datatype ✅ enforce · cardinality enforce only where
vendor-declared · domain/range enforce for declared · functionality detect only · ⚠️ **disjointness
never mined** · IOP shapes detect only · completeness asserted, not induced.

## 3.7 A7 · Scale, incrementality, drift

| Decision | Detail |
|---|---|
| ⛔ **"Hub quarantine" split in two (F-14)** | v3 claimed one lever paid **four times**. ⚠️ **ER purity is write-time (§3.2, built). Treewidth, retrieval bias and latency are read-time and were specified nowhere.** They cannot be the same mechanism: the ER veto *removes* hubs from the entity graph, while the read path must keep them **reachable but not expandable** — an investigation about the shared triage board legitimately needs it |
| ⭐ **The traversal degree cap — DESIGNED (R-3)** | A read-path budget that bounds expansion by node degree while preserving reachability. **This is the lever §4.3's latency budget and §4.5's recall floor both depend on.** ⛔ **v4 budgeted against it twice and never specified it.** ⭐ **Specified below**, with two parameters that must be pinned in the receipt |
| **Recourse** | Deterministic **worst-case recourse of 1 per update** is published for **center-based** clustering, which A2 chose. ⚠️ Verify transfer against the primaries |
| **Compatibility classes, not churn thresholds** | Schema-registry semantics, **`_TRANSITIVE` only** |
| **Migration catalog + dual-run soak** | ⭐ **Cluster split is the first entry.** ⭐ **Type split is the second** (F-13). ⭐ **NEW (R8-3): both are now triggers of §3.10's invalidation sweep** — they invalidate **materialized rule heads** as well as claims, by the same index lookup. **Same discipline, one layer down** |
| ⭐ **Type promotion gates on causal re-estimation (F-13)** | B7's `K²` triggering functions are indexed by A4's event types. A type split invalidates every function touching it, and a Hawkes process needs a long history to re-estimate. **A type-system promotion blocks on re-estimation, or B7 abstains for affected types until it completes.** Invariant 28 already requires the pin — this applies it |
| ⭐ **Three gates compose (P6-5)** | ⚠️ A type-system promotion is now gated by **invariant 12** (churn), **invariant 29** (compatibility class, `_TRANSITIVE`) **and invariant 42** (causal re-estimation), and nothing said how they combine. **All three must pass.** They are independent checks on one transition, not alternatives |
| **A compatibility-classified diff stream** | Consumers auto-apply BACKWARD changes and gate on breaking ones. ⚠️ **Subject to invariant 18** (F-7) |
| **Compatibility-check the customer's dbt PR** | Available only because we consume a version-controlled artifact |
| **Embedding drift** | Recall-only, not correctness |

> ### ⭐ DESIGNED (R-3) — the traversal degree cap
>
> The requirement §3.7 states and v4 never met: hubs must stay **reachable but not expandable**. An
> investigation about the shared triage board legitimately needs that node; expanding its 40,000
> incident edges is what destroys the latency budget and biases retrieval toward it.
>
> ### **The mechanism: a node of degree > `θ` may be entered, cited and returned, but is expanded along at most `b` incident edges, chosen by A\*Net's learned priority. Truncation is emitted, not swallowed.**
>
> | Parameter | What it is | Set from |
> |---|---|---|
> | **`θ`** | Degree above which a node is *capped* | ⭐ **Phase 0.5 test 4** — the degree distribution of real root causes, per tenant. Set above the observed root-cause degree, so the cap never truncates the answer class it exists to find |
> | **`b`** | Incident edges expanded at a capped node | The latency budget (§4.3), tuned against test 3's treewidth |
>
> **Four properties, and each is doing a job:**
>
> 1. ⭐ **Reachability is untouched.** A capped node is still visited, still enters a path, still appears
>    in evidence. Only its *frontier contribution* is bounded. This is the distinction the ER hub veto
>    cannot make, and it is why §3.2 and §3.7 are two mechanisms (F-14).
> 2. ⭐ **It composes with EES rather than fighting it.** A\*Net's learned priority is already the
>    inadmissible ordering heuristic (§4.2); the cap reuses it to choose *which* `b`, so no new scoring
>    machinery appears on the critical path.
> 3. ⭐⭐ **The recall floor does not depend on `θ`.** R-2 makes rule firing an index read over
>    materialized heads, which is **degree-blind by construction** — so a low-degree root cause reachable
>    only through a capped hub is still found by rules even when traversal truncates. ⭐ **That is what
>    makes `θ` safe to set aggressively**, and it is the whole reason R-2 and R-3 had to land together.
> 4. ⚠️ **Truncation is a completeness event.** Every capped expansion increments the same
>    `pruning_budget` field F-15 already added to the emission (§4.9), so `explored_completeness` stays
>    true rather than becoming a second false completeness claim.
>
> ⛔ **The defect v4 could not have had, because the mechanism did not exist: `θ` and `b` change what
> was explored, so a receipt that does not pin them is not re-executable.** Invariant 11 says
> re-execution reproduces and invariant 28 says receipts pin versions — ⚠️ **but both were written about
> *artifact* versions, and these are read-path *parameters*.** A receipt re-executed under a different
> `θ` differs for a reason that is neither *"versions matched"* nor *"versions moved"*, which would
> break §4.9's three-way outcome — the customer-facing verification story. ⭐ **`θ` and `b` join the
> pinned set** (invariant 46). ⭐ **`k` and `ℓ` were already reported with budget saturation (§4.6); this
> puts the traversal parameters on the same footing.**
>
> ⚠️ **What is still unmeasured:** whether one `θ` per tenant is enough, or whether it must vary by
> relation type. **Phase 0.5 test 4 answers the first and is silent on the second.**

## 3.8 A8 · Multi-tenancy

ULTRA-class, **no per-entity or per-relation parameters** · only 1 of 5 learned artifacts may cross ·
**share rule *bodies*, re-estimate confidence per tenant.**

> ### ⭐ REPAIRED (F-8) — rule bodies are entity-free; the *set* of bodies is not
>
> B3 §5 argued rules are *"safer still"* than ULTRA because they are quantified over variables. **The
> bodies are entity-free. Which bodies exist is a function of the tenant's data** — and A8 §3.2
> already named exactly this channel (*"structural signatures"*) for ULTRA's GNN weights, then B3 did
> not apply the test to itself.
>
> The exposure is sharpest where B2's protection is weakest: B2 §6's safety argument is that the
> relation vocabulary is **vendor-shared**. ⚠️ **A5's induced cross-source relations are not.**
>
> **A rule body crosses a tenant boundary only if every relation in it is declared rather than
> induced.** Bodies containing any A5-induced relation are tenant-scoped. Machine-checkable, and it
> joins the same CI test as invariant 9.
>
> ⛔ **REPAIRED (P6-1) — the first wording of this gate broke invariant 33.** *"Every relation is
> **vendor-declared**"* requires the reasoning layer to know **which vendor** a relation came from, and
> **invariant 33 forbids any reasoning-layer component from referencing a named vendor.** ⭐ **The gate
> tests A5 §3's existing `source_kind` boolean — `declared` vs `extracted` — and never a vendor
> identity.** The machinery was already specified in A5; only the wording reached for something it was
> not allowed to have.

⛔ **A8's own wording stands:** *"an **absence-of-mechanism argument, not a proof of privacy**."*
⚠️ [Graph Copycats (PoPETs 2026)](https://petsymposium.org/popets/2026/popets-2026-0050.php) shows
student MLPs leak membership with no entity table. **Schedule the adversarial review before the SOC 2
item.**

⭐ **A\*Net, TRIX, Grate — and now RED-GNN if adopted — all enter the CI compliance table.** ⚠️ A\*Net
is the read path's default and was **omitted from the table for two passes** (C2 §5.2, unfixed in v3,
fixed here).

## 3.9 A9 · Multi-format ingestion

Extraction is another `⊗` · frozen versioned artifacts · ⛔ **no VLM or LLM reads tenant files** ·
differential extraction · header/body split · **images are citable evidence, not derivable facts**.

⭐ **Quarantine degrades, never rejects** — per-document, rate-monitored, falling back to
visible-only-plus-flag. ⭐ **Raw and extraction artifacts are encrypted per subject** so §3.10's
erasure works.

> ### ⭐ REPAIRED (F-21) — degraded documents were not re-executable
>
> Differential extraction produces **two** extractions; degradation ships the **visible-only** one. The
> receipt recorded `(extractor, version)` and not which. ⛔ **Invariant 11 (re-execution reproduces)
> failed on every degraded document — and degradation is triggered by exactly the documents an
> attacker is probing.**
>
> **`source_signal_id` becomes `(file_id, extractor, version, mode)`.** One field.

## 3.10 Cross-cutting: erasure, and the accelerant interface

⭐ **Erasure via crypto-shredding**, explicitly recognized by **EDPB, UK ICO and CNIL**. Encrypt per
subject; destroy the key; keep a **keyref tombstone**; **append an erasure fact**. The provenance
architecture makes erasure *easier*, because circuits address content by identifier.

⚠️ **And the tombstone is load-bearing in a second way (F-6):** §3.6's completeness derivations must
see it and abstain. **Erasure is not a neutral absence inside a closed-world region.**

> ### ⭐⭐ GENERALIZED (R-1, R-2, R8-3) — one invalidation sweep, four triggers
>
> ⚠️ **A third and fourth load-bearing use, both introduced by pass 7's own repairs.** Erasure destroys
> a key; **derived artifacts computed from that key's plaintext do not vanish with it**, and pass 7 adds
> a store of them.
>
> ⭐⭐ **And chasing §8.10's migration-catalog row (R8-3) produced a better object than the four separate
> mechanisms it replaces.** *What does a type split do to a materialized head?* is the same question as
> *what does an erasure do to one?* — **a fact that grounded a head is no longer the fact it was.**
>
> ### **One sweep. Four triggers. One index lookup — heads carry their groundings, so every trigger dirties by the same mechanism.**
>
> | Trigger | Dirties heads whose grounding… | § |
> |---|---|---|
> | ⭐ **Erasure** | references the erased `source_signal_id` | §3.10 |
> | ⭐ **Signal withdrawal** | references the withdrawn signal (DRed) | §4.4 |
> | ⭐ **Type split** (A4) | references a split type — ⚠️ **and it composes with invariants 12, 29 and 42: promotion already gates on three checks, and now also dirties** | §3.7 |
> | ⭐ **Cluster split** (A2) | references the entity that split | §3.7 |
>
> ⭐ **Two of the four were already in the migration catalog** as *"invalidate, don't re-derive"* for
> claims. **They now do the same thing one layer down, for heads**, which is the same discipline
> applied consistently rather than a new rule. Invariant 51.
>
> **What the sweep touches on erasure specifically, and on erasure's own clock:**
>
> | Object | Action | ⭐ Eager? |
> |---|---|---|
> | The key | Destroyed | ✅ |
> | Keyref tombstone + erasure fact | Written | ✅ |
> | ⭐ **Claims whose scope contains the tombstone** (R-1) | **Withdrawn** | ✅ **Yes — a ledger write, not a read path.** The legal obligation is discharged by withdrawal, not by producing a replacement |
> | ⭐ **Materialized rule heads grounded in the erased `source_signal_id`** (R-2) | **Dirtied** | ✅ **Yes.** Heads carry their groundings, so this is an index lookup. ⛔ **Without it, a firing outlives its evidence** |
> | Replacement derivations | — | ⛔ **No. Lazy, on next access**, and they may raise reason code 7 |
>
> ⭐ **The discipline that makes this coherent: every eager step is a write, every lazy step is a
> derivation.** Erasure never triggers a read path, and it never leaves a derived artifact standing on
> destroyed evidence. **Both halves are required, and v4 had neither because neither object existed.**

⭐ **The declared-artifact interfaces — accelerant, never dependency:**

```
declared_identity(tenant)   → [matching dependency] | []
declared_vocabulary(tenant) → [type, relation, cardinality] | []
declared_metrics(tenant)    → [metric definition + value] | []
```

**All return empty by default; induction covers the gap.**

---

# 4. Read path

## 4.1 B1 · Question → query

*"Why did activation drop"* has **no Cypher translation and no SQL translation** — it is an
**investigation invocation**. Intent classification + slot filling over bounded templates · **BLINK**,
not GENRE · time resolved against our own release calendar first.

⭐ **B1 is encoder-only — REPAIRED (P6-3).** ⚠️ §5's inherited permission table still allowed generative
**intent classification** and generative **entity linking as a candidate generator**. Both read the
**tenant-authored question**, which invariant 40 forbids. ⭐ **The parser is an intent classifier plus a
BLINK bi-encoder/cross-encoder, both BERT — no generative model at any stage.** This is what B1 §1
always specified; the permission table simply never caught up, and v4's strengthened Rule 1 makes the
gap visible.

⭐ **Abstention is the verifier** — emit a distribution, never a silent top-1.

⭐ **B1 is the latency-critical component** — first emission is parser-bound.
⭐ **A granularity slot** lets a question request a type-system reading.
⚠️ **Templates serve two consumers with different structural requirements** — B4 needs them
**tree-structured**; B7 needs the event types they touch to stay inside `K`. **State the joint
constraint at template-definition time.**
⚠️ **OUTSTANDING:** B1's influence-not-timing line is **still unsigned** — §11.

## 4.2 B2 · Path-based reasoning, and progressive derivation

| Decision | Detail |
|---|---|
| ⛔ **The unification, corrected** | NBFNet's traversal is generalized-Bellman-Ford-**shaped**, so a provenance semiring is carried on the same schedule. **One traversal carrying two computations — not one computation read two ways** |
| ⭐⭐ **Two readings, one traversal (F-1)** | The traversal carries **one** provenance circuit. **Viterbi** reads it for `bound`, the residual gap and the ARA\*/EES schedule; **Gödel** reads it for evidence (§4.6). ⚠️ **The emission schema carries both, labelled** |
| ⭐⭐ **Progressive derivation** | Absorption makes refinement **monotone**: the displayed **confidence rises as a sound lower bound**, and the **evidence set shrinks toward minimality**. ⭐ Both directions are strengthenings |
| ⭐ **`explored_completeness` — REPAIRED (F-15)** | ⛔ v3: *"**No unexplored derivation** can exceed X."* **False.** A\*Net prunes **before** the frontier forms, so a pruned derivation never enters the bound — and the claim ships inside a customer-verifiable receipt. ⭐ **Restated: *"no unexplored derivation **within the visited frontier** can exceed X"*, and the pruning budget plus its saturation are emitted in the same field.** An honest weaker claim is worth more than a strong false one, and this product is the argument for that. ⭐ **Extended (R-3): degree-cap truncations increment the same budget** — the cap is a second source of unexplored frontier and must not become a second silent one |
| ⭐ **ARA\* + EES** | ARA\* gives the anytime schedule. **EES separates guidance from bounding**: A\*Net's learned priority orders the frontier (inadmissible, informed); **`h = 1`, the semiring identity, certifies the bound — admissible and free**, because Viterbi's `⊗` is decreasing. ⚠️ **This works in Viterbi and not in Gödel** (§2.2) — a second reason the split is not cosmetic |
| ⭐ **Stream the receipt as sound, the score as provisional** | The learned score is **not** monotone. ⛔ **A displayed confidence may never decrease *within an emission sequence*** (invariant 26, scoped — §6) |
| ⭐ **Score-vs-receipt gap** | Computed per answer; visible and shrinking during streaming; raises reason code 6 |
| **Scaling** | A\*Net, ~10% of nodes/edges. ⚠️ Pruning makes recall approximate — ⭐ **and a recall floor is required** (§4.5) |
| ⛔ **No distilled or path-free model is the authority** | The field's largest speedup (**776×**) is unavailable — a distilled MLP has no paths. ⚠️ **Wording repaired (F-16)**: path-free models may narrow domains and rank candidates; a path-carrying computation decides |
| **Caching** | **Graph-structural state only** |
| ⚠️ **Benchmark instance nine** | A\*Net/NBFNet's edge over rule-based methods is **substantially a dataset artifact** |
| ⭐⭐ **`recall_estimate` — NEW (P11-1)** | ⛔ **The two completeness fields both certify things about the frontier we visited. Neither can see past it.** ⭐ **A sampled capture-recapture estimate of what the search missed, emitted with every investigation, labelled an estimate** — see below |

> ### ⭐⭐ DESIGNED (P11-1) — recall observability, the last uncovered path to a confident-wrong answer
>
> ⛔ **The gap, stated exactly.** `explored_completeness` says *"no better derivation **within the
> visited frontier**."* `data_completeness` says *"we enumerated N records in scope C."* ⚠️ **Both are
> true and neither answers the question that matters: was the frontier the right SHAPE?**
>
> **A traversal that pruned the true cause reports a clean bound over a frontier that never contained
> the answer** — and ⛔ **every other honesty mechanism in this program then reinforces it**: the
> receipt is valid, the confidence is calibrated, the evidence is minimal, the qualifiers are green.
> ⚠️⚠️ **Everything on screen is true and the answer is wrong, which is the one failure a reader cannot
> detect.**
>
> ### **The rule: every investigation emits a `recall_estimate` — an estimate of how much of the relevant evidence the search actually reached. ⛔ It is an ESTIMATE, it is labelled one, and it is never a completeness claim.**
>
> ### ⛔ CORRECTED (P12-1) — the first draft named three retrievers this document does not contain
>
> ⚠️ **P11-1 specified capture-recapture over *"ANN over embeddings · lexical match · bounded PPR from
> the anchors."*** ⛔⛔ **Verified at the time of the review: `PPR` occurred exactly once in the whole
> document — in that one sentence — and `BM25` zero times.** ⚠️ *(Both now recur in this correction
> block and in §0.10, which quote the defect; the grep that matters is the one over §3–§4, where
> neither has ever appeared.)* ⛔ **There is no lexical retriever and no PPR retriever in §4.** That design was
> imported from a different system and never checked against this one, which is **P11-3's own pattern,
> committed in P11-3's own pass** — and worse than the other three instances, because a mis-stated cost
> can be measured and a mis-stated component cannot.
>
> ⭐ **Re-derived over what the plan actually specifies — and it is a better basis, because two of the
> three are already documented as having OPPOSITE bias:**
>
> | Capture | What it reaches | Its bias |
> |---|---|---|
> | ⭐ **A\*Net traversal** (§4.2) | what the learned walk expanded to | ⚠️ **Degree-biased, and it prunes** — §4.5's chain |
> | ⭐⭐ **Materialized rule firing** (§4.4) | what a rule body grounds, anywhere in the graph | ⭐ **Degree-BLIND by construction** — the plan's own words: *"a degree-blind second derivation source"* |
> | ⭐ **Anchor seeding** (§4.1) | what the question's own entities link to | Question-anchored, not graph-shaped |
>
> ⭐⭐ **The middle row is why this works at all.** Capture-recapture needs captures that fail
> *differently*, and R-2 already built one whose whole design property is that it does not care how
> connected a node is. ⚠️ **The other two share representations** — BLINK's seeds feed the traversal —
> **so there is really one strongly independent capture, not three**, and P12-2 below is the consequence.
>
> ⛔ **A lexical retriever is real scope and is deliberately NOT taken here.** It would add a genuinely
> different failure mode, and it is the named escalation if the estimator proves too weak in Phase 3 —
> **but adding a component to §4 in a repair block is how P11-1 went wrong**, and it is not smuggled in
> the same way twice.
>
> ### ⭐ The three probes — and they are NOT equally trustworthy (P12-3)
>
> | Probe | Asks | Assumes | ⭐ Trust |
> |---|---|---|---|
> | ⭐⭐ **Leakage** | *are there relevant 1-hop neighbours of what we kept that were never reached?* | ⭐ **Nothing about the retrievers** — it reads graph structure around the kept set | **Highest** |
> | ⭐ **Saturation** | *is anything still NEW at the margin?* | ⚠️ that the captures are diverse — **correlated captures stop finding things together**, so a covered *region* reads as a covered *graph* | Middle |
> | ⚠️ **Capture-recapture** (Chapman) | *how large is the population, given how much the captures agree?* | ⛔ **independence, which we do not have** | **Lowest** |
>
> ⛔ **The verdict is the WORST of the three**, never an average — a program whose primary metric is the
> rate of confident false claims does not get to average away its own warning. ⭐⭐ **And worst-of-three
> turns out to be load-bearing for a reason P11-1 never articulated: the over-stating leg can never win
> a minimum.** ⚠️ **That is partial protection, not full** — if all three read optimistic together, the
> minimum is still optimistic — **which is why P12-2's bound is required on top of it.**
>
> ### ⛔⛔ REPAIRED (P12-2) — the bias runs the UNSAFE direction, and it peaks where the estimate matters most
>
> ⛔ **The arithmetic, which P11-1 buried as a footnote.** Chapman is `N̂ = n₁n₂/m`. Positively
> correlated captures **inflate the overlap `m`** → `N̂` **deflates** → `recall = found/N̂`
> **inflates.** ⚠️ **Correlation does not add noise here; it systematically over-states recall.**
>
> ⛔⛔ **And §4.5's compounding chain is still on the page:** *"the answer is low-degree (B5) × A\*Net
> prunes using those same weak representations."* **The captures fail TOGETHER on exactly the
> low-degree, weakly-represented nodes the estimate exists to detect.** ⚠️⚠️ **So the mechanism billed
> as closing the last path to a confident-wrong answer would return its most reassuring number in the
> one case it was built for.**
>
> ### **The rule: capture-recapture yields an UPPER BOUND on recall, declared as one, until retriever independence is measured. The emitted phrasing is *"recall is at most X"*, never *"recall is X."***
>
> ⭐ **Why an upper bound is the safe direction:** if the truth is lower, the warning fires **more
> often**, not less. ⭐⭐ **And it is exactly the discipline P11-2 already applied to `independence`** —
> a lower bound on derivative support, because over-stating *breadth* is unsafe there. **Same shape,
> opposite direction, and the symmetry is the evidence that this is the right repair rather than a
> patch.** ⚠️ **Measuring the independence is a Phase 3 job and is listed as one; until then the bound
> is not a temporary label but the honest reading.**
>
> ⭐⭐ **`O(set in play)`, never `O(|V|)`.** Every probe reads only the sets already in hand plus a
> one-hop boundary. **That is the only shape that survives at 10⁷ nodes**, and it is why this is
> affordable at all. It runs **after the answer is assembled**, so ⛔ **it can never delay or change the
> verdict** — a failed estimate omits the field and nothing else.
>
> ### ⛔ Three things it is NOT, because each is a collision waiting to happen
>
> 1. ⛔⛔ **It is not a third completeness clock.** §13 already warns that *"complete"* named two clocks
>    and that F-15 came from exactly that. **`data_completeness` is PROVABLE** (an enumeration over a
>    named scope); **`recall_estimate` is STATISTICAL.** ⚠️ **Presenting an estimate where §3.6 promises
>    a derivation would be the most damaging shared-word failure this document has produced**, because
>    it is the difference between *"we checked"* and *"we think we probably checked."* It carries its own
>    name, and §13 carries the row.
> 2. ⛔ **It never enters `bound`** (invariant 53's rule, third application). A confidence that blends
>    support strength with search coverage cannot be calibrated.
> 3. ⚠️ **It states its own assumption.** Capture-recapture assumes the retrievers are independent, and
>    **they are not perfectly** — they share a corpus and partly share a representation. ⭐ **The receipt
>    says so**, in the same field, exactly as `explored_completeness` carries its pruning budget.
>
> ### ⭐ What a thin estimate DOES — and it is different for negative claims
>
> | Claim shape | A thin `recall_estimate` | Why |
> |---|---|---|
> | ⭐ **Positive** — *"this caused that"* | **A field, and it gates the action gate** (§4.10) | The derivation succeeded and the evidence is real; the reader needs to know it may be partial. **Not an abstention** — P6-B's rule |
> | ⛔⛔ **Negative** — *"nobody responded", "no deploy touched this"* | ⭐ **Raises reason code 3** | **Absence plus poor coverage is precisely what code 3 already means.** ⚠️ *"I found nothing"* from a search that reached 40% of the graph is not a finding, and this is the one place a thin estimate must stop an answer rather than annotate it |
>
> ⚠️ **The number to expect, from the one comparable measurement anyone has run:** a plain top-k search
> over a real 200-candidate pool estimated **~41% recall, verdict THIN**, and named 61 relevant records
> it never retrieved. ⛔ **If that transfers, more than half the relevant evidence is routinely
> unreached** — which is an argument for the instrument, not against the product, and it is exactly the
> kind of thing that is invisible without one.

## 4.3 The latency budget

| Stage | Estimate |
|---|---|
| **B1 parse** | **50–200 ms** |
| Layer-1 expansion, ⭐ **under the degree cap `(θ, b)` — now designed (R-3, §3.7)** | tens of ms |
| First EES bound (Viterbi) | ⭐ free |
| ⭐ **Time to first emission** | ⭐ **~200–400 ms — parser-dominated** |
| ⭐ **Rule firing — REPAIRED (R-2)** | ⭐ **Index read over materialized heads.** ⚠️ **Plus a dirty-head recompute when a withdrawal touched the head since last read** — bounded by DRed over one head, not a full-graph join |
| Time to converged answer | seconds, reduced by the degree cap + **consumed join paths** + A\*Net's budget |

> ⭐ **The first emission is a parser problem, not a graph problem.** ⭐ **Both rows v4 flagged as
> unmeasured *and* load-bearing now have a mechanism** — R-3 designs the cap, R-2 moves the join to the
> write path. ⚠️ **What moved rather than vanished:** the rule-firing cost is now **write
> amplification** (§8.3), and the read path inherits a **dirty-head tail latency** that D4's
> time-to-first-emission measurement must cover. **Measure the tail, not the mean** — the dirty case is
> exactly the case where a correction just landed, which is the case a user is most likely to be asking
> about.

## 4.4 B3 · Rules — first in the build, and now the recall floor

SAFRAN is still SOTA for interpretable link prediction · **the safest cross-tenant object, subject to
§3.8's vendor-declared restriction** · rules define the expectation against which anomalies are
visible.

⭐ **Rules precede paths:** cheaper, stronger receipts, safer cross-tenant artifact, still validated
SOTA, **and unaffected by the broken unification.**

> ### ⭐ DECIDED (F-20) — rules fire over the **full graph**
>
> ⚠️ v3 never said which graph rules run over at query time, and **the answer decides whether the
> recall floor is needed.**
>
> **Rules fire over the full graph.** They are mined offline with an anytime budget. Therefore:
>
> - ⭐⭐ **Rules escape the B5×B2×B7 recall chain entirely.** A rule firing on a low-degree node A\*Net
>   would have pruned still produces a derivation with a receipt. **Rules are a degree-blind second
>   derivation source — which is what §4.5 was asking for.**
> - Rule derivations are **trees**, so they take the Huang & Chiang path in §4.6, not MultiDijkstra.
>
> ⛔ **The cost claim is withdrawn, and this was the weakest load-bearing assertion in v4.** A first
> draft called full-graph firing *"an indexed lookup, not a traversal."* ⚠️ **That is not established.**
> Firing a rule means **finding all groundings of its body**, and an AMIE-style body of up to 3 atoms
> over a 10⁷-node graph is a **multi-way join**, not a lookup. Against a *bounded* A\*Net traversal it
> could be **worse**, not better — and degree skew hits joins at least as hard as it hits traversal.
>
> **What is actually established:** rules are mined **offline** with an anytime budget, and their
> firing is **degree-blind** — which is the property §4.5 needs.

> ### ⭐⭐ REPAIRED (R-2) — firings are materialized at write time, so the lookup claim becomes true
>
> ⛔ v4 named two mitigations and designed neither, then left the recall floor resting on an
> unestablished cost model **on the critical path.** ⭐ **The first mitigation is now the design.**
>
> ### **The rule: rule firings are maintained as an incremental materialized view over the graph. Query-time firing is an index read over materialized heads. The multi-way join moves off the read path and onto the write path, where it is incremental.**
>
> ⭐ **This is standard incremental view maintenance, and the plan already sits on the right algebra:**
>
> | Change | Algorithm | Cost | ⭐ When it runs |
> |---|---|---|---|
> | **Insertion** — new fact, backfill | **Semi-naive** delta evaluation | Proportional to the delta, not the graph. Monotone: heads only gain support | ⭐ **Eagerly.** It is cheap and it keeps reads sound |
> | ⛔ **Deletion** — signal withdrawn, TT closed, erasure | **DRed** (delete-and-re-derive) | ⚠️ **Expensive.** Absorption's `⊕` is `max` in both readings, and ⛔ **max-aggregation is not self-maintainable under deletion** — if the deleted tuple *was* the max, the head must be re-derived from scratch | ⭐ **Lazily.** Affected heads are marked **dirty** and recomputed on read |
>
> ⭐⭐ **The cost profile matches §3.3's correction profile exactly, and that is not a coincidence.**
> Both split on the same axis: additions are cheap and monotone, withdrawals are expensive and rare.
> **R-1 made claim re-derivation lazy on withdrawals; R-2 makes head re-derivation lazy on the same
> class, by the same argument.** One discipline, two layers — *nothing expensive runs eagerly, and
> nothing unsound is ever read.*
>
> **Four things this preserves, and one it costs:**
>
> - ⭐⭐ **Degree-blindness survives**, which is the only property §4.5 actually needed from full-graph
>   firing. Maintenance is over the delta, not the traversal frontier, so a low-degree node behind a
>   capped hub still produces a materialized head. ⭐ **The recall floor is now independent of `θ`**
>   (§3.7).
> - ⭐ **Receipts are unaffected.** A materialized head carries the `source_signal_id`s of its
>   grounding — it must, for §4.9 — so the tree handed to Huang & Chiang k-best (§4.6) is the same
>   object it would have been.
> - ⭐ **Tenancy is unaffected.** Rule *bodies* may cross a boundary under invariant 39; **firings are
>   groundings over tenant data and never cross.** The materialized store is per-tenant by construction.
> - ⭐ **The fallback is unchanged.** If write amplification proves unaffordable, §4.5's
>   degree-stratified budget is still there and this decision reverses to v4's position.
> - ⚠️ **The cost: write amplification.** Every ingested fact now triggers delta evaluation across every
>   rule whose body it can ground. ⭐ **This replaces "full-graph rule-firing latency" in §8.3 — it is a
>   smaller and much better-understood risk, on the path that can absorb it, but it is a real one and it
>   is unmeasured.**
>
> ⛔ **The hole R-2 opens (R-7).** ⚠️ **A materialized head derived from a signal that is later
> crypto-shredded is a stored derived fact whose support no longer exists** — the firing persists after
> its evidence is destroyed, which is precisely the shape F-6 warned about in the other direction.
> ⭐ **§3.10's erasure sweep must dirty every materialized head grounded in the erased
> `source_signal_id`** (invariant 45). The heads carry their groundings, so the sweep is an index
> lookup; **it just has to exist, and in v4 there was nothing to sweep.**
>
> ⚠️ **R-2 made one open question pressing — firings now persist, so an impermissible firing is durable
> rather than transient.** ⭐ **Closed immediately below.**

> ### ⭐ REPAIRED (R8-2) — where a rule may fire, split by body
>
> ⚠️ **Open since pass 6.** §3.6 forbids *mining* outside an asserted-complete region and says nothing
> about *firing*.
>
> ⭐ **The two halves of the question have opposite answers, which is why one rule could not cover it:**
>
> | Body | Fires where | Why |
> |---|---|---|
> | ⛔ **Contains a negated atom** | **Inside an asserted-complete region only** | It is a **closed-world** derivation. Outside a region where enumeration is known, *"no such fact"* means *"none that we saw"* — §3.6's whole argument, and F-6's hole |
> | ⭐ **Purely positive** | **Anywhere** | ⭐⭐ **Provenance soundness never needed completeness.** A grounding is a set of real signals with real spans, and the derivation is valid whether or not we know what else exists. **Completeness is a precondition for *negation*, not for *derivation*** — conflating them would have cost the recall floor for nothing |
>
> ⚠️ **The half that does not close, stated as a measurement rather than a claim.** A mined rule's
> **confidence** is a statistic estimated over the region it was mined in. **A head grounded outside
> that region carries an extrapolated number** — sound provenance, uncertain weight. ⭐ **Materialized
> heads are tagged with the completeness class of their grounding**, and **whether confidence transfers
> across classes is a §4.8 probe-harness measurement.** ⛔ **If it does not transfer, the restriction
> tightens to match the mining region — and the tag is what makes that a tuning decision instead of a
> rebuild.** Invariant 50.

## 4.5 B4, B5 · Complex queries, recall, and multi-seed

GNN-QE with **Gödel** semantics ⚠️ *(gradient cost unmeasured — B4's own stated main risk, and ⭐ F-1
raises the stakes: Gödel is now the enumeration semiring too, so its gradient sparsity is no longer a
swappable choice)* · tree-structured templates only · negation only inside asserted-complete regions.

⛔ **The compounding recall chain:** the answer is low-degree (B5) × A\*Net prunes using those same
weak representations × B7 attributes only within the visited subgraph.

**The floor is now two mechanisms, in priority order:**

1. ⭐⭐ **Materialized rule firing** (§4.4, R-2) — degree-blind **by construction of the maintenance
   algorithm**, not merely by intent, and first in the build.
2. ⭐ **The traversal degree cap** (§3.7, R-3) — **designed**, `(θ, b)`, receipt-pinned.

⭐⭐ **REPAIRED (R-2 × R-3) — the floor and the lever are now independent.** ⛔ v4 had one unbuilt
mechanism serving as both the recall floor and the latency lever, which is why it warned they *"cannot
be tuned separately."* ⭐ **Because materialized firing is degree-blind, the recall floor no longer
depends on `θ` at all** — so `θ` can be tuned purely for latency, and tightening it costs traversal
recall without touching the floor. **Two knobs, two jobs.** ⚠️ **The floor's own cost moved to write
amplification, which is where the coupling now lives instead.**

> ### ⭐ REPAIRED (F-17) — multi-seed score combination was undefined
>
> B5 §3: *"one A\*Net pass per seed and **combine in the absorptive semiring**."* ✅ Correct for the
> **provenance** channel. ⚠️ **The learned channel has no `⊕`** — per §2.2 it is not distributive and
> not a semiring — and **every investigation is multi-seed** (metric *and* suspected cause).
>
> **Scores combine by max over passes**, consistent with the provenance side and with invariant 26's
> monotonicity, and it is **recorded as a labelled non-semiring operation** so nobody later assumes it
> inherits absorption's properties.

## 4.6 B6 · Evidence — two derivation shapes, two algorithms

⛔ **"Free by construction" is withdrawn.** A1's Dijkstra fence returns **one** derivation; B6 needs the
**antichain**.

| Shape | From | Algorithm | Semiring |
|---|---|---|---|
| **Path** | B2's traversal | ⭐ **MultiDijkstra** `O(ℓ × Dijkstra)` — ⚠️ **gated on Phase 0.5 test 8; Eppstein is the fallback** | **Gödel** (⊗-idempotent) |
| **Tree** | ⭐ **B3's rules**, now full-graph (§4.4) | **[Huang & Chiang k-best parsing](https://aclanthology.org/W05-1506v1.pdf)** | semiring-framed |

> ### ⭐⭐ Why the path shape changed (F-2)
>
> C2 §1.2 concluded MultiDijkstra was unavailable because *"Viterbi's `⊗` is multiplication and
> tropical's is addition. Neither is idempotent."* **Correct, and too narrow.** ⭐ **Gödel's `⊗` is
> `min`, which is idempotent**, and Gödel is 0-closed and totally ordered — inside A1 §5's own fence.
> A1 §5's table lists MultiDijkstra at `O(ℓ × Dijkstra)` for exactly these preconditions.
>
> **This replaces the program's most exposed unproven construction** — C10's Eppstein→monomials
> mapping, carried as *"designed, not built"* since pass 3 — **with a published algorithm from A1's own
> table**, for the path shape.
>
> ⚠️ **Two honest limits.** (1) It is still ℓ-best, so minimality remains **relative to the explored
> subgraph**; the withdrawal of *"minimal by construction"* stands. (2) The ℓ-best set is
> **Gödel-ranked** — best by weakest-link — while the displayed confidence is **Viterbi-valued**.
> Defensible, arguably more defensible, and it must be said in the receipt rather than smoothed over.

> ### ⭐⭐ REPAIRED (P6-A) — one selected derivation set, three readings of it
>
> ⛔ **The first draft of the split let the readings drift apart.** Confidence was the **Viterbi**
> optimum over the global Dijkstra run; evidence was the **Gödel** `ℓ`-best; WSMS responsibility was
> computed over that Gödel set. So a user could see *"confidence 0.64"* alongside *"these three signals
> account for most of it"* — **where the 0.64 came from a derivation not among the three.** Two
> derivation sets, presented as one answer.
>
> **The fix separates three roles that were being served by two runs:**
>
> | Role | Semiring | Object |
> |---|---|---|
> | **Search** — the ARA\*/EES schedule and the residual gap | **Viterbi** | The global frontier |
> | **Selection** — which derivations we keep | ⭐ **Gödel `ℓ`-best ∪ the Viterbi optimum** | See below |
> | ⭐ **Presentation** — confidence, evidence, responsibility | ⭐ **Viterbi read over the *selected set*** | One antichain |
>
> ⭐⭐ **The selected set includes the Viterbi optimum, and that matters more than it looks.** A first
> draft selected in Gödel alone. ⚠️ **The two rankings systematically disagree**: Gödel ranks by
> weakest link, so it favours **long paths with uniformly decent edges**; Viterbi ranks by product, so
> it favours **short paths**. Three hops at `0.9` give Gödel `0.9` / Viterbi `0.73`; ten hops at `0.95`
> give Gödel `0.95` / Viterbi `0.60`. **Gödel prefers the second, Viterbi the first.** Reading Viterbi
> over a purely Gödel-selected set would have been sound but could **understate severely** — safe, and
> potentially useless.
>
> ⭐ **The fix is free.** The Viterbi-Dijkstra run **already computes the optimum derivation** — it is
> what drives the schedule. Adding it to the selected set costs nothing and makes the displayed
> confidence **exactly the global Viterbi optimum**, which is now **guaranteed to be among the evidence
> presented.** Soundness is no longer a bound argument; it is an identity.
>
> ⭐ **Monotonicity survives:** the set only grows with `ℓ` and with exploration depth, so the max over
> it is non-decreasing. Invariant 26 and D2's proof are untouched.
>
> ⭐ **And the residual gap acquires a second, useful meaning:** it now also covers the distance between
> the selected set's value and the global optimum — *"a better derivation may exist that we did not
> keep."* That is a more honest field than the first draft's, not a weaker one.

> ### ⭐ CHECKED (R8-6) — invariant 44 against the other forty-three
>
> ⚠️ **Open since pass 6, which created 44 and could not check it.** ⭐ **Checked now. No conflicts, and
> two things that must be said because they *look* like conflicts:**
>
> 1. ⭐⭐ **44 vs 35.** *"Gödel `ℓ`-best **∪ the Viterbi optimum**"* reads like combining the two
>    semirings, which invariant 35 forbids. **It is not.** ⛔ **Selection is a set operation, valuation
>    is purely Viterbi, enumeration is purely Gödel — and no number is ever formed from both.**
>    ⚠️ **This is precisely §8.8's shared-word trap wearing a union symbol**, and it would have been the
>    next F-1 if left unsaid.
> 2. ⭐ **44 vs 21.** Because the Viterbi optimum is *in* the selected set, the displayed `bound` **is**
>    the global Viterbi optimum. **So the score-gap compares the learned score against an exact object,
>    not against a bound** — which makes 21's *"material gap"* threshold a statement about the model
>    rather than about how much of the graph we happened to explore.
>
> ⭐ **Checked and clean against 12, 26, 27, 36, 43 and 46**: the set only grows, so monotonicity holds;
> minimality stays on the provenance channel; nothing path-free gains authority.

> ### ⭐ SCOPED (R8-4) — responsibility under a truncated frontier
>
> ⚠️ §8.10 asked what R-3's degree cap does to WSMS responsibility. ⭐ **Not a conflict — an omission.**
> **Invariant 44 already makes confidence, evidence and responsibility three readings of *one* selected
> set**, so a narrower frontier narrows all three **identically and cannot desynchronize them** — which
> is the failure P6-A existed to prevent, and it holds under the cap for free.
>
> ⭐ **What was missing is the label.** Responsibility scores are *"responsibility among the derivations
> we kept, from the frontier we visited"* — **the same scope as minimality and `explored_completeness`**
> — and they carry the same `traversal_params` (invariant 46). ⚠️ **An unlabelled responsibility score
> invites the reading *"this signal caused 60% of the answer"* when the honest statement is *"of what we
> explored."***

⚠️ **Before k-best parsing, run a cycle-elimination pass** (C-12). Absorption makes the ⪰-maximal
monomials cycle-free; it does not hand you an acyclic hypergraph.

⚠️ **Minimality is *"minimal among the derivations we explored"*;** `k` and `ℓ` are declared parameters
reported with budget saturation.

⭐ **The antichain is the most reused object in the program after the polynomial** — evidence
presentation, minimality semantics, WSMS responsibility, equivalent-seed detection, and ⭐ **now
claim-ledger re-derivation triggering** (§3.3). Nine uses.

> ### ⭐⭐ DESIGNED (R9-1…R9-5) — evidence qualifiers: the shape of the support, beside its strength
>
> ⛔ **The gap.** `bound` says **how strongly** the answer is supported. **Nothing says what the support
> is *like*.** Two answers reading `bound: 0.84` can be:
>
> | | Answer A | Answer B |
> |---|---|---|
> | Records | 1 | 7 |
> | Independent sources | 1 | ⛔ **1** — six quote the seventh |
> | Currency | observed this morning | ⚠️ open interval, source silent 14 months |
> | Contested | no | ⛔ **yes** — an in-scope record disagrees, `max` picked this one |
> | Read | clean extraction | ⚠️ degraded fallback |
> | Origin | declared artifact | inferred relation |
>
> ⚠️ **Under `⊕ = max` both are `0.84`, and that is correct arithmetic.** ⛔ **A user cannot tell them
> apart, and B is the one that should worry them.**
>
> ### **The rule: the emission carries five qualifiers of the presented evidence. Each is a labelled field. ⛔ Not one of them may ever move `bound`.**
>
> ⭐⭐ **Why they are labels and never weights, and this is the load-bearing constraint.** Folding age or
> independence into the confidence would make `bound` mean two things at once — **and `bound` is the
> object conformal is calibrated on** (§3.1, F-18). A blended number cannot be calibrated, because its
> distribution is a mixture nobody controls. ⭐ **This is invariant 35's doctrine — never form one number
> from two readings — applied a third time**, and it is why R9-1's repair is *not* a decay term.
> Invariant 53.
>
> **The five, and every input already exists:**
>
> | Qualifier | Reads | Says |
> |---|---|---|
> | ⭐ **`currency`** | A3's valid-time interval + per-`(source, stream)` observed refresh rate | *"open interval, last observed 14 months ago"* |
> | ⭐ **`independence`** | A5's reference relation over the selected set | *"7 records, 2 independent"* |
> | ⭐ **`contestation`** | A6's contradiction detectors, **in-scope only** | *"an in-scope record disagrees with this"* |
> | ⭐ **`extraction_mode`** | F-21's `mode` on `source_signal_id` | *"read by the degraded visible-only fallback"* |
> | ⭐ **`origin`** | A5's `source_kind` boolean | *"declared"* or *"inferred"* |
>
> ⭐ **All five are read over the *selected set*** (invariant 44), never over a different set — ⚠️ **a
> qualifier computed over a wider set than the confidence is P6-A wearing a new field name**, and it
> would have been the next one.
>
> ### ⭐ `currency` — the one that needs real design (R9-1)
>
> ⛔ **Three ways to get this wrong, and the naive version hits all three.**
>
> 1. ⛔ **A global "older than 90 days" threshold is meaningless.** A Stripe charge from 2023 is exactly
>    as true today; a service-ownership fact from 2023 is probably wrong. ⭐ **The threshold is derived
>    per `(source, stream)` from the observed refresh rate** — a stream that normally emits weekly and
>    has been silent eight months is unrefreshed; a stream that emits once ever is not. **Same shape as
>    A3's per-connector calibrated `ε`: measured, not set.**
> 2. ⛔⛔ **Only *open-interval state facts* are eligible.** An **event** fact — a charge fired, an error
>    occurred — is closed by nature and **can never be unrefreshed.** ⚠️ **Without this test the
>    qualifier fires on every historical event in the graph and drowns the real signal**, which is
>    R9-5's failure mode arriving on day one. The test is the interval's own open/closed state, so it is
>    machine-checkable and free.
> 3. ⛔ **The threshold must be pinned in `traversal_params`.** ⚠️ **A receipt re-executed under a
>    different currency threshold differs for a reason that is neither *"versions matched"* nor
>    *"versions moved"*, which breaks §4.9's three-way outcome — R-3's exact defect, one field over.**
>    Invariants 46 and 54.
>
> ⭐ **And it is a *coverage* statement, not a truth statement.** The honest sentence is **not** *"this
> is less true"* — it is ⭐ **"I have not looked since March."** That is what `data_completeness` is
> already for, and a **load-bearing** unrefreshed fact raises **reason code 3** (*"cannot confirm —
> coverage incomplete"*, §4.7), which already exists and already means this.
>
> ### ⭐ `independence` — and why the antichain does not already do it (R9-2)
>
> ⚠️ **The antichain removes ⪰-*subsumed* monomials.** *"Record A cites record B"* is **a different
> relation entirely** and no amount of monomial ordering sees it. ⛔ **The antichain is the program's
> most reused object (nine uses) and someone will assume it covers this; it does not.**
>
> ⭐ **Collapse the reference closure over the selected set, then report both counts.** Cost is a walk
> bounded by `ℓ`, not by the graph. **Never collapse them into one number** — *"7 records, 2
> independent"* is two facts and stays two fields.
>
> ### ⛔ `contestation` — and the leak it would have been (R9-3)
>
> **A6's constraints are detectors, never validators** (§3.6), so the contradiction is already found and
> already stored. ⭐ **All that was missing is that nobody shows it.** `⊕ = max` picks the
> higher-confidence side **silently**, and the loser vanishes.
>
> ⛔⛔ **The trap, caught here rather than in pass 10.** ⚠️ **A contradicting record *outside* the
> caller's scope must never be disclosed** — *"something you cannot see disagrees with this"* confirms a
> record exists, which is exactly what **invariant 19** forbids for scopes and **invariant 18** forbids
> across the tenancy boundary. ⭐ **This is P6-2's shape precisely** (the disclosure fix for one failure
> mode creating another), and the repair is the same discipline: **`contestation` covers in-scope
> contradictions only; an out-of-scope one is invisible and raises nothing.**
>
> ⭐ **It is a field, not an abstention code** — **P6-B's rule**: the derivation succeeded, only its
> certainty is qualified, and spending one of eight codes on it would say *"I cannot answer"* when we
> can. ⚠️ **Open for the next pass: whether a contested fact that is the *sole* support deserves a ninth
> code.** It is not decided here, and it should not be decided by whoever notices it first.
>
> ### ⭐⭐ The two-channel rule — because five caveats on every answer is worse than none (R9-5)
>
> ⛔ **§8.6 is the evidence against my own repair.** The automation-bias literature is why the review
> stream must be *"filtered checkpoints, not the raw feed"* — ⚠️ **and a permanent five-caveat footer is
> a raw feed. It gets skimmed, then ignored, and an ignored disclosure is worse than an absent one
> because it launders the omission.**
>
> | Channel | Carries | When |
> |---|---|---|
> | ⭐ **Receipt** | **Every qualifier, always, complete** | Machine-readable. Verification, re-execution and §9.3 scoring read this |
> | ⭐ **Rendered answer** | **A qualifier only when it crosses its threshold** | What a human sees |
>
> ⭐ **Mechanical, not a judgment call**, and it is the split §4.11 already has: the renderer consumes a
> typed result and the receipt is the record. ⭐ **The `qualified` rate is a product metric**, exactly as
> `unrendered` is — it measures how often the evidence is worse-shaped than the number suggests, and
> that is a number worth watching on its own.
>
> ⭐ **Checked against the existing fifty-two, and three near-misses stated:** **35/44** — qualifiers are
> a *fourth reading of the one selected set*, and no number is formed from two readings; ⛔ **26 —
> ~~a label is not a confidence, so monotonicity is untouched~~. CORRECTED (P10-1): false, and it is the
> reason pass 10 exists.** A label is not a confidence, but it is *displayed*, and **the selected set
> grows across emissions, so a qualifier can vanish mid-stream** — see below; **31** — the action gate
> tightens (§4.10), because **showing and acting need different gates** and this is exactly where that
> rule earns itself. ⚠️ **Not checked pairwise against the rest — §8.11.**

> ### ⭐⭐ REPAIRED (P10-1…P10-6) — the behaviour, which pass 9 left almost entirely unwritten
>
> ⛔ **§0.7 defined five fields and five inputs. It defined when *none* of them appear, disappear,
> compete or cost anything.** ⚠️ **A field with no behaviour is not a specification; it is a name.**
>
> ### ⛔⛔ 1 · Monotone in caution — the rule pass 9 needed and did not have (P10-1)
>
> **The defect, precisely.** The selected set **grows** as the traversal refines. A fact that is sole
> support at emission 2 is one of seven by emission 6; a contested fact can drop out of the set
> entirely. ⛔ **So a caveat the user has already read can disappear while the `bound` is rising** —
> a reassuring number climbing while a warning silently goes away. ⚠️ **That is a worse version of the
> experience invariant 26 exists to prevent, and R8-1 fixed it for the bound one pass ago.**
>
> ### **The rule: a qualifier may be ADDED at any emission. It may be CLEARED only with a stated resolution, and the resolution persists for the rest of the sequence.**
>
> ⭐ **The asymmetry is the whole content.** Surfacing new caution is always safe — the reader gains
> information. **Withdrawing it silently is the harm**, because the reader cannot distinguish *"that
> concern was resolved"* from *"that concern scrolled away."* So a cleared qualifier reads
> **`contested · resolved at emission 4 — the contradicting record was superseded`**, and it stays.
> ⭐ **Same shape as R8-1's own repair:** the prior state survives as **labelled history**, never as a
> deletion. ⭐ **And it composes with the pane boundary for free** — a new pane starts at emission index
> 0 (invariant 49), so qualifiers reset there and nowhere else. Invariant 58.
>
> ### ⭐⭐ 2 · What "load-bearing" means — and the object was already sitting there (P10-2)
>
> ⛔ **Pass 9 used the phrase four times** — reason code 3, the action gate, the render threshold, a seed
> operator — **and never defined it.** ⚠️ **Four consumers of an undefined term is §8.8's failure mode
> being *manufactured*, not inherited.**
>
> ### **Evidence is load-bearing when its WSMS responsibility over the selected set is ≥ a pinned `ρ`.**
>
> ⭐ **Responsibility is literally the question being asked** — *"how much does this answer depend on
> this record"* — and it is **already computed**: invariant 44's third reading of the selected set,
> Shapley-equivalent, tractable (§3.1), and it inherits the frontier scope automatically (R8-4).
> ⭐⭐ **One definition, four consumers, no new machinery, and it is defined exactly on the antichain —
> which is the presented evidence.** `ρ` is pinned in the receipt for the same reason `θ` is. Invariant 59.
>
> ### ⭐ 3 · The five render thresholds (P10-3, P10-6)
>
> | Qualifier | Surfaces when | ⭐ Why that test |
> |---|---|---|
> | `currency` | the span is **load-bearing** and `unrefreshed` | Threshold from Phase 0.5 test 9, pinned (invariant 54) |
> | `contestation` | the span is **load-bearing** | Binary condition; load-bearing is the gate |
> | `extraction_mode` | the span is **load-bearing** and came from the degraded path | Same |
> | `independence` | `independent == 1` **or** `independent / records` < a pinned floor | ⭐⭐ **Relative, because the harm is the *gap* between apparent and real breadth.** 7-of-1 is the lie; **7-of-6 is not**, and an absolute floor would flag both |
> | `origin` | ⭐ **the tenant has a NON-EMPTY declared layer** | ⛔ **P10-6:** the `declared_*` interfaces default to empty, so a tenant with none gets `inferred` on **every span** — 100% firing, zero information. **It renders only when *"declared"* is an achievable value**, and stays in the receipt regardless |
>
> ### ⭐ 4 · When several fire at once (P10-4)
>
> ⚠️ **The multi-qualifier case is the one R9-5 was written for**, and pass 9 had no rule for it.
> ⭐ **Rank by the responsibility of the evidence each attaches to · surface the highest · state the
> count of the rest · the receipt carries all.** ⭐ **The ordering reuses P10-2's number**, so it is not a
> second judgment call. ⚠️ *Surfacing one hides the others behind a count; the alternative — surfacing
> all — is the wallpaper R9-5 exists to prevent, and the receipt is complete either way.*
>
> ### ⛔ 5 · What it costs, established rather than asserted (P10-5)
>
> ⚠️⚠️ **Pass 9 called the reference closure *"bounded by `ℓ`"* and the contested lookup *"an index
> read."* Neither was established — which is F-20's exact mistake, made in the same document that
> criticises it.** ⛔ **And the closure is genuinely not bounded by the selected set: five presented
> records citing one *unpresented* parent must still collapse, so the walk leaves the set.**
>
> | Qualifier | Cost | Status |
> |---|---|---|
> | `currency`, `extraction_mode`, `origin` | field reads on the presented spans | ⭐ **Free — established** |
> | `contestation` | one lookup per presented span against A6's detector output | ⚠️ **NOT claimed cheap** — §8.3 |
> | `independence` | a reference walk that **leaves the selected set** | ⛔ **Bounded by a declared depth `d`, pinned** |
>
> ⭐ **`d` is pinned and a truncated closure is disclosed** — exactly as `pruning_budget` discloses a
> truncated frontier (invariant 37). ⚠️⚠️ **Stated plainly because it is the unsafe direction: a
> truncated closure OVER-states independence.** It makes support look broader than it is, which is the
> failure R9-2 exists to prevent — **so the disclosure is not optional, and `d` is not a tuning knob to
> quietly lower.**

## 4.7 B7 · Causality, and the eight reason codes

Multivariate Hawkes / neural point processes · lag-based, so constant offsets cancel · **type-level
Hawkes is a model, never a fact; instance attribution is the claim that gets a receipt** · output is a
**ranked set of candidate structures + the discriminating observation for each pair**.

⭐ **The `Δt ≫ ε` gate is a non-identifiability result**, not a calibration precaution.

⚠️ **New in v4 (F-13): the Hawkes model pins a type-system version, and a type split blocks
promotion** (§3.7). Between re-induction and re-estimation, **B7 abstains for affected types** rather
than answering from a model indexed by a type system that no longer exists.

| # | Abstention reason code |
|---|---|
| 1 | *"the data cannot order these events"* ⭐ **now also fires on overlapping-interval constraint checks** (F-10) |
| 2 | *"the question is ambiguous — did you mean…?"* |
| 3 | *"cannot confirm absence — coverage incomplete"* ⭐ fires on comparisons too · ⭐ **EXTENDED (R9-1): also fires when a *load-bearing* fact is `unrefreshed`** — *"I have not looked at this source since March"* is a coverage statement, not a confidence one (§4.6) · ⭐⭐ **EXTENDED (P11-1): fires on a NEGATIVE claim whose `recall_estimate` is thin.** ⛔ *"I found nothing"* from a search that reached a fraction of the graph is not a finding — **this is the one place a thin estimate must stop an answer rather than annotate it** (§4.2) |
| 4 | *"this lag is within clock uncertainty"* |
| 5 | *"several structures are consistent — here is what would separate them"* ⭐ *the most useful of the eight* |
| 6 | *"the model ranks this above what the evidence supports"* |
| 7 | ⭐ *"evidence in scope has been erased"* — ⚠️ **re-scoped (F-6): covers both directions**, support withdrawn from a positive claim **and** a hole in a closed-world region |
| 8 | *"I do not know **yet** — current bound X, residual gap Y"* |

⛔ **Reason codes are tenancy-scoped** (invariant 18, generalized — §6).

## 4.8 B8 · Evaluation

Postmortems as ground truth `FOR TT AS OF` detection time. ⛔ **This is published practice** —
NetCause (31), MetaRCA (59), JustDiag (66), PRAXIS. ⚠️ **Design for `n ≈ 30–70`.**

**Six layers** · ⚠️ receipts are **verified, not scored** · primary causal metric is **rank of the true
cause** plus **discriminator quality** · one probe harness including the **score-vs-receipt gap**,
**degree-stratified recall**, and ⭐ **per-emission-index calibration coverage** (F-18).

⭐⭐ **REPAIRED (R-4) — the postmortem corpus changes job.** ⛔ v4 used `n ≈ 30–70` as the conformal
*calibration* set stratified eight ways, which is ~6 points per stratum. ⭐ **Conformal is now fitted on
§9.3's seeded cases; the postmortems become the *coverage-validation* set** — the thing that measures
whether empirical coverage matches nominal, and whether the seed distribution is too hard (§3.1).
⭐ **This also relieves the corpus:** losing condition 2's *"doubly load-bearing"* corpus was the eval
set **and** the seed generator; ⚠️ **v4 quietly made it a third thing.** It is back to two.

## 4.9 Verification: three levels

| Level | Proves | Requires | Who else |
|---|---|---|---|
| **Authenticity** | We produced it | A DSSE signature | anyone who signs |
| **Integrity** | Unaltered | same | anyone who signs |
| ⭐⭐ **Soundness** | **The claim is true** | Source access + re-execution | ⛔ **nobody** |

⭐ **The customer verifies soundness without trusting us** — they hold the sources.
⚠️ **Scoped honestly: the receipt certifies the reasoning, not the world.**

⭐ **Re-execution is three-way:** reproduces ✅ · differs with versions matched ⛔ **a real defect** ·
differs with versions moved ⚠️ **expected**.

**Format:** receipts are **in-toto statements in signed DSSE envelopes**; a **PROV-JSONLD projection**
is emitted for interoperability and ⚠️ **documented as lossy**.

**The API — five endpoints:** `POST /investigations` · `GET /investigations/{id}/stream` ·
`GET /investigations/{id}` · `POST /receipts/verify` · `POST /sources/declared`. **Every field typed
`system-derived` or `tenant-content`.**

**Each emission carries:**

```
{ bound,                   // Viterbi. Sound lower bound, monotone within this sequence
  bound_calibration_index, // ⭐ NEW (F-18): which emission-index calibrator applies
  receipt,                 // polynomial + spans. Evidence set is Gödel-enumerated
  provisional_score,       // ⚠️ NOT monotone. Labelled provisional
  explored_completeness,   // ⭐ RENAMED (F-15): residual gap OVER THE VISITED FRONTIER
  pruning_budget,          // ⭐ NEW (F-15): the budget and its saturation, same field
  traversal_params,        // ⭐ NEW (R-3): θ, b, k, ℓ. Pinned — invariant 46
                           //   ⭐ EXTENDED (R9-1): + the currency threshold, same argument
                           //   ⭐ EXTENDED (P10-2, P10-5): + ρ, the load-bearing responsibility
                           //     floor, and d, the reference-closure depth. Same argument again:
                           //     each one changes what was computed, so a receipt without it
                           //     is not re-executable and breaks §4.9's three-way outcome
  data_completeness,       // enumeration + scope + ⭐ tombstone status (F-6). ⛔ PROVABLE
  recall_estimate,         // ⭐⭐ NEW (P11-1), ⛔ REWRITTEN (P12, §4.2). STATISTICAL — an
                           //   ESTIMATE, never a completeness claim, never the same word (§13):
                           //   { upper_bound,        // ⛔ "at most X", never a point value:
                           //                         //   correlated captures OVER-state recall
                           //     verdict,            // the WORST of the three probes below
                           //     probes: { leakage, saturation, capture_recapture },
                           //     trust_order,        // leakage > saturation > capture_recapture
                           //     captures: [ "traversal", "rule_firing", "anchor_seeding" ],
                           //     independence_measured }   // false until Phase 3 measures it
                           //   ⛔ never enters `bound` (inv 53). Thin + NEGATIVE claim -> code 3
  evidence_qualifiers,     // ⭐⭐ NEW (R9-1…R9-4, §4.6). Read over the SELECTED SET (inv 44):
                           //   currency        — open-interval facts only; per-(source,stream)
                           //   independence    — { records, independent, closure_truncated }
                           //     ⛔ truncation OVER-states independence — disclose it (P10-5)
                           //   contestation    — ⛔ in-scope contradictions ONLY (inv 18, 19)
                           //   extraction_mode — F-21's mode, surfaced not just pinned
                           //   origin          — source_kind boolean; ⛔ never a vendor (inv 33)
                           // Each entry carries: the span it attaches to, that span's WSMS
                           //   responsibility, and `load_bearing = responsibility >= ρ` (P10-2)
                           // ⛔ NONE may move `bound` — invariant 53. Always complete here;
                           //   surfaced in the rendered answer only over threshold (R9-5)
  qualifier_history,       // ⭐⭐ NEW (P10-1). Monotone in caution: a qualifier may be ADDED at
                           //   any emission and CLEARED only with a stated resolution, which
                           //   PERSISTS. ⛔ A caveat may never silently vanish while `bound`
                           //   rises — that is R8-1's defect one field over. Invariant 58
  abstention? }            // one of eight reason codes, scope-gated
```

> ### ⭐ REPAIRED (F-9, F-11) — two holes in the endpoint surface
>
> **F-9 · Scope resolves at submit time.** C11 §3.1's uniform-response fix was written against
> request/response; D2 made the read path **streamed**, and ⛔ **a uniform final payload does not hide a
> stream** — emission count, inter-emission timing and time-to-first-emission all vary with how much
> graph was traversed. **Scope is now resolved at `POST /investigations`, before any traversal.** An
> out-of-scope submit fails identically to a nonexistent one, and no stream is ever opened.
>
> **F-11 · `verify` is authenticated, rate-limited and queued.** Re-execution is a **read-path
> operation** and `verify` is a cheap POST — an amplification primitive, made worse by receipts being
> deliberately portable and shareable. ⚠️ **The open-source verifier's existence does not make the
> hosted endpoint free to call.**

> ### ⭐ REPAIRED (R8-7) — F-9 fixed one endpoint and there are five
>
> ⛔ **A real gap, and the wording is what hid it.** F-9 says *"scope is resolved at
> `POST /investigations`."* ⚠️ **Four other endpoints resolve scope somewhere**, and invariant 18 is
> about the **whole** observable surface: `POST /sources/declared` accepting-then-failing for a tenant
> you cannot see is the same leak, and `POST /receipts/verify` returning *"unknown receipt"* versus
> *"not yours"* is the same leak with a different verb.
>
> ⭐ **Uniform scope failure generalizes to all five endpoints.** Out-of-scope is indistinguishable from
> nonexistent, everywhere, and it is resolved **before** any work that could vary in timing.
>
> ⭐⭐ **And the MCP finding F-9 could not have had, because F-9 predates the server.** ⛔ **A tool
> surface that varies by scope leaks scope before a single call is made.** If the tool list, its
> descriptions, or its argument enums are derived from what a caller can see, **enumeration is free and
> silent.** ⭐ **The MCP tool surface is static and scope-invariant; scope resolves per invocation.**
> Invariant 52.

⭐ **We ship an MCP server.** ⚠️ **We become an injection *delivery* channel**, which the field typing
mitigates and does not eliminate.

## 4.10 Action and arbitration

**Actions.** ⛔ Irreversible external actions are **never automated**. The gate for anything else is
**closed evidence**: data-complete **and** search-complete **and** versions current ⭐ **and not stale
(R-1, invariant 31)** — ⚠️ **staleness from an addition is not a version move, and under lazy
re-derivation a claim can sit stale indefinitely; an escalation referencing one re-derives before the
gate opens.** ⭐⭐ **and no load-bearing evidence is `unrefreshed` or `contested` (R9-1, R9-3,
invariant 53) ⭐ and the `recall_estimate` is not thin (P11-1).** ⚠️ **Acting on an answer whose search
reached a fraction of the relevant evidence is the highest-cost version of this failure** — the receipt
is valid, the confidence is calibrated, and the action is still wrong. ⭐ **Showing and
acting need different gates**, and §4.6's qualifiers are where that rule finally earns itself:
⭐ **a qualified answer is fine to *display* and must not be *acted on* automatically.** ⚠️ **Note the
two words do different work — `stale` is about the delivered claim, `unrefreshed` is about a fact in
the graph** (§13), and the gate needs both because a perfectly current claim can rest on a fact nobody
has re-observed in a year.

⭐ **What ships is receipted *escalation***: the derivation, the confidence, the residual gap, both
completeness statements, and **"what would have to change for this to be wrong"** — computed from the
antichain.

> ### ⚠️ REPAIRED (F-19) — performativity coverage was structurally incomplete
>
> ⛔ v3: *"`system_recommended` is recorded on **every action**."* It is recorded on every action taken
> **through our escalation flow**. ⚠️ **The product's value proposition is that a PM reads the
> derivation and then acts — in Jira, in a deploy, in a roadmap call.** Those are causally downstream
> and invisible to the flag.
>
> ⛔ **Conditioning on the flagged subset while the rest stays contaminated is worse than not
> conditioning**, because it produces a model believed corrected.
>
> **Three changes:**
> 1. `system_recommended` is documented as a **lower bound on contamination**, never a partition.
> 2. ⭐ **The claim ledger already records delivery.** Any action on an entity whose claim was delivered
>    within a window is marked **possibly-recommended**, and B7 treats that set as contaminated too.
> 3. ⚠️ **Only §11 decision 7 — randomized recommendation — actually fixes this.** The flag must not be
>    allowed to substitute for that decision.

⭐ **Arbitration, not coordination.** Four **boundary-negotiating artifacts**: the verifier, the
classified diff stream, *"what would have to change"*, and A4's materialized competing readings.

## 4.11 ⭐⭐ The renderer — templated, not generated

> ### The repair that closes F-4, and it removes the last generative model from the production path.

**What was wrong.** v3 §2.4 claimed of the four LLM niches: *"None inside the derivation. **None reads
attacker-controllable text**."* ⚠️ **False for niche 4.** To render, a generative model must read the
extracted subgraph — which **is verbatim tenant spans** (A1's receipt is `source_signal_id` + span). A
Slack message, a Jira comment, an OCR'd region. **Every one is attacker-authorable**, and A9 §4
establishes the payload is invisible to both uploader and reviewer.

⚠️ **And the NLI gate does not close it.** The gate is an **output filter**. It removes unentailed
sentences; it does not constrain control flow. An injected span can still **select** which entailed
sentences are emitted (A9 §4's own *"task suppression, output substitution"*), **steer** phrasing, or
**exfiltrate** through channel choices the gate does not score.

**The repair.** B1 §5's template set is a **hard fence** and B7's output is a **structured object** — a
ranked set of candidate structures with discriminators. **Rendering a bounded claim type from a typed
subgraph is a string-formatting problem, not a generation problem.**

| | v3 | ⭐ v4 |
|---|---|---|
| Renderer | Generative, NLI-gated | **Templated per claim type** |
| Reads tenant spans? | ✅ **yes** | ⛔ **no — spans are inserted by the non-LLM layer into slots** |
| NLI gate | The control | ⭐ **Retained as a regression check**, not as the control |
| §2.4's claim | ⛔ false | ⭐ **true** |

**The cost, stated plainly** (§1.3): **less fluent, less adaptive prose.** Templated copy cannot
gracefully phrase a finding no template anticipated.

> ### ⭐ REPAIRED (P6-B) — an unrenderable finding is not an abstention
>
> ⛔ The first draft said an unmatched template *"must abstain into reason code 2."* ⚠️ **Code 2 means
> *"the question is ambiguous."* The question was fine. The derivation succeeded. Only the narration
> failed** — and spending an abstention code on it would tell the user we could not answer when we
> could.
>
> ⭐ **The fallback is structural, not an abstention.** With no matching template we emit the **typed
> result** — claim type, entities, numbers, the evidence list, the bound, both completeness statements
> — **flagged `unrendered`, consuming no reason code.** Everything the receipt guarantees is intact;
> only the prose layer is absent, and the flag says so.
>
> ⭐ **`unrendered` rate is a product metric**, not an error: it measures how far the template set
> trails the findings the system is actually producing, which is the number that tells you when to
> write another template.

⚠️ **The fallback if the copy is unacceptable in the demo:** a generative renderer that reads
**`system-derived` fields only** — entity IDs, type names, numbers, structure — with spans inserted
**after** generation. **The status quo is closed.** An output gate is not an input guarantee.

---

# 5. The LLM policy

**Strengthened in v4.**

> **An LLM may produce anything for which a sound, cheap, non-LLM verifier exists. The verifier is the
> authority; the LLM only proposes.**

**T1** verified · **T1-U** user-verified ⚠️ volume-sensitive · **T2** cosmetic · **T3** ⛔ prohibited.

**RULE 1 — trust boundary.** Three tiers:

| Tier | Fields | LLM may read | Non-LLM may use |
|---|---|---|---|
| **Structural** | identifiers, key types, join paths, datatypes, cardinalities, metric expressions | ✅ | ✅ |
| ⚠️ **Lexical** | synonyms, display names, aliases | ⛔ **No** | ✅ **Yes** — as an exact-match lexicon |
| ⛔ **Prose** | descriptions, comments | ⛔ | ⛔ |

⭐ **RULE 1 now has a single consistent statement, which v3 did not** (F-4). D5 §5.1 said *"no LLM **we**
run may read tenant instance data"* while B1 §2's permission table allowed generative rendering over
the subgraph. **§4.11 resolves it in favour of D5's wording:**

> ### **No LLM we run reads tenant instance data. Anywhere. In any phase.** External agents reading spans over MCP are the customer's model reading the customer's own data, and remain out of scope.

⛔ **And the old permission table is withdrawn (P6-3).** It permitted generative **intent
classification** and generative **entity linking as a candidate generator**. ⚠️ **Both read the
tenant-authored question, which invariant 40 forbids** — and invariant 14 (*human-typed questions
only*) is what makes the question tenant-authored in the first place. ⭐ **B1 is encoder-only** (§4.1).
**The permission table is replaced by §2.4's three niches plus the input column**, which checks the
thing that actually matters: not what the model produces, but what it reads.

**RULE 2 — artifact, not step.** **RULE 3 — no unverified chaining.**

**Twelve documented problems** justify these. ⚠️ *Every competitor does at least one prohibited thing —
that is the positioning claim.*

---

# 6. Invariants — enforce in code

| # | Invariant |
|---|---|
| 1–17 | *(v2)* semiring class · max-Aggregate and Gödel ⚠️ *(P6-8: this compressed line names Gödel only as the fuzzy-logic choice — **superseded by invariant 35**, which gives it a second job)* · ORD-Horn · locality bound · tree-structured templates · edge valid time · no transitive closure · canonical direction · **no entity-indexed cross-tenant parameter** *(incl. A\*Net, TRIX, Grate, RED-GNN)* · no LLM in a derivation · re-execution reproduces · churn gate ⭐ *(composes with 29 and 42 — P6-5)* · no LLM self-confidence · human-typed questions only ⚠️ *(and the question is tenant-authored — B1 is encoder-only, P6-3)* · no instruction-following model reads a tenant file · frozen extraction artifacts · differential extraction *degrades, never rejects* |
| **18** | ⭐ **REPAIRED (F-7).** ⛔ *~~Abstention reason codes never cross the tenancy boundary.~~* → **No system-derived response may vary observably with data outside the caller's scope — including status, outcome class, error type, and latency.** Covers abstention codes, `verify`'s three-way outcome, the diff stream, and stream timing |
| 19 | Every negative claim's receipt names its completeness derivation and states that an unreadable scope existed — ⛔ never which |
| 20 | Every delivered claim is recorded in the claim ledger |
| 21 | ⭐ **CLARIFIED (P6-4).** Score-vs-receipt agreement computed per answer — **the learned score against the Viterbi `bound`**, never against the Gödel enumeration ranking. A material gap raises code 6 |
| 22 | All raw and extraction artifacts encrypted per subject; erasure destroys a key and appends a fact |
| 23 | Entity resolution is valid-time-scoped |
| 24 | Aggregate claims use the semimodule path; comparative claims use a **pair** receipt |
| 25 | Tier-2 lexical strings may enter a lexicon, never a prompt |
| **26** | ⭐ **REPAIRED (F-5).** `bound` and `provisional_score` are distinct schema fields. **A displayed confidence may never decrease *within a single investigation's emission sequence*. Across panes, a revision is a new ledger claim with its own bound, and a decrease is *mandatory* when the derivation weakens** |
| **27** | ⭐ **REPAIRED (F-16).** ⛔ *~~No distilled or path-free model serves the read path.~~* → **No distilled or path-free model may be the *authority* for any step of a derivation.** Path-free models may narrow domains and rank candidates; a path-carrying computation decides |
| 28 | Receipts pin every model and artifact version; re-execution is three-way |
| 29 | Promotion gates on compatibility class (`_TRANSITIVE`), not churn volume |
| **30** | ⭐ **REPAIRED (F-19).** `system_recommended` is recorded on every action **and is documented as a lower bound on contamination, never a partition**; actions on entities with a claim delivered inside the window are also treated as contaminated |
| **31** | ⭐ **AMENDED (R-1).** Irreversible external actions are never automated; anything automated requires **closed evidence**, which now reads: data-complete **and** search-complete **and** versions current ⭐ **and not stale.** ⚠️ **Staleness from an addition is not a version move**, so *"versions current"* did not catch it — and under lazy re-derivation a claim can sit stale indefinitely. **An escalation referencing a stale claim re-derives before the gate opens** |
| 32 | Every API field is typed `system-derived` or `tenant-content` |
| 33 | No reasoning-layer component references a named vendor |
| 34 | Declared constraints are expressed as matching dependencies and continuously checked against observed data |
| **35** | ⭐ **NEW (F-1).** **Viterbi is the confidence semiring; Gödel is the enumeration semiring.** Every displayed confidence is a Viterbi reading; every evidence set is a Gödel enumeration; **the two are never combined into one number**, and each receipt field names its reading |
| **36** | ⭐ **NEW (F-3).** **Absorption's minimality holds on the provenance channel only.** No UI or API may present the learned score as the score *of* the minimal evidence set |
| **37** | ⭐ **NEW (F-15).** **Completeness claims are scoped to the visited frontier.** `explored_completeness` is emitted with its pruning budget and saturation; the unqualified form is prohibited |
| **38** | ⭐ **NEW (F-6), ⛔ corrected (P6-2).** **A completeness derivation whose scope contains a keyref tombstone abstains, or records *that* the region contains an erasure — ⛔ never which record and never which scope** (the discipline of invariant 19). **An out-of-scope tombstone returns invariant 18's uniform response and no reason code.** Erasure is a hole in a closed-world region, not a neutral absence |
| **39** | ⭐ **NEW (F-8), ⛔ corrected (P6-1).** **A rule body crosses a tenant boundary only if every relation in it carries `source_kind == declared`.** ⛔ **The test is A5 §3's boolean, never a vendor identity** — invariant 33 forbids the reasoning layer from knowing which vendor a relation came from |
| **40** | ⭐ **NEW (F-4).** **No LLM we run reads tenant instance data in any phase, including answer rendering** |
| **41** | ⭐ **NEW (F-21).** **`source_signal_id` carries the extraction mode**; re-execution reads the artifact for the recorded mode |
| **42** | ⭐ **NEW (F-13).** **A type-system promotion blocks on causal re-estimation**, or B7 abstains for affected types. ⭐ **Composes with 12 and 29 (P6-5): all three gates must pass** |
| **43** | ⭐ **NEW (F-12), ⛔ corrected, ⭐⭐ REPAIRED AGAIN (R-1).** **No correction ever triggers a derivation.** The classifier decides **what to mark, not what to run**, within the active set (§3.3). Withdrawal-in-antichain, addition and version move mark **stale**; erasure **withdraws, eagerly**; withdrawal-outside-antichain marks nothing. **Re-derivation happens on next access, or never.** ⚠️ **Antichain membership governs *withdrawals* only** — it is `ℓ`-best over the explored subgraph and may never be used to skip an *addition*. ⭐ **Stale-marking notifies the intervention log (P6-6)**, and ⭐ **stale-claim population and re-access rate are monitored** |
| **45** | ⭐ **NEW (R-2).** **Rule firings are an incrementally maintained materialized view.** Insertions maintain **eagerly** (semi-naive); withdrawals **dirty** affected heads and recompute on read (DRed) — ⛔ **`max`-aggregation is not self-maintainable under deletion, so a dirty head is re-derived, never patched.** ⭐ **Erasure dirties every head grounded in the erased `source_signal_id`**: no materialized firing may outlive its evidence. Firings never cross a tenant boundary |
| **46** | ⭐ **NEW (R-3).** **The traversal degree cap `(θ, b)` is pinned in every receipt.** ⛔ **A receipt re-executed under a different `θ` differs for a reason that is neither "versions matched" nor "versions moved"**, which would break §4.9's three-way outcome. Capped expansions increment `pruning_budget`, so `explored_completeness` (invariant 37) stays true |
| **47** | ⭐ **NEW (R-4), ⭐ extended (R8-5).** **Conformal calibration is fitted on seeded cases and validated on real postmortems, never the reverse.** ⛔ **The eighteen seed operators are partitioned into a calibration family and a scoring family, disjoint and fixed before either runs**; a case built by a calibration-family operator may never enter **a mutation score or §9.5's score-gap validation** — ⛔ **the `bound` was tuned to those cases, so a gap measured against them is well-behaved for the wrong reason.** ⚠️ Seeded cases are harder than typical, so the coverage bias is **conservative** — and the postmortem set is what measures it |
| **48** | ⭐⭐ **NEW (R-5) — the meta-invariant.** **No invariant enters this table without a row in §6.1 naming its check, its location and its failure mode.** ⛔ **An invariant that is not a test is a comment.** A pull request adding an invariant without a mechanization row fails CI |
| **49** | ⭐ **NEW (R8-1).** **Staleness resolves before the first emission.** ⛔ **A stale claim is never displayed with its stale bound.** Access re-derives, then emits a **new pane from emission index 0**; the prior bound survives as labelled history with its own TT. ⚠️ **This is where the pane boundary falls, and invariant 26 is meaningless without it** — a bound that slides while the user reads is the exact experience 26 exists to prevent |
| **50** | ⭐ **NEW (R8-2).** **A rule body containing a negated atom fires only inside an asserted-complete region; a purely positive body fires anywhere.** ⭐ **Completeness is a precondition for negation, not for derivation.** ⚠️ **Every materialized head is tagged with the completeness class of its grounding**, because a mined confidence is a statistic over its mining region and does not automatically transfer |
| **51** | ⭐ **NEW (R8-3) — one sweep, four triggers.** **Erasure, signal withdrawal, type split and cluster split all dirty every materialized head whose grounding they touch**, by one index lookup over the groundings heads already carry. ⛔ **No derived artifact may outlive the facts it was derived from** — and *"the fact changed identity"* counts as much as *"the fact was destroyed"* |
| **52** | ⭐ **NEW (R8-7).** **Out-of-scope is indistinguishable from nonexistent on all five endpoints**, resolved before any work whose timing could vary. ⭐⭐ **The MCP tool surface — names, descriptions and argument enums — is static and scope-invariant**; ⛔ **a tool list derived from what a caller can see leaks scope before a call is made** |
| **53** | ⭐⭐ **NEW (R9-1…R9-5) — the umbrella, and the one that protects the calibration.** **Every evidence qualifier is a labelled field and may never move `bound`.** ⛔ **`bound` is the object conformal is fitted on (F-18); a number blending support strength with support shape cannot be calibrated, because its distribution is a mixture nobody controls.** ⭐ **Qualifiers are read over the *selected set* (invariant 44)** — one computed over a wider set is P6-A under a new field name. ⭐ **Two channels: the receipt carries every qualifier always and complete; the rendered answer surfaces one only when it crosses its threshold** (⚠️ §8.6 — a permanent five-caveat footer is a raw feed, and an ignored disclosure is worse than an absent one). ⛔ **A qualifier may never be implemented as a filter that silently drops evidence** — it labels, and any exclusion is the caller's, declared |
| **54** | ⭐ **NEW (R9-1).** **`currency` is computed only for facts whose valid-time interval is OPEN.** ⛔ **An event fact is closed by nature and can never be `unrefreshed`** — without this test the qualifier fires on every historical event in the graph and destroys its own signal. **The threshold is derived per `(source, stream)` from the observed refresh rate, never a global constant** — the same discipline as A3's per-connector `ε`. ⛔ **It is pinned in `traversal_params`** (invariant 46): a receipt re-executed under a different threshold differs for a reason that is neither *"versions matched"* nor *"versions moved"*. ⭐ **A load-bearing `unrefreshed` fact raises reason code 3** — it is a coverage statement, not a confidence one |
| **55** | ⭐ **NEW (R9-2).** **Support count is reported as `{ records, independent }`, where `independent` collapses the reference closure over the selected set.** ⛔ **The antichain does not do this** — it removes ⪰-subsumed monomials, and *"A cites B"* is a different relation. ⛔ **The two counts are never combined into one number**, and `independent` never enters `bound` |
| **56** | ⭐ **NEW (R9-3).** **A fact that `⊕ = max` selected over a contradicting IN-SCOPE fact is disclosed as `contested`.** ⛔⛔ **An out-of-scope contradiction is invisible and raises nothing** — disclosing it confirms a record exists, which invariant 19 forbids for scopes and invariant 18 forbids across the tenancy boundary. ⚠️ **This is P6-2's exact shape: the disclosure fix for one failure mode creating another.** ⭐ **It is a field, never an abstention code** (P6-B — the derivation succeeded; only its certainty is qualified) |
| **57** | ⭐ **NEW (R9-4).** **Every presented span carries its `extraction_mode` and its `origin`.** F-21 pinned `mode` so a degraded document *re-executes*; this makes *"read by the visible-only fallback"* something a reader can see. ⛔ **`origin` is A5's `source_kind` boolean — declared or inferred — and never a vendor identity** (invariant 33). ⚠️ **This is P6-1's trap in a second location, and it is closed here rather than found later** |
| **58** | ⭐⭐ **NEW (P10-1) — monotone in caution.** **A qualifier may be added at any emission; it may be cleared only with a stated resolution, and the resolution persists for the remainder of the sequence.** ⛔ **A caveat may never silently disappear while `bound` is rising.** ⚠️ **The selected set grows during a stream, so this is not hypothetical — a sole-support fact becomes one of seven, and a contested fact drops out of the set entirely.** ⭐ **This is R8-1's defect one field over, and R8-1's own repair is the pattern: the prior state survives as labelled history, never as a deletion.** Qualifiers reset at a pane boundary (invariant 49) and nowhere else |
| **59** | ⭐⭐ **NEW (P10-2) — one definition of "load-bearing", four consumers.** **Evidence is load-bearing when its WSMS responsibility over the selected set is ≥ a pinned `ρ`.** ⭐ **The object already exists** — invariant 44's third reading, Shapley-equivalent, tractable, frontier-scoped (R8-4), and defined exactly on the antichain, which is the presented evidence. **Reason code 3, the action gate (31), the render threshold (60) and seed operator 17 all read this one definition.** ⛔ **`ρ` is pinned in the receipt** — invariant 46's argument, unchanged |
| **60** | ⭐ **NEW (P10-3, P10-4, P10-5, P10-6) — what renders.** **When several qualifiers fire, rank by the responsibility of the evidence each attaches to, surface the highest, state the count of the rest; the receipt carries all.** ⭐ **`independence` surfaces when support is sole *or* when the independent/record ratio falls below a pinned floor** — relative, because the harm is the gap between apparent and real breadth. ⭐ **`origin` renders only where the tenant has a non-empty declared layer**, since otherwise every span is `inferred` and the field carries no information. ⛔ **The reference closure leaves the selected set, is bounded by a pinned depth `d`, and a truncated closure is DISCLOSED — truncation over-states independence, which is the unsafe direction** |
| **61** | ⭐⭐ **NEW (P11-1), ⛔ REWRITTEN (P12-1, P12-2, P12-3) — the last uncovered path, closed honestly.** **Every investigation emits a `recall_estimate` over the three derivation sources this document actually specifies — A\*Net traversal (degree-biased), materialized rule firing (degree-BLIND by construction), anchor seeding — probed three ways, verdict = the WORST of the three.** ⛔⛔ **The capture-recapture leg is an UPPER BOUND on recall and is phrased as one** (*"at most X"*): correlated captures inflate the overlap, deflate the population and therefore **over-state** recall — **and they correlate hardest on exactly the low-degree nodes §4.5's chain describes**, which is the population the estimate exists to find. ⭐ **Trust order when the probes disagree: leakage (assumes nothing about the retrievers) > saturation > capture-recapture (assumes independence we do not have).** ⛔ **It is an ESTIMATE and is never presented as, or named after, a completeness derivation** — §3.6 promises a provable enumeration; this is a statistic. ⛔ **It never enters `bound`.** ⭐ **`O(set in play)`, computed after the answer is assembled, so it can never delay or change the verdict.** ⭐ **Thin, on a NEGATIVE claim, raises reason code 3** |
| **62** | ⭐ **NEW (P11-2).** **The reference relation is a named extraction target with its own measured recall**, not an incidental member of A5's vocabulary. ⛔ **A missed citation makes `independence` report two independent sources where there is one, silently, in the unsafe direction — and extraction is write-path, so it cannot be retrofitted.** ⭐ **Until that recall is measured, `independence` declares its collapse a LOWER BOUND** |
| **63** | ⭐⭐ **NEW (P11-3) — the second meta-invariant.** **No stage ships without emitting its own cost.** ⛔ **This program has asserted an unestablished cost model three times** (F-20, R-2, P10-5) and caught it late every time. ⭐ **Observability, not optimization: §8.3's unproven list then drains itself as the system runs.** ⭐ **Parallel to invariant 48 — 48 stops §6.1 regrowing, 63 stops §8.3 regrowing** |
| **44** | ⭐ **NEW (P6-A).** **The displayed confidence, the presented evidence, and the responsibility scores are readings of one selected derivation set.** The set is the **Gödel `ℓ`-best ∪ the Viterbi optimum**; Viterbi values it; its antichain is the evidence. ⛔ **No answer may show a confidence derived from a derivation outside the evidence it presents.** ⭐ **Including the Viterbi optimum is what makes the confidence exact rather than merely a sound bound, and it is free — the Dijkstra run already computed it** |

## 6.1 ⭐⭐ Mechanization — REWRITTEN (R-5)

> ⛔ **v4 listed seven invariants as unmechanized and left it there.** ⚠️ **An invariant that is not a
> test is a comment**, and this program has forty-eight of them. Every one below now names **the check,
> where it runs, and what it fails on** — because *"to build"* is not a specification, and a row that
> cannot be handed to someone will not be built.

| # | ⭐ The check | ⭐ Where | ⭐ Fails on |
|---|---|---|---|
| **40** | ⭐⭐ **Static import-graph walk over the production dependency closure**; assert no generative-model client, weight file or inference endpoint is reachable. **Allowlist the three §2.4 niches by explicit module path**, so adding a fourth is a diff someone reviews | **CI, blocking** | Any new import path reaching a generative model. ⭐ **Build this first: it is the one invariant a single `import` can violate, it is an afternoon, and it is the mechanical form of the entire product claim** |
| **9, 39** | ⭐ **One test, two subjects.** Walk every cross-tenant artifact: (a) parameter shapes contain no entity- or relation-indexed dimension — **A\*Net, TRIX, Grate, ULTRA, RED-GNN enumerated by name**; (b) every relation in a shared rule body carries `source_kind == declared`. ⛔ **The test reads the boolean and never a vendor identity** (P6-1, invariant 33) | **CI, blocking** | A model gaining an entity-indexed parameter; a rule body containing an A5-induced relation. ⚠️ **The artifact list is itself the failure mode — A\*Net was missing for two passes.** Generate the list from the shared-artifact registry, never hand-maintain it |
| **35, 36, 37, 46** | ⭐ **Receipt-construction lint plus schema field typing.** Every confidence-valued field declares its semiring reading; no field may present a learned score as the value of a minimal set; `explored_completeness` may not be emitted without `pruning_budget`; `θ` and `b` must be present | **Build-time (schema) + runtime assertion at receipt construction** | An unlabelled confidence field; a bare completeness claim; an unpinned traversal parameter |
| **38** | ⭐ **Tombstone lookup inside the completeness derivation**, plus ⭐⭐ **a disclosure lint on the abstention payload** asserting it names no record identifier and no scope identifier (P6-2) | **Runtime, in the derivation; lint in CI on the payload constructor** | A completeness derivation that did not consult tombstones; ⛔ **any abstention payload carrying an identifier** — the lint is the part that matters, because the failure is a privacy leak that looks like helpfulness |
| **43, 45** | ⭐ **Runtime assertion in the correction path: no correction handler may call the derivation entry point.** ⭐ **Structural, not behavioural** — the handler simply does not have the dependency. Plus: stale-marking emits an intervention-log event, and erasure dirties grounded heads | **Runtime + an architectural-fitness test in CI** | ⭐ **Any code path from a correction to a derivation.** ⚠️ **This is the one to make structural rather than assertive** — a lazy-by-default discipline decays one convenient synchronous call at a time |
| **44** | ⭐ **Receipt-construction assertion: the `bound`, the evidence set and the responsibility scores carry the same selected-set identifier** (P6-A) | **Runtime, at receipt construction** | A confidence read from a derivation outside the presented evidence. ⭐ **The one that catches the incoherence a user would actually notice** |
| **47** | ⭐ **Operator-family partition asserted at harness startup**; a case tagged with its operator family, and the scorer rejects calibration-family cases | **Test harness, blocking** | A calibration case entering a mutation score, or the two families overlapping |
| **48** | ⭐⭐ **Diff check: an added row in §6 requires an added row in §6.1** | **CI, blocking, on this document** | Adding an invariant without a mechanization row. ⭐ **This is what stops §6.1 regrowing into v4's state** |
| **49** | ⭐ **Render-path assertion: a claim in `stale` state has no display path.** ⭐ **Make it a type, not a check** — the renderer accepts a `Fresh<Claim>`, and the only constructor is the derivation | **Compile-time where the language allows, runtime assertion otherwise** | Any attempt to render a stale claim. ⚠️ **Displaying the cached bound first is the *obvious* implementation, so this needs to fail loudly rather than be remembered** |
| **50** | ⭐ **Two checks.** (a) Static: every mined body is classified negated / positive at materialization time; a negated body's firing asserts its grounding is inside a complete region. (b) Every head carries a non-null completeness-class tag | **Runtime, in the maintenance path** | A negated body grounding outside a complete region; an untagged head |
| **51** | ⭐ **One sweep implementation, four callers** — and ⭐⭐ **an architectural-fitness test that no invalidation trigger bypasses it.** ⚠️ **The failure mode is a *fifth* trigger added later that forgets to call**, so the test is over the trigger set, not the sweep | **Runtime + CI fitness test** | A head surviving a trigger that touched its grounding; a new trigger registered without a sweep call |
| **52** | ⭐ **Contract test across all five endpoints**: out-of-scope and nonexistent return byte-identical responses with indistinguishable timing. ⭐ **Plus a golden-file test on the MCP tool surface** — it must be identical for two callers with different scopes | **CI, blocking** | Any endpoint distinguishing the two cases; ⛔ **any tool list, description or argument enum that differs between callers** |

| **53** | ⭐⭐ **Schema-level, and make it a type rather than a check.** `bound` is computed by a function whose argument type **does not include the qualifier record** — so folding one in is a compile error, not a code-review catch. Plus a receipt-construction assertion that every qualifier carries the same selected-set identifier as the `bound` (the invariant-44 check, extended to a fourth reading) | **Compile-time where the language allows + runtime at receipt construction** | ⛔ **Any arithmetic path from a qualifier to `bound`.** ⚠️ **This is the one to make structural** — "weight it slightly by recency" is the single most natural thing a well-meaning engineer will try, it looks like an improvement, and it silently voids the conformal guarantee |
| **54** | ⭐ **Two checks.** (a) `currency` is computed only where the valid-time interval is open — assert on the interval, so an event fact is excluded by construction rather than by a type list someone maintains. (b) The threshold is present in `traversal_params` on every receipt that carries a `currency` verdict | **Runtime, in the qualifier path + receipt lint** | A `currency` verdict on a closed interval; ⛔ **a currency verdict with no pinned threshold** — which makes the receipt non-re-executable and breaks the three-way outcome |
| **55** | ⭐ **Assertion: `independent ≤ records`, and the closure is computed over the selected set only** | **Runtime, at receipt construction** | An `independent` count exceeding `records`; a closure walked over a wider set than the confidence was read from |
| **56** | ⭐⭐ **A disclosure lint on the `contestation` payload** asserting the contradicting record is in the caller's scope — **the same lint invariant 38 already has**, pointed at a second payload | **Runtime scope check + CI lint on the payload constructor** | ⛔ **Any `contested` verdict naming or implying an out-of-scope record.** ⭐ **The lint is the part that matters** — the failure is a privacy leak that looks like candour, which is exactly why P6-2 needed catching |
| **57** | ⭐ **Field-typing check: `origin` is a boolean-valued enum, not a string.** ⛔ **A string field is how a vendor name gets in** — make the type unable to hold one | **Build-time (schema)** | An `origin` field widened to a free string; a span presented without its `extraction_mode` |
| **58** | ⭐⭐ **Emission-sequence property test, and it is the one to write first of the three.** Replay a real sequence; assert the qualifier set at emission `n+1` **contains every qualifier from emission `n`**, each either still active or carrying a resolution. ⭐ **Make the emitter append-only over qualifiers** so a removal is not expressible — structural, like invariant 49's `Fresh<Claim>` | **Property test in CI + an append-only emitter type** | ⛔ **Any qualifier present at emission `n` and absent at `n+1`.** ⚠️ **This will fail the naive implementation on day one** — recomputing qualifiers from the current selected set each emission is the obvious build, and it is exactly the bug |
| **59** | ⭐ **Single-definition check: `load_bearing` is computed in one function, and reason code 3, the action gate, the render threshold and the seed harness all call it.** ⭐ **Assert by call-graph, not by review** — four independent thresholds is how a shared word acquires two meanings (§8.8). Plus: `ρ` present on every receipt carrying a qualifier | **Architectural-fitness test in CI + receipt lint** | A second load-bearing test anywhere in the tree; an unpinned `ρ` |
| **60** | ⭐ **Three checks.** (a) At most one qualifier rendered, plus a count, and the rendered one has the maximum responsibility. (b) `origin` renders only when the declared interface returned non-empty. (c) ⛔ **`closure_truncated` is emitted whenever the walk hit `d`** | **Runtime at render + receipt lint** | Two qualifiers rendered; an `origin` render on an empty declared layer; ⛔ **a truncated closure reported as a complete one** — which over-states independence and is the failure R9-2 exists to prevent |

| **61** | ⭐⭐ **Four checks now.** (a) **Schema: `recall_estimate` and `data_completeness` are distinct types with no implicit conversion**, and a lint rejects the substring *"complete"* in any recall-estimate field or label. (b) Runtime: the emitted verdict equals the **minimum** of the three probes. (c) ⛔ **NEW (P12-2): a lint on the rendered phrasing — a capture-recapture figure may only be emitted with bound-language (*"at most"*), never as a point estimate.** (d) ⭐ **NEW (P12-1) — and this one generalizes: a CI check that every component a repair block names is either defined elsewhere in this document or declared as new scope in the same block.** ⭐ Plus the estimator runs on a post-answer path with no handle on the emitter | **Build-time (schema + lint) + runtime + CI (doc reference check) + an architectural-fitness test** | ⛔ **An estimate rendered in a completeness slot, or named one.** A verdict softer than its worst probe. ⛔ **A capture-recapture number phrased as a point value.** ⛔⛔ **A named component that exists nowhere else in the document — this is the check that would have caught P11-1's invented retrievers in one grep, and it is cheap enough that there is no excuse for the fifth instance** |
| **62** | ⭐ **Extraction-eval gate: the reference relation carries a measured recall figure, or `independence` emits `lower_bound: true`.** ⭐ **Make it a type** — the collapse function returns either a `Measured` or a `LowerBound`, and the renderer's wording differs | **Test harness (extraction eval) + compile-time where the language allows** | An `independence` count presented as exact while reference recall is unmeasured |
| **63** | ⭐ **Diff check, exactly like 48's:** a stage added without a cost emission fails CI. ⭐ **And the payoff check** — §8.3 rows carrying a stage that now reports its own cost must cite the measurement or be closed | **CI, blocking** | A new stage with no cost emission. ⚠️ **The slower failure is §8.3 rows staying "unproven" long after the system could answer them** — so the review is on the list, not just the code |

⭐ **Build order within the table: 40 first** (an afternoon, and it mechanizes the headline claim), then
**48** (it is a diff rule and it protects everything after it), then **9/39** (they gate the multi-tenancy
story and the artifact list is already wrong once), then the rest with the components they belong to.

⭐⭐ **Invariant 48 bound for the second time, and this is the first pass where it did real work.** Five
invariants entered in pass 9 and **none could be written without its check, its location and its failure
mode** — which is how 53 became *"make it a type"* rather than *"do not do this"*. ⚠️ **Three of the five
rows above are structural (type-level or schema-level) rather than assertive**, and that is deliberate:
§6.1 already learned from invariant 43 that **a discipline enforced by remembering decays one convenient
call at a time.**

⚠️ **What is deliberately not mechanized, and why.** Invariants 14 (*human-typed questions*), 19 and 33
rest on facts about **who wrote a string** and **what a component knows**, which no static check
decides. **They stay review-enforced, and that is a residual, not an oversight.**

---

# 7. Build order

## ⭐ Phase 0.5 — measure before building (two weeks, existing data, zero engineering)

| # | Test | Falsifies |
|---|---|---|
| 1 | Count postmortems naming a cause **and** a detection timestamp | **B8 and the seed generator.** Losing condition 2 |
| 2 | ⭐ **Where did the decisive evidence live** — table, or Slack/ticket/PR? | ⭐ **The wedge. Highest-value measurement in the program.** Losing condition 1 |
| 3 | Treewidth on 3 real tenants | A1's fence — and may *return* exact top-k |
| 4 | Degree distribution of real root causes | The recall chain, **and** the degree cap's design |
| 5 | Re-resolve 90-day-old spans | Retention vs the receipt rule |
| 6 | Count FCA concepts and PG-HIVE types | Lattice blowup **and** B7's `K` |
| 7 | Read the **18 flagged primaries**, starting with A8's >80% number | Distributed |
| **8** | ⭐ **NEW.** **EDBT'21 Table 1: is ⊗-idempotence MultiDijkstra's only extra precondition?** | ⭐ **§4.6's path algorithm.** If no, Eppstein stands and §0.2 decision 1's *enumeration* half needs re-deriving. **One table, one afternoon, and it is the cheapest high-leverage read in the program** |
| **9** | ⭐ **NEW (R9-1).** **Per-`(source, stream)` refresh-rate distribution, and what fraction of state facts sit on an open interval.** | ⭐ **`currency`'s threshold (invariant 54) — a build input, like test 4 sets `θ`, not just a falsification test.** ⚠️ **Also sizes the risk:** if most state facts are on open intervals that rarely refresh, the qualifier fires constantly and R9-5's caveat-blindness problem is real rather than theoretical. **Existing data, no engineering** |
| **10** | ⭐⭐ **NEW (§16.4).** **EmbeddingGemma vs Qwen3-Embedding-0.6B, compared END-TO-END on real records** — dedup quality, ER quality, recall. ⛔ **Never cosine-vs-cosine; the two scales are not commensurable** | ⛔⛔ **The only irreversible slot decision in the programme.** A different embedding model is a different vector space, so after a corpus exists a change is a full re-embed and re-cluster. ⭐ **A morning now versus a corpus rebuild later** — and unlike tests 1-9 this one does not falsify anything, it *chooses* something |
| **11** | ⭐ **NEW (§16.6).** **Run one provenance circuit through ArcadeDB and through ProvSQL, and diff the results** | ⛔ **§8.3 lists provenance circuits on ArcadeDB as unproven, and the receipt IS the product.** ⭐ **ProvSQL is already named as the reference architecture and differential-test oracle**, so the oracle exists and nobody has run it. ⚠️ **If they disagree, every downstream guarantee rests on a store that is quietly wrong** |

## Phase 0 — audits, this week

Transitive closure · edge valid-time · undetected inverses · ⛔ **withdraw "stronger than a privacy
bound"** before any SOC 2 text · ⛔ **stop quoting A9's steganographic rates externally** ·
⭐ **add A\*Net to the A8 CI compliance table** (open since C2 §5.2) · ⭐⭐ **the invariant-40 static
dependency-graph check — first, and it is an afternoon** (§6.1) · ⭐ **NEW (R-5): the invariant-48 diff
rule**, so §6.1 can never regrow · ⭐ **NEW (R-6): write the glossary** (§13) ·
⭐⭐ **NEW (P11-3): the invariant-63 rule — no stage ships without emitting its own cost.** ⚠️ **Land it
in Phase 0 with the other two diff rules**, because a cost emission added to a stage that already exists
is a retrofit, and §8.3's eight unproven rows are what a retrofit looks like at scale.

## Phase 1 — foundations, consumption, and the two gating gaps

Provenance circuits + absorptive semiring, ⭐ **with both readings named and separately typed** ·
semimod gates · bitemporal model, watermarked ingest · ⭐⭐ **claim ledger / panes, lazy by default
(R-1) — the classifier marks, nothing re-derives eagerly, and the correction handler has no dependency
on the derivation entry point (§6.1)** · verified merge + **IdP** + valid-time-scoped ER · **the three
`declared_*` interfaces** · ⭐ **ER hub veto (not the degree cap)** · crypto-shredding **with
tombstone-aware completeness (F-6)** ⭐ **and the R-1/R-2 erasure sweep** · **five endpoints incl.
`verify` (authenticated, rate-limited, queued) and an MCP server** · ⭐ **submit-time scope resolution
(F-9)** · **first-emission latency work in B1** · ⭐⭐ **NEW (R-4): adversarial seeding stands up here,
not in Phase 5 — it is the calibration corpus, so calibration cannot ship before it** (§0.5) ·
⭐ **NEW (R8-7): the invariant-52 contract test ships *with* the endpoints** — uniform scope failure
across all five, and a golden-file test on the scope-invariant MCP tool surface. ⚠️ **Retrofitting
uniform failure onto five endpoints later is how one of them gets missed.** ·
⭐ **NEW (P11-2): the reference relation as a named extraction target with its own eval** — ⛔ **it is
write-path, so a citation missed now is a citation missed permanently**, and `independence` over-states
in the unsafe direction until its recall is measured ·
⭐⭐ **NEW (P11-4): publish the receipt format and the verifier**, as soon as the format stabilizes.
⭐ **Near-zero marginal cost — §4.9 level 3 already requires building the verifier; publishing is a
licence and a repo.** ⚠️ **The window is open only while nobody else has a portable proof format**, and
it is the concrete form of the S13 beat: the incumbent critique that lands hardest on Palantir is that
its ontology **cannot be exported**.

## Phase 1.5 — ingestion surface (A9)

⭐ Including **`mode` in `source_signal_id`** (F-21).

## Phase 2 — induction

PG-HIVE + FCA; versioning, schema diff, **migration catalog (⭐ now including type splits), dual-run
soak, compatibility classes** · qualifiers and canonical directions · **completeness as a derived
fact** · ⭐ **disjoint-interval-only temporal enforcement (F-10)** · LLM steps: A3 → A5 → A2.

## Phase 3 — reasoning ⭐ *(rules first)*

⭐⭐ **Rules** (B3, A6) **as an incrementally maintained materialized view (R-2)** — semi-naive on
insert, DRed on withdrawal, dirty-on-read — with **Huang & Chiang k-best trees** and a
**cycle-elimination pass** · then co-computed provenance in one traversal, **two readings** ·
**ARA\*+EES-scheduled A\*Net** in Viterbi · ⭐ **MultiDijkstra in Gödel for path evidence** *(Eppstein
fallback pending Phase 0.5 test 8)* · ⭐ **the traversal degree cap `(θ, b)` (R-3) — build to the §3.7
design, `θ` from Phase 0.5 test 4, both pinned in the receipt** · GNN-QE with Gödel ·
⭐ **multi-seed max-combination, labelled non-semiring (F-17)**.

⭐ **NEW (R9-1…R9-4): the five evidence qualifiers, computed in the B6 evidence step** — `currency`
(open intervals only, threshold from Phase 0.5 test 9, pinned in `traversal_params`) · `independence`
(reference closure, ⭐ **bounded by a pinned depth `d`, truncation disclosed — P10-5**) ·
`contestation` (⛔ **in-scope only**) · `extraction_mode` · `origin`.
⭐⭐ **NEW (P10-2): the single `load_bearing` function — WSMS responsibility ≥ `ρ`** — and it lands
**before** its four consumers, or they will each grow their own threshold and the word will mean four
things (§8.8).
⭐⭐ **NEW (P11-1), ⛔ CORRECTED (P12): the `recall_estimate` probe** — over the three captures this plan
specifies (**traversal · rule firing · anchor seeding**), probed by leakage, saturation and
capture-recapture, verdict = the worst. ⭐ **It runs on a post-answer path with no handle on the
emitter**, so it cannot delay or alter a verdict; ⛔ **it is typed distinctly from `data_completeness`
from the first line**, because the two words are one careless rename apart; ⛔⛔ **and the
capture-recapture leg ships as an UPPER BOUND until capture independence is measured — which is a
Phase 3 measurement, listed here so it is not forgotten.** ⚠️ **If the estimator proves too weak, the
declared escalation is a lexical retriever** (§4.2) — real scope, not a footnote.
⭐⭐ **NEW (P10-1): the append-only qualifier emitter.** ⛔ **Build this with the stream, not after it** —
⚠️ **recomputing qualifiers from the current selected set on each emission is the obvious
implementation and it is exactly the bug**, because a caveat then vanishes silently as the set grows.
⛔ **Build invariant 53's type boundary first of all** — `bound`'s argument type must not admit the
qualifier record, or the first well-meaning *"weight it slightly by recency"* lands before the fence does.

⚠️ **Sequencing note (R-2 × R-3): materialized firing lands before the cap is tightened.** The cap is
only safe to set aggressively because the recall floor is degree-blind; **tuning `θ` against a recall
floor that is not yet materialized measures the wrong thing.**

## Phase 4 — product

Slot-filling parser with a granularity slot · Hawkes + instance attribution, ⭐ **gated on type-system
version (F-13)** · intervention log with `system_recommended` ⭐ **plus delivery-window contamination
(F-19)** · ⭐ **templated renderer (F-4)** · **one abstention mechanism, eight reason codes,
tenancy-scoped** ⭐ **incl. code 3's `unrefreshed` extension (R9-1)** · ⭐ **per-emission-index
calibration (F-18), fitted on the Phase-1 seed corpus and validated against postmortems (R-4)** ·
⭐ **NEW (R9-5, P10-3, P10-4, P10-6): the qualifier render layer — the receipt already carries all five
from Phase 3; this is the second channel.** ⭐ **One qualifier surfaced (the highest-responsibility one)
plus a count of the rest** · the five thresholds, four of them reading Phase 3's single `load_bearing`
function · ⭐ **`origin` gated on a non-empty declared layer**, or it fires on every span for a tenant
who declared nothing · **the `qualified` rate becomes a product metric alongside `unrendered`** ·
⭐ **NEW (R9-1, R9-3): the tightened action gate** (invariant 31 — no load-bearing `unrefreshed` or
`contested` evidence), which is where *"showing and acting need different gates"* stops being a slogan.

## Phase 5 — proof

Probe harness · postmortem eval at `n ≈ 30–70` ⭐ **as the coverage-validation set (R-4)** ·
**adversarial seeding, continuous, two audiences, ⭐ eighteen operators in two disjoint families
(invariant 47)** — ⚠️ **stood up in Phase 1; what happens here is scoring, not standing up** · the
derivation-vs-generation A/B · the ontology A/B (demoted).

---

# 8. Open risks

**8.1 Nothing is G1.** Nothing is measured on our data. Most of the plan is G3.

**8.2 Reasoned but not published — fifteen.** ⚠️ **Eleven of sixteen still have no prior-art check.**

**8.3 Unproven.** Bitemporal storage above 10k · concept-lattice size · provenance circuits on
ArcadeDB · qualifier indexing · **the trees→monomials prototype** · **the score-gap metric's
discriminating power** · **seed–real-fault coupling** · read-path latency and cost.
⭐ **The v4 list, re-scored after pass 7:**

| Item | Status after pass 7 |
|---|---|
| ⭐⭐ **Steady-state claim-ledger cost** (F-12) | ⭐ **Retired as a cost risk (R-1).** Lazy-by-default means an unread claim costs nothing, and the bound is the **re-access rate**, which the ledger records from day one. ⚠️ **Replaced by a different risk, below** |
| ⭐ **NEW — stale-claim population** (R-1) | ⚠️ **The failure mode R-1 moved rather than removed.** The system can no longer fall over under a correction storm; it can now accumulate claims that were true only as of their delivery time. ⭐ **A product-quality number, not an infrastructure one**, and invariant 31 stops one reaching an action |
| ⭐ **The traversal degree cap** (F-14) | ⭐ **Designed (R-3).** ⚠️ **Unmeasured: whether one `θ` per tenant suffices, or whether it must vary by relation type.** Test 4 answers the first and is silent on the second |
| ⭐⭐ **Full-graph rule-firing latency** (F-20) | ⭐ **Retired (R-2).** The query-time multi-way join is gone; firing is an index read over materialized heads |
| ⭐⭐ **NEW — rule-materialization write amplification** (R-2) | ⚠️ **What replaced it.** Every ingested fact triggers delta evaluation across every rule whose body it can ground. ⛔ **Plus a read-path dirty-head tail latency** — which D4 must measure as a **tail, not a mean**, because the dirty case is exactly the case where a correction just landed, which is the case a user is most likely to be asking about |
| ⭐ **MultiDijkstra's precondition** (F-2) | Phase 0.5 test 8. Unchanged |
| ⭐ **Per-emission-index calibration coverage** (F-18) | ⭐ **Repaired (R-4)** — seeds supply the volume. ⚠️ **Traded for an exchangeability assumption** whose bias runs **conservative**, and the postmortem set is what measures it |
| ⭐⭐ **Seed–real-fault coupling** | ⛔ **Upgraded to the largest remaining assumption in the program, and R-4 is why.** It was already load-bearing for the catch rate; ⭐ **it is now *also* load-bearing for calibration** — the same doubling losing condition 2 flags for the postmortem corpus. **If seeds do not couple to real faults, the mutation score and the confidence calibration are both measuring a distribution the product never meets** |
| ⭐ **Templated-renderer copy quality** (F-4) | A product risk, not a technical one, with a stated fallback. Unchanged |
| ⭐⭐ **NEW — qualifier firing rate** (R9-5) | ⚠️ **The repair's own hazard, and it is a *product* risk with no test.** If most state facts sit on rarely-refreshing open intervals, `currency` fires on nearly every answer, the two-channel threshold degenerates, and five caveats become wallpaper. ⭐ **Phase 0.5 test 9 sizes it before a line is written** — which puts it in the good category: measurable before it is paid for. ⛔ **Whether the surfaced qualifiers actually help a reader is not measurable at all** — it joins renderer copy quality in §14 as a thing a human judges. ⭐ **Reduced by P10-2/P10-4:** load-bearing gating and one-plus-a-count cap what can reach the screen, so the failure needs *load-bearing* facts to be stale, not merely any fact |
| ⭐ **NEW — `contestation` lookup cost** (P10-5) | ⚠️ **Deliberately NOT claimed cheap**, because pass 9 claimed exactly that and pass 10 struck it. One lookup per presented span against A6's detector output — **bounded by the antichain, which is small** — ⛔ **but it is an index read, and §8.3 already carries "provenance circuits on ArcadeDB" as unproven.** ⭐ **Measurable in Phase 3 against a synthetic graph**, with `currency`/`extraction_mode`/`origin` established as field reads and free |
| ⛔ **Well-qualified answers on partial recall** (P10) — ⭐ **INSTRUMENTED (P11-1)**, ⛔ **BOUNDED (P12-2)** | ⚠️ **The hazard passes 9 and 10 created**: qualifiers describe the evidence that **was found** and said nothing about what the traversal **missed**. ⭐ **Now observable — `recall_estimate` makes it a reported number**, blocking the action gate and stopping a negative claim outright. ⛔ **Observable is not solved.** The instrument reports; the fix is still recall work — the degree-blind floor (R-2) and `explored_completeness` (F-15) |
| ⛔⛔ **NEW — the recall estimator's own bias** (P12-2) | ⚠️⚠️ **The sharpest open risk in the program, because it is a warning system that fails silent.** Correlated captures over-state recall, and §4.5's chain means they correlate **hardest on the low-degree nodes the estimate exists to detect** — so it reads most optimistic exactly where recall is worst. ⭐ **Mitigated, not solved: it ships as an UPPER BOUND**, the verdict is the worst of three probes, and leakage (which assumes nothing about the captures) outranks it. ⛔ **Whether the bound is tight enough to be useful is a Phase 3 measurement**, and if it is not, the escalation is a genuinely independent lexical retriever |
| ⚠️ **NEW — the invariant budget** (P12-4) | ⛔ **Sixty-three invariants, seven review-enforced only — flagged independently by two readers, which is the signal.** ⚠️ **An invariant that is not a test decays**, and §6.1 already documents three (14, 19, 33) that no static check can decide. ⭐ **Deliberately NOT fixed with another invariant** — *a rule to control rule-growth is the joke that writes itself.* ⭐⭐ **The control is behavioural and it worked in pass 12: three findings were absorbed by AMENDING invariant 61 rather than adding 64, 65 and 66.** ⛔ **Watch the count. It is a build-capacity number, not a quality one** |

⭐ *Removed: the semimodule aggregate path — implemented (§3.1). The Eppstein→monomials mapping —
superseded for the path shape, pending test 8.*

> ⭐⭐ **The honest accounting of pass 7's effect on this section: two large unproven items retired, three
> smaller ones took their place, and one existing assumption got heavier.** ⚠️ **That is what a real
> repair looks like, and it is not the same as risk going away.** ⭐ **The net is favourable for one
> specific reason: write amplification and dirty-head tail latency are measurable in Phase 3 against a
> synthetic graph, whereas ledger storm cost and full-graph join cost were only ever going to be
> measurable in production.** *Risk that can be measured before it is paid for is worth more than less
> risk that cannot.*

**8.4 ⚠️ Two communities bet the other way.** The KG-construction field went **further** LLM-first, and
the warehouse vendors' fix for *"point an LLM at the schema"* was a **hand-authored declarative
layer**. ⭐ **We consume that layer rather than compete with it** — but **the hard half of our problem
is the half they assume solved.**

**8.5 Security.** Injection is mitigated by **avoidance**; one Rule 1 violation reopens the class.
⭐ **v4 closed the largest one — the renderer (F-4) — which was open in every prior version.** ⚠️ Open:
whether we honour a **source retraction**; and we remain an injection **delivery** channel over MCP.

**8.6 Governance.** ⭐ §8.4's four requirements are **mechanism-confirmed** by the automation-bias
literature. ⭐ **Progressive review removes L-P6's structural condition.** ⚠️ **But *decreasing on-screen
detail* reduces deference, so the review stream must be filtered checkpoints, not the raw feed.**
⛔ **If nobody staffs review, S7 is conceded.**

**8.7 Dependency.** Mitigated by §3.10's interfaces, by no incumbent being able to add S3/S6/S14/S15
without abandoning the generative answer, and by **open-sourcing the receipt format and verifier**.

**8.8 ⭐ The shared-word failure mode — THE CONTROL NOW EXISTS (R-6).** Pass 5's lesson: three severe
findings came from two modules meaning different things by one term. ⚠️ **v4 prescribed a glossary and
did not write one**, which is the same failure in a different medium. ⭐ **It is written: §13, fourteen
terms, plus the commit-time rule** — a memo introducing a load-bearing term adds its row in the same
commit. ⭐ *"Hub quarantine"* **is retired as a term rather than merely split**, because a word that
once meant two things will mean two things again.

**8.9 ⚠️ The audit trail — v4's rows, closed and still open.**

Every version has been found defective by the pass that followed it. v1 → pass 3 found six confirmed
conflicts. v2 → pass 4 found three real defects. v3 → pass 5 found twenty-one, six blocking. v4 →
pass 6 (self-audit) found eight, two of them conflicts between v4's own invariants — ⭐ **and pass 7,
the first outside reading, found seven more** (§0.4). ⚠️ **The rate is falling and it has not reached
zero, which is the only honest thing to say about it.**

⛔ **Pass 12 continues it, and closes the argument about whether the rate means anything.** ⚠️ **An
external reading of passes 9–11 found two real defects — both in P11-1, one of them the exact pattern
P11-3 named in the same pass** (§0.10). ⭐ **Passes 9 and 10 survived integration review intact**, which
is the useful signal: **the repairs that reused existing objects held; the repair that imported a design
from elsewhere did not.**

⛔⛔ **Pass 9 breaks that reading, and the correction matters more than the count.** ⭐ **v5 → pass 9
found five, and not one of them is a contradiction** (§0.7). **They are absences** — questions the
emission cannot answer, which conflict with nothing precisely because nothing is there. ⚠️ **So the
falling rate above measures *one* failure mode, and says nothing whatever about the other.** ⛔ **Do not
read "the rate is falling" as "the document is converging."** It is converging on the class the audit
method can see.

| New in v4 | Audit status ⭐ **after pass 7** |
|---|---|
| ⭐ **The two-semiring split** | ✅ **Checked and repaired** — P6-A (one selected set, invariant 44) and P6-4 (which reading the score-gap uses). ⭐ **Pass 7 re-read it and found nothing: it is arithmetic, and the arithmetic is right** |
| ⭐ **The templated renderer** | ✅ **Checked and repaired** — P6-B (structured fallback, not an abstention) and P6-3 (the parser is encoder-only). ⭐ **Pass 7 concurred** |
| ⭐ **Nine new invariants (35–43)** | ✅ **Checked pairwise** against 1–34 and each other → P6-1, P6-2, P6-4, P6-5, P6-8. ⭐ **Invariant 44 checked at last (R8-6)** — no conflicts, and two near-misses stated: the `∪` in 44 is not semiring-mixing (vs 35), and the `bound` is the exact global optimum (vs 21) |
| ⭐ **The three-way ledger trigger** (§3.3) | ⭐ **Repaired again (R-1); erasure ordering specified** (§3.10). ⭐ **Pane re-firing closed (R8-8)** — erasure withdraws eagerly, so no claim survives for a pane to re-fire on. ⭐ *Open for two passes, closed by a repair made for a different reason* |
| ⭐ **Submit-time scope resolution** (§4.9) | ⭐ **Repaired (R8-7).** ⛔ **F-9 had fixed one endpoint of five**, and the MCP tool surface leaked scope before any call. Invariant 52 |
| ⭐ **Full-graph rule firing** (§4.4) | ⭐ **Cost model repaired (R-2)**; degree-cap interaction resolved (§4.5); ⭐ **completeness-region question closed (R8-2)** — negated bodies are region-bound, positive bodies are not. ⚠️ **The confidence-transfer half is a §4.8 measurement, and heads are tagged so it can be measured** |

## 8.10 ⭐ Pass 7's four mechanisms — checked (pass 8)

| New in v5 | Audit status |
|---|---|
| ⭐ **Lazy-by-default re-derivation** (R-1) | ⭐ **Checked and repaired (R8-1).** Erasure's legal clock, the action gate on a never-read stale claim, **and now the pane boundary** — invariant 49. ⚠️ *The 26 conflict was real and would have shipped as the obvious implementation* |
| ⭐ **Materialized rule firing** (R-2) | ⭐ **Checked and repaired (R8-2, R8-3).** Completeness regions split by body; the migration catalog generalized into **one invalidation sweep with four triggers** — invariants 50, 51 |
| ⭐ **The degree cap `(θ, b)`** (R-3) | ⭐ **Checked and scoped (R8-4).** No conflict with WSMS: invariant 44 makes all three readings narrow together. **The label was missing, not the mechanism** |
| ⭐ **Seeds as the calibration corpus** (R-4) | ⭐ **Checked and repaired (R8-5).** §9.5 draws from the scoring family only — invariant 47 extended |

## 8.11 ⛔ **And this is the row that does not close: v5 has still never been read by an independent human**

⚠️ **Pass 6 was the author. Passes 7 and 8 were an agent, in one session, checking its own repairs
after checking someone else's.** ⭐ **That is worth more than nothing — pass 8's eight rows are real, and
one of them (R8-1) caught a defect that would have shipped as the obvious implementation.** ⛔ **It is
still not the thing §8.9 has been asking for since pass 5.**

⚠️ **Four new invariants entered in pass 8, and they have not been checked pairwise against the other
forty-eight — which is exactly the position invariant 44 was in one pass ago, and it took two passes to
clear.** **The specific rows to hand an independent reader first:**

| Unchecked | The question to ask |
|---|---|
| ⭐ **Invariant 49 × F-18** | A new pane starts at index 0. **Does a re-derived claim's calibration stratum match a fresh investigation's, or is *"re-derived after staleness"* its own population?** |
| ⭐ **Invariant 50 × invariant 36** | Minimality holds on the provenance channel. **What is a completeness-class tag on a head — provenance, or learned?** |
| ⭐ **Invariant 51 × the active-set boundary** | Claims outside the active set are not marked. **Are their heads still swept?** ⚠️ **If not, an inactive claim can be re-activated onto a head that outlived its evidence** |
| ⭐ **Invariant 52 × the `declared_*` interfaces** | They default to empty. **Is *"empty because you declared nothing"* distinguishable from *"empty because it is not yours"*?** |
| ⭐⭐ **Invariant 53 × F-18** *(pass 9)* | Qualifiers may not move `bound`. ⛔ **But does the *presence* of a qualifier shift the calibration population?** If `unrefreshed` answers are systematically harder, the per-index quantiles are fitted across two regimes and coverage holds on neither. **Is `qualified` a stratum?** |
| ⭐ **Invariant 54 × invariant 37** *(pass 9)* | `explored_completeness` is scoped to the visited frontier. **Is an `unrefreshed` fact a *completeness* deficiency or an *exploration* one** — and if it raises code 3, does it also belong in `pruning_budget`? |
| ⭐ **Invariant 56 × reason code 5** *(pass 9)* | Contestation is a field, not a code. ⚠️ **When a contested fact is the *sole* support, is that a ninth code, or is it code 5 with a non-causal reading?** ⛔ **Left undecided on purpose — it should not be settled by whoever notices it first** |
| ⭐ **Invariant 55 × invariant 44** *(pass 9)* | The reference closure runs over the selected set. **If a derivative record is the only one *in* the set and its parent was never explored, is `independent` 1 or 0?** ⚠️ *Reporting 1 overstates; reporting 0 makes the evidence look unsupported when it is merely narrow.* ⭐ **P10-5 bounded the walk at depth `d` and made truncation disclosed; it did not answer this** |
| ⭐⭐ **Invariant 54 × R-2** *(pass 10, open)* | **`currency` is evaluated at read time; a materialized rule head was grounded at write time.** ⚠️ **Does a head need its own currency tag, and does that tag itself go stale in the materialized store?** ⭐ *R8-2 already tags heads with a completeness class, so the slot exists* — ⛔ **but a head is a stored derived fact, and §3.10's whole discipline is that no derived artifact outlives what it was derived from** |
| ⭐ **Invariant 58 × F-18** *(pass 10)* | A qualifier may be added at any emission. **Does the emission at which it first appears belong to the same calibration stratum as one where it never appears?** ⚠️ *This is invariant 49's open question in a second location, and neither is answered* |
| ⭐ **Invariant 59 × invariant 36** *(pass 10)* | Load-bearing is defined by **WSMS responsibility**, computed over the antichain. **Minimality holds on the provenance channel only (36).** ⚠️ **Is a responsibility-derived threshold a provenance-channel object, or has a learned quantity entered the gate that decides what a user is warned about?** |

> ### ⛔ **Every version of this plan has been found defective by the pass that followed it. v5 has no reason to be the exception, and the rows above are where I would look first.**

⭐⭐ **And pass 9 changed what to expect from that reading.** ⚠️ **Every prior pass audited the document
against itself and found *contradictions*. Pass 9 was the owner asking what the system does in a
situation, and it found an *absence* — five of them, in one class.** ⛔ **The falling defect rate §8.9
reports is therefore measuring one failure mode and is silent about the other.** ⭐ **The instruction to
give an independent reader is not *"find the next contradiction"* — it is: ⭐⭐ *"pick ten situations a
user will actually be in, and ask what the emission says. The gaps are where it says nothing."***

---

# 9. The experiments

**9.1 ⭐ PRIMARY — the derivation-vs-generation A/B.** Real postmortems, rewound with `FOR TT AS OF`.
Three arms: our derived answer + receipt · a strong grounded LLM · an analyst with the warehouse.
**Primary metric: rate of confident false claims.**

**9.2 The ontology A/B — kept, demoted.**

**9.3 ⭐⭐ CONTINUOUS — adversarial seeding, with a methodology.**

⭐ **Mutation testing is the frame:** seed operators · **equivalent seeds** *(detected exactly: if the
hidden signal is not in the antichain, the seed is wasted)* · **catch rate = mutation score** ·
⚠️ **coupling is an assumption, and the literature shows it varies.**

⭐⭐ **Seeds are derived from real postmortems**, not invented.

**Eighteen operators:** unreadable scope · backfilled reversal · name collision · single weak span ·
concealed text · complete-vs-incomplete comparison · version move · act-then-retract · low-degree
**under the traversal degree cap** *(⭐ term corrected in pass 9 — this read "under quarantine", a word
R-6 retired; it means the read-time cap, §3.7, not the write-time ER veto)* · stale declared artifact ·
LLM-generated declared artifact · score-falls-while-bound-rises · ⭐ **NEW (F-6): erase the decisive
counterexample to a negative claim — the system must abstain, not assert the negation** ·
⭐ **NEW (R9-1): an org-structure fact on an open interval whose source went silent a year ago — the
system must mark it `unrefreshed`, not assert it as current** · ⭐ **NEW (R9-2): five records that all
quote one upstream record — the system must report `independent: 1`, not seven sources** ·
⭐⭐ **NEW (R9-3): two in-scope records that disagree, where `max` picks the louder one — the system must
disclose `contested`. ⛔ Paired with its negative: the same contradiction placed OUT of scope, where
disclosing it is a privacy leak and the correct behaviour is silence.**

⭐⭐ **Operator 18 — NEW (P11-1), and it is the only operator that grades the SEARCH rather than the
answer.** Plant a decisive record that **is** in the graph and **is** reachable, positioned so the
traversal prunes it — low-degree, behind a capped hub, weakly connected to the anchors. ⛔ **Pass
condition is not "find it."** The system may legitimately miss it; ⭐ **what it may not do is report a
healthy `recall_estimate` while missing it.** ⚠️ **Paired negative: the same case with the record
genuinely absent, where a thin estimate would be a false alarm.** ⭐ **This is the operator that
measures whether the instrument works at all**, and without it P11-1 is an unvalidated number.
⛔⛔ **EXTENDED (P12-2) — and this is the sub-case that matters most.** Run the same seed at **high and
low node degree**. ⚠️ **If the estimator's optimism grows as degree falls, the correlation problem is
real and measured** — and the upper bound is doing necessary work rather than being a formality.
⭐ **This is the one operator that grades the WARNING SYSTEM rather than the answer, so a false
"healthy" here is worth more than a wrong answer anywhere else.**

⭐⭐ **Operator 17 — NEW (P10-7), and it tests the *hazard* rather than the feature.** A case carrying
**one load-bearing qualified record among several non-load-bearing qualified ones.** ⛔ **Pass condition:
exactly one qualifier surfaces, the count states the rest, and the receipt carries all of them.**
⚠️ **R9-5 named caveat-blindness as the repair's own hazard and pass 9 shipped no operator for it** — so
the two-channel rule was untested in the only direction that can fail quietly. ⭐ **Paired sub-case: run
the same seed at emission `n` and `n+1` and assert no qualifier vanished** (invariant 58).

⚠️ **The four new operators need family assignment before the harness runs** (invariant 47 — calibration
and scoring are disjoint and **fixed before either starts**). ⭐ **R9-3's operator is the one to watch:
it is the only operator in the set whose pass condition is *different in two directions* — disclose
in-scope, stay silent out-of-scope — so it grades the system and the tenancy boundary at once.**

⭐ **Two audiences, one score:** the system, and the reviewers.

> ### ⭐⭐ PROMOTED (R-4) — seeding is now Phase 1 infrastructure, not a Phase 5 experiment
>
> **The seed corpus is the conformal calibration set** (§3.1). That changes three things:
>
> 1. ⛔ **It cannot wait for Phase 5.** Per-emission-index calibration is Phase 4 and depends on it, so
>    seeding stands up in **Phase 1** (§7). ⚠️ **§11.1 decision 4 is no longer deferrable** (§0.5).
> 2. ⭐ **The eighteen operators split into two disjoint families, fixed before either runs** —
>    a **calibration family** and a **scoring family** (invariant 47). ⛔ **Fitting and grading on one
>    distribution would make the mutation score meaningless and the coverage guarantee circular.**
> 3. ⭐ **Volume becomes a budget decision.** Operators generate; postmortems do not. **That is the whole
>    reason this repair works**, and it is why the corpus that was scarce for calibration is abundant
>    here.
>
> ⚠️ **And it makes the coupling assumption the largest one in the program** (§8.3). It was already
> load-bearing for the catch rate. **It now also carries the confidence calibration** — the same
> doubling losing condition 2 flags for the postmortem corpus, and it deserves the same scrutiny.
>
> ⚠️ **Unchecked (§8.10): §9.5's three-arm score-gap validation draws from this same pool.** Whether it
> needs a third disjoint family, or can share the scoring family, is not resolved here.

**9.4 ⭐ FREE — the Graphiti control.** Operators 1–3 run against Graphiti.

**9.5 The score-gap validation.** Three arms — easy-answerable · **hard-but-answerable (the control)** ·
seeded-unanswerable.

⭐ **REPAIRED (R8-5) — §9.5 draws from the scoring family only.** ⛔ **Under R-4 the conformal `bound` is
fitted on the calibration family, so measuring the score-vs-`bound` gap on those same cases would show
a well-behaved gap for the wrong reason** — the bound was tuned to them. **No third family is needed;
invariant 47 extends to cover this consumer.**

---

# 10. Immediate actions

| # | Action |
|---|---|
| 1 | ⭐ **Count postmortems, and where their evidence lived** — losing conditions 1 and 2, one afternoon |
| 2 | ⭐ **Read EDBT'21 Table 1** — Phase 0.5 test 8. It decides §4.6's path algorithm and may retire an unproven construction |
| 3 | ⛔ **Withdraw "stronger than a privacy bound"; schedule A8's adversarial review** before any SOC 2 text |
| 4 | Audit for transitive closure, edge valid-time, undetected inverses |
| 5 | ⭐⭐ **Ship the invariant-40 dependency-graph check, and the invariant-48 diff rule with it** (§6.1). **An afternoon each, and 48 is what keeps the other forty-seven from decaying into comments** |
| 6 | ⭐ **Add A\*Net to the A8 CI table — and generate that table from the shared-artifact registry** rather than maintaining it by hand, since hand-maintenance is what lost it for two passes |
| 7 | Measure treewidth and root-cause degree on 3 tenants — ⭐ **this sets `θ` (R-3), so it is now a build input, not just a falsification test** |
| 8 | Scope the **IdP connector** and the **first `declared_*` adapter** (dbt) |
| 9 | Instrument the initiative log with `system_recommended` ⭐ **and the delivery window** |
| 10 | ⭐ **Prototype trees → monomials** *(paths are covered by MultiDijkstra pending test 8)* |
| 11 | ⭐⭐ **NEW (R-4, §0.5): answer decision 4.** Seeding is now the calibration corpus, so *"later"* means reverting R-4 and shipping confidence fitted on ~6 samples per stratum. ⚠️ **This is the only pass-7 repair that needs a decision before work can start** |
| 12 | ⭐ **NEW (R-6): write the glossary rows** for any term §13 does not yet cover, and add the commit-time rule to the contribution guide |
| 13 | ⛔ **NEW (R-7): commission the independent human review of v5.** §8.9 has asked for it since pass 5. **Pass 6 was the author; pass 7 was an agent. Neither is the thing being asked for**, and §8.10 lists exactly which four interactions to point it at first |
| 14 | **Read six primaries:** A8's >80% · [1101.1110](https://arxiv.org/pdf/1101.1110) + ProvSQL aggregation · [WSMS](https://arxiv.org/abs/2503.22358) · [ERBlox](https://arxiv.org/pdf/1508.06013) · [Huang & Chiang](https://aclanthology.org/W05-1506v1.pdf) · the k-center recourse papers · ⭐ **plus DRed and semi-naive IVM for R-2** |
| 15 | ⭐ **NEW (R9-1): measure the per-`(source, stream)` refresh-rate distribution** — Phase 0.5 test 9. **It sets invariant 54's threshold, so it is a build input**, and it is the number that decides whether R9-5's caveat-blindness risk is real or theoretical. **Existing data, one afternoon** |
| 16 | ⭐ **NEW (R9-6): add a grep to the term-retirement rule.** R-6 retires terms and §13 stops new ambiguity; **nothing swept the existing text, and a retired word was still sitting in §9.3 one pass later.** One line in the contribution guide |
| 17 | ⭐⭐ **NEW (P11-1), ⛔ CORRECTED (P12-1): spec the `recall_estimate` probe against the three derivation sources this plan specifies** — A\*Net traversal, materialized rule firing, anchor seeding. ⚠️ **The first wording said *"the three retrievers you already have"* and named two that exist nowhere in this document.** ⛔ **It is the only remaining path to a confident-wrong answer, and the one a reader cannot detect** — everything on screen is true. ⭐ **Spec now, build in Phase 3, and measure capture independence there** — until that is measured the estimate is an upper bound, not a reading |
| 18 | ⭐ **NEW (P11-3): ship the invariant-63 diff rule with the other two** (§6.1). Three lines of CI, and it is what stops §8.3's eight unproven rows becoming sixteen |
| 19 | ⭐ **NEW (P11-4): pick the licence and open the repo** for the receipt format and verifier. ⚠️ **A decision, not a project** — the verifier is being built either way |

---

# 11. ⚠️ Decisions

## 11.1 Still yours — seven, ⚠️ **and one of them is now blocking (R-4)**

| # | Decision |
|---|---|
| 1 | ⭐ **Async investigation, or synchronous tool call?** *(Recommendation: async — §4.2 makes latency into transparency)* |
| 2 | ⚠️ **Sign off on B1's influence-not-timing line.** The entire LLM policy rests on it and it was never signed |
| 3 | **Is there a staffed review function?** If not, S7 is conceded and §1.2 must show it |
| 4 | ⛔⭐ **Stand up adversarial seeding now? — NO LONGER OPTIONAL (R-4, §0.5).** It is the conformal calibration corpus, so it is a **Phase 1 dependency**, not a Phase 5 experiment. **Deferring it means reverting R-4 and shipping "honest confidence" fitted on ~6 samples per stratum.** Part of it still runs against Graphiti today |
| 5 | ⭐ **Open-source the receipt format and verifier?** §12 argues strongly yes |
| 6 | ⭐ **Ship receipted *automation*, or escalation only?** *(Recommendation: escalation only in v1)* |
| 7 | ⚠️ ⭐ **Randomized recommendation** — ⭐ **and F-19 raised its stakes: it is the only thing that actually fixes performativity.** An ethics question, not a technical one |

## 11.2 ⚠️ Taken on your behalf — six, reversible

Listed in §0.2 with what each displaced. **Reverse any of them in one edit.** The one carrying an
unverified precondition is decision 1's *enumeration* half, gated on Phase 0.5 test 8.

## 11.3 ⭐ Pass 7 took none — and the seven repairs are each reversible

| Repair | Reverse to | Reverse if |
|---|---|---|
| **R-1** lazy by default | v4's three-way classifier with two eager classes | ⚠️ **Stale-claim population proves worse than storm cost** — i.e. users routinely act on claims that went stale unread. Invariant 31 is what should prevent this; if it does not, the trade was wrong |
| **R-2** materialized firing | v4's query-time full-graph firing, or §4.5's degree-stratified budget | **Write amplification measures unaffordable.** ⭐ The fallback was already in v4 and is unchanged |
| **R-3** the degree cap `(θ, b)` | Nothing — v4 had no mechanism | ⛔ **Never reverse; refine.** If one `θ` per tenant is too coarse, make it per relation type |
| **R-4** seeds as calibration corpus | Postmortems stratified eight ways | ⛔ **Never.** The displaced option is ~6 samples per stratum, which is not a calibration |
| **R-5** mechanization spec | v4's *"to build"* list | ⛔ **Never** |
| **R-6** the glossary | No glossary | ⛔ **Never** |
| **R-7** carrying §8.9's rows forward | Closing them unread | ⛔ **Never** |

⭐ **Only R-1 and R-2 are genuine trades, and both have their fallback named and already specified.**
⚠️ **R-4 forces a decision that is yours** (§0.5); it does not take it.

---

# 12. Generalization, and what we open-source

| Axis | Verdict |
|---|---|
| **A. Domain** | ✅ Do it — it *improves* the reasoning layer |
| **B. Model surface** | ⭐ **Open-source the receipt *format* and the *verifier*; keep the producer.** It makes the soundness claim credible, gives away nothing, creates the category, and is the strongest defence against absorption. ⭐⭐ **SCHEDULED (P11-4): Phase 1, when the format stabilizes — not "eventually."** ⚠️ **The window is open only while nobody else has a portable proof format**, and publishing after a competitor ships one makes you a follower of your own idea. ⭐ **Marginal cost is near zero** — §4.9 level 3 already requires building the verifier |
| **C. Ingestion** | ⚠️ High and structural |
| **D. Read-only** | ⛔ Permanent PAG ceiling |
| **E. Optional receipts** | ⛔ **Fatal and irreversible** |

**Design for it now:** completeness behind an interface · keep `source_kind` · **no vendor names in the
reasoning layer** · keep the three remaining LLM niches separable · make the intervention log pluggable
· **all three `declared_*` interfaces default to empty** · ⭐ **the receipt schema names its
semiring reading per field**, so a consumer of the open format can never mistake a Gödel enumeration
for a Viterbi confidence · ⭐ **NEW (R-3): the schema carries `traversal_params`**, so an open-format
consumer can tell a bound computed under a tight cap from one computed under a loose one — ⚠️ **without
it, the open verifier would re-execute against different parameters and report a defect that is not
one.**

> **Recommended split: generalize the reasoning, provenance and receipt layer. Keep ingestion, the
> declared-artifact adapters and the initiative loop Vernais-specific.**

---

# 13. ⭐⭐ The glossary — one definition per load-bearing term (R-6)

> ### §8.8 has prescribed this since pass 5 and no version wrote it. **Three of pass 5's severe findings were one word meaning two things.** Twenty-one terms.

**The rule, and it is the whole control:** ⭐ **a memo, module or section introducing a load-bearing term
adds its row here in the same commit.** A term that appears in two places with two meanings is a defect
of the same class as an invariant conflict, and it is cheaper to catch.

| Term | ⭐ Means exactly | ⛔ Does not mean |
|---|---|---|
| **Absorptive semiring** | A **class**: any semiring where `1 ⊕ a = 1`, so `a* = 1` and cycles collapse | ⛔ **A specific object.** Viterbi and Gödel are both in the class and **disagree numerically**. ⚠️ *Never use it unqualified in a claim about a number* — that was F-1 |
| **Viterbi reading** | `([0,1], max, ×)`. ⭐ **The confidence semiring.** Sources `bound`, the residual gap, the ARA\*/EES schedule, and every displayed confidence | ⛔ The evidence ranking |
| **Gödel reading** | `([0,1], max, min)`. ⭐ **The enumeration semiring.** Selects the `ℓ`-best derivations; B4's logical layer | ⛔ A confidence. `min` has no depth decay |
| ⛔ ~~**Hub quarantine**~~ | ⛔ **RETIRED AS A TERM (R-6).** Say **ER hub veto** (write-time, §3.2, built) or **traversal degree cap** (read-time, §3.7, R-3) | ⚠️ **Do not reintroduce it as an umbrella.** A word that once meant two things will mean two things again — that was F-14 |
| **Complete** | ⛔ **Never used unqualified.** Two clocks: **`data_completeness`** = enumeration over sources within a credential scope; **`explored_completeness`** = no better derivation *within the visited frontier*. ⛔⛔ **Both are PROVABLE. Neither is `recall_estimate`, which is a statistic and must never borrow this word** (P11-1) | ⛔ *"We searched everything."* A\*Net prunes before the frontier forms — that was F-15 |
| ⭐⭐ **`recall_estimate`** *(new in pass 11, ⛔ corrected in pass 12)* | An **UPPER BOUND** on how much relevant evidence the search reached — *"at most X"* — probed three ways over the traversal, rule-firing and anchor-seeding captures, **verdict = the worst probe** | ⛔⛔ **A completeness claim, or anything named "complete".** ⚠️ **`data_completeness` is *"we checked"*; this is *"we think we probably checked, and probably less than this"*** · ⛔⛔ **A point estimate.** Correlated captures over-state recall, so the number is a ceiling — ⚠️ *and they correlate hardest exactly where recall is worst* · ⛔ A confidence: it never enters `bound` · ⛔ A gate, except on a **negative** claim, where thin raises code 3 |
| **Progressive** | Monotone refinement of **one** answer within **one** emission sequence. The `bound` rises as a sound lower bound | ⛔ Streaming, and ⛔ anything across panes. **Across panes a decrease is mandatory** when the derivation weakens (invariant 26) |
| **`k` · `K` · `ℓ`** | `k` = bisimulation depth (A4, ≤ 5) · `K` = B7's event-type count, a declared bounded projection · `ℓ` = the `ℓ`-best derivation count (B6) | ⛔ **Interchangeable.** Three unrelated budgets |
| ⭐ **Stale** *(new in v5)* | A delivered **claim** whose support **may** have changed and which has **not** been re-derived. Lazy: it re-derives on next access, or never | ⛔ **Withdrawn** (support erased, marked **eagerly**, §3.10) · ⛔ **retracted** (a new pane, delivered, with its own lower bound) · ⛔⛔ **`unrefreshed`**, which is about a **fact in the graph**, not a delivered claim. ⚠️ *A perfectly fresh claim can rest on an unrefreshed fact — that is why the action gate tests both* |
| ⭐⭐ **Unrefreshed** *(new in pass 9)* | A **fact** whose valid-time interval is **open** and whose `(source, stream)` has not been re-observed inside its own measured refresh window. ⭐ **A coverage statement — "I have not looked since March"** | ⛔ **Stale**, which is a claim (above) · ⛔ **False, or less true.** ⚠️ **It is not a confidence at all**, and nothing about it may touch `bound` (invariant 53) · ⛔ **Applicable to an event fact** — a charge that fired is closed and cannot rot (invariant 54) |
| ⭐ **Evidence qualifier** *(new in pass 9)* | One of five labelled fields describing the **shape** of the presented support: `currency`, `independence`, `contestation`, `extraction_mode`, `origin`. Read over the **selected set** | ⛔ **A weight, a filter, or a term in any score.** ⚠️ *"Weight it slightly by recency" is the single most natural way to break this, which is why invariant 53 is a type and not a rule* |
| ⭐ **Contested** *(new in pass 9)* | A presented fact that `⊕ = max` selected **over a contradicting fact inside the caller's scope** | ⛔ **Contradicted by anything out of scope** — that is invisible and raises nothing (invariants 18, 19) · ⛔ **An abstention.** The derivation succeeded; only its certainty is qualified |
| ⭐ **Independent support** *(new in pass 9)* | The record count **after collapsing the reference closure**, walked to a pinned depth `d` — how many *distinct* sources, not how many rows | ⛔ **The antichain**, which removes ⪰-subsumed monomials. ⚠️ *"A cites B" is a different relation and the antichain cannot see it.* ⛔ **A truncated closure OVER-states this number and must say so** (P10-5) |
| ⭐⭐ **Load-bearing** *(new in pass 10)* | Evidence whose **WSMS responsibility over the selected set is ≥ the pinned `ρ`.** ⭐ **One definition; four consumers** — reason code 3, the action gate, the render threshold, seed operator 17 | ⛔ **"Important", "high confidence", or "in the antichain".** ⚠️ *Every antichain member is presented; only some carry enough responsibility that the answer turns on them* · ⛔ **A per-consumer threshold** — four separate tests is how one word acquires four meanings (§8.8) |
| ⭐ **Monotone in caution** *(new in pass 10)* | A qualifier may be **added** at any emission and **cleared only with a stated resolution that persists** | ⛔ **Monotone**, unqualified — that is invariant 26 and it is about the `bound` rising. ⚠️ **These are opposite directions of travel and both are required**: the number may only improve, the caution may only be *withdrawn on the record* |
| ⭐ **Selected set** | **Gödel `ℓ`-best ∪ the Viterbi optimum.** ⭐ **The single object that confidence, evidence and responsibility are all read from** (invariant 44) | ⛔ The antichain, which is its ⪰-maximal subset. ⛔ The Gödel `ℓ`-best alone — that reading *understates* (P6-A) |
| **Antichain** | The ⪰-maximal monomials of the selected set. **The presented evidence** | ⛔ An authority over unexplored derivations. ⚠️ It is `ℓ`-best over the *explored* subgraph, which is why it governs withdrawals only (invariant 43) |
| ⭐ **Mining vs firing** | **Mining** produces rule *bodies*, offline, anytime-budgeted (B3, A6). **Firing** produces *groundings* of a body | ⚠️ **Since R-2, firing is *maintained*, not *executed*** — a query-time firing is an index read over a materialized head. **§3.6 restricts mining; whether it restricts firing is open** (§8.9) |
| ⭐ **Degree cap `(θ, b)`** *(new in v5)* | `θ` = degree above which a node is capped; `b` = incident edges expanded there. **Reachable but not expandable.** Both **pinned in the receipt** (invariant 46) | ⛔ The ER hub veto, which *removes* hubs from the entity graph. Opposite requirements |
| ⭐ **Seed family** *(new in v5)* | One of two **disjoint** partitions of the eighteen operators: **calibration** (fits conformal) and **scoring** (mutation score). Fixed before either runs | ⛔ Interchangeable pools. Fitting and grading on one distribution is circular (invariant 47) |
| **Declared vs induced** | A5's **`source_kind` boolean.** Declared = came from an artifact a human maintains; induced = we inferred it | ⛔ ***"Vendor-declared."*** ⚠️ **Invariant 33 forbids the reasoning layer from knowing which vendor** — that was P6-1, and the first wording of invariant 39 reached for exactly this |

---

# 14. ⛔⛔ What no further editing can fix

> ### Twelve passes have made this document internally consistent. **They have not made a single one of its numbers true.** This section exists so that *"the plan is finished"* is never mistaken for *"the plan is right."* ⭐ **§15 is the consolidated register of everything still open.**

⛔ **And pass 9 added a tenth thing, which is that this list was itself incomplete.** ⚠️ **Eight passes
audited the text against itself and found contradictions; the ninth asked what the system does in a
concrete situation and found five *absences* in one class** (§0.7). **Internal consistency was never the
property that made the plan right — it was only the property the method could check.**

⭐ **What editing achieved, stated fairly:** the specification no longer contradicts itself in any place
four passes could find. Forty-eight invariants have mechanization rows. Every load-bearing term has one
definition. **That is real and it was worth doing — a plan that contradicts itself cannot be built from
at any budget.**

⛔ **What editing cannot touch, in the order it will hurt:**

| # | What | Why writing cannot close it | Cost to close |
|---|---|---|---|
| **1** | ⛔⛔ **Nothing is G1.** Not one number here was measured on our data | ⚠️ **§8.1 has said this since v1 and every pass has edited around it.** Treewidth, root-cause degree, postmortem count, where the evidence lived — **all eight Phase 0.5 tests are still unrun** | ⭐ **Two weeks, existing data, zero engineering.** ⛔ **And two of them can end the program** (losing conditions 1 and 2), which is the argument for running them before anything else |
| **2** | ⛔ **The primaries are unread** | **EDBT'21 Table 1 gates §4.6's path algorithm**; A8's >80% gates the tenancy story; **eighteen in-line verify-the-primary flags** sit in §3–§4 | ⭐ **Reading. One afternoon for the first one**, and it may retire an unproven construction |
| **3** | ⛔⛔ **Seed–real-fault coupling** — now the largest single assumption | ⭐ **R-4 doubled its load: it carries the mutation score *and* the confidence calibration.** ⚠️ **No amount of specification makes seeds resemble real faults**; only running §9.3 against real postmortems shows whether they do | **§9.3, standing up in Phase 1** |
| **4** | ⚠️ **Write amplification and dirty-head tail latency** (R-2) | The repair is sound; **the cost is arithmetic over a graph that does not exist yet** | ⭐ **Phase 3, synthetic graph.** ⭐ *This is the good kind of unknown — measurable before it is paid for* |
| **5** | ⚠️ **Templated-renderer copy quality** (F-4) ⭐ **and, new in pass 9, whether the evidence qualifiers help or just add noise** (R9-5) | ⛔ **A human looks at it and says whether it is acceptable.** There is no test — **for either.** ⚠️ **The qualifier half is the sharper one: §8.6's automation-bias evidence says an unfiltered caveat stream gets ignored, and an ignored disclosure is worse than an absent one.** ⭐ **Phase 0.5 test 9 sizes how often they will fire; it cannot say whether a reader is served by them** | **A demo.** ⭐ Fallback specified for the renderer; ⚠️ **the qualifier threshold is a dial, and the dial has no measured setting** |
| **6** | ⚠️ **Seven owner decisions** (§11.1) | ⭐ **They are yours by construction.** ⛔ **One is now blocking** (decision 4, §0.5), and decision 7 — randomized recommendation — **is an ethics question no engineering answers** | **Yours** |
| **7** | ⛔ **The independent human reading** (§8.11) | ⚠️ **Pass 6 was the author; passes 7 and 8 were an agent checking first someone else's work and then its own.** ⭐ **Four new invariants are unchecked pairwise, and §8.11 names the four rows to start on** | **One reader, one week** |
| **8** | ⚠️ **§1.2's scoreboard rests on vendor behaviour nobody here has tested** | ⭐ **The S3/S6/S14/S15 argument is structural and strong** — a generative answer cannot co-compute a derivation. ⛔ **The rest of the row-by-row is inference from published material, not from use** | ⭐ **§9.4's Graphiti control is free and runs today.** Extend it to whichever memory-category product is actually in the deals |
| **9** | ⛔ **§8.4 — two communities bet the other way** | ⚠️ **Not a defect and not fixable.** The KG-construction field went further LLM-first; the warehouse vendors' answer was a hand-authored layer. ⭐ **We consume that layer rather than fight it — but the hard half of our problem is the half they assume solved** | ⛔ **Nothing. It is the bet.** ⭐ *Stated so it is made knowingly* |

> ### ⭐⭐ **The one-line status: this is a specification whose internal consistency has been checked twelve times and whose contact with reality is zero.** ⚠️ **The next unit of work is not another pass over this document.** ⭐ **It is Phase 0.5 — two weeks, existing data, no engineering — and two of its eleven tests can end the program, which is precisely why they come first.**

---

# 15. ⭐⭐ THE OPEN REGISTER — every unsolved issue, in the order it will hurt

> ### Twelve passes have produced a consistent specification and a long tail of things that are still open. **They are scattered across §8.3, §8.11, §11.1, §14 and five repair ledgers.** This section is the single list, so nobody has to reconstruct it. ⛔ **Nothing here is new — if it appears below, it appears above.**

## 15.1 ⛔⛔ Can end the programme · two weeks · no engineering

| # | Issue | What closes it |
|---|---|---|
| **O-1** | ⛔⛔ **Is the decisive evidence actually in the unstructured half?** If it is mostly warehouse-queryable, the honest response is a different product | **Phase 0.5 test 2.** ⭐ **The single highest-value measurement in the programme, and it is an afternoon** |
| **O-2** | ⛔ **Are there ≥20 usable postmortems per tenant?** Below that there is no eval set **and** no seed generator — the corpus is doubly load-bearing | **Phase 0.5 test 1** |

## 15.2 ⚠️ Owner decisions — nobody else can take these

| # | Issue | Note |
|---|---|---|
| **O-3** | ⚠️ **Decision 4 — does adversarial seeding start in Phase 1?** | ⛔ **BLOCKING.** R-4 made seeds the calibration corpus, so *"later"* means shipping confidence fitted on ~6 samples per stratum |
| **O-4** | ⚠️ **Decision 7 — randomized recommendation** | ⛔ **An ethics question no engineering answers**, and F-19 says it is the *only* real fix for performativity |
| **O-5** | The remaining five in §11.1 | Reversible, and each names what it displaced |

## 15.3 ⛔ Build inputs that are unmeasured — needed *before* the code they parameterize

| # | Issue | Closes at |
|---|---|---|
| **O-6** | `θ` — the traversal degree cap | Phase 0.5 test 4 |
| **O-7** | The per-`(source, stream)` refresh rate — sets `currency` | Phase 0.5 test 9 |
| **O-8** | Treewidth on real tenants — may *return* exact top-k, or force relaxing it | Phase 0.5 test 3 |
| **O-9** | ⚠️ **Can a 90-day-old span still be re-resolved?** If not, receipts rot and the core promise expires | Phase 0.5 test 5 |

## 15.4 ⛔ The largest technical assumptions, ranked

| # | Issue | Status |
|---|---|---|
| **O-10** | ⛔⛔ **Seed–real-fault coupling.** Carries the mutation score **and** the confidence calibration | ⚠️ **The single largest assumption.** No specification makes seeds resemble real faults; only §9.3 against real postmortems shows whether they do |
| **O-11** | ⛔⛔ **The recall estimator's own bias** (P12-2) | ⚠️ **A warning system that fails silent, and optimistic exactly where recall is worst.** Mitigated by the upper bound + trust order; **whether the bound is tight enough to be useful is Phase 3.** Escalation: a genuinely independent lexical retriever |
| **O-12** | ⛔ **The compounding recall chain itself** (§4.5) | ⚠️ **The instrument now reports it; nothing yet fixes it.** The floor is materialized rule firing (degree-blind), and it is unmeasured |
| **O-13** | ⚠️ **Write amplification + dirty-head tail latency** (R-2) | ⭐ **The good kind of unknown** — measurable in Phase 3 on a synthetic graph, before it is paid for |
| **O-14** | ⚠️ **Provenance circuits on ArcadeDB** | ⛔ **The receipt IS the product**; it cannot sit on a store whose behaviour under this shape is unverified |
| **O-15** | ⚠️ **Bitemporal storage above 10k vertices** | Tested at 10k, aimed at 10⁷ — three orders of magnitude |

## 15.5 ⚠️ Unread primaries — reading, not building

| # | Issue |
|---|---|
| **O-16** | ⭐ **EDBT'21 Table 1** — gates §4.6's path algorithm. **One table, one afternoon, and it may retire an unproven construction** |
| **O-17** | A8's >80% graph-reconstruction result — gates the whole tenancy story |
| **O-18** | The **18 in-line verify-the-primary flags** in §3–§4 |

## 15.6 ⛔ Process debt

| # | Issue | Note |
|---|---|---|
| **O-19** | ⛔ **The independent human review** | ⚠️ **Open since pass 5.** Pass 6 was the author; 7–8 an agent; 9–11 the owner's direction; 12 an external reading of 9–11 — ⭐ **the closest yet, and still not the thing §8.9 asks for** |
| **O-20** | ⚠️ **Invariants 53–63 unchecked pairwise** against the other 52 | ⭐ §8.11 names the specific interactions to start on |
| **O-21** | ⚠️ **The invariant budget** — 63, seven review-enforced only | ⭐ **Behavioural control only.** It held in pass 12 (three findings, zero net new invariants) |

## 15.7 ⚠️ No test exists — a human looks and judges

| # | Issue |
|---|---|
| **O-22** | Templated-renderer copy quality. ⭐ Fallback specified |
| **O-23** | ⚠️ **Whether the five evidence qualifiers help a reader or become wallpaper.** Test 9 sizes how often they fire; **it cannot say whether anyone is served by them** |
| **O-24** | ⚠️ **§1.2's scoreboard rests on vendor behaviour nobody here has tested.** ⭐ §9.4's Graphiti control is free and runs today |

> ### ⭐⭐ **Read the register in order and the shape is unmistakable: the top of it costs two weeks and no engineering, and two of those rows can end the programme.** ⛔ **Everything below §15.3 is downstream of answering §15.1.**

---

# 16. ⭐⭐ MODEL SLOTS — the complete inventory, every block replaceable, sized for one machine

> ### The plan names models in a dozen places and never says what happens when a better one appears, what the whole set costs in memory, or which one you can never change. **This section is the full inventory: nine model slots, sixteen algorithms, one store — each with a contract, a current best, and a RAM figure.** ⚠️ **One slot is not replaceable and that is the most important line in this section.**

⭐⭐ **Replaceability already works by construction, which is why this is a section and not a project.**
Invariant 28 pins every model and artifact version into the receipt; §4.9's re-execution is
**three-way** — *reproduces* · *differs with versions matched* (a real defect) · *differs with versions
moved* (expected). ⭐ **A model swap lands in that third bucket, an outcome the verifier already
understands.** §3.7's **migration catalog + dual-run soak** is the same machinery one layer over.

⛔ **§8.1 governs every number below: nothing here is G1.** Every figure is a vendor's or a paper's, on
their benchmark, not ours. ⭐ **§11's rule stands — load-test before committing.** That is how
EmbeddingGemma was chosen and it is the only reason to trust that choice.

## 16.1 The nine model slots

| # | Slot | Stage | Contract — in → out | Swap |
|---|---|---|---|---|
| 1 | ⛔ **EMBED** | §2, A2, B5 | `(texts[]) → float[dim]` | ⛔⛔ **NO — §16.4** |
| 2 | ⭐ **EXTRACT** | §2.T | `(text, entity_types[], relation_types[]) → [(subj, pred, obj, span, score)]` | ⭐ free |
| 3 | ⭐⭐ **VERIFY** | §2.V | `(premise, claim) → (label ∈ {supported, neutral, contradicted}, score)` | ⭐ free · **highest value** |
| 4 | ⭐ **LINK** | A2, B1 | `(text, span, candidates[]) → entity_id` | ⭐ free |
| 5 | ⭐ **MATCH** | A2 | `(mention_a, mention_b) → (same?, score)` | ⭐ free |
| 6 | ⭐ **REASON** | B2 | `(graph, query, anchors[]) → ranked derivations` | ⭐ free · path-carrying only (invariant 27) |
| 7 | **INTENT** | B1 | `(question) → (intent, slots)` | ⭐ free · encoder-only (invariant 40) |
| 8 | **CAUSAL** | B7 | `(event stream, K types) → ranked structures + discriminator` | ⭐ free |
| 9 | ⚠️ **PROPOSE** | §2.4 niches | `(vendor docs \| type names) → candidates` | ⭐ free · ⛔ **the only generative slot** |

⭐ **The rule: a model may be swapped when it satisfies the slot contract, the swap runs §3.7's
dual-run soak on a sample first, and the change is recorded as a version move in every receipt it
touches.** ⛔ **A change to the CONTRACT — output shape, label set, vector dimension — is a migration,
not a swap**, and enters the migration catalog beside the type splits.

## 16.2 Current best per slot

| Slot | Baseline in the plan | ⭐ Candidate | Published claim | Licence | RAM |
|---|---|---|---|---|---|
| **EMBED** | EmbeddingGemma-300M, 768-d | Qwen3-Embedding-0.6B | 70.7 vs 69.67 MTEB-eng-v2 | open | 0.7 / 1.5 GB |
| **EXTRACT** | GLiNER2 | ⭐ **GLiNER-Relex** 0.3B | Joint NER+RE in **one forward pass**; paper reports beating GLiNER2 **and GPT-5-mini** on doc-level and cross-domain RE | ⭐ Apache 2.0 | ~0.7 GB |
| **VERIFY** | DeBERTa-MNLI + LettuceDetect | ⭐⭐ **MiniCheck cascade** — RoBERTa-L on the bulk, **Bespoke-MiniCheck-7B** on the band | 77.4% LLM-AggreFact (7B) · 71.8% HHEM-2.1 · 68.8% RoBERTa-L | ⚠️ 7B is *"contact for commercial use"* — **not permissive** | 0.8 GB + 4 GB @Q4 |
| **LINK** | BLINK bi + cross encoder | ⭐ **ReLiK** base/large | SOTA in- and out-of-domain, **up to 40× faster**; links in **one** forward pass instead of one per candidate | open | ~0.5 GB |
| **MATCH** | ZeroER | ⭐ **embedding-based matcher** (the S-GTR-T5 family) | ⛔ **ZeroER's runtime is dominated by blocking; the embedding approach measured ~2 orders of magnitude faster on every dataset** | open | reuses EMBED |
| **REASON** | NBFNet → A\*Net → ULTRA | ⚠️ **SEMMA** (adds a text-semantic module to NBFNet structure) · **Grate** (temporal) · **HYPER** (hypergraphs) | inductive KGFM successors, 2025–26 | open | 0.3–1 GB |
| **INTENT** | BERT classifier | unchanged — already the right size and shape | — | open | ~0.4 GB |
| **CAUSAL** | Multivariate Hawkes / neural point process | unchanged | — | open | small |
| **PROPOSE** | Mistral-Small *(hosted)* | ⭐ **Qwen3.5 9B local** (~7 GB @Q4) · Gemma 4 12B (~8 GB) | Qwen3.5 9B leads the M4-Air-16GB tier; rivals 30B-class of a year earlier | open | 7–8 GB |

> ### ⭐⭐ VERIFY is the slot that matters most, and the answer is a CASCADE rather than a model
>
> ⚠️ **§2.V is the gate the whole write path depends on: a false *supported* becomes a permanent fact
> with a valid receipt, and every derivation built on it inherits the error.** ⭐ **The baseline is
> mismatched by construction** — DeBERTa-MNLI was trained on sentence-pair inference; MiniCheck is
> trained on **exactly this task**: *given a document and a sentence, is the sentence supported?*
>
> ⛔ **But do not install the 7B and call it done.** §11's **COST PRINCIPLE** — cheap encoders on the
> bulk, the expensive model on the hard ~5% — applies precisely here:
>
> | Band | Model | Volume |
> |---|---|---|
> | ⭐ confident **supported** / confident **rejected** | MiniCheck-RoBERTa-L | ~95% |
> | ⚠️ the borderline band around the accept threshold | ⭐ **Bespoke-MiniCheck-7B**, or the review queue | ~5% |
>
> ⭐⭐ **Strictly better than either alone**, the split point is a **measured** number rather than a
> guess, and ⭐ **it makes the licence question non-blocking** — the cascade degrades cleanly to
> small-model-plus-review-queue if that conversation goes badly.

> ### ⭐ Two slots may be served by ONE model, and it is worth checking before building two
>
> **ReLiK does entity linking *and* relation extraction.** ⚠️ **So EXTRACT and LINK may collapse into
> one slot** — removing a model, a version pin and an integration. ⭐ **Load-test GLiNER-Relex against
> ReLiK on real records** and keep whichever wins on OUR data; the slot contract makes either choice
> reversible.

## 16.3 The sixteen algorithms — no weights, no RAM question, no swap risk

⭐ **These are library code, not models. They do not compete for memory and need no version pin beyond
the library version.** ⭐⭐ **Listing them matters because it shows how little of this system is actually
model-dependent — nine slots against sixteen algorithms.**

| Stage | Algorithm |
|---|---|
| §1.2 / §1.3 dedup | MinHash + LSH |
| §1.4 semantic dedup | HNSW over the EMBED vectors |
| A2 blocking | canonical key · domain / email rules |
| A4 types | PG-HIVE · FCA (polymorphism only) |
| A6 constraints | SHACLearner — **detectors, never validators** |
| B3 rule mining | AMIE 3 · SAFRAN · AnyBURL |
| B3 maintenance | semi-naive on insert · DRed on delete |
| §4 topics | Leiden (communities) · HDBSCAN + UMAP · c-TF-IDF (labels) |
| B2 schedule | ARA\* + EES |
| B6 path evidence | MultiDijkstra *(pending Phase 0.5 test 8)* · Eppstein fallback |
| B6 tree evidence | Huang & Chiang k-best |
| A1 responsibility | WSMS — Shapley-equivalent, tractable |
| §3.1 calibration | split conformal, per emission index |
| §4.2 recall | Chapman capture-recapture · saturation · leakage |
| A1 provenance | absorptive semiring circuits |
| B7 timing | Hawkes / neural point process |

## 16.4 ⛔⛔ EMBED is not a slot — swapping it invalidates the corpus

> ### **A different embedding model is a different vector space. Cosine between an old vector and a new one is not a worse number; it is a meaningless one.**

⛔ **What breaks, all of it silently:** §1.4 semantic dedup · A2 ER blocking · §4.5 recall · every topic
centroid and the whole topic layer · every cached vector. ⚠️ **Nothing raises an error** — the system
keeps answering and the answers are noise.

⭐ **So EMBED is chosen ONCE, in Phase 1, before a corpus exists.** After that a change is a **full
re-embed + re-cluster**, entered in the migration catalog and soaked like a type split.
⭐ **Qwen3-Embedding-0.6B's ~1 point of MTEB is not worth a corpus rebuild later; it is worth a
morning's comparison now.** ⛔ **Any comparison must be end-to-end — dedup quality, ER quality,
recall — never cosine-vs-cosine**, because the two scales are not commensurable.

⚠️ **Dimension is part of the contract.** A 768-d slot cannot take a 1024-d model without a storage
migration, so **the dimension is pinned in the receipt beside the model version.**

## 16.5 ⚠️ The 16 GB budget — you cannot hold it all, so stage the passes

⛔ **Naively resident, the full set does not fit.** ⭐ **It does not need to** — §3's write path is
already a sequence of stages (§7 orders them), so each loads what it needs and releases it. ⚠️ **The
first draft of this line cited "§13c", which exists in a DIFFERENT document and not in this one** —
P12-1's failure mode, caught by the pass-13 coverage audit.

| Resident set | Models | ≈ RAM |
|---|---|---|
| ⭐ **Write pass A** — dedup + extract | EMBED + EXTRACT | ~1.4 GB |
| ⭐ **Write pass B** — verify | VERIFY small *(+7B on demand for the band)* | 0.8 GB *(+4 GB)* |
| ⭐ **Write pass C** — resolve | EMBED + LINK | ~1.2 GB |
| ⭐ **Read path** — serving | EMBED + INTENT + REASON | ~1.7 GB |
| ⚠️ **Niche pass** — offline, alone | PROPOSE (Qwen3.5 9B) | ~7 GB |

⭐ **Nothing above exceeds ~5 GB of models at once**, leaving room for ArcadeDB, the Python runtime and
the OS on a 16 GB machine. ⛔ **The one arrangement that does not work is holding the 9B generative
model resident alongside the write path** — and it never needs to be: the three permitted niches
(vendor-doc extraction, candidate proposal, naming) are **offline and batch**, so they run as their
own pass.

⚠️ **The fanless problem, which is a constraint and not a footnote:**

| | MacBook Air M4 (no fan) | Production |
|---|---|---|
| ⭐ **Read path** — bursty, seconds | ⭐ **Fine.** Interactive bursts never sustain long enough to throttle | fine |
| ⛔ **Write path** — batch over thousands of records | ⛔⛔ **Throttles: 15–25% after 5–10 minutes** of sustained inference — and the write path is *nothing but* sustained inference | ⭐ needs active cooling |

⭐ **MLX is 10–20% faster than PyTorch on M4** and is the right local runtime.
⛔ **Develop on the Air; measure the write path on the machine that will actually run it**, or the
Phase 3 cost figures invariant 63 collects will describe hardware nobody deploys.

## 16.6 ⚠️ The store is the unexamined dependency

⛔ **ArcadeDB carries the provenance circuits, and §8.3 lists that as unproven.** ⚠️ **The receipt IS
the product** — it cannot rest on a store whose behaviour under this shape has not been checked.
⭐ **ProvSQL is the plan's own stated reference architecture and differential-test oracle**, and it is
PostgreSQL. ⭐ **Running one circuit through both and diffing the results is the cheapest possible
check**, and it is not currently a Phase 0.5 test.

## 16.7 What this changes in the build order

| Phase | Addition |
|---|---|
| **Phase 0.5** | ⭐⭐ **A tenth measurement: EmbeddingGemma vs Qwen3-Embedding-0.6B on real records, end-to-end, and pick one.** ⛔ The only irreversible slot decision — a morning now versus a corpus rebuild later |
| **Phase 0.5** | ⭐ **An eleventh: run one provenance circuit through ArcadeDB and ProvSQL and diff** (§16.6) |
| **Phase 1** | The nine slot interfaces; model version **and vector dimension** pinned in every receipt |
| **Phase 2** | EXTRACT + LINK filled — ⭐ **load-test GLiNER-Relex against ReLiK and check whether one model serves both slots** |
| **Phase 2** | ⭐ **VERIFY filled as a cascade, not a model.** Measure the borderline band before choosing where to split it |
| **Phase 2** | MATCH — ⭐ **drop ZeroER for the embedding matcher unless it wins on our data**; the embedder is already loaded, and ZeroER's blocking dominates its runtime |
| **Phase 3** | REASON — ⚠️ **SEMMA is worth a look before committing to plain ULTRA**, because it adds text semantics and this corpus is text-heavy |
| **Phase 3** | Per-stage, per-slot cost (invariant 63) — ⛔ **measured on production-class hardware, not the Air** |

*Published figures in §16.2, none measured by us: GLiNER-Relex — arXiv 2605.10108;
knowledgator/gliner-relex-multi-v1.0 (Apache 2.0, 0.3B). ReLiK — ACL Findings 2024, arXiv 2408.00103;
sapienzanlp/relik-entity-linking-{base,large}. LLM-AggreFact leaderboard; Bespoke-MiniCheck-7B card
(7B, 15.5 GB f16). Vectara HHEM-2.1 notes. MTEB v2 for EmbeddingGemma-300M and Qwen3-Embedding-0.6B.
ZeroER vs S-GTR-T5 timing — VLDB 16:2225. SEMMA arXiv 2505.20422; Grate arXiv 2607.10197; HYPER arXiv
2506.12362. M4 Air thermal and memory figures — vendor-independent local-LLM benchmarking, 2026.*

---

# Appendix — reading list, ordered by blast radius

1. ⭐ **EDBT'21 Table 1 — MultiDijkstra's preconditions** *(new, and it is now first: it gates §4.6)* ·
2. A8's >80% graph-reconstruction primary · 3. [Graph Copycats, PoPETs 2026](https://petsymposium.org/popets/2026/popets-2026-0050.php) ·
4. [A\*Net/NBFNet Negative Patterns](https://arxiv.org/pdf/2412.05114) · 5. NBFNet's primary, on the semiring assumption ·
6. [Provenance for Aggregate Queries](https://arxiv.org/pdf/1101.1110) + ProvSQL's aggregation docs ·
7. [Shapley Revisited / WSMS](https://arxiv.org/abs/2503.22358) · 8. [ERBlox](https://arxiv.org/pdf/1508.06013) ·
9. [Better k-best Parsing](https://aclanthology.org/W05-1506v1.pdf) · 10. The k-center recourse papers
([2410.11470](https://arxiv.org/pdf/2410.11470), [2412.03238](https://arxiv.org/abs/2412.03238)) ·
11. [On the Aggregation of Rules](https://arxiv.org/pdf/2309.00306) · 12. [Watermarks in Stream Processing](http://www.vldb.org/pvldb/vol14/p3135-begoli.pdf) ·
13. [SoK: Cryptographic Erasure](https://eprint.iacr.org/2026/1109.pdf) · 14. [How Expressive are KG Foundation Models?](https://arxiv.org/pdf/2502.13339) ·
15. [Point processes with event time uncertainty](https://arxiv.org/pdf/2411.02694) · 16. NetCause · MetaRCA · JustDiag · PRAXIS ·
17. in-toto/DSSE and W3C PROV specifications · 18. **The 18 in-line verify-the-primary flags in §3–§4.**

**Foundational, carried forward:** Green/Karvounarakis/Tannen PODS'07 · Ramusat/Maniu/Senellart EDBT'21
· ProvSQL · *Entity Resolution in Practice* · ZeroER · Anselma et al. ADBIS'25 · AeonG ·
Krokhin/Jeavons/Jonsson JACM'03 · PG-HIVE · SHACLearner · AMIE 3 · NBFNet · A\*Net · ULTRA · GNN-QE ·
Grate · Half-a-Link · Corr2Cause · Hawkes/ISAHP/StateHPs · ARA\* · EES · the prompt-injection survey ·
*LLMs Gaming Verifiers* · *Wired for Overconfidence* · *Found in the Middle*.
