"""products.store — ArcadeDB CRUD for per-workspace Products.

A product is the CONTAINER that owns everything done for it in the platform (its
investigations, web scrapes and — later — initiatives drop their data into it, so the
product can be tracked over time). It is stored per workspace: every read/write targets
the ACTIVE workspace's DB via the auth.context contextvar, falling back to the global
`atmos` when unscoped — exactly the pattern activity.store uses.

`integrations` is the per-integration COVERAGE MAP — {slug: 'enabled'|'disabled'} for the
integrations a product has been ADDED to. A slug NOT in the map = not added. 'enabled' = its
data feeds this product's investigation KG traversal; 'disabled' = added but paused (won't
feed); removing un-adds it. (The map is persisted here; the investigation enforces it when the
product-scoped investigation flow is wired.) A new product starts EMPTY (added to nothing) —
opt-in: you add it per integration from the integration's Products tab (or the product's
Coverage tab).

Self-contained (loads .env so import order vs server.py never matters). No index — the
table is tiny (a handful of products per workspace), so reads scan+sort. UPSERT is
emulated DELETE-then-INSERT is not needed: create = INSERT CONTENT (stores the map
natively), update/toggle = UPDATE … SET with NEUTRAL param names (`:pname`/`:pdesc` —
ArcadeDB misparses a placeholder literally named `:name`/`:desc`).
"""
import os
import uuid
import threading
from pathlib import Path
from datetime import datetime, timezone

import httpx

from brain import arcade   # pooled, keep-alive, retrying ArcadeDB client (see _arcade)
from dotenv import load_dotenv

from security.db_creds import get_arcade_auth

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
ARCADE_AUTH = get_arcade_auth()

# Per-workspace isolation: read the active workspace's DB + id from the auth contextvar.
try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

_TYPE = "products"

# The 18-integration catalog (slugs) — the universe of coverage toggles. Mirrors the
# frontend INTEGRATIONS list and the ingest catalog; kept here so the default coverage map
# is grounded server-side and a stray slug from a client can't widen it.
ALL_INTEGRATIONS = [
    "stripe", "github", "gitlab", "figma", "notion", "linear", "intercom", "sentry",
    "jira", "confluence", "zendesk", "amplitude", "posthog", "mixpanel", "datadog",
    "slack", "teams", "gdrive",
]
_STATUSES = ("active", "planning", "paused")


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_workspace_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def _arcade(sql, params, target, kind="query"):
    """One DB round-trip, through brain.arcade's POOLED keep-alive client.

    This used to be a bare `httpx.post(...)`, which opens a NEW TCP connection + HTTP Basic auth
    handshake for EVERY query and throws it away. brain/arcade.py's own header already documents that
    trap ("the old per-call httpx.post opened and tore down a TCP connection on EVERY call (~50ms
    wasted/call)") — that module was fixed long ago; these per-package copies never were. MEASURED, same
    query/same DB, bare vs pooled: 1 thread 48ms -> 2ms, 8 threads 869ms -> 34ms, 32 threads 4036ms ->
    59ms (69x). The handshakes pile up under concurrency, which is why a page-load burst of API calls
    crawled while each endpoint was fast on its own.
    Drop-in: `_post` returns `j.get("result", [])` — byte-identical to the old `r.json().get(...)` — and
    every caller here catches bare Exception, so ArcadeError vs HTTPStatusError changes nothing. Also
    inherits the transient-conflict retry for free."""
    return (arcade.command_on(target, sql, params) if kind == "command"
            else arcade.query_on(target, sql, params))


# ── schema (idempotent, tracked per target DB; no index) ──────────────────────
_ready = set()
_lock = threading.Lock()


def ensure_schema(target=None):
    target = target or _active_db() or ARCADE_DB
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_TYPE} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:
            print("[products] ensure_schema failed:", e)
    return target


