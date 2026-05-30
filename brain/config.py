"""Configuration for the write-path brain. Values come from the project .env
(same vars server.py uses) with safe local defaults."""
import os
from pathlib import Path

from dotenv import load_dotenv

# brain/ lives one level under the project root, where .env sits.
ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

# ── ArcadeDB ─────────────────────────────────────────────────────────────────
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("ARCADEDB_DATABASE", "atmos")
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

SEMANTIC_THRESHOLD = 0.85   # cosine ≥ this -> semantic duplicate
HNSW_M = 16
HNSW_EF_CONSTRUCTION = 200
