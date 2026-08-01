"""initiatives.store — ArcadeDB CRUD for per-workspace Initiatives.

An Initiative is created from a completed investigation ("Generate initiative" in chat). It is BOUND
to the product the investigation was run for, OWNED by the user who ran the query, and every field is
DERIVED from the real investigation result — nothing seeded. Per-workspace isolation via the
auth.context contextvar (active_db), exactly like products.store / activity.store.

Storage: ArcadeDB DOCUMENT type `initiatives` (no index — small per workspace). create = INSERT CONTENT
(stores nested tc/owner/source/snapshot objects natively); update = UPDATE … SET with NEUTRAL param
names. The `type` field is stored in column `kind` to avoid ArcadeDB's reserved `@type`.
"""
import os
import re
import json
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


def _auth_enforced():
    # Mirror server.py._auth_enforced(): when auth is required, a workspace-scoped store call MUST have a
    # workspace bound. Silently falling back to the global `atmos` would read/write across the tenant
    # boundary. AUTH_REQUIRED=0 / single-user dev keeps the global-atmos fallback (identical behavior).
    return os.environ.get("AUTH_REQUIRED", "1") not in ("0", "false", "False", "")

try:
    from auth import context as _ws_context
except Exception:  # pragma: no cover
    _ws_context = None

try:
    from auth import store as _auth_store
    from auth import roles as _auth_roles
except Exception:  # pragma: no cover
    _auth_store = None
    _auth_roles = None

try:
    from iam import core as _iam
except Exception:  # pragma: no cover
    _iam = None


def _active_is_admin():
    """Is the active user a platform SUPER-ADMIN (in-app god-mode)? Fail closed (False) when unresolved."""
    try:
        return bool(_iam) and _iam.is_platform_admin(_active_user() or {})
    except Exception:
        return False

_TYPE = "initiatives"

# Controlled vocab (matches the frontend). A new investigation-born initiative starts at 'discovered'.
TYPES = ("problem", "opportunity")
CATEGORIES = ("quick_fix", "cost_saving", "quality", "growth", "compliance")
IMPACTS = ("high", "medium", "low")
# The PM flow: Identify → Validate → Decide → Act → Measure.
STAGES = ("identify", "validate", "decide", "act", "measure")
# map legacy stage ids onto the new flow so existing initiatives display/group correctly.
_STAGE_ALIAS = {"discovered": "identify", "validating": "validate", "validated": "validate",
                "decided": "decide", "acting": "act", "measured": "measure", "launched": "measure"}


def _norm_stage(s):
    return s if s in STAGES else _STAGE_ALIAS.get(s, "identify")


CONFIDENCE = ("none", "low", "medium", "high")
_CONF_PCT = {"high": 88, "medium": 65, "low": 45, "none": 30}
# The overview % must MATCH the verdict the AI actually STATED — a "high" verdict can never read as a
# medium-looking 65%. Each label owns a band; the grounding pass-rate only refines WITHIN that band.
_CONF_BAND = {"high": (80, 96), "medium": (55, 76), "low": (34, 52), "none": (18, 34)}


# The grounding pass-rate below which a claim is not considered verified at all
# (brain/config.NLI_ENTAIL_KEEP). Used as the BOTTOM of the useful range when mapping a pass-rate
# into a confidence band — see `_conf_pct_for`.
_PR_FLOOR = 0.55


def _conf_pct_for(conf, pr):
    """The displayed confidence % — ANCHORED on the AI's stated confidence label (its band), and
    positioned WITHIN that band by the NLI grounding pass-rate.

    WHY THIS IS A MAP AND NOT A CLAMP. It used to be `max(lo, min(hi, pr*100))`, which SATURATES:
    the medium band is (55, 76), so every pass-rate at or above 0.76 rendered as exactly 76. And
    a causal verdict is structurally capped at "medium" (it can never be verbatim-entailed, so it
    can never be "high"), while a healthy investigation's measured pass-rate is ~0.82+. The two
    together meant essentially EVERY initiative displayed 76% — a number that looked precise and
    carried no information at all.

    The pass-rate's meaningful range is [NLI_ENTAIL_KEEP, 1.0]: below the keep threshold a claim
    is not verified, and 1.0 is everything verified. Mapping that range onto the band makes the
    percentage move with the evidence again, while keeping the property the band exists for — a
    "medium" verdict can still never read as "high".

    When the AI stated no label at all (a thin/manual result) fall back to the bare pass-rate,
    else None: a manual initiative has nothing to derive a confidence FROM, and inventing one
    would fabricate a signal that never existed.
    """
    has_pr = isinstance(pr, (int, float)) and 0 <= pr <= 1
    if conf is None:
        return round(pr * 100) if has_pr else None
    lo, hi = _CONF_BAND.get(conf, (50, 70))
    if has_pr:
        # Position within the band by where the pass-rate sits in its own useful range.
        span = max(1e-6, 1.0 - _PR_FLOOR)
        frac = min(1.0, max(0.0, (float(pr) - _PR_FLOOR) / span))
        return int(round(lo + frac * (hi - lo)))
    return _CONF_PCT.get(conf, 60)

# D1: background-build lifecycle for an investigation-shaped 'Generate initiative'. A row is born
# 'pending'/'running' the instant it's inserted (create_pending) and only its build_status/build_step/
# build_error move until the heavy derivation lands atomically (finish_build → 'ready'). A MANUAL
# creation (server._is_manual_creation) skips this machinery entirely — its row has no build_status
# field at all, and _shape() reads that as 'ready' (see the fallback below), so it is indistinguishable
# from an already-finished build to every reader.
BUILD_STATUSES = ("pending", "running", "ready", "failed", "cancelled")

# Lifecycle is intentionally separate from the five-stage working flow.  `stage` answers where a team is working
# (Identify → Validate → Decide → Act → Measure); `lifecycle_status` answers the outcome state a portfolio needs to
# see (in progress → tracking → shipped/rolled back).  Keeping both prevents a shipped initiative from losing its
# Measure history or a Measure-stage initiative from being prematurely labelled shipped.
LIFECYCLE_STATUSES = ("in_progress", "tracking", "shipped", "rolled_back", "paused")


def _lifecycle_status(raw):
    """Read a canonical lifecycle status, deriving a safe value for legacy initiatives with no field."""
    raw = raw if isinstance(raw, dict) else {}
    explicit = str(raw.get("lifecycle_status") or "").strip().lower()
    if explicit in LIFECYCLE_STATUSES:
        return explicit
    measure = raw.get("measure") if isinstance(raw.get("measure"), dict) else {}
    measured = str(measure.get("status") or "").strip().lower()
    if measure.get("locked") and measured in LIFECYCLE_STATUSES:
        return measured
    return "in_progress"


def _active_db():
    try:
        return _ws_context.active_db() if _ws_context else None
    except Exception:
        return None


def _active_kg_db():
    try:
        return _ws_context.active_kg_db() if _ws_context else None
    except Exception:
        return None


def _active_user():
    try:
        return _ws_context.active_user() if _ws_context else None
    except Exception:
        return None


def _active_workspace_id():
    try:
        return (_ws_context.active_workspace_id() if _ws_context else "") or ""
    except Exception:
        return ""


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


class PermissionError_(Exception):
    """Raised by _require_perm when an identified member lacks the initiative-write permission. Routes in
    server.py translate this into a 403 (the store can't import FastAPI HTTPException without a cycle)."""


def _require_perm():
    """ADDITIVE authz for MUTATING initiative ops. Membership is already enforced upstream by the ASGI
    AuthMiddleware (a non-member's workspace is dropped → 409). This adds the ROLE/permission layer:
    a member must hold `manage_products` to change an initiative. Fails CLOSED only when a user is actually
    identified IN a workspace and lacks the permission. When auth is OFF / single-user dev (no identified
    user, no active workspace) OR for INTERNAL/subprocess writes (no contextvar user) behavior is UNCHANGED."""
    if _ws_context is None or _auth_store is None or _auth_roles is None:
        return
    if _active_is_admin():
        return  # god-mode: a platform super-admin bypasses the role gate on every initiative mutation
    u = _active_user() or {}
    uid = u.get("id") or u.get("user_id")
    wid = _active_workspace_id()
    if not uid or not wid:
        return  # unauthenticated / no workspace / internal subprocess write → do not block
    try:
        mem = _auth_store.get_membership(uid, wid)
    except Exception:
        return  # membership lookup unavailable → don't hard-fail a normal request
    if not mem:
        raise PermissionError_("Not a workspace member")
    role = _auth_roles.normalize_role(mem.get("role"))
    try:
        custom = _auth_store.get_role_permissions(wid)
    except Exception:
        custom = None
    if not _auth_roles.can(role, "manage_products", custom):
        raise PermissionError_("Insufficient permissions")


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


_ready = set()
_lock = threading.Lock()
# a SEPARATE lock for read-modify-write updates (apply_file_update) — must NOT reuse _lock, which
# ensure_schema/get_initiative acquire (threading.Lock is non-reentrant → would deadlock).
_update_lock = threading.Lock()


class WorkspaceUnbound(RuntimeError):
    """Raised by _resolve_db when auth is enforced but NO workspace DB is bound (no explicit target, no
    active_db). Fail-closed defense-in-depth (I037): refuses the silent global-`atmos` fallback that would
    read/write across the tenant boundary — mirroring server.py's arcade_query/arcade_command 409 guard.
    Subclasses RuntimeError so existing broad `except Exception` handlers still catch it (fail closed, no
    cross-tenant data)."""


def _resolve_db(target=None):
    """Resolve the ArcadeDB name for a store op. An explicit `target=` (a subprocess / background-thread
    caller that captured the workspace db) always wins; otherwise the ACTIVE workspace's DB. FAIL CLOSED
    (I037): when auth is enforced and NO workspace is bound, raise rather than silently touch the shared
    global `atmos` (cross-tenant read/write). Single-user / AUTH_REQUIRED=0 keeps the global-atmos fallback."""
    db = target or _active_db()
    if db:
        return db
    if _auth_enforced():
        raise WorkspaceUnbound("initiatives.store: no active workspace bound (refusing global-atmos fallback)")
    return ARCADE_DB


def ensure_schema(target=None):
    target = _resolve_db(target)
    if target in _ready:
        return target
    with _lock:
        if target in _ready:
            return target
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_TYPE} IF NOT EXISTS", None, target, kind="command")
            _ready.add(target)
        except Exception as e:
            print("[initiatives] ensure_schema failed:", e)
            return target
        # INDEX ON `id`, in its OWN try. This type had NO indexes at all, so every `WHERE id=:id` —
        # the most frequent query in the initiative layer, run several times per request — was a
        # full type scan (EXPLAIN: SCAN WITH FILTER BUCKET).
        #
        # The project's no-index rule is specific to `signal_clean` (CLAUDE.md §0h, where a
        # composite index returned WRONG counts). It does not apply to a small document type
        # queried by exact primary key.
        #
        # ArcadeDB will not index an UNDECLARED property, and these types are schemaless
        # (INSERT CONTENT), so `id` must be declared first — declaring one property leaves every
        # other key schemaless, which is why this is safe here.
        #
        # NOTUNIQUE deliberately: a UNIQUE index makes ArcadeDB reject an INSERT against any
        # pre-existing duplicate, turning a latent data issue into a hard failure on a path that
        # runs before every write. Indexing is a performance concern; uniqueness is not being
        # claimed.
        #
        # Separate try so an index failure can NEVER stop the type being marked ready — an earlier
        # version had them in one block, and the failed index left `_ready` unset, so every call
        # re-ran the DDL forever.
        try:
            _arcade(f"CREATE PROPERTY {_TYPE}.id IF NOT EXISTS STRING", None, target, kind="command")
            _arcade(f"CREATE INDEX IF NOT EXISTS ON {_TYPE} (id) NOTUNIQUE", None, target,
                    kind="command")
        except Exception as e:                                        # noqa: BLE001
            print("[initiatives] id index unavailable (queries still correct, just slower):", e)
    return target


# ── Jira-style human IDs: a per-workspace monotonic counter (no auto-increment in ArcadeDB) ──
# One `id_counters` doc per (workspace, scope). Atomicity comes from a process lock (single uvicorn
# worker), not a DB unique index — matching the read-modify-write pattern the rest of this store uses.
_COUNTER_TYPE = "id_counters"
_counter_lock = threading.Lock()
_counter_ready = set()


def _ensure_counter_schema(target):
    if target in _counter_ready:
        return
    with _lock:
        try:
            _arcade(f"CREATE DOCUMENT TYPE {_COUNTER_TYPE} IF NOT EXISTS", None, target, kind="command")
            _counter_ready.add(target)
        except Exception as e:
            print("[initiatives] ensure_counter_schema failed:", e)


def next_seq(scope, target=None, ws=None):
    """Allocate the next monotonic int for (workspace, scope). scope ∈ {'initiative', 'task:<iid>',
    'corr:<iid>'}. Race-safe via _counter_lock. Returns an int ≥ 1."""
    target = ensure_schema(target)
    _ensure_counter_schema(target)
    ws = ws or _active_workspace_id() or ""
    key = f"{ws}::{scope}"
    with _counter_lock:
        try:
            rows = _arcade(f"SELECT n FROM {_COUNTER_TYPE} WHERE key=:k LIMIT 1", {"k": key}, target)
            n = (_int((rows[0] or {}).get("n")) if rows else 0) + 1
            if rows:
                _arcade(f"UPDATE {_COUNTER_TYPE} SET n=:n WHERE key=:k", {"n": n, "k": key}, target, kind="command")
            else:
                _arcade(f"INSERT INTO {_COUNTER_TYPE} CONTENT :doc",
                        {"doc": {"key": key, "workspace_id": ws, "scope": scope, "n": n}}, target, kind="command")
            return n
        except Exception as e:
            print("[initiatives] next_seq failed:", e)
            return 1


def _backfill_human_id(r, target):
    """Assign + persist an IN-<n> code to a legacy initiative that predates human ids. Best-effort."""
    iid = r.get("id")
    if not iid:
        return ""
    code = f"IN-{next_seq('initiative', target, ws=r.get('workspace_id'))}"
    try:
        _arcade(f"UPDATE {_TYPE} SET human_id=:h WHERE id=:id", {"h": code, "id": iid}, target, kind="command")
    except Exception:
        pass
    return code


