"""Build the text that gets EMBEDDED for each signal (the embedding's input).

NARRATIVE signals (rich normalized_text — route T/H) → embed normalized_text as-is.
STRUCTURED signals (sparse text but rich structured_fields — Stripe charges,
Amplitude events, GDrive files, metrics…) → their near-empty normalized_text yields
a meaningless embedding, so they can never land in a topic by geometry. Instead we
TEMPLATE their structured_fields into a readable sentence and embed THAT — fully
grounded (real field values, nothing invented). A genuinely on-topic structured
record (a failed charge during the promo incident, a checkout-funnel event) then
sits near the right topic centroid; a random success charge / page-view stays far
and stays correctly untopiced.

Reuses the tested Lane-S field knowledge (`s_mapper.map_fields`, which already knows
the meaningful fields per integration + unwraps nested {name/displayName/…} objects)
for clean TYPED values, then supplements with other human-meaningful scalar fields
(name / title / description / reason…) that s_mapper doesn't map to KG entities but
which carry the real topical content of a structured record. Pure functions;
`stage2_embed` calls `embed_text_for(...)` and persists the result as
`signal_clean.embed_text` (the receipt for what the vector means).
"""
import json
import re

from . import config, s_mapper

# field-name patterns that are pure plumbing (ids / urls / timestamps / hashes /
# colors) — their values add noise, not meaning, so they're skipped in the generic
# supplement. (s_mapper-curated values bypass this; they're already meaningful.)
_NOISE_KEY = re.compile(
    r"(^|_)(id|uuid|guid|sha|hash|etag|url|uri|href|link|self|ts|token|secret|"
    r"gid|iid|nodeid|avatar|icon|cursor|created|updated|modified|timestamp|time|"
    r"date|datetime|at|rev|revision|seq|offset|index|color|colour|password)($|_)", re.I)


def _parse(sf):
    if isinstance(sf, dict):
        return sf
    if isinstance(sf, str):
        try:
            return json.loads(sf)
        except Exception:
            return {}
    return {}


def _structured_summary(integration, stream, sf):
    """A readable one-line summary of a signal's structured fields (or "" if none).

    Order: integration+stream context · curated typed values (Lane-S mapper) · other
    meaningful scalar fields. All values are literal field contents (grounded)."""
    sf = _parse(sf)
    if not sf:
        return " ".join(x for x in (integration, stream) if x).strip()

    phrases, seen = [], set()

    def push(v):
        if v is None:
            return
        s = str(v).strip()
        if not s or len(s) > 100:
            return
        k = s.lower()
        if k in seen:
            return
        seen.add(k)
        phrases.append(s)

    # 1) curated, per-integration meaningful values via the Lane-S mapper (it knows
    #    which fields matter + unwraps nested status/priority/{name} objects).
    try:
        res = s_mapper.map_fields(integration, stream, sf)
    except Exception:
        res = {"entities": {}}
    for _etype, names in (res.get("entities") or {}).items():
        for nm in names:
            push(nm)

    # 2) generic supplement: other human-meaningful scalar fields s_mapper doesn't
    #    map to KG entities but which carry the record's real topical content
    #    (name / title / description / reason / event_type / plan …). Top-level only
    #    (structured-S integrations are flat; jira's nested `.fields` is route H/text).
    for k, v in sf.items():
        if len(phrases) >= 16:
            break
        if _NOISE_KEY.search(str(k)):
            continue
        push(s_mapper._scalar(v))

    head = " ".join(x for x in (integration, stream) if x).strip()
    if not phrases:
        return head
    body = ", ".join(phrases)
    return f"{head}. {body}" if head else body


def embed_text_for(integration, stream, normalized_text, structured_fields):
    """The text to embed for one signal. Narrative text is used as-is; a sparse-text
    structured signal gets its structured_fields templated in (grounded enrichment).
    Always returns a non-None string (may be empty only if there's truly nothing)."""
    nt = (normalized_text or "").strip()
    if len(nt.split()) >= config.ENRICH_TEXT_MIN_WORDS:
        return nt                                   # genuine narrative → unchanged
    summary = _structured_summary(integration, stream, structured_fields)
    if not summary:
        return nt                                   # nothing to enrich with → honest
    if nt and nt.lower() not in summary.lower():
        return f"{nt}. {summary}"                    # keep the original label + structure
    return summary
