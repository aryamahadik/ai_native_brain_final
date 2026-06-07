# Slack — API Data Schema

> **Product overview.** Slack is a team messaging and collaboration platform. The **Web API** (`https://slack.com/api/<method>`) is a JSON-over-HTTPS REST API that accepts requests with an OAuth 2.0 Bearer token (bot token `xoxb-*` or user token `xoxp-*`) in the `Authorization` header. The API is versioned implicitly; Slack deprecates individual methods rather than bumping a base version. **Rate limits** are tier-based (Tier 1 = 1 req/min, Tier 2 = 20 req/min, Tier 3 = 50 req/min, Tier 4 = 100 req/min); non-Marketplace apps calling `conversations.history` and `conversations.replies` are capped at Tier 1 (1 req/min). All responses are `application/json`; failures return `"ok": false` with an `"error"` string. **Object model:** a **Workspace** (team) contains **Channels** (public, private, DMs, MPDMs); each channel contains **Messages** (which may carry threads, files, attachments, blocks, reactions); the workspace has **Users** (humans, bots, app-users) with rich profiles. **Access logs** record per-user device/IP login events and are only available on paid plans.

---

## channels — `GET conversations.list`

Represents a Slack conversation: a public channel, private channel, direct message (DM), or multi-person DM (MPIM). `conversations.list` returns a **limited** channel object; `conversations.info` returns a **full** channel object with additional fields. Both are documented below.

**Stored payload subset (verified from `integration_raw` where `stream='channels'`):** `id`, `name`, `is_private`, `is_archived`, `is_channel`, `created` (Unix epoch integer), `num_members`, `topic.value`, `is_channel` — this is a significantly reduced subset of the full API response.

### channels — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique channel/conversation identifier | no | `C`-prefixed for channels; `D`-prefixed for DMs; `G`-prefixed for legacy private groups | Primary key. Stable — never changes even if the channel is renamed. |
| `name` | string | Channel name without a leading `#` | yes (absent for DMs) | lowercase letters, numbers, hyphens, underscores | Subject to change via rename. Use `id` as the stable key. |
| `name_normalized` | string | Normalized version of `name` (ASCII-folded) | yes | | May differ from `name` for channels with international characters. |
| `is_channel` | boolean | `true` if this is a standard public channel | no | | For private channels created after March 2021, this is also `true`. Pre-March-2021 private channels return `false` here and `true` on `is_group`. |
| `is_group` | boolean | `true` if this is a private channel created **before** March 2021 | no | | Legacy distinction. Modern private channels have `is_channel=true, is_private=true`. |
| `is_im` | boolean | `true` if this is a 1:1 direct message | no | | |
| `is_mpim` | boolean | `true` if this is a multi-person direct message (unnamed private conversation between ≥2 users) | no | | |
| `is_private` | boolean | `true` if the channel is private (including DMs and MPDMs) | no | | |
| `is_archived` | boolean | `true` if the channel has been archived (frozen — no new messages) | no | | |
| `is_general` | boolean | `true` if this is the workspace's `#general` channel | no | | Only one channel per workspace has this set. |
| `is_shared` | boolean | `true` if the channel is shared with another workspace in any way (external, org-wide, etc.) | no | | Superset indicator; check `is_ext_shared` / `is_org_shared` for specifics. |
| `is_ext_shared` | boolean | `true` if the channel is part of a Slack Connect shared channel with an external organization | no | | Requires `is_shared=true`. |
| `is_ext_ws_shared` | boolean | `true` if the channel is shared on an external workspace | no | | |
| `is_org_shared` | boolean | `true` if the channel is shared across workspaces within the same Enterprise organization | no | | Enterprise Grid only. |
| `is_org_default` | boolean | `true` if this is an org-wide default channel shared with all Enterprise Grid workspaces | no | | Enterprise Grid only. |
| `is_org_mandatory` | boolean | `true` if this is an org-wide mandatory channel — members cannot leave | no | | Enterprise Grid only. |
| `is_pending_ext_shared` | boolean | `true` if the channel is queued to become externally shared, pending approval | no | | |
| `is_member` | boolean | `true` if the bot/user associated with the token is a member of this channel | no | | Depends on calling token's identity. |
| `is_open` | boolean | Whether a DM conversation is currently open | yes (DM/MPIM only) | | Only present on DM and MPIM conversations. |
| `is_non_threadable` | boolean | `true` if threads are disabled in this conversation | no | | |
| `is_thread_only` | boolean | `true` if the channel is in "thread-only" mode (messages can only be posted as thread replies) | no | | |
| `is_read_only` | boolean | `true` if the calling user cannot write to this channel | no | | |
| `is_frozen` | boolean | `true` if the conversation is frozen (e.g. a disconnected Slack Connect channel becomes a read-only frozen copy on the leaving side) | no | | |
| `is_file` | boolean | `true` if this is a file channel | no | | |
| `is_channel_agent_enabled` | boolean | `true` if a channel AI agent is enabled for this channel | no | | Enterprise / AI product only. |
| `is_starred` | boolean | Whether the calling user has starred this channel | yes | | Depends on calling token's identity. |
| `is_moved` | integer | Unix timestamp (seconds) when the channel was moved, in Enterprise orgs | yes | Unix epoch (seconds) | Only present on moved channels. |
| `is_user_deleted` | boolean | Whether the associated user account has been deleted | yes (DM-only) | | Present only on DMs where the other party has been deactivated. |
| `created` | integer | Unix timestamp (seconds) of when the channel was created | no | Unix epoch (seconds) | **Note:** `updated` (below) uses milliseconds — different unit. |
| `updated` | integer | Unix timestamp **in milliseconds** of the last channel settings update | no | Unix epoch (milliseconds) | Unit is ms, unlike `created` which is seconds — a common gotcha. |
| `creator` | string | User ID (`U`-prefixed) of the member who created the channel | yes (absent for DMs) | | |
| `user` | string | The other user's ID in a 1:1 DM conversation | yes (DM-only) | `U`-prefixed user ID | Only present on `is_im=true` conversations. |
| `unlinked` | integer | Indicates whether the channel was previously shared then disconnected from an external workspace | no | `0` = never shared/disconnected | A non-zero value means the channel was once a Slack Connect channel but was disconnected. |
| `num_members` | integer | Number of members currently in the channel | yes (optional parameter) | | Requires the `include_num_members` param on `conversations.list`/`conversations.info`. Absent from conversations.list by default. |
| `parent_conversation` | string | ID of the parent conversation (if this is a sub-conversation) | yes | channel ID | `null` if top-level. |
| `context_team_id` | string | The ID of the workspace (team) this conversation belongs to | no | `T`-prefixed team ID | |
| `enterprise_id` | string | The Enterprise organization ID | yes (Enterprise only) | | Only present on Enterprise Grid workspaces. |
| `conversation_host_id` | string | Identifier of the host workspace/org for a shared channel | yes | | Present on Slack Connect shared channels. |
| `use_case` | string | Classification of the channel's intended use case | yes | | |
| `default_tab_id` | string | ID of the default tab displayed in the channel | yes | | |
| `auto_open_tab_id` | string | ID of the tab that auto-opens in the channel | yes | | |
| `frozen_reason` | string | Reason provided when a channel becomes frozen | yes | | Only present when `is_frozen=true`. |
| `priority` | number | Channel priority ranking for sorting in DM list | yes (DM/MPIM-only) | | |
| `last_read` | string | Timestamp of the last message the calling user has read | yes | Slack timestamp string (e.g. `"1234567890.123456"`) | Only present when the token has read access and user context. |
| `unread_count` | integer | Full count of unread messages visible to the calling user | yes (DM/MPIM-only) | | Typically only included for DMs. |
| `unread_count_display` | integer | Count of unread messages considered relevant to the user (excludes certain system messages) | yes (DM/MPIM-only) | | |
| `retention_duration` | integer | Custom message retention period in days | yes | | Present when a custom retention policy is set. |
| `membership_limit` | integer | Maximum number of users allowed in this channel | yes | | Present when a limit has been configured. |
| `locale` | string | User locale preference (DM-specific) | yes (DM-only) | IETF language code e.g. `"en-US"` | |
| `previous_names` | array of string | All previous names this channel has had | no | | Empty array `[]` if never renamed. |
| `pending_shared` | array of workspace_id | List of workspace IDs for pending shared invitations | no | | Empty array `[]` if none pending. |
| `pending_connected_team_ids` | array of workspace_id | Pending connected team IDs for Slack Connect | no | | |
| `shared_team_ids` | array of workspace_id | IDs of workspaces this channel is shared with | yes | | Present on shared channels. |
| `internal_team_ids` | array of workspace_id | Internal team IDs for shared channels | yes | | |
| `connected_team_ids` | array of team_id | IDs of connected external teams | yes | | Present on Slack Connect channels. |
| `has_pins` | boolean | Whether any messages in the channel are currently pinned | no | | |
| `topic` | object | Channel topic information | no | See sub-table below | Empty `value` string if no topic set. |
| `purpose` | object | Channel purpose/description information | no | See sub-table below | Empty `value` string if no purpose set. |
| `latest` | string | Timestamp of the most recent message in the channel | yes | Slack timestamp string | Absent (`no_latest=true`) for non-first-party requests in some contexts. |
| `properties` | object | Advanced channel configuration properties | yes | See sub-table below | Only returned by `conversations.info`, not `conversations.list`. |
| `channel_workflows` | array | Array of workflow objects associated with this channel | yes | | |

