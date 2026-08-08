"""Web-scrape → signal_clean (dedup SKIPPED) → KG.

The scraper writes results to a JSON file on disk (a list of page objects, each
`{url, index, parent_url, data:{page_type, items:[{type,title,text,rating,sentiment,date,...}]}}`).
This module turns each scraped ITEM into a first-class signal and joins it into the knowledge
graph via the SAME incremental pipeline the synced integrations use — but it BYPASSES the §1.1–§1.4
dedup cascade entirely (per the product decision: scraped items are saved to signal_clean directly).

HOW dedup is skipped (no code change to the dedup stages): each item is written as
  • an integration_raw row with pipeline_status='clean'  → the dedup stages read 'raw'/'b*_done',
    so a 'clean' row is structurally invisible to them (it still yields a real raw_id + provenance)
  • a signal_clean row inserted DIRECTLY (embedding/route/markers NULL) → the incremental chain
    (embed → route → lanes → ER → KG) drains it by its own watermarks, one item at a time.

Identity/provenance a scraped item gets:
  integration='web_scrape' · stream=item type/page_type · external_id=sha1(canonical-url+text) (idempotent
  re-scrape; crawler pagination duplicates collapse) · normalized_text=item text ONLY (routes T → NER → triples) · structured_fields=a JSON
  provenance receipt (source_url/domain/title/type/rating/sentiment/date/query/scrape_id/scraped_at).

⚠️ IDENTITY AND PROVENANCE ARE TWO DIFFERENT JOBS AND ARE TWO DIFFERENT VALUES (D8). The IDENTITY
key is the CANONICAL url — pagination and tracking stripped — because that is what makes a re-scrape
idempotent and collapses the same item served on `?page=1` and `?page=2`. The PROVENANCE is the url
we ACTUALLY FETCHED, because "where did this record come from?" must name a page that contains the
record. One value cannot answer both: `source_url` used to be the canonical, so a query-paginated
crawl collapsed every page onto page 1 (MEASURED on a 34-site run: hn_front 60 records → 1 url,
crates_io 94 → 1, and 30 huggingface page-2 records carrying `?sort=trending`, a url that was never
fetched — 184 of 2863 records, 6.4%). Path-paginated sites were unaffected, so the SAME crawl shape
got truthful or false provenance depending only on how the site spelt its pages.

The title and website are provenance, never ML input. This prevents a publisher or
page heading (for example, "Smart Customer Reviews") from becoming a graph entity.

Idempotent: items whose external_id already exists in signal_clean[web_scrape] are skipped (no
duplicate, no orphaning). Targets BRAIN_DB (the OWNER workspace's KG) — the server spawns this with
env BRAIN_DB=<owner kg_db>, exactly like brain_run/investigate.

Run:  python3 -m brain.ingest_scrape --scrape-file <path> [--scrape-id ID] [--query Q] [--no-chain]
"""
import argparse
import hashlib
import json
import os
import re
import unicodedata
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from . import arcade, schema
# THE signal-id namespace — imported (never re-declared) so a scraped signal's id is derived by
# exactly the same rule as every other signal. Re-declaring the constant here would let the two
# drift apart silently, which is the whole failure this import prevents.
from .stage1_semantic import _SIGNAL_NS
# THE record-identity rule, for the same reason and at a higher stake. The scraper's near-duplicate
# filter and this module's `external_id` are two identity functions over ONE object, one process
# apart; if they disagree about what makes a record a record, one of them deletes what the other
# keeps — which is N5-A. `scraper_cache` is stdlib-only and has no import-time I/O, and `brain` is
# a top-level package, so anything that can import this module can import that one: a hard import
# rather than a try/except fallback, because a fallback here would silently restore the defect it
# exists to prevent.
from scraper_cache import record_identity

# Namespace for deriving a scraped row's raw_id from its content key. A fixed constant: changing it
# re-mints every scraped id, which is precisely the drift this exists to prevent.
_RAW_NS = uuid.UUID("6f1d0b1e-8a3c-4f9e-9c2a-000000000002")

