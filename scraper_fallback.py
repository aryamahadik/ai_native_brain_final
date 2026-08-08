"""P8 — the two rescue tiers: an ARCHIVED copy, and a PDF we can actually read.

Both are pure functions. Nothing here drives a browser, holds state, or knows about the scrape
loop — the caller wires them in where a fetch has already failed or a body has turned out not to be
HTML. Every entry point degrades and says so; none of them raise, and none of them raise at IMPORT
either (see THE MISSING-DEPENDENCY RULE below).

───────────────────────────────────────────────────────────────────────────────────────────────────
TIER 1 — WAYBACK
───────────────────────────────────────────────────────────────────────────────────────────────────
`https://web.archive.org/web/2/<url>` returns the most recent capture as an ordinary HTTP GET: no
fingerprint to match, no proxy, no ToS problem, and no challenge to solve. Google Cache was retired
in 2024, so this is the only remaining public read-through cache of the open web.

⚠️ ARCHIVED CONTENT IS THE WHOLE HAZARD, NOT THE FETCH. A 2019 pricing page read as today's price is
worse than no page at all — it is a confident wrong number with a real URL behind it, which is
exactly the failure mode this codebase keeps finding (CLAUDE.md §0br: the model invents figures
precisely when it cannot reach the source, and a stale source is the same trap wearing a citation).
So the date is not decoration, it is the contract, and it is enforced four ways:

  1. `wayback_fetch` RETURNS THE DATE. It is the second element of the tuple — a caller cannot get
     the html without also being handed the capture date.
  2. AN UNDATABLE CAPTURE IS REFUSED. If neither the redirected URL nor the `Memento-Datetime`
     header yields a timestamp, the body is discarded and `(None, None)` is returned. Content whose
     age cannot be proven must never enter the pipeline, because downstream it is indistinguishable
     from a live fetch.
  3. THE HTML IS STAMPED, on three independent channels, so the label survives whichever consumer
     it meets: an HTML comment (raw-html readers), a visible `<p>` at the top of `<body>` (text
     extraction / the LLM), and a `[ARCHIVED …]` prefix on `<title>` (metadata extractors).
  4. THE WAYBACK CHROME IS REMOVED FIRST — its injected toolbar is not part of the archived page,
     and its URL rewriting turns every link into a `web.archive.org/web/<ts>/…` address that would
     send pagination discovery crawling the archive instead of the site.

───────────────────────────────────────────────────────────────────────────────────────────────────
TIER 2 — PDF
───────────────────────────────────────────────────────────────────────────────────────────────────
CLAUDE.md §0br measured that FOUR of the six authoritative sources for one real question were PDFs —
rate cards, tariffs, filings — and that dropping them is precisely when the model starts inventing
numbers. So a PDF body is not an unreadable page, it is a first-party source.

THERE IS ALREADY A PRODUCTION PDF LADDER AND THIS FILE DOES NOT WRITE A SECOND ONE. Everything goes
through `chat_files.extract_text`, which is Kreuzberg → MarkItDown → **pypdf** → PP-OCR, already
carries the permissive floor (pypdf, BSD-3, so a digital PDF is never OCR'd merely because a nicer
engine is absent), already separates "this server is missing an engine" from "this file is
unreadable", and is already gated by `tools/verify_chat_extraction`.

⚠️ THE EXTENSION IS LOAD-BEARING, AND THIS IS MEASURED, NOT ASSUMED. `extract_text` routes by
FILE EXTENSION. Handing it a URL-derived name with no extension does not merely pick a worse
engine — it falls through to the universal raw-UTF-8 last resort, which a PDF's own largely-ASCII
source passes, and the PDF's *source* comes back as `ok:True, engine:"text"`:

    extract_text('report',     pdf_bytes) -> ok=True  engine='text'  text='%PDF-1.4\\n1 0 obj<</Type…'
    extract_text('report.pdf', pdf_bytes) -> routed to the PDF ladder

`engine:"text"` is the one label the system prompt defines as "read byte-for-byte, quote it
exactly". That is the §0bu defect exactly, reached from a new direction, which is why
`_pdf_filename` ALWAYS forces `.pdf` regardless of what the URL looks like.

⚠️ AND A SECOND LEAK, FOUND BY TESTING THIS MODULE AND *NOT* CLOSED BY THE EXTENSION. Handed a
malformed PDF, MarkItDown's PDF path sniffs the bytes as text and returns the FILE'S OWN SOURCE as
the extracted document — `ok:True, engine:"markitdown"`, text `%PDF-1.4\\nthis is not really a
pdf…`. So it survives the `.pdf` routing and wears a real engine's name; only the OUTPUT gives it
away. On a rescue path that is the ordinary case rather than an exotic one (a truncated download, a
paywall stub, an HTML error page served as `.pdf`), so `pdf_receipt` refuses any "extraction" that
begins with `%PDF-`.

⚠️ AND A PDF THAT WILL NOT EXTRACT REPORTS UNREADABLE, NEVER AN EMPTY SUCCESS. `pdf_to_text` returns
`""` only for a genuine failure and never returns partial junk; `pdf_receipt` carries the reason,
and distinguishes an OPERATOR fault (no engine installed) from a FILE fault (encrypted, corrupt,
scanned with no OCR available) — because "install a package" and "this file is a scan" send the
reader to completely different problems.

───────────────────────────────────────────────────────────────────────────────────────────────────
THE MISSING-DEPENDENCY RULE (CLAUDE.md §0bu)
───────────────────────────────────────────────────────────────────────────────────────────────────
`curl_cffi` is installed in this repo's system python3 and ABSENT from `.venv` — verified, not
guessed. A capability that exists only in the developer's interpreter is the defect class that made
PDFs unreadable in production for the life of the chat-attachment feature. So: every optional import
is tolerant, `available()` reports the truth about THIS interpreter, and the wayback tier works on
httpx alone (which is present in both).

SECURITY. A rescue tier is still a server-side fetch of a user-influenced URL, so every URL that is
DIALED — the archive URL and every redirect hop — passes `security.net_guard.assert_public_url`
first, and the base is configurable so the base is gated too. The TARGET url is gated as well, which
by default (`SCRAPER_WAYBACK_REQUIRE_LIVE_TARGET=1`) means fail-closed: a target that no longer
resolves is refused. That is deliberately the safe default and deliberately the wrong answer for a
dead domain, which is one of the two cases this tier exists for — so setting the knob to 0 relaxes
it to a NO-DNS structural check (scheme, blocked hostnames, private-IP literals, single-label hosts
all still rejected) rather than to no check at all.
"""
from __future__ import annotations

