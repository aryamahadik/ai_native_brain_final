# Caveats.js — The honesty block: renders the investigation's limits, grounding stats, and counter-evidence as amber accent cards

**Location:** `frontend/components/report/blocks/Caveats.js` · **Subsystem:** Frontend · Report Renderer B (timeline, actions, ruled-out, caveats, coverage, prose) · **~302 lines** · **Process:** Next.js frontend (React 19, client component, `'use client'`)

---

## What it is

`Caveats.js` renders the mandatory "limits and honesty" block in the AI investigation report. Every investigation Atmos runs must disclose what it could not prove, what data it could not see, and where it found facts that cut against its conclusion — this component gives that disclosure a visual form. It translates a structured `block.cards[]` array (emitted by the backend `brain/read/report/blocks/ruled_out.py` builder) into a stacked column of left-accent note cards styled in amber ("warn") or neutral ("info"), with a privileged causal-ceiling card (3px amber rail + eyebrow label "Causality note") placed first. Each card can carry a detail strip of numeric stats (NLI pass rates, root-cause scores) and inline citation chips that link back to the evidence registry. The block is intentionally not a bordered box: it uses a single left accent and a faint tint so that it reads as an honest note rather than an alarm.

---

## Where it sits

**Called by:** `ReportView.js` via the block-kind registry (`REGISTRY = { ..., caveats: Caveats, ... }`). `ReportView` maps `block.kind === 'caveats'` to this renderer and passes `{ block, onOpenCitation }`. The section falls in the report's "breakdown" group (behind the "Show the full breakdown" toggle, never in the always-open lead).

**Block data origin (backend):** `brain/read/report/blocks/ruled_out.py :: _caveats_block(result)` → `brain/read/report/blocks/ruled_out.py :: build(result, ctx)` → the report assembly pipeline in `brain/read/report/`. The builder is deterministic pure Python (no LLM, no network); it reads four fields of the `result` dict produced by `brain/read/synthesize.py` and `brain/read/investigate_all.py`:
- `result.grounding` — `{ checked, entailed, pass_rate, root_cause_entailed, root_cause_score }` (from R11 DeBERTa-NLI gate)
- `result.caveat` — the explicit caveat string (assembled in `synthesize.py` from arithmetic checks + weak-chain grounding + extra_caveat injected in `investigate_all.py`)
- `result.missing_data` — what the investigation could not access
- `result.counter_evidence[]` — facts that cut against the conclusion

**Calls:**
- `CiteChip` (`report/CiteChip.js`) — inline citation handles (`[F12]`, `[E4]`) that fire `onOpenCitation` to open the CitationDetailPanel.
- `cleanLabel` from `components/viz/vizTheme.js` — strips leaked markdown (`**bold**`, backtick spans, headers, links) from any LLM-generated text before rendering, preventing raw markup from leaking into the UI.

**No DB reads; no API calls; no side effects.** Pure render from props.

---

## Code walkthrough

### Module-level comment (lines 6–25)

The file-top block comment is the design contract. It declares:
- The visual language: "left accent + faint tint only (no full box)" — not a bordered card, not an alert box.
- The severity encoding: `warn` → 2px amber (`--warning`) rail + `--warning-weak` tint; `info` → neutral hairline + plain pearl.
- The causal card's special treatment: heavier 3px amber rail + the "Causality note" micro-eyebrow, because it is the non-negotiable honesty disclosure.
- The style discipline: ALL styling lives in the co-located `<style jsx>` block under `.rb-caveat-*` namespace; zero inline style objects except the one data-driven stagger delay.
- Apple design tokens only (`--warning`, `--pearl`, `--hairline-strong`, `--ink-*`, `--s-*`, `--r-sm`).

### `Icon({ name })` — lines 30–37

```js
function Icon({ name }) {
  if (!name) return null;
  return (
    <svg className="rb-caveat-ic" aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}
```

Renders a shared SVG sprite icon by name (`warn` → `#i-warn`, `info` → `#i-info`). Uses `aria-hidden="true"` — the icon is decorative, the text carries the meaning. Graceful no-op fallback: if the sprite is missing, the `<use>` silently renders nothing. Color and size are owned entirely by the `.rb-caveat-ic` CSS rule, which inherits `currentColor` from the parent card — so severity-tinting of the icon requires zero JS.

