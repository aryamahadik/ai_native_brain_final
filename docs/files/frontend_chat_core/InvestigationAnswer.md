# InvestigationAnswer.js — Cited case-file prose renderer for RJR investigation results

**Location:** `frontend/components/InvestigationAnswer.js` · **Subsystem:** Frontend / Chat & Investigation Core UI · **~120 lines** (component) + `frontend/components/InvestigationAnswer.css` (~176 lines) + `frontend/lib/parseCaseFile.js` (~121 lines, shared library) · **Process:** Next.js 15 frontend (browser, `'use client'`)

---

## What it is

`InvestigationAnswer` is the React component that renders the cited prose narrative produced by the RJR (Recall → Jury → Reason) investigation engine. It takes a raw markdown-flavored text string (the synthesised case file from R10 synthesis, stages R0–R11) and renders it as a structured "case file" document: a lead paragraph, a "What happened" section, a "Measured impact" section, and a final "Verdict" — each paragraph tokenised so that inline citation handles (`F1`, `E2`, …) become interactive chips and temporal strings become visually distinct timestamp badges. The component is the primary reading surface the PM sees after asking a "why" question in the chat interface.

---

## Where it sits

**Upstream (what passes it data):**
- `frontend/components/Message.js` is the direct caller. It imports `InvestigationAnswer` and `buildEvidenceCitations` from `@/lib/parseCaseFile`. After confirming `message.investigation?.kind === 'rjr'` (an RJR-routed result that has no structured `report` field — pre-R12 or lookup path), `Message.js` builds the citation map with `buildEvidenceCitations(rjrResult)` and renders:
  ```jsx
  <InvestigationAnswer
    content={shown}          // typewriter-revealed text string
    typing={typing}          // boolean: still animating?
    citations={rjrCitations} // { F1: { id, claim, node_id, timestamp }, ... }
    onOpenCitation={onOpenCitation}
  />
  ```
- The `shown` string comes from `Message.js`'s `useTypewriter` hook, which reveals the full `message.content` word-by-word on first render and stays static on revisit (a `_answerTwDone` Set guards re-animation).
- `onOpenCitation` is set by `app/page.js` as `setOpenCitation`, which opens the `CitationDetailPanel` drawer.

**Downstream (what it calls):**
- `parseCaseFile(content)` — `@/lib/parseCaseFile.js` — splits the raw text into `{ lead, happened, impact, verdict, hasSections }`.
- `tokenizeProse(text)` — same library — turns a paragraph string into a flat token array `[{ kind:'text'|'bold'|'when'|'cite', value?, id? }]`.
- `splitParagraphs(text)` — same library — splits on double-newlines.
- `CitationDetailPanel` (indirectly, via the `onOpenCitation` prop) — a side drawer that shows the full KG node detail for the clicked citation.

**Sibling components that share the same parsing library:**
- `frontend/components/InvestigationFlow.js` — the woven report + prose flow (R12 path); it imports `tokenizeProse` and `splitParagraphs` directly and replicates the same `CiteChip` / `RichParagraph` pattern so the cite chips are visually identical across both rendering paths.
- `frontend/components/report/ReportView.js` and `report/CiteChip.js` — the structured report section; same chip style (`.rb-cite`) byte-matched to `.case-cite` in the CSS.

**DB / API involvement:** none direct. The component is purely a renderer; all data (investigation text, evidence chain, timeline) is already in `message.investigation.result` in the React state, populated earlier by the SSE stream from `POST /api/investigate`.

---

## Code walkthrough

### `CiteChip({ id, citations, onOpenCitation })` (lines 10–28)

Renders a single inline citation handle (e.g. `F3`, `E7`).

```js
const meta = citations?.[id];
const clickable = !!(meta?.node_id && onOpenCitation);
const kind = id.startsWith('E') ? 'telemetry' : 'fact';
```

- **`kind` discrimination:** IDs starting with `E` are evidence/telemetry (event-level data); all others (`F…`) are knowledge-graph facts. This drives two separate CSS classes (`case-cite--fact` = blue accent tint; `case-cite--telemetry` = amber/warning tint) — the colour difference is a deliberate visual signal that the user is looking at a different class of evidence.
- **Clickability gate:** a chip is interactive only when the citation map resolves to an object with a `node_id` (i.e. a live KG node the graph explorer can open). Chips without a matching node render as static text badges, never broken-link buttons.
- **Accessibility:** clickable chips carry `role="button"`, `tabIndex={0}`, and an `onKeyDown` handler for Enter/Space — full keyboard navigation without a `<button>` wrapper.
- **Tooltip:** `title={meta?.claim || id}` exposes the claim sentence on hover, giving the user a preview of the evidence before clicking.

### `WhenChip({ text })` (lines 30–32)

