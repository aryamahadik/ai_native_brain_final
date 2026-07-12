"""Entity Resolution matcher — the cross-integration linchpin. Pure logic (no DB).

Given a stream of typed entity mentions, decide for each: merge into an existing
canonical entity, mint a new one, or flag ambiguous. CONSERVATIVE by design — a
wrong merge (two different things → one node) is worse than a miss, so we only
merge on strong, type-appropriate evidence (study showed the cross-integration
"glue" is mostly generic noise that must NOT merge).

Per-type strategy (config.ER_TYPE_STRATEGY):
  exact_id   — value is a stable id (cus_…, commit sha): case-insensitive exact only
  exact_norm — normalized string equality (version/bug/event/file)
  alias      — person/company/customer: exact_norm + email/domain/name-token aliases
  embed      — descriptive (feature/service/product/metric/incident): exact_norm,
               then EmbeddingGemma cosine ≥ ER_EMBED_THRESHOLD (strict). The embed
               comparison itself is done by the STAGE (needs the model + index);
               this module exposes the pure decisions and key/alias helpers.

Stopwords + digit/length guards drop non-entities before any matching.
"""
import re

from . import config

_PUNCT = re.compile(r"[^\w\s.@/-]")
_WS = re.compile(r"\s+")
_DIGITS = re.compile(r"^\d+$")
_EMAIL = re.compile(r"[\w.+-]+@([\w.-]+)")
_HAS_ALNUM = re.compile(r"[a-z0-9]")   # a real entity name must contain a letter/digit


def normalize(name):
    """Lowercase, split underscores, strip stray punctuation, collapse whitespace. Splitting
    '_' collapses telemetry-vocabulary fragmentation ('checkout_failed' == 'Checkout Failed'),
    so snake_case (posthog) and Title Case (mixpanel/amplitude) events resolve to one node."""
    s = _PUNCT.sub(" ", (name or "").lower().replace("_", " "))
    return _WS.sub(" ", s).strip()


def is_droppable(entity_type, name):
    """True if this mention should NOT become a shared entity node (drop/keep-as-text).
    Reasons: empty, stopword-generic, too short/long, or a mis-typed bare number."""
    n = normalize(name)
    if not n or len(n) < config.ER_MIN_NAME_LEN or len(n) > config.ER_MAX_NAME_LEN:
        return True
    if not _HAS_ALNUM.search(n):          # punctuation-only junk ("@@@", "///", "...")
        return True
    if n in config.ER_STOPWORDS:
        return True
    if entity_type in config.ER_DROP_PURE_DIGIT_TYPES and _DIGITS.match(n):
        return True
    if entity_type == "version" and n in config.ER_VERSION_STOPWORDS:
        return True   # git branch / generic ref mis-typed as a version
    return False


def canonical_key(entity_type, name):
    """Stable dedup key for exact_id / exact_norm / alias-exact matching.
    Always namespaced by entity_type so a 'checkout' service ≠ 'checkout' product."""
    n = normalize(name)
    return f"{entity_type}::{n}"


# ── alias helpers (person / company / customer) ──────────────────────────────
def email_domain(name):
    m = _EMAIL.search(name or "")
    return m.group(1).lower() if m else None


def alias_keys(entity_type, name):
    """Extra keys for matching, namespaced BY THE MENTION'S OWN TYPE to prevent
    cross-type false-merges. So a person↔person via email local-part, and a
    company/customer↔itself via domain — but a PERSON's email domain never emits a
    `company::` key (that would collapse two different people at the same company
    into the company node — the worst false-merge). Empty fragments are skipped."""
    keys = set()
    n = normalize(name)
    if not n:
        return keys
    dom = email_domain(name)
    if dom:
        # email local part → a same-type name alias (links 'a.mahadik@x' ↔ 'A Mahadik')
        local = name.split("@", 1)[0].lower()
        local = _WS.sub(" ", _PUNCT.sub(" ", local.replace(".", " ").replace("_", " "))).strip()
        if local and _HAS_ALNUM.search(local):
            keys.add(f"{entity_type}::{local}")
        # domain → company alias ONLY when the mention IS a company/customer
        # (never for person — prevents person→company collapse)
        if entity_type in ("company", "customer"):
            head = dom.split(".")[0].strip()
            if head and _HAS_ALNUM.search(head):
                keys.add(f"{entity_type}::{head}")
    elif "." in n and " " not in n and entity_type in ("company", "customer"):
        # bare domain "acme.com" → same-type alias (customer::acme / company::acme)
        head = n.split(".")[0].strip()
        if head and _HAS_ALNUM.search(head):
            keys.add(f"{entity_type}::{head}")
    return keys


def strategy_for(entity_type):
    return config.ER_TYPE_STRATEGY.get(entity_type)


def match_exact_candidates(entity_type, name, index):
    """Return every exact/alias candidate for a typed mention.

    A textual name can have more than one real-world sense (for example a brand
    and a time unit). The caller chooses among candidates using source context;
    this pure matcher deliberately does no semantic collapsing.
    """
    out = []

    def add(value):
        vals = value if isinstance(value, (list, tuple, set)) else [value]
        for val in vals:
            if val and val not in out:
                out.append(val)

    ck = canonical_key(entity_type, name)
    if ck in index:
        add(index[ck])
    if strategy_for(entity_type) == "alias":
        for ak in alias_keys(entity_type, name):
            if ak in index:
                add(index[ak])
    return out


def match_exact(entity_type, name, index):
    """Compatibility single-hit wrapper around :func:`match_exact_candidates`."""
    hits = match_exact_candidates(entity_type, name, index)
    return hits[0] if hits else None