import html as _html
import ipaddress
import os
import re
from email.utils import parsedate_to_datetime
from urllib.parse import quote, urlsplit

from security.net_guard import SsrfError, assert_public_url

# ── optional transports ────────────────────────────────────────────────────────────────────────
# curl_cffi is preferred (it is what the clearance tier already uses and it presents a real browser
# TLS fingerprint), but it is NOT a hard dependency: it is missing from .venv today, and the archive
# does not challenge, so httpx is a perfectly good answer here.
try:
    from curl_cffi import requests as _curl
    _CURL_ERR = ""
except Exception as _e:                                                   # noqa: BLE001
    _curl = None
    _CURL_ERR = str(_e)

try:
    import httpx as _httpx
    _HTTPX_ERR = ""
except Exception as _e:                                                   # noqa: BLE001
    _httpx = None
    _HTTPX_ERR = str(_e)

# The PDF ladder. Imported tolerantly for the same reason — a box without it must degrade to "this
# server cannot read PDFs", not to an ImportError at scraper start-up.
try:
    import chat_files as _chat_files
    _PDF_ERR = ""
except Exception as _e:                                                   # noqa: BLE001
    _chat_files = None
    _PDF_ERR = str(_e)

# Hostnames net_guard blocks outright. Imported so the relaxed structural path can never be LOOSER
# than the real gate, and unioned rather than replaced so it can only ever get stricter.
try:
    from security.net_guard import _BLOCKED_HOSTNAMES as _NG_BLOCKED
except Exception:                                                         # noqa: BLE001
    _NG_BLOCKED = frozenset()
_BLOCKED_HOSTS = frozenset(
    {"localhost", "localhost.localdomain", "metadata", "metadata.google.internal"}) | set(_NG_BLOCKED)


# ── knobs ──────────────────────────────────────────────────────────────────────────────────────
WAYBACK_ENABLED = os.getenv("SCRAPER_WAYBACK", "1") not in ("0", "", "false", "False")
# `/web/2/<url>` is the archive's "most recent capture" shorthand; it 302s to the dated capture URL,
# which is where the timestamp comes from.
WAYBACK_BASE = os.getenv("SCRAPER_WAYBACK_BASE", "https://web.archive.org/web/2/")
WAYBACK_TIMEOUT = float(os.getenv("SCRAPER_WAYBACK_TIMEOUT", "25"))
WAYBACK_MAX_BYTES = int(float(os.getenv("SCRAPER_WAYBACK_MAX_MB", "8")) * 1024 * 1024)
WAYBACK_MAX_REDIRECTS = int(os.getenv("SCRAPER_WAYBACK_MAX_REDIRECTS", "5"))
# Fail-closed by default: the target must pass the full SSRF gate, DNS included. See the module note.
WAYBACK_REQUIRE_LIVE_TARGET = os.getenv(
    "SCRAPER_WAYBACK_REQUIRE_LIVE_TARGET", "1") not in ("0", "", "false", "False")
