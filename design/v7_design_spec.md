# V7-Style Design System Specification

A production-ready spec to rebuild a v7labs.com-faithful website. The live site is a **Framer build** ("V7 Go — AI for Private Equity & Finance"): light, warm-neutral, editorial-enterprise, with occasional full-dark bands, a single hot-orange brand accent, fully-rounded pill CTAs, and quiet fade-up motion.

> **Reconciliation note.** The reports disagree on two points; this spec resolves them to the live-DOM evidence:
> - **Brand accent = orange** (`#FF6300` brand-kit / `#FF683D` in-page coral). Older "purple/indigo" and "Blue Ribbon blue" are **stale brand-database data** and were NOT found in the live token set. Use orange.
> - **Heading font = serif** (`Martina Plantijn Light`, weight 300) for editorial headlines + **STK Bureau Sans** (custom grotesque) for everything functional. The signature "Stop reading documents. / Start making decisions." headline mixes both. Free substitutes given throughout.

---

## 1. Brand & Mood Summary

**Essence:** "Precision AI for Institutional Workflows." Serious, enterprise-grade, precision-engineered — V7's own design language is called **"Mission Control"** (lunar-era instrumentation: deliberate, status-driven, high-trust). Not playful, not a gradient startup.

| Attribute | Direction |
|---|---|
| **Personality** | Confident · forward-thinking · technical-yet-accessible · no-hype |
| **Tone words** | precision · enterprise-grade · trustworthy · decision-ready · traceable to source · institutional |
| **Density** | Spacious, minimal, editorial restraint — heavy whitespace, room to breathe |
| **Color discipline** | Near-monochrome charcoal/warm-white + ONE hot orange used **sparingly** (CTAs, highlights, status). Color is functional signal, not decoration |
| **Surfaces** | Light-dominant: white ↔ `#f7f6f5` warm-paper alternating bands, punctuated by full-dark `#171717` bands (hero, metrics strip, final CTA, footer) |
| **Imagery** | Real product-UI screenshots (document extraction, source-tracing tables) floating in soft-shadow cards — NO 3D, NO photography, NO neon glow, NO dark mode |
| **Type feel** | Light-weight large editorial headings, tight negative tracking, `#292929` ink (never pure black) |
| **Motion** | Quiet fade-up reveals, linear hover-pausable marquees, ≤250ms micro-interactions. Deferential to data |

---

## 2. Color Tokens

All values are live-DOM-extracted unless noted. Orange is the brand accent; blue is link-only.

| Token | Hex / Value | Role |
|---|---|---|
| `--bg` | `#FFFFFF` | Page background (body) |
| `--bg-paper` | `#F7F6F5` | Default warm-paper section surface (alternating band) |
| `--bg-paper-warm` | `#FCF8F2` | Warmer cream variant |
| `--bg-paper-alt` | `#F2F0ED` | Faint tinted panel |
| `--surface` | `#FFFFFF` | Cards / raised panels |
| `--surface-alt` | `#F7F7F7` | Subtle panel |
| `--bg-dark` | `#171717` | Dark contrast sections (hero, metrics, footer) |
| `--bg-dark-2` | `#1C1C1C` | Deeper dark panels |
| `--bg-black` | `#000000` | Strongest dark / overlays |
| `--card-dark` | `#333332` | Inset card on dark |
| `--ink` | `#292929` | **Primary text** (V7 "Mine Shaft") — dominant color, never pure black |
| `--ink-strong` | `#1A1A1A` | Strong display ink |
| `--text-muted` | `#8A8A8A` | Secondary text, captions |
| `--text-muted-2` | `#999897` | Muted grey variant |
| `--text-on-dark` | `#FFFFFA` | Warm-white text on dark |
| `--text-on-dark-60` | `rgba(255,255,250,0.60)` | Dimmed headline line on dark (hero line 1) |
| `--text-on-dark-50` | `rgba(255,255,255,0.50)` | Muted subhead on dark |
| `--accent` | `#FF6300` | **Brand orange** (badges, brand emphasis) |
| `--accent-coral` | `#FF683D` | In-page coral (buttons, highlights, hover tint) |
| `--accent-deep` | `#EC580A` | Pressed / deep orange (hover) |
| `--accent-amber` | `#FFBA00` | Amber accent |
| `--link` | `#0099FF` | Interactive link color (live `--framer-link-text-color`) |
| `--positive` | `#8ED78E` | "With V7" positive / after-metric highlight |
| `--success` | `#14A249` | Success status |
| `--error` | `#E53935` | Error status (also `#EA4335`, `#FF2116`) |
| `--data-blue` | `#2684FC` | Categorical chart/icon |
| `--data-violet` | `#7C3AED` | Categorical chart/icon |
| `--data-teal` | `#188585` | Categorical data viz |
| `--border` | `rgba(0,0,0,0.07)` | Hairline divider (light) — most common |
| `--border-12` | `rgba(0,0,0,0.12)` | Slightly stronger hairline |
| `--border-solid` | `#EBEAE9` | Solid card border |
| `--border-dark` | `rgba(255,255,255,0.10)` | Hairline on dark |
| `--glass-fill` | `rgba(255,255,255,0.11)` | Translucent button/nav fill on dark |
| `--overlay` | `rgba(4,3,1,0.41)` | Image overlay scrim |
| `--film` | `rgba(255,255,255,0.03)` | ~3% white film over dark cards |

