"""Good-faith crawling policy: robots.txt, an identifiable User-Agent, and a retention statement.

Track G part 1 of the scraper rebuild (docs/SCRAPER_REBUILD.md). Self-contained: it imports nothing
from this repo, so it can be imported by a gate without dragging in `ai_web_scraper` — whose module
body calls `sys.exit(1)` when `selenium_driverless` is absent (constraint C3).

WHAT THIS MODULE IS, AND WHAT IT IS NOT. It makes us an *identifiable, rule-following* crawler at the
HTTP level. It does NOT make the scraper unobjectionable: we still pass bot challenges (P6), and
honouring robots.txt is a courtesy protocol, not consent and not a licence. `docs/SCRAPER_COMPLIANCE.md`
states that distinction plainly rather than letting this module's existence imply more than it does.

──────────────────────────────────────────────────────────────────────────────────────────────────
⚠️ WE PARSE robots.txt OURSELVES. `urllib.robotparser` LOSES RULES — MEASURED, NOT ASSUMED
──────────────────────────────────────────────────────────────────────────────────────────────────
This module used the stdlib parser with three narrow raw-text overrides bolted on. That arrangement
is GONE, because the fourth defect could not be patched around: it does not mangle one rule, it
throws away ALL of them, and it does so on a shape that appears in real robots.txt files in the
wild (MDN's, at the time of writing).

  ⚠️ D1 — A BLANK LINE AFTER `User-agent:` DISCARDS EVERY RULE THAT FOLLOWS. `RobotFileParser.parse`
  is a state machine, and at state 1 (a `User-agent:` seen, no rule yet) an empty line executes
  `entry = Entry(); state = 0` — the group is destroyed and the directives after it are attached to
  nothing. Measured on CPython 3.12:

      User-agent: *
      Sitemap: https://developer.mozilla.org/sitemap.xml
                                     ← this blank line
      Disallow: /api/

      >>> p.entries, p.default_entry
      ([], None)                     ← every rule gone; can_fetch(...,'/api/v1') is True

  Four spellings of it were measured and all four lose the file: a blank line before the first
  rule, a blank line then a comment, two blank lines, and the CRLF form. (A COMMENT line alone is
  safe — `parse()` tests emptiness BEFORE stripping comments, so `# note` is not seen as blank.)
  The harm is not only the wrong verdict: the module then reported `robots.txt contains no rules`,
  asserting ABSENCE about a file whose rules had been discarded. A confident wrong answer is worse
  than an error, so both halves are fixed here.

So `_parse_robots` below is a small, self-contained RFC 9309 matcher. It is built on `_groups`,
which was ALREADY in this module and already correct — it ignores blank lines and unknown
directives entirely and starts a new group only when a `User-agent:` follows a rule, which is
precisely what RFC 9309 §2.2.1 specifies. The bug was never that we lacked a correct group parser;
it was that the correct one was used only to scope the overrides while the broken one decided the
verdict. Promoting it removes the stdlib dependency AND all three of the old overrides at once:

  · `Disallow: /*` and `Disallow: *` now block everything because `*` really is a wildcard, not
    because a special case says so. (stdlib: `RuleLine.applies_to` is a `startswith`, so `/anything`
    does not start with `/*` — the operator's clearest instruction read as its exact opposite.)
  · `Crawl-delay: 2.5` is read natively. (stdlib guards with `.isdigit()`, so any fractional value
    is silently dropped.)
  · `Disallow: /*.pdf$` and `/*/private` now match. This was previously a DECLARED KNOWN GAP, and
    closing it is the one behaviour change here that can REFUSE a page we used to fetch. That is
    the correct direction — it is a rule the site published — and `verify_robots` G1 asserts the
    new behaviour with a companion check that `/a/b.html` is still allowed, so an anchored rule
    cannot quietly grow into a site-wide block.

Matching follows RFC 9309 §2.2.2: `*` matches any sequence, `$` anchors the end, the LONGEST
matching rule wins, and a tie goes to `Allow` — so a site's `Allow:` exception over a broad
`Disallow:` is honoured, which the stdlib's first-match-wins ordering could not do. The matcher is
an iterative two-pointer glob (`_wild_full`), NOT a regex: the patterns come from an untrusted file
and `.*a.*b.*c…` compiled from a hostile robots.txt is catastrophic backtracking waiting to happen.
O(len(path) × len(pattern)), no compile step, no blowup.

⚠️ USER-AGENT TOKEN MATCHING IS NOT WHAT IT LOOKS LIKE, and we keep the stdlib's own reduction on
purpose. A robots.txt `User-agent:` value addresses a PRODUCT TOKEN, so a full browser UA reduces to
its first token — `Mozilla/5.0 (X11; …) Chrome/143…` becomes **"mozilla"** — meaning a
`User-agent: VernaisBot` rule does NOT apply to a request carrying a Chrome UA, and vice versa. So
`robots_allowed` evaluates BOTH our bot token and the UA we actually send, and takes the MOST
RESTRICTIVE answer: a rule naming us is honoured whether or not we are currently advertising that
name. Being stricter than the letter of the spec is the only safe direction here. The visible cost
is that a file which disallows `*` while explicitly allowing `VernaisBot` is still refused, because
we are also a browser; that is stated rather than hidden.

⚠️ D12 — THE FIRST DECISION OF A RUN HAS NO BROWSER UA. `ai_web_scraper.current_user_agent()` reads
a UA off the browser binary at driver start, so it is `""` until then — and the robots gate runs
BEFORE the browser. Passing `""` used to collapse both identities onto the bot token, so the very
first decision silently evaluated only half of what the docstring promised. The real UA cannot be
known in advance (it depends on the installed Chrome build), but its ROBOTS-RELEVANT form can:
every UA this crawler can send begins `Mozilla/5.0`, and every one of them reduces to the single
token "mozilla". So an unknown UA falls back to `UA_FALLBACK`, which reduces to exactly that token —
not a guess about the future, a fact about this crawler — and the reason string SAYS the UA was not
yet known, because "we checked the UA we send" and "we checked a stand-in for it" are different
facts (C10).

⚠️ D13 — A REFUSED robots.txt IS NOT AN ABSENT ONE. A 401/403 on `/robots.txt` means the server
declined to show us the rules, which is the opposite of "there are no rules" — and the sites most
likely to refuse are the most likely to be refusing US (Stack Overflow serves `Disallow: /` behind a
bot wall, so we read a 403 and reported "no robots.txt"). The DISPOSITION is unchanged and still
fails open, deliberately: RFC 9309 §2.3.1.3 classifies every 4xx as "Unavailable" and permits the
crawl, and a WAF that blanket-403s non-browser clients would otherwise take an entire site offline
for us. What changes is that the reason now says `unreadable`, never `no robots.txt`, and
`SCRAPER_ROBOTS_STRICT_REFUSAL=1` flips 401/403 to a refusal for an operator who wants the stricter
reading without editing code. 404/410 keep the old wording because there the server really did tell
us the file is absent.

⚠️ THE CACHE IS KEYED ON ORIGIN, NOT ON REGISTRABLE DOMAIN — a deliberate deviation from the task
brief. robots.txt is scoped to an *authority* (scheme + host + port): `https://example.com` and
`https://shop.example.com` are different files, and so are the http and https forms of one host.
Keying on the registrable domain would apply one host's rules to a sibling host that never published
them — silently permitting or forbidding on evidence that does not exist. `scraper_clearance` keys
on registrable domain and is right to, because a *cookie*'s scope really is the domain; a robots
file's scope is not.

⚠️ THE SSRF GATE IS THE CALLER'S. This module fetches `<scheme>://<authority>/robots.txt` for the
same authority the caller is about to fetch, so in `ai_web_scraper.scrape()` it is called AFTER
`_ssrf_pin(url)` and inherits that validation. It does NOT re-run the gate itself, which is what
lets the gate exercise it against `http://127.0.0.1:<port>` fixtures without the
`NET_GUARD_ALLOW_PRIVATE` bypass that constraint C5 forbids. The consequence is real and is stated
rather than hidden: **calling `robots_allowed` on an unvalidated URL is a server-side fetch of that
URL.** `verify_robots` G4 asserts the pin-then-robots ordering at the one call site.
"""
from __future__ import annotations

