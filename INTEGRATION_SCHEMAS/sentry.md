# Sentry — API Data Schema

> Sentry is an application monitoring and error-tracking platform. Teams instrument their applications with Sentry SDKs to capture exceptions, performance traces, and session data; Sentry groups individual error events into **Issues**, ties them to **Releases** (software versions), and organizes work under **Projects** and **Teams** within an Organization. The REST API version is **v0** (the current stable version, despite the designation); base URL is `https://sentry.io/api/0/` for the US region or `https://de.sentry.io/api/0/` for the EU (DE) region. All calls are authenticated via `Authorization: Bearer {token}` using a user auth token, internal integration token, or OAuth2 access token (PAT is the standard dlt ingest approach). The scoped permission model means different tokens may see different fields — notably `project:read`, `event:read`, and `org:read` are the minimum for read access to the five streams below. The object model is hierarchical: an **Organization** contains **Teams** and **Projects**; a **Project** receives error **Events**; Events are grouped into **Issues**; **Releases** are version markers that span one or more Projects and link to Commits and Deploys.

---

## issues  —  `GET /api/0/projects/{organization_slug}/{project_slug}/issues/`

An **Issue** (also called a "Group") is a de-duplicated, aggregated collection of individual error Events that Sentry determines share the same root cause via its fingerprinting algorithm. Issues are the primary unit of triage — they carry aggregate counts, severity, status, and the linked firstSeen/lastSeen window. The list endpoint supports filtering by query, environment, project, status, and date range; the detail endpoint (`GET /api/0/issues/{issue_id}/`) returns the full object with additional arrays (activity, seenBy, firstRelease, lastRelease, tags, participants). The organization-scoped list endpoint `GET /api/0/organizations/{organization_slug}/issues/` has the same response shape with an additional `owners` field.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric ID of the issue, returned as a string | no | numeric string, e.g. `"200000"` | Primary key; stable forever; use this as `external_id` |
| `shortId` | string | Human-readable, project-scoped identifier (e.g. `CHECKOUT-42`) | no | `{PROJECT_KEY}-{N}` | Appears in UI and notifications; stable unless the project slug changes |
| `title` | string | One-line summary of the issue, typically the exception type + message | no | free text | Derived from the `metadata.type` + `metadata.value` concatenation for error issues |
| `culprit` | string | Code location Sentry identifies as the likely origin (function path, URL route, or file path) | no | free text, e.g. `checkout.validatePromoCode` | May be empty string if Sentry cannot identify a culprit |
| `permalink` | string | Absolute URL to the issue in the Sentry UI | no | URL | Changes if the organization slug changes |
| `logger` | string | Name of the logger that reported the issue (e.g. `django.request`) | yes (null) | free text | Null for SDK-captured exceptions without an explicit logger |
| `level` | string | Severity classification | no | `fatal`, `error`, `warning`, `info`, `debug` | Always `error` for transaction-based issues; set by the SDK or server-side rules |
| `status` | string | Resolution lifecycle state | no | `unresolved`, `resolved`, `ignored` (displayed as "archived" in current UI) | `ignored` is the API value for the UI state "archived" |
| `substatus` | string | More granular resolution state that refines `status` | yes (null) | `ongoing`, `escalating`, `regressed`, `new`, `archived_until_escalating`, `archived_until_condition_met`, `archived_forever` | Only present on `unresolved` and `ignored` issues; added in v2023+ |
| `statusDetails` | object | Contextual data about the current status transition | no (may be empty `{}`) | see sub-table below | Non-empty when status was set by automation or has expiry; empty object `{}` on simple transitions |
| `isPublic` | boolean | Whether the issue has a public share link enabled | no | `true`/`false` | Public URLs expose truncated event data to unauthenticated viewers |
| `isBookmarked` | boolean | Whether the **calling user** has bookmarked this issue | no | `true`/`false` | User-scoped; different users see different values |
| `isSubscribed` | boolean | Whether the calling user receives notifications for this issue | no | `true`/`false` | User-scoped |
| `subscriptionDetails` | object | Details about subscription state | yes (null) | `{reason: string}` | Null when not subscribed; `reason` is e.g. `"commented"`, `"assigned"` |
| `hasSeen` | boolean | Whether the calling user has viewed the issue | no | `true`/`false` | User-scoped; resets on regression |
| `assignedTo` | object | The user or team assigned to handle this issue | yes (null) | see sub-table below | Null when unassigned |
| `count` | string | Total number of raw events grouped into this issue | no | numeric string, e.g. `"279"` | Returned as a string even though it is a count; may be approximate for high-volume issues |
| `userCount` | integer | Number of distinct users affected by this issue | no | non-negative integer | Approximate for very high-volume issues; 0 if user context not sent by SDK |
| `numComments` | integer | Number of comments added to this issue by team members | no | non-negative integer | — |
| `firstSeen` | string | ISO 8601 timestamp of the first observed event in this issue | no | `YYYY-MM-DDTHH:MM:SS.ffffff+00:00` | UTC with microseconds; does not change once set |
| `lastSeen` | string | ISO 8601 timestamp of the most recent event | no | `YYYY-MM-DDTHH:MM:SS.ffffff+00:00` | Updated on each new event ingestion |
| `platform` | string | Programming language or platform SDK used (e.g. `python`, `javascript`, `java`) | no | SDK platform slugs; see Sentry platform list | Derived from the event payload |
| `type` | string | Issue type classification (broad category) | no | `default`, `error`, `csp`, `hpkp`, `expectct`, `expectstaple`, `transaction` | `default` for most SDK-captured errors |
| `issueCategory` | string | Higher-level category for the issue | no | `error`, `performance`, `replay`, `cron`, `uptime` | Added to support non-error issue types; `error` for SDK exceptions |
| `issueType` | string | Specific issue type within the category | no | `error` (general), `performance_n_plus_one_db_queries`, `performance_slow_db_query`, `performance_http_overhead`, `uptime_domain_failure`, `monitor_check_in_failure`, etc. | Extends `issueCategory`; partial enum — Sentry adds new values with product releases |
| `isUnhandled` | boolean | Whether the exception was unhandled (uncaught) at the time it was raised | no | `true`/`false` | Populated from `mechanism.handled` in the event; absent from some older issues |
| `priority` | string | Sentry-assigned or user-set priority level | yes (null) | `critical`, `high`, `medium`, `low` | Added in 2023; null on older issues before the field existed |
| `priorityLockedAt` | string (timestamp) | When the priority was manually locked by a user | yes (null) | ISO 8601 | Null when priority is algorithm-managed |
| `seerFixabilityScore` | number | AI-generated score estimating how fixable the issue is | yes (null) | 0.0–1.0 float | Sentry Seer feature; null if not computed or feature not enabled |
| `seerAutofixLastTriggered` | string (timestamp) | Timestamp the Seer Autofix was last triggered for this issue | yes (null) | ISO 8601 | Null if Autofix has never run |
| `seerExplorerAutofixLastTriggered` | string (timestamp) | Timestamp the Seer Explorer Autofix was last triggered | yes (null) | ISO 8601 | Null if feature never triggered |
| `annotations` | array | External issue tracker links (e.g. Jira, GitHub) attached to this issue | no (may be empty `[]`) | array of objects; see sub-table | Populated when integrations are connected |
| `shareId` | string | Token used in the public share URL | yes (null) | opaque string | Null when `isPublic` is false |
| `stats` | object | Time-series event count bucketed by period | no | `{"24h": [[epoch, count], ...], "14d": [...]}` | Keys depend on query; each value is an array of `[unix_timestamp, event_count]` pairs; may be collapsed via `collapse=stats` query param |
| `metadata` | object | Structured metadata about the first/representative event | no | see sub-table below | Shape varies by `issueType`/`type` |
| `project` | object | The project this issue belongs to | no | see sub-table below | Nested; not a full project object |
| `firstRelease` | object | The release that was deployed when the issue was first seen | yes (null) | see releases section for shape | Null if release tracking is not configured |
| `lastRelease` | object | The release deployed when the issue was most recently seen | yes (null) | see releases section for shape | Null if release tracking not configured |
| `tags` | array | Aggregated tag key/value distributions for this issue | no (may be empty `[]`) | array of tag summary objects | Full tag distributions available via `GET /api/0/issues/{id}/tags/` |
| `activity` | array | Timeline of status changes and comments on this issue | no (may be empty `[]`) | array of activity objects | Only present on the detail endpoint, not the list |
| `seenBy` | array | Users who have viewed this issue | no (may be empty `[]`) | array of user objects | Only on detail endpoint |
| `participants` | array | Users involved (commented, assigned, subscribed) | no (may be empty `[]`) | array of user objects | Only on detail endpoint |
| `userReportCount` | integer | Number of user-submitted feedback reports for this issue | no | non-negative integer | Via the Sentry user feedback integration |
| `pluginActions` | array | Actions surfaced by connected plugins | no (may be empty `[]`) | array | Only on detail endpoint |
| `pluginIssues` | array | Issue tracker tickets created via plugins | no (may be empty `[]`) | array | Only on detail endpoint |
| `pluginContexts` | array | Extra context provided by plugins | no (may be empty `[]`) | array | Only on detail endpoint |

### issues.statusDetails (object)