### `DETAIL_LABEL` map + `detailLabel(key)` — lines 41–51

A lookup table that maps known detail keys to human-readable labels:
- `pass_rate` → `'pass rate'`
- `root_cause_score` → `'root-cause score'`
- `root_cause_entailed` → `'root cause entailed'`
- `checked` → `'claims checked'`
- `entailed` → `'entailed'`

The fallback `String(key || '').replace(/_/g, ' ')` ensures no key ever renders as raw snake_case — even unknown future keys get a readable label. Nothing is invented.

### `detailValue(key, value)` — lines 55–69

Formats a raw numeric or boolean detail value for display:
- `null`/`undefined` → `null` (card skips the entry).
- `boolean` → `'yes'` / `'no'`.
- Rate keys (`pass_rate`, or any key ending in `_rate`) → `Math.round(value * 100) + '%'` (0–1 floats become 0–100%).
- `root_cause_score` → `value.toExponential(1)` for very small values (< 0.01), otherwise `value.toFixed(3)` — displaying NLI cosine scores at useful precision.
- Integers → plain `String(value)`.
- Other floats → `value.toFixed(2)`.
- Strings → passed through `cleanLabel()` to strip any residual markdown.

This formatter is the boundary between the backend's raw floats and the UI's readable annotations. It handles the DeBERTa-NLI scores that flow directly from `result.grounding`.

### `CardDetail({ detail })` — lines 76–96

Renders the subtle detail strip under a card's body text. Takes the `card.detail` object, filters out null/undefined/empty-string values, and maps remaining entries to neutral pill chips using the shared `.rb-pill rb-pill--neutral rb-caveat-chip` classes. Each chip shows `<label>: <value>` with the key text-capitalized and the value in a slightly darker monospace weight. Returns `null` if the detail object is empty or absent — the strip is fully optional.

### `CaveatCard({ card, index, onOpenCitation })` — lines 102–143

The core per-card renderer. Key logic:

**Severity gate (line 103):**
```js
const severity = card?.severity === 'info' ? 'info' : 'warn';
```
Defaults to `'warn'` for any unrecognized severity. The frontend accepts only `'info'` or `'warn'` — the amber accent is the default, the neutral hairline is opt-in.

**Causal flag (line 104):**
```js
const isCausal = card?.kind === 'causal';
```
The `kind === 'causal'` card is the mandatory NLI-ceiling card emitted when `grounding.root_cause_entailed === false`. This flag drives two distinct visual upgrades: the 3px rail (via `data-causal='true'` CSS selector) and the "Causality note" micro-eyebrow.

**Icon selection (line 105):**
```js
const iconName = severity === 'warn' ? 'warn' : 'info';
```

**Text sanitization (lines 107–108):**
```js
const title = cleanLabel(card?.title);
const body  = cleanLabel(card?.body);
```
Both fields are passed through `cleanLabel()` — the markdown-strip utility — because they originate in LLM-generated text (`result.caveat` and `result.missing_data` can carry raw markdown from the synthesizer).

**Citation list (line 109):**
```js
const citations = Array.isArray(card?.citations) ? card.citations.filter(Boolean) : [];
```

**Render structure:**
The card uses `data-severity` and `data-causal` data attributes rather than computed class names. All visual differentiation lives in the CSS selectors (`.rb-caveat-card[data-severity='info']`, `.rb-caveat-card[data-causal='true']`). The single inline `style` is only the per-card stagger delay:
```js
style={{ animationDelay: `${Math.min(index * 70, 420)}ms` }}
```
70ms per card, capped at 420ms so a report with many caveats still finishes its entrance within half a second.

The causal card injects the eyebrow before the title:
```js
{isCausal ? (
  <span className="eyebrow rb-caveat-eyebrow">Causality note</span>
) : null}
```
This is uppercase `--t-2xs/600` text tinted amber, sitting above the title as a semantic label — not a decoration but a deliberate reader alert that this card carries the epistemic ceiling.