import os
import re
import threading
import time
from urllib.parse import quote, urlparse, urlunparse

# ── HTTP client. curl_cffi first: a robots.txt behind Cloudflare is challenged like any other path,
#    and a plain client gets an interstitial where a TLS-impersonating one gets the file. httpx is
#    the fallback and is what most boxes will actually use. Neither is required — with both absent
#    every fetch fails and every fetch failure means ALLOW, i.e. today's behaviour exactly.
try:                                                                   # pragma: no cover - env dependent
    from curl_cffi import requests as _cr
except Exception:                                                      # noqa: BLE001
    _cr = None
try:
    import httpx as _httpx
except Exception:                                                      # noqa: BLE001
    _httpx = None


def _flag(name: str, default: str) -> bool:
    return (os.getenv(name, default) or "").strip().lower() not in ("0", "", "false", "no", "off")


# ── Knobs ─────────────────────────────────────────────────────────────────────────────────────────
ROBOTS_ENABLED = _flag("SCRAPER_ROBOTS", "1")
ROBOTS_TTL_SEC = float(os.getenv("SCRAPER_ROBOTS_TTL", "3600"))
ROBOTS_TIMEOUT_SEC = float(os.getenv("SCRAPER_ROBOTS_TIMEOUT", "5"))
# 256 KiB. ⚠️ BELOW the 500 KiB that RFC 9309 asks crawlers to be willing to parse — a deliberate,
# raisable choice: a robots.txt larger than this is either pathological or hostile, and the truncation
# is REPORTED in the reason string rather than applied silently (the §0h no-silent-truncation rule).
ROBOTS_MAX_BYTES = int(os.getenv("SCRAPER_ROBOTS_MAX_BYTES", str(256 * 1024)))
# The ceiling on an honoured Crawl-delay. One hostile or careless robots.txt (`Crawl-delay: 3600`)
# must not be able to stall an entire run — see `capped_crawl_delay`.
ROBOTS_MAX_DELAY_SEC = float(os.getenv("SCRAPER_ROBOTS_MAX_DELAY", "10"))
# ⚠️ D13. OFF by default, and that default is an argued position, not an oversight — see the module
# docstring. On, a 401/403 on /robots.txt (the server refusing to SHOW us the rules) becomes a
# refusal to crawl instead of a fail-open. 404/410 are unaffected either way: there the server told
# us the file is genuinely absent.
ROBOTS_STRICT_REFUSAL = _flag("SCRAPER_ROBOTS_STRICT_REFUSAL", "0")
# ⚠️ D12. The stand-in identity used when the caller has no UA yet (the robots gate runs before the
# browser exists). Its only job is to reduce to the same product token every UA we can actually send
# reduces to — "mozilla" — so the pre-browser decision evaluates the same rules the post-browser one
# would. It is never sent on the wire.
UA_FALLBACK = (os.getenv("SCRAPER_ROBOTS_UA_FALLBACK", "Mozilla/5.0") or "Mozilla/5.0").strip()