# "curl" | "httpx" | "" (auto: curl_cffi when present, else httpx)
WAYBACK_TRANSPORT = os.getenv("SCRAPER_WAYBACK_TRANSPORT", "").strip().lower()
# A capture older than this is still returned — the caller decides — but the receipt flags it, so a
# pipeline can refuse decade-old pricing without having to do date arithmetic itself.
WAYBACK_STALE_DAYS = int(os.getenv("SCRAPER_WAYBACK_STALE_DAYS", "365"))

PDF_MAX_BYTES = int(float(os.getenv("SCRAPER_PDF_MAX_MB", "25")) * 1024 * 1024)

_UA = os.getenv(
    "SCRAPER_WAYBACK_UA",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36")


def available() -> dict:
    """What THIS interpreter can actually do — the §0bu receipt.

    Reported rather than assumed because the two tiers degrade very differently: without a transport
    the wayback tier is simply off, while without a PDF engine a PDF becomes an OPERATOR problem
    with a one-line remedy, and the two must never be reported as the same thing.
    """
    engines = {}
    if _chat_files is not None:
        try:
            engines = _chat_files.engine_status() or {}
        except Exception:                                                 # noqa: BLE001
            engines = {}
    pdf_ready = bool(engines.get("markitdown") or engines.get("kreuzberg") or engines.get("pypdf"))
    return {
        "wayback": bool(WAYBACK_ENABLED and (_curl is not None or _httpx is not None)),
        "transport": _transport_name(),
        "curl_cffi": _curl is not None,
        "httpx": _httpx is not None,
        "pdf": pdf_ready,
        "pdf_engines": {k: bool(v) for k, v in engines.items()
                        if k in ("markitdown", "kreuzberg", "pypdf", "pdfminer", "ocr")},
        "errors": {k: v for k, v in
                   (("curl_cffi", _CURL_ERR), ("httpx", _HTTPX_ERR), ("chat_files", _PDF_ERR)) if v},
    }


def _transport_name() -> str:
    if WAYBACK_TRANSPORT == "curl":
        return "curl_cffi" if _curl is not None else ""
    if WAYBACK_TRANSPORT == "httpx":
        return "httpx" if _httpx is not None else ""
    if _curl is not None:
        return "curl_cffi"
    if _httpx is not None:
        return "httpx"
    return ""


# ── SSRF gating ────────────────────────────────────────────────────────────────────────────────
def _structural_ok(url: str):
    """The no-DNS half of the gate: scheme, host shape, blocked names, private-IP literals.

    Used ONLY in the relaxed target mode, where the point is to tolerate a host that no longer
    resolves — everything a lookup is not needed for is still rejected here, so relaxing DNS never
    relaxes `file://`, `http://localhost/` or `http://10.0.0.5/`.
    """
    if not isinstance(url, str) or not url.strip():
        return False, "empty url"
    parts = urlsplit(url.strip())
    scheme = (parts.scheme or "").lower()
    if scheme not in ("http", "https"):
        return False, f"scheme '{scheme}' not allowed (only http/https)"
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        return False, "no host in url"
    if host in _BLOCKED_HOSTS:
        return False, f"host '{host}' is blocked"
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        # A single-label name (`intranet`, `wiki`) is an internal-network shape, and without DNS we
        # cannot prove otherwise — so it is refused rather than guessed at.
        if "." not in host:
            return False, f"host '{host}' is single-label (internal shape)"
        return True, ""
    if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
            or ip.is_reserved or ip.is_unspecified or not ip.is_global):
        return False, f"ip {host} is not publicly routable"
    return True, ""


def _target_ok(url: str):
    """Gate the ARCHIVED TARGET. Returns (ok, reason).

    The target is not a URL we dial — it is a path segment we hand to the archive — but it is gated
    anyway so this tier can never be used to launder a URL the rest of the pipeline already refused.
    Fail-closed by default; `SCRAPER_WAYBACK_REQUIRE_LIVE_TARGET=0` drops to `_structural_ok`, which
    is what makes a dead domain (a primary use of an archive) reachable without weakening anything a
    DNS lookup was not needed for.
    """
    try:
        assert_public_url(url)
        return True, ""
    except SsrfError as e:
        if WAYBACK_REQUIRE_LIVE_TARGET:
            return False, str(e)
    except Exception as e:                                                # noqa: BLE001
        return False, str(e)
    return _structural_ok(url)


def _dial_ok(url: str):
    """Gate a URL we are about to CONNECT to — the archive URL and every redirect hop.

    Never relaxed. This is the one that is actually protecting our network, and it is re-run per hop
    because a redirect is a fresh, unvalidated destination (net_guard's own `safe_get` does the same).
    """
    try:
        assert_public_url(url)
        return True, ""
    except SsrfError as e:
        return False, str(e)
    except Exception as e:                                                # noqa: BLE001
        return False, str(e)


