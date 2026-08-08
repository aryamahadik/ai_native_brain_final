# P7c fixtures — deterministic extraction beyond JSON-LD

Three documents for the readers `../README.md`'s corpus cannot exercise. Graded by
**`python3 -m tools.verify_extract_deterministic`** (groups D2, D3, D5).

They live in a SUBDIRECTORY on purpose. The parent corpus is FROZEN: `loader.py` holds a
hand-written `FIXTURES` table, `verify_scraper`'s G16 counts rows in it, and
`fixtures.scraper.loader` reports a pinned 400-check tally. Adding a file to the parent directory
without adding it to that table would be a fixture nothing grades; adding it to the table moves
three published numbers. Neither is worth it for coverage that belongs to one gate.

Same rules as the parent corpus, and for the same reasons:

* **Ground truth lives in the FILE**, on `<body data-expect-items="…">`, so the gate asserts against
  the document rather than against a constant retyped into the gate. Extra declarations
  (`data-reader`, `data-non-item-subjects`, `data-expect-ten-point`, `data-typeof-spellings`) name
  what each file is *for*, so a check cannot silently start measuring something else.
* **Every URL is under an RFC-2606 reserved name** (`example.org` / `example.net`). Nothing here is
  ever fetched, but `assert_public_url` does REAL DNS and a fixture is not the place to find out.
* **No JavaScript.** These are byte-level fixtures; the browser half of the corpus is next door.

| file | declares | what it is FOR |
|---|---|---|
| `microdata_reviews.html` | 6 | schema.org **microdata**. Every Review is NESTED inside a Product `itemscope` — the standard product-review markup, and the shape that made the first version of the reader return **zero** items. Also carries four subjects that are NOT items (Product, Offer, Brand, Person-per-review), so a reader that emits every `itemscope` returns 14 rather than 6, and one review on a **declared ten-point scale**, because assuming 5 turns a 7/10 into a top mark. |
| `rdfa_reviews.html` | 5 | **RDFa Lite**. `typeof` is spelled three ways in one document — bare `Review`, prefixed `schema:Review`, and a full IRI — and they are one type. One rating is `<span content="4">★★★★</span>`, because RDFa lets `content` override element text on ANY element (microdata restricts that to `<meta>`) and a reader that takes the text gets a run of glyphs where a number belongs. |
| `no_structure.html` | **0** | The **negative control**: induction must DECLINE and let the page fall through to the model. Five separate traps on one page, one per requirement in the confidence floor — a long unclassed article (no signature, no internal structure), a `<dl>` and a `<ul>` of one-line siblings, a run of five `div.tile` that share a class and have real children and real text but whose inner shapes **disagree** (the regularity requirement is the only thing that rejects those), and a run of empty `div.spacer` (signature and children, no text). If anything claims items here, it is inventing them. |

⚠️ **`data-expect-items` on the two positive fixtures is the count of ITEMS, not of subjects.** The
raw reader is type-agnostic by design — it returns every subject that has a body property, and the
CALLER drops the ones whose declared type is not an item type, so the vocabulary that ships is
`ai_web_scraper._JSONLD_ITEM_TYPES` rather than a copy of it living in the reader. Reading the raw
reader directly therefore gives **7** and **6** here (the Offer and the Product each carry a
`description` long enough to qualify), and `deterministic_extract` gives 6 and 5. Both numbers are
correct; they are answers to different questions.