BOT_NAME = (os.getenv("SCRAPER_BOT_NAME", "VernaisBot") or "VernaisBot").strip()
BOT_VERSION = (os.getenv("SCRAPER_BOT_VERSION", "1.0") or "1.0").strip()
# ⚠️ PLACEHOLDER. Point this at a page that actually explains who we are and how to reach a human
# before turning SCRAPER_UA_IDENTIFY on — an identifiable UA whose contact URL 404s is worse than an
# anonymous one, because it looks like an answer.
UA_CONTACT = (os.getenv("SCRAPER_UA_CONTACT", "https://vernais.com/bot") or "").strip()
UA_IDENTIFY = _flag("SCRAPER_UA_IDENTIFY", "0")          # ⚠️ DEFAULT OFF — see user_agent()

RETENTION_DAYS = int(os.getenv("SCRAPER_RETENTION_DAYS", "90"))

# ── State ─────────────────────────────────────────────────────────────────────────────────────────
# origin -> {parser, delay, fetched_at, status, note, truncated, last_fetch_at}
_LOCK = threading.RLock()
_STORE: dict = {}
_STORE_MAX = 512          # bounded: a long crawl touches many hosts and this is a cache, not a log


def _origin(url: str) -> str:
    """scheme://host[:port], lowercased. The robots.txt scope. '' when unparseable."""
    try:
        p = urlparse(url)
        if not p.scheme or not p.netloc:
            return ""
        return f"{p.scheme.lower()}://{p.netloc.lower()}"
    except Exception:                                                  # noqa: BLE001
        return ""


def _robots_url(url: str) -> str:
    p = urlparse(url)
    return urlunparse((p.scheme.lower(), p.netloc.lower(), "/robots.txt", "", "", ""))


def bot_token() -> str:
    """The name we answer to in robots.txt, with no version suffix.

    Matched by `Entry.applies_to` via a lowercased substring test, so this is what an operator would
    write after `User-agent:` to address us specifically.
    """
    return BOT_NAME


def identify_enabled() -> bool:
    """Is the identifiable UA token switched on? Callers branch on this rather than re-reading env."""
    return UA_IDENTIFY


def user_agent(base_ua: str) -> str:
    """Append an identifiable, contactable token to the real Chrome UA.

        Mozilla/5.0 (...) Chrome/143.0.0.0 Safari/537.36 (+VernaisBot/1.0; +https://vernais.com/bot)

    ⚠️ DEFAULT OFF (`SCRAPER_UA_IDENTIFY=0`), AND TURNING IT ON IS A REAL TRADE — NOT A FREEBIE.
    §0ca's P1 identity work established that fingerprint COHERENCE beats every individual tell
    (constraint C14): a UA header that disagrees with the client hints is a *stronger* bot signal
    than patching neither. This function changes the UA STRING; `Sec-CH-UA` /
    `navigator.userAgentData.brands` still say plain Chrome, so switching it on manufactures exactly
    that mismatch. It also breaks the P6 clearance contract in `scraper_clearance.py`, which requires
    the UA sent by curl_cffi to be BYTE-IDENTICAL to the one the browser held when the cookie was
    issued — `cf_clearance` is bound to the UA, so a cookie whose bearer no longer matches is worse
    than no cookie.

    So: enabling this trades block-rate for identifiability, and it REQUIRES, in the same change,
    that `ai_web_scraper._apply_identity` puts the same token into `userAgentMetadata` so the header
    and the hints agree. Flipping this flag alone is a regression, not a compliance improvement.
    """
    base = (base_ua or "").strip()
    if not UA_IDENTIFY:
        return base
    token = f"(+{BOT_NAME}/{BOT_VERSION}" + (f"; +{UA_CONTACT}" if UA_CONTACT else "") + ")"
    if not base:
        return token
    if token in base or f"+{BOT_NAME}/" in base:
        return base                                  # idempotent: never append twice
    return f"{base} {token}"