### channels.topic (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `value` | string | The current topic text | no | Plain text or mrkdwn | Empty string `""` if no topic is set. |
| `creator` | string | User ID of the member who set the current topic | no | `U`-prefixed user ID | Empty string if no topic was set or if set before history. |
| `last_set` | integer | Unix timestamp (seconds) when the topic was last changed | no | Unix epoch (seconds) | `0` if never set. |

### channels.purpose (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `value` | string | The channel purpose/description text | no | Plain text or mrkdwn | Empty string `""` if no purpose is set. |
| `creator` | string | User ID of the member who set the purpose | no | `U`-prefixed user ID | Empty string if no purpose was set. |
| `last_set` | integer | Unix timestamp (seconds) when the purpose was last changed | no | Unix epoch (seconds) | `0` if never set. |

### channels.properties (object) — full object, conversations.info only

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `at_channel_restricted` | boolean | Whether `@channel` mentions are restricted in this channel | yes | | |
| `at_here_restricted` | boolean | Whether `@here` mentions are restricted | yes | | |
| `sharing_disabled` | boolean | Whether file/link sharing is disabled | yes | | |
| `huddles_restricted` | boolean | Whether huddles (audio/video calls) are restricted | yes | | |
| `canvas` | object | The channel's linked canvas document | yes | | |
| `huddles` | object | Properties related to huddle settings and occurrences | yes | | |
| `meeting_notes` | object | Properties related to meeting notes | yes | | |
| `crm` | object | Properties for Slack CRM integration | yes | | Enterprise/CRM product only. |
| `record_channel` | object | Properties for Salesforce channel integration | yes | | |
| `tabs` | object | List of channel tabs (see sub-table) | yes | | Contains array of tab objects. |
| `channel_solutions` | object | Properties for channel solutions: `workflow_trigger_ids`, `workflow_workflow_ids`, `canvas_ids`, `list_ids` | yes | | |
| `posting_restricted_to` | object | Who can post in this channel: arrays of `subteam`, `type`, `user` | yes | | |
| `threads_restricted_to` | object | Who can post in threads: arrays of `subteam`, `type`, `user` | yes | | |
| `workflow` | object | Contains `primary_workflow_url` for workflow-driven channels | yes | | |
| `who_can_manage_channel_agent` | string | Controls who can configure the channel AI agent | yes | | |

### channels.properties.tabs[n] (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Tab unique identifier | no | | |
| `label` | string | Tab display label | no | | |
| `type` | string | Tab category | no | `list`, `canvas`, `files`, `bookmarks`, `folder`, `pins`, `workflows`, `channel_canvas`, `record_list`, `record_overview`, `record_summary`, `record_related_list`, `salesforce_list_view` | |
| `data` | object | Tab-specific data payload | yes | | Varies by `type`. |
| `is_disabled` | boolean | Whether the tab is disabled | no | | |

### channels.room (object) — huddle room, present when a huddle is active

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Room identifier | no | | |
| `name` | string | Room name | no | | |
| `media_server` | string | Media server designation | yes | | |
| `created_by` | string | User ID of room creator | no | | |
| `date_start` | integer | Room start timestamp | no | Unix epoch (seconds) | |
| `date_end` | integer | Room end timestamp | yes | Unix epoch (seconds) | `0` or absent if still ongoing. |
| `participants` | array | Current participants (user IDs) | no | | |
| `participant_history` | array | All historical participants | no | | |
| `participants_camera_on` | array | Participants with camera enabled | no | | |
| `participants_camera_off` | array | Participants with camera disabled | no | | |
| `participants_screenshare_on` | array | Participants currently screensharing | no | | |
| `participants_screenshare_off` | array | Participants not screensharing | no | | |
| `canvas_thread_ts` | string | Canvas thread timestamp | yes | Slack timestamp | |
| `thread_root_ts` | string | Thread root timestamp | yes | Slack timestamp | |
| `channels` | array | Associated channel IDs | no | | |
| `is_dm_call` | boolean | Whether this is a DM call | no | | |
| `was_rejected` | boolean | Whether the call was rejected | no | | |
| `was_missed` | boolean | Whether the call was missed | no | | |
| `was_accepted` | boolean | Whether the call was accepted | no | | |
| `has_ended` | boolean | Whether the call has ended | no | | |
| `background_id` | string | Virtual background identifier | yes | | |
| `canvas_background` | string | Canvas background setting | yes | | |
| `is_prewarmed` | boolean | Whether the room was pre-warmed | no | | |
| `is_scheduled` | boolean | Whether the huddle is scheduled | no | | |
| `attached_file_ids` | array | File IDs attached to this huddle | no | | |
| `media_backend_type` | string | Media backend classification | yes | | |
| `display_id` | string | Display identifier | yes | | |
| `external_unique_id` | string | External unique identifier | yes | | |
| `app_id` | string | Associated app ID | yes | | |
| `call_family` | string | Call family classification | yes | | |
| `pending_invitees` | object | Map of pending invitee user IDs to status | yes | | |
| `last_invite_status_by_user` | object | Map of user IDs to last invitation status | yes | | |

**Edge cases & exceptions (channels):**
- **Limited vs full object:** `conversations.list` returns a limited channel object; many fields (`properties`, `has_pins`, several boolean capability flags) are only returned by `conversations.info`.
- **DM-only fields:** `is_open`, `user`, `unread_count`, `unread_count_display`, `priority`, `locale` appear only on DM/MPIM conversations.
- **`created` vs `updated` unit mismatch:** `created` is Unix epoch in **seconds**; `updated` is Unix epoch in **milliseconds**. This is a documented API quirk.
- **Channel type flags are not mutually exclusive:** A channel can be `is_shared=true, is_ext_shared=true, is_org_shared=true` simultaneously. `is_group=true` and `is_channel=true` are mutually exclusive (legacy split).
- **`name` mutability:** Channel names change when renamed; use `id` as the stable identifier. `previous_names` tracks the history.
- **Full-refresh only:** No incremental cursor on channels; the verified dlt source syncs channels as `full_refresh`. Client-side cursor only.
- **`num_members`:** Not returned by default from `conversations.list`; must pass `include_num_members=true` as a query parameter.
- **Pagination:** Cursor-based via `response_metadata.next_cursor`. Empty `next_cursor` string signals end of results. Recommended page size ≤200.
- **Shared channels:** `conversation_host_id` may contain either a workspace ID or an Enterprise org ID.
- **Stored payload is heavily truncated:** Our `integration_raw` stores only `id, name, is_private, is_archived, is_channel, created, num_members, topic.value` — missing `purpose`, `creator`, `updated`, all capability flags, `previous_names`, etc.

