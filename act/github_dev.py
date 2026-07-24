"""act.github_dev — the Jira-style Development panel backend: real GitHub branch/commit/PR/build tracking.

Powers the task Development panel (Open-in-coding-tool · Create branch · N commits · N pull requests
[MERGED] · N builds failing [Fix] · Merge). Uses the ALREADY-CONNECTED GitHub PAT (stored globally in
`connections.auth_config`, integrations are workspace-shared per §0x) to call the GitHub REST API:
create a branch, list a branch's commits/PRs, read CI (Actions/check-runs), and merge the branch. Every
call is receipt-carrying and NEVER raises into the caller (returns {ok, error}). Degrades to a DEMO stamp
when GitHub isn't reachable/authorized, so the flow never hard-breaks (mirrors the Sentry gate's demo seam).

SECURITY: every request goes to api.github.com ONLY (fixed host — no SSRF). The two MUTATING ops
(create_branch, merge_branch) are triggered exclusively by an explicit user button click (the consent),
and merge only ever targets the task's OWN branch into a caller-chosen base.

The commits this collects are also what the Sentry gate reads as suspect-commits (commit-confirmed
attribution) and what a merge pushes to Sentry via set_commits (see act/sentry_release.py).
"""
import os
import re
import json
import httpx

from brain import arcade

# canonical (decrypting) creds reader + the SSRF/host guard — reuse the ingest layer, don't duplicate.
try:
    from ingest.engine import _load_integration_auth as _ingest_auth
except Exception:  # pragma: no cover
    _ingest_auth = None
try:
    from ingest.live_fetch import assert_request_url_safe as _ssrf_ok
except Exception:  # pragma: no cover
    _ssrf_ok = None

GITHUB_API = "https://api.github.com"
GLOBAL_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")     # integrations/connections are global-pinned
GH_TIMEOUT = float(os.environ.get("ACT_GH_TIMEOUT", "12"))
GH_COMMITS_CAP = int(os.environ.get("ACT_GH_COMMITS_CAP", "30"))
_HEADERS = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
_SLUG_RX = re.compile(r"[^a-z0-9]+")
_REPO_URL_RX = re.compile(r"github\.com[:/]+([^/]+)/([^/#?]+?)(?:\.git)?(?:/|$)", re.I)

# ── outbound client: pin every dial to net_guard's validated public IP (F042/SEC-010 parity) ──────
# api.github.com is a fixed, low-risk host, but for consistency with the rest of the outbound layer
# (ingest.live_fetch._PinnedTransport) the client dials the EXACT IP net_guard validated instead of
# letting httpx INDEPENDENTLY re-resolve the name at connect time — closing the DNS-rebinding/TOCTOU
# gap. The real host is kept as TLS SNI so cert validation is unchanged; a dev private-bypass
# (resolve_public_ip -> None) leaves the request untouched. Falls back to a plain client if
# net_guard/transport is unavailable, so the GitHub calls never hard-break.
try:
    from security.net_guard import resolve_public_ip as _pin_ip
except Exception:  # pragma: no cover
    _pin_ip = None


class _PinnedTransport(httpx.HTTPTransport):
    def handle_request(self, request):
        if _pin_ip is not None:
            host = request.url.host
            pinned = _pin_ip(str(request.url))           # raises SsrfError if unsafe; None in dev bypass
            if pinned and host and host != pinned:
                ext = dict(request.extensions or {})
                ext.setdefault("sni_hostname", host)     # keep TLS SNI + cert hostname on the real host
                request.extensions = ext
                request.url = request.url.copy_with(host=pinned)   # dial the validated IP (Host unchanged)
        return super().handle_request(request)


def _pinned_client():
    """An httpx.Client whose every request is pinned to its net_guard-validated IP (F042/SEC-010)."""
    try:
        return httpx.Client(timeout=GH_TIMEOUT, follow_redirects=False, transport=_PinnedTransport())
    except Exception:  # pragma: no cover — never break the GitHub calls over a transport hiccup
        return httpx.Client(timeout=GH_TIMEOUT, follow_redirects=False)


