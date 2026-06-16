---
name: outcome-semantics
description: When a query asks about success / failure / "successful" / "failed" / drop-offs / conversions — how to count outcomes correctly instead of keyword-matching.
---

# Outcome semantics — discover success/failure, don't keyword-match

"successful" / "failed" are almost NEVER literal field values. The outcome lives in:
- the **event NAME** (mixpanel `Purchase` = success, `Checkout Failed` = failure),
- a **status field** (stripe `status=succeeded`/`failed`, jira `status=Done`),
- or a **boolean**.

Procedure:
1. Call `kg_classify(filters, intent)` — it breaks the scope down by event-name AND status, classifies
   every distinct value deterministically, and returns grounded counts + WHICH values were treated as
   success/failure. Trust those numbers and cite the value list.
2. If you must do it by hand: `kg_sample` first to see the real event-name/status values, then
   `kg_breakdown by event_name` (or `by outcome`), then sum the values you classified.
3. Add-to-cart / begin-checkout count as SUCCESS signals in a funnel; only explicit failure/error/
   declined/abandoned/cancelled values are failures; page-views and neutral events are neutral.
4. NEVER guess a failure count by text-matching "fail" in the data — a `Checkout Failed` success-funnel
   event and a sentry `resolved` status mean opposite things in different tools.

Known truths in this workspace (verify with the tools, don't assume): mixpanel success = Purchase +
Add to Cart + Sign Up (90); mixpanel failure = Checkout Failed (62); stripe charges status =
succeeded 53 / failed 17.