**Source:** https://docs.slack.dev/reference/methods/conversations.list · https://docs.slack.dev/reference/objects/conversation-object/

---

## messages — `GET conversations.history` (+ `conversations.replies` for threads)

Represents a single message posted in a Slack channel, DM, or thread. Messages are the core data object. The `conversations.history` method returns all top-level messages in a channel; `conversations.replies` returns a thread's full reply chain. Message objects are highly polymorphic — their fields vary significantly by `subtype`.

**Stored payload subset (verified from `integration_raw` where `stream='messages'`):** `type`, `channel`, `user`, `text`, `ts`, `thread_ts`, `reply_count` — a minimal subset. Our pipeline does not store `reactions`, `attachments`, `blocks`, `files`, `edited`, `bot_id`, `metadata`, etc.

**Primary key:** compound `(channel, ts)` — `ts` alone is not unique across channels.

### messages — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `type` | string | Event type | no | Always `"message"` for regular messages | |
| `subtype` | string | Message variant / subtype | yes (absent for regular user messages) | See subtype enum table below | Absent means a standard user message. |
| `channel` | string | Channel/DM/MPIM ID where this message was posted | no | `C`-, `D`-, or `G`-prefixed ID | Present in event payloads; may be absent in `conversations.history` responses (channel is implied by the request). |
| `channel_type` | string | Channel category | yes | `"channel"`, `"group"`, `"im"`, `"mpim"` | Present in event payloads. |
| `user` | string | User ID of the message author | yes | `U`-prefixed user ID | Absent on bot messages and some system subtypes; use `bot_id` for bots. |
| `bot_id` | string | Bot identifier for messages posted by bots or integrations | yes | `B`-prefixed bot ID | Present when `subtype="bot_message"` or when any bot posts a message via a token. With granular-permissions (GBP) apps, `bot_id` + `bot_profile` are present together. |
| `text` | string | The plain-text (or mrkdwn) content of the message | no | mrkdwn-formatted string | May be empty string on messages that are purely blocks or attachments. Fallback text for clients that don't render blocks. |
| `ts` | string | Message timestamp — also serves as the message's unique ID within a channel | no | `"XXXXXXXXXX.XXXXXX"` (epoch seconds with microseconds) | Unique **per channel**. Not globally unique. Used as the message ID in API calls. Looks like a float but must be treated as an opaque string (don't parse as float — precision loss). |
| `thread_ts` | string | Thread root timestamp — if present, this message is part of a thread | yes | Same format as `ts` | On the thread root message: equals its own `ts`. On replies: equals the root message's `ts`. Absent if the message is not part of a thread. |
| `parent_user_id` | string | User ID of the author of the thread root message | yes | `U`-prefixed user ID | Present only on thread replies (returned by `conversations.replies`). |
| `reply_count` | integer | Number of replies in this thread | yes | Non-negative integer | Present on thread root messages. Absent on replies and non-threaded messages. |
| `reply_users` | array of string | User IDs of up to 5 users who replied (ordered by most recent reply) | yes | Array of `U`-prefixed user IDs | Truncated to 5 entries; use `reply_users_count` for total. |
| `reply_users_count` | integer | Total number of distinct users who replied to the thread | yes | Non-negative integer | Present on thread root messages. |
| `latest_reply` | string | Timestamp of the most recent reply in this thread | yes | Slack timestamp string | Present on thread root messages that have replies. |
| `subscribed` | boolean | Whether the calling user is subscribed to this thread | yes | | Present on thread root messages in `conversations.replies` response. |
| `last_read` | string | Timestamp of the last reply the calling user has read in this thread | yes | Slack timestamp | Present when `subscribed=true`. |
| `unread_count` | integer | Count of unread replies in this thread | yes | Non-negative integer | Present in `conversations.replies` when there are unread replies. |
| `client_msg_id` | string | UUID assigned by the sending client to track the message | yes | UUID v4 string | Present on user-sent messages. Absent on bot messages and system events. Can be used for deduplication on the sender side. |
| `edited` | object | Present if the message was edited after posting | yes | See sub-table below | Absent if the message has never been edited. |
| `is_starred` | boolean | Whether the calling user has starred this message | yes | | Present and `true` only when starred; omitted otherwise. |
| `is_limited` | boolean | Whether this message is hidden due to the free workspace message limit | yes | | Present on free workspaces that have hit the 90-day message limit. |
| `pinned_to` | array of string | IDs of channels this message is currently pinned in | yes | Array of channel IDs | Present and non-empty only when the message is pinned somewhere. |
| `username` | string | Override display name for the posting bot or integration | yes | | Present on `bot_message` subtype; overrides the bot's configured name for this message. |
| `icons` | object | Override icon for the posting bot or integration | yes | Contains `emoji` (string) and/or `image_*` (URLs) | Present on `bot_message` subtype; overrides the bot's configured icon. |
| `bot_profile` | object | Full bot profile embedded in the message | yes | See sub-table below | Present on messages from GBP (granular bot permissions) apps. Contains richer bot info than `bot_id` alone. |
| `attachments` | array | Legacy secondary message attachments (rich formatted content) | yes | See sub-table below | Discouraged for new apps; use `blocks` instead. Can appear alongside `blocks`. |
| `blocks` | array | Block Kit layout blocks (structured, interactive message content) | yes | See sub-table below | The modern way to create rich messages. Array of block objects. |
| `files` | array | File objects shared in or with this message | yes | See sub-table below | Present when files are attached or shared. |
| `reactions` | array | Emoji reactions added to this message | yes | See sub-table below | Only present when the message has been reacted to. Not returned by `conversations.history` by default — need to call `reactions.get` or the field appears in some response contexts. |
| `metadata` | object | Custom structured metadata attached to the message | yes | See sub-table below | Only returned when the API call includes `include_all_metadata=true`. Contains app-defined structured data. |
| `app_id` | string | App ID if this message was posted by an app | yes | `A`-prefixed app ID | |
| `team` | string | Workspace/team ID where the message was posted | yes | `T`-prefixed team ID | |
| `display_as_bot` | boolean | Whether the message should be displayed as if from a bot | yes | | |

### messages — subtype enum values

