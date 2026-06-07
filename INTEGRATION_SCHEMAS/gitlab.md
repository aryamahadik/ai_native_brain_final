# GitLab — API Data Schema

> GitLab is a DevOps platform providing source code hosting, CI/CD pipelines, issue tracking, and project management. The REST API is **v4**, base URL `https://gitlab.com/api/v4` (self-hosted: `https://<host>/api/v4`). Authentication accepts a personal access token (`Authorization: Bearer <token>` or `?private_token=<token>`), OAuth 2.0 access tokens, and CI job tokens. The **object model** is project-scoped: nearly every resource (issues, merge requests, commits, pipelines, jobs) is nested under a project identified by its integer `id` or `namespace/project-path` string. Projects live in namespaces (user or group). Releases are keyed by `tag_name` (not an integer id). Users exist globally. Pagination is offset-based by default (`page`/`per_page`, max 100) or keyset-based (`pagination=keyset`). Rate limits apply globally on GitLab.com (details in `X-RateLimit-*` response headers). All timestamps are ISO 8601 with UTC offset unless noted. Our stored payloads (atmos_kg `integration_raw`) cover 5 active streams: **issues** (50), **merge_requests** (40), **commits** (50), **pipelines** (30), **jobs** (30). The streams **projects**, **users**, and **releases** are documented fully below per the official API specification, with a note that they are not currently seeded in our local store.

---

## issues — `GET /projects/:id/issues`

A GitLab Issue is a unit of work within a project — bug reports, feature requests, tasks, incidents, or test cases. Issues are the primary planning and tracking artifact; they carry assignments, milestones, labels, time tracking, and cross-project links. Our stored payloads confirm receipt of: `id`, `iid`, `project_id`, `title`, `description`, `state`, `labels`, `author`, `assignees`, `upvotes`, `created_at`, `updated_at`, `web_url`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Global unique issue ID across all projects | No | — | Primary key for external_id |
| `iid` | integer | Internal (project-scoped) issue number; used in URLs and references | No | — | Stable within project; resets after project move |
| `project_id` | integer | ID of the parent project | No | — | Foreign key to `projects.id` |
| `title` | string | Issue title; displayed as heading | No | max 1,048,576 chars | |
| `description` | string | Issue body in Markdown | Yes | max 1,048,576 chars | null if not set |
| `state` | string | Lifecycle state | No | `opened`, `closed` | Use `state=all` in query or closed issues may be omitted |
| `issue_type` | string | Distinguishes different issue kinds | No | `issue`, `incident`, `test_case`, `task` | Determines available sub-fields |
| `severity` | string | Severity level (incidents mainly) | No | `UNKNOWN`, `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` | Typically `UNKNOWN` for non-incidents |
| `created_at` | datetime | ISO 8601 timestamp of creation | No | ISO 8601 with offset | |
| `updated_at` | datetime | ISO 8601 timestamp of last update | No | ISO 8601 with offset | Incremental cursor field |
| `closed_at` | datetime | Timestamp when state changed to closed | Yes | ISO 8601 with offset | null if still open |
| `due_date` | string | Optional deadline date | Yes | `YYYY-MM-DD` | null if not set |
| `start_date` | string | Optional start date (GitLab 19.1+) | Yes | `YYYY-MM-DD` | null if not set |
| `confidential` | boolean | If true, visible only to project members | No | — | |
| `discussion_locked` | boolean | Restricts comments to project members | No | — | |
| `upvotes` | integer | Count of +1 emoji reactions | No | — | Our stored payloads confirm this field present |
| `downvotes` | integer | Count of -1 emoji reactions | No | — | |
| `user_notes_count` | integer | Total number of comments on the issue | No | — | |
| `merge_requests_count` | integer | Count of linked merge requests | No | — | |
| `subscribed` | boolean | Whether the authenticated user is subscribed | No | — | Varies by requesting user |
| `web_url` | string | Full browser URL to the issue | No | URL | Stored in payloads; format: `https://gitlab.com/<ns>/<proj>/-/issues/<iid>` |
| `author` | object | User who created the issue | No | — | See `### issues.author (object)` |
| `assignee` | object | Single assignee (deprecated) | Yes | — | Use `assignees` instead; may be null |
| `assignees` | array of objects | All assigned users | No | — | Empty array if unassigned; see `### issues.assignees[*] (object)` |
| `closed_by` | object | User who closed the issue | Yes | — | null if open; see user object shape |
| `milestone` | object | Linked milestone | Yes | — | null if not set; see `### issues.milestone (object)` |
| `labels` | array of strings | Label names applied to this issue | No | — | Stored in our payloads; e.g. `["cart","regression"]`. With `with_labels_details=true` becomes array of objects |
| `time_stats` | object | Time tracking data | No | — | See `### issues.time_stats (object)` |
| `task_completion_status` | object | Task list completion counters | No | — | See `### issues.task_completion_status (object)` |
| `has_tasks` | boolean | Whether the description contains checkboxes | No | — | |
| `task_status` | string | Human-readable task completion summary | Yes | e.g. `"10 of 15 tasks completed"` | null if no tasks |
| `references` | object | Multiple reference format strings | No | — | See `### issues.references (object)` |
| `_links` | object | API endpoint URLs for related resources | No | — | See `### issues._links (object)` |
| `type` | string | Always the literal string `"ISSUE"` | No | `ISSUE` | Redundant with `issue_type` |
| `moved_to_id` | integer | If issue was moved, the new issue's global id | Yes | — | null unless moved |
| `imported` | boolean | Whether the issue was imported from an external system | No | — | |
| `imported_from` | string | Source system of import | No | `none`, `bitbucket`, etc. | `none` for natively-created issues |
| `service_desk_reply_to` | string | Reply-to email address if issue came via Service Desk | Yes | email | null for normal issues |
| `blocking_issues_count` | integer | Number of issues this one is blocking | Yes | — | Premium/Ultimate; null on Free |
| `health_status` | string | Health indicator set by team | Yes | `on_track`, `at_risk`, `needs_attention` | **Premium/Ultimate only**; null on Free |
| `epic_iid` | integer | Deprecated epic internal ID | Yes | — | Deprecated; use `epic.iid` |
| `epic` | object | Associated epic | Yes | — | **Premium/Ultimate only**; see `### issues.epic (object)` |
| `iteration` | object | Associated iteration | Yes | — | **Premium/Ultimate only**; see `### issues.iteration (object)` |
| `weight` | integer | Story-point weight | Yes | integer >= 0 | **Premium/Ultimate only**; null on Free |

### issues.author (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | User's global ID | No | |
| `name` | string | Display name | No | Our stored payloads only include `name` (subset) |
| `username` | string | Login handle | No | |
| `state` | string | Account state | No | `active`, `blocked`, `deactivated` |
| `avatar_url` | string | URL to avatar image | Yes | null if not set |
| `web_url` | string | URL to user's profile | No | |

### issues.assignees[*] (object)

Same shape as `author` above: `id`, `name`, `username`, `state`, `avatar_url`, `web_url`. Our payloads store only `name` (stripped down).

### issues.milestone (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Global milestone ID | No | |
| `iid` | integer | Project-scoped milestone number | No | |
| `project_id` | integer | Parent project ID | No | |
| `title` | string | Milestone name | No | |
| `description` | string | Milestone body | Yes | |
| `state` | string | Milestone state | No | `active`, `closed` |
| `due_date` | string | Due date | Yes | `YYYY-MM-DD` |
| `start_date` | string | Start date | Yes | `YYYY-MM-DD` |
| `created_at` | datetime | Creation timestamp | No | ISO 8601 |
| `updated_at` | datetime | Last update timestamp | No | ISO 8601 |
| `closed_at` | datetime | Closure timestamp | Yes | ISO 8601 |
| `web_url` | string | Browser URL to milestone | No | |

### issues.time_stats (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `time_estimate` | integer | Estimated time in seconds | No | 0 if not set |
| `total_time_spent` | integer | Total logged time in seconds | No | 0 if not set |
| `human_time_estimate` | string | Human-readable estimate e.g. `"3h 30m"` | Yes | null if not set |
| `human_total_time_spent` | string | Human-readable total logged e.g. `"1h"` | Yes | null if not set |

### issues.task_completion_status (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `count` | integer | Total task checkbox count | No | 0 if no tasks |
| `completed_count` | integer | Checked checkboxes count | No | 0 if no tasks |

### issues.references (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `short` | string | Short reference e.g. `"#6"` | No | |
| `relative` | string | Project-relative reference | No | |
| `full` | string | Fully-qualified reference e.g. `"my-group/my-project#6"` | No | |

### issues._links (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `self` | string | API URL for this issue | No | |
| `notes` | string | API URL for comments | No | |
| `award_emoji` | string | API URL for emoji reactions | No | |
| `project` | string | API URL for parent project | No | |
| `closed_as_duplicate_of` | string | API URL of the issue this was closed as duplicate of | Yes | null unless closed-as-duplicate |

### issues.epic (object) — Premium/Ultimate only

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Epic global ID | Yes | |
| `iid` | integer | Epic project-scoped ID | Yes | |
| `title` | string | Epic title | Yes | |
| `url` | string | Epic URL path | Yes | |
| `group_id` | integer | Group that owns the epic | Yes | |

### issues.iteration (object) — Premium/Ultimate only

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Iteration global ID | Yes | |
| `iid` | integer | Iteration group-scoped ID | Yes | |
| `sequence` | integer | Sequence number within iteration cadence | Yes | |
| `group_id` | integer | Group that owns the iteration | Yes | |
| `title` | string | Iteration title | Yes | |
| `description` | string | Iteration description | Yes | |
| `state` | integer | State code | Yes | 1=upcoming, 2=started, 3=closed |
| `created_at` | datetime | Creation timestamp | Yes | ISO 8601 |
| `updated_at` | datetime | Update timestamp | Yes | ISO 8601 |
| `start_date` | string | Start date | Yes | `YYYY-MM-DD` |
| `due_date` | string | Due date | Yes | `YYYY-MM-DD` |
| `web_url` | string | Iteration page URL | Yes | |

### issues — label_details (object, when `with_labels_details=true`)

When the request includes `with_labels_details=true`, `labels` becomes an array of objects:

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Label ID | No | |
| `name` | string | Label name | No | |
| `color` | string | Background hex color | No | e.g. `"#428BCA"` |
| `description` | string | Label description | Yes | |
| `description_html` | string | HTML-rendered description | Yes | |
| `text_color` | string | Foreground text hex color | No | |
| `archived` | boolean | Whether label is archived | No | |

