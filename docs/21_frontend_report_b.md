# Frontend · Report Renderer B: Timeline, Actions, Ruled-Out, Caveats, Coverage, Prose

## Thesis

Report Renderer B is the half of the AI investigation report that makes Atmos's hallucination firewall visible to the human reader. Where Renderer A handles the structural lead sections, this subsystem renders every block that discloses limits, grounds facts in sources, and makes the investigator accountable: a grounded incident timeline with named DEPLOY / IMPACT pivots; an actions strip whose CTAs only appear when the target tool is verifiably in scope; an accordion of every tested-and-discarded theory with dual evidence lanes; an amber-accented caveats block surfacing NLI entailment scores, causal-ceiling cards, and counter-evidence; an 18-chip source-coverage audit strip showing which tools were queried and what they returned; and a narrative prose renderer that double-sanitizes LLM text and anchors every claim to a CiteChip. Together these six components form a continuous grounding contract: no claim is shown as fact without a citation chip, no confidence is displayed without the backing NLI score, no causal verdict survives without disclosing the DeBERTa entailment result, and no action button appears unless the target integration had real signals in the investigation. The moat is not any single component — it is the architectural discipline that every piece of output the user reads traces back to a verifiable row in the knowledge graph.

---

## Architecture & data flow

The six components are pure React renderers: they receive structured block objects delivered by the SSE `/api/investigate` stream and produce DOM. No component makes a secondary fetch, runs model inference, or writes to any store. All expensive work — PPR traversal, NLI gating, entity resolution, coverage derivation — is done in the backend pipeline and baked into the block payloads.

```
/api/investigate (FastAPI, SSE)
  └── brain/read/investigate_all.py  (RJR pipeline R0–R11)
        ├── brain/read/synthesize.py  (R10 cited synthesis)
        │     └── brain/read/casefile.py  (contract: provenance ledger, strip_md, confidence, ruled_out)
        └── brain/read/report/
              ├── blocks/timeline.py   → block{kind:"timeline", events[], pivots, citations[]}
              ├── blocks/ruled_out.py  → block{kind:"ruled_out", items[], citations[]}
              │     └── _caveats_block()   → block{kind:"caveats", cards[], citations[]}
              ├── coverage.py          → block{kind:"coverage_strip", coverage{}, citations[]}
              ├── actions.py           → block{kind:"actions", actions[], citations[]}
              └── sections.py          wraps all into ReportSpec + prose blocks
                    ↓
lib/investigateStream.js  (parses [REPORT]{...} tag in SSE)
  └── components/Investigation.js
        └── components/report/ReportView.js
              REGISTRY = { timeline, actions, ruled_out, caveats, coverage_strip, prose, … }
              └── SectionBlock.js  (section chrome + block dispatch)
                    ├── TimelineBlock.js
                    ├── ActionBar.js
                    ├── RuledOut.js
                    ├── Caveats.js
                    ├── CoverageStrip.js
                    └── ProseBlock.js
                          └── CiteChip.js  →  CitationDetailPanel  (on click)
```

**Shared primitives across all six:**
- `CiteChip` — renders `[F#]` / `[E#]` citation handles; `onOpenCitation` callback opens the `CitationDetailPanel` for the KG node.
- `intColor(slug)` from `vizTheme.js` — golden-angle HSL color for each of the 18 integrations, consistent across every chart, timeline dot, and coverage chip in the product.
- `cleanLabel(s)` from `vizTheme.js` — strips leaked LLM markdown (`**bold**`, `` `backtick` ``, `# heading`, `[link](url)`, etc.) before any string enters the DOM. Mirrors Python `casefile.strip_md`.
- `usePrefersReducedMotion()` — a shared hook pattern (independent in each file) that subscribes to the OS `prefers-reduced-motion` media query and kills all CSS transitions/animations reactively.
- Design-system CSS variables only: `--accent`, `--warning`, `--danger`, `--success`, `--ink-*`, `--s-*`, `--r-*`, `--t-*` — zero hardcoded colors; automatic dark/light adaptation.

