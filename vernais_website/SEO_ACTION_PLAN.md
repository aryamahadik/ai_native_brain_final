# SEO action plan — getting Vernais surfaced in Claude, ChatGPT and search

Companion to `SEO.md`. That file records what is **done in code** and why. This one is the
**human execution order**, with the dependencies made explicit, because several of these steps
are expensive to redo if done out of order.

## The situation, measured (2026-08-08)

Four searches were run against a live commercial index. `vernais.com` did not appear in any of
them — including one that **forced the domain filter to `vernais.com`** and still returned
unrelated arXiv papers. That is not "outranked". That is **absent from the index**.

Since Claude, ChatGPT and Perplexity all retrieve from commercial indexes rather than crawling
their own, absent from the index means **structurally uncitable**, regardless of site quality.

Two findings that change the plan in `SEO.md`:

1. **The collision is commercial, not geographic.** `SEO.md` frames the entity problem as
   *Vernais, a commune in Cher*. A village does not compete for `vernais ai`. Two AI companies
   do: **VERN AI** (`vernai.com`, emotion recognition — has G2, LinkedIn, BestofAI, topai.tools)
   and **Vernaio** (`vernaio.com`, **AI root cause analysis** — the same conceptual category).
   `SEO.md` §4 names `vernais ai` as the first query to win; it is the *most* contested of the
   three. Expect **`vernais atmosphor`** and **`vernais company brain`** to convert first.

2. **Category queries are won off-site.** A representative buyer query — *"best AI tools to find
   why product metrics dropped across Jira Stripe Sentry"* — returned only roundup/listicle pages
   (Better Stack, Planyway, Bito, Honeycomb, eesel) and incumbents (Sentry Seer, Datadog Bits AI
   SRE, Atlassian Rovo). **Zero small-vendor homepages.** For any query that does not name you,
   the model reads *other people's pages* and names whoever is listed there. No amount of homepage
   work touches this.

**Infrastructure is confirmed sound.** `/how-it-works` serves its own prerendered content in
production (not the SPA shell), `sitemap.xml` is live with 27 URLs and real staggered `lastmod`,
`robots.txt` blocks nothing. The prerender work in `SEO.md` is paying off — it is simply waiting
on a crawler.

---

## Step 0 — Lock the name string. Do this before anything else.

**Everything downstream hardcodes this, and "byte-identical everywhere" is the whole point of
step 2.** Changing it later means redoing every profile by hand.

Decide the canonical string, e.g. **`Vernais by Atmosphor`**, plus:

- one canonical **logo file** (single source, not per-platform re-exports)
- one canonical **one-line description** (~110 chars, used verbatim on every profile)

Given the VERN AI / Vernaio collision, pairing the name with Atmosphor everywhere is the cheapest
available differentiator — it gives the index a compound token that neither competitor holds. This
is a **brand decision, not an SEO edit**; make it deliberately rather than by default.

---

## Step 1 — Today, ~1 hour. Unblock indexation.

Nothing else in this plan can pay out until this is done. It is the only same-week win available.

1. **Fix the sitemap duplicate first** so you submit a clean file. `/docs` appears to be listed
   twice — verify against `scripts/prerender.mjs` / the route resolver and rebuild.
2. **Google Search Console** — verify the property (DNS TXT is cleanest; you control the deploy).
   Submit `https://vernais.com/sitemap.xml`.
3. **Bing Webmaster Tools** — import verification from Search Console (~15 min). Submit the
   sitemap again. **Bing matters independently**: ChatGPT Search leans on it, so a page missing
   from Bing is invisible there regardless of Google.
4. **URL Inspection** on `/`, `/how-it-works`, `/docs` — confirm the *rendered HTML* shows real
   content. This is what proves the prerender survived deployment.
5. **Record the baseline.** Ask Claude, ChatGPT and Perplexity *"What is Vernais?"* and save the
   answers. They will not know. That is your before-picture, and it is the only honest one you
   will ever get.

---

## Step 2 — Week 1. Build the identity `sameAs` points at.

