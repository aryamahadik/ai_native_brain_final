# Mixpanel — API Data Schema

> Mixpanel is a product analytics platform that tracks user interactions (events) and stores per-user attributes (profiles). The API surface used for data export divides cleanly into two domains: (1) the **Raw Data Export API** (`data.mixpanel.com/api/2.0/export`) which streams raw event records as JSONL and is the source for the `events` stream; and (2) the **Query API / Engage endpoint** (`mixpanel.com/api/query/engage`) which returns paginated user profile records and is the source for the `profiles` stream. Authentication for both is HTTP Basic Auth with a service account username + secret (recommended) or the legacy project secret as username with empty password (deprecated, retiring March 2027). The `project_id` must be passed as a query parameter whenever a service account is used. The two APIs share the same data model: every `event` is linked to a `profile` through the `distinct_id` identifier, but the join is performed at query time — profiles are not embedded in events and events are not embedded in profiles. Three regional clusters exist and must match the project's data residency setting: US (`data.mixpanel.com` / `mixpanel.com/api`), EU (`data-eu.mixpanel.com` / `eu.mixpanel.com/api`), India (`data-in.mixpanel.com` / `in.mixpanel.com/api`).

---

## events — `GET https://data.mixpanel.com/api/2.0/export`

The Raw Data Export API streams every raw event record stored in a Mixpanel project for a requested date range. Each record represents a single user action (e.g. "Page View", "Add to Cart", "Sign Up") together with all properties that were set on it — both the custom properties the application sent and the system/default properties Mixpanel appended on ingestion. The response is **JSONL** (newline-delimited JSON): each line is a self-contained, valid JSON object. Consumers must parse line-by-line, not as a JSON array. The export includes every event stored in the date window regardless of type; no schema is enforced on custom property names or values.

### Request Parameters

| Parameter | Type | Required | Description | Notes |
|---|---|---|---|---|
| `from_date` | string | yes | Start date (inclusive) in `yyyy-mm-dd` format | UTC for projects created after 2023-01-01; project local timezone for older projects |
| `to_date` | string | yes | End date (inclusive) in `yyyy-mm-dd` format | Same timezone rule as `from_date`; must be ≥ `from_date` |
| `project_id` | integer | conditional | Numeric project identifier | Required when authenticating with a service account; not needed with project secret |
| `event` | string | no | JSON-encoded array of event names to filter | e.g. `["Page View","Add to Cart"]`; omit to export all event types |
| `where` | string | no | Segmentation filter expression | References properties using `properties["$property_name"]` syntax; supports `==`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `and`, `or`, `not`, arithmetic operators, and typecast functions (`boolean()`, `number()`, `string()`). Case-sensitive. |
| `limit` | integer | no | Maximum number of events to return | Hard cap: 100,000. Omit to return all matching events in the date window. |
| `time_in_ms` | boolean | no | Controls timestamp precision for the `time` property | Defaults to `false` (seconds); set to `true` for millisecond precision |
| `Accept-Encoding` | header | no | `gzip` to receive compressed response | Mixpanel compresses responses over 1,400 bytes when requested |

### Response: Event Object (one JSON object per line)

Each line in the JSONL response is a single event object with exactly two top-level keys:

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `event` | string | The event name — the user-defined action label (e.g. `"Add to Cart"`, `"Page View"`, `"Sign Up"`) | no | Becomes `"$hotshard_events"` when the event is a hot-shard-transformed record. Soft limit of 5,000 distinct event names before losing Mixpanel UI indexing/autocomplete. |
| `properties` | object | All event properties — both system-generated and custom. See the `properties` sub-table below. | no | Maximum 255 properties per event; property names and values each limited to 255 bytes (strings). The entire event object is also bounded by 8 KB for object-typed properties. |

### events.properties (object — sub-fields)

Every property within the `properties` object on an exported event. Properties are grouped below by origin: required system fields always present in exports, ingestion-API-set system fields, client-SDK-set system fields, identity/merge system fields, session system fields, hot-shard system fields, and custom/user-defined fields.

#### Core / Always-Present System Properties

| Field | Type | Description | Nullable / Optional | Format / Units | Notes |
|---|---|---|---|---|---|
| `time` | integer | Unix timestamp of when the event occurred on the client/server | no | Unix epoch seconds (default); milliseconds if `time_in_ms=true` was set at ingestion or if `time_in_ms=true` passed on export request | For projects created before 2023-01-01, stored in the project's local timezone. For newer projects, UTC. If the sending application omitted `time`, Mixpanel's server receipt time is used. |
| `distinct_id` | string | The unique identifier of the user who performed this event | no (for most events) | Arbitrary string; often UUID or user DB id | Canonical distinct_id after identity resolution. With Simplified ID Merge, always equals `$user_id` if set. With Original ID Merge, Mixpanel may select any id in the cluster as canonical. Events that have been hot-shard-transformed will have `distinct_id = ""`. |
| `$insert_id` | string | Deduplication key for this event | optional | Alphanumeric + hyphens, max 36 chars; often UUID | Events sharing identical `(event, time, distinct_id, $insert_id)` are treated as duplicates; only one is counted. Not guaranteed to be present on all events (server-side implementations may omit it). |
| `mp_processing_time_ms` | integer | UTC timestamp (milliseconds) when Mixpanel's ingestion pipeline processed this event | no (added by Mixpanel) | Unix millisecond epoch | Always UTC. Distinct from `time` (which is client-reported). Useful for detecting ingestion lag. |

