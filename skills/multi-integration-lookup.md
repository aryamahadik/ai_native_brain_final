---
name: multi-integration-lookup
description: When the user names 2+ integrations, asks "across our tools", or wants a cross-tool count/comparison/total — how to get consistent per-tool + grand-total numbers.
---

# Multi-integration lookup

When a question spans several integrations (jira + sentry + zendesk, "errors across our dev tools",
"total tickets across support tools"):

1. Use `kg_multi_search` with the explicit `integrations` list — it fans out one search per tool and
   returns per-integration counts + a grand total, with no starvation. This is the consistent path
   (one search per named tool, identical every run).
2. For a TOTAL over ONE integration, use a single `kg_count` scoped to that integration — do NOT
   enumerate its sub-streams and add them up (you'll miss some).
3. Keep the user's filters: theme keyword(s), time window (`since`/`until`), and any field filter must
   all carry into the search. If you drop one the count changes.
4. Report per-tool counts AND the grand total. If the user asks "which had the most", read it from the
   per-integration counts (don't recompute).
5. For a follow-up like "of those, how many from amplitude" — filter the SAME set you already retrieved;
   don't re-scan the whole corpus.

The 18 integrations: jira, linear, github, gitlab, zendesk, intercom, slack, teams, notion, confluence,
figma, gdrive, stripe, amplitude, mixpanel, posthog, datadog, sentry. Use `search_integration_registry`
to see which are connected.
