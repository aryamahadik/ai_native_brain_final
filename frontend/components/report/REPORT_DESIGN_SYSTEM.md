# Report Design System — the shared `.rb-*` API

This is the contract Phase-2 block agents consume. Every block renderer
(`blocks/*.js`) reuses these GLOBAL, non-scoped classes from `report.css` for
its text, numbers, footer, chips, badges, and motion — so all 17 sections read
as **one** case file with one type + spacing rhythm. A block keeps bespoke CSS
ONLY for its unique layout (timeline spine, KPI grid, chart canvas, DAG).

**Rules that don't bend** (from the brief): no per-block left rails / accent
stripes / bordered cards. The ONLY hairline a block may draw is `.rb-foot`
(the end-of-block footer). Apple design tokens only — no hardcoded hex (chart
series excepted, via `vizTheme`). Cohesion = shared type + restraint, never
added chrome.

---

## Type

| Class | Purpose | When a block uses it |
| --- | --- | --- |
| `.rb-title` | Block / sub-block title. `--t-body`, 600, tracking `-0.014em`, `--ink`, margin 0. | The heading of any block (KPI group label, table title, chart title, causal-chain heading). Space it with a wrapper `gap`, not a margin. |
| `.rb-title--hero` | Modifier: bumps `.rb-title` to `--t-subtitle`. | The rare lede / verdict block title only. Add alongside `.rb-title`. |
| `.rb-reason` | The quiet caption under a title. `--t-xs`, `--ink-4`, line-height 1.45, max-width 72ch, margin 0. | The one-line "why this block is here" explainer beneath a `.rb-title`. Not italic. |
| `.rb-metric` | The big number. `--t-title` (28px), **700**, `tabular-nums`, `--ink`, line-height 1.1. | A KPI value, a headline figure. ALWAYS tabular. |
| `.rb-label` | Sentence-case muted label. `--t-sm`, 500, `--ink-3`, line-height 1.35. **NOT all-caps.** | A KPI caption, a field name, a table column head. For a true micro-eyebrow use `.eyebrow` (design-system.css). |
| `.rb-body` | Prose. `--t-sm`, 400, line-height 1.6, `--ink-2`, max-width 74ch. | Any paragraph of narrative text inside a block. |
| `.rb-body--lead` | Modifier: `.rb-body` at `--t-body`, `--ink`. | The lede answer paragraph only. Add alongside `.rb-body`. |
| `.rb-mono` | Mono + tabular for ids / timestamps / external keys. `--font-mono`, `tnum`. | A signal id, a commit sha, an ISO timestamp, a citation ref. Never for prose. |
| `.rb-mono-sm` | Modifier: `.rb-mono` at `--t-2xs`. | A compact inline id / timestamp. Add alongside `.rb-mono`. |
| `.rb-tnum` | Tabular-numeric figures (utility). | Any run of numbers not already covered by `.rb-metric`/`.rb-mono` (table cells, deltas) so digits align. |

## Footer (the one sanctioned in-block hairline)

| Class | Purpose | When a block uses it |
| --- | --- | --- |
| `.rb-foot` | End-of-block row: flex, wrap, `gap --s-2`, `margin-top --s-3`, `padding-top --s-2`, 1px `--hairline` top. | ONLY when a block actually closes with a confidence pill and/or citation chips. It is the consistent "end of block" moment. No footer => no hairline. |
| `.rb-foot-spacer` | `flex: 1 1 auto` — pushes trailing footer items to the right edge. | Drop between the left chips and a trailing right-aligned link inside `.rb-foot`. |

## Status pill + evidence badge + citation chip (one chip family)

