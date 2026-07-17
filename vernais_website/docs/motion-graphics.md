# Vernais Motion Graphics System — the build bible

How to design and build the animated UI mockups that fill the visual slots on the
Atmos site: the **"product demonstrating itself"** motion graphics. This document is
written so that **a single AI agent, given one slot, can build one world-class motion
graphic** that sits inside a coherent system with all the others.

It is reverse-engineered **frame by frame** from 23 reference recordings in
`Motion Graphics Inspiration/`. Those recordings are the bar. Pair this with
`design-system.md` (site tokens, type, layout). **This doc governs what a
graphic *is*, what moves, and how — at production quality.**

> Universal accent: light blue **`--accent: #5b9bd5`** (`--accent-rgb: 91,155,213`).
> The references use orange / purple / green as their accent; **we translate their
> accent to our blue.** Semantic status colours (ok green, conflict red, pending
> amber) are kept — they carry meaning, not brand.

---

## 0 · Read this first — the one rule that matters

The graphics that shipped before this rewrite failed for exactly one reason: **they
were toys.** Three logos in a box. One line of text typing. Three pills in a row. A
two-line "tree." They were sparse, tiny, abstract, and told you nothing. A viewer
could not tell what the product does.

**The reference recordings are the opposite: dense, real, legible product UIs.** A
13-row table with 6 columns, real filenames, real company names, real dollar amounts,
cells that think and then resolve into coloured status pills. A config panel with a
working dropdown of real brand logos, a segmented control, and a prompt typing with
@-mention pills. A force-directed graph of labelled company nodes with funding
metadata on every edge.

> **The bar: if you paused the graphic at any frame and showed it to a stranger, it
> should look like a real screenshot of a real, dense, polished SaaS product — not a
> diagram, not an icon, not a placeholder.** Build the real UI. Fill it with real
> data. Then animate it assembling and resolving.

Everything below is in service of that one rule.

---

## 1 · The quality bar (world-class vs. toy)