# ── helpers ───────────────────────────────────────────────────────────────────
def _int(v, d=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return d


def _int_or_none(v):
    """Like `_int`, but a genuinely-unset value STAYS unset (None) instead of coercing to 0. Used for
    confidence-percentage fields, where 0 would misrepresent 'never derived' as a measured 0% — see the
    manual-initiative fix (M1): 'no data' must render as genuinely absent, not as a default value."""
    if v is None or v == "":
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _initials(name):
    parts = (name or "?").strip().split()
    s = ((parts[0][:1] if parts else "") + (parts[1][:1] if len(parts) > 1 else "")).upper()
    return s or "?"


def _owner_fields():
    u = _active_user() or {}
    name = (u.get("name") or "").strip()
    email = (u.get("email") or "").strip()
    display = name or (email.split("@")[0] if email else "Someone")
    return {"id": u.get("id") or u.get("user_id") or "", "name": display, "email": email,
            "avatar": u.get("avatar") or "", "initials": _initials(display)}


def _is_reporter_of(r):
    """Is the ACTIVE user the initiative's reporter (the fixed creator)? Drives the owner-reassign gate in the
    UI (stamped on every shaped row — list + detail). Legacy docs (no reporter) fall back to owner == creator."""
    me = str((_active_user() or {}).get("id") or "")
    rep = r.get("reporter") if isinstance(r.get("reporter"), dict) else (r.get("owner") if isinstance(r.get("owner"), dict) else {})
    return bool(me) and me == str((rep or {}).get("id") or "")


def _norm_person(p):
    """Normalize a person object from a client patch → {id,name,email,avatar,initials}. Used to normalize a
    REASSIGNED OWNER (the reporter hands the initiative's ownership to another workspace member). The REPORTER
    is the fixed creator/investigator and is never patched. Empty/missing → {}."""
    if not isinstance(p, dict):
        return {}
    name = (p.get("name") or "").strip()
    email = (p.get("email") or "").strip()
    pid = (p.get("id") or p.get("user_id") or "").strip()
    if not (name or email or pid):
        return {}
    display = name or (email.split("@")[0] if email else "Someone")
    return {"id": pid, "name": display, "email": email, "avatar": (p.get("avatar") or "").strip(),
            "initials": _initials(display)}


def _clean(v, allowed, default):
    return v if v in allowed else default


def _product_name(product_id, target):
    if not product_id:
        return None, ""
    try:
        rows = _arcade("SELECT name FROM products WHERE id=:id LIMIT 1", {"id": product_id}, target)
        if rows:
            return product_id, (rows[0].get("name") or "")
    except Exception as e:
        print("[initiatives] product lookup failed:", e)
    return None, ""   # product not found in this workspace → leave unbound rather than fabricate


def _placeholder_name(text):
    """A short, CLEAN initiative-name PLACEHOLDER from a possibly-long root_cause/query. Shown only
    while the background build runs — finish_build swaps in the AI-generated title. A real investigation
    query can be a multi-line, multi-clause dump ("3 issues costing revenue ... 1) ... 2) ..."); using
    that whole blob as the name read as a noisy title, so take just the first line + first sentence and
    cap it tight. Never invents wording; only trims to a word boundary."""
    t = str(text or "").strip()
    if not t:
        return ""
    t = re.split(r"[\r\n]+", t)[0].strip()                    # first line
    t = re.split(r"(?<=[.!?])\s+", t)[0].strip()              # first sentence
    t = re.sub(r"\s+", " ", t)
    if len(t) > 72:
        cut = t[:72]
        sp = cut.rfind(" ")
        t = (cut[:sp] if sp > 30 else cut).rstrip(",.;:—- ") + "…"
    t = t.rstrip(",.;:—- ").strip()
    return (t[:1].upper() + t[1:]) if t else ""


def _derive(result):
    """Map a real investigation result → the initiative's derived fields. No fabrication: every value
    comes from the result, with documented defaults for the PM-classification fields (type/category/
    stage) that a fresh initiative starts at and the user refines."""
    result = result or {}
    rc = (result.get("root_cause") or "").strip()
    q = (result.get("query") or "").strip()
    name = _placeholder_name(rc or q) or "Investigation"

    # No default here (was "medium"): a result with no real `confidence` — a manually-created
    # initiative's stub `{query, root_cause}` — has NOTHING to derive a confidence FROM. Falling back to
    # "medium" fabricated a signal that never existed. A genuine investigation result ALWAYS carries a
    # valid confidence value (even the no-evidence exit ships "none" — see brain/read/investigate_all.py),
    # so this fallback path only ever fires for a manual/thin result, and None there is the honest answer.
    conf = _clean(result.get("confidence"), CONFIDENCE, None)
    grounding = result.get("grounding") or {}
    pr = grounding.get("pass_rate")
    # Anchor on the AI's STATED verdict (its band), refine within by the grounding pass-rate — so the
    # overview % never contradicts the label the investigation actually concluded (see _conf_pct_for).
    conf_pct = _conf_pct_for(conf, pr)

    events = result.get("events") or {}
    stats = result.get("stats") or {}
    # the investigation emits total_events / success_events / failure_events (not total/succeeded/failed)
    ev_total = _int(events.get("total_events") or events.get("total"))
    survivors = _int(stats.get("survivors"))
    candidates = _int(stats.get("candidates"))
    ev_failed = _int(events.get("failure_events") or events.get("failed"))
    ev_ok = _int(events.get("success_events") or events.get("succeeded") or events.get("success"))
    signals = ev_total or survivors or candidates or len(result.get("evidence_chain") or [])

    if signals >= 150 or ev_failed >= 100:
        impact = "high"
    elif signals < 30:
        impact = "low"
    else:
        impact = "medium"

    # TC snapshot — a real signal mix: I = grounded internal signals, E = telemetry events measured,
    # C = confidence %. (Labelled I/E/C in the UI; redefinable.)
    tc = {"i": survivors or signals, "e": ev_total, "c": conf_pct}

    hyps = result.get("hypotheses") or []
    primary = ""
    if hyps and isinstance(hyps[0], dict):
        primary = (hyps[0].get("statement") or hyps[0].get("text") or "")[:400]
    bio = events.get("by_integration_outcome")
    if isinstance(bio, list):
        integrations = [m.get("integration") for m in bio[:10] if isinstance(m, dict) and m.get("integration")]
    elif isinstance(bio, dict):
        integrations = list(bio.keys())[:10]
    else:
        integrations = []

    snapshot = {
        "root_cause": rc[:600], "query": q[:400],
        "events": {"total": ev_total, "succeeded": ev_ok, "failed": ev_failed},
        "primary_hypothesis": primary, "integrations": integrations,
    }
    return {
        "name": name, "kind": "problem", "category": "quality", "impact": impact,
        "stage": "identify", "signals": signals, "confidence": conf,
        "confidence_pct": conf_pct, "tc": tc, "snapshot": snapshot,
    }


def _read_scope_cache(thread_id):
    """The investigation POPS scope_records out of the shipped result and writes them to
    ~/.cache/atmos_kg/inv_events_<kg_db>__<thread_id>.json (so follow-ups can enumerate them). The full
    per-signal records (id/integration/stream/name/outcome/version/actor/time) live there — read
    them back to cluster on the REAL signals, not just the bounded subgraph.

    SECURITY (cross-tenant isolation): the cache is keyed by the ACTIVE workspace KG db, mirroring the
    writer brain.read.investigate_all._inv_events_cache_path (whose BRAIN_DB IS that same db in the
    spawned run), so a workspace only ever reads ITS OWN investigation cache. The legacy FLAT name
    (inv_events_<tid>.json) is host-global and keyed on the client-mintable thread_id alone — reading it
    would leak another workspace's scoped event records — so it is deliberately NOT read here."""
    if not thread_id:
        return []
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(thread_id))[:80]
    db = re.sub(r"[^A-Za-z0-9_-]", "_", _active_kg_db() or "atmos_kg")[:80] or "atmos_kg"
    path = os.path.join(os.path.expanduser("~/.cache/atmos_kg"), f"inv_events_{db}__{safe}.json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            recs = (json.load(fh).get("records")) or []
        return recs if isinstance(recs, list) else []
    except Exception:
        return []


def _sf_domain(sf):
    """The SOURCE SITE of a scraped signal, from its provenance receipt.

    Scraped rows all carry integration='web_scrape', so on their own they collapse into a single
    row and a single generic logo no matter how many sites the crawl covered. The site each row
    actually came from is in `structured_fields` (brain/ingest_scrape.py writes source_url/domain),
    which is a JSON STRING — parse it. Empty for every non-scraped integration, which is correct:
    a Jira issue's "site" is Jira, and that is the integration logo already."""
    if not sf:
        return ""
    try:
        d = sf if isinstance(sf, dict) else json.loads(sf)
    except Exception:                                                     # noqa: BLE001
        return ""
    if not isinstance(d, dict):
        return ""
    dom = str(d.get("domain") or "").strip().lower()
    if not dom:
        from urllib.parse import urlparse
        try:
            dom = (urlparse(str(d.get("source_url") or "")).netloc or "").lower()
        except Exception:                                                 # noqa: BLE001
            dom = ""
    return dom[4:] if dom.startswith("www.") else dom


def _kg_signal_meta(ids):
    """{signal_id: {integration, stream, label}} from the ACTIVE workspace KG's signal_clean — the
    enrichment the AGENTIC investigation shape needs. The agentic result ships its RELEVANT survivors
    only as NODE IDS (evidence_chain[].node_id + the closed-vocabulary ref_to_id map); it carries NO
    `subgraph` with the integration/stream/label the legacy path read inline. signal_id == the kg
    node_id for a signal node, so a resolved row ALSO proves the id is a real signal — an entity/topic
    id simply won't resolve, keeping the Identify + cluster set to clusterable signals. Bounded IN-lists
    (≤200) over the NO-INDEX signal_clean table (the SAME safe pattern server._signal_embeddings uses —
    PK lookups, no scan, no stale-index risk) → {} on any failure, so the caller degrades to the
    scope-cache fallback and never raises. Tenant-isolated: reads ONLY the active workspace KG."""
    ids = [str(i) for i in ids if i]
    if not ids:
        return {}
    kg_db = _active_kg_db()
    if not kg_db:
        if _auth_enforced():
            return {}                     # fail closed (I037) — never read the global KG cross-tenant
        kg_db = os.environ.get("ARCADEDB_KG_DATABASE", "atmos_kg")
    out = {}
    for i in range(0, len(ids), 200):
        chunk = ids[i:i + 200]
        inlist = ", ".join("'" + c.replace("'", "") + "'" for c in chunk)
        try:
            rows = arcade.query_on(
                kg_db,
                "SELECT signal_id, integration, stream, normalized_text, embed_text, structured_fields "
                f"FROM signal_clean WHERE signal_id IN [{inlist}]", None)
        except Exception as e:                                            # noqa: BLE001
            print("[initiatives] kg signal meta fetch failed:", e)
            continue
        for r in (rows or []):
            sid = r.get("signal_id")
            if not sid:
                continue
            lbl = (r.get("normalized_text") or r.get("embed_text") or "").strip()
            out[str(sid)] = {"integration": r.get("integration") or "", "stream": r.get("stream") or "",
                             "label": lbl[:160], "domain": _sf_domain(r.get("structured_fields"))}
    return out


def _kg_nodes_present(ids):
    """Which of these ids exist as kg_nodes VERTICES.

    `_kg_signal_meta` resolves against `signal_clean`, which proves a row is a real SIGNAL but NOT
    that it is resident in the graph. A scraped page is inserted straight into signal_clean with its
    routing markers NULL and becomes a vertex only once the incremental chain has drained it — and a
    page the scope filter quarantined never will. "View records" counts kg_nodes, so a cluster that
    counts non-resident ids promises rows the Data section cannot show: that is the 161-vs-122 gap.

    Workspace-scoped and fail-closed exactly like `_kg_signal_meta`, and chunked the same way so it
    stays safe on a table this project forbids indexing."""
    ids = [str(i) for i in (ids or []) if i]
    if not ids:
        return set()
    tgt = _active_kg_db()
    if not tgt:
        return set()                      # fail closed — never read the global KG cross-tenant
    present = set()
    for i in range(0, len(ids), 200):
        chunk = ids[i:i + 200]
        inlist = ", ".join("'" + str(c).replace("'", "") + "'" for c in chunk)
        try:
            rows = arcade.query_on(tgt, f"SELECT node_id FROM kg_nodes WHERE node_id IN [{inlist}]", None)
        except Exception as e:                                            # noqa: BLE001
            print("[initiatives] kg node presence check failed:", e)
            return set(ids)               # unknown → keep every id rather than silently shrinking
        for r in (rows or []):
            if r.get("node_id"):
                present.add(str(r["node_id"]))
    return present


def signal_meta(ids):
    """PUBLIC: {signal_id: {integration, stream, label}} from the ACTIVE workspace KG.

    A thin, intentional export of `_kg_signal_meta` so the create path can HYDRATE the frozen
    evidence catalog with each cited node's real integration/stream/label. Without it the catalog
    carries node ids and nothing to render — which is how "Grounded fact cited in the
    investigation" survived even when the ids were present.

    Workspace-scoped and fail-closed exactly like the private helper: it must be called on the
    request thread, inside the auth contextvar, or it resolves nothing.
    """
    return _kg_signal_meta(ids)


def derive_identify(result, thread_id=None):
    """Deterministic Identify substrate from a real investigation result: a compact per-signal list
    (capped) + the integration SOURCE MIX. (The AI problem-statement + cluster grouping are computed
    in the server endpoint and merged onto the doc — they need an LLM.)

    Reads BOTH investigation result shapes: the LEGACY pipeline's `subgraph.nodes` (which carry
    integration/stream/label inline) AND the AGENTIC investigator's `evidence_chain` + `ref_to_id`
    (which ship only survivor node IDS — enriched from the KG here), so an agentic run's Identify
    substrate + clusters are populated instead of silently empty.

    Sources are the internal integration slugs PLUS `web_scrape` (2026-07-26): scraped pages are
    ordinary `signal_clean` rows, so they belong in this same substrate rather than in the separate
    Overview panel they used to get — see the external-signals block below."""
    result = result or {}
    events = result.get("events") or {}
    # UNION every real signal source so the full set shows (and the count matches), deduped by id:
    #   (1) scoped event records (cache, since they're popped at ship) — carry outcome/time;
    #   (2) the evidence/survivor signals from the bounded subgraph — carry good KG labels.
    signals, seen = [], set()

    def _add(sid, label, integration, stream, outcome, time, domain=""):
        sid = str(sid or "")
        if not sid or sid in seen:
            return
        seen.add(sid)
        row = {"id": sid, "label": (label or "")[:160], "integration": (integration or "")[:40],
               "stream": (stream or "")[:60], "outcome": (outcome or "")[:20], "time": (time or "")[:25]}
        # A scraped row's real source site, so the UI can show reddit/trustpilot/… rather than one
        # generic "web" mark for the whole crawl.
        if domain:
            row["domain"] = str(domain)[:80]
        signals.append(row)

    # RELEVANT signals = the investigation's bounded evidence SUBGRAPH (the jury/PPR survivors stitched into a
    # connected subgraph — on-topic BY CONSTRUCTION). We cluster ONLY these, NOT the broad scope_records
    # telemetry: scope_records is the IMPACT-measurement scope and over-pulls unrelated events (e.g. random
    # github push/delete events from other repos) that are pure NOISE for the signal clusters. Impact counts
    # still come from the event AGGREGATES (events.*) downstream, so nothing is lost — the clusters just stay
    # ABOUT the initiative instead of dragging in every signal the scan happened to touch.
    for n in (((result.get("subgraph") or {}).get("nodes")) or []):
        if isinstance(n, dict) and n.get("type") == "signal":
            _add(n.get("id"), n.get("label"), n.get("integration"), n.get("stream"),
                 n.get("outcome") or "", n.get("time") or "")
    if not signals:
        # AGENTIC investigation shape: the result carries NO `subgraph`. Its RELEVANT survivors live in
        # `evidence_chain` (node_id + claim + timestamp) and the COMPLETE closed-vocabulary `ref_to_id`
        # (F#/E# → node_id) map. Recover those ids and enrich integration/stream/label from the KG so the
        # Identify substrate + clusters aren't silently EMPTY for an agentic run. This is exactly the
        # RELEVANT evidence set (jury/PPR survivors) — preferred over the noisier scope_records fallback
        # below. It does NOT fire for a legacy result (whose subgraph already populated `signals`).
        ec_label, ec_time, order = {}, {}, []

        def _note(nid, label, time):
            nid = str(nid or "")
            if not nid:
                return
            if nid not in ec_label:
                order.append(nid)
                ec_label[nid] = label or ""
                ec_time[nid] = time or ""
            else:                              # seen again — keep the first non-empty label/time
                if label and not ec_label[nid]:
                    ec_label[nid] = label
                if time and not ec_time[nid]:
                    ec_time[nid] = time

        for c in (result.get("evidence_chain") if isinstance(result.get("evidence_chain"), list) else []):
            if isinstance(c, dict):
                _note(c.get("node_id") or c.get("cite"), c.get("claim") or c.get("label"),
                      c.get("timestamp") or c.get("time"))
        for v in (result.get("ref_to_id") if isinstance(result.get("ref_to_id"), dict) else {}).values():
            _note(v, "", "")
        if order:
            meta = _kg_signal_meta(order)      # {id:{integration,stream,label}} — resolving PROVES signal-hood
            for nid in order:
                m = meta.get(nid)
                if not m:                      # not a real signal (entity/topic id, or evicted) → drop
                    continue
                # ...and the DOMAIN, which the sibling call below already passes. Dropping it here
                # meant a scraped signal that arrived on the AGENTIC path (the default) reached the
                # cluster with no site, so its legend could only ever show the generic globe.
                _add(nid, ec_label.get(nid) or m.get("label"), m.get("integration"), m.get("stream"),
                     "", ec_time.get(nid) or "", m.get("domain") or "")
    if not signals:
        # FALLBACK only when the investigation surfaced NO relevant subgraph signals (a sparse case) — then use
        # the scoped records so the Identify view isn't empty. (A healthy investigation always has survivors.)
        recs = events.get("scope_records")
        if not (isinstance(recs, list) and recs):
            recs = _read_scope_cache(thread_id)
        for r in (recs or []):
            if isinstance(r, dict):
                _add(r.get("id"), r.get("name") or r.get("label"), r.get("integration"),
                     r.get("stream"), r.get("outcome"), r.get("time"))
    # SCRAPED WEB SIGNALS ARE JUST MORE KG SIGNALS (2026-07-26). They used to bypass all of this and
    # render as their OWN "What people are saying online" panel on Overview — a second, parallel
    # presentation of data that lives in the same `signal_clean` table as everything else here. The PM
    # then saw two disconnected pictures, and the scraped set was never clustered, never counted in
    # the source mix, and never validated. Now their node ids join the SAME unified set: they resolve
    # through `_kg_signal_meta` like every other id (which is also what PROVES they are real signals),
    # arrive with integration='web_scrape', and flow into `_cluster_signals` + `source_mix` untouched.
    # `_add` dedupes, so a scraped row the investigation ALREADY surfaced as evidence is not doubled.
    _ext_ids = []
    _ext = result.get("external_signals")
    if isinstance(_ext, dict):
        _ext_ids = [str(x) for x in (_ext.get("_node_ids") or []) if x]
    if _ext_ids:
        _ext_ids = _ext_ids[:2000]
        _ext_meta = _kg_signal_meta(_ext_ids)
        # RESIDENCY, not just signal-hood. `_kg_signal_meta` proves a row is a real signal; it does
        # NOT prove the row is in the GRAPH. A scraped page lands in signal_clean with its routing
        # markers NULL and becomes a vertex only once the incremental chain drains it — and one the
        # scope filter quarantined never will. "View records" counts kg_nodes, so admitting a
        # non-resident id makes a cluster promise records the Data section cannot show: that is the
        # "RECORDS 161" that opens on 122.
        # Deliberately applied to the SCRAPED ids only. Every other signal here came out of the KG
        # in the first place, so the check would be a no-op for them and a needless query — and
        # narrowing the blast radius is the point: no other initiative path changes.
        _ext_resident = _kg_nodes_present(_ext_ids)
        for nid in _ext_ids:
            m = _ext_meta.get(nid)
            if not m:                          # never became a KG signal (quarantined / not drained)
                continue
            if nid not in _ext_resident:       # a signal, but not yet (or never) a graph record
                continue
            _add(nid, m.get("label"), m.get("integration"), m.get("stream"), "", "", m.get("domain") or "")
    signals_total = len(signals)
    # cluster over the FULL scoped set (capped at CLUSTER_MAX, the cache cap) — not the 120 display cap,
    # so clusters reflect the real population; full per-signal detail is fetched on demand by id later.
    cluster_signals = signals[:int(os.environ.get("INITIATIVE_CLUSTER_MAX", "5000"))]
    signals = signals[:int(os.environ.get("INITIATIVE_SIGNALS_CAP", "120"))]   # compact display + source-mix

    # source mix — count EVERY scoped signal by integration so the breakdown SUMS to signals_total and
    # includes record-only integrations (jira/notion/…), then overlay success/failure from the investigation's
    # by_integration_outcome. (Counting by_integration_outcome alone is EVENT-only → it drops record signals,
    # so "Signals N" wouldn't match the integration breakdown — the exact mismatch we're fixing.)
    cnt = {}
    for s in cluster_signals:
        itg = s.get("integration")
        if itg:
            cnt[itg] = cnt.get(itg, 0) + 1
    outcomes = {}
    bio = events.get("by_integration_outcome")
    if isinstance(bio, list):
        for m in bio:
            if isinstance(m, dict) and m.get("integration"):
                outcomes[m["integration"]] = {"success": _int(m.get("success")), "failure": _int(m.get("failure"))}
    # PER-SITE BREAKDOWN for the scraped source. Every scraped row carries integration='web_scrape',
    # so the mix showed ONE row and ONE generic mark for a crawl that spanned dozens of sites — "93
    # signals, one logo". The integration row stays (the totals must still sum to signals_total), but
    # it now carries the sites underneath it so the UI can show their real favicons.
    dom_cnt = {}
    for s_ in cluster_signals:
        d = (s_.get("domain") or "").strip()
        if d:
            dom_cnt[d] = dom_cnt.get(d, 0) + 1
    domains = [{"domain": d, "total": n}
               for d, n in sorted(dom_cnt.items(), key=lambda kv: (-kv[1], kv[0]))[:24]]
    if cnt:
        source_mix = [{"integration": k, "total": v,
                       "success": outcomes.get(k, {}).get("success", 0), "failure": outcomes.get(k, {}).get("failure", 0),
                       **({"domains": domains} if (k == "web_scrape" and domains) else {})}
                      for k, v in sorted(cnt.items(), key=lambda kv: -kv[1])[:12]]
    else:   # no signal carried an integration → fall back to the event breakdown
        source_mix = [{"integration": m.get("integration"), "total": _int(m.get("total")),
                       "success": _int(m.get("success")), "failure": _int(m.get("failure"))}
                      for m in (bio or [])[:12] if isinstance(m, dict) and m.get("integration")]
    # the MEASURED-EVENT scope (backs tc.e "Events measured") — the full per-event records the
    # investigation counted. Persist their signal ids (== kg node ids, capped) so the "Events measured"
    # number can deep-link to exactly those event signals in the Data section.
    ev_recs = events.get("scope_records")
    if not (isinstance(ev_recs, list) and ev_recs):
        ev_recs = _read_scope_cache(thread_id)
    event_ids, _eseen = [], set()
    for r in (ev_recs or []):
        if isinstance(r, dict):
            rid = str(r.get("id") or "")
            if rid and rid not in _eseen:
                _eseen.add(rid)
                event_ids.append(rid)
    return {"signals_list": signals, "signals_total": signals_total, "source_mix": source_mix,
            "cluster_signals": cluster_signals, "event_signal_ids": event_ids[:5000]}


def _shape(r, detail=False, target=None):
    out = {
        "id": r.get("id"),
        "human_id": r.get("human_id") or (_backfill_human_id(r, target) if target else ""),
        "product_id": r.get("product_id") or None,
        "product_name": r.get("product_name") or "",
        "name": r.get("name") or "",
        "type": r.get("kind") or "problem",
        "category": r.get("category") or "quality",
        "impact": r.get("impact") or "medium",
        "stage": _norm_stage(r.get("stage") or "identify"),
        "lifecycle_status": _lifecycle_status(r),
        "signals": _int(r.get("signals")),
        # the full scoped count rides on the LIST too (not just detail) so the table can show the SAME
        # number as the detail page (which reads `signals_total || signals`) — keeps the two views in lockstep.
        "signals_total": _int(r.get("signals_total")),
        # No "or medium" fallback: a manually-created initiative genuinely has no confidence yet (see M1)
        # — None/null is the honest value, not a fabricated label. An investigation-created initiative
        # always has a real stored value here (derived above in `_derive`), so this is unaffected for it.
        "confidence": r.get("confidence"),
        # Same reasoning for the percentage: _int_or_none keeps a truly-unset value as null rather than
        # coercing it to 0 (which would read as a measured "0% confidence").
        "confidence_pct": _int_or_none(r.get("confidence_pct")),
        # the MATERIALIZED effective confidence (base + aligned-solution boost) the detail route last
        # computed + persisted. The list reads this cheaply so the table shows the SAME number the
        # detail page shows — without re-running the heavy boost math per row (see set_effective_confidence).
        "confidence_pct_effective": _int_or_none(r.get("confidence_pct_effective")),
        # Boost/adjustment fields stay `_int` (0 default): a "boost" is a DELTA, and 0 is the true value of
        # "no boost has been applied yet" — it doesn't misrepresent an unmeasured base as a measured one.
        "confidence_solution_boost": _int(r.get("confidence_solution_boost")),
        "confidence_post_evidence_adjustment": _int(r.get("confidence_post_evidence_adjustment")),
        "confidence_base_pct": _int_or_none(r.get("confidence_base_pct")) or _int_or_none(r.get("confidence_pct")),
        "tc": r.get("tc") if isinstance(r.get("tc"), dict) else {},
        # owner = the reassignable steward (defaults to the creator); reporter = the FIXED creator/investigator.
        # Legacy docs (pre-reporter) have no `reporter` → fall back to `owner` (which WAS the creator). No migration.
        "owner": r.get("owner") if isinstance(r.get("owner"), dict) else {},
        "reporter": r.get("reporter") if isinstance(r.get("reporter"), dict)
                    else (r.get("owner") if isinstance(r.get("owner"), dict) else {}),
        "is_reporter": _is_reporter_of(r),   # can the viewer reassign the owner? (list + detail)
        "is_admin": _active_is_admin(),       # platform super-admin god-mode → admin override controls (list + detail)
        "archived": bool(r.get("archived")),
        "source": r.get("source") if isinstance(r.get("source"), dict) else {},
        "snapshot": r.get("snapshot") if isinstance(r.get("snapshot"), dict) else {},
        "created_at": r.get("created_at"),
        "updated_at": r.get("updated_at"),
        # D1: background-build lifecycle (see BUILD_STATUSES). A legacy/manual row has no stored
        # build_status at all — it was always built synchronously and fully populated, so the honest
        # read is 'ready', exactly like a completed background build. The UI polls these fields
        # instead of the create request, so a build survives navigation away and back.
        "build_status": r.get("build_status") or "ready",
        "build_step": r.get("build_step") or "",
        "build_error": r.get("build_error") or "",
        "build_started_at": r.get("build_started_at"),
        "build_finished_at": r.get("build_finished_at"),
    }
    # a LEAN report flag + meta so the Reports list can filter/render rows without pulling the
    # full (heavy) report spec — the spec rides only on the DETAIL read below.
    _rep = r.get("report") if isinstance(r.get("report"), dict) else {}
    _rep_meta = _rep.get("meta") if isinstance(_rep.get("meta"), dict) else {}
    out["has_report"] = bool(_rep_meta.get("generated_at"))
    if _rep_meta:
        out["report_meta"] = _rep_meta
    m = r.get("measure") if isinstance(r.get("measure"), dict) else {}
    if m.get("locked"):
        out["measure"] = m
    tm = r.get("tracking_metric") if isinstance(r.get("tracking_metric"), dict) else {}
    if tm.get("metric_name"):
        # list rows carry only the north-star (top-level); the nested metric_set (supporting +
        # external) rides on the DETAIL read below — keeps list payloads lean.
        out["tracking_metric"] = {k: v for k, v in tm.items() if k != "metric_set"}
    if detail:   # heavy Identify fields — only on the single-initiative read, not the list
        out["problem_statement"] = r.get("problem_statement") if isinstance(r.get("problem_statement"), dict) else {}
        out["clusters"] = r.get("clusters") if isinstance(r.get("clusters"), list) else []
        out["source_mix"] = r.get("source_mix") if isinstance(r.get("source_mix"), list) else []
        out["signals_list"] = r.get("signals_list") if isinstance(r.get("signals_list"), list) else []
        # measured-event scope ids (backs the "Events measured" → Data deep-link)
        out["event_signal_ids"] = r.get("event_signal_ids") if isinstance(r.get("event_signal_ids"), list) else []
        # signals_total is now emitted for BOTH list + detail (see the always-block above)
        out["validate"] = r.get("validate") if isinstance(r.get("validate"), dict) else {}
        # Validate → Hypotheses: the AI-touched + confidence-scored cards (built/cached on first view,
        # carries each card's anchor toggle) + the raw investigation hypotheses captured at create time.
        out["hypotheses"] = r.get("hypotheses") if isinstance(r.get("hypotheses"), list) else []
        out["hypotheses_src"] = r.get("hypotheses_src") if isinstance(r.get("hypotheses_src"), list) else []
        out["primary_hyp_id"] = r.get("primary_hyp_id") or ""
        out["hypotheses_v"] = _int(r.get("hypotheses_v"))
        out["hyp_polish"] = r.get("hyp_polish") if isinstance(r.get("hyp_polish"), dict) else {}
        # Decide → Solutions: the default solutions generated at create (the ledger `solutions_src`) + the
        # built/cached cards + the PM's selected current solution. Mirrors the hypotheses lifecycle.
        out["solutions"] = r.get("solutions") if isinstance(r.get("solutions"), list) else []
        out["solutions_src"] = r.get("solutions_src") if isinstance(r.get("solutions_src"), list) else []
        out["solutions_v"] = _int(r.get("solutions_v"))
        out["solutions_polish"] = r.get("solutions_polish") if isinstance(r.get("solutions_polish"), dict) else {}
        out["current_solution_id"] = r.get("current_solution_id") or ""
        # The MULTI-SELECT set. set_selected_solutions() writes this column, but _shape never read it
        # back — so every consumer of the shaped initiative (_build_initiative_solutions and
        # _sol_envelope in server.py, which derive the Decide checkboxes and the Act hand-off) saw
        # None and fell back to the single `current_solution_id`. That is why picking several
        # solutions carried exactly ONE into Act, and why the extra ticks vanished on reload.
        out["selected_solution_ids"] = ([str(x) for x in r.get("selected_solution_ids") if x]
                                        if isinstance(r.get("selected_solution_ids"), list) else [])
        # compose Jira-style child ids scoped under the initiative: IN-1212-H1 / -S1 (reuse the local H{n}/S{n} ids)
        _hp = out.get("human_id") or ""
        if _hp:
            for _h in (out["hypotheses"] + out["hypotheses_src"]):
                if isinstance(_h, dict) and _h.get("id"):
                    _h["human_id"] = f"{_hp}-{_h['id']}"
            for _s in (out["solutions"] + out["solutions_src"]):
                if isinstance(_s, dict) and _s.get("id"):
                    _s["human_id"] = f"{_hp}-{_s['id']}"
        # Decide curation: historic solution anchors and review/attachment signal ids dismissed by the PM.
        # Post-creation proposals use the signal list as their durable "do not show again" receipt.
        out["decide_dismissed"] = r.get("decide_dismissed") if isinstance(r.get("decide_dismissed"), list) else []
        out["decide_dismissed_signals"] = r.get("decide_dismissed_signals") if isinstance(r.get("decide_dismissed_signals"), list) else []
        out["sol_label_backfill_v"] = _int(r.get("sol_label_backfill_v"))   # one-time Decide-labeling backfill guard
        out["removed_signal_ids"] = r.get("removed_signal_ids") if isinstance(r.get("removed_signal_ids"), list) else []
        out["corr_backfill_v"] = _int(r.get("corr_backfill_v"))
        # The graph build this snapshot was pinned to. Projected so a READER can compare it —
        # build_stamp had five writers and zero readers, which is why a re-minted id space showed
        # up as N silent "record not found" drops instead of one legible message.
        out["build_pin"] = r.get("build_pin") if isinstance(r.get("build_pin"), dict) else {}
        out["file_insights"] = r.get("file_insights") if isinstance(r.get("file_insights"), list) else []
        # Measure: the derived North-Star metric (candidate, with math) + the locked state.
        out["tracking_metric"] = r.get("tracking_metric") if isinstance(r.get("tracking_metric"), dict) else {}
        out["measure"] = r.get("measure") if isinstance(r.get("measure"), dict) else {}
        # EXTERNAL WEB SIGNAL — "what people are saying online" (the initiative detail renders it
        # as a voice-of-customer section). {} when the investigation had no external data.
        out["external_signals"] = r.get("external_signals") if isinstance(r.get("external_signals"), dict) else {}
        # The frozen ref→record map the Validate evidence rows render from. Detail-only: it is
        # sized to the investigation's citations, not to the list view, and the list endpoint must
        # never pay for it.
        out["evidence_catalog"] = r.get("evidence_catalog") if isinstance(r.get("evidence_catalog"), dict) else {}
        # The premium persisted Report {meta, investigation(frozen), spec}. Assembled by the
        # `reports` package (auto-built on create, regenerable). Rides verbatim (schemaless).
        out["report"] = r.get("report") if isinstance(r.get("report"), dict) else {}
    return out


# ── CRUD ────────────────────────────────────────────────────────────────────────
def _build_pin(db=None):
    """The KG build stamp to pin this initiative to: {build_id, content_rev, id_space}.

    `{}` on any failure — and a reader MUST treat `{}` as "unknown, verify" rather than
    "unchanged", which is `build_stamp.current()`'s own stated contract. Never raises: a missing
    pin must cost a warning, never the initiative.
    """
    try:
        from brain import build_stamp as _bs
        cur = _bs.current(db or _active_kg_db() or "atmos_kg") or {}
        return {k: cur.get(k) for k in ("build_id", "content_rev", "id_space") if cur.get(k)}
    except Exception:                                                 # noqa: BLE001
        return {}


def build_pin_status(it, db=None):
    """Compare an initiative's pinned build against the graph's CURRENT one.

    {"state": current|unknown|id_space_mismatch|rebuilt, "pinned": {...}, "current": {...}}

    Deliberately three-valued rather than a boolean: "no pin" (a legacy row) is a different fact
    from "pinned and matching", and reporting the former as OK is the false guarantee this exists
    to prevent. `id_space_mismatch` is the serious one — the id derivation itself changed, so
    nothing is expected to resolve. `rebuilt` means the same id space but a different corpus
    revision, where SOME ids may survive.
    """
    pin = (it or {}).get("build_pin") if isinstance(it, dict) else None
    pin = pin if isinstance(pin, dict) else {}
    try:
        from brain import build_stamp as _bs
        cur = _bs.current(db or _active_kg_db() or "atmos_kg") or {}
    except Exception:                                                 # noqa: BLE001
        cur = {}
    out = {"pinned": pin, "current": cur}
    if not pin or not cur:
        return {**out, "state": "unknown"}
    if pin.get("id_space") and cur.get("id_space") and pin["id_space"] != cur["id_space"]:
        return {**out, "state": "id_space_mismatch"}
    if pin.get("build_id") and cur.get("build_id") and pin["build_id"] != cur["build_id"]:
        return {**out, "state": "rebuilt"}
    return {**out, "state": "current"}


def create_from_investigation(payload, target=None):
    """Create an initiative from a completed investigation. payload = {result, product_id, thread_id,
    message_id}. Owner = the request's signed-in user; product bound (+ validated) from product_id."""
    target = ensure_schema(target)
    result = payload.get("result") or {}
    product_id, product_name = _product_name((payload.get("product_id") or "").strip() or None, target)
    d = _derive(result)
    # an AI-generated title may be supplied by the endpoint; else use the derived name
    name = (payload.get("name") or "").strip()[:160] or d["name"]
    # Identify substrate — signals + source mix (deterministic); problem_statement + clusters are AI,
    # computed by the endpoint and passed in. All store natively as nested JSON via INSERT CONTENT.
    ident = payload.get("identify") if isinstance(payload.get("identify"), dict) else derive_identify(result, thread_id=payload.get("thread_id"))
    problem_statement = payload.get("problem_statement") if isinstance(payload.get("problem_statement"), dict) else {}
    clusters = payload.get("clusters") if isinstance(payload.get("clusters"), list) else []
    validate = payload.get("validate") if isinstance(payload.get("validate"), dict) else {}
    now = _now()
    _tm = result.get("tracking_metric") if isinstance(result.get("tracking_metric"), dict) else {}
    doc = {
        "id": f"in_{uuid.uuid4().hex[:12]}",          # internal FK key (unchanged everywhere)
        "human_id": f"IN-{next_seq('initiative', target)}",   # the Jira-style display key (IN-1, IN-2, …)
        "workspace_id": _active_workspace_id(),
        "product_id": product_id,
        "product_name": product_name,
        "name": name,
        "kind": d["kind"],
        "category": d["category"],
        "impact": d["impact"],
        "stage": d["stage"],
        "lifecycle_status": "in_progress",
        # the table count == the Identify count: the distinct real signals we actually cluster
        "signals": ident.get("signals_total") or d["signals"],
        "confidence": d["confidence"],
        "confidence_pct": d["confidence_pct"],
        # I/E/C bars: I = the full grounded signal count (== the Signals column), not the survivor subset
        "tc": {**d["tc"], "i": ident.get("signals_total") or d["tc"].get("i")},
        "reporter": _owner_fields(),   # FIXED creator/investigator — never reassignable
        "owner": _owner_fields(),      # defaults to the reporter; the reporter can reassign it to another member
        "archived": False,
        "source": {
            "thread_id": (payload.get("thread_id") or "")[:120],
            "message_id": (payload.get("message_id") or "")[:120],
            "query": (result.get("query") or "")[:400],
            # SPLIT metadata (present only when one investigation is divided into N initiatives:
            # split_index/split_total/group_label). {} for a normal single create → no-op there.
            **(payload.get("source_extra") if isinstance(payload.get("source_extra"), dict) else {}),
        },
        "snapshot": d["snapshot"],
        "problem_statement": problem_statement,
        "clusters": clusters,
        "validate": validate,
        # raw investigation hypotheses captured at create (LLM-free) so the Hypotheses tab works even if
        # the case file is later evicted; the AI-touched cards are built + cached lazily on first view.
        "hypotheses_src": payload.get("hypotheses_src") if isinstance(payload.get("hypotheses_src"), list) else [],
        "primary_hyp_id": (payload.get("primary_hyp_id") or "")[:16],
        # THE FROZEN EVIDENCE CATALOG — {F1: {node_id, integration, stream, label, quote, time}}.
        #
        # This is what makes Validate's evidence rows show REAL records instead of the bare
        # "Grounded fact cited in the investigation" placeholder. It used to be re-derived on
        # EVERY hypotheses GET from an external case file looked up by thread_id — and for a chat
        # investigation that case file is NEVER WRITTEN (the aichat lane is ephemeral and returns
        # before `store_case_file`), so the catalog was empty every single time and every ref fell
        # through to the placeholder. Worse, `active_pin` returns the thread's LATEST case file, so
        # a second investigation in the same chat silently re-pointed every earlier initiative's
        # evidence at the new run.
        #
        # The data was always present in the investigation RESULT (`facts` + `ref_to_id` +
        # `ref_meta`); it was simply never persisted. Freezing it here makes the evidence a
        # property of the initiative, immune to case-file eviction and to later investigations.
        "evidence_catalog": payload.get("evidence_catalog") if isinstance(payload.get("evidence_catalog"), dict) else {},
        # Built at CREATE (see server._build_initiative_cards) so the first Validate open makes
        # zero LLM calls. `hypotheses_v` is the cache version; 0 means "not built" and is only
        # reachable now for a legacy row.
        "hypotheses": payload.get("hypotheses") if isinstance(payload.get("hypotheses"), list) else [],
        "hypotheses_v": _int(payload.get("hypotheses_v")),
        "hyp_polish": {},    # per-hypothesis AI-polish cache {id:{raw,polished}} (rebuild touches only new ones)
        # Decide → Solutions: default solutions generated at create (the ledger), the lazy-built cards cache,
        # and the PM's selected current solution (empty until the PM picks the starting one).
        "solutions_src": payload.get("solutions_src") if isinstance(payload.get("solutions_src"), list) else [],
        # Solution CARDS + the alignment matrix are also built at create. `_attach_solution_hyp_fit`
        # used to recompute alignment (an EmbeddingGemma pass over every solution and hypothesis)
        # on EVERY solutions GET — its own docstring said "computed fresh on every read, NOT
        # persisted" — which is both the latency and the reason BEST FIT could disagree with the
        # hypothesis card rendered beside it.
        "solutions": payload.get("solutions") if isinstance(payload.get("solutions"), list) else [],
        "solutions_v": _int(payload.get("solutions_v")),
        "solutions_polish": {},
        "current_solution_id": (payload.get("current_solution_id") or "")[:16],
        "corr_backfill_v": 1,   # new initiatives have NO legacy signals → the one-time correlation backfill is "done"
        # THE GRAPH BUILD THIS SNAPSHOT WAS PINNED TO.
        #
        # An initiative stores node ids and nothing else about the graph that minted them. When the
        # corpus is REPLACED (integration_raw re-seeded from a different dataset), those ids stop
        # resolving and every surface degrades by silently DROPPING rows while the stored count
        # still claims they exist — "0 rows of 663", with nothing able to say why. Measured on this
        # workspace: 12,225 of 12,284 refs (99.5%) across 82 persisted investigation payloads are
        # dead, all from before the rebuild, and the records are genuinely unrecoverable (their text
        # is absent from the current graph).
        #
        # `brain/build_stamp.py` was written for exactly this and had ZERO readers — stamped by
        # run_all / run_incremental / ingest.engine and consumed by nobody. Pinning it here is what
        # lets a reader distinguish "this record was deleted" from "the whole id space was re-minted
        # under me" and report it ONCE for the snapshot instead of N times as phantom absences.
        # `{}` means UNKNOWN and must be treated as "verify", never as "unchanged" (build_stamp's
        # own contract).
        "build_pin": _build_pin(),
        "signals_list": ident.get("signals_list") or [],
        "source_mix": ident.get("source_mix") or [],
        "signals_total": ident.get("signals_total") or 0,
        # the measured-event scope ids (backs the clickable "Events measured" → Data deep-link)
        "event_signal_ids": ident.get("event_signal_ids") if isinstance(ident.get("event_signal_ids"), list) else [],
        # R-Metric: the North-Star tracking metric the investigation DERIVED at query time
        # (full math + the value computed then = the candidate Measure baseline). Schemaless;
        # rides verbatim from result → initiative → the Measure lock. {} when none was derivable.
        "tracking_metric": _tm,
        # EXTERNAL WEB SIGNAL — "what people are saying online" from the scraped external sources
        # the investigation folded in (top sources, sentiment, recurring themes, verbatim quotes with
        # links). Schemaless; rides verbatim from result → initiative so the PM sees the whole
        # product picture (internal telemetry + external voice). {} when the run had no external data.
        "external_signals": result.get("external_signals") if isinstance(result.get("external_signals"), dict) else {},
        # AUTO-LOCK: the metric is analysed + LOCKED at investigation time (the value computed then is the
        # immutable baseline). After the Act phase Ships (stage→measure) the Measure daemon watches it grow.
        # {} when the run derived no lockable metric — the PM can still lock manually later.
        "measure": _build_measure_lock(_tm, now),
        "created_at": now,
        "updated_at": now,
    }
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape(doc, detail=True)


# ── D1: background-build lifecycle for an investigation-shaped 'Generate initiative' ──────────────
# create_pending() is the FAST synchronous half (deterministic fields only, no LLM/clustering) —
# server.create_initiative_ep persists this and returns immediately. finish_build() is the single
# atomic write the background worker makes once ALL the heavy derivation (title/problem-statement/
# clusters/validate/solutions/hypotheses) is ready — so a client reading the row mid-build only ever
# sees the row it started with (empty heavy fields, build_status='running') or the COMPLETE result,
# never something in between. request_build_cancel()/mark_build_cancelled() are the cooperative-cancel
# pair: the endpoint flips 'cancelling', the worker notices it at its next checkpoint and finalizes
# 'cancelled'; finish_build() itself refuses to overwrite a 'cancelling'/'cancelled' row with 'ready' —
# that guard is what makes cancellation correct even if a worker's own checkpoint races the request.
def create_pending(payload, target=None):
    """FAST path for a non-manual 'Generate initiative': persist a new row IMMEDIATELY with every
    field `_derive` can compute WITHOUT an LLM call or clustering (name/kind/category/impact/
    confidence/tc/snapshot — identical math to create_from_investigation), owner/reporter/source, and
    build_status='running'. Every HEAVY field (problem_statement/clusters/validate/hypotheses_src/
    solutions_src/signals_list/source_mix/event_signal_ids/tracking_metric/external_signals) starts
    EMPTY — finish_build() is the only thing that ever populates them, atomically. Returns the
    DETAIL-shaped row (server.py hands its id straight to the background worker)."""
    target = ensure_schema(target)
    result = payload.get("result") or {}
    product_id, product_name = _product_name((payload.get("product_id") or "").strip() or None, target)
    d = _derive(result)
    name = (payload.get("name") or "").strip()[:160] or d["name"]
    now = _now()
    doc = {
        "id": f"in_{uuid.uuid4().hex[:12]}",
        "human_id": f"IN-{next_seq('initiative', target)}",
        "workspace_id": _active_workspace_id(),
        "product_id": product_id,
        "product_name": product_name,
        "name": name,
        "kind": d["kind"],
        "category": d["category"],
        "impact": d["impact"],
        "stage": d["stage"],
        "lifecycle_status": "in_progress",
        "signals": d["signals"],                 # corrected to the exact Identify count by finish_build
        "confidence": d["confidence"],
        "confidence_pct": d["confidence_pct"],
        "tc": d["tc"],                            # tc.i corrected by finish_build once real signals exist
        "reporter": _owner_fields(),
        "owner": _owner_fields(),
        "archived": False,
        "source": {
            "thread_id": (payload.get("thread_id") or "")[:120],
            "message_id": (payload.get("message_id") or "")[:120],
            "query": (result.get("query") or "")[:400],
            # SPLIT metadata (present only when one investigation is divided into N initiatives:
            # split_index/split_total/group_label). {} for a normal single create → no-op there.
            **(payload.get("source_extra") if isinstance(payload.get("source_extra"), dict) else {}),
        },
        "snapshot": d["snapshot"],
        "problem_statement": {},
        "clusters": [],
        "validate": {"graph": {}, "confidence": {}},
        "hypotheses_src": [],
        "primary_hyp_id": "",
        "hypotheses": [],
        "hypotheses_v": 0,
        "hyp_polish": {},
        "solutions_src": [],
        "solutions": [],
        "solutions_v": 0,
        "solutions_polish": {},
        "current_solution_id": "",
        "corr_backfill_v": 1,
        "signals_list": [],
        "source_mix": [],
        "signals_total": 0,
        "event_signal_ids": [],
        "tracking_metric": {},
        "external_signals": {},
        "measure": {},
        "created_at": now,
        "updated_at": now,
        "build_status": "running",
        "build_step": "Queued",
        "build_error": "",
        "build_started_at": now,
        "build_finished_at": None,
        # RESUMABILITY: stash the raw investigation result on the row so a background build orphaned by
        # a process restart/crash/reload (a daemon thread can't survive one, and the result is otherwise
        # gone) can be RE-SPAWNED by the build watchdog. Cleared by finish_build. Never surfaced by
        # _shape → never leaks to the frontend.
        "build_input": result,
        "build_attempts": 0,
    }
    _arcade(f"INSERT INTO {_TYPE} CONTENT :doc", {"doc": doc}, target, kind="command")
    return _shape(doc, detail=True)


def set_build_status(iid, status, step=None, error=None, target=None):
    """Lightweight progress ping the background worker makes between stages (build_status/build_step
    only — never the heavy fields). Best-effort; never raises into the worker. Not lock-protected (it
    only ever moves 'pending'/'running' → 'running', which finish_build's terminal guard makes safe
    even under a race with a cancel request — see the module note above)."""
    target = ensure_schema(target)
    status = status if status in BUILD_STATUSES else "running"
    sets, params = ["build_status=:pbs", "updated_at=:pup"], {"id": iid, "pbs": status, "pup": _now()}
    if step is not None:
        sets.append("build_step=:pbstep"); params["pbstep"] = str(step)[:160]
    if error is not None:
        sets.append("build_error=:pberr"); params["pberr"] = str(error)[:2000]
    try:
        _arcade(f"UPDATE {_TYPE} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
        return True
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] set_build_status failed:", e)
        return False


def set_build_input(iid, result, target=None):
    """Re-stash the build's resumable input mid-flight.

    `create_pending` writes `build_input` once, at insert, from what the caller already had. A
    DOCUMENT build does not have its input then — the files have not been read yet — so it seeds the
    row with a bare stub and calls this the moment the (expensive: LLM + NLI) synthesis completes.
    Without it, a crash after synthesis would discard the analysis and the watchdog would find only
    the stub, so the work would be lost even though it had finished.

    Best-effort and never raises into the worker: failing to store the resume point must not fail a
    build that is otherwise fine — it only costs recoverability if the process then dies."""
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_TYPE} SET build_input=:pbin, updated_at=:pup WHERE id=:id",
                {"id": iid, "pbin": result if isinstance(result, dict) else {}, "pup": _now()},
                target, kind="command")
        return True
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] set_build_input failed:", e)
        return False