**Categorical chart hues** (keep distinct, do not theme): `#2684FC` blue · `#7C3AED` violet · `#188585` teal · `#E53935` red · `#2E7D32` green · `#FFBA00` amber · `#CCEEFF`/`#BBDDFF` light-blue UI fills.

**Gradients:** minimal — only subtle radial edge-fade vignettes and dark spotlight masks (e.g. `radial-gradient(54% 54% at 129% 50%, transparent 96%, black 97%)` used as a `-webkit-mask` to feather image edges). Keep surfaces flat/high-contrast; no hero gradient.

```css
:root{
  --bg:#FFFFFF; --bg-paper:#F7F6F5; --bg-paper-warm:#FCF8F2; --bg-paper-alt:#F2F0ED;
  --surface:#FFFFFF; --surface-alt:#F7F7F7;
  --bg-dark:#171717; --bg-dark-2:#1C1C1C; --bg-black:#000000; --card-dark:#333332;
  --ink:#292929; --ink-strong:#1A1A1A; --text-muted:#8A8A8A; --text-muted-2:#999897;
  --text-on-dark:#FFFFFA; --text-on-dark-60:rgba(255,255,250,.60); --text-on-dark-50:rgba(255,255,255,.50);
  --accent:#FF6300; --accent-coral:#FF683D; --accent-deep:#EC580A; --accent-amber:#FFBA00;
  --link:#0099FF; --positive:#8ED78E; --success:#14A249; --error:#E53935;
  --border:rgba(0,0,0,.07); --border-12:rgba(0,0,0,.12); --border-solid:#EBEAE9;
  --border-dark:rgba(255,255,255,.10); --glass-fill:rgba(255,255,255,.11);
  --overlay:rgba(4,3,1,.41); --film:rgba(255,255,255,.03);
}
```

---

## 3. Typography Scale

**Font system** — serif-display + sans-body pairing:

| Role | Real face | Weight | Free substitute |
|---|---|---|---|
| Display / editorial headings | `Martina Plantijn Light` (serif) | **300 only** | **Fraunces** / Newsreader / PT Serif @ 300 |
| Body / UI / sans headings | `STK Bureau Sans Book` (grotesque) | 400, optical 430 | **Inter** / Geist |
| Emphasis / buttons / labels | `STK Bureau Sans Medium` | 500 | Inter 500 |
| Mono (labels, stat tickers, file names, indices) | `PP Neue Montreal Mono` / `DM Mono` / `Fragment Mono` | 500 | **Geist Mono** / JetBrains Mono |

