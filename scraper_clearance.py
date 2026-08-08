"""The clearance economy — earn a challenge clearance ONCE in the browser, then reuse it cheaply.

THE MECHANISM, from Cloudflare's own documentation (verified 2026-08-08, not inferred):

  · `cf_clearance` is issued when a challenge is passed, and is bound to the **IP address, the
    User-Agent and the device** it was issued to. Default lifetime is the zone's Challenge Passage
    setting — 30 minutes by default, operator-configurable.
  · Turnstile **pre-clearance** extends that cookie to XHR/API endpoints on the same zone, not just
    HTML navigations.
  · `__cf_bm` is a separate bot-management cookie that smooths the score across a session and
    expires after 30 minutes of inactivity. It is worth carrying for the same reason.

WHY THIS DEPLOYMENT IS UNUSUALLY WELL SUITED TO IT: the IP binding is normally the hard part —
a rotating residential pool invalidates a clearance the moment the exit IP changes mid-crawl, which
reads as a hostile identity change. We deliberately use **no proxy**, so our single static egress
satisfies that binding for free. The constraint that looks like a limitation is the thing that makes
this work.

THE SHAPE:

    browser (Patchright + real Chrome, P1 identity applied)   →  passes the challenge once
                    ↓ harvest cf_clearance + __cf_bm + the EXACT User-Agent
    curl_cffi (impersonating the same Chrome, same UA, same cookies)
                    ↓
    every remaining page of that domain, and its JSON/XHR endpoints

⚠️ THE USER-AGENT MUST BE BYTE-IDENTICAL. The clearance is bound to it. Sending curl_cffi's own
default UA alongside a cookie earned under Chrome's presents a cookie that does not match its
bearer — which is a stronger negative signal than having no cookie at all, exactly like the
UA-versus-client-hints mismatch P1 exists to prevent.

⚠️ CLEARANCE IS NOT A TIMER. Cloudflare's Precursor (shipped 2026-07-13) monitors pointer physics
and interaction rhythm continuously and can **invalidate a clearance before it expires**. So this
module never assumes a fixed TTL is safe: it detects a re-challenge in the response and hands the
domain back to the browser. A TTL is the optimistic bound, not the contract.

⚠️ PACE IT. Cloudflare explicitly instructs operators to rate-limit on the `cf_clearance` VALUE, so
one cookie fetching pages as fast as the network allows is the documented abuse pattern. Stealth
gets you admitted; it does not raise a rate limit.
"""
from __future__ import annotations

import os
import re
import threading
import time
from urllib.parse import urlparse

try:
    from curl_cffi import requests as _cr
    _IMPORT_ERROR = None
except Exception as _e:                                               # noqa: BLE001
    _cr = None
    _IMPORT_ERROR = _e

# Cookies worth carrying from the browser to the cheap tier. Deliberately a SHORT ALLOWLIST rather
# than "every cookie": a scraped page can set anything, and forwarding a session cookie we do not
# understand is how a crawler ends up acting as a logged-in user it never meant to be.
CLEARANCE_COOKIES = ("cf_clearance", "__cf_bm", "__cflb", "cf_chl_rc_m")

# Per-domain minimum gap between cheap-tier requests. Not politeness theatre — see the module note
# on per-cookie rate limiting.
CLEARANCE_MIN_GAP_SEC = float(os.getenv("SCRAPER_CLEARANCE_MIN_GAP", "1.0"))
# The optimistic bound. A clearance may die sooner (Precursor), so this only decides when to stop
# TRYING the cheap tier, never whether a given response was accepted.
CLEARANCE_TTL_SEC = float(os.getenv("SCRAPER_CLEARANCE_TTL", "1500"))   # 25 min, under the 30 default
CLEARANCE_ENABLED = os.getenv("SCRAPER_CLEARANCE", "1") not in ("0", "", "false", "False")

_LOCK = threading.Lock()
_STORE: dict = {}          # registrable domain -> {cookies, user_agent, impersonate, earned_at, last_at}


def available() -> bool:
    return _cr is not None


def import_error() -> str:
    return "" if _cr is None else str(_IMPORT_ERROR or "")


def _domain(url: str) -> str:
    try:
        return (urlparse(url).netloc or "").lower().replace("www.", "")
    except Exception:                                                  # noqa: BLE001
        return ""


