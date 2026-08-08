"""Gate: the good-faith crawling policy — robots.txt, the identifiable UA, the retention statement.

    python3 -m tools.verify_robots        (a LOOPBACK http.server; no DNS, no DB, no browser, no LLM)

⚠️ THIS GATE BINDS A SOCKET, AND THAT IS THE POINT. Every other scraper gate obeys constraint C4
(no network, no DNS) by asserting over the AST. That is the right rule for a parser and the WRONG
rule for an HTTP client: `robots_allowed` is defined by what it does with a 404, a 5xx, a timeout,
a redirect and a soft-404, and none of those exist in an AST. So this file serves the fixture corpus
from `127.0.0.1` — a literal IP, so nothing resolves and C4's actual hazard (a gate that reaches the
internet, or that quietly needs `NET_GUARD_ALLOW_PRIVATE=1` and thereby makes every SSRF assertion
in the tree vacuous — C5) is not present. It is kept OUT of `verify_scraper` so that file's
"no network" claim stays literally true.

WHAT IT PROVES, AND WHY EACH ONE EXISTS

  G1  THE STDLIB PARSER'S THREE PERMISSIVE GAPS ARE REALLY CLOSED. Measured against CPython, not
      read from docs: `Disallow: /*` and `Disallow: *` parse to NOTHING and `can_fetch` returns
      True — the operator's clearest instruction read as its exact opposite; `Crawl-delay: 2.5` is
      dropped by an `isdigit()` guard; and there is no wildcard/`$` matching at all. The first two
      are worked around and asserted here. The THIRD IS NOT WORKED AROUND, and this gate asserts
      that gap out loud rather than letting its absence read as coverage.

  G2  THE FAIL DIRECTION IS RIGHT IN BOTH DIRECTIONS. Fail OPEN on 404/5xx/timeout/garbage/soft-404
      — "we could not read the rules" is not "the rules forbid it" — and fail CLOSED the moment a
      file was actually read and a rule that addresses us refuses. A robots checker that only ever
      says yes is decoration; one that says no when a CDN hiccups is an outage.

  G3  THE REASONS ARE DISTINGUISHABLE. "allowed because robots.txt permits it" and "allowed because
      robots.txt 404'd" are different facts, and rendering them identically is constraint C10 (a
      missing measurement and a measured zero must never look alike). Asserted on the string,
      because the string is the only thing an auditor will ever see.

  G4  THE WIRING IS IN THE RIGHT ORDER AND HAS THE RIGHT SHAPE. Structural (AST), never substring —
      C11. The robots check must sit AFTER `_ssrf_pin` (its own fetch inherits that gate; the module
      deliberately does not re-run it) and BEFORE both fetch tiers (below the cheap tier it would be
      skipped on exactly the domains P6 serves — the §0ca "one phase silently disabling another"
      shape). A refusal must `return None`, the early-return this function already uses, and must
      not raise. The sleep must be `asyncio.sleep`: `time.sleep` on the event loop stalls every
      other in-flight page.

  G5  THE TOLERANT IMPORT REALLY DEGRADES. Proven by EXECUTING the import block with the module
      unimportable, not by reading the `try:`. A guard that is wrong fails at the first page, in
      production, on a box that differs from the developer's — the §0bu defect class.

  G6  CACHE, TTL, PACING, BOUNDS. One fetch per origin per TTL (counted at a real server), the key
      is the ORIGIN and not the registrable domain (`https://a.example` and `https://b.example` are
      different files, and so are the http and https forms of one host), a delay is a gap BETWEEN
      requests rather than a toll on each, the cap makes `Crawl-delay: 3600` survivable, and an
      oversize body is truncated AUDIBLY (§0h: no silent truncation).

  G7  UA IDENTIFICATION IS OFF, IS IDEMPOTENT, AND SAYS WHY. Default OFF is not timidity: appending
      a token changes the UA string while `Sec-CH-UA` still says plain Chrome, which is precisely the
      mismatch constraint C14 exists to prevent, and it also breaks P6's byte-identical-UA contract.

  G8  THE RETENTION POLICY IS PURE DATA AND ITS CLAIMS ARE STRUCTURALLY TRUE.

⚠️ RUN IT IN BOTH INTERPRETERS. `curl_cffi` is present in system python3 and ABSENT from `.venv`, so
the two exercise DIFFERENT HTTP branches of `_fetch_robots`. A pass in one is not a pass in the
other (C12), and this gate prints which client it actually used.
"""
from __future__ import annotations

import ast
import http.server
import os
import sys
import threading
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

FIXDIR = os.path.join(REPO, "tools", "fixtures", "scraper", "robots")
SCRAPER_PATH = os.path.join(REPO, "ai_web_scraper.py")
POLICY_PATH = os.path.join(REPO, "scraper_policy.py")

_passed, _failed, _skipped = 0, [], []


def check(label, cond, extra=""):
    global _passed
    if cond:
        _passed += 1
        print(f"PASS  {label}" + (f"  {extra}" if extra else ""))
    else:
        _failed.append(label)
        print(f"FAIL  {label}" + (f"  {extra}" if extra else ""))
    return bool(cond)


def skip(label, why):
    _skipped.append(f"{label} — {why}")
    print(f"SKIP  {label}  ({why})")


def section(t):
    print(f"\n── {t} " + "─" * max(0, 70 - len(t)))


# ══════════════════════════════════════════════════════════════════════════════════════════════════
# THE FIXTURE SERVER
#
# One server per fixture, each on its own loopback port, so every fixture is a genuinely distinct
# ORIGIN and the per-origin cache can be tested without pretending. Behavioural fixtures (timeout,
# 5xx, oversize) are synthesised rather than stored: a 300 KB file, and a file whose only property is
# "the server never answers", are not documents — committing them would be committing a behaviour as
# bytes.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
FETCHES: dict = {}          # fixture -> request count. Evidence for "one fetch per origin per TTL".
_FETCH_LOCK = threading.Lock()

# Fixtures whose behaviour cannot be a file on disk. `forbidden`/`unauthorized` are the D13 pair:
# a server that REFUSES to show its robots.txt, which is a different fact from one that says the
# file is absent — and is the shape a bot-walled site (Stack Overflow: `Disallow: /`) presents.
BEHAVIOURAL = ("notfound", "gone", "servererror", "timeout", "oversize", "redirect",
               "forbidden", "unauthorized", "ratelimited")
_want = ["allow", "disallow_all", "disallow_path", "crawl_delay_int", "crawl_delay_float",
         "wildcard_all", "wildcard_path", "bot_named", "bot_named_delay", "bom_crlf",
         "malformed", "empty",
         # D1 — the two spellings of the blank-line defect that lose an entire file.
         "blank_after_ua", "blank_crlf_bom",
         # the real-world shapes the parser must now handle.
         "comment_block", "allow_override", "multi_group", "named_then_star", "sitemap_between",
         "other_agents_only", "unicode_path", "ua_only", "browser_agent"]


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):          # silence: the gate's own output is the report
        pass

    def _send(self, status, body: bytes, ctype="text/plain"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        name = getattr(self.server, "fixture", "")
        with _FETCH_LOCK:
            FETCHES[name] = FETCHES.get(name, 0) + 1

        if self.path != "/robots.txt":
            return self._send(404, b"no")

        if name == "notfound":
            return self._send(404, b"<html>not found</html>", "text/html")
        if name == "gone":
            return self._send(410, b"gone")
        if name == "forbidden":
            # A bot wall. The body is deliberately an interstitial, not rules — the point is that we
            # never saw the rules, and must not report that as "there are none".
            return self._send(403, b"<html>Just a moment...</html>", "text/html")
        if name == "unauthorized":
            return self._send(401, b"auth required")
        if name == "ratelimited":
            return self._send(429, b"slow down")
        if name == "servererror":
            return self._send(503, b"upstream unavailable")
        if name == "timeout":
            time.sleep(3.0)             # far beyond the 0.4s the timeout case passes in
            return self._send(200, b"User-agent: *\nDisallow: /\n")
        if name == "oversize":
            # A real robots.txt prefix, then padding past the byte cap, then a Disallow the cap must
            # cut off. Proves the bound is applied AND reported, not that a big file merely loads.
            body = (b"User-agent: *\nAllow: /\n" + b"# " + b"x" * (300 * 1024)
                    + b"\nUser-agent: *\nDisallow: /\n")
            return self._send(200, body)
        if name == "redirect":
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{PORT}/robots.txt")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if name == "softfour":
            with open(os.path.join(FIXDIR, "soft404.html"), "rb") as fh:
                return self._send(200, fh.read(), "text/html")

        path = os.path.join(FIXDIR, f"{name}.txt")
        if not os.path.isfile(path):
            return self._send(404, b"no fixture")
        with open(path, "rb") as fh:
            return self._send(200, fh.read())


# ⚠️ ONE SERVER PER FIXTURE, ON ITS OWN EPHEMERAL PORT — and the reason is a bug this gate caught in
# ITSELF. The first version selected the fixture by HOST header (`allow.localtest`) and routed every
# name to loopback by monkey-patching `socket.getaddrinfo`. That works for httpx (pure-Python
# sockets) and DOES NOT WORK FOR curl_cffi, which is libcurl: it resolves in C and never calls
# Python's resolver. Under system python3 every fetch returned DNSError — and because a failed
# robots fetch means ALLOW, **84 checks still reported PASS while nothing was being tested at all.**
# That is the vacuous-gate failure this repo keeps paying for (§0bw), reproduced here in miniature.
#
# Distinct PORTS on 127.0.0.1 are distinct ORIGINS, so this needs no DNS, no /etc/hosts and no
# resolver patching, and both HTTP clients behave identically. `_LIVENESS` below makes the vacuous
# case impossible to reach again.
def _serve(fixture: str):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    srv.fixture = fixture                      # read back by the handler
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


_FIXTURE_NAMES = _want + ["softfour"] + list(BEHAVIOURAL)
SERVERS = {name: _serve(name) for name in _FIXTURE_NAMES}
PORT = SERVERS["allow"].server_address[1]      # the redirect target


def U(fixture: str, path: str = "/page") -> str:
    """A loopback URL whose PORT selects the fixture. Distinct ports = distinct origins."""
    srv = SERVERS.get(fixture)
    if srv is None:
        raise KeyError(f"no fixture server for {fixture!r}")
    return f"http://127.0.0.1:{srv.server_address[1]}{path}"

CHROME = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
          "Chrome/143.0.0.0 Safari/537.36")