**Edge cases & exceptions (issues):**
- `state=all` is required in query to receive both open and closed issues; omitting it returns only `opened` by default, silently dropping all closed issues.
- `iid` is stable within a project but changes if an issue is moved to another project. The global `id` is stable.
- `assignee` (singular) is deprecated; always use `assignees` array (may be empty).
- `epic`, `iteration`, `weight`, `health_status`, `blocking_issues_count` are absent on GitLab Free tier — these fields simply do not appear in the response object.
- `epic_iid` at top-level is deprecated; use `epic.iid`.
- Confidential issues are invisible to non-members; API returns 404 (not 403) for confidential issues to non-members.
- Issues of `issue_type=incident` expose `severity`; for regular issues it is always `"UNKNOWN"`.
- `moved_to_id` is only present when the issue was explicitly moved with the "Move issue" action.
- Default pagination returns 20 items; use `per_page=100` for bulk fetches. Keyset pagination available with `pagination=keyset&order_by=id&sort=asc`.
- `subscribed` reflects the auth token's user subscription status — not a stable data field.
- Our stored payloads are a strict subset: `id`, `iid`, `project_id`, `title`, `description`, `state`, `labels` (string array), `author.name` only, `assignees[*].name` only, `upvotes`, `created_at`, `updated_at`, `web_url`. Many fields present in the API response (e.g. `time_stats`, `references`, `_links`, `task_completion_status`) are not stored.

**Source:** https://docs.gitlab.com/ee/api/issues.html

---

## merge_requests — `GET /projects/:id/merge_requests`

A GitLab Merge Request (MR) is a request to merge a source branch into a target branch. It tracks the full code-review lifecycle: diff, pipelines, approvals, assignees, reviewers, merge status, and deployment tracking. Our stored payloads confirm: `id`, `iid`, `project_id`, `title`, `description`, `state`, `source_branch`, `target_branch`, `labels`, `author`, `merged_at`, `created_at`, `updated_at`, `web_url`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Global MR ID across all projects | No | — | Primary key for external_id |
| `iid` | integer | Project-scoped internal MR number | No | — | Used in URLs and references |
| `project_id` | integer | ID of the target project | No | — | Always equals `target_project_id` |
| `title` | string | MR title | No | max 125 chars per API | |
| `title_html` | string | HTML-rendered title | Yes | HTML | Only when `render_html=true` query param present |
| `description` | string | MR description in Markdown | Yes | — | null if not set |
| `description_html` | string | HTML-rendered description | Yes | HTML | Only when `render_html=true` |
| `state` | string | Lifecycle state | No | `opened`, `closed`, `merged`, `locked` | `locked` means discussion locked while open |
| `created_at` | datetime | Creation timestamp | No | ISO 8601 | |
| `updated_at` | datetime | Last modification timestamp | No | ISO 8601 | Incremental cursor field |
| `closed_at` | datetime | Timestamp when closed | Yes | ISO 8601 | null unless state is `closed` |
| `merged_at` | datetime | Timestamp when merged | Yes | ISO 8601 | null unless state is `merged`; confirmed in our payloads |
| `prepared_at` | datetime | Timestamp when diff preparation completed | Yes | ISO 8601 | Populates async after creation |
| `source_branch` | string | Branch with the changes | No | — | Stored in our payloads |
| `target_branch` | string | Branch to merge into | No | — | Stored in our payloads |
| `source_project_id` | integer | Project owning the source branch | No | — | Differs from target for fork MRs |
| `target_project_id` | integer | Project owning the target branch | No | — | Always equals `project_id` |
| `sha` | string | HEAD commit SHA of source branch | No | 40-char hex | Latest commit at time of fetch |
| `merge_commit_sha` | string | SHA of the merge commit | Yes | 40-char hex | null until merged |
| `squash_commit_sha` | string | SHA of squash merge commit | Yes | 40-char hex | null unless squash-merged |
| `author` | object | User who created the MR | No | — | See `### merge_requests.author (object)` |
| `assignees` | array of objects | Currently assigned users | No | — | Empty array if none |
| `assignee` | object | First assignee (deprecated) | Yes | — | Use `assignees`; may be null |
| `reviewers` | array of objects | Requested reviewers | No | — | Empty array if none |
| `merge_user` | object | User who triggered the merge | Yes | — | null if not merged; replaces `merged_by` |
| `merged_by` | object | Deprecated; user who merged | Yes | — | Use `merge_user` |
| `closed_by` | object | User who closed (without merging) | Yes | — | null unless state is `closed` |
| `labels` | array | Applied label names (strings) or label objects | No | — | Stored in our payloads; use `with_labels_details=true` for objects |
| `milestone` | object | Linked milestone | Yes | — | null if not set; see `### merge_requests.milestone (object)` |
| `draft` | boolean | Draft/WIP status | No | — | Preferred over deprecated `work_in_progress` |
| `work_in_progress` | boolean | WIP status (deprecated) | No | — | Use `draft` instead |
| `merge_status` | string | Simplified merge readiness (deprecated) | No | `can_be_merged`, `cannot_be_merged`, `unchecked`, `checking` | Use `detailed_merge_status` |
| `detailed_merge_status` | string | Full merge eligibility status | No | See enum below | See full enum in `### merge_requests — detailed_merge_status enum` |
| `has_conflicts` | boolean | True when git conflicts exist | No | — | True only when status is `conflict` |
| `merge_when_pipeline_succeeds` | boolean | Auto-merge flag | No | — | Set when user enables auto-merge |
| `merge_error` | string | Reason last merge attempt failed | Yes | — | null if no error |
| `merge_after` | datetime | Earliest allowed merge time | Yes | ISO 8601 | null unless scheduled |
| `squash` | boolean | Whether squash commits is requested | No | — | May be overridden by project settings |
| `squash_on_merge` | boolean | Actual squash behavior after project-setting override | No | — | Use this for true behavior |
| `should_remove_source_branch` | boolean | User preference for post-merge branch deletion | Yes | — | null if not set by user |
| `force_remove_source_branch` | boolean | Project-enforced source branch deletion | No | — | |
| `allow_collaboration` | boolean | Whether fork contributor can push to source branch | No | — | Fork MRs only |
| `allow_maintainer_to_push` | boolean | Deprecated fork push permission | No | — | Use `allow_collaboration` |
| `diff_refs` | object | SHA references for diff computation | Yes | — | Populates asynchronously; see `### merge_requests.diff_refs (object)` |
| `head_pipeline` | object | Current CI pipeline for the MR head | Yes | — | null if no pipeline; see `### merge_requests.head_pipeline (object)` |
| `pipeline` | object | Deprecated alias for head_pipeline | Yes | — | Use `head_pipeline` |
| `changes_count` | string | Number of changed files | Yes | string integer or `"1000+"` | Capped at `"1000+"` when exceeding 1000 |
| `upvotes` | integer | Count of thumbs-up reactions | No | — | |
| `downvotes` | integer | Count of thumbs-down reactions | No | — | |
| `user_notes_count` | integer | Number of user comments | No | — | |
| `discussion_locked` | boolean | Whether discussion is restricted to members | Yes | — | |
| `blocking_discussions_resolved` | boolean | Whether all blocking discussions are resolved | No | — | |
| `reference` | string | Short MR reference (deprecated) | No | e.g. `"!123"` | Use `references.short` |
| `references` | object | All reference formats | No | — | See `### merge_requests.references (object)` |
| `web_url` | string | Browser URL to the MR | No | URL | Stored in our payloads |
| `time_stats` | object | Time tracking data | No | — | See `### merge_requests.time_stats (object)` |
| `task_completion_status` | object | Task checkbox completion | No | — | See `### merge_requests.task_completion_status (object)` |
| `approvals_before_merge` | integer | Required approvals count (deprecated) | Yes | — | Use MR Approvals API; deprecated since 16.0 |
| `latest_build_started_at` | datetime | When most recent build started | Yes | ISO 8601 | |
| `latest_build_finished_at` | datetime | When most recent build finished | Yes | ISO 8601 | |
| `first_deployed_to_production_at` | datetime | First production deployment time | Yes | ISO 8601 | |
| `diverged_commits_count` | integer | How many commits source branch is ahead of target | Yes | — | Only when `include_diverged_commits_count=true` query param |
| `rebase_in_progress` | boolean | Whether a rebase is currently running | Yes | — | Only when `include_rebase_in_progress=true` query param |
| `first_contribution` | boolean | Whether this is author's first contribution to project | No | — | |
| `subscribed` | boolean | Whether authenticated user is subscribed | No | — | Auth-token-dependent |
| `user` | object | Current user's permissions on this MR | No | — | See `### merge_requests.user (object)` |
| `imported` | boolean | Whether MR was imported | No | — | |
| `imported_from` | string | Source of import | No | e.g. `"Bitbucket"` | `none` for native |

### merge_requests — detailed_merge_status enum

| Value | Meaning |
|---|---|
| `approvals_syncing` | Approvals are synchronizing |
| `checking` | Git is testing if the MR can be merged |
| `ci_must_pass` | Pipeline must succeed before merging |
| `ci_still_running` | Pipeline currently running |
| `commits_status` | Branch/commit validation in progress |
| `conflict` | Merge conflicts exist |
| `discussions_not_resolved` | Unresolved blocking discussions |
| `draft_status` | Draft MR cannot be merged |
| `jira_association_missing` | Required Jira issue link missing |
| `mergeable` | Ready to merge |
| `merge_request_blocked` | Blocked by another MR |
| `merge_time` | Scheduled merge time restriction active |
| `need_rebase` | MR requires rebase |
| `not_approved` | Awaiting required approvals |
| `not_open` | MR must be open to merge |
| `preparing` | Diff preparation in progress |
| `requested_changes` | Reviewer(s) requested changes |
| `security_policy_pipeline_check` | Security policy pipelines must pass |
| `security_policy_violations` | Security policy violations exist |
| `status_checks_must_pass` | Required status checks pending |
| `unchecked` | Not yet validated |
| `locked_paths` | Locked paths block merge |
| `locked_lfs_files` | Locked LFS files block merge |
| `title_regex` | Title fails required regex |

### merge_requests.author (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | User global ID | No | |
| `name` | string | Display name | No | Stored in our payloads |
| `username` | string | Login handle | No | |
| `state` | string | Account state | No | `active`, `blocked`, `deactivated` |
| `avatar_url` | string | Avatar image URL | Yes | |
| `public_email` | string | Publicly visible email | Yes | If configured by user |
| `locked` | boolean | Whether account is locked | No | |
| `web_url` | string | Profile page URL | No | |

### merge_requests.assignees[*] / reviewers[*] / merge_user / closed_by (object)

Same shape as `author` above: `id`, `name`, `username`, `state`, `avatar_url`, `public_email`, `locked`, `web_url`.