#### Ingestion-API-Added Geolocation Properties (added by Mixpanel at ingest time from IP)

| Field | Type | Description | Nullable / Optional | Format / Units | Notes |
|---|---|---|---|---|---|
| `$city` | string | City derived from IP address or from explicit `$latitude`/`$longitude` | optional | City name string (MaxMind GeoIP) | Present when IP is available at ingest. Manually set `$city` in the payload takes priority over IP-derived. |
| `$region` | string | State or province derived from IP or coordinates | optional | Region name string | Same derivation priority as `$city`. |
| `mp_country_code` | string | ISO 3166-1 alpha-2 country code derived from IP or coordinates | optional | 2-letter country code, e.g. `"US"`, `"DE"` | Note: no `$` prefix. Uses `mp_` prefix, not `$`. |
| `$mp_api_endpoint` | string | Which Mixpanel API endpoint received the event | optional (added by Mixpanel) | One of: `"api.mixpanel.com"`, `"api-eu.mixpanel.com"`, `"api-in.mixpanel.com"`, `"api-js.mixpanel.com"` | Only present on ingested events, not on imported events. |
| `$import` | boolean | Whether this event was sent via the `/import` API endpoint | optional | `true` | Only present (and `true`) on events ingested through `/import`. Absent on live-tracked events. |
| `$mp_api_timestamp_ms` | integer | UTC timestamp in milliseconds when the Mixpanel API received the event | optional (added by Mixpanel) | Unix millisecond epoch | Added at ingestion; absent on pre-2023 historical imports in some cases. |
| `$mp_event_size` | integer | Size of the event payload in bytes before any transformation | optional (added by Mixpanel) | Bytes | Reflects pre-processing size. |

#### Client-SDK-Set Properties (JavaScript, Android, iOS, Unity SDKs)

These are automatically appended by Mixpanel client-side SDKs. They are absent from events sent via server-side libraries or the raw HTTP Ingestion API unless manually added. SDK support is column-noted below (JS=JavaScript, And=Android, iOS=iOS, U=Unity).

