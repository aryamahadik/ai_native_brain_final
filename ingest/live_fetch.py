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

The Transform (field projection) + immutable delta/revision load happen in engine.py;
this module only yields raw records.
"""
import json
import os
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx

from . import db

# caps so a generic live pull can never run away
LIVE_TIMEOUT = float(os.environ.get("INGEST_LIVE_TIMEOUT", "20"))
LIVE_MAX_PAGES = int(os.environ.get("INGEST_LIVE_MAX_PAGES", "20"))
LIVE_MAX_RECORDS = int(os.environ.get("INGEST_LIVE_MAX_RECORDS", "2000"))
LIVE_PAGE_SIZE = int(os.environ.get("INGEST_LIVE_PAGE_SIZE", "100"))


def _path(obj, dotted):
    """Read a catalog cursor path without importing the write engine (no cycle)."""
    if not dotted or not isinstance(obj, dict):
        return None
    cur = obj
    for part in str(dotted).split("."):
        if isinstance(cur, list):
            cur = cur[0] if cur else None
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def _cursor_rank(value):
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        return (3, float(value))
    text = str(value).strip()
    try:
        return (3, float(text))
    except (TypeError, ValueError):
        pass
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (2, dt.timestamp())
    except (TypeError, ValueError):
        return (1, text)


def _at_or_after_watermark(record, cursor_field, watermark):
    """Conservative local delta gate.

    We deliberately retain records equal to the cursor as an overlap window —
    timestamp precision and late-arriving updates vary by provider.  The engine
    content hash makes that overlap a zero-write no-op.  We never reject an
    opaque/missing/incomparable cursor, because correctness beats an optimistic
    API-specific assumption.
    """
    if watermark in (None, "") or not cursor_field:
        return True
    candidate = _path(record, cursor_field)
    a, b = _cursor_rank(candidate), _cursor_rank(watermark)
    if a is None or b is None or a[0] != b[0]:
        return True
    return a[1] >= b[1]


def _delta_records(records, cursor_field, watermark):
    for record in records:
        if isinstance(record, dict) and _at_or_after_watermark(record, cursor_field, watermark):
            yield record


def _host_of(url):
    try:
        return (urlsplit((url or "").strip()).hostname or "").lower().rstrip(".")
    except Exception:
        return ""


def _vetted_host(host, catalog_base):
    """True if ``host`` satisfies the integration's catalog-host policy.

    Most connectors have an exact API host.  A few multi-tenant providers (Jira,
    Zendesk) intentionally declare a label template such as
    ``https://{subdomain}.atlassian.net``.  Treating the braces literally made
    every valid tenant host fail before a request was attempted.  We accept only
    the exact label shape of that template — one DNS-safe label in each placeholder
    position and all literal suffix labels unchanged — never an arbitrary
    subdomain or user supplied host.
    """
    cat_host = _host_of(catalog_base)
    if not cat_host or not host:
        return False
    if host == cat_host or host.endswith("." + cat_host):
        return True
    labels = cat_host.split(".")
    if not any(re.fullmatch(r"\{[A-Za-z0-9_]+\}", label or "") for label in labels):
        return False
    pattern = "\\.".join(
        r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?" if re.fullmatch(r"\{[A-Za-z0-9_]+\}", label or "")
        else re.escape(label)
        for label in labels
    )
    return re.fullmatch(pattern, host, flags=re.IGNORECASE) is not None


def assert_request_url_safe(url, catalog_base, *, require_vetted_host=True):
    """SEC-010: guard a server-side outbound request URL.

    (1) reject any non-public / SSRF target (loopback, metadata, private, file://) and
    (2) when `require_vetted_host`, require the URL host to be the integration's KNOWN catalog
        host (or a subdomain) — so a user-supplied base override can't redirect the request (and
        the attached Bearer) to an attacker-controlled host.

    Returns True if the host is vetted, False if it's a public-but-unvetted host (caller should
    then withhold the Authorization/auth so credentials are never sent off-host). Raises
    SsrfError on a non-public / malformed target."""
    from security.net_guard import assert_public_url
    assert_public_url(url)                 # raises SsrfError on private/loopback/metadata/non-http
    host = _host_of(url)
    vetted = _vetted_host(host, catalog_base)
    if require_vetted_host and not vetted:
        from security.net_guard import SsrfError
        raise SsrfError(f"host '{host}' is not the integration's known API host")
    return vetted


# ── F042 / SEC-010: pin the SSRF-validated IP so the address CHECKED is the address DIALED ───────
# assert_request_url_safe validates the host by resolving it ONCE via net_guard; httpx would
# otherwise INDEPENDENTLY re-resolve the name at connect time, so a host that returns a public A
# record during validation and 127.0.0.1 / 169.254.169.254 at connect (DNS rebinding / TOCTOU)
# would slip past the check. This transport re-validates every request URL via net_guard, rewrites
# the connection to dial the EXACT validated public IP, and keeps the real host as TLS SNI (so cert
# validation is preserved) — no independent re-resolution happens, closing the gap. The dev
# private-bypass (resolve_public_ip -> None) leaves the request untouched.
class _PinnedTransport(httpx.HTTPTransport):
    def handle_request(self, request):
        from security.net_guard import resolve_public_ip
        host = request.url.host
        pinned = resolve_public_ip(str(request.url))     # raises SsrfError if unsafe; None in dev bypass
        if pinned and host and host != pinned:
            ext = dict(request.extensions or {})
            ext.setdefault("sni_hostname", host)         # keep TLS SNI + cert hostname check on the real host
            request.extensions = ext
            request.url = request.url.copy_with(host=pinned)   # dial the validated IP (Host header unchanged)
        return super().handle_request(request)


def _pinned_client(timeout=LIVE_TIMEOUT, follow_redirects=False):
    """An httpx.Client whose every request is pinned to its net_guard-validated IP (F042/SEC-010)."""
    return httpx.Client(timeout=timeout, follow_redirects=follow_redirects,
                        transport=_PinnedTransport())


def _get(url, *, timeout=LIVE_TIMEOUT, follow_redirects=False, **kw):
    with _pinned_client(timeout=timeout, follow_redirects=follow_redirects) as c:
        return c.get(url, **kw)


def _post(url, *, timeout=LIVE_TIMEOUT, follow_redirects=False, **kw):
    with _pinned_client(timeout=timeout, follow_redirects=follow_redirects) as c:
        return c.post(url, **kw)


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
    """One real authenticated request to a REAL catalog endpoint (not the bare base, which many
    APIs 401/404) → {live, status_code, message}."""
    if not has_credentials(creds):
        return {"live": False, "status_code": None, "message": "No credentials entered."}
    from . import catalog as _catalog
    imeta = _catalog.integ_meta(slug)
    headers, auth = _headers_for(slug, imeta, integ, creds)
    ctx = {k: v for k, v in creds.items() if not str(k).startswith("_")}
    # pick a top-level (no-parent) stream to probe; else fall back to the bare base
    streams = (_catalog.CATALOG.get(slug) or {}).get("streams", {})
    probe = next(((st, sp) for st, sp in streams.items() if not sp.get("requires")), None)
    base_tmpl = (probe[1].get("base") if probe else None) or imeta.get("base") or integ.get("api_base_url")
    base = _fill(resolve_base(base_tmpl, creds, creds.get("_base")), ctx)
    if not base:
        return {"live": False, "status_code": None, "message": "No API base URL for this integration."}
    # SEC-010: vet the (possibly user-overridden) base against the integration's known catalog host
    # + SSRF. An unsafe / off-host base is rejected before any authenticated request goes out.
    cat_base = integ.get("api_base_url")
    try:
        assert_request_url_safe(base, cat_base, require_vetted_host=True)
    except Exception as e:
        return {"live": False, "status_code": None,
                "message": f"Refusing to test an untrusted base URL ({type(e).__name__})."}
    fmt = probe[1].get("format") if probe else None
    if fmt:                                               # export-style streams have dedicated handlers
        gen = {"amplitude_export": lambda: _amplitude_export(base, creds),
               "mixpanel_export": lambda: _mixpanel_export(creds),
               "mixpanel_engage": lambda: _mixpanel_engage(creds)}.get(fmt)
        try:
            next(gen(), None)                            # triggers the auth'd request; raises on auth error
            return {"live": True, "status_code": 200, "message": "Connection live."}
        except RuntimeError as e:
            m = str(e).lower()
            rej = any(t in m for t in ("401", "403", "400", "authenticate", "unauthor"))
            return {"live": False, "status_code": None,
                    "message": "Credentials rejected (unauthorized)." if rej else str(e)[:90]}
        except Exception as e:
            return {"live": False, "status_code": None, "message": f"Could not reach the API ({type(e).__name__})."}
    try:
        if probe and imeta.get("graphql"):
            r = _post(base, headers=headers, auth=auth, json={"query": probe[1].get("graphql")},
                      timeout=LIVE_TIMEOUT, follow_redirects=False)   # SEC-010: no redirects
        elif probe:
            ctx["stream"] = probe[0]
            endpoint = _fill(probe[1].get("endpoint") or "", ctx).lstrip("/")
            url = f"{base.rstrip('/')}/{endpoint}"
            # SEC-010: the endpoint is appended to the vetted base; re-confirm the final URL is safe.
            try:
                assert_request_url_safe(url, cat_base, require_vetted_host=True)
            except Exception as e:
                return {"live": False, "status_code": None,
                        "message": f"Refusing to test an untrusted URL ({type(e).__name__})."}
            if (probe[1].get("method") or "GET").upper() == "POST":
                r = _post(url, headers=headers, auth=auth, json=probe[1].get("body"),
                          timeout=LIVE_TIMEOUT, follow_redirects=False)
            else:
                r = _get(url, headers=headers, auth=auth, params=dict(probe[1].get("params") or {}),
                         timeout=LIVE_TIMEOUT, follow_redirects=False)
        else:
            r = _get(base, headers=headers, auth=auth, timeout=LIVE_TIMEOUT, follow_redirects=False)
    except Exception as e:                              # network / DNS / TLS
        return {"live": False, "status_code": None, "message": f"Could not reach the API ({type(e).__name__})."}
    sc = r.status_code
    if sc in (401, 403, 407):
        return {"live": False, "status_code": sc, "message": "Credentials rejected (unauthorized)."}
    if sc >= 500:
        return {"live": False, "status_code": sc, "message": f"Server error from API (HTTP {sc})."}
    return {"live": True, "status_code": sc, "message": f"Connection live (HTTP {sc})."}


# ── catalog-driven fetch ───────────────────────────────────────────────────────────────────
# Every stream's endpoint / method / body / response-key / pagination / fields lives in
# ingest/catalog.py (sourced from each vendor's official API docs). This builds the live request
# from that catalog so the connector calls the REAL endpoint for every stream of every
# integration. Child streams that need a parent id (a repo, org, team, channel, file, or a date
# window) are flagged `requires` — we resolve the ones we can (sentry org, datadog date window)
# and honestly skip the rest until parent traversal is added.
_PARENT_REQUIRES = {"repo", "project", "team", "channel", "file"}


def _fill(template, ctx):
    out = template or ""
    for k, v in ctx.items():
        if v is not None:
            out = out.replace("{" + k + "}", str(v))
    return out


def _extract(body, data_key):
    if data_key:
        cur = body
        for part in data_key.split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if isinstance(cur, list):
            return [r for r in cur if isinstance(r, dict)]
        return []
    return _records_from(body)


def _resolve_org(base, headers, auth):
    """Sentry needs the org slug in the path — fetch the first org."""
    try:
        r = _get(f"{base}/organizations/", headers=headers, auth=auth, timeout=LIVE_TIMEOUT)
        orgs = r.json() if r.status_code < 400 else []
        if isinstance(orgs, list) and orgs:
            return orgs[0].get("slug")
    except Exception:
        pass
    return None


def _headers_for(slug, imeta, integ, creds):
    headers, auth = build_auth(integ.get("auth_type") or imeta.get("auth"), creds)
    headers.update(_EXTRA_HEADERS.get(slug, {}))
    headers.update(imeta.get("header_extra") or {})
    style = imeta.get("header")
    if style == "figma":                                  # Figma PATs use X-Figma-Token, not Bearer
        headers = {"X-Figma-Token": creds.get("access_token", "")}
        auth = None
    elif style == "linear":                               # Linear API keys use a RAW Authorization header
        headers = {"Authorization": creds.get("api_key", ""), "Content-Type": "application/json"}
        auth = None
    if slug == "zendesk" and creds.get("email") and creds.get("api_token"):
        auth = (creds["email"] + "/token", creds["api_token"])   # Zendesk API-token basic auth
    return headers, auth


def _export_window_days():
    return int(os.environ.get("INGEST_EXPORT_WINDOW_DAYS", "30"))


def _amplitude_export(base, creds):
    """Amplitude Export API: GET /export?start=&end= → a ZIP of gzipped JSON-lines event files."""
    import io, zipfile, gzip, time as _t
    now = _t.time(); days = _export_window_days()
    start = _t.strftime("%Y%m%dT00", _t.gmtime(now - days * 86400))
    end = _t.strftime("%Y%m%dT%H", _t.gmtime(now))
    auth = (creds.get("api_key", ""), creds.get("secret_key", ""))
    r = _get(f"{base.rstrip('/')}/export", params={"start": start, "end": end},
             auth=auth, timeout=LIVE_TIMEOUT * 5)
    if r.status_code == 404:                              # 404 = no data in the window
        return
    if r.status_code >= 400:
        raise RuntimeError(f"amplitude export HTTP {r.status_code}: {r.text[:80]}")
    n = 0
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        for name in zf.namelist():
            data = zf.read(name)
            if name.endswith(".gz"):
                try:
                    data = gzip.decompress(data)
                except Exception:
                    continue
            for line in data.decode("utf-8", "ignore").splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                yield rec
                n += 1
                if n >= LIVE_MAX_RECORDS:
                    return


def _mp_auth(creds):
    """Mixpanel auth = the project API Secret as the basic-auth username (empty password)."""
    return (creds.get("secret") or creds.get("api_secret") or "", "")


def _mixpanel_export(creds):
    """Mixpanel raw Export API on data.mixpanel.com → JSONL (one event per line)."""
    import time as _t
    now = _t.time(); days = _export_window_days()
    # NOTE: with API-secret auth the project is inferred — project_id is NOT allowed here.
    params = {"from_date": _t.strftime("%Y-%m-%d", _t.gmtime(now - days * 86400)),
              "to_date": _t.strftime("%Y-%m-%d", _t.gmtime(now))}
    auth = _mp_auth(creds)
    n = 0
    with _pinned_client(timeout=LIVE_TIMEOUT * 5) as client, \
            client.stream("GET", "https://data.mixpanel.com/api/2.0/export", params=params,
                          auth=auth) as r:
        if r.status_code >= 400:
            raise RuntimeError(f"mixpanel export HTTP {r.status_code}")
        for line in r.iter_lines():
            line = (line or "").strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            yield rec
            n += 1
            if n >= LIVE_MAX_RECORDS:
                return


def _mixpanel_engage(creds):
    """Mixpanel Engage (user profiles): POST /api/query/engage → {results:[...]}."""
    params = {"project_id": creds["project_id"]} if creds.get("project_id") else {}
    auth = _mp_auth(creds)
    r = _post("https://mixpanel.com/api/query/engage", params=params, auth=auth,
              timeout=LIVE_TIMEOUT * 2)
    if r.status_code >= 400:
        raise RuntimeError(f"mixpanel engage HTTP {r.status_code}: {r.text[:80]}")
    for rec in (r.json().get("results") or []):
        yield rec


def fetch_stream(slug, stream, meta, integ, creds, since_cursor=None):
    """REAL live pull — generator over raw record dicts, driven by ingest/catalog.py. Raises on a
    hard failure so the engine marks the stream errored (a credentialed connection never falls
    back to the seed)."""
    from . import catalog as _catalog
    spec = _catalog.stream_spec(slug, stream)
    imeta = _catalog.integ_meta(slug)
    ctx = {k: v for k, v in (creds or {}).items() if not str(k).startswith("_")}
    ctx["stream"] = stream

    if not spec:                                          # no catalog entry → generic fallback
        spec = {"endpoint": "/" + (meta.get("endpoint_path") or stream or ""), "method": "GET"}

    base_tmpl = spec.get("base") or imeta.get("base") or integ.get("api_base_url")
    base = _fill(resolve_base(base_tmpl, creds, creds.get("_base")), ctx)
    if not base:
        raise RuntimeError(f"live fetch needs a base URL for {slug}")
    # SEC-010: vet the (possibly user-overridden) base — reject SSRF + require the integration's
    # known catalog host so the stored Bearer can never be sent to an attacker host.
    cat_base = integ.get("api_base_url")
    try:
        assert_request_url_safe(base, cat_base, require_vetted_host=True)
    except Exception as e:
        raise RuntimeError(f"live fetch {slug}/{stream}: unsafe base URL ({e})")
    headers, auth = _headers_for(slug, imeta, integ, creds)

    # A connector may opt into local cursor filtering only when its catalog has
    # explicitly documented that the cursor is a monotonic *update* watermark.
    # Many APIs expose ``created`` while allowing a record to mutate later; using
    # that as a generic filter would silently miss a changed charge/ticket.  The
    # safe default is therefore to replay the provider page and let engine.py's
    # content-hash gate make unchanged records zero-write/no-KG-work.  Adapters
    # can set safe_incremental_cursor=True as their native delta contract lands.
    safe_cursor = bool(spec.get("safe_incremental_cursor"))

    # analytics export APIs (non-JSON: ZIP/gzip/JSONL) have dedicated handlers
    fmt = spec.get("format")
    cursor_field = meta.get("cursor_field") or spec.get("cursor")
    if fmt == "amplitude_export":
        source = _amplitude_export(base, creds)
        yield from (_delta_records(source, cursor_field, since_cursor) if safe_cursor else source)
        return
    if fmt == "mixpanel_export":
        source = _mixpanel_export(creds)
        yield from (_delta_records(source, cursor_field, since_cursor) if safe_cursor else source)
        return
    if fmt == "mixpanel_engage":
        source = _mixpanel_engage(creds)
        yield from (_delta_records(source, cursor_field, since_cursor) if safe_cursor else source)
        return

    req = spec.get("requires")
    if req == "org":
        ctx["org"] = _resolve_org(base, headers, auth)
        if not ctx["org"]:
            raise RuntimeError("sentry: could not resolve org slug")
    elif req in _PARENT_REQUIRES:
        raise RuntimeError(f"{slug}/{stream}: needs a parent '{req}' id (child stream — sync the parent stream first)")
    elif req == "date_window":
        if slug != "datadog":                             # amplitude/mixpanel export = gzip/JSONL, not JSON
            raise RuntimeError(f"{slug}/{stream}: export API (date-window + non-JSON) not auto-synced")

    # build the request
    if imeta.get("graphql"):                              # Linear GraphQL
        url, method, params, body = base, "POST", {}, {"query": spec.get("graphql")}
        data_key = spec.get("data_key")
    else:
        endpoint = _fill(spec.get("endpoint") or ("/" + stream), ctx)
        url = f"{base.rstrip('/')}/{endpoint.lstrip('/')}"
        method = (spec.get("method") or "GET").upper()
        params = dict(spec.get("params") or {"limit": LIVE_PAGE_SIZE})
        body = spec.get("body")
        data_key = spec.get("data_key") or spec.get("list_key")
        if req == "date_window" and slug == "datadog":    # provide a recent window for v2 events
            import time as _t
            now = int(_t.time() * 1000)
            params["filter[from]"] = str(now - 30 * 86400000)
            params["filter[to]"] = str(now)

    pagination = (spec.get("pagination") or integ.get("pagination") or "").lower()
    emitted, page = 0, 0
    next_url, next_cursor = url, None
    # SEC-010: redirects are NOT followed (a 30x could point at an internal host); each next_url
    # (incl. server-supplied Link-header pages) is re-validated, and auth is sent ONLY to the
    # vetted integration host.
    with httpx.Client(timeout=LIVE_TIMEOUT, follow_redirects=False,
                      transport=_PinnedTransport()) as client:
        while next_url and page < LIVE_MAX_PAGES and emitted < LIVE_MAX_RECORDS:
            page += 1
            try:
                hop_vetted = assert_request_url_safe(next_url, cat_base, require_vetted_host=True)
            except Exception as e:
                raise RuntimeError(f"live fetch {slug}/{stream}: unsafe request URL ({e})")
            req_auth = auth if hop_vetted else None
            req_headers = headers if hop_vetted else {}
            p = dict(params)
            if "starting_after" in pagination and next_cursor:
                p["starting_after"] = next_cursor
            if "page" in pagination and "cursor" not in pagination and "link" not in pagination:
                p["page"] = page
            if method == "POST":
                r = client.post(next_url, headers=req_headers, auth=req_auth, json=body)
            else:
                r = client.get(next_url, headers=req_headers, auth=req_auth, params=p)
            if r.status_code >= 400:
                raise RuntimeError(f"live fetch {slug}/{stream} HTTP {r.status_code}: {r.text[:80]}")
            try:
                recs = _extract(r.json(), data_key)
            except Exception:
                raise RuntimeError(f"live fetch {slug}/{stream}: non-JSON response")
            if not recs:
                break
            # Keep pagination driven by the raw page, not only the new records;
            # a page that is wholly older than the local watermark may still be
            # followed by a provider whose ordering is not guaranteed.  This is
            # intentionally conservative: the write engine's content hash turns
            # replayed overlap into a no-op while avoiding data loss.
            for rec in recs:
                if not safe_cursor or _at_or_after_watermark(rec, cursor_field, since_cursor):
                    yield rec
                emitted += 1
                next_cursor = rec.get("id") or next_cursor
                if emitted >= LIVE_MAX_RECORDS:
                    break
            if "link" in pagination:                      # GitHub/Sentry Link header (rel="next")
                nxt = None
                for part in r.headers.get("link", "").split(","):
                    if 'rel="next"' not in part:
                        continue
                    if 'results="false"' in part.replace(" ", ""):   # Sentry: no more pages
                        continue
                    nxt = part[part.find("<") + 1:part.find(">")]
                next_url = nxt
            elif method == "GET" and ("starting_after" in pagination or "page" in pagination):
                next_url = url if (len(recs) >= LIVE_PAGE_SIZE) else None
            else:
                next_url = None                           # single page (cursor styles we don't deep-paginate yet)


def fetch_from_snapshot(slug, stream, since_cursor=None, cursor_field=None, safe_cursor=False):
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
        if isinstance(pl, dict) and (not safe_cursor or _at_or_after_watermark(pl, cursor_field, since_cursor)):
            yield pl