import scraper_policy as P                                              # noqa: E402

_CLIENT = "curl_cffi" if getattr(P, "_cr", None) is not None else (
    "httpx" if getattr(P, "_httpx", None) is not None else "NONE")
print(f"→ interpreter : {sys.executable}")
print(f"→ sys.prefix  : {sys.prefix}")
print(f"→ HTTP client : {_CLIENT}   (curl_cffi and httpx are DIFFERENT branches of _fetch_robots)")
print(f"→ fixture srv : {len(SERVERS)} loopback origins  ({len(os.listdir(FIXDIR))} files in {FIXDIR})")

# ⚠️ LIVENESS — THE MOST IMPORTANT CHECK IN THIS FILE, AND IT EXISTS BECAUSE THE GATE FOOLED ITSELF.
# `robots_allowed` FAILS OPEN, so an unreachable fixture server makes every allow-case return True
# and the report reads 84 PASS while nothing whatsoever is under test. That is exactly what happened
# under system python3 before the per-port rewrite (curl_cffi is libcurl and ignored the patched
# Python resolver → DNSError on every fetch → a green, meaningless run).
#
# So: prove the client actually reached the server, using the one fixture whose correct answer is
# only reachable by really reading a file — a REFUSAL. Fail-open cannot fake a False.
_LIVE_OK, _LIVE_WHY = P.robots_allowed(U("disallow_all"), CHROME)
_LIVE_HITS = FETCHES.get("disallow_all", 0)
P.reset()
if _LIVE_OK is not False or _LIVE_HITS < 1:
    # ⚠️ TWO CAUSES, AND THE ABORT MUST NOT GUESS BETWEEN THEM. This message used to say "the
    # fixture server was not reached" unconditionally — and a mutation that broke the WILDCARD
    # MATCHER tripped it while printing `hits=1` on the next line, i.e. the diagnosis contradicted
    # its own evidence. That is the same confident-wrong-explanation defect this gate exists to
    # find, so the abort now reads its own counter before naming a cause. Both still abort:
    # everything downstream fails open, so a green run would be worse than a red one either way.
    print("\n" + "!" * 78)
    if _LIVE_HITS < 1:
        print("ABORT — the fixture server was NOT REACHED (0 requests arrived), so every fail-open")
        print("        check below would PASS vacuously. Suspect the HTTP client or the port setup.")
    else:
        print(f"ABORT — the server WAS reached ({_LIVE_HITS} request) and `Disallow: /` was still not")
        print("        honoured, so the fault is in PARSING or MATCHING, not in the transport.")
    print(f"        hits={_LIVE_HITS} verdict={_LIVE_OK} reason={_LIVE_WHY!r} client={_CLIENT}")
    print("!" * 78)
    sys.exit(2)
print(f"→ liveness    : reached (disallow_all refused via {_CLIENT}, {_LIVE_HITS} request)")


def allowed(fixture, path="/page", ua=CHROME, timeout=None):
    P.reset()
    return P.robots_allowed(U(fixture, path), ua, timeout=timeout)


# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G0 the fixture corpus is on disk")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
for f in _want:
    check(f"G0 fixture {f}.txt", os.path.isfile(os.path.join(FIXDIR, f"{f}.txt")))
check("G0 fixture soft404.html", os.path.isfile(os.path.join(FIXDIR, "soft404.html")))
check("G0 an HTTP client is available", _CLIENT != "NONE",
      "with neither curl_cffi nor httpx every fetch fails, and every failure means ALLOW — the "
      "gate would pass vacuously")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G1 the three stdlib gaps — two closed, one declared")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# Each is proven TWICE: the raw stdlib behaviour (so the gap is demonstrated, not asserted) and then
# ours (so the fix is demonstrated against it). A gate that only showed the fix could be green
# because the gap never existed.
import urllib.robotparser as _rp                                       # noqa: E402


def _stdlib(text, ua, url):
    p = _rp.RobotFileParser()
    p.parse(text.splitlines())
    return p.can_fetch(ua, url)


_wc = "User-agent: *\nDisallow: /*\n"
check("G1 stdlib really does read `Disallow: /*` as ALLOW-ALL (the gap is real)",
      _stdlib(_wc, CHROME, "https://x.test/anything") is True,
      "RuleLine.applies_to is a startswith, and '/anything' does not start with '/*'")
_ok, _why = allowed("wildcard_all")
check("G1 …and we refuse it", _ok is False, f"reason={_why!r}")
check("G1 …quoting the rule that refused, not a generic message", "Disallow: /*" in _why, _why)

_p = _rp.RobotFileParser()
_p.parse("User-agent: *\nCrawl-delay: 1.5\n".splitlines())
check("G1 stdlib really does drop a FRACTIONAL Crawl-delay (the gap is real)",
      _p.crawl_delay(CHROME) is None, "isdigit() rejects '1.5'")
P.reset()
P.robots_allowed(U("crawl_delay_float"), CHROME)
check("G1 …and we read it", P.crawl_delay(U("crawl_delay_float")) == 1.5,
      f"got {P.crawl_delay(U('crawl_delay_float'))!r}")
P.reset()
P.robots_allowed(U("crawl_delay_int"), CHROME)
check("G1 …without breaking the integer case", P.crawl_delay(U("crawl_delay_int")) == 2.0,
      f"got {P.crawl_delay(U('crawl_delay_int'))!r}")

# ⚠️ GAP 3 IS NOW CLOSED, AND THIS BLOCK IS WHERE THAT IS DECLARED. The previous version of this
# gate asserted the OPPOSITE — that `$`/`*` path wildcards are NOT honoured — with a note reading
# "if someone later implements wildcard matching, this check goes red and they must come here and
# say so". D1 forced a real parser (the stdlib state machine discards a whole file on a blank line),
# and a real parser gets wildcards for free, so the gap closed as a consequence rather than as a
# goal. This is the one behaviour change in the fix that can REFUSE a page we used to fetch.
check("G1 stdlib really does ignore `$`/`*` PATH wildcards (the gap was real)",
      _stdlib("User-agent: *\nDisallow: /*.pdf$\n", CHROME, "https://x.test/a/b.pdf") is True,
      "prefix-only matching: '/a/b.pdf' does not start with the literal '/*.pdf$'")
_ok, _why = allowed("wildcard_path", "/a/b.pdf")
check("G1 GAP CLOSED: `Disallow: /*.pdf$` now refuses a PDF", _ok is False, f"reason={_why!r}")
_ok, _why = allowed("wildcard_path", "/x/y/z/deep.pdf")
check("G1 …at any depth (`*` really spans separators)", _ok is False, f"reason={_why!r}")
# THE COMPANION CHECK, and it is the one that keeps the fix honest: an anchored rule must not grow
# into a site-wide block. Without this, "refuse everything" would pass every check above.
_ok, _why = allowed("wildcard_path", "/a/b.html")
check("G1 …and does NOT over-block a non-PDF (`$` really anchors)", _ok is True, f"reason={_why!r}")
_ok, _why = allowed("wildcard_path", "/a/b.pdf.html")
check("G1 …nor a path that merely CONTAINS .pdf", _ok is True,
      f"`$` anchors to the end; without it this would be a silent over-block; reason={_why!r}")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G2 fail direction — open on 'cannot read', closed on 'refused'")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
