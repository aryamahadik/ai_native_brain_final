"""Billing + feature-gating for Vernais.

Account-level billing (the plan lives on the OWNER user): the plan caps how many workspaces an
account may OWN, how many seats it sponsors, signals/day, scraping, and Enterprise-only features.

This package is ADDITIVE and flag-gated by BILLING_ENABLED. Plan DEFINITIONS live in code
(`plans.py`, the single source of truth, like auth/roles.py); per-account state (which plan, usage)
lives in the global `atmos_auth` DB. Payments (Stripe) are NOT wired yet — plan changes happen via a
MOCK "select plan" flow so feature limits + usage can be tested end-to-end now.

Public surface used by server.py / auth:
  • billing.routes.router                 — /api/billing/* APIRouter
  • billing.entitlements.*                — plan_for / usage_for / check_* / entitlements_payload
  • billing.schema.ensure_billing_schema  — idempotent bootstrap (subscriptions + usage_events)
"""
