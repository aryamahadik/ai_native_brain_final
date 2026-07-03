# Screen conversion guide

How to turn one placeholder route into a real screen. **One screen at a time. Verify each
before the next.** (Doing many at once is the big-bang that breaks consistency.)

## Steps for ONE screen
1. **Open the reference:** the `Convert from` file in [SCREENS.md](SCREENS.md), e.g.
   `../app/js/views/reports.js`, plus the classes it uses in `../app/css/views.css`.
2. **Reproduce the DOM as JSX** in the route's `page.tsx`:
   - Keep the **same element structure and the same class names** (the copied `styles/*.css` already
     styles them — you are translating markup, not restyling).
   - Replace interactive/stateful pieces with **atmos-ui** components (`<Button>`, `<Select>`,
     `<Modal>`, `<Menu>`, `<Tabs>`, `<Avatar>`, `useToast`, …) instead of re-implementing behavior.
   - Turn the view's `data.js` reads into calls to **`lib/data.ts`** getters (make the page/component
     async or load in `useEffect`). Never hardcode data in the screen.
3. **Contextual subnav** (if the `Subnav?` column isn't "no"): build it as a component and register it
   in `components/shell/AppShell.tsx` → `SUBNAV["<section>"] = <YourSubnav/>`.
4. **Verify (the done gate):** run `npm run dev`, open the route, and compare side-by-side with the
   reference (`cd ../app && python3 _serve.py`). Structure, spacing, and density should match.
   Check: only token vars (no raw hex/px), no native `<select>`, popups are sharp-cornered.
5. Mark the row ✅ in SCREENS.md. Next screen.

## Class strategy (memorize this)
- **Static markup / layout** → real atmosphor classes: `.view__pad`, `.phead`, `.tbl`, `.card`,
  `.drail`, `.detail-grid`, `.kpis`, `.block`, hairline rows, etc. (styled by `styles/*.css`).
- **Interactive / stateful** → import from `@/components/atmos-ui`.
- If a component you need isn't in atmos-ui yet (Table, Kanban, Gauge, DatePicker, PersonCard),
  add it there **first** (one component, render-diffed), then use it. Don't inline a bespoke version.

## Prompt template (for handing one screen to an AI)
```
Convert ONE screen of atmos-react from its reference. This is a MAPPING task — reproduce the
reference markup in JSX with the SAME class names; do not redesign or invent components.

CONTRACT (obey exactly): docs/DESIGN-RULES.md, docs/component-catalog.md, docs/tokens.json
REFERENCE (the target look, as code): ../app/js/views/<screen>.js  +  the classes it uses in ../app/css/views.css
TARGET: app/(app)/<screen>/page.tsx   DATA: wire via lib/data.ts (add typed getters if needed)

Rules: static markup → real atmosphor classes; interactive/stateful → atmos-ui components;
only var(--token) values (no raw hex/px); no native <select>; popups border-radius:0.
Output only the converted page.tsx (+ any new atmos-ui component or lib/data.ts getter it needs).
Do NOT touch other screens.
```

## Guardrails to add (recommended)
- **stylelint** rule forbidding raw hex + raw px for color/spacing/radius/type (must be a token var).
- `grep -rn "<select" app components` must be empty.
- Optional: Playwright screenshot diff of each route vs the reference server.