| Field | Type | Description | Nullable / Optional | Format | SDK |
|---|---|---|---|---|---|
| `$device_id` | string | Autogenerated, locally-stored device identifier; resets on `mixpanel.reset()` | optional | UUID-like string | JS, And, iOS |
| `$user_id` | string | The identified user ID set via `mixpanel.identify()` | optional | Application-defined string | JS, And, iOS (Simplified ID Merge only) |
| `mp_lib` | string | Mixpanel client library name | optional | One of: `"web"`, `"android"`, `"iphone"`, `"swift"`, `"unity"`, `"react-native"`, `"flutter"` | JS, And, iOS, U |
| `$lib_version` | string | Version of the Mixpanel SDK that created the event | optional | Semver string e.g. `"2.48.0"` | JS, And, iOS, U |
| `mp_sent_by_lib_version` | string | SDK version that actually transmitted the event (may differ from `$lib_version` if event was queued) | optional | Semver string | JS only |
| `$os` | string | Operating system of the event sender | optional | e.g. `"Windows"`, `"iOS"`, `"Android"`, `"Mac OS X"` | JS, And, iOS, U |
| `$os_version` | string | Operating system version | optional | Version string e.g. `"14.4"` | And, iOS, U (not JS) |
| `$browser` | string | Browser name | optional | e.g. `"Chrome"`, `"Firefox"`, `"Safari"` | JS only |
| `$browser_version` | string | Browser version number | optional | Version string | JS only |
| `$app_build_number` | string | Application build number | optional | Integer string | And, iOS (not JS, not U) |
| `$app_version_string` | string | Human-readable application version | optional | Semver or custom string | And, iOS, U (not JS) |
| `$device` | string | Device name (mobile web context) | optional | e.g. `"iPhone"`, `"iPad"` | JS, U |
| `$screen_height` | integer | Device screen height in pixels (desktop) or points (iOS) | optional | Integer | JS, And, iOS, U |
| `$screen_width` | integer | Device screen width in pixels or points | optional | Integer | JS, And, iOS, U |
| `$screen_dpi` | integer | Screen pixel density | optional | Integer, dots per inch | And, U (not JS, not iOS) |
| `$current_url` | string | Full URL of the page where the event was tracked | optional | URL string | JS only |
| `$initial_referrer` | string | Referring URL when the user first arrived at the domain | optional | URL string or `"$direct"` if no referrer | JS only; persisted as super property |
| `$initial_referring_domain` | string | Referring domain when user first arrived | optional | Domain string or `"$direct"` | JS only; persisted as super property |
| `$referrer` | string | Referring URL including own domain for the current session | optional | URL string | JS only; may be absent if `document.referrer` unavailable or `rel="noreferrer"` is set |
| `$referring_domain` | string | Referring domain for the current session | optional | Domain string | JS only |
| `$search_engine` | string | Name of the search engine that referred the user | optional | e.g. `"google"`, `"bing"` | JS only; only when search engine referrer is detected |
| `mp_keyword` | string | Search keyword(s) from the search engine referrer | optional | String | JS only; only when keywords are included in the referrer URL |
| `utm_source` | string | UTM source parameter from the arrival URL | optional | String | JS only |
| `utm_medium` | string | UTM medium parameter | optional | String | JS only |
| `utm_campaign` | string | UTM campaign parameter | optional | String | JS only |
| `utm_term` | string | UTM term parameter | optional | String | JS only |
| `utm_content` | string | UTM content parameter | optional | String | JS only |
| `$manufacturer` | string | Device hardware manufacturer | optional | e.g. `"Samsung"`, `"Apple"` | And, iOS, U (not JS) |
| `$brand` | string | Device brand | optional | String | And only |
| `$model` | string | Device model name | optional | e.g. `"iPhone 14 Pro"`, `"SM-G991B"` | And, iOS, U |
| `$watch_model` | string | Apple Watch model | optional | String | iOS only |
| `$carrier` | string | Wireless carrier of the device owner | optional | Carrier name string | And, iOS (not JS, not U) |
| `$radio` | string | Current cellular network standard | optional | e.g. `"3G"`, `"4G"`, `"LTE"`, `"5G"` | iOS, U (not JS, not And) |
| `$wifi` | boolean | Whether the device has an active WiFi connection | optional | `true` or `false` | And, iOS, U |
| `$bluetooth_enabled` | boolean | Whether Bluetooth is enabled | optional | `true` or `false` | And only |
| `$bluetooth_version` | string | Bluetooth capability level | optional | One of: `"none"`, `"ble"`, `"classic"` | And only |
| `$has_nfc` | boolean | Whether the device supports NFC | optional | `true` or `false` | And only |
| `$has_telephone` | boolean | Whether the device has telephone functionality | optional | `true` or `false` | And only |
| `$google_play_services` | string | Google Play Services installation/version status | optional | String describing verification status | And only |
| `$duration` | number | Elapsed seconds between a `time_event` call and the matching `track` call | optional | Float (seconds) | JS, And, iOS, U; only present when `mixpanel.time_event()` was used before tracking this event |

#### Identity Management / Merge System Properties

These properties are added by Mixpanel's identity resolution system. They appear on events based on which ID Merge system the project uses (Simplified, new default since April 2024; or Original, older projects).

| Field | Type | Description | Nullable / Optional | Merge System | Notes |
|---|---|---|---|---|---|
| `$distinct_id_before_identity` | string | The `distinct_id` value before identity merging updated it | optional | Both | Present on events where identity resolution changed the canonical distinct_id |
| `$is_reshuffled` | boolean | Whether `distinct_id` was updated by identity merging | optional | Both | `true` when the canonical ID changed during ingestion |
| `$identity_failure_reason` | string | Short code describing why identity merging failed for this event | optional | Simplified only | e.g. `"$distinct_id is not an identified user"` |
| `$identified_id` | string | The identified user ID passed in the `$identify` event | optional | Original only | Only on `$identify` synthetic events |
| `$anon_id` | string | The anonymous ID being linked in an `$identify` event | optional | Original only | Only on `$identify` synthetic events |
| `alias` | string | The alias being created | optional | Original only | Only on `$create_alias` synthetic events |
| `$distinct_ids` | array of strings | The distinct IDs being merged together | optional | Original only | Only on `$merge` synthetic events |
| `$failure_description` | string | Detailed error message for a merge failure | optional | Original only | |
| `$failure_reason` | string | Short category for a merge failure | optional | Original only | |

#### Hot-Shard System Properties (added when distinct_id exceeds threshold)

When a single `distinct_id` fires more than 200,000 events on the same calendar day (or 1M for group analytics), Mixpanel transforms all subsequent events for that user/day into hot-shard records.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `mp_original_event_name` | string | Original event name before hot-shard transformation | conditional | Only present on hot-shard-transformed events (where `event` == `"$hotshard_events"`). Allows recovery of original event type. |
| `mp_original_distinct_id` | string | Original distinct_id before hot-shard transformation | conditional | Only present on hot-shard-transformed events. Replaces the blanked-out `distinct_id` field. |
| `hotshard_distinct_id` | string | The distinct_id that triggered the hot-shard | conditional | Only on `$hotshard_record` events (remediation tracking events added June 2024+) |
| `hotshard_group_key` | string | The group key involved if group analytics triggered the hot-shard | conditional | Only on `$hotshard_record` events using group analytics |
| `hotshard_group_display_name` | string | Human-readable name of the group | conditional | Only on `$hotshard_record` events |

#### Session System Properties (added by Mixpanel's session computation)

Mixpanel can generate synthetic `Session Start` and `Session End` events with computed properties. These only appear on session events, not on regular tracked events.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `$duration_s` | integer | Session duration in seconds (elapsed between Session Start and Session End events) | conditional | Only on `Session Start` / `Session End` synthetic events |
| `$event_count` | integer | Number of events that occurred within the session | conditional | Excludes hidden/excluded events; only on session events |
| `$origin_start` | string | The original event name that triggered the Session Start | conditional | Only on session events |
| `$origin_end` | string | The original event name that triggered the Session End | conditional | Only on session events |

#### Warehouse / Integration System Properties

Added by Mixpanel's Warehouse Connector when events are imported from a data warehouse.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `$warehouse_type` | string | Type of warehouse connector used | optional | e.g. `"bigquery"`, `"snowflake"` |
| `$warehouse_import_id` | string | Identifies the warehouse import configuration (setup ID) | optional | Stable per import setup |
| `$warehouse_import_job_id` | string | Internal Mixpanel job reference for the warehouse sync | optional | Changes per sync run |
| `$warehouse_import_run_id` | string | Internal Mixpanel execution ID for this run | optional | Changes per sync run |
| `$warehouse_table` | string | Source table or view name in the warehouse | optional | Enables row-level data lineage |

#### Partner / Integration Hidden Properties

These are present in exported data but hidden from the Mixpanel UI. They are set by Mixpanel integration partners.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `$source` | string | Integration origin marker set by a partner | optional | Hidden from UI |
| `$partner_id` | string | Identifier of the Mixpanel integration partner | optional | Hidden from UI |

#### Custom / User-Defined Properties

All remaining properties in the `properties` object are custom event properties set by the application. These are fully dynamic: property names and values are application-defined with no schema enforcement. Supported data types:

| Type | Format | Limits |
|---|---|---|
| string | UTF-8 string | Max 255 bytes per value |
| number | JSON number (integer or float) | No explicit range documented |
| boolean | JSON `true` or `false` | |
| list (array) | JSON array; elements must be same data type | Max 8 KB total; individual items follow their type limits |
| object | Nested JSON object | Max 8 KB total; max 255 keys; max nesting depth 3 |
| list of objects | JSON array of objects with consistent key structure | Max 8 KB; average list size ~50 objects per Mixpanel recommendation |
| date | ISO 8601 string | Format: `YYYY-MM-DDTHH:MM:SS`; must be UTC; exported at second precision even if ingested at millisecond precision |

In our stored payloads the following custom properties are present (project-specific): `checkout_version` (string), `promo_code` (string, can be empty string `""`).

**Edge cases & exceptions (events stream):**

- **Timezone ambiguity (legacy projects):** For Mixpanel projects created before 2023-01-01, the `time` property is stored in the project's configured local timezone, not UTC. Exported values must be interpreted with that timezone offset applied. For projects created after 2023-01-01, `time` is always UTC.
- **Duplicate `$insert_id` field placement:** Our stored payloads show `$insert_id` appearing inside `properties` (as `properties.$insert_id`, per spec) AND also as a top-level `insert_id` field on the wrapper object. The top-level `insert_id` is a field our ingestion layer added to the envelope, not a native Mixpanel API field. The canonical Mixpanel `$insert_id` lives inside `properties`.
- **`distinct_id` without `$` prefix in properties:** In our payloads, `distinct_id` appears without the `$` prefix inside `properties`, which matches the Mixpanel export format (Mixpanel stores it as `distinct_id` in the properties object, not `$distinct_id`).
- **JSONL streaming:** The export response is not a JSON array. Each line must be parsed independently. Empty lines should be skipped. Consumers must not attempt to `json.loads()` the full response body.
- **`limit` cap:** The `limit` parameter caps at 100,000 events per request. For full exports of large date ranges, callers must loop over date windows (typically day-by-day) rather than relying on a single large request.
- **Rate limits:** 60 queries/hour, 3 queries/second, 100 concurrent queries maximum. Exceeds → HTTP 429.
- **No cursor/pagination:** The export API has no cursor. Incremental ingestion is achieved by moving the `from_date`/`to_date` window forward; there is no per-page token.
- **`where` filter property access syntax:** Properties must be referenced as `properties["$property_name"]` (with `properties["..."]` wrapper), not as bare property names.
- **Compression:** Pass `Accept-Encoding: gzip` to receive gzip-compressed responses for large exports. Decompression required before line-by-line JSONL parsing.
- **Project secret authentication deprecated:** Project secret authentication retires March 3, 2027. Service accounts are the recommended authentication path.
- **EU/IN region endpoints:** Must use `data-eu.mixpanel.com` (EU) or `data-in.mixpanel.com` (India) if the project's data residency matches. As of July 2026, EU projects no longer accept requests to the US endpoint.
- **TLS requirement:** Starting April 2026, Mixpanel no longer accepts TLS 1.0 or 1.1 connections. TLS 1.2+ required.
- **`$bucket` / `bucket` reserved conflict:** If a custom property named `$bucket` or `bucket` is sent on any event, it will be hidden from the Mixpanel UI and can cause other events to disappear from some reports. Avoid this name.
- **`$ignore` property:** If an event contains `$ignore: true`, it is silently dropped at ingestion and will not appear in exports.
- **Hot-shard events:** Events from users exceeding 200,000 events/day are renamed to `"$hotshard_events"` with `distinct_id` set to `""`. They appear in raw exports but may not appear in standard analytics reports.

