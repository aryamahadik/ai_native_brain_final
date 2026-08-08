# SCRAPER P0 — how the LLM cost ledger reaches the server and the UI

**Status:** design only. Nothing in this document has been implemented. It is the wiring spec for the
phase after P0 (instrument-and-gate), written from a read-only pass over the live code so that phase
is pure execution.

**Scope of this pass:** read-only. The only file created is this one. `ai_web_scraper.py` and
`server.py` are owned by other workers and were not touched.

---

## 0. The headline finding, stated first

> **`server.py` never reads `<output>_status.json`. Not once. There is no code path, live or dead,
> that opens it.**

Verified: `grep -n "_status.json" server.py` → **no match**. The eight `status_file` hits in
`server.py` (`22821`, `22832-22833`, `22843`, `22850`, `22930`) all refer to a **different file** —
`~/.cache/atmos_kg/scrape_kg/<scrape_id>.json`, the receipt written by the `brain.ingest_scrape`
KG worker (`server.py:22843-22844`), read at `server.py:22930-22935`. That file has nothing to do
with the scraper's URL tracker or the ledger.

And the second half of the finding, which closes the only other route the ledger could have taken:

> **In the DETACHED path — which is the production default — the scraper's return value is
> discarded, so `result["llm"]` never reaches the done-file either.**

`ai_web_scraper.py:3201` calls `await ai_web_scraper(...)` **without assigning the result**;
`final` is built at `:3199` as `{"status": ..., "error": ...}` and rewritten at `:3212` / `:3216`;
only that dict is written to the done-file at `:3219`. `SCRAPE_DETACHED` defaults to **on**
(`server.py:22772`).

**Consequence:** the ledger exists, is correct, and is written to disk — and today it is
**unreachable from every product surface**. Exactly one file on disk carries it
(`<output>_status.json`), and nothing reads that file. The wiring below is therefore not "surface an
existing field"; it is "open a file the server has never opened".

---

## 1. Ground truth: what the ledger is and where it lands

### 1.1 The in-memory ledger

| thing | file:line |
|---|---|
| `_LLM_LEDGER` module global + `_LLM_LOCK` | `ai_web_scraper.py:138-140` |
| `record_llm_usage(job, usage, seconds, error=False)` | `ai_web_scraper.py:148-167` |
| `llm_ledger() -> dict` (snapshot copy, safe to serialise) | `ai_web_scraper.py:170-175` |
| `reset_llm_ledger()` | `ai_web_scraper.py:178-182` |
| `LlmBudgetExceeded` + `_llm_budget_check()` | `ai_web_scraper.py:185-196` |
| price constants `MISTRAL_PRICE_IN` / `_OUT` | `ai_web_scraper.py:132-133` |
| spend ceiling `SCRAPER_MAX_RUN_USD` (0 = off) | `ai_web_scraper.py:136` |

### 1.2 The exact serialised shape

`llm_ledger()` (`ai_web_scraper.py:170-175`) returns:

```json
{
  "calls": 38,
  "prompt_tokens": 412903,
  "completion_tokens": 51120,
  "usd": 0.1698,
  "seconds": 214.7,
  "errors": 2,
  "by_job": {
    "extract":           { "calls": 31, "prompt_tokens": 0, "completion_tokens": 0, "usd": 0.0, "seconds": 0.0, "errors": 0 },
    "url_filter":        { "...": "same six keys" },
    "query_variations":  { "...": "same six keys" },
    "block_diagnosis":   { "...": "same six keys" },
    "pagination_resolve":{ "...": "same six keys" }
  }
}
```

Per-job blank template: `ai_web_scraper.py:143-145`. The five job labels and their call sites:

| job | recorded in | file:line of the `job=` label |
|---|---|---|
| `query_variations` | `_llm_query_variations` | `ai_web_scraper.py:436` |
| `extract` | `process_html` | `ai_web_scraper.py:1030` |
| `url_filter` | `ai_filter_urls` | `ai_web_scraper.py:1156` |
| `block_diagnosis` | `diagnose_blocked_html` | `ai_web_scraper.py:1231` |
| `pagination_resolve` | `resolve_next_page_url` | `ai_web_scraper.py:1481` |

All five funnel through `generate_content_with_intelligent_fallback(...)`
(`ai_web_scraper.py:464`), which records success at `:497` and error at `:504`.

### 1.3 Where it is written to disk

`ai_web_scraper.py:1827-1840` — `save_tracker()` inside `scrape_multiple_urls_to_file`:

```
1822  status_filename = output_filename.replace(".json", "_status.json")
1823  status_file     = Path(__file__).parent / status_filename
...
1837      "llm": llm_ledger(),
1839  with open(status_file, "w", ...)
```

So the ledger is a **top-level `"llm"` key** in the same document that already carries
`total / open / partial / blocked / failed / urls` (`:1828-1838`).

`save_tracker()` is called from **five sites only** — `:1860` (`mark_open`), `:1870`
(`mark_captcha_open`), `:1890` (`mark_captcha_blocked`), `:1908` (`mark_blocked`), `:1915`
(`mark_failed`). It is refreshed on every URL outcome, so the file is **readable DURING a run and
survives a crash**. It is *not* written at run start or run end. → **A run that dies before its
first URL outcome leaves no status file at all.** Any reader must treat "file absent" as "no data
yet", never as an error.

### 1.4 The resolved path — proven, not assumed

`server.py:23891-23893` builds the output path per workspace and passes it as an **absolute** string:

```
_scrape_dir = ~/.cache/atmos_kg/scrapes/<workspace_id or "shared">
out         = str(_scrape_dir / f"scrape_{sid}.json")
```

It rides to the child through the args file (`server.py:23970-23971`, key `"output"`), is read back
at `ai_web_scraper.py:3203`, and `Path(repo) / <absolute>` collapses to the absolute path
(pathlib absolute-join). Executed offline to confirm:

```
server passes output_filename = /Users/…/.cache/atmos_kg/scrapes/ws-abc/scrape_ws20260807x1.json
scraper output_file           = /Users/…/.cache/atmos_kg/scrapes/ws-abc/scrape_ws20260807x1.json
scraper status_file           = /Users/…/.cache/atmos_kg/scrapes/ws-abc/scrape_ws20260807x1_status.json
absolute-join preserved       = True
```

**So the server already holds everything it needs to find the file:** `job["output"]`
(`server.py:24021`, persisted at `:22786`, restored at `:23262`). Deriving the sibling is one
`.replace()`.

⚠️ `str.replace` replaces **all** occurrences. Proven edge case:

```
"/…/scrapes/a.json.b/scrape_ws1.json"  →  "/…/scrapes/a_status.json.b/scrape_ws1_status.json"
```

A workspace id containing `.json` corrupts the directory component. Workspace ids are slugs/uuids so
this is theoretical, but the reader must be written against the **basename**
(`p.with_name(p.stem + "_status.json")`), not a whole-path `.replace`.

---

## 2. Server lifecycle map (every claim file:line)

| stage | file:line | notes |
|---|---|---|
| `SCRAPE_DETACHED` default **on** | `server.py:22772` | detached is production |
| run dir for log/stop/done/args | `server.py:22777` | `~/.cache/atmos_kg/scrapes/_runs` — **not** where `_status.json` lives |
| `POST /api/webscrape/start` | `server.py:23832` | |
| per-workspace `out` path built | `server.py:23891-23893` | the anchor the status file hangs off |
| args file written (`"output": out`, `"done_file"`) | `server.py:23970-23976` | |
| detached `subprocess.Popen` | `server.py:24011-24014` | `ai_web_scraper.py --args-file` |
| job registered (`output`, `done_file`, `workspace`, `thread_id`) | `server.py:24020-24028` | `_scrape_register` also rebinds `_WEBSCRAPE` (`:22608-22611`) |
| in-process fallback branch | `server.py:24052-24086` | only when `SCRAPE_DETACHED=0` |
| `_webscrape_persist` (keys kept) | `server.py:22781-22790` | `output` **is** persisted → survives restart |
| `_webscrape_reconcile` | `server.py:23212` | done-file read at `:23227-23233`; sets `status`, `error`, clears `pid` |
| → then `_webscrape_register_storage(job)` | `server.py:23238`, `:23249` | |
| `_webscrape_restore` (startup re-attach) | `server.py:23254-23276` | restores `output` at `:23268-23270` |
| `_webscrape_register_storage` | `server.py:23145` | writes the durable Storage row |
| `_webscrape_dataset` (the JSON doc) | `server.py:24319` | doc keys at `:24337-24347` |
| Storage `meta={...}` | `server.py:23199-23204` | already carries `output`, `item_count`, `page_count` |
| `GET /api/webscrape/status` | `server.py:24116` | ownership gate `:24125-24126`; **detached return `:24141-24143`**; **in-process return `:24146-24148`** |
| `GET /api/webscrape/result` | `server.py:24220` | live return `:24242-24245`; else `_persisted_workspace_scrapes()` `:24246` |
| `POST /api/webscrape/stop` | `server.py:24483` | returns `:24512`, `:24528` |
| `POST /api/webscrape/ingest` | `server.py:24530` | returns `:24550-24552` |
| `_webscrape_items` / `_webscrape_pages` | `server.py:24275` / `:24290` | the only readers of the run **output** file |
| `SCRAPE_MAX_CONCURRENT` = 3 | `server.py:22549` | several runs can be live |
| `_SCRAPES` registry | `server.py:22543` | `_WEBSCRAPE` = newest; `_scrape_job(sid)` = specific |