All blocks sit in the **breakdown** accordion section of the report (behind "Show the full breakdown"), except the `prose` verdict lede which is always-open in the lead. The `ReportView` registry is the single dispatch point; adding a new block kind requires only a new entry.

---

## Files at a glance

| File | Role | Moat in one line |
|---|---|---|
| [`TimelineBlock.js`](files/frontend_report_b/TimelineBlock.md) | Chronological incident spine with named DEPLOY/IMPACT pivot markers, deterministic 9-row cap, and gap-honest ellipsis | Pivots are grounded by the backend (never LLM-invented); `selectSignificant` deterministically preserves them through any truncation. |
| [`ActionBar.js`](files/frontend_report_b/ActionBar.md) | Tiered "Next steps" CTA strip (primary/secondary/tertiary/danger); danger tier has a 2-click confirm flow | Actions only appear for tools verifiably in scope; the danger armed-state + auto-disarm prevents accidental rollback triggers. |
| [`RuledOut.js`](files/frontend_report_b/RuledOut.md) | Accordion of every tested-and-discarded hypothesis with Supports/Counters evidence chips | Surfaces falsification explicitly; `evidence_for`/`evidence_against` ref IDs come from the NLI-verified provenance ledger — the synthesiser cannot invent new ones. |
| [`Caveats.js`](files/frontend_report_b/Caveats.md) | Amber left-accent note cards for causal ceiling, NLI grounding stats, missing data, and counter-evidence | The causal card (DeBERTa `root_cause_entailed === false`) is always first and mandatory — the UI cannot omit the epistemic ceiling. |
| [`CoverageStrip.js`](files/frontend_report_b/CoverageStrip.md) | 18-chip source-coverage audit strip: lit (record count) vs dim (queried, no data) | "Queried but silent" dim chips make data gaps explicit; `TOOL_ORDER` pin keeps layout stable across every investigation. |
| [`ProseBlock.js`](files/frontend_report_b/ProseBlock.md) | LLM narrative text renderer (verdict lede, TL;DR bullets, appendix items) with confidence pill and citations | Triple-layer markdown sanitizer (Python → `cleanLabel` on plain fields → `useMemo(cleanLabel)` inside `Markdown`); confidence pill reads the R11 DeBERTa NLI score, not LLM self-assessment. |

---

## Deep dive

### TimelineBlock.js

`TimelineBlock` renders the incident chronology as a vertical spine-and-dot list. Three events — FIRST SIGNAL, DEPLOY, and IMPACT — are identified and promoted as named pivot markers by `brain/read/report/blocks/timeline.py`; the frontend merely respects the `is_pivot`/`pivot` flags it receives. The most defensible piece of the implementation is `selectSignificant(events, cap=9)`: it seeds a `keep` set with all pivot indices plus the first and last row (span anchors), then fills remaining budget slots with evenly-spaced indices derived by integer rounding. This guarantees that a 40-event list always yields a 9-row default view that (a) includes every causal pivot, (b) spans the full time window, and (c) samples the interval evenly — with no randomness and no recomputation across re-renders. Omitted rows are communicated honestly: a `⋮` ellipsis is rendered on the spine rail at the exact gap position, and the toggle button reports the precise hidden count (`Show all N events`). Timeline dots and pivot badges are colored by `intColor(integration)` — the same golden-angle HSL palette used in the KG graph explorer and every chart block, so a PM can identify at a glance that the DEPLOY came from GitHub and the IMPACT from Sentry.

### ActionBar.js