for fx, label, want in [("allow", "Allow: /", True),
                        ("disallow_all", "Disallow: / (explicit)", False),
                        ("notfound", "404", True),
                        ("servererror", "503", True),
                        ("malformed", "unparseable garbage", True),
                        ("empty", "zero-byte robots.txt", True),
                        ("softfour", "200 + HTML body (soft-404)", True)]:
    _ok, _why = allowed(fx)
    check(f"G2 {label} → {'ALLOW' if want else 'REFUSE'}", _ok is want, f"reason={_why!r}")

_ok, _why = allowed("timeout", timeout=0.4)
check("G2 timeout → ALLOW (a courtesy protocol must not become an outage)", _ok is True,
      f"reason={_why!r}")

_ok, _why = allowed("disallow_path", "/admin/users")
check("G2 a disallowed PATH is refused", _ok is False, f"reason={_why!r}")
_ok, _why = allowed("disallow_path", "/public/ok")
check("G2 …and a sibling path on the same host is not", _ok is True, f"reason={_why!r}")

_ok, _why = allowed("bom_crlf", "/secret")
check("G2 BOM + CRLF robots.txt still parses (the real-world shape)", _ok is False, f"{_why!r}")
_ok, _why = allowed("bom_crlf", "/fine")
check("G2 …and does not over-block", _ok is True, f"{_why!r}")

_ok, _why = allowed("redirect", "/page")
check("G2 a 30x to another host's robots.txt is followed", _ok is True, f"reason={_why!r}")

# THE UA SUBTLETY, measured: Entry.applies_to does useragent.split('/')[0].lower(), so a browser UA
# collapses to the single token "mozilla" and a `User-agent: VernaisBot` rule would NOT apply to it.
# We check the bot token TOO and take the most restrictive answer.
check("G1/G2 stdlib alone would MISS a rule naming our bot when we send a browser UA",
      _stdlib("User-agent: VernaisBot\nDisallow: /\n", CHROME, "https://x.test/a") is True,
      "the gap this dual-token check exists to close")
_ok, _why = allowed("bot_named")
check("G2 …we honour a rule that names us even while sending a browser UA", _ok is False,
      f"reason={_why!r}")
_ok, _why = allowed("bot_named", ua="")
check("G2 …and with no UA at all (before the browser starts)", _ok is False, f"reason={_why!r}")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G3 the reasons are distinguishable (C10)")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
_r = {fx: allowed(fx)[1] for fx in ("allow", "notfound", "servererror", "malformed", "empty")}
_r["timeout"] = allowed("timeout", timeout=0.4)[1]
# FIVE categories, not six rows: `empty` and `malformed` legitimately share one ("the file we read
# contained no rules"), because that is the same fact about both and inventing a distinction between
# them would be worse than sharing one. The property C10 actually demands is that the CATEGORIES are
# distinguishable — permitted-by-a-rule / no-rules-in-the-file / 404 / 5xx / could-not-fetch.
check("G3 six allow-paths collapse to exactly FIVE distinct reasons",
      len(set(_r.values())) == 5 and _r["empty"] == _r["malformed"], str(_r))
check("G3 a permitted fetch says so", "permitted" in _r["allow"].lower(), _r["allow"])
check("G3 a 404 names the status", "404" in _r["notfound"], _r["notfound"])
check("G3 a 5xx is labelled fail-open, not permission", "failing open" in _r["servererror"],
      _r["servererror"])
# "we read the rules and they permit" vs "the file we read had no rules in it" are different facts.
# An empty and a garbage robots.txt both parse to nothing and both mean ALLOW — but saying
# "permitted by robots.txt" about a file that contained no rules invites over-trust in it (C10).
check("G3 an EMPTY robots.txt does not claim to have permitted anything",
      "no rules" in _r["empty"], _r["empty"])
check("G3 …nor does an unparseable one", "no rules" in _r["malformed"], _r["malformed"])
check("G3 …and neither is confused with a real Allow", _r["allow"] != _r["empty"], "")
os.environ["SCRAPER_ROBOTS"] = "0"
import importlib                                                       # noqa: E402
_P0 = importlib.reload(P)
check("G3 master knob off → (True, 'disabled')", _P0.robots_allowed(U("disallow_all"), CHROME)
      == (True, "disabled"), "an off switch must be legible in the reason, not silent")
check("G3 …and crawl_delay is None when off", _P0.crawl_delay(U("crawl_delay_int")) is None)
os.environ.pop("SCRAPER_ROBOTS", None)
P = importlib.reload(P)

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G4 the wiring: order, contract, and no blocked event loop (AST — C11)")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
with open(SCRAPER_PATH, "r", encoding="utf-8") as fh:
    _SRC = fh.read()
_AST = ast.parse(_SRC)
def _fn(name):
    return next((n for n in ast.walk(_AST)
                 if isinstance(n, (ast.AsyncFunctionDef, ast.FunctionDef)) and n.name == name), None)


# ⚠️ THE OWNER IS RESOLVED FROM THE CODE, NOT HARDCODED. The robots logic was extracted into a
# shared helper so that scrape() and bypass_and_extract() cannot drift apart — a defect that had
# already recurred four times and which tools/verify_tier_parity.py now gates. A check keyed to the
# literal name "scrape" went RED on that refactor with the code entirely correct, which is the
# stale-instrument failure CLAUDE.md §0ca records twice. So find whoever calls robots_allowed, then
# assert the properties that actually matter — about the owner, AND about every entry point that
# delegates to it. This is STRICTER than the original: it now covers the bypass path too, which the
# name-keyed version never looked at.
_owner = next((f for f in ast.walk(_AST)
               if isinstance(f, (ast.AsyncFunctionDef, ast.FunctionDef))
               and any(isinstance(n, ast.Attribute) and n.attr == "robots_allowed"
                       for n in ast.walk(f))), None)
check("G4 something calls scraper_policy.robots_allowed", _owner is not None,
      "a policy module nothing consults is a compliance claim with no enforcement")
if _owner is not None:
    print(f"      robots gate owner: {_owner.name}()")

ENTRIES = ("scrape", "bypass_and_extract")

if _owner is not None:
    # ── THE OWNER'S OWN CONTRACT ────────────────────────────────────────────────────────────────
    _raises = [n for n in ast.walk(_owner) if isinstance(n, ast.Raise)]
    check("G4 the gate never raises (a disallowed URL is a normal outcome, not an error)",
          not _raises)

    _sleeps = [n for n in ast.walk(_owner)
               if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
               and n.func.attr == "sleep"]
    _mods = {n.func.value.id for n in _sleeps if isinstance(n.func.value, ast.Name)}
    check("G4 the Crawl-delay wait uses asyncio.sleep", _mods == {"asyncio"} or not _sleeps,
          f"modules={_mods or 'none'} — time.sleep here stalls every other in-flight page")
    check("G4 …and it is awaited",
          not _sleeps or any(isinstance(a, ast.Await) and a.value in _sleeps
                             for a in ast.walk(_owner)))
    check("G4 the wait is the CAPPED/owed value, not the raw Crawl-delay",
          any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
              and n.func.attr == "crawl_delay_wait" for n in ast.walk(_owner)),
          "capped_crawl_delay/crawl_delay_wait clamp a hostile `Crawl-delay: 3600`")

    # ── EVERY ENTRY POINT MUST GO THROUGH IT, AT THE RIGHT PLACE ────────────────────────────────
    for _en in ENTRIES:
        _f = _fn(_en)
        check(f"G4 ai_web_scraper.{_en} exists", _f is not None)
        if _f is None:
            continue

        def _idx(pred, fn=_f):
            for i, st in enumerate(fn.body):
                for sub in ast.walk(st):
                    if pred(sub):
                        return i
            return None

        _i_rob = _idx(lambda n: isinstance(n, ast.Call)
                      and getattr(n.func, "id", None) == _owner.name)
        _i_pin = _idx(lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                      and n.func.id == "_ssrf_pin")
        # ⚠️ Match the ATTRIBUTE, not a Call, for anything handed to the thread pool: the cheap tier
        # is `_to_thread(_clearance.fetch, url)`, so it never appears as `Call.func`. An earlier
        # version of this check looked for a Call and reported "not called" about a call that was
        # right there. Assert the thing, not a shape you assumed it would have.
        _i_cheap = _idx(lambda n: isinstance(n, ast.Attribute) and n.attr == "have")
        _i_drv = _idx(lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                      and n.func.id == "_get_driver")

        check(f"G4 {_en}() gates on {_owner.name}()", _i_rob is not None,
              "a fetch path that skips the gate honours robots.txt right up until it matters")
        check(f"G4 {_en}: …AFTER _ssrf_pin",
              _i_pin is not None and _i_rob is not None and _i_pin < _i_rob,
              f"pin@{_i_pin} robots@{_i_rob} — the robots fetch inherits that gate, it does not re-run it")
        if _i_cheap is not None:      # only scrape() has a cheap tier
            check(f"G4 {_en}: …BEFORE the P6 cheap tier", _i_rob is not None and _i_rob < _i_cheap,
                  f"robots@{_i_rob} cheap@{_i_cheap} — below it, a cleared domain skips robots entirely")
        check(f"G4 {_en}: …BEFORE the browser",
              _i_drv is not None and _i_rob is not None and _i_rob < _i_drv,
              f"robots@{_i_rob} driver@{_i_drv}")

        # A refusal must RETURN — using that caller's OWN existing skipped-page shape — never raise.
        _rob_stmt = _f.body[_i_rob] if _i_rob is not None else None
        _rets = [n for n in ast.walk(_rob_stmt)] if _rob_stmt is not None else []
        _rets = [n for n in _rets if isinstance(n, ast.Return)]
        _rzs = [n for n in ast.walk(_rob_stmt) if isinstance(n, ast.Raise)] if _rob_stmt else []
        check(f"G4 {_en}: a robots refusal RETURNS", len(_rets) >= 1)
        check(f"G4 {_en}: …and never raises", not _rzs,
              "an exception here would turn a normal skip into a failed page")

