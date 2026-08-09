"""Configuration for the write-path brain. Values come from the project .env
(same vars server.py uses) with safe local defaults."""
import os
from pathlib import Path

from dotenv import dotenv_values, load_dotenv

from security.db_creds import get_arcade_auth

# brain/ lives one level under the project root, where .env sits.
ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv_fill_blanks(path: Path) -> None:
    """load_dotenv(override=False) leaves empty strings alone — they count as 'already set'.
    A parent that exported KEY='' (common via brain_env / shell) therefore poisons the child:
    .env never fills the real key → Authorization: Bearer  → httpx LocalProtocolError.
    Fill blanks from .env after the normal non-override load."""
    load_dotenv(path, override=False)
    for k, v in (dotenv_values(path) or {}).items():
        if v is None:
            continue
        cur = os.environ.get(k)
        if cur is None or not str(cur).strip():
            os.environ[k] = v


_load_dotenv_fill_blanks(ROOT / ".env")

# ── ArcadeDB ─────────────────────────────────────────────────────────────────
# The KG build runs against the clone `atmos_kg`, leaving the live `atmos` (chat,
# §0–§1 source of truth) untouched. We use a BRAIN-SPECIFIC env var `BRAIN_DB`
# here — NOT `ARCADEDB_DATABASE`, because `.env` sets that to `atmos` for server.py
# (the chat server), and load_dotenv would otherwise override us back to `atmos`.
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("BRAIN_DB", "atmos_kg")
ARCADE_AUTH = get_arcade_auth()
HTTP_TIMEOUT = float(os.environ.get("ARCADE_HTTP_TIMEOUT", "30"))
# Mutations get a MUCH longer budget than reads. A stage reset like
# "DELETE FROM candidate_triples WHERE lane='S' OR lane='H-header'" removes tens of thousands of
# rows in ONE statement; at 500k signals that legitimately takes minutes, and the 30s read
# timeout turned it into a hard pipeline failure ("ArcadeDB unreachable after 6 attempts") —
# made worse because each retry re-ran the same expensive statement.
HTTP_TIMEOUT_WRITE = float(os.environ.get("ARCADE_HTTP_TIMEOUT_WRITE", "600"))
HTTP_RETRIES = 3          # connection-level retries (not SQL errors)
HTTP_BACKOFF = 0.5        # seconds, doubled each retry

# Which provider serves the primary is decided in ONE place — see brain/provider.py (LLM_PROVIDER).
from . import provider as _provider          # noqa: E402  (dependency-free, stdlib only)

# ── Models: DeepSeek V4 Flash on DeepInfra is THE model — ONE brain, everything ──
# Every read-path LLM call (R0-R3 router/decompose/scope, R5 jury, R8 hypothesize, R8.5 agent,
# R9 debate, R10 cited synth, the metric sidecar, topic naming) funnels through
# `brain.llm_core.call_llm_with_fallback` — the SINGLE-model product chain:
#   deepseek-ai/DeepSeek-V4-Flash-0731 (DeepInfra — switch with LLM_PROVIDER, see brain/provider.py)
# No fallback models: if the primary is down the chain retries it, it never switches to a
# different model/provider. The kimi/nemotron/gpt-oss era is over (single-model brain, 2026-08-09).
# The constant name GPTOSS_MODEL is kept for minimal blast radius (~10 downstream READ_* pins
# default to it); its VALUE names the chain primary and read/llm.py dispatches via the chain.
# MUST contain a slash: read/llm.py treats a slash-less slug as the legacy Mistral jury tier.
GPTOSS_MODEL   = os.environ.get("READ_GPTOSS_MODEL") or _provider.MODEL
NVIDIA_API_URL = os.environ.get("NVIDIA_API_URL", "https://integrate.api.nvidia.com/v1")
NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY", "")  # set in .env — never hardcode
# OpenRouter — OpenAI-compatible gateway that serves the FALLBACK models (Nemotron 3 Ultra/Super :free).
OPENROUTER_API_URL = os.environ.get("OPENROUTER_API_URL", "https://openrouter.ai/api/v1/chat/completions")
OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")  # set in .env — required for the Nemotron stages
# Fireworks AI — OpenAI-compatible gateway that serves the PRIMARY model (DeepSeek V4 Flash) for AI chat
# AND every product AI call (llm_core.PRODUCT_CHAIN head). Compatible with OpenRouter's body EXCEPT the
# reasoning control: Fireworks takes a TOP-LEVEL `reasoning_effort` STRING; OpenRouter's `reasoning:{...}`
# object is rejected outright (400 "Extra inputs are not permitted, field: 'reasoning'"). See FIREWORKS_EFFORTS.
FIREWORKS_API_URL = os.environ.get("FIREWORKS_API_URL", "https://api.fireworks.ai/inference/v1/chat/completions")
FIREWORKS_API_KEY = os.environ.get("FIREWORKS_API_KEY", "")  # only if LLM_PROVIDER=fireworks
# DeepInfra — OpenAI-compatible, the DEFAULT primary gateway (see brain/provider.py).
DEEPINFRA_API_URL = os.environ.get("DEEPINFRA_API_URL", "https://api.deepinfra.com/v1/openai/chat/completions")
DEEPINFRA_API_KEY = os.environ.get("DEEPINFRA_API_KEY", "")  # set in .env — required for the primary
# The ACTIVE primary gateway, whichever provider that is. Prefer these over the per-vendor names.
PRIMARY_API_URL = _provider.CHAT_URL
PRIMARY_KEY_ENV = _provider.KEY_ENV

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

SAMPLE_CAP = 20000        # stage0_drift ONLY: max rows sampled per (integration, stream) for
                          # schema inference. It is a genuine SAMPLE there (results carry a
                          # `sampled` flag). Every OTHER stage used to (mis)use it as a bare
                          # whole-corpus LIMIT, which silently processed only the first 20,000
                          # rows and reported success — see brain/drain.py. Those stages now use
                          # BATCH_ROWS below and loop until the watermark is drained.

# ── Batch draining (the scale fix) ───────────────────────────────────────────
# Rows pulled per batch by a watermark-driven stage. This is a MEMORY knob, not a work limit:
# the stage loops until nothing is pending, so lowering it reduces peak RAM without dropping
# work. 5,000 x ~3 KB/row of payload + vectors is a few hundred MB, comfortable inside a 24 GB
# box that is also serving the web app.
BATCH_ROWS = int(os.environ.get("BRAIN_BATCH_ROWS", "5000"))
# Runaway guard. At BATCH_ROWS=5000 this allows 10M rows in one stage — far above any real
# corpus, so it only ever fires on a genuine bug (a watermark that never advances).
BATCH_MAX_BATCHES = int(os.environ.get("BRAIN_BATCH_MAX_BATCHES", "2000"))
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
EMBED_BATCH = int(os.environ.get("BRAIN_EMBED_BATCH", "128"))
# CPU wants a SMALLER batch than a GPU: past a point a bigger batch only inflates the padded
# matrix and the per-batch memory spike without adding throughput, and on the production box the
# web app is sharing those cores. Applied by embedder.resolved_batch_size() when device == cpu.
# Vectors are batch-independent, so this can never change an embedding.
EMBED_BATCH_CPU = int(os.environ.get("BRAIN_EMBED_BATCH_CPU", "16"))

# Stored-vector format: "json" (a 6dp float array, the historical format) or "base64"
# (raw float32 — MEASURED 156x faster to encode, 1.85x smaller, and EXACT rather than
# rounded). brain/vecio.decode() reads BOTH regardless of this setting, so switching it —
# in either direction — is safe on a live database and needs no migration.
# DEFAULT FLIPPED TO base64, 2026-08-02 (CARTOGRAPH Stage 0). Measured per 768-d vector:
#   JSON-6dp  1002.9 us encode / 7,964 B / lossy ~5e-7
#   base64    9.8 us            / 4,100 B / EXACT
# i.e. 102x cheaper to write, 1.94x smaller, and lossless. The old default was "json" purely so an
# existing deployment's format would not change under it — but `decode()` reads BOTH formats, so
# flipping the WRITER is safe on a live DB with no migration: old rows stay readable, new rows are
# smaller and exact. Verified: no reader parses the embedding column outside vecio.
# Set BRAIN_VECTOR_FORMAT=json to go back.
VECTOR_FORMAT = os.environ.get("BRAIN_VECTOR_FORMAT", "base64").lower()   # PERF: 64->128 saturates MPS better; per-text vectors are batch-independent (byte-identical), 20-40% off encode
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