A thin wrapper that renders a recognised date/time string as a `<time>` element with class `case-when`. The CSS renders it as a monospace, tab-numeral, sunken pill (similar to a code badge) so timestamps are visually distinct from prose without interrupting reading flow.

### `RichParagraph({ text, citations, onOpenCitation })` (lines 34–56)

Calls `tokenizeProse(text)` — the span-aware multi-pass lexer in `parseCaseFile.js` — and maps each token to its React element:

| `tok.kind` | rendered as |
|---|---|
| `'text'` | plain `<span>` |
| `'bold'` | `<strong>` |
| `'when'` | `<WhenChip>` |
| `'cite'` | `<CiteChip>` with `id`, `citations`, `onOpenCitation` |

The token list is produced by `tokenizeProse` (see below), so this component never does any regex work itself — it is a pure renderer over an already-resolved token stream.

### `ProseBlock({ text, citations, onOpenCitation })` (lines 58–62)

Calls `splitParagraphs(text)` — splits on `/\n{2,}/`, collapses single newlines to spaces, filters empty — then renders each paragraph as a `<RichParagraph>`. This is the standard entry point for multi-paragraph text.

### `CaseBody({ content, citations, onOpenCitation })` (lines 64–110)

The structural router. Calls `parseCaseFile(content)` and branches:

**If `parsed.hasSections` is false** (the LLM returned a plain blob with no `## What happened` / `## Measured impact` / `## Verdict` markers): renders a single `<ProseBlock>` of `parsed.lead || content`. This is the graceful-fallback path — the component never breaks on unstructured text.

**If `parsed.hasSections` is true**: renders four blocks in document order:
1. `parsed.lead` — if present, in a `<div className="case-lead">`. CSS sizes this at `--t-body` (16 px / 1.62) with full `--ink` colour — the highest-contrast text, the PM's first reading target.
2. `parsed.happened` — in a `<section className="case-section">` with heading "What happened". CSS: `--t-sm` heading at `font-weight:600` / `--ink`; body at `--ink-2` (subdued), `max-width:74ch`.
3. `parsed.impact` — in a `<section className="case-section">` with heading "Measured impact". Same styling as `happened`.
4. `parsed.verdict` — in a `<section className="case-verdict">` with heading "Verdict". The body uses full `--ink` (not `--ink-2`), making this the visually resolved conclusion.

The headings are rendered with `<h2 className="case-heading">` styled at `--t-sm` (not a full section-title size) so they read as prose sub-heads sitting one typographic step below the report's 21px section titles — intentional hierarchy signal.

### Default export: `InvestigationAnswer({ content, citations, onOpenCitation, typing })` (lines 113–120)

```js
export default function InvestigationAnswer({ content, citations, onOpenCitation, typing = false }) {
  return (
    <div className={`case-file${typing ? ' case-file--streaming' : ''}`}>
      <CaseBody content={content} citations={citations} onOpenCitation={onOpenCitation} />
      {typing && <span className="streaming-cursor" />}
    </div>
  );
}
```

- **`typing` prop:** when `true` (typewriter still in progress), the `case-file--streaming` modifier is added. The CSS rule `.case-file:not(.case-file--streaming) > *` applies a staggered `case-rise` keyframe animation (fade-up 8px, 0–0.2s stagger per child). Streaming mode opts OUT of this animation to avoid fighting the typewriter; it shows a `streaming-cursor` blink instead.
- **`streaming-cursor`:** a CSS `::after` pseudo-element blink; present only while `typing === true`.
- **Motion safety:** `@media (prefers-reduced-motion: reduce)` disables all `case-rise` animations.

---

### `parseCaseFile.js` — the parsing library (lines 1–121)

#### `parseCaseFile(text)` (lines 2–35)

Splits the RJR synthesis output into the four named slots using a regex marker search, not string splitting:

```js
const re = new RegExp(`^##\\s*${m.title.replace(/\s+/g, '\\s+')}\\s*$`, 'im');
```

- Three markers searched: `## What happened`, `## Measured impact`, `## Verdict`.
- Each match records `index` (start of the `##` line) and `end` (end of the heading line). Text before the first marker = `lead`; text between successive markers = that section's body; text after the last marker = `verdict` body.
- Positions are sorted by `index` before slicing — order-independent parsing even if the LLM rearranges sections.
- Returns `hasSections: false` if no markers found — the plain-prose fallback path.

#### `buildEvidenceCitations(result)` (lines 38–55)

Builds the citation lookup map consumed by `CiteChip`. Iterates `result.evidence_chain` (each entry has `cite`, `claim`, `node_id`, `timestamp`) and `result.timeline` (each row has `ref` and `time`) and merges them:

```js
map[id] = { id, claim: row.claim, node_id: row.node_id,
            timestamp: row.timestamp || timeByRef[id] || null };
```

- `timeByRef` resolves timestamps for citations that appear in the timeline but not the evidence chain directly.
- Duplicate `cite` IDs are skipped (first occurrence wins).
- Returns a flat `{ [id]: { id, claim, node_id, timestamp } }` object — `O(1)` lookup per chip render.

#### `tokenizeProse(text)` (lines 74–113)

A span-aware, multi-pass lexer. It scans the string four times with four regexes, records all non-overlapping spans with their type, sorts them by start position, then linearly emits tokens:

| Regex | Pattern | Token kind |
|---|---|---|
| `PAREN_CITE_RE` | `\(([FE]\d+)\)` | `cite` (parenthesised form) |
| `BARE_CITE_RE` | `(?<!\()(?<![@.\d])([FE]\d+)\b(?!\))` | `cite` (bare form, not already matched) |
| `DATE_RE` | Full month names + `\d{1,2},? \d{4}` + optional `at HH:MM AM/PM UTC` | `when` |
| `BOLD_RE` | `\*\*[^*]+\*\*` | `bold` (strips `**` delimiters) |

- **Overlap guard:** `overlaps(spans, start, end)` prevents later passes from clobbering spans already claimed. This ensures a date inside a citation argument is not double-tokenised.
- **Two cite forms:** `PAREN_CITE_RE` runs first and claims `(F1)` as a whole token; `BARE_CITE_RE` (with negative lookbehind `(?<!\()`) then picks up bare `F1` that did not already match — so both `(F1)` and ` F1 ` in prose become cite chips without duplication.
- After sorting by `start`, a linear pass emits `text` tokens for gaps between spans, then the typed token for each span. Remaining suffix after the last span is emitted as `text`.

#### `splitParagraphs(text)` (lines 115–120)

```js
return String(text || '').split(/\n{2,}/).map((p) => p.replace(/\n/g, ' ').trim()).filter(Boolean);
```

Splits on two or more consecutive newlines (standard markdown paragraph separator), collapses embedded single newlines to spaces, trims whitespace, drops empty strings.

---

### CSS (`InvestigationAnswer.css`) — typography contract

The CSS file enforces a strict visual contract: the case-file prose must be **indistinguishable** from the structured `ReportView` prose that follows it. Key rules:

- **`.case-lead .case-p`:** `font-size: var(--t-body)` / `line-height: 1.62` / `color: var(--ink)` — matches `.rb-body--lead`.
- **`.case-section-body`:** `color: var(--ink-2)` / `max-width: 74ch` — matches `.rb-body`.
- **`.case-verdict-body`:** `color: var(--ink)` (full ink, not subdued) — the resolved conclusion stands out.
- **`.case-cite` / `.case-cite--fact` / `.case-cite--telemetry`:** `font-family: var(--font-mono)` / `font-size: 10px` / `font-weight: 600` / `border-radius: var(--r-xs)`. Fact chips: `var(--accent)` / `var(--accent-weak)` tints. Telemetry chips: `var(--warning)` / `var(--warning-weak)` tints. The CSS comment explicitly notes these are "byte-identical to `.rb-cite`" in `report.css`.
- **`.case-when`:** monospace, `font-feature-settings: 'tnum'`, `var(--sunken)` background — date pills are quiet but scannable.
- **Stagger animation:** `.case-file:not(.case-file--streaming) > *:nth-child(n)` applies `animation-delay` 0 / 0.05s / 0.1s / 0.15s / 0.2s for the first five children. Disabled during streaming and under `prefers-reduced-motion`.
- **Separation model:** the prose narrative ends with `margin-bottom: var(--s-6)`, which creates the transition gap to the structured report section below. No decorative rule or box is used — whitespace is the only separator.

---

## Data in → Data out

**Props in:**

| Prop | Type | Source |
|---|---|---|
| `content` | `string` | `shown` from `Message.js` `useTypewriter` — the synthesis text from `rjrResult.answer` / `message.content` |
| `citations` | `{ [id: string]: { id, claim, node_id, timestamp } }` | built by `buildEvidenceCitations(rjrResult)` in `Message.js`; `rjrResult` = `message.investigation.result` from `/api/investigate` SSE |
| `onOpenCitation` | `function(meta)` | `setOpenCitation` from `app/page.js`; opens `CitationDetailPanel` |
| `typing` | `boolean` | from `useTypewriter`; `true` while typewriter animation is in progress |

**`content` text structure (what `parseCaseFile` expects):**

```
<lead prose>

## What happened
<body prose, may contain (F1) or F1 bare citations and "March 15, 2025" dates>

## Measured impact
<body prose with E1, E2 telemetry citations>

## Verdict
<conclusion prose>
```

