"""Configuration for the write-path brain. Values come from the project .env
(same vars server.py uses) with safe local defaults."""
import os
from pathlib import Path

from dotenv import load_dotenv

# brain/ lives one level under the project root, where .env sits.
ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

# ── ArcadeDB ─────────────────────────────────────────────────────────────────
# The KG build runs against the clone `atmos_kg`, leaving the live `atmos` (chat,
# §0–§1 source of truth) untouched. We use a BRAIN-SPECIFIC env var `BRAIN_DB`
# here — NOT `ARCADEDB_DATABASE`, because `.env` sets that to `atmos` for server.py
# (the chat server), and load_dotenv would otherwise override us back to `atmos`.
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("BRAIN_DB", "atmos_kg")
ARCADE_AUTH = (
    os.environ.get("ARCADEDB_USER", "root"),
    os.environ.get("ARCADEDB_PASSWORD", "playwithdata"),
)
HTTP_TIMEOUT = 30.0
HTTP_RETRIES = 3          # connection-level retries (not SQL errors)
HTTP_BACKOFF = 0.5        # seconds, doubled each retry

# ── Stage 0 · drift ──────────────────────────────────────────────────────────
# Soda-Core-equivalent assertion thresholds (spec: missing < 5% AND invalid < 1%
# on critical fields). We implement these in pure Python because Soda Core has no
# ArcadeDB connector and the checks are a handful of lines — the same pragmatic
# substitution already used elsewhere in this codebase (rudof -> Python validator).
MISSING_PCT_MAX = 5.0
INVALID_PCT_MAX = 1.0

# Envelope fields the pipeline genuinely requires on every integration_raw row.
# external_id is deliberately NOT here: it is legitimately null for analytics
# event/metric streams and is only consulted for update-detection in Stage 1.1,
# so a null there is not a data-quality failure.
CRITICAL_FIELDS = ("raw_id", "integration", "stream", "content_hash", "payload")

SAMPLE_CAP = 20000        # max rows pulled per (integration, stream) for inference
SCHEMA_DIFF_MAX_DEPTH = 6  # guard against pathologically deep schema trees

# ── Stage 1.4 semantic dedup + Stage 2 embed (ONE shared model instance) ──────
# Spec target is EmbeddingGemma-308M (768-d). It is a gated HF model, so the
# weights must be license-accepted + a token configured before first load.
# Overridable via env so a cached 768-d model can be swapped in without code edits.
EMBED_MODEL = os.environ.get("BRAIN_EMBED_MODEL", "google/embeddinggemma-300m")
EMBED_DIM = int(os.environ.get("BRAIN_EMBED_DIM", "768"))
# "auto" picks the Apple GPU (mps) / cuda / cpu. MPS is ~2x faster than CPU on
# this model and numerically identical (verified cos=1.0).
EMBED_DEVICE = os.environ.get("BRAIN_EMBED_DEVICE", "auto")
EMBED_BATCH = int(os.environ.get("BRAIN_EMBED_BATCH", "64"))
# sentence-transformers prompt name. EmbeddingGemma's "Classification" prompt gave
# the cleanest dedup separation on real data (same-meaning ~0.84 vs different ~0.47),
# far better than no-prompt (~0.73/0.38) or "Clustering" (compresses everything up).
EMBED_PROMPT = os.environ.get("BRAIN_EMBED_PROMPT", "Classification") or None
EMBED_MAX_CHARS = int(os.environ.get("BRAIN_EMBED_MAX_CHARS", "2000"))  # truncate before encode

# STRUCTURED-SIGNAL ENRICHMENT (so structured records can reach topics, grounded).
# A structured signal (Stripe charge, Amplitude event, GDrive file…) has near-empty
# normalized_text, so embedding that text yields a meaningless vector and the record
# can never land in a topic by geometry. If normalized_text has FEWER than this many
# words we instead embed a readable sentence TEMPLATED from its structured_fields
# (via the tested Lane-S field knowledge — real field values, nothing invented),
# stored as signal_clean.embed_text. 5 cleanly separates narrative (route T/H, ≫5
# words) from structured (≤2 words). A genuinely on-topic structured record (a failed
# charge during the promo incident, a checkout-funnel event) then sits near the right
# centroid; pure noise stays far and correctly untopiced.
ENRICH_TEXT_MIN_WORDS = int(os.environ.get("BRAIN_ENRICH_MIN_WORDS", "5"))

SEMANTIC_THRESHOLD = 0.85   # cosine ≥ this -> semantic duplicate
HNSW_M = 16
HNSW_EF_CONSTRUCTION = 200
# external_id is BUSINESS IDENTITY: two records with distinct non-empty external_ids in the same
# integration are distinct objects (two jira keys = two tickets) and must NEVER be collapsed by
# text/meaning similarity — only same-id re-syncs and no-external_id records dedup by content. ON
# by default; the old text-only behavior (which deleted ~1,407 distinct records here) is flag-off.
DEDUP_EXTERNAL_ID_IDENTITY = os.environ.get("BRAIN_DEDUP_EXTERNAL_ID_IDENTITY", "1") not in ("0", "false", "")

# ── Stage 2.T · Lane T extraction (GLiNER2 NER + schema-guided RE) ─────────────
GLINER_MODEL = os.environ.get("BRAIN_GLINER_MODEL", "fastino/gliner2-base-v1")
GLINER_DEVICE = os.environ.get("BRAIN_GLINER_DEVICE", "auto")  # auto -> MPS/CUDA/CPU (~2× CPU)
GLINER_BATCH = int(os.environ.get("BRAIN_GLINER_BATCH", "32"))  # batched NER+RE inference
GLINER_MAX_CHARS = 2000      # truncate very long text before extraction
NER_THRESHOLD = 0.5
RE_THRESHOLD = 0.5

# GLiNER2 API (load-tested): extract_entities(text, ENTITY_TYPES) -> {"entities": {type:[names]}};
# extract_relations(text, RELATION_TYPES) -> {"relation_extraction": {predicate: [[head, tail], ...]}}.
# Both take plain lists; head/tail entity types are recovered from the NER pass.

# typed entity vocab (what NER pulls out of text) — broad across all 18 integrations
ENTITY_TYPES = (
    "company", "person", "customer", "product", "feature", "service", "version",
    "bug", "incident", "metric", "status", "datetime", "commit", "file",
)
# predicate vocab — ONLY these can become relation edges (the hallucination cap).
RELATION_TYPES = (
    "fixes", "affects", "caused_by", "reported_by", "part_of",
    "has_status", "impacts", "relates_to",
)

# Structural sanity per predicate: allowed head/tail entity types. A triple whose
# head/tail types don't fit is dropped BEFORE it ever reaches staging — a cheap,
# deterministic guard against GLiNER2's noisier relation guesses (e.g. a "service"
# can't be a reporter). These are candidate-level guards; Stage 2.V (NLI) is the
# real grounding check. None = no type constraint on that side.
RELATION_TYPE_CONSTRAINTS = {
    "fixes":       {"head": {"commit", "version", "person"},             "tail": {"bug", "incident", "feature"}},
    "affects":     {"head": {"bug", "incident", "version", "commit"},     "tail": {"feature", "service", "product", "metric", "customer"}},
    "caused_by":   {"head": {"bug", "incident", "metric"},                "tail": {"version", "commit", "bug", "feature"}},
    "reported_by": {"head": {"bug", "incident"},                         "tail": {"person", "customer", "company"}},
    "part_of":     {"head": {"feature", "service", "commit"},             "tail": {"service", "product", "feature"}},
    "has_status":  {"head": {"bug", "incident", "feature"},               "tail": {"status"}},
    "impacts":     {"head": {"bug", "incident", "version", "commit"},     "tail": {"metric", "feature", "customer", "service"}},
    "relates_to":  {"head": None, "tail": None},
}

# ── Stage 2.S · Lane S (deterministic structured-field → triples) ──────────────
# Field-name-driven mapping, grounded in the real structured_fields shapes across
# all 18 integrations (studied, not guessed). No model — pure rules, zero
# hallucination. The signal node is the subject; recognized fields become typed
# entities + facts. Matching is case-insensitive on the exact field name.

# id-like fields that anchor a record (first match wins) — its value isn't an
# entity, it's the external id used elsewhere; we keep it as a fact, not a node.
S_ID_FIELDS = ("id", "sha", "key", "uuid", "iid", "number", "identifier",
               "shortid", "short_id", "ticket_id", "company_id", "distinct_id",
               "accountid", "eventid", "groupid")

# field name (lowercased) → (entity_type, predicate). The field's VALUE becomes a
# typed entity; the signal --predicate--> entity becomes a fact. Only scalar
# (str/num) values are mapped; nested objects/lists handled separately below.
S_FIELD_MAP = {
    # status / state
    "status": ("status", "has_status"), "state": ("status", "has_status"),
    "overall_state": ("status", "has_status"), "ticket_state": ("status", "has_status"),
    "level": ("status", "has_status"), "priority": ("status", "has_status"),
    "prioritylabel": ("status", "has_status"),
    # version / release  (checkout_version/app_version are nested in telemetry properties —
    # flattened by _unwrap — and their value 'v2.2.1V' canonicalizes to the v2.2.1v hub node,
    # wiring every telemetry event carrying it into the 13-integration version cluster)
    "version": ("version", "has_version"), "shortversion": ("version", "has_version"),
    "ref": ("version", "has_version"), "checkout_version": ("version", "has_version"),
    "app_version": ("version", "has_version"), "release": ("version", "has_version"),
    # money
    "amount": ("money", "has_amount"), "amount_captured": ("money", "has_amount"),
    "amount_due": ("money", "has_amount"), "amount_paid": ("money", "has_amount"),
    "total": ("money", "has_amount"), "balance": ("money", "has_amount"),
    # customer (string-valued; object form handled in nested rules)
    "customer": ("customer", "belongs_to"),
    # people by email/name
    "email": ("person", "reported_by"), "mail": ("person", "reported_by"),
    "emailaddress": ("person", "reported_by"), "author_email": ("person", "reported_by"),
    "author_name": ("person", "reported_by"), "committer_name": ("person", "reported_by"),
    "creator": ("person", "reported_by"), "displayname": ("person", "reported_by"),
    "real_name": ("person", "reported_by"), "publicname": ("person", "reported_by"),
    # categorical / domain — meaningful business categories only.
    # event_type/event are the CORE analytics signal ("Add to Cart", "pageview")
    # → typed `event` so they resolve into shared cross-integration behavior nodes.
    "category": ("status", "has_status"), "industry": ("status", "relates_to"),
    "event_type": ("event", "has_event"), "event": ("event", "has_event"),
    "platform": ("status", "relates_to"), "stage": ("status", "relates_to"),
    "role": ("status", "relates_to"), "jobtitle": ("status", "relates_to"),
    # DROPPED as junk-node noise (produce useless single-use nodes): currency
    # (usd/eur), type (charge/event/paragraph — structural), mimetype
    # (application/vnd...), membershiptype. These are not meaningful KG entities.
}