| Dimension | ❌ Toy (what we're replacing) | ✅ World-class (the references) |
|---|---|---|
| **Density** | 3 items in a box | 8–13 rows, 4–6 columns, or a full multi-control panel |
| **Data** | "Signal", "Plan", generic labels | Real filenames (`Q3_Report_SummitPeak.pdf`), companies (`Veridian Dynamics`), clauses (`Non-compete 24 months`), money (`$120,200`), model names (`Gemini 2.5 Pro`, `o4 Mini`) |
| **Chrome** | none | window bar: breadcrumb `Home › AI Due Diligence Agent`, tabs `Build · Review · Workflow`, `Export`/`Share`, column headers, row numbers |
| **State** | static, or one thing fades in | **`Thinking…` shimmer → resolve → coloured status pill**, staggered top-to-bottom |
| **Interaction** | none | a **cursor** glides, hovers, clicks; dropdowns open; values swap; prompts type |
| **Depth** | flat | soft ambient glow, real drop shadows, `backdrop-filter` glass on overlays |
| **Fidelity** | approximations | pixel-plausible: hairline `1px` borders, mono filenames, 10–11px pills, proper iconography |
| **Duration** | 0.5–1s, then done | a **3–20s scripted build**: assemble → resolve → settle, then hold/loop |

If your graphic doesn't clear **every** row of the ✅ column, it is not done.

---

## 2 · The reference catalog (what the 23 clips actually show)

Study these; they are your source of truth. Contact-sheet montages of each were made
during the rebuild — the descriptions below are the distilled findings.

| # | Duration | What it is | Signature moves |
|---|---|---|---|
| **mg-01** | 18s | **Agent config over a table.** Financial-doc table (10-K Filing / Earnings Call / Investor Deck rows) behind a **dark-glass "Configure" panel** | Integration dropdown opens → **real brand logos** (Crunchbase/Bloomberg/PitchBook/CB Insights) → value swaps to Bloomberg; Tool = "Gemini 2.5 Pro" + sparkle; segmented **Reasoning effort Off/Low/Mid/High**; prompt "Update with today's market data" **types in** |
| **mg-02** | 6s | **Export / doc fan.** 3 file chips (`Portfolio Company Update Q2.pptx`, `.xlsx`, `.pdf`) with download icons | Slide thumbnails **fan into a grid**; a **frosted context menu** (Download PDF/PPTX, Save on Drive/SharePoint) with real app icons + ambient glow |
| **mg-03** | 17s | **Agent gallery → build.** "Use Agents created by Industry experts" + a **marquee wall of coloured agent chips** | Scrolls a wall of specific agent names; centres "AI Operational Due Diligence Agent"; transitions to a Build table |
| **mg-04** | 16s | **THE self-building table.** Window (breadcrumb, Build·Review·Workflow tabs, Export/Share). Columns: File Input · Key Takeaway · Status · SOW Alignment · Company · Financials; 13 rows | Rows populate with real filenames; every cell shows **`Thinking…` purple shimmer** then resolves top-to-bottom to **coloured pills** (On Track / Exceeds Expectations / Needs Review / Action Required · No Conflict / Conflict), company names, `$120,200` financials |
| **mg-05** | 19s | **Doc generation.** "Generate investor-ready materials" + "#4 Globally on SpreadsheetBench" | Frosted export menu; a **3×3 grid of document page thumbnails** (each a real mini-page: charts, world map, financial tables); "Explore doc generation" CTA |
| **mg-06** | 14s | **Knowledge graph.** "Every source your team relies on, connected" + source-type chips | **Force-directed graph draws itself**: nodes are **circular brand avatars** (Accel, a16z, UiPath, Snyk, Freshworks…) with labels + funding (`$1.3B raised`, `IPO — $1.5B`), edges labelled `holds shares`/`co-investor`; scatter → edges draw → settle |
| **mg-07** | 17s | **Pipeline.** Logo cloud grouped by category → a 3-card flow | Input card (`New Deal Activity Detected`, red "New deal") → AI Agent card (steps stream) → Destination card (Slack); a **checklist ticks** ("Pulled comparable transactions…", "Notified deal team: Rayssa Leal") and status flips to **"All actions triggered"** green |
| **mg-08** | 70s | **The master table (2024×756 wide).** Window with File Input · Clauses · Status · Company · Financials; 12 rows of real companies (Apple/Google/Amazon/Microsoft/Meta/Tesla…) | `Thinking…`→resolve; **Conflict/No conflict** legal-clause statuses; a **dark-glass "Company" popover** with prompt + reasoning control + model toggle; switches to a full **Report/Financials document** view (Revenue Considerations, Gross Margin table, "Recompute by Clause 4.3") |
| **mg-09** | 29s | **Column config popover.** A file list → a **"Company" property card**: source chip `NDA.pdf`, prompt "What company is the contract partner…", footer bar (Tool · Reasoning effort · AI Citations toggle) | A **source-picker dropdown** (search + checkbox list: Executive Summary, Balance Sheet Highlights, MD&A…) and a **model dropdown** (GPT-5, Gemini 2.5 Flash/Pro, Claude 4.5 Sonnet, Claude 4.1 Opus, Web Search, Python Tool, OCR) with icons; "Recompute" tooltip |
| **mg-10** | 21s | Small file-list picker + "Company" card (compact variant of mg-09) | Checkbox source select on a short file list |
| **mg-11** | 10s | **Card stack.** Vertical cards (`10-K Disclosure Analysis`, `10-K Filings`, `10-Q Filings`, `Account Statements`) on a soft green gradient | Cards scroll/swap; a `Q2 2024 · AI 10-Q Analysis` chip resolves |
| **mg-12** | 12s | Compact card list variant | staggered card reveal |
| **mg-13** | 12s | **Vertical agent list.** Rows with **coloured circular avatar dots**: Deal Agreement Analysis Agent, AI Operational Due Diligence Agent, AI agent for Zoning Consultants… | Rows populate/scroll staggered; a hover "Open" button appears |
| **mg-14** | 6s | Micro list / badge | small hover interaction |
| **mg-15** | 13s | Agent config (compact mg-01 variant) | dropdown + segmented control |
| **mg-16** | 13s | **Source picker with tabs.** "New Property" card → "Add Source" → popover with tabs **Property · Hubs · Tools** | Under Tools, **checkbox rows with brand logos**: Gmail ✓, Atlassian Confluence, Dropbox, Google Drive, Slack — check on select |
| **mg-17** | 12s | **Sphere graph.** 5 **glossy 3-D gradient sphere nodes** (blue/magenta/red/cyan/orange) | Nodes scatter → grow → **edges draw** into a full pentagon/star; soft shadows, residual float |
| **mg-18** | 8s | **Sphere burst** (mg-17 sibling) | nodes bloom out from centre, connect |
| **mg-19** | 8s | **Orbit marquee.** Source-type labels (`@ Emails`, `Files`, `Data`, `Documents`, `Paper Docs`, `Calls`, `Deals`, `People`) with icons | text labels **orbit a centre**, curving along the ring, continuous loop |
| **mg-20** | 8s | Orbit variant | rotating label ring |
| **mg-21** | 3s | **Comparison bars.** 4 bars: Hyperscaler `70-80%`, LLM's `80-95%`, RPA & IDP `80-99%`, **V7 Go `95-99%` (accent, tallest)** | bars with a lighter "range" cap; the **accent hero arrives tallest**; vertical labels inside bars |
| **mg-22** | 9s | **Use-case orbit carousel.** ~13 glossy dot-nodes each labelled (Insurance claims automation, Portfolio management, Financial statement analysis, AI contract review, 10-Q report analysis…) | nodes on a **large rotating ring**, labels curving along the arc, slow continuous rotation |
| **mg-23** | 11s | **Agent "Answer" config card.** Type=Text, Tool=`o4 Mini`, **Reasoning effort segmented** (highlight slides), AI Citations toggle, Inputs | prompt **"Calculate the `[Interest Rate]` by searching `[Guidelines]`"** types in with **blue @-mention pills** |

**Recurring vocabulary across the set:** window chrome · `Thinking…` shimmer→resolve ·
coloured status pills · dark-glass config popovers · brand-logo dropdowns · segmented
reasoning control · @-mention prompt type-in · model pickers · source pickers with
tabbed checkboxes · logo clouds · force-directed & sphere graphs · pipeline cards with
ticking checklists · document-thumbnail grids · orbit carousels · comparison bars ·
count-ups · a narrating cursor · ambient radial glow.

---

## 3 · Global visual language (make every graphic look like one system)

Even though each graphic is built self-contained, they must look like one product.
Use these exact values. Copy the snippets.

### 3.1 Surfaces
- **Light UI (default).** Panel `#ffffff`; app canvas `#f7f6f5`; banding `#faf9f8`;
  hairline borders `#e8e6e4` (`1px`); text `#1b1815`; muted text `rgba(3,3,2,.5)`.
  Filenames & IDs in **IBM Plex Mono**. This is the default for tables, panels,
  pickers, cards.
- **Dark glass (overlays / focused config).** `rgba(20,20,24,.86)` +
  `backdrop-filter: blur(14px)`; borders `rgba(255,255,255,.10)`; text
  `rgba(255,255,255,.92)`; soft outer shadow `0 24px 60px rgba(0,0,0,.45)`.
- **Radii.** Panels `12–14px`; cards `10px`; pills `999px`; inputs `8px`; chips `6px`.
- **Shadow.** Panels `0 10px 30px rgba(20,20,40,.10)`; popovers
  `0 18px 50px rgba(20,20,40,.18)`.

### 3.2 Accent & status (rationed)
```css
/* accent — the ONE winning/active/live thing. Use it once per graphic, maybe twice. */
--accent:#5b9bd5; --accent-rgb:91,155,213;
--accent-tint:rgba(91,155,213,.12);   /* selected row / hero fill */
--accent-ink:#3f7fb8;                  /* accent text on tint */

/* semantic status — small fixed set, never a rainbow */
--ok-bg:rgba(47,157,106,.14);   --ok-fg:#2f9d6a;   /* On Track, No Conflict, Built, up */
--warn-bg:rgba(184,132,47,.16); --warn-fg:#b8842f; /* Needs Review, pending, awaiting */
--bad-bg:rgba(200,68,68,.14);   --bad-fg:#c44;     /* Conflict, Action Required, down */
--think:#6d5ef0;                /* the "Thinking…" shimmer/dot (a calm violet) */
```

### 3.3 Window chrome (for any windowed-UI graphic)
A top bar with: left = breadcrumb (`Home › AI Due Diligence Agent`, `›` in muted);
centre/left = tabs (`Build` active pill · `Review` · `Workflow`); right = ghost
buttons `Export` and a solid dark `Share`. Optional 3 traffic-light dots.
Column-header row below: muted `10px` mono/inter labels with tiny leading icons, a
left checkbox + row-number gutter.

### 3.4 Status pill (canonical)
```css
.pill{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 9px;
  border-radius:999px;font:500 11px/1 'Inter',sans-serif;white-space:nowrap}
.pill--ok  {background:var(--ok-bg);color:var(--ok-fg)}
.pill--warn{background:var(--warn-bg);color:var(--warn-fg)}
.pill--bad {background:var(--bad-bg);color:var(--bad-fg)}
.pill--live{background:var(--accent-tint);color:var(--accent-ink)}
.pill--live::before{content:"";width:6px;height:6px;border-radius:50%;
  background:var(--accent);animation:mgPulse 1.4s ease-in-out infinite}
```

### 3.5 The "Thinking…" shimmer → resolve (the signature move — memorise this)
```css
/* a cell that shows a moving shimmer, then cross-fades to its resolved value */
.cell{position:relative}
.cell .think{display:inline-block;color:transparent;border-radius:5px;
  background:linear-gradient(100deg,#efeef6 30%,#e2dff5 50%,#efeef6 70%) 0/200% 100%;
  animation:mgShimmer 1.15s linear infinite}
.cell .val{opacity:0}                                   /* resolved value, hidden */
.mg.is-visible .cell.resolved .think{opacity:0;transition:opacity .18s}
.mg.is-visible .cell.resolved .val {opacity:1;transition:opacity .22s .06s}
@keyframes mgShimmer{to{background-position:-200% 0}}
@keyframes mgPulse{0%,100%{opacity:1}50%{opacity:.35}}
```
Resolve rows **staggered top-to-bottom** via `--i` and
`transition-delay: calc(var(--i)*.14s)` (or toggle a `.resolved` class per row from a
CSS-timed cascade). The **rest state** (all resolved) must read as a clean, finished
table — that frozen frame is what most viewers see.

### 3.6 Ambient glow & cursor
```css
.mg-glow{position:absolute;inset:0;z-index:0;pointer-events:none;
  background:radial-gradient(60% 55% at 50% 78%,rgba(var(--accent-rgb),.20),transparent 70%);
  animation:mgGlow 5s ease-in-out infinite}
@keyframes mgGlow{0%,100%{opacity:.55;transform:scale(1)}50%{opacity:.9;transform:scale(1.06)}}
```
The **cursor** is a small SVG arrow (or hand) absolutely positioned, moved through
waypoints with a keyframed `translate`, scaling to `.9` + a ripple on "click" beats.
It narrates: motion should *follow* the cursor to the thing that then changes.

### 3.7 Brand logos
Reuse `/assets/logos/*.svg` (colourful, no background) for integration rows, dropdown
options, node avatars, marquees. Available include: stripe, github, jira, zendesk,
amplitude, slack, notion, google-meet (confirm the file exists before referencing;
fall back to a coloured monogram chip if not).

---

## 4 · Motion primitive library

Each is a reusable behaviour. Build them with CSS keyframes gated on `.mg.is-visible`
(see §7). Ranked by how often the references use them.

| Primitive | Behaviour | Build note |
|---|---|---|
| **thinking-resolve** ★ | shimmer cell → coloured value, staggered | §3.5; the single most important move |
| **row-populate** ★ | table/list rows stream in top→bottom | each row `opacity:0;translateY(6px)` → `1/0`, `--i*60–80ms` delay |
| **cursor-move** ★ | arrow glides between targets, clicks | keyframed `translate` through waypoints, `ease-in-out`; scale .9 + ripple on click |
| **dropdown-open** | menu scales-and-fades from its trigger | `transform-origin` at trigger; `opacity 0→1, scale(.96)→1` in `150ms`; rows cascade `40–60ms` |
| **value-swap** | a field's value flips (e.g. Select → Bloomberg logo) | cross-fade + `scale(.9→1)` over `160ms` |
| **segmented-slide** | pill highlight slides Off↔Low↔Mid↔High | move a highlight `<span>` with `transform` `ease`; the chosen label darkens |
| **type-in (@-mention)** | prompt types char-by-char, `@x` pops to a pill | `[data-type]` runtime (§7); or CSS `steps()` width reveal; mention = inline blue pill |
| **count-up** | number animates to value | `[data-count]` runtime; monospace width to avoid reflow |
| **status-flip** | neutral "Thinking" pill → coloured status | cross-fade + `scale(.9→1)`; pick from the semantic set |
| **checklist-tick** | steps tick off one by one | rows reveal staggered; a check-circle `scale(0→1)` pops per step |
| **edge-draw** | graph edges stroke into existence | `<path>`/`<line>` with `stroke-dasharray:--len; stroke-dashoffset:--len` → `0` |
| **node-scatter-settle** | nodes fly to layout, gently float | `scale/opacity` in with spring; slow residual `translate` float loop |
| **bar-grow** | comparison bars rise staggered | `scaleY(0→1)` `transform-origin:bottom`, `500ms`, `80–120ms` stagger; hero = accent, tallest, arrives last |
| **card-fan** | doc/slide thumbnails fan into a grid | `translate/rotate` from a stack point, `ease-out` slight overshoot settle |
| **marquee-scroll** | logos/chips scroll, seamless loop | duplicate the track, `translateX(0→-50%)` `linear infinite`, edge-fade mask, `20–40px/s` |
| **orbit** | labels revolve on a ring, text curves | position on a circle, animate the group's `rotate` `linear infinite`; counter-rotate labels to keep upright *or* let them curve |
| **blur-to-sharp** | content resolves from blur | `filter:blur(10px)→0` + `scale(.97→1)` + opacity, `280ms` |
| **glow-breathe / spinner** | ambient loops | §3.6; spinner `rotate 360deg` `.9s linear infinite` |

---

## 5 · Timing & easing

- **Tokens.** `--mg-ease-out: cubic-bezier(.22,.61,.36,1)` (entrances);
  `--mg-spring: cubic-bezier(.34,1.4,.5,1)` (physics settles); `linear`
  (marquee/orbit/spinner/glow); `ease-in-out` (cursor).
- **Cadences (from the refs).** dropdown/popover `~150ms` · value-swap `~160ms` ·
  blur-to-sharp `280–350ms` · row stagger `60–80ms` apart · thinking shimmer `~1.15s`
  loop · type-in `35–55ms/char` · count-up `1200–1400ms` · bar rise `~500ms`
  (`80–120ms` stagger) · spinner `.9s/turn` · marquee `20–40px/s` · cursor hop
  `~220ms` · glow/orbit `4–6s`.
- **Whole-graphic script.** A build runs **once** over `~3–6s` (short slots) up to
  `~8–12s` (hero slots): **assemble → resolve → settle**, then holds. Only true loops
  (marquee, orbit, spinner, glow, a still cell's shimmer) keep going.
- **Rest state is the product.** The frozen final frame must be a clean, legible,
  finished UI. Design it first; then animate *into* it.

---

## 6 · Composition archetypes (map a slot → a build)

Pick the archetype whose *action* is the section's meaning. Each lists its reference
clips, its structure, and a **minimum density** you must hit.

1. **Self-building table** (mg-04, mg-08). Windowed panel + chrome + ≥4 columns,
   **≥8 rows** of real filenames; cells `Thinking…`→resolve to coloured pills /
   companies / money, staggered. *The signature graphic.*
2. **Agent config panel** (mg-01, mg-15, mg-23). A light or dark-glass card with
   **≥4 controls**: a dropdown that opens (real logos/models) + value-swap, a
   **segmented reasoning control** (Off/Low/Mid/High) with a sliding highlight, a
   toggle, and a **prompt that types in** with @-mention pills. Optional faint table
   behind.
3. **Graph draws itself** (mg-06, mg-17, mg-22). **≥6 nodes** — either circular
   brand-logo avatars with labels + metadata (mg-06) or glossy gradient spheres
   (mg-17) — scatter in, **edges stroke-draw**, one accent hub/selected node, a detail
   tag. Optional labelled edges.
4. **Pipeline / evidence travels** (mg-07). Source card → arrow → Agent card → arrow →
   Destination card, with a **checklist of ≥4 items ticking** and a status flipping to
   "done / all actions triggered". Ambient glow behind.
5. **Reasoning stream** (implied by mg-04's cascade). A vertical stage list (`R0…R11`
   / phase names), **≥6 rows**: several `done`, one `live` (pulsing accent dot / mini
   spinner), one `next` (muted). Rows resolve top-to-bottom.
6. **Counter / receipt** (mg-08 report). KPI numbers **count up** beside mono
   source/recipe lines. Use ≥3 tiles or ≥3 metric rows.
7. **Comparison bars** (mg-21). ≥4 bars grow staggered; the **Atmos/accent bar arrives
   tallest**; category labels below, value labels above, vertical labels inside.
8. **Integration cloud / marquee** (mg-07 header, mg-03). Rows of **real colourful
   logos** grouped by category, or a seamless scrolling marquee, edge-faded. ≥12 logos.
9. **Orbit carousel** (mg-19, mg-22). Use-case / source labels **orbit a centre ring**,
   ≥8 labels, continuous rotation.
10. **Export / doc grid** (mg-02, mg-05). A frosted menu (Download PDF/PPTX, Save on
    Drive/SharePoint with real icons) and/or a **grid of document-page thumbnails**
    that fan in, each showing real mini-content.
11. **Picker with tabs + checkboxes** (mg-16, mg-09). A popover with tabs
    (Property/Hubs/Tools) and **checkbox rows with brand logos** checking on select;
    plus a search field.
12. **Merge / resolve** (entity resolution). ≥5 messy variant chips converge with a
    downward arrow into **one** resolved canonical entity.
13. **Security micro-interaction** (small slots). A single crisp line-drawn glyph
    (shield/lock/db) that **stroke-draws** in with one accent detail (a check pops, a
    seam seals). Keep the quartet visually consistent.

---

## 7 · The technical contract (how it plugs into the site)

Every graphic **must** obey this so it renders, animates, and degrades correctly, and
so I can integrate 18 of them without conflicts.

**Container & runtime.**
- The graphic root is `<div class="mg [your-namespace]" data-mg aria-label="…">`.
  `initMotion.ts` (already wired globally) adds **`.is-visible`** when the graphic
  scrolls into view (threshold .25). **All build animations must be gated on
  `.mg.is-visible …`** so they play on scroll-in, not on load.
- **Loops** (marquee/orbit/spinner/glow) may run always (no gate needed).
- **Runtime hooks you can use for free:** an element with `data-count="42"`
  (optional `data-suffix`, `data-prefix`, `data-dur`) animates a count-up; an element
  with `data-type="…"` (optional `data-speed`) types text with a caret. Everything
  else you drive with pure CSS keyframe timelines gated on `.is-visible`.

**Slot & sizing.**
- Your fragment **replaces the entire `.vph…` slot element** for its `data-slot`. Own
  the whole slot, edge to edge — do **not** float a small card on a photo. Match the
  slot's aspect. Three shapes exist: **square (1:1)** (most slots), **wide (16:9)**
  (full-width windows/graphs — use the width for multi-column UIs), and **portrait
  (4:5)** (tall slots — stack the UI vertically: a vertical rail, a reasoning stream,
  a fanned card stack, a tall config panel; fill the height, do not letterbox a
  square graphic inside it). The shape is given to you per slot.
- Size with `%`, `clamp()`, container units (`cqw`/`cqh`), `aspect-ratio`; set
  `overflow:hidden`; use `container-type:inline-size` on the frame so text scales with
  the slot. It must look right from ~280px up to ~1100px wide.

**Styling & namespacing.**
- **Self-contained CSS**, prefixed with a unique namespace per graphic (e.g.
  `.mgt-…` for the table, `.mgcfg-…` for config). Do not reuse another graphic's class
  names. Duplicating a keyframe (shimmer, glow) across graphics is fine.
- Use the **site tokens** (`var(--accent)`, `var(--accent-rgb)`) and the §3 values.
  Fonts: `'Inter'` for UI, `'IBM Plex Mono'` for filenames/IDs, `'Instrument Serif'`
  only if the design calls for a serif title inside a mock.
- Colours: **blue accent, rationed**; status only from the semantic set. Never a
  rainbow of UI accents (brand *logos* may be colourful).

**Accessibility & performance.**
- The graphic is decorative: `aria-hidden="true"` on the moving guts, a concise
  `aria-label` on the root describing what it depicts. The cursor is `aria-hidden`.
- Animate only `transform`, `opacity`, `filter`, `background-position`,
  `stroke-dashoffset`. No layout thrash. Cap node/particle counts (≤ ~24).
- **`prefers-reduced-motion`: show the settled final state, no motion.** Provide a
  media query that snaps your build to its end frame (opacity 1, transforms none,
  shimmer off, count/type show final) and disables loops. `initMotion` also adds
  `.mg-static` under reduced-motion — you may hang your reset off `.mg-static` or off
  the media query directly.

**Deliverable per agent.** Return a JSON object:
`{ slot, markup (the full replacement HTML fragment), css (the namespaced stylesheet),
notes (any asset it expects, e.g. a logo filename) }`. No `<style>` tags inside the
markup — CSS goes in the `css` field.

---

## 8 · Homepage slot briefs (one agent per slot)

18 slots, each keyed by `data-slot` in `src/pages/home/home.markup.html`. Each brief
gives the section meaning, the archetype, the **real data to use**, and the shape.
Match the graphic's data to the section's real copy.

| `data-slot` | Section | Shape | Archetype | Real data to render |
|---|---|---|---|---|
| `home-problem` | §2 The problem | wide | **Split-screen resolve**: several disconnected mini-dashboards on the left dissolve/collapse into **one connected graph** on the right, a single path lighting up | 8 tiny disparate dashboard tiles → one graph where `commit → error → failed charge` lights the accent path (Sentry→GitHub→Stripe) |
| `home-connect` | §3.01 Connect | square | **Integration cloud** (mg-07 header): real logos settling into a grid/graph, a "connected" tick | stripe, github, jira, zendesk, amplitude, slack + "+12", ending on a green **`connected`** pill |
| `home-ask` | §3.02 Ask | square | **Agent ask / prompt type-in** (mg-23): a question types into an ask box, a cited answer line streams under it | types `Why did activation drop this month?` → a one-line answer with an accent citation chip `[Signal #a7f3]` |
| `home-act` | §3.03 Act | square | **Pipeline** (mg-07 compact): Plan → Shipped → Outcome cards with a checklist ticking | `Plan (IN-42)` → `Shipped: PR #218 merged` → `Outcome: +4.2% activation`; 3 checks tick |
| `home-signal` | §4 Signal | square | **Thinking-resolve rows** (mg-04 compact): raw source rows resolve into graded signals | `Jira PROJ-241` · `Stripe ch_1P…` · `Slack #onboarding` each `Thinking…` → **`signal · scored`** ok pill + a dedupe/confidence tag |
| `home-entity` | §4 Entity | square | **Merge / resolve**: 5 messy variant chips converge to one canonical entity | `Acme`, `ACME`, `acme.co`, `Acme Inc`, `Acme Corp.` → **`Acme Corp`** with `entity · 5 mentions` tag |
| `home-topic` | §4 Topic | square | **Tree draws itself**: an umbrella topic branches to ML-found subtopics with edge-draw | `Onboarding` → `InviteValidationError`, `InviteRate`, `LatencySpike`; small `ML-discovered` tag, node counts |
| `home-graph` | §4 Graph Explorer | wide | **Force-directed knowledge graph** (mg-06 / mg-17), dark surface, one node selected + a **detail panel** | ~10 nodes (entities/signals/topics) with brand-avatar or type colours; select `v2.2.1`; detail panel lists inbound signals `sentry · github · stripe`; edges labelled |
| `home-reason` | §5 Investigator | square | **Reasoning stream**: 11-stage engine, rows resolve done→live→next | `R0 Decompose` … `R6 Weigh · node-jury` (done), `R8 Debate · PM vs Engineer` (**live**, pulsing accent dot), `R11 Write cited Case file` (next) |
| `home-spine` | §6 Five-phase spine | wide | **Phase rail + initiative card**: 5-phase horizontal rail with an active phase, beside a mini Case-file card | `Identify → Validate → Decide (active) → Act → Measure`; IDs `IN-42`, `IN-42-H1`, `IN-42-S1`; card shows the initiative title + owner |
| `home-surfaces` | §7 Surfaces converge | wide | **Convergence graph** (mg-06 flavour): 4 surface cards route into one Initiative hub | `Pages`, `Live Chat`, `Virtual Meet`, `Tickets` (with their replace-logos) → edges draw into `Initiative IN-42` accent hub |
| `home-sec-isolation` | §10 Security | square | **Security micro-interaction**: two DB cylinders seal apart with an accent seam | line-drawn paired databases + a sealing accent divider; tag `workspace isolation` |
| `home-sec-encryption` | §10 Security | square | **Security micro-interaction**: a padlock draws, an accent lock-dot pops | line-drawn lock; tag `AES-256-GCM · Argon2id` |
| `home-sec-signin` | §10 Security | square | **Security micro-interaction**: a shield draws, an accent check strokes in | line-drawn shield + check; tag `OAuth2 · PKCE · OIDC` |
| `home-sec-roles` | §10 Security | square | **Security micro-interaction**: audit-log lines stream, an accent role-dot pops | 4 log lines draw in + a role node; tag `5 roles · immutable audit` |
| `home-kpi` | §11 Dashboard | square | **Counter strip** (count-up): a KPI tile row + a tiny sparkline/health bar | tiles `42 Open`, `11 Shipped`, `98% Sync` count up; a small sync-health bar fills |
| `home-launches` | §11 Launches | square | **Outcomes list** (thinking-resolve): metric rows resolve up/down/awaiting | `Activation rate +4.2%` (ok/up), `Invite errors −56` (ok/down), `Invite rate awaiting` (warn) with owners |
| `home-reports` | §11 Reports | square | **Report doc + comparison bars** (mg-05 + mg-21): a mini report page assembles with heading lines + a bar chart, hero bar accent | title lines stream, a 5-bar chart grows with the accent hero tallest; a `Report · synthesized` tag |

> The **security quartet** (`home-sec-*`) must be built as a matched set — same stroke
> weight, same canvas, same draw timing — so the row reads as one family.

---

## 9 · Pre-ship checklist (every box must be true)

- [ ] **It is a real, dense product UI** — clears every ✅ in §1. Paused on any frame,
      it looks like a real screenshot, not a diagram.
- [ ] Uses **real data** matching the section's copy (filenames, companies, IDs,
      money, model/tool names).
- [ ] Has the right **chrome** for its archetype (window bar / column headers / card
      header / detail panel).
- [ ] Executes its **signature move** (thinking→resolve, edge-draw, type-in, bars,
      etc.) with correct §5 timing; **assemble → resolve → settle**, then holds/loops.
- [ ] The **rest frame** is a clean, finished, legible UI.
- [ ] **Blue accent, rationed** (≤ ~2 uses); status only from the semantic set; brand
      logos may be colourful.
- [ ] A **cursor** narrates any click/hover/type sequence where apt; loops run at
      constant velocity; soft ambient glow present.
- [ ] **Fits the slot** shape, `overflow:hidden`, scales `%`/`clamp`/`cqw` from ~280px
      to ~1100px. Fully replaces the `.vph` slot, edge to edge.
- [ ] Build animations **gated on `.mg.is-visible`**; loops fine to run always.
- [ ] Animates only transform/opacity/filter/background-position/stroke-dashoffset;
      ≤ ~24 nodes; no layout thrash.
- [ ] **`prefers-reduced-motion`** shows the settled final state, motion off.
- [ ] CSS **namespaced**, self-contained, token-driven; `aria-hidden` guts +
      describing `aria-label`; cursor `aria-hidden`.

**Source of truth:** the 23 reference recordings in `Motion Graphics Inspiration/`.
When in doubt, go denser, more real, more finished — like the references, never like a
placeholder.