| Class | Purpose | When a block uses it |
| --- | --- | --- |
| `.rb-pill` | Small weak-tint status pill. height 20, `0 8px`, `--r-pill`, `--t-2xs`/600. Neutral (`--sunken`/`--ink-3`) by default. | Any small status / count / category tag inside a block. Matches `.report-conf-pill` + `.badge` metrics exactly. |
| `.rb-pill--success` / `--warning` / `--danger` / `--accent` / `--neutral` | Tone modifiers (weak-tint bg + matching ink). | Add alongside `.rb-pill` to color by status. |
| `.rb-pill--dot` | Adds a 6px leading `currentColor` dot. | When the pill should echo the confidence pill's dot; omit for a clean count pill. |
| `.rb-entail` | The round ~18px evidence badge. Muted (insufficient) by default; holds a glyph or `<svg>` (check / warn / question). | The per-row evidence indicator in evidence tables / causal links. ONE definition app-wide. |
| `.rb-entail--confirms` / `--correlates` / `--insufficient` | Tone modifiers (success / warning / muted). | Add alongside `.rb-entail`: confirms = entailed, correlates = supportive-only, insufficient = ungrounded. |
| `.rb-cite` | Inline citation handle. mono, 10px/600, `--r-xs`. | Inline provenance ref in prose / table cells. (Usually via the shared `CiteChip` component.) |
| `.rb-cite--fact` / `--telemetry` | Tone modifiers (accent / warning weak-tint). | Add alongside `.rb-cite` by source type. |
| `.rb-cite--click` | Makes a `.rb-cite` interactive (cursor, hover lift, focus ring). | When the chip opens the citation panel. |

The confidence pill (`.report-conf-pill--high|medium|low|unverifiable`, owned by
the shell at the section title) shares the `.rb-pill` shape, so a block-level
`.rb-pill` and a section-level conf pill read as the same family. Reuse the
shell's `ConfidencePill` if a block needs the section's confidence; use
`.rb-pill--*` for block-local statuses.

## Motion

| Class | Purpose | When a block uses it |
| --- | --- | --- |
| `.rb-rise` | First-load rise: `animation: rb-rise --dur-3 --ease-out both` (opacity + 8px translateY -> 0). Reduced-motion safe (guarded). | When a block wants to stagger its OWN children on first paint. The shell already rises whole SECTIONS — do NOT add `.rb-rise` to a block's root (that would double-animate). |

**Stagger convention.** The shell (`ReportView`) staggers sections ~80ms,
capped (`STAGGER_MS=80`, `STAGGER_CAP_MS=900`) via an inline `animation-delay`.
A block that staggers its own children mirrors this: add `.rb-rise` per child +
an inline `animation-delay` stepping **60-90ms** and **capped** (e.g.
`Math.min(i * 70, 420)`). Keep it calm — no everything-at-once, never animate
text swaps or whole backgrounds. The shared `@keyframes rb-rise` (8px, matches
`InvestigationAnswer`'s `case-rise`) is the single motion across the report.

---

## Shell classes a block does NOT redefine (owned by ReportView / SectionBlock)

These live on the section shell — blocks inherit their effect, never restyle:

- `.report-section` / `:first-child` — whitespace + one hairline top-rule
  between sections (the ONLY section separator; no cards, no left rails).
- `.report-section-head` / `-headmain` / `-titlerow` — the wrap-safe header
  (title keeps its width; confidence / count / actions wrap below rather than
  squeeze the title).
- `.report-section-title` / `.report-section-reason` / `.report-section-when`.
- `.report-conf-pill--{high,medium,low,unverifiable}` — confidence pill.
- `.report-prov-chip` / `.report-provenance` — provenance tool chips.
- `.report-section-action(--primary|--danger)` — quiet ghost section buttons.
- `.report-section--collapsible` / `--open`, `.report-accordion-*` — L2/L3
  disclosure; `.report-appendix*` — the L3 bottom toggle.

## Quick legend (what each thing means)

`prose` -> `.rb-body` (+`--lead` for the lede). `kpi_row` -> `.rb-label` +
`.rb-metric` per tile, `.rb-foot` with `.rb-pill` if it carries status.
`timeline` / `chart` -> `.rb-title` + `.rb-reason`, bespoke canvas, `.rb-foot`
for cites. `causal_chain` / `evidence_table` -> `.rb-title`, `.rb-entail` per
edge/row, `.rb-cite` inline, `.rb-foot` to close. `ruled_out` / `caveats` ->
`.rb-body` + `.rb-pill`. `coverage_strip` -> `.rb-label` + `.rb-pill`/`.rb-tnum`.