# ── helpers ───────────────────────────────────────────────────────────────────
_INT_STATUSES = ("enabled", "disabled")


def _norm_integrations(raw):
    """Normalize the product↔integration map to {slug: 'enabled'|'disabled'} for ADDED integrations
    only. A slug NOT present = not added (opt-in; a new product starts empty). 'enabled' = added and
    feeds the product's investigation KG traversal; 'disabled' = added but paused (won't feed). Legacy
    bools are accepted (True→'enabled', False/absent→not added). Unknown slugs / invalid statuses are
    dropped."""
    out = {}
    if isinstance(raw, dict):
        for s, v in raw.items():
            if s not in ALL_INTEGRATIONS:
                continue
            if v in _INT_STATUSES:
                out[s] = v
            elif v is True:
                out[s] = "enabled"
            # False / None / 'removed' / anything else → not added
    return out


def _clean_status(s):
    return s if s in _STATUSES else "planning"


_HEALTHS = ("healthy", "at_risk")


def _clean_health(h):
    h = (h or "").strip().lower().replace(" ", "_").replace("-", "_")
    return h if h in _HEALTHS else "healthy"


# ── per-product WORKFLOWS (the Settings → Workflows canvas editor) ───────────────
# A workflow = {id, name, type(=tag class), tag, icon, desc, official, active, initial,
#   stages:[{id, name, cat, role, x, y, next:[...]}], transitions:[{id, src, dst}]}.
# cat ∈ todo|active|done drives the state dot; role ∈ start|active|review|merged|verifying|done
# is the semantic hook the Act engine keys on; `transitions` are the directed arrows the user
# draws on the canvas (one-way; a reverse edge is a separate entry). `next[]` is a DERIVED mirror
# of transitions kept in sync so the read-only FlowDiagram + any legacy reader still work.
_WF_TYPES = ("tech", "design", "nontech", "bug", "custom")
_WF_CATS = ("todo", "active", "done")
_WF_ROLES = ("start", "active", "review", "merged", "verifying", "done", "none")
_WF_MAX = 24          # workflows per product
_WF_STAGE_MAX = 20    # states per workflow

_WF_DEFAULT_META = {"tech": ("eng", "Engineering", "layers"),
                    "design": ("design", "Design", "spark"),
                    "nontech": ("content", "Content", "file")}
# canonical predefined OFFICIAL workflow ids — always present, never deletable (the template/default library).
_OFFICIAL_IDS = {"eng", "design", "content", "bug"}
_WF_DESC = {"tech": "Code work — branch to merge, gated by review and QA.",
            "design": "Design work — explore, review, approve, hand off.",
            "nontech": "Docs, comms and other non-engineering deliverables."}


def _wf_stage(sid, name, cat, nxt=None, role="", x=0, y=0):
    return {"id": sid, "name": name, "cat": cat, "role": role, "x": x, "y": y, "next": list(nxt or [])}


def _wf_edges(stages):
    """Directed edges derived from each stage's next[] (used to seed transitions on the built-ins)."""
    out = []
    for s in stages:
        for d in (s.get("next") or []):
            out.append({"id": f"{s['id']}__{d}", "src": s["id"], "dst": d, "auto": None})
    return out


def _bug_triage_wf():
    stages = [_wf_stage("triage", "Triage", "todo", ["investigating"], "start", 40, 140),
              _wf_stage("investigating", "Investigating", "active", ["fixing"], "active", 230, 140),
              _wf_stage("fixing", "Fixing", "active", ["verifying"], "active", 420, 140),
              _wf_stage("verifying", "Verifying", "active", ["done"], "verifying", 610, 140),
              _wf_stage("done", "Closed", "done", [], "done", 800, 140)]
    return {"id": "bug", "name": "Bug triage", "type": "bug", "tag": "Bug", "icon": "warn",
            "desc": "Defects — triage, investigate, fix, verify.", "official": True, "active": True,
            "builtin": False, "initial": "triage", "stages": stages, "transitions": _wf_edges(stages)}