# ── transport ──────────────────────────────────────────────────────────────────────────────────
class _Resp:
    """A response normalised across curl_cffi / httpx so nothing above this line is transport-aware.

    Headers are lower-cased into a plain dict on construction: both libraries hand back a
    case-insensitive mapping, and depending on that would make every header read below correct only
    by accident of the transport in use.
    """
    __slots__ = ("status", "headers", "url", "body")

    def __init__(self, status, headers, url, body):
        self.status = int(status or 0)
        self.headers = {str(k).lower(): v for k, v in dict(headers or {}).items()}
        self.url = url or ""
        self.body = body or b""

    def header(self, name, default=""):
        return self.headers.get(name.lower(), default)


class _BodyTooBig(Exception):
    pass


def _drain(resp, max_bytes):
    """Read a body with a hard ceiling, streaming when the transport allows it.

    An unbounded read is how one hostile response becomes an OOM on a box that is also running
    ArcadeDB and torch. `Content-Length` is checked first because it rejects before a byte is
    transferred, and the streamed read is what holds when the header lies or is absent.
    """
    clen = None
    try:
        raw = dict(getattr(resp, "headers", {}) or {})
        for k, v in raw.items():
            if str(k).lower() == "content-length" and str(v).strip().isdigit():
                clen = int(str(v).strip())
    except Exception:                                                     # noqa: BLE001
        clen = None
    if clen is not None and clen > max_bytes:
        raise _BodyTooBig(f"content-length {clen} > {max_bytes}")

    for attr in ("iter_bytes", "iter_content"):
        fn = getattr(resp, attr, None)
        if not callable(fn):
            continue
        it = None
        for call in (lambda: fn(65536), lambda: fn(chunk_size=65536), lambda: fn()):
            try:
                it = call()
                break
            except TypeError:
                continue
        if it is None:
            continue
        out, total = [], 0
        for chunk in it:
            if not chunk:
                continue
            total += len(chunk)
            if total > max_bytes:
                raise _BodyTooBig(f"body exceeds {max_bytes} bytes")
            out.append(chunk)
        return b"".join(out)

    body = getattr(resp, "content", b"") or b""
    if isinstance(body, str):
        body = body.encode("utf-8", "replace")
    if len(body) > max_bytes:
        raise _BodyTooBig(f"body exceeds {max_bytes} bytes")
    return body


def _http_get(url, timeout, headers, max_bytes) -> _Resp:
    """One un-redirected GET. Redirects are followed by the caller so every hop can be re-gated.

    Tests monkeypatch THIS function; everything above it is pure and transport-free.
    """
    name = _transport_name()
    if name == "curl_cffi":
        try:
            r = _curl.get(url, headers=headers, timeout=timeout, allow_redirects=False,
                          impersonate="chrome", stream=True)
        except TypeError:
            # Older curl_cffi builds accept neither `stream` nor the bare `chrome` alias.
            r = _curl.get(url, headers=headers, timeout=timeout, allow_redirects=False)
        try:
            body = _drain(r, max_bytes)
        finally:
            try:
                r.close()
            except Exception:                                             # noqa: BLE001
                pass
        return _Resp(r.status_code, r.headers, str(getattr(r, "url", url) or url), body)
    if name == "httpx":
        with _httpx.Client(timeout=timeout, follow_redirects=False) as c:
            with c.stream("GET", url, headers=headers) as r:
                body = _drain(r, max_bytes)
            return _Resp(r.status_code, r.headers, str(r.url), body)
    raise RuntimeError("no http transport available (install curl_cffi or httpx)")


# ── wayback ────────────────────────────────────────────────────────────────────────────────────
def wayback_url(url: str) -> str:
    """The archive address for `url`. `safe=""` because the target is a PATH SEGMENT here — leaving
    `/` and `?` unescaped would let a crafted target rewrite the archive path we are asking for."""
    return WAYBACK_BASE + quote((url or "").strip(), safe="")


# `/web/20230812100000/…`, with the optional capture-mode modifier the archive appends for
# non-HTML resources (`id_`, `im_`, `js_`, `cs_`). Short forms (`/web/2023/`) exist too, hence 4..14.
_TS_RX = re.compile(r"/web/(\d{4,14})(?:[a-z_]{1,3})?/", re.I)
_NOT_ARCHIVED = (
    "wayback machine has not archived that url",
    "hrm.  wayback machine has not archived that url",
    'id="wm-notarchived"',
    "this url has been excluded from the wayback machine",
)