# nested object fields whose inner name/email identifies a person/customer entity.
# {field: (inner_keys_to_try, entity_type, predicate)}
S_NESTED_PERSON = {
    "user": (("login", "name", "displayName", "real_name", "username"), "person", "reported_by"),
    "author": (("name", "login", "displayName", "username"), "person", "reported_by"),
    "assignee": (("name", "displayName", "login", "email"), "person", "assigned_to"),
    "creator": (("name", "displayName", "login"), "person", "reported_by"),
    "lastModifyingUser": (("displayName", "name"), "person", "reported_by"),
    "actor": (("login", "name", "displayName"), "person", "reported_by"),
    "owners": (("displayName", "emailAddress", "name"), "person", "owns"),
}

# list fields whose string items become labels/tags (each a small entity).
S_TAG_FIELDS = ("tags", "labels")
S_MAX_TAGS = 10               # cap tag explosion per signal
S_MAX_STR_LEN = 200           # ignore absurdly long "scalar" values (not real ids/statuses)

# ── GROUNDED concept extraction for structured/telemetry signals (the cross-integration fix) ──
# Telemetry (mixpanel/amplitude/posthog/stripe/datadog) nests the bridge fields
# (checkout_version, promo_code, $current_url) under properties/event_properties/metadata, and
# its event NAMES literally contain the business concept the TEXT tools discuss ("Checkout
# Failed" → checkout). Without this, telemetry mentions only opaque event-type nodes no other
# tool shares → isolated starburst. We FLATTEN those nests (s_mapper._unwrap) so the field rules
# see them, and emit a MENTIONS to the SHARED concept node when a sanctioned concept token
# LITERALLY appears. Grounded → generic events ("Purchase","Sign Up") with no concept token stay
# honestly unlinked. The concept (name,type) is chosen to match the existing text-side hub node
# so ER's exact_norm merges them (verified hubs: checkout=service, promo-code=feature,
# promovalidationerror=bug, cart=product).
S_NESTED_FLATTEN = ("properties", "event_properties", "metadata")
S_CONCEPT_TEXT_FIELDS = ("event", "event_type", "name", "description", "failure_message",
                         "failure_reason", "query", "current_url", "url", "title", "subject",
                         "slug", "topic", "reason")
S_CONCEPT_TOKENS = {   # literal word-token (segment of a field above) -> (shared concept node, entity_type)
    "checkout": ("checkout", "service"),
    "cart": ("cart", "product"),
    "promo": ("promo-code", "feature"), "promocode": ("promo-code", "feature"),
    "discount": ("promo-code", "feature"), "validatepromocode": ("promo-code", "feature"),
    "promovalidationerror": ("promovalidationerror", "bug"),
    "shipping": ("shipping", "service"), "refund": ("refund", "service"),
    "inventory": ("inventory", "service"), "payment": ("payment", "service"),
    "login": ("login", "feature"), "signup": ("signup", "feature"), "search": ("search", "feature"),
}
S_PRESENCE_CONCEPTS = {   # a field's PRESENCE (non-empty) grounds a fixed concept (the field IS about it)
    "promo_code": ("promo-code", "feature"), "promocode": ("promo-code", "feature"),
    "coupon": ("promo-code", "feature"),
}

# ── Node vs property (for Stage 3 KG write) ───────────────────────────────────
# Only these entity types become SHARED KG nodes — things that genuinely recur and
# connect signals ACROSS sources (a customer, a version, a service appear in many
# signals). Everything else (money, datetime, external_id, status) is a signal-local
# FACT stored on the signal node, NOT a shared entity node — so a charge amount or a
# timestamp never spawns a useless single-use node. This is the "meaningful nodes"
# guarantee; Stage 3 reads it. (Tune as ER quality shows what actually co-refers.)
ENTITY_NODE_TYPES = frozenset({
    "company", "person", "customer", "product", "feature", "service",
    "version", "bug", "incident", "commit", "event", "metric", "file",
})
PROPERTY_TYPES = frozenset({"status", "money", "datetime", "external_id"})

# ── Stage 2.V · fact-check (NLI grounding) ────────────────────────────────────
# DeBERTa-v3 MNLI (cached): clf(f"{premise}</s>{hypothesis}", top_k=None) ->
# entailment / neutral / contradiction. We verify each TEXT-lane (T / H-body)
# relation triple by checking the source sentence ENTAILS the verbalized triple.
# Structured-lane (S / H-header) facts are already field-grounded (deterministic,
# the field literally said it) → they auto-verify with a light pass, no NLI
# (don't waste compute NLI-ing a stripe amount). mentions rows pass through.
NLI_MODEL = os.environ.get("BRAIN_NLI_MODEL", "MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli")
NLI_DEVICE = os.environ.get("BRAIN_NLI_DEVICE", "auto")  # auto -> MPS/CUDA/CPU (was pinned to CPU)
NLI_MAX_CHARS = 400          # premise (source text) truncation for NLI
# Calibrated on real load-test: good triples entail 0.93-0.99, hallucinated/unrelated
# go to contradiction ~1.0. 0.55 keeps grounded triples, rejects ungrounded noise.
NLI_ENTAIL_KEEP = 0.55       # entailment ≥ this -> verified
NLI_REVIEW_LOW = 0.35        # between LOW and KEEP -> review_queue (borderline)
                             # below LOW -> rejected
# confidence assigned to deterministic structured-lane facts (high — field-sourced)
S_FACT_CONFIDENCE = 0.95

# ── Stage 2.ER · matchmaker (resolve mentions → canonical entity nodes) ────────
# Grounded in the real-mention study across all 18: the cross-integration "glue"
# is dominated by GENERIC terms (customer/production/total/packed) that must NOT
# become shared nodes, plus a few PRECIOUS real entities (v2.2.1v, customer ids,
# real people). So ER is CONSERVATIVE + type-aware: merge only on strong evidence,
# else mint a new node or send to review. Wrong merges are worse than misses.

# Generic terms that are never real entities — dropped (kept as raw mention text on
# the signal, never resolved to a shared node). Lowercased exact match.
ER_STOPWORDS = frozenset({
    "customer", "customers", "multiple customers", "user", "users", "the customer",
    "production", "total", "packed", "first wash", "recent batch", "dispatch",
    "order", "orders", "delivery", "reseller", "creators", "individual creators",
    "human representative", "community", "competitor", "competitor sites",
    "small businesses", "volume business buyers", "long-time loyal customers",
    "team", "teams", "everyone", "someone", "anyone", "people", "staff",
    "issue", "issues", "bug", "error", "problem", "request", "ticket", "incident",
    "data", "system", "service", "feature", "product", "update", "release", "deploy",
    # additional unambiguous non-entities flagged by ER review (kept conservative:
    # NOT adding real person names or genuine PM concepts like 'approval step').
    "ai", "sku", "product line", "phone number", "owned platform", "thing", "things",
    "stuff", "everything", "nothing", "various", "etc", "n/a", "none", "unknown",
    "wrong shirts", "wrong item", "missing item", "missing items", "recent",
})

# Per-entity-type matching strategy. method ∈ {exact_id, exact_norm, alias, embed}.
#  - exact_id   : value IS a stable id (cus_…, sha) → exact (case-insensitive) only
#  - exact_norm : normalized exact string (lowercase, collapse punct/space) → merge
#  - alias      : person/company/customer — name/email/domain alias rules + exact_norm
#  - embed      : descriptive (feature/service/product/metric/incident) — exact_norm
#                 first, then EmbeddingGemma cosine ≥ ER_EMBED_THRESHOLD (HIGH, strict)
ER_TYPE_STRATEGY = {
    "customer":  "alias",     # cus_ ids are exact; named customers via alias
    "company":   "alias",
    "person":    "alias",
    "version":   "exact_norm",  # v2.2.1v == V2.2.1V; but pure-number "2104" handled by digit-guard
    "commit":    "exact_id",
    "bug":       "exact_norm",
    "incident":  "embed",
    "feature":   "embed",
    "service":   "embed",
    "product":   "embed",
    "metric":    "embed",
    "event":     "exact_norm",  # analytics events: "Add to Cart" == "add to cart"
    "file":      "exact_norm",
}

ER_EMBED_THRESHOLD = 0.88     # cosine ≥ this to merge descriptive entities (strict;
                              # study showed near-dups need a high bar to avoid
                              # merging "approval step" with "escalation path")
ER_REVIEW_LOW = 0.80          # embed in [LOW, THRESHOLD) → ambiguous → review_queue
ER_MIN_NAME_LEN = 2           # ignore 1-char mentions
ER_MAX_NAME_LEN = 80          # descriptive mentions longer than this aren't entities

# pure-digit "version"/ids that GLiNER mis-typed (2104, 3173) — don't make version
# nodes out of bare numbers; they are almost always mis-extractions.
ER_DROP_PURE_DIGIT_TYPES = frozenset({"version"})