def get_build_status(iid, target=None):
    """Cheap read of just the build-lifecycle columns — the worker's cooperative-cancel check between
    stages, without re-shaping the whole detail row each time. {} on failure/not-found (never raises)."""
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT build_status, build_step FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": iid}, target)
        return rows[0] if rows else {}
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] get_build_status failed:", e)
        return {}


def request_build_cancel(iid, target=None):
    """User clicked Cancel on an in-flight build. Cooperative: flips build_status → 'cancelling' ONLY
    while a build is genuinely in flight ('pending'/'running'); the worker notices at its next
    checkpoint and finalizes to 'cancelled' via mark_build_cancelled(). Lock-protected read-then-write
    so this can never race finish_build()'s own terminal write (see the module note above). Returns
    the fresh DETAIL row, or None when there's nothing in-flight to cancel (already ready/failed/
    cancelled, or the id doesn't exist) — the caller should treat None as 'no-op, not an error'."""
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target)
        if not existing or existing.get("build_status") not in ("pending", "running"):
            return None
        try:
            _arcade(f"UPDATE {_TYPE} SET build_status=:pbs, build_step=:pbstep, updated_at=:pup WHERE id=:id",
                    {"pbs": "cancelling", "pbstep": "Cancelling…", "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:                                        # noqa: BLE001
            print("[initiatives] request_build_cancel failed:", e)
            return None
    return get_initiative(iid, target, detail=True)


def mark_build_cancelled(iid, target=None):
    """The worker's side of a cooperative cancel: it noticed build_status=='cancelling' at a checkpoint
    and stops without writing any of the heavy fields it had computed so far — the row stays exactly
    as create_pending() left it (all containers empty), now stamped 'cancelled' so the UI can show a
    clear, honest 'stopped, nothing built' state rather than something half-populated. Lock-protected;
    refuses to clobber a row that already reached a terminal state some other way."""
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target)
        if not existing or existing.get("build_status") not in ("pending", "running", "cancelling"):
            return False
        try:
            _arcade(f"UPDATE {_TYPE} SET build_status=:pbs, build_step=:pbstep, build_finished_at=:pbfin, "
                    f"build_input=:pbin, updated_at=:pup WHERE id=:id",
                    {"pbs": "cancelled", "pbstep": "Cancelled", "pbfin": _now(), "pbin": {}, "pup": _now(), "id": iid},
                    target, kind="command")
            return True
        except Exception as e:                                        # noqa: BLE001
            print("[initiatives] mark_build_cancelled failed:", e)
            return False


def fail_build(iid, error, target=None):
    """The worker hit an unrecoverable error — record it VISIBLY on the row (build_status='failed' +
    build_error=<the real reason>) instead of the initiative silently never finishing. Lock-protected;
    refuses to clobber a row a cancel already finalized (a stop wins over a late failure report)."""
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target)
        if not existing or existing.get("build_status") not in ("pending", "running"):
            return False
        try:
            _arcade(f"UPDATE {_TYPE} SET build_status=:pbs, build_step=:pbstep, build_error=:pberr, "
                    f"build_finished_at=:pbfin, build_input=:pbin, updated_at=:pup WHERE id=:id",
                    {"pbs": "failed", "pbstep": "Failed", "pberr": str(error)[:2000], "pbfin": _now(),
                     "pbin": {}, "pup": _now(), "id": iid}, target, kind="command")
            return True
        except Exception as e:                                        # noqa: BLE001
            print("[initiatives] fail_build failed:", e)
            return False