# ── Web-scrape KG admission ──────────────────────────────────────────────────
# The scraper may retain every collected page for the Sources UI, but only text
# that is semantically about the user's scrape intent is allowed into the shared
# KG. This prevents homonyms such as "Jiffy (time)" from being connected to a
# Jiffy DTF investigation. URL-proven domain anchors are admitted separately.
SCRAPE_KG_RELEVANCE_COSINE = float(os.environ.get("BRAIN_SCRAPE_KG_RELEVANCE_COSINE", "0.46"))
SCRAPE_KG_MIN_WORDS = int(os.environ.get("BRAIN_SCRAPE_KG_MIN_WORDS", "5"))
# The threshold above is applied per PAGE, not per item (see stage2_scrape_scope): at the length of
# a single comment the cosine reads text length rather than relevance, so the page is the smallest
# unit it can actually judge. Deciding a page needs the scores of rows earlier batches already
# wrote; this caps that lookback so the scan stays bounded on a very large crawl.
SCRAPE_KG_PAGE_SCAN_CAP = int(os.environ.get("BRAIN_SCRAPE_KG_PAGE_SCAN_CAP", "50000"))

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
GLINER_BATCH = int(os.environ.get("BRAIN_GLINER_BATCH", "64"))  # outer Python chunk size
# The MODEL-level batch. Until 2026-07-25 this was never passed at all, so gliner2 used its own
# default of 8 no matter what GLINER_BATCH said (the old comment here claimed "32->64 better MPS
# saturation" — an effect that could not have occurred). MEASURED interleaved A/B on 24 real
# signals: model batch 8 vs 64 is within noise (medians 1.40s vs 1.34s, 64 won 1/3 pairs),
# because normalized_text averages 89 chars and there is little padding to amortize. Kept
# moderate rather than maximal: on the CPU-only production box a large batch of one long text
# inflates the padded matrix and the memory spike for no measured gain.
GLINER_MODEL_BATCH = int(os.environ.get("BRAIN_GLINER_MODEL_BATCH", "16"))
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
    # Web-scrape provenance. `ingest_scrape` sets this ONLY when the user's query
    # explicitly names a domain (e.g. jiffy.com), making it a grounded company
    # anchor that can resolve to the existing internal graph rather than a guess.
    "scrape_subject": ("company", "about"),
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

# ── Stage 2.V · fact-check (NLI grounding) ────────────────────────────────────
# DeBERTa-v3 MNLI (cached): clf({"text": premise, "text_pair": hypothesis}, top_k=None)
# -> entailment / neutral / contradiction. We verify each TEXT-lane (T / H-body)
# relation triple by checking the source sentence ENTAILS the verbalized triple.
#
# ENCODING FIX + THRESHOLD DECISION (2026-07-25). The input used to be built as ONE string,
# f"{premise}</s>{hypothesis}" — but "</s>" is not a DeBERTa-v3 special token (its sep is
# "[SEP]") and tokenized to four literal characters, so the model got the wrong boundary, a
# single trailing [SEP], and no token_type_ids. See brain/verifier._pair_input.
#
# Fixing the encoding changes scores, so the thresholds below were RE-DERIVED FROM DATA rather
# than carried over. MEASURED on 400 real triples plus 400 mismatched controls
# (tools/measure_nli_encoding.py):
#     AUC (real vs fake)         0.9342  ->  0.9657
#     separation (real - fake)   0.6939  ->  0.7206
#     at THIS SAME 0.55 threshold:
#         true claims kept       81.2%   ->  82.2%   (higher recall)
#         false claims admitted   4.8%   ->   4.0%   (lower hallucination risk)
# That is a strict Pareto improvement, so the thresholds are DELIBERATELY UNCHANGED. A
# percentile-matched recalibration (which would have raised KEEP to 0.609 to preserve the same
# verified PROPORTION) was considered and REJECTED: the gate got better at discriminating, so
# holding the proportion fixed would have thrown away the gain. Re-run the tool before changing
# either number.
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
ER_CONTEXT_COSINE = float(os.environ.get("BRAIN_ER_CONTEXT_COSINE", "0.58"))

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
KG_SHARED_ENTITY_MAX_PER_ENTITY = 24    # cap direct edges; remaining evidence stays via MENTIONS
KG_SHARED_ENTITY_CONTEXT_COSINE = float(os.environ.get("BRAIN_KG_SHARED_ENTITY_CONTEXT_COSINE", "0.52"))

# ── Stage 4 · topics + umbrella hierarchy ─────────────────────────────────────
# TWO-PHASE (spec §6/§10): (1) DISCOVER topics from the TEXT-BEARING signals
# (route T/H — real narrative) via HDBSCAN on the 768-d embeddings (one shared
# space → cross-integration topics fall out for free); then (2) POPULATE every
# OTHER signal (structured route S, plus text-cluster noise) into those topics,
# GROUNDED — via a shared ENTITY's topic (hard) or a measured nearest-centroid
# cosine ≥ floor (geometry). Nothing attaches below the floor → no hallucinated
# membership. Every HAS_TOPIC edge stores its method + score (a receipt).
#
# A separate TOPIC_AFFINITY edge gives every remaining embedded signal/entity a
# topic entry point. It is deliberately NOT membership: it records the nearest
# semantic neighbourhood for navigation/recall and is never allowed to assert a
# fact, inflate a topic's member_count, or bypass the jury/NLI gates.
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
# HDBSCAN reliably finds dense *regions*, but a small topical corpus can contain one
# oversized region dominated by a common source/product word (for example "Jiffy" or
# "Notion"). Refine only those broad parents with average-linkage semantic splits;
# every accepted child still needs multiple real records and leftovers remain noise.
TOPIC_REFINE_LARGE_CLUSTERS = os.environ.get("BRAIN_TOPIC_REFINE_LARGE", "1") not in ("0", "false", "")
TOPIC_REFINE_PARENT_MIN_SIZE = int(os.environ.get("BRAIN_TOPIC_REFINE_PARENT_MIN", "40"))
TOPIC_REFINE_MIN_CLUSTER_SIZE = int(os.environ.get("BRAIN_TOPIC_REFINE_MIN_CLUSTER", "4"))
TOPIC_REFINE_COSINE_DISTANCE = float(os.environ.get("BRAIN_TOPIC_REFINE_COSINE_DISTANCE", "0.45"))
TOPIC_REFINE_MIN_COVERAGE = float(os.environ.get("BRAIN_TOPIC_REFINE_MIN_COVERAGE", "0.60"))
# Population floors — measured on the real 2,182 signals (parameter sweep, 2026-05-31).
# Both stay above the spec's "<0.45 = unrelated" line; every geometry edge stores its cosine
# as a receipt. The CONTENT GATE below matters more than the floor: the embedding of a 1-2
# word structured stub ("events", "apparel order") is meaningless, so cosine to it is noise —
# we refuse to attach by geometry unless the signal has real, multi-word text. This kills the
# "topic full of unrelated stubs" failure while keeping coverage honest + grounded.
TOPIC_NOISE_RESCUE_COSINE = 0.56 # a text signal HDBSCAN dropped to noise rejoins nearest leaf if cos ≥ this
# ONLINE topic assignment (streaming): join a NEW signal to the nearest EXISTING topic centroid ≥ the
# floor above, without a re-cluster. Additive; the incremental chain runs it. Default ON.
TOPIC_ONLINE = os.environ.get("BRAIN_TOPIC_ONLINE", "1") not in ("0", "false", "")
TOPIC_AFFINITY = os.environ.get("BRAIN_TOPIC_AFFINITY", "1") not in ("0", "false", "")
TOPIC_AFFINITY_TOP_K = max(1, int(os.environ.get("BRAIN_TOPIC_AFFINITY_TOP_K", "1")))
                                # one nearest leaf by default: universal, inspectable context without
                                # turning every ambiguous record into multiple apparent memberships.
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
# FELL). The prompt forbids ever calling a problem a success. gpt-oss-120b for accuracy
# (naming is low-volume + one-time); batched. Falls back to the c-TF-IDF keyword label for
# any topic the LLM doesn't name (missing key / parse error) — never crashes.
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

# ── Models per stage (the cost principle: one model, one brain) ─────────
# Every stage runs on the single chain primary (DeepSeek V4 Flash / DeepInfra).
# Explicit env overrides still win.
READ_ROUTER_MODEL = os.environ.get("READ_ROUTER_MODEL", GPTOSS_MODEL)          # R0 router + R1 decompose
# R5 Node-Jury — the ONE deliberate small-model exception, per the user (2026-08-09b). The rest of
# the brain is the single DeepSeek primary, but the jury's categorical 3@temp0 picks are
# thousands of short calls: they run on the ministral-3b key pool (slash-less slug → the legacy
# Mistral path in read/llm.py with token buckets, ~12 RPS/key). This isolates the jury from a
# DeepInfra outage entirely — a 25-candidate jury that takes minutes on the primary mid-outage
# completes in seconds on the pool. A slash-ful READ_JURY_MODEL pin (or READ_JURY_MODEL=0-style
# override) still forces the whole brain onto the one model; a slash-less pin re-activates the
# pool. The 3-vote consensus + verbatim-span grounding lock is unchanged.
MINISTRAL_JURY_MODEL = os.environ.get("READ_MINISTRAL_JURY_MODEL", "ministral-3b-2512")
JURY_MODEL           = os.environ.get("READ_JURY_MODEL", MINISTRAL_JURY_MODEL)   # R5 node jury — ministral-3b pool
SYNTH_MODEL       = os.environ.get("READ_SYNTH_MODEL",  GPTOSS_MODEL)          # R8/R9 + chat (depth); R10 narrative now uses FINAL_MODEL below
# R10 FINAL cited answer — the SAME single model via `brain.llm_core.call_llm_with_fallback`.
# The legacy Kimi pin label is retained in the name only; actual dispatch in `read/llm.py`
# routes every chain model by provider. Overridable via READ_FINAL_MODEL if needed.
FINAL_MODEL       = os.environ.get("READ_FINAL_MODEL", GPTOSS_MODEL)
KIMI_MAX_TOKENS   = int(os.environ.get("READ_KIMI_MAX_TOKENS", "32768"))        # legacy cap name kept for back-compat

