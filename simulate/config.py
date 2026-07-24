"""WHOOP simulation — all knobs in one place (deterministic, reproducible).

This package generates a realistic WHOOP company dataset across the 18 SaaS integrations
and loads it into `integration_raw` (pipeline_status='raw') in a target workspace KG DB, so
the AI Brain can process it end-to-end exactly like real synced data.

Design (see the plan): company-first WORLD MODEL → schema-accurate per-stream builders →
three-pool correlation mix (narrative / BAU / noise) → hero storylines with shared cross-tool
identifiers. Structured/event rows are deterministic (0 LLM tokens); only human prose is LLM.
"""
import os

# ── determinism ──────────────────────────────────────────────────────────────────
SEED = int(os.environ.get("SIM_SEED", "20260724"))

# ── target ───────────────────────────────────────────────────────────────────────
# The workspace KG database whose integration_raw we replace (admin@atmosphor.com's workspace).
TARGET_KG_DB = os.environ.get("SIM_TARGET_KG_DB", "ws_atmosphor_kg")
CONFIG_DB = os.environ.get("SIM_CONFIG_DB", "atmos")   # connections/catalog (global) — read-only here

# ── time window (the spine — launches cause spikes) ───────────────────────────────
WINDOW_START = os.environ.get("SIM_WINDOW_START", "2025-01-06")
WINDOW_END = os.environ.get("SIM_WINDOW_END", "2026-07-20")

# ── population sizes ──────────────────────────────────────────────────────────────
N_EMPLOYEES = int(os.environ.get("SIM_EMPLOYEES", "56"))
N_MEMBERS = int(os.environ.get("SIM_MEMBERS", "2600"))   # end-users/customers pool

# ── per-tool TOTAL row targets (Lean tier; floor 200, ceiling ~5k) ────────────────
TOOL_TOTALS = {
    "amplitude": 2000, "mixpanel": 1500, "datadog": 1200, "slack": 1200,
    "posthog": 1000, "stripe": 1000, "github": 800, "sentry": 600,
    "intercom": 650, "zendesk": 600, "jira": 500, "teams": 350,
    "linear": 350, "notion": 300, "gitlab": 250, "confluence": 250,
    "figma": 200, "gdrive": 200,
}

# ── per-tool stream weights (allocate the tool total across its real streams) ─────
# Only streams listed here are generated. Weights are relative within a tool.
STREAM_WEIGHTS = {
    # Text-bearing streams weighted UP; low-content reference/telemetry streams (which can't carry
    # unique prose and would just dedup-collapse) weighted DOWN to a realistic minimum.
    "amplitude":  {"events": 0.96, "users": 0.02, "event_segmentation": 0.02},
    "mixpanel":   {"events": 0.95, "profiles": 0.05},
    "posthog":    {"events": 0.88, "persons": 0.07, "insights": 0.03, "feature_flags": 0.02},
    "datadog":    {"logs": 0.52, "events": 0.20, "incidents": 0.12, "monitors": 0.13, "slos": 0.03},
    "stripe":     {"charges": 0.48, "invoices": 0.20, "subscriptions": 0.16, "customers": 0.10, "events": 0.06},
    "sentry":     {"events": 0.50, "issues": 0.34, "releases": 0.09, "projects": 0.04, "teams": 0.03},
    "github":     {"commits": 0.34, "issues": 0.26, "pull_requests": 0.24, "comments": 0.12, "events": 0.04},
    "gitlab":     {"commits": 0.30, "issues": 0.26, "merge_requests": 0.24, "pipelines": 0.12, "jobs": 0.08},
    "jira":       {"issues": 1.0},
    "linear":     {"issues": 0.56, "comments": 0.28, "projects": 0.08, "cycles": 0.04, "users": 0.04},
    "zendesk":    {"tickets": 0.74, "ticket_metrics": 0.04, "users": 0.16, "organizations": 0.06},
    "intercom":   {"conversations": 0.56, "contacts": 0.24, "tickets": 0.14, "companies": 0.06},
    "slack":      {"messages": 0.92, "channels": 0.02, "users": 0.06},
    "teams":      {"channel_messages": 0.62, "chat_messages": 0.28, "channels": 0.04, "users": 0.06},
    "notion":     {"pages": 0.70, "comments": 0.14, "blocks": 0.08, "databases": 0.04, "users": 0.04},
    "confluence": {"pages": 0.58, "comments": 0.22, "blog_posts": 0.12, "spaces": 0.04, "users": 0.04},
    "figma":      {"comments": 0.64, "files": 0.18, "file_versions": 0.10, "components": 0.06, "projects": 0.02},
    "gdrive":     {"files": 0.66, "comments": 0.22, "revisions": 0.08, "permissions": 0.02, "changes": 0.02},
}

# ── correlation balance (three-pool mix) — the anti "everything correlates" dial ──
# narrative = tied to a hero storyline / initiative + shares cross-tool identifiers
# bau       = belongs to the company/teams but not a traced arc
# noise     = references nothing (pure ambient)
POOL_RATIOS = {
    "event":   {"narrative": 0.15, "bau": 0.50, "noise": 0.35},   # amplitude/mixpanel/posthog
    "ops":     {"narrative": 0.30, "bau": 0.50, "noise": 0.20},   # datadog/sentry
    "dev":     {"narrative": 0.30, "bau": 0.50, "noise": 0.20},   # github/gitlab/jira/linear
    "support": {"narrative": 0.35, "bau": 0.40, "noise": 0.25},   # zendesk/intercom
    "comms":   {"narrative": 0.25, "bau": 0.45, "noise": 0.30},   # slack/teams
    "docs":    {"narrative": 0.28, "bau": 0.45, "noise": 0.27},   # notion/confluence/figma/gdrive
    "billing": {"narrative": 0.22, "bau": 0.48, "noise": 0.30},   # stripe
}
TOOL_TIER = {
    "amplitude": "event", "mixpanel": "event", "posthog": "event",
    "datadog": "ops", "sentry": "ops",
    "github": "dev", "gitlab": "dev", "jira": "dev", "linear": "dev",
    "zendesk": "support", "intercom": "support",
    "slack": "comms", "teams": "comms",
    "notion": "docs", "confluence": "docs", "figma": "docs", "gdrive": "docs",
    "stripe": "billing",
}

# ── prose generation ──────────────────────────────────────────────────────────────
PROSE_CACHE = os.environ.get("SIM_PROSE_CACHE",
                             os.path.expanduser("~/.cache/atmos_kg/whoop_sim_prose"))
PROSE_ENABLED = os.environ.get("SIM_PROSE", "1") not in ("0", "false", "")

# ── loader safety ─────────────────────────────────────────────────────────────────
CONNECTION_ID = "conn_whoop_sim"     # synthetic connection id stamped on generated rows
STAGING_FILE = os.environ.get("SIM_STAGING",
                              os.path.expanduser("~/.cache/atmos_kg/whoop_sim_rows.jsonl"))
BACKUP_DIR = os.environ.get("SIM_BACKUP",
                            os.path.expanduser("~/.cache/atmos_kg/whoop_sim_backup"))