def finish_build(iid, fields, target=None):
    """The ONE atomic write that lands the complete heavy derivation: name/problem_statement/clusters/
    validate/hypotheses_src/primary_hyp_id/solutions_src + the Identify substrate (`fields['ident']` —
    signals_list/signals_total/source_mix/event_signal_ids, which also corrects `signals`/`tc.i` from
    create_pending()'s provisional counts) + tracking_metric/external_signals, then build_status='ready'.
    Lock-protected: refuses to write 'ready' unless the row is CURRENTLY 'pending'/'running' — i.e. it
    ONLY ever completes a build that is genuinely still in flight, never overwrites a row that already
    reached ANY terminal state (cancelling/cancelled/failed/ready) by some other path. That allowlist
    (not just a cancelled-specific denylist) is the actual correctness backstop for cancellation — a
    worker's own per-stage checks are only for stopping wasted work early; this is what guarantees a
    cancelled OR failed build can never be silently resurrected as 'ready' and presented as done, even
    if a stray/duplicate finish_build() call landed late. Returns the fresh DETAIL row, or None on
    failure/lost race."""
    target = ensure_schema(target)
    fields = fields or {}
    ident = fields.get("ident") if isinstance(fields.get("ident"), dict) else {}
    with _update_lock:
        existing = get_initiative(iid, target)
        if not existing or existing.get("build_status") not in ("pending", "running"):
            return None    # not in flight anymore (terminal some other way) — never overwrite it as 'ready'
        signals_total = _int(ident.get("signals_total"))
        existing_tc = existing.get("tc") if isinstance(existing.get("tc"), dict) else {}
        tc = {**existing_tc, "i": signals_total or existing_tc.get("i")}
        params = {
            "id": iid, "pup": _now(),
            "pname": (fields.get("name") or existing.get("name") or "")[:160],
            "pprob": fields.get("problem_statement") if isinstance(fields.get("problem_statement"), dict) else {},
            "pcl": fields.get("clusters") if isinstance(fields.get("clusters"), list) else [],
            "pval": fields.get("validate") if isinstance(fields.get("validate"), dict) else {},
            "phsrc": fields.get("hypotheses_src") if isinstance(fields.get("hypotheses_src"), list) else [],
            "pphid": (fields.get("primary_hyp_id") or "")[:16],
            "pssrc": fields.get("solutions_src") if isinstance(fields.get("solutions_src"), list) else [],
            "psl": ident.get("signals_list") if isinstance(ident.get("signals_list"), list) else [],
            "pst": signals_total,
            "psm": ident.get("source_mix") if isinstance(ident.get("source_mix"), list) else [],
            "pesi": ident.get("event_signal_ids") if isinstance(ident.get("event_signal_ids"), list) else [],
            "psig": signals_total or _int(existing.get("signals")),
            "ptc": tc,
            "ptm": fields.get("tracking_metric") if isinstance(fields.get("tracking_metric"), dict) else {},
            "pext": fields.get("external_signals") if isinstance(fields.get("external_signals"), dict) else {},
            # AUTO-LOCK the derived metric at build finalize (mirrors create_from_investigation) — a build
            # row is never locked before this, so freezing the investigation-time baseline here is correct.
            "pms": _build_measure_lock(fields.get("tracking_metric") if isinstance(fields.get("tracking_metric"), dict) else {}, _now()),
            "pbstatus": "ready", "pbstep": "", "pberr": "", "pbfin": _now(),
            "pbin": {},   # drop the stashed investigation result now the build is done (resumability no longer needed)
        }
        cols = ["name=:pname", "problem_statement=:pprob", "clusters=:pcl", "validate=:pval",
                "hypotheses_src=:phsrc", "primary_hyp_id=:pphid", "solutions_src=:pssrc",
                "signals_list=:psl", "signals_total=:pst", "source_mix=:psm",
                "event_signal_ids=:pesi", "signals=:psig", "tc=:ptc", "tracking_metric=:ptm",
                "external_signals=:pext", "measure=:pms", "build_status=:pbstatus",
                "build_step=:pbstep", "build_error=:pberr", "build_finished_at=:pbfin",
                "build_input=:pbin", "updated_at=:pup"]
        # ── OPTIONAL: the FROZEN evidence catalog and the pre-built Validate/Decide cards ──────
        # `create_from_investigation` persists these; this function never did, so a background
        # build's `evidence_catalog`/`hypotheses`/`solutions` were accepted in `fields` and then
        # silently dropped — the caller had no way to tell, and Validate fell back to rendering
        # "Grounded fact cited in the investigation" with no record behind it (the exact state
        # freezing the catalog at create was introduced to fix).
        #
        # Written ONLY when the caller actually supplies the key. That guard is what keeps the
        # existing investigation-resume caller (`server._spawn_initiative_build`, which passes
        # none of them) byte-identical: absent key → column untouched → the lazy first-view build
        # still owns it, exactly as before.
        # `confidence`/`confidence_pct`/`impact`/`snapshot` are OPTIONAL for the same reason and with
        # the same guard. They exist because a build can now be spawned BEFORE its evidence is known:
        # a document build creates its row first (so the user gets an id and a progress banner
        # immediately) and only then reads the files, so the honest confidence does not exist until
        # this call. `create_pending` seeds them from whatever `_derive` could compute up front —
        # which for a document build is deliberately nothing — and this lands the real values.
        # An investigation build passes none of these keys, so its columns are untouched.
        _opt = (("evidence_catalog", "pecat", dict, {}), ("hypotheses", "phyp", list, []),
                ("solutions", "psol", list, []), ("hypotheses_v", "phypv", int, 0),
                ("solutions_v", "psolv", int, 0), ("snapshot", "psnap", dict, {}))
        for key, pname, typ, default in _opt:
            if key not in fields:
                continue
            val = fields.get(key)
            params[pname] = (_int(val) if typ is int else (val if isinstance(val, typ) else default))
            cols.append(f"{key}=:{pname}")
        if "confidence" in fields:
            # Closed vocabulary, exactly as `_derive` enforces it — an off-vocab label would silently
            # become None downstream and the initiative would show no confidence at all.
            params["pconf"] = _clean(fields.get("confidence"), CONFIDENCE, None)
            cols.append("confidence=:pconf")
        if "confidence_pct" in fields:
            params["pconfp"] = _int_or_none(fields.get("confidence_pct"))
            cols.append("confidence_pct=:pconfp")
            # keep the TC snapshot's confidence leg consistent with the number just written
            params["ptc"] = {**tc, "c": params["pconfp"]}
        if "impact" in fields:
            params["pimp"] = _clean(fields.get("impact"), IMPACTS, existing.get("impact") or "medium")
            cols.append("impact=:pimp")
        sql = f"UPDATE {_TYPE} SET {', '.join(cols)} WHERE id=:id"
        try:
            _arcade(sql, params, target, kind="command")
        except Exception as e:                                        # noqa: BLE001
            print("[initiatives] finish_build failed:", e)
            return None
    return get_initiative(iid, target, detail=True)