# ── D6: cheap-lane routing for SHORT/STRUCTURED calls (opt-in per call site) ───
# The jury path proved a temp=0 categorical picker is reliable for short, structured,
# closed-option JSON work. This lane generalizes that to OTHER call sites that are
# genuinely small+structured — classification / ranking / dedup / menu-locked or
# closed-option JSON picks. STRICTLY OPT-IN: nothing routes here unless a call site passes
# `llm.complete(..., small=True)` (or complete_safe/complete_stream) — every existing
# caller that never sets `small=` is 100% unaffected. READ_SMALL_CALLS=0 is a global
# kill switch: `small=True` then silently falls back to the caller's own `model=`.
# The lane runs on the ONE model too (SMALL_MODEL = the chain primary; the old
# ministral-3b cheap tier was removed with the multi-model brain, 2026-08-09).
SMALL_MODEL          = os.environ.get("READ_SMALL_MODEL", GPTOSS_MODEL)          # the single model — chain primary
SMALL_CALLS_ENABLED  = os.environ.get("READ_SMALL_CALLS", "1") not in ("0", "false", "False")
SMALL_MAX_TOKENS     = int(os.environ.get("READ_SMALL_MAX_TOKENS", "512"))     # short structured JSON/enum output only — NOT for prose/synthesis

# ── LLM determinism (the consistency lock the user demanded) ───────────────────
# temperature=0 + a FIXED random_seed on EVERY call → same input → same output.
# Outputs that must be stable are also CATEGORICAL/JSON-constrained, never free
# floats, and the jury takes a 3-vote majority — three layers against LLM jitter.
LLM_TEMPERATURE = float(os.environ.get("READ_LLM_TEMPERATURE", "0.0"))
LLM_SEED        = int(os.environ.get("READ_LLM_SEED", "0"))
LLM_MAX_RETRIES = int(os.environ.get("READ_LLM_MAX_RETRIES", "2"))   # 429/5xx/parse retries (3→2: a slow/hung NVIDIA call fails fast → stage fallback, no 15-29min retry-storm)
LLM_TIMEOUT     = float(os.environ.get("READ_LLM_TIMEOUT", "30.0"))  # per-call cap (was 60 → up to 4min hang)
# Whole-investigation wall-clock budget. The run keeps waiting + retrying (per-call timeout/retries)
# until this, then HALTS cleanly with one honest "rate-limited, try again" message — never hangs and
# never emits a degraded fallback answer. Healthy runs at HIGH reasoning effort are ~150-220s; 300s
# leaves room for retries/slow calls without false-halting a healthy run, yet still stops a genuinely
# stalled NVIDIA endpoint well short of the old 29-min hang. Checked before every gpt-oss call (read/llm.py).
INVESTIGATION_BUDGET_SEC = float(os.environ.get("READ_INVESTIGATION_BUDGET_SEC", "300"))
# R10 guaranteed runway: a halt DURING synthesis wastes the entire run at 95% done. When the
# answer stage starts, the deadline EXTENDS to now+this (extend-only — a fast front half that
# left a larger remainder keeps it). Sized to survive the worst delivery path observed live:
# a stream hiccup plus the full KIMI_FALLBACK_TIMEOUT blocking retry.
SYNTH_MIN_RUNWAY_SEC = float(os.environ.get("READ_SYNTH_MIN_RUNWAY_SEC", "480"))
LLM_MAX_TOKENS  = int(os.environ.get("READ_LLM_MAX_TOKENS", "1024"))

# ── Per-stage temperatures (gpt-oss architecture; jury + Mistral stay at 0) ─────
# The jury and any Mistral call keep LLM_TEMPERATURE (0.0). For the gpt-oss stages:
# the ROUTER runs at the model default (1.0 — max reasoning over ambiguous / edge-
# case queries), every INNER stage is pinned to 0.0 (deterministic structure), and
# the FINAL answer runs at 0.73 so a repeated query reads close, not identical.
# Threaded per call in brain/read/llm.py (WS-A); inert until that lands.
ROUTER_TEMP  = float(os.environ.get("READ_ROUTER_TEMP", "1.0"))   # R0 router — default / intelligent
SYNTH_TEMP   = float(os.environ.get("READ_SYNTH_TEMP",  "0.0"))   # R10 final answer — 0 (was 0.73→0.4) to KILL run-to-run PROSE drift (version string, recomputed %s); the (query,KG-sig) result cache makes a re-run identical anyway, and temp 0 makes even a first/uncached run's wording stable. Substance was already deterministic-given-input
CHAT_TEMP    = float(os.environ.get("READ_CHAT_TEMP",   "1.0"))   # chit-chat responder — conversational
GPTOSS_TOP_P = float(os.environ.get("READ_GPTOSS_TOP_P", "1.0"))  # nucleus sampling for gpt-oss
GPTOSS_REASONING_EFFORT = os.environ.get("READ_GPTOSS_REASONING_EFFORT", "medium")  # inner-stage default. RESTORED low→medium (router/synth restored medium→HIGH): lowering effort regressed the reasoning — the synth stopped cross-checking its falsifiers against its OWN hypothesis list (claimed "no pre-trigger errors" while H4 was a pre-trigger discount-code bug) and used the generous version-count (196) instead of the specific-error count (62 PromoValidationError). The rigor needs the depth; the wall-clock HALT (INVESTIGATION_BUDGET_SEC), NOT low effort, is what bounds a stalled run now. Router + synth pass "high" explicitly.
GPTOSS_MAX_TOKENS = int(os.environ.get("READ_GPTOSS_MAX_TOKENS", "32000"))  # gpt-oss output budget (reasoning+answer)
ROUTER_MAX_TOKENS = int(os.environ.get("READ_ROUTER_MAX_TOKENS", "8000"))   # R0 router: room for high-effort reasoning + the tiny JSON (no truncation)
GPTOSS_MIN_OUTPUT_TOKENS = int(os.environ.get("READ_GPTOSS_MIN_OUTPUT_TOKENS", "6000"))  # floor so reasoning never starves a small answer cap

# ── R5 Node-Jury ───────────────────────────────────────────────────────────────
JURY_PER_KEY_RPS  = float(os.environ.get("JURY_PER_KEY_RPS", "12"))   # per-key req/s (user-stated ministral ceiling)
# VOTES 3→1 (Phase 2): with temp 0 + ONE fixed seed the 3 votes were BYTE-IDENTICAL on the
# wire (audit-verified) — 2/3 of all jury calls bought nothing and the consensus gate was
# inert. votes=1 reproduces today's survivor set exactly at 1/3 the calls. If real
# self-consistency is wanted, set JURY_VOTES>1: each vote now gets its OWN seed
# (LLM_SEED + v*JURY_VOTE_SEED_STRIDE), making the majority meaningful.
JURY_VOTES        = int(os.environ.get("JURY_VOTES", "1"))
JURY_VOTE_SEED_STRIDE = int(os.environ.get("JURY_VOTE_SEED_STRIDE", "1"))  # per-vote seed spacing
# Concurrency is ADAPTIVE by default (0 = auto): in-flight slots = aggregate bucket RPS ×
# expected per-call latency, so the semaphore is never the throughput governor — the
# token buckets are (and they are the 429-safe ceiling). Set an explicit integer to pin.
JURY_CONCURRENCY  = int(os.environ.get("JURY_CONCURRENCY", "0"))      # 0 = auto-size
JURY_CONC_LATENCY_SEC = float(os.environ.get("JURY_CONC_LATENCY_SEC", "1.5"))  # expected per-call latency for auto-sizing

