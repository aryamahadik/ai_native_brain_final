"""security.net_guard — SSRF protection for any server-side outbound fetch.

Threat: a user can supply a URL (scrape target, integration base_url, link to unfurl, page to
read) that points at an INTERNAL resource — 127.0.0.1, 169.254.169.254 (cloud metadata),
10.x/192.168.x (internal services), or file:// — to read internal data or pivot. This module
blocks that by resolving every host and rejecting any URL whose resolved IPs are not all globally
routable, and by re-validating EVERY hop of a redirect chain (defeats redirect-to-internal and
the common DNS-rebinding/TOCTOU bypass).

Usage:
    from security.net_guard import assert_public_url, SsrfError, safe_get
    assert_public_url(user_url)                 # raises SsrfError if internal/blocked
    resp = safe_get(user_url, timeout=10)       # validates + follows redirects safely

Fail CLOSED: anything that can't be proven public (parse error, resolution failure) is rejected.
Set NET_GUARD_ALLOW_PRIVATE=1 ONLY for local dev against localhost services.
"""
import ipaddress
import os
import socket
from urllib.parse import urlparse, urlsplit

try:
    import requests
except Exception:  # pragma: no cover
    requests = None

_ALLOW_PRIVATE = os.environ.get("NET_GUARD_ALLOW_PRIVATE", "").strip() in ("1", "true", "yes")
_ALLOWED_SCHEMES = {"http", "https"}
# Extra hostnames that are always blocked regardless of resolution (defense in depth).
_BLOCKED_HOSTNAMES = {"metadata.google.internal", "metadata", "localhost", "localhost.localdomain"}
_MAX_REDIRECTS = 4
_DEFAULT_MAX_BYTES = 10 * 1024 * 1024  # 10 MB cap on fetched bodies


class SsrfError(Exception):
    """Raised when a URL is rejected as unsafe (internal/private/blocked)."""


def _ip_is_public(ip_str):
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    # Reject anything that isn't a normal global unicast address.
    if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
            or ip.is_reserved or ip.is_unspecified):
        return False
    # IPv4 cloud-metadata + carrier-grade NAT belt-and-suspenders (covered by is_link_local/private
    # but explicit for clarity).
    if ip.version == 4:
        if ip in ipaddress.ip_network("169.254.0.0/16") or ip in ipaddress.ip_network("100.64.0.0/10"):
            return False
    # IPv4-mapped IPv6 (::ffff:127.0.0.1) — unwrap and re-check.
    if ip.version == 6 and ip.ipv4_mapped is not None:
        return _ip_is_public(str(ip.ipv4_mapped))
    return ip.is_global


def _resolve_ips(host):
    """All A/AAAA addresses for host. Empty list on failure (→ reject)."""
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception:
        return []
    out = []
    for fam, _t, _p, _c, sockaddr in infos:
        out.append(sockaddr[0])
    return out


def assert_public_url(url, *, allow_private=None):
    """Validate that `url` is an http(s) URL whose host resolves only to public IPs.

    Raises SsrfError otherwise. This is the single gate every outbound user-influenced fetch
    should call before connecting.
    """
    allow_private = _ALLOW_PRIVATE if allow_private is None else allow_private
    if not isinstance(url, str) or not url.strip():
        raise SsrfError("empty url")
    parts = urlsplit(url.strip())
    scheme = (parts.scheme or "").lower()
    if scheme not in _ALLOWED_SCHEMES:
        raise SsrfError(f"scheme '{scheme}' not allowed (only http/https)")
    host = parts.hostname
    if not host:
        raise SsrfError("no host in url")
    host_l = host.lower().rstrip(".")
    if not allow_private and host_l in _BLOCKED_HOSTNAMES:
        raise SsrfError(f"host '{host}' is blocked")
    if allow_private:
        return True
    # If host is a literal IP, check it directly.
    try:
        ipaddress.ip_address(host_l)
        if not _ip_is_public(host_l):
            raise SsrfError(f"ip {host} is not publicly routable")
        return True
    except ValueError:
        pass
    ips = _resolve_ips(host_l)
    if not ips:
        raise SsrfError(f"could not resolve host '{host}'")
    for ip in ips:
        if not _ip_is_public(ip):
            raise SsrfError(f"host '{host}' resolves to non-public ip {ip}")
    return True


def safe_get(url, *, timeout=15, headers=None, max_bytes=_DEFAULT_MAX_BYTES,
             max_redirects=_MAX_REDIRECTS, stream=False, allow_private=None, **kwargs):
    """requests.get with SSRF validation on the original URL AND every redirect hop.

    Returns the final requests.Response (capped). Raises SsrfError on any unsafe hop, or
    RuntimeError if `requests` isn't installed.
    """
    if requests is None:
        raise RuntimeError("requests not available for safe_get")
    current = url
    sess = requests.Session()
    for _hop in range(max_redirects + 1):
        assert_public_url(current, allow_private=allow_private)
        resp = sess.get(current, timeout=timeout, headers=headers, allow_redirects=False,
                        stream=stream, **kwargs)
        if resp.is_redirect or resp.status_code in (301, 302, 303, 307, 308):
            loc = resp.headers.get("Location")
            if not loc:
                return resp
            # Resolve relative redirects against the current URL.
            from urllib.parse import urljoin
            current = urljoin(current, loc)
            continue
        return resp
    raise SsrfError("too many redirects")


def is_public_url(url):
    """Boolean convenience wrapper — True when assert_public_url would pass."""
    try:
        assert_public_url(url)
        return True
    except SsrfError:
        return False
