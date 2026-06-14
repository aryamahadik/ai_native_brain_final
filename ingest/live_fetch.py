"""Live extraction — a generic authenticated REST connector + a snapshot fallback.

This is the "Extract" half of the ETL. Two backends sit behind one interface so Sync always
produces data:

  • fetch_stream(...)        — REAL live pull from the integration's REST API using the
    credentials the user entered at Connect time. Auth header + base-URL placeholders +
    pagination are driven by the metadata already in the `integrations` / `integration_streams`
    tables (auth_type, api_base_url, endpoint_path, cursor_field, pagination). Works for the
    standard bearer / api-key / basic-auth REST sources (Stripe, GitHub, Jira, …). Capped +
    time-bounded; raises on failure so the engine can fall back.
  • fetch_from_snapshot(...) — reads the immutable `integration_source` snapshot of the
    already-ingested payloads (the "source of truth" that survives a purge) and yields them.
    Guarantees the Sync button works for all 18 integrations with field projection, and that
    purge → re-sync genuinely re-pulls, without needing live secrets.

  • test_connection(...)     — one real authenticated request, so the Test button reports
    whether the credentials are actually live.

The Transform (field projection) + Load (upsert into integration_raw) happen in engine.py;
this module only yields raw records.
"""
import json
import os

import httpx

from . import db

# caps so a generic live pull can never run away
LIVE_TIMEOUT = float(os.environ.get("INGEST_LIVE_TIMEOUT", "20"))
LIVE_MAX_PAGES = int(os.environ.get("INGEST_LIVE_MAX_PAGES", "20"))
LIVE_MAX_RECORDS = int(os.environ.get("INGEST_LIVE_MAX_RECORDS", "2000"))
LIVE_PAGE_SIZE = int(os.environ.get("INGEST_LIVE_PAGE_SIZE", "100"))

# A few well-known headers some APIs require beyond plain auth (kept tiny + honest).
_EXTRA_HEADERS = {
    "notion": {"Notion-Version": "2022-06-28"},
    "github": {"Accept": "application/vnd.github+json"},
}

# common keys a list-of-records lives under in a JSON envelope
_LIST_KEYS = ("data", "results", "values", "issues", "items", "records",
              "tickets", "events", "messages", "channels", "value")


def resolve_base(base_url, creds, chosen_base=None):
    """Pick the base URL (honouring a region override) and substitute `{placeholder}` keys
    (e.g. jira `{subdomain}`, confluence `{cloud_id}`) from the credentials."""
    url = (chosen_base or base_url or "").rstrip("/")
    for k, v in (creds or {}).items():
        if v is not None:
            url = url.replace("{" + k + "}", str(v))
    return url


def build_auth(auth_type, creds):
    """(headers, auth_tuple|None) for the integration's auth_type + entered credentials."""
    creds = creds or {}
    headers, auth = {}, None
    at = (auth_type or "").lower()

    def first(*keys):
        for k in keys:
            v = creds.get(k)
            if v:
                return v
        return None

    if at in ("pat", "oauth2"):
        tok = first("access_token", "auth_token", "token", "personal_api_key")
        if tok:
            headers["Authorization"] = f"Bearer {tok}"
    elif at == "api_key":
        tok = first("secret_key", "api_key", "personal_api_key", "token")
        if tok:
            headers["Authorization"] = f"Bearer {tok}"
    elif at == "basic_token":                          # jira / zendesk / confluence
        user = first("email", "username")
        pwd = first("api_token", "token", "secret")
        if user and pwd:
            auth = (user, pwd)
    elif at == "api_secret_key":                       # amplitude: basic(api_key:secret_key)
        if creds.get("api_key") and creds.get("secret_key"):
            auth = (creds["api_key"], creds["secret_key"])
    elif at == "api_app_key":                          # datadog: dual headers
        if creds.get("api_key"):
            headers["DD-API-KEY"] = creds["api_key"]
        if creds.get("app_key"):
            headers["DD-APPLICATION-KEY"] = creds["app_key"]
    elif at == "service_account":                      # mixpanel basic(username:secret); gdrive=JWT (n/a)
        if creds.get("username") and creds.get("secret"):
            auth = (creds["username"], creds["secret"])
    else:
        tok = next((v for v in creds.values() if isinstance(v, str) and len(v) > 8), None)
        if tok:
            headers["Authorization"] = f"Bearer {tok}"
    return headers, auth


