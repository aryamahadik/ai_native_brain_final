# Atmos — Full Website Content

> **What this is.** The COMPLETE marketing copy for the Atmos website — every page, every
> section, all the real text — in one document. Built for a designer or Claude to lay out
> the site. Nothing is summarized; visuals are labeled placeholders you supply.
>
> **Positioning:** Atmos is the company brain for product teams — connect your tools, ask
> *why* in plain language, get a cited answer, and carry it through a five-phase workflow
> that ships and measures the fix. It replaces the tool sprawl a PM lives in: dashboards,
> Notion, Slack, Jira, Google Meet, and the spreadsheet that tries to hold it together.
>
> **Legend:** `##`/`###` = section headings · *italic* = subhead/lede · **[ Button ]** =
> CTA · `code` = eyebrow/ID/pill · fenced block = a mono "receipt" · flow bullets read
> **Source → Becomes → Lands in** with a Built/Partial badge · 🖼 Visual = an image slot.
> _(Built)_ / _(Roadmap)_ mark what's shipped vs. coming.

---

## Site map (the pages in this document)

**Core**
- Home — `/`
- How it works — `/how-it-works` (end-to-end, one worked example, the tool replaced at each step)
- The Workflow — `/workflow` (Identify · Validate · Decide · Act · Measure)

**What we provide (each replaces a tool)**
- AI Brain — `/ai-brain` (replaces BI dashboards & manual root-cause)
- Internal tool integrations — `/integrations` (replaces Zapier / Fivetran)
- External scraping — `/external-scraping` (replaces manual research)
- Virtual Meet — `/virtual-meet` (replaces Google Meet / Zoom)
- Pages — `/pages` (replaces Notion / Confluence)
- Live Chat — `/live-chat` (replaces Slack / Teams)
- Tickets — `/tickets` (replaces Jira / Linear)

**Company & trust**
- Beliefs — `/beliefs` · Founding team — `/team` · Security & Compliance — `/security`
- Pricing — `/pricing` · Documentation — `/docs` · Book a demo — `/book-a-demo` · Contact — `/contact`

## Global chrome (every page)

**Top nav:** ● Atmos (home) · Product ▾ (AI Brain, Integrations, Pages, Live Chat, Virtual Meet, Tickets, External Scraping) · How it works · Workflow · Pricing · Docs · **[ Sign in ]** · **[ Book a demo ]**

**Footer:** Product (AI Brain, Integrations, Pages, Live Chat, Virtual Meet, Tickets, External Scraping) · Solutions (How it works, The Workflow, Pricing) · Company (Beliefs, Founding team, Contact) · Resources (Documentation, Book a demo, Security & Compliance) · bottom: © 2026 Atmos · *Grounded in your data · Nothing invented*

**Design tokens:** warm-paper ground #f4f6f8 · ONE orange accent #ff6300 · near-black ink #1b1815 · Inter (voice) + IBM Plex Mono (numbers/IDs) · light + dark.



---

# ATMOS

**Route:** /  ·  **Replaces:** the dashboard-pivoting, the guesswork, the tool sprawl

> **Hero — The company brain for Product Managers:** Ask why. Get a cited answer.

*Your 18 tools become one graph. An AI investigator reasons over it, cites its evidence, and turns the finding into a plan your team ships and measures.*

**[ Start free ]**  **[ See a live investigation ]**

---

## You have every tool. You still can't answer "why."

Stripe says charges dropped.
Amplitude says conversion fell.
Sentry is loud. Slack is louder.

So you open eight tabs, eyeball six dashboards, and guess.

The data isn't missing. It's scattered — across 18 tools that don't talk to each other, each holding one shard of the story. No dashboard connects a GitHub commit to a promo-code failure to a spike in failed charges. You do that in your head, from memory, under pressure.

Atmos does it in the graph.

> 🖼 Visual: Split screen — left, a wall of eight disconnected dashboard tabs going grey; right, one clean graph lighting up a single connected path from commit → error → failed charge.

---

## One brain. Every tool. One question at a time.

Connect your stack once. Atmos resolves it into a single, queryable **Company Brain** — a knowledge graph where the same customer, the same version, the same service appears exactly once, no matter how many tools mention it.

Then you ask, in plain language, "why?"

Atmos investigates. It cites its evidence. It turns the finding into a living **Initiative** your team runs through five phases and measures after you ship.

Every number carries a receipt. Nothing is invented.

- **Connect** — Stripe, GitHub, Jira, Zendesk, Amplitude, Slack, and a dozen more.
- **Ask** — one chat box, plain English, no query language.
- **Act** — the answer becomes a plan, the plan becomes shipped work, the work becomes a tracked outcome.

---

## The Company Brain

*Every tool you use, resolved into one graph you can query.*

Eighteen SaaS sources flow in through Airbyte-grade connectors. Atmos cleans them, deduplicates them, and links them into three kinds of nodes:

- **Signal** — one clean, deduped record. A Jira issue. A Stripe charge. A Slack message. The atomic unit of evidence.
- **Entity** — a resolved real-world thing. `Acme Corp`. `checkout-service`. `v2.2.1`. Mentioned in five tools, it appears once — and becomes the glue that connects them.
- **Topic** — an ML-discovered cluster, organized umbrella → subtopic. Nobody typed the categories. The math found them.

Explore it in the **Graph Explorer** — dark or light, colored by entity type and integration, click any node to inspect its neighbors, facts, and full source payload.

> 🖼 Visual: The Graph Explorer in dark mode — a force-directed graph, one node clicked, its neighbors highlighted, a detail panel open showing the resolved entity `v2.2.1` and its inbound signals.

**Learn more →** [The Company Brain](/ai-brain)

---

## The Investigator

*Ask "why," and get a cited answer — not a dashboard.*

Behind the chat box is an 11-stage reasoning engine. Ask a "why" question and watch it work, live:

It decomposes your question into sub-questions. Scopes to the right topics. Recalls the connected evidence with Personalized PageRank. Weighs competing explanations through a deterministic node-jury. Debates them PM-versus-Engineer. Then writes a cited root-cause **Case file** — with measured impact and a North-Star **Tracking metric**, derived the moment it finds the cause.

You see the reasoning stream, stage by stage. You see the citations. You can check the receipt on every number.

```
Root cause · confidence: high
  PromoValidationError in checkout-service, introduced in v2.2.1
Measured impact
  count(PromoValidationError) = 56          [sentry · window: since deploy]
  checkout_failed / (checkout_failed + conversion) = 42 / 49 = 85.7%   [posthog]
Cited from
  Signal #a7f3 · Signal #b210 · Entity v2.2.1 · Topic "Checkout · PromoValidationError"
```

And when the evidence isn't there, Atmos says so. Zero grounded evidence returns an honest "I have no evidence" — never a confident guess.

**Learn more →** [The Investigator](/ai-brain)

---

## From finding to shipped: the five-phase spine

*Identify → Validate → Decide → Act → Measure.*

A finding isn't the end. It's the start of an **Initiative** — a structured plan with a Jira-style ID (`IN-42`) that moves through five phases. Every hypothesis, solution, and task carries a human-readable ID you can point to.

- **Identify** — What's happening? Atmos pulls the signals the investigation surfaced, clusters them into on-topic vs. noise, and writes a plain-language problem statement. → **Hypothesis `IN-42-H1`**
- **Validate** — Is the diagnosis sound? Confidence-scored hypothesis cards, a correlation ledger, and the candidate tracking metric with full formula and receipts.
- **Decide** — What's the fix? AI-drafted solutions plus solutions born from your own signals — deduplicated, evidence-attached, one promoted to current. → **Solution `IN-42-S1`**
- **Act** — Who builds it, and when? The chosen solution auto-decomposes into a task board and Gantt plan. Atmos **suggests the best person** for each task, and technical tasks auto-advance from Git signals. → **Task `IN-42-T1`**
- **Measure** — Did it work? Lock the North-Star metric as a **Baseline** and watch it grow. Atmos replays the exact recipe over fresh windows — no re-parsing, no drift.

> Note: Today, the teammate score is role-fit plus real current workload and availability. Past-work-history weighting sharpens as your workspace accrues history — a fresh workspace has no history yet.

> 🖼 Visual: A horizontal five-phase rail — Identify · Validate · Decide · Act · Measure — with the current phase in orange and small IDs (`IN-42-H1`, `IN-42-S1`, `IN-42-T1`) tagged along the way.

**Learn more →** [Initiatives](/workflow)

---

## The surfaces that replace your tools

The work doesn't happen in a silo anymore. Atmos brings the connected workspace inside the brain — and everything routes back to the initiative.

- **Pages** — Notion-grade docs. 20+ block types, inline databases, subpages, comments, and live initiative-dashboard blocks. _Replaces Notion._
- **Live Chat** — Your workspace as a server. Channels, DMs, threads, reactions, mentions, opt-in E2EE for direct messages. _Replaces Slack._
- **Virtual Meet** — One-click video rooms with in-browser transcription. The meeting ends; the transcript becomes evidence. _Replaces Google Meet._
- **Tickets** — A Kanban board and Gantt plan with three flow state machines and an AI task decomposer. _Replaces Jira._

Tag any page, message, or transcript to an initiative. Atmos correlates it, classifies it, and routes it to the right phase — automatically.

> 🖼 Visual: Four connected surfaces (Pages, Live Chat, Virtual Meet, Tickets) with a thin orange line from each converging on a single Initiative card.

**Explore the workspace →** [Pages](/pages) · [Live Chat](/live-chat) · [Virtual Meet](/virtual-meet) · [Tickets](/tickets)

---

## Evidence travels. Automatically.

Nothing you write is stranded. A doc, a message, a meeting — each one becomes graded, classified evidence on the initiative it belongs to.

- **Source:** A Page  →  **Becomes:** A scored, classified initiative signal  →  **Lands in:** Validate (Correlations) — a solution surfaces in Decide  _(Built)_
- **Source:** A Live Chat message  →  **Becomes:** A correlated signal with author captured  →  **Lands in:** Validate — a hypothesis match bumps its evidence  _(Built)_
- **Source:** A recorded meeting  →  **Becomes:** A speaker-labeled transcript, correlated and classified  →  **Lands in:** Validate + a restricted transcript page in Pages  _(Built)_
- **Source:** A fix proposed in a chat or doc  →  **Becomes:** A signal-born Solution linked to its source  →  **Lands in:** Decide (a new card for your review)  _(Built)_
- **Source:** A completed investigation  →  **Becomes:** A full initiative — root cause, hypotheses, signals, metric  →  **Lands in:** Identify  _(Built)_

> Note: Meeting → initiative routing is fully built. Auto-inviting the initiative's owner to the meeting is on the roadmap — today Atmos surfaces the reporter, owner, and attendees for a one-click manual add.

---

## Every number has a receipt

This is the difference between an AI that guesses and one you can trust.

Atmos stores only grounded facts — each with its source span, its signal ID, its confidence, and which check it passed. Causality is never baked in. "X caused Y" is computed fresh at query time, from the timeline, and NLI-checked before you see it.

Ask for a count, and you get its exact filter recipe:

```
successful checkout events · mixpanel      63
  = Purchase (33) + Add to Cart (30)
  filter: integration = "mixpanel" AND event_name IN ("Purchase","Add to Cart")
  window: 2026-05-01 → 2026-05-31
  63 rows matched · 0 truncated
```

- **Facts stored once, causality derived.** The graph holds what's grounded; the "why" is computed on demand.
- **A closed-menu grounding lock.** A derived metric can only pick from real events the field index found. The model cannot invent one.
- **Same question, same answer.** A seed-locked jury, cached hypotheses keyed to your data, reproducible scores.
- **It says "I don't know."** No evidence returns an honest answer, not a fabricated one.

**Learn more →** [Trust & Provenance](/security)

---

## Enterprise-grade from the first login

- **Complete workspace isolation.** Each workspace is its own pair of databases. Membership is re-checked on every call.
- **Encrypted where it matters.** Argon2id passwords, opaque hashed sessions in HttpOnly cookies, AES-256-GCM on credentials and chat.
- **Google Sign-In, hardened.** OAuth2 with PKCE and OIDC.
- **Roles and audit.** A 5-role permission model, a full per-workspace activity trail, and a separate immutable admin audit log.

**Learn more →** [Security & Isolation](/security)

---

## The living report

The initiative is a document that grows — from problem statement, to locked metric, to shipped result.

- **Dashboard** — One-glance overview: KPI strip, throughput, recent activity, decision-ready initiatives, sync health.
- **Launches** — Every tracked metric in one outcomes view: improving, regressing, awaiting — broken down by owner, impact, and product.
- **Reports** — Consulting-grade views synthesized from an initiative or framed as a new question.

> Note: The Reports view is built. Automatic synthesis is next.

**Learn more →** [Launches](/workflow) · [Dashboard](/workflow)

---

## Get started

You have every tool. Now get every answer.

Ask your first "why," watch the investigation stream, and turn the finding into a plan your team ships.

**[ Start free ]**  **[ Book a walkthrough ]**

> Note: Pricing figures shown across the site are illustrative. The full Help & Docs library is being written.

*Ask why. Get a cited answer.*


---

Now I have the complete grounding. Writing the page.

# How it works

**Route:** /how-it-works  ·  **Replaces:** a stack of disconnected tools — one at each step

> **Hero — One story, start to finish:** Watch a PM go from "why did this drop?" to a shipped, measured fix.

*Checkout conversion fell after a release. Here's how Atmos investigates it, opens an initiative, builds the fix, and proves the outcome — in one connected surface.*

**[ Follow the story ]**  **[ Start free ]**

---

## The one example we'll follow the whole way down

A PM at a commerce company notices checkout conversion dropped after last week's release.

In a normal stack, that's a week of work across eight tools. A dashboard to spot it. Exports to dig. A meeting to argue causes. A spreadsheet to track it. Jira to build it. A BI deck to prove it.

In Atmos, it's one thread. Follow it.

> 🖼 Visual: A single vertical spine down the page — eight numbered stops, each with the tool it retires struck through beside it. The checkout story flows top to bottom as one glowing line.

---

## 01 — Connect your stack

**Replaces:** Zapier · Fivetran · manual CSV exports

You connect the six tools this story lives in: **Stripe**, **GitHub**, **Jira**, **Amplitude**, **Sentry**, **Zendesk**.

Each connector shows its real field tree. You pick what to sync with tri-state checkboxes — fill-rate bars and ID / cursor badges tell you what's worth keeping. No pipeline code. No YAML. No brittle Zap that breaks at 2am.

- Connect once. A connection shows as connected in every workspace.
- Test the credential live before you sync.
- Choose fields, not tables. Sync only what matters.

> 🖼 Visual: The recursive field tree for Stripe → charges, some fields checked, fill-rate bars filling.

**Note:** Connectors are Airbyte-grade. You supply the credential; Atmos handles extraction, dedup, and load.

---

## 02 — The brain builds itself

**Replaces:** manual data wrangling · the analyst who cleans your exports

The moment data lands, Atmos turns it into a graph you can query.

Raw records become **Signals** — one clean, deduped record each, the atomic unit of evidence. Duplicates across tools resolve into single **Entities**: `v2.2.1` from Sentry and `v2.2.1` from GitHub become one node. The promo code, `checkout-service`, the customer — each appears once, no matter how many tools mention it. Then **Topics** self-organize by meaning, from umbrella down to subtopic. Nobody types the labels.

- **Source:** a Stripe charge  →  **Becomes:** a Signal (deduped, embedded)  →  **Lands in:** the Company Brain  _(Built)_
- **Source:** `v2.2.1` in Sentry + `v2.2.1` in GitHub  →  **Becomes:** one Entity  →  **Lands in:** cross-tool graph glue  _(Built)_

```
Signal   sig_88a1  stripe · charges · deduped · route=S
Entity   v2.2.1    resolved from: github, sentry, jira   (appears once)
Topic    Checkout & cart issues  →  Promo-code failure at checkout
```

You can watch any signal's real journey — raw payload → dedup → embed → route → extract → verify → resolve → topic — in the data-flow walkthrough. Every hop is inspectable.

> 🖼 Visual: The force-directed Graph Explorer, `v2.2.1` selected, its neighbors highlighted across Stripe, GitHub, Jira.

---

## 03 — Ask "why did checkout conversion drop?"