`ActionBar` renders the grounded "Next steps" button strip that closes every investigation report. The backend `actions.py` builder computes the allowed-tool universe from four independent sources (plan integrations, lane tool lists, subgraph nodes, timeline sources) before emitting any `Action` dict via `contract.action()` — a tool is only a valid action target when it appears in the investigation's own evidence scope. The frontend contributes two pieces of logic on top of faithful rendering: (1) a tier-stable sort (`TIER_ORDER = { primary:0, secondary:1, tertiary:2, danger:3 }`) that guarantees primary buttons are always leftmost regardless of backend emission order; and (2) a two-click confirm flow for `danger`-tier actions — first click attempts `window.confirm()`, a cancel or unavailable dialog enters a 3,500 ms `armed` state with label mutation to `"Confirm?"` and a red glow ring, and a second click in that window fires the action. The auto-disarm timeout ensures a mis-click never leaves the UI stuck. The entire component is zero-cost at render time: no fetch, no model inference, one DOM render cycle.

### RuledOut.js

`RuledOut` is the epistemic-transparency component: it renders every hypothesis the investigator tested, whether it was ruled out, judged possible, or judged likely. The three-way `ASSESSMENT` vocabulary (`ruled_out / possible / likely`) is intentional — it prevents binary classification and keeps ambiguous theories visible in amber. For each item, a `EvidenceRow` renders two colour-coded evidence lanes: `evidence_for` (green dot, "Supports") and `evidence_against` (red dot, "Counters") — both populated with clickable `CiteChip` handles whose ref IDs come from `casefile.py`'s NLI-verified provenance ledger. Because the synthesiser can only reference IDs that already exist in the ledger, it is architecturally impossible for a counter-evidence chip to point to a fabricated source. The accordion body animates via a CSS `grid-template-rows: 0fr → 1fr` toggle, avoiding any JavaScript height measurement and the reflow costs that come with it; `usePrefersReducedMotion` kills both the grid transition and the chevron rotation for users who need it.

### Caveats.js

`Caveats` is the mandatory honesty block. The backend `_caveats_block()` function in `ruled_out.py` emits a safety-net card even when all upstream fields are absent, so the component's short-circuit (empty `cards` array) cannot trigger in normal operation. Cards are sorted on render so the `kind:'causal'` card is always first — the 3px amber rail and "Causality note" eyebrow make it visually unmistakable. This card is emitted when `result.grounding.root_cause_entailed === false` (R11 DeBERTa-NLI gate), and its `detail` object carries `root_cause_score` (formatted as `toExponential(1)` for very small NLI cosine values) and `pass_rate` (displayed as an integer percentage). The `detailValue` formatter handles the transition from raw floats to readable chip text: rate keys multiply by 100 and round, `root_cause_score` switches between `toExponential(1)` and `toFixed(3)` based on magnitude. Counter-evidence strings from `result.counter_evidence[]` are rendered as amber cards with `CiteChip` handles where the body text contains `F#`/`E#` refs verified by the backend's `_grounded_refs_in()` regex before inclusion. The amber accent is reserved exclusively for uncertainty — `info`-severity cards (e.g. confirmed entailed claims) use a neutral hairline, so the amber colour retains its semantic meaning throughout the report.

### CoverageStrip.js

`CoverageStrip` renders all 18 integrations as pill chips in the canonical `TOOL_ORDER` sequence — a locally pinned constant deliberately decoupled from any future reordering in `vizTheme.INTEGRATIONS`. A lit chip (contributed) carries `intColor(slug)` dot + name + tabular-numeric count from `info.count`; a dim chip (queried, no data) carries a hollow border dot and muted text with no count. The distinction matters: a dim Sentry chip during an error investigation is itself a signal worth investigating, and hiding it would obscure a real data gap. The backend `build_coverage()` guards strictly — a plan entry with `scope_signals = 0` stays dim even if the integration was a candidate. The "defensive extra" pattern in the chip list (`const extra = [...contributed, ...empty].filter(t => !TOOL_ORDER.includes(t))`) ensures a future 19th integration is appended to the tail rather than silently dropped. The tooltip from `contributedTitle(name, info)` provides three layers of grounding: the record count, the stream names (e.g. `github/commits`), and the investigation plan's stated reasons for drawing on that tool. The whole backend build is LLM-free and zero-latency — deterministic Python dict traversal over already-computed investigation state.