**Signature rules (carry most of the identity):**
- **Letter-spacing always negative**, scaled to size: serif headings `-0.03em` · sans headings `-0.04em` (tightest) · body/UI `-0.01em` · small serif body resets to `0em`.
- **Line-height = 1.0 on ALL display headings** (line-height set equal to font-size → tight stacked look). Body opens to `1.2–1.4`.
- **No uppercase eyebrow system** — eyebrows/labels are sentence-case (in mono or sans), not uppercased + wide-tracked.
- Ink is `#292929`, not black.

### Serif display (Martina Plantijn Light · 300 · `-0.03em` · LH 1.0)

| Role | size / line-height | rem |
|---|---|---|
| Hero / display max | `60px / 60px` (sans variant up to `72/72`) | 3.75rem |
| H1 | `48px / 48px` | 3rem |
| H2 | `40px / 40px` | 2.5rem |
| H3 | `32px / 32px` | 2rem |
| H4 | `28px / 28px` | 1.75rem |
| Serif lead paragraph | `24px / 30px` (LH 1.25) | 1.5rem |

### Sans display track (STK Bureau Sans · 400/430 · `-0.04em` · LH 1.0)
Used where headlines are set in grotesque (e.g. hero line 1, big stat numbers): `72/72`, `64/64`, `52/52`, `48/48`, `44/44`, `40/40`, `36/36`, `32/32`, `28/28` — all `-0.04em`, weight 400–430 (bold emphasis → Inter 700/900).

### Body / UI (STK Bureau Sans Book · 400 · `-0.01em`)

| Role | size / line-height | rem |
|---|---|---|
| Body large | `20px / 26px` | 1.25rem |
| Body | `18px / 24px` | 1.125rem |
| Body default | `16px / 20px` | 1rem |
| Body small | `15px / 19px` | 0.9375rem |
| UI / nav / button / caption | `14px / 20px` | 0.875rem |
| Caption / meta | `12px / 14px` | 0.75rem |
| Micro / fine print | `9–10px / 12px` | — |

**Responsive headline ramp** (hero, both lines): `48 → 44 → 36 → 30px` desktop→mobile.

```css
:root{
  --font-serif:"Fraunces","Martina Plantijn",Georgia,serif;        /* headings · 300 */
  --font-sans:"Inter","STK Bureau Sans",system-ui,-apple-system,sans-serif;  /* body/UI · 400/500 */
  --font-mono:"Geist Mono","DM Mono",ui-monospace,Menlo,monospace; /* labels/numbers */
}
.hero  { font:300 60px/60px var(--font-serif); letter-spacing:-.03em; color:var(--ink); }
h1     { font:300 48px/48px var(--font-serif); letter-spacing:-.03em; }
h2     { font:300 40px/40px var(--font-serif); letter-spacing:-.03em; }
h3     { font:300 32px/32px var(--font-serif); letter-spacing:-.03em; }
h4     { font:300 28px/28px var(--font-serif); letter-spacing:-.03em; }
.lead  { font:300 24px/30px var(--font-serif); letter-spacing:-.03em; }
body,p { font:400 16px/20px var(--font-sans); letter-spacing:-.01em; color:var(--ink); }
.body-lg { font:400 20px/26px var(--font-sans); letter-spacing:-.01em; }
.ui,.nav,.btn { font:500 14px/20px var(--font-sans); letter-spacing:-.01em; }
.eyebrow { font:500 12px/14px var(--font-mono); letter-spacing:-.01em; color:var(--text-muted); } /* sentence case */
.caption { font:400 12px/14px var(--font-sans); letter-spacing:-.01em; color:var(--text-muted); }
strong,b { font-weight:500; }
```

---

## 4. Spacing & Layout System

| Token | Value | Use |
|---|---|---|
| Content max-width | `1200px` | Inner content frame |
| Outer frame | `1336px` | Wider component frame (nav) |
| Page gutter | `24px` (down to `20px` mobile) | Side padding |
| Section vertical padding | `80px` typical (up to `100–120px` large bands) | Band rhythm |
| Major two-up gap | `120px` | Split-half columns |
| Secondary grid gaps | `65px` · `60px` · `48px` · `36px` | Card grids |
| Tight clusters | `16 / 12 / 10 / 8 / 4px` | Chips, inline |
| Card padding | `24px` | Feature tiles |

