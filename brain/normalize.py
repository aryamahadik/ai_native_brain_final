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
NOISE_KEYS = frozenset({"type", "version", "marks", "attrs", "schema", "nodetype", "contenttype"})

_WS = re.compile(r"\s+")
_TOKEN = re.compile(r"[a-z0-9]+")


def _as_obj(payload):
    if isinstance(payload, str):
        try:
            return json.loads(payload)
        except Exception:
            return payload  # genuine plain-string payload
    return payload


def _collect(node, under_content):
    """Collect every string that sits under a content key (recursively)."""
    out = []
    if isinstance(node, str):
        if under_content:
            out.append(node)
    elif isinstance(node, dict):
        for k, v in node.items():
            if isinstance(k, str) and k.lower() in NOISE_KEYS:
                continue
            in_content = under_content or (isinstance(k, str) and k.lower() in CONTENT_KEYS)
            out.extend(_collect(v, in_content))
    elif isinstance(node, list):
        for item in node:
            out.extend(_collect(item, under_content))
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
    return _WS.sub(" ", text).strip().lower()


def tokens(text):
    return _TOKEN.findall(text or "")
