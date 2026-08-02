<!-- Extracted verbatim from docs/ATMOS_COMPLETE_CODEBASE.md before that file was
     deleted. It was the ONLY copy of this chapter in the repository: the source file
     docs/17_/18_*.md never existed, while docs/README.md and
     docs/00_PRODUCT_OVERVIEW_AND_MOATS.md have always linked to it. -->
# Frontend · Chat & Investigation Core UI

## Thesis

The Chat & Investigation Core UI is the product's glass pane over the RJR (Recall–Jury–Reason) reasoning engine: it transforms a 45-second, 11-stage server-side investigation into a live, auditable conversation that a PM can trust and act on. It is a moat because it is inseparable from the pipeline beneath it. The hallucination firewall is not just a backend property — the citation chip system physically enforces it at render time (a claim with no KG node ID renders as an inert badge, not a clickable source), the `buildContext` function closes the "fabricated 49 instead of 172" class of bugs at the UI layer by anchoring every follow-up in the investigation's own numbers, and the `RjrDetails` panel surfaces ruled-out hypotheses, missing data, and NLI grounding pass-rates rather than hiding them. A competitor who copies the chat chrome cannot replicate this unless they also replicate the grounded write path (GLiNER2 NER → schema-guided RE → DeBERTa NLI fact-check → EmbeddingGemma ER → KG write → HDBSCAN topics), the read path jury (ministral-3b swarm at temp=0, verbatim `evidence_span` grounding lock), and the per-claim NLI gate — making the UI defensible precisely because it is the visible contract over a deep system, not a layer that can be peeled off.

---

## Architecture & data flow

