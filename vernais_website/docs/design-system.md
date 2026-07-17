# Vernais Design System

> **⚠️ Accent color correction (read first).** This document was written around a
> **blaze orange `#ff6300`** accent, but the live site ships a **blue** accent.
> Everywhere this doc says orange / `#ff6300`, use blue instead:
> `#3f7fb8` (accent text on light), `#a7d0ef` (accent text on dark), `#5b9bd5`
> (accent fills). The rest of the system (dual-mode dark-frames-light, serif
> voice, hairline grid, round pills, restrained motion) still holds. Product is
> **Vernais**; company is **Atmosphor**. See [CLAUDE.md](../CLAUDE.md).

## Design DNA / North Star

Atmos is a **dual-mode editorial SaaS** aesthetic: cinematic dark sections (pure `#000`, near-blacks `#050505`–`#0e0e0e`) frame the narrative — hero, header, social proof, context, CTA, footer — while product, feature, and trust sections run light (page `#fff`, warm off-white surface `#f7f6f5`). A single warm accent, **blaze orange `#ff6300`**, is the only color that ever competes with black and white, and it is spent sparingly — a logo dot, an active tab, a quote mark, a citation. The typographic signature is **serif-forward and editorial**: a serif display face (Instrument Serif, with Cormorant Garamond reserved for the one hero H1) carries nearly every headline, stat number, and pull-quote at weight 300–400 with tight negative letter-spacing, while Inter handles all functional UI and IBM Plex Mono is reserved for technical IDs and codes. Structure reads as a **1px hairline-framed grid** — sharp-cornered editorial cells bounded by warm-tinted rules — punctuated by fully-round `160px` pills for every button. Motion is restrained and confident: two shared easing curves, subtle rise-and-reveal entrances, and marquees that pause on hover — never bounce for its own sake.

**The 7 principles that make it feel like Atmos:**

1. **Dual-mode, dark-frames-light.** Dark sections carry story and emotion; light sections carry product and proof. Never mix the two moods within one section.
2. **One warm accent, rationed.** `#ff6300` is a spotlight, not a fill. If more than a few small marks per section are orange, back off.
3. **Serif is the voice; sans is the plumbing.** Anything large, editorial, or emotional is Instrument Serif at weight 400 with `-.02em`. Everything functional is Inter.
4. **The hairline grid is the skeleton.** Editorial content lives in `1px solid #e8e6e4` framed grids with sharp corners; last row/column borders are stripped so the frame reads clean.
5. **Pills are round, cards are soft, cells are sharp.** Buttons/tags/status = `160px` radius; panels = `8–20px`; editorial grid cells = `0`.
6. **Restraint in motion.** Decelerating `--ease` for entrances, springy `--spring` only for playful toggles. Everything gated behind `prefers-reduced-motion`.
7. **Trust over hype.** Copy is confident, technical, anti-hype. Every number has a receipt; nothing is invented; no exclamation points, ever.

## How to use this doc (for AI agents)

This is the **single source of truth** for building new Atmos pages and similar sites. Rules for using it:

- **Never invent tokens.** Redeclare the `:root` block from §1.1 verbatim (including `--mono` and `--sans`, which the source references but forgot to define). Reuse the exact values, class names, and snippets given here.
- **Preserve the class-name vocabulary.** The real class names (`.sec-kicker`, `.plat-card`, `.wf-tab`, `.ddq-pill`, `.faq-item`, etc.) are load-bearing — the CSS and JS behaviors are keyed to them. Extend by analogy, don't rename.
- **Build sections, not pages.** A page is an ordered stack of section blocks (§7 recipe). Pick the section pattern that matches your content type from the §7 decision matrix, then fill its copy slots per §6.
- **Copy-paste the snippets.** HTML/CSS blocks throughout use real class names and are meant to be pasted and adapted.
- **Watch for the source's own inconsistencies.** The real files carry two live discrepancies documented below — the five-phase spine is named **"Identify → Validate → Decide → Act → Measure"** in the WORKFLOW section but **"Identify → Hypothesize → Build → Launch → Measure"** in the NUMBERS caption; and testimonial attributions are mostly generic role+segment but one names a real firm ("Alaris Acquisitions / CEO"). Pick one phase naming and one attribution convention and stay consistent in new work.
- **Run the §8 checklist before shipping.** It catches the on-brand mistakes agents most often make (over-using orange, wrong font, broken spacing rhythm, missing reduced-motion, un-cleared grid borders).

**This is now a multi-page system.** Sections §1–§8 document the landing page (`/`) and are the shared foundation for the whole site. **Part 9** extends the system to the three other pages added later — About (`/about`), Finance/solutions (`/finance`), and the Motion-graphic lab (`/motion-lab`) — cataloguing their new components (`ab-*`, `p2-*`, `mg-*`), the Motion Lab's distinct isometric/wireframe token set, extra Content→UI rows (§9.4, extending §7.1), and the routing + CSS-scoping architecture for adding another page (§9.5). When building a new page: read §1–§3 for foundations, pick components from §4 **and §9.1–9.3**, and consult both §7.1 and §9.4 for content→UI mapping.

**Source files this system is reverse-engineered from:** landing — `src/styles/landing.css`, `index.html`, `src/content/landingMarkup.html`, `src/landing/initLandingPage.ts`, `src/hooks/heroCanvas.raw.js`; extended pages (Part 9) — `src/styles/{about,finance,motionLab}.css`, `src/content/{about,finance,motionLab}Markup.html`, `src/motionlab/initMotionLab.ts` (raw originals in `Downloads/V7 4/`: `about.{html,css}`, `page2.{html,css}`, `motion-graphics-demo.html`, `mg/`).

---

## 1. Foundations (Tokens)

**Aesthetic.** Dual-mode editorial SaaS. Dark sections use pure `#000` and near-blacks `#050505`–`#0e0e0e`; light sections use page `#fff` and warm off-white surface `#f7f6f5`. The single warm accent is blaze orange `#ff6300` (softer interactive variants `#ff683d` / `#e85a00`). Type pairs a serif display (Instrument Serif / Cormorant Garamond, weight 300–400, tight negative letter-spacing) against Inter for UI/body, on a hairline-bordered grid (1px warm-tinted rules, near-zero border-radius on grid cells, generous `160px` pills for buttons). Motion is restrained: two shared easing curves and subtle rise/reveal transitions.

### 1.1 CSS custom properties (all defined in `:root`, `landing.css:2-11`)

| Token | Value | Role / where used |
|---|---|---|
| `--blaze-orange` | `#ff6300` | Primary warm accent — logo dot, hub dot, active marks, quote marks, `.nm-big` numbers |
| `--mine-shaft` | `#292929` | Default body text color (`body`, `landing.css:13`), most dark-on-light headings |
| `--card-bg` | `#f7f6f5` | Warm off-white surface for cards/tiles/visual frames |
| `--black` | `#000` | Pure black (defined but sections mostly use literal `#000`) |
| `--crowshead-41` | `rgba(4,3,1,0.41)` | Muted warm-black at 41% — secondary display sub-headings (`.h-line2`, `.display-sub`, `.nm-label`) |
| `--muted-41` | `rgba(4,3,1,0.41)` | Muted text tier 41% — `.muted` utility, table row numbers, labels |
| `--muted-59` | `rgba(3,3,2,0.59)` | Muted text tier 59% — body descriptions, sub-copy (most `-desc`, `-sub` text) |
| `--hairline` | `rgba(34,23,11,0.09)` | Warm-tinted 1px hairline border — card borders, dividers, UI mock borders |
| `--tag-w` | `213.75px` | Fixed left-column width for `.faq-inner` grid |
| `--container` | `1336px` | Max content width (`.container` = `min(1336px,100%)`) |
| `--ease` | `cubic-bezier(.22,.61,.36,1)` | Standard ease-out — hero rises, reveals, most transitions |
| `--spring` | `cubic-bezier(.34,1.4,.5,1)` | Overshoot/spring — `.reveal` transform, FAQ plus rotate |
| `--serif` | `"Instrument Serif",Georgia,"Times New Roman",serif` | Serif stack (alias of `--display`) |
| `--display` | `"Instrument Serif",Georgia,"Times New Roman",serif` | **Primary display/heading font** — nearly all `-h2`/`-title`/quote text |
| `--hero-display` | `"Cormorant Garamond","Martina Plantijn",Georgia,"Times New Roman",serif` | Hero H1 only (`.hero-v7__title`) |
| `--grid-line` | `#e8e6e4` | Cool-grey 1px grid lines for editorial grids (`.ben-*`, `.plat-*`, `.feat-*`, `.cmp-*`, `.ddq-*`) |

> **Referenced-but-undefined tokens** (fall back to browser defaults — treat as bugs to resolve): `--mono` (used by exactly **9** selectors — `.ben-step-num` `:261`, `.plat-pill-dot` `:314`, `.plat-stage` `:325`, `.plat-case-h` `:329`, `.plat-chip--src` `:332`, `.plat-route-tag` `:345`, `.plat-task-ai` `:372`, `.plat-gantt-lbl` `:375`, `.tr-mcard-count` `:629`; no definition — intended value is the loaded **IBM Plex Mono**, which appears literally at `landing.css:210`). `--sans` (used in `.ctx-cylinder__year` with fallback `system-ui,sans-serif`). Note `.plat-dash-lbl` (`:341`) has **no** `font-family` and is **not** a mono consumer — it is plain Inter. **When authoring new components, define `--mono:"IBM Plex Mono",ui-monospace,monospace;` and `--sans:"Inter",sans-serif;`.**

### 1.2 The `:root` block to redeclare on any new page (copy-paste)

```css
/* Core tokens to redeclare in any new page */
:root{
  --blaze-orange:#ff6300; --mine-shaft:#292929; --card-bg:#f7f6f5; --black:#000;
  --crowshead-41:rgba(4,3,1,0.41); --muted-41:rgba(4,3,1,0.41); --muted-59:rgba(3,3,2,0.59);
  --hairline:rgba(34,23,11,0.09); --grid-line:#e8e6e4;
  --container:1336px; --tag-w:213.75px;
  --ease:cubic-bezier(.22,.61,.36,1); --spring:cubic-bezier(.34,1.4,.5,1);
  --display:"Instrument Serif",Georgia,"Times New Roman",serif;
  --hero-display:"Cormorant Garamond","Martina Plantijn",Georgia,serif;
  --mono:"IBM Plex Mono",ui-monospace,monospace; /* define — used but missing in source */
  --sans:"Inter",sans-serif;                      /* define — used but missing in source */
}
```

### 1.3 Fonts (loaded in `index.html:9-12`)

Google Fonts, single stylesheet request, `display=swap`, with `<link rel="preconnect">` for both `fonts.googleapis.com` and `fonts.gstatic.com` (`index.html:7-8`):

```html
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;1,300&family=IBM+Plex+Mono:wght@400;500&family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
```

| Family | Stack | Weights | Usage |
|---|---|---|---|
| Body/UI sans (Inter) | `"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif` | 400, 500, 600 | `body` base, nav, buttons, sub-copy, form fields |
| Display serif (Instrument Serif) | `var(--display)` | 400 (default weight; axis string `ital@0;1` requests no wght, so only the default upright + italic load) | Section headings, stats, quotes, pills, marquee names |
| Hero serif (Cormorant Garamond) | `var(--hero-display)` | 300, 400 (+ 300 italic) | Hero H1 only (`clamp(40px,3.4vw,56px)`, weight 300) |
| Mono (IBM Plex Mono) | `"IBM Plex Mono"` (also intended `var(--mono)`) | 400, 500 | Code IDs, stage labels, step numbers, gantt labels |

### 1.4 Full color palette

**Backgrounds (opaque):**

| Hex | Role |
|---|---|
| `#fff` | Page background (`body`), light-section base, cards/mockups |
| `#fafaf9` / `#fafaf8` | Subtle inset panels (UI chrome, sidebars, table headers, input default `#fafaf9`) |
| `#fcfcfb` / `#faf9f8` | Faint strip/hover backgrounds |
| `#f7f6f5` (`--card-bg`) | Warm surface tiles |
| `#f0eeec` / `#f0efed` | Grey pill backgrounds (`.ddq-pill`, `.plat-pill`, `.plat-route-evi`) |
| `#000` | Pure black — announce bar, hero, CTA, footer, social bands |
| `#050505` | Integrations marquee section |
| `#070707` | Social-proof names band |
| `#0a0403` | Context/nebula section base |
| `#0a0a0a` | Workflows-operationalize dark grid; `.wf-card` |
| `#0e0e0e` | `.section-dark` |
| `#0f0f0f` | `.wf-card-vis` inner |
| `#111` | Mega-menu (dark), mobile nav dropdown |
| `#141414` / `#181818` / `#1a1a1a` | Dark file rows, annotation tags, mega-card body |

**Text tiers (light background):**

| Value | Tier |
|---|---|
| `#292929` (`--mine-shaft`) | Primary text / strong headings |
| `rgba(3,3,2,0.59)` (`--muted-59`) | Body / secondary |
| `rgba(4,3,1,0.41)` (`--muted-41` / `--crowshead-41`) | Tertiary / labels / row numbers |
| `rgba(41,41,41,0.4)` | Eyebrows/kickers (`.sec-kicker`, `.feat-eyebrow`) |
| `rgba(41,41,41,0.38)` / `.35` / `.42` / `.45` / `.55` / `.62` | Graduated micro-label tiers (mock UI text) |

**Text tiers (dark background):**

| Value | Tier |
|---|---|
| `#fff` | Primary heading/text |
| `rgba(255,255,255,.88)` | Emphasis (`<b>`, wf-step bold) |
| `rgba(255,255,255,.86)` | Testimonial quote |
| `rgba(255,255,255,.75)` | Nav links |
| `rgba(255,255,255,.62)` / `.55` / `.5` | Sub-copy, eyebrow em |
| `rgba(255,255,255,.42)` / `.38` / `.36` / `.32` | Muted labels, captions, marquee names |
| `rgba(255,255,250,.6)` | `.dim` utility + footer dim text (note: `250` not `255` blue) |
| `rgba(255,255,255,.25)` | `.cta-eyebrow .dim` — the CTA-eyebrow separator dot, overriding the global `.dim` |

**Accent variants:**

| Value | Role |
|---|---|
| `#ff6300` (`--blaze-orange`) | Base accent |
| `#ff683d` | Active tab / interactive accent (`.wf-tab.active`) |
| `#e85a00` | Accent text on tinted-orange pill backgrounds (`.atmos-ui__phase.active`, `.plat-chip` on) |
| `#ff9a5c` | Light-orange on dark (`.wf-screen-tag--orange`, dark file icons) |
| `rgba(255,99,0,.1)` / `.12` / `.15` / `.18` / `.2` / `.3` / `.45` | Orange tint fills, focus glows, hover borders |

**Status / semantic colors** (`.atmos-ui__pill--*`, `landing.css:213-216`):

| Class | Fill | Text |
|---|---|---|
| draft | `#f0efed` | `--muted-59` |
| ok (success) | `rgba(22,163,74,.1)` | `#15803d` |
| new (info) | `rgba(59,130,246,.1)` | `#1d4ed8` |
| hot (accent) | `rgba(255,99,0,.12)` | `#e85a00` |
| macOS traffic dots | `#ff5f57` / `#febc2e` / `#28c840` | — |
| wf file icons | ppt `rgba(255,120,40,.22)`, xls `rgba(34,197,94,.18)`, pdf `rgba(239,68,68,.18)` | `#ff9a5c` / `#4ade80` / `#f87171` |

> **Defined-but-not-instantiated in this page's markup:** the impact/comparison classes `.imp-table`, `.imp-head`, `.imp-row`, `.imp-res` (CSS `:567-576, :846`), plus `.ticker`, `.lg-grid`, `.lg-tile`, `.commitment-text`/`.commitment-text p` (`:660-661`), and the static `.int-grid`/`.int-card` set. They exist in `landing.css` but never appear in `landingMarkup.html`. Treat their descriptions here as reference patterns, not live components.

### 1.5 Gradients

| Selector `file:line` | Gradient |
|---|---|
| `.hero-v7::before` (`:83`) | `radial-gradient(ellipse 55% 42% at 8% 58%,rgba(255,110,40,.16),transparent 62%)` + `radial-gradient(ellipse 80% 35% at 50% 42%,rgba(255,140,50,.08),transparent 70%)` — warm ambient glow |
| `.hero-v7__vignette` (`:85`) | `radial-gradient(ellipse 82% 52% at 50% 42%,transparent 0%,#000 76%)` + `linear-gradient(180deg,transparent 58%,#000 100%)` — cinematic vignette |
| `.marquee` mask (`:104`) | `linear-gradient(90deg,transparent,#000 5%,#000 95%,transparent)` — edge fade mask |
| `.mega-card-visual` (`:60`) | `linear-gradient(135deg,#2a1810,#1a1a1a 50%,#1a2030)` (dark) → light `linear-gradient(135deg,#f0ebe6,#f7f6f5 50%,#eceef2)` (`:75`) |
| `.mega-card-visual::after` (`:61`) | `radial-gradient(circle at 30% 40%,rgba(255,120,40,.25),transparent 60%)` (dark) → `rgba(255,99,0,.18)` (light, `:76`) |
| `.ctx-sec__shade` (`:507`) | `linear-gradient(180deg,rgba(6,2,1,.62)…rgba(6,2,1,.65) 100%)` (6-stop) + `radial-gradient(ellipse 80% 60% at 50% 50%,transparent,rgba(6,2,1,.35))` — nebula darkening |
| `.ctx-cylinder__bracket` (`:519`) | `linear-gradient(180deg,transparent,rgba(255,255,255,.18) 15%…85%,transparent)` |
| `.bento-visual` (`:404`) | `linear-gradient(180deg,rgba(0,0,0,.02),rgba(0,0,0,.05))` |
| `.plat-vis-frame::before` (`:318`) | `radial-gradient(circle,rgba(41,41,41,.055) 1px,transparent 1px)` @ `background-size:14px 14px` — dot grid |

### 1.6 Shadows / elevation

| Value | Where |
|---|---|
| `0 32px 80px rgba(0,0,0,.5)` | Dark mega-menu (`:53`) |
| `0 24px 64px rgba(0,0,0,.1),0 4px 16px rgba(0,0,0,.06)` | Light mega-menu (`:70`) |
| `0 30px 60px rgba(0,0,0,.18)` | Workflow floating mockup (`.wf-mockup`, `:231`) |
| `0 24px 64px rgba(0,0,0,.08),0 0 0 1px var(--hairline)` | `.atmos-ui--lg` (`:236`) |
| `0 20px 60px rgba(0,0,0,.06)` | `.demo-card` (`:682`) |
| `0 12px 32px rgba(0,0,0,.08)` | `.fv-menu` export dropdown (`:432`) |
| `0 8px 32px rgba(0,0,0,.06)` | `.int-card:hover` (`:410`) |
| `0 8px 32px rgba(255,255,255,.15)` | Hero CTA hover glow (`:92`) |
| `inset 0 1px 0 rgba(255,255,255,.1)` / `.08` | Glass top-highlight (`.ctx-stat`, `.ctx-feature`, `:510/514`) |
| `0 1px 2px rgba(0,0,0,.1)` / `0 1px 0 rgba(0,0,0,.03-.04)` | Micro press-shadows on logos/pills |
| `box-shadow:0 0 0 1px #fff` | White "seam" ring used as 1px border on `.tcard`, `.v7-sec` cells |

### 1.7 Borders (widths & colors)

- **Default hairline:** `1px solid var(--hairline)` = `rgba(34,23,11,0.09)` — cards, UI mocks, chips, inputs.
- **Editorial grid lines:** `1px solid var(--grid-line)` = `#e8e6e4` — all `-grid` / `-cell` dividers.
- **Dark-section grids:** `1px solid #262626` (wf-ops), `rgba(255,255,255,.06-.14)` (footer/hero/glass borders, e.g. `.ctx-stat` border `rgba(255,255,255,.14)`).
- **Faint table row rule:** `1px solid rgba(34,23,11,.05)`.
- **Focus ring:** input focus `border-color:rgba(255,99,0,.45)` + `box-shadow:0 0 0 3px rgba(255,99,0,.1)` (`:691`).
- **Accent-tinted borders:** dashed hub ring `8px dashed #D1D0CF` (`:382`); dashed note chips `1px dashed rgba(41,41,41,.16)`.
- **Ghost button border:** `1px solid rgba(255,255,255,.22)` → hover `.4` (`:45-46`).

### 1.8 Border-radius scale

| Value | Usage |
|---|---|
| `160px` (and `33px` on `.cta-btn`) | **Pill** — all buttons, tags, chips, strip items, status pills |
| `50%` | Circles — dots, avatars, marks, icon wells, logo tiles |
| `20px` | `.demo-card` |
| `16px` | Mega-menu, `.wf-showcase`, `.bento`, `.int-card`, `.mega` |
| `14px` | `.atmos-ui`, `.int-logo` |
| `12px` | `.wf-mockup`, `.stmt-card`, `.mega-card`, mobile mega |
| `10px` | `.fv-menu`, `.int-roll-logo`, input fields |
| `8px` | `.plat-ui`, `.fv-app`, nav links, small mocks |
| `4px–7px` | Skeleton bars, mock cells, tiny icons |
| `0` (implicit) | Editorial grid cells, tiles, `.card` — sharp corners define the grid look |

### 1.9 Blur / backdrop-filter

| Value | Where |
|---|---|
| `backdrop-filter:blur(16px)` | `.topnav` glass over dark hero (`:27`) |
| `backdrop-filter:blur(28px) saturate(1.15)` | `.ctx-stat` glass card (`:510`) |
| `backdrop-filter:blur(32px) saturate(1.15)` | `.ctx-feature` glass card (`:514`) |
| `backdrop-filter:blur(5px)` | `.cta-btn` frosted pill (`:708`) |
| `filter:blur(3px)` | `.fv-blur` mock de-emphasis (`:430`) |
| `filter:brightness(0) invert(1)` | Logo images → white on dark; `invert(0)` when header scrolled |
| `filter:grayscale(1)` → `none` on hover | `.lg-tile img` logo desaturation (`:597-598`, defined but not instantiated) |

### 1.10 Opacity conventions

- Text hierarchy is expressed via **alpha in the color**, not `opacity`, except: hero staged reveals animate `opacity:0→1`; CTA headline stack uses literal `opacity:.45 / .72 / 1` across three lines (`.cta-h1.l1/.l2/.l3`, `:705-707`) for a fade-up gradient effect.
- Logos: `.hero-v7__logo-img` `opacity:.36`, `.lg-tile img` `.7`, marquee names ~`.36-.55`.
- `.reveal` starts `opacity:0;transform:translateY(24px)` → `.visible` clears both (`:753-754`).
- `.sec-kicker--accent` `opacity:.85`.

### 1.11 Z-index layering

| z-index | Element |
|---|---|
| `200` | `.site-header` (fixed, `isolation:isolate`) |
| `20` | Mobile `.topnav-center` dropdown |
| `4` | Hero content (`__main`, `__logos`) |
| `3` | Hero vignette |
| `2` | `.wf-sidebar`, `.ctx-stat-inner` |
| `1` | Hero canvas, `.wf-mockup`, `.wf-ops`, `.ctx-sec .container`, glass inner content |
| `0` | Hero `::before` glow, `.wf-panel-bg`, `.ctx-sec__bg`/`__shade` |
| `-1` | `.mega-backdrop` (click-catcher behind open mega) |

Sections that stack over/under each other set `isolation:isolate` + `transform:translateZ(0)` (header, hero, `.wf-ops`, `.wf-showcase`) to create local stacking contexts.

### 1.12 Foundational copy-paste snippets (real class names)

```html
<!-- Primary pill button (dark bg) -->
<a class="hero-v7__cta" href="#">Book a demo</a>
<!-- Ghost nav button -->
<a class="btn-nav-ghost" href="#">Sign in</a>

<!-- Editorial grid cell with eyebrow + serif title -->
<div class="feat-cell">
  <span class="feat-eyebrow">Investigate</span>
  <h3 class="feat-title">Trace every claim to its source.</h3>
  <div class="feat-visual"><!-- mock --></div>
</div>

<!-- Section head pattern -->
<div class="sec-head">
  <span class="sec-kicker sec-kicker--accent">Platform</span>
  <h2 class="display-h">Ask why.</h2>
  <p class="display-sub">Get a cited answer.</p>
</div>

<!-- Warm card surface -->
<div class="card"><!-- uses var(--card-bg) #f7f6f5 --></div>
```

---

## 2. Typography

Atmos runs on a **four-family type system** loaded from a single Google Fonts request. Two serifs carry all display/editorial weight, one sans carries everything functional, and one mono is reserved for technical/ID text. The system is heavily **serif-forward**: nearly every headline, section title, stat number, and pull-quote is set in a serif, while Inter is confined to UI, body copy, eyebrows, and small labels.

### 2.1 Fonts loaded & CSS font tokens (`landing.css:7-9`)

| Family | Weights loaded | Italics | Google axis string |
|---|---|---|---|
| **Cormorant Garamond** | 300, 400 | 300 italic (`1,300`) | `ital,wght@0,300;0,400;1,300` |
| **IBM Plex Mono** | 400, 500 | none | `wght@400;500` |
| **Instrument Serif** | 400 (default; no wght axis requested) | yes (`ital@0;1`) | `ital@0;1` |
| **Inter** | 400, 500, 600 | none | `wght@400;500;600` |

```css
--serif:"Instrument Serif",Georgia,"Times New Roman",serif;
--display:"Instrument Serif",Georgia,"Times New Roman",serif;
--hero-display:"Cormorant Garamond","Martina Plantijn",Georgia,"Times New Roman",serif;
```

- `--display` and `--serif` are **identical** → both resolve to **Instrument Serif**. `--display` is the workhorse token used by almost every heading, stat, and quote.
- `--hero-display` → **Cormorant Garamond** (private `"Martina Plantijn"` fallback will not load). Used **only** for the hero `<h1>`.
- **`--mono` and `--sans` are referenced but never defined.** `--mono` is used by exactly **9** selectors — `.ben-step-num`, `.plat-pill-dot`, `.plat-stage`, `.plat-case-h`, `.plat-chip--src`, `.plat-route-tag`, `.plat-task-ai`, `.plat-gantt-lbl`, `.tr-mcard-count` — and `--sans` by `.ctx-cylinder__year`. (`.plat-dash-lbl` has no `font-family` and is plain Inter, not a mono consumer.) Because they are undefined, they fall back to browser default monospace / sans. The intended font for `--mono` is **IBM Plex Mono** (spelled out explicitly at `landing.css:210` for `.atmos-ui__table .c-id`). **When building new pages, define `--mono` and `--sans` (see §1.2) so labels render as intended.**

### 2.2 Role rules (when to use which font)