### merge_requests.milestone (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Global milestone ID | No | |
| `iid` | integer | Project-scoped ID | No | |
| `project_id` | integer | Parent project ID | Yes | null for group milestones |
| `group_id` | integer | Parent group ID | Yes | null for project milestones |
| `title` | string | Milestone name | No | |
| `description` | string | Milestone body | Yes | |
| `state` | string | Milestone state | No | `active`, `closed` |
| `created_at` | datetime | Creation timestamp | No | ISO 8601 |
| `updated_at` | datetime | Update timestamp | No | ISO 8601 |
| `due_date` | date | Target date | Yes | `YYYY-MM-DD` |
| `start_date` | date | Start date | Yes | `YYYY-MM-DD` |
| `expired` | boolean | True if past `due_date` | No | |
| `web_url` | string | Milestone page URL | No | |

### merge_requests.diff_refs (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `base_sha` | string | Merge-base commit SHA | No | Divergence point between source and target |
| `head_sha` | string | HEAD SHA of source branch | No | Latest source commit |
| `start_sha` | string | Target branch start SHA | No | Usually equals `base_sha` |

### merge_requests.head_pipeline (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Pipeline global ID | No | |
| `iid` | integer | Project-scoped pipeline ID | No | |
| `project_id` | integer | Owning project ID | No | |
| `sha` | string | Commit SHA that triggered pipeline | No | |
| `ref` | string | Git ref name | No | Branch or tag |
| `status` | string | Pipeline status | No | `created`, `pending`, `running`, `success`, `failed`, `canceled`, `skipped`, `manual`, `scheduled` |
| `source` | string | What triggered the pipeline | No | See full pipeline source enum |
| `created_at` | datetime | Creation timestamp | No | ISO 8601 |
| `updated_at` | datetime | Update timestamp | No | ISO 8601 |
| `started_at` | datetime | Start timestamp | Yes | ISO 8601 |
| `finished_at` | datetime | Completion timestamp | Yes | ISO 8601 |
| `committed_at` | datetime | Commit timestamp | Yes | ISO 8601 |
| `duration` | integer | Execution seconds | Yes | |
| `queued_duration` | integer | Queue seconds | Yes | |
| `coverage` | number | Test coverage percentage | Yes | e.g. `98.29` |
| `before_sha` | string | Pre-pipeline commit SHA | No | |
| `tag` | boolean | True if running on a tag | No | |
| `yaml_errors` | string | YAML config errors | Yes | null if valid |
| `web_url` | string | Pipeline page URL | No | |
| `user` | object | User who triggered the pipeline | No | See user sub-object |
| `detailed_status` | object | Rich status information | Yes | See `### merge_requests.head_pipeline.detailed_status (object)` |

### merge_requests.head_pipeline.user (object)

Same user shape: `id`, `name`, `username`, `state`, `avatar_url`, `public_email`, `locked`, `web_url`.

### merge_requests.head_pipeline.detailed_status (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `icon` | string | Status icon identifier e.g. `"status_failed"` | No | |
| `text` | string | Short status text e.g. `"failed"` | No | |
| `label` | string | Display label e.g. `"failed"` | No | |
| `group` | string | Status group e.g. `"success"` | No | |
| `tooltip` | string | Hover tooltip text | No | |
| `has_details` | boolean | Whether a detailed view is available | No | |
| `details_path` | string | Path to details page | Yes | |
| `favicon` | string | Status favicon URL | Yes | |
| `illustration` | object | Illustration asset details | Yes | Contains `image`, `size`, `title`, `content` |
| `action` | object | Actionable button (e.g. cancel) | Yes | Contains `button_title`, `icon`, `title`, `path`, `method`, `confirmation_message` |

### merge_requests.references (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `short` | string | e.g. `"!123"` | No |
| `relative` | string | Project-relative e.g. `"!123"` | No |
| `full` | string | Fully-qualified e.g. `"group/project!123"` | No |

### merge_requests.time_stats (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `time_estimate` | integer | Estimated seconds | No | 0 if unset |
| `total_time_spent` | integer | Total logged seconds | No | 0 if unset |
| `human_time_estimate` | string | Human-readable estimate | Yes | null if unset |
| `human_total_time_spent` | string | Human-readable total | Yes | null if unset |

### merge_requests.task_completion_status (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `count` | integer | Total task items | No |
| `completed_count` | integer | Completed task items | No |

### merge_requests.user (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `can_merge` | boolean | Whether the authenticated user can merge this MR | No |

**Edge cases & exceptions (merge_requests):**
- `state=all` required to capture both open and closed MRs; default is `opened` only.
- `merged_at` is present in our payloads as either a timestamp string or `null`; never omitted.
- Fork MRs have `source_project_id != target_project_id`; the source project may be deleted (its MR still exists).
- `diff_refs` and `head_pipeline` populate asynchronously after MR creation; may be null briefly.
- `changes_count` is a string (not integer) and is capped at `"1000+"` for large diffs.
- `work_in_progress` is deprecated — use `draft`. Both fields are present simultaneously.
- `merged_by` is deprecated — use `merge_user`. Both may appear.
- `approvals_before_merge` is deprecated since 16.0 — use the dedicated MR Approvals API.
- `diverged_commits_count` and `rebase_in_progress` only appear when specifically requested via query params.
- `allow_collaboration` / `allow_maintainer_to_push` only meaningful for fork MRs.
- Our stored payloads are a subset: missing `diff_refs`, `head_pipeline`, `time_stats`, `references`, `detailed_merge_status`, etc.

**Source:** https://docs.gitlab.com/ee/api/merge_requests.html

---

## projects — `GET /projects` / `GET /projects/:id`

