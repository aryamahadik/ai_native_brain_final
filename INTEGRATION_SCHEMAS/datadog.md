# Datadog — API Data Schema

> Datadog is an observability and monitoring platform for cloud-scale infrastructure. It collects metrics, traces, logs, and events from virtually every layer of an application stack and surfaces them in unified dashboards, alerts (monitors), and incident management workflows. The API has two major versions: **v1** (legacy, still widely used) at `https://api.datadoghq.com/api/v1/` and **v2** (current) at `https://api.datadoghq.com/api/v2/`. Authentication is via API key + Application key headers (`DD-API-KEY` and `DD-APPLICATION-KEY`). Regional variants exist: EU customers use `https://api.datadoghq.eu/`, US3 uses `https://us3.datadoghq.com/`, US5 uses `https://us5.datadoghq.com/`. The core object model is: **Monitors** watch metrics/queries and fire **Events** when thresholds are crossed; **Logs** are ingested log entries searchable via their own v2 API; **Incidents** capture declared production incidents (a distinct feature, v2-only, preview/GA depending on org); **SLOs** define error budgets against monitors or metrics; **Hosts** are the infrastructure nodes reporting data; **Dashboards** are visualization boards. Monitors → Events is a key relationship (a triggered monitor posts an event with `monitor_id` set). Incidents can reference monitors via their `monitor` field in event attributes.

---

## monitors — `GET /api/v1/monitor`

A **Monitor** is an alert rule that watches a metric, log query, APM trace, or other signal and transitions through states (OK → Warn → Alert → No Data) when thresholds are crossed. Monitors are the primary alerting primitive in Datadog. Each monitor has a fixed `id` (integer), a `query` that defines what is evaluated, `options` controlling how it evaluates, and an `overall_state` reflecting the current aggregate status. The list endpoint returns a summary of all monitors; the single-monitor GET (`/api/v1/monitor/{monitor_id}`) returns the same shape with an optional `?with_downtimes=true` parameter to expand `matchingDowntimes`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Unique integer ID of the monitor. Stable across updates. | no | integer | Primary key. Used to link events (`monitor_id` in EventAttributes) and SLOs (`monitor_ids` in SLO). |
| `name` | string | Human-readable display name of the monitor. | no | free string | Set at creation; mutable. |
| `type` | string | The kind of monitor. Determines how `query` is parsed and what `options` are valid. | no | See enum below | Immutable after creation. |
| `query` | string | The actual alert query string (Datadog query syntax). Format varies by monitor type (e.g. `avg(last_5m):sum:checkout.errors{*} > 5`). | no | Datadog query language | Required. Shape is type-dependent. |
| `message` | string | Notification message body sent when the monitor triggers. Supports `@mention` and template variables like `{{value}}`. | yes | Markdown + Datadog template vars | Optional in GET; if not set defaults to empty. |
| `overall_state` | string | The current aggregate state of the monitor across all groups. | yes | `Alert`, `Ignored`, `No Data`, `OK`, `Skipped`, `Unknown`, `Warn` | "Ignored" = muted. "Skipped" = evaluation was skipped. Only present in GET responses, not on create. |
| `tags` | array[string] | List of tags attached to the monitor in `key:value` format (e.g. `"service:checkout-svc"`). | yes | `"key:value"` strings | Used for filtering and routing. |
| `priority` | integer | Alert severity from 1 (highest) to 5 (lowest). | yes | 1–5 integer | Optional; null means no priority set. |
| `created` | string (datetime) | ISO 8601 timestamp when the monitor was created. | yes | ISO 8601 with timezone offset | Read-only. |
| `modified` | string (datetime) | ISO 8601 timestamp of the last modification. | yes | ISO 8601 with timezone offset | Read-only. Incremental cursor for this stream. |
| `deleted` | string (datetime) | Always `null` in the API response for non-deleted monitors. Soft-delete marker. | yes | ISO 8601 or null | Soft-deleted monitors may appear in certain listing calls with this set. |
| `multi` | boolean | Whether the monitor is broken down on multiple groups (i.e., evaluates per-group rather than aggregated). | yes | boolean | Derived from query grouping. |
| `creator` | object | Object describing who created the monitor. | yes | See sub-table below | Present when the creator is a known user. |
| `options` | object | All evaluation and notification behavior options. | yes | See sub-table below | Large nested object; all subfields are optional. |
| `state` | object | Per-group state breakdown. | yes | See sub-table below | Only present when `?group_states=all` (or specific states) is passed to the list endpoint, or on single-monitor GET. |
| `matching_downtimes` | array[object] | Active v1 downtimes that currently match and silence this monitor. | yes | See MatchingDowntime sub-table | Only present when `?with_downtimes=true` is passed. |
| `restricted_roles` | array[string] | UUIDs of roles that are allowed to edit this monitor's configuration. | yes | UUID strings | Empty array = unrestricted. |
| `draft_status` | string | Whether the monitor is a draft or published. | yes | `draft`, `published` | Present only if the monitor is in draft mode. |
| `assets` | array[object] | Key links for users to take action on monitor alerts (e.g. runbooks). | yes | Array of asset objects | Beta field. Each element has `name`, `url`, `category`, `resource_type`, `resource_key`. |

**Monitor `type` enum values (complete list):**
`audit alert`, `ci-pipelines alert`, `ci-tests alert`, `composite`, `cost alert`, `data-quality alert`, `database-monitoring alert`, `error-tracking alert`, `event alert`, `event-v2 alert`, `log alert`, `metric alert`, `network-performance alert`, `process alert`, `query alert`, `rum alert`, `service check`, `slo alert`, `synthetics alert`, `trace-analytics alert`

**Monitor `overall_state` enum values:** `Alert`, `Ignored`, `No Data`, `OK`, `Skipped`, `Unknown`, `Warn`

**Stored payload subset (our `integration_raw`):** Our stored payloads contain: `id`, `name`, `type`, `query`, `overall_state`, `created`, `modified`, `tags`, `creator.name`. Missing from our payloads vs the full API: `message`, `options`, `state`, `multi`, `priority`, `deleted`, `restricted_roles`, `matching_downtimes`, `creator.email`, `creator.handle`.

---

### monitors.creator (object)

Sub-object on the root monitor.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `email` | string | Email address of the user who created the monitor. | yes | email string | May be absent if creator is a service account or API key. |
| `handle` | string | Datadog handle (username) of the creator. | yes | string | |
| `name` | string | Display name of the creator. | yes | string | Only `name` is present in our stored payloads. |

---

### monitors.options (object)

