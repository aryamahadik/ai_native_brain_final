# Vernais — Complete Product Details
**For: Motion Graphic Video**
**Company: Atmosphor** | **Product: Vernais**
**Tagline: Know what to build next.**

---

## 1. THE PROBLEM VERNAIS SOLVES

Product managers today run 8 or more SaaS dashboards simultaneously: Jira, Sentry, Stripe, Amplitude, Mixpanel, Slack, Zendesk, GitHub, Confluence, and more. Each tool shows its own slice. None of them answers the question that actually matters:

> **"Why is this happening — and what should I build next?"**

The result: hours of tab-switching, manual correlation, copy-paste summaries, and gut-feel guesses. A wrong cause costs a sprint. Engineers chase a bug that was never there. The real problem keeps running.

Vernais is built on one principle: **a PM should never have to guess at causes.**

---

## 2. WHAT VERNAIS IS

**Vernais is an AI product intelligence platform** — described as "Cursor for Product Managers." It is the tool that tells you not just what is happening across your tools, but **why**, and what to do about it.

It does two things other tools don't:

1. **Builds a knowledge graph (Company Brain)** — a living map of your product's data across 40 integrations, where every piece of evidence carries a receipt.
2. **Reasons over that graph (The Investigator)** — walks the evidence, proposes a cited root cause, and turns it into tracked, measurable work.

**The through-line: one investigation opens the work. One locked metric closes it.**

---

## 3. COMPANY BRAIN — THE KNOWLEDGE GRAPH

### What It Is
The Company Brain is a knowledge graph built from your connected tools. It is what the AI reads instead of reading all 100,000+ records in every tool.

### 3 Node Types

| Node | What it is |
|------|-----------|
| **Signal** | One clean, deduplicated record from one connected tool (a Jira issue, a Slack message, a Stripe charge, a Sentry error). Duplicates are removed. Every signal keeps its original record underneath. |
| **Entity** | One real-world thing that many records talk about: a customer, a version, a service, a bug, a promo code. Stripe's "Acme Corp" and Zendesk's "acme.com" resolve to ONE entity. Entities are the cross-integration glue. |
| **Topic** | A cluster of related records, grouped by math — not by hand. Example: "Promo-code failure at checkout." Named from phrases in the members' own text. Never invented. |

### How Cross-Integration Linking Works
A Jira ticket mentions `v2.2.1`. A GitHub commit mentions `v2.2.1`. A Stripe charge carries `v2.2.1`. Three tools that have never heard of each other. Vernais resolves all 3 mentions to one shared entity — now those records are connected. You can audit the merge: open an entity and read "Resolved from N mentions."

### 4 Evidence Link Types (Strongest First)

| Link | What makes it | What it may do |
|------|--------------|----------------|
| REFERENCES | Text literally names the other record — "fixed in PR #42" | Assert — it is a hard link |
| SHARED_ENTITY | Both records point at the same resolved thing — both mention `v2.2.1` | Assert — it is a hard link |
| SIMILAR_TO | Two records read alike by a measured similarity score | Rank only, never assert |
| TEMPORAL_NEAR | They happened close together in different tools | Rank only, never assert |

**Hard links are what the AI can build an argument on. Ranking links only decide what is worth looking at next.**

### The Anti-Hallucination Rule
The graph **never stores "X caused Y."** Your data never says that. A Jira ticket says there is a promo bug. A commit says the cart changed. A Stripe charge says a payment failed. Not one of those records says one thing broke another. Causality is **derived fresh at query time** — never stored.

### Topic Discovery (How ML Groups Data)
- 40 integrations, all in one shared 768-dimensional embedding space
- Related meanings cluster together automatically
- `promo@checkout` vs `discount@checkout` = cosine 0.91 → same topic
- `checkout` vs `cart bug` = cosine 0.64 → siblings under one umbrella
- `checkout` vs `payroll` = cosine 0.30 → unrelated, different tree
- Hierarchy: HDBSCAN clustering → leaf topics → agglomerative merge of leaf centroids → umbrella topics
- Names: lifted from real phrases in the members' own text — never invented

### Graph Explorer
- Interactive viewer with dark and light themes
- Color by entity type or integration
- Size by connection degree
- Click to see neighbor records, facts, full signal text, source payload
- 18 integration filters, 13 entity type filters, dynamic max-node slider
- Data-flow walkthrough: pick any signal and see its real journey raw → dedup → embed → route → extract → verify → resolve → KG-write → topic

### Data Browser
- Full-screen table of all knowledge graph nodes
- Tabs: All / Signals / Entities / Topics
- Filters: Integration, Entity type, Stream, Lane
- Live search (280ms debounce), sort by Name / Most recent / Most connected
- Click any row → detail drawer: meta grid, full signal text, source payload, resolved-from mentions, facts, clickable neighbors, raw JSON

---

## 4. THE INVESTIGATOR — AI ROOT-CAUSE ENGINE

