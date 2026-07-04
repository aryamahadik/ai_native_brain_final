# Atmos Website — Content Map (redesign spec)

> **What this is.** A page-by-page, section-by-section inventory of the Atmos
> marketing site: what content lives where, in what order, what data/components it
> uses, and which visual belongs in each slot. Hand this to a designer or to Claude to
> **redesign the site without losing any content**. The exact copy strings live in the
> `.html` files; this map is the skeleton + intent so nothing gets dropped.
>
> **How to read each page table:** columns are `#` (top-to-bottom order) · `Section` ·
> `Purpose` · `Eyebrow → Heading` (the verbatim kicker + title) · `Content & components`
> (what's inside + which building blocks) · `Visual slot` (the labeled placeholder — the
> image/animation to design) · `Links out`.
>
> **Global rule:** every page = sticky **Nav** → sections → **Final CTA** → **Footer**.
> Nav, mobile menu, and footer are identical on all pages (see §Global). All pages ship
> light + dark (toggle in nav).

---

## §Global — shared chrome (identical on every page)

| Element | Content | Notes for redesign |
|---|---|---|
| **Nav (sticky)** | Brand `● Atmos` · links: How it works · Initiatives · Workspace · Security · Pricing · theme toggle · `Sign in` (ghost) · `Get started` (primary orange) | Blurs/adds hairline on scroll. Active link gets `is-active`. Collapses to a hamburger → full-screen mobile sheet ≤900px. |
| **Mobile menu sheet** | Same 5 links + `Get started` | Full-screen overlay. |
| **Footer** | Brand + tagline; 4 link columns — **Product** (How it works, Initiatives, Workspace, Reports & Launches, Integrations) · **Platform** (Security, Trust & provenance, Pricing, Status) · **Company** (About, Careers, Blog, Contact) · **Get started** (Start free, Book a demo, Sign in); bottom bar: `© 2026 Atmos` + signature *"Grounded in your data · Nothing invented"* | Dark ink panel on every page. |
| **Design tokens** | Warm-paper ground `#f4f6f8`, ONE orange accent `#ff6300`, near-black ink `#1b1815`; **Inter** (voice) + **IBM Plex Mono** (numbers/IDs/formulas) | All in `styles.css`. Marketing type scale is larger than the app. |
| **Component kit** (classes in `styles.css`) | sections (`--tint`/`--fill`/`--ink`), hero, `split` rows, `card` grids, `phases` + `phase-track`, `flow` rows (source→becomes→lands, with Built/Partial badge), `lanes`, `receipt` (mono trust block), `stats`, `pill`/`id-chip`, `viz` placeholders, `logo-chip` | Reuse these; don't invent classes. |

---

## 1 · Home — `index.html`
**Title:** *Atmos — Ask why. Get a cited answer.* · **Nav active:** brand · **Job:** the whole story in one scroll.

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot | Links |
|---|---|---|---|---|---|---|
| 1 | Hero | Hook | *The company brain for product teams* → **Ask why. Get a cited answer.** | Subhead (18 tools → brain → investigator → plan) · CTAs `Start free`, `See how it works →` · mono reassurance line | *The investigator answering "why are checkouts dropping?" — live reasoning timeline + cited case file* | how-it-works |
| 2 | Trust strip | Breadth | *One graph across every tool your product runs on* | **18 integration logo-chips** (colored dots) | — | — |
| 3 | Problem → idea | Tension | *Why Atmos* → **You have every tool. You still can't answer "why."** | One paragraph: scattered evidence → one graph reasoned over for you | — | — |
| 4 | Pillar: Company Brain | Data story | *The Company Brain* → **Every tool you use, resolved into one graph.** | Signals / Entities / Topics as 3 ticked lines (feature-list) | *Force-directed knowledge graph, colored by integration & entity type* | how-it-works |
| 5 | Pillar: Investigator | AI story | *The Investigator* → **Ask a question. Watch it investigate.** | 4 lane cards (Deep investigation, Data lookup, Web search, Agentic) | *R0→R11 reasoning timeline building live, then the cited case file* | how-it-works#investigate |
| 6 | The Spine (ink) | Core loop | *The Initiative Engine* → **From "why is this happening" to "here's what shipped."** | `phase-track` + **5 phase cards** (Identify/Validate/Decide/Act/Measure), each = question + 3 bullets | — | initiatives |
| 7 | Pillar: Connected Workspace | Daily use | *The Connected Workspace* → **The whole product suite — wired to the work.** | 3 cards: Pages (Notion) · Live Chat (Slack) · Meetings (Google Meet) | — | workspace |
| 8 | Connective Tissue | The magic | *The Connective Tissue* → **Evidence travels on its own.** | **5 flow rows** (page→Validate, chat→Validate, meeting→Validate+Pages, solution→Decide+ledger, investigation→initiative) all Built-badged + honest meeting-invite note | — | — |
| 9 | Pillar: Living Report | Outcomes | *The Living Report* → **A report that keeps up with the work.** | Before/During/After as 3 numbered lines | *An initiative report evolving — diagnosis → progress → measured result* | reports |
| 10 | Trust / receipts (ink) | Proof | *Trust & Provenance* → **Every number has a receipt.** | **`receipt` block**: grounded metric (formula, value 65.1%, sources, confidence, 917,623 rows) | — | security |
| 11 | Security | Enterprise | *Security & Isolation* → **Enterprise-grade from the first login.** | 4 cards: isolation, encryption, roles, audit | — | — |
| 12 | Final CTA | Convert | *Get started* → **Connect one tool. Ask your first "why."** | `Start free` · `Book a walkthrough` | — | — |