# git branch / generic refs GLiNER mis-types as "version" (e.g. "main" = 120
# mentions). These are NOT semantic versions → drop from the version type only
# (surgical: a global stopword could kill a real entity named the same elsewhere).
ER_VERSION_STOPWORDS = frozenset({
    "main", "master", "develop", "head", "staging", "production", "prod",
    "latest", "release", "trunk", "default", "current", "stable",
})

# ── Stage 3 · KG write ────────────────────────────────────────────────────────
# Turns resolved candidate_triples into the traversable graph. Edge taxonomy:
#   MENTIONS        signal → entity  (a signal names an entity)        [hard]
#   REL_<predicate> entity → entity  (both sides ER-resolved)          [hard]
#   HAS_FACT is NOT an edge — signal-subject relations (has_status/has_amount/...)
#            become kg_node_facts on the signal node (a property, not a shared node)
#   SHARED_ENTITY   signal ↔ signal  (both MENTION the same entity)    [emergent]
#   REFERENCES      signal → signal  (text says "see AT-355")          [hard, later]
#   SIMILAR_TO / TEMPORAL_NEAR                                          [weak, later]
# This stage builds the HARD backbone (signal nodes + MENTIONS + entity-entity REL
# + facts). SHARED_ENTITY is materialized from co-mentions (capped to avoid hubs).
# REFERENCES / SIMILAR_TO / TEMPORAL_NEAR are deferred to a later §3b/§5 pass.
KG_SIGNAL_LABEL_LEN = 120        # signal node label = normalized_text[:this]
KG_WRITE_BATCH = 200             # statements per ArcadeDB sqlscript batch
# SHARED_ENTITY: skip entities mentioned by more signals than this — they're hubs
# (e.g. a generic that slipped through) and would create O(n²) useless edges.
KG_SHARED_ENTITY_MAX_FANOUT = 40
KG_SHARED_ENTITY_MAX_PER_ENTITY = 200   # cap edges materialized per entity

# ── Stage 4 · topics + umbrella hierarchy ─────────────────────────────────────
# TWO-PHASE (spec §6/§10): (1) DISCOVER topics from the TEXT-BEARING signals
# (route T/H — real narrative) via HDBSCAN on the 768-d embeddings (one shared
# space → cross-integration topics fall out for free); then (2) POPULATE every
# OTHER signal (structured route S, plus text-cluster noise) into those topics,
# GROUNDED — via a shared ENTITY's topic (hard) or a measured nearest-centroid
# cosine ≥ floor (geometry). Nothing attaches below the floor → no hallucinated
# membership. Every HAS_TOPIC edge stores its method + score (a receipt).
TOPIC_MIN_CLUSTER_SIZE = int(os.environ.get("BRAIN_TOPIC_MIN_CLUSTER_SIZE", "8"))
                                 # HDBSCAN min_cluster_size. Scaled up from 5 (tuned on 2,182
                                 # signals) to 8 for the 3,555-signal set: smaller values shattered
                                 # each theme into ~20 micro-leaves (so cross-integration signals
                                 # never shared a leaf, and structured telemetry couldn't reach the
                                 # geometry floor to any one of them → self-clustered apart). Coarser
                                 # leaves give one broad theme centroid that spans tools + signal types.
TOPIC_CLUSTER_EPSILON = float(os.environ.get("BRAIN_TOPIC_CLUSTER_EPSILON", "0.18"))
                                 # HDBSCAN cluster_selection_epsilon — merge leaves whose density gap
                                 # is below this so near-duplicate micro-themes collapse into one.
TOPIC_MIN_SAMPLES = 2            # smaller → fewer points dumped to noise (we rescue noise anyway)
TOPIC_UMBRELLA_COSINE = 0.55     # leaf-centroid cosine ≥ this → merge under one umbrella (spec band)
TOPIC_ENTITY_PROPAGATE = True    # structured signals inherit a topic via their mentioned entities
# Population floors — measured on the real 2,182 signals (parameter sweep, 2026-05-31).
# Both stay above the spec's "<0.45 = unrelated" line; every geometry edge stores its cosine
# as a receipt. The CONTENT GATE below matters more than the floor: the embedding of a 1-2
# word structured stub ("events", "apparel order") is meaningless, so cosine to it is noise —
# we refuse to attach by geometry unless the signal has real, multi-word text. This kills the
# "topic full of unrelated stubs" failure while keeping coverage honest + grounded.
TOPIC_NOISE_RESCUE_COSINE = 0.56 # a text signal HDBSCAN dropped to noise rejoins nearest leaf if cos ≥ this
TOPIC_POPULATE_COSINE = 0.55     # any other signal joins nearest leaf by geometry if cos ≥ this
TOPIC_POPULATE_MIN_WORDS = 3     # geometry needs ≥ this many words of REAL normalized_text
TOPIC_POPULATE_MIN_TEXT_LEN = 12 # …AND ≥ this many chars of normalized_text. Geometry attaches a
                                 # signal to its nearest topic by EMBEDDING distance; a contentless
                                 # structured stub ("engineer","users","events") embeds near the
                                 # dense data centroid and clears the cosine floor trivially, so
                                 # geometry on it is noise. We gate on the NATURAL-LANGUAGE
                                 # normalized_text (NOT the enriched embed_text) — structured signals
                                 # still reach a topic via the stronger ENTITY receipt (unaffected).
# Structured-signal topics (events / charges / files — route S). Two grounded routes:
#  ① GEOMETRY vs the TEXT-discovered topics on the signal's ENRICHED embed_text — a
#     structured signal joins a real problem-topic only if it's genuinely close.
#     MEASURED on real data: "Checkout Error" events mean-cosine 0.56 to the checkout
#     topic vs routine "Add to Cart"/"Search" at 0.486–0.49 — so 0.60 admits the
#     meaningful ones and leaves routine telemetry out (the user's "page-views stay out").
#  ② SELF-CLUSTER the leftover route-S signals (HDBSCAN on embed_text embeddings) into
#     their OWN behavioral/transaction topics. HDBSCAN's min-cluster-size IS the noise
#     filter: only ≥N genuinely-similar records form a topic; one-off noise stays out.
TOPIC_STRUCT_GEOMETRY_COSINE = 0.60   # route-S → existing TEXT topic if embed-cosine ≥ this. MEASURED:
                                      # checkout_failed/Checkout Failed events score 0.63–0.65 to the
                                      # checkout topic (join), routine View Product/pageview 0.40–0.48 (out).
TOPIC_STRUCT_MIN_CLUSTER_SIZE = int(os.environ.get("BRAIN_TOPIC_STRUCT_MIN_CLUSTER_SIZE", "20"))
                                      # route-S self-clustering: raised 12→20 so telemetry forms FEWER
                                      # standalone clusters and instead joins the (now broader) text
                                      # theme topics via geometry — keeping mixpanel/amplitude events
                                      # in the SAME topic as the jira/github discussion of that theme.
TOPIC_STRUCT_MIN_WORDS = 3            # ≥ this many words of embed_text to be eligible. 3 admits the real
                                      # event names ("posthog events. checkout_failed" = 3 words) while the
                                      # old 1-2 word contentless stubs ("engineer","users") stay blocked.
TOPIC_LABEL_KEYWORDS = 6         # c-TF-IDF keywords per topic (free label)
# NAMING — every topic + umbrella is named by an LLM that READS a sample of its real
# member signals, NOT keyword-stitching (which mislabeled a checkout-INCIDENT cluster
# "Checkout Success" just because those words appeared, even though the text says the rate
# FELL). The prompt forbids ever calling a problem a success. Mistral-Medium for accuracy
# (naming is low-volume + one-time); batched. Falls back to the c-TF-IDF keyword label for
# any topic the LLM doesn't name (missing key / parse error) — never crashes.
TOPIC_NAME_MODEL = os.environ.get("BRAIN_TOPIC_NAME_MODEL", "mistral-medium-2505")
TOPIC_NAME_BATCH = int(os.environ.get("BRAIN_TOPIC_NAME_BATCH", "12"))
TOPIC_MIN_TEXT_LEN = 10          # a signal needs ≥ this many chars of normalized_text to seed discovery

# ══════════════════════════════════════════════════════════════════════════════
# READ PATH · the Investigator (§6–§10) — query → grounded root-cause answer.
# PURE READ over atmos_kg: nothing here mutates the graph. Causality is DERIVED at
# query time (P2), never stored. Every value is env-overridable with a measured/
# justified default — nothing hardcoded into logic.
# ══════════════════════════════════════════════════════════════════════════════

# ── Mistral — 3 INDEPENDENT keys = 3 independent rate-limit buckets ────────────
# The Node-Jury (R5) round-robins across these so the 3B swarm hits ~3× the
# per-key RPS. KEY_4 is reserved for the large lane (not used by the read path).
MISTRAL_KEYS = [k for k in (
    os.environ.get("MISTRAL_API_KEY_1"),
    os.environ.get("MISTRAL_API_KEY_2"),
    os.environ.get("MISTRAL_API_KEY_3"),
) if k]
if not MISTRAL_KEYS:                       # fall back to the single shared key
    _single = os.environ.get("MISTRAL_API_KEY")
    MISTRAL_KEYS = [_single] if _single else []
MISTRAL_API_URL = os.environ.get("MISTRAL_API_URL",
                                 "https://api.mistral.ai/v1/chat/completions")

