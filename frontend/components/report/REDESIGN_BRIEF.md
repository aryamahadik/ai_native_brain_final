# Investigation Report — Redesign Brief v2 (the shared contract)

Five agents are fixing the investigation report **in parallel**, one disjoint file-set each, plus a
verifier. This brief is the **single source of truth** so the pieces stay coherent. Read it fully
before editing. The reference spec is `/Users/aryamahadik/Downloads/REPORT_OUTPUT_PLAN.md` (the
"what the report should be") — this brief is the "what we are fixing right now".

## The 6 problems we are fixing (from the user, verbatim intent)
1. **Verdict overlaps the chat.** The sticky verdict bar floats on top of the chat. Kill it.
2. **Plain text first, then the template.** Show the ORIGINAL plain-text case-file answer first
   (the `InvestigationAnswer` prose), THEN the structured report (graphs/tables/etc.) below it.
   The report must NOT re-show the verdict/TL;DR as prose — that duplication is what confused the user.
3. **Chart switcher buttons are bad UX.** Clean them up; drop misleading fallbacks.
4. **Progressive disclosure.** Important → visible by default. Semi-important/related → a
   **collapsible dropdown (accordion, collapsed)**. Least important → behind a **toggle button**.
5. **Too many borders → looks AI-generated.** De-border everything. Flow like a case file an
   analyst hands a VP, NOT a stack of bordered boxes.
6. **Missing/incomplete vs the spec.** Fill grounded gaps; fix section layers.

Hard constraints (UNCHANGED, non-negotiable):
- **NO hallucination.** Render/emit only from real result artifacts. No chart/number/series without data.
- **Do NOT touch the core investigation logic** (`brain/read/` R0–R11). Only the R12 report layer.
- **Apple design tokens only** (`--ink/--ink-2/--ink-3/--ink-4`, `--canvas/--pearl/--parchment/--sunken`,
  `--hairline/--hairline-strong`, `--accent/--accent-weak`, `--success/--warning/--danger` (+`-weak`),
  `--s-1..9`, `--r-*`, `--t-*`, `--dur-*`, `--ease-out`). No hardcoded hex except chart series via `vizTheme`.
- Determinism on the backend (no LLM/random/network in the composer). Idempotent.

---

## THE DESIGN CONTRACT — "case file, not a slide deck" (Agents 2, 3, 4 all obey this)

The complaint is "a bunch of borders around each thing → AI-looking." The fix is **whitespace +
typography + the occasional hairline carry the structure; borders/fills are rare and meaningful.**

**RULES**
1. **No card-in-card. No box around every block.** Sections and blocks flow on the canvas.
2. **Section separation = whitespace + at most ONE thin hairline rule** between sections
   (`border-top: 1px solid var(--hairline)` + generous `padding-top`). NOT a bordered/filled card.
3. **Remove the per-section colored confidence LEFT-RAIL as the default.** Confidence is shown by
   the small pill next to the title only. (Keep ONE subtle accent only where it's semantically
   meaningful — see caveats.)
4. **Charts sit directly on the canvas** — NO `.rb-chart` border, NO `--pearl` fill, NO radius card.
   Just: small title + reason caption above, the chart, citation chips below. Gridlines give structure.
5. **KPIs = a clean horizontal number row** (big value · label · delta), separated by whitespace or a
   single hairline divider — NOT bordered tiles with backgrounds.
6. **Tables = header underline + row hairlines only.** No outer box, no zebra fills.
7. **Caveats = the ONE place a subtle accent is right:** a 2px amber LEFT-accent + faint
   `--warning-weak` tint per card (severity=warn), neutral hairline for info. Not a full border box.
8. **Ruled-out = accordion rows divided by hairlines**, not bordered cards.
9. **Causal chain** keeps only FUNCTIONAL structure (lane baselines, node outlines, edges). Strip
   decorative fills/borders/shadows; use hairlines + whitespace + the edge-style encoding.
10. **Coverage strip:** chips are inherently chip-shaped — keep them, but light (no heavy borders;
    dot + name + count; dimmed for empty).
11. **Buttons/controls:** ghost/quiet by default (text + subtle hover), not heavy filled pills —
    EXCEPT a single primary action may be accent-filled.
12. Radii small (`--r-sm`/`--r-xs`) when used at all. Motion brief, respect `prefers-reduced-motion`.

