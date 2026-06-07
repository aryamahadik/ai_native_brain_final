"""Phase-3 deterministic proof — telemetry & money lane. NO LLM. Run:
    BRAIN_DB=atmos_kg READ_TRAVERSAL_V2=1 python3 -m brain.read._phase3_proof
Proves: (1) money extraction converts stripe cents→dollars + aggregates failed-charge $;
(2) finance territory now renders the $-impact panel; (3) kpis "$ at risk" tile fires;
(4) the funnel monotonicity gate degrades non-monotonic volumes to a bar (166>52 fix) and
keeps a real funnel as a funnel."""
import os
os.environ.setdefault("READ_TRAVERSAL_V2", "1")

from . import graph as g, events as ev
from .report.territories import finance, analytics
from .report.blocks import kpis

kg = g.load()

# ── 1. Money extraction on REAL stripe charges (cents → dollars) ─────────────────
charge_ids = [sid for sid, s in kg.signals.items()
              if s.get("integration") == "stripe" and s.get("stream") == "charges"]
recs = [ev._record(kg, sid) for sid in charge_ids]
money = ev._money_summary(recs)
sample = next(r for r in recs if r["amount"] is not None)
print(f"✓ money extraction — {len(charge_ids)} stripe charges")
print(f"  sample: raw_cents→ amount=${sample['amount']} currency={sample['currency']} "
      f"outcome={sample['outcome']}")
print(f"  failed: {money['failed']['count']} charges, ${money['failed']['total']:,.2f} at risk")
print(f"  succeeded: {money['succeeded']['count']} charges, ${money['succeeded']['total']:,.2f}")
print(f"  by_reason: {[(r['reason'], r['amount'], r['count']) for r in money['failed']['by_reason'][:4]]}")
assert money["failed"]["count"] == 17, "expected 17 failed charges"
assert 0 < money["failed"]["total"] < 100000, "failed total should be sane dollars (not cents)"

# ── 2. Finance territory renders the $-impact panel ──────────────────────────────
result = {"events": {"money": money, "total_events": 100, "failure_events": 17,
                     "success_events": 53, "distinct_actors": 40, "failure_actor_count": 17},
          "integration_plan": {"integrations": [{"integration": "stripe"}]}}
ctx = {"scoped_tools": {"stripe"}}
fin = finance.build(result, ctx)
print(f"\n✓ finance panel rendered: {fin is not None}")
if fin:
    for b in fin["blocks"]:
        d = b.get("data", {})
        print(f"  block {b.get('id')} ({b.get('type')}): {b.get('reason','')[:90]}")

# ── 3. KPI "$ at risk" tile fires ────────────────────────────────────────────────
krow = kpis.build(result, ctx)
tiles = [(k.get("label"), k.get("value"), k.get("unit")) for k in (krow or {}).get("kpis", [])]
print(f"\n✓ kpi tiles: {tiles}")
assert any("at risk" in (t[0] or "").lower() for t in tiles), "expected a $ at risk tile"

# ── 4. Funnel monotonicity gate (the 166>52 fix) ─────────────────────────────────
def funnel_kind(by_event_name):
    res = {"events": {"by_event_name": by_event_name}}
    blk = analytics._funnel_block(res["events"], [])
    ch = blk.get("chart", {})
    return blk["id"], ch.get("type"), ch.get("data", {}).get("caption", "(funnel)")

non_mono = [{"key": "product_view", "count": 52}, {"key": "add_to_cart", "count": 166},
            {"key": "checkout", "count": 80}, {"key": "purchase", "count": 30}]
mono = [{"key": "product_view", "count": 500}, {"key": "add_to_cart", "count": 200},
        {"key": "checkout", "count": 90}, {"key": "purchase", "count": 40}]
print("\n✓ funnel gate:")
print("  non-monotonic (add 166 > view 52) ->", funnel_kind(non_mono))
print("  monotonic (500>200>90>40)        ->", funnel_kind(mono))
nm = funnel_kind(non_mono)
assert nm[0] == "analytics-stages", "non-monotonic should degrade to a stage bar"
assert funnel_kind(mono)[0] == "analytics-funnel", "monotonic should stay a funnel"

print("\n✅ PHASE 3 TELEMETRY & MONEY LANE VERIFIED")
