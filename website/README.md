# Atmos — Marketing Website

A standalone, premium (Apple-style) marketing site for **Atmos**. Pure static HTML +
CSS + a tiny vanilla JS file. **Nothing here touches the app codebase** — it's a
self-contained deliverable you can open, edit, and host anywhere.

## What's here

| File | What it is |
|------|-----------|
| `ATMOS_WEBSITE_CONTENT.md` | **⭐ CURRENT — read/hand-off this one.** The complete copy for the full expanded 17-page site (Home · How it works · Workflow · AI Brain · Integrations · External Scraping · Virtual Meet · Pages · Live Chat · Tickets · Beliefs · Founding team · Security & Compliance · Pricing · Docs · Book a demo · Contact). Every page names the tool it replaces; all real text; visuals as labeled placeholders. |
| `CONTENT_STRATEGY.md` | The IA + naming + framing + voice + honesty ledger (written for the original 10-page cut; still the reference for voice + the glossary). |
| `WEBSITE_FULL_CONTENT.md` | Full copy of the earlier 10-page HTML site (superseded by `ATMOS_WEBSITE_CONTENT.md` for the new structure; kept for reference). |
| `WEBSITE_CONTENT_MAP.md` | Structural map of the earlier 10-page HTML site (section order, components, visual slots, concept→page matrix). |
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