def _parse_ts(ts):
    try:
        return datetime.strptime(str(ts)[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc) if ts else None
    except Exception:
        return None


def list_stale_builds(stale_sec=0, before_iso=None, target=None):
    """Rows whose background build is IN-FLIGHT ('pending'/'running'/'cancelling') but that a live worker
    can no longer finish or fail on its own (its daemon thread died on a process restart/crash/reload).
    Two, AND-ed, staleness signals:
      • `stale_sec` — heartbeat age: updated_at (pinged by set_build_status at every stage) older than
        this. The PERIODIC loop uses a generous value so it never grabs a build that's merely slow.
      • `before_iso` — an absolute cutoff: only rows last touched BEFORE this timestamp. The STARTUP
        sweep passes the process boot time here so it resumes builds orphaned by the PREVIOUS process
        WITHOUT ever grabbing a build the CURRENT process just started (whose updated_at is post-boot).
    Returns the minimal fields the watchdog needs to resume/finalize each: id, build_status,
    build_attempts, the stashed build_input (the investigation result to re-run), source
    (thread_id/message_id) and name. Never raises → [] on failure."""
    target = ensure_schema(target)
    try:
        rows = _arcade(
            f"SELECT id, build_status, build_attempts, build_input, source, name, updated_at "
            f"FROM {_TYPE} WHERE build_status IN ['pending','running','cancelling']", None, target)
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] list_stale_builds failed:", e)
        return []
    now = datetime.now(timezone.utc)
    cutoff = _parse_ts(before_iso) if before_iso else None
    out = []
    for r in rows or []:
        d = _parse_ts(r.get("updated_at"))
        age = (now - d).total_seconds() if d else 1e9
        if age < stale_sec:
            continue
        # boot-cutoff gate (startup sweep only): skip anything touched AT/AFTER boot — a build the
        # CURRENT process started, whose live thread we must not race. A row with an unparseable
        # updated_at is left for the periodic loop (before_iso=None) rather than resumed blindly here.
        if cutoff is not None and (d is None or d >= cutoff):
            continue
        out.append(r)
    return out


def bump_build_attempt(iid, target=None):
    """Increment build_attempts AND refresh updated_at (so a just-resumed build isn't immediately
    re-detected as stale before its worker's first heartbeat). Returns the new count (0 on failure)."""
    target = ensure_schema(target)
    try:
        cur = _arcade(f"SELECT build_attempts FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": iid}, target)
        n = _int(cur[0].get("build_attempts") if cur else 0) + 1
        _arcade(f"UPDATE {_TYPE} SET build_attempts=:n, updated_at=:pup WHERE id=:id",
                {"n": n, "pup": _now(), "id": iid}, target, kind="command")
        return n
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] bump_build_attempt failed:", e)
        return 0


def list_initiatives(product_id=None, include_archived=True, target=None):
    target = ensure_schema(target)
    where, params = [], {}
    if product_id:
        where.append("product_id = :pid")
        params["pid"] = product_id
    if not include_archived:
        where.append("(archived IS NULL OR archived = false)")
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    try:
        rows = _arcade(f"SELECT FROM {_TYPE}{clause} ORDER BY updated_at DESC", params or None, target)
        return [_shape(r, target=target) for r in rows]
    except Exception as e:
        print("[initiatives] list failed:", e)
        return []


def list_with_counts(product_id=None, target=None):
    """The list + header counts: total ACTIVE, stale (active, not updated in INITIATIVE_STALE_DAYS),
    and archived."""
    items = list_initiatives(product_id=product_id, include_archived=True, target=target)
    stale_days = int(os.environ.get("INITIATIVE_STALE_DAYS", "14"))
    now = datetime.now(timezone.utc)
    stale = archived = active = 0
    for it in items:
        if it.get("archived"):
            archived += 1
            continue
        active += 1
        ts = it.get("updated_at")
        try:
            d = datetime.strptime(ts, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc) if ts else None
        except Exception:
            d = None
        if d and (now - d).days >= stale_days:
            stale += 1
    return {"items": items, "counts": {"total": active, "stale": stale, "archived": archived}}


def get_initiative(iid, target=None, detail=False):
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} WHERE id=:id LIMIT 1", {"id": iid}, target)
        return _shape(rows[0], detail=detail, target=target) if rows else None
    except Exception as e:
        print("[initiatives] get failed:", e)
        return None


def set_effective_confidence(iid, base_pct, eff_pct, boost, target=None, post_evidence_adjustment=0):
    """Materialize the derived initiative confidence for lean portfolio reads.

    ``boost`` is the complete derived delta (legacy solution corroboration plus
    admissible post-creation *statement* evidence). ``post_evidence_adjustment``
    is stored separately for an auditable explanation.  A proposed intervention
    is intentionally never passed as evidence here.  This remains a read-time
    materialization: it must not alter ``updated_at`` or the grounded base.
    Best-effort; never raises into the request.
    """
    try:
        target = ensure_schema(target)
        _arcade(
            f"UPDATE {_TYPE} SET confidence_pct_effective=:pe, confidence_base_pct=:pb, "
            f"confidence_solution_boost=:pbo, confidence_post_evidence_adjustment=:ppe "
            f"WHERE id=:id",
            {"pe": _int(eff_pct), "pb": _int(base_pct), "pbo": _int(boost),
             "ppe": _int(post_evidence_adjustment), "id": iid},
            target, kind="command")
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] set_effective_confidence failed:", e)


def find_by_thread(thread_id, target=None, detail=False):
    """The initiative created FROM a given investigation thread (source.thread_id), or None. This is the
    investigation→initiative mapping: it enforces one-initiative-per-investigation and lets the AI chat
    locate the initiative for the investigation in the current thread. Scans the (small) per-workspace
    table and matches in Python (robust to ArcadeDB nested-field WHERE quirks)."""
    thread_id = (thread_id or "").strip()
    if not thread_id:
        return None
    target = ensure_schema(target)
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} ORDER BY created_at ASC", None, target)
        for r in rows:
            src = r.get("source") if isinstance(r.get("source"), dict) else {}
            if (src.get("thread_id") or "") == thread_id:
                return _shape(r, detail=detail, target=target)
        return None
    except Exception as e:
        print("[initiatives] find_by_thread failed:", e)
        return None


def find_all_by_thread(thread_id, target=None, detail=False):
    """ALL initiatives created from a given investigation thread (source.thread_id), oldest first. Normally
    a thread has exactly one (find_by_thread), but the split flow creates N siblings from one investigation
    — this returns the whole set so the split endpoint can replace them and the UI can group them."""
    thread_id = (thread_id or "").strip()
    if not thread_id:
        return []
    target = ensure_schema(target)
    out = []
    try:
        rows = _arcade(f"SELECT FROM {_TYPE} ORDER BY created_at ASC", None, target)
        for r in rows:
            src = r.get("source") if isinstance(r.get("source"), dict) else {}
            if (src.get("thread_id") or "") == thread_id:
                out.append(_shape(r, detail=detail, target=target))
    except Exception as e:
        print("[initiatives] find_all_by_thread failed:", e)
    return out


def set_post_routed_version(iid, version, target=None):
    """Stamp the one-time post-solution routing backfill as done for this initiative.

    A separate writer rather than a new key on `update_initiative`, which is deliberately a
    WHITELIST of editable meta (name/type/category/impact/stage/archived/owner) — passing an
    unlisted key there is silently dropped, and a backfill stamp that silently fails to persist
    re-runs the backfill on every read, which is exactly the write-on-read bug it exists to avoid.
    """
    target = ensure_schema(target)
    try:
        _arcade(f"UPDATE {_TYPE} SET post_routed_v=:pv, updated_at=:pu WHERE id=:id",
                {"pv": int(version or 0), "pu": _now(), "id": iid}, target, kind="command")
        return True
    except Exception as e:                                            # noqa: BLE001
        print("[initiatives] set_post_routed_version failed:", e)
        return False


def update_initiative(iid, patch, target=None, override=False):
    """Update editable meta only (name/type/category/impact/stage/archived) + owner reassign. Returns the fresh
    row. `override` (platform super-admin god-mode, OR the single-user/AUTH-off fail-open passed by the route)
    bypasses the role gate AND lets the caller reassign the owner regardless of the reporter rule AND change the
    otherwise-fixed reporter — the ONLY path that mutates reporter."""
    if not override:
        _require_perm()
    target = ensure_schema(target)
    existing = get_initiative(iid, target)
    if not existing:
        return None
    sets, params = [], {"id": iid, "pup": _now()}
    if "name" in patch:
        sets.append("name=:pname"); params["pname"] = (patch.get("name") or "").strip()[:160]
    if "type" in patch:
        sets.append("kind=:pkind"); params["pkind"] = _clean(patch.get("type"), TYPES, existing["type"])
    if "category" in patch:
        sets.append("category=:pcat"); params["pcat"] = _clean(patch.get("category"), CATEGORIES, existing["category"])
    if "impact" in patch:
        sets.append("impact=:pimpact"); params["pimpact"] = _clean(patch.get("impact"), IMPACTS, existing["impact"])
    if "stage" in patch:
        next_stage = _clean(patch.get("stage"), STAGES, _norm_stage(existing.get("stage")))
        sets.append("stage=:pstage"); params["pstage"] = next_stage
        # Re-opening a completed item into real work must not leave a misleading shipped/rollback portfolio
        # outcome behind. Entering Measure itself does not imply shipped — only its explicit controls do.
        if next_stage != "measure":
            sets.append("lifecycle_status=:plifecycle"); params["plifecycle"] = "in_progress"
    if "archived" in patch:
        sets.append("archived=:parch"); params["parch"] = bool(patch.get("archived"))
    if "product_id" in patch:
        # assign / change / remove the bound product (validated; product_name is re-derived server-side)
        rpid, rname = _product_name((patch.get("product_id") or "").strip() or None, target)
        sets.append("product_id=:ppid"); params["ppid"] = rpid or ""
        sets.append("product_name=:ppname"); params["ppname"] = rname or ""
    existing_rep = existing.get("reporter") if isinstance(existing.get("reporter"), dict) else {}
    has_stored_reporter = bool(existing_rep.get("id"))
    if override and "reporter" in patch:
        # The reporter is FIXED for everyone EXCEPT a platform super-admin (override). This is the ONLY path that
        # writes `reporter` from a client patch — never reachable for a normal user (no override).
        new_rep = _norm_person(patch.get("reporter"))
        if new_rep:
            sets.append("reporter=:prep"); params["prep"] = new_rep
            has_stored_reporter = True   # written now → don't also legacy-freeze below
    if "owner" in patch:
        # REASSIGN owner — ONLY the reporter (fixed creator), or a platform super-admin (override=god-mode), may
        # hand ownership to another member. The store-level gate defends direct/subprocess calls; the route also
        # 403s a non-reporter. Owner is never cleared to {}.
        me = str((_active_user() or {}).get("id") or "")
        rep_id = str(existing_rep.get("id") or (existing.get("owner") or {}).get("id") or "")   # legacy fallback: reporter==owner
        owner_id = str((existing.get("owner") or {}).get("id") or "")
        new_owner = _norm_person(patch.get("owner"))
        # override (god-mode) | no identified user (single-user/AUTH-off fail-open) | caller IS the reporter or the current owner
        if new_owner and (override or (not me) or (rep_id and me == rep_id) or (owner_id and me == owner_id)):
            sets.append("owner=:powner"); params["powner"] = new_owner
            # LEGACY-FREEZE: a pre-reporter doc (no stored reporter) — pin the reporter to the CURRENT owner (the
            # original creator) BEFORE swapping the owner, so ownership can't "walk" (each new owner otherwise
            # becoming the reporter via the read-time owner fallback). One-time; future reassigns read the frozen
            # reporter → only the creator (or an admin) can reassign. New docs already store a real reporter.
            if not has_stored_reporter:
                cur_owner = _norm_person(existing.get("owner"))
                if cur_owner:
                    sets.append("reporter=:pfreeze"); params["pfreeze"] = cur_owner
        # else: silently ignore — a non-reporter/non-admin can't reassign
    if not sets:
        return existing
    sets.append("updated_at=:pup")
    try:
        _arcade(f"UPDATE {_TYPE} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[initiatives] update failed:", e)
        return existing
    return get_initiative(iid, target)


def advance_stage(iid, stage, target=None):
    """Move an initiative forward through the five-stage workflow, never backward.

    Workflow actions own these transitions (anchor → Validate, select solution → Decide, completed Act →
    Measure).  The monotonic guard keeps a late or retried action from regressing a team that is already
    further along.  Manual portfolio edits remain available through ``update_initiative``.
    """
    _require_perm()
    target = ensure_schema(target)
    wanted = _norm_stage(stage)
    with _update_lock:
        existing = get_initiative(iid, target)
        if not existing:
            return None
        current = _norm_stage(existing.get("stage"))
        if STAGES.index(wanted) <= STAGES.index(current):
            return existing
        # Entering Measure is not a shipment claim. Explicit Measure controls alone may set tracking,
        # shipped, or rolled back, so every workflow advance starts the portfolio state honestly in progress.
        try:
            _arcade(f"UPDATE {_TYPE} SET stage=:pstage, lifecycle_status=:plifecycle, updated_at=:pup WHERE id=:id",
                    {"pstage": wanted, "plifecycle": "in_progress", "pup": _now(), "id": iid}, target,
                    kind="command")
        except Exception as e:
            print("[initiatives] advance_stage failed:", e)
            return existing
    return get_initiative(iid, target, detail=True)


def refresh_identify(iid, ident, clusters, validate, target=None):
    """Re-derive ONLY the Identify substrate (signal clusters + signals list + signals_total + source mix +
    validate graph) on an EXISTING initiative from a freshly-posted investigation result — used when 'Generate
    initiative' is re-run for a thread that already produced one. Preserves EVERYTHING else (Decide solutions,
    current_solution_id, stage, Act, owner, problem statement, hypotheses). Neutral SET params; ArcadeDB stores
    the list/map natively. Returns the fresh DETAIL row, or None on failure."""
    _require_perm()
    target = ensure_schema(target)
    existing = get_initiative(iid, target)
    if not existing:
        return None
    ident = ident or {}
    params = {"id": iid, "pup": _now(),
              "pcl": clusters if isinstance(clusters, list) else [],
              "psl": ident.get("signals_list") if isinstance(ident.get("signals_list"), list) else [],
              "pst": _int(ident.get("signals_total")),
              "psm": ident.get("source_mix") if isinstance(ident.get("source_mix"), list) else [],
              "pesi": ident.get("event_signal_ids") if isinstance(ident.get("event_signal_ids"), list) else [],
              "pval": validate if isinstance(validate, dict) else {}}
    try:
        _arcade(f"UPDATE {_TYPE} SET clusters=:pcl, signals_list=:psl, signals_total=:pst, source_mix=:psm, "
                f"event_signal_ids=:pesi, validate=:pval, updated_at=:pup WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[initiatives] refresh_identify failed:", e)
        return None
    return get_initiative(iid, target, detail=True)