# Every _policy use is guarded, exactly as G36 requires of _exhaust.
_unguarded = []
for n in ast.walk(_AST):
    if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "_policy":
        _unguarded.append(n.lineno)
_guard_lines = set()
for n in ast.walk(_AST):
    if isinstance(n, ast.If):
        for sub in ast.walk(n.test):
            if isinstance(sub, ast.Name) and sub.id == "_policy":
                for st in n.body:
                    for x in ast.walk(st):
                        _guard_lines.add(getattr(x, "lineno", -1))

# ⚠️ AN EARLY RETURN IS ALSO A GUARD, and refusing to see one is how a check demands a WORSE shape.
# `_robots_gate` opens with `if _policy is None: return True`, which protects every statement after
# it exactly as well as wrapping the whole body in `if _policy is not None:` — and reads better. A
# check that only recognises the block form would have pushed the code into needless nesting to
# satisfy the instrument. So: a function whose FIRST statement is an `if _policy is None` that
# unconditionally returns guards that entire function body.
for _f in ast.walk(_AST):
    if not isinstance(_f, (ast.AsyncFunctionDef, ast.FunctionDef)) or not _f.body:
        continue
    # Skip a leading docstring — it is body[0], so the guard is body[1]. (The first version of this
    # recogniser read body[0] blindly, matched nothing, and reported a correctly-guarded function as
    # unguarded: a checker bug wearing the costume of a code defect.)
    _stmts = _f.body
    if (_stmts and isinstance(_stmts[0], ast.Expr)
            and isinstance(_stmts[0].value, ast.Constant) and isinstance(_stmts[0].value.value, str)):
        _stmts = _stmts[1:]
    if not _stmts:
        continue
    _head = _stmts[0]
    if (isinstance(_head, ast.If)
            and any(isinstance(s, ast.Name) and s.id == "_policy" for s in ast.walk(_head.test))
            and any(isinstance(s, ast.Constant) and s.value is None for s in ast.walk(_head.test))
            and _head.body and all(isinstance(s, ast.Return) for s in _head.body)):
        for x in ast.walk(_f):
            _guard_lines.add(getattr(x, "lineno", -1))

_bad = [ln for ln in _unguarded if ln not in _guard_lines]
check("G4 every `_policy.` use sits under an `is not None` guard", not _bad, f"unguarded at {_bad}")

# ⚠️ THIS INVENTORY WAS ITSELF STALE, AND IT IS FIXED HERE RATHER THAN DELETED. It grepped
# `bypass_and_extract` for a call to `robots_allowed` and printed "NO ← open gap" when it found
# none — but the robots logic had since been extracted into the shared `_robots_gate`, which the
# G4 loop directly above had just PROVEN both entry points call. So the gate asserted compliance
# and reported a compliance gap, in the same run, about the same code. That is the defect class
# this whole file exists to catch (a confident wrong statement), committed by the instrument, and
# it is the second time in this gate that keying on a hardcoded NAME rather than resolving the
# owner from the code produced a false report. Resolve, then look for either spelling.
_byp = next((n for n in ast.walk(_AST)
             if isinstance(n, ast.AsyncFunctionDef) and n.name == "bypass_and_extract"), None)
_byp_names = {c.func.attr if isinstance(c.func, ast.Attribute) else getattr(c.func, "id", "")
              for c in ast.walk(_byp) if isinstance(c, ast.Call)} if _byp else set()
_byp_attrs = {a.attr for a in ast.walk(_byp) if isinstance(a, ast.Attribute)} if _byp else set()
_byp_gates = bool({"robots_allowed", _owner.name if _owner else "\0"} & (_byp_names | _byp_attrs))
check("G4 bypass_and_extract (the CAPTCHA path) consults robots.txt too", _byp_gates,
      "'we honour robots.txt except on the pages that happened to be challenged' is a compliance "
      "claim that is false on a subset — and §0ca records this exact shape twice already "
      "(extract_schema, then exhaust, each silently missing the bypass path)")
print(f"      INVENTORY — bypass_and_extract robots gate: "
      f"{'via ' + _owner.name + '()' if _byp_gates and _owner else 'NONE'}"
      f"  (routes through scrape(): {'yes' if 'scrape' in _byp_names else 'no — it navigates itself'})")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G5 the tolerant import really degrades (executed, not read)")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
_imp = None
for n in _AST.body:
    if isinstance(n, ast.Try) and any(
            isinstance(s, ast.Import) and any(a.name == "scraper_policy" for a in s.names)
            for s in n.body):
        _imp = n
check("G5 the import is inside a try/except", _imp is not None)
if _imp is not None:
    _mod = ast.Module(body=[_imp], type_ignores=[])
    ast.fix_missing_locations(_mod)
    _ns = {"print": lambda *a, **k: None}
    _real_import = __builtins__["__import__"] if isinstance(__builtins__, dict) else __builtins__.__import__

    def _blocked(name, *a, **k):
        if name == "scraper_policy":
            raise ImportError("simulated: not deployed on this box")
        return _real_import(name, *a, **k)

    _bi = dict(__builtins__) if isinstance(__builtins__, dict) else dict(vars(__builtins__))
    _bi["__import__"] = _blocked
    _ns["__builtins__"] = _bi
    try:
        exec(compile(_mod, "<g5>", "exec"), _ns)
        check("G5 an unimportable scraper_policy does NOT raise", True)
        check("G5 …and leaves _policy = None (so every use short-circuits)",
              _ns.get("_policy", "MISSING") is None, f"got {_ns.get('_policy', 'MISSING')!r}")
    except Exception as e:                                             # noqa: BLE001
        check("G5 an unimportable scraper_policy does NOT raise", False, f"{type(e).__name__}: {e}")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G6 cache, TTL, pacing, bounds")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
P.reset()
with _FETCH_LOCK:
    FETCHES.clear()
for _ in range(5):
    P.robots_allowed(U("allow", "/a"), CHROME)
check("G6 one fetch per origin per TTL", FETCHES.get("allow") == 1, f"fetches={FETCHES.get('allow')}")

# ORIGIN, not registrable domain. Two hosts under one domain are two robots files.
P.reset()
with _FETCH_LOCK:
    FETCHES.clear()
_a, _ = P.robots_allowed(U("allow"), CHROME)
_b, _ = P.robots_allowed(U("disallow_all"), CHROME)
check("G6 sibling hosts get their OWN robots.txt (origin-keyed, not domain-keyed)",
      _a is True and _b is False,
      "keying on the registrable domain would apply one host's rules to a host that never "
      "published them")
check("G6 …and both were really fetched", FETCHES.get("allow") == 1 and FETCHES.get("disallow_all") == 1,
      str(dict(FETCHES)))

# TTL expiry re-fetches.
os.environ["SCRAPER_ROBOTS_TTL"] = "0"
_Pt = importlib.reload(P)
with _FETCH_LOCK:
    FETCHES.clear()
_Pt.robots_allowed(U("allow"), CHROME)
_Pt.robots_allowed(U("allow"), CHROME)
check("G6 an expired TTL re-fetches", FETCHES.get("allow") == 2, f"fetches={FETCHES.get('allow')}")
os.environ.pop("SCRAPER_ROBOTS_TTL", None)
P = importlib.reload(P)

# Pacing: a gap BETWEEN requests, not a toll on each.
P.reset()
P.robots_allowed(U("crawl_delay_int"), CHROME)
_w1 = P.crawl_delay_wait(U("crawl_delay_int"))
_w2 = P.crawl_delay_wait(U("crawl_delay_int"))
check("G6 the FIRST page of a host waits 0s", _w1 == 0.0, f"got {_w1}")
check("G6 …and the next one owes the delay", 1.5 <= _w2 <= 2.0, f"got {_w2}")
P.reset()
P.robots_allowed(U("allow"), CHROME)
check("G6 no Crawl-delay → nothing owed", P.crawl_delay_wait(U("allow")) == 0.0)

