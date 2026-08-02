<!-- Extracted verbatim from docs/ATMOS_COMPLETE_CODEBASE.md before that file was
     deleted. It was the ONLY copy of this chapter in the repository: the source file
     docs/17_/18_*.md never existed, while docs/README.md and
     docs/00_PRODUCT_OVERVIEW_AND_MOATS.md have always linked to it. -->
# Frontend · Chat Shell & Chrome

## Thesis

The Chat Shell & Chrome subsystem is the user-facing half of the hallucination firewall. Every
defensible architectural decision made in the 15-stage write path and the R0–R11 read path only
pays off if the user can see, verify, and trust the answer — and this subsystem is what makes
that possible. It is not a cosmetic layer on top of an AI chatbot. It is an auditing instrument:
the router exposes its live chain-of-thought so a PM knows exactly why a question became an
investigation versus a lookup; every citation in the synthesized case file is one click from the
raw KG node that grounded it; the context meter shows the exact Mistral-tokenizer cost of the
investigation memory being held in the follow-up window; and the lookup results surface provenance
back to the graph so a "show me failed charges" query is as traceable as a deep root-cause
analysis. Competitors can copy the chat interface; they cannot copy what it connects to — eight
purpose-built components wired into an ArcadeDB knowledge graph, a ministral-3b jury swarm, a
gpt-oss-120b reasoning chain, and 18-integration evidence tooling. The shell is a moat precisely
because it is a window into the moat.

---

## Architecture & data flow

The shell is assembled in `app/page.js` (`App`), which owns all global chat state. Components are
strictly presentational or one-level-deep controlled; no component owns business logic. The
canonical data path for one investigation turn:

```
User types a message
  └─ app/page.js  sendMessage()
       └─ POST /api/investigate  (FastAPI SSE)
            └─ SSE stream events arrive:
                 ├─ reasoning_content tokens  →  page.js setCotText()
                 │                                └─ Timeline.js  (CoT + route row, live)
                 ├─ route_decision event      →  page.js setRouteInfo()
                 │                                └─ Timeline.js  (Route row)
                 ├─ stage events (R1–R11)     →  Investigation.js  (live stage cascade)
                 └─ final / answer_ready      →  page.js stores on message.investigation
                                                  ├─ LookupResults.js  (if route=lookup)
                                                  ├─ Investigation.js / CaseReport.js  (investigation)
                                                  └─ Message.js  (prose + citation chips)

User clicks [F1] citation chip
  └─ onOpenCitation()  (page.js setOpenCitation)
       └─ CitationDetailPanel.js  slides open
            └─ GET /api/graph/node/{node_id}  (ArcadeDB atmos_kg point-read)
                 └─ renders: claim / provenance meta / normalized_text / kg_node_facts

User selects a past thread in Sidebar.js
  └─ onSelectConversation()  →  getThreadMessages()  →  ArcadeDB thread persistence
       └─ buildContext()  injects 12k-char investigation anchor + [MEASURED NUMBERS]
            └─ POST /api/chat  (follow-up, context-grounded)
```

**Shared state owned by `page.js`:**

| State variable | Drives |
|---|---|
| `cotText`, `routeInfo` | `Timeline.js` |
| `tokenBudget` | `ContextMeter.js` (via `ChatInput`) |
| `effort` | `EffortSelector.js` (via `ChatInput`) |
| `activeSection` | `MasterPanel.js` |
| `conversations`, `currentConvId`, `model` | `Sidebar.js` |
| `openCitation` | `CitationDetailPanel.js` |
| `messages[i].investigation.result` | `LookupResults.js`, `Investigation.js` |

**Shared endpoints:**

