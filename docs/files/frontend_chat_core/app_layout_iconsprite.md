# layout.js + IconSprite.js — App shell: theme bootstrap, font loading, and global SVG icon registry

**layout.js:** `frontend/app/layout.js` · Frontend Chat & Investigation Core UI · ~29 lines · Next.js frontend (browser)
**IconSprite.js:** `frontend/app/IconSprite.js` · Frontend Chat & Investigation Core UI · ~5 lines (+ ~160 lines of inline SVG) · Next.js frontend (browser)

---

## What it is

`layout.js` is the Next.js 15 root layout — the single component that wraps every page in the application. It owns the `<html>` and `<body>` tags, loads the application's two typefaces (Inter and JetBrains Mono via Google Fonts), injects a blocking inline script that reads the user's persisted theme preference from `localStorage` and sets it as a `data-theme` attribute on `<html>` before the first paint, and mounts the `IconSprite` singleton. `IconSprite.js` is a pre-generated React component that injects a hidden inline SVG `<defs>` block containing 63 named `<symbol>` elements — every icon the entire application uses. Together these two files establish the visual contract of the whole UI: color theme, typography, and the icon vocabulary consumed by every downstream component with `<svg><use href="#i-name"/></svg>`.

---

## Where it sits

`layout.js` is the entry point of the Next.js App Router layout tree. It is the parent of every page component:

- **Calls / renders:** `IconSprite` (once, inside `<body>`), `globals.css` (imported at module level for global CSS reset and CSS variable definitions), and `{children}` (the active page — `app/page.js` or any sub-route).
- **Called by:** Next.js App Router framework — it is auto-discovered as the root layout by convention (`app/layout.js`).
- **Upstream (font resources):** Reaches out to `fonts.googleapis.com` and `fonts.gstatic.com` via `<link rel="preconnect">` + stylesheet link; fonts are loaded at browser paint time.
- **Downstream (icon consumers):** Every component in the application that renders icons references the symbols defined in `IconSprite` by ID. The reference pattern used throughout the codebase is:
  ```jsx
  <svg className="ic"><use href="#i-<name>" /></svg>
  ```
  Components known to consume these icons include `Investigation.js`, `CaseReport.js`, `GraphPage.js`, `IntegrationsPage.js`, `Message.js`, and all integration sub-components.
- **Theme system:** The inline `themeInit` script sets `data-theme` on `<html>` synchronously before CSS is applied; the rest of the theme system (CSS custom properties keyed on `html[data-theme="dark"]` / `html[data-theme="light"]`) lives in `globals.css`.
- **No DB tables, API endpoints, or SSE streams are touched by these files.** They are pure client-side UI infrastructure.

---

## Code walkthrough

### `layout.js`

#### Module-level imports (lines 1–2)
```js
import './globals.css';
import IconSprite from './IconSprite';
```
`globals.css` is imported here — the single import that makes the global CSS (custom properties, resets, shared utilities) available to every page without any component needing to re-import it. `IconSprite` is imported for rendering inside `<body>`.

#### `metadata` export (lines 4–7)
```js
export const metadata = {
  title: 'AI Brain Chat',
  description: 'Atmosphor — investigate your workspace data',
};
```
Next.js static metadata object. Sets the browser tab title to `"AI Brain Chat"` and the `<meta name="description">` to `"Atmosphor — investigate your workspace data"`. This is the product's public-facing label and the text a search engine or link-preview renderer sees. No dynamic computation occurs here.

