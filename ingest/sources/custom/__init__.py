"""Hand-written dlt source builders for APIs the declarative layer can't express
(amplitude ZIP/NDJSON windows, mixpanel JSONL windows, figma team→file traversal, linear GraphQL).
Each exposes `build_source(ctx)` per the SOURCE MODULE CONTRACT in ingest/registry.py."""