### What It Does
Ask a "why" question in chat. The AI reads your Company Brain, walks the evidence, and returns a **cited Case File** with a root cause you can act on. This is not a chatbot summarizing your data. This is structured reasoning over a knowledge graph.

**Time per investigation: a few minutes end-to-end.**

### The 11-Stage RJR Algorithm

| Stage | Name | What Happens |
|-------|------|-------------|
| R0 | Router | Classifies question: lookup / investigation / chat |
| R1 | Decompose | Breaks your question into 3 to 5 sub-questions |
| R2/R3 | Scope + anchors | Matches your words to the closest topics in your graph; enters the right neighborhood |
| R3.5 | Prelim hypotheses | Writes 2 to 4 competing explanations before reading any evidence |
| R4 | Personalized PageRank recall | Traverses the graph from anchors, edge-trust weighted, hub-penalized; surfaces the most relevant records |
| **R5** | **Node Jury** | **The heart of the system — each candidate record is judged one at a time** |
| R6 | Consensus frontier | Keeps only the in-scope survivors with consensus |
| R7 | PCST bound | Bounds the subgraph |
| R8 | Hypothesize | Reasons from the query-time timeline; generates the primary explanation |
| R9 | PM vs Engineer debate | Two AI agents argue the case; strengthens the answer |
| R10 | Cited synthesis | Writes the final answer with clickable citations |
| R11 | DeBERTa-NLI gate | Checks every claim against its source before shipping |

### The Node Jury (R5) in Detail
This is what prevents hallucination at the record level:
- Each candidate record goes in front of a small AI juror
- The juror can only say: **supports**, **contradicts**, or **neutral**
- To take a side, the juror **must copy a real quote out of that record**
- No quote = the vote is forced to neutral
- Zero surviving records = you get the honest ending: "I have no evidence"

> A juror has to quote the record word for word, or its vote does not count.

### The Live Timeline (What You Watch While It Runs)
About 15 named stages stream into the chat as they run. You can watch the work instead of watching a spinner:
- The plan — how it broke down your question, which topics it entered
- The jury — each candidate record judged one at a time, with a progress count
- The case file — a primary explanation with citations
- Hypotheses considered — each rated and marked confirmed or refuted
- A confidence badge

---

## 5. THE CASE FILE — ANATOMY OF AN ANSWER

When the investigation finishes, you get a **Case File** of collapsible sections:

| Section | What it contains |
|---------|-----------------|
| **Confidence badge** | `high`, `medium`, or `low`. A deterministic NLI check can LOWER what the model claimed — it can never raise it. |
| **Root cause answer** | Written with citations you can click to open the original source record inline |
| **Evidence chain** | One row per claim: a mark showing whether a verifier tied it to its source, plus a cite chip |
| **Measured impact (telemetry)** | Real counts from your event data — by-version table of failed vs succeeded, distinct users affected, sample failing events — scoped to this incident, not your whole corpus |
| **Tracking metric (North-Star)** | One number with its formula, computed at investigation time, that measures the problem diagnosed |
| **Hypotheses considered** | 2 to 4 competing explanations written before evidence was read. Each marked: Leading, Plausible, or Ruled out with reasons |
| **What I'm not sure about** | Missing data and counter-evidence in plain words |

### Confidence Badge Explained
- **`high`**: The pattern is proven. The named mechanism covers the failures.
- **`medium`**: One named objection stood — a symptom predates the blamed change, or the mechanism explains only part of the failing group. The caveat line names which one.
- **`low`**: Plausible mechanism found but no causal conclusion. Badge reads "Causal conclusion withheld" and names what was missing. Usually: no payments or analytics data connected.

A causal answer that is **never verbatim-entailed** by its sources can **never reach "high"** — this is what keeps the confidence stable and honest run to run.

---

## 6. THE 5-PHASE INITIATIVE SPINE

Every diagnosis becomes trackable, measurable work. One investigation click = a fully populated initiative.

### What Carries Over Automatically (Zero Typing)

| What lands | Where it comes from |
|-----------|---------------------|
| Problem statement | Written from the findings: who, what, when, impact |
| Signals (cited evidence) | The real records the investigation cited, grouped into named clusters |
| Hypotheses | The investigation's own competing explanations |
| Solutions | Candidate fixes built from the root cause and hypotheses |
| Tracking metric | The success metric derived during investigation, with formula and value |
| Report | Built the moment the initiative is created; downloadable as PDF |

### Human-Readable IDs
- Initiative: `IN-42`
- Hypothesis: `IN-42-H1`, `IN-42-H2`
- Solution: `IN-42-S1`
- Task: `IN-42-T1`, `IN-42-T2`, `IN-42-T3`

**Every task traces back to its solution, which traces back to its hypothesis, which traces back to the case file and its cited records.**

### The 5 Phases

| Phase | The question it answers | How it advances |
|-------|------------------------|-----------------|
| **Identify** | What is the problem, and what evidence says so? | Where every initiative starts |
| **Validate** | Which explanation holds up? | Anchor a hypothesis → advances automatically |
| **Decide** | Which fix are we doing? | Make a solution current → advances automatically |
| **Act** | Who is building it, and how far along? | Manual advance from row menu |
| **Measure** | Did the number actually move? | Manual advance, then lock the baseline |