```
User types a query
  ↓
ChatInput.js
  - enforces MAX_SOFT(8k)/MAX_HARD(10k) char limit
  - reads attachments client-side (FileReader, no upload endpoint)
  - hard-blocks re-submit while any run is live
  - passes onSend(text, attachments) →

page.js  App()
  - buildContext(messages) → up to 24k chars, anchored on latest
    investigation's full answer (middleTrim keeps head+tail 12k)
    + invSkeleton machine-readable fact block
  - generates runId; registers in invRunsRef + invCacheRef
  - calls runInvestigation(POST /api/investigate SSE)

    SSE event stream (/api/investigate)
      'thread'   → migrate pending cache key; upsertConversation
      'stage'    → upsert in stages[]; isVizStage? → flushViz : flush
      'progress' → patch stages[i].progress { done, total }
      'answer_ready' → assemble assistant message; if mainTimelineDone
                       → finishPendingInvestigation()
      'final'    → route=chat → append direct; else patch/finish/vizPhase
      'saved'    → clear pendingAssistant cache; reload tokenBudget
      'error'    → append error message; detach UI

  - isViewingRun() guard: background runs cache without touching React state

  ↓ stages[] + result →

Investigation.js  LiveThinking
  - RjrTimeline: real-time stage card reveal (one card per pipeline stage)
    - StageCard: streaming CoT direct (no typewriter reset); summary gated
      on cotComplete; auto-scroll; progress Bar for jury stage
    - StageDetail: per-stage structured renderer (decompose → sub-questions;
      scope → cosine bars; jury → funnel stats + survivor ml scores +
      evidence spans; synthesize → NLI pass_rate)
    - nextStepTitle(stages): ghost "up next" card from PIPELINE constant
  - blockReveal guard: suppressed until route known (no phantom stages)
  - onFlowComplete → page.js finishPendingInvestigation()

  ↓ answer_ready / final → commit assistant message

Message.js
  - Route detection: isRjr / isInvestigation / lookup / chat
  - useTypewriter: word-by-word reveal at step=ceil(total/200) per 30ms tick;
    _answerTwDone Set prevents replay on history restore
  - preprocessCitations: [(e?\d+)] → `[id]` backtick → CITATION_RE intercept
    → CitationChip (click → CitationDetailPanel)
  - splitAnswerBlocks: [[CHART:ref]] markers + paragraph splits → ordered reveal
  - InvestigationMarkdown: sequential block reveal (chart=460ms delay, md=190ms)
  - revealChart: queries actual DOM (svg rect / path / circle); getTotalLength()
    for stroke-draw; stagger per element; WeakSet prevents re-fire
  - onAnswerTypingChange(false) → page.js tryStartVizPhase()

  ↓ typing done + viz gate open →

Investigation.js  LiveVizBuilding
  - independent viz-stage timeline (viz_plan / viz_timeline / viz_ready…)
  - onComplete → page.js finishVizTimeline()

  ↓ visualizations[] →

InvestigationViz.js  (tabbed shell)
  - 5 panels: timeline / flow / graph / impact / hypotheses
  - NodeDetail: fetchNode(nodeId) → GET /api/graph/node/{id} → atmos_kg
    shows normalized_text (360 char cap) + facts + neighbors
  - VizPanel named export: also used inline by Message.js InlineChart

InvestigationFlow.js  (woven report, when result.report exists)
  - segmentCaseFile: offset-preserving section splitter (lead / happened /
    impact / verdict)
  - plan builder: take() closure over placed Set; two-tier anchor detection
    (named heading first, IMPACT_RE / HAPPENED_RE regex fallback)
  - WovenVisual: renders SectionBlock forceOpen after segDone(seg) flips true
  - FullBreakdown: remaining sections behind a single disclosure toggle
  - forceOpen reuses SectionBlock + REGISTRY from ReportView (zero duplication)

InvestigationAnswer.js  (prose fallback / no report)
  - parseCaseFile: regex marker search → { lead, happened, impact, verdict }
  - tokenizeProse: 4-pass overlap-guarded lexer (PAREN_CITE_RE / BARE_CITE_RE
    / DATE_RE / BOLD_RE) → token stream → CiteChip / WhenChip / strong / span
  - buildEvidenceCitations: joins evidence_chain + timeline → O(1) cite map
  - F* chips (blue, KG facts) vs E* chips (amber, telemetry) — color split
    encodes evidence class distinction

layout.js + IconSprite.js  (root shell)
  - themeInit IIFE in <head>: synchronous data-theme set before first paint
  - IconSprite: 63 stroke="currentColor" SVG symbols, parsed once, zero RTT
```

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [page.md](files/frontend_chat_core/page.md) | Root app shell; owns all investigation state, SSE event dispatch, thread/context management | `buildContext` anchors the full prior investigation answer (12k chars, `middleTrim` head+tail) as an immovable context block so follow-ups cite real numbers, not LLM fabrications |
| [app_layout_iconsprite.md](files/frontend_chat_core/app_layout_iconsprite.md) | Root Next.js layout; theme bootstrap, font loading, global SVG sprite | Synchronous pre-paint `themeInit` IIFE + 63-symbol `currentColor` sprite parsed once — zero flash-of-wrong-theme, zero per-icon RTT |
| [Message.md](files/frontend_chat_core/Message.md) | Per-message renderer; typewriter, citation chips, inline chart placement, route dispatch | Citation chip system enforces the hallucination firewall at the glass pane: a claim with no KG `node_id` renders as an inert badge, never a broken link |
| [ChatInput.md](files/frontend_chat_core/ChatInput.md) | Composer bar; character limits, file attachments, effort selector, token meter | Two-layer double-submission prevention (component hard-lock + `sendMessage` mutex) guards the 45-60s SSE pipeline from concurrent fork |
| [Investigation.md](files/frontend_chat_core/Investigation.md) | Live RJR timeline renderer; stage cards, jury funnel, evidence chain, telemetry, inline node expansion | Full 14-stage reasoning audit trail + per-claim NLI verdict marks + `NodeDetailInline` citation drill-down — zero black-box answers |
| [InvestigationFlow.md](files/frontend_chat_core/InvestigationFlow.md) | Woven answer renderer; prose segments + report visuals interleaved at LLM-chosen positions | Offset-preserving `segmentCaseFile` + streaming `segDone` gate means charts appear exactly when their anchoring prose finishes typing — never before, never after |
| [InvestigationAnswer.md](files/frontend_chat_core/InvestigationAnswer.md) | Cited case-file prose renderer; `F*`/`E*` citation chips, date badges, structured sections | 4-pass overlap-guarded `tokenizeProse` lexer handles every LLM cite form; `F*` (blue, graph facts) vs `E*` (amber, telemetry counts) color split encodes evidence class without prose |
| [InvestigationViz.md](files/frontend_chat_core/InvestigationViz.md) | Tabbed evidence-panel shell; 5 diagram types, node-click KG detail, RAF render gate | `NodeDetail` fetches live `normalized_text` from `atmos_kg` on every node click — the user reads the exact jury-scored evidence span, not a paraphrase |

