# Jira Cloud — API Data Schema

> **What the product is.** Jira Cloud is Atlassian's cloud-hosted project-tracking platform used by engineering and product teams to manage issues (bugs, tasks, stories, epics), projects, workflows, and time tracking. The REST API is versioned; this document covers **v3** (`/rest/api/3/`), which is the current stable version and the one used by the `jira` integration. The API base URL is `https://<site>.atlassian.net/rest/api/3/`. Authentication is via **HTTP Basic** (email + API token) or **OAuth 2.0 (3LO)** with scopes such as `read:jira-work`, `read:jira-user`, `manage:jira-project`. Key cross-cutting concepts: (1) **ADF** — all rich-text fields (description, comment body, worklog comment) are returned as **Atlassian Document Format** JSON objects, not plain strings, in v3; (2) **expand** — many endpoints accept an `expand` query parameter that unlocks additional embedded objects (`renderedFields`, `names`, `schema`, `changelog`, `operations`, `editmeta`, `versionedRepresentations`, `transitions`); (3) **field projection** — the `fields` parameter on issue endpoints accepts `*all`, `*navigable`, or comma-separated field names (prefix `-` to exclude). The **object model** at a glance: a **Project** contains **Issues**; each Issue has an **IssueType**, **Status**, **Priority**, **Assignee/Reporter/Creator** (User objects), **Components**, **Versions** (fix and affected), **Labels**, **Attachments**, **IssueLinks**, **Subtasks**, **Comments**, **Worklogs**, and a bag of **custom fields**. A **Workflow** maps statuses and transitions for an issue type in a project.

---

## issues  —  `POST /rest/api/3/search/jql`  (also `GET /rest/api/3/issue/{issueIdOrKey}`)

An **issue** is the atomic unit of work in Jira — a bug, story, task, epic, sub-task, or any custom type. Issues are the primary content object; all other streams either annotate issues or describe the structure around them. Retrieved via JQL search with `POST /rest/api/3/search/jql` (current; replaces the deprecated `GET /rest/api/3/search`) or individually via `GET /rest/api/3/issue/{issueIdOrKey}`.

### issues — top-level response wrapper

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `expand` | string | Comma-separated list of expandable sections included in the response | Optional | `renderedFields,names,schema,operations,editmeta,changelog,versionedRepresentations` | Echo of the `expand` query param on the envelope |
| `id` | string | Internal numeric Jira ID of the issue, cast to string | No | numeric string, e.g. `"10423"` | **Stable primary key.** Never reused even if issue is deleted. Do not confuse with `key`. |
| `self` | string (URI) | Canonical REST URL of this issue | No | `https://<site>.atlassian.net/rest/api/3/issue/<id>` | |
| `key` | string | Human-readable project-prefixed issue key | No | e.g. `AT-355` | **Mutable** — changes when an issue is moved to another project. Use `id` as the stable identifier. |
| `fields` | object | Container for all issue field values | No | see sub-tables below | All standard and custom fields live inside this object |
| `changelog` | object | Full audit log of field changes | Optional (only when `expand=changelog`) | see `### issues.changelog` | Pagination-aware; server returns first page |
| `versionedRepresentations` | object | Alternative representations of fields indexed by version number | Optional (only when `expand=versionedRepresentations`) | Dynamic; keys are field names | Rarely used; useful for API migration |
| `renderedFields` | object | HTML-rendered versions of rich text fields | Optional (only when `expand=renderedFields`) | Dynamic; parallel structure to `fields` | Useful when you need rendered HTML rather than ADF |
| `names` | object | Human-readable display names for all field keys | Optional (only when `expand=names`) | `{ "fieldKey": "Display Name" }` | Translates `customfield_10019` → `"Rank"` |
| `schema` | object | Field schema metadata (type, system/custom, items type) | Optional (only when `expand=schema`) | Per-field schema object | Used for introspection |
| `operations` | object | List of available hyperlink operations on the issue | Optional (only when `expand=operations`) | `{ "linkGroups": [...] }` | UI-centric; rarely needed for data pipelines |
| `editmeta` | object | Fields the current user can edit and their allowed values | Optional (only when `expand=editmeta`) | `{ "fields": { <fieldKey>: { ... } } }` | Useful for building edit UIs |
| `transitions` | array of object | Available workflow transitions from the current status | Optional (only when `expand=transitions`) | see `### issues.transition` | |
| `properties` | object | Custom entity properties (key-value store per issue) | Optional | dynamic; string keys | Set via the Properties API; not returned by default in search |

### issues.fields (standard fields)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `summary` | string | One-line title / headline of the issue | No | plain string, max 255 chars | |
| `description` | ADF object | Full issue description in Atlassian Document Format | Yes (null if not set) | ADF doc object; see `### ADF node structure` | **v3-specific**: v2 returns a plain wiki-markup string |
| `issuetype` | object | Issue type classification | No | see `### issues.fields.issuetype` | |
| `status` | object | Current workflow status | No | see `### issues.fields.status` | |
| `statusCategory` | object | High-level status category (To Do / In Progress / Done) | No | see `### issues.fields.statusCategory` | Shortcut to avoid traversing `status.statusCategory` |
| `statuscategorychangedate` | string (datetime) | When the issue last moved into a different status category | No | ISO-8601 with timezone offset, e.g. `"2026-04-25T23:48:43.820-0400"` | |
| `priority` | object | Priority level | Yes (null on some issue types) | see `### issues.fields.priority` | Null on Epics in team-managed projects |
| `assignee` | object | User currently assigned to the issue | Yes (null if unassigned) | see `### issues.fields.user (UserDetails)` | |
| `reporter` | object | User who created/reported the issue | Yes (null rarely; can be null if user deleted) | see `### issues.fields.user (UserDetails)` | |
| `creator` | object | User who first created the issue (may differ from reporter if reassigned) | Yes | see `### issues.fields.user (UserDetails)` | |
| `project` | object | Parent project (abbreviated; full detail via projects stream) | No | see `### issues.fields.project (embedded)` | Embedded subset; not the full project schema |
| `issuetype` | object | Type of issue (Task, Story, Bug, Epic, Sub-task, etc.) | No | see `### issues.fields.issuetype` | |
| `components` | array of object | Project components this issue belongs to | No (empty array if none) | see `### issues.fields.component` | |
| `labels` | array of string | Free-text labels for categorization | No (empty array if none) | plain strings; no spaces; case-sensitive | Multiple labels concatenated in our normalized_text |
| `fixVersions` | array of object | Versions this issue is scheduled to be fixed in | No (empty array if none) | see `### issues.fields.version` | |
| `versions` | array of object | Versions the issue *affects* (also called "Affects Versions") | No (empty array if none) | same schema as `fixVersions` | |
| `resolution` | object | Resolution type when the issue is marked Done | Yes (null if unresolved) | see `### issues.fields.resolution` | |
| `resolutiondate` | string (datetime) | When the issue was resolved | Yes (null if unresolved) | ISO-8601 with timezone offset | |
| `created` | string (datetime) | Issue creation timestamp | No | ISO-8601 with timezone offset | |
| `updated` | string (datetime) | Last modification timestamp | No | ISO-8601 with timezone offset | **Incremental cursor field** for JQL: `updated >= "X"` |
| `duedate` | string (date) | Due date set by the team | Yes | `YYYY-MM-DD` date only (no time/zone) | |
| `lastViewed` | string (datetime) | When the current API caller last viewed the issue | Yes (null if never viewed or not tracked) | ISO-8601 | Per-user; not globally meaningful |
| `environment` | ADF object | Environment description (often used for bugs: staging/prod) | Yes | ADF doc object or null | |
| `security` | object | Issue security level if restricted | Yes (null if no security scheme applied) | `{ "id": "...", "name": "...", "description": "...", "self": "..." }` | Null unless security scheme is configured on the project |
| `attachment` | array of object | Files attached to the issue | No (empty array if none) | see `### issues.fields.attachment` | Returns metadata only; download via `content` URL |
| `issuelinks` | array of object | Links to other issues (blocks, duplicates, relates to, etc.) | No (empty array if none) | see `### issues.fields.issuelink` | |
| `subtasks` | array of object | Child sub-task issues (abbreviated) | No (empty array if none) | see `### issues.fields.subtask` | |
| `comment` | object | Paginated comment list embedded in issue | No | see `### issues.fields.comment (embedded)` | Truncated at 20 by default; use comments stream for full list |
| `worklog` | object | Paginated worklog list embedded in issue | No | see `### issues.fields.worklog (embedded)` | Truncated at 20 by default; use worklogs stream for full list |
| `votes` | object | Vote count and whether the current user voted | No | `{ "self": "...", "votes": <int>, "hasVoted": <bool> }` | `hasVoted` is user-relative |
| `watches` | object | Watch count and whether the current user is watching | No | `{ "self": "...", "watchCount": <int>, "isWatching": <bool> }` | `isWatching` is user-relative |
| `issuerestriction` | object | Issue-level restrictions (who can view/edit) | No | `{ "issuerestrictions": <object>, "shouldDisplay": <bool> }` | `issuerestrictions` is empty `{}` when no restrictions |
| `progress` | object | Work progress based on time estimates | No | `{ "progress": <int seconds>, "total": <int seconds>, "percent": <int> }` | -1 or 0 when no estimates set |
| `aggregateprogress` | object | Rolled-up progress including sub-tasks | No | same schema as `progress` | |
| `timespent` | integer | Time logged in seconds | Yes (null if no worklogs) | seconds (integer) | |
| `timeoriginalestimate` | integer | Original time estimate in seconds | Yes (null if not set) | seconds (integer) | |
| `timeestimate` | integer | Remaining time estimate in seconds | Yes (null if not set) | seconds (integer) | |
| `aggregatetimespent` | integer | Rolled-up time spent including sub-tasks | Yes | seconds (integer) | |
| `aggregatetimeoriginalestimate` | integer | Rolled-up original estimate including sub-tasks | Yes | seconds (integer) | |
| `aggregatetimeestimate` | integer | Rolled-up remaining estimate including sub-tasks | Yes | seconds (integer) | |
| `timetracking` | object | Time tracking summary | No (empty `{}` if time tracking disabled) | `{ "originalEstimate": "Xh", "remainingEstimate": "Xh", "timeSpent": "Xh", "originalEstimateSeconds": <int>, "remainingEstimateSeconds": <int>, "timeSpentSeconds": <int> }` | Omitted when Jira time tracking is disabled site-wide |
| `workratio` | integer | Percentage of estimate consumed (timespent/originalEstimate × 100) | No | integer; `-1` when no estimates exist | `-1` is the sentinel for "no estimates" |
| `summary` | string | One-line title | No | plain string | |

### issues.fields.issuetype

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique ID of the issue type | No | numeric string, e.g. `"10007"` | Stable across projects; global to the site |
| `self` | string (URI) | REST URL to this issue type | No | | |
| `name` | string | Display name | No | e.g. `"Task"`, `"Bug"`, `"Story"`, `"Epic"`, `"Sub-task"`, `"Incident"`, custom names | |
| `description` | string | Human-readable description of the type | No | | |
| `iconUrl` | string (URI) | URL of the issue type icon | No | | |
| `avatarId` | integer | Numeric ID of the avatar image | No | | |
| `entityId` | string (UUID) | Global entity ID (stable, used for Forge/Connect apps) | No | UUID format | |
| `hierarchyLevel` | integer | Position in issue hierarchy | No | `0` = Story/Task/Bug, `1` = Epic, `-1` = Sub-task | Higher values = higher in hierarchy |
| `subtask` | boolean | Whether this is a sub-task type | No | `true`/`false` | If `true`, hierarchyLevel is typically `-1` |

### issues.fields.status

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Status ID | No | numeric string, e.g. `"10011"` | Stable across the site |
| `self` | string (URI) | REST URL | No | | |
| `name` | string | Status display name | No | e.g. `"To Do"`, `"In Progress"`, `"Done"`, `"In Review"`, `"Blocked"`, plus custom names | |
| `description` | string | Description of the status | No | may be empty string | |
| `iconUrl` | string (URI) | Icon URL for the status | No | | |
| `statusCategory` | object | Parent category of this status | No | see `### issues.fields.statusCategory` | |

### issues.fields.statusCategory

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Status category ID | No | `1`=No Category, `2`=To Do, `3`=In Progress, `4`=Done | |
| `key` | string | Machine-readable category key | No | `"new"`, `"indeterminate"`, `"done"`, `"undefined"` | |
| `name` | string | Display name | No | `"To Do"`, `"In Progress"`, `"Done"` | |
| `colorName` | string | UI color name | No | `"blue-gray"`, `"yellow"`, `"green"` | |
| `self` | string (URI) | REST URL | No | | |

### issues.fields.priority

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Priority ID | No | numeric string e.g. `"1"` through `"5"` | Instance-specific IDs; do not hardcode |
| `self` | string (URI) | REST URL | No | | |
| `name` | string | Priority display name | No | Default set: `"Highest"`, `"High"`, `"Medium"`, `"Low"`, `"Lowest"` + custom; observed in our data: `"Critical"`, `"High"`, `"Medium"`, `"Low"` | Admin-configurable; do not treat as enum |
| `iconUrl` | string (URI) | Icon image URL | No | | |
| `description` | string | Description of the priority level | Optional | | Sometimes absent |

### issues.fields.user (UserDetails — used for assignee, reporter, creator)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `accountId` | string | Stable unique identifier across all Atlassian Cloud products | No | up to 128 chars, opaque; e.g. `"712020:815556da-9654-4865-b61b-243e64979e37"` | **Primary key for users.** Never changes for a given identity. |
| `accountType` | string | Type of account | No | `"atlassian"` (human), `"app"` (integration/bot), `"customer"` (JSM customer) | |
| `active` | boolean | Whether the account is active | No | | Deactivated users still appear on old issues |
| `displayName` | string | Full display name | No | may be truncated for app accounts | |
| `emailAddress` | string | Email address | Yes | only returned if the user has allowed it to be visible (GDPR profile visibility) | May be omitted entirely (field absent) when user has hidden email |
| `avatarUrls` | object | Map of avatar image URLs by size | No | keys: `"16x16"`, `"24x24"`, `"32x32"`, `"48x48"`; values: URL strings | |
| `self` | string (URI) | REST URL to user resource | No | | |
| `timeZone` | string | User's timezone (from profile) | Optional | IANA timezone ID e.g. `"America/New_York"` | Only present on full User object; not always in embedded UserDetails |
| `locale` | string | User's locale (from profile) | Optional | BCP 47 language tag e.g. `"en-US"` | Only present on full User object |

### issues.fields.project (embedded in issue)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Project's numeric ID | No | numeric string e.g. `"10002"` | Stable project identifier |
| `key` | string | Project key (prefix for issue keys) | No | uppercase alphabetic e.g. `"AT"` | Admin can change this; `id` is more stable |
| `name` | string | Project display name | No | | |
| `self` | string (URI) | REST URL of the project | No | | |
| `projectTypeKey` | string | Type of project | No | `"software"`, `"service_desk"`, `"business"` | Determines available features |
| `simplified` | boolean | Whether it's a team-managed (next-gen) project | No | `true` = team-managed, `false` = company-managed | Affects available fields and custom fields |
| `avatarUrls` | object | Project avatar URLs by size | No | same 4-key map as user avatars | |

### issues.fields.component

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Component ID | No | numeric string | |
| `self` | string (URI) | REST URL | No | | |
| `name` | string | Component display name | No | | |
| `description` | string | Component description | Optional | | May be absent |

### issues.fields.version (used for fixVersions and versions arrays)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Version ID | No | numeric string | |
| `self` | string (URI) | REST URL | No | | |
| `name` | string | Version display name | No | e.g. `"v2.2.1"` | |
| `description` | string | Version description | Optional | | |
| `archived` | boolean | Whether the version is archived | No | | |
| `released` | boolean | Whether the version has been released | No | | |
| `releaseDate` | string (date) | Release date | Optional | `YYYY-MM-DD` | |
| `overdue` | boolean | Whether the release date has passed and not yet released | Optional | | Computed by server |
| `userStartDate` | string | User-facing start date label | Optional | `YYYY-MM-DD` | |
| `userReleaseDate` | string | User-facing release date label | Optional | locale-formatted e.g. `"25/Apr/26"` | |
| `projectId` | integer | ID of the project this version belongs to | Optional | | Present on full version object; may be absent in embedded |

### issues.fields.resolution

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Resolution ID | No | numeric string | |
| `self` | string (URI) | REST URL | No | | |
| `name` | string | Resolution display name | No | Default set: `"Done"`, `"Won't Do"`, `"Duplicate"`, `"Cannot Reproduce"`, `"Fixed"`, `"Incomplete"`; custom names also possible | |
| `description` | string | Resolution description | No | | |

### issues.fields.attachment

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Attachment ID | No | numeric string | |
| `self` | string (URI) | REST URL of attachment metadata | No | | |
| `filename` | string | Original filename | No | | |
| `author` | object | User who uploaded the attachment | No | UserDetails schema | |
| `created` | string (datetime) | Upload timestamp | No | ISO-8601 | |
| `size` | integer | File size in bytes | No | bytes | |
| `mimeType` | string | MIME type | No | e.g. `"image/png"`, `"application/pdf"` | |
| `content` | string (URI) | Direct download URL for the attachment binary | No | URL; requires authentication | |
| `thumbnail` | string (URI) | Thumbnail URL (images only) | Optional | URL; only present for image attachments | |

### issues.fields.issuelink

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Link ID | No | numeric string | |
| `self` | string (URI) | REST URL | No | | |
| `type` | object | Link type definition | No | `{ "id": "...", "name": "...", "inward": "...", "outward": "...", "self": "..." }` | `name` e.g. `"Blocks"`, `"Duplicate"`, `"Relates to"`; `inward` = relationship from linked issue to this one; `outward` = from this issue to linked |
| `inwardIssue` | object | The linked issue (inward direction) | Optional (either inwardIssue or outwardIssue is present) | abbreviated issue: `{ "id", "key", "self", "fields": { "summary", "status", "priority", "issuetype" } }` | |
| `outwardIssue` | object | The linked issue (outward direction) | Optional (either inwardIssue or outwardIssue is present) | same abbreviated issue schema | |

### issues.fields.subtask

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Sub-task issue ID | No | numeric string | |
| `key` | string | Sub-task issue key | No | e.g. `"AT-12"` | |
| `self` | string (URI) | REST URL | No | | |
| `fields` | object | Abbreviated fields | No | `{ "summary": <string>, "status": <status object>, "priority": <priority object>, "issuetype": <issuetype object> }` | Fetch full issue for all fields |

### issues.fields.comment (embedded summary inside issue)

This is the embedded comment page returned within the issue `fields` object. It is NOT the full comment stream — it contains at most the first 20 comments.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `self` | string (URI) | URL to the issue's full comment collection | No | | |
| `startAt` | integer | Pagination offset | No | 0-indexed | |
| `maxResults` | integer | Page size used | No | default 20 | |
| `total` | integer | Total number of comments on the issue | No | | |
| `comments` | array of object | Comment items on this page | No | see `comments` stream for per-comment schema | |

### issues.fields.worklog (embedded summary inside issue)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `self` | string (URI) | URL to the issue's full worklog collection | No | | |
| `startAt` | integer | Pagination offset | No | | |
| `maxResults` | integer | Page size | No | default 20 | |
| `total` | integer | Total number of worklogs | No | | |
| `worklogs` | array of object | Worklog items on this page | No | see `worklogs` stream for per-worklog schema | |

### issues.fields — known custom fields in our instance

These `customfield_*` keys are present in our stored payloads. Custom field IDs are instance-specific (not universal), but the semantic meaning of these common Jira-built-in custom fields is listed here.

| Field key | Observed type | Semantic meaning | Notes |
|---|---|---|---|
| `customfield_10019` | string | **Rank** (`com.pyxis.greenhopper.jira:gh-lexo-rank`) — Lexicographic rank used for backlog ordering | Format: `"0|i00127:"` (LexoRank string). Not a numeric order; compare as lexicographic strings. Present on all issues. |
| `customfield_10015` | null / string (date) | **Start Date** — the date work is scheduled to begin | `YYYY-MM-DD` or null. Field ID may vary per instance; verify via `/rest/api/3/field`. |
| `customfield_10014` | null / string | **Epic Link** (deprecated in Cloud) — links a Story/Task to its parent Epic by key | Deprecated in favor of native parent/child hierarchy. May not appear in team-managed projects. |
| `customfield_10016` | null / number | **Story Points** (`com.pyxis.greenhopper.jira:story-points`) — effort estimate | Float or integer. |
| `customfield_10021` | null / array | **Sprint** (`com.pyxis.greenhopper.jira:gh-sprint`) — sprint(s) this issue belongs to | Array of sprint objects: `{ "id", "self", "state", "name", "startDate", "endDate", "completeDate", "activatedDate", "boardId", "goal" }`. Returns array because an issue can move between sprints. |
| `customfield_10028` | null / object or array | **Sprint** (alternative ID in some instances) | Same schema as `customfield_10021`; which ID is active depends on instance configuration. |
| `customfield_10001` | null / object | **Team** (Jira Align/Advanced Roadmaps) | Object with `id`, `name` or null. |
| `customfield_10053` | null / object | **Epic Color** or custom field | Instance-specific; null in our data. |
| `customfield_10017` | null / string | **Issue color** or Rank-related field | String value or null. |

> **Dynamic custom fields note:** Any Jira admin can create additional custom fields. These appear as `customfield_<numericId>` keys on every issue. The list above covers the observed fields in our dataset. To enumerate ALL fields on a given instance, call `GET /rest/api/3/field` which returns every field with its schema type and custom flag. Custom field types include: `string`, `number`, `datetime`, `date`, `array`, `option` (single select), `array[option]` (multi-select), `user`, `array[user]` (user picker), `group`, `version`, `array[version]`, `cascadingselect`, `labels`, `url`, `textarea` (ADF rich text), `readonlyfield`, and more.

### issues.changelog (expanded)

Available when `expand=changelog` is passed. The issue endpoint returns the first page; use `GET /rest/api/3/issue/{key}/changelog` for full paginated history.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `histories` | array | List of change events | No | |
| `histories[].id` | string | Changelog entry ID | No | |
| `histories[].author` | object | User who made the change | No | UserDetails schema |
| `histories[].created` | string (datetime) | When the change occurred | No | ISO-8601 |
| `histories[].items` | array | List of individual field changes | No | |
| `histories[].items[].field` | string | Human-readable name of the changed field | No | e.g. `"status"`, `"assignee"` |
| `histories[].items[].fieldtype` | string | Field type | No | `"jira"` (system) or `"custom"` |
| `histories[].items[].fieldId` | string | Field ID key | Optional | e.g. `"status"`, `"customfield_10019"` |
| `histories[].items[].from` | string | Previous value (raw/id) | Yes | |
| `histories[].items[].fromString` | string | Previous value (display string) | Yes | |
| `histories[].items[].to` | string | New value (raw/id) | Yes | |
| `histories[].items[].toString` | string | New value (display string) | Yes | |
| `startAt` | integer | Pagination start | No | |
| `maxResults` | integer | Page size | No | |
| `total` | integer | Total number of change events | No | |

### issues.transition

Each entry in the `transitions` array (when `expand=transitions`):

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Transition ID | No | numeric string |
| `name` | string | Transition label | No | e.g. `"Start Progress"`, `"Close Issue"` |
| `to` | object | Target status | No | full status object |
| `isGlobal` | boolean | Whether available from any status | No | |
| `isInitial` | boolean | Whether this is the initial transition | No | |
| `isAvailable` | boolean | Whether the current user can execute it | No | |
| `isConditional` | boolean | Whether conditions restrict it | No | |
| `fields` | object | Fields that must/can be set during the transition | Optional | |
| `expand` | string | Expand options for the transition | Optional | |

### ADF node structure (for description, environment, comment body, worklog comment)

The Atlassian Document Format (ADF) is a JSON tree. Every ADF object has this shape at the root:

| Field | Type | Description |
|---|---|---|
| `type` | string | Always `"doc"` at the root |
| `version` | integer | ADF version; always `1` |
| `content` | array | Array of block-level nodes |

Block nodes (can appear in `doc.content` or nested in block containers):

| Node type | Key attrs / content | Description |
|---|---|---|
| `paragraph` | `content: [inline nodes]` | Plain paragraph |
| `heading` | `attrs.level: 1-6`, `content: [inline]` | Heading h1–h6 |
| `bulletList` | `content: [listItem]` | Unordered list |
| `orderedList` | `attrs.order: int`, `content: [listItem]` | Ordered list |
| `listItem` | `content: [block nodes]` | List item |
| `codeBlock` | `attrs.language: string`, `content: [text]` | Code block |
| `blockquote` | `content: [block nodes]` | Blockquote |
| `rule` | — | Horizontal rule |
| `panel` | `attrs.panelType: "info"\|"note"\|"warning"\|"success"\|"error"`, `content: [block]` | Colored info panel |
| `table` | `attrs.isNumberColumnEnabled, layout`, `content: [tableRow]` | Table |
| `tableRow` | `content: [tableHeader\|tableCell]` | Table row |
| `tableHeader` | `attrs.colspan, rowspan, colwidth`, `content: [block]` | Table header cell |
| `tableCell` | `attrs.colspan, rowspan, colwidth`, `content: [block]` | Table body cell |
| `mediaGroup` | `content: [media]` | Group of media |
| `mediaSingle` | `attrs.layout`, `content: [media]` | Single media item |
| `media` | `attrs.id, type, collection, width, height, alt` | Image or file reference |
| `expand` | `attrs.title`, `content: [block]` | Expandable section |
| `nestedExpand` | same as expand | Nested expandable |

Inline nodes (inside `paragraph.content`, etc.):

| Node type | Key attrs / marks | Description |
|---|---|---|
| `text` | `text: string`, `marks: [mark]` | Plain text with optional formatting |
| `hardBreak` | — | Line break |
| `mention` | `attrs.id: accountId, attrs.text: "@Name"` | @mention of a user |
| `emoji` | `attrs.shortName, attrs.id, attrs.text` | Emoji |
| `inlineCard` | `attrs.url` | Smart link / inline card |
| `date` | `attrs.timestamp: epoch ms` | Inline date |
| `status` | `attrs.text, attrs.color, attrs.localId` | Inline status lozenge |

Text marks (applied to `text` nodes via `marks` array):

| Mark type | Attrs | Description |
|---|---|---|
| `strong` | — | Bold |
| `em` | — | Italic |
| `underline` | — | Underline |
| `strike` | — | Strikethrough |
| `code` | — | Inline code |
| `link` | `href, title` | Hyperlink |
| `textColor` | `color: hex` | Text color |
| `subsup` | `type: "sub"\|"sup"` | Subscript/superscript |
| `backgroundColor` | `color: hex` | Background highlight |

### Search response wrapper (POST /rest/api/3/search/jql)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `issues` | array | The issue objects for this page | No | Each item is the full IssueBean schema above |
| `nextPageToken` | string | Opaque cursor token for the next page | Yes (absent on last page) | **New pagination model** replacing `startAt`/`total`. Pass as `nextPageToken` in subsequent request. |
| `total` | integer | Total matching issues | Yes | Only present when `GET /rest/api/3/search` (deprecated) is used OR `nextPageToken` is not supported. The new `/search/jql` may omit this. |
| `maxResults` | integer | Page size requested | No | Deprecated endpoint field |
| `startAt` | integer | Offset for deprecated endpoint | No | Deprecated endpoint field; not in new `/search/jql` |
| `isLast` | boolean | Whether this is the final page | Optional | Reported unreliable in production (bug tracked in Atlassian community) |
| `expand` | string | Active expand options | Optional | |
| `names` | object | Field name translations (when `expand=names`) | Optional | |
| `schema` | object | Field schema definitions (when `expand=schema`) | Optional | |
| `warningMessages` | array of string | Non-fatal JQL warnings | Optional | |

**Edge cases & exceptions (issues):**
- `id` is a **numeric string** — it is returned as `"10423"` not `10423`. It is always stable and is the true primary key; `key` is mutable.
- `key` changes when an issue is moved to another project. Never use key as a PK in the data store.
- `description` is an **ADF object** in v3 (not a string). In the search endpoint it is NOT rendered as HTML unless `expand=renderedFields` is used.
- `assignee`, `priority`, and `reporter` can be `null`. `assignee` is null for unassigned issues; `priority` is null on Epics in team-managed projects; `reporter` can be null if the account was deleted.
- `emailAddress` is omitted or null for users who have configured Atlassian profile visibility to hide their email (GDPR). Never assume it is present.
- `workratio` is `-1` when no time estimate exists (sentinel, not a data error).
- Custom fields (`customfield_*`) vary by instance. An ID like `customfield_10019` means "Rank" on most instances but admins can rename or repurpose fields. Always use `GET /rest/api/3/field` to map IDs to names for a given instance.
- The `comment` and `worklog` embedded in `fields` are **truncated to 20 items**. For full history use the dedicated `/issue/{key}/comment` and `/issue/{key}/worklog` endpoints or the comments/worklogs streams.
- The `/rest/api/3/search` (GET) endpoint is **deprecated** as of 2024. Use `POST /rest/api/3/search/jql` which switches pagination from `startAt`/`total` to `nextPageToken`/`isLast`.
- `isLast` from `POST /rest/api/3/search/jql` has been reported to malfunction (never becomes `true`) for large datasets; rely on `nextPageToken` being absent as the stop signal.
- The `statuscategorychangedate` field (observed in our payload) is a non-standard extension field — it tracks when the issue last moved between status categories (To Do → In Progress → Done). It is present on all issues in our data.
- `lastViewed` is **per-user** (relative to the API caller's token); it is not a globally meaningful timestamp and should not be used as a cursor.
- Time fields (`timespent`, `timeoriginalestimate`, `timeestimate`, aggregate variants) are in **seconds** (integer). The `timetracking` sub-object provides the human-readable versions (`"2h 30m"`).
- Archived and deleted issues may still appear in search results depending on the JQL and admin configuration.
- `subtasks` only lists direct children; deeper hierarchies require recursive fetches.
- Sprint field (`customfield_10021`) returns an **array** of sprint objects, not a single object, because an issue may have been in multiple sprints.
- Issues in **team-managed projects** (`simplified=true`) may lack some system fields (security, timetracking, classic workflow metadata) that are only available in company-managed projects.

**Source:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/ | https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/ | https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json

---

## projects  —  `GET /rest/api/3/project` (list) / `GET /rest/api/3/project/{projectIdOrKey}` (single)

A **project** is the top-level container for issues in Jira. It defines the workflow, issue types, permissions, and components available to issues within it. Projects are fetched via `GET /rest/api/3/project` (returns all projects the caller has access to) or `/rest/api/3/project/{key}` for a single project.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric project ID | No | numeric string e.g. `"10002"` | **Stable primary key.** Use this, not `key`, as the PK. |
| `self` | string (URI) | REST URL of the project | No | | |
| `key` | string | Project key prefix | No | uppercase alpha e.g. `"AT"`, `"PROJ"` | Mutable — admin can change it. Issue keys derive from this. |
| `name` | string | Project display name | No | | |
| `description` | string | Project description | Optional | plain text | May be empty string or absent |
| `url` | string (URI) | External project URL if set | Optional | | Project-level URL field in settings |
| `email` | string | Project notification email | Optional | | |
| `assigneeType` | string | Default assignee policy | No | `"PROJECT_LEAD"`, `"UNASSIGNED"` | |
| `projectTypeKey` | string | Category of project | No | `"software"`, `"service_desk"`, `"business"` | |
| `simplified` | boolean | Team-managed (next-gen) project flag | No | | `true` = next-gen; `false` = classic/company-managed |
| `style` | string | Project style | No | `"CLASSIC"`, `"NEXT_GEN"` | |
| `isPrivate` | boolean | Whether the project is private (invite-only) | No | | |
| `favourite` | boolean | Whether the current user has starred the project | Optional | | User-relative |
| `avatarUrls` | object | Project avatar URLs by size | No | `{ "16x16": url, "24x24": url, "32x32": url, "48x48": url }` | |
| `projectCategory` | object | Project category for grouping | Optional (null if uncategorized) | `{ "id": string, "name": string, "description": string, "self": URI }` | |
| `lead` | object | Project lead (primary contact) | Optional | UserDetails schema (subset) | May be absent if no lead assigned |
| `components` | array | Project components (only when `expand=lead,description,url,projectKeys`) | Optional | array of component objects; see `### projects.component` | Not returned in list endpoint without expand |
| `versions` | array | Project versions | Optional | array of version objects; see `### projects.version` | Not returned in list endpoint without expand |
| `issueTypes` | array | Issue types configured for this project | Optional | array of IssueType objects (same schema as `issues.fields.issuetype`) | Only in single-project GET or with expand |
| `roles` | object | Map of role names to role endpoint URLs | Optional | `{ "roleName": "https://..." }` | Links to role details; actual role members require separate API calls |
| `insight` | object | Usage statistics | Optional | `{ "totalIssueCount": int, "lastIssueUpdateTime": datetime }` | Only present with `expand=insight` |
| `deleted` | boolean | Whether the project is soft-deleted | Optional | | Only `true` on recently-deleted projects in the trash |
| `deletedDate` | string (datetime) | When the project was deleted | Optional | ISO-8601 | Only present if `deleted=true` |
| `deletedBy` | object | User who deleted the project | Optional | UserDetails schema | |
| `archived` | boolean | Whether the project is archived | Optional | | |
| `archivedDate` | string (datetime) | When the project was archived | Optional | ISO-8601 | |
| `archivedBy` | object | User who archived the project | Optional | UserDetails schema | |
| `retentionTillDate` | string (datetime) | Date until which project data is retained after deletion | Optional | ISO-8601 | |
| `properties` | object | Key-value entity properties on the project | Optional | dynamic | Set via Properties API; not default |
| `entityId` | string (UUID) | Global stable entity ID for Forge/Connect | Optional | UUID | |
| `uuid` | string (UUID) | Alternate UUID identifier | Optional | UUID | |
| `expand` | string | Echo of expand param | Optional | | |
| `issueTypeHierarchy` | object | Hierarchy structure for issue types | Optional (with expand) | | |
| `permissions` | object | Caller's permissions on the project | Optional (with `expand=permissions`) | | |

### projects.component

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Component ID | No | |
| `self` | string (URI) | REST URL | No | |
| `name` | string | Component name | No | |
| `description` | string | Description | Optional | |
| `lead` | object | Component lead user | Optional | UserDetails schema |
| `leadAccountId` | string | Account ID of component lead | Optional | |
| `assigneeType` | string | Default assignee policy | No | `"PROJECT_DEFAULT"`, `"COMPONENT_LEAD"`, `"PROJECT_LEAD"`, `"UNASSIGNED"` |
| `assignee` | object | Currently resolved default assignee | Optional | UserDetails schema |
| `realAssigneeType` | string | Effective assignee type | Optional | same enum as `assigneeType` |
| `realAssignee` | object | Effective default assignee user | Optional | UserDetails schema |
| `isAssigneeTypeValid` | boolean | Whether the assignee type is valid | No | |
| `project` | string | Key of the parent project | No | |
| `projectId` | integer | ID of the parent project | No | |

### projects.version

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Version ID | No | |
| `self` | string (URI) | REST URL | No | |
| `name` | string | Version label | No | |
| `description` | string | Version description | Optional | |
| `archived` | boolean | Archived flag | No | |
| `released` | boolean | Released flag | No | |
| `startDate` | string (date) | Start date | Optional | `YYYY-MM-DD` |
| `releaseDate` | string (date) | Release date | Optional | `YYYY-MM-DD` |
| `overdue` | boolean | Whether the release date is past and not released | Optional | Computed |
| `userStartDate` | string | Locale-formatted start date | Optional | |
| `userReleaseDate` | string | Locale-formatted release date | Optional | |
| `projectId` | integer | Parent project ID | Optional | |
| `issuesStatusForFixVersion` | object | Issue count by status for this version | Optional (with expand) | `{ "unmapped": int, "toDo": int, "inProgress": int, "done": int }` |
| `operations` | array | Available operations | Optional | |
| `remotelinks` | array | Remote links to external versions | Optional | |

### List projects response wrapper

When calling `GET /rest/api/3/project` (paginated):

| Field | Type | Description | Notes |
|---|---|---|---|
| `values` | array | The project objects | Each item = project schema above |
| `self` | string (URI) | URL of this page | |
| `nextPage` | string (URI) | URL of next page | Absent on last page |
| `maxResults` | integer | Page size | |
| `startAt` | integer | Offset | |
| `total` | integer | Total count | |
| `isLast` | boolean | Whether this is the last page | |

**Edge cases & exceptions (projects):**
- `key` is **mutable** — admins can change a project key. Issue keys based on the old prefix become stale. Use `id` as the stable identifier.
- `components`, `versions`, and `issueTypes` are **not returned** by the list endpoint by default; they require the single-project endpoint or `expand` query parameters.
- `archived` and `deleted` projects appear only when explicitly queried with `?status=archived` or `?status=deleted`. Default `GET /rest/api/3/project` returns only active projects.
- `favourite` is **user-relative** (depends on the caller's token); don't store as a universal attribute.
- `isPrivate` controls visibility; private projects may not appear for all API callers.
- `simplified=true` (team-managed/next-gen) projects have a subset of features: no classic workflow editor, no issue security schemes, limited custom fields.
- `projectTypeKey=service_desk` projects have additional JSM-specific fields not covered here.
- The `insight` expand is available only on company-managed software projects.
- `roles` returns only the role **names** → **URLs** map; to get role members call `GET /rest/api/3/project/{projectIdOrKey}/role/{id}`.

**Source:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/ | https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json

---

## users  —  `GET /rest/api/3/users/search` (bulk) / `GET /rest/api/3/user` (single)

A **user** represents a Jira account — a human user, an app/bot, or a Jira Service Management customer. Users are referenced throughout issues (assignee, reporter, comment author, etc.) and are fetched directly via user search or single-user lookup.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `accountId` | string | Globally unique user identifier across all Atlassian Cloud products | No | opaque string up to 128 chars; format `"712020:UUID"` | **Primary key.** Stable — never changes for a given identity. Replaces deprecated `username`/`key` from v2. |
| `accountType` | string | Type of account | No | `"atlassian"` (human), `"app"` (integration/service account), `"customer"` (JSM customer portal user) | |
| `active` | boolean | Whether the account is currently active | No | | Deactivated users still appear on historical records |
| `displayName` | string | Full name as shown in the UI | No | | |
| `emailAddress` | string | Primary email address | Yes | only if profile visibility allows it | **May be absent** (field omitted, not null) for users who have set privacy to `"private"`. Never assume present. |
| `self` | string (URI) | REST URL to this user resource | No | `https://<site>.atlassian.net/rest/api/3/user?accountId=...` | |
| `avatarUrls` | object | Avatar image URLs | No | `{ "16x16": url, "24x24": url, "32x32": url, "48x48": url }` | URLs are gravatar or Atlassian-hosted |
| `timeZone` | string | User's timezone from their profile | Optional | IANA timezone ID e.g. `"America/New_York"`, `"Europe/London"` | Only in full User object (single-user GET or with expand) |
| `locale` | string | User's preferred locale | Optional | BCP 47 e.g. `"en-US"`, `"fr-FR"` | Only in full User object |
| `groups` | object | Group memberships | Optional (only with `expand=groups`) | `{ "size": int, "items": [{ "name": string, "groupId": string, "self": URI }] }` | Requires expanded user object |
| `applicationRoles` | object | Application role memberships | Optional (only with `expand=applicationRoles`) | `{ "size": int, "items": [{ "key": string, "name": string }] }` | e.g. Jira Software, Jira Service Management |
| `expand` | string | Echo of expand param | Optional | `"groups,applicationRoles"` | |

> **Deprecated fields (v2 → v3 migration, still may appear in some responses):**

| Field | Type | Notes |
|---|---|---|
| `name` | string | **Deprecated** — username from Jira Server; not meaningful in Cloud. May appear as empty string. |
| `key` | string | **Deprecated** — legacy user key. Replaced by `accountId`. |

### users — bulk search response wrapper

When calling `GET /rest/api/3/users/search`:

| Field | Type | Description | Notes |
|---|---|---|---|
| (root) | array | Array of User objects directly | No wrapper envelope; the response body is a JSON array |
| Pagination | via query params | `startAt` (offset) + `maxResults` (page size, default 50, max 50) | No `total` field returned; iterate until empty array |

**Edge cases & exceptions (users):**
- **`emailAddress` is GDPR-gated** and will be absent (not null) for users with private profile settings. This is a Jira Cloud policy change post-2018. Never assume the field exists.
- The deprecated `name` and `key` fields may appear as empty strings in v3 responses; they are meaningless in Cloud and should be ignored.
- `accountType=customer` users are Jira Service Management (JSM) portal customers. They have limited access and may not have full profile data.
- `active=false` users appear on historical issue records (old assignees, comment authors); they can no longer log in but their data persists.
- `GET /rest/api/3/users/search` has no `total` count and stops returning results when an empty array is returned. Max page size is 50.
- `groups` and `applicationRoles` are only included when `expand=groups,applicationRoles` is passed to the single-user endpoint (`GET /rest/api/3/user?accountId=...&expand=groups,applicationRoles`). Not available from search results.
- The `GET /rest/api/3/users` endpoint (without `/search`) returns all users but has stricter rate limits.
- The dlt `jira` verified source covers `users` as a full-refresh stream (no incremental cursor) since there is no server-side date filter.
- App accounts (`accountType=app`) typically have synthetic display names and no real email.

**Source:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-users/ | https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-user-search/ | https://developer.atlassian.com/cloud/jira/platform/deprecation-notice-user-privacy-api-migration-guide/

---

## workflows  —  `GET /rest/api/3/workflow/search`

A **workflow** defines the lifecycle of an issue in a project: the set of **statuses** (To Do, In Progress, Done, etc.) and the **transitions** (rules for moving between statuses). Workflows are global to the Jira site and are associated with projects via workflow schemes. The primary fetch endpoint is `GET /rest/api/3/workflow/search` (returns paginated workflows with their statuses and transitions). Note: the deprecated `/rest/api/2/workflow/search` exists; use v3.

> **Important deprecation (2026-06-01):** The path `/rest/api/3/workflow/search` was the primary v3 endpoint. Atlassian introduced a new Workflows API with richer metadata at `/rest/api/3/workflows/search` (note the plural `workflows`). The dlt ingestion research confirms: `/workflow/search` was the original; always verify with the latest API changelog.

### workflows — top-level response wrapper

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `values` | array | Array of workflow objects | No | |
| `startAt` | integer | Pagination offset | No | |
| `maxResults` | integer | Page size | No | |
| `total` | integer | Total count | No | |
| `isLast` | boolean | Whether last page | No | |
| `self` | string (URI) | URL of current page | No | |
| `nextPage` | string (URI) | URL of next page | Optional | Absent on last page |

### workflows.workflow (WorkflowRead)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | object | Workflow identifier object | No | `{ "name": string, "entityId": UUID }` | `name` is the workflow name string; `entityId` is the stable UUID |
| `id.name` | string | Workflow name (the primary display identifier) | No | | Human-readable name, e.g. `"Software Simplified Workflow for Project AT"` |
| `id.entityId` | string (UUID) | Stable UUID for the workflow | No | UUID format | Use for stable cross-version references |
| `description` | string | Description of the workflow | Optional | | May be empty string |
| `version` | object | Workflow version info | Optional | `{ "versionNumber": int, "id": string }` | Tracks edits to the workflow |
| `version.versionNumber` | integer | Monotonically increasing edit counter | No | | |
| `version.id` | string | Version ID | No | | |
| `scope` | object | Scope of the workflow (global or project-specific) | No | `{ "type": "GLOBAL"\|"PROJECT", "project": { "id": string } }` | `type="GLOBAL"` = classic global workflow; `type="PROJECT"` = project-scoped workflow (new in simplified projects) |
| `isDefault` | boolean | Whether this is the default workflow | No | | |
| `statuses` | array | Statuses in the workflow | No | see `### workflows.status` | |
| `transitions` | array | Transitions between statuses | No | see `### workflows.transition` | |
| `created` | string (datetime) | When the workflow was created | Optional | ISO-8601 | |
| `updated` | string (datetime) | When the workflow was last modified | Optional | ISO-8601 | |
| `usage` | array | Projects/issue types that use this workflow | Optional (only with `expand=usage`) | `[ { "project": { "id": "..." }, "issueTypeId": "..." } ]` | |

### workflows.status

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Status ID | No | numeric string | |
| `name` | string | Status display name | No | e.g. `"To Do"`, `"In Progress"`, `"Done"` | |
| `statusCategory` | object | Category | No | `{ "id": int, "key": string, "name": string, "colorName": string }` | Same schema as `issues.fields.statusCategory` |
| `properties` | object | Custom status properties | Optional | key-value | |
| `scope` | object | Status scope | Optional | `{ "type": "GLOBAL"\|"PROJECT", "project": { "id": "..." } }` | |
| `description` | string | Status description | Optional | | |
| `usages` | array | Where this status is used | Optional | | |
| `migrationId` | string | Legacy ID used during migrations | Optional | | |

### workflows.transition

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Transition ID | No | numeric string | |
| `name` | string | Transition display name | No | e.g. `"Start Progress"`, `"Resolve Issue"` | |
| `description` | string | Description | Optional | | |
| `from` | array of string | Source status IDs this transition is available from | No | array of status ID strings; empty array = global (from any status) | |
| `to` | string | Target status ID | No | status ID string | |
| `type` | string | Transition directionality | No | `"DIRECTED"` (from→to), `"GLOBAL"` (from any), `"INITIAL"` (initial transition on creation) | |
| `isAvailable` | boolean | Whether the transition is available to the caller | Optional | | |
| `rules` | object | Transition rules (conditions, validators, post-functions) | Optional (when `expand=transitions.rules`) | see `### workflows.transition.rules` | Not always returned; requires admin scope |
| `properties` | object | Arbitrary key-value properties | Optional | | |
| `links` | array | Transition links | Optional | | |

### workflows.transition.rules

| Field | Type | Description | Notes |
|---|---|---|---|
| `conditions` | array | Pre-conditions that must be true to show the transition | Each rule: `{ "type": string, "configuration": object }` |
| `validators` | array | Validation rules that must pass when executing | Same structure |
| `postFunctions` | array | Actions executed after the transition completes | Same structure |
| `conditions[].type` | string | Rule type key | e.g. `"PermissionCondition"`, `"InProjectRoleCondition"` |
| `conditions[].configuration` | object | Rule-specific config | Dynamic; depends on rule type |

**Edge cases & exceptions (workflows):**
- **Endpoint name change (2026-06-01):** `/rest/api/3/workflow/search` (singular) was deprecated/altered; the new canonical path is `/rest/api/3/workflows/search` (plural). The dlt ingestion research flags this explicitly. Verify the current endpoint before implementation.
- `transition.rules` requires the **ADMIN app scope** (`manage:jira-configuration`) to be returned. A read-only OAuth integration cannot see rule details.
- `scope.type=PROJECT` workflows are scoped to a single team-managed project and don't appear in global workflow lists without filtering.
- The `id` field is an **object** (with `name` and `entityId` sub-fields), not a plain string. This is a common source of bugs — don't treat `workflow.id` as a string.
- `isDefault=true` indicates the fallback workflow assigned to all issue types not explicitly mapped in the workflow scheme.
- Some workflows may have hundreds of transitions in complex configurations; pagination of the transitions array is not supported (all transitions are returned inline).
- Workflows that use **Automation** or **Forge** rules in their transitions may have `configuration` objects with app-specific keys not documented here.
- The `GET /rest/api/3/workflow` (without `/search`) endpoint exists for retrieving a single named workflow, but the search endpoint is the standard path for enumeration.

**Source:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/ | https://community.developer.atlassian.com/t/new-workflow-rest-apis-in-jira-cloud/30697

---

## comments  —  `GET /rest/api/3/issue/{issueIdOrKey}/comment`

A **comment** is a message posted on a Jira issue by a user or app. Comments are the primary rich-text discussion thread on an issue. This stream requires N+1 fetching: iterate issues, then fetch each issue's comments separately (or use the embedded `comment` field in issues with full pagination). The `GET /rest/api/3/issue/{issueIdOrKey}/comment` endpoint returns paginated comments for one issue.

### comments — response wrapper

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `startAt` | integer | Pagination offset | No | 0-indexed |
| `maxResults` | integer | Page size | No | default 50; max 100 |
| `total` | integer | Total comments on this issue | No | |
| `comments` | array | Comment objects | No | |

### comments.comment

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique comment ID | No | numeric string | **Primary key** for the comment |
| `self` | string (URI) | REST URL for this comment | No | | |
| `author` | object | User who created the comment | No | UserDetails schema (see users section) | Can be `app` account type |
| `updateAuthor` | object | User who last edited the comment | No | UserDetails schema | Same as `author` if never edited |
| `body` | ADF object | Comment text in Atlassian Document Format | No | ADF doc object; see ADF node structure | **v3-specific**: v2 returns wiki markup string. Use `expand=renderedBody` to get HTML. |
| `renderedBody` | string (HTML) | HTML-rendered version of the comment body | Optional (only when `expand=renderedBody` requested) | HTML string | |
| `created` | string (datetime) | When the comment was first posted | No | ISO-8601 with timezone offset | |
| `updated` | string (datetime) | When the comment was last modified | No | ISO-8601 with timezone offset | Same as `created` if never edited |
| `visibility` | object | Access restriction on the comment | Optional (null if no restriction) | see `### comments.visibility` | |
| `jsdPublic` | boolean | Whether the comment is public in Jira Service Management | Optional | `true` = visible to customers; `false` = internal agent note | Only present on JSM project issues |
| `jsdAuthorCanSeeRequest` | boolean | Whether the comment author can see the service request | Optional | | JSM-specific |
| `properties` | array of object | Custom entity properties on the comment | Optional | `[ { "key": string, "value": <any> } ]` | Set via Properties API; not returned by default |

### comments.visibility

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Restriction type | No | `"role"` (by project role) or `"group"` (by user group) |
| `value` | string | Name of the role or group | No | e.g. `"Developers"`, `"jira-software-users"` |
| `identifier` | string | ID of the role or group | Optional | UUID or numeric ID |

**Edge cases & exceptions (comments):**
- `body` is an **ADF object** in v3. Unlike v2 which returned a wiki markup string. ADF must be traversed to extract plain text.
- `renderedBody` (HTML) is only returned when the `?expand=renderedBody` query parameter is passed to the single-comment or comment-list endpoint.
- `visibility` is null/absent for public comments; a non-null value means only members of the specified role or group can see the comment.
- `jsdPublic=false` designates an **internal note** in JSM (hidden from customers). This field is absent on non-JSM project issues.
- Comments have **no server-side incremental filter** by date. The only cursor available is `updated` per comment, but fetching requires iterating all pages of comments per issue (client-side filtering). The dlt ingestion plan notes this as a `client-side` cursor stream.
- Comment edits update `updated` but do NOT create a new comment — the original `id` is retained.
- The `properties` array requires the `read:comment.property:jira` scope and a separate `?expand=properties` call.
- Deleted comments do NOT appear in the API response; there is no tombstone or soft-delete marker visible.
- The `author` field reflects the current state of the user account; if the user was deactivated, `active=false` but the comment still appears.
- The embedded `comment` object inside `issues.fields` returns only the **first 20 comments**. For issues with >20 comments, use this dedicated endpoint with pagination.
- Maximum `maxResults` per page is 100 for the comment endpoint.

**Source:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/ | https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/

---

## worklogs  —  `GET /rest/api/3/issue/{issueIdOrKey}/worklog`  (also `GET /rest/api/3/worklog/updated`)

A **worklog** records time spent working on an issue. Each entry captures who did the work, when they started, and how long it took. The per-issue endpoint returns all worklogs for a specific issue; the bulk endpoint `GET /rest/api/3/worklog/updated?since=<epochMs>` returns IDs of all worklogs updated since a given timestamp (used for efficient incremental sync).

### worklogs — per-issue response wrapper

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `startAt` | integer | Pagination offset | No | 0-indexed |
| `maxResults` | integer | Page size | No | default 20; max 50 |
| `total` | integer | Total worklogs on this issue | No | |
| `worklogs` | array | Worklog objects | No | |

### worklogs.worklog

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique worklog ID | No | numeric string (int64) | **Primary key** |
| `self` | string (URI) | REST URL to this worklog | No | | |
| `issueId` | string | ID of the parent issue | No | numeric string | Link back to the issue |
| `author` | object | User who logged the time | No | UserDetails schema | Who did the work |
| `updateAuthor` | object | User who last updated the worklog entry | No | UserDetails schema | |
| `created` | string (datetime) | When the worklog entry was created | No | ISO-8601 | When the log was _recorded_, not when work happened |
| `updated` | string (datetime) | When the worklog entry was last modified | No | ISO-8601 | **Cursor field** for incremental sync via bulk endpoint |
| `started` | string (datetime) | When the work session began | No | ISO-8601 with timezone; includes time e.g. `"2026-04-25T14:30:00.000+0000"` | This is the _work start time_, not the log creation time |
| `timeSpent` | string | Duration in Jira's human-readable format | No | Jira duration string e.g. `"2h 30m"`, `"1d"`, `"30m"` | Always present; computed from `timeSpentSeconds` |
| `timeSpentSeconds` | integer | Duration in seconds | No | integer; must be positive; minimum 60 (1 minute) | **Precise value** for calculations; `timeSpent` is derived from this |
| `comment` | ADF object | Optional work log comment/note | Optional (may be absent or null if no comment) | ADF doc object | In v3 this is ADF; same structure as issue description |
| `visibility` | object | Access restriction on this worklog | Optional (null if unrestricted) | see `### worklogs.visibility` | |
| `properties` | array of object | Custom entity properties | Optional | `[ { "key": string, "value": <any> } ]` | Requires `expand=properties` |

### worklogs.visibility

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Restriction type | No | `"group"` or `"role"` |
| `value` | string | Group or role name | No | |
| `identifier` | string | Group or role ID | Optional | UUID or numeric ID |

### worklogs — bulk updated endpoint (`GET /rest/api/3/worklog/updated`)

This endpoint returns only IDs and metadata for worklogs updated after a given epoch-millisecond timestamp. It is the efficient mechanism for incremental sync.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `values` | array | Array of updated worklog references | No | Each: `{ "worklogId": int, "updatedTime": long, "properties": [...] }` |
| `since` | long (epoch ms) | The `since` timestamp used | No | Echo of the request parameter |
| `until` | long (epoch ms) | End of the time window returned | No | Use this as the next `since` value |
| `lastPage` | boolean | Whether this is the last page | No | |

After obtaining IDs from the bulk endpoint, fetch full worklog detail via `GET /rest/api/3/worklog/list` (POST with body `{ "ids": [int, ...] }`) to get complete worklog objects.

**Edge cases & exceptions (worklogs):**
- `started` reflects **when the work happened** (user-set), while `created` reflects **when the log entry was recorded in Jira**. These can differ significantly (e.g., logging work retroactively).
- `timeSpentSeconds` minimum is **60 seconds** (1 minute); the API rejects entries below this.
- `comment` is an ADF object in v3 (not a plain string). It may be absent from the response if no comment was provided (field not present, not null).
- `visibility` is null/absent for unrestricted worklogs; non-null means only the specified group or role can see the entry.
- The embedded `worklog` in `issues.fields` returns at most **20 worklogs**. For issues with extensive time logging, use the dedicated endpoint with pagination.
- The bulk endpoint `GET /rest/api/3/worklog/updated` uses **epoch milliseconds** for the `since` parameter (not ISO-8601). This is a frequent integration bug — convert timestamps before use.
- `worklogId` from the bulk endpoint is an **integer** (not a string); the per-worklog `id` field IS a string. Be careful with type coercion.
- The bulk endpoint returns at most 1,000 records per page; use `until` as the next `since` to paginate.
- Deleting a worklog triggers a response in `GET /rest/api/3/worklog/deleted?since=<epochMs>` — a separate endpoint for deletions. This is needed for true CDC (not handled by the updated endpoint).
- Time tracking must be **enabled** on the Jira instance for worklogs to exist. On instances where time tracking is disabled, worklog endpoints return 403.

**Source:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/ | https://github.com/vinu/jira-cloud-rest-api/blob/master/docs/IssueWorklogsApi.md

---

## Cross-object relationships & identifiers

| Relationship | How linked | ID stability |
|---|---|---|
| Issue → Project | `fields.project.id` | Project `id` (numeric string) is stable; `key` is mutable |
| Issue → User (assignee/reporter/creator) | `fields.assignee.accountId`, etc. | `accountId` is the stable cross-product user ID |
| Issue → IssueType | `fields.issuetype.id` | IssueType `id` is stable and global to the site |
| Issue → Status | `fields.status.id` | Status `id` is stable; `name` is mutable |
| Issue → Priority | `fields.priority.id` | Priority `id` is stable (but instance-specific numeric IDs) |
| Issue → Component | `fields.components[].id` | Component `id` is stable; `name` is mutable |
| Issue → Version | `fields.fixVersions[].id` | Version `id` is stable |
| Issue → Linked Issue | `fields.issuelinks[].inwardIssue.id` / `outwardIssue.id` | Use `id` (stable) not `key` (mutable) |
| Issue → Sub-task | `fields.subtasks[].id` | Use `id` |
| Comment → Issue | `(issue key or id from URL context)` + `comment.id` | Comment `id` is stable; issue context comes from the fetch URL |
| Worklog → Issue | `worklog.issueId` | Worklog `issueId` = issue numeric ID string |
| Workflow → Status | `workflow.statuses[].id` | Matches `issues.fields.status.id` |
| Project → Workflow | via Workflow Scheme (separate endpoint) | `GET /rest/api/3/workflowscheme/project?projectId=...` |

**Key ID type quirks:**
- Issue `id` = numeric string (e.g. `"10423"`) — stable PK
- Issue `key` = `"PROJECT-NUM"` (e.g. `"AT-355"`) — mutable, human-readable
- User `accountId` = opaque string (`"712020:UUID"`) — stable cross-product PK
- Comment `id` = numeric string — stable
- Worklog `id` = numeric string (but bulk endpoint returns integer `worklogId`) — watch for type mismatch

---

## Integration-wide exceptions, gotchas & dynamic fields

1. **Atlassian Document Format (ADF) everywhere.** In v3, `description`, `environment`, comment `body`, and worklog `comment` are all ADF objects, not strings. To extract plain text, traverse the ADF tree and concatenate `text` nodes. The `expand=renderedFields` option on the issue endpoint returns pre-rendered HTML for these fields.

2. **Custom fields are instance-specific.** Any `customfield_<numericId>` key may have a different semantic meaning on different Jira instances. The numeric IDs are assigned sequentially. Always call `GET /rest/api/3/field` to build an ID→name mapping for a specific instance before interpreting custom field values. Our stored instance has: `customfield_10019` (Rank), `customfield_10015` (Start Date), `customfield_10021` (Sprint), `customfield_10028` (Sprint alt), `customfield_10001` (Team), `customfield_10017`, `customfield_10053`.

3. **Custom field types and value shapes** vary by field type:
   - `string`, `number`, `date` — primitive values
   - `option` (single-select) — `{ "id": "...", "value": "...", "self": "..." }`
   - `array[option]` (multi-select) — array of option objects
   - `user` — UserDetails object
   - `array[user]` — array of UserDetails
   - `version` — version object
   - `array[version]` — array of version objects
   - `cascadingselect` — `{ "id": "...", "value": "...", "child": { "id": "...", "value": "..." } }`
   - `labels` — array of strings
   - `url` — plain URL string
   - `textarea` — ADF object (rich text)
   - Sprint (`gh-sprint`) — array of sprint objects

4. **Email GDPR privacy.** `emailAddress` is omitted (not null — the field key is entirely absent) when a user has set Atlassian profile visibility to `"private"`. Code must handle both `user.emailAddress === undefined` and `user.emailAddress === null`.

5. **Timestamp timezone offsets.** Jira datetime fields (e.g., `"2026-04-25T23:48:43.820-0400"`) use the **site's configured timezone offset**, not UTC. The offset can be positive or negative and will vary by site. Always normalize to UTC before storage.

6. **Deprecated endpoints (as of mid-2025/2026):**
   - `GET /rest/api/3/search` → replaced by `POST /rest/api/3/search/jql`
   - `/rest/api/3/workflow/search` (singular) → new API at `/rest/api/3/workflows/search` (plural) — the new endpoint's response schema for `WorkflowRead` has field differences including `id` being an object with `name`+`entityId`.
   - `username`, `key` on User objects → replaced by `accountId`

7. **Team-managed vs. company-managed projects.** Issues in team-managed projects (`simplified=true`) may lack: time tracking fields, classic security schemes, component-specific workflow behavior, and some system custom fields. Several `fields.*` may be absent or null.

8. **`isLast` pagination bug.** On the new `POST /rest/api/3/search/jql` endpoint, `isLast` has been reported to malfunction (perpetually `false`). The safe stop condition is: when `nextPageToken` is absent from the response, iteration is complete.

9. **Rate limits.** The Jira Cloud API enforces rate limits per OAuth token. Limits are returned in `X-RateLimit-Remaining` / `X-RateLimit-Reset` headers. Per-user token limits apply; app-level tokens (bot users) may have different quotas. The API returns `429 Too Many Requests` when the limit is exceeded.

10. **Permissions.** Fields and issues are filtered by the API caller's permissions. A caller without `Browse Projects` access will not see an issue at all. A caller without `Work On Issues` (for worklogs) or comment permissions may see empty arrays even if data exists. Workflow transition rule details (`conditions`, `validators`, `postFunctions`) require the `ADMIN` app scope.

11. **Soft-deleted / archived content.** Deleted issues are not returned by search. Archived projects require explicit `?status=archived` filter. Deleted comments and worklogs do not appear in list endpoints (tombstone API at `/rest/api/3/worklog/deleted` for worklogs only).

12. **Jira Service Management (JSM) projects.** Issues in JSM projects have additional fields: `jsdPublic` (internal notes), `requestType`, `participants`, `customerRequest`. These are not fully documented in the core platform REST API; JSM-specific fields require the JSM REST API (`/rest/servicedeskapi/`).

13. **Our stored data subset.** The `integration_raw` payloads for our Jira instance contain only `stream=issues` (151 records as of research date). Other streams (projects, users, workflows, comments, worklogs) are not currently populated in `integration_raw` — they are planned via the dlt ingestion tool (verified source + custom). The issue payload includes an abbreviated `project` sub-object (7 fields), not the full Project schema.

---

## Sources

- **Jira Cloud REST API v3 reference (main):** https://developer.atlassian.com/cloud/jira/platform/rest/v3/
- **Issues API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/
- **Issue Search API group (JQL):** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
- **Issue Comments API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/
- **Issue Worklogs API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/
- **Projects API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/
- **Users API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-users/
- **User Search API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-user-search/
- **Workflows API group:** https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/
- **Atlassian Document Format structure:** https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
- **OpenAPI spec (machine-readable):** https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json
- **User privacy / accountId migration guide:** https://developer.atlassian.com/cloud/jira/platform/deprecation-notice-user-privacy-api-migration-guide/
- **New Workflow REST APIs announcement:** https://community.developer.atlassian.com/t/new-workflow-rest-apis-in-jira-cloud/30697
- **IssueWorklogsApi reference (community):** https://github.com/vinu/jira-cloud-rest-api/blob/master/docs/IssueWorklogsApi.md
- **Custom field IDs guide:** https://confluence.atlassian.com/jirakb/get-custom-field-ids-for-jira-and-jira-service-management-744522503.html
- **DLT_INGESTION_RESEARCH.md §4 (Jira row):** /Users/aryamahadik/Documents/final_ai_brain/DLT_INGESTION_RESEARCH.md
- **Real stored payloads:** ArcadeDB `atmos_kg` → `integration_raw WHERE integration='jira'` (151 issues verified live)
