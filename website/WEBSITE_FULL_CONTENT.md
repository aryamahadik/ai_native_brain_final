# Atmos Website — Full Content (every word, every page)

> **What this is.** The COMPLETE text of the Atmos marketing site — every heading,
> subhead, body line, card, flow, receipt, list item, button label, and visual caption,
> in reading order, page by page. Hand this to a designer or to Claude to redesign the
> site with the real copy in hand — nothing is summarized, nothing is lost. Structural
> map (order/components/where-each-concept-lives) is in `WEBSITE_CONTENT_MAP.md`; the
> naming + voice + honesty rationale is in `CONTENT_STRATEGY.md`.
>
> **Legend:** `## H` = section headline · `### H` = sub-headline · `#### H` = small heading
> · *italic* = lede/subhead copy · **[ ... ]** = a button · → *...* = an inline text link
> · `code` = kicker/eyebrow, ID chip, pill, or phase-track step · fenced block = a mono
> "receipt" · flow bullets read **Source → Becomes → Lands** with a Built/Partial badge ·
> `🖼 Visual placeholder` = the image/animation slot (you supply the visual).

---

## Global chrome (identical on every page — shown once)

**Top nav (sticky):** `● Atmos` (logo → home) · How it works · Initiatives · Workspace ·
Security · Pricing · [theme toggle] · **[ Sign in ]** · **[ Get started ]**

**Mobile menu (hamburger):** How it works · Initiatives · Workspace · Security · Pricing
· **[ Get started ]**

**Footer:**
- Brand: `● Atmos` — *The company brain for product teams. Ask why, get a cited answer, and ship the fix.*
- **Product** — How it works · Initiatives · Workspace · Reports & Launches · Integrations
- **Platform** — Security · Trust & provenance · Pricing · Status
- **Company** — About · Careers · Blog · Contact
- **Get started** — Start free · Book a demo · Sign in
- Bottom bar: `© 2026 Atmos. All rights reserved.` · signature: *Grounded in your data · Nothing invented*

**Design tokens:** warm-paper ground `#f4f6f8` · ONE orange accent `#ff6300` · near-black
ink `#1b1815` · Inter (voice) + IBM Plex Mono (numbers/IDs/formulas) · light + dark.



---

# 1. Home — `index.html`

**Page title:** Atmos — Ask why. Get a cited answer.  
**Nav active:** brand (logo)  
**Meta description:** Atmos connects the 18 tools your product team already uses into one company brain — then puts an AI investigator on top that finds the root cause, shows its evidence, and turns it into a plan you ship.

### ▸ HERO

**The company brain for product teams**  
## Ask why. Get a cited answer.

Atmos connects the 18 tools your team already uses into one company brain — then puts an AI investigator on top that finds the root cause, shows its evidence, and turns it into the plan you ship.

**[ Start free ]**  
**[ See how it works → ]**  
No credit card · Connect a tool in minutes · Every answer carries a receipt

> 🖼 **Visual placeholder:** visual: the investigator answering "why are checkouts dropping?" — live reasoning timeline + cited case file

### ▸ TRUST STRIP

**One graph across every tool your product runs on**  
Jira · Linear · GitHub · GitLab · Zendesk · Intercom · Slack · Teams · Notion · Confluence · Figma · Drive · Stripe · Amplitude · Mixpanel · PostHog · Sentry · Datadog

### ▸ THE PROBLEM → THE IDEA

**Why Atmos**  
## You have every tool. You still can't answer "why."

*Your evidence is scattered across eighteen products that don't talk to each other. So when a number moves, you pivot through dashboards and guess. Atmos ends the guessing — it holds all of it in one graph and reasons over it for you.*

### ▸ PILLAR 1 — THE COMPANY BRAIN

**The Company Brain**  
## Every tool you use, resolved into one graph.

*Atmos ingests Stripe, GitHub, Jira, Zendesk, Amplitude, Slack and a dozen more, then cleans and links them into a single knowledge graph — the same customer, the same version, the same bug appearing once, no matter how many tools touched it.*

- Signals — every record from every tool, deduplicated into one clean, traceable unit of evidence.
- Entities — cross-tool resolution collapses "Acme Corp" in Stripe and "acme.com" in Zendesk into one node.
- Topics — the graph discovers what belongs together and organizes it into an umbrella → subtopic hierarchy.
→ *How the brain is built*  

> 🖼 **Visual placeholder:** visual: force-directed knowledge graph, colored by integration & entity type

### ▸ PILLAR 2 — THE INVESTIGATOR

**The Investigator**  
## Ask a question. Watch it investigate.

*Type "why are checkouts dropping?" in plain language. Atmos decomposes the question, scopes to the right part of the graph, weighs competing theories through a deterministic jury, and returns a root-cause case file — with citations, measured impact, and honest confidence.*

**Deep investigation**  
The full root-cause pipeline, streamed as a live reasoning timeline.

**Data lookup**  
A fresh number or slice — every count carrying its exact recipe.

**Web search**  
Current external facts with ranked sources and inline citations.

**Agentic chat**  
Chains graph, web, and visualization tools in a single turn.

→ *Inside an investigation*  

> 🖼 **Visual placeholder:** visual: R0→R11 reasoning timeline building live, then the cited case file

### ▸ THE SPINE — 5 PHASES

**The Initiative Engine**  
## From "why is this happening" to "here's what shipped."

*A finding doesn't die in a chat window. One click turns it into a structured initiative that moves through five phases — carrying its evidence the whole way.*

`Identify → Validate → Decide → Act → Measure`

`01` 
**Identify** 
*What's happening?*
- A written problem statement from the investigation
- Signal clusters — related vs. noise
- The source mix by tool and outcome
`02` 
**Validate** 
*Is the diagnosis sound?*
- Confidence-scored hypotheses
- A correlation ledger of every attached signal
- The candidate North-Star metric, with its math
`03` 
**Decide** 
*What's the fix?*
- AI-drafted and signal-born solutions
- Evidence attached as supports or contradicts
- You pick the current solution
`04` 
**Act** 
*Who builds it, and when?*
- A task board auto-decomposed from the fix
- A Gantt engine that schedules by capacity
- Tasks that self-advance from git signals
`05` 
**Measure** 
*Did it work?*
- The metric locked as a baseline
- Snapshots that replay the exact recipe
- Shipped, rolled back, or still tracking
**[ Explore the five phases → ]**  

### ▸ PILLAR — THE CONNECTED WORKSPACE

**The Connected Workspace**  
## The whole product suite — wired to the work.

*Docs, chat, and meetings you'd expect from the best standalone tools. The difference: everything here can feed an initiative.*

_Like Notion_  
**Pages**  
Collaborative docs with databases, subpages, comments and live initiative blocks. Tag any page to an initiative and it becomes a scored signal.

_Like Slack_  
**Live Chat**  
Channels, DMs, threads, reactions and presence. Mention an initiative and the message posts back as evidence — already correlated.

_Like Google Meet_  
**Meetings & Calendar**  
Schedule and run video meetings that transcribe themselves. Link a meeting to an initiative and its transcript lands as a signal and a summary page.

→ *See the connected workspace*  

### ▸ THE CONNECTIVE TISSUE

**The Connective Tissue**  
## Evidence travels on its own.

*The magic isn't any one tool — it's that work made anywhere routes into the right initiative, already scored and classified. Nobody re-enters anything.*

- **Source** A page in Pages — You tag it to an initiative.  **→**  **Becomes** A scored signal — Correlated against the problem, classified solution / statement / noise.  **→**  **Lands in** Validate Correlations _(Built)_

- **Source** A Live Chat message — You mention an initiative.  **→**  **Becomes** A chat signal — Read, correlated and classified — with the author captured.  **→**  **Lands in** Validate evidence _(Built)_

- **Source** A meeting transcript — The meeting is linked to an initiative and ends.  **→**  **Becomes** A transcript signal + summary page — Speaker-labeled, correlated, with decisions and action items.  **→**  **Lands in** Validate + Pages _(Built)_

- **Source** A new solution — proposed in a meeting, message, or doc — The signal's text proposes a fix.  **→**  **Becomes** A signal-born solution — Linked to its source, attached as supporting or contradicting evidence.  **→**  **Lands in** Decide + hypothesis ledger _(Built)_

- **Source** A finished investigation — You click "Generate initiative."  **→**  **Becomes** A new initiative IN-n — Seeded from the real root cause, hypotheses, signals and metric.  **→**  **Enters at** Identify _(Built)_

Note · When a meeting is tagged to an initiative, Atmos surfaces its reporter and owner so you can bring them in. Auto-invite of the initiative owner is on the roadmap; today it's one manual add.

### ▸ THE LIVING REPORT

**The Living Report**  
## A report that keeps up with the work.

*Every initiative is a document that grows with the story — the way a top consulting team keeps a client posted. It starts as the diagnosis, gains progress and status as the team executes, and ends with the measured result.*

- Before — the problem statement, the evidence, the root cause.
- During — hypotheses validated, solutions chosen, tasks in flight.
- After — the locked North-Star metric, the shipped outcome, the proof.
→ *See reports & launches*  

> 🖼 **Visual placeholder:** visual: an initiative report evolving — diagnosis → progress → measured result

### ▸ TRUST / RECEIPTS

**Trust & Provenance**  
## Every number has a receipt.

*This is the whole point. Atmos stores only grounded facts — each with its source text, its confidence, and which check it passed. Causality is derived fresh at query time, never invented. When it doesn't know, it says so.*

**[ How grounding works ]**  
```
metric checkout_success_rate
formula conversion / (conversion + checkout_failed)
value 65.1% window Apr 1 – May 31
source posthog · mixpanel · stripe
grounded ✓ every event verified in the field index
confidence medium (NLI-gated, stable run-to-run)
rows 917,623 scanned · exact count returned
```

### ▸ SECURITY

**Security & Isolation**  
## Enterprise-grade from the first login.

*Your data is walled off, encrypted where it matters, and audited end to end.*

**Workspace isolation**  
Every workspace is its own pair of databases. A request can never read another workspace's data, and membership is re-checked on every call.

**Encrypted where it counts**  
Argon2id passwords, opaque hashed sessions, AES-256-GCM on credentials and chat, and hardened Google Sign-In.

**Roles & permissions**  
A five-role model with an editable permission matrix — owner, admin, manager, engineer, viewer.

**Everything is audited**  
A per-workspace activity log records who did what, when — searchable and filterable, immutable.

### ▸ FINAL CTA

**Get started**  
## Connect one tool. Ask your first "why."

*See the graph build, run an investigation, and turn the answer into an initiative — in a single afternoon.*

**[ Start free ]**  
**[ Book a walkthrough ]**


---

# 2. How it works — `how-it-works.html`

