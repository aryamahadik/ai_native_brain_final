# GitHub — API Data Schema

> GitHub is a web-based platform for version control and collaborative software development built on Git. The REST API base URL is `https://api.github.com` and the current stable API version is `2022-11-28`, passed via the `GitHub-Api-Version` header. Authentication is via a Personal Access Token (PAT) sent as `Authorization: Bearer <token>` or `Authorization: token <token>`. The object model is repository-centric: a **Repository** is the top-level container; it owns **Issues**, **Pull Requests**, **Commits**, **Comments** (on issues, PRs, or commits), **Releases**, and a stream of **Events** (an activity feed for actors). Issues and pull requests share a namespace by number within a repo (all PRs are also retrievable through the issues endpoint with a `pull_request` key). Entities cross-link via consistent integer/string IDs: `issue.number`, `pull_request.number`, `commit.sha`, `release.tag_name`, and `event.id` are the stable identifiers. GitHub's GraphQL API (`https://api.github.com/graphql`) surfaces the same data under `node_id` (the GraphQL global identifier present on every object). Auth scope controls which optional fields are present at call time.

---

## issues — `GET /repos/{owner}/{repo}/issues`

Represents a single GitHub Issue — a user-reported bug, feature request, task, or discussion thread within a repository. Issues and pull requests share a number-space within each repo; a PR is also an issue and will appear in issue list results (identifiable by the presence of the `pull_request` sub-object). Issues are the primary unit of work tracking in GitHub.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer (int64) | Globally unique integer ID across all GitHub issues | No | — | Primary key for dedup; stable across renames |
| `node_id` | string | GraphQL global node identifier | No | Base64-encoded string | Use for GraphQL queries |
| `url` | string (URI) | REST API endpoint for this issue | No | URI | e.g. `https://api.github.com/repos/{owner}/{repo}/issues/{number}` |
| `repository_url` | string (URI) | REST API endpoint for the parent repository | No | URI | — |
| `labels_url` | string | URL template for the labels sub-resource | No | URI template with `{/name}` placeholder | Expand to list labels |
| `comments_url` | string (URI) | REST API endpoint for comments on this issue | No | URI | — |
| `events_url` | string (URI) | REST API endpoint for timeline events on this issue | No | URI | — |
| `html_url` | string (URI) | Web browser URL to view the issue | No | URI | Stable permalink |
| `number` | integer | Issue number within the repository (sequential, unique per repo) | No | — | This is what appears in the URL and in `#123` references; NOT globally unique |
| `state` | string | Current state of the issue | No | `open`, `closed` | — |
| `state_reason` | string or null | Reason the issue was moved to its current state | Yes | `completed`, `reopened`, `not_planned`, `duplicate` | Only populated on closed issues; null when open or when no reason was specified |
| `title` | string | Issue title text | No | — | Max 255 characters |
| `body` | string or null | Issue body text in Markdown format | Yes | Markdown string | Null when no description was provided |
| `body_html` | string | HTML-rendered version of `body` | No | HTML string | Only returned when requested via `Accept: application/vnd.github.html+json` |
| `body_text` | string | Plain-text version of `body` (Markdown stripped) | No | Plain text string | Only returned via `Accept: application/vnd.github.text+json` |
| `user` | Simple User object or null | User who created the issue | Yes | Object; see sub-table below | Null for deleted accounts |
| `labels` | array of Label objects | Labels attached to the issue | No | Array; see Label sub-table | Empty array if no labels |
| `assignees` | array of Simple User objects | Users assigned to this issue | No | Array; see Simple User sub-table | Empty array if unassigned |
| `milestone` | Milestone object or null | Milestone this issue belongs to | Yes | Object; see Milestone sub-table | Null if no milestone set |
| `locked` | boolean | Whether the issue's conversation is locked (only maintainers can comment) | No | — | — |
| `active_lock_reason` | string or null | Reason the issue was locked | Yes | `off-topic`, `too heated`, `resolved`, `spam` | Only present when `locked = true` |
| `comments` | integer | Count of comments on this issue | No | — | Does not include review comments on linked PRs |
| `pull_request` | object or null | PR metadata; present only if this issue is also a pull request | Yes | Object with `url`, `html_url`, `diff_url`, `patch_url`, `merged_at` keys | Presence of this field signals the record is a PR; `merged_at` is null for unmerged PRs |
| `closed_at` | string (date-time) or null | ISO 8601 timestamp when the issue was closed | Yes | `YYYY-MM-DDTHH:MM:SSZ` (UTC) | Null for open issues |
| `created_at` | string (date-time) | ISO 8601 timestamp when the issue was created | No | `YYYY-MM-DDTHH:MM:SSZ` (UTC) | — |
| `updated_at` | string (date-time) | ISO 8601 timestamp of the last update to the issue (title, body, state, labels, comments, etc.) | No | `YYYY-MM-DDTHH:MM:SSZ` (UTC) | Incremental cursor field |
| `draft` | boolean | Whether the issue is a draft | No | — | Always false for plain issues; meaningful only on draft PRs appearing in issue lists |
| `closed_by` | Simple User object or null | User who closed the issue | Yes | Object; see Simple User sub-table | Null for open issues or when closed via automation |
| `timeline_url` | string (URI) | REST API endpoint for the issue timeline events | No | URI | — |
| `type` | Issue Type object or null | Custom issue type classification (org-level feature) | No | Object; see Issue Type sub-table | Only populated when the org has issue types configured |
| `repository` | Repository object | Full repository object containing this issue | No | Object; see Repository sub-table | Returned on single-issue GET; may be absent on list endpoints |
| `performed_via_github_app` | GitHub App object or null | App that performed the action (e.g., a bot that created the issue) | Yes | Object; see GitHub App sub-table | Null for human-created issues |
| `author_association` | string | How the issue author is associated with the repository | No | `COLLABORATOR`, `CONTRIBUTOR`, `FIRST_TIMER`, `FIRST_TIME_CONTRIBUTOR`, `MANNEQUIN`, `MEMBER`, `NONE`, `OWNER` | — |
| `reactions` | Reaction Rollup object | Emoji reaction counts | No | Object; see Reaction Rollup sub-table | — |
| `sub_issues_summary` | Sub-issues Summary object | Summary of child sub-issues progress | No | Object; see sub-table | Populated when issue has sub-issues (Projects feature) |
| `parent_issue_url` | string (URI) or null | API URL of the parent issue (if this is a sub-issue) | Yes | URI | Null if no parent |
| `pinned_comment` | Issue Comment object or null | The pinned comment on this issue | Yes | Object | Only present when a comment is pinned |
| `issue_dependencies_summary` | Dependencies Summary object | Count of issues this blocks or is blocked by | No | Object; see sub-table | Projects feature; populated when dependencies exist |
| `issue_field_values` | array of Issue Field Value objects | Custom project field values attached to this issue | No | Array; see sub-table | Empty array if no custom fields; Projects (beta) feature |

### issues.user / Simple User (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `login` | string | GitHub username | No | — |
| `id` | integer (int64) | User's integer ID | No | Stable; does not change on username rename |
| `node_id` | string | GraphQL global node ID | No | — |
| `avatar_url` | string (URI) | URL of the user's profile image | No | Gravatar or GitHub avatar |
| `gravatar_id` | string or null | Gravatar identifier (legacy) | Yes | Empty string or null for non-Gravatar avatars |
| `url` | string (URI) | REST API endpoint for this user | No | — |
| `html_url` | string (URI) | GitHub profile page URL | No | — |
| `followers_url` | string (URI) | Endpoint for this user's followers | No | — |
| `following_url` | string | URL template for users this user follows | No | Template with `{/other_user}` |
| `gists_url` | string | URL template for user's gists | No | Template with `{/gist_id}` |
| `starred_url` | string | URL template for user's starred repos | No | Template with `{/owner}{/repo}` |
| `subscriptions_url` | string (URI) | Endpoint for user's subscriptions | No | — |
| `organizations_url` | string (URI) | Endpoint for user's organizations | No | — |
| `repos_url` | string (URI) | Endpoint for user's repositories | No | — |
| `events_url` | string | URL template for user's events | No | Template with `{/privacy}` |
| `received_events_url` | string (URI) | Endpoint for events received by this user | No | — |
| `type` | string | Account type | No | `User`, `Organization`, `Bot` |
| `site_admin` | boolean | Whether this account is a GitHub staff member | No | — |
| `name` | string or null | Display name | Yes | Only present when included via certain scopes |
| `email` | string or null | Public email address | Yes | May be null even for real users who hide their email |
| `starred_at` | string | Timestamp when user starred the item (contextual) | No | ISO 8601; only present in starred-repo lists |
| `user_view_type` | string | Account visibility context | No | `public` or `private` |

