# Motion Card Briefs — shared spec

This folder holds one sub-folder per **vacant motion card** on the Vernais/Atmos site
(every `.vph` visual placeholder). Each sub-folder has a `README.md` that tells whoever
builds the real visual exactly **what to make, how big, and in what form** (video, working
UI, or a static UI screen).

Read this file once; every README follows the rules below.

---

## 1. The card = two boxes (this is what "measurement" means)

Every placeholder is an **outer image box** with a smaller **inner white box** floating inside it.

```
┌───────────────────────────────┐  ← OUTER image box (.vph): colored art photo
│   ┌───────────────────────┐   │
│   │                       │   │  ← INNER white box (.vph-box): the ONLY area
│   │   your visual here    │   │    you may put a visual in. Inset 7% on every side.
│   │                       │   │
│   └───────────────────────┘   │
└───────────────────────────────┘
```

- The outer art ring stays. Your visual **fills the inner white box only** (like `.vph-box--photo`).
- Inner white box = outer box **inset 7% on each side** (`.vph-box { inset: 7% }`):
  - **inner width  = outer width  × 0.86**
  - **inner height = outer height × 0.86**
- Inside the white box there is ~**28px top/bottom, 26px left/right** of safe padding — keep
  text/labels off that edge; a full-bleed screenshot or video may run to the white-box edge.

**Report the inner white box size. That is the deliverable canvas.**

---

## 2. How to compute the measurement (do this per slot)

The site is `box-sizing:border-box`, containers are centered with `padding:0 24px`, and the
layout is stable once the viewport is at/above the desktop breakpoint. So measure at the
**design width = the slot's container at its max-width** (viewport-independent above that point).

**Step A — find the OUTER box width** by tracing the slot's container in the page CSS:

- **Content width of a container** = `container max-width − 48px` (24px padding each side).
- **Full-width card** (`.vph--wide`, or a `.vph` that is a direct child of the container):
  outer width = container content width.
- **Card in a grid** (`grid-template-columns: repeat(N,1fr)` with `gap:G`):
  outer width = `(content width − (N−1)×G) / N`.
- **Card in a split / fractional grid** (`grid-template-columns: 0.85fr 1.15fr`, gap G, etc.):
  outer width = `(content width − G) × (its fraction ÷ sum of fractions)`.
  (`.vph-split` art box is `0.85fr` of a `0.85fr / 1.15fr` track.)

Always cite the exact CSS rule you used (selector + max-width + grid + gap) in the README so
the number is auditable.

**Step B — outer height** from the shape's aspect ratio:

| shape (`.vph--…`) | aspect ratio | height = |
|---|---|---|
| `square` / split art box | 1 : 1  | width |
| `wide` | 16 : 9 | width × 9/16 |
| `portrait` | 4 : 5 | width × 5/4 |
| `half` | 2 : 1 | width × 1/2 |

> Exception: if the page CSS overrides the shape (e.g. `.vph { aspect-ratio:auto; height:100% }`
> where a split forces the box to match a text column's height), say so and estimate the height
> from the neighboring content, noting it's layout-driven not fixed.

**Step C — inner white box** = outer × 0.86 (both dimensions). Round to whole px.

**Step D — give @1x and @2x.** @2x = ×2 each side (retina export target for a real asset).

**Container widths** — all 14 pages share one base token `--container:1336px`, so the base
content column is `min(1336px,100%) − 48px = 1288px`. Full-width cards use that 1288px. But many
cards sit in a **narrower section sub-wrapper** (CTA/body/hero/block-body: e.g. `-body 760`,
`hero 900`, CTA `820–880`, `shape-body 720`, split belief columns) — always trace the *actual*
wrapper enclosing the slot, not the base container, and apply its grid/split math. Cite the rule.

---

## 3. Pick the TYPE — Video, UI (working), or UI screen

Every card shows **real Vernais product UI** (never an abstract diagram). Choose one form:

- **UI screen (static)** — a single high-fidelity screenshot/mockup of one product screen or
  artifact in one state. Pick this when the copy describes a *thing that exists*: a case file, a
  form, a table, a card, a settings panel, an icon/badge. No motion needed to make the point.

- **UI (working / animated)** — a live, embedded product UI with real micro-motion (hover,
  count-up, a cell resolving, a node selecting, a small loop). Pick this when the value is in a
  *small, self-contained interaction or state change* that reads in 2–4s and loops cleanly, and
  the UI is simple enough to build as real DOM (like the existing `.mg` motion graphics).

- **Video** — a recorded screen-capture-style clip of the product doing a *multi-step process
  over time*. Pick this when the copy describes a **transformation, flow, or run**: things that
  "resolve", "collapse into", "stream in", "light up", "decompose", go "mid-run / live",
  or move A→B→C. Too many moving parts to hand-build as looping DOM ⇒ render it as video.

Rule of thumb: static artifact ⇒ **UI screen**; one tidy looping interaction ⇒ **UI working**;
a process with several stages happening in sequence ⇒ **Video**. When a wide/portrait card's
copy narrates a sequence, lean Video; a small square showing one artifact/icon, lean UI screen.

---

## 4. Visual conventions (apply to every card)

- Real **Vernais product UI**, dense like a genuine SaaS screenshot — real filenames, companies,
  numbers, IDs (e.g. `IN-42`, `Entity #e4471`, `v2.2.1`), never lorem or 3-pill toys.
- Accent is **blue `#5b9bd5`** (dark `#3f7fb8`, light-on-dark `#a7d0ef`). Eyebrows/meta stay muted grey.
- Match the section's background: dark sections ⇒ dark product UI; light sections ⇒ light UI.
- **No dashes** in any copy inside the visual (site-wide rule).
- Sharp corners on the outer frame; the inner UI can use the product's own radii.

---

## 5. README template (keep it tight — on-point, specific, easy to read)

```
# <page> · <section name> — `<slot-id>`

**Location:** `<route>` → <section name>  ·  `<file>` line ~<NN>
             (+ also used at: <other route/section> — only if reused)
**Card shape:** <square|wide|portrait|half|split art box>  (<aspect ratio>)

**Inner white box (the only drawable area):**
  ~<W>×<H> px @1x   ·   <2W>×<2H> px @2x
  (outer box ~<OW>×<OH> px; white box = 86% of outer. Derived from: <CSS rule cited>)

**Type:** <Video | UI working | UI screen>
**Why:** <one line — why this form fits the content + box>

**What to show:** <2–3 lines: the exact product screen/UI and its real content>
**How it looks / moves:**
  <if video/UI working: the beats/motion in order.  if screen: the frame + state.>
```

Keep each README to that shape. Short sentences. No fluff.

---

## 6. Folder naming

One folder per motion: `<slot-id>__<kebab-section-name>/` (e.g. `ai-brain-01__drop-vs-cause`,
`home-problem__eight-dashboards-to-one-graph`, `security-07__argon2id-hashing`).
The slot-id already carries the page name; the suffix carries the section. If one visual serves
two locations (e.g. `integrations-06`), make **one** folder and list both locations in it.