---

## 2 · How it works — `how-it-works.html`
**Title:** *How Atmos works — from connection to shipped outcome* · **Nav active:** How it works · **Job:** the linear end-to-end journey.

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame the journey | *The end-to-end journey* → (hero title) | Lede on the whole arc | *Full journey as one horizontal track — Connect → Brain → Investigate → Initiative → Travel → Measure* |
| 2 | Step 01 | Connect | *Step 01 · Connect* → **Plug in your eighteen tools.** | Airbyte-grade lifecycle; connect once, shared; field selector | *Connect & Sync catalog → detail panel → recursive field-selection tree with fill-rate bars* |
| 3 | Step 02 | Brain builds | *Step 02 · The brain builds itself* → **Raw records become one graph.** | Signals → Entities → Topics hierarchy | *Raw payloads → Signals → resolved Entities → self-organizing Topic hierarchy* |
| 4 | Step 03 (`#investigate`) | Ask why | *Step 03 · Ask why* → **Ask a question. Watch it investigate.** | Decompose→scope→recall→jury→debate→synthesize; 4 lanes; "every number a receipt" | *Live reasoning timeline building stage by stage, then the cited case file* |
| 5 | Step 04 | Finding → initiative | *Step 04 · The finding becomes an initiative* → **One click turns the answer into a plan.** | `IN-n` seeded at Identify; the 5-phase track intro | *Case file collapsing into a structured IN-n card, opened at Identify* |
| 6 | Step 05 | Evidence travels | *Step 05 · Evidence travels* → **Work made anywhere routes to the right initiative.** | **6 flow rows** (all 5 travel flows + through-line) + honest partial-auto-invite note | — |
| 7 | Step 06 | Ship & measure | *Step 06 · Ship & measure* → **Ship the fix. Prove it worked.** | Solution→tasks→metric locks→Launches | *Task board → metric locking as baseline → growth sparkline → Launches outcomes view* |
| 8 | Final CTA | Convert | *Get started* → **Connect one tool. Ask your first "why."** | CTAs | — |

---

