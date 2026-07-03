# Atmosphor Design Contract

The portable, machine-readable source of truth for migrating the existing **React/Next.js
product** onto the `frontend_map` UI — reliably and consistently, with AI doing the work.

This exists because the failing approach was asking the model to **re-invent the design from a
screenshot on every page**. Screenshots are lossy (no exact hex/px/font), so the model guesses,
guesses vary per page, and consistency collapses. This contract removes the guessing: the model
**references and composes** exact tokens + components instead of reproducing pixels.

## What's in here
| File | What it is | Role in migration |
|---|---|---|
| `tokens.css` | The real app's CSS variables (light + dark), verbatim | Drop into the product, import globally. Every value references these. |
| `tokens.json` | Same tokens, machine-readable (DTCG-ish) | Feed to the model / Style Dictionary so it uses token **names**, never raw hex/px. |
| `component-catalog.md` | The ~70-family UI vocabulary → target React components, with rules | The model **composes** screens from this. No inventing new components. |
| `DESIGN-RULES.md` | The non-negotiable rules (orange discipline, sharp corners, hover, merged lists, no bespoke cards…) | Ships in the context of every migration prompt. |
| `react-conversion-plan.md` | How to convert `ui.js` + CSS into a React component package | The shared component library BOTH paths reuse — the fix for why page-by-page failed. |

Source of truth = **`app/css/atmosphor.css` + `app/js/ui.js`** (the real SPA). Ignore
`/_theme.css` and the top-level `*.html` page-maps — those use an OLDER, different token
vocabulary (`--ink`, `--canvas`, `--pearl`) and will poison the migration if mixed in.

---

## The strategy in one line
Turn migration from a **creative task** ("recreate this look") into a **mechanical mapping task**
("replace old markup with these exact components"), then enforce it with machine checks.

## Convert to React first (this is the real fix)
`frontend_map` is vanilla HTML/CSS/JS; the product is React. A `frontend_map` "component" is a JS
function returning an HTML string + CSS classes — there is nothing to import. That's why handing the
model the real codebase page-by-page STILL failed: on every page it had to reverse-engineer the look
AND re-express it in React at once, guessing slightly differently each time → drift returned.

The fix: **convert `ui.js` + the CSS into a real React component package once** (`atmos-ui`), get it
pixel-correct, and then compose every screen from it. Converting vanilla→React is a *deterministic*
translation (verify by render-diff), unlike "apply this design," which is open-ended. See
[react-conversion-plan.md](react-conversion-plan.md). Convert the CSS **verbatim** (reuse, don't rewrite —
rewriting reintroduces drift).

## Three ways to scope it
- **Path A — re-skin the existing product:** keep its React pages/logic/routing; swap presentation to
  `atmos-ui` screen by screen. `frontend_map` pages stay as read-only reference. Best when the old
  frontend is logic-heavy.
- **Path B — `frontend_map` becomes the frontend:** convert everything (components + all 22 pages +
  shell + routing) to React, then wire your real API in place of `data.js`. Best when `frontend_map`
  already covers the screens (it does) and the old frontend is mostly presentational. `frontend_map`
  is a complete, self-contained, already-consistent mock SPA, so Path-B screens are "rebuild the
  already-correct screen + wire data" rather than "fight the old markup."
- **Incremental hybrid (recommended for a mixed codebase):** convert `atmos-ui` once, then decide
  **per screen** — logic-heavy → keep container, swap skin (A); presentational + already covered →
  rebuild from `frontend_map` reference (B). Both ride the same library, so consistency holds either way.

## Setup (once)
1. **Tokens:** copy `tokens.css` into the product (e.g. `src/styles/tokens.css`) and import it once in `app/layout.tsx`. Add `data-theme` handling for dark mode.
2. **Density:** wrap the app in a root element carrying `zoom: var(--zoom, .8)`; render all overlays through a portal to `document.body` that also carries the zoom (see catalog §Cross-cutting).
3. **Component library:** port the `component-catalog.md` Tier 1–2 primitives + overlays into React **first**, and get them pixel-correct against the `frontend_map` reference (this is the ONE place iteration is worth it — everything downstream reuses them). Put them in Storybook so the model can see canonical renders.
4. **Guardrails:** add the stylelint "no raw values" rule and the checks in `DESIGN-RULES.md §Enforcement`. Wire visual-regression against `frontend_map`.

## Per-screen migration (repeat)
Do it **one screen at a time**, in this order: primitives → app shell/nav → simple screens
(settings, billing, reports, team) → medium (lists, tables, detail pages) → heavy (Act board,
chat, calendar, workflow builder). Each screen gets a **scoped** prompt — the new source of truth
plus the ONE screen, and NOTHING from the product's old design/specs (that context is what makes
the model hallucinate a compromise).

### Prompt template
```
You are migrating ONE screen of our React/Next.js product onto the Atmosphor design system.
This is a MAPPING task, not a redesign — compose from the existing components; do not invent any.

CONTRACT (the only source of truth — obey exactly):
- tokens: <paste tokens.json or reference the imported tokens.css var names>
- components: <paste the relevant component-catalog.md entries>
- rules: <paste DESIGN-RULES.md>

REFERENCE IMPLEMENTATION (the target look, as CODE not a screenshot):
- <paste frontend_map/app/js/views/<equivalent>.js  +  the relevant classes from atmosphor.css/views.css>

SCREEN TO MIGRATE:
- <paste the product's current screen source>

TASK:
Rebuild the screen's markup using ONLY the catalog components and ONLY token variables for
color/spacing/type/radius. Match the reference implementation's structure and density. Keep the
product's data/logic wiring; replace only the presentation. Output the migrated component.
Do not use raw hex or raw px. Do not use a native <select>. Follow every rule in DESIGN-RULES.md.
```

### Verify each screen before moving on
1. Stylelint "no raw values" + `grep -rn "<select"` clean.
2. Visual-regression diff vs the `frontend_map` reference screen.
3. A rules-review agent pass against `DESIGN-RULES.md`.
4. Human approval.

## Why this reaches consistency (and why 100%-by-screenshot never could)
- The model stops guessing hex/px — it uses named tokens with one definition.
- The model stops re-designing — it reuses components built once and verified.
- Drift is caught by lint + visual diff, not by hoping the model "remembers" (it doesn't learn across sessions; consistency comes from artifacts in context, not memory).
100% *pixel-from-screenshot* accuracy is impossible for an LLM; 100% *consistency* is achievable
because the product literally consumes the same tokens and components, checked by machines.