`sameAs` is how the index reconciles scattered mentions into one entity. It is the single highest-
value field for the name collision and is **deliberately empty** in `src/lib/seo.ts` — a fabricated
or dead link there is worse than an omission, because it is a false claim in the one place identity
is read from.

Create in this order (value-descending):

1. **LinkedIn company page** — the strongest single company record
2. **GitHub organisation** — set description, logo and website URL
3. **X**
4. **Crunchbase**

Use the **Step 0 strings verbatim** on all four. Then populate `SAME_AS` in `src/lib/seo.ts` and
redeploy.

**Then flush the social caches, once:** Facebook Sharing Debugger, LinkedIn Post Inspector, and a
paste into a private Slack channel. These caches are sticky — until something forces a re-fetch
they keep serving the pre-prerender card.

---

## Step 3 — Weeks 2–3. Get listed where the model reads.

This is the **Path B** lever and the highest-ceiling item in the plan.

- **G2** and **Capterra** vendor listings. Free, form + verification. These are both buyer
  surfaces and retrieval surfaces.
- **Outreach to the roundup publishers that actually surfaced** in the category query: Better
  Stack, Planyway, Bito, Honeycomb, eesel. Getting added to an existing "best X tools" post is
  worth more than a new page on your own domain, because that is the page the model retrieves.

---

## Step 4 — Weeks 3–6. Write the content that wins category queries.

`SEO.md`'s closing section already specifies the method correctly. Applying it:

- **Comparison pages** against the tools buyers actually shortlist — written honestly, **including
  where the competitor is the better fit**. Answer engines quote balanced sources and discount
  pure advocacy.
- **A category-definition page** — what "artificial organizational intelligence" / cross-tool
  cited root-cause analysis *is*, independent of your product.
- **A page per connector** with genuinely specific content, not a template with the name swapped.

**Format is load-bearing.** Answer engines decompose a query into sub-questions and retrieve
*passages*. Write each substantive claim as a **self-contained question-shaped heading** followed
by a short answer that survives being read with **no surrounding context**. Quantified claims with
their measurement conditions stated are what gets quoted.

---

## Step 5 — Week 4 onward. Community.

Reddit and HN threads are retrieved heavily for software recommendations and are a **distinct
surface from listicles**. r/ProductManagement, r/devops, r/analytics, HN. Real participation —
being *discussed* is worth more than being listed, and transparent self-promotion is tolerated
in these venues while astroturfing is punished permanently.

---

## Ongoing — the feedback loop, every 2 weeks

Rankings are not the metric. **Citability** is. Two questions, three tools:

| question | what a good answer proves |
|---|---|
| *"What is Vernais?"* | **Path A** landed — brand queries resolve to you, not VERN AI |
| *"What tools do cross-tool root cause analysis for product teams?"* | **Path B** landed — you are in the category's retrieved set |

Ask both in Claude, ChatGPT and Perplexity. Log the answers. In Search Console, filter to queries
containing *vernais* and watch, in this order:

1. All 27 URLs reach **Indexed** in Page Indexing
2. Impressions appear on `vernais atmosphor` / `vernais company brain`
3. Site name and sitelinks appear on the brand query
4. A Knowledge Panel becomes claimable

---

## Timing, honestly

| | when |
|---|---|
| Indexation after Step 1 | days to ~2 weeks |
| Brand query resolves to you | weeks, and **gated on Step 2 existing** |
| Category queries name you | months, and driven by Steps 3–5, not by the site |
| Entity separation from VERN AI / Vernaio | months |

Only Step 1 is a same-week win. Everything else compounds and is gated on the step above it —
which is why the order matters more than the effort.

## Not doing, deliberately

`llms.txt` (no honoured adoption; Google's own AI docs say AI-specific files are unnecessary),
`SoftwareApplication` schema (needs `offers` or a first-party `aggregateRating`; copying a review
site's rating is publishing someone else's rating as your own), Wikipedia (will not survive
notability review for a new vendor). Wikidata is realistic but **only after** Step 2 and 2–3
independent non-self-published references exist — created earlier it is deleted as unreferenced.
Full rationale in `SEO.md`.
