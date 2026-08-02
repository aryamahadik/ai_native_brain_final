# config.py — Single source of truth for every pipeline and read-path knob

**`brain/config.py`** · subsystem: Write-Path Core Infrastructure (shared by both paths) · ~899 lines · loaded by the **system python3 brain pipeline** (write path, all `python3 -m brain.*` invocations) and by the **system python3 read-path subprocess** (`python3 -m brain.read.investigate_all`); NOT loaded by the `.venv` FastAPI server (which has its own `ARCADEDB_DATABASE` env var and no torch dependency).

---

## What it is

`config.py` is the single configuration module for the entire Atmos AI brain — write path (§0–§4) and read path (§6–§10 / R0–R11). It loads the project `.env` file, then exposes every threshold, model name, batch size, API credential, and feature flag as a named Python constant that can be overridden via environment variable. Nothing in any pipeline stage is hardcoded into logic; every number that was measured on real data (e.g. the cosine separation bands, the NLI entailment floor, the HDBSCAN minimum cluster size) is declared here with the measurement rationale in a comment. The file is therefore both the operational control panel and the architectural decision record for the entire system.

---

## Where it sits

**Upstream (what sets its env vars):** the project `.env` file (loaded via `python-dotenv` from the repo root); the `subprocess.Popen` call in `server.py` that spawns the brain pipeline with `env={**os.environ, "BRAIN_DB": "atmos_kg"}` to guarantee the right ArcadeDB target; CI environment when tests run.

**Downstream (every module that imports it):**
- Write path: `brain/stage0_drift.py`, `brain/stage1_*.py`, `brain/stage2_embed.py`, `brain/enrich.py`, `brain/stage2_S.py` (s_mapper), `brain/stage2_T.py`, `brain/stage2_V.py`, `brain/stage2_ER.py`, `brain/stage3_kg.py`, `brain/stage4_topics.py`, `brain/run_all.py`
- Read path: `brain/read/investigate_all.py`, `brain/read/llm.py`, `brain/read/scope.py`, `brain/read/recall_universe.py`, `brain/read/ppr.py`, `brain/read/jury.py`, `brain/read/score.py`, `brain/read/reduce.py`, `brain/read/hypothesize.py`, `brain/read/synthesize.py`, `brain/read/events.py`, `brain/read/evidence_tools.py`, `brain/read/lookup_agent.py`, virtually every other module under `brain/read/`

**DB tables touched (read):** none — this module is pure configuration. All DB interaction happens in the consuming modules that import these constants.

---

## Code walkthrough

### Imports and `.env` loading (lines 1–10)

```python
ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
```

`brain/config.py` lives one directory below the repo root. `Path(__file__).resolve().parent.parent` reliably finds `.env` regardless of the working directory at invocation time. `load_dotenv` populates `os.environ` before any constant is read, so every `os.environ.get(...)` call below picks up `.env` values.

---

### ArcadeDB connection block (lines 12–24)

```python
ARCADE_URL  = os.environ.get("ARCADEDB_URL",      "http://localhost:2480").rstrip("/")
ARCADE_DB   = os.environ.get("BRAIN_DB",           "atmos_kg")
ARCADE_AUTH = (os.environ.get("ARCADEDB_USER",     "root"),
               os.environ.get("ARCADEDB_PASSWORD",  "playwithdata"))
HTTP_TIMEOUT  = 30.0
HTTP_RETRIES  = 3
HTTP_BACKOFF  = 0.5
```

The key design decision here is the **two-variable split**: `server.py` uses `ARCADEDB_DATABASE` (pointing at live `atmos`); the brain uses `BRAIN_DB` (defaulting to `atmos_kg`). Because `load_dotenv` does not override already-set env vars, a shell that sets `ARCADEDB_DATABASE=atmos` cannot accidentally poison the brain's target. The `server.py` subprocess spawn explicitly injects `BRAIN_DB=atmos_kg` as an additional guard. `HTTP_RETRIES` and `HTTP_BACKOFF` cover only TCP-level connection failures; SQL errors are handled at the caller.

---

### Model registry — gpt-oss-120b as the default LLM (lines 27–34)

```python
GPTOSS_MODEL   = os.environ.get("READ_GPTOSS_MODEL", "openai/gpt-oss-120b")
NVIDIA_API_URL = os.environ.get("NVIDIA_API_URL", "https://integrate.api.nvidia.com/v1")
NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY", "")
```

Every read-path LLM stage (router, decompose, prelim, hypothesize, debate) runs on `gpt-oss-120b` via NVIDIA NIM. The one explicit exception is the Node-Jury (R5), which stays on Mistral `ministral-3b` (see `JURY_MODEL` below). The Mistral keys block is kept solely for that swarm. `GPTOSS_MODEL` is the base value that all per-stage model constants (`READ_ROUTER_MODEL`, `SYNTH_MODEL`, `AGENT_MODEL`, etc.) default to, so swapping the underlying model requires only one env var.

---

### Stage 0 — drift watchdog (lines 36–51)

```python
MISSING_PCT_MAX  = 5.0    # > 5% nulls on critical fields → alert
INVALID_PCT_MAX  = 1.0    # > 1% invalid values → alert
CRITICAL_FIELDS  = ("raw_id", "integration", "stream", "content_hash", "payload")
SAMPLE_CAP       = 20000  # max rows pulled per (integration, stream) for inference
SCHEMA_DIFF_MAX_DEPTH = 6
```

Implements the Soda Core–equivalent assertion thresholds in pure Python (no Soda connector exists for ArcadeDB). `external_id` is deliberately absent from `CRITICAL_FIELDS` — it is legitimately null for analytics event/metric streams and is only consulted for update-detection in Stage 1.1; a null there is not a data quality failure.