# ── Phase 2: token-bucket scheduler (per key) — zero 429s BY CONSTRUCTION ────────
# Each Mistral key gets its own bucket: refill at its rate, burst capacity = rate ×
# JURY_KEY_BURST_SEC. Dispatch picks the key with the shortest estimated wait (load-aware,
# replaces blind round-robin). On a 429 the key's rate shrinks multiplicatively (AIMD) and
# honors Retry-After; clean successes recover it additively toward the base rate. All
# derived from JURY_PER_KEY_RPS — nothing absolute is hardcoded.
JURY_KEY_BURST_SEC    = float(os.environ.get("JURY_KEY_BURST_SEC", "1.0"))    # bucket capacity in seconds-of-rate
JURY_AIMD_BACKOFF     = float(os.environ.get("JURY_AIMD_BACKOFF", "0.5"))     # ×rate on a 429
JURY_AIMD_RECOVER_FRAC = float(os.environ.get("JURY_AIMD_RECOVER_FRAC", "0.05"))  # +base×frac per clean success
JURY_AIMD_MIN_FRAC    = float(os.environ.get("JURY_AIMD_MIN_FRAC", "0.1"))    # rate never below base×frac
HALT_SLEEP_SLICE      = float(os.environ.get("READ_HALT_SLEEP_SLICE", "1.0")) # deadline check granularity in waits

# ── Phase 2: banded cascade — judge in ranked chunks, stop when survivors stop appearing ──
# Candidates are judged in DESCENDING deterministic-score order, one chunk at a time, with
# the code reduce after each chunk. When a chunk yields fewer than JURY_CASCADE_MIN_NEW new
# survivors, the tail (overwhelmingly jury-rejected anyway — measured 90%+ waste) is skipped.
# Chunk size is ADAPTIVE: seconds-of-aggregate-capacity, so it scales with keys × rate.
JURY_CASCADE          = os.environ.get("READ_JURY_CASCADE", "1") not in ("0", "false", "")
JURY_CHUNK_SECONDS    = float(os.environ.get("READ_JURY_CHUNK_SECONDS", "4.0"))   # chunk ≈ this × aggregate RPS
JURY_CHUNK_MIN        = int(os.environ.get("READ_JURY_CHUNK_MIN", "60"))          # chunk floor
JURY_CASCADE_MIN_NEW  = int(os.environ.get("READ_JURY_CASCADE_MIN_NEW", "1"))     # chunk must add ≥ this many survivors to continue
JURY_MAX_NODES        = int(os.environ.get("READ_JURY_MAX_NODES", "0"))           # hard safety cap on judged nodes (0 = unbounded)
# Early-stop is SURVIVOR-AWARE: while total survivors are below this floor the cascade
# keeps judging (a thin-evidence run must not have its tail cut — that tail is exactly
# where the remaining consensus-winners live). Default mirrors FRONTIER_MIN_SURVIVORS.
JURY_CASCADE_MIN_SURVIVORS = int(os.environ.get("READ_JURY_CASCADE_MIN_SURVIVORS", "8"))

# ── Phase 2: sub-floor handling — ONE brain, chosen explicitly ───────────────────
# Today's wide-recall union added sub-floor nodes the reduce ml-floor then killed
# unconditionally (paid jury calls, mathematically zero survival chance). Default OFF:
# don't jury them at all (provably identical survivors, fewer calls). ON: jury the top-K
# sub-floor nodes AND exempt them from the ml-floor in reduce — the rescue becomes REAL
# (consensus + verbatim span are their gate).
JURY_RESCUE_SUBFLOOR  = os.environ.get("READ_JURY_RESCUE_SUBFLOOR", "0") not in ("0", "false", "")

# ── Phase 2: failed-vote honesty — a 429/timeout storm must not silently delete evidence ──
JURY_ERROR_CAVEAT_FRAC = float(os.environ.get("READ_JURY_ERROR_CAVEAT_FRAC", "0.2"))  # caveat when > frac of judged nodes lost ALL votes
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

# R4 hybrid traversal — PPR remains the structural retriever, then reciprocal-rank
# fusion combines it with semantic text-unit relevance and literal query-token coverage.
# This is rank-only: every candidate still goes through the calibrated ML floor, jury
# consensus + quoted-span lock, and final NLI. The cap always retains the complete PPR
# pool first, so hybrid recall is a safe superset rather than a lossy replacement.
RECALL_HYBRID_FUSION = os.environ.get("READ_HYBRID_RECALL", "1") not in ("0", "false", "")
RECALL_HYBRID_MAX_CANDIDATES = int(os.environ.get("READ_HYBRID_RECALL_MAX", "1200"))
RECALL_RRF_K = int(os.environ.get("READ_RECALL_RRF_K", "60"))
RECALL_RRF_PPR_WEIGHT = float(os.environ.get("READ_RECALL_RRF_PPR_WEIGHT", "1.0"))
RECALL_RRF_SEMANTIC_WEIGHT = float(os.environ.get("READ_RECALL_RRF_SEMANTIC_WEIGHT", "0.85"))
RECALL_RRF_LEXICAL_WEIGHT = float(os.environ.get("READ_RECALL_RRF_LEXICAL_WEIGHT", "0.70"))
# Integration reserves are a bounded coverage guard for the dynamically planned tools
# (not a hardcoded list): top semantic candidates from each planned source can reach the
# jury even when a high-degree source dominates PPR.
RECALL_PRIORITY_RESERVE_PER_INTEGRATION = int(os.environ.get("READ_RECALL_PRIORITY_RESERVE", "3"))
RECALL_PRIORITY_RESERVE_MIN_COSINE = float(os.environ.get("READ_RECALL_PRIORITY_MIN_COSINE", "0.32"))

# ── R2/R3 scope + anchors ──────────────────────────────────────────────────────
SCOPE_TOP_TOPICS  = int(os.environ.get("SCOPE_TOP_TOPICS", "3"))   # topics entered (dynamic count)
SCOPE_TOP_ANCHORS = int(os.environ.get("SCOPE_TOP_ANCHORS", "8"))  # seed entity/signal nodes
SCOPE_MIN_TOPIC_COSINE = float(os.environ.get("SCOPE_MIN_TOPIC_COSINE", "0.35"))  # below → out of scope
SCOPE_TOPIC_AFFINITY_MIN_COSINE = float(os.environ.get("SCOPE_TOPIC_AFFINITY_MIN_COSINE", "0.28"))
SCOPE_TOPIC_AFFINITY_MAX_PER_TOPIC = int(os.environ.get("SCOPE_TOPIC_AFFINITY_MAX_PER_TOPIC", "250"))
                                # affinity is a recall bridge, not a membership. Low-score links stay
                                # inspectable in the KG but do not consume an investigation's bounded frame.

# ── R7 bound (PCST) ──────────────────────────────────────────────────────────
SUBGRAPH_MAX_NODES = int(os.environ.get("SUBGRAPH_MAX_NODES", "50"))  # PCST target size