def _custom_example_wf():
    stages = [_wf_stage("intake", "Intake", "todo", ["review", "fast"], "start", 40, 140),
              _wf_stage("review", "Review", "active", ["done"], "active", 250, 60),
              _wf_stage("fast", "Fast-track", "active", ["done"], "active", 250, 220),
              _wf_stage("done", "Done", "done", [], "done", 470, 140)]
    return {"id": "cust", "name": "Custom workflow", "type": "custom", "tag": "Custom", "icon": "share",
            "desc": "Branching flow — Intake fans out to Review or Fast-track, both land at Done.",
            "official": False, "active": True, "builtin": False, "initial": "intake",
            "stages": stages, "transitions": _wf_edges(stages)}


def _fallback_default_workflows():
    """Used only if act.flows can't be imported (should never happen in a live request)."""
    tech = [_wf_stage("todo", "To Do", "todo", ["in_progress"], "start", 40, 140),
            _wf_stage("in_progress", "In Progress", "active", ["in_review", "done"], "active", 230, 140),
            _wf_stage("in_review", "In Review", "active", ["done"], "review", 420, 140),
            _wf_stage("done", "Done", "done", [], "done", 610, 140)]
    return [{"id": "eng", "name": "Engineering", "type": "tech", "tag": "Engineering", "icon": "layers",
             "desc": _WF_DESC["tech"], "official": True, "active": True, "builtin": False,
             "initial": "todo", "stages": tech, "transitions": _wf_edges(tech)}]


def default_workflows():
    """The starter set every product opens with. The Engineering / Design / Content flows MIRROR the Act
    engine's built-in flows 1:1 (identical state ids + roles + transitions) so existing tasks stay valid
    and the git / QA automation keeps firing; Bug triage + a branching Custom example round out the set."""
    out = []
    try:
        from act import flows as _af
        base = _af.builtin_workflows()
    except Exception:
        base = []
    for wf in base:
        wid, nm, ic = _WF_DEFAULT_META.get(wf.get("type"), (wf.get("type"), wf.get("name"), wf.get("icon", "share")))
        out.append({**wf, "id": wid, "name": nm, "icon": ic, "tag": nm, "official": True,
                    "active": True, "builtin": False, "desc": _WF_DESC.get(wf.get("type"), "")})
    if not out:
        out = _fallback_default_workflows()
    out.append(_bug_triage_wf())
    out.append(_custom_example_wf())
    return out


def _wf_num(v, lo=0, hi=6000):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0
    return max(lo, min(hi, round(n, 1)))


def _dedupe_active(wfs):
    """Enforce ONE active workflow per binding key — the swap invariant. Built-in types (tech/design/
    nontech/bug) bind one board each; custom-tagged workflows bind per distinct tag (independent boards).
    Also GUARANTEES each built-in tag that has any workflow keeps at least one active (prefer the official),
    so the Act board for that tag can never be stranded with all workflows deactivated."""
    seen = set()
    for w in wfs:
        t = (w.get("type") or "").lower()
        key = t if t in ("tech", "design", "nontech", "bug") else ("custom:" + (w.get("tag") or w.get("id") or "").lower())
        if w.get("active"):
            if key in seen:
                w["active"] = False
            else:
                seen.add(key)
    groups = {}
    for w in wfs:
        t = (w.get("type") or "").lower()
        if t in ("tech", "design", "nontech", "bug"):
            groups.setdefault(t, []).append(w)
    for group in groups.values():
        if not any(w.get("active") for w in group):
            (next((w for w in group if w.get("official")), group[0]))["active"] = True