**Replaces:** pivoting through dashboards · a data analyst on Slack

You type the question in plain language. The **Investigator** goes to work.

It decomposes the question, scopes to the right Topics, recalls the connected subgraph, and weighs competing hypotheses through a deterministic jury and a PM-vs-Engineer debate. You watch its reasoning stream live, stage by stage — no black box.

It returns a **Case file**, cited:

- **Root cause:** a promo-validation error shipped in `v2.2.1`.
- **Measured impact:** the failure count, with the exact filter recipe behind it.
- **Derived metric:** checkout success rate — computed the moment the cause is found, at `65.1%`.

```
CASE FILE · why did checkout conversion drop?
root cause   PromoValidationError shipped in v2.2.1        confidence: high
evidence     Sentry issue · GitHub commit · Stripe failed charges  [cited]
metric       checkout success rate = 65.1%   (num/den grounded, recipe attached)
```

Every claim links to its source span. Ask the same question tomorrow, get the same answer — the jury is seed-locked and the hypotheses are cached to the data.

> 🖼 Visual: The live stage timeline (R0→R11) streaming, then the cited case file resolving with the orange `65.1%` metric.

---

## 04 — The finding becomes an initiative

**Replaces:** the PM's tracking spreadsheet

One click: **Generate initiative.**

The case file becomes **IN-142**, a structured initiative with a Jira-style ID, opened at **Identify**. Its problem statement, signal clusters, and starting solutions are all seeded from the real investigation output — root cause, hypotheses, events, signals, integrations. Nothing retyped. Nothing invented.

- Signal clusters split into on-topic vs noise (HDBSCAN), broken down by integration and outcome.
- A plain-language problem statement, written from grounded evidence.
- Re-run "Generate initiative" and it refreshes signals — no duplicate.

> 🖼 Visual: The Identify view — problem statement up top, signal clusters as chips, source-mix bar by integration.

---

## 05 — Validate the diagnosis

**Replaces:** the status meeting

Is the diagnosis sound? Atmos builds the case so you can pin it.

Confidence-scored **Hypothesis** cards come straight from the investigation's evidence ledger — **IN-142-H1** leads. Every attached signal is correlated against the problem statement by cosine similarity, sorted related vs unrelated in a correlation ledger. You mark evidence relevant or not; the leading hypothesis is yours to pin.

This is also where the tracking metric shows its full math — formula, numerator, denominator, receipt — for you to approve before it locks.

- **Source:** a **Page** (Notion-grade doc) tagged to IN-142  →  **Becomes:** a scored, classified initiative file  →  **Lands in:** Validate correlations  _(Built)_

> 🖼 Visual: Two hypothesis cards, IN-142-H1 pinned with a confidence bar, correlation ledger listing related signals.

---

## 06 — Decide the fix

**Replaces:** scattered proposal docs

Atmos drafts solutions from the root cause and carves more from the signal clusters. You curate.

**Solution IN-142-S1** — the ship-the-fix-for-v2.2.1 candidate — sits alongside signal-born alternatives. When a teammate proposes a fix in a chat message or a meeting, its text is classified and, if it's a solution, added to this ledger as its own card, linked back to the source. You attach supporting or contradicting evidence, then pick the current solution.

- **Source:** a **Live Chat** mention (Slack-style) proposing a fix  →  **Becomes:** a signal-born Solution card, linked to its author  →  **Lands in:** Decide  _(Built)_

> 🖼 Visual: Solution cards, IN-142-S1 marked current, a signal-born card with a "from chat" origin tag.

---

## 07 — Act

**Replaces:** Jira

The chosen solution auto-decomposes into a task board — **IN-142-T1** and its siblings, each typed tech / design / non-tech with its own state machine.

For each task, Atmos suggests the best person, with a score. It schedules the board on a Gantt engine that respects real workload, dependencies, and committed dates. Technical tasks even auto-transition from git signals as branches merge and builds pass.

```
IN-142-T1  Fix promo validation in checkout-service   suggested: Priya  score 0.87
IN-142-T2  Add regression test for promo path         suggested: Dan    score 0.74
```

**Note:** The teammate score today combines role-fit with real current workload and availability. Past-work-history weighting is in — it sharpens as the workspace accrues history. A fresh workspace has no history yet, so early scores lean on role-fit and capacity.

> 🖼 Visual: The Kanban board and Gantt plan side by side, a task card showing the suggested assignee and score.

---

## 08 — Measure & launch

**Replaces:** a BI dashboard · a QBR deck

The work ships. Now you prove it.

You lock the derived metric — checkout success rate — as an immutable **Baseline** at its investigation-time value. Atmos replays the exact recipe over fresh windows to append growth **Snapshots**. You take readings and set status: tracking, shipped, rolled back, paused. The metric then rolls up into **Launches** as a proven outcome, sortable by owner, impact, and product.

- **Source:** a recorded **Virtual Meeting** (Google-Meet-style) linked to IN-142  →  **Becomes:** a speaker-labeled transcript signal + a transcript Page  →  **Lands in:** Validate  _(Built · auto-invite of the owner is on the roadmap)_

```
MEASURE · IN-142
baseline   checkout success rate  65.1%   (locked, frozen definition)
latest     72.4%   ↑   status: shipped
launch     Checkout promo fix  →  improving outcome
```

**Note:** The Reports view — a consulting-grade write-up synthesized from the initiative — is built as a UI. Automatic synthesis is the next step.

> 🖼 Visual: The Measure sparkline climbing from the baseline, then the same metric appearing in the Launches outcomes grid.

---

## The through-line

One investigation opened it. One metric closed it.

The question became a case file. The case file became an initiative. Docs, chats, and meetings fed it evidence. The solution decomposed into tasks. The tasks closed, and the metric locked. The metric flowed to Launches as a proven outcome.

Every hop is logged in Activity. Every number carries a receipt. Nothing along the way was invented.

> 🖼 Visual: The full spine, top to bottom, now complete — the single glowing line connecting all eight stops, with IN-142's ID threading through each.

**Note:** The full Help & docs library that expands each step is being written. What's above is the flow the product runs today.

---

## Get started

**See the whole loop on your own data.**

Connect your first tool, ask one "why," and watch the finding turn into a plan you can measure.

**[ Start free ]**  **[ Book a walkthrough ]**

*Illustrative pricing shown on the plans page. Every number in the product carries its receipt.*


---

# The Workflow

**Route:** /workflow  ·  **Replaces:** the PM spreadsheet, status decks, and a management consultant

> **Hero — Five phases. One spine.** Identify. Validate. Decide. Act. Measure.

*A finding walks in as a question and walks out as a shipped, measured outcome. No re-keying. No lost thread.*

**[ See the phases ]**  **[ Start an initiative ]**

The tracker lives in a spreadsheet. The story lives in a slide deck. The judgment lives in a consultant's memo. Three tools, three copies, none of them connected — and the moment anything changes, all three go stale.

Atmos runs the whole arc on one spine. A cause becomes a plan. A plan becomes work. Work becomes a locked metric you watch move. Every hop is grounded, every ID is human-readable, and nothing is re-typed between phases.

> 🖼 Visual: A horizontal five-node track — Identify → Validate → Decide → Act → Measure — with the current node in orange and a thin thread carrying the same Initiative `IN-42` label through all five.

---

## The spine

Every initiative moves through five phases in order. Each phase asks one question, gives the PM a clear job, does the machine work underneath, and hands one concrete thing to the next.

| Phase | The question | Carries forward |
|---|---|---|
| **Identify** | What's actually happening? | Problem statement + signal clusters |
| **Validate** | Is the diagnosis sound? | Validated hypotheses + candidate metric |
| **Decide** | What's the fix? | The chosen solution |
| **Act** | Who builds it, and when? | Completed work |
| **Measure** | Did it work? | A locked, tracked metric |

An initiative gets a Jira-style ID the moment it's born — `IN-42`. Its hypotheses are `IN-42-H1`, its solutions `IN-42-S1`, its tasks `IN-42-T1`. One thread you can name, cite, and follow end to end.

> 🖼 Visual: The five phase tabs as they appear in the product, with done/current/pending indicators and a small `IN-42` chip pinned to the header.

---

## Identify — What's actually happening?

An investigation just told you *why*. Identify turns that finding into the anchor everything else validates against.

### What the PM does

- Reads the AI-written problem statement in plain language.
- Reviews the captured signals the investigation surfaced.
- Drills into clusters to separate the real pattern from the noise.

### What Atmos does

- Pulls the **bounded signal set** the investigation actually traversed — not your whole firehose.
- Clusters those signals with HDBSCAN into **on-topic** vs **noise**, so a spurious mention doesn't distort the picture.
- Breaks the evidence down by **source mix** — integration plus outcome — so you see where the problem lives.
- Writes a **problem statement** you can read in one breath.

### The specifics

**Signal clusters — related vs noise**
Each cluster is a group of `Signal` records the graph tied together. Related clusters describe the problem. The noise cluster is set aside, visible but not counted — the same honesty that governs the graph.

**Source mix by integration + outcome**
A breakdown that answers "where is this coming from, and how is it landing." Failed Stripe charges, PostHog checkout drop-offs, Sentry errors — each with a grounded count, each carrying its filter recipe.

> 🖼 Visual: An Identify view — problem statement card on top, a related-vs-noise cluster panel, and a source-mix bar broken down by integration and outcome.

**Carries forward:** the problem statement and signal clusters. This is the anchor. Everything after it validates against this.

---

## Validate — Is the diagnosis sound?

Identify says what's happening. Validate proves whether the explanation holds — and starts building the number you'll measure.

### What the PM does

- Reviews confidence-scored hypothesis cards and pins the leading one.
- Marks each attached piece of evidence relevant or not.
- Reviews the math behind the candidate North-Star metric before it's locked.

### What Atmos does

- Builds **hypothesis cards** straight from the investigation's evidence ledger, each with a confidence score and an ID.
- **Correlates** every signal that arrives — page, chat message, meeting transcript, file — against the problem statement by cosine similarity.
- Surfaces a **candidate tracking metric** with its full formula and receipts, ready for you to read the math.

### The specifics

**Confidence-scored hypothesis cards (`IN-42-H1`)**
Each hypothesis comes from the investigation's own reasoning, carries a stable confidence, and never silently flips run-to-run. Confidence is honest by design — a causal claim is capped at "medium" unless the source text verbatim entails it.

**The correlation ledger (cosine)**
Every new signal gets a cosine score against the problem statement, so you see *related* vs *unrelated* at a glance. A related page can bump or spawn a hypothesis. You keep the veto: **mark-as-evidence** overrides the machine either way.

**The candidate metric's math card**
Before anything is locked, you see exactly how the North-Star would be computed — the formula, the numerator, the denominator, the events it counts. A closed grounding lock means the metric can only be built from real events the field index actually discovered. The model cannot invent a number.

> 🖼 Visual: A stack of hypothesis cards (each with an `IN-42-H1` chip and a confidence bar), a correlation ledger listing signals with cosine scores and related/unrelated tags, and the candidate-metric math card.

**Carries forward:** validated hypotheses and the candidate metric.

---

## Decide — What's the fix?

Validate confirmed the cause. Decide picks the response — from Atmos's drafts and from your team's own ideas.

### What the PM does

- Reviews AI-drafted solutions against the root cause.
- Promotes cluster-born solutions worth pursuing.
- Attaches evidence as supporting or contradicting.
- Picks the current solution — the one Act will build.

### What Atmos does

- Generates **default solutions** directly from the root cause.
- Carves **signal-born solutions** out of the clusters and out of anything your team proposed in a doc, chat, or meeting.
- **Deduplicates** incoming signals so the same idea doesn't clutter the board twice.
- Maps each signal to solutions as **supporting** or **contradicting** evidence.

### The specifics

**Default and signal-born solutions (`IN-42-S1`)**
A default solution reasons from the diagnosed cause. A signal-born solution is a real proposal your team made — a fix suggested in a meeting or a Slack thread — carved out, given an ID, and linked back to the source signal. Both sit on the same board for you to judge.

**Evidence attached as supports / contradicts**
When a new signal proposes or challenges a fix, Atmos attaches it to the relevant solution with its stance. You can see, at a glance, what's backing each option and what's pushing against it.

**Pick the current solution**
One solution becomes *current*. That's the blueprint Act decomposes. You can change it; changing it re-plans downstream.

> 🖼 Visual: Solution cards side by side (`IN-42-S1` default, `IN-42-S2` signal-born with a "from a meeting" tag), each showing attached supports/contradicts evidence, one marked as the current solution in orange.

**Carries forward:** the chosen solution — the blueprint Act decomposes.

---

## Act — Who builds it, and when?

Decide chose the fix. Act turns it into scheduled, assigned, trackable work — and finds the right person for each piece.

### What the PM does

- Reviews the auto-decomposed tasks.
- Assigns owners, sets priorities and estimates.
- Moves work across the board and clears blockers.

### What Atmos does

- **Decomposes** the chosen solution into tasks, each typed **tech**, **design**, or **non-tech**, each with its own state machine.
- **Schedules** the work with a Gantt engine that respects capacity, dependencies, and committed dates.
- **Auto-advances** technical tasks from real git signals — a merged branch moves the task without a manual drag.

### The specifics

**Auto-decomposed tasks (`IN-42-T1`)**
The current solution breaks into concrete tasks, each with an ID and a type. A tech task follows an engineering ladder; a design task follows a design ladder; a non-tech task follows its own. The right workflow for the right work.

**A Gantt engine that schedules for you**
The plan isn't a static bar chart. The scheduling engine reads each task's estimate, its dependencies, and the assignee's real capacity, then lays out an earliest-viable timeline. Move one task and the dependent ones re-flow.

**The best person — ranked, with a plain "why"**
For each task, Atmos ranks your teammates and tells you *why* — in words, not a black box.

- **Role-fit for the task type** — an engineer for a tech task, a designer for a design task.
- **Real current workload** — how much they're already carrying right now.
- **Time off and availability** — pulled from the real calendar, so the **earliest start is grounded, never guessed.**

The ranking gets sharper as the workspace accrues work history.

> Note: On day one, a fresh workspace has no history yet — so the honest primary signal today is role-fit plus live availability. Past-work-history weighting layers in and strengthens the ranking as your team's completed work accumulates.

**Auto-advance from git**
Technical tasks watch the real GitHub signals wired through the Act board — branch created, commits landing, PR merged. A merged task can move itself forward, so the board reflects reality without babysitting.

> 🖼 Visual: An Act view — Kanban board on one side, Gantt plan on the other, and a task drawer open showing a ranked teammate list with a score and a one-line "why" for the top pick (role-fit + current load + earliest-start date).

**Carries forward:** completed work unlocks Measure.

---

## Measure — Did it work?

The work shipped. Measure holds you to the number you set out to move — and proves the outcome.

### What the PM does

- Locks the North-Star metric as an immutable baseline.
- Takes readings to append growth snapshots.
- Sets status: tracking, shipped, rolled back, or paused.

### What Atmos does

- **Freezes** the metric definition and its investigation-time value as an immutable **baseline** — no recompute, no re-parse, no drift.
- **Replays the exact recipe** over a fresh window each time you take a reading, appending a grounded snapshot.
- Rolls the locked metric up into **Launches** as a tracked outcome.

### The specifics

**The metric math card**
The formula, the numerator, the denominator — each with the receipt for how it was counted. The same math you reviewed as a candidate in Validate, now frozen.

**Lock as baseline (immutable)**
Locking captures the metric's definition and its value at investigation time. That baseline never recomputes. It's the fixed line you measure growth against.

**Take a reading — snapshots that replay the recipe**
Each snapshot re-runs the *exact* stored recipe over a fresh window. No re-derivation, no NLP re-parse — the same query, a new point on the line. That's how a snapshot is trustworthy.

**Status lifecycle + outcome sparkline**
Set the initiative's status — **tracking**, **shipped**, **rolled back**, **paused** — and watch the outcome sparkline move from baseline to latest reading.

Here's the receipt a tracking metric carries:

```
Tracking metric — IN-42  ·  Checkout success rate
─────────────────────────────────────────────
formula      checkout_completed / (checkout_completed + checkout_failed)
numerator    count(checkout_completed)     = 812   [posthog · event=checkout_completed]
denominator  count(checkout_completed
             + checkout_failed)             = 1194  [posthog · event∈{completed,failed}]
value        68.0%
baseline     42.0%   (locked at investigation time — immutable)
latest       68.0%   (snapshot · replayed recipe · 30-day window)
direction    higher is better
status       shipped
```

