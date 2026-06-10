"""Field discovery — introspect REAL integration_raw payloads into a field tree.

The Airbyte-style "what fields can I enable?" feature is GROUNDED here: every field shown
to the user is discovered from actual stored payloads (zero hallucination). For each
(integration, stream) we walk a sample of real records and merge their shapes into one
tree: per path we record the JSON type(s) seen, fill-rate (how often present & non-null),
a few distinct sample values, and nested children (objects) / element schema (arrays of
objects). Cursor/id candidates are hinted from the catalog + known timestamp shapes.

Pure read. No external API calls. Handles every edge case the 18 integrations throw:
payload-as-JSON-string, arrays of scalars vs objects, heterogeneous/union types across
records, deep nesting (jira.fields, notion.properties), empty objects/arrays, null fills,
and very wide objects.
"""
import json
from collections import defaultdict

from brain import arcade, config

# Depth + breadth guards so a pathological payload (notion.properties, jira.fields) can't
# explode the tree or the response. All env-tunable — nothing hardcoded.
MAX_DEPTH = int(__import__("os").environ.get("INGEST_FIELD_MAX_DEPTH", "6"))
MAX_CHILDREN = int(__import__("os").environ.get("INGEST_FIELD_MAX_CHILDREN", "200"))
SAMPLE_VALUES = int(__import__("os").environ.get("INGEST_FIELD_SAMPLE_VALUES", "5"))
DISCOVER_SAMPLE = int(__import__("os").environ.get("INGEST_FIELD_DISCOVER_SAMPLE", "400"))

# Known cursor/id shapes (from the prior engine's envelope blueprint) — used only to HINT
# the UI which fields are the incremental cursor / primary key, never to filter.
_CURSOR_LEAVES = {
    "updated", "updated_at", "updatedat", "modified", "modifiedtime", "last_edited_time",
    "lastmodifieddatetime", "created", "created_at", "createdat", "createdtime",
    "createddatetime", "timestamp", "server_upload_time", "event_time", "generated_timestamp",
    "last_seen_at", "lastseen", "when", "date", "committed_date", "ts", "time",
}
_ID_LEAVES = {"id", "uuid", "key", "node_id", "external_id", "insert_id", "$insert_id",
              "file_key", "sha", "gid", "number", "shortid", "identifier"}