Present in the root Issue object. Contains conditional sub-fields depending on how the issue transitioned.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `autoResolved` | boolean | Whether Sentry auto-resolved via the project's resolve-age setting | optional | Only present when status is `resolved` via auto-resolution |
| `ignoreCount` | integer | Event count threshold at which the ignore expires | optional | For count-based ignore |
| `ignoreUntil` | string (timestamp) | Date/time after which the ignore expires | optional | ISO 8601; for time-based ignore |
| `ignoreUserCount` | integer | Affected user count threshold at which ignore expires | optional | For user-count-based ignore |
| `ignoreUserWindow` | integer | Rolling time window (minutes) for `ignoreUserCount` | optional | — |
| `ignoreWindow` | integer | Rolling time window (minutes) for `ignoreCount` | optional | — |
| `actor` | object | The user who triggered the status change | optional | Has `id`, `name`, `email` |
| `inRelease` | string | The release version in which this was resolved | optional | Present on `resolved in next release` transitions |
| `inNextRelease` | boolean | Whether resolved-in-next-release was selected | optional | — |

### issues.assignedTo (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | ID of the assignee | no | Numeric string |
| `name` | string | Display name | no | — |
| `email` | string | Email (for user assignees) | yes | Absent for team assignees |
| `type` | string | Whether assigned to a user or team | no | `user` or `team` |
| `username` | string | Username (for user assignees) | yes | — |
| `avatarUrl` | string | Avatar image URL | yes | — |

### issues.metadata (object)

Shape varies by `issueCategory`/`type`:

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Exception class name (error issues) | yes | e.g. `PromoValidationError`; absent for non-error issues |
| `value` | string | Exception message or description (truncated) | yes | e.g. `"After the v2.2.1V deploy..."`; truncated to ~150 chars |
| `filename` | string | Source file where the exception was thrown | yes | — |
| `function` | string | Function name where the exception occurred | yes | — |
| `display_title_with_tree_label` | boolean | UI rendering flag | yes | — |
| `title` | string | Derived title for non-exception issues (e.g. CSP violations) | yes | Used instead of type+value for non-error issues |
| `uri` | string | URI related to the issue (e.g. for CSP issues) | yes | — |
| `directive` | string | CSP directive violated | yes | Only for CSP issues |

### issues.project (object — nested, not full Project)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Project numeric ID | no | — |
| `name` | string | Project display name | no | — |
| `slug` | string | Project URL slug | no | — |
| `platform` | string | Project's primary platform | yes | May be null for projects without a set platform |

### issues.annotations (array item object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `url` | string | Link to external issue tracker ticket | no | — |
| `displayName` | string | Human-readable label for the annotation | no | — |

**Edge cases & exceptions (issues):**
- The `count` field is a **string**, not an integer, despite representing a count. Cast explicitly when summing.
- The `status` API value `ignored` maps to the UI label "Archived" in Sentry's current product nomenclature (2023+ redesign). Documentation may use both terms.
- `substatus` was added later and is null for issues created before the field existed or for issues with certain `issueCategory` values.
- `isUnhandled` reflects the `mechanism.handled` field from the originating event; it may be absent on issues aggregated from events sent by older SDKs that did not include mechanism data.
- The list endpoint returns a subset of fields — `activity`, `seenBy`, `participants`, `userReportCount`, `pluginActions`, `pluginIssues`, `pluginContexts`, `firstRelease`, `lastRelease`, and `tags` are only present on `GET /api/0/issues/{issue_id}/` (the detail endpoint).
- `stats` can be collapsed by passing `collapse=stats` as a query parameter; removing it reduces payload size at the cost of losing the time-series data.
- Issues scoped to a project (`/projects/.../issues/`) default to `is:unresolved`. To get all statuses you must pass `query=` (empty string) or an explicit status filter.
- The `owners` field (suggested owners/codeowners) is returned by the organization-level list endpoint but not the project-level one, and requires `expand=owners` on some API versions.
- `seerFixabilityScore`, `seerAutofixLastTriggered`, `seerExplorerAutofixLastTriggered` are Sentry AI ("Seer") fields gated on plan and feature flag; they will be null for all organizations without this feature enabled.
- `priority` is null on issues created before Sentry introduced the priority system (~late 2023).
- The `shortId` human-readable key (e.g. `CHECKOUT-42`) is stable within a project but is reassigned if the project key changes.
- High-traffic issues may show an approximate `count` and `userCount` (Sentry uses sampling above certain thresholds).
- Pagination uses `Link` response header with `results=false` as the stop signal (not a `next` null), which differs from most REST APIs.

**Source:** https://docs.sentry.io/api/events/retrieve-an-issue/ · https://docs.sentry.io/api/events/list-a-projects-issues/ · https://docs.sentry.io/api/events/list-an-organizations-issues/ · https://docs.sentry.io/organization/integrations/integration-platform/webhooks/issues/

---

## events  —  `GET /api/0/issues/{issue_id}/events/`

An **Event** is a single occurrence that contributed to an Issue. Each event is the raw, unprocessed data envelope from one error or transaction moment: it carries the full stacktrace, breadcrumbs, HTTP request context, user identity, tags, SDK details, and contextual data captured at the moment of failure. Events are ephemeral — Sentry stores only a retention-based window of raw events (typically 90 days on paid plans, 30 days on free), though issue-level aggregates persist indefinitely. The `events` stream is fetched per-issue via the child endpoint; there is no global events list that covers all issues without scoping to a project (`GET /api/0/projects/{org}/{project}/events/`). Each event record is identified by `eventID` (the stable external key) and also has an `id` field (an alternate representation of the same identifier, sometimes formatted differently).

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `eventID` | string | Globally unique 32-hex-character event identifier | no | 32-char lowercase hex (UUID without hyphens), e.g. `4afaa48ec5834e9d9f75e1ce3b4a15e2` | **Primary key / external_id** for this stream; stable forever; used in URLs |
| `id` | string | Alternate event ID (may differ in format from `eventID`) | no | hex string, sometimes with hyphens | On some endpoints this is a UUID with hyphens; on others it matches `eventID` without hyphens |
| `groupID` | string | ID of the Issue (group) this event belongs to | no | numeric string | Foreign key → `issues.id` |
| `projectID` | string | ID of the project this event belongs to | no | numeric string | Foreign key → `projects.id` |
| `title` | string | Event title (exception class or error name) | no | free text | Shorter than the issue title; typically just the exception type |
| `message` | string | Full error message or event body | no | free text | May be truncated at the API level; use the `entries` array for full content |
| `platform` | string | Platform/SDK that generated this event | no | SDK platform slug, e.g. `python`, `javascript`, `java`, `native` | — |
| `type` | string | Event type | no | `error`, `csp`, `hpkp`, `expectct`, `expectstaple`, `default`, `transaction` | `error` for SDK exception captures |
| `dateCreated` | string | ISO 8601 timestamp when the event was created (client-side) | no | `YYYY-MM-DDTHH:MM:SS.ffffff+00:00` | This is the event timestamp as reported by the client SDK; may differ from `dateReceived` |
| `dateReceived` | string | ISO 8601 timestamp when Sentry ingested the event | yes | `YYYY-MM-DDTHH:MM:SS.ffffff+00:00` | Server-side ingestion time; present on detail endpoint only |
| `culprit` | string | Code path or route identified as the error origin | no | free text, e.g. `tasks.sync` | May be empty string |
| `location` | string | File and line reference for the primary frame | yes | free text, e.g. `checkout.py:42` | — |
| `dist` | string | Distribution identifier (for mobile/desktop builds) | yes (null) | free text | Used when multiple distributions exist for one release |
| `size` | integer | Size of the raw event payload in bytes | yes | integer | Only on detail endpoint |
| `previousEventID` | string | ID of the previous event in this issue | yes (null) | hex string | For navigating event-to-event within an issue |
| `nextEventID` | string | ID of the next event in this issue | yes (null) | hex string | For navigating event-to-event within an issue |
| `crashFile` | object | Reference to an attached crash dump or minidump file | yes (null) | `{id, name, headers, ...}` | Only for native crash events |
| `occurrence` | object | Occurrence-specific metadata for performance issues | yes (null) | object | Non-null for performance issue events |
| `userReport` | object | User-submitted feedback report attached to this event | yes (null) | `{name, email, comments}` | Populated when the user feedback widget was used |
| `fingerprints` | array of strings | Fingerprint values used by Sentry for grouping this event into its issue | no (may be `["{{ default }}"]`) | array of strings | The `{{ default }}` token means Sentry used its built-in algorithm; custom fingerprints are verbatim strings |
| `resolvedWith` | array of strings | Identifiers of the mechanisms used to resolve this event's group | no (may be `[]`) | array of strings | e.g. `["commit"]`, `["release"]` |
| `sdkUpdates` | array | Recommended SDK upgrades Sentry detected for this event | no (may be `[]`) | array of update recommendation objects | Each item has `type`, `message`, `sdkName`, `newSdkUrl` |
| `errors` | array | Processing errors Sentry encountered when ingesting the event | no (may be `[]`) | array of error objects with `type`, `message`, `data` | e.g. malformed stacktrace frames |
| `metadata` | object | Structured metadata about the event | no | same shape as issues.metadata | — |
| `user` | object | User context at the time of the event | yes (null) | see sub-table below | Null if no user context was provided by the SDK |
| `tags` | array | Key-value tags attached to this event | no (may be `[]`) | array of `{key: string, value: string}` objects | — |
| `entries` | array | Polymorphic array of structured event data | no | see sub-tables below | Each entry has a `type` discriminator; types: `exception`, `breadcrumbs`, `request`, `message`, `template`, `threads`, `stacktrace` |
| `packages` | object | Installed package/dependency versions at event time | yes (null) | `{package_name: version_string}` keyed object | SDK-provided; may be empty or null |
| `sdk` | object | Sentry SDK that captured the event | yes (null) | see sub-table below | — |
| `contexts` | object | Structured context bags (browser, OS, runtime, trace, etc.) | no (may be `{}`) | see sub-table below | Keys are context type names; values are context objects |
| `context` | object | Legacy/additional unstructured context | yes (null) | arbitrary key-value | Superseded by `contexts` but still present for backward compatibility |
| `_meta` | object | Metadata about redacted/trimmed fields in the event | no (may be `{}`) | keys mirror top-level event fields; values describe truncation | Used by Sentry's data scrubber / PII stripping |
| `release` | object | The release active at the time of the event | yes (null) | see sub-table below | Null if no release was configured or tagged |
| `groupingConfig` | object | The grouping configuration used to assign this event to its issue | yes (null) | `{id: string, enhancements: string}` | — |