Every figure is grounded. Numerator and denominator sum only real, discovered events — no invented number, no silent transform.

> 🖼 Visual: A Measure view — the metric math card with formula and num/den receipts, a lock-as-baseline bar, baseline-vs-latest stats, and a growth sparkline climbing from 42% to 68%.

### Then: Launches

Every locked metric rolls up into **Launches** — the outcomes board for the whole workspace.

- Metrics sorted into **improving**, **regressing**, and **awaiting** a first reading.
- **Ready-to-track candidates** waiting to be locked.
- Breakdowns by **owner**, **impact**, and **product** — so leadership sees results, not activity.

> 🖼 Visual: The Launches board — outcome tiles grouped improving/regressing/awaiting, each a sparkline with an owner avatar, plus a breakdown rail by impact and product.

**Carries forward:** the locked metric flows into Launches as a proven outcome — and closes the loop.

---

## The through-line

One thread runs the length of the spine.

- An investigation opens an **Initiative** (`IN-42`).
- Docs, chats, and meetings feed it evidence and solutions — each correlated, classified, and routed to the right phase automatically.
- Solutions (`IN-42-S1`) decompose into tasks (`IN-42-T1`).
- Tasks close, and a **Tracking metric** locks against its **Baseline**.
- The metric flows to **Launches** as a measured outcome.

Every hop is logged in Activity. Anything important can surface in Inbox. Nothing is re-typed, nothing is invented, and every number carries a receipt.

You started by asking *why*. You end with proof of what shipped.

---

## Get started

**Ask a "why" question. Watch it become a five-phase initiative you can run and measure.**

**[ Start an initiative ]**  **[ See a worked example ]**

*From "why is this happening" to "here's what shipped" — on one spine.*


---

I have everything I need. Writing the complete AI Brain page copy now, grounded in the master map.

# AI Brain

**Route:** /ai-brain  ·  **Replaces:** BI dashboards, manual root-cause analysis, a data analyst for "why"

> **Hero — The company brain, and the investigator on top of it:** Ask why. Get a cited answer — not another dashboard.

_Eighteen tools, resolved into one graph. An AI that decomposes your question, weighs the evidence, and returns a root cause you can click through to its source._

**[ Ask a why-question ]**  **[ See a live investigation ]**

---

## Why a dashboard can't answer "why"

A dashboard shows you the drop. It can't tell you the cause.

So you pivot. Cross-reference. Open Stripe, then Zendesk, then Amplitude, then Slack. You stitch a story by hand and call it a hypothesis. It takes an afternoon, and it's still a guess.

ATMOS closes that loop. It reads all eighteen tools at once, resolves them into one graph, then reasons across the graph to find the cause — and hands you the receipt for every claim.

- **Dashboards** tell you *what* changed.
- **The AI Brain** tells you *why* it changed — and proves it.

> 🖼 Visual: split-screen — a static line-chart dashboard on the left labeled "the drop," a live investigation timeline resolving to a cited root cause on the right labeled "the cause."

---

## 1. The Company Brain

**Every tool you use, resolved into one graph you can query.**

Your data doesn't live in one place. Stripe knows about charges. Zendesk knows about tickets. GitHub knows about commits. None of them know about each other.

The Company Brain does. It ingests all eighteen sources, cleans and deduplicates every record, then resolves the shared things — the same customer, the same version, the same service — into single nodes. What was scattered across silos becomes one connected map of your product reality.

### Three node types, one meaning

**Signal**
One clean, deduplicated record — a Jira issue, a Slack message, a Stripe charge. The atomic unit of evidence. Every Signal carries its source, its exact text, and its provenance.

**Entity**
A resolved real-world thing that appears once, no matter how many tools mention it. `Acme Corp` in Stripe, `acme.com` in Zendesk, and `Acme` in a Slack thread collapse into one Entity node. This cross-tool resolution is the glue — it's what lets an investigation walk from a failed charge to the ticket that reported it to the commit that caused it.

**Topic**
An ML-discovered cluster of related Signals, organized umbrella → subtopic. `Checkout & cart issues` is an umbrella; `Promo-code failure at checkout` is a subtopic under it. Topics are the map's index — they scope every question so the AI never has to read the whole graph.

```
Entity resolution — one node, three sources

  stripe:"Acme Corp"  ─┐
  zendesk:"acme.com"   ├──►  Entity #e4471  "Acme Corp"  (company)
  slack:"Acme"         ─┘     resolved_from: 3 mentions · method: domain+name match
```

- **Source:** a Stripe charge, a Zendesk ticket, a GitHub commit  →  **Becomes:** cleaned, deduplicated Signals with source spans  →  **Lands in:** the graph, resolved onto shared Entities and grouped into Topics  _(Built)_

> 🖼 Visual: a small force-directed graph — Signal nodes (by integration color) linking into shared Entity nodes, clustered under Topic umbrellas. The three Acme mentions visibly collapsing into one node.

---

## 2. The Investigator

**Ask "why" in plain language. Get a cited answer, not a dashboard.**

Type a question the way you'd ask a senior analyst: *"Why are checkouts dropping?"*

The Investigator doesn't search. It reasons. It runs an eleven-stage engine that decomposes the question, scopes it to the right corner of the graph, recalls the relevant nodes, judges each one, argues both sides, and writes a cited answer.

### How it thinks — R0 → R11

- **Decompose** — breaks your question into three to five precise sub-questions.
- **Scope** — matches the question to the right Topics and anchor Signals, so it reasons over dozens of nodes instead of hundreds of thousands.
- **Recall** — runs Personalized PageRank from the anchors, ranking every node by relevance and keeping the bounded, on-topic set.
- **Node-Jury** — scores each surviving node deterministically, then votes on it three times. A node only counts if it clears the relevance floor, wins a majority, *and* comes with a verbatim evidence span. No span, no vote.
- **Debate** — a PM voice and an Engineer voice argue the competing hypotheses against each other, surfacing counter-evidence before it commits.
- **Synthesize** — writes the cited root-cause case file, then runs it through an entailment gate before returning it.

The whole chain streams live. You watch it decompose, scope, recall, jury, and debate — stage by stage — instead of staring at a spinner.

> 🖼 Visual: the live investigation timeline mid-run — each stage a card that fills in (Decompose ✓ · Scope ✓ · Recall — 144 candidates · Node-Jury — voting… · Debate · Synthesize), streaming top to bottom.

_Note: a full investigation takes roughly 45–60 seconds. It's doing real work — you see every step of it._

---

## 3. The case file

**The answer arrives as a document, not a sentence.**

When the Investigator finishes, it hands you a case file. Every part of it is grounded, and every claim links back to the Signal it came from.

**Root cause**
The single most-supported explanation, stated plainly — and checked against its own evidence before it's shown.

**Ranked hypotheses**
The competing explanations it weighed, ordered by support, each with the evidence for and against. You see the runners-up, not just the winner.

**Measured impact**
The real numbers behind the finding — how many events, how many users, over what window — each carrying its filter recipe.

**Honest confidence**
High, medium, or low — and it earns the word. A causal claim is capped at "medium" unless the source text verbatim entails it. The confidence doesn't flip between runs.

**Clickable citations**
Every claim is a link. Tap it and land on the exact Signal, the exact source span. Nothing to take on faith.

```
Case file — receipt block

  Root cause     PromoValidationError introduced in release v2.2.1v
  Confidence     medium  (causal claim, not verbatim-entailed → capped)
  Impact         checkout_failed 42 / (checkout_failed + conversion) 49  ·  posthog window: deploy → now
  Top hypothesis IN evidence: 183 v2.2.1v failures · 62 PromoValidationError · TEMPORAL_NEAR the deploy
  Citations      【1】 sentry:issue #7412  【2】 posthog:event checkout_failed  【3】 github:commit a1f… (cart fix)
```

> 🖼 Visual: the case file view — root-cause header with a confidence chip, a ranked hypothesis list, a measured-impact stat row, and inline 【1】【2】【3】 citations that highlight their source Signal on hover.

_Note: this same case file becomes a living Initiative in one click — root cause, hypotheses, impact, and the derived metric all carry over. That's where the finding turns into work your team runs._

---

## 4. Measured, not guessed

**Every number carries its own receipt.**

Most tools give you a number and ask you to trust it. ATMOS gives you the number *and* the exact filter recipe that produced it — the query, the matched-value breakdown, a sample of the rows. No silent transforms. No quiet truncation. If you want to check the math, the math is right there.

- **Every count returns its recipe** — the filter, the sum, and what it counted, in mono.
- **Scale-verified at ~917,623 rows** — counts stay exact, and a cross-tool pair query still returns in seconds.
- **The same question returns the same answer** — seed-locked jury, hypotheses cached to the data, reproducible scores.

### The North-Star metric, grounded by a closed menu

At the moment it finds the cause, the Investigator derives a single North-Star tracking metric for the problem — with the full formula and the value computed then and there.

It cannot invent that metric. The events it may choose from are a closed menu of what the field index actually discovered in your data. The numerator and denominator sum only grounded values. If a metric can't be built from real events, it isn't offered.

```
Tracking metric — closed-menu grounding lock

  Metric      Checkout success rate
  Formula     Purchase / (Purchase + Checkout Failed)
  Value       65.1%   (numerator + denominator summed from grounded event counts)
  Menu        Purchase · Add to Cart · Checkout Failed · Sign Up   ← only events the field index found
  Baseline    locked at investigation time · replayed over fresh windows in Measure
```

You lock it as a baseline, then watch it grow after you ship. The receipt travels with it.

> 🖼 Visual: a metric card — formula on top, the computed 65.1% value large, and a small "closed menu" chip listing the real events the metric was allowed to draw from.

---

## 5. Six lanes, one chat box

**One question. The right tool picks itself.**

Chat is the single entry point. A router reads each message and sends it down exactly one lane — no menus, no mode-switching.

- **Deep Investigation** — the full R0→R11 engine with the live stage timeline. For every "why."
- **Data Lookup** — a fresh number or slice from your connected data. Every count carries its filter recipe, consistent across all eighteen integrations.
- **Web Search** — current external facts, ranked sources, distilled pages, inline citations.
- **External Scraping** — a confirm-first conversational scrape that reverse-prompts your settings, gathers quality URLs, and streams live status. **[Learn how →](/external-scraping)**
- **Agentic** — chains graph, web, visualization, and investigation in a single turn; builds dashboards and tappable choice cards inline.
- **Codebase Analyst** — semantic code search plus read-only tools, plan-first, for questions about the code itself.

> 🖼 Visual: the chat composer with a subtle "routed to → Deep Investigation" chip appearing under a sent message, and small lane icons fanned beside it.

---

## 6. Grounded by design

**Every fact has a receipt. Nothing is invented.**

This isn't a disclaimer. It's the architecture.

**Facts are stored with their source.**
Every node and edge in the graph carries a source span, a Signal ID, a confidence score, and which check it passed. If it isn't grounded, it doesn't enter the graph.

**Causality is derived, never baked in.**
"X caused Y" is not a fact the graph stores — the data rarely says it literally. The graph holds only the grounded pieces (both Signals share Entity `v2.2.1`; the error spike sits `TEMPORAL_NEAR` the deploy). The causal story is computed fresh at query time, from the timeline, as an evidence-backed hypothesis — and checked against its evidence before you see it.

**It says "I don't know."**
When there's no grounded evidence, it tells you so — plainly — instead of fabricating an answer. Off-domain questions are refused. A question that names one tool stays anchored to that tool.

**The same question returns the same answer.**
Seed-locked jury. Hypotheses cached to the data. Reproducible cosine scores. Ask twice, get the same route, the same confidence, the same root cause.

> 🖼 Visual: a node-detail panel showing a stored fact with its receipt — source span highlighted, Signal ID, confidence, "NLI check: passed" — beside a greyed-out "X caused Y" card labeled "derived at query time, not stored."

---

## 7. See it all

**The graph is yours to explore.**

You don't have to take the Brain's word for its structure. You can walk it yourself.

### Graph Explorer

An interactive, force-directed view of the entire knowledge graph. Color by entity type or integration. Click a node to highlight its neighbors. Open the inspection panel to read the full Signal text, its source payload, and everything it connects to. Dark and light.

### Data browser

A full-width, filterable table over every node in the graph — Signals, Entities, Topics. Search, facet by integration and entity type, page through, and open any row's detail drawer to see the complete record and its resolved neighbors.

### Data-flow walkthrough

After a Brain run, trace any real Signal's actual journey — raw payload → dedup → embed → route → extract → verify → resolve → topic — stage by stage, with the real input and output at each step. It's the proof of how a raw record became a graph node.

> 🖼 Visual: a triptych — the force-directed Graph Explorer, the faceted Data browser table with a row drawer open, and the linear data-flow walkthrough showing one Signal moving through the pipeline stages.

---

## Get started

**Ask your first why-question.**

Connect your tools, run the Brain, and ask the thing you've been guessing at for weeks. Watch it decompose, investigate, and hand you a cited root cause — with a metric you can lock and track.

**[ Start free ]**  **[ Book a walkthrough ]**  **[ Explore the graph ]**

_Note: pricing figures shown across the site are illustrative. Every number inside the product carries its real receipt._


---

# Internal tool integrations

**Route:** /integrations  ·  **Replaces:** Zapier, Fivetran, manual CSV exports, your data team's pipeline

> **Hero — Connectors:** Eighteen tools. One graph.

*Connect your whole stack once. Every record becomes a Signal, every shared thing resolves to an Entity, and the tool you connect in one workspace stays connected across them all.*

**[ Connect your stack ]**  **[ See the catalog ]**

> 🖼 Visual: An 18-logo constellation (Stripe, GitHub, Jira, Zendesk, Amplitude, Slack…) collapsing into a single dense knowledge graph — separate silos on the left, one connected surface on the right.

---

## Why a graph beats a pipeline

Zapier moves a row from A to B. Fivetran lands raw tables in a warehouse your data team still has to model. A CSV export is a snapshot that's stale the moment it downloads.

None of them let you ask *why*.

Atmos connectors don't just move data — they resolve it. A GitHub commit, a Jira issue, and a Stripe charge that touch the same release version become one investigation, because they resolve to the same Entity in one graph. No pipeline to maintain. No warehouse to model. No analyst in the loop.

- **One connected surface, not eighteen silos.** Ask a question once and traverse every tool at the same time.
- **No pipeline to own.** Connectors, cleaning, and entity resolution are the platform — not your team's side project.
- **Every record carries a receipt.** Provenance, source span, and confidence travel with the data from raw payload to graph node.

---

## The catalog

Eighteen connectors, grouped the way you think about your stack. Each one brings its records into the same graph — and its shared things (a customer, a version, a service) resolve to the same Entity across every other tool.

### Project management & engineering
*What it brings to the graph: the work — issues, commits, pull requests, and the release versions that tie code to outcomes.*

- **Jira** — issues, statuses, versions, work items.
- **Linear** — issues and cycles.
- **GitHub** — commits, pull requests, issues, releases.
- **GitLab** — commits, merge requests, pipelines.

### Analytics & product data
*What it brings to the graph: behavior — the events, funnels, and conversions that show what users actually did.*

- **Amplitude** — events, users, funnels.
- **Mixpanel** — events, cohorts, conversions.
- **PostHog** — events, persons, session context.

### Reliability & monitoring
*What it brings to the graph: what broke — errors, regressions, and the releases they trace back to.*

- **Sentry** — issues, error events, releases, affected users.
- **Datadog** — monitors, metrics, alerts.

### CRM & customer support
*What it brings to the graph: the customer's voice — tickets, conversations, and the accounts behind them.*

- **Zendesk** — tickets, ticket metrics, requesters.
- **Intercom** — conversations, contacts.

### Communication
*What it brings to the graph: the human context — decisions, threads, and the discussion around the work.*

- **Slack** — messages, channels, threads.
- **Microsoft Teams** — messages and channels.

### Docs & design
*What it brings to the graph: the intent — specs, wiki pages, design files, and the documents that describe the work.*

