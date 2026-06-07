"""Per-record `integration_raw` envelope derivation: external_id, cursor_value, content_hash.

The common case is catalog-driven: each stream's `primary_key` and `cursor_field` (from
`integration_streams`) are dotted paths into the record. A small OVERRIDES table encodes only
the special cases the research (DLT_INGESTION_RESEARCH.md §4/§5) flagged that the flat catalog
can't express — nested ids (`properties.$insert_id`), renamed ids (`eventID`, `tag_name`,
`sha`), compound keys (slack `(channel,ts)`, gdrive changes `(fileId,time)`), and nested cursors
(`version.createdAt`, `commit.committer.date`, `fields.updated`).

`content_hash` replicates `brain/stage1_exact.canonical()` byte-for-byte (sorted-key compact
JSON) + XXH3-128, so our change-detection matches the brain's notion of content identity.
"""
import json

try:
    import xxhash
    _HAVE_XXH = True
except ImportError:  # pragma: no cover
    import hashlib
    _HAVE_XXH = False


# ── content hash (mirrors brain/stage1_exact.py) ─────────────────────────────
def canonical(payload):
    """Stable serialization of a payload for hashing (sorted keys, compact)."""
    if payload is None:
        return None
    if isinstance(payload, str):
        try:
            obj = json.loads(payload)
        except Exception:
            obj = payload
    else:
        obj = payload
    try:
        return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                          ensure_ascii=False, default=str)
    except Exception:
        return None


def content_hash(payload):
    """XXH3-128 hex of the canonical payload (falls back to sha256 if xxhash absent)."""
    canon = canonical(payload)
    if canon is None:
        return None
    data = canon.encode("utf-8")
    if _HAVE_XXH:
        return xxhash.xxh3_128_hexdigest(data)
    return hashlib.sha256(data).hexdigest()  # pragma: no cover


# ── dotted-path extraction ───────────────────────────────────────────────────
def get_path(obj, path):
    """Walk a dotted path into nested dicts. Returns None on any missing segment.
    Keys may contain '$' (e.g. 'properties.$insert_id'). A path with no '.' is a plain key."""
    if obj is None or not path:
        return None
    cur = obj
    for seg in path.split("."):
        if isinstance(cur, dict) and seg in cur:
            cur = cur[seg]
        else:
            return None
    return cur


def _first(record, paths):
    """First non-null value among candidate dotted paths."""
    for p in paths:
        v = get_path(record, p)
        if v is not None and v != "":
            return v
    return None


