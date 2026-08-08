# Real-markup fixtures — pages nobody here wrote

Graded by `tools/verify_extract_deterministic.py` §D10–D16. Ground truth lives in
`ground_truth.json`, **never in the gate** and never in the markup.

## Why this corpus exists

The synthetic fixtures in the parent directory were each hand-written to exercise one mechanism, and
a reader scored only against pages built to be read scores far better than it deserves. Measured the
same day, on the same code:

| corpus | deterministic extraction fired |
|---|---|
| synthetic ten | **8/10** |
| real pages (9) | **4/9** — and all four wins came from `induction`, the weakest reader, while `jsonld`, `microdata`, `rdfa` and `payload` fired **zero** times |

A corpus containing only pages we wrote is exactly how a gap that size stays invisible. It has since
grown to **39 graded pages + 2 divergences**, and every reader in the chain now earns its place on
markup nobody here controls.

## The rules this corpus is held to

1. **The HTML is byte-exact as fetched.** Nothing is edited into it — not even the
   `data-expect-items` attribute the synthetic corpus carries on `<body>`, because a fixture whose
   markup we touched is no longer evidence about real markup. Truth lives in the sidecar.
2. **Ground truth is derived INDEPENDENTLY of the reader.** Every count here came from inspecting
   the markup and asking what a human would call "the list of things this page is about" — not from
   running the code under test. A corpus whose answers come from the code it grades measures nothing.
3. **A recorded count is re-derivable, not asserted.** Each entry records the CSS selector the count
   came from, and the gate re-runs that selector and requires the same number. A ground-truth file
   and the markup it describes drifting apart is the one failure this section could not survive.
4. **Declining is always allowed; claiming wrongly never is.** A reader that returns nothing costs a
   model call — which is what shipped before these readers existed. A reader that claims a page and
   is wrong produces `page_type=structured_data` over bad data, and nothing downstream can tell that
   from a good read. So the gate's one hard invariant is *no page is claimed with the wrong number
   of items*.
5. **Negative controls are first-class**, and they come in genuinely different flavours. Eleven of
   the thirty-five carry no content list at all, and each exercises a different restraint.
6. **Contested pages are recorded, not graded.** Where "how many items does this page have" has more
   than one defensible answer, the page goes in `divergences`: excluded from the ratio, but with its
   current behaviour pinned so it cannot change silently.

⚠️ **The ratio is not the goal and must not become one.** It went *down* during this work, when
`iana_root_db` (1595 rows) and `pypi_classifiers` (895) stopped being claimed — because they were
being silently truncated to 500 and reported as complete reads. Losing two wins to remove two wrong
answers is the trade this whole design exists to make.

## What each page was kept for

### Reproductions — a page kept because it once produced a wrong answer