- **Notion** — pages and databases.
- **Confluence** — pages and spaces.
- **Figma** — files, comments, last-modified activity.
- **Google Drive** — files and metadata.

### Billing & finance
*What it brings to the graph: the money — charges, outcomes, and the revenue side of every event.*

- **Stripe** — charges, statuses, customers.

> Note: More finance- and CRM-class connectors are on the roadmap. Today the catalog is eighteen; the graph is built to accept more without changing shape.

> 🖼 Visual: The seven category cards laid out as a grid, each with its integration logos and a one-line "what it brings" — one card highlighted in the orange accent on hover.

---

## The connector lifecycle

Connecting a tool isn't a checkbox. It's a real, inspectable lifecycle — you choose exactly what comes in, prove it works before you sync, and can walk it all the way back out.

### 1. Connect

Enter credentials in a form built from the tool itself. Every field maps to what that specific connector needs — a personal access token here, an API key and subdomain there. Secrets are never echoed back; the detail view shows a masked state, nothing more.

- **Data-driven, per tool.** No generic "paste your JSON" — the form is shaped by the connector's real auth requirements.
- **Encrypted at rest.** Credentials are stored encrypted, never returned in plain text.

### 2. Test

Before you sync a single record, Atmos makes one real authenticated call to the tool's API.

- Reachable and accepted → **live.**
- Credentials rejected → **rejected** (fix them before you sync).
- Server or network error → surfaced honestly, not buried.

You know the connection works because it *worked* — not because a form validated.

### 3. Choose fields

Every stream opens into a recursive field tree. Expand an object to see its subfields. Check exactly what you want — a tri-state checkbox rolls selection up and down the tree.

- **Fill-rate bars** show how often each field actually carries a value in your real data, so you don't sync empty columns.
- **ID / cursor / doc badges** flag the primary key, the sync cursor, and documented-but-unseen fields at a glance.
- **Nested and documented fields** are shown in place — including fields the schema documents but your data hasn't produced yet.

> 🖼 Visual: The Figma "comments" stream field tree — parent object expanded, three fields checked, fill-rate bars beside each, an ID badge and a CURSOR badge visible.

### 4. Sync

Atmos pulls live records and projects them down to only the fields you selected (plus the primary key and cursor, always kept). Nothing you didn't ask for enters the graph.

```
figma · comments  ·  synced 218 records  ·  source: live
fields kept: id, message, created_at   (+ pk, cursor)
```

### 5. Disconnect

Remove the connection and its stream selections. Your synced data stays exactly where it is.

- Cursors reset; the connection is gone.
- The graph you already built is untouched.

### 6. Purge

The full-forget. Deletes the tool's data across both databases — raw payloads, clean signals, its graph nodes and edges — while preserving shared entities and cross-integration structure.

- **Purge is total** for that tool's own data.
- **Cross-tool structure survives** — the entities other tools also touch stay resolved.

> 🖼 Visual: The six lifecycle stages as a horizontal stepper — Connect → Test → Choose fields → Sync → Disconnect → Purge — with the "Choose fields" step expanded to show the tri-state tree.

---

## One shape for everything

The catalog is eighteen tools. The graph is one language.

Whatever the source, its records land as **Signals** — one clean, deduped record each, the atomic unit of evidence. The things those records share — a customer, a release version, a service, a promo code — resolve to **Entities** that appear once, no matter how many tools mention them. ML then groups Signals into **Topics** with an umbrella→subtopic hierarchy.

That's why a single investigation can span your whole stack:

- **Source:** a GitHub commit on `v2.2.1`  →  **Becomes:** a Signal + a `v2.2.1` version Entity  →  **Lands in:** the same graph as everything else on that release  _(Built)_
- **Source:** a Jira issue referencing the same version  →  **Becomes:** a Signal resolved to the shared `v2.2.1` Entity  →  **Lands in:** one hop from the commit  _(Built)_
- **Source:** a Stripe charge that failed after the deploy  →  **Becomes:** a Signal with its outcome and customer Entity  →  **Lands in:** the same investigation, timestamped near the others  _(Built)_

One commit, one issue, one charge — three tools, one story, one graph.

> 🖼 Visual: Three source rows (GitHub / Jira / Stripe) with arrows converging on a single `v2.2.1` Entity node at the center of a small subgraph.

---

## Shared, not siloed

Connect a tool once. It's connected everywhere.

An integration you set up in one workspace shows connected across every workspace you belong to — because a connection is an account-level fact, not a per-project chore. Your *data*, though, stays strictly isolated: each workspace has its own pair of databases, and membership is re-checked on every call.

- **Connect once.** No re-authenticating the same tool in every workspace.
- **Isolated by default.** One workspace can never read another's synced data.
- **Encrypted where it matters.** Credentials and chat are encrypted at rest.

> 🖼 Visual: One "Stripe · connected" chip shared across three workspace tiles, with a solid divider showing each workspace's data sealed in its own store.

---

## Get started

Eighteen connectors. Connect once. Ask why.

Wire up your stack, prove each connection with one real call, choose exactly the fields you want — and let every record land in one graph you can finally question.

**[ Connect your first tool ]**  **[ See how the Investigator uses it ]**

> 🖼 Visual: The 18-logo grid resolving into a single graph, with the orange accent on the one connector the reader is about to add.


---

# External Scraping

**Route:** /external-scraping  ·  **Replaces:** manual market/competitor research  ·  standalone scrapers  ·  a research contractor

> **Hero — The open web, on demand:** Send Atmos to get the facts. It brings them home.

_Ask for research in plain language. Atmos gathers real sources, shows you the plan, and only starts once you say go — then the findings sit right next to your own data._

**[ Start a scrape ]**  **[ See how it works ]**

---

## Research used to mean tabs, contractors, and copy-paste

Market and competitor research lives outside your tools.

You open forty tabs. You skim reviews. You hand a brief to a contractor and wait a week. You paste the findings into a doc that nobody connects back to the decision.

The facts you gathered never touch the data you already have.

Atmos closes that gap. You ask for research the way you'd ask a person. Atmos goes and gets it — from real sources — and lands it in the same brain that reasons over Stripe, Jira, and Zendesk. External facts and internal facts, side by side, in one investigation.

> 🖼 Visual: Split frame — left, a chaotic wall of browser tabs and a sticky-note brief; right, one clean chat turn with a live scrape widget and a "sources" panel folding into the Company Brain graph.

---

## What it is — a conversation, not a config screen

You don't fill out a form. You have a conversation.

Ask for what you want. Atmos reverse-prompts for the settings that matter, gathers the URLs, shows you what it found, and waits for your go.

### The flow

- **You ask.** "Scrape reviews of Jiffy Shirts." That's the whole request.
- **Atmos asks back.** How many pages per source? How deep — light, medium, or thorough? It surfaces the choices as tappable cards, not a settings panel.
- **Atmos gathers the URLs.** It runs quality search across multiple engines and assembles a real source list.
- **Atmos splits public from paid.** Free-to-read sites go in one bucket; paid or API-gated sources it names explicitly, so you decide. Default is skip the paid ones.
- **You confirm.** Only when you tap go does a single byte get scraped.
- **It runs — and you watch.** A live status widget streams the count.

> 🖼 Visual: A chat thread showing the three tappable setting cards (pages · depth), then the public-vs-paid confirmation card, then the running status widget — a Claude-Code-style stepper, one question per turn.

**Confirm-first, by design**

Atmos never starts a scrape in the same turn it searched. Gathering a source list and starting a scrape are two separate, deliberate steps — the second one is always yours.

> Note: This gate is deterministic, not a suggestion. The system enforces it — a search turn and a start turn are structurally distinct, so a scrape can't kick off before you've seen the sources and confirmed.

---

## Quality first — real sources, not word-match junk

A scrape is only as good as the pages it reads.

Most scrapers grab whatever a single search engine word-matches. Ask for "best running shoes" and you get Best Buy, a dictionary definition of "best," and a listicle of restaurants.

Atmos gathers SEO-grade URLs the way a careful researcher would.

- **Multiple engines, merged.** It queries several search engines at once and interleaves the results, so the strongest sources rise regardless of which engine found them.
- **Junk filtered out.** Dictionary pages, definition sites, and known-noise domains are dropped before anything is read.
- **Diverse by domain.** No single site can dominate the list — so one official page can't crowd out Reddit, Trustpilot, G2, and the reviews that actually matter.
- **Real sources.** Reddit, Trustpilot, G2, official sites, forums, and the outlets people actually cite.

> 🖼 Visual: A gathered-URLs list, each row tagged with its domain and a small quality signal, grouped by source type (community · review · official · press) — clean, deduped, diverse.

```
GATHERED SOURCES · "jiffy.com shirts" · high intensity
  candidates found       203
  public URLs            128
  domains                 46
  top sources            jiffy.com · reddit.com · trustpilot.com · bbb.org · t-shirtforums.com
  paid / API-gated        2   (named, default: skip)
```

---

## Live and controllable

You're never watching a black box.

The moment a scrape starts, a status widget appears in the chat and updates as it works.

- **Running / done.** The widget shows the current state at a glance.
- **Items, pages, sources.** Live counts as the crawl progresses.
- **Recent activity.** The latest pages read, streaming in.
- **Stop any time.** Say "stop" and it stops. A stop is a stop — never mistaken for a new search.

> 🖼 Visual: The running status widget — a compact card with a RUNNING pill, item/page/source counters in mono, and a recent-activity table scrolling underneath.

> Note: A scrape is thorough, not instant. Many sources across many pages take real minutes. An early status showing a handful of items is progress, not a stall.

---

## It joins your brain

This is the part standalone scrapers can't do.

Scraped results don't sit in a separate export. They become searchable evidence inside Atmos, right next to your connected data.

- **Ask about what you found.** "From the scraped reviews, what are people complaining about?" Atmos answers over the corpus you just gathered.
- **One reasoning surface.** External facts and your own Stripe, Amplitude, and Zendesk data are reasoned over together — the same chat, the same lane discipline.
- **Clearly separated.** The AI always knows which facts came from the open web and which came from your connected tools. External is external. Internal is internal. It never blurs the two.

- **Source:** Open-web reviews & discussion  →  **Becomes:** A searchable scraped corpus  →  **Lands in:** Your chat, alongside connected-tool data  _(Built)_

> 🖼 Visual: One chat answer citing both a scraped Trustpilot review and an internal Zendesk ticket count — each citation tagged EXTERNAL or INTERNAL so the boundary is obvious.

---

## Your research analyst, on demand

Think of it as a researcher who never gets tired of tabs.

- **You brief it in a sentence.** No query syntax, no scraper config.
- **It proposes the plan.** Sources, depth, public vs paid — surfaced for your approval.
- **It does the reading.** Dozens of pages across dozens of domains, so you don't.
- **It reports back where you work.** Findings land in chat, ready to question — and ready to become a Signal, a Hypothesis, or an Initiative.

The web stops being a place you visit. It becomes a place Atmos brings to you.

---

## How the pieces fit

- **Conversational, confirm-first** — you ask, Atmos reverse-prompts, you approve, then it runs.
- **Quality URL gathering** — multi-engine, junk-filtered, domain-diverse, SEO-grade sources.
- **Live status widgets** — running / items / pages / sources, stoppable any time.
- **Joined to the Company Brain** — a searchable corpus you can question next to your own data, external clearly marked.
- **Part of the same chat** — the AI Web Scraping lane sits beside Data Lookup, Deep Investigation, and Web Search — one surface, the right tool per question.

> 🖼 Visual: The five chat lanes as a quiet row — Chat · Data Lookup · Deep Investigation · Web Search · AI Web Scraping — with AI Web Scraping lit in the orange accent.

---

## Get started

Ask for the research you'd otherwise assign to someone else.

Atmos gathers the sources, shows you the plan, and waits for your go. Then the open web lands in the same brain that already reasons over your own data.

**[ Start a scrape ]**  **[ Explore the Company Brain ]**  **[ See a live investigation ]**

_Note: Illustrative source counts and figures shown above are examples. Actual results depend on your query and the sources available at the time._


---

# Virtual Meet

**Route:** /virtual-meet  ·  **Replaces:** Google Meet, Zoom, Otter.ai, Fireflies

> **Hero — Meetings that write themselves into the record:** The call ends. The record updates.
>
> *Schedule it, start it in one click, and watch the conversation flow straight to the work — transcript, decisions, and evidence, already filed against the initiative it belongs to.*

**[ Start a meeting ]**  **[ See how it flows ]**

> 🖼 Visual: A live video room with speaker-labeled captions scrolling on the left; on the right, a card sliding in that reads "Transcript → Signal → Validate · IN-42" with a green _(Built)_ tag.

---

## The problem with a standalone meeting tool

You meet in one app. You take notes in another. You paste action items into a third.

By Friday, the decision is a memory and the transcript is a file nobody opens.

Atmos closes the loop. The meeting happens where the work lives — so the conversation doesn't evaporate into a separate notes app. It becomes a Signal, a summary page, and evidence on the Initiative it's about.

- **Google Meet / Zoom** host the call, then hand you a recording you have to process yourself.
- **Otter.ai / Fireflies** transcribe the call, then drop a transcript into a silo with no idea what it's about.
- **Atmos** hosts the call, transcribes it, and routes it — the finding lands on the Initiative, classified and correlated, with a summary page written for you.

One connected surface beats four disconnected ones.

---

## One-click video

Schedule from the Calendar. Start the room with one click.

The Calendar you already use for month, week, and day views is the same place you spin up a video room — no second app, no meeting-link roulette.

- **Schedule anywhere** — book on the Calendar in month, week, or day view.
- **Invite guests** — add teammates, track RSVPs, see who's in.
- **Reminders & recurrence** — one-off or repeating, with reminders that fire on time.
- **One click to live** — start a **LiveKit** video room straight from the event. No install, no dial-in.

> 🖼 Visual: The Calendar week view with an event expanded to show guests, an RSVP row, a recurrence chip, and a bold orange "Start meeting" button.

---

## It transcribes itself

The words are captured as they're spoken — in the browser, labeled by speaker.

No bot to invite. No upload to wait on. Transcription runs in-browser, live, so by the time you say goodbye the transcript already exists.

- **Speaker-labeled** — every line attributed, so the record reads like the conversation happened.
- **In-browser** — nothing leaves the room to a third-party transcription service.
- **Ready at "end call"** — the transcript is finished the moment the meeting is.

> 🖼 Visual: A meeting-in-progress panel with three speaker rows, each colored avatar beside its lines, a live "recording" dot, and a running transcript.

---

## It becomes evidence

Link the meeting to an Initiative. When it ends, the transcript does the paperwork.

This is the difference. A standalone tool gives you a transcript. Atmos gives you a filed piece of evidence — correlated to the problem, classified by what it is, and dropped into the right phase.

### What happens when the call ends

- **Source:** Meeting transcript  →  **Becomes:** Correlated + classified Signal (kind=transcript)  →  **Lands in:** the Initiative's **Validate** phase  _(Built)_

The transcript is correlated against the Initiative's problem statement (cosine similarity) and classified — decision, statement, or noise. A related transcript can bump or spawn a Hypothesis. If it proposes a fix, that surfaces as a signal-born Solution in **Decide**.

```
Meeting IN-42 · "Checkout promo regression sync"
 transcript ──▶ correlated vs problem statement   score 0.71  RELATED
            ──▶ classified                          is_solution: true
 ▶ filed as Signal  (kind=transcript · restricted visibility)
 ▶ Hypothesis IN-42-H2  evidence +1
 ▶ Solution  IN-42-S3   (origin: signal · from this meeting)
```

### And a summary page writes itself

Every recorded meeting also produces a page in **Pages** — an AI summary you didn't have to write.

- **Decisions** — what the room actually decided.
- **Action items** — who owns what.
- **Topics** — what the conversation was about.
- **A live initiative-dashboard block** — the summary page shows the Initiative's signal counts by category, updating as the initiative moves.

> 🖼 Visual: A Pages document titled "Checkout sync — 2026-07-05" with a Decisions list, an Action Items checklist, a Topics row of pills, and an embedded live initiative-dashboard block below.

> Note: The transcript page has restricted visibility — meeting content stays with the people who were in the room and on the initiative.

---

## The right people in the room

Tag a meeting to an Initiative, and Atmos knows who cares about it.