1. **Cormorant Garamond (`--hero-display`), weight 300** — the single hero H1 only. Reserved for the biggest, most cinematic on-black statement. Do **not** reuse elsewhere.
2. **Instrument Serif (`--display` / `--serif`), weight 400** — all display headlines, section H2/H3 titles, card titles, pull-quotes, stat numbers, blockquotes, section "sub" lines, and marquee company names. Default for anything editorial or large. Italic Instrument Serif is used for single emphasized words inside small light labels (`<em>future</em>`, `<em>Atmos</em>` — `landing.css:96, 125`).
3. **Inter** — everything functional: body paragraphs, sub-copy, nav links, buttons/CTAs, form fields, eyebrows/kickers, uppercase labels, table cells, footer links, chips, badges, and the two percent stats set in Inter (`.tcard-pct`). Weights **400** (body), **500** (labels, nav, buttons, emphasis, most "medium" UI text), **600** (strong emphasis: logo brand text, table headers/`<b>`, plat-logo initials).
4. **IBM Plex Mono (`--mono`, once explicit)** — technical/ID text: record IDs, source-span chips, reasoning-stage codes (`R5`, `R7`), Gantt/label captions, small uppercase counts (`core`, `wall`, `full`), and small monospace step numbers (`01/02/03` in `.ben-step-num`). Weights 400/500. **Always uppercase or code-like tokens, never running prose.**

**Eyebrows/kickers are NOT mono** — they are Inter, weight 500, uppercase, wide positive tracking (`.sec-kicker`, `.feat-eyebrow`, `.ben-cap-eyebrow`, `.cta-eyebrow`, `.stmt-card-k`). Only genuinely technical micro-labels use mono.

### 2.3 Type scale (exact values)

Sizes are mostly fluid `clamp(min, vw, max)`. All serif headings share `letter-spacing:-.02em` and `font-weight:400` unless noted.

| Role | Selector / `file:line` | Font | Size | Weight | Tracking | Line-height | Transform | Example text |
|---|---|---|---|---|---|---|---|---|
| Hero H1 | `.hero-v7__title` `88` | Cormorant Garamond | `clamp(40px,3.4vw,56px)` | 300 | `-.03em` | 1.06 | none | "Ask why. Get a cited answer." |
| Hero eyebrow | `.hero-v7__eyebrow` `87` | Inter | 15px | 400 | `-.2px` | — | none | "The company brain for Product Managers." |
| Hero sub | `.hero-v7__sub` `89` | Inter | 17px | 400 (`b`=500) | `-.2px` | 1.58 | none | "Your 18 tools become one graph…" |
| Hero CTA | `.hero-v7__cta` `91` | Inter | 14px | 500 | — | — | none | "Start free" |
| Section title (primary) | `.ind-h2` `250`, `.ddq-h2` `279`, `.plat-h2` `306` | Instrument Serif | `clamp(36px,4.5vw,52px)` | 400 | `-.02em` | 1.08 | none | "From finding to shipped: the five-phase spine" |
| Section title (generic) | `.sec-head .display-h` `153`, `.h-line1` `168`, `.bentos-h2` `394`, `.int-h2` `407` | Instrument Serif | `clamp(32px,4vw,48px)` | 400 | `-.02em` | 1.1 | none | "Trust by design." |
| Section sub-title (muted 2nd line) | `.h-line2` `169`, `.display-sub` `154` | Instrument Serif | `clamp(28px,3.5vw,42px)` | 400 | `-.02em` | 1.12 | color `--crowshead-41` | "Every fact has a receipt." |
| Big showcase H2 | `.showcase-h` `417` | Instrument Serif | `clamp(38px,4.8vw,54px)` | 400 | `-.02em` | 1.08 | none | "One brain for every tool at scale." |
| Dark-grid H2 | `.wf-ops-h` `449` | Instrument Serif | `clamp(36px,4.5vw,52px)` | 400 | `-.02em` | 1.08 | none | "The workflows product teams operationalize first." |
| Card title (serif) | `.ddq-card-title` `286`, `.plat-card-title` `315`, `.commit-card-t` `658` | Instrument Serif | `clamp(22px,2.4vw,28px)` | 400 | `-.02em` | 1.12 | none | "Ask 'why' and get a cited answer" |
| Benefit step title | `.ben-step-title` `262` | Instrument Serif | `clamp(28px,3vw,36px)` | 400 | `-.02em` | 1.05 | none | "Connect" |
| Kicker / eyebrow | `.sec-kicker` `149`, `.feat-eyebrow` `422`, `.ben-cap-eyebrow` `269`, `.cta-eyebrow` `700` | Inter | 11px | 500 | `.14em` (`.12em` on feat/ben-cap) | — | **uppercase** | "How it works" · "Platform" |
| Body / sub copy | `.ind-sub` `251`, `.ddq-sub` `280`, `.plat-sub` `308`, `.stmt-p` `646`, `.nm-intro` `601` | Inter | 17px | 400 | `-.18px` | 26px / 1.55–1.65 | none | "Identify → Validate → Decide → Act → Measure…" |
| Card body copy | `.ddq-card-desc` `287`, `.plat-card-desc` `316` | Inter | 15px | 400 | `-.15px` | 22px | none | "One chat box, plain English…" |
| Small body | `.ben-step-desc` `264`, `.feat-title` `423`, `.cmp-list li` `297` | Inter | 14px | 400 (title=500) | `-.14px` | 20px | none | "Stripe, GitHub, Jira, Zendesk…" |
| Stat number (serif) | `.wf-stat-num` `489` | Instrument Serif | `clamp(46px,5.5vw,68px)` | 400 | `-.03em` | 1 | none | "18" |
| Stat number (Inter, tight) | `.stat-num` `580` | Inter | `clamp(44px,5vw,56px)` | 500 | `-2px` | 1 | none | "18" |
| Numbers big (Inter, orange) | `.nm-big` `605` | Inter | `clamp(36px,4vw,48px)` | 500 | none | 1 | none | "18" (color `--blaze-orange`) |
| Step numeral (mono) | `.ben-step-num` `261` (`--mono`) | (intended IBM Plex Mono) | 11px | 500 | `.08em` | — | none | "01" · "02" · "03" |
| Testimonial % (Inter) | `.tcard-pct` `542` | Inter | 40px | 500 | `-1.5px` | 1 | none | "90%" |
| Testimonial % (serif phrase) | `.tcard-pct--phrase` `543` | Instrument Serif | 22px | 400 | `-.02em` | 1.15 | none (`text-align:right;max-width:148px`) | "In hours, not weeks" |
| Testimonial label | `.tcard-label` `541` | Inter | 13.5px | 500 | `-.08px` | 1.35 | none (`max-width:155px`) | "Time to first cited answer" |
| Pull-quote (serif) | `.tq-quote` `131`, `.tcard-quote` `544` | Instrument Serif | `clamp(19px,2.2vw,24px)` / 19px | 400 | `-.02em` / `-.3px` | 1.34 / 26px | none | "Our workflows were live in days…" |
| Nav link | `.topnav-link` `36` | Inter | 13.5px | 500 | `-.14px` | — | none | "How it works" |
| Nav button (solid/ghost) | `.btn-nav-solid` `48` | Inter | 13px | 500 | — | — | none | "Book a demo" |
| Mega-menu col header | `.mega-col h4` `56` | Inter | 11px | 500 | `.06em` | — | **uppercase** | "Platform" |
| Table header | `.atmos-ui__table th` `205` | Inter | 10.5px | 600 | `.04em` | — | **uppercase** | "Artifact" |
| Mono ID | `.atmos-ui__table .c-id` `210` | **IBM Plex Mono** | 10.5px | 400 | — | — | none | "IN-42" |
| Mono stage code | `.plat-stage` `325` (`--mono`) | (intended IBM Plex Mono) | 8.5px | inherit | 0 | — | none | "R5" · "R7" |
| Mono micro-count | `.tr-mcard-count` `629`, `.plat-case-h` `329` | (intended IBM Plex Mono) | 12px / 9px | 500 / 600 | `.08em` | — | **uppercase** | "core" · "CITED CASE FILE" |
| CTA stacked H2 | `.cta-h1` `704-707` | Instrument Serif | `clamp(36–40px,5.5–6vw,60–68px)` (3 descending sizes) | 400 | `-.02em` | 1.05 | opacity .45/.72/1 | "Connect once. / Ask why. / Ship and measure." |
| Footer tagline | `.ft-tag1/2/3` `727-729` | Instrument Serif | `clamp(26–28px,3.2–3.5vw,36.3–38.9px)` | 300 / 500 / 300 | `-.4px` / `-1.2px` / `-.4px` | 40px | none | "Company brain / purpose-built / for product teams." |
| FAQ question | `.faq-q` `670` | Inter | 16px | 500 | `-.3px` | 20px | none | "What is a signal?" |
| Demo H2 | `.demo-h` `680` | Instrument Serif | `clamp(32px,3.8vw,44px)` | 400 | `-.02em` | 1.1 | none | "See Atmos on your own stack." |

### 2.4 Tracking convention

- **Serif display (Instrument/Cormorant): always negative tracking.** Standard headings `-.02em`; large/tight ones (hero, stat numbers, footer tag2, CTA) go `-.03em` to `-1.2px`.
- **Inter body/UI: slight negative in px** — typically `-.14px` to `-.2px` (nav `-.14px`, body `-.18px`). Large Inter numbers go very tight: `-1.5px` to `-2px` (`.tcard-pct`, `.stat-num`); note `.nm-big` is the exception — orange, but with **no** declared letter-spacing.
- **Uppercase labels: positive tracking** — `.06em`–`.14em` (kickers `.14em`, eyebrows `.12em`, mega headers `.06em`, table headers `.04em`).

### 2.5 Copy-paste: main heading + body

```html
<div class="sec-head">
  <p class="sec-kicker">Platform</p>
  <h2 class="plat-h2">Surfaces that replace<br><span class="muted">your tool sprawl</span></h2>
  <p class="plat-sub">The work doesn't happen in a silo anymore…</p>
</div>
```

```css
.plat-h2{
  margin:0;font-family:var(--display);   /* Instrument Serif */
  font-weight:400;font-size:clamp(36px,4.5vw,52px);
  line-height:1.08;letter-spacing:-.02em;color:var(--mine-shaft);
}
.plat-sub{                                /* Inter body */
  margin:20px 0 0;max-width:640px;font-size:17px;line-height:26px;
  letter-spacing:-.18px;color:var(--muted-59);
}
.sec-kicker{                              /* Inter uppercase eyebrow */
  display:block;margin:0 0 16px;font-size:11px;font-weight:500;
  letter-spacing:.14em;text-transform:uppercase;color:rgba(41,41,41,.4);
}
```

```css
/* Hero heading — the only Cormorant Garamond usage */
.hero-v7__title{
  font-family:var(--hero-display);
  font-weight:300;font-size:clamp(40px,3.4vw,56px);
  line-height:1.06;letter-spacing:-.03em;color:#fff;font-style:normal;
}

/* Base body (Inter), inherited everywhere unless overridden */
body{
  font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  font-size:16px;font-weight:400;color:var(--mine-shaft);
  -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;
  text-rendering:optimizeLegibility;font-feature-settings:"kern" 1,"liga" 1;
}
```

### 2.6 Rules summary for new pages

- **Headlines, section titles, card titles, quotes, stat numbers → Instrument Serif (`var(--display)`), weight 400, `letter-spacing:-.02em`, `line-height` ~1.08–1.12.** Default for anything large or editorial.
- **The hero H1 only → Cormorant Garamond (`var(--hero-display)`), weight 300, `-.03em`.** Nothing else uses Cormorant.
- **Body, sub-copy, nav, buttons, forms, footer links, badges → Inter.** Weight 400 body, 500 for labels/nav/buttons/emphasis, 600 for the strongest emphasis and table headers.
- **Eyebrows/kickers → Inter, weight 500, `text-transform:uppercase`, positive tracking `.12em`–`.14em`, ~11px, muted color.** (Not mono.)
- **IDs, source chips, reasoning-stage codes, tiny uppercase counts, and the small step numerals (`01/02/03`) → IBM Plex Mono** via the `--mono` token you must define yourself. (The `.ben-step-num` numerals are small 11px mono labels, not large serif numerals.)
- **Italics are rare:** only single emphasized words inside small light labels use italic serif (`<em>` in `.hero-v7__logos-label` and `.social-band-sec__label`).

---

## 3. Layout, Grid & Spacing

This is the layout contract. Every value is taken verbatim from `landing.css` and `landingMarkup.html`.

### 3.1 The container system

There is exactly **one** width token and **one** container class.

| Token / class | Value | Source |
|---|---|---|
| `--container` | `1336px` | `landing.css:5` |
| `.container` | `width:min(var(--container),100%); margin:0 auto; padding-left:24px; padding-right:24px` | `landing.css:16` |

Rules that follow:
- **Max content width is 1336px**, centered with `margin:0 auto`.
- **Horizontal gutter is a fixed `24px`** on both sides (never a percentage) — the single most-repeated horizontal padding value on the page.
- `.container` does **not** set vertical padding. Vertical rhythm comes entirely from the section wrapper (`.sec-pad` etc.).
- `html` has `scroll-behavior:smooth; scroll-padding-top:120px` (`landing.css:19`) so anchor jumps clear the fixed header.
- A handful of full-bleed sections (marquees, integrations roll) deliberately **omit** `.container` so tracks run edge-to-edge; their heads still get `padding:0 24px`.

```html
<!-- Standard centered content -->
<section class="sec-pad">
  <div class="container reveal">
    ... section content ...
  </div>
</section>
```

### 3.2 The spacing scale (values that actually recur)

No formal 4/8 token set, but the file consistently reuses this ladder. Prefer these values; do not invent new ones.

| Value | Where it is used |
|---|---|
| `4px` | Tightest grid gutter — card grids that read as one framed block (`.ctx-stats`, `.tcards`, `.commitment-grid`, `.stats-row`, `.nm-stack`, `.stmt-cards`; `.grid-4` uses `5px`) |
| `8px` | Bento gap, integration grid gap, mega-card small gaps, `.wf-sidebar` tab gap |
| `10–16px` | Small internal element gaps (icon+label rows, pills) |
| `20–24px` | Card interior padding baseline; `24px` = the universal horizontal gutter |
| `28–32px` | Editorial card interior padding (`.plat-card` 28px, `.cmp-col`/`.feat-cell` 32px) |
| `40px` | Marquee item horizontal padding (`.marquee__item{padding:0 40px}`) |
| `44–48px` | `sec-head` bottom margin (`48px`), block spacing |
| `56px` | `.sec-block{margin-top:56px}`, `.body-row{margin-top:56px}`, standard head→body gap |
| `60px` | `.workflow-demo{margin-top:60px}` |
| `80px` | `.sec-pad-sm` vertical padding |
| `96–104px` | Dark social bands (`96px 0 104px`, `104px 0 112px`) |
| `120px` | `.sec-pad` — the primary section vertical rhythm |

Fluid gaps use `clamp()`: `clamp(32px,5vw,64px)` (`.stmt-grid`), `clamp(32px,5vw,80px)` (`.faq-inner`), `clamp(48px,6vw,88px)` (`.demo-grid`).

### 3.3 Section vertical rhythm

Sections attach one of these padding classes (usually alongside a background class), rather than setting inline top/bottom padding.

| Class | Padding | Source |
|---|---|---|
| `.sec-pad` | `120px 0` | `landing.css:162` |
| `.sec-pad-sm` | `80px 0` | `landing.css:163` |
| `.sec-pad-hero-stmt` | `97px 0` | `landing.css:164` |
| `.bentos-sec` | `120px 0` | `landing.css:393` |
| `.commitment-sec` | `100px 0` | `landing.css:654` |
| `.showcase-sec` | `80px 0 120px` | `landing.css:416` |
| `.wf-ops` (dark) | `120px 0 80px` | `landing.css:448` |
| `.ctx-sec` (nebula) | `100px 0 100px` | `landing.css:505` |
| `.v7-prefoot` | `80px 0 96px` | `landing.css:535` |
| `.cta` | `72px 0` | `landing.css:697` |
| `.social-band-sec--names` | `80px 0` | `landing.css:121` |
| `.social-band-sec--quotes` | `96px 0 104px` | `landing.css:122` |
| `.int-marquee-sec` | `104px 0 112px` | `landing.css:135` |

Background helpers: `.section-dark{background:#0e0e0e;color:#fff}`, `.section-black{background:#000;color:#fff}` (`landing.css:160–161`). Individual sections also hardcode backgrounds (`#000`, `#050505`, `#0a0a0a`, `#0a0403`, `var(--card-bg)`=`#f7f6f5`, `#fff`).

**Rule of thumb:** default a light content section to `.sec-pad` (120px). Use `.sec-pad-sm` (80px) for tighter/secondary sections. Dark sections tend to be asymmetric (more top than bottom).

### 3.4 Grid patterns (the workhorses)

Every editorial grid shares one signature: **a 1px hairline framed grid**. The container gets `border:1px solid var(--grid-line)` (`#e8e6e4`), each cell draws `border-right` + `border-bottom` in the same color, and `:nth-child` rules strip the borders on the last column/row so the outer frame reads clean. Cells set `min-height` and `display:flex;flex-direction:column` so visuals push to the bottom with `margin-top:auto`.

| Grid | `grid-template-columns` | Gap | Cell min-height | Source |
|---|---|---|---|---|
| `.ben-steps` (how-it-works steps) | `repeat(3,1fr)` | 0 (framed) | `360px` | `:258` |
| `.ben-cap-grid` | `repeat(2,1fr)` | 0 (framed) | `380px` | `:265` |
| `.ddq-grid` | `repeat(3,1fr)` | 0 (framed) | — | `:281` |
| `.cmp-grid` (before/after) | `1fr 1fr` | 0 (framed) | — | `:292` |
| `.plat-grid` (platform surfaces) | `repeat(3,1fr)` | 0 (framed) | — | `:309` |
| `.feat-grid` (2×2 showcase) | `1fr 1fr` | 0 (framed) | `420px` cells | `:418` |
| `.wf-ops-cards` (dark, 4-up) | `repeat(4,1fr)` | 0, border `#262626` | `460px` | `:451` |
| `.wf-ops-stats` / `.wf-ops-cmp` | `repeat(3,1fr)` | 0 (framed dark) | `196px` | `:486,491` |
| `.int-grid` (defined, not instantiated) | `repeat(3,1fr)` | `8px` | `244px` | `:408` |
| `.ctx-stats` (glass) | `repeat(3,1fr)` | `4px` | `172px` | `:509` |
| `.ctx-feature` | `1fr min(42%,420px)` | 0 | `400px` | `:514` |
| `.grid-4` (security cards) | `repeat(4,1fr)` | `5px` | `404px` | `:584–585` |
| `.tcards` / `.commitment-grid` | `repeat(3,1fr)` | `4px` | `300px`/`220px` | `:538,655` |
| `.stmt-grid` | `minmax(0,1fr) minmax(0,1.05fr)` | `clamp(32px,5vw,64px)` | — | `:641` |
| `.stats-row` / `.nm-stack` | flex `gap:4px` (each child `flex:1`) | `4px` | `270px`/`300px` | `:577,602` |
| `.tr-cmp-grid` / `.tr-mon-grid` | `repeat(2,1fr)` | `4px` (mon: `column 4px / row 24px`) | `264px`/`280px` | `:615,625` |
| `.demo-grid` | `minmax(0,1fr) minmax(300px,480px)` | `clamp(48px,6vw,88px)` | — | `:678` |
| `.faq-inner` | `var(--tag-w) 1fr` (`--tag-w:213.75px`) | `clamp(32px,5vw,80px)` | — | `:664` |
| `.mega-grid` (nav dropdown) | `1fr 1fr 280px` | `32px` | — | `:55` |
| `.topnav-inner` | `1fr auto 1fr` | `16px` | height `56px` | `:29` |

**Canonical framed-grid recipe** (copy this for any new card grid):

```css
.mygrid{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--grid-line)}
.mycard{padding:28px 28px 0;display:flex;flex-direction:column;background:#fff;
        border-right:1px solid var(--grid-line);border-bottom:1px solid var(--grid-line)}
.mycard:nth-child(3n){border-right:none}
.mycard:nth-child(n+4){border-bottom:none}   /* clears bottom row (2 rows of 3) */
.myvisual{margin-top:auto;height:272px;overflow:hidden}
```

### 3.5 Horizontal-scroll (bento) pattern

The bento row is the one grid that scrolls horizontally instead of wrapping. It uses a full-bleed track with symmetric padding computed to align the first card to the container edge:

```css
.bento-scroll{margin-top:48px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;cursor:grab;
  touch-action:pan-x;
  padding:0 max(24px,calc((100% - var(--container))/2 + 24px)) 8px}   /* aligns to container gutter */
.bento-track{display:flex;gap:8px;width:max-content}
.bento{width:400px;height:560px;flex:none;background:var(--card-bg);border-radius:16px;scroll-snap-align:start}
```

The `max(24px, calc((100% - var(--container))/2 + 24px))` expression is the reusable "keep left edge aligned to the 1336px container gutter, but never less than 24px" trick (`landing.css:395`).

### 3.6 Flex vs grid usage

- **Grid** is used for: framed editorial card grids (§3.4), the fixed nav bar (`.topnav-inner:1fr auto 1fr`), mega menu, and two-column split layouts (`.stmt-grid`, `.demo-grid`, `.ctx-feature`).
- **Flex** is used for: everything internal to a card (all cards are `display:flex;flex-direction:column`), horizontal rows (`.stats-row`, `.nm-stack` with `flex:1` children + `gap:4px` — a "poor man's grid"), marquee tracks, header right cluster, footer, and CTA content.
- **Pattern to remember:** cards are flex-columns whose media element carries `margin-top:auto` to pin it to the bottom, giving all cards in a row equal visual weight regardless of copy length.

### 3.7 Section header block

Two interchangeable heading systems appear. Use `.sec-kicker` + a section-specific `h2` for most sections, or the `.title-row`/`.heading` two-line form for the dark/security sections.

```html
<div class="sec-head">                      <!-- max-width:720px; margin-bottom:48px -->
  <p class="sec-kicker">Platform</p>        <!-- 11px, .14em tracking, uppercase, rgba(41,41,41,.4) -->
  <h2 class="display-h">Heading</h2>        <!-- clamp(32px,4vw,48px) -->
  <p class="display-sub">Subheading</p>     <!-- clamp(28px,3.5vw,42px), muted -->
</div>
```

Head→content gaps are consistently `48px` (`.sec-head`, `.title-row`) or `56px` (`.ben-head`, `.plat-head`, `.ddq-hiw-head`, `.body-row`). Head copy blocks are width-capped at `640px` or `720px`.

### 3.8 Responsive behavior — every breakpoint

There are **exactly three** `@media` blocks plus a reduced-motion block. No other breakpoints exist.

**`@media(prefers-reduced-motion:reduce)`** (`:757`) — kills hero rise animations, `.reveal` transforms, and `.marquee__track` animation.

**`@media(max-width:1100px)`** (`:762`) — the "tablet" collapse:
- `.grid-4` → `repeat(2,1fr)`; `.card` height `auto;min-height:360px`.
- `.demo-grid` → `1fr`, gap `40px`.
- `.ben-steps`, `.ddq-grid` → `1fr`; cells drop `border-right`, gain `border-bottom` (last cell clears it), `min-height:0`.
- `.ben-cap-grid` → `1fr`; `.plat-grid`, `.int-grid` → `repeat(2,1fr)` with rewritten `:nth-child` border logic.
- `.atmos-ui__body` stacks column; `.atmos-ui__phases` becomes a horizontal wrapping row.
- `.ft-main` → column; `.ft-nav` full width, left-aligned, wraps.
- `.wf-ops-cards` → `repeat(2,1fr)` with 2×2 border fix-ups.
- `.ctx-stats` → `1fr`; `.ctx-feature` → `1fr` (visual moves below copy with a top border instead of left).
- `.ddq-vis-frame`/`.plat-vis-frame` heights shrink to `200px`/`248px`, margin-top `24px`.

**`@media(max-width:768px)`** (`:794`) — the "mobile" collapse:
- **Header → hamburger:** `.topnav-inner` → `1fr auto`; `.topnav-center` hidden, repositioned as an absolute dropdown panel (`background:#111`, `#fff` when scrolled) shown via `.mobile-open`; `.topnav-toggle` shown; ghost button + login hidden; `.mega` becomes static, full-width, no shadow.
- **All editorial grids → single column:** `.ben-steps,.ben-cap-grid,.cmp-grid,.plat-grid,.ddq-grid → 1fr`; borders switch to bottom-only with last-child clearing. `.int-grid,.grid-4,.tr-cmp-grid,.tr-mon-grid → 1fr`. `.stmt-grid`, `.commitment-grid`, `.demo-grid → 1fr`. `.wf-ops-cards → 1fr`, `.wf-ops-stats → 1fr`, `.wf-ops-cmp → 1fr`. `.nm-stack → column`. `.v7-prefoot .tcards → 1fr`. `.faq-inner → 1fr`.
- **Workflow showcase restructures:** `.wf-showcase` → column, `height:auto`; `.wf-sidebar` full-width horizontal wrapping row of tabs (`.wf-tab` → `22px`); `.wf-panel` fixed `height:480px`; `.wf-mockup` → `position:relative`, centered `margin:24px auto`; inner phase strip hidden.
- **Section padding compresses:** `.sec-pad,.sec-pad-sm,.bentos-sec,.commitment-sec → 60px 0`; `.showcase-sec → 60px 0 80px`; `.wf-ops → 80px 0 60px`; `.ctx-sec → 72px 0`; `.cta → 56px 0`. `.body-row` margin-top → `40px`.
- **Type shrinks:** `.hero-v7__title → clamp(36px,9vw,48px)`; various card headings step down.
- **Bento cards shrink:** `.bento → width:min(320px,85vw);height:480px`; `.bento-visual → 200px`.
- **Footer:** `.ft-nav-col → calc(50% - 8px)`; `.ft-main` column.
- **Impact/comparison table** `.imp-head` hidden, `.imp-row → 1fr` stacked (pattern defined in CSS but not instantiated in this markup).

**There is no desktop breakpoint above 1100px** — the layout centers within 1336px and lets the 24px gutters grow.

### 3.9 New-section skeleton (copy-paste)

```html
<section class="my-sec sec-pad" id="my-section">
  <div class="container reveal">
    <div class="my-head">                     <!-- cap at max-width:720px; margin-bottom:56px -->
      <p class="sec-kicker">Kicker</p>
      <h2 class="my-h2">Headline<br><span class="muted">second line</span></h2>
      <p class="my-sub">Supporting sentence.</p>
    </div>
    <div class="my-grid">                      <!-- framed: border:1px solid var(--grid-line) -->
      <article class="my-card">
        <span class="my-eyebrow">Eyebrow</span>
        <h3 class="my-card-title">Card title</h3>
        <p class="my-card-desc">Description.</p>
        <div class="my-visual" aria-hidden="true"><!-- margin-top:auto, fixed height --></div>
      </article>
      <!-- repeat cards; last col/row clears border via :nth-child -->
    </div>
  </div>
</section>
```