# ── credentials (the connected GitHub PAT, read once per call from global connections) ───────────
def _scoped_github_connection(rows):
    """Pick the github connection row for the CALLER'S ACTIVE workspace (P4/SEC-008 cross-tenant
    isolation): prefer the active-workspace-owned row, then a legacy-global (NULL workspace_id) row for
    pre-isolation shared connections — NEVER an arbitrary cross-tenant row (which would hand another
    workspace's write-capable PAT to this workspace's branch-create / merge / repo-enumeration ops).
    Mirrors ingest.engine._resolve_connection. When there is no active workspace (auth off / single-user
    dev) the first row is returned, matching the prior behavior."""
    from ingest import scope
    try:
        from auth import context as _ctx
        wid, uid = _ctx.active_workspace_id(), _ctx.active_user()
    except Exception:
        wid = uid = None
    # SOC 2 fail-closed: never hand a write-capable PAT across tenants. An unscoped multi-tenant
    # resolve returns None rather than "the first workspace's" GitHub credential.
    try:
        eff = scope.effective_wid(wid)
    except scope.CrossTenantDenied:
        return None
    for r in rows:   # owner's own private connection wins, from any workspace
        if r.get("owner_only") and r.get("owner_user_id") and r.get("owner_user_id") == uid:
            return r
    shared = [r for r in rows if not r.get("owner_only")]
    if eff is None:                      # genuine single-tenant (zero workspaces) — legacy behavior
        return shared[0] if shared else None
    owned = [r for r in shared if r.get("workspace_id") == eff]
    return owned[0] if owned else None


def _token():
    """The connected GitHub PAT (decrypted), or '' when GitHub isn't connected. Prefers the canonical
    ingest reader (handles at-rest encryption + workspace scoping); falls back to a direct read that is
    ALSO scoped to the active workspace (never an arbitrary cross-tenant credential)."""
    if _ingest_auth is not None:
        try:
            _integ, creds = _ingest_auth("github")
            tok = (creds.get("access_token") or creds.get("token") or creds.get("pat") or "").strip()
            if tok:
                return tok
        except Exception:
            pass
    try:
        rows = arcade.query_on(GLOBAL_DB,
            "SELECT auth_config, workspace_id FROM connections WHERE integration_slug = 'github'")
    except Exception:
        return ""
    if not rows:
        return ""
    conn = _scoped_github_connection(rows)
    if not conn:
        return ""
    ac = conn.get("auth_config")
    if isinstance(ac, str):
        try:
            ac = json.loads(ac)
        except Exception:
            ac = {}
    if not isinstance(ac, dict):
        return ""
    return (ac.get("access_token") or ac.get("token") or ac.get("pat") or "").strip()


def connected():
    return bool(_token())


def _gh(method, path, *, token=None, params=None, body=None):
    """One authenticated GitHub REST call to api.github.com (fixed host — no SSRF). Returns
    {ok, status, data, error}. Never raises."""
    tok = token or _token()
    if not tok:
        return {"ok": False, "status": 0, "data": None, "error": "GitHub not connected"}
    url = GITHUB_API + (path if path.startswith("/") else "/" + path)
    if _ssrf_ok is not None:                                  # defense-in-depth: pin the host to api.github.com
        try:
            _ssrf_ok(url, GITHUB_API, require_vetted_host=True)
        except Exception as e:
            return {"ok": False, "status": 0, "data": None, "error": f"blocked: {e}"}
    headers = {**_HEADERS, "Authorization": f"Bearer {tok}"}
    try:
        with _pinned_client() as c:                       # dials the net_guard-validated IP (no re-resolve)
            r = c.request(method, url, headers=headers, params=params, json=body)
    except Exception as e:
        return {"ok": False, "status": 0, "data": None, "error": f"github unreachable: {e}"}
    try:
        data = r.json()
    except Exception:
        data = None
    ok = 200 <= r.status_code < 300
    err = "" if ok else ((data or {}).get("message") if isinstance(data, dict) else f"HTTP {r.status_code}")
    return {"ok": ok, "status": r.status_code, "data": data, "error": err or ""}


# ── repo resolution ──────────────────────────────────────────────────────────────────────────────
def parse_repo(s):
    """'owner/repo' or a github URL → (owner, repo), else (None, None)."""
    if not s:
        return None, None
    s = s.strip()
    m = _REPO_URL_RX.search(s)
    if m:
        return m.group(1), m.group(2)
    if "/" in s and " " not in s:
        a, b = s.split("/", 1)
        b = b.split("/")[0].replace(".git", "")
        if a and b:
            return a, b
    return None, None


def task_repo(task, initiative=None):
    """(owner, repo) for a task: task.git.repo_full_name → task.git.repo → initiative.code_repo → env."""
    g = task.get("git") or {}
    for cand in (g.get("repo_full_name"), g.get("repo"), g.get("full_name"),
                 (initiative or {}).get("code_repo"), os.environ.get("ACT_GH_DEFAULT_REPO", "")):
        o, r = parse_repo(cand)
        if o and r:
            return o, r
    return None, None


def sanitize_ref(name):
    """Make a git-ref-safe branch name (git check-ref-format rules): lower, spaces/illegal → '-', no
    leading/trailing/double slashes or dots, capped. Returns '' if nothing usable remains."""
    n = (name or "").strip().lower()
    n = re.sub(r"[^a-z0-9/_.-]+", "-", n)          # allowed: alnum / _ . - and path '/'
    n = re.sub(r"/{2,}", "/", n).strip("/-.")       # no // and no leading/trailing sep
    n = re.sub(r"\.{2,}", ".", n).replace("@{", "-").replace("..", ".")
    return n[:120].strip("/-.")


