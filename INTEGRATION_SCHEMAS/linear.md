# Linear — API Data Schema

> Linear is a project management and issue tracking tool designed for software engineering teams. It exposes a **single GraphQL endpoint** at `https://api.linear.app/graphql` (HTTP POST, no versioning in the URL — the schema evolves without breaking changes). Authentication is via a raw API key sent as `Authorization: <API_KEY>` (no `Bearer` prefix — differs from most APIs) or an OAuth 2.0 bearer token sent as `Authorization: Bearer <ACCESS_TOKEN>`. The object model is workspace-scoped: a **Team** is the primary organizational unit owning **WorkflowStates**, **IssueLabels**, and **Cycles**; **Issues** belong to exactly one team and optionally one **Project** and one **Cycle**; **Comments** hang off Issues, Projects, or other entities. **Users** are workspace-global. All lists are returned as Relay-cursor connections (`nodes[]` or `edges[]{node, cursor}` + `pageInfo{hasNextPage, endCursor}`) with a default page size of 50. Pagination arguments are `first`/`after` (forward) and `last`/`before` (backward); ordering is `createdAt` (default) or `updatedAt` via `orderBy`. Rate limits: 5,000 requests/hour and 3,000,000 complexity points/hour per user (API key) or 2,000,000 points/hour (OAuth); single query max 10,000 complexity points; rate limit errors return HTTP 400 with `"code": "RATELIMITED"` in the GraphQL error extensions (not HTTP 429).

---

## issues  —  `POST https://api.linear.app/graphql`  (`query { issues(...) { nodes { ... } pageInfo { ... } } }`)

An Issue is a discrete unit of work: a bug, task, feature, or other item tracked by a team. It has a human-readable identifier (e.g., `ENG-123`), a priority, an optional assignee, a mandatory workflow state, and rich relationships to other objects (cycle, project, labels, parent/children, comments, attachments). Issues are the most central object in Linear.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier of the issue (UUID). Used as the primary key for all references and mutations. | No | UUID string | Stable across all moves between teams |
| `createdAt` | `DateTime!` | The ISO-8601 UTC timestamp when the issue was created. | No | ISO-8601 datetime | Immutable after creation |
| `updatedAt` | `DateTime!` | The ISO-8601 UTC timestamp of the last meaningful update to the issue. Equal to `createdAt` if never updated. | No | ISO-8601 datetime | Used as the incremental sync cursor (`filter:{updatedAt:{gt:X}}`) |
| `archivedAt` | `DateTime` | The timestamp when the issue was archived. Null if not archived. | Yes | ISO-8601 datetime | Archived issues are excluded from default queries; pass `includeArchived:true` to include |
| `number` | `Float!` | The issue's sequential number within its team (e.g., `123` in `ENG-123`). Not globally unique. | No | Positive integer stored as Float | Scoped to the team; resets when issues are moved between teams (see `previousIdentifiers`) |
| `title` | `String!` | The issue title — primary human-readable summary of the work item. | No | Plain string, no length limit documented | |
| `priority` | `Float!` | Priority level as a numeric code. | No | `0`=No priority, `1`=Urgent, `2`=High, `3`=Medium, `4`=Low | Stored as `Float` despite being an integer enum |
| `priorityLabel` | `String!` | The priority as a human-readable label. | No | `"No priority"`, `"Urgent"`, `"High"`, `"Medium"`, `"Low"` | Derived from `priority`; always in sync |
| `estimate` | `Float` | The complexity estimate for the issue. The specific scale depends on the team's estimation configuration. | Yes | Float; scale is team-configured (points, T-shirt, Fibonacci, etc.) | Null if no estimate has been set; 0 is valid when the team allows zero estimates |
| `sortOrder` | `Float!` | The float sort key for manual ordering in list views within the workspace. | No | Float | Not meaningful for data analysis; used by the Linear UI |
| `prioritySortOrder` | `Float!` | The float sort key used when issues are ordered by priority within the workspace. | No | Float | Not meaningful for data analysis; used by the Linear UI |
| `startedAt` | `DateTime` | Timestamp when the issue was moved into a "started" (in-progress) workflow state. | Yes | ISO-8601 datetime | Null until the issue first enters a started state; not reset if moved back to unstarted |
| `completedAt` | `DateTime` | Timestamp when the issue was moved into a completed workflow state. | Yes | ISO-8601 datetime | Null until completed |
| `startedTriageAt` | `DateTime` | Timestamp when the issue first entered triage. | Yes | ISO-8601 datetime | Only set for teams with triage enabled |
| `triagedAt` | `DateTime` | Timestamp when the issue left triage. | Yes | ISO-8601 datetime | Only set for teams with triage enabled |
| `canceledAt` | `DateTime` | Timestamp when the issue was moved into a canceled workflow state. | Yes | ISO-8601 datetime | Null until canceled |
| `autoClosedAt` | `DateTime` | Timestamp when the issue was automatically closed by the auto-pruning process. | Yes | ISO-8601 datetime | Null if closed manually or not closed at all |
| `autoArchivedAt` | `DateTime` | Timestamp when the issue was automatically archived by the auto-pruning process. | Yes | ISO-8601 datetime | Set on issues archived after auto-close period |
| `dueDate` | `TimelessDate` | The date the issue is due, without a time component. | Yes | `YYYY-MM-DD` string (the `TimelessDate` scalar) | Not a `DateTime`; no timezone component |
| `slaStartedAt` | `DateTime` | The time the issue's SLA agreement began. | Yes | ISO-8601 datetime | Only set when an SLA policy is associated; requires SLA feature |
| `slaMediumRiskAt` | `DateTime` | The time the issue's SLA will enter medium-risk state. | Yes | ISO-8601 datetime | Only set when SLA is active |
| `slaHighRiskAt` | `DateTime` | The time the issue's SLA will enter high-risk state. | Yes | ISO-8601 datetime | Only set when SLA is active |
| `slaBreachesAt` | `DateTime` | The time at which the issue's SLA will breach if unresolved. | Yes | ISO-8601 datetime | Only set when SLA is active |
| `slaType` | `String` | The type of SLA: calendar days or business days. | Yes | `"calendar"` or `"business"` (exact strings unconfirmed from schema introspection) | Only set when SLA is active |
| `addedToProjectAt` | `DateTime` | Timestamp when the issue was added to its current project. | Yes | ISO-8601 datetime | Null if not in a project; reset when moved to a different project |
| `addedToCycleAt` | `DateTime` | Timestamp when the issue was added to its current cycle. | Yes | ISO-8601 datetime | Null if not in a cycle |
| `addedToTeamAt` | `DateTime` | Timestamp when the issue was added to its current team. | Yes | ISO-8601 datetime | Changes when an issue is moved between teams |
| `trashed` | `Boolean` | Whether the issue is in the trash bin (soft-deleted). | Yes | Boolean | Trashed issues are excluded from default queries; null and false both mean not trashed |
| `snoozedUntilAt` | `DateTime` | The time until which the issue is snoozed in Triage view. | Yes | ISO-8601 datetime | Null unless the issue has been snoozed |
| `suggestionsGeneratedAt` | `DateTime` | [Internal] Timestamp when AI suggestions were last generated for this issue. | Yes | ISO-8601 datetime | Internal field; may be absent in external API responses |
| `activitySummary` | `JSONObject` | [Internal] JSON blob containing activity summary information. | Yes | Arbitrary JSON object | Internal; shape not publicly documented |
| `summary` | `Summary` (object) | [Internal] AI-generated activity summary for this issue. | Yes | Object | Internal; schema not publicly documented |
| `labelIds` | `[ID!]!` | Array of IDs of labels associated with this issue. | No (array; may be empty) | Array of UUID strings | Use the `labels` connection for the full label objects |
| `team` | `Team!` | The team the issue belongs to. Every issue belongs to exactly one team. | No | Nested `Team` object | See Team section for field reference |
| `cycle` | `Cycle` | The cycle the issue is currently associated with. | Yes | Nested `Cycle` object | Null if the issue is not in any cycle |
| `project` | `Project` | The project the issue is associated with. | Yes | Nested `Project` object | Null if not in a project |
| `projectMilestone` | `ProjectMilestone` (object) | The project milestone the issue is assigned to within its project. | Yes | Nested object | Null if not assigned to a specific milestone |
| `lastAppliedTemplate` | `Template` (object) | The last issue template applied to this issue. | Yes | Nested object | Null if no template has been applied |
| `recurringIssueTemplate` | `Template` (object) | The recurring template that auto-created this issue. | Yes | Nested object | Null unless the issue was generated from a recurring template |
| `previousIdentifiers` | `[String!]!` | List of prior human-readable identifiers (e.g., `["OLD-45"]`) from when the issue was in previous teams. | No (array; may be empty) | Array of identifier strings like `"TEAM-N"` | Set when an issue is moved between teams; the `number` changes but the UUID `id` stays the same |
| `creator` | `User` | The user who created the issue. | Yes | Nested `User` object | Null if the creator's account has been deleted or if the issue was created by an integration or system process |
| `externalUserCreator` | `ExternalUser` | The external (non-Linear) user who triggered creation via an integration (e.g., Slack, Intercom). | Yes | Nested `ExternalUser` object | Null if created by a Linear user directly |
| `assignee` | `User` | The user the issue is assigned to. | Yes | Nested `User` object | Null if unassigned |
| `delegate` | `User` | The AI agent user delegated to work on this issue. | Yes | Nested `User` object | Null unless an AI agent has been assigned |
| `snoozedBy` | `User` | The user who snoozed the issue. | Yes | Nested `User` object | Null unless the issue has been snoozed |
| `state` | `WorkflowState!` | The current workflow state of the issue (e.g., Todo, In Progress, Done). | No | Nested `WorkflowState` object | See WorkflowState section for field reference; always present |
| `subIssueSortOrder` | `Float` | The float sort order within the parent issue's sub-issue list. | Yes | Float | Only set if the issue has a parent |
| `reactionData` | `JSONObject!` | Emoji reaction summary grouped by emoji type; contains count and reacting user info. | No | JSON object of shape `{ "<emoji>": { count: N, users: [...] } }` | Always present but may be empty `{}` |
| `sourceComment` | `Comment` | The comment from which this issue was created, if applicable. | Yes | Nested `Comment` object | Null if not created from a comment |
| `trusted` | `Boolean` | [Internal] Whether the issue has been explicitly marked as trusted. | Yes | Boolean | Internal field |
| `integrationSourceType` | `IntegrationService` (enum) | The integration service that created this issue, if any. | Yes | See enum values below | Null if created directly in Linear |
| `inheritsSharedAccess` | `Boolean!` | Whether this issue inherits shared access from its parent issue. | No | Boolean | |
| `documents` | `DocumentConnection!` | Documents associated with the issue (paginated). | No (connection; may be empty) | Relay connection | Requires sub-query with pagination args |
| `botActor` | `ActorBot` | The bot that created the issue, if applicable. | Yes | Nested `ActorBot` object | Null if not created by a bot |
| `favorite` | `Favorite` (object) | The authenticated user's favorite record for this issue. | Yes | Nested object | Null if the current user has not favorited this issue |
| `identifier` | `String!` | The human-readable issue identifier combining team key and number (e.g., `"ENG-123"`). | No | String of form `"<TEAM_KEY>-<NUMBER>"` | Changes when moved between teams |
| `url` | `String!` | The canonical web URL for this issue (e.g., `https://linear.app/<workspace>/issue/ENG-123`). | No | HTTPS URL string | |
| `branchName` | `String!` | The suggested Git branch name for this issue, auto-generated from the identifier and title. | No | String (e.g., `"eng-123-fix-checkout-bug"`) | Derived; not stored as user input |
| `sharedAccess` | `IssueSharedAccess!` | Shared-access metadata for this issue. | No | Nested `IssueSharedAccess` object | See sub-table below |
| `customerTicketCount` | `Int!` | The number of customer support ticket attachments (e.g., from Zendesk) linked to this issue. | No | Non-negative integer | 0 if no support tickets linked |
| `subscribers` | `UserConnection!` | Users subscribed to this issue (paginated). | No (connection; may be empty) | Relay connection of `User` | Requires pagination sub-query |
| `parent` | `Issue` | The parent issue if this is a sub-issue. | Yes | Nested `Issue` object | Null for top-level issues |
| `children` | `IssueConnection!` | Sub-issues of this issue (paginated). | No (connection; may be empty) | Relay connection of `Issue` | Requires pagination sub-query |
| `comments` | `CommentConnection!` | Comments on this issue (paginated). | No (connection; may be empty) | Relay connection of `Comment` | Requires pagination sub-query |
| `aiPromptProgresses` | `AiPromptProgressConnection!` | [Internal] AI prompt progress records associated with this issue. | No (connection; may be empty) | Relay connection | Internal |
| `history` | `IssueHistoryConnection!` | History entries (state transitions, assignment changes, etc.) for this issue (paginated). | No (connection; may be empty) | Relay connection | Requires pagination sub-query |
| `labels` | `IssueLabelConnection!` | Labels applied to this issue (paginated). | No (connection; may be empty) | Relay connection of `IssueLabel` | Requires pagination sub-query |
| `relations` | `IssueRelationConnection!` | Relations to other issues (e.g., blocks, relates-to) (paginated). | No (connection; may be empty) | Relay connection | |
| `inverseRelations` | `IssueRelationConnection!` | Inverse relations from other issues pointing at this issue (paginated). | No (connection; may be empty) | Relay connection | |
| `attachments` | `AttachmentConnection!` | File and link attachments associated with this issue (paginated). | No (connection; may be empty) | Relay connection | |
| `formerAttachments` | `AttachmentConnection!` | Attachments previously on this issue before it was moved to another. | No (connection; may be empty) | Relay connection | |
| `description` | `String` | The issue description in Markdown format. | Yes | Markdown string | Null if no description has been written |
| `descriptionState` | `String` | [Internal] The issue description as a base64-encoded Yjs (CRDT) state document. | Yes | Base64 string | Internal; the canonical source for the `description` markdown field |
| `documentContent` | `DocumentContent` | [ALPHA] The rich document content representing this issue's description. | Yes | Nested `DocumentContent` object | Alpha feature; may be absent or change shape |
| `reactions` | `[Reaction!]!` | Emoji reactions on this issue (as a flat list, not paginated). | No (array; may be empty) | Array of `Reaction` objects | |
| `needs` | `CustomerNeedConnection!` | Customer needs associated with this issue (paginated). | No (connection; may be empty) | Relay connection | Requires Customers feature |
| `formerNeeds` | `CustomerNeedConnection!` | Customer needs previously associated before being moved to another issue. | No (connection; may be empty) | Relay connection | |
| `releases` | `ReleaseConnection!` | Software releases associated with this issue (paginated). | No (connection; may be empty) | Relay connection | Requires release management feature |
| `syncedWith` | `[ExternalEntityInfo!]` | The external services this issue is synced with (e.g., a Jira issue). | Yes | Array of `ExternalEntityInfo` objects | Null if not synced with any external service |
| `suggestions` | `IssueSuggestionConnection!` | [Internal] Product Intelligence suggestions for this issue. | No (connection; may be empty) | Relay connection | Internal |
| `incomingSuggestions` | `IssueSuggestionConnection!` | [Internal] Incoming product intelligence relation suggestions. | No (connection; may be empty) | Relay connection | Internal |
| `asksRequester` | `User` | The internal user who requested creation of the issue on behalf of the external creator (Asks feature). | Yes | Nested `User` object | Only set for Asks issues |
| `asksExternalUserRequester` | `ExternalUser` | The external user who requested creation of this Asks issue. | Yes | Nested `ExternalUser` object | Only set for Asks issues |
| `stateHistory` | `IssueStateSpanConnection!` | The issue's workflow state transitions over time (paginated). | No (connection; may be empty) | Relay connection | |

