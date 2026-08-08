"""P10 — the scraper's CONTENT CACHE and its NEAR-DUPLICATE detector.

Two independent mechanisms, one module, because they answer the same question one step apart:
*have we already paid for this text?*

  (a) CONTENT CACHE — the same cleaned page text, extracted under the same prompt, costs once.
      Keyed on the NORMALIZED CLEANED TEXT (never the URL: the same content is served at many
      URLs — a canonical, an AMP copy, a `?ref=` variant, a re-scrape) combined with a VARIANT
      key covering everything else that changes the model's answer.

  (b) NEAR-DUPLICATE DEDUP — one crawl of one site returns many pages that are 95% boilerplate.
      64-bit simhash over token shingles, banded so lookup does not degrade into all-pairs.

⚠️ (a) AND (b) ANSWER THE SAME QUESTION ABOUT DIFFERENT THINGS, AND CONFLATING THEM DELETED DATA.
The cache asks *have we already paid to read this PAGE?* — so the page's text is the whole key, and
`normalize_text` below is deliberately built for that. Dedup asks *have we already collected this
RECORD?* — and a record is the card the page rendered, not its body. Keying (b) on the body alone
therefore deleted 844 of 1,595 iana TLD records that share a sponsoring organisation. See
`record_identity` / `IDENTITY_FIELDS`; the two keys are now built separately on purpose.

──────────────────────────────────────────────────────────────────────────────────────────────
THE VARIANT KEY IS THE WHOLE CORRECTNESS ARGUMENT
──────────────────────────────────────────────────────────────────────────────────────────────
A cache that returns a result produced under a DIFFERENT schema, a different model or a different
prompt is a silent-wrong-answer bug — the run reports success, the file is well-formed, and the
fields are answers to a question nobody asked. That is the exact defect class this codebase keeps
paying for (§0ca C10/C19: a missing measurement and a measured zero must not render alike), so the
key is built to make it unreachable rather than unlikely.

The caller does not hand us a hand-maintained `PROMPT_VERSION = 7` that someone will forget to
bump. It hands us `variant_key(model=…, prompt_shell=<the entire model input with the page body
elided>, …)`. A hit therefore means: **the model would have received a byte-identical prompt**,
modulo the whitespace normalisation of the body. Edit one word of the extraction prompt, add a
field to the schema, change the model, change the scope keywords, and every entry misses on its
own — no constant, nothing to remember. `CACHE_FORMAT` below exists only for the OTHER direction:
deliberately invalidating everything at once.

WHAT IS STORED IS THE MODEL'S RAW RESPONSE, not the post-processed result. Same doctrine as
`brain/embed_cache` ("we store exactly the bytes the model emitted and return them unchanged, so a
hit is byte-identical to a recompute — not an approximation"), and it buys one more thing here:
the enveloping / reassembly / sanitisation that runs AFTER the call runs fresh on a hit too, so a
change to `envelope_item` needs no cache invalidation and can never be served stale.

──────────────────────────────────────────────────────────────────────────────────────────────
⚠️ D2 — THE ONE ASSUMPTION THIS CACHE MAKES THAT IS FALSE, AND THE `checked` COLUMN THAT BOUNDS IT
──────────────────────────────────────────────────────────────────────────────────────────────
Every argument above assumes a hit is worth as much as the call it replaces. That holds for a pure
function (`brain/embed_cache`) and it DOES NOT HOLD HERE: the extractor is a hosted model, and on
byte-identical input it does not return a byte-identical answer. MEASURED on the validation corpus,
same page, same prompt, same model, two samples:

    w3c/TR   396 items  vs  0      nextjs  3  vs 17
    iana     270        vs  161    peps   19  vs 29

So the first sample taken becomes the answer FOREVER, at $0.00, whether it was the good one or the
bad one — a lottery whose result is frozen by the thing that was supposed to make the run cheaper.
`_is_truncated_json` (the caller's guard) only catches an entry that does not PARSE; an impoverished
answer parses perfectly, which is exactly why it survived.

The fix cannot be "distrust the cache" — the hit rate is a measured 48x-per-record cost win and the
only source of run-to-run determinism this stage has. It has to be a test the CALLER can apply with
evidence it already holds: the page's own readers counted the records on it, so an answer far below
that count is suspect ON EVIDENCE rather than on suspicion. `checked` is what stops that test from
becoming a permanent full-price path — an entry is re-verified AT MOST ONCE, ever, and whichever
sample carried more grounded records is what gets stored and marked. See `ai_web_scraper.process_html`.

──────────────────────────────────────────────────────────────────────────────────────────────
THE DEDUP INDEX IS BANDED, AND AT THE SHIPPED DISTANCE IT IS EXACT — NOT APPROXIMATE
──────────────────────────────────────────────────────────────────────────────────────────────
Naive all-pairs comparison is O(n²) and this codebase has removed several of those (§0az). The
64-bit fingerprint is split into B bands; two fingerprints are only compared if they agree
EXACTLY on at least one band. By the pigeonhole principle, two fingerprints at Hamming distance
d ≤ B-1 must share at least one band, so with B > MAX_DIST the banded index CANNOT miss a real
duplicate — the speedup is free of recall loss. `_bands_for()` therefore derives B from the
configured distance rather than hardcoding 4, because a distance raised past B-1 would silently
turn the guarantee into a false-negative generator.

SCOPE IS THE RUN, DELIBERATELY. A `SimhashIndex` is an ordinary object with no persistence: the
scraper builds one per run. Cross-run dedup would silently drop a legitimately re-scraped page
that has been UPDATED since — the crawl would report "duplicate" for the one page whose change is
the reason to crawl at all. The API takes an index, so a global scope is a caller's decision and
one line away; nothing here enables it.

Knobs: SCRAPER_CONTENT_CACHE (0 disables) · SCRAPER_CACHE_PATH · SCRAPER_CACHE_MAX_MB ·
       SCRAPER_CACHE_TTL_DAYS · SCRAPER_SIMHASH_DIST · SCRAPER_SIMHASH_SHINGLE ·
       SCRAPER_SIMHASH_MIN_TOKENS
CLI:   python3 -m scraper_cache [--clear]
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import threading
import time
import unicodedata

# ── Knobs ─────────────────────────────────────────────────────────────────────────────────────
_ENABLED = os.environ.get("SCRAPER_CONTENT_CACHE", "1") not in ("0", "false", "False", "")
_PATH = os.environ.get(
    "SCRAPER_CACHE_PATH",
    os.path.expanduser("~/.cache/atmos_kg/scrape_cache/extract.sqlite3"))
_MAX_MB = int(os.environ.get("SCRAPER_CACHE_MAX_MB", "512"))
# A scraped page is not immutable the way `integration_raw` is — a review list gains reviews, a
# price changes. So unlike embed_cache (a pure function of immutable input, no TTL at all) this
# cache EXPIRES. 7 days is short enough that a re-crawl of a living page re-reads it and long
# enough that the repeat-run case — the one this exists for — hits.
_TTL_DAYS = float(os.environ.get("SCRAPER_CACHE_TTL_DAYS", "7"))

# Bumping this invalidates every entry at once. It covers changes OUTSIDE the prompt (a different
# response-parsing contract, a different stored value shape) — changes INSIDE the prompt are
# already self-invalidating via the prompt-shell digest, which is the point.
CACHE_FORMAT = "1"

# Near-duplicate threshold in bits of a 64-bit fingerprint. 3 is the long-standing published
# default for near-duplicate web pages (Manku et al., 64-bit simhash, k=3) and is what the band
# count below is sized against.
SIMHASH_DIST = int(os.environ.get("SCRAPER_SIMHASH_DIST", "3"))
# Token shingle width. 1 = bag of words (word ORDER stops mattering — two pages with the same
# vocabulary collide); 3 keeps local ordering, which is what separates "same boilerplate, one new
# paragraph" from "different page, same site vocabulary".
SIMHASH_SHINGLE = int(os.environ.get("SCRAPER_SIMHASH_SHINGLE", "3"))
# Below this many tokens a simhash is dominated by a handful of shingles and near-collisions are
# meaningless. Short items fall back to EXACT normalised equality, which is the honest test for
# them — see SimhashIndex.add_if_new.
SIMHASH_MIN_TOKENS = int(os.environ.get("SCRAPER_SIMHASH_MIN_TOKENS", "12"))

# ── N5-A: WHAT MAKES A RECORD A RECORD ────────────────────────────────────────────────────────
# A scraped record is not its body. It is the CARD the page rendered: a heading, a date, and a
# body. Keying identity on the body alone therefore deletes distinct records whose bodies happen
# to agree — and the better the readers get at extracting the heading and the date, the MORE it
# deletes. A correctness bug that grows with capability is the worst shape a bug can have.
#
# MEASURED on run #5's own pages (full account in the N5-A report):
#   iana/root/db     1,595 TLDs share only 751 sponsoring organisations. `text` is the sponsor;
#                    `title` is the TLD and is unique for all 1,595 → 844 records (53%) deleted,
#                    196 of them sponsored by "Binky Moon, LLC" collapsing onto one.
#   crates.io        6 distinct Windows import-lib crates all described "Import lib for Windows".
#   blog.rust-lang   the annual "crates.io: development update" — one kept, four deleted.
#   go.dev/blog      "Happy Birthday, Go!" ×5, one per year — four deleted.
# Across those four pages: 158 body-collision groups covering 1,025 records, and title/date/time
# separates ALL 158 of them.
#
# ⚠️ `fields` IS DELIBERATELY EXCLUDED, AND THAT IS MEASURED RATHER THAN CAUTIOUS. An identity key
# may hold only values the page ASSERTS about the record AND that do not move on their own; the
# reader's named slots are not the second. In this very corpus stackoverflow emits
# `{"date_modified": "2026-08-08 19:55:43Z", "comment_count": "6"}` — put those in an identity and
# a re-scrape an hour later re-mints every record on the page and re-inserts the whole page as new.
# That trades a silent DELETION for a silent DUPLICATION: the same defect wearing the other sign,
# and precisely what `external_id` exists to prevent. It costs nothing here — of the 158 groups,
# ZERO needed `fields` to separate them.
#
# ⚠️ SO ARE `rating`/`scale`/`sentiment`/`confidence` AND EVERY `_`-PREFIXED INTERNAL. Those are
# JUDGEMENTS, not assertions, and on the model path they are measurably not reproducible (D2 above:
# same page, same prompt, same model, two samples). An identity that moves when a judgement wobbles
# re-mints on its own.
IDENTITY_FIELDS = ("title", "date", "time")
_IDENT_SEP = "\x1f"


def record_identity(item) -> str:
    """The record's own asserted descriptors, canonicalised — or "" when it has none.

    "" IS THE LOAD-BEARING RETURN VALUE. An item carrying no title, date or time compares and
    hashes EXACTLY as it did before this function existed, so behaviour on such an item is
    byte-identical to the old text-only rule. That is also what makes the change provably
    ONE-DIRECTIONAL: a discriminator can split two keys that were equal and can never merge two
    that were not, so the set of records dropped as duplicates can only SHRINK.

    Whitespace is collapsed per part for the same reason `build_signals` collapses it in the body:
    a re-typeset heading is the same heading, and an identity that moved with the page's line
    wrapping would re-mint for no reason.
    """
    if not isinstance(item, dict):
        return ""
    parts = []
    for f in IDENTITY_FIELDS:
        v = item.get(f)
        parts.append("" if v is None else re.sub(r"\s+", " ", str(v)).strip())
    return "" if not any(parts) else _IDENT_SEP.join(parts)


# How much of a dropped/kept record's descriptors ride along in a drop receipt. Bounded because a
# receipt lands in the run file and `fields` may legitimately carry two dozen slots.
#
# The index keeps one of these per INDEXED record so a receipt can name the record that was kept in
# a dropped one's place — the whole point of the receipt — rather than only the body the two were
# already known to share. MEASURED on the 2,352-record run-#5 corpus: +33 µs and +246 B per record
# against the pre-N5A path, i.e. ~+3 s and ~+25 MB on a 100k-record run. Bounded and paid on every
# record, so it is stated rather than assumed; a cap on the map itself was rejected because an
# evicted entry makes exactly the receipts an auditor needs go blind again.
RECEIPT_FIELD_CHARS = int(os.environ.get("SCRAPER_DEDUP_RECEIPT_CHARS", "400"))

_conn = None
_lock = threading.Lock()
_stats = {"hits": 0, "misses": 0, "writes": 0, "expired": 0, "errors": 0,
          "tokens_saved_in": 0, "tokens_saved_out": 0, "usd_saved": 0.0,
          # D2. `suspect` counts hits the caller's evidence test rejected; `rechecked` counts the
          # re-extractions that followed; `replaced` counts the ones where the fresh sample WON.
          # All three are needed separately: `suspect - rechecked` is entries already verified once
          # (correctly served free), and `rechecked - replaced` is the model reproducing its own
          # poor answer, which is a fact about the page rather than about the cache.
          "suspect": 0, "rechecked": 0, "replaced": 0}

_MASK64 = (1 << 64) - 1


# ── Normalisation ─────────────────────────────────────────────────────────────────────────────
def normalize_text(text: str) -> str:
    """The canonical form a content hash is taken over.

    DELIBERATELY CONSERVATIVE. Case, punctuation and word order are all preserved, because the
    extractor's output quotes the body verbatim — folding case here would let two genuinely
    different pages share one cached extraction whose text is wrong for one of them. Only
    presentation whitespace and unicode composition are normalised, i.e. exactly the differences
    that cannot change what the model reads.

    Idempotent, and a near no-op on `informative_page_text` output (which already collapses
    intra-line whitespace and blank runs) — verified in tools/verify_scraper_cache.py G1.
    """
    if not text:
        return ""
    s = unicodedata.normalize("NFC", str(text))
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    out, blank = [], False
    for line in s.split("\n"):
        line = re.sub(r"[^\S\n]+", " ", line).strip()
        if not line:
            blank = True
            continue
        if blank and out:
            out.append("")
        blank = False
        out.append(line)
    return "\n".join(out).strip()


def content_hash(text: str) -> str:
    """Hash of the NORMALIZED cleaned text. The same content at N URLs hashes once."""
    return hashlib.sha256(normalize_text(text).encode("utf-8")).hexdigest()


def variant_key(**parts) -> str:
    """Digest of everything OTHER than the page text that can change the model's answer.

    Every value is canonicalised through `json.dumps(sort_keys=True)`, so a schema whose field
    dict is built in a different order still produces the same key — a key that changed with dict
    ordering would be a cache that never hit and never said why.
    """
    payload = {str(k): parts[k] for k in sorted(parts)}
    payload["_fmt"] = CACHE_FORMAT
    blob = json.dumps(payload, sort_keys=True, default=str, ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def key(text: str, variant: str) -> str:
    """The full cache key: normalized-content hash ⊕ variant."""
    return hashlib.sha256(f"{content_hash(text)}:{variant}".encode("utf-8")).hexdigest()


# ── Store ─────────────────────────────────────────────────────────────────────────────────────
def enabled() -> bool:
    return _ENABLED


def stats() -> dict:
    with _lock:
        return dict(_stats)


def _db():
    global _conn
    if _conn is not None:
        return _conn
    with _lock:
        if _conn is None:
            d = os.path.dirname(_PATH)
            if d:
                os.makedirs(d, exist_ok=True)
            # check_same_thread=False + our own lock: process_html runs in a threadpool worker
            # (`_to_thread`), so the connection is reached from a thread other than the creator's.
            c = sqlite3.connect(_PATH, check_same_thread=False, timeout=30)
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=NORMAL")       # durability of a CACHE is not critical
            c.execute("CREATE TABLE IF NOT EXISTS extract ("
                      "k TEXT PRIMARY KEY, v TEXT NOT NULL, ts REAL NOT NULL, "
                      "in_tok INTEGER NOT NULL DEFAULT 0, out_tok INTEGER NOT NULL DEFAULT 0, "
                      "usd REAL NOT NULL DEFAULT 0.0, "
                      "checked INTEGER NOT NULL DEFAULT 0)")
            # ⚠️ MIGRATED, NOT RE-KEYED. `CACHE_FORMAT` exists to invalidate everything at once and
            # using it here would throw away every entry on a box that upgrades — the opposite of
            # what this change is for, since a healthy hit is the thing being protected. An existing
            # file predates `checked`, so it is added in place; every old row reads `checked = 0`,
            # which is the correct answer for it (nobody has verified it against its page yet).
            if "checked" not in {r[1] for r in c.execute("PRAGMA table_info(extract)")}:
                c.execute("ALTER TABLE extract ADD COLUMN checked INTEGER NOT NULL DEFAULT 0")
            c.commit()
            _conn = c
    return _conn


def get(text: str, variant: str):
    """The cached RAW model response for this (normalized text, variant), or None.

    Returns a dict — `{"value", "in_tok", "out_tok", "usd", "age_sec", "checked"}` — never a bare
    string, so a caller can put a REAL number on what the hit saved instead of reporting a hit as
    $0.00 of unknown value. Never raises: a cache fault must degrade to a live call, never to a
    failed run.

    `checked` is the D2 receipt: has this stored answer ever been re-verified against the page's own
    record count? `False` does NOT mean "bad" — it means nobody has looked, which is a different
    fact and must not render as the same one.
    """
    if not _ENABLED or not text:
        return None
    try:
        k = key(text, variant)
        db = _db()
        with _lock:
            row = db.execute("SELECT v, ts, in_tok, out_tok, usd, checked FROM extract "
                             "WHERE k = ?", (k,)).fetchone()
        if row is None:
            with _lock:
                _stats["misses"] += 1
            return None
        v, ts, in_tok, out_tok, usd, checked = row
        age = time.time() - float(ts or 0.0)
        if _TTL_DAYS > 0 and age > _TTL_DAYS * 86400.0:
            # EXPIRY IS A MISS, AND IT IS COUNTED SEPARATELY. Folding it into `misses` would hide
            # a TTL set so short that the cache never pays for itself.
            with _lock:
                db.execute("DELETE FROM extract WHERE k = ?", (k,))
                db.commit()
                _stats["expired"] += 1
                _stats["misses"] += 1
            return None
        with _lock:
            _stats["hits"] += 1
            _stats["tokens_saved_in"] += int(in_tok or 0)
            _stats["tokens_saved_out"] += int(out_tok or 0)
            _stats["usd_saved"] += float(usd or 0.0)
        return {"value": v, "in_tok": int(in_tok or 0), "out_tok": int(out_tok or 0),
                "usd": float(usd or 0.0), "age_sec": age, "checked": bool(checked)}
    except Exception:                                                    # noqa: BLE001
        with _lock:
            _stats["errors"] += 1
        return None


def put(text: str, variant: str, value: str,
        in_tok: int = 0, out_tok: int = 0, usd: float = 0.0,
        checked: bool = False) -> bool:
    """Store a raw model response. Best-effort — a cache write must never break a scrape.

    `checked=True` marks the entry as already re-verified against its page (D2), so the caller's
    suspect-answer re-extraction fires AT MOST ONCE per stored answer and a page the model is simply
    bad at cannot become a permanent full-price re-run.
    """
    if not _ENABLED or not text or not value:
        return False
    try:
        db = _db()
        with _lock:
            db.execute("INSERT OR REPLACE INTO extract "
                       "(k, v, ts, in_tok, out_tok, usd, checked) "
                       "VALUES (?, ?, ?, ?, ?, ?, ?)",
                       (key(text, variant), str(value), time.time(),
                        int(in_tok or 0), int(out_tok or 0), float(usd or 0.0),
                        1 if checked else 0))
            db.commit()
            _stats["writes"] += 1
        _maybe_trim()
        return True
    except Exception:                                                    # noqa: BLE001
        with _lock:
            _stats["errors"] += 1
        return False


def record_recheck(suspect: int = 0, rechecked: int = 0, replaced: int = 0) -> None:
    """Book one D2 re-verification outcome. Never raises — a counter must not cost a page."""
    try:
        with _lock:
            _stats["suspect"] += int(suspect or 0)
            _stats["rechecked"] += int(rechecked or 0)
            _stats["replaced"] += int(replaced or 0)
    except Exception:                                                    # noqa: BLE001
        pass


def mark_checked(text: str, variant: str) -> bool:
    """Record that this stored answer has been re-verified against its page. Never raises.

    ⚠️ THIS DOES NOT TOUCH `ts`. A re-verification is not a refresh: the entry still describes the
    page as it was when it was extracted, and sliding the timestamp would let a re-check silently
    extend the TTL and keep a stale reading of a living page alive indefinitely.
    """
    if not _ENABLED or not text:
        return False
    try:
        db = _db()
        with _lock:
            cur = db.execute("UPDATE extract SET checked = 1 WHERE k = ?", (key(text, variant),))
            db.commit()
            return bool(cur.rowcount)
    except Exception:                                                    # noqa: BLE001
        with _lock:
            _stats["errors"] += 1
        return False


def _maybe_trim():
    """Keep the file under the cap. Cheap check; only acts when actually over.

    Evicts OLDEST-BY-TIMESTAMP rather than the sibling caches' oldest-by-rowid: `ts` is already
    stored for the TTL, so true age costs nothing here, and `INSERT OR REPLACE` re-assigns rowids
    anyway — making rowid order a proxy for age that a refresh quietly breaks.
    """
    try:
        if _MAX_MB <= 0 or not os.path.exists(_PATH):
            return
        if os.path.getsize(_PATH) / (1024 * 1024) <= _MAX_MB:
            return
        db = _db()
        with _lock:
            n = db.execute("SELECT count(*) FROM extract").fetchone()[0]
            db.execute("DELETE FROM extract WHERE k IN "
                       "(SELECT k FROM extract ORDER BY ts ASC LIMIT ?)", (max(1, n // 4),))
            db.commit()
            db.execute("VACUUM")
    except Exception:                                                    # noqa: BLE001
        with _lock:
            _stats["errors"] += 1


def purge_expired() -> int:
    """Drop every entry past the TTL. Returns how many went."""
    try:
        if _TTL_DAYS <= 0:
            return 0
        cutoff = time.time() - _TTL_DAYS * 86400.0
        db = _db()
        with _lock:
            cur = db.execute("DELETE FROM extract WHERE ts < ?", (cutoff,))
            db.commit()
            return int(cur.rowcount or 0)
    except Exception:                                                    # noqa: BLE001
        with _lock:
            _stats["errors"] += 1
        return 0


def clear() -> bool:
    try:
        db = _db()
        with _lock:
            db.execute("DELETE FROM extract")
            db.commit()
            db.execute("VACUUM")
        return True
    except Exception:                                                    # noqa: BLE001
        return False


def info() -> dict:
    try:
        db = _db()
        with _lock:
            n = db.execute("SELECT count(*) FROM extract").fetchone()[0]
        mb = os.path.getsize(_PATH) / (1024 * 1024) if os.path.exists(_PATH) else 0.0
        return {"enabled": _ENABLED, "path": _PATH, "entries": n, "size_mb": round(mb, 3),
                "cap_mb": _MAX_MB, "ttl_days": _TTL_DAYS, "format": CACHE_FORMAT, **stats()}
    except Exception as e:                                               # noqa: BLE001
        return {"enabled": _ENABLED, "path": _PATH, "error": f"{type(e).__name__}: {e}"}


def _reset_for_tests(path: str | None = None, ttl_days: float | None = None,
                     max_mb: int | None = None, enabled_: bool | None = None):
    """Rebind the module to a throwaway store. Used ONLY by the gate.

    A gate that ran against the developer's real cache would either be polluted by it or would
    delete it; and one that re-implemented the store would only ever prove the re-implementation.
    """
    global _conn, _PATH, _TTL_DAYS, _MAX_MB, _ENABLED
    with _lock:
        if _conn is not None:
            try:
                _conn.close()
            except Exception:                                            # noqa: BLE001
                pass
            _conn = None
        if path is not None:
            _PATH = path
        if ttl_days is not None:
            _TTL_DAYS = float(ttl_days)
        if max_mb is not None:
            _MAX_MB = int(max_mb)
        if enabled_ is not None:
            _ENABLED = bool(enabled_)
        for k in _stats:
            _stats[k] = 0 if not isinstance(_stats[k], float) else 0.0


# ── (b) Near-duplicate detection ──────────────────────────────────────────────────────────────
_TOKEN_RX = re.compile(r"[a-z0-9]+")


def tokenize(text: str) -> list:
    """Lowercase alphanumeric tokens. Case and punctuation are noise for a SIMILARITY judgement —
    the opposite of `normalize_text`, whose job is to preserve everything the model reads."""
    return _TOKEN_RX.findall((text or "").lower())


def simhash(text: str, shingle: int | None = None) -> int:
    """64-bit simhash over token shingles.

    Charikar's construction: hash each feature to 64 bits, add +1 for every set bit and -1 for
    every clear bit across all features, then take the sign of each column. Two texts sharing most
    of their shingles agree on most columns, so their fingerprints differ in few bits — which is
    what makes "95% boilerplate plus one new paragraph" a small Hamming distance rather than a
    different hash.

    blake2b, not Python's `hash()`: `hash()` of a str is SALTED PER PROCESS, so a fingerprint
    computed in one run would not match the same text in the next — and the failure would be a
    dedup that silently stops working, not a crash.
    """
    k = int(shingle or SIMHASH_SHINGLE)
    toks = tokenize(text)
    if not toks:
        return 0
    if len(toks) < k:
        feats = [" ".join(toks)]
    else:
        feats = [" ".join(toks[i:i + k]) for i in range(len(toks) - k + 1)]
    cols = [0] * 64
    for f in feats:
        h = int.from_bytes(hashlib.blake2b(f.encode("utf-8"), digest_size=8).digest(), "big")
        for b in range(64):
            cols[b] += 1 if (h >> b) & 1 else -1
    out = 0
    for b in range(64):
        if cols[b] > 0:
            out |= (1 << b)
    return out


def hamming(a: int, b: int) -> int:
    return bin((a ^ b) & _MASK64).count("1")


def _bands_for(max_dist: int) -> int:
    """Band count that keeps the banded lookup EXACT for `max_dist`.

    Pigeonhole: split 64 bits into B equal bands; two fingerprints differing in d bits can spoil
    at most d bands, so with B ≥ d+1 at least one band is untouched and a real duplicate is always
    a candidate. Bands must divide 64, hence the ladder. Above 15 bits of tolerance banding cannot
    both divide 64 and keep the guarantee, so the caller gets an honest linear scan (B=1) rather
    than a fast index that quietly misses matches.
    """
    for b in (1, 2, 4, 8, 16):
        if b >= max_dist + 1:
            return b
    return 1


class SimhashIndex:
    """Banded 64-bit simhash index. Scope is whatever the caller keeps it alive for.

    `add_if_new` is the whole API a crawl needs: it answers "is this new?" and, when it is,
    remembers it — so a caller cannot accidentally record a duplicate as an original by forgetting
    the second call.

    ── N5-A: TWO QUESTIONS, ASKED SEPARATELY ─────────────────────────────────────────────────────
    The fingerprint answers *is this the same prose?*; the `discriminator` answers *is this the
    same record?* A duplicate has to be BOTH, and the two are kept apart on purpose:

      * the discriminator is NOT folded into the fingerprinted text. Prefixing every body with its
        heading would make two DIFFERENT records that happen to share a long heading measurably
        MORE similar, so a pair 4 bits apart could cross the ≤3-bit line and be dropped. Adding a
        discriminator must never create a duplicate that did not exist.
      * the discriminator IS part of the exact key, which is where the short-item path lives and
        where every collision measured in run #5 actually happened.

    An empty discriminator reproduces the previous behaviour exactly, so the change is
    one-directional by construction: it can only ever keep MORE.
    """

    def __init__(self, max_dist: int | None = None, shingle: int | None = None,
                 min_tokens: int | None = None):
        self.max_dist = int(SIMHASH_DIST if max_dist is None else max_dist)
        self.shingle = int(SIMHASH_SHINGLE if shingle is None else shingle)
        self.min_tokens = int(SIMHASH_MIN_TOKENS if min_tokens is None else min_tokens)
        self.bands = _bands_for(self.max_dist)
        self.band_bits = 64 // self.bands
        self._buckets: dict = {}          # (band_index, band_value) -> [ids]
        self._fp: dict = {}               # id -> fingerprint
        self._exact: dict = {}            # sha256(normalized text ⊕ discriminator) -> id
        self._disc: dict = {}             # id -> discriminator (a near-match must agree on it)
        self._meta: dict = {}             # id -> what a drop receipt needs about the KEPT record
        self.comparisons = 0              # instrumentation: how many pairs were ACTUALLY compared
        # ⚠️ A MONOTONIC COUNTER, NOT `len(self)`. `dedup_items` used to mint ids as
        # f"{source}#{len(index)}" and `__len__` counts only FINGERPRINTED entries — a sub-
        # min_tokens item is exact-indexed and never counted — so every short item on a page shared
        # one id and a receipt's `duplicate_of` named an ambiguous record. That is the one field
        # that makes a drop auditable, so an ambiguous value voids the receipt.
        self.seq = 0

    def __len__(self):
        return len(self._fp)

    def next_id(self, source: str = "") -> str:
        """A run-unique id for the next record. Unique across pages AND across the short/long paths."""
        self.seq += 1
        return f"{source}#{self.seq}"

    def _band_keys(self, fp: int):
        m = (1 << self.band_bits) - 1
        return [(i, (fp >> (i * self.band_bits)) & m) for i in range(self.bands)]

    @staticmethod
    def _exact_key(norm: str, discriminator: str) -> str:
        # No discriminator → the pre-N5-A digest, byte for byte.
        blob = norm if not discriminator else f"{norm}\x1e{discriminator}"
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()

    def find_duplicate(self, text: str, discriminator: str = ""):
        """The id of an already-indexed duplicate of this RECORD, or None. Does not mutate."""
        norm = normalize_text(text)
        if not norm:
            return None
        hit = self._exact.get(self._exact_key(norm, discriminator))
        if hit is not None:
            return hit
        toks = tokenize(norm)
        if len(toks) < self.min_tokens:
            # TOO SHORT TO FINGERPRINT HONESTLY. A 4-token item shares its whole shingle set with
            # any other 4-token item on the same theme, so simhash would call them duplicates. The
            # exact check above already covers the only claim that can be defended here.
            return None
        fp = simhash(norm, self.shingle)
        seen = set()
        for bk in self._band_keys(fp):
            for other in self._buckets.get(bk, ()):
                if other in seen:
                    continue
                seen.add(other)
                self.comparisons += 1
                # SAME PROSE **AND** SAME RECORD. Two posts a year apart can carry a byte-identical
                # body; they are not one post, and the date is the page's own evidence of that.
                if (hamming(fp, self._fp[other]) <= self.max_dist
                        and self._disc.get(other, "") == discriminator):
                    return other
        return None

    def add(self, item_id, text: str, discriminator: str = "", meta: dict | None = None) -> bool:
        """Index `text` under `item_id` unconditionally. False if there was nothing to index."""
        norm = normalize_text(text)
        if not norm:
            return False
        self._exact.setdefault(self._exact_key(norm, discriminator), item_id)
        self._disc.setdefault(item_id, discriminator)
        if meta is not None:
            self._meta.setdefault(item_id, meta)
        toks = tokenize(norm)
        if len(toks) < self.min_tokens:
            return True                    # exact-only: deliberately kept out of the band buckets
        fp = simhash(norm, self.shingle)
        self._fp[item_id] = fp
        for bk in self._band_keys(fp):
            self._buckets.setdefault(bk, []).append(item_id)
        return True

    def add_if_new(self, item_id, text: str, discriminator: str = "", meta: dict | None = None):
        """(is_new, duplicate_of). Indexes the text only when it is new."""
        dup = self.find_duplicate(text, discriminator)
        if dup is not None:
            return False, dup
        self.add(item_id, text, discriminator, meta)
        return True, None

    def meta(self, item_id) -> dict:
        """What was recorded about an indexed record, for a receipt. `{}` when nothing was."""
        return dict(self._meta.get(item_id) or {})

    def exact_id(self, text: str, discriminator: str = ""):
        """The id indexed under this record's EXACT normalised body, or None.

        Read-only, so a receipt can say WHICH test fired without the caller reaching into the
        index — and without comparing against the TRUNCATED body a receipt stores, which would
        report every long exact duplicate as a near-match.
        """
        norm = normalize_text(text)
        return self._exact.get(self._exact_key(norm, discriminator)) if norm else None


def dedup_items(items, index: SimhashIndex, source: str = ""):
    """Filter an ITEM STREAM through `index`. Returns (kept, dropped_receipts).

    THE FROZEN CONTRACT IS RESPECTED (§0ca C1/C2). `brain/ingest_scrape.build_signals` reads
    `item["text"]` and does `if not body: continue`, so an item without text is silently dropped
    downstream. This function therefore:

      * never mutates, rewrites or truncates an item — it only decides whether to keep it, so a
        kept item is byte-identical to what the extractor produced;
      * never emits an item it has made textless;
      * PASSES THROUGH an item that arrived without text rather than counting it as a duplicate.
        It is not a duplicate of anything; calling it one would book a downstream loss the dedup
        did not cause, which is the reverse of the visibility this exists to provide.

    Identity is the RECORD, not the body — see `record_identity`. Two cards with the same prose
    and different headings or dates are two records, and dropping one of them is data loss the run
    reports as a successful de-duplication.

    ⚠️ THE RECEIPT CARRIES BOTH SIDES, BECAUSE A RECEIPT MUST LET AN AUDITOR DISAGREE. It used to
    carry `{text_preview, duplicate_of, source}` — i.e. only the body, which is the one value the
    two records were known to share. Read alone it always concurred with the drop, and the fields
    that could PROVE the two were distinct never appeared. Each drop now names what was kept, what
    went, and `differs` — the descriptor keys on which the two disagree, which for a correct drop
    is empty and for a wrong one is the whole argument.
    """
    kept, dropped = [], []
    for it in (items or []):
        if not isinstance(it, dict):
            kept.append(it)
            continue
        body = it.get("text")
        if not isinstance(body, str) or not body.strip():
            kept.append(it)
            continue
        disc = record_identity(it)
        desc = _descriptors(it, body)
        is_new, dup_of = index.add_if_new(index.next_id(source), body, disc, desc)
        if is_new:
            kept.append(it)
        else:
            was = index.meta(dup_of)
            dropped.append({
                "source": source, "duplicate_of": dup_of,
                # `match` names WHICH test fired. `exact` is the whole-body path (and the only one
                # a short item can take); `near` means the fingerprints agreed within the threshold.
                "match": ("exact" if index.exact_id(body, disc) == dup_of
                          else f"near<={index.max_dist}b"),
                "text_preview": body.strip()[:120],
                "dropped": desc, "kept": was,
                # `fields` is not part of the identity (see IDENTITY_FIELDS), so it is the one
                # descriptor that can differ across a drop. Surfacing it is what makes that
                # deliberate exclusion reviewable instead of invisible.
                "differs": sorted(k for k in ("title", "date", "time", "fields")
                                  if desc.get(k) != was.get(k)),
            })
    return kept, dropped


def _descriptors(item: dict, body: str) -> dict:
    """The record's descriptors as a drop receipt carries them. Bounded — this lands in a run file."""
    f = item.get("fields")
    return {"title": item.get("title"), "date": item.get("date"), "time": item.get("time"),
            "fields": (json.dumps(f, sort_keys=True, ensure_ascii=False,
                                  default=str)[:RECEIPT_FIELD_CHARS] if f else None),
            "text": body.strip()[:120]}


# ── CLI ───────────────────────────────────────────────────────────────────────────────────────
def main():
    import argparse
    ap = argparse.ArgumentParser(description="Scraper extraction cache")
    ap.add_argument("--clear", action="store_true", help="drop every entry")
    ap.add_argument("--purge-expired", action="store_true", help="drop entries past the TTL")
    args = ap.parse_args()
    if args.clear:
        print("cleared" if clear() else "clear failed")
    if args.purge_expired:
        print(f"purged {purge_expired()} expired entr(ies)")
    print(json.dumps(info(), indent=2))


if __name__ == "__main__":
    main()