INTEGRATION = "web_scrape"
_QUERY_DOMAIN = re.compile(
    r"(?<![\w.-])(?:https?://)?(?:www\.)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z]{2,24})(?![\w.-])",
    re.I,
)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _write_status(path, payload):
    """Atomically publish a small, non-sensitive scrape→KG worker receipt.

    The API process uses this file to distinguish a finished incremental run from a
    dead child process.  It deliberately contains counts/stage status only — never
    scraped page text or raw source payloads.
    """
    if not path:
        return
    try:
        dst = Path(path).expanduser()
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(f".{dst.name}.{uuid.uuid4().hex}.tmp")
        tmp.write_text(json.dumps(payload, default=str), encoding="utf-8")
        os.replace(tmp, dst)
    except Exception:
        # Status reporting must never turn a successful KG write into a failure.
        pass


def _domain(url):
    try:
        return urlparse(url or "").netloc or ""
    except Exception:
        return ""


_NON_CONTENT_QUERY_KEYS = frozenset({
    "page", "page_num", "page_number", "paged", "pagination", "p", "offset", "start",
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid",
})


def _canonical_source_url(url):
    """Keep the durable page IDENTITY, drop crawler/UI pagination and tracking.

    Search-result pages frequently repeat the same item on ``?page=2`` and on the
    canonical URL.  Text is the item identity, so retaining pagination in the
    external id turns that presentation duplicate into two KG signals.

    ⚠️ THIS IS AN IDENTITY KEY, NOT A PROVENANCE URL, AND IT IS NOT SAFE AS ONE (D8). It
    deliberately returns a string that MAY NEVER HAVE BEEN FETCHED — dropping ``p=1`` from
    ``huggingface.co/datasets?p=1&sort=trending`` yields ``?sort=trending``, which is a real page
    nobody requested. It is the right input to ``_content_hash`` and the WRONG answer to "where did
    this record come from?". `build_signals` keeps the two apart on purpose; do not re-merge them.
    """
    try:
        p = urlparse(str(url or "").strip())
        if not p.scheme or not p.netloc:
            return str(url or "").strip()
        pairs = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
                 if k.lower() not in _NON_CONTENT_QUERY_KEYS]
        return urlunparse((p.scheme.lower(), p.netloc.lower(), p.path or "/", "",
                           urlencode(sorted(pairs)), ""))
    except Exception:
        return str(url or "").strip()


def _content_hash(url, text, identity=""):
    """The scraped record's IDENTITY: its page, its body, and its own asserted descriptors.

    ⚠️ `identity` IS NOT OPTIONAL DECORATION — WITHOUT IT THIS FUNCTION DELETES DISTINCT RECORDS.
    It used to read `(url, text)` alone, on the stated ground that "title is provenance, not item
    semantics". That is true of a *publisher* heading and false of a *record* heading, and the
    difference is measurable: on iana.org/domains/root/db the body is the sponsoring organisation
    and the title is the TLD, so 1,595 distinct TLDs share 751 bodies and 844 of them (53%) hashed
    to an id another record already held — silently, and counted as `already_present`, which reads
    as "we already had this page" rather than "we deleted a record". The same shape deleted 6
    Windows import-lib crates that share one description and the annual repeats of "Happy Birthday,
    Go!". A body is what a record SAYS; a record is what the page rendered.

    `identity` comes from `scraper_cache.record_identity` — ONE rule, imported rather than restated,
    because a second copy is how the dedup layer and this one start disagreeing about what a record
    is, which is the bug above at a different altitude.

    BACK-COMPATIBLE BY CONSTRUCTION: an empty `identity` reproduces the previous digest byte for
    byte, so a record with no title/date/time keeps the id it already has in the graph.
    """
    body = (text or "")[:4000]
    blob = f"{url}\x1e{body}" if not identity else f"{url}\x1e{body}\x1e{identity}"
    return "ws_" + hashlib.sha1(blob.encode("utf-8", "ignore")).hexdigest()[:24]