# ── robots.txt fetching ───────────────────────────────────────────────────────────────────────────
def _fetch_robots(robots_url: str, timeout: float):
    """GET robots.txt. Returns (text, status, note). `text` is None when nothing usable came back.

    NEVER RAISES. Every failure path is (None, status_or_0, why) and every one of those means ALLOW
    upstream — a crawler that stops because it could not read a courtesy file has converted a
    courtesy into an outage.
    """
    if _cr is not None:
        try:
            # curl_cffi has no ergonomic bounded-read API across versions, so the bound here is the
            # timeout plus the slice below. httpx (the common path) is genuinely streamed.
            r = _cr.get(robots_url, impersonate="chrome", timeout=timeout, allow_redirects=True)
            return (r.content or b"")[:ROBOTS_MAX_BYTES + 1], r.status_code, "curl_cffi"
        except Exception as e:                                         # noqa: BLE001
            return None, 0, f"curl_cffi error: {type(e).__name__}"
    if _httpx is not None:
        try:
            buf = bytearray()
            with _httpx.Client(timeout=timeout, follow_redirects=True) as c:
                with c.stream("GET", robots_url) as r:
                    status = r.status_code
                    for chunk in r.iter_bytes():
                        buf += chunk
                        if len(buf) > ROBOTS_MAX_BYTES:
                            break                     # bounded BEFORE the whole body is in memory
            return bytes(buf[:ROBOTS_MAX_BYTES + 1]), status, "httpx"
        except Exception as e:                                         # noqa: BLE001
            return None, 0, f"httpx error: {type(e).__name__}"
    return None, 0, "no HTTP client (curl_cffi and httpx both absent)"


_UA_LINE = re.compile(r"^\s*user-agent\s*:\s*(.+?)\s*(?:#.*)?$", re.I)
_DELAY_LINE = re.compile(r"^\s*crawl-delay\s*:\s*([0-9]*\.?[0-9]+)\s*(?:#.*)?$", re.I)
_DISALLOW_LINE = re.compile(r"^\s*disallow\s*:\s*(.*?)\s*(?:#.*)?$", re.I)
_ALLOW_LINE = re.compile(r"^\s*allow\s*:\s*(.*?)\s*(?:#.*)?$", re.I)


def _groups(text: str):
    """Yield (set_of_lowercased_agents, [directive lines]) for each robots.txt group.

    A group is one or more consecutive `User-agent:` lines followed by its directives; a directive
    line closes the agent list, so the next `User-agent:` starts a new group. Deliberately minimal —
    it exists only to scope the two stdlib work-arounds below, never to replace the stdlib parse.
    """
    agents: set = set()
    lines: list = []
    in_agents = False
    for raw in (text or "").splitlines():
        line = raw.lstrip("﻿")
        if not line.strip() or line.strip().startswith("#"):
            continue
        m = _UA_LINE.match(line)
        if m:
            if lines:                                 # a directive already closed the previous group
                yield agents, lines
                agents, lines = set(), []
            agents.add(m.group(1).strip().lower())
            in_agents = True
            continue
        if in_agents or agents:
            lines.append(line)
            in_agents = False
    if agents or lines:
        yield agents, lines


def _wild_full(pat: str, s: str) -> bool:
    """Does `s` match the glob `pat` in full? `*` is the only metacharacter.

    ⚠️ ITERATIVE, NOT A REGEX, AND THAT IS THE POINT. These patterns come from a file we did not
    write, and `Disallow: /*a*b*c*d*e…` compiled to `.*a.*b.*c…` is catastrophic backtracking a
    stranger gets to trigger. This is the classic two-pointer wildcard match: O(len(s) × len(pat))
    worst case, no compile step, no blow-up, nothing to bound defensively.
    """
    n, m = len(s), len(pat)
    i = j = mark = 0
    star = -1
    while i < n:
        if j < m and pat[j] == "*":
            star, mark, j = j, i, j + 1
        elif j < m and pat[j] == s[i]:
            i += 1
            j += 1
        elif star >= 0:
            mark += 1
            i = mark
            j = star + 1
        else:
            return False
    while j < m and pat[j] == "*":
        j += 1
    return j == m


def _norm(s: str) -> str:
    """Percent-encode non-ASCII so a rule and a request path are comparable.

    Applied to BOTH sides, so it can only ever make them agree — a rule written `/私` and a URL that
    arrives as `/%E7%A7%81` are the same path, and comparing raw bytes would silently miss it. ASCII
    input is returned untouched, so the common case costs one scan and changes nothing.
    """
    return s if s.isascii() else "".join(c if c.isascii() else quote(c, safe="") for c in s)