**Citation map entry (from `buildEvidenceCitations`):**
```js
{
  F1: { id: 'F1', claim: 'promo-code validation error …', node_id: '#27:1234', timestamp: 'March 15, 2025' },
  E2: { id: 'E2', claim: 'stripe charge failed …', node_id: '#24:88',  timestamp: null }
}
```

**Rendered output (React tree):**
```
<div class="case-file [case-file--streaming]">
  <div class="case-lead">
    <p class="case-p">…lead prose with <strong>, <time class="case-when">, <span class="case-cite case-cite--fact">F1</span>…</p>
  </div>
  <section class="case-section">
    <h2 class="case-heading">What happened</h2>
    <div class="case-section-body">…</div>
  </section>
  <section class="case-section">
    <h2 class="case-heading">Measured impact</h2>
    <div class="case-section-body">…</div>
  </section>
  <section class="case-verdict">
    <h2 class="case-heading">Verdict</h2>
    <div class="case-verdict-body">…</div>
  </section>
  [<span class="streaming-cursor" />]
</div>
```

---

## The moat

**Provenance made touchable, not decorative.** Every grounded fact in the RJR pipeline carries a KG node ID and a verbatim evidence span — the NLI fact-check (DeBERTa) and the jury's `evidence_span` grounding lock ensure no claim reaches the synthesis without a traceable source. This component surfaces that provenance chain directly as inline citation chips. When the PM clicks `F3`, they open the KG node that the jury voted on, the original signal text, and the exact span that grounded the claim. A competitor that sends raw LLM answers cannot retrofit this because the citations do not exist in an ungrounded pipeline; here they are a structural byproduct of the write path.

**Semantic distinction between fact and telemetry citations.** `F…` chips (blue) represent KG-grounded facts extracted by the NER/RE pipeline; `E…` chips (amber) represent event-telemetry counts from the Evidence Analyst layer — a fundamentally different class of evidence (statistical measurement vs. structural graph fact). The colour split prevents a PM from treating a "227 failed events" statistic the same as a "promo-code AFFECTS checkout-service" triple. This distinction is encoded in a single `id.startsWith('E')` check — trivially simple but only meaningful because the upstream pipeline actually maintains the distinction.

**Span-aware cite lexer without ambiguity.** The four-pass overlap-guarded tokeniser in `tokenizeProse` handles the full surface variety the synthesis LLM produces: parenthesised `(F1)`, bare `F1`, markdown bold `**…**`, and long-form dates (`March 15, 2025 at 11:42 AM UTC`). The negative-lookbehind on `BARE_CITE_RE` prevents false matches against email addresses, version strings (`v2.1`), or already-claimed parenthesised cites. This robustness means the citation chips never produce broken links or duplicate chips regardless of which prose style the LLM chose.

**Typography contract enforced at the CSS level.** The case-file prose and the structured `ReportView` exhibits that follow it are rendered by two different React components from two different code paths, but the CSS is explicitly designed so they are visually indistinguishable — matching font size, line height, ink colour, max-width, cite chip geometry, and number formatting (`font-variant-numeric: tabular-nums`). This means the PM reads a single continuous document ("case file → exhibits"), not two glued-together widgets. The CSS comment records this design decision explicitly: "the two must read as ONE document."

**Streaming-safe animation model.** The stagger reveal animation is disabled precisely during typewriter streaming — toggling `.case-file--streaming` — so the progressive text reveal is never fought by a competing keyframe. On completion, the stable text receives the gentle rise animation on first view only (the `_answerTwDone` Set in `Message.js` prevents re-animation on revisit). This is a detail that distinguishes a polished product from a prototype.

---

## Website angle

- **"Every answer is a cited case file, not a chatbot reply."** The product presents RJR investigation results as structured case files — lead, what happened, measured impact, verdict — where every factual claim is a live, clickable citation linked to the original KG node and evidence span. Proof: the investigation for "why are checkouts dropping?" returns F-chips (grounded facts) and E-chips (event counts) that open directly to the source data in the KG explorer.

- **"Blue facts, amber data — your team can read the confidence at a glance."** KG-extracted structural facts and telemetry measurements render as colour-coded chips within the prose narrative, so a PM can instantly distinguish "the cart-fix commit is linked to the promo-code failure" (a graph fact, blue) from "227 Stripe charges failed in a 4-hour window" (a measured count, amber) without reading a methodology footnote.

- **"The same answer, word for word, every time — not a hallucinating assistant."** The deterministic RJR pipeline (jury at temp=0, hypothesis caching, NLI gate) produces a stable answer on identical data; the citation renderer faithfully surfaces the provenance that makes that stability auditable — nothing is invented, everything can be traced.