```css
.my-sec{background:#fff}                                   /* or var(--card-bg) / #000 / #0a0a0a */
.my-head{max-width:720px;margin-bottom:56px}
.my-grid{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--grid-line)}
.my-card{padding:28px 28px 0;display:flex;flex-direction:column;background:#fff;
         border-right:1px solid var(--grid-line);border-bottom:1px solid var(--grid-line);min-height:0}
.my-card:nth-child(3n){border-right:none}
.my-card:nth-child(n+4){border-bottom:none}
.my-visual{margin-top:28px;height:272px;overflow:hidden}
/* then add the two media queries at max-width:1100px and max-width:768px collapsing to 1fr */
```

**Load-bearing facts to never break:** container max is `1336px` with a fixed `24px` gutter; primary section rhythm is `120px` (`.sec-pad`); framed grids draw lines with `--grid-line:#e8e6e4` and clear last col/row via `:nth-child`; card children pin visuals with `margin-top:auto`; everything collapses to a single column by `768px` (with an intermediate `1100px` step for 4-up and 3-up grids).

---

## 4. Component Library

Exhaustive inventory of every distinct UI component, in DOM/appearance order. All values quoted from `landing.css` and `landingMarkup.html`. Pill/button radius is almost always `160px` (full-round). Grid-card sections share the framed-grid idiom (§3.4). A recurring accent orange used inside light UI mocks is `#e85a00`; tabs/links sometimes use `#ff683d`.

### 4.1 Announcement bar (`.announce`)

Thin black top strip, full width, above the nav inside the fixed header.

```html
<div class="announce">
  <a href="#platform">How product teams run investigations at scale</a>
  <span class="announce-sep">·</span>
  <a href="#platform">Watch video →</a>
</div>
```

| Prop | Value |
|---|---|
| Layout | `display:flex;align-items:center;justify-content:center;height:36px` |
| Background | `#000`, `border-bottom:1px solid rgba(255,255,255,.06)` |
| Link text | `font-size:12px;font-weight:500;letter-spacing:-.08px;color:rgba(255,255,255,.55)` |
| Link hover | `color:rgba(255,255,255,.85)` (`transition:color .2s`) |
| Separator | `.announce-sep{margin:0 8px;opacity:.35}` (color inherits) |

### 4.2 Sticky nav + mega-menu (`.site-header` / `.topnav` / `.mega`)

`css:22-79`. Fixed header (`position:fixed;z-index:200`). Nav is a 3-column grid (`1fr auto 1fr`), `height:56px`. TWO themes toggled by `.is-scrolled` (added by JS to `.site-header`): transparent-dark-over-hero → opaque-white-on-scroll.

```html
<div class="topnav"><div class="container topnav-inner">
  <a class="topnav-logo" href="#top"><img class="topnav-logo-img" src="…logo-nav.png"></a>
  <div class="topnav-center" id="topnavCenter">
    <div class="topnav-item" id="navProduct">
      <button class="topnav-link" aria-expanded="false" aria-haspopup="true">
        Product <svg class="topnav-chev">…</svg>
      </button>
      <div class="mega" role="menu"><div class="mega-grid">
        <div class="mega-col"><h4>Platform</h4><a href="#agents">AI Brain</a>…</div>
        <div class="mega-col"><h4>Skills</h4>…</div>
        <a class="mega-card" href="#platform">
          <div class="mega-card-visual"></div>
          <div class="mega-card-body"><div class="mega-card-text">
            <p class="mega-card-title">Introducing the five-phase spine</p>
            <p class="mega-card-sub">From signal to shipped initiative — every step cited</p>
          </div><span class="mega-card-arrow">→</span></div>
        </a>
      </div></div>
      <div class="mega-backdrop" aria-hidden="true"></div>
    </div>
    <a class="topnav-link" href="how-it-works.html">How it works</a>
    <a class="topnav-link" href="workflow.html">Workflow</a>
    <a class="topnav-link" href="pricing.html">Pricing</a>
  </div>
  <div class="topnav-right">
    <a class="topnav-login" href="#">Sign in</a>
    <a class="btn-nav-ghost" href="#platform">See a live investigation</a>
    <a class="btn-nav-solid" href="#demo">Book a demo</a>
    <button class="topnav-toggle" id="topnavToggle"><span></span><span></span><span></span></button>
  </div>
</div></div>
```

| State | `.topnav` bg | logo filter |
|---|---|---|
| Default (over hero) | `rgba(0,0,0,.4)` + `backdrop-filter:blur(16px)`, `border-bottom:1px solid rgba(255,255,255,.06)` | `filter:brightness(0) invert(1)` (white) |
| `.is-scrolled` | `rgba(255,255,255,.94)`, border → `var(--hairline)` (`transition:background .3s,border-color .3s`) | `filter:brightness(0) invert(0)` (black) |

Logo box: `.topnav-logo` `width:112px;height:24px`; `.topnav-logo-img` `height:24px;max-width:112px;object-fit:contain;object-position:left center`. Nav links `.topnav-link`: `padding:8px 14px;font-size:13.5px;font-weight:500;letter-spacing:-.14px;border-radius:8px`; default `rgba(255,255,255,.75)` → hover/open `#fff` on `rgba(255,255,255,.06)`; scrolled `rgba(41,41,41,.75)` → hover `var(--mine-shaft)` on `rgba(0,0,0,.04)`. Chevron `.topnav-chev` `width:10px;height:10px;opacity:.5`; on open `transform:rotate(180deg)` (`transition:transform .25s`).

Mega-menu `.mega` (`:53`): absolutely positioned `top:calc(100% + 8px)`, centered; `width:min(920px,calc(100vw - 48px))`; `background:#111;border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:28px 32px;box-shadow:0 32px 80px rgba(0,0,0,.5)`. Hidden `opacity:0;visibility:hidden;pointer-events:none;transform:translateX(-50%) translateY(8px)`; `.topnav-item.open .mega` → `opacity:1;visibility:visible;transform:translateX(-50%) translateY(0)` (`transition .25s`). Grid `.mega-grid` = `1fr 1fr 280px;gap:32px`. Column headers `.mega-col h4`: `font-size:11px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:rgba(255,255,255,.35)`. Column links `.mega-col a`: `font-size:14px;font-weight:500;color:rgba(255,255,255,.85)` → hover `#fff`. Promo `.mega-card`: `border-radius:12px;background:#1a1a1a;border:1px solid rgba(255,255,255,.08);min-height:200px`. Scrolled variant flips to `background:#fff`, `border-color:var(--hairline)`, softer shadow, dark text (`:70-79`). Mobile (`:810`): mega static, `display:none` unless `.topnav-item.open`.

### 4.3 Nav buttons — ghost & solid pill (`.btn-nav-ghost`, `.btn-nav-solid`)

Both `height:36px;padding:0 16px;border-radius:160px;font-size:13px;font-weight:500;white-space:nowrap`.

| Button | Background | Text | Border | Hover |
|---|---|---|---|---|
| `.btn-nav-ghost` | transparent | `#fff` (scrolled → `var(--mine-shaft)`) | `1px solid rgba(255,255,255,.22)` (scrolled → `var(--hairline)`) | `border-color:rgba(255,255,255,.4)` |
| `.btn-nav-solid` | `#fff` | `#000` | none | — |
| `.topnav-login` | — (text link) | `rgba(255,255,255,.75)` (scrolled `rgba(41,41,41,.75)`) `padding:8px 12px` | — | — |

Hamburger `.topnav-toggle` (`display:none` until ≤768px): 3× `<span>` bars `width:20px;height:2px;background:#fff` (scrolled → `var(--mine-shaft)`).

### 4.4 Hero (`.hero-v7`)

`css:82-101`. Full-viewport black cinematic hero with a `<canvas id="heroCanvas">` particle layer, a `::before` radial-orange glow, and a `.hero-v7__vignette` overlay. `min-height:100vh;padding-top:92px;background:#000;color:#fff`.

```html
<section class="hero-v7" id="top">
  <canvas class="hero-v7__canvas" id="heroCanvas"></canvas>
  <div class="hero-v7__vignette"></div>
  <div class="hero-v7__main">
    <p class="hero-v7__eyebrow">The company brain for Product Managers.</p>
    <h1 class="hero-v7__title">Ask why. Get a cited answer.</h1>
    <p class="hero-v7__sub">Your 18 tools become one graph. An AI investigator reasons over it, cites its evidence, and turns the finding into a <b>plan your team ships and measures</b>.</p>
    <a class="hero-v7__cta" href="#demo">Start free</a>
  </div>
  <div class="hero-v7__logos">…marquee…</div>
</section>
```

| Element | Key CSS |
|---|---|
| `.hero-v7__eyebrow` | `font-family:Inter;font-size:15px;font-weight:400;letter-spacing:-.2px;color:rgba(255,255,255,.62)` |
| `.hero-v7__title` (H1) | `font-family:var(--hero-display);font-weight:300;font-size:clamp(40px,3.4vw,56px);line-height:1.06;letter-spacing:-.03em;color:#fff` |
| `.hero-v7__sub` | `max-width:540px;font-size:17px;line-height:1.58;letter-spacing:-.2px;color:rgba(255,255,255,.5)`; `<b>` → `font-weight:500;color:rgba(255,255,255,.88)` |
| `.hero-v7__cta` | `height:44px;padding:0 28px;border-radius:160px;background:#fff;color:#000;font-size:14px;font-weight:500` |
| CTA hover | `transform:translateY(-1px);box-shadow:0 8px 32px rgba(255,255,255,.15)` |

Entrance animation: eyebrow/title/sub/cta start `opacity:0;transform:translateY(…)` and run `@keyframes hero-rise` with staggered delays `.12s / .24s / .38s / .52s` using `var(--ease)`. Disabled under `prefers-reduced-motion` (see §5).

### 4.5 Logo / partner marquee (`.marquee`)

Reusable infinite RTL scroller. `css:104-117`. Two identical `.marquee__group`s (second `aria-hidden`) inside `.marquee__track`, animated by `@keyframes marquee-rtl` translating `-50%`. `.marquee{overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent,#000 5%,#000 95%,transparent)}` (edge fade). `.marquee:hover .marquee__track{animation-play-state:paused}`. Speed modifiers set `--marquee-dur`: `--slow{72s}`, `--med{52s}`, `--fast{38s}`; integrations `64s`. Disabled under `prefers-reduced-motion`.

Hero-logos variant: `.hero-v7__logos` band at hero bottom, `border-top:1px solid rgba(255,255,255,.06)`, label `.hero-v7__logos-label` `font-size:14px;color:rgba(255,255,255,.38)` with an italic serif `<em>`. Each item = `<img class="hero-v7__logo-img">` (`height:22px;opacity:.36;filter:brightness(0) invert(1)`) + `<span class="marquee__name marquee__name--hero">` (`font-family:var(--display);font-size:clamp(15px,1.7vw,19px);color:rgba(255,255,255,.36)`).

### 4.6 Section kicker / eyebrow (`.sec-kicker`)

Small uppercase label above headings, used site-wide. `display:block;margin:0 0 16px;font-size:11px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:rgba(41,41,41,.4)`. Modifiers: `--accent{color:var(--blaze-orange);opacity:.85}`, `--light{color:rgba(255,255,255,.42)}`.

### 4.7 Workflow tabs + product-UI mock (`.wf-showcase`, `.atmos-ui`)

`css:222-236, 177-221`. Split panel: a left sidebar of oversized text tabs and a right panel holding a background image plus a floating fake product window.

```html
<div class="wf-showcase">
  <div class="wf-sidebar" id="indTabs">
    <button class="wf-tab active" data-tab="identify">Identify</button>
    <button class="wf-tab" data-tab="validate">Validate</button> … Decide / Act / Measure
  </div>
  <div class="wf-panel">
    <img class="wf-panel-bg" src="assets/37ed35673a346d9ad029b0a9c542a044bd857f32.png">
    <div class="wf-mockup"><div class="atmos-ui atmos-ui--lg" id="workflowUI">…</div></div>
  </div>
</div>
```

Container `.wf-showcase`: `display:flex;height:668px;border:1px solid var(--hairline);border-radius:16px;overflow:hidden;background:#fff`. Sidebar `.wf-sidebar`: `width:min(441px,34%);padding:32px;gap:12px;border-right:1px solid var(--hairline)`. Tab `.wf-tab`: `font-weight:400;font-size:28.5px;line-height:32px;letter-spacing:-.9px;color:var(--muted-41)`; hover `color:var(--mine-shaft)`; **`.active` → `color:#ff683d`**. Floating window `.wf-mockup`: absolutely placed `left:min(80px,7%);top:100px;right:24px;max-width:805px;border-radius:12px;box-shadow:0 30px 60px rgba(0,0,0,.18)`. (`wf-panel-bg` uses a content-hashed asset filename.)

**Fake product window `.atmos-ui`** (reused elsewhere): `background:#fff;border:1px solid var(--hairline);border-radius:14px;font-size:12px`. Sub-parts:
- Chrome bar `.atmos-ui__chrome` (`background:#fafaf9`) with 3 traffic-light dots `.atmos-ui__dot` (`9px` circles `#ff5f57`/`#febc2e`/`#28c840`), brand `.atmos-ui__brand` (`font-weight:600;font-size:11px`) with `.atmos-ui__brand-dot` (`6px` orange dot), breadcrumb `.atmos-ui__crumb`.
- Left phase rail `.atmos-ui__phases` (`width:132px;background:#fafaf9`); items `.atmos-ui__phase` (`padding:8px 10px;border-radius:8px;font-weight:500;color:var(--muted-59)`), active `background:rgba(255,99,0,.1);color:#e85a00`, num chip `.atmos-ui__phase-num` (`18px;border-radius:5px`, active `background:rgba(255,99,0,.2)`).
- Toolbar `.atmos-ui__toolbar` (title `font-weight:600;font-size:13px`), tab strip.
- Phase strip `.atmos-ui__strip` pills: `padding:4px 10px;border-radius:160px;font-size:10.5px`, active `.on` → `background:rgba(255,99,0,.12);color:#e85a00`.
- Table `.atmos-ui__table`: headers uppercase `font-size:10.5px;letter-spacing:.04em;color:var(--muted-41);background:#fafaf9`; ID cells monospace `"IBM Plex Mono"`. Status pills `--draft` (`#f0efed`), `--ok` (`rgba(22,163,74,.1)/#15803d`), `--new` (`rgba(59,130,246,.1)/#1d4ed8`), `--hot` (`rgba(255,99,0,.12)/#e85a00`), all `border-radius:160px;font-size:10px`. Status text is mapped to a pill class by `statusPill()` (`initLandingPage.ts:100-102`): **`--ok`** ← on-topic / high / passed / active / live / improving / cited / set / built / complete / assigned / tracking / monitoring / no drift; **`--new`** ← created / linked / promoted / surfaced / locked / links; **`--hot`** ← applied / pending / suggested / synthesized; anything else → `--draft`.

### 4.8 How-it-works step cards — Benefits editorial grid (`.ben-stack`)

`css:257-272`. Bordered container split into a 3-column numbered step row + a 2-column capability row.

```html
<div class="ben-stack">
  <div class="ben-steps">
    <div class="ben-step">
      <span class="ben-step-num">01</span>
      <h3 class="ben-step-title">Connect</h3>
      <p class="ben-step-sub">your stack once</p>
      <p class="ben-step-desc">Stripe, GitHub, Jira…</p>
      <div class="ben-vis"><div class="fv-logos">…</div></div>
    </div> …02 Ask, 03 Act…
  </div>
  <div class="ben-cap-grid">
    <div class="ben-cap"><span class="ben-cap-eyebrow">The Company Brain</span><p class="ben-cap-title">…</p><div class="ben-vis">…</div></div> …×4
  </div>
</div>
```

`.ben-stack{border:1px solid var(--grid-line)}`. `.ben-steps` = `repeat(3,1fr)` with `border-bottom` between rows; `.ben-step{padding:28px 32px 24px;min-height:360px;border-right:1px solid var(--grid-line)}` (last child no border). Number `.ben-step-num`: **monospace** `font-family:var(--mono);font-size:11px;font-weight:500;letter-spacing:.08em;color:rgba(41,41,41,.35)` — a small mono label, not a large serif numeral. Title `.ben-step-title`: serif `font-weight:400;font-size:clamp(28px,3vw,36px)`. `.ben-cap-grid`=`repeat(2,1fr)`; hairlines stripped via `:nth-child(2n)` / `:nth-child(n+3)`. Visual well `.ben-vis`: `height:200px;border-radius:6px;background:var(--card-bg);border:1px solid rgba(34,23,11,.05)`.

### 4.9 Mini "mock" visual primitives (`.fv-*`)

Reusable filler graphics dropped into `.ben-vis`, `.feat-visual`, `.plat-mock`. `css:426-445`.
- `.fv-stream` — stacked skeleton lines `.fv-line{height:10px;border-radius:4px;background:rgba(41,41,41,.08)}` in widths `.w45/.w60/.w80/.w90`; `.accent{background:rgba(255,99,0,.15)}`; `.fv-blur{filter:blur(3px);opacity:.55}`.
- `.fv-pills` — row of pills `.fv-pill{padding:5px 10px;border-radius:160px;background:#fff;border:1px solid var(--hairline);font-size:10.5px;color:var(--muted-59)}`.
- `.fv-logos` — `repeat(6,1fr)` grid of round `.fv-logo` tiles (`aspect-ratio:1;border-radius:50%;font-size:9px;font-weight:600`).
- `.fv-graph` — inline `<svg>` node/edge network (nodes `#fff` fill, `#292929`/`#ff6300` strokes).
- `.fv-menu` / `.fv-menu-item` — floating dropdown mock `width:200px;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.08)`; `.fv-apps`/`.fv-app` — `32px` rounded app squares.

### 4.10 How-it-works cards — DDQ grid (`.ddq-grid` / `.ddq-card`)

`css:281-289`. 3-column bordered grid; each card has a numbered pill, serif title, description, and a bottom-anchored image frame.

```html
<div class="ddq-grid">
  <article class="ddq-card">
    <span class="ddq-pill"><span class="ddq-pill-num">1</span>Connect</span>
    <h3 class="ddq-card-title">Connect your stack once</h3>
    <p class="ddq-card-desc">Stripe, GitHub, Jira…</p>
    <div class="ddq-vis-frame"><img src="assets/hiw/connect-card.png"></div>
  </article> …×3
</div>
```

`.ddq-grid{grid-template-columns:repeat(3,1fr);border:1px solid var(--grid-line)}`; `.ddq-card{padding:28px 28px 0;border-right:1px solid var(--grid-line)}`. Numbered pill `.ddq-pill`: `padding:4px 14px 4px 4px;border-radius:160px;background:#f0eeec;font-size:12px;font-weight:500;color:rgba(41,41,41,.55)`; `.ddq-pill-num` = `24px` white circle. Title `.ddq-card-title`: serif `clamp(22px,2.4vw,28px)`. Image frame `.ddq-vis-frame`: `height:232px;overflow:hidden`, image pinned to `bottom`. Also a dotted kicker: `.ddq-kicker` `font-size:12px;color:rgba(41,41,41,.45)` with `::before` = `6px` dark dot.

### 4.11 Before/After comparison grid (`.cmp-grid`)

`css:292-301`. Two columns; right column tinted `var(--card-bg)`, list marks flip to orange.

```html
<div class="cmp-grid">
  <div class="cmp-col"><p class="sec-kicker">Before</p><h3 class="cmp-h">…</h3>
    <ul class="cmp-list"><li><span class="cmp-mark">✕</span>…</li></ul></div>
  <div class="cmp-col"><p class="sec-kicker sec-kicker--accent">With Atmos</p><h3 class="cmp-h">…</h3>
    <ul class="cmp-list"><li><span class="cmp-mark">✓</span>…</li></ul></div>
</div>
```

`.cmp-col{padding:32px 32px 36px;border-right:1px solid var(--grid-line)}`; `:last-child{border-right:none;background:var(--card-bg)}`. Marks `.cmp-mark`: `20px` circle, `font-size:11px`; default `background:rgba(41,41,41,.06);color:var(--muted-59)`, last column `background:rgba(255,99,0,.12);color:var(--blaze-orange)`. List rows `.cmp-list li` separated by `border-top:1px solid var(--grid-line)` (first has none).

### 4.12 Platform / bento feature cards (`.plat-grid` / `.plat-card`)

`css:309-390`. 3×2 bordered grid of "Replaces X" surface cards. Each = category pill + serif title + description + a large dotted-grid visual frame with bespoke mocks.

```html
<article class="plat-card">
  <span class="plat-pill"><span class="plat-pill-dot">BI</span>Replaces BI</span>
  <h3 class="plat-card-title">AI Brain</h3>
  <p class="plat-card-desc">…</p>
  <div class="plat-vis-frame"><div class="plat-mock">…mock…</div></div>
</article>
```

Grid `.plat-grid{repeat(3,1fr);border:1px solid var(--grid-line)}`; `.plat-card{padding:28px 28px 0;border-right/-bottom:1px solid var(--grid-line)}` (cut via `:nth-child(3n)` / `:nth-child(n+4)`). Pill `.plat-pill`: like `.ddq-pill` (`background:#f0eeec;border-radius:160px`); `.plat-pill-dot` = `24px` white circle, monospace (`var(--mono)`) `font-size:8px;font-weight:600;text-transform:uppercase`. Title = serif `clamp(22px,2.4vw,28px)`. Visual frame `.plat-vis-frame`: `margin:28px -28px 0;height:272px;background:var(--card-bg);border-top:1px solid rgba(34,23,11,.05)` with a `::before` dotted texture (`radial-gradient(circle,rgba(41,41,41,.055) 1px,transparent 1px);background-size:14px 14px;opacity:.55`).

Inside-mock primitives (`.plat-*`) — a mini design kit reused per card: `.plat-ui` white rounded panels; reasoning-stream lines `.plat-stream-line` with monospace `.plat-stage` tags and states `.is-live`/`.is-dim`; source chips `.plat-chip--src` and dashed `.plat-chip--note`; doc skeleton `.plat-block-h/.plat-block-p`; DB grid `.plat-db-cell`; dashboard `.plat-dash` (`.plat-dash-lbl` labels are plain Inter, not mono); chat mock `.plat-chat`; meeting mock (`.plat-join`, `.plat-vid`, `.plat-trans-l`); Kanban `.plat-board`/`.plat-lane`/`.plat-task` (AI variant `.plat-task--ai` with mono `.plat-task-ai`); Gantt `.plat-gantt-bar` (`--dark`/`--plan`/`--ship`) with mono `.plat-gantt-lbl`; integrations hub `.plat-hub-ring` (`88px` circle, `border:8px dashed #D1D0CF`) with orange `.plat-hub-dot` and pill `.plat-hub-core`.

### 4.13 Horizontal bento scroller (`.bento-scroll` / `.bento`)

`css:393-404`. Drag-scrollable row of tall cards; JS toggles `.is-dragging`.

```html
<div class="bento-scroll" id="bentoScroll"><div class="bento-track">
  <div class="bento"><div class="bento-text"><span class="bento-eyebrow">The Company Brain</span>
    <h4 class="bento-title">Every tool, one graph</h4><p class="bento-desc">…</p></div>
    <div class="bento-visual"></div></div> …×5
</div></div>
```

`.bento-scroll{overflow-x:auto;scrollbar-width:none;cursor:grab}` (scrollbar hidden, `cursor:grabbing` when dragging). `.bento{width:400px;height:560px;background:var(--card-bg);border-radius:16px;scroll-snap-align:start}`. Eyebrow `font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:rgba(41,41,41,.4)`. Title `font-weight:500;font-size:22px;line-height:26px;letter-spacing:-.6px`. `.bento-visual{height:300px;background:linear-gradient(180deg,rgba(0,0,0,.02),rgba(0,0,0,.05))}`.

### 4.14 Showcase 2×2 feature grid (`.feat-grid` / `.feat-cell`)

`css:418-424`. Bordered 2-col grid; each cell = eyebrow + title + `.feat-visual` well reusing `.fv-*` mocks. `.feat-cell{padding:28px 32px 24px;min-height:420px;border-right/-bottom:1px solid var(--grid-line)}` (cut via `:nth-child(2n)`/`(n+3)`). `.feat-eyebrow` same style as bento eyebrow. `.feat-title{font-size:15px;font-weight:500;line-height:20px;letter-spacing:-.14px;max-width:360px}`. `.feat-visual{height:248px;border-radius:6px;background:var(--card-bg);border:1px solid rgba(34,23,11,.05)}`.

### 4.15 Integrations marquee tiles (`.int-marquee-sec` / `.int-roll-item`)

`css:135-143`. Dark full-bleed band (`background:#050505`) running the `.marquee--integrations` scroller (`--marquee-dur:64s`). Header uses `.sec-kicker--light` + serif `.int-marquee-h` (`clamp(30px,3.8vw,44px)`, `.dim` span at `rgba(255,255,255,.42)`).

```html
<div class="int-roll-item"><span class="int-roll-logo"><img src="assets/integrations/jira.svg"></span>
  <span class="int-roll-name">Jira</span></div>
```

Tile logo `.int-roll-logo`: `48px` white rounded square (`border-radius:10px;background:#fff;padding:10px;border:1px solid rgba(0,0,0,.07);box-shadow:0 1px 2px rgba(0,0,0,.1)`), inner `img` `28×28`. Name `.int-roll-name`: `font-size:14.5px;font-weight:500;color:rgba(255,255,255,.72)`. (18 connectors: Jira, Linear, GitHub, GitLab, Amplitude, Mixpanel, PostHog, Sentry, Datadog, Zendesk, Intercom, Slack, Microsoft Teams, Notion, Confluence, Figma, Google Drive, Stripe.)

A static `.int-grid` card style (`css:408-413`) also exists: 3-col grid of `.int-card` (`background:#fff;border:1px solid var(--hairline);border-radius:16px;padding:20px;min-height:244px`), hover `border-color:rgba(255,99,0,.3);box-shadow:0 8px 32px rgba(0,0,0,.06)`, with `.int-logo` `52px` rounded tile. **Defined in CSS but not instantiated in this markup.**

### 4.16 Dark workflows grid + stat & comparison cells (`.wf-ops`)

`css:448-502`. Dark section (`background:#0a0a0a`) with three sub-grids inside one `border:1px solid #262626` frame: 4 workflow cards, 3 big stats, 3 before/after comparisons.
- Workflow card `.wf-card` (`min-height:460px;background:#0a0a0a;border-right:1px solid #262626`): visual `.wf-card-vis` (`background:#0f0f0f`) with bespoke mocks — step list `.wf-steps`/`.wf-step` (CSS-triangle play `.wf-step-play::after`), signal screen `.wf-screen-row` with tag pills `.wf-screen-tag--orange` (`rgba(255,99,0,.18)/#ff9a5c`) & `--grey`, annotation overlay `.wf-annotate` (tags `.wf-ann-tag` on `#181818`), file list `.wf-file` with type badges `.wf-file-ico--ppt/--xls/--pdf` (orange/green/red). Footer `.wf-card-foot` (`border-top:1px solid #262626`): title `font-weight:500;font-size:14.5px;color:#fff`, desc `font-size:12.8px;color:rgba(255,255,255,.42)`.
- Stat cell `.wf-stat`: serif `.wf-stat-num` `clamp(46px,5.5vw,68px);color:#fff`, caption `rgba(255,255,255,.42)`. Uses `data-count` for JS count-up.
- Comparison cell `.wf-cmp`: serif title, divider `.wf-cmp-divider{height:1px;background:#262626}`, rows `.wf-cmp-row`; highlighted value `.wf-cmp-val--hi{font-size:15.5px;font-weight:500;color:#fff}` vs muted default `rgba(255,255,255,.42)`.