**Page title:** How Atmos works — from connection to shipped outcome  
**Nav active:** How it works  
**Meta description:** The end-to-end journey: connect your 18 tools, watch the company brain build itself, ask why in plain language, turn the finding into an initiative, let evidence travel on its own, and ship a proven, measured outcome.

### ▸ HERO

**The end-to-end journey**  
## From connection to shipped outcome.

Six steps take you from eighteen disconnected tools to a proven, measured result. Connect your stack, watch the brain build itself, ask why, and let one finding turn into the plan your team ships — every hop grounded, every number carrying a receipt.

**[ Start free ]**  
**[ Jump to the investigation → ]**  
Connect · Resolve · Ask why · Initiate · Route · Ship & measure

> 🖼 **Visual placeholder:** visual: the full journey as one horizontal track — Connect → Brain → Investigate → Initiative → Travel → Measure

### ▸ STEP 01 — CONNECT

**Step 01 · Connect**  
## Plug in your eighteen tools.

*Atmos connects to the SaaS your product already runs on through an Airbyte-grade lifecycle: connect, test the credentials against the live API, choose exactly the fields you sync, then pull. A tool is connected once — that connection is shared across every workspace you own.*

- Connect & test — a data-driven credentials form, then one real authenticated call to confirm the tool answers before you sync a byte.
- Field selector — a recursive tri-state field tree with fill-rate bars and ID / cursor / doc badges. Pick precisely the fields that matter; nothing else comes across.
- Sync, disconnect, purge — full lifecycle control. Disconnect keeps your data; purge forgets it in both databases, cleanly.
→ *See all 18 integrations*  

> 🖼 **Visual placeholder:** visual: the Connect & Sync catalog → a detail panel → the recursive field-selection tree with fill-rate bars

_One connection_  
**Connect once, everywhere**  
Integrations are the one thing shared across workspaces. Connect Stripe in one, and it shows connected in all of them — no re-authenticating per project.

_Only what you choose_  
**Sync exactly the fields**  
The field tree merges what's really in your payloads with the curated schema. Documented-but-unseen fields are flagged, so you always know what you're pulling.

_Nothing mutated_  
**Raw payloads preserved**  
The original record is stored untouched. Every later step — dedup, resolution, the graph — is traceable straight back to the raw payload it came from.

### ▸ STEP 02 — THE BRAIN BUILDS ITSELF

**Step 02 · The brain builds itself**  
## Raw records become one graph.

*You don't build the graph — the pipeline does. Every synced record is cleaned and deduplicated into a Signal. Cross-tool entity resolution collapses the same customer, version, or service into one node. Topics self-organize into an umbrella → subtopic hierarchy. The result is a single, provenance-locked knowledge graph.*

- Signals — every record from every tool, deduplicated into one clean, traceable unit of evidence.
- Entities — "Acme Corp" in Stripe and "acme.com" in Zendesk resolve to a single node. This is the cross-tool glue.
- Topics — the graph discovers what belongs together — no rules typed, no folders drawn.
→ *Go deeper on the brain*  

> 🖼 **Visual placeholder:** visual: raw payloads flowing → Signals → resolved Entities → self-organizing Topic hierarchy

- **Ingest** A raw payload — The record as the tool sent it — stored, never mutated.  **→**  **Clean** A Signal — Deduplicated, normalized, and routed — the atomic unit of evidence.  **→**  **Resolve** An Entity + a Topic — Same thing appears once; related signals cluster together.

◇ Explore it yourself in the Graph Explorer — a dark/light force-directed view colored by entity type and integration, with click-to-inspect detail, or in Data, a full-width browser over every node with search, facets, and a row-detail drawer.

### ▸ STEP 03 — ASK WHY (INVESTIGATE)

**Step 03 · Ask why**  
## Ask a question. Watch it investigate.

*Type "why are checkouts dropping?" in plain language. The Investigator decomposes the question, scopes to the right part of the graph, recalls the connected evidence, weighs competing theories through a deterministic jury, debates them, and synthesizes a cited case file — streaming its reasoning live the whole way.*

`Decompose → Scope → Recall → Jury → Debate → Synthesize`

#### Four lanes, one entry point.

*You just ask. Atmos routes the question to the right lane — a deep investigation, a fast number, a live external fact, or a multi-tool agent that chains them all in one turn.*

**Deep investigation**  
The full R0→R11 root-cause pipeline, streamed as a live reasoning timeline.

**Data lookup**  
A fresh number or slice — every count carrying its exact filter recipe.

**Web search**  
Current external facts with ranked sources and inline citations.

**Agentic**  
Chains graph, web, and visualization tools in a single turn.

→ *Inside an investigation*  

> 🖼 **Visual placeholder:** visual: the live reasoning timeline building stage by stage, then the cited root-cause case file

```
question why are checkouts dropping?
root cause v2.2.1v · PromoValidationError
measured 56 failed promo events (sentry)
metric conversion / (conversion + checkout_failed)
value 65.1% window Apr 1 – May 31
confidence medium (NLI-gated, stable run-to-run)
grounded ✓ every number returns its recipe
```

#### Every number carries a receipt.

*The case file cites its evidence with source spans. It reports measured impact and derives a North-Star metric at the moment it finds the cause — complete with the formula and the events that fed it. Causality is computed fresh at query time, never stored as fact.*

- It shows its work — every count comes with the exact filter, the query, and a sample of matched rows.
- Confidence is honest — an NLI gate caps a causal claim unless the text verbatim entails it. No run-to-run flip.
- It says "I don't know" — zero grounded evidence returns an honest "I have no evidence," never a fabrication.

### ▸ STEP 04 — THE FINDING BECOMES AN INITIATIVE

**Step 04 · The finding becomes an initiative**  
## One click turns the answer into a plan.

*A finding shouldn't die in a chat window. Click "Generate initiative" and the case file becomes a structured initiative with a Jira-style ID IN-n, entering at Identify — seeded entirely from the real root cause, hypotheses, signals, and derived metric. Nothing is re-entered by hand.*

- Seeded from real output — problem statement, signal clusters, default solutions, and the tracking metric all come straight from the grounded investigation.
- Human-readable IDs everywhere — hypotheses IN-n-H1, solutions IN-n-S1, tasks IN-n-T1.
- Refreshes, never duplicates — re-run it on the same thread and the signals update in place.

> 🖼 **Visual placeholder:** visual: the case file collapsing into a structured IN-n initiative card, opened at the Identify phase

#### The five-phase spine

*Every initiative moves through five phases, carrying its evidence the whole way.*

`Identify → Validate → Decide → Act → Measure`

`01` 
**Identify** 
*What's happening?*
- A written problem statement
- Signal clusters — related vs. noise
- The source mix by tool
`02` 
**Validate** 
*Is the diagnosis sound?*
- Confidence-scored hypotheses
- A correlation ledger
- The candidate metric, with math
`03` 
**Decide** 
*What's the fix?*
- AI-drafted & signal-born solutions
- Evidence: supports or contradicts
- You pick the current solution
`04` 
**Act** 
*Who builds it, and when?*
- An auto-decomposed task board
- A Gantt engine that schedules
- Tasks self-advance from git
`05` 
**Measure** 
*Did it work?*
- The metric locked as baseline
- Snapshots replay the recipe
- Shipped, rolled back, or tracking
**[ The five phases in depth → ]**  

### ▸ STEP 05 — EVIDENCE TRAVELS

**Step 05 · Evidence travels**  
## Work made anywhere routes to the right initiative.

*The magic isn't any one tool — it's that a page, a message, or a transcript flows into the initiative it belongs to, already correlated and classified. Nobody re-enters anything.*

- **Source** A page in Pages — You tag it to an initiative.  **→**  **Becomes** A scored signal — Correlated against the problem, classified solution / statement / noise.  **→**  **Lands in** Validate Correlations _(Built)_

- **Source** A Live Chat message — You mention an initiative.  **→**  **Becomes** A chat signal — Read, correlated and classified — with the author captured.  **→**  **Lands in** Validate evidence _(Built)_

- **Source** A meeting transcript — The meeting is linked to an initiative and ends.  **→**  **Becomes** A transcript signal + summary page — Speaker-labeled, correlated, with decisions and action items.  **→**  **Lands in** Validate + Pages _(Built)_

- **Source** A solution — proposed in a meeting, message, or doc — The signal's text proposes a fix.  **→**  **Becomes** A signal-born solution — Linked to its source, attached as supporting or contradicting evidence.  **→**  **Lands in** Decide + hypothesis ledger _(Built)_

- **Source** A finished investigation — You click "Generate initiative."  **→**  **Becomes** A new initiative IN-n — Seeded from the real root cause, hypotheses, signals and metric.  **→**  **Enters at** Identify _(Built)_

Note · When a meeting is tagged to an initiative, Atmos surfaces its reporter and owner so you can bring them in. Auto-invite of the initiative owner is on the roadmap; today it's one manual add.

### ▸ STEP 06 — SHIP & MEASURE

**Step 06 · Ship & measure**  
## Ship the fix. Prove it worked.

*The chosen solution decomposes into tasks on an Act board, scheduled by a Gantt engine that respects capacity and dependencies. Tasks close — technical ones self-advance from git signals. Then the North-Star metric locks as an immutable baseline and grows in Measure. When it's proven, it rolls up into Launches as an outcome you can show.*

- Act — the solution becomes a typed task board with a scheduling engine; work moves, blockers resolve.
- Measure — the metric's definition and its investigation-time value freeze as a baseline; snapshots replay the exact recipe over fresh windows.
- Launches — every tracked metric aggregates into an outcomes view: improving, regressing, or awaiting, with breakdowns by owner, impact, and product.
→ *See reports & launches*  

> 🖼 **Visual placeholder:** visual: task board → the metric locking as a baseline → its growth sparkline → the Launches outcomes view

*This is the whole loop. An investigation opens an initiative; docs, chats, and meetings feed it evidence; solutions decompose into tasks; tasks close and a metric locks; the metric flows to Launches as a proven outcome — and the initiative reads as one Living Report the entire time. The through-line — from "why is this happening" to "here's what shipped."*

**[ Inside the Living Report ]**  
Note · Reports — consulting-grade views synthesized from an initiative or framed as a fresh question — has its UI built today; the backend wiring is a next step.

### ▸ FINAL CTA

**Get started**  
## Connect one tool. Ask your first "why."

*Walk the whole journey — see the graph build, run an investigation, and turn the answer into an initiative — in a single afternoon.*

**[ Start free ]**  
**[ Book a walkthrough ]**


---

# 3. Initiatives — `initiatives.html`

**Page title:** Initiatives — the five-phase engine that ships the fix  
**Nav active:** Initiatives  
**Meta description:** Turn a finding into a plan your team can run. Atmos moves every initiative through Identify → Validate → Decide → Act → Measure — carrying its evidence the whole way, with a Jira-style ID on every hypothesis, solution and task.