| Subtype value | Description |
|---|---|
| _(absent)_ | Standard user message |
| `bot_message` | Posted by an integration (bot); has `bot_id`, may have `username` and `icons` |
| `me_message` | `/me` slash command message — appears as italic action text |
| `message_changed` | Event indicating a message was edited; wraps the updated message in `message` field |
| `message_deleted` | Event indicating a message was deleted; `deleted_ts` contains the deleted message's timestamp |
| `message_replied` | Event indicating a reply was added to a thread |
| `reply_broadcast` | A thread reply that was also broadcast to the channel |
| `thread_broadcast` | Similar to `reply_broadcast` — reply also sent to channel |
| `channel_join` | A user joined the channel (system message) |
| `channel_leave` | A user left the channel (system message) |
| `channel_name` | The channel was renamed; `name` = old name, `old_name` = old name |
| `channel_archive` | The channel was archived |
| `channel_unarchive` | The channel was unarchived |
| `channel_topic` | The channel topic was changed |
| `channel_purpose` | The channel purpose was changed |
| `channel_posting_permissions` | Posting permissions were changed |
| `channel_convert_to_private` | Channel was converted to private |
| `channel_convert_to_public` | Channel was converted to public |
| `group_join` | User joined a private group/channel |
| `group_leave` | User left a private group/channel |
| `group_name` | Private group was renamed |
| `group_archive` | Private group was archived |
| `group_unarchive` | Private group was unarchived |
| `group_purpose` | Private group's purpose was changed |
| `group_topic` | Private group's topic was changed |
| `file_share` | A file was shared in the channel |
| `file_mention` | A file was mentioned in the channel |
| `file_comment` | A comment was added to a file (legacy file comments) |
| `assistant_app_thread` | Message from a Slack AI assistant |
| `ekm_access_denied` | Enterprise Key Management access denied — message cannot be displayed |
| `document_mention` | A document was mentioned |
| `pinned_item` | An item was pinned in the channel |
| `unpinned_item` | An item was unpinned from the channel |
| `reminder_add` | A reminder was added |

### messages.edited (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `user` | string | User ID of who made the edit | no | `U`-prefixed user ID | Could be a different user than the original author for admin edits. |
| `ts` | string | Timestamp of when the edit occurred | no | Slack timestamp string | |

### messages.bot_profile (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Bot ID | no | `B`-prefixed | |
| `app_id` | string | The Slack app ID this bot is associated with | no | `A`-prefixed | |
| `name` | string | Bot display name | no | | |
| `deleted` | boolean | Whether the bot/app has been deleted | no | | |
| `updated` | integer | Unix timestamp (seconds) of the last bot profile update | no | Unix epoch (seconds) | |
| `team_id` | string | Workspace ID this bot belongs to | no | `T`-prefixed | |
| `icons` | object | Bot icon images | no | Contains `image_36`, `image_48`, `image_72` as URLs | |

### messages.bot_profile.icons (object)

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `image_36` | string (URL) | 36×36 pixel icon URL | yes |
| `image_48` | string (URL) | 48×48 pixel icon URL | yes |
| `image_72` | string (URL) | 72×72 pixel icon URL | yes |

### messages.reactions[n] (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `name` | string | Emoji name without surrounding colons | no | e.g. `"thumbsup"`, `"white_check_mark"` | Custom workspace emojis are also valid. |
| `count` | integer | Total number of users who added this reaction | no | Non-negative integer | |
| `users` | array of string | User IDs of users who reacted (may be incomplete for high-count reactions) | no | Array of `U`-prefixed user IDs | Slack may truncate this list for performance; `count` is authoritative. |

### messages.attachments[n] (object) — legacy secondary attachments

> These are the pre-Block-Kit legacy rich message format. Still widely used. Slack recommends migrating to Block Kit `blocks`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Sequential ID of the attachment within the message | no | Assigned by Slack | |
| `fallback` | string | Plain-text summary for clients that don't render attachments | yes | | Required if `text` is absent. Used as alt text / notification text. |
| `color` | string | Left border color | yes | `"good"` (green), `"warning"` (yellow), `"danger"` (red), or any hex code e.g. `"#439FE0"` | Omit for default gray. |
| `pretext` | string | Text appearing **above** the attachment block | yes | mrkdwn or plain text | Rendered outside the attachment box. |
| `author_name` | string | Small text displaying the author's name | yes | | |
| `author_link` | string (URL) | URL that makes `author_name` a hyperlink | yes | | Requires `author_name`. |
| `author_icon` | string (URL) | 16×16 image displayed to the left of `author_name` | yes | | Requires `author_name`. |
| `title` | string | Bold heading near the top of the attachment | yes | | |
| `title_link` | string (URL) | URL that makes `title` a hyperlink | yes | | Requires `title`. |
| `text` | string | Main body text of the attachment | yes | mrkdwn or plain text | Collapses after 700+ characters or 5+ line breaks. |
| `fields` | array | Array of `AttachmentField` objects displayed in a table-like format | yes | See sub-table below | Recommended max 2–3 fields for readability. |
| `image_url` | string (URL) | Full-width image displayed at the bottom of the attachment | yes | Max 360px wide or 500px tall | |
| `thumb_url` | string (URL) | Thumbnail image shown on the right side of the attachment | yes | |
| `footer` | string | Brief contextual text at the bottom of the attachment | yes | Max 300 characters | |
| `footer_icon` | string (URL) | 16×16 icon displayed beside `footer` text | yes | | |
| `ts` | integer | Unix timestamp associating the attachment with a specific time | yes | Unix epoch (seconds) | Displayed as a date in the footer. |
| `mrkdwn_in` | array of string | List of field names that should be parsed as mrkdwn | yes | e.g. `["text", "pretext", "fields"]` | |
| `blocks` | array | Block Kit blocks embedded within this attachment | yes | Block objects | Allows Block Kit content inside an attachment container. |
| `service_name` | string | Name of the external service generating this attachment | yes | | |
| `service_url` | string (URL) | URL of the service | yes | | |
| `service_icon` | string (URL) | Icon of the service | yes | | |
| `from_url` | string (URL) | URL that generated this attachment (link unfurl) | yes | | Present on link-unfurl attachments. |
| `original_url` | string (URL) | Original URL before any redirects | yes | | |
| `thumb_width` | integer | Width of the thumbnail in pixels | yes | | |
| `thumb_height` | integer | Height of the thumbnail in pixels | yes | | |
| `message_blocks` | array | Blocks of the message that originated this attachment | yes | | |
| `callback_id` | string | Identifier for a group of interactive message buttons | yes | | Legacy interactive messaging — deprecated in favor of Block Kit actions. |
| `actions` | array | Interactive button or menu elements | yes | Legacy action objects | Deprecated — use Block Kit `actions` blocks instead. |

### messages.attachments[n].fields[m] (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `title` | string | Bold heading for this field | yes | | |
| `value` | string | Content of the field; supports mrkdwn if `mrkdwn_in` includes `"fields"` | yes | | |
| `short` | boolean | If `true`, two fields are displayed side-by-side; defaults to `false` | no | | |

### messages.blocks[n] — Block Kit blocks (summary)

Block Kit is the modern message layout system. Each block has a `type` field and type-specific fields. Blocks can also appear within attachments. Full per-block field tables are documented at https://docs.slack.dev/reference/block-kit/blocks.

| Block type | `type` value | Key fields | Notes |
|---|---|---|---|
| Section | `section` | `text` (text object), `block_id` (string), `fields` (array of text objects, max 10), `accessory` (element), `expand` (boolean) | Most common block. `text` or `fields` required. |
| Divider | `divider` | `block_id` (string) | Horizontal rule separator. |
| Image | `image` | `image_url` (URL), `alt_text` (string, required), `title` (text object), `block_id` (string), `slack_file` (object) | Can reference Slack-hosted or external images. |
| Actions | `actions` | `elements` (array of interactive elements, max 25), `block_id` (string) | Container for buttons, menus, date pickers, etc. |
| Context | `context` | `elements` (array of image/text elements, max 10), `block_id` (string) | Displays contextual info (secondary text, icons). |
| Input | `input` | `label` (text object), `element` (input element), `block_id` (string), `hint` (text object), `optional` (boolean), `dispatch_action` (boolean) | Used in modals and app home. |
| Header | `header` | `text` (plain_text object, max 150 chars), `block_id` (string) | Bold heading text. |
| Video | `video` | `video_url` (URL), `thumbnail_url` (URL), `alt_text` (string), `title` (text object), `author_name` (string), `description` (text object), `provider_icon_url` (URL), `provider_name` (string), `title_url` (URL), `block_id` (string) | Embeds a video player. |
| File | `file` | `external_id` (string), `source` (string, `"remote"`), `block_id` (string) | References a remote file. |
| Rich text | `rich_text` | `elements` (array of rich_text_section/list/preformatted/quote), `block_id` (string) | The native rich text / WYSIWYG format. Replaces markdown-in-text for newer clients. |