def _parse_robots(text: str) -> list:
    """robots.txt -> a list of groups: {agents:set, rules:[(allow, pattern, glob)], delay:float|None}.

    Built on `_groups`, which is blank-line-immune by construction — that is the D1 fix. Rules keep
    the pattern AS WRITTEN (that string is what longest-match compares, and what the reason string
    quotes back) alongside the glob form actually matched against.
    """
    out = []
    for agents, lines in _groups(text):
        rules, delay = [], None
        for line in lines:
            m = _DISALLOW_LINE.match(line)
            if m:
                # An EMPTY `Disallow:` means "nothing is disallowed" — it is not a rule, and reading
                # it as one would block the whole site. bot_named_delay.txt is exactly this shape.
                if m.group(1).strip():
                    rules.append(_rule(False, m.group(1).strip()))
                continue
            m = _ALLOW_LINE.match(line)
            if m:
                if m.group(1).strip():
                    rules.append(_rule(True, m.group(1).strip()))
                continue
            m = _DELAY_LINE.match(line)
            if m:
                try:
                    v = float(m.group(1))
                except ValueError:                                     # pragma: no cover - regex-guarded
                    continue
                if v >= 0:
                    delay = v if delay is None else max(delay, v)
        out.append({"agents": agents, "rules": rules, "delay": delay})
    return out


def _rule(allow: bool, pattern: str) -> tuple:
    """One rule, pre-normalised. Returns (allow, pattern_as_written, glob).

    `$` anchors the match to the end of the path; without it a robots rule is a PREFIX match, which
    is the same thing as a full match against `pattern + "*"`. Expressing it that way means one
    matcher handles both, with no anchored/unanchored branch to get wrong. Runs of `*` collapse
    because `**` and `*` are the same pattern and the short one is cheaper to walk.
    """
    core = pattern[:-1] if pattern.endswith("$") else pattern + "*"
    return allow, pattern, re.sub(r"\*+", "*", _norm(core))


def _agent_token(identity: str) -> str:
    """An identity reduced to the product token a robots.txt `User-agent:` line addresses.

    Deliberately the SAME reduction the stdlib applied (`split('/')[0].lower()`), so replacing the
    parser did not quietly change which groups apply to us: `Mozilla/5.0 (X11; …) Chrome/143…` is
    the product "mozilla", and `VernaisBot` is "vernaisbot".
    """
    return (identity or "").split("/")[0].strip().lower()


def _select(groups: list, token: str):
    """The group that addresses `token`, or None. RFC 9309 §2.2.1.

    The MOST SPECIFIC matching `User-agent:` wins and `*` is the fallback, so a site that writes a
    rule for us specifically is never overruled by its own catch-all. Groups tied at the same
    specificity are MERGED, because a robots.txt that repeats a user-agent block is expressing one
    intent in two paragraphs and honouring only the last one would drop half of it.
    """
    best, rules, delay = -1, [], None
    for g in groups:
        spec = -1
        for a in g["agents"]:
            if a == "*":
                spec = max(spec, 0)
            elif a and a in token:
                spec = max(spec, len(a))
        if spec < 0:
            continue
        if spec > best:
            best, rules, delay = spec, list(g["rules"]), g["delay"]
        elif spec == best:
            rules += g["rules"]
            if g["delay"] is not None:
                delay = g["delay"] if delay is None else max(delay, g["delay"])
    return None if best < 0 else {"rules": rules, "delay": delay}


def _decide(group: dict, path: str):
    """(allowed, the rule that decided it or None). RFC 9309 §2.2.2.

    The LONGEST matching pattern wins and a tie goes to `Allow` — which is what makes a narrow
    `Allow:` exception carved out of a broad `Disallow:` actually work. The stdlib could not express
    this at all (first match in file order wins), so a site's exception was honoured or not
    depending on the order it happened to write its rules in.
    """
    best = None                                       # (len(pattern), allow, pattern)
    for allow, pattern, glob in group["rules"]:
        if not _wild_full(glob, path):
            continue
        n = len(pattern)
        if best is None or n > best[0] or (n == best[0] and allow and not best[1]):
            best = (n, allow, pattern)
    return (True, None) if best is None else (best[1], best[2])


def _request_path(url: str) -> str:
    """The path+query a robots rule is matched against, normalised like the rule is."""
    p = urlparse(url)
    return _norm((p.path or "/") + (f"?{p.query}" if p.query else ""))