### events.user (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Application-side user identifier | yes | String; may be a numeric ID cast to string |
| `username` | string | Username or login handle | yes (null) | — |
| `email` | string | User's email address | yes (null) | May be scrubbed by PII rules |
| `name` | string | Display name | yes (null) | — |
| `ip_address` | string | Client IP at the time of the event | yes (null) | May be scrubbed by PII rules; IPv4 or IPv6 |
| `data` | object | Custom user attributes provided by the SDK | yes (null) | arbitrary key-value | — |

### events.tags (array item)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `key` | string | Tag name | no | e.g. `release`, `environment`, `level`, `browser`, `os`, `server_name`, `device`, `runtime`, `transaction`, or any custom tag |
| `value` | string | Tag value | no | Free text; values like `production`, `v2.2.1`, `python 3.12.0` |

### events.entries — type: "exception" (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"exception"` | no | — |
| `data` | object | Container for exception chain | no | — |
| `data.values` | array | Ordered list of exceptions (innermost first) | no | — |
| `data.values[].type` | string | Exception class name | no | e.g. `PromoValidationError` |
| `data.values[].value` | string | Exception message | no | Full message string |
| `data.values[].module` | string | Python module or Java package of the exception class | yes (null) | — |
| `data.values[].threadId` | string | ID of the thread that raised the exception | yes (null) | — |
| `data.values[].mechanism` | object | How the exception was caught/raised | yes (null) | — |
| `data.values[].mechanism.type` | string | Mechanism identifier | no | e.g. `generic`, `excepthook`, `signal` |
| `data.values[].mechanism.handled` | boolean | Whether the exception was handled in application code | yes | `false` = unhandled/uncaught |
| `data.values[].mechanism.data` | object | Additional mechanism-specific data | yes (null) | — |
| `data.values[].stacktrace` | object | Processed stacktrace (in-app frames prioritized) | yes (null) | — |
| `data.values[].stacktrace.frames` | array | Stack frames, outermost to innermost | no | — |
| `data.values[].stacktrace.frames[].function` | string | Function or method name | yes (null) | — |
| `data.values[].stacktrace.frames[].filename` | string | Source file path (relative) | yes (null) | — |
| `data.values[].stacktrace.frames[].absPath` | string | Absolute source file path | yes (null) | — |
| `data.values[].stacktrace.frames[].module` | string | Module/package identifier | yes (null) | — |
| `data.values[].stacktrace.frames[].lineNo` | integer | Line number | yes (null) | — |
| `data.values[].stacktrace.frames[].colNo` | integer | Column number | yes (null) | — |
| `data.values[].stacktrace.frames[].inApp` | boolean | Whether this frame is in user application code (vs dependency) | no | `true` = user code; `false` = third-party library |
| `data.values[].stacktrace.frames[].context` | array | Surrounding source code lines as `[lineNo, code]` pairs | yes (null) | Only available with source maps or on-premise source context |
| `data.values[].stacktrace.frames[].vars` | object | Local variables at this frame | yes (null) | Key-value; may be scrubbed by PII rules |
| `data.values[].stacktrace.frames[].errors` | array | Frame-level processing errors | yes (null) | — |
| `data.values[].stacktrace.frames[].package` | string | Native library / bundle name | yes (null) | — |
| `data.values[].stacktrace.frames[].instructionAddr` | string | Native instruction address | yes (null) | Hex string; for native/symbolicated events |
| `data.values[].stacktrace.frames[].symbolAddr` | string | Symbol address | yes (null) | Hex string |
| `data.values[].stacktrace.frames[].symbol` | string | Resolved symbol name | yes (null) | — |
| `data.values[].stacktrace.frames[].trust` | string | Confidence level of the frame address | yes (null) | e.g. `fp`, `scan`, `cfi` |
| `data.values[].stacktrace.frames[].platform` | string | Platform override for this frame | yes (null) | — |
| `data.values[].stacktrace.hasSystemFrames` | boolean | Whether system (non-app) frames are present | no | — |
| `data.values[].stacktrace.framesOmitted` | array | `[start, end]` range of omitted frames (truncated stacks) | yes (null) | Two-element integer array |
| `data.values[].stacktrace.registers` | object | CPU register values (native events) | yes (null) | `{register_name: hex_value}` |
| `data.values[].rawStacktrace` | object | Pre-processed stacktrace before in-app tagging and grouping | yes (null) | Same structure as `stacktrace` |
| `data.values[].excOmitted` | array | `[start, end]` range of omitted exceptions in a chained exception | yes (null) | — |
| `data.hasSystemFrames` | boolean | Whether any exception in the chain has system frames | no | — |

### events.entries — type: "breadcrumbs" (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"breadcrumbs"` | no | — |
| `data` | object | Container | no | — |
| `data.values` | array | Ordered list of breadcrumbs (chronological) | no | — |
| `data.values[].type` | string | Breadcrumb type | no | `default`, `http`, `navigation`, `query`, `transaction`, `ui`, `user`, `error`, `debug`, `info`, `warning` |
| `data.values[].category` | string | Functional category | no | e.g. `http`, `navigation`, `console`, `sentry`, `ui.click` |
| `data.values[].message` | string | Breadcrumb message | yes (null) | — |
| `data.values[].level` | string | Severity at breadcrumb time | no | `fatal`, `error`, `warning`, `info`, `debug` |
| `data.values[].timestamp` | string | ISO 8601 timestamp of the breadcrumb | no | UTC with fractional seconds |
| `data.values[].event_id` | string | Associated event ID | yes (null) | — |
| `data.values[].data` | object | Additional context data | yes (null) | Arbitrary key-value; e.g. `{url, status_code, method}` for HTTP breadcrumbs |

### events.entries — type: "request" (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"request"` | no | — |
| `data` | object | HTTP request context | no | — |
| `data.url` | string | Full request URL | no | — |
| `data.method` | string | HTTP method | yes (null) | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, etc. |
| `data.query` | array | Query parameters as `[[key, value], ...]` pairs | yes (null) | — |
| `data.fragment` | string | URL fragment | yes (null) | — |
| `data.cookies` | array | Cookies as `[[name, value], ...]` pairs | yes (null) | May be scrubbed |
| `data.headers` | array | HTTP headers as `[[name, value], ...]` pairs | yes (null) | May be scrubbed (e.g. Authorization stripped) |
| `data.env` | object | Server environment variables (e.g. `SERVER_NAME`, `SERVER_PORT`) | yes (null) | May be scrubbed |
| `data.data` | object | Request body | yes (null) | May be scrubbed or truncated |
| `data.inferredContentType` | string | Content-Type inferred from the body | yes (null) | e.g. `application/json` |

### events.sdk (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `name` | string | SDK identifier | no | e.g. `sentry.python`, `sentry.javascript.react`, `sentry.java` |
| `version` | string | SDK version number | no | Semver string |

### events.contexts (object)

Keys are context type names; values are context-specific objects. Common contexts:

| Context key | Sub-field | Type | Description | Notes |
|---|---|---|---|---|
| `browser` | `name` | string | Browser name | e.g. `Chrome`, `Firefox` |
| `browser` | `version` | string | Browser version | e.g. `120.0.6099.71` |
| `browser` | `type` | string | Always `"browser"` | — |
| `os` | `name` | string | Operating system name | e.g. `macOS`, `Windows`, `Linux` |
| `os` | `version` | string | OS version | e.g. `14.0` |
| `os` | `type` | string | Always `"os"` | — |
| `os` | `kernel_version` | string | Kernel version | yes | |
| `runtime` | `name` | string | Runtime name | e.g. `CPython`, `node` |
| `runtime` | `version` | string | Runtime version | e.g. `3.12.0` |
| `runtime` | `type` | string | Always `"runtime"` | — |
| `trace` | `trace_id` | string | Distributed trace ID | 32-hex-char string |
| `trace` | `span_id` | string | Span ID within the trace | 16-hex-char string |
| `trace` | `op` | string | Operation name/type | e.g. `http.server`, `db.query` |
| `trace` | `type` | string | Always `"trace"` | — |
| `device` | `name` | string | Device name | Mobile device model |
| `device` | `model` | string | Device model | — |
| `device` | `arch` | string | CPU architecture | e.g. `arm64`, `x86_64` |
| `device` | `battery_level` | number | Battery level 0-100 | yes |
| `device` | `orientation` | string | Device orientation | `portrait` or `landscape` |
| `device` | `type` | string | Always `"device"` | — |
| `app` | `app_version` | string | Application version | — |
| `app` | `app_identifier` | string | App bundle ID | e.g. `com.example.app` |
| `app` | `build_type` | string | Build type | `debug`, `release` |
| `app` | `type` | string | Always `"app"` | — |
| `custom_name` | `type` | string | `"default"` for custom contexts | User-defined context bags have arbitrary fields |

### events.release (nested object within event)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `version` | string | Release version string | no | — |
| `ref` | string | Git reference (branch or tag) | yes (null) | — |
| `url` | string | Release URL | yes (null) | — |
| `dateCreated` | string | ISO 8601 creation timestamp | no | — |
| `dateReleased` | string | ISO 8601 release deployment timestamp | yes (null) | — |
| `commitCount` | integer | Number of commits in the release | no | — |
| `deployCount` | integer | Number of deploys for the release | no | — |
| `data` | object | Additional release metadata | no | May be empty `{}` |
| `lastCommit` | object | Most recent commit details | yes (null) | Has `id` (SHA), `message`, `dateCreated`, `repository`, `author` sub-objects |
| `lastDeploy` | object | Most recent deploy details | yes (null) | Has `id`, `name`, `environment`, `url`, `dateStarted`, `dateFinished` |

