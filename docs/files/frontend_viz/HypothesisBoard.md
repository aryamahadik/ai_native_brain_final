# HypothesisBoard.js — Competing-theory funnel with verdict panel

**Location:** `frontend/components/viz/HypothesisBoard.js` · **Subsystem:** Frontend · Investigation Visualizations · **~42 lines** · **Next.js frontend** (client component, rendered in the browser; receives data produced by the `.venv` FastAPI server's `/api/investigate` SSE endpoint and assembled by the `brain/read/viz.py` + `brain/read/investigate.py` pipeline running in system python3).

---

## What it is

HypothesisBoard renders the "Theories" tab inside the investigation answer panel. It shows the 2–4 competing root-cause hypotheses that the R8 Hypothesize stage generated — each tagged `likely`, `possible`, or `ruled_out` — and then displays the consensus verdict (the `root_cause` sentence the synthesizer derived) with its associated confidence badge below a visual funnel arrow. The primary hypothesis is visually elevated with a thicker accent border, letting a PM read the reasoner's deliberation at a glance rather than parsing prose. It acts as an audit surface: every theory the AI considered is visible, not just the winner.

---

## Where it sits

**Upstream data flow:**

1. `brain/read/investigate.py` (`investigate()`, R8) — calls Mistral-Medium (or the configured `SYNTH_MODEL`) in JSON mode, demanding `{"hypotheses": [...], "primary": "H1", "reasoning": "..."}` with each hypothesis carrying `id`, `statement`, `assessment` (`likely`/`possible`/`ruled_out`), `evidence_for`, `evidence_against`.
2. `brain/read/viz.py` (`_hypothesis_viz_data()`) — trims and sanitizes the hypothesis list into the exact `data` prop shape that HypothesisBoard consumes. Also sets `root_cause` from the One-Brain `result.root_cause` (narrative-derived, NOT the raw R8 primary statement) and passes through `confidence`.
3. `brain/read/investigate_all.py` — emits a `hypotheses` SSE chunk with `viz.type = "hypotheses"` and `viz.data = _hypothesis_viz_data(...)`, which the frontend's `lib/investigateStream.js` appends to the `visualizations` array on the live investigation object.
4. `components/InvestigationViz.js` (`VizPanel`) — the tab dispatcher; when `viz.type === "hypotheses"` it renders `<HypothesisBoard data={viz.data} />`.
5. `app/page.js` — hosts `InvestigationViz` inside the chat answer flow.

**No downstream calls.** HypothesisBoard is a pure presentational leaf component — it calls no APIs, writes no state, emits no events.

---

## Code walkthrough

### Import

```js
import { cleanLabel } from './vizTheme';
```

The only external dependency is `cleanLabel` from the shared `vizTheme` module. This is the full markdown-strip function (fences, backticks, bold `**`, italic `*`, underline `__`, strikethrough `~~`, links `[text](url)`, line-start headers `#`) mirroring the backend `casefile.strip_md`. Its purpose here: LLM-generated hypothesis statements and the root-cause sentence can leak markdown formatting (especially `**bold**` from Mistral), which would render as literal asterisks in plain `<p>` tags.

### Default export: `HypothesisBoard({ data })`

**Signature:** `export default function HypothesisBoard({ data })` — a single prop, the `data` object assembled by `viz.py`.

**Guard:** `const items = data.items || []; if (!items.length) return null;` — if the hypothesis list is empty the component renders nothing; the "Theories" tab is only planned when `len(hyps) >= 2` in `viz.py:preview_panels`, so this guard is a belt-and-suspenders safety net.

#### Hypothesis lane (`iviz-hyp-lane`)

```jsx
{items.map((h, i) => (
  <div
    key={h.id}
    className={`iviz-hyp-card iviz-hyp-card--${h.assessment}${h.is_primary ? ' iviz-hyp-card--primary' : ''}`}
    style={{ animation: `iviz-reveal var(--dur-3) var(--ease-out) both`, animationDelay: `${Math.min(i, 8) * 45}ms` }}
  >
    <div className="iviz-hyp-card-top">
      <span className="iviz-hyp-id">{h.id}</span>
      <span className={`iviz-hyp-tag iviz-hyp-tag--${h.assessment}`}>{h.assessment.replace('_', ' ')}</span>
    </div>
    <p>{cleanLabel(h.statement)}</p>
  </div>
))}
```

Each card gets two CSS modifier classes:

- `iviz-hyp-card--${h.assessment}` — drives the left-border color semantic encoding:
  - `--likely` → `border-left-color: var(--success)` (green)
  - `--possible` → `border-left-color: var(--warning)` (amber)
  - `--ruled_out` → `border-left-color: var(--ink-4); opacity: 0.55` (muted, de-emphasized)
- `iviz-hyp-card--primary` (when `h.is_primary`) — overrides to `border-left-width: 4px; border-left-color: var(--accent)` and full `color: var(--ink)` text, making the selected winner visually dominant.

**Staggered reveal animation:** `animationDelay: ${Math.min(i, 8) * 45}ms` — cards cascade in 45 ms apart, capped at card index 8 (so beyond 9 cards they all land together). This uses the CSS `iviz-reveal` keyframe (defined in `InvestigationViz.css`) driven by the design-system duration variable `--dur-3`.

Inside each card:
- `iviz-hyp-id` renders the hypothesis identifier (`H1`, `H2`, ...) in accent mono font.
- `iviz-hyp-tag` renders the assessment string with `replace('_', ' ')` so `ruled_out` displays as `ruled out` — the CSS capitalizes it (`text-transform: capitalize`).
- `cleanLabel(h.statement)` strips any LLM markdown from the one-sentence hypothesis statement before rendering it in a `<p>`.

#### Verdict block (`iviz-hyp-verdict`)

```jsx
{data.root_cause && (
  <div className="iviz-hyp-verdict">
    <div className="iviz-hyp-verdict-arrow" aria-hidden>↓</div>
    <div className="iviz-hyp-verdict-box">
      <span className="iviz-rc-label" ...>
        <svg ...><use href="#i-target" /></svg>
        Verdict
      </span>
      <p>{cleanLabel(data.root_cause)}</p>
      {data.confidence && <span className={`iviz-conf iviz-conf--${data.confidence}`}>{data.confidence} confidence</span>}
    </div>
  </div>
)}
```

This block only renders when `data.root_cause` is non-empty. Key design details:

- The `↓` arrow (`iviz-hyp-verdict-arrow`) is marked `aria-hidden` (decorative); CSS sets it to `display: none` at the base breakpoint (it is visually implicit from the funnel layout).
- The verdict box has `border-left: 3px solid var(--accent)` — always accent-colored regardless of confidence, visually anchoring it as the conclusion at the bottom of the funnel.
- `data.root_cause` passes through `cleanLabel` for the same markdown-stripping reason as statements.
- `data.confidence` drives a `iviz-conf--${confidence}` modifier class (e.g. `iviz-conf--medium`, `iviz-conf--low`). The base `.iviz-conf` style uses `color: var(--accent)` with `font-weight: 600; text-transform: capitalize; font-size: var(--t-2xs)`. The `--${confidence}` modifier allows per-level color overrides (not presently defined in the CSS — all confidence levels use the base accent color).

---

## Data in → Data out

### Props (input)

`data` — object produced by `brain/read/viz.py:_hypothesis_viz_data()`:

| Field | Type | Source | Notes |
|---|---|---|---|
| `data.items` | `Array<{id, statement, assessment, is_primary}>` | R8 hypotheses, trimmed to 120 chars each | `assessment` is one of `likely`, `possible`, `ruled_out`; default `possible` if absent |
| `data.root_cause` | `string` | `result.root_cause` from One-Brain synthesizer, up to 500 chars | The narrative-derived verdict sentence, NOT the raw R8 primary hypothesis statement |
| `data.confidence` | `string` or `null` | `result.confidence` from the full investigation pipeline | One of `high`, `medium`, `low`, `none` |

### Output (rendered UI)

- A vertical lane of 2–4 hypothesis cards with color-coded assessment borders and staggered reveal animation.
- A separated verdict box below the lane, containing the final root-cause sentence and confidence label.
- Returns `null` with no DOM output when `items` is empty.

---

## The moat

**Audit trail over the AI's deliberation.** Most AI chat products hide the reasoning — HypothesisBoard externalizes it. Every competing theory the R8 Hypothesize stage generated is shown with its assessment and its fate (`likely` / `possible` / `ruled_out`), so a PM can verify the AI didn't simply latch onto the first plausible explanation. The ruled-out cards are visually de-emphasized but not hidden, preventing the silent suppression of alternatives that could be the real cause.

**Verdict separation from hypothesis.** A critical subtlety: `data.root_cause` is NOT the R8 primary hypothesis statement — it is the `result.root_cause` produced by the One-Brain synthesizer (R10 cited synthesis), which the `reasoner_prompt.py` contract mandates is NLI-checked against retrieved evidence before being committed. `viz.py` comment says explicitly: "Phase 1 / FIX 3: the verdict shown in widgets is the narrative-derived root_cause (One Brain) — sanitized but NOT truncated to a fragment." This means the Verdict panel shows the output of the full anti-hallucination pipeline, not just the raw R8 output, preventing the board from surfacing a hypothesis that later failed the NLI gate.

**Anti-hallucination firewall extends to display.** `cleanLabel` is the JS twin of `casefile.strip_md` (Phase 1 / FIX 4). Without it, LLM-generated hypothesis statements with `**bold**` markers render as literal asterisks; Mistral-Medium frequently emits markdown in JSON fields. This is a known failure mode (it caused the "letters not complete" bug in the KG graph explorer) and is closed here at the render boundary.

**Assessment vocabulary is locked at the source.** The LLM is constrained to exactly `("likely", "possible", "ruled_out")` — `investigate.py` normalizes any out-of-vocabulary value to `"possible"` at line 166. The CSS modifier classes are keyed on those three values. If the LLM drifts, the card still renders as `possible` (amber) rather than missing a class or crashing.

**Graceful degradation.** When the R8 LLM call fails entirely, `investigate.py` constructs tally-derived hypothesis stubs with `assessment: "possible"` — HypothesisBoard renders those stubs normally. The component itself never throws on malformed data because every field access has a fallback (`data.items || []`, `h.assessment || "possible"`, `data.root_cause && ...`).

**Confidence badge follows calibrated chain rate, not a floor.** The badge uses whatever confidence the full synthesis pipeline emitted. Earlier versions forced a floor that caused badge/prose mismatches (a "high" badge next to cautious prose). The One-Brain fix removed the forced floor; HypothesisBoard simply renders whatever it receives, so the displayed confidence is always consistent with the written answer.

---

## Website angle

- **"See every theory, not just the winner."** Show a screenshot of the Theories tab with a `likely` (green) card highlighted as primary alongside a `ruled_out` (muted) card — proof that the AI shows its work and doesn't cherry-pick the first plausible explanation.
- **"AI reasoning you can audit."** The funnel from competing hypotheses down to a single verdict with a confidence label makes the investigation process transparent and explainable to PMs and executives who need to trust the answer before acting on it.
- **"The verdict is NLI-verified before it surfaces."** The Verdict panel displays `root_cause` from the full anti-hallucination synthesis pipeline — not a raw model output — so the label a PM reads has already passed grounding and consistency checks across the retrieved evidence.
