"""Config for the ingestion half — env-based, self-contained.

Mirrors `brain/config.py`'s ArcadeDB settings (same `.env`, same vars) but NEVER imports
`brain/`: ingestion and reasoning meet only at the `integration_raw` table. Like the brain,
we target `BRAIN_DB` (default `atmos_kg`) — NOT `ARCADEDB_DATABASE`, which `.env` pins to the
live `atmos` for the chat server. Ingestion writes the SAME db the brain reads.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

# ── ArcadeDB ─────────────────────────────────────────────────────────────────
ARCADE_URL = os.environ.get("ARCADEDB_URL", "http://localhost:2480").rstrip("/")
ARCADE_DB = os.environ.get("BRAIN_DB", "atmos_kg")
ARCADE_AUTH = (
    os.environ.get("ARCADEDB_USER", "root"),
    os.environ.get("ARCADEDB_PASSWORD", "playwithdata"),
)
HTTP_TIMEOUT = 60.0
HTTP_RETRIES = 3          # connection-level retries (not SQL errors)
HTTP_BACKOFF = 0.5        # seconds, doubled each retry

# ── Ingestion knobs ──────────────────────────────────────────────────────────
WRITE_BATCH = int(os.environ.get("INGEST_WRITE_BATCH", "200"))      # arcade BatchWriter size
DEST_BATCH = int(os.environ.get("INGEST_DEST_BATCH", "100"))        # dlt custom-destination batch_size
# First-sync (no stored cursor) far-past sentinels per cursor kind.
INITIAL_CURSOR_ISO = os.environ.get("INGEST_INITIAL_CURSOR_ISO", "2020-01-01T00:00:00Z")
INITIAL_CURSOR_EPOCH = os.environ.get("INGEST_INITIAL_CURSOR_EPOCH", "0")
# Date-window backfill (amplitude/mixpanel export APIs).
BACKFILL_WINDOW_HOURS = int(os.environ.get("INGEST_BACKFILL_WINDOW_HOURS", "1"))
# Ingestion sets this initial lifecycle marker on a brand-new raw row; the brain's dedup
# cascade advances it. Ingestion MUST NOT overwrite a brain-set status (see engine handshake).
PIPELINE_STATUS_NEW = os.environ.get("INGEST_PIPELINE_STATUS_NEW", "raw")