**Nowhere in that table is the scraper's `_status.json` opened.** The only two readers of anything
the run wrote are `_webscrape_pages` (`server.py:24290-24309`, reads the **output** file) and
`_webscrape_reconcile` (`server.py:23227-23233`, reads the **done** file).

---

## 3. The gap, precisely

There are **three** independent losses. Two are wiring; one is a correctness bug in the ledger
itself that the next phase must decide about.

### GAP-1 — the file is never opened (server-side, ours to fix)
Section 0. Nothing reads `<output>_status.json`.

### GAP-2 — the done-file drops `llm` (scraper-side, other worker's file)
`ai_web_scraper.py:3201-3211` discards the return value; `:3199`/`:3212`/`:3216` build `final` from
`status` + `error` only; `:3219` writes only that. So `_webscrape_reconcile`'s existing done-file
read (`server.py:23227-23233`) — the *cheapest* possible surface — has nothing to surface.

### GAP-3 — ⚠️ the ledger is RESET after two of the five jobs have already run

`reset_llm_ledger()` is called at **`ai_web_scraper.py:1779`**, which is inside
`scrape_multiple_urls_to_file` (def at `:1747`). But two jobs are recorded **before** that call, in
the *wrapper* `ai_web_scraper()` (def at `:2863`):

| job | recorded at | called from | line of the call |
|---|---|---|---|
| `query_variations` | `:436` | `build_keyword_aware_variations` `:2541` ← wrapper `:2964` | **`ai_web_scraper.py:2964`** |
| `url_filter` | `:1156` | wrapper's AI filter | **`ai_web_scraper.py:3054`** |

The wrapper then calls `scrape_multiple_urls_to_file` at **`:3064`**, whose first act is the reset at
`:1779`. `2964 < 3054 < 3064 → reset`. **Both entries are zeroed before anything is persisted.**

Which jobs are actually lost depends on the seed path:

* **Normal chat / Sources flow** — the server passes `preflight_urls=preset`
  (`server.py:23974` → `ai_web_scraper.py:3209` → `:2956-2960`), which **skips the search**, so
  `query_variations` never fires. But `use_filters=True` (`:3206`) still runs `ai_filter_urls` at
  `:3054` → **`url_filter` is recorded and then wiped, every run.**
* **No preset** (`preflight_urls=preset or None` with an empty preset) — the search runs, so
  **both** `query_variations` and `url_filter` are recorded and wiped.

Net: **the persisted `llm` key is an undercount, always.** It reflects only `extract`,
`block_diagnosis` and `pagination_resolve`.

> The fix is one line in `ai_web_scraper.py` (move/duplicate the reset to the top of the wrapper
> `ai_web_scraper()` at ~`:2920`, keeping `:1779` only for the direct
> `scrape_multiple_urls_to_file` entry point). **That file is owned by another worker — this is a
> report, not a change.** The next phase must either land that fix or the cost figure will be
> systematically low, and the whole point of P0 is that the number is the baseline every later
> optimisation is measured against.

---

## 4. The minimal wiring

### 4.1 One helper, three surfaces

Add **one** private helper in `server.py`, next to the other scrape path helpers
(`_scrape_kg_status_file` is at `:22843` — put it beside that):

```
_scrape_status_path(job) -> Path | None
    out = job.get("output");  if not out: return None
    p = Path(__file__).parent / out          # absolute-join, matches ai_web_scraper.py:1776
    return p.with_name(p.stem + "_status.json")   # NOT str.replace — see §1.4

_scrape_llm_ledger(job) -> dict | None
    read + json.loads the above, return d.get("llm") if it is a dict, else None
    NEVER raises. Missing file → None (a run can legitimately have no status file yet, §1.3).
    Memoise on (path, st_mtime_ns) — /status is polled every 2s per open panel (§5.2).
```

Everything below reads through those two. Nothing else changes on the write path.

### 4.2 Surface A — `GET /api/webscrape/status` (**the primary**)

Add `"llm": _scrape_llm_ledger(_job)` to **both** existing return dicts:

* detached branch — `server.py:24141-24143`
* in-process branch — `server.py:24146-24148`