**Edge cases & exceptions (events):**
- Events have a **retention window** (typically 30 days free / 90 days paid). Queries for events outside retention return empty results, not an error.
- `eventID` is the stable external identifier; `id` may be the same value or formatted differently (with/without hyphens) depending on the endpoint. Use `eventID` as the primary key.
- The `entries` array is **polymorphic** — the `type` field is the discriminator. Additional entry types not documented above include `message` (plain log messages), `template` (template rendering errors), `threads` (multi-thread context), and `stacktrace` (standalone stacktrace without an exception).
- Stacktrace `vars` (local variables) and `context` (source code lines) are scrubbed or absent when PII rules are configured or source maps are not uploaded.
- `dateCreated` is the **client-side timestamp** as reported by the SDK; clock skew between client and server is common. `dateReceived` is the server ingestion timestamp (only on detail endpoint).
- The `_meta` object marks fields that were **redacted, trimmed, or filtered** by Sentry's data scrubber. A `null` value in `_meta` for a field means no modification; a nested object indicates what was removed.
- For the per-issue events endpoint (`/issues/{id}/events/`), the `full=true` query parameter returns the full event payload including all `entries`; without it, a lightweight version is returned.
- The project-level events endpoint (`/projects/{org}/{project}/events/`) requires `event:read` scope and is paginated via the `Link` header with `results=false` stop signal.
- Events for performance issues have `type=transaction` and carry a `spans` entry instead of `exception`.
- `user.ip_address` and `user.email` are scrubbed to `[Filtered]` when the project's "Scrub IP addresses" or PII scrubbing rules are enabled.
- The `packages` object can be very large for npm-based JavaScript projects (hundreds of entries).
- Per the ingest research: raw events are fetched via **per-issue fan-out** (`/issues/{id}/events/`), not a global endpoint, meaning O(N_issues) API calls are required. The analytics/Explore endpoint is a different product and returns aggregate, not raw event, data.

**Source:** https://docs.sentry.io/api/events/retrieve-an-event-for-a-project/ · https://docs.sentry.io/api/events/retrieve-an-issue-event/ · https://docs.sentry.io/api/events/list-an-issues-events/ · https://docs.sentry.io/api/events/list-a-projects-error-events/

---

## projects  —  `GET /api/0/organizations/{organization_slug}/projects/`

A **Project** in Sentry is a container for events and issues that corresponds to a single application, service, or codebase being monitored. Projects belong to an Organization and are linked to one or more Teams for access control. Each project has a unique DSN (Data Source Name) used by the SDK to route events to it, a platform setting, and extensive configuration options governing data processing, filtering, grouping, and alerting. The list endpoint returns a lightweight project object; the detail endpoint (`GET /api/0/projects/{org}/{project}/`) returns the full object including `options`, `plugins`, `organization`, and all feature/access arrays.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric ID of the project | no | numeric string, e.g. `"300000"` | Primary key; stable |
| `slug` | string | URL-friendly project identifier | no | lowercase alphanumeric + hyphens | Appears in API paths and the Sentry UI; can be changed by admins |
| `name` | string | Human-readable project name | no | free text | — |
| `platform` | string | Primary programming platform/SDK | yes (null) | SDK platform slugs, e.g. `python`, `javascript`, `java`, `react-native`, `native`, `other` | Null if not explicitly set |
| `dateCreated` | string | ISO 8601 creation timestamp | no | UTC ISO 8601 | — |
| `status` | string | Project lifecycle status | no | `active`, `pending_deletion`, `deletion_in_progress` | — |
| `isBookmarked` | boolean | Whether the calling user has bookmarked this project | no | `true`/`false` | User-scoped |
| `isMember` | boolean | Whether the calling user is a member of this project | no | `true`/`false` | User-scoped |
| `isInternal` | boolean | Whether this is an internal Sentry project | no | `true`/`false` | Always `false` for customer-created projects |
| `isPublic` | boolean | Whether the project allows public access to error pages | no | `true`/`false` | — |
| `hasAccess` | boolean | Whether the calling user has access | no | `true`/`false` | User-scoped |
| `firstEvent` | string | ISO 8601 timestamp of the first received event | yes (null) | UTC ISO 8601 | Null for newly created projects with no events yet |
| `firstTransactionEvent` | boolean | Whether a transaction event has ever been received | no | `true`/`false` | — |
| `color` | string | Hex color assigned to the project for UI display | no | CSS hex color, e.g. `#bf5b3f` | — |
| `features` | array of strings | Feature flags enabled for this project | no | See below | — |
| `access` | array of strings | Permission scopes the calling user has on this project | no | See below | — |
| `processingIssues` | integer | Count of active data processing issues | no | non-negative integer | Non-zero indicates problems with symbol files, source maps, etc. |
| `defaultEnvironment` | string | Default environment name for filtering | yes (null) | free text, e.g. `production` | — |
| `relayPiiConfig` | string | JSON string of Relay PII (Personally Identifiable Information) scrubbing config | yes (null) | JSON string | Deserialized to an object for use |
| `isDynamicallySampled` | boolean | Whether dynamic sampling is enabled | no | `true`/`false` | — |
| `hasMinifiedStackTrace` | boolean | Whether minified stack traces have been received | no | `true`/`false` | Relevant for JS projects needing source maps |
| `hasFeedbacks` | boolean | Whether user feedback has been submitted | no | `true`/`false` | — |
| `hasNewFeedbacks` | boolean | Whether new (unread) user feedback exists | no | `true`/`false` | — |
| `hasMonitors` | boolean | Whether cron monitors are configured | no | `true`/`false` | — |
| `hasProfiles` | boolean | Whether performance profiles exist | no | `true`/`false` | — |
| `hasReplays` | boolean | Whether session replays are available | no | `true`/`false` | — |
| `hasFlags` | boolean | Whether feature flags are configured | no | `true`/`false` | — |
| `hasSessions` | boolean | Whether session tracking data exists | no | `true`/`false` | — |
| `hasLogs` | boolean | Whether log data has been received | no | `true`/`false` | — |
| `hasTraceMetrics` | boolean | Whether trace metrics data exists | no | `true`/`false` | — |
| `hasInsightsHttp` | boolean | Whether HTTP performance insights are enabled/present | no | `true`/`false` | Insights feature flag |
| `hasInsightsDb` | boolean | Whether database performance insights exist | no | `true`/`false` | — |
| `hasInsightsAssets` | boolean | Whether asset performance insights exist | no | `true`/`false` | — |
| `hasInsightsAppStart` | boolean | Whether app startup insights exist | no | `true`/`false` | — |
| `hasInsightsScreenLoad` | boolean | Whether screen load insights exist | no | `true`/`false` | — |
| `hasInsightsVitals` | boolean | Whether Web Vitals insights exist | no | `true`/`false` | — |
| `hasInsightsCaches` | boolean | Whether cache performance insights exist | no | `true`/`false` | — |
| `hasInsightsQueues` | boolean | Whether queue performance insights exist | no | `true`/`false` | — |
| `hasInsightsAgentMonitoring` | boolean | Whether AI agent monitoring insights exist | no | `true`/`false` | — |
| `hasInsightsMCP` | boolean | Whether MCP (Model Context Protocol) insights exist | no | `true`/`false` | — |
| `latestRelease` | object | The most recently created release for this project | yes (null) | `{version: string}` | Null if no releases have been created |
| `team` | object | Primary team associated with this project | yes (null) | `{id, name, slug}` | Null if no team assignment; use `teams` for full list |
| `teams` | array | All teams associated with this project | no (may be `[]`) | array of `{id, name, slug}` | — |
| `avatar` | object | Project avatar configuration | no | `{avatarType: string, avatarUuid: string or null}` | `avatarType` is `"letter_avatar"` by default |
| `organization` | object | Parent organization details | no | see sub-table below | Full on detail endpoint; abbreviated on list |