def _iso_from_ts(ts: str) -> str:
    """A 4..14 digit wayback timestamp → an ISO string that states only what it knows.

    A half-known capture time is reported as `2023-08` rather than padded up to a fake midnight: an
    invented precision is exactly the thing this module exists to prevent, at a smaller scale.
    """
    ts = re.sub(r"\D", "", ts or "")
    if len(ts) < 4:
        return ""
    y, mo, d = ts[0:4], ts[4:6], ts[6:8]
    hh, mm, ss = ts[8:10], ts[10:12], ts[12:14]
    if not mo:
        return y
    if not d:
        return f"{y}-{mo}"
    if not hh:
        return f"{y}-{mo}-{d}"
    return f"{y}-{mo}-{d}T{hh}:{mm or '00'}:{ss or '00'}Z"


def _snapshot_date(final_url: str, resp: _Resp) -> str:
    """The capture date, from the redirected URL first and the RFC 7089 `Memento-Datetime` header
    second. `""` when neither knows — which the caller treats as fatal, not as a missing nicety."""
    m = _TS_RX.search(final_url or "")
    if m:
        iso = _iso_from_ts(m.group(1))
        if iso:
            return iso
    memento = resp.header("memento-datetime") if resp is not None else ""
    if memento:
        try:
            return parsedate_to_datetime(memento).strftime("%Y-%m-%dT%H:%M:%SZ")
        except Exception:                                                 # noqa: BLE001
            pass
    return ""


_TOOLBAR_RX = re.compile(
    r"<!--\s*BEGIN WAYBACK TOOLBAR INSERT\s*-->.*?<!--\s*END WAYBACK TOOLBAR INSERT\s*-->",
    re.I | re.S)
_WM_BLOCK_RX = re.compile(r'<div[^>]+id="wm-ipp[^"]*".*?</div>\s*(?=<|$)', re.I | re.S)
_ARCHIVE_SCRIPT_RX = re.compile(
    r'<script[^>]+src="[^"]*(?:web\.)?archive\.org/[^"]*"[^>]*>\s*</script>', re.I)
# The URL rewriting: `https://web.archive.org/web/<ts>[mode]/https://real.site/x` → `https://real.site/x`.
_REWRITE_RX = re.compile(r'(?:https?:)?//web\.archive\.org/web/\d{4,14}(?:[a-z_]{1,3})?/', re.I)


def strip_wayback_chrome(html: str) -> str:
    """Remove the archive's own injected UI and un-rewrite its links back to the real site.

    Two separate reasons, and both are correctness rather than tidiness. The toolbar is not part of
    the archived page, so leaving it in puts archive.org's navigation into the extracted text as
    though the site had said it. And the rewriting is worse: every link and form action on the page
    points at `web.archive.org/web/<ts>/…`, so pagination discovery and link harvesting would walk
    the ARCHIVE rather than the site, silently turning one rescued page into a crawl of a different
    host. Order matters — chrome first, so its own archive.org links are gone before un-rewriting.
    """
    if not html:
        return ""
    out = _TOOLBAR_RX.sub("", html)
    out = _WM_BLOCK_RX.sub("", out)
    out = _ARCHIVE_SCRIPT_RX.sub("", out)
    return _REWRITE_RX.sub("", out)


_BODY_RX = re.compile(r"<body\b[^>]*>", re.I)
_TITLE_RX = re.compile(r"(<title\b[^>]*>)(.*?)(</title>)", re.I | re.S)


def archived_banner(url: str, snapshot_date: str) -> str:
    """The visible provenance line. Real text in a real element, because the consumer that most
    needs it is text extraction, which discards comments and attributes."""
    return (
        f'<p data-atmos-archived="{_html.escape(snapshot_date, quote=True)}" '
        'style="background:#ffe9b0;color:#3a2a00;padding:10px;margin:0;'
        'font:14px/1.4 system-ui,sans-serif;border-bottom:2px solid #c99a00">'
        f'⚠️ ARCHIVED SNAPSHOT — this is a web.archive.org capture of '
        f'<strong>{_html.escape(url)}</strong> taken on <strong>{_html.escape(snapshot_date)}</strong>. '
        'It is NOT the live page. Anything time-sensitive here (prices, rates, availability, counts, '
        'dates) was true on that capture date and may be out of date now.</p>')


def stamp_archived(html: str, url: str, snapshot_date: str) -> str:
    """Label the document as archived on three independent channels.

    One channel is not enough because the consumers are not the same: a raw-html reader sees the
    comment, an LLM reading extracted text sees the paragraph, a metadata extractor sees the title.
    A single marker would be reliably visible to exactly one of them and invisible to the other two.
    """
    if not html:
        return html
    note = (f"<!-- ATMOS ARCHIVED SNAPSHOT: web.archive.org capture of {url} taken "
            f"{snapshot_date}. NOT LIVE. -->\n")
    banner = archived_banner(url, snapshot_date)

    def _title(m):
        inner = m.group(2)
        tag = f"[ARCHIVED {snapshot_date}] "
        return m.group(1) + (inner if inner.startswith(tag) else tag + inner) + m.group(3)

    out = _TITLE_RX.sub(_title, html, count=1)
    m = _BODY_RX.search(out)
    if m:
        out = out[:m.end()] + "\n" + banner + out[m.end():]
    else:
        out = banner + out
    return note + out