Why this is the right primary:

* It is what the live panel already polls (`side-panel.tsx:128`) and what both gate-card watchers
  already poll (`investigation-gate-card.tsx:515`, `:820`) — **zero new requests**.
* The detached branch is gated on `_job.get("log_file")` (`server.py:24130`), **not** on `pid`, so it
  keeps answering after the run finishes — the final cost is served by the same call that served the
  live one.
* Ownership is already enforced *above* it (`server.py:24125-24126`), and the path is derived from
  `job["output"]` which was stamped from `_scrape_owner_ws(request)` at start
  (`server.py:23891`) — so the read inherits the workspace boundary rather than inventing one.

⚠️ **Do NOT add it to the not-owner short branch at `server.py:24126`.** That branch deliberately
returns a stripped payload (`{ok, status:"idle", query:"", scrape_id:None, error:None, logs:[]}`);
its whole job is to reveal nothing. Consumers already optional-chain around the missing `kg_ingest`
(comment at `side-panel.tsx:257`); `llm` must be optional in exactly the same way.

### 4.3 Surface B — `_webscrape_register_storage` meta (**the durable one**)

Add `"llm": _scrape_llm_ledger(job)` to the `meta={...}` dict at `server.py:23199-23204`.

This is what makes the cost survive the run file. Once the KG ingest completes,
`_webscrape_has_live_corpus` (`server.py:24208-24218`) flips `/webscrape/result` over to
`_persisted_workspace_scrapes()` (`:24246`), which reconstructs from `signal_clean` and has **no
concept of cost at all** (`server.py:24150-24200`). The Storage row is the only durable home. `meta`
already carries `output`, `item_count`, `page_count`, `sources` — `llm` sits naturally beside them,
and `by_job` is five small flat dicts, so the size cost is negligible.

### 4.4 Surface C — `GET /api/webscrape/result` live branch (optional)

`server.py:24242-24245`. Only worth doing if a consumer wants cost *without* also calling `/status`.
Both current consumers call both endpoints in the same `Promise.all` (`side-panel.tsx:127-130`,
`lib/dataApi.js:42-45`), so this is redundant today. **Recommend skipping it** — one source of truth
is worth more than a convenience duplicate.

### 4.5 Surface D — the done-file (redundant final receipt, needs the other worker)

If `ai_web_scraper.py:3199-3219` is changed to fold `result.get("llm")` into `final`, then
`_webscrape_reconcile` (`server.py:23227-23233`) can stash it on the job
(`job["llm"] = final.get("llm")`) and `/status` can prefer the job value over the file read.

This is **belt-and-braces, not a replacement**: the done-file is written once, at the very end, and
is not written at all on SIGKILL — whereas the status file refreshes on every URL outcome and is
what makes the cost visible *while the scrape is running*, which is the point.

### 4.6 What NOT to touch

* **`_scrape_kg_public_status()` (`server.py:22856-22876`)** — it reads the process-global
  `_WEBSCRAPE` (`:22858`), *not* the resolved job. Putting cost there would inherit that
  cross-job read: with `SCRAPE_MAX_CONCURRENT=3` (`server.py:22549`) it can report another
  conversation's run. Use the `_job`-resolved path.
* **`_scrape_state_context()` (`server.py:18766`)** — see RISK-2.
* **The write path.** Nothing in `webscrape_start` / the args file / the Popen env needs to change.

---

## 5. Frontend

### 5.1 The exact prop/state path

```
server  GET /api/webscrape/status  (server.py:24141 | :24146)
          │  + "llm": { calls, prompt_tokens, completion_tokens, usd, seconds, errors, by_job }
          ▼
side-panel.tsx:128     fetch(`${API_BASE}/api/webscrape/status${idQS}`)
side-panel.tsx:132     setStatus(st)                    ← React state, no transform layer
side-panel.tsx:57-65   type ScrapeStatus                ← WIDEN: add `llm?: ScrapeLlm`
side-panel.tsx:242-255 <div className="aui-panel-stats">← RENDER HERE
```

There is **no intermediate client**: `ScrapeBody` fetches the endpoint directly and stores the raw
JSON. The only work is widening the type at `:57-65` and rendering.

**Current status payload shape as the frontend declares it** (`side-panel.tsx:57-65`):

```ts
type ScrapeStatus = {
  ok?: boolean; status?: string; query?: string; scrape_id?: string;
  error?: string | null; logs?: string[];
  kg_ingest?: { status?: string; phase?: string; received_items?: number } | null;
};
```

