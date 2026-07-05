"""act.sentry_push — OPTIONAL commit-association: register a task's merged commits with Sentry.

The Sentry gate's PRIMARY commit-confirmation is the READ side (act/sentry_gate scores an issue whose
text contains one of the task-branch commit SHAs — no external call). This module is the WRITE side: on
merge it creates/updates a Sentry RELEASE (version == task.version) and associates the branch's commits
(`refs`) + a deploy, so Sentry can compute its OWN suspect-commits.

FLAG-GATED OFF by default (`ACT_SENTRY_PUSH_COMMITS=1` to enable) because it makes an OUTWARD write to a
real Sentry org — enable only when a real Sentry release pipeline is desired. Best-effort: NEVER raises;
writes a receipt to gate.sentry.commits_pushed. Reuses the ingest Sentry creds + SSRF host guard.
"""
import os
import httpx

try:
    from ingest.engine import _load_integration_auth as _ingest_auth
except Exception:  # pragma: no cover
    _ingest_auth = None
try:
    from ingest.live_fetch import assert_request_url_safe as _ssrf_ok
except Exception:  # pragma: no cover
    _ssrf_ok = None

ENABLED = os.environ.get("ACT_SENTRY_PUSH_COMMITS", "0") not in ("0", "false", "False", "")
SENTRY_API = "https://sentry.io/api/0"
TIMEOUT = float(os.environ.get("ACT_SENTRY_PUSH_TIMEOUT", "12"))


def _creds():
    if _ingest_auth is None:
        return {}
    try:
        _i, c = _ingest_auth("sentry")
        return c or {}
    except Exception:
        return {}


def _post(path, token, body):
    url = SENTRY_API + path
    if _ssrf_ok is not None:
        try:
            _ssrf_ok(url, SENTRY_API, require_vetted_host=True)
        except Exception:
            return None
    try:
        r = httpx.post(url, headers={"Authorization": f"Bearer {token}"}, json=body, timeout=TIMEOUT)
        return r
    except Exception:
        return None


def push_release_commits(task):
    """Create a Sentry release for task.version + associate the branch commits (refs). Returns a receipt
    {ok, version, count, at} or {ok:False, reason}. Best-effort — flag-gated, never raises."""
    if not ENABLED:
        return {"ok": False, "reason": "disabled"}
    g = task.get("git") or {}
    version = (task.get("version") or "").strip()
    repo = (g.get("repo_full_name") or g.get("repo") or "").strip()
    commits = [c for c in (g.get("commits") or []) if c.get("sha")]
    if not (version and repo and commits):
        return {"ok": False, "reason": "missing version/repo/commits"}
    creds = _creds()
    token = (creds.get("access_token") or creds.get("token") or "").strip()
    org = (creds.get("org") or creds.get("organization") or os.environ.get("ACT_SENTRY_ORG", "")).strip()
    if not (token and org):
        return {"ok": False, "reason": "sentry not connected / no org"}
    head = commits[0]["sha"]
    body = {"version": version, "projects": [p for p in [(creds.get("project") or os.environ.get("ACT_SENTRY_PROJECT", ""))] if p] or ["default"],
            "refs": [{"repository": repo, "commit": head}]}
    r = _post(f"/organizations/{org}/releases/", token, body)
    ok = bool(r is not None and 200 <= r.status_code < 300)
    from datetime import datetime, timezone
    return {"ok": ok, "version": version, "count": len(commits),
            "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"),
            "reason": "" if ok else (f"http {r.status_code}" if r is not None else "unreachable")}