def _load(url: str, tokens: tuple, timeout: float) -> dict:
    """Fetch+parse robots.txt for `url`'s origin, or return the cached entry. Never raises."""
    origin = _origin(url)
    now = time.time()
    with _LOCK:
        e = _STORE.get(origin)
        if e is not None and (now - e["fetched_at"]) < ROBOTS_TTL_SEC:
            return e
    # ⚠️ The fetch runs OUTSIDE the lock, on purpose. Holding it across network I/O would serialise
    # every scraping thread behind one slow host. The cost is that two threads racing on a cold
    # origin may both fetch; that is one duplicated 5s GET, versus a global stall. Benign by design.
    text, status, note = _fetch_robots(_robots_url(url), timeout)
    body = ""
    truncated = False
    if text is not None:
        truncated = len(text) > ROBOTS_MAX_BYTES
        body = text[:ROBOTS_MAX_BYTES].decode("utf-8", errors="replace")

    groups = None
    delay = None
    blocks_all = False
    usable = False
    if text is not None and 200 <= status < 300:
        # A soft-404 (an HTML page served at /robots.txt with a 200) is NOT robots.txt. Detected by
        # the body actually being markup, never by content-type alone: some sites serve a real
        # robots.txt as text/html, and trusting the header would discard their rules.
        if body.lstrip()[:1] == "<":
            note = f"{note}: 200 but the body is HTML (soft-404) — treated as no robots.txt"
        else:
            usable = True
            try:
                groups = _parse_robots(body)
            except Exception as e:                                     # noqa: BLE001
                groups, usable = None, False
                note = f"{note}: parse failed ({type(e).__name__})"
            if usable:
                # The Crawl-delay owed is the LONGEST any identity of ours is asked for — waiting
                # too long is a courtesy, waiting too little is the thing being asked for.
                for t in tokens:
                    g = _select(groups, _agent_token(t))
                    if g is None:
                        continue
                    if g["delay"] is not None:
                        delay = g["delay"] if delay is None else max(delay, g["delay"])
                    # Diagnostic only (stats()): would this group refuse an arbitrary path? With a
                    # real wildcard matcher `Disallow: /*` needs no special case to say yes.
                    if not _decide(g, "/")[0] and not _decide(g, "/a/b?c=1")[0]:
                        blocks_all = True
                delay = float(delay) if delay is not None else None

    # Did the file actually contain any rules? An empty robots.txt and a robots.txt full of garbage
    # both parse to nothing and both mean ALLOW — but "we read the rules and they permit this" and
    # "the file we read contained no rules at all" are different facts, and a reason string that
    # renders them identically invites over-trust in the second one (C10). A `User-agent:` line with
    # nothing under it is NOT rules, which is why this counts directives rather than groups.
    has_rules = bool(groups and any(g["rules"] or g["delay"] is not None for g in groups))

    entry = {"groups": groups, "delay": delay, "blocks_all": blocks_all, "usable": usable,
             "has_rules": has_rules, "fetched_at": now, "status": status, "note": note,
             "truncated": truncated, "last_fetch_at": 0.0}
    with _LOCK:
        if len(_STORE) >= _STORE_MAX:
            _STORE.clear()                            # bounded; a cache, never a ledger
        prev = _STORE.get(origin)
        if prev is not None:
            entry["last_fetch_at"] = prev["last_fetch_at"]   # keep pacing across a robots refresh
        _STORE[origin] = entry
    return entry


def _tokens(user_agent_str: str) -> tuple:
    """((identities to evaluate), ua_known). Order matters: ours first.

    Both identities are checked and the MOST RESTRICTIVE answer wins — see the module docstring on a
    browser UA reducing to the bare product token "mozilla", so a rule naming our bot and a rule
    naming a browser address DIFFERENT halves of what we are.

    ⚠️ D12. When the caller has no UA yet — the robots gate runs BEFORE the browser starts, so this
    is the normal state for the first decision of a run — the second identity used to collapse onto
    the bot name, quietly evaluating one identity while the docstring promised two. It now falls
    back to `UA_FALLBACK`, whose whole job is to reduce to the same product token every UA we can
    actually send reduces to. `ua_known` is returned so the caller can SAY that a stand-in was used
    rather than let the verdict imply we checked the real thing.
    """
    ua = (user_agent_str or "").strip()
    return (BOT_NAME, ua or UA_FALLBACK), bool(ua)