# ── Edge-trust ladder — weights traversal (PPR + path-finding). Hard edges assert,
# weak edges rank. SIMILAR_TO/TEMPORAL_NEAR/REFERENCES are not yet materialized in
# the KG (deferred §3b) — listed here so the read path is correct the moment they
# land. HAS_TOPIC/ENTITY_TOPIC/SUBTOPIC_OF are navigational (low weight).
# TOPIC_AFFINITY is retrieval-only context and is intentionally excluded from PPR;
# R2 consumes it to choose evidence, then PPR moves only through evidentiary edges. ─
EDGE_TRUST = {
    "REFERENCES": 1.0, "SHARED_ENTITY": 0.9, "REL_": 0.8, "MENTIONS": 0.7,
    "SIMILAR_TO": 0.5, "TEMPORAL_NEAR": 0.4,
    "HAS_TOPIC": 0.3, "ENTITY_TOPIC": 0.3, "SUBTOPIC_OF": 0.2,
    "TOPIC_AFFINITY": 0.08,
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
# A causal verdict is much stronger than a useful evidence summary.  Below this
# chain-grounding rate, the investigator may report literal observations but must not
# present an unverified root cause as a conclusion.
ANSWER_CAUSAL_MIN_GROUNDING = float(os.environ.get("READ_CAUSAL_MIN_GROUNDING", "0.6"))
# STRUCTURAL confidence (Stage 3): when the telemetry shows a high-volume failure concentration
# on ONE version with a clean comparison build, corroborated across ≥N independent tools, that IS
# strong verification — independent of DeBERTa-NLI (which scores correct prose near 0). Used as a
# FLOOR that lifts an over-cautious "medium" to "high" and suppresses the false "grounding weak"
# caveat. Thresholds require real VOLUME so a tiny 9/10 sample never qualifies.
STRUCT_CONF_MIN_VERSION_TOTAL = int(os.environ.get("READ_STRUCT_CONF_MIN_VERSION_TOTAL", "50"))
STRUCT_CONF_MIN_FAILURES      = int(os.environ.get("READ_STRUCT_CONF_MIN_FAILURES", "30"))
STRUCT_CONF_MIN_TOOLS         = int(os.environ.get("READ_STRUCT_CONF_MIN_TOOLS", "3"))
STRUCT_CONF_FAIL_PCT          = float(os.environ.get("READ_STRUCT_CONF_FAIL_PCT", "85.0"))
STRUCT_CONF_HEALTHY_PCT       = float(os.environ.get("READ_STRUCT_CONF_HEALTHY_PCT", "15.0"))
# A strong version/cohort failure concentration proves an outcome association, not automatically
# the named mechanism. A high causal-confidence label requires broad enough direct mechanism
# coverage as well as no unresolved temporal conflict in the selected evidence.
CAUSAL_HIGH_MIN_MECHANISM_COVERAGE = float(
    os.environ.get("READ_CAUSAL_HIGH_MIN_MECHANISM_COVERAGE", "0.80"))
# ── R11 premise construction (2026-08-09) ────────────────────────────────────────────
# A causal claim is an INFERENCE over the set of records its hypothesis cites; scoring it
# against ONE arbitrary member is a category error, and it is why the chain pass-rate
# collapsed to 0% on qualitative corpora. MEASURED on real record/claim shapes, premise =
# single ref vs premise = the cited SET: true claims kept 3/6 → 6/6, fabrications admitted
# 0/4 → 0/4 (a correct causal link went 0.000 → 0.990). NLI_MAX_CHARS stays 400 — it is the
# WRITE path's calibrated truncation and gates what enters the KG.
ANSWER_NLI_PREMISE_CHARS = int(os.environ.get("READ_ANSWER_NLI_PREMISE_CHARS", "1200"))
# QUALITATIVE corroboration override. The telemetry `smoking_gun` needs a version cohort, so a
# Jira/Slack/Confluence corpus can never reach it and every such investigation was withheld no
# matter how strong the documents were. This is its document-sourced analogue: independent tools
# reporting the same NAMED mechanism. Confidence is still capped downstream by
# `_causal_confidence_cap`, so a qualitative case lands at medium, never high.
# A pass-RATE over one or two measurable claims is not a rate. Once an unresolvable premise is
# correctly excluded from the denominator (rather than counted as a failure), a chain with nine
# unmeasurable claims and one entailed one would read 100%. This is the floor that stops the
# false-negative fix from becoming a false positive.
ANSWER_MIN_MEASURED_CLAIMS  = int(os.environ.get("READ_ANSWER_MIN_MEASURED_CLAIMS", "2"))
QUAL_CORROB_MIN_RECORDS     = int(os.environ.get("READ_QUAL_CORROB_MIN_RECORDS", "3"))
QUAL_CORROB_MIN_SOURCES     = int(os.environ.get("READ_QUAL_CORROB_MIN_SOURCES", "2"))
QUAL_CORROB_MIN_GROUNDED    = float(os.environ.get("READ_QUAL_CORROB_MIN_GROUNDED", "0.34"))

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
# Streams are only candidates. A candidate must pass the source-role and schema-level
# business telemetry contract in events.py; an engineering `events` feed is never a
# checkout/user-event feed. Role lists are metadata defaults and can be extended for a
# custom connector with environment variables.
READ_EVENT_STREAMS = tuple(s for s in os.environ.get(
    "READ_EVENT_STREAMS",
    "events,charges,event_segmentation,logs,transactions").split(",") if s.strip())
READ_PRODUCT_ANALYTICS_INTEGRATIONS = tuple(s for s in os.environ.get(
    "READ_PRODUCT_ANALYTICS_INTEGRATIONS",
    "amplitude,mixpanel,posthog,segment,heap,fullstory,pendo").split(",") if s.strip())
READ_TRANSACTIONAL_INTEGRATIONS = tuple(s for s in os.environ.get(
    "READ_TRANSACTIONAL_INTEGRATIONS",
    "stripe,shopify,chargebee,paddle,braintree,adyen").split(",") if s.strip())
READ_OPERATIONAL_INTEGRATIONS = tuple(s for s in os.environ.get(
    "READ_OPERATIONAL_INTEGRATIONS",
    "datadog,sentry,newrelic,pagerduty").split(",") if s.strip())
READ_ENGINEERING_INTEGRATIONS = tuple(s for s in os.environ.get(
    "READ_ENGINEERING_INTEGRATIONS",
    "github,gitlab,jira,linear,figma,bitbucket").split(",") if s.strip())
READ_NARRATIVE_INTEGRATIONS = tuple(s for s in os.environ.get(
    "READ_NARRATIVE_INTEGRATIONS",
    "notion,slack,zendesk,intercom,web_scrape,confluence,reddit").split(",") if s.strip())
# When an integration contributes a TRANSACTIONAL stream (charges/transactions/…) to a scan,
# its generic webhook/log stream (`events`/`logs`) often MIRRORS those transactions (Stripe
# `events` are charge.* webhooks that duplicate `charges`) — counting both double-counts the
# outcome (the "stripe failures = 30 vs the true 17" over-count). Drop the mirror, keep the
# transactional record, PER integration. Reversible (set 0 to count every stream).
READ_EVENT_DEDUP_WEBHOOKS = os.environ.get("READ_EVENT_DEDUP_WEBHOOKS", "1") == "1"
READ_EVENT_RELEVANCE_COSINE = float(os.environ.get("READ_EVENT_RELEVANCE_COSINE", "0.40"))
READ_EVENT_SURVIVOR_COSINE = float(os.environ.get("READ_EVENT_SURVIVOR_COSINE", "0.38"))
READ_EVENT_SCOPE_BLEND = float(os.environ.get("READ_EVENT_SCOPE_BLEND", "0.55"))
READ_EVENT_MAX_SCAN = int(os.environ.get("READ_EVENT_MAX_SCAN", "800"))   # cap events aggregated
READ_EVENT_MIN_RELEVANT = int(os.environ.get("READ_EVENT_MIN_RELEVANT", "5"))  # < this → skip (not enough telemetry)
READ_EVENT_TOP_ACTORS = int(os.environ.get("READ_EVENT_TOP_ACTORS", "12"))  # affected user IDs surfaced

# ── R8.5 AGENT — the read-only DB explorer ("search the DB like Claude does") ────
# A bounded ReAct tool-loop (gpt-oss-120b) that gets read-only tools — schema(),
# search(), get_node(), neighbors(), find_path(), aggregate_events() — to chase down
# any extra GROUNDED evidence the deterministic pipeline missed and to verify the
# story against the raw graph. PURE READ. Every finding it returns carries a real
# node id / event-scan receipt; the answer's NLI gate still applies, so the agent can
# enrich but never fabricate. Bounded by AGENT_MAX_STEPS so cost/latency stay capped.
READ_AGENT = os.environ.get("READ_AGENT", "1") not in ("0", "false", "")
AGENT_MODEL = os.environ.get("READ_AGENT_MODEL", GPTOSS_MODEL)
AGENT_MAX_STEPS = int(os.environ.get("READ_AGENT_MAX_STEPS", "4"))   # tool calls before it must conclude (8→4: halves gpt-oss calls/run so NVIDIA's free tier stops 429-ing; agent is enrichment, core unchanged)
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
THINK_MODEL = os.environ.get("READ_THINK_MODEL", GPTOSS_MODEL)
THINK_MAX_TOKENS = int(os.environ.get("READ_THINK_MAX_TOKENS", "300"))

# ── Inter-stage DIGEST — the per-stage cross-check ledger (anti-hallucination) ──
# After each major stage, one tiny temp-0 gpt-oss-120b call distills that stage's
# COMPACT output (stats + a few labels — NEVER the full node pile, per the cost
# principle) into a single factual sentence. The accumulated STAGE LOG is handed to R10
# synthesis as a ground-truth reference the final answer must not contradict, and is
# persisted with the message so the reasoning ledger lives in the thread's memory.
READ_STAGE_DIGEST = os.environ.get("READ_STAGE_DIGEST", "1") not in ("0", "false", "")

# ── Detective synthesis (R10) — full dossier → gpt-oss-120b ──
EVIDENCE_PACK_TOP_K = int(os.environ.get("READ_EVIDENCE_TOP_K", "30"))
EVIDENCE_TIMELINE_LIMIT = int(os.environ.get("READ_EVIDENCE_TIMELINE_LIMIT", "40"))
SYNTH_MAX_TOKENS = int(os.environ.get("READ_SYNTH_MAX_TOKENS", "16000"))  # gpt-oss: high-effort reasoning + the full narrative
# R8 (hypothesize) output budget. Was a hardcoded 900, sized for statement + refs + a one-sentence
# rationale. Each hypothesis now also emits an ordered MECHANISM (the step-by-step causal chain the
# Validate view renders), so the JSON is materially bigger; too small a budget truncates the array
# mid-flight and silently degrades the whole run to the tally-derived hypotheses.
R8_MAX_TOKENS = int(os.environ.get("READ_R8_MAX_TOKENS", "2200"))
SYNTH_NARRATIVE_MAX_BEATS = int(os.environ.get("READ_SYNTH_NARRATIVE_MAX_BEATS", "10"))
SYNTH_NARRATIVE_MIN_CHARS = int(os.environ.get("READ_SYNTH_NARRATIVE_MIN_CHARS", "900"))
SYNTH_DOSSIER_MAX_CHARS = int(os.environ.get("READ_SYNTH_DOSSIER_MAX_CHARS", "90000"))
# A deep investigation with rich, multi-source evidence must not silently collapse into a
# one-paragraph answer that happens to have three citations. These are output-quality controls,
# not a fixed template: sparse cases remain proportional; rich cases get one bounded rewrite.
SYNTH_RICH_MIN_FACTS = int(os.environ.get("READ_SYNTH_RICH_MIN_FACTS", "8"))
SYNTH_RICH_MIN_EVENT_FACTS = int(os.environ.get("READ_SYNTH_RICH_MIN_EVENT_FACTS", "3"))
SYNTH_RICH_MIN_CHARS = int(os.environ.get("READ_SYNTH_RICH_MIN_CHARS", "2200"))
SYNTH_RICH_MIN_CITES = int(os.environ.get("READ_SYNTH_RICH_MIN_CITES", "7"))
SYNTH_REPAIR_ATTEMPTS = int(os.environ.get("READ_SYNTH_REPAIR_ATTEMPTS", "1"))
# The final writer receives a diverse core plus every hypothesis-ledger reference, rather than
# spending context on cross-tool echoes of the same incident.
SYNTH_DOSSIER_MAX_FACTS = int(os.environ.get("READ_SYNTH_DOSSIER_MAX_FACTS", "18"))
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
# Cosine floor for a TOPIC + time-sort search ('latest jira issues about DTF printing'): keep only
# records genuinely RELEVANT to the subject, THEN sort by date — so a topic query never returns the
# whole tool just because it was sorted by 'latest'. Falls back to the top-few if nothing clears it.
LOOKUP_SEMANTIC_FLOOR  = float(os.environ.get("READ_LOOKUP_SEMANTIC_FLOOR", "0.40"))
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
    # datadog: `attributes.state`/`overall_state`/`attributes.severity` are the MONITORS shape; the
    # events/logs streams use `attributes.status` (info|warn|error) + `attributes.priority` +
    # `attributes.tags`. Both are listed — `_filterable_fields` takes the FIRST path that resolves, so a
    # monitor still reads its own field and a log/event falls through to its real one.
    "datadog": {"status": ["attributes.state", "overall_state", "attributes.status"],
                "severity": ["attributes.severity"],
                "priority": ["attributes.priority"],
                "title": ["attributes.title", "name"], "tags": ["tags", "attributes.tags"]},
    "notion": {"status": ["properties.Status.select.name"],
               "title": ["properties.title.title.plain_text"]},
    "confluence": {"status": ["status"], "title": ["title"], "space": ["spaceId"]},
    "stripe": {"status": ["status"], "title": ["description"]},
    "slack": {"channel": ["channel"], "author": ["user"], "title": ["text"]},
    "teams": {"author": ["from.user.displayName"], "title": ["body.content", "subject"]},
    "figma": {"role": ["role"], "title": ["name", "label"], "author": ["user.handle"]},
    "gdrive": {"owner": ["owners.displayName"], "title": ["name"], "type": ["mimeType"]},
    # The 3 product-analytics tools had NO entry at all, so their records carried no logical fields —
    # every one rendered as bare text+date. Their payloads are flat: the event NAME is the record's
    # identity, and mixpanel carries the actor on `$properties.$user_id`.
    "mixpanel": {"title": ["event"], "user": ["$properties.$user_id", "distinct_id"]},
    "posthog": {"title": ["event", "name"], "user": ["distinct_id", "distinct_ids"]},
    "amplitude": {"title": ["name", "event_type"]},
}