**Breakpoints (Framer-derived):** desktop base ≤ `1199/1200px` content · tablet→desktop shift at `min-width:900px` · ultra-wide at `min-width:2000px` (cap `1599/1999px`) · mobile content cap `599px`.

**Band rhythm:** alternate `#FFFFFF` ↔ `#F7F6F5`, drop to `#171717` for the metrics strip, final-CTA, and footer.

```css
:root{ --container:1200px; --frame:1336px; --gutter:24px;
  --section-y:80px; --gap-split:120px; --gap-grid:36px; }
.section{ padding:var(--section-y) var(--gutter); }
.container{ max-width:var(--container); margin-inline:auto; width:100%; }
```

**Border-radius scale:**

| Radius | Use |
|---|---|
| `160px` | Large pill CTAs (stadium) |
| `99–100px` | Standard pills, tabs, chips, avatars |
| `40px` | Large media/feature cards (signature soft card) |
| `8 / 10 / 12px` | Standard cards/tiles (10px most common) |
| `7px` | Product screenshots, video frame |
| `6px` | Badges, small chips |

---

## 5. Component Library

### Buttons (all pills, sentence-case, STK/Inter 14–16px)

```css
/* Primary on DARK hero — glass pill */
.btn-primary-dark{
  display:inline-flex; align-items:center; gap:8px;
  background:var(--glass-fill); color:#fff; border:none;
  border-radius:160px; padding:12px 22px;
  font:400 16px/20px var(--font-sans); letter-spacing:-.01em;
  backdrop-filter:blur(4px); cursor:pointer;
  transition:background-color .2s ease, transform .2s ease;
}
.btn-primary-dark:hover{ background:rgba(255,255,255,.18); transform:translateY(-1px); }

/* Primary on LIGHT — solid white pill (e.g. "Book a demo" in hero) */
.btn-white{
  background:#fff; color:var(--ink); border-radius:160px; padding:12px 22px;
  font:400 16px/20px var(--font-sans); box-shadow:0 1px 3px rgba(0,0,0,.04);
  transition:box-shadow .2s ease, transform .2s ease;
}
.btn-white:hover{ transform:translateY(-1px); }

/* Brand/marketing primary on light sections — orange pill */
.btn-orange{
  background:var(--accent-coral); color:#fff; border-radius:100px; padding:12px 22px;
  font:500 14px/20px var(--font-sans); transition:background-color .2s ease, transform .2s ease;
}
.btn-orange:hover{ background:var(--accent-deep); transform:translateY(-1px); }

/* Ghost / text-link CTA — "Browse agents", "Explore..." */
.btn-ghost{
  background:none; border:none; padding:0; cursor:pointer;
  color:var(--ink);                 /* green #14A249 on some "Browse" links */
  font:400 16px/20px var(--font-sans); letter-spacing:-.01em;
  display:inline-flex; align-items:center; gap:6px;  /* trailing → arrow */
}
.btn-ghost:hover{ text-decoration:underline; }
```
Confirmed labels: `Book a demo` · `Get in Touch` · `Watch Keynote` · `Log in` · `Request a demo` (with `30 minutes` sub-label) · `Browse agents` · `Browse integrations` · `Explore doc generation` · `Explore Knowledge Graphs`.

### Cards — soft 6-stop floating shadow (signature)

```css
.card{
  background:#fff; border-radius:10px;            /* 40px for large media cards */
  border:1px solid var(--border);                 /* often shadow-only, no border */
  padding:24px;
  box-shadow:
    0 .5px 1.3px rgba(0,0,0,.01),
    0 1.2px 3.1px rgba(0,0,0,.01),
    0 2.3px 5.8px rgba(0,0,0,.01),
    0 4px 10.5px rgba(0,0,0,.02),
    0 7.5px 19px  rgba(0,0,0,.02),
    0 18px  47px  rgba(0,0,0,.03);
  transition:transform .25s ease, box-shadow .25s ease;
}
.card:hover{ transform:translateY(-4px); }
.card:hover img{ transform:scale(1.05); }
.card__title{ font:400 20px/26px var(--font-sans); color:var(--ink); letter-spacing:-.01em; }
.card__body { font:400 16px/22px var(--font-sans); color:var(--text-muted); }
```
Resting-surface shadow alternative: `0 1px 3px rgba(0,0,0,.04)`.