def _decode(body: bytes, resp: _Resp) -> str:
    ctype = resp.header("content-type", "")
    m = re.search(r"charset=([\w\-]+)", ctype or "", re.I)
    for enc in ([m.group(1)] if m else []) + ["utf-8"]:
        try:
            return body.decode(enc)
        except Exception:                                                 # noqa: BLE001
            continue
    return body.decode("utf-8", "replace")


def wayback_receipt(url: str, timeout: float = None) -> dict:
    """The full result of a wayback attempt. `wayback_fetch` is the two-tuple view of this.

    Keys: ok · html · snapshot_date · reason · status · archive_url · final_url · content_type ·
    bytes · raw · is_pdf · stale. `raw`/`is_pdf` exist so a caller can compose the two tiers: an
    archived PDF is returned as bytes for `pdf_to_text`, never decoded and passed off as html.
    Never raises.
    """
    out = {"ok": False, "html": None, "snapshot_date": None, "reason": "disabled",
           "status": 0, "archive_url": "", "final_url": "", "content_type": "",
           "bytes": 0, "raw": None, "is_pdf": False, "stale": False}
    if not WAYBACK_ENABLED:
        return out
    if not _transport_name():
        out["reason"] = "no_transport"
        return out

    ok, why = _target_ok(url)
    if not ok:
        # The refusal names the target, not the archive — otherwise an operator reading "blocked"
        # goes looking at archive.org, which was never the problem.
        out["reason"] = f"target_rejected: {why}"
        return out

    current = wayback_url(url)
    out["archive_url"] = current
    timeout = WAYBACK_TIMEOUT if timeout is None else float(timeout)
    headers = {"User-Agent": _UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
               "Accept-Language": "en-US,en;q=0.9"}

    resp = None
    for _hop in range(WAYBACK_MAX_REDIRECTS + 1):
        ok, why = _dial_ok(current)
        if not ok:
            out["reason"] = f"blocked: {why}"
            return out
        try:
            resp = _http_get(current, timeout, headers, WAYBACK_MAX_BYTES)
        except _BodyTooBig as e:
            out["reason"] = f"too_large: {e}"
            return out
        except Exception as e:                                            # noqa: BLE001
            out["reason"] = f"transport_error: {type(e).__name__}: {e}"
            return out
        out["status"] = resp.status
        if resp.status in (301, 302, 303, 307, 308):
            loc = resp.header("location")
            if not loc:
                out["reason"] = f"redirect_without_location ({resp.status})"
                return out
            # ⚠️ ALWAYS urljoin — never branch on `"://" in loc`. A wayback Location legitimately
            # EMBEDS an absolute URL inside a relative path
            # (`/web/20230812100000/https://real.site/x`), so a "contains ://" test reads that as
            # already-absolute and hands a scheme-less string to the next hop, where the gate
            # correctly refuses it and the rescue reports "blocked" for a redirect that was fine.
            # urljoin is already a no-op for a genuinely absolute Location. (Caught by test D18.)
            current = _join(current, loc)
            continue
        break
    else:
        out["reason"] = "too_many_redirects"
        return out

    out["final_url"] = resp.url or current
    out["content_type"] = resp.header("content-type", "")
    out["bytes"] = len(resp.body)

    if resp.status == 404:
        out["reason"] = "not_archived"
        return out
    if resp.status != 200:
        out["reason"] = f"http_{resp.status}"
        return out
    if not resp.body:
        out["reason"] = "empty_body"
        return out

    # An archived PDF is a first-party source, not a broken page — hand the BYTES back so the caller
    # can route it to tier 2, rather than decoding a binary into "html" nobody can use.
    if looks_like_pdf(url, out["content_type"], resp.body):
        out.update(raw=resp.body, is_pdf=True, reason="pdf_body")
        out["snapshot_date"] = _snapshot_date(out["final_url"], resp) or None
        return out

    raw_html = _decode(resp.body, resp)
    low = raw_html[:6000].lower()
    if any(m in low for m in _NOT_ARCHIVED):
        out["reason"] = "not_archived"
        return out

    snapshot = _snapshot_date(out["final_url"], resp)
    if not snapshot:
        # THE REFUSAL THAT MATTERS. Undated archived content is indistinguishable from a live fetch
        # once it is downstream, and that is the precise shape of the failure this tier is most
        # likely to cause. Discarding a real page is the cheaper mistake.
        out["reason"] = "undatable_snapshot"
        return out

    cleaned = strip_wayback_chrome(raw_html)
    out.update(ok=True, reason="ok", snapshot_date=snapshot,
               html=stamp_archived(cleaned, url, snapshot), raw=resp.body,
               stale=_is_stale(snapshot))
    return out