# The cap.
os.environ["SCRAPER_ROBOTS_MAX_DELAY"] = "3"
_Pc = importlib.reload(P)
_Pc.reset()
_Pc.robots_allowed(U("bot_named_delay"), CHROME)
check("G6 crawl_delay is the RAW request", _Pc.crawl_delay(U("bot_named_delay")) == 4.0,
      f"got {_Pc.crawl_delay(U('bot_named_delay'))!r}")
check("G6 …and capped_crawl_delay clamps it", _Pc.capped_crawl_delay(U("bot_named_delay")) == 3.0,
      f"got {_Pc.capped_crawl_delay(U('bot_named_delay'))!r} — one hostile robots.txt must not "
      f"stall a run")
check("G6 a rule NAMING us outranks the `*` value", _Pc.crawl_delay(U("bot_named_delay")) == 4.0,
      "mirrors stdlib precedence: entries first, default_entry last")
os.environ.pop("SCRAPER_ROBOTS_MAX_DELAY", None)
P = importlib.reload(P)

# Oversize: bounded AND audible.
P.reset()
_ok, _why = P.robots_allowed(U("oversize"), CHROME)
check("G6 an oversize robots.txt is still served", _ok is True, f"reason={_why!r}")
check("G6 …the truncation is REPORTED, never silent (§0h)", "truncated" in _why.lower(), _why)
_st = P.stats()
check("G6 stats() returns a copy, not the live entries",
      isinstance(_st, dict) and "entries" in _st and bool(_st["entries"])
      and not ({"groups", "parser"} & set(next(iter(_st["entries"].values())))),
      "handing out the live parsed groups lets a consumer corrupt the cache — the llm_ledger "
      "lesson. Asserted non-vacuously: entries must be NON-EMPTY, or 'no leaked key' is true of "
      "nothing at all")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G7 UA identification is OFF by default, and idempotent when on")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
check("G7 identify_enabled() is False by default", P.identify_enabled() is False,
      "appending a token changes the UA STRING while Sec-CH-UA still says plain Chrome — the "
      "exact mismatch C14 exists to prevent, and it breaks P6's byte-identical-UA contract")
check("G7 …so user_agent() is a no-op", P.user_agent(CHROME) == CHROME)
os.environ["SCRAPER_UA_IDENTIFY"] = "1"
os.environ["SCRAPER_UA_CONTACT"] = "https://example.com/bot"
_Pi = importlib.reload(P)
_ua = _Pi.user_agent(CHROME)
check("G7 on → the token is appended", _ua.startswith(CHROME) and _ua != CHROME, _ua)
check("G7 …naming the bot", "VernaisBot/1.0" in _ua, _ua)
check("G7 …and a contact URL", "https://example.com/bot" in _ua, _ua)
check("G7 …idempotent (never appended twice)", _Pi.user_agent(_ua) == _ua, _Pi.user_agent(_ua))
check("G7 …and identify_enabled() agrees", _Pi.identify_enabled() is True)
check("G7 an empty base UA still yields a token", _Pi.user_agent("").startswith("(+VernaisBot"),
      _Pi.user_agent(""))
os.environ.pop("SCRAPER_UA_IDENTIFY", None)
os.environ.pop("SCRAPER_UA_CONTACT", None)
P = importlib.reload(P)

# ⚠️ The one thing this gate CANNOT prove: that turning it on is safe. It is not — the client hints
# would have to move in the same change. Asserted as a documented requirement instead.
with open(POLICY_PATH, "r", encoding="utf-8") as fh:
    _POL = fh.read()
_ua_doc = ast.get_docstring(next(n for n in ast.walk(ast.parse(_POL))
                                 if isinstance(n, ast.FunctionDef) and n.name == "user_agent")) or ""
check("G7 user_agent() documents that enabling it REQUIRES the client-hints change",
      "_apply_identity" in _ua_doc and "userAgentMetadata" in _ua_doc,
      "a flag whose danger lives only in a commit message is a trap")
check("G7 …and that it breaks the clearance contract", "clearance" in _ua_doc.lower(), "")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G8 the retention policy is data, and its claims are structurally true")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
_rp_ = P.retention_policy()
check("G8 retention_policy() returns a dict", isinstance(_rp_, dict))
for k in ("retention_days", "contact", "lawful_basis", "collects", "does_not_collect",
          "minimisation", "removal", "robots_honoured", "identifies_itself"):
    check(f"G8 …carries {k}", k in _rp_)
check("G8 retention_days is an int", isinstance(_rp_.get("retention_days"), int))
os.environ["SCRAPER_RETENTION_DAYS"] = "30"
check("G8 …driven by the knob", importlib.reload(P).retention_policy()["retention_days"] == 30)
os.environ.pop("SCRAPER_RETENTION_DAYS", None)
P = importlib.reload(P)
check("G8 it does no I/O (pure data)",
      not any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
              and n.func.attr in ("get", "post", "open", "read")
              for n in ast.walk(next(n for n in ast.walk(ast.parse(_POL))
                                     if isinstance(n, ast.FunctionDef)
                                     and n.name == "retention_policy"))))
check("G8 `identifies_itself` reports the REAL flag, not an aspiration",
      _rp_["identifies_itself"] is P.identify_enabled())
check("G8 `robots_honoured` likewise", _rp_["robots_honoured"] is P.ROBOTS_ENABLED)
check("G8 the removal route names the TTL a Disallow takes effect within",
      str(int(P.ROBOTS_TTL_SEC)) in _rp_["removal"], _rp_["removal"])

check("G8 docs/SCRAPER_COMPLIANCE.md exists",
      os.path.isfile(os.path.join(REPO, "docs", "SCRAPER_COMPLIANCE.md")))
_doc = ""
if os.path.isfile(os.path.join(REPO, "docs", "SCRAPER_COMPLIANCE.md")):
    with open(os.path.join(REPO, "docs", "SCRAPER_COMPLIANCE.md"), encoding="utf-8") as fh:
        _doc = fh.read()
for _needle, _label in [("not consent", "says robots compliance is NOT consent"),
                        ("challenge", "admits we bypass bot challenges"),
                        ("login", "states we do not scrape behind logins"),
                        ("legitimate interest", "names the lawful basis")]:
    check(f"G8 the doc {_label}", _needle.lower() in _doc.lower())

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G9 the wired block, EXECUTED (not merely the right shape)")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# G4 proves the call sits in the right place and has the right shape. It cannot prove the block DOES
# the right thing — an AST cannot tell you that a refusal really returns None, or that the sleep
# receives the capped value rather than the raw one. `ai_web_scraper` cannot be imported to find out
# (C3: its module body sys.exit(1)s without selenium_driverless, and scrape() needs a browser), so
# the block is LIFTED into a synthetic async function and run against the real scraper_policy and the
# real fixture servers, with only the browser-side collaborators stubbed. Same technique
# verify_scraper uses for clean_ua/ua_brands, for the same reason: a re-implementation would only
# ever prove the re-implementation correct.
import asyncio                                                          # noqa: E402


class _FakeAsyncio:
    """Records what the block asked to sleep for, instead of actually sleeping."""

    def __init__(self):
        self.slept = []

    async def sleep(self, n):
        self.slept.append(n)


async def _to_thread_stub(fn, *a, **kw):
    return fn(*a, **kw)


class _Log:
    def __init__(self):
        self.lines = []

    def info(self, m):
        self.lines.append(str(m))

    warning = error = info


def _gate_body():
    """The statements of the shared robots gate, minus its docstring.

    ⚠️ WE LIFT THE SHARED FUNCTION, NOT THE CALLER'S IF-STATEMENT. The gate was extracted into
    `_robots_gate` so scrape() and bypass_and_extract() cannot drift; lifting the caller's
    `if not await _robots_gate(url): return …` executes a name that is not in this namespace and
    dies with NameError. Lifting the OWNER is also strictly better: it runs the exact code BOTH
    entry points run, rather than one caller's wrapper. The caller-side refusal contract (returns,
    never raises, right position) is asserted by G4 above.
    """
    b = list(_owner.body)
    if b and isinstance(b[0], ast.Expr) and isinstance(b[0].value, ast.Constant) \
            and isinstance(b[0].value.value, str):
        b = b[1:]
    return b


_DEFAULT_POLICY = object()   # NOT None — None is a VALUE under test (the tolerant-import case)