| Endpoint | Consumer |
|---|---|
| `POST /api/investigate` (SSE) | `page.js` via `startSSE()` |
| `GET /api/chat/token-budget` | `ContextMeter.js` via `lib/chatApi.getTokenBudget` |
| `GET /api/graph/node/{id}` | `CitationDetailPanel.js` via `lib/investigateStream.fetchNode` |
| `GET /api/chat/threads` | `Sidebar.js` via `lib/chatApi.listThreads` |

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`Timeline.js`](files/frontend_chat_shell/Timeline.md) | Live router CoT + route decision rail, shown pre-answer | Exposes gpt-oss-120b's real routing reasoning as a first-class UI artifact, permanently saved per thread |
| [`ContextMeter.js`](files/frontend_chat_shell/ContextMeter.md) | Token-budget pill + stacked breakdown popover in the composer bar | Uses the real mistral-tekken tokenizer and surfaces the Atmos-specific investigation-memory slice that generic chat UIs omit entirely |
| [`EffortSelector.js`](files/frontend_chat_shell/EffortSelector.md) | Five-tier reasoning-effort picker in the composer toolbar | Extends the cost principle to the user layer — per-query LLM depth control with portal-safe dropdown and full ARIA semantics |
| [`Sidebar.js`](files/frontend_chat_shell/Sidebar.md) | Conversation history panel + model selector | Restores the full RJR investigation anchor (12k chars + [MEASURED NUMBERS]) from ArcadeDB on thread-select, keeping follow-up context grounded |
| [`MasterPanel.js`](files/frontend_chat_shell/MasterPanel.md) | Top-level section navigation (Chat / Integrations / Review / Graph) | The Review badge is the hallucination firewall dashboard — a live count of unresolved KG quarantine items awaiting human sign-off |
| [`LookupResults.js`](files/frontend_chat_shell/LookupResults.md) | Grouped record-browser panel for the R0 `lookup` route | Renders the fast evidence-tool path with KG provenance per row — every record is a doorway into the graph, not a flat search result |
| [`CitationDetailPanel.js`](files/frontend_chat_shell/CitationDetailPanel.md) | Slide-in drawer that shows the KG node behind any citation token | Closes the last gap of the hallucination firewall: raw `normalized_text` + NLI-verified `kg_node_facts` from `atmos_kg`, verbatim, on demand |
| [`WelcomeScreen · InvSpinner · AtmosThinkingMark · AtmosphorLogo`](files/frontend_chat_shell/small_chrome_components.md) | Brand identity, ambient-state indicators, and empty-canvas landing | `AtmosThinkingMark` reconstructs the Atmosphor A in inline SVG with streaming signal-lines — the brand's data-flow metaphor made literal during 45–60 s investigations |

---

## Deep dive

### Timeline.js