---

## Deep dive

### page.js — Root app shell and chat-investigation orchestrator

`page.js` is the single authoritative source of state for all investigations and the router for every SSE event from `POST /api/investigate`. Its most defensible feature is `buildContext`, a deliberate anti-hallucination measure at the UI layer. When a user sends a follow-up query, the naive approach of sending the last N chat turns will eventually truncate the investigation answer as the conversation grows, causing the chat LLM to fabricate numbers it no longer sees. `buildContext` prevents this by pinning the latest investigation's full answer (up to 12,000 characters) as an immovable anchor at the head of the context string, using `middleTrim` (60% head + 40% tail) to preserve both the root-cause analysis and the ruled-out/open-question sections — exactly what follow-ups cite. An `invSkeleton` block adds machine-readable key-value lines (`success_events: 172`, `version_breakdown: v2.2.1=183`) so the chat LLM can read numbers verbatim rather than recalculate. The total budget is 24,000 characters, sitting below the server's `READ_CONTEXT_MAX_CHARS` (32,000) to leave room for the `[MEASURED NUMBERS]` and `[EVIDENCE FRAME]` blocks the server injects.

The second major moat is run-continuity. Every active run is simultaneously tracked in `invRunsRef` (keyed by `runId`), `invCacheRef` (keyed by `threadId` or `pending:{runId}` before the server assigns one), and frozen in `threadUIRef` on departure. The `isViewingRun()` guard means a background run continues accumulating all SSE events and caching its state without touching React state — fully recoverable when the user returns. The `pending:{runId}` → `evt.thread_id` cache migration handles the race where a user switches threads before the server assigns a thread ID. The two-phase `answer_ready` / `final` event split, the `tryStartVizPhase()` three-condition gate, and the `MutationObserver` scroll-lock complete the contract: a PM investigating a checkout failure can browse the KG explorer and return to a complete, uninterrupted result with the viz timeline in the correct state.

### layout.js + IconSprite.js

`layout.js` establishes the visual contract for every page via two infrastructure decisions. The `themeInit` IIFE is injected into `<head>` as a `dangerouslySetInnerHTML` script and runs synchronously before the browser paints a single pixel — it reads `localStorage.getItem('theme')` and calls `document.documentElement.setAttribute('data-theme', t)` with a `try/catch` fallback to `'dark'`, eliminating the flash-of-wrong-theme that would otherwise occur on every page load for users who prefer light mode. The `suppressHydrationWarning` on `<html>` is scoped only to this one attribute, leaving React's hydration error detection intact for all descendants.

`IconSprite.js` contributes 63 SVG `<symbol>` elements parsed once at body load and cached in browser memory for the session's lifetime. Every icon in the application (investigation timeline stage icons, KG explorer controls, integration badges, citation chips, evidence panels) references these symbols via `<svg><use href="#i-name"/>` — zero additional network requests, zero additional parse cost. All 63 symbols use `stroke="currentColor"`, meaning dark mode, light mode, hover states, active states, and all semantic color variants require zero changes to the sprite file; color is entirely in CSS.

### Message.js — Chat message renderer and investigation display core

`Message.js` is the gating layer between the RJR reasoning engine and the end user's eyes. Its most technically intricate feature is `revealChart`: rather than fading a chart in as a whole, it queries the actual rendered DOM (`svg rect`, `svg path`, `svg circle`, `.iviz-flow-node`, `.iviz-tlt-row`, etc.) after `VizPanel` has painted and applies staggered CSS animations per element — `getTotalLength()` on SVG paths enables true stroke-dashoffset line-drawing, bars grow from their baseline (`transform-box: fill-box`), and flow-graph nodes spring-pop with `cubic-bezier(.34,1.56,.64,1)`. A `WeakSet` guards each DOM node so the animation fires exactly once per lifecycle regardless of React re-renders.