### Navigation header

```css
.nav{
  position:fixed; top:0; z-index:9; width:100%;
  height:60px; padding:20px 24px;
  display:flex; align-items:center; gap:16px;
  background:transparent;            /* over dark hero → white text/logo */
  font:500 14px/20px var(--font-sans); letter-spacing:-.01em; color:#fff;
}
.nav__inner{ max-width:1336px; margin-inline:auto; width:100%;
  display:flex; align-items:center; justify-content:space-between; }
.nav--scrolled{ background:rgba(23,23,23,.7); backdrop-filter:blur(12px);
  border-bottom:1px solid var(--border-dark); } /* swap-in past hero */
```
- **Layout:** logo left · dropdown triggers (Product · Solutions · Resources · Company) center · action cluster right (`Log in` text link · `Watch Keynote` glass pill · `Get in Touch` white pill).
- **Logo:** grayscale-only "V7"/"V7 Go" SVG wordmark, ~16–18px tall, white on dark. **Never tint the logo orange.**
- **Mega-menu:** Framer popover, `grid-template-columns:repeat(4,1fr)`, sentence-case items, opens on hover.
- **Mobile:** hamburger → sheet; CTA surfaces inside.

### Badges / tags / chips

```css
/* Status badge — soft-square, NOT a full pill */
.badge{
  background:var(--accent); color:#fff; border-radius:6px; padding:2px 6px;
  font:400 12px/14px var(--font-sans); letter-spacing:-.01em;
  backdrop-filter:blur(4px); display:inline-flex; align-items:center;
}
/* Eyebrow tag / chip — full pill, sentence case */
.tag{
  background:transparent; color:var(--text-muted);
  border:1px solid var(--border); border-radius:99px; padding:4px 12px;
  font:400 12px/14px var(--font-sans); letter-spacing:-.01em;
}
```

### Segmented tabs

```css
.tab{ border-radius:99px; padding:8px 16px; font:500 14px/20px var(--font-sans);
  color:var(--text-muted); background:transparent; cursor:pointer; }
.tab--active{ background:#fff; color:var(--ink); box-shadow:0 1px 3px rgba(0,0,0,.04); }
```

### Accordion / FAQ

```css
.accordion__item{ border-bottom:1px solid var(--border); padding:20px 0; }
.accordion__header{ display:flex; justify-content:space-between; align-items:center;
  font:400 18px/24px var(--font-sans); color:var(--ink); cursor:pointer; }
.accordion__icon{ width:20px; height:20px; transition:transform .25s ease; } /* rotates on open */
.accordion__body{ font:400 16px/22px var(--font-sans); color:var(--text-muted); padding-top:12px; }
```

---

## 6. Section-by-Section Page Anatomy

Top → bottom. Dark bands marked **◼**.