### Reporter vs Owner
- **Reporter**: Stamped at creation, never changes. Your authorship survives every handoff.
- **Owner**: The person on the hook today. Starts as the reporter. Reassignable.
- No generic assignee field — the author is always preserved.

---

## 7. VALIDATE PHASE — WORKING OUT THE CAUSE

### Signal Clusters
Every initiative receives incoming evidence in two buckets:
- **Related**: Concerns the same problem, feature, funnel, error, service or area
- **Non-related**: A real signal, but about a different subject

Each related signal is classified as:
- **Solution**: Proposes a concrete fix aimed at this problem
- **Statement**: An observation or finding with no action
- **Noise**: Content-free (greetings, empty pages behind promising titles)

The verdict is cached against the signal's text and this initiative. The same message always lands in the same bucket.

### Reading Hypothesis Confidence
Each percentage starts from the investigation's measured confidence, then scaled by relative strength. Two hard caps:
- A **ruled-out** explanation is held near the floor (roughly a third of the verdict)
- A **provisional** explanation is held at 49% until you anchor it
- Nothing reads above 95%

A low confidence number means thin or split evidence — not that the hypothesis is wrong.

---

## 8. DECIDE PHASE — PICKING THE FIX

Vernais drafts 3 to 5 candidate solutions, strongest first. Each is built from the investigation's root cause and hypotheses — nothing is invented from nothing. Each solution carries a link to the hypothesis it addresses.

**Make current** → the initiative advances to Decide.
**Move to Act** → solution is copied onto Act and tasks can be created.

Switching to a different current solution deletes Act tasks from the old one (Vernais confirms first).

---

## 9. ACT PHASE — BUILDING THE FIX

### Task Decomposition
"Plan this solution" → AI reads the investigation evidence and proposes typed tasks. You review, edit titles, switch types, remove rows, add your own. Click "Create N tasks." The board opens.

### 3 Task Types × 3 Workflows

| Type | Workflow | State machine |
|------|---------|---------------|
| Tech | Engineering (locked) | To Do → In Progress → In Review → Merged → Verifying → Done |
| Design | Design (editable) | To Do → In Progress → In Review → Approved → Done |
| Non-tech | Content (editable) | To Do → In Progress → Done |

Custom workflows are also available (add your own states and arrows in Settings → Workflows).

### Scheduling
- Plain deterministic calculation (no AI)
- Hours (you set) → working time 09:00 to 17:00, Mon-Fri, 8h per day
- Blockers: a task cannot start before its last blocker ends
- One person's tasks run back to back (no double-booking)
- Out-of-office and holidays push remaining hours forward
- Rollup states: `on_track` / `at_risk` (14-day timebox) / `red` (past target date, names the critical chain)
- Same inputs = same dates, every time

### AI Assignee Fit Score
Open any task → Assignee dropdown shows every teammate with:
- A score from 0 to 10
- A one-line reason
- Best fit listed first

An AI judge compares the person's own written profile (role, title, bio) against the task's title and description. Score is cached on the exact pairing. A 4/10 means "adjacent" — real product context, not the core skill. Not a rejection.

### GitHub Development Panel (Exact Jira Dev Panel)
Wired to your real GitHub account:
1. **Create branch** — pick the repo, edit the pre-filled name (`feat/act-xxxxx-<slug>`), choose base. Branch created on GitHub. Task leaves To Do.
2. **Track panel** — real commits, pull requests, and CI builds pulled on open. Refresh forces an update.
3. **Merge → main** — Vernais prefers a PR: merges an open one, or opens one first. Direct branch merge is the fallback. Merge SHA is stamped on the task.

**After merge: task advances to Verifying, not Done.**

Put the task's short ID (e.g., `act-4f9a2`) in your branch name, PR title, or commit messages. That string is how a production error later gets matched back to your change with confidence instead of a guess.

### The Sentry Verifying Gate (The "Merge ≠ Done" Gate)
After merge, a **24-hour soak window** opens. Vernais reads ingested Sentry data and scores each issue against your change.

**Error attribution scoring:**

| Signal | What it proves | Weight |
|--------|---------------|--------|
| Task ID in error text | Your reference is literally there | 0.50 |
| One of your commit SHAs | The exact code that changed | 0.45 |
| Release matches your version | The deploy this task shipped | 0.35 |
| Your version named in text | The error names the deploy | 0.30 |
| First seen inside window | Appeared right after the change | 0.20 |
| Same service | Same subsystem (ranks, does not prove) | 0.15 |
| Unhandled or high volume | Real users hit it | 0.10/0.05 |

**Tiers:**
- Score ≥ 0.60 + a strong anchor (task ref / commit / release / version) → **auto-files a sub-bug** under the task, bounces parent out of Verifying
- Score ≥ 0.35 → appears as a review card for you to judge
- Score ≥ 0.15 → surfaces as "possibly related"
- Max 3 bugs auto-filed per scan (prevents storm flooding the board)

**Regression flow when a bug is caught:**
1. Sub-bug filed with full receipt (culprit, events, users, Sentry link)
2. Parent task leaves Verifying; rollup reads "Regression — fix bug, then it re-verifies"
3. Parent cannot close while child bug is open
4. Close child → parent re-enters Verifying with a fresh window (never jumps to Done)

**Clean soak:** No attributed error, CI not failing, no open child bug → **task marks itself Done.** No click required.

**When to Ship:** Every ticket closed, no bug open → "Ship it" in Act header turns on. Moves initiative to Measure.

---

## 10. MEASURE PHASE — PROVING IT WORKED

### Tracking Metric (North-Star)
Derived automatically after the investigation ships its answer. The AI picks from a **closed menu of real events** Vernais actually found in your data. It cannot name an event you do not have.

**What the math card shows:**
- The formula: e.g., `checkout_failed / (checkout_failed + conversion)`
- Numerator and denominator — the exact event counts and the filter recipe behind each
- Why this metric was chosen over alternatives
- Chips: `Suitable` / `Suggestive` / `Not measurable`; sample size N; source tools; measurement window

Result is **cached on (query, KG-signature, root cause)** — same investigation = same metric, every time.

### Locking the Baseline
1. Open Measure tab → metric carries a "Candidate" chip
2. Read the math card and receipts
3. Press **Lock as baseline** → value is frozen (the investigation's number, not today's)
4. Initiative lifecycle moves to "tracking"

What gets frozen: the value, the display format, numerator/denominator counts, the window, and the time derived. Vernais never re-reads the prose or recounts to build it. The "before" number cannot drift.

### Taking Readings
Press **Update the baseline** → replays the stored recipe with plain database queries. No AI. No model rewrites the definition. Same inputs, same number. Result joins the growth series. Readings deduplicate per hour (retry cannot corrupt the chart).

### Outcome Chart
- Baseline to current graphed
- Tagged `improving` or `regressing`
- Hover any point: value, metric name, formula

### Resolution Labels
`Shipped` / `Rolled back` / `Tracking` — these are portfolio labels. Measurement continues either way.

---

## 11. THE 6 CHAT LANES

All accessible from the AI chat section. One model decides per message — no pre-sorting step.

| Lane | What you get | Trigger words |
|------|-------------|--------------|
| **Deep Investigation** | A full case file: root cause + evidence chain + hypotheses + confidence + metric. Takes a few minutes. | "why", "what caused", "what's driving" |
| **Data Lookup** | A count, breakdown, or list with the exact filter that produced it. Returns in seconds. | "how many", "show me", "list", "top N", "latest" |
| **Web Search** | A cited answer from the live public web. Numbered `[n]` chips on each fact. | Names of external companies, prices, news, specs |
| **AI Web Scraping** | Collects public pages you can query as evidence in Vernais. Confirm-first gate. | "scrape", "research", "gather reviews" |
| **Agentic** | Chains multiple tools (data + web + scraping) in one turn. Runs a root-cause investigation as one of its tools. Builds dashboards. | Multi-tool or visual questions |
| **Codebase Analyst** | Semantic search over your codebase (BM25 + dense vector hybrid). Read-only. | Questions about your own code |

### Manual Lane Controls
- **+ menu** in the chat bar: sets the lane for all messages until you clear the chip
- **/ slash commands**: one-message-only version (`/investigate`, `/lookup`, `/web`, `/scrape`, `/research`, `/initiatives`)
- Lane set from + menu **stays on** — clear the chip with × when done

### 3 Worlds — Vernais Always Tells You Which
1. **Your connected data** — shows steps like "Counting events", "Searching records" in the thinking block
2. **The live web** — shows an "N sources" pill and inline `[1]` source chips
3. **General knowledge** — no tool steps, reply starts immediately

### Data Answer Grounding
Vernais does not know your field names in advance. It samples real records first, learns the real keys, then filters. Every number returns with the filter recipe that produced it: `count = 200 matching [integrations=['stripe']]`. That line is the receipt.

---

## 12. CODEX — DOCS WIRED TO THE WORK

**Tagline: Notion-grade docs that feed the pipeline.**

### Editor Features
- 20+ block types: paragraphs, headings, callouts, dividers
- Inline databases with 4 views: Table, Board, Gallery, List
- Subpages, synced blocks, embeds, math, media
- Comments and backlinks
- Templates and reusable snippets
- Keyboard-first editing (slash commands)

### AI in the Doc
- **Inline AI**: Highlight any text → tighten / expand / rewrite
- **Page-level AI**: Draft sections, summarize, turn meeting notes into a brief

### Tag Flow (The Key Differentiator)
Tag any page or block to up to **8 initiatives**:
- Correlated against the initiative's problem statement
- AI-classified as Solution / Statement / Noise
- **Solution**: appears in Decide tab as a card
- **Statement**: lands in Validate tab as evidence
- **Noise**: stays visible but does not feed explanations

