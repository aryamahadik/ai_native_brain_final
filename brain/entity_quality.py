"""Precision guards for text-derived entities and cross-signal graph bridges.

The extractor is intentionally broad: it proposes candidate entities from any prose.
This module is the deterministic precision layer between that proposal and the shared
KG.  It rejects grammatical roles / generic categories, keeps scraper provenance out
of semantics, and permits direct signal-to-signal links only for discriminative
identities.  Mentions that are not linkable may still be represented through their
grounded source signal; they simply cannot turn a common word into a false bridge.
"""
import re
from urllib.parse import urlparse

from . import config, er_matcher

_COMPACT = re.compile(r"[^a-z0-9]+")
_TOKEN = re.compile(r"[a-z0-9]+")
_PRONOUNS = frozenset({
    "i", "me", "my", "mine", "we", "us", "our", "ours", "you", "your", "yours",
    "they", "them", "their", "theirs", "he", "him", "his", "she", "her", "hers",
    "it", "its", "this", "that", "these", "those", "someone", "anyone", "everyone",
})
_GENERIC_BY_TYPE = {
    "customer": frozenset({
        "customer", "customers", "client", "clients", "user", "users", "buyer", "buyers",
        "business", "businesses", "brand", "brands", "people", "apparel shops", "customer base",
        "loyal customer base", "customer service",
    }),
    "person": _PRONOUNS | frozenset({"customer", "customers", "users", "staff", "team", "teams"}),
    "company": frozenset({
        "company", "companies", "business", "businesses", "brand", "brands", "team", "teams",
        "customer service team", "customer support team",
    }),
    "product": frozenset({
        "product", "products", "item", "items", "shirt", "shirts", "design", "designs",
        "t shirt", "t shirts", "sample", "samples", "custom", "custom apparel", "custom printing",
    }),
    "service": frozenset({"service", "services", "customer service", "customers service"}),
    "feature": frozenset({"feature", "features", "color", "colors", "custom options"}),
    "metric": frozenset({"quality", "price", "pricing", "cost", "size", "minimums", "total"}),
    "file": frozenset({"file", "files", "review", "reviews", "thread", "threads"}),
}
_GENERIC_HEADS = frozenset({
    "customer", "customers", "client", "clients", "user", "users", "people", "person",
    "product", "products", "item", "items", "service", "services", "company", "companies",
    "business", "businesses", "brand", "brands", "team", "teams",
})
# General product/service/category vocabulary is useful as text and for topic
# discovery, but it is not an identity.  If a candidate consists entirely of
# these words, it must never become a KG entity merely because it appears in two
# pages ("t-shirt", "free shipping", "blank apparel", "other methods", ...).
# A real name remains eligible because it contributes at least one word outside
# this vocabulary ("Jiffy DTF transfer", "Transfer Express").
_BROAD_CONCEPT_WORDS = frozenset({
    "apparel", "best", "blank", "blanks", "book", "business", "businesses", "color", "colour",
    "comic", "cotton", "custom", "design", "direct", "dtf", "durability", "durable", "easy",
    "feel", "feature", "features", "film", "free", "gang", "garment", "garments", "hand",
    "desktop", "fee", "fees", "heat", "home", "hoodie", "high", "ink", "inks", "method", "methods",
    "old", "ongoing", "other", "output", "paper", "plastisol", "press", "premium", "price", "print",
    "printing", "printer", "printers", "product", "products", "professional",
    "quality", "reliable", "resolution", "screen", "service", "services", "sheet", "sheets", "ship",
    "setup", "shipping", "shirt", "shirts", "small", "soft", "softness", "style", "t", "to", "transfer",
    "transfers", "unit", "units", "user", "users", "vibrant", "wash", "wax", "website", "white", "house",
})
_GROUP_DESCRIPTORS = frozenset({
    "companies", "company", "community", "customers", "customer", "makers", "people",
    "providers", "provider", "sellers", "shops", "users", "vendor", "vendors",
})
# Extractors do not always choose the right type (for example, a page can label
# "t shirts" as a feature).  These are non-identities in *every* type and must
# therefore be rejected before the type-specific check below.
_GENERIC_ANY_TYPE = frozenset().union(*_GENERIC_BY_TYPE.values())
_STRONG_IDENTITY_TYPES = frozenset({"version", "commit"})


def normalized(value):
    return er_matcher.normalize(value)


def compact(value):
    return _COMPACT.sub("", normalized(value))