# ── Deep-reasoning model (R10 final synthesis only) — OpenAI-compatible endpoint ─
# A thinking model writes ONLY the final cited narrative (R10) and streams its live reasoning to
# the UI. Everything that affects the EVIDENCE — R8 hypothesize · R9 debate · causal mechanism —
# stays on byte-deterministic Mistral-Medium (REASON_MODEL), so the chain, dates, survivor set and
# confidence are reproducible run-to-run; only the closing prose/thinking wording varies. On ANY
# provider error the client FALLS BACK to SYNTH_FALLBACK_MODEL (Mistral-Medium) so the pipeline
# never breaks. Keys live in .env (OPENROUTER_API_KEY / NVIDIA_API_KEY) — never hard-coded.
USE_NVIDIA_REASONING    = os.environ.get("READ_USE_REASONING",
                                         os.environ.get("READ_USE_NVIDIA", "1")) not in ("0", "false", "")
# OpenAI-compatible reasoning providers — routed by model id (see llm._provider_for):
#   • a bare "nvidia/…" id WITH NVIDIA_API_KEY set → NVIDIA's own endpoint (integrate.api.nvidia.com)
#   • ANY id carrying an OpenRouter variant tag (":free", ":thinking", ":nitro", …) → OpenRouter
#   • any other provider-prefixed id ("qwen/…") → OpenRouter · bare ids → Mistral.
NVIDIA_API_KEY          = os.environ.get("NVIDIA_API_KEY", "")
NVIDIA_BASE_URL         = os.environ.get("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")
NVIDIA_MODEL            = os.environ.get("READ_NVIDIA_MODEL", "nvidia/nemotron-3-super-120b-a12b")
OPENROUTER_API_KEY      = os.environ.get("OPENROUTER_API_KEY", "")
OPENROUTER_BASE_URL     = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
# The active deep-reasoning model — R10 FINAL narration only (its live thinking streams to the UI).
# Default: NVIDIA Nemotron-3 Ultra 550B via OpenRouter's FREE tier (":free" → $0, no credits needed;
# 1,000,000-token context, 65,536-token max output, explicit reasoning). Free tier is rate-limited
# and slower than paid — it serves the single final call per investigation. Override via env.
REASONING_MODEL         = os.environ.get("READ_REASONING_MODEL", "nvidia/nemotron-3-ultra-550b-a55b:free")
# Generic reasoning-provider knobs (apply to NVIDIA or OpenRouter). Pinned for MAX determinism.
# Temperature at the ABSOLUTE FLOOR: 0.0 = greedy/argmax decoding — the lowest possible and the most
# reproducible final answer. max(0.0, …) so a stray env value can never push it negative.
NVIDIA_TEMPERATURE      = max(0.0, float(os.environ.get("READ_REASONING_TEMPERATURE",
                                              os.environ.get("READ_NVIDIA_TEMPERATURE", "0.0"))))
# top_p also pinned LOW — the only OTHER determinism lever this model exposes (it has no top_k). At
# temp=0 it adds no randomness; it's a belt-and-suspenders guard if a free-tier provider doesn't do
# exact greedy. 0.05 keeps the argmax token while suppressing tail sampling. Raise via env if the
# reasoning quality ever dips (READ_NVIDIA_TOP_P).
NVIDIA_TOP_P            = float(os.environ.get("READ_NVIDIA_TOP_P", "0.05"))
# Answer-token room (excludes reasoning). For an OpenRouter reasoning model the client REQUESTS
# max_tokens = this + NVIDIA_REASONING_BUDGET so thinking never starves the answer (clamped to the
# model's 65,536 output cap). 6000 answer + 16000 thinking = 22,000 ≪ 65,536.
NVIDIA_MAX_TOKENS       = int(os.environ.get("READ_NVIDIA_MAX_TOKENS", "6000"))
NVIDIA_REASONING_BUDGET = int(os.environ.get("READ_NVIDIA_REASONING_BUDGET", "16000"))
NVIDIA_OUTPUT_CAP       = int(os.environ.get("READ_NVIDIA_OUTPUT_CAP", "65536"))  # model max_completion_tokens
# Free-tier 550B reasoning is SLOW (the synthesis CoT alone can run several minutes). Generous
# timeout so a deep chain-of-thought completes instead of timing out and wasting the work on a
# Mistral fallback. If you need faster turns, lower READ_NVIDIA_REASONING_BUDGET (less thinking).
NVIDIA_TIMEOUT          = float(os.environ.get("READ_NVIDIA_TIMEOUT", "600.0"))
NVIDIA_ENABLE_THINKING  = os.environ.get("READ_NVIDIA_THINKING", "1") not in ("0", "false", "")
SYNTH_FALLBACK_MODEL    = os.environ.get("READ_SYNTH_FALLBACK_MODEL", "mistral-medium-2505")
# Stream the model's live THINKING (reasoning_content) to the frontend during the final
# synthesis (R10) — the chain-of-thought shown in real time. Buffered to FLUSH_CHARS so the
# SSE stream isn't flooded token-by-token. Off → no live reasoning (answer still streams).
STREAM_REASONING        = os.environ.get("READ_STREAM_REASONING", "1") not in ("0", "false", "")
REASONING_FLUSH_CHARS   = int(os.environ.get("READ_REASONING_FLUSH_CHARS", "48"))

# ── Models per stage (the cost principle: cheap breadth, strong depth) ─────────
# Reasoning / traversal utility calls (R0 route · R1 decompose · prelim · program-compile ·
# causal-verify · ruled-out) → Mistral-Medium on MISTRAL'S OWN API (bare id, no "/" → direct,
# our own keys). Was mistral-small; medium is stronger but rate-limited → see MISTRAL_CALL_PAUSE.
READ_ROUTER_MODEL = os.environ.get("READ_ROUTER_MODEL", "mistral-medium-2505")  # R0 route + R1 decompose
JURY_MODEL        = os.environ.get("READ_JURY_MODEL",   "ministral-3b-2512")   # R5 node swarm (breadth)
SYNTH_MODEL       = os.environ.get("READ_SYNTH_MODEL",  # R10 FINAL narration only → Qwen (thinking)
                                   REASONING_MODEL if USE_NVIDIA_REASONING else "mistral-medium-2505")
# DETERMINISM FIX — evidence-affecting reasoning (R8 hypothesize · R9 debate · causal mechanism)
# MUST be byte-deterministic: it feeds the agent + the evidence pack + the timeline, so a
# non-deterministic THINKING model here makes the whole chain+dates vary run-to-run. These run on
# Mistral-Medium (temp 0 + fixed seed, Mistral's own API). The thinking model (Qwen, SYNTH_MODEL)
# is reserved for the FINAL narration (R10), which never feeds back into evidence selection.
REASON_MODEL      = os.environ.get("READ_REASON_MODEL", "mistral-medium-2505")

# ── LLM determinism (the consistency lock the user demanded) ───────────────────
# temperature=0 + a FIXED random_seed on EVERY call → same input → same output.
# Outputs that must be stable are also CATEGORICAL/JSON-constrained, never free
# floats, and the jury takes a 3-vote majority — three layers against LLM jitter.
LLM_TEMPERATURE = float(os.environ.get("READ_LLM_TEMPERATURE", "0.0"))
LLM_SEED        = int(os.environ.get("READ_LLM_SEED", "0"))
LLM_MAX_RETRIES = int(os.environ.get("READ_LLM_MAX_RETRIES", "3"))   # 429/5xx/parse retries
LLM_TIMEOUT     = float(os.environ.get("READ_LLM_TIMEOUT", "30.0"))  # per-call cap (was 60 → up to 4min hang)
LLM_MAX_TOKENS  = int(os.environ.get("READ_LLM_MAX_TOKENS", "1024"))
# Min seconds between BLOCKING Mistral calls (the reasoning/traversal stages now on Mistral-
# Medium, which is more rate-limited than Small). A small pause spaces R0/R1/prelim/program/
# verify/ruled-out so they don't trip 429s. 0 disables. Does NOT touch the async jury swarm
# (its own per-key limiter) or the Qwen/OpenRouter calls.
MISTRAL_CALL_PAUSE = float(os.environ.get("READ_MISTRAL_CALL_PAUSE", "0.6"))

# ── R5 Node-Jury ───────────────────────────────────────────────────────────────
JURY_PER_KEY_RPS  = float(os.environ.get("JURY_PER_KEY_RPS", "12"))   # under the 12.5 ceiling
JURY_VOTES        = int(os.environ.get("JURY_VOTES", "3"))            # self-consistency
JURY_CONCURRENCY  = int(os.environ.get("JURY_CONCURRENCY", "30"))     # max in-flight calls
# Deterministic ML relevance scorer — THIS produces the number the gate runs on
# (reproducible: same node → same score, no LLM float-wobble).
#  • "cosine" (DEFAULT) — EmbeddingGemma cosine(query, node). MEASURED separation on
#    our data: relevant checkout nodes 0.55-0.68 vs unrelated 0.28; pure-numpy over
#    precomputed vectors → fully reproducible within a run; already loaded, zero infra.
#  • "cross-encoder" (opt-in) — bge-reranker-v2-m3. Needs FlagEmbedding for usable
#    scores; via the sentence-transformers CrossEncoder head it collapsed to ~0
#    separation here, so score.py falls back to cosine when FlagEmbedding is absent.
JURY_SCORER       = os.environ.get("JURY_SCORER", "cosine")
JURY_SCORER_MODEL = os.environ.get("JURY_SCORER_MODEL", "BAAI/bge-reranker-v2-m3")  # cached
# ML-score gate, calibrated TO THE SCORER. For cosine, 0.45 sits on the spec's
# "<0.45 = unrelated" line — it admits genuinely related nodes and drops clearly
# off-topic ones; the LLM-juror consensus is the second, precision filter (BOTH must
# pass). Raise toward 0.6+ only if you switch to a true [0,1] cross-encoder.
JURY_SCORE_FLOOR  = float(os.environ.get("JURY_SCORE_FLOOR", "0.45"))
JURY_CONSENSUS    = float(os.environ.get("JURY_CONSENSUS", str(2.0 / 3.0)))  # ≥ frac jurors agree
JURY_NODE_TEXT_MAX = int(os.environ.get("JURY_NODE_TEXT_MAX", "1200"))  # node text shown to a juror

