# parseCaseFile.js — Investigation narrative parser and prose tokenizer

**Location:** `frontend/lib/parseCaseFile.js` · **Subsystem:** Frontend · API Clients & Streaming · **~121 lines** · Runs in the **Next.js frontend** (browser-side, no server involvement).

---

## What it is

`parseCaseFile.js` is the client-side parser that turns the raw LLM-authored investigation narrative — a single Markdown string streamed back from `/api/investigate` — into structured UI-ready data. It splits the report into named sections (`lead`, `happened`, `impact`, `verdict`), builds a citation index from the `evidence_chain` and `timeline` arrays, and tokenizes individual prose paragraphs into a flat token stream that the React renderer can render inline — turning cite references like `(F1)` or `E3` into interactive footnote badges, bold runs into `<strong>`, and date strings into styled `<time>` elements. The whole module is pure functional, zero dependencies, and runs entirely in the browser.

---

## Where it sits

**Called by:**
- `components/CaseReport.js` (the primary live renderer for investigation results) — calls `parseCaseFile`, `tokenizeProse`, `splitParagraphs`, and `buildEvidenceCitations` to transform the raw `result` object returned by `lib/investigateStream.js` into its display tree.
- Any component that renders an investigation narrative section needs these utilities.

**Receives data from:**
- `lib/investigateStream.js` — which assembles the SSE event stream from `POST /api/investigate` into a `result` object with fields: `answer` (the full Markdown string), `timeline` (array of `{ref, time, …}` rows), `evidence_chain` (array of `{cite, claim, node_id, timestamp, …}` objects).

**Produces data consumed by:**
- `components/CaseReport.js` — uses the parsed sections to render the "What happened", "Measured impact", and "Verdict" panels, uses the citation map to render footnote tooltips, and uses the token stream to render inline citation badges, bold, and date highlights.

**No DB tables, no network calls, no SSE events.** This file is entirely a transformation layer between the wire format and the React render tree.

---

## Code walkthrough

### `parseCaseFile(text)` — section splitter

```js
export function parseCaseFile(text) {
  const t = (text || '').trim();
  const out = { lead: '', happened: '', impact: '', verdict: '', hasSections: false };
```

Initializes a result shape with five keys. `hasSections` is a boolean flag the renderer uses to decide whether to show the structured multi-panel layout or fall back to a single prose block.

**Marker table:**
```js
const markers = [
  { key: 'happened', title: 'What happened' },
  { key: 'impact',   title: 'Measured impact' },
  { key: 'verdict',  title: 'Verdict' },
];
```

Three named headings the synthesis LLM is instructed to emit. The function does NOT assume any particular order in the text — it discovers positions independently.

**Position discovery loop:**
```js
const re = new RegExp(`^##\\s*${m.title.replace(/\s+/g, '\\s+')}\\s*$`, 'im');
const match = re.exec(t);
if (match) positions.push({ ...m, index: match.index, end: match.index + match[0].length });
```

For each marker, a regex is compiled with `^` anchored to the start of a line (`m` multiline flag) and `i` case-insensitive. Whitespace in the title is replaced by `\s+` to absorb any minor spacing variation the LLM might emit. The `index` (start of the `##` heading line) and `end` (character after the heading line) are recorded — `end` becomes the start of that section's body.

**Fallback for headerless text:**
```js
if (!positions.length) {
  out.lead = t;
  return out;
}
```

If none of the three headings are found (e.g., the LLM returned a brief chat-style reply without section headers), the entire text is returned as `lead` and `hasSections` stays `false`. The renderer can then display it as a single prose block without section panels.

**Section slicing:**
```js
positions.sort((a, b) => a.index - b.index);
out.lead = t.slice(0, positions[0].index).trim();
for (let i = 0; i < positions.length; i += 1) {
  const start = positions[i].end;
  const end = i + 1 < positions.length ? positions[i + 1].index : t.length;
  out[positions[i].key] = t.slice(start, end).trim();
}
```

After sorting by character offset, the text before the first heading is extracted as `lead` (the executive summary paragraph the LLM writes before the structured sections). Each section body runs from `end` of its own heading line to `index` of the next heading (or end-of-string for the last section). All bodies are trimmed. This is a linear O(n) single-pass slice — no recursive parsing.

---

### `buildEvidenceCitations(result)` — citation index builder

```js
export function buildEvidenceCitations(result) {
  const timeByRef = {};
  for (const row of result?.timeline || []) {
    if (row?.ref && row?.time) timeByRef[row.ref] = row.time;
  }
```

First pass: builds a `ref → timestamp` lookup from the `timeline` array. The timeline rows carry `ref` identifiers like `F1`, `E3`, `F12` alongside human-readable `time` strings. This lookup is used to back-fill timestamps onto evidence rows that lack their own `timestamp` field.

```js
  const map = {};
  for (const row of result?.evidence_chain || []) {
    const id = row?.cite;
    if (!id || map[id]) continue;
    map[id] = {
      id,
      claim: row.claim,
      node_id: row.node_id,
      timestamp: row.timestamp || timeByRef[id] || null,
    };
  }
  return map;
```