### ▸ HERO

**The Initiative Engine**  
## From a finding to a shipped, measured outcome.

An answer shouldn't die in a chat window. One click turns an investigation into a structured initiative that moves through five phases — carrying its evidence, its confidence, and its metric the whole way.

**[ Start free ]**  
**[ See the five phases → ]**  
Every hypothesis, solution and task carries a human-readable ID

`Identify → Validate → Decide → Act → Measure`

### ▸ THE IDEA

**Why an engine**  
## The investigation becomes the initiative.

*Most tools stop at the diagnosis. Atmos keeps going — the same evidence that found the cause seeds a plan, and every doc, chat and meeting you add after routes into the right phase, already scored and classified. Nobody re-enters anything.*

### ▸ HOW AN INITIATIVE IS CREATED

**Two ways in**  
## Created from an investigation — or by hand.

*Most initiatives are born from a finished investigation. Some you frame yourself. Either way, the same five-phase spine and the same ID scheme take over.*

_From an investigation_  
**Click "Generate initiative"**  
Finish an investigation, and one click builds an initiative entirely from its real output — the root cause, the hypotheses, the events, the signals, the integrations. It arrives with a problem statement, signal clusters, default solutions and a derived tracking metric, all seeded from grounded data. It enters at Identify. Re-running "Generate initiative" on the same thread refreshes the signals — never a duplicate.

_By hand_  
**Frame your own**  
Start from a question you already know is worth chasing. You write the problem statement and the engine gives you the same structure — the five phases, the evidence ledger, the correlation view, the metric card. From that point on, tagged docs, chats and meetings flow in and get correlated exactly the same way.

_One readable ID scheme, everywhere_  
**Jira-style IDs from the initiative down to the task**  
Every artifact gets a human-readable ID you can say out loud in a standup. The initiative is the root; hypotheses, solutions and tasks number off it.

IN-7

IN-7-H1

IN-7-H2

IN-7-S1

IN-7-S2

IN-7-T1

IN-7-T2

- IN-n — the initiative itself.
- IN-n-H1 — a hypothesis on the ledger.
- IN-n-S1 — a solution, AI-drafted or signal-born.
- IN-n-T1 — a task on the board.

### ▸ THE SPINE OVERVIEW

**The Spine**  
## Five phases. One question each.

*Each phase does its own work, then hands the next one an anchor. You review and decide; Atmos does the heavy lifting and carries the evidence forward.*

`Identify → Validate → Decide → Act → Measure`

`01` 
**Identify** 
*What's happening?*
- A written problem statement
- Signal clusters — related vs. noise
- The source mix by tool and outcome
`02` 
**Validate** 
*Is the diagnosis sound?*
- Confidence-scored hypotheses
- A correlation ledger
- The candidate North-Star metric
`03` 
**Decide** 
*What's the fix?*
- AI-drafted + signal-born solutions
- Evidence supports / contradicts
- You pick the current solution
`04` 
**Act** 
*Who builds it, and when?*
- A task board, auto-decomposed
- A Gantt engine that schedules
- Tasks that self-advance from git
`05` 
**Measure** 
*Did it work?*
- The metric locked as baseline
- Snapshots that replay the recipe
- Shipped, rolled back, or tracking

### ▸ PHASE 01 — IDENTIFY

**Phase 01 · Identify**  
## What's actually happening?

*The investigation surfaced a bounded set of signals. Identify turns that raw evidence into an anchor: a plain-language problem statement and clusters you can trust — everything downstream validates against it.*

_You do_  
**Read & drill in**  
Review the captured signals, drill into each cluster, and read the AI's problem statement. If the story isn't right, this is where you catch it.

_Atmos does_  
**Cluster & state**  
Pulls the exact signal set the investigation bounded, clusters it with HDBSCAN into related vs. noise, breaks it down by integration and outcome, and writes the problem statement in plain language.

_Carries forward_  
**The anchor**  
The problem statement plus the signal clusters become the reference everything else measures against. Change nothing else — this is the ground truth.

#### Signals sorted, not dumped.

Identify never hands you a wall of raw records. It separates the on-topic cluster from the noise, and shows you the source mix — which tools the evidence came from, and what outcome each carried — so the shape of the problem is visible at a glance.

- Related clusters — the signals the investigation actually surfaced, grouped by meaning.
- Noise, set aside — off-topic records kept visible but out of the way.
- Source mix — a breakdown by integration and by outcome, so nothing is a mystery.

> 🖼 **Visual placeholder:** visual: Identify view — problem statement, related/noise signal clusters, source-mix breakdown by integration + outcome

### ▸ PHASE 02 — VALIDATE

**Phase 02 · Validate**  
## Is the diagnosis sound?

*Validate is where the theory gets tested. Confidence-scored hypotheses come straight from the investigation's evidence ledger; every signal you add gets correlated against the problem — with a receipt.*

_You do_  
**Weigh & pin**  
Review the hypotheses, pin the leading one, and mark each attached signal as relevant or not — a manual override the system respects. Review the derived metric's math.

_Atmos does_  
**Score & correlate**  
Builds confidence-scored hypothesis cards from the investigation ledger, correlates every attached signal against the problem by cosine similarity, and surfaces the candidate North-Star metric with its full formula and receipts.

_Carries forward_  
**A validated theory**  
The validated hypotheses and the candidate metric move to Decide and Measure — the fix is chosen against a diagnosis you've already stress-tested.

#### The correlation ledger.

Every page, chat, transcript or file you tag gets a cosine score against the problem statement — related or unrelated, with the number in the open. A related signal can bump a hypothesis's confidence or spawn a new one. Disagree with the machine? Mark it as evidence, and your call wins.

- Cosine scoring — each signal ranked against the problem, no black box.
- Hypothesis cards IN-7-H1 with honest confidence.
- Mark-as-evidence override — the PM's judgment always overrules the score.

> 🖼 **Visual placeholder:** visual: Validate view — confidence-scored hypothesis cards + correlation ledger with cosine scores + candidate metric math card

### ▸ PHASE 03 — DECIDE

**Phase 03 · Decide**  
## What's the fix?

*Decide turns the root cause into candidate solutions — some drafted by Atmos, some carved out of the signals your team already proposed. You attach the evidence and pick the one that ships.*

_You do_  
**Curate & choose**  
Review the AI-drafted solutions, promote cluster-born ones, attach supporting evidence, and select the current solution — the blueprint Act will decompose.

_Atmos does_  
**Draft & map**  
Generates default solutions from the root cause, carves signal-born solutions out of the clusters, deduplicates incoming signals, and maps each one to a solution as supporting or contradicting evidence.

_Carries forward_  
**The blueprint**  
The chosen solution IN-7-S1 becomes the plan Act decomposes into a scheduled task board.

#### Solutions with a paper trail.

A fix proposed in a meeting, a message or a doc doesn't get lost — it becomes a signal-born solution, linked back to its source and attached to the ledger as evidence that supports or contradicts. Duplicates are folded together, so the same idea from three channels reads as one.

- Default solutions — drafted from the diagnosed root cause.
- Signal-born solutions — promoted from what your team actually said.
- Evidence attach — supports or contradicts, deduplicated, on every card.

> 🖼 **Visual placeholder:** visual: Decide view — default + signal-born solution cards with supports/contradicts evidence and current-solution selection

### ▸ PHASE 04 — ACT

**Phase 04 · Act**  
## Who builds it, and when?

*Act is a real execution engine — a Kanban board and a Gantt schedule, driven by an AI decomposer and three state machines that know the difference between shipping code, shipping a design, and shipping a decision.*

_You do_  
**Assign & unblock**  
Assign tasks, set priorities and estimates, move work across the board, and clear blockers. The plan is yours to steer.

_Atmos does_  
**Decompose & schedule**  
Decomposes the chosen solution into typed tasks, auto-schedules them by capacity and dependency across a Gantt engine, and auto-transitions technical tasks from git signals.

_Carries forward_  
**Completed work**  
When the board clears, the work unlocks Measure — the metric is ready to lock against a real, shipped change.

#### Three task types, three flows.

Not every task is code. Act types each one — tech, design, or non-tech — and gives it its own state machine, so a design review doesn't pretend to have a pull request and a decision doesn't wait on a deploy. Technical tasks even self-advance when the matching git signal lands.

- Kanban + Gantt — a board for flow, a timeline for commitment.
- AI task decomposer — the solution broken into real, assignable tasks IN-7-T1.
- Capacity + dependency scheduling — dates that account for who's free and what blocks what.
- Git auto-transition — a merged PR moves the task on its own.

> 🖼 **Visual placeholder:** visual: Act view — Kanban board + Gantt schedule + the three tech/design/non-tech flow state machines

### ▸ PHASE 05 — MEASURE

**Phase 05 · Measure**  
## Did it work?

*Measure is where you prove it. The North-Star metric derived back in the investigation gets locked as an immutable baseline; every reading replays the exact recipe over a fresh window, so growth is real, not re-computed.*

_You do_  
**Lock & read**  
Lock the North-Star metric as your baseline, take readings as the change ships, and set the status — tracking, shipped, rolled back, or paused.

_Atmos does_  
**Freeze & replay**  
Freezes the metric definition and its investigation-time value as an immutable baseline, then replays the exact same filter recipe over fresh windows to append growth snapshots.

_Carries forward_  
**A tracked outcome**  
The locked metric flows into Launches as a tracked outcome — improving, regressing, or awaiting — with the proof attached.

#### A baseline you can't quietly move.

Once you lock it, the metric's math and its starting value are frozen. A reading is a snapshot — it re-runs the identical numerator and denominator recipe against a new window and appends the result. No re-parsing prose, no silent redefinition. The outcome sparkline shows exactly what moved.

- Metric math card — formula, numerator and denominator, with receipts.
- Lock as baseline — the definition and the value, immutable.
- Take-a-reading snapshots — the exact recipe, replayed on a fresh window.
- Status lifecycle — tracking / shipped / rolled back / paused, with an outcome sparkline.

> 🖼 **Visual placeholder:** visual: Measure view — metric math card, lock-as-baseline bar, take-a-reading snapshots, status + outcome sparkline

### ▸ THE NORTH-STAR TRACKING METRIC

**The Tracking Metric**  
## One North-Star, derived at the moment the cause is found.

*The investigation doesn't just tell you why — it derives the single metric that proves the fix worked, with the full math computed at that moment. A closed-menu grounding lock means it can only pick from real events the field index discovered. The numerator and denominator sum grounded values only. The model cannot invent a metric.*

