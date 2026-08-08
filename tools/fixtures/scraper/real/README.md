# Real-markup fixtures — pages nobody here wrote

Graded by `tools/verify_extract_deterministic.py` §D10–D12. Ground truth lives in
`ground_truth.json`, **never in the gate** and never in the markup.

## Why this corpus exists

The synthetic ten in the parent directory were each hand-written to exercise one mechanism, and a
reader scored only against pages built to be read scores far better than it deserves. Measured the
same day, on the same code:

| corpus | deterministic extraction fired |
|---|---|
| synthetic ten | **8/10** |
| real pages | **4/9** — and all four wins came from `induction`, the weakest reader, while `jsonld`, `microdata`, `rdfa` and `payload` fired **zero** times |

A corpus containing only our own pages is exactly how a gap that size stays invisible.

## The rules this corpus is held to

1. **The HTML is byte-exact as fetched.** Nothing is edited into it — not even the
   `data-expect-items` attribute the synthetic corpus carries on `<body>`, because a fixture whose
   markup we touched is no longer evidence about real markup. Truth lives in the sidecar.
2. **A recorded count is re-derivable, not asserted.** Each entry records the CSS selector the
   count came from, and the gate re-runs that selector against the page and requires the same
   number. A ground-truth file and the markup it describes drifting apart is the one failure this
   section could not survive.
3. **Declining is always allowed; claiming wrongly never is.** A reader that returns nothing costs
   a model call — which is what shipped before these readers existed. A reader that claims a page
   and is wrong about it produces `page_type=structured_data` over bad data, and nothing downstream
   can tell that from a good read. So the gate's one hard invariant is *no page is claimed with the
   wrong number of items*.
4. **Negative controls are first-class.** Three of the nine carry no list at all: an encyclopaedia
   article, a plain-text RFC parsed as HTML, and — unplanned, and worth keeping — a Cloudflare
   interstitial the fetch happened to receive. A challenge page read as content is the
   silent-garbage failure this rebuild exists to remove.

## What each page was kept for

| page | items | why it earns its place |
|---|---:|---|
| `lobsters` | 25 | **The D5 reproduction.** 24 `<li class="story">` + one `<li class="story negative_1">` in a single `<ol>`. Exact-signature bucketing split them 24 + 1 and induction returned 24 as a complete read. |
| `devto_python` | 15 | **The D14 reproduction.** A card that is mostly interface — byline, Follow button, tag chips, reaction counts — around one headline. Item `text` came back as the entire subtree, author repeated three times. |
| `quotes_toscrape` | 10 | **The D6 reproduction.** Publishes 10 `schema.org/CreativeWork` microdata items; the reader reads all 10 and the caller's `_JSONLD_ITEM_TYPES` map drops every one, so a *declared* format loses to an *inferred* one. |
| `hackernews` | 30 | Table markup with unclassed metadata rows between the items. |
| `blogger_python` | 8 | Utility-class markup — long identical class tuples. |
| `books_toscrape` | 20 | Currently **declined**: the per-item `star-rating Three`/`Five` class is part of the relative-path key, so each rating value forges its own path and shared-shape share collapses to 29%. Kept so the cost of that path key stays measurable rather than folklore. |
| `wikipedia_article` | 0 | Negative control. Also carries 124 RDFa `typeof` attributes and a JSON-LD block, none describing content items. |
| `rfc_plaintext` | 0 | Negative control — plain text parsed as HTML, the degenerate input. |
| `realpython` | 0 | Negative control — a Cloudflare `Just a moment...` interstitial. |

## Refreshing a page

These are snapshots; the live sites move. Re-fetch with a desktop UA, then **re-derive the count
with the recorded selector and update `ground_truth.json` in the same commit** — a refreshed page
with a stale count is worse than a stale page, because the gate will then grade correct behaviour
as a failure (or, worse, the reverse).

```sh
curl -sSL -A 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' \
     "$(python3 -c 'import json;print(json.load(open("ground_truth.json"))["pages"]["lobsters"]["source_url"])')" \
     -o lobsters.html
```

⚠️ `devto_python` is the **server-rendered** DOM (15 cards). The live page's client-side feed grows
to ~46 after hydration, which is the shape the original defect report measured. Capturing that
needs the browser path (`scraper_patchright` / `scraper_exhaust`), not `curl`; the fragmentation
mechanism it exhibits is the same one `lobsters` reproduces offline.