When a meeting is linked to an Initiative, Atmos surfaces the people the work belongs to — its **reporter** and **owner**, plus attendees — so you bring the right people in instead of guessing.

- **Reporter & owner surfaced** — the Initiative's IN-n reporter and owner appear on the meeting.
- **One-click add** — pull them into the guest list in a tap.
- **No more "who should be here?"** — the meeting inherits the initiative's cast.

> 🖼 Visual: A meeting setup panel with a linked Initiative chip ("IN-42 · Checkout promo failure") and a "People on this initiative" row showing the reporter and owner avatars, each with an "Add" button.

> Note: Auto-inviting the owner is on the roadmap. Today Atmos surfaces the reporter, owner, and attendees and adds them with one click — the manual add is one tap, not automatic yet.

---

## Why it beats a standalone meeting tool

The conversation is the most evidence-dense thing your team produces. It shouldn't die in a separate app.

- **The transcript doesn't sit in a folder** — it becomes a Signal on the initiative it's about.
- **The decision doesn't get lost** — it's written into a summary page, with action items and topics.
- **The evidence doesn't need re-entry** — correlation and classification happen automatically at "end call."
- **The record stays connected** — the meeting, the page, and the Signal all point back to the same Initiative IN-n.

You meet. Atmos files it. The work moves forward.

> 🖼 Visual: A three-step ribbon — "Meeting ends" → "Transcript correlated + classified" → "Lands in Validate + a summary page in Pages" — with the middle and right steps carrying green _(Built)_ tags.

---

## Get started

Bring your meetings to where the work lives.

Schedule from the Calendar, start a room in one click, and let the conversation file itself against the initiative it belongs to.

**[ Start a meeting ]**  **[ Explore the Calendar ]**  **[ See the full flow ]**

> Note: Virtual Meet runs on LiveKit video rooms with in-browser, speaker-labeled transcription; transcript→initiative routing and the AI summary page are built today. Auto-inviting an initiative's owner is on the roadmap.


---

# Pages

**Route:** /pages  ·  **Replaces:** Notion, Confluence, Google Docs

> **Hero — Docs, wired to the work:** Notion-grade docs that feed the pipeline.

_Write your PRD, your notes, your meeting summaries — then watch them become evidence your team acts on._

**[ Open Pages ]**  **[ See the tag flow ]**

> 🖼 Visual: A polished Pages editor mid-document — a PRD with headings, an inline database (Board view), a live initiative-dashboard block glowing at the bottom. A cursor hovers "Tag to initiative." Warm paper background, one orange accent on the tag button.

---

## Docs like Notion. Wired like nothing else.

You already know how these docs feel. Slash to insert a block. Drag to reorder. Turn a list into a board. Nest a subpage. Drop in math, a synced block, an embed.

The difference is what happens after you write.

In a standalone tool, your PRD is dead text — it sits in a folder while the work happens somewhere else. In Atmos, a page can become a **Signal**. Tag it to an **Initiative** and its title and text are correlated, classified, and routed into the right phase — automatically.

Your docs stop being an archive. They start being fuel.

---

## A real editor

Not a lightweight note field. A full document surface.

**20+ block types**
Headings, callouts, toggles, quotes, code, dividers, columns, to-dos, bookmarks, files, and more. Slash to insert, drag to reorder, everything keyboard-first.

**Inline databases, multiple views**
Build a table right in the doc, then flip it to a Board, Gallery, or List. Four views over one dataset — no context switch, no separate app.

**Subpages**
Nest documents inside documents. A product spec with a page per feature. A research doc with a page per interview. Structure that mirrors how you think.

**Synced blocks**
Write once, appear everywhere. Edit a synced block in any doc and every copy updates. One source of truth for the paragraph you keep repeating.

**Embeds, math, media**
Drop in a link that unfurls, an image, a file, or a KaTeX equation. Docs that hold more than words.

**Comments and backlinks**
Comment on any block. Mention a teammate. Every page tracks what links to it, so context is one click away.

**Templates**
Start a PRD, a meeting note, or a research doc from a template — not a blank page. Consistent structure, faster starts.

> 🖼 Visual: A grid of block chips (Heading, Callout, Board, Math, Synced, Embed, Comment) with a live inline database morphing Table → Board on hover.

---

## AI, in the doc

Writing help where you're already writing.

**Inline AI**
Highlight a line. Ask Atmos to tighten it, expand it, or rewrite it. The suggestion lands in place.

**Page-level AI**
Draft a whole section from a prompt. Summarize a long doc. Turn rough notes into a clean brief. The document is the canvas; AI is the co-writer.

You stay in flow. No copy-paste, no second tab.

---

## The tag flow — a doc becomes evidence

This is the part a standalone tool can't do.

Tag a page to up to **8 initiatives**. Its title and text become a **Signal** — and Atmos does the reasoning for you. It correlates the page against each initiative's problem statement (cosine similarity), classifies it (statement, solution, or noise), and files it already scored.

- **Source:** a Page  →  **Becomes:** a correlated, classified signal  →  **Lands in:** Validate (a solution classification also shows in Decide)  _(Built)_

A related page can bump — or spawn — a **Hypothesis**. A page that proposes a fix surfaces as a solution card in **Decide**. You write a doc; the pipeline reads it.

```
Page "Q3 Checkout PRD"  →  tag → IN-42
  correlation vs problem statement:  0.71  (related)
  classification:                    solution
  → filed as initiative signal (kind=page)
  → lands in Validate · Correlations
  → solution card surfaced in Decide · IN-42-S3
```

Tag by button, or type `/initiatives` right in the editor and pick up to eight. Same result: your doc enters the pipeline, scored and classified, with a link back to the source.

> 🖼 Visual: A page in the editor with the "Tag to initiative" panel open — 8 initiative chips, one selected (IN-42). Below, a receipt card showing the cosine score and classification, then an arrow into a Validate/Decide preview.

---

## Live initiative blocks

Drop a **live initiative-dashboard block** into any doc.

It pulls the current state of an initiative straight from the pipeline — signal counts by category, phase status, source mix — and keeps it current. Not a screenshot. Not a stale paste. A block that reflects reality every time you open the page.

Put it at the top of your PRD. Add it to a weekly note. Now the document reads the work instead of describing it.

**A doc that stays true**
Your meeting summary, your status update, your spec — none of them drift. The live block updates as the initiative moves through Identify → Validate → Decide → Act → Measure.

> 🖼 Visual: A weekly-update doc with a live initiative block near the top — "IN-42 · Checkout drop · Decide phase · 34 signals · 3 hypotheses" — rendered as a compact dashboard card inside the document body.

---

## Why this beats a standalone doc tool

A doc tool stores what you wrote. Atmos does something with it.

- **Your PRD** isn't a file in a folder — it's a tagged signal feeding Validate.
- **Your meeting summary** isn't a paste — it's a live initiative block that stays current.
- **Your notes** aren't dead text — they're correlated, classified, and routed to the right phase.
- **Your solutions** don't get lost in a doc — they surface as cards in Decide, ID'd and evidence-linked.

One connected surface beats a silo because the writing and the work are the same system. What you document, Atmos reasons over.

> Note: Automatic meeting-transcript pages are built — a linked meeting finalizes into a summary page with a live initiative block. Full auto-invite of an initiative's owner to that meeting is on the roadmap; today Atmos surfaces the reporter, owner, and attendees for a manual add.

---

## Get started

Write the doc. Tag it. Watch it work.

**[ Open Pages ]**  **[ Tour the initiative pipeline ]**

_Notion-grade editing. A pipeline underneath. One connected workspace._


---

I have the master map. Writing the complete Live Chat page copy now, grounded in the source of truth.

# Live Chat

**Route:** /live-chat  ·  **Replaces:** Slack, Microsoft Teams

> **Hero — Team chat that carries weight:** The message where you decide is the message that becomes evidence.

*Chat like you always have. Then tag an initiative — and the decision doesn't stay trapped in a thread. It posts back as a tracked signal.*

**[ Open Live Chat ]**  **[ See the tag flow ]**

---

## Your workspace is the server

Everything you expect from Slack or Teams. None of the export-to-somewhere-else.

Live Chat runs inside Atmos. The workspace *is* the server — the same people, the same isolation, the same permissions you already have. No new login. No second directory. No copy-pasting a conclusion into a ticket later.

> 🖼 Visual: The Live Chat interface — category-grouped channel sidebar on the left, an active #checkout-team channel with threaded messages and reactions, member presence rail on the right.

### Everything you'd expect

- **Channels in categories.** Public and private channels, grouped the way your team thinks — #product, #engineering, #incidents.
- **Direct messages.** 1:1 and group DMs. Start a group by forwarding a message to a few people — the group forms around it.
- **Threads.** Keep a side conversation without flooding the channel.
- **Reactions and mentions.** React with an emoji. Mention a person, or @everyone when it matters.
- **Pins.** Pin the message everyone keeps scrolling back to find.
- **Custom emoji and GIFs.** The expression picker your team already lives in.
- **Presence.** Online, away, DND, in-call, invisible — a status that also drives your notifications.
- **Typing indicators.** See who's mid-reply.
- **Unread and mention badges.** Know exactly where you're needed, and where you're only cc'd.

It looks familiar on purpose. The difference is what a message can *do*.

---

## The tag flow — a message becomes evidence

Here's the one rule that changes everything: **chat like Slack — then tag an initiative, and your message posts a signal into Validate.**

You're deep in #checkout-team. Someone types *"the promo-code failures line up exactly with the v2.2.1 deploy — I think that's our fix."* Normally that insight dies in the scroll.

In Atmos, you tag it. The composer's initiative picker attaches the message to up to 8 initiatives. Atmos reads the plaintext, correlates it against each initiative's problem statement, classifies it, and captures who said it — automatically, in the background.

- **Source:** a Live Chat message  →  **Becomes:** a correlated, classified chat signal (author captured)  →  **Lands in:** Validate (a solution → Decide)  _(Built)_

```
signal received  ·  kind=chat
  author        Priya Rao
  initiative    IN-14  "Checkout conversion drop"
  correlation   0.71 vs problem statement   → related
  classified    is_solution: true
  routed to     Validate  →  surfaces in Decide as a signal-born solution (IN-14-S3)
```

The message that proposed a fix becomes a **Solution card** the PM can review in Decide. A message that merely relates to the problem can bump or spawn a **Hypothesis** in Validate. A message classified as noise stays in chat where it belongs.

No one had to re-type the conclusion into a project tool. The conversation *was* the input.

> 🖼 Visual: A chat message with an "Initiatives" tag chip, an arrow to a Validate correlation card showing "related · is_solution · IN-14-S3", author avatar carried through.

---

## Private and secure

Chat is where teams say the candid things. Atmos treats it that way.

- **Admin-gated channels.** Public channels are open. Private channels are members-only and controlled by admins.
- **Opt-in end-to-end encryption for 1:1 DMs.** Turn on E2EE for a direct conversation and the server stores ciphertext it cannot read.
- **The AI can't read your encrypted DMs — by design.** E2EE 1:1 DMs are deliberately skipped from AI reading and tagging. If the server can't read it, neither can the investigator. That's the point.
- **AES-256-GCM at rest.** Message content is encrypted at rest, like your connected credentials.
- **Isolated per workspace.** Chat lives in your workspace's own database. Nothing leaks across workspaces.

```
1:1 DM  ·  E2EE enabled
  stored as    ciphertext (AES-256-GCM)
  server read  denied
  AI tagging   skipped by design
```

> 🖼 Visual: A DM header with an "End-to-end encrypted" lock badge, and a muted note "Not readable by the AI."

---

## Why it beats a standalone chat tool

A decision made in Slack stays in Slack. Someone has to notice it, remember it, and manually carry it into a ticket, a doc, a metric. Most of the time, no one does. The insight evaporates.

Atmos closes that gap structurally.

- **The decision doesn't stay trapped in chat.** Tag it, and it becomes a tracked signal on the initiative — scored, classified, routed.
- **The author is captured.** Every chat signal remembers who said it. Accountability travels with the evidence.
- **It lands in the right phase automatically.** A solution goes to Decide. A correlated observation feeds Validate. You don't file it — Atmos routes it.
- **One connected surface.** Chat, initiatives, investigations, and metrics live in the same graph. A message can become evidence because it never left the building.

Standalone chat is a silo with a search box. Live Chat is a source your initiatives can draw from.

> 🖼 Visual: Split comparison — left: a Slack message with a lonely 👍, dead-ended; right: the same message tagged, flowing into Validate → Decide → a task on the board.

---

## How it fits the spine

Live Chat is one of the surfaces that feed the **Identify → Validate → Decide → Act → Measure** lifecycle. Pages and meeting transcripts feed it too — every tagged signal is correlated, classified, and routed the same way.

- **A message that proposes a fix** → a signal-born Solution in **Decide**.
- **A message that relates to the problem** → evidence that bumps a **Hypothesis** in Validate.
- **A message that's just chat** → stays in chat.

Every hop is logged in Activity and can surface in your Inbox. The finding you reached in conversation becomes work your team executes and a metric you watch grow.

---

## Get started

**Chat like you always have. Then tag the message that matters.**

Public and private channels, DMs, threads, reactions, presence — all the chat you expect, inside the workspace where it can become evidence.

**[ Open Live Chat ]**  **[ Explore the initiative spine ]**

*Note: The Reports view that summarizes tagged evidence is built; automatic synthesis is next. Meeting auto-invite of an initiative's owner is on the roadmap — today Atmos surfaces the reporter, owner, and attendees for a manual add.*


---

# Tickets

**Route:** /tickets  ·  **Replaces:** Jira, Linear, Asana

> **Hero — Ticketing:** A ticketing system that writes its own tickets.

_The board isn't where the work begins. It's what a cited investigation and a chosen solution produce._

**[ Watch a solution become a board ]**  **[ Connect your tools ]**

---

## The ticket used to be a guess. Now it's an output.

In Jira, Linear, or Asana, a ticket is where the thinking stops and the typing starts.

Someone decides what to build, writes it down, and hopes the words carry the reason.

The reason never travels. The evidence stays in a dashboard. The "why" lives in someone's head.

Atmos flips it. You investigate. You choose a Solution. The board writes itself — and every Task still points back to the evidence that caused it.

> 🖼 Visual: split frame — left, an empty Jira "Create issue" form with a blinking cursor; right, an Atmos board that already has five typed Task cards, each with a thread line running back to a Case file.

---

## From a fix to a board

The chosen Solution auto-decomposes into concrete work.

You promote a Solution (IN-n-S1) in **Decide**. Atmos reads the root cause and the solution blueprint, then carves it into Tasks — each with a real title, a type, and its own state machine.

Every Task gets a human-readable ID: **IN-n-T1**, **IN-n-T2**, **IN-n-T3**. Trace any card back to its Solution, its Hypothesis, and the Case file behind it.

### Three task types, three state machines

- **Tech** — code work. Runs through a Branch → PR → Merged → Verifying → Done ladder wired to real git and a Sentry gate.
- **Design** — UI and asset work. Its own review-and-approve stages.
- **Non-tech** — content, ops, comms. A lighter draft-to-ship flow.

Each type carries the right stages by default. No forcing a copy task through an engineer's workflow.

### Your workflows, your stages

Stages are editable and recolorable, per product.

- Rename a stage. Add one. Reorder the ladder.
- Set the color that means "in review" for your team.
- Design once in the **Workflows editor**, and every product that uses that ladder inherits it.

> 🖼 Visual: the Workflows editor — a draggable node canvas with one-way arrows between stages, a color picker open on a "Verifying" node.

- **Source:** a chosen Solution IN-n-S1  →  **Becomes:** typed Tasks IN-n-T1…Tn on their own state machines  →  **Lands in:** the Act board, ready to assign  _(Built)_

---

## The board and the plan

One surface holds the doing and the scheduling.

### Kanban board

Columns are your workflow stages — the real ones you edited, in the colors you chose.

- Drag a card to move the work. The state machine keeps the transitions honest.
- A live gate badge on each card shows where a technical Task stands: Verifying, N to review, Regression, Verified.
- Blockers surface where you can see them.

### Gantt plan

A schedule built from reality, not wishful dates.

The scheduling engine plans by real capacity, task dependencies, and committed dates — not by dropping bars onto a timeline and hoping.