| # | Section | Layout | Key content / treatment |
|---|---|---|---|
| 0 | **Nav** ◼(transparent over hero) | logo · center dropdowns · right CTA cluster | 60px, fixed, frosted-on-scroll |
| 1 | **Hero** ◼`#171717` | centered, vertically stacked | Two-tone mixed-type H1: line 1 sans 400 `rgba(255,255,250,.6)` "Stop reading documents." / line 2 serif 300 white "Start making decisions." → subhead (serif 300, 50% white + full-white key phrases) → white "Book a demo" pill → looping muted product `<video>` (mp4, `object-fit:cover`, radius 7px) → stats band |
| 2 | **Mission line** | centered single line | Large serif light: "Shaping the future of investment intelligence" |
| 3 | **Workflow showcase** | 4-col horizontal step flow | Eyebrow "Deal workflows, fully automated" · 40px cards · animated dollar tickers (`$374,372`) |
| 4 | **Performance metric** | 3-col numbered (`01/02/03` mono) | "Pre-qualification time down 65%" |
| 5 | **Accuracy proof** | two-up: copy + file chips | "21x faster. 54% more accurate" · file chips (`.xlsx/.pdf/.pptx` w/ icons, mono filenames) |
| 6 | **Key metrics band** ◼ | 3-col big-number row | `3.6T` AUM · `280K` docs/day · `15K` agents — numbers ~64–72px, fade-up + cascade |
| 7 | **Before / After** | repeated 2-col rows | "before" muted grey → "with V7" `#8ED78E` green (`100+ Hours → <10 Hours`) |
| 8 | **Testimonials** | grid/carousel of 40px quote cards | 8+ verbatim quotes + attributions (Centerline, Pinsent Masons, Star Mountain Capital…) |
| 9 | **Agent library** | multi-col grid (30+ chips), vertical tickers | "Intelligence for capital at scale" · "+280 Agents" · CTA "Browse agents" |
| 10 | **Document generation** | 3-col feature blocks | Editable outputs (PDF/PPTX/Drive/SharePoint) · badge "#4 Globally for Excel on SpreadsheetBench" |
| 11 | **Knowledge / integration layer** | two-up: copy + node graph | "Supporting your deal intelligence layer" · CTA "Explore Knowledge Graphs" |
| 12 | **Integration capacity** | centered stat + chips row | "Over 300 Integrations & MCP's" · CTA "Browse integrations" |
| 13 | **Use-case comparison tables** | 2-col before→after, grouped | ROI per scenario (M&A, Diligence, Prospect Research…) |
| 14 | **Security / trust** | headline + 6-item feature grid | "Enterprise-grade security." · text-bullet trust block (NO cert-badge logos) · CTA "Security & Trust Center" |
| 15 | **Final CTA** ◼ | centered single column | "Build once. / Deploy across the team. Improve over time." (serif up to 72px) · CTA "Request a demo · 30 minutes" |
| 16 | **Footer** ◼`#171717`/`#000` | 7–8 col link grid + logo/social row | Columns: Product · Resources · Skills · Partners · Industries · Company · Use Cases · Legal & Trust · Social (LinkedIn/YouTube/X/GitHub) · credit "Website by Allsite Studio" |

**Footer absent elements (do not add):** no newsletter signup, no physical address, no cert-badge logo row, no visible copyright (placeholder: "© 2026 V7 Ltd").

**Stat-callout treatment:** big bold number (`48–72px`, weight 700–900 or serif 300) + small muted label below; grid-aligned, generous padding.

---

## 7. Motion / Interaction Patterns

Platform = **framer-motion** (replicate output behavior, not literal keyframes). Personality: quiet, premium, fade-**up**, no springs/bounce. Respect `prefers-reduced-motion`.

| Interaction | Duration | Easing | Transform |
|---|---|---|---|
| **Scroll reveal (default)** | 0.6s | `cubic-bezier(.44,0,.56,1)` | `opacity 0→1`, `translateY(20px)→0` |
| Scroll reveal (feature) | 0.6–0.8s | same | `translateY(30px)→0` |
| Scroll reveal (hero) | 0.8–1s | same | `translateY(150px)→0` |
| Stagger between siblings | +60–100ms each | — | gentle cascade |
| Button bg hover | 0.2s | `ease` | bg-color shift |
| Button/card lift | 0.2–0.25s | `ease-out` | `translateY(-1 to -4px)` / `scale(1.02–1.05)` |
| Icon/image entrance pop | ~0.4s | `ease-out` | `scale(.5)→1` |
| Marquee/ticker | 30–45s loop | **`linear`** | `translateX/Y -50%`, hover-pause |
| Nav frosted blur | scroll-linked | — | `backdrop-filter:blur(10–20px)` |