# ── SECONDARY-STREAM PATHS (2026-07-23) ───────────────────────────────────────────────
# Measured across all 63 live (integration, stream) pairs: 28 of them resolved NO logical
# field at all, so their records rendered as bare text with no metadata anywhere in the UI.
# Those are mostly the reference streams (users, channels, teams, projects, permissions,
# pipelines, comments…) whose payload shape differs from the integration's primary stream.
#
# STRICTLY ADDITIVE: every path below is APPENDED to an existing logical name (or adds a new
# one). `_filterable_fields` takes the FIRST path that RESOLVES, so a primary-stream record
# still reads its own field exactly as before — an appended path is only ever reached when
# every path ahead of it returned nothing. Verified by a before/after diff over all 63 pairs.
for _slug, _extra in {
    "confluence": {"title": ["displayName"], "author": ["displayName"], "email": ["email"]},
    "gdrive":     {"title": ["content", "displayName"], "author": ["author.displayName"],
                   "status": ["resolved"], "role": ["role"]},
    "github":     {"type": ["type", "language"], "author": ["actor.login"], "title": ["name", "message"]},
    "gitlab":     {"status": ["status"], "title": ["name"], "stage": ["stage"], "ref": ["ref"],
                   "author": ["author_name", "committer_name"]},
    "intercom":   {"title": ["name"], "industry": ["industry"], "email": ["email"], "role": ["role"]},
    "linear":     {"status": ["state"], "title": ["name", "body"], "author": ["user.name"]},
    "notion":     {"title": ["title.plain_text", "rich_text.plain_text", "properties.Name.title.plain_text", "name"],
                   "type": ["type"]},
    "posthog":    {"status": ["active"], "key": ["key"]},
    "sentry":     {"title": ["name", "shortVersion", "version"], "version": ["version"]},
    "slack":      {"title": ["name", "real_name"], "channel": ["name"], "author": ["real_name"]},
    "stripe":     {"title": ["name", "type"], "email": ["email"], "type": ["type"]},
    "teams":      {"title": ["displayName"], "author": ["displayName"], "role": ["jobTitle"]},
    "figma":      {"title": ["message"], "author": ["author.displayName"]},
}.items():
    _cat = LOOKUP_FIELD_PATHS.setdefault(_slug, {})
    for _logical, _paths in _extra.items():
        _cur = _cat.setdefault(_logical, [])
        for _p in _paths:
            if _p not in _cur:
                _cur.append(_p)          # APPEND — never insert ahead of an existing path
del _slug, _extra, _cat, _logical, _paths, _cur, _p

# The HUMAN reference for a record — the id a person actually quotes (jira `AT-338`,
# linear `ENG-220`, sentry `CHECKOUT-4`, github `#126`), which is NOT `external_id` (that
# holds the opaque API id: jira 10374, sentry 200004). Grounded in the real payloads.
# First path that resolves wins; falls back to external_id when none do.
LOOKUP_REF_PATHS = {
    "jira":     ["key"],
    "linear":   ["identifier"],
    "sentry":   ["shortId", "shortVersion", "version", "slug"],
    "github":   ["number", "sha"],
    "gitlab":   ["iid", "sha"],
    "gdrive":   ["name"],
    "posthog":  ["short_id", "key"],
    "figma":    ["key"],
}
# Per-PATH display rule, not per-integration: github resolves `number` → `#126` but `sha` →
# a short hash, and `#e5e2e99…` would be plain wrong (a SHA is not an issue number).
#   prefix = leading marker · short = truncate to N chars (commit hashes)
LOOKUP_REF_STYLE = {
    "number": {"prefix": "#"},
    "iid":    {"prefix": "!"},
    "sha":    {"short": 7},
}

# ══════════════════════════════════════════════════════════════════════════════
# RECALL UNIVERSE (Phases 2-3) — wide multi-lens recall. DEFAULT-OFF: every flag below
# reproduces today's topic-bounded path byte-for-byte. RECALL_WIDE on unions 5 grounded
# lenses (no LLM) and STRICTLY ADDS jury candidates (never removes), so flag-off is a
# strict subset (provable via eval_harness --check with flags off).
# ══════════════════════════════════════════════════════════════════════════════
RECALL_WIDE            = os.environ.get("READ_RECALL_WIDE", "1") not in ("0", "false", "")  # ON: wide multi-lens recall → thousands of jury candidates (was "0"/topic-bounded ~200)
RECALL_ENTITY_HOPS     = int(os.environ.get("READ_RECALL_ENTITY_HOPS", "2"))
RECALL_ENTITY_MAX      = int(os.environ.get("READ_RECALL_ENTITY_MAX", "1500"))
RECALL_TIME_WINDOW_H   = float(os.environ.get("READ_RECALL_TIME_WINDOW_H", "72"))
RECALL_TIME_MAX        = int(os.environ.get("READ_RECALL_TIME_MAX", "800"))
RECALL_TEXT_K          = int(os.environ.get("READ_RECALL_TEXT_K", "200"))
RECALL_TEXT_MIN_COSINE = float(os.environ.get("READ_RECALL_TEXT_MIN_COSINE", "0.45"))
RECALL_REF_MAX         = int(os.environ.get("READ_RECALL_REF_MAX", "400"))
RECALL_UNIVERSE_MAX    = int(os.environ.get("READ_RECALL_UNIVERSE_MAX", "5000"))
RECALL_PREFILTER_TOPK  = int(os.environ.get("READ_RECALL_PREFILTER_TOPK", "200"))
# Frontier loosening now FOLLOWS RECALL_WIDE unless explicitly pinned (Phase 3): the old
# default pair (WIDE=1, LOOSEN=0) clamped R6 to the tiny topic scope while recall ran wide —
# the expansion mechanism could never add a signal (audit-verified inert).
_rfl = os.environ.get("READ_RECALL_FRONTIER_LOOSEN")
RECALL_FRONTIER_LOOSEN = (RECALL_WIDE if _rfl is None else _rfl not in ("0", "false", ""))

