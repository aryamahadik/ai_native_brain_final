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
import re

from . import config

_TOK = re.compile(r"[^a-z0-9]+")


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
    """Flatten one level so the generic field rules apply, then surface nested bridge fields.
    - jira keeps the real fields under `fields.*`.
    - stripe events wrap the charge/object under `data.object.*`.
    - analytics (mixpanel/amplitude/posthog) + stripe nest the cross-integration bridge fields
      (checkout_version, promo_code, $current_url) under properties/event_properties/metadata —
      invisible to Lane S before, which is why telemetry never mentioned the shared concept/version
      nodes and showed up as an isolated starburst. Top-level keys always win (setdefault)."""
    if not isinstance(fields, dict):
        return {}
    if integration == "jira" and isinstance(fields.get("fields"), dict):
        merged = dict(fields["fields"])
        for k in ("key", "id"):           # keep the top-level jira key/id as ids
            if k in fields:
                merged.setdefault(k, fields[k])
        fields = merged
    if isinstance(fields.get("data"), dict) and isinstance(fields["data"].get("object"), dict):
        merged = dict(fields)             # stripe event → unwrap the real object
        for k, v in fields["data"]["object"].items():
            merged.setdefault(k, v)
        fields = merged
    out = dict(fields)                    # surface nested telemetry bridge fields
    for nest in getattr(config, "S_NESTED_FLATTEN", ()):
        sub = fields.get(nest)
        if isinstance(sub, dict):
            for k, v in sub.items():
                # strip a leading '$' so mixpanel's '$current_url' matches 'current_url'
                out.setdefault(k.lstrip("$") if isinstance(k, str) else k, v)
    return out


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

    # 4) tag/label lists → label entities. 'key:value' tags (datadog 'service:checkout-svc')
    #    are split so the value can resolve to a real service/concept node, not a status blob.
    for tf in config.S_TAG_FIELDS:
        if tf in lower:
            val = fields[lower[tf]]
            if isinstance(val, list):
                for item in val[:config.S_MAX_TAGS]:
                    raw = _scalar(item) or _nested_name(item, ("name", "title"))
                    if raw and ":" in raw:
                        pfx, _, v = raw.partition(":")
                        if pfx.strip().lower() in ("service", "team", "feature") and v.strip():
                            add(v.strip(), "service" if pfx.strip().lower() != "team" else "status",
                                "relates_to", lower[tf])
                            continue
                    add(raw, "status", "has_status", lower[tf])

    # 5) GROUNDED concept extraction: a sanctioned concept token literally present in an event
    #    name / description / url → MENTIONS the SHARED concept node text tools also use, so the
    #    signal bridges cross-integration instead of forming an event-only starburst. Generic
    #    events with no concept token stay honestly unlinked.
    for ff in getattr(config, "S_CONCEPT_TEXT_FIELDS", ()):
        if ff in lower:
            txt = _scalar(fields[lower[ff]])
            if not txt:
                continue
            toks = set(_TOK.split(txt.lower()))
            for tok, (concept, ctype) in config.S_CONCEPT_TOKENS.items():
                if tok in toks:
                    add(concept, ctype, "mentions", lower[ff])

    # 6) presence-concept: a field's presence (non-empty) grounds a FIXED concept — promo_code
    #    present means this signal is about the promo-code feature (emit the concept, not 'SAVE20').
    for pf, (concept, ctype) in getattr(config, "S_PRESENCE_CONCEPTS", {}).items():
        if pf in lower and _scalar(fields[lower[pf]]):
            add(concept, ctype, "mentions", lower[pf])

    return {"entities": entities, "triples": triples}