A GitLab Project is the top-level container for a repository, issues, MRs, pipelines, and all other resources. The list endpoint returns abbreviated project objects; `GET /projects/:id` returns the full object. **Not currently seeded in our `integration_raw` store** — documented here for completeness.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Global project ID | No | — | Primary key; stable |
| `description` | string | Project description | Yes | — | null if not set |
| `description_html` | string | HTML-rendered description | Yes | — | Single-project endpoint only |
| `name` | string | Project name | No | — | |
| `name_with_namespace` | string | e.g. `"Group / Project"` | No | — | |
| `path` | string | URL path slug | No | — | |
| `path_with_namespace` | string | e.g. `"group/project"` | No | — | Used as alternative to `id` in API calls |
| `created_at` | datetime | Project creation timestamp | No | ISO 8601 | |
| `updated_at` | datetime | Last update timestamp | No | ISO 8601 | |
| `last_activity_at` | datetime | Last repo/issue/etc. activity | Yes | ISO 8601 | Updates at most once per hour |
| `default_branch` | string | Default Git branch name | Yes | — | null for empty repos |
| `topics` | array of strings | Project topic tags | Yes | — | Replaces deprecated `tag_list` |
| `tag_list` | array of strings | Deprecated; use `topics` | Yes | — | Still returned for compatibility |
| `ssh_url_to_repo` | string | SSH clone URL | Yes | — | |
| `http_url_to_repo` | string | HTTPS clone URL | Yes | — | |
| `web_url` | string | Browser URL | Yes | — | |
| `readme_url` | string | URL to README file | Yes | — | null if no README |
| `forks_count` | integer | Number of forks | Yes | — | |
| `avatar_url` | string | Project avatar URL | Yes | — | null if not set |
| `star_count` | integer | Star count | Yes | — | |
| `visibility` | string | Access level | Yes | `private`, `internal`, `public` | |
| `empty_repo` | boolean | Whether repository has no commits | Yes | — | |
| `archived` | boolean | Archived/read-only status | Yes | — | |
| `creator_id` | integer | User ID of project creator | Yes | — | |
| `open_issues_count` | integer | Current open issues count | Yes | — | |
| `namespace` | object | Owning namespace | No | — | See `### projects.namespace (object)` |
| `owner` | object | Project owner (personal projects) | Yes | — | null for group-owned projects; see `### projects.owner (object)` |
| `container_registry_image_prefix` | string | Container registry path prefix | Yes | — | |
| `repository_storage` | string | Storage shard name | Yes | — | Admin/owner only |
| `repository_object_format` | string | Object format | Yes | `sha1`, `sha256` | |
| `issues_access_level` | string | Issues feature access | Yes | `disabled`, `private`, `enabled` | |
| `repository_access_level` | string | Repository access | Yes | `disabled`, `private`, `enabled` | |
| `merge_requests_access_level` | string | MR feature access | Yes | `disabled`, `private`, `enabled` | |
| `forking_access_level` | string | Fork feature access | Yes | `disabled`, `private`, `enabled` | |
| `wiki_access_level` | string | Wiki access | Yes | `disabled`, `private`, `enabled` | |
| `builds_access_level` | string | CI/CD builds access | Yes | `disabled`, `private`, `enabled` | |
| `snippets_access_level` | string | Snippets access | Yes | `disabled`, `private`, `enabled` | |
| `pages_access_level` | string | Pages access | Yes | `disabled`, `private`, `enabled`, `public` | |
| `analytics_access_level` | string | Analytics access | Yes | `disabled`, `private`, `enabled` | |
| `container_registry_access_level` | string | Container registry access | Yes | `disabled`, `private`, `enabled` | |
| `security_and_compliance_access_level` | string | Security features access | Yes | `disabled`, `private`, `enabled` | |
| `releases_access_level` | string | Releases access | Yes | `disabled`, `private`, `enabled` | |
| `environments_access_level` | string | Environments access | Yes | `disabled`, `private`, `enabled` | |
| `feature_flags_access_level` | string | Feature flags access | Yes | `disabled`, `private`, `enabled` | |
| `infrastructure_access_level` | string | Infrastructure access | Yes | `disabled`, `private`, `enabled` | |
| `monitor_access_level` | string | Monitor/Ops access | Yes | `disabled`, `private`, `enabled` | |
| `model_experiments_access_level` | string | ML experiment access | Yes | `disabled`, `private`, `enabled` | |
| `model_registry_access_level` | string | ML model registry access | Yes | `disabled`, `private`, `enabled` | |
| `package_registry_access_level` | string | Package registry access | Yes | `disabled`, `private`, `enabled` | |
| `requirements_access_level` | string | Requirements access | Yes | `disabled`, `private`, `enabled` | |
| `issues_enabled` | boolean | Deprecated; use `issues_access_level` | Yes | — | |
| `merge_requests_enabled` | boolean | Deprecated | Yes | — | |
| `wiki_enabled` | boolean | Deprecated | Yes | — | |
| `jobs_enabled` | boolean | Deprecated | Yes | — | |
| `snippets_enabled` | boolean | Deprecated | Yes | — | |
| `container_registry_enabled` | boolean | Deprecated | Yes | — | |
| `packages_enabled` | boolean | Deprecated since 17.10 | Yes | — | |
| `emails_enabled` | boolean | Email notifications enabled | Yes | — | |
| `emails_disabled` | boolean | Deprecated; use `emails_enabled` | Yes | — | |
| `show_diff_preview_in_email` | boolean | Show diff preview in notifications | Yes | — | |
| `only_allow_merge_if_pipeline_succeeds` | boolean | Require passing pipeline to merge | Yes | — | |
| `allow_merge_on_skipped_pipeline` | boolean | Allow merge with skipped pipeline | Yes | — | |
| `only_allow_merge_if_all_discussions_are_resolved` | boolean | Require resolved discussions to merge | Yes | — | |
| `only_allow_merge_if_all_status_checks_passed` | boolean | Require all status checks | Yes | — | **Ultimate only** |
| `remove_source_branch_after_merge` | boolean | Auto-delete source branch post-merge | Yes | — | |
| `merge_method` | string | Merge strategy | Yes | `merge`, `rebase_merge`, `ff` | |
| `merge_request_title_regex` | string | Validation regex for MR titles | Yes | — | |
| `merge_request_title_regex_description` | string | Human description of regex | Yes | — | |
| `squash_option` | string | Squash behavior setting | Yes | — | |
| `resolve_outdated_diff_discussions` | boolean | Auto-resolve outdated diff discussions | Yes | — | |
| `merge_commit_template` | string | Merge commit message template | Yes | — | |
| `squash_commit_template` | string | Squash commit message template | Yes | — | |
| `mr_default_title_template` | string | Default MR title template | Yes | — | GitLab 18.11+ |
| `ci_config_path` | string | Path to CI config file | Yes | — | default is `.gitlab-ci.yml` |
| `ci_default_git_depth` | integer | Default shallow clone depth | Yes | — | Admin/owner only |
| `ci_forward_deployment_enabled` | boolean | Forward deployment enabled | Yes | — | Admin/owner only |
| `ci_forward_deployment_rollback_allowed` | boolean | Rollback allowed | Yes | — | |
| `ci_job_token_scope_enabled` | boolean | Job token scope enforcement | Yes | — | Admin/owner only |
| `ci_separated_caches` | boolean | Branch-separated CI caches | Yes | — | |
| `ci_allow_fork_pipelines_to_run_in_parent_project` | boolean | Fork pipeline behavior | Yes | — | |
| `ci_id_token_sub_claim_components` | array of strings | ID token subject components | Yes | — | |
| `ci_delete_pipelines_in_seconds` | integer | Pipeline retention seconds | Yes | — | |
| `ci_restrict_pipeline_cancellation_role` | string | Min role to cancel pipelines | Yes | — | |
| `ci_pipeline_variables_minimum_override_role` | string | Min role to override variables | Yes | — | |
| `ci_push_repository_for_job_token_allowed` | boolean | Job token repo push access | Yes | — | |
| `auto_cancel_pending_pipelines` | string | Auto-cancel setting | Yes | — | Admin/owner only |
| `auto_devops_enabled` | boolean | Auto DevOps enabled | Yes | — | |
| `auto_devops_deploy_strategy` | string | Deployment strategy | Yes | — | Admin/owner only |
| `build_timeout` | integer | Job timeout in seconds | Yes | — | Admin/owner only |
| `build_git_strategy` | string | Clone strategy | Yes | `fetch`, `clone` | Admin/owner only |
| `keep_latest_artifact` | boolean | Preserve latest artifact | Yes | — | Admin/owner only |
| `shared_runners_enabled` | boolean | Shared runners active | Yes | — | |
| `group_runners_enabled` | boolean | Group runners active | Yes | — | |
| `runners_token` | string | Runner registration token | Yes | — | **Admin/owner only** |
| `runner_token_expiration_interval` | integer | Token expiration interval seconds | Yes | — | Admin/owner only |
| `public_jobs` | boolean | Job logs publicly accessible | Yes | — | |
| `max_artifacts_size` | integer | Max artifact size in MB | Yes | — | |
| `lfs_enabled` | boolean | Git LFS enabled | Yes | — | |
| `import_url` | string | Source URL for import | Yes | — | |
| `import_type` | string | Import mechanism | Yes | — | |
| `import_status` | string | Import completion status | Yes | `none`, `scheduled`, `started`, `finished`, `failed` | |
| `import_error` | string | Import error message | Yes | — | null if no error |
| `mirror` | boolean | Project is a repository mirror | Yes | — | |
| `mirror_user_id` | integer | User who configured mirroring | Yes | — | |
| `mirror_trigger_builds` | boolean | Mirror updates trigger CI | Yes | — | |
| `only_mirror_protected_branches` | boolean | Mirror only protected branches | Yes | — | |
| `mirror_overwrites_diverged_branches` | boolean | Mirror overwrites local divergence | Yes | — | |
| `marked_for_deletion_at` | date | Deprecated deletion date | Yes | `YYYY-MM-DD` | Use `marked_for_deletion_on` |
| `marked_for_deletion_on` | date | Scheduled deletion date | Yes | `YYYY-MM-DD` | |
| `can_create_merge_request_in` | boolean | Current user can create MRs | Yes | — | |
| `request_access_enabled` | boolean | Users can request access | Yes | — | |
| `external_authorization_classification_label` | string | External auth label | Yes | — | |
| `secret_push_protection_enabled` | boolean | Secret push protection active | Yes | — | |
| `pre_receive_secret_detection_enabled` | boolean | Pre-receive secret detection | Yes | — | |
| `security_and_compliance_enabled` | boolean | Security features enabled | Yes | — | |
| `requirements_enabled` | boolean | Requirements management on | Yes | — | |
| `compliance_frameworks` | array of strings | Applied compliance frameworks | Yes | — | |
| `service_desk_enabled` | boolean | Service Desk enabled | Yes | — | |
| `service_desk_address` | string | Service Desk email address | Yes | — | null if disabled |
| `issue_branch_template` | string | Issue branch name template | Yes | — | |
| `issues_template` | string | Default issue description template | Yes | — | **Premium/Ultimate** |
| `merge_requests_template` | string | Default MR description template | Yes | — | **Premium/Ultimate** |
| `suggestion_commit_message` | string | Suggestion commit message template | Yes | — | |
| `enforce_auth_checks_on_uploads` | boolean | Auth required for file uploads | Yes | — | |
| `warn_about_potentially_unwanted_characters` | boolean | Unicode character warnings | Yes | — | |
| `autoclose_referenced_issues` | boolean | Auto-close issues when MR merges | Yes | — | |
| `printing_merge_request_link_enabled` | boolean | Print MR link post-push | Yes | — | |
| `resource_group_default_process_mode` | string | Resource group processing mode | Yes | — | |
| `restrict_user_defined_variables` | boolean | Restrict user-defined CI variables | Yes | — | Admin/owner only |
| `merge_pipelines_enabled` | boolean | Merged result pipelines enabled | Yes | — | |
| `merge_trains_enabled` | boolean | Merge trains enabled | Yes | — | |
| `merge_trains_skip_train_allowed` | boolean | Skip-train allowed | Yes | — | |
| `max_pipelines_per_merge_train` | integer | Max parallel pipelines in train | Yes | — | |
| `approvals_before_merge` | integer | Required approvals (deprecated 16.0) | Yes | — | |
| `_links` | object | API URLs for project resources | No | — | See `### projects._links (object)` |
| `namespace` | object | Owning namespace | No | — | See `### projects.namespace (object)` |
| `owner` | object | Project owner | Yes | — | See `### projects.owner (object)` |
| `container_expiration_policy` | object | Container image expiration policy | Yes | — | See `### projects.container_expiration_policy (object)` |
| `statistics` | object | Storage statistics | Yes | — | Only with `statistics=true` param; see `### projects.statistics (object)` |
| `permissions` | object | Current user's access levels | Yes | — | See `### projects.permissions (object)` |
| `shared_with_groups` | array of objects | Groups this project is shared with | Yes | — | See `### projects.shared_with_groups[*] (object)` |
| `license` | object | Repository license | Yes | — | Only with `license=true`; see `### projects.license (object)` |
| `forked_from_project` | object | Parent project if this is a fork | Yes | — | Partial project object; may require auth |
| `mr_default_target_self` | boolean | Fork's MRs target itself by default | Yes | — | Only for fork projects |

### projects.namespace (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Namespace ID | No |
| `name` | string | Namespace display name | No |
| `path` | string | Namespace URL path | No |
| `kind` | string | Namespace type | No — `user`, `group` |
| `full_path` | string | Full namespace path | No |
| `parent_id` | integer | Parent namespace ID | Yes |
| `avatar_url` | string | Namespace avatar URL | Yes |
| `web_url` | string | Namespace browser URL | Yes |

### projects.owner (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Owner user ID | No |
| `username` | string | Owner username | No |
| `name` | string | Owner display name | No |
| `state` | string | Account state | No |
| `locked` | boolean | Account locked | No |
| `public_email` | string | Public email | Yes |
| `avatar_url` | string | Avatar URL | Yes |
| `web_url` | string | Profile URL | Yes |
| `created_at` | datetime | Account creation time | Yes |

### projects.container_expiration_policy (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `cadence` | string | Cleanup run frequency | Yes |
| `enabled` | boolean | Policy active | Yes |
| `keep_n` | integer | Number of images to retain | Yes |
| `older_than` | string | Age threshold e.g. `"7d"` | Yes |
| `name_regex` | string | Deprecated name filter | Yes |
| `name_regex_delete` | string | Pattern for images to delete | Yes |
| `name_regex_keep` | string | Pattern for images to keep | Yes |
| `next_run_at` | datetime | Next scheduled execution | Yes |

### projects.statistics (object) — requires `statistics=true` param

| Field | Type | Description | Nullable |
|---|---|---|---|
| `commit_count` | integer | Total commits | Yes |
| `storage_size` | integer | Total storage bytes | Yes |
| `repository_size` | integer | Repo storage bytes | Yes |
| `wiki_size` | integer | Wiki storage bytes | Yes |
| `lfs_objects_size` | integer | LFS objects bytes | Yes |
| `job_artifacts_size` | integer | Job artifacts bytes | Yes |
| `pipeline_artifacts_size` | integer | Pipeline artifacts bytes | Yes |
| `packages_size` | integer | Packages bytes | Yes |
| `snippets_size` | integer | Snippets bytes | Yes |
| `uploads_size` | integer | Uploads bytes | Yes |
| `container_registry_size` | integer | Container registry bytes | Yes |