# ── Phase 3: FUSED RANKING (structure + meaning + time) — rank-only, never the gate ──
# The reduce gate keeps the CALIBRATED cosine floor untouched (0.45 = the measured
# "unrelated" line). Fusion orders things: which candidates the cascade meets first, the
# PCST prize, frontier weighting. fused = cosine + PPR_W·norm_ppr + TIME_W·time_proximity.
# PPR is normalized per-investigation to its max (universe-added nodes have 0 → fused
# degrades to pure cosine for them). Time proximity = exp(-|ts−window_center| / τ) with
# τ = window_half_width × FUSE_TIME_TAU_FRAC; no window or no timestamp → 0 (neutral).
FUSE_PPR_WEIGHT   = float(os.environ.get("READ_FUSE_PPR_WEIGHT", "0.35"))
FUSE_TIME_WEIGHT  = float(os.environ.get("READ_FUSE_TIME_WEIGHT", "0.10"))
FUSE_TIME_TAU_FRAC = float(os.environ.get("READ_FUSE_TIME_TAU_FRAC", "1.0"))

# ── Phase 3: time-window derivation — densest anchor cluster, not min/max envelope ──
# The old window = min/max of time-blind cosine anchors ±pad: ONE stale anchor stretched
# it by months (the admission path for old background records). Now: the shortest window
# covering ceil((1−TRIM)·n) anchor timestamps (densest cluster), ±pad. Over-cap keeps the
# signals NEAREST the window center (never signal_id order).
RECALL_TIME_TRIM_FRAC = float(os.environ.get("READ_RECALL_TIME_TRIM_FRAC", "0.25"))

# ── Phase 3: PCST prize + caps — survivors are sacred ───────────────────────────
BOUND_CONSENSUS_WEIGHT = float(os.environ.get("READ_BOUND_CONSENSUS_WEIGHT", "0.3"))  # jury consensus folded into the prize
BOUND_MIN_BRIDGES      = int(os.environ.get("READ_BOUND_MIN_BRIDGES", "5"))           # bridge budget floor when survivors fill the cap

# ── Phase 3: integration detection — multi-tool + ambiguity guard ────────────────
# Common-word slugs need tool-ish context ("in Linear", "Teams channel", capitalized
# mid-sentence) before they count as a named tool; list is env-tunable.
INT_AMBIGUOUS = tuple(s.strip() for s in os.environ.get(
    "READ_INT_AMBIGUOUS", "teams,linear,notion").split(",") if s.strip())

# ── Phase 4: scale & latency ─────────────────────────────────────────────────────
# KG snapshot cache: the graph was re-fetched from ArcadeDB + rebuilt on EVERY query
# (measured 3.5s, O(corpus)). Now a pickled snapshot keyed on a cheap table-count
# signature loads in ~0.2s; any KG rewrite changes the signature → automatic full reload.
READ_KG_CACHE     = os.environ.get("READ_KG_CACHE", "1") not in ("0", "false", "")
KG_CACHE_DIR      = os.environ.get("READ_KG_CACHE_DIR",
                                   os.path.join(os.path.expanduser("~"), ".cache", "atmos_kg"))
NLI_BATCH         = int(os.environ.get("BRAIN_NLI_BATCH", "16"))     # batched DeBERTa fan-in
SYNTH_COT_MIN_CHARS    = int(os.environ.get("READ_SYNTH_COT_MIN_CHARS", "500"))
SYNTH_COT_INTERVAL_SEC = float(os.environ.get("READ_SYNTH_COT_INTERVAL_SEC", "1.25"))
SHIP_REPORT       = os.environ.get("READ_SHIP_REPORT", "0") not in ("0", "false", "")  # R12 report is unrendered — off the wire by default

# ── Context memory (follow-up turns) ─────────────────────────────────────────────
# The chat responder gets the FULL latest investigation answer in its memory (the prose
# IS the case file — prior context, falsifiers, open questions all live in it), so a
# follow-up like "tell me the prior context" reproduces the real section instead of a
# stats skeleton. The reply cap must fit a section recap.
CHAT_MAX_TOKENS   = int(os.environ.get("READ_CHAT_MAX_TOKENS", "900"))

# ── Phase 5: hypothesis stabilization (kills the survivor lottery) ───────────────
# The jury's relevance is hypothesis-anchored, and ONE hosted-LLM sample of prelim
# hypotheses varies run-to-run (measured: consensus 38↔95 on a ~90%-identical judged
# set; one run hit 1 survivor). Fix: K samples in PARALLEL, each with a deterministic
# reasoning LENS (neutral / operational-external / code-deploy), unioned and deduped by
# embedding cosine — broader, stabler relevance hooks. SAMPLES=1 reproduces today.
HYP_SAMPLES       = int(os.environ.get("READ_HYP_SAMPLES", "2"))
HYP_CACHE = os.environ.get("READ_HYP_CACHE", "1") == "1"   # cache prelim hypotheses per (query,KG-sig) → deterministic survivors run-to-run
HYP_MAX           = int(os.environ.get("READ_HYP_MAX", "6"))
HYP_DEDUP_COSINE  = float(os.environ.get("READ_HYP_DEDUP_COSINE", "0.86"))

# Kimi blocking-fallback timeout: the generic 30s LLM_TIMEOUT is structurally too short
# for a thinking model that streams nothing until done (audit-predicted; observed: 40k
# chars of reasoning captured, answer lost, deterministic template shipped instead).
KIMI_FALLBACK_TIMEOUT = float(os.environ.get("READ_KIMI_FALLBACK_TIMEOUT", "240"))

# Live stage chain-of-thought (Claude/GPT-style): every gpt-oss stage streams its REAL
# reasoning_content into its timeline card while running. Throttled per stage.
STAGE_COT_MIN_CHARS    = int(os.environ.get("READ_STAGE_COT_MIN_CHARS", "250"))
STAGE_COT_INTERVAL_SEC = float(os.environ.get("READ_STAGE_COT_INTERVAL_SEC", "0.9"))
STAGE_COT_MAX_CHARS    = int(os.environ.get("READ_STAGE_COT_MAX_CHARS", "4000"))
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

# ── Completeness critic + per-node drop-trace (Phase 6) ──────────────────────────
#
# The critic is deliberately small: it checks that an anchored entity / named priority
# integration did not disappear purely because the first bounded recall pool missed it.
# It NEVER relaxes the ML, jury-consensus, or verbatim-span gate.  The defaults keep
# this useful on a laptop-scale deployment (one 24-record repair pass at most), rather
# than turning every investigation into an unbounded second retrieval job.
READ_DROP_TRACE        = os.environ.get("READ_DROP_TRACE", "0") not in ("0", "false", "")
DROP_TRACE_MAX_ROWS    = int(os.environ.get("READ_DROP_TRACE_MAX", "400"))
READ_CRITIC            = os.environ.get("READ_CRITIC", "1") not in ("0", "false", "")
CRITIC_MAX_ROUNDS      = int(os.environ.get("READ_CRITIC_MAX_ROUNDS", "1"))
CRITIC_STOP_DRY_ROUNDS = int(os.environ.get("READ_CRITIC_STOP_DRY_ROUNDS", "2"))
CRITIC_GAP_PULL_K      = int(os.environ.get("READ_CRITIC_GAP_PULL_K", "8"))
CRITIC_MAX_CANDIDATES  = int(os.environ.get("READ_CRITIC_MAX_CANDIDATES", "24"))

# ── Evidence Analyst tool belt (Phase 1) — all caps env-tunable, receipts report any cap ──
EVIDENCE_SCAN_CAP = int(os.environ.get("READ_EVIDENCE_SCAN_CAP", "20000"))          # residual row-side eval bound
EVIDENCE_SAMPLE_N = int(os.environ.get("READ_EVIDENCE_SAMPLE_N", "5"))              # schema-discovery sample size
EVIDENCE_BREAKDOWN_TOP = int(os.environ.get("READ_EVIDENCE_BREAKDOWN_TOP", "12"))   # GROUP-BY top-N (+other reported)
EVIDENCE_CLASSIFY_TOP = int(os.environ.get("READ_EVIDENCE_CLASSIFY_TOP", "500"))    # classify_events distinct-value cap; tail flagged `truncated` in the receipt
EVIDENCE_INDEX_SAMPLE_N = int(os.environ.get("READ_EVIDENCE_INDEX_SAMPLE_N", "8"))  # FieldIndex rows per (integ, stream)
EVIDENCE_MAX_IDS_IN = int(os.environ.get("READ_EVIDENCE_MAX_IDS_IN", "800"))        # signal_id IN [...] bound

