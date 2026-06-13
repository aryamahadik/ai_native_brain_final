"""
memory.refs — typed index over a case file's NATIVE refs + 3 deterministic micro-tools.

On store we flatten the GROUNDED substrate into `casefile_refs` rows:
  • evidence_chain claims  (ref=F#/E#, node_id, quote=claim, ts)
  • evidence_payload spans  (ref=F#, quote=the verbatim span, source)  ← parsed from the string
  • timeline rows          (node_id=id, quote=label, ts, source)
  • subgraph nodes         (node_id, quote=label, source=integration/stream)

The micro-tools are EXACT lookups — no vector search, no LLM, fully deterministic (same input
→ same output). They're what the grounding step calls to fetch a verbatim span before it
answers a follow-up. Self-contained (DB only) to avoid an import cycle with casefile.
"""

import re
import json
import uuid

from .store import arcade, ensure_schema

# "... [zendesk/tickets] the promo-code validation step ... (F2)"  → (source, text, ref)
_SPAN = re.compile(r"\[([^\]]+)\]\s*(.+?)\s*\(([EF]\d+)\)\s*$")


def index_case_file(handle, version, payload):
    """(Re)build the deterministic ref index for one stored case-file version."""
    ensure_schema()
    arcade("DELETE FROM casefile_refs WHERE handle=:h AND version=:v",
           {"h": handle, "v": version}, kind="command")
    p = payload or {}
    rows = []
    for ec in (p.get("evidence_chain") or []):
        if isinstance(ec, dict) and (ec.get("claim") or ec.get("node_id")):
            rows.append((ec.get("cite"), ec.get("node_id"), ec.get("claim"), ec.get("timestamp"), None, "claim"))
    for ln in (p.get("evidence_payload") or "").split("\n"):
        m = _SPAN.search(ln.strip())
        if m:
            rows.append((m.group(3), None, m.group(2), None, m.group(1), "span"))
    for tl in (p.get("timeline") or []):
        if isinstance(tl, dict) and (tl.get("id") or tl.get("label")):
            rows.append((tl.get("ref"), tl.get("id"), tl.get("label"), tl.get("time"), tl.get("source"), "timeline"))
    for n in ((p.get("subgraph") or {}).get("nodes") or []):
        nid = n.get("id") or n.get("node_id")
        if nid:
            src = " / ".join(s for s in [n.get("integration"), n.get("stream")] if s)
            rows.append((None, nid, n.get("label"), None, src, "node"))
    for ref, nid, quote, ts, src, kind in rows:
        arcade("INSERT INTO casefile_refs SET id=:id, handle=:h, version=:v, ref=:rf, node_id=:nid, "
               "quote=:q, ts=:ts, source=:src, kind=:k",
               {"id": str(uuid.uuid4()), "h": handle, "v": version, "rf": ref, "nid": (str(nid) if nid else None),
                "q": (quote or "")[:2000], "ts": ts, "src": src, "k": kind}, kind="command")
    return len(rows)


def _latest_version(handle):
    rows = arcade("SELECT version FROM casefile_refs WHERE handle=:h ORDER BY version DESC LIMIT 1",
                  {"h": handle})
    return int(rows[0]["version"]) if rows else None


def _best(rows):
    """Pick the richest row for a ref/node — the one carrying the longest quote (the span)."""
    rows = [r for r in rows if (r.get("quote") or "").strip()]
    if not rows:
        return None
    rows.sort(key=lambda r: len(r.get("quote") or ""), reverse=True)
    return rows[0]


# ── micro-tool 1: exact node-id lookup ──────────────────────────────────────
def lookup_node(handle, node_id, version=None):
    ensure_schema()
    v = version if version is not None else _latest_version(handle)
    if v is None:
        return None
    rows = arcade("SELECT ref, node_id, quote, ts, source, kind FROM casefile_refs "
                  "WHERE handle=:h AND version=:v AND node_id=:n", {"h": handle, "v": int(v), "n": str(node_id)})
    return _best(rows)


# ── micro-tool 2: exact evidence-ref (F#/E#) lookup ─────────────────────────
def lookup_evidence(handle, ref, version=None):
    ensure_schema()
    v = version if version is not None else _latest_version(handle)
    if v is None:
        return None
    rows = arcade("SELECT ref, node_id, quote, ts, source, kind FROM casefile_refs "
                  "WHERE handle=:h AND version=:v AND ref=:r", {"h": handle, "v": int(v), "r": str(ref)})
    return _best(rows)


# ── micro-tool 3: section lookup (reads the artifact directly) ──────────────
_SECTIONS = ("answer", "root_cause", "evidence_chain", "ruled_out", "counter_evidence", "timeline")


def _section_text(payload, section):
    p = payload or {}
    s = (section or "").lower().strip()
    if s in ("answer", "root_cause"):
        return p.get(s) or ""
    if s == "evidence_chain":
        return "\n".join(f"- {c.get('claim')} [{c.get('cite')}]"
                         for c in (p.get("evidence_chain") or []) if isinstance(c, dict))
    if s == "ruled_out":
        return "\n".join(f"- {r.get('hypothesis')} — {r.get('why')}"
                         for r in (p.get("ruled_out") or []) if isinstance(r, dict))
    if s == "counter_evidence":
        ce = p.get("counter_evidence") or []
        return "\n".join(f"- {c}" if isinstance(c, str) else f"- {json.dumps(c)}" for c in ce)
    if s == "timeline":
        return "\n".join(f"- {t.get('time')} {t.get('label')} [{t.get('source')}]"
                         for t in (p.get("timeline") or []) if isinstance(t, dict))
    return ""


def lookup_section(handle, section, version=None):
    ensure_schema()
    if version is not None:
        rows = arcade("SELECT payload FROM casefile_artifacts WHERE handle=:h AND version=:v LIMIT 1",
                      {"h": handle, "v": int(version)})
    else:
        rows = arcade("SELECT payload FROM casefile_artifacts WHERE handle=:h ORDER BY version DESC LIMIT 1",
                      {"h": handle})
    if not rows:
        return None
    try:
        payload = json.loads(rows[0].get("payload") or "{}")
    except Exception:
        payload = {}
    return _section_text(payload, section) or None
