"""security.net_guard — SSRF protection for any server-side outbound fetch.

Threat: a user can supply a URL (scrape target, integration base_url, link to unfurl, page to
read) that points at an INTERNAL resource — 127.0.0.1, 169.254.169.254 (cloud metadata),
10.x/192.168.x (internal services), or file:// — to read internal data or pivot. This module
blocks that by resolving every host and rejecting any URL whose resolved IPs are not all globally
routable, and by re-validating EVERY hop of a redirect chain (defeats redirect-to-internal).

DNS-rebinding / TOCTOU note: a plain validate-then-fetch (call ``assert_public_url``, then connect
with a SEPARATE client that re-resolves DNS) does NOT by itself defeat time-based DNS rebinding —
the address that was validated is not guaranteed to be the one actually dialed. To close that gap a
connect path must PIN the validated IP: use ``safe_get`` (it re-checks the real peer IP after
connect and aborts on a non-public address), or call ``resolve_public_ip`` and dial the returned IP
with the original Host header + TLS SNI.

Usage:
    from security.net_guard import assert_public_url, resolve_public_ip, SsrfError, safe_get
    assert_public_url(user_url)                 # raises SsrfError if internal/blocked
    pinned_ip = resolve_public_ip(user_url)     # validated IP to connect to (None in dev bypass)
    resp = safe_get(user_url, timeout=10)       # validates + pins peer IP + follows redirects safely

Fail CLOSED: anything that can't be proven public (parse error, resolution failure) is rejected.
Set NET_GUARD_ALLOW_PRIVATE=1 ONLY for local dev against localhost services.
"""
import ipaddress
import os
import socket
from urllib.parse import urlsplit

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
    if ip.version == 6:
        # IPv6 belt-and-suspenders: Python's ipaddress does NOT flag the deprecated site-local
        # range fec0::/10 (RFC 3879) as private/reserved, so it slips through the is_global check
        # below — reject it explicitly (mirrors the IPv4 169.254/100.64 handling above). The
        # documentation ranges are also covered here so the guard holds across Python versions that
        # may not classify them as private. ULA fc00::/7 and link-local fe80::/10 are already
        # rejected by the is_private/is_link_local checks above.
        for _net in ("fec0::/10", "2001:db8::/32", "3fff::/20"):
            if ip in ipaddress.ip_network(_net):
                return False
        # IPv4-mapped IPv6 (::ffff:127.0.0.1) — unwrap and re-check.
        if ip.ipv4_mapped is not None:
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


def _validate_host(host, *, allow_private):
    """Resolve + validate a host ONCE and return a single PINNED public IP to connect to.

    Returns None for the pinned IP only when `allow_private` bypasses validation (dev). Raises
    SsrfError if the host is blocked or resolves to any non-public address. Resolving once here and
    handing the caller the exact validated IP is what makes DNS-rebinding/TOCTOU-safe dialing
    possible (the caller connects to THIS ip, not a fresh re-resolution).
    """
    host_l = host.lower().rstrip(".")
    if not allow_private and host_l in _BLOCKED_HOSTNAMES:
        raise SsrfError(f"host '{host}' is blocked")
    if allow_private:
        return None
    # If host is a literal IP, check it directly — it IS the pinned address.
    try:
        ipaddress.ip_address(host_l)
        if not _ip_is_public(host_l):
            raise SsrfError(f"ip {host} is not publicly routable")
        return host_l
    except ValueError:
        pass
    ips = _resolve_ips(host_l)
    if not ips:
        raise SsrfError(f"could not resolve host '{host}'")
    for ip in ips:
        if not _ip_is_public(ip):
            raise SsrfError(f"host '{host}' resolves to non-public ip {ip}")
    # Every resolved IP is public; pin the first so a later connect uses a validated address.
    return ips[0]