### projects.permissions (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `project_access.access_level` | integer | Project access level | Yes |
| `project_access.notification_level` | integer | Notification level | Yes |
| `group_access.access_level` | integer | Group access level | Yes |
| `group_access.notification_level` | integer | Group notification level | Yes |

Access level values: 0=No access, 10=Guest, 20=Reporter, 30=Developer, 40=Maintainer, 50=Owner.

### projects._links (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `self` | string | Project API URL | Yes |
| `issues` | string | Issues API URL | Yes |
| `merge_requests` | string | MR API URL | Yes |
| `repo_branches` | string | Branches API URL | Yes |
| `labels` | string | Labels API URL | Yes |
| `events` | string | Events API URL | Yes |
| `members` | string | Members API URL | Yes |
| `cluster_agents` | string | Cluster agents API URL | Yes |

### projects.shared_with_groups[*] (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `group_id` | integer | Group ID | No |
| `group_name` | string | Group name | No |
| `group_full_path` | string | Full group path | No |
| `group_access_level` | integer | Access level granted | No |

### projects.license (object) — requires `license=true` param

| Field | Type | Description | Nullable |
|---|---|---|---|
| `key` | string | SPDX license key e.g. `"mit"` | Yes |
| `name` | string | License full name | Yes |
| `nickname` | string | License nickname | Yes |
| `html_url` | string | License info URL | Yes |
| `source_url` | string | License text URL | Yes |

**Edge cases & exceptions (projects):**
- `runners_token`, `build_timeout`, `build_git_strategy`, `ci_default_git_depth`, `auto_cancel_pending_pipelines` are admin/owner-only and absent for other roles.
- `statistics` only appears when `statistics=true` query param is set; requires at least Reporter access.
- `license` only appears when `license=true` query param is set.
- `owner` is null for group-owned projects (groups have no single owner object at the API level).
- `tag_list` is deprecated — `topics` is the replacement; both appear simultaneously.
- Several `*_enabled` boolean fields are deprecated in favor of `*_access_level` string fields; both appear.
- `marked_for_deletion_at` is deprecated in favor of `marked_for_deletion_on`; both may appear.
- `approvals_before_merge` was deprecated in 16.0; use the MR Approvals API.
- `packages_enabled` deprecated since 17.10.
- List endpoint returns abbreviated objects (fewer admin fields); single-project endpoint returns full object.
- `last_activity_at` updates at most once per hour even with frequent activity.
- Forked projects include `forked_from_project`; the parent project object may be null if the source was deleted.

**Source:** https://docs.gitlab.com/ee/api/projects.html

---

## commits — `GET /projects/:id/repository/commits`

A GitLab Commit represents a single Git commit in the project's repository. The list endpoint returns a lightweight object; `GET /projects/:id/repository/commits/:sha` (single commit) adds `stats` and `last_pipeline`. Our stored payloads confirm: `id` (SHA), `short_id`, `title`, `message`, `author_name`, `author_email`, `committer_name`, `authored_date`, `committed_date`, `web_url`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Full commit SHA (40-char hex) | No | hex string | Primary key / external_id; **unstable on force-push** — can be rewritten |
| `short_id` | string | Abbreviated SHA (typically 8 chars) | No | hex string | Stored in our payloads |
| `title` | string | First line of the commit message | No | — | Stored in our payloads |
| `message` | string | Full commit message including body | No | — | Stored in our payloads |
| `author_name` | string | Name of the commit author | No | — | Author = person who wrote the change |
| `author_email` | string | Email of the commit author | No | — | Stored in our payloads |
| `authored_date` | datetime | When the commit was originally authored | No | ISO 8601 | May differ from `committed_date` for rebased commits |
| `committer_name` | string | Name of the committer (person who committed) | No | — | Stored in our payloads |
| `committer_email` | string | Email of the committer | No | — | Not in our stored payloads but present in API |
| `committed_date` | datetime | When the commit was applied to the repo | No | ISO 8601 | Incremental cursor field; may differ from `authored_date` |
| `created_at` | datetime | Always identical to `committed_date` | No | ISO 8601 | Documented as always equal to `committed_date` |
| `parent_ids` | array of strings | List of parent commit SHAs | No | array of hex | Empty for root commit; two entries for merge commits |
| `web_url` | string | Browser URL to the commit | No | URL | Stored in our payloads |
| `trailers` | object | Git commit trailer key-value pairs | No | key-value object | e.g. `{"Signed-off-by": "user@example.com"}`; empty object if none |
| `extended_trailers` | object | Git trailers with multi-value support | No | key-array object | Values are arrays; handles multiple entries per key |
| `stats` | object | Line addition/deletion counts | No (single commit only) | — | **Only present on single-commit endpoint** `GET /projects/:id/repository/commits/:sha`; see `### commits.stats (object)` |
| `status` | string | CI/CD pipeline status for this commit | Yes (single commit only) | `success`, `failed`, `running`, `pending`, `canceled`, `skipped`, `created`, `waiting_for_resource`, `preparing`, `scheduled`, `manual` | **Only present on single-commit endpoint**; null if no pipeline |
| `last_pipeline` | object | Most recent pipeline for this commit | Yes (single commit only) | — | **Only present on single-commit endpoint**; null if no pipeline; see `### commits.last_pipeline (object)` |

### commits.stats (object) — single commit endpoint only

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `additions` | integer | Lines added | No | |
| `deletions` | integer | Lines removed | No | |
| `total` | integer | Total changed lines | No | additions + deletions |

### commits.last_pipeline (object) — single commit endpoint only

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Pipeline global ID | No | |
| `ref` | string | Git ref (branch/tag) | No | |
| `sha` | string | Commit SHA | No | |
| `status` | string | Pipeline status | No | `created`, `pending`, `running`, `success`, `failed`, `canceled`, `skipped`, `manual`, `scheduled` |

**Edge cases & exceptions (commits):**
- `id` (the SHA) is the external_id but is **NOT stable on force-push** — a force-push rewrites history and changes SHAs. If you need stable tracking across force-pushes, you must also key on branch+date.
- `authored_date` and `committed_date` differ for rebased commits, cherry-picks, or when committer != author.
- `created_at` is documented as always identical to `committed_date`; do not use `created_at` independently.
- `stats` and `last_pipeline` are absent from the list endpoint (`GET /projects/:id/repository/commits`) — they only appear when fetching a single commit.
- `trailers` contains single string values; `extended_trailers` contains arrays for multi-valued trailers.
- Pagination headers (`x-total`, `x-total-pages`) are intentionally omitted from commit list responses for performance; you cannot know total count in advance.
- The `since` query param (`?since=<ISO 8601>`) enables server-side incremental filtering by `committed_date`.
- Commit list is naturally ordered by `committed_date DESC`; keyset pagination is not available for commits.
- Our stored payloads are missing: `parent_ids`, `trailers`, `extended_trailers`, `committer_email`, `created_at`.

**Source:** https://docs.gitlab.com/ee/api/commits.html

---

## pipelines — `GET /projects/:id/pipelines`

A GitLab Pipeline is a group of CI/CD jobs that execute together in stages. Pipelines are triggered by code pushes, schedules, API calls, MR events, or manual actions. Our stored payloads confirm: `id`, `iid`, `project_id`, `sha`, `ref`, `status`, `source`, `created_at`, `updated_at`, `duration`, `web_url`, `user.name`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Global pipeline ID | No | — | Primary key / external_id |
| `iid` | integer | Project-scoped pipeline ID | No | — | Introduced GitLab 14.6 |
| `project_id` | integer | Owning project ID | No | — | Stored in our payloads |
| `name` | string | Pipeline display name | Yes | — | Generally available GitLab 16.3+; null if not set |
| `sha` | string | Commit SHA the pipeline ran against | No | 40-char hex | Stored in our payloads |
| `ref` | string | Git branch or tag name | No | — | Stored in our payloads |
| `status` | string | Pipeline execution state | No | `created`, `waiting_for_resource`, `preparing`, `pending`, `running`, `success`, `failed`, `canceled`, `skipped`, `manual`, `scheduled` | Stored in our payloads |
| `source` | string | What triggered this pipeline | No | See pipeline source enum below | Stored in our payloads |
| `before_sha` | string | Commit SHA before this pipeline ran | No | 40-char hex | Useful for computing diff |
| `tag` | boolean | True if pipeline ran against a Git tag | No | — | |
| `yaml_errors` | string | CI YAML config parse errors | Yes | — | null if config is valid |
| `created_at` | datetime | Pipeline creation timestamp | No | ISO 8601 | Stored in our payloads |
| `updated_at` | datetime | Last state change timestamp | No | ISO 8601 | Incremental cursor field; stored in our payloads |
| `started_at` | datetime | When pipeline began executing | Yes | ISO 8601 | null if not started (pending/created) |
| `finished_at` | datetime | When pipeline completed | Yes | ISO 8601 | null if still running |
| `committed_at` | datetime | When triggering commit was made | Yes | ISO 8601 | |
| `duration` | integer | Execution time in seconds | Yes | integer seconds | null if not finished; stored in our payloads |
| `queued_duration` | decimal | Time spent in queue before running | Yes | decimal seconds | null if not started |
| `coverage` | decimal | Aggregate code coverage percentage | Yes | decimal e.g. `98.29` | null if no coverage configured |
| `web_url` | string | Browser URL to pipeline | No | URL | Stored in our payloads |
| `archived` | boolean | Whether pipeline is archived | No | — | |
| `user` | object | User who triggered the pipeline | No | — | See `### pipelines.user (object)`; stored in our payloads as `user.name` |
| `detailed_status` | object | Rich status display information | No | — | See `### pipelines.detailed_status (object)` |

### pipelines — source enum

| Value | Trigger |
|---|---|
| `api` | Pipelines API call |
| `chat` | GitLab ChatOps command |
| `external` | External CI service |
| `external_pull_request_event` | GitHub external PR created/updated |
| `merge_request_event` | MR created or updated |
| `ondemand_dast_scan` | DAST on-demand scan |
| `ondemand_dast_validation` | DAST on-demand validation |
| `parent_pipeline` | Child pipeline from parent |
| `pipeline` | Multi-project pipeline trigger |
| `push` | Git push event |
| `schedule` | Scheduled pipeline |
| `security_orchestration_policy` | Security policy scan |
| `trigger` | Trigger token API call |
| `web` | Manual "New pipeline" in UI |
| `webide` | GitLab Web IDE |

### pipelines.user (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | User global ID | No | |
| `username` | string | Login handle | No | |
| `name` | string | Display name | No | Stored in our payloads |
| `state` | string | Account state | No | `active`, `blocked` |
| `avatar_url` | string | Avatar URL | No | |
| `web_url` | string | Profile URL | No | |

### pipelines.detailed_status (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `icon` | string | Status icon identifier | No | e.g. `"status_success"` |
| `text` | string | Short status text | No | e.g. `"passed"` |
| `label` | string | Display label | No | e.g. `"passed"` |
| `group` | string | Status category | No | e.g. `"success"` |
| `tooltip` | string | Hover tooltip | No | |
| `has_details` | boolean | Detailed view available | No | |
| `details_path` | string | Path to details | No | e.g. `/ns/proj/-/pipelines/287` |
| `illustration` | string or null | Illustration asset | Yes | |
| `favicon` | string | Status favicon path | No | |

### pipelines — test_report (object) — requires separate call: `GET /projects/:id/pipelines/:id/test_report`

| Field | Type | Description | Nullable |
|---|---|---|---|
| `total_time` | integer | Total execution seconds | No |
| `total_count` | integer | Total test count | No |
| `success_count` | integer | Passed tests | No |
| `failed_count` | integer | Failed tests | No |
| `skipped_count` | integer | Skipped tests | No |
| `error_count` | integer | Tests with errors | No |
| `test_suites` | array | Suite breakdown | No |

### pipelines — test_suite (nested in test_report.test_suites)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `name` | string | Test suite name | No |
| `total_time` | integer | Suite seconds | No |
| `total_count` | integer | Suite test count | No |
| `success_count` | integer | Passed | No |
| `failed_count` | integer | Failed | No |
| `skipped_count` | integer | Skipped | No |
| `error_count` | integer | Errors | No |
| `test_cases` | array of objects | Individual test results | No |

### pipelines — test_case (nested in test_suite.test_cases)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `status` | string | Result | No — `success`, `failed`, `skipped`, `error` |
| `name` | string | Test name | No |
| `classname` | string | Test class identifier | No |
| `execution_time` | integer | Runtime seconds | No |
| `system_output` | string | Test stdout | Yes |
| `stack_trace` | string | Error stack trace | Yes |

### pipelines — variables array — requires separate call: `GET /projects/:id/pipelines/:id/variables`

| Field | Type | Description | Nullable |
|---|---|---|---|
| `key` | string | Variable name | No |
| `value` | string | Variable value | No |
| `variable_type` | string | `env_var` or `file` | Yes |

**Edge cases & exceptions (pipelines):**
- `duration` is in integer seconds for pipeline-level; `queued_duration` is a decimal.
- `coverage` is a decimal string (not integer); may be null for projects without coverage reporting.
- The list endpoint returns a subset of fields — `before_sha`, `tag`, `yaml_errors`, `committed_at`, `archived`, `detailed_status` are absent from list results; present only on single-pipeline endpoint (`GET /projects/:id/pipelines/:id`).
- `variables` and `test_report` are separate sub-endpoints, not included in the base pipeline object.
- `source` covers 15 distinct values; `push` is by far the most common in practice.
- Pipelines are project-scoped; you must enumerate projects first to get all pipelines.
- `updated_at` is the correct incremental cursor; however jobs have no server-side date filter (see jobs section).
- Our stored payloads are a subset: missing `before_sha`, `tag`, `yaml_errors`, `started_at`, `finished_at`, `committed_at`, `queued_duration`, `coverage`, `archived`, `detailed_status`.

**Source:** https://docs.gitlab.com/ee/api/pipelines.html

---

## jobs — `GET /projects/:id/jobs`

A GitLab Job is a single executable unit within a CI/CD pipeline stage. Jobs run scripts, build artifacts, run tests, and deploy. They belong to a pipeline and run on a runner. Our stored payloads confirm: `id`, `name`, `status`, `stage`, `ref`, `created_at`, `duration`, `user.name`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Global job ID | No | — | Primary key; no date filter available — only keyset by id |
| `name` | string | Job name as defined in `.gitlab-ci.yml` | No | — | Stored in our payloads |
| `status` | string | Current job state | No | `canceled`, `canceling`, `created`, `failed`, `manual`, `pending`, `preparing`, `running`, `scheduled`, `skipped`, `success`, `waiting_for_callback`, `waiting_for_resource` | Stored in our payloads |
| `stage` | string | Pipeline stage this job belongs to | No | — | e.g. `"test"`, `"build"`, `"deploy"`; stored in our payloads |
| `ref` | string | Git branch or tag name | No | — | Stored in our payloads |
| `tag` | boolean | Whether the job is associated with a Git tag | No | — | |
| `source` | string | What triggered the pipeline containing this job | No | — | Same enum as pipeline source |
| `created_at` | datetime | Job creation timestamp | No | ISO 8601 | Stored in our payloads; incremental cursor by id (no date filter) |
| `started_at` | datetime | When the job started executing | Yes | ISO 8601 | null if not started yet |
| `finished_at` | datetime | When the job completed | Yes | ISO 8601 | null if still running |
| `erased_at` | datetime | When job artifacts/log were erased | Yes | ISO 8601 | null unless manually erased |
| `duration` | decimal | Execution duration in seconds | Yes | decimal seconds | null if not finished; stored in our payloads |
| `queued_duration` | decimal | Time spent in queue before running | Yes | decimal seconds | null if not started |
| `coverage` | decimal | Code coverage percentage for this job | Yes | decimal e.g. `98.5` | null if not reporting coverage |
| `allow_failure` | boolean | Whether job failure is allowed without failing the pipeline | No | — | |
| `archived` | boolean | Whether job is archived | No | — | |
| `web_url` | string | Browser URL to the job | No | URL | |
| `failure_reason` | string | Reason the job failed | Yes | `unknown_failure`, `script_failure`, `api_failure`, `stuck_or_timeout_failure`, `runner_system_failure`, `missing_dependency_failure`, `runner_unsupported`, `stale_schedule`, `job_execution_timeout`, `archived_failure`, `unmet_prerequisites`, `scheduler_failure`, `data_integrity_failure`, `forward_deployment_failure`, `invalid_bridge_trigger`, `reached_max_descendants_depth`, `protected_environment_failure`, `insufficient_bridge_permissions` | null if job didn't fail |
| `user` | object | User who triggered the job | No | — | See `### jobs.user (object)`; stored in our payloads as `user.name` only |
| `commit` | object | The commit this job ran against | No | — | See `### jobs.commit (object)` |
| `pipeline` | object | The parent pipeline | No | — | See `### jobs.pipeline (object)` |
| `runner` | object | Runner that executed the job | Yes | — | null if not yet assigned; see `### jobs.runner (object)` |
| `runner_manager` | object | Runner manager instance details | Yes | — | null if not applicable; see `### jobs.runner_manager (object)` |
| `artifacts_file` | object | Primary artifacts archive metadata | Yes | — | null if no artifacts; see `### jobs.artifacts_file (object)` |
| `artifacts` | array of objects | All artifact entries | No | — | Empty array if none; see `### jobs.artifacts[*] (object)` |
| `artifacts_expire_at` | datetime | When artifacts will be deleted | Yes | ISO 8601 | null if no expiry or no artifacts |
| `tag_list` | array of strings | Tags/labels for runner selection | No | — | Empty array if none |
| `project` | object | The project context | No | — | See `### jobs.project (object)` |
| `downstream_pipeline` | object | Triggered child pipeline (trigger jobs only) | Yes | — | null for non-trigger jobs; see `### jobs.downstream_pipeline (object)` |

### jobs.user (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | User global ID | No | |
| `name` | string | Display name | No | Stored in our payloads |
| `username` | string | Login handle | No | |
| `state` | string | Account state | No | `active`, `blocked` |
| `avatar_url` | string | Avatar URL | No | |
| `web_url` | string | Profile URL | No | |
| `created_at` | datetime | Account creation time | No | |
| `bio` | string | Biography text | Yes | |
| `location` | string | Geographic location | Yes | |
| `public_email` | string | Public email | Yes | |
| `linkedin` | string | LinkedIn URL | Yes | |
| `twitter` | string | Twitter/X handle | Yes | |
| `website_url` | string | Personal website | Yes | |
| `organization` | string | Organization affiliation | Yes | |

### jobs.commit (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | string | Full commit SHA | No | |
| `short_id` | string | Abbreviated SHA | No | |
| `title` | string | Commit message first line | No | |
| `message` | string | Full commit message | No | |
| `author_name` | string | Author name | No | |
| `author_email` | string | Author email | No | |
| `created_at` | datetime | Commit creation time | No | |

### jobs.pipeline (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Pipeline global ID | No | |
| `project_id` | integer | Owning project ID | No | |
| `ref` | string | Git ref | No | |
| `sha` | string | Commit SHA | No | |
| `status` | string | Pipeline status | No | |
| `created_at` | datetime | Pipeline creation | Yes | |
| `updated_at` | datetime | Pipeline last update | Yes | |
| `web_url` | string | Pipeline URL | Yes | |

### jobs.runner (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Runner global ID | No | |
| `description` | string | Runner description | No | |
| `ip_address` | string | Runner IP address | Yes | null for shared runners on GitLab.com |
| `active` | boolean | Whether runner accepts jobs | No | |
| `paused` | boolean | Whether runner is paused | No | |
| `is_shared` | boolean | True for GitLab.com shared runners | No | |
| `runner_type` | string | Runner classification | No | `instance_type`, `group_type`, `project_type` |
| `name` | string | Runner name | Yes | null if not set |
| `online` | boolean | Whether runner is currently online | No | |
| `status` | string | Runner state | No | `active`, `paused`, `offline` |

### jobs.runner_manager (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Manager ID | No | |
| `system_id` | string | System identifier | No | |
| `version` | string | Runner version string | No | |
| `revision` | string | Revision hash | No | |
| `platform` | string | OS platform e.g. `"linux"` | No | |
| `architecture` | string | CPU architecture e.g. `"amd64"` | No | |
| `created_at` | datetime | Creation time | No | |
| `contacted_at` | datetime | Last contact time | No | |
| `ip_address` | string | Manager IP | No | |
| `status` | string | Manager state | No | |

### jobs.artifacts_file (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `filename` | string | Archive filename e.g. `"artifacts.zip"` | No |
| `size` | integer | Size in bytes | No |

### jobs.artifacts[*] (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `file_type` | string | Artifact type | No | `archive`, `metadata`, `trace`, `junit`, `dotenv`, `cobertura`, `terraform`, `accessibility`, `cluster_applications`, `secret_detection`, `requirements`, `coverage_fuzzing`, `api_fuzzing`, `sast`, `dast`, `dependency_scanning`, `container_scanning`, `cluster_image_scanning`, `lsif`, `cyclonedx`, `repository_xray` |
| `size` | integer | Artifact size in bytes | No | |
| `filename` | string | Artifact filename | No | |
| `file_format` | string | Compression format | Yes | `zip`, `gzip`, `raw`; null for some types |