### ProseBlock.js

`ProseBlock` is the text-first block responsible for the verdict lede, TL;DR bullets, appendix sub-questions, and all inline prose sections. Its most defensible property is the three-layer markdown sanitization chain: Python `casefile.strip_md` runs before serialisation; `cleanLabel` runs on every plain-text field (headline, title, reason, each individual bullet entry) immediately on entry to JSX; and inside the `Markdown` sub-component, `useMemo(cleanLabel, [text])` runs again before passing to `ReactMarkdown`. This means a model that emits `**Verdict: something went wrong**` in a headline field renders as `Verdict: something went wrong` — no leaked asterisks, across all three layers. The `ConfidencePill` reads `block.confidence.level` from `casefile.py`'s R11 DeBERTa-NLI gate output — `high/medium/low/unverifiable` — and renders the percentage as `Math.round(score * 100)%` from the raw float. The `title` attribute exposes `confidence.why` on hover: the pipeline's plain-English explanation for the rating. The role-driven layout (`data-role="verdict"` on the container div) means the LLM compositor drives typography via a controlled-vocabulary field in the block JSON; it cannot accidentally produce a hero headline by choosing different wording. The `.rb-foot` footer only renders when `hasFoot = citations.length > 0 || hasConf` — uncited prose blocks have no footer, making groundedness visually distinguishable at a glance.

---

## Moats in this subsystem

- **Grounded pivot assignment, not LLM inference.** `timeline.py` assigns FIRST SIGNAL, DEPLOY, and IMPACT roles by tracing directly to `result.integration_plan.change_tools`, `result.events.sample_failures`, and event timestamps — never an LLM guess. The frontend cannot hallucinate a pivot marker that the evidence doesn't support.

- **Deterministic, pivot-preserving truncation.** `selectSignificant(events, 9)` seeds the keep-set with all `is_pivot` indices before any evenly-spaced fill — pivots always survive the cap with no randomness, identical output for identical input.

- **Scope-gated action buttons.** `actions.py` builds the allowed-tool universe from four independent evidence sources and guards every emitted action against it. A "Create ticket in Jira" CTA only appears when Jira has real signals in the investigation — the frontend faithfully renders the grounded builder's output, never more.

- **Destructive action 2-click confirm with auto-disarm.** The `danger` tier implements `window.confirm()` → fallback `armed` state → 3,500 ms auto-reset, fully self-contained per button, preventing accidental rollback triggers in a live PM report.

- **Falsification made interactive.** `RuledOut` renders `evidence_against` chips alongside `evidence_for` chips; those ref IDs come from `casefile.py`'s NLI-verified provenance ledger — the synthesiser cannot invent a new one. Counter-evidence is clickable, traceable to the original KG node.

- **Non-negotiable causal ceiling.** `Caveats.js` sorts the `kind:'causal'` card first and renders it with a heavier visual treatment (3px rail vs 2px), regardless of backend emission order. The card is emitted whenever `root_cause_entailed === false` and a safety-net card is always present — there is no code path that omits the epistemic disclosure.

- **NLI scores rendered as first-class data.** The `pass_rate`, `root_cause_score`, `checked`, and `entailed` values from the R11 DeBERTa-NLI gate are formatted and rendered as chip-style detail annotations on the caveats card — not internal metrics, but visible confidence receipts for the PM.

- **"Queried but silent" dim chips surface real data gaps.** The dim chip class in `CoverageStrip` explicitly shows which of the 18 integrations were asked and returned nothing — a capability most AI tools elide. A dim Sentry chip during an error investigation is actionable signal.

- **Canonical tool order, stable across all investigations.** `TOOL_ORDER` in `CoverageStrip` is locally pinned, independent of backend ordering. Every investigation's coverage strip has an identical visual layout — a PM knows where to look for Stripe or Sentry after the first run.

