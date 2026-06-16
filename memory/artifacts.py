"""memory.artifacts — a generic, versioned artifact store for the agent (Phase 2).

The agent produces heavy outputs the chat shouldn't re-stream into context every turn: a dashboard
(model-authored HTML/SVG), a drafted stakeholder update, an exported report. This store keeps each as a
versioned, handle-addressed artifact so the agent can `write_artifact(...)` once and later
`read_artifact(handle)` by reference. Deliberately SEPARATE from `casefile.py` (which is
investigation-specific: grounded substrate, ref index, supersession) so this can't regress that path.

Schema (`agent_artifacts`, in the memory DB): id · handle · thread_id · type · title · content ·
meta(JSON) · version · created_at. No unique index (the project forbids them on these types and ArcadeDB
UPSERT needs one) → versioning is INSERT + MAX(version) read, exactly like casefile.
"""
import json
import uuid

from .store import arcade, ensure_schema, now

ARTIFACT_TYPES = ("dashboard", "report", "draft", "note", "table", "other")
CONTENT_MAX = 200_000          # generous cap so a rich dashboard fits; guards a runaway payload
THREAD_ARTIFACT_CAP = 300      # soft per-thread cap → a runaway agent loop can't exhaust storage


def _next_version(handle):
    try:
        rows = arcade("SELECT version FROM agent_artifacts WHERE handle=:h ORDER BY version DESC LIMIT 1",
                      {"h": handle})
        return (int(rows[0]["version"]) + 1) if rows else 1
    except Exception:
        return 1


def write_artifact(thread_id, atype, title, content, meta=None):
    """Store a generic artifact and return its stable handle. Re-writing the SAME (thread,title) bumps
    the version (so an updated dashboard supersedes the old one under one handle)."""
    ensure_schema()
    atype = atype if atype in ARTIFACT_TYPES else "other"
    title = (title or "Untitled").strip()[:200]
    content = (content or "")[:CONTENT_MAX]
    handle = uuid.uuid5(uuid.NAMESPACE_URL, f"{thread_id}:{atype}:{title}").hex[:16]
    version = _next_version(handle)
    if version == 1:                                   # a NEW handle (not a re-version) → enforce the cap
        try:
            n = (arcade("SELECT count(*) as c FROM agent_artifacts WHERE thread_id=:t",
                        {"t": thread_id or ""}) or [{}])[0].get("c", 0)
            if int(n or 0) >= THREAD_ARTIFACT_CAP:
                print("[memory] artifact cap reached for thread", thread_id)
                return None
        except Exception:
            pass
    try:
        arcade(
            "INSERT INTO agent_artifacts SET id=:id, handle=:h, thread_id=:t, type=:ty, title=:ti, "
            "content=:c, meta=:m, version=:v, created_at=:ca",
            {"id": str(uuid.uuid4()), "h": handle, "t": thread_id or "", "ty": atype, "ti": title,
             "c": content, "m": json.dumps(meta or {}), "v": version, "ca": now()},
            kind="command")
    except Exception as e:
        print("[memory] write_artifact failed:", e)
        return None
    return handle


def read_artifact(handle, version=None):
    """Fetch one artifact (latest version, or a specific one) → dict or None."""
    ensure_schema()
    try:
        if version is not None:
            rows = arcade("SELECT FROM agent_artifacts WHERE handle=:h AND version=:v LIMIT 1",
                          {"h": handle, "v": int(version)})
        else:
            rows = arcade("SELECT FROM agent_artifacts WHERE handle=:h ORDER BY version DESC LIMIT 1",
                          {"h": handle})
    except Exception as e:
        print("[memory] read_artifact failed:", e)
        return None
    if not rows:
        return None
    r = rows[0]
    try:
        r["meta"] = json.loads(r.get("meta") or "{}")
    except Exception:
        r["meta"] = {}
    return r


def list_artifacts(thread_id, limit=50):
    """Recent artifacts for a thread (newest first) — id/handle/type/title/version, no content."""
    ensure_schema()
    try:
        rows = arcade("SELECT handle, type, title, version, created_at FROM agent_artifacts "
                      "WHERE thread_id=:t LIMIT 400", {"t": thread_id or ""}) or []
    except Exception:
        return []
    rows.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
    # dedup by handle keeping the newest
    seen, out = set(), []
    for r in rows:
        h = r.get("handle")
        if h in seen:
            continue
        seen.add(h)
        out.append(r)
        if len(out) >= limit:
            break
    return out