Second pass: iterates `evidence_chain` — the ordered array of grounded facts the Investigator's jury and synthesis stages emit — and builds a keyed map `{ F1: { id, claim, node_id, timestamp }, E3: { … }, … }`. Deduplication is handled by the `if (!id || map[id]) continue` guard (first occurrence of each cite wins). Timestamp resolution priority: `row.timestamp` (direct) → `timeByRef[id]` (back-filled from timeline) → `null`. The resulting map is passed to `CaseReport.js` which renders it as an expandable footnote tooltip when the user hovers a citation badge.

---

### Regex constants — cite and formatting pattern definitions

```js
const MONTH = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|'
  + 'Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const DATE_RE = new RegExp(
  `(?:${MONTH})\\s+\\d{1,2},?\\s+\\d{4}(?:\\s+at\\s+\\d{1,2}:\\d{2}\\s*(?:AM|PM)(?:\\s+UTC)?)?`,
  'gi',
);
```

Matches human-readable dates in the form `March 15, 2025` or `March 15 2025 at 2:30 PM UTC` — the style the synthesis LLM is known to produce. Both abbreviated (`Mar`) and full (`March`) month names are accepted via optional-group alternation. The optional time suffix (`at H:MM AM/PM UTC`) covers timestamped event references.

```js
const PAREN_CITE_RE = /\(([FE]\d+)\)/g;
const BARE_CITE_RE  = /(?<!\()(?<![@.\d])([FE]\d+)\b(?!\))/g;
const BOLD_RE       = /(\*\*[^*]+\*\*)/g;
```

- `PAREN_CITE_RE`: captures `F`/`E` references wrapped in parentheses — the primary citation form `(F1)`, `(E12)`. Capture group isolates the `F1`/`E12` id.
- `BARE_CITE_RE`: captures bare references like `F3` or `E7` that appear without surrounding parentheses. Negative lookbehinds prevent false matches on email addresses (`@` or `.` immediately before), bare digits (`\d` immediately before — avoids matching the `3` in a version string `v2.3`), and references that are already inside parentheses (the opening paren lookbehind). Word boundary `\b` ensures `F3abc` does not match.
- `BOLD_RE`: matches `**....**` Markdown bold spans to emit `bold` tokens for inline `<strong>` rendering.

---

### `overlaps(spans, start, end)` — collision guard

```js
function overlaps(spans, start, end) {
  return spans.some((s) => start < s.end && end > s.start);
}
```

A standard interval-overlap check. Used by `tokenizeProse` to ensure that a match from a later regex does not claim characters already claimed by an earlier one (e.g., a date string that happens to contain a bold span, or a cite that happens to sit at the boundary of another match). Priority order: citations first, then dates, then bold — first scanner wins.

---

### `tokenizeProse(text)` — prose tokenizer

This is the most complex function. It turns a single prose string into a flat array of typed tokens that the React renderer can map directly to JSX without needing a Markdown library.

```js
export function tokenizeProse(text) {
  const src = String(text || '');
  if (!src) return [];
  const spans = [];
  let m;
```

**Four scanning passes in priority order:**

1. **Parenthesized cites** (`PAREN_CITE_RE`) — highest priority. Every `(F1)`-style match is pushed to `spans` with `kind: 'cite'` and the extracted id.
2. **Bare cites** (`BARE_CITE_RE`) — second priority. Each match is checked against `overlaps()` before being pushed; already-claimed characters are skipped.
3. **Dates** (`DATE_RE`) — third priority. Overlap-checked before push; emits `kind: 'when'` tokens.
4. **Bold runs** (`BOLD_RE`) — lowest priority. Overlap-checked; emits `kind: 'bold'` tokens with the inner text (the `**` markers are stripped via `.slice(2, -2)`).

After all four passes, `spans` is sorted by `start` position:
```js
spans.sort((a, b) => a.start - b.start);
```

**Linear assembly loop:**
```js
let last = 0;
for (const span of spans) {
  if (span.start > last) tokens.push({ kind: 'text', value: src.slice(last, span.start) });
  if (span.kind === 'cite') tokens.push({ kind: 'cite', id: span.id });
  else if (span.kind === 'when') tokens.push({ kind: 'when', value: span.value });
  else if (span.kind === 'bold') tokens.push({ kind: 'bold', value: span.value });
  last = span.end;
}
if (last < src.length) tokens.push({ kind: 'text', value: src.slice(last) });
return tokens;
```

Walks left to right through the sorted spans. Any gap between `last` and the next span becomes a plain `{ kind: 'text' }` token. Each span emits its typed token. The tail after the last span (if any) becomes a final `text` token. The result is a flat, exhaustive, non-overlapping coverage of the entire source string.