### 4.17 Testimonial quote marquee (`.marquee--quotes` / `.tq-item`)

`css:128-132`. Black band scrolling quote cards. `.tq-item{width:min(400px,68vw);padding:0 36px;border-right:1px solid rgba(255,255,255,.08)}`. Quote `.tq-quote`: serif `font-size:clamp(19px,2.2vw,24px);line-height:1.34;color:rgba(255,255,255,.86)`. Attribution `.tq-attr`: `font-size:12.5px;color:rgba(255,255,255,.36)`.

### 4.18 Company-name marquee (`.marquee--social-names` / `.marquee__name--co`)

Dark band (`.social-band-sec--names{background:#070707;padding:80px 0}`). Names `.marquee__name--co`: serif `font-size:clamp(17px,2vw,22px);color:rgba(255,255,255,.55)`.

### 4.19 Context "nebula glass" stat cards (`.ctx-sec`)

`css:505-532`. Dark section over a photographic nebula background (`.ctx-sec__bg` = `url(...ctx-nebula-bg.jpg)`), overlaid with a gradient shade. Contains glassmorphic panels.
- Stat panels `.ctx-stat`: `min-height:172px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);backdrop-filter:blur(28px) saturate(1.15);box-shadow:inset 0 1px 0 rgba(255,255,255,.1)`. Label `.ctx-stat-label` `rgba(255,255,255,.5)`; value `.ctx-stat-val` serif `clamp(34px,4vw,46px);letter-spacing:-.03em;color:#fff` (Unlimited / 300+ / 120+).
- Feature panel `.ctx-feature`: 2-col glass card (`background:rgba(255,255,255,.05);blur(32px)`), left copy (`.ctx-line1` `rgba(255,255,255,.58)`, `.ctx-line2` serif `clamp(28px,3.2vw,38px);letter-spacing:-.03em;color:#fff`), right an inline-SVG "cylinder of years" viz `.ctx-cylinder` with dashed ellipses and year labels.

### 4.20 Security feature cards — icon set (`.grid-4` / `.card`)

`css:584-591`. 4-col grid of tall cards, each an inline hand-drawn SVG icon over a title/body.

```html
<div class="card"><div class="card-visual"><div class="card-icon"><svg>…</svg></div></div>
  <div class="ctitle"><p class="card-h">Workspace isolation</p><p class="card-b">…</p></div></div>
```

`.card{background:var(--card-bg);height:404px}`; `.card-icon{width:120px;height:100px}` (SVGs stroke `#292929`, accent fills `#ff6300`/`rgba(255,99,0,.08)`). `.card-h{font-size:20px;line-height:22px;letter-spacing:-.525px}`; `.card-b{font-size:13.3px;line-height:16px}`.

### 4.21 Compliance / security mini-cards (`.tr-*`)

`css:615-637`. Two-up `.tr-cmp-grid` of `.tr-card` (`background:var(--card-bg);padding:24px;min-height:264px`) each with a checkmark badge `.tr-card-icon` (`40px` white circle, `1px var(--hairline)`, inline check SVG). Then a `.tr-mon-grid` of `.tr-mcard`s: title `.tr-mcard-title` (`font-size:22.9px;letter-spacing:-.66px`), a monospace tag `.tr-mcard-count` (core/wall/full), a checklist `.tr-mrow` (badge `.tr-marrow` `19px` round + `img`), and a **secondary/tertiary button** `.tr-btn`:

`.tr-btn` — outline pill: `height:36px;padding:0 16px;border:1px solid var(--hairline);border-radius:160px;font-weight:500;font-size:13.3px;color:var(--mine-shaft);background:#fff`; hover `border-color:rgba(41,41,41,.18);background:#faf9f8`.

### 4.22 Stat cards (`.stat-card`) & statement/commitment cards

`css:577-581, 640-661`. Numbers section `.stat-card{background:var(--card-bg);padding:28px 32px;min-height:270px}`; `.stat-num{font-weight:500;font-size:clamp(44px,5vw,56px);letter-spacing:-2px}` (in `.nm-sec` colored `var(--blaze-orange)`), uses `data-count` count-up. The related `.nm-big` (`clamp(36px,4vw,48px)`, `--blaze-orange`) has **no** declared letter-spacing. Statement cards `.stmt-card{background:#fff;border:1px solid var(--hairline);border-radius:12px;padding:22px 24px}` with uppercase kicker `.stmt-card-k`. Commitment cards `.commit-card{background:var(--card-bg);padding:28px 28px 32px;min-height:220px}` with serif `.commit-card-t`. (A separate `.commitment-text`/`.commitment-text p` block — `width:775px`, `clamp(20px,2.5vw,26.4px)` — is defined in CSS but not instantiated; the commitment section renders `.commit-card`s only.)

### 4.23 FAQ accordion (`.faq-item`)

`css:664-675`. Two-column layout (`.faq-inner{grid-template-columns:var(--tag-w) 1fr}`); left title, right list. JS toggles `.open` on `.faq-item`.

```html
<div class="faq-item">
  <button class="faq-qbtn"><span class="faq-q">What is a signal?</span><span class="faq-plus">+</span></button>
  <div class="faq-a"><p>A signal is one clean, deduped record…</p></div>
</div>
```

`.faq-item{border-top:1px solid var(--hairline)}`. `.faq-qbtn{width:100%;display:flex;justify-content:space-between;padding:24px 0;background:none;border:none;cursor:pointer}`. Question `.faq-q{font-weight:500;font-size:16px;letter-spacing:-.3px}`. Plus `.faq-plus{font-size:20px;color:var(--muted-59);transition:transform .3s var(--spring)}` → **open: `transform:rotate(45deg)`** (becomes ×). Answer `.faq-a{max-height:0;overflow:hidden;transition:max-height .4s var(--ease),padding .4s}`; open → `padding-bottom:20px` (JS sets `max-height`). Answer text `.faq-a p{font-size:15px;line-height:20px;color:var(--muted-59)}`.

### 4.24 Demo form (`.demo-card`)

`css:678-694`. Two-column: copy left, card form right.

```html
<div class="demo-card">
  <div class="demo-card__head">We'll tailor the walkthrough…</div>
  <form class="demo-card__body" id="demoForm">
    <p class="demo-lead">…</p>
    <div class="demo-fields">
      <label class="demo-field"><span>Work email*</span><input type="email" name="email" required placeholder="you@company.com"></label>
      … Company, question …
      <p class="demo-priv">By requesting a demo…</p>
      <button class="demo-btn" type="submit">Request my demo</button>
    </div>
  </form>
</div>
```

Card `.demo-card{background:#fff;border:1px solid var(--hairline);border-radius:20px;box-shadow:0 20px 60px rgba(0,0,0,.06)}`. Header `.demo-card__head{padding:20px 28px;background:var(--card-bg);border-bottom:1px solid var(--hairline);font-size:14px;font-weight:500}`. Field label `.demo-field span{font-size:12px;font-weight:500;letter-spacing:.02em;color:var(--muted-41)}`. Input `.demo-field input{border:1px solid var(--hairline);border-radius:10px;padding:12px 14px;font-size:15px;background:#fafaf9}`; placeholder `rgba(41,41,41,.28)`; **focus** `outline:none;border-color:rgba(255,99,0,.45);box-shadow:0 0 0 3px rgba(255,99,0,.1);background:#fff`.

**Primary form button `.demo-btn`** (dark solid pill): `height:44px;border:none;border-radius:160px;background:var(--mine-shaft);color:#fff;font-weight:500;font-size:14px;letter-spacing:-.14px`; hover `background:#1a1a1a;transform:translateY(-1px)`.

### 4.25 Pre-footer testimonial cards + security block (`.tcard`, `.v7-sec`)

`css:535-565`. Section `.v7-prefoot{background:var(--card-bg)}`.
- Testimonial `.tcard`: `background:var(--card-bg);border:1px solid #fff;box-shadow:0 0 0 1px #fff;padding:32px 32px 28px;min-height:300px`. Top row: label `.tcard-label` (`font-size:13.5px;color:var(--muted-41);max-width:155px`) + big stat `.tcard-pct` (`Inter;font-weight:500;font-size:40px;letter-spacing:-1.5px;color:var(--mine-shaft)`); phrase variant `.tcard-pct--phrase` (serif `22px;text-align:right;max-width:148px`). Quote `.tcard-quote{serif;font-size:19px;line-height:26px;color:var(--mine-shaft)}` opened by orange `.tcard-qmark{color:var(--blaze-orange);font-size:1.35em}`. Author row: `.tcard-avatar{36px;border-radius:50%}` + name/role. **Note the attribution exception:** the first two testimonial authors are generic role+segment (`Product lead / B2B commerce`, `VP Product / Series B SaaS`), but the third names a real firm — **`Alaris Acquisitions / CEO`**. New work should pick one convention and hold it.
- Security block `.v7-sec{background:#fff}`: heading `.sec-h{serif;font-size:34px}`, text link CTA `.sec-cta{font-size:13.5px;border-bottom:1px solid rgba(41,41,41,.22)}` with `::after "→"`.

**Compliance badges** `.sec-compliance` / `.sec-comp-cell`: row of `48px` white circles (`border-radius:50%;background:#fff;box-shadow:0 0 0 1px #fff`) each holding a `30×30` SVG at `opacity:.62` — ISO 27001, SOC 2, HIPAA, CCPA, GDPR (`alt` text carries the name).
**Security strip** `.v7-sec-strip` / `.v7-sec-strip-item`: horizontal equal-flex row, items divided by `border-left:1px solid var(--grid-line)`, each a `14px` lock SVG + `font-size:13px;font-weight:500;color:var(--muted-59)` label.

### 4.26 CTA band (`.cta`)

`css:697-717`. Black full-width band. Eyebrow `.cta-eyebrow{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.42)}`, whose inline separator dot `.cta-eyebrow .dim` is `rgba(255,255,255,.25)` (an override of the global `.dim`). Stacked serif headline with graded opacity: `.cta-h1.l1{clamp(40px,6vw,68px);opacity:.45}`, `.l2{opacity:.72}`, `.l3{opacity:1}`.

**CTA glass button `.cta-btn`** (distinctive avatar pill): `width:324px;padding:8px 16px 8px 8px;border-radius:33px;background:rgba(255,255,255,.06);border:1px solid rgba(242,242,242,.09);backdrop-filter:blur(5px)`. Left: overlapping avatar circles `.cta-av` (`40px;border-radius:50%;border:2px solid #000`). Text `.cta-btn-t1{color:#fff}` + `.cta-btn-t2{color:rgba(255,255,250,.6)}`. Right: circular arrow `.cta-btn-arrow{16px;background:rgba(255,255,255,.11);border-radius:50%}`.

### 4.27 Footer (`.footer`)

`css:720-748`. Black footer, four regions.

```html
<footer class="footer">
  <div class="container ft-main">
    <div class="ft-left"><a class="ft-logo"><img class="ft-logo-img"></a>
      <div class="ft-tagline"><p class="ft-tag1">Company brain</p><p class="ft-tag2">purpose-built</p><p class="ft-tag3">for product teams.</p></div>
      <a class="ft-demo-btn" href="#demo">Book a demo</a></div>
    <div class="ft-nav"><div class="ft-nav-col"><div class="ft-nav-group">
      <p class="ft-nav-title">Platform</p><a class="ft-link" href="#agents">AI Brain</a>…</div></div>…</div>
  </div>
  <div class="container ft-mid"><p class="ft-mid-text">Eighteen tools <span class="dim">→ one graph.</span></p>
    <div class="ft-chips"><span class="ft-chip" title="Stripe"><span class="ft-chip-logo" style="mask-image:url(...)"></span></span>…</div></div>
  <div class="container ft-sub"><div class="ft-sub-row"><a class="ft-legal-link">Terms</a>…</div>
    <div class="ft-sub-row ft-sub-right"><a class="ft-legal-link">LinkedIn</a>…</div></div>
</footer>
```

Layout `.ft-main{display:flex;padding:80px 0 74px}`; left col `.ft-left{width:min(428px,100%);gap:60px}`. Logo `.ft-logo-img{height:30px;filter:brightness(0) invert(1)}`. Tagline three serif lines with weights `300/500/300` and colors `#fff / rgba(255,255,250,.6) / #fff`. **Footer demo pill `.ft-demo-btn`**: `height:36px;padding:8px 16px;border-radius:160px;background:#fff;color:#292929;font-weight:500;font-size:13.8px`; hover `background:#f2f2f2`. Nav `.ft-nav{display:flex;gap:16px;justify-content:flex-end}`; columns `.ft-nav-col{width:211px;gap:32px}`; group title `.ft-nav-title{font-weight:400;font-size:16px;color:#fff}`; links `.ft-link{font-weight:500;font-size:13.3px;color:#fff}` hover `opacity:.65`. Mid strip `.ft-mid{min-height:154px;border-top:1px solid rgba(255,255,255,.08)}` with logo chips `.ft-chip{44px;background:rgba(255,255,255,.1)}` holding white masked SVG logos `.ft-chip-logo{40px;background:#fff;mask-image:url(...)}`. Sub row `.ft-sub{min-height:66px;border-top:1px solid rgba(255,255,255,.08)}`; legal links `.ft-legal-link{font-size:13.5px;color:rgba(255,255,250,.6)}` hover `#fff`.

### 4.28 Cross-cutting patterns (apply to any new component)

- **Scroll reveal:** any block with `.reveal` starts `opacity:0;transform:translateY(24px)` → visible via `.reveal.visible` using `transition:opacity .7s var(--ease),transform .7s var(--spring)`. JS adds `.visible` on intersection. Disabled under `prefers-reduced-motion`.
- **Pill radius:** all pills/buttons `border-radius:160px` except the CTA glass button (`33px`) and card/panel corners (`8–20px`).
- **Grid-card border idiom:** wrap in `border:1px solid var(--grid-line)`, give children `border-right`/`border-bottom:1px solid var(--grid-line)`, remove trailing borders with `:nth-child(Nn)` / `:nth-child(n+N)`, collapse to single-column at ≤1100px and ≤768px. (The `.imp-head`→`.imp-row` collapse variant is defined in CSS but not instantiated in this page.)
- **Three button families:** solid-light pill (`background:#fff;color:#000` — hero CTA / `.btn-nav-solid` / `.ft-demo-btn`), solid-dark pill (`background:var(--mine-shaft);color:#fff` — `.demo-btn`), outline pill (`border:1px solid var(--hairline);background:#fff` — `.tr-btn` / `.btn-nav-ghost`). All `height:36–44px`, `font-weight:500`, `font-size:13–14px`.
- **Big headings** use `var(--display)` (Instrument Serif) `font-weight:400` at `clamp(...)` sizes with `letter-spacing:-.02em`; the hero H1 alone uses `var(--hero-display)` (Cormorant Garamond) `font-weight:300`.
- **Timing:** hovers `.15s–.3s`; open/close `.25s–.4s`; use `var(--ease)` for entrances/expands and `var(--spring)` for playful toggles.

---

## 5. Motion & Interaction

Documents every animated and interactive behavior. An agent building a similar page should reuse the two easing tokens and the transition conventions below verbatim.

### 5.0 Global easing & transition conventions (memorize these)

Two named easing curves are defined once on `:root` (`landing.css:6`) and drive almost all motion:

| Token | Value | Character | Used for |
|---|---|---|---|
| `--ease` | `cubic-bezier(.22,.61,.36,1)` | Decelerating "ease-out expo"-ish | Entrances, reveals, opacity fades, mega-menu |
| `--spring` | `cubic-bezier(.34,1.4,.5,1)` | Overshoot / springy (peaks >1) | Transform on reveal, FAQ plus-icon rotate |

Standard transition durations (each component sets its own — there is no single global `transition` rule):

| Duration | Where it's used |
|---|---|
| `.15s` | Fastest hover text-color fades (`.mega-col a`, `.ft-link`, `.ft-legal-link`) |
| `.2s` | The **default hover** — nav links, buttons, CTA lift, form inputs, tabs, phases, `.tr-btn`, `.demo-btn` |
| `.25s` | Chevron rotate, `.int-card` border/shadow, `.lg-tile` image, mega-menu links, `.mega` |
| `.3s` | Header background/border swap on scroll, toggle bars, FAQ plus rotate |
| `.4s` | FAQ answer `max-height` + `padding` expand/collapse |
| `.7s` | `.reveal` scroll entrance (opacity + transform) |
| `.9s`–`1s` | Hero staggered entrance keyframes |

**Rules of thumb:**
- **Default transition is `transition:<prop> .2s`** for interactive hover states (nav, buttons, inputs, tabs).
- **Default hover lift is `transform:translateY(-1px)`**, often with a soft shadow — hero CTA `box-shadow:0 8px 32px rgba(255,255,255,.15)`; demo button switches to `background:#1a1a1a`.
- **Reveal-on-scroll uses `opacity .7s var(--ease), transform .7s var(--spring)`** from `translateY(24px)` to `none`.
- **Color-swap on light backgrounds uses `.3s`**; everything else that's a hover uses `.2s`.
- `html{scroll-behavior:smooth;scroll-padding-top:120px}` — smooth anchor scrolling with 120px offset for the fixed header.
- **All motion is gated by `prefers-reduced-motion`** (see §5.5).

### 5.1 Hero canvas "ray" animation (`heroCanvas.raw.js`)

A full-bleed `<canvas id="heroCanvas">` at `z-index:1`, painting an animated field of light rays from an off-screen origin with fast "sparks", layered under the vignette. The file (147 lines) opens directly with a `if (window.__heroAnimOn) return;` latch — there is **no** IIFE or `function(){` wrapper. **Guard & setup:** runs once (`window.__heroAnimOn` latch); bails if canvas/hero missing **or** `prefers-reduced-motion: reduce` matches. **Origin:** `ox = w * -0.055` (just off left edge), `oy = h * 0.57` (57% down).

**Rays — 168 quadratic-Bézier strokes** (`RAY_COUNT = 168`):

| Parameter | Value / formula |
|---|---|
| Count | `168` |
| Fan angle | `angle = -0.42 + t*1.22` rad → spans −0.42 to +0.80 rad (~−24° to +46°) |
| Length | `w * (0.5 + Math.random()*0.62)` → 50%–112% of hero width |
| Base alpha | `0.035 + rand*0.1` (very faint) |
| Line width | `0.3 + rand*0.5` px |
| Hue | `24 + rand*14` → HSL hue 24–38 (orange) |

Each ray = 24 line segments along the Bézier with a 4-stop linear gradient (transparent → `hsla(hue,90%,58%,alpha)` at midpoint → transparent), `lineCap:'round'`.

**Sparks — 200 traveling glints** (`SPARK_COUNT = 200`):

| Parameter | Value |
|---|---|
| Count | `200` |
| Speed | `0.0014 + rand*0.0028` per frame |
| Tail length | `0.05 + rand*0.12` (fraction of ray) |
| Alpha | `0.22 + rand*0.5` |
| Hue | `22 + rand*16` (orange) |
| Width | `0.45 + rand*1` px |

Sparks advance `s.t += s.speed`; respawn on a new random ray when `t > 1.05`. Drawn as a short gradient segment plus a bright head dot `hsla(hue,100%,80%,…)`; brightness fades with distance from origin.

**Sizing / DPR:** measures hero via `getBoundingClientRect()`, caps DPR at 2, sets backing-store to `w*dpr × h*dpr`, rebuilds rays+sparks on every resize (wired to `resize` + a `ResizeObserver`). **Frame loop:** `draw()` fills `#000`, draws rays, draws sparks, `requestAnimationFrame`; **pauses when the tab is hidden and resumes when visible** via a `visibilitychange` handler (`running=false` when hidden; `else { running = true; draw(); }` when shown). **No pointer interaction** — canvas is `pointer-events:none`.

### 5.2 Scroll-driven effects

**Header state on scroll (`initLandingPage.ts:13-29`).** The fixed header toggles `.is-scrolled` once `window.scrollY > hero.offsetHeight - 100`. Listeners: `scroll`/`resize` (`{passive:true}`), `load`, `pageshow`, `ResizeObserver` on hero. `.is-scrolled` drives the dark→light nav theme swap via CSS `transition:background .3s,border-color .3s` (translucent-black blurred bar → `rgba(255,255,255,.94)`, logo `invert(1)`→`invert(0)`).

**Reveal-on-scroll (`initLandingPage.ts:155-165`).** Elements with `.reveal` start `opacity:0; transform:translateY(24px)`. An `IntersectionObserver` (`threshold:0.08, rootMargin:'0px 0px -20px 0px'`) adds `.visible` (→ `opacity:1; transform:none`) then unobserves. Transition `opacity .7s var(--ease), transform .7s var(--spring)`. A one-shot `requestAnimationFrame` fallback immediately reveals any `.reveal` already above `window.innerHeight * 0.92` on load, so above-the-fold items don't sit invisible.

### 5.3 Logo / testimonial marquees

Pure-CSS infinite loops with a JS width-measurement pass for seamlessness.

```css
@keyframes marquee-rtl{from{transform:translate3d(0,0,0)}to{transform:translate3d(calc(-1 * var(--marquee-end)),0,0)}}
.marquee__track{display:flex;width:max-content;align-items:center;
  animation:marquee-rtl var(--marquee-dur,48s) linear infinite;will-change:transform}
.marquee:hover .marquee__track{animation-play-state:paused}   /* hover to pause */
```

- **Direction:** right-to-left. **Timing:** `linear`, `infinite`. **Default duration:** `48s`; variants `--slow{72s}`, `--med{52s}`, `--fast{38s}`, `--integrations{64s}`.
- **Edge fade:** track masked with `linear-gradient(90deg,transparent,#000 5%,#000 95%,transparent)`.
- `--marquee-end` defaults to `50%`. JS reads the first `.marquee__group` width via `getBoundingClientRect().width`, sets `--marquee-end` to that exact px, then force-restarts the animation (`animation='none'; void offsetWidth; animation=''`) unless reduced-motion is on. Runs after `document.fonts.ready`, on init, and on a **120ms-debounced** resize.

### 5.4 Interactive widgets

**a) Nav dropdown / mega-menu.** Mobile hamburger `#topnavToggle` toggles `mobile-open`; clicking a center-nav link removes it. The "Product" item (`#navProduct`) toggles `.open` + `aria-expanded`; closes on outside click or `Escape`. CSS `.mega` animates `opacity/transform/visibility .25s`; chevron rotates `180deg` over `.25s`.

**b) Workflow tab switching.** 5 phases (`identify/validate/decide/act/measure`), each with a title + 5 table rows. Clicking a `.wf-tab` (delegated) moves `.active` and calls `renderTable(tab.dataset.tab)`, which rewrites `#mockTitle`, rebuilds `#mockTable tbody`, and toggles `.on` on the matching `#phaseStrip span`. Initial render `identify`. Active tab `.wf-tab.active{color:#ff683d}`, transition `color .2s`. Status text → pill class via `statusPill()`: `--ok` green (on-topic / high / passed / active / live / improving / cited / set / built / complete / assigned / tracking / monitoring / no drift), `--new` blue (created / linked / promoted / surfaced / locked / links), `--hot` orange (applied / pending / suggested / synthesized), else `--draft` grey.

**c) FAQ accordion.** Single-open. Each `.faq-a` starts `max-height:0;overflow:hidden` with `transition:max-height .4s var(--ease),padding .4s`. Delegated click closes **all** items, then if the clicked one wasn't open, adds `.open` and sets `answer.style.maxHeight = answer.scrollHeight + 'px'`. Open items re-measured on `resize`. The "+" rotates to "×" via `.faq-item.open .faq-plus{transform:rotate(45deg)}` `transition:transform .3s var(--spring)`.

**d) Counters / count-up.** Elements with `[data-count]` inside `.stats-row, .ben-metrics, .nm-stack, .wf-ops-stats` observed (`IntersectionObserver threshold:0.3`). On scroll-in, animate 0 → `data-count`:
```js
const duration = 1400;                    // ms
const eased = 1 - Math.pow(1 - p, 3);     // cubic ease-out
el.textContent = (target * eased).toFixed(decimals) + suffix;
```
Reads `data-count`, `data-suffix`, `data-decimal`. Fires once per container.

**e) Bento horizontal drag-scroll.** `#bentoScroll` (`cursor:grab`) is a click-drag / touch-drag / horizontal-wheel scroller. `mousedown`/`touchstart` records `startX` + `scrollLeft` and adds `.is-dragging` (`cursor:grabbing;user-select:none`); `mousemove`/`touchmove` sets `scrollLeft` and `preventDefault()` only once `|walk| > 2px`; release removes the class. A `wheel` handler redirects horizontal intent into `scrollLeft` (`{passive:false}`). Scrollbars hidden.

**f) Demo form.** `#demoForm` submit is intercepted (`preventDefault`): `.demo-btn` text becomes `"Demo requested — we'll be in touch"` (`initLandingPage.ts:227`), background turns green (`#16a34a`), form resets, and after **4000ms** reverts to `"Request my demo"`. Input focus: `border-color:rgba(255,99,0,.45);box-shadow:0 0 0 3px rgba(255,99,0,.1)`.

### 5.5 Reduced-motion handling (must-implement)

```css
@media(prefers-reduced-motion:reduce){
  .hero-v7__eyebrow,.hero-v7__title,.hero-v7__sub,.hero-v7__cta{opacity:1;transform:none;animation:none}
  .reveal{opacity:1;transform:none}
  .marquee__track{animation:none}
}
```

In addition, **JS honors it independently**: the hero canvas never starts, and `initMarquees()` skips the animation restart when `matchMedia('(prefers-reduced-motion: reduce)').matches`. Any agent replicating this system must gate the canvas, marquee restart, and all entrance transforms behind the same query.

### 5.6 Hero entrance stagger (CSS keyframe)

```css
@keyframes hero-rise{to{opacity:1;transform:translateY(0)}}
```

| Element | Animation |
|---|---|
| `.hero-v7__eyebrow` | `hero-rise .9s var(--ease) .12s forwards` (from `translateY(14px)`) |
| `.hero-v7__title` | `hero-rise 1s var(--ease) .24s forwards` (from `translateY(18px)`) |
| `.hero-v7__sub` | `hero-rise .95s var(--ease) .38s forwards` (from `translateY(14px)`) |
| `.hero-v7__cta` | `hero-rise .9s var(--ease) .52s forwards` (from `translateY(12px)`) |