def set_report(iid, report, target=None):
    """Persist the initiative's premium Report (the `reports` package builds it). ONE canonical,
    regenerable report per initiative — stored as a schemaless `report` field (the same pattern as
    tracking_metric/measure). Serialized with the other read-modify-write mutations via _update_lock;
    NEUTRAL SQL param (:preport) to dodge ArcadeDB reserved-word / comma-parse traps. Returns the
    fresh DETAIL row, or None on failure."""
    target = ensure_schema(target)
    if not isinstance(report, dict):
        return None
    now = _now()
    with _update_lock:
        existing = get_initiative(iid, target)
        if not existing:
            return None
        try:
            _arcade(f"UPDATE {_TYPE} SET report=:preport, updated_at=:pup WHERE id=:id",
                    {"preport": report, "pup": now, "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] set_report failed:", e)
            return None
    return get_initiative(iid, target, detail=True)


def get_report(iid, target=None):
    """Read just the stored report dict ({} if none). Detail read (report rides on detail only)."""
    it = get_initiative(iid, target, detail=True)
    if not it:
        return None
    rep = it.get("report")
    return rep if isinstance(rep, dict) else {}


# ── Measure: lock the investigation-derived North-Star metric + track its growth ──────
# The metric was DERIVED + COMPUTED during the investigation (brain/read/metric.py) and
# rides on the initiative as `tracking_metric`. Locking copies that frozen definition + the
# value-at-investigation-time (the natural baseline) into `measure`; snapshots are appended
# over time. All writes are single-field nested-object SETs (proven pattern, neutral params).
_MEASURE_STATUSES = ("tracking", "shipped", "rolled_back", "paused")


def _write_measure(iid, measure, target):
    """Persist Measure and its portfolio lifecycle atomically.

    Before a baseline is locked (including the transition into the Measure stage) an initiative remains
    `in_progress`. Locking establishes `tracking`; the explicit Measure controls can then mark it `shipped` or
    `rolled_back`. This single writer is used by lock/unlock/status/reading paths, so table and detail cannot
    disagree because one write was missed.
    """
    now = _now()
    measure = measure if isinstance(measure, dict) else {}
    requested = str(measure.get("status") or "").strip().lower()
    lifecycle = requested if measure.get("locked") and requested in LIFECYCLE_STATUSES else "in_progress"
    _arcade(f"UPDATE {_TYPE} SET measure=:pm, lifecycle_status=:pls, updated_at=:pup WHERE id=:id",
            {"pm": measure, "pls": lifecycle, "pup": now, "id": iid}, target, kind="command")
    return get_initiative(iid, target, detail=True)


def _freeze_baseline(m, now):
    """The immutable baseline anchor for a metric = the value computed AT INVESTIGATION TIME (no
    recompute, no prose re-parse). Works for internal (num/den counts) + external (count) slots."""
    m = m if isinstance(m, dict) else {}
    return {
        "value": m.get("value"),
        "value_display": m.get("value_display"),
        "numerator_count": (m.get("numerator") or {}).get("count"),
        "denominator_count": (m.get("denominator") or {}).get("count") if m.get("denominator") else None,
        "delta": m.get("delta"),
        "delta_display": m.get("delta_display"),
        "delta_direction": m.get("delta_direction"),
        "window": m.get("window") or {},
        "derived_at": m.get("derived_at"),
        "locked_at": now,
    }


def _metric_set_slots(tm):
    """The list of slot metrics to lock. From tracking_metric.metric_set when present (north-star +
    supporting + external), else the single tracking_metric as the sole 'main' slot (legacy)."""
    mset = tm.get("metric_set") if isinstance(tm.get("metric_set"), dict) else None
    if mset:
        # NEW SHAPE (metric_alloc): an ordered `slots` list — northstar, supporting_1,
        # supporting_2, external — already carrying slot_id/role. Preferred because the allocator
        # decides the composition per initiative; the reader must not re-derive it.
        if isinstance(mset.get("slots"), list) and mset["slots"]:
            return [s for s in mset["slots"] if isinstance(s, dict)]
        # LEGACY SHAPE — kept so an initiative created before the allocator still opens.
        slots = [mset.get("northstar") or tm, *(mset.get("supporting") or [])]
        if mset.get("external"):
            slots.append(mset["external"])
        return [s for s in slots if isinstance(s, dict) and s.get("metric_name")]
    return [tm]


# ── Measure reading cadence ──────────────────────────────────────────────────────────────
# The PM chooses how often the locked metrics are re-read. Before this there was ONE global env
# knob (MEASURE_POLL_SEC, hourly) for the whole deployment, so "how often is this measured?" had
# no per-initiative answer at all.
#
# `manual` is a first-class choice, not the absence of one: some metrics only make sense to read
# after a deploy, and a silent hourly poll on those is noise dressed up as data.
MEASURE_INTERVALS = {
    # SUB-MINUTE cadences are for watching a change land right after a ship — they are deliberately
    # available, but see `MEASURE_MIN_INTERVAL_SEC`: a reading recomputes the locked recipe over the
    # KG, so a cadence faster than one reading takes would queue behind itself. The daemon skips an
    # initiative whose previous reading is still running rather than stacking them.
    "10s": 10,
    "30s": 30,
    "1m": 60,
    "5m": 300,
    "10m": 600,
    "30m": 1800,
    "1h": 3600,
    "manual": 0,          # 0 => never auto-due; the button is the only trigger
}
# A custom cadence is stored as "custom:<seconds>" so the set is not a closed enum the PM has to
# argue with. Bounded below by the floor so a typo cannot melt the box.
_CUSTOM_PREFIX = "custom:"
MEASURE_MIN_INTERVAL_SEC = int(os.environ.get("MEASURE_MIN_INTERVAL_SEC", "10"))
MEASURE_MAX_INTERVAL_SEC = int(os.environ.get("MEASURE_MAX_INTERVAL_SEC", str(24 * 3600)))
_MEASURE_DEFAULT_INTERVAL = os.environ.get("MEASURE_DEFAULT_INTERVAL", "1h")


def interval_seconds(name):
    """Seconds for a cadence name, or 0 for manual/unknown. Unknown falls back to MANUAL rather
    than to a default cadence — silently measuring more often than asked is worse than not
    measuring, because it looks like real data.

    Also accepts "custom:<seconds>", clamped to [MEASURE_MIN_INTERVAL_SEC, MEASURE_MAX_INTERVAL_SEC]."""
    n = str(name or "").strip().lower()
    if n.startswith(_CUSTOM_PREFIX):
        try:
            secs = int(float(n[len(_CUSTOM_PREFIX):]))
        except Exception:                                             # noqa: BLE001
            return 0
        if secs <= 0:
            return 0
        return max(MEASURE_MIN_INTERVAL_SEC, min(MEASURE_MAX_INTERVAL_SEC, secs))
    return int(MEASURE_INTERVALS.get(n, 0))


def is_valid_interval(name):
    """A named cadence or a well-formed custom one."""
    n = str(name or "").strip().lower()
    return n in MEASURE_INTERVALS or (n.startswith(_CUSTOM_PREFIX) and interval_seconds(n) > 0)


def snapshot_bucket(iso, interval_sec):
    """The idempotency key for a reading, at the RESOLUTION OF THE CADENCE.

    This used to be hardcoded to `iso[:13]` — the HOUR — and `add_measure_snapshot` replaces any
    snapshot sharing a bucket. So taking a reading three times in one hour left ONE point and the
    growth series never moved: the "take a reading" button looked broken, and every sub-hourly
    cadence silently collapsed to one reading per hour no matter how often it ran.

    >= 1h keeps `iso[:13]` byte-identical, so existing rows and the 1h/manual cadences are
    unchanged; finer cadences get minute or second resolution.
    """
    iso = str(iso or "")
    try:
        secs = int(interval_sec or 0)
    except Exception:                                                 # noqa: BLE001
        secs = 0
    if secs >= 3600 or secs <= 0:
        return iso[:13]          # YYYY-MM-DDTHH — unchanged for 1h / manual / legacy
    if secs >= 60:
        return iso[:16]          # YYYY-MM-DDTHH:MM
    return iso[:19]              # YYYY-MM-DDTHH:MM:SS


def set_measure_interval(iid, interval, target=None):
    """Set the reading cadence and re-arm the next due time. Returns the fresh row, or None."""
    _require_perm()
    target = ensure_schema(target)
    name = str(interval or "").strip().lower()
    if not is_valid_interval(name):
        return None
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        m = dict(existing.get("measure") or {})
        if not m:
            return existing                     # nothing locked yet — cadence is meaningless
        m["interval"] = name
        secs = interval_seconds(name)
        # Arm from NOW, not from the last reading: the PM changing cadence expects the new one to
        # start applying immediately, not to inherit a stale due time from the old one.
        m["next_due_at"] = _iso_in(secs) if secs else None
        _write_measure(iid, m, target)
        return get_initiative(iid, target, detail=True)


def _iso_in(seconds):
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) + timedelta(seconds=int(seconds or 0))).isoformat(timespec="seconds")


def arm_measure_due(iid, target=None, from_now=True):
    """(Re)arm `next_due_at` from the initiative's own cadence. Called after Ship and after every
    reading, so the schedule advances instead of firing continuously once it goes overdue."""
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        m = dict(existing.get("measure") or {})
        if not m:
            return existing
        secs = interval_seconds(m.get("interval") or _MEASURE_DEFAULT_INTERVAL)
        m["next_due_at"] = _iso_in(secs) if (secs and from_now) else None
        _write_measure(iid, m, target)
        return get_initiative(iid, target, detail=True)


def _slot_is_lockable(m):
    """ONE slot has a usable baseline: it produced a real value.

    A count of ZERO is a perfectly good baseline ("this error happened 0 times, watch it rise"),
    which is why the test is `is not None` rather than truthiness. A count of NONE is not — the
    old form `not (value is None and type != "count")` returned True for a count whose value was
    None, so an external slot with no scraped corpus locked as `tracking` and Measure then tried
    to plot a series against a baseline that did not exist.
    """
    m = m if isinstance(m, dict) else {}
    if not m:
        return False
    return m.get("value") is not None


def _metric_is_lockable(tm):
    """Is ANY slot lockable?

    This used to gate the ENTIRE set on the north-star alone, so a set whose north-star computed
    None (a rate whose denominator was 0 in the window) locked NOTHING — the supporting slots had
    real values and were discarded with it, and Measure showed "no tracking metric yet" on an
    initiative that had three perfectly good ones.
    """
    tm = tm if isinstance(tm, dict) else {}
    if not tm:
        return False
    return any(_slot_is_lockable(m) for m in _metric_set_slots(tm))


def _build_measure_lock(tm, now=None):
    """Freeze the metric set into a Measure lock. The value computed AT INVESTIGATION TIME becomes
    each baseline. Returns {} only when NOTHING is lockable.

    Per-slot: a slot with no computable value locks as `pending` with an honest reason instead of
    sinking the others, and the external slot with no scraped corpus locks as `no_external_data` —
    present and visible, not an error and not silently missing. Shared by lock_measure (explicit)
    AND the auto-lock at creation, so both freeze an IDENTICAL baseline.
    """
    if not _metric_is_lockable(tm):
        return {}
    now = now or _now()
    metrics = []
    for m in _metric_set_slots(tm):
        lockable = _slot_is_lockable(m)
        status = "tracking" if lockable else (
            "no_external_data" if str(m.get("role") or "") == "external_web" else "pending")
        metrics.append({
            "slot_id": m.get("slot_id") or "main",
            "role": m.get("role") or "northstar",
            "metric": m,                          # the FROZEN definition (formula + per-side recipes)
            "baseline": _freeze_baseline(m, now) if lockable else {},
            "status": status,
            # Say WHY rather than leaving an empty slot the UI has to guess about.
            "reason": "" if lockable else (m.get("reason") or
                                           "no computable value in the measure window"),
            "snapshots": [],
        })
    # The legacy mirror must point at a slot that ACTUALLY LOCKED, else measure_recompute replays a
    # recipe with no baseline to compare against.
    main = next((x for x in metrics if x["slot_id"] == "main" and x["status"] == "tracking"), None) \
        or next((x for x in metrics if x["status"] == "tracking"), None) \
        or (metrics[0] if metrics else None)
    return {
        "locked": True, "locked_at": now, "status": "tracking",
        "metrics": metrics,                       # the SET (each slot: metric + baseline + snapshots)
        # How often a reading is taken. `manual` means only the PM's button; the others are driven
        # by the due-scheduler (see server._measure_poll_scan).
        "interval": _MEASURE_DEFAULT_INTERVAL,
        "next_due_at": None,                      # armed at Ship, not at lock
        # ── legacy MIRROR of the main slot (KEEP: launches/MeasureView/measure_recompute read these) ──
        "metric": (main or {}).get("metric") or tm,
        "baseline": (main or {}).get("baseline") or {},
        "snapshots": [],
    }


def lock_measure(iid, target=None):
    """Lock the derived tracking metric(s) as the initiative's Measure baseline. The value computed
    AT INVESTIGATION TIME is each baseline. When a metric_set is present, freezes ALL slots (north-star
    + supporting + external) into measure.metrics; measure.metric/baseline/snapshots MIRROR the main
    slot so every legacy consumer (launches / MeasureView / recompute) keeps working untouched."""
    _require_perm()
    target = ensure_schema(target)
    it = get_initiative(iid, target, detail=True)
    if not it:
        return {"ok": False, "error": "not found"}
    tm = it.get("tracking_metric") if isinstance(it.get("tracking_metric"), dict) else {}
    if not _metric_is_lockable(tm):
        return {"ok": False, "error": "no derivable metric to lock"}
    measure = _build_measure_lock(tm)
    try:
        return {"ok": True, "initiative": _write_measure(iid, measure, target)}
    except Exception as e:
        print("[initiatives] lock_measure failed:", e)
        return {"ok": False, "error": str(e)}


def unlock_measure(iid, target=None):
    """Clear the Measure lock (the derived tracking_metric stays; only the lock/baseline reset)."""
    _require_perm()
    target = ensure_schema(target)
    try:
        return {"ok": True, "initiative": _write_measure(iid, {}, target)}
    except Exception as e:
        print("[initiatives] unlock_measure failed:", e)
        return {"ok": False, "error": str(e)}


def set_measure_status(iid, status, target=None):
    """tracking → shipped | rolled_back | paused. Tracking continues passively either way."""
    _require_perm()
    target = ensure_schema(target)
    it = get_initiative(iid, target, detail=True)
    measure = it.get("measure") if it and isinstance(it.get("measure"), dict) else {}
    if not measure.get("locked"):
        return {"ok": False, "error": "metric not locked"}
    measure = {**measure, "status": status if status in _MEASURE_STATUSES else "tracking"}
    try:
        fresh = _write_measure(iid, measure, target)
        # A terminal portfolio decision closes the initiative's calendar footprint too. This is defensive
        # against a legacy/manual stage jump with a still-open task; the task history remains intact.
        if measure["status"] in ("shipped", "rolled_back"):
            try:
                from act import store as _act_store
                _act_store.clear_initiative_calendar_events(iid, target=target)
            except Exception:
                pass
        return {"ok": True, "initiative": fresh}
    except Exception as e:
        print("[initiatives] set_measure_status failed:", e)
        return {"ok": False, "error": str(e)}


# One lock per initiative. `add_measure_snapshot` is a full READ-MODIFY-WRITE of the `measure`
# object — it reads every slot, appends to one, and writes the whole thing back — with no
# optimistic-concurrency check. Two writers that interleave both read the SAME `measure`, and the
# second write silently discards the first one's reading. That is not hypothetical here: the
# monitoring daemon and the "Take a reading" button are genuinely concurrent, and a reading that
# vanishes leaves a gap in the growth line with nothing anywhere saying it happened.
#
# A process-local RLock is the right scope: the server runs a single uvicorn worker (the same
# assumption livechat's realtime layer already makes), so this serialises every writer that exists.
# It is deliberately NOT a global lock — two different initiatives must still write in parallel.
_MEASURE_LOCKS = {}
_MEASURE_LOCKS_GUARD = threading.Lock()


def _measure_lock(iid):
    with _MEASURE_LOCKS_GUARD:
        lk = _MEASURE_LOCKS.get(iid)
        if lk is None:
            lk = _MEASURE_LOCKS[iid] = threading.RLock()
        if len(_MEASURE_LOCKS) > 4096:               # bound the map; locks are cheap to re-create
            for k in [k for k in list(_MEASURE_LOCKS) if k != iid][:2048]:
                _MEASURE_LOCKS.pop(k, None)
    return lk


def add_measure_snapshot(iid, snapshot, target=None, cap=2000, slot_id="main"):
    """Append a reading to a metric slot's growth series (idempotent per (slot_id, `hour_bucket`):
    a retry/double-run upserts the same bucket, never duplicates). slot_id='main' (default) also keeps
    the legacy measure.snapshots mirror in sync so launches/MeasureView keep working.

    Serialised per initiative — see _measure_lock. The read and the write must be one critical
    section or a concurrent reading is lost."""
    with _measure_lock(iid):
        return _add_measure_snapshot_locked(iid, snapshot, target, cap, slot_id)


def _add_measure_snapshot_locked(iid, snapshot, target=None, cap=2000, slot_id="main"):
    target = ensure_schema(target)
    it = get_initiative(iid, target, detail=True)
    measure = it.get("measure") if it and isinstance(it.get("measure"), dict) else {}
    if not measure.get("locked"):
        return {"ok": False, "error": "metric not locked"}
    if not isinstance(snapshot, dict):
        return {"ok": False, "error": "bad snapshot"}
    metrics = [dict(m) for m in (measure.get("metrics") or []) if isinstance(m, dict)]
    if not metrics:   # legacy single-metric doc → synthesize a main slot from the mirror
        metrics = [{"slot_id": "main", "role": "northstar",
                    "metric": measure.get("metric") or {},
                    "baseline": measure.get("baseline") or {},
                    "snapshots": measure.get("snapshots") or []}]
    tgt = next((m for m in metrics if m.get("slot_id") == slot_id), None)
    if tgt is None:
        return {"ok": False, "error": f"no slot {slot_id}"}
    snaps = [s for s in (tgt.get("snapshots") or []) if isinstance(s, dict)]
    bucket = snapshot.get("hour_bucket")
    if bucket:
        snaps = [s for s in snaps if s.get("hour_bucket") != bucket]
    snaps.append(snapshot)
    snaps = sorted(snaps, key=lambda s: str(s.get("at") or s.get("hour_bucket") or ""))[-cap:]
    tgt["snapshots"] = snaps
    measure = {**measure, "metrics": metrics}
    if slot_id == "main":                          # keep the legacy mirror in sync
        measure["snapshots"] = snaps
    try:
        return {"ok": True, "initiative": _write_measure(iid, measure, target)}
    except Exception as e:
        print("[initiatives] add_measure_snapshot failed:", e)
        return {"ok": False, "error": str(e)}


def set_hypotheses(iid, hyps, target=None, touch=False, version=None, polish=None):
    """Persist the BUILT Validate→Hypotheses cards (AI-touched statement + confidence + per-card anchor
    flag). Used for both the lazy first-view cache (touch=False — don't disturb the stale clock) and a
    user anchor toggle (touch=True — a real edit). `version` stamps the build model so a cache built by an
    older model is rebuilt, not served stale. `polish` = the per-hypothesis AI-polish cache ({id:{raw,polished}})
    so a rebuild only re-touches NEW hypotheses (not all of them every time). Single-field SET with neutral
    params; ArcadeDB stores the list/map natively. Returns the fresh detail row."""
    if touch:                       # a real user edit (anchor toggle) requires the write permission; the
        _require_perm()             # lazy first-view cache (touch=False) is a benign derived side-effect.
    target = ensure_schema(target)
    if not isinstance(hyps, list):
        return None
    sets, params = ["hypotheses=:phyps"], {"id": iid, "phyps": hyps}
    if version is not None:
        sets.append("hypotheses_v=:phver")
        params["phver"] = int(version)
    if isinstance(polish, dict):
        sets.append("hyp_polish=:phpol")
        params["phpol"] = polish
    if touch:
        sets.append("updated_at=:pup")
        params["pup"] = _now()
    try:
        _arcade(f"UPDATE {_TYPE} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[initiatives] set_hypotheses failed:", e)
        return None
    return get_initiative(iid, target, detail=True)


# ── Decide → Solutions (mirrors the hypotheses lifecycle) ─────────────────────────────────────────────
_SOL_MAX = 40


def _next_sol_id(src):
    n = 0
    for s in src or []:
        if isinstance(s, dict):
            sid = str(s.get("id") or "")
            if sid.startswith("S") and sid[1:].isdigit():
                n = max(n, int(sid[1:]))
    return f"S{n + 1}"