#### `themeInit` inline script (line 9)
```js
const themeInit = `(function(){try{var t=localStorage.getItem('theme')||'dark';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;
```
This is an immediately-invoked function expression (IIFE) serialized as a string, injected into `<head>` via `dangerouslySetInnerHTML`. It runs **synchronously during HTML parsing**, before any CSS is applied, eliminating the flash-of-wrong-theme (FOWT) that would otherwise occur if theme application happened after hydration.

Step by step:
1. Reads `localStorage.getItem('theme')`. Returns `"dark"` or `"light"` if the user has previously toggled, or `null` on a fresh visit.
2. Falls back to `'dark'` if no preference is stored (`|| 'dark'`).
3. Calls `document.documentElement.setAttribute('data-theme', t)` — sets the attribute on `<html>` that the CSS variable system uses as its selector.
4. The entire call is wrapped in `try/catch`: if `localStorage` is unavailable (private browsing mode, security restrictions, SSR), it silently defaults to `'dark'` rather than throwing.

The default-to-dark decision reflects the product's design intent: Atmos is a PM-facing investigation tool and the primary design language is a dark theme. Light mode is supported but opt-in.

#### `RootLayout` component (lines 11–29)
```jsx
export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&family=JetBrains+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body>
        <IconSprite />
        {children}
      </body>
    </html>
  );
}
```

Key details:

- **`suppressHydrationWarning` on `<html>`:** The `themeInit` script mutates `<html>` (`setAttribute('data-theme', ...)`) before React hydrates, so the server-rendered and client-rendered DOM will differ on this attribute. `suppressHydrationWarning` suppresses the React hydration mismatch warning for this node — it does not suppress warnings for descendants, so it is narrowly scoped.

- **Font loading strategy:** Two `<link rel="preconnect">` hints prime the browser's connection to the Google Fonts CDN before the stylesheet is requested. The stylesheet itself loads Inter (weights 300/400/500/600/700 plus italic 400) and JetBrains Mono (weights 400/500) with `display=swap` — text renders immediately in a fallback font and swaps to the loaded typeface once available, avoiding invisible text. Inter is the primary UI prose font; JetBrains Mono is used for code blocks, signal IDs, and technical readouts inside investigation reports and the KG explorer.

- **`<IconSprite />`:** Placed as the first child of `<body>`, before `{children}`. This ensures the SVG symbol definitions are in the DOM before any component attempts to reference them via `<use href="#i-..."/>`. Since `IconSprite` renders a zero-size absolutely-positioned SVG, it has no visual footprint.

- **`{children}`:** The entire Next.js page tree (starting with `app/page.js`) renders here.

---

### `IconSprite.js`

#### Component declaration (lines 1–5)
```jsx
// AUTO-GENERATED from the UI Stack icon sprite — 63 Apple-style symbols.
// Mounted once in layout.js; reference with <svg className="ic"><use href="#i-name"/></svg>.
export default function IconSprite() {
  return <div dangerouslySetInnerHTML={{ __html: '<svg aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden" ...' }} />;
}
```

The component is a single functional component with no props and no state. It returns a `<div>` whose inner HTML is the entire SVG sprite — a technique chosen because JSX SVG parsing has known edge cases with `<symbol>` elements and inline SVG attributes (e.g., `stroke-linecap` vs `strokeLinecap` camelCase mismatch), and `dangerouslySetInnerHTML` ensures the raw SVG string is inserted verbatim without JSX transformation. The generated string is safe (no user input, no dynamic content, purely static SVG geometry).

#### SVG container attributes
```
aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"
```
- `aria-hidden="true"`: hides the sprite from screen readers — individual icon instances are expected to carry their own accessible labels where needed.
- `focusable="false"`: prevents Internet Explorer / legacy Edge from making the SVG focusable via the keyboard.
- `position:absolute; width:0; height:0; overflow:hidden`: renders the sprite completely invisible with no layout impact. The zero dimensions ensure the sprite takes up no space in the document flow.

#### The 63 icon symbols (inside the SVG string)
Each symbol follows the pattern:
```xml
<symbol id="i-<name>" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <!-- path/circle/rect geometry -->
</symbol>
```

All icons use `stroke="currentColor"` — they inherit their color from the CSS `color` property of the element that uses them, which means a single icon definition supports every color theme and interactive state (hover, active, disabled) without duplication.

All icons share the same `24×24` viewBox, ensuring visual consistency across usage contexts regardless of rendered `width`/`height`.

The full set of 63 named symbols, in file order:

| ID | Description |
|---|---|
| `i-search` | Magnifying glass — used in KG filter rail, field search |
| `i-cmd` | Command/keyboard loop — used for keyboard shortcut hints |
| `i-bell` | Bell/notification |
| `i-sliders` | Three vertical sliders — filter/settings controls |
| `i-user` | Single person silhouette |
| `i-users` | Two-person group |
| `i-check` | Simple checkmark (bare, no circle) |
| `i-x` | Diagonal cross / close |
| `i-chev-down` | Chevron pointing down |
| `i-chev-right` | Chevron pointing right |
| `i-chev-left` | Chevron pointing left |
| `i-arrow-right` | Arrow with shaft pointing right |
| `i-up` | Arrow pointing up |
| `i-down` | Arrow pointing down |
| `i-plus` | Plus / add |
| `i-trash` | Trash can / delete |
| `i-edit` | Pencil / edit |
| `i-calendar` | Calendar grid |
| `i-clock` | Clock face |
| `i-home` | House / home |
| `i-grid` | 2×2 tile grid |
| `i-chart` | Bar chart |
| `i-folder` | Folder |
| `i-file` | Document with folded corner |
| `i-download` | Arrow into tray / download |
| `i-upload` | Arrow out of tray / upload |
| `i-filter` | Funnel / filter |
| `i-mail` | Envelope / mail |
| `i-lock` | Padlock |
| `i-star` | Five-pointed star |
| `i-bolt` | Lightning bolt / fast action |
| `i-sun` | Sun with rays — light mode toggle |
| `i-moon` | Crescent moon — dark mode toggle |
| `i-more` | Three horizontal dots — overflow menu |
| `i-copy` | Two overlapping rectangles — copy to clipboard |
| `i-external` | Arrow out of box — external link |
| `i-info` | Circle with "i" — informational tooltip |
| `i-warn` | Triangle with "!" — warning |
| `i-check-c` | Checkmark inside circle — success state |
| `i-x-c` | Cross inside circle — error/failure state |
| `i-layers` | Two stacked diamond shapes — layer / KG concept |
| `i-cloud` | Cloud shape |
| `i-card` | Credit card / payment |
| `i-trend-up` | Upward trend line with arrow |
| `i-trend-down` | Downward trend line with arrow |
| `i-eye` | Eye / visibility |
| `i-globe` | Globe with meridians |
| `i-spark` | Starburst / AI/magic indicator |
| `i-play` | Play triangle |
| `i-inbox` | Inbox tray with horizontal line |
| `i-rocket` | Rocket ship |
| `i-help` | Circle with "?" — help tooltip |
| `i-logout` | Door with arrow — sign out |
| `i-send` | Paper plane / send message |
| `i-refresh` | Two curved arrows / refresh/reload |
| `i-link` | Chain link |
| `i-share` | Three nodes connected — share |
| `i-db` | Cylinder stack — database |
| `i-message` | Speech bubble — chat message |
| `i-target` | Three concentric circles — target/precision |
| `i-minus` | Minus / collapse |
| `i-bold` | Bold "B" glyph |
| `i-italic` | Italic "I" glyph |

The comment on line 1 — `AUTO-GENERATED from the UI Stack icon sprite` — indicates this file was produced by a build tool or design-system export script, not hand-authored. The 63 symbols represent the complete icon vocabulary agreed upon across all sections of the UI (chat, KG explorer, integrations, pipeline walkthrough, report renderer).

---

## Data in → Data out

### `layout.js`

| Direction | Item | Detail |
|---|---|---|
| Input | `children` prop | Any React subtree — the active Next.js page |
| Input | `localStorage['theme']` | Read at browser runtime by the `themeInit` IIFE; `'dark'` or `'light'` or absent |
| Input | Google Fonts CDN | `Inter` + `JetBrains Mono` stylesheet fetched at load time |
| Output | `<html data-theme="dark|light">` | `<html>` element with `data-theme` set before first paint |
| Output | Rendered DOM | Complete page shell: `<html>`, `<head>` with metadata + fonts + init script, `<body>` with `IconSprite` + page content |
| Output | `<title>AI Brain Chat</title>` | Browser tab title and `<meta name="description">` |

### `IconSprite.js`

| Direction | Item | Detail |
|---|---|---|
| Input | None | No props, no state, no API calls |
| Output | Hidden SVG block in DOM | A zero-size absolutely-positioned `<svg>` containing 63 `<symbol>` elements, each addressable by `id` |
| Consumed by | All icon-rendering JSX in the app | Pattern: `<svg className="ic"><use href="#i-<name>"/></svg>` anywhere in the component tree |

---

## The moat

These files are infrastructure, not business logic — but they encode several deliberate engineering decisions that prevent real product failures:

**Flash-of-wrong-theme elimination.** The `themeInit` script runs synchronously in `<head>` before the browser paints a single pixel. Without it, every page load on a light-mode preference user would flash dark (or vice versa) for the duration of React hydration — a visually jarring glitch common in SSR apps that apply theme in a `useEffect`. The `try/catch` wrapper ensures the default-dark behavior is robust to all browser privacy modes and security contexts. This matters for a product aimed at PMs who may be sharing screen recordings or demos: a visible flash undermines trust in polish.

**SVG sprite = zero-payload icon scaling.** Mounting the sprite once in `layout.js` means the 63 icon definitions are parsed by the browser exactly once per page load and cached in memory. Every subsequent `<use href="#i-..."/>` reference is a pointer into that cached structure — zero additional network requests, zero additional parse cost, and all 63 icons are available to any component the instant the DOM is ready. The alternative (individual SVG files or icon font) would either generate per-icon HTTP requests or require a font-loading dependency. At the scale of the Atmos UI — which renders live streaming investigation timelines, KG node lists, integration cards, and evidence panels simultaneously — this matters for frame-rate and perceived performance.

**`currentColor` propagation = one definition, infinite theme variants.** Every symbol uses `stroke="currentColor"`. This means the dark theme, light theme, hover states, active states, warning colors, and success colors in all downstream components are expressed purely in CSS — a single icon definition covers all cases. Adding a new theme or interactive state requires zero changes to `IconSprite.js`. This is the correct separation of concerns: geometry is in the sprite, color semantics are in the CSS.

**`suppressHydrationWarning` scoped to `<html>` only.** The mismatch suppression is placed on the one element that legitimately differs between server and client (the `data-theme` attribute set by the pre-hydration script). It does not propagate to descendants, preserving React's hydration error detection for the rest of the component tree where mismatches would indicate real bugs.

**Typography as product signal.** Inter + JetBrains Mono are loaded at the root layout, not inside individual components. Inter at weights 300–700 (plus italic) gives the investigation reports, chat messages, and evidence panels the typographic range needed to distinguish body text from labels from captions. JetBrains Mono gives signal IDs, version strings, and code evidence spans visual distinctiveness — a PM reading a case file immediately sees "this is a literal value from the data, not a prose summary." That visual contract is established in `layout.js`.

---

## Website angle

- **"Instant, flicker-free dark mode — yours on first load.** Atmos reads your preference before the first pixel is painted: no flash, no jarring swap, no layout shift. Dark or light, the tool looks right the moment it opens."

- **"63 precision icons, loaded once, zero overhead.** The entire icon vocabulary is compiled into a single browser-cached SVG sprite. Every investigation timeline card, KG node, and evidence panel renders crisp, color-adaptive icons at native resolution without a single additional network request."

- **"Premium UI foundations that scale.** From the root layout down, every design decision — font loading strategy, theme persistence, icon delivery — was made to keep the investigation interface fast and polished even as live SSE streams, real-time KG traversal results, and multi-panel evidence views render simultaneously."
