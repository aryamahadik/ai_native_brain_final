"""Payload -> normalized natural-language text. Shared by the MinHash dedup
stages (1.2/1.3) and the embed stage (1.4/2).

It extracts the human-written CONTENT of a record (summary / description / body /
text / title / ...) across all 18 integrations using common content field-names,
recursing through nested structures (e.g. Jira's ADF description, Sentry metadata),
then lowercases and collapses whitespace.

WHY content fields and not the whole payload: distinct records in the same stream
share their structural scaffolding (identical field names) and categorical metadata
(status, currency, project, reporter), so hashing the whole payload — or every
string value — would falsely collapse different records. Structured-only records
(stripe charges, analytics events) carry little or no natural language and so yield
short/empty text on purpose; they are deduped by content-hash at Stage 1.1, not by
text similarity here.
"""
import json
import re

# Keys whose (possibly nested) string content is real human-written text.
# Deliberately excludes ambiguous keys like "name"/"value" that mostly carry
# shared categorical/boilerplate strings (status name, project name, currency).
CONTENT_KEYS = frozenset({
    "summary", "description", "body", "text", "title", "subject",
    "message", "comment", "comments", "content", "culprit", "headline",
    "details", "note",
})

# Structural keys to skip even inside a content subtree. Rich-text formats like
# Jira's ADF nest the real text under a "text" key while "type" carries scaffolding
# values ("doc"/"paragraph"/"text"); collecting those would add constant noise to
# every record's normalized text (and pollute the downstream embedding).
NOISE_KEYS = frozenset({"type", "version", "marks", "attrs", "schema", "nodetype",
                        "contenttype", "self", "url", "html_url", "href"})

# Markers that identify a NESTED REFERENCED ENTITY (Jira/Confluence issuetype,
# status, priority, project, user, ...). Their "description"/"name" fields are
# boilerplate about the *referenced* thing (e.g. issuetype.description = "Tasks
# track small, distinct pieces of work."), identical across every record of that
# type — collecting it would falsely inflate similarity between distinct records.
# These HATEOAS/display markers appear only on referenced entities, never on the
# record's own content (a body/comment dict has none of them).
_REF_MARKERS = frozenset({"self", "iconurl", "avatarurls"})


def _is_reference_entity(node):
    return any(isinstance(k, str) and k.lower() in _REF_MARKERS for k in node)

_WS = re.compile(r"\s+")
_TOKEN = re.compile(r"[a-z0-9]+")
_URL = re.compile(r"https?://\S+|www\.\S+")


def _as_obj(payload):
    if isinstance(payload, str):
        try:
            return json.loads(payload)
        except Exception:
            return payload  # genuine plain-string payload
    return payload


def _collect(node, under_content, depth=0):
    """Collect every string that sits under a content key (recursively).

    Nested referenced-entity sub-objects (depth>0, e.g. issuetype/status/user)
    are skipped so their boilerplate metadata never leaks into the content text."""
    out = []
    if isinstance(node, str):
        if under_content:
            out.append(node)
    elif isinstance(node, dict):
        if depth > 0 and not under_content and _is_reference_entity(node):
            return out
        for k, v in node.items():
            if isinstance(k, str) and k.lower() in NOISE_KEYS:
                continue
            in_content = under_content or (isinstance(k, str) and k.lower() in CONTENT_KEYS)
            out.extend(_collect(v, in_content, depth + 1))
    elif isinstance(node, list):
        for item in node:
            out.extend(_collect(item, under_content, depth))
    return out


def normalized_text(payload):
    """Lowercased, whitespace-collapsed content text for a payload (may be '')."""
    obj = _as_obj(payload)
    if isinstance(obj, str):
        text = obj
    elif isinstance(obj, (dict, list)):
        text = " ".join(_collect(obj, False))
    else:
        text = ""
    text = _URL.sub(" ", text)          # URLs (self-links, hrefs) are dedup/embedding noise
    return _WS.sub(" ", text).strip().lower()


def tokens(text):
    return _TOKEN.findall(text or "")


# ── structured-field summary (Stage 2 embed fallback for no-text records) ─────
# Records with no natural-language content (analytics events, charges, revisions)
# still need a meaningful embedding for downstream clustering/ER. We summarize
# their categorical scalar values (event_type, status, platform, plan, ...) while
# dropping ids / timestamps / uuids / numbers / urls so the embedding reflects the
# record's MEANING, not its identifiers.
_ISO_TS = re.compile(r"\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}", re.I)
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
_IDTOKEN = re.compile(r"^[a-z]{1,6}_[0-9a-z]{3,}$", re.I)   # ch_.. cus_.. u_5614 d_7540
_HEXID = re.compile(r"^[0-9a-f]{16,}$", re.I)
_NUMERICISH = re.compile(r"^[\d.,:+\-/]+$")


def _scalar_usable(s):
    s = s.strip()
    if not s or len(s) > 160:
        return False
    if _ISO_TS.search(s) or _UUID.match(s) or _IDTOKEN.match(s) or _HEXID.match(s) or _NUMERICISH.match(s):
        return False
    return True


def _collect_scalars(node, depth=0):
    out = []
    if isinstance(node, str):
        out.append(node)
    elif isinstance(node, dict):
        if depth > 0 and _is_reference_entity(node):
            return out
        for k, v in node.items():
            if isinstance(k, str) and k.lower() in NOISE_KEYS:
                continue
            out.extend(_collect_scalars(v, depth + 1))
    elif isinstance(node, list):
        for item in node:
            out.extend(_collect_scalars(item, depth))
    return out


def structured_summary(payload):
    """Lowercased categorical-scalar summary of a payload (ids/timestamps dropped)."""
    obj = _as_obj(payload)
    if not isinstance(obj, (dict, list)):
        return normalized_text(payload)
    seen, kept = set(), []
    for v in _collect_scalars(obj):
        if _scalar_usable(v):
            key = v.strip().lower()
            if key not in seen:
                seen.add(key)
                kept.append(v)
    text = _URL.sub(" ", " ".join(kept))
    return _WS.sub(" ", text).strip().lower()


def embed_text(payload):
    """Best text to embed for a record: its content, else a structured summary."""
    return normalized_text(payload) or structured_summary(payload)