def _query_subject(query):
    """Return the optional domain-backed subject label + host from the query."""
    m = _QUERY_DOMAIN.search(query or "")
    if not m:
        return None, None
    host = m.group(1).lower().strip(".")
    label = host.split(".", 1)[0].replace("-", " ").strip()
    return (label or None), host


def _subject_anchor(url, subject_host):
    """Return a URL-backed subject receipt, never a query-only guess.

    A page hosted by the named company or a neutral review URL that explicitly
    contains the full target domain (``trustpilot.com/review/jiffy.com``) is
    evidence of the subject. A keyword collision such as Wikipedia's "Jiffy
    (time)" is not.
    """
    if not subject_host:
        return None
    try:
        parsed = urlparse(url or "")
        host = (parsed.hostname or "").lower().removeprefix("www.")
        target = subject_host.removeprefix("www.")
        if host == target or host.endswith("." + target):
            return "source_host"
        tail = (parsed.path or "") + "?" + (parsed.query or "") + "#" + (parsed.fragment or "")
        if re.search(r"(?<![a-z0-9.-])" + re.escape(target) + r"(?![a-z0-9.-])", tail.lower()):
            return "source_target_url"
    except Exception:
        return None
    return None


def build_signals(pages, scrape_id=None, query=None):
    """Flatten scrape pages → a list of signal dicts (integration/stream/external_id/
    normalized_text/structured_fields). Skips empty items. Deterministic external_ids."""
    out = []
    subject, subject_host = _query_subject(query)
    for pg in (pages if isinstance(pages, list) else []):
        if not isinstance(pg, dict):
            continue
        # TWO VALUES, TWO JOBS (D8) — see the module header and `_canonical_source_url`.
        #   fetched  the url the crawler actually requested → PROVENANCE. It is the only string
        #            that answers "where did this record come from?" with a page that contains it.
        #   key      pagination/tracking stripped → IDENTITY. Feeds `_content_hash` and nothing
        #            else that a reader is ever shown as a source, because it may name a page that
        #            was never fetched.
        fetched = str(pg.get("url") or "").strip()
        key = _canonical_source_url(fetched)
        data = pg.get("data") or {}
        page_type = data.get("page_type") or "items"
        for it in (data.get("items") or []):
            if not isinstance(it, dict):
                continue
            title = (it.get("title") or "").strip()
            text = (it.get("text") or "").strip()
            # Only the extracted information is semantic input. A page/article title
            # is retained below as provenance but must never steer NER/ER or embeddings.
            body = re.sub(r"\s+", " ", text).strip()
            if not body:
                continue
            stream = str(it.get("type") or page_type or "items")[:60]
            # The anchor reads the IDENTITY url deliberately: it searches the path/query/fragment
            # for the target domain, and the canonical form has already dropped the tracking
            # parameters — so `?utm_source=jiffy.com` cannot forge a `source_target_url` receipt.
            anchor = _subject_anchor(key, subject_host)
            # The record's OWN asserted descriptors — heading, date, time. Without this the id is
            # the page plus the body, and two cards that merely share a body become one record
            # (N5-A; see `_content_hash`). ONE rule, imported from `scraper_cache`, so the filter
            # that runs during the crawl and the key that lands in the graph cannot disagree.
            ident = record_identity(it)
            out.append({
                "integration": INTEGRATION,
                "stream": stream,
                # KEY, not `fetched`: this is what makes a re-scrape idempotent and collapses the
                # same item served on page 1 and page 2. Changing this input re-mints every scraped
                # id in the graph.
                "external_id": _content_hash(key, body, ident),
                "normalized_text": body[:8000],
                "structured_fields": {
                    # PROVENANCE: the page that was actually requested and that carries this record.
                    "source_url": fetched,
                    # …and the identity it was keyed under, so the collapse stays AUDITABLE: this is
                    # the value that groups the pages of one paginated crawl, and it is how a reader
                    # can tell "these two records are the same item seen twice" from "these two
                    # records came from the same page". `source_domain` is derived from it because
                    # the canonical form is lowercased and therefore stable.
                    "source_page_key": key,
                    # …and the descriptor tuple it was keyed under, for the same reason
                    # `source_page_key` is stored: an identity that decides what collapses has to
                    # be readable back off the row, or a reader cannot tell a correct merge from a
                    # deletion. It is also what lets `_existing_keys` recognise a re-scrape of a
                    # row written under an older rule without a backfill.
                    "record_identity": ident or None,
                    "source_domain": _domain(key), "source_item_title": title or None,
                    "item_type": it.get("type"), "page_type": page_type,
                    "rating": it.get("rating"), "scale": it.get("scale"),
                    "sentiment": it.get("sentiment"), "confidence": it.get("confidence"),
                    "date": it.get("date"), "time": it.get("time"),
                    "query": query, "scrape_id": scrape_id, "scraped_at": now_iso(),
                    # Query text finds pages; it never by itself makes an entity
                    # relationship. Only a source-host or target-URL receipt permits
                    # this subject anchor (so "Jiffy (time)" cannot become Jiffy.com).
                    "scrape_subject": subject if anchor else None,
                    "scrape_subject_candidate": subject,
                    "scrape_subject_evidence": anchor,
                    # The card's OTHER named slots — author, price, availability, rating — which the
                    # deterministic readers extract per item. Without this they stop at the run file
                    # and never reach the graph, so a record that HAS an author is stored as one that
                    # does not. Already clamped upstream by `_sanitize_item`; `or None` keeps an
                    # absent payload absent rather than storing an empty dict as a fact.
                    "item_fields": (it.get("fields") or None),
                },
            })
    return out


