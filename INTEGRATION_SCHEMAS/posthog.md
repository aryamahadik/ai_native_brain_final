# PostHog — API Data Schema

> PostHog is an open-source product analytics platform that captures user events, builds person profiles, evaluates feature flags, and stores analytical insights and dashboards. The private management API base URLs are **`https://us.posthog.com`** (US Cloud) and **`https://eu.posthog.com`** (EU Cloud); self-hosted instances use their own domain. Public capture-only endpoints use `https://us.i.posthog.com` / `https://eu.i.posthog.com`. All management endpoints are authenticated via a **Bearer token** (personal API key), sent as `Authorization: Bearer <key>` or in the request body as `personal_api_key`. All resource endpoints are scoped to a project (`:project_id`) or an environment (`:environment_id`); these two identifiers are numerically equal for single-environment projects but differ when multiple environments exist within one project. The core object model has three tiers: **Events** are the atomic unit (one user action); **Persons** aggregate events by `distinct_id` into user profiles; **Insights** and **Dashboards** are query-and-display objects built on top of events. **Feature Flags** control product behavior and are evaluated against Person properties; **Cohorts** are saved person segments used to gate feature flags or filter insights.

---

## events — `GET /api/projects/:project_id/events/`

An event is a single user interaction or system occurrence captured by a PostHog SDK or the capture API. Each event belongs to exactly one project, carries an event-name string, a `distinct_id` that links it to a person, an arbitrary `properties` bag, and a precise timestamp. This endpoint is **deprecated** as of 2024; PostHog recommends the Query API (`POST /api/projects/:project_id/query/`) or batch exports for bulk access. Pagination is offset-based with a hard ceiling of 50,000 on `offset`; the default time window is the last 24 hours and the maximum range is less than one year.

### Query parameters (events list)

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `after` | string (ISO 8601) | Return events after this timestamp | Inclusive |
| `before` | string (ISO 8601) | Return events before this timestamp | Inclusive |
| `distinct_id` | integer | Filter to events for this person's distinct_id | Passed as person numeric id |
| `event` | string | Filter by event name (e.g. `$pageview`, `purchase`) | Exact match |
| `format` | string | Response format | `"json"` (default) or `"csv"` |
| `include_person` | boolean | Expand `person` sub-object with full profile data | Defaults false; enlarges response |
| `limit` | integer | Page size | Default 100, max 300 |
| `offset` | integer | Pagination offset (row skip) | Hard cap 50,000 |
| `person_id` | integer | Filter to events belonging to this person by numeric id | Numeric person `id`, not `uuid` |
| `properties` | array of filter objects | Filter events by property values | Each item: `{key, value, operator, type}` |
| `select` | array of strings | Field projection | Reduces payload |
| `where` | array of HogQL expressions | Advanced HogQL filter clauses | Freeform SQL expressions |

### Response envelope (events list)

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `next` | string (URL) | URL for next page; `null` on last page | Yes |
| `previous` | string (URL) | URL for previous page; `null` on first page | Yes |
| `results` | array of Event objects | The event records | No |

### events.Event (object)

| Field | Type | Description | Nullable / Optional | Format / Notes |
|---|---|---|---|---|
| `id` | string | Unique event identifier | No | UUID v4 |
| `distinct_id` | string | User identifier that links this event to a person | No | Arbitrary string; may be anonymous UUID or app-assigned ID |
| `event` | string | Event name / type | No | Freeform string; PostHog built-ins start with `$` |
| `timestamp` | string (ISO 8601) | When the event occurred | No | UTC with timezone offset; e.g. `2026-05-23T20:27:35.895973+00:00` |
| `properties` | object | Bag of key-value pairs describing the event | No (object always present, may be empty `{}`) | Keys are strings; values any JSON scalar or nested object; see `events.properties` section |
| `person` | object | Reference or partial profile of the associated person | Yes | Shape depends on `include_person`; see `events.person` sub-object |
| `elements` | array of Element objects | DOM elements captured during autocapture (e.g. the clicked button) | Yes | Only present for `$autocapture` events; see `events.elements[]` section |
| `elements_chain` | string | Compressed string encoding of the elements hierarchy | Yes | PostHog internal format; used for toolbar and autocapture replay |

**Stored payload shape (atmos_kg, confirmed fields):** `id`, `distinct_id`, `event`, `timestamp`, `properties`, `person`. The `elements` and `elements_chain` fields were not present in sampled stored records, consistent with the dataset containing custom named events (not autocaptured clicks).

### events.person (sub-object)

When `include_person=false` (default), this is a minimal stub:

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `id` | string (UUID) | The person's UUID; links to the persons stream | No |

When `include_person=true`, the full person profile is inlined (same shape as the Persons API object — see the `persons` stream section for all fields).

### events.properties (object)

The `properties` field is an arbitrary key-value map. Keys prefixed with `$` are PostHog reserved/standard properties; all other keys are custom application properties.

**PostHog standard `$` properties (auto-set by SDKs):**

| Property Key | Type | Description |
|---|---|---|
| `$current_url` | string | Full URL of the page where the event was captured |
| `$pathname` | string | URL path only (without host or query) |
| `$host` | string | Hostname of the page |
| `$referrer` | string | Full URL of the referring page; `$direct` if none |
| `$referring_domain` | string | Hostname of the referrer |
| `$search_engine` | string | Search engine name if traffic came from a search engine |
| `$browser` | string | Browser name (e.g. `Chrome`, `Firefox`, `Safari`, `Edge`, `Opera`) |
| `$browser_version` | number | Browser major version number |
| `$os` | string | Operating system name (e.g. `Windows`, `Mac OS X`, `iOS`, `Android`) |
| `$os_version` | string | Operating system version string |
| `$device_type` | string | Device category: `Desktop`, `Mobile`, `Tablet` |
| `$screen_height` | integer | Full screen height in pixels |
| `$screen_width` | integer | Full screen width in pixels |
| `$viewport_height` | integer | Visible viewport height in pixels |
| `$viewport_width` | integer | Visible viewport width in pixels |
| `$lib` | string | SDK/library name that sent the event (e.g. `web`, `node`, `python`) |
| `$lib_version` | string | SDK version string |
| `$session_id` | string | Session identifier grouping events in one visit |
| `$window_id` | string | Window/tab identifier within a session |
| `$pageview_id` | string | Unique id for the pageview associated with this event |
| `$device_id` | string | Persistent anonymous device identifier |
| `$ip` | string | Client IP address (may be masked per project settings) |
| `$timestamp` | string (ISO 8601) | SDK-side capture timestamp (may differ from server `timestamp`) |
| `$event_type` | string | Interaction type for autocapture events (e.g. `click`, `change`, `submit`) |
| `$active_feature_flags` | array of strings | List of active feature flag keys at event time |
| `$feature/<flag-key>` | string or boolean | Variant or boolean value for each active feature flag |
| `$utm_source` | string | UTM source parameter |
| `$utm_medium` | string | UTM medium parameter |
| `$utm_campaign` | string | UTM campaign parameter |
| `$utm_term` | string | UTM term parameter |
| `$utm_content` | string | UTM content parameter |
| `$gclid` | string | Google click ID |
| `$fbclid` | string | Facebook click ID |
| `$msclkid` | string | Microsoft click ID |
| `$twclid` | string | Twitter click ID |
| `$process_person_profile` | boolean | When `false`, event was captured as anonymous (no person profile created) |
| `$set` | object | Person properties to set/update at event time |
| `$set_once` | object | Person properties to set only if not already set |
| `$unset` | array of strings | Person property keys to remove |
| `$groups` | object | Group assignments: `{group_type: group_key}` |
| `$group_type` | string | Group type identifier (max 400 chars) |
| `$group_key` | string | Group key identifier (max 400 chars) |
| `$group_set` | object | Group properties to update |
| `$geoip_city_name` | string | City derived from IP geolocation |
| `$geoip_country_name` | string | Country name from IP geolocation |
| `$geoip_country_code` | string | ISO 3166-1 alpha-2 country code |
| `$geoip_continent_name` | string | Continent name |
| `$geoip_continent_code` | string | Continent code |
| `$geoip_postal_code` | string | Postal/ZIP code from IP geolocation |
| `$geoip_time_zone` | string | IANA timezone from IP geolocation |

**PostHog reserved event names (built-in `event` values):**