```css
.reveal{ opacity:0; transform:translateY(20px);
  transition:opacity .6s cubic-bezier(.44,0,.56,1), transform .6s cubic-bezier(.44,0,.56,1); }
.reveal.in{ opacity:1; transform:none; }
.reveal--feature{ transform:translateY(30px); }
.reveal--hero{ transform:translateY(150px); }
.stagger>*:nth-child(1){transition-delay:0s}
.stagger>*:nth-child(2){transition-delay:.07s}
.stagger>*:nth-child(3){transition-delay:.14s}

@keyframes ticker{ from{transform:translateX(0)} to{transform:translateX(-50%)} }
.ticker{ display:flex; gap:120px; width:max-content; animation:ticker 40s linear infinite; }
.ticker:hover{ animation-play-state:paused; }     /* duplicate items for seamless loop */

@media (prefers-reduced-motion:reduce){ .reveal,.ticker{ transition:none; animation:none; opacity:1; transform:none; } }
```
- **Reveal trigger:** `IntersectionObserver` threshold ~0.15, `rootMargin:"0px 0px -10%"`, fire-once (no reverse on scroll-up).
- **Marquees (70 ticker nodes):** horizontal logo rows (`gap:120px`), vertical agent columns (often two adjacent columns scroll opposite directions), seamless loop via duplicated content, hover-pause.
- **Hero word reveal:** each word starts `opacity:.001; filter:blur(10px); translateY(10px)` → settles (staggered blur-up).
- **Stat counters:** fade-up + optional count-up tween (~1.2s ease-out) on enter.
- **Parallax:** light only — background layers drift ≤30–60px slower than foreground. NO scroll-pinning/scrollytelling.
- **Frosted glass:** nav + floating chips use `backdrop-filter:blur(4–20px)`; nav blur deepens on scroll.

---

## 8. Imagery / Graphic Style

**Rule:** the "wow" is polished product-UI screenshots floating in soft-shadow cards — NOT illustration, photography, 3D, or neon. Accent colors live *inside* the mockups as semantic status, not as page decoration.

| Aspect | Spec |
|---|---|
| **Primary imagery** | Real app-UI screenshots/mockups (document extraction, source-linked tables, workflow dashboards) as `.webp`/`.png`/`.jpg` |
| **Diagrams** | Process-flow pipelines (sourcing → analyzing → outputs → syncing), before/after comparisons |
| **Numbers-as-graphics** | Big stat typography (`3.6T`, `21x faster`, `54% more accurate`) |
| **Video** | ONE looping muted inline product demo (`<video loop muted playsinline preload="none">`, `object-fit:cover`, radius 7px). No controls, no poster |
| **Icons** | Inline SVG UI glyphs, integration logos, agent icons. Brand logos rendered as genuine monochrome/brand marks |
| **NOT used** | 3D renders · stock/lifestyle photography · abstract gradient/glow blobs · blueprint-grid textures · dark mode |
| **Image framing** | Float on `#f7f6f5`; small radius (`7px` screenshots) or large (`40px` feature cards); soft 6-stop floating shadow; occasional radial edge-fade mask to feather edges |
| **Borders** | Subtle — 1px `rgba(0,0,0,0.07–0.12)`; many surfaces shadow-only, no border |
| **Inside-mockup color** | Semantic: blue `#0099FF`/`#CCEEFF` data · green `#8ED78E` success · red `#E53935` error · amber `#FFBA00` warning |
| **Blur usage** | `filter:blur(10–15px)` on soft background shapes; `backdrop-filter:blur(5–40px)` frosted nav/chips |
| **Logo discipline** | Grayscale-only, generous clear space (≈ logo's own footprint on each side), "make it big or small but give it room to breathe" — never orange |

---

### Build summary

Clone a **light, warm-white (`#F7F6F5`), editorial-enterprise** layout: large light-weight **Fraunces/serif-300 + Inter** headings in `#292929` with tight negative tracking and LH 1.0; real product-UI screenshots floating in soft 6-stop shadows; **one hot orange** (`#FF6300`/`#FF683D`) used sparingly for CTAs/badges with blue (`#0099FF`) for links; full-pill CTAs; alternating white/paper bands dropping to `#171717` for hero, metrics, final-CTA, and footer; quiet 0.6s fade-up reveals + linear hover-pausable marquees. No 3D, no photography, no glow, no dark mode.