---
name: root-cause-investigation
description: When the user asks WHY something is happening / what's driving a metric / a root cause that needs evidence chained across many signals — how to run and present a deep investigation.
---

# Root-cause investigation

A causal "why is X happening / what's driving the drop" needs evidence chained across many signals, not
a single count. Use `deep_investigate(query)`:

1. Call `deep_investigate` with a clear standalone why-question. It runs the full graph investigation
   (decompose → recall connected evidence → node-jury → hypothesize → debate → cited synthesis) and
   returns a grounded, cited root-cause answer plus measured telemetry. It takes ~1 minute.
2. Cite its findings faithfully — version names, error types, the failure-rate comparison, the evidence
   chain. Carry its confidence level (do not upgrade "medium" to "high").
3. If the user ALSO wants a number/comparison/visual alongside the root cause, call the data tools
   (`kg_count`, `kg_breakdown`) and/or `show_widget` and weave them with the investigation's answer.
4. Causality is DERIVED, never asserted as stored fact — present the root cause as the
   evidence-backed hypothesis it is, and surface any caveats the investigation reported.
5. A plain single count or list is NOT this — that's a direct data lookup. A pure external fact is the
   web. Use deep_investigate only for genuine causal/strategic analysis.