### issues.team (nested object — summary subset)

Only a subset is typically selected in the `issues` query to avoid complexity budget overrun. Full schema: see the **teams** section.

| Field | Type | Description |
|---|---|---|
| `name` | `String!` | The team's display name (e.g., `"Engineering"`) |
| `key` | `String!` | The team's short key used in identifiers (e.g., `"ENG"`) |

### issues.state (nested object — summary subset)

Only a subset is typically selected. Full schema: see the **workflow_states** section.

| Field | Type | Description |
|---|---|---|
| `name` | `String!` | The state name (e.g., `"In Progress"`) |
| `type` | `String!` | The state category: one of `"triage"`, `"backlog"`, `"unstarted"`, `"started"`, `"completed"`, `"canceled"`, `"duplicate"` |

### issues.assignee (nested object — summary subset)

Only a subset is typically selected. Full schema: see the **users** section.

| Field | Type | Description |
|---|---|---|
| `name` | `String!` | The user's full name |

### issues.sharedAccess (nested `IssueSharedAccess` object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `isShared` | `Boolean` | Whether this issue is shared with users outside the team | Yes |
| `viewerHasOnlySharedAccess` | `Boolean` | Whether the authenticated viewer can access this issue only through sharing | Yes |
| `sharedWithCount` | `Int` | The number of users this issue is shared with | Yes |
| `sharedWithUsers` | connection | Users this issue is shared with (paginated) | Yes |
| `disallowedIssueFields` | list | Issue fields the viewer cannot modify due to shared-only access | Yes |

### issues.botActor (nested `ActorBot` object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | `ID` | A unique identifier for the bot actor | Yes |
| `type` | `String!` | The source type: e.g., `"github"`, `"slack"`, `"workflow"`, `"ai"` | No |
| `subType` | `String` | A more specific classification within the type | Yes |
| `name` | `String` | The bot's display name | Yes |
| `userDisplayName` | `String` | Display name of the external user on whose behalf the bot acted | Yes |
| `avatarUrl` | `String` | URL to the bot's avatar image | Yes |

### issues.integrationSourceType (enum `IntegrationService`)

Possible values: `airbyte`, `discord`, `figma`, `figmaPlugin`, `front`, `github`, `gong`, `githubEnterpriseServer`, `githubCommit`, `githubImport`, `githubPersonal`, `githubCodeAccessPersonal`, `gitlab`, `googleCalendarPersonal`, `googleSheets`, `intercom`, `jira`, `jiraPersonal`, `launchDarkly`, `launchDarklyPersonal`, `loom`, `notion`, `opsgenie`, `pagerDuty`, `salesforce`, `slack`, `slackAsks`, `asksWeb`, `slackCustomViewNotifications`, `slackOrgProjectUpdatesPost`, `slackOrgInitiativeUpdatesPost`, `slackPersonal`, `slackPost`, `slackProjectPost`, `slackProjectUpdatesPost`, `slackInitiativePost`, `sentry`, `zendesk`, `email`, `mcpServerPersonal`, `mcpServer`, `microsoftTeams`, `microsoftPersonal`, `microsoftTeamsProjectPost`

**Edge cases & exceptions (issues):**

- **Archived issues** are excluded from the default `issues` query. Pass `includeArchived: true` to include them. This is a common source of incomplete data.
- **Trashed issues** (`trashed: true`) are soft-deleted. They can appear in `issues` responses if `includeArchived: true` is passed, but are visually hidden in the Linear UI.
- **Priority field is `Float` not `Int`** — the API returns a float (e.g., `4.0`), though valid values are integer-range 0–4.
- **The `number` field is a `Float`** but is always an integer value in practice. It is team-scoped, not globally unique.
- **The `identifier` field changes** when an issue is moved between teams. The UUID `id` is the only stable permanent key. `previousIdentifiers` records the history.
- **`description` is Markdown**; the canonical source is `descriptionState` (Yjs CRDT). On heavily edited issues, the markdown rendering in `description` may lag slightly but is the correct field for text extraction.
- **`estimate` is team-scale-relative**: the float value has different meanings depending on the team's `issueEstimationType` setting (exponential, fibonacci, linear, tShirt). You must join the Team's setting to interpret estimates.
- **SLA fields** (`slaStartedAt`, `slaMediumRiskAt`, etc.) are only populated when the workspace has SLA policies configured. They will be null for all issues in workspaces without this feature.
- **`completedAt` / `canceledAt` / `startedAt`** reflect the most recent state change event; they are not reset if an issue is re-opened and subsequently re-completed.
- **Connections require sub-queries**: `comments`, `labels`, `history`, `attachments`, `children`, `subscribers`, `relations` etc. are all Relay connections that require their own `first`/`after` pagination arguments. Fetching the root issue does not inline these arrays.
- **GraphQL complexity budget**: fetching many nested connections in a single issues query can exhaust the 10,000-point single-query limit. At `first: 50` issues with `labels` + `comments` + `history` expanded, complexity can approach or exceed the cap. Use `first: 20`–`50` on the root and use separate queries for deep child connections.
- **`syncedWith`** is only populated for issues bi-directionally synced with external systems (e.g., Jira via Linear's native sync). This is distinct from `integrationSourceType`, which tracks the original creator.
- **Our stored payload** contains only: `id`, `createdAt`, `updatedAt`, `identifier`, `number`, `title`, `description`, `priority`, `priorityLabel`, `url`, `team{name,key}`, `state{name,type}`, `assignee{name}`. The vast majority of API fields are not captured in the current ingestion selection set.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "Issue")`); Linear Developers docs at `https://linear.app/developers`; rate limit docs at `https://linear.app/developers/rate-limiting`