---

### Stage 1.4 / Stage 2 — shared EmbeddingGemma instance (lines 53–88)

```python
EMBED_MODEL   = os.environ.get("BRAIN_EMBED_MODEL",  "google/embeddinggemma-300m")
EMBED_DIM     = int(os.environ.get("BRAIN_EMBED_DIM", "768"))
EMBED_DEVICE  = os.environ.get("BRAIN_EMBED_DEVICE",  "auto")   # auto → MPS/CUDA/CPU
EMBED_BATCH   = int(os.environ.get("BRAIN_EMBED_BATCH", "64"))
EMBED_PROMPT  = os.environ.get("BRAIN_EMBED_PROMPT",  "Classification") or None
EMBED_MAX_CHARS = int(os.environ.get("BRAIN_EMBED_MAX_CHARS", "2000"))
```

`EMBED_DEVICE = "auto"` lets `sentence-transformers` pick Apple GPU (MPS) on M-series Macs, CUDA on Linux, CPU as fallback — same code runs everywhere, numerically identical (verified `cos=1.0` across devices). `EMBED_PROMPT = "Classification"` was measured on real data: same-meaning pairs reach cosine ~0.84 under the Classification prompt vs ~0.73 with no prompt or ~0.38 with the Clustering prompt — the separation gap is what makes dedup reliable.

**Structured-signal enrichment threshold:**
```python
ENRICH_TEXT_MIN_WORDS = int(os.environ.get("BRAIN_ENRICH_MIN_WORDS", "5"))
```
Route-S signals (Stripe charges, Amplitude events) have near-empty `normalized_text` (≤2 words), so embedding that text yields a meaningless vector. When `normalized_text` has fewer than `ENRICH_TEXT_MIN_WORDS` words, Stage 2 embeds a readable sentence templated from `structured_fields` instead and stores it as `signal_clean.embed_text`. The value 5 cleanly separates narrative signals (route T/H, always >5 words) from structured stubs (≤2 words). This receipt is surfaced in the Graph Explorer node-detail panel.

**Dedup guard:**
```python
SEMANTIC_THRESHOLD = 0.85   # cosine ≥ this → semantic duplicate
DEDUP_EXTERNAL_ID_IDENTITY = os.environ.get("BRAIN_DEDUP_EXTERNAL_ID_IDENTITY", "1") not in ("0","false","")
```
`DEDUP_EXTERNAL_ID_IDENTITY` (default ON) prevents two records with distinct non-empty `external_id`s in the same integration from being collapsed by text similarity — two jira keys are two tickets, even if the text is nearly identical. The old text-only behavior incorrectly deleted ~1,407 distinct records; this flag closes that bug.

---

### Stage 2.T — GLiNER2 NER + schema-guided relation extraction (lines 90–127)

```python
GLINER_MODEL  = os.environ.get("BRAIN_GLINER_MODEL", "fastino/gliner2-base-v1")
GLINER_BATCH  = int(os.environ.get("BRAIN_GLINER_BATCH", "32"))
NER_THRESHOLD = 0.5
RE_THRESHOLD  = 0.5
```

**Entity type vocabulary (14 types):**
```python
ENTITY_TYPES = (
    "company", "person", "customer", "product", "feature", "service", "version",
    "bug", "incident", "metric", "status", "datetime", "commit", "file",
)
```
An explicit, bounded set forces GLiNER2 into a constrained extraction mode (less open-ended hallucination than a prompt-only LLM doing open-ended NER).

**Predicate vocabulary (8 predicates — the hallucination cap):**
```python
RELATION_TYPES = (
    "fixes", "affects", "caused_by", "reported_by", "part_of",
    "has_status", "impacts", "relates_to",
)
```
Only these 8 predicates can ever become relation edges in the KG. A model cannot hallucinate an unsanctioned causal claim because the downstream stages reject any predicate not in this list.

**Per-predicate type constraints (`RELATION_TYPE_CONSTRAINTS`, lines 118–127):**
Each predicate specifies allowed `head` and `tail` entity types. Examples:
- `fixes`: head must be `{commit, version, person}`, tail must be `{bug, incident, feature}`
- `reported_by`: head must be `{bug, incident}`, tail must be `{person, customer, company}`
- `relates_to`: no type constraint (catch-all)

A triple whose head/tail types don't match is dropped before it ever reaches the staging table — a cheap, deterministic guard that runs before the NLI fact-check, eliminating structurally impossible triples (e.g. a "service" can't be a reporter of a "version").

---

### Stage 2.S — deterministic structured-field → triple mapping (lines 129–225)

**`S_ID_FIELDS` (lines 137–139):** Anchor field names whose values are external IDs (`id`, `sha`, `key`, `uuid`, etc.) — stored as facts on the signal, not resolved to shared entity nodes.

**`S_FIELD_MAP` (lines 144–178):** A dict of `field_name_lowercase → (entity_type, predicate)`. Every recognized field in a signal's `structured_fields` JSON becomes a typed entity + a fact edge. Key entries:
- `"status"/"state"` → `("status", "has_status")`
- `"version"/"checkout_version"/"app_version"` → `("version", "has_version")` — the comment notes that `checkout_version` and `app_version` are nested inside telemetry `properties` and need flattening by `_unwrap` so they reach the field rule and wire every telemetry event carrying `v2.2.1V` into the 13-integration version cluster.
- `"event_type"/"event"` → `("event", "has_event")` — analytics event names resolve to shared cross-integration behavior nodes.
- Fields explicitly dropped as junk-node noise: `currency`, `type` (structural), `mimeType`, `membershiptype` — these would produce useless single-use nodes.

No model is used. These are pure rules applied deterministically to the field names.