The citation interception pipeline is equally precise. `preprocessCitations` transforms `[(e?\d+)]` in the LLM answer text into backtick-wrapped tokens; ReactMarkdown's `code` renderer intercepts these via `CITATION_RE = /^\[(e?\d+)\]$/` and produces `CitationChip` elements backed by the `buildEvidenceCitations` map (built from `result.evidence_chain` + `result.timeline`). A chip is clickable only when its entry in the map carries a `node_id`; claims that reached the synthesis without a traceable KG node render as inert — the UI physically enforces the hallucination firewall. The module-level `_answerTwDone` and `_revealDone` Sets ensure typewriter and block-reveal animations fire exactly once per stable `messageId`, so thread history restores never retrigger animations.

### ChatInput.js — Composer bar

`ChatInput` enforces two safety contracts at the entry point of every query. The double-submission lockout (`disabled` prop from page.js + the inner `if (disabled) return` in `submit()`) forms a two-layer mutual exclusion guard against concurrent SSE pipeline runs, which would fork investigation state and produce incoherent cached results. The `MAX_SOFT = 8,000` / `MAX_HARD = 10,000` character two-tier limit enforces a predictable per-query token ceiling — a visible red-border warning window at 8,000 chars before the browser's hard `maxLength` bites at 10,000 — preventing inference cost blowup on uncapped inputs.

File attachments are read entirely client-side via `FileReader` with no upload endpoint: images and PDFs become base64 data URLs, text and code become plain strings, and `Promise.all` parallelizes multi-file reads. The `ContextMeter` embedded in the composer footer shows the exact Mistral-tokenizer token balance for the current thread — not an estimate — immediately before send, giving the PM a direct signal when prior investigation memory will be compressed. The `EffortSelector` (Low / Med / High / Extra / Max) exposes the reasoning-depth knob in the one place the user is already looking, not buried in settings.

### Investigation.js — Live RJR pipeline renderer and cited-answer UI

`Investigation.js` is the component that makes the black box visible. The 14-stage `PIPELINE` constant drives `nextStepTitle(stages)`, which shows a "ghost" card for the next stage about to begin, giving the user a sense of forward progress without ever showing a stage inconsistent with the actual route taken. The `blockReveal` guard and `shouldShowWaitMark` machinery suppress all stage reveals until the routing decision fires, preventing phantom investigation-stage suggestions during a lookup route.

The jury stage's `StageDetail` renderer surfaces the full survivor funnel (`judged → cleared ML → consensus → survivors`) with per-node ml scores (EmbeddingGemma cosine), per-vote verdicts (`v0:relevant`, `v1:neutral`), and the verbatim `evidence_span` that locked each vote — the exact data the deterministic grounding lock enforces in the backend. `RjrDetails` renders `ruled_out`, `missing_data`, `counter_evidence`, and the NLI `pass_rate` in named `Section` components, and the confidence badge is suppressed entirely when `confidence === 'none'`. `NodeDetailInline` fetches the actual KG node from `/api/graph/node/{id}` as an inline dropdown with an `alive` cancellation guard, showing the raw `normalized_text` + structured fields + `kg_node_facts` + graph neighbors — zero navigation, zero fabrication.

### InvestigationFlow.js — Woven answer renderer

`InvestigationFlow` solves the spatial coherence problem: before this component, the investigation prose and its charts were separate panels, breaking the causal thread between a claim and its evidence. The core is the plan builder's `take()` closure over a `placed` Set: sections are placed at most once, two-tier anchor detection (named `## Measured impact` heading first, then `IMPACT_RE = /impact|measured|revenue|cost|\$|churn|failed|affected/i` fallback) assigns visual clusters to their prose anchors, and a hard fallback force-appends KPIs and the impact chart after the last segment if neither anchor claimed them — guaranteeing headline numbers are always visible regardless of LLM output variation.

The streaming reveal uses offset-bearing segment positions from `segmentCaseFile` so `visibleText = typedProse.slice(seg.start, Math.min(seg.end, typedLen))` — the plan is computed once on `fullProse` and never recomputes during streaming, keeping chart positions stable as text arrives character by character. `WovenVisual` mounts (and plays its `iflow-rise` entrance animation) only when `segDone(seg)` flips true (i.e., `typedLen >= seg.end`). The component reuses `SectionBlock` and the full `REGISTRY` from `ReportView` with `forceOpen={true}` — zero parallel renderer, zero drift between the woven chat view and the standalone report view.

