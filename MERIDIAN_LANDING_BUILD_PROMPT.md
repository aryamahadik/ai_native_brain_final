# BUILD PROMPT — "Meridian" Landing Page

### A pixel-detailed brief to build ONE marketing site that fuses **V7 Labs** (editorial serif + institutional structure + warm-neutral surfaces) with **OpenAI Codex** (near-black hero + blue→indigo gradient + restrained sans UI + product-app screenshots).

> **How to use this file:** Paste this entire document into Claude Code as the build spec. It is self-contained — it defines the stack, the file tree, every design token, every section top-to-bottom with placement/sizes/copy, every component's CSS, all interactions, responsive rules, accessibility, performance, and an acceptance checklist. Build it in the order given in **§16**. `Meridian` is a **placeholder brand** — rename globally at the end. **Write ORIGINAL copy** in the voice described; do not copy V7's or OpenAI's actual marketing sentences.

---

## 0. THE FUSION THESIS (the one rule that governs every decision)

Both source sites share a grammar (sticky transparent nav → dark hero with a product screenshot → social-proof logos → alternating feature blocks → deep footer). The differences are **surface**, and we resolve every conflict with four rules:

1. **Voice split by role.** The **serif** (Fraunces) owns *editorial* moments — display headlines, H1/H2, pull-quotes, the brand wordmark, section eyebrows, big stat numerals. The **sans** (Inter) owns *everything functional* — H3-and-below, body, labels, data, UI, buttons, nav links. This is exactly V7 (serif headline) + Codex (sans everything else), so the merge reads intentional, not collaged.
2. **One accent, two intensities.** A single **blue→indigo gradient** is the unifying "Codex DNA" injected onto V7's neutral canvas. Warm-neutral surfaces (V7) + cool indigo accent (Codex) = deliberate warm/cool premium tension.
3. **Warm light, cool dark.** Light mode carries a real **warm** cast (`#FAF9F6`, warm ink). Dark mode carries a faint **cool** blue-black (`#08090C`). NEVER make light mode neutral-grey (loses V7) or dark mode warm (loses Codex).
4. **Radius is a negotiated split.** V7 = ~0px flat editorial cards. Codex = 16–24px soft cards. Resolution: **editorial band cards/tables → `4px` (near-flat, V7)**; **product/feature/gradient cards → `16–20px` (soft, Codex)**; **pills always `999px`**. No stray 8–12px on marketing chrome (inputs are the only 10px exception).

The finished page should feel like a **finance-grade institutional AI platform that also builds/ships like a developer tool** — calm, editorial, expensive, with one vivid indigo gradient that "lights up" the product moments.

---

## 1. PROJECT / STACK / FILE TREE

**Stack (do NOT add Tailwind, Framer Motion, clsx, or an icon package):**
- **Next.js 15 (App Router) + React 19 + plain, token-driven CSS.** This is how V7 and Codex marketing pages are actually built (hand-tuned CSS + a sliver of vanilla JS via `IntersectionObserver`). Heavy animation libs would fork the design system and bloat the bundle.
- **Fonts:** `next/font` (self-hosted, subsetted, preloaded, zero-CLS).
- **Icons:** one inline-SVG sprite component (`Icon.js`) — no dependency.
- **Client JS is only tiny "islands":** Reveal, Header (scroll sentinel), StickyTabs, CardRow arrows, mobile nav, theme toggle, number counters. Everything else is a Server Component → static HTML → great LCP.

**Create this tree** (a fresh standalone app; if dropping into an existing Next app, put it under `app/(marketing)/`):

```
app/
  layout.js                 // fonts + <html data-theme> + <body>
  page.js                   // the landing page — Server Component that composes all sections
  landing.css               // ALL tokens + section + component CSS (one file, imported in layout)
  components/
    Header.js               // 'use client' — sticky blur nav + scroll sentinel + mobile menu + theme toggle
    Reveal.js               // 'use client' — IntersectionObserver scroll-reveal wrapper (reused everywhere)
    StickyTabs.js           // 'use client' — left tab rail drives right visual ("See the difference")
    CardRow.js              // 'use client' — horizontal snap-scroll row + arrow buttons
    Faq.js                  //  server-ok — native <details> accordion (JS-free)
    Stat.js                 // 'use client' — number counter that counts up on scroll-in
    Icon.js                 //  inline SVG sprite (logo, chevron, arrow, socials, plus, search, play, check)
    sections/
      Hero.js  ProductShot.js  LogoCloud.js  PromoStrip.js  FeatureBands.js
      SeeTheDifference.js  RawFilesRow.js  UseCases.js  StatsBand.js
      Comparison.js  Testimonials.js  Security.js  FaqSection.js  ClosingCta.js  Footer.js
  data/
    content.js              // ALL copy/nav/footer/faq/features arrays in ONE place (single source of truth)
public/
  fonts/                    // Fraunces[opsz,wght].woff2, Fraunces-Italic[opsz,wght].woff2, Inter.woff2, GeistMono.woff2
  img/                      // hero-product.png/webp, feature-*.png, doc mocks, logo wordmarks (grayscale SVG)
```

**Content lives in `data/content.js`** as exported arrays/objects so the section components stay pure and the copy is editable in one place.

---

## 2. DESIGN TOKENS — the complete system (paste into `landing.css` `:root`)

Everything downstream references these variables. The **accent hex changes between modes** — this is the single most important cross-mode rule (indigo-600 on light for weight, indigo-400 on dark for glow/legibility). Never reuse the same accent hex on both surfaces.

### 2.1 Fonts