Tag via the "Tag" button or the `/initiatives` slash command.

### Live Initiative Blocks
Drop a live dashboard block into any doc:
- Shows signal counts by category
- Phase status of the initiative
- Source mix (which tools contributed)
- Updates live — not a screenshot

**The transformation:**
- PRD was "a file in a folder" → now "a tagged signal feeding Validate"
- Meeting summary was "a paste" → now "a live initiative block"
- Notes were "dead text" → now "correlated, classified, and routed"
- Solutions were "lost in a doc" → now "cards in Decide"

---

## 13. WIRE — CHAT THAT BECOMES EVIDENCE

**Tagline: Team chat that carries weight.**

### Full Feature Set
- Channels in categories (public and private)
- Direct messages: 1:1 and group
- Threads, reactions, and mentions
- Pins, custom emoji, and GIFs
- Presence: online / away / DND / in-call / invisible (also drives notifications)
- Typing indicators
- Unread and mention badges

### Tag Flow (Same Pattern as Codex)
Tag any message or thread to up to **8 initiatives**:
- AI reads the plaintext and correlates it against the problem statement
- **Proposes a fix** → Solution card appears in Decide
- **Relates to the problem** → bumps Hypothesis confidence in Validate
- **Just chat** → stays in chat
- Author always captured; no re-typing conclusions into the project tool

### Security
- Admin-gated channel creation and deletion
- Opt-in **end-to-end encryption** for 1:1 DMs (browser Web Crypto, keys in IndexedDB, server stores only ciphertext)
- **AI-blind for encrypted DMs**: the server cannot read the content, so the investigator cannot either
- AES-256-GCM at rest for all messages
- Per-workspace database isolation

> Standalone chat is a silo with a search box. Wire is a source your initiatives can draw from.

---

## 14. BEAM — MEETINGS THAT WRITE THEMSELVES INTO THE RECORD

**Tagline: The call ends. The record updates.**

### One-Click Video
- Schedule from Calendar; invite guests with RSVP tracking
- Reminders and recurrence
- One click to a LiveKit-powered video room (no install, no dial-in required)

### Live Transcription
- Captured as spoken, labeled by speaker
- In-browser transcription — nothing sent to a third party
- Ready at "end call"

### Evidence Flow
Link a meeting to an initiative → transcript becomes a correlated, classified Signal (kind=transcript):
- Lands in Validate as evidence
- Summary page written automatically after the call
- Summary page contains: Decisions, Action Items, Topics covered, Live initiative dashboard block
- Restricted visibility: meeting content stays with people in the room plus initiative members

### Why Beam Beats Standalone Video
The conversation is the most evidence-dense thing your team produces. 4 gains from one meeting:
1. Transcript becomes a Signal
2. Decision written into the summary page
3. Evidence correlation is automatic at "end call"
4. Meeting + page + Signal all point back to the same `IN-n`

---

## 15. FORGE — A TICKETING SYSTEM THAT WRITES ITS OWN TICKETS

**Tagline: The board is what an investigation produces.**

### The Old Way vs Vernais
- Old way: Open Jira, create a ticket, write the reason from memory. Reason never travels with the ticket. Evidence stays in the dashboard.
- Vernais: Choose a Solution → AI decomposes it into typed Tasks with real titles, the right type, the right state machine. Every task traces back: Task → Solution → Hypothesis → Case File.

### Views
- **Kanban board**: Drag cards, live gate badges (Verifying / Awaiting review / Regression / Verified), blockers visible
- **Gantt / Plan**: Capacity, dependencies, committed dates
- **Triage**: Priority queue
- **My Tasks**: Cross-initiative personal queue for each team member

### Lineage Ribbon
Every task shows: `IN-n-T3 → Solution IN-n-S1 → Hypothesis IN-n-H1 → Investigation → Case File (evidence terminus)`

> A ticket doesn't just get marked done. It moves a number you can prove.

---

## 16. TRAWL — AI-DRIVEN WEB SCRAPING

**Tagline: Send Vernais to get the facts. It brings them home.**

### The Old Way
40 tabs, contractors, copy-paste. Findings never touch connected data.

### The Conversational Flow (6 Steps)
1. **You ask** in plain language ("research reviews of jiffy shirts")
2. **Vernais asks back** — 3 tappable cards: pages (2/5/10/All), depth (Low/Med/High), keyword — before anything runs
3. **Gathers URLs** from multiple search engines, merged and interleaved, junk filtered (dictionary sites, noise domains), domain-diversity capped so one site doesn't dominate
4. **Splits public from paid** — shows you the specific paid source names; "Include" or "Skip" (one-tap)
5. **You confirm** → scrape starts
6. **Live status widget** — running / items / pages / sources / recent activity streaming; stop any time

### Confirm-First Gate (Safety Invariant)
**System-enforced, not just a prompt rule.** The search turn and the start turn are structurally distinct. Vernais cannot start a scrape in the same turn it ran the search. Implemented as a per-thread, turn-scoped gate. The only way to bypass it: the user explicitly confirms after seeing the sources found.