- Dependencies push dependent work to its earliest honest start.
- Capacity means the plan respects who's actually available.
- Committed dates anchor the work that has to land on time.

### Triage and My Tasks

- **Triage** — a fast lane to sort incoming work before it hits the board.
- **My Tasks** — a personal, cross-initiative queue. Every Task assigned to you, from every initiative, in one place. One click drops you into the task drawer.

> 🖼 Visual: the Act view — Kanban board on the left with colored stage columns and gate badges, a Gantt plan tab behind it showing capacity-aware bars with dependency links.

---

## The best person for the job

For every ticket, Atmos ranks your teammates — with a score and a plain "why."

You don't guess who should take a Task. Atmos reads what the Task needs, looks at who's free, and puts the best fit at the top.

### What the ranking weighs

- **Role-fit for the ticket type** — a tech Task favors engineers; a design Task favors designers. The match is grounded in the ticket type and each person's role.
- **Real current workload** — how much is already on their plate, right now.
- **Time-off and availability** — the earliest-start estimate is grounded in who's actually around.

Every recommendation shows its reasoning in plain language, so you can agree or overrule.

```
Suggested assignee for IN-42-T3  (tech)
─────────────────────────────────────────
1.  Priya Rao        fit 0.88
      role: Engineer — matches tech Task
      workload: 2 open Tasks (light)
      available: now — no time-off booked
      earliest start: today

2.  Marcus Lee       fit 0.71
      role: Engineer — matches tech Task
      workload: 5 open Tasks (busy)
      available: back Thu — 2 days PTO
```

> **Note:** Today the score is role-fit plus real current workload and availability. Past-work-history weighting is on the roadmap and sharpens as the workspace accrues history — a fresh workspace has no history to weigh yet, so early ranking leans on role-fit and load.

> 🖼 Visual: an assignee panel on a Task card — two ranked teammates with real avatars, a fit score bar, and the plain-language "why" under each.

---

## It self-advances

Technical tickets move themselves when the code moves.

### The GitHub dev panel

The exact Jira dev panel — wired to real GitHub through your connected token.

- **Create branch** — pick the repo, name the branch `<type>/<task_ref>-<slug>`, choose a base. Atmos creates it on GitHub.
- **Commits** — the panel tracks real commits on the branch as they land.
- **Pull requests** — open PRs show up with their live state, including `MERGED`.
- **Builds** — CI check runs surface pass or fail, with a link to fix.
- **Merge** — merge to main from the panel. The Task advances to Verifying and opens the gate.

Git signals do the transitions. Branch created, PR opened, build green, merged — the Task walks its ladder without a status meeting.

```
IN-42-T3 · Development
────────────────────────────────
● Branch    fix/IN-42-T3-promo-guard
● Commits   30 tracked
● PR #218   MERGED → main
● Build     passing
→ Verifying (soak started)
```

### The Sentry verifying gate

Merge is not done. A real gate watches production after the merge.

Atmos reuses your already-ingested Sentry data. After a Task merges, the gate soaks — pinned to the actual deploy — and attributes new production errors back to the work.

- It scores each Sentry issue against the Task: task reference, commit SHA, release version, service, deploy window.
- A strong, code-confirmed match auto-files a **regression sub-bug** onto the Task, with a full receipt.
- The parent bounces back out of Verifying. Merge did not mean done, and now you know.

```
Regression caught on IN-42-T3
────────────────────────────────
issue      PromoValidationError
confidence strong (1.0)
events     7,267 · users 150
match      commit SHA + release v2.2.1
→ filed bug IN-42-T7, reopened parent
```

- **Source:** a merged tech Task  →  **Becomes:** a soak window pinned to the real deploy  →  **Lands in:** a filed regression bug on the Task if production breaks  _(Built)_

> 🖼 Visual: the Sentry gate section of a Task drawer — a soak countdown, a matched-error card with confidence pill and "View in Sentry," and a "File as bug" button.

---

## Why it beats Jira

The ticket isn't the start of the work. It's the output of a cited investigation and a chosen Solution.

### Every ticket traces back to evidence

- In Jira, a ticket begins with a blank field. In Atmos, it begins with a Case file.
- The Solution came from a root cause. The root cause came from grounded, cited evidence.
- So every Task carries its lineage: **IN-n-T1** → Solution **IN-n-S1** → Hypothesis **IN-n-H1** → the investigation that found the cause.

### One connected surface, not three silos

- Jira for tickets, a spreadsheet for capacity, and a chat thread for "who's free?" — replaced by one board that already knows.
- The assignee ranking, the schedule, and the gate all read the same graph. No copy-paste, no stale sync.

### The work closes the loop

- A Task that ships unlocks **Measure**, where the initiative's Tracking metric is locked as a Baseline and watched.
- A ticket doesn't just get marked done. It moves a number you can prove.

> 🖼 Visual: a lineage ribbon — Case file → Hypothesis IN-n-H1 → Solution IN-n-S1 → Task IN-n-T1 → Merge → Sentry gate → Measure — one unbroken line across the top of a Task.

---

## Get started

Stop typing tickets from memory. Let the investigation write them.

**[ Watch a solution become a board ]**  **[ Connect your tools ]**  **[ See the whole spine ]**

_Identify → Validate → Decide → **Act** → Measure. The board is one phase of the loop — and every card on it points back to why._


---

# Beliefs

**Route:** /beliefs  ·  **Replaces:** —

> **Hero — How we actually work:** Eight beliefs. No hype.

_These aren't features. They're the rules the whole product is built on — the ones we don't bend._

**[ See the Company Brain ]**  **[ Read a Case file ]**

---

## Why we wrote this down

Most tools sell you a promise. We'd rather show you the rules.

Atmos answers hard questions about your product — *why is checkout dropping, what shipped, did it work.* When software answers questions like that, you have to be able to trust the answer. So we engineered trust in from the first line of code, not bolted it on at the end.

Here is what we actually believe, and how each belief shows up in the product.

---

## The beliefs

### **1. Every number has a receipt.**

If Atmos tells you 172 events failed, it can show you the exact filter that produced 172 — the recipe, the query, a sample of the matched rows. No silent transforms. No rounding you can't see. A number you can't trace is a number you can't trust, so we don't ship those.

```
count = 56  ·  filter: integration="sentry" AND event="PromoValidationError"
window: since deploy (v2.2.1v)  ·  source: signal_clean  ·  sample: 12 rows
```

> 🖼 Visual: a number in IBM Plex Mono with its filter recipe unfolding beneath it — the receipt.

---

### **2. We store facts. We derive the "why" at question time.**

The graph holds only grounded facts — a Signal, an Entity, a source span, which check passed. It never stores "X caused Y." Causal stories are seductive and wrong more often than you'd like. So the moment you ask *why*, Atmos builds the explanation fresh from the timeline, shows you the evidence chain, and surfaces the counter-evidence too. The story is never baked in. It's earned, live, in front of you.

---

### **3. If we don't know, we say so.**

Zero grounded evidence returns one honest answer: *"I have no evidence."* Ask about something outside your data and it declines rather than invents. Name one tool and the investigation stays anchored to that tool — it won't drift to a neighbor and pretend. An assistant that never says "I don't know" is an assistant that's lying to you sometimes. We'd rather be trusted than impressive.

---

### **4. The cheap model does the bulk. The expensive model does the hard 5%.**

Small, near-free encoders run over every Signal — extraction, grounding, similarity. The costly reasoning model only touches the genuinely hard part: a low-confidence claim, an ambiguous entity merge, the final cited answer. We never run a big model per-record. It's the right architecture for honesty *and* for cost — and it's why this scales to your whole company instead of a demo slice.

---

### **5. Same question, same data, same answer.**

Ask a question today and again next week. If nothing changed underneath, the answer shouldn't wobble. We seed-lock the jury, cache hypotheses against a signature of your data, and reproduce scores byte-for-byte. Determinism isn't a nice-to-have here — it's a feature. A root cause that flips between "high" and "medium" on a re-run isn't a root cause. It's noise wearing a suit.

> 🖼 Visual: two identical Case files side by side, run a week apart — same primary hypothesis, same confidence, same survivors.

---

### **6. Your data is walled off at the database.**

Every workspace is its own pair of databases. Not a shared table with a tenant column — a real wall, checked on every single request. Credentials and chat are encrypted at rest. Sessions are opaque and hashed. The isolation isn't a permission you can misconfigure your way around; it's the shape of the storage itself.

---

### **7. The investigation shouldn't die in a chat window.**

You found the cause. Now what? In most tools, the answer scrolls off the screen and the work starts over. In Atmos, one click turns a Case file into an Initiative — `IN-n`, with its problem statement, hypotheses `IN-n-H1`, solutions `IN-n-S1`, and tasks `IN-n-T1` seeded from the real finding. The finding becomes a plan. The plan ships. A Tracking metric locks as a Baseline and you watch it move. The thought doesn't end at the answer — it ends at the outcome.

- **Source:** A completed investigation  →  **Becomes:** An Initiative `IN-n` seeded from grounded output  →  **Lands in:** Identify, ready to run  _(Built)_

---

### **8. One connected surface beats ten silos.**

Your customer lives in Stripe, your bug lives in Jira, the conversation lives in Slack, the metric lives in Amplitude. The truth lives *between* them — and no single tool can see across the gap. Atmos resolves all eighteen sources into one graph where the same customer, version, and service appear once. The connection isn't a link you click. It's the substrate the whole answer stands on.

> 🖼 Visual: ten scattered tool logos collapsing into one graph node — the same Entity, resolved once.

---

## Where we're honest about the edges

Beliefs are only worth something if we tell you where the product is still catching up to them.

- **Meetings.** A recorded meeting linked to an Initiative surfaces its reporter, owner, and attendees so you can add the right people. _Note: auto-inviting the Initiative's owner as a guest is on the roadmap — today it's a manual add._
- **Reports.** The Reports view is built and premium. _Note: automatic synthesis of a report from an Initiative is the next step._
- **Teammate ranking.** When Atmos suggests who should build something, the score reads role-fit plus real current workload and availability. _Note: past-work-history weighting sharpens as your workspace accrues history — a fresh workspace has none yet._
- **Docs.** In-app Help and shortcuts are live. _Note: the full documentation library is being written._

We'd rather you know the edges than discover them.

---

## The ethos

We didn't build a tool that sounds smart. We built one that can prove it — and admit when it can't.

---

## Get started

See the beliefs in the product, not the pitch.

**[ Explore the Company Brain ]**  **[ Read a real Case file ]**  **[ Book a walkthrough ]**

_Every number has a receipt. Nothing is invented._


---

# Founding team

**Route:** /team  ·  **Replaces:** —

> **Hero — Who's building Atmos:** The team tired of guessing at causes.

*We're Product people. We built the tool we always wanted: one that answers "why," with the receipts.*

**[ Meet the team ]**  **[ See open roles ]**

---

## Why we built Atmos

We spent years as PMs.

We know the ritual: a metric dips, and you open eight tabs to guess what happened.

Stripe in one window. Amplitude in another. Jira, Slack, Zendesk, GitHub — each holding one shard of the same story.

You stitch it together by hand. You form a theory. You ship a fix. You hope.

We got tired of hoping.

So we built a system that resolves every tool into one graph, investigates the question for you, and returns a cited root-cause **Case file** — not another dashboard to interpret.

Every number carries a receipt. Nothing is invented. That rule came first, and everything else was built around it.

The finding doesn't stop at an answer. It becomes an **Initiative** your team runs and measures — from problem statement to a locked **Tracking metric** you watch grow after you ship.

That's the product. This is the team behind it.

> 🖼 Visual: A warm, candid group photo of the founding team — or, until real photos are ready, four framed placeholder tiles in the workspace's paper-and-orange palette.

---

## The founders

_[placeholder] — replace each card below with a real name, role, headshot, two-line bio, and LinkedIn URL. The structure is fixed; only fill the bracketed values._

### **[Founder Name — placeholder]**

> 🖼 Visual: headshot

*[Role — e.g. CEO — placeholder]*

- [Two-line bio — placeholder. Line one: what they did before Atmos and why it matters here.]
- [Line two: the part of the product they obsess over — the Company Brain, the Investigator, the Initiative Engine, or the craft of the workspace.]

[LinkedIn — placeholder]

---

### **[Founder Name — placeholder]**

> 🖼 Visual: headshot

*[Role — e.g. CTO — placeholder]*

- [Two-line bio — placeholder. Line one: their background in graphs, ML, or systems — and the anti-hallucination rule they refuse to bend.]
- [Line two: what they built here — the provenance-locked graph, the deterministic jury, the reasoning engine.]

[LinkedIn — placeholder]

---

### **[Founder Name — placeholder]**

> 🖼 Visual: headshot

*[Role — e.g. Head of Product — placeholder]*

- [Two-line bio — placeholder. Line one: the product surfaces they've shipped and the PMs they've been in the trenches with.]
- [Line two: what they own at Atmos — the five-phase spine, Identify → Validate → Decide → Act → Measure.]

[LinkedIn — placeholder]

---

### **[Founder Name — placeholder]**

> 🖼 Visual: headshot

*[Role — e.g. Head of Design — placeholder]*