### jobs.project (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Project ID | No |
| `description` | string | Project description | No |
| `name` | string | Project name | No |
| `name_with_namespace` | string | Full namespaced name | No |
| `path` | string | Path slug | No |
| `path_with_namespace` | string | Namespaced path | No |
| `created_at` | datetime | Project creation time | No |
| `ci_job_token_scope_enabled` | boolean | Job token scope enforcement | No |
| `groups` | array of integers | Associated group IDs | No |

### jobs.downstream_pipeline (object) — trigger jobs only

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Downstream pipeline ID | No |
| `sha` | string | Commit SHA | No |
| `ref` | string | Git ref | No |
| `status` | string | Pipeline status | No |
| `created_at` | datetime | Creation time | No |
| `updated_at` | datetime | Update time | No |
| `web_url` | string | Pipeline URL | No |

**Edge cases & exceptions (jobs):**
- **No server-side date filter exists for jobs.** The `GET /projects/:id/jobs` endpoint has no `updated_after` or `since` parameter. Incremental sync must use id-based keyset pagination (`order_by=id&sort=asc`) and record the max id seen, then on next run use `id_after=<max_id>`. This means ALL new jobs since last id must be fetched; there is no efficient delta.
- `duration` and `queued_duration` are decimals (not integers) for jobs; format `123.456` seconds.
- `failure_reason` has a long enum of specific failure causes; null on success.
- `artifacts_expire_at` is null for jobs where no expiry was set (artifacts live forever, or no artifacts).
- The `scope` query param filters jobs by status; useful to fetch only `failed` jobs without scanning all.
- Retried jobs appear if `include_retried=true` is set; by default retried jobs are excluded from list.
| `downstream_pipeline` is only non-null for jobs that are bridge/trigger jobs (those that spawn child pipelines).
- Our stored payloads are a strict subset: `id`, `name`, `status`, `stage`, `ref`, `created_at`, `duration`, `user.name`. Missing: `commit`, `pipeline`, `runner`, `runner_manager`, `artifacts`, `artifacts_file`, `artifacts_expire_at`, `tag_list`, `project`, `started_at`, `finished_at`, `allow_failure`, `archived`, `web_url`.

**Source:** https://docs.gitlab.com/ee/api/jobs.html

---

## users — `GET /users` / `GET /users/:id`

GitLab Users are accounts on the instance. The list endpoint returns a minimal object for non-admins; admin tokens get the full object. `GET /users/:id` (single user) adds social/profile fields. `GET /user` returns the authenticated user. **Not currently seeded in our `integration_raw` store** — documented fully here. Note: the `full_refresh` sync mode applies (no cursor); `accountId` is the external_id.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Global user ID | No | — | Primary key / external_id |
| `username` | string | Login handle (case-insensitive lookup) | No | — | |
| `name` | string | Display name | No | — | |
| `state` | string | Account state | No | `active`, `blocked` | |
| `locked` | boolean | Whether account is locked (after failed logins) | No | — | |
| `avatar_url` | string | URL to avatar image | No | URL | |
| `web_url` | string | Profile page URL | No | URL | |
| `email` | string | Primary email address | No | — | **Admin token only** in list view |
| `created_at` | datetime | Account creation timestamp | No | ISO 8601 | **Admin token only** in list view |
| `is_admin` | boolean | Whether user has admin privileges | No | — | **Admin token only** |
| `bio` | string | Biography text | Yes | — | Empty string by default |
| `location` | string | Geographic location | Yes | — | null if not set |
| `public_email` | string | Publicly visible email | Yes | — | null if not configured |
| `linkedin` | string | LinkedIn profile URL | Yes | — | null if not set |
| `twitter` | string | Twitter/X handle | Yes | — | null if not set |
| `discord` | string | Discord username | Yes | — | null if not set |
| `github` | string | GitHub username | Yes | — | null if not set |
| `website_url` | string | Personal website URL | Yes | — | null if not set |
| `organization` | string | Organization name | Yes | — | null if not set |
| `job_title` | string | Job title | Yes | — | null if not set |
| `last_sign_in_at` | datetime | Last login timestamp | Yes | ISO 8601 | null if never logged in after account creation |
| `confirmed_at` | datetime | Email confirmation timestamp | Yes | ISO 8601 | null if not confirmed |
| `theme_id` | integer | UI theme preference identifier | No | — | Admin token only |
| `last_activity_on` | date | Last activity date | No | `YYYY-MM-DD` | Admin token only |
| `color_scheme_id` | integer | Code syntax highlighting theme ID | No | — | Admin token only |
| `projects_limit` | integer | Maximum projects user can create | No | — | Admin token only |
| `current_sign_in_at` | datetime | Current session login time | Yes | ISO 8601 | null if no active session; admin token only |
| `note` | string | Admin notes (supports Markdown) | Yes | — | null if none; admin token only |
| `identities` | array of objects | External auth provider identities | No | — | Admin token only; see `### users.identities[*] (object)` |
| `can_create_group` | boolean | Whether user can create groups | No | — | Admin token only |
| `can_create_project` | boolean | Whether user can create projects | No | — | Admin token only |
| `two_factor_enabled` | boolean | Whether 2FA is active | No | — | Admin token only |
| `external` | boolean | Whether user is marked as external | No | — | Admin token only |
| `private_profile` | boolean | Whether profile is set to private | No | — | Admin token only |
| `current_sign_in_ip` | string | IP of current session | Yes | IP address | null if no session; admin token only |
| `last_sign_in_ip` | string | IP of last login | Yes | IP address | admin token only |
| `namespace_id` | integer | User's personal namespace ID | No | — | Admin token only |
| `created_by` | integer | ID of admin who created the account | Yes | — | null for self-registered; admin token only |
| `shared_runners_minutes_limit` | integer | Monthly compute minutes quota | Yes | — | **Premium/Ultimate only** |
| `extra_shared_runners_minutes_limit` | integer | Additional compute minutes | Yes | — | **Premium/Ultimate only** |
| `is_auditor` | boolean | Auditor user flag | Yes | — | **Premium/Ultimate only** |
| `using_license_seat` | boolean | Whether consuming a license seat | Yes | — | **Premium/Ultimate only** |
| `provisioned_by_group_id` | integer | Group ID that provisioned via SCIM | Yes | — | **Premium/Ultimate only** |
| `scim_identities` | array of objects | SCIM provisioning identities | Yes | — | **GitLab.com Premium/Ultimate only**; see `### users.scim_identities[*] (object)` |
| `followers` | integer | Follower count | No | — | Single-user endpoint only; regular user response |
| `following` | integer | Following count | No | — | Single-user endpoint only |
| `local_time` | string | User's local time | Yes | `"HH:MM AM/PM"` | Single-user endpoint; null if timezone not set |
| `is_followed` | boolean | Whether authenticated user follows this user | No | — | Single-user endpoint; regular user response |
| `bot` | boolean | Whether this is a bot account | No | — | Single-user endpoint; regular user response |
| `pronouns` | string | User's pronouns | Yes | — | null if not set |
| `work_information` | string | Work information text | Yes | — | null if not set |
| `commit_email` | string | Email used for Git commits | Yes | — | Single-user admin endpoint; can be set to `"_private"` |
| `plan` | string | License plan tier | Yes | — | **Enterprise Edition only**; single-user admin endpoint |
| `trial` | boolean | Trial license status | Yes | — | **Enterprise Edition only** |
| `sign_in_count` | integer | Total login count | No | — | Admin single-user endpoint |
| `preferred_language` | string | UI language preference | Yes | language code e.g. `"en"` | `GET /user` (authenticated user) endpoint only |

### users.identities[*] (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `provider` | string | Auth provider name e.g. `"github"`, `"google_oauth2"`, `"saml"` | No | |
| `extern_uid` | string | External provider user identifier | No | |
| `saml_provider_id` | integer | SAML provider ID | Yes | Deprecated; removed in GitLab 18.2 |

### users.scim_identities[*] (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `extern_uid` | string | SCIM external user ID | No | |
| `group_id` | string | Associated group ID | No | |
| `active` | boolean | Identity activation status | No | |

**Edge cases & exceptions (users):**
- Non-admin tokens see only: `id`, `username`, `name`, `state`, `locked`, `avatar_url`, `web_url`. All other fields require an admin-scoped token.
- `email_reset_offered_at` was removed in GitLab 18.3.
- `saml_provider_id` was removed from `identities` in GitLab 18.2.
- The `plan` and `trial` fields only appear on GitLab.com Enterprise Edition installations, not self-hosted CE.
- `scim_identities` only appear on GitLab.com Premium/Ultimate (not self-hosted).
- `sudo` param allows admin tokens to impersonate any user: `GET /users?sudo=<user_id>`.
- For self-hosted GitLab, `shared_runners_minutes_limit` may not be relevant; it applies to GitLab.com compute quotas.
- Users stream uses `full_refresh` mode (no server-side update cursor exists); `id` is external_id.
- `last_activity_on` is a date (not datetime): `YYYY-MM-DD`, not ISO 8601 with time.

**Source:** https://docs.gitlab.com/ee/api/users.html

---

## releases — `GET /projects/:id/releases`

A GitLab Release is a snapshot of a project at a specific Git tag, with attached assets (archives, custom links), release notes, and compliance evidence. Releases are keyed by `tag_name` (not an integer id). **Not currently seeded in our `integration_raw` store.** External_id is `tag_name`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `tag_name` | string | The Git tag this release is associated with | No | — | Primary key / external_id; unique per project |
| `name` | string | Human-readable release name | Yes | — | null if not set |
| `description` | string | Release notes in Markdown | Yes | — | null if not set |
| `created_at` | datetime | Creation timestamp | No | ISO 8601 | When the release object was created |
| `released_at` | datetime | Public availability timestamp | No | ISO 8601 | May differ from `created_at` for backfilled historical or future releases |
| `upcoming_release` | boolean | True if `released_at` is in the future | Yes | — | null if not set |
| `historical_release` | boolean | True if `released_at` is in the past and before project creation | Yes | — | null if not set |
| `author` | object | User who created the release | No | — | See `### releases.author (object)` |
| `commit` | object | Git commit associated with the tag | No | — | See `### releases.commit (object)` |
| `commit_path` | string | Relative path to commit view in browser | No | relative URL | e.g. `/ns/proj/-/commit/<sha>` |
| `tag_path` | string | Relative path to tag view in browser | No | relative URL | |
| `milestones` | array of objects | Milestones linked to this release | Yes | — | null or empty if not linked; see `### releases.milestones[*] (object)` |
| `assets` | object | Release downloadable content | No | — | See `### releases.assets (object)` |
| `evidences` | array of objects | Compliance evidence records | Yes | — | See `### releases.evidences[*] (object)` |
| `evidence_sha` | string | Hash of the evidence record | Yes | SHA-256 hex | null if no evidence collected |
| `_links` | object | Navigation URLs for the release | Yes | — | See `### releases._links (object)` |