# ── R4/R6 Personalized PageRank (recall) ───────────────────────────────────────
PPR_ALPHA      = float(os.environ.get("PPR_ALPHA", "0.85"))   # restart/damping
PPR_TOP_N      = int(os.environ.get("PPR_TOP_N", "200"))      # candidate pool per sub-question
PPR_HUB_PENALTY = float(os.environ.get("PPR_HUB_PENALTY", "1.0"))  # edge weight /= (1+ln(deg))^this
FRONTIER_WAVES = int(os.environ.get("FRONTIER_WAVES", "3"))   # max R4→R6 expansion loops
FRONTIER_TOP_K = int(os.environ.get("FRONTIER_TOP_K", "6"))   # consensus next-hop hints re-seeded

# ── R2/R3 scope + anchors ──────────────────────────────────────────────────────
SCOPE_TOP_TOPICS  = int(os.environ.get("SCOPE_TOP_TOPICS", "3"))   # topics entered (dynamic count)
SCOPE_TOP_ANCHORS = int(os.environ.get("SCOPE_TOP_ANCHORS", "8"))  # seed entity/signal nodes
SCOPE_MIN_TOPIC_COSINE = float(os.environ.get("SCOPE_MIN_TOPIC_COSINE", "0.35"))  # below → out of scope

# ── R7 bound (PCST) ──────────────────────────────────────────────────────────
SUBGRAPH_MAX_NODES = int(os.environ.get("SUBGRAPH_MAX_NODES", "50"))  # PCST target size

# ── Edge-trust ladder — weights traversal (PPR + path-finding). Hard edges assert,
# weak edges rank. SIMILAR_TO/TEMPORAL_NEAR/REFERENCES are not yet materialized in
# the KG (deferred §3b) — listed here so the read path is correct the moment they
# land. HAS_TOPIC/ENTITY_TOPIC/SUBTOPIC_OF are navigational (low weight). ─────────
EDGE_TRUST = {
    "REFERENCES": 1.0, "SHARED_ENTITY": 0.9, "REL_": 0.8, "MENTIONS": 0.7,
    "SIMILAR_TO": 0.5, "TEMPORAL_NEAR": 0.4,
    "HAS_TOPIC": 0.3, "ENTITY_TOPIC": 0.3, "SUBTOPIC_OF": 0.2,
}
EDGE_TRUST_DEFAULT = float(os.environ.get("EDGE_TRUST_DEFAULT", "0.5"))

# ── R5-reduce dedup — collapse near-identical survivors (overlapping evidence) ───
# Survivors whose node embeddings are ≥ this cosine are the same finding said twice
# (e.g. four copies of the same promo-error signal); keep the highest-scored rep and
# record the duplicates, so the final reasoner sees one fact, not four.
READ_DEDUP_COSINE = float(os.environ.get("READ_DEDUP_COSINE", "0.95"))

# ── R11 answer NLI gate — reuse the write-path DeBERTa verifier ─────────────────
# Each answer sentence must be entailed by its cited evidence or it's dropped.
ANSWER_NLI_ENTAIL_MIN = float(os.environ.get("ANSWER_NLI_ENTAIL_MIN", "0.5"))

# ── R5 jury pre-filter (perf, provably loss-free) ───────────────────────────────
# The reduce gate REQUIRES ml_score ≥ JURY_SCORE_FLOOR, so a candidate below the floor
# can NEVER survive — judging it wastes LLM calls. We score the whole pool (free,
# deterministic) and send only floor-clearers to the jury → identical survivor set,
# ~30-50% fewer Ministral calls.
JURY_PREFILTER = os.environ.get("READ_JURY_PREFILTER", "1") not in ("0", "false", "")

# ── No-data / low-evidence honesty (the "I don't know" exit) ────────────────────
# If the jury yields ZERO grounded survivors the honest answer is "I have no grounded
# evidence for this in your connected tools" — never fabricate from an off-topic match
# (closes the gibberish / off-domain / thin-telemetry fabrication paths). A handful of
# weak survivors → answer, but flag limited evidence.
NO_EVIDENCE_MAX_SURVIVORS = int(os.environ.get("READ_NO_EVIDENCE_SURVIVORS", "0"))  # ≤ this → no-data exit
LOW_EVIDENCE_SURVIVORS = int(os.environ.get("READ_LOW_EVIDENCE_SURVIVORS", "4"))    # ≤ this → "limited evidence" caveat

# ── R6 frontier fidelity ────────────────────────────────────────────────────────
# Frontier expansion must STAY WITHIN the entered topics (spec §8: "stop when you leave
# the relevant topic communities"). It may add in-scope signals + bridging entities,
# never off-topic signals — so a thin-telemetry query can't drift into an unrelated
# narrative and then report it as grounded.
FRONTIER_STAY_IN_SCOPE = os.environ.get("READ_FRONTIER_IN_SCOPE", "1") not in ("0", "false", "")

# ── R11 grounding-gate calibration (consistency: stop the confidence flip) ──────
# Downgrade confidence only when grounding is GENUINELY poor — a MARGIN below the
# typical ~0.8 — so one claim's entailment wobble can't flip high↔medium run-to-run.
# The root-cause sentence itself is also NLI-checked and must be grounded for "high".
ANSWER_GROUNDING_DOWNGRADE = float(os.environ.get("READ_GROUNDING_DOWNGRADE", "0.5"))

# ── R5.5 EVENT SCAN — telemetry quantification (the "how many users / success vs ──
# failure" evidence). Structured behavioral/payment telemetry (Amplitude/Mixpanel/
# PostHog events, Stripe charges/events, Sentry/Datadog events) is deliberately kept
# OUT of topic membership (CLAUDE.md §4 — a templated stub embeds as noise), so PPR
# recall + the topic-scoped jury never see it. But it is the ground truth for IMPACT:
# WHO did the event, HOW MANY, and SUCCESS vs FAILURE. This stage scans it directly,
# by MEANING (cosine to the query) — pure read, real field values, nothing invented —
# and derives counts + distinct actors + an outcome/version breakdown the reasoner can
# cite. It does NOT enter topics or the KG; it is query-time evidence (P2).
READ_EVENT_SCAN = os.environ.get("READ_EVENT_SCAN", "1") not in ("0", "false", "")
# streams (by name) that carry quantifiable per-actor telemetry. Matched on the stream
# name so a new analytics tool with an `events`/`charges` stream is picked up for free.
READ_EVENT_STREAMS = tuple(s for s in os.environ.get(
    "READ_EVENT_STREAMS",
    "events,charges,event_segmentation,logs,transactions").split(",") if s.strip())
READ_EVENT_RELEVANCE_COSINE = float(os.environ.get("READ_EVENT_RELEVANCE_COSINE", "0.40"))
READ_EVENT_SURVIVOR_COSINE = float(os.environ.get("READ_EVENT_SURVIVOR_COSINE", "0.38"))
READ_EVENT_SCOPE_BLEND = float(os.environ.get("READ_EVENT_SCOPE_BLEND", "0.55"))
READ_EVENT_MAX_SCAN = int(os.environ.get("READ_EVENT_MAX_SCAN", "800"))   # cap events aggregated
READ_EVENT_MIN_RELEVANT = int(os.environ.get("READ_EVENT_MIN_RELEVANT", "5"))  # < this → skip (not enough telemetry)
READ_EVENT_TOP_ACTORS = int(os.environ.get("READ_EVENT_TOP_ACTORS", "12"))  # affected user IDs surfaced

# ── R8.5 AGENT — the read-only DB explorer ("search the DB like Claude does") ────
# A bounded ReAct tool-loop (Mistral-Medium) that gets read-only tools — schema(),
# search(), get_node(), neighbors(), find_path(), aggregate_events() — to chase down
# any extra GROUNDED evidence the deterministic pipeline missed and to verify the
# story against the raw graph. PURE READ. Every finding it returns carries a real
# node id / event-scan receipt; the answer's NLI gate still applies, so the agent can
# enrich but never fabricate. Bounded by AGENT_MAX_STEPS so cost/latency stay capped.
READ_AGENT = os.environ.get("READ_AGENT", "1") not in ("0", "false", "")
AGENT_MODEL = os.environ.get("READ_AGENT_MODEL", "mistral-medium-2505")
AGENT_MAX_STEPS = int(os.environ.get("READ_AGENT_MAX_STEPS", "8"))   # tool calls before it must conclude
AGENT_SEARCH_K = int(os.environ.get("READ_AGENT_SEARCH_K", "10"))     # results per search() call
AGENT_MAX_FINDINGS = int(os.environ.get("READ_AGENT_MAX_FINDINGS", "10"))
AGENT_MIN_STEPS = int(os.environ.get("READ_AGENT_MIN_STEPS", "3"))  # finish blocked until this many tools
AGENT_PREFLIGHT = os.environ.get("READ_AGENT_PREFLIGHT", "1") not in ("0", "false", "")
INTEGRATION_PLAN_TOP = int(os.environ.get("READ_INTEGRATION_PLAN_TOP", "8"))  # integrations ranked for agent

# ── R0.5 opening CHAIN OF THOUGHT (Claude-style initial thinking) ──────────────
# A short Mistral-SMALL monologue PLANNING the investigation (what's asked, candidate
# causes, which tools to check, the plan) — shown first, before the stage timeline.
# Planning only: forbidden from stating findings/numbers (it hasn't looked yet). Uses the
# small/fast model (was Mistral-Medium — the slowest single front-of-pipeline call) with a
# tighter token budget so the opening doesn't stall the question-breakdown phase.
READ_THINK = os.environ.get("READ_THINK", "1") not in ("0", "false", "")
THINK_MODEL = os.environ.get("READ_THINK_MODEL", "mistral-medium-2505")  # opening CoT (was mistral-small)
THINK_MAX_TOKENS = int(os.environ.get("READ_THINK_MAX_TOKENS", "300"))