### messages.files[n] — file object (summary)

Files shared in messages. The full file object is documented separately below in the cross-object section. Key identifying fields:

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | File unique identifier | no | `F`-prefixed. |
| `created` | integer | Unix timestamp of upload | no | |
| `name` | string | File name | yes | Null for unnamed files. |
| `title` | string | File title | no | |
| `mimetype` | string | MIME type | no | |
| `filetype` | string | Slack file type identifier (e.g. `"pdf"`, `"png"`, `"mp4"`) | no | Does not map 1:1 to `mimetype`. |
| `pretty_type` | string | Human-readable type label | no | |
| `user` | string | User ID who uploaded | no | |
| `mode` | string | Storage mode | no | `"hosted"`, `"external"`, `"snippet"`, `"post"` |
| `size` | integer | File size in bytes | no | |
| `url_private` | string (URL) | Private URL to view/download the file | no | Requires auth; expires. |
| `url_private_download` | string (URL) | Private URL that forces browser download | no | Requires auth; expires. |
| `permalink` | string (URL) | Permanent link to the file detail page | no | |
| `is_public` | boolean | Whether the file is publicly accessible | no | |
| `is_external` | boolean | Whether the master copy lives outside Slack | no | |
| `external_type` | string | External system type if `is_external=true` | yes | `"gdrive"`, `"dropbox"`, `"box"`, `"onedrive"`, `"app"`, `"salesforce"`, `"undefined"` |
| `thumb_*` | string (URL) | Thumbnail URLs at various sizes | yes | `thumb_64`, `thumb_80`, `thumb_160`, `thumb_360`, `thumb_480`, `thumb_720`, `thumb_800`, `thumb_960`, `thumb_1024` + associated `_w`/`_h` dimensions. |

### messages.metadata (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `event_type` | string | App-defined event category identifier | no | e.g. `"task_created"`, `"feedback_received"` | Developer-defined. Returned even without `include_all_metadata=true`. |
| `event_payload` | object | App-defined custom payload with arbitrary key-value pairs | yes | Completely custom shape defined by the app | Only returned when `include_all_metadata=true` is passed in the API call. The structure is defined entirely by the app that attached the metadata; Slack does not prescribe a schema. |

**Edge cases & exceptions (messages):**
- **`ts` is not a float:** Despite looking like a Unix float, `ts` must be treated as an opaque string. Parsing it as `float64` causes precision loss and breaks lookups.
- **Primary key is compound:** `(channel, ts)` — `ts` alone is not unique across channels. The dlt ingestion catalog initially had `ts` as PK, which is incorrect.
- **Subtype polymorphism:** Fields vary wildly by subtype. `message_changed` wraps the new and old message under `message` and `previous_message`. `message_deleted` has `deleted_ts` instead of the deleted content. Always check `subtype` before assuming field presence.
- **`reactions` availability:** `conversations.history` does not always return reactions inline. You may need to call `reactions.get` separately to get the full reaction list per message.
- **Thread replies are separate calls:** Thread replies are NOT returned by `conversations.history` (which returns only thread roots). Fetch replies via `conversations.replies` using `thread_ts`.
- **Rate limits at scale:** `conversations.history` is Tier 2 (20 req/min) for Marketplace apps but Tier 1 (1 req/min) for non-Marketplace bots — a severe bottleneck for fetching messages across many channels.
- **`latest` and `oldest` params:** The API supports `oldest` and `latest` timestamp params for `conversations.history`, enabling incremental fetching. The cursor is `ts`.
- **Message editability / deletion:** Edited messages carry an `edited` object. Deleted messages generate a `message_deleted` event; they do not appear in subsequent `conversations.history` calls. There is no tombstone in the history response.
- **Bot messages:** `bot_message` subtype messages have `bot_id` instead of `user`. GBP apps also include `bot_profile`. Legacy pre-GBP bot messages may have only `username` (no `bot_id`).
- **`client_msg_id`:** Absent on all system messages, bot messages, and events. Present only on user-typed messages.
- **Free workspace `is_limited`:** On free workspaces, messages older than 90 days return `is_limited=true` and may have truncated content.
- **`include_all_metadata`:** Must be explicitly requested to get the `event_payload` portion of `metadata`. Without it, only `event_type` is returned (if metadata exists).
- **Our stored payload is minimal:** `integration_raw` captures only `type, channel, user, text, ts, thread_ts, reply_count` — no reactions, no attachments, no blocks, no files, no metadata.

**Source:** https://docs.slack.dev/reference/events/message · https://docs.slack.dev/reference/methods/conversations.history · https://docs.slack.dev/messaging/retrieving-messages

---

## users — `GET users.list`

Represents a Slack workspace user (human, bot, app user, or guest). The response from `users.list` includes all workspace members regardless of status. The user object is one of the most complex in the Slack API, with significant field variation based on user type (human vs bot vs guest vs Enterprise Grid user) and the calling token's scopes.

**Stored payload subset (verified from `integration_raw` where `stream='users'`):** `id`, `name`, `real_name`, `deleted`, `is_bot`, `updated`, `profile.display_name`, `profile.title`, `profile.email` — a subset. Missing: `team_id`, `tz`, `is_admin`, `is_owner`, `is_restricted`, `is_ultra_restricted`, `is_app_user`, all other `profile.*` fields.

**Full-refresh only:** No incremental cursor on users; full re-sync on each run.