def _run_wired(url, ua=CHROME, policy=_DEFAULT_POLICY, booked=None):
    """Execute the real shared robots gate for `url`. Returns (result, slept, log_lines).

    result is False when the gate refused, True when it allowed the fetch to proceed — the gate's
    own boolean contract. (It used to be None / 'FELL-THROUGH' when this lifted scrape()'s wrapper.)

    ⚠️ `record_robots_refusal` MUST BE IN THE NAMESPACE (N1). The gate now books the refusal at the
    one place a refusal is DECIDED, so that both `scrape()` and `bypass_and_extract()` are covered
    by construction — the repeated "a capability added to one caller and not the other" defect the
    gate's own docstring warns about. A missing name here is a NameError out of `exec` that kills
    this module before its tally, which reads to `run_all_gates` as "no tally, exit=1" rather than
    as a named check. `booked` collects the urls it books, so the counting is ASSERTED and not
    merely tolerated.
    """
    from urllib.parse import urlparse as _up
    fake = _FakeAsyncio()
    log_ = _Log()
    fn = ast.AsyncFunctionDef(
        name="_wired",
        args=ast.arguments(posonlyargs=[], args=[ast.arg(arg="url")], kwonlyargs=[],
                           kw_defaults=[], defaults=[]),
        body=_gate_body(),
        decorator_list=[], returns=None, type_params=[])
    mod = ast.Module(body=[fn], type_ignores=[])
    ast.fix_missing_locations(mod)
    _booked = booked if booked is not None else []
    ns = {"_policy": (P if policy is _DEFAULT_POLICY else policy), "_to_thread": _to_thread_stub,
          "log": log_, "asyncio": fake, "urlparse": _up, "current_user_agent": lambda: ua,
          "record_robots_refusal": _booked.append}
    exec(compile(mod, "<wired>", "exec"), ns)
    return asyncio.run(ns["_wired"](url)), fake.slept, log_.lines


check("G9 the shared gate was found and can be lifted", _owner is not None and bool(_gate_body()),
      "with no owner every check below would silently not run — a vacuous skip is not a pass")

if _owner is not None:
    P.reset()
    _booked9 = []
    _res, _slept, _lines = _run_wired(U("disallow_all"), booked=_booked9)
    check("G9 a DISALLOWED url makes the gate return False", _res is False, f"got {_res!r}")
    check("G9 …and says why, at info level, naming the url", any("robots" in ln for ln in _lines),
          str(_lines))
    check("G9 …and does not sleep on a refusal", _slept == [], str(_slept))
    # ── N1: A REFUSAL IS COMPLIANCE, AND COMPLIANCE HAS TO BE SHOWABLE ────────────────────────────
    # The refusal used to reach `mark_failed(root_url, root_domain)` on the DEFAULT reason
    # "fetch_failed", so a site we politely declined to crawl was byte-indistinguishable from one
    # that timed out — and nothing counted refusals anywhere in the tree. Booking it INSIDE the
    # shared gate is what makes both call sites covered by construction.
    check("G9 N1: the refusal is BOOKED, not merely logged", _booked9 == [U("disallow_all")],
          f"booked {_booked9!r}")
    _booked9b = []
    _res9b, _, _ = _run_wired(U("allow"), booked=_booked9b)
    check("G9 N1: …and an ALLOWED url books nothing (non-vacuous)",
          _res9b is True and _booked9b == [], f"res={_res9b!r} booked={_booked9b!r}")

    P.reset()
    _res, _slept, _ = _run_wired(U("allow"))
    check("G9 an ALLOWED url makes the gate return True", _res is True, f"got {_res!r}")

    P.reset()
    _r1, _s1, _ = _run_wired(U("crawl_delay_int", "/one"))
    _r2, _s2, _ = _run_wired(U("crawl_delay_int", "/two"))
    check("G9 the FIRST page of a Crawl-delay host does not sleep", _s1 == [], f"slept {_s1}")
    check("G9 …the SECOND one does", len(_s2) == 1 and 1.0 < _s2[0] <= 2.0, f"slept {_s2}")
    check("G9 …and both still fetched", _r1 is True and _r2 is True, f"{_r1!r} {_r2!r}")

    # The cap, end to end through the wired block: a hostile Crawl-delay must not stall a run.
    os.environ["SCRAPER_ROBOTS_MAX_DELAY"] = "1"
    _Pw = importlib.reload(P)
    globals()["P"] = _Pw
    _Pw.reset()
    _run_wired(U("bot_named_delay", "/one"))            # bot_named_delay asks for 4s
    _, _s3, _ = _run_wired(U("bot_named_delay", "/two"))
    check("G9 a 4s Crawl-delay is CAPPED before it reaches asyncio.sleep",
          len(_s3) == 1 and _s3[0] <= 1.0, f"slept {_s3} — uncapped this would be 4.0")
    os.environ.pop("SCRAPER_ROBOTS_MAX_DELAY", None)
    P = importlib.reload(P)

    # And with the module absent, the gate must be inert — the tolerant-import contract at RUNTIME.
    # It must ALLOW (return True): a box that could not import scraper_policy has to keep scraping
    # exactly as it did before robots existed, not refuse every page.
    _res_none, _slept_none, _ = _run_wired(U("disallow_all"), policy=None)
    check("G9 with _policy = None the gate is INERT (today's behaviour, no crash)",
          _res_none is True and _slept_none == [],
          f"got {_res_none!r} slept={_slept_none} — the tolerant import proven at RUNTIME, "
          f"not just at import time")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G10 D1 — a blank line after `User-agent:` must not discard the file")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# THE INSTRUMENT IS PROVEN BEFORE THE FIX IS. Each shape is run through the STDLIB first to show it
# really does lose every rule (so this is a demonstrated defect, not an asserted one), and then
# through us to show the rule is obeyed. A gate that only showed the second half would be green on a
# parser that never had the bug — and equally green on one that blocks everything, which is why each
# shape also carries a path that must still be ALLOWED.
_D1 = [
    ("MDN shape: Sitemap + blank line before the first rule",
     "User-agent: *\nSitemap: https://x.test/s.xml\n\nDisallow: /api/\n", "/api/v1", "/docs/web"),
    ("blank line, then a comment, then the rule",
     "User-agent: *\n\n# be nice\nDisallow: /api/\n", "/api/v1", "/docs/web"),
    ("two consecutive blank lines",
     "User-agent: *\n\n\nDisallow: /api/\n", "/api/v1", "/docs/web"),
    ("CRLF form",
     "User-agent: *\r\n\r\nDisallow: /api/\r\n", "/api/v1", "/docs/web"),
    ("blank line inside a multi-agent group",
     "User-agent: VernaisBot\nUser-agent: *\n\nDisallow: /api/\n", "/api/v1", "/docs/web"),
]


def _ours_one(text, ua, path):
    """Our verdict for ONE identity — the apples-to-apples counterpart of stdlib's can_fetch."""
    g = P._select(P._parse_robots(text), P._agent_token(ua))
    return True if g is None else P._decide(g, path)[0]


for _label, _txt, _blocked, _open in _D1:
    check(f"G10 stdlib LOSES the file — {_label}",
          _stdlib(_txt, CHROME, f"https://x.test{_blocked}") is True,
          "the defect, demonstrated: a disallowed path reads as permitted")
    check(f"G10 …we obey it — {_label}", _ours_one(_txt, CHROME, _blocked) is False)
    check(f"G10 …without over-blocking — {_label}", _ours_one(_txt, CHROME, _open) is True,
          "'refuse everything' would satisfy the check above; this is what stops it")

# End to end, over HTTP, through the real fetch+cache+verdict path — not just the parser.
_ok, _why = allowed("blank_after_ua", "/api/v1/whoami")
check("G10 E2E: the MDN-shaped fixture refuses its disallowed path", _ok is False, f"{_why!r}")
check("G10 …and the reason quotes the rule that did it", "Disallow: /api/" in _why, _why)
_ok, _why = allowed("blank_after_ua", "/admin")
check("G10 …the second rule in the same discarded group is obeyed too", _ok is False, f"{_why!r}")
_ok, _why = allowed("blank_after_ua", "/docs/Web/HTML")
check("G10 …and a sibling path is still allowed", _ok is True, f"{_why!r}")

_ok, _why = allowed("blank_crlf_bom", "/secret")
check("G10 E2E: BOM + CRLF + blank line + comment still yields the rule", _ok is False, f"{_why!r}")
_ok, _why = allowed("blank_crlf_bom", "/fine")
check("G10 …and does not over-block", _ok is True, f"{_why!r}")

# ⚠️ THE REASON STRING IS HALF THE DEFECT. The old code answered this exact file with
# "robots.txt contains no rules" — asserting ABSENCE about a file whose rules it had thrown away.
# A wrong verdict with a confident explanation is worse than an error.
_ok, _why = allowed("blank_after_ua", "/docs/Web/HTML")
check("G10 a file WITH rules never reports 'contains no rules'", "no rules" not in _why.lower(),
      f"reason={_why!r}")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G11 the real-world shapes, and a differential against stdlib where they must agree")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# COMMENTS mid-block — inline on the agent line, full-line, and indented.
