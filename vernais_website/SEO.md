# SEO

The problem this site has is unusual: **"Vernais" is already taken.** It is a commune in Cher,
France, and a near-homonym of _vernis_ (French for varnish). A search for the brand returns a
village. That is an **entity** problem before it is a keyword problem — Google has to learn that a
second thing called Vernais exists, what kind of thing it is, and which profiles around the web are
the same thing. Keywords do not fix that; corroborated identity does.

This file records what is already done in code, and what only a human can do.

---

## Done in code

|                      |                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------- |
| **Prerendering**     | All **27** routes render to static HTML at build time (`scripts/prerender.mjs`).            |
| **Per-page head**    | Own `<title>`, description, canonical, Open Graph and Twitter tags, from one resolver.      |
| **Docs sections**    | The 8 `/docs/:section` pages are prerendered with their own title and description.          |
| **Structured data**  | `Organization` + `WebSite` graph on the home page; `BreadcrumbList` on interior pages.      |
| **Crawl primitives** | `robots.txt` (blocks nothing, declares the sitemap) and `sitemap.xml` (25 URLs).            |
| **One hostname**     | `www` 301s to the apex in the Caddyfile, matching the canonical tags.                       |
| **Real 404**         | Unknown URLs get a **404 status** and a noindex page, not a 200 copy of the home page.      |
| **Duplicates**       | `/docs/start` canonicalises to `/docs` — they render the same bytes. `/sign-in` is noindex. |
| **Social cards**     | Absolute `og:image` with declared width/height, so the first share renders the image.       |
| **LCP**              | The Google Fonts stylesheet no longer blocks the first paint.                               |

### One resolver, not four

`src/lib/routeMeta.ts` answers "what is this URL and what goes in its head", and the prerenderer,
the sitemap, the runtime `<head>` and the noindex decision all read it. They used to decide
separately, and the failure that caused was silent and expensive: `RouteHead` matched routes with
`===`, which cannot match a pattern, so `/docs/start` matched nothing, took the not-found branch and
**stamped `noindex` on all eight documentation pages the moment React hydrated** — the served HTML
saying one thing and the live DOM the opposite, on the largest body of content the site has.

### Why prerendering was the critical one

`vite build` produced exactly **one** `index.html`. Every route served that same shell: the same
title, no canonical, and an empty `<div id="root">`. Content only appeared after React ran.

That is fine for a browser and broken for everything else. Instrumented measurements of real crawler
traffic (Vercel/MERJ) found **GPTBot fetches JavaScript files in 11.5% of requests and ClaudeBot in
23.8% — and neither executes them.** Social and chat unfurlers (Slack, LinkedIn, X, WhatsApp) do not
either. So every link anyone shared showed the home page's title whatever page it pointed at, the
social card had no image at all (`og:image` was a relative path, which Open Graph does not resolve),
and an AI crawler asked to cite the site found an empty div.

`npm run build` now runs the prerender automatically. `src/lib/seo.test.ts` reads the built output
and fails if any of it regresses — none of this breaks loudly on its own, because the site keeps
working perfectly in a browser while crawlers quietly go back to reading nothing.

### Deliberately NOT done

- **`llms.txt`** — a proposal with effectively no honoured adoption. Google's own AI documentation
  says you do not need AI-specific files. It is currently the most common piece of wasted SEO effort.
- **`SoftwareApplication` schema** — its rich result needs `offers` or an `aggregateRating`. There is
  no public price object and no first-party reviews, and copying a rating from a review site is
  publishing someone else's rating as your own.
- **Sitelinks search box (`SearchAction`)** — retired; the markup can no longer render anything.
- **`FAQPage` / `HowTo`** — removed from Google Search.
- **Dynamic rendering** (serving crawlers different HTML) — Google formally deprecated it.
- **`priority` / `changefreq` in the sitemap** — ignored. `lastmod` is derived from real file
  modification times, not the build clock, because a sitemap that claims all 25 pages changed on
  every deploy gets its `lastmod` discounted entirely.
- **Blocking AI crawlers** — that would forfeit the citations this work exists to win.
- **Rewriting the home `<h1>`** to carry the brand token. "Vernais" already appears in the title, the
  eyebrow directly above the `<h1>`, `og:site_name` and the `WebSite` node, which is most of what
  Google reads for a site name. Changing the hero headline is a brand decision, not an SEO edit.

---

## Needs a human

### 1. Verify the property, today

Google Search Console and Bing Webmaster Tools. Do this **before** judging any of the above, so there
is a real before/after baseline. Bing matters independently: ChatGPT Search and Copilot lean on
Bing's index, so a page missing there is invisible to them regardless of Google. Bing can import
verification from Search Console, so it is about fifteen minutes for both. Submit `sitemap.xml` in
each.

### 2. Create the profiles, then fill in `sameAs`

`sameAs` is how Google reconciles scattered mentions into one entity — it is the single most
important field for the name collision, and it is currently **empty on purpose** in
`src/lib/seo.ts`. A fabricated or dead link there is worse than an omission, because it is a false
claim in the one place identity is read from.

In order of value: **LinkedIn company page** (the strongest single company record), **Crunchbase**,
**GitHub organisation** (set description, logo and website URL), **X**, then **G2 or Capterra**.

Use a byte-identical name, logo and one-line description on every one of them. Then add the URLs to
`SAME_AS` and redeploy.

### 3. Flush the social caches, once, after the first deploy

Facebook's Sharing Debugger, LinkedIn's Post Inspector, and a paste into a private Slack channel.
These caches are sticky: until something forces a re-fetch they keep serving the old card, which had
the home page's title and no image at all.

### 4. Win the qualified query first

Do not treat "rank #1 for _vernais_" as the near-term goal — an established geographic entity does
not move quickly. The queries that come first are **"vernais ai"**, **"vernais atmosphor"**,
**"vernais company brain"**. Track them in Search Console filtered to queries containing _vernais_.

The leading indicators, in the order they normally appear:

1. All 25 URLs reach **Indexed** in the Page Indexing report, and URL Inspection's rendered HTML
   shows real content — this is what proves the prerender worked.
2. Impressions appear on the qualified queries.
3. The site name and sitelinks appear on the brand query.
4. A Knowledge Panel becomes claimable.

### 5. Later, and only in this order

**Wikidata** — realistic, but only _after_ the profiles exist and 2–3 independent, non-self-published
references do too. Created earlier it gets deleted as unreferenced. Do not attempt a Wikipedia
article for a new vendor; it will not survive notability review.

**Content that wins category queries** — comparison pages against the tools buyers actually
shortlist (written honestly, including where the competitor is the better fit), a category-definition
page, and a page per connector with genuinely specific content. Answer engines decompose a query into
sub-questions and retrieve passages, so write each substantive claim as a self-contained
question-shaped heading followed by a short answer that survives being read with no surrounding
context. Quantified claims with their measurement conditions stated are what gets quoted.