def impersonate_target(user_agent: str) -> str:
    """The curl_cffi impersonation profile matching the browser we actually ran.

    curl_cffi ships versioned targets (chrome131, chrome136, chrome142 …). Picking one that does not
    match the UA we are sending reproduces the mismatch problem at the TLS layer: the ClientHello
    would fingerprint as one Chrome while the header claims another. The bare "chrome" alias tracks
    the newest target the installed build knows, which is the closest honest answer when we cannot
    match the major exactly.
    """
    m = re.search(r"Chrome/(\d+)", user_agent or "")
    if not m:
        return "chrome"
    major = int(m.group(1))
    try:
        import typing
        from curl_cffi.requests.impersonate import BrowserTypeLiteral
        known = []
        for t in typing.get_args(BrowserTypeLiteral):
            mm = re.fullmatch(r"chrome(\d+)", str(t))
            if mm:
                known.append((int(mm.group(1)), str(t)))
        if known:
            # the newest target NOT NEWER than our browser; else the oldest available
            fit = [t for v, t in sorted(known) if v <= major]
            return fit[-1] if fit else sorted(known)[0][1]
    except Exception:                                                  # noqa: BLE001
        pass
    return "chrome"


CHALLENGE_MARKERS = (
    "just a moment", "checking your browser", "cf-browser-verification",
    "cf_chl_opt", "challenges.cloudflare.com", "enable javascript and cookies to continue",
    "verify you are human", "__cf_chl", "attention required! | cloudflare",
)


def looks_challenged(html: str, status: int = 200) -> bool:
    """Did the cheap tier get a challenge instead of the page?

    Detected on the RESPONSE rather than assumed from a clock, because a clearance can be revoked
    mid-crawl. 403/503 are Cloudflare's challenge statuses; the markers catch a 200-with-interstitial.
    A short body alone is NOT treated as a challenge — plenty of legitimate pages are short, and
    guessing here would send perfectly good domains back to the expensive tier forever.
    """
    if status in (403, 503, 429):
        return True
    h = (html or "")[:4000].lower()
    return any(m in h for m in CHALLENGE_MARKERS)


def remember(url: str, cookies: dict, user_agent: str) -> bool:
    """Store a clearance earned by the browser. Returns True when something reusable was found."""
    if not CLEARANCE_ENABLED:
        return False
    keep = {k: v for k, v in (cookies or {}).items() if k in CLEARANCE_COOKIES and v}
    if not keep or not user_agent:
        return False
    d = _domain(url)
    if not d:
        return False
    with _LOCK:
        _STORE[d] = {"cookies": keep, "user_agent": user_agent,
                     "impersonate": impersonate_target(user_agent),
                     "earned_at": time.time(), "last_at": 0.0}
    return True


def have(url: str) -> bool:
    """Is there a live clearance for this domain? TTL is the optimistic bound only."""
    if not (CLEARANCE_ENABLED and available()):
        return False
    with _LOCK:
        e = _STORE.get(_domain(url))
        return bool(e) and (time.time() - e["earned_at"]) < CLEARANCE_TTL_SEC


def forget(url: str, why: str = "") -> None:
    """Drop a clearance — called on a re-challenge so the domain goes back to the browser."""
    with _LOCK:
        _STORE.pop(_domain(url), None)


def fetch(url: str, timeout: float = 20.0):
    """Fetch with the domain's earned clearance. Returns (html, status) or (None, None).

    (None, None) means "the cheap tier cannot serve this" — no clearance, a re-challenge, or a
    transport error — and the caller must fall back to the browser. It never returns a challenge
    page as though it were content: that would put an interstitial into the KG as a scraped item,
    which is the silent-garbage failure this whole rebuild keeps guarding against.
    """
    if not (CLEARANCE_ENABLED and available()):
        return None, None
    d = _domain(url)
    with _LOCK:
        e = _STORE.get(d)
        if not e or (time.time() - e["earned_at"]) >= CLEARANCE_TTL_SEC:
            return None, None
        wait = CLEARANCE_MIN_GAP_SEC - (time.time() - e["last_at"])
        entry = dict(e)
    if wait > 0:
        time.sleep(wait)                       # per-cookie pacing; see the module note
    try:
        r = _cr.get(url, impersonate=entry["impersonate"], cookies=entry["cookies"],
                    headers={"User-Agent": entry["user_agent"]},   # byte-identical, see module note
                    timeout=timeout, allow_redirects=True)
        html, status = r.text, r.status_code
    except Exception:                                                  # noqa: BLE001
        return None, None
    with _LOCK:
        if d in _STORE:
            _STORE[d]["last_at"] = time.time()
    if looks_challenged(html, status):
        forget(url, "re-challenged")
        return None, None
    return html, status


def stats() -> dict:
    with _LOCK:
        return {"domains": len(_STORE),
                "entries": {k: {"age_sec": round(time.time() - v["earned_at"]),
                                "impersonate": v["impersonate"],
                                "cookies": sorted(v["cookies"])} for k, v in _STORE.items()}}


def reset() -> None:
    with _LOCK:
        _STORE.clear()