# How aggressively two texts must agree to be the same item. `external_id` keys on the CANONICAL URL
# plus the text, so the same article served from two hosts — measured on a real crawl, the same
# Google merchant reviews under customerreviews.google.com and www.google.com — produces two keys and
# two KG signals. And the only text normalisation is a whitespace collapse, so "event driven" and
# "event-driven" are different items, which is exactly the pair the owner saw duplicated.
#
# So a SECOND, URL-FREE key: normalise the text hard enough that a re-typeset copy of the same page
# collapses onto it. Deliberately NOT a replacement for external_id — that stays the per-URL identity
# and the source of the stable raw_id/signal_id — this only widens the DOOR.
#
# MEASURED on the live 185-row corpus: 185 distinct keys, i.e. ZERO false merges, while across the
# real scrape files it removes exactly the 3 genuine cross-URL duplicates (574 -> 571).
_ZW = dict.fromkeys(map(ord, "\u200b\u200c\u200d\u2060\ufeff"), None)
_DASHES = re.compile(r"[\u2010-\u2015\u2212-]+")
_PUNCT = re.compile(r"[^\w\s]", re.UNICODE)
_WS = re.compile(r"\s+")
# Below this many words a "match" is coincidence, not identity — a short blurb like "Read more" would
# otherwise swallow every other short blurb in the corpus.
DEDUP_MIN_TOKENS = int(os.environ.get("SCRAPE_DEDUP_MIN_TOKENS", "8"))


def _fold(text):
    """The hard text normalisation both halves of the URL-free key are taken over.

    Dashes fold to a SPACE, not to "-": mapping them to a hyphen leaves "event-driven" different
    from "event driven", which is the specific pair this exists to collapse."""
    t = unicodedata.normalize("NFKC", str(text or "")).translate(_ZW)
    t = t.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')
    t = _DASHES.sub(" ", t)
    t = _PUNCT.sub(" ", t)
    return _WS.sub(" ", t).strip().casefold()


