# Atmos — Website Content & Information Architecture

> The strategy behind the landing site: what the pages are, how they're named, how
> we frame and explain the product, and the exact strings that carry it. Content
> first — visuals are placeholders you fill in. Everything here is grounded in the
> real product (see the honesty ledger, §11), so the site never overclaims.

---

## 1. The one thing the site must land

**Atmos answers "why."** Every other product shows you *what* happened — dashboards,
charts, tickets. Atmos is the one that tells you *why* it happened, proves it with
citations, and then carries the finding all the way to a shipped, measured outcome.

If a visitor remembers one sentence, it's this: **Ask why. Get a cited answer.**

**Positioning line (top of every page's mind):**
> The company brain for product teams — connect your 18 tools, ask why in plain
> language, and get a cited answer that becomes the plan you ship.

**Who it's for:** Product Managers (and the teams around them) who are tired of
pivoting through dashboards to guess at causes.

**The three-beat story the whole site tells:**
1. **One brain.** Your scattered tools become one queryable knowledge graph.
2. **Ask why.** An AI investigator finds the root cause and shows its evidence.
3. **Ship the fix.** The finding becomes an initiative you run and measure.

---

## 2. Naming & voice

### Product name
**Atmos.** Short, calm, atmospheric — the quiet layer of intelligence *around* your
work, not another tool competing for a tab. Wordmark pairs a small dark mark with a
single orange dot (the one accent). Never "Atmos AI," never over-punctuated.

### The vocabulary is the product (use these words consistently everywhere)
The product already has a precise internal language. The site adopts it verbatim so
the marketing and the app speak the same tongue. Each of these is a real object in
the product — define it once, use it consistently (full glossary in §9):

`Workspace` · `Integration` · `Signal` · `Entity` · `Topic` · `Company Brain` /
`Knowledge Graph` · `Investigation` · `Case file` · `Initiative` (`IN-n`) ·
`Problem statement` · `Hypothesis` (`IN-n-H1`) · `Solution` (`IN-n-S1`) ·
`Decision` · `Task` (`IN-n-T1`) · `Tracking metric` (North-Star) · `Baseline` ·
`Snapshot` · `Launch` · `Lane` · `Source mix` · `Correlation`.

### Voice
- **Apple-grade plain.** Confident, declarative, unhurried. One idea per line.
- **Benefit first, mechanism second.** Say what it does for the PM, then how.
- **Concrete nouns beat adjectives.** "A cited case file," not "powerful insights."
- **Honest.** Where something is partial or roadmap, we say so in a quiet muted note.
  Honesty *is* the brand — the whole product is about receipts and no hallucination.
- **The one accent.** Orange marks the single most important thing per view: the
  eyebrow, the primary button, a key number. Never decorate with it.
- **Instruments in mono.** IDs, counts, formulas, recipes → IBM Plex Mono. It signals
  "this is a real, measured thing," which is the product's core promise.

### Words we avoid
"Revolutionary," "seamless," "unlock," "supercharge," "leverage," "insights" (as a
noun), "AI-powered" (show it, don't badge it), exclamation points, and any claim we
can't back with a receipt.

---

## 3. Sitemap & navigation

### Primary nav (5 links + auth)
`How it works` · `Initiatives` · `Workspace` · `Security` · `Pricing`
→ then `Sign in` (ghost) and `Get started` (primary orange).

These five are the visitor's real questions: *How does it work? What's the core loop
(initiatives)? What do I get day-to-day (workspace)? Can I trust it (security)? What
does it cost?* Everything else lives in the footer and in cross-links.

### The full page set (12 pages)

| # | Page | File | Purpose (the question it answers) | In nav? |
|---|------|------|-----------------------------------|---------|
| 1 | **Home** | `index.html` | "What is Atmos and why should I care?" | brand |
| 2 | **How it works** | `how-it-works.html` | "Walk me through it end to end." | ✓ |
| 3 | **Initiatives** | `initiatives.html` | "What's the core loop — the 5 phases?" | ✓ |
| 4 | **The Connected Workspace** | `workspace.html` | "What do I actually use every day?" | ✓ |
| 5 | **The Company Brain** | `brain.html` | "How is my data turned into a graph?" | footer |
| 6 | **The Investigator** | `investigator.html` | "How does the AI find the answer?" | footer |
| 7 | **Reports & Launches** | `reports.html` | "How do I report progress and prove outcomes?" | footer |
| 8 | **Security & Trust** | `security.html` | "Can I trust this with my data and my decisions?" | ✓ |
| 9 | **Integrations** | `integrations.html` | "Which tools connect, and how?" | footer |
| 10 | **Pricing** | `pricing.html` | "What does it cost?" | ✓ |
| 11 | **Company / About** | (stub links) | "Who's behind this?" | footer |
| 12 | **Get started / Sign in** | (auth entry) | "Let me in." | CTA |

Footer groups: **Product** (How it works, Initiatives, Workspace, Reports, Integrations)
· **Platform** (Security, Trust & provenance, Pricing, Status) · **Company** (About,
Careers, Blog, Contact) · **Get started** (Start free, Book a demo, Sign in).

The footer bar carries the brand promise as a signature: *"Grounded in your data ·
Nothing invented."*

---

## 4. Home — section-by-section copy (`index.html`)

The home page is the whole story in one scroll. Order and the real strings:

1. **Hero.**
   - Eyebrow: `The company brain for product teams`
   - Headline: **Ask why. Get a cited answer.**
   - Subhead: *Atmos connects the 18 tools your team already uses into one company
     brain — then puts an AI investigator on top that finds the root cause, shows its
     evidence, and turns it into the plan you ship.*
   - CTAs: `Start free` · `See how it works →`
   - Reassurance line (mono): *No credit card · Connect a tool in minutes · Every
     answer carries a receipt*
   - Visual: the investigator answering "why are checkouts dropping?" — a live
     reasoning timeline resolving into a cited case file.

2. **Trust strip.** Eyebrow *"One graph across every tool your product runs on"* +
   the 18 integration chips. Signals breadth without a wall of text.

3. **The problem → the idea.** *"You have every tool. You still can't answer 'why.'"*
   One paragraph naming the pain (scattered evidence, guessing) and the shift (one
   graph, reasoned over for you).

4. **Pillar — The Company Brain.** *"Every tool you use, resolved into one graph."*
   Signals / Entities / Topics as three checked lines. → `How the brain is built`.

5. **Pillar — The Investigator.** *"Ask a question. Watch it investigate."* The four
   lanes as compact cards. → `Inside an investigation`.

6. **The Spine (ink section).** *"From 'why is this happening' to 'here's what
   shipped.'"* The five-phase track + five phase cards (Identify / Validate / Decide /
   Act / Measure), each with its question and three bullets. → `Explore the five phases`.

7. **Pillar — The Connected Workspace.** *"The whole product suite — wired to the
   work."* Three cards: Pages (like Notion) · Live Chat (like Slack) · Meetings &
   Calendar (like Google Meet), each ending on the tag-to-initiative payoff.

8. **The Connective Tissue (tint).** *"Evidence travels on its own."* Five flow rows
   (page→Validate, chat→Validate, meeting→Validate+Pages, solution→Decide+ledger,
   investigation→initiative), each Built-badged, plus the honest meeting-invite note.

9. **Pillar — The Living Report.** *"A report that keeps up with the work."*
   Before / During / After arc. → `See reports & launches`.

10. **Trust (ink) — Every number has a receipt.** The signature promise + a mono
    `receipt` block showing a real-shaped grounded metric. → `How grounding works`.

11. **Security (tint).** *"Enterprise-grade from the first login."* Four cards:
    isolation, encryption, roles, audit.

12. **Final CTA.** *"Connect one tool. Ask your first 'why.'"* `Start free` · `Book a
    walkthrough`.

13. **Footer.**

---

## 5. How it works (`how-it-works.html`)

**Purpose:** the guided, linear walkthrough for someone who wants the whole arc before
they trust it. Framed as **six numbered chapters**.

- **01 · Connect.** Airbyte-grade lifecycle (connect / test / choose fields / sync).
  Connect once, shared across every workspace. *"Sync exactly the fields you want —
  nothing more."*
- **02 · The brain builds itself.** Records → Signals; duplicates collapse into
  Entities; Topics self-organize into an umbrella→subtopic hierarchy. *"One
  provenance-locked graph, built while you sleep."*
- **03 · Ask why.** (`#investigate`) The investigator decomposes → scopes → recalls →
  juries → debates → synthesizes a cited case file with measured impact and a derived
  North-Star metric, streaming a live reasoning timeline. The four lanes in brief.
  Anchor the promise: *every number carries a receipt; it says "I don't know" when it
  doesn't.*
- **04 · The finding becomes an initiative.** One click → a structured `IN-n` at
  Identify, seeded from the real root cause. Introduce the five-phase track here.
- **05 · Evidence travels.** The five flow rows again (this is the "did you capture
  every flow" moment). Honest note on meeting auto-invite.
- **06 · Ship & measure.** Solution → tasks (Act, Gantt) → metric locks (Measure) →
  rolls up into Launches as proof. Tie back to the Living Report.

---

## 6. Initiatives (`initiatives.html`)

**Purpose:** the deep dive on the core loop. This is the page that proves Atmos isn't
just a smarter chatbot — it's an operating system for product work.

- **Hero + phase track.** *"From a finding to a shipped, measured outcome."*
- **How an initiative is born.** From an investigation ("Generate initiative," seeded
  from real output) and manually. Introduce the ID scheme in mono chips: `IN-n`
  (initiative), `IN-n-H1` (hypothesis), `IN-n-S1` (solution), `IN-n-T1` (task).
- **One section per phase** (alternating tint/plain), each a `You do` / `Atmos does` /
  `Carries forward` triad, plus the specifics:
  - **Identify** — problem statement, signal clusters (related vs noise), source mix.
  - **Validate** — confidence-scored hypothesis cards, the correlation ledger (cosine
    scoring), mark-as-evidence override, the candidate tracking-metric math card.
  - **Decide** — default + signal-born solutions, evidence as supports/contradicts,
    dedup, current-solution selection.
  - **Act** — Kanban + Gantt engine, three flow state machines by task type
    (tech/design/non-tech), AI task decomposer, capacity/dependency scheduling, git
    auto-transition.
  - **Measure** — the metric math card (formula + numerator/denominator receipts),
    lock-as-baseline (immutable), take-a-reading snapshots, status lifecycle, sparkline.
- **My Tasks.** The personal, cross-initiative queue.
- **The Tracking Metric.** A `receipt` block showing real-shaped math.
- CTA + footer.

---

## 7. The other pillar pages (briefs, full copy lives in the HTML)

### Workspace (`workspace.html`)
*"Everything you'd use anyway — wired to the initiative."* One section per surface:
Pages (Notion-grade + tag→Validate), Live Chat (Slack/Discord + mention→Validate),
Meetings & Calendar (Google-Meet + transcript→signal+summary page; honest note on
auto-invite), My Tasks, Products + the Workflows editor, Storage (metadata-only), and
a Presence mini-section. Closing callout: *every surface routes back to the initiative.*

### The Company Brain (`brain.html`)
*"Every tool you use, resolved into one graph you can query."* Ingestion lifecycle +
field selector → the three layers (Signals / Entities / Topics, entity resolution as
the magic) → explore it (Graph Explorer + Data browser) → the data-flow walkthrough
(raw → dedup → embed → route → extract → verify → resolve → topic) → grounded by
design (link to `security.html#provenance`).

### The Investigator (`investigator.html`)
*"Ask why. Get a cited answer — not a dashboard."* How an investigation thinks
(R0→R11 translated into plain steps, streamed live) → the case file (root cause,
hypotheses, measured impact, confidence, clickable citations) → measured not guessed
(recipes, ~917,623-row scale, closed-menu metric lock) → the lanes (deep investigate,
data lookup, web search, web scraping, agentic, code analyst) → it's honest.

### Reports & Launches (`reports.html`)
*"A report that keeps up with the work."* The **Before / During / After** arc (the
top-consulting living report) → Dashboard → Launches (improving/regressing/awaiting) →
Reports view (honest: UI built, backend next) → stay in sync (Inbox + Activity log).

### Security & Trust (`security.html`)
*"Every fact has a receipt. Nothing is invented."* The anti-hallucination firewall
(`#provenance`) → determinism → data isolation → encryption & auth → roles &
permissions → audited end to end + the Admin Control Center.

### Integrations (`integrations.html`)
*"Eighteen tools. One graph."* The catalog by category → the connector lifecycle
(connect / test / choose fields / sync / disconnect / purge) → what each tool becomes
(Signals + Entities in one graph) → shared, not siloed.

### Pricing (`pricing.html`)
*"Start free. Scale when it's working."* Four tiers (Free / Team / Business /
Enterprise) built on the real metering dimensions (seats, integrations, signals,
storage) — prices clearly illustrative — a feature comparison by pillar, and a short
FAQ. Signature FAQ answers: a tool connected once is shared across workspaces; data is
isolated per-workspace; nothing is trained on or invented.

---

## 8. The connective flows — how we frame them on the site

This is the product's soul, and the section the owner most wants captured. We frame
each flow as **Source → Becomes → Lands in (phase)**, with an honesty badge. The site
tells them twice: as compact cards on Home, and as the full narrative on How-it-works.

| # | Source | Becomes | Lands in | Status |
|---|--------|---------|----------|--------|
| 1 | A page tagged in **Pages** | a scored, classified signal | **Validate** (Correlations); a solution also shows in **Decide** | Built |
| 2 | A message in **Live Chat** (mention an initiative) | a chat signal, author captured | **Validate** (evidence); solution → **Decide** | Built |
| 3 | A **Meeting** transcript (meeting linked to initiative) | a transcript signal + an AI summary page | **Validate** + **Pages** | Built (routing); auto-invite of owner is **Partial** |
| 4 | A **new solution** proposed in a meeting / message / doc | a signal-born solution, linked to source | **Decide** + the hypothesis ledger in **Validate** | Built |
| 5 | A finished **Investigation** | a new initiative `IN-n`, seeded from real output | **Identify** | Built |

The through-line sentence for the site:
> An investigation opens an initiative. Docs, chats, and meetings feed it evidence and
> solutions. Solutions become tasks, tasks close, and a metric locks. The metric flows
> to Launches — and every hop is logged. Nobody re-enters anything.

---

## 9. Product vocabulary (the glossary — keep it consistent)

- **Workspace** — an isolated company space with its own data, members, and knowledge
  graph. You can own or join several.
- **Integration** — a connected SaaS source (Stripe, Jira, Sentry…). Connected once,
  shared across all your workspaces.
- **Signal** — one clean, deduplicated record from a tool. The atomic unit of evidence.
- **Entity** — a resolved real-world thing (a customer, a version, a service) that
  appears once, no matter how many tools mention it.
- **Topic** — an ML-discovered cluster of related signals, in an umbrella→subtopic tree.
- **Company Brain / Knowledge Graph** — the single provenance-locked graph of signals,
  entities, and topics across all your tools.
- **Investigation** — an AI root-cause inquiry that reasons over the graph.
- **Case file** — the cited result of an investigation: root cause, hypotheses,
  measured impact.
- **Initiative (`IN-n`)** — a structured unit of product work that carries a finding
  through the five phases.
- **Problem statement** — the plain-language definition of what the initiative is about.
- **Hypothesis (`IN-n-H1`)** — a grounded theory about *why*, with confidence + citations.
- **Solution (`IN-n-S1`)** — a proposed fix, AI-drafted or born from a signal.
- **Decision** — the PM's selection of the current solution.
- **Task (`IN-n-T1`)** — a concrete unit of work decomposed from the chosen solution.
- **Tracking metric (North-Star)** — the single grounded metric that defines success,
  with a formula and a receipt; locked as a baseline and tracked over time.
- **Baseline** — the metric's immutable value at investigation time (the "before").
- **Snapshot** — a later reading, produced by replaying the metric's exact recipe.
- **Launch** — a shipped initiative whose locked metric is being tracked as an outcome.
- **Lane** — the path a chat turn takes: Chat, Data Lookup, Deep Investigation, Web
  Search, or Agent.
- **Source mix** — an initiative's signals broken down by integration and outcome.
- **Correlation** — the cosine-scored verdict of whether a tagged signal is related.

---

## 10. Voice & style quick-reference (for anyone writing more pages)

- **Headlines**: a claim or a question, ≤ 7 words where possible. Sentence case.
- **Subheads (lede)**: one sentence, ≤ 2 lines, benefit → mechanism.
- **Body**: short. If a sentence has two ideas, split it.
- **Lists**: parallel structure, bolded lead noun, then the payoff.
- **Numbers/IDs/formulas**: always mono (`.mono` / `.id-chip` / `.receipt`).
- **The accent**: one per section, on the single most important element.
- **CTAs**: verbs. `Start free`, `See how it works`, `Book a walkthrough`,
  `Connect your first tool`, `Explore the five phases`.
- **Never** claim a capability the honesty ledger (§11) marks Partial without the note.

---

## 11. Honesty ledger (what's real vs. roadmap — never overclaim)

| Capability | Status | How to phrase it |
|---|---|---|
| 18 integrations, connect/test/field-select/sync/disconnect/purge | **Built** | State plainly |
| Knowledge graph: signals, entities, topics, provenance | **Built** | State plainly |
| Investigator R0→R11, cited case file, measured impact, tracking metric | **Built** | State plainly |
| Five-phase Initiative Engine (Identify→Measure), IDs, Gantt | **Built** | State plainly |
| Page / Chat / Transcript → initiative signal (correlated + classified) | **Built** | State plainly |
| New solution (meeting/message/doc) → Decide + hypothesis ledger | **Built** | State plainly |
| Investigation → initiative | **Built** | State plainly |
| Meeting **auto-invites** the initiative's reporter/owner | **Partial / vision** | "It surfaces the reporter & owner so you can bring them in; auto-invite is on the roadmap — today it's one manual add." |
| **Reports** view (consulting-grade synthesized report) | **UI built, backend next** | "The report view is built; automatic synthesis is a next step." |
| **Help & docs** section | **Stub** | Don't feature it; footer link only. |
| Pricing tiers & prices | **Illustrative** | Add a small muted "pricing shown is illustrative" note. |
| Pages, Live Chat, Calendar/Meetings, My Tasks, Products, Storage, Dashboard, Launches, Activity, Inbox, Team, Settings, Billing, Admin, Presence | **Built** | State plainly |

---

## 12. Visual direction (you supply the visuals — here's what goes where)

Every `.viz` placeholder in the HTML carries a mono label of the intended visual. The
design language for those visuals (to match the app): warm-paper ground `#f4f6f8`,
one orange accent `#ff6300`, near-black ink surfaces for drama, Inter for labels, IBM
Plex Mono for numbers. Suggested hero/section visuals:

- **Hero** — the investigator answering a real "why" question: a live reasoning
  timeline resolving into a cited case file (the money shot).
- **Brain** — a force-directed knowledge graph, nodes colored by integration + entity.
- **Investigator** — the R0→R11 stage timeline building live.
- **Spine** — the five phase cards with a lit progress track.
- **Connective tissue** — the five flow rows animating source → destination.
- **Living report** — one report morphing through Before → During → After.
- **Trust** — the mono receipt block (already rendered in HTML, no image needed).
- **Launches** — the outcomes board (improving / regressing / awaiting).

Keep visuals calm and precise. The product's promise is *certainty* — the visuals
should feel measured, aligned, and deliberate, never busy.

---

## 13. Build notes

- All pages share `styles.css` (the Atmosphor design contract, marketing-scaled) and
  `site.js` (theme toggle, nav blur, mobile menu, scroll reveal). Light + dark both
  ship; the toggle is in the nav.
- Nav, mobile menu, and footer are identical across pages — copy them verbatim, only
  changing the active link and `<title>`.
- Fully responsive; the one rule is the page body never scrolls horizontally (wide
  content scrolls inside its own container).
- Nothing here touches the app codebase. This folder is a standalone deliverable.