## 3 · Initiatives — `initiatives.html`
**Title:** *Initiatives — the five-phase engine that ships the fix* · **Nav active:** Initiatives · **Job:** the deep dive on the core loop.

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *The Initiative Engine* → (hero) | All-on `phase-track` | — |
| 2 | The idea | Why | *Why an engine* → **The investigation becomes the initiative.** | Positioning para | — |
| 3 | How created | Two ways in | *Two ways in* → **Created from an investigation — or by hand.** | Investigation path + manual; **ID scheme** `IN-n / IN-n-H1 / IN-n-S1 / IN-n-T1` (id-chips) | — |
| 4 | Spine overview | Orient | *The Spine* → **Five phases. One question each.** | Phase summary row | — |
| 5 | Phase 01 | Identify | *Phase 01 · Identify* → **What's actually happening?** | `grid--3` You do / Atmos does / Carries forward + specifics (problem statement, clusters, source mix) | *Identify view — problem statement, related/noise clusters, source-mix by integration* |
| 6 | Phase 02 | Validate | *Phase 02 · Validate* → **Is the diagnosis sound?** | Triad + hypothesis cards, correlation ledger, candidate metric | *Validate view — confidence-scored hypothesis cards + correlation ledger (cosine) + candidate metric* |
| 7 | Phase 03 | Decide | *Phase 03 · Decide* → **What's the fix?** | Triad + default/signal-born solutions, supports/contradicts, current-solution | *Decide view — solution cards with supports/contradicts + current-solution pick* |
| 8 | Phase 04 | Act | *Phase 04 · Act* → **Who builds it, and when?** | Triad + Kanban, Gantt, 3 flow state machines, decomposer, git auto-transition | *Act view — Kanban + Gantt + the three tech/design/non-tech flow state machines* |
| 9 | Phase 05 | Measure | *Phase 05 · Measure* → **Did it work?** | Triad + metric math card, lock-as-baseline, snapshots, status, sparkline | *Measure view — metric math card, lock bar, snapshots, status + sparkline* |
| 10 | Tracking metric | North-Star | *The Tracking Metric* → **One North-Star, derived at the moment the cause is found.** | **`receipt`** with formula + numerator/denominator | — |
| 11 | My Tasks | Personal queue | *My Tasks* → **One personal queue across every initiative.** | Cross-initiative queue → task drawer | *My Tasks — cross-initiative personal queue, rows link to Act task drawer* |
| 12 | Evidence travels | Connective tissue | *The Connective Tissue* → **Evidence routes into the right phase on its own.** | **4 flow rows** | — |
| 13 | Through-line | Close loop | *The through-line* → **The investigation opens it. The metric closes it.** | Summary | — |
| 14 | Final CTA | Convert | *Get started* → **Run one investigation. Ship one measured fix.** | CTAs | — |

*(Components: 5 phase cards · 18 small cards [the You-do/Atmos-does/Carries-forward triads] · 1 receipt · 4 flow rows.)*

---

## 4 · The Connected Workspace — `workspace.html`
**Title:** *The Connected Workspace — docs, chat, and meetings wired to the work* · **Nav active:** Workspace.

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *The Connected Workspace* → (hero) | Lede | *A Page, a Live Chat channel, and a video meeting, each with a "tag to initiative" thread* |
| 2 | Through-line | Why different | *Why it's different* → **Every surface routes back to the initiative.** | Positioning | — |
| 3 | Pages | Notion-grade | *Pages · like Notion* → **Docs with real structure — and a live line to the work.** | 20+ blocks, DB views, subpages, comments, live initiative block + **tag flow** (page → scored signal → Validate) | *A Page in the block editor — inline DB view + a live initiative-dashboard block* |
| 4 | Live Chat | Slack/Discord | *Live Chat · like Slack & Discord* → **Team chat where a message can become evidence.** | Channels/DMs/threads/reactions/presence + **tag flow** (mention → correlated evidence → Validate); E2EE-DM skip note | *A Live Chat channel with threads, presence dots, reactions, "mention an initiative" picker* |
| 5 | Meetings & Calendar | Google Meet | *Meetings & Calendar · like Google Meet* → **Meetings that write themselves into the record.** | Calendar + LiveKit + transcription → signal + summary page; **honest partial note on auto-invite** | *Week-view calendar + LiveKit room with live transcript, "linked to IN-42"* |
| 6 | My Tasks | Personal queue | *My Tasks* → **Everything assigned to you, in one queue.** | Cross-initiative queue | *My Tasks — cross-initiative queue → task drawer* |
| 7 | Products | Portfolio | *Products* → **A portfolio view of everything you ship.** | Per-product health, PRD codes, coverage + Workflows editor | *Per-product Workflows editor — recolorable, reorderable task-ladder stages* |
| 8 | Storage | Registry | *Storage* → **A file registry — not a file dump.** | Metadata-only, system folders, source pointers, previews, starring | *Storage — system folders, source pointers with previews + starring, metadata-only* |
| 9 | Presence & status | Everywhere | *Presence & status* → **One status, everywhere it matters.** | 5 statuses drive presence + notification policy | — |
| 10 | Closing | Routes back | *The through-line* → **One workspace. One destination.** | Closing flow + callout | — |
| 11 | Final CTA | Convert | *Get started* → **Write it, say it, meet on it. It all feeds the work.** | CTAs | — |