def _content_key(text, identity=""):
    """A URL-free identity for a scraped item, or "" when the text is too short to identify one.

    \u26a0\ufe0f THE SECOND HALF OF THE SAME DEFECT `_content_hash` CARRIES. This key is URL-FREE, so it is
    strictly more aggressive: where `external_id` at least separated two records served from
    different pages, this collapses them wherever they appear. On the run-#5 corpus, with the
    upstream near-duplicate filter switched OFF, this pair deleted the identical 867 records the
    filter deletes \u2014 which is the proof that fixing one layer alone is cosmetic.

    THE MINIMUM-LENGTH FLOOR STILL MEASURES THE BODY ONLY. It exists so a blurb like "Read more"
    cannot swallow every other short blurb in the corpus; letting a long heading push a two-word
    body over the line would quietly repurpose the guard into the opposite of what it says.

    Byte-identical to the previous digest when `identity` is empty.
    """
    t = _fold(text)
    if len(t.split()) < DEDUP_MIN_TOKENS:
        return ""
    ident = _fold(identity)
    # \x1e survives folding because it is applied to each part SEPARATELY \u2014 a separator inside a
    # folded string would be stripped as punctuation and let "ab"+"c" collide with "a"+"bc".
    blob = t[:4000] if not ident else f"{t[:4000]}\x1e{ident[:500]}"
    return "wk_" + hashlib.sha1(blob.encode("utf-8", "ignore")).hexdigest()[:24]


def _stored_identity(sf):
    """The record identity a stored row would be keyed under TODAY.

    Prefers the value the row carries, and reconstructs it through the SAME `record_identity` rule
    when the row predates it — so one function decides what a record is, whether the answer is read
    or recomputed.
    """
    if not isinstance(sf, dict):
        return ""
    stored = sf.get("record_identity")
    if stored:
        return str(stored)
    return record_identity({"title": sf.get("source_item_title"),
                            "date": sf.get("date"), "time": sf.get("time")})


def _existing_keys():
    """(external_ids, content_keys) already in the graph for this integration.

    ⚠️ EVERY ROW CONTRIBUTES THE KEYS IT HAS **AND** THE KEYS A RE-SCRAPE WOULD MINT FOR IT TODAY.
    Widening the identity rule (N5-A) necessarily changes the id of every record that carries a
    heading or a date, and a fresh id means an existing row stops recognising its own re-scrape:
    the graph would gain a second copy of everything it already holds. The other obvious remedy —
    matching the OLD id as well — is worse than the disease, because the old id is exactly the one
    that 844 different iana records shared, so it would keep every record the defect deleted
    permanently deleted.

    Recomputing instead is EXACT rather than a compromise: a stored row carries its own page key,
    body and descriptors, so the id a re-scrape of *that record* will produce can simply be derived
    and matched. A record already in the graph is recognised; a record the old rule deleted is not,
    and finally lands. No backfill, no migration, no re-mint.
    """
    try:
        rows = arcade.query(
            "SELECT external_id, content_key, normalized_text, structured_fields "
            "FROM signal_clean WHERE integration = :i", {"i": INTEGRATION})
    except Exception:
        return set(), set()
    exts, keys = set(), set()
    for r in (rows or []):
        if r.get("external_id"):
            exts.add(r["external_id"])
        if r.get("content_key"):
            keys.add(r["content_key"])
        text = r.get("normalized_text")
        sf = r.get("structured_fields")
        if isinstance(sf, str):
            try:
                sf = json.loads(sf)
            except Exception:                                        # noqa: BLE001
                sf = None
        ident = _stored_identity(sf)
        # The page key is the IDENTITY url (D8). `source_url` is the fetched one and may carry the
        # pagination this key exists to strip, so it is canonicalised rather than used raw.
        page = (sf or {}).get("source_page_key") or _canonical_source_url((sf or {}).get("source_url"))
        if text and page:
            exts.add(_content_hash(page, text, ident))
        k = _content_key(text, ident)
        if k:
            keys.add(k)
    return exts, keys


