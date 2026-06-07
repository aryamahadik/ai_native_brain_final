"""Atmos V2 ingestion (ETL) package — pulls the 18 SaaS APIs into `integration_raw` via dlt.

Sibling of `brain/`; it NEVER imports `brain/`. Ingestion *produces* `integration_raw`
(+ `sync_runs`, `sync_run_streams`, and `connection_streams` cursors); the brain *consumes*
it. They meet only at those ArcadeDB tables. See DLT_INGESTION_BUILD_PLAN.md and
DLT_INGESTION_RESEARCH.md for the full design.
"""
