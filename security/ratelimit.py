"""security.ratelimit — a process-local sliding-window rate limiter + FastAPI dependency.

Mitigates brute-force (login/signup) and resource-exhaustion DoS (investigation / extraction /
scrape / bulk endpoints). NOTE: this is in-process (per-worker). The app runs a SINGLE uvicorn
worker (see livechat realtime requirement), so a process-local limiter is effective today; for a
multi-worker / multi-instance deployment, back this with Redis. Disabled when RATELIMIT_ENABLED=0.

Usage in a route:
    from security.ratelimit import rate_limit
    @app.post("/api/x", dependencies=[Depends(rate_limit("x", limit=10, window=60))])

Or imperatively:
    from security.ratelimit import check
    check(f"login:{email}", limit=5, window=300)   # raises HTTPException(429) when exceeded
"""
import os
import threading
import time
from collections import defaultdict, deque

_ENABLED = os.environ.get("RATELIMIT_ENABLED", "1").strip() not in ("0", "false", "no")
_lock = threading.Lock()
_hits = defaultdict(deque)  # key -> deque[timestamps]
_MAX_KEYS = 50000  # backstop against unbounded growth


def _client_key(request, scope):
    try:
        ip = request.client.host if request and request.client else "unknown"
    except Exception:
        ip = "unknown"
    # Honor X-Forwarded-For ONLY when the socket peer is a configured trusted proxy — otherwise any
    # client can spoof XFF to rotate its rate-limit bucket and bypass the throttle. With no proxy
    # configured (the single-instance default) the socket peer is used, unchanged.
    trusted = {p.strip() for p in os.environ.get("TRUSTED_PROXY_IPS", "").split(",") if p.strip()}
    if trusted:
        try:
            peer = request.client.host if request and request.client else ""
            if peer in trusted:
                fwd = request.headers.get("x-forwarded-for")
                if fwd:
                    ip = fwd.split(",")[0].strip() or ip
        except Exception:
            pass
    return f"{scope}:{ip}"


def allowed(key, limit, window):
    """Return True if `key` is under `limit` events in the trailing `window` seconds, recording
    this event. Thread-safe."""
    if not _ENABLED:
        return True
    now = time.time()
    cutoff = now - window
    with _lock:
        if len(_hits) > _MAX_KEYS:
            _hits.clear()
        dq = _hits[key]
        while dq and dq[0] < cutoff:
            dq.popleft()
        if len(dq) >= limit:
            return False
        dq.append(now)
        return True


def check(key, limit, window):
    """Imperative guard — raises HTTPException(429) when the key exceeds the limit."""
    if not allowed(key, limit, window):
        from fastapi import HTTPException
        raise HTTPException(status_code=429, detail="Too many requests — please slow down.")


def rate_limit(scope, limit, window):
    """FastAPI dependency factory. Keys by client IP within `scope`."""
    # FastAPI needs the Request injected; declare it via signature.
    from fastapi import Request

    def _dependency(request: Request):
        key = _client_key(request, scope)
        if not allowed(key, limit, window):
            from fastapi import HTTPException
            raise HTTPException(status_code=429, detail="Too many requests — please slow down.")
        return True

    return _dependency