**Source:** https://developer.mixpanel.com/reference/raw-event-export · https://docs.mixpanel.com/docs/data-structure/property-reference/default-properties · https://docs.mixpanel.com/docs/data-structure/property-reference/reserved-properties · https://docs.mixpanel.com/docs/tracking-best-practices/distinct-id-limits

---

## profiles — `POST https://mixpanel.com/api/query/engage`

The Engage Query API returns user profile records — one record per distinct user identity. Profiles store the current (latest) value of each user attribute; they do not retain history unless the Warehouse Connectors historical-properties add-on is used. Profiles are joined to events at query time via `distinct_id`. The API is paginated using a `session_id` token. The stream is typically synced as a full-refresh (no incremental cursor; `full_refresh` write disposition) because there is no reliable `updated_at` filter on the server side.

### Request Parameters

| Parameter | Type | Required | Description | Notes |
|---|---|---|---|---|
| `project_id` | integer | conditional | Numeric project identifier | Required when using service account authentication |
| `workspace_id` | integer | no | Workspace identifier | Only when querying within a specific workspace |
| `where` | string | no | Segmentation filter expression for profiles | Uses same expression syntax as event export: references profile properties as `properties["$property_name"]`. Omit to return all profiles. |
| `distinct_id` | string | no | Filter to a single user profile by distinct_id | Mutually exclusive with `distinct_ids` |
| `distinct_ids` | string | no | JSON array of distinct_ids to fetch specific profiles | e.g. `["id1","id2"]`; mutually exclusive with `distinct_id` |
| `data_group_id` | string | no | Group key ID for fetching group profiles instead of user profiles | Found in project settings; switches from user profile mode to group profile mode |
| `output_properties` | string | no | JSON array of property names to include in the response | e.g. `["$email","$name","custom_prop"]`. If omitted, all properties are returned. |
| `session_id` | string | no | Session token from a previous response for pagination | Required when `page > 0`. Must be passed unchanged from the prior response. |
| `page` | integer | no | Zero-indexed page number | Requires `session_id` for any page > 0 |
| `behaviors` | integer | no | For event-selector-based profile exports | Mutually exclusive with `filter_by_cohort` |
| `as_of_timestamp` | integer | no | Unix timestamp for behavior-based exports of 1,000+ profiles | Required when using `behaviors` parameter with large result sets |
| `filter_by_cohort` | string | no | JSON object with cohort ID | Format: `{"id":12345}`. Mutually exclusive with `behaviors`. |
| `include_all_users` | boolean | no | Whether to include distinct_ids that have no profile | Controls whether identities without profile records appear |

### Response: Profile Query Response Object

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `status` | string | Response status | no | Always `"ok"` on success |
| `page` | integer | Current page number (zero-indexed) | no | Starts at 0 |
| `page_size` | integer | Maximum number of records returned per page | no | Default is 1,000; this is the cap per response |
| `session_id` | string | Pagination token to pass in subsequent requests | no | Pass this back as `session_id` query param with incremented `page` to get next page. Valid for the duration of the export session. |
| `total` | integer | Total count of profiles matching the query | no | The total across all pages, not just the current page. Used to determine if more pages exist. |
| `results` | array of objects | Array of user profile records matching the query | no | Empty array `[]` when no profiles match. See `results[*]` structure below. |

### profiles.results[*] (individual profile object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `$distinct_id` | string | The unique identifier for this user profile | no | This is the canonical distinct_id after identity resolution. Note the `$` prefix here (unlike `distinct_id` without `$` in events). |
| `$properties` | object | All profile properties for this user | no | Contains all reserved/built-in properties plus all custom properties. See sub-table below. |

### profiles.results[*].$properties (object — sub-fields)

The `$properties` object contains the current value of every profile property. It is divided below into reserved (Mixpanel-recognized) properties and custom (user-defined) properties.

#### Reserved Profile Properties (Mixpanel-recognized)

| Field | Type | Description | Nullable / Optional | Format | Notes |
|---|---|---|---|---|---|
| `$name` | string | Display name for the user, shown in Mixpanel UI | optional | Free-form string | Used in UI reports and cohort sync exports. If both `$name` and `$first_name`/`$last_name` are set, `$name` takes display precedence. |
| `$first_name` | string | User's first name | optional | Free-form string | Exported in cohort syncs. |
| `$last_name` | string | User's last name | optional | Free-form string | Exported in cohort syncs. |
| `$email` | string | User's email address | optional | Email address string | Required for email-based cohort syncs. Not validated for format by Mixpanel. |
| `$phone` | string | User's phone number | optional | E.164 preferred; `+` prefix for international | If no `+` prefix, Mixpanel may auto-prepend a country code. |
| `$avatar` | string | URL of the user's profile picture | optional | URL; file must be gif, jpg, jpeg, or png | Overrides Gravatar images when set. |
| `$created` | string | Timestamp when the profile was first created | optional | ISO 8601 datetime string, e.g. `"2026-05-25T01:51:13.348449+00:00"` | NOT auto-populated by Mixpanel; must be set explicitly by the application. If not set, this property will be absent. |
| `$last_seen` | string | Timestamp of the last profile property update | optional | ISO 8601 datetime string | Managed by Mixpanel's ingestion pipeline; updates only when a profile property is set/modified via the Engage API or an SDK, NOT when the user triggers an event. Should not be set manually — Mixpanel overwrites it. |
| `$mp_first_event_time` | integer | Time of the user's very first event (Mixpanel-calculated) | optional | Unix timestamp | System-generated by Mixpanel. Enables new user filtering in reports. |
| `$city` | string | User's city (from IP or coordinates) | optional | City name string | Mixpanel-derived from IP geolocation if not explicitly set. |
| `$region` | string | User's region/state (from IP or coordinates) | optional | Region name string | Mixpanel-derived from IP geolocation. |
| `$country_code` | string | User's country code (from IP or coordinates) | optional | ISO 3166-1 alpha-2, e.g. `"US"` | Note: `$country_code` (with `$` prefix) for profiles, vs `mp_country_code` (no `$`) for events. |
| `$timezone` | string | User's timezone (derived from geolocation) | optional | IANA timezone string, e.g. `"America/New_York"` | Derived from IP-based geolocation at last profile update. |
| `$geo_source` | string | How the geolocation was determined | optional | `"reverse_geocoding"` | Only present when geolocation was derived from `$latitude`/`$longitude` rather than IP. |

#### SDK-Set Profile Properties (auto-set by client SDKs on profile operations)

| Field | Type | Description | Nullable / Optional | Platform | Notes |
|---|---|---|---|---|---|
| `$lib_version` | string | Last used Mixpanel library version | optional | Unity | |
| `$android_lib_version` | string | Last used Android/Unity library version | optional | Android, Unity | |
| `$ios_lib_version` | string | Last used iOS/Unity library version | optional | iOS, Unity | |
| `$swift_lib_version` | string | Last used Swift library version | optional | iOS | |
| `$os` | string | Last operating system used | optional | JS, Unity | |
| `$android_os` | string | Set when Android was used | optional | Android, Unity | |
| `$android_os_version` | string | Last Android OS version | optional | Android, Unity | |
| `$ios_version` | string | Last iOS version used | optional | iOS, Unity | |
| `$browser` | string | Last browser used | optional | JS | |
| `$browser_version` | string | Last browser version | optional | JS | |
| `$android_app_version` | string | Current Android app versionName | optional | Android, Unity | |
| `$android_app_version_code` | string | Current Android app versionCode | optional | Android | |
| `$ios_app_release` | string | iOS CFBundleShortVersionString | optional | iOS, Unity | |
| `$ios_app_version` | string | iOS CFBundleVersion | optional | iOS | |
| `$initial_referrer` | string | Referring URL at first arrival | optional | JS | Defaults to `"$direct"` |
| `$initial_referring_domain` | string | Referring domain at first arrival | optional | JS | Defaults to `"$direct"` |
| `initial_utm_source` | string | UTM source at first arrival | optional | JS | |
| `initial_utm_medium` | string | UTM medium at first arrival | optional | JS | |
| `initial_utm_campaign` | string | UTM campaign at first arrival | optional | JS | |
| `initial_utm_term` | string | UTM term at first arrival | optional | JS | |
| `initial_utm_content` | string | UTM content at first arrival | optional | JS | |
| `$android_manufacturer` | string | Android device manufacturer | optional | Android | |
| `$android_brand` | string | Android device brand | optional | Android | |
| `$android_model` | string | Android device model | optional | Android, Unity | |
| `$ios_device_model` | string | iOS device model | optional | iOS, Unity | |

#### Custom / User-Defined Profile Properties

All remaining properties in `$properties` are application-defined. Same data types as events: string, number, boolean, list (max 256 KB for profiles), object (max 256 KB, max 255 keys, max 3 nesting depth), list of objects. Profile properties differ from event properties in that:
- Profiles store only the **latest value** — history is not retained (unless using Warehouse Connector historical properties add-on).
- Maximum **2,000 properties per profile**.
- Property names max **255 characters** (longer names are silently truncated).

In our stored payloads the following custom properties appear (project-specific): none beyond the reserved set — only `$name`, `$email`, `$city`, `$created`, `$last_seen` are present.

**Pagination mechanics:**

To retrieve all profiles across multiple pages:
1. Send initial request (no `session_id`, `page=0` or omit).
2. Receive response with `session_id`, `page`, `page_size`, `total`, `results`.
3. If `len(results) < page_size`, no more pages exist — stop.
4. Otherwise, repeat request with same `where` filter, pass the `session_id` from response, increment `page` by 1.
5. Continue until `len(results) < page_size`.

**Edge cases & exceptions (profiles stream):**

- **Top-level `distinct_id` vs `$properties.$distinct_id`:** The profile object's top-level field is `$distinct_id` (with `$` prefix), and `$distinct_id` also appears inside `$properties` as a convenience field. Both contain the same value. In our stored payloads, the top-level field is stored as `distinct_id` (without `$`) — this is how our ingestion layer normalized the key from the Engage API response.
- **`$last_seen` auto-managed:** Do not set `$last_seen` manually. Mixpanel overwrites it on every profile write. Its value reflects the last profile-property update time, NOT the last event time.
- **`$created` not auto-populated:** Unlike `$last_seen`, `$created` is not set automatically. It must be set explicitly in `$set` or `$set_once` operations. Profiles without it will not have this field.
- **Profiles store only current values:** If a user's `$email` changes, only the new value is in the profile. Event history is unaffected (events retain whatever properties were set at event time).
- **Deleted profiles:** Deleting a profile via the Engage API removes all profile properties but does NOT delete associated events. Those events will appear as if from an anonymous user.
- **Duplicate profiles:** Same user with different `distinct_id` values creates separate profiles — Mixpanel does not auto-merge based on email or name. Merge only happens through the identity management API.
- **Profile property limits:** Max 2,000 properties per profile. Max 255 characters per property name (truncated silently beyond this). List properties: max 256 KB. Object properties: max 256 KB, max 255 keys, max 3 nesting levels.
- **Query API plan requirement:** The Engage Query API (for exporting profiles programmatically) requires a Growth or Enterprise plan.
- **Rate limits (Query API):** 60 queries/hour, 5 concurrent queries maximum (stricter than the Export API's 100 concurrent limit).
- **`behaviors` and `filter_by_cohort` are mutually exclusive:** Using both in the same request will result in an error.
- **`as_of_timestamp` required for large behavior-based exports:** When using the `behaviors` parameter to export 1,000+ profiles, `as_of_timestamp` must be included.
- **Group profiles:** Pass `data_group_id` to switch from user profiles to group profiles. The response structure is identical; `$distinct_id` becomes the group identifier instead of a user identifier.
- **`include_all_users` parameter:** When `true`, includes distinct_ids that have event history but no created profile record. Those results will have `$properties: {}`.
- **Historical properties (paid add-on):** Standard profiles only store the latest value of each property. With the Warehouse Connectors historical-properties add-on, property changes over time can be captured. These behave as separate properties from standard ones and generate warnings if conflicts occur.
- **`output_properties` filtering:** Specifying `output_properties` limits which properties appear in `$properties`. If a property is in `output_properties` but not set on a profile, it simply won't appear — no null placeholder is added.
- **ISO 8601 date format in profiles:** Date values in profile properties (including `$created`, `$last_seen`) are ISO 8601 strings with timezone offset (e.g. `"2026-05-25T01:51:13.348449+00:00"`), not Unix timestamps. This contrasts with event's `time` field which is Unix epoch.

**Source:** https://developer.mixpanel.com/reference/engage-query · https://docs.mixpanel.com/docs/data-structure/user-profiles · https://docs.mixpanel.com/docs/data-structure/property-reference/reserved-properties · https://docs.mixpanel.com/docs/export-methods

---

## Cross-object relationships & identifiers

| Relationship | Mechanism | Stability |
|---|---|---|
| Event → Profile | `events.properties.distinct_id` = `profiles.results[*].$distinct_id` | Canonical distinct_id is stable after identity resolution; pre-merge events may have different IDs that are later resolved. |
| Event deduplication | `events.properties.$insert_id` combined with `(event, time, distinct_id)` tuple | `$insert_id` is stable per event transmission; changing any of the four fields creates a new event. |
| Pagination (profiles) | `session_id` from Engage API response | Valid only for the duration of the export session; do not cache across runs. |
| Identity cluster | `$user_id` / `$device_id` (Simplified) or `$identify`/`$merge`/`$create_alias` events (Original) | Simplified: `distinct_id` always resolves to `$user_id`. Original: Mixpanel selects the canonical ID; may change. |

**ID stability notes:**
- The `distinct_id` in events is the canonical ID at ingest time. If identity is merged later, historical events are retroactively queryable under the canonical ID at query time — but the raw export still shows the ID as it was at ingest (pre-merge ID may appear). Use the Query API reports for merged views; raw export shows raw ingested IDs.
- `$insert_id` is not globally unique across all events; it is only used to deduplicate the specific `(event, time, distinct_id, $insert_id)` tuple.
- `mp_original_distinct_id` provides the pre-hot-shard ID when events have been transformed.

---

## Integration-wide exceptions, gotchas & dynamic fields

1. **Custom property schema is fully open.** Both events and profiles accept any property name (up to 255 chars) and any supported data type. There is no schema enforcement at ingestion. Property names are case-sensitive across the entire platform. The soft limit of 5,000 distinct event names and the per-event max of 255 properties exist, but exceeding them degrades UI experience rather than causing hard failures.

2. **Two `$insert_id` values in our stored payloads.** The raw export event object has one canonical structure (`event` + `properties`). Our ingestion layer added a top-level `insert_id` field on the stored envelope. The Mixpanel `$insert_id` lives in `properties.$insert_id`. These are two separate values in our stored records — both are present with different UUIDs.

3. **Timezone split by project creation date.** `time` in events is UTC for projects created after 2023-01-01, and project-local timezone for older projects. This is not a per-event flag — it applies uniformly to the entire project.

4. **Profile property types behave differently than event properties in size:** Object and List properties in profiles are bounded at 256 KB (vs 8 KB for events), making profiles the appropriate location for large structured attributes like product catalogs or permission arrays.

5. **`$` and `mp_` prefixed property names are reserved.** Creating custom properties starting with `$` or `mp_` is strongly discouraged and may cause silent conflicts with current or future Mixpanel system properties. The `$bucket`/`bucket` property name is especially dangerous — it causes events to disappear from the UI.

6. **Authentication method affects required parameters.** Service account auth requires `project_id` as a query param. Project secret auth does not. Mixing them (service account credentials without `project_id`) produces 401 errors.

7. **Engage API rate limits are stricter than Export API.** Export API: 60 req/hr, 100 concurrent. Engage (Query API): 60 req/hr, 5 concurrent. Both return HTTP 429 when exceeded.

8. **Profile query API requires Growth or Enterprise plan.** The raw Engage API endpoint is not available on the free Starter plan.

9. **Session events are synthetic.** `Session Start` and `Session End` events are generated by Mixpanel's report engine, not by actual SDK tracking calls. They appear in some report-based exports but may not appear in raw event exports (they are computed at query time, not stored as raw events).

10. **Boolean coercion quirks.** String `"false"`, `0`, `null`, and `undefined` all coerce to boolean `false`. Only the JSON literal `false` is the canonical representation; ingesting `"false"` (as a string) may be coerced to boolean `false` in boolean-typed properties.

11. **Date property precision loss.** Unix timestamps are accepted at millisecond precision at ingestion but exported at second precision (the milliseconds are truncated in the export).

12. **Identity Merge system is project-level, not per-event.** The choice between Simplified ID Merge (default for organizations created April 2024+) and Original ID Merge determines which identity-related reserved properties appear in the event stream. A project cannot mix both systems.

13. **`$geo_source: "reverse_geocoding"`** only appears in profiles when location was derived from `$latitude`/`$longitude` explicitly set on the profile. Absence means IP-based geolocation was used (or no geolocation data available).

14. **EU data residency enforcement (July 2026).** EU projects created before August 18, 2025, must migrate to EU-specific SDK endpoints by July 2026. After this date, US endpoints will not accept EU project traffic.

15. **TLS 1.0/1.1 dropped (April 2026).** All connections to Mixpanel APIs must use TLS 1.2 or higher.

---

## Sources

- **Raw Data Export API reference:** https://developer.mixpanel.com/reference/raw-event-export
- **Engage Query API reference:** https://developer.mixpanel.com/reference/engage-query
- **Default Properties:** https://docs.mixpanel.com/docs/data-structure/property-reference/default-properties
- **Reserved Properties:** https://docs.mixpanel.com/docs/data-structure/property-reference/reserved-properties
- **User Profiles:** https://docs.mixpanel.com/docs/data-structure/user-profiles
- **Events and Properties:** https://docs.mixpanel.com/docs/data-structure/events-and-properties
- **Supported Data Types:** https://docs.mixpanel.com/docs/data-structure/property-reference/data-type
- **Types of Properties:** https://docs.mixpanel.com/docs/data-structure/property-reference/properties
- **Export Methods overview:** https://docs.mixpanel.com/docs/export-methods
- **Geolocation / IP properties:** https://docs.mixpanel.com/docs/tracking-best-practices/geolocation
- **Hot Shard Limits:** https://docs.mixpanel.com/docs/tracking-best-practices/distinct-id-limits
- **EU Data Residency:** https://docs.mixpanel.com/docs/privacy/eu-residency
- **API Overview (domains):** https://github.com/mixpanel/docs/blob/main/reference/Mixpanel%20APIs/overview.md
- **Service Account Authentication:** https://github.com/mixpanel/docs/blob/main/reference/Mixpanel%20APIs/authentication/service-accounts.md
- **Export OpenAPI Spec:** https://github.com/mixpanel/docs/blob/main/openapi/src/export.openapi.yaml
- **Engage Query GitHub doc:** https://github.com/mixpanel/docs/blob/main/reference/Query%20API/engage/engage-query.md
- **dltHub Mixpanel source:** https://dlthub.com/context/source/mixpanel
- **DLT Ingestion Research (internal):** /Users/aryamahadik/Documents/final_ai_brain/DLT_INGESTION_RESEARCH.md