---

## projects  —  `POST https://api.linear.app/graphql`  (`query { projects(...) { nodes { ... } pageInfo { ... } } }`)

A Project in Linear is a goal-oriented container that groups related Issues across one or more teams. Projects have a lifecycle status (backlog → planned → started → paused → completed → canceled), a target date, and ongoing progress tracking. Unlike Issues, Projects are not scoped to a single team — they can span multiple teams.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier of the project (UUID). | No | UUID string | Primary key; stable |
| `createdAt` | `DateTime!` | The ISO-8601 UTC timestamp when the project was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | The last meaningful update timestamp. | No | ISO-8601 datetime | Incremental sync cursor |
| `archivedAt` | `DateTime` | Timestamp when the project was archived. Null if not archived. | Yes | ISO-8601 datetime | Archived projects excluded by default; use `includeArchived: true` |
| `name` | `String!` | The project's name. | No | String | |
| `description` | `String!` | The short description of the project (the subtitle/tagline). | No | String | Always present but may be an empty string `""` |
| `slugId` | `String!` | The project's URL slug for human-readable URLs. | No | URL-safe string | Unique within the workspace |
| `icon` | `String` | The icon for the project — either an emoji character or a decorative icon type identifier. | Yes | String (emoji or icon name) | Null if no icon is set |
| `color` | `String!` | The project's theme color as a HEX string. | No | `"#RRGGBB"` hex string | Used in UI for visual identification |
| `status` | `ProjectStatus!` | The current project status object (not just a string — a full lifecycle status object). | No | Nested `ProjectStatus` object | See sub-table below |
| `creator` | `User` | The user who created the project. | Yes | Nested `User` object | Null if the creator's account has been deleted |
| `lead` | `User` | The user designated as project lead (responsible for updates and completion). | Yes | Nested `User` object | Null if no lead is assigned |
| `facets` | `[...!]!` | [Internal] Facets for filtering and categorization. | No (array; may be empty) | Array of internal objects | Internal; not publicly documented |
| `projectUpdateRemindersPausedUntilAt` | `DateTime` | The time until which project update reminders are paused. | Yes | ISO-8601 datetime | Null means reminders are active |
| `startDate` | `TimelessDate` | The estimated start date of the project. | Yes | `YYYY-MM-DD` string | Null if no start date set |
| `startDateResolution` | `DateResolutionType` (enum) | The granularity of the start date. | Yes | `month`, `quarter`, `halfYear`, `year` | Null if no start date or exact date is set |
| `targetDate` | `TimelessDate` | The estimated completion date of the project. | Yes | `YYYY-MM-DD` string | Null if no target date set |
| `targetDateResolution` | `DateResolutionType` (enum) | The granularity of the target date. | Yes | `month`, `quarter`, `halfYear`, `year` | Null if no target date or exact date is set |
| `startedAt` | `DateTime` | Timestamp when the project was moved into a started status. | Yes | ISO-8601 datetime | Null until first moved to started |
| `completedAt` | `DateTime` | Timestamp when the project was moved into a completed status. | Yes | ISO-8601 datetime | Null until completed |
| `canceledAt` | `DateTime` | Timestamp when the project was moved into a canceled status. | Yes | ISO-8601 datetime | Null until canceled |
| `autoArchivedAt` | `DateTime` | Timestamp when the project was auto-archived. | Yes | ISO-8601 datetime | Null if not auto-archived |
| `trashed` | `Boolean` | Whether the project is in the trash bin (soft-deleted). | Yes | Boolean | Null and false both mean not trashed |
| `sortOrder` | `Float!` | Manual sort order for display in list views. | No | Float | UI-only; not meaningful for analytics |
| `prioritySortOrder` | `Float!` | Sort order when ordered by priority. | No | Float | UI-only |
| `convertedFromIssue` | `Issue` | The issue that was converted into this project, if any. | Yes | Nested `Issue` object | Null if not created from an issue |
| `lastAppliedTemplate` | `Template` | The last template applied to this project. | Yes | Nested object | Null if no template was applied |
| `priority` | `Int!` | Priority of the project: 0=No priority, 1=Urgent, 2=High, 3=Medium, 4=Low. | No | Integer 0–4 | Note: `Int` not `Float` (unlike `Issue.priority`) |
| `priorityLabel` | `String!` | Human-readable priority label. | No | `"No priority"`, `"Urgent"`, `"High"`, `"Medium"`, `"Low"` | |
| `lastUpdate` | `ProjectUpdate` | The most recent project status update posted. | Yes | Nested `ProjectUpdate` object | Null if no updates have been posted |
| `health` | `ProjectUpdateHealthType` (enum) | Overall health derived from the most recent project update. | Yes | `onTrack`, `atRisk`, `offTrack` | Null if no health has been reported |
| `healthUpdatedAt` | `DateTime` | Timestamp when project health was last updated. | Yes | ISO-8601 datetime | Null if health has never been set |
| `issueCountHistory` | `[Float!]!` | Total issue count at the end of each week since project creation. One entry per week. | No (array; may be empty) | Array of floats | Used for trend/burndown charts |
| `completedIssueCountHistory` | `[Float!]!` | Completed issue count at the end of each week. | No (array; may be empty) | Array of floats | Parallel array to `issueCountHistory` |
| `scopeHistory` | `[Float!]!` | Total estimation scope (points) at the end of each week. | No (array; may be empty) | Array of floats | |
| `completedScopeHistory` | `[Float!]!` | Completed scope (points) at the end of each week. | No (array; may be empty) | Array of floats | |
| `inProgressScopeHistory` | `[Float!]!` | In-progress scope (points) at the end of each week. | No (array; may be empty) | Array of floats | |
| `progressHistory` | `JSONObject!` | [Internal] Detailed progress history, including per-status breakdowns over time. | No | Arbitrary JSON object | Internal; shape not publicly documented |
| `currentProgress` | `JSONObject!` | [Internal] Current progress snapshot broken down by issue status categories. | No | Arbitrary JSON object | Internal |
| `labelIds` | `[ID!]!` | IDs of project labels applied to this project. | No (array; may be empty) | Array of UUID strings | Use `labels` connection for full label objects |
| `favorite` | `Favorite` | The authenticated user's favorite record for this project. | Yes | Nested object | Null if not favorited by the current user |
| `url` | `String!` | The canonical web URL for the project. | No | HTTPS URL string | |
| `progress` | `Float!` | Overall completion progress as a value 0.0–1.0. Calculated as (completed points + 0.25 × in-progress points) / total points. | No | Float in `[0, 1]` | Returned as `0.0` if no estimate points exist |
| `scope` | `Float!` | Total scope (sum of all issue estimate points) in the project. | No | Float | 0.0 if no estimates set |
| `slackChannelId` | `String` | The ID of the Slack channel connected to this project. | Yes | Slack channel ID string | Null if no Slack channel is connected |
| `microsoftTeamsChannelId` | `String` | The ID of the Microsoft Teams channel connected to this project. | Yes | Teams channel ID string | Null if no Teams channel is connected |
| `content` | `String` | The project's full description content in Markdown format. | Yes | Markdown string | Null if no content; distinct from the short `description` field |
| `contentState` | `String` | [Internal] The project's content as a Yjs CRDT state update (base64 string). | Yes | Base64 string | Internal canonical source |
| `documentContent` | `DocumentContent` | The rich document content object representing this project's description. | Yes | Nested `DocumentContent` object | See DocumentContent sub-table |
| `initiatives` | `InitiativeConnection!` | Initiatives this project belongs to (paginated). | No (connection; may be empty) | Relay connection | |
| `initiativeToProjects` | `InitiativeToProjectConnection!` | Associations to parent initiatives (paginated). | No (connection; may be empty) | Relay connection | |
| `teams` | `TeamConnection!` | Teams associated with this project (paginated). | No (connection; may be empty) | Relay connection | Projects can span multiple teams |
| `members` | `UserConnection!` | Users who are members of the project (paginated). | No (connection; may be empty) | Relay connection | |
| `projectUpdates` | `ProjectUpdateConnection!` | Status updates posted for this project (paginated). | No (connection; may be empty) | Relay connection | |
| `documents` | `DocumentConnection!` | Documents associated with this project (paginated). | No (connection; may be empty) | Relay connection | |
| `projectMilestones` | `ProjectMilestoneConnection!` | Milestones within this project (paginated). | No (connection; may be empty) | Relay connection | |
| `issues` | `IssueConnection!` | Issues associated with this project (paginated). | No (connection; may be empty) | Relay connection | |
| `externalLinks` | `EntityExternalLinkConnection!` | External links associated with this project (paginated). | No (connection; may be empty) | Relay connection | |
| `attachments` | `ProjectAttachmentConnection!` | Attachments on this project (paginated). | No (connection; may be empty) | Relay connection | |
| `history` | `ProjectHistoryConnection!` | History entries for this project (paginated). | No (connection; may be empty) | Relay connection | |
| `labels` | `ProjectLabelConnection!` | Labels applied to this project (paginated). | No (connection; may be empty) | Relay connection | Note: these are **project** labels, not issue labels |
| `comments` | `CommentConnection!` | Comments on this project's overview page (paginated). | No (connection; may be empty) | Relay connection | |
| `relations` | `ProjectRelationConnection!` | Relations to other projects (paginated). | No (connection; may be empty) | Relay connection | |
| `inverseRelations` | `ProjectRelationConnection!` | Inverse relations from other projects (paginated). | No (connection; may be empty) | Relay connection | |
| `needs` | `CustomerNeedConnection!` | Customer needs associated with this project (paginated). | No (connection; may be empty) | Relay connection | |
| `syncedWith` | `[ExternalEntityInfo!]` | External services this project is synced with. | Yes | Array of objects | Null if not synced externally |
| `integrationsSettings` | `IntegrationsSettings` | Integration settings for this project (e.g., GitHub link-back settings). | Yes | Nested object | Null if no integration settings configured |
| `updateReminderFrequencyInWeeks` | `Float` | N-weekly frequency for update reminders. | Yes | Float | Null = inherit workspace default |
| `updateReminderFrequency` | `Float` | Alternative frequency field. | Yes | Float | Null = inherit workspace default |
| `frequencyResolution` | `FrequencyResolutionType!` | Resolution of the reminder frequency. | No | `daily`, `weekly` | |
| `updateRemindersDay` | `Day` (enum) | Day of week to send update reminders. | Yes | `Sunday`, `Monday`, `Tuesday`, `Wednesday`, `Thursday`, `Friday`, `Saturday` | Null if no specific day is set |
| `updateRemindersHour` | `Float` | Hour of day (0–23) to send update reminders. | Yes | Float (integer range 0–23) | Null if not configured |