def robots_allowed(url: str, user_agent: str = "", *, timeout: float | None = None):
    """May we fetch `url`? Returns (allowed, reason).

    FAIL OPEN on anything that is not an explicit refusal — no robots.txt, a 4xx, a 5xx, a timeout,
    a transport error, an unparseable file. "We could not read the rules" is not "the rules forbid
    it", and a courtesy protocol that takes the site down for us when its own CDN hiccups is not a
    courtesy. FAIL CLOSED whenever a file WAS read and a rule that addresses us refuses.

    ⚠️ The reason string distinguishes WHY we are allowed — "no robots.txt (404)" and "permitted by
    a rule" are different facts and must never render identically (constraint C10). A caller that
    logs only the boolean is throwing away the part that matters in an audit.

    ⚠️ 5xx is treated as fail-open here. RFC 9309 permits a stricter reading (a persistently
    unreachable robots.txt may be taken as a full disallow). Deliberate deviation, stated in
    docs/SCRAPER_COMPLIANCE.md; a 5xx on robots.txt is overwhelmingly a CDN blip.

    ⚠️ WHAT "allowed" DOES AND DOES NOT MEAN, spelled out because the reason string is the only
    thing an audit will ever see. Rules are evaluated against TWO identities — our bot token and the
    UA we send — and any refusal from either refuses. The reason distinguishes: a rule permitted it ·
    the file held no rules · it held rules but none addressed us · the file was ABSENT (404/410) ·
    the server REFUSED to show it (401/403) · it was unreachable (5xx) · we could not fetch it. When
    the browser has not started the UA is a documented stand-in and the reason says so (D12).
    """
    if not ROBOTS_ENABLED:
        return True, "disabled"
    origin = _origin(url)
    if not origin:
        return True, "unparseable URL — no robots scope to apply"
    tokens, ua_known = _tokens(user_agent)
    try:
        e = _load(url, tokens, ROBOTS_TIMEOUT_SEC if timeout is None else float(timeout))
    except Exception as exc:                                           # noqa: BLE001
        # Belt and braces: _load is written never to raise, and if it ever does, that is a bug in
        # US and must not become a refusal to crawl.
        return True, f"robots check errored ({type(exc).__name__}) — failing open"

    if not e["usable"]:
        st = e["status"]
        # ⚠️ D13. 404/410 is the server SAYING the file is absent. 401/403 is the server refusing to
        # show it — rules may well exist, and on a bot-walled site they are the rules most likely to
        # concern us. Same disposition (RFC 9309 §2.3.1.3 makes every 4xx "Unavailable"), different
        # WORDING, plus a knob for the stricter reading. Never "no robots.txt" for a refusal.
        if st in (404, 410):
            return True, f"no robots.txt ({st})"
        if st in (401, 403):
            why = (f"robots.txt unreadable ({st}) — the server refused to serve it, so any rules it "
                   f"contains are UNKNOWN, not absent")
            if ROBOTS_STRICT_REFUSAL:
                return False, f"{why}; refusing under SCRAPER_ROBOTS_STRICT_REFUSAL"
            return True, f"{why}; failing open"
        if st and 400 <= st < 500:
            return True, (f"robots.txt unreadable ({st}) — rules are UNKNOWN, not absent; "
                          f"failing open")
        if st and st >= 500:
            return True, f"robots.txt unreachable ({st}) — failing open"
        return True, f"robots.txt unavailable ({e['note']}) — failing open"

    trunc = f" [truncated at {ROBOTS_MAX_BYTES} bytes]" if e["truncated"] else ""
    # ⚠️ D12: say plainly that the identity evaluated was a stand-in. An allow reached without the
    # real UA is the one that could be incomplete, and a reader cannot tell from a bare "permitted".
    ua_note = "" if ua_known else (f" [UA not yet known — evaluated as {BOT_NAME} and the generic "
                                   f"browser token {_agent_token(UA_FALLBACK)!r}]")
    path = _request_path(url)
    addressed = False
    for t in tokens:
        g = _select(e["groups"] or [], _agent_token(t))
        if g is None:
            continue                                  # no group addresses this identity
        addressed = True
        ok, rule = _decide(g, path)
        if not ok:
            return False, (f"robots.txt disallows this path for user-agent {_agent_token(t)!r} "
                           f"(rule `Disallow: {rule}`){trunc}{ua_note}")
    if not e["has_rules"]:
        return True, f"robots.txt contains no rules{trunc}{ua_note}"
    if not addressed:
        # A real and previously invisible third case: the file HAS rules, they are simply written
        # for other crawlers. Reporting that as "permitted by robots.txt" overstates what was read.
        return True, f"robots.txt has rules, but none addressed to us{trunc}{ua_note}"
    return True, f"permitted by robots.txt{trunc}{ua_note}"


def crawl_delay(url: str):
    """The Crawl-delay robots.txt asks of us, in seconds, or None. UNCAPPED — the raw request.

    Reads the cache only: it never triggers a fetch, so a caller that has not run `robots_allowed`
    for this origin gets None rather than a surprise 5s network call in the middle of a hot path.
    """
    if not ROBOTS_ENABLED:
        return None
    with _LOCK:
        e = _STORE.get(_origin(url))
        return None if e is None else e.get("delay")


def capped_crawl_delay(url: str):
    """`crawl_delay` clamped to SCRAPER_ROBOTS_MAX_DELAY, or None.

    The cap is the reason a hostile or careless `Crawl-delay: 3600` cannot stall a whole run.
    """
    d = crawl_delay(url)
    if d is None:
        return None
    return min(float(d), ROBOTS_MAX_DELAY_SEC)