def _join(base: str, loc: str) -> str:
    from urllib.parse import urljoin
    try:
        return urljoin(base, loc)
    except Exception:                                                     # noqa: BLE001
        return loc


def _is_stale(snapshot_date: str) -> bool:
    """Flag only — never a refusal. How old is too old depends on the question being asked (a rate
    card from last month is stale, an incorporation date from 2011 is not), so the age is reported
    and the decision left with the caller."""
    from datetime import datetime, timezone
    try:
        s = (snapshot_date or "")[:10]
        parts = [int(p) for p in s.split("-")] if s else []
        while len(parts) < 3:
            parts.append(1)
        dt = datetime(parts[0], parts[1], parts[2], tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - dt).days > WAYBACK_STALE_DAYS
    except Exception:                                                     # noqa: BLE001
        return False


def wayback_fetch(url: str, timeout: float = None):
    """The most recent archived capture of `url`, as `(html, snapshot_date)` — or `(None, None)`.

    The html is stripped of the archive's own chrome, un-rewritten back to the real site's links,
    and STAMPED as archived in the comment, the body text and the title. The date is never optional:
    an undatable capture returns `(None, None)` rather than untagged content, and a PDF capture also
    returns `(None, None)` (use `wayback_receipt`, whose `raw`/`is_pdf` route it to `pdf_to_text`).
    Never raises.
    """
    r = wayback_receipt(url, timeout=timeout)
    if not r.get("ok"):
        return None, None
    return r["html"], r["snapshot_date"]


# ── pdf ────────────────────────────────────────────────────────────────────────────────────────
_PDF_MAGIC = b"%PDF-"
_HTML_SNIFF = (b"<!doctype html", b"<html", b"<?xml", b"<head", b"<body", b"<rss")


def _as_bytes(v):
    if v is None:
        return b""
    if isinstance(v, (bytes, bytearray, memoryview)):
        return bytes(v)
    if isinstance(v, str):
        return v.encode("latin-1", "replace")
    return b""


def looks_like_pdf(url: str = "", content_type: str = "", first_bytes=None) -> bool:
    """Is this response a PDF? Strongest evidence first: BYTES, then the header, then the URL.

    The order is the whole function. Servers are wrong about PDFs constantly and in both directions
    — a `.pdf` URL that serves an HTML paywall or cookie interstitial, a real rate card served as
    `text/html`, an `application/pdf` content-type on an error page — so a label is only consulted
    when the bytes have not already settled it. `%PDF-` is searched within the first 1 KB rather
    than required at offset 0, because the spec permits a preamble and real-world producers emit one.

    BYTES ARE DECISIVE IN BOTH DIRECTIONS: a body that sniffs as HTML returns False even when the
    URL ends `.pdf` and the server swore it was `application/pdf`. Inconclusive bytes (a short or
    unrecognisable prefix) fall through to the weaker signals rather than voting False.
    """
    head = _as_bytes(first_bytes)[:1024]
    if head:
        if _PDF_MAGIC in head:
            return True
        stripped = head.lstrip()[:64].lower()
        if any(stripped.startswith(m) for m in _HTML_SNIFF):
            return False

    ct = (content_type or "").split(";")[0].strip().lower()
    if ct in ("application/pdf", "application/x-pdf", "application/acrobat",
              "applications/vnd.pdf", "text/pdf", "text/x-pdf"):
        return True
    if ct and ct not in ("application/octet-stream", "binary/octet-stream", ""):
        # A confident NON-pdf content-type outranks a `.pdf` in the path: that combination is the
        # classic interstitial, and treating it as a PDF sends real HTML to a PDF parser.
        return False

    path = ""
    try:
        path = (urlsplit((url or "").strip()).path or "").lower()
    except Exception:                                                     # noqa: BLE001
        path = (url or "").lower()
    return path.endswith(".pdf")


def _pdf_filename(url: str) -> str:
    """A safe basename that ALWAYS ends `.pdf`.

    ⚠️ The extension is not cosmetic — see the module docstring. `chat_files.extract_text` routes by
    extension, and a name without one sends PDF bytes to the raw-UTF-8 last resort, which returns
    the PDF's own `%PDF-1.4 …` source as `ok:True, engine:"text"` (measured). Forcing `.pdf` here is
    what keeps that path unreachable, whatever the URL happens to look like.
    """
    base = ""
    try:
        base = os.path.basename(urlsplit((url or "").strip()).path or "")
    except Exception:                                                     # noqa: BLE001
        base = ""
    base = re.sub(r"[^\w.\- ]", "_", base).strip()[:80]
    if not base or base in (".", ".."):
        base = "document"
    if not base.lower().endswith(".pdf"):
        base += ".pdf"
    return base