The stagger cascade is **~.12s / .24s / .38s / .52s** — a top-down reveal of eyebrow → title → subhead → CTA. CTA hover: `transform:translateY(-1px);box-shadow:0 8px 32px rgba(255,255,255,.15)` over `.2s`.

---

## 6. Content Architecture & Copy Voice

Maps the raw markup into a reproducible content system: the section narrative, the copy patterns each section uses, which UI carries which content, and the codified voice. The page `<title>` is `Atmos — Ask why. Get a cited answer.` — the tagline doubles as the hero headline.

### 6.1 The Narrative Arc (sections in DOM order)

The page runs a classic **problem → mechanism → proof → ask** arc. Every section reinforces one of five recurring pillar concepts: **Company Brain** (unified graph), **Investigator** (R0→R11 reasoning), **Initiative** (findings become shippable work with Jira-style IDs), **five-phase spine**, and **receipts** (every number is cited). The five-phase spine is named two different ways in the source — the WORKFLOW section (`landingMarkup.html:122`) uses **Identify → Validate → Decide → Act → Measure**, while the NUMBERS stat caption (`landingMarkup.html:937`) uses **Identify → Hypothesize → Build → Launch → Measure**. This is a live inconsistency in the source; standardize on one naming in new copy.

| # | Section | Root class / id | Narrative job |
|---|---|---|---|
| 1 | SITE HEADER | `header.site-header#siteHeader` | Announce bar + nav; establishes CTAs and taxonomy |
| 2 | HERO | `section.hero-v7#top` | One-line promise + logo trust marquee |
| 3 | WORKFLOW | `section#platform.sec-pad` | Five-phase spine as an interactive tabbed app mock |
| 4 | BENEFITS | `section.ben-sec.sec-pad` | "Connect. Ask. Act." 3-step + 4 capability cards |
| 5 | DDQ HOW IT WORKS | `section.ddq-hiw.sec-pad` | Same 3 steps, restated as image cards |
| 6 | PITCH (Before / With) | `section.sec-pad` → `.cmp-grid` | Two-column before/after contrast |
| 7 | AGENTS / PLATFORM | `section#agents.plat-sec` | "Replaces X" surface grid (6 surfaces) |
| 8 | BENTOS | `section.bentos-sec` | Horizontal-scroll bento strip, 5 concept cards |
| 9 | PLATFORM SHOWCASE | `section.showcase-sec#showcase` | 4-cell feature grid with schematic visuals |
| 10 | INTEGRATIONS | `section.int-marquee-sec#integrations` | 18-logo marquee, "one graph shape" |
| 11 | WORKFLOWS GRID | `section#customers.wf-ops` | Operational workflows + stat counters + cost table |
| 12 | SOCIAL — QUOTES | `section.social-band-sec--quotes` | Testimonial marquee (8 anonymized quotes) |
| 13 | CONTEXT LAYER | `section.ctx-sec#context` | "Why" argument for a context layer; cylinder viz |
| 14 | SOCIAL — COMPANY NAMES | `section.social-band-sec--names` | Anonymized customer-type marquee |
| 15 | SECURITY | `section.trust-sec#security` | Trust cards + monospace security detail grid |
| 16 | NUMBERS | `section.nm-sec.sec-pad` | 3 architecture-backed stats (18 / 11 / 5) |
| 17 | STATEMENT | `section.stmt-sec` | "The problem" — data is scattered, not missing |
| 18 | COMMITMENT | `section.commitment-sec` | 3 belief cards (Persistence / One surface / Honesty) |
| 19 | FAQ | `section#faq` | 5-item accordion |
| 20 | DEMO FORM | `section.form-section#demo` | Lead-capture form (email, company, question) |
| 21 | V7 PRE-FOOTER | `section.v7-prefoot` | 3 stat-testimonial cards + security strip + badges |
| 22 | CTA | `section.cta` | Final three-line ask + animated button |
| 23 | FOOTER | `footer.footer` | Logo, tagline, 8 nav groups, chips, legal |

### 6.2 The universal copy block (eyebrow → headline → subhead → body → CTA)

Almost every section follows the same ordered slots. The **kicker/eyebrow** is a short label in `<p class="sec-kicker">`, the **headline** is an `<h2>` often with a `<br>` and a de-emphasized second clause in `<span class="muted">` or `<span class="dim">`, followed by a one-sentence **subhead** `<p>`.

```html
<div class="container reveal">
  <div class="plat-head">
    <p class="sec-kicker">Platform</p>                        <!-- EYEBROW -->
    <h2 class="plat-h2">Surfaces that replace<br>
      <span class="muted">your tool sprawl</span></h2>       <!-- HEADLINE + muted 2nd clause -->
    <p class="plat-sub">The work doesn't happen in a silo     <!-- SUBHEAD (1 sentence) -->
      anymore. Everything routes back to the initiative — automatically.</p>
  </div>
  ...
</div>
```

**Eyebrow/kicker inventory** (exact strings, Title/Sentence-case in source — any uppercasing is done in CSS). Base class `sec-kicker`; variants add color: `sec-kicker--accent` (orange), `sec-kicker--light` (light-on-dark).

| Eyebrow text | Class |
|---|---|
| `How it works` | `sec-kicker` (also `ddq-kicker`) |
| `Before` / `With Atmos` | `sec-kicker` / `sec-kicker--accent` |
| `Platform` | `sec-kicker` |
| `Integrations` | `sec-kicker sec-kicker--light` |
| `Proof in the architecture` | `sec-kicker` |
| `The problem` | `sec-kicker` |
| `Get started` | `sec-kicker` |
| `The Company Brain` / `The Investigator` | `ben-cap-eyebrow` |
| `Grounded in your data · Nothing invented` | `cta-eyebrow` (dot = `<span class="dim">·</span>`, `rgba(255,255,255,.25)`) |

Section-specific label classes carrying the same "short capitalized label" role: `ben-cap-eyebrow`, `bento-eyebrow`, `feat-eyebrow`, `stmt-card-k`, `commit-card-k`, `tcard-label`, `ctx-stat-label`, `plat-pill`, `ddq-pill`, `ft-nav-title`. `plat-pill`/`ddq-pill` carry a small numeric/letter badge: `<span class="ddq-pill"><span class="ddq-pill-num">1</span>Connect</span>`, `<span class="plat-pill"><span class="plat-pill-dot">BI</span>Replaces BI</span>`.

### 6.3 Headline formulas

Reuse these verbatim patterns:

1. **Imperative triad (period-separated commands)** — the signature Atmos move; 2–3 terse verb phrases each ending in a period.
   - `Ask why. Get a cited answer.` (hero)
   - `Connect. Ask. Act.` (`ben-h2`)
   - `Connect once.` / `Ask why.` / `Ship and measure.` (CTA, three `<h2 class="cta-h1">`)
2. **"One X. Every Y. One Z."** repetition/parallelism.
   - `One brain. Every tool. One question at a time.` (`ddq-h2` and PITCH `cmp-h`)
   - `One brain for every tool at scale.` (`showcase-h`)
   - `One connected surface beats ten silos.` (`bentos-h2`; restated as commit card)
3. **Two-line statement, second line de-emphasized** via `.muted`/`.dim` span or a paired `.h-line1`/`.h-line2`:
   - `Trust by design.` + `Every fact has a receipt.`
   - `Built for honesty.` + `Measurable from day one.`
   - `Have questions?` + `<span class="muted">Find answers.</span>`
   - `Security isn't a settings tab — <span class="muted">it's the architecture</span>`
4. **Provocation / friction headline** (states the pain in second person):
   - `You have every tool. You still can't answer "why."`
   - `The data isn't missing. It's scattered.` (`stmt-h`)
5. **Line-broken headline with narrative arrow:**
   - `From finding to shipped:<br>the five-phase spine` (`ind-h2`)
   - `Eighteen connectors.<br><span class="dim">One graph shape for everything.</span>`

The word **why** is nearly always in quotes when it's the object of "ask": `Ask "why" and get a cited answer`, `Ask "why" in plain language`.

### 6.4 Section-by-section anatomy (copy patterns + which UI carries what)

**HERO** — single-sentence promise + trust. Eyebrow (`hero-v7__eyebrow`): `The company brain for Product Managers.` Headline (`hero-v7__title`): `Ask why. Get a cited answer.` Subhead in full (`hero-v7__sub`, `landingMarkup.html:74`): `Your 18 tools become one graph. An AI investigator reasons over it, cites its evidence, and turns the finding into a <b>plan your team ships and measures</b>.` CTA (`hero-v7__cta`): `Start free`. Trust marquee (`hero-v7__logos`) with label `Shaping the <em>future</em> of product intelligence` over a duplicated `marquee__group` of 14 AI-industry logos.

**WORKFLOW** — introduce the five-phase spine as a live app. `ind-h2` + `ind-sub` (`Identify → Validate → Decide → Act → Measure. A finding becomes an Initiative with a Jira-style ID your team runs end to end.`). UI: left `wf-tab` buttons drive a mock app (`atmos-ui`) with fake browser chrome, breadcrumb `Workspace · Product · Initiatives`, toolbar title `IN-42 · Identify`, JS-populated table.

**BENEFITS** — 3-step mechanism + 4 capability cards. Head `How it works` + `Connect. Ask. Act.` The `ben-step` blocks use a numbered pattern: `<span class="ben-step-num">01</span>` (small mono label) → `<h3 class="ben-step-title">Connect</h3>` → `<p class="ben-step-sub">your stack once</p>` (lowercase continuation) → `<p class="ben-step-desc">` full sentence. The `ben-cap` cards pair an eyebrow with a single dense sentence + schematic (`fv-*`).

**DDQ HOW IT WORKS** — restates Connect/Ask/Act as `ddq-card`s: numbered pill → `ddq-card-title` → `ddq-card-desc` → image (`assets/hiw/*.png`).

**PITCH** — Before/after `cmp-grid`. Left kicker `Before`; right `sec-kicker--accent` `With Atmos`. Each `cmp-list` item leads with a mark: `✕` pain, `✓` solution. Body items are terse fragments, e.g. `Stripe says charges dropped — Amplitude says activation fell`.

**AGENTS / PLATFORM** — Six `plat-card` surfaces led by a "Replaces X" pill: `Replaces BI` (AI Brain), `Replaces Notion` (Pages), `Replaces Slack` (Live Chat), `Replaces Zoom` (Virtual Meet), `Replaces Jira` (Tickets), `18 connectors` (Integrations). Pattern: pill → `plat-card-title` → `plat-card-desc` (what it does + which incumbent it kills). Visuals are pure-CSS mocks (`plat-mock`) with sample chips like `Stripe · sig_4821`, `Sentry · err_09`, note chip `Not a dashboard`.

**BENTOS** — Horizontal scroll. `bentos-h2` + `bento`s each = `bento-eyebrow` (pillar name) + `bento-title` + `bento-desc`. Introduces `R0→R11` shorthand.

**SHOWCASE** — `showcase-h` + 4 `feat-cell`s (eyebrow + one-sentence `feat-title` + schematic). Reuses `fv-stream`, `fv-graph`, `fv-menu`, `fv-logos`, `fv-pills` carrying sample data labels (`Export case file`, `Push to Jira board`, `GitHub commits`, `Stripe charges`).

**INTEGRATIONS** — light-on-dark kicker + `int-marquee-h`; a duplicated 18-item `int-roll-item` marquee. The "18" is load-bearing and repeats across the page.

**WORKFLOWS GRID** — `wf-ops-h`; four `wf-card`s, a stat rail `wf-ops-stats` (animated counters `data-count="18|11|5"`), and a before/after cost table `wf-ops-cmp` with rows labeled `Before` / `with Atmos`, winning value in `wf-cmp-val--hi`. Real numbers: `100+ Hours → less than 10 Hours`; `$2.5M → $100K`; `5–7 Days → 15 Minutes`.

**SOCIAL QUOTES** — 8 quotes in `tq-item` (`tq-quote` in curly double-quotes + `tq-attr` anonymized role). Attributions are role+segment, never named: `Head of Product, Series B SaaS`, `VP Product, Fintech startup`.

**CONTEXT LAYER** — dark. Stat rail `ctx-stat` (`ctx-stat-label` / `ctx-stat-val`): `Context window / Unlimited`, `Software integrations / 300+`, `Agents / 120+`. Feature copy leads with a bare `<p class="ctx-why">Why</p>` label, a two-line headline (`ctx-line1` / `ctx-line2`), a `ctx-foot` explainer. Visual is a years-stacked cylinder SVG (2020–2026) branded `Atmos`.

**SECURITY** — two-line heading (`Trust by design.` / `Every fact has a receipt.`). Four `card`s with hand-drawn SVG icons. Then `tr-card` compliance cards, a `tr-mid-h` divider, and a monospace-flavored `tr-mcard` grid: `tr-mcard-title`, right-aligned lowercase `tr-mcard-count` (`core`/`wall`/`full`), a `tr-mrow` checklist, a `tr-btn` `Learn more`.

**NUMBERS** — kicker `Proof in the architecture`; two-line heading; `nm-intro` (`No vanity metrics, no black boxes.`). `stat-card` pattern: `stat-head` (label) → `stat-num` (`data-count` animated) → `stat-cap` (justifying sentence). The canonical trio: **18 / 11 / 5**. Note the phase-name caption here reads `Identify → Hypothesize → Build → Launch → Measure` — divergent from the WORKFLOW section's `Identify → Validate → Decide → Act → Measure`.

**STATEMENT** — `The problem` kicker + `stmt-h` (`The data isn't missing. It's scattered.`) + `stmt-p`. Three `stmt-card`s each with `stmt-card-k` (`Siloed sources` / `Human glue` / `The graph`), `stmt-card-t`, `stmt-card-d`.

**COMMITMENT** — three belief cards (`commit-card-k` / `commit-card-t` / `commit-card-d`): `Persistence`, `One surface`, `Honesty`.

**FAQ** — `faq-title` two-line; 5 `faq-item` accordions. Questions are first-person user voice: `Do you train on my data, or invent answers?`

**DEMO FORM** — kicker `Get started` + `demo-h` (`See Atmos on your own stack.`) + `demo-sub` ("A 30-minute guided walkthrough"). Card head reassurance, `demo-lead` (`under a minute`), three fields (`Work email*`, `Company*`, `What are you trying to figure out?` placeholder `e.g. "Why are activations dropping this month?"`), `demo-priv` (`No spam, no obligation.`), submit `Request my demo`.

**PRE-FOOTER** — three `tcard`s pairing a big stat + testimonial: `tcard-label` + `tcard-pct` (`90%`, `35%`, or phrase `In hours, not weeks`) + `tcard-quote` (opens with decorative `<span class="tcard-qmark">"</span>`) + author. Attribution is inconsistent: the first two are generic role+segment (`Product lead / B2B commerce`, `VP Product / Series B SaaS`), but the third names a firm — **`Alaris Acquisitions / CEO`**. Then a `v7-sec` block (`sec-h` `Enterprise-grade from the first login.`, `sec-cta` `Security & Compliance`), compliance badges (ISO 27001, SOC 2, HIPAA, CCPA, GDPR), and a `v7-sec-strip` of lock-icon claims.

**CTA** — `cta-eyebrow` (`Grounded in your data · Nothing invented`), three-line `cta-h1` (`Connect once.` / `Ask why.` / `Ship and measure.`), animated pill button with split text: `cta-btn-t1` `Start free` + `cta-btn-t2` `or book a walkthrough`.

**FOOTER** — logo, three-line stacked tagline (`Company brain` / `purpose-built` / `for product teams.`), `Book a demo` button, 8 `ft-nav-group`s each led by `ft-nav-title`, `ft-mid-text` (`Eighteen tools <span class="dim">→ one graph.</span>`), masked integration chips, legal/social links.

### 6.5 Copywriting voice — codified rules

**Tone.** Confident, technical, anti-hype. Sells credibility over excitement. Core emotional promise is *trust*: recurring lines `Every number has a receipt`, `Nothing is invented`, `Trusted over impressive`, humble `honest "I don't know" when evidence is missing`. **Never uses exclamation points anywhere.**

**Sentence length.** Two registers: headlines are ultra-short imperative fragments (2–6 words, period-separated); body/desc sentences are single, dense, information-packed sentences naming real nouns (`source span, signal ID, and confidence`) rather than adjectives. Descriptions rarely exceed ~25 words / two sentences.

**Punctuation signatures (reuse these):**
- **Em dash `—`** for mid-sentence elaboration: `One chat box — no query language, no dashboard pivoting`.
- **Middot `·`** as a compact separator inside chips, labels, IDs: `Initiative · Measure`, `Stripe · sig_4821`, `IN-42 · Identify`.
- **Right arrow `→`** for flows/transformations: `Identify → Measure`, `Page → Evidence`, `Eighteen tools → one graph`, `commit → error → failed charge`.
- **Quoted `"why"`** whenever "why" is the thing being asked.

**Serif-italic emphasis.** Serif-italic `<em>` is used sparingly for a single emotive word inside an otherwise sans label — the only two instances: `Shaping the <em>future</em> of product intelligence` and `Have questions? <span class="muted">Find answers.</span>` treatment. Emphasis for KEY selling phrases inside sans copy uses `<b>`: `<b>plan your team ships and measures</b>`. **Rule: use serif-italic `<em>` for one aspirational word; use `<b>` to bold the concrete payoff phrase.**

**Muting / de-emphasis.** Secondary clauses of a headline are demoted with `<span class="muted">` (heavier gray) or `<span class="dim">` (lighter/inline separators) — the two-tone headline look. Always put the *setup* in full color and the *payoff or twist* in muted.

**Eyebrow/label convention.** Labels are short (1–4 words), Title-case or Sentence-case in the source (any all-caps is CSS). They name a section role (`Platform`, `Get started`), a pillar concept (`The Company Brain`, `The Investigator`), or a "Replaces X" incumbent. Monospace (IBM Plex Mono) is reserved for technical chrome — IDs (`sig_4821`, `err_09`, `IN-42`, `deploy-v2.14.3`), `tr-mcard-count` tags (`core`/`wall`/`full`), stage codes (`R5`, `R7`, `R0→R11`), and the small step numbers (`01`, `02`, `03`).

**CTA phrasing inventory (use these exact strings):**

| CTA text | Where | Class |
|---|---|---|
| `Start free` | hero, CTA button primary | `hero-v7__cta`, `cta-btn-t1` |
| `Book a demo` | nav (solid), footer | `btn-nav-solid`, `ft-demo-btn` |
| `See a live investigation` | nav (ghost) | `btn-nav-ghost` |
| `Sign in` | nav | `topnav-login` |
| `or book a walkthrough` | CTA button sub | `cta-btn-t2` |
| `Request my demo` | demo form submit | `demo-btn` |
| `Security & Compliance` | pre-footer | `sec-cta` |
| `Learn more` | security detail cards | `tr-mcard-btn` |
| `Talk to sales` / `Watch video →` | footer / announce bar | `ft-link` / announce |

Primary conversion is always low-commitment (`Start free`), secondary is human-touch (`Book a demo` / `book a walkthrough`), tertiary is proof (`See a live investigation`). The arrow suffix `→` marks "watch/see more" links.

**Number & stat formatting rules:**
- Three **canonical product numbers** recur as the credibility spine, always these exact figures: **18** (SaaS connectors / "Eighteen tools"), **11** (Investigator reasoning stages, also `R0→R11`), **5** (workflow phases). Rendered as animated counters via `data-count="18|11|5"`.
- Numbers under ~20 in prose are **spelled out** (`Eighteen connectors`, `five-phase spine`, `an 11-stage`) but rendered as digits in stat displays and chips.
- **Before/after stats** use the label pair `Before` / `with Atmos` (lowercase "with") with the improved value in `wf-cmp-val--hi`: `100+ Hours → less than 10 Hours`, `$2.5M → $100K`, `5–7 Days → 15 Minutes`.
- **Testimonial stats** are big percentages or phrases in `tcard-pct`: `90%`, `35%`, `In hours, not weeks`. Multipliers appear inline: `21x faster processing`, `54% fewer errors`, `5x more signals`, `cut … by 40%`.
- Dollar/token figures use compact suffixes (`$2M`, `$12.4K MRR`, `$100K`, `1M token`) and `+` for "at least" (`300+`, `120+`, `100+`).
- IDs follow real-tool conventions: Jira-style `IN-42`, deploy tags `deploy-v2.14.3` / `v2.14`, signal IDs `sig_4821`, error IDs `err_09`. Reuse this ID grammar to make mock data feel authentic.

**Vocabulary to reuse (product lexicon):** Company Brain, Investigator, Initiative, Signal(s), Entities, Topics, case file, root cause, receipt, grounded facts, source span / signal ID / confidence, five-phase spine, graph, connector, evidence, "why", cited answer. **Avoid** generic AI-hype words (no "revolutionary", "seamless", "game-changing" appear anywhere).

---

## 7. Content → UI Decision Playbook

Given a piece of raw content, this matrix tells you which Atmos component to reach for, which font/accent treatment to apply, and what copy scaffolding to wrap it in. **Rule zero:** every section is `<section class="… sec-pad"><div class="container reveal">…</div></section>` (§3.9), opened by the universal copy block (§6.2). Then pick the body treatment below.

### 7.1 Decision matrix (raw content → UI treatment)

| Raw content you have | UI treatment (component §) | Layout | Font / accent notes | Copy scaffolding |
|---|---|---|---|---|
| **A list of trusted companies / partners** | Logo marquee (§4.5) | Full-bleed `.marquee__track`, edge-fade mask, hover-pause | Mono? No. Names in serif (`.marquee__name`); logos `filter:brightness(0) invert(1)` on dark, `grayscale(1)` on light | Mono-free eyebrow like `Shaping the <em>future</em> of product intelligence` (serif-italic `<em>` on one word) |
| **A 3-step process ("how it works")** | How-it-works step cards (§4.8 `ben-steps`) or image cards (§4.10 `ddq-grid`) | Framed 3-col grid (§3.4), collapses at 1100/768 | Small **mono** numerals `01/02/03` in `.ben-step-num` (11px, `.08em`, `--mono`); serif `.ben-step-title`; lowercase continuation in `.ben-step-sub` | Imperative triad headline (`Connect. Ask. Act.`); each step = verb title + lowercase sub + one-sentence desc |
| **A set of Q&A** | FAQ accordion (§4.23) | `.faq-inner` two-col (`var(--tag-w) 1fr`); left title, right list | Inter `.faq-q` 16px/500; `+` → `×` via `.faq-plus` rotate `.3s var(--spring)` | Two-line `faq-title` (`Have questions?` + muted `Find answers.`); first-person questions |
| **A feature with a metric / stat** | Bento card (§4.13) or stat card (§4.22) with mono/serif stat | Bento horizontal scroll, or `.stat-card` in `.stats-row` | Serif `.wf-stat-num` OR Inter `.stat-num` (tight `-2px`); animate with `data-count` + `data-suffix` | Eyebrow = pillar name; title = payoff; `stat-cap` sentence justifies the number |
| **A grid of product surfaces ("Replaces X")** | Platform cards (§4.12 `plat-grid`) | Framed 3×2 grid; dotted `.plat-vis-frame` mock | "Replaces X" pill (`.plat-pill` + 2-char mono `.plat-pill-dot`); serif title | Pill → serif product name → desc (what it does + which incumbent it kills) |
| **Before/after contrast** | Comparison grid (§4.11 `cmp-grid`) | Two columns; right tinted `var(--card-bg)` | Left kicker `Before` (grey); right `sec-kicker--accent` `With Atmos` (orange); marks `✕`→muted, `✓`→orange | Provocation headline (`You have every tool. You still can't answer "why."`); terse list fragments |
| **A quantified before/after cost table** | Dark cost cells (§4.16 `wf-ops-cmp`) | Framed dark `repeat(3,1fr)`, `border:#262626` | Winning value in `.wf-cmp-val--hi` (`#fff`); losing value muted | Rows labeled `Before` / `with Atmos`; `$2.5M → $100K` style |
| **Customer testimonials** | Quote marquee (§4.17) on dark, or stat-testimonial cards (§4.25 `tcard`) | Scrolling `.tq-item` band, or framed `.tcards` 3-up | Serif `.tq-quote` / `.tcard-quote`; orange `.tcard-qmark`; big Inter `.tcard-pct` | Anonymized role+segment attribution (`Head of Product, Series B SaaS`); curly quotes |
| **Big proof numbers (3–4 stats)** | Stat cards (§4.22) or glass stat panels (§4.19 `ctx-stat`) | `.stats-row`/`.nm-stack` flex, or glass `.ctx-stats` on dark nebula | Orange `.stat-num`/`.nm-big` in `.nm-sec`; serif `.ctx-stat-val` on glass | Kicker `Proof in the architecture`; `nm-intro` disclaimer; caption per stat |
| **A list of integrations/connectors** | Integrations marquee (§4.15) or static `.int-grid` cards | Full-bleed dark `#050505` marquee, or 3-col `.int-card` | White rounded logo tiles `.int-roll-logo`; `.dim` span in serif head | `Eighteen connectors.` + muted `One graph shape for everything.` |
| **A step-by-step interactive demo of the product** | Workflow tabs + product-UI mock (§4.7) | `.wf-showcase` split: oversized serif tabs + floating `.atmos-ui` window | Active tab `#ff683d`; mock uses mono IDs, status pills (`--ok/--new/--hot/--draft`) | Tabs = phase names; toolbar title uses ID grammar (`IN-42 · Identify`) |
| **Security / compliance claims** | Icon cards (§4.20 `grid-4`) + compliance mini-cards (§4.21) + badges/strip (§4.25) | 4-col icon grid; 2-up `.tr-cmp-grid`; badge row of `48px` circles | Hand-drawn SVG icons (stroke `#292929`, accent `#ff6300`); mono `.tr-mcard-count` | Two-line heading (`Trust by design.` + `Every fact has a receipt.`); outline `.tr-btn` `Learn more` |
| **Belief / positioning statements** | Commitment cards (§4.22) or statement cards | Framed `.commitment-grid` 3-up, or `.stmt-grid` two-col | Uppercase kicker (`.commit-card-k`/`.stmt-card-k`); serif title | Label + claim + detail per card |
| **A rich "why this matters" argument** | Nebula glass feature panel (§4.19 `ctx-feature`) | Dark photographic bg + `backdrop-filter` glass 2-col | Bare `Why` label; serif `.ctx-line2`; custom SVG data-viz | Two-line headline + `ctx-foot` explainer |
| **Lead capture** | Demo form (§4.24) | `.demo-grid` two-col: copy left, `.demo-card` right | Dark solid pill `.demo-btn`; orange focus ring on inputs | Kicker `Get started`; reassurance lines (`No spam, no obligation.`); submit `Request my demo` |
| **Final conversion push** | CTA band (§4.26) | Black full-bleed `.cta` | Stacked serif `.cta-h1` graded opacity `.45/.72/1`; glass avatar pill `.cta-btn` | Three-line imperative triad; split-text button (`Start free` + `or book a walkthrough`) |

