"""Unified field schema = discovery ⊕ curated overlay.

Discovery (field_discovery) is the SOURCE OF TRUTH for existence + real shape (types,
nesting, fill-rate from actual stored payloads). The overlay (schema_overlay) ANNOTATES
discovered fields with curated descriptions, declared nullability, enums/formats, notes,
and per-stream edge-cases. Fields in the overlay but not seen in sampled data are still
shown, flagged `seen_in_data: false` (documented-but-unseen). Fields in data but not the
overlay are shown as-is (discovery wins on existence). Nothing is invented.

This is the payload the field-selection UI renders and the projection layer reads.
"""
import re

from . import field_discovery as fd
from . import schema_overlay as so
from . import db

# A curated row whose KEY is an angle-bracket wildcard (`<custom_key>`, `<locale_code>`)
# describes a DYNAMIC-KEY map, not a concrete field — it must never be served as a real field.
_WILDCARD = re.compile(r"^\s*<[^>]+>\s*$")


def _is_wildcard(name):
    return bool(_WILDCARD.match(name or ""))


def _clean_type(curated):
    """Normalize a curated Type cell to a single json-ish type, or 'unknown' when the cell is
    PROSE (an enumeration like 'string, integer, ... or list' or a parenthetical). Prevents the
    comma-truncated 'string,' fragment — the full prose is kept separately in curated_type."""
    if not curated:
        return "unknown"
    c = curated.strip()
    low = c.lower()
    if "," in c or " or " in low:           # enumeration of multiple possible types → ambiguous
        return "unknown"
    first = (c.split()[0].rstrip(",.").lower() if c.split() else "")
    return first or "unknown"                # 'array of X'→'array', 'object (map)'→'object', etc.

_streams_cache = {"data": None}


def _catalog_streams(slug):
    # The stream catalog is GLOBAL config → the atmos config DB (db.q), NOT BRAIN_DB.
    rows = db.q(
        "SELECT stream, display_name, description, primary_key, cursor_field, "
        "default_sync_mode, default_selected, endpoint_path, sort_order "
        "FROM integration_streams WHERE integration_slug = :s ORDER BY sort_order",
        {"s": slug})
    return rows


def _curated_node(name, parent_path, fmeta, primary_key=None, cursor_field=None):
    """Build a field node for a curated-but-unseen field (top-level or nested child)."""
    path = (parent_path + "." + name) if parent_path else name
    return {
        "name": name, "path": path,
        "type": _clean_type(fmeta.get("type")),
        "types": [], "fill_rate": 0.0, "present_rate": 0.0,
        "nullable": fmeta.get("nullable"), "nullable_declared": fmeta.get("nullable"),
        "samples": [], "is_cursor": path == cursor_field, "is_id": path == primary_key,
        "description": fmeta.get("description") or "", "format": fmeta.get("format") or "",
        "notes": fmeta.get("notes") or "", "curated_type": fmeta.get("type") or "",
        "seen_in_data": False,
    }


def _annotate(node, ovfields, ovsubs, parent_path="", is_top=True):
    """Attach overlay metadata onto a discovered field node (recursive). Also nests curated
    sub-table fields as CHILDREN of their parent object (so e.g. gdrive `capabilities` shows
    its boolean flags as a navigable subtree, not as leaked flat top-level fields).

    Top-level `ovfields` annotations apply ONLY to depth-0 fields — a NESTED field (e.g.
    jira `fields.description`) must not inherit the top-level `description` field's annotation
    (the curated_type collision the audit found); nested nodes are annotated solely from their
    parent's curated sub-table."""
    meta = (ovfields.get(node["name"]) or ovfields.get(node["name"].lstrip("$"))) if is_top else None
    if meta:
        node["description"] = meta.get("description") or ""
        if meta.get("nullable") is not None:
            node["nullable_declared"] = meta["nullable"]
        node["format"] = meta.get("format") or ""
        node["notes"] = meta.get("notes") or ""
        node["curated_type"] = meta.get("type") or ""
    node["seen_in_data"] = True
    # nested: a curated subfield table for this field (by leaf name or full path)
    sub_table = ovsubs.get(node["name"]) or ovsubs.get(node["path"])
    sub_meta = {f["name"]: f for f in sub_table} if sub_table else {}
    children = node.get("children") or []
    have = {c["name"] for c in children}
    for ch in children:
        cm = sub_meta.get(ch["name"])
        if cm:
            ch["description"] = cm.get("description") or ch.get("description", "")
            if cm.get("nullable") is not None:
                ch["nullable_declared"] = cm["nullable"]
            ch["curated_type"] = cm.get("type") or ""
        _annotate(ch, ovfields, ovsubs, node["path"], is_top=False)
    # append curated subfields that were never seen in data as documented-but-unseen children.
    # Wildcard rows (`<custom_key>`) describe a dynamic-key map → annotate the parent, don't emit.
    if sub_table:
        for f in sub_table:
            if _is_wildcard(f["name"]):
                node["dynamic_key"] = {"key": f["name"], "value_type": f.get("type", ""),
                                       "description": f.get("description", "")}
                continue
            if f["name"] not in have:
                children.append(_curated_node(f["name"], node["path"], f))
        if children:
            node["children"] = children
    if node.get("element"):
        _annotate(node["element"], ovfields, ovsubs, node["path"], is_top=False)
    return node