def assert_public_url(url, *, allow_private=None, return_ip=False):
    """Validate that `url` is an http(s) URL whose host resolves only to public IPs.

    Raises SsrfError otherwise. This is the single gate every outbound user-influenced fetch
    should call before connecting. Returns True on success (unchanged); pass `return_ip=True` to
    instead get back a single validated public IP to PIN the connection to (None when a dev
    private-bypass is active).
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
    pinned = _validate_host(host, allow_private=allow_private)
    if return_ip:
        return pinned
    return True


def resolve_public_ip(url, *, allow_private=None):
    """Validate `url` and return a single PINNED public IP the caller should dial.

    Additive convenience over ``assert_public_url(..., return_ip=True)``. Connect paths that fetch
    with a SEPARATE client (httpx/requests) should dial THIS ip while preserving the original Host
    header + TLS SNI, so the address that was validated is the address that is dialed (defeats
    DNS-rebinding/TOCTOU). Returns None only when a dev private-bypass is active. Raises SsrfError
    if the URL is unsafe.
    """
    return assert_public_url(url, allow_private=allow_private, return_ip=True)


def _peer_ip(resp):
    """Best-effort extract the actual connected peer IP from a streaming requests.Response.

    Digs through urllib3 internals (attribute paths vary by version) to reach the live socket.
    Returns None if it can't be determined; ``safe_get`` treats a None result as fail-CLOSED
    (rejects the response) so an unverifiable peer never leaks internal content.
    """
    raw = getattr(resp, "raw", None)
    if raw is None:
        return None
    sock = None
    conn = getattr(raw, "_connection", None)
    if conn is not None:
        sock = getattr(conn, "sock", None)
    if sock is None:
        fp = getattr(raw, "_fp", None)
        inner = getattr(getattr(fp, "fp", None), "raw", None)
        sock = getattr(inner, "_sock", None) if inner is not None else None
    if sock is None:
        return None
    try:
        return sock.getpeername()[0]
    except Exception:
        return None


def safe_get(url, *, timeout=15, headers=None, max_bytes=_DEFAULT_MAX_BYTES,
             max_redirects=_MAX_REDIRECTS, stream=False, allow_private=None, **kwargs):
    """requests.get with SSRF validation on the original URL AND every redirect hop.

    Pins against DNS-rebinding/TOCTOU by re-checking the ACTUAL peer IP after connect (aborts if
    the socket landed on a non-public address) and enforces the `max_bytes` body cap. Returns the
    final requests.Response with its body buffered and capped. Raises SsrfError on any unsafe hop
    or oversized body, or RuntimeError if `requests` isn't installed.

    (`stream` is accepted for signature stability but the body is always read+capped internally, so
    the returned Response is a normal buffered response.)
    """
    if requests is None:
        raise RuntimeError("requests not available for safe_get")
    from urllib.parse import urljoin
    current = url
    sess = requests.Session()
    for _hop in range(max_redirects + 1):
        assert_public_url(current, allow_private=allow_private)
        # Force stream=True so we can (a) inspect the real peer IP and (b) cap the body ourselves.
        resp = sess.get(current, timeout=timeout, headers=headers, allow_redirects=False,
                        stream=True, **kwargs)
        # DNS-rebinding pin: the address DNS actually handed this connection must itself be public.
        # requests re-resolves DNS independently at sess.get (a SEPARATE resolution from the
        # assert_public_url validation above), so this post-connect recheck is the TOCTOU defense
        # and MUST fail CLOSED: reject when the peer IP is private OR cannot be introspected
        # (_peer_ip returns None) — returning a body read from an unverifiable/internal peer is the
        # exact rebinding leak this guard exists to stop. Only the explicit dev private-bypass
        # relaxes this.
        dev_bypass = _ALLOW_PRIVATE if allow_private is None else allow_private
        if not dev_bypass:
            peer = _peer_ip(resp)
            if peer is None or not _ip_is_public(peer):
                resp.close()
                raise SsrfError(
                    f"could not verify connected peer ip is public (peer={peer!r}); "
                    "dns rebinding blocked")
        if resp.is_redirect or resp.status_code in (301, 302, 303, 307, 308):
            loc = resp.headers.get("Location")
            resp.close()
            if not loc:
                return resp
            # Resolve relative redirects against the current URL; the next hop is re-validated.
            current = urljoin(current, loc)
            continue
        # Enforce the body cap: reject early on Content-Length, then stream-read up to max_bytes.
        clen = resp.headers.get("Content-Length")
        if clen and clen.strip().isdigit() and int(clen) > max_bytes:
            resp.close()
            raise SsrfError(f"response Content-Length exceeds max_bytes ({max_bytes})")
        total = 0
        chunks = []
        try:
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > max_bytes:
                    raise SsrfError(f"response body exceeds max_bytes ({max_bytes})")
                chunks.append(chunk)
        finally:
            resp.close()
        resp._content = b"".join(chunks)
        resp._content_consumed = True
        return resp
    raise SsrfError("too many redirects")


def is_public_url(url):
    """Boolean convenience wrapper — True when assert_public_url would pass."""
    try:
        assert_public_url(url)
        return True
    except SsrfError:
        return False