### Quality URL Gathering
- Multiple search engines merged + interleaved (SearXNG, DuckDuckGo, Brave, Bing, etc.)
- Junk domain denylist (dictionary sites, definitions, noise)
- Domain-diversity cap (max per domain so one site can't take the whole top)
- Real sources surface: Reddit, Trustpilot, G2, official sites, forums

### Joins Company Brain
Scraped results become searchable evidence inside Vernais, next to connected data:
- "From the scraped reviews, what are people complaining about?" → answers over the gathered corpus
- Clear separation: AI always knows external (EXT) vs internal (INT)
- Scraped pages can be tagged to initiatives, correlated, and routed like any other signal

> The web stops being a place you visit. It becomes a place Vernais brings to you.

---

## 17. 40 INTEGRATIONS (22 AT LAUNCH, 18 COMING)

### 6 Categories

| Category | Tools |
|---------|-------|
| **Product analytics** | Amplitude, Mixpanel, PostHog |
| **Error tracking** | Sentry, Datadog |
| **Customer support** | Zendesk, Intercom, HubSpot |
| **Project management** | Jira, Linear, Asana, GitHub, GitLab |
| **Documentation** | Confluence, Notion, Google Drive |
| **Payments** | Stripe |
| **Communication** | Slack |
| **+ more coming** | Salesforce, Figma, Airtable, Looker, Tableau, Snowflake, BigQuery, and others |

### Connector Lifecycle (6 Steps)
1. **Connect** — credentials form (data-driven per tool; secrets encrypted before storage, never echoed)
2. **Test** — one real authenticated call to the tool's API: `Connection live` / `Credentials rejected` / `Could not reach the API`
3. **Choose streams and fields** — toggle streams on/off; tri-state checkbox field tree; fill-rate bars; ID/CURSOR/DOC badges
4. **Sync** — real records pulled from the API, projected to selected fields, stored in your workspace's own database
5. **Disconnect** — removes credentials and stream config; data stays
6. **Purge** — full-forget: deletes all data in both databases (raw + KG); preserves the connection config

### Connector Details
- Connect once, shared across all workspaces
- Data is strictly isolated per workspace (separate database per workspace)
- Logs tab: every sync run recorded with per-stream breakdown (records, source, errors)
- Events tab: live ingested-records feed with pagination
- Webhooks: inbound real-time ingestion per tool
- Auto-sync interval configurable per connection

### AI Brain Pipeline (15 Stages)
After syncing: Run AI Brain → 15 stages stream past:
1. Reset
2. Drift detection
3. Stage 1.1 Exact dedup
4. Stage 1.2 Tight dedup (MinHash LSH)
5. Stage 1.3 Loose dedup
6. Stage 1.4 Semantic dedup (EmbeddingGemma cosine)
7. Embed (768-dimensional vectors, shared space across all 40 tools)
8. Route (signals split: S = Structured / H = Hybrid / T = Text)
9. Lane S (structured fields → entity triples, deterministic)
10. Lane T (NER via GLiNER2 → schema-guided relation extraction)
11. Verify (NLI grounding check per triple: DeBERTa + MiniCheck)
12. Entity Resolution (match/merge entities across tools)
13. KG Write (nodes + edges + facts with provenance)
14. Embed nodes
15. Topics (HDBSCAN clustering + hierarchy + LLM naming)

After the first full build, incremental updates run automatically after each sync.

---

## 18. SECURITY & TRUST

### The Hallucination Firewall (6 Locks)

1. **No-data exit**: 0 grounded survivors → honest "I have no evidence" (never fabricates)
2. **Frontier fidelity**: Investigation cannot leave the entered topics; kills cross-topic drift
3. **Integration-name awareness**: Naming a tool anchors the investigation there
4. **NLI gate**: Checks the root-cause sentence; caps a causal hypothesis at "medium" unless verbatim-entailed
5. **Off-domain refusal**: Nonsense / unrelated queries → chat refusal, no fabrication
6. **Jury pre-filter**: Removes low-score candidates before the jury runs (200 records → ~144, provably loss-free)

### Determinism (Same Data = Same Answer)
- `temp=0 + fixed random seed` on every jury call
- Hypothesis generation **cached** on `(query, KG-signature)` — same question on same data = identical hypotheses = identical jury input = same survivors
- KG signature = node count + edge count + signal count
- New data changes the KG signature → fresh hypotheses triggered
- Cache key covers: the question, the graph state, and the diagnosed root cause

### Data Isolation (Per-Workspace Database Pair)
- Each workspace gets its own ArcadeDB database pair (raw + KG)
- No per-row scoping — isolation is purely at the database level
- Membership re-checked on **every request** (not just at session start)
- A revoked member cannot access the workspace's data even mid-session
- An authed user with no active workspace fails closed on all data routes (401)
- Subprocess spawns (investigations, AI Brain) always pass the workspace's KG database name explicitly — never defaults to a global

### Encryption & Authentication
- **Argon2id** password hashing
- Sessions: opaque `secrets.token_urlsafe(32)` in **HttpOnly + SameSite=Lax** cookie; DB stores only `sha256(token)` — XSS-safe + instantly revocable
- **AES-256-GCM** at rest (Wire messages)
- Google Sign-In via **OAuth 2.0 + PKCE + OIDC**
- All sessions revoked on password reset or password change
- Reset and email-change tokens: single-use, 1-hour time-boxed, hashed at rest
- Generic "no-enumeration" responses on login and forgot-password (prevents user enumeration)

### Roles & Permissions (5 Roles × 9 Permissions)

**Roles:** Owner, Admin, Manager, Engineer, Viewer

**Permissions:**
- `manage_members` — invite and remove workspace members
- `manage_roles` — change another member's role
- `manage_workspace` — rename the workspace, update settings
- `manage_billing` — billing and plan settings
- `manage_integrations` — connect/disconnect/sync/purge tools
- `view_data` — browse the Data section and signals
- `export_data` — download records
- `manage_products` — create and edit products
- `investigation.run` — run root-cause investigations (requires Max seat)

The owner can override permissions per person. A workspace always has exactly one owner.

### 9 Trust Principles
1. Every number has a receipt (the filter that produced it)
2. Causality is derived at query time, never stored
3. A juror must quote word-for-word to cast a vote
4. Zero survivors = honest "no evidence" (never a guess)
5. Confidence can only be lowered by the NLI gate, never raised
6. Topic names come from real phrases in member text — never invented
7. Entity merges are auditable ("Resolved from N mentions")
8. Data is isolated per workspace at the database level
9. The AI cannot read what the user did not give it

---

## 19. HOW IT WORKS — END-TO-END EXAMPLE

**Problem discovered:** InviteValidationError spiking in v2.2.1 after a promo feature deploy.

### Step 1 — Connect
Connect Sentry, Jira, GitHub, Stripe, Mixpanel. Test credentials. Choose streams and fields.

### Step 2 — Brain Builds
Sync → Run AI Brain → 15 stages → knowledge graph built. A Jira ticket, a Sentry error, and a Stripe charge all mention `v2.2.1` → all three resolve to one shared entity.

### Step 3 — Ask Why
In chat: `why are checkouts dropping since the v2.2.1 release?`

Watch 15 named stages stream past:
- Decompose → scope → jury → hypothesize → debate → cited synthesis → NLI gate

### Step 4 — Read the Case File
- Root cause: `PromoValidationError` in promo-code validation logic introduced in v2.2.1
- Ranked hypotheses: Leading / Plausible / Ruled out
- Measured impact: 56 failed checkout events (Sentry), activation success rate 65.1%
- Confidence: high
- Tracking metric: `checkout_failed / (checkout_failed + conversion) = 42/49`

### Step 5 — Promote to Initiative
Click **Generate initiative** → `IN-42` created with:
- Problem statement (auto-written)
- 3 signal clusters from the cited evidence
- 3 hypotheses (Leading: PromoValidationError, Plausible: …, Ruled out: …)
- 2 solutions drafted
- Tracking metric: 85.7% failure rate baseline locked

### Step 6 — Validate
Read incoming tagged messages, meeting transcripts, Codex pages. The one that says "promo-code validator has a regex bug" is classified as Solution → appears in Decide.

### Step 7 — Decide
Choose **Fix promo-code validation regex** → Make current. Move to Act.

### Step 8 — Act
"Plan this solution" → proposes 3 tasks:
- `IN-42-T1` Tech: Fix PromoValidationError in validation service (8h)
- `IN-42-T2` Tech: Add promo-code unit tests (6h)
- `IN-42-T3` Design: Update promo error message copy (4h)

Compute schedule → On track, 3 days, 1 engineer.

Create branch → `feat/act-4f9a2-fix-promo-validation` → engineer writes the fix → PR opens → merge.

Sentry gate opens. 24-hour soak. Clean → task marks Done automatically.

### Step 9 — Measure
Update the baseline → `checkout_failed / (checkout_failed + conversion) = 9/49` → 18.4% failure rate.

Activation success rate: **65.1% → 72.4%**. Trend: improving. Mark: Shipped.

**One investigation opened it. One locked metric closed it.**

---

## 20. GETTING STARTED (QUICKSTART)

**Time: about 20 minutes, most of it waiting.**

**Prerequisites:**
- API key or token for one connected tool
- `integrations.manage` and `brain.run` permissions (elevated, granted by workspace owner)
- A **Max seat** (carries `investigation.run`)

### The 5 Steps
1. **Connect a tool** — Open Integrations → Connect → fill credentials → Test sync (pick a text-rich tool first: Jira, Sentry, or Zendesk)
2. **Choose streams and fields** — toggle streams on/off; come back to narrow fields after first sync
3. **Sync** — records land in your workspace's database; re-syncing is cheap (unchanged records are counted and skipped)
4. **Run the AI Brain** — synced data is not answerable data until the Brain runs; 15 stages, a few minutes; after this first build, incremental runs happen automatically after each sync
5. **Ask one why question** — `why are checkouts dropping since the v2.2.1 release?`; no mode to pick; the model decides on its own

### Tips for Good Why Questions
- **Name the subject**: "checkouts" (not "everything")
- **Name the change**: "dropping" or "failing" (not "broken")
- **Add the window**: "since the v2.2.1 release" (optional but sharpens the timeline)
- **Add the anchor**: a version, error name, or suspected tool (optional but gives the search a starting point)

### Common Question Mistakes
1. **The unscoped why**: "why is our product bad?" — no subject, no change
2. **The recomputed number**: bare "those" in a follow-up → the model re-queries and can drift
3. **The counted rows**: read the total, never tally what printed (list default: 20 rows, max 50)
4. **The invented field**: filter on `sprint` → resolves to nothing → zero from data that exists (ask for a sample record first)
5. **The self-asserted fact**: telling Vernais your title doesn't change its answer (your account is authoritative; update Settings → Profile)
6. **The re-asked investigation**: asking the why question again starts a multi-minute fresh run; ask follow-ups in the same thread instead

---

## 21. PRICING

### 2 Seat Types

| Seat | Monthly price | What it carries |
|------|-------------|----------------|
| **Max** | $200/seat | Full AI: run investigations, ask why, build initiatives, all 6 chat lanes |
| **Power** | $30/seat | Browse data, view initiatives, read case files — no AI capability |

### 4 Tiers

| Tier | Platform fee | Who it's for |
|------|-------------|-------------|
| **Starter** | $299/mo | 1 product team, up to 22 connectors, 50K signals/mo, 10GB storage |
| **Growth** | $999/mo | 3 product teams, all connectors, 250K signals/mo, 50GB storage |
| **Build** | $3,999/mo | 10 product teams, all connectors, 1M signals/mo, 200GB storage, SSO |
| **Enterprise** | Custom | Unlimited, custom SLAs, dedicated support, on-premise option |

### Discounts
- **15%** for annual billing
- **20%** for multi-year

### Billing Dimensions (4)
1. Platform fee (tier)
2. Max seats (per person with AI access)
3. Signals volume (records processed per month)
4. Storage (raw + KG data)

---

## 22. THE FOUNDERS

**Atmosphor** — the company building Vernais.

**Jay Patil** — Founder — jaypatil@atmosphor.com
> "The people who are crazy enough to think they can change the world are the ones who do."

**Arya Mahadik** — Founder — aryamahadik@atmosphor.com
> "Make something useful, then set it free. The value was in the making."

**Two founders, one rule: every number has a receipt.**

The team was tired of guessing at causes. Product people who wanted answers — with the receipts.

---

## 23. KEY QUOTES & COPY LINES (FOR VIDEO)

- **"Know what to build next."** — the tagline
- **"The people who are crazy enough to think they can change the world are the ones who do."**
- **"Every number has a receipt."**
- **"One investigation opened it. One metric closed it."**
- **"Vernais is the first tool that answers why and hands you the receipt."** — Jay Gohil, CTO, Shuffle Automation
- **"A juror has to quote the record word for word, or its vote does not count."**
- **"For a PM, a made-up cause is worse than no answer."**
- **"Cause is not stored. It is derived fresh every time you ask."**
- **"The web stops being a place you visit. It becomes a place Vernais brings to you."**
- **"Standalone chat is a silo with a search box. Wire is a source your initiatives can draw from."**
- **"The conversation is the most evidence-dense thing your team produces."**
- **"A ticket doesn't just get marked done. It moves a number you can prove."**
- **"Merged is not done."**
- **"Volume is not evidence."**
- **"A surprising answer is usually a different question running, not a broken tool."**
- **"Ask it what you would ask a sharp new analyst who read every ticket but was never in the hallway."**
- **"Trusted by employees at Microsoft and Amazon."**

---

## 24. PRODUCT IDENTITY SUMMARY

| Attribute | Value |
|-----------|-------|
| Company | Atmosphor |
| Product | Vernais |
| Category | AI product intelligence platform |
| Compared to | "Cursor for Product Managers" |
| Primary user | Product Managers |
| Core capability | Root cause investigation across 40 SaaS integrations |
| Core output | Cited case file → initiative → shipped fix → proved metric |
| Anti-hallucination method | NLI-verified triples; jury quoting; closed-menu metric; no stored causality |
| Data model | Signal + Entity + Topic in a shared 768-dimensional space |
| Phases | Identify → Validate → Decide → Act → Measure |
| Workspace surfaces | Codex (docs) + Wire (chat) + Beam (video) + Forge (tickets) |
| Connectors | 40 total (22 at launch) across 6 categories |
| Pricing starts | $299/mo platform fee + $200/Max seat + $30/Power seat |
| Brand accent | Blue (#3f7fb8 on light / #a7d0ef on dark) |
| Tagline | "Know what to build next." |