def _json_type(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "boolean"
    if isinstance(v, int):
        return "integer"
    if isinstance(v, float):
        return "number"
    if isinstance(v, str):
        return "string"
    if isinstance(v, list):
        return "array"
    if isinstance(v, dict):
        return "object"
    return "unknown"


def _parse(payload):
    if isinstance(payload, dict):
        return payload
    if isinstance(payload, str) and payload.strip()[:1] in ("{", "["):
        try:
            return json.loads(payload)
        except Exception:
            return None
    return None


class _Node:
    """Accumulates the merged shape of one field path across many records."""
    __slots__ = ("name", "path", "types", "present", "nonnull", "samples",
                 "children", "elem", "_child_order")

    def __init__(self, name, path):
        self.name = name
        self.path = path
        self.types = defaultdict(int)       # json type -> count
        self.present = 0                     # records where this path existed
        self.nonnull = 0                     # records where value was non-null
        self.samples = []                    # a few distinct scalar samples
        self.children = {}                   # object children: name -> _Node
        self.elem = None                     # array element schema: _Node
        self._child_order = []

    def child(self, name):
        if name not in self.children:
            if len(self.children) >= MAX_CHILDREN:
                return None
            self.children[name] = _Node(name, (self.path + "." + name) if self.path else name)
            self._child_order.append(name)
        return self.children[name]

    def observe_scalar(self, v):
        if v is None or isinstance(v, (dict, list)):
            return
        if len(self.samples) < SAMPLE_VALUES:
            s = v if isinstance(v, (int, float, bool)) else str(v)[:120]
            if s not in self.samples:
                self.samples.append(s)


def _merge(node, value, depth):
    node.present += 1
    t = _json_type(value)
    node.types[t] += 1
    if value is None:
        return
    node.nonnull += 1
    if isinstance(value, dict):
        if depth >= MAX_DEPTH:
            return
        for k, v in value.items():
            c = node.child(str(k))
            if c is not None:
                _merge(c, v, depth + 1)
    elif isinstance(value, list):
        if depth >= MAX_DEPTH:
            return
        # element schema: merge every element into one synthetic "[]" node
        if node.elem is None:
            node.elem = _Node("[]", (node.path + "[]"))
        for el in value[:50]:
            _merge(node.elem, el, depth + 1)
    else:
        node.observe_scalar(value)


def _serialize(node, total, cursor_field=None, primary_key=None):
    """_Node tree -> JSON-able dict the UI renders (recursive)."""
    leaf = node.name.lower().lstrip("$")
    type_counts = dict(node.types)
    # dominant non-null type (what the UI labels it), plus the full union
    nn = {k: v for k, v in type_counts.items() if k != "null"}
    dominant = max(nn, key=nn.get) if nn else "null"
    union = sorted(type_counts.keys())
    out = {
        "name": node.name,
        "path": node.path,
        "type": dominant,
        "types": union,
        "fill_rate": round(node.nonnull / total, 4) if total else 0.0,
        "present_rate": round(node.present / total, 4) if total else 0.0,
        "nullable": ("null" in type_counts) or (node.present < total),
        "samples": node.samples[:SAMPLE_VALUES],
        # the DESIGNATED cursor/pk wins exclusively; the leaf-name heuristic is only a
        # fallback when the stream declares none (else every timestamp looked like a cursor).
        "is_cursor": (node.path in (cursor_field or "").split(",")) if cursor_field
                     else (not node.children and leaf in _CURSOR_LEAVES),
        "is_id": (node.path in (primary_key or "").split(",")) if primary_key
                 else (not node.children and leaf in _ID_LEAVES),
    }
    if node.children:
        out["children"] = [_serialize(node.children[n], total, cursor_field, primary_key)
                           for n in node._child_order]
    if node.elem is not None:
        out["element"] = _serialize(node.elem, max(node.elem.present, 1), cursor_field, primary_key)
    return out


def discover(integration, stream, sample=None, cursor_field=None, primary_key=None):
    """Discover the field tree for one (integration, stream) from real payloads.

    Returns {integration, stream, records_sampled, total_records, fields: [tree...]}.
    `fields` is the list of top-level field nodes (each possibly nested). Empty list when
    the stream has no stored records yet (honest — the UI shows 'sync to discover')."""
    sample = int(sample or DISCOVER_SAMPLE)
    total_records = 0
    try:
        total_records = arcade.query(
            "SELECT count(*) as c FROM integration_raw WHERE integration = :i AND stream = :s",
            {"i": integration, "s": stream})[0]["c"]
    except Exception:
        total_records = 0
    if not total_records:
        return {"integration": integration, "stream": stream, "records_sampled": 0,
                "total_records": 0, "fields": []}

    rows = arcade.query(
        "SELECT payload FROM integration_raw WHERE integration = :i AND stream = :s "
        f"LIMIT {sample}", {"i": integration, "s": stream})
    root = _Node("", "")
    n = 0
    for r in rows:
        pl = _parse(r.get("payload"))
        if not isinstance(pl, dict):
            continue
        n += 1
        for k, v in pl.items():
            c = root.child(str(k))
            if c is not None:
                _merge(c, v, 1)
    fields = [_serialize(root.children[name], n, cursor_field, primary_key)
              for name in root._child_order]
    # cursor/id fields first, then by fill-rate desc, then name — premium default ordering
    fields.sort(key=lambda f: (not f["is_id"], not f["is_cursor"], -f["fill_rate"], f["name"]))
    return {"integration": integration, "stream": stream, "records_sampled": n,
            "total_records": total_records, "fields": fields}


def flatten_paths(fields, prefix=""):
    """Field tree -> flat dotted leaf+branch paths (for selection persistence/projection)."""
    out = []
    for f in fields:
        out.append(f["path"])
        if f.get("children"):
            out.extend(flatten_paths(f["children"]))
        if f.get("element") and f["element"].get("children"):
            out.extend(flatten_paths(f["element"]["children"]))
    return out