def _looks_identifier(value):
    raw = str(value or "").strip()
    return bool(
        re.search(r"[@#]", raw)
        # Numeric values alone are product specs ("100% cotton"), not identity.
        # Versions/releases and opaque keys are stable identities.
        or re.search(r"\b(?:v(?:ersion)?\s*)?\d+(?:\.\d+){1,}\b", raw, re.I)
        or re.search(r"\b(?:sha|commit|issue|ticket)[ _:-]*[a-z0-9]{4,}\b", raw, re.I)
        or re.search(r"\b[a-z0-9-]+\.[a-z]{2,}\b", raw, re.I)
    )


def is_resolvable(entity_type, name):
    """Whether a proposed mention is referential enough for a shared KG entity."""
    n = normalized(name)
    if not n or n in config.ER_STOPWORDS or n in _PRONOUNS:
        return False
    if n in _GENERIC_ANY_TYPE or n in _GENERIC_BY_TYPE.get(entity_type, frozenset()):
        return False
    toks = _TOKEN.findall(n)
    if not toks:
        return False
    if entity_type in _STRONG_IDENTITY_TYPES and not _looks_identifier(name):
        # GLiNER can call an adjective such as "old" a version.  A version/commit
        # label needs a stable release/id shape before it is an identity.
        return False
    # A phrase consisting entirely of grammatical/category words identifies a role,
    # not one real-world entity ("customer service team", "products", etc.).
    if all(t in _GENERIC_HEADS for t in toks):
        return False
    # Numeric material/spec details ("100% cotton") are attributes, not product
    # identity.  A genuine named model still has a non-generic word ("iPhone 15").
    if all(t in _BROAD_CONCEPT_WORDS or t.isdigit() for t in toks):
        return False
    # "Etsy DTF vendors" describes a group, not one Etsy-owned entity.  A named
    # organization like "Transfer Express" is not affected.
    if toks[-1] in _GROUP_DESCRIPTORS:
        return False
    return True


def source_identity_terms(structured_fields):
    """Compact labels for the publisher/site hosting a scraped record."""
    if not isinstance(structured_fields, dict):
        return set()
    raw = str(structured_fields.get("source_domain") or structured_fields.get("source_url") or "").strip()
    if not raw:
        return set()
    try:
        host = urlparse(raw if "://" in raw else f"https://{raw}").hostname or ""
    except Exception:
        host = raw.split("/", 1)[0]
    labels = set()
    for part in host.lower().split("."):
        key = compact(part)
        if len(key) >= 4 and key not in {"www", "com", "org", "net", "co", "io"}:
            labels.add(key)
    return labels


def is_source_identity(name, structured_fields):
    key = compact(name)
    return bool(key and any(key == term or (len(term) >= 5 and term in key)
                        for term in source_identity_terms(structured_fields)))


def is_unanchored_scrape_subject(name, structured_fields):
    """Reject a query-name match unless the page URL proves it is the target page.

    A search for ``jiffy dtf`` can return ``Jiffy (time)``.  Query words are useful
    for retrieval, but they are not evidence that every returned page concerns the
    company.  ``ingest_scrape`` sets ``scrape_subject`` only for URL-proven pages.
    """
    if not isinstance(structured_fields, dict) or structured_fields.get("scrape_subject"):
        return False
    candidate = compact(structured_fields.get("scrape_subject_candidate"))
    return bool(candidate and compact(name) == candidate)


def allow_text_entity(entity_type, name, integration=None, structured_fields=None):
    """Gate text-NER output before it reaches ER."""
    if not is_resolvable(entity_type, name):
        return False
    if integration == "web_scrape":
        if is_source_identity(name, structured_fields):
            return False
        if is_unanchored_scrape_subject(name, structured_fields):
            return False
    return True


def requires_context(entity_type, name):
    """True when name equality alone is unsafe for entity resolution."""
    if entity_type in _STRONG_IDENTITY_TYPES or _looks_identifier(name):
        return False
    return entity_type in set(config.ENTITY_NODE_TYPES)


def is_linkable_across_signals(entity_type, name):
    """Allow direct SHARED_ENTITY only for a discriminative identity.

    Broad concepts can remain as MENTIONS/facts and can still contribute to topics,
    but may not make every record containing "shirts" or "quality" directly related.
    """
    if not is_resolvable(entity_type, name):
        return False
    if entity_type in _STRONG_IDENTITY_TYPES or _looks_identifier(name):
        return True
    words = _TOKEN.findall(normalized(name))
    if len(words) < 2:
        return False
    return not any(w in _GENERIC_HEADS for w in words)