# ── Inter-stage DIGEST — the per-stage cross-check ledger (anti-hallucination) ──
# After each major stage, one tiny temp-0 Mistral-Small call distills that stage's
# COMPACT output (stats + a few labels — NEVER the full node pile, per the cost
# principle) into a single factual sentence. The accumulated STAGE LOG is handed to R10
# synthesis as a ground-truth reference the final answer must not contradict, and is
# persisted with the message so the reasoning ledger lives in the thread's memory.
READ_STAGE_DIGEST = os.environ.get("READ_STAGE_DIGEST", "1") not in ("0", "false", "")
STAGE_DIGEST_MAX_TOKENS = int(os.environ.get("READ_STAGE_DIGEST_MAX_TOKENS", "80"))

# ── Detective synthesis (R10) — full dossier → Mistral-Medium ──
EVIDENCE_PACK_TOP_K = int(os.environ.get("READ_EVIDENCE_TOP_K", "30"))
EVIDENCE_TIMELINE_LIMIT = int(os.environ.get("READ_EVIDENCE_TIMELINE_LIMIT", "40"))
SYNTH_MAX_TOKENS = int(os.environ.get("READ_SYNTH_MAX_TOKENS", "3200"))
SYNTH_NARRATIVE_MAX_BEATS = int(os.environ.get("READ_SYNTH_NARRATIVE_MAX_BEATS", "10"))
SYNTH_NARRATIVE_MIN_CHARS = int(os.environ.get("READ_SYNTH_NARRATIVE_MIN_CHARS", "900"))
# COMPREHENSIVE "What happened" — cover EVERY distinct grounded event (all stages + agents),
# including multiple events on the SAME DAY, not just ~10 key beats. Echoes/duplicate metrics
# are still deduped (by content), so it's all DISTINCT data, never repeated. The deterministic
# fallback narrative covers the full set too → complete + consistent every run. Default ON under
# TRAVERSAL_V2; flag-off → the concise 10-beat narrative (byte-identical to before).
COMPREHENSIVE_NARRATIVE        = os.environ.get("READ_COMPREHENSIVE_NARRATIVE", "1") not in ("0", "false", "")
SYNTH_NARRATIVE_MAX_BEATS_FULL = int(os.environ.get("READ_SYNTH_MAX_BEATS_FULL", "40"))
SYNTH_MAX_TOKENS_FULL          = int(os.environ.get("READ_SYNTH_MAX_TOKENS_FULL", "6000"))
SYNTH_DOSSIER_MAX_CHARS = int(os.environ.get("READ_SYNTH_DOSSIER_MAX_CHARS", "90000"))
DETECTIVE_PATH_PAIRS = int(os.environ.get("READ_DETECTIVE_PATH_PAIRS", "3"))
DETECTIVE_SAMPLE_EVENTS = int(os.environ.get("READ_DETECTIVE_SAMPLE_EVENTS", "15"))
VIZ_MAX_PANELS = int(os.environ.get("READ_VIZ_MAX_PANELS", "5"))


# ══════════════════════════════════════════════════════════════════════════════
# INTEGRATION DATA-LOOKUP ROUTE (the "Finder") — give the AI tools to fetch ANY data
# from the 18 connected integrations: semantic + keyword + structured-field filters +
# time-sort, single- or multi-integration fan-out. Enhances the 'lookup' route; the
# legacy light _lookup stays behind LOOKUP_AGENT=0.
# ══════════════════════════════════════════════════════════════════════════════
LOOKUP_AGENT           = os.environ.get("READ_LOOKUP_AGENT", "1") not in ("0", "false", "")
LOOKUP_MAX_LIMIT       = int(os.environ.get("READ_LOOKUP_MAX_LIMIT", "50"))
LOOKUP_DEFAULT_LIMIT   = int(os.environ.get("READ_LOOKUP_DEFAULT_LIMIT", "20"))
LOOKUP_PER_INTEGRATION = int(os.environ.get("READ_LOOKUP_PER_INTEGRATION", "5"))
LOOKUP_FANOUT_TOTAL    = int(os.environ.get("READ_LOOKUP_FANOUT_TOTAL", "40"))
LOOKUP_SEMANTIC_RECALL = int(os.environ.get("READ_LOOKUP_SEMANTIC_RECALL", "120"))
LOOKUP_AGENT_MAX_STEPS = int(os.environ.get("READ_LOOKUP_AGENT_MAX_STEPS", "4"))
LOOKUP_SUMMARIZE       = os.environ.get("READ_LOOKUP_SUMMARIZE", "1") not in ("0", "false", "")
LOOKUP_PLAN_MODEL      = os.environ.get("READ_LOOKUP_PLAN_MODEL", READ_ROUTER_MODEL)
LOOKUP_TEXT_PREVIEW    = int(os.environ.get("READ_LOOKUP_TEXT_PREVIEW", "600"))
LOOKUP_ISSUE_INTEGRATIONS = tuple(os.environ.get(
    "READ_LOOKUP_ISSUE_INTEGRATIONS",
    "jira,linear,github,gitlab,zendesk,intercom,slack,teams,notion,confluence,sentry,datadog"
).split(","))
LOOKUP_INTEGRATION_SYNONYMS = {
    "tickets": ("zendesk", "intercom", "jira"), "ticket": ("zendesk", "intercom", "jira"),
    "pr": ("github", "gitlab"), "prs": ("github", "gitlab"),
    "pull request": ("github", "gitlab"), "pull requests": ("github", "gitlab"),
    "errors": ("sentry", "datadog"), "error": ("sentry", "datadog"), "exceptions": ("sentry",),
    "docs": ("notion", "confluence", "gdrive"), "doc": ("notion", "confluence", "gdrive"),
    "payments": ("stripe",), "charges": ("stripe",), "charge": ("stripe",),
    "analytics": ("amplitude", "mixpanel", "posthog"),
    "messages": ("slack", "teams"), "message": ("slack", "teams"),
    "designs": ("figma",), "design": ("figma",),
}
# per-integration JSON dot-paths for filter fields s_mapper maps generically (grounded in
# real structured_fields). _filterable_fields reads s_mapper first, then these for the
# field names the user types (status/priority/assignee/labels/title/...).
LOOKUP_FIELD_PATHS = {
    "jira": {"status": ["fields.status.name"], "priority": ["fields.priority.name"],
             "assignee": ["fields.assignee.displayName"], "title": ["fields.summary"],
             "labels": ["fields.labels"], "type": ["fields.issuetype.name"]},
    "linear": {"status": ["state.name"], "priority": ["priorityLabel"],
               "assignee": ["assignee.name"], "title": ["title"], "team": ["team.name"]},
    "github": {"status": ["state"], "title": ["title"], "labels": ["labels.name"],
               "author": ["user.login", "author.login"]},
    "gitlab": {"status": ["state"], "title": ["title"], "labels": ["labels"],
               "author": ["author.name"], "assignee": ["assignees.name"]},
    "zendesk": {"status": ["status"], "priority": ["priority"], "type": ["type"],
                "title": ["subject"], "tags": ["tags"]},
    "intercom": {"status": ["ticket_state", "state"], "category": ["category"],
                 "title": ["ticket_attributes._default_title_", "title"]},
    "sentry": {"status": ["status"], "severity": ["level"], "title": ["title"],
               "type": ["metadata.type"]},
    "datadog": {"status": ["attributes.state", "overall_state"],
                "severity": ["attributes.severity"],
                "title": ["attributes.title", "name"], "tags": ["tags"]},
    "notion": {"status": ["properties.Status.select.name"],
               "title": ["properties.title.title.plain_text"]},
    "confluence": {"status": ["status"], "title": ["title"], "space": ["spaceId"]},
    "stripe": {"status": ["status"], "title": ["description"]},
    "slack": {"channel": ["channel"], "author": ["user"], "title": ["text"]},
    "teams": {"author": ["from.user.displayName"], "title": ["body.content", "subject"]},
    "figma": {"role": ["role"], "title": ["name"]},
    "gdrive": {"owner": ["owners.displayName"], "title": ["name"], "type": ["mimeType"]},
}

# ══════════════════════════════════════════════════════════════════════════════
# RECALL UNIVERSE (Phases 2-3) — wide multi-lens recall. DEFAULT-OFF: every flag below
# reproduces today's topic-bounded path byte-for-byte. RECALL_WIDE on unions 5 grounded
# lenses (no LLM) and STRICTLY ADDS jury candidates (never removes), so flag-off is a
# strict subset (provable via eval_harness --check with flags off).
# ══════════════════════════════════════════════════════════════════════════════
RECALL_WIDE            = os.environ.get("READ_RECALL_WIDE", "0") not in ("0", "false", "")
RECALL_ENTITY_HOPS     = int(os.environ.get("READ_RECALL_ENTITY_HOPS", "2"))
RECALL_ENTITY_MAX      = int(os.environ.get("READ_RECALL_ENTITY_MAX", "1500"))
RECALL_TIME_WINDOW_H   = float(os.environ.get("READ_RECALL_TIME_WINDOW_H", "72"))
RECALL_TIME_MAX        = int(os.environ.get("READ_RECALL_TIME_MAX", "800"))
RECALL_TEXT_K          = int(os.environ.get("READ_RECALL_TEXT_K", "200"))
RECALL_TEXT_MIN_COSINE = float(os.environ.get("READ_RECALL_TEXT_MIN_COSINE", "0.45"))
RECALL_REF_MAX         = int(os.environ.get("READ_RECALL_REF_MAX", "400"))
RECALL_UNIVERSE_MAX    = int(os.environ.get("READ_RECALL_UNIVERSE_MAX", "5000"))
RECALL_PREFILTER_TOPK  = int(os.environ.get("READ_RECALL_PREFILTER_TOPK", "200"))
RECALL_SAFETY_NET      = os.environ.get("READ_RECALL_SAFETY_NET", "1") not in ("0", "false", "")
RECALL_FRONTIER_LOOSEN = os.environ.get("READ_RECALL_FRONTIER_LOOSEN", "0") not in ("0", "false", "")
RECALL_EVENT_REANCHOR  = os.environ.get("READ_RECALL_EVENT_REANCHOR", "0") not in ("0", "false", "")

