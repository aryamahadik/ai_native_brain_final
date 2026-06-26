"""
memory.freshness — the staleness bridge + reactive supersession.

Freshness key = the case file's OWN cited node-id set (stored at store time) — NOT a global KG
hash, and it never reaches into KG internals. Lazy + pull-based: before a turn trusts the active
header, re-resolve the cited node-ids against the current KG (atmos_kg, read-only). If too many
have vanished (the cited SET changed), mark the case file STALE so active_header serves a stale
notice and the chat suggests re-investigating — the chat NEVER triggers the investigator itself.
A pure prose/count jitter (node-id set intact) never invalidates.

Supersession is reactive: when a NEW version for the same question is stored, store_case_file
already swaps the active pointer; here we record the version-diff (confidence / primary
hypothesis / counts) so the chat can surface "this updated an earlier finding".
"""

import os
import json

from .store import arcade, arcade_kg, ensure_schema

FRESH_MAX_MISSING = float(os.environ.get("MEMORY_FRESH_MAX_MISSING", "0.2"))  # >this fraction gone → stale


def _present(node_ids):
    """Subset of node_ids still present in kg_nodes. Returns (present_set, kg_reachable)."""
    ids = [str(n) for n in node_ids if n]
    if not ids:
        return set(), True
    params = {}
    keys = []
    for i, n in enumerate(ids):
        k = f"n{i}"
        params[k] = n
        keys.append(f":{k}")
    inlist = ",".join(keys)
    try:
        rows = arcade_kg(f"SELECT node_id FROM kg_nodes WHERE node_id IN [{inlist}]", params)
        return {r.get("node_id") for r in rows}, True
    except Exception as e:
        print("[memory] freshness kg query failed:", e)
        return set(), False


def check_freshness(thread_id):
    """Lazy re-resolve the active case file's cited node-ids. Returns
    'fresh' | 'stale' | 'unknown' | None (no active case file). Marks STALE on the artifact."""
    from . import casefile
    pin = casefile.active_pin(thread_id)
    if not pin:
        return None
    if pin.get("stale"):
        return "stale"
    cf = casefile.get_case_file(pin["handle"], pin["version"])
    node_ids = (cf or {}).get("node_ids") or []
    if not node_ids:
        return "fresh"
    present, reachable = _present(node_ids)
    if not reachable:
        return "unknown"  # KG unreachable — never falsely invalidate
    missing = [n for n in node_ids if n not in present]
    if len(missing) / max(1, len(node_ids)) > FRESH_MAX_MISSING:
        mark_stale(pin["handle"], pin["version"])
        return "stale"
    return "fresh"


def mark_stale(handle, version):
    arcade("UPDATE casefile_artifacts SET stale=true WHERE handle=:h AND version=:v",
           {"h": handle, "v": int(version)}, kind="command")


# ── reactive supersession ────────────────────────────────────────────────────
def version_diff(handle, version):
    """Diff a new version against the one before it: confidence, primary hypothesis, counts."""
    from . import casefile
    if int(version) < 2:
        return None
    new = casefile.get_case_file(handle, version)
    prior = casefile.get_case_file(handle, int(version) - 1)
    if not new or not prior:
        return None
    np_, pp = new.get("payload") or {}, prior.get("payload") or {}
    diff = {}
    if np_.get("confidence") != pp.get("confidence"):
        diff["confidence"] = {"from": pp.get("confidence"), "to": np_.get("confidence")}
    a, b = (pp.get("root_cause") or "")[:140], (np_.get("root_cause") or "")[:140]
    if a != b:
        diff["root_cause"] = {"from": a, "to": b}
    ne, pe = np_.get("events") or {}, pp.get("events") or {}
    counts = {k: {"from": pe.get(k), "to": ne.get(k)}
              for k in ("total_events", "failure_events", "success_events") if ne.get(k) != pe.get(k)}
    if counts:
        diff["counts"] = counts
    return diff or None


def record_supersession(handle, version):
    """Compute + persist the version-diff on the new (active) version. Called from store."""
    d = version_diff(handle, version)
    if d:
        arcade("UPDATE casefile_artifacts SET supersedes_diff=:d WHERE handle=:h AND version=:v",
               {"d": json.dumps(d), "h": handle, "v": int(version)}, kind="command")
    return d


def supersession_note(thread_id):
    """A short human note if the active case file replaced an earlier version, '' otherwise."""
    from . import casefile
    pin = casefile.active_pin(thread_id)
    if not pin or pin["version"] < 2:
        return ""
    cf = casefile.get_case_file(pin["handle"], pin["version"])
    try:
        d = json.loads(cf.get("supersedes_diff") or "null")
    except Exception:
        d = None
    if not d:
        return ""
    parts = []
    if d.get("confidence"):
        parts.append(f"confidence {d['confidence']['from']}→{d['confidence']['to']}")
    if d.get("root_cause"):
        parts.append("primary hypothesis changed")
    if d.get("counts"):
        parts.append("measured counts changed")
    return ("[UPDATED INVESTIGATION] This replaced an earlier version — " + ", ".join(parts) + ".") if parts else ""
