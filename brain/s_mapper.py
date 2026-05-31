"""Lane S deterministic field → triple mapper. Shared by Stage 2.S.

Pure rules, NO model → zero hallucination. Maps a record's structured_fields to
typed entities + facts using field-name patterns that recur across all 18
integrations (config.S_*). The signal is the subject; recognized fields become
(signal --predicate--> entity) facts. jira nests everything under `fields.*`, so
it is unwrapped first. Every emitted triple records the field name as evidence.

Output mirrors the T-lane extractor: {'entities': {type:[names]}, 'triples':[...]}.
Here triples carry an extra 'evidence' = the source field name (deterministic
provenance), and head is the signal id placeholder 'signal' (resolved by the stage).
"""
from . import config


def _scalar(v):
    """Return a clean string if v is a usable scalar id/status/amount, else None."""
    if v is None or isinstance(v, (dict, list, bool)):
        return None
    s = str(v).strip()
    if not s or len(s) > config.S_MAX_STR_LEN:
        return None
    return s


def _nested_name(obj, inner_keys):
    """Pull the first present inner identifier from a nested person/customer object
    (or the first element if it's a list of such objects)."""
    if isinstance(obj, list):
        obj = obj[0] if obj else None
    if not isinstance(obj, dict):
        return None
    for k in inner_keys:
        for kk in (k, k.lower()):
            if kk in obj:
                val = _scalar(obj.get(kk))
                if val:
                    return val
    return None


def _field_value(v):
    """Value for a S_FIELD_MAP field: a clean scalar, OR the inner name of a
    `{name/displayName/value/label}` object. jira status/priority, linear state,
    etc. are nested objects, not scalars — without this they'd be silently skipped."""
    s = _scalar(v)
    if s is not None:
        return s
    return _nested_name(v, ("name", "displayName", "value", "label"))


def _unwrap(integration, fields):
    """jira keeps the real fields under `fields`; flatten one level so the generic
    rules apply. Other integrations pass through unchanged."""
    if integration == "jira" and isinstance(fields, dict) and isinstance(fields.get("fields"), dict):
        merged = dict(fields["fields"])
        for k in ("key", "id"):           # keep the top-level jira key/id as ids
            if k in fields:
                merged.setdefault(k, fields[k])
        return merged
    return fields if isinstance(fields, dict) else {}


def map_fields(integration, stream, structured_fields):
    """Return {'entities': {type:[names]}, 'triples': [{head, predicate, tail, tail_type, evidence}]}.
    Never raises on bad input — returns empty on anything unusable."""
    fields = _unwrap(integration, structured_fields if isinstance(structured_fields, dict) else {})
    if not fields:
        return {"entities": {}, "triples": []}

    entities, etype, triples, seen = {}, {}, [], set()
    lower = {k.lower(): k for k in fields}  # lowercased name -> original key

    def add(name, ent_type, predicate, evidence):
        if not name:
            return
        if name not in etype:
            etype[name] = ent_type
            entities.setdefault(ent_type, []).append(name)
        key = (predicate, name.lower())
        if key not in seen:
            seen.add(key)
            triples.append({"head": "signal", "predicate": predicate,
                            "tail": name, "tail_type": ent_type, "evidence": evidence})

    # 1) external id fact (first id-like field wins) — fact only, not an entity node
    for idf in config.S_ID_FIELDS:
        if idf in lower:
            val = _scalar(fields[lower[idf]])
            if val:
                key = ("has_external_id", val.lower())
                if key not in seen:
                    seen.add(key)
                    triples.append({"head": "signal", "predicate": "has_external_id",
                                    "tail": val, "tail_type": "external_id", "evidence": lower[idf]})
                break

    # 2) scalar-or-{name} field → typed entity + fact (handles jira's nested
    #    status/priority objects as well as plain scalar values)
    for fname_l, (ent_type, predicate) in config.S_FIELD_MAP.items():
        if fname_l in lower:
            add(_field_value(fields[lower[fname_l]]), ent_type, predicate, lower[fname_l])

    # 3) nested person/customer objects
    for fname, (inner, ent_type, predicate) in config.S_NESTED_PERSON.items():
        for fl in (fname.lower(),):
            if fl in lower:
                add(_nested_name(fields[lower[fl]], inner), ent_type, predicate, lower[fl])

    # 4) tag/label lists → label entities
    for tf in config.S_TAG_FIELDS:
        if tf in lower:
            val = fields[lower[tf]]
            if isinstance(val, list):
                for item in val[:config.S_MAX_TAGS]:
                    name = _scalar(item) or _nested_name(item, ("name", "title"))
                    add(name, "status", "has_status", lower[tf])

    return {"entities": entities, "triples": triples}