def crawl_delay_wait(url: str, *, mark: bool = True) -> float:
    """Seconds still OWED to this origin before the next fetch. 0.0 when nothing is owed.

    Crawl-delay is a minimum gap BETWEEN requests, not a toll on each one, so this subtracts the
    time already elapsed since our last fetch of the origin — the first page of a host waits 0s and
    only a burst pays. `mark=True` stamps the fetch, so the caller sleeps the return value and then
    fetches. Same shape as scraper_clearance's per-cookie pacing, for the same reason.
    """
    d = capped_crawl_delay(url)
    if not d:
        return 0.0
    now = time.time()
    with _LOCK:
        e = _STORE.get(_origin(url))
        if e is None:
            return 0.0
        owed = d - (now - e["last_fetch_at"]) if e["last_fetch_at"] else 0.0
        if mark:
            e["last_fetch_at"] = now + max(0.0, owed)
    return round(max(0.0, min(owed, d)), 3)


def retention_policy() -> dict:
    """What we keep from a scrape, for how long, and who to contact. Pure data — no I/O.

    Machine-readable on purpose: it is the single source of truth behind
    `docs/SCRAPER_COMPLIANCE.md`, so the prose and the running system cannot drift apart. Anything
    listed here must actually be true of the pipeline; a retention statement that describes an
    intention rather than a behaviour is worse than none, because it is quotable.
    """
    return {
        "retention_days": RETENTION_DAYS,
        "contact": UA_CONTACT,
        "bot": f"{BOT_NAME}/{BOT_VERSION}",
        "identifies_itself": UA_IDENTIFY,
        "robots_honoured": ROBOTS_ENABLED,
        # ⚠️ THE BARE BOOLEAN ABOVE OVERSTATES THINGS, AND THIS IS WHERE IT IS PAID FOR. "We honour
        # robots.txt" is quotable, so every way in which that is less than absolute is listed here
        # rather than left for a reader to discover. A caveat list that is embarrassing to write is
        # the one worth publishing.
        "robots_honoured_caveats": [
            ("a robots.txt we cannot READ is not obeyed: 401/403/5xx/timeout all fail OPEN, so a "
             "site that refuses to show us its rules is crawled as though it published none "
             f"(SCRAPER_ROBOTS_STRICT_REFUSAL={'on' if ROBOTS_STRICT_REFUSAL else 'off'} controls "
             "the 401/403 case)"),
            ("rules are matched against our bot token AND the browser UA we send, and any refusal "
             "from either is honoured — so a site that disallows `*` while allowing us by name is "
             "still not crawled"),
            ("robots.txt is a courtesy protocol: obeying it is not consent, not a licence, and not "
             "a claim that we are welcome — see docs/SCRAPER_COMPLIANCE.md"),
        ],
        "lawful_basis": "legitimate_interests",       # GDPR Art. 6(1)(f) — see SCRAPER_COMPLIANCE.md
        "collects": [
            "publicly reachable page text and its title",
            "the source URL and the time we fetched it",
            "structured data the page itself publishes (schema.org JSON-LD)",
        ],
        "does_not_collect": [
            "content behind a login, a paywall, or any access control",
            "special-category data as defined by GDPR Art. 9 (sought deliberately)",
            "credentials, session cookies, or any personal data of the site's own users",
        ],
        "minimisation": (
            "only the fields the run's extraction schema names are retained; the raw HTML is not "
            "persisted as a scraped record"
        ),
        "removal": (
            f"a site operator may request removal or exclusion via {UA_CONTACT or '<contact URL>'}; "
            f"a Disallow rule in robots.txt takes effect within {int(ROBOTS_TTL_SEC)}s "
            f"(SCRAPER_ROBOTS_TTL) with no action from us"
        ),
        "knobs": {
            "SCRAPER_RETENTION_DAYS": RETENTION_DAYS,
            "SCRAPER_ROBOTS": ROBOTS_ENABLED,
            "SCRAPER_ROBOTS_TTL": ROBOTS_TTL_SEC,
            "SCRAPER_UA_IDENTIFY": UA_IDENTIFY,
            "SCRAPER_UA_CONTACT": UA_CONTACT,
        },
    }


def stats() -> dict:
    """Diagnostic snapshot. Returns a COPY — handing out the live entries lets a consumer corrupt
    the cache, the same reason `llm_ledger()` deep-copies (§0ca P0)."""
    with _LOCK:
        return {"origins": len(_STORE),
                # `refused` is the D13 audit hook: the origins whose rules we never got to read
                # because the server would not show them. Distinct from `usable: False` generally,
                # which also covers a genuine 404.
                "refused": sum(1 for v in _STORE.values() if v["status"] in (401, 403)),
                "entries": {k: {"status": v["status"], "usable": v["usable"],
                                "delay": v["delay"], "blocks_all": v["blocks_all"],
                                "has_rules": v["has_rules"],
                                "age_sec": round(time.time() - v["fetched_at"]),
                                "note": v["note"]}
                            for k, v in _STORE.items()}}


def reset() -> None:
    with _LOCK:
        _STORE.clear()