and the result payload (`:66-75`): `{ ok, status, source, page_count, item_count, query, pages[] }`.

**Add:**

```ts
type ScrapeLlmJob = { calls: number; prompt_tokens: number; completion_tokens: number;
                      usd: number; seconds: number; errors: number };
type ScrapeLlm = ScrapeLlmJob & { by_job?: Record<string, ScrapeLlmJob> };
// on ScrapeStatus:  llm?: ScrapeLlm | null;
```

`| null` matters: `_scrape_llm_ledger` returns `None` when there is no file yet, and the not-owner
branch omits the key entirely.

### 5.2 What it should say — the headline

The stats row (`side-panel.tsx:242-255`) currently renders three tiles: **pages scraped ·
items extracted · sources**. Add a fourth:

```
 142          1,830            17           $0.21
 pages     items extracted   sources     model cost
```

and a one-line receipt directly under the stats block (before the `kg_ingest` line at `:258`),
because the per-item figure is the number that makes an optimisation legible:

```
38 model calls · 464k tokens · $0.2114 · $0.000115 / item · 3m 35s
```

Derivation, all client-side from the one payload — **no second endpoint**:

| shown | from |
|---|---|
| `38 model calls` | `llm.calls` |
| `464k tokens` | `llm.prompt_tokens + llm.completion_tokens` |
| `$0.2114` | `llm.usd`, 4 dp under $1, else 2 dp |
| `$0.000115 / item` | `llm.usd / result.item_count` — **guard `item_count > 0`**, else omit the clause entirely (never render `$Infinity`) |
| `3m 35s` | `llm.seconds` — this is **cumulative model wall-clock**, not run duration (`ai_web_scraper.py:164` sums per call, and calls run concurrently), so label it "model time", never "elapsed" |
| `· 2 failed calls` (only when `llm.errors > 0`) | `llm.errors` |

⚠️ **Never label `usd` as billed spend.** `MISTRAL_PRICE_IN/_OUT` (`ai_web_scraper.py:132-133`) are
env-overridable **list prices**, and the module comment at `:130-131` says so explicitly: the token
counts are ground truth, the dollar figure is a convenience. Use "≈ $0.21 est." or a tooltip
carrying the rate.

⚠️ **`aui-panel-stats` is hard-coded to three columns** — `app/styles/aichat.css:654`:

```css
.auic .aui-panel-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
```

A fourth child silently wraps to a second row, left-aligned under the first tile. Change to
`repeat(4, 1fr)` (or `repeat(auto-fit, minmax(72px, 1fr))`). `.aui-panel-stats` has exactly one
consumer (`side-panel.tsx:242`), verified by grep, so this is safe to change outright.

### 5.3 The per-job details view

Place a `<details>` **between the receipt line and the `Activity` section header
(`side-panel.tsx:273`)** — not in the log, which is a scrolling firehose (`:274-284`).

```
▸ Cost by stage                                      $0.2114
  ┌──────────────────────────────────────────────────────────────┐
  │ extract              31 calls   398k in   47k out   $0.1912  90% │
  │ url_filter            3 calls    52k in    2k out   $0.0174   8% │
  │ pagination_resolve    3 calls    11k in    1k out   $0.0042   2% │
  │ block_diagnosis       1 call      3k in    0k out   $0.0011   1% │
  │ query_variations      0 calls          —                         │
  └──────────────────────────────────────────────────────────────┘
```

Rules:

* **Sort by `usd` descending** — same ordering the scraper's own console receipt uses
  (`ai_web_scraper.py:2289`), so the terminal and the UI agree.
* **Share %** = `job.usd / llm.usd * 100`, guarded on `llm.usd > 0`
  (`ai_web_scraper.py:2290` does exactly this guard).
* **Render `by_job` keys dynamically.** Do not hard-code the five labels: `by_job` is
  `setdefault`-populated (`ai_web_scraper.py:159`) so a job only appears once it has fired, and a
  sixth label added later must surface without a frontend change. Map known keys to friendly names
  (`extract` → "Content extraction", `url_filter` → "URL relevance filter", `query_variations` →
  "Search-query expansion", `block_diagnosis` → "Block diagnosis", `pagination_resolve` →
  "Pagination"), and fall back to the raw key for anything unknown.
* **A per-job `errors > 0` gets a muted badge** — a job burning tokens on failures is the single
  most actionable thing this table can show.

### 5.4 The other three surfaces