def ingest_signals(signals, dry_run=False):
    """Write NEW scraped signals straight into integration_raw(pipeline_status='clean') +
    signal_clean (dedup skipped). Returns stats. Idempotent: existing external_ids are skipped."""
    schema.ensure_schema()
    existing, existing_keys = _existing_keys()
    stats = {"candidates": len(signals), "already_present": 0, "inserted": 0, "dry_run": dry_run}

    seen_batch, seen_keys = set(), set()
    bw = arcade.BatchWriter() if not dry_run else None
    for sig in signals:
        ext = sig["external_id"]
        # The content key catches the SAME item arriving under a different URL, or re-typeset — the
        # two duplicate shapes external_id cannot see. Empty for a text too short to identify.
        # It carries the SAME record identity `external_id` does: a URL-free key is strictly more
        # aggressive than a per-URL one, so leaving the descriptors out of it here would re-open
        # the whole defect one line below the fix (MEASURED: with the crawl-time filter off, this
        # key alone deleted the identical 867 records).
        ckey = _content_key(sig.get("normalized_text"),
                            (sig.get("structured_fields") or {}).get("record_identity") or "")
        if ext in existing or ext in seen_batch or (ckey and (ckey in existing_keys or ckey in seen_keys)):
            stats["already_present"] += 1
            continue
        seen_batch.add(ext)
        if ckey:
            seen_keys.add(ckey)
            sig["content_key"] = ckey
        # STABLE ids, derived from the CONTENT — not from a fresh random value.
        #
        # `external_id` is `_content_hash(canonical_url, body)`, so the same scraped page always
        # produces the same key. Deriving `raw_id` from it (rather than `uuid.uuid4()`) is what
        # actually makes the signal id reproducible: re-ingesting the same page yields byte-
        # identical ids, so an initiative that pinned a scraped signal keeps its reference.
        #
        # ⚠️ The first version of this fix changed only `signal_id` to
        # `uuid5(_SIGNAL_NS, raw_id)` while `raw_id` stayed `uuid4()` — which is INERT: a uuid5
        # over a freshly-random input is exactly as random as a uuid4. The derivation rule was
        # right and the input was wrong, and the comment claimed a stability the code did not
        # deliver. The signal_id rule below is unchanged from stage1_semantic on purpose; only its
        # INPUT is now stable.
        raw_id = str(uuid.uuid5(_RAW_NS, f"{INTEGRATION}|{ext}"))
        signal_id = str(uuid.uuid5(_SIGNAL_NS, raw_id))
        sf = sig["structured_fields"]
        payload = {**{k: v for k, v in sig.items() if k != "structured_fields"}, **sf}
        stats["inserted"] += 1
        if dry_run:
            continue
        # 1) integration_raw @ pipeline_status='clean' → dedup never touches it (raw_id + provenance)
        bw.add("INSERT INTO integration_raw CONTENT " + json.dumps({
            "raw_id": raw_id, "integration": INTEGRATION, "stream": sig["stream"],
            "external_id": ext, "payload": payload,
            "content_hash": hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:32],
            "fetched_at": now_iso(), "pipeline_status": "clean", "dedup_stage": "scrape_skip",
        }, default=str))
        # 2) signal_clean DIRECTLY — embedding/route/markers NULL → the incremental chain drains it
        bw.add(
            "INSERT INTO signal_clean SET signal_id=:sid, raw_id=:rid, integration=:i, stream=:s, "
            "normalized_text=:nt, structured_fields=:sf, external_id=:e, content_key=:ck, revision=1, "
            "version_status='current', is_split=false, created_at=:t",
            # `content_key` is schemaless and DELIBERATELY unindexed (this project's tables must not
            # carry indexes). Persisting it means the next ingest reads it straight back instead of
            # re-normalising every stored row — existing rows fall back to `normalized_text`, so no
            # backfill is required.
            {"sid": signal_id, "rid": raw_id, "i": INTEGRATION, "s": sig["stream"],
             "nt": sig["normalized_text"], "sf": json.dumps(sf, ensure_ascii=False, default=str),
             "e": ext, "ck": sig.get("content_key") or "", "t": now_iso()})
    if not dry_run:
        bw.flush()
    return stats