def _records_from(body):
    """Extract a list of record dicts from a parsed JSON response of unknown shape."""
    if isinstance(body, list):
        return [r for r in body if isinstance(r, dict)]
    if isinstance(body, dict):
        for k in _LIST_KEYS:
            v = body.get(k)
            if isinstance(v, list):
                return [r for r in v if isinstance(r, dict)]
        # a single object response → treat as one record
        return [body]
    return []


def has_credentials(creds):
    return bool(creds) and any(v for v in creds.values())


def test_connection(slug, creds, integ):
    """One real authenticated request → {live, status_code, message}. `integ` is the
    integrations-table row (auth_type, api_base_url)."""
    if not has_credentials(creds):
        return {"live": False, "status_code": None, "message": "No credentials entered."}
    base = resolve_base(integ.get("api_base_url"), creds, creds.get("_base"))
    if not base:
        return {"live": False, "status_code": None, "message": "No API base URL for this integration."}
    headers, auth = build_auth(integ.get("auth_type"), creds)
    headers.update(_EXTRA_HEADERS.get(slug, {}))
    try:
        r = httpx.get(base, headers=headers, auth=auth, timeout=LIVE_TIMEOUT,
                      follow_redirects=True)
    except Exception as e:                              # network / DNS / TLS
        return {"live": False, "status_code": None,
                "message": f"Could not reach {base} ({type(e).__name__})."}
    sc = r.status_code
    if sc in (401, 403, 407):
        return {"live": False, "status_code": sc, "message": "Credentials rejected (unauthorized)."}
    if sc >= 500:
        return {"live": False, "status_code": sc, "message": f"Server error from API (HTTP {sc})."}
    # 2xx/3xx, or 404/405 on the bare base (resource/method differs but auth passed) → live
    return {"live": True, "status_code": sc, "message": f"Connection live (HTTP {sc})."}


def fetch_stream(slug, stream, meta, integ, creds, since_cursor=None):
    """REAL live pull — generator over raw record dicts. Raises on any hard failure so the
    engine can fall back to the snapshot. `meta` = integration_streams row, `integ` =
    integrations row."""
    base = resolve_base(integ.get("api_base_url"), creds, creds.get("_base"))
    path = (meta.get("endpoint_path") or stream or "").lstrip("/")
    if not base or not path:
        raise RuntimeError(f"live fetch needs base+endpoint for {slug}/{stream}")
    url = f"{base}/{path}"
    headers, auth = build_auth(integ.get("auth_type"), creds)
    headers.update(_EXTRA_HEADERS.get(slug, {}))
    pagination = (integ.get("pagination") or "").lower()

    emitted, page = 0, 0
    params = {"limit": LIVE_PAGE_SIZE, "per_page": LIVE_PAGE_SIZE, "page_size": LIVE_PAGE_SIZE}
    next_url, next_cursor = url, None
    with httpx.Client(timeout=LIVE_TIMEOUT, follow_redirects=True) as client:
        while next_url and page < LIVE_MAX_PAGES and emitted < LIVE_MAX_RECORDS:
            page += 1
            p = dict(params)
            if "cursor" in pagination and next_cursor:
                p["starting_after"] = next_cursor
            if "page" in pagination and "cursor" not in pagination:
                p["page"] = page
            r = client.get(next_url, headers=headers, auth=auth, params=p)
            if r.status_code >= 400:
                raise RuntimeError(f"live fetch {slug}/{stream} HTTP {r.status_code}")
            recs = _records_from(r.json())
            if not recs:
                break
            for rec in recs:
                yield rec
                emitted += 1
                next_cursor = rec.get("id") or next_cursor
                if emitted >= LIVE_MAX_RECORDS:
                    break
            # advance pagination
            if "link" in pagination:                   # GitHub-style Link: <…>; rel="next"
                link = r.headers.get("link", "")
                nxt = None
                for part in link.split(","):
                    if 'rel="next"' in part:
                        nxt = part[part.find("<") + 1:part.find(">")]
                next_url = nxt
            elif "cursor" in pagination:
                next_url = url if (len(recs) >= LIVE_PAGE_SIZE) else None
            elif "page" in pagination:
                next_url = url if (len(recs) >= LIVE_PAGE_SIZE) else None
            else:
                next_url = None                         # single page


def fetch_from_snapshot(slug, stream, since_cursor=None):
    """Yield payloads from the immutable integration_source snapshot (the demo/fallback
    'source API')."""
    rows = db.q("SELECT payload FROM integration_source WHERE integration = :i AND stream = :s",
                {"i": slug, "s": stream})
    for r in rows:
        pl = r.get("payload")
        if isinstance(pl, str):
            try:
                pl = json.loads(pl)
            except Exception:
                continue
        if isinstance(pl, dict):
            yield pl