def _norm_workflows(raw):
    """Validate/clean a client-sent workflow list. Returns the cleaned list, or None when the input isn't a
    usable workflow list (caller falls back to existing/defaults). Caps sizes, coerces cat/role to the
    vocabulary, validates transition endpoints, derives `next[]` from transitions, and enforces one active
    workflow per binding key."""
    if not isinstance(raw, list) or not raw:
        return None
    out = []
    for wf in raw[:_WF_MAX]:
        if not isinstance(wf, dict):
            continue
        stages_in = wf.get("stages")
        if not isinstance(stages_in, list) or len(stages_in) < 1:
            continue
        stages, seen_ids = [], set()
        for s in stages_in[:_WF_STAGE_MAX]:
            if not isinstance(s, dict):
                continue
            sid = str(s.get("id") or "").strip()[:40]
            if not sid or sid in seen_ids:
                continue
            seen_ids.add(sid)
            cat = str(s.get("cat") or "").strip().lower()
            role = str(s.get("role") or "").strip().lower()
            stages.append({
                "id": sid,
                "name": (str(s.get("name") or "").strip() or "State")[:60],
                "cat": cat if cat in _WF_CATS else "active",
                "role": role if role in _WF_ROLES else "",
                "x": _wf_num(s.get("x")), "y": _wf_num(s.get("y")),
                "next": [],   # derived from transitions below
            })
        if not stages:
            continue
        ids = {s["id"] for s in stages}
        # transitions: prefer explicit `transitions[]`, else fall back to legacy stages[].next
        edges, eseen = [], set()
        raw_edges = wf.get("transitions")
        if isinstance(raw_edges, list) and raw_edges:
            for e in raw_edges[: _WF_STAGE_MAX * _WF_STAGE_MAX]:
                if not isinstance(e, dict):
                    continue
                src = str(e.get("src") or "").strip()[:40]
                dst = str(e.get("dst") or "").strip()[:40]
                if src in ids and dst in ids and src != dst and (src, dst) not in eseen:
                    eseen.add((src, dst))
                    edges.append({"id": (str(e.get("id") or f"{src}__{dst}"))[:90], "src": src, "dst": dst, "auto": None})
        else:
            for s in stages_in[:_WF_STAGE_MAX]:
                if not isinstance(s, dict):
                    continue
                sid = str(s.get("id") or "").strip()[:40]
                for n in (s.get("next") or []):
                    dst = str(n).strip()[:40]
                    if sid in ids and dst in ids and sid != dst and (sid, dst) not in eseen:
                        eseen.add((sid, dst))
                        edges.append({"id": f"{sid}__{dst}", "src": sid, "dst": dst, "auto": None})
        # derive the next[] mirror onto stages (keeps FlowDiagram + legacy readers working)
        nxt = {}
        for e in edges:
            nxt.setdefault(e["src"], []).append(e["dst"])
        for s in stages:
            s["next"] = nxt.get(s["id"], [])
        initial = str(wf.get("initial") or "").strip()[:40]
        if initial not in ids:
            initial = stages[0]["id"]
        wid = (str(wf.get("id") or "").strip() or f"wf_{uuid.uuid4().hex[:8]}")[:40]
        wtype = str(wf.get("type") or "").strip().lower()
        wtype = wtype if wtype in _WF_TYPES else "custom"
        # the Engineering (tech) tag is RESERVED for the locked official Engineering (id 'eng') — its git/
        # Sentry/auto-bug engine can't be user-driven. Any OTHER workflow claiming tech is coerced to custom,
        # so a user can only build custom workflows for Design / Content / Bug (or a manual custom tag).
        if wtype == "tech" and wid != "eng":
            wtype = "custom"
        tag = (str(wf.get("tag") or "").strip() or (str(wf.get("name") or "").strip()) or wtype)[:40]
        out.append({
            "id": wid,
            "name": (str(wf.get("name") or "").strip() or "Workflow")[:80],
            "type": wtype,
            "tag": tag,
            "icon": str(wf.get("icon") or "share").strip()[:24],
            "desc": str(wf.get("desc") or "").strip()[:300],
            # the canonical predefined ids are ALWAYS official (non-deletable) even on older rows that never
            # stored the flag — the official set is the always-present template/default library.
            "official": bool(wf.get("official")) or wid in _OFFICIAL_IDS,
            "active": wf.get("active") is not False,
            "initial": initial,
            "stages": stages,
            "transitions": edges,
        })
    if not out:
        return None
    _ensure_officials(out)     # a client can never drop a predefined official — re-inject any that are missing
    _canonicalize_locked(out)  # the LOCKED Engineering is always the canonical engine-aligned flow
    _dedupe_active(out)
    return out