# ── §3b DEFERRED EDGES (Phase 4) — weak rank-not-assert edges. DEFAULT-OFF on BOTH sides. ──
WRITE_DEFERRED_EDGES       = os.environ.get("BRAIN_WRITE_DEFERRED_EDGES", "0") not in ("0", "false", "")
DEFERRED_TEMPORAL_WINDOW_H = float(os.environ.get("BRAIN_DEFERRED_TEMPORAL_WINDOW_H", "24"))
DEFERRED_TEMPORAL_MAX_PER  = int(os.environ.get("BRAIN_DEFERRED_TEMPORAL_MAX_PER", "20"))
DEFERRED_SIMILAR_COSINE    = float(os.environ.get("BRAIN_DEFERRED_SIMILAR_COSINE", "0.85"))
DEFERRED_SIMILAR_MAX_PER   = int(os.environ.get("BRAIN_DEFERRED_SIMILAR_MAX_PER", "10"))
DEFERRED_REF_MAX_PER       = int(os.environ.get("BRAIN_DEFERRED_REF_MAX_PER", "20"))
# read side — admit weak edges into PPR (separate flag so §3b can be written + inspected
# in the Graph Explorer WITHOUT changing read behavior; frozen read path stays identical
# until this flips). graph._PPR_EDGE_OK consults this.
PPR_ADMIT_WEAK_EDGES = os.environ.get("READ_PPR_ADMIT_WEAK", "0") not in ("0", "false", "")

# ── Completeness critic + per-node drop-trace (Phase 6) — DEFAULT-OFF, additive/diagnostic. ──
READ_DROP_TRACE        = os.environ.get("READ_DROP_TRACE", "0") not in ("0", "false", "")
DROP_TRACE_MAX_ROWS    = int(os.environ.get("READ_DROP_TRACE_MAX", "400"))
READ_CRITIC            = os.environ.get("READ_CRITIC", "0") not in ("0", "false", "")
CRITIC_MAX_ROUNDS      = int(os.environ.get("READ_CRITIC_MAX_ROUNDS", "3"))
CRITIC_STOP_DRY_ROUNDS = int(os.environ.get("READ_CRITIC_STOP_DRY_ROUNDS", "2"))
CRITIC_GAP_PULL_K      = int(os.environ.get("READ_CRITIC_GAP_PULL_K", "12"))

# Phase 6 — ADAPTIVE RE-QUERY: extend the completeness critic to also fill per-SUB-QUESTION
# answerability gaps. An angle with NO grounded survivor (best survivor cosine < floor) is
# re-queried via semantic search WITHIN scope → the SAME jury→reduce gate → loop-until-dry.
# Anti-overfit: bounded rounds + stop-when-dry + per-subq cap; an unfillable gap is RECORDED
# (honest "no evidence for this angle"), never fabricated. Default ON under TRAVERSAL_V2 (the
# critic loop runs when READ_CRITIC OR this is set). Flag-off → critic stays off (today).
# Default ON; only takes effect when the critic loop runs (READ_CRITIC OR TRAVERSAL_V2), so
# flag-off (V2 off + critic off) is unchanged. (No forward-ref to TRAVERSAL_V2 — defined below.)
ADAPTIVE_REQUERY     = os.environ.get("READ_ADAPTIVE_REQUERY", "1") not in ("0", "false", "")
SUBQ_COVERAGE_COSINE = float(os.environ.get("READ_SUBQ_COVERAGE_COSINE", "0.55"))
SUBQ_GAP_TOPK        = int(os.environ.get("READ_SUBQ_GAP_TOPK", "12"))

# ══════════════════════════════════════════════════════════════════════════════
# PHASE 7a — ACCURACY HARDENING (read-path scoring/gating/consistency; KG frozen).
# All gated under TRAVERSAL_V2 + their own default-ON sub-flag → flag-off byte-identical.
# ══════════════════════════════════════════════════════════════════════════════
# WS1 — relevance-weighted CAUSAL edge scoring. Flat EDGE_TRUST made an irrelevant
# SHARED_ENTITY (0.9) outrank a relevant MENTIONS (0.7). Score now =
#   type_trust × (REL_FLOOR + (1-REL_FLOOR)·endpoint_relevance) × hub_factor × temporal
# so query-relevance dominates and a generic hub entity is down-weighted (but a relevant
# hub like promo-code is rescued by its high relevance). Kind (hard/correlational) stays
# keyed on edge TYPE; only the confidence/ranking is reweighted.
CAUSAL_RELEVANCE    = os.environ.get("READ_CAUSAL_RELEVANCE", "1") not in ("0", "false", "")
CAUSAL_HUB_PENALTY  = os.environ.get("READ_CAUSAL_HUB_PENALTY", "1") not in ("0", "false", "")
CAUSAL_REL_FLOOR    = float(os.environ.get("READ_CAUSAL_REL_FLOOR", "0.1"))   # min relevance weight
CAUSAL_HUB_FLOOR    = float(os.environ.get("READ_CAUSAL_HUB_FLOOR", "0.5"))   # min hub factor
# WS1+ (audit #3): a link is "asserted/hard" ONLY when the text literally asserts it (REFERENCES
# or an extracted causal REL_ predicate); SHARED_ENTITY/MENTIONS/TEMPORAL/SIMILAR are
# CORRELATIONAL. And drop clearly OFF-QUERY links BEFORE time-ordering so an unrelated early
# event can't lead the chain (keep ≥ MIN_SCORE and ≥ REL_FRACTION × the top link's score).
CAUSAL_MIN_SCORE    = float(os.environ.get("READ_CAUSAL_MIN_SCORE", "0.22"))
CAUSAL_REL_FRACTION = float(os.environ.get("READ_CAUSAL_REL_FRACTION", "0.4"))
# WS9a (audit #6): a deterministic post-synthesis reconciler — honest caveats only, never
# fabricates (e.g. don't imply "connected" when the subgraph splits into >1 cluster).
CONSISTENCY_RECONCILE = os.environ.get("READ_CONSISTENCY_RECONCILE", "1") not in ("0", "false", "")

# ══════════════════════════════════════════════════════════════════════════════
# PHASE 7b — causal correctness, stable hypotheses, honest grounding/coverage.
# All gated under TRAVERSAL_V2 + their own default-ON sub-flag → flag-off byte-identical.
# ══════════════════════════════════════════════════════════════════════════════
# WS3 — per-link causal VERIFY: classify each chain link causal|correlational|coincidental;
# DROP coincidental; never promote to causal without a literal-text edge (REFERENCES / causal
# REL_). A cheap batched LLM call (router model). Default to correlational when unsure.
CAUSAL_VERIFY      = os.environ.get("READ_CAUSAL_VERIFY", "1") not in ("0", "false", "")
CAUSAL_VERIFY_MAX  = int(os.environ.get("READ_CAUSAL_VERIFY_MAX", "8"))   # links sent to the verifier
# WS7 — stable hypothesis IDs: preliminary theories are namespaced P# (vs final H#) so the jury
# stance tags ("P1 refuted") never collide with the verdict ("H1 likely"); a strongly-confirmed
# prelim is SURFACED (stance counts attached), never silently dropped.
STABLE_HYP_IDS     = os.environ.get("READ_STABLE_HYP_IDS", "1") not in ("0", "false", "")
# WS8 — separate claim-grounding from causal confidence + count DISTINCT corroborating sources
# (dedupe echoes of the same canned sentence so "18/18 sources" isn't inflated).
GROUNDING_DISTINCT = os.environ.get("READ_GROUNDING_DISTINCT", "1") not in ("0", "false", "")
# WS9b — coverage reconciler: clear/relabel a flagged sub-question gap that the FINAL evidence
# (telemetry / timeline / answer) actually addresses (audit #5: don't flag a gap then answer it).
COVERAGE_RECONCILE = os.environ.get("READ_COVERAGE_RECONCILE", "1") not in ("0", "false", "")

# ══════════════════════════════════════════════════════════════════════════════
# PHASE 7c — one canonical clock + metric discipline + regression lock.
# ══════════════════════════════════════════════════════════════════════════════
# WS5 — per-integration EVENT-time field: the WHEN-IT-HAPPENED clock, not when a tool synced
# the record. Fixes mixed clocks (audit #1b: sentry firstSeen=event vs dateCreated=report → the
# "same event, two dates" bug). READ-TIME derivation only (KG frozen). Flag-off → legacy global
# priority. The registry is canon LEAF keys (graph._canon_key), tried in order; falls back to the
# global priority for any integration/field not covered (all 18 mapped below).
EVENT_TIME_CANON = os.environ.get("READ_EVENT_TIME_CANON", "1") not in ("0", "false", "")
EVENT_TIME_REGISTRY = {
    "stripe":    ["created"],
    "github":    ["committeddate", "authoreddate", "createdat", "mergedat", "closedat"],
    "gitlab":    ["committeddate", "authoreddate", "createdat", "mergedat"],
    "sentry":    ["firstseen", "lastseen", "datecreated"],
    "datadog":   ["datehappened", "timestamp", "created", "createdat"],
    "amplitude": ["eventtime", "clienteventtime", "time"],
    "mixpanel":  ["time", "created"],
    "posthog":   ["timestamp", "createdat"],
    "zendesk":   ["createdat"],
    "intercom":  ["createdat"],
    "jira":      ["created", "createddate"],
    "linear":    ["createdat", "startsat"],
    "slack":     ["ts", "threadts"],
    "teams":     ["createddatetime"],
    "notion":    ["createdtime"],
    "confluence": ["createdat", "created"],
    "figma":     ["createdat"],
    "gdrive":    ["createdtime", "modifiedtime"],
}
# WS9c — terminology + $-scope discipline in the synthesis narrative (audit #6c/#6d).
METRIC_DISCIPLINE = os.environ.get("READ_METRIC_DISCIPLINE", "1") not in ("0", "false", "")