def pdf_receipt(raw_bytes: bytes, url: str = "") -> dict:
    """Extract a PDF's text through the production ladder, with the reason on failure.

    Keys: ok · text · chars · engine · truncated · error · operator_error · engines_missing · name.
    `operator_error` is the important one: "this server has no PDF engine" and "this file is an
    encrypted scan" have completely different remedies, and reporting them as one sentence is the
    §0bu defect that told a user their CV was unreadable when the server was simply empty.
    Never raises.
    """
    out = {"ok": False, "text": "", "chars": 0, "engine": None, "truncated": False,
           "error": "", "operator_error": False, "engines_missing": [],
           "name": _pdf_filename(url)}
    data = _as_bytes(raw_bytes)
    if not data:
        out["error"] = "empty body"
        return out
    if len(data) > PDF_MAX_BYTES:
        out["error"] = (f"pdf too large ({len(data) // (1024 * 1024)} MB · "
                        f"max {PDF_MAX_BYTES // (1024 * 1024)} MB)")
        return out
    if _PDF_MAGIC not in data[:1024]:
        # Refusing here is what stops a mislabelled HTML error page being parsed as a document and
        # its scraps reported as the source's contents.
        out["error"] = "not a PDF (no %PDF- header in the first 1 KB)"
        return out
    if _chat_files is None:
        out["error"] = ("this server cannot read PDFs — the extraction module failed to import "
                        f"({_PDF_ERR or 'unknown'}); run `pip install -r requirements.txt`")
        out["operator_error"] = True
        return out

    try:
        r = _chat_files.extract_text(out["name"], data)
    except Exception as e:                                                # noqa: BLE001
        # extract_text documents that it never raises; this is belt-and-braces so a rescue tier can
        # never be the thing that kills a scrape.
        out["error"] = f"{type(e).__name__}: {e}"
        return out

    if not r.get("ok"):
        out["error"] = r.get("error") or "no extractable text"
        out["operator_error"] = bool(r.get("operator_error"))
        out["engines_missing"] = list(r.get("engines_missing") or [])
        return out

    text = (r.get("text") or "").strip()
    engine = r.get("engine")
    if not text:
        out["error"] = "no extractable text"
        return out
    if engine == "text":
        # The raw-UTF-8 last resort. Not reachable for a `.pdf` name (it is in chat_files'
        # `_BINARY_CONTAINER_EXTS`) and reachable for every other name — which is exactly why
        # `_pdf_filename` forces the extension, and why this is asserted rather than assumed.
        out["error"] = "refused: extractor fell back to raw bytes for a PDF"
        return out
    if text.lstrip().startswith("%PDF-"):
        # ⚠️ MEASURED, AND NOT COVERED BY THE ENGINE LABEL ABOVE. MarkItDown's PDF path, handed a
        # malformed PDF, sniffs the bytes as text and returns the FILE'S OWN SOURCE as the extracted
        # document — `ok:True, engine:"markitdown"`, text `%PDF-1.4\nthis is not really a pdf…`.
        # So the leak survives the `.pdf` extension AND wears a real engine's name, and only the
        # OUTPUT gives it away. On the rescue path this is the common case, not an exotic one: a
        # truncated download, an HTML error page served as `.pdf`, a paywall stub.
        #
        # Anchored at the START deliberately. No genuine extraction of a document begins with that
        # file's own header, so this cannot fire on prose — including a PDF *about* PDFs, which a
        # looser "contains PDF syntax tokens" rule would have refused.
        out["error"] = "refused: the extractor returned the PDF's own source, not its text"
        return out

    out.update(ok=True, text=text, chars=len(text), engine=engine,
               truncated=bool(r.get("truncated")))
    return out


def pdf_to_text(raw_bytes: bytes, url: str = "") -> str:
    """A PDF's text, or `""`.

    `""` always means UNREADABLE and never means "read successfully, empty document" — an empty
    extraction is reported as a failure by `pdf_receipt`, so nothing downstream can mistake silence
    for a document that had nothing in it. Use `pdf_receipt` when you need the reason.
    """
    return pdf_receipt(raw_bytes, url).get("text") or ""


# manual probe:  python3 scraper_fallback.py [url]
if __name__ == "__main__":                                                # pragma: no cover
    import json
    import sys
    print(json.dumps(available(), indent=2))
    if len(sys.argv) > 1:
        rec = wayback_receipt(sys.argv[1])
        print(json.dumps({k: (f"<{len(v)} chars>" if k in ("html",) and v else
                              (f"<{len(v)} bytes>" if k == "raw" and v else v))
                          for k, v in rec.items()}, indent=2)[:2000])
