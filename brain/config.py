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