### projects.status (nested `ProjectStatus` object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | `ID!` | Unique identifier of this project status object | No |
| `createdAt` | `DateTime!` | When the status was created | No |
| `updatedAt` | `DateTime!` | When the status was last updated | No |
| `archivedAt` | `DateTime` | When the status was archived | Yes |
| `name` | `String!` | The name of the status (e.g., `"On Track"`, `"Planned"`) | No |
| `color` | `String!` | HEX color for display | No |
| `description` | `String` | Description of the status | Yes |
| `position` | `Float!` | Display ordering position within its type group | No |
| `type` | `ProjectStatusType!` | Category type | No |
| `indefinite` | `Boolean!` | Whether a project can remain in this status indefinitely | No |

#### `ProjectStatusType` enum values: `backlog`, `planned`, `started`, `paused`, `completed`, `canceled`

**Note:** Our stored payloads use a flat `state` string field (e.g., `"planned"`, `"started"`) rather than the full `ProjectStatus` object. The full object is available via the API but was not selected in the current ingestion.

**Edge cases & exceptions (projects):**

- **`state` in stored payloads vs API schema**: Our stored payload has a flat `state` string. The actual API field is named `status` and is a full `ProjectStatus` object (not a bare string). Our ingestion appears to have selected `status.type` and stored it as `state`.
- **`description` is mandatory but can be empty**: The API schema marks `description` as non-null (`String!`), so it is always present; however, it can be an empty string.
- **Cross-team projects**: A project's `teams` connection can contain multiple teams. Unlike issues, projects are not scoped to a single team.
- **`progress` formula**: `(completedPoints + 0.25 × inProgressPoints) / totalPoints`. Returns `0.0` when there are no estimate points (i.e., all issues are unestimated), not null.
- **`content` vs `description`**: `description` is a short tagline (always present); `content` is the full markdown body of the project's detail page (may be null).
- **History arrays** (`issueCountHistory`, `scopeHistory`, etc.) grow over time — one entry per week since project creation. Very long-lived projects will have large arrays.
- **`trashed` and `archivedAt` both exist**: A project can be trashed (soft-delete) OR archived (auto-pruned). Both excluded by default from queries.
- **Our stored payload** contains only: `id`, `createdAt`, `updatedAt`, `name`, `description`, `progress`, `state` (flat string), `url`. Many fields (`status` object, `lead`, `teams`, `scope`, `content`, etc.) are not captured in the current ingestion selection set.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "Project")`)

---

## teams  —  `POST https://api.linear.app/graphql`  (`query { teams(...) { nodes { ... } pageInfo { ... } } }`)

A Team is the primary organizational unit in Linear. It owns a set of workflow states, labels, cycles, and issues. Teams can have parent/child relationships (sub-teams). Access control is per-team, with visibility levels of public, private, or restricted.

> **Note:** `teams` and `labels` and `workflow_states` streams are defined in the ingestion catalog for Linear but **no records for these streams exist in the current stored data** (only `issues`, `projects`, `comments`, `cycles`, `users` are present). The API fields below come from live GraphQL introspection.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier (UUID). | No | UUID string | |
| `createdAt` | `DateTime!` | When the team was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | Last meaningful update. | No | ISO-8601 datetime | |
| `archivedAt` | `DateTime` | When the team was archived. Null if not archived. | Yes | ISO-8601 datetime | |
| `name` | `String!` | The team's display name. | No | String | |
| `key` | `String!` | The short identifier prefix used in issue identifiers and URLs (e.g., `"ENG"`). | No | 2–5 uppercase letters | Unique within the workspace |
| `description` | `String` | The team's description. | Yes | String | Null if no description |
| `icon` | `String` | The team's icon. | Yes | Emoji or icon identifier | Null if not set |
| `color` | `String` | The team's theme color. | Yes | `"#RRGGBB"` hex string | Null if not set |
| `retiredAt` | `DateTime` | Timestamp when the team was retired (no longer accepts new issues or members). | Yes | ISO-8601 datetime | Null if not retired |
| `organization` | `Organization!` | The workspace the team belongs to. | No | Nested `Organization` object | Always present |
| `parent` | `Team` | The parent team if this is a sub-team. | Yes | Nested `Team` object | Null for top-level teams |
| `children` | `[...!]!` | [Internal] The team's direct sub-teams. | No (array; may be empty) | Array of Team references | Internal |
| `restrictedBy` | `Team` | [Internal] The enclosing private team forming the visibility boundary for restricted teams. | Yes | Nested `Team` object | Null for public and private teams |
| `cyclesEnabled` | `Boolean!` | Whether this team uses cycles (sprint-style). | No | Boolean | |
| `cycleStartDay` | `Float!` | Day of the week a new cycle starts (0=Sunday, 1=Monday, ..., 6=Saturday). | No | Float (integer range 0–6) | |
| `cycleDuration` | `Float!` | Duration of each cycle in weeks. | No | Float | |
| `cycleCooldownTime` | `Float!` | Cooldown period between cycles in weeks. | No | Float | |
| `cycleIssueAutoAssignStarted` | `Boolean!` | Whether started issues are auto-assigned to the current cycle. | No | Boolean | |
| `cycleIssueAutoAssignCompleted` | `Boolean!` | Whether completed issues are auto-assigned to the current cycle. | No | Boolean | |
| `cycleLockToActive` | `Boolean!` | Whether issues in active status are auto-assigned to the current cycle. | No | Boolean | |
| `upcomingCycleCount` | `Float!` | How many upcoming cycles to pre-create. | No | Float | |
| `timezone` | `String!` | The team's timezone. Defaults to `"America/Los_Angeles"`. | No | IANA timezone string | |
| `inheritWorkflowStatuses` | `Boolean!` | Whether the team inherits workflow statuses from its parent. Sub-teams only. | No | Boolean | |
| `inheritIssueEstimation` | `Boolean!` | Whether the team inherits estimation settings from its parent. Sub-teams only. | No | Boolean | |
| `issueEstimationType` | `String!` | The estimation scale in use. | No | `"notUsed"`, `"exponential"`, `"fibonacci"`, `"linear"`, `"tShirt"` | Determines how to interpret `Issue.estimate` values |
| `issueEstimationAllowZero` | `Boolean!` | Whether zero is a valid estimate value. | No | Boolean | |
| `setIssueSortOrderOnStateChange` | `String!` | Where to position issues in the list when their state changes. | No | String | Possible values: `"first"`, `"last"`, `"none"` (exact values unconfirmed from introspection) |
| `issueEstimationExtended` | `Boolean!` | Whether additional high points (e.g., 40, 100) are added to the estimation scale. | No | Boolean | |
| `defaultIssueEstimate` | `Float!` | The default estimate applied to new unestimated issues. | No | Float | |
| `triageEnabled` | `Boolean!` | Whether triage mode is enabled. Issues from non-members or integrations go to triage first. | No | Boolean | |
| `requirePriorityToLeaveTriage` | `Boolean!` | Whether a priority must be set before an issue can leave triage. | No | Boolean | |
| `defaultIssueState` | `WorkflowState` | The default state for issues opened by team members. | Yes | Nested `WorkflowState` object | Null if not configured |
| `defaultTemplateForMembers` | `Template` | Default template for issues created by team members. | Yes | Nested object | Null if not set |
| `defaultTemplateForNonMembers` | `Template` | Default template for issues created by non-members. | Yes | Nested object | Null if not set |
| `defaultProjectTemplate` | `Template` | Default template for new projects created for this team. | Yes | Nested object | Null if not set |
| `triageIssueState` | `WorkflowState` | The workflow state for issues that enter triage. | Yes | Nested `WorkflowState` object | Null if triage is not enabled |
| `allMembersCanJoin` | `Boolean` | Whether all workspace members can join (public teams only). | Yes | Boolean | Null for private/restricted teams |
| `securitySettings` | `JSONObject!` | Role-based security restrictions for label management, member management, templates, agent skills, etc. | No | JSON object | Shape not publicly documented |
| `scimManaged` | `Boolean!` | Whether the team's membership is managed by a SCIM integration. | No | Boolean | |
| `scimGroupName` | `String` | The SCIM group name associated with this team. | Yes | String | Null if not SCIM-managed |
| `progressHistory` | `JSONObject!` | [Internal] Team's progress history over time. | No | JSON object | Internal |
| `currentProgress` | `JSONObject!` | [Internal] Current team progress snapshot. | No | JSON object | Internal |
| `groupIssueHistory` | `Boolean!` | Whether to group recent issue history entries in the UI. | No | Boolean | |
| `aiThreadSummariesEnabled` | `Boolean!` | Whether AI-generated resolved-thread summaries are enabled. | No | Boolean | |
| `aiDiscussionSummariesEnabled` | `Boolean!` | Whether AI discussion summaries are enabled for this team's issues. | No | Boolean | |
| `autoClosePeriod` | `Float` | Months after which issues are automatically closed. Null = disabled. | Yes | Float (months) | Null means auto-close is not configured |
| `autoCloseStateId` | `String` | The ID of the workflow state to which auto-closed issues are moved. | Yes | UUID string | Defaults to the first canceled state |
| `autoArchivePeriod` | `Float!` | Months after which auto-closed/completed/duplicate issues are auto-archived. | No | Float (months) | |
| `autoCloseParentIssues` | `Boolean` | Whether parent issues auto-close when all children are closed. | Yes | Boolean | Null = not configured |
| `autoCloseChildIssues` | `Boolean` | Whether child issues auto-close when their parent is closed. | Yes | Boolean | Null = not configured |
| `joinByDefault` | `Boolean` | [Internal] Whether new workspace users auto-join this team. | Yes | Boolean | Null if not configured |
| `cycleCalenderUrl` | `String!` | iCal feed URL for the team's cycle calendar. | No | HTTPS URL (iCal) | Note: field name is `cycleCalender` (typo in API; not `cycleCalendar`) |
| `visibility` | `TeamVisibility!` (enum) | Visibility level of the team. | No | `public`, `private`, `restricted` | |
| `displayName` | `String!` | Full display name including parent team name if applicable. | No | String | For sub-teams: `"Parent / Child"` |
| `ancestors` | `[...!]!` | [Internal] Ancestor teams from root to immediate parent. | No (array; may be empty) | Array of Team objects | Internal |
| `restrictedById` | `String` | [Internal] ID of the enclosing private team boundary for restricted teams. | Yes | UUID string | Internal; null for public/private teams |
| `issues` | `IssueConnection!` | Issues belonging to this team (paginated). | No (connection; may be empty) | Relay connection | Supports `includeArchived` and sub-team inclusion arguments |
| `issueCount` | `Int!` | Total number of issues in the team. | No | Non-negative integer | Excludes archived by default |
| `cycles` | `CycleConnection!` | Cycles associated with this team (paginated). | No (connection; may be empty) | Relay connection | |
| `activeCycle` | `Cycle` | The team's currently active cycle. | Yes | Nested `Cycle` object | Null if no active cycle |
| `triageResponsibility` | `TriageResponsibility` | The team's triage responsibility configuration. | Yes | Nested object | Null if not configured |
| `members` | `UserConnection!` | Members of this team (paginated). | No (connection; may be empty) | Relay connection | |
| `membership` | `TeamMembership` | [ALPHA] The membership record of the authenticated user in this team. | Yes | Nested object | Null if not a member; Alpha feature |
| `memberships` | `TeamMembershipConnection!` | All membership records (paginated). | No (connection; may be empty) | Relay connection | |
| `projects` | `ProjectConnection!` | Projects associated with this team (paginated). | No (connection; may be empty) | Relay connection | |
| `releasePipelines` | `ReleasePipelineConnection!` | Release pipelines for this team (paginated). | No (connection; may be empty) | Relay connection | |
| `states` | `WorkflowStateConnection!` | Workflow states defined for this team (paginated). | No (connection; may be empty) | Relay connection | |
| `gitAutomationStates` | `GitAutomationStateConnection!` | Git automation state configurations (paginated). | No (connection; may be empty) | Relay connection | |
| `templates` | `TemplateConnection!` | Templates belonging to this team (paginated). | No (connection; may be empty) | Relay connection | |
| `labels` | `IssueLabelConnection!` | Issue labels scoped to this team (paginated). | No (connection; may be empty) | Relay connection | |
| `webhooks` | `WebhookConnection!` | Webhooks configured for this team (paginated). | No (connection; may be empty) | Relay connection | |
| `integrationsSettings` | `IntegrationsSettings` | Integration settings for this team. | Yes | Nested object | Null if not configured |
| `inheritSlackAutoCreateProjectChannel` | `Boolean!` | [Internal] Whether this sub-team inherits the parent's Slack auto-create project channel setting. | No | Boolean | Internal |
| `slackAutoCreateProjectChannel` | `Boolean` | [Internal] Whether to auto-create a Slack channel for new projects in this team. | Yes | Boolean | Internal; null if not configured |
| `resourceSections` | `[...!]!` | [Internal] Sections on the team home grouping pinned resources. | No (array; may be empty) | Internal array | Internal |
| `pinnedResources` | `[...!]!` | [Internal] Documents and external links pinned to the team home. | No (array; may be empty) | Internal array | Internal |
| `facets` | `[...!]!` | [Internal] Facets associated with the team. | No (array; may be empty) | Internal array | Internal |
| `posts` | `[...!]!` | [Internal] Posts associated with the team. | No (array; may be empty) | Internal array | Internal |

**Edge cases & exceptions (teams):**

- **`cycleCalenderUrl` typo**: The field name is `cycleCalender` (missing an `a`), not `cycleCalendar`. This is the actual API field name.
- **`teams` stream is full_refresh** (`write_disposition="replace"` in the ingestion catalog) because there is no `updatedAt` server filter for teams. Every sync fetches all teams.
- **Sub-team inheritance**: `inheritWorkflowStatuses` and `inheritIssueEstimation` only apply to sub-teams (teams with a `parent`). Top-level teams always own their own configuration.
- **`issueEstimationType`** governs how `Issue.estimate` values should be interpreted. Without this context, a raw estimate of `3` is ambiguous (3 points vs. T-shirt size 3 vs. the third Fibonacci number).
- **`retiredAt` vs `archivedAt`**: `retiredAt` is a team-specific soft-stop (the team no longer accepts issues/members but still exists); `archivedAt` is the general entity archive mechanism.
- **`visibility` enum**: `restricted` is a special visibility level for non-private teams inside a private-team boundary. It is distinct from both `public` and `private`.
- **No stored data** for this stream in the current ingestion; the stream is defined in the catalog but has never been synced to the database.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "Team")`)

---

## users  —  `POST https://api.linear.app/graphql`  (`query { users(...) { nodes { ... } pageInfo { ... } } }`)

A User represents a workspace member (human or app/bot account). Users are workspace-global and can be members of multiple teams. The `users` query supports an `includeDisabled` argument to include suspended accounts.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier (UUID). | No | UUID string | Primary key; stable |
| `createdAt` | `DateTime!` | When the user account was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | Last meaningful update to the user record. | No | ISO-8601 datetime | |
| `archivedAt` | `DateTime` | When the user record was archived. Null if active. | Yes | ISO-8601 datetime | |
| `name` | `String!` | The user's full name. | No | String | |
| `displayName` | `String!` | The user's display (nick) name. Must be unique within the workspace. | No | String | |
| `email` | `String!` | The user's email address. | No | Email string | |
| `avatarUrl` | `String` | URL to the user's avatar image. | Yes | HTTPS URL string | Null if no avatar is set |
| `disableReason` | `String` | The reason why the account is disabled. | Yes | String; possible values include admin suspension, downgrade, voluntary departure, pending invite | Null if the user is active |
| `calendarHash` | `String` | [DEPRECATED] Hash for use in calendar URLs. | Yes | String | Deprecated; do not rely on this field |
| `description` | `String` | A short description or bio of the user. | Yes | String | Null if not set |
| `title` | `String` | The user's job title. | Yes | String | Null if not set |
| `statusEmoji` | `String` | The emoji representing the user's current status. | Yes | Emoji character | Null if no status is set |
| `statusLabel` | `String` | The text label of the user's current status. | Yes | String | Null if no status is set |
| `statusUntilAt` | `DateTime` | The time at which the user's current status auto-clears. | Yes | ISO-8601 datetime | Null if the status has no expiration |
| `timezone` | `String` | The user's local timezone. | Yes | IANA timezone string | Null if not configured |
| `organization` | `Organization!` | The workspace the user belongs to. | No | Nested `Organization` object | Always present |
| `lastSeen` | `DateTime` | The last time the user was seen active in Linear. | Yes | ISO-8601 datetime | Null if the user has never been seen (e.g., invited but never logged in) |
| `identityProvider` | `IdentityProvider` | [Internal] The identity provider (SSO/SCIM) managing this user. | Yes | Nested object | Internal; null if not SSO-managed |
| `initials` | `String!` | The user's initials for use in the avatar placeholder. | No | String (1–3 chars) | |
| `avatarBackgroundColor` | `String!` | Background color of the avatar placeholder when no avatar image is set. | No | `"#RRGGBB"` hex string | |
| `guest` | `Boolean!` | Whether the user is a guest (limited to a subset of teams). | No | Boolean | |
| `app` | `Boolean!` | Whether the user is an app/integration user rather than a human. | No | Boolean | |
| `isMentionable` | `Boolean!` | Whether the user can be @-mentioned in comments and descriptions. | No | Boolean | |
| `active` | `Boolean!` | Whether the user account is active (not disabled/suspended). | No | Boolean | `false` for suspended or deactivated accounts |
| `admin` | `Boolean!` | Whether the user is a workspace administrator. | No | Boolean | On Free plans, all members are treated as admins |
| `owner` | `Boolean!` | Whether the user is the workspace owner (highest permission level). | No | Boolean | |
| `isAssignable` | `Boolean!` | Whether the user can be assigned to issues. | No | Boolean | App users are only assignable if they have the `app:assignable` OAuth scope |
| `supportsAgentSessions` | `Boolean!` | Whether this agent user supports agent sessions (AI feature). | No | Boolean | |
| `isMe` | `Boolean!` | Whether this user is the currently authenticated user. | No | Boolean | Only true for the user who authenticated the request |
| `canAccessAnyPublicTeam` | `Boolean!` | Whether this user can access any public team in the workspace. | No | Boolean | True for non-guest members and applicable app users |
| `gitHubUserId` | `String` | The user's GitHub user ID, if linked. | Yes | GitHub user ID string | Null if GitHub is not connected |
| `hasGitHubCodeAccess` | `Boolean!` | [Internal] Whether this user can access GitHub source code through Linear. | No | Boolean | Always false when queried for users other than the authenticated viewer |
| `url` | `String!` | The user's Linear profile URL. | No | HTTPS URL string | |
| `issueDrafts` | `IssueDraftConnection!` | Issue drafts created by this user (paginated). | No (connection; may be empty) | Relay connection | |
| `drafts` | `DraftConnection!` | The user's saved drafts (paginated). | No (connection; may be empty) | Relay connection | |
| `assignedIssues` | `IssueConnection!` | Issues currently assigned to this user (paginated). | No (connection; may be empty) | Relay connection | |
| `delegatedIssues` | `IssueConnection!` | Issues delegated to this user as an AI agent (paginated). | No (connection; may be empty) | Relay connection | |
| `createdIssues` | `IssueConnection!` | Issues created by this user (paginated). | No (connection; may be empty) | Relay connection | |
| `createdIssueCount` | `Int!` | Total number of issues created by this user. | No | Non-negative integer | |
| `teams` | `TeamConnection!` | Teams this user is a member of (paginated). | No (connection; may be empty) | Relay connection | |
| `teamMemberships` | `TeamMembershipConnection!` | Membership records for this user (paginated). | No (connection; may be empty) | Relay connection | |
| `feedFacets` | `FacetConnection!` | [Internal] The user's pinned activity feeds. | No (connection; may be empty) | Relay connection | Internal |

**Edge cases & exceptions (users):**

- **`users` stream is full_refresh** (no server-side date filter to push down; client-side cursor only).
- **`includeDisabled: true`** must be passed to the `users` query to include suspended/deactivated users. By default, only active users are returned.
- **`app: true` users** are integration/bot accounts, not humans. They appear in `users` lists and can be assigned to issues. Filter on `app: false` to get only humans.
- **`guest` users** have restricted access. Their `teams` connection will only show the teams they have been explicitly granted access to.
- **`admin: true` on Free plans** is a plan-behavior quirk: on the Free tier, all members have admin status regardless of their actual role.
- **`calendarHash`** is marked `[DEPRECATED]` in the API description. Do not use for new integrations.
- **`email`** is always non-null for human users, but app users may have synthetic/placeholder email addresses.
- **`lastSeen`** is activity-derived and may lag real activity by some minutes. It is not a reliable exact-time field.
- **`hasGitHubCodeAccess`** always returns `false` when queried for any user other than the authenticated viewer — it is a viewer-relative field.
- **Our stored payload** contains only: `id`, `createdAt`, `name`, `displayName`, `email`, `active`. Fields like `title`, `avatar`, `timezone`, `guest`, `admin`, `owner` are not captured in the current ingestion.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "User")`)

---

## cycles  —  `POST https://api.linear.app/graphql`  (`query { cycles(...) { nodes { ... } pageInfo { ... } } }`)

A Cycle is a time-boxed sprint within a team, used for sprint-style work planning. Each cycle belongs to exactly one team, has a numeric sequence number, and tracks issue completion over time via daily burndown data.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier (UUID). | No | UUID string | Primary key |
| `createdAt` | `DateTime!` | When the cycle was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | Last meaningful update. | No | ISO-8601 datetime | Incremental sync cursor |
| `archivedAt` | `DateTime` | When the cycle was archived. Null if not archived. | Yes | ISO-8601 datetime | |
| `number` | `Float!` | Auto-incrementing cycle number, unique within the team. | No | Positive float (integer in practice) | Auto-assigned; cannot be set on creation |
| `name` | `String` | The optional custom name of the cycle. | Yes | String | Null if not given a custom name; displayed as `"Cycle N"` in the UI when null |
| `description` | `String` | The description of the cycle. | Yes | String | Null if not set |
| `startsAt` | `DateTime!` | The start date and time of the cycle. | No | ISO-8601 datetime | |
| `endsAt` | `DateTime!` | The end date and time of the cycle. Updated to the completion time if the cycle ends early. | No | ISO-8601 datetime | When cycles are disabled on the team, both `endsAt` and `completedAt` are set to the current time |
| `completedAt` | `DateTime` | The time the cycle was completed. Null if still in progress. | Yes | ISO-8601 datetime | A cycle completes when its end date passes or it is manually completed early |
| `autoArchivedAt` | `DateTime` | Timestamp when the cycle was auto-archived. | Yes | ISO-8601 datetime | Null if not auto-archived |
| `issueCountHistory` | `[Float!]!` | Daily snapshot of total issue count in the cycle. One entry per day. | No (array; may be empty) | Array of floats | Index 0 = first day of cycle; used for burndown charts |
| `completedIssueCountHistory` | `[Float!]!` | Daily snapshot of completed issue count. Parallel to `issueCountHistory`. | No (array; may be empty) | Array of floats | |
| `scopeHistory` | `[Float!]!` | Daily snapshot of total estimation points (scope). | No (array; may be empty) | Array of floats | |
| `completedScopeHistory` | `[Float!]!` | Daily snapshot of completed scope points. | No (array; may be empty) | Array of floats | |
| `inProgressScopeHistory` | `[Float!]!` | Daily snapshot of in-progress scope points. | No (array; may be empty) | Array of floats | |
| `team` | `Team!` | The team this cycle belongs to. | No | Nested `Team` object | Every cycle belongs to exactly one team |
| `progressHistory` | `JSONObject!` | [Internal] Detailed per-status progress breakdown over time. | No | JSON object | Internal |
| `currentProgress` | `JSONObject!` | [Internal] Current cycle progress snapshot broken down by issue status categories. | No | JSON object | Internal |
| `inheritedFrom` | `Cycle` | The parent team's cycle this cycle was inherited from (sub-team cycles). | Yes | Nested `Cycle` object | Null if not a sub-team-inherited cycle |
| `isActive` | `Boolean!` | Whether the cycle is currently active (current time is between start and end dates, and not completed). | No | Boolean | Derived; not a stored flag |
| `isFuture` | `Boolean!` | Whether the cycle has not yet started (start date is in the future). | No | Boolean | Derived |
| `isPast` | `Boolean!` | Whether the cycle's end date has passed. | No | Boolean | Derived |
| `isNext` | `Boolean!` | Whether this is the next upcoming (not yet started) cycle for the team. | No | Boolean | Derived |
| `isPrevious` | `Boolean!` | Whether this is the most recently completed cycle for the team. | No | Boolean | Derived |
| `progress` | `Float!` | Overall progress 0.0–1.0. Calculated as (completed + 0.25×in-progress points) / total points. Returns 0 if no estimates. | No | Float in `[0, 1]` | |
| `issues` | `IssueConnection!` | Issues currently assigned to this cycle (paginated). | No (connection; may be empty) | Relay connection | |
| `uncompletedIssuesUponClose` | `IssueConnection!` | Issues that were still open when the cycle was closed (paginated). | No (connection; may be empty) | Relay connection | |
| `documents` | `DocumentConnection!` | [Internal] Documents associated with the cycle (paginated). | No (connection; may be empty) | Relay connection | Internal |
| `links` | `EntityExternalLinkConnection!` | [Internal] External links associated with the cycle (paginated). | No (connection; may be empty) | Relay connection | Internal |

**Edge cases & exceptions (cycles):**

- **Cycles are team-scoped** — they can only be queried via a `team.cycles` connection or the root `cycles` query (which returns all visible cycles across teams). There is no global "cycle by number" lookup; the number is only unique within a team.
- **`name` is optional** — most cycles have `name: null` and are displayed as `"Cycle N"`. Do not assume the name is set.
- **Daily history arrays** are one entry per calendar day since the cycle started. They grow over the course of the cycle. A 2-week cycle will have 14 entries at the end.
- **`isActive` / `isFuture` / `isPast`** are derived at query time. They will change as time passes without any `updatedAt` change. Do not cache them.
- **`endsAt` mutation**: When a cycle is ended early (manually completed), `endsAt` is updated to the current time. This makes `endsAt` a mutable field, not just the scheduled end.
- **Sub-team inherited cycles**: When a parent team's cycle is created, sub-teams automatically get a corresponding inherited cycle. These will have `inheritedFrom` set.
- **`cycles` is full_refresh** in the ingestion catalog for `users/teams/labels/workflow_states` but incremental for `cycles` via `filter:{updatedAt:{gt:cursor}}`.
- **Our stored payload** contains: `id`, `createdAt`, `updatedAt`, `number`, `name`, `startsAt`, `endsAt`, `progress`, `team{key}`. Fields like `description`, `completedAt`, `issueCountHistory`, `scopeHistory`, and burndown arrays are not captured.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "Cycle")`)

---

## comments  —  `POST https://api.linear.app/graphql`  (`query { comments(...) { nodes { ... } pageInfo { ... } } }`)

A Comment is a reply or discussion entry attached to an Issue, Project, ProjectUpdate, InitiativeUpdate, Post, or DocumentContent. Comments support threading (parent/child), reactions, and resolution. They can be created by Linear users, external users (via integrations), or bots.

> **Known gap in current ingestion**: The stored comment payloads are **missing the `issue{id}` link** (and other parent-entity IDs). This means stored comments cannot be joined to their parent issues without re-fetching. The ingestion selection set must be updated to include `issueId` or `issue{id}`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier (UUID). | No | UUID string | Primary key |
| `createdAt` | `DateTime!` | When the comment was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | Last meaningful update. | No | ISO-8601 datetime | Incremental sync cursor |
| `archivedAt` | `DateTime` | When the comment was archived. Null if not archived. | Yes | ISO-8601 datetime | |
| `body` | `String!` | The comment body in Markdown format. Derived from the canonical `bodyData` ProseMirror document. | No | Markdown string | Always present |
| `bodyData` | `String!` | [Internal] The canonical comment body as a ProseMirror JSON document. | No | JSON string | The source of truth for `body`; Internal field |
| `issue` | `Issue` | The issue this comment is attached to. Null if attached to a different entity type. | Yes | Nested `Issue` object | **Currently missing from stored payloads** — must add to selection set |
| `issueId` | `String` | The ID of the parent issue. Null if attached to a different entity. | Yes | UUID string | **Currently missing from stored payloads** |
| `documentContent` | `DocumentContent` | The document content this comment is attached to (inline comment). | Yes | Nested `DocumentContent` object | Null if not a document inline comment |
| `documentContentId` | `String` | The ID of the parent document content. | Yes | UUID string | Null if not a document inline comment |
| `projectUpdate` | `ProjectUpdate` | The project update this comment is attached to. | Yes | Nested `ProjectUpdate` object | Null if not on a project update |
| `projectUpdateId` | `String` | The ID of the parent project update. | Yes | UUID string | Null if not on a project update |
| `initiativeUpdate` | `InitiativeUpdate` | The initiative update this comment is attached to. | Yes | Nested object | Null if not on an initiative update |
| `initiativeUpdateId` | `String` | The ID of the parent initiative update. | Yes | UUID string | Null if not on an initiative update |
| `post` | `Post` | The post this comment is attached to. | Yes | Nested `Post` object | Null if not on a post |
| `project` | `Project` | The project (overview) this comment is attached to. | Yes | Nested `Project` object | Null if not a project-level discussion comment |
| `projectId` | `String` | The ID of the parent project. | Yes | UUID string | Null if not on a project |
| `initiative` | `Initiative` | The initiative this comment is attached to. | Yes | Nested object | Null if not on an initiative |
| `initiativeId` | `String` | The ID of the parent initiative. | Yes | UUID string | Null if not on an initiative |
| `parent` | `Comment` | The parent comment (if this is a reply in a thread). | Yes | Nested `Comment` object | Null for top-level comments |
| `parentId` | `String` | The ID of the parent comment. | Yes | UUID string | Null for top-level comments |
| `resolvingUser` | `User` | The user who resolved this comment thread. | Yes | Nested `User` object | Null if thread is unresolved or not a top-level comment |
| `resolvedAt` | `DateTime` | When the comment thread was resolved. | Yes | ISO-8601 datetime | Null if unresolved |
| `resolvingComment` | `Comment` | The child comment that resolved this thread. | Yes | Nested `Comment` object | Only set on parent comments when thread is resolved |
| `resolvingCommentId` | `String` | The ID of the resolving child comment. | Yes | UUID string | Null if unresolved |
| `user` | `User` | The Linear user who wrote the comment. | Yes | Nested `User` object | Null for bot-created comments or integration comments without a user link |
| `externalUser` | `ExternalUser` | The external (non-Linear) user who wrote the comment via an integration. | Yes | Nested `ExternalUser` object | Null for comments from Linear users |
| `editedAt` | `DateTime` | When the comment was last edited by its author. | Yes | ISO-8601 datetime | Null if never edited |
| `quotedText` | `String` | Text that this inline comment quotes or references. | Yes | String | Only set for inline document comments |
| `reactionData` | `JSONObject!` | Emoji reaction summary grouped by type, with counts and reacting user IDs. | No | JSON object | Always present; may be empty `{}` |
| `threadSummary` | `JSONObject` | [Internal] AI-generated summary of the comment thread. | Yes | JSON object | Internal; null if no summary generated or not a top-level comment |
| `isArtificialAgentSessionRoot` | `Boolean!` | [Internal] Whether this comment is a placeholder for an agent session thread. | No | Boolean | Internal |
| `url` | `String!` | The canonical URL for this comment. | No | HTTPS URL string | |
| `children` | `CommentConnection!` | Child comments (replies in the thread) (paginated). | No (connection; may be empty) | Relay connection | |
| `agentSession` | `AgentSession` | Agent session associated with this comment (AI feature). | Yes | Nested object | Null if not an agent session comment |
| `agentSessions` | `AgentSessionConnection!` | [Internal] All agent sessions for this comment (paginated). | No (connection; may be empty) | Relay connection | Internal |
| `spawnedAgentSessions` | `AgentSessionConnection!` | [Internal] Agent sessions spawned from this comment (paginated). | No (connection; may be empty) | Relay connection | Internal |
| `aiPromptProgresses` | `AiPromptProgressConnection!` | [Internal] AI prompt progress records for this comment (paginated). | No (connection; may be empty) | Relay connection | Internal |
| `createdIssues` | `IssueConnection!` | Issues created from this comment (paginated). | No (connection; may be empty) | Relay connection | Populated when a comment is converted into an issue |
| `botActor` | `ActorBot` | The bot that created this comment. | Yes | Nested `ActorBot` object | Null if not bot-created |
| `onBehalfOf` | `User` | [Internal] The user on whose behalf the comment was created. | Yes | Nested `User` object | Internal; set when the Linear assistant creates a comment for a user |
| `externalThread` | `SyncedExternalThread` | The external thread (e.g., Slack thread) that this comment is synced with. | Yes | Nested object | Null if not synced with an external thread |
| `hideInLinear` | `Boolean!` | [Internal] Whether this comment should be hidden from Linear clients. | No | Boolean | Used for redundant bot confirmation messages |
| `reactions` | `[Reaction!]!` | Emoji reactions on this comment (flat list, not paginated). | No (array; may be empty) | Array of `Reaction` objects | |
| `syncedWith` | `[ExternalEntityInfo!]` | External services this comment is synced with. | Yes | Array of objects | Null if not synced externally |

### comments.externalUser (nested `ExternalUser` object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | `ID!` | Unique identifier | No |
| `createdAt` | `DateTime!` | Creation time | No |
| `updatedAt` | `DateTime!` | Last update time | No |
| `archivedAt` | `DateTime` | Archive time | Yes |
| `name` | `String` | Full name | Yes |
| `displayName` | `String` | Display name | Yes |
| `email` | `String` | Email address | Yes |
| `avatarUrl` | `String` | Avatar image URL | Yes |
| `organization` | `Organization` | The workspace | Yes |
| `lastSeen` | `DateTime` | Last interaction time | Yes |

**Edge cases & exceptions (comments):**

- **Missing parent FK in stored payloads**: Our current ingestion selection set does not include `issueId` or `issue{id}`. All 50 stored comment records are therefore un-joinable to their parent issues without re-querying. This is the highest-priority ingestion bug for comments (flagged in `DLT_INGESTION_RESEARCH.md`).
- **Comments can have multiple parent entity types**: A comment can hang off an `issue`, a `project`, a `projectUpdate`, an `initiativeUpdate`, or a `documentContent`. Exactly one of these will be non-null; all others will be null. The root `comments` query returns all comments of all parent types.
- **Threaded comments**: The `parent`/`children` structure enables multi-level nesting. Only top-level comments (no parent) can have their thread resolved.
- **`body` vs `bodyData`**: `body` is Markdown (the human-readable form); `bodyData` is the canonical ProseMirror JSON (the stored form). On very recently edited comments, these should be in sync. The `editedAt` field tracks explicit edits.
- **External user vs Linear user**: A comment has exactly one of `user` or `externalUser` set (or neither, for pure bot comments). Never both.
- **`includeArchived: true`** must be passed to see archived comments.
- **`comments` stream is incremental** using `filter:{updatedAt:{gt:cursor}}`.
- **Our stored payload** contains only: `id`, `createdAt`, `updatedAt`, `body`, `user{name}`. Parent issue link and all other fields are absent from current ingestion.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "Comment")`)

---

## labels  —  `POST https://api.linear.app/graphql`  (`query { issueLabels(...) { nodes { ... } pageInfo { ... } } }`)

> **Important:** The root GraphQL query field is named **`issueLabels`** (not `labels`). This is a known gotcha — the ingestion catalog may reference it as `labels` but the actual query must use `issueLabels`.

An IssueLabel is a tag that can be applied to issues for categorization (e.g., `"bug"`, `"feature"`, `"high-impact"`). Labels can be scoped to a specific team or be workspace-level (available to all teams). Labels support a parent/child hierarchy (label groups).

> **Note:** `labels` stream has no stored data in the current database — only in the catalog.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier (UUID). | No | UUID string | Primary key |
| `createdAt` | `DateTime!` | When the label was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | Last meaningful update. | No | ISO-8601 datetime | |
| `archivedAt` | `DateTime` | When the label was archived. Null if not archived. | Yes | ISO-8601 datetime | |
| `name` | `String!` | The label's display name (e.g., `"bug"`, `"feature"`). | No | String | |
| `description` | `String` | A description of what this label means or when to use it. | Yes | String | Null if not set |
| `color` | `String!` | The label's display color as a HEX string (e.g., `"#EB5757"`). | No | `"#RRGGBB"` hex string | |
| `isGroup` | `Boolean!` | Whether this label is a group (container for child labels). Group labels cannot be directly applied to issues. | No | Boolean | Group labels act as organizational buckets |
| `lastAppliedAt` | `DateTime` | The most recent date this label was applied to an issue, project, or initiative. | Yes | ISO-8601 datetime | Null if the label has never been applied |
| `retiredAt` | `DateTime` | [Internal] When the label was retired. | Yes | ISO-8601 datetime | Internal; a retired label still exists but is no longer active |
| `team` | `Team` | The team this label is scoped to. Null for workspace-level labels. | Yes | Nested `Team` object | Null means the label is available workspace-wide to all teams |
| `creator` | `User` | The user who created the label. | Yes | Nested `User` object | Null if the creator's account was deleted |
| `retiredBy` | `User` | The user who retired the label. | Yes | Nested `User` object | [Internal]; null if not retired |
| `parent` | `IssueLabel` | The parent label (if this label is nested within a group). | Yes | Nested `IssueLabel` object | Null for top-level labels |
| `inheritedFrom` | `IssueLabel` | The original workspace or parent-team label this label was inherited from. | Yes | Nested `IssueLabel` object | Null if not inherited |
| `issues` | `IssueConnection!` | Issues that have this label applied (paginated). | No (connection; may be empty) | Relay connection | Can be large; use pagination |
| `children` | `IssueLabelConnection!` | Child labels within this group label (paginated). | No (connection; may be empty) | Relay connection | Only populated when `isGroup: true` |

**Edge cases & exceptions (labels):**

- **Root query is `issueLabels`** not `labels`. The field `Team.labels` also exists but returns only labels for a specific team. The root `issueLabels` query returns all labels (team-scoped and workspace-level) visible to the authenticated user.
- **`labels` stream is full_refresh** in the ingestion catalog (no server-side incremental filter available for labels). Every sync fetches all labels.
- **Team-scoped vs workspace-level**: Labels with `team: null` are workspace-level labels available to all teams. Labels with a `team` set are only available within that team. Both types appear in the root `issueLabels` query.
- **Group labels**: When `isGroup: true`, the label cannot be applied to issues directly. It acts as a parent container for child labels. Always check `isGroup` before trying to apply a label.
- **Inherited labels**: Sub-teams can inherit labels from their parent team. `inheritedFrom` tracks the original source label. Both the original and the inherited copy appear in the API.
- **`retiredAt` / `retiredBy`** are internal fields for soft-retiring labels that are no longer in use. Retired labels may still appear in old issues.
- **No stored data** for this stream in the current ingestion.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "IssueLabel")`)

---

## workflow_states  —  `POST https://api.linear.app/graphql`  (`query { workflowStates(...) { nodes { ... } pageInfo { ... } } }`)

A WorkflowState represents a single status in a team's workflow — the categories of work (Triage, Todo, In Progress, Done, Canceled, etc.). Every team has its own set of workflow states, though sub-teams can inherit their parent's states. Every Issue must be in exactly one WorkflowState at all times.

> **Note:** `workflow_states` stream has no stored data in the current database — only in the catalog.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | `ID!` | The globally unique identifier (UUID). | No | UUID string | Primary key |
| `createdAt` | `DateTime!` | When the workflow state was created. | No | ISO-8601 datetime | |
| `updatedAt` | `DateTime!` | Last meaningful update. | No | ISO-8601 datetime | |
| `archivedAt` | `DateTime` | When the workflow state was archived. Null if active. | Yes | ISO-8601 datetime | |
| `name` | `String!` | The state's human-readable name (e.g., `"In Progress"`, `"Done"`, `"Backlog"`). | No | String | User-configurable; can be anything |
| `color` | `String!` | The state's UI color as a HEX string. | No | `"#RRGGBB"` hex string | |
| `description` | `String` | Description of what this state means. | Yes | String | Null if no description provided |
| `position` | `Float!` | The display ordering position within the state's type group. States are shown in ascending position order. | No | Float | Only meaningful for ordering; not globally unique |
| `type` | `String!` | The category of the workflow state. | No | `"triage"`, `"backlog"`, `"unstarted"`, `"started"`, `"completed"`, `"canceled"`, `"duplicate"` | This is the **category** (coarse), while `name` is the specific human label (fine-grained) |
| `team` | `Team!` | The team this workflow state belongs to. | No | Nested `Team` object | Every state belongs to exactly one team |
| `inheritedFrom` | `WorkflowState` | The parent team's workflow state that this state was inherited from. | Yes | Nested `WorkflowState` object | Null if not inherited from a parent team |
| `issues` | `IssueConnection!` | Issues currently in this workflow state (paginated). | No (connection; may be empty) | Relay connection | |

#### `type` field enum values and meanings

| Value | Meaning |
|---|---|
| `triage` | Issues awaiting review before entering the workflow |
| `backlog` | Issues planned but not yet started |
| `unstarted` | Issues ready to be worked on (e.g., "Todo") |
| `started` | Issues actively in progress |
| `completed` | Issues that have been finished (success path) |
| `canceled` | Issues that have been abandoned or rejected |
| `duplicate` | Issues marked as duplicates of other issues |

**Edge cases & exceptions (workflow_states):**

- **`workflow_states` is full_refresh** in the ingestion catalog. No incremental server-side filter is available.
- **Team-scoped**: Every workflow state belongs to exactly one team. There is no concept of a global/workspace-level workflow state (unlike labels, which can be workspace-level).
- **The `type` field, not `name`, is the semantic category**: Integrations and automations should key on `type` (the 7-value enum) not `name` (which is user-configurable and can be anything the team chose, e.g., "Shipped" for `completed`).
- **`position` within type**: States are ordered within their type group by `position`. A team may have multiple `started` states (e.g., "In Review", "In Development") ordered by position.
- **Inherited states**: Sub-teams with `inheritWorkflowStatuses: true` on the Team object receive inherited copies of the parent's states. Both the original and the inherited copy appear in `workflowStates`. The `inheritedFrom` field links them.
- **`duplicate` type**: The duplicate type is a special state for marking issues as duplicates of other issues. It behaves similarly to `canceled` in most contexts but is semantically distinct.
- **No stored data** for this stream in the current ingestion.
- **In stored issue payloads**: The `state` nested object in our `issues` payload contains `{name, type}` — these map to `WorkflowState.name` and `WorkflowState.type` respectively.

**Source:** GraphQL introspection at `https://api.linear.app/graphql` (`__type(name: "WorkflowState")`)

---

## Cross-object relationships & identifiers

| Relationship | From | To | Link field(s) | Notes |
|---|---|---|---|---|
| Issue → Team | `Issue` | `Team` | `Issue.team` (object) | Every issue belongs to exactly one team; `Team.key` + `Issue.number` → human identifier |
| Issue → WorkflowState | `Issue` | `WorkflowState` | `Issue.state` (object) | Always non-null |
| Issue → User (assignee) | `Issue` | `User` | `Issue.assignee` (object) | Nullable |
| Issue → User (creator) | `Issue` | `User` | `Issue.creator` (object) | Nullable |
| Issue → Cycle | `Issue` | `Cycle` | `Issue.cycle` (object) | Nullable; `Issue.addedToCycleAt` tracks when it was added |
| Issue → Project | `Issue` | `Project` | `Issue.project` (object) | Nullable; `Issue.addedToProjectAt` tracks when it was added |
| Issue → Issue (parent/child) | `Issue` | `Issue` | `Issue.parent` / `Issue.children` | Nullable parent; unlimited nesting supported |
| Issue → IssueLabel | `Issue` | `IssueLabel` | `Issue.labels` (connection) or `Issue.labelIds` (ID array) | Many-to-many |
| Comment → Issue | `Comment` | `Issue` | `Comment.issue` / `Comment.issueId` | **Currently absent from stored payloads** |
| Comment → User | `Comment` | `User` | `Comment.user` (object) | Nullable |
| Comment → ExternalUser | `Comment` | `ExternalUser` | `Comment.externalUser` (object) | Nullable; mutually exclusive with `user` |
| Comment → Comment (thread) | `Comment` | `Comment` | `Comment.parent` / `Comment.children` | Nullable parent |
| Cycle → Team | `Cycle` | `Team` | `Cycle.team` (object) | Always non-null |
| WorkflowState → Team | `WorkflowState` | `Team` | `WorkflowState.team` (object) | Always non-null |
| IssueLabel → Team | `IssueLabel` | `Team` | `IssueLabel.team` (object) | Nullable for workspace-level labels |
| IssueLabel → IssueLabel | `IssueLabel` | `IssueLabel` | `IssueLabel.parent` / `IssueLabel.children` | Label group hierarchy |
| Project → Team(s) | `Project` | `Team` | `Project.teams` (connection) | Many-to-many; projects can span teams |
| Team → Team (parent/child) | `Team` | `Team` | `Team.parent` / `Team.children` | Optional hierarchy |

**Identifier stability:**

- **`id` (UUID)**: The only globally stable, permanent identifier for every entity. Use this for all cross-references, FK storage, and deduplication. Never changes across team moves, renames, or any other operation.
- **`identifier` (e.g., `ENG-123`)**: Human-readable but **mutable**. Changes when an issue is moved between teams (the team key prefix changes and the sequential number resets). `Issue.previousIdentifiers` preserves history. Do not use as a stable foreign key.
- **`number`**: Team-scoped sequential number. Not globally unique. Only valid in combination with `team.key` to form the `identifier`.
- **`slugId` (Project)**: The project's URL slug. Unique within the workspace but may change if a project is renamed.
- **`key` (Team)**: The team's identifier prefix (e.g., `"ENG"`). Can be changed by a team admin. Stable for most practical purposes but not guaranteed.

---

## Integration-wide exceptions, gotchas & dynamic fields

1. **GraphQL-only API**: Linear has no REST API. All data access is via a single `POST https://api.linear.app/graphql` endpoint. All pagination is Relay-cursor-based.

2. **Auth header format**: The `Authorization` header uses the raw API key **without** a `Bearer` prefix (`Authorization: <API_KEY>`). OAuth2 tokens use the standard `Authorization: Bearer <TOKEN>`. Using `Bearer` with an API key will fail silently or return an auth error.

3. **Rate limit error format**: Rate limit errors are returned as HTTP `400` with the GraphQL error extension `"code": "RATELIMITED"` — NOT HTTP 429. Callers that check only for HTTP 429 will miss this.

4. **Complexity budget**: Each query is billed against both a per-request complexity cap (10,000 points) and a per-hour bucket (3,000,000 for API keys, 2,000,000 for OAuth). Requesting many nested connections simultaneously will exhaust the per-query cap. Use `first: 20`–`50` on root queries and paginate nested connections separately.

5. **`includeArchived` default is `false`**: Every query field that supports `includeArchived` defaults to excluding archived entities. Archived issues, projects, cycles, labels, and workflow states are invisible unless explicitly requested. This is a major source of incomplete historical data.

6. **`users` query default excludes disabled users**: Pass `includeDisabled: true` to include suspended or deactivated accounts.

7. **Floats for integer-valued fields**: Several fields use `Float` instead of `Int` even though valid values are always integers: `Issue.priority`, `Issue.number`, `Cycle.number`, `Team.cycleStartDay`, etc. Always handle them as numeric (not string) but expect integer-range values.

8. **`TimelessDate` scalar**: The `dueDate`, `startDate`, and `targetDate` fields use the `TimelessDate` scalar type, which is a `YYYY-MM-DD` string **without** any time or timezone component. This is distinct from `DateTime` (ISO-8601 with time).

9. **Connections require sub-queries**: Every `*Connection` field (e.g., `Issue.comments`, `Issue.labels`, `Cycle.issues`) is a Relay connection that requires its own `first`/`after` pagination arguments. The root object query does not inline these as simple arrays.

10. **`issueLabels` vs `labels`**: The root query for label objects is `issueLabels` (not `labels`). The `labels` field exists on `Team`, `Project`, and `Issue` objects but those are connection fields on those objects, not root query fields.

11. **No `updatedAt` filter for `users`, `teams`, `labels`, `workflow_states`**: These four streams have no server-side date filter. The ingestion engine must do a full-refresh on every sync for these streams (fetch all records and compare client-side). Only `issues`, `projects`, `comments`, and `cycles` support `filter:{updatedAt:{gt:cursor}}` for incremental syncs.

12. **Archived issues exclusion by default**: The `issues` query returns only non-archived issues by default. Pass `includeArchived: true` to include all historical issues. This can significantly affect record counts.

13. **[Internal] and [ALPHA] fields**: Many fields are marked `[Internal]` (used only by the Linear application, may be removed or change shape without notice) or `[ALPHA]` (stable API intent but shape may evolve). Both categories should be treated as unstable for production ingestion. Internal fields include: `descriptionState`, `bodyData`, `progressHistory`, `currentProgress`, `activitySummary`, `threadSummary`, `contentState`, `securitySettings`, `facets`, `posts`, `aiPromptProgresses`, etc.

14. **Custom fields / dynamic fields**: Linear does not have a general user-defined custom fields system (unlike Jira). The closest equivalent is the `JSONObject` fields (`activitySummary`, `reactionData`, `progressHistory`, `currentProgress`, `securitySettings`) which have opaque, internally defined shapes that are not publicly documented.

15. **`reactionData` shape**: The `reactionData` field on both `Issue` and `Comment` is a `JSONObject` with an undocumented but consistent shape: `{ "<emoji_name>": { "count": N, "users": [{ "id": "...", "name": "..." }, ...] } }`. This is not guaranteed to remain stable.

16. **External sync (`syncedWith`)**: Issues and Projects synced with external systems (e.g., Jira via Linear's native bi-directional sync) will have `syncedWith` populated with `ExternalEntityInfo` objects pointing to the external entity. This is separate from `integrationSourceType`, which only tracks the creation source.

17. **AI agent fields**: Several fields are related to Linear's AI agent feature (`delegate`, `agentSession`, `agentSessions`, `spawnedAgentSessions`, `isArtificialAgentSessionRoot`, `supportsAgentSessions`, `delegatedIssues`). These are only populated for workspaces using Linear's AI agents and may be expanded in future releases.

18. **`botActor` presence**: Both `Issue` and `Comment` have a `botActor` field. This is set when the entity was created by an external integration acting as a bot (not a Linear user). It is distinct from `creator` and `externalUserCreator`.

19. **Stored payloads are sparse subsets**: Our current ingestion selection sets capture only a small fraction of each type's available fields. The full API schema contains significantly more information than what is stored. The gap is documented per-stream in the "Edge cases & exceptions" sections above.

---

## Sources

- Linear GraphQL API introspection (live): `https://api.linear.app/graphql` — queried via `__type` introspection for `Issue`, `Project`, `Team`, `User`, `Cycle`, `Comment`, `IssueLabel`, `WorkflowState`, `ProjectStatus`, `ActorBot`, `ExternalUser`, `DocumentContent`, `IssueSharedAccess`, `IntegrationService` (enum), `TeamVisibility` (enum), `ProjectUpdateHealthType` (enum), `ProjectStatusType` (enum), `PaginationOrderBy` (enum), `DateResolutionType` (enum), `FrequencyResolutionType` (enum), `Day` (enum)
- Linear Developers documentation root: `https://linear.app/developers`
- Linear rate limiting documentation: `https://linear.app/developers/rate-limiting`
- Linear pagination documentation: `https://linear.app/developers/pagination`
- Linear Apollo Studio schema reference: `https://studio.apollographql.com/public/Linear-API/variant/current/schema/reference`
- Atmos V2 dlt ingestion research (Linear section): `/Users/aryamahadik/Documents/final_ai_brain/DLT_INGESTION_RESEARCH.md` (§4 appendix row for linear)
- Real stored payloads: ArcadeDB `atmos_kg` database, `integration_raw` table, `integration='linear'` (80 issues, 20 projects, 50 comments, 20 cycles, 30 users as of 2026-06-06)