| page | items | what it reproduces |
|---|---:|---|
| `lobsters` | 25 | **D5.** 24 `<li class="story">` + one `<li class="story negative_1">` in one `<ol>`. Exact-signature bucketing split them 24 + 1 and induction returned 24 as a complete read. |
| `svelte_blog` | 103 | **D5 across PARENTS, at 4× the scale.** 70 + 32 articles in one container and the newest alone as `article.top.svelte-u4k2t` in its own `div.container` — under a parent with too few children to be collected at all, so the hero was invisible before any merge could reach it. |
| `devto_python` | 15 | **D14.** A card that is mostly interface — byline, Follow button, tag chips, reaction counts — around one headline. Item `text` came back as the entire subtree, author repeated three times. |
| `pypi_classifiers` | 895 | **D14, uniform and at scale.** Every one of 895 rows is an `<a>` beside a clipboard `<button>` reading "Copy". Its field is 37 characters, which is why a 40-char slot floor refused the page by a margin of three. |
| `books_toscrape` | 20 | **Two at once.** `star-rating Three`/`Five` forged a fresh relative path per rating value (regularity 0.286); and its longest field is a 21-char title, which a reused ITEM-mass floor of 40 could never admit. |
| `quotes_toscrape` | 10 | **D6.** Publishes 10 `schema.org/CreativeWork` microdata items that the caller's type map dropped, so a *declared* format lost to an *inferred* one. |
| `hackernews` | 30 | **The layout-table control.** The whole page is nested `<table>` scaffolding with no `<th>` anywhere: the table reader must refuse it while induction still reads the 30 submissions. |
| `go_dev_blog` | 273 | **N5 — a record that is not an ELEMENT.** Each post is two sibling `<p>` under one `<div>`: `p.blogtitle` (headline · date · author) then `p.blogsummary`. Induction took the blogtitle run and reported 273 items with the right *count* and half the record — **0 of 273 summaries and 0 of 273 authors** appeared anywhere, median item 27 chars. Also the blank-slot case: 2 of the 273 ship an empty `<p class="blogsummary">`, and refusing on those returned nothing at all. |
| `rust_blog` | 384 | **The headerless data table.** 397 bare `<tr>` in one `<table class="post-list">`, no `<thead>` and no `<th>` anywhere, so the whole archive went to the model. 13 of the rows are year headings (`<td></td><td><h3>Posts in 2026</h3></td>`) — claiming 397 would be the right shape and the wrong list. |
| `nextjs_blog` | 71 | **An honest decline, kept for its REASON (N3).** 71 posts sharing 164 author chips — a ragged repeated sub-list — so the per-item shapes agree on 14% of their paths. That sentence existed before N3 and reached nobody, because `deterministic_items` took no report. |
| `vuejs_blog` | 15 | **The other side of the blank-slot rule.** Its summary is a variable number of `<p>` in one prose `<div>`; D14 keeps the container out of the body, so the body is `p[1]` — and one post has one paragraph, so that slot is *absent*. Absent is not blank: go.dev is now read, this is not. |
| `wikipedia_ja` | 193 | **D23 — the slug that deleted a whole page's payload.** A 2-column `wikitable` whose headings are Japanese. The field-key slug filtered to `[0-9a-zA-Z]`, so both headings produced `None` and `table_items`' `if not key: continue` dropped every field: **193 of 193 records carried `fields: None`** while their own `text` proved the columns had been read. Its pair is `wikipedia_countries` — the same kind of list in Latin script, which always returned 100% — and that pair is what makes the variable the SCRIPT rather than the markup. |
| `ecb_press` | 10 | **D24 — a dated list read as a glossary.** Its one qualifying `<dl>` has 10 `<dt>` and every one is a date, so every record came back `title='7 August 2026'`, `date=None`, `fields={'term': …, 'definition': …}` — titled with a date, unplaceable in time, and a payload claiming glossary vocabulary for a diary. ⚠️ **Not a truncation:** 62 of the page's 69 press links are navigation index pages, and the other seven `<dl>` are 2-entry metadata lists (`Abstract:`, `JEL Code:`) the reader already refuses. 10 is the whole list. |
| `gnu_press_ptbr` | 33 | **N5-B — the dated-list judgement was ENGLISH-ONLY.** Its one `<dl>` is 33 `<dt>`/34 `<dd>` and every `<dt>` is a date written the Portuguese way — `14 de Janeiro de 2004`: a `de … de` connector English does not use, a capitalised month, and `Março` carrying a cedilla. MEASURED before the fix, `_is_dateish` matched **0 of 33** and `_iso_date` read **0 of 33**, so the list missed the dated-list bar and came back a GLOSSARY — 33 records each titled with its own date, `date=None`, `fields={'term','definition'}`. That is the identical `ecb_press` defect reached purely by changing language. ⚠️ **Not the ECB page in German:** MEASURED, ecb.europa.eu serves `index.de.html` as a JavaScript shell with **zero `<dl>`**, and every archived snapshot back to 2024 is the same — only the English page was ever server-rendered, and as of this capture the live English page no longer is either. |
| `gnu_press_en` | 33 | **The CONTROL half of that pair** — the same list, same markup, same 33 entries, reading `14 January 2004`. It read correctly before the language fix and reads identically after, which is what makes the pair evidence: the only variable is the LANGUAGE, so the pt-BR failure cannot be blamed on GNU's markup, on the `<dl>` shape, or on the two-`<dd>` entry both pages share. Same role `wikipedia_countries` plays for `wikipedia_ja`, where the isolated variable is the script. |
| `wikinews_fr` | 0 | **D25 — the page's list did not render.** fr.wikinews names the `DynamicPageList` extension, which is not installed, so MediaWiki HTML-**escaped** the tag and its 7 day blocks arrive in the DOM as visible text reading `<DynamicPageList> category=5 août 2026 suppresserrors=true … </DynamicPageList>`. Induction read all 7 as articles. The boilerplate pass correctly *declined* (stripping the shared phrase leaves nothing), so nothing downstream could have caught it — a template directive must not be read as content in the first place. |

### Shape families

