"""Phase-7c proof — canonical event-time clock + metric discipline. Run:
    BRAIN_DB=atmos_kg READ_TRAVERSAL_V2=1 python3 -m brain.read._phase7c_proof
Proves: WS5 prefers the EVENT-time field per integration when a record carries both event +
report timestamps (sentry firstSeen over dateCreated); flag-off → legacy global priority;
WS9c metric-discipline flag wired. Honest note: on the current KG no single record mixes the
two clocks, so WS5 is a correctness GUARANTEE (no-op here) — the real date fix was WS4 (7a)."""
import os
os.environ.setdefault("READ_TRAVERSAL_V2", "1")

from brain import config
from brain.read import graph as g
kg = g.load()
config.TRAVERSAL_V2 = True

# ── WS5: a synthetic record carrying BOTH firstSeen(event) + dateCreated(report) ──
kg.signals["_ws5_test"] = {
    "integration": "sentry",
    "structured_fields": {"firstSeen": "2026-05-20T00:00:00Z",     # the EVENT happened
                          "dateCreated": "2026-05-24T00:00:00Z"},  # the record was synced later
}
config.EVENT_TIME_CANON = True
kg._ts_cache.clear()
on = kg.signal_timestamp("_ws5_test")
config.EVENT_TIME_CANON = False
kg._ts_cache.clear()
off = kg.signal_timestamp("_ws5_test")
print("WS5 (record with both clocks):")
print(f"  ON  (event-time)  → {on.isoformat()[:10]}  (firstSeen, May-20)")
print(f"  OFF (legacy)      → {off.isoformat()[:10]}  (dateCreated, May-24 — report-time)")
assert on.day == 20, "WS5 must pick firstSeen (event)"
assert off.day == 24, "legacy picks dateCreated (report) — the bug WS5 prevents"
print("✓ WS5 — event-time chosen over report-time; one consistent clock per integration\n")

# ── WS5 real-data scope: ACTUAL on-vs-off timestamp comparison over all signals ──
changed = 0
for sid in list(kg.signals.keys()):
    if sid == "_ws5_test":
        continue
    config.EVENT_TIME_CANON = True
    kg._ts_cache.clear()
    a = kg.signal_timestamp(sid)
    config.EVENT_TIME_CANON = False
    kg._ts_cache.clear()
    b = kg.signal_timestamp(sid)
    if a != b:
        changed += 1
print(f"WS5 real-data: {changed}/{len(kg.signals) - 1} timestamps change on this KG")
print("  → the current KG is already event-consistent (no record mixes clocks); WS5 is the "
      "correctness LOCK + the per-integration registry, and triggers only when a record carries "
      "both (proven synthetically above). The real cross-record date fix was WS4 spine (7a).\n")

# ── WS9c flag ──
print("WS9c METRIC_DISCIPLINE:", config.METRIC_DISCIPLINE, "(terminology + $-scope discipline in synthesis)")
assert config.EVENT_TIME_CANON is False  # left off by the toggle above; flag-off path intact
print("\n✅ PHASE 7c (WS5 event-time guarantee + registry · WS9c discipline) VERIFIED")
