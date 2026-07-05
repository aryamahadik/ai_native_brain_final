# Atmos — Marketing Website

A standalone, premium (Apple-style) marketing site for **Atmos**. Pure static HTML +
CSS + a tiny vanilla JS file. **Nothing here touches the app codebase** — it's a
self-contained deliverable you can open, edit, and host anywhere.

## What's here

| File | What it is |
|------|-----------|
| `CONTENT_STRATEGY.md` | **Read this first.** The full IA + naming + framing + copy strategy for every page, the product glossary, the connective-flow map, the voice guide, and an honesty ledger (built vs. roadmap). |
| `WEBSITE_FULL_CONTENT.md` | **The complete copy of the whole site** — every heading, subhead, body line, card, flow, receipt, button and visual caption, in reading order, page by page. Hand this to a designer/Claude to redesign with the real words in hand. |
| `WEBSITE_CONTENT_MAP.md` | The structural map — every page's sections in order (purpose, components, visual slots, links) + a reverse matrix of where each product concept lives across the site. |
| `index.html` | The home / landing page — the whole story in one scroll. The canonical design + voice reference. |
| `how-it-works.html` | The end-to-end journey, in six numbered chapters. |
| `initiatives.html` | Deep dive on the five-phase engine (Identify → Validate → Decide → Act → Measure). |
| `workspace.html` | The Connected Workspace — Pages, Live Chat, Meetings, My Tasks, Products, Storage. |
| `brain.html` | The Company Brain — ingestion, signals/entities/topics, the graph. |
| `investigator.html` | The Investigator — how the AI finds and cites the answer. |
| `reports.html` | Reports & Launches — the living report + proven outcomes. |
| `security.html` | Security & Trust — the anti-hallucination firewall + isolation. |
| `integrations.html` | The 18 tools + the connector lifecycle. |
| `pricing.html` | Plans (illustrative pricing). |
| `styles.css` | The single stylesheet — the app's Atmosphor design tokens, marketing-scaled. Light + dark. |
| `site.js` | Theme toggle, sticky-nav blur, mobile menu, scroll reveal. |

## How to view it

Just open `index.html` in a browser — everything is relative and self-contained
(fonts load from Google Fonts). Or serve the folder:

```bash
cd website && python3 -m http.server 4321
# then open http://localhost:4321
```

## Design system

Built on the product's **Atmosphor** contract so the site looks like the app:
warm-paper ground, **one** orange accent (`#ff6300`), near-black ink surfaces,
**Inter** for voice + **IBM Plex Mono** for numbers/IDs/formulas. Marketing type is
scaled larger than the in-app scale — the only intentional deviation. Dark mode ships;
toggle is in the nav.

## Filling in visuals

Content is the deliverable; visuals are yours. Every `.viz` block is a labeled
placeholder telling you exactly what image/animation belongs there. Swap each for a
real asset (or an `<img>` / `<video>` / embedded component) when ready — the copy and
layout are already premium and complete.

## Editing rules (to keep it consistent)

- Use only classes that exist in `styles.css` (the class kit is listed in
  `CONTENT_STRATEGY.md` §build notes and used throughout `index.html`).
- Keep the nav, mobile menu, and footer identical across pages — only the active link
  and `<title>` change.
- Match the voice guide in `CONTENT_STRATEGY.md` §10, and never overclaim past the
  honesty ledger (§11).