_ok, _why = allowed("comment_block", "/admin/secret")
check("G11 comments: the rule after a full-line comment is obeyed", _ok is False, f"{_why!r}")
_ok, _why = allowed("comment_block", "/admin/public/faq")
check("G11 comments: an Allow after an indented comment is honoured", _ok is True, f"{_why!r}")
_ok, _why = allowed("comment_block", "/index.html")
check("G11 comments: an inline comment on the `User-agent: *` line does not break the group",
      _ok is True, f"{_why!r}")

# ALLOW OVERRIDING DISALLOW — the longest-match rule, which stdlib cannot express at all.
check("G11 stdlib cannot honour an Allow exception (first match in FILE ORDER wins)",
      _stdlib("User-agent: *\nDisallow: /docs/\nAllow: /docs/public/\n",
              CHROME, "https://x.test/docs/public/a") is False,
      "the site wrote an explicit exception and stdlib refuses anyway")
_ok, _why = allowed("allow_override", "/docs/public/a")
check("G11 …we honour it (longest match wins — RFC 9309 §2.2.2)", _ok is True, f"{_why!r}")
_ok, _why = allowed("allow_override", "/docs/private/a")
check("G11 …and the broad Disallow still applies elsewhere", _ok is False, f"{_why!r}")
# A TIE must go to Allow, and it must not depend on the order the rules were written in.
for _order, _t in (("Disallow first", "User-agent: *\nDisallow: /x\nAllow: /x\n"),
                   ("Allow first", "User-agent: *\nAllow: /x\nDisallow: /x\n")):
    check(f"G11 an equal-length tie goes to Allow ({_order})",
          _ours_one(_t, CHROME, "/x/y") is True, "order-independent by construction")

# MULTIPLE USER-AGENT GROUPS — we must obey ours and must NOT inherit another crawler's.
_ok, _why = allowed("multi_group", "/private/x")
check("G11 multi-group: the `*` group applies to us", _ok is False, f"{_why!r}")
_ok, _why = allowed("multi_group", "/nogoogle/x")
check("G11 multi-group: Googlebot's rule is NOT applied to us", _ok is True,
      f"over-applying another crawler's rules is a self-inflicted outage; reason={_why!r}")
_ok, _why = allowed("multi_group", "/nobing/x")
check("G11 multi-group: …nor Bingbot's", _ok is True, f"{_why!r}")

# A NAMED GROUP FOLLOWED BY `*`.
_ok, _why = allowed("named_then_star", "/bot-only/x")
check("G11 named-then-star: the group naming us is honoured", _ok is False, f"{_why!r}")
check("G11 …attributed to the bot token, not the browser", "vernaisbot" in _why.lower(), _why)
_ok, _why = allowed("named_then_star", "/everyone/x")
check("G11 named-then-star: the `*` group still binds our browser identity", _ok is False,
      f"the documented cost of evaluating BOTH identities and taking the most restrictive; "
      f"reason={_why!r}")
_ok, _why = allowed("named_then_star", "/fine")
check("G11 …and a path neither group names is allowed", _ok is True, f"{_why!r}")
# Precedence, measured where it is UNCONFOUNDED by the dual identity: bot_named_delay asks 4s of us
# and 1s of `*`, so the named group winning is visible as a number.
P.reset()
P.robots_allowed(U("bot_named_delay"), CHROME)
check("G11 a group naming us OUTRANKS the catch-all (RFC 9309 §2.2.1 specificity)",
      P.crawl_delay(U("bot_named_delay")) == 4.0,
      f"got {P.crawl_delay(U('bot_named_delay'))!r} — 1.0 would mean `*` had overruled our own group")

# SITEMAP / HOST / CONTENT-SIGNAL BETWEEN RULES — unknown directives must not split or end a group.
_ok, _why = allowed("sitemap_between", "/a/x")
check("G11 a rule BEFORE an interleaved Sitemap is obeyed", _ok is False, f"{_why!r}")
_ok, _why = allowed("sitemap_between", "/b/x")
check("G11 …and the rule AFTER it, past Host: and Content-signal:, too", _ok is False, f"{_why!r}")
_ok, _why = allowed("sitemap_between", "/c/x")
check("G11 …and an unnamed path is allowed", _ok is True, f"{_why!r}")

# RULES THAT EXIST BUT DO NOT ADDRESS US — a third fact, previously rendered as "permitted".
_ok, _why = allowed("other_agents_only", "/anything")
check("G11 a file whose rules name only OTHER crawlers permits us", _ok is True, f"{_why!r}")
check("G11 …and says so, rather than claiming a rule permitted it",
      "none addressed to us" in _why, f"C10: 'permitted by robots.txt' would overstate what we read; "
      f"reason={_why!r}")
check("G11 …and is not confused with an empty file", "no rules" not in _why.lower(), _why)

# A `User-agent:` LINE WITH NOTHING UNDER IT is not rules.
_ok, _why = allowed("ua_only", "/x")
check("G11 a bare `User-agent: *` with no directives reports NO RULES", _ok is True and
      "no rules" in _why.lower(), f"reason={_why!r}")

# NON-ASCII paths: rule and request path are normalised the SAME way, so they can only agree.
_ok, _why = allowed("unicode_path", "/%E7%A7%81/page")
check("G11 a non-ASCII rule matches a percent-ENCODED request path", _ok is False, f"{_why!r}")
_ok, _why = allowed("unicode_path", "/私/page")
check("G11 …and the literal form of the same path", _ok is False, f"{_why!r}")
_ok, _why = allowed("unicode_path", "/public/page")
check("G11 …without over-blocking", _ok is True, f"{_why!r}")

# ── THE DIFFERENTIAL ──────────────────────────────────────────────────────────────────────────────
# On every fixture where the two parsers are SUPPOSED to agree — no `Allow:`, no `*`/`$` in a rule
# path, no blank line before a group's first rule — our verdict must equal the stdlib's, for every
# probe path. This is what stops "we replaced the parser" from quietly meaning "we changed which
# rules apply". The eligible set is DERIVED from the files, not hardcoded, so editing a fixture
# moves it in or out of the comparison automatically instead of silently invalidating the check.
_PROBES = ["/", "/a/x", "/b/x", "/admin/users", "/private", "/nope", "/secret", "/fine",
           "/public/ok", "/index.html", "/deep/er/path?q=1"]
_diff_files, _diff_checked, _diff_bad = [], 0, []
for _f in sorted(os.listdir(FIXDIR)):
    if not _f.endswith(".txt"):
        continue
    _txt = open(os.path.join(FIXDIR, _f), encoding="utf-8-sig").read()
    _lines = [ln.strip() for ln in _txt.splitlines()]
    _has_allow = any(ln.lower().startswith("allow:") for ln in _lines)
    _has_wild = any(("*" in ln.split(":", 1)[1] or "$" in ln.split(":", 1)[1])
                    for ln in _lines if ln.lower().startswith("disallow:") and ":" in ln)
    # a blank line before a group's first rule = the D1 shape = the two are MEANT to disagree
    _d1, _st8 = False, 0
    for ln in _lines:
        low = ln.lower()
        if low.startswith("user-agent:"):
            _st8 = 1
        elif not ln:
            if _st8 == 1:
                _d1 = True
        elif low.startswith(("disallow:", "allow:")):
            _st8 = 2
    if _has_allow or _has_wild or _d1 or not _txt.strip():
        continue
    _diff_files.append(_f)
    for _pp in _PROBES:
        _u = f"https://diff.test{_pp}"
        if _ours_one(_txt, CHROME, _pp) != _stdlib(_txt, CHROME, _u):
            _diff_bad.append((_f, _pp))
        _diff_checked += 1
check("G11 the differential compared a non-trivial corpus", len(_diff_files) >= 5 and _diff_checked > 40,
      f"{len(_diff_files)} files x {len(_PROBES)} paths = {_diff_checked} comparisons "
      f"({', '.join(_diff_files)})")
check("G11 …and we agree with stdlib EVERYWHERE the two are supposed to agree", not _diff_bad,
      f"divergences: {_diff_bad}")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G12 D12 — the first decision of a run has no browser UA, and must say so")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# `current_user_agent()` reads a UA off the browser binary at driver start, so it is "" until then —
# and the robots gate runs BEFORE the browser. The real UA cannot be known in advance; its
# ROBOTS-RELEVANT form can, because every UA this crawler can send reduces to the token "mozilla".
check("G12 a browser UA and the stand-in reduce to the SAME product token",
      P._agent_token(CHROME) == P._agent_token(P.UA_FALLBACK) == "mozilla",
      f"CHROME->{P._agent_token(CHROME)!r} fallback->{P._agent_token(P.UA_FALLBACK)!r}; if these "
      f"ever diverge the pre-browser decision stops matching the post-browser one")