def list_repos(limit=100):
    """The connected account's push-able repos, for the Create-branch picker. [{full_name,default_branch,private}]."""
    res = _gh("GET", "/user/repos", params={"per_page": min(limit, 100), "sort": "updated", "affiliation": "owner,collaborator,organization_member"})
    if not res["ok"] or not isinstance(res["data"], list):
        return []
    out = []
    for x in res["data"]:
        if (x.get("permissions") or {}).get("push"):
            out.append({"full_name": x.get("full_name"), "default_branch": x.get("default_branch") or "main",
                        "private": bool(x.get("private"))})
    return out


def _default_branch(owner, repo, token=None):
    res = _gh("GET", f"/repos/{owner}/{repo}", token=token)
    return (res["data"] or {}).get("default_branch") if res["ok"] else None


# ── branch naming ────────────────────────────────────────────────────────────────────────────────
def suggest_branch(task):
    """Jira-style default branch name: <type>/<task_ref>-<kebab-title> (sanitized, capped)."""
    kind = "bug" if task.get("kind") == "subbug" else "feat"
    ref = (task.get("task_ref") or task.get("human_id") or "task").strip().lower()
    slug = _SLUG_RX.sub("-", (task.get("title") or "").lower()).strip("-")[:40].strip("-")
    name = f"{kind}/{ref}" + (f"-{slug}" if slug else "")
    return name[:120]


# ── CREATE BRANCH (mutating — user-triggered) ──────────────────────────────────────────────────────
def create_branch(owner, repo, branch, base=None):
    """Create `branch` off `base` (default branch if None) via the Git refs API. Idempotent-ish: an
    existing branch (422) is treated as OK (already linked). Returns {ok, branch, base, sha, url, error}."""
    tok = _token()
    if not tok:
        return {"ok": False, "error": "GitHub not connected", "demo": True}
    base = base or _default_branch(owner, repo, tok) or "main"
    ref = _gh("GET", f"/repos/{owner}/{repo}/git/ref/heads/{base}", token=tok)
    if not ref["ok"]:
        return {"ok": False, "error": f"base '{base}' not found: {ref['error']}"}
    base_sha = (((ref["data"] or {}).get("object")) or {}).get("sha")
    if not base_sha:
        return {"ok": False, "error": "could not resolve base SHA"}
    mk = _gh("POST", f"/repos/{owner}/{repo}/git/refs", token=tok,
             body={"ref": f"refs/heads/{branch}", "sha": base_sha})
    if mk["ok"]:
        return {"ok": True, "branch": branch, "base": base, "sha": base_sha,
                "url": f"https://github.com/{owner}/{repo}/tree/{branch}", "created": True}
    if mk["status"] == 422:                                   # already exists → link it, not an error
        return {"ok": True, "branch": branch, "base": base, "sha": base_sha,
                "url": f"https://github.com/{owner}/{repo}/tree/{branch}", "created": False, "existed": True}
    return {"ok": False, "error": mk["error"] or "create failed", "status": mk["status"]}


# ── TRACK: commits / PRs / builds for a branch (read-only) ─────────────────────────────────────────
def _commits(owner, repo, branch, token):
    """Returns the commit list, or None if the GitHub call FAILED (distinct from [] = genuinely empty) so
    a transient error doesn't wipe previously-synced commits at the caller."""
    res = _gh("GET", f"/repos/{owner}/{repo}/commits", token=token,
              params={"sha": branch, "per_page": GH_COMMITS_CAP})
    if not res["ok"] or not isinstance(res["data"], list):
        return None
    out = []
    for c in res["data"]:
        cm = c.get("commit") or {}
        out.append({"sha": c.get("sha"), "short": (c.get("sha") or "")[:7],
                    "message": (cm.get("message") or "").split("\n")[0][:160],
                    "author": ((cm.get("author") or {}).get("name")) or ((c.get("author") or {}).get("login")),
                    "date": (cm.get("author") or {}).get("date"), "url": c.get("html_url")})
    return out


def _pulls(owner, repo, branch, token):
    """PR list, or None on a failed call (vs [] = no PRs)."""
    res = _gh("GET", f"/repos/{owner}/{repo}/pulls", token=token,
              params={"head": f"{owner}:{branch}", "state": "all", "per_page": 20})
    if not res["ok"] or not isinstance(res["data"], list):
        return None
    out = []
    for p in res["data"]:
        merged = bool(p.get("merged_at"))
        out.append({"number": p.get("number"), "title": (p.get("title") or "")[:160],
                    "state": "merged" if merged else (p.get("state") or "open"),
                    "merged": merged, "merged_at": p.get("merged_at"), "url": p.get("html_url"),
                    "base": (p.get("base") or {}).get("ref")})
    return out