| surface | file:line | verdict |
|---|---|---|
| **`investigation-gate-card.tsx`** — two watchers already poll `/status` and hold `st` | `:515`, `:820` | **Free.** `st.llm?.usd` is already in hand. Optional: append `· ≈$0.21` to the `scraping`/`ingesting` phase line. Low value, zero cost. |
| **`scrape-config-card.tsx`** — committed "done" card | `:266-272` | **Skip.** Its `result` is written by `addResult` at **start** time (`:153-161`, fields `scrape_id / intensity / max_pages / sources / seeds`) — there is no cost to record yet, and the card does not poll. Adding cost here means adding a fetch to a card whose whole design is "record the outcome and stop". The "Open panel" button at `:274` is the correct route to the number. |
| **`DataPage.js` → Scrapes tab** | `components/data/DataPage.js:252-260` via `lib/dataApi.js:40-62` | **Partial.** `getScrapedData()` already calls `/status` (`dataApi.js:44`) so a live run's cost passes through for free — surface it as `llmCost` alongside `pageCount`/`itemCount` (`dataApi.js:52-58`) and render near the `scrapedCount` badge (`DataPage.js:348`). **But for HISTORICAL runs `/status` returns `idle` and `/result` falls through to `_persisted_workspace_scrapes()` (`server.py:24246`), which has no cost.** Historical cost must come from Storage `meta.llm` (§4.3) — that is a separate, larger job. Do not fake it; show cost only when `source === 'live'`. |

---

## 6. Risks

### RISK-1 — the §0w-i phase machine (LOW, but read before touching the agent lane)
The scrape flow is a **server-side per-thread phase machine**, not agent-driven:
`_SCRAPE_PHASE` / `_scrape_set_phase` drive `None → awaiting_config → awaiting_paid → None`, all
inside the `route_agent` branch **before** the agent loop, returning early
(`server.py:19613-19730`; mid-flow router override at `:19430`). It never reads or forwards the
status payload, so **adding a key to `/status` is inert with respect to it.** The rule the next
phase must honour: **do not put cost into the flow.** Adding a cost question, a cost confirmation
step, or a cost line to a wizard elicit means adding a phase, and every historical bug in that flow
(§0w-d/e/f/g/h — premature start, re-fired paid question, stalled hand-offs) came from a step that
could fire twice. Cost is a **read-only display**, on the panel, out of the state machine.

### RISK-2 — cost must NOT go into the model prompt (MEDIUM, easy to do by accident)
`_scrape_state_context(thread_id)` (`server.py:18766-18818`) injects a `[WEB SCRAPE STATE]` block
into the agent's prompt. Appending a live, ticking cost figure there would make the prompt prefix
**change on every turn**, and §0ax measured that a changed prefix costs the prompt cache: 99.99%
hit → miss, first-token 1.18s → 3.51s. It would also feed a number the model would inevitably start
reasoning about. **Keep cost out of `_scrape_state_context`, out of `agentloop/prompts.py`, and out
of any tool result string.**

### RISK-3 — polling shape, and the expensive endpoint (MEDIUM)
There is **no SSE on any scrape surface** — every one is polling:

* `side-panel.tsx:120-165` — self-rescheduling `setTimeout`, 2s running / 5s idle, visibility-gated
  (`:122-125`), terminal-status early return (`:144`), bounded idle retries (`:118-119`, `:145-149`).
* `investigation-gate-card.tsx:504-556` and `:809-852` — `POLL_MS` loops with a `MAX_WAIT_MS` budget.

Two consequences:

1. **Piggyback on `/status`; never add a `/webscrape/cost` endpoint.** `side-panel.tsx:141-142`
   documents that `/webscrape/result` falls through to a **5000-row KG scan**
   (`server.py:24172-24176`) on every idle call — a third polled endpoint would be a third scan-class
   risk. `/status` is the cheap one.
2. **Memoise the file read on mtime.** `/status` is hit every 2s per open panel, per live run
   (up to 3, `server.py:22549`), and the ledger read adds a `stat` + `json.loads` of a document that
   also contains the full `urls` tracker. Cache on `(path, st_mtime_ns)`.

### RISK-4 — can adding a key break an existing consumer? (LOW — verified no)
Every consumer parses with `r.json()` into `any` or a **structural** TS type and reads named fields;
there is no `zod`, no exhaustive switch, no `response_model=` on these routes, and no
`Object.keys` iteration over the status payload. Verified consumers: `side-panel.tsx:127-133`,
`investigation-gate-card.tsx:515` / `:820`, `lib/dataApi.js:42-45`. **An additive optional key is
safe.** The one real trap is the reverse: the not-owner branch (`server.py:24126`) and the
in-flight case both omit it, so **every read site must optional-chain** — the same discipline
already applied to `kg_ingest` (`side-panel.tsx:257-258`).