_toks_known, _known = P._tokens(CHROME)
_toks_blind, _blind = P._tokens("")
check("G12 a known UA is reported as known", _known is True and _toks_known[1] == CHROME)
check("G12 an empty UA falls back to the stand-in, NOT to the bot name", _blind is False
      and _toks_blind[1] == P.UA_FALLBACK and _toks_blind[1] != P.BOT_NAME,
      f"got {_toks_blind!r} — collapsing both identities onto the bot token is the D12 defect")

# THE SUBSTANTIVE HALF: a rule addressing the browser identity must bind before the browser exists.
# ⚠️ THIS GOES THROUGH `robots_allowed(ua="")`, NOT THROUGH `_ours_one(UA_FALLBACK, …)`. An earlier
# version did the latter and a mutation caught it: reverting `_tokens` to the old bot-name fallback —
# i.e. reintroducing D12 exactly — left the check GREEN, because it exercised the fallback CONSTANT
# and never proved the verdict path uses it. Assert the behaviour a caller gets, not the ingredient.
check("G12 the bot token ALONE would miss a rule naming the browser (the gap being closed)",
      _ours_one("User-agent: Mozilla\nDisallow: /no-generic/\n", P.BOT_NAME, "/no-generic/x") is True)
_ok, _why = allowed("browser_agent", "/no-generic/x", ua="")
check("G12 …so `robots_allowed` with NO UA still honours it", _ok is False,
      f"this is the whole of D12: the first decision of a run must not evaluate half of us; "
      f"reason={_why!r}")
_ok, _why = allowed("browser_agent", "/fine", ua="")
check("G12 …and does not over-block", _ok is True, f"{_why!r}")
_ok, _why = allowed("browser_agent", "/no-generic/x", ua=CHROME)
check("G12 …matching what the real UA would have decided", _ok is False,
      f"the stand-in exists to make the pre-browser and post-browser verdicts agree; reason={_why!r}")
_ok, _why = allowed("bot_named", ua="")
check("G12 …and a rule naming our bot still binds too", _ok is False, f"{_why!r}")

# THE DISCLOSURE HALF: an allow reached without the real UA is the one that could be incomplete, and
# a bare "permitted by robots.txt" gives a reader no way to tell (C10).
_ok, _why_blind = allowed("allow", ua="")
_ok2, _why_known = allowed("allow", ua=CHROME)
check("G12 an allow decided without the real UA SAYS the UA was not yet known",
      _ok is True and "UA not yet known" in _why_blind, f"reason={_why_blind!r}")
check("G12 …naming both identities it actually evaluated",
      "VernaisBot" in _why_blind and "mozilla" in _why_blind, _why_blind)
check("G12 …and a decision made WITH the real UA carries no such caveat",
      "UA not yet known" not in _why_known, _why_known)
check("G12 …so the two are distinguishable in a log", _why_blind != _why_known)
check("G12 the docstring promises exactly what the code evaluates",
      "UA_FALLBACK" in (ast.get_docstring(next(
          n for n in ast.walk(ast.parse(open(POLICY_PATH, encoding="utf-8").read()))
          if isinstance(n, ast.FunctionDef) and n.name == "_tokens")) or ""),
      "the D12 defect was a docstring promising two identities while the code evaluated one")

# ══════════════════════════════════════════════════════════════════════════════════════════════════
section("G13 D13 — 'refused to show us the rules' is not 'there are no rules'")
# ══════════════════════════════════════════════════════════════════════════════════════════════════
# Stack Overflow publishes `User-agent: *` / `Disallow: /` and serves it behind a bot wall, so we
# read a 403 and used to report "no robots.txt (403)" — asserting absence about a refusal, on
# exactly the sites most likely to be refusing US. The DISPOSITION is deliberately unchanged (RFC
# 9309 §2.3.1.3 makes every 4xx "Unavailable", and a WAF that blanket-403s non-browser clients would
# otherwise take a whole site offline for us); the WORDING is not.
_r13 = {fx: allowed(fx)[1] for fx in ("notfound", "gone", "forbidden", "unauthorized",
                                      "ratelimited", "servererror")}
for _fx in ("notfound", "gone"):
    check(f"G13 {_fx}: a 4xx that means ABSENT still says 'no robots.txt'",
          "no robots.txt" in _r13[_fx], _r13[_fx])
for _fx in ("forbidden", "unauthorized", "ratelimited"):
    check(f"G13 {_fx}: never claims the file was absent", "no robots.txt" not in _r13[_fx],
          _r13[_fx])
    check(f"G13 {_fx}: says the rules are UNKNOWN", "UNKNOWN" in _r13[_fx], _r13[_fx])
for _fx in ("forbidden", "unauthorized"):
    check(f"G13 {_fx}: names the refusal, not a generic failure",
          "refused to serve" in _r13[_fx], _r13[_fx])
check("G13 a refusal and an absence are distinguishable", _r13["forbidden"] != _r13["notfound"])
check("G13 …and a refusal and a 5xx are too", _r13["forbidden"] != _r13["servererror"])
check("G13 the DISPOSITION is unchanged: still fail-open by default",
      all(allowed(fx)[0] is True for fx in ("forbidden", "unauthorized", "ratelimited")),
      "RFC 9309 §2.3.1.3 — deviating from it silently would be worse than the wording bug")
check("G13 …and says it is failing open, so the log records a choice not a fact",
      "failing open" in _r13["forbidden"], _r13["forbidden"])

# THE KNOB — the stricter reading is available without a code change, and it moves ONLY 401/403.
os.environ["SCRAPER_ROBOTS_STRICT_REFUSAL"] = "1"
_Ps = importlib.reload(P)


def _strict(fx, path="/page"):
    _Ps.reset()
    return _Ps.robots_allowed(U(fx, path), CHROME)


check("G13 STRICT: a 403 becomes a refusal", _strict("forbidden")[0] is False, str(_strict("forbidden")))
check("G13 STRICT: a 401 too", _strict("unauthorized")[0] is False, str(_strict("unauthorized")))
check("G13 STRICT: …and says which knob decided it",
      "SCRAPER_ROBOTS_STRICT_REFUSAL" in _strict("forbidden")[1], _strict("forbidden")[1])
check("G13 STRICT: a genuine 404 is still allowed", _strict("notfound")[0] is True,
      "the knob must not turn 'the file does not exist' into a refusal")
check("G13 STRICT: a 5xx is still allowed", _strict("servererror")[0] is True,
      str(_strict("servererror")))
check("G13 STRICT: and a readable robots.txt is unaffected", _strict("allow")[0] is True)
os.environ.pop("SCRAPER_ROBOTS_STRICT_REFUSAL", None)
P = importlib.reload(P)
check("G13 the default is OFF again after the reload", P.ROBOTS_STRICT_REFUSAL is False)

# The audit hook: a run must be able to count the origins whose rules it never got to read.
P.reset()
P.robots_allowed(U("forbidden"), CHROME)
P.robots_allowed(U("unauthorized"), CHROME)
P.robots_allowed(U("notfound"), CHROME)
P.robots_allowed(U("allow"), CHROME)
check("G13 stats() counts the origins that REFUSED to show their rules",
      P.stats().get("refused") == 2,
      f"got {P.stats().get('refused')!r} of 4 origins — a 404 and a readable file must not count")

# retention_policy() claims robots are honoured. That claim is quotable, so every way in which it is
# less than absolute has to be quotable too — otherwise the doc overstates the running system.
_rp13 = P.retention_policy()
check("G13 retention_policy() qualifies its `robots_honoured: True`",
      isinstance(_rp13.get("robots_honoured_caveats"), list)
      and len(_rp13["robots_honoured_caveats"]) >= 3, str(_rp13.get("robots_honoured_caveats")))
_cav = " ".join(_rp13.get("robots_honoured_caveats", [])).lower()
check("G13 …admitting that an UNREADABLE robots.txt is not obeyed",
      "fail" in _cav and "open" in _cav and ("401" in _cav or "403" in _cav), _cav)
check("G13 …and naming the knob that changes it", "strict_refusal" in _cav, _cav)
check("G13 …and repeating that compliance is not consent", "not consent" in _cav, _cav)

section("modules parse")
for _p in (POLICY_PATH, SCRAPER_PATH):
    try:
        ast.parse(open(_p, encoding="utf-8").read())
        check(f"parses: {os.path.basename(_p)}", True)
    except SyntaxError as e:
        check(f"parses: {os.path.basename(_p)}", False, str(e))

for _s in SERVERS.values():
    _s.shutdown()

print("\n" + "=" * 78)
print(f"{_passed} passed, {len(_failed)} failed"
      + (f", {len(_skipped)} skipped" if _skipped else "")
      + f"   [{sys.executable} · HTTP client: {_CLIENT}]")
if _failed:
    print("\nFAILED:")
    for f in _failed:
        print(f"   ✗ {f}")
print("=" * 78)
sys.exit(1 if _failed else 0)