```css
:root{
  --font-display:'Fraunces','Newsreader',Georgia,'Times New Roman',serif;
  --font-sans:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
  --font-mono:'Geist Mono','JetBrains Mono','SF Mono',ui-monospace,Menlo,monospace;
}
```
- **Fraunces** = the free stand-in for V7's custom serif (STK Bureau / GT-Sectra territory). Load as a **variable** font (axes: `opsz 9–144`, `wght 100–900`, plus an italic file). **opsz discipline (critical for the V7 look):** on display/H1/H2 set `font-optical-sizing` high (opsz ~120–144) and run the weight **LIGHTER** (340–430) — high-opsz serifs read heavier, so light weight + high opsz gives the sharp, high-contrast, "expensive" editorial cut. Smaller serif uses opsz ~40–72.
- **Inter** = free Söhne substitute (Codex UI voice). Cap weights at **400 / 500 / 600** (never 700+ — matches both brands' restraint). Enable `'liga','calt'`; `'cv11','ss01'` optional.
- **Geist Mono** = tiny code-y captions / stat labels (Codex uses mono heavily).

### 2.2 Type scale (fluid)

```css
:root{
  --fs-display: clamp(48px, 6.5vw, 76px); /* Fraunces opsz144 wght360  lh1.03 ls-.02em  — hero / closing headline */
  --fs-h1:      clamp(40px, 5vw,   56px); /* Fraunces opsz120 wght380  lh1.06 ls-.018em */
  --fs-h2:      clamp(30px, 4vw,   44px); /* Fraunces opsz96  wght400  lh1.10 ls-.014em — section headings */
  --fs-h3:      clamp(22px, 2.4vw, 30px); /* Inter    wght600          lh1.22 ls-.011em — feature-row titles */
  --fs-lead:    clamp(18px, 1.7vw, 22px); /* Inter    wght400          lh1.55 ls-.006em — hero subhead / lead */
  --fs-body-lg: 19px;                     /* Inter    wght400          lh1.6  ls-.006em */
  --fs-body:    17px;                     /* Inter    wght400          lh1.6  ls-.003em — generous body */
  --fs-small:   14px;                     /* Inter    wght400          lh1.5 */
  --fs-label:   12px;                     /* Inter    wght600 UPPER    lh1.35 ls.08em — eyebrows */
  --fs-caption: 10px;                     /* GeistMono wght500 UPPER   ls.06em — micro captions/stat labels */

  --fw-reg:400; --fw-med:500; --fw-semi:600;   /* serif DISPLAY overrides these to 340–430 via wght axis */
  --lh-tight:1.05; --lh-snug:1.2; --lh-normal:1.5; --lh-relaxed:1.6;
  --ls-display:-0.02em; --ls-heading:-0.014em; --ls-body:-0.003em; --ls-label:0.08em;
}
```

### 2.3 Color — LIGHT (default) `html[data-theme="light"]`

```css
html[data-theme="light"]{
  --bg:            #FAF9F6;   /* warm paper — the page */
  --surface:       #FFFFFF;   /* cards/panels */
  --surface-2:     #F4F2ED;   /* warm alt-section band / raised */
  --surface-cream: #FCF8F2;   /* warmest — use-case tinted panels (V7 signature) */
  --surface-sunk:  #EDEAE3;   /* inset wells */
  --text:          #1A1917;   /* near-black WARM ink   (15.8:1 AAA) */
  --text-2:        #57534E;   /* secondary             (7.4:1 AAA) */
  --text-3:        #8A857D;   /* muted / caption       (4.6:1 AA)  */
  --border:        #E4E0D8;   /* hairline warm */
  --border-strong: #D2CCC1;
  --accent:        #4F46E5;   /* indigo-600 — CTA fill / active (6.9:1 on white) */
  --accent-hover:  #4338CA;   /* indigo-700 */
  --accent-weak:   #EEF0FF;   /* indigo tint fill (pills/badges) */
  --accent-text:   #4338CA;   /* links on light — DARKER than fill for AA (7.3:1 AAA) */
  --gold:          #F2B700;   /* V7 highlight gold — headline metric words / chart bars / after-figure */
  --gold-soft:     #FFD866;   /* butter gold — eyebrow dots, subtle highlights */
  --success:       #16794C;   /* positive delta / after-column */
  --warning:       #B45309;
  --danger:        #C0362C;   /* before-column / negative */
  --ring:          rgba(79,70,229,0.35);

  --shadow-sm:0 1px 2px rgba(26,25,23,.06);
  --shadow-md:0 6px 24px rgba(26,25,23,.08);
  --shadow-lg:0 24px 60px rgba(26,25,23,.12);
  --shadow-mock:0 .4px 1.1px rgba(0,0,0,.01),0 2px 5px rgba(0,0,0,.02),0 15.6px 40.8px rgba(0,0,0,.03); /* V7 5-stop ultra-soft screenshot shadow */
  --glow-accent:0 8px 40px rgba(99,102,241,.18);
}
```

### 2.4 Color — DARK `html[data-theme="dark"]`

```css
html[data-theme="dark"]{
  --bg:            #08090C;   /* near-black, faint COOL cast (Codex) */
  --surface:       #101218;
  --surface-2:     #171A22;
  --surface-cream: #14140F;   /* warm-dark option for tinted panels (muted) */
  --surface-sunk:  #0C0D12;
  --text:          #F4F5F7;   /* near-white (17.1:1 AAA) */
  --text-2:        #A9AFBC;   /* secondary (8.2:1 AAA) */
  --text-3:        #6E7482;   /* muted     (4.5:1 AA)  */
  --border:        #21242E;
  --border-strong: #2E323E;
  --accent:        #818CF8;   /* indigo-400 — brighter for dark (7.6:1 AAA) */
  --accent-hover:  #A5B4FC;
  --accent-weak:   rgba(99,102,241,.14);
  --accent-text:   #A5B4FC;   /* link on dark (9.5:1 AAA) */
  --gold:          #FFD866;   /* gold pops brighter on near-black */
  --gold-soft:     #F2B700;
  --success:       #3DDC97;
  --warning:       #F5B14C;
  --danger:        #F26D63;
  --ring:          rgba(129,140,248,0.45);

  --shadow-sm:0 1px 2px rgba(0,0,0,.5);
  --shadow-md:0 8px 30px rgba(0,0,0,.55);
  --shadow-lg:0 30px 80px rgba(0,0,0,.65);
  --shadow-mock:0 30px 80px rgba(0,0,0,.55);
  --glow-accent:0 0 0 1px rgba(129,140,248,.25),0 8px 40px rgba(99,102,241,.35);
}
```

### 2.5 Gradients (define ONCE, reuse; derived from the accent so a theme flip recolors them)

```css
:root{
  --grad-accent:      linear-gradient(135deg,#60A5FA 0%,#6366F1 45%,#4F46E5 100%); /* CTA + brand + app icon */
  --grad-accent-soft: linear-gradient(160deg, rgba(96,165,250,.16), rgba(79,70,229,.10)); /* feature-card wash / hover */
  --grad-text:        linear-gradient(96deg,#818CF8,#60A5FA); /* hero headline text-clip on dark */
  --grad-hero-dark:   radial-gradient(120% 120% at 50% -10%, rgba(99,102,241,.22), transparent 60%); /* Codex hero glow */
}
```
> **Uncertain flag:** exact Codex gradient stops are not published — `#60A5FA→#6366F1→#4F46E5` (blue→indigo→violet, 135°) is a brand-accurate default. Keep unless you find real stops.

### 2.6 Spacing, radius, widths, motion

```css
:root{
  /* spacing — 4px base grid */
  --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px; --sp-5:24px; --sp-6:32px;
  --sp-8:48px; --sp-10:64px; --sp-12:96px; --sp-16:128px; --sp-20:160px;

  /* radius — the negotiated flat(V7) + soft(Codex) system */
  --r-flat:4px;    /* editorial cards, comparison table, badges — V7 near-flat */
  --r-input:10px;  /* inputs & small controls */
  --r-card:16px;   /* product/feature/gradient cards — Codex soft */
  --r-lg:20px;     /* large gradient feature bands, hero product shot */
  --r-icon:18px;   /* app-icon superellipse */
  --r-pill:999px;  /* buttons, eyebrow pills, avatars, dots — everywhere */

  /* widths / measure */
  --w-content:1200px;   /* nav, footer, most sections */
  --w-wide:1320px;      /* full-bleed section content cap */
  --w-prose:68ch;       /* editorial serif reading column */
  --gutter:clamp(20px,5vw,48px);

  /* motion — Codex signature ease-out-expo is the identifiable feel */
  --ease:cubic-bezier(0.16,1,0.3,1);
  --ease-reveal:cubic-bezier(.22,.61,.36,1);
  --dur-fast:150ms; --dur:220ms; --dur-slow:400ms;
}
```

**Accent discipline (2 accents, tightly roled):** **indigo** = primary action / brand / gradient / active state / links (Codex DNA). **gold** = ONLY the finance-native *headline metric* — the single highlighted word in a stat headline, a comparison "after" figure, chart bars, the eyebrow dot (V7 flavor). **Gold never becomes a button.** Greens/reds are reserved for before/after delta semantics only. Everything else colored is indigo.

---

## 3. GLOBAL CSS FOUNDATION (top of `landing.css`)

```css
*,*::before,*::after{box-sizing:border-box;}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%;}
html,body{margin:0;padding:0;}
body{
  background:var(--bg); color:var(--text);
  font-family:var(--font-sans); font-size:var(--fs-body); line-height:var(--lh-relaxed);
  letter-spacing:var(--ls-body);
  -webkit-font-smoothing:antialiased; text-rendering:optimizeLegibility;
  font-feature-settings:'liga' 1,'calt' 1;
}
[id]{scroll-margin-top:96px;}                 /* anchor jumps clear the sticky header */
img,video,svg{max-width:100%;height:auto;display:block;}
a{color:inherit;text-decoration:none;}
button{font:inherit;color:inherit;cursor:pointer;background:none;border:none;}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px;}

/* headings default to serif display voice */
h1,h2{font-family:var(--font-display);font-weight:380;letter-spacing:var(--ls-heading);line-height:var(--lh-snug);font-optical-sizing:auto;}
h3,h4,h5{font-family:var(--font-sans);font-weight:var(--fw-semi);letter-spacing:-.011em;}

/* container */
.lp-inner{max-width:var(--w-content);margin-inline:auto;padding-inline:24px;}
@media (max-width:640px){.lp-inner{padding-inline:20px;}}

/* section rhythm — big breathing room = premium */
main>section{padding-block:clamp(72px,12vh,160px);position:relative;}
.lp-hero,.lp-closing{padding-block:clamp(96px,16vh,200px);}
.band-alt{background:var(--surface-2);}    /* alternating band fill */

/* eyebrow (kicker above every heading) */
.eyebrow{display:inline-flex;align-items:center;gap:8px;font:var(--fw-semi) var(--fs-label)/1.35 var(--font-sans);
  text-transform:uppercase;letter-spacing:var(--ls-label);color:var(--accent-text);
  padding:6px 14px;border:1px solid var(--border);border-radius:var(--r-pill);}
.eyebrow::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--gold-soft);}

/* scroll-reveal */
.reveal{opacity:0;transform:translateY(24px);
  transition:opacity .6s var(--ease-reveal),transform .6s var(--ease-reveal);}
.reveal.is-in{opacity:1;transform:none;}

/* reduced-motion kill switch (mandatory) */
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;
    transition-duration:.001ms!important;scroll-behavior:auto!important;}
  .reveal{opacity:1;transform:none;}
}
```

**Layout law:** every section is `<section>` with a full-bleed background on the section and content inside `.lp-inner`. Ambient glows/gradients go on the section; content stays in `.lp-inner`. Animate **only** `opacity`/`transform` (compositor-only) — never `width/height/top/margin`.

---

## 4. FONT LOADING (`app/layout.js`)

Self-host via `next/font` for zero-CLS. Prefer the **variable** Fraunces so the `size-adjust` fallback metric matches every weight.

```js
import localFont from 'next/font/local';
import { Inter } from 'next/font/google';
import './landing.css';

const fraunces = localFont({
  variable:'--font-display', display:'swap',
  src:[
    { path:'../public/fonts/Fraunces[opsz,wght].woff2', style:'normal' },
    { path:'../public/fonts/Fraunces-Italic[opsz,wght].woff2', style:'italic' },
  ],
});
const inter = Inter({ subsets:['latin'], variable:'--font-sans', display:'swap' });
// Geist Mono via next/font/local → --font-mono (small captions only)

export default function RootLayout({ children }){
  return (
    <html lang="en" data-theme="light" className={`${fraunces.variable} ${inter.variable}`}
          suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
```
Add a tiny **no-flash theme script** in `<head>` that reads `localStorage.theme` (fallback `prefers-color-scheme`) and sets `document.documentElement.dataset.theme` before paint. The Header's theme toggle writes `localStorage.theme` and flips `data-theme` — the whole page recolors via tokens.

---

## 5. THE PAGE — SECTION-BY-SECTION SPEC (top → bottom)

This is the heart of the build. Sections in exact order; each lists **placement, dimensions, structure, copy intent, animation, responsive**. Compose them in `app/page.js`:

```jsx
export default function Page(){
  return (
    <main className="lp">
      <Header/>
      <Hero/>            {/* 2 */}
      <ProductShot/>     {/* 3 */}
      <LogoCloud/>       {/* 4 */}
      <PromoStrip/>      {/* 5 */}
      <FeatureBands/>    {/* 6 heading + 7 alternating bands */}
      <SeeTheDifference/>{/* 8 sticky tabs */}
      <RawFilesRow/>     {/* 9 horizontal card row */}
      <UseCases/>        {/* 10 outcome cards */}
      <StatsBand/>       {/* 11 */}
      <Comparison/>      {/* 12 before/after table */}
      <Testimonials/>    {/* 13 */}
      <Security/>        {/* 14 */}
      <FaqSection/>      {/* 15 */}
      <ClosingCta/>      {/* 16 */}
      <Footer/>          {/* 17 */}
    </main>
  );
}
```

**Section rhythm:** dark hero (2–3) → early social proof (4–5) → light editorial + product body (6–11) → light institutional trust (12–15) → dark closing (16) → dark footer (17). Give **every other body section** the warm `.band-alt` fill so bands separate visually without borders.

---

### SECTION 1 — HEADER / NAV  (`Header.js`)  *[both sites; serif wordmark + gradient CTA]*

- **Behavior:** `position:sticky; top:0; z-index:50;` transparent over the dark hero; on scroll it gains a translucent blurred backdrop + a 1px bottom hairline. Toggle a `.is-stuck` class via an **IntersectionObserver on a 1px sentinel** at the top of the page — NOT a `scroll` listener.
- **Height:** 72px. Inner `.lp-inner` max 1200px. Three-zone flex: `logo · nav · actions`, `justify-content:space-between`.
- **Left:** the **Meridian wordmark in Fraunces** (serif — carries V7's institutional voice inside Codex chrome), ~20px, weight 500, letter-spacing -.01em; a small mark/glyph optional.
- **Center:** Inter 500 15px links — `Product · Solutions · Resources · Company` in `--text-2` → `--text` on hover, each a mega-menu trigger with a tiny chevron (fade + 8px y-translate on open, .2s). (Mega-menu can be a stub panel with grouped links for v1.)
- **Right (cluster, gap 16px):** a **search icon** button; a **theme toggle** (sun/moon); a **"Log in"** text link; and the **primary gradient pill CTA "Request a demo"** — on the hero it embeds **two overlapping 22px circular avatars** (~-8px overlap, 1px ring between) + a right sublabel **"· 30 min"** (V7 friction-reducer). This one component IS the merge: Codex gradient fill + V7 avatars.
- **Mobile (<900px):** hide center links, show a hamburger → full-width slide-down panel (`transform:translateY(-100%)→0`, .3s), focus-trapped, closes on Esc / link tap. Keep the CTA visible.

```css
.lp-head{position:sticky;top:0;z-index:50;height:72px;display:flex;align-items:center;
  background:color-mix(in oklab,var(--bg) 72%,transparent);
  -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);      /* -webkit- FIRST; hardcode 12px NOT a var */
  border-bottom:1px solid transparent;transition:border-color .25s,background .25s;}
.lp-head.is-stuck{border-bottom-color:var(--border);
  background:color-mix(in oklab,var(--bg) 85%,transparent);}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){
  .lp-head{background:var(--bg);}    /* opaque fallback */
}
.lp-head .lp-inner{display:flex;align-items:center;justify-content:space-between;gap:24px;width:100%;}
.nav-links{display:flex;gap:28px;}
.nav-links a{font:var(--fw-med) 15px/1 var(--font-sans);color:var(--text-2);transition:color var(--dur);}
.nav-links a:hover{color:var(--text);}
@media (max-width:900px){.nav-links{display:none;}}
```
> **GOTCHA (Safari):** `backdrop-filter` needs the `-webkit-` prefix AND fails when the blur value is a CSS variable — hardcode `blur(12px)`. Always pair a semi-transparent bg with the blur, and provide the `@supports not` opaque fallback.

---

### SECTION 2 — HERO  (`Hero.js`)  *[V7 structure on Codex dark bg + glow]*

- **Surface:** always the **dark** tokens (`--bg #08090C`) regardless of page theme — the hero is a dark stage. `position:relative; overflow:hidden; text-align:center;` padding `clamp(96px,16vh,200px)` top/bottom (extra top for the fixed header).
- **Ambient glow:** a `::before` radial-gradient (`--grad-hero-dark`) + `blur(40px)`, `pointer-events:none`, sitting behind the content, opacity ~22% (drop to ~18% feel in true dark).
- **Stack (centered, `max-width:820px` inner, gap 24px):**
  1. **Eyebrow pill** with gold dot — e.g. `PRECISION AI FOR INSTITUTIONAL TEAMS`.
  2. **H1 display headline** in Fraunces, `--fs-display`, **stacked over 3 lines** (V7 signature), `line-height:1.04`, `letter-spacing:-.02em`. On this dark stage, clip the headline with **`--grad-text`** (`background-clip:text;color:transparent`). Original copy idea: *"Build the intelligence. / Deploy it everywhere. / Improve it forever."* (write your own in this cadence — do NOT reuse V7's exact line).
  3. **Sub-line in serif** with ONE **italic word** (V7 flourish): *"Precision AI, shaped for how your team decides and \*builds\*."*
  4. **Dual CTA row:** primary **gradient pill "Request a demo"** (52px tall, avatars + "· 30 min") + secondary **ghost pill "Explore Meridian"** (transparent, 1px `rgba(255,255,255,.22)` border).
  5. **Micro caption** in Geist Mono `--fs-caption`: `AVAILABLE ON WEB · MAC · WINDOWS`.
- **Alternate lead-capture variant (optional, only if you have a real form):** replace the CTA row with a glass **form card** — two stacked inputs ("Your name", "Your work email") + full-width gradient pill submit "Get a tailored walkthrough". Use for a demo-request page.
- **Animation:** the whole stack `<Reveal>`-staggers in (eyebrow → h1 → sub → CTAs, `delay={i*80}`). Optional: animate `--grad-accent` background-position on the CTA over 6s for a "live" shimmer (static under reduced-motion).
- **Responsive:** everything center-stacks; H1 `clamp()` already scales; keep max-width 820px.

---

### SECTION 3 — HERO PRODUCT SHOT  (`ProductShot.js`)  *[Codex — the product IS the hero image]*

- **Placement:** immediately below the hero, **overlapping the hero→body seam** (pull up with negative margin, e.g. `margin-top:-80px`). Centered, `max-width:1120px`.
- **The image:** a large **dark app/IDE screenshot** — a three-pane product UI: left thread/nav sidebar · middle conversation/agent panel · right **code-diff or data panel** (red/green diff lines OR a finance data table with columns like `Fund · AUM · Net IRR · DPI · TVPI`). This is the merge of Codex's IDE and V7's LP-table showcase — render a mock that hints at BOTH (an "agent" chat on the left, a data/diff panel on the right).
- **Frame:** `border-radius:var(--r-lg)` (20px), `border:1px solid var(--border)`, `box-shadow:var(--shadow-mock)` (light) or a soft indigo glow on dark, a subtle 1px top inner highlight. Use `next/image` with `priority` (this is the LCP image), set explicit `width`/`height`, export at 2×.
- **Optional stat strip under it:** three inline stats in Geist Mono — `CONTEXT · Unlimited` / `INTEGRATIONS · 300+` / `AGENTS · 120+`.
- **Animation:** `<Reveal>` fade-up; a very subtle parallax/lift is optional (skip for reduced-motion). Optional looping micro-shimmer on a "typing" line inside the mock.

---

### SECTION 4 — LOGO CLOUD  (`LogoCloud.js`)  *[Codex, placed early for social proof]*

- **Placement:** a compact band right after the product shot. Centered.
- **Structure:** a small eyebrow/caption `TRUSTED BY TEAMS AT` (Geist Mono, muted), then a single centered row of **5–6 grayscale customer wordmarks** at **opacity .55**, evenly spaced (`repeat(auto-fit,minmax(140px,1fr))`, gap 48–64px, no borders). Use neutral placeholder wordmarks (SVG) the user can swap.
- **Interaction:** optional hover → full opacity + color. Optional slow marquee (duplicate the list, `translateX(-50%)` `animation:scroll 30s linear infinite`, pause on reduced-motion) — but a static centered row is the safer default.
- **Vertical padding:** ~48–64px (tighter than a full section).

---

### SECTION 5 — PROMO STRIP  (`PromoStrip.js`)  *[Codex conversion pattern — OPTIONAL]*

- Full-width **dark inset band** that breaks the light body (a common OpenAI pattern). Rounded `--r-lg`, `--surface` dark tokens, `padding:32px 40px`, `.lp-inner`.
- **Layout:** headline left (Inter 600, ~20px) + a **pill CTA right** (`justify-content:space-between`, stacks on mobile). Copy idea: *"Get up to $500 in team credits when you start with Meridian."* + `Claim offer` pill.
- **Only include if there's a real offer** — an empty promo reads template-y. Otherwise omit.

---

### SECTION 6 + 7 — SECTION HEADING + ALTERNATING GRADIENT FEATURE BANDS  (`FeatureBands.js`)  *[Codex, with serif headings]*

- **6. Centered heading block:** eyebrow → **serif H2** (`--fs-h2`) e.g. *"The best way to put agents to work."* → a one-line lead. `text-align:center; max-width:720px; margin-inline:auto; margin-bottom:64px`.
- **7. Alternating bands:** **3–4 rows**, each a **soft blue/indigo gradient CARD** (`background:var(--grad-accent-soft), var(--surface); border-radius:var(--r-lg); border:1px solid var(--border); padding:clamp(32px,4vw,56px)`). Internal **2-column grid** (`1fr 1fr`, gap 48–64px): a **product screenshot** on one side, **copy** (serif H2-scale-down heading + Inter body + a "learn more →" text link) on the other. **Sides SWAP each row** (zig-zag reading flow) — odd rows image-left, even rows image-right (use `flex-direction:row-reverse` or `direction` on alternate rows).
- **Row copy ideas (write originals):** "Built to drive real work", "Designed for multi-agent workflows", "Adapts to how your team builds", "Made for always-on background work" (this row's mock = an **"Up next" task list** — stacked rows with status dots/checks + mono labels).
- **Gap between bands:** 24–32px. Each band `<Reveal>` with the image and copy staggered.
- **On dark:** the gradient wash gets a faint indigo inner glow; optional **conic-gradient 1px ring** (see §8 component) on the most important band.
- **Responsive:** 2-col ≥900px; stack (image first) below.

---

### SECTION 8 — "SEE THE DIFFERENCE" STICKY TABS  (`SeeTheDifference.js`)  *[V7 signature block]*

The centerpiece interaction. A **left vertical tab rail drives a right visual panel.**

- **Heading:** centered serif H2 *"See the difference."* + subhead *"Three capabilities, one intelligent hub."* (`margin-bottom:56px`).
- **Grid:** `grid-template-columns:380px 1fr; gap:48px; align-items:start`. Left rail `position:sticky; top:96px`.
- **Left rail (tabs):** stacked buttons (`role=tab`), each = a **title + a short descriptor**. The **active** tab: subtle fill + hairline border + title colored `--accent`; its descriptor **accordion-expands** (`max-height:0→80px, opacity 0→1, .3s`). Inactive tabs muted.
- **Right panel (`role=tabpanel`, `key={active}` remounts → `fadeSwap .4s`):** a distinct visual per tab, mirroring V7:
  1. **Index / "Search beyond RAG"** — a comparison mini-chart: two bar rows (RAG vs Meridian) across **Accuracy** (indigo bars) and **Token usage** (muted bars), Meridian clearly better.
  2. **Integrations / "One hub, all your sources"** — a **circular ring of integration logos** orbiting a central "LLM" node (subtle slow rotation).
  3. **Autonomy / "Knowledge that organizes itself"** — an **entity graph**: a `Contract.pdf` node branching connector lines to entity chips (`John Doe · ACME Inc · Linda Vue · SPEC Inc · Andy Klein`).
  4. **Agents / "Smarter workflows"** — a ring of **colorful gradient tiles** with a "Powered by Agents" center.
- These visuals can be **JSX/SVG mocks** (preferred — theme-aware, crisp) or images.
- **Responsive (<900px):** grid → single column; rail + visual both `position:static`; either the visual moves above each tab, or the whole thing becomes a plain accordion. **Always drop the sticky on mobile — this is the #1 thing that breaks.**

---

### SECTION 9 — "FROM RAW FILES TO STRUCTURED INTELLIGENCE" CARD ROW  (`RawFilesRow.js`)  *[V7]*

- **Heading:** left-aligned serif H2 + a **row of arrow buttons** (‹ ›) on the right of the head.
- **Track:** a **horizontal snap-scroll rail** of **fixed-width cards** (`flex:0 0 320px`) that bleeds to the viewport edge but aligns the first card to the container.
- **~8 cards**, each: a small mono kicker, a **feature title**, a one-line description, and a **mini UI mock** (a tiny doc/table/graph). Titles (write originals in this spirit): Multi-step reasoning · Hierarchical structures · Citation-backed answers · Multi-source unified · Table-native reasoning · Endless hubs · Cross-format search · Live sync.
- **Interaction:** arrows `scrollBy({behavior:'smooth'})`; native trackpad/touch scroll with `scroll-snap-type:x mandatory`; hide the scrollbar; dim arrows at the ends (one throttled `onScroll` reading `scrollLeft/scrollWidth`).
- **Mobile:** card `flex-basis:85vw` so one card + a peek of the next shows.

```css
.lp-track{display:flex;gap:20px;overflow-x:auto;scroll-snap-type:x mandatory;
  padding:4px 24px 24px;scrollbar-width:none;-webkit-overflow-scrolling:touch;
  margin-inline:calc(50% - 50vw);padding-inline:max(24px,calc(50vw - 600px));}
.lp-track::-webkit-scrollbar{display:none;}
.lp-card{scroll-snap-align:start;flex:0 0 320px;min-width:320px;
  border-radius:var(--r-card);padding:24px;border:1px solid var(--border);background:var(--surface);}
@media (max-width:640px){.lp-card{flex-basis:85vw;min-width:85vw;}}
```

---

### SECTION 10 — USE-CASE / OUTCOME CARDS  (`UseCases.js`)  *[V7 — warm cream panels]*

- A grid (or alternating rows) of **outcome cards**, each pairing a **big stat headline** with a **mini document/UI mock** (a fake `Inv Memo.pdf`, `IC Deck.pptx`, `Valuations.xlsx`).
- **Card:** `background:var(--surface-cream); border:1px solid var(--border); border-radius:var(--r-flat); padding:32px; box-shadow:var(--shadow-mock)`. Warm cream is the V7 light-band signature — do not use pure white here.
- **Stat headline:** the **number in `--gold`** (finance-metric color), the rest in `--text`. Copy ideas: *"Pre-qualification time down 65%"*, *"21× faster, 54% more accurate"*, *"3 days → 4 hours"* — each with a one-line label under it.
- **Layout:** `repeat(auto-fit,minmax(280px,1fr)); gap:24px`, or 2–3 alternating full-width rows for more editorial weight. `<Reveal>` staggered.
- Give this section (or the next) the `.band-alt` warm fill.

---

### SECTION 11 — STATS BAND  (`StatsBand.js` + `Stat.js`)  *[both — serif numerals count up]*

- A band (warm `--surface-2`) with **3–4 big stats** in a row. Each: a **`--font-display` numeral** (opsz 96, 44–54px) that **counts up when scrolled into view**, and a small Geist-Mono uppercase label under it.
- Copy ideas: `$40B AUM on platform` · `2.1M documents/day` · `120+ agents live` · `18 integrations`.
- **Counter:** `Stat.js` is a client island — an `IntersectionObserver` fires once, then `requestAnimationFrame` tweens 0→target over ~1.2s with an ease-out; respects reduced-motion (show final immediately).
- Layout `repeat(auto-fit,minmax(180px,1fr)); gap:48px; text-align:center`.

---

### SECTION 12 — BEFORE/AFTER COMPARISON TABLE  (`Comparison.js`)  *[V7 institutional trust device]*

- A **warm-grey band**. Left: a big serif headline + one pull-stat (e.g. *"35%"* in `--gold`) + a short quote. Right (or below): the **comparison table**.
- **Table rows:** `left label · Before cell · After cell · optional green delta chip`. Before = muted `--text-3`, **struck-through**; After = `--accent` or `--gold`; delta chip = `--success` on `color-mix(--success 12%, transparent)` pill. **Hairline row dividers, no zebra, `--r-flat`.**
- Row copy ideas: `Data-room review · 100+ hrs → <10 hrs · ↓90%`, `Analysis cost · $2.5M → $100K · ↓96%`, `Memo drafting · 5–7 hrs → 15 min`.
- `<Reveal>` rows staggered.

---

### SECTION 13 — TESTIMONIALS + CASE STUDIES  (`Testimonials.js`)  *[V7]*

- **Two big pull-quotes** side by side (or stacked), each: a large **serif quote** (with ONE italic word for flourish), then attribution (avatar + name + role + firm). Write original quotes.
- Below: **3 case-study cards** — each a big stat (`200+`, `3×`, `137%` — number in `--gold`) + a one-line outcome sentence. `--r-flat` cards, hairline borders.
- Layout: quotes `grid 1fr 1fr` ≥900px; case cards `repeat(auto-fit,minmax(260px,1fr))`. `<Reveal>` staggered.

---

### SECTION 14 — ENTERPRISE-GRADE SECURITY  (`Security.js`)  *[V7 institutional depth]*

- Serif H2 *"Enterprise-grade security."* + a short paragraph + a **"Security & Trust Center →"** text link.
- **Compliance badges row:** SOC 2 · GDPR · HIPAA · ISO 27001 as small **monochrome logo tiles** (`--r-flat`, greyscale).
- **Checklist** (two columns): `Encrypted end-to-end`, `Audited & penetration tested`, `Fine-grained access controls`, `In-house security team`, `Audit logs on every workflow`, `Your data stays yours` — each with a small check icon in `--accent`.
- Layout: heading left, badges + checklist right (or stacked on mobile).

---

### SECTION 15 — FAQ  (`FaqSection.js` + `Faq.js`)  *[both — native `<details>`, JS-free]*

- Left: a small heading *"Have questions?"* + a "Contact us →" link. Right: the **accordion**.
- **Accordion:** native `<details>/<summary>` (keyboard + screen-reader for free — no ARIA wiring). Each row: `border-bottom:1px solid var(--border)`; summary `padding:22px 4px; font: Inter 550 18px`; a **`+` icon that rotates 45°→× on `[open]`**. Body = answer in `--text-3`, `max-width:68ch`.
- 5–6 questions (write originals): file types & limits · mixing sources · how it differs from RAG/semantic search · agents & knowledge hubs · security & data residency · pricing/onboarding.
- Modern smooth open via `::details-content { transition:height .3s; }` (falls back to instant — fine).

```css
.lp-faq-item{border-bottom:1px solid var(--border);}
.lp-faq-q{display:flex;justify-content:space-between;align-items:center;gap:16px;
  padding:22px 4px;font:550 18px/1.3 var(--font-sans);list-style:none;cursor:pointer;}
.lp-faq-q::-webkit-details-marker{display:none;}
.lp-faq-ico{transition:transform .25s var(--ease);font-size:22px;color:var(--text-3);}
.lp-faq-item[open] .lp-faq-ico{transform:rotate(45deg);}
.lp-faq-a{padding:0 4px 22px;color:var(--text-3);line-height:1.6;max-width:68ch;}
.lp-faq-item::details-content{height:0;overflow:clip;transition:height .3s,content-visibility .3s allow-discrete;}
.lp-faq-item[open]::details-content{height:auto;}
```

---

### SECTION 16 — CLOSING CTA HERO  (`ClosingCta.js`)  *[V7 structure + Codex glow — mirrors §2]*

- A **dark** band directly above the footer. Eyebrow pill → **serif stacked headline** (mirror the hero's 3-line cadence, different words) → **gradient pill CTA "Request a demo · 30 min"** with avatars. Strong ambient glow (`--grad-hero-dark`, opacity ~26%).
- `text-align:center`, `padding:clamp(96px,16vh,200px)`.

---

### SECTION 17 — FOOTER  (`Footer.js`)  *[V7's deeper multi-column, always dark]*

Its own tall section, **always the dark tokens** (footer is dark even in light mode — the V7 pattern).

1. **Top band:** giant **serif statement** left — *"AI platform, purpose-built for teams."* — + a **gradient pill "Book a demo"** right/below.
2. **Column band:** the wordmark + a short brand blurb (left), then **6 link columns**: **Platform · Resources · Industries · Updates & Security · Use Cases · Company**. Column headings = Inter 500 11–12px UPPERCASE `rgba(255,255,255,.4)`; links = 14px `rgba(255,255,255,.6)` → white on hover. `grid:repeat(auto-fit,minmax(160px,1fr)); gap:40px`.
3. **"Use your preferred LLM" strip:** a horizontal row of grayscale LLM-provider wordmarks.
4. **Legal bar** (1px `rgba(255,255,255,.1)` top hairline): left = `Terms · Privacy · Cookie Declaration` + a small credit; right = monochrome **social line icons** (LinkedIn, YouTube, X, GitHub).
5. **Cookie-consent banner** slides up from bottom-of-viewport on first visit (accept/decline, remembers in `localStorage`).

Put all footer link labels in `data/content.js`.

---

## 6. COMPONENT LIBRARY — exact CSS specs

**Primary CTA pill (gradient — the merge in one component):**
```css
.btn{display:inline-flex;align-items:center;gap:10px;height:52px;padding:0 28px;
  border-radius:var(--r-pill);font:var(--fw-med) 16px/1 var(--font-sans);
  transition:filter var(--dur) var(--ease),transform var(--dur) var(--ease),box-shadow var(--dur);}
.btn--primary{background:var(--grad-accent);color:#fff;box-shadow:var(--glow-accent);}
.btn--primary:hover{filter:brightness(1.06);transform:translateY(-1px);}
.btn--ghost{background:transparent;color:var(--text);border:1px solid var(--border-strong);}
.btn--ghost.on-dark{border-color:rgba(255,255,255,.22);color:#fff;}
.btn .avatars{display:flex;} .btn .avatars img{width:22px;height:22px;border-radius:50%;
  border:1px solid rgba(255,255,255,.6);margin-left:-8px;} .btn .avatars img:first-child{margin-left:0;}
.btn .sub{opacity:.8;font-size:14px;}
```
- **Text link with arrow:** `color:var(--accent-text)`, a trailing "→" that `translateX(4px)` on hover.

**Eyebrow pill** — see `.eyebrow` in §3 (gold dot, hairline border, uppercase Inter 12px).

**App icon (Codex mark, for the hero or a feature):**
```css
.app-icon{width:80px;height:80px;border-radius:var(--r-icon);background:var(--grad-accent);
  display:grid;place-items:center;box-shadow:var(--glow-accent);} /* superellipse-ish */
```

**Editorial card (V7):** `background:var(--surface);border:1px solid var(--border);border-radius:var(--r-flat);padding:32px;` product mocks add `box-shadow:var(--shadow-mock)`; no glow.

**Gradient feature card (Codex):**
```css
.feat-band{background:var(--grad-accent-soft),var(--surface);border:1px solid var(--border);
  border-radius:var(--r-lg);padding:clamp(32px,4vw,56px);
  display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center;}
.feat-band:nth-child(even){direction:rtl;} .feat-band:nth-child(even)>*{direction:ltr;} /* swap sides */
@media (max-width:900px){.feat-band{grid-template-columns:1fr;direction:ltr;}}
```

**Conic gradient ring (the "AI product" glow border — use sparingly):**
```css
.glow-ring{position:relative;}
.glow-ring::before{content:'';position:absolute;inset:0;border-radius:inherit;padding:1px;
  background:conic-gradient(from 180deg,var(--accent),transparent 40%,transparent 60%,var(--accent));
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  -webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none;}
```

**Ambient glow (behind hero/cards):**
```css
.glow-host{position:relative;overflow:hidden;}
.glow-host::before{content:'';position:absolute;inset:-20% -10% auto -10%;height:520px;z-index:0;
  background:radial-gradient(60% 60% at 50% 0%,color-mix(in oklab,var(--accent) 26%,transparent),transparent 70%);
  filter:blur(40px);pointer-events:none;}
.glow-host>*{position:relative;z-index:1;}
```

**Inputs:** `background:var(--surface); border:1px solid var(--border-strong); border-radius:var(--r-input); height:52px; padding:0 16px;` focus → `border-color:var(--accent); box-shadow:0 0 0 3px var(--ring)`.

**Badge / tag pill:** `border-radius:var(--r-pill); background:var(--accent-weak); color:var(--accent-text); font:var(--fs-label); padding:4px 12px;`

**Vertical tabs** — see the `StickyTabs` CSS in §7.

**Stat numeral:** `font-family:var(--font-display); font-size:clamp(40px,5vw,54px); font-optical-sizing:auto; letter-spacing:-.02em; line-height:1;` label = `font:var(--fw-med) var(--fs-caption) var(--font-mono); text-transform:uppercase; letter-spacing:.08em; color:var(--text-3);`

---

## 7. CLIENT-ISLAND CODE (ready to adapt)

**`Reveal.js`** — the workhorse, wraps every section/grid child:
```jsx
'use client';
import { useEffect, useRef, useState } from 'react';
export default function Reveal({ children, as:Tag='div', className='', delay=0 }){
  const ref=useRef(null); const [shown,setShown]=useState(false);
  useEffect(()=>{ const el=ref.current; if(!el) return;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){ setShown(true); return; }
    const io=new IntersectionObserver(([e])=>{ if(e.isIntersecting){ setShown(true); io.disconnect(); }},
      { threshold:0.15, rootMargin:'0px 0px -10% 0px' });
    io.observe(el); return ()=>io.disconnect();
  },[]);
  return <Tag ref={ref} style={delay?{transitionDelay:`${delay}ms`}:undefined}
    className={`reveal ${shown?'is-in':''} ${className}`}>{children}</Tag>;
}
```

**`StickyTabs.js`** (click-driven — recommended for "See the difference"):
```jsx
'use client';
import { useState } from 'react';
export default function StickyTabs({ items }){
  const [active,setActive]=useState(0);
  return (
    <section className="lp-tabs"><div className="lp-inner lp-tabs-grid">
      <ul className="lp-tablist" role="tablist" aria-orientation="vertical">
        {items.map((it,i)=>(
          <li key={it.id}>
            <button role="tab" aria-selected={i===active}
              className={`lp-tab ${i===active?'is-active':''}`} onClick={()=>setActive(i)}>
              <span className="lp-tab-title">{it.title}</span>
              <span className="lp-tab-desc">{it.desc}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="lp-tabvisual" role="tabpanel" key={active}>{items[active].visual}</div>
    </div></section>
  );
}
```
```css
.lp-tabs-grid{display:grid;grid-template-columns:380px 1fr;gap:48px;align-items:start;}
.lp-tablist{position:sticky;top:96px;display:flex;flex-direction:column;gap:8px;}
.lp-tab{display:flex;flex-direction:column;gap:4px;text-align:left;width:100%;
  padding:16px 18px;border-radius:14px;border:1px solid transparent;
  transition:background .25s,border-color .25s;}
.lp-tab:hover{background:color-mix(in oklab,var(--bg),var(--text) 4%);}
.lp-tab.is-active{background:color-mix(in oklab,var(--bg),var(--text) 6%);
  border-color:color-mix(in oklab,var(--text) 10%,transparent);}
.lp-tab.is-active .lp-tab-title{color:var(--accent);}
.lp-tab-title{font:var(--fw-semi) 18px/1.3 var(--font-sans);}
.lp-tab-desc{font-size:14px;color:var(--text-3);max-height:0;overflow:hidden;opacity:0;
  transition:max-height .3s,opacity .3s;}
.lp-tab.is-active .lp-tab-desc{max-height:80px;opacity:1;}
.lp-tabvisual{position:sticky;top:96px;border-radius:18px;overflow:hidden;
  border:1px solid var(--border);background:var(--surface);animation:fadeSwap .4s var(--ease);}
@keyframes fadeSwap{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:none;}}
@media (max-width:900px){.lp-tabs-grid{grid-template-columns:1fr;}.lp-tablist,.lp-tabvisual{position:static;}}
```

**`CardRow.js`** (arrows + scroll-snap): use the `.lp-track/.lp-card` CSS from §5-9; `nudge(dir){ track.current?.scrollBy({left:dir*360,behavior:'smooth'}); }`.

**`Header.js`** essentials: a 1px sentinel `<div>` at the very top; an `IntersectionObserver` on it toggles `.is-stuck` on the header. Theme toggle writes `localStorage.theme` + flips `document.documentElement.dataset.theme`. Mobile hamburger toggles a `.is-open` class on a slide-down panel; close on Esc / link click; trap focus.

**`Faq.js`** — pure `<details>`, zero JS (see §5-15 CSS).

**`Stat.js`** — `IntersectionObserver` (once) → `requestAnimationFrame` tween 0→target with ease-out; reduced-motion shows the final value immediately.

---

## 8. INTERACTION & ANIMATION MODEL (what fires on what)

- **Scroll reveal (every section):** one-shot `IntersectionObserver` per element, `threshold:0.15`, `rootMargin:'0px 0px -10% 0px'` (reveals slightly before fully in view), `disconnect()` after first fire. Stagger grids with `delay={i*80}`. **Never** bind `scroll` listeners for reveal.
- **Header:** sentinel-driven `.is-stuck` (blur + hairline). Mega-menus fade + 8px slide, .2s.
- **Sticky tabs:** click → active index → visual `key`-remounts (`fadeSwap`). (Optional Codex "pinned visual" variant: visual `position:sticky; top:96px`, IO `rootMargin:'-45% 0px -45% 0px'` picks one active panel as you scroll.)
- **Card row:** arrows `scrollBy({behavior:'smooth'})`; snap handles the rest; dim end arrows via one throttled `onScroll`.
- **Number counters:** count up on scroll-into-view.
- **FAQ:** native `<details>` toggle; `+`→× 45° rotate.
- **Buttons:** hover `brightness(1.06) + translateY(-1px)` + shadow/glow lift, .2s. Links: trailing arrow nudges right.
- **Optional flourishes:** hero CTA gradient background-position shimmer (6s); subtle grain overlay (inline `feTurbulence` data-URI, `mix-blend:overlay; opacity:.03`) to kill gradient banding; cursor-follow spotlight on cards (gate behind `pointer:fine` + reduced-motion).
- **Reduced motion is MANDATORY:** the global kill-switch in §3 + Reveal's `matchMedia` early-return. Content still appears (opacity/color are fine) — only travel/spring is removed.

Motion tokens: `--ease:cubic-bezier(0.16,1,0.3,1)` (the identifiable Codex ease-out-expo), durations `150 / 220 / 400ms`.

---

## 9. RESPONSIVE BEHAVIOR

Breakpoints: **640px** (2-col grids, larger padding) · **900px** (sticky tabs → 2-col, nav goes inline, glows scale up) · **1200px** (full desktop max-width). Type uses `clamp()` everywhere — **no per-breakpoint font rules**.

- **Sticky tabs:** `380px 1fr` ≥900px → single column below; drop `position:sticky` on both rail and visual (the #1 mobile breaker).
- **Nav:** inline links ≥900px; hamburger + slide-down panel below (CTA stays visible).
- **Hero + feature bands:** side-by-side ≥900px; stack (image first) below.
- **Card row:** works at every width; card `flex-basis:85vw` on mobile (one card + peek).
- **Feature/logo grids:** `repeat(auto-fit,minmax(...,1fr))` — self-collapsing, zero media queries.
- Sticky offsets `top:96px`; `scroll-margin-top:96px` on anchor targets.

---

## 10. ACCESSIBILITY

- Semantic landmarks: `<header> <main> <section> <footer> <nav>`; exactly one `<h1>` (hero); logical `<h2>/<h3>` order.
- Tabs: `role="tab"` + `aria-selected` + `role="tabpanel"`. FAQ: native `<details>/<summary>` (no ARIA needed).
- `:focus-visible` ring on every interactive element (`outline:2px solid var(--accent); outline-offset:2px`). Card-row arrows and tabs must be real `<button>`s.
- Contrast: body `--text-3` clears 4.5:1 on `--bg` in both themes (verified in tokens); CTA text-on-accent clears AA.
- `alt` on every `next/image`; decorative glows are CSS `::before` with `pointer-events:none`; decorative icons (`+`, arrows) get `aria-hidden`.
- Motion-revealed content is opacity-only (in the DOM, readable even if JS fails).

---

## 11. PERFORMANCE

- **Images:** `next/image` — hero/LCP image `priority`, everything below lazy; always set `width`/`height`; export screenshots at 2×; AVIF/WebP.
- **Fonts:** `next/font` self-hosted, `display:'swap'`, one variable font ideally (size-adjust fallback matches all weights → zero CLS).
- **JS budget:** only the small client islands hydrate; the rest is static server HTML.
- **Animation:** only `opacity`/`transform` (compositor-only); `will-change:transform` ONLY mid-animation, then remove.
- `content-visibility:auto` on far-below-fold sections; one `landing.css` (no runtime CSS-in-JS).

---

## 12. CONTENT / COPY BLUEPRINT (`data/content.js`)

Provide these as exported constants so copy edits happen in one file. **Write ORIGINAL sentences** in the described voice (institutional-calm + product-confident); the placeholders below show length/shape, not final wording. Rename `Meridian` throughout.

```js
export const BRAND = { name:'Meridian', wordmark:'Meridian' };

export const NAV = ['Product','Solutions','Resources','Company'];

export const HERO = {
  eyebrow:'Precision AI for institutional teams',
  headline:['Build the intelligence.','Deploy it everywhere.','Improve it forever.'], // 3 lines
  subline:'Precision AI, shaped for how your team decides and *builds*.',             // *italic word*
  primary:'Request a demo', primarySub:'30 min',
  secondary:'Explore Meridian',
  caption:'AVAILABLE ON WEB · MAC · WINDOWS',
};

export const LOGOS = ['Northwind','Rakuune','Whoop-ish','Ciscoat','Instacraft']; // grayscale placeholders

export const FEATURE_BANDS = [
  { id:'work',   title:'Built to drive real work',        body:'…', img:'/img/feature-work.png' },
  { id:'multi',  title:'Designed for multi-agent workflows', body:'…', img:'/img/feature-multi.png' },
  { id:'adapt',  title:'Adapts to how your team builds',   body:'…', img:'/img/feature-adapt.png' },
  { id:'always', title:'Made for always-on background work', body:'…', img:'/img/feature-always.png' },
];

export const TABS = [ // "See the difference"
  { id:'index', title:'Index',        desc:'Search beyond RAG', visual:/* <IndexChart/> */ null },
  { id:'integ', title:'Integrations', desc:'One hub, all your sources', visual:null },
  { id:'auto',  title:'Autonomy',     desc:'Knowledge that organizes itself', visual:null },
  { id:'agents',title:'Agents',       desc:'Smarter workflows', visual:null },
];

export const RAW_FILE_CARDS = ['Multi-step reasoning','Hierarchical structures','Citation-backed answers',
  'Multi-source unified','Table-native reasoning','Endless hubs','Cross-format search','Live sync'];

export const USE_CASES = [
  { stat:'65%', unit:'less', label:'Pre-qualification time' },
  { stat:'21×', unit:'faster', label:'Automated diligence' },
  { stat:'4 hrs', unit:'from 3 days', label:'IC outputs' },
];

export const STATS = [
  { value:40, prefix:'$', suffix:'B', label:'AUM on platform' },
  { value:2.1, suffix:'M', label:'Documents / day' },
  { value:120, suffix:'+', label:'Agents live' },
  { value:18, label:'Integrations' },
];

export const COMPARISON = { pull:'35%', rows:[
  { label:'Data-room review', before:'100+ hrs', after:'<10 hrs', delta:'↓90%' },
  { label:'Analysis cost',    before:'$2.5M',    after:'$100K',   delta:'↓96%' },
  { label:'Memo drafting',    before:'5–7 hrs',  after:'15 min',  delta:'' },
]};

export const TESTIMONIALS = [/* {quote, name, role, firm, avatar} ×2 */];
export const CASE_STUDIES = [{ stat:'200+', line:'…' },{ stat:'3×', line:'…' },{ stat:'137%', line:'…' }];

export const SECURITY = { badges:['SOC 2','GDPR','HIPAA','ISO 27001'],
  checklist:['Encrypted end-to-end','Audited & penetration tested','Fine-grained access controls',
    'In-house security team','Audit logs on every workflow','Your data stays yours'] };

export const FAQ = [
  { q:'What file types are supported, and are there limits?', a:'…' },
  { q:'Can I mix files from different sources?', a:'…' },
  { q:'How is this different from RAG or semantic search?', a:'…' },
  { q:'Can agents use Knowledge Hubs for ad-hoc queries?', a:'…' },
  { q:'How secure are hubs, and where does my data live?', a:'…' },
];

export const FOOTER = {
  statement:'AI platform, purpose-built for teams.',
  columns:{
    Platform:['Context Graph','Workflow Agents','Document Generation','Integrations & MCP','Agent Templates','Knowledge Hubs','Skills'],
    Resources:['Insights','News','Events','Webinars','Customer stories','Documentation','Pricing'],
    Industries:['Finance','Real Estate','Insurance'],
    'Updates & Security':['Changelog','Security','Trust Center','Legal Center','Contact','Support'],
    'Use Cases':['CIM → IM pipeline','LPA Analysis','Dataroom → IC Memo','DDQ Completion','Portfolio Monitoring','Tear Sheet Generation'],
    Company:['About','News','Careers','Contact','Talk to Sales','Press Kit'],
  },
  llms:['OpenAI','Anthropic','Google'],
  legal:['Terms','Privacy Policy','Cookie Declaration'],
  socials:['linkedin','youtube','x','github'],
};
```

---

## 13. ASSET LIST (create/source these)

- **Fonts (self-hosted `.woff2` in `public/fonts/`):** Fraunces variable `[opsz,wght]` roman + italic; Inter variable (or via `next/font/google`); Geist Mono.
- **Hero product screenshot** (`hero-product.png`, 2×): a dark 3-pane UI mock (agent chat left · data/diff panel right). Can be a real design mock or a built HTML mock captured to PNG.
- **4 feature-band screenshots** (`feature-*.png`): matching dark/light product mocks; one is an "Up next" task list.
- **Mini doc mocks** for use-case cards (fake `Inv Memo.pdf`, `IC Deck.pptx`, `Valuations.xlsx` thumbnails).
- **Grayscale logo wordmarks** (SVG) for the logo cloud + LLM strip (neutral placeholders).
- **Security badge tiles** (SOC 2 / GDPR / HIPAA / ISO — monochrome).
- **Icon sprite** (`Icon.js`): logo mark, chevron, arrow-right, search, play, plus, check, and social glyphs (linkedin/youtube/x/github). Inline SVG, `currentColor`, 24-grid, round caps.
- **2 avatar images** for the CTA pill.

The "See the difference" visuals and stat charts should be **JSX/SVG**, not images (theme-aware + crisp).

---

## 14. THINGS-PEOPLE-GET-WRONG (pin these)

1. **Accent isn't orange.** The unifying accent is **indigo** (`#4F46E5` light / `#818CF8` dark) as a gradient; the only warm accent is **gold**, roled to headline metrics ONLY.
2. **Two type voices, split by role** — serif for editorial/headlines, sans for everything functional. Don't set body in serif or headlines in sans.
3. **Fraunces needs high opsz + light weight** (opsz 120–144, wght 340–430) on big headlines — otherwise it looks like a generic Google serif, not V7.
4. **Negative letter-spacing** (`-.02em` display, `-.014em` headings) + `line-height 1.04–1.06` is the biggest "expensive" signal.
5. **Warm light / cool dark** — never a clinical neutral-grey light mode, never a warm dark mode.
6. **Radius is binary-ish:** 4px flat editorial, 16–20px soft product, 999px pills. No stray 8–12px chrome.
7. **Hairline-everything** — 1px borders over shadows; the elevated product mocks use the ultra-soft 5-stop `--shadow-mock`, not a hard drop shadow.
8. **CTA carries micro-context** — overlapping avatars + a "30 min" sublabel.
9. **Sticky tabs must drop the sticky on mobile.**
10. **`backdrop-filter`:** `-webkit-` first, hardcode `blur(12px)` (not a var), pair with a translucent bg, add the `@supports not` fallback.

---

## 15. ACCEPTANCE CHECKLIST (QA before "done")

- [ ] Header: transparent over hero → blur + hairline on scroll (sentinel, not scroll-listener); mega-menu opens; theme toggle flips the whole page with no flash; mobile hamburger works, focus-trapped.
- [ ] Hero: 3-line serif headline with gradient text-clip on dark; italic word in sub-line; gradient CTA with avatars + "30 min"; ambient glow; staggered reveal.
- [ ] Product shot overlaps the hero seam; `priority` LCP image; `--shadow-mock`.
- [ ] Logo cloud grayscale at ~.55 opacity.
- [ ] Feature bands alternate sides; soft indigo gradient; 2-col ≥900px, stack below.
- [ ] "See the difference": left tabs sticky, active tab colored + descriptor expands, right visual crossfades on click; **collapses correctly on mobile**.
- [ ] Card row: snap-scroll, arrows, edge-bleed, scrollbar hidden; 85vw cards on mobile.
- [ ] Use-case cards use warm cream `--surface-cream`; stat numbers in gold.
- [ ] Stats count up once on scroll-in; respect reduced-motion.
- [ ] Comparison table: Before struck/muted, After accent/gold, green delta chips, hairline rows.
- [ ] Security badges + checklist; FAQ native `<details>` with `+`→× rotate, keyboard-operable.
- [ ] Closing CTA mirrors hero; footer is always dark with 6 columns + LLM strip + legal bar + socials; cookie banner slides up once.
- [ ] **Dark mode:** every token flips; glows aren't too hot; contrast holds.
- [ ] **Reduced motion:** all travel removed, content still visible.
- [ ] **A11y:** one `<h1>`, focus rings, alt text, tab/tabpanel roles; Lighthouse a11y ≥ 95.
- [ ] **Perf:** Lighthouse LCP good, CLS ~0 (fonts self-hosted), only islands hydrate.
- [ ] Renders clean at 375 / 768 / 1024 / 1440 / 1920px.

---

## 16. BUILD ORDER (do it in this sequence)

1. **Scaffold** the Next.js app + file tree (§1); wire `next/font` (§4) + the no-flash theme script.
2. **Tokens + global foundation** — paste all of §2–§3 into `landing.css`; verify `data-theme` light/dark flip on `<html>`.
3. **`Reveal.js`** + `Header.js` (sticky sentinel + theme toggle + mobile menu).
4. **Hero** (§2) + **Product shot** (§3) — get the dark stage, glow, gradient text, and LCP image right first.
5. **Logo cloud** + **Feature bands** (§4, §6–7).
6. **`StickyTabs.js` → "See the difference"** (§8) — the signature interaction.
7. **`CardRow.js` → raw-files row** (§9), **Use cases** (§10), **`Stat.js` → stats band** (§11).
8. **Comparison** (§12), **Testimonials** (§13), **Security** (§14).
9. **`Faq.js`** (§15), **Closing CTA** (§16), **Footer** (§17) + cookie banner.
10. **Responsive pass** (§9) → **A11y pass** (§10) → **Perf pass** (§11) → run the **§15 checklist**.
11. **Rename `Meridian`** to the real brand; drop in real copy (§12) and real assets (§13).

---

### APPENDIX — source-site DNA reference (what each side contributed)

| Trait | From V7 Labs | From OpenAI Codex |
|---|---|---|
| Serif display headlines, italic-word flourish | ✓ | |
| Warm-neutral light surfaces, cream panels | ✓ | |
| Comparison table, security band, deep 6-col footer, case studies | ✓ | |
| Sticky-tab "see the difference", horizontal card row | ✓ | |
| CTA with avatars + duration sublabel, gold headline metric | ✓ | |
| Near-black hero, product screenshot AS the hero image | | ✓ |
| Blue→indigo gradient system, app-icon, soft glows | | ✓ |
| Restrained sans (400/500/600), logo cloud, promo strip | | ✓ |
| Alternating gradient feature bands, `cubic-bezier(0.16,1,0.3,1)` ease | | ✓ |
| Sticky-blur nav, mega-menus, generous whitespace | ✓ | ✓ |

**One-line summary of the merge:** *V7's editorial-institutional bones and warm neutral skin, wearing Codex's near-black hero, indigo gradient, and product-screenshot swagger — one serif voice for headlines, one sans voice for everything else, one indigo accent that lights up every product moment.*
```
