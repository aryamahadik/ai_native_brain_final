---
name: field-discovery
description: Before filtering or counting on a specific field/event name you're unsure about — how to learn the data's REAL keys instead of guessing.
---

# Field discovery (the NUMBER PROTOCOL)

You do NOT know the user's field names a priori — they differ per integration and stream. Guessing a
field name silently returns 0 and a wrong answer.

1. `kg_sample(filters, n)` a few real records FIRST to see the actual field keys + values (e.g. stripe
   uses `status`, mixpanel uses an event name field, jira nests `fields.status.name`).
2. Or `field_index(integration)` to list the discovered dimension keys (event_name / version / platform
   / actor / outcome / time) per integration+stream.
3. `distinct_field_values(integration, field)` to see the real values of a field (e.g. jira status =
   Done / To Do / In Progress) before filtering to one.
4. THEN `kg_count` / `kg_breakdown` with the real keys in `filters.pairs`.
5. For a TOTAL, one `kg_count` scoped to the integration — never read field_index per-stream row counts
   as a total (they're per-stream) and never count the rows shown in a sample as the total.

Cite only numbers a tool actually returned. If a filter returns 0, sample again to check the key, don't
report 0 as fact until you've confirmed the field exists.