def set_solutions(iid, sols, target=None, touch=False, version=None, polish=None):
    """Persist the BUILT Decide→Solutions cards cache (mirror of set_hypotheses). `version` stamps the build
    model; `polish` = per-solution AI-touch cache. Single-field SET with neutral params. Returns fresh row."""
    if touch:                       # real user edit requires the write permission; the lazy view-cache does not
        _require_perm()
    target = ensure_schema(target)
    if not isinstance(sols, list):
        return None
    sets, params = ["solutions=:psols"], {"id": iid, "psols": sols}
    if version is not None:
        sets.append("solutions_v=:psver"); params["psver"] = int(version)
    if isinstance(polish, dict):
        sets.append("solutions_polish=:pspol"); params["pspol"] = polish
    if touch:
        sets.append("updated_at=:pup"); params["pup"] = _now()
    try:
        _arcade(f"UPDATE {_TYPE} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[initiatives] set_solutions failed:", e)
        return None
    return get_initiative(iid, target, detail=True)


def set_solutions_src(iid, src, target=None):
    """Write the raw solutions ledger AND clear the cards cache (solutions=[], solutions_v=0) so the next
    view rebuilds. Used when default solutions are seeded / the ledger changes."""
    target = ensure_schema(target)
    if not isinstance(src, list):
        return None
    try:
        _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                {"psrc": src, "pe": [], "pz": 0, "pup": _now(), "id": iid}, target, kind="command")
    except Exception as e:
        print("[initiatives] set_solutions_src failed:", e)
        return None
    return get_initiative(iid, target, detail=True)


def set_current_solution(iid, sid, target=None):
    """PM picks the starting / current solution; clears the cards cache so is_current re-derives.
    Keeps the multi-select set in lockstep: selecting a single current IS a one-element selection
    (so `selected_solution_ids` and `current_solution_id` never disagree); clearing empties both."""
    _require_perm()
    target = ensure_schema(target)
    sid = (sid or "")[:16]
    try:
        _arcade(f"UPDATE {_TYPE} SET current_solution_id=:pcs, selected_solution_ids=:psel, "
                f"solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                {"pcs": sid, "psel": ([sid] if sid else []), "pe": [], "pz": 0, "pup": _now(), "id": iid},
                target, kind="command")
    except Exception as e:
        print("[initiatives] set_current_solution failed:", e)
        return None
    return get_initiative(iid, target, detail=True)


def set_selected_solutions(iid, sids, target=None):
    """MULTI-SELECT for Act: the PM picks a SET of solutions to take into Act (each becomes its own
    task group). Validates every id against solutions_src, dedups + preserves order, and pins the
    PRIMARY current solution to the first selected (so the metric binding / legacy single-solution
    consumers stay coherent). Empty set clears the selection AND the current. Clears the cards cache.
    Returns the fresh detail row (or None on miss)."""
    _require_perm()
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        valid = {str(s.get("id")) for s in src if isinstance(s, dict) and s.get("id")}
        clean, seen = [], set()
        for s in (sids or []):
            s = str(s or "")[:16]
            if s and s in valid and s not in seen:
                seen.add(s)
                clean.append(s)
        primary = clean[0] if clean else ""
        try:
            _arcade(f"UPDATE {_TYPE} SET selected_solution_ids=:psel, current_solution_id=:pcs, "
                    f"solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psel": clean, "pcs": primary, "pe": [], "pz": 0, "pup": _now(), "id": iid},
                    target, kind="command")
        except Exception as e:
            print("[initiatives] set_selected_solutions failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def remove_solution(iid, sid, target=None):
    """Remove a SIGNAL-BORN solution from the Decide list (the PM dismissing a carried cluster). Drops it from
    solutions_src, clears it as current if it was, and records its anchor in decide_dismissed so the cluster carry
    won't re-add it. Default-generated solutions are NOT removable here. Clears the cards cache. Returns fresh row."""
    _require_perm()
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        hit = next((s for s in src if isinstance(s, dict) and s.get("id") == sid), None)
        if hit is None or (hit.get("origin") == "default"):
            return existing   # only signal/cluster-born solutions are removable
        anchor = (hit.get("from_signal_id") or "").strip()
        new_src = [s for s in src if not (isinstance(s, dict) and s.get("id") == sid)]
        dismissed = [d for d in (existing.get("decide_dismissed") or []) if isinstance(d, str)]
        if anchor and anchor not in dismissed:
            dismissed.append(anchor)
        cur = existing.get("current_solution_id") or ""
        new_cur = "" if cur == sid else cur
        try:
            _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, decide_dismissed=:pd, current_solution_id=:pc, "
                    f"solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psrc": new_src, "pd": dismissed, "pc": new_cur, "pe": [], "pz": 0, "pup": _now(), "id": iid},
                    target, kind="command")
        except Exception as e:
            print("[initiatives] remove_solution failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def add_solution(iid, sol, target=None):
    """Append a NEW signal-born solution to solutions_src (origin='signal'). Idempotent per from_signal_id.
    Clears the cards cache. Returns (fresh_detail_row, new_sid) — (row,'') on cap/empty, (None,'') on miss."""
    _require_perm()
    target = ensure_schema(target)
    stmt = (sol.get("statement") or "").strip()[:600]
    if not stmt:
        return None, ""
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None, ""
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        sid_from = (sol.get("from_signal_id") or "")[:40]
        if sid_from:
            for s in src:
                if isinstance(s, dict) and s.get("from_signal_id") == sid_from:
                    return existing, s.get("id")   # idempotent: this signal already spawned a solution
        if len(src) >= _SOL_MAX:
            return existing, ""
        sid = _next_sol_id(src)
        entry = {
            "id": sid, "statement": stmt, "detail": (sol.get("detail") or "").strip()[:1200],
            "origin": "signal", "from_signal_id": sid_from,
            "attachments": sol.get("attachments") if isinstance(sol.get("attachments"), list) else [],
            # PROVENANCE AS DATA, not as a refusal to route. `relatedness` is what lets Decide
            # render "unrelated new solution" for a proposal that is a genuine intervention but
            # aimed at a different problem — the six-cell taxonomy's `unrelated + solution`.
            "relatedness": (sol.get("relatedness") or "related")[:16],
            "origin_kind": "post_initiative",
            "source": (sol.get("source") or "")[:40],
            "created_at": _now(),
        }
        new_src = src + [entry]
        try:
            _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psrc": new_src, "pe": [], "pz": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] add_solution failed:", e)
            return existing, ""
        return get_initiative(iid, target, detail=True), sid


def attach_signal_to_solution(iid, sid, attachment, target=None):
    """Record (or refresh) a signal attachment on solution `sid` in solutions_src. Idempotent by signal_id
    (re-attach replaces in place). Clears the cards cache. attachment = {signal_id, relation, worth,
    worth_score, how, count, source, label, at, provenance}. Returns the fresh detail row
    (unchanged on miss).

    POST-CREATION SIGNALS ARE NOW ACCEPTED. This used to reject any id that resolved to an
    `initiative_files` row, on the reasoning that a file created after the initiative "cannot be
    direct evidence for an investigation-created solution". The consequence was that `attachments`
    was permanently `[]` on every initiative created by current code — and since solution
    confidence, the worth-it band and the impact score are all computed FROM attachments, the
    entire Decide scoring layer was structurally inert. It always returned null and nobody could
    tell whether that meant "no evidence" or "not implemented".

    The provenance concern was real but is answered by LABELLING rather than by refusing: every
    attachment carries `provenance` ∈ {investigation, post_initiative}, so pre-initiative evidence
    (what the investigation itself found) stays distinguishable from evidence the ticket accrued
    afterwards — which is exactly the distinction the product wants to SHOW, not suppress.
    """
    _require_perm()
    target = ensure_schema(target)
    sig_id = (attachment.get("signal_id") or "")[:40]
    if not sig_id:
        return None
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        hit = next((s for s in src if isinstance(s, dict) and s.get("id") == sid), None)
        if hit is None:
            return existing
        atts = [a for a in (hit.get("attachments") or []) if isinstance(a, dict) and a.get("signal_id") != sig_id]
        # Default the provenance rather than requiring every caller to remember it: an attachment
        # arriving with none is, by definition, not part of the creation snapshot.
        atts.append({"provenance": "post_initiative", **attachment, "signal_id": sig_id})
        hit["attachments"] = atts
        try:
            _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "pe": [], "pz": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] attach_signal_to_solution failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def dismiss_solution_signal(iid, signal_id, target=None):
    """The PM deletes ONE attached signal from its solution: detaches it from every solution AND records it in
    decide_dismissed_signals so the cluster carry won't re-attach it. Clears the cards cache. Returns fresh row."""
    _require_perm()
    target = ensure_schema(target)
    sig = (signal_id or "")[:40]
    if not sig:
        return None
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        for s in src:
            if isinstance(s, dict):
                s["attachments"] = [a for a in (s.get("attachments") or []) if isinstance(a, dict) and a.get("signal_id") != sig]
        dismissed = [d for d in (existing.get("decide_dismissed_signals") or []) if isinstance(d, str)]
        if sig not in dismissed:
            dismissed.append(sig)
        try:
            _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, decide_dismissed_signals=:pd, solutions=:pe, "
                    f"solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "pd": dismissed, "pe": [], "pz": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] dismiss_solution_signal failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def detach_signal_from_solution(iid, signal_id, target=None):
    """Remove a signal's attachment from WHICHEVER solution holds it (used when a marked-evidence signal is
    unmarked → it leaves Decide). Clears the cards cache. Returns fresh row (unchanged if not attached)."""
    _require_perm()
    target = ensure_schema(target)
    sig = (signal_id or "")[:40]
    if not sig:
        return None
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        changed = False
        for s in src:
            if isinstance(s, dict):
                atts = s.get("attachments") or []
                new_atts = [a for a in atts if isinstance(a, dict) and a.get("signal_id") != sig]
                if len(new_atts) != len(atts):
                    s["attachments"] = new_atts
                    changed = True
        if not changed:
            return existing
        try:
            _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, solutions=:pe, solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "pe": [], "pz": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] detach_signal_from_solution failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def purge_post_creation_solution_artifacts(iid, signal_ids, target=None):
    """Remove legacy Decide artifacts created from post-initiative files.

    A captured chat, meeting, page, or upload is *new* initiative context.  It may be
    classified as a proposed solution and shown for review, but it is not part of the
    investigation snapshot that established a candidate solution.  Older versions
    auto-carried those files into ``solutions_src`` and/or attached them as direct
    evidence.  This one-time, idempotent repair removes those writes while preserving
    the files themselves, their correlation receipts, and any Act work already created.
    """
    _require_perm()
    target = ensure_schema(target)
    blocked = {str(x) for x in (signal_ids or []) if str(x)}
    if not blocked:
        return None, 0
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None, 0
        src = existing.get("solutions_src") if isinstance(existing.get("solutions_src"), list) else []
        kept, removed_ids, attachment_removals = [], set(), 0
        for sol in src:
            if not isinstance(sol, dict):
                kept.append(sol)
                continue
            from_signal = str(sol.get("from_signal_id") or "")
            # Signal-born cards are valid only when their source was in the immutable
            # investigation snapshot.  Every supplied id is an initiative-file id,
            # therefore necessarily post-creation.
            if sol.get("origin") == "signal" and from_signal in blocked:
                removed_ids.add(str(sol.get("id") or ""))
                continue
            attachments = sol.get("attachments") if isinstance(sol.get("attachments"), list) else []
            filtered = [a for a in attachments
                        if isinstance(a, dict) and str(a.get("signal_id") or "") not in blocked]
            attachment_removals += max(0, len(attachments) - len(filtered))
            kept.append({**sol, "attachments": filtered} if len(filtered) != len(attachments) else sol)
        changed = bool(removed_ids or attachment_removals)
        if not changed:
            return existing, 0
        current = str(existing.get("current_solution_id") or "")
        if current in removed_ids:
            current = ""
        try:
            _arcade(f"UPDATE {_TYPE} SET solutions_src=:psrc, current_solution_id=:pc, solutions=:pe, "
                    f"solutions_v=:pz, updated_at=:pup WHERE id=:id",
                    {"psrc": kept, "pc": current, "pe": [], "pz": 0, "pup": _now(), "id": iid},
                    target, kind="command")
        except Exception as e:
            print("[initiatives] purge_post_creation_solution_artifacts failed:", e)
            return existing, 0
        return get_initiative(iid, target, detail=True), len(removed_ids) + attachment_removals


def apply_file_update(iid, changes, target=None):
    """Apply a file-driven update to an initiative (an attached file brought FRESH evidence). Keeps every
    confidence read consistent: sets `confidence_pct` + the `confidence` label AND `validate.confidence.
    overall`, and CLEARS the hypotheses cache (they re-anchor to the new confidence on next view). Can also
    refine `problem_statement` and append to the `file_insights` log. `changes` =
    {confidence_delta?(relative, preferred) | confidence_pct?(absolute), problem_statement?(dict),
    insight?(dict)}. Returns (fresh_detail_row, applied_diff). Serialized under _update_lock; pass a
    RELATIVE confidence_delta so the read-modify-write happens against the fresh value INSIDE the lock and
    two concurrent uploads/tags to the SAME initiative can't lose a confidence nudge."""
    target = ensure_schema(target)
    with _update_lock:
        return _apply_file_update_locked(iid, changes, target)


def _apply_file_update_locked(iid, changes, target):
    existing = get_initiative(iid, target, detail=True)
    if not existing:
        return None, []
    sets, params = [], {"id": iid, "pup": _now()}
    diff = []
    # confidence: prefer a RELATIVE delta (computed against the FRESH read INSIDE the lock, so two concurrent
    # tags/uploads to the same initiative can't lose a nudge); fall back to an absolute confidence_pct.
    new_pct = None
    if changes.get("confidence_delta") is not None:
        base = _int(existing.get("confidence_pct"))
        new_pct = max(0, min(100, base + max(-25, min(25, _int(changes.get("confidence_delta"))))))
    elif "confidence_pct" in changes and changes.get("confidence_pct") is not None:
        new_pct = max(0, min(100, _int(changes.get("confidence_pct"), existing.get("confidence_pct"))))
    if new_pct is not None:
        if new_pct != _int(existing.get("confidence_pct")):
            lbl = "high" if new_pct >= 75 else "medium" if new_pct >= 50 else "low" if new_pct >= 30 else "none"
            sets.append("confidence_pct=:pcpct"); params["pcpct"] = new_pct
            sets.append("confidence=:pclbl"); params["pclbl"] = lbl
            diff.append({"field": "confidence", "from": _int(existing.get("confidence_pct")), "to": new_pct})
            # keep the Validate gauge + hypotheses anchored to the same number
            val = existing.get("validate") if isinstance(existing.get("validate"), dict) else {}
            vconf = dict(val.get("confidence") or {})
            if vconf:
                vconf["overall"] = new_pct
                val = {**val, "confidence": vconf}
                sets.append("validate=:pcval"); params["pcval"] = val
            sets.append("hypotheses=:pchyp"); params["pchyp"] = []   # rebuild anchored to the new confidence
            sets.append("hypotheses_v=:pchv"); params["pchv"] = 0     # explicit cache invalidation (force rebuild)
    if isinstance(changes.get("problem_statement"), dict) and changes["problem_statement"]:
        ps = {**(existing.get("problem_statement") or {}), **{k: v for k, v in changes["problem_statement"].items() if v}}
        if ps != (existing.get("problem_statement") or {}):
            sets.append("problem_statement=:pcps"); params["pcps"] = ps
            diff.append({"field": "problem_statement", "to": "refined"})
    if isinstance(changes.get("insight"), dict) and changes["insight"]:
        log = existing.get("file_insights") if isinstance(existing.get("file_insights"), list) else []
        log = (log + [changes["insight"]])[-50:]
        sets.append("file_insights=:pcfi"); params["pcfi"] = log
        diff.append({"field": "insight", "to": (changes["insight"].get("text") or "")[:120]})
    if not sets:
        return existing, []
    sets.append("updated_at=:pup")
    try:
        _arcade(f"UPDATE {_TYPE} SET {', '.join(sets)} WHERE id=:id", params, target, kind="command")
    except Exception as e:
        print("[initiatives] apply_file_update failed:", e)
        return existing, []
    return get_initiative(iid, target, detail=True), diff


# ── writable hypothesis ledger (Validate → Evidence: signals grow the hypotheses) ─────────────────────
# hypotheses_src is the SOURCE OF TRUTH (the cards in `hypotheses` are a derived, cached projection). A new
# related signal either BUMPS an existing hypothesis's evidence count or ADDS a signal-born hypothesis; both
# clear the cards cache so the GET rebuild re-derives confidence through the same grounded math. Serialized
# under _update_lock (read-modify-write on the list) so concurrent ingests can't lose an increment.
_HYP_MAX = int(os.environ.get("INITIATIVE_HYP_MAX", "24"))   # cap total hypotheses per initiative


def _next_hyp_id(src):
    ids = {h.get("id") for h in src if isinstance(h, dict)}
    n = len(src) + 1
    hid = f"H{n}"
    while hid in ids:
        n += 1
        hid = f"H{n}"
    return hid


