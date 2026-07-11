"""initiatives.source_links — build a deep link to the ORIGINAL record per integration, for the
clickable signal rows in an initiative cluster. Payload-FIRST (most integrations already carry a URL);
construct from the subdomain/external_id only where known. Returns None (never a fake link) when not
derivable — the UI hides the link. Covers all 18 integrations; analytics tools (amplitude / mixpanel /
posthog) have no native per-record URL → None.
"""


def _g(payload, *keys):
    for k in keys:
        v = payload.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return None


def _http_url(u):
    """Return u only if it is an absolute http(s) URL; else None. A 3rd-party payload URL field
    (e.g. github html_url) becomes a clickable href, so reject javascript:/data:/other schemes."""
    if not isinstance(u, str):
        return None
    s = u.strip()
    low = s.lower()
    if low.startswith("http://") or low.startswith("https://"):
        return s
    return None


# integrations whose payload already carries a usable URL field (in priority order)
_DIRECT = {
    "gitlab": ("web_url",), "linear": ("url",), "sentry": ("permalink", "url"),
    "notion": ("url",), "github": ("html_url",), "teams": ("webUrl",),
    "gdrive": ("webViewLink", "alternateLink"), "figma": ("url",), "zendesk": ("url",),
    "datadog": ("url", "html_url"), "intercom": ("url",), "confluence": ("url", "_links_webui"),
}


def build_source_url(integration, stream, external_id, payload, auth=None):
    """auth = {subdomain, cloud_id, cloud_domain, workspace} for this integration (from connections)."""
    ig = (integration or "").lower()
    payload = payload if isinstance(payload, dict) else {}
    auth = auth if isinstance(auth, dict) else {}

    if ig in _DIRECT:
        u = _http_url(_g(payload, *_DIRECT[ig]))
        if u:
            return u

    sub = auth.get("subdomain") or auth.get("workspace") or auth.get("cloud_id")
    if ig == "jira":
        key = _g(payload, "key")
        if not key and isinstance(payload.get("fields"), dict):
            key = _g(payload["fields"], "key")
        if key and sub:
            return f"https://{sub}.atlassian.net/browse/{key}"
    if ig == "zendesk" and external_id and sub:
        return f"https://{sub}.zendesk.com/agent/tickets/{external_id}"
    if ig == "confluence" and external_id:
        cloud = auth.get("cloud_domain") or (f"{sub}.atlassian.net" if sub else None)
        if cloud:
            return f"https://{cloud}/wiki/pages/viewpage.action?pageId={external_id}"
    # amplitude / mixpanel / posthog / slack(needs ts+channel) / others without a derivable record URL
    return None