def merged_schema(slug, stream, sample=None):
    """Unified field tree for one (slug, stream): discovered fields annotated with curated
    metadata, plus documented-but-unseen overlay fields appended. Always grounded."""
    cat = {r["stream"]: r for r in _catalog_streams(slug)}
    meta = cat.get(stream, {})
    disc = fd.discover(slug, stream, sample=sample,
                       cursor_field=meta.get("cursor_field"),
                       primary_key=meta.get("primary_key"))
    ov = so.for_stream(slug, stream) or {}
    ovfields = ov.get("fields") or {}
    ovsubs = ov.get("subfields") or {}

    pk, cf = meta.get("primary_key"), meta.get("cursor_field")
    seen = set()
    for node in disc["fields"]:
        _annotate(node, ovfields, ovsubs)
        seen.add(node["name"])
        seen.add(node["name"].lstrip("$"))
    # documented-but-unseen: in the overlay, never in sampled data → show, flag; if the
    # field has a curated sub-table, nest those as its children (e.g. gdrive capabilities).
    unseen = []
    for fname, fmeta in ovfields.items():
        if fname in seen or fname.lstrip("$") in seen:
            continue
        if _is_wildcard(fname):                 # a stream-level dynamic-key row → not a field
            continue
        node = _curated_node(fname, "", fmeta, pk, cf)
        sub = ovsubs.get(fname)
        if sub:
            kids = []
            for f in sub:
                if _is_wildcard(f["name"]):
                    node["dynamic_key"] = {"key": f["name"], "value_type": f.get("type", ""),
                                           "description": f.get("description", "")}
                    continue
                kids.append(_curated_node(f["name"], fname, f))
            if kids:
                node["children"] = kids
            if node["type"] in ("unknown", ""):
                node["type"] = "object"
        unseen.append(node)
    fields = disc["fields"] + unseen
    return {
        "integration": slug, "stream": stream,
        "display_name": meta.get("display_name") or stream,
        "description": meta.get("description") or (ov.get("endpoint") or ""),
        "primary_key": meta.get("primary_key"), "cursor_field": meta.get("cursor_field"),
        "default_sync_mode": meta.get("default_sync_mode"),
        "endpoint": ov.get("endpoint") or meta.get("endpoint_path") or "",
        "source_url": ov.get("source") or "",
        "edge_cases": ov.get("edge_cases") or [],
        "records_sampled": disc["records_sampled"], "total_records": disc["total_records"],
        "field_count": len(fields), "discovered_count": len(disc["fields"]),
        "documented_unseen_count": len(unseen),
        "fields": fields,
    }


def stream_summaries(slug):
    """Lightweight per-stream summary for the integration overview (no full field trees)."""
    out = []
    ov_all = so.load().get(slug, {})
    # One GROUP BY instead of one count(*) per stream (was N round-trips per detail-page load).
    counts = {}
    try:
        # integration_raw is PER-WORKSPACE → the active workspace's KG DB (db.kg_q), NOT the
        # global atmos_kg, so a tenant's stream counts come from ITS own synced volume.
        for row in db.kg_q(
                "SELECT stream, count(*) as c FROM integration_raw WHERE integration = :i "
                "AND (record_status IS NULL OR record_status <> 'superseded') GROUP BY stream",
                {"i": slug}):
            counts[row.get("stream")] = row.get("c") or 0
    except Exception:
        counts = {}
    for r in _catalog_streams(slug):
        st = r["stream"]
        tot = counts.get(st, 0)   # streams absent from the result → 0 (same as the old per-stream fallback)
        ov = ov_all.get(st, {})
        out.append({
            "stream": st, "display_name": r.get("display_name") or st,
            "description": r.get("description") or "", "primary_key": r.get("primary_key"),
            "cursor_field": r.get("cursor_field"), "default_sync_mode": r.get("default_sync_mode"),
            "default_selected": r.get("default_selected", True),
            "total_records": tot,
            "curated_field_count": len(ov.get("fields") or {}),
            "endpoint": ov.get("endpoint") or r.get("endpoint_path") or "",
        })
    return out