### users — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | User's unique identifier | no | `U`-prefixed (enterprise users may have `W`-prefixed IDs) | Stable — never changes. Use as the primary key. |
| `team_id` | string | Workspace ID this user belongs to | no | `T`-prefixed | Single workspace for standard users. |
| `team` | string | Workspace ID (alternate field name on some response shapes) | yes | `T`-prefixed | Non-Enterprise variant; `team_id` is the canonical form. |
| `teams` | array of string | Workspace IDs the user belongs to (Enterprise Grid) | yes | Array of `T`-prefixed IDs | Enterprise Grid variant where a user spans multiple workspaces. |
| `name` | string | Username — **deprecated**, do not use for identification | no | | Docs explicitly warn: "Don't use this." May not be unique and is not reliable. Use `profile.display_name` or `real_name` instead. |
| `deleted` | boolean | Whether the user account has been deactivated | yes | | Field may be absent for active users; treat absence as `false`. |
| `color` | string | Color used to display the username in some clients | yes | Hex string without `#`, e.g. `"4bbe2e"` | |
| `real_name` | string | User's real (full) name — top-level copy from `profile.real_name` | no | | |
| `tz` | string | User's configured geographic timezone | yes | e.g. `"America/New_York"` | Human-readable timezone name. |
| `tz_label` | string | Commonly used display name for the timezone | yes | e.g. `"Eastern Daylight Time"` | |
| `tz_offset` | integer | Timezone offset from UTC in seconds | yes | Seconds; e.g. `-14400` for UTC−4 | Changes with daylight saving time. |
| `profile` | object | Workspace profile for this user | no | See sub-table below | The richest data; requires `users:read.email` for the `email` field. |
| `is_admin` | boolean | Whether the user is a workspace admin | no | | |
| `is_owner` | boolean | Whether the user is the workspace owner | no | | |
| `is_primary_owner` | boolean | Whether the user is the primary workspace owner (the original account) | no | | |
| `is_restricted` | boolean | Whether the user is a guest (restricted) user with limited channel access | no | | Guest accounts on paid plans. Check together with `is_ultra_restricted`. |
| `is_ultra_restricted` | boolean | Whether the user is a single-channel guest (ultra-restricted) | no | | The most limited guest type — can only see one channel. |
| `is_bot` | boolean | Whether this is a bot user | no | | Slackbot itself is excluded from `users.list`. |
| `is_app_user` | boolean | Whether this user was created by a Slack app via `users.identity` | no | | |
| `is_agentforce_bot` | boolean | Whether this is an Agentforce (Salesforce AI) bot user | yes | | Enterprise/Salesforce product only. |
| `is_workflow_bot` | boolean | Whether this user is a Workflow Builder bot | yes | | |
| `is_external` | boolean | Whether this user is external to the workspace | yes | | Present on Slack Connect external users. |
| `is_stranger` | boolean | Whether this user is from a different workspace (visible via shared channels) | yes | | |
| `is_invited_user` | boolean | Whether the user has been invited but has not yet signed in | yes | | Only present when `true`. |
| `is_forgotten` | boolean | Whether the user has been GDPR-forgotten | yes | | When `true`, PII fields are blanked. |
| `is_profile_only_user` | boolean | Profile-only user type | yes | | Enterprise Grid variant. |
| `is_email_confirmed` | boolean | Whether the user has confirmed their email address | yes | | |
| `manual_presence` | string | Manually set presence value | yes | e.g. `"active"`, `"away"` | |
| `presence` | string | Current real-time presence status | yes | `"active"`, `"away"` | Only available with `users:read` and if explicitly requested (not in `users.list` by default). |
| `always_active` | boolean | Whether this bot is always marked as active | yes | | Present on bot users configured to always appear online. |
| `updated` | integer | Unix timestamp (seconds) of the last time the user object was modified | no | Unix epoch (seconds) | |
| `first_login` | integer | Unix timestamp of the user's first login | yes | Unix epoch (seconds) | |
| `locale` | string | User's chosen display language | yes | IETF language code, e.g. `"en-US"` | |
| `has_2fa` | boolean | Whether the user has two-factor authentication enabled | yes | | **Admin-only field** — only visible to workspace admins. |
| `two_factor_type` | string | Type of two-factor authentication configured | yes | `"app"` (authenticator app) or `"sms"` | Admin-only. Only present when `has_2fa=true`. |
| `suspended` | boolean | Whether the account is suspended | yes | | Non-Enterprise variant. |
| `enterprise_id` | string | Enterprise organization ID | yes | `E`-prefixed | Enterprise Grid only. |
| `enterprise_name` | string | Enterprise organization display name | yes | | Enterprise Grid only. |
| `enterprise_user` | object | Enterprise Grid user information | yes | See sub-table below | Enterprise Grid only; contains dual-identity info. |
| `restricted_user_type` | integer | Numeric classification for restricted user types | yes | | |
| `who_can_share_contact_card` | string | Permission setting for contact card sharing | yes | | |

### users.enterprise_user (object) — Enterprise Grid only

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Enterprise user ID (may differ from root `id`) | no | Docs say to strongly prefer this `id` over the root-level `id` for Enterprise users. |
| `enterprise_id` | string | Enterprise organization ID | no | |
| `enterprise_name` | string | Enterprise organization display name | no | |
| `is_admin` | boolean | Enterprise admin status | no | |
| `is_owner` | boolean | Enterprise owner status | no | |
| `is_primary_owner` | boolean | Primary Enterprise owner | no | |
| `teams` | array of string | Workspace IDs this user belongs to within the Enterprise | no | |

### users.profile (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `title` | string | User's job title | yes | | Empty string if not set. |
| `phone` | string | Phone number in any format | yes | | Empty string if not set. |
| `skype` | string | Skype username — always empty string | no | Always `""` | Docs note: "Shadow from a bygone era. Always empty string." Cannot be changed via API. |
| `real_name` | string | User's first and last name | no | | Setting updates `first_name` and `last_name` separately. |
| `real_name_normalized` | string | Real name with non-Latin characters filtered/romanized | no | | For search/sorting purposes. |
| `display_name` | string | User's chosen display name (shown in the UI) | no | | **Not a unique identifier.** Users can choose any display name, including duplicates. Empty if not set. |
| `display_name_normalized` | string | Display name with non-Latin characters filtered | no | | |
| `fields` | object | Custom profile fields defined by the workspace admin | yes | Keys are field IDs (e.g. `Xf06...`); values are objects with `value`, `alt`, `label` | Use `users.profile.get` for the full custom field data with proper type information. |
| `status_text` | string | Current status message (up to 100 characters) | no | | Empty string if no status. |
| `status_emoji` | string | Status emoji as a colon-wrapped shortcode | no | e.g. `":train:"`, `":house:"` | Empty string if no emoji status. |
| `status_emoji_display_info` | array of object | Rich display info for the status emoji | yes | Each object has `emoji_name` and `display_url` | |
| `status_expiration` | integer | Unix timestamp (seconds) when the status expires | no | Unix epoch (seconds) | `0` means the status does not expire. |
| `status_clear_on_focus_end` | boolean | Whether status clears automatically when focus mode ends | yes | | |
| `status_text_canonical` | string or null | Canonical/system-defined status text | yes | | `null` for user-defined statuses. |
| `avatar_hash` | string | Hash identifier for the user's current profile image | yes | | Changes when the avatar changes; use to detect avatar updates. |
| `last_avatar_image_hash` | string | Hash of the last avatar image | yes | | |
| `start_date` | string | Date the person joined the organization | yes | `YYYY-MM-DD` | Requires Slack Atlas (People directory product) to be enabled. |
| `image_original` | string (URL) or null | URL to the original (full-size) profile image | yes | | `null` if using a Gravatar or default avatar. |
| `is_custom_image` | boolean | Whether the user uploaded a custom profile image | yes | | |
| `email` | string | User's email address | yes | Valid email address | **Requires `users:read.email` scope.** Will be absent or `null` without this scope. May be absent even with the scope for deactivated/forgotten users. |
| `pronouns` | string | User's preferred pronouns | yes | | Empty string if not set. |
| `huddle_state` | string | Current huddle participation status | yes | `"default_unset"`, `"in_a_huddle"`, `"available_for_huddle"` | |
| `huddle_state_call_id` | string or null | Call ID of the current huddle | yes | | `null` if not in a huddle. |
| `huddle_state_channel_id` | string or null | Channel ID of the current huddle | yes | | `null` if not in a huddle. |
| `huddle_state_expiration_ts` | integer | Unix timestamp when the huddle state expires | yes | Unix epoch (seconds) | |
| `first_name` | string | User's given/first name | yes | | Updates `real_name`. |
| `last_name` | string | User's family/last name | yes | | Updates `real_name`. |
| `image_24` | string (URL) or null | 24×24 pixel profile image URL | yes | | `null` if using default avatar. |
| `image_32` | string (URL) or null | 32×32 pixel profile image URL | yes | | |
| `image_48` | string (URL) or null | 48×48 pixel profile image URL | yes | | |
| `image_72` | string (URL) or null | 72×72 pixel profile image URL | yes | | |
| `image_192` | string (URL) or null | 192×192 pixel profile image URL | yes | | |
| `image_512` | string (URL) or null | 512×512 pixel profile image URL | yes | | |
| `image_1024` | string (URL) or null | 1024×1024 pixel profile image URL | yes | | |
| `api_app_id` | string | App ID if this is a bot/app user profile | yes | `A`-prefixed | Present on bot user profiles. |
| `bot_id` | string | Bot ID if this profile belongs to a bot | yes | `B`-prefixed | Present on bot user profiles. |
| `is_app_user` | boolean | Profile-level app user indicator | yes | | |
| `is_agentforce_bot` | boolean | Agentforce bot indicator (profile-level) | yes | | |
| `is_sidekick_bot` | boolean | Slack AI Sidekick bot indicator | yes | | |
| `is_restricted` | boolean or null | Guest user status at profile level | yes | | |
| `is_ultra_restricted` | boolean or null | Single-channel guest at profile level | yes | | |
| `restricted_user_type` | integer or null | Numeric restricted user type (profile-level) | yes | | |
| `guest_expiration_ts` | integer or null | Unix timestamp when a guest account expires | yes | Unix epoch (seconds) | `null` for permanent accounts. |
| `guest_invited_by` | string or null | User ID who invited this guest | yes | `U`-prefixed | `null` if not a guest or unknown. |
| `name` | string or null | Name copy at profile level | yes | | |
| `username` | string or null | Username at profile level | yes | | |
| `user_id` | string | User ID copy at profile level | no | | |
| `team` | string | Team/workspace ID at profile level | no | `T`-prefixed | |
| `memberships_count` | integer | Number of channel memberships for this user | yes | | |
| `updated` | integer | Profile last updated timestamp | yes | Unix epoch (seconds) | |
| `who_can_share_contact_card` | string | Permission for contact card sharing | yes | | |

**Edge cases & exceptions (users):**
- **Email requires a separate scope:** `email` in the profile requires `users:read.email` in addition to `users:read`. Without it the field is absent. Admins must explicitly grant this scope.
- **`has_2fa` is admin-only:** The two-factor authentication fields are only visible to workspace administrators; they will be absent from non-admin token responses.
- **`name` is deprecated:** The top-level `name` field is documented as deprecated and unreliable. Use `profile.display_name` (for shown name) or `real_name` / `profile.real_name` (for legal name).
- **Deactivated users included:** `users.list` returns deactivated users with `deleted=true`. Their profile data may be partially blank.
- **GDPR-forgotten users:** Users with `is_forgotten=true` have all PII fields blanked — `real_name`, `email`, `profile.display_name`, etc. are replaced with empty strings or redacted values.
- **Enterprise Grid dual identity:** In Enterprise Grid, a user has both an Enterprise-level ID and a workspace-level ID. Docs strongly recommend using `enterprise_user.id` as the stable key for Enterprise users.
- **`display_name` is not unique:** Multiple users can have the same display name. `id` is the only stable unique key.
- **Bot users:** Bot users (`is_bot=true`) have a profile but many human-specific profile fields are empty. `api_app_id` and `bot_id` will be set on the profile.
- **Custom profile fields:** The `profile.fields` object contains workspace-specific custom fields. Keys are field IDs (`Xf06...`). To get field labels and types, call `team.profile.get`. Full field data requires `users.profile.get` per user.
- **Image URLs expire:** Profile image URLs are signed and may expire. Cache with care; re-fetch when needed.
- **Full-refresh only:** No incremental cursor for users. All users re-synced on every run (client-side cursor, no server-side filter).
- **Pagination:** Cursor-based via `response_metadata.next_cursor`. Recommended limit: 200 per page.
- **`cache_ts`:** The top-level `cache_ts` field on the `users.list` response indicates the age of the cached user list.
- **Our stored payload is a subset:** We store only `id, name, real_name, deleted, is_bot, updated, profile.display_name, profile.title, profile.email` — missing `team_id`, `tz`, `is_admin`, `is_owner`, `is_restricted`, `is_ultra_restricted`, `locale`, and all other profile fields.

**Source:** https://docs.slack.dev/reference/methods/users.list · https://docs.slack.dev/reference/objects/user-object/

---

## access_logs — `GET team.accessLogs`

Represents login/access events grouped by unique `(user_id, ip, user_agent)` combination. Each record describes how many times a specific user accessed Slack from a specific IP address using a specific client, and when the first and last accesses occurred.

**Stored payload (verified):** No records found in `integration_raw` for this stream (`access_logs` returned 0 rows). This is consistent with the paid-plan restriction — the stream is available only on paid Slack plans.

**Primary key (per DLT_INGESTION_RESEARCH.md):** compound `(user_id, ip, user_agent)`.

### access_logs — top-level response fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `ok` | boolean | Whether the API call succeeded | no | `true` / `false` | |
| `logins` | array | Array of access log entry objects | no | See entry sub-table below | |
| `paging` | object | Offset-based pagination metadata | no | See paging sub-table below | |
| `response_metadata` | object | Cursor-based pagination alternative | yes | Contains `next_cursor` string | May be present alongside `paging`. |

### access_logs.logins[n] (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `user_id` | string | The Slack user ID who accessed the workspace | no | `U`-prefixed user ID | Part of the compound primary key. |
| `username` | string | The username (display name) of the accessing user at the time of access | no | | Snapshot at time of logging; may differ from current `profile.display_name` if renamed. |
| `date_first` | integer | Unix timestamp (seconds) of the **earliest** access event for this `(user_id, ip, user_agent)` combination in the requested window | no | Unix epoch (seconds) | This is also used as the incremental cursor field. |
| `date_last` | integer | Unix timestamp (seconds) of the **most recent** access event for this combination | no | Unix epoch (seconds) | |
| `count` | integer | Total number of individual access log entries for this combination in the window | no | Non-negative integer | Aggregated count, not a list of individual events. |
| `ip` | string | IP address of the device used to access Slack | no | IPv4 or IPv6 address string | Part of the compound primary key. |
| `user_agent` | string | User agent string reported by the browser or client application | no | Full UA string e.g. `"Mozilla/5.0 ..."` | Part of the compound primary key. Identifies the client type (browser, desktop app, mobile, etc.). |
| `isp` | string | Best-guess internet service provider owning the IP address | no | | Derived from IP geolocation; may be inaccurate (VPNs, cloud providers). |
| `country` | string | Best-guess country code derived from the IP address | no | Country code or name | Geolocation-derived; may be inaccurate. |
| `region` | string | Best-guess geographic region derived from the IP address | no | | Geolocation-derived; may be inaccurate. |

### access_logs.paging (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `count` | integer | Number of items returned in this response page | no | | |
| `total` | integer | Total number of access log items available for the query | no | | |
| `page` | integer | Current page number (1-indexed) | no | | |
| `pages` | integer | Total number of pages available | no | | |

**Edge cases & exceptions (access_logs):**
- **Paid plans only:** Calling `team.accessLogs` on a free workspace returns `{"ok": false, "error": "paid_only"}`. This is the most important restriction on this stream.
- **Required scope:** Requires the `admin` scope on a **user token** (`xoxp-*`). A bot token (`xoxb-*`) is insufficient — this is one of the few Slack API methods that requires a user token with admin scope.
- **Grouping semantics:** Records are not individual login events but aggregated entries per `(user_id, ip, user_agent)`. A user who logs in 50 times from the same laptop appears as one record with `count=50`, `date_first`, and `date_last`.
- **Pagination limits:** Maximum `count` per page is 1000. Maximum `page` is 100. For very large workspaces, access logs beyond page 100 are inaccessible via this API — for richer data, Slack recommends the **Audit Logs API** (`https://api.slack.com/admins/audit-logs`).
- **Geolocation accuracy:** `isp`, `country`, and `region` are best-guess estimates from IP geolocation. VPNs, corporate proxies, and cloud infrastructure may produce inaccurate values.
- **Username snapshot:** `username` captures the display name at log-time, not the current name. Users who have changed their display name will have inconsistent `username` values across log entries.
- **Time window:** The API supports a `before` parameter (Unix timestamp) to query logs before a specific time. The default returns the most recent logs.
- **Not a complete audit trail:** `team.accessLogs` provides aggregated access records, not a full security audit log. For compliance/security use cases, use the Audit Logs API (requires Enterprise Grid with DLP/compliance add-on).
- **Compound primary key matters:** The `(user_id, ip, user_agent)` triplet is the semantic key. A single user on multiple devices or from multiple IPs will produce multiple records. This is reflected in the dlt ingestion spec's PK definition.
- **No records in our DB:** Our `integration_raw` contains zero `access_logs` records, consistent with this being a paid-plan-only, admin-scoped feature that requires explicit enablement.