Timeline renders the two-step "pre-answer" rail that appears after a user sends a message and
before the full investigation cascade begins. The first row streams the router's raw
`reasoning_content` tokens (gpt-oss-120b's live inner monologue) paragraph by paragraph, with
opacity/translateY stagger animations and a CSS-only ring spinner while tokens are arriving. The
second row is the resolved route decision — engine chosen (`atmos_investigation`,
`integration_lookup`, `chit_chat`, or `web_search`), tool badges, monospace integration-slug
chips (e.g. `stripe`, `jira`, `mixpanel`), and the router's plain-English reason.

The cleverest detail is `cleanCot(text)`: a regex that strips the trailing `ROUTE: <decision>`
line that gpt-oss-120b emits as a machine-readable tag. Without it, the structured routing token
leaks into the CoT prose. The strip is anchored to end-of-string (`/\nROUTE:[^\n]*$/i`) so it
never mutates mid-stream content. A second moat: `Message.js` persists `cotText` and `routeInfo`
on every completed message's `investigation` object, so `Timeline` with `cotStreaming={false}` can
replay the routing rationale for every historical thread entry. A PM confused by a follow-up that
routed differently from the original question has a permanent, collapsible audit trail for each.

---

### ContextMeter.js

ContextMeter is a pill widget in the composer bar showing live Mistral-tokenizer-exact usage
against the 128k window, with a click-to-expand stacked breakdown (system prompt / thread messages
/ memory / output reservation / autocompact buffer). The backend's `build_token_budget()` counts
via `mistral-common tekken` (the actual BPE used by mistral-small-2506, mistral-medium-2505, and
ministral-3b-2512); it degrades to `(len(s)+3)//4` if unavailable, surfacing an `"est."` badge at
the pill when degraded — an explicit honesty signal rather than silent inaccuracy.

The critical Atmos-specific slice is `thread_context`: the `_inv_memory_text()` contribution of
[MEASURED NUMBERS], [EVIDENCE FRAME], and stage digests injected as follow-up context from prior
investigations. This is the hidden cost that makes Atmos follow-ups expensive relative to generic
chat, and the meter makes it legible. Thresholds are 70% → `warning` (amber), 85% → `danger`
(red). The popover portals to `document.body` with a `bottom`-anchored position recalculated on
scroll/resize, preventing clipping by the chat input's overflow context — a non-trivial
correctness requirement for a fixed composer rail.

---

### EffortSelector.js

EffortSelector is a controlled bolt-icon pill button that exposes five reasoning-effort tiers
(Low / Med / High / Extra / Max) before a query is sent. The `page.js` shell initialises at
`'med'`; the selected level is owned there and passed through `ChatInput` as a controlled prop.
The portal-rendered listbox uses the same triple-gate pattern (`open && mounted && pos`) as
ContextMeter and Sidebar's model picker, with `createPortal(..., document.body)` and a
scroll/resize re-anchor effect — necessary because the composer sits inside a scrolling panel
where a naive inline dropdown would be clipped.

The deeper decision encoded here is architectural: a fixed `reasoning_effort` per stage is part of
the system's determinism contract (temp=0 + fixed seed everywhere). Exposing effort as an explicit
user choice rather than an auto-inferred parameter avoids adding a new non-determinism source
(an LLM deciding how hard to think about its own thinking). The backend wiring to propagate
`effort` into per-stage `reasoning_effort` API parameters is a documented next step; the UI surface
and state management are complete.

---

### Sidebar.js

Sidebar is the conversation history rail: threads grouped by recency (`groupConversations` buckets
on `startOfToday` calendar-day threshold and 7-day rolling window, filtered to non-empty groups),
a `+` new-chat button, per-thread delete (with `e.stopPropagation()` to prevent accidental load),
30 ms/item stagger entrance animation, and a footer model-picker (`Atmos Medium` /
`Atmos Small`). The model selection flows directly into the next `/api/investigate` or
`/api/chat` request payload.

The moat is in what thread-select restores. `onSelectConversation` triggers
`lib/chatApi.getThreadMessages`, which re-hydrates the full RJR investigation object from ArcadeDB
thread persistence. `buildContext` in `App` then reconstructs up to 12,000 chars of the
investigation's full answer (middle-trimmed to preserve head and tail) plus the `[MEASURED
NUMBERS]` / `[EVIDENCE FRAME]` skeleton. A collapsed sidebar (`sidebar--collapsed` CSS transition
on `width` → 0) never re-mounts — all in-flight streaming state is preserved across sidebar
toggles.

---

### MasterPanel.js

MasterPanel is the persistent leftmost rail unifying Chat, Integrations, Review, and Graph under
a `SECTIONS` manifest. Section switching is pure `page.js` state — no router.push, no loading
state. The collapse preference is persisted to `localStorage['masterCollapsed']` with a
hydration-safe `useState(false)` SSR default (the restore happens in a `useEffect`, so the server
and first client render agree). The `toggle` function uses a functional state updater to avoid
stale closure on `collapsed`, writing `'1'`/`'0'` synchronously.

The architectural significance is in the Review badge: `reviewCount` is the live count of items
in `review_queue` / `kg_quarantine` — triples flagged as low-confidence or contradictory by the
§2.V fact-check stage that land there instead of in the live KG. Rendering this count as a red
numeric badge on the nav item is the UI manifestation of the hallucination firewall's human-gate:
uncertain facts do not enter the graph silently; they accumulate in a visible queue awaiting PM
sign-off. The staggered nav entrance (`70 + i * 50` ms per item, `fadeInLeft` keyframe) and the
collapsed-rail mode (184 px → 48 px CSS transition) are both production-grade details that signal
the app is not a prototype.

---

### LookupResults.js

LookupResults renders the R0 `lookup` route's output as an Apple-list-style panel of grouped,
clickable records. The backend `lookup_agent._group()` buckets results by integration sorted
descending by count; the component renders one `<section>` per integration with an uppercase
header, a `"N of M"` truncation count when the displayed rows are a subset of `g.count`, and a
global `"X records across Y tools"` header with a `"Z shown"` badge when truncated. Every row is
a `<button>` (semantically correct for a panel-open action) with a global sequential `rowIndex`
counter (spanning group boundaries) driving 22 ms/row stagger animation, capped at index 18 to
prevent 400+ ms tails.

The defining decision: every row click passes `node_id: r.id` into the same `onOpenCitation`
path that investigation citation chips use. The lookup result is not a flat search result — it is
an entry point into `atmos_kg`. Clicking a Stripe charge opens CitationDetailPanel with the full
signal's `normalized_text`, entity facts, and ArcadeDB RID. This is only possible because
`lookup_agent.py` queries `signal_clean` rows that were written into the graph with full
provenance during the write path — the lookup and investigation routes share the same underlying
knowledge store.

---

### CitationDetailPanel.js

CitationDetailPanel is a CSS-class-driven slide-in `<aside>` (`transform: translateX(-100%)` →
`none`, transition on `var(--dur-3)`) with a semi-transparent click-outside backdrop and Escape
key dismissal. It receives `{ id, claim, node_id, timestamp }` from citation chips in the prose
(built by `parseCaseFile.buildEvidenceCitations` from `evidence_chain`), and on each open fires
`fetchNode(node_id)` → `GET /api/graph/node/{id}` (ArcadeDB `atmos_kg` point-read) → renders
`node.label`, `source.normalized_text` (≤400 chars, left-bordered blockquote), and up to 8
`kg_node_facts` predicate/value pairs with underscores replaced by spaces.

The stale-content pattern is precise: `shown` latches the last non-null `citation` (so content
doesn't vanish during slide-out), while `node` is cleared to `null` on each new open (so stale
content never flashes mid-fetch). The `cancelled` flag pattern prevents state updates on a
re-triggered or unmounted component — correct React concurrent-mode practice. No caching: each
click is a fresh ArcadeDB point-read, which is fast (in-process) and keeps the KG as the live
source of truth. The four detail sections (claim / meta / source record / facts) stagger in with
0.06 s / 0.11 s / 0.16 s / 0.21 s CSS delays after the drawer slides open, each controlled by
`cdp-section-in` keyframes. The `Facts` component hard-caps at 8 rows and replaces underscores
with spaces, making raw predicate names from `kg_node_facts` readable without any backend change.

---

### WelcomeScreen · InvSpinner · AtmosThinkingMark · AtmosphorLogo

`AtmosphorLogo` renders `/atmosphor-logo-trim.png` at a caller-specified height; `AtmosphorMark`
crops the same image to the leading "A" glyph via `overflow: hidden` + `objectPosition: left
center` — a single-asset trick requiring no separate icon file. `WelcomeScreen` renders the
wordmark at 42 px plus the single subtitle "Investigate your workspace data" with staggered
`welcomeTitle` keyframe delays; no example prompt cards are rendered ("by design", per source
comment) — the composer is intentionally open.

`InvSpinner` computes border-width inline as `size / 7` clamped to `[1.6, 2.5]` px, ensuring the
arc reads optically thin at 12–13 px without becoming subpixel. The entrance animation is
opacity-only — no `transform` — because the spin already owns the transform channel and
compositing both causes jank. `AtmosThinkingMark` is a 48×48 inline SVG reconstructing the
brand A (`M12 40 L21 9 L27 9 L36 40`, stroke-width 6.2, gradient fill) with two animated
dashed signal-lines at y=27 and y=34.5 using `stroke-dashoffset: -24` (exactly 2× the 12 px
dash period for a seamless loop), running at 1.15 s and 1.75 s in opposite directions to produce
a parallax "transmitting" effect. Both lines are masked by `atmosLineMask` (horizontal dissolve
0→100%→0) so they appear to flow through the letter rather than be clipped. All animated
elements carry `prefers-reduced-motion` guards; SVG gradient `stop-color` is bridged to
`var(--ink)` via the `.atmos-ink-stop` CSS class (necessary because SVG presentation attributes
cannot read CSS custom properties directly).

---

## Moats in this subsystem

- **Transparent AI routing.** `Timeline.js` streams the router's real gpt-oss-120b
  `reasoning_content` and renders the structured route decision with integration-slug chips —
  permanently saved per thread. A competitor copying the UI without the R0 SSE stream gets an
  empty timeline.

- **Real tokenizer, investigation-memory accounting.** `ContextMeter.js` uses the actual
  `mistral-common tekken` BPE (degrades to estimate with an honest `"est."` badge) and surfaces
  the `thread_context` slice — the Atmos-specific cost of injected investigation anchors that
  generic chat UIs omit entirely.

- **Per-query LLM depth control.** `EffortSelector.js` extends the cost principle (cheap encoders
  on bulk, LLM on the hard ~5%) to the user layer; effort is an explicit user choice, not an
  auto-inferred parameter, which preserves the system's temp=0 determinism contract.

- **Thread-persistent investigation context.** `Sidebar.js` re-hydrates the full 12k-char RJR
  investigation anchor + [MEASURED NUMBERS] / [EVIDENCE FRAME] from ArcadeDB on thread-select.
  Follow-ups always answer from the original grounded numbers, not a fresh contradictory lookup.

- **The Review badge as the hallucination firewall dashboard.** `MasterPanel.js` displays a live
  count of `review_queue` / `kg_quarantine` items — triples that failed the §2.V NLI fact-check
  and are awaiting human sign-off before entering the live KG.

- **Lookup-to-KG provenance.** `LookupResults.js` routes every record click into the same
  `CitationDetailPanel` pathway used by investigation citations — lookup is not a flat search;
  it is a KG entry point. Only possible because `lookup_agent.py` queries provenance-stamped
  `signal_clean` rows.

- **Claim-to-raw-record traceability.** `CitationDetailPanel.js` shows verbatim
  `source.normalized_text` and up to 8 NLI-verified `kg_node_facts` for every citation token
  in the synthesized case file — the final centimeter of the hallucination firewall, fully
  auditable by the user without touching a database.

- **Brand-coherent ambient state.** `AtmosThinkingMark` reconstructs the Atmosphor A in inline
  SVG with seamlessly looping signal-lines (dashoffset cycle = 2× dash period) — not a generic
  spinner — during the 45–60 s investigation. The `prefers-reduced-motion` guard, `aria-hidden`
  decoration, and `aria-live="polite"` on `ThinkingBar` signal production-grade accessibility
  across the entire chrome.

---

## For the website

- **"See how the AI thinks, not just what it says."** Every investigation answer in the chat
  carries a collapsible audit trail showing the router's real chain-of-thought and exactly which
  of your 18 connected tools it decided to query — before the answer arrives.

- **"Every claim has a source, one click away."** Atmos cites its evidence inline with `[F1]`,
  `[E3]` tokens; clicking any one slides open the verbatim knowledge-graph node — original signal
  text, integration provenance, and NLI-verified facts — that grounded that specific sentence. No
  summaries. The raw record.

- **"The hallucination firewall, visible in the sidebar."** The Review badge in the navigation
  rail shows exactly how many AI-extracted facts are held in the grounding queue, awaiting human
  sign-off before they enter the knowledge graph. The AI knows what it doesn't know.

- **"Ask a question, get records with context — not just a paragraph."** Fast data queries
  ("show me failed charges last week") return a grouped, scannable panel across every connected
  tool; each row is a clickable doorway into the graph, not a flat search result.

- **"Know your context cost, exactly."** The live context meter in the composer uses the real
  Mistral tokenizer and breaks down the window by system prompt, thread, investigation memory,
  and output reservation — so PMs know when a deep investigation is consuming context budget and
  can start a fresh thread with one click.

- **"Investigation threads that never forget."** Selecting a past thread automatically restores the
  full investigation anchor, measured event counts, and evidence frame into the follow-up window.
  "Tell me more about that" always answers from the original grounded numbers.



------------------------------------------------------------------------------------------