### issues.labels[*] / Label (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer (int64) | Label integer ID | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `url` | string (URI) | API endpoint for this label | No | — |
| `name` | string | Label text as it appears in the UI | No | Max 50 characters |
| `description` | string or null | Short description of the label | Yes | Max 100 characters |
| `color` | string | Hex color code (no leading `#`) | No | e.g. `d73a4a` |
| `default` | boolean | Whether this is a GitHub default label (e.g. "bug", "enhancement") | No | — |

### issues.milestone (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `url` | string (URI) | API endpoint for this milestone | No | — |
| `html_url` | string (URI) | Web URL for this milestone | No | — |
| `labels_url` | string (URI) | Endpoint to list labels for this milestone | No | — |
| `id` | integer | Milestone integer ID | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `number` | integer | Milestone number within the repo | No | — |
| `state` | string | State of the milestone | No | `open`, `closed` |
| `title` | string | Milestone title | No | — |
| `description` | string or null | Milestone description in Markdown | Yes | — |
| `creator` | Simple User object or null | User who created the milestone | Yes | Null for deleted accounts |
| `open_issues` | integer | Count of open issues assigned to this milestone | No | — |
| `closed_issues` | integer | Count of closed issues assigned to this milestone | No | — |
| `created_at` | string (date-time) | Creation timestamp | No | ISO 8601 |
| `updated_at` | string (date-time) | Last update timestamp | No | ISO 8601 |
| `closed_at` | string (date-time) or null | Closure timestamp | Yes | Null for open milestones |
| `due_on` | string (date-time) or null | Due date | Yes | Null if no due date set |

### issues.type / Issue Type (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Issue type integer ID | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `name` | string | Type name (e.g. "Bug", "Feature") | No | Org-defined |
| `description` | string or null | Type description | Yes | — |
| `color` | string or null | Display color name | Yes | `gray`, `blue`, `green`, `yellow`, `orange`, `red`, `pink`, `purple` |
| `created_at` | string (date-time) | Creation timestamp | No | ISO 8601 |
| `updated_at` | string (date-time) | Last update timestamp | No | ISO 8601 |
| `is_enabled` | boolean | Whether this issue type is active | No | — |

### issues.reactions / Reaction Rollup (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `url` | string (URI) | API endpoint for reactions on this object | No | — |
| `total_count` | integer | Sum of all emoji reactions | No | — |
| `+1` | integer | Count of 👍 reactions | No | JSON key is literally `+1` |
| `-1` | integer | Count of 👎 reactions | No | JSON key is literally `-1` |
| `laugh` | integer | Count of 😄 reactions | No | — |
| `confused` | integer | Count of 😕 reactions | No | — |
| `heart` | integer | Count of ❤️ reactions | No | — |
| `hooray` | integer | Count of 🎉 reactions | No | — |
| `eyes` | integer | Count of 👀 reactions | No | — |
| `rocket` | integer | Count of 🚀 reactions | No | — |

### issues.sub_issues_summary (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `total` | integer | Total count of sub-issues | No | — |
| `completed` | integer | Count of closed/completed sub-issues | No | — |
| `percent_completed` | integer | Percentage of sub-issues completed (0–100) | No | — |

### issues.issue_dependencies_summary (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `blocked_by` | integer | Count of issues blocking this one | No | — |
| `blocking` | integer | Count of issues this issue blocks | No | — |
| `total_blocked_by` | integer | Total transitive blocking count | No | — |
| `total_blocking` | integer | Total transitive blocked count | No | — |

### issues.issue_field_values[*] / Issue Field Value (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `issue_field_id` | integer (int64) | The custom project field ID | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `data_type` | string | Type of custom field | No | `text`, `single_select`, `number`, `date` |
| `value` | string, number, or integer | The stored value of the custom field | No | Type corresponds to `data_type` |
| `single_select_option` | object or null | Metadata about the selected option (when `data_type = single_select`) | Yes | Contains `id`, `name`, `color` |

**Edge cases & exceptions (issues):**
- Calling `GET /repos/{owner}/{repo}/issues` returns **both issues and pull requests** unless you pass `?filter=...` or filter client-side by absence of `pull_request` key.
- `state=all` is required (default is `state=open`) or closed issues are silently dropped from list results.
- `body`, `body_html`, `body_text` can all be null or empty string; treat both as "no content."
- `id` is globally unique across GitHub; `number` is only unique within one repository.
- `labels` in stored payloads in this codebase only contain `{name}` (a subset of the full label object — see stored payload examples); the full object with `id`, `color`, `default`, `description` is available via the API.
- `pull_request.merged_at` within the issue's `pull_request` key is a string date-time or null (null = not yet merged); don't confuse with the PR object's `merged_at`.
- `performed_via_github_app` is gated on app installation scope.
- `type`, `sub_issues_summary`, `issue_dependencies_summary`, `issue_field_values`, `parent_issue_url`, `pinned_comment` are Projects/org-level features and will be absent or empty on repos without them.
- `body_html` and `body_text` are only included when the request uses the `application/vnd.github.html+json` or `application/vnd.github.text+json` Accept header respectively.
- `state_reason` was introduced in 2022; older closed issues may lack it.
- The `reactions` sub-object requires `application/vnd.github.squirrel-girl-preview+json` Accept header on older API versions; it is included by default on `2022-11-28`.
- List endpoints are paginated (default 30, max 100 per page via `?per_page=`).

**Source:** https://docs.github.com/en/rest/issues/issues?apiVersion=2022-11-28

---

## pull_requests — `GET /repos/{owner}/{repo}/pulls`

