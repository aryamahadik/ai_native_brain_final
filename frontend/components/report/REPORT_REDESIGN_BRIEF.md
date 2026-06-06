# Investigation Output — Premium Redesign Brief (the contract)

The user called the investigation output "straight trash" next to the rest of the app, which is
minimal, premium, Apple-grade. **Mission: rebuild the output so it reads like one meticulously
designed case file an Apple designer made — not a stack of mismatched widgets.** This is a
**cohesion + polish** pass (the structure is mostly right), not a rearchitecture.

**HARD RULES (never violate):**
- **Do NOT touch the core investigation backend logic** (`brain/read/` R0–R11). This is a FRONTEND
  redesign. (The R12 composer may get tiny presentation tweaks only if unavoidable — prefer frontend.)
- **NO hallucination / no invented data.** Render only what's in the block (defensive `?.`).
- **Apple design tokens only** (see the language below). No hardcoded hex except chart series via vizTheme.
- **NO per-block left rails, accent stripes, or bordered cards.** The user rejected these as
  "AI-looking." Cohesion comes from a shared TYPE + SPACING rhythm and restraint — NOT added chrome.
- Respect `prefers-reduced-motion`. Valid JSX/CSS, compiles clean.

---

## THE PREMIUM DESIGN LANGUAGE (match this exactly — it's the rest of the app)