**Litmus test:** scrolling the report should feel like reading a document with clear headings and
charts breathing in whitespace — not like scrolling a feed of identical bordered cards.

---

## THE DISCLOSURE CONTRACT (Agent 2 implements; Agent 5 sets the data)

Each section carries `layer ∈ {1,2,3}`. The frontend renders disclosure **generically off `layer`**
(never hard-code section ids for visibility):

- **layer 1 → DEFAULT VISIBLE.** Rendered open, full content. (important)
- **layer 2 → COLLAPSED ACCORDION (dropdown).** Render a clickable header (chevron + title +
  confidence pill + optional 1-line summary/count) that expands to reveal the blocks. **Collapsed by
  default.** (semi-important / related)
- **layer 3 → TOGGLE GROUP.** All layer-3 sections hidden behind ONE quiet text button at the very
  bottom, e.g. "Show methodology & appendix ▸". Clicking reveals them. (least important)

Backend layer assignment (Agent 5 — `sections.py`/composer), by importance:
- **L1:** `kpis`, `timeline`, `causal`, `actions`
- **L2:** `evidence`, `territory-*` (observability/analytics/voice/finance/eng/context), `impact`,
  `ruled-out`, `caveats`, `coverage`
- **L3:** `appendix`
- The narrative prose sections `verdict-sticky`, `verdict-headline`, `tldr` keep whatever layer —
  they are SUPPRESSED on the frontend when `leadWithProse===false` (see below), so their layer is moot.

---

## THE WIRING CONTRACT (Agent 1 ↔ Agent 2 shared prop)

`ReportView` gains a prop **`leadWithProse` (boolean, default `true`)**:
- `true` (standalone / dev-preview): render ALL sections including the prose verdict/headline/tldr.
- `false` (inside the chat, where `InvestigationAnswer` already showed the prose): **skip** the
  sections whose `id ∈ {verdict-sticky, verdict-headline, tldr}` (the redundant prose restatement).
  The report then leads with `kpis`/`timeline` — the template.

`Message.js` (Agent 1) renders, for an RJR result, in this order:
1. `InvestigationAnswer` (the plain-text case file) — ALWAYS, first.
2. `LiveVizBuilding` (unchanged) while building.
3. THEN, if `hasReport && !typing` → `<ReportView … leadWithProse={false} />`; else the old
   `InvestigationViz` fallback (zero regression for pre-R12 results). Lookup route stays as
   `LookupResults` (no ReportView for lookup).

---

## FILE OWNERSHIP (do NOT edit outside your set)

- **Agent 1 — Flow:** `frontend/components/Message.js` ONLY.
- **Agent 2 — Shell:** `frontend/components/report/ReportView.js`, `SectionBlock.js`, `report.css` ONLY.
- **Agent 3 — Charts:** `frontend/components/report/blocks/ChartBlock.js`,
  `frontend/components/report/charts/catCharts.js`, `frontend/components/report/charts/lineCharts.js` ONLY.
- **Agent 4 — Blocks:** `frontend/components/report/blocks/{KpiRow,TimelineBlock,CausalChain,
  EvidenceTable,RuledOut,Caveats,ActionBar,CoverageStrip,ProseBlock}.js` ONLY.
  **NOT** `ChartBlock.js` (that's Agent 3).
- **Agent 5 — Backend:** `brain/read/report/**` ONLY. Do NOT overwrite `frontend/.report-fixture.json`
  during your run — write a regenerated spec to `/tmp/atmos_reportspec_v2.json`; the lead copies it after.

**Shared classes:** `report.css` is Agent 2's. Block/chart renderers (3, 4) should be self-contained
via styled-jsx for their de-bordering — do NOT depend on a `report.css` card class that may change.
Agent 2 keeps the shared utility classes (`.rb-block-title`, `.rb-block-reason`, `.rb-cite`,
`.report-section-*`) present; only the border/shell treatment changes.

## Verification (each agent, LIGHT — avoid HMR thrash)
Dev server runs on :3007 → `/report-preview` renders `frontend/.report-fixture.json`. After editing:
(a) re-read your file(s) for valid JSX/CSS; (b) one targeted `preview_eval` DOM assertion for your
piece if useful. **Do NOT spam screenshots** (many parallel hot edits corrupt HMR). The LEAD does a
clean `.next` rebuild + the verifier does the authoritative visual pass at the end. Compile-clean is
the bar for each agent.