# WS2 — deterministic confidence CEILING (final = min(LLM, ceiling)) + multi-premise grounding.
# "high" REQUIRES pass_rate ≥ HIGH_MIN_PASS AND ≥ HIGH_MIN_SURV survivors AND a grounded
# root cause → "high + 0/10 grounding" becomes impossible.
CONF_CEILING            = os.environ.get("READ_CONF_CEILING", "1") not in ("0", "false", "")
CONF_HIGH_MIN_PASS      = float(os.environ.get("READ_CONF_HIGH_MIN_PASS", "0.67"))
CONF_MED_MIN_PASS       = float(os.environ.get("READ_CONF_MED_MIN_PASS", "0.34"))
CONF_HIGH_MIN_SURV      = int(os.environ.get("READ_CONF_HIGH_MIN_SURV", "4"))
GROUNDING_MULTI_PREMISE = os.environ.get("READ_GROUNDING_MULTI_PREMISE", "1") not in ("0", "false", "")
GROUNDING_POOL_K        = int(os.environ.get("READ_GROUNDING_POOL_K", "6"))   # facts in the pooled premise

# WS4 — canonical timeline SPINE + facts ledger. The chain+dates are CODE-determined (stable
# sort by derived timestamp, tie-break by signal_id, capped) and the synthesizer NARRATES that
# fixed spine — it may not reselect/reorder/restart it. Makes the chain+dates identical across
# any model/run (only prose wording varies). The agent reads the canonical telemetry counts
# instead of re-counting (no contradictory numbers).
FACTS_LEDGER            = os.environ.get("READ_FACTS_LEDGER", "1") not in ("0", "false", "")
TIMELINE_NARRATE_SPINE  = os.environ.get("READ_TIMELINE_SPINE", "1") not in ("0", "false", "")
TIMELINE_SPINE_MAX      = int(os.environ.get("READ_TIMELINE_SPINE_MAX", "14"))

# ══════════════════════════════════════════════════════════════════════════════
# TRAVERSAL V2 — the read-path redesign (LLM-plans → ML-executes → LLM-cites).
# MASTER FLAG, DEFAULT-OFF: with TRAVERSAL_V2=0 the read path runs the frozen R0–R12
# pipeline byte-for-byte. Every V2 stage gates on this (plus its own sub-flag), so the
# current behavior is untouched until you flip it on. Phase 0 ships ONLY the foundation
# below (schema card + TEST_MODE invariants + baseline) — it adds NO runtime behavior.
# ══════════════════════════════════════════════════════════════════════════════
TRAVERSAL_V2 = os.environ.get("READ_TRAVERSAL_V2", "0") not in ("0", "false", "")

# TEST_MODE turns the structural-invariant assertions ON (the "AI never picks a node"
# guarantee, coverage + no-fabricated-node asserts, determinism gate). OFF in production
# (zero overhead); ON in eval/CI. It NEVER changes outputs — it only raises if an
# invariant is violated. See brain/read/invariants.py.
READ_TEST_MODE = os.environ.get("READ_TEST_MODE", "0") not in ("0", "false", "")

# Schema card (P2 "ground the menu") — the deterministic schema slice a planner SELECTS
# FROM (it cannot invent a node/edge/field that isn't here). Computed from the in-memory
# KG, no new I/O. All knobs additive. See brain/read/schema_card.py.
SCHEMA_CARD_TOP_UMBRELLAS   = int(os.environ.get("READ_SCHEMA_CARD_TOP_UMBRELLAS", "9"))
SCHEMA_CARD_TOP_HUBS        = int(os.environ.get("READ_SCHEMA_CARD_TOP_HUBS", "12"))
SCHEMA_CARD_FIELD_MAX_DEPTH = int(os.environ.get("READ_SCHEMA_CARD_FIELD_MAX_DEPTH", "2"))

# Phase 1 — coverage ledger + per-integration jury quota (anti-monopoly). Additive; only
# used when TRAVERSAL_V2 is on (strict SUPERSET of the prefilter → flag-off is unchanged).
COVERAGE_PER_INTEGRATION_QUOTA = int(os.environ.get("READ_COVERAGE_QUOTA", "3"))
COVERAGE_JURY_POOL_CAP         = int(os.environ.get("READ_COVERAGE_JURY_CAP", "260"))

# Phase 2 — the AI-PLANS → ML-EXECUTES traversal program. The planner (Mistral-Small) compiles
# a TYPED program against the schema-card menu (labels/edges/fields ONLY, never node ids); the
# firewall (program_verify) drops/rewrites any edge·field·integration the KG lacks; the executor
# (program_exec) runs typed primitives — ZERO LLM in node selection (no hallucination). Its
# results UNION into the candidate pool under TRAVERSAL_V2 (a strict superset; gates still
# decide). Flag-off → never invoked. The field-predicate clause is the Stripe-$/version win the
# Phase-1 lenses can't reach. TRAVERSAL_PROGRAM=0 keeps V2 recall but skips the planned program.
TRAVERSAL_PROGRAM            = os.environ.get("READ_TRAVERSAL_PROGRAM", "1") not in ("0", "false", "")
TRAVERSAL_PROGRAM_MODEL      = os.environ.get("READ_TRAVERSAL_PROGRAM_MODEL", READ_ROUTER_MODEL)
TRAVERSAL_PROGRAM_MAX_TOKENS = int(os.environ.get("READ_TRAVERSAL_PROGRAM_MAX_TOKENS", "900"))
PROGRAM_EXEC_MAX             = int(os.environ.get("READ_PROGRAM_EXEC_MAX", "5000"))

# Phase 3 — TELEMETRY & MONEY lane. Two grounded fixes, both gated under TRAVERSAL_V2 (so
# flag-off is byte-identical) with their own default-ON sub-flags:
#  • TELEMETRY_MONEY: the event scan derives a $ rollup from charge AMOUNT fields at query
#    time (cents→dollars per integration; stripe amounts are minor units). The KG stores no
#    money totals — this is DERIVED, matching "derive, never store". Feeds the $-impact panel,
#    the "$ at risk" KPI, and the thinking-card events stage. Without it the $ panel/KPI stay
#    dark (the old behavior — data present but unsurfaced).
#  • FUNNEL_MONOTONIC_GATE: a conversion funnel is only drawn when stage counts are
#    monotonically non-increasing (view ≥ add ≥ checkout ≥ success). Raw event volumes that
#    violate this (a later stage exceeding an earlier one — the 166>52 bug) degrade to an
#    honest magnitude BAR instead of an impossible funnel.
TELEMETRY_MONEY       = os.environ.get("READ_TELEMETRY_MONEY", "1") not in ("0", "false", "")
FUNNEL_MONOTONIC_GATE = os.environ.get("READ_FUNNEL_MONOTONIC", "1") not in ("0", "false", "")
# Integrations whose money amount fields are in MINOR units (cents) → /100 to dollars.
TELEMETRY_CENTS_INTEGRATIONS = tuple(s for s in os.environ.get(
    "READ_TELEMETRY_CENTS_INTEGRATIONS", "stripe").split(",") if s.strip())

# Phase 4 — CAUSAL CHAIN BUILDER (brain/read/ccb.py). Assembles the ordered, cited cause→
# effect chain backing the primary hypothesis from GROUNDED graph artifacts (verified chains
# + the derived clock) — ML picks the steps (no invented links), the AI labels each step's
# mechanism, the firewall caps causal confidence at "medium" unless a step literally
# REFERENCES the link. Gated under TRAVERSAL_V2; CAUSAL_AI_MECHANISM=0 keeps the chain but
# uses deterministic relation labels (no LLM). DERIVED at query time, never stored.
CAUSAL_CHAIN        = os.environ.get("READ_CAUSAL_CHAIN", "1") not in ("0", "false", "")
CAUSAL_AI_MECHANISM = os.environ.get("READ_CAUSAL_AI_MECHANISM", "1") not in ("0", "false", "")
CAUSAL_MAX_STEPS    = int(os.environ.get("READ_CAUSAL_MAX_STEPS", "8"))

# Phase 5 — read-path GROUNDING backend (brain/read/grounding.py). Purpose-built claim-vs-
# source grounding that catches PARTIAL fabrications generic NLI waves through (a real sentence
# with one invented clause). Defaults to the cached LettuceDetect when TRAVERSAL_V2 is on
# (load-tested: supported 1.0 / partial 0.35 / unrelated 0.0 — clean at 0.5), else "nli"
# (byte-identical to today). minicheck/hhem are download-on-demand; ANY backend that can't load
# FALLS BACK to nli, so the answer gate never breaks. The WRITE path's grounding (brain.verifier,
# Stage 2.V) is UNTOUCHED — this is read-path only, so the frozen KG is unaffected.
READ_GROUNDING_BACKEND = os.environ.get("READ_GROUNDING_BACKEND",
                                        "lettucedetect" if TRAVERSAL_V2 else "nli")
GROUNDING_MIN_SCORE = float(os.environ.get("READ_GROUNDING_MIN_SCORE", "0.5"))
GROUNDING_MAX_CHARS = int(os.environ.get("READ_GROUNDING_MAX_CHARS", "1200"))
GROUNDING_QUESTION  = os.environ.get("READ_GROUNDING_QUESTION", "What is the supported claim?")
LETTUCE_MODEL   = os.environ.get("READ_LETTUCE_MODEL", "KRLabsOrg/lettucedect-base-modernbert-en-v1")
MINICHECK_MODEL = os.environ.get("READ_MINICHECK_MODEL", "flan-t5-large")
HHEM_MODEL      = os.environ.get("READ_HHEM_MODEL", "vectara/hallucination_evaluation_model")
