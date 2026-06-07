"""Verified dlt source wrappers (github, jira, notion, slack, stripe, zendesk) — import the
verified factory where clean, add rest_api gap-fillers, and fall back to rest_api if a verified
source can't be vendored. Each exposes `build_source(ctx)` per the contract in ingest/registry.py."""