def _checks(owner, repo, ref, token):
    """CI build rollup for a commit ref: {total, passing, failing, pending, url} or None on a failed call.
    Uses check-runs; a failing/timed-out/cancelled conclusion counts as a failing build; 'url' = a failing
    run to Fix."""
    if not ref:
        return {"total": 0, "passing": 0, "failing": 0, "pending": 0, "url": ""}
    res = _gh("GET", f"/repos/{owner}/{repo}/commits/{ref}/check-runs", token=token, params={"per_page": 50})
    if not res["ok"] or not isinstance(res["data"], dict):
        return None
    runs = (res["data"].get("check_runs") or [])
    passing = failing = pending = 0
    fix_url = ""
    for r in runs:
        concl = (r.get("conclusion") or "").lower()
        status = (r.get("status") or "").lower()
        if status != "completed":
            pending += 1
        elif concl in ("success", "neutral", "skipped"):
            passing += 1
        elif concl in ("failure", "timed_out", "cancelled", "action_required", "startup_failure"):
            failing += 1
            fix_url = fix_url or r.get("html_url") or r.get("details_url") or ""
        else:
            pending += 1
    return {"total": len(runs), "passing": passing, "failing": failing, "pending": pending, "url": fix_url}


def track_branch(owner, repo, branch):
    """Live GitHub state for a branch → {ok, commits[], pull_requests[], checks{}, open_in_tool, error}."""
    tok = _token()
    if not tok:
        return {"ok": False, "error": "GitHub not connected"}
    commits = _commits(owner, repo, branch, tok)
    pulls = _pulls(owner, repo, branch, tok)
    head = commits[0]["sha"] if commits else branch
    checks = _checks(owner, repo, head, tok)
    return {"ok": True, "repo": f"{owner}/{repo}", "branch": branch,
            "commits": commits, "pull_requests": pulls, "checks": checks,
            "open_in_tool": f"https://github.dev/{owner}/{repo}/tree/{branch}",
            "branch_url": f"https://github.com/{owner}/{repo}/tree/{branch}"}


# ── MERGE (mutating — user-triggered) ──────────────────────────────────────────────────────────────
def merge_branch(owner, repo, branch, base=None, *, title=None, method="merge"):
    """Merge `branch` → `base`. Prefers a PR (opens one if none exists, then merges it) so the merge shows
    in the PR list + carries commits to Sentry; falls back to the direct /merges API. Returns
    {ok, merged, merge_sha, pr_number, pr_url, base, error}."""
    tok = _token()
    if not tok:
        return {"ok": False, "error": "GitHub not connected", "demo": True}
    base = base or _default_branch(owner, repo, tok) or "main"
    if base == branch:
        return {"ok": False, "error": "base and branch are the same"}
    # find an open PR for this branch, else open one
    existing = _gh("GET", f"/repos/{owner}/{repo}/pulls", token=tok,
                   params={"head": f"{owner}:{branch}", "state": "open", "per_page": 5})
    pr = (existing["data"][0] if existing["ok"] and existing["data"] else None)
    if not pr:
        opened = _gh("POST", f"/repos/{owner}/{repo}/pulls", token=tok,
                     body={"title": title or f"Merge {branch}", "head": branch, "base": base,
                           "body": "Opened from the Vernais Development panel."})
        if opened["ok"]:
            pr = opened["data"]
        elif opened["status"] == 422 and "No commits between" in (opened["error"] or ""):
            return {"ok": False, "error": f"nothing to merge — no commits between {base} and {branch}"}
        # else fall through to direct merge
    if pr and pr.get("number"):
        num = pr["number"]
        mg = _gh("PUT", f"/repos/{owner}/{repo}/pulls/{num}/merge", token=tok,
                 body={"merge_method": method if method in ("merge", "squash", "rebase") else "merge"})
        if mg["ok"]:
            return {"ok": True, "merged": True, "merge_sha": (mg["data"] or {}).get("sha"),
                    "pr_number": num, "pr_url": pr.get("html_url"), "base": base}
        return {"ok": False, "error": mg["error"] or "merge failed", "status": mg["status"],
                "pr_number": num, "pr_url": pr.get("html_url")}
    # direct branch merge (no PR)
    dm = _gh("POST", f"/repos/{owner}/{repo}/merges", token=tok,
             body={"base": base, "head": branch, "commit_message": title or f"Merge {branch} into {base}"})
    if dm["ok"]:
        return {"ok": True, "merged": True, "merge_sha": (dm["data"] or {}).get("sha"), "base": base}
    if dm["status"] == 204 or (dm["status"] == 409):
        return {"ok": False, "error": "merge conflict or nothing to merge", "status": dm["status"]}
    return {"ok": False, "error": dm["error"] or "merge failed", "status": dm["status"]}