### `Caveats({ block, onOpenCitation })` — lines 145–302 (the default export)

**Input normalization (lines 146–148):**
```js
const cards   = Array.isArray(block?.cards)     ? block.cards.filter(Boolean)     : [];
const citations = Array.isArray(block?.citations) ? block.citations.filter(Boolean) : [];
if (!cards.length) return null;
```
An empty card list renders nothing. In practice the backend guarantees the block always has at least one card (the grounding/causal honesty card), but the guard is explicit.

**Causal card sort (lines 151–156):**
```js
const ordered = [...cards].sort((a, b) => {
  const ac = a?.kind === 'causal' ? 0 : 1;
  const bc = b?.kind === 'causal' ? 0 : 1;
  return ac - bc;
});
```
The causal card is always rendered first regardless of the order in which the backend emitted cards. This is a deliberate product decision: the epistemic ceiling must be the most prominent caveat, not buried among "missing data" or "counter-evidence" cards.

**Scoped styles (`<style jsx>`, lines 165–278):**

The entire visual specification lives here:
- `.rb-caveats` — flex column, `gap: var(--s-3)`, no dividers.
- `.rb-caveat-card` — 2px amber left border, asymmetric border-radius (0 on the accent edge, `--r-sm` elsewhere), `color-mix(in srgb, var(--warning-weak) 60%, var(--pearl))` tint background. Asymmetric padding `var(--s-4) var(--s-4) var(--s-4) var(--s-5)` clears the rail.
- `.rb-caveat-card[data-severity='info']` — swaps `--warning` to `--hairline-strong` border and `--pearl` background.
- `.rb-caveat-card[data-causal='true']` — upgrades to `border-left-width: 3px` and slightly taller vertical padding.
- `.rb-caveat-ic` — 15×15px, `color: var(--warning)`, upgraded to 17×17px and `--ink-3` color for info cards.
- `.rb-caveat-eyebrow` — tinted `var(--warning)` with `margin-bottom: var(--s-1)`.
- `.rb-caveat-detail` — `flex-wrap: wrap; gap: var(--s-1)` chip row.
- `.rb-caveat-cites` — per-card citation chip row.

**Card list render (lines 280–287):**
Iterates `ordered` cards, keying on `card.id` when present (falling back to `caveat-{i}`), and passes `index={i}` for the stagger delay.