### RISK-5 — per-workspace isolation (HIGH if done wrong, free if done right)
Isolation here is **path-based, and the path encodes the owner**:
`~/.cache/atmos_kg/scrapes/<workspace_id>/` (`server.py:23891`, from `_scrape_owner_ws(request)`).
Three rules:

1. **Derive the status path from `job["output"]` only** — never from a client-supplied name, never
   from a `scrape_id` glob across the scrapes dir. `output` is stamped server-side at start and
   persisted/restored with the owner (`server.py:22786`, `:23268`).
2. **The ownership gate must stay above the read.** `_scrape_owned_by_caller`
   (`server.py:22736-22750`) fails CLOSED and already runs first at `:24125` (status), `:24234`
   (result, via `_webscrape_has_live_corpus` `:24205`), `:24492` (stop), `:24541` (ingest).
   Adding the ledger *inside* those returns inherits the gate. Adding it *before* them would leak
   another tenant's spend.
3. **Resolve the job, never the global.** `_WEBSCRAPE` is the newest run
   (`server.py:22608-22611`, `:22543-22549`); `_scrape_resolve(request, scrape_id, thread_id)`
   (`:22724-22733`) is the correct addressing. `_scrape_kg_public_status()` (`:22856-22858`) is the
   existing counter-example — do not copy it.

### RISK-6 — the number is wrong until GAP-3 is fixed (HIGH — decide before shipping the UI)
§3 GAP-3: `url_filter` is wiped on **every** run and `query_variations` on unseeded runs. Shipping a
"cost" tile that is knowingly incomplete makes the baseline unusable — and P0's entire purpose is
that this number is the baseline. **Land the reset fix (or a documented "extraction only" label)
before the UI ships.** Owned by the `ai_web_scraper.py` worker.

### RISK-7 — absent / stale / partial files (LOW, but must be handled explicitly)
* **Absent:** `save_tracker` only fires from the five `mark_*` sites (§1.3) — a run stopped before
  its first URL outcome has no status file. → render nothing, not `$0.00`.
* **Stale:** the file lives for the life of the run dir; the 6-hour sweep at
  `server.py:23955-23968` globs `scrape_*` in `_SCRAPE_RUN_DIR` and `scrape_ws*` in the repo root —
  it does **not** sweep `~/.cache/atmos_kg/scrapes/<ws>/`, so output + status files accumulate there
  indefinitely. Not a new problem, but the cost read will now be the thing that notices it.
* **Partial:** the file is rewritten with a plain `open(...,"w")` (`ai_web_scraper.py:1839`), **not**
  `_write_json_atomic` (which the output file does use, `:1817`, `:2073`, `:2174`). A poll landing
  mid-write gets truncated JSON. → the reader must `try/except` the `json.loads` and return `None`,
  and the UI must keep the last good value rather than flickering to zero.
* **Concurrent write:** the child writes, the server reads — no lock. Same mitigation.

### RISK-8 — in-process fallback (LOW)
With `SCRAPE_DETACHED=0` (`server.py:22772`) the scraper runs in the API process, so
`aws.llm_ledger()` could be called directly. **Don't.** Concurrency is already refused in that mode
(`server.py:23859-23863`), but the module globals are shared and `reset_llm_ledger()` is per-run, so
a direct read is a second code path with different failure modes. The status file is written in
both modes (`ai_web_scraper.py:1839` is inside `scrape_multiple_urls_to_file`, common to both) —
**one file-based reader covers both.**

### RISK-9 — `SCRAPER_MAX_RUN_USD` is off by default (INFORMATIONAL)
`ai_web_scraper.py:136` defaults to `0` = disabled. When it fires it raises `LlmBudgetExceeded`
(`:194`), which `generate_content_with_intelligent_fallback` re-raises at `:501` — that surfaces as
a run **error**, not a labelled "budget stopped" state. The status payload's `error` string is the
only signal. If the UI is to distinguish "we stopped you at your ceiling" from "the scrape broke",
the next phase needs a distinct terminal reason; today it cannot tell them apart.

---

## 7. Gate for the next phase (repo conventions)

Following `tools/verify_scrape_stop.py` and `tools/verify_chat_extraction.py`:

* **Name:** `tools/verify_scrape_cost.py`, `python3 -m tools.verify_scrape_cost`, `check(label, cond,
  extra)` / `section(t)` / `_passed`/`_failed` / `sys.exit(1 if _failed else 0)` —
  `verify_scrape_stop.py:33-56`, `:219-223`.