def ingest_scrape_file(path, scrape_id=None, query=None, run_chain=True, dry_run=False, on_progress=None):
    """Load a scrape JSON file → build signals → ingest (dedup-skipped) → optionally run the
    incremental chain so they join the KG. All against BRAIN_DB (the owner workspace KG)."""
    with open(path, "r", encoding="utf-8") as f:
        pages = json.load(f)
    signals = build_signals(pages, scrape_id=scrape_id, query=query)
    stats = ingest_signals(signals, dry_run=dry_run)
    stats["pages"] = len(pages) if isinstance(pages, list) else 0
    stats["signals_built"] = len(signals)
    if callable(on_progress):
        try:
            on_progress({"phase": "ingested", "stats": dict(stats)})
        except Exception:
            pass
    if run_chain and not dry_run:
        from . import run_incremental
        # `inserted > 0` alone was the wrong guard. The coordinator re-spawns this worker every time
        # the scrape file grows, so a pass where every item is ALREADY present inserted nothing —
        # and skipped the chain even when a PREVIOUS pass's rows were still un-drained. The receipt
        # then said "done", the coordinator mapped that to "complete", and the investigation ran
        # against rows that had never become KG nodes. Ask the watermarks instead (cheap counts).
        _pending = 0
        if stats["inserted"] <= 0:
            try:
                _pending = int(run_incremental.has_pending() or 0)
            except Exception:                                        # noqa: BLE001
                _pending = 1                                         # unknown → drain rather than skip
        if stats["inserted"] > 0 or _pending:
            def _chain_progress(state):
                if callable(on_progress):
                    try:
                        on_progress({"phase": "pipeline", "stats": dict(stats), "chain": state})
                    except Exception:
                        pass
            chain = run_incremental.run_incremental(on_progress=_chain_progress)
            stats["chain"] = chain
            # run_incremental returns {"skipped": …} for THREE reasons, and only two of them mean
            # work was left undone. `no_pending` is the HEALTHY "nothing to drain" exit — treating
            # it as unfinished made the coordinator re-queue a pass that had genuinely succeeded.
            _sk = chain.get("skipped") if isinstance(chain, dict) else None
            if _sk in ("full_rebuild_running", "incremental_run_running"):
                stats["chain_skipped"] = _sk
        # Whatever happened above, report what is STILL un-drained so the caller can tell the
        # difference between "finished" and "gave up".
        try:
            stats["pending_after"] = int(run_incremental.has_pending() or 0)
        except Exception:                                            # noqa: BLE001
            pass
    return stats


def main():
    ap = argparse.ArgumentParser(description="Web-scrape → signal_clean (dedup-skipped) → KG")
    ap.add_argument("--scrape-file", required=True, help="path to the scrape_<id>.json file")
    ap.add_argument("--scrape-id", default=None)
    ap.add_argument("--query", default=None)
    ap.add_argument("--no-chain", action="store_true", help="ingest only; skip the incremental KG chain")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--status-file", default=None,
                    help="optional worker receipt written for the API's live scrape→KG coordinator")
    args = ap.parse_args()
    base = {"scrape_id": args.scrape_id, "started_at": now_iso()}
    def _progress(update):
        _write_status(args.status_file, {**base, "status": "running", "updated_at": now_iso(), **update})

    _progress({"phase": "starting"})
    try:
        stats = ingest_scrape_file(args.scrape_file, scrape_id=args.scrape_id, query=args.query,
                                   run_chain=not args.no_chain, dry_run=args.dry_run,
                                   on_progress=_progress)
    except Exception as e:
        _write_status(args.status_file, {
            **base, "status": "failed", "finished_at": now_iso(),
            "error": f"{type(e).__name__}: {e}",
        })
        raise
    _write_status(args.status_file, {
        **base, "status": "done", "finished_at": now_iso(), "stats": stats,
    })
    print(json.dumps(stats, indent=2, default=str))


if __name__ == "__main__":
    main()