### InvestigationAnswer.js — Cited case-file prose renderer

`InvestigationAnswer` and its supporting `lib/parseCaseFile.js` are the serialization boundary between the RJR synthesis text and the interactive citation system. `parseCaseFile` uses regex marker search (not string splitting) with `re.exec(t)` index positions sorted before slicing, making the section parser order-independent — a rearranged LLM output still produces the correct `{ lead, happened, impact, verdict }` split. `tokenizeProse`'s 4-pass overlap-guarded lexer handles both `(F1)` parenthesised and bare `F1` citation forms via a negative-lookbehind on `BARE_CITE_RE`, preventing false matches against version strings or email addresses and duplicate matches against already-claimed paren cites.

`buildEvidenceCitations` joins `result.evidence_chain` with `result.timeline`'s `timeByRef` map in O(n) and returns a flat `{ [id]: { id, claim, node_id, timestamp } }` lookup. The `F*` (blue accent) vs `E*` (amber warning) color split is a one-line `id.startsWith('E')` check — trivially simple but only meaningful because the upstream pipeline actually distinguishes KG-extracted structural facts (from the NER/RE write path) from event-telemetry measurements (from the Evidence Analyst layer). The CSS enforces that `case-cite` chips and `rb-cite` chips in the structured report are visually byte-identical, so the PM reads one continuous document from prose to exhibits.

### InvestigationViz.js — Tabbed evidence-panel shell

`InvestigationViz` closes the loop from cited claim to source data. `NodeDetail`'s `alive` boolean cancellation guard ensures that rapid node-clicks on a slow ArcadeDB response never produce stale-overwrite bugs (without it, the second click's `setData(undefined)` would be overwritten by the first click's late response). The 360-character cap on `normalized_text` is deliberate: it matches the typical `evidence_span` length used by the jury's grounding lock — showing more would surface out-of-scope context; showing less would fail to reproduce the span the jury scored.

The `VizPanel` named export is used in two contexts: as the panel renderer inside `InvestigationViz`'s tabbed shell (legacy/lookup path) and as the inline `InlineChart` target inside `Message.js`'s woven report flow — the same five diagram components with zero duplication. The `from || source` / `to || target` edge normalization in the `flow` case and the `blocks || nodes` block normalization silently absorb schema drift between the synthesiser's two naming conventions, preventing blank diagrams that would be invisible as bugs. The one-frame RAF `rendering` gate (`setRendering(true)` → `requestAnimationFrame(() => setRendering(false))`) prevents blank panel flicker on tab switch without a `setTimeout` that could over-suppress.

---

## Moats in this subsystem

- **Context-memory firewall against fabrication.** `buildContext` in `page.js` anchors the latest investigation's full answer (12,000 chars, `middleTrim` head+tail) as an immovable head in every follow-up context string plus a machine-readable `invSkeleton` fact block. Proof: "of those how many from Stripe?" answers 53 from the investigation's own `[MEASURED NUMBERS]` block, not a re-query returning garbage.

- **Run-continuity across navigation.** Every in-flight investigation run caches in `invRunsRef` + `invCacheRef` + `threadUIRef`; `isViewingRun()` gates UI updates so background runs complete silently and restore fully on return. A `pending:{runId}` → `threadId` key migration handles pre-assignment races. No competing investigator tool maintains this contract across thread switches.

- **Citation chip system enforces grounding at the glass pane.** `preprocessCitations` + `CITATION_RE` intercept turns every `[F1]` / `[E2]` in the LLM answer into a `CitationChip`; the chip is interactive only when `buildEvidenceCitations` resolves a KG `node_id`. Claims without a provenance entry render as inert chips — the UI makes ungrounded claims visibly distinct without any extra logic.

- **DOM-querying chart animation (not pre-baked transitions).** `revealChart` queries the actual rendered DOM (`svg rect`, `svg path`, `.iviz-flow-node`) and applies staggered animations per element, using `getTotalLength()` for true stroke-draw on SVG paths. A `WeakSet` fires each animation once per DOM lifecycle. This works across all five diagram types without the animation layer knowing which chart was rendered.

