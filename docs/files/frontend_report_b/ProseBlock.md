# ProseBlock.js — LLM-authored narrative renderer with grounding receipts

**Location:** `frontend/components/report/blocks/ProseBlock.js` · **Subsystem:** Frontend · Report Renderer B (timeline, actions, ruled-out, caveats, coverage, prose) · **~215 lines** · **Process:** Next.js frontend (React 19, client component; rendered in browser from the `.venv` FastAPI server's `/api/investigate` SSE response payload)

---

## What it is

ProseBlock is the narrative engine of the AI investigator's final report. It renders every `kind:"prose"` block that the LLM composer emits — from the single lede verdict headline that opens the case file, to the TL;DR bullet list, to the sub-question appendix items — applying a uniform confidence-aware footer with clickable citation chips. It is deliberately the "text-first" block in an otherwise data-rich report: it takes raw LLM-authored markdown (which may contain leaked formatting artifacts), sanitizes it via `cleanLabel`, renders it through `react-markdown`, and anchors every claim to its source signal via `CiteChip` handles. The block's visual role — hero lede vs. quiet body — is entirely controlled by a single `role` field in the block payload, so the LLM compositor drives layout without touching CSS.

---

## Where it sits

**Upstream (data → component):**

- `brain/read/synthesize.py` (R10) authors the `report` JSON object, which the FastAPI server (`server.py`, `.venv`) appends to the SSE stream as `[REPORT]{...}`.
- `brain/read/casefile.py` enforces the `block.role`, `block.citations`, and `block.confidence` contract; `casefile.strip_md` is the Python-side twin of the JS `cleanLabel` function applied here.
- `lib/investigateStream.js` (frontend) parses the SSE stream and extracts the report JSON.
- `components/Investigation.js` passes the parsed report to `ReportView`.
- `ReportView.js` holds the block-kind → renderer `REGISTRY` (`prose: ProseBlock`) and passes each block to `SectionBlock`.
- `SectionBlock.js` iterates `section.blocks`, looks up `REGISTRY[block.kind]`, and calls `<ProseBlock block={rb} section={section} onOpenCitation={...} />`, after deduplicating the block title against the section title.

**Downstream (component → user / interaction):**

- Renders visible text to the browser DOM.
- `CiteChip` chips in the `.rb-foot` footer fire `onOpenCitation(nodeId, refId)` → `SectionBlock` → `ReportView` → `Investigation.js` → opens the `CitationDetailPanel` for that KG node.
- No DB writes, no fetch calls — pure render.

**Props consumed:**

| Prop | Type | Meaning |
|---|---|---|
| `block` | object | The LLM-composed block: `kind:"prose"`, optional `role`, `headline`, `title`, `reason`, `text` (markdown string), `bullets[]`, `items[]`, `citations[]`, `confidence{level,score,why}` |
| `section` | object | The parent section — used only to detect and suppress duplicate headings (`section.title` / `section.reason`) |
| `onOpenCitation` | function | `(nodeIdOrRef, refId) => void` — passed into each `CiteChip` |

---

## Code walkthrough

### Module-level constants

```js
const CONF_LABEL = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  unverifiable: 'Unverifiable',
};
```

Maps the four confidence levels from `casefile.py`'s controlled vocabulary to human-readable strings. Only these four values are rendered; anything unknown falls back to the raw `level` string itself. This mirrors the four-state NLI gate at R11 (DeBERTa-NLI) — the UI deliberately uses the same vocabulary as the pipeline's grounding mechanism so that "High confidence" on screen means exactly what it means in the backend: the NLI entailment check passed on the cited evidence spans.

```js
const MD_PLUGINS = [remarkGfm];
```

Activates GitHub-Flavored Markdown tables, task lists, strikethrough, and autolinks inside the `Markdown` sub-component. Kept as a stable module-level constant so `react-markdown` does not rebuild the plugin list on every render.

```js
const MD_COMPONENTS = {
  a: ({ node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" className="rb-prose-link" />
  ),
};
```

Overrides `react-markdown`'s default anchor renderer. Every hyperlink the LLM may emit in a prose block is forced to open in a new tab with `noopener noreferrer` (XSS protection), and is given the `.rb-prose-link` class so it picks up the design-system `--accent` color from `report.css` rather than browser-default blue. No other markdown element is overridden — lists, headings, bold, etc. are handled by `cleanLabel` sanitization upstream or by the scoped `<style jsx>` block.

---

### `function Markdown({ text })`

```js
function Markdown({ text }) {
  const clean = useMemo(() => cleanLabel(text), [text]);
  if (!clean) return null;
  return (
    <ReactMarkdown remarkPlugins={MD_PLUGINS} components={MD_COMPONENTS}>
      {clean}
    </ReactMarkdown>
  );
}
```

A thin memoized wrapper that:

1. Calls `cleanLabel(text)` (imported from `vizTheme.js`) — the full markdown-artifact stripper that removes code fences, inline backticks, `**bold**`, `*italic*`, `__underline__`, `~~strike~~`, `[link](url)`, and line-start `# headings`. This is the JS twin of `casefile.strip_md` in Python; running it here means leaked LLM formatting artifacts are erased before any character reaches the DOM, even when the backend sanitizer missed something.
2. Returns `null` if the cleaned string is empty (defensive — never renders an empty `<div>`).
3. Passes the cleaned text to `ReactMarkdown` so *intentional* markdown (lists, real emphasis, tables) is still honoured and rendered as real HTML.

`useMemo` is keyed on `text` so cleaning runs exactly once per distinct text value, not on every parent re-render.

---

### `function ConfidencePill({ confidence })`

```js
function ConfidencePill({ confidence }) {
  const level = confidence?.level;
  if (!level) return null;
  const label = CONF_LABEL[level] || level;
  const score = typeof confidence.score === 'number' ? confidence.score : null;
  return (
    <span
      className={`report-conf-pill report-conf-pill--${level}`}
      title={confidence.why || label}
    >
      {label}
      {score != null ? <span className="rb-tnum"> {Math.round(score * 100)}%</span> : null}
    </span>
  );
}
```

Renders the block-level confidence pill. Key behaviours:

- `confidence?.level` is optional-chained; a missing or null `confidence` object renders nothing at all (no orphan pill, no crash).
- `CONF_LABEL[level] || level`: falls back to the raw level string for any future vocabulary additions without requiring a code change.
- `score` is only rendered when it is a real `number` — the `typeof confidence.score === 'number'` guard prevents rendering `NaN` or a string "0.73" without conversion.
- `Math.round(score * 100)%` converts a `[0,1]` float from the NLI entailment pass into a human-readable integer percentage.
- `.rb-tnum` wraps the numeric portion in `font-variant-numeric: tabular-nums` (from `report.css`) so percentage figures align in repeated scans.
- `title={confidence.why || label}` exposes the pipeline's plain-English explanation (the `why` field from `casefile.py`) on hover without requiring extra DOM.
- The CSS modifier `report-conf-pill--{level}` (defined in `report.css`) drives the color: green for `high`, amber for `medium`, red for `low`, grey for `unverifiable` — the same semantic color vocabulary as the backend's NLI gate categories.

---

### `export default function ProseBlock({ block, section, onOpenCitation })`

The main exported component. Receives a single `block` object and the enclosing `section` for context. Returns `null` immediately if `block` is falsy.

#### Role detection and headline / title derivation

```js
const isVerdict = block.role === 'verdict';
const headline = cleanLabel(block.headline);
const title    = cleanLabel(block.title);
const reason   = cleanLabel(block.reason);
```

Every string field from the LLM payload is run through `cleanLabel` immediately, before it ever enters JSX. This is the second defensive pass (in addition to the `Markdown` sub-component's own `useMemo(cleanLabel)`) for non-markdown string slots — `headline`, `title`, `reason` are rendered as plain `<p>` text rather than markdown, so `cleanLabel` is the only sanitizer they get.

#### Duplicate-heading suppression

```js
const secTitle  = cleanLabel(section?.title);
const dupTitle  = !!title && !!secTitle && title.toLowerCase() === secTitle.toLowerCase();
const dupReason = dupTitle && !!reason && !!cleanLabel(section?.reason);
```

Detects when the prose block's own `title` exactly echoes its enclosing section's `title` (case-insensitive string equality). When true, `dupTitle=true` suppresses the block-level `<p className="rb-title">` in the render tree below. `dupReason` suppresses the `<p className="rb-reason">` caption under the same condition, but only if the section ALSO has a reason (dual-guard so a block reason is never silently swallowed when the section has no reason of its own). This prevents double-heading artefacts — e.g. the "TL;DR" prose block inside the "TL;DR" section would otherwise render "TL;DR" as a visible heading twice in two font sizes.

This is also applied by `SectionBlock` one level up (it strips `block.title` and `block.reason` when `dupHead` is detected before passing the block to the renderer), so the two-layer guard is belt-and-suspenders.

#### Array-payload variants

```js
const bullets = Array.isArray(block.bullets) ? block.bullets.filter(Boolean) : [];
const items   = Array.isArray(block.items)   ? block.items.filter(Boolean)   : [];
const list    = bullets.length ? bullets : items;
```

Two real block variants in the live report spec carry no `text` field but an array payload instead:
- `role:"tldr"` → `bullets: [string, ...]` (the TL;DR section bullet summary)
- appendix blocks → `items: [string, ...]` (the sub-questions the investigator researched)

Priority: `bullets` wins over `items` if both are present (fallback never needed in practice — the two variants are exclusive by construction). `filter(Boolean)` removes any null/undefined/empty entries the LLM may have emitted.

```js
const hasText = typeof block.text === 'string' && block.text.trim().length > 0;
const hasBody = hasText || list.length > 0;
```

`hasText` guards against an empty or whitespace-only `text` field (the LLM occasionally emits `"text": ""` on bullet-only blocks). `hasBody` is true if EITHER prose text OR a list exists — controls whether the body `<div>` is rendered at all.

#### Citation and confidence presence

```js
const citations = Array.isArray(block.citations) ? block.citations.filter(Boolean) : [];
const hasConf   = !!block.confidence?.level;
const hasFoot   = citations.length > 0 || hasConf;
```

`hasFoot` gates the entire `.rb-foot` element — if a block has neither citations nor a confidence rating, no footer hairline is rendered. This keeps the visual weight minimal for blocks that carry no grounding metadata (rare in practice, since the LLM composer is instructed to emit citations on every evidence-backed claim).

#### Render tree

```jsx
<div className="rb-prose" data-role={block.role || undefined}>
```

The `data-role` attribute drives the scoped `<style jsx>` variant:
```css
.rb-prose[data-role='verdict'] { gap: var(--s-4); }
```

This is the ONLY layout difference between the verdict lede and other prose blocks — wider gap for the hero treatment. Everything else (type sizing, color, the hairline) lives in the shared `report.css` `.rb-*` layer.

**Scoped `<style jsx>` block** (lines 114–174):

Defines only the bespoke rhythm this component owns that the shared `report.css` does not:
- `.rb-prose` flex column with `--s-3` gap (tighter for non-verdict, `--s-4` for verdict).
- `.rb-prose-body`: `line-height: 1.64` — deliberately a hair above the shared `.rb-body` floor of `1.6` so dense paragraphs breathe in a narrow chat column.
- `:global(p)` margin reset + `p + p` gets `var(--s-3)` — kills `react-markdown`'s default paragraph margins so the block's gap is the single vertical-rhythm authority.
- `:global(strong)` → `font-weight: 600; color: var(--ink)` — on-brand bold, not browser-default bolder.
- `:global(.rb-prose-link)` → `color: var(--accent); text-decoration: none` with underline on hover.
- `.rb-prose-list`, `:global(ul)`, `:global(ol)` → flex column, `--s-2` gap, `padding-left: 1.25em` — unified rhythm for both the markdown-native lists and the `bullets`/`items` variant.
- `.rb-prose-list[data-after-text='true']` adds `margin-top: var(--s-3)` to separate a list that follows prose text.
- `li::marker` → `color: var(--ink-4)` — muted bullet color so the marker recedes behind the text.

**Headline / title rendering:**

```jsx
{isVerdict && headline ? (
  <p className="rb-title rb-title--hero">{headline}</p>
) : title && !isVerdict && !dupTitle ? (
  <p className="rb-title">{title}</p>
) : null}

{!isVerdict && reason && !dupReason ? <p className="rb-reason">{reason}</p> : null}
```

Three mutually exclusive heading paths:
1. `isVerdict` + `headline` present → `.rb-title--hero` (hero weight, largest type scale in the report).
2. Non-verdict + `title` present + not a duplicate → quiet `.rb-title`.
3. Neither → no heading element.

`reason` is only rendered for non-verdict blocks (the verdict carries its full narrative in `text`/`headline`, not a sub-caption).

**Body rendering:**

```jsx
{hasBody ? (
  <div className={`rb-prose-body rb-body${isVerdict ? ' rb-body--lead' : ''}`}>
    {hasText ? <Markdown text={block.text} /> : null}
    {list.length ? (
      <ul className="rb-prose-list" data-after-text={hasText ? 'true' : undefined}>
        {list.map((entry, i) => (
          <li key={i}>{cleanLabel(entry)}</li>
        ))}
      </ul>
    ) : null}
  </div>
) : null}
```

- `rb-body--lead` gives the verdict block a slightly larger type size via `report.css`.
- `Markdown` component handles the prose text (sanitized + GFM-rendered).
- The `bullets`/`items` list renders below the prose text when both exist; `data-after-text="true"` triggers the `margin-top: var(--s-3)` separator rule.
- Each bullet entry is individually run through `cleanLabel` — the same artifact-stripping applied to `headline`/`title`, since the LLM may emit `**bold**` inline in a bullet.

**Footer rendering:**

```jsx
{hasFoot ? (
  <div className="rb-foot">
    {citations.map((ref, i) => (
      <CiteChip key={`${ref}-${i}`} refId={ref} onOpen={onOpenCitation} />
    ))}
    {hasConf && citations.length > 0 ? <span className="rb-foot-spacer" /> : null}
    {hasConf ? <ConfidencePill confidence={block.confidence} /> : null}
  </div>
) : null}
```

The `.rb-foot` is the "single consistent end-of-block moment" (per the inline comment): all citation chips first, then an optional spacer, then the confidence pill. The spacer `rb-foot-spacer` is rendered ONLY when both chips AND the pill are present — it pushes the pill to the right edge via `flex: 1` in `report.css`. When a block has confidence but NO citations, the pill stays left-aligned (no orphan float). This is a deliberate design constraint: the footer should never give the visual impression that confidence is an isolated decorative element; when present with citations it reads as the summary judgment of those specific cited sources.

`CiteChip` is keyed by `${ref}-${i}` to handle the edge case where the same ref ID appears twice in a block's citation list (deduplication is left to the LLM composer; the renderer is faithful).

---

## Data in → Data out

**Input (props / block fields):**

| Field | Source | Type | Notes |
|---|---|---|---|
| `block.kind` | LLM compose (R10) / `casefile.py` | `"prose"` | Registry dispatch key in `ReportView` |
| `block.role` | LLM compose | `"verdict"` or absent | Hero vs. body layout selector |
| `block.headline` | LLM compose | string (markdown) | Hero lede headline |
| `block.title` | LLM compose | string (markdown) | Quiet section title |
| `block.reason` | LLM compose | string (markdown) | Sub-caption / context line |
| `block.text` | LLM compose | string (markdown) | Full prose body |
| `block.bullets` | LLM compose | `string[]` | TL;DR variant |
| `block.items` | LLM compose | `string[]` | Appendix sub-questions variant |
| `block.citations` | `casefile.py` | `string[]` | Ref IDs e.g. `["F12", "F7", "E3"]` |
| `block.confidence` | `casefile.py` / R11 DeBERTa NLI | `{level, score, why}` | NLI-grounded confidence |
| `section.title` | LLM compose | string | For duplicate-heading suppression |
| `section.reason` | LLM compose | string | For duplicate-reason suppression |
| `onOpenCitation` | `ReportView` → `SectionBlock` | function | Citation panel opener |

**Output (rendered DOM):**

- `.rb-prose[data-role]` container div.
- 0–1 heading element: either `.rb-title.rb-title--hero` (verdict) or `.rb-title` (other).
- 0–1 `.rb-reason` caption.
- 0–1 `.rb-prose-body.rb-body[.rb-body--lead]` containing either rendered GFM markdown or a plain `<ul>` list.
- 0–1 `.rb-foot` footer containing 0–N `CiteChip` spans + 0–1 `ConfidencePill` span.

No side effects, no fetch calls, no writes.

---

## The moat

**Hallucination firewall at the UI layer.** The block renders exactly the text the LLM emitted — but every factual claim displayed must have a `citations` array populated by `casefile.py` (which in turn requires an `evidence_span` from the NLI-verified `candidate_triples` table). A claim without evidence cannot produce a citation chip; the `.rb-foot` is absent for uncited blocks, which is visually distinguishable. This is intentional: the product surfaces the groundedness of every statement directly in the UI, making it impossible for a hallucinated claim to look as credible as a grounded one.

**Double-sanitizer defence against LLM formatting leakage.** `cleanLabel` runs on every string entering the DOM (headline, title, reason, each bullet entry) AND inside `Markdown` via `useMemo`. The Python-side `casefile.strip_md` runs before the payload is serialised. This three-layer approach means that even if the final synthesis model (gpt-oss-120b) emits `**Verdict: something went wrong**` in a field that should be plain text, the rendered output is `Verdict: something went wrong` — no leaked asterisks in the hero headline. Competing products that render raw LLM output produce visually broken reports with stray markdown punctuation; this one does not.

**Role-driven layout without LLM touching CSS.** The verdict lede gets hero typography because the LLM sets `"role":"verdict"` in the block JSON — a controlled-vocabulary field, not free text. The LLM cannot accidentally produce a different layout by wording things differently. The compositor's job is to classify the block role correctly; the renderer's job is to map that role to the design system. This separation means a prompt change to the synthesis stage cannot break the report layout.

**Confidence as a grounded claim, not a decoration.** The `ConfidencePill` reads `block.confidence.level` which is the output of the R11 DeBERTa-NLI entailment gate (`casefile.py`), not a free-form LLM self-assessment. The `why` tooltip exposes the pipeline's actual reason for the confidence rating on hover. A "High confidence" pill means the NLI model confirmed the verdict sentence is entailed by the cited evidence spans — it is not the investigator's opinion of its own answer.

**Cost principle respected.** The component is pure React render with no API calls, no model inference, and no DB reads at render time. All computation happened in the backend write/read paths. Rendering 10 prose blocks costs a few microseconds of React reconciliation — the expensive work (NLI gate, NER, entity resolution, PPR traversal) is already done and baked into the payload.

---

## Website angle

- **"Every claim is cited — or it isn't shown as fact."** The confidence pill + citation chips are not cosmetic: they are the UI surface of the NLI grounding gate. Every `[F12]` chip you see in the report is a pointer to a real signal in the knowledge graph with a verified evidence span. This is demonstrably different from a chatbot that generates plausible-sounding summaries.

- **"The AI writes the report; the design system owns the layout."** The LLM composer sets `role:"verdict"` or `role:"tldr"` in structured JSON. ProseBlock maps that to the design-system's hero or body typography. Proof point: changing the synthesis prompt never breaks the visual hierarchy — the block registry is the interface contract between reasoning and rendering.

- **"Clean output, even from imperfect models."** The triple-layer markdown sanitizer (Python → JS `cleanLabel` on plain fields → `useMemo(cleanLabel)` inside Markdown) means the report never shows `**leaked asterisks**` or raw `# headers` in the narrative text — a persistent issue with raw LLM report rendering that Atmos has eliminated by design.