**Token shapes produced:**
| `kind` | fields | rendered as |
|--------|--------|-------------|
| `text` | `value: string` | plain inline text |
| `cite` | `id: string` (e.g. `"F1"`) | interactive citation badge with tooltip |
| `when` | `value: string` (human date) | styled `<time>` element |
| `bold` | `value: string` (inner text) | `<strong>` element |

---

### `splitParagraphs(text)` — paragraph splitter

```js
export function splitParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, ' ').trim())
    .filter(Boolean);
}
```

Splits on two or more consecutive newlines (the standard Markdown paragraph separator). Single newlines within a paragraph are collapsed to a space (handles LLM output that soft-wraps long lines). Empty strings are filtered out. Returns an array of paragraph strings; each paragraph is then passed individually to `tokenizeProse` for inline rendering.

---

## Data in → Data out

**Inputs:**

| Function | Input | Shape |
|----------|-------|-------|
| `parseCaseFile` | `text` | Raw Markdown string — the full `result.answer` from the investigation SSE stream |
| `buildEvidenceCitations` | `result` | The assembled investigation result object with `result.timeline[]` (rows: `{ref, time, …}`) and `result.evidence_chain[]` (rows: `{cite, claim, node_id, timestamp, …}`) |
| `tokenizeProse` | `text` | A single prose paragraph string (typically one entry from `splitParagraphs`) |
| `splitParagraphs` | `text` | A multi-paragraph Markdown section string (one of the parsed section values) |

**Outputs:**

| Function | Output | Shape |
|----------|--------|-------|
| `parseCaseFile` | Parsed report object | `{ lead: string, happened: string, impact: string, verdict: string, hasSections: boolean }` |
| `buildEvidenceCitations` | Citation map | `{ [id: string]: { id, claim, node_id, timestamp } }` — keyed by `F1`/`E3`-style ref |
| `tokenizeProse` | Token array | `Array<{ kind: 'text'\|'cite'\|'when'\|'bold', value?: string, id?: string }>` |
| `splitParagraphs` | Paragraph array | `string[]` — one clean paragraph per entry |

---

## The moat

**Grounding made visible.** The Investigator's core anti-hallucination guarantee — every claim carries a provenance chain back to a real KG node and a verbatim evidence span — is only useful if users can actually inspect it. `buildEvidenceCitations` is the bridge: it assembles the citation map so every `(F1)` reference in the prose becomes a hover-to-inspect footnote pointing at the exact source signal. Without this layer, the provenance system exists in the backend but is invisible to the user.

**Precision over a generic Markdown renderer.** The report is not a general-purpose document — it is a structured reasoning artifact with a fixed schema (lead + What happened + Measured impact + Verdict) and a specific inline syntax (F/E citation codes). `parseCaseFile` and `tokenizeProse` are purpose-built for that schema. A generic Markdown library (remark, react-markdown) would render the text correctly but would be blind to `F1`/`E3` semantics and could not produce interactive citation badges or date highlights. The custom tokenizer keeps the cite/date/bold passes orthogonal and collision-free via the `overlaps` guard — a detail that would be subtle to get right in a generic renderer.

**Timestamp back-fill across two arrays.** The investigation result carries timestamps in two separate arrays (`timeline` and `evidence_chain`), and they are not always redundant. `buildEvidenceCitations` reconciles them — a citation whose `evidence_chain` row lacks a timestamp can still receive one from the `timeline` row with the same `ref`. This means the UI always shows the best available temporal context for each piece of evidence without requiring the backend to guarantee that both arrays are perfectly synchronized.

**Bare-cite false-positive defense.** `BARE_CITE_RE` uses three negative lookbehinds to suppress false matches: `(?<!\()` (already-parenthesized), `(?<!@)` (email addresses), `(?<!\.)` and `(?<!\d)` (version strings, dot-separated IDs). Without these guards, a version string like `v2.3.F1-rc` or an email `support@F14.com` would be misidentified as a citation badge — a subtle but product-visible rendering bug that would erode trust in the provenance display.

**Zero re-computation, zero network.** All four exported functions are pure transformations — no state, no closures over external data, no async, no fetch. They are called once per investigation result in `CaseReport.js` and their outputs memoized by React. The entire parsing + tokenization cost for a 5,000-word investigation narrative is microseconds.

---

## Website angle

- **"Every claim is one click from its source."** The investigation report isn't just text — every finding is tagged with a citation badge (`F1`, `E3`) that expands to show the exact signal, KG node, and timestamp the AI used to reach that conclusion. `parseCaseFile.js` is the layer that makes the backend's provenance chain interactive in the UI.

- **"Structured reasoning, not a wall of text."** Atmos organizes its investigation into a fixed schema — Lead → What happened → Measured impact → Verdict. The section parser (`parseCaseFile`) enforces that structure at render time, so the user always sees a scannable, navigable report regardless of how the LLM ordered its output.

- **"Built-in citation hygiene."** The inline tokenizer distinguishes parenthesized cites `(F1)` from bare cites `F3`, suppresses false matches on emails and version strings, and prevents formatting regions from overlapping — so the rendered evidence trail is precise and credible, not a source of confusion.