### 7.2 Content types the page does NOT demonstrate (extend the system)

Use these patterns to keep new content on-brand:

| Raw content | Recommended treatment (built from existing tokens) | Key rules |
|---|---|---|
| **Feature comparison table (us vs competitors, tiered)** | Extend the framed-grid idiom (§3.4) into a matrix: header row = Inter uppercase (`.atmos-ui__table th` style, 10.5px/600/`.04em`); the "Atmos" column tinted `var(--card-bg)` like the winning `cmp-col`; checks/crosses reuse `.cmp-mark` (`✓` orange in the Atmos column, `✕` muted elsewhere). On mobile, hide the header row and stack per-row (mirror the CSS-defined `.imp-head`→`.imp-row` collapse). | Only the Atmos column gets orange marks; competitor cells stay grey. Sharp cells, `1px var(--grid-line)` rules. Never color a whole competitor column. |
| **Pricing tiers** | 3-up framed grid of `.plat-card`-style cells; tier name in serif title; price as a tight Inter stat (`.stat-num` grammar, `letter-spacing:-2px`); feature list uses `.cmp-list` rows with `✓` marks; the recommended tier tinted `var(--card-bg)` + `sec-kicker--accent` eyebrow (`Most popular`). CTA = solid-dark `.demo-btn` or solid-light pill per tier. | One tier highlighted in orange-accent max; prices in Inter not serif; `+` suffix for "from" pricing (`$99+`). |
| **Blog / article index** | Framed grid of cards (§3.4): each card = mono eyebrow (category, e.g. `R0→R11` style label), serif `.ddq-card-title`, Inter `.ddq-card-desc` excerpt, `.ddq-vis-frame` cover image pinned bottom. Byline in mono/muted Inter. | Serif titles, Inter body, muted date/author in `--muted-59`. Warm `.card-bg` covers. |
| **Long-form article body** | Single `.container` capped ~`720px`; serif `h2`/`h3` (`var(--display)`, `-.02em`); Inter body `17px/26px/--muted-59` (mirror `.plat-sub`); pull-quotes in serif `.tq-quote` style with orange quote mark; code/IDs in `--mono`. Section rhythm via generous vertical margins, not `.sec-pad`. | Body stays Inter; only headings & pull-quotes go serif. No orange except quote marks / links. |
| **Contact page** | Reuse `.demo-grid` two-col: left = serif heading + contact details as `.v7-sec-strip`-style rows (icon + Inter label); right = `.demo-card` form. Map/office info in a `.card-bg` panel. | Same orange focus ring, dark `.demo-btn`, reassurance microcopy. |
| **Team / about grid** | Framed grid of `.card`-style cells: round avatar (`50%`, mirror `.tcard-avatar`), serif name, Inter muted role, optional mono handle. | Sharp cells, round avatars; roles in `--muted-59`. |
| **Changelog / release notes** | Stacked rows on `.faq-item`-style hairline dividers (`border-top:1px solid var(--hairline)`); mono version tag (`v2.14.3`) + date; serif entry title; Inter body. | Mono for version/date only; serif titles; no accordion needed unless long. |
| **404 / empty state** | Dark `.hero-v7`-lite: black bg, serif headline (Cormorant only if it's the page's single H1, else Instrument), Inter sub, one solid-light pill back-home CTA. Optionally the hero canvas glow. | Restraint — one headline, one CTA, no grid. |
| **Error / status banner** | Reuse the status-pill system (§4.7): `--ok` green, `--new` blue, `--hot` orange, `--draft` grey, `160px` radius, `10px` Inter. | Semantic color only from the four pill classes; never invent new status colors. |

### 7.3 Page-building recipe (ordered checklist)

Assemble a new page section-by-section:

1. **Boilerplate.** Redeclare the `:root` token block (§1.2) including `--mono`/`--sans`. Load the four fonts (§1.3). Set `body` base (§2.5). Add `html{scroll-behavior:smooth;scroll-padding-top:120px}`.
2. **Fixed header (§4.1–4.3).** Announce bar → `.topnav` (3-col grid) → mega-menu → ghost + solid pills + hamburger. Wire `.is-scrolled` scroll toggle (§5.2).
3. **Hero (§4.4).** Dark `.hero-v7`, `min-height:100vh`, `padding-top:92px`. One Cormorant H1 (the page's only Cormorant usage), Inter eyebrow/sub, one CTA. Optional `heroCanvas` glow (gate on reduced-motion). Staggered `hero-rise` entrance (§5.6).
4. **Trust marquee** immediately under the hero (§4.5) if you have partner logos.
5. **Mechanism section** — a 3-step how-it-works (§4.8/§4.10) with mono step numerals, OR the interactive workflow mock (§4.7) if the product has phases.
6. **Contrast / positioning** — before/after `.cmp-grid` (§4.11) stating the pain as provocation.
7. **Feature depth** — platform "Replaces X" grid (§4.12) and/or bento scroller (§4.13) and/or 2×2 showcase (§4.14). Use `fv-*` primitives for schematic visuals.
8. **Integrations band** (§4.15) — full-bleed dark marquee, `18` load-bearing.
9. **Operational proof** — dark `wf-ops` grid (§4.16): workflow cards + `data-count` stat rail + before/after cost table.
10. **Social proof** — quote marquee (§4.17) and/or company-name band (§4.18) and/or stat-testimonial `.tcard`s (§4.25).
11. **Argument section** (optional) — nebula glass `ctx-sec` (§4.19) for a "why this matters" beat.
12. **Numbers** (§4.22) — the canonical `18 / 11 / 5` trio as animated counters, each with a justifying caption.
13. **Belief cards** — commitment/statement cards (§4.22).
14. **Security & compliance** (§4.20/§4.21/§4.25) — icon cards + mini-cards + badge row + lock strip.
15. **FAQ (§4.23)** — two-col accordion, first-person questions.
16. **Lead capture (§4.24)** — `.demo-grid`, `.demo-card`, orange focus ring, dark `.demo-btn`.
17. **Pre-footer + final CTA (§4.25/§4.26)** — testimonial/security block, then black `.cta` band with graded-opacity serif headline and glass avatar pill.
18. **Footer (§4.27)** — logo, three-line serif tagline (`300/500/300`), 8 nav groups, integration chips, legal.
19. **Wire motion (§5)** — reveal `IntersectionObserver`, marquee width pass, workflow tabs, FAQ, counters, bento drag, form submit. **Gate everything on `prefers-reduced-motion` (§5.5).**
20. **Run the §8 checklist.**

**Rhythm reminder:** alternate dark and light sections for cinematic pacing (dark hero → light mechanism → light feature → dark integrations → dark ops → light numbers → dark context → light security → light FAQ/form → dark CTA/footer). Default light content sections to `.sec-pad` (120px); tighter ones to `.sec-pad-sm` (80px).

---

## 8. Rules, Do / Don't & Agent Checklist

### 8.1 Color

**DO**
- Keep the palette to black/near-black, white/warm-off-white (`#f7f6f5`), and a single orange `#ff6300`.
- Reserve orange for tiny marks: logo/brand dots, active tab (`#ff683d`), quote marks (`.tcard-qmark`), the "With Atmos" kicker, `✓` marks in the winning column, focus rings, one highlighted stat.
- Express text hierarchy through **alpha in the color** (`--muted-59`, `--muted-41`, `rgba(255,255,255,.5)`), not the `opacity` property.
- Use `#e85a00` for orange text sitting on a tinted-orange fill; `#ff9a5c` for light-orange on dark; `#ff683d` for interactive/active accents.
- Use the four status-pill colors as the only semantic set: `--ok` green, `--new` blue, `--hot` orange, `--draft` grey.

**DON'T**
- Don't fill large areas with orange, or use it for body text, borders of whole cards, or backgrounds beyond the small tint fills (`rgba(255,99,0,.1–.2)`).
- Don't introduce a second accent hue, gradients-as-brand, or any color outside the documented palette.
- Don't use pure `opacity` to dim text (breaks nested elements) — bake alpha into the color.

### 8.2 When serif vs mono vs sans

**DO**
- Set every headline, section title, card title, pull-quote, and stat number in **Instrument Serif** (`var(--display)`), weight 400, `letter-spacing:-.02em`.
- Reserve **Cormorant Garamond** (`var(--hero-display)`, weight 300) for the single hero H1 and nothing else.
- Put all body, sub-copy, nav, buttons, forms, eyebrows/kickers in **Inter** (400/500/600).
- Reserve **IBM Plex Mono** for technical chrome only: IDs (`IN-42`, `sig_4821`), stage codes (`R5`, `R0→R11`), the small step numerals (`01/02/03` in `.ben-step-num`, 11px), tiny uppercase counts (`core`/`wall`/`full`).

**DON'T**
- Don't set eyebrows/kickers in mono — they are Inter 500 uppercase with positive tracking `.12–.14em`.
- Don't use Cormorant anywhere but the hero H1.
- Don't run prose in mono; mono is for code-like tokens only.
- Don't forget to define `--mono` and `--sans` — the source omits them and labels silently fall back to browser defaults.

### 8.3 Spacing rhythm

**DO**
- Cap content at `--container:1336px` with a fixed `24px` gutter.
- Default light content sections to `.sec-pad` (`120px 0`); use `.sec-pad-sm` (`80px 0`) for secondary ones; make dark sections asymmetric (more top than bottom).
- Reuse the recurring ladder — `4 / 8 / 16 / 24 / 28 / 32 / 48 / 56 / 80 / 120px`. Use `4px` for tight "one-framed-block" grids, `8px` for bento/integration gaps.
- Keep head→body gaps at `48px` or `56px`; cap head copy at `640–720px`.
- Pin card media with `margin-top:auto` so a row of cards aligns regardless of copy length.

**DON'T**
- Don't invent off-ladder spacing values or use percentage gutters.
- Don't give the `.container` vertical padding — rhythm belongs to the section wrapper.
- Don't break the framed-grid border idiom: always strip the last column/row borders via `:nth-child`, and collapse to a single column by 768px (with a 1100px step for 4-up/3-up grids).

### 8.4 Radius & surfaces

**DO**
- Use `160px` (full pill) for every button, tag, chip, and status pill.
- Use `50%` for dots, avatars, marks, icon wells, logo tiles.
- Use `8–20px` for panels/cards; keep editorial **grid cells sharp (`0`)** — sharp corners define the grid look.
- Use warm `--card-bg` (`#f7f6f5`) for tiles and `1px solid var(--hairline)`/`var(--grid-line)` for all rules.

**DON'T**
- Don't round editorial grid cells; don't use arbitrary radii outside the §1.8 scale.
- Don't mix the warm hairline (`--hairline`, cards) with the cool grid line (`--grid-line`, editorial grids) incorrectly — hairline for card/UI borders, grid-line for framed grids.

### 8.5 Motion restraint

**DO**
- Use only the two easing tokens: `--ease` for entrances/expands, `--spring` for playful toggles (FAQ plus, reveal transform).
- Default hover transition to `.2s`; theme/color swaps to `.3s`; accordion `.4s`; reveal `.7s`.
- Default hover lift to `transform:translateY(-1px)` with a soft shadow.
- Pause marquees on hover; count up stats once on scroll-in over `1400ms` cubic ease-out.

**DON'T**
- Don't add bounce/overshoot to hovers or use `--spring` for entrances.
- Don't animate more than the documented properties; no parallax, no scroll-jacking beyond the reveal fade.
- Don't ship without `prefers-reduced-motion` gating.

### 8.6 Accessibility & semantics

**DO**
- Gate all entrance motion, the hero canvas, and marquee restarts behind `@media(prefers-reduced-motion:reduce)` **and** the JS `matchMedia` check.
- Use real semantic elements: `<header>`, `<nav>`, `<section>`, `<article>`, `<footer>`, `<button>` for interactive toggles, `<h1>`–`<h3>` in order.
- Set `aria-expanded`/`aria-haspopup` on the mega-menu trigger; `role="menu"` on the panel; `aria-hidden="true"` on duplicated marquee groups, backdrops, and decorative visuals.
- Give logo/icon images real `alt` text (compliance badges carry their name in `alt`); mark purely decorative mocks `aria-hidden`.
- Keep the orange focus ring on inputs (`box-shadow:0 0 0 3px rgba(255,99,0,.1)`) — never remove focus visibility.
- Ensure the header offset works with `scroll-padding-top:120px` for anchor links.

**DON'T**
- Don't rely on color alone for status — pair pill colors with text labels.
- Don't use `<div>` for clickable controls; don't remove `:focus` outlines without a visible replacement.
- Don't let low-alpha muted text drop below legible contrast for essential copy (tertiary `.41` tiers are for labels/decoration, not body).

### 8.7 Copy voice

**DO**
- Write headlines as short imperative triads or "One X. Every Y." parallelism; end fragments with periods.
- Keep body to single dense sentences naming real nouns; use `—`, `·`, `→` per §6.5; quote `"why"`.
- Put the setup in full color and the payoff/twist in `.muted`; bold the concrete payoff with `<b>`; use serif-italic `<em>` for exactly one aspirational word.
- Reuse the product lexicon and the canonical numbers `18 / 11 / 5`; use authentic ID grammar (`IN-42`, `sig_4821`, `deploy-v2.14.3`).
- Keep CTAs tiered: low-commitment primary (`Start free`), human-touch secondary (`Book a demo`), proof tertiary (`See a live investigation`).
- Pick one testimonial-attribution convention and hold it. The source is inconsistent — two authors are generic role+segment, one names a real firm (`Alaris Acquisitions / CEO`). Prefer anonymized role + company segment for new work.

**DON'T**
- Don't use exclamation points or AI-hype words ("revolutionary", "seamless", "game-changing").
- Don't mix testimonial attribution styles within a section; if you name one firm, name them all (or none).
- Don't spell out numbers in stat displays/chips (digits there) or use digits for small prose numbers (spell out under ~20).

### 8.8 Final pre-ship agent checklist

Run every item before shipping a new page:

- [ ] `:root` token block redeclared verbatim, **including `--mono` and `--sans`** (§1.2).
- [ ] All four Google Fonts loaded with `preconnect` (§1.3); `body` base set (§2.5).
- [ ] Exactly one Cormorant H1 (the hero); every other heading is Instrument Serif 400 `-.02em`.
- [ ] Orange appears only as small marks/accents — no large orange fills, no orange body text.
- [ ] Editorial grids use `border:1px solid var(--grid-line)`, strip last col/row via `:nth-child`, and collapse to 1 column by 768px (1100px step for 4-up/3-up).
- [ ] Card media pinned with `margin-top:auto`; all buttons/pills `160px` radius; grid cells sharp.
- [ ] Section rhythm uses `.sec-pad`/`.sec-pad-sm`; container `1336px` + `24px` gutter; head→body gap `48/56px`.
- [ ] Dark and light sections alternate for cinematic pacing.
- [ ] Two easing tokens only; hover `.2s` + `translateY(-1px)`; reveal `.7s`; counters `1400ms`.
- [ ] `prefers-reduced-motion` gated in **both** CSS and JS (canvas, marquee restart, entrances).
- [ ] Semantic HTML + ARIA on mega-menu, marquees (`aria-hidden` duplicates), decorative mocks; real `alt` text; visible focus ring preserved.
- [ ] Every section opens with the universal copy block (eyebrow → headline → subhead); setup full-color, payoff `.muted`.
- [ ] Copy has no exclamation points, no hype words; canonical numbers `18 / 11 / 5`; authentic ID grammar; tiered CTAs; consistent testimonial attribution; one consistent five-phase naming.
- [ ] Status/semantic color used only from the four pill classes (`--ok/--new/--hot/--draft`) with the full `statusPill()` keyword sets (§4.7).
- [ ] Anchor scrolling clears the fixed header (`scroll-padding-top:120px`).

---

## 9. Extended System — About, Finance & Motion Lab pages

The system now spans four routes, not one: the landing page (`/`), an About page (`/about`), a Finance / solutions vertical (`/finance`), and a Motion-graphic lab (`/motion-lab`). All four share the landing's foundations verbatim — the token `:root` block (§1), the four-family type system (§2), the `1336px` `.container` + `24px` gutter and spacing ladder (§3), plus the shared `.footer`/`ft-*` (§4.27) and the reused dark CTA. Everything documented below is what each page **adds** on top of that shell; where a pattern already exists in §1–§8 it is referenced by number, not restated. The Motion Lab (§9.3) is a deliberately distinct *technical sub-aesthetic* of the same brand — axonometric wireframe diagrams, not SaaS cards — carrying its own palette namespace and motion vocabulary while obeying the same restraint rules.

> **Naming note.** About-page components are prefixed `ab-`, Finance `p2-` (ported from `page2.html`), Motion Lab `mg-`/`.cell`. Source citations keep the original filenames (`about.css`, `page2.css`, `core.js`, `motion-graphics-demo.html`, `GUIDE.md`); §9.5 maps those to their React-port locations.

---

### 9.1 About-page components (`ab-*`)

One continuous white (`#fff`) canvas reusing the landing shell — `.container` (§3.1), the `.tag`/`.dot` eyebrow (the dot is **mine-shaft/dark**, not orange: `.dot-halo{background:var(--mine-shaft);opacity:.4}` / `.dot-core{background:var(--mine-shaft)}`, about.css:30–31; only the closing-CTA variant `.ab-cta-halo`/`.ab-cta-core` goes white, about.css:233–234 — no eyebrow dot uses `--blaze-orange` anywhere), the dark `.footer` (§4.27). Two structural constants act as a de-facto grid across the whole page: a **`213.75px` left rail** (`.ab-or-spacer`, `.tag`, `.ab-lead-sidebar`; `214px`/`224px` variants) paired with an **`8px` gutter** — the signature "label column + content column" layout; when a section needs the rail column but no visible eyebrow, the reusable helper `.tag-hidden{opacity:0;pointer-events:none}` (about.css:28 / page2.css:17) holds the column open without rendering a tag. Font is **Inter 300/400/500 only** (about.html:9); headings are weight 400/500 with heavy negative tracking (hero `letter-spacing:-5.76px`, about.css:45). Recurring non-token constants: card/arrow radius `8px`, pill radius `160px`, section rhythm `120px`, dark-panel fills `#1c1b1b`/`#1c1c1c`/`#171717`. The tokens in `:root` (about.css:5–13) are the standard §1.1 set — `--blaze-orange #ff6300`, `--mine-shaft #292929`, `--card-bg #f7f6f5`, `--black #000000`, `--muted-41 rgba(4,3,1,0.41)`, `--muted-59 rgba(3,3,2,0.59)`, `--hairline rgba(34,23,11,0.09)` — no additions.

#### A. Hero — `ab-hero`
Oversized single-line title with an eyebrow tag inline to its left. No motion.
```html
<section class="ab-hero"><div class="container ab-hero-inner">
  <div class="ab-hero-row">
    <div class="tag"><span class="dot">…</span><span class="tag-text">About V7</span></div>
    <h1 class="ab-hero-h1">Humans + AI</h1>
  </div>
</div></section>
```
Key CSS: `.ab-hero-inner{padding:240px 0 120px}` (about.css:38 — the raw file has **no** nav element, so the `240px` is just top rhythm; the shared `SiteNav` is added only in the React port, §9.5); `.ab-hero-row{display:flex;gap:8px;align-items:center}`; `.ab-hero-h1{font-weight:400;font-size:94.9px;line-height:96px;letter-spacing:-5.76px;white-space:nowrap}` (about.css:40–48).

#### B. Mission gallery carousel — `ab-gallery` / `ab-gal-*` / `ab-gcard-*` *(distinctive)*
A mission line over a horizontally-scrolling mixed-width photo carousel with numbered cards and prev/next arrows. Three blocks: head in `.container`, full-bleed carousel, nav back in `.container`.
```html
<section class="ab-gallery">
  <div class="container"><div class="ab-gal-head">
    <div class="tag">…Mission</div>
    <h2 class="ab-gal-title">Our mission is to bring human knowledge…</h2>
  </div></div>
  <div class="ab-gal-carousel"><div class="ab-gal-track">
    <div class="ab-gcard ab-gcard-default">
      <span class="ab-gnum">01</span>
      <div class="ab-gimg-wrap"><img …></div>       <!-- empty wrap = no image -->
      <p class="ab-gcap">Day 2 in Amsterdam…</p>
    </div>
    <div class="ab-gcard ab-gcard-full">
      <img class="ab-gfull" src="…">
      <span class="ab-gnum ab-gnum-light">03</span>
    </div>
  </div></div>
  <div class="container"><div class="ab-gal-nav">
    <button class="ab-gal-arrow">←</button><button class="ab-gal-arrow">→</button>
  </div></div>
</section>
```
| Variant | Class | Size | Layout |
|---|---|---|---|
| Default (caption) | `ab-gcard-default` | `544×725px`, `padding:20px`, `flex-direction:column` (about.css:59) | number top, centered image `386×512` (about.css:63), caption bottom via `.ab-gcap{margin-top:auto}` |
| Full-bleed photo | `ab-gcard-full` | `864×576.72px`, `overflow:hidden` (about.css:66) | `.ab-gfull` fills `100%/100% object-fit:cover`; number is absolute white overlay |

Shared: `.ab-gcard{background:var(--card-bg);flex:none;position:relative}`. Number `.ab-gnum` is `13.2px/500`; `.ab-gnum-light{color:#fff;position:absolute;left:20px;top:20px}`. Caption `.ab-gcap{max-width:400px;font-size:18.7px;line-height:26.4px;letter-spacing:-0.22px}`. **Scroll mechanism (the trick):** `.ab-gal-track{display:flex;gap:10px;height:725px;width:max-content;align-items:flex-start}` (intrinsic-width row taller than the tallest card so mixed heights top-align); `.ab-gal-carousel{overflow-x:auto;padding-left:max(292px,calc((100% - 1336px)/2 + 292px));padding-right:24px}` (about.css:56) — the **`calc` left-pad aligns the first card to the container's inner content edge + 292px** while the carousel bleeds full-width. This is the canonical "content-aligned but overflow-bleeding" carousel pad (compare the identical formula in `p2-bento-row`, §9.2.11). `.ab-gal-arrow{width:56px;height:32px;border:1px solid var(--hairline);border-radius:8px;background:#fff}`. Motion: native horizontal scroll, no keyframes; arrows are manual controls.

#### C. Origin / Vision statement — `ab-origin` / `ab-or-*`
A large opacity-88 statement, a rail-indented hairline divider, then a two-column vision body.
```html
<div class="ab-or-head"><div class="ab-or-spacer"></div>
  <p class="ab-or-statement">…combining its efficiency with human knowledge.
    <span class="muted">We call this Trustworthy AI.</span></p></div>
<div class="ab-or-divider"><span class="ab-or-line"></span></div>
<div class="ab-or-vision"><div class="tag">…Vision</div>
  <div class="ab-or-cols"><div class="ab-or-col"><p class="ab-p">…</p></div>…</div></div>
```
`.ab-or-spacer{width:213.75px;flex:none}` (the reusable rail). `.ab-or-statement{width:888px;opacity:0.88;font-weight:500;font-size:45.9px;line-height:48px;letter-spacing:-1.44px}`, trailing `.muted→var(--muted-41)`. Divider indents past the rail: `.ab-or-divider::before{content:"";width:224px}` then `.ab-or-line{flex:1;height:1px;background:var(--hairline)}` (about.css:79–81). Body: `.ab-or-col{width:424px}`, gap `40px`; `.ab-p{font-size:15.4px;color:var(--muted-59)}`, stacked paras `padding-top:20px`.

#### D. Timeline milestone rail — `ab-timeline` / `ab-tl-*` / `ab-tick*` *(distinctive)*
A horizontally-scrolling company-history rail. Each stop is a **5-tick mini-gauge** above a date + milestone; standalone **year markers** punctuate the flow.
```html
<section class="ab-timeline"><div class="container ab-tl-inner">
  <div class="ab-tl-nav"><button class="ab-tl-arrow">←</button><button class="ab-tl-arrow">→</button></div>
  <div class="ab-tl-viewport"><div class="ab-tl-track">
    <div class="ab-tl-item">
      <div class="ab-ticks">
        <span class="ab-tick ab-tick-on"></span>
        <span class="ab-tick"></span><span class="ab-tick"></span>
        <span class="ab-tick"></span><span class="ab-tick"></span>
      </div>
      <div class="ab-tl-content">
        <span class="ab-tl-date">July 2019</span>
        <span class="ab-tl-milestone">V7 Darwin Beta at CVPR</span>
      </div>
    </div>
    <div class="ab-tl-item ab-tl-year">
      <div class="ab-ticks"><span class="ab-tick ab-tick-on"></span>…</div>
      <div class="ab-tl-content"><span class="ab-tl-date ab-tl-yearlabel">2020</span></div>
    </div>
  </div></div>
</div></section>
```
`.ab-timeline{padding:120px 0}`; `.ab-tl-inner{display:flex;gap:10px;align-items:flex-start}` — the `.ab-tl-nav` (`214px` rail, arrows identical to gallery `56×32`, `border-radius:8px`) sits left; `.ab-tl-viewport{flex:1;overflow-x:auto}` holds `.ab-tl-track{display:flex;gap:24px;width:max-content}` (about.css:92–96). **Tick gauge (signature):** `.ab-ticks{display:flex;gap:6px;height:24px;align-items:flex-end}`; `.ab-tick{width:1px;height:12px;background:var(--hairline)}`; `.ab-tick-on{background:var(--blaze-orange);height:24px}` — first tick is **full-height orange**, marking the moment (about.css:99–101).
| Variant | Class | Width | Content |
|---|---|---|---|
| Milestone | `ab-tl-item` | `min-width:150px` | `ab-tl-date` (13.3px/500 mine-shaft) + `ab-tl-milestone` (13.3px/400 `var(--muted-59)`) |
| Year marker | `ab-tl-item ab-tl-year` | `min-width:90px` | only `ab-tl-date ab-tl-yearlabel` (`var(--muted-41)`) |

`.ab-tl-content{display:flex;flex-direction:column;gap:4px}`; item `gap:20px` separates gauge from text. Native scroll, no keyframes.

#### E. Video banner + cards — `ab-video` / `ab-vid-*` / `ab-vcard*`
Cinematic banner (bg image + vignette, timecode chip, play button) over a row of three dark thumbnail cards. Banner: `.ab-vid-banner{height:172px;background:#1c1c1c;overflow:hidden}`, absolute `.ab-vid-bg` cover, `.ab-vid-vignette = linear-gradient(to bottom, rgba(17,17,17,0) 0%, rgba(17,17,17,0.2) 49%, #1c1c1c 100%)` (about.css:113). Timecode `.ab-vid-time{padding:5px 12px;border-radius:24px;background:rgba(0,0,0,0.2);backdrop-filter:blur(2px)}` with a `7×10` `.ab-play-sm` glyph. Play `.ab-vid-play{width:48px;height:48px;border-radius:160px;background:#fff}`. Cards: `.ab-vid-more{display:flex;gap:4px}`; `.ab-vcard{flex:1;background:#171717}` with `.ab-vcard-time{background:#333332}`, `.ab-vcard-thumb img{width:332px;height:186px}`, `.ab-vcard-title` 17px/500 white.

#### F. Leadership carousel — `ab-lead` / `ab-lcard*` / `ab-lsoc*`
A name **sidebar list** driving a portrait carousel where the **first card is "active"** (full-bleed bleeding portrait, dark gradient, white text) and the rest are muted (small centered portrait on `--card-bg`).
```html
<div class="ab-lead-body">
  <div class="ab-lead-sidebar">
    <div class="ab-lead-name sel"><span class="ab-lead-dot"></span>Alberto Rizzoli</div>
    <div class="ab-lead-name"><span class="ab-lead-dot"></span>Simon Edwardsson</div> …
  </div>
  <div class="ab-lead-carousel"><div class="ab-lead-track">
    <div class="ab-lcard ab-lcard-active">
      <img class="ab-lcard-portrait" src="…">
      <div class="ab-lcard-grad"></div>
      <div class="ab-lcard-overlay">
        <div class="ab-lcard-text">
          <span class="ab-lcard-name light">Alberto Rizzoli</span>
          <span class="ab-lcard-role light">CEO, Co-founder</span></div>
        <div class="ab-lcard-social">
          <a class="ab-lsoc ab-lsoc-white"><img …></a> …</div>
      </div>
    </div>
    <div class="ab-lcard">
      <div class="ab-lcard-pwrap"><img class="ab-lcard-portrait-sm" src="…"></div>
      <div class="ab-lcard-overlay">…<div class="ab-lcard-social">
        <a class="ab-lsoc ab-lsoc-outline">…</a></div></div>
    </div>
  </div></div>
</div>
```
Key CSS (about.css:138–162): `.ab-lead-body{width:1336px;display:flex;gap:8px}`; `.ab-lead-sidebar{width:213.75px}` (the rail). `.ab-lead-name{font-size:14px;color:var(--muted-41);cursor:pointer}` → `.sel{color:var(--mine-shaft)}`; `.ab-lead-dot` is an 8px hollow ring that fills mine-shaft when `.sel`. `.ab-lcard{width:436.78px;height:516.45px;background:var(--card-bg);overflow:hidden}`. **Active:** `.ab-lcard-active .ab-lcard-portrait{position:absolute;top:50%;left:-4%;right:-4%;width:108%;transform:translateY(-50%)}` (over-scaled bleeding portrait) + `.ab-lcard-grad{linear-gradient(to bottom, transparent 55%, rgba(0,0,0,0.55) 100%)}`; text uses `.light` (white / `rgba(255,255,250,0.6)`). **Inactive:** `.ab-lcard-pwrap` centers `.ab-lcard-portrait-sm{width:283.91px;height:317.66px}`; dark text. Social `.ab-lsoc{width:32px;height:32px;border-radius:160px}` in `.ab-lsoc-white` (white fill, hairline border, active card) and `.ab-lsoc-outline` (`border:rgba(255,255,255,0.4)`; overridden to `rgba(4,3,1,0.2)` on non-active, about.css:162).

#### G. Investor / backer wall — `ab-inv` (reuses `ab-lead-body`)
A "backed by" heading, a **logo wall row**, then the *same* sidebar+portrait carousel reused for advisors. Logo wall: `.ab-inv-logo-row{display:flex;gap:8px;align-items:center}` led by an `.ab-or-spacer` rail, then `.ab-inv-logos{display:flex;gap:60px}` of `.ab-inv-logo{width:130px;height:64px}` (`img` `object-fit:contain`). Heading `.ab-inv-title{width:666px;font-size:28.4px}` with `.muted` subtext. Advisor carousel is literally `.ab-lead-body` reused inside `.ab-inv` (`.ab-inv .ab-lead-body{margin-top:40px}`, about.css:175).

#### H. Careers globe — `ab-careers` / `ab-globe*` / `ab-loc`
A "Join the team" stage with a decorative **wireframe globe SVG** behind a bottom-left list of hiring locations with open-count badges. `.ab-careers-inner{width:1320px;position:relative;padding:120px 0;min-height:886px}`. `.ab-globe{position:absolute;left:260px;top:120px;width:800px;height:646px;pointer-events:none}` — inline `<svg viewBox="0 0 646 646">` of nested `circle`/`ellipse` in `stroke:rgba(3,3,2,0.16)` plus two `#ff6300` `r=4` pin dots. `.ab-careers-list{position:absolute;left:0;bottom:120px;width:277px}`; each `.ab-loc{display:flex;gap:4px}` = `.ab-loc-name` (18px) + superscript-style `.ab-loc-num{font-size:11px;align-self:flex-start;margin-top:2px}`.

#### I. Locations (offices) — `ab-loc-sec` / `ab-loc-row*`
Alternating image/address panels, some light, some dark. `.ab-loc-stack{width:1114.25px;gap:4px}` (rail-indented via a leading `.tag`). Each `.ab-loc-row{display:flex;gap:4px}` pairs `.ab-loc-img{width:555.13px;height:555.13px}` (square photo) with `.ab-loc-text{flex:1;background:var(--card-bg);padding:20px;justify-content:space-between}`. Variant `.ab-loc-text.dark{background:#1c1b1b}` flips text white and gives the button a glass fill (`background:rgba(255,255,255,0.11);backdrop-filter:blur(5px)`, about.css:206). Image/text order swaps per row to alternate sides. `.ab-loc-addr` is a stacked 12px address block; `.ab-loc-btn` a 36px "Get directions" pill.

#### J. Newsroom list — `ab-news` / `ab-news-row`
Hairline-separated dated news rows with a category tag and avatar. `.ab-news-list{width:1114.25px}` (rail-indented via `.ab-or-spacer`). `.ab-news-row{display:flex;align-items:center;gap:8px;padding:24px 0;border-top:1px solid var(--hairline)}`. `.ab-news-rtitle{flex:1;font-size:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` (truncates). Trailing `.ab-news-end{width:326.28px;justify-content:space-between}` holds `.ab-news-tag` (News/Partnership/Press release) and `.ab-news-date` (28px round `.ab-news-avatar` + fixed-width `.ab-news-date-txt`).

#### K. Dark CTA — `ab-cta` / `ab-cta-*` *(reused by Finance)*
Full-bleed black closing CTA with a **three-line stacked heading whose lines fade in weight/opacity** and a glass "Request a demo" button with stacked avatars. `.ab-cta{background:#000}`, `.ab-cta-container{min-height:772px;justify-content:center}`. Eyebrow reuses a **white** dot (`.ab-cta-halo`/`.ab-cta-core{background:#fff}`, about.css:233–234). **Staged heading (motion-in-typography):**
- `.l1{font-weight:500;font-size:70.9px;opacity:0.4}`
- `.l2{font-weight:500;font-size:67.9px;opacity:0.7}`
- `.l3{font-weight:300;font-size:66.2px;opacity:1}` (about.css:239–241).

Button `.ab-cta-btn{width:324px;border-radius:33px;background:rgba(255,255,255,0.06);border:1px solid rgba(242,242,242,0.09);backdrop-filter:blur(5px)}` holds overlapping `.ab-cta-avatars` (two 40px circles at `left:0`/`left:32px`), a `.ab-cta-text` label ("Request a demo" / "30 minutes"), and a small `.ab-cta-arrow` chip. This is the **shared closing CTA** — Finance reuses it as-is (§9.2). *(This graded-opacity idiom is the same shape as the landing `.cta-h1` `.45/.72/1` grade, §4.26 — a house pattern, not a new component.)*

---

### 9.2 Finance / solutions-page components (`p2-*`)

A long-form **industry-solutions vertical** (`page2.html`/`page2.css`) sharing the base tokens, `.container` (`width:1336px;margin:0 auto`, page2.css:14), the `.tag`/`.dot` eyebrow (same dark mine-shaft dot as §9.1, `.dot-halo`/`.dot-core` at page2.css:19–20 — not orange), the `ab-cta` CTA (§9.1.K) and `.footer`/`ft-*`. All sections are `width:100%` on `#fff`. Type scale is **Inter 300/400/500 only**; section H2s are `38px/48px, -1.2px`; big display numbers `48–57.2px` with tight `-2px`/`-2.4px`.

> **ADDITIONS to §1 — literal accent + surface constants (Finance).** These are used *inline*, not as `:root` tokens. Flagging them so agents don't invent alternates.

| Constant | Value | Where |
|---|---|---|
| accent orange (interactive) | `#ff683d` | active `p2-ind-tab` (page2.css:41) and `p2-imp-res` result cells (page2.css:149) — the same interactive-orange as the landing active tab (§8.1). **Not** the pitch fill (see next row) |
| pitch orange fill | `linear-gradient(135deg,#ff7a3d,#ff5a1f)` | the `.orange` pitch card only (page2.css:188) — a distinct gradient, **not** `#ff683d` |
| dark card fills | `#1c1c1c` (agent card), `#0e0e0e` (security / dark hero), `#141414` (pitch dark), `#000` (CTA/footer) | dark surfaces |
| radii | `12px` cards · `16px` panels/forms/bento · `20px` security/pitch/hero-visual · `160px` pills | |

#### 1. Logo ticker / marquee — `p2-ticker`
Auto-scrolling monochrome client logos. The masks are **not `<img>`**: each is a `<span class="p2-logo-mask">` whose shape comes from an inline `mask-image` SVG URL, filled `background:var(--mine-shaft);opacity:0.3` so every mark renders as one uniform gray silhouette (page2.css:28–30). Row `.p2-ticker-row{gap:77px;width:max-content}` scrolls via `animation:p2-scroll 40s linear infinite` translating `0 → -50%` (page2.css:25–26); the logo set is duplicated for a seamless wrap. Section `height:224px;overflow:hidden`; each mask `110×110px`. *(Same CSS-mask technique as the footer `ft-chip-logo` LLM chips and distinct from the letter-monogram integrations in §9.2.6.)*
```html
<section class="p2-ticker"><div class="p2-ticker-row">
  <span class="p2-logo"><span class="p2-logo-mask"
    style="-webkit-mask-image:url(assets/logo.svg);mask-image:url(assets/logo.svg)"></span></span>
  <!-- repeat the set, then repeat the whole set again for the -50% loop -->
</div></section>
```

#### 2. Industry tabbed showcase — `p2-ind` *(distinctive)*
Switch between served industries; each swaps a product mockup on the right. Title block (`p2-ind-title → p2-ind-h2` 57.2px + `p2-ind-sub`) over a bordered `p2-ind-showcase{height:668px;border:1px solid var(--hairline);border-radius:16px;overflow:hidden}` split into: `p2-ind-sidebar{width:441px;padding:32px}` (vertical list of `p2-ind-tab` 28.5px `--muted-41`; selected `.active → color:#ff683d`, page2.css:40–41) and `p2-ind-panel{flex:1;position:relative}` (full-bleed `p2-ind-bg` image + absolutely-placed `p2-ind-mockup{left:80px;top:100px;width:805px;box-shadow:0 30px 60px rgba(0,0,0,0.18)}`). **Reusable "app screenshot in HTML" mockup:** `p2-mock-bar` toolbar (`Home`, `p2-mock-title`, `p2-mock-tabs` with active `<b>`, `p2-mock-actions`) above `p2-mock-table` with semantic cell classes — `p2-rn` row number (muted, 32px), `p2-mc` metric, `p2-vc` value (`font-variant-numeric:tabular-nums`), `p2-dc` document (muted-59), `p2-sc` signal (muted-59). Interaction: tab click toggles `.active` and swaps `p2-ind-panel` contents (no JS in the file — agents wire click → active-class + panel swap, the same conversion pattern used site-wide, §9.5).

#### 3. Form hero — `p2-fh`
Lead-capture hero pairing a pitch with an inline contact form. Two-column `p2-fh-inner{gap:80px;padding:100px 0}`: left `p2-fh-left{width:756px}` (`.tag` eyebrow, `p2-fh-h` 38px, `p2-fh-sub`); right `p2-form{width:500px}` (bordered `16px` card) with a `p2-form-bar` header on `--card-bg`, then `p2-form-body` → `p2-form-lead`, stacked `p2-field` labels (`<span>` caption + underline-only `input`, `border-bottom:1px solid var(--hairline)`), `p2-form-priv` fine print, and pill `p2-form-btn{background:var(--mine-shaft);border-radius:160px}`.

#### 4. Benefits metrics + cards — `p2-ben`
`p2-ben-metrics` = flex row of `p2-ben-num`, each a `p2-ben-big` figure (48px) + `p2-ben-desc` (`p2-ben-d1` bold label / `p2-ben-d2` muted line). `p2-ben-cards{display:grid;grid-template-columns:1fr 1fr;gap:8px}`; each `p2-ben-card{border-top:1px solid var(--hairline);min-height:180px}` with `p2-ben-ctitle` (22px) and bottom-anchored `p2-ben-cdesc{margin:auto 0 0}`.

#### 5. AI-agents grid — `p2-agents`
Catalog of specialized agents on **dark cards**. Head (`.tag` + `p2-agents-h2` with `.muted` second line + `p2-agents-sub`), then `p2-agents-grid{grid-template-columns:repeat(3,1fr);gap:4px}`. Each `p2-agent-card{background:#1c1c1c;border-radius:12px;min-height:246px}` opens with `p2-agent-icon{60×60;border-radius:14px;linear-gradient(135deg,#2a2a2a,#3a3a3a)}` (faint white border), then `p2-agent-title` (white) and `p2-agent-desc{rgba(255,255,255,0.5)}`.

#### 6. Integrations grid — `p2-int`
Light bordered grid of connected apps. `p2-int-grid{repeat(3,1fr);gap:8px}`; each `p2-int-card{border:1px solid var(--hairline);border-radius:16px;min-height:244px}` with `p2-int-logo` — a `52×52` rounded square on `--card-bg` holding a **single-letter monogram** (`font-weight:600;font-size:20px`), then `p2-int-title` and `p2-int-desc`. (Contrast the masked-SVG marks of the ticker, §9.2.1.)

#### 7. Impact / social-proof block — `p2-impact`
One section stacking four sub-patterns:
- **Testimonial cards** `p2-tcards → p2-tcard{flex:1;background:var(--card-bg);border-radius:16px;min-height:300px}`: `p2-tcard-top` pairs `p2-tcard-label` with a big `p2-tcard-pct` (40px); `p2-tcard-quote` (19px) pushes `p2-tcard-author` (`p2-tcard-name` + `p2-tcard-role`) to the bottom. *(Keep attribution anonymized role+segment per §6.5.)*
- **Before/After comparison table** `p2-imp-table`: `p2-imp-head` + `p2-imp-row` share `grid-template-columns:2fr 1.2fr 1.2fr 1.4fr` (name / Before / With V7 / Result). Cells `p2-imp-cell` (stacked `<b>` micro-label + value); result column adds `p2-imp-res{color:#ff683d}` (page2.css:149).
- **Stat cards** `p2-stats → p2-stat{background:var(--card-bg);min-height:270px}`: `p2-stat-head` intro, bottom-anchored `p2-stat-num` (56px), `p2-stat-cap`.
- **Security / enterprise band** `p2-sec{background:#0e0e0e;border-radius:20px;padding:40px}` split into `p2-sec-main` (a markup wrapper with no CSS rule of its own — holds `p2-sec-h` 34px white, `p2-sec-sub`, `p2-sec-cta` link) and `p2-sec-badges` — a `flex-wrap` row of pill `p2-sec-badge{border:1px solid rgba(255,255,255,0.12);border-radius:160px}`.

#### 8. FAQ — `p2-faq`
Accordion with a sticky-style left rail. `p2-faq-inner{display:flex;gap:8px}`: left `p2-faq-left{width:213.75px;height:385px}` holds `p2-faq-title` (24px, `.muted` second line) and a bottom-anchored `p2-faq-more{margin-top:auto}` (`p2-faq-more-q` + `p2-faq-contact` link ending in circular `p2-faq-arrow{background:#ebe9e8;border-radius:100px}`). Right `p2-faq-list{flex:1}` = stacked `p2-faq-item{border-top:1px solid var(--hairline);padding:24px 0}` (space-between) each with `p2-faq-q` and a `p2-faq-plus` `+` toggle. *(Same accordion shape as §4.23; this is the two-col + contact-rail variant.)*

#### 9. Hero variants (below the fold)
- **Dark hero** `p2-hero2{background:#0e0e0e}`: `p2-hero2-inner` two-column (`min-height:555px`). Left `p2-hero2-content{width:600px}`: `p2-hero2-eyebrow` (dot `p2-h2-dot` + label), `p2-hero2-h1` (56px white, `.muted = rgba(255,255,255,0.45)`), `p2-hero2-sub`, white pill `p2-hero2-btn`. Right `p2-hero2-visual` = stretch gradient placeholder (`linear-gradient(135deg,#1a1a1a,#2a2a2a);border-radius:20px`).
- **Centered statement** `p2-stmt{width:100%;background:#fff}` (page2.css:175) — the `max-width:888px` centering lives on the inner `p2-stmt-inner{max-width:888px}` (page2.css:176), not on `p2-stmt`: oversized `p2-stmt-h` (40px, `line-height:40px`) + `p2-stmt-p` (20px, `line-height:40px`, `--muted-41`) — a quiet editorial "manifesto" band.

#### 10. Pitch / Before-vs-After — `p2-pitch`
Two-column contrast of the old way vs. the product. `p2-pitch-inner` = two `p2-pitch-col`; each has `p2-pitch-head` (a markup wrapper with no CSS rule of its own — groups `p2-pitch-eyebrow` tag "Before" / "With V7" + `p2-pitch-h` 30px) and a `p2-pitch-card{height:440px;border-radius:20px}` (inner `grid-template-columns:1fr 1fr`, content bottom-aligned). Variants: `.dark = #141414`; `.orange = linear-gradient(135deg,#ff7a3d,#ff5a1f)` (page2.css:188 — a gradient, not the `#ff683d` interactive-orange). Items are `p2-pitch-pill` chips (translucent white, `0.18` on orange) each led by a round `p2-pitch-tick`.

#### 11. Bento grid (horizontally-scrolling rows) — `p2-bentos`
Wide showcase of feature cards across multiple scroll rows. `p2-bentos-h2` (48px) over `p2-bentos-rows` (vertical stack, `gap:8px`). Each `p2-bento-row` is a horizontal scroller: `display:flex;gap:8px;overflow-x:auto;scrollbar-width:none` (webkit scrollbar hidden), edge padding `padding:0 max(292px, calc((100% - 1336px)/2 + 292px))` so cards start aligned to the container and bleed off both sides (page2.css:198–199 — the **same content-aligned-bleed formula as `ab-gal-carousel`**, §9.1.B). Each `p2-bento{width:400px;height:560px;flex:none;background:var(--card-bg);border-radius:16px}`: `p2-bento-text` (`p2-bento-eyebrow`, `p2-bento-title` 22px, `p2-bento-desc`) with bottom-anchored `p2-bento-visual{margin-top:auto;height:300px}`.
```html
<div class="p2-bento-row">
  <div class="p2-bento">
    <div class="p2-bento-text">
      <span class="p2-bento-eyebrow">Eyebrow</span>
      <h4 class="p2-bento-title">Card title</h4>
      <p class="p2-bento-desc">Supporting copy.</p>
    </div>
    <div class="p2-bento-visual"></div>
  </div>
  <!-- more p2-bento cards; row scrolls horizontally, scrollbar hidden -->
</div>
```

> **Reused, do not re-document:** the closing `ab-cta` (§9.1.K) and the `.footer`/`ft-*` (§4.27, incl. masked `ft-chip-logo` LLM chips at `40×40`, filled `#fff`).

---

### 9.3 Motion-graphic system — isometric / wireframe mode (`mg-*` / `.cell`)

A distinct sub-aesthetic of the same brand: **axonometric 3D forms and wireframe construction drawn as precise 2D SVG vector geometry, on a warm-grey ground inside a dashed technical frame, labelled with monospace `[n]` bracket micro-labels, and rationed to a single blaze-orange accent.** It must read like *"a diagram an engineer would draw to explain how the system actually works"* — never a flat SaaS card, never a glowy particle field (GUIDE.md:13–30). Graphics play once on scroll-in, settle, hold, and re-arm when scrolled away and back. It appears two ways: the **standalone demo** (`motion-graphics-demo.html`, inline `<style>`+`<script>`, three hand-built graphics — vault, globe, planes) and the **engine** (`mg/core.js` + `mg/GUIDE.md`, the `MG.register(meta, build)` / `MG.mountAll()` model with shared builders and reveal classes in `core.css`). Both share the same tokens, viewBox, and motion vocabulary — **use the engine model for new work.**

#### 9.3.1 Token set

> **ADDITION to §1 — a distinct palette namespace.** These tokens are introduced by this mode only and are scoped to the Motion Lab page (`.mlab-root`, §9.5); they do **not** replace §1.1. Only 18 are actually declared in the demo's `:root` (`motion-graphics-demo.html:11–30`); the remaining rows — `--ink-2`, `--ink-3`, `--line-hair`, `--on-dark`, `--on-dark-soft`, `--dot-dk`, `--green` — are documented in **GUIDE.md:37–49 only**, and in the demo they surface either as inline hardcoded hexes (`#6c665e` demo:45/54, `#9a948c` demo:40, `#6f6960` demo:305) or via `var(--dot-dk)` in core.js:62; `--green #2f8e5e` appears in *no* provided source. **Hard rule §5:** in engine code use the CSS variables, never hard-coded hexes (GUIDE.md:35) — even where the demo itself hardcodes them. Note `--orange` here is the same `#ff6300` as `--blaze-orange`, and `--mono`/`--ease`/`--spring` echo §1's values under mode-local names.

| Token | Value | Role |
|---|---|---|
| `--orange` | `#ff6300` | THE one accent — focal node, footprint, bracket stat, the "live" element. Never decoration, never a second competing accent |
| `--ink` | `#292929` | heading ink |
| `--ink-2` | `#6c665e` | body copy — inline for `.lead`, `.intro p` (demo:45/54); not a `:root` var in the demo |
| `--ink-3` | `#9a948c` | meta / muted — inline (demo:40); GUIDE.md only |
| `--paper` | `#efece8` | warm-grey cell ground ("Desert Storm, a hair deeper") |
| `--paper-2` | `#f4f1ee` | slightly lighter paper |
| `--frame` | `#d4d0ca` | dashed technical frame color |
| `--form` | `#1b1815` | near-black warm form (mid face) |
| `--form-lit` | `#28241f` | lit / near face |
| `--form-dk` | `#131110` | shaded / far face |
| `--surface` | `#f3f0ec` | light interior tray / readout panel |
| `--line` | `#36312b` | thin construction stroke on light ground |
| `--line-soft` | `rgba(54,49,43,.32)` | 32% construction stroke |
| `--line-hair` | 16% | hairline stroke (GUIDE.md only) |
| `--on-dark` / `--on-dark-soft` | white 82% / 34% | strokes & labels on a dark form (GUIDE.md only) |
| `--dot` | `#8c867d` | inert grey data point (on light) |
| `--dot-dk` | `#6f6960` | grey data point on a dark form — inline fill in the planes graphic (demo:305); used as `var(--dot-dk)` in core.js:62 |
| `--label` | `#8a857d` | mono micro-label |
| `--label-dk` | `#5c574f` | secondary mono label |
| `--green` | `#2f8e5e` | confirm/pass only — use sparingly, orange is the hero (GUIDE.md only; in no provided source) |

```css
--font:  "Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;  /* copy column */
--mono:  "IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;          /* ALL in-graphic labels */
--ease:  cubic-bezier(.22,.61,.36,1);   /* standard settle */
--spring:cubic-bezier(.34,1.4,.5,1);    /* subtle overshoot — spring, don't bounce */
```

#### 9.3.2 Aesthetic rules
1. **Warm-grey ground + dashed frame.** Every graphic sits in a `.cell` (engine `.mg-cell`), with the frame drawn via a pseudo-element; `inset:18px` reserves the frame margin — keep geometry inside it (motion-graphics-demo.html:60–61, GUIDE.md:59–60):
   ```css
   .cell{position:relative;min-height:460px;background:var(--paper);border-radius:14px;overflow:hidden;
         display:flex;align-items:center;justify-content:center}
   .cell::before{content:"";position:absolute;inset:18px;border:1px dashed var(--frame);border-radius:6px;
                 pointer-events:none}
   ```
2. **Isometric projection helper.** Standard 2:1 iso (30°); `x`=grid right, `z`=grid depth, `y`=height up (core.js:41–44, demo:188). Shade faces from **one** light source: near/left `--form-lit`, far/right `--form-dk`, top `--surface` (GUIDE.md:62–66):
   ```js
   const iso = (x,y,z,{ox,oy,s}) => [ ox + (x - z)*0.866*s , oy + ((x + z)*0.5 - y)*s ];
   ```
3. **Mono micro-labels + `[n]` bracket stats.** All in-graphic text is `--mono`, uppercase, tracked `.10–.13em`, `~9–11px`. Corner labels in `--label`/`--label-dk` (`WORKSPACE / ISOLATED`, `RESIDENCY`, `1 REGION · LOCKED`); **orange bracket stats** carry the real number: `[22] CONTAINED`, `[96] AUTHORIZED` (demo:218–220, 262–263, 311–313; GUIDE.md:23–24).
4. **Orange rationed.** Orange marks the single most important thing only — a focal node, the footprint, the live count. Grey point-clouds (`--dot`/`--dot-dk`) carry the bulk; a *few* points go orange (e.g. `orangeIdx=new Set([3,8,13,18])` of 22, or `d%4===0`). Continuous `mg-halo` pulses stay restrained but are **not** strictly one-per-graphic — the reference vault pulses a `pt-halo` on **each** of its 4 orange points (`orangeIdx=new Set([3,8,13,18])`, animated via CSS:84).
5. **Restraint & composition.** Hairline strokes, lots of negative space. One cohesive composition **filling ≥90%** of the `560×420` box, centered, nothing clipped (GUIDE.md:59–60, §5.3). No gradients-as-decoration, no second accent, no em/en dashes in visible text — use `·` or rephrase (GUIDE.md:178).

#### 9.3.3 Motion primitives
**Canonical viewBox: `0 0 560 420`** (`VBW=560, VBH=420`, core.js:11); every graphic is one `<svg>` at this viewBox with `preserveAspectRatio="xMidYMid meet"`.

**Draw-in** — construction strokes draw themselves on. Critical rule: **never rely on SVG `pathLength`** (browsers read `stroke-dasharray:1` as 1px, not 1 path-unit). Compute the real length via `getTotalLength()` into `--len` (core.js:29–36, demo:69–74):
```css
.mg-draw{stroke-dasharray:var(--len,1000);stroke-dashoffset:var(--len,1000);
         transition:stroke-dashoffset .95s var(--ease) var(--dl,0s)}
.is-on .mg-draw{stroke-dashoffset:0}
```
```js
ctx.draw(el, 0.15);   // adds .mg-draw, sets --dl, measures --len for you
```
(The demo's raw class is `.draw`; the engine's is `.mg-draw`.) For a **dashed leader line** (e.g. the globe's callout), use the demo's `.lead`/`.globe .lead` class (demo:96, 255) — **not** `mg-lead`, which in the engine is the *copy lead paragraph* in the left column (core.js:168), not a motion class; running `mg-draw` over a dashed leader would overwrite its dash pattern.

**Reveal-on-scroll (`is-on`, re-arms).** The observer toggles the settled state while the svg is in view and re-arms on scroll-out, so the sequence re-plays each time. The two implementations differ: the **demo's** `replayInView` toggles `is-on` directly at `threshold 0.35` (demo:174–179, 221/264/318), while the **engine's** `core.js:181–183` instead calls `play(ctx)` / `reset(ctx)` at `threshold 0.4`. Reduced-motion and no-IO fallbacks jump straight to the settled `is-on` end-state.
```js
// demo replayInView (demo:177) at threshold 0.35 — the engine's core.js:182
// instead calls play(ctx)/reset(ctx) at threshold 0.4
const io = new IntersectionObserver(([e]) =>
  el.classList.toggle('is-on', e.isIntersecting), { threshold: 0.35 });
io.observe(el);
```

**CSS reveal classes** (attach class + a `--dl` stagger; sequence, never dump at t=0) (GUIDE.md:104–114):
| Class | Effect | For |
|---|---|---|
| `mg-draw` | stroke draws on (needs `--len`) | construction lines, wireframes |
| `mg-rise` | fade + rise | faces, cards, groups |
| `mg-pop` | scale-in from center | nodes, dots, focal marks |
| `mg-drop` | fall in from above | point-cloud settling |
| `mg-slide` | slide + fade | tooltips, labels |
| `mg-grow` | scaleX 0→1 (origin left) | bars, progress, fills |
| `.lead` (demo `.globe .lead`) | dashed leader slides in | leader lines (globe callout) — **not** `mg-lead`, which is the copy lead paragraph, not a reveal class |
| `mg-halo` | continuous restrained pulse | the orange focal mark(s) — one per orange point (the vault runs 4) |
| `mg-live` | single live status dot | one "live" indicator |

Halo keyframe (demo:85): `@keyframes halo{0%,100%{transform:scale(1);opacity:.5}50%{transform:scale(1.5);opacity:0}}`.

**Count-up tallies** — animate a numeric `<text>` with an ease-out, cancel cleanly on reset via a `_playId` guard (core.js:92–107). Call at build time with its own `delay`, never nested in an `at()` beat:
```js
ctx.countUp(node, 96, { delay: 900, dur: 600, prefix:'[', suffix:']' });
```
The demo hand-rolls the same: `[Math.round(v*(1-Math.pow(1-k,2)))]` over `dur=600`, staggered `900 + i*260` ms (demo:319–328).

**JS beat helpers** (core.js:127–131, GUIDE.md:118–126): `ctx.at(ms, fn)` schedules a beat that runs on *every* play and auto-clears on reset; `ctx.onPlay(fn)` / `ctx.onReset(fn)` are lifecycle hooks. Transitions are continuous — never hard-cut or fade-swap between two states. **Motion budget:** the whole sequence settles within ~2–4s, then holds; no infinite loops except restrained `mg-halo`/`mg-live` pulses — one per orange focal point (the vault runs 4, one on each orange node) (GUIDE.md:128–134).

#### 9.3.4 The `MG.register` / `MG.mountAll` authoring model
One graphic = one file `graphics/NN-slug.js` that calls `MG.register(meta, build)` exactly once, appended to `manifest.js` in `NN` order (GUIDE.md:138–162). `MG.mountAll()` walks the registry, builds the copy column + cell from `meta`, constructs the `<svg>` (`560×420`), runs `build(ctx)`, and wires the IntersectionObserver (core.js:154–189). `mountOne` auto-renders the left copy column from `meta` — an index `NN / NN` (`mg-idx`), `mg-eyebrow`, a two-tone `mg-h` heading (second clause muted via `<span class="m">`), the copy lead paragraph `mg-lead`, and a `mg-meta` "Mechanism" row (core.js:160–169) — so `build` only draws geometry.
```js
/* NN · TITLE — domain
   Archetype: <construction>  ·  Mechanism: <animation> */
MG.register(
  {
    slug: 'unique-slug',
    eyebrow: 'Domain label',                       // mono, uppercase-rendered
    title: ['First clause,', 'second clause.'],     // 2nd clause renders muted
    lead:  'One or two concrete sentences. No dashes — use "·".',
    mechanism: 'Short · mechanism · description',
  },
  (ctx) => {
    const { E } = ctx, svg = ctx.svg;               // svg viewBox is 0 0 560 420
    // ...build geometry, attach reveal classes + --dl, schedule ctx.at() beats...
  }
);
```
`ctx` surface (from `buildCtx`, core.js:115–132): `E, H, iso, rng, REDUCED, svg`, plus builders `draw(el,dl)`, `scatter(parent,quad,opts)`, `label(x,y,text,{dk,onDark,anchor,size})`, `bracket(x,y,'[n] LABEL')`, `tip(x,y,k,v,{dl,w})`, `countUp(node,to,opts)`, and beats `at/onPlay/onReset`. Shared builders:
- **`scatter(parent, [TL,TR,BR,BL], opts)`** — uv-maps a deterministic point-cloud into a quad; grey by default, `orange` fraction (default `.18`) go orange, optional `halo`, staggered by `baseDelay + i*stepDelay` (core.js:49–66).
- **`tip(x,y,k,v)`** — dark tooltip: `--form` bg rect (`rx:5`, `128×34`), white key line (`mg-tip-k`), orange sub line (`mg-tip-v`) (core.js:82–90).
- **`rng(seed)`** — deterministic PRNG (`(s*1103515245+12345)&0x7fffffff`) so scatter is stable across reloads (core.js:26).

`MG.mountGrid()` renders every registered graphic in a compact contact-sheet, all forced to play, for triage/screenshots (core.js:193–208).

#### 9.3.5 Recipe — authoring a new motion-graphic cell
1. **Pick a form from the archetype universe** — iso box, wireframe sphere, receding planes, node graph, pipeline, orbit, gauge/arc, bar towers, ladder, funnel, timeline, waveform, racks, concentric rings, odometer board (GUIDE.md:78–82). Vary the *construction*, not just the numbers.
2. **Choose an origin + scale** for iso work: e.g. `ox=280, oy=250, s=30` centers a box in the `560×420` box (demo:186). Verify the bbox fills ≥90% and nothing clips the `18px` frame.
3. **Build geometry into `svg`** from `E()` primitives + `iso()`. Shade faces `--form-lit` / `--form-dk` / `--surface` consistently.
4. **Attach reveal classes with staggered `--dl`** — draw strokes (`ctx.draw`), rise faces (`mg-rise`), drop the point-cloud (`mg-drop`/`scatter`), pop the focal node (`mg-pop`), slide the tooltip (`mg-slide`). Sequence beats so each reads.
5. **Add exactly one orange focal accent** (+ optional `mg-halo` pulse per orange point) and mono labels: corner `label()`s + an orange `bracket()` carrying the real number.
6. **Wire tallies** at build time: `ctx.countUp(node, value, {delay, prefix:'[', suffix:']'})`.
7. **Self-check:** `node --check graphics/NN-slug.js` passes, registers without throwing, reads as V7, reduced-motion end-state is the meaningful one. Append to `manifest.js`.

#### 9.3.6 Content → which graphic (form follows message, GUIDE.md:193–247)
| You need to explain… | Use this graphic | Construction + mechanism | Content anchors (from source) |
|---|---|---|---|
| **Data isolation** ("your data sealed in its own space") | **isometric vault** | iso open box (two shaded walls + `--surface` tray) with an orange dashed **footprint** (`stroke-dasharray:5 4`); point-cloud settles onto the tray | `WORKSPACE / ISOLATED`, `[22] CONTAINED`; footprint `iso(-m,0,-m)…` with `m=0.5` margin (demo:184–222) |
| **Regional data residency** ("pinned to the region you choose") | **wireframe globe + single lit node + tooltip** | `<circle>` silhouette; latitudes `rx=R·cos(φ)` squashed `ry≈rx·0.34`; meridians `rx=R·sin(θ),ry=R`; meridians **draw** → one orange **node** lands → dashed `.lead` leader (demo `.globe .lead`) → `tip` | `cx=250,cy=210,R=150,sq=0.34`; node at `cx+R*0.5, cy-R*0.12`; tooltip `eu-west-1 / CONNECTED`; `RESIDENCY`, `1 REGION · LOCKED` (demo:224–265) |
| **Permission scoping** ("filtered through who may see it") | **receding permission planes with authorized `[n]` counts** | parallelograms offset by constant `(gapX,gapY)`; projection lines to a vanishing point **draw** in; point-cloud thins front→back; counts **tally** down per gate | `gapX=92,gapY=-44`; `LAB=['ACCESS','PERMISSIONS','PERMISSIONS']`, `COUNT=[96,57,7]`, dots `[26,16,6]`; `[n] AUTHORIZED` (demo:267–329) |
| Data flowing end-to-end | pipeline / flow-gates | horizontal stages, travelling pulse | `03 pipeline`, `48 flow-gates` |
| Many tools → one graph | constellation / beam | orbit nodes, spoke-lighting sweep | `05 constellation`, `40 beam` |
| A number climbing to a value | confidence / counter-board | gauge arc or odometer, count-up | `08 confidence`, `26 counter-board` |
| Layered / stacked knowledge | strata / ladder | iso stacked layers rise, connectors draw | `09 strata`, `29 ladder` |
| A hard boundary | wall / shield | boundary line holds, pulses bounce; rings assemble | `12 wall`, `20 shield` |

For the full 50-graphic registry (domains, archetypes, mechanisms), see GUIDE.md:193–247.

---

### 9.4 Content → UI decision rows (extends §7.1)

New content types these pages demonstrate. Same columns as §7.1; rows already in §7.1 (logo marquee, 3-step process, generic FAQ, before/after cost table, plain testimonials, plain lead form, plain bento card, security icon cards) are **not** repeated — use §7.1 for those.

| Raw content you have | UI treatment (component §) | Layout | Font / accent notes | Copy scaffolding |
|---|---|---|---|---|
| **Company history / dated milestones** | Timeline milestone rail (§9.1.D `ab-timeline`) | `214px` nav rail + `overflow-x:auto` viewport; `.ab-tl-track{width:max-content;gap:24px}` | Each stop a 5-tick `.ab-ticks` gauge, first tick full-height `--blaze-orange` `.ab-tick-on`; `ab-tl-date` 13.3px/500, `ab-tl-milestone` `--muted-59`; bare years use `.ab-tl-year`/`.ab-tl-yearlabel` | Date + one-line milestone (`July 2019` · `V7 Darwin Beta at CVPR`); years stand alone as flow markers |
| **Leadership / team roster (one featured)** | Leadership carousel (§9.1.F `ab-lead`) | `.ab-lead-body{width:1336px;display:flex;gap:8px}`: `213.75px` name sidebar + `overflow-x` portrait track | Featured = `.ab-lcard-active` bleeding `.ab-lcard-portrait` (108% width) + `.ab-lcard-grad` + `.light` white text + `.ab-lsoc-white`; others muted `.ab-lcard-portrait-sm` + `.ab-lsoc-outline`; selected name gets `.sel` filled dot | Name list drives the carousel; `name` + `role` (`CEO, Co-founder`); social chips `160px` |
| **Investor / advisor + partner logo wall** | Backer wall (§9.1.G `ab-inv`, reuses `ab-lead-body`) | `.ab-inv-logo-row` led by `.ab-or-spacer` rail, `.ab-inv-logos{gap:60px}` of `.ab-inv-logo{130×64}` (`object-fit:contain`); advisor carousel below | Logos monochrome/contain; `.ab-inv-title{width:666px;font-size:28.4px}` with `.muted` subtext; reuse the §9.1.F card machinery | "Backed by" heading → logo wall → reused leadership-style bios |
| **A set of served industries the user switches** | Industry tabbed showcase (§9.2.2 `p2-ind`) | Bordered `p2-ind-showcase{height:668px;radius:16px}`: `441px` sidebar of `p2-ind-tab` + swapped `p2-ind-panel` (`p2-ind-bg` + absolute `p2-ind-mockup`) | Active tab `#ff683d`; mockup built from `p2-mock-bar` + `p2-mock-table` with `p2-rn`/`p2-mc`/`p2-vc`(tabular-nums)/`p2-dc`/`p2-sc` cells | Tabs = industry names; mockup toolbar uses ID grammar (§6.5); wire click → `.active` + panel swap |
| **Many feature cards across multiple scroll rows** | Multi-row bento (§9.2.11 `p2-bentos`) | Vertical stack of `p2-bento-row` horizontal scrollers; `padding:0 max(292px, calc((100% - 1336px)/2 + 292px))`; scrollbar hidden; `p2-bento{400×560;flex:none;radius:16px}` | `--card-bg` cards, `p2-bento-eyebrow` micro-label, `p2-bento-title` 22px, bottom-anchored `p2-bento-visual{height:300px}` | Eyebrow → title → one-line desc per card; content-aligned bleed (same formula as `ab-gal-carousel`) |
| **Enterprise trust points (dark band)** | Security / enterprise band (§9.2.7 `p2-sec`) | `p2-sec{background:#0e0e0e;radius:20px;padding:40px}`: `p2-sec-main` copy (markup wrapper, no own CSS rule) + `flex-wrap` `p2-sec-badges` | White `p2-sec-h` 34px, `p2-sec-cta` link; pill `p2-sec-badge{border:1px solid rgba(255,255,255,0.12);radius:160px}` | Two-line trust heading + badge pills per standard/control (contrast §7.1 light icon-card treatment) |
| **A catalog of purpose-built AI agents** | Dark agents grid (§9.2.5 `p2-agents`) | `p2-agents-grid{repeat(3,1fr);gap:4px}`; `p2-agent-card{#1c1c1c;radius:12px;min-height:246px}` | Gradient `p2-agent-icon{60×60;radius:14px;linear-gradient(135deg,#2a2a2a,#3a3a3a)}`, white title, `rgba(255,255,255,0.5)` desc | `.tag` + two-line `p2-agents-h2` (`.muted` clause) → icon + title + desc per agent |
| **Third-party apps you connect to (letter marks)** | Light integrations grid (§9.2.6 `p2-int`) | `p2-int-grid{repeat(3,1fr);gap:8px}`; `p2-int-card{border:1px hairline;radius:16px;min-height:244px}` | `p2-int-logo` `52×52` `--card-bg` square, single-letter monogram (`600/20px`); title + desc | Monogram = app initial; distinguish from masked-SVG marquee marks (§9.2.1) |
| **Quantified before/with/result rows** | Impact table (§9.2.7 `p2-imp-table`) | `p2-imp-head`+`p2-imp-row` share `grid-template-columns:2fr 1.2fr 1.2fr 1.4fr` (name/Before/With V7/Result) | Cells `p2-imp-cell` (`<b>` micro-label + value); result column `p2-imp-res{color:#ff683d}` only | Row label + Before value + With-V7 value + orange Result; keep numbers concrete |
| **A featured video + secondary clips** | Video banner + cards (§9.1.E `ab-video`) | `.ab-vid-banner{height:172px;#1c1c1c}` over `.ab-vid-more` flex row of `.ab-vcard{#171717}` | Vignette gradient to `#1c1c1c`; blurred `.ab-vid-time` pill + `160px` white `.ab-vid-play`; `.ab-vcard-thumb img{332×186}` | Timecode chip + play button; `.ab-vcard-title` 17px/500 white per clip |
| **Hiring locations over a world motif** | Careers globe (§9.1.H `ab-careers`) | Absolute stage `min-height:886px`: `.ab-globe{800×646}` wireframe SVG behind bottom-left `.ab-careers-list{width:277px}` | SVG strokes `rgba(3,3,2,0.16)` + two `#ff6300 r=4` pins; `.ab-loc-name` 18px + superscript `.ab-loc-num` 11px badge | "Join the team" → city + open-count badge rows |
| **Physical office addresses (alternating)** | Locations panels (§9.1.I `ab-loc-sec`) | `.ab-loc-stack{width:1114.25px;gap:4px}`; `.ab-loc-row` pairs `.ab-loc-img{555.13×555.13}` + `.ab-loc-text`; swap order per row | Light `--card-bg` default; `.ab-loc-text.dark{#1c1b1b}` flips white + glass button (`rgba(255,255,255,0.11);blur(5px)`) | `.ab-loc-addr` stacked 12px lines + 36px "Get directions" `.ab-loc-btn` pill |
| **A dated news / press feed** | Newsroom list (§9.1.J `ab-news`) | `.ab-news-list{width:1114.25px}` of `.ab-news-row{padding:24px 0;border-top:1px solid var(--hairline)}` | `.ab-news-rtitle` 17px truncates; `.ab-news-tag` category + `.ab-news-date` (28px avatar + fixed-width date) | Title + category tag (News/Partnership/Press release) + avatar/date per row |
| **A mid-page vertical hero (below fold)** | Dark hero variant (§9.2.9 `p2-hero2`) | `p2-hero2{#0e0e0e}` two-col `min-height:555px`: `600px` content + `p2-hero2-visual` gradient panel | White `p2-hero2-h1` 56px (`.muted rgba(255,255,255,0.45)`); `p2-h2-dot` eyebrow; white pill `p2-hero2-btn` | Eyebrow + headline + sub + one CTA; visual is `linear-gradient(135deg,#1a1a1a,#2a2a2a)` placeholder |
| **A one-line thesis / manifesto** | Centered statement (§9.2.9 `p2-stmt`) | `p2-stmt{width:100%;background:#fff}` with the `max-width:888px` centering on inner `p2-stmt-inner` | `p2-stmt-h` 40px `line-height:40px` + `p2-stmt-p` 20px `--muted-41` | Single dense thesis sentence; quiet editorial band (§6.5 voice) |
| **Pain-points vs. gains (two panels)** | Pitch before/after (§9.2.10 `p2-pitch`) | Two `p2-pitch-col`; `p2-pitch-card{height:440px;radius:20px}` with inner `1fr 1fr`, content bottom-aligned | `.dark #141414` vs `.orange linear-gradient(135deg,#ff7a3d,#ff5a1f)` (a gradient, not `#ff683d`); items `p2-pitch-pill` (`0.18` white on orange) led by `p2-pitch-tick` | `p2-pitch-eyebrow` "Before" / "With V7" + `p2-pitch-h` 30px; terse pill fragments |
| **A three-beat closing pitch + booking** | Staged dark CTA (§9.1.K `ab-cta`) | Black `min-height:772px` centered | `.l1/.l2/.l3` graded weight/size/opacity (`500·70.9·0.4` / `500·67.9·0.7` / `300·66.2·1`); glass `ab-cta-btn{radius:33px;blur(5px)}` + `ab-cta-avatars`; white eyebrow dot | Three-beat heading + "Request a demo" / "30 minutes" + `ab-cta-arrow` |
| **Data isolation / sealed workspace** | Motion: isometric vault (§9.3.6) | `560×420` svg iso box, `ox=280 oy=250 s=30`; walls `--form-lit`/`--form-dk`, tray `--surface` | Single `--orange` dashed footprint (`stroke-dasharray:5 4`, `m=0.5`); grey `scatter` point-cloud, few orange (halos on the 4 orange points) | mono `WORKSPACE / ISOLATED` corner + orange `[22] CONTAINED` bracket |
| **Regional data residency** | Motion: wireframe globe (§9.3.6) | `cx=250 cy=210 R=150 sq=0.34`; meridians `mg-draw` → node `mg-pop` → `.lead` (demo `.globe .lead`) → `tip` | One `--orange` lit node at `cx+R*0.5, cy-R*0.12`; everything else `--line`/`--label` | `RESIDENCY`, `1 REGION · LOCKED`; tooltip `eu-west-1 / CONNECTED` |
| **Permission scoping / access gates** | Motion: receding planes (§9.3.6) | Parallelograms offset `gapX=92 gapY=-44`; projection lines `mg-draw`; point-cloud thins front→back; `countUp` per gate | Grey `--dot` bulk; orange only on the live/authorized count | `LAB=['ACCESS','PERMISSIONS','PERMISSIONS']`, `COUNT=[96,57,7]`, dots `[26,16,6]`; orange `[n] AUTHORIZED` |
| **Data flowing end-to-end** | Motion: pipeline / flow-gates (§9.3.6) | Horizontal stages, travelling pulse (`03 pipeline` / `48 flow-gates`) | One orange travelling pulse; grey stage frames | mono stage labels + one orange throughput `[n]` |
| **Many tools → one graph** | Motion: constellation / beam (§9.3.6) | Orbit nodes, spoke-lighting sweep (`05 constellation` / `40 beam`) | One orange focal/hub node, `--dot` satellites | mono node labels + orange hub `[n]` |
| **A number climbing to a value** | Motion: confidence / counter-board (§9.3.6) | Gauge arc or odometer, `ctx.countUp` (`08 confidence` / `26 counter-board`) | Orange arc-fill / final digit only | orange `[n]` bracket carries the real number |
| **Layered / stacked knowledge** | Motion: strata / ladder (§9.3.6) | iso stacked layers `mg-rise`, connectors `mg-draw` (`09 strata` / `29 ladder`) | Orange marks the active/top layer only | mono layer labels + one orange `[n]` |
| **A hard boundary** | Motion: wall / shield (§9.3.6) | Boundary holds, pulses bounce; rings assemble (`12 wall` / `20 shield`) | Orange = the boundary/live-block; grey construction | mono `LOCKED`-style label + orange `[n] CONTAINED` |

---

### 9.5 Multi-page architecture — how to add another page

> *Verification note: the files named below (`main.tsx`, `App.tsx`, `scope-css.mjs`, `SiteNav`, `useSpaLinks`, `useBodyBackground`) live outside the six raw sources cited above and could not be checked against them; this section documents the React port as designed.*

The site is a **multi-page React SPA** on `react-router-dom` v6. `<BrowserRouter>` wraps the app in `src/main.tsx`; `<Routes>` live in `src/App.tsx`. Each non-landing page was ported from raw HTML/CSS/JS by the same conversion pattern — inject the original markup, scope its stylesheet under a page-root class so it can't collide with the global `landing.css`. Follow this recipe exactly so pages stay isolated.

**Routing table (`src/App.tsx`).** `App` calls `useSpaLinks()` and a `useScrollTopOnNavigate()` (scrolls to top on every `pathname` change), then declares:
```tsx
<Routes>
  <Route path="/"           element={<LandingPage />} />
  <Route path="/about"      element={<AboutPage />} />
  <Route path="/finance"    element={<FinancePage />} />
  <Route path="/motion-lab" element={<MotionLabPage />} />
</Routes>
```

**CSS scoping (`scripts/scope-css.mjs`).** Full-page stylesheets are pre-scoped under one root class so multiple page stylesheets coexist in one bundle. Run:
```
node scripts/scope-css.mjs <input.css> <scopeClass> <output.css>
# e.g.  node scripts/scope-css.mjs raw/about.css about-root src/styles/about.css
```
Rules the script applies: `:root` / `html` / `body` → the scope class itself (so page vars and page bg land on the wrapper, not the document); every other selector is prefixed with `.scope `; `@media` / `@supports` recurse into the block; `@keyframes` / `@font-face` pass through untouched (keyframe names are globally unique). The scope classes in use are **`.about-root`**, **`.finance-root`**, **`.mlab-root`** (Motion Lab). Scoped output lives in `src/styles/` (`about.css`, `finance.css`, `motionLab.css`, plus `landing.css`, `sitenav.css`); raw injected markup lives in `src/content/` (`aboutMarkup.html`, `financeMarkup.html`, `motionLabMarkup.html`, `landingMarkup.html`).

**Page component pattern (raw-markup injection).** Import the markup with Vite's `?raw`, wrap it in the page-root `<div>` via `dangerouslySetInnerHTML`, mount the shared `<SiteNav/>` above it, set the body background for the page's lifetime, and import the scoped stylesheet for its side effect:
```tsx
import aboutMarkup from '../content/aboutMarkup.html?raw';
import { SiteNav } from './SiteNav';
import { useBodyBackground } from '../hooks/useBodyBackground';
import '../styles/about.css';                 // scoped under .about-root

export function AboutPage() {
  useBodyBackground('#ffffff');               // restores prev bg on unmount
  return (
    <>
      <SiteNav />
      <div className="about-root" dangerouslySetInnerHTML={{ __html: aboutMarkup }} />
    </>
  );
}
```
`useBodyBackground(color)` (`src/hooks/useBodyBackground.ts`) is required because scoped pages put their vars/bg on the wrapper, not `body` — without it the landing's global `body` background shows at the viewport edges / on overscroll. All three new pages are `#ffffff`.

**Pages that run JS** (e.g. Motion Lab's runtime-built SVG graphics) add a `useEffect` that calls the page's init once on mount:
```tsx
import { initMotionLab } from '../motionlab/initMotionLab';
// ...
useEffect(() => { initMotionLab(); }, []);    // builds the mg/* graphics into .mlab-root
```
This is the port home of the `MG.mountAll()` engine (§9.3.4); the `mg/core.js` + `graphics/*` model lives under `src/motionlab/`.

**Shared nav (`src/components/SiteNav.tsx`).** The converted pages had no header of their own, so they share one slim solid-dark bar (reads on both light and dark bodies), styled by `src/styles/sitenav.css`. It uses router `NavLink`s (active route → `is-active`) from a single `LINKS` array (`/` Home · `/about` · `/finance` · `/motion-lab`) plus a "Book a demo" CTA. Add your new route both here and in the `App.tsx` `<Routes>`.

**In-markup links (`src/routing/useSpaLinks.ts`).** Because page bodies are injected raw HTML, ordinary `<a href="/finance">` links inside them would full-reload. `useSpaLinks()` (called once in `App`) installs a delegated `document` click handler that intercepts internal absolute-path anchors (`href` starting with a single `/`, not `//`) and routes them via `navigate()` instead; it ignores `target="_blank"`, hash anchors, protocol-relative URLs, and modified/non-primary clicks. So author internal links in raw markup as plain `<a href="/about">` — they become SPA navigations for free.

**Recipe — adding a page `/foo`:** (1) write/port `raw/foo.css` and scope it: `node scripts/scope-css.mjs raw/foo.css foo-root src/styles/foo.css`; (2) drop the body markup at `src/content/fooMarkup.html`; (3) create `src/components/FooPage.tsx` on the pattern above (`?raw` import, `.foo-root` wrapper, `<SiteNav/>`, `useBodyBackground`, scoped-CSS import, plus an init `useEffect` if it runs JS); (4) register `<Route path="/foo" element={<FooPage/>} />` in `App.tsx`; (5) add `{ to: '/foo', label: 'Foo' }` to `SiteNav`'s `LINKS`; (6) keep every selector inside `.foo-root` — never emit a bare global selector, or it will leak across pages.