**[ How it's derived ]**  
**[ See it tracked in Launches ]**  
```
initiative IN-7 · checkout conversion recovery
metric checkout_success_rate
formula conversion / (conversion + checkout_failed)
numerator count(conversion) = 42
denom conversion + checkout_failed = 49
baseline 65.1% window Apr 1 – May 31
source posthog · mixpanel · stripe
grounded ✓ every event verified in the field index
locked ✓ baseline immutable · reading replays this recipe
```

### ▸ MY TASKS

**My Tasks**  
## One personal queue across every initiative.

*Work lives inside initiatives — but you live across all of them. My Tasks pulls every task assigned to you, from every initiative in the workspace, into a single cross-initiative queue.*

- Everything you own — assigned tasks from every initiative, in one place.
- One click to the drawer — open any task straight into its Act board context.
- Priorities and estimates — the same fields you set on the board, surfaced here.
→ *See the connected workspace*  

> 🖼 **Visual placeholder:** visual: My Tasks — a cross-initiative personal queue, each row linking back to its Act task drawer

### ▸ EVIDENCE TRAVELS (CONNECTIVE TISSUE)

**The Connective Tissue**  
## Evidence routes into the right phase on its own.

*The engine isn't just the five phases — it's that work made anywhere lands in the correct phase, already scored and classified. Tag a doc, a message, or a meeting to an initiative and Atmos does the rest.*

- **Source** A page in Pages — You tag it to an initiative.  **→**  **Becomes** A scored signal — Correlated against the problem, classified solution / statement / noise.  **→**  **Lands in** Validate Correlations _(Built)_

- **Source** A Live Chat message — You mention an initiative.  **→**  **Becomes** A chat signal — Read, correlated and classified — with the author captured.  **→**  **Lands in** Validate evidence _(Built)_

- **Source** A meeting transcript — The meeting is linked to an initiative and ends.  **→**  **Becomes** A transcript signal + summary page — Speaker-labeled, correlated, with decisions and action items.  **→**  **Lands in** Validate + Pages _(Built)_

- **Source** A new solution — from a meeting, message, or doc — The signal's text proposes a fix.  **→**  **Becomes** A signal-born solution — Linked to its source, attached as supporting or contradicting evidence.  **→**  **Lands in** Decide + hypothesis ledger _(Built)_

Note · When a meeting is tagged to an initiative, Atmos surfaces its reporter and owner so you can bring them in. Auto-invite of the initiative owner is on the roadmap; today it's one manual add.

### ▸ THE THROUGH-LINE

**The through-line**  
## The investigation opens it. The metric closes it.

*An investigation opens an initiative. Docs, chats and meetings feed it evidence and solutions. Solutions decompose into tasks. Tasks close, and a metric locks. The metric flows to Launches — and every hop is logged in Activity, ready to bubble up in your Inbox.*

**[ See how the brain is built → ]**  
**[ See reports & launches → ]**  

### ▸ FINAL CTA

**Get started**  
## Run one investigation. Ship one measured fix.

*Turn a finding into an initiative, watch it move through five phases, and lock a metric you can prove — in a single afternoon.*

**[ Start free ]**  
**[ Book a walkthrough ]**


---

# 4. The Connected Workspace — `workspace.html`

**Page title:** The Connected Workspace — docs, chat, and meetings wired to the work  
**Nav active:** Workspace  
**Meta description:** Pages, Live Chat, Meetings, My Tasks, Products and Storage — the whole product suite, wired to the initiative. Work made anywhere feeds the pipeline: tag a page, mention a channel, link a meeting, and it lands as scored evidence.

### ▸ HERO

**The Connected Workspace**  
## Everything you'd use anyway — wired to the initiative.

Docs, chat, and meetings as good as the best standalone tools. The difference: work made anywhere feeds the pipeline. Tag a page, mention a channel, link a meeting — and it lands as scored, classified evidence.

**[ Start free ]**  
**[ See how work routes back → ]**  
Pages · Live Chat · Meetings · My Tasks · Products · Storage

> 🖼 **Visual placeholder:** visual: the workspace — a Page, a Live Chat channel, and a video meeting, each with a "tag to initiative" thread routing back into Validate

### ▸ THE THROUGH-LINE

**Why it's different**  
## Every surface routes back to the initiative.

*Most tools trap knowledge where it's written. Here, a doc, a message, or a transcript can be tagged to an initiative — and Atmos correlates it, classifies it, and drops it into the right phase, already scored. Nobody re-enters anything.*

### ▸ PAGES

**Pages · like Notion**  
## Docs with real structure — and a live line to the work.

*Write specs, PRDs, and notes in a full block editor: 20+ block types, inline databases with multiple views, subpages, synced blocks, embeds, and threaded comments. Drop a live initiative-dashboard block and the doc reads its real numbers.*

- 20+ block types — headings, tables, toggles, callouts, code, math, media and more.
- Inline databases — table, board, list and gallery views over the same rows.
- Subpages & synced blocks — one source of truth, mirrored wherever it belongs.
- Live initiative blocks — a dashboard that reflects the initiative's current state.

> 🖼 **Visual placeholder:** visual: a Page in the block editor — inline database view + a live initiative-dashboard block

**The tag flow**  
#### Tag a page. It becomes a scored signal.

- **Source** A page in Pages — Tag it to up to 8 initiatives — or use the /initiatives slash command.  **→**  **Becomes** A scored, classified signal — Title + text correlated against the problem, classified solution / statement / noise.  **→**  **Lands in** Validate Correlations — A solution classification also surfaces in Decide. _(Built)_

### ▸ LIVE CHAT

**Live Chat · like Slack & Discord**  
## Team chat where a message can become evidence.

*Your workspace is the server: channels, 1:1 and group DMs, threads, reactions, mentions, pins, and custom emoji. Presence shows who's around. And when a message matters to an initiative, mention it — the message posts back, already correlated.*

**Channels & DMs**  
Public channels, 1:1 and group direct messages.

**Threads & pins**  
Keep the conversation tidy and the decisions easy to find.

**Mentions & reactions**  
Nudge a teammate, react, drop a custom emoji.

**Opt-in E2EE DMs**  
End-to-end encrypted 1:1 direct messages, on when you want them.

> 🖼 **Visual placeholder:** visual: a Live Chat channel with threads, presence dots, reactions, and the "mention an initiative" picker

**The tag flow**  
#### Mention an initiative. The message posts back as evidence.

- **Source** A Live Chat message — Attach up to 8 initiatives from the composer — the author is captured.  **→**  **Becomes** A correlated chat signal — Read, correlated, and classified the moment it's tagged.  **→**  **Lands in** Validate evidence — A hypothesis match bumps evidence; a solution → Decide. _(Built)_

Note · End-to-end encrypted 1:1 DMs are skipped by design — Atmos never reads a message it can't decrypt, so E2EE DMs never route into an initiative.

### ▸ MEETINGS & CALENDAR

**Meetings & Calendar · like Google Meet**  
## Meetings that write themselves into the record.

*A real calendar — month, week and day — with guests, RSVPs, reminders, and recurrence. Start a one-click video room powered by LiveKit, with transcription running right in the browser. Link the meeting to an initiative, and when it ends the transcript becomes evidence.*

- Month / week / day — the full calendar with guests, RSVPs, reminders and recurrence.
- One-click video rooms — LiveKit meetings with in-browser transcription.
- Transcript → signal — a linked meeting finalizes into an initiative signal.
- AI summary page — decisions, action items and topics, written up in Pages.

> 🖼 **Visual placeholder:** visual: a week-view calendar + a LiveKit video room with a live transcript panel, "linked to IN-42"

**The meeting flow**  
#### A linked meeting ends. Two artifacts appear.

- **Source** A meeting linked to an initiative — Recording on, the meeting ends.  **→**  **Becomes** A transcript signal + summary page — Speaker-labeled, correlated, classified — with an AI summary of decisions, action items and topics.  **→**  **Lands in** Validate + a restricted page in Pages _(Built)_

Note · Transcript routing is fully built. Auto-inviting the initiative's owner is partial today — the meeting surfaces the reporter, owner, and attendees so you can bring them in, but adding the owner as a guest is still one manual step.

### ▸ MY TASKS

**My Tasks**  
## Everything assigned to you, in one queue.

*Work spreads across initiatives — but yours shouldn't be hard to find. My Tasks is a personal, cross-initiative queue of every task assigned to you, pulled from every Act board in the workspace. One click opens the task drawer, in context.*

- Cross-initiative — every board, one list, sorted for you.
- One click to the drawer — jump straight into the task, in its initiative.
- Human-readable IDs — every task carries its IN-n-T1 handle.
→ *See how Act decomposes work*  

> 🖼 **Visual placeholder:** visual: My Tasks — a cross-initiative queue of assigned tasks, click-through to the task drawer

### ▸ PRODUCTS

**Products**  
## A portfolio view of everything you ship.

*Each product is a first-class entity with its own health, its active initiatives, its team — and its own way of turning a fix into tasks.*

_Portfolio_  
**Health & initiatives**  
Per-product health at a glance and a live count of the initiatives active on each one, so you always know where attention is going.

_Identity_  
**PRD codes & members**  
Every product gets a PRD-n code and an assigned team, plus signal-source coverage — which integrations feed this product's evidence.

_Workflows editor_  
**Custom task ladders**  
Define how each product's work flows: eng, design, content, bug-triage, or your own — with stages you can rename, reorder, and recolor.

> 🖼 **Visual placeholder:** visual: the per-product Workflows editor — recolorable, reorderable task-ladder stages for eng / design / content / bug-triage / custom

### ▸ STORAGE

**Storage**  
## A file registry — not a file dump.

*Storage is a virtual, metadata-only registry. It organizes what you have into system folders, points at the real source, and shows a preview — without ever copying the original bytes inline. You keep the map; the files stay where they live.*

- System folders — an automatic structure over everything the workspace touches.
- Source pointers & previews — see the file, jump to where it actually lives.
- Starring — pin what matters to the top.
- Metadata-only — never stores the original bytes inline.

> 🖼 **Visual placeholder:** visual: Storage — system folders, source pointers with previews and starring, a virtual metadata-only registry

### ▸ PRESENCE & STATUS

**Presence & status**  
## One status, everywhere it matters.

*Set your status once. It drives your presence across the whole app — and it decides what reaches you.*

`Online → Away → DND → In-call → Invisible`

_Online_  
**Everything comes through**  
You're active. Mentions, DMs, and updates all reach you in real time.

_Away · DND_  
**Quiet, on your terms**  
Step back without going dark. Notification policy follows your status, so interruptions match your intent.

_In-call · Invisible_  
**Focus and privacy**  
Signal you're heads-down in a meeting, or go fully invisible while you still see everyone else.

### ▸ CLOSING — EVERYTHING ROUTES BACK

**The through-line**  
## One workspace. One destination.

*Six surfaces, built to feel like the tools you already love. Every one of them can send its work back to the initiative — scored, classified, and ready to act on.*

- **Pages** A tagged doc — Up to 8 initiatives.  **→**  **Live Chat** A mentioned message — Author captured.  **→**  **Meetings** A linked transcript — Signal + summary page.

- **All of it** Correlated & classified — Solution / statement / noise, scored against the problem.  **→**  **Routes into** The right phase — Validate for evidence, Decide for a solution.  **→**  **Ends at** An initiative IN-n — Already moving toward the fix. _(Built)_

*The workspace isn't a side of the product. It's how evidence gets made — and every piece of it has somewhere to go. The Connected Workspace*

### ▸ FINAL CTA

**Get started**  
## Write it, say it, meet on it. It all feeds the work.

*Spin up a workspace, tag your first page or message to an initiative, and watch it land as evidence — already scored.*

**[ Start free ]**  
**[ See how it works → ]**


---

# 5. The Company Brain — `brain.html`

**Page title:** The Company Brain — every tool, resolved into one graph  
**Nav active:** (none — footer + cross-links)  
**Meta description:** Atmos ingests 18 SaaS tools, cleans and links them, and resolves the same customer, version and bug into one node. Signals, entities, topics — one queryable graph, grounded by design.

### ▸ HERO

**The Company Brain**  
## Every tool you use, resolved into one graph.

Atmos ingests Stripe, GitHub, Jira, Zendesk, Amplitude, Slack and a dozen more, cleans and links them, and resolves the same customer, version and bug into one node — no matter how many tools touched it. One knowledge graph you can explore, browse, and query.

**[ See the three layers ]**  
**[ Browse integrations → ]**  
18 sources · Cross-tool entity resolution · Grounded by design

> 🖼 **Visual placeholder:** visual: the force-directed knowledge graph, colored by integration & entity type, with a node-inspection panel open

### ▸ INGESTION

**Ingestion**  
## Connect a tool. Sync exactly the fields you want.

*An Airbyte-grade connector lifecycle across 18 sources. Connect with credentials, test the live connection, pick the fields, sync, disconnect or purge — all from one screen. A connection is made once and shows connected across every workspace.*

`Connect → Test → Field-select → Sync → Disconnect / Purge`

- Recursive tri-state field tree — expand nested subfields and check exactly what to pull, from the top level all the way down.
- Fill-rate bars on every field, plus ID cursor doc badges, so you know what a field is worth before you sync it.
- One connection, every workspace — integrations are the one thing shared across your workspaces. Connect Stripe once; it's connected everywhere.
→ *See all 18 integrations*  

> 🖼 **Visual placeholder:** visual: the recursive tri-state field selector — nested checkboxes, fill-rate bars, ID / cursor / doc badges, selected-count chips

### ▸ THE THREE LAYERS

**The three layers**  
## Signals, entities, topics. Everything is one of three things.

*Raw data from eighteen tools becomes one clean structure. Each layer scopes the one beneath it — so the graph stays navigable no matter how large it grows.*

_The atomic unit_  
**Signal**  
One clean, deduplicated record — a Jira issue, a Stripe charge, a Slack message — cleaned to a single traceable unit of evidence. Duplicates are collapsed but preserved, so nothing is lost and everything points back to its source.

_The resolved thing_  
**Entity**  
A real-world thing — a customer, a service, a version, a bug — that appears once, no matter how many tools mention it. This is the magic: Acme Corp in Stripe = acme.com in Zendesk = one node. Cross-tool entity resolution is what makes the graph a company brain instead of a pile of tables.

_The map_  
**Topic**  
An ML-discovered cluster of related signals, organized into an umbrella → subtopic hierarchy — nobody types the labels, the graph finds what belongs together. Topics are how the investigator enters: it scopes to the right slice, then traverses the direct edges inside it.

→ *How the brain is built*  

### ▸ ENTITY RESOLUTION CALLOUT

**Cross-tool entity resolution**  
## The same thing, once.

*Your customer shows up as a company name in Stripe, a domain in Zendesk, and an email thread in Slack. The graph collapses all of it into a single entity node — so when you ask about Acme, you get everything Acme, from every tool, in one place.*

**[ Explore the graph ]**  
```
entity Acme Corp type customer
resolved from
stripe "Acme Corp" via account name
zendesk acme.com via domain
slack @acme-team via mention
node 1 canonical entity mentions 3
grounded ✓ each mention keeps its source span
```

### ▸ EXPLORE IT

**Explore it**  
## Two ways to see everything.

*Walk the graph visually, or browse every node in a table. Both are live, both are workspace-scoped, both come in dark and light.*

#### Graph Explorer

An interactive, force-directed view of the whole knowledge graph. Color nodes by entity type or by integration, size them by how connected they are, and click any node to highlight its neighbors. The detail panel opens its facts, its full normalized signal text, and its source payload.

- 13-entity-type palette and per-integration coloring, filterable by search, node type, integration and edge type.
- Click-to-inspect — inbound and outbound neighbors, facts, keywords, and the raw source, one click away.

> 🖼 **Visual placeholder:** visual: the Graph Explorer — force-directed nodes colored by entity type, one node selected with its neighbors highlighted and the detail panel open

#### Data browser

The full-width table over every node in the graph — signals, entities and topics — with search, faceted filters, and a row-detail drawer. When you want the flat, filterable view instead of the map, this is it.

- Tabs and facets — filter by integration, entity type, stream and lane; the columns adapt to what you're looking at.
- Row-detail drawer — full signal text, source payload, resolved-from mentions and clickable neighbors, so you can chase the graph from a table.

> 🖼 **Visual placeholder:** visual: the Data browser — full-width filterable table over KG nodes, facet rail on the left, a row-detail drawer sliding in

### ▸ SIGNAL → NODE WALKTHROUGH

**See how a signal became a node**  
## Every node shows its real journey.

*After each run, the data-flow walkthrough traces one real signal's actual path from raw payload to graph node — every stage's real input, output, and note. Nothing is reconstructed for show; it's read straight back from the pipeline.*

`Raw payload → Dedup → Embed → Route → Extract → Verify → Resolve → Topic`

- **Raw** The untouched payload — The exact record as the tool sent it — never mutated.  **→**  **Dedup** One clean survivor — Duplicates collapsed and preserved; a single traceable signal remains.  **→**  **Embed & route** Meaning as geometry — Embedded into one shared vector space, then routed to a lane by shape.

- **Extract** Grounded facts — Entities and schema-guided relations pulled — the model can only emit sanctioned facts.  **→**  **Verify** Checked against the source — Entailment confirms the source text actually supports each fact, or it's rejected.  **→**  **Resolve & topic** Lands as a node — Entities resolved to canonical nodes; the signal joins its topic. Now it's in the graph.

Every hop keeps its receipt — the source signal ID, the exact text span, the confidence, and which check passed. The walkthrough is read-only: it never re-runs anything, it just shows you what already happened.

### ▸ GROUNDED BY DESIGN

**Grounded by design**  
## The graph holds facts. Never opinions.

*This is the anti-hallucination firewall, and it's structural. The graph stores only grounded facts — each with its source span, its confidence, and which check it passed. Causal claims like "X caused Y" are never baked in; they're derived fresh at query time as evidence-backed hypotheses.*

- Every edge has a receipt — evidence text, confidence, provenance. Nothing enters the graph without one.
- Causality stays out — the data rarely says "X caused Y," so the graph doesn't claim it. The investigator reasons it, with evidence, at read time.
- Low-confidence holds — contradictory or weakly-supported facts go to a review queue, not the graph.
**[ How grounding works ]**  
**[ Meet the investigator → ]**  
```
edge signal → entity type SHARED_ENTITY
on v2.2.1 type version
evidence "fixed in v2.2.1 (cart)"
check ✓ NLI-entailed by source span
confidence high provenance signal #4821
causality not stored — derived at query time
```

### ▸ FINAL CTA

**Get started**  
## Connect one tool. Watch the graph build.

*Sync a source, explore the nodes, and see the same customer resolve into one entity across every tool — in a single afternoon.*

**[ Start free ]**  
**[ See how it works → ]**


---

# 6. The Investigator — `investigator.html`

**Page title:** The Investigator — ask why, get a cited answer  
**Nav active:** (none — footer + cross-links)  
**Meta description:** Atmos's AI investigator decomposes your question, traverses the company brain, weighs competing hypotheses through a deterministic jury, and returns a cited root-cause case file with measured impact — every number carrying a receipt.

### ▸ HERO

**The Investigator**  
## Ask why. Get a cited answer — not a dashboard.

Type a plain-language question. Atmos decomposes it, traverses your company brain, weighs competing theories, and hands back a root-cause case file — with citations you can click, measured impact, and confidence it can defend.

**[ Run your first investigation ]**  
**[ How it works → ]**  
Reasons over your graph · Cites every claim · Says so when it doesn't know

> 🖼 **Visual placeholder:** visual: "why are checkouts dropping?" — the live reasoning timeline building stage by stage, then the cited case file

### ▸ INTRO

**Why it's different**  
## A dashboard shows you a line dropping. The Investigator tells you why.

*Dashboards make you the detective. Atmos does the investigation for you — it reads across all eighteen tools, follows the evidence, and returns the cause with the receipts attached. You review the finding, not the raw data.*

### ▸ HOW AN INVESTIGATION THINKS

**How an investigation thinks**  
## Eight moves from question to answer.

*One pipeline runs every time — and streams live, so you watch it reason instead of staring at a spinner. Each stage narrows the problem until only the grounded evidence is left standing.*

- **01 · Route** Read the question — Is this a root-cause "why," a quick lookup, or a chat? Atmos picks the right lane before it spends a cycle.  **→**  **02 · Decompose** Break it into sub-questions — One vague "why" becomes three to five sharp, answerable pieces.  **→**  **03 · Scope** Zoom to the right topics — Enter the graph through the two or three topics that actually matter — never all 100k nodes.

- **04 · Recall** Pull candidate evidence — Personalized PageRank ranks every connected node by relevance and keeps the strongest — trust-weighted, hub-penalized.  **→**  **05 · Judge** Grade every node with a jury — A deterministic score plus three independent votes decide what's real. No verbatim evidence span, no vote.  **→**  **06 · Debate** PM vs. Engineer — Two agents argue the competing hypotheses so the weak ones fall away before you ever see them.

- **07 · Synthesize** Write the cited answer — Assemble the bounded subgraph into a root-cause case file — every claim tied to a source.  **→**  **08 · Gate** Check it against the evidence — An entailment gate verifies the root-cause sentence before it's returned. Unsupported claims never ship. _(Built)_  **→**  **Result** A cited case file ~45–60s — Root cause, ranked hypotheses, measured impact, honest confidence.

Behind the plain language is an eleven-stage engine (R0→R11). You don't have to know that — you just watch the stages tick by and read the answer.

→ *See the full pipeline*  

### ▸ THE CASE FILE

**The case file**  
## What you get back.

*Not a chart. A structured finding you can act on — and defend in the room. Every part of it points back to the source that produced it.*

- Root cause — the one sentence that explains the number, gated against the evidence before it's shown.
- Ranked hypotheses — the competing theories, each scored, the strongest on top.
- Measured impact — how many events, over what window, with the exact filter recipe.
- Honest confidence — high, medium, or low — and why, not a made-up percentage.
- Click-through citations — every claim links to the source signal it came from.
→ *See the finding become a report*  
```
query why are checkouts dropping?
root promo validation fails on v2.2.1
error PromoValidationError · checkout_failed
impact 183 failed events · Apr 1 – May 31
confidence medium (NLI-gated · stable)
cites sentry · posthog · jira · stripe
grounded ✓ every claim traced to a source span
```

### ▸ MEASURED, NOT GUESSED

**Measured, not guessed**  
## Every count carries its recipe.

*When Atmos says "183 failed events," it can hand you the exact filter that produced the number, the query behind it, and a sample of the rows. No silent transforms. No rounding you can't trace.*

- Filter recipes — the precise integration, stream, and field values behind every number.
- Scale-verified — counts stay exact against a corpus of ~917,623 rows.
- A derived North-Star metric — Atmos proposes the one number to watch, with full math and receipts.
- Closed-menu grounding lock — the metric can only be built from real events the field index actually found. It cannot invent one.
```
metric checkout_success_rate
formula conversion / (conversion + checkout_failed)
numerator count(conversion) = 42
denom count(conversion + checkout_failed) = 49
value 65.1% window Apr 1 – May 31
source posthog · mixpanel · stripe
lock ✓ both events verified in the field index
rows 917,623 scanned · exact count
```

### ▸ SIX LANES

**One question box, the right tool**  
## The Investigator isn't one lane.

*Atmos reads your question and routes it to exactly the right kind of work — a deep root-cause run, a fast number, a web fact, a live scrape, a multi-tool agent turn, or a read-only codebase analysis. You never pick; it decides.*

_The full pipeline_  
**Deep investigation**  
The eight-move root-cause engine, streamed as a live reasoning timeline, ending in a cited case file with measured impact and a derived metric.

_A fresh number_  
**Data lookup**  
A count or slice on demand — and every count carries its exact filter recipe, consistent across all eighteen tools. Ask twice, get the same answer.

_Current facts_  
**Web search**  
Perplexity-class research for external facts — ranked, deduplicated sources, distilled pages, inline citations you can click. Never confused with your own data.

_Confirm-first_  
**AI web scraping**  
A conversational scrape that reverse-prompts you for the settings, gathers quality URLs, then runs with a live status widget. Nothing starts until you confirm.

_Chains everything_  
**Agentic chat**  
A multi-tool agent that combines graph queries, web, visualization, and a full investigation in a single turn — rendering dashboards and interactive elicitation cards inline.

_Read-only, plan-first_  
**Codebase analyst**  
Semantic code search over the source — finds the right function even when you don't know the exact token. Plans before it reads, and only reads.

Chat stays mounted the whole time — start a deep investigation, switch sections, and it keeps running in the background.

### ▸ IT'S HONEST

**It's honest**  
## The hard part isn't answering. It's refusing to make things up.

*Atmos is engineered to fail closed. Every path that could produce a confident-but-wrong answer is deliberately shut. These aren't features you toggle — they're how the Investigator is built.*

**Nothing is invented**  
Only grounded facts enter the graph, each with its source span, its confidence, and which check it passed. Causality is derived fresh at query time — never baked in as a stored "X caused Y."

**It says "I don't know"**  
Zero grounded evidence surfaces an honest "I have no evidence" instead of a plausible fabrication. It won't fill the gap to look helpful.

**Off-domain gets refused**  
Ask something the data can't speak to, and Atmos declines rather than guessing. And when you name one tool, the investigation stays anchored to it — a GitHub question never drifts to GitLab.

**Same question, same answer**  
A seed-locked jury, hypotheses cached to the data, and reproducible scores mean the route, the confidence, the primary hypothesis, and the survivor set are stable run to run. No coin flips.

*This is the whole point. If a claim can't be traced to a source and gated against the evidence, it doesn't ship. The anti-hallucination firewall*

**[ How grounding works ]**  
**[ Trust & provenance ]**  

### ▸ FINAL CTA

**Get started**  
## Ask your first "why." Watch it investigate.

*Connect a tool, type a question in plain language, and get a cited root-cause case file back — with the receipts attached.*

**[ Start free ]**  
**[ Inside an investigation ]**


---

# 7. Reports & Launches — `reports.html`

**Page title:** Atmos — Reports & Launches: the living report and the proof it shipped  
**Nav active:** (none — footer + cross-links)  
**Meta description:** Every initiative in Atmos is a living report — it starts as the diagnosis, gains progress and status as the team executes, and ends with the measured result. Dashboard, Launches, Reports, Inbox and an immutable Activity log keep everyone in sync.

### ▸ HERO

**The Living Report**  
## A report that keeps up with the work.

Every initiative is a document that grows the way a top consulting team keeps a client posted — the diagnosis becomes progress, progress becomes a shipped result, and the result carries its proof.

**[ Start free ]**  
**[ See the five phases → ]**  
One document · From problem statement to locked metric · Every number carries a receipt

> 🖼 **Visual placeholder:** visual: an initiative report evolving in place — diagnosis → progress → measured result, timestamped

### ▸ THE IDEA

**Why the report is alive**  
## A finding shouldn't die in a chat window.

*Most tools give you a snapshot and let it go stale. Atmos treats the initiative as one continuous report — updated as the work moves, never re-written from scratch. Open it any day and it tells you exactly where things stand, with the evidence attached.*

### ▸ BEFORE / DURING / AFTER

**The arc**  
## Before, during, after — one living document.

*The report has three chapters. It writes each one as the work reaches it, and it keeps the earlier chapters exactly as they were — so the story stays honest.*

_Before · The diagnosis_  
**What's actually happening**  
The report opens with the investigation's work: a plain-language problem statement, the evidence that grounds it, and the root cause the jury landed on. This is the anchor everything else validates against.

- A written problem statement
- The grounded evidence chain
- The cited root cause
_During · The progress_  
**Where the work stands**  
As the team executes, the report gains status — which hypotheses held up, which solution was chosen, and which tasks are in flight. New docs, chats and meetings route in as scored evidence without anyone re-entering a thing.

- Hypotheses validated or dismissed
- The current solution, with its evidence
- Tasks in flight on the board
_After · The proof_  
**Did it work**  
The final chapter is measured, not asserted. The North-Star metric is locked as a baseline, the outcome is marked shipped, and the report shows the metric's real math and its movement — the proof the work paid off.

- The North-Star metric, locked
- The shipped outcome
- The measured proof, with its receipt
Nobody writes a status update. The report already knows the status — because it's the same document the work moves through.

### ▸ THE RECEIPT

**The measured result**  
## The "after" is a number, not a claim.

*When the report says it worked, it means it worked. Every tracked metric carries its exact formula, the window it was computed over, the sources it summed, and the confidence — all reproducible, run to run.*

**[ How a metric is derived ]**  
```
initiative IN-14 Checkout promo failure
metric checkout_success_rate
formula conversion / (conversion + checkout_failed)
baseline 65.1% at investigation time
latest 88.4% delta +23.3 pts
window Apr 1 – May 31 · replayed exact recipe
status ✓ shipped · tracking
```

### ▸ DASHBOARD

**Dashboard**  
## The whole workspace, in one glance.

*One screen that answers "where are we?" before your first coffee. Volume across the brain, the health of every connection, what's ready to decide, and where the team's time is going — pulled fresh in a single call.*

- KPI strip — signals, initiatives, and throughput at the top, live.
- Throughput chart — work moving through the five phases over time.
- Decision-ready initiatives — the ones waiting on you, surfaced first.
- Sync health — every integration's last sync, flagged if it's gone quiet.
- Where time goes — recent activity and the shape of the team's day.

> 🖼 **Visual placeholder:** visual: the Dashboard — KPI strip, throughput chart, sync-health list, decision-ready queue

### ▸ LAUNCHES

**Launches**  
## Post-ship outcomes, on one board.

*Every locked metric flows here as a tracked outcome. Launches is where you prove the work moved the needle — or catch it when it didn't — with the receipt one click away.*

_Improving_  
**Metrics that moved the right way**  
Tracked outcomes trending up against their locked baseline. Each one shows the delta, the current reading, and the initiative that shipped it.

`improving`  
_Regressing_  
**Outcomes to watch**  
A tracked metric slipping below baseline surfaces here before it's a surprise — so a rollback or a fresh investigation starts on time, not late.

`regressing`  
_Awaiting · Candidates_  
**Ready to track**  
Initiatives with a derived metric but no baseline yet — the ready-to-track candidates. Lock one and it joins the board as a live outcome.

`awaiting`  
#### Slice the outcomes the way you run.

Break the board down by owner to see whose bets are paying off, by impact to rank what mattered most, or by product to read the portfolio at a glance. Same numbers, grouped for the conversation you're actually having.

`by owner`  
`by impact`  
`by product`  
→ *From Measure to Launch*  

> 🖼 **Visual placeholder:** visual: the Launches outcomes board — improving / regressing / awaiting columns, each metric with its sparkline + delta

### ▸ REPORTS VIEW

**Reports view**  
## Consulting-grade reports, on demand.

*Synthesize a polished report straight from an initiative, or frame a new question and let Atmos assemble the answer from the graph. The structure a strategy team would hand a client — grounded in your own data, not a template.*

- From an initiative — turn a lifecycle into a shareable narrative in one step.
- From a question — ask fresh, and Atmos frames the report around the finding.
- Grounded throughout — every figure keeps its source and its recipe.
Note · The Reports view UI is built. The synthesis backend that generates a report from an initiative or a question is a next step — today the surface and the layout are in place ahead of the wiring.

> 🖼 **Visual placeholder:** visual: a synthesized report view — executive summary, evidence, recommendation, cited figures

### ▸ STAY IN SYNC

**Stay in sync**  
## Everyone knows what changed — and who changed it.

*Two surfaces keep the workspace honest: an Inbox that routes what needs you, and an Activity log that never forgets what happened.*

_Inbox_  
**Only what needs you**  
A notification center across eight kinds — meeting, mention, update, comment, signal, milestone, summary, and system. Swipe to archive or delete, and the count clears the moment you've seen it.

`meeting`  
`mention`  
`update`  
`comment`  
`signal`  
`milestone`  
`summary`  
`system`  
_Activity log_  
**A record you can trust**  
An immutable, timestamped audit of who did what in the workspace — connect a tool, run an investigation, lock a metric, change a role. Searchable, filterable by category, and scoped to your workspace alone.

`searchable`  
`category filters`  
`immutable`  
`per-workspace`  

> 🖼 **Visual placeholder:** visual: the Activity log — day-grouped timeline with actor avatars, integration logos, category filter rail

### ▸ THE THROUGH-LINE

**The through-line**  
## The investigation becomes the proof.

*One document carries the whole arc. Nothing gets copied into a deck at the end — the report is the work, and the proof was there the whole time.*

`Diagnosis → Progress → Shipped → Measured → Launch`

- **Starts as** The diagnosis — Problem statement, evidence, cited root cause.  **→**  **Grows into** Progress + status — Hypotheses held, solution chosen, tasks in flight.  **→**  **Ends as** A launch on the board IN-14 _(Built)_

Note · The Reports synthesis surface is built ahead of its backend; everything else here — Dashboard, Launches, Inbox, and the Activity log — is live and running in every workspace.

### ▸ FINAL CTA

**Get started**  
## Ship the fix. Prove it worked.

*Run an investigation, turn it into an initiative, and watch the report write itself from diagnosis to measured launch.*

**[ Start free ]**  
**[ Book a walkthrough ]**


---

# 8. Security & Trust — `security.html`

**Page title:** Security &amp; Trust — every fact has a receipt  
**Nav active:** Security  
**Meta description:** Atmos stores only grounded facts — each with its source span, confidence, and which check passed. Causality is derived fresh at query time. Every number returns its exact recipe. Walled-off workspaces, encrypted where it counts, audited end to end.

### ▸ HERO

**Trust & Security**  
## Every fact has a receipt. Nothing is invented.

Most AI tools ask you to trust the answer. Atmos hands you the evidence. It stores only grounded facts — each with its source, its confidence, and which check it passed — and derives causality fresh, never baked in. When it doesn't know, it says so.

**[ See how grounding works ]**  
**[ Talk to us about a review → ]**  
Grounded facts only · Derived, not invented · Walled-off workspaces · Audited end to end

> 🖼 **Visual placeholder:** visual: an answer with its receipt open — filter recipe, the query that ran, matched-row sample, confidence gate

### ▸ THE ANTI-HALLUCINATION FIREWALL

**The anti-hallucination firewall**  
## The graph holds facts. Nobody makes anything up.

*This is the core of the design, not a setting. Atmos separates two things most tools blur together: grounded facts, which are stored — and causal stories, which are derived fresh at query time and never written down.*

#### Stored: only what the source literally supports.

Every node and edge in the graph carries a receipt — the exact text span it came from, the signal ID, a confidence score, and which check let it in. A claim that the source doesn't actually support never reaches the graph. It's held back for review instead.

- Source span — the exact words the fact was extracted from.
- Signal ID — the one clean record it traces back to, always.
- Which check passed — grounding verified before it's written.
#### Derived: the "why," computed at the moment you ask.

"The v2.2.1 deploy caused the checkout failures" is never a stored fact — the data doesn't literally say that. What's stored is grounded: both events share the v2.2.1 entity; the error spike sits near the deploy in time. The causal story is proposed as a hypothesis with its evidence chain at query time — and checked before you see it.

```
question why are checkouts dropping?
answer v2.2.1 PromoValidationError
evidence sentry · posthog · jira · confluence
grounded ✓ every claim tied to a source span
causality DERIVED at query time — not stored
confidence medium (NLI-gated)
metric checkout_failed / (checkout_failed + conversion)
recipe exact filter + the query that ran
```

_Grounding lock_  
**A metric can only pick from real events**  
When Atmos derives a North-Star metric, it chooses from a closed menu — only the events the field index actually found in your data. The numerator and denominator sum grounded values. The model can't invent a metric, because it can't reach past what exists.

_Confidence gate_  
**Caps at "medium" unless entailed**  
An NLI check reads the root-cause sentence against the retrieved evidence. If the evidence doesn't verbatim entail the causal claim, confidence is capped at medium — never "high." So confidence is honest, and it doesn't flip from run to run.

_Honest refusal_  
**It says "I don't know"**  
Zero grounded evidence returns an honest "I have no evidence" — not a confident guess. Off-domain and nonsense questions are refused rather than fabricated. A question naming one tool stays anchored to that tool.

Every number carries its recipe · Counts don't arrive as bare figures. Each one returns the exact filter that produced it — the query that ran, the fields matched, a sample of the rows — with no silent transforms and no quiet truncation. If the count is capped, the receipt says so.

### ▸ DETERMINISM

**Determinism, by design**  
## Same question, same data, same answer.

*A finding you can't reproduce isn't evidence. Atmos is engineered so that asking the same question over the same data lands on the same answer — the route, the survivors, the confidence, and the primary hypothesis all hold steady.*

_01_  
**Seed-locked jury**  
Every jury vote runs at temperature 0 with a fixed seed — verified byte-identical across votes and keys. The reproducible relevance gate is a deterministic cosine score, not a coin flip.

_02_  
**Hypotheses cached to data**  
The preliminary hypotheses that steer the jury are cached on a stable key of (question, data signature). Same question over the same graph reuses the same hypotheses — new data invalidates the cache.

_03_  
**Reproducible scores**  
Relevance is scored by a deterministic embedding cosine with a measured floor — the same signal scores the same way every time, so the survivor set is stable.

_04_  
**Cached lookups**  
Data-lookup counts and the funnel scope they run over are cached and keyed to the data. Ask again and you get the same number — not a fresh scan that drifts.

Honest caveat · Some hosted reasoning models aren't byte-reproducible even at temperature 0. Atmos caches around that so answers stay stable within a conversation and across repeats; only minor prose wording can vary, never the route, the confidence, or the conclusion.

### ▸ DATA ISOLATION

**Data isolation**  
## Each workspace is walled off — at the database.

*Isolation isn't a filter on a shared table. Every workspace gets its own dedicated pair of databases: one for the operational data, one for the knowledge graph. A request bound to one workspace physically cannot read another's data.*

- A database per workspace — created fresh and empty, provisioned from the schema with no data carried over.
- Bound per request — each request is scoped to its workspace's databases and nothing else.
- Membership re-checked every call — a request never binds a workspace the caller isn't a current member of, closing any revoked-access window.
- Fail-closed — an authenticated user with no active workspace can't reach any data route. It refuses.
Shared by design · Integration connections are the one thing shared across your workspaces — connect a tool once, see it connected everywhere. The synced data stays isolated per workspace.

> 🖼 **Visual placeholder:** visual: two workspaces, each with its own DB pair — a request scoped to one, blocked at the other

### ▸ ENCRYPTION & AUTH

**Encryption & authentication**  
## Encrypted where it counts. Hardened from the first login.

*Credentials, sessions, and chat are protected with well-understood, modern primitives — nothing homegrown.*

_Passwords_  
**Argon2id, always**  
Passwords are hashed with Argon2id — the memory-hard, modern standard. Login responses are timing-equalized and don't reveal whether an account exists, so there's nothing to enumerate.

_Sessions_  
**Opaque & hashed at rest**  
A session is an opaque random token in an HttpOnly, Secure, SameSite cookie — never readable by page scripts. Only its hash is stored, so it's XSS-safe and instantly revocable. Resetting or changing a password revokes every session.

_At rest_  
**AES-256-GCM on secrets & chat**  
Integration credentials and Live Chat content are encrypted at rest with AES-256-GCM, authenticated per record. Secrets are never echoed back — detail views return a masked indicator, not the value.

_Single sign-on_  
**Google Sign-In, hardened**  
Google Sign-In uses the Authorization Code flow with PKCE and OIDC hardening — state-checked, single-use, no token in a redirect URL. Opt-in end-to-end encryption is available for one-to-one DMs.

### ▸ ROLES & PERMISSIONS

**Roles & permissions**  
## Five roles. An editable matrix.

*Every member holds one of five roles, each with a sensible default set of permissions over a catalog of capabilities — managing members, integrations, data, investigations, and more. The owner can tune any role's grants from a visual matrix.*

`Owner`  
`Admin`  
`Manager`  
`Engineer`  
`Viewer`  
- Owner-controlled — only the owner changes roles or toggles a role's permissions; the owner role is locked to full access.
- Per-workspace — matrix overrides are saved to the workspace, so each one runs its own policy.
- Enforced, not cosmetic — a non-owner attempting a privileged change is refused.
→ *See the Team & roles view*  

> 🖼 **Visual placeholder:** visual: the role × permission matrix — owner toggling cells, other roles read-only, owner column locked on

### ▸ AUDITED END TO END

**Audited end to end**  
## Who did what, when — on the record.

*Two separate, immutable trails. One for the work inside a workspace, one for platform administration. Nothing important happens without a timestamped entry.*

_Per workspace_  
**Activity log**  
A timestamped feed of every meaningful action in the workspace — the actor, the action, the target — searchable and filterable by category. Fire-and-forget, so it never slows a request, and it lives in the workspace's own database.

_Platform_  
**Admin audit trail**  
A separate append-only trail records every administrative mutation — the actor and role, the target, a before/after diff, the reason, and the origin. Read newest-first, filterable, with a diff view on every entry.

_Back office_  
**Admin Control Center**  
A standalone back-office app manages the whole platform — users, plans, discounts, rate limits, and the audit feed — under its own six-role admin RBAC. A non-super admin can't act on another admin, and can't self-deal.

Immutable · Audit entries are appended, not edited. The record of what happened stays exactly as it happened.

### ▸ THE PRINCIPLE

**The principle**  
*Grounded facts are stored. Causal stories are derived. When there's no evidence, it says so. That separation is the whole reason you can trust the answer. The Atmos anti-hallucination firewall*

### ▸ FINAL CTA

**Get started**  
## Ready for your security review.

*Bring your questions on isolation, encryption, roles, and audit. We'll walk your team through the architecture, receipt by receipt.*

**[ Talk to us about your security review ]**  
**[ See it in action → ]**  
Grounded in your data · Nothing invented · Audited end to end


---

# 9. Integrations — `integrations.html`

**Page title:** Integrations — the 18 tools behind your company brain  
**Nav active:** (none — footer + cross-links)  
**Meta description:** Connect the 18 SaaS tools your product team already runs on into one graph. Connect once, share across every workspace, and sync exactly the fields you choose — with test, disconnect, and full purge built in.

### ▸ HERO

**Integrations**  
## Eighteen tools. One graph.

Connect the SaaS tools your product already runs on. Connect once — shared across every workspace — and sync exactly the fields you choose. Every record becomes a signal in the same company brain.

**[ Connect your first tool ]**  
**[ How the brain is built → ]**  
Field-level control · Test before you sync · Purge to fully forget

> 🖼 **Visual placeholder:** visual: the connect-and-sync catalog — 18 source cards, connected status, field selector open

### ▸ THE CATALOG

**The catalog**  
## The eighteen, by category.

*Airbyte-grade connectors across every corner of your product stack — engineering, support, docs, analytics, payments, reliability. Each one lands in the same graph.*

_Engineering & issues_  
**Where the work is tracked**  
Issues, PRs, commits and branches — the ground truth of what's being built and fixed.

Jira · Linear · GitHub · GitLab

_Support_  
**What customers are hitting**  
Tickets and conversations — the earliest, most honest signal that something broke.

Zendesk · Intercom

_Communication_  
**Where the team talks**  
Channels and messages — the running commentary around every incident and decision.

Slack · Teams

_Docs & design_  
**Where intent is written down**  
Specs, pages, files and designs — the reasoning behind what shipped and why.

Notion · Confluence · Figma · Google Drive

_Product analytics_  
**What users actually did**  
Events, funnels and behavior — the telemetry that tells you a number moved.

Amplitude · Mixpanel · PostHog

_Payments_  
**What money did**  
Charges, subscriptions and outcomes — the bottom-line result of every checkout.

Stripe

_Reliability_  
**What went wrong, and when**  
Errors, traces and monitors — the exact moment and shape of a failure.

Sentry · Datadog

18 sources · 7 categories · one shared 768-dimension space where a GitHub commit and a Zendesk ticket sit next to each other.

### ▸ THE LIFECYCLE

**The connector lifecycle**  
## Connect, test, choose, sync. Disconnect and purge on your terms.

*A full Airbyte-style lifecycle for every source — nothing black-box. You decide what comes in, prove the connection works first, and can forget it completely.*

`Connect → Test → Choose fields → Sync → Disconnect → Purge`

`01` 
**Connect** 
*Add the credentials.*
- A data-driven form — one input per field the source actually needs
- Secrets stored encrypted; never echoed back
`02` 
**Test** 
*Prove it works.*
- One real authenticated call to the source
- Live, rejected, or unreachable — before a single sync
`03` 
**Choose fields** 
*Take only what you want.*
- A recursive tri-state field tree with nested subfields
- Fill-rate bars and ID cursor doc badges
`04` 
**Sync** 
*Pull the data.*
- Only your selected fields — plus the primary key and cursor
- Paginated, cursor-advancing, idempotent
`05` 
**Disconnect** 
*Pause without losing.*
- Removes the connection; keeps the data
- Cursors reset — reconnect and pick up where you left off
`06` 
**Purge** 
*Fully forget.*
- Deletes the source's data in both databases — raw and graph
- Shared entities and other tools left untouched
```
connect stripe · api_secret_key (encrypted at rest, never returned)
test GET api.stripe.com/v1 → ✓ live · auth accepted
fields charges → id, status, amount, customer, created (5 of 41)
sync 200 records · projected to selected fields · cursor advanced
purge atmos + atmos_kg cleared for stripe · shared entities preserved
```

Note · When live credentials aren't set, a source can still sync from its own stored snapshot — so you can explore the full flow before wiring real keys.

### ▸ WHAT EACH TOOL BECOMES

**One shape for everything**  
## Whatever the tool, it becomes the same three things.

*A Stripe charge and a Jira issue arrive in completely different formats. Atmos resolves both into one vocabulary — so they can sit in one investigation.*

- **Every record** becomes a Signal — Deduplicated, cleaned, embedded — the atomic unit of evidence, traceable back to its raw payload.  **→**  **Shared things** resolve to Entities — The same customer, version, or service appears once — even when four tools mention it differently.  **→**  **It all joins** the one graph — Grounded edges and ML-discovered topics — so the investigator can traverse instead of scanning everything.

*A GitHub commit, a Jira issue, and a Stripe charge that all touch v2.2.1 land on the same node — so one question can pull the whole chain.*

**[ See a signal's journey → ]**  

### ▸ SHARED, NOT SILOED

**Shared, not siloed**  
## Connect once. Connected everywhere.

*Integrations are the one thing that spans every workspace. Wire up a tool a single time and it shows connected in every workspace you belong to — no re-entering keys, no drift between teams.*

- One connection — the catalog, credentials, and stream selection live once, globally.
- Isolated data — the records themselves flow into each workspace's own private pair of databases.
- No leakage — a new workspace starts empty; the connection is shared, the graph is not.
→ *How isolation works*  

> 🖼 **Visual placeholder:** visual: one connection ⇢ connected across three workspaces, each with its own isolated graph

### ▸ FINAL CTA

**Get started**  
## Connect your first tool.

*Pick a source, choose your fields, and watch the graph build. One connection is all it takes to ask your first "why."*

**[ Start free ]**  
**[ How the brain is built ]**


---

# 10. Pricing — `pricing.html`

**Page title:** Pricing — start free, scale by seats and data  
**Nav active:** Pricing  
**Meta description:** Start free, then scale by seats, connected integrations, signals and storage. Four tiers from Free to Enterprise — connect a tool once and share it across every workspace, with your data isolated per-workspace and every number carrying a receipt.

### ▸ HERO

**Pricing**  
## Start free. Scale when it's working.

Begin on one workspace with a couple of tools connected and your first investigation running. Grow as your team, your integrations, and your signal volume grow — you only ever pay for what you use.

**[ See the plans ]**  
**[ See how it works → ]**  
No credit card to start · Metered by seats, integrations, signals & storage · Every number carries a receipt

### ▸ THE FOUR TIERS

**Four tiers**  
## Pick where you are today.

*Every plan is the same product — grounded, cited, provenance-locked. Higher tiers unlock more seats, more of the 18 connectors, more signal headroom, and the parts of the suite a whole team leans on.*

_Free_  
$0

To feel the loop end to end. Connect a tool, ask your first "why," see the graph build.

**[ Start free ]**  
- 1 workspace, your own isolated pair of databases.
- 2 connected integrations from the 18 sources.
- A capped signal budget to build the brain.
- Core Chat + one Deep Investigation lane.
- Community support.
_Team_  
$—

/seat/mo

For a product squad running the full five-phase loop across shared docs, chat and meetings.

**[ Start free ]**  
- Everything in Free, plus more seats.
- More connected integrations + higher signal limits.
- The full five-phase Initiative Engine.
- Pages, Live Chat & Calendar.
- Standard support.
`Most popular`  
_Business_  
$—

/seat/mo

For teams shipping and proving outcomes — every tool wired in, launches tracked, roles enforced.

**[ Start free ]**  
- Everything in Team, with many seats.
- All 18 integrations, higher signal & storage limits.
- Launches + Reports outcome views.
- Roles & permissions matrix.
- Priority support.
_Enterprise_  
Custom

For scale, procurement and security review — with the admin control center and a dedicated team.

**[ Talk to us ]**  
- Everything in Business, at unlimited scale.
- SSO / SAML posture & custom security review.
- Separate Admin Control Center.
- Dedicated support & onboarding.
- Invoicing & custom terms.
Note · Prices shown here are illustrative placeholders for this preview. Team, Business and Enterprise pricing is finalized on request — talk to us for your exact seat, integration and signal terms.

### ▸ HOW METERING WORKS

**The four dimensions**  
## You're billed on real usage.

*No vanity metrics. Atmos meters exactly the four things that scale with your team — and each one is a number you can see.*

_Dimension_  
**Seats**  
The people in your workspace — the same identity that shows across Team, Pages, Live Chat and initiatives.

_Dimension_  
**Integrations**  
The connected sources feeding your brain. Connect a tool once and it shows connected across every workspace.

_Dimension_  
**Signals**  
The clean, deduplicated records in your graph — the atomic unit of evidence an investigation reasons over.

_Dimension_  
**Storage**  
The virtual file registry — metadata and source pointers, never the original bytes stored inline.

→ *See how the brain is built*  

### ▸ WHAT'S IN EACH PLAN

**What's included**  
## Capabilities by pillar.

*The same six pillars run through every tier. Here's where each one turns on.*

_The Company Brain_  
- Graph Explorer, Data browser & data-flow walkthrough — every tier.
- 2 integrations on Free, more on Team, all 18 on Business & Enterprise.
_The Investigator_  
- Chat + one Deep Investigation lane — every tier, receipts on every count.
- Data Lookup, Web Search & Agentic lanes scale with your signal budget on Team+.
_The Initiative Engine_  
- The full five-phase loop — Identify → Validate → Decide → Act → Measure — from Team.
- My Tasks, task board & scheduling engine included wherever initiatives run.
_The Connected Workspace_  
- Pages, Live Chat, Calendar & Meetings from Team.
- Products, Workflows editor & Storage grow with the plan.
_The Living Report_  
- Dashboard, Inbox & Activity log — every tier.
- Launches & Reports from Business. Reports backend next
_Security & Isolation_  
- Per-workspace isolation, Argon2id + encrypted-at-rest — every tier.
- Roles & permissions from Business; SSO/SAML posture & Admin Control Center on Enterprise.
→ *Read the security posture*  

### ▸ FAQ

**Questions**  
## The honest answers.

**What counts as a signal?**  
A signal is one clean, deduplicated record from a connected tool — a Jira issue, a Stripe charge, a Slack message — after dedup and entity resolution. It's the atomic unit of evidence your graph and investigations reason over. Raw duplicates don't count; only the survivor does.

**Can I connect a tool once and use it across many workspaces?**  
Yes — connections are shared. Integrations are the one thing that lives above the workspace: connect Stripe or GitHub once and it shows connected in every workspace you belong to. You don't re-authenticate the same tool per workspace.

**Is my data isolated between workspaces?**  
Completely. Each workspace is its own pair of databases. A request can never read another workspace's data, and your membership is re-checked on every call. Chat, memory and the knowledge graph all live in the active workspace's own store.

**Do you train on my data? Is anything invented?**  
No. Atmos stores only grounded facts — each with its source text, its confidence, and which check it passed. Causality is derived fresh at query time, never baked in. When there's no evidence, it says so. Every number returns its exact filter recipe and the query that produced it.

**How does billing metering work?**  
You're metered on four real dimensions — seats, connected integrations, signals, and storage. Each is a number you can see in Settings → Plan & usage. Higher tiers raise those limits; nothing is a mystery line item.

**Can I start free and upgrade later?**  
Yes. Free is the full loop on one workspace with two tools and a capped signal budget — enough to connect a source, run an investigation, and turn the answer into an initiative. Upgrade when your team, your tools, or your signal volume outgrows it.

### ▸ FINAL CTA

**Get started**  
## Connect one tool. Ask your first "why."

*Start free today. See the graph build, run an investigation, and turn the answer into an initiative — no credit card, no commitment.*

**[ Start free ]**  
**[ Book a walkthrough ]**