def add_signal_hypothesis(iid, hyp, target=None):
    """Append a NEW post-signal or post-action hypothesis to ``hypotheses_src``.

    ``post_signal`` is a causal statement with a supporting receipt. ``post_action``
    is a routing-only provisional hypothesis created for an unmatched intervention:
    it deliberately starts with *zero* causal evidence and cannot change confidence
    until independently grounded evidence arrives. Clears the card cache and returns
    ``(fresh_detail_row, new_hid)``.
    """
    _require_perm()
    target = ensure_schema(target)
    stmt = (hyp.get("statement") or "").strip()[:600]
    if not stmt:
        return None, ""
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None, ""
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        sid = (hyp.get("from_signal_id") or "")[:40]
        # IDEMPOTENCY: a signal that already spawned a hypothesis must NOT spawn a second on re-mark / retry /
        # concurrent ingest (no from_signal_id guard here = duplicate hypotheses). Return the existing one.
        if sid:
            for h in src:
                if isinstance(h, dict) and h.get("origin") in ("signal", "post_signal", "post_action") and h.get("from_signal_id") == sid:
                    return existing, h.get("id")
        if len(src) >= _HYP_MAX:
            return existing, ""   # ledger full — don't unbounded-grow
        assess = hyp.get("assessment") if hyp.get("assessment") in ("likely", "possible", "ruled_out") else "possible"
        hid = _next_hyp_id(src)
        origin = hyp.get("origin") if hyp.get("origin") in ("signal", "post_signal", "post_action") else "signal"
        initial_for = (0 if origin == "post_action"
                       else max(1, min(3, _int(hyp.get("evidence_for_n"), 1))))
        entry = {
            "id": hid, "statement": stmt, "assessment": assess,
            "rationale": (hyp.get("rationale") or "").strip()[:600],
            "evidence_for_n": initial_for,
            "evidence_against_n": 0,
            # ``post_signal`` means a later, grounded causal statement.  It is a
            # provisional hypothesis until a PM anchors it; a post action alone is
            # never allowed to create this row.
            "origin": origin,
            "provisional": bool(hyp.get("provisional")) if origin in ("post_signal", "post_action") else False,
            "from_signal_id": sid,
            "contributors": [sid] if sid and origin != "post_action" else [],
            "post_evidence_receipts": ([{"signal_id": sid, "direction": "for",
                                         "source": (hyp.get("source") or "")[:24], "at": _now()}]
                                       if origin == "post_signal" and sid else []),
            "post_action_receipts": ([{"signal_id": sid, "source": (hyp.get("source") or "")[:24],
                                       "at": _now()}] if origin == "post_action" and sid else []),
            "created_at": _now(),
        }
        new_src = src + [entry]
        try:
            # clear the cards cache AND reset its version so the GET unconditionally rebuilds (explicit
            # invalidation — not relying on the empty-list short-circuit).
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, updated_at=:pup WHERE id=:id",
                    {"psrc": new_src, "phyps": [], "phver": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] add_signal_hypothesis failed:", e)
            return existing, ""
        return get_initiative(iid, target, detail=True), hid


def remove_hypothesis(iid, hid, target=None):
    """Remove a signal/action-born hypothesis (never an investigation hypothesis)
    from hypotheses_src. The investigation's OWN hypotheses are NOT removable here. Clears the cards cache so the
    next view re-derives. Returns the fresh detail row (unchanged on a miss / a non-signal hypothesis)."""
    _require_perm()
    target = ensure_schema(target)
    hid = (hid or "").strip()
    if not hid:
        return None
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        hit = next((h for h in src if isinstance(h, dict) and h.get("id") == hid), None)
        if hit is None or hit.get("origin") not in ("signal", "post_signal", "post_action"):
            return existing
        new_src = [h for h in src if not (isinstance(h, dict) and h.get("id") == hid)]
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, updated_at=:pup WHERE id=:id",
                    {"psrc": new_src, "phyps": [], "phver": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] remove_hypothesis failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def bump_hypothesis_evidence(iid, hid, direction="for", signal_id=None, target=None):
    """Increment a hypothesis's evidence (for|against) count from a new signal — confidence re-derives on the
    next view (more support → higher relative strength → higher confidence). IDEMPOTENT per signal_id (a
    signal already credited to this hypothesis is a no-op). Clears the cards cache. Returns the fresh row
    (unchanged on miss / duplicate)."""
    target = ensure_schema(target)
    sid = (signal_id or "")[:40]
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        hit = None
        for h in src:
            if isinstance(h, dict) and h.get("id") == hid:
                hit = h
                break
        if hit is None:
            return existing
        contribs = hit.get("contributors") if isinstance(hit.get("contributors"), list) else []
        if sid and sid in contribs:
            return existing                      # this signal already counted — idempotent
        if direction == "against":
            hit["evidence_against_n"] = _int(hit.get("evidence_against_n")) + 1
        else:
            hit["evidence_for_n"] = _int(hit.get("evidence_for_n")) + 1
        if sid:
            hit["contributors"] = (contribs + [sid])[:500]
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "phyps": [], "phver": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] bump_hypothesis_evidence failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def record_post_hypothesis_evidence(iid, hid, signal_id, direction="for", source="", target=None):
    """Credit one post-initiative *statement* to an existing hypothesis.

    The receipt is the idempotency key and preserves direction/source, so confidence
    can use only independently captured, grounded statements.  Proposed solutions
    never call this function.
    """
    target = ensure_schema(target)
    sid = (signal_id or "")[:40]
    if not sid:
        return None
    direction = "against" if direction == "against" else "for"
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        hit = next((h for h in src if isinstance(h, dict) and h.get("id") == hid), None)
        if hit is None:
            return existing
        receipts = hit.get("post_evidence_receipts") if isinstance(hit.get("post_evidence_receipts"), list) else []
        if any(isinstance(r, dict) and str(r.get("signal_id") or "") == sid for r in receipts):
            return existing
        if direction == "against":
            hit["evidence_against_n"] = _int(hit.get("evidence_against_n")) + 1
        else:
            hit["evidence_for_n"] = _int(hit.get("evidence_for_n")) + 1
        contribs = hit.get("contributors") if isinstance(hit.get("contributors"), list) else []
        if sid not in contribs:
            hit["contributors"] = (contribs + [sid])[:500]
        hit["post_evidence_receipts"] = (receipts + [{
            "signal_id": sid, "direction": direction, "source": (source or "")[:24], "at": _now(),
        }])[-200:]
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "phyps": [], "phver": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] record_post_hypothesis_evidence failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def demote_post_signal_hypothesis(iid, hid, target=None):
    """The inverse of `promote_post_signal_hypothesis` — un-anchoring withdraws the human approval.

    THE BUG THIS FIXES: anchoring set `provisional = False` PERMANENTLY on the hypotheses_src row,
    and nothing ever reversed it. So un-anchoring cleared the display flag while the hypothesis
    stayed promoted in the ledger — it kept appearing in Decide's alignment and, because a rebuilt
    card is derived from `hypotheses_src`, it could come back reading as anchored. "Un-anchor" has
    to mean the same thing anchoring meant, in reverse, or the ledger and the UI drift apart.

    Only ever demotes a hypothesis that was PROVISIONAL to begin with (origin post_signal /
    post_action). An investigation-born hypothesis was never provisional and is untouched — you
    cannot un-anchor your way out of what the investigation actually found.
    """
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        hit = next((h for h in src if isinstance(h, dict) and h.get("id") == hid), None)
        if hit is None or hit.get("origin") not in ("post_signal", "post_action"):
            return existing
        if hit.get("provisional"):
            return existing                      # already provisional — nothing to withdraw
        hit["provisional"] = True
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "phyps": [], "phver": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:                                        # noqa: BLE001
            print("[initiatives] demote_post_signal_hypothesis failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def promote_post_signal_hypothesis(iid, hid, target=None):
    """Anchoring a provisional post-signal/action routing hypothesis is human review."""
    target = ensure_schema(target)
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        hit = next((h for h in src if isinstance(h, dict) and h.get("id") == hid), None)
        if hit is None or hit.get("origin") not in ("post_signal", "post_action") or not hit.get("provisional"):
            return existing
        hit["provisional"] = False
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, updated_at=:pup WHERE id=:id",
                    {"psrc": src, "phyps": [], "phver": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] promote_post_signal_hypothesis failed:", e)
            return existing
        return get_initiative(iid, target, detail=True)


def append_validate_graph_signal(iid, node, target=None):
    """Append (or UPDATE in place) ONE live chat/meeting signal node + its edge-to-problem in the STORED
    validate.graph and PERSIST it — idempotent by node id (re-scoring refreshes the node, never duplicates).
    Called at INGEST so the Validate-graph read is a pure DB fetch. Under _update_lock. Returns fresh row."""
    target = ensure_schema(target)
    nid = str((node or {}).get("id") or "")
    if not nid:
        return None
    with _update_lock:
        it = get_initiative(iid, target, detail=True)
        if not it:
            return None
        val = it.get("validate") if isinstance(it.get("validate"), dict) else {}
        g = val.get("graph") if isinstance(val.get("graph"), dict) else None
        if not g:
            return it   # no graph snapshot (legacy / manual initiative) → nothing to append to
        nodes = g.get("nodes") if isinstance(g.get("nodes"), list) else []
        edges = g.get("edges") if isinstance(g.get("edges"), list) else []
        existing = next((n for n in nodes if str(n.get("id")) == nid), None)
        sc = node.get("relation_score")
        w = round((float(sc) / 10 if isinstance(sc, (int, float)) else 0.5), 3)
        if existing:
            existing.update(node)                                  # idempotent refresh of score/why/val
            for e in edges:
                if str(e.get("source")) == nid or str(e.get("target")) == nid:
                    e["weight"] = w
        else:
            nodes.append(node)
            edges.append({"source": nid, "target": "__problem__", "kind": "live_signal", "weight": w})
            g["shown_signals"] = int(g.get("shown_signals") or 0) + 1
            g["total_signals"] = int(g.get("total_signals") or 0) + 1
            g["correlations"] = int(g.get("correlations") or 0) + 1
            g["live_signals"] = int(g.get("live_signals") or 0) + 1
        g["nodes"], g["edges"] = nodes, edges
        try:
            _arcade(f"UPDATE {_TYPE} SET validate=:pval WHERE id=:id", {"pval": {**val, "graph": g}, "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] append_validate_graph_signal failed:", e)
        return get_initiative(iid, target, detail=True)


def remove_validate_graph_signal(iid, nid, target=None):
    """Remove a signal node + its touching edges from the STORED validate.graph and persist (idempotent —
    no-op if absent). Called when a chat/transcript signal is deleted. Under _update_lock."""
    target = ensure_schema(target)
    nid = str(nid or "")
    if not nid:
        return None
    with _update_lock:
        it = get_initiative(iid, target, detail=True)
        if not it:
            return None
        val = it.get("validate") if isinstance(it.get("validate"), dict) else {}
        g = val.get("graph") if isinstance(val.get("graph"), dict) else None
        if not g:
            return it
        nodes = [n for n in (g.get("nodes") or []) if str(n.get("id")) != nid]
        if len(nodes) == len(g.get("nodes") or []):
            return it   # not present → no-op
        kept = {str(n.get("id")) for n in nodes}
        edges = [e for e in (g.get("edges") or []) if str(e.get("source")) in kept and str(e.get("target")) in kept]
        g["nodes"], g["edges"] = nodes, edges
        for k in ("shown_signals", "total_signals", "live_signals", "correlations"):
            g[k] = max(0, int(g.get(k) or 0) - 1)
        try:
            _arcade(f"UPDATE {_TYPE} SET validate=:pval WHERE id=:id", {"pval": {**val, "graph": g}, "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] remove_validate_graph_signal failed:", e)
        return get_initiative(iid, target, detail=True)


def remove_signal_from_hypotheses(iid, sid, target=None):
    """When a chat/transcript signal is deleted, remove it from every hypothesis's contributors (decrementing
    that hypothesis's evidence by 1) and DROP a signal-born hypothesis whose only creator was this signal and
    now has zero contributors. Clears the cards cache so confidence re-derives. Under _update_lock."""
    target = ensure_schema(target)
    sid = str(sid or "")
    if not sid:
        return None
    with _update_lock:
        it = get_initiative(iid, target, detail=True)
        if not it:
            return None
        src = it.get("hypotheses_src") if isinstance(it.get("hypotheses_src"), list) else []
        changed, new_src = False, []
        for h in src:
            if not isinstance(h, dict):
                new_src.append(h)
                continue
            contribs = [c for c in (h.get("contributors") or []) if str(c) != sid]
            if len(contribs) != len(h.get("contributors") or []):
                changed = True
                h = {**h, "contributors": contribs, "evidence_for_n": max(0, _int(h.get("evidence_for_n")) - 1)}
            if h.get("origin") == "signal" and str(h.get("from_signal_id")) == sid and not (h.get("contributors") or []):
                changed = True   # this signal created the hypothesis and is its last backer → drop it
                continue
            new_src.append(h)
        if not changed:
            return it
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:s, hypotheses=:e, hypotheses_v=:v, updated_at=:pup WHERE id=:id",
                    {"s": new_src, "e": [], "v": 0, "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] remove_signal_from_hypotheses failed:", e)
            return it
        return get_initiative(iid, target, detail=True)


def purge_post_creation_hypothesis_artifacts(iid, signal_ids, target=None):
    """Remove causal-ledger writes made by legacy post-creation initiative files.

    ``initiative_files`` do not exist until *after* an initiative has been created.
    They are useful context and may become an explicitly reviewed Act proposal, but
    they are not evidence from the frozen investigation and must not create, boost,
    or become the primary causal hypothesis.  Older ingestion paths did exactly
    that.  This repair is provenance-based (file ids only), idempotent, and leaves
    the messages/files themselves untouched.
    """
    target = ensure_schema(target)
    blocked = {str(x) for x in (signal_ids or []) if str(x)}
    if not blocked:
        return None, 0
    with _update_lock:
        existing = get_initiative(iid, target, detail=True)
        if not existing:
            return None, 0
        src = existing.get("hypotheses_src") if isinstance(existing.get("hypotheses_src"), list) else []
        kept, removed_ids, changed, contributor_removals = [], set(), False, 0
        for raw in src:
            if not isinstance(raw, dict):
                kept.append(raw)
                continue
            h = dict(raw)
            creator = str(h.get("from_signal_id") or "")
            # A signal-origin hypothesis whose creator is post-initiative context
            # has no investigation-born causal receipt and must disappear entirely.
            if h.get("origin") == "signal" and creator in blocked:
                removed_ids.add(str(h.get("id") or ""))
                changed = True
                continue
            contributors = h.get("contributors") if isinstance(h.get("contributors"), list) else []
            # New typed post-statement evidence is explicitly receipted.  Preserve
            # it during the legacy clean-up; only the old untyped carry path is
            # being removed here.
            receipts = h.get("post_evidence_receipts") if isinstance(h.get("post_evidence_receipts"), list) else []
            protected = {str(r.get("signal_id") or "") for r in receipts if isinstance(r, dict)}
            retained = [sid for sid in contributors if str(sid) not in blocked or str(sid) in protected]
            removed_n = len(contributors) - len(retained)
            if removed_n:
                changed = True
                contributor_removals += removed_n
                h["contributors"] = retained
                # Never reduce below the investigation's original evidence receipt
                # when it is available.  Legacy rows lacking the explicit baseline
                # conservatively floor at zero.
                try:
                    base = int(h.get("investigation_evidence_for_n") or 0)
                except (TypeError, ValueError):
                    base = 0
                try:
                    current = int(h.get("evidence_for_n") or 0)
                except (TypeError, ValueError):
                    current = 0
                h["evidence_for_n"] = max(base, current - removed_n)
            kept.append(h)
        if not changed:
            return existing, 0
        current_primary = str(existing.get("primary_hyp_id") or "")
        remaining_ids = {str(h.get("id") or "") for h in kept if isinstance(h, dict)}
        # A deleted post-created hypothesis must not remain the initiative's primary
        # cause. Prefer an investigation hypothesis, then the first durable entry.
        if current_primary and current_primary not in remaining_ids:
            replacement = next((str(h.get("id") or "") for h in kept
                                if isinstance(h, dict) and h.get("origin") == "investigation" and h.get("id")), "")
            if not replacement:
                replacement = next((str(h.get("id") or "") for h in kept if isinstance(h, dict) and h.get("id")), "")
            current_primary = replacement
        try:
            _arcade(f"UPDATE {_TYPE} SET hypotheses_src=:psrc, hypotheses=:phyps, hypotheses_v=:phver, "
                    "primary_hyp_id=:ppid, updated_at=:pup WHERE id=:id",
                    {"psrc": kept, "phyps": [], "phver": 0, "ppid": current_primary,
                     "pup": _now(), "id": iid}, target, kind="command")
        except Exception as e:
            print("[initiatives] purge_post_creation_hypothesis_artifacts failed:", e)
            return existing, 0
        return get_initiative(iid, target, detail=True), len(removed_ids) + contributor_removals


def remove_signal(iid, sid, target=None):
    """Owner prunes ONE investigation signal from the initiative: drop it from signals_list + every cluster's
    signal_ids/sample, decrement the counts, and record it in `removed_signal_ids` so the stored Validate-graph
    snapshot drops its node at serve time. Returns (fresh_detail_row, removed_bool). Serialized under
    _update_lock. (Chat/transcript evidence signals are files — deleted via initiatives.files.delete_file.)"""
    _require_perm()
    target = ensure_schema(target)
    sid = str(sid or "")
    if not sid:
        return None, False
    with _update_lock:
        it = get_initiative(iid, target, detail=True)
        if not it:
            return None, False
        sl = it.get("signals_list") if isinstance(it.get("signals_list"), list) else []
        new_sl = [s for s in sl if str(s.get("id")) != sid]
        removed_from_list = len(new_sl) != len(sl)
        clusters = it.get("clusters") if isinstance(it.get("clusters"), list) else []
        new_clusters = []
        for c in clusters:
            had = sid in [str(x) for x in (c.get("signal_ids") or [])]
            ids = [x for x in (c.get("signal_ids") or []) if str(x) != sid]
            sample = [s for s in (c.get("sample") or []) if str(s.get("id")) != sid]
            dec = 1 if had else 0
            new_clusters.append({**c, "signal_ids": ids, "sample": sample,
                                 "ids_total": max(0, _int(c.get("ids_total"), len(ids)) - dec),
                                 "count": max(0, _int(c.get("count"), len(ids)) - dec)})
        removed = it.get("removed_signal_ids") if isinstance(it.get("removed_signal_ids"), list) else []
        if sid not in removed:
            removed = (removed + [sid])[:20000]
        dec = 1 if removed_from_list else 0
        params = {"psl": new_sl, "pcl": new_clusters, "prem": removed,
                  "psig": max(0, _int(it.get("signals")) - dec), "pst": max(0, _int(it.get("signals_total")) - dec),
                  "pup": _now(), "id": iid}
        try:
            _arcade(f"UPDATE {_TYPE} SET signals_list=:psl, clusters=:pcl, removed_signal_ids=:prem, "
                    f"signals=:psig, signals_total=:pst, updated_at=:pup WHERE id=:id", params, target, kind="command")
        except Exception as e:
            print("[initiatives] remove_signal failed:", e)
            return it, False
        return get_initiative(iid, target, detail=True), True


def delete_initiative(iid, target=None):
    _require_perm()
    target = ensure_schema(target)
    try:
        _arcade(f"DELETE FROM {_TYPE} WHERE id=:id", {"id": iid}, target, kind="command")
        return True
    except Exception as e:
        print("[initiatives] delete failed:", e)
        return False