* ⚠️ **Do not `import ai_web_scraper` naively.** `ai_web_scraper.py:33-38` calls `sys.exit(1)` when
  `selenium_driverless` is missing. `verify_scrape_stop.py:80` gets away with it because that gate
  requires the browser stack anyway; a cost gate must not. Use `ast.parse` + source-string assertions
  (the `_code_lines` comment-stripping trick at `verify_scrape_stop.py:54-56` — a gate must never
  pass on its own prose), or a guarded `importlib` behind `try/except SystemExit`.
* ⚠️ **Never replicate `verify_scrape_stop.py:191-193`'s neighbourhood** — the unscoped
  `pkill -9 -f 'selenium_driverless_'` pattern kills every live Chrome on the machine. A cost gate
  needs no process work at all.
* ⚠️ **Fixtures must use RFC-2606 reserved names** (`example.com`, `test.`, `invalid.`) —
  `assert_public_url` (`ai_web_scraper.py:29`) does **real DNS**. And **never set
  `NET_GUARD_ALLOW_PRIVATE=1`**: it makes every SSRF assertion pass vacuously.
* **Interpreter:** if any check touches an installed package, re-exec into the server venv and print
  `sys.prefix` (§0bu). Compare `sys.prefix`, **never** `realpath` — a venv's `bin/python` symlinks to
  the base interpreter, so realpath makes them look identical and the re-exec silently never fires.
* **`py_compile` proves syntax, not scope.** Lint for F821 / walk the AST for undefined names
  (§0aw, §0bu).

Checks worth pinning (each mutation-testable):

| # | assertion |
|---|---|
| G1 | `_scrape_status_path` derives the sibling from the **basename**, not a whole-path `str.replace` (the §1.4 edge case) — proven against a `.json`-containing directory fixture |
| G2 | a written temp `<x>_status.json` round-trips through `_scrape_llm_ledger` to the exact 7-key shape |
| G3 | a **missing** file → `None`, not `{}` and not an exception |
| G4 | **truncated / invalid JSON** → `None`, no raise (RISK-7) |
| G5 | a status file with **no `llm` key** (a pre-P0 run) → `None` |
| G6 | the not-owner branch (`server.py:24126`) still returns **exactly** its six keys — asserted against comment-stripped source, so the gate cannot pass on the explanatory comment |
| G7 | both `/status` return dicts carry `llm`; `/webscrape/result`'s persisted fallback does **not** claim a cost it cannot know |
| G8 | the path is derived from `job["output"]` and never from `scrape_id` + a directory scan (RISK-5) |
| G9 | `aui-panel-stats` `grid-template-columns` is **not** `repeat(3, 1fr)` once a 4th tile exists (`app/styles/aichat.css:654`) |
| G10 | `by_job` is rendered from the payload's own keys — no hard-coded five-label list in the TSX |
| G11 | `llm.usd / item_count` is guarded on `item_count > 0` |
| G12 | (once GAP-3 lands) `reset_llm_ledger()` is called **before** the first `query_variations` / `url_filter` recording — assert on AST call-order, not line numbers |

---

## 8. Execution checklist

**Server (`server.py`)**
1. `_scrape_status_path(job)` + `_scrape_llm_ledger(job)`, memoised on mtime — beside
   `_scrape_kg_status_file` (`:22843`).
2. `"llm": _scrape_llm_ledger(_job)` → `:24141-24143` **and** `:24146-24148`.
3. `"llm": _scrape_llm_ledger(job)` → the Storage `meta` at `:23199-23204`.
4. Leave `:24126` (not-owner), `:22856` (`_scrape_kg_public_status`), `:18766`
   (`_scrape_state_context`) and the entire write path alone.

**Scraper (`ai_web_scraper.py` — other worker)**
5. **GAP-3:** move the `reset_llm_ledger()` at `:1779` so it runs before `:2964` / `:3054`.
   *Blocking for a truthful number.*
6. **GAP-2 (optional):** fold `result.get("llm")` into `final` at `:3199-3219`.

**Frontend**
7. `side-panel.tsx:57-65` — widen `ScrapeStatus` with `llm?: ScrapeLlm | null`.
8. `side-panel.tsx:242-255` — 4th stat tile; receipt line above `:258`; `<details>` per-job table
   above `:273`.
9. `app/styles/aichat.css:654` — `repeat(3, 1fr)` → `repeat(4, 1fr)`.
10. Optional: `investigation-gate-card.tsx` phase line; `lib/dataApi.js:52-58` → `llmCost`, shown
    only when `source === 'live'`.

**Gate**
11. `tools/verify_scrape_cost.py` per §7.