Represents a GitHub Pull Request — a proposal to merge code changes from one branch into another, optionally with code review. Every PR is simultaneously an issue (same `number`-space) but the pull request endpoint returns additional merge-specific fields not present on the issues endpoint. PRs are the primary code-review and contribution unit in GitHub.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `url` | string (URI) | REST API endpoint for this pull request | No | URI | — |
| `id` | integer (int64) | Globally unique integer ID | No | — | Primary key |
| `node_id` | string | GraphQL global node ID | No | — | — |
| `html_url` | string (URI) | Web browser URL to view the PR | No | URI | Stable permalink |
| `diff_url` | string (URI) | URL for the unified diff of this PR | No | URI | Returns `.diff` format |
| `patch_url` | string (URI) | URL for the patch file | No | URI | Returns `.patch` format |
| `issue_url` | string (URI) | REST API endpoint for the corresponding issue | No | URI | Same `number` as the PR |
| `commits_url` | string (URI) | REST API endpoint listing commits in this PR | No | URI | — |
| `review_comments_url` | string (URI) | REST API endpoint for inline review comments | No | URI | — |
| `review_comment_url` | string | URL template for a single review comment | No | URI template with `{/number}` | — |
| `comments_url` | string (URI) | REST API endpoint for issue-level comments on this PR | No | URI | — |
| `statuses_url` | string (URI) | REST API endpoint for commit statuses for the head commit | No | URI | — |
| `number` | integer | PR number within the repository | No | — | Same number-space as issues; unique per repo |
| `state` | string | Current state of the PR | No | `open`, `closed` | A merged PR has `state = closed` plus `merged = true` |
| `locked` | boolean | Whether PR conversation is locked | No | — | — |
| `title` | string | PR title text | No | — | — |
| `user` | Simple User object or null | User who opened the PR | Yes | Object; see Simple User sub-table | Null for deleted accounts |
| `body` | string or null | PR description in Markdown | Yes | Markdown | Null if no description was added |
| `labels` | array of Label objects | Labels applied to the PR | No | Array; see Label sub-table | — |
| `milestone` | Milestone object or null | Milestone this PR is assigned to | Yes | Object | Null if none |
| `active_lock_reason` | string or null | Reason the PR is locked | Yes | `off-topic`, `too heated`, `resolved`, `spam` | Only present when `locked = true` |
| `created_at` | string (date-time) | ISO 8601 creation timestamp | No | `YYYY-MM-DDTHH:MM:SSZ` | — |
| `updated_at` | string (date-time) | ISO 8601 last-updated timestamp | No | `YYYY-MM-DDTHH:MM:SSZ` | Incremental cursor field. NOTE: the GitHub API has **no `since` filter** for PRs — incremental is client-side only |
| `closed_at` | string (date-time) or null | ISO 8601 close timestamp | Yes | `YYYY-MM-DDTHH:MM:SSZ` | Null for open PRs |
| `merged_at` | string (date-time) or null | ISO 8601 merge timestamp | Yes | `YYYY-MM-DDTHH:MM:SSZ` | Null for unmerged PRs |
| `assignees` | array of Simple User objects | Users assigned to this PR | No | Array | Empty if none |
| `requested_reviewers` | array of Simple User objects | Users explicitly requested as reviewers | No | Array | Empty if no pending requests |
| `requested_teams` | array of Team objects | Teams requested as reviewers | No | Array; see Team sub-table | Empty if none |
| `head` | Branch Reference object | The source branch being proposed for merge | No | Object; see Branch Reference sub-table | — |
| `base` | Branch Reference object | The target branch the PR merges into | No | Object; see Branch Reference sub-table | — |
| `_links` | Hypermedia Links object | HATEOAS links for related resources | No | Object; see _links sub-table | — |
| `author_association` | string | PR author's relationship to the repository | No | `COLLABORATOR`, `CONTRIBUTOR`, `FIRST_TIMER`, `FIRST_TIME_CONTRIBUTOR`, `MANNEQUIN`, `MEMBER`, `NONE`, `OWNER` | — |
| `auto_merge` | Auto Merge object or null | Configuration for auto-merge | No | Object; see Auto Merge sub-table | Null if auto-merge is not enabled |
| `draft` | boolean | Whether the PR is a draft (not ready for review) | Yes | — | — |
| `merged` | boolean | Whether the PR has been merged | No | — | A closed PR with `merged = false` was closed without merging |
| `mergeable` | boolean or null | Whether the PR can currently be merged without conflicts | Yes | — | Null if GitHub hasn't computed mergeability yet (async computation); may change |
| `rebaseable` | boolean or null | Whether the PR can be cleanly rebased | Yes | — | Null if not yet computed |
| `mergeable_state` | string | Detailed merge state | No | `clean`, `unstable`, `dirty`, `behind`, `blocked`, `has_hooks`, `draft`, `unknown` | Computed field; may change between requests |
| `merged_by` | Simple User object or null | User who merged the PR | Yes | Object | Null for unmerged PRs |
| `comments` | integer | Count of issue-level comments | No | — | Does not include review comments |
| `review_comments` | integer | Count of inline review comments | No | — | — |
| `maintainer_can_modify` | boolean | Whether repository maintainers can push to the PR's head branch | No | — | Relevant for cross-fork PRs |
| `commits` | integer | Count of commits in this PR | No | — | — |
| `additions` | integer | Total lines added across all files | No | — | — |
| `deletions` | integer | Total lines removed across all files | No | — | — |
| `changed_files` | integer | Count of files modified | No | — | — |

### pull_requests.head / pull_requests.base — Branch Reference (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `label` | string | Display label for the branch (format: `owner:branch`) | No | e.g. `octocat:feature-branch` |
| `ref` | string | Branch name | No | e.g. `main`, `feat/x-4` |
| `repo` | Repository object | The repository containing this branch | No | Full repository object; see Repository sub-table |
| `sha` | string | The SHA of the commit at the tip of this branch | No | 40-character hex SHA |
| `user` | Simple User object or null | Owner of the repository | Yes | — |

### pull_requests.requested_teams[*] / Team (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Team integer ID | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `name` | string | Team name | No | — |
| `slug` | string | URL-safe team identifier | No | — |
| `description` | string or null | Team description | Yes | — |
| `privacy` | string | Team privacy level | Yes | `secret`, `closed` |
| `notification_setting` | string | Team notification preference | Yes | `notifications_enabled`, `notifications_disabled` |
| `permission` | string | Team's repository permission level | No | `pull`, `triage`, `push`, `maintain`, `admin` |
| `permissions` | object | Detailed permission flags | No | `{pull, triage, push, maintain, admin}` booleans |
| `url` | string (URI) | Team API endpoint | No | — |
| `html_url` | string (URI) | Team web page URL | No | — |
| `members_url` | string | URL template for team members | No | Template |
| `repositories_url` | string (URI) | Team repositories endpoint | No | — |
| `type` | string | Team type | No | `enterprise`, `organization` |
| `organization_id` | integer | Parent org ID | Yes | — |
| `enterprise_id` | integer | Parent enterprise ID | Yes | — |
| `parent` | Team Simple object or null | Parent team (for nested teams) | Yes | — |

### pull_requests._links / Hypermedia Links (object)

Each field is a `Link` object with a single `href` string key.

| Field | Description |
|---|---|
| `self` | API URL of this PR |
| `html` | Web URL of this PR |
| `issue` | API URL of the associated issue |
| `comments` | Issue comments endpoint |
| `review_comments` | Review comments endpoint |
| `review_comment` | URL template for a single review comment |
| `commits` | Commits endpoint |
| `statuses` | Commit statuses endpoint |

### pull_requests.auto_merge (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `enabled_by` | Simple User object | User who enabled auto-merge | No | — |
| `merge_method` | string | The merge strategy to use when conditions are met | No | `merge`, `squash`, `rebase` |
| `commit_title` | string | Title for the auto-merge commit | No | — |
| `commit_message` | string | Body for the auto-merge commit | No | — |

**Edge cases & exceptions (pull_requests):**
- The `GET /repos/{owner}/{repo}/pulls` endpoint has **no server-side `since` date filter** — incremental syncing is client-side (fetch all pages, filter by `updated_at` locally). This is O(all PRs) per sync run.
- `state=all` must be passed to retrieve both open and closed PRs (default is `open` only).
- `mergeable` and `rebaseable` are computed asynchronously by GitHub after the PR is created or updated. A null value means the computation hasn't completed; retry after a short delay.
- `merged = true` with `state = closed` means the PR was merged; `merged = false` with `state = closed` means it was closed without merging.
- `draft` may not be present in older API responses (it was added in 2019); treat absence as `false`.
- `additions`, `deletions`, `changed_files`, `commits`, `review_comments` are only populated on single-PR GET (`GET /repos/{owner}/{repo}/pulls/{number}`), not on the list endpoint in some cases.
- `requested_reviewers` only contains users who have been explicitly requested but have not yet submitted a review. Once a review is submitted the user drops off this list.
- The stored payloads in this codebase contain a subset: `head`/`base` have only `{ref, sha}` (no `repo` or `label`). The full `repo` nested object is available via the API.
- Labels in stored payloads contain only `{name}`.

**Source:** https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28

---

## commits — `GET /repos/{owner}/{repo}/commits`