def _canonicalize_locked(wfs):
    """The Engineering workflow (id 'eng') is LOCKED — the git/PR/merge/Verifying-gate/auto-bug + Sentry engine
    is hardwired to its exact states, so the tech/Engineering board can NEVER be edited OR swapped: 'eng' is
    always the canonical engine-aligned flow AND always the ACTIVE tech board. A user may still create a
    custom workflow tagged 'tech', but it can never govern engineering tasks (forced inactive) — only Content /
    Design / Bug (and custom tags) are swappable/dynamic. Existing tasks on a superseded tech workflow realign
    to Engineering via the cockpit's role/cat-preserving heal."""
    canon = next((d for d in default_workflows() if d.get("id") == "eng"), None)
    if not canon:
        return wfs
    for i, w in enumerate(wfs):
        if w.get("id") == "eng":
            wfs[i] = {**canon, "active": True}                 # Engineering is ALWAYS the active tech board
    for w in wfs:
        if w.get("id") != "eng" and (w.get("type") or "").lower() == "tech":
            w["active"] = False                                # no custom tech workflow can replace Engineering
    return wfs


def _ensure_officials(wfs):
    """Guarantee every predefined OFFICIAL workflow is present (they're the always-there defaults/templates).
    A save that omits one (or a legacy row that never had it) gets it re-injected — preserving the user's
    customs + active flags. New officials are added inactive so they never silently steal an active swap."""
    have = {w.get("id") for w in wfs}
    for d in default_workflows():
        if d.get("official") and d.get("id") not in have:
            wfs.append({**d})   # keep its default active flag; _dedupe_active resolves any swap conflict
    return wfs


def _shape(r):
    # {slug: 'enabled'|'disabled'} for ADDED integrations only; absent slug = not added
    integrations = _norm_integrations(r.get("integrations"))
    return {
        "id": r.get("id"),
        "name": r.get("name") or "",
        "area": r.get("area") or "",
        "color": r.get("color") or "#1863dc",
        "status": r.get("status") or "planning",
        "health": _clean_health(r.get("health")),
        "owner": r.get("owner") or "",
        "banner": r.get("banner") or "",
        "description": r.get("description") or "",
        "integrations": integrations,
        # a product with no stored workflows gets the starter set (also migrates older rows)
        "workflows": _norm_workflows(r.get("workflows")) or default_workflows(),
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
    }


# ── CRUD ────────────────────────────────────────────────────────────────────────
def list_products(target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} ORDER BY created_at DESC", None, target)
        return [_shape(r) for r in rows]
    except Exception as e:
        print("[products] list failed:", e)
        return []


def get_product(pid, target=None):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": pid}, target)
        return _shape(rows[0]) if rows else None
    except Exception as e:
        print("[products] get failed:", e)
        return None


def create_product(data, target=None):
    target = ensure_schema(target)
    now = _now()
    doc = {
        "id": data.get("id") or f"p_{uuid.uuid4().hex[:12]}",
        "workspace_id": _active_workspace_id(),
        "name": (data.get("name") or "").strip()[:160] or "Untitled product",
        "area": (data.get("area") or "").strip()[:120],
        "color": (data.get("color") or "#1863dc").strip()[:16] or "#1863dc",
        "status": _clean_status(data.get("status")),
        "health": _clean_health(data.get("health")),
        "owner": (data.get("owner") or "").strip()[:160],
        "banner": (data.get("banner") or "").strip()[:512],
        "description": (data.get("description") or "").strip()[:2000],
        "integrations": _norm_integrations(data.get("integrations")),
        "workflows": _norm_workflows(data.get("workflows")) or default_workflows(),
        "created_at": now,
        "updated_at": now,
    }
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape(doc)


