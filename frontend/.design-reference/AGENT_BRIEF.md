# Atmosphor UI Redesign — Section Agent Brief

You are redesigning ONE section of the Atmosphor frontend to a world-class, Apple-grade
design system. This brief is the shared contract: every section agent reads it so the whole
product stays consistent. Read it fully before touching code.

## What already exists (the foundation — DO NOT EDIT)
- `app/design-system.css` — the full token system + base component classes + 26 keyframes + `.ic` icon util. **Frozen. Never edit.**
- `app/globals.css` — aliases the app's legacy token names onto the design system. **Frozen. Never edit.**
- `app/IconSprite.js`, `app/layout.js` — the mounted 63-icon sprite. **Frozen.**
- The app's existing legacy tokens (`--text`, `--muted`, `--chat-bg`, `--border`, `--radius-md`, `--panel-bg`, …) now resolve to Apple values automatically. So existing CSS already looks better — your job is to make each section *excellent*, not just acceptable.

## Design tokens — USE THESE, never hardcode
Colors (auto-theme via `[data-theme]`, dark is default):
- Text: `--ink` (primary) · `--ink-2` (secondary) · `--ink-3` (tertiary/captions) · `--ink-4` (muted/placeholder)
- Surfaces: `--canvas` (base) · `--pearl` (subtle raised) · `--parchment` (chrome) · `--sunken` (wells/code)
- Lines: `--hairline` (default 1px border) · `--hairline-strong` (input/emphasis) · `--hairline-soft` (hover wash)
- Action: `--accent` (#2997ff dark) · `--accent-weak` (tinted fill) · `--accent-bright`
- Status: `--success` · `--warning` · `--danger` (+ each `*-weak`)
- Legacy aliases still valid: `--text --muted --muted-2 --border --border-strong --chat-bg --panel-bg --panel-soft --sidebar-bg`
Spacing (8px system — USE for padding/margin/gap): `--s-1`4 `--s-2`8 `--s-3`12 `--s-4`16 `--s-5`24 `--s-6`32 `--s-7`48 `--s-8`64
Radii: `--r-xs`5 `--r-sm`8 `--r-md`11 `--r-lg`16 `--r-xl`22 `--r-pill`. (legacy `--radius-sm/md/lg/xl/full` alias these)
Type scale: `--t-2xs`11 `--t-xs`12 `--t-sm`14 `--t-body`16 `--t-lead`19 `--t-subtitle`21 `--t-title`28 `--t-display`40. Body base is 14px; opt into the scale per element. Headings: `font-weight:600; letter-spacing:-0.02em`.
Motion: easings `--ease` (standard) · `--ease-out` (decel, default for entrances) · `--ease-spring` (playful, sparingly). Durations `--dur-1`.12s `--dur-2`.2s `--dur-3`.32s `--dur-4`.5s.
Elevation: `--shadow-pop` (menus/cards) · `--shadow-modal` (dialogs). Prefer hairline borders over heavy shadows (Apple uses light, restrained elevation).
Focus: `box-shadow: var(--ring)` on `:focus-visible`.

## Icons — use the sprite
`<svg className="ic"><use href="#i-NAME" /></svg>` (`.ic` = 18px; size via `width/height`). 63 ids: i-search i-cmd i-bell i-sliders i-user i-users i-check i-check-c i-x i-x-c i-chev-down/-up/-left/-right i-arrow-right i-plus i-minus i-more i-spark i-bolt i-rocket i-target i-trend-up/-down i-chart i-grid i-layers i-db i-globe i-link i-external i-filter i-refresh i-download i-upload i-share i-copy i-edit i-trash i-eye i-lock i-logout i-home i-inbox i-folder i-file i-calendar i-clock i-message i-mail i-send i-bell i-card i-cloud i-star i-warn i-info i-help i-play i-moon i-sun i-user i-bold i-italic. Swap bespoke inline SVGs for these where it improves consistency — but ONLY if the icon meaning matches; never change semantics.

## Base component classes available (adopt where they cleanly fit)
`.btn` (+ `.btn--secondary/--neutral/--ghost/--dark/--danger/--success`, `.btn--sm/--lg`) · `.badge` · `.tag` · `.card` · `.input`/`.field-row`/`.label` · `.alert` · `.menu-item` · `.segmented` · `.switch` · `.check` · `.avatar` · `.skel` (skeleton). Don't force them — if a bespoke component reads better, restyle it with tokens. Consistency comes from TOKENS first, shared classes second.

## The Apple principles (what "good" means here)
1. **Minimalist, not empty.** One clear focal point per view. Remove decoration that isn't doing work. Restraint > cleverness.
2. **Precise spacing rhythm.** Everything on the 8px grid. Generous-but-purposeful whitespace. NOT boxy — avoid nesting boxes-in-boxes with redundant padding. NOT cramped — don't shrink everything to reclaim space. Find the balance: a clear partition with breathing room, no wasted gutters.
3. **Hairline-first separation.** Separate with 1px `--hairline` and surface-color shifts, not heavy borders/shadows.
4. **Typographic hierarchy.** Size + weight + color (ink → ink-3) carry hierarchy. Tight letter-spacing on display sizes.
5. **Single action color.** Accent (blue) means "interactive / primary action." Don't spray it around; it loses meaning.
6. **Motion with intent.** Entrances: subtle fade/translate (8–12px) on `--ease-out`, `--dur-2/3`, staggered for lists. Hovers: quick (`--dur-1`), small (opacity/translateY 1px/scale .98). First-load: a tasteful reveal where it adds polish (welcome, panels opening). NEVER gratuitous, bouncy-everywhere, or slow. Respect `prefers-reduced-motion` (globals already guards it).
7. **Depth through layering**, not skeuomorphism. Subtle, physically-plausible.

## Your iteration loop (REQUIRED — act as an LLM judge on your own work)
After you implement, audit your section against these THREE questions and REVISE until all pass. Do at least 2 full passes; more if needils:
1. **Does it look AI-generated?** (telltales: uniform fat padding, everything in rounded boxes, centered everything, generic gradients, emoji as UI, inconsistent radii, no hierarchy.) If yes → rework until it reads as *meticulously designed by a senior Apple designer*: intentional alignment, optical balance, crisp hierarchy, restraint.
2. **Is it easy to navigate (user psychology)?** Clear focal order, obvious affordances, predictable grouping, scannable. If not → restructure hierarchy/grouping.
3. **Is the spacing balanced?** Not shrunk into too little space; not bloated with padding/boxiness/wasted gutters. If off → retune to the 8px rhythm.
Then a 4th gate: **did I break anything?** (see constraints).

## HARD CONSTRAINTS (violating these is a failure)
- **Edit ONLY the files assigned to you.** Never edit globals.css, design-system.css, layout.js, IconSprite.js, or another section's files.
- **Preserve ALL behavior.** Don't rename a className/id that JS references by string; don't remove/rename props, handlers, state, data attributes, or DOM hooks the logic depends on. Read the JS before changing markup. Keep functional loading-indicator class names (used by reduced-motion guard).
- **Valid code.** Output must compile — balanced JSX, valid CSS. Re-read your final files.
- **Tokens not hardcodes.** No raw hex for themeable colors; no magic px for spacing (use `--s-N`). Pixel values fine for borders, tiny icon sizes, fixed control heights.
- **Keep it in the app's idiom.** 14px base, dark-default, namespaced classes. Don't introduce a CSS framework or inline styles for things that belong in the .css file.
- This is a dense investigator tool, not a marketing page. Information density matters — be airy but efficient.

Return a structured report of exactly what you changed and your audit verdicts.
