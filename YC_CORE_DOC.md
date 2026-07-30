# Atmosphor — the company at its core

*Company: **Atmosphor**. Product: **Vernais**. Tagline: **Know what to build next.***
*Working document, 29 July 2026. Written to be read start to finish.*

> **On the blanks.** Everything describing the product, architecture or measurements is verified
> against our own code and logs. Everything marked **[FILL]** is a fact only we can supply —
> customers, revenue, funding, personal history. They are blank deliberately. YC verifies numbers
> afterward; a number we cannot defend is worse than a blank.

---

## 1. The shortest version

A product manager asks, in plain English, *"why are checkouts dropping?"* Today nothing can answer
that. Vernais reads a knowledge graph built from all of the company's connected SaaS tools, walks
the actual evidence, and returns a cited root-cause case file: a verdict, a cross-tool causal
chain, measured impact, the theories it ruled out and why, and a confidence badge that a
deterministic checker can lower but never raise.

Then it does the part nobody else does. The case file becomes an initiative, the initiative becomes
tickets, the tickets become a real GitHub branch and merge, the merge opens a production error
watch, and the whole thing closes against a north-star metric whose formula and baseline were
derived during the investigation itself. **One investigation opens the work. One locked metric
closes it.**

For engineers: *one question, 18 tools, one cited answer that cannot hallucinate — by construction,
not by prompt.* For a child: *a company keeps its diary in twenty notebooks and nobody can read
them all; we read all of them, draw the lines between them, and when you ask why something went
wrong we point at the exact sentences that prove it.*

Our mission, unchanged since the first commit: **a PM should never have to guess at causes.**

---

## 2. The problem we exist for

A modern product team runs on fifteen to twenty SaaS tools — Stripe, Jira, GitHub, Sentry, Zendesk,
Datadog, Mixpanel, Amplitude, Slack, Notion, Linear, Intercom. Each is excellent at its own slice.
None can answer the question that decides what gets built next: **why.**

When something breaks, the *why* is spread across them. A deploy, an error spike, a run of failed
charges, one ticket, three complaints, a Slack thread where someone already guessed right and
nobody wrote it down. The chain exists — it just runs *between* systems that have never heard of
each other, and dashboards aggregate *within* a tool. So the PM opens eight tabs, joins it in their
head under time pressure, and guesses.

**This is a painkiller, and the reason is the cost structure of a wrong guess.** It doesn't cost you
the investigation time. It costs the sprint spent fixing the wrong thing, plus the sprint the real
problem keeps running, plus the credibility when the number doesn't move. A PM who guesses wrong
once a quarter burns a meaningful fraction of the year's engineering capacity on the wrong work.
The people who feel it are PMs past the point where one person holds the whole system — roughly 20
to 500 engineers — and they feel it weekly, not annually.

The obvious alternative is "chat with your data." It fails worse than not having it: **those
systems answer confidently and are sometimes wrong, with no way for the reader to tell which time
it is.** No grounding firewall, no cross-tool entity resolution, no determinism — ask twice, get two
stories. For a PM a made-up cause is strictly worse than no answer, because a plausible wrong cause
gets acted on. The bar here is not "impressive." It is *auditable*.

**[FILL — how we validated the pain before building: how many PMs we talked to, what they said,
and the one sentence from a real user that proved it. This is the answer YC weights most heavily
and it must be an anecdote, not a claim.]**

---

## 3. Why it hasn't been solved, and why it's solvable now

It sits in the gap between three industries that each solve a third. Integration vendors (Fivetran,
Airbyte) move rows and never build meaning. BI (Looker, Amplitude, Mixpanel) renders what happened
inside one schema and never crosses tools or reaches causality. The AI-analytics wave reaches for
causality but skips grounding, producing fluent answers with no receipts.

Three things changed in eighteen months. **Cheap encoders got good enough to do grounded extraction
at bulk scale** — schema-guided extraction and NLI entailment now run near-free on commodity
hardware, accurately enough to be a *gate* rather than a suggestion, so we can fact-check every
claim against its source, not a sample. **Frontier models got cheap per query and stayed far too
expensive per row** — that asymmetry is the entire shape of our architecture. And **the sprawl
crossed a threshold**: twenty tools per team is now normal, past the point any individual holds the
picture. The problem got big enough to be a line item at exactly the moment the technology got
cheap enough to attack it.

---

## 4. The core: a two-layer graph, built with receipts

Everything rests on one artifact — a knowledge graph of the company where nothing enters without
provenance.

**The write path** turns raw payloads into that graph in seventeen stages. Raw records land
immutable and are never mutated. A four-stage dedup cascade ordered cheapest-gate-first — exact
hash, two MinHash-LSH passes, then a semantic pass — removed **38.6%** of our reference corpus as
duplicates before a single expensive model ran. Survivors are embedded into **one shared 768-
dimensional space across every integration**, which is what makes cross-tool similarity *mean*
something instead of being a hand-written rule.

Each signal routes into one of three lanes by a policy lookup costing zero inference. Structured
records (~70%) go through deterministic field-to-triple rules — hallucination rate exactly zero,
because no model is involved. Text goes through extraction *conditioned on a closed vocabulary
declared in config*: **14 entity types, 8 predicates.** A model physically cannot emit an
unsanctioned edge. Hybrid records split — header structured, body text.

Then the gate: every free-text triple is checked by NLI against the exact sentence it came from.
Grounded triples score 0.93–0.99, fabricated ones near zero; below threshold is rejected, not
stored. Everything surviving carries a source signal id, a source raw id, a verbatim evidence span,
a confidence, and which check it passed. Entity resolution then collapses `stripe:"Acme Corp"`,
`zendesk:"acme.com"` and a Jira reporter email into one canonical node at a deliberately
conservative threshold — a wrong merge is worse than a miss — and every merge is auditable as
*"resolved from N mentions."*

That yields **two layers pointing at each other**: a data graph of signals and resolved entities
joined by grounded edges, and a topic hierarchy that scopes it so the AI never faces 100,000 nodes
— it enters through a topic and traverses edges *inside that scope*. Neither works alone. Topics
are too coarse to trace a commit to a bug to a ticket; edges alone explode at scale.

**And here is the rule that defines the company: we never store causality.** *"The cart-fix commit
caused the promo failure"* is in nobody's data. Storing it would be a hallucination with a database
row for cover. We store only the grounded pieces — both records share the `v2.2.1` entity, the
error spike is temporally near the deploy — and derive the causal story fresh at query time, every
time. Not a limitation we work around. The design.

---

## 5. The investigator: how a question becomes an auditable answer

The read path routes the question, decomposes it, scopes into the two or three most relevant topic
clusters, writes competing hypotheses *before reading evidence*, and recalls candidates by
Personalized PageRank over the graph.

Then the part that matters. **The Node-Jury.** Every candidate record is judged by a deterministic
embedding score *plus* three independent small-model jurors at temperature zero. A juror may vote
supports, contradicts or neutral — and **to take a side it must copy a verbatim quote out of the
record.** No quote, the vote is forced neutral. The reduction is plain code, not a model: keep it
only if the deterministic score clears the floor *and* two of three agree *and* a span exists. Zero
survivors ships the honest ending — *"I have no evidence."* We never fill that silence.

Survivors get bounded, placed on a query-time timeline (cause must precede effect), turned into
competing root causes, argued adversarially by a PM agent against an Engineer agent, and
synthesized into a cited answer that is NLI-gated before it may leave. **A causal claim never
verbatim-entailed by a source cannot reach "high" confidence, mechanically.** The badge is wired to
the entailment pass rate — *"7 of 9 claims entailed by a cited source"* — never to a model's
opinion of itself.

The user watches ~15 named stages stream live, then gets a structured document: verdict, evidence
chain marked per claim, measured impact from real telemetry, competing hypotheses each labelled
leading / plausible / ruled out *with reasons*, a plain "what I'm not sure about" section, and a
coverage strip of which tools contributed. **Every number carries a receipt** — the exact filter
recipe that produced it. Every claim carries a chip that opens the raw payload in one click. A chip
with no resolvable source renders inert rather than looking authoritative.

Investigations take minutes; lookups take seconds. Both replace hours.

**Determinism is a feature we paid for.** Same question, same data, same answer — enforced by
temperature-zero-plus-seed with no bypass path, and by caching hypothesis generation on a
`(query, graph-signature)` key so a re-run on unchanged data produces the identical survivor set.
New data changes the signature and triggers fresh reasoning. "Same until new data" is the contract;
it killed a measured 14↔38 survivor swing.

**That is also our evaluation methodology**, which every technical partner asks about. We don't
eyeball answers. We fingerprint each investigation on what must not silently drift — route,
confidence band, the exact surviving evidence set, every hypothesis assessment — and diff it
against every code change in under three minutes. On top sit gate suites verifying mechanical
properties: thresholds calibrated on real data rather than guessed, batched results identical to
unbatched, transient failures distinguished from real errors. When we changed how claims are fed to
the entailment checker we measured it on 400 real triples against 400 controls, watched
discrimination go 0.934 → 0.966, and then deliberately *left the thresholds alone*, because moving
them would have thrown the gain away.

**On model choice:** the stack is layered by cost — a 308M embedding model for every vector; cheap
encoders for bulk extraction and gating; a 3B model for the jury swarm, because relevance voting at
temperature zero does not need a frontier model; and a frontier model only for routing, hypothesis
generation, debate and synthesis. All swappable behind an interface — we have migrated providers
three times without touching the architecture, which is the real answer to vendor exposure.

---

## 6. The loop: from an answer to a number that moved

An answer nobody acts on is a demo. Vernais is a platform because the case file is the *first*
artifact in a five-phase spine: **Identify → Validate → Decide → Act → Measure.**

One click promotes an investigation into an initiative with zero typing: problem statement written
from the findings, cited evidence grouped into clusters, the competing hypotheses, drafted
solutions built from the root cause, the tracking metric, and a report. Everything carries lineage
— `IN-42-T3` traces to solution `IN-42-S1` to hypothesis `IN-42-H1` to the case file to the raw
records. The reasoning is never lost.

**Act is wired to real engineering systems.** Solutions decompose into typed tasks on three state
machines. Scheduling is deterministic arithmetic, not AI, so identical inputs give identical dates.
The dev panel talks to the team's actual GitHub: create a branch, track real commits, PRs and CI,
merge through a real PR.

Then the part we're proudest of. **Merged is not done.** After merge, a soak window opens and
Vernais reads the team's own ingested Sentry data, scoring every production error against that
specific change — task ID in the error text, one of your commit SHAs, your release version, first
seen inside the window, same service, unhandled, volume. Above threshold *with* a hard anchor it
auto-files a sub-bug with a full receipt and bounces the parent out of verification. A clean soak
closes the task with no human click. The loop cannot be closed by wishful thinking.

**Measure closes it against a number.** The north-star metric is derived during the investigation —
but the model may only pick from a **closed menu of events actually found in the customer's data**,
with grounded counts attached. It cannot name a metric they don't have. The math card shows the
formula, numerator and denominator with their recipes, and why this metric beat the alternatives.
Lock it and the investigation-time value freezes as the baseline — the "before" number can never
drift, because we never re-parse prose to rebuild it. Later readings replay the stored recipe with
plain database queries. No AI touches the measurement.

**The whole company in one sentence: a diagnosis you can audit, carried to a fix you shipped,
closed by a number you can prove moved.**

### What this looks like — one investigation, end to end

A PM types *"why are checkouts dropping since the v2.2.1 release?"* No mode to pick; the system
decides this is an investigation, not a lookup. Fifteen named stages stream past. Minutes later:

**Root cause — a `PromoValidationError` in the promo-code validation path introduced in v2.2.1.**
The evidence chain is a Jira ticket, a GitHub commit, a Sentry signature and a run of Stripe failed
charges, connected because all four resolve to the same `v2.2.1` entity — four tools that have
never heard of each other. Measured impact from their own telemetry: 56 failed checkout events,
concentrated in one version cohort. Three hypotheses — one leading, one plausible, one ruled out
*with the reason*. Confidence high, because the claims were verbatim-entailed, not because a model
said so. Metric derived on the spot: `checkout_failed / (checkout_failed + conversion)`.

One click makes it `IN-42`, pre-populated with the statement, three evidence clusters, the
hypotheses, two drafted solutions, an 85.7% failure-rate baseline and a report. The PM anchors the
hypothesis, picks the fix, clicks *plan this solution* — three typed tasks with a deterministic
schedule. An engineer creates the branch from inside the task, writes the fix, merges. The task
goes to **Verifying**, not Done; the soak window watches production; clean, so it closes itself.
The PM takes a reading: `9/49` — 18.4% against an 85.7% baseline. Improving. Mark shipped.

**One afternoon instead of one sprint of guessing.**

**A typical session** is smaller and happens daily: a scoped question — *"how many Stripe charges
failed this week"*, *"latest five Jira tickets"* — answered in seconds with the filter recipe
attached. The deep investigation is the high-value event; the fast lookup is the daily habit. **A
new user's first ten minutes**: connect one text-rich tool, select streams, sync, run the brain,
ask one why question. ~20 minutes wall clock, mostly waiting on the first build — and it's the only
slow one, because every later sync updates the graph incrementally.

---

## 7. The workspace around it, and why it exists

We also built docs, team chat, video meetings, a ticket board, web research, a data browser and a
graph explorer. From outside this looks like scope creep. It's the opposite.

**The most evidence-dense artifacts a product team produces are its conversations and documents,
and in every other stack those are dead text in a silo.** A PRD is a file in a folder. A meeting
summary is a paste. A Slack thread where someone already diagnosed the problem is unsearchable in
three weeks. Here, any page, message or transcript can be tagged to an initiative — correlated
against its problem statement, classified *solution / statement / noise*, and routed: a solution
becomes a card in Decide, a statement becomes evidence in Validate, noise stays visible but never
feeds an explanation. A meeting ends and the record updates itself.

So the workspace isn't me-too clones competing with Slack on its own terms. It's the mechanism that
turns tacit team knowledge into graph signal — we'd have built the ingestion anyway; building the
surface means it arrives structured and attributed. It's also the commercial wedge: a PM doesn't
adopt an eighth dashboard, but they do consolidate onto the one tool that answers the question the
other seven couldn't and already holds the work.

---

## 8. What makes this hard to copy

Bluntly, what is *not* a moat: the models (commodity, improving under everyone equally), the
connectors (Fivetran commoditized moving rows), or "knowledge graph" as a phrase. Five things are,
and they only work together.

**The hallucination firewall is mechanical, not prompted** — a closed 14-type / 8-predicate
vocabulary the models are conditioned on; zero-model deterministic extraction on 70% of signals; an
NLI gate on every free-text triple at write time; a verbatim-span requirement at read time; six
independent code-level exits no model can override; a final gate on the answer; inert citation
chips when nothing resolves. Bolting "please be accurate" onto a RAG pipeline is not this, and it
cannot be retrofitted without rebuilding extraction and storage.

**The cost structure is architectural** — routing costs zero inference, the entire dedup subsystem
makes zero LLM calls, extraction and verification run on cheap encoders, and the LLM touches only
ambiguous merges, topic naming and the hard reasoning on one question. We cut jury LLM calls 69%
with a banded cascade and a provably loss-free pre-filter. A competitor running an LLM per record
has a cost curve that bends the wrong way at exactly the scale where customers get valuable.

**Determinism is engineered and machine-verified.** Most AI products can't promise the same answer
twice. We can, with a harness that proves it every commit.

**Cross-tool linking is emergent, not rule-written** — one shared embedding space with every
threshold calibrated in a single geometry, plus conservative entity resolution. Shared-entity edges
appear for free; a nineteenth integration extends the graph with no new join code. In our live
graph the `v2.2.1` entity spans thirteen integrations.

**Query-time causality is the philosophical moat.** Storing causes is easier, ships faster and
demos identically — it is also how you build a system that is confidently wrong. We took the harder
path on purpose, and it can't be bolted on later because it dictates the schema.

Underneath all five: **the graph is a customer-specific asset that improves with every sync and
every investigation, and it does not port.** The unglamorous accumulated work — 18 integrations, 75
stream schemas, a 4,884-field curated overlay reconciled against real payloads — is months a new
entrant must redo tool by tool.

### Who we actually compete with

Nobody does the whole thing; four categories touch it.

**Enterprise search over connected tools** (Glean and imitators) — closest in shape. They retrieve
documents. No entity-resolved graph, no claim verification, no reasoning toward a *cause*: ask why
checkouts are dropping and you get things that mention checkout. Useful, different.
**PM feedback intelligence** (Enterpret, Kraftful, Unwrap, Productboard AI) — they theme customer
feedback, one input to the *what*; they never touch telemetry, code, deploys or payments, so they
cannot reach the *why*. **Engineering root-cause and incident AI** (Datadog AI, Resolve.ai,
Traversal, incident.io) — the most serious neighbours, strong at diagnosing over *observability*
data for *SREs*; they don't cross into Stripe, Zendesk and the customer funnel, and their user is
on-call, not planning a roadmap. This is the convergence risk we take most seriously. **BI and
AI-analytics** (Amplitude, Mixpanel, ThoughtSpot, warehouse assistants) — brilliant at *what
happened* inside one schema; none will refuse to answer when the evidence isn't there.

**All four leave the same gap:** cross-tool, cause-oriented, grounded, aimed at the person deciding
what to build. Better the only ones in a small room than the fifth in a large one — and the honest
risk is that the room is small because nobody wants it, which the next six months of selling
settles.

**[FILL — for each we name: roughly what they charge, roughly how big, and one thing they do better
than us. Naming a competitor's genuine strength is the fastest way to sound like someone who has
looked. Plus any customer who evaluated us against one and what they said.]**

### The three questions we get every time

**"Won't a foundation model do this natively?"** The models are the easy part — we swap them freely.
What a foundation model cannot do is hold a deduplicated, entity-resolved, provenance-carrying
graph of *your private data* with a verifiable audit trail, run deterministic gates over it, and
refuse when evidence is absent. Model improvement makes our expensive 5% cheaper and better. We are
a *consumer* of model progress, not a competitor to it.

**"Won't a big incumbent ship this as a feature?"** Each can answer *why* inside their own data —
which is exactly the answer that's already available. The chain runs between tools, and the
incumbent owning one tool has the weakest incentive to build the neutral cross-tool layer.
Atlassian sees Jira, not Stripe. Datadog sees telemetry, not the Zendesk ticket. Whoever solves
this must be neutral over all of them. That's a structural position, not a head start.

**"What stops a well-funded team copying you?"** Nothing stops them starting. The five moats
interlock: the cost structure works because extraction is schema-guided; determinism works because
caching is keyed on graph state; cross-tool linking works because one calibrated geometry; the
firewall works because causality was never stored. Copy four and the fifth breaks. Our estimate: a
strong team rebuilds the demo in a quarter and the trustworthy version in a year — by which point
the argument is about accumulated graph, not features. **[FILL — our own view of how much of the
lead is durable vs. temporary. Say the true number; "six months of it" beats "nobody can catch
us."]**

---

## 9. How we make money, and why the margins work

Platform fee by tier plus per-seat: **Starter $299/mo, Growth $999/mo, Build $3,999/mo, Enterprise
custom**, with a **Max seat at $200/month** (full AI — investigations, all chat lanes, initiatives)
and a **Power seat at $30/month** for people who read output but don't generate it. 15% off annual,
20% multi-year. Four billing dimensions: platform fee, Max seats, signal volume, storage.

The logic gets probed, so state it. **A Max seat is priced against the cost of a wrong sprint, not
a dashboard licence.** One better build decision a quarter and $200/month is not a line item anyone
argues about — the buyer knows what a wasted sprint costs. The Power seat exists because readers of
a case file vastly outnumber its authors, and pricing them like authors caps adoption at the number
of PMs; that split is how eight seats becomes forty inside one customer. Could we charge more?
Probably at Enterprise — the constraint is our maturity, not willingness to pay. Doubling the Max
seat wouldn't break the ROI argument, it would slow the land-and-expand we depend on. We don't
discount to win; a discount on a trust product signals the wrong thing.

**Unit economics are structurally good and improve with scale, which is unusual for AI products.**
The heavy per-record work runs on cheap encoders on commodity hardware, and it is idempotent and
cached — we key every deterministic model output on its exact input, so a rebuild reuses what it
computed. Measured: a full 17-stage rebuild went **417s → 21.5s warm (19.4×)** with all seven graph
metrics byte-identical. Frontier spend is confined to the ~5% that's genuinely hard, and it's *per
question asked*, not per record stored. The cost of holding a customer's graph is near-flat while
its value grows with every sync.

**If acquisition cost doubled next quarter the model still works** — deliberately. Revenue per
account is a platform fee plus a seat count that grows inside the account, so payback is driven by
expansion, not by the initial land. Doubled CAC lengthens payback and slows how fast we spend into
growth; it doesn't invert the economics. It would force us onto the two channels that cost nothing:
founder-led outbound, and the case file circulating inside customers on its own.

**[FILL — the numbers YC will verify: MRR, revenue to date, gross margin, measured cost per
investigation in dollars, CAC and how calculated, LTV, payback, burn, runway, what default-alive
requires. Measure cost-per-investigation before the interview — we know the call counts (~600 small
jury calls + ~10 frontier calls) but not the dollar figure.]**

---

## 10. Who buys, and how big this gets

Buyer: the product organisation. User: the PM. Champion: usually a Head of Product or a founder
still doing product. Sweet spot: past the point one person holds the system — roughly 20 to 500
engineers, ten or more connected tools, a revenue funnel worth diagnosing. Below that the founder
knows the answer already. Far above, the sale needs SSO and procurement, which is why Enterprise is
a deliberate later motion.

**Target** PMs at Series A–C product companies with a transactional funnel, where a checkout,
activation or retention regression has a direct dollar cost. **Actively avoid**, for now, pre-PMF
startups with three tools and no data worth graphing, and heavily regulated enterprises whose
procurement would consume a year we don't have.

Sizing is bottom-up: roughly a million PMs worldwide, and the beachhead is the subset with real
sprawl. At $200/Max seat plus platform fee, a 50-person product org is a six-figure annual account.
**[FILL — our own bottom-up TAM with the arithmetic visible: target companies × average seats ×
price. Don't quote an analyst number; YC discounts those to zero. Plus our honest answer to "how
does this become a billion-dollar company."]**

The expansion path is adjacent and real: the same graph answers *why* for customer success (why is
this account churning), engineering leadership (why is this service degrading), finance (why did
revenue miss), support. Same substrate, different question — each expands the market **without
changing the product**; we need a new entry surface, not a new graph.

The market grows for a reason we didn't create and can't lose: **tool count per team rises every
year, and every added tool makes the cross-tool question harder and our answer more valuable.**
Second tailwind: AI budgets now exist — a $200 PM seat was a fight for approval in 2024 and is a
conversation in 2026.

**Geography is a distribution question, not a product one.** English-language, cloud-delivered,
global-standard integrations, nothing region-specific in the graph. Expansion beyond the US is
where we sell, plus data residency and an on-premise option for Europe — both tractable because
per-workspace database isolation already exists. Not planned now; noting it isn't blocked.

**[FILL — three-, five- and seven-year revenue milestones, and the metrics at which we'd raise a
Series A. State them as commitments with the arithmetic (accounts × ACV), not aspirations.]**

---

## 11. How we get customers

**[FILL — real numbers only, do not theorize: how we got our first customer, how we got the last
ten, which channel actually worked, current pipeline, conversion from conversation to paid, whether
anyone referred us and what made them, and how findable we are today. If the honest answer is "we
haven't sold yet," say exactly that — YC is far more forgiving of pre-revenue than of a fabricated
funnel.]**

The strategy we're executing: founder-led outbound to PMs whose tool sprawl we can verify from
outside, converting to a hands-on pilot where we connect their tools and run the first
investigation live with them in the room. **The demo is the sales motion** — value is legible in
ninety seconds, because you ask a question you already know the answer to and click through the
citations to your own raw records. That moment is the pitch.

Land-and-expand is the mechanic: one PM buys a Max seat; the case files get read by engineers,
support and leadership, who need Power seats; the initiatives pull in the ticket board; the tool
becomes where the *why* lives. Building the workspace raised the ceiling on expansion inside
accounts we've already won.

Longer term, distribution should come from the output rather than from us. A case file is a
shareable, cited artifact that circulates inside a company on its own — the natural thing a PM
forwards to leadership. Making it shareable *outward* is under-built and on the roadmap.

---

## 12. What we've learned from users

**[FILL — the highest-density section in any YC interview; it cannot be written from the codebase.
Needs: what surprised us about actual usage; how often and how deeply people use it (sessions per
week, investigations per user, whether lookup or investigation is the habit); the most requested
thing; what they complain about most; why the reluctant hold back and what we changed; what our
best customer would say if YC called right now; what users would go back to if we shut down
tomorrow; whether anyone churned and their exact words; what our first ten users had in common. One
concrete surprising observation beats a paragraph of generalities.]**

**The one drill to rehearse cold**, because it's the documented place teams get caught: *who are
your users?* → *who are your **paying** customers?* → *and what do the paying ones want that the
free ones don't?* Founders answer the first two and freeze on the third, having never separated
feedback by who pays. **[FILL — all three, with the third separated explicitly. Our prior, to be
checked rather than assumed: free/trial users ask for more integrations and a faster first build;
paying teams ask for governance, seat management, audit and export — what matters once a tool is
load-bearing rather than interesting. If the prior is wrong, the real answer is worth more than the
tidy one.]**

What we *can* say is that the product was shaped by real failures, documented. Two worth telling,
because they show how we work. A user asked who was assigned to a Jira ticket; the agent burned
twelve tool calls and gave up. The instinct was to blame the model — we checked the data first and
found the graph held all 120 fields and the lookup layer returned them correctly. **One line in a
renderer was silently dropping the fields before the model ever saw them.** A rendering bug in an
AI bug's clothing; fixed at source, it worked in one call. Separately, a user said chat was slow.
The plausible story was the provider. We measured the live endpoint instead of the API in isolation
and found the provider was fine — our own pre-stream code owned 3.6 seconds, and a prompt cache we
believed was working returned zero cached tokens on every request. Median went 3.42s → 1.51s.

**The habit in both cases: measure what's actually running before believing the obvious
explanation.** It's the same discipline the product enforces on its users.

---

## 13. Where we are today

Built and running. Not a prototype — a working system a person logs into and uses end to end.

- **Two months.** First commit 29 May 2026; **539 commits**, ~135,000 lines of Python plus a
  substantial Next.js frontend.
- **18 integrations** verified end to end against real payloads, 75 stream schemas, a 4,884-field
  curated overlay. Full connector lifecycle: connect, test with a real authenticated call,
  field-level stream selection, sync, disconnect, purge.
- **The full write path** (17 stages), reproducible — byte-identical across rebuilds on identical
  input.
- **The full read path** — RJR plus the agentic investigator, shipping cited case files with the
  confidence gate and six hallucination exits.
- **The complete five-phase spine**, including the real GitHub dev panel and the Sentry gate.
- **The workspace**: docs, team chat with opt-in E2E-encrypted DMs, video with transcription,
  ticket board with three workflows, AI web scraping, data browser, graph explorer.
- **Production infrastructure**: per-workspace database isolation, Argon2id auth with opaque
  hashed-at-rest sessions, five roles × nine permissions, activity audit trail, admin control
  plane, billing/entitlements design ready to enforce.
- **Scale-verified at 917,623 rows** with exact counts, plus documented scale fixes taking the
  pipeline from silently truncating at 20,000 rows to correct and 19× faster.

**What we built first, and why.** The minimum version isn't the chat box — it's the graph. We built
the write path first because an ungrounded answer is worse than none. Then the investigator. Then
the initiative spine, because an answer nobody acts on is a demo. The workspace came last, and only
where it fed the graph. Stripped to its smallest sellable core: connect your tools, ask why, get a
cited case file. Everything after Identify makes it stickier; the case file is what makes it
*bought*.

**The one number we're moving** is teams who have connected real tools and run a real investigation
on their own data — activation, not signups. It's the earliest number curiosity can't fake.
Feeding it: time-to-first-investigation, connect-to-sync completion, and the fraction of first
investigations returning a high-confidence answer rather than "I have no evidence" — because an
honest empty first run is correct behaviour *and* a terrible first impression, and both facts have
to be managed together. **We'll know we have PMF** not from a survey but from three things: teams
running investigations in a week nobody prompted them, seats added without us asking, and the
moment a customer's first instinct on a bad number is Vernais rather than their dashboards.

**[FILL — what a partner will actually ask: total users, active users, paying customers, MRR,
revenue to date, WoW/MoM growth, retention, and what's changed since we applied. YC may verify
these afterward — write them down exactly, don't round, don't inflate. If the number is small, say
it plainly and immediately follow with the growth rate. Also: where we stand against the three PMF
signals above.]**

The most useful thing we can do before the interview is ship something visible — YC's own advice,
and the thing we're best at.

---

## 14. What could kill us

**Distribution, not technology.** We built a genuinely hard thing and haven't proven we can sell it
repeatably. That's the honest biggest risk and we'd rather say it first than be walked into it.
Mitigation: the product demos in ninety seconds against the customer's own data — the shortest path
from stranger to believer. But a good demo is not a sales motion and we know the difference.

**Time-to-value.** Value arrives only after tools are connected and the graph is built, so our
activation moment sits behind a setup step. We've compressed it to ~20 minutes and made every later
build incremental — but every minute between signup and the first cited answer is somewhere a
customer leaves. **[FILL — measured activation rate and time-to-first-investigation.]**

**Trust is binary and we made it the point.** Staking the company on "never confidently wrong"
means one publicly wrong root cause costs us more than a competitor who never promised. A deliberate
trade — and why the firewall is mechanical, why confidence can only be lowered, and why "I have no
evidence" is a shipping answer.

Below those: model-provider dependency (mitigated — provider-agnostic, migrated three times), a
large incumbent bundling a weaker version free (real, but only inside their own data), and
enterprise security review timelines (real, and why the isolation and audit work is already done).

**The horizon changes the problem.** Six months out it's *activation* — enough teams trying it to
show exactly where they drop out, and that number will be lower than we'd like. Two years out it's
*enterprise trust and scale* — SOC 2, procurement, residency, graphs an order of magnitude larger
than we've tested, at which point today's apparent over-investment in engineering is why we close
those accounts. Worst realistic six-month case: a handful buy, all use it once, nobody returns —
saying the pain is real but episodic, and pushing us toward the lookup lane and workspace as the
daily habit with investigations as the high-value event on top.

**If this fails, it won't be that the technology didn't work. It'll be that we built something
remarkable and didn't put it in front of enough of the right people fast enough.** That's what we
most want help with.

---

## 15. The team

**Two founders: Jay Patil and Arya Mahadik.** The rule we hold each other to is the one we hold the
product to — *every number has a receipt.*

**[FILL — this matters more than anything else here; YC invests in founders. Needs:**
- **How we met, how long we've worked together, what we built together before.**
- **Exact division of labour — who owns what daily, and what each does better than the other.**
- **How we decide and how we handle disagreement, with a real example of a serious one and how it
  resolved. "We never disagree" reads as dishonest or as a warning.**
- **Equity split; whether both are full time — and if not, when, and what's blocking it. This is
  the most common cause of a rejection that had nothing to do with the product.**
- **Our personal connection: the specific moment one of us guessed a cause wrong and paid. This is
  the "why you" answer and it must be a story, not a credential.**
- **Backgrounds, and the most impressive thing each has done — built or shipped, not a title.**
- **What happens if one of us leaves, and whether we've actually discussed it. "We haven't" is a
  real answer and better than a rehearsed one.**
- **The next hire and the gap it fills.**
- **Times we've been resourceful — access we weren't supposed to have, a system made to do what it
  wasn't built for, a person who said yes with no reason to. YC asks because it predicts whether
  you can find customers when the obvious channels fail.**
- **The funniest and most unexpected things that have happened. Have one ready — it's a warm-up,
  and a founder with no story reads as someone not living the work.]**

**How we decide, concretely** — because "we discuss it" isn't an answer. Product and architecture
decisions are written down at the moment they're made, in the same file that documents the system,
with the measurement that drove them. That file is now the longest artifact in the repository, and
it exists because we decided early that a decision without its reasoning attached gets
re-litigated in six weeks by whichever of us wasn't in the room. Same discipline the product
enforces on customers: **every number has a receipt, including ours.**

What the record shows: two people built this in two months, and it isn't thin — a knowledge-graph
pipeline with a formal grounding gate, a twelve-stage reasoning engine with adversarial
verification, a ticketing system wired to GitHub and production error data, per-tenant isolation,
an admin control plane, eighteen production integrations. And the pattern from §12 held every time:
we measured the running system before believing the obvious explanation, and the obvious
explanation was repeatedly wrong — including a database that had been silently truncating every
result at 20,000 rows for months without anyone noticing.

**We're also honest about what we haven't done.** We haven't converted the models to a quantized
runtime, because we probed it and the model family we depend on quantizes badly with an open
upstream bug. We haven't merged two dedup stages, because measured yield didn't justify it and
we'd rather decide from production data. Both are in our notes with the measurements. **We'd rather
ship a documented limitation than an undocumented guess.**

---

## 16. The next twelve months, and why YC

**The next ninety days are customers, not features.** Get in front of enough PMs to know whether the
ninety-second demo converts, convert design partners to paid, and instrument activation so we know
exactly where people fall out. If we could only do one thing for ninety days, that's it — the
product is further ahead of our distribution than is comfortable, and closing that gap is the job.

**The one thing to figure out in six months** is whether this lands as a PM tool or a
product-organisation platform, because the answer changes the price, buyer and sales motion. Strong
hypothesis, not yet enough evidence.

**The roadmap is short on purpose**, because adding features is the comfortable mistake we're
avoiding. Next: compress time-to-first-answer further; broaden connectors toward the 22 we want at
launch (the pipeline is integration-agnostic, so each is catalog work, not new architecture); the
enterprise gate — SSO, procurement-grade security review, residency; and sharpen the case file as a
shareable artifact, our best organic channel and currently under-built. **Nothing on that list is a
research project.** The hard parts are behind us.

**How we build:** continuously, not in sprints — 539 commits in two months, and cycle time from
noticing a problem to shipping the fix is usually the same day. What governs the pace isn't
ceremony, it's the rule that a change isn't done until it's measured — slower per change, much
faster per quarter, because we don't ship regressions and then spend a week finding them. We
deliberately slow down only for anything touching grounding or determinism, where a change must
arrive with a gate that proves it.

**The five-year version:** "why did this number move?" should be a question you ask a system rather
than a person, in any company, over any private data — and the company that owns that is the one
whose answers can be audited. We start with PMs because their pain is sharpest, but the substrate
is general and the second and third buyers need no new product, only a new entry surface. **The
long-run business is the graph, not the chat box.**

**Why YC specifically.** Our gap is exactly what YC is best in the world at, and it isn't money or
engineering. We've built a technically hard product faster than most teams could and haven't built
a repeatable way to sell it. That's a distribution and customer-development problem — the problem
the batch is literally structured around: weekly growth accountability, partners who've watched
hundreds of teams find this exact motion, and peers who *are* the buyer. The network matters
specifically rather than generically here: **YC companies are our ICP** — venture-backed product
teams with serious tool sprawl and no time — which makes the batch a real distribution channel, not
a networking claim.

We also want the forcing function. Two engineers with unlimited interesting technical problems will
keep building, because building is the comfortable thing. We'd like to be in a room every week
where the only question is whether the number went up.

**[FILL — which partners we want and why; what exactly we'd do with the money, in line items;
whether we've applied before and what changed; how we first heard about YC; whether we're talking
to other investors or hold term sheets; what we'd do differently starting Monday if funded; and
what we'd do if YC doesn't fund us (the answer is we keep going, said without drama, and it should
be true). Have ready: the one thing we want them to know that isn't in the application, and the one
thing in it we'd change.]**

---

## 17. The hard questions, answered straight

**"Isn't this a feature of an existing tool?"** No — structurally. Every existing tool sees only its
own data, and the causality runs *between* tools. A feature inside Jira answers why about Jira,
which is the answer nobody needs.

**"How is this different from a RAG chatbot over our data?"** A RAG chatbot retrieves passages and
generates prose. We build a deduplicated, entity-resolved graph with provenance on every edge,
verify every stored fact against its source, judge every candidate record with a quote requirement,
derive causality at query time with counter-evidence, and gate the final answer. Different products
that share an input box.

**"What if your main assumption is wrong?"** Our load-bearing assumption is that PMs pay for a
*correct* answer over a *fast* one. If the market genuinely prefers plausible-in-two-seconds, we've
over-engineered trust, and the pivot is toward the fast lookup lane and the workspace — both built.
We'd rather learn that from customers than a whiteboard.

**"Are you open to changing the idea?"** Yes on the surface, no on the substrate. The graph and the
grounding are the company. Buyer, entry surface and first vertical are all things evidence should
move us on, and some already have.

**"What have you tried that didn't work?"** In our own written record: we shipped a reasoning prompt
with 132 numbered rules and measured that it made the model *worse*, then cut it to a sixth and
measured the improvement. We built a query router that ran a second model before every message and
deleted it entirely when we measured it added four seconds and bought nothing. We tried a
recommended provider optimisation a research pass swore by, measured it, found it made latency
worse, and didn't ship. **We keep receipts on our own mistakes too.**

**"Why haven't you grown faster?"** For two months we were building the hard part, and it couldn't
be shortcut — an ungrounded version would have shipped faster and been worthless. A real choice with
a real cost: our distribution is younger than our product. We'd choose the same again; what we'd
change is starting customer conversations in parallel rather than after. **[FILL — the honest
one-liner on what we were doing instead of selling, and what we've done since.]**

**"What's the worst thing that has happened?"** **[FILL — a real one: a moment the product was wrong
in front of someone, or a customer conversation that went badly, and what changed. If nothing that
bad has happened, say so — but don't substitute a technical setback, partners can tell.]**

**"Someone showed us something like this right before you and I didn't like it. What else do you
have?"** A composure test, not a question. Don't produce a second idea. Ask what specifically they
disliked, then say plainly whether we share it — we probably know which problem it was, and if it's
grounding or determinism we can show the mechanism in thirty seconds.

**"Can we see it?"** Yes, and it's the part we most want to happen. Live, on real connected data,
two minutes: ask a question you already know the answer to and click through the citations to your
own raw records. Offer it before they ask; have it already open.

**The checks that aren't really questions:** we will reincorporate as a Delaware C-Corp; both
founders will relocate to San Francisco for the batch; regulatory exposure is ordinary data
handling — we process customers' business data, isolate it per workspace at the database level,
encrypt at rest, never train on it, and the enterprise security work (auth, RBAC, audit log, tenant
isolation) is built rather than promised. We're **not a marketplace**, so there's no two-sided
cold start — a single customer gets full value from their own data on day one.

---

## 18. Fact sheet

Have these exact. Don't round.

| | |
|---|---|
| Company / product | Atmosphor / Vernais |
| What it is | AI product-intelligence platform — root-cause investigation over connected SaaS tools |
| First commit | 29 May 2026 |
| Founders | Jay Patil, Arya Mahadik |
| Full-time / equity split / incorporation | **[FILL]** (will reincorporate as Delaware C-Corp) |
| Funding raised / burn / runway | **[FILL]** |
| Users: total / active / paying | **[FILL]** |
| MRR / revenue to date | **[FILL]** |
| Growth rate (WoW or MoM) | **[FILL]** |
| Retention / churn | **[FILL]** |
| CAC / LTV / payback | **[FILL]** |
| Pricing | $299 / $999 / $3,999 per month by tier + $200 Max seat + $30 Power seat; 15% annual, 20% multi-year |
| Integrations live | 18 verified end to end (75 stream schemas, 4,884-field curated overlay) |
| Codebase | 539 commits, ~135k lines Python + Next.js frontend, two months |
| Scale verified | 917,623 rows, exact counts |
| Rebuild performance | 417s cold → 21.5s warm (19.4×), all graph metrics byte-identical |
| Dedup yield | 38.6% of raw records removed before any expensive model runs |
| Grounding | NLI gate on every free-text triple; grounded 0.93–0.99 vs fabricated ~0 |
| Determinism | temp=0 + fixed seed, no bypass; hypothesis cache keyed on (query, graph signature) |
| KG vocabulary | 14 entity types, 8 predicates — closed set, the structural hallucination cap |
| Investigation time | Minutes end to end; lookups in seconds |
| Efficiency | 69% fewer jury LLM calls; zero LLM calls in the entire dedup subsystem |

---

## 19. The three sentences to open with

1. **Vernais answers the question a PM actually has — "why is this happening?" — across all their
   tools at once, with a citation on every claim and a mechanism that makes a confidently wrong
   answer structurally impossible.**
2. **It doesn't stop at the answer: the diagnosis becomes tickets, the tickets become a real merge,
   and it closes against a metric whose baseline was locked during the investigation.**
3. **Two of us built all of it in two months; what we haven't built is the machine that puts it in
   front of enough people — which is exactly what we're here for.**