- **Transparent reasoning audit trail.** `Investigation.js`'s `StageDetail` renders the full jury funnel (judged → cleared ML → consensus → survivors), per-survivor ml scores, per-vote verdicts, and verbatim `evidence_span`s. `RjrDetails` renders `ruled_out`, `missing_data`, and `counter_evidence`. The confidence badge is suppressed at `confidence === 'none'`. The system communicates uncertainty rather than papering over it.

- **Inline node-drill to source signal.** `NodeDetailInline` (Investigation.js) and `NodeDetail` (InvestigationViz.js) both fetch `/api/graph/node/{id}` from `atmos_kg` with an `alive` cancellation guard, showing `normalized_text` + `kg_node_facts` + graph neighbors as an inline dropdown — zero navigation required to traverse from a cited claim to the original API payload.

- **Woven prose-visual coherence.** `InvestigationFlow`'s offset-preserving `segmentCaseFile` + streaming `segDone` gate means visuals mount at the exact character position where their anchoring prose finishes typing. The plan is computed once on `fullProse` (never mid-stream), so chart positions are stable. The fallback force-appends KPIs after the last segment regardless of LLM output variation.

- **4-pass overlap-guarded cite lexer.** `tokenizeProse` in `parseCaseFile.js` handles `(F1)`, bare `F1`, `**bold**`, and full date strings with negative-lookbehinds and an `overlaps()` span guard — no false matches on version strings, emails, or already-claimed spans. Both parenthesised and bare cite forms produce chips, and the `F*` / `E*` color split encodes evidence class without any prose annotation.

- **Zero-cost icon delivery.** `IconSprite.js` mounts 63 `stroke="currentColor"` SVG symbols once in `<body>`; every icon reference in the entire application is a zero-RTT `<use href>` pointer. The synchronous `themeInit` IIFE in `<head>` eliminates flash-of-wrong-theme before first paint.

- **Two-layer double-submission guard.** `ChatInput`'s `if (disabled) return` in `submit()` plus `page.js`'s `isThinking || isStreaming || liveInv` mutex form a two-layer mutual exclusion that protects the 45-60s SSE pipeline from concurrent fork — one layer in the input, one in the orchestrator.

---

## For the website

- **"Ask a question. Watch the reasoning live."** Atmos streams the full 14-stage investigation pipeline — query decomposition, KG topic scoping, jury evaluation (144 candidates scored), PM-vs-Engineer debate, cited synthesis — as live timeline cards in the chat UI. Proof point: the `LiveThinking` component renders stage cards with streaming chain-of-thought as server-sent events arrive, with a real-time elapsed timer and a "up next" ghost card for the stage about to begin.

- **"Follow-ups that actually remember the investigation."** Ask "of those, how many from Stripe?" after a checkout investigation and Atmos answers 53 — from the investigation's own grounded numbers, not a re-query. Proof point: `buildContext` pins the full prior investigation answer (up to 12,000 chars) as an immovable anchor in every follow-up context, including the machine-readable `[MEASURED NUMBERS]` block the server injects.

- **"Every claim is one click from its source."** The citation chip system (`[F1]` blue = KG fact, `[E2]` amber = telemetry measurement) gives every sentence in the investigation answer a live link to the exact KG node, evidence span, and source API payload. Clicking a chip opens the source record inline — no tab switch, no context loss. A claim with no traceable source renders as an inert badge; the system makes ungrounded claims visible.

- **"Charts where the story places them, not at the bottom of a report."** The woven answer renderer places each visualization immediately after the prose paragraph that describes what it shows — the funnel chart appears mid-paragraph, surrounded by the text that references it. Proof point: `InvestigationFlow`'s `segmentCaseFile` + `segDone` gate means the chart mounts the moment its anchoring prose finishes typing.

- **"Uncertainty is first-class, not hidden."** The investigation explicitly names what it ruled out, which data was missing, and which claims the NLI grounding gate rejected. The confidence badge is suppressed when there is no evidence, not defaulted to "medium". The jury funnel (144 judged → 37 survivors) and per-claim NLI scores are all visible in the collapsed "Thought for Xs" toggle. This is what no-hallucination looks like in a UI — transparency, not silence.

- **"Switch tabs mid-investigation, come back to a complete answer."** Atmos caches every stage event for every active run; navigating to the KG explorer or another conversation and returning always restores the exact timeline and visualization state. No other PM intelligence tool maintains this contract across navigation.



------------------------------------------------------------------------------------------
