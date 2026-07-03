# Atmosphor Design Rules

The non-negotiable rules of the design system. **Ship this file in the context of every
migration prompt.** These are the rules that, when the model ignores them, produce the
"totally different / inconsistent" output. Consolidated from the project's design DNA and
the user's repeated corrections.

---

## The four principles
1. **RESTRAINT** — negative space does the work. Flat by default; hairlines over boxes; minimal shadow.
2. **WARMTH** — greys carry a faint warm tint, never cold blue-grey.
3. **PRECISION** — tight negative tracking, hairline borders, real numbers in monospace.
4. **ONE ACCENT** — orange marks the single thing that matters most, and nothing else.

## Orange discipline (STRICT — user-mandated)
Orange (`--accent`) is reserved for the ONE most important thing per context:
accent CTA buttons, the single hero number, genuine attention signals (unread badge,
decision-ready confidence ≥0.7, live dot), the current-phase dot, the brand mark.
**Everything else is ink/neutral:** active nav/subnav = `--fill-2` bg + ink text (NOT orange,
NO left-marker line); page-header eyebrows = neutral `.eyebrow`; doc checkboxes, chat
citations, step dots, finding dots = neutral. Multi-color IS allowed where the data needs it
(charts, calendar categories, brand/file logos, Gantt state machine, per-assignee segments) —
keep it muted/premium, never rainbow. Orange stays the brand accent on top of all of it.

## Typography
- **Inter** = voice (all prose). **IBM Plex Mono** = instruments: eyebrows, labels, counts, IDs,
  timestamps, any verifiable value — often in `[brackets]`, uppercase, letter-spaced.
- **Headings are medium weight (500), NEVER bold.** Tight negative tracking
  (h1 −.032em, h2 −.028em, h3 −.022em, display −.04em). Body tracking −.011em.
- Section separation in text-heavy detail pages = a **hairline top divider + strong ink label**
  (`--text-strong`), not weight and not orange. First section in a column is exempt.

## Shape & density
- Square surfaces at `--r` (~7px); pill controls at `--r-pill` (5px, a soft-boxy tag corner).
- **Flat by default** — shadows minimal, used only for true overlays.
- 8px spacing rhythm (`--s1..--s8`). Hairline borders. Geometric line icons, 1.5–1.6px stroke.
- The app renders at `zoom: .8` density (toggle 80/90/100). Overlays must body-mount + self-zoom (see catalog §Cross-cutting #2).

## Buttons = two registers
- **PILL** (`--r-pill`) for human-facing / primary / onboarding flows.
- **BOX** (`--r`, the default) for dense operator/data surfaces.
- `--ink-panel` (near-black) = primary · `--accent` (orange) = the ONE accent action ·
  bordered = secondary · ghost recedes · `--danger-weak` = danger. One solid action per context; the rest recede. Icon-only buttons are circular.

## Sharp corners (global)
Every popup/overlay **container** uses `border-radius: 0` — modal, drawer, menu, dropdown
popover, calendar, person card, tooltip, toast. No soft/rounded corners on floating surfaces.
(Inner hover-row highlights may still round.)

## Hover contrast (global)
The hover highlight must always contrast with the surface under it.
- Rows on the grey canvas/panels → hover lifts to **white** (`--hover`).
- Rows **inside** white surfaces (cards, menus, modals, popovers, subnav, calendar…) → hover
  drops to **grey** (`--hover-2`), because white-on-white is invisible.
- Implement once: scope `--hover: var(--hover-2)` on every white-surfaced container; all
  descendant `:hover{background:var(--hover)}` then stay visible automatically. Do NOT list
  bordered-but-transparent boxes that sit ON the grey canvas — their rows keep the white lift.

## Lists: merge homogeneous stacks
A homogeneous vertical list of the **same repeated row** renders as **ONE box with internal
hairline dividers**, NOT as separate floating cards each with its own border + gap.
- Wrapper: `border 1px --hairline; border-radius --r; overflow hidden`. Rows: `border-top 1px --hairline`. Hover per §Hover.
- **JOIN:** solution candidates, signal clusters, hypothesis rows, notification lists, all `.tbl` tables.
- **KEEP SEPARATE:** grids/tiles (Products, Integrations catalog, Sources), chart canvases,
  and genuinely distinct semantic sections (e.g. Overview's Problem / Direction / Next actions), right-rail cards. Never turn a multi-column grid into a vertical list.

## Box vs flat
- A list of rows where each row navigates elsewhere (or a thin multi-row highlight list) → **flat on the canvas**, hairline dividers only, no enclosing box.
- A panel / "box under the page" (sidebar section, content section, a detail page that reads too flat) → **white box** (`--over` + border + radius).
- Flat examples: Reports/Team/Activity/My-tasks tables, Initiatives list, Identify/Measure/Files rails (`.drail--flat`).
- Boxed examples: Integrations overview column (`.ig-pagecard`), Integrations rail (`.drail--boxed`), Overview rail, and (by later request) Validate hypotheses + Decide candidate lists.

## Don't invent bespoke components
Reuse the [component-catalog.md](component-catalog.md) vocabulary. The user reacted strongly to
custom bordered metric/solution/team cards ("looks weird, doesn't follow our system"). Present:
metrics → `KPIs` (one hairline frame, `border-left` segments, one orange hero number);
impact/secondary → flat `.tk__row` hairline rows; tasks → flat `.xrow`; sections → `block()`.
The DATA can be rich; the presentation must go through existing components.

## Dropdowns & pickers (every one)
- **Never a native `<select>`.** Always the `Select`/`Dropdown` (`UI.dd`) → opens a `Menu` popover.
- Every option carries its **visual identity** via `itemVisual` priority **avatar ▸ brand ▸ dot ▸ icon**:
  people show faces (`avatar: name`), tools/sources show brand logos (`brand: name`), status/priority show colored dots (`dot: var(--danger|--warn|--success|--accent)`).
- A **search box** appears automatically for lists ≥6 options (or forced). Applies to filters AND form/modal pickers.

## Logos, avatars, files
- Tools/sources/sites → `BrandLogo` (real colored favicon). Files → `FileBadge` (colored by type).
- People → `Avatar` (DiceBear 'micah', seeded, colored bg, initials fallback). Never grey glyphs or bare initials where a brand/file/person appears.

## People never navigate
Clicking any person (avatar or name, anywhere) opens the `PersonCard` popover in place. It does
not navigate. Wire it globally via `data-person` / `data-pname` (one delegated capture listener).

## Metrics & dashboards
KPIs in a hairline-separated row (NO box per metric), hero number orange, flat bar charts with
mono axes, data tables = hairline rows (no zebra) with mono IDs/timestamps and status dots,
tabs/segments selected = solid black pill, toggles orange when on, loading = skeleton + "thinking" state.

---

## Enforcement (make drift impossible)
These are the machine checks that keep the migration consistent without eyeballing every screen.

1. **No raw values.** Add a stylelint rule (`declaration-property-value-disallowed-list`) forbidding
   raw hex colors and raw px for color/spacing/radius/type in product code — they must resolve to a
   `var(--token)`. Fail CI on violation. This single rule prevents ~90% of drift.
2. **`grep -rn "<select"` returns nothing** (native selects are banned) in migrated code.
3. **Visual regression.** Screenshot-diff each migrated screen against the `frontend_map`
   reference view; flag pixel deltas over a threshold.
4. **Rules review pass.** A second agent checks each migrated screen against this file before merge
   (sharp corners? one accent? merged lists? no bespoke cards? mono instruments?).
5. **Per-screen human gate.** Approve the plan for a screen before code is generated.