# FieldIndex DISK cache — the build is one unindexed `WHERE integration=:i AND stream=:s`
# scan PER (integration, stream) pair (77 pairs here), MEASURED at 84-233s cold, and it was
# memoised only in a module global — so every fresh process (the investigation subprocess,
# the kg_worker, every CLI tool) paid the full cost again. Persisted to disk keyed by the
# resolved database name + the corpus signature, exactly like kgstore's ANN index and
# brain/embed_cache. Same computation, same values — only WHEN and WHERE it is stored.
EVIDENCE_INDEX_CACHE = os.environ.get("READ_EVIDENCE_INDEX_CACHE", "1") not in ("0", "false", "")
EVIDENCE_INDEX_CACHE_DIR = os.environ.get(
    "READ_EVIDENCE_INDEX_CACHE_DIR", os.path.expanduser("~/.cache/atmos_kg/fieldindex"))

# ── Phase 2: measure-then-write + agent belt (flag-gated) ──
EVIDENCE_AGENT = os.environ.get("READ_EVIDENCE_AGENT", "1") == "1"      # post-R8 measured M-lines
MEASURE_WINDOW_PAD_H = float(os.environ.get("READ_MEASURE_WINDOW_PAD_H", "24"))
MEASURE_WINDOW_SPAN_D = float(os.environ.get("READ_MEASURE_WINDOW_SPAN_D", "14"))
MEASURE_MAX_INTEGRATIONS = int(os.environ.get("READ_MEASURE_MAX_INTEGRATIONS", "6"))

# ── R-Metric: tracking-metric (North-Star) derivation sidecar (additive; post-answer) ──
# Runs AFTER em.answer_ready — derives ONE grounded North-Star metric for the diagnosed
# problem (full math + the value computed at investigation time = the Measure baseline).
# Reads only frozen outputs + live evidence_tools; touches no R0-R11 stage; cached on
# (query, KG-sig, root_cause) so the same investigation yields the same metric.
METRIC_DERIVE   = os.environ.get("READ_METRIC_DERIVE", "1") not in ("0", "false", "")   # master on/off
METRIC_MODEL    = os.environ.get("READ_METRIC_MODEL", GPTOSS_MODEL)                     # the menu-locked picker
METRIC_CACHE    = os.environ.get("READ_METRIC_CACHE", "1") not in ("0", "false", "")    # same investigation → same metric
METRIC_LLM_TIMEOUT      = float(os.environ.get("READ_METRIC_LLM_TIMEOUT", "30"))        # picker wall-clock
METRIC_MAX_TOKENS       = int(os.environ.get("READ_METRIC_MAX_TOKENS", "8000"))         # gpt-oss reasoning+answer (floored by GPTOSS_MIN_OUTPUT_TOKENS)
METRIC_REASONING_EFFORT = os.environ.get("READ_METRIC_REASONING_EFFORT", "low")         # cheap pick — the grounding lock does the rigor
METRIC_MIN_SAMPLE       = int(os.environ.get("READ_METRIC_MIN_SAMPLE", "10"))           # denom/count N floor for confidence≥medium → 'suitable'

# ── R-Metric SET: derive a north-star MAIN + 2 SUPPORTING (internal, menu-locked) + 1 EXTERNAL
# (web/scrape) metric from the SAME grounded menu in one investigation. Additive + backward
# compatible: METRIC_SET_ENABLE=0 → byte-identical single-metric behavior (the top-level
# `tracking_metric` stays the northstar; the set nests in `tracking_metric.metric_set`). The
# external metric is computed IN-PROCESS by the server (the investigation subprocess can't see
# the process-global scrape corpus) — grounded to real scraped items, honest 'awaiting' when none. ──
METRIC_SET_ENABLE        = os.environ.get("READ_METRIC_SET_ENABLE", "1") not in ("0", "false", "")   # master on/off for the 4-metric set
METRIC_SUPPORTING_COUNT  = int(os.environ.get("READ_METRIC_SUPPORTING_COUNT", "2"))                   # # of internal supporting metrics
METRIC_SET_MAX_TOKENS    = int(os.environ.get("READ_METRIC_SET_MAX_TOKENS", "12000"))                 # 3-spec pick budget (northstar + supporting)
METRIC_EXTERNAL_ENABLE   = os.environ.get("READ_METRIC_EXTERNAL_ENABLE", "1") not in ("0", "false", "")  # derive the external-data metric slot
METRIC_EXTERNAL_SOURCE   = os.environ.get("READ_METRIC_EXTERNAL_SOURCE", "scrape")                    # scrape | none (web reserved)
METRIC_EXTERNAL_WINDOW_D = float(os.environ.get("READ_METRIC_EXTERNAL_WINDOW_D", "7"))                # external reading window span (days) → "this week"
# The record-VOLUME fallback North-Star (metric._volume_fallback_metric) probes candidate problem
# keywords against signal_clean to find one that actually matches. Each probe is a full server-side
# count (MEASURED at seconds on a real corpus), so both the probe COUNT and the wall clock are bounded;
# exhausting either falls through to a single unfiltered count of the investigation's own frame.
METRIC_VOLUME_PROBES     = int(os.environ.get("READ_METRIC_VOLUME_PROBES", "3"))                      # max keyword probes
METRIC_VOLUME_PROBE_SEC  = float(os.environ.get("READ_METRIC_VOLUME_PROBE_SEC", "45"))                # max seconds spent probing
# The before/after DELTA costs a SECOND full menu enumeration (measured ~16s at 4 integrations, more
# at the MEASURE_MAX_INTEGRATIONS cap) purely to annotate each metric with how it moved. It is the
# most expensive OPTIONAL part of a derivation, so it is budget-aware: `derive_metric_set` skips it
# when the caller's deadline is close, rather than letting a cosmetic delta cost the whole metric set
# (the failure mode that left initiatives with nothing to lock). `_apply_delta` is a no-op without it.
METRIC_DELTA_ENABLE      = os.environ.get("READ_METRIC_DELTA_ENABLE", "1") not in ("0", "false", "")
METRIC_DELTA_MIN_SEC     = float(os.environ.get("READ_METRIC_DELTA_MIN_SEC", "35"))                   # runway the delta needs

# ── Phase 4: legacy event-scan scale guard ──
EVENTS_LEGACY = os.environ.get("READ_EVENTS_LEGACY", "1") == "1"
EVENTS_INTELLIGENT = os.environ.get("READ_EVENTS_INTELLIGENT", "1") == "1"   # graph-grounded event retrieval (primary)
READ_EVENT_TOPIC_MIN = int(os.environ.get("READ_EVENT_TOPIC_MIN", "3"))            # min events for a topic to be selectable
READ_EVENT_AGG_MAX = int(os.environ.get("READ_EVENT_AGG_MAX", "20000"))    # in-memory aggregation bound (scale guard); above this the DB measure pass carries exact numbers
# LLM topic-pick timeout. MUST fit the token budget the same call is given
# (EVENT_TOPIC_SELECT_MAX_TOKENS below): 25s was sized when the pick ran on a non-reasoning model
# with max_tokens=400. On Fireworks/DeepSeek the model spends most of its budget THINKING, so a
# 25s clock cut every call mid-thought — each then fell through the whole model chain and one
# scan cost 192s. The two numbers must agree or the call cannot succeed at any price. The K
# samples run CONCURRENTLY, so this is wall-clock once, not K times.
READ_EVENT_TOPIC_SELECT_TIMEOUT = int(os.environ.get("READ_EVENT_TOPIC_SELECT_TIMEOUT", "60"))
# Token budget for that same pick. Floors the old hardcoded 400 (which truncated the model
# mid-reasoning on Fireworks, so it never emitted the JSON — see brain/read/events.py). The
# ANSWER is a few tokens of JSON; this only buys room to think.
EVENT_TOPIC_SELECT_MAX_TOKENS = int(os.environ.get("READ_EVENT_TOPIC_SELECT_MAX_TOKENS", "4000"))
READ_EVENT_TOPIC_SAMPLES = int(os.environ.get("READ_EVENT_TOPIC_SAMPLES", "3"))  # K-sample union of the funnel-topic pick (consistency: hosted gpt-oss is non-deterministic; the union is stable + complete so the scope doesn't swing run-to-run)
READ_EVENT_TOPIC_CACHE = os.environ.get("READ_EVENT_TOPIC_CACHE", "1") not in ("0", "false", "")  # cache the topic union on (query, KG) so the SAME question returns the IDENTICAL event scope every run
READ_EVENT_ENTITY_HUB_MAX = int(os.environ.get("READ_EVENT_ENTITY_HUB_MAX", "400"))  # skip hub entities in event traversal                       # bulk R5.5 scan on/off
EVENTS_LEGACY_MAX_ROWS = int(os.environ.get("READ_EVENTS_LEGACY_MAX_ROWS", "50000"))   # auto-skip above this