All fields are optional. Controls evaluation timing, alerting behavior, notifications, and special-case handling.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `thresholds` | object | Per-state numeric threshold values. Shape varies by monitor type. | yes | See MonitorThresholds sub-table | Not applicable to `service check` type (uses different key names). |
| `threshold_windows` | object | Time window configuration for anomaly monitors. | yes | See MonitorThresholdWindowOptions sub-table | Only relevant for anomaly detection monitors. |
| `aggregation` | object | Aggregation definition for log alert monitors. | yes | See MonitorOptionsAggregation sub-table | Fields: `type` (count/cardinality/avg), `metric`, `groupBy`. |
| `notify_no_data` | boolean | Whether to send a notification when data stops reporting. | yes | boolean | Default: `false`. |
| `no_data_timeframe` | integer | Minutes before sending a no-data notification after data stops. | yes | integer (minutes) | Default is 2× the evaluation timeframe for metric monitors, 24 hours for service checks. |
| `new_group_delay` | integer | Seconds to wait before evaluating a newly detected group. | yes | integer (seconds) | Default: 60. Replaces deprecated `new_host_delay`. |
| `new_host_delay` | integer | Deprecated. Seconds to allow a host to boot before evaluating. Use `new_group_delay` instead. | yes | integer (seconds) | Deprecated. Still returned for older monitors. |
| `evaluation_delay` | integer | Seconds to delay metric evaluation, useful for backfilled data sources (e.g. cloud billing metrics). | yes | integer (seconds) | |
| `timeout_h` | integer | Hours before a triggered monitor auto-resolves if it sees no more data. Valid range: 0–24. | yes | integer (hours, 0–24) | |
| `renotify_interval` | integer | Minutes between re-notification messages on the current status. | yes | integer (minutes) | |
| `renotify_occurrences` | integer | Maximum number of times to send re-notification messages. | yes | integer | |
| `renotify_statuses` | array[string] | Monitor statuses that should trigger re-notifications. | yes | `Alert`, `No Data`, `Warn` | |
| `escalation_message` | string | Additional message text included in re-notification escalation messages. Supports `@mention`. | yes | string | |
| `notify_audit` | boolean | Whether to notify tagged users when the monitor configuration changes. | yes | boolean | Default: `false`. |
| `include_tags` | boolean | Whether to auto-insert the triggering tags into the notification title. | yes | boolean | Default: `true`. |
| `require_full_window` | boolean | Whether the monitor must have a full data window before evaluating. | yes | boolean | Default: `false`. |
| `locked` | boolean | Deprecated. Whether the monitor is locked (use `restricted_roles` instead). | yes | boolean | Deprecated. |
| `silenced` | object | Dictionary of monitor group scopes silenced via v1 downtime API. Keys are scope strings, values are POSIX timestamps (null = silenced indefinitely). | yes | `{[scope: string]: number \| null}` | V1 downtime info only. Use the Downtimes v2 API for current downtime state. |
| `synthetics_check_id` | string | ID of the corresponding Synthetic test. | yes | string | Only present on `synthetics alert` type monitors. |
| `device_ids` | array[string] | IDs of the devices the Synthetics monitor runs on. | yes | array[string] | Only for Synthetics monitors. |
| `enable_logs_sample` | boolean | Whether to include a log sample in the notification when a log alert monitor triggers. | yes | boolean | Log alert monitors only. |
| `enable_samples` | boolean | Whether to include a list of samples when the monitor triggers. | yes | boolean | CI/Pipeline monitors. |
| `groupby_simple_monitor` | boolean | Whether a log alert monitor triggers a single alert vs. multiple per-group alerts. | yes | boolean | Log alert monitors only. |
| `group_retention_duration` | string | Duration (1–72 hours) after which groups missing data are dropped. Format e.g. `"1h"`. | yes | string (e.g. `"24h"`) | |
| `notify_by` | array[string] | Tag dimensions by which to group alerts (controls alert granularity). | yes | array[string] | |
| `on_missing_data` | string | How to treat an evaluation that returns no data points. | yes | `default`, `show_and_notify_no_data`, `resolve`, `show_no_data` | |
| `notification_preset_name` | string | Toggles the display of additional content in monitor notification messages. | yes | `show_all`, `hide_handles`, `hide_all`, `hide_query` | |
| `min_failure_duration` | integer | Seconds a Synthetic test must be failing before it alerts. Max 7200 seconds. | yes | integer (seconds) | Synthetics monitors only. |
| `min_location_failed` | integer | Minimum number of locations simultaneously failing during `min_failure_duration` to trigger. | yes | integer | Synthetics monitors only. |
| `scheduling_options` | object | Configuration for custom evaluation scheduling. | yes | See MonitorOptionsSchedulingOptions sub-table | Beta / private beta. |
| `variables` | array[object] | List of formula-and-function query definitions used in the monitor query. | yes | array of MonitorFormulaAndFunctionQueryDefinition | Beta. Supports multi-query formula monitors. |

---

### monitors.options.thresholds (MonitorThresholds object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `critical` | number | The CRITICAL alert threshold. Monitor enters Alert state when query exceeds this. | yes | float | Required for metric alert monitors. |
| `critical_recovery` | number | The CRITICAL recovery threshold. Monitor exits Alert state when query drops below this. | yes | float | |
| `warning` | number | The WARNING threshold. Monitor enters Warn state when query exceeds this. | yes | float | |
| `warning_recovery` | number | The WARNING recovery threshold. | yes | float | |
| `ok` | number | The OK threshold. For service check monitors only. | yes | float | |
| `unknown` | number | The UNKNOWN threshold. For service check monitors. | yes | float | |
| `critical_query` | string | A query evaluated as a dynamic CRITICAL threshold. Only supported on metric monitors with formula queries and `options.variables`. | yes | Datadog query string | Dynamic threshold feature. |
| `critical_recovery_query` | string | A query evaluated as a dynamic CRITICAL recovery threshold. Same constraints as `critical_query`. | yes | Datadog query string | Dynamic threshold feature. |

---

### monitors.options.threshold_windows (MonitorThresholdWindowOptions object)

Only applicable to anomaly detection monitors.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `trigger_window` | string | How long a metric must be anomalous before an alert triggers (e.g. `"last_15m"`). | yes | timeframe string | |
| `recovery_window` | string | How long an anomalous metric must be normal before the alert recovers (e.g. `"last_15m"`). | yes | timeframe string | |

---

### monitors.options.aggregation (MonitorOptionsAggregation object)

Only applicable to log alert monitors.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `type` | string | Aggregation method used in the monitor query. | yes | `count`, `cardinality`, `avg` | |
| `metric` | string | Metric name used in the aggregation. | yes | string | |
| `group_by` | string | The group-by dimension for the aggregation. | yes | string | |

---

### monitors.options.scheduling_options (MonitorOptionsSchedulingOptions object)

Beta feature for custom schedule evaluation windows.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `custom_schedule` | object | RRULE-based recurrence definition with timezone. Private beta. | yes | object | |
| `evaluation_window` | object | Evaluation window definition. If `hour_starts` is set, no other fields may be set. Otherwise `day_starts` and `month_starts` must be set together. | yes | object | |

---

### monitors.state (MonitorState object)

Only returned when `?group_states=...` is specified on list, or always on single-monitor GET.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `groups` | object | Dictionary where keys are group names (comma-separated tag lists) and values are MonitorStateGroup objects. | yes | `{[groupName: string]: MonitorStateGroup}` | |

---

### monitors.state.groups[key] (MonitorStateGroup object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `name` | string | The name of the monitor group (the combination of tag values). | yes | string | |
| `status` | string | The state of this specific monitor group. | yes | Same enum as `overall_state`: `Alert`, `Ignored`, `No Data`, `OK`, `Skipped`, `Unknown`, `Warn` | |
| `last_triggered_ts` | integer | POSIX timestamp of the last time this group triggered. | yes | integer (Unix seconds) | |
| `last_resolved_ts` | integer | POSIX timestamp of the last time this group resolved. | yes | integer (Unix seconds) | |
| `last_notified_ts` | integer | POSIX timestamp of the last notification sent for this group. | yes | integer (Unix seconds) | |
| `last_nodata_ts` | integer | POSIX timestamp of the last time this group was in No Data state. | yes | integer (Unix seconds) | |

---

### monitors.matching_downtimes[n] (MatchingDowntime object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | The ID of the matching downtime. | no | integer | |
| `start` | integer | POSIX timestamp when the downtime starts. | yes | integer (Unix seconds) | |
| `end` | integer | POSIX timestamp when the downtime ends. | yes | integer (Unix seconds) | Null for indefinite downtimes. |
| `scope` | array[string] | Scopes in `key:value` format that this downtime applies to. Multiple scopes are ANDed. | yes | array[string] | |

**Edge cases & exceptions (monitors):**
- `type` is **immutable after creation**. To change a monitor's type you must delete and recreate it.
- `state` and `matching_downtimes` are **not returned by default** on the list endpoint; require explicit query params (`?group_states=all&with_downtimes=true`).
- `overall_state` = `"Ignored"` means the monitor is muted via a downtime, not that the condition is non-alerting.
- For **composite monitors**, `query` is an expression of other monitor IDs (e.g. `"!1234 || 5678"`), not a metric query. The `options.thresholds` field is not used.
- For **service check monitors**, threshold keys are `ok`, `critical`, `warning` (integer counts of consecutive failures), not numeric metric values.
- `priority` is nullable; a null value means no priority is set (distinct from priority 5).
- The `deleted` field is always `null` for non-archived monitors. Soft-deleted monitors retain their data for a period and may appear in responses with a non-null `deleted`.
- `new_host_delay` is deprecated; Datadog returns it for backward compatibility but `new_group_delay` is the canonical field.
- `locked` is deprecated in favor of `restricted_roles`.
- `silenced` reflects v1 downtime state only; v2 downtimes do not appear here.
- The API returns monitors in pages (default 100 per page); use `count` and `start` query params to paginate.
- `variables` (formula monitors) is in beta and may not appear on all accounts.
- `draft_status` only appears if the monitor was saved as a draft.

**Source:** https://docs.datadoghq.com/api/latest/monitors/, https://docs.datadoghq.com/monitors/guide/monitor_api_options/, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Monitor.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorOptions.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorThresholds.html, https://github.com/DataDog/datadog-cloudformation-resources/blob/master/datadog-monitors-monitor-handler/datadog-monitors-monitor.json

---

## events — `GET /api/v2/events` (list) / `POST /api/v2/events/search` (search)

An **Event** is a timestamped record of a notable occurrence: a monitor alert, a deployment, a user-triggered annotation, or an integration firing. Events are stored in Datadog's Event Management system (formerly "Events Stream"). The v2 API returns events in a JSON:API envelope with a top-level `data` array of `EventResponse` objects. Each event has a root `id`, `type`, and an `attributes` object carrying all the payload. Our stored payloads use a mixed shape that includes some v1 fields (`date_happened`) alongside v2 attributes nesting — see stored payload notes below.

### events top-level response envelope

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `data` | array[EventResponse] | Array of event objects matching the query. | no | array | Pagination: `meta.page.after` cursor for next page. |
| `meta` | object | Response metadata including pagination cursor. | yes | object | `meta.page.after` is a string cursor for the next page. |
| `links` | object | Pagination links. | yes | object | `links.next` for next page URL. |

### events — each element in `data` (EventResponse object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | The unique ID of the event. | yes | string | In v2, IDs are strings (not integers). V1 had integer IDs. |
| `type` | string | The resource type. | yes | `event` | Always `"event"` for event records. |
| `attributes` | object | All event payload fields. See EventResponseAttributes sub-table. | yes | object | |

---

### events.attributes (EventResponseAttributes object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `message` | string | The message/body text of the event. | yes | string | Human-readable detail. For monitor events, this is the notification text. |
| `tags` | array[string] | Tags attached to the event in `key:value` format. | yes | array[string] | |
| `timestamp` | datetime | The timestamp of the event (when it occurred). | yes | ISO 8601 or POSIX seconds (see Notes) | In v2, returned as ISO 8601. In v1, a POSIX integer. Our stored payloads use POSIX integer (`timestamp` and `date_happened`). |
| `attributes` | object | Additional metadata associated with the event. Contains monitor-specific and integration-specific fields. See EventAttributes nested sub-table. | yes | EventAttributes object | Carries the rich context about what fired the event. |

---

### events.attributes.attributes (EventAttributes nested object)

This nested `attributes` object carries the rich event context. Fields vary by event source.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `aggregation_key` | string | Key used to group related events together. For monitor events, unique per Monitor ID (and since March 2025, also per Monitor Group). | yes | string | Important: semantics changed in March 2025 to include Monitor Group in the key. |
| `date_happened` | integer | POSIX timestamp of when the event occurred. Must be an integer (no quotes). Limited to 18 hours in the past to 2 hours in the future. | yes | integer (Unix seconds) | V1-era field; still populated in practice. Our stored payloads have this at root level. |
| `device_name` | string | A device name associated with the event. | yes | string | |
| `duration` | integer | Duration between triggering of the event and its recovery, in nanoseconds. | yes | integer (nanoseconds) | Set on recovery events. |
| `event_object` | string | The event title (duplicate of `title` in some API versions). | yes | string | |
| `evt` | object | Metadata about the underlying request/context that generated the event. | yes | See Event metadata sub-table | |
| `hostname` | string | Host name associated with the event. Any tags on this host are also applied to the event. | yes | string | |
| `monitor` | object | Attributes from the monitor that triggered the event, if event is monitor-generated. | yes | object with MonitorType info | Present only for monitor alert events. |
| `monitor_groups` | array[string] | List of monitor groups referred to in the event. | yes | array[string] | |
| `monitor_id` | integer | ID of the monitor that triggered this event. Empty/null when event is not monitor-related. | yes | integer | Links to `monitors.id`. |
| `priority` | string | Priority of the event (or its triggering monitor). | yes | `normal`, `low` | |
| `related_event_id` | integer | ID of a related event, e.g. a previous alert that this resolves. | yes | integer | |
| `service` | string | Name of the service that triggered the event. | yes | string | |
| `source_type_name` | string | Type of the event source (e.g. `nagios`, `hudson`, `jenkins`, `chef`, `puppet`, `git`, `bitbucket`, `my apps`, `pagerduty`, `pingdom`). | yes | string | Free-form. Integration name. |
| `sourcecategory` | string | Broader category identifier for the event source (e.g. `"monitor alert"`, integration name). | yes | string | |
| `status` | string | Alert/status type of the event. | yes | `failure`, `error`, `warning`, `info`, `success`, `user_update`, `recommendation`, `snapshot` | Controls how event appears in the UI. |
| `tags` | array[string] | Tags associated with the event. | yes | array[string] | Same format as monitor/log tags. |
| `timestamp` | integer | POSIX timestamp of the event in milliseconds (v2) or seconds (v1). | yes | integer (Unix ms in v2) | |
| `title` | string | The event title. | yes | string | Short summary. |
| `alert_type` | string | Alert type (v1 field, also present in v2 attributes). | yes | `error`, `warning`, `info`, `success`, `user_update`, `recommendation`, `snapshot` | Equivalent to `status` above. Present in our stored payloads as `attributes.alert_type`. |
| `text` | string | The full body of the event. Limited to 4000 characters. Supports Markdown (delimit with `%%% \n ... \n %%%`). | yes | Markdown string (max 4000 chars) | Also referred to as `message`. Present in our stored payloads as `attributes.text`. |
| `source` | string | Source of the event (e.g. `"monitor"`, integration slug). | yes | string | Present in our stored payloads as `attributes.source`. |

---

### events.attributes.attributes.evt (Event metadata object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Metadata event ID. | yes | string | Different from the top-level event `id`. |
| `name` | string | Event name. | yes | string | |
| `source_id` | integer | Source ID for this event metadata. | yes | integer | |
| `type` | string | Event metadata type. | yes | string | |

**Stored payload shape (our `integration_raw`):** Our stored events have a hybrid v1/v2 shape: top-level `id` (string), `type` (`"event"`), `date_happened` (integer, at root), and an `attributes` object containing `text`, `source`, `title`, `priority`, `alert_type`, `timestamp`, `tags`, `status`. The full v2 response would additionally have nested `attributes.attributes` with `aggregation_key`, `monitor_id`, `monitor_groups`, `hostname`, `duration`, `evt`, `source_type_name`, `sourcecategory`, `related_event_id`, `service`.

**Edge cases & exceptions (events):**
- Events have a **18-hour past / 2-hour future** retention window for posting. Older events cannot be posted via the API.
- The v1 Events API (`GET /api/v1/events`) returns a flat object with integer `id`, integer `date_happened`, and fields like `alert_type`, `text`, `title`, `url` at the root level — very different shape from v2.
- `aggregation_key` semantics changed on **March 1, 2025**: it now includes Monitor Group in addition to Monitor ID, making it unique per (monitor, group) pair rather than per monitor.
- `id` is an **integer** in v1 but a **string** in v2; the `id_str` field in v1 provides the string form for languages with integer precision issues.
- Events are **ephemeral** — the Events Explorer retains them for the configured retention period (typically 15 months for paid plans), but the API enforces the 18-hour posting window.
- The search endpoint (`POST /api/v2/events/search`) accepts a `filter.query` (Datadog Events Explorer query syntax), `filter.from`/`filter.to` (ISO 8601 or epoch), and pagination cursor.
- Rate limit headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Period` — always check these; event search can be expensive.
- For incremental sync, the time window must be chunked (hourly recommended per DLT_INGESTION_RESEARCH.md).

**Source:** https://docs.datadoghq.com/api/latest/events/, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Event.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.EventResponse.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.EventResponseAttributes.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.EventAttributes.html, https://datadoghq.dev/datadog-api-client-ruby/DatadogAPIClient/V2/EventAttributes.html

---

## logs — `POST /api/v2/logs/events/search` (search) / `GET /api/v2/logs/events` (list)

A **Log** is a processed and indexed log entry stored in Datadog's Log Management system. After ingestion, logs are parsed (using pipelines), enriched with attributes, and indexed. The v2 Logs API returns log records after storage and processing. The response envelope follows JSON:API conventions: a `data` array of `Log` objects, a `meta` object with pagination cursor, and a `links` object. Pagination uses an opaque cursor (`page.cursor`) from `meta.page.after`. Maximum 1000 logs per request. The search endpoint requires a POST body with `filter`, `sort`, and `page` fields.

### logs top-level response envelope

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `data` | array[Log] | Array of log objects matching the query. | no | array | |
| `meta` | object | Pagination metadata. | yes | object | Contains `meta.page.after` cursor string. |
| `links` | object | Pagination links. | yes | object | Contains `links.next` URL. |

### logs — each element in `data` (Log object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique ID of the log entry as stored in Datadog. | yes | string (opaque) | Assigned by Datadog at ingestion. Not the same as a source log ID. |
| `type` | string | Resource type. | yes | `log` | Always `"log"`. |
| `attributes` | object | All log payload fields. See LogAttributes sub-table. | yes | LogAttributes object | Main carrier of log content. |

---

### logs.attributes (LogAttributes object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `message` | string | The reserved `message` attribute — the body of the log entry. By default Datadog ingests the `message` attribute as the body of the log entry. | yes | string | Core field. Indexed by default. |
| `status` | string | Severity/level of the log message. Datadog normalizes many formats into these values. | yes | `emerg`, `alert`, `critical`, `error`, `warning`, `notice`, `info`, `debug`, `ok` | Maps syslog severity levels. Our stored payloads use `error` and `info`. |
| `service` | string | The name of the application or service that generated the log event. | yes | string | Reserved attribute. Indexed and faceted. |
| `host` | string | Name of the machine/host from which the log was sent. | yes | string | Reserved attribute. |
| `timestamp` | datetime | Timestamp of the log entry. | yes | ISO 8601 string in our stored payloads | The official log timestamp. Used for ordering and time-range filtering. |
| `tags` | array[string] | Array of tags associated with the log in `key:value` format. | yes | array[string] | Applied at ingestion from host tags, pipeline tags, etc. |
| `attributes` | object | A free-form JSON object of all other parsed log attributes beyond the reserved fields. This is where custom fields from log parsing pipelines land. | yes | `{[key: string]: any}` (dynamic) | **Dynamic shape.** Any field your log pipeline extracts (e.g. `http.method`, `user.id`, `duration`, `error.stack`) ends up here. Completely schema-free. |

**Stored payload subset (our `integration_raw`):** Our stored logs contain: `id` (string), `type` (`"log"`), `attributes.service`, `attributes.host`, `attributes.message`, `attributes.timestamp`, `attributes.status`, `attributes.tags`. The `attributes.attributes` nested dynamic object is absent from our stored payloads (would contain parsed structured fields like `http.*`, `error.*`, etc.).

**Edge cases & exceptions (logs):**
- The `attributes.attributes` nested object is **completely dynamic** — its keys and value types depend entirely on your log parsing pipelines and what the log sources emit. There is no fixed schema for this sub-object. Common patterns: `http.method`, `http.status_code`, `http.url`, `network.client.ip`, `usr.id`, `duration`, `error.message`, `error.stack`, `error.kind`.
- `status` is **normalized** by Datadog from many input formats (syslog numeric levels, text like `"ERROR"`, `"WARN"`, Java log levels, etc.) into the enum above. The raw source status may differ.
- Logs are subject to **retention** configured per index. After retention the log is no longer queryable via this API.
- The search API requires `filter.from` and `filter.to` timestamps. These are mandatory for incremental sync. Use ISO 8601 or epoch ms.
- Pagination: `page.cursor` in the request body, `meta.page.after` in the response. Maximum `page.limit` is 1000.
- Log `id` is assigned by Datadog and is **not** the source system's log ID. It changes if a log is reindexed.
- The `sort` parameter accepts `timestamp` (ascending) or `-timestamp` (descending).
- **Rehydrated logs** (from archives) have the same shape but may have a different index and slightly different timestamps.
- The v1 Logs API (`GET /api/v1/logs-queries/list`) has a different response shape with `logs` (array) at the root and slightly different attribute structure.
- `timestamp` field format: in responses it is ISO 8601 with timezone (e.g. `"2026-05-21T08:12:50.115564+00:00"`). In search filter params, epoch milliseconds are also accepted.

**Source:** https://docs.datadoghq.com/api/latest/logs/, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.Log.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.LogAttributes.html, https://docs.datadoghq.com/logs/guide/access-your-log-data-programmatically/

---

## incidents — `GET /api/v2/incidents` (list)

An **Incident** is a declared production outage or degradation managed through Datadog's Incident Management feature. Incidents are created manually or via automation, assigned a severity and commander, tracked through lifecycle states, and linked to monitor alerts, services, and timelines. The Incidents API is v2 and was in **Preview** (beta) for a period; it may require the Incident Management product to be enabled on the org. The list response is JSON:API: a `data` array of `IncidentResponse` objects, plus pagination metadata. Our stored payloads capture a subset of the full attribute set.

### incidents top-level response envelope

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `data` | array[IncidentResponse] | Array of incident objects. | no | array | |
| `meta` | object | Pagination metadata. | yes | object | `meta.pagination.next_offset` for cursor-based pagination. |
| `included` | array | Related resources (teams, users, services) included via `?include=` parameter. | yes | array of related resource objects | Expanded relationships via JSON:API `include` mechanism. |

### incidents — each element in `data` (IncidentResponse object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique ID of the incident. | no | UUID string | Primary key. |
| `type` | string | Resource type. | no | `incidents` | Always `"incidents"`. Our stored payloads use `"incidents"`. |
| `attributes` | object | All incident attribute fields. See IncidentResponseAttributes sub-table. | no | IncidentResponseAttributes object | |
| `relationships` | object | JSON:API relationships to related resources (commander, created_by_uuid, integrations, etc.). | yes | object | Expanded via `?include=` parameter. Links to user/team/service objects. |

---

### incidents.attributes (IncidentResponseAttributes object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `title` | string | The title of the incident — a short summary of what happened. | **no** | string | The only required (non-nullable) attribute field. Present in our stored payloads. |
| `severity` | string | The declared severity of the incident. | yes | `SEV-0`, `SEV-1`, `SEV-2`, `SEV-3`, `SEV-4`, `SEV-5`, `UNKNOWN` | SEV-0 = most critical; SEV-5 = minor. `UNKNOWN` when not yet assessed. Present in our stored payloads. |
| `state` | string | The lifecycle state of the incident. | yes | `active`, `stable`, `resolved`, `completed` | `active` = ongoing; `stable` = no longer spreading but investigation incomplete; `resolved` = investigated and closed; `completed` = all remediation done. Present in our stored payloads. |
| `created` | datetime | ISO 8601 timestamp when the incident was declared/created in Datadog. | yes | ISO 8601 string | Present in our stored payloads. |
| `modified` | datetime | ISO 8601 timestamp of the last modification to the incident. | yes | ISO 8601 string | Used as incremental cursor. Present in our stored payloads. |
| `customer_impacted` | boolean | Flag indicating whether customers were affected by this incident. | yes | boolean | Present in our stored payloads. |
| `customer_impact_scope` | string | Free-text summary of the customer impact experienced during the incident. | yes | string | |
| `customer_impact_start` | datetime | ISO 8601 timestamp of when customer impact began. | yes | ISO 8601 string | |
| `customer_impact_end` | datetime | ISO 8601 timestamp of when customer impact ended. | yes | ISO 8601 string | |
| `customer_impact_duration` | integer | Duration in seconds between `customer_impact_start` and `customer_impact_end`. | yes | integer (seconds) | |
| `detected` | datetime | ISO 8601 timestamp of when the incident was first detected (may differ from `created`). | yes | ISO 8601 string | |
| `declared` | datetime | ISO 8601 timestamp of when the incident was formally declared. | yes | ISO 8601 string | May differ from `detected`. |
| `resolved` | datetime | ISO 8601 timestamp of when the incident transitioned to resolved/completed. | yes | ISO 8601 string | |
| `archived` | datetime | ISO 8601 timestamp of when the incident was archived. | yes | ISO 8601 string | Null for non-archived incidents. |
| `public_id` | integer | The monotonically increasing integer ID for the incident. Human-friendly sequential ID. | yes | integer | Displayed in the UI as `INC-{public_id}`. |
| `case_id` | integer | The linked Datadog Case ID, if this incident was escalated from or linked to a Case. | yes | integer | Requires Datadog Case Management product. |
| `is_test` | boolean | Flag indicating this is a test incident (created for practice/simulation). | yes | boolean | |
| `incident_type_uuid` | string | UUID identifying the incident type (custom incident type configured in org settings). | yes | UUID string | |
| `visibility` | string | The visibility setting of the incident. | yes | `organization`, `public` | Controls who can view the incident (org members only vs. public). |
| `declared_by` | object | Non-Datadog creator information, if the incident was created by an external system. | yes | IncidentNonDatadogCreator object | See sub-table below. |
| `declared_by_uuid` | string | UUID of the Datadog user who declared the incident. | yes | UUID string | Links to a Datadog user. |
| `non_datadog_creator` | object | Information about an external/non-Datadog creator. Same shape as `declared_by`. | yes | IncidentNonDatadogCreator object | Used when incident is created via external integration. |
| `notification_handles` | array[object] | Notification handles that were or will be notified of incident updates. | yes | array[IncidentNotificationHandle] | See sub-table below. |
| `fields` | object | User-defined key-value fields attached to the incident. Keys are field names configured in org Incident Settings. Values are IncidentFieldAttributes objects. | yes | `{[fieldName: string]: IncidentFieldAttributes}` | **Dynamic shape.** See edge cases. |
| `time_to_detect` | integer | Seconds between customer impact start and detection. | yes | integer (seconds) | Computed field. |
| `time_to_internal_response` | integer | Seconds between detection and incident creation. | yes | integer (seconds) | Computed field. |
| `time_to_repair` | integer | Seconds between detection and customer impact resolution. | yes | integer (seconds) | Computed field. |
| `time_to_resolve` | integer | Seconds between incident creation and resolution. | yes | integer (seconds) | Computed field. |

**Stored payload subset (our `integration_raw`):** Our stored incidents contain: `id` (string), `type` (`"incidents"`), `attributes.severity`, `attributes.created`, `attributes.modified`, `attributes.state`, `attributes.title`, `attributes.customer_impacted`. Missing vs full API: `public_id`, `case_id`, `detected`, `declared`, `resolved`, `archived`, `customer_impact_scope`, `customer_impact_start`, `customer_impact_end`, `customer_impact_duration`, `is_test`, `incident_type_uuid`, `visibility`, `declared_by`, `declared_by_uuid`, `notification_handles`, `fields`, all time_to_* computed fields, `relationships`.

---

### incidents.attributes.declared_by / non_datadog_creator (IncidentNonDatadogCreator object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `image_48px` | string | URL to a 48px image/avatar for the non-Datadog creator. | yes | URL string | |
| `name` | string | Display name of the non-Datadog creator. | yes | string | |

---

### incidents.attributes.notification_handles[n] (IncidentNotificationHandle object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `display_name` | string | Human-readable name of the notification target. | yes | string | |
| `handle` | string | The actual notification handle — an email address, Slack channel (`@slack-channel-name`), or workflow ID. | yes | string | |

---

### incidents.attributes.fields (dynamic object)

Keys are field names configured in your organization's Incident Settings (e.g. `"severity"`, `"teams"`, `"services"`, `"root_cause"`, `"summary"`, `"detection_method"`). Values are `IncidentFieldAttributes` objects whose shape depends on the field type:

- **Dropdown** fields: `{ "type": "dropdown", "value": "string_value" }`
- **Multiselect** fields: `{ "type": "multiselect", "value": ["value1", "value2"] }`
- **Text** fields: `{ "type": "textbox", "value": "free text" }`
- **Number** fields: `{ "type": "metric", "value": "123.45" }`

The keys and valid values are fully customizable per organization. The `severity` and `state` fields in `fields` may duplicate the top-level `severity` and `state` if configured as property fields.

**Edge cases & exceptions (incidents):**
- The Incidents API is **Preview / Beta** — not all organizations have it enabled. Requires the Incident Management product.
- `severity` and `state` enums can be **customized** per organization via Incident Settings. The defaults are `SEV-0` through `SEV-5` + `UNKNOWN` for severity, and `active/stable/resolved/completed` for state. Organizations may rename or disable severity levels, so an org's actual enum may differ.
- `fields` is **completely dynamic** — its keys and value types are configured by the org admin. Do not assume fixed field names beyond the documented defaults.
- Pagination uses `page[size]` and `page[offset]` query params, with `meta.pagination.next_offset` in the response.
- `time_to_*` fields are computed by Datadog server-side from timestamps; they are `null` until the required timestamps are both set.
- `resolved` timestamp is set when state changes to `resolved` OR `completed`.
- JSON:API `include` parameter can expand relationships: `?include=commander` adds the commander user object to `included`.
- `public_id` is the human-friendly sequential number shown in the UI (e.g. `INC-42`), while `id` is the UUID used in API calls.
- The `archived` field is non-null only for incidents that have been explicitly archived.
- `is_test` incidents can be excluded with a filter in the search endpoint.

**Source:** https://docs.datadoghq.com/api/latest/incidents/, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.IncidentResponseAttributes.html, https://datadoghq.dev/datadog-api-client-ruby/DatadogAPIClient/V2/IncidentResponseAttributes.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.IncidentNonDatadogCreator.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v2.IncidentNotificationHandle.html

---

## slos — `GET /api/v1/slo` (list)

An **SLO** (Service Level Objective) defines a reliability target for a service: a percentage of time (or requests) that must be "good" over a rolling timeframe. SLOs come in three types: **monitor-based** (watch a set of monitors), **metric-based** (numerator/denominator metric queries), and **time-slice** (percentage of time a query is within bounds). Each SLO has one or more thresholds (timeframe + target percentage). The list endpoint (`GET /api/v1/slo`) returns all SLOs; individual SLOs can be fetched at `GET /api/v1/slo/{slo_id}`.

### slos — each SLO object (SLOResponseData)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier of the SLO. | yes | hex string (20 chars) | Primary key. Present in our stored payloads. |
| `name` | string | Display name of the SLO. | yes | string | Present in our stored payloads. |
| `type` | string | The type of SLO, determining how good/bad events are counted. | yes | `monitor`, `metric`, `time_slice` | Present in our stored payloads (observed value: `"metric"`). |
| `description` | string | User-defined description of the SLO's purpose. | yes | string | May be null/absent if not set. |
| `tags` | array[string] | Tags attached to this SLO in `key:value` format. | yes | array[string] | Present in our stored payloads. |
| `thresholds` | array[SLOThreshold] | One or more threshold objects, each defining a timeframe and target. | yes | array | Present in our stored payloads. See SLOThreshold sub-table. |
| `created_at` | integer | Unix timestamp (seconds) of when the SLO was created. | yes | integer (Unix seconds) | Present in our stored payloads. |
| `modified_at` | integer | Unix timestamp (seconds) of the last modification. | yes | integer (Unix seconds) | |
| `creator` | object | The user who created this SLO. Same Creator shape as monitors. | yes | Creator object (email, handle, name) | |
| `monitor_ids` | array[integer] | For monitor-type SLOs: list of monitor IDs that make up the SLO scope. | yes | array[integer] | Required if `type = "monitor"`. Links to `monitors.id`. |
| `monitor_tags` | array[string] | For monitor-type SLOs: the union of tags from all referenced monitors. | yes | array[string] | Read-only; computed from the referenced monitors. |
| `groups` | array[string] | For monitor-type SLOs: up to 20 monitor groups that narrow the scope. | yes | array[string] | |
| `query` | object | For metric-type SLOs: the numerator and denominator metric queries. Superseded by `sli_specification` for new SLOs. | yes | ServiceLevelObjectiveQuery object | See sub-table below. |
| `sli_specification` | object | Generic SLI specification for time-slice and metric-type SLOs. Supersedes `query`. | yes | SLOSliSpec object | For newer metric and time-slice SLOs. |
| `target_threshold` | number | The primary target threshold value (the highest-timeframe target). | yes | float (e.g. `99.5`) | |
| `timeframe` | string | The primary timeframe. | yes | `7d`, `30d`, `90d`, `custom` | `"custom"` is only valid for querying SLO history, not for create/update. |
| `warning_threshold` | number | Optional warning target (must be greater than `target_threshold`). | yes | float | When exceeded, SLO is in a "warning" state. |
| `configured_alert_ids` | array[integer] | IDs of SLO alert monitors that reference this SLO. | yes | array[integer] | Only returned when `?with_configured_alert_ids=true` is passed. |

---

### slos.thresholds[n] (SLOThreshold object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `timeframe` | string | The rolling timeframe for this threshold. | **no** | `7d`, `30d`, `90d`, `custom` | Required. Present in our stored payloads (observed: `"30d"`). |
| `target` | number | The target percentage that must be achieved over the timeframe (0–100). | **no** | float (e.g. `99.5`) | Required. Present in our stored payloads (observed: `99.5`). |
| `target_display` | string | Formatted string representation of `target` showing significant decimals (e.g. `"99.50"`). | yes | string | Trailing zeros preserved for display precision. |
| `warning` | number | Optional warning percentage (must be less than `target`). | yes | float | |
| `warning_display` | string | Formatted string representation of `warning`. | yes | string | |

---

### slos.query (ServiceLevelObjectiveQuery object)

Only present on metric-type SLOs using the legacy `query` field (superseded by `sli_specification`).

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `numerator` | string | Datadog metric query for good (successful) events. | **no** | Datadog metric query string | Only sum aggregation supported to avoid averaging request counts. |
| `denominator` | string | Datadog metric query for total (valid) events. | **no** | Datadog metric query string | |

**Stored payload subset (our `integration_raw`):** Our stored SLOs contain: `id`, `name`, `type`, `tags`, `thresholds` (array with `timeframe` and `target`), `created_at`. Missing vs full API: `modified_at`, `creator`, `description`, `monitor_ids`, `monitor_tags`, `groups`, `query`, `sli_specification`, `target_threshold`, `timeframe`, `warning_threshold`, `configured_alert_ids`.

**Edge cases & exceptions (slos):**
- **Three distinct SLO types** have different required fields: `monitor` requires `monitor_ids`; `metric` requires `query` (legacy) or `sli_specification`; `time_slice` requires `sli_specification`.
- `timeframe` = `"custom"` is only valid when **querying SLO history** via `GET /api/v1/slo/{slo_id}/history`; it is not a valid value for creating/updating SLOs.
- `query` is superseded by `sli_specification` for metric SLOs. Older SLOs still use `query`; newer ones use `sli_specification`. Both may appear in the same org.
- `configured_alert_ids` is **not returned by default** — requires `?with_configured_alert_ids=true` query param.
- `target_threshold` and `timeframe` at the root level are populated from the **primary** (longest) threshold in `thresholds[]`. When multiple timeframes are configured (e.g. 7d + 30d), the root `timeframe` reflects the longest one.
- `warning_threshold` must be strictly greater than `target_threshold`.
- `groups` is limited to **20 monitor groups** maximum for monitor-type SLOs.
- `monitor_tags` is always included for monitor-type SLOs (read-only, computed from referenced monitors); it is absent for metric/time-slice SLOs.
- SLO history (burn rate, error budget remaining) is a **separate endpoint**: `GET /api/v1/slo/{slo_id}/history?from_ts=...&to_ts=...`.
- `created_at` and `modified_at` are **Unix epoch integers** (seconds), not ISO 8601 strings — different from most other Datadog objects which use ISO 8601.

**Source:** https://docs.datadoghq.com/api/latest/service-level-objectives/, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.SLOResponseData.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.SLOThreshold.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.ServiceLevelObjectiveQuery.html, https://datadoghq.dev/datadog-api-client-ruby/DatadogAPIClient/V1/SLOResponseData.html

---

## hosts — `GET /api/v1/hosts` (list)

A **Host** is an infrastructure node (virtual machine, physical server, container host, cloud instance) that is reporting data to Datadog. Hosts appear in the Infrastructure List and are associated with a Datadog Agent version, system metadata, integration apps, and tags. The list endpoint returns all active hosts (those that have reported in the last ~2 hours for standard hosts). The response is a `HostListResponse` with a `host_list` array.

### hosts top-level response envelope (HostListResponse)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `host_list` | array[Host] | Array of host objects. | no | array | Main data payload. |
| `total_returned` | integer | Number of hosts returned in this response (current page). | no | integer | |
| `total_matching` | integer | Total number of hosts matching the query. | no | integer | May exceed `total_returned` if paginated. |
| `next_link` | string | Link to the next page of results. | yes | URL string | Null when no more pages. |

### hosts — each element in `host_list` (Host object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | The numeric host ID assigned by Datadog. | yes | integer | Assigned by Datadog. |
| `name` | string | The host name as known to Datadog (canonical name). | yes | string | |
| `host_name` | string | The host's own reported hostname (from Agent). May differ from `name` if aliases are resolved. | yes | string | |
| `aws_name` | string | The AWS instance name/ID if this host is an AWS EC2 instance. | yes | string | Only populated for AWS hosts. |
| `aliases` | array[string] | All known alternative names/identifiers for this host (e.g. EC2 instance ID, UUID, FQDN). | yes | array[string] | Used for deduplication across integrations. |
| `apps` | array[string] | The Datadog integrations (apps) that are reporting metrics for this host (e.g. `"agent"`, `"ntp"`, `"infra"`, `"aws"`). | yes | array[string] | |
| `sources` | array[string] | Cloud provider or data source associated with this host (e.g. `"aws"`, `"azure"`, `"gcp"`, `"chef"`, `"datadog"`). | yes | array[string] | |
| `tags_by_source` | object | Dictionary of source name → list of tags. Keys are source names (e.g. `"Datadog Agent"`, `"AWS"`, `"Chef"`), values are arrays of `key:value` tag strings. | yes | `{[source: string]: string[]}` | Shows where each tag originated. |
| `is_muted` | boolean | Whether this host is currently muted (silenced) via a downtime or mute. | yes | boolean | |
| `mute_timeout` | integer | POSIX timestamp when the current mute expires. | yes | integer (Unix seconds) | Null if not muted or muted indefinitely. |
| `last_reported_time` | integer | POSIX timestamp of the last time this host reported a metric data point. | yes | integer (Unix seconds) | Hosts stop appearing after ~2 hours of no data (ephemeral). |
| `up` | boolean | `true` if the host is actively reporting and expected metrics are received; `false` or `???` (displayed as string) if no recent data. | yes | boolean | |
| `meta` | object | System metadata collected by the Datadog Agent on this host. | yes | HostMeta object | See sub-table below. |
| `metrics` | object | Recent performance metrics collected for this host. | yes | HostMetrics object | See sub-table below. |

---

### hosts.meta (HostMeta object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `agent_version` | string | The version of the Datadog Agent installed on the host (e.g. `"7.19.2"`). | yes | semver string | |
| `agent_checks` | array[array] | List of Agent checks running on the host. Each element is an array of check info. | yes | nested array | Schema is `[[check_name, instance_name, check_id, status, msg, ts], ...]`. |
| `cpu_cores` | integer | Number of CPU cores on the host. | yes | integer | |
| `gohai` | string | JSON string containing detailed system information collected by gohai (Datadog's system info tool). Includes CPU, filesystem, network, OS details. | yes | JSON string | Must be JSON-parsed to access nested fields. |
| `machine` | string | The machine architecture (e.g. `"x86_64"`, `"arm64"`). | yes | string | |
| `platform` | string | The OS platform (e.g. `"linux"`, `"windows"`, `"darwin"`). | yes | string | |
| `processor` | string | The processor description string. | yes | string | |
| `python_v` | string | The Python version running on the host's Agent (e.g. `"3.8.10"`). | yes | string | |
| `socket_fqdn` | string | The fully-qualified domain name (FQDN) of the host's network socket. | yes | string | |
| `socket_hostname` | string | The hostname as reported by the host's network socket. | yes | string | |
| `install_method` | object | How the Datadog Agent was installed on this host. | yes | HostMetaInstallMethod object | See sub-table below. |
| `mac_v` | array | Mac OS version information. | yes | array | Only populated on macOS hosts. |
| `nix_v` | array | Unix/Linux version information. | yes | array | |
| `win_v` | array | Windows version information. | yes | array | Only populated on Windows hosts. |
| `fbsd_v` | array | FreeBSD version information. | yes | array | Only populated on FreeBSD hosts. |

---

### hosts.meta.install_method (HostMetaInstallMethod object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `tool` | string | The tool/method used to install the Agent (e.g. `"install_script"`, `"chef"`, `"ansible"`, `"puppet"`, `"helm"`). | yes | string | |
| `tool_version` | string | The version of the install tool. | yes | string | |
| `installer_version` | string | The version of the installer package used. | yes | string | |

---

### hosts.metrics (HostMetrics object)

Snapshot of recent performance metrics. These are point-in-time values at the time of the API call, not time series.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `cpu` | number | Percentage of CPU used (everything except idle). | yes | float (0–100, percent) | |
| `iowait` | number | Percentage of CPU time spent waiting on I/O. Not reported on all platforms. | yes | float (0–100, percent) | Not available on Windows. |
| `load` | number | System load average over the last 15 minutes. | yes | float | Load average (Linux/Unix convention). |

**Edge cases & exceptions (hosts):**
- Hosts are **ephemeral** — they disappear from the Infrastructure List after approximately **2 hours** of not reporting data. The API will not return them in the list after that point. They reappear if the Agent resumes reporting.
- Pagination uses `start` (offset integer) and `count` (page size, default 100, max 1000) query params.
- The `filter` query param accepts a host search string (name, tag, source). The `sort_field` and `sort_dir` params control ordering.
- `meta.gohai` is a **JSON string** (not a parsed object) and must be `JSON.parse()`-d to access nested system details (disk, filesystem, memory, network, cpu details).
- `tags_by_source` keys are human-readable source names, not slugs. They can include `"Datadog Agent"`, `"AWS"`, `"Google Cloud Platform"`, `"Chef"`, `"Puppet"`, `"Ansible"`, `"Kubernetes"`, etc.
- `aliases` include values like EC2 instance IDs, Azure VM IDs, GCP instance IDs, and UUIDs — useful for cross-system host identity matching.
- Hosts that are muted via a downtime have `is_muted = true` and `mute_timeout` set. Muted hosts still appear in the list.
- The `up` field in the TypeScript client is a boolean, but the legacy UI may display `"???"` for hosts in an indeterminate state.
- The `meta.agent_checks` array structure is underdocumented; treat it as `any[][]`.
- Our ingestion does not store any hosts in `integration_raw` (count = 0 for the hosts stream) — the DLT research marks hosts as `full_refresh`.

**Source:** https://docs.datadoghq.com/api/latest/hosts/, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Host.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.HostMeta.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.HostMetrics.html, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.HostMetaInstallMethod.html, https://learn.microsoft.com/en-us/rest/api/datadog/monitors/list-hosts

---

## dashboards — `GET /api/v1/dashboard` (list)

A **Dashboard** is a visual board containing widgets (charts, text, event timelines, etc.) that display metrics, logs, traces, and other Datadog data. The list endpoint returns summary objects for all dashboards visible to the authenticated user. The full dashboard definition (with all widgets and their configurations) is only available via `GET /api/v1/dashboard/{dashboard_id}` — the list endpoint returns a trimmed `DashboardSummaryDefinition` object without the widget array.

### dashboards top-level response envelope

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `dashboards` | array[DashboardSummaryDefinition] | Array of dashboard summary objects. | no | array | |

### dashboards — each element (DashboardSummaryDefinition object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier of the dashboard. | yes | string (e.g. `"abc-def-ghi"`) | Primary key. Used to fetch the full dashboard. |
| `title` | string | The title of the dashboard as shown in the UI. | yes | string | |
| `description` | string | User-provided description of the dashboard. | yes | string | May be null if not set. |
| `url` | string | The relative URL path of the dashboard (e.g. `/dashboard/abc-def-ghi/my-dashboard`). | yes | string | Prefix with `https://app.datadoghq.com` to get full URL. |
| `author_handle` | string | The Datadog handle (username) of the user who created the dashboard. | yes | string | |
| `created_at` | datetime | ISO 8601 timestamp of when the dashboard was created. | yes | ISO 8601 string | |
| `modified_at` | datetime | ISO 8601 timestamp of when the dashboard was last modified. | yes | ISO 8601 string | Used as incremental cursor for this stream. |
| `layout_type` | string | The layout type of the dashboard, controlling how widgets are arranged. | yes | `ordered`, `free` | `"ordered"` = grid-based layout; `"free"` = free-placement (drag to position) layout. |
| `is_read_only` | boolean | **Deprecated.** Whether the dashboard is read-only. Use Restriction Policies API instead. | yes | boolean | Deprecated. Use the Restriction Policies API for access control. |

**Note on full dashboard object:** The `GET /api/v1/dashboard/{dashboard_id}` endpoint returns a full `Dashboard` object with the following additional fields not present in the list summary:
- `widgets` — array of widget objects (the full chart/visualization configuration). Very large and complex nested structure.
- `template_variables` — array of template variables for dashboard filtering.
- `template_variable_presets` — saved presets of template variable values.
- `notify_list` — list of handles to notify when dashboard is updated.
- `reflow_type` — reflow behavior for `"ordered"` layout (`"auto"` or `"fixed"`).
- `tags` — array of tags attached to the dashboard.
- `restricted_roles` — role UUIDs that can edit the dashboard.

**Stored payload subset (our `integration_raw`):** Our stored payload has **no records** for dashboards (stream count = 0 in the ingestion research notes — `environment_id` path issue). The DLT_INGESTION_RESEARCH.md notes that the dashboard endpoint uses `environment_id` (not `project_id`) and the catalog has the wrong path.

**Edge cases & exceptions (dashboards):**
- The **list endpoint returns summary objects only** — no `widgets`, no full configuration. The full dashboard requires a separate GET per `id`.
- `is_read_only` is **deprecated**. Datadog recommends the Restriction Policies API for access control. The field is still returned for backward compatibility.
- `layout_type` is **immutable after creation**. Changing from `"ordered"` to `"free"` requires recreating the dashboard.
- Dashboard `id` is a string in the format `"abc-def-ghi"` (dash-separated alphanumeric segments), not a UUID or integer.
- The `url` field is a **relative path**, not a full URL. Prepend the regional base (e.g. `https://app.datadoghq.com`) to construct the full URL.
- `created_at` and `modified_at` use **ISO 8601 strings** (unlike SLOs which use Unix integers).
- The list endpoint supports `?filter_shared=true` (show only shared dashboards) and `?filter_deleted=true` (show deleted/recoverable dashboards).
- Dashboards can be **shared** (publicly accessible via a link) — shared dashboards have an additional `share_token` and `sharing_access` in the full object, not present in the list summary.
- The `?with_tags=true` query param on the list endpoint adds `tags` to each summary object.
- Widget configuration within a full dashboard is an extremely large, deeply nested, and highly dynamic structure — widget type determines the widget configuration schema (dozens of widget types, each with different `definition` shapes).
- The ingestion catalog had a path error (using `environment_id` instead of the correct dashboard endpoint) — this is flagged in DLT_INGESTION_RESEARCH.md as the reason dashboards have 0 stored records.

**Source:** https://docs.datadoghq.com/api/latest/dashboards/, https://datadoghq.dev/datadog-api-client-typescript/classes/v1.DashboardSummaryDefinition.html, https://docs.datadoghq.com/dashboards/guide/is-read-only-deprecation/

---

## Cross-object relationships & identifiers

| Relationship | How it links | Notes |
|---|---|---|
| Monitor → Events | `events.attributes.attributes.monitor_id` (integer) = `monitors.id` | When a monitor fires, it posts an event with this field set. Multiple events per monitor over time. |
| SLO → Monitors | `slos.monitor_ids[]` (array of integers) = `monitors.id` | Monitor-type SLOs reference one or more monitors by ID. |
| Events → Hosts | `events.attributes.attributes.hostname` = `hosts.host_name` or `hosts.name` | Events can be associated with a host by name. Not a numeric foreign key — match by string. |
| Incidents → Monitors | Via `events.attributes.attributes.monitor_id` → incident declared from triggered monitor | No direct incident↔monitor foreign key in the API. The linkage is through the event that triggered the incident. |
| Dashboards → Monitors (via widgets) | Inside the full dashboard `widgets[].definition` — SLO widgets reference `slos.id`, monitor summary widgets reference `monitors.id` | Only present in the full dashboard GET, not the list summary. |
| Logs → Hosts | `logs.attributes.host` = `hosts.host_name` | String match only. |
| Logs → Services | `logs.attributes.service` | Matches APM service names; no direct foreign key to a service catalog object via this API. |

**ID stability notes:**
- `monitors.id` — **stable integer** — never changes for the lifetime of the monitor.
- `slos.id` — **stable hex string** — never changes.
- `incidents.id` — **stable UUID string** — `incidents.public_id` is the human-friendly sequential integer but the UUID `id` is the API key.
- `hosts.id` — **Datadog-assigned integer** — stable as long as the host is active, but can be reassigned if a host is decommissioned and a new host with the same name appears later. Prefer `host_name` + `aliases` for long-term identity.
- `dashboards.id` — **stable string** — the same ID is used in the URL.
- `events.id` — **string in v2, integer in v1** — not stable across API versions; use the v2 string form for new code.

---

## Integration-wide exceptions, gotchas & dynamic fields

**Dual API versions (v1 / v2):**
- Monitors, SLOs, Hosts, Dashboards are **v1 API** endpoints.
- Events, Logs, Incidents are **v2 API** endpoints.
- The two versions have different base paths, different authentication behavior, and sometimes different field names (snake_case vs camelCase varies by client library).
- Our stored event payloads have a hybrid shape — v2 envelope (`type`, string `id`) but v1-era attribute field names (`alert_type`, `text`, `date_happened` at root). This reflects how the seed data was generated.

**Regional base URLs:**
- US1: `https://api.datadoghq.com`
- US3: `https://us3.datadoghq.com`
- US5: `https://us5.datadoghq.com`
- EU1: `https://api.datadoghq.eu`
- AP1: `https://ap1.datadoghq.com`
- GOV: `https://api.ddog-gov.com`
The base URL must match the account's region or API calls fail. This is flagged in the ingestion research as a top risk.

**Rate limits:**
- All Datadog API endpoints enforce rate limits via `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `X-RateLimit-Period` headers.
- Limits vary by endpoint and organization plan. There are no fixed published numbers; always read headers.
- Events and Logs search can be rate-limited aggressively. Chunking time windows hourly is the recommended mitigation.

**Time window requirements:**
- **Events** (`/api/v2/events`): requires mandatory `filter.from` / `filter.to` time-window parameters. Cannot list all events without a window. Recommended chunk size: 1 hour.
- **Logs** (`POST /api/v2/logs/events/search`): requires `filter.from` / `filter.to`. Maximum window is configurable but practically limited by index retention.
- **Incidents**, **Monitors**, **Dashboards**, **SLOs**, **Hosts**: no mandatory time window; return all records with optional filtering.

**Client-side cursor streams (no server-side date filter):**
- Monitors, Incidents, Dashboards have no `updated_since`-style server parameter. Incremental sync must fetch all records and compare `modified` / `modified_at` against last cursor (client-side filter). This is O(all records) per sync run.

**Custom / dynamic fields:**
- `incidents.attributes.fields` — fully dynamic per-organization dictionary of property fields. Field names and valid values are configured in Incident Settings.
- `logs.attributes.attributes` — fully dynamic parsed log attributes. Schema is determined entirely by log parsing pipeline configuration. No fixed keys.
- `monitors.options.variables` — formula-based monitor queries allow a list of variable definitions; their shape is complex and type-dependent.
- `hosts.tags_by_source` — keys are dynamic source names depending on which integrations are active.
- `hosts.meta.gohai` — JSON string containing deeply nested system info; schema is OS-dependent.

**Timestamp format inconsistencies:**
- Most objects use **ISO 8601 strings** (monitors `created`/`modified`, incidents `created`/`modified`, logs `timestamp`, dashboards `created_at`/`modified_at`).
- SLOs use **Unix epoch integers** (seconds) for `created_at` and `modified_at`.
- Events use **Unix epoch integers** (seconds) for `date_happened` and `timestamp` in v1/v2 attributes.
- When comparing timestamps across objects, always normalize to a common format before comparing.

**Permission-gated fields:**
- `incidents` — the entire Incidents API requires the Incident Management product to be enabled.
- `slos.configured_alert_ids` — requires `?with_configured_alert_ids=true` query param.
- `monitors.state` — requires `?group_states=all` or explicit state query param.
- `monitors.matching_downtimes` — requires `?with_downtimes=true`.
- `hosts.metrics` — may be absent if the host is not reporting system metrics.
- Access to specific monitors, dashboards, and incidents can be restricted via RBAC (`restricted_roles`); the API returns 403 for resources the API key's app key doesn't have access to.

**Deprecations:**
- `monitors.options.new_host_delay` — deprecated; use `new_group_delay`.
- `monitors.options.locked` — deprecated; use `restricted_roles`.
- `dashboards.is_read_only` — deprecated; use Restriction Policies API.
- `slos.query` — superseded by `sli_specification` for new metric SLOs; still returned for legacy SLOs.

**Soft deletes:**
- Monitors have a `deleted` field (always `null` for active monitors). Deleted monitors can be listed for a recovery period with `?deleted=true`.
- Incidents can be archived (`archived` timestamp set); archived incidents still appear in list responses unless filtered out.
- Dashboards can be "trashed" and recovered; `?filter_deleted=true` lists recoverable dashboards.

**Pagination patterns (varies by endpoint):**
- Monitors: `start` (integer offset) + `count` (page size).
- Events v2: cursor-based via `page.cursor` (opaque string from `meta.page.after`).
- Logs: cursor-based via `page.cursor` (opaque string from `meta.page.after`). Max `page.limit` = 1000.
- Incidents: offset-based via `page[size]` + `page[offset]` with `meta.pagination.next_offset`.
- SLOs: `limit` + `offset` (integer-based).
- Hosts: `count` + `start` (integer offset).
- Dashboards: no pagination (full list returned in one call for most orgs).

---

## Sources

- https://docs.datadoghq.com/api/latest/ — Datadog API Reference root
- https://docs.datadoghq.com/api/latest/monitors/ — Monitors API
- https://docs.datadoghq.com/monitors/guide/monitor_api_options/ — Monitor options guide
- https://docs.datadoghq.com/api/latest/events/ — Events API
- https://docs.datadoghq.com/api/latest/logs/ — Logs API
- https://docs.datadoghq.com/api/latest/incidents/ — Incidents API
- https://docs.datadoghq.com/api/latest/service-level-objectives/ — SLOs API
- https://docs.datadoghq.com/api/latest/hosts/ — Hosts API
- https://docs.datadoghq.com/api/latest/dashboards/ — Dashboards API
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Monitor.html — Monitor TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorOptions.html — MonitorOptions TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorThresholds.html — MonitorThresholds TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorThresholdWindowOptions.html — ThresholdWindowOptions
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorOptionsAggregation.html — MonitorOptionsAggregation
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorOptionsSchedulingOptions.html — MonitorOptionsSchedulingOptions
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MonitorStateGroup.html — MonitorStateGroup
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.MatchingDowntime.html — MatchingDowntime
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Creator.html — Creator
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Event.html — v1 Event TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.EventResponse.html — v2 EventResponse
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.EventResponseAttributes.html — EventResponseAttributes
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.EventAttributes.html — EventAttributes (nested)
- https://datadoghq.dev/datadog-api-client-ruby/DatadogAPIClient/V2/EventAttributes.html — EventAttributes Ruby client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.Log.html — Log TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.LogAttributes.html — LogAttributes TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.IncidentResponseAttributes.html — IncidentResponseAttributes TypeScript client
- https://datadoghq.dev/datadog-api-client-ruby/DatadogAPIClient/V2/IncidentResponseAttributes.html — IncidentResponseAttributes Ruby client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.IncidentNonDatadogCreator.html — IncidentNonDatadogCreator
- https://datadoghq.dev/datadog-api-client-typescript/classes/v2.IncidentNotificationHandle.html — IncidentNotificationHandle
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.SLOResponseData.html — SLOResponseData TypeScript client
- https://datadoghq.dev/datadog-api-client-ruby/DatadogAPIClient/V1/SLOResponseData.html — SLOResponseData Ruby client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.SLOThreshold.html — SLOThreshold
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.ServiceLevelObjectiveQuery.html — ServiceLevelObjectiveQuery
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.Host.html — Host TypeScript client
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.HostMeta.html — HostMeta
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.HostMetrics.html — HostMetrics
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.HostMetaInstallMethod.html — HostMetaInstallMethod
- https://datadoghq.dev/datadog-api-client-typescript/classes/v1.DashboardSummaryDefinition.html — DashboardSummaryDefinition
- https://learn.microsoft.com/en-us/rest/api/datadog/monitors/list-hosts — Azure/Datadog Host List REST API
- https://github.com/DataDog/datadog-cloudformation-resources/blob/master/datadog-monitors-monitor-handler/datadog-monitors-monitor.json — Monitor type enum (CloudFormation)
- https://docs.datadoghq.com/logs/guide/access-your-log-data-programmatically/ — Logs API usage guide
- https://docs.datadoghq.com/getting_started/incident_management/ — Incident Management getting started
- https://docs.datadoghq.com/dashboards/guide/is-read-only-deprecation/ — Dashboard is_read_only deprecation