- **Triple-layer markdown sanitization.** Python `casefile.strip_md` + JS `cleanLabel` on plain fields + `useMemo(cleanLabel)` inside `Markdown` means leaked LLM formatting never reaches the DOM on any code path. The same `cleanLabel` runs on event labels, hypothesis text, caveat bodies, coverage chip names, action labels, and prose text — one function, applied everywhere.

- **Confidence is a grounded score, not decoration.** `ConfidencePill` reads the R11 DeBERTa-NLI result (`level` ∈ `{high, medium, low, unverifiable}`, raw `score` float); `"High confidence"` means the NLI model confirmed entailment — it is not the LLM's self-assessment. The `why` tooltip exposes the pipeline's plain-English reasoning on hover.

- **Zero LLM and zero network cost at render time.** All six components are pure React renderers. Backend computation (NLI gating, PPR traversal, coverage derivation, action scoping) happens once and is baked into the SSE payload. Render cost is a few microseconds of React reconciliation per block.

- **Accessibility first-class throughout.** `prefers-reduced-motion` is honoured reactively via a `matchMedia` subscriber (not a static flag) in `TimelineBlock` and `RuledOut`; `@media` fallbacks are belt-and-suspenders. ARIA accordion pattern (`aria-expanded`, `aria-controls`, `role="region"`) in `RuledOut`; `role="list"` + `role="listitem"` in `CoverageStrip`; `aria-hidden` on all decorative SVGs; `aria-pressed` on danger buttons; `focus-visible` rings throughout.

---

## For the website

- **"Every deploy, every failure — one timeline with zero guesswork."** The FIRST SIGNAL, DEPLOY, and IMPACT markers are derived directly from your real tools (GitHub commits, Sentry errors, Stripe failures) and placed automatically on the chronology. Proof point: each pivot is assigned by tracing to a real change-tool event or failure sample in the investigation result — no LLM-invented timestamps.

- **"Atmos shows its work — every theory it tested and exactly why it rejected each one."** The Ruled Out panel exposes every discarded hypothesis with specific counter-evidence chips, each traceable to the original KG node. Proof point: `evidence_against` ref IDs are provenance-ledger IDs assigned during NLI-verified KG writes — the synthesiser cannot fabricate a new one.

- **"Every answer ships with its own confidence receipt."** The investigation report surfaces the DeBERTa-NLI entailment score for the causal claim, the pass rate for all cited evidence, and a mandatory Causality note card whenever the causal verdict isn't verbatim-entailed. Proof point: when `root_cause_entailed === false`, the frontend places the amber causal card first and caps confidence at medium — there is no code path to a "high confidence" causal verdict without direct entailment.

- **"Grounded next steps, not a generic checklist."** Every CTA in the Next Steps strip — "Create incident in Jira", "Roll back deploy" — is derived from the investigation's own evidence scope. A tool that had no signals in this investigation gets no button. Proof point: `actions.py` checks four independent evidence sources before emitting any action; `ActionBar` renders exactly what the grounded builder produced.

- **"Atmos tells you which of your 18 tools it asked — and which stayed silent."** The source coverage strip shows all 18 integrations as lit or dim chips, grounded counts visible. Proof point: a dim chip means "queried, no data" — not omitted. The backend `build_coverage` guards: `scope_signals = 0` keeps a chip dim even if the tool was a candidate.

- **"Clean reports from imperfect models."** The triple-layer markdown sanitizer (Python → plain-field `cleanLabel` → `useMemo` inside Markdown) means the report never shows `**leaked asterisks**` or raw `# headers` in the narrative — a persistent issue with raw LLM output rendering that Atmos has eliminated by design.

- **"Destructive AI actions are confirmed, not trusted."** The danger-tier two-click confirm (native dialog + fallback armed state with visual ring + 3.5s auto-disarm) means a rollback button in a PM report cannot be triggered by a wayward click — demonstrable live in any demo.