### releases.author (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | User global ID | No |
| `name` | string | Display name | No |
| `username` | string | Login handle | No |
| `state` | string | Account state e.g. `"active"` | No |
| `avatar_url` | string | Avatar URL | No |
| `web_url` | string | Profile URL | No |

### releases.commit (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | string | Full commit SHA | No | |
| `short_id` | string | Abbreviated SHA | No | |
| `title` | string | First line of commit message | No | |
| `message` | string | Full commit message | No | |
| `created_at` | datetime | Commit creation timestamp | No | ISO 8601 |
| `parent_ids` | array of strings | Parent commit SHAs | Yes | null for root commit |
| `author_name` | string | Author name | No | |
| `author_email` | string | Author email | No | |
| `authored_date` | datetime | Authoring timestamp | No | ISO 8601 |
| `committer_name` | string | Committer name | No | |
| `committer_email` | string | Committer email | No | |
| `committed_date` | datetime | Commit processing timestamp | No | ISO 8601 |

### releases.milestones[*] (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Global milestone ID | No |
| `iid` | integer | Project-scoped milestone number | No |
| `project_id` | integer | Parent project ID | No |
| `title` | string | Milestone name | No |
| `description` | string | Milestone body | Yes |
| `state` | string | Milestone state | No — `active`, `closed` |
| `created_at` | datetime | Creation timestamp | No |
| `updated_at` | datetime | Update timestamp | No |
| `due_date` | date | Target date | Yes — `YYYY-MM-DD` |
| `start_date` | date | Start date | Yes — `YYYY-MM-DD` |
| `web_url` | string | Milestone page URL | No |
| `issue_stats` | object | Issue count breakdown | No |
| `issue_stats.total` | integer | Total associated issues | No |
| `issue_stats.closed` | integer | Closed issues | No |
| `issue_stats.opened` | integer | Open issues | Yes |

### releases.assets (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `count` | integer | Total asset count (sources + links) | No |
| `sources` | array | Auto-generated archive downloads | No |
| `links` | array | Custom downloadable assets | Yes |
| `evidence_file_path` | string | URL to the evidence JSON file | No |

### releases.assets.sources[*] (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `format` | string | Archive format | No — `zip`, `tar.gz`, `tar.bz2`, `tar` |
| `url` | string | Direct download URL | No |

### releases.assets.links[*] (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `id` | integer | Link ID | No |
| `name` | string | Display label | No |
| `url` | string | Target download URL | No |
| `link_type` | string | Category | No — `other`, `runbook`, `image`, `package` |
| `direct_asset_path` | string | Permanent API download path | Yes |

### releases.evidences[*] (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `sha` | string | SHA-256 hash of the evidence data | No |
| `filepath` | string | URL to the evidence JSON file | No |
| `collected_at` | datetime | When evidence was captured | No |

### releases._links (object)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `self` | string | Release detail page URL | No |
| `edit_url` | string | Release editor URL | No |
| `closed_issues_url` | string | Filtered closed issues view | No |
| `opened_issues_url` | string | Open issues view | No |
| `closed_merge_requests_url` | string | Closed MRs view | No |
| `opened_merge_requests_url` | string | Open MRs view | No |
| `merged_merge_requests_url` | string | Merged MRs view | No |

**Edge cases & exceptions (releases):**
- `tag_name` is the primary key (not an integer `id`). It is unique per project but NOT globally unique.
- `released_at` may be set to a past or future date (backfilled or pre-announced releases). `upcoming_release=true` when `released_at` is in the future; `historical_release=true` for very old releases.
- The releases stream uses `full_refresh` mode per our catalog (no incremental cursor).
- `description` can include Markdown with `include_html_description=true` query param which adds `description_html` to the response (not part of the default response).
- Asset sources (zip, tar.gz, tar.bz2, tar) are auto-generated by GitLab for every release from the tag; they cannot be deleted.
- Custom asset links (`assets.links`) require GitLab to be able to reach the URL; broken links are stored but users see errors.
- `evidences` are only collected when the project has evidence collection enabled (requires running a pipeline on the tag).
- `milestones` can span multiple milestones; the list is an array.

**Source:** https://docs.gitlab.com/ee/api/releases/index.html

---

## Cross-object relationships & identifiers

| Relationship | Foreign Key | Notes |
|---|---|---|
| issues → projects | `issues.project_id` → `projects.id` | Every issue belongs to one project |
| issues → users | `issues.author.id`, `issues.assignees[*].id` → `users.id` | User IDs are global and stable |
| issues → milestones | `issues.milestone.id` → milestone global ID | Milestones can be project- or group-scoped |
| merge_requests → projects | `merge_requests.project_id` = `merge_requests.target_project_id` → `projects.id` | |
| merge_requests → projects (fork) | `merge_requests.source_project_id` → `projects.id` | May differ for fork MRs; source project may be deleted |
| merge_requests → pipelines | `merge_requests.head_pipeline.id` → `pipelines.id` | Pipeline nested inline, also accessible independently |
| commits → projects | path param `project_id` | No direct FK in payload; project context is implicit |
| pipelines → projects | `pipelines.project_id` → `projects.id` | |
| pipelines → commits | `pipelines.sha` → `commits.id` | SHA is the join key |
| pipelines → users | `pipelines.user.id` → `users.id` | |
| jobs → pipelines | `jobs.pipeline.id` → `pipelines.id` | |
| jobs → commits | `jobs.commit.id` → `commits.id` | |
| jobs → projects | `jobs.project.id` → `projects.id` | |
| releases → projects | path param `project_id` | |
| releases → commits | `releases.commit.id` → `commits.id` | |
| releases → tags | `releases.tag_name` | Tags are not a separate API stream in our catalog |

**ID stability notes:**
- `projects.id` (integer): stable; never reused.
- `issues.id` (integer, global): stable; `issues.iid` (project-scoped) is stable within a project but changes if the issue is moved.
- `merge_requests.id` (integer, global): stable; `merge_requests.iid` is project-scoped.
- `commits.id` (SHA string): **NOT stable** — force-pushes rewrite SHAs. Keys on SHA should be treated as mutable.
- `pipelines.id` (integer): stable monotonically increasing.
- `jobs.id` (integer): stable monotonically increasing.
- `releases.tag_name` (string): unique per project but mutable if a tag is deleted and recreated.
- `users.id` (integer): stable; never reused even after account deletion.

---

## Integration-wide exceptions, gotchas & dynamic fields

1. **Project-scoped architecture.** Almost every resource URL contains a `project_id`. You must enumerate projects first (full_refresh), then fan out to issues/MRs/commits/pipelines/jobs per project. This creates an N+1 pattern — each additional project multiplies API calls.

2. **Offset pagination ceiling.** Offset-based pagination has a hard ceiling of 50,000 records (page 500 × per_page 100). Projects with >50k issues or >50k commits must use keyset pagination (`pagination=keyset&order_by=id&sort=asc`). Keyset is not available on all endpoints.

3. **Jobs have no date filter.** `GET /projects/:id/jobs` accepts `scope` (status filter) but no `updated_after` or `since` date parameter. The only incremental approach is id-keyset (`id_after=<last_max_id>`).

4. **Force-push / SHA instability.** Commit SHAs are the natural key but are rewritten by force-push and rebase. If your project allows force-push to protected branches, commit dedup by SHA can produce phantom duplicates or missed records.

5. **`iid` vs `id`.** GitLab uses both. `id` is global; `iid` is project-scoped and used in human-facing URLs and references. Most cross-object FKs use global `id`. Confusing `iid` for `id` causes silent join failures.

6. **Deprecated fields co-exist with replacements.** Multiple fields are deprecated but still returned: `work_in_progress` → `draft`; `merged_by` → `merge_user`; `assignee` (singular) → `assignees`; `tag_list` → `topics`; `*_enabled` booleans → `*_access_level` strings; `marked_for_deletion_at` → `marked_for_deletion_on`. Both old and new fields appear simultaneously in responses.

7. **Plan-gated fields.** `weight`, `epic`, `iteration`, `health_status`, `blocking_issues_count` (issues); `only_allow_merge_if_all_status_checks_passed`, `issues_template`, `merge_requests_template` (projects); `shared_runners_minutes_limit`, `is_auditor`, `scim_identities`, `provisioned_by_group_id` (users) — these fields are absent on GitLab Free and do not appear in responses at all (not null, just absent).

8. **Admin-only fields.** Many project and user fields are only present when the API token has admin scope. Non-admin requests to `/users` return a 7-field subset; admin requests return 30+ fields.

9. **Async population.** `merge_requests.diff_refs` and `merge_requests.head_pipeline` populate asynchronously after MR creation; they may be null for freshly-created MRs even though they will populate within seconds.

10. **`changes_count` is a string, not integer.** For MRs with >1000 changed files, `changes_count` returns the string `"1000+"` rather than an integer; parsing it as an integer will fail.

11. **Release `tag_name` as PK.** Releases break GitLab's usual integer-id convention. If a tag is force-deleted and recreated, the release `tag_name` will point to a different commit with no warning.

12. **Our stored payloads are a subset.** All 5 active streams store only a subset of available API fields. Specifically: nested objects beyond the first level (e.g. `time_stats`, `references`, `_links`, `detailed_status`, `runner`, `artifacts`) are not stored. Projects, users, and releases streams are not currently synced.

13. **Rate limits.** GitLab.com enforces rate limits returned in `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` headers (not `X-RateLimit-*`). Self-hosted limits are configurable. Unauthenticated requests have very low limits.

14. **Keyset pagination for commits.** The commit list endpoint intentionally omits `x-total` and `x-total-pages` headers for performance. Do not attempt to count pages in advance.

---

## Sources

- Issues API: https://docs.gitlab.com/ee/api/issues.html
- Merge Requests API: https://docs.gitlab.com/ee/api/merge_requests.html
- Projects API: https://docs.gitlab.com/ee/api/projects.html
- Commits API: https://docs.gitlab.com/ee/api/commits.html
- Pipelines API: https://docs.gitlab.com/ee/api/pipelines.html
- Jobs API: https://docs.gitlab.com/ee/api/jobs.html
- Users API: https://docs.gitlab.com/ee/api/users.html
- Releases API: https://docs.gitlab.com/ee/api/releases/index.html
- Pipeline source enum: https://docs.gitlab.com/ci/jobs/job_rules/
- REST API overview: https://docs.gitlab.com/ee/api/rest/