---

## 5 · The Company Brain — `brain.html`
**Title:** *The Company Brain — every tool, resolved into one graph* · **Nav active:** (none; footer + cross-links).

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *The Company Brain* → (hero) | Lede | *Force-directed knowledge graph, colored by integration & entity type, node-inspection panel* |
| 2 | Ingestion | Connect/sync | *Ingestion* → **Connect a tool. Sync exactly the fields you want.** | Connector lifecycle + field selector | *Recursive tri-state field selector — nested checkboxes, fill-rate bars, ID/cursor/doc badges* |
| 3 | Three layers | Signals/Entities/Topics | *The three layers* → **Signals, entities, topics.** | `grid--3` with defs | — |
| 4 | Entity resolution (ink) | The magic | *Cross-tool entity resolution* → **The same thing, once.** | Acme = acme.com = one node + **receipt** (resolved-from) | — |
| 5 | Explore it | Graph + Data | *Explore it* → **Two ways to see everything.** | Graph Explorer + Data browser splits | *Graph Explorer (node selected + neighbors)* · *Data browser (filterable table, facet rail, row drawer)* |
| 6 | Signal → node | Provenance | *See how a signal became a node* → **Every node shows its real journey.** | `phase-track` + flow: raw→dedup→embed→route→extract→verify→resolve→topic | — |
| 7 | Grounded by design | Trust | *Grounded by design* → **The graph holds facts. Never opinions.** | Facts w/ span+confidence; causality derived at query time + **receipt** | *(→ security#provenance)* |
| 8 | Final CTA | Convert | *Get started* → **Connect one tool. Watch the graph build.** | CTAs | — |

---

## 6 · The Investigator — `investigator.html`
**Title:** *The Investigator — ask why, get a cited answer* · **Nav active:** (none).

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *The Investigator* → (hero) | Lede | *"why are checkouts dropping?" — live reasoning timeline, then the cited case file* |
| 2 | Intro | Contrast | *Why it's different* → **A dashboard shows you a line dropping. The Investigator tells you why.** | Positioning | — |
| 3 | How it thinks | The pipeline | *How an investigation thinks* → **Eight moves from question to answer.** | `flow`: Route→Decompose→Scope→Recall→Judge→Debate→Synthesize→Gate (R-codes de-emphasized) | — |
| 4 | The case file | What you get | *The case file* → **What you get back.** | Root cause, hypotheses, impact, confidence, citations + **receipt** | — |
| 5 | Measured, not guessed (ink) | Rigor | *Measured, not guessed* → **Every count carries its recipe.** | Recipes, ~917,623-row scale, closed-menu metric lock + **receipt** | — |
| 6 | Six lanes | Routing | *One question box, the right tool* → **The Investigator isn't one lane.** | **6 lane cards**: Deep investigation, Data lookup, Web search, AI web scraping, Agentic chat, Codebase analyst | — |
| 7 | It's honest | Trust | *It's honest* → **The hard part isn't answering. It's refusing to make things up.** | 4 trust cards + callout | *(→ security#provenance)* |
| 8 | Final CTA | Convert | *Get started* → **Ask your first "why." Watch it investigate.** | CTAs | — |

---

## 7 · Reports & Launches — `reports.html`
**Title:** *Reports & Launches: the living report and the proof it shipped* · **Nav active:** (none).

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *The Living Report* → (hero) | Lede | *An initiative report evolving in place — diagnosis → progress → measured result, timestamped* |
| 2 | The idea | Why alive | *Why the report is alive* → **A finding shouldn't die in a chat window.** | Positioning | — |
| 3 | Before/During/After | The arc | *The arc* → **Before, during, after — one living document.** | `grid--3` (diagnosis / progress+status / measured result) — the top-consulting living report | — |
| 4 | The receipt | Proof | *The measured result* → **The "after" is a number, not a claim.** | **`receipt`** reproducible metric | — |
| 5 | Dashboard | Glance | *Dashboard* → **The whole workspace, in one glance.** | KPI strip, throughput, sync health, decision queue | *Dashboard — KPI strip, throughput chart, sync-health list, decision-ready queue* |
| 6 | Launches | Outcomes | *Launches* → **Post-ship outcomes, on one board.** | improving/regressing/awaiting; slices by owner/impact/product | *Launches outcomes board — improving/regressing/awaiting columns, each metric w/ sparkline* |
| 7 | Reports view | On demand | *Reports view* → **Consulting-grade reports, on demand.** | Synthesized report; **honest note: UI built, backend next** | *Synthesized report — exec summary, evidence, recommendation, cited figures* |
| 8 | Stay in sync | Awareness | *Stay in sync* → **Everyone knows what changed — and who changed it.** | Inbox (8 kinds) + Activity log | *Activity log — day-grouped timeline, actor avatars, integration logos, category rail* |
| 9 | Through-line | Close | *The through-line* → **The investigation becomes the proof.** | Summary | — |
| 10 | Final CTA | Convert | *Get started* → **Ship the fix. Prove it worked.** | CTAs | — |

---

## 8 · Security & Trust — `security.html`
**Title:** *Security & Trust — every fact has a receipt* · **Nav active:** Security.

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *Trust & Security* → (hero) | Lede | *An answer with its receipt open — filter recipe, the query that ran, matched-row sample, confidence gate* |
| 2 | Firewall (`#provenance`) | Core promise | *The anti-hallucination firewall* → **The graph holds facts. Nobody makes anything up.** | **`receipt`** + grid: grounding-lock, confidence-gate, honest-refusal | — |
| 3 | Determinism | Consistency | *Determinism, by design* → **Same question, same data, same answer.** | Proof-point grid (seed-locked jury, cached hypotheses, reproducible scores) | — |
| 4 | Data isolation | Walls | *Data isolation* → **Each workspace is walled off — at the database.** | Per-workspace DB pair; membership re-checked | *Two workspaces, each its own DB pair — request scoped to one, blocked at the other* |
| 5 | Encryption & auth | Security | *Encryption & authentication* → **Encrypted where it counts. Hardened from the first login.** | Argon2id, hashed sessions, AES-256-GCM, OIDC/PKCE | — |
| 6 | Roles & permissions | Access | *Roles & permissions* → **Five roles. An editable matrix.** | owner/admin/manager/engineer/viewer + matrix | *Role × permission matrix — owner toggling cells, others read-only, owner column locked* |
| 7 | Audited | Accountability | *Audited end to end* → **Who did what, when — on the record.** | Activity log + admin audit trail + Admin Control Center | — |
| 8 | The principle | Signature | *The principle* → (statement) | Closing principle | — |
| 9 | Final CTA | Convert | *Get started* → **Ready for your security review.** | CTA | — |

---

## 9 · Integrations — `integrations.html`
**Title:** *Integrations — the 18 tools behind your company brain* · **Nav active:** (none).

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *Integrations* → (hero) | Lede | *Connect-and-sync catalog — 18 source cards, connected status, field selector open* |
| 2 | The catalog | The 18 | *The catalog* → **The eighteen, by category.** | **7 category cards** + **18 logo-chips**: Engineering (Jira, Linear, GitHub, GitLab) · Support (Zendesk, Intercom) · Comms (Slack, Teams) · Docs & design (Notion, Confluence, Figma, Drive) · Analytics (Amplitude, Mixpanel, PostHog) · Payments (Stripe) · Reliability (Sentry, Datadog) | — |
| 3 | The lifecycle | Ops | *The connector lifecycle* → **Connect, test, choose, sync. Disconnect and purge on your terms.** | `phase-track` + 6 `phases` (connect/test/choose fields/sync/disconnect/purge) + **receipt**; snapshot-fallback note | — |
| 4 | What each becomes | One shape | *One shape for everything* → **Whatever the tool, it becomes the same three things.** | `flow`: records → Signals → Entities → one graph | — |
| 5 | Shared, not siloed | Reuse | *Shared, not siloed* → **Connect once. Connected everywhere.** | One connection across all workspaces | *One connection ⇢ connected across three workspaces, each its own isolated graph* |
| 6 | Final CTA | Convert | *Get started* → **Connect your first tool.** | CTA | — |

---

## 10 · Pricing — `pricing.html`
**Title:** *Pricing — start free, scale by seats and data* · **Nav active:** Pricing.

| # | Section | Purpose | Eyebrow → Heading | Content & components | Visual slot |
|---|---|---|---|---|---|
| 1 | Hero | Frame | *Pricing* → (hero) | Lede | — |
| 2 | The four tiers | Plans | *Four tiers* → **Pick where you are today.** | `grid--4` cards: **Free / Team / Business (Most popular) / Enterprise**; illustrative prices + muted note | — |
| 3 | Metering | Honesty | *The four dimensions* → **You're billed on real usage.** | seats · integrations · signals · storage | — |
| 4 | What's included | Comparison | *What's included* → **Capabilities by pillar.** | Capabilities by pillar × tier; Reports backend `Partial` badge | — |
| 5 | FAQ | Objections | *Questions* → **The honest answers.** | 6 Q&As (what's a signal, shared tools, isolation, no training/no invention, metering) | — |
| 6 | Final CTA | Convert | *Get started* → **Connect one tool. Ask your first "why."** | CTAs | — |

*(20 cards total = 4 tier cards + comparison/FAQ blocks.)*

---

## §Cross-reference — where each piece of content lives ("what data, and where")

Use this to make sure a redesign preserves every product concept and to see where a
concept is repeated (so you can keep messaging consistent).

| Content / concept | Primary page | Also appears on |
|---|---|---|
| **Hero promise** "Ask why. Get a cited answer." | Home (hero) | Investigator (intro), How-it-works (step 03), Home final CTA |
| **The 18 integrations** (list) | Integrations (catalog) | Home (trust strip, logo-chips) |
| **Connector lifecycle** (connect/test/choose/sync/disconnect/purge) | Integrations (lifecycle) | How-it-works (step 01), Brain (ingestion) |
| **Field selector** (tri-state, fill-rate bars, badges) | Brain (ingestion) | How-it-works (step 01), Integrations (hero visual) |
| **Signals / Entities / Topics** (the 3 layers) | Brain (three layers) | Home (pillar 1), How-it-works (step 02), Integrations (what each becomes) |
| **Cross-tool entity resolution** | Brain (entity resolution) | Home (pillar 1 bullets) |
| **Graph Explorer + Data browser** | Brain (explore it) | Home (pillar 1 visual) |
| **Signal→node walkthrough** (provenance journey) | Brain (signal→node) | — |
| **The Investigator** / how it thinks (8 moves) | Investigator (how it thinks) | Home (pillar 2), How-it-works (step 03) |
| **The case file** (root cause, hypotheses, impact, cites) | Investigator (case file) | Home (hero visual), How-it-works (step 03) |
| **The 6 lanes** (deep/lookup/web/scrape/agentic/codebase) | Investigator (six lanes) | Home (4 lanes card), How-it-works (step 03, brief) |
| **Measured impact / recipes / 917,623-row scale** | Investigator (measured) | Home (receipt), Security (firewall) |
| **The 5-phase spine** (Identify→Measure) | Initiatives (per-phase sections) | Home (spine), How-it-works (steps 04–06) |
| **Initiative creation** (investigation + manual) | Initiatives (how created) | How-it-works (step 04) |
| **ID scheme** (IN-n / -H1 / -S1 / -T1) | Initiatives (how created) | — |
| **Hypotheses & correlation ledger** | Initiatives (Validate) | Investigator (case file) |
| **Solutions** (default + signal-born, supports/contradicts) | Initiatives (Decide) | Connective-tissue flows (all pages) |
| **Act** (Kanban, Gantt, flow state machines, decomposer) | Initiatives (Act) | How-it-works (step 06) |
| **Tracking metric / baseline / snapshots** (North-Star) | Initiatives (tracking metric) | Home (receipt), How-it-works (step 06), Reports (receipt), Investigator (measured) |
| **My Tasks** | Initiatives (My Tasks) + Workspace (My Tasks) | — |
| **The 5 travel flows** (page/chat/meeting/solution/investigation → phase) | Home (connective tissue) | How-it-works (step 05), Initiatives (evidence travels), Workspace (per-surface tag flows) |
| **Pages** (Notion-grade + tag→Validate) | Workspace (Pages) | Home (workspace pillar) |
| **Live Chat** (Slack/Discord + mention→Validate) | Workspace (Live Chat) | Home (workspace pillar) |
| **Meetings & Calendar** (Google Meet + transcript→signal) | Workspace (Meetings) | Home (workspace pillar), How-it-works |
| **Meeting auto-invite reporter/owner** — ⚠ PARTIAL | Workspace (Meetings, honest note) | Home (connective note), How-it-works (step 05 note) |
| **Products + Workflows editor** | Workspace (Products) | — |
| **Storage** (metadata-only) | Workspace (Storage) | — |
| **Presence & status** (5 statuses) | Workspace (Presence) | — |
| **The living report** (Before/During/After) | Reports (arc) | Home (living report pillar) |
| **Dashboard** | Reports (Dashboard) | — |
| **Launches** (improving/regressing/awaiting) | Reports (Launches) | How-it-works (step 06) |
| **Reports view** — ⚠ UI built, backend next | Reports (Reports view, honest note) | Pricing (comparison badge) |
| **Inbox (8 kinds) + Activity log** | Reports (stay in sync) | Security (audited) |
| **Anti-hallucination firewall / provenance / receipts** | Security (#provenance) | Home (trust receipt), Brain (grounded), Investigator (honest) |
| **Determinism** | Security (determinism) | Investigator (honest) |
| **Data isolation** (per-workspace DBs) | Security (isolation) | Home (security card), Integrations (shared-not-siloed) |
| **Encryption & auth** (Argon2id, AES-256-GCM, OIDC) | Security (encryption) | Home (security card) |
| **Roles & permissions** (5 roles + matrix) | Security (roles) | Home (security card), Team → (not a page; noted in strategy) |
| **Audit + Admin Control Center** | Security (audited) | Reports (activity log) |
| **Pricing tiers & metering** — ⚠ illustrative | Pricing | — |

---

## §Visual-slot inventory (every image/animation to design)

All placeholders are `.viz` frames with a mono caption. Design one asset per slot; keep
them calm, aligned, and precise (the brand promise is *certainty*).

- **Home:** hero investigation · KG graph · R0→R11 timeline · living report evolving · (receipt is rendered, no image).
- **How it works:** journey track · connect+field tree · raw→topic · live timeline+case file · case file→IN-n card · task board→metric→Launches.
- **Initiatives:** 5 phase-view visuals (Identify / Validate / Decide / Act / Measure) · My Tasks queue.
- **Workspace:** workspace overview · Page editor · Live Chat channel · calendar+LiveKit room · My Tasks · Workflows editor · Storage registry.
- **Brain:** KG graph · field selector · Graph Explorer · Data browser.
- **Investigator:** hero timeline+case file.
- **Reports:** report evolving · Dashboard · Launches board · synthesized report · Activity log.
- **Security:** answer+receipt · two-workspace isolation · role×permission matrix.
- **Integrations:** connect-and-sync catalog · one-connection-across-workspaces.
- **Pricing:** none (pure content).

---

## §Redesign guardrails (carry these forward)

1. **Keep the vocabulary** — Signal, Entity, Topic, Initiative (`IN-n`), Hypothesis
   (`IN-n-H1`), Solution (`IN-n-S1`), Task (`IN-n-T1`), Case file, Tracking metric,
   Baseline, Launch, Lane. (Full glossary in `CONTENT_STRATEGY.md §9`.)
2. **One orange accent** per section, on the single most important element. Numbers,
   IDs, and formulas stay in IBM Plex Mono.
3. **Honesty ledger** — never remove the ⚠ notes on: meeting **auto-invite** (partial),
   **Reports** backend (UI built, backend next), **Help** (stub, footer only), and
   **pricing** (illustrative). See `CONTENT_STRATEGY.md §11`.
4. **The 5 travel flows are the soul** — the redesign must keep them legible (they read
   as Source → Becomes → Lands-in-phase, each Built/Partial-badged).
5. **Every page ends** on a Final CTA + the shared footer; nav/footer stay identical.
6. Full copy strings live in the `.html` files; this map guarantees nothing is lost.
