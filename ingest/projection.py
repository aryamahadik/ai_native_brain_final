"""Field projection — apply a user's field selection to a payload.

When a stream's selection is a subset (not "all"), the ingested envelope's payload is
projected to ONLY the selected dotted paths, PLUS the always-keep identity fields (primary
key + cursor) so the record stays addressable and incremental sync still works. This is the
Airbyte "field selection" semantic: deselected fields are dropped at write time.

Pure + deterministic. Handles nested objects, arrays-of-objects (path applies to every
element), missing paths (skipped), and the "all" case (None → identity passthrough).
Edge cases covered for every integration's shapes: dotted nesting (jira `fields.status`),
array element paths (github `labels.name`), and dollar-prefixed keys (amplitude `$insert_id`).
"""


def _split(path):
    return [p for p in path.split(".") if p]


def _ensure(dst, key):
    if key not in dst or not isinstance(dst[key], dict):
        dst[key] = {}
    return dst[key]


def _copy_path(src, dst, parts):
    """Copy one dotted path from src→dst, preserving structure. Arrays: apply remainder to
    each element. Returns True if anything was copied."""
    if not parts:
        return False
    key = parts[0]
    if isinstance(src, list):
        # path applies to each element; build parallel list
        copied = False
        for i, el in enumerate(src):
            while len(dst) <= i:
                dst.append({} if isinstance(el, (dict, list)) else None)
            if isinstance(el, dict):
                if _copy_path(el, dst[i] if isinstance(dst[i], dict) else {}, parts):
                    copied = True
        return copied
    if not isinstance(src, dict) or key not in src:
        return False
    val = src[key]
    if len(parts) == 1:
        dst[key] = val
        return True
    # descend
    if isinstance(val, list):
        sub = []
        if _copy_path(val, sub, parts[1:]):
            dst[key] = sub
            return True
        return False
    if isinstance(val, dict):
        sub = _ensure(dst, key)
        return _copy_path(val, sub, parts[1:])
    return False


def project(payload, selected_paths, keep_always=()):
    """Return a new payload containing only `selected_paths` (+ keep_always). `selected_paths`
    None → return payload unchanged (the 'all fields' case). Empty list → only keep_always."""
    if selected_paths is None:
        return payload
    if not isinstance(payload, dict):
        return payload
    paths = list(dict.fromkeys([p for p in (list(selected_paths) + list(keep_always)) if p]))
    # drop child paths whose ancestor is also selected (ancestor copies the whole subtree)
    sel = set(paths)
    minimal = [p for p in paths
               if not any(p != q and p.startswith(q + ".") for q in sel)]
    out = {}
    for p in minimal:
        _copy_path(payload, out, _split(p))
    return out


def selection_for(field_map, primary_key=None, cursor_field=None):
    """From a connection_streams.field_map → (selected_paths|None, keep_always tuple)."""
    selected = None
    if isinstance(field_map, dict):
        selected = field_map.get("selected")
    keep = tuple(p for p in (primary_key, cursor_field) if p)
    return selected, keep