- [Two-line bio — placeholder. Line one: the interfaces they've made feel calm and fast.]
- [Line two: what they care about here — one orange accent, honest states, and a graph you actually want to explore.]

[LinkedIn — placeholder]

_Note: These are placeholder cards. Every bracketed value is meant to be replaced with real details before this page ships._

---

## What we believe

The principles that show up in every screen.

- **Every fact has a receipt.** If we can't point to the source span, the signal ID, and which check passed, it doesn't go in the graph.
- **Causality is earned, not stored.** We hold grounded facts. "X caused Y" is derived fresh at query time — with evidence and counter-evidence attached.
- **Same question, same answer.** Seed-locked jury, cached hypotheses, reproducible scores. The product is honest when it's stable.
- **It says "I don't know."** No evidence means we tell you so. We'd rather be trusted than impressive.
- **One accent, one idea.** The single orange highlight is the one thing that matters on a view. Calm beats busy.

---

## We're hiring

We're a small team building something large.

If you've ever wanted to fix the "eight tabs and a hunch" problem for every PM, we should talk.

We hire people who care about grounded systems, clean interfaces, and the truth of a number.

**[ See open roles — placeholder careers link ]**

_Note: The careers link above is a placeholder. Replace it with the real jobs URL (or an email like careers@atmosphor.com — [placeholder]) before this page goes live._

---

## Get started

You don't have to meet us to see what we made.

- **Try it** — connect your first integration and ask "why."  **[ Start free ]**
- **See the product** — walk the pillars, from Company Brain to Launches.  **[ Take the tour ]**
- **Work with us** — [placeholder careers link].  **[ See open roles ]**

*Built by PMs, for PMs. Every answer has a receipt.*


---

# Security & Compliance

**Route:** /security  ·  **Replaces:** —

> **Hero — Trust by design:** Every fact has a receipt. Nothing is invented.

*Atmos is built so the AI can't make things up — grounded facts in, causality derived at query time, every number traceable to its source. Here's exactly how.*

**[ Talk to us about your security review ]**  **[ Read the trust architecture ]**

---

## Why this page exists

Most AI tools ask you to trust the output.

Atmos asks you to check it.

Every claim carries provenance. Every number returns its recipe. Every answer is the same tomorrow as it was today. Security isn't a settings tab we bolted on — it's the architecture the whole product is built from.

> 🖼 Visual: A single answer card with a small "receipt" tag anchored to it — a thin line connecting the claim to a source span, a confidence score, and the check that passed.

---

## 1. The anti-hallucination firewall

The core design decision: **the graph stores only grounded facts. It never stores a conclusion.**

Every node and edge in the Company Brain carries a receipt — the exact source span it came from, a confidence score, and which check passed to let it in. Nothing enters without one.

### Facts in. Causality out.

"X caused Y" is never written to the graph. The data rarely says it literally, so we don't store it as if it did.

Instead, causality is **derived fresh at query time** — the Investigator proposes it as an evidence-backed hypothesis, attaches the chain that supports it, and shows the counter-evidence. A hypothesis with a receipt, not a fact you can't check.

- **Stored:** a **Signal** resolved to an **Entity** (`v2.2.1`), an error spike that is `TEMPORAL_NEAR` a deploy — grounded, dated, cited.
- **Not stored:** "the deploy caused the spike" — that's a conclusion, so it's computed when you ask, not baked in.

### Every number returns its recipe

Ask for a count and you don't get a bare number. You get the number and the exact filter that produced it — the integrations, the streams, the outcome, the SQL shape, a sample of matched rows. No silent transforms. No quiet truncation.

```
count = 56  ·  PromoValidationError
source     = sentry
window      = 2026-05-31 → 2026-06-07 (deploy-anchored)
filter      = integration:"sentry" AND event_name:"PromoValidationError"
matched     = 56 rows  ·  showing 5
```

If the recipe doesn't add up, you'll see it. That's the point.

### The closed-menu metric lock

When an investigation derives a **Tracking metric**, the AI can't invent one.

It picks only from a closed menu of real events the field index actually discovered. The numerator and denominator sum grounded values only. Off-menu picks fall back to a deterministic, grounded default. The model chooses the metric — it cannot fabricate the math.

### The confidence gate

Before an answer returns, an NLI (natural-language inference) gate checks the root-cause sentence against the retrieved evidence.

If the causal claim isn't verbatim-entailed by the evidence, its confidence is **capped at "medium."** No wishful "high." No run-to-run flip between confident and unsure.

### It says "I don't know"

Zero grounded evidence returns an honest "I have no evidence" — not a plausible-sounding guess.

Off-domain and nonsense questions get a refusal, not a fabrication. Name a single tool in your question and the investigation stays anchored to that tool — a GitHub question won't wander off to GitLab.

> 🖼 Visual: Side-by-side — left, a confident answer with a green receipt; right, an honest "I have no evidence for this" card. Same product, both are correct behavior.

---

## 2. Determinism — same question, same answer

An AmI that gives a different answer every time it's asked isn't an analyst. It's a slot machine.

Atmos is engineered to be reproducible end-to-end. Ask the same question over the same data and you get the same answer.

- **Seed-locked jury** — the node-jury runs at temperature 0 with a fixed seed on every vote. Byte-identical across runs.
- **Cached hypotheses, keyed to data** — preliminary hypotheses cache on the question plus a signature of the graph. New data changes the signature and regenerates; unchanged data reuses the exact same input.
- **Reproducible scores** — the deterministic relevance scorer produces the same cosine, the same survivors, the same frontier.
- **Cached lookups** — a repeated count returns the same recipe and the same number.

The result: the route, the confidence, the primary hypothesis, and the survivor set are stable run to run. Only minor prose wording carries any variance.

> Note: The reasoning models are hosted; on rare, genuinely ambiguous turns a routing decision can flip. A per-conversation decision cache makes it deterministic within a conversation. We chose full-strength reasoning over hardcoded keyword rules — and were honest with ourselves about the trade-off.

---

## 3. Data isolation — a wall, not a filter

Isolation in Atmos isn't a `WHERE workspace_id = ?` you have to remember to write everywhere. It's structural.

### Every workspace is its own pair of databases

When a workspace is created, it gets its own knowledge-graph database and its own operational database — cloned blank from the schema, with no data and no cross-links to any other workspace.

- A **Signal** written in Workspace A does not exist in Workspace B.
- Memory, chat, initiatives, and the graph all live in the active workspace's own databases.
- A fresh workspace starts genuinely empty — verified, not assumed.

### Membership is re-checked on every request

The active workspace is bound per request from your session. Every data request re-checks your current membership before it touches a database — so a revoked seat loses access immediately, not at next login.

An authenticated user with no active workspace **fails closed**: data routes are refused, not quietly served from a shared default.

- **The one shared thing:** Integrations. Connect a tool once and it shows connected across every workspace you belong to — the connection is shared, the *data it syncs* is not.

> 🖼 Visual: Two workspace tiles side by side, each with its own sealed database pair; a single "Integrations" chip bridges them, everything else walled off.

---

## 4. Encryption & authentication

Security at the login, in the cookie, and at rest.

### Passwords

- Hashed with **Argon2id** — the modern, memory-hard standard.
- A timing-equalizer runs on the user-not-found path, so login can't be used to probe which emails exist.
- Login and password-reset responses are generic — no account enumeration.

### Sessions

- A session is an **opaque token** in an **HttpOnly, Secure, SameSite** cookie — never readable by page scripts.
- The database stores only the **SHA-256 hash** of the token. A database read can't reconstruct a live session.
- Sessions are instantly revocable. Password reset or change revokes every active session.

### At rest

- **AES-256-GCM** encrypts integration credentials and stored chat content.
- Reset and email-change tokens are single-use, time-boxed, and hashed at rest.

### Google Sign-In

- OAuth 2.0 **Authorization Code + PKCE** with **OIDC** verification — hardened against code interception and token substitution.

> Note: Pre-production hardening (strict-mode cookies, reset tokens out of the URL, a shared-store rate limiter) is tracked and enabled for production deployments.

```
password    argon2id
session      opaque token · sha-256 at rest · HttpOnly · Secure · SameSite
at rest      aes-256-gcm  (credentials + chat)
sso          oauth2 authorization-code + pkce + oidc
```

---

## 5. Roles & permissions

Five roles, one editable matrix. Access is granted, not assumed.

| Role | Default posture |
|---|---|
| **Owner** | Full control. Always all permissions — locked. |
| **Admin** | Manage members, roles, workspace, integrations. |
| **Manager** | Run and manage the work; view and export data. |
| **Engineer** | Do the work; run investigations. Default for a joiner. |
| **Viewer** | Read-only. |

Permissions map to a nine-key catalog — manage members, manage roles, manage workspace, billing, integrations, view data, export data, manage products, run investigations.

The **Owner** can change any member's role and toggle any role's permissions. The matrix override persists per workspace. The Owner role itself is locked to all permissions, so a workspace can never lock its owner out.

> Note: The permission model is defined and Owner-manageable today. Per-feature enforcement of every key is the next layer — the model is the foundation it builds on.

---

## 6. Audit — who did what, and when

Two independent trails. One for the workspace. One for the platform.

### Activity log (per workspace)

An immutable, timestamped feed of every important action in your workspace — chat questions, investigations started, integrations connected or purged, brain runs, role changes, member removals, logins.

- Attributed to a real person, with their real avatar.
- Searchable, category-filterable, day-grouped.
- Written fire-and-forget on a background thread — zero added latency on your hot paths.

### Admin audit trail (platform)

The **Admin Control Center** is a separate back-office app with its own 6-role RBAC. Every platform-level action — plan changes, discounts, rate-limit overrides, bans, deletions — is recorded to an append-only admin audit with actor, target, a before/after diff, reason, IP, and user agent.

- A non-super admin cannot act on another admin.
- Billing actions can't be self-dealt.
- Impersonation is a one-time, audited, magic-link flow.

> 🖼 Visual: A day-grouped activity feed — real avatars, brand logos on integration events, a relative timestamp on the right, one entry expanded to show its before/after diff.

---

## 7. Compliance — our posture, stated honestly

We won't claim a certificate we don't hold. Here's exactly where we are.

**SOC 2**
- The architecture is SOC 2-aligned by design: encryption in transit and at rest, per-workspace isolation, role-based access, and full audit trails.
- Type II certification: **[in progress — placeholder]**

**GDPR & data handling**
- Per-workspace isolation, deletion flows, and audit trails support data-subject requests.
- Formal GDPR documentation: **[in progress — placeholder]**

**Data Processing Agreement (DPA)**
- **[available on request — placeholder]**

**Data residency**
- Single-region deployment today.
- Region selection and multi-region residency: **[roadmap — placeholder]**

**Subprocessors**
- A current subprocessor list: **[available on request — placeholder]**

**Penetration testing**
- Independent third-party pen test: **[scheduled — placeholder]**
- Internal adversarial review is continuous — every major surface is put through a multi-agent security review before it ships.

> Note: These markers are honest placeholders, not claims. If you need a specific document, artifact, or timeline for your review, ask — we'll tell you exactly what exists today and what's scheduled.

---

## The trust principles, in one place

- **Every number has a receipt** — exact filter recipe, the query, a sample of matched rows. No silent transforms.
- **Facts stored once; causality derived, never baked in.**
- **A closed-menu grounding lock** — a metric can only pick from real, discovered events.
- **Confidence is honest and stable** — the NLI gate caps unentailed causal claims at medium.
- **Same question, same answer** — seed-locked jury, cached hypotheses, reproducible scores.
- **It says "I don't know"** when there's no evidence.
- **Complete data isolation** — a database pair per workspace, membership re-checked every call.
- **Encrypted where it matters** — Argon2id, hashed opaque sessions, AES-256-GCM at rest, OIDC hardening.
- **Everything audited** — per-workspace activity log, separate immutable admin trail.

> 🖼 Visual: The nine principles as a clean checklist grid, each with a small mono glyph, the single orange accent on "Every number has a receipt."

---

## Get started

**Bring your security team.** We'll walk you through the architecture, the isolation model, and exactly what compliance artifacts exist today versus what's scheduled.

**[ Talk to us about your security review ]**  **[ Request the DPA & subprocessor list ]**  **[ Read the trust architecture ]**

*Every fact has a receipt. Nothing is invented. Ask us to prove it.*


---

# Pricing

**Route:** /pricing  ·  **Replaces:** —

> **Hero — Simple, metered, honest:** Start free. Scale when it's working.

_Four tiers built on what you actually use — seats, connected integrations, signals, and storage. No per-answer fees. No surprise math._

**[ Start free ]**  **[ Talk to sales ]**

> 🖼 Visual: The four-tier lineup as clean cards on a warm-paper background — Free, Team, Business (with a single orange "Most popular" ribbon), Enterprise — each card topped by its price in IBM Plex Mono.

---

## The lineup

> Note: Prices below are illustrative placeholders. Final per-seat pricing is set at launch — the tiers, metering, and inclusions are real.

### **Free** — `$0`

_For the PM trying Atmos on one real problem._

- 1 workspace
- Connect up to **3** integrations
- **1,000** signals in your Company Brain
- The Investigator + Chat, Data Lookup, and Web Search lanes
- Community support

**[ Start free ]**

### **Team** — `$— per seat / mo`

_For a product squad running initiatives together._

- Up to **3** workspaces
- Connect up to **8** integrations
- **50,000** signals
- Everything in Free **+** the full Initiative Engine (Identify → Validate → Decide → Act → Measure), Pages, and Live Chat
- Email support

**[ Start Team ]**

### **Business** — `$— per seat / mo`  ·  **Most popular**

_For a product org that ships on evidence and measures every outcome._

- Up to **10** workspaces
- Connect **all 18** integrations
- **500,000** signals
- Everything in Team **+** Virtual Meet (recorded meetings → initiative signals), Launches, the Reports view, and Deep Investigation at full depth
- Priority support

**[ Choose Business ]**

### **Enterprise** — `Custom`

_For companies that need scale, control, and terms in writing._

- Unlimited workspaces
- All 18 integrations, higher rate limits
- **Custom** signal budget + storage
- Everything in Business **+** the Admin Control Center, SSO/OIDC, audit exports, and self-host options
- Dedicated support + SLA

**[ Talk to sales ]**

> 🖼 Visual: A subtle escalation bar under the four cards showing signal budget growing 1K → 50K → 500K → Custom in mono.

---

## How metering works

You're billed on four real dimensions. Every one is measured, shown live in **Settings → Plan & usage**, and carries the same receipt discipline as the rest of Atmos — the number you're charged on is the number you can inspect.

### **Seats**

Each person in a workspace is one seat. Free is single-seat; Team and Business are per-seat; Enterprise is negotiated.

### **Connected integrations**

The count of live SaaS sources feeding your Company Brain. Connect a tool once and it's shared across every workspace you own — you don't pay for the same Stripe connection twice.

### **Signals**

Your signal budget is the number of clean, deduped records in your Company Brain. A signal is one atomic unit of evidence — a Jira issue, a Stripe charge, a Slack message — *after* dedup and entity resolution. Duplicates don't count against you.

### **Storage**

A virtual file registry — metadata, source pointers, and previews. Atmos never stores your original bytes inline, so storage stays lean. Your quota scales with your tier.

```
Plan & usage  ·  Business
──────────────────────────────
Seats                 7 / 25
Integrations        14 / 18
Signals        128,540 / 500,000
Storage          2.4 GB / 50 GB
```

> 🖼 Visual: The live usage panel from Settings → Plan & usage — four horizontal meters (Seats, Integrations, Signals, Storage), each with its current/limit in mono, one meter near its cap tinted orange.

---

## Capabilities by tier

Every pillar of Atmos, mapped across the four tiers.

| Capability | Free | Team | Business | Enterprise |
|---|:---:|:---:|:---:|:---:|
| **Company Brain** (Integrations, Data, Graph Explorer) | ● | ● | ● | ● |
| **Investigator** (Chat, Data Lookup, Web Search) | ● | ● | ● | ● |
| **Deep Investigation** (full R0→R11 case files) | Limited | ● | ● | ● |
| **Initiative Engine** (Identify → Measure) | — | ● | ● | ● |
| **Pages** (Notion-grade docs) | — | ● | ● | ● |
| **Live Chat** (channels, DMs, opt-in E2EE) | — | ● | ● | ● |
| **Virtual Meet** (recorded meetings → signals) | — | — | ● | ● |
| **Tickets & Tasks** (Act board, Gantt, My Tasks) | — | ● | ● | ● |
| **Integrations** (of 18 total) | 3 | 8 | 18 | 18 |
| **Reports & Launches** | — | Launches | ● *(Reports: see note)* | ● |
| **Security & Isolation** (per-workspace DBs, Argon2id, audit log) | ● | ● | ● | ● |
| **Admin Control Center + SSO** | — | — | — | ● |

> Note: The Reports view UI is fully built; automatic synthesis of a report from an initiative is the next backend step. Launches (post-ship outcome tracking) is live today.

> 🖼 Visual: The comparison grid rendered as a clean table with filled orange dots for included, a light dash for excluded, and one "Most popular" column highlight on Business.

---

## Questions, answered

### **What is a signal?**

A signal is one clean, deduped record — the atomic unit of evidence in your Company Brain. One Jira issue, one Stripe charge, one Slack message, *after* Atmos removes duplicates and resolves entities. Because your budget counts survivors, not raw payloads, you're never charged for the same thing twice.

### **If I connect a tool once, is it shared across workspaces?**

Yes. Integrations are connected once and shared across every workspace you own. Connect Stripe in one place and it shows as connected everywhere — you don't pay for or re-authenticate the same source per workspace.

### **Is my data isolated?**

Yes — completely. Each workspace runs on its own pair of databases. There is no per-row sharing between workspaces, and membership is re-checked on every request. Your data lives in your workspace and nowhere else.

### **Do you train on my data, or invent answers from it?**

No. Atmos never trains on your data, and it never invents. The graph stores only grounded facts with a source span, a signal ID, a confidence score, and which check passed. Causality is derived fresh at query time — every number returns its exact filter recipe and the query that produced it. If there's no evidence, Atmos says "I don't know."

### **How exactly does metering work?**

Four dimensions: seats (people), connected integrations (live sources), signals (deduped records in your brain), and storage (a metadata-only file registry). All four are metered live and visible in Settings → Plan & usage. You upgrade a tier when you outgrow a limit — nothing meters silently.

### **Can I self-host, or get enterprise terms?**

Yes. Enterprise includes self-host options, SSO/OIDC, higher rate limits, a custom signal and storage budget, audit exports, the Admin Control Center, and terms in writing with an SLA. Talk to sales and we'll scope it to your org.

> 🖼 Visual: A quiet FAQ accordion, one row per question, mono for any inline numbers or IDs.

---

## Get started

**Start free on one real problem. Upgrade when the answers start shipping.**

No credit card to begin. Connect three tools, ask your first "why," and see a cited case file before you decide anything.

**[ Start free ]**  **[ Choose Business ]**  **[ Talk to sales ]**


---

I have everything I need from the master map. Writing the Documentation landing page now.

# Documentation

**Route:** /docs  ·  **Replaces:** —

> **Hero — Documentation:** Everything you need to run Atmos.
>
> _Connect your tools, ask your first "why," and ship a measured initiative. Start with the five-minute Quickstart, then go deep by area._

**[ Start the Quickstart ]**  **[ Browse by area ]**

> 🖼 Visual: A calm two-column docs shell — a left navigation tree (Getting started, Integrations, The Company Brain, The Investigator, Initiatives, Workspace, Security, API) and a right reading pane with a Quickstart article open. Single orange accent on the active nav item.

> _Note: Atmos is deep, and the full documentation library is still being written. The Quickstart, concepts glossary, and area map below are live starting points. Sections marked "Coming soon" are on the way._

---

## Quickstart

From zero to a shipped, measured initiative — in five steps.

Each step links to a fuller guide. Do them in order the first time; after that, jump anywhere.

### 1. Connect a tool

Pick a source and connect it. Stripe, GitHub, Jira, Zendesk, Amplitude, Slack — 18 in all.

- Enter credentials, run **Test** for one real authenticated call, then **Sync**.
- Choose exactly which fields land in your graph with the recursive field selector.
- A tool connected once shows connected across every workspace.

**[ Read: Connect your first integration → ]**

### 2. Run the Company Brain

Turn raw payloads into a graph you can query.

- The write path deduplicates, cleans, embeds, resolves entities, and discovers topics.
- Signals become Entities; Entities become Topics; nothing is invented along the way.
- Watch it in the data-flow walkthrough — one real signal, raw payload to graph node.

**[ Read: Run the brain → ]**

### 3. Ask your first "why"

Open Chat and ask a plain-language question.

- Type `Why are checkouts dropping?` and press send.
- The Investigator decomposes it, scopes to topics, and streams its reasoning live.
- You get a **Case file** — cited root cause, competing hypotheses, measured impact.

**[ Read: Ask the Investigator → ]**

### 4. Generate an initiative

Turn the finding into a plan your team can run.

- From a finished investigation, click **Generate initiative**.
- Atmos builds an **Initiative IN-n** seeded entirely from real investigation output.
- It arrives in **Identify** with a problem statement, signal clusters, and default solutions.

**[ Read: From investigation to initiative → ]**

### 5. Ship & measure

Run the work, lock the metric, watch it grow.

- Solutions decompose into **Tasks (IN-n-T1)** on a board that auto-schedules.
- Lock the derived **Tracking metric** as your **Baseline** in Measure.
- Take readings; the metric flows into **Launches** as a tracked outcome.

**[ Read: Act & Measure → ]**

```
Quickstart path:  Connect  →  Run brain  →  Ask why  →  Generate IN-n  →  Ship & Measure
```

---

## Docs by area

The full map of Atmos. Start where your work is.

### Getting started

**Getting started**
- Sign in, create or join a workspace, and take the tour.
- Your first connection, your first question, your first initiative.
- _Coming soon._

### The Company Brain

**Integrations & sync**
- Connect, test, field-select, sync, disconnect, and purge 18 sources.
- The recursive field tree — fill-rate bars, ID/cursor/doc badges, tri-state selection.
- _Coming soon._

**The Company Brain**
- How Signals, Entities, and Topics are built and linked.
- The Graph Explorer, the Data browser, and the data-flow walkthrough.
- _Coming soon._

### The Investigator

**The Investigator**
- The eleven-stage reasoning engine, R0 through R11.
- Case files, measured impact, and the derived Tracking metric.
- The lanes: Chat, Data Lookup, Deep Investigation, Web Search, Agent.
- _Coming soon._

### The Initiative Engine

**Initiatives & the 5-phase workflow**
- Identify → Validate → Decide → Act → Measure, end to end.
- Hypothesis cards, the correlation ledger, the solution ledger, the task board.
- Jira-style IDs: IN-n, IN-n-H1, IN-n-S1, IN-n-T1.
- _Coming soon._

**Tickets & scheduling**
- The Act board, the three flow state machines, and the AI task decomposer.
- The Gantt engine — capacity, dependencies, committed dates, git auto-transitions.
- _Coming soon._

### The Connected Workspace

**Pages**
- Notion-grade docs: 20+ block types, inline databases, subpages, live initiative blocks.
- Tag a page to an initiative and watch it route into the right phase.
- _Coming soon._

**Live Chat**
- Workspace-as-server: channels, DMs, threads, reactions, mentions, opt-in E2EE.
- Tag a message to an initiative as a scored, classified signal.
- _Coming soon._

**Virtual Meet**
- LiveKit video rooms with in-browser transcription.
- Meetings that finalize into initiative signals and transcript pages.
- _Coming soon._

**External scraping**
- The confirm-first conversational scrape — it reverse-prompts settings before it runs.
- Quality URL gathering and live status widgets, all in Chat.
- _Coming soon._

### Trust, security & administration

**Security & data**
- Per-workspace database isolation, encrypted credentials and chat, the provenance firewall.
- What's stored, what's derived, and why every number carries a receipt.
- _Coming soon._

**Admin & billing**
- The Admin Control Center: users, plans, discounts, rate limits, audit.
- Plans, seats, and real usage metering.
- _Coming soon._

**API**
- Programmatic access to your graph, investigations, and initiatives.
- _Roadmap. Not yet available._

> 🖼 Visual: A responsive card grid of the areas above, grouped by pillar. Live sections show a small "Read" arrow; "Coming soon" and "Roadmap" cards are muted with a quiet status tag in mono.

---

## Concepts glossary

The product vocabulary. Learn these ten words and Atmos reads like plain English.

- **Signal** — One clean, deduplicated record from a connected tool. The atomic unit of evidence.
- **Entity** — A resolved real-world thing — a customer, a version, a service — that appears exactly once across every tool.
- **Topic** — An ML-discovered cluster of related signals, organized umbrella → subtopic. How the AI scopes a question without reading everything.
- **Initiative** — A structured plan built from a finding, carrying the Jira-style ID `IN-n` and moving through five phases.
- **Hypothesis** — A confidence-scored explanation inside an initiative, ID `IN-n-H1`. You pin the leading one.
- **Solution** — A proposed fix, ID `IN-n-S1`. AI-drafted from the root cause, or signal-born from a doc, chat, or meeting.
- **Task** — A unit of work, ID `IN-n-T1`. Decomposed from the chosen solution, typed and scheduled on the board.
- **Tracking metric** — The North-Star number derived at the moment of diagnosis. It carries its full formula and receipt.
- **Baseline** — The metric's value at investigation time, frozen. What you measure growth against after you ship.
- **Launch** — A tracked outcome. A locked metric flowing into the Launches view as improving, regressing, or awaiting.
- **Lane** — How a chat turn is handled: Chat, Data Lookup, Deep Investigation, Web Search, or Agent.

```
The through-line, in vocabulary:
  Signal → Entity → Topic → Investigation → Case file
  → Initiative IN-n → Hypothesis IN-n-H1 → Solution IN-n-S1 → Task IN-n-T1
  → Tracking metric → Baseline → Launch
```

> 🖼 Visual: A single horizontal spine diagram tracing the vocabulary above left-to-right, each term a clickable chip that jumps to its glossary entry. IDs rendered in IBM Plex Mono.

---

## Help & support

Stuck, or found something that doesn't match the docs?

- **In-app help** — Open the Help & docs section from the sidebar for shortcuts and the growing in-app library.
- **Support** — Reach the team from your workspace. _Direct support channels are being set up; details land here soon._
- **Activity & receipts** — Every action is logged in your workspace Activity log, and every number in Atmos returns its exact filter recipe — so you can always trace what happened.

> _Note: The Help center and support routing are in progress. This page is the front door; the shelves are still filling up._

---

## Get started

You've read enough. Go connect a tool.

**[ Start the Quickstart ]**  **[ Open Chat and ask why ]**  **[ Browse integrations ]**

_Five steps from a connected tool to a shipped, measured initiative. Begin at step one._


---

# Book a demo

**Route:** /book-a-demo  ·  **Replaces:** —

> **Hero — Book a demo:** See Atmos on your own stack.

*A 30-minute guided walkthrough. We connect a tool, run a real "why" investigation on your data, and watch the finding become an initiative — end to end.*

**[ Request my demo ]**  **[ Start free instead ]**

> 🖼 Visual: Split screen — a calm Atmos chat mid-investigation on the left (a live stage timeline streaming), and a friendly product specialist on the right. One orange accent on the "Ask why" input.

---

## What you'll see

Thirty minutes. Your data, not a canned sandbox. We build to the moment where a question becomes a plan you could actually run on Monday.

**Watch the brain build.**
- We connect one of your tools — Stripe, GitHub, Jira, Zendesk, Amplitude — and sync a slice.
- Your scattered records resolve into Signals, Entities, and Topics in one graph.
- You'll see a real signal's journey: raw payload → dedup → embed → route → extract → verify → land as a graph node.

**Ask "why" — and get a cited answer.**
- We run a live Deep Investigation on your own data.
- You watch the reasoning stream stage by stage: decompose → scope → recall → jury → debate → cited root-cause Case file.
- Every claim carries a receipt — the exact source span, the confidence, the check that passed.

> 🖼 Visual: A Case file card — root cause headline, three ranked hypotheses (IN-4-H1, IN-4-H2, IN-4-H3), a measured-impact line, and a "Tracking metric" chip with its formula visible.

**Turn the finding into an Initiative.**
- One click generates an Initiative (IN-n) from the investigation — problem statement, signal clusters, and default solutions, all seeded from grounded data.
- We walk the five phases: Identify → Validate → Decide → Act → Measure.
- You'll see hypotheses (IN-n-H1), solutions (IN-n-S1), and an auto-decomposed task board (IN-n-T1) with a scheduling engine that reads capacity, dependencies, and committed dates.
- We show best-person scheduling — how Atmos ranks who should take a task.

> Note: Teammate ranking today scores role-fit plus real current workload and availability. Past-work-history weighting sharpens as your workspace accrues history — a fresh workspace has none yet.

**See the connected surfaces.**
- Pages, Live Chat, Calendar, and Meetings all route back to the initiative.
- Tag a page or a message to an initiative and watch Atmos correlate, classify, and file it into the right phase automatically.
- A recorded meeting's transcript becomes an initiative signal and a summary page.

> Note: A meeting surfaces the initiative's reporter, owner, and attendees for a quick manual add. Auto-inviting the owner as a guest is on the roadmap.

**Understand security & isolation.**
- Every workspace is its own pair of databases — complete data isolation, membership re-checked on every call.
- Argon2id passwords, opaque hashed sessions, AES-256-GCM on credentials and chat.
- A full activity audit trail, a 5-role permission model, and a separate admin control center.

```
receipt · every count you see
  filter:  integration = "stripe" AND status = "failed"
  window:  2026-06-01 → 2026-06-30
  matched: 217 rows   (sample shown on request)
```

---

## The form

Tell us a little, and we'll tailor the walkthrough to what you're actually trying to figure out. Five fields — under a minute.

> 🖼 Visual: A clean, single-column form. Labels in sentence case, generous spacing, one orange "Request my demo" button. A small lock glyph and "We never share your data" beneath it.

**Request a walkthrough**

- **Work email** — `you@company.com`
- **Company** — `Your company`
- **Team size** — `Just me` · `2–10` · `11–50` · `51–200` · `200+`
- **Tools you use** — `Select the sources you'd want connected — Stripe, GitHub, Jira, Zendesk, Amplitude, Slack, and more`
- **What are you trying to figure out?** — `e.g. "Why are checkouts dropping this month?" — we'll run this one live.`

**[ Request my demo ]**

*By requesting a demo you agree to be contacted about Atmos. No spam, no obligation.*

---

## Who it's for

- **Product Managers** tired of pivoting through dashboards to guess at causes.
- **PM and product-ops leads** who want one connected surface instead of eighteen silos.
- **Founders and heads of product** who need a finding to become a shipped, measured outcome — with a paper trail.

Bring a real question. The sharper it is, the better the walkthrough.

## What happens next

- You send the form. That's the whole ask.
- **We'll reach out within one business day** to schedule a 30-minute session at a time that works for you.
- Before the call, we prep a walkthrough around your tools and your question.
- On the call: we connect, we investigate, we build the initiative — live.
- After: you keep the workspace if you'd like to explore on your own.

No sales script. No credit card. Just your data, answering back.

---

## Prefer to explore first?

You don't have to wait for a call. Connect a tool, ask your first "why," and see a cited answer in minutes.

**[ Start free → ]**

*Note: Pricing shown across the site is illustrative. We'll confirm the right plan for your team on the call.*

---

## Get started

Your data already knows why. Let us show you how to ask it.

**[ Request my demo ]**  **[ Start free ]**

> 🖼 Visual: A quiet closing band — the Atmos "Ask why. Get a cited answer." lockup, the single orange accent on "why," and a reassuring line: "30 minutes. Your stack. Real answers."


---

# Contact

**Route:** /contact  ·  **Replaces:** —

> **Hero — We're listening:** Talk to us.
>
> _One inbox for every question — sales, support, security, or a simple hello. Pick the route below and we'll take it from there._

**[ Book a demo ]**  **[ Email hello ]**

> 🖼 Visual: A calm, editorial split hero. Left: the headline in the serif display face. Right: a single orange envelope glyph resolving into a small grid of route dots. Warm paper background, one orange accent.

---

## Choose the right door

Six routes, one team. Send us a line and you'll reach the people who own that answer.

> 🖼 Visual: A responsive 2×3 card grid. Each card = a mono email label, a one-line description, and a subtle route icon. The Sales card carries the single orange accent.

**General**
- For anything that doesn't fit a box below — questions, ideas, feedback, or just to say hi.
- `hello@atmos.com` _[placeholder]_

**Sales / demo**
- Want to see Atmos on your own tools? Talk to us about a walkthrough, a pilot, or pricing for your team.
- `sales@atmos.com` _[placeholder]_

**Support**
- Already using Atmos and hit a snag? Reach the team that keeps your workspace running.
- `support@atmos.com` _[placeholder]_

**Security**
- Report a vulnerability, ask about our isolation model, or request security documentation.
- `security@atmos.com` _[placeholder]_

**Press**
- Media, analysts, and speaking requests. We'll connect you with the right person.
- `press@atmos.com` _[placeholder]_

**Careers**
- Building an AI-native product-operations platform. If that's your kind of problem, come find us.
- `careers@atmos.com` _[placeholder]_

> Note: Every email address on this page is a placeholder. Replace each one with your real published inbox before launch.

---

## See it on your own data

The fastest way to understand Atmos is to watch it investigate. Ask "why," and get a cited answer — not a dashboard.

- Connect your tools into one queryable Company Brain.
- Run a live investigation with a stage-by-stage timeline.
- Turn the finding into a structured Initiative your team runs and measures.

**[ Book a demo → /demo ]**

> 🖼 Visual: A slim horizontal band. On the left, a mono line of a live investigation timeline (R0 → R11 stages ticking green). On the right, the demo CTA. One orange accent on the button.

---

## Find us

### Office / mailing address

```
ATMOS  [placeholder]
123 Placeholder Street, Suite 000  [placeholder]
Placeholder City, ST 00000  [placeholder]
Country  [placeholder]
```

> Note: This address is a placeholder. Replace it with your registered business address before launch.

### Follow along

- **X / Twitter** — `@atmos` _[placeholder]_
- **LinkedIn** — `/company/atmos` _[placeholder]_
- **GitHub** — `/atmos` _[placeholder]_
- **YouTube** — `/@atmos` _[placeholder]_

> Note: All social handles above are placeholders. Swap in your real profiles before launch.

> 🖼 Visual: A quiet footer-style block — a small map pin over a muted paper texture on the left, the four social glyphs in a monochrome row on the right.

---

## When you'll hear back

We read every message and route it to the person who owns the answer.

- **General & Sales** — a business day or two.
- **Support** — same business day for active workspaces.
- **Security** — prioritized; we acknowledge quickly and follow up with detail.

> Note: These response times are illustrative placeholders, not a service commitment. Set your real, supportable targets before publishing this page.

---

## Get started

You don't have to email to begin. Start free, connect a tool, and ask your first "why."

**[ Start free → /signup ]**  **[ Book a demo → /demo ]**

- Every number carries a receipt. Nothing is invented.
- Complete per-workspace isolation from the first login.
- No dashboards to pivot through — just answers.

> 🖼 Visual: A closing full-width band on warm paper. The line "Ask why. Get a cited answer." set large in the serif face, the two CTAs centered beneath it, a single orange underline on "why."