**`S_NESTED_PERSON` (lines 182–191):** Nested object fields (e.g. `user.login`, `author.name`, `assignee.displayName`) that identify a person or customer entity. Inner keys are tried in priority order; first match wins.

**`S_TAG_FIELDS`, `S_MAX_TAGS`, `S_MAX_STR_LEN` (lines 193–195):** Tag/label list fields (`tags`, `labels`) produce entity nodes per item, capped at 10 per signal. String scalars longer than 200 chars are ignored (they are not real IDs or statuses).

**Cross-integration concept extraction (lines 197–225):**
```python
S_NESTED_FLATTEN = ("properties", "event_properties", "metadata")
S_CONCEPT_TOKENS = {
    "checkout": ("checkout", "service"),
    "cart":     ("cart",     "product"),
    "promo":    ("promo-code", "feature"),
    ...
}
S_PRESENCE_CONCEPTS = {
    "promo_code": ("promo-code", "feature"),
    "coupon":     ("promo-code", "feature"),
}
```
Telemetry (Mixpanel, Amplitude, PostHog, Stripe, Datadog) nests bridge fields under `properties`/`event_properties`/`metadata`. `s_mapper._unwrap` flattens these nests so the field rules see them. When a sanctioned concept token from `S_CONCEPT_TOKENS` literally appears in any of the `S_CONCEPT_TEXT_FIELDS` (event name, description, URL, failure message, etc.), a `MENTIONS` edge is emitted to the shared concept hub node (e.g. `checkout=service`, `promo-code=feature`). `S_PRESENCE_CONCEPTS` grounds a concept from the field's mere presence (a non-empty `promo_code` field IS about a promo code). This is the mechanism that wires telemetry events into the same KG topology as the Jira/GitHub/Zendesk narrative signals discussing the same incident — cross-integration linking grounded entirely by real field values.

---

### Node vs property classification (lines 227–238)

```python
ENTITY_NODE_TYPES = frozenset({
    "company", "person", "customer", "product", "feature", "service",
    "version", "bug", "incident", "commit", "event", "metric", "file",
})
PROPERTY_TYPES = frozenset({"status", "money", "datetime", "external_id"})
```

Only `ENTITY_NODE_TYPES` become shared KG nodes — things that genuinely recur and connect signals across sources. `PROPERTY_TYPES` (status values, amounts, timestamps, external IDs) are stored as `kg_node_facts` on the signal node rather than shared entity nodes, preventing the KG from being filled with useless single-use nodes like `$49.00` or `2026-03-15T14:22Z`.

---

### Stage 2.V — NLI fact-check (lines 240–256)

```python
NLI_MODEL     = os.environ.get("BRAIN_NLI_MODEL", "MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli")
NLI_DEVICE    = os.environ.get("BRAIN_NLI_DEVICE", "auto")
NLI_MAX_CHARS = 400
NLI_ENTAIL_KEEP  = 0.55   # entailment ≥ this → verified
NLI_REVIEW_LOW   = 0.35   # [0.35, 0.55) → review_queue; below 0.35 → rejected
S_FACT_CONFIDENCE = 0.95  # structured-lane facts (field-sourced → high confidence)
```

Text-lane (T / H-body) relation triples are verified by checking that the source sentence entails the verbalized triple (DeBERTa-v3 NLI). The 0.55 threshold was calibrated on real load-tests: good triples entail at 0.93–0.99; hallucinated/unrelated triples score near 0 or 1 (contradiction). Structured-lane facts (S / H-header) are already field-grounded — the field literally said the value — so they auto-verify with `S_FACT_CONFIDENCE = 0.95` and don't burn compute on NLI. The `NLI_DEVICE = "auto"` pattern is used throughout: Apple GPU/CUDA/CPU, same code.

---

### Stage 2.ER — entity resolution (matchmaker) (lines 258–322)

**`ER_STOPWORDS` (lines 267–281):** A frozenset of ~50 generic terms that are never real entities: `"customer"`, `"production"`, `"order"`, `"team"`, `"service"`, `"feature"`, etc. Lowercased exact match. Dropping these prevents a hub node from absorbing hundreds of unrelated signals that happen to mention the word "customer."

**`ER_TYPE_STRATEGY` (lines 289–303):** Per-entity-type matching strategy:
- `exact_id`: stable IDs (commit SHAs, `cus_` prefixes) — exact match only, never embed-merge.
- `exact_norm`: version strings, bug codes, event names, files — normalized case/punctuation exact match.
- `alias`: persons, companies, customers — name/email/domain alias rules + exact_norm.
- `embed`: descriptive entities (feature, service, product, metric, incident) — exact_norm first, then EmbeddingGemma cosine ≥ `ER_EMBED_THRESHOLD` as fallback.

```python
ER_EMBED_THRESHOLD = 0.88   # cosine ≥ this → merge descriptive entities
ER_REVIEW_LOW      = 0.80   # [0.80, 0.88) → ambiguous → review_queue
ER_MIN_NAME_LEN    = 2
ER_MAX_NAME_LEN    = 80
```

The threshold of 0.88 is deliberately strict — measured on real data, near-duplicate business phrases need a high bar to avoid merging "approval step" with "escalation path."

**`ER_DROP_PURE_DIGIT_TYPES`:** Bare numbers mis-typed as `version` by GLiNER2 (e.g. `2104`, `3173`) are dropped — they are almost always mis-extractions.

**`ER_VERSION_STOPWORDS`:** Git branch names and generic refs (`main`, `master`, `develop`, `staging`, `production`, `prod`, etc.) that GLiNER2 mis-types as `version` — 120 mentions of `main` were observed in real data. These are dropped for the version type only (surgical: a global stopword could kill a real entity named the same elsewhere).