Represents a single Git commit in a repository, as returned by the GitHub REST API. The commit object combines Git-level metadata (author, committer, message, tree, parents, GPG signature) with GitHub-level metadata (the associated GitHub user accounts, comment count). The `/commits` list endpoint returns abbreviated objects; `GET /repos/{owner}/{repo}/commits/{ref}` returns the full object including file diffs and stats.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `sha` | string | The full 40-character hex SHA-1 hash of the commit | No | 40-char hex string | Primary key; stable unless force-pushed |
| `node_id` | string | GraphQL global node ID | No | — | — |
| `url` | string (URI) | REST API endpoint for this commit | No | URI | — |
| `html_url` | string (URI) | Web browser URL to view this commit | No | URI | — |
| `comments_url` | string (URI) | REST API endpoint for comments on this commit | No | URI | — |
| `commit` | Git Commit object | The raw Git commit metadata | No | Object; see sub-table | — |
| `author` | Simple User object or null | The GitHub user account associated with the Git author | Yes | Object; see Simple User sub-table | Null if no GitHub account matches the author email |
| `committer` | Simple User object or null | The GitHub user account associated with the Git committer | Yes | Object; see Simple User sub-table | Null if no GitHub account matches the committer email |
| `parents` | array of Parent objects | List of parent commits | No | Array; see Parents sub-table | Empty array for the initial commit; two entries for merge commits |
| `stats` | Stats object | Line-change statistics for this commit | No | Object; see Stats sub-table | Only on single-commit GET, not list |
| `files` | array of Diff Entry objects | List of files changed in this commit with per-file diff info | No | Array; see Diff Entry sub-table | Only on single-commit GET, not list; up to 300 files returned |

### commits.commit / Git Commit (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `url` | string (URI) | REST API endpoint for the raw git commit object | No | — |
| `message` | string | Full commit message text | No | The first line is the subject; subsequent lines (after a blank line) form the body |
| `comment_count` | integer | Number of comments on this commit | No | — |
| `author` | Git User object | Git-level author identity | No | Object; see Git User sub-table |
| `committer` | Git User object | Git-level committer identity | No | Object; see Git User sub-table |
| `tree` | Tree object | The root Git tree object for this commit | No | Object; see Tree sub-table |
| `verification` | Verification object | GPG/SSH signature verification metadata | No | Object; see Verification sub-table |

### commits.commit.author / commits.commit.committer — Git User (object)

These are Git-level identity records (name and email from the commit itself), distinct from GitHub user accounts.

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `name` | string | Name from the git commit | Yes | As set in git config; not validated against GitHub accounts |
| `email` | string | Email from the git commit | Yes | As set in git config |
| `date` | string (date-time) | ISO 8601 timestamp of the author/committer event | Yes | Format: `YYYY-MM-DDTHH:MM:SSZ`; this is the incremental cursor field (`commit.committer.date`) |

### commits.commit.tree (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `sha` | string | SHA of the git tree object | No | — |
| `url` | string (URI) | API endpoint for this tree | No | — |

### commits.commit.verification (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `verified` | boolean | Whether the signature has been verified by GitHub | No | — |
| `reason` | string | Explanation of verification outcome | No | `expired_key`, `not_signing_key`, `gpgverify_error`, `gpgverify_unavailable`, `unsigned`, `unknown_signature_type`, `no_user`, `unverified_email`, `bad_email`, `unknown_key`, `malformed_signature`, `invalid`, `valid` |
| `signature` | string or null | The raw signature payload (GPG or SSH signature) | Yes | Null if unsigned |
| `payload` | string or null | The content that was signed | Yes | Null if unsigned |
| `verified_at` | string (date-time) or null | Timestamp when GitHub verified the signature | Yes | ISO 8601 |

### commits.parents[*] (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `sha` | string | Parent commit SHA | No | — |
| `url` | string (URI) | API endpoint for parent commit | No | — |
| `html_url` | string (URI) | Web URL for parent commit | Yes | — |

### commits.stats (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `additions` | integer | Total lines added in this commit | Yes | — |
| `deletions` | integer | Total lines removed in this commit | Yes | — |
| `total` | integer | Total line changes (`additions + deletions`) | Yes | — |

### commits.files[*] / Diff Entry (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `sha` | string or null | Blob SHA of the file at this version | Yes | Null for deleted files |
| `filename` | string | File path relative to repository root | No | — |
| `status` | string | Type of change | No | `added`, `removed`, `modified`, `renamed`, `copied`, `changed`, `unchanged` |
| `additions` | integer | Lines added in this file | No | — |
| `deletions` | integer | Lines removed in this file | No | — |
| `changes` | integer | Total line changes (`additions + deletions`) | No | — |
| `blob_url` | string (URI) | URL to the blob at this commit | No | — |
| `raw_url` | string (URI) | URL to the raw file content | No | — |
| `contents_url` | string (URI) | API endpoint for the file contents | No | — |
| `patch` | string or null | Unified diff patch | Yes | Null for binary files or files exceeding GitHub's diff size limit |
| `previous_filename` | string or null | Previous path (for renamed files) | Yes | Only present when `status = renamed` |

**Edge cases & exceptions (commits):**
- The primary key is `sha`, not `id`. `sha` changes on a force-push (branch rewrite) — incremental state based on SHA may miss or double-count force-pushed commits.
- `stats` and `files` are only returned by the single-commit GET (`/commits/{ref}`), not the list endpoint (`/commits`).
- The `files` array is capped at 300 files; commits changing more files will have a truncated array.
- `patch` is null for binary files or diffs exceeding GitHub's 20,000-line limit.
- `author` and `committer` at the top level are GitHub user accounts (matched by email); `commit.author` and `commit.committer` are raw Git identity strings. These can differ (a commit by an external contributor may have no matching GitHub account).
- The cursor field is `commit.committer.date` (a nested path); the stored payloads in this codebase expose this as `committed_date` at the top level (a flattened copy).
- Merge commits have two entries in `parents`; octopus merge commits may have more than two.
- `verification.reason = unsigned` is normal for the vast majority of commits; GPG/SSH signing is opt-in.

**Source:** https://docs.github.com/en/rest/commits/commits?apiVersion=2022-11-28

---

## comments — `GET /repos/{owner}/{repo}/issues/comments`

Represents a comment on a GitHub Issue or Pull Request (issue-level, not inline review comments). Issue comments appear in the chronological thread of an issue or PR's conversation tab. They are distinct from pull request review comments (which are attached to specific lines of code) and commit comments (which are attached to a specific commit SHA).

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer (int64) | Globally unique integer ID for this comment | No | — | Primary key |
| `node_id` | string | GraphQL global node ID | No | — | — |
| `url` | string (URI) | REST API endpoint for this comment | No | URI | — |
| `html_url` | string (URI) | Web browser URL to view this comment (links to the parent issue/PR at the comment anchor) | No | URI | — |
| `body` | string or null | Comment text in Markdown | Yes | Markdown | Null if the comment has no body (edge case with app-created comments) |
| `body_text` | string or null | Plain-text version of `body` | Yes | Plain text | Only included with the `text+json` Accept header |
| `body_html` | string or null | HTML-rendered version of `body` | Yes | HTML | Only included with the `html+json` Accept header |
| `user` | Simple User object or null | User who posted the comment | Yes | Object; see Simple User sub-table | Null for deleted accounts |
| `created_at` | string (date-time) | ISO 8601 creation timestamp | No | `YYYY-MM-DDTHH:MM:SSZ` | — |
| `updated_at` | string (date-time) | ISO 8601 last-edit timestamp | No | `YYYY-MM-DDTHH:MM:SSZ` | Incremental cursor field |
| `issue_url` | string (URI) | API endpoint for the parent issue or PR this comment belongs to | No | URI | Use this to join comments back to their parent issue/PR |
| `author_association` | string or null | How the commenter is associated with the repository | Yes | `COLLABORATOR`, `CONTRIBUTOR`, `FIRST_TIMER`, `FIRST_TIME_CONTRIBUTOR`, `MANNEQUIN`, `MEMBER`, `NONE`, `OWNER` | — |
| `performed_via_github_app` | GitHub App object or null | App that created the comment (if bot-authored) | Yes | Object; see GitHub App sub-table | Null for human-written comments |
| `reactions` | Reaction Rollup object | Emoji reaction counts on this comment | No | Object; see Reaction Rollup sub-table | — |
| `pin` | Pinned Issue Comment object or null | Pin status if this comment is pinned to the issue | Yes | Object | Only present if comment is pinned |

### comments.performed_via_github_app / GitHub App (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | App integer ID | No | — |
| `slug` | string | URL-safe app identifier | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `client_id` | string | OAuth client ID | No | — |
| `owner` | Simple User or Enterprise object | Owner of the app | No | — |
| `name` | string | App name | No | — |
| `description` | string or null | App description | Yes | — |
| `external_url` | string (URI) | App homepage URL | No | — |
| `html_url` | string (URI) | App install URL | No | — |
| `created_at` | string (date-time) | App creation timestamp | No | ISO 8601 |
| `updated_at` | string (date-time) | App last update timestamp | No | ISO 8601 |
| `permissions` | object | Map of permission categories to access levels | No | Keys are categories (e.g. `issues`, `contents`); values are `read` or `write` |
| `events` | array of strings | Events the app subscribes to | No | e.g. `["push", "pull_request"]` |
| `installations_count` | integer | Number of installations | No | — |

**Edge cases & exceptions (comments):**
- `issue_url` points to the REST API URL of the parent issue/PR — parse `{number}` from the URL path to join to the `issues` or `pull_requests` stream.
- `GET /repos/{owner}/{repo}/issues/comments` returns ALL issue and PR comments for the repo (cross-cutting). To fetch comments for a specific issue use `GET /repos/{owner}/{repo}/issues/{issue_number}/comments`.
- `body` can be null for comments created by GitHub Apps that post structured data without a text body.
- `updated_at` changes when the comment text is edited; a comment deletion removes it from future API responses entirely (no soft-delete).
- `reactions` requires the `squirrel-girl-preview` Accept header on API versions prior to `2022-11-28`; included by default on current version.
- Stored payloads in this codebase contain: `id`, `node_id`, `body`, `user.{id,login}`, `created_at`, `updated_at`, `issue_url`, `author_association`. Fields `reactions`, `performed_via_github_app`, `html_url`, `url`, `body_html`, `body_text` are available from the API but not stored.

**Source:** https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28

---

## events — `GET /repos/{owner}/{repo}/events`

Represents a single entry in a repository's activity event stream. Events capture significant actions taken by users or bots on the repository — pushes, issues opened/closed, PRs opened/merged, stars, forks, comments, etc. Events are ephemeral: GitHub retains only the **most recent ~300 events** per repository, covering at most **30 days** of history. The `payload` sub-object has a different schema for each event type.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique event ID (as a **string**, not integer) | No | Numeric string (e.g. `"8000000"`) | Primary key; stored as string — do NOT cast to integer (overflow risk) |
| `type` | string or null | Event type classifier | Yes | See event type enum below | Null in rare cases (unknown event type) |
| `actor` | Actor object | The user or bot that triggered the event | No | Object; see Actor sub-table | — |
| `repo` | Repository Reference object | The repository the event occurred in | No | Object; see Repo Reference sub-table | — |
| `org` | Actor object or null | Organization context for the event (if applicable) | Yes | Object; same schema as Actor | Null for personal repo events |
| `payload` | object | Event-specific data; shape varies by `type` | No | Object; see per-type payload tables below | An empty object `{}` for event types with no payload (e.g. PublicEvent) |
| `public` | boolean | Whether the event is publicly visible | No | — | Always `true` for public repos |
| `created_at` | string (date-time) or null | ISO 8601 timestamp when the event occurred | Yes | `YYYY-MM-DDTHH:MM:SSZ` | The incremental cursor field; occasionally null |

### events.actor / Actor (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Actor's integer user ID | No | — |
| `login` | string | Actor's GitHub username | No | — |
| `display_login` | string | Optional display name (may differ from login for bots) | No | — |
| `gravatar_id` | string or null | Gravatar identifier | Yes | — |
| `url` | string (URI) | Actor's API endpoint | No | — |
| `avatar_url` | string (URI) | Actor's avatar image URL | No | — |

### events.repo / Repository Reference (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Repository integer ID | No | — |
| `name` | string | Repository full name in `owner/repo` format | No | — |
| `url` | string (URI) | Repository API endpoint | No | — |

### events.payload — per event-type schemas

The `payload` shape is entirely determined by `type`. The following are all documented event types:

**CommitCommentEvent** — A comment was made on a commit.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | Always `created` |
| `comment` | Commit Comment object | Full commit comment (body, user, path, line, commit_id, etc.) |

**CreateEvent** — A branch, tag, or repository was created.
| Payload Field | Type | Description |
|---|---|---|
| `ref` | string | The name of the branch or tag; null if `ref_type = repository` |
| `ref_type` | string | `branch`, `tag`, or `repository` |
| `full_ref` | string | Fully-qualified ref (e.g. `refs/heads/main`) |
| `master_branch` | string | Repository's default branch name at time of event |
| `description` | string or null | Repository description at time of event |
| `pusher_type` | string | `user` or a deploy key |

**DeleteEvent** — A branch or tag was deleted.
| Payload Field | Type | Description |
|---|---|---|
| `ref` | string | The branch or tag name that was deleted |
| `ref_type` | string | `branch` or `tag` |
| `full_ref` | string | Fully-qualified ref |
| `pusher_type` | string | `user` or a deploy key |

**DiscussionEvent** — A repository discussion was created or modified.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `created`, `edited`, `deleted`, etc. |
| `discussion` | Discussion object | Full discussion object (title, body, state, category, labels, etc.) |

**ForkEvent** — A repository was forked.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | Always `forked` |
| `forkee` | Repository object | The newly created fork repository |

**GollumEvent** — A wiki page was created or modified.
| Payload Field | Type | Description |
|---|---|---|
| `pages` | array of Page objects | Modified wiki pages |

Each page object:
| Field | Type | Description |
|---|---|---|
| `page_name` | string | Wiki page slug |
| `title` | string | Page title |
| `summary` | string or null | Optional update note |
| `action` | string | `created` or `edited` |
| `sha` | string | Latest commit SHA for this page |
| `html_url` | string | Web URL for the page |

**IssueCommentEvent** — A comment was made on an issue or PR.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `created` |
| `issue` | Issue object | The parent issue/PR |
| `comment` | Issue Comment object | The comment |

**IssuesEvent** — An issue was opened, closed, labeled, assigned, etc.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `opened`, `closed`, `edited`, `reopened`, `assigned`, `unassigned`, `labeled`, `unlabeled` |
| `issue` | Issue object | The full issue |
| `assignee` | Simple User object or null | User assigned or unassigned (for `assigned`/`unassigned` actions) |
| `assignees` | array of Simple User | All current assignees |
| `label` | Label object or null | Label added or removed (for `labeled`/`unlabeled` actions) |
| `labels` | array of Label | All current labels |

**MemberEvent** — A collaborator was added or removed.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `added` or `deleted` |
| `member` | Simple User object | The collaborator affected |

**PublicEvent** — A private repository was made public. Payload is an empty object `{}`.

**PullRequestEvent** — A PR was opened, closed, merged, or labeled.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `opened`, `closed`, `merged`, `reopened`, `assigned`, `unassigned`, `labeled`, `unlabeled`, `synchronize` |
| `number` | integer | PR number |
| `pull_request` | Pull Request Minimal object | Abbreviated PR with head/base branch refs and SHAs |
| `assignee` | Simple User or null | User assigned/unassigned |
| `assignees` | array of Simple User | All current assignees |
| `label` | Label or null | Label added/removed |
| `labels` | array of Label | All current labels |

**PullRequestReviewEvent** — A PR review was submitted, edited, or dismissed.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `created`, `updated`, `dismissed` |
| `pull_request` | Pull Request Minimal object | Associated PR |
| `review` | Review object | Review state, commit SHA, body, submitted_at, html_url |

**PullRequestReviewCommentEvent** — An inline review comment was added to a PR diff.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `created`, `edited`, `deleted` |
| `pull_request` | Pull Request Minimal object | Associated PR |
| `comment` | object | Review comment with `diff_hunk`, `path`, `position`, `commit_id`, `body`, `reactions`, timestamps |

**PushEvent** — Commits were pushed to a branch.
| Payload Field | Type | Description |
|---|---|---|
| `repository_id` | integer | Repository integer ID |
| `push_id` | integer | Unique push transaction ID |
| `ref` | string | Full git ref pushed to (e.g. `refs/heads/main`) |
| `head` | string | SHA of the most recent commit after the push |
| `before` | string | SHA of the most recent commit before the push |

**ReleaseEvent** — A release was published, created, edited, or deleted.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | `published`, `created`, `edited`, `deleted`, `prereleased`, `released` |
| `release` | Release object | Full release object (tag_name, body, assets, etc.) |

**WatchEvent** — A user starred the repository.
| Payload Field | Type | Description |
|---|---|---|
| `action` | string | Always `started` |

**Edge cases & exceptions (events):**
- `id` is a **string** (numeric string), not an integer. Parsing as a 64-bit integer is safe but the API spec explicitly types it as string.
- GitHub retains only ~300 events per repository with a maximum age of 30 days. Polling more frequently than every few minutes is needed to avoid gaps.
- `created_at` can be null (rare edge case for very old events).
- The `payload` object is an empty `{}` for `PublicEvent`; code must handle this gracefully.
- No `since` filter is available — incremental syncing is done client-side by comparing `created_at` to the last cursor.
- Events are available only via polling (`ETag` + `X-Poll-Interval` response headers for efficient polling).
- Stored payloads in this codebase contain: `id`, `type`, `actor.login`, `repo.name`, `public`, `created_at`, and `payload` (which is stored as `{}` empty in the current seed data).
- `org` is only present for organization-owned repository events.

**Source:** https://docs.github.com/en/rest/activity/events?apiVersion=2022-11-28 and https://docs.github.com/en/rest/using-the-rest-api/github-event-types

---

## releases — `GET /repos/{owner}/{repo}/releases`

Represents a GitHub Release — a deployable, versioned snapshot of a repository associated with a Git tag. Releases include release notes, binary assets, and metadata about whether the release is a draft or pre-release. They are commonly used to publish software versions to users.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `url` | string (URI) | REST API endpoint for this release | No | URI | — |
| `html_url` | string (URI) | Web browser URL for this release | No | URI | — |
| `assets_url` | string (URI) | REST API endpoint to list release assets | No | URI | — |
| `upload_url` | string | Upload endpoint (RFC 6570 URI template) for attaching assets | No | URI template with `{?name,label}` suffix | Use to upload binary assets to this release |
| `tarball_url` | string (URI) or null | Direct download URL for source code as `.tar.gz` | Yes | URI | Null for draft releases |
| `zipball_url` | string (URI) or null | Direct download URL for source code as `.zip` | Yes | URI | Null for draft releases |
| `id` | integer | Unique release integer ID | No | — | Primary key |
| `node_id` | string | GraphQL global node ID | No | — | — |
| `tag_name` | string | The Git tag associated with this release | No | e.g. `v2.2.1` | The "version" identifier for the release |
| `target_commitish` | string | The commit SHA, branch, or tag name that the release was created from | No | SHA-1 or branch/tag name | Often `main` or a full commit SHA |
| `name` | string or null | The human-readable title of the release | Yes | — | Null when no name was set |
| `body` | string or null | Release notes in Markdown format | Yes | Markdown | Null if no notes were written |
| `draft` | boolean | Whether this is a draft release (not publicly visible) | No | — | Draft releases do not notify subscribers |
| `prerelease` | boolean | Whether this is marked as a pre-release | No | — | Displayed with "Pre-release" label in the UI |
| `immutable` | boolean | Whether the release has been marked immutable (cannot be edited) | Yes | — | An enterprise feature |
| `created_at` | string (date-time) | ISO 8601 timestamp when the release was created | No | `YYYY-MM-DDTHH:MM:SSZ` | — |
| `published_at` | string (date-time) or null | ISO 8601 timestamp when the release was published (made public) | Yes | `YYYY-MM-DDTHH:MM:SSZ` | Null for draft releases |
| `updated_at` | string (date-time) or null | ISO 8601 timestamp of last modification | Yes | `YYYY-MM-DDTHH:MM:SSZ` | — |
| `author` | Simple User object | The GitHub user who created the release | No | Object; see Simple User sub-table | — |
| `assets` | array of Release Asset objects | Binary files attached to this release | No | Array; see Release Asset sub-table | Empty array if no assets uploaded |
| `body_html` | string or null | HTML-rendered version of `body` | Yes | HTML | Only returned with `html+json` Accept header |
| `body_text` | string or null | Plain-text version of `body` | Yes | Plain text | Only returned with `text+json` Accept header |
| `mentions_count` | integer or null | Count of `@mentions` in the release body | Yes | — | — |
| `discussion_url` | string (URI) or null | URL of a linked GitHub Discussion | Yes | URI | Only present when the release has a linked discussion |
| `reactions` | Reaction Rollup object | Emoji reaction counts on the release | No | Object; see Reaction Rollup sub-table | — |

### releases.assets[*] / Release Asset (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `url` | string (URI) | REST API endpoint for this asset | No | — |
| `browser_download_url` | string (URI) | Direct download URL (for browsers/HTTP clients) | No | — |
| `id` | integer | Asset integer ID | No | — |
| `node_id` | string | GraphQL node ID | No | — |
| `name` | string | Asset filename | No | e.g. `myapp-v2.0.0-linux.tar.gz` |
| `label` | string or null | Custom label for this asset | Yes | — |
| `state` | string | Upload status | No | `uploaded` (complete), `open` (upload in progress) |
| `content_type` | string | MIME type of the asset | No | e.g. `application/zip`, `application/octet-stream` |
| `size` | integer | File size in bytes | No | — |
| `digest` | string or null | Checksum/digest of the file | Yes | Format varies; e.g. `sha256:abc123…` |
| `download_count` | integer | Total number of times this asset has been downloaded | No | — |
| `created_at` | string (date-time) | Upload creation timestamp | No | ISO 8601 |
| `updated_at` | string (date-time) | Last modification timestamp | No | ISO 8601 |
| `uploader` | Simple User object or null | User who uploaded this asset | Yes | Null for API-automated uploads |

**Edge cases & exceptions (releases):**
- `releases` is a **full-refresh** stream in this codebase — there is no reliable incremental cursor. `created_at` and `published_at` can be used as a coarse cursor but the API offers no `since` filter for releases.
- Draft releases (`draft = true`) are only visible to users with push/admin access to the repository. `tarball_url` and `zipball_url` are null for drafts.
- A release can exist without any assets; `assets` will be an empty array.
- `tag_name` is commonly used as the human-readable version identifier (e.g. `v2.2.1`) but is not guaranteed to follow SemVer.
- `target_commitish` is frequently a branch name (e.g. `main`) rather than a SHA; the actual commit SHA requires a separate tag lookup.
- Asset `state = open` means an upload is in progress; assets in this state should not be used.
- `body` often contains auto-generated "What's Changed" notes (a GitHub feature); may be very long.
- No stored payload examples exist for `releases` in this codebase's current seed data.

**Source:** https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28

---

## repositories — `GET /repos/{owner}/{repo}`

Represents a single GitHub repository — the fundamental container for code, issues, PRs, and all related content. The repository object is very large, containing both read-only statistics and configuration settings (many of which are permission-gated). This stream is full-refresh (no incremental cursor).

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer (int64) | Globally unique repository integer ID | No | — | Primary key; stable across renames |
| `node_id` | string | GraphQL global node ID | No | — | — |
| `name` | string | Repository name (without owner prefix) | No | — | Can change (renamed) |
| `full_name` | string | `owner/name` format | No | e.g. `jiffyshirts/checkout-svc` | Can change if owner or name changes |
| `private` | boolean | Whether the repository is private | No | — | — |
| `owner` | Simple User object | Repository owner (user or organization) | No | Object; see Simple User sub-table | — |
| `html_url` | string (URI) | Web browser URL for this repository | No | URI | — |
| `description` | string or null | Short description of the repository | Yes | Max 350 characters | — |
| `fork` | boolean | Whether this repository is a fork of another | No | — | — |
| `url` | string (URI) | REST API endpoint for this repository | No | URI | — |
| `created_at` | string (date-time) or null | ISO 8601 creation timestamp | Yes | `YYYY-MM-DDTHH:MM:SSZ` | — |
| `updated_at` | string (date-time) or null | ISO 8601 timestamp of last settings/metadata change | Yes | `YYYY-MM-DDTHH:MM:SSZ` | Does NOT update on new commits; use `pushed_at` for that |
| `pushed_at` | string (date-time) or null | ISO 8601 timestamp of the most recent commit push | Yes | `YYYY-MM-DDTHH:MM:SSZ` | — |
| `homepage` | string (URI) or null | Project website URL | Yes | URI | — |
| `size` | integer | Repository size in kilobytes (approximate) | No | KB | Includes all history |
| `stargazers_count` | integer | Number of stars | No | — | Also aliased as `watchers` in some responses |
| `watchers_count` | integer | Number of watchers | No | — | — |
| `language` | string or null | Primary programming language (determined by byte count) | Yes | — | Null if no code committed |
| `forks_count` | integer | Number of forks | No | — | Also aliased as `forks` |
| `open_issues_count` | integer | Number of open issues and PRs combined | No | — | Also aliased as `open_issues` |
| `default_branch` | string | Name of the default branch | No | e.g. `main`, `master` | — |
| `visibility` | string | Access level | No | `public`, `private`, `internal` | `internal` is for GitHub Enterprise repos visible to org members |
| `archived` | boolean | Whether the repository is archived (read-only) | No | — | — |
| `disabled` | boolean | Whether the repository has been disabled | No | — | — |
| `has_issues` | boolean | Whether the Issues feature is enabled | No | — | Default: true |
| `has_projects` | boolean | Whether the Projects feature is enabled | No | — | Default: true |
| `has_wiki` | boolean | Whether the Wiki feature is enabled | No | — | Default: true |
| `has_pages` | boolean | Whether GitHub Pages is enabled | No | — | — |
| `has_discussions` | boolean | Whether GitHub Discussions is enabled | No | — | Default: false |
| `has_pull_requests` | boolean | Whether pull requests are enabled | No | — | Default: true |
| `is_template` | boolean | Whether this repo can be used as a template | No | — | Default: false |
| `pull_request_creation_policy` | string | Who can create PRs | No | `all`, `collaborators_only` | — |
| `allow_forking` | boolean | Whether forking is allowed (public repos) | No | — | — |
| `allow_squash_merge` | boolean | Whether squash-merge PRs is allowed | No | — | Default: true |
| `allow_merge_commit` | boolean | Whether regular merge commits are allowed | No | — | Default: true |
| `allow_rebase_merge` | boolean | Whether rebase-merge PRs is allowed | No | — | Default: true |
| `allow_auto_merge` | boolean | Whether auto-merge is enabled for PRs | No | — | Default: false |
| `delete_branch_on_merge` | boolean | Whether head branches are auto-deleted after merge | No | — | Default: false |
| `allow_update_branch` | boolean | Whether PRs from forks can be updated | No | — | Default: false |
| `web_commit_signoff_required` | boolean | Whether commits via web UI must be signed off | No | — | Default: false |
| `squash_merge_commit_title` | string or null | Commit title format for squash merges | Yes | `PR_TITLE`, `COMMIT_OR_PR_TITLE` | — |
| `squash_merge_commit_message` | string or null | Commit message format for squash merges | Yes | `PR_BODY`, `COMMIT_MESSAGES`, `BLANK` | — |
| `merge_commit_title` | string or null | Commit title format for merge commits | Yes | `PR_TITLE`, `MERGE_MESSAGE` | — |
| `merge_commit_message` | string or null | Commit message format for merge commits | Yes | `PR_BODY`, `PR_TITLE`, `BLANK` | — |
| `use_squash_pr_title_as_default` | boolean or null | Deprecated: use `squash_merge_commit_title` instead | Yes | — | Legacy field |
| `topics` | array of strings | Repository topic tags | No | Array of lowercase strings | — |
| `custom_properties` | object | Custom metadata key-value pairs (org-defined) | No | Dynamic key-value map | Keys and values are org-defined; shape is dynamic |
| `forks` | integer | Fork count (alias for `forks_count`) | No | — | — |
| `open_issues` | integer | Open issues + PRs count (alias for `open_issues_count`) | No | — | — |
| `watchers` | integer | Watcher count (alias for `watchers_count`) | No | — | — |
| `subscribers_count` | integer | Number of users watching (receiving notifications) | No | — | May differ from `watchers_count` |
| `network_count` | integer | Size of the repository network (forks + source) | No | — | — |
| `license` | License Simple object or null | License applied to the repository | Yes | Object; see License sub-table | Null if no license file detected |
| `code_of_conduct` | Code of Conduct object or null | Detected code of conduct | Yes | Object; see CoC sub-table | — |
| `parent` | Repository object or null | For forks: the repository this was forked from | Yes | Nested repository object | Null for non-forks |
| `source` | Repository object or null | For forks: the original root source repository | Yes | Nested repository object | Null for non-forks; differs from `parent` in fork chains |
| `template_repository` | Repository object or null | Source template (if created from a template) | Yes | Nested repository object | — |
| `organization` | Simple User object or null | The organization that owns this repo | Yes | Object | Null for user-owned repos |
| `permissions` | Permissions object | The authenticated user's permissions on this repo | No | Object; see Permissions sub-table | Permission-gated; only present when authenticated |
| `role_name` | string | The authenticated user's role name | No | e.g. `admin`, `write`, `read` | — |
| `temp_clone_token` | string or null | Temporary token for cloning (internal use) | Yes | — | — |
| `security_and_analysis` | Security Analysis object or null | Security feature status | Yes | Object; see Security sub-table | Requires admin permission |
| `anonymous_access_enabled` | boolean or null | Whether anonymous git access is enabled | Yes | — | Enterprise only |
| `code_search_index_status` | object or null | Code search indexing status | Yes | `{lexical_search_ok: boolean, lexical_commit_sha: string}` | — |
| `starred_at` | string (date-time) or null | When the authenticated user starred this repo (contextual) | Yes | ISO 8601 | Only present in starred-repo list responses |
| `master_branch` | string or null | Legacy field for default branch (deprecated; use `default_branch`) | Yes | — | — |

#### Repository URL fields (all string URI, all non-nullable)

The following URL template and endpoint fields are returned on the repository object. All are string type; templates include `{/variable}` placeholders:

`archive_url`, `assignees_url`, `blobs_url`, `branches_url`, `collaborators_url`, `comments_url`, `commits_url`, `compare_url`, `contents_url`, `contributors_url`, `deployments_url`, `downloads_url`, `events_url`, `forks_url`, `git_commits_url`, `git_refs_url`, `git_tags_url`, `git_url`, `hooks_url`, `issue_comment_url`, `issue_events_url`, `issues_url`, `keys_url`, `labels_url`, `languages_url`, `merges_url`, `milestones_url`, `notifications_url`, `pulls_url`, `releases_url`, `ssh_url`, `stargazers_url`, `statuses_url`, `subscribers_url`, `subscription_url`, `svn_url`, `tags_url`, `teams_url`, `trees_url`, `clone_url`, `mirror_url` (nullable).

### repositories.license / License Simple (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `key` | string | SPDX license identifier (lowercase) | No | e.g. `mit`, `apache-2.0` |
| `name` | string | License full name | No | e.g. `MIT License` |
| `spdx_id` | string or null | Standardized SPDX identifier | Yes | e.g. `MIT` |
| `url` | string (URI) or null | API endpoint for license details | Yes | — |
| `node_id` | string | GraphQL node ID | No | — |
| `html_url` | string (URI) or null | License web page URL | Yes | — |

### repositories.code_of_conduct (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `key` | string | Code of conduct identifier | No | e.g. `contributor_covenant` |
| `name` | string | Display name | No | e.g. `Contributor Covenant` |
| `url` | string (URI) | API endpoint | No | — |
| `body` | string | Full text of the code of conduct | No | — |
| `html_url` | string (URI) or null | Web page URL | Yes | — |

### repositories.permissions (object)

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `admin` | boolean | Whether user has admin permission | No | — |
| `maintain` | boolean | Whether user has maintain permission | No | — |
| `push` | boolean | Whether user has push (write) permission | No | — |
| `triage` | boolean | Whether user has triage permission | No | — |
| `pull` | boolean | Whether user has pull (read) permission | No | — |

### repositories.security_and_analysis (object)

Each feature field is an object with a single `status` field:

| Feature | `status` values | Notes |
|---|---|---|
| `advanced_security` | `enabled`, `disabled` | GitHub Advanced Security (GHAS) |
| `code_security` | `enabled`, `disabled` | Code scanning |
| `dependabot_security_updates` | `enabled`, `disabled` | Automated dependency update PRs |
| `secret_scanning` | `enabled`, `disabled` | Secret scanning in code |
| `secret_scanning_push_protection` | `enabled`, `disabled` | Block pushes containing secrets |
| `secret_scanning_non_provider_patterns` | `enabled`, `disabled` | Custom/non-provider secret patterns |
| `secret_scanning_ai_detection` | `enabled`, `disabled` | AI-powered secret detection |
| `secret_scanning_delegated_alert_dismissal` | `enabled`, `disabled` | Delegated dismissal workflow |
| `secret_scanning_delegated_bypass` | `enabled`, `disabled` | Bypass policy for push protection |
| `secret_scanning_delegated_bypass_options` | object | `{reviewers: [{reviewer_id, reviewer_type, mode}]}` |

**Edge cases & exceptions (repositories):**
- `repositories` is a full-refresh stream — no incremental cursor is available.
- Many fields (`permissions`, `security_and_analysis`, `temp_clone_token`, `role_name`, `allow_*`, merge commit settings) are **permission-gated**: they require admin or push access. They will be absent or null for read-only tokens.
- `custom_properties` shape is entirely org-defined and varies per organization — it is a dynamic key-value map, not a fixed schema.
- `updated_at` tracks repository metadata changes (name, description, settings), NOT code changes. Use `pushed_at` to detect new commits.
- `size` is in kilobytes and is approximate (GitHub computes it periodically, not in real time).
- `stargazers_count` and `watchers_count` are the same statistic in different context (`watchers` in GitHub's original model meant starring).
- For forks, `parent` is the immediate parent and `source` is the network root. They differ in fork-of-fork chains.
- No stored payload examples exist for `repositories` in this codebase's current seed data.
- `master_branch` is a legacy alias for `default_branch`; prefer `default_branch`.

**Source:** https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28

---

## Cross-object relationships & identifiers

| Relationship | Mechanism | Notes |
|---|---|---|
| Issue ↔ Pull Request | Issues and PRs share `number` within a repo; a PR is also an issue with a `pull_request` sub-object | PRs appear in `/issues` list; filter on presence of `pull_request` key |
| Comment → Issue/PR | `comment.issue_url` is the API URL of the parent issue/PR; extract `number` from URL path | — |
| Commit → PR | PR payload includes `head.sha` and `base.sha`; not a direct FK to commit list | Use `/repos/{owner}/{repo}/pulls/{number}/commits` to enumerate |
| Release → Tag | `release.tag_name` references a git tag; `release.target_commitish` is the source SHA or branch | Tag SHAs require a separate `/git/ref/tags/{tag}` lookup |
| Event → Actor | `event.actor.id` and `event.actor.login` are the same user object as Simple User elsewhere | — |
| Event → Repo | `event.repo.name` is `owner/repo` and `event.repo.id` matches `repository.id` | — |
| User (Simple User) | `user.id` is stable across username renames; `user.login` can change | Always join on `user.id` not `login` |
| Label across streams | Labels have a stable `id` (integer); `name` and `color` can change | In stored payloads only `name` is retained |
| Milestone across streams | `milestone.id` is stable within a repo | `milestone.number` is also unique per repo |

---

## Integration-wide exceptions, gotchas & dynamic fields

**API versioning:** Pass `GitHub-Api-Version: 2022-11-28` header on every request. GitHub changes default behavior of new API versions; without the version header behavior may differ.

**Authentication scope gates:** Many fields are only returned for tokens with appropriate scopes. A fine-grained PAT with `contents: read` only will NOT return `permissions`, `security_and_analysis`, or admin-level merge settings on repositories.

**Issues vs Pull Requests namespace overlap:** `GET /repos/{owner}/{repo}/issues` returns BOTH issues and PRs. Always pass `state=all` to avoid silently dropping closed items. Filter on `pull_request` key presence to disambiguate.

**Events ephemeral retention:** Only ~300 events per repo, max 30 days. Any sync gap longer than a few days risks missing events permanently.

**No `since` filter for pull requests:** The `/pulls` endpoint has no server-side date filter. Incremental sync must fetch all pages and filter client-side — O(N_total_PRs) per run for active repositories.

**Commit SHA mutability:** Git commit SHAs change on force-push. An incremental cursor based on SHA can produce gaps or duplicates after a branch rewrite. Track by `sha` but be aware it is not immutable.

**Stored subset vs full API object:** The payloads stored in `integration_raw` for this codebase are a subset of the full API response. For issues: `labels` are stored as `[{name}]` only; `reactions`, `timeline_url`, `events_url`, `repository`, `type`, `sub_issues_summary`, `issue_dependencies_summary` are absent. For comments: `html_url`, `url`, `reactions`, `performed_via_github_app` are absent. For commits: `stats` is stored at top level but `files` (diff entries) are not stored. For events: `payload` is currently stored as `{}` (empty) in the seed data. For PRs: `head`/`base` contain only `{ref, sha}` in stored data.

**GitHub App fields:** `performed_via_github_app` on issues and comments is permission-gated (app must be installed) and only present for bot/app-authored content.

**`node_id` (GraphQL IDs):** All objects carry `node_id` for use with the GraphQL API. The format is base64-encoded and encodes the type and integer ID.

**Reactions fields:** The `+1` and `-1` JSON keys in Reaction Rollup objects are literal strings (with `+`/`-` characters) — they are not standard identifiers. Some JSON parsers may require special handling.

**Rate limits:** GitHub REST API enforces: 5,000 requests/hour for authenticated PATs; 60/hour unauthenticated. Secondary rate limits apply to write-heavy or search endpoints. The `X-RateLimit-*` headers report current state.

**Pagination:** All list endpoints use link-header pagination (`Link: <url>; rel="next"`). Default page size is 30; max is 100 via `?per_page=100`.

**Conditional requests / polling:** `ETag` and `Last-Modified` headers on event endpoints. The `X-Poll-Interval` header on the events endpoint specifies minimum polling frequency in seconds.

**`state=all` is mandatory:** For issues AND pull requests, the default filter is `state=open`. Without `state=all`, closed items are silently excluded.

---

## Sources

- Issues: https://docs.github.com/en/rest/issues/issues?apiVersion=2022-11-28
- Pull Requests: https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28
- Commits: https://docs.github.com/en/rest/commits/commits?apiVersion=2022-11-28
- Comments (Issue Comments): https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28
- Events: https://docs.github.com/en/rest/activity/events?apiVersion=2022-11-28
- Event Types Reference: https://docs.github.com/en/rest/using-the-rest-api/github-event-types
- Releases: https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28
- Repositories: https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28
- Labels: https://docs.github.com/en/rest/issues/labels?apiVersion=2022-11-28
- Pull Request Reviews: https://docs.github.com/en/rest/pulls/reviews?apiVersion=2022-11-28
- GitHub Apps: https://docs.github.com/en/rest/apps/apps?apiVersion=2022-11-28
- GitHub REST API root: https://docs.github.com/en/rest