| Event Name | Description |
|---|---|
| `$pageview` | Automatically captured page view (web SDK) |
| `$pageleave` | Automatically captured page leave (used for bounce rate, session duration) |
| `$autocapture` | Automatically captured user interaction (click, form change, submit) |
| `$identify` | User identification event (links anonymous ID to known ID) |
| `$create_alias` | Links two distinct IDs to the same person |
| `$groupidentify` | Creates or updates a group (organization, company, etc.) |
| `$screen` | Mobile screen view (equivalent of $pageview for mobile) |
| `$feature_flag_called` | Emitted when a feature flag is evaluated |
| `$exception` | Automatically captured JavaScript error or exception |
| `$web_vitals` | Web performance metrics (LCP, FID, CLS, FCP) captured automatically |

**Custom properties (project-specific):** Any key not starting with `$` is a custom property defined by the application. In the stored dataset: `checkout_version` (string, e.g. `v2.2.1V`), `promo_code` (string, e.g. `SAVE20`).

**Custom event names observed in stored dataset:** `add_to_cart`, `checkout_failed`, `pageview`, `product_view`, `purchase`.

### events.elements[] (array item — autocapture only)

Present only when `event = "$autocapture"`. Each object represents one DOM element in the path from the interaction target up to the document root.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `event` | string | The interaction type (e.g. `click`) | Yes |
| `text` | string | Visible text content of the element | Yes |
| `tag_name` | string | HTML tag name (e.g. `button`, `a`, `input`) | Yes |
| `attr_class` | array of strings | CSS classes applied to the element | Yes |
| `href` | string | The `href` attribute value (for anchor elements) | Yes |
| `attr_id` | string | The `id` attribute of the element | Yes |
| `nth_child` | integer | Position of this element among its parent's children (1-indexed) | Yes |
| `nth_of_type` | integer | Position among siblings of the same tag type | Yes |
| `attributes` | object | Any additional HTML attributes (data-*, aria-*, etc.) | Yes — may be `null` |
| `order` | integer | Z-order of this element in the captured elements chain (0 = the interaction target) | Yes |

**Edge cases & exceptions (events):**

- **Deprecation:** This endpoint is officially deprecated. PostHog recommends migrating bulk exports to CDP/Batch Exports and ad-hoc queries to `POST /api/projects/:project_id/query/` (HogQL). The offset cap (50,000) and 24-hour default window are hard constraints that cannot be bypassed.
- **Rate limits:** 60 requests/minute, 300/hour for the events/values endpoint class.
- **`person` field shape:** When `include_person=false`, `person` contains only `{id: "<uuid>"}`. Full profile data requires an additional flag; the two formats are structurally different (stub vs. full person object).
- **`properties` is dynamic:** No fixed schema. Every project may define entirely different keys. Standard `$`-prefixed keys are stable across projects; custom keys vary completely.
- **`elements` only on autocapture:** Non-autocapture events always have `elements: []` or `elements: null` and `elements_chain: ""`.
- **Timestamp drift:** `$timestamp` in properties is the SDK-side time; the top-level `timestamp` is server-side ingestion time. They may differ for offline batching or mobile apps.
- **Anonymous events:** When `$process_person_profile` is `false` in properties, no person profile is created or updated; `distinct_id` may be an anonymous UUID.
- **GeoIP properties:** Automatically added by PostHog at ingestion from the client IP; absent if the feature is disabled or IP is private/masked.
- **`$initial_` properties on persons** (not directly on events): Person profiles automatically capture `$initial_current_url`, `$initial_referrer`, `$initial_referring_domain`, `$initial_host`, `$initial_utm_*` at first identification, stored on the person via `$set_once` semantics.

**Source:** https://posthog.com/docs/api/events · https://posthog.com/docs/data/events · https://posthog.com/docs/product-analytics/autocapture · https://posthog.com/docs/data/anonymous-vs-identified-events

---

## persons — `GET /api/projects/:project_id/persons/`

A person record is a unified user profile that PostHog maintains by merging all events sharing the same `distinct_id` (or linked via `alias`). Each person has a stable numeric `id` and a UUID, a bag of custom `properties`, one or more `distinct_ids`, and timestamps. Persons are created automatically when an identified event is first received; anonymous-only users may not have a person profile. Pagination is cursor-based (the `next` URL contains an opaque cursor token).

### Query parameters (persons list)

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `distinct_id` | string | Return the person with this exact distinct_id | Returns at most one person |
| `email` | string | Search persons whose `properties.email` matches | Substring or exact depending on index |
| `format` | string | `"json"` (default) or `"csv"` | |
| `limit` | integer | Page size | Default 100 |
| `offset` | integer | Pagination offset | |
| `properties` | array of filter objects | Filter by person property values | Each item: `{key, value, operator, type}` |
| `search` | string | Full-text search over name, email, and distinct_ids | |

### Response envelope (persons list)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `next` | string (URL) | Cursor-based URL for next page; `null` on last page | Yes |
| `previous` | string (URL) | URL for previous page; `null` on first page | Yes |
| `count` | integer | Total number of matching persons (may be an estimate for large sets) | No |
| `results` | array of Person objects | The person records | No |

### persons.Person (object)

| Field | Type | Description | Nullable / Optional | Format / Notes |
|---|---|---|---|---|
| `id` | string (UUID) | Unique person identifier (the person's UUID) | No | UUID v4; e.g. `dcf63039-9137-453c-a0f5-89b467639846`. **Note:** The API docs show this as integer in some endpoints but our stored payloads confirm it is a UUID string for persons. Confirm against live API — official docs show `id` as integer in schema but the actual person UUID is in `uuid` field. |
| `uuid` | string (UUID) | Alternative UUID identifier | No | UUID v4; e.g. `924938a2-0d61-458d-9a01-e9d29ae9eabb`. Confirmed in stored payloads. |
| `name` | string | Display name derived from `properties.name` or `properties.email`, or from the first distinct_id | Yes | PostHog auto-generates this; may be `null` for anonymous persons without name/email properties |
| `distinct_ids` | array of strings | All distinct_ids associated with this person (login id, anonymous uuid, etc.) | No | Minimum one element; grows via `alias`/`identify` calls |
| `properties` | object | Arbitrary key-value map of person properties | Yes (object always present but may be `{}`) | See `persons.properties` section |
| `created_at` | string (ISO 8601) | Timestamp when the person profile was first created | No | UTC; e.g. `2026-04-08T15:16:51.013575+00:00` |
| `last_seen_at` | string (ISO 8601) | Timestamp of the most recent event associated with this person | Yes | UTC; may lag real-time by several minutes due to async processing |
| `is_identified` | boolean | Whether this person has been identified (via `identify()` or a non-anonymous event) | No | `true` = person has a known identity; `false` = person profile created but never explicitly identified. **Confirmed present in stored payloads.** |

**Stored payload shape (atmos_kg, confirmed):** `id` (UUID string), `uuid`, `name`, `distinct_ids`, `properties`, `created_at`, `is_identified`. `last_seen_at` is documented by the API but was not present in the sampled stored payloads (likely omitted by our ingestion logic).

### persons.properties (object)

Completely project-defined key-value map. Common standard keys auto-set by PostHog SDKs:

| Property Key | Type | Description |
|---|---|---|
| `email` | string | User's email address |
| `name` | string | User's display name |
| `$initial_current_url` | string | URL of the first page visited (set once, never overwritten) |
| `$initial_referrer` | string | Referring URL on first visit |
| `$initial_referring_domain` | string | Referring domain on first visit |
| `$initial_host` | string | Host of the first page visited |
| `$initial_pathname` | string | Path of the first page visited |
| `$initial_utm_source` | string | UTM source on first visit |
| `$initial_utm_medium` | string | UTM medium on first visit |
| `$initial_utm_campaign` | string | UTM campaign on first visit |
| `$initial_utm_content` | string | UTM content on first visit |
| `$initial_utm_term` | string | UTM term on first visit |
| `$geoip_city_name` | string | Last-known city from IP geolocation |
| `$geoip_country_name` | string | Last-known country name |
| `$geoip_country_code` | string | ISO 3166-1 alpha-2 country code |

**Observed in stored dataset:** `name`, `email`.

**Edge cases & exceptions (persons):**

- **`id` vs `uuid` confusion:** PostHog API schemas in some places document `id` as integer (the internal row PK) and separately expose `uuid` as the stable UUID. Our stored payloads show `id` is a UUID string, which corresponds to what the persons API actually returns as the primary identifier. When making API calls by id, use the numeric integer from `GET /persons/` list; the stored UUID is what our pipeline captures.
- **`is_identified` not in official schema examples** but confirmed present in stored payloads and documented behavior: anonymous-first persons have `is_identified=false`; after `identify()` call, it becomes `true`.
- **`last_seen_at` async:** Updated asynchronously; may not reflect events from the last few minutes.
- **Merging/aliasing:** When two persons are merged via `alias`, all distinct_ids are consolidated into one person record. The merged-away record is deleted; its `distinct_ids` move to the survivor.
- **Property ingestion order:** Properties are applied in ingestion order (server receipt time), NOT event timestamp order. Mobile batching can cause out-of-order property writes.
- **`$set` vs `$set_once`:** `$set` always overwrites; `$set_once` is a no-op if the key already exists. Both are applied at event ingestion time, not stored in the person object separately.
- **Persons with no profile:** Anonymous events (`$process_person_profile=false`) do not create person profiles. Those distinct_ids will not appear in the persons list.
- **Bulk delete:** `POST /persons/bulk_delete/` accepts up to 1,000 person IDs or distinct_ids per request.
- **Client-side cursor:** Persons endpoint has no server-side `updated_at` filter parameter; full scans are required for incremental sync (client-side cursor by `created_at`).
- **Rate limits:** CRUD endpoints: 480 requests/minute, 4,800/hour.

**Source:** https://posthog.com/docs/api/persons · https://posthog.com/docs/api/persons-2 · https://posthog.com/docs/api/persons-3 · https://posthog.com/docs/data/persons · https://posthog.com/docs/product-analytics/person-properties · https://posthog.com/docs/data/anonymous-vs-identified-events

---

## insights — `GET /api/projects/:project_id/insights/`

An insight is a saved analytical query — a named, stored configuration that defines how to visualize PostHog event data. Insights support seven types: Trends (time-series), Funnels (conversion), Retention, User Paths, Stickiness, Lifecycle, and SQL. Each insight can appear on multiple dashboards via `dashboard_tiles`. Insights carry two parallel query representations: a legacy `filters` object (the older format, still widely used) and the newer `query` object (HogQL-based node tree). Pagination is offset-based.

### Query parameters (insights list)

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `basic` | boolean | Return minimal fields only (no result, no query) | Speeds up list queries |
| `created_by` | integer | Filter by creator user id | |
| `created_date_from` | string (date) | Filter by creation date lower bound | |
| `created_date_to` | string (date) | Filter by creation date upper bound | |
| `dashboards` | integer | Filter to insights on a specific dashboard id | |
| `date_from` | string | Default date range start applied when fetching results | |
| `date_to` | string | Default date range end | |
| `favorited` | boolean | Filter to insights favorited by the current user | |
| `insight` | string | Filter by insight type | Enum: `FUNNELS`, `JSON`, `LIFECYCLE`, `PATHS`, `RETENTION`, `SQL`, `STICKINESS`, `TRENDS` |
| `last_viewed_date_from` | string (date) | Filter by when insight was last viewed | |
| `last_viewed_date_to` | string (date) | Filter by when insight was last viewed | |
| `refresh` | string | Cache behavior on result retrieval | `async`, `blocking`, `force_async`, `force_cache`, `lazy_async` |
| `saved` | boolean | Filter to saved (named) insights only | |
| `search` | string | Full-text search over insight names | |
| `short_id` | string | Retrieve by short_id | Returns single result |
| `tags` | array of strings | Filter by tag | |
| `user` | boolean | Filter to insights created by the current user | |
| `format` | string | `"json"` or `"csv"` | |
| `limit` | integer | Page size | Default 100 |
| `offset` | integer | Pagination offset | |

### Response envelope (insights list)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `next` | string (URL) | Next page URL | Yes |
| `previous` | string (URL) | Previous page URL | Yes |
| `count` | integer | Total matching insights | No |
| `results` | array of Insight objects | The insight records | No |

### insights.Insight (object)

| Field | Type | Description | Nullable / Optional | Format / Notes |
|---|---|---|---|---|
| `id` | integer | Numeric unique identifier | No | Integer PK |
| `short_id` | string | Short alphanumeric ID for shareable URLs (e.g. `eaedf509`) | No | 8 hex chars |
| `name` | string | User-assigned display name | Yes | `null` for unsaved/unnamed insights |
| `derived_name` | string | System-generated name based on the insight's configuration | Yes | Auto-generated when `name` is null |
| `description` | string | Free-text description | Yes | |
| `order` | integer | Display order on dashboard | Yes | |
| `deleted` | boolean | Soft-delete flag | No | Deleted insights hidden from default list |
| `created_at` | string (ISO 8601) | Creation timestamp | No | UTC |
| `updated_at` | string (ISO 8601) | Last modification timestamp | No | UTC |
| `last_modified_at` | string (ISO 8601) | Alias for `updated_at` | No | UTC |
| `created_by` | object | User who created the insight | Yes | See `insights.User` sub-object |
| `last_modified_by` | object | User who last modified the insight | Yes | See `insights.User` sub-object |
| `favorited` | boolean | Whether the current API user has favorited this insight | No | Per-user flag |
| `tags` | array of strings | Organizational tags | No | May be empty array |
| `filters` | object | Legacy query configuration (insight type-specific) | Yes | See `insights.filters` sub-object. Present on older insights; newer insights use `query` instead |
| `query` | object | New HogQL-based query node tree | Yes | See `insights.query` sub-object. `null` for legacy-format insights |
| `result` | any | Computed query result | Yes | Shape depends on insight type; `null` when not yet computed or stale |
| `hasMore` | boolean | Whether the result has been paginated | Yes | Used when results exceed row limit |
| `columns` | array of strings | Column names for table-format results | Yes | |
| `types` | array | Data type annotations for result columns | Yes | |
| `hogql` | string | The HogQL query string equivalent of this insight | Yes | For debugging/export; may be `null` for legacy insights |
| `last_refresh` | string (ISO 8601) | When the result was last computed | Yes | `null` if never refreshed |
| `cache_target_age` | string (ISO 8601) | Target freshness age for the cache | Yes | |
| `next_allowed_client_refresh` | string (ISO 8601) | Earliest time a client may request a refresh | Yes | Rate-limits client-triggered refreshes |
| `is_cached` | boolean | Whether the current `result` is from cache | Yes | |
| `query_status` | object | Async query execution status | Yes | `null` for synchronous/cached results |
| `dashboards` | array of integers | IDs of dashboards this insight appears on | No | May be empty |
| `dashboard_tiles` | array of objects | Tile references with dashboard context | No | See `insights.DashboardTile` sub-object |
| `timezone` | string | Timezone used when computing this insight | Yes | IANA timezone string (e.g. `UTC`, `America/New_York`) |
| `is_sample` | boolean | Whether this is a PostHog sample/demo insight | No | `true` for built-in examples |
| `effective_restriction_level` | integer | Computed access restriction level | No | See restriction level enum under dashboards |
| `effective_privilege_level` | integer | Computed privilege level for current user | No | `37`=editor, `21`=viewer |
| `user_access_level` | string | Current user's access tier | No | `"editor"`, `"viewer"`, `"none"` |
| `last_viewed_at` | string (ISO 8601) | When the current user last viewed this insight | Yes | Per-user |
| `search_match_type` | string | How this insight matched the current search query | Yes | Present only in search contexts |
| `resolved_date_range` | object | Computed absolute date range for relative date expressions | Yes | See `insights.resolved_date_range` |
| `alerts` | array | Alert configurations attached to this insight | Yes | |
| `_create_in_folder` | string | Folder path for creation (write-only convenience field) | Yes | Not stored; used only during POST |

**Stored payload shape (atmos_kg, confirmed fields):** `id`, `name`, `short_id`, `filters` (with `insight` key only in samples — e.g. `{"insight":"FUNNELS"}`), `created_at`, `updated_at`, `created_by` (with `first_name` only). Many full-API fields are absent from our ingestion subset.

### insights.filters (sub-object — legacy format)

The `filters` object is insight-type-specific. All types share some common fields:

**Common filter fields (all insight types):**

| Field | Type | Description | Nullable |
|---|---|---|---|
| `insight` | string | Insight type identifier | No | Enum: `TRENDS`, `FUNNELS`, `RETENTION`, `PATHS`, `STICKINESS`, `LIFECYCLE`, `SQL`, `JSON` |
| `date_from` | string | Start of the date range; relative (e.g. `-7d`, `-1m`) or absolute ISO date | Yes |
| `date_to` | string | End of the date range | Yes |
| `filter_test_accounts` | boolean | Whether to exclude test account traffic (defined in project settings) | Yes |
| `properties` | array of filter objects | Global property filters applied to all series | Yes |
| `breakdown` | string | Property key to break results down by | Yes |
| `breakdown_type` | string | Type of the breakdown property | Yes | Enum: `event`, `person`, `session`, `group`, `hogql`, `cohort`, `data_warehouse` |
| `breakdown_value` | string or integer | Specific breakdown value filter | Yes |
| `interval` | string | Aggregation time bucket | Yes | Enum: `hour`, `day`, `week`, `month` |
| `sampling_factor` | number | Sampling ratio (0-1) for large datasets | Yes |
| `events` | array | Series definitions (for Trends, Funnels, Stickiness, Lifecycle) | Yes | See `insights.EventSeries` |
| `actions` | array | Series definitions using saved actions | Yes |

**Trends-specific filter fields (`"insight": "TRENDS"`):**

| Field | Type | Description | Nullable |
|---|---|---|---|
| `display` | string | Visualization type | Yes | Enum: `ActionsLineGraph`, `ActionsLineGraphCumulative`, `ActionsTable`, `ActionsPie`, `ActionsBar`, `ActionsBarValue`, `WorldMap`, `BoldNumber` |
| `formula` | string | Formula combining multiple series (e.g. `A/B`) | Yes |
| `compare` | boolean | Show comparison against previous period | Yes |
| `compare_to` | string | Period to compare against | Yes |
| `show_values_on_series` | boolean | Display data labels on chart | Yes |

**Funnels-specific filter fields (`"insight": "FUNNELS"`):**

| Field | Type | Description | Nullable |
|---|---|---|---|
| `funnel_viz_type` | string | Funnel visualization type | Yes | Enum: `steps`, `trends`, `time_to_convert` |
| `funnel_window_interval` | integer | Conversion window size | Yes |
| `funnel_window_interval_unit` | string | Conversion window unit | Yes | Enum: `minute`, `hour`, `day`, `week`, `month` |
| `funnel_order_type` | string | Step ordering requirement | Yes | Enum: `ordered`, `unordered`, `strict` |
| `funnel_step_reference` | string | What to use as the reference for step rates | Yes | Enum: `total`, `previous` |
| `exclusions` | array | Events that disqualify a user from conversion | Yes |
| `breakdown_attribution_type` | string | Which step the breakdown property is attributed to | Yes | Enum: `first_touch`, `last_touch`, `all_steps`, `step` |

**Retention-specific filter fields (`"insight": "RETENTION"`):**

| Field | Type | Description | Nullable |
|---|---|---|---|
| `retention_type` | string | Cohort-based or event-based retention | Yes | Enum: `retention_recurring`, `retention_first_time` |
| `total_intervals` | integer | Number of time periods to show | Yes |
| `returning_entity` | object | Event definition for "returning" (repeat) action | Yes |
| `target_entity` | object | Event definition for the initial (qualifying) action | Yes |

**Paths-specific filter fields (`"insight": "PATHS"`):**

| Field | Type | Description | Nullable |
|---|---|---|---|
| `path_type` | string | What events to include in the path | Yes | Enum: `$pageview`, `$screen`, `$autocapture`, `custom_event` |
| `include_event_types` | array of strings | Event types to include in path analysis | Yes |
| `start_point` | string | Force path to start from this event | Yes |
| `end_point` | string | Force path to end at this event | Yes |
| `paths_hogql_expression` | string | HogQL expression for custom path node labeling | Yes |
| `funnel_paths` | string | Mode for paths after/before a funnel step | Yes | Enum: `funnel_path_before_step`, `funnel_path_between_steps`, `funnel_path_after_step` |
| `edge_limit` | integer | Maximum number of path edges to return | Yes |
| `min_edge_weight` | integer | Minimum edge weight to include | Yes |
| `max_edge_weight` | integer | Maximum edge weight to include | Yes |

### insights.EventSeries (filter sub-object)

Each item in `filters.events` array:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | string | Event name (e.g. `$pageview`, `purchase`) | Yes — `null` means "all events" |
| `type` | string | Entity type | No | Always `"events"` for events; `"actions"` for saved actions |
| `name` | string | Display name for the series | Yes |
| `custom_name` | string | Override name shown in charts | Yes |
| `order` | integer | Series order (0-indexed) for funnel steps | Yes |
| `math` | string | Aggregation function | Yes | Enum: `total`, `dau`, `weekly_active`, `monthly_active`, `unique_group`, `unique_session`, `sum`, `min`, `max`, `avg`, `median`, `p90`, `p95`, `p99`, `min_count_per_actor`, `max_count_per_actor`, `avg_count_per_actor`, `median_count_per_actor`, `hogql` |
| `math_property` | string | Property to aggregate for sum/min/max/avg/percentile | Yes |
| `math_hogql` | string | HogQL expression for `hogql` math mode | Yes |
| `math_group_type_index` | integer | Group type index for unique_group math | Yes |
| `properties` | array | Inline property filters for this series only | Yes |

### insights.query (sub-object — new HogQL format)

The `query` field contains a HogQL node tree. Top-level is an `InsightVizNode`:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `kind` | string | Always `"InsightVizNode"` | No |
| `source` | object | The underlying data query (e.g. `TrendsQuery`, `FunnelsQuery`) | No |
| `full` | boolean | Whether to show full insight UI | Yes |
| `embedded` | boolean | Embedded display mode | Yes |
| `showFilters` | boolean | Show filter UI | Yes |
| `showHeader` | boolean | Show insight header | Yes |
| `showResults` | boolean | Show results section | Yes |
| `showLastComputation` | boolean | Show last refresh time | Yes |
| `showTable` | boolean | Show data table | Yes |
| `hidePersonsModal` | boolean | Suppress persons drilldown modal | Yes |

The `source` object `kind` field can be: `TrendsQuery`, `FunnelsQuery`, `RetentionQuery`, `PathsQuery`, `StickinessQuery`, `LifecycleQuery`, `HogQLQuery`, `CalendarHeatmapQuery`.

### insights.User (sub-object — created_by / last_modified_by)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | User's numeric ID | No |
| `uuid` | string (UUID) | User's UUID | No |
| `distinct_id` | string | User's PostHog distinct_id | No |
| `first_name` | string | First name | Yes |
| `last_name` | string | Last name | Yes |
| `email` | string | Email address | No |
| `is_email_verified` | boolean | Whether email is verified | Yes |
| `hedgehog_config` | object | UI avatar/theme customization object | Yes |
| `role_at_organization` | string | Self-reported role (e.g. `"engineering"`, `"product"`, `"founder"`) | Yes |

**Stored payload (atmos_kg):** `created_by` only contains `{first_name}` — a very minimal subset of the full User object. The full User shape is returned by the live API.

### insights.DashboardTile (sub-object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Tile numeric ID | No |
| `dashboard_id` | integer | Parent dashboard ID | No |
| `deleted` | boolean | Whether this tile placement has been deleted | Yes |

### insights.resolved_date_range (sub-object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `date_from` | string (ISO 8601) | Computed absolute start date | Yes |
| `date_to` | string (ISO 8601) | Computed absolute end date | Yes |

**Edge cases & exceptions (insights):**

- **Legacy `filters` vs new `query`:** Older insights use the `filters` object; newer insights created since ~2024 use the `query` node tree. Both may be populated simultaneously during a transition period. Prefer `query` for new integrations.
- **`result` field shape varies by type:** TRENDS result is an array of series objects with `data[]` arrays; FUNNELS result is an array of funnel step objects with `count` and `average_conversion_time`; RETENTION result is a matrix; PATHS result is a graph. SQL result is `{columns: [], results: [], types: []}`. None of these shapes are fixed-schema.
- **`result` may be `null`:** Freshly created insights, stale-cache insights, and async-queued insights return `null` for `result`. Use the `refresh` parameter to force computation.
- **`query_status`:** When `refresh=async`, computation happens in the background; `query_status` tracks progress: `{id, complete, error, start_time, end_time, results}`.
- **`derived_name` vs `name`:** If `name` is null, the UI shows `derived_name` (auto-generated from the filter configuration). Both may be null for never-named insights.
- **`is_sample`:** PostHog ships with sample insights in new projects; `is_sample=true` means the result uses demo data, not real project data.
- **`hogql` field:** A read-only HogQL string representation. Useful for debugging but not for re-executing (use the Query API for that).
- **Pagination of `result`:** Some insight types with large results use `hasMore=true` and paginate via separate API calls; the results field is then partial.
- **`_create_in_folder`:** Write-only field used when creating insights to place them in a folder. Never returned in GET responses.
- **Client-side cursor only:** No server-side `updated_at` filter; incremental sync requires client-side cursor on `updated_at`.

**Source:** https://posthog.com/docs/api/insights · https://posthog.com/docs/api/insights-3 · https://posthog.com/docs/product-analytics/insights

---

## feature_flags — `GET /api/projects/:project_id/feature_flags/`

A feature flag is a named boolean or multivariate switch that PostHog evaluates in real time for each user. Feature flags support four modes: boolean (on/off), multivariate (multiple named variants with rollout percentages), remote config (static payload for all users), and experiment (linked to an A/B test). Release conditions target users by person properties, cohort membership, or group properties; each condition group has its own rollout percentage. Payloads attach arbitrary JSON to flag results. This endpoint requires the `feature_flag:read` scope.

### Query parameters (feature_flags list)

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `format` | string | `"json"` or `"csv"` | |
| `limit` | integer | Page size | Default 100 |
| `offset` | integer | Pagination offset | |

### Response envelope (feature_flags list)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `next` | string (URL) | Next page URL | Yes |
| `previous` | string (URL) | Previous page URL | Yes |
| `count` | integer | Total flags | No |
| `results` | array of FeatureFlag objects | The flag records | No |

### feature_flags.FeatureFlag (object)

| Field | Type | Description | Nullable / Optional | Format / Notes |
|---|---|---|---|---|
| `id` | integer | Numeric unique identifier | No | Integer PK |
| `key` | string | Stable programmatic identifier used in code (e.g. `new-checkout-flow`) | No | Snake_case or kebab-case; unique per project |
| `name` | string | Human-readable display name | Yes | Free text |
| `active` | boolean | Whether the flag is currently enabled | No | `false` = disabled for all users regardless of conditions |
| `deleted` | boolean | Soft-delete flag | No | Deleted flags excluded from default list and evaluation |
| `filters` | object | Targeting and rollout configuration | No | See `feature_flags.filters` sub-object |
| `created_at` | string (ISO 8601) | Creation timestamp | No | UTC |
| `updated_at` | string (ISO 8601) | Last modification timestamp | No | UTC |
| `created_by` | object | User who created the flag | Yes | See `insights.User` sub-object (same structure) |
| `last_modified_by` | object | User who last modified the flag | Yes | Same User structure |
| `version` | integer | Version counter; incremented on every change | No | Starts at 1 |
| `last_called_at` | string (ISO 8601) | When this flag was last evaluated for any user | Yes | Updated asynchronously |
| `can_edit` | boolean | Whether the current API user can edit this flag | No | |
| `user_access_level` | string | Current user's access level | No | `"editor"`, `"viewer"`, `"none"` |
| `ensure_experience_continuity` | boolean | When `true`, PostHog persists flag assignments across anonymous→identified transitions so users see the same variant before and after login | Yes — `null` defaults to `false` | |
| `rollback_conditions` | any | Configuration defining automatic rollback triggers | Yes | `null` when not configured; shape is project/experiment-specific |
| `performed_rollback` | boolean | Whether an automatic rollback has been executed | Yes — `null` | |
| `status` | string | Current operational state | Yes | Enum: `"active"`, `"STALE"`, `"false"` (disabled) |
| `is_remote_configuration` | boolean | Whether this is a Remote Config flag (always returns same payload for all users) | Yes | |
| `has_encrypted_payloads` | boolean | Whether payloads are encrypted | Yes | |
| `has_enriched_analytics` | boolean | Whether enriched flag call analytics are enabled | Yes | |
| `creation_context` | string | How/where the flag was created | Yes | E.g. `"feature_flags"` |
| `evaluation_runtime` | string | Where the flag should be evaluated | Yes | Enum: `"server"`, `"client"`, `"both"` |
| `evaluation_contexts` | array | Application contexts where this flag is valid | Yes | Array of context descriptor objects |
| `bucketing_identifier` | string | Which user property to use for rollout bucketing | Yes | Default is `distinct_id`; can be set to a person/group property |
| `tags` | array of strings | Organizational tags | No | May be empty |
| `experiment_set` | array of integers | IDs of experiments that use this flag | No | May be empty |
| `experiment_set_metadata` | array | Experiment metadata objects | Yes | |
| `surveys` | object | Connected survey configurations | Yes | |
| `features` | object | Associated early access feature configurations | Yes | |
| `analytics_dashboards` | array of integers | Dashboard IDs with flag analytics | No | |
| `usage_dashboard` | integer | ID of the primary usage analytics dashboard | Yes | Auto-created when flag is created (if `_should_create_usage_dashboard=true`) |
| `is_used_in_replay_settings` | boolean | Whether this flag controls session replay | Yes | |
| `_create_in_folder` | string | Folder path (write-only, creation only) | Yes | Not returned in GET |
| `_should_create_usage_dashboard` | boolean | Whether to auto-create a usage dashboard (write-only) | Yes | Not returned in GET |

**Stored payload shape (atmos_kg, confirmed fields):** `id`, `key`, `name`, `active`, `filters` (with `groups` array where each group contains only `rollout_percentage`), `created_at`, `updated_at`, `created_by` (with `first_name` only). Many full-API fields are absent from the stored subset.

### feature_flags.filters (sub-object)

The `filters` object contains all targeting configuration:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `groups` | array of ConditionGroup objects | Ordered list of condition sets; a user matches if ANY group matches | No — always present (may be empty array) |
| `multivariate` | object | Variant definitions for multivariate flags | Yes — `null` for boolean flags |
| `payloads` | object | JSON payloads keyed by variant key | Yes |
| `aggregation_group_type_index` | integer | Group type index for group-based flags | Yes |
| `super_groups` | array | Holdout/super-groups for experiment holdouts | Yes |

### feature_flags.filters.groups[] (ConditionGroup object)

Each condition group is a set of rules that must ALL be satisfied (AND logic); users matching ANY group (OR logic) receive the flag.

| Field | Type | Description | Nullable |
|---|---|---|---|
| `properties` | array of PropertyFilter objects | Person/group property conditions; all must match (AND) | Yes — `null` or absent means "match all users" |
| `rollout_percentage` | number | Percentage (0-100, up to 2 decimal places) of matching users who receive the flag | Yes — `null` or absent means 100% |
| `variant` | string | Force users matching this group to a specific variant | Yes — `null` for random variant assignment |

### feature_flags.filters.groups[].properties[] (PropertyFilter object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `key` | string | Property name to filter on | No |
| `value` | any | Value(s) to compare against | No | May be string, number, array of strings, cohort id |
| `operator` | string | Comparison operator | No | Enum: `exact`, `is_not`, `icontains`, `not_icontains`, `regex`, `not_regex`, `gt`, `lt`, `gte`, `lte`, `is_set`, `is_not_set`, `is_date_before`, `is_date_after`, `between`, `not_between`, `minimum`, `maximum` |
| `type` | string | Type of the property source | No | Enum: `person` (person profile), `event` (event property), `cohort` (cohort membership), `group` (group property), `session` (session property), `element` (DOM element) |
| `negation` | boolean | Invert the condition | Yes | Default `false` |

### feature_flags.filters.multivariate (sub-object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `variants` | array of Variant objects | The named variants | No |

### feature_flags.filters.multivariate.variants[] (Variant object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `key` | string | Stable variant identifier returned by SDK evaluation (e.g. `control`, `test`, `variant-a`) | No |
| `name` | string | Display name for the variant | Yes |
| `rollout_percentage` | number | Percentage of users in the flag's qualified audience assigned to this variant | No | All variants' percentages should sum to 100 |

### feature_flags.filters.payloads (sub-object)

A plain object keyed by variant key (for multivariate flags) or by `"true"` (for boolean flags). Each value is any valid JSON:

```json
{
  "control": {"discount": 0},
  "test": {"discount": 10, "banner": "Save 10%"},
  "true": {"config": "some-value"}
}
```

**Edge cases & exceptions (feature_flags):**

- **Boolean vs multivariate vs remote_config:** Boolean flags have `filters.multivariate=null` and return `true`/`false`. Multivariate flags have `filters.multivariate.variants` and return a variant key string. Remote config flags always return the same payload for all users. Experiment flags are linked via `experiment_set`.
- **`rollout_percentage` decimal precision:** Supports up to 2 decimal places (e.g. `0.15`, `33.33`); minimum is `0.01%`.
- **`ensure_experience_continuity`:** When `true`, PostHog sends `$anon_distinct_id` on the first `identify()` call so the server can look up pre-identification flag assignments and maintain consistency.
- **`bucketing_identifier`:** By default, rollout bucketing uses `distinct_id` (so the same user always gets the same variant). Can be overridden to a person or group property (e.g. `email`) so bucketing is by property value, not by session.
- **`last_called_at`:** Updated asynchronously in the background; may lag by minutes.
- **Evaluation result format (flags eval endpoint):** The `/api/flags/?v=2` evaluation endpoint (not this management endpoint) returns `{featureFlags: {key: value}, featureFlagPayloads: {key: payload}, errorsWhileComputingFlags: bool}`.
- **Holdout groups:** Experiment holdouts return variant strings formatted as `"holdout-{id}"`.
- **Quota limiting:** When quota is exceeded, the flags eval endpoint returns `quotaLimited: ["feature_flags"]` with an empty flags object.
- **`status` field:** `"STALE"` is set by PostHog when a flag hasn't been evaluated in a long time; `"false"` indicates it was explicitly disabled.
- **`evaluation_contexts`:** An array of context descriptor objects; not fully documented — may contain `{kind, key}` or similar shapes. Mark as unconfirmed until tested against live API.
- **Rate limit for local evaluation:** 600 requests/minute for the local evaluation endpoint (downloading all flag definitions for server-side evaluation).
- **Client-side cursor only:** No server-side date filter on the list endpoint; incremental sync requires client-side cursor on `updated_at`.

**Source:** https://posthog.com/docs/api/feature-flags · https://posthog.com/docs/feature-flags/creating-feature-flags · https://posthog.com/docs/api/flags · https://posthog.com/tutorials/api-feature-flags

---

## cohorts — `GET /api/projects/:project_id/cohorts/`

A cohort is a saved segment of persons defined by behavioral or property conditions, or as a static list. Cohorts are used to gate feature flags, filter insights, target surveys, and run experiments. Dynamic (behavioral) cohorts are recalculated asynchronously on a schedule; static cohorts are fixed lists. This endpoint requires `cohort:read` scope.

### Query parameters (cohorts list)

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `basic` | boolean | Return minimal fields (no count, no filters detail) | Speeds up list queries |
| `hide_behavioral_cohorts` | boolean | Exclude behavioral cohorts from results | Returns only static cohorts |
| `limit` | integer | Page size | Default 100 |
| `offset` | integer | Pagination offset | |

### Response envelope (cohorts list)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `next` | string (URL) | Next page URL | Yes |
| `previous` | string (URL) | Previous page URL | Yes |
| `count` | integer | Total cohorts | No |
| `results` | array of Cohort objects | The cohort records | No |

### cohorts.Cohort (object)

| Field | Type | Description | Nullable / Optional | Format / Notes |
|---|---|---|---|---|
| `id` | integer | Numeric unique identifier | No | Integer PK |
| `name` | string | Display name for the cohort | Yes | |
| `description` | string | Free-text description | No | Empty string if not set |
| `deleted` | boolean | Soft-delete flag | No | |
| `is_static` | boolean | Whether this is a static (fixed list) or dynamic (computed) cohort | No | `true` = static list; `false` = computed from `filters` |
| `cohort_type` | string | Cohort category | No | Enum: `"static"`, `"behavioral"`. Redundant with `is_static` but provides string label |
| `count` | integer | Current number of persons matching this cohort | No | Updated after each calculation; may be 0 if never calculated |
| `filters` | object | Behavioral condition definition (for dynamic cohorts) | Yes — `null` for static cohorts | See `cohorts.filters` sub-object |
| `query` | object | HogQL-based query definition (alternative to legacy `filters`) | Yes — `null` for most cohorts | |
| `groups` | any | Legacy grouping definition (deprecated, superseded by `filters`) | Yes | `null` in modern cohorts |
| `version` | integer | Current version counter | No | Incremented on each recalculation |
| `pending_version` | integer | Version of in-progress recalculation | No | Equals `version` when no recalculation in progress |
| `is_calculating` | boolean | Whether a recalculation is currently running | No | Poll this to know when count will be updated |
| `errors_calculating` | integer | Count of consecutive calculation failures | No | |
| `last_error_message` | string | Most recent calculation error message | Yes | `null` when no errors |
| `created_at` | string (ISO 8601) | Creation timestamp | No | UTC |
| `last_calculation` | string (ISO 8601) | When the cohort was last successfully recalculated | Yes | `null` if never calculated |
| `last_backfill_person_properties_at` | string (ISO 8601) | When person properties were last backfilled for cohort members | Yes | |
| `created_by` | object | User who created the cohort | Yes | See `insights.User` sub-object (same structure) |
| `experiment_set` | array of integers | IDs of experiments that reference this cohort | No | May be empty |
| `_create_in_folder` | string | Folder path for creation (write-only) | Yes | |
| `_create_static_person_ids` | array of integers or UUIDs | Person IDs to include when creating a static cohort (write-only) | Yes | Not returned in GET |

### cohorts.filters (sub-object — behavioral cohorts only)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `properties` | object | Root condition container | No |
| `properties.type` | string | Logical combinator | No | Always `"AND"` — all top-level conditions must match |
| `properties.values` | array of ConditionValue objects | List of conditions | No |

### cohorts.filters.properties.values[] (ConditionValue object)

Each item is a condition that a person must satisfy. The `type` field determines which other fields apply:

| Field | Type | Description | Nullable | Present when |
|---|---|---|---|---|
| `type` | string | Condition category | No | Always | Enum: `"person"` (property condition), `"behavioral"` (event-based), `"cohort"` (nested cohort membership) |
| `key` | string | Property key or event name | Yes | `type=person` or `type=behavioral` |
| `value` | any | Value to compare against | Yes | `type=person`; or cohort id for `type=cohort` |
| `event_type` | string | Entity type for behavioral conditions | Yes | `type=behavioral` | Enum: `"events"`, `"actions"` |
| `operator` | string | Comparison operator for person property conditions | Yes | `type=person` | Enum: `exact`, `is_not`, `icontains`, `not_icontains`, `regex`, `not_regex`, `gt`, `lt`, `gte`, `lte`, `is_set`, `is_not_set`, `is_date_before`, `is_date_after`, `between`, `not_between`, `minimum`, `maximum` |
| `operator_value` | any | Secondary value for range operators | Yes | `between`, `not_between` |
| `negation` | boolean | Invert this condition | Yes | All types; default `false` |
| `time_value` | integer | Time window size | Yes | `type=behavioral` |
| `time_interval` | string | Time window unit | Yes | `type=behavioral` | Enum: `"day"`, `"week"`, `"month"`, `"year"` |
| `seq_time_interval` | string | Sequence time window unit | Yes | Sequential behavioral conditions |
| `seq_time_value` | integer | Sequence time window size | Yes | Sequential behavioral conditions |
| `seq_event` | string | Second event in a sequence condition | Yes | Sequential behavioral conditions |
| `seq_event_type` | string | Entity type for sequence event | Yes | Sequential behavioral conditions |
| `total_periods` | integer | Number of time periods for recurring conditions | Yes | Stickiness-type behavioral |
| `min_periods` | integer | Minimum periods user must be active in | Yes | Stickiness-type behavioral |
| `event_filters` | array | Property filters on the behavioral event | Yes | `type=behavioral` |
| `explicit_datetime` | string (ISO 8601) | Explicit start datetime | Yes | Overrides relative time window |
| `explicit_datetime_to` | string (ISO 8601) | Explicit end datetime | Yes | |
| `bytecode` | any | Compiled condition bytecode (PostHog internal) | Yes | Computed server-side for performance |
| `bytecode_error` | string | Bytecode compilation error | Yes | `null` when no error |
| `conditionHash` | string | Hash of this condition for deduplication | Yes | PostHog internal |

**Behavioral condition types (values for `type=behavioral`):**
- Person completed an event (with optional event property filters and time window)
- Person did NOT complete an event
- Person completed an event N or more/fewer times
- Person completed event sequence (A then B within time window)
- Person did NOT complete event sequence
- Person completed event for first time
- Person stopped performing event (was active, then inactive)
- Person resumed performing event (was inactive, then active)

**Edge cases & exceptions (cohorts):**

- **Static vs dynamic:** `is_static=true` cohorts use `_create_static_person_ids` at creation; their `filters` is null. Dynamic cohorts define their membership via `filters` and are recalculated on a schedule.
- **`is_calculating`:** Poll this field to know when count and member list are updated after a filter change. The calculation is async and may take seconds to minutes.
- **`groups` field:** A legacy pre-2.0 field; always `null` in modern PostHog. Do not parse it.
- **`query` field:** An alternative HogQL-based condition format for very advanced behavioral cohorts. `null` for standard cohorts.
- **Nested cohort membership:** `type=cohort` conditions reference another cohort by id in the `value` field, allowing nested group membership rules.
- **`experiment_set`:** Cohorts used as targeting for A/B tests appear here; those cohorts should not be deleted while the experiment runs.
- **Version management:** Each recalculation increments `version`. `pending_version` tracks in-flight recalculations; when `pending_version = version`, no recalculation is pending.
- **`errors_calculating`:** If > 0, the cohort definition may be invalid or reference deleted events/properties. Check `last_error_message`.
- **Cohort persons sub-endpoint:** `GET /api/projects/:project_id/cohorts/:id/persons/` returns paginated person objects in this cohort (same Person object shape as the persons stream).
- **Full-refresh only:** No server-side cursor filter on the list endpoint; incremental sync not supported — treat as full-refresh.

**Source:** https://posthog.com/docs/api/cohorts · https://posthog.com/docs/data/cohorts

---

## dashboards — `GET /api/projects/:project_id/dashboards/`

A dashboard is a named collection of insight tiles arranged on a grid. Each tile references an insight (or contains a standalone text block) and has a position and color. Dashboards can be shared publicly via access tokens, restricted by permission level, and collaboratively edited. This endpoint requires `dashboard:read` scope. Pagination is offset-based.

### Query parameters (dashboards list)

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `format` | string | `"json"` or `"csv"` | |
| `limit` | integer | Page size | Default 100 |
| `offset` | integer | Pagination offset | |
| `search` | string | Full-text search over dashboard name | |

### Response envelope (dashboards list)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `next` | string (URL) | Next page URL | Yes |
| `previous` | string (URL) | Previous page URL | Yes |
| `count` | integer | Total dashboards | No |
| `results` | array of Dashboard objects | The dashboard records | No |

### dashboards.Dashboard (object)

| Field | Type | Description | Nullable / Optional | Format / Notes |
|---|---|---|---|---|
| `id` | integer | Numeric unique identifier | No | Integer PK |
| `name` | string | Dashboard display title | Yes | |
| `description` | string | Free-text description | No | Empty string if not set |
| `pinned` | boolean | Whether the dashboard is pinned to the top of the list | No | |
| `created_at` | string (ISO 8601) | Creation timestamp | No | UTC |
| `last_accessed_at` | string (ISO 8601) | When any user last accessed this dashboard | Yes | |
| `last_viewed_at` | string (ISO 8601) | When the current API user last viewed this dashboard | No | Per-user |
| `last_refresh` | string (ISO 8601) | When insight tiles were last refreshed | Yes | `null` if never refreshed |
| `is_shared` | boolean | Whether this dashboard is publicly shareable | No | |
| `deleted` | boolean | Soft-delete flag | No | |
| `creation_mode` | string | How this dashboard was created | No | Enum: `"default"` (blank), `"template"` (from a template), `"duplicate"` (copied from another) |
| `tags` | array of strings | Organizational tags | No | May be empty |
| `team_id` | integer | ID of the project/team this dashboard belongs to | No | Same as `:project_id` |
| `restriction_level` | integer | Access restriction setting | No | `1`=no_restrictions (anyone in org), `21`=only_collaborators, `37`=only_project_admins |
| `effective_restriction_level` | integer | Computed restriction level (may differ from `restriction_level` due to org-wide settings) | No | Same enum as `restriction_level` |
| `effective_privilege_level` | integer | Computed privilege level for the current API user | No | `37`=editor, `21`=viewer |
| `user_access_level` | string | Current user's named access level | No | Enum: `"editor"`, `"viewer"`, `"none"` |
| `access_control_version` | string | Version of the access control scheme in use | No | |
| `tiles` | array of Tile objects | The insight and text tiles on this dashboard | No | See `dashboards.Tile` sub-object |
| `filters` | object | Dashboard-level date range and filter overrides | No | See `dashboards.filters` sub-object |
| `variables` | object | Template variables object | No | Key-value; empty `{}` when not configured |
| `persisted_filters` | object | Saved filter state | No | Empty `{}` when not configured |
| `persisted_variables` | object | Saved variable state | No | Empty `{}` when not configured |
| `quick_filter_ids` | array of integers | IDs of quick filter configurations | Yes | |
| `breakdown_colors` | object | Custom color assignments by breakdown value | Yes | `null` when not configured |
| `data_color_theme_id` | integer | ID of the color theme applied to charts | Yes | `null` for default theme |
| `created_by` | object | User who created the dashboard | Yes | See `insights.User` sub-object (same structure) |
| `use_template` | string | Template name used when creating this dashboard | Yes | `null` or empty string when not from template |
| `use_dashboard` | integer | Source dashboard ID when created by duplication | Yes | `null` when not duplicated |
| `delete_insights` | boolean | Whether deleting the dashboard also deletes its insights (write-only semantics) | No | |
| `_create_in_folder` | string | Folder path for creation (write-only) | Yes | |

### dashboards.filters (sub-object)

Dashboard-level filters override the date range and account filters for all tiles when viewing:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `date_from` | string | Relative (`-7d`, `-1m`) or absolute ISO date for start of range | Yes |
| `date_to` | string | End of range | Yes |
| `properties` | array | Property filter overrides applied to all tiles | Yes |

### dashboards.Tile (sub-object)

Each entry in `tiles` represents one panel on the dashboard grid:

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | integer | Tile numeric ID (unique within the dashboard) | No | |
| `dashboard_id` | integer | Parent dashboard ID | No | |
| `deleted` | boolean | Whether this tile has been removed | Yes | Soft-deleted tiles may still appear in the array |
| `last_refresh` | string (ISO 8601) | When this tile's insight was last refreshed | Yes | |
| `is_cached` | boolean | Whether this tile is showing cached results | Yes | |
| `color` | string | Color label for the tile border/header | Yes | `null` for no color; otherwise a named color string (e.g. `"blue"`, `"green"`, `"red"`, `"yellow"`, `"purple"`, `"grey"`) |
| `layouts` | object | Grid positioning for different breakpoints | Yes | See `dashboards.Tile.layouts` sub-object |
| `insight` | object | The full Insight object for insight tiles | Yes | `null` for text tiles; see `insights.Insight` |
| `text` | object | Text content for text/markdown tiles | Yes | `null` for insight tiles; see `dashboards.TextTile` sub-object |

### dashboards.Tile.layouts (sub-object)

Grid layout positions keyed by breakpoint name:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `sm` | object | Layout at small breakpoint | Yes |
| `xs` | object | Layout at extra-small breakpoint | Yes |

Each breakpoint layout object:

| Field | Type | Description |
|---|---|---|
| `x` | integer | Horizontal grid position (0-indexed column) |
| `y` | integer | Vertical grid position (0-indexed row) |
| `w` | integer | Width in grid units |
| `h` | integer | Height in grid units |
| `minW` | integer | Minimum allowed width |
| `minH` | integer | Minimum allowed height |

### dashboards.TextTile (sub-object — text tiles only)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Text tile ID | No |
| `body` | string | Markdown content | No |
| `color` | string | Tile color label | Yes |

### dashboards.Collaborator (sub-object — from collaborators sub-endpoint)

Retrieved via `GET /api/projects/:project_id/dashboards/:id/collaborators/`:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | string (UUID) | Collaborator assignment ID | No |
| `dashboard_id` | integer | Parent dashboard ID | No |
| `user` | object | The collaborator's User object | No | See `insights.User` |
| `user_uuid` | string (UUID) | User's UUID (convenience field) | No |
| `level` | integer | Access level granted | No | `21`=viewer, `37`=editor |
| `added_at` | string (ISO 8601) | When collaborator was added | No |
| `updated_at` | string (ISO 8601) | When collaborator's access was last updated | No |

### dashboards.SharingConfiguration (sub-object — from sharing sub-endpoint)

Retrieved via `GET /api/projects/:project_id/dashboards/:id/sharing/`:

| Field | Type | Description | Nullable |
|---|---|---|---|
| `created_at` | string (ISO 8601) | When sharing was configured | No |
| `enabled` | boolean | Whether public sharing is active | No |
| `access_token` | string | Opaque token for the public share URL | No |
| `settings` | object | Sharing display settings | Yes |
| `password_required` | boolean | Whether a password is required to access the shared dashboard | No |
| `share_passwords` | array of SharePassword objects | Configured passwords | No |

### dashboards.SharePassword (sub-object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Password record ID | No |
| `created_at` | string (ISO 8601) | When password was created | No |
| `note` | string | Label describing who this password is for | Yes |
| `created_by_email` | string | Email of user who created this password | No |
| `is_active` | boolean | Whether this password is currently valid | No |

**Edge cases & exceptions (dashboards):**

- **`tiles` contains full insight objects:** When fetching a single dashboard via `GET /dashboards/:id/`, each tile's `insight` field contains the full `Insight` object (including filters, result, etc.), making the payload very large. The list endpoint may return tiles with only partial insight data.
- **`restriction_level` vs `effective_restriction_level`:** The effective level may be stricter than the setting if org-wide policies override it. Always use `effective_restriction_level` and `effective_privilege_level` for access decisions.
- **`creation_mode="duplicate"`:** When a dashboard is duplicated via `POST /dashboards/` with `use_dashboard`, the new dashboard gets `creation_mode="duplicate"` and `use_dashboard` set to the source id. All tiles are copied but share the same underlying insight objects.
- **Tile layout breakpoints:** The `layouts` object uses React-grid-layout breakpoints. Different grid widths apply at different breakpoints; both `sm` and `xs` layouts may be present.
- **Text tiles vs insight tiles:** A tile has either `insight` or `text` populated — never both. `text` tiles do not refresh and have no `last_refresh`.
- **`filters` override:** Dashboard-level `filters` (date range etc.) override per-insight filter settings when viewing the dashboard but do not modify the underlying insight. The insight itself retains its own `filters`.
- **`persisted_filters` / `persisted_variables`:** Saved per-user filter state that persists between sessions. Distinct from the `filters` field (which is dashboard-wide configuration).
- **Sharing and passwords:** Public share URLs take the form `{posthog_host}/shared/{access_token}`. Multiple passwords can be configured per shared dashboard for access control.
- **`deleted` tiles still appear:** The `tiles` array includes soft-deleted tiles (`deleted=true`); filter these out if reconstructing the live view.
- **`quick_filter_ids`:** References to quick filter configurations; structure of the referenced objects is not fully documented.
- **Full-refresh only:** No server-side cursor on the list endpoint; incremental sync not supported.
- **Rate limits:** CRUD endpoints: 480 requests/minute, 4,800/hour.

**Source:** https://posthog.com/docs/api/dashboards · https://posthog.com/docs/api/dashboards-2

---

## Cross-object relationships & identifiers

| Relationship | Fields |
|---|---|
| `events` → `persons` | `event.distinct_id` → `person.distinct_ids[]` (many-to-one; a person may have multiple `distinct_ids`); `event.person.id` (the person's UUID) → `person.uuid` |
| `persons` → `cohorts` | Persons appear in cohort membership via the `GET /cohorts/:id/persons/` sub-endpoint; no direct foreign key on the person object |
| `insights` → `dashboards` | `insight.dashboards[]` (array of dashboard integer IDs); `insight.dashboard_tiles[]` → `dashboard.tiles[].insight` |
| `dashboards` → `insights` | `dashboard.tiles[].insight.id` → `insight.id` |
| `feature_flags` → `experiments` | `feature_flag.experiment_set[]` → experiment IDs (experiments sub-API) |
| `feature_flags` → `cohorts` | Via `filters.groups[].properties[].type="cohort"` and `value=<cohort_id>` |
| `insights` → `feature_flags` | Via the `analytics_dashboards` link on feature flags; no direct field on insight |
| `events` → `feature_flags` | `event.properties.$active_feature_flags[]` and `event.properties.$feature/<key>` link events to the flags that were active when the event was captured |

**Stable vs mutable identifiers:**
- `person.uuid` / `person.id` — stable after creation; the numeric id may change if persons are merged (the winning person's id survives).
- `feature_flag.key` — stable programmatic identifier; do NOT use `id` as the primary key when referencing flags in code.
- `event.id` — stable UUID; never reassigned.
- `insight.short_id` — stable short hash; the primary stable reference for sharing and linking.
- `dashboard.id` — stable integer; never reassigned.
- `cohort.id` — stable integer; never reassigned.
- `person.distinct_ids[]` — mutable; grows via alias/identify calls; elements may be transferred to another person on merge.

---

## Integration-wide exceptions, gotchas & dynamic fields

**API path duality (`project_id` vs `environment_id`):** PostHog is migrating from `/api/projects/:project_id/` paths to `/api/environments/:environment_id/` paths. For single-environment projects, `project_id` and `environment_id` are the same integer. Multi-environment projects have distinct `environment_id` values per environment under the same `project_id`. Prefer `project_id` paths for now; they continue to work. The environment_id paths are the future standard.

**Rate limits by endpoint class:**
- Analytics endpoints: 240/minute, 1,200/hour
- Events/values endpoint: 60/minute, 300/hour
- Query endpoint: 2,400/hour
- Feature flag local evaluation: 600/minute
- CRUD endpoints (all management): 480/minute, 4,800/hour
- Public capture endpoints: No rate limits
All limits are per-organization (shared across all API keys in the org).

**Authentication scopes:** Personal API keys can be scoped to specific resources (e.g. `event:read`, `person:read`, `feature_flag:read`, `feature_flag:write`, `cohort:read`, `dashboard:read`, `dashboard:write`). A key without a specific scope has full access. OAuth tokens for third-party apps use the same scope vocabulary.

**`properties` everywhere is dynamic:** The `properties` field on events and persons has no fixed schema. Standard `$`-prefixed keys are stable, but every project defines its own custom keys. Never assume a specific custom key exists.

**Events API deprecation:** The `GET /api/projects/:project_id/events/` endpoint is officially deprecated. PostHog recommends migrating to `POST /api/projects/:project_id/query/` (HogQL) for ad-hoc queries and to CDP/Batch Exports for bulk event streaming.

**Legacy `filters` vs new `query` on insights:** The transition from the `filters` object to the `query` node tree is in progress. New insights created in the PostHog UI since ~2024 use `query`; older insights use `filters`. Both may be populated simultaneously. The `query` format is more structured but less documented at the field level.

**`result` field is insight-type-specific:** The `result` field on insights has no fixed schema — it varies completely by insight type (TRENDS: array of series; FUNNELS: array of steps; SQL: `{columns, results, types}`; etc.). Parse based on `filters.insight` or `query.source.kind`.

**Soft deletes:** Events, persons, insights, feature flags, cohorts, and dashboards all use `deleted` boolean flags instead of hard deletes. Deleted records may appear in API responses unless filtered; they are excluded by default in the UI but included in API list responses.

**Timezone handling:** All API timestamps are ISO 8601 with UTC offset. Insight computations may use a project-specific timezone (see `insight.timezone`). The `$timestamp` event property is SDK-side time; the top-level `event.timestamp` is server-ingestion time.

**GeoIP enrichment:** PostHog automatically adds `$geoip_*` properties to events at ingestion from the client IP. These properties are added to events AND to person profiles (via `$set`). The enrichment can be disabled per project.

**Person processing modes:** Post-2024, PostHog introduced "anonymous event" mode (`$process_person_profile=false`). These events do not create or update person profiles and are cheaper. Persons may have `is_identified=false` if a profile was created but never explicitly identified.

**`hedgehog_config` on User objects:** The `hedgehog_config` sub-object on user records is a PostHog-internal UI customization object (avatar color, accessories, etc.). Its internal schema is not publicly documented and should be treated as opaque.

**`_create_in_folder` write-only fields:** Several objects expose `_create_in_folder` and similar `_`-prefixed fields at creation time only. These are never returned in GET responses and should not be parsed from API output.

**Feature flag `evaluation_contexts`:** The exact shape of items in the `evaluation_contexts` array is not fully documented in the public API reference; treat individual context items as opaque until confirmed against live API response.

---

## Sources

- https://posthog.com/docs/api — API overview, authentication, rate limits, base URLs
- https://posthog.com/docs/api/events — Events endpoint reference
- https://posthog.com/docs/api/persons — Persons endpoint reference
- https://posthog.com/docs/api/persons-2 — Persons-2 endpoint reference
- https://posthog.com/docs/api/persons-3 — Persons-3 endpoint reference
- https://posthog.com/docs/api/insights — Insights endpoint reference
- https://posthog.com/docs/api/insights-3 — Insights-3 endpoint reference
- https://posthog.com/docs/api/feature-flags — Feature flags endpoint reference
- https://posthog.com/docs/api/flags — Flags evaluation endpoint
- https://posthog.com/docs/api/cohorts — Cohorts endpoint reference
- https://posthog.com/docs/api/dashboards — Dashboards endpoint reference
- https://posthog.com/docs/api/dashboards-2 — Dashboards-2 endpoint reference
- https://posthog.com/docs/api/environments — Environments API reference
- https://posthog.com/docs/api/capture — Capture/batch event ingestion endpoint
- https://posthog.com/docs/api/query — Query (HogQL) API reference
- https://posthog.com/docs/data/events — Events data concepts
- https://posthog.com/docs/data/persons — Persons data concepts
- https://posthog.com/docs/data/cohorts — Cohorts data concepts
- https://posthog.com/docs/data/anonymous-vs-identified-events — Anonymous vs identified events
- https://posthog.com/docs/product-analytics/person-properties — Person properties and $initial_ properties
- https://posthog.com/docs/product-analytics/autocapture — Autocapture event types and properties
- https://posthog.com/docs/product-analytics/insights — Insight types overview
- https://posthog.com/docs/feature-flags/creating-feature-flags — Feature flag configuration
- https://posthog.com/docs/data-warehouse/sources/posthog — PostHog data warehouse table schemas
- https://posthog.com/tutorials/api-feature-flags — Feature flags API tutorial
- https://posthog.com/tutorials/api-get-insights-persons — Insights and persons API tutorial