| page | items | reader | why it earns its place |
|---|---:|---|---|
| `iana_root_db` | 1595 | — | The flagship data table, and now the **truncation control**: read completely or declined, never the caller's first 500. |
| `iana_http_status` | 75 | `table` | One qualifying table; 11 rows are range placeholders with an empty cell. |
| `archlinux_news` | 50 | `table` | A news feed rendered as a table. ⚠️ Page 1 of 14 — its truth is 50, not the site's 700. |
| `wikipedia_countries` | 240 | `table` | `rowspan` and `colspan` in the wild, so it exercises the grid fill rather than a flat cell walk. |
| `peps_index` | 733 | — | **Why `table_items` demands exactly one qualifying table.** Nine tables share a header and a tenth repeats PEP 801. |
| `kernel_org` | 9 | — | Nine real release rows in a table that names no columns. Still declined once headerless tables became readable (D18), but now for a different and better reason: the table sits inside an `<aside>`, which the page itself declares is not its content. |
| `craigslist` | 0 | — | Its only table is an event calendar whose `<th>` read `S M T W T F S` — the axis-label rule. Its 182 repeating `<li>` are a navigation directory. |
| `python_glossary` | 174 | `dl` | 176 `<dt>` but 174 `<dd>`: two alias runs share one definition, which is the HTML rule a `<dt>` run + `<dd>` run is ONE entry. Also 177 Sphinx `¶` permalinks. |
| `pep8` | 0 | — | **The strongest `dl` negative**, because it is not degenerate: rich markup whose only `<dl>` is five pairs of document metadata a naive reader claims happily. |
| `mdn_glossary` | 0 | — | Its 603-term glossary exists only as a sidebar `<nav>` inside an `<aside>`. Recorded 0 because the reader's region policy treats nav/aside as chrome — a policy statement, not an oversight. |
| `gnu_software` | 388 | — | 388 packages as a flat run of bare `<a>` with no `<li>` and no per-item class. Declined; kept because it defeats any reader that requires a repeated class. |
| `hn_rss` · `lobsters_rss` · `blogger_rss` | 30 · 25 · 50 | `feed` | RSS 2.0. `lobsters_rss` is the **HTML-vs-feed pair** for `lobsters` — same site, same front page, same 25 stories, two completely different readers. |
| `atom_cpython` · `atom_rust` | 10 · 10 | `feed` | **Genuine Atom** (`<feed>`/`<entry>`). The only two fixtures that exercise that branch — everything else named "atom" turned out to be RSS. |
| `bbc_news` | 48 | — | Cross-parent fragmentation (three grids, some holding three cards) *and* an honest decline: six styled-components layout variants, so regularity refuses. 48 DOM cards, 37 unique hrefs. |
| `remix_blog` | 41 | — | 41 grid children that are bare `<div>` with no class and no data-attribute at all. |
| `gatsby_blog` | 4 | `induction` | Emotion-generated classes. Recorded as the 4 cards under the page's only `<h2>`; `article` = 8 is the known near-miss. |

### Negative controls — five distinct flavours of nothing

`stackoverflow_py` (Cloudflare Precursor interstitial) · `realpython` (Cloudflare interstitial) ·
`nuxt_examples` (124-byte meta-refresh redirect) · `apache_projects` (classic JS shell, no payload
to fall back on) · `elk_zone` (100 empty loading skeletons — a reader counting DOM nodes claims 100
items of nothing) · `sourcehut_lists` (complete, server-rendered, and simply listless) ·
`wikipedia_article` (prose, plus 124 RDFa `typeof` that describe no items) · `rfc_plaintext` (plain
text parsed as HTML) · `craigslist` / `mdn_glossary` / `pep8` (navigation and metadata decoys).

### Divergences — recorded, not graded

| page | we claim | the page's list | why it is contested |
|---|---|---|---|
| `tiobe_index` | `microdata` / 4 | 20 | The page declares a four-entry FAQ as microdata and its actual subject — a 20-language ranking — as a plain `<table>`. Precedence says a declaration outranks an inference, so the ladder returns the FAQ. Neither reader is wrong about what it read; the assumption that breaks is that whatever a page *declares* is what the page is *about*. |
| `nuxt_docs` | `induction` / 11 | — | A marketing homepage with 11 feature cards, 11 module cards and 10 showcase logos. A count of 11 would be matched just as well by a reader that returned the *modules*, so this page cannot grade a count at all. |

## Refreshing a page

These are snapshots; the live sites move. Re-fetch with a desktop UA, then **re-derive the count with
the recorded selector and update `ground_truth.json` in the same commit** — a refreshed page with a
stale count is worse than a stale page, because the gate will then grade correct behaviour as a
failure (or, worse, the reverse).

```sh
curl -sSL -A 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' \
     "$(python3 -c 'import json;print(json.load(open("ground_truth.json"))["pages"]["lobsters"]["source_url"])')" \
     -o lobsters.html
```

⚠️ `devto_python` is the **server-rendered** DOM (15 cards). The live page's client-side feed grows
to ~46 after hydration, which is the shape the original defect report measured. Capturing that needs
the browser path (`scraper_patchright` / `scraper_exhaust`), not `curl`.

⚠️ `bbc_news`'s selector deliberately uses a `class*=` substring: the styled-components build hash
(`-sc-3a0d8802-0`) changes on every BBC deploy, so an exact class selector will silently match zero.