**Spacing (8px scale, ASYMMETRIC — the #1 not-AI tell).** Never uniform padding everywhere.
- Between report sections: `var(--s-6)` (32px) of breathing room.
- Inside a section, between blocks: `var(--s-4)`–`var(--s-5)`.
- Control padding is asymmetric: e.g. row items `7px 8px`, composer `12px 16px 4px`, table cell `12px 16px`.
- Gaps over margins. Generous whitespace is the primary separator. No wasted boxes, no cramming.

**Type — hierarchy via size + weight + letter-spacing + INK LEVEL, not color.**
- Block/section title: `var(--t-body)`–`var(--t-subtitle)`, weight 600, letter-spacing `-0.014em`, `--ink`.
- Big metric number: `var(--t-title)` (28px), weight **700**, `font-variant-numeric: tabular-nums`, `--ink`.
- Body/prose: `var(--t-sm)`–`var(--t-body)`, weight 400, line-height 1.5–1.65, `--ink-2`.
- Caption / reason: `var(--t-xs)`, `--ink-4` (the "air"), quiet.
- Label (KPI/field/table-head): `var(--t-sm)` sentence-case `--ink-3` weight 500 — **NOT shouty ALL-CAPS**
  except true eyebrow micro-labels (`var(--t-2xs)` 600 `0.06em` uppercase, used rarely).
- ALL numbers everywhere: `tabular-nums`. Mono only for ids/timestamps/citations (`--font-mono`).

**Color / surface — restraint.**
- Ink levels carry hierarchy: `--ink` (headline/primary) · `--ink-2` (secondary/prose) · `--ink-3`
  (caption) · `--ink-4` (muted/air). Never use ink-3/4 for primary content.
- Surfaces by tone: `--canvas` (read surface) · `--pearl` (soft panel / table head) · `--sunken`
  (well/code). Use sparingly — most things sit on canvas with whitespace.
- ONE accent (`--accent`) for actions/links/focus ONLY. Never on decorative text/fills.
- Status = WEAK TINT pills, not solid blocks: `--success/-weak`, `--warning/-weak`, `--danger/-weak`.

**Borders / elevation — hairline only.**
- 1px `var(--hairline)` for the few separators that earn one (a section top-rule, a table row, a
  block footer top-line). **Never 2px, never a box around every element, never per-block cards.**
- Active/selected = `box-shadow: inset 0 0 0 1px var(--hairline)` + surface lift, NOT outset shadow.
- Shadow (`--shadow-pop`/`--shadow-modal`) reserved for floating UI (popovers, menus, modals).
- Radius: `--r-pill` (buttons/badges) · `--r-sm` (icon buttons / small controls) · `--r-md`
  (popovers/wells) · `--r-lg` (modals only). Charts/blocks sit on canvas — no card radius.

**Motion — purposeful, brief, `--ease-out`.**
- First-load: a calm staggered rise (`--dur-3`, `--ease-out`, ~60–90ms stagger, capped). Hover/press:
  `--dur-1`/`--dur-2`. State change (accordion, menu): `--dur-2`. Loaders: keep spinning under reduced-motion.
- What does NOT animate: text swaps, whole backgrounds, everything-at-once. Motion aids readability.

**Controls.** Buttons: pill, quiet by default (ghost: transparent + subtle hover), ONE primary may
be accent-filled; `var(--ring)` on focus-visible. Chips/pills: small, light, weak-tint for status.
Popovers: `--canvas` card + `--hairline` + `--shadow-pop` + `--r-md`, items as a clean vertical list.

**The not-AI tells to honor:** asymmetric padding · single accent · hairline (no thick borders, no
per-element boxes) · tabular numbers · ink-levels for hierarchy · negative tracking on display type ·
gap-based layout · calm staggered first-load · whitespace over chrome. **The AI tells to KILL:**
uniform padding, a bordered card around everything, multiple accent colors, inline-style sprawl,
ALL-CAPS body, shadows on everything, mismatched type sizes between sibling blocks.

---

## THE COHESION STRATEGY (how all blocks become one artifact)

A **shared report design layer** lives in `report.css` (Phase 1 builds it). Every block uses these
shared classes for text, footers, chips, badges, and motion so the whole report shares ONE rhythm.
Blocks keep bespoke CSS ONLY for their unique layout (timeline spine, KPI grid, chart canvas, DAG).
**Phase-1 shared classes (the API blocks must use):**
- Type: `.rb-title` (block title) · `.rb-reason` (quiet caption) · `.rb-metric` (big tnum number) ·
  `.rb-label` (sentence-case muted label) · `.rb-body` (prose) · `.rb-mono` / `.rb-mono-sm`.
- Footer: `.rb-foot` (flex row that holds the confidence pill + citation chips at a block's end —
  the consistent "end of block" moment).
- Chips/pills: `.rb-pill` + `--success/--warning/--danger/--accent/--neutral`; `.rb-cite` (exists);
  `.rb-entail` (the ✓/⚠/? evidence badge, 3 tones, one definition).
- Motion: `.rb-rise` (first-load) + a stagger convention.
Phase 1 documents the final class list in `REPORT_DESIGN_SYSTEM.md`; Phase-2 agents read it + report.css.

---

## PER-SECTION AUDIT (every agent runs this on its own work and ITERATES until all 3 pass)

After implementing, judge your section from a user's eyes and refine until YES to all three:
1. **Not-AI:** Does it look hand-crafted by a world-class Apple designer, or AI-generated? (uniform
   boxes, even padding, too many colors, generic type → fix it.)
2. **Navigation/psychology:** Is it instantly easy to read and follow? Clear hierarchy, obvious
   what matters first? If a user would feel lost or have to hunt → fix it.
3. **Density balance:** Not shrunk into too little space (cramped/cluttered) AND not bloated with
   padding/boxiness (wasted space, AI-feel). A precise, breathing balance.
Loop: implement → audit (1,2,3) → refine → re-audit. Don't return until all three are YES.

## VERIFY (light — many agents hot-edit in parallel → HMR thrash)
Dev server on :3007 → `/report-preview` (full) and `/report-preview?lead=0` (chat mode) render
`frontend/.report-fixture.json` (17 sections, all block kinds, charts line/annotated_line/bar/
grouped_bar/donut/funnel). Re-read your file(s) for valid JSX/CSS; ONE targeted `preview_eval` DOM
check is fine; **do NOT spam screenshots**. The lead does a clean `.next` rebuild + a verifier does
the authoritative visual pass. Compile-clean + audit-pass is your bar.