**Detail-endpoint-only fields (not returned by the list):**

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `options` | object | Full project configuration settings | no | see sub-table below | Large object; only on detail endpoint |
| `digestsMinDelay` | integer | Minimum delay (seconds) between digest notifications | no | default 180 | — |
| `digestsMaxDelay` | integer | Maximum delay (seconds) for digest batching | no | default 600 | — |
| `subjectPrefix` | string | Email notification subject prefix | no | free text | — |
| `subjectTemplate` | string | Email notification subject template | no | — | — |
| `allowedDomains` | array of strings | Domains allowed for CORS error ingestion | no | array of domain strings | — |
| `resolveAge` | integer | Age in hours after which unresolved issues auto-resolve | no | default 168 (7 days); 0 = disabled | — |
| `dataScrubber` | boolean | Whether default data scrubbing is enabled | no | `true`/`false` | — |
| `dataScrubberDefaults` | boolean | Whether Sentry's built-in PII patterns are applied | no | `true`/`false` | — |
| `safeFields` | array | Fields excluded from data scrubbing | no | array of strings | — |
| `storeCrashReports` | integer | Max crash reports stored per issue | no | 0–20, or unlimited | — |
| `sensitiveFields` | array | Fields always scrubbed regardless of data scrubber | no | array of strings | — |
| `scrubIPAddresses` | boolean | Whether IP addresses are scrubbed from events | no | `true`/`false` | — |
| `scrapeJavaScript` | boolean | Whether Sentry fetches JavaScript source files | no | `true`/`false` | — |
| `groupingConfig` | string | ID of the active grouping configuration | no | e.g. `"newstyle:2023-01-11"` | — |
| `groupingEnhancements` | string | Custom grouping enhancement rules | no | multi-line string | — |
| `derivedGroupingEnhancements` | string | Automatically derived enhancements | no | — | — |
| `secondaryGroupingConfig` | string | Secondary grouping config for migration periods | no | — | — |
| `secondaryGroupingExpiry` | integer | Unix timestamp when secondary grouping expires | no | epoch seconds | — |
| `fingerprintingRules` | string | Custom fingerprinting rules | no | multi-line string | — |
| `securityToken` | string | Token for security report endpoints (CSP, HPKP) | no | opaque string | — |
| `securityTokenHeader` | string | Custom HTTP header to verify security reports | yes (null) | — | — |
| `verifySSL` | boolean | Whether SSL is verified for security reports | no | `true`/`false` | — |
| `plugins` | array | Installed plugins/integrations for this project | no (may be `[]`) | array of plugin objects; see sub-table | — |
| `platforms` | array | All platforms seen in events (vs the single configured `platform`) | no | array of platform slug strings | — |
| `builtinSymbolSources` | array | Built-in symbol sources enabled (for native crash symbolication) | no | e.g. `["ios", "android", "chromium"]` | — |
| `symbolSources` | string | JSON string of custom symbol source configurations | no | JSON string | — |
| `dynamicSamplingBiases` | array | Dynamic sampling bias configuration | no | array of `{id: string, active: boolean}` | e.g. `boostEnvironments`, `boostLatestRelease` |
| `highlightTags` | array | Tags configured for issue list highlighting | no | array of tag key strings | — |
| `highlightContext` | object | Context keys configured for highlighting | no | — | — |
| `highlightPreset` | object | Preset highlighting configuration | no | `{tags: array, context: object}` | — |
| `autofixAutomationTuning` | string | Seer Autofix automation level | no | `off`, `low`, `medium`, `high` | Seer AI feature |
| `seerScannerAutomation` | boolean | Whether Seer scanner is automated | no | `true`/`false` | — |
| `seerNightshiftTweaks` | null | Seer nightshift configuration | yes (null) | Currently always null in docs | — |
| `scmSourceContextEnabled` | boolean | Whether SCM source context is enabled | no | `true`/`false` | — |
| `debugFilesRole` | string | Minimum role required to manage debug files | yes (null) | role slug | — |
| `tempestFetchScreenshots` | boolean | Whether Tempest fetches screenshots | no | `true`/`false` | — |

### projects.features (array values — common strings)

`alert-filters`, `custom-inbound-filters`, `discard-groups`, `minidump`, `rate-limits`, `servicehooks`, `similarity-indexing`, `similarity-view`, `performance-tracing`, `profiling`, `session-replay`, `crons`, `uptime`

### projects.access (array values — permission scopes)

`project:read`, `project:write`, `project:admin`, `project:releases`, `event:read`, `event:write`, `event:admin`, `team:read`, `team:write`, `team:admin`, `org:read`, `org:integrations`, `member:read`, `alerts:read`, `alerts:write`

### projects.organization (nested object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Organization numeric ID | no | — |
| `slug` | string | Organization URL slug | no | — |
| `name` | string | Organization display name | no | — |
| `dateCreated` | string | ISO 8601 creation timestamp | no | — |
| `isEarlyAdopter` | boolean | Early adopter program membership | no | — |
| `allowMemberInvite` | boolean | Whether members can invite others | no | — |
| `allowMemberProjectCreation` | boolean | Whether members can create projects | no | — |
| `allowSuperuserAccess` | boolean | Whether Sentry superusers have access | no | — |
| `require2FA` | boolean | Whether 2FA is enforced org-wide | no | — |
| `features` | array of strings | Organization-level features enabled | no | — |
| `status` | object | Organization status `{id: string, name: string}` | no | — |
| `avatar` | object | `{avatarType: string, avatarUuid: string or null}` | no | — |
| `links` | object | `{organizationUrl: string, regionUrl: string}` | no | — |
| `hasAuthProvider` | boolean | Whether SSO/auth provider is configured | no | — |

### projects.options (object — selected important keys)

The `options` object contains all project configuration settings. Key groups:

| Key | Type | Description | Default |
|---|---|---|---|
| `sentry:resolve_age` | integer | Auto-resolve age in hours | 168 |
| `sentry:scrub_data` | boolean | Enable data scrubbing | — |
| `sentry:scrub_defaults` | boolean | Use Sentry's default PII patterns | — |
| `sentry:scrub_ip_address` | boolean | Scrub IP addresses from events | — |
| `sentry:scrape_javascript` | boolean | Fetch JS source for source maps | — |
| `sentry:sensitive_fields` | array | Fields always scrubbed | `[]` |
| `sentry:safe_fields` | array | Fields excluded from scrubbing | `[]` |
| `sentry:token` | string | Security report token | — |
| `sentry:verify_ssl` | boolean | Verify SSL for security reports | — |
| `sentry:store_crash_reports` | integer | Max crash reports per issue | 5 |
| `sentry:grouping_config` | string | Grouping algorithm ID | — |
| `sentry:secondary_grouping_config` | string | Secondary grouping ID | — |
| `sentry:secondary_grouping_expiry` | integer | Secondary grouping expiry epoch | — |
| `sentry:origins` | array | Allowed CORS origins | `[]` |
| `sentry:relay_pii_config` | string or null | Relay PII config JSON | null |
| `sentry:csp_ignored_sources_defaults` | boolean | Use default CSP ignore list | — |
| `sentry:csp_ignored_sources` | string | Custom CSP sources to ignore | — |
| `sentry:default_environment` | string | Default filtering environment | — |
| `sentry:builtin_symbol_sources` | array | Native symbol sources enabled | `[]` |
| `filters:blacklisted_ips` | string | Newline-separated IPs to block | `""` |
| `filters:releases` | string | Release glob patterns to filter | `""` |
| `filters:error_messages` | string | Error message patterns to filter | `""` |
| `filters:react-hydration-errors` | boolean | Filter React hydration errors | — |
| `filters:chunk-load-error` | boolean | Filter webpack chunk load errors | — |
| `mail:subject_prefix` | string | Email subject prefix | — |
| `digests:mail:minimum_delay` | integer | Min digest delay seconds | 180 |
| `digests:mail:maximum_delay` | integer | Max digest delay seconds | 600 |
| `quotas:spike-protection-disabled` | boolean | Disable spike protection | — |
| `feedback:branding` | boolean | Show Sentry branding in feedback widget | — |
| `sentry:transaction_name_cluster_rules` | array | Transaction name clustering rules | `[]` |

### projects.plugins (array item object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Plugin slug identifier | no | — |
| `name` | string | Plugin display name | no | — |
| `slug` | string | Plugin URL slug | no | Same as `id` usually |
| `shortName` | string | Short display name | no | — |
| `type` | string | Plugin type | no | e.g. `"issue-tracking"`, `"notification"` |
| `canDisable` | boolean | Whether the plugin can be disabled by users | no | — |
| `isTestable` | boolean | Whether a test notification can be sent | no | — |
| `hasConfiguration` | boolean | Whether the plugin has configurable settings | no | — |
| `metadata` | object | Plugin metadata | no | Arbitrary object |
| `contexts` | array | Context types provided by the plugin | no | — |
| `status` | string | Plugin status | no | `"enabled"`, `"disabled"` |
| `assets` | array | CSS/JS assets to load | no | — |
| `doc` | string | Plugin documentation URL or text | no | — |
| `firstPartyAlternative` | string | Slug of a first-party replacement | yes (null) | Set for deprecated plugins with first-party alternatives |
| `deprecationDate` | string | Date the plugin was deprecated | yes (null) | ISO date string |
| `altIsSentryApp` | string | Whether the alternative is a Sentry App | yes (null) | — |
| `enabled` | boolean | Whether the plugin is currently enabled | no | — |
| `version` | string | Plugin version | no | semver |
| `author` | object | `{name: string, url: string}` | no | — |
| `isDeprecated` | boolean | Whether the plugin is deprecated | no | — |
| `isHidden` | boolean | Whether the plugin is hidden from the UI | no | — |
| `description` | string | Plugin description | no | — |
| `features` | array of strings | Features this plugin provides | no | — |
| `featureDescriptions` | array | Feature descriptions with gate info | no | each has `{description, featureGate}` |
| `resourceLinks` | array | Documentation links | no | each has `{title, url}` |

**Edge cases & exceptions (projects):**
- Our stored payloads contain only `id`, `name`, `slug`, `platform`, `dateCreated`, and `status` — a very thin subset of what the API returns. The full object from `GET /api/0/projects/{org}/{project}/` includes 50+ additional fields.
- The `features` array content varies by Sentry plan — paid features like `rate-limits`, `similarity-indexing`, `profiling`, `session-replay` only appear when the plan includes them.
- `options` is only returned on the detail endpoint and requires `project:read` scope at minimum; some option keys require `project:admin`.
- `plugins` on the detail endpoint may include deprecated plugins still installed but no longer functional.
- `team` (singular) vs `teams` (plural): `team` returns the primary associated team; `teams` returns all. Both may be empty/null for unclaimed projects.
- `platform` is nullable — newly created projects without an explicit SDK selection return `null`.
- The `dynamicSamplingBiases` field controls which automatic sampling boosts are active; the full set of bias IDs may expand with Sentry product releases.
- `latestRelease` only contains `{version}` — to get the full release object, follow up with the releases endpoint.
- `processingIssues > 0` signals that uploaded symbol files or source maps need attention; the issues themselves are accessible via `GET /api/0/projects/{org}/{project}/processingissues/`.
- `slug` is mutable — project slugs can be changed, which breaks any hardcoded API paths. Always follow from org slug + project slug fetched from this endpoint.

**Source:** https://docs.sentry.io/api/projects/retrieve-a-project/ · https://docs.sentry.io/api/projects/list-projects/ (redirected to org-projects endpoint)

---

## releases  —  `GET /api/0/organizations/{organization_slug}/releases/`

A **Release** is a versioned deployment of an application tracked in Sentry. Releases correlate issues to specific code versions, track deploy history, and (when linked to a code repository) associate commits with error events. They enable "Resolved In Release" tracking, release health (sessions, crash-free rates), and suspect commit identification. A release exists at the organization level and can span multiple projects. The version string is user-defined and may follow semver, git SHA, or any string convention. The `projects` child endpoint and `releases/{version}` endpoint provide more detail; the list endpoint returns the core release object.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Numeric internal ID of the release | no | positive integer | **This is the correct primary key.** The ingest research notes that the catalog incorrectly uses `version` as PK; `id` is the stable numeric identifier. Cast to string for `external_id` |
| `version` | string | The version string for this release | no | User-defined; e.g. `v2.2.1`, `abc123` (git SHA), `1.0.0+build.42` | Unique per organization; the human-facing identifier |
| `shortVersion` | string | Display-friendly shortened version | no | Truncated/abbreviated form of `version` | e.g. `v2.2.1V`; for long git SHAs it shows the first 12 chars |
| `status` | string | Release status | no | `open`, `archived` | `open` = active; `archived` = explicitly archived by user |
| `ref` | string | Git branch or tag reference associated with this release | yes (null) | Free text; e.g. `main`, `release/v2.2.1` | — |
| `url` | string | External URL for the release (e.g. GitHub release page) | yes (null) | URL | Optional; user-supplied |
| `dateCreated` | string | ISO 8601 timestamp when the release was created in Sentry | no | UTC ISO 8601, e.g. `2026-05-22T11:34:23.391809+00:00` | Always present |
| `dateReleased` | string | ISO 8601 timestamp when the release was deployed | yes (null) | UTC ISO 8601 | Null if not explicitly set; may be auto-set on first deploy |
| `commitCount` | integer | Number of commits associated with this release | no | non-negative integer; 0 if no repo is linked | — |
| `deployCount` | integer | Number of deploys created for this release | no | non-negative integer | — |
| `newGroups` | integer | Count of new issue groups that first appeared in this release | no | non-negative integer | — |
| `data` | object | Arbitrary additional metadata attached at release creation | no (may be `{}`) | key-value pairs | User-supplied; rarely populated |
| `owner` | string | Username/email of the release owner | yes (null) | Free text | — |
| `userAgent` | string | User-Agent of the client that created the release via the API | yes (null) | HTTP User-Agent string | Records how the release was created (CLI, CI, SDK) |
| `firstEvent` | string | ISO 8601 timestamp of the first event received in this release | yes (null) | UTC ISO 8601 | Null until the first error event is received with this release tag |
| `lastEvent` | string | ISO 8601 timestamp of the most recent event in this release | yes (null) | UTC ISO 8601 | Null until first event |
| `projects` | array | Projects associated with this release | no | array of project summary objects; see sub-table | — |
| `authors` | array | Authors of commits in this release | no (may be `[]`) | array of author/user objects; see sub-table | Empty when no commits are linked |
| `lastCommit` | object | The most recent commit in this release | yes (null) | see sub-table below | Null when no repository is linked |
| `lastDeploy` | object | The most recent deploy for this release | yes (null) | see sub-table below | Null when no deploys have been created |
| `versionInfo` | object | Structured parsed version information | yes | see sub-table below | Only on detail endpoint in some API versions |
| `currentProjectMeta` | object | Per-project metadata for the current project context | no (may be `{}`) | — | Only meaningful when scoped to a project |
| `adoptionStages` | object | Per-project adoption stage data | yes | keys are project slugs; values are adoption objects | Only on detail/list when `adoptionStages=1` query param is passed |

### releases.projects (array item)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Project numeric ID | no | — |
| `slug` | string | Project URL slug | no | — |
| `name` | string | Project display name | no | — |
| `newGroups` | integer | New issue groups first seen in this release for this project | no | — |
| `platform` | string | Project primary platform | yes (null) | — |
| `platforms` | array | All platforms seen in events for this project+release | no | array of platform slug strings |
| `hasHealthData` | boolean | Whether release health session data exists | no | — |
| `healthData` | object | Release health summary data | yes (null) | Contains crash-free rate, session counts, etc. |

### releases.authors (array item)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Sentry user ID | no | — |
| `name` | string | Display name | no | — |
| `username` | string | Username | no | — |
| `email` | string | Email address | no | — |
| `avatarUrl` | string | Avatar image URL | yes (null) | — |
| `isActive` | boolean | Whether the account is active | no | — |
| `isSuspended` | boolean | Whether the account is suspended | no | — |
| `hasPasswordAuth` | boolean | Whether password auth is enabled | no | — |
| `isManaged` | boolean | Whether the account is managed (SAML/SSO) | no | — |
| `dateJoined` | string | ISO 8601 join timestamp | no | — |
| `lastLogin` | string | ISO 8601 last login timestamp | yes (null) | — |
| `has2fa` | boolean | Whether 2FA is enabled | no | — |
| `lastActive` | string | ISO 8601 last activity timestamp | yes (null) | — |
| `isSuperuser` | boolean | Sentry superuser flag | no | Always `false` for regular users |
| `isStaff` | boolean | Sentry staff flag | no | Always `false` for regular users |
| `experiments` | object | Active feature experiments | no | May be empty `{}` |
| `emails` | array | Verified email addresses | no | array of `{email, is_verified, id}` |
| `avatar` | object | `{avatarType: string, avatarUuid: string or null}` | no | — |

### releases.lastCommit (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Commit SHA hash | no | 40-char hex string |
| `message` | string | Commit message | no | Full commit message text |
| `dateCreated` | string | ISO 8601 commit timestamp | no | — |
| `suspectCommitType` | string | How this commit was identified as a suspect | yes | `heuristic` or `selected` |
| `author` | object | Commit author details | yes (null) | `{id, name, email, username, avatarUrl, isActive, ...}` — same shape as authors array item |
| `repository` | object | Repository this commit belongs to | yes (null) | see sub-table below |
| `pullRequest` | object | Associated pull request | yes (null) | `{id, title, externalUrl}` |
| `releases` | array | Releases this commit is associated with | no | array of version strings |

### releases.lastCommit.repository (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Repository ID in Sentry | no | — |
| `name` | string | Repository full name | no | e.g. `my-org/my-repo` |
| `url` | string | Repository URL | no | GitHub, GitLab, Bitbucket URL |
| `provider` | object | SCM provider details | no | `{id: string, name: string}` |
| `integrationId` | string | Sentry integration ID for the SCM connection | no | — |
| `externalSlug` | string | Provider-side repository identifier | no | — |
| `status` | string | Repository sync status | no | `active`, `disabled`, `pending_deletion` |
| `dateCreated` | string | ISO 8601 timestamp of repository connection | no | — |

### releases.lastDeploy (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Deploy numeric ID | no | — |
| `name` | string | Deploy display name | yes (null) | User-supplied optional name |
| `environment` | string | Environment deployed to | no | e.g. `production`, `staging` |
| `url` | string | URL for the deploy (e.g. link to CI run) | yes (null) | User-supplied optional URL |
| `dateStarted` | string | ISO 8601 deploy start timestamp | yes (null) | Optional; null if not recorded |
| `dateFinished` | string | ISO 8601 deploy completion timestamp | no | Defaults to API call time if not provided at creation |

### releases.versionInfo (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `package` | string | Package name component of the version | yes | Present when version follows `package@version` format |
| `version` | object | Parsed version components | no | Has sub-fields: `raw` (string), `major` (integer), `minor` (integer), `patch` (integer), `pre` (string or null), `buildCode` (string or null), `components` (array) |
| `description` | string | Human-readable version description | no | e.g. `v2.2.1` |
| `buildHash` | string | Build hash component | yes (null) | — |

### releases.adoptionStages (per-project object, keyed by project slug)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `stage` | string | Current adoption stage | no | `low_adoption`, `adopted`, `replaced` |
| `adopted` | string | ISO 8601 timestamp when `adopted` stage was reached | yes (null) | — |
| `unadopted` | string | ISO 8601 timestamp when release was `replaced` | yes (null) | — |

**Edge cases & exceptions (releases):**
- Our stored payloads contain only `version`, `shortVersion`, `dateCreated`, `dateReleased`, `commitCount`, `deployCount`, and `projects[].slug` — a minimal subset. The full API returns 20+ top-level fields plus large nested objects.
- The **primary key is the numeric `id` field** (integer), not `version`. The ingest research explicitly notes `version` was used as PK in an earlier catalog version and was incorrect — all stored releases have `null` as `external_id` due to this. The correct `external_id_from` is `payload.id`.
- `dateReleased` is null for releases created but never explicitly deployed; for deploys created via the API without a `dateFinished`, Sentry uses the API call timestamp.
- The `releases` cursor strategy for incremental sync is **client-side only** (no `since`/`after` server filter exists on the list endpoint); dlt must fetch all and filter by `dateCreated` client-side. This means every incremental run fetches all pages.
- `commitCount` is 0 when no repository is connected in Sentry; `authors` will be `[]` in this case.
- `healthData` within `projects[]` contains release health metrics (crash-free rate, session count, error count) but its full sub-schema is not documented in the standard releases response; it requires the `healthData=1` query parameter.
- Version strings can be arbitrary; Sentry attempts to parse semver but falls back gracefully. `versionInfo.version.major`/`minor`/`patch` may be 0 for non-semver versions.
- `newGroups` counts issues that **first appeared** in this release — it does not count total issues in the release. It resets on re-processing.
- The `status` field (`open`/`archived`) differs from issue status; it is a lifecycle management tool for the release itself, not related to error resolution.
- `userAgent` records how the release was created (CLI `sentry-cli`, CI/CD via the API, or SDK auto-instrumentation) — useful for audit trails.

**Source:** https://docs.sentry.io/api/releases/retrieve-an-organizations-release/ · https://docs.sentry.io/api/releases/list-an-organizations-releases/ · https://docs.sentry.io/api/releases/list-a-projects-releases/ · https://docs.sentry.io/api/releases/create-a-deploy/

---

## teams  —  `GET /api/0/organizations/{organization_slug}/teams/`

A **Team** is a grouping of Organization Members used for access control, ownership, and notification routing in Sentry. Teams are assigned to Projects to control who has access, and they can be mentioned in issue comments, alert rules, and ownership rules. A Team's `memberCount` is the count of users; the members themselves are retrieved via `GET /api/0/teams/{org}/{team}/members/`. The list endpoint returns a lightweight team object; the detail endpoint (`GET /api/0/teams/{org}/{team}/`) returns the full object including `organization`, `access`, `flags`, and the `projects` array.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric ID of the team | no | numeric string, e.g. `"400000"` | Primary key; stable |
| `slug` | string | URL-friendly team identifier | no | lowercase alphanumeric + hyphens, e.g. `frontend`, `eng` | Appears in API paths and @ mentions |
| `name` | string | Human-readable team display name | no | free text | — |
| `dateCreated` | string | ISO 8601 timestamp when the team was created | no | UTC ISO 8601 | — |
| `memberCount` | integer | Number of members on this team | no | non-negative integer | — |
| `isMember` | boolean | Whether the calling user is a member of this team | no | `true`/`false` | User-scoped |
| `isPending` | boolean | Whether the calling user's membership is in a pending/invited state | no | `true`/`false` | User-scoped |
| `hasAccess` | boolean | Whether the calling user has access to this team | no | `true`/`false` | User-scoped |
| `teamRole` | string | The calling user's role within this team | yes (null) | `contributor`, `admin` | Null when the user is not a member |
| `avatar` | object | Team avatar configuration | no | see sub-table below | — |
| `flags` | object | Feature/restriction flags for the team | no | see sub-table below | — |
| `access` | array of strings | Permission scopes granted by membership in this team | no | same scope strings as projects.access | Only on detail endpoint |
| `organization` | object | Parent organization summary | no | see sub-table below | Only on detail endpoint |
| `projects` | array | Projects this team is associated with | no (may be `[]`) | array of project summary objects | Only on detail endpoint (`GET /api/0/teams/{org}/{team}/`) |

### teams.avatar (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `avatarType` | string | Type of avatar display | no | `letter_avatar` (generated from initials), `upload` (custom image) |
| `avatarUuid` | string | UUID of the uploaded avatar image | yes (null) | Non-null only when `avatarType` is `upload` |

### teams.flags (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `idp:provisioned` | boolean | Whether the team was provisioned by an Identity Provider (SAML/SSO) | no | When `true`, team membership is managed externally and cannot be changed in Sentry |

### teams.organization (object — nested, detail endpoint only)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Organization numeric ID | no | — |
| `slug` | string | Organization URL slug | no | — |
| `name` | string | Organization display name | no | — |
| `dateCreated` | string | ISO 8601 creation timestamp | no | — |
| `isEarlyAdopter` | boolean | Early adopter program flag | no | — |
| `allowMemberInvite` | boolean | Whether members can invite others | no | — |
| `allowMemberProjectCreation` | boolean | Whether members can create projects | no | — |
| `allowSuperuserAccess` | boolean | Sentry superuser access flag | no | — |
| `require2FA` | boolean | Whether 2FA is org-wide enforced | no | — |
| `features` | array of strings | Organization-level features enabled | no | — |
| `status` | object | `{id: string, name: string}` | no | — |
| `avatar` | object | `{avatarType: string, avatarUuid: string or null}` | no | — |
| `links` | object | `{organizationUrl: string, regionUrl: string}` | no | — |
| `hasAuthProvider` | boolean | Whether SSO is configured | no | — |

### teams.projects (array item — detail endpoint only)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Project ID | no | — |
| `slug` | string | Project slug | no | — |
| `name` | string | Project name | no | — |
| `platform` | string | Project platform | yes (null) | — |
| `dateCreated` | string | ISO 8601 creation timestamp | no | — |
| `isBookmarked` | boolean | Calling user's bookmark status | no | — |
| `isMember` | boolean | Calling user's membership status | no | — |
| `features` | array | Project features enabled | no | — |
| `firstEvent` | string | ISO 8601 first event timestamp | yes (null) | — |
| `firstTransactionEvent` | boolean | Whether transaction events received | no | — |
| `access` | array of strings | Permissions | no | — |
| `hasAccess` | boolean | Calling user has access | no | — |
| `hasMinifiedStackTrace` | boolean | Minified JS stacks received | no | — |
| `hasMonitors` | boolean | Cron monitors configured | no | — |
| `hasProfiles` | boolean | Performance profiles exist | no | — |
| `hasReplays` | boolean | Session replays available | no | — |
| `hasFlags` | boolean | Feature flags configured | no | — |
| `hasFeedbacks` | boolean | User feedback submitted | no | — |
| `hasSessions` | boolean | Session data available | no | — |
| `hasLogs` | boolean | Log data received | no | — |
| `hasTraceMetrics` | boolean | Trace metrics present | no | — |
| `isInternal` | boolean | Internal project flag | no | — |
| `isPublic` | boolean | Public access flag | no | — |
| `avatar` | object | `{avatarType, avatarUuid}` | no | — |
| `color` | string | Hex color | no | — |
| `status` | string | Project status | no | `active`, `pending_deletion` |
| Multiple `hasInsights*` | boolean | Insights feature flags | no | same set as project object |

### teams members  —  `GET /api/0/teams/{organization_slug}/{team_slug}/members/`

Members are not a separate stream in the current integration catalog but are accessible. Each member object:

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Member ID (organization member ID) | no | — |
| `email` | string | Member email address | no | — |
| `name` | string | Member display name | no | — |
| `pending` | boolean | Invitation pending flag | no | — |
| `expired` | boolean | Invitation expired flag | no | — |
| `orgRole` | string | Organization-level role | no | `owner`, `manager`, `admin`, `member`, `billing` |
| `teamRole` | string | Team-level role | yes (null) | `contributor`, `admin` |
| `teamSlug` | string | Slug of the team this membership is for | no | — |
| `dateCreated` | string | ISO 8601 timestamp of membership creation | no | — |
| `inviteStatus` | string | Invite status | no | `approved`, `requested_to_be_added`, `requested_to_join` |
| `inviterName` | string | Email of the person who sent the invite | yes (null) | — |
| `flags` | object | Membership restriction flags | no | see sub-table below |
| `user` | object | Full user profile | yes (null) | Null for pending invitations; see sub-table below |

### teams.member.flags (object)

| Field | Type | Description | Notes |
|---|---|---|---|
| `idp:provisioned` | boolean | Provisioned by IDP | When true, IDP controls membership |
| `idp:role-restricted` | boolean | Role controlled by IDP | — |
| `sso:linked` | boolean | SSO is linked | — |
| `sso:invalid` | boolean | SSO link is invalid | — |
| `member-limit:restricted` | boolean | Restricted by member limit | — |
| `partnership:restricted` | boolean | Partnership restriction applies | — |

### teams.member.user (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | User ID | no | — |
| `name` | string | Full name | no | — |
| `username` | string | Username / email used as username | no | — |
| `email` | string | Primary email | no | — |
| `avatarUrl` | string | Gravatar or uploaded avatar URL | yes (null) | — |
| `isActive` | boolean | Account active flag | no | — |
| `isSuspended` | boolean | Account suspended flag | no | — |
| `hasPasswordAuth` | boolean | Password auth enabled | no | — |
| `isManaged` | boolean | Managed account (SSO/SAML) | no | — |
| `dateJoined` | string | ISO 8601 join date | no | — |
| `lastLogin` | string | ISO 8601 last login timestamp | yes (null) | — |
| `has2fa` | boolean | 2FA enabled | no | — |
| `lastActive` | string | ISO 8601 last activity | yes (null) | — |
| `isSuperuser` | boolean | Sentry internal superuser | no | Always `false` for external users |
| `isStaff` | boolean | Sentry staff | no | Always `false` for external users |
| `experiments` | object | Feature experiment assignments | no | May be empty `{}` |
| `emails` | array | All verified emails | no | each: `{id, email, is_verified}` |
| `avatar` | object | `{avatarType, avatarUuid}` | no | — |
| `canReset2fa` | boolean | Whether calling user can reset this user's 2FA | no | Permission-gated |

**Edge cases & exceptions (teams):**
- Our stored payloads contain only `id`, `name`, `slug`, `dateCreated`, and `memberCount` — the minimal subset. The full detail endpoint returns `organization`, `access`, `flags`, `projects`, `avatar`, `teamRole`, `hasAccess`, `isMember`, `isPending`.
- The `teamRole` field is user-scoped — it reflects the calling token's role in the team, not a team-wide property.
- `flags['idp:provisioned']` means membership is managed by an external Identity Provider (Okta, Azure AD, etc.); Sentry users cannot manually add/remove members from such teams. This flag must be respected in any ingestion logic that attempts to track team composition.
- The `projects` array on the detail endpoint can be large for widely-assigned teams; it uses the same project summary shape as the projects endpoint but is not paginated on the team detail response — all projects are inline.
- Teams are a **full-refresh** stream (no incremental cursor) because there is no `updated_at` field and no date-filtered list endpoint.
- The `organization` object on the detail endpoint may be collapsed by passing `collapse=organization` as a query parameter.
- Member objects (from the `/members/` sub-endpoint) contain `user: null` for pending invitations that have not yet been accepted — these are members by invitation only.
- `orgRole` on the member object reflects the member's **organization-wide** role, while `teamRole` is their **team-specific** override.

**Source:** https://docs.sentry.io/api/teams/retrieve-a-team/ · https://docs.sentry.io/api/teams/list-an-organizations-teams/ · https://docs.sentry.io/api/teams/list-a-teams-members/

---

## Cross-object relationships & identifiers

| Relationship | How linked | ID stability |
|---|---|---|
| Event → Issue | `events.groupID` = `issues.id` | Both stable forever |
| Event → Project | `events.projectID` = `projects.id` | Stable |
| Issue → Project | `issues.project.id` = `projects.id` | Stable; `project.slug` is mutable |
| Issue → Release | `issues.firstRelease.version` / `lastRelease.version` matches `releases.version` | `version` is stable within an org but is user-defined |
| Release → Project | `releases.projects[].slug` = `projects.slug` | Slug is mutable; use `id` for hard links |
| Release → Deploy | `releases.lastDeploy.id` (numeric string); full list via `GET /api/0/organizations/{org}/releases/{version}/deploys/` | Deploy `id` is stable |
| Release → Commit | `releases.lastCommit.id` (SHA); full list via `GET /api/0/organizations/{org}/releases/{version}/commits/` | SHA is stable |
| Team → Project | `teams.projects[].id` = `projects.id` (via detail endpoint) | Stable |
| Project → Team | `projects.team.id` (primary) + `projects.teams[].id` (all) = `teams.id` | Stable |
| Issue → Event | No direct FK on issue object; events fetched via `/issues/{id}/events/` | — |
| Event tag `release` | `events.tags[key=release].value` = `releases.version` | `version` is the join key |
| Event tag `environment` | Matches environment names used in release deploys and project default | Not a FK to a separate object in these five streams |

**ID format notes:**
- `issues.id`, `projects.id`, `teams.id` are numeric strings (e.g. `"200000"`) — always returned as strings even though the underlying DB type is integer.
- `releases.id` is a true integer in the response, not a string. `releases.version` is the user-visible identifier; `releases.shortVersion` is an abbreviated display form.
- `events.eventID` is a 32-character lowercase hex string (UUID without hyphens). `events.id` on some endpoints is the same value with hyphens.
- `releases.lastCommit.id` is a 40-character full SHA hex string.

---

## Integration-wide exceptions, gotchas & dynamic fields

**Authentication & scopes.** The Sentry PAT (auth token) must have the right scopes: `event:read` for issues and events, `project:read` for projects, `org:read` for teams and releases. Missing scopes silently return empty arrays or HTTP 403. The dlt ingest research notes `pat` as the auth type for Sentry.

**Incremental cursor behavior per stream:**
- `issues`: cursor is `lastSeen`; passed as `query=lastSeen:>TIMESTAMP` in the list call. Default filter is `is:unresolved` — must pass `query=` (empty) or `query=is:unresolved OR is:resolved` to capture resolved issues. The stop signal is `Link: results=false` in the response header, not a `null` next page.
- `events`: **client-side cursor only**; events are fetched per-issue at `GET /api/0/issues/{issue_id}/events/` (O(N_issues) fan-out). The ingest research explicitly notes the analytics/Explore endpoint is a different product.
- `projects`: full-refresh (no `updated_at`, no cursor filter).
- `releases`: client-side cursor on `dateCreated`; no server-side date filter. Full-page scan every incremental run.
- `teams`: full-refresh.

**Pagination.** The Sentry API uses cursor-based pagination via the `Link` response header (`rel="next"` with `cursor` parameter). The terminal condition is `results=false` in the link header attributes, not an empty response or a null cursor. This is unique to Sentry and differs from most REST APIs.

**Events fan-out architecture.** The events stream has no global list endpoint. Raw events for a project are accessible at `GET /api/0/projects/{org}/{project}/events/` but this does not scale across issues — the ingest approach is per-issue fan-out via `/issues/{issue_id}/events/`. This is O(N_issues) API calls per sync run. The `full=true` query parameter on the per-issue endpoint returns complete event payloads.

**Release external_id bug.** Current stored payloads have `null` for release external_id because the catalog incorrectly used `version` (a string) as the primary key and an older code path failed to extract the numeric `id`. The correct `external_id_from` for releases is `payload.id` (the integer).

**API version.** The Sentry API is versioned as `v0` — despite its name, this is the current stable API. The URL prefix is `/api/0/`. There is no `/api/1/` or higher. Sentry evolves this endpoint with backward-compatible additions; breaking changes are announced with deprecation notices. Field additions (new optional fields) happen without version bumps.

**Region routing.** Sentry is multi-region. US customers use `sentry.io`; EU (Germany) customers use `de.sentry.io`. Sending requests to the wrong region returns HTTP 404 or 401. The `connections.region` field in the ingest catalog controls which base URL is used.

**Plan-gated fields.** Many fields and features are plan-gated:
- `projects.features` values like `rate-limits`, `similarity-indexing`, `profiling`, `session-replay`, `crons`, `uptime` only appear on Business/Enterprise plans.
- `issues.seerFixabilityScore`, `seerAutofixLastTriggered` require the Seer AI add-on.
- `releases.healthData` and `adoptionStages` require release health (session tracking) to be configured.
- `events.release.lastCommit` and `lastDeploy` require a repository integration to be connected.

**Custom / dynamic fields:**
- `events.tags`: fully dynamic — any string key-value pair can be a tag. Common standard tags are `release`, `environment`, `level`, `browser`, `os`, `runtime`, `device`, `server_name`, `transaction`, `url`, `user`. Custom tags sent by the SDK are arbitrary.
- `events.contexts`: fully extensible — any custom context key added by the SDK appears here as a `type: "default"` object with arbitrary key-value pairs.
- `events.user.data`: arbitrary key-value pairs set by the SDK on the user context.
- `events.packages`: arbitrary package name → version string mapping.
- `events.context` (legacy): arbitrary key-value container; superseded by `contexts` but still populated by older SDKs.
- `releases.data`: arbitrary key-value metadata attached at release creation.
- `events._meta`: marks redacted/trimmed fields — presence of a non-null `_meta` key means the corresponding field was modified by Sentry's data scrubber or PII rules. The actual field value in the event will be `null` or `"[Filtered]"`.

**Soft-delete / archive semantics.** Sentry does not hard-delete most objects via the API — issues move to `status: "ignored"` (archived), projects to `status: "pending_deletion"` → `"deletion_in_progress"`, teams are hard-deleted (no tombstone). There is no delete-tombstone event stream in the five documented streams; deleted objects simply disappear from future list responses.

**Timestamp formats.** All Sentry API timestamps are ISO 8601 with UTC offset (`+00:00`) and microsecond precision. Epoch timestamps do not appear in these five streams (unlike Slack, Stripe, or Amplitude). The `events.dateCreated` vs `events.dateReceived` distinction is important — client-reported vs server-ingested time; use `dateReceived` for chronological ordering when available.

**Encoding quirks.** The `issues.count` field is a string despite being a numeric count. `releases.id` is an integer. All other ID fields (`issues.id`, `projects.id`, `teams.id`) are numeric strings.

---

## Sources

- https://docs.sentry.io/api/ — API overview, authentication, base URL
- https://docs.sentry.io/api/auth/ — Authentication methods, token types, scopes
- https://docs.sentry.io/api/events/ — Events & Issues endpoint listing
- https://docs.sentry.io/api/events/retrieve-an-issue/ — Issue detail response schema
- https://docs.sentry.io/api/events/list-a-projects-issues/ — Issue list endpoint + fields
- https://docs.sentry.io/api/events/list-an-organizations-issues/ — Org-scoped issues list
- https://docs.sentry.io/api/events/retrieve-an-event-for-a-project/ — Full event object schema
- https://docs.sentry.io/api/events/retrieve-an-issue-event/ — Issue event detail
- https://docs.sentry.io/api/events/list-an-issues-events/ — Per-issue events list
- https://docs.sentry.io/api/events/list-a-projects-error-events/ — Project error events list
- https://docs.sentry.io/api/projects/ — Projects endpoint listing
- https://docs.sentry.io/api/projects/retrieve-a-project/ — Full project object schema
- https://docs.sentry.io/api/releases/ — Releases endpoint listing
- https://docs.sentry.io/api/releases/retrieve-an-organizations-release/ — Release detail
- https://docs.sentry.io/api/releases/list-an-organizations-releases/ — Release list
- https://docs.sentry.io/api/releases/list-a-projects-releases/ — Project releases list
- https://docs.sentry.io/api/releases/create-a-deploy/ — Deploy object fields
- https://docs.sentry.io/api/releases/list-an-organization-releases-commits/ — Commit object fields
- https://docs.sentry.io/api/teams/ — Teams endpoint listing
- https://docs.sentry.io/api/teams/retrieve-a-team/ — Team detail object schema
- https://docs.sentry.io/api/teams/list-an-organizations-teams/ — Team list
- https://docs.sentry.io/api/teams/list-a-teams-members/ — Team member object schema
- https://docs.sentry.io/organization/integrations/integration-platform/webhooks/issues/ — Issue webhook schema (substatus, issueType, issueCategory enums)
- https://docs.sentry.io/concepts/search/searchable-properties/issues/ — Issue searchable fields and enum values