**Source:** https://docs.slack.dev/reference/methods/team.accessLogs

---

## Cross-object relationships & identifiers

| Relationship | How linked | ID type | Stability |
|---|---|---|---|
| Message → Channel | `messages.channel` = `channels.id` | `C`-prefixed string | Channel IDs are stable even after rename |
| Message → User | `messages.user` = `users.id` | `U`-prefixed string | User IDs are stable even after username/name change |
| Message → Bot | `messages.bot_id` = bot object's `id` (from `bots.info`) | `B`-prefixed string | Stable |
| Thread reply → Thread root | `messages.thread_ts` = root message's `ts` in the same channel | Slack timestamp string | Stable within a channel |
| Message → File | `messages.files[n].id` = file ID | `F`-prefixed string | Stable |
| User → Workspace | `users.team_id` = workspace ID | `T`-prefixed string | Stable |
| Channel creator → User | `channels.creator` = `users.id` | `U`-prefixed string | Stable |
| Access log → User | `access_logs.user_id` = `users.id` | `U`-prefixed string | Stable |
| Channel topic setter → User | `channels.topic.creator` = `users.id` | `U`-prefixed string | Stable |

**ID format guide:**
- `C*` — Channel / conversation (public channel, private channel, MPIM)
- `D*` — Direct message conversation
- `G*` — Legacy private group (pre-March 2021)
- `U*` — Regular user
- `W*` — Enterprise Grid user (may appear where `U*` is expected)
- `B*` — Bot
- `A*` — App
- `T*` — Workspace / team
- `E*` — Enterprise organization
- `F*` — File

**Timestamp format:** Slack timestamps are strings formatted as `"<epoch_seconds>.<microseconds>"`, e.g. `"1720000000.123456"`. They are unique per channel (for messages) and serve as the message ID. Must be treated as opaque strings — floating-point parsing causes precision loss and breaks API lookups. The `ts` field on messages is the de facto message ID in all Slack API calls (e.g. `reactions.add`, `conversations.replies`).

**`created` vs `updated` unit inconsistency (channels):** `created` is in Unix seconds; `updated` is in Unix **milliseconds**. This is a documented quirk of the channels object.

---

## Integration-wide exceptions, gotchas & dynamic fields

**1. Rate limits are severe for non-Marketplace apps.**
`conversations.history` and `conversations.replies` are Tier 1 (1 req/min) for bots not listed in the Slack Marketplace. At scale, fetching messages across even a medium-sized workspace requires many hours. Plan for aggressive caching and cursor-based incremental sync.

**2. Bot token vs user token capability split.**
Most read operations work with a bot token (`xoxb-*`). However, `team.accessLogs` requires a user token (`xoxp-*`) with the `admin` scope. Mixing token types is sometimes necessary for full coverage.

**3. Auth: the dlt verified source uses a static bot token, not OAuth 2.0 flow.**
The DLT_INGESTION_RESEARCH.md notes that the Slack catalog says `oauth2` but the verified dlt source uses a static bot token. This means auth_config must contain the token directly, not OAuth credentials.

**4. Compound primary keys.**
Two streams have non-`id` primary keys:
- `messages`: `(channel, ts)`
- `access_logs`: `(user_id, ip, user_agent)`

Using only `ts` as the message PK (as the original catalog had) causes duplicate/incorrect records.

**5. Custom profile fields.**
Workspace admins can define custom profile fields (e.g. "Department", "Manager", "GitHub username"). These appear under `profile.fields` as a dynamic object keyed by field ID (`Xf06...`). The field IDs and their metadata (label, type, options) are discovered via `team.profile.get`. The shape of `profile.fields` is entirely workspace-specific and cannot be statically documented.

**6. mrkdwn vs plain text.**
Many text fields (message `text`, topic `value`, purpose `value`, attachment `text`, `pretext`) may contain Slack's `mrkdwn` markup: `*bold*`, `_italic_`, `~strikethrough~`, `<URL|link text>`, `<@U123|username>` mentions, `<!channel>`, `<!here>`, emoji shortcodes. Downstream consumers should strip or parse mrkdwn before storing/displaying.

**7. User mentions in text fields.**
Message text often contains mention tokens like `<@U1234>`, `<!channel>`, `<!here>`, `<#C1234|channel-name>`. These are display-format references that must be resolved against the users/channels lists for human-readable output.

**8. Slack Connect (external sharing) fields.**
Channels shared with external organizations carry additional fields (`is_ext_shared`, `is_pending_ext_shared`, `connected_team_ids`, `conversation_host_id`, etc.) that are absent on internal-only channels. The shapes can be unexpected when processing a mixed workspace.

**9. Enterprise Grid variants.**
Many user fields have Enterprise Grid-specific variants (`teams` instead of `team_id`, `enterprise_user` object, `W*`-prefixed IDs). Always check for both regular and Enterprise shapes when parsing user objects.

**10. File URLs expire.**
All `url_private`, `url_private_download`, `permalink`, and thumbnail URLs in file objects are signed and expire. They must be re-fetched fresh for each use; do not cache long-term.

**11. Enum drift.**
Slack adds new message subtypes, block types, entity types, and file types without versioning. Any exhaustive enum list (like the subtype table above) may become incomplete as Slack introduces new product features. Parsers should handle unknown values gracefully.

**12. `conversations.list` types parameter.**
By default `conversations.list` returns only public channels. To include private channels, DMs, and MPDMs, pass `types=public_channel,private_channel,im,mpim`. The scope `channels:read` covers public; `groups:read` covers private; `im:read` covers DMs; `mpim:read` covers MPDMs.

**13. Deleted/deactivated users remain in `users.list`.**
Deactivated users appear with `deleted=true`. Their profile data may be partially cleared. These users may still appear as authors of historical messages (`messages.user`).

**14. Message history on free workspaces.**
Free Slack workspaces enforce a 90-day message history limit. Messages older than 90 days return with `is_limited=true` and may have truncated content.

---

## Sources

- https://docs.slack.dev/reference/methods/conversations.list — channels list method
- https://docs.slack.dev/reference/objects/conversation-object/ — full conversation/channel object reference
- https://docs.slack.dev/reference/methods/conversations.info — full channel object (additional fields)
- https://docs.slack.dev/reference/methods/conversations.history — messages history method
- https://docs.slack.dev/reference/methods/conversations.replies — thread replies method
- https://docs.slack.dev/reference/events/message — message event schema and subtype list
- https://docs.slack.dev/reference/events/message/bot_message/ — bot_message subtype schema
- https://docs.slack.dev/messaging/retrieving-messages — message threading and field documentation
- https://docs.slack.dev/messaging/message-metadata/ — message metadata (event_type, event_payload)
- https://docs.slack.dev/reference/methods/users.list — users list method
- https://docs.slack.dev/reference/objects/user-object/ — full user object reference
- https://docs.slack.dev/reference/methods/team.accessLogs — access logs method
- https://docs.slack.dev/reference/methods/bots.info — bot object schema (bot_profile fields)
- https://docs.slack.dev/reference/block-kit/blocks — Block Kit block types overview
- https://docs.slack.dev/reference/block-kit/blocks/section-block — section block fields
- https://docs.slack.dev/legacy/legacy-messaging/legacy-secondary-message-attachments/ — legacy attachment fields
- https://docs.slack.dev/reference/objects/file-object/ — file object full schema
- https://docs.slack.dev/reference/methods/conversations.members — channel members list