def update_product(pid, data, target=None):
    """Update a product's META fields only (name/area/color/status/owner/description). Coverage is
    changed via set_integration so a meta edit never clobbers the toggle map. Returns the fresh
    product, or None if it doesn't exist."""
    target = ensure_schema(target)
    existing = get_product(pid, target)
    if not existing:
        return None
    params = {
        "pname": (data.get("name") or "").strip()[:160] or existing["name"],
        "parea": (data.get("area") or "").strip()[:120],
        "pcolor": (data.get("color") or existing["color"]).strip()[:16] or "#1863dc",
        "pstatus": _clean_status(data.get("status")),
        "phealth": _clean_health(data.get("health") or existing.get("health")),
        "powner": (data.get("owner") or "").strip()[:160],
        "pbanner": (data.get("banner") if data.get("banner") is not None else existing.get("banner", "")).strip()[:512],
        "pdesc": (data.get("description") or "").strip()[:2000],
        "pup": _now(),
        "id": pid,
    }
    try:
        _arcade(
            f"UPDATE {_TYPE} SET name=:pname, area=:parea, color=:pcolor, status=:pstatus, "
            f"health=:phealth, owner=:powner, banner=:pbanner, description=:pdesc, updated_at=:pup WHERE id=:id",
            params, target, kind="command",
        )
    except Exception as e:
        print("[products] update failed:", e)
        return existing
    return get_product(pid, target)


def set_integration(pid, slug, status, target=None):
    """Add / enable / disable / remove ONE integration for a product.
    status ∈ {'enabled','disabled','removed'}:
      · 'enabled'  — added; its data feeds this product's investigation KG traversal
      · 'disabled' — added but paused (stays in the product's list, won't feed)
      · 'removed'  — un-added (back to the picker; you'd add it again)
    Returns the fresh product, or None if missing. Invalid status / unknown slug → no-op."""
    target = ensure_schema(target)
    existing = get_product(pid, target)
    if not existing or slug not in ALL_INTEGRATIONS:
        return existing
    cov = dict(existing.get("integrations") or {})
    if status == "removed":
        cov.pop(slug, None)
    elif status in _INT_STATUSES:
        cov[slug] = status
    else:
        return existing
    cov = _norm_integrations(cov)
    try:
        _arcade(
            f"UPDATE {_TYPE} SET integrations=:pint, updated_at=:pup WHERE id=:id",
            {"pint": cov, "pup": _now(), "id": pid}, target, kind="command",
        )
    except Exception as e:
        print("[products] set_integration failed:", e)
        return existing
    return get_product(pid, target)


def set_workflows(pid, workflows, target=None):
    """Replace a product's workflow set (the Settings → Workflows editor persists through here).
    Invalid input keeps the existing set. Returns the fresh product, or None if missing."""
    target = ensure_schema(target)
    existing = get_product(pid, target)
    if not existing:
        return None
    clean = _norm_workflows(workflows)
    if clean is None:
        return existing
    try:
        _arcade(
            f"UPDATE {_TYPE} SET workflows=:pwf, updated_at=:pup WHERE id=:id",
            {"pwf": clean, "pup": _now(), "id": pid}, target, kind="command",
        )
    except Exception as e:
        print("[products] set_workflows failed:", e)
        return existing
    return get_product(pid, target)


def delete_product(pid, target=None):
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_TYPE} WHERE id=:id", {"id": pid}, target, kind="command")
        return True
    except Exception as e:
        print("[products] delete failed:", e)
        return False