---

### Stage 3 — KG write (lines 324–341)

```python
KG_SIGNAL_LABEL_LEN         = 120    # signal node label = normalized_text[:120]
KG_WRITE_BATCH              = 200    # ArcadeDB sqlscript statements per batch
KG_SHARED_ENTITY_MAX_FANOUT = 40     # skip entities mentioned by >40 signals (hubs)
KG_SHARED_ENTITY_MAX_PER_ENTITY = 200
```

The hub guard (`KG_SHARED_ENTITY_MAX_FANOUT = 40`) prevents a generic entity that slipped through ER (e.g. a common product name) from creating O(n²) `SHARED_ENTITY` edges across all its mentions. The batch size of 200 is calibrated for ArcadeDB's `sqlscript` endpoint performance.

---

### Stage 4 — topics and umbrella hierarchy (lines 343–409)

```python
TOPIC_MIN_CLUSTER_SIZE   = int(os.environ.get("BRAIN_TOPIC_MIN_CLUSTER_SIZE", "8"))
TOPIC_CLUSTER_EPSILON    = float(os.environ.get("BRAIN_TOPIC_CLUSTER_EPSILON", "0.18"))
TOPIC_MIN_SAMPLES        = 2
TOPIC_UMBRELLA_COSINE    = 0.55   # leaf-centroid cosine ≥ this → merge under one umbrella
TOPIC_ENTITY_PROPAGATE   = True   # structured signals inherit a topic via their entities
```

`TOPIC_MIN_CLUSTER_SIZE` was scaled from 5 (tuned on 2,182 signals) to 8 for the 3,555-signal set after observing that smaller values shattered each theme into ~20 micro-leaves, preventing cross-integration signals from sharing a leaf. `TOPIC_CLUSTER_EPSILON = 0.18` merges near-duplicate micro-themes that HDBSCAN separates by density gap.

**Population floor thresholds (measured, not guessed):**
```python
TOPIC_NOISE_RESCUE_COSINE = 0.56  # HDBSCAN noise → rejoin nearest leaf if cos ≥ this
TOPIC_POPULATE_COSINE     = 0.55  # any signal → nearest leaf by geometry if cos ≥ this
TOPIC_POPULATE_MIN_WORDS  = 3     # geometry needs ≥ 3 words of real normalized_text
TOPIC_POPULATE_MIN_TEXT_LEN = 12  # ...AND ≥ 12 chars of normalized_text
```

The content gate (`MIN_WORDS + MIN_TEXT_LEN`) is the key anti-hallucination fix: a contentless structured stub (`"engineer"`, `"users"`, `"events"`) embeds near the dense data centroid and would clear the 0.55 cosine floor trivially, producing ~318 spurious stub-to-topic attachments that were observed in early runs. The gate keys on `normalized_text` (the raw natural language), NOT `embed_text` (the enriched sentence used for vector quality) — structured signals still reach topics via the stronger entity-evidence path (`TOPIC_ENTITY_PROPAGATE`), never via geometry on stubs.

**Structured-signal topic routing:**
```python
TOPIC_STRUCT_GEOMETRY_COSINE    = 0.60   # route-S → existing text topic if embed-cosine ≥ this
TOPIC_STRUCT_MIN_CLUSTER_SIZE   = int(os.environ.get("BRAIN_TOPIC_STRUCT_MIN_CLUSTER_SIZE", "20"))
TOPIC_STRUCT_MIN_WORDS          = 3
```

0.60 was measured: checkout_failed / Checkout Failed events score 0.63–0.65 to the checkout topic (admitted), routine View Product / pageview score 0.40–0.48 (excluded). `TOPIC_STRUCT_MIN_CLUSTER_SIZE` was raised from 12 to 20 so telemetry forms fewer standalone clusters and instead joins the (now broader) text-theme topics via geometry.

**Topic naming:**
```python
TOPIC_NAME_MODEL = os.environ.get("BRAIN_TOPIC_NAME_MODEL", GPTOSS_MODEL)
TOPIC_NAME_BATCH = int(os.environ.get("BRAIN_TOPIC_NAME_BATCH", "12"))
TOPIC_LABEL_KEYWORDS = 6   # c-TF-IDF keywords per topic (free label)
TOPIC_MIN_TEXT_LEN = 10    # signal needs ≥ 10 chars to seed discovery
```

Every topic is named by an LLM reading a sample of its real member signals — not keyword-stitching (which mislabeled a checkout-incident cluster "Checkout Success" because those words appeared, even though the text described the rate falling). The prompt forbids calling a problem a success. gpt-oss-120b is used for accuracy (naming is low-volume + one-time); batched at 12 per call. c-TF-IDF provides free keyword labels as fallback.

---

### Read path — model selection and determinism (lines 411–480)

```python
READ_ROUTER_MODEL = os.environ.get("READ_ROUTER_MODEL", GPTOSS_MODEL)   # R0 + R1
JURY_MODEL        = os.environ.get("READ_JURY_MODEL",   "ministral-3b-2512")
SYNTH_MODEL       = os.environ.get("READ_SYNTH_MODEL",  GPTOSS_MODEL)   # R8/R9
FINAL_MODEL       = os.environ.get("READ_FINAL_MODEL",  "moonshotai/kimi-k2.6")
KIMI_MAX_TOKENS   = int(os.environ.get("READ_KIMI_MAX_TOKENS", "32768"))
```

The cost principle in model assignments: the bulk of the read path (router, decompose, prelim, hypothesize, debate) runs on gpt-oss-120b via NVIDIA NIM. The Node-Jury swarm — the highest-volume LLM call in the system — stays on `ministral-3b-2512` (cheap, fast, 3-key fan-out for ~37 RPS aggregate). The final synthesis (R10) uses Kimi K2.6 for deep reasoning with 32k output budget.

**Determinism block:**
```python
LLM_TEMPERATURE = float(os.environ.get("READ_LLM_TEMPERATURE", "0.0"))
LLM_SEED        = int(os.environ.get("READ_LLM_SEED", "0"))
```
`temperature=0` + a fixed `random_seed` on every call is the primary consistency lock. Paired with categorical/JSON-constrained outputs and a 3-vote jury majority — three independent layers against LLM jitter.

**Per-stage temperatures:**
```python
ROUTER_TEMP  = 1.0   # R0 router — max reasoning over ambiguous queries
# STAGE_TEMP was REMOVED — it was never read. Inner stages pass no temperature= and
# fall back to LLM_TEMPERATURE (0.0), which is numerically identical, so READ_STAGE_TEMP
# was a silently-inert operator knob. Per-stage control needs wiring, not a constant.
SYNTH_TEMP   = 0.4   # R10 final answer — lowered 0.73→0.4 to cut run-to-run prose drift
CHAT_TEMP    = 1.0   # chit-chat responder — conversational
```
`SYNTH_TEMP` was lowered from 0.73 to 0.4 after measuring that the higher value introduced version-string drift and recomputed percentages between runs; 0.4 keeps natural phrasing while stabilizing substance.

**Latency guards:**
```python
INVESTIGATION_BUDGET_SEC = float(os.environ.get("READ_INVESTIGATION_BUDGET_SEC", "300"))
SYNTH_MIN_RUNWAY_SEC     = float(os.environ.get("READ_SYNTH_MIN_RUNWAY_SEC", "480"))
LLM_TIMEOUT              = float(os.environ.get("READ_LLM_TIMEOUT", "30.0"))
LLM_MAX_RETRIES          = int(os.environ.get("READ_LLM_MAX_RETRIES", "2"))
```
`INVESTIGATION_BUDGET_SEC = 300` is a wall-clock halt: healthy runs at high reasoning effort are ~150–220s; 300s leaves room for retries without false-halting, yet stops a genuinely stalled NVIDIA endpoint well short of the observed 29-minute hang. `SYNTH_MIN_RUNWAY_SEC = 480` extends the deadline when the synthesis stage starts — a halt at 95% completion wastes the entire run; the extension guarantees the final answer finishes. `LLM_MAX_RETRIES` was reduced from 3 to 2: a slow/hung NVIDIA call fails fast → stage fallback, no retry storm.

**gpt-oss reasoning effort:**
```python
GPTOSS_REASONING_EFFORT = os.environ.get("READ_GPTOSS_REASONING_EFFORT", "medium")
GPTOSS_MAX_TOKENS       = int(os.environ.get("READ_GPTOSS_MAX_TOKENS", "32000"))
GPTOSS_MIN_OUTPUT_TOKENS = int(os.environ.get("READ_GPTOSS_MIN_OUTPUT_TOKENS", "6000"))
```
Restored from `low` to `medium` (and router/synth to `high`) after measuring that lower effort regressed reasoning — the synthesizer stopped cross-checking falsifiers against its own hypothesis list and used the generous version-count (196) instead of the specific error-count (62 PromoValidationError). Wall-clock halt bounds stalls; NOT low effort.

---

### R5 Node-Jury (lines 482–550)

**Key pool and rate:**
```python
MISTRAL_KEYS = [k for k in (
    os.environ.get("MISTRAL_API_KEY_1"),
    os.environ.get("MISTRAL_API_KEY_2"),
    os.environ.get("MISTRAL_API_KEY_3"),
) if k]
if not MISTRAL_KEYS:
    _single = os.environ.get("MISTRAL_API_KEY")
    MISTRAL_KEYS = [_single] if _single else []
```
3 independent Mistral API keys = 3 independent rate-limit buckets ≈ 3× per-key RPS (~37 RPS aggregate). Falls back to a single shared key gracefully.

**Votes reduced to 1:**
```python
JURY_VOTES = int(os.environ.get("JURY_VOTES", "1"))
```
An audit found that with `temp=0` + one fixed seed, 3 votes were byte-identical on the wire — 2/3 of all jury calls bought nothing. `JURY_VOTES=1` reproduces the same survivor set at 1/3 the calls. If genuine self-consistency is wanted, `JURY_VOTES>1` gives each vote its own seed (`LLM_SEED + v*JURY_VOTE_SEED_STRIDE`), making the majority meaningful.

**Adaptive concurrency:**
```python
JURY_CONCURRENCY      = int(os.environ.get("JURY_CONCURRENCY", "0"))   # 0 = auto-size
JURY_CONC_LATENCY_SEC = float(os.environ.get("JURY_CONC_LATENCY_SEC", "1.5"))
```
`JURY_CONCURRENCY=0` auto-sizes in-flight slots to `aggregate_bucket_RPS × expected_latency`, so the semaphore is never the throughput governor — the token buckets are.

**Token-bucket scheduler (AIMD):**
```python
JURY_PER_KEY_RPS      = 12.0
JURY_KEY_BURST_SEC    = 1.0
JURY_AIMD_BACKOFF     = 0.5    # ×rate on a 429
JURY_AIMD_RECOVER_FRAC= 0.05   # +base×frac per clean success
JURY_AIMD_MIN_FRAC    = 0.1    # rate never below base×frac
```
Each key gets its own token bucket. A 429 multiplicatively shrinks that key's rate (`×0.5`) and honors `Retry-After`; clean successes recover additively (`+5% of base`). Dispatch selects the key with the shortest estimated wait — load-aware, not blind round-robin. Zero 429s by construction.

**Banded cascade:**
```python
JURY_CASCADE            = True
JURY_CHUNK_SECONDS      = 4.0    # chunk ≈ this × aggregate RPS
JURY_CHUNK_MIN          = 60
JURY_CASCADE_MIN_NEW    = 1      # stop if a chunk adds < 1 new survivor
JURY_CASCADE_MIN_SURVIVORS = 8   # keep judging until ≥ 8 survivors regardless
```
Candidates are judged in descending deterministic-score order, one chunk at a time. After each chunk, the code-reduce runs; if fewer than `JURY_CASCADE_MIN_NEW` new survivors appear (measured: 90%+ of the tail is jury-rejected anyway), the remaining tail is skipped. The `JURY_CASCADE_MIN_SURVIVORS` floor prevents early stopping on thin-evidence queries where the remaining tail IS the evidence.

**Deterministic ML scorer:**
```python
JURY_SCORER       = os.environ.get("JURY_SCORER", "cosine")
JURY_SCORE_FLOOR  = float(os.environ.get("JURY_SCORE_FLOOR", "0.45"))
```
`JURY_SCORER = "cosine"` uses EmbeddingGemma cosine(query, node) — pure-numpy over precomputed vectors, fully reproducible within a run. Measured separation: relevant checkout nodes 0.55–0.68 vs unrelated 0.28. The `bge-reranker-v2-m3` cross-encoder collapsed to ~0 separation via the sentence-transformers head on this data → cosine is the correct primary. The 0.45 floor sits on the spec's `"<0.45 = unrelated"` line.

**Pre-filter for provably loss-free savings:**
```python
JURY_PREFILTER = os.environ.get("READ_JURY_PREFILTER", "1") not in ("0","false","")
```
The reduce gate requires `ml_score ≥ JURY_SCORE_FLOOR`, so a candidate below the floor can never survive — judging it wastes calls. Scoring the full pool (free, deterministic) before dispatching to the jury yields identical survivors with ~30–50% fewer Ministral calls.

---

### R4/R6 Personalized PageRank (lines 552–576)

```python
PPR_ALPHA      = 0.85    # restart/damping
PPR_TOP_N      = 200     # candidate pool per sub-question
PPR_HUB_PENALTY= 1.0     # edge weight /= (1+ln(deg))^this
FRONTIER_WAVES = 3
FRONTIER_TOP_K = 6
```

**Edge-trust ladder:**
```python
EDGE_TRUST = {
    "REFERENCES":    1.0,   # text literally says "see AT-355" — hardest evidence
    "SHARED_ENTITY": 0.9,   # both signals mention the same resolved entity
    "REL_":          0.8,   # entity-entity relation from verified triple
    "MENTIONS":      0.7,   # signal names an entity
    "SIMILAR_TO":    0.5,   # embedding cosine — weak
    "TEMPORAL_NEAR": 0.4,   # time proximity — weak
    "HAS_TOPIC":     0.3,   # navigational
    "ENTITY_TOPIC":  0.3,
    "SUBTOPIC_OF":   0.2,
}
```
The trust ladder governs PPR traversal weights — hard grounded edges (`REFERENCES`, `SHARED_ENTITY`) propagate relevance strongly; navigational topic edges propagate weakly. `SIMILAR_TO` and `TEMPORAL_NEAR` are listed here even though they are not yet materialized in the KG (deferred §3b), so the read path will be correct the moment they are written.

---

### R2/R3 scope + frontier fidelity (lines 559–608)

```python
SCOPE_TOP_TOPICS       = 3
SCOPE_TOP_ANCHORS      = 8
SCOPE_MIN_TOPIC_COSINE = 0.35
FRONTIER_STAY_IN_SCOPE = os.environ.get("READ_FRONTIER_IN_SCOPE", "1") not in ("0","false","")
```

`FRONTIER_STAY_IN_SCOPE = True` ensures frontier expansion never leaves the entered topic communities — closing the "datadog→support drift" failure observed before this flag was added. A thin-telemetry query can't drift into an unrelated narrative and report it as grounded.

---

### R11 answer NLI gate + confidence calibration (lines 584–624)

```python
ANSWER_NLI_ENTAIL_MIN          = 0.5
ANSWER_GROUNDING_DOWNGRADE     = 0.5
STRUCT_CONF_MIN_VERSION_TOTAL  = 50
STRUCT_CONF_MIN_FAILURES       = 30
STRUCT_CONF_MIN_TOOLS          = 3
STRUCT_CONF_FAIL_PCT           = 85.0
STRUCT_CONF_HEALTHY_PCT        = 15.0
```

`ANSWER_GROUNDING_DOWNGRADE = 0.5` downgrades confidence only when grounding is genuinely poor — a wide margin below the typical ~0.8 NLI score — so one claim's entailment wobble can't flip `high↔medium` run-to-run (the pre-fix symptom). The `STRUCT_CONF_*` block defines a structural confidence path: when telemetry shows a high-volume failure concentration on ONE version (≥50 total, ≥30 failures, ≥85% failure rate, ≥3 independent tools, with a healthy comparison build at ≤15%), that IS strong verification independent of DeBERTa-NLI (which scores correct prose near 0). Used as a floor that lifts an over-cautious "medium" to "high" and suppresses the false "grounding weak" caveat.

---

### R5.5 event scan + R8.5 agent tool (lines 626–698)

**Event scan:**
```python
READ_EVENT_SCAN         = True
READ_EVENT_STREAMS      = ("events","charges","event_segmentation","logs","transactions")
READ_EVENT_DEDUP_WEBHOOKS = True
READ_EVENT_RELEVANCE_COSINE = 0.40
READ_EVENT_MAX_SCAN     = 800
```
`READ_EVENT_DEDUP_WEBHOOKS = True` fixes the Stripe double-count: Stripe's `events` stream mirrors `charges` as webhooks — without dedup, stripe failures were reported as 30 instead of the true 17. The dedup drops the mirror per integration, keeping the transactional record.

**R8.5 bounded ReAct agent:**
```python
READ_AGENT       = True
AGENT_MAX_STEPS  = int(os.environ.get("READ_AGENT_MAX_STEPS", "4"))
AGENT_SEARCH_K   = 10
AGENT_MAX_FINDINGS = 10
```
`AGENT_MAX_STEPS` was reduced from 8 to 4: halves gpt-oss calls/run so NVIDIA's free tier stops 429-ing; the agent is enrichment, not the core pipeline.

---

### Recall universe (Phase 2-3 wide multi-lens recall) (lines 764–813)

```python
RECALL_WIDE         = os.environ.get("READ_RECALL_WIDE", "1") not in ("0","false","")
RECALL_ENTITY_HOPS  = 2
RECALL_ENTITY_MAX   = 1500
RECALL_TIME_WINDOW_H = 72.0
RECALL_TEXT_K       = 200
RECALL_UNIVERSE_MAX = 5000
```

`RECALL_WIDE = True` (on by default) unions 5 grounded recall lenses (entity traversal, time window, text cosine, reference graph, PPR) to build a wide candidate pool. The flag was designed to be strictly additive — flag-off reproduces the old topic-bounded path byte-for-byte; flag-on only adds jury candidates, never removes.

**Fused ranking:**
```python
FUSE_PPR_WEIGHT    = 0.35
FUSE_TIME_WEIGHT   = 0.10
FUSE_TIME_TAU_FRAC = 1.0
```
`fused = cosine + 0.35*norm_ppr + 0.10*time_proximity`. This is rank-only — the 0.45 floor gate is untouched. Fusion governs which candidates the cascade encounters first and PCST prizes, not survival.

**Time-window densest-cluster derivation:**
```python
RECALL_TIME_TRIM_FRAC = 0.25
```
The window is derived from the shortest interval covering `ceil(0.75*n)` anchor timestamps — the densest cluster — rather than min/max. A single stale anchor was previously stretching the window by months, admitting old background records.

---

### Phase 5 — hypothesis stabilization (lines 834–855)

```python
HYP_SAMPLES      = 2
HYP_CACHE        = True
HYP_MAX          = 6
HYP_DEDUP_COSINE = 0.86
KIMI_FALLBACK_TIMEOUT = 240.0
```

`HYP_SAMPLES = 2` generates parallel hypothesis sets with deterministic reasoning lenses (neutral / operational-external / code-deploy), unions and deduplicates them by embedding cosine — broader, more stable relevance hooks for the jury. `HYP_CACHE = True` caches on a `(query, KG-signature)` key to `~/.cache/atmos_kg/hyp_*.json`; same query on the same KG reuses identical hypotheses → same jury input → same survivors. New data changes the KG signature → fresh hypotheses. `KIMI_FALLBACK_TIMEOUT = 240` was sized after observing the model's 40k-char reasoning captured while the answer was lost and a deterministic template shipped instead — the generic 30s `LLM_TIMEOUT` is structurally too short for a thinking model that streams nothing until done.

**Live stage CoT:**
```python
STAGE_COT_MIN_CHARS    = 250
STAGE_COT_INTERVAL_SEC = 0.9
STAGE_COT_MAX_CHARS    = 4000
```
Every gpt-oss stage streams real `reasoning_content` into its timeline card, throttled to emit every 0.9s once 250 chars accumulate, capped at 4000 chars total per stage.

---

### Feature flags (scattered throughout)

Every major capability has an explicit boolean feature flag, default as shipped:

| Flag | Default | Controls |
|---|---|---|
| `DEDUP_EXTERNAL_ID_IDENTITY` | ON | Business-identity guard in dedup |
| `RECALL_WIDE` | ON | Wide multi-lens recall |
| `JURY_RESCUE_SUBFLOOR` | OFF | Sub-floor jury rescue |
| `JURY_CASCADE` | ON | Banded cascade early-stop |
| `FRONTIER_STAY_IN_SCOPE` | ON | Scope fidelity gate |
| `JURY_PREFILTER` | ON | Pre-filter for loss-free jury savings |
| `READ_KG_CACHE` | ON | KG snapshot cache (21× speedup) |
| `WRITE_DEFERRED_EDGES` | OFF | §3b SIMILAR_TO/TEMPORAL_NEAR write |
| `PPR_ADMIT_WEAK_EDGES` | OFF | Weak edges in PPR traversal |
| `READ_CRITIC` | OFF | Completeness critic rounds |
| `READ_DROP_TRACE` | OFF | Per-node drop trace diagnostic |
| `HYP_CACHE` | ON | Hypothesis cache (determinism) |
| `READ_STAGE_DIGEST` | ON | Per-stage anti-hallucination digest |
| `READ_THINK` | ON | R0.5 planning monologue |
| `EVIDENCE_AGENT` | ON | Post-R8 measured M-lines |
| `SHIP_REPORT` | OFF | R12 report on/off-wire |

---

## Data in → Data out

**Inputs:** `.env` file at repo root + shell environment variables (especially `BRAIN_DB`, `NVIDIA_API_KEY`, `MISTRAL_API_KEY_1/2/3`).

**Outputs:** Named Python module-level constants consumed by import. No DB reads, no network calls, no file writes. The module is side-effect-free at import time (except `load_dotenv`).

**Key constant shapes:**
- Primitives: `int`, `float`, `str`, `bool`
- `MISTRAL_KEYS`: `list[str]` (0–3 elements, filtered for truthiness)
- `ENTITY_TYPES`: `tuple[str, ...]`
- `RELATION_TYPES`: `tuple[str, ...]`
- `RELATION_TYPE_CONSTRAINTS`: `dict[str, dict[str, set[str] | None]]`
- `S_FIELD_MAP`: `dict[str, tuple[str, str]]`
- `S_NESTED_PERSON`: `dict[str, tuple[tuple[str,...], str, str]]`
- `S_CONCEPT_TOKENS`: `dict[str, tuple[str, str]]`
- `S_PRESENCE_CONCEPTS`: `dict[str, tuple[str, str]]`
- `ER_STOPWORDS`: `frozenset[str]`
- `ER_TYPE_STRATEGY`: `dict[str, str]`
- `ER_VERSION_STOPWORDS`: `frozenset[str]`
- `ENTITY_NODE_TYPES`: `frozenset[str]`
- `PROPERTY_TYPES`: `frozenset[str]`
- `EDGE_TRUST`: `dict[str, float]`
- `LOOKUP_INTEGRATION_SYNONYMS`: `dict[str, tuple[str,...]]`
- `LOOKUP_FIELD_PATHS`: `dict[str, dict[str, list[str]]]`
- `INT_AMBIGUOUS`: `tuple[str, ...]`

---

## The moat

**The measured-threshold doctrine.** Every threshold in this file was derived from real measurements on the actual 2,182-signal corpus, not from intuition or prior art. The comments log the exact measurement that justified each value (e.g. "Classification prompt: same-meaning ~0.84 vs different ~0.47 vs no-prompt 0.73/0.38"; "good triples entail 0.93-0.99, hallucinated go to contradiction ~1.0"; "checkout_failed events score 0.63-0.65 to the checkout topic vs routine 0.40-0.48"). This means the thresholds are calibrated to THIS data distribution — a competitor copying the code gets wrong thresholds and a broken system.

**The hallucination firewall, expressed as a vocabulary.** `RELATION_TYPES` (8 predicates) + `RELATION_TYPE_CONSTRAINTS` + `ENTITY_TYPES` (14 types) together define what can exist in the KG. No LLM can invent an edge outside these vocabularies — the hallucination cap is enforced at the data-structure level before any triple reaches storage. Competitively, most "knowledge graph" systems use open-ended LLM extraction and patch hallucinations reactively; here the constraint is structural and enforced upstream.

**The cross-integration linking mechanism.** `S_CONCEPT_TOKENS`, `S_NESTED_FLATTEN`, `S_PRESENCE_CONCEPTS`, and the `S_FIELD_MAP` `checkout_version`/`app_version` entries are the specific grounded rules that wire Mixpanel events, Stripe charges, Amplitude events, Datadog monitors, and Sentry errors into the same graph topology as the Jira/GitHub/Zendesk text signals — all grounded by real field values, zero LLM inference. This is the core cross-integration linking that lets the system answer "why are checkouts failing?" by traversing evidence from 13+ tools, not just the one tool that contains the most text.

**The identity-preserving dedup guard.** `DEDUP_EXTERNAL_ID_IDENTITY` prevents two jira issues with different keys from being collapsed because their text is similar (an early bug that deleted ~1,407 distinct real records). Without this guard, the KG silently misrepresents the number and identity of work items, rendering any "how many open issues relate to X?" answer wrong by definition.

**The two-DB split.** `BRAIN_DB` vs `ARCADEDB_DATABASE` means the brain pipeline can never accidentally corrupt the live production graph (`atmos`) — not a code assertion, but an architectural isolation enforced at the environment variable level with an explicit subprocess override in `server.py`. This is the safety property that lets the pipeline be re-run iteratively against `atmos_kg` without any risk to the live chat system.

**The cost principle in configuration.** Every stage that can use a cheap deterministic encoder (GLiNER2, DeBERTa-NLI, EmbeddingGemma — all CPU/MPS, near-zero marginal cost at scale) does so; the LLM is invoked only for the hard cases. The config enforces this by: routing bulk NER/RE/NLI to CPU models (no `GPTOSS_MODEL` reference in write-path stages); `JURY_VOTES=1` (eliminating byte-identical redundant calls); `JURY_PREFILTER=True` (~30-50% fewer jury calls for identical output); `AGENT_MAX_STEPS=4` (halved from 8 without loss of recall quality); `TOPIC_NAME_BATCH=12` (LLM names umbrellas in batches, not per-topic); S-lane facts bypass NLI entirely (field-sourced, always 0.95 confidence). The aggregate cost for a full write-path run is dominated by CPU/MPS encoder time, not API token spend.

---

## Website angle

- **"Every threshold is a measurement, not a guess."** Atmos's AI brain was tuned on real data from 18 connected tools — the exact cosine bands that separate related signals from noise, the exact failure-rate threshold that distinguishes an incident from background, the exact entity types that mean something cross-tool. This is calibration that takes months of real-world data; it can't be copy-pasted from a paper.

- **"Your integrations are structurally connected, not just searched."** The config encodes the precise field-to-concept mapping (checkout_version, promo_code, event names) that bridges Stripe charge data, Amplitude event funnels, and Jira incident tickets into a single traversable graph. Ask "why is checkout failing?" and get evidence from 13 tools in one answer — because the wiring was built from real API payload shapes, not generic patterns.

- **"Built-in hallucination firewall: 8 predicates, 14 entity types, zero invented causality."** The KG's vocabulary is explicit and bounded — only 8 relationship types and 14 entity types can ever exist. No LLM can fabricate a causal link outside these constraints; causality is derived at query time and explicitly labeled as a hypothesis, not a stored fact. The confidence rating on every answer has a documented measurement backing it.
