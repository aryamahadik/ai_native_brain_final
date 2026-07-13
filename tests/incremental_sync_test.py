"""Focused no-network regression tests for the incremental sync contract."""
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from brain import auto_pipeline
from ingest import auto_sync, live_fetch
from ingest import engine
from ingest.engine import _advance_cursor, build_envelope


class IncrementalSyncContractTests(unittest.TestCase):
    def test_changed_record_creates_immutable_linked_revision(self):
        meta = {"primary_key": "id", "cursor_field": "updated_at"}
        first = build_envelope(
            {"id": "T-1", "updated_at": "2026-07-01T00:00:00Z", "body": "before"},
            "jira", "issues", "connection", meta,
        )
        revision = build_envelope(
            {"id": "T-1", "updated_at": "2026-07-02T00:00:00Z", "body": "after"},
            "jira", "issues", "connection", meta, revision=2,
            previous_content_hash=first["content_hash"], previous_raw_id=first["raw_id"],
        )
        self.assertNotEqual(first["raw_id"], revision["raw_id"])
        self.assertEqual(revision["previous_raw_id"], first["raw_id"])
        self.assertEqual(revision["record_status"], "current")
        self.assertEqual(revision["revision"], 2)

    def test_high_watermark_never_moves_backward(self):
        old = "2026-07-02T00:00:00Z"
        self.assertEqual(_advance_cursor(old, "2026-07-01T00:00:00Z"), old)
        self.assertEqual(_advance_cursor(old, "2026-07-03T00:00:00Z"), "2026-07-03T00:00:00Z")
        # A changed cursor representation must not make us skip unseen data.
        self.assertEqual(_advance_cursor(old, "opaque-provider-token"), old)

    def test_overlap_keeps_equal_cursor_for_hash_noop(self):
        rows = [
            {"updated_at": "2026-07-01T00:00:00Z", "id": "old"},
            {"updated_at": "2026-07-02T00:00:00Z", "id": "overlap"},
            {"updated_at": "2026-07-03T00:00:00Z", "id": "new"},
        ]
        kept = list(live_fetch._delta_records(rows, "updated_at", "2026-07-02T00:00:00Z"))
        self.assertEqual([r["id"] for r in kept], ["overlap", "new"])

    def test_tenant_api_template_is_vetted_without_allowing_arbitrary_hosts(self):
        self.assertTrue(live_fetch._vetted_host(
            "arya-mahadik.atlassian.net", "https://{subdomain}.atlassian.net/rest/api/3"))
        self.assertTrue(live_fetch._vetted_host(
            "support.zendesk.com", "https://{subdomain}.zendesk.com/api/v2"))
        self.assertFalse(live_fetch._vetted_host(
            "arya-mahadik.eu.atlassian.net", "https://{subdomain}.atlassian.net/rest/api/3"))
        self.assertFalse(live_fetch._vetted_host(
            "attacker.example", "https://{subdomain}.atlassian.net/rest/api/3"))

    def test_auto_pipeline_requires_completed_full_baseline(self):
        previous = auto_pipeline._q
        try:
            auto_pipeline._q = lambda _db, _sql: []
            self.assertFalse(auto_pipeline._bootstrap_complete("workspace_kg"))
            auto_pipeline._q = lambda _db, _sql: [{"state":
                '{"running":false,"mode":"full","initialized":true,"stages":[]}'}]
            self.assertTrue(auto_pipeline._bootstrap_complete("workspace_kg"))
        finally:
            auto_pipeline._q = previous

    def test_schedule_defaults_to_off_and_respects_due_interval(self):
        now = datetime(2026, 7, 12, tzinfo=timezone.utc)
        self.assertFalse(auto_sync._due({"auto_sync_interval": "off"}, now))
        self.assertTrue(auto_sync._due({"auto_sync_interval": "15m", "last_sync_at": None}, now))
        self.assertFalse(auto_sync._due({"auto_sync_interval": "15m", "last_sync_at":
                                         "2026-07-12T00:05:00+00:00"}, now))

    def _sync_with_record(self, old, record):
        """Run the engine's load decision with a tiny in-memory DB seam."""
        kg_writes, global_writes = [], []
        connection = {"id": "conn-1", "workspace_id": "ws-1", "auth_config": {"token": "x"}}
        stream = {"stream": "issues", "enabled": True, "field_map": {}, "last_cursor_value": None}

        def kg_q(sql, params=None):
            if "SELECT raw_id, content_hash, revision, fetched_at" in sql:
                return [old] if old else []
            if "SELECT signal_id FROM signal_clean" in sql:
                return []
            if "SELECT count(*) AS c" in sql:
                return [{"c": 1}]
            return []

        def kg_cmd(sql, params=None):
            kg_writes.append((sql, params or {}))

        with patch.object(engine, "_resolve_connection", return_value=connection), \
             patch.object(engine, "_stream_meta", return_value={"issues": {"primary_key": "id", "cursor_field": "updated_at"}}), \
             patch.object(engine, "_enabled_streams", return_value=[stream]), \
             patch.object(engine, "_fetch_records", return_value=([record], "live")), \
             patch.object(engine, "_kg_access", return_value=(kg_q, kg_cmd)), \
             patch.object(engine.db, "cmd", side_effect=lambda *a, **kw: global_writes.append((a, kw))):
            result = engine.sync_connection("jira", dry_run=False, connection_id="conn-1",
                                            expected_workspace_id="ws-1")
        return result, kg_writes

    def test_replayed_record_is_a_zero_write_delta(self):
        record = {"id": "T-1", "updated_at": "2026-07-01T00:00:00Z", "body": "same"}
        old = {"raw_id": "old-raw", "content_hash": engine.content_hash(record), "revision": 1,
               "fetched_at": "2026-07-01T00:00:00Z"}
        result, kg_writes = self._sync_with_record(old, record)
        self.assertTrue(result["ok"])
        self.assertEqual(result["records_unchanged"], 1)
        self.assertEqual(result["records_loaded"], 0)
        self.assertFalse(any("INSERT INTO integration_raw CONTENT" in sql for sql, _ in kg_writes))

    def test_changed_record_retracts_then_appends_new_revision(self):
        old_record = {"id": "T-1", "updated_at": "2026-07-01T00:00:00Z", "body": "before"}
        record = {"id": "T-1", "updated_at": "2026-07-02T00:00:00Z", "body": "after"}
        old = {"raw_id": "old-raw", "content_hash": engine.content_hash(old_record), "revision": 1,
               "fetched_at": "2026-07-01T00:00:00Z"}
        result, kg_writes = self._sync_with_record(old, record)
        statements = [sql for sql, _ in kg_writes]
        self.assertTrue(result["ok"])
        self.assertEqual(result["records_changed"], 1)
        self.assertTrue(any("record_status='superseded'" in sql for sql in statements))
        self.assertTrue(any("INSERT INTO integration_raw CONTENT" in sql for sql in statements))


if __name__ == "__main__":
    unittest.main()