**Block-level citations (lines 289–299):**
A separate `div.rb-foot` footer row with shared `.rb-foot-label` ("Sources") and citation chips. These are block-level citations distinct from the per-card inline citations — they represent references attached to the caveats section as a whole (extracted from counter-evidence sentences by the backend's `_grounded_refs_in` regex guard).

---

## Data in → Data out

### Input props

| Prop | Type | Description |
|---|---|---|
| `block` | `object` | A `caveats`-kind block dict from the backend. Must contain `block.cards[]` and optionally `block.citations[]`. |
| `block.cards[]` | `array of objects` | Each card: `{ id, kind, severity, title, body, citations[], detail? }`. `kind` ∈ `{causal, grounding, missing_data, counter_evidence}`. `severity` ∈ `{warn, info}`. `detail` is an optional `{key: number|boolean}` dict (e.g. `{ pass_rate: 0.714, checked: 7, entailed: 5 }`). |
| `block.citations[]` | `array of strings` | Block-level citation refs (`F#`/`E#`) for the sources footer. |
| `onOpenCitation` | `function(nodeIdOrRef, ref)` | Callback fired when a citation chip is clicked; opens the CitationDetailPanel in the parent. |

### Output (rendered UI)

- A `div.rb-caveats` column of left-accent note cards.
- Causal card first (if present): 3px amber rail, "Causality note" eyebrow, DeBERTa `root_cause_score` detail chip.
- Grounding card (if grounding was run): NLI pass-rate in `N of M cited claims were entailed` prose + `{ checked, entailed, pass_rate }` detail chips.
- Missing-data card (if `result.missing_data` present): amber warn rail, free-text body.
- Counter-evidence cards (one per entry in `result.counter_evidence[]`): amber rail, inline `CiteChip` handles where the body text contains valid `F#`/`E#` refs.
- Block-level `.rb-foot` sources row (if `block.citations` present).
- Entrance animation: `.rb-rise` keyframe (fade-up), per-card stagger 0–420ms, reduced-motion suppressed by the shared CSS rule.

---

## The moat

**The mandatory causal ceiling is the core anti-hallucination lock.** A competitor building an AI investigator faces a fundamental risk: the LLM reasons over correlating evidence and surfaces a plausible causal claim that no cited source actually states verbatim. Atmos closes this with R11 — a DeBERTa-NLI entailment check on the root-cause sentence against the retrieved evidence — and then makes the result non-negotiable in the UI. When `root_cause_entailed === false`, the backend builder (`ruled_out.py::_grounding_cards`) emits a `kind='causal'` card; `Caveats.js` places it first, gives it the heaviest accent (3px rail vs 2px for warnings), and labels it "Causality note". The confidence shown in the report is simultaneously capped at "medium" (the synthesizer enforces this in `synthesize.py`). The reader is never over-sold a causal claim.

**Grounding statistics are surfaced verbatim, not hidden.** The `pass_rate` (N of M cited claims entailed) and `root_cause_score` (NLI cosine for the specific root-cause sentence) are not internal quality metrics — they are rendered as readable chips on the card. This transparency is itself a trust signal: a PM reading "5 of 7 cited claims entailed (71% pass rate)" can calibrate their confidence appropriately, rather than accepting a verdict with no visibility into how it was verified.

**Counter-evidence is grounded and linked.** Counter-evidence strings are not LLM-generated disclaimers — they come from `result.counter_evidence[]`, the list of facts the investigation found that cut against the conclusion. The backend's `_grounded_refs_in()` regex scans those sentences for `F#`/`E#` refs and verifies they exist in `result.evidence_chain` before including them as citations. `Caveats.js` renders those refs as clickable `CiteChip` handles. The counter-evidence is thus not just visible — it is inspectable, traceable to the specific KG node or signal that produced it.

**The visual encoding is semantic, not decorative.** Amber is used for exactly one meaning in the entire report design system: "this is a limit or warning." The comment on line 194 makes this explicit: `/* info: a quiet neutral hairline rail + plain pearl — NO amber, so the accent stays semantic */`. A confirmed entailed root cause gets an `info` neutral card; an unentailed causal claim gets `warn` amber. The reader's eye is trained to the amber accent as a reliability signal, not a decoration that becomes noise after the first use.

**The block is unconditionally rendered.** The backend never returns null for the caveats block; `ruled_out.py::_caveats_block` includes a safety-net card ("treat it as a best-supported hypothesis, not a proven fact") even if all upstream fields are absent. `Caveats.js` respects this — it only short-circuits on an empty `cards` array, which cannot happen in normal operation. The honesty disclosure cannot be accidentally omitted by a partially populated result object.

**Markdown sanitization prevents LLM formatting leakage.** Both `card.title` and `card.body` flow through `cleanLabel()` — the full markdown-strip utility (fences, bold `**`, italics `*`, underline `__`, strikethrough `~~`, links, heading markers). The caveat text originates in LLM-generated fields (`result.caveat`, `result.missing_data`) that can carry raw markdown. Without sanitization these would render as literal asterisks or bracket syntax in the UI.

---

## Website angle

- **"Every answer ships with its own confidence receipt."** The investigation doesn't just surface a root cause — it shows you the NLI entailment score for that claim, the pass rate for all cited evidence, and calls out explicitly when correlation is all the math supports. No AI tool surfaces this level of epistemic accountability in the report itself.
- **"Findings that cut against the conclusion are mandatory, not optional."** Counter-evidence is a required section of every investigation output. The product forces the AI to state what it found that doesn't fit the answer — and links those facts back to the original sources so PMs can inspect them directly.
- **"The confidence ceiling is enforced in the UI, not just the model."** When the NLI gate determines the causal claim isn't verbatim-entailed, the frontend renders a prominent amber card with the DeBERTa score as a visible number. The answer is capped at "medium" confidence at the data layer, and that cap is made visible to the reader — there is no path to a "high confidence" causal verdict that isn't directly supported by a cited source.