# ── special-case overrides (research §4/§5) ──────────────────────────────────
# (integration, stream) -> {id_paths:[...], id_compound:[...], cursor_paths:[...]}
# id_paths: first non-null candidate becomes external_id.
# id_compound: join these paths with ':' (compound keys).
# cursor_paths: first non-null candidate becomes cursor_value.
OVERRIDES = {
    ("github", "commits"): {"id_paths": ["sha"], "cursor_paths": ["commit.committer.date", "committed_date"]},
    ("github", "events"): {"id_paths": ["id"], "cursor_paths": ["created_at"]},
    ("jira", "issues"): {"id_paths": ["id"], "cursor_paths": ["fields.updated", "updated"]},
    ("jira", "users"): {"id_paths": ["accountId", "id"]},
    ("notion", "pages"): {"id_paths": ["id"], "cursor_paths": ["last_edited_time"]},
    ("notion", "comments"): {"id_paths": ["id"], "cursor_paths": ["created_time"]},
    # slack messages: ts is the catalog PK (unique within a channel); channel stays in payload.
    # A compound (channel,ts) key is the research's stronger option — the slack source (P2) can
    # opt into it, but the shared contract follows the catalog.
    ("slack", "messages"): {"cursor_paths": ["ts"]},
    ("stripe", "charges"): {"id_paths": ["id"], "cursor_paths": ["created"]},
    ("stripe", "events"): {"id_paths": ["id"], "cursor_paths": ["created"]},
    ("stripe", "invoices"): {"id_paths": ["id"], "cursor_paths": ["created"]},
    ("zendesk", "tickets"): {"id_paths": ["id"], "cursor_paths": ["generated_timestamp", "updated_at"]},
    ("zendesk", "users"): {"id_paths": ["id"], "cursor_paths": ["updated_at"]},
    ("confluence", "pages"): {"id_paths": ["id"], "cursor_paths": ["version.createdAt", "version.when"]},
    ("confluence", "blog_posts"): {"id_paths": ["id"], "cursor_paths": ["version.createdAt", "version.when"]},
    ("confluence", "comments"): {"id_paths": ["id"], "cursor_paths": ["version.createdAt", "version.when"]},
    ("confluence", "users"): {"id_paths": ["accountId", "id"]},
    ("datadog", "events"): {"id_paths": ["id"], "cursor_paths": ["attributes.timestamp"]},
    ("datadog", "logs"): {"id_paths": ["id"], "cursor_paths": ["attributes.timestamp"]},
    ("datadog", "monitors"): {"id_paths": ["id"], "cursor_paths": ["modified"]},
    ("datadog", "incidents"): {"id_paths": ["id"], "cursor_paths": ["attributes.modified"]},
    ("gdrive", "files"): {"id_paths": ["id"], "cursor_paths": ["modifiedTime"]},
    ("gdrive", "changes"): {"id_compound": ["fileId", "time"], "cursor_paths": ["time"]},
    ("gitlab", "issues"): {"id_paths": ["id"], "cursor_paths": ["updated_at"]},
    ("gitlab", "merge_requests"): {"id_paths": ["id"], "cursor_paths": ["updated_at"]},
    ("gitlab", "commits"): {"id_paths": ["id", "sha"], "cursor_paths": ["committed_date"]},
    ("gitlab", "releases"): {"id_paths": ["tag_name"]},
    ("intercom", "conversations"): {"id_paths": ["id"], "cursor_paths": ["updated_at"]},
    ("intercom", "contacts"): {"id_paths": ["id"], "cursor_paths": ["updated_at"]},
    ("intercom", "tickets"): {"id_paths": ["id"], "cursor_paths": ["updated_at"]},
    ("intercom", "data_attributes"): {"id_compound": ["name", "model"]},
    ("posthog", "events"): {"id_paths": ["id", "uuid"], "cursor_paths": ["timestamp"]},
    ("posthog", "persons"): {"id_paths": ["id"], "cursor_paths": ["last_seen_at"]},
    ("sentry", "events"): {"id_paths": ["eventID", "id"], "cursor_paths": ["dateCreated"]},
    ("sentry", "issues"): {"id_paths": ["id"], "cursor_paths": ["lastSeen"]},
    ("sentry", "releases"): {"id_paths": ["id", "version"], "cursor_paths": ["dateCreated"]},
    ("teams", "channel_messages"): {"id_paths": ["id"], "cursor_paths": ["lastModifiedDateTime"]},
    ("teams", "chat_messages"): {"id_paths": ["id"], "cursor_paths": ["lastModifiedDateTime"]},
    # amplitude events: `uuid` is the catalog PK + what the seed stores; `$insert_id` (the dedup
    # key the research highlighted) is the fallback.
    ("amplitude", "events"): {"id_paths": ["uuid", "$insert_id", "properties.$insert_id", "insert_id"],
                              "cursor_paths": ["server_upload_time", "event_time"]},
    ("figma", "files"): {"id_paths": ["key", "file_key"], "cursor_paths": ["last_touched_at", "lastModified"]},
    ("figma", "components"): {"id_paths": ["key", "node_id"], "cursor_paths": ["updated_at"]},
    ("linear", "issues"): {"id_paths": ["id"], "cursor_paths": ["updatedAt"]},
    ("linear", "comments"): {"id_paths": ["id"], "cursor_paths": ["updatedAt"]},
    ("mixpanel", "events"): {"id_paths": ["insert_id", "properties.$insert_id", "properties.insert_id"],
                             "cursor_paths": ["time", "properties.time"]},
    ("mixpanel", "profiles"): {"id_paths": ["$distinct_id", "distinct_id"]},
}


def derive(integration, stream, record, primary_key=None, cursor_field=None):
    """Return {external_id, cursor_value, content_hash} for one source record.

    Uses the OVERRIDES table for special cases; otherwise falls back to the catalog's
    `primary_key` / `cursor_field` as dotted paths. external_id/cursor_value are stringified
    (or None). content_hash is XXH3-128 of the canonical full payload.
    """
    ov = OVERRIDES.get((integration, stream), {})

    # external_id
    if ov.get("id_compound"):
        parts = [str(get_path(record, p) or "") for p in ov["id_compound"]]
        external_id = ":".join(parts) if any(parts) else None
    else:
        id_paths = ov.get("id_paths") or ([primary_key] if primary_key else [])
        ext = _first(record, id_paths)
        external_id = str(ext) if ext is not None else None

    # cursor_value
    cursor_paths = ov.get("cursor_paths") or ([cursor_field] if cursor_field else [])
    cur = _first(record, cursor_paths)
    cursor_value = str(cur) if cur is not None else None

    return {
        "external_id": external_id,
        "cursor_value": cursor_value,
        "content_hash": content_hash(record),
    }
