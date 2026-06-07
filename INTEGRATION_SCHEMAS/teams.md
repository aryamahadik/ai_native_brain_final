# Microsoft Teams (Graph) — API Data Schema

> Microsoft Teams is a chat-based collaboration workspace in Microsoft 365. This integration uses the **Microsoft Graph REST API v1.0** (base URL: `https://graph.microsoft.com/v1.0`). Auth is **OAuth2 client credentials** with the `.default` scope, granting app-level (non-delegated) access — meaning the app must be granted admin consent for application permissions such as `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All`, `Chat.Read.All`, and `User.Read.All`. Every Team is a Microsoft 365 Group sharing the same `id`; Teams-specific objects (channels, messages) are child resources under the group/team. The object hierarchy is: **Team → Channel → ChannelMessage (+ replies)** and separately **User → Chat → ChatMessage**. The `users` stream is sourced from Microsoft Entra ID (formerly Azure AD) via Graph and surfaces org-directory user records that are relevant to Teams.

---

## teams — `GET /groups?$filter=resourceProvisioningOptions/Any(x:x eq 'Team')&$count=true`

A team in Microsoft Teams is a collection of channels. In Graph, a team is a Microsoft 365 Group with the "Team" provisioning option; the group `id` and the team `id` are identical. Listing teams requires the `ConsistencyLevel: eventual` header and `$count=true` query parameter.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| id | string | Unique identifier of the team (same as the backing Microsoft 365 Group id). | no | GUID / UUID | Primary key. Stable. |
| displayName | string | The name of the team as it appears in the Teams client. | no | string, max 256 chars | Required on creation; cannot be cleared. |
| description | string | Optional free-text description of the team. | yes | string, max 1,024 chars | Null if not set. |
| classification | string | An optional sensitivity label. Must match a pre-configured value in the tenant directory. | yes | string | Null if not set. |
| createdDateTime | dateTimeOffset | Timestamp when the team was created. | yes | ISO 8601 UTC, e.g. `2024-01-15T09:00:00Z` | Read-only. Null for very old pre-GA teams. |
| isArchived | boolean | Whether the team is in read-only (archived) mode. | yes | true / false | Read-only. If null, assume false. Archived teams can still be read but not posted to. |
| internalId | string | A legacy internal ID used in audit logs and the Office 365 Management Activity API. | yes | string | Read-only. Distinct from the group/team `id`. |
| tenantId | string | The Microsoft Entra tenant ID that owns this team. | yes | GUID | Read-only. |
| visibility | string | Whether the group/team is public or private. | yes | `public`, `private` | Defaults to `public`. Passed on creation; read-only thereafter in most cases. |
| webUrl | string | A deeplink URL to the team in the Microsoft Teams client. | yes | URL string | Read-only. Treat as opaque; do not parse. |
| specialization | string | Indicates a particular use-case the team was designed for. | yes | `none`, `educationStandard`, `educationClass`, `educationProfessionalLearningCommunity`, `educationStaff`, `healthcareStandard`, `healthcareCareCoordination`, `unknownFutureValue` | Null for general-purpose teams. |
| firstChannelName | string | The name of the first channel created in the team. | yes | string | Write-only on creation only; never returned in GET/LIST responses. |
| summary | object ([teamSummary](#teamssummary-object)) | Counts of owners, members, and guests. | yes | nested object | Only returned if explicitly `$select`ed. |
| memberSettings | object ([teamMemberSettings](#teamsmembersettings-object)) | Controls what actions regular members can perform. | yes | nested object | Null if not expanded. |
| guestSettings | object ([teamGuestSettings](#teamsguestsettings-object)) | Controls what actions guests can perform. | yes | nested object | Null if not expanded. |
| messagingSettings | object ([teamMessagingSettings](#teamsmessagingsettings-object)) | Controls messaging and mention behaviors. | yes | nested object | Null if not expanded. |
| funSettings | object ([teamFunSettings](#teamsfunsettings-object)) | Controls Giphy, stickers, and meme usage. | yes | nested object | Null if not expanded. |
| classSettings | object ([teamClassSettings](#teamsclasssettings-object)) | Class-specific settings (education use case only). | yes | nested object | Only present when `specialization` is an education type. |

### teams.summary (object)

Contains aggregate membership counts. Returned only if `$select=summary` is specified.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| ownersCount | Int32 | Number of owners in the team. | yes | Integer |
| membersCount | Int32 | Number of members in the team. | yes | Integer |
| guestsCount | Int32 | Number of guests in the team. | yes | Integer |

### teams.memberSettings (object)

Controls what regular team members are permitted to do.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| allowCreateUpdateChannels | boolean | If true, members can add and update standard channels. | yes | |
| allowCreatePrivateChannels | boolean | If true, members can create private channels. | yes | |
| allowDeleteChannels | boolean | If true, members can delete channels. | yes | |
| allowAddRemoveApps | boolean | If true, members can install and remove apps. | yes | |
| allowCreateUpdateRemoveTabs | boolean | If true, members can add, update, and remove tabs. | yes | |
| allowCreateUpdateRemoveConnectors | boolean | If true, members can manage connectors. | yes | |

### teams.guestSettings (object)

Controls what guest users are permitted to do.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| allowCreateUpdateChannels | boolean | If true, guests can add and update channels. | yes | |
| allowDeleteChannels | boolean | If true, guests can delete channels. | yes | |

### teams.messagingSettings (object)

Controls messaging and mention behaviors.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| allowUserEditMessages | boolean | If true, users can edit their own messages. | yes | |
| allowUserDeleteMessages | boolean | If true, users can delete their own messages. | yes | |
| allowOwnerDeleteMessages | boolean | If true, owners can delete any message. | yes | |
| allowTeamMentions | boolean | If true, `@team` mentions are allowed. | yes | |
| allowChannelMentions | boolean | If true, `@channel` mentions are allowed. | yes | |

### teams.funSettings (object)

Controls Giphy, stickers, and meme behavior in the team.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| allowGiphy | boolean | If true, Giphy is enabled. | yes | | |
| giphyContentRating | string | Rating filter for Giphy content. | yes | `moderate`, `strict` | Only meaningful when `allowGiphy` is true. |
| allowStickersAndMemes | boolean | If true, users can share stickers and memes. | yes | | |
| allowCustomMemes | boolean | If true, users can use custom memes. | yes | | |

### teams.classSettings (object)

Education-specific settings. Only present when the team is of a class specialization type.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| notifyGuardiansAboutAssignments | boolean | If true, sends weekly assignment digest emails to guardians (requires tenant admin to enable globally). | yes | |

**Edge cases & exceptions (teams):**
- Listing teams requires `ConsistencyLevel: eventual` header AND `$count=true` query parameter; omitting either returns an error or incorrect results.
- The `resourceProvisioningOptions` property on the backing Group must contain `"Team"` — do not add or remove this value programmatically as it causes incorrect list results.
- The `id` field is shared with the Microsoft 365 Group. Querying `/teams/{id}` and `/groups/{id}` for the same entity returns the same base id.
- `summary`, `memberSettings`, `guestSettings`, `messagingSettings`, `funSettings`, and `classSettings` are **not returned by default** — they require explicit `$select` or `$expand`. Stored payloads in `integration_raw` will be sparse if these were not requested.
- `firstChannelName` is a write-only creation hint; it is never returned in list or get operations.
- `internalId` is a legacy audit-log identifier different from the GUID `id`.
- Archived teams (`isArchived=true`) are readable but cannot receive new messages.
- `specialization` and `classSettings` are only meaningful for education/healthcare tenant configurations.
- The beta API (`/beta`) exposes additional fields (e.g., `discoverySettings`, `isArchived` is settable) not present in v1.0.
- The stored payload in this system does NOT include any of the nested settings objects — only what was `$select`ed during ingestion.

**Source:** https://learn.microsoft.com/en-us/graph/api/resources/team?view=graph-rest-1.0

---

## channels — `GET /teams/{team-id}/channels`

A channel is a topic-scoped conversation space within a team where members can post messages, share files, and add tabs. Every team has at least one "General" channel (the primary channel). Channels are iterated per team (teams × channels pattern).

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| id | string | Unique identifier of the channel within its team. | no | opaque string | Primary key. Read-only. The stored payloads show 20-character alphanumeric IDs (not GUIDs). |
| displayName | string | The channel name as displayed to users in Teams. | no | string, max 50 chars | Required on creation. |
| description | string | Optional text description of the channel's purpose. | yes | string | Null if not set. |
| createdDateTime | dateTimeOffset | Timestamp when the channel was created. | yes | ISO 8601 UTC, e.g. `2026-04-19T13:58:13.140381+00:00` | Read-only. |
| membershipType | string | The type of membership model for the channel. | no | `standard`, `private`, `shared`, `unknownFutureValue` | Set on creation; immutable. Default is `standard`. Requires `Prefer: include-unknown-enum-members` header to receive `shared`. |
| email | string | The email address for sending messages to this channel via email. | yes | RFC 5321 email address | Read-only. Null unless email integration is provisioned (via `provisionEmail` API). |
| webUrl | string | A deeplink URL to the channel in the Teams client. | yes | URL string | Read-only. Treat as opaque. |
| isArchived | boolean | Whether the channel has been archived (read-only mode). | yes | true / false | Read-only. |
| isFavoriteByDefault | boolean | If true, the channel is automatically shown as a recommended channel in all members' channel lists. | yes | true / false | Can only be set programmatically via team creation. Education and frontline worker users see recommended channels automatically. |
| layoutType | string | The UI layout style of the channel. | yes | `post`, `chat`, `unknownFutureValue` | Default is `post`. `post` = threaded post-reply format; `chat` = chat-like linear flow. Can be set on creation and updated. |
| migrationMode | string | Present only if the channel was used for message migration. | yes | `inProgress`, `completed`, `unknownFutureValue` | Null for channels that never entered migration mode. |
| originalCreatedDateTime | dateTimeOffset | The original creation timestamp for a migrated channel. | yes | ISO 8601 UTC | Null for non-migrated channels. |
| tenantId | string | The Microsoft Entra tenant ID. | yes | GUID | Read-only. |
| summary | object ([channelSummary](#channelssummary-object)) | Aggregate counts of owners, members, guests, and cross-tenant indicator. | yes | nested object | Only returned if explicitly specified in `$select` on the GET channel method (not list). |

### channels.summary (object)

Contains member-count statistics for a channel. Only returned from the GET single channel endpoint when `$select=summary` is requested.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| ownersCount | Int32 | Count of owners in the channel. | yes | |
| membersCount | Int32 | Count of members in the channel. | yes | |
| guestsCount | Int32 | Count of guests in the channel. | yes | |
| hasMembersFromOtherTenants | boolean | True if the channel has members from external tenants (shared channel). | yes | Relevant for shared channels. |

**Edge cases & exceptions (channels):**
- The stored `id` values in this system are 20-character alphanumeric strings, not GUIDs — this is the actual Teams internal channel ID format returned by the API.
- `membershipType` is immutable after creation. Only `private` and `shared` channels support adding members directly to the channel (without adding to the team). Standard channels inherit the full team membership.
- `email` is null by default and only populated after calling the `provisionEmail` API action on that channel.
- `summary` is only available from the GET single channel endpoint with `$select=summary`, not from the list endpoint.
- `isFavoriteByDefault` can only be set to `true` programmatically at team creation time.
- `layoutType` and `migrationMode` are newer fields that may not be present in older channel records.
- The General (primary) channel of a team is accessible via `GET /teams/{id}/primaryChannel` — it cannot be deleted.
- Private channels have their files stored in a separate SharePoint site (not the team's main site).
- Shared channels can be shared with users from other tenants; `hasMembersFromOtherTenants` in the summary indicates this.
- The stored payloads in this system contain only: `id`, `displayName`, `createdDateTime`, `membershipType` — significantly sparser than what the API returns.
- `description`, `email`, `webUrl`, `isArchived`, `isFavoriteByDefault`, `layoutType`, `tenantId`, and `summary` are NOT present in our stored payloads.

**Source:** https://learn.microsoft.com/en-us/graph/api/resources/channel?view=graph-rest-1.0

---

## channel_messages — `GET /teams/{team-id}/channels/{channel-id}/messages`

Represents an individual message posted in a Teams channel. Messages can be root-level posts or replies (when `replyToId` is set). Both root messages and reply messages share the same `chatMessage` schema. Channel messages are iterated per channel, with no server-side date filter available — the cursor is client-side on `lastModifiedDateTime`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| id | string | Unique ID of the message within its channel (or within a reply thread). | no | numeric string (e.g., `"17744752550"`) | Primary key within its parent. NOT globally unique — the same id value can appear in different channels. Globally unique key is `(teamId, channelId, id)`. |
| createdDateTime | dateTimeOffset | Timestamp when the message was originally created. | yes | ISO 8601 UTC with offset, e.g. `2026-03-25T21:47:35.683540+00:00` | Read-only. |
| lastModifiedDateTime | dateTimeOffset | Timestamp of the last modification — set at creation and updated on any edit, reaction add/remove, or reply. | yes | ISO 8601 UTC with offset | Read-only. This is the incremental cursor field used in this system. |
| lastEditedDateTime | dateTimeOffset | Timestamp of the last user-initiated text edit to the message. | yes | ISO 8601 UTC | Read-only. Null if never edited. The Teams UI shows an "Edited" indicator when this is set. |
| deletedDateTime | dateTimeOffset | Timestamp when the message was soft-deleted. | yes | ISO 8601 UTC | Read-only. Null if message is active. Deleted messages are still returned by the API with body content redacted. |
| messageType | string | The type of message. | no | `message`, `chatEvent`, `typing`, `unknownFutureValue`, `systemEventMessage` | `message` is the standard user post. `systemEventMessage` (requires evolvable enum header) represents system-generated events (e.g., member added). `chatEvent` is for older event format. |
| subject | string | The subject line of the message, if set (channel posts can have a subject). | yes | plaintext string | Null for replies and conversational messages without subjects. Present in our stored payloads. |
| body | object ([itemBody](#channel_messagebody-object)) | The content of the message. | no | nested object | Always present. |
| from | object ([chatMessageFromIdentitySet](#channel_messagefrom-object)) | Identity of the sender. | yes | nested object | Null for system-generated messages and deleted messages. |
| channelIdentity | object ([channelIdentity](#channel_messagechannelidentity-object)) | Identifies the team and channel the message belongs to. | yes | nested object | Only present on channel messages; absent on chat messages. |
| chatId | string | If the message was sent in a 1:1 or group chat, the chat's ID. | yes | string | Null for channel messages. Only set on chat messages. |
| replyToId | string | The ID of the parent root message if this is a reply. | yes | numeric string | Null for root-level messages. Read-only. Applies only to channel messages, not chats. |
| etag | string | Version identifier of the message; changes on every modification. | yes | string | Read-only. Use for change detection. |
| importance | string | The importance level set by the sender. | yes | `normal`, `high`, `urgent` | Defaults to `normal`. |
| locale | string | Locale of the message as set by the client. | yes | IETF BCP 47 tag | Always `en-us` in practice per the API docs. |
| webUrl | string | Deeplink URL to the message in the Teams client. | yes | URL string | Read-only. |
| summary | string | Summary text suitable for push notifications and fallback views. | yes | plaintext string | Only applies to channel messages. Null on chat messages. |
| policyViolation | object ([chatMessagePolicyViolation](#channel_messagepolicyviolation-object)) | DLP policy violation details if this message was flagged. | yes | nested object | Null if no DLP policy was triggered. |
| reactions | array of [chatMessageReaction](#channel_messagereaction-object) | List of emoji reactions on the message. | yes | array, may be empty | Empty array if no reactions. |
| mentions | array of [chatMessageMention](#channel_messagemention-object) | List of @mentions in the message. | yes | array, may be empty | When mentions are present, the `body.content` is always HTML (with `<at>` tags). |
| attachments | array of [chatMessageAttachment](#channel_messageattachment-object) | References to attached files, cards, tabs, or forwarded messages. | yes | array, may be empty | Empty array if no attachments. |
| messageHistory | array of [chatMessageHistoryItem](#channel_messagemessagehistory-object) | History of edits and reaction changes on this message. | yes | array | Empty or absent if no history. Includes modification time and action type. |
| eventDetail | object | Details of a system event (for `messageType = systemEventMessage`). | yes | eventMessageDetail | Only present on system event messages. Shape varies by event type. |

### channel_message.body (object)

Represents the rendered content of the message.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| contentType | string | The format of the `content` field. | no | `text`, `html` | Always `html` when the message contains any `@mention`. Our stored payloads show both `text` and `html` values. |
| content | string | The message text, either as plain text or HTML. | yes | string | HTML content uses `<div>`, `<at>`, `<img>` tags. Null for system events. |

### channel_message.from (object)

Represents the sender identity, inheriting from `chatMessageFromIdentitySet`.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| user | object ([teamworkUserIdentity](#channel_messagefromuser-object)) | The user who sent the message. | yes | Null if sent by a bot or system. |
| application | object (identity) | The application/bot that sent the message. | yes | Present when the sender is a bot or app. |
| device | object (identity) | The device identity. Not currently used by Teams. | yes | Always null in practice. |

### channel_message.from.user (teamworkUserIdentity)

Extends the base `identity` type with Teams-specific fields.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| id | string | The user's Microsoft Entra Object ID (GUID). | yes | GUID | Our stored payloads show only `displayName` in the user object, not `id`. |
| displayName | string | The user's display name. | yes | string | Present in our stored payloads. |
| userIdentityType | string | The type of user identity. | yes | `aadUser`, `onPremiseAadUser`, `anonymousGuest`, `federatedUser`, `personalMicrosoftAccountUser`, `skypeUser`, `phoneUser`, `emailUser`, `unknownFutureValue` | |
| tenantId | string | The tenant the user belongs to. | yes | GUID | Optional. |

### channel_message.from.application / device (identity)

Base identity object used for application and device senders.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| id | string | Unique identifier of the identity/actor. | yes | GUID or app ID |
| displayName | string | Display name of the identity. | yes | May be stale if user renamed. |
| tenantId | string | Tenant that owns the identity. | yes | GUID, optional. |

### channel_message.channelIdentity (object)

Identifies the team and channel where the message was posted.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| teamId | string | The GUID of the team. | yes | Same as the team's `id`. |
| channelId | string | The ID of the channel. | yes | Same as the channel's `id`. |

### channel_message.reactions (array element: chatMessageReaction)

Each element represents one user's reaction to the message.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| reactionType | string | The type of reaction. | no | Unicode character string, or named values: `like`, `angry`, `sad`, `laugh`, `heart`, `surprised`, `custom` | `custom` uses a hosted content URL. |
| createdDateTime | dateTimeOffset | When this reaction was added. | yes | ISO 8601 UTC | |
| displayName | string | The display name of the reaction (for custom reactions). | yes | string | |
| reactionContentUrl | string | URL for a custom reaction's hosted image. | yes | URL | Only present when `reactionType = custom`. |
| user | object (chatMessageReactionIdentitySet) | The user who reacted. | yes | nested object | Contains `user` (identity sub-object with `id`, `displayName`, `userIdentityType`). |

### channel_message.mentions (array element: chatMessageMention)

Each element represents one @mention within the message body.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| id | Int32 | The ordinal index of this mention. Matches the `id` attribute in the HTML `<at id="N">` tag in the body. | no | integer starting at 0 | |
| mentionText | string | The display text of the mention (e.g., the user's display name or "channel"). | yes | string | |
| mentioned | object (chatMessageMentionedIdentitySet) | The entity that was mentioned. | yes | nested object | Contains sub-keys: `user`, `application`, `device`, `conversation` (for team/channel/chat). Each is an identity object. |

### channel_message.attachments (array element: chatMessageAttachment)

Each element represents an attachment (file, adaptive card, forwarded message, etc.).

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| id | string | Read-only unique ID of the attachment. | yes | string | |
| contentType | string | MIME type or special attachment type token. | yes | `reference`, `forwardedMessageReference`, `application/vnd.microsoft.card.codesnippet`, `application/vnd.microsoft.card.announcement`, or any Bot Framework Attachment object contentType | |
| content | string | Content of the attachment. For rich cards, this is a JSON string of the card object. | yes | string or JSON-encoded object | Mutually exclusive with `contentUrl`. |
| contentUrl | string | URL of the attachment content (used for `reference` type — links to a file). | yes | URL string | Mutually exclusive with `content`. |
| name | string | Display name of the attachment. | yes | string | |
| thumbnailUrl | string | URL to a thumbnail image for preview. | yes | URL string | Optional, used by channels that support thumbnails. |
| teamsAppId | string | The ID of the Teams app associated with the attachment. | yes | string | Used to attribute card messages to a specific Teams app. |

### channel_message.messageHistory (array element: chatMessageHistoryItem)

Each element records a modification event (edit or reaction change) on the message.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| modifiedDateTime | dateTimeOffset | When the modification occurred. | yes | ISO 8601 UTC | |
| actions | string | The action that was taken. | yes | `reactionAdded`, `reactionRemoved`, `actionUndefined` | |
| reaction | object (chatMessageReaction) | The reaction that was added/removed. | yes | nested object | Only present for reaction events. |

### channel_message.policyViolation (object)

Set by a DLP (Data Loss Prevention) application when the message contains sensitive content.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| dlpAction | string | The action the DLP provider took on the message. | yes | `None`, `NotifySender`, `BlockAccess`, `BlockAccessExternal` | |
| justificationText | string | Justification text if the sender overrode the policy violation. | yes | string | |
| userAction | string | The action the user took in response to the violation. | yes | `None`, `Override`, `ReportFalsePositive` | |
| verdictDetails | string | What override actions the sender is permitted to take. | yes | `None`, `AllowFalsePositiveOverride`, `AllowOverrideWithoutJustification`, `AllowOverrideWithJustification` | `AllowOverrideWithoutJustification` and `AllowOverrideWithJustification` are mutually exclusive. |
| policyTip | object (chatMessagePolicyViolationPolicyTip) | Information shown to the sender explaining the violation. | yes | nested object with `complianceUrl`, `generalText`, `matchedConditionDescriptions` | |

**Edge cases & exceptions (channel_messages):**
- The `id` field is a numeric string (epoch-millisecond timestamp-based), NOT a GUID. It is unique within a channel but NOT globally unique — the same numeric id can exist in different channels. The true globally-unique composite key is `(teamId, channelId, messageId)`.
- The `GET /teams/{id}/channels/{id}/messages` endpoint has **no server-side date filter** (`$filter` on timestamp is not supported). Incremental sync is client-side only: fetch all pages and compare `lastModifiedDateTime` against the stored cursor.
- Replies are NOT returned inline in the root message list. To get replies, call `GET /teams/{id}/channels/{id}/messages/{id}/replies`. A reply has `replyToId` set to the root message id.
- When a message is soft-deleted, the body content is replaced with a `<systemEventMessage>` or null-ish content. `deletedDateTime` is set but the message record persists.
- When `mentions` is non-empty, `body.contentType` is always `html` regardless of what the sender typed.
- The `eventDetail` property is only present when `messageType = systemEventMessage` and its shape varies by event type (member added, member removed, channel renamed, etc.).
- `policyViolation` is only returned if a DLP application has flagged the message.
- `messageHistory` is only returned if the message has been edited or had reactions added/removed.
- Our stored payloads contain only: `id`, `createdDateTime`, `lastModifiedDateTime`, `messageType`, `subject`, `body` (with `contentType` and `content`), and `from.user.displayName`. All other fields (reactions, attachments, mentions, channelIdentity, policyViolation, etag, importance, locale, replyToId, webUrl, summary, messageHistory, lastEditedDateTime, deletedDateTime) are NOT stored.
- Deleted message bodies are redacted; `deletedDateTime` is the signal.
- Maximum of 20 replies per root message can be embedded in some API responses; beyond that, use the replies sub-endpoint.

**Source:** https://learn.microsoft.com/en-us/graph/api/resources/chatmessage?view=graph-rest-1.0

---

## chat_messages — `GET /chats/{chat-id}/messages` (delta endpoint for incremental: `GET /chats/{chat-id}/messages/delta`)

Represents an individual message in a 1:1 chat, group chat, or meeting chat. These are distinct from channel messages — they exist in the context of a `chat` object rather than a channel. The `chatMessage` resource schema is shared between channel messages and chat messages; the same field definitions apply. Chat messages are accessed per-chat, and chats are enumerated per-user (`GET /users/{id}/chats`). The delta endpoint supports incremental sync with up to 8 months of history.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| id | string | Unique ID of the message within its chat. | no | numeric string (e.g., `"17786509870"`) | NOT globally unique. Same numeric id can appear in different chats. Composite key: `(chatId, messageId)`. |
| createdDateTime | dateTimeOffset | When the message was created. | yes | ISO 8601 UTC with offset, e.g. `2026-05-13T05:43:07.461131+00:00` | Read-only. |
| lastModifiedDateTime | dateTimeOffset | Last modification timestamp (creation or any change). | yes | ISO 8601 UTC with offset | Cursor field for incremental sync. |
| lastEditedDateTime | dateTimeOffset | When the message text was last edited by the user. | yes | ISO 8601 UTC | Null if never edited. |
| deletedDateTime | dateTimeOffset | When the message was soft-deleted. | yes | ISO 8601 UTC | Null if active. |
| messageType | string | The type of chat message. | no | `message`, `chatEvent`, `typing`, `unknownFutureValue`, `systemEventMessage` | `message` is the standard value. |
| subject | string | Subject line (rarely used in chats vs channel posts). | yes | string | Usually null for 1:1 and group chats. |
| body | object ([itemBody](#channel_messagebody-object)) | Message content. | no | nested object | Same structure as channel messages. Our stored payloads show `contentType: text` for chat messages. |
| from | object ([chatMessageFromIdentitySet](#channel_messagefrom-object)) | Sender identity. | yes | nested object | Null for system-generated messages. Our stored payloads include only `from.user.displayName`. |
| chatId | string | The ID of the chat this message belongs to. | yes | string | Set for chat messages; null for channel messages. |
| channelIdentity | object | Always null for chat messages. | yes | null | Chat messages do not have a channelIdentity. |
| replyToId | string | Null for chat messages (threading model differs). | yes | null | Threaded replies in chats use a different mechanism than channel reply-to. |
| etag | string | Version identifier. | yes | string | |
| importance | string | Importance level. | yes | `normal`, `high`, `urgent` | |
| locale | string | Locale of the message. | yes | IETF BCP 47 | Always `en-us` per docs. |
| webUrl | string | Deeplink to the message in Teams. | yes | URL string | |
| summary | string | Summary for push notifications. | yes | string | Null for chat messages (only meaningful in channels). |
| policyViolation | object | DLP policy violation, if any. | yes | nested object | Same structure as channel_messages. |
| reactions | array | Emoji reactions on the message. | yes | array | Same structure as channel_messages. |
| mentions | array | @mentions in the message. | yes | array | Same structure as channel_messages. |
| attachments | array | File or card attachments. | yes | array | Same structure as channel_messages. |
| messageHistory | array | History of edits and reaction events. | yes | array | Same structure as channel_messages. |
| eventDetail | object | System event details (for `systemEventMessage` type). | yes | eventMessageDetail | Shape varies by event. |

**Edge cases & exceptions (chat_messages):**
- **Delta endpoint and 8-month history limit**: The chat messages delta endpoint (`/chats/{id}/messages/delta`) limits history to 8 months. Messages older than 8 months from the present cannot be retrieved via delta; full backfill requires listing all messages directly.
- Chats themselves are not a top-level listable resource for apps — they must be enumerated per-user via `GET /users/{user-id}/chats`. This requires iterating all users, which is an N×M operation (users × their chats).
- The DLT research notes that the `chats` endpoint path in the catalog is wrong — the correct path is `/users/{id}/chats` (not a flat `/chats` resource), and chats must be deduplicated by chat id across users.
- Chat messages (1:1 and group chats) do not have a `subject` field in practice — it appears only in some meeting chat messages.
- The `from` field is null for system event messages (e.g., user joined a chat notification).
- The stored payloads in this system contain only: `id`, `createdDateTime`, `lastModifiedDateTime`, `messageType`, `body` (with `contentType` and `content`), and `from.user.displayName`. There is no `subject` field in the stored chat_messages payloads (vs channel_messages which do have it for posts).
- 1:1 chats, group chats, and meeting chats all use the same schema and endpoint pattern. There is no API-level field that directly identifies which type of chat a message belongs to — you must look at the parent chat's `chatType` field.
- The `summary` field is always null for chat messages.

**Source:** https://learn.microsoft.com/en-us/graph/api/resources/chatmessage?view=graph-rest-1.0

---

## users — `GET /users`

Represents a Microsoft Entra ID (formerly Azure AD) user account that is a member of the organization. The Teams integration uses this stream to enumerate org users, which are then used to drive chat message retrieval. The user resource is an open type (extensible) and inherits from `directoryObject`. Only a subset of fields are returned by default; most require explicit `$select`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| id | string | Unique identifier of the user (Microsoft Entra Object ID). | no | GUID | Primary key. Stable. Returned by default. |
| displayName | string | Full display name of the user (typically First + Last). | no | string, max 256 chars | Returned by default. Required on creation. |
| mail | string | Primary SMTP email address (e.g., `user@domain.com`). | yes | RFC 5321 email | Returned by default. Null for users without a mailbox. Present in our stored payloads. |
| jobTitle | string | The user's job title as set in the directory. | yes | string, max 128 chars | Returned by default. Present in our stored payloads. |
| accountEnabled | boolean | Whether the user account is enabled (active). | yes | true / false | Requires `$select` to retrieve per docs, but present in our stored payloads — likely selected during ingestion. |
| givenName | string | First name (given name). | yes | string, max 64 chars | Returned by default. |
| surname | string | Last name (family name). | yes | string, max 64 chars | Returned by default. |
| userPrincipalName | string | The UPN — the Internet-style login name (`alias@domain`). | yes | RFC 822 format | Returned by default. Required on creation. Used as login identity. |
| businessPhones | string[] | Work telephone numbers. | yes | array of strings | Returned by default. Only one number can be set, though the type is an array. Read-only for on-premises synced users. |
| mobilePhone | string | Primary mobile phone number. | yes | string, max 64 chars | Returned by default. |
| officeLocation | string | Office location in the user's place of business. | yes | string | Returned by default. |
| preferredLanguage | string | Preferred language for the user. | yes | RFC 4646 tag, e.g. `en-US` | Returned by default. |
| userType | string | Classifies whether the user is a member or guest. | yes | `Member`, `Guest` | Requires `$select`. |
| aboutMe | string | Free-form text: user's self-description. | yes | string | Requires `$select`. |
| accountEnabled | boolean | Whether the account is active. | yes | true / false | Requires `$select` per docs, but present in stored payloads. |
| ageGroup | string | Age group classification. | yes | `null`, `Minor`, `NotAdult`, `Adult` | Requires `$select`. Used for compliance. |
| assignedLicenses | assignedLicense[] | Licenses assigned to the user (including group-inherited). | yes | array of objects | Requires `$select`. Not nullable but may be empty. |
| assignedPlans | assignedPlan[] | Microsoft service plans assigned. | yes | array, read-only | Requires `$select`. |
| birthday | DateTimeOffset | User's birthday. | yes | ISO 8601 UTC | Requires `$select`. |
| city | string | City where the user is located. | yes | string, max 128 chars | Requires `$select`. |
| companyName | string | Company name associated with the user. | yes | string, max 64 chars | Requires `$select`. |
| consentProvidedForMinor | string | Whether parental consent was obtained for a minor. | yes | `null`, `Granted`, `Denied`, `NotRequired` | Requires `$select`. |
| country | string | Country or region code (e.g., `US`, `UK`). | yes | ISO 3166-2 two-letter | Requires `$select`. |
| createdDateTime | DateTimeOffset | When the user account was created. | yes | ISO 8601 UTC | Requires `$select`. Read-only. Null for some pre-June 2018 users. |
| creationType | string | How the user account was created. | yes | `null` (regular), `Invitation`, `LocalAccount`, `EmailVerified`, `SelfServiceSignUp` | Requires `$select`. Read-only. |
| customSecurityAttributes | customSecurityAttributeValue | Custom security attributes assigned by the tenant. | yes | open complex type | Requires `$select`. Requires special permissions to read/write. |
| deletedDateTime | DateTimeOffset | When the user was deleted (soft-delete). | yes | ISO 8601 UTC | Requires `$select`. Read-only. |
| department | string | Department where the user works. | yes | string, max 64 chars | Requires `$select`. |
| employeeHireDate | DateTimeOffset | Hire date or future start date. | yes | ISO 8601 UTC | Requires `$select`. |
| employeeId | string | Employee identifier assigned by the organization. | yes | string, max 16 chars | Requires `$select`. |
| employeeLeaveDateTime | DateTimeOffset | When the user left or will leave the organization. | yes | ISO 8601 UTC | Requires `$select`. Special permissions required. |
| employeeOrgData | employeeOrgData | Organizational data (division, cost center). | yes | nested object | Requires `$select`. |
| employeeType | string | Worker type classification. | yes | string, e.g. `Employee`, `Contractor`, `Consultant`, `Vendor` | Requires `$select`. |
| externalUserState | string | Invitation status for guest users. | yes | `PendingAcceptance`, `Accepted`, null | Requires `$select`. Only set for invited guests. |
| externalUserStateChangeDateTime | DateTimeOffset | When `externalUserState` last changed. | yes | ISO 8601 UTC | Requires `$select`. |
| faxNumber | string | Fax number. | yes | string | Requires `$select`. |
| hireDate | DateTimeOffset | Hire date (SharePoint-specific field). | yes | ISO 8601 UTC | Requires `$select`. Prefer `employeeHireDate` instead. |
| identities | objectIdentity[] | Sign-in identities (local account, federated, social). | yes | array of objects | Requires `$select`. Each has `signInType`, `issuer`, `issuerAssignedId`. |
| imAddresses | string[] | SIP addresses for IM/VOIP. | yes | array of strings | Requires `$select`. Read-only. |
| interests | string[] | User's listed interests. | yes | array of strings | Requires `$select`. |
| isManagementRestricted | boolean | Whether the user is in a restricted management administrative unit. | yes | true / false | Requires `$select`. Read-only. |
| isResourceAccount | boolean | Reserved for future use. Do not use. | yes | true / false | |
| lastPasswordChangeDateTime | DateTimeOffset | When the user last changed their password. | yes | ISO 8601 UTC | Requires `$select`. |
| legalAgeGroupClassification | string | Computed legal age group. | yes | `null`, `Undefined`, `MinorWithOutParentalConsent`, `MinorWithParentalConsent`, `MinorNoParentalConsentRequired`, `NotAdult`, `Adult` | Requires `$select`. Read-only, computed from `ageGroup` + `consentProvidedForMinor`. |
| licenseAssignmentStates | licenseAssignmentState[] | Per-license assignment state (direct vs group-inherited). | yes | array | Requires `$select`. Read-only. |
| mailboxSettings | mailboxSettings | Settings for the user's primary mailbox (auto-reply, locale, timezone). | yes | nested object | Requires `$select`. |
| mailNickname | string | The mail alias (part before `@` in email). | yes | string, max 64 chars | Requires `$select`. Required on creation. |
| mySite | string | URL to the user's SharePoint personal site (MySite). | yes | URL string | Requires `$select`. |
| onPremisesDistinguishedName | string | Active Directory DN for on-premises synced users. | yes | string | Requires `$select`. Read-only. |
| onPremisesDomainName | string | On-premises FQDN domain name. | yes | string | Requires `$select`. Read-only. |
| onPremisesExtensionAttributes | onPremisesExtensionAttributes | 15 Exchange custom attributes (`extensionAttribute1`–`extensionAttribute15`). | yes | nested object | Requires `$select`. |
| onPremisesImmutableId | string | Immutable ID linking to on-premises AD user. | yes | string | Requires `$select`. |
| onPremisesLastSyncDateTime | DateTimeOffset | Last on-premises sync timestamp. | yes | ISO 8601 UTC | Requires `$select`. Read-only. |
| onPremisesProvisioningErrors | onPremisesProvisioningError[] | Sync errors from on-premises provisioning. | yes | array | Requires `$select`. |
| onPremisesSamAccountName | string | On-premises SAM account name. | yes | string | Requires `$select`. Read-only. |
| onPremisesSecurityIdentifier | string | On-premises SID. | yes | string | Requires `$select`. Read-only. |
| onPremisesSyncEnabled | boolean | Whether user is being synced from on-premises AD. | yes | true / false | Requires `$select`. Read-only. |
| onPremisesUserPrincipalName | string | On-premises UPN. | yes | string | Requires `$select`. Read-only. |
| otherMails | string[] | Other email addresses for the user. | yes | array, max 250 items | Requires `$select`. No accent characters. |
| passwordPolicies | string | Password policy overrides for this user. | yes | `DisableStrongPassword`, `DisablePasswordExpiration`, or comma-separated combination | Requires `$select`. |
| passwordProfile | passwordProfile | Password and force-change-on-next-login settings. | yes | nested object with `password`, `forceChangePasswordNextSignIn`, `forceChangePasswordNextSignInWithMfa` | Requires `$select`. Write-only in most contexts (password not returned). |
| pastProjects | string[] | List of past projects. | yes | array of strings | Requires `$select`. |
| postalCode | string | Postal/ZIP code. | yes | string, max 40 chars | Requires `$select`. |
| preferredDataLocation | string | Preferred data residency location. | yes | string | For OneDrive Multi-Geo. |
| preferredName | string | Preferred name. Not supported — always returns empty string. | yes | string | Requires `$select`. |
| provisionedPlans | provisionedPlan[] | Provisioned Microsoft service plans. | yes | array | Requires `$select`. Read-only. |
| proxyAddresses | string[] | All email proxy addresses (SMTP + smtp variants). | yes | array, read-only via Graph | Requires `$select`. Primary SMTP is uppercase `SMTP:`. |
| refreshTokensValidFromDateTime | DateTimeOffset | All tokens issued before this time are invalid. | yes | ISO 8601 UTC | Requires `$select`. Read-only. |
| responsibilities | string[] | User's listed responsibilities. | yes | array of strings | Requires `$select`. |
| schools | string[] | Schools the user attended. | yes | array of strings | Requires `$select`. |
| securityIdentifier | string | Windows SID for the user. | yes | string | Returned by default. Read-only. |
| serviceProvisioningErrors | serviceProvisioningError[] | Errors from federated service provisioning. | yes | array | Read-only. |
| showInAddressList | boolean | Whether to include in the Outlook GAL. | yes | true / false | Managed via M365 admin center; do not set via Graph. |
| signInActivity | signInActivity | Last sign-in date and request ID. | yes | nested object | Requires `$select`. Requires P1/P2 license + AuditLog.Read.All permission. Null for users who never signed in or signed in before April 2020. |
| signInSessionsValidFromDateTime | DateTimeOffset | All session tokens before this time are invalid. | yes | ISO 8601 UTC | Requires `$select`. Read-only. |
| skills | string[] | User's listed skills. | yes | array of strings | Requires `$select`. |
| state | string | State or province in address. | yes | string, max 128 chars | Requires `$select`. |
| streetAddress | string | Street address of the workplace. | yes | string, max 1,024 chars | Requires `$select`. |
| usageLocation | string | Two-letter country code for license assignment compliance. | yes | ISO 3166-1 alpha-2, e.g. `US`, `JP`, `GB` | Requires `$select`. Required for license assignment. |
| userType | string | Whether the user is a Member or Guest. | yes | `Member`, `Guest` | Requires `$select`. |

**Edge cases & exceptions (users):**
- **Default vs. `$select` fields**: Only `businessPhones`, `displayName`, `givenName`, `id`, `jobTitle`, `mail`, `mobilePhone`, `officeLocation`, `preferredLanguage`, `surname`, `userPrincipalName`, and `securityIdentifier` are returned by default. Every other field requires explicit `$select`. The stored payloads in this system contain only `id`, `displayName`, `mail`, `jobTitle`, and `accountEnabled` — a minimal subset.
- `accountEnabled` technically requires `$select` per docs, but it appears in our stored payloads, suggesting it was explicitly selected.
- The `user` resource is an **open type** — tenants can add custom properties via directory schema extensions. These appear alongside the standard fields in API responses with an extension prefix (e.g., `extension_<appId>_<fieldName>`).
- `signInActivity` requires an **Entra ID P1 or P2 license** and the `AuditLog.Read.All` permission. Missing these produces no error — the field simply returns null.
- `customSecurityAttributes` requires additional special permissions (`CustomSecAttributeAssignment.Read.All`) beyond the standard user-read permissions.
- On-premises synced users (`onPremisesSyncEnabled = true`) have several fields as read-only in Graph (e.g., `businessPhones`, `onPremises*` fields).
- `passwordProfile.password` is write-only; it is never returned in GET responses.
- `preferredName` is documented but always returns an empty string — it is not supported.
- `deletedDateTime` is only set when the user is in the "deleted items" recycle bin (soft-deleted users are accessible for 30 days before permanent deletion).
- Guest users (`userType = Guest`) have `externalUserState` and `externalUserStateChangeDateTime` fields set; regular members have these as null.
- `isResourceAccount` is documented as "reserved for future use" — do not use it.
- The `showInAddressList` property is known to be out of sync with Microsoft Exchange; manage it via the M365 admin center.
- `signInActivity` is not returned for users who last signed in before April 2020.
- The users endpoint returns all org users including guests, service principals' associated users, and disabled accounts. Filter by `accountEnabled eq true` for active users only.
- `mail` can be null for users who exist in the directory but have no Exchange mailbox (e.g., some guest users or Azure-only accounts).

**Source:** https://learn.microsoft.com/en-us/graph/api/resources/user?view=graph-rest-1.0

---

## Cross-object relationships & identifiers

| Relationship | How | Stability |
|---|---|---|
| Team → Channel | Channel's parent team is implicit in the URL path (`/teams/{team-id}/channels`). No explicit foreign key in the channel object itself. | Team `id` is stable (GUID). |
| Channel → ChannelMessage | Message's parent channel is implicit in the URL path. The `channelIdentity` sub-object on the message carries both `teamId` and `channelId`. | Channel `id` is stable (alphanumeric string). |
| ChatMessage → Chat | The message's `chatId` field. | Chat `id` is stable. |
| ChannelMessage.from → User | `from.user.id` (Entra Object ID GUID) links to the `users` stream `id`. Our stored payloads only carry `displayName`, not the `id` — the join to the users stream requires the full payload with `id` selected. | User `id` (GUID) is stable for the lifetime of the account. |
| Team → Group | `team.id = group.id`. Teams and Microsoft 365 Groups share the same GUID. | Stable. |
| ChannelMessage reply → root | `replyToId` on the reply holds the `id` of the root message. | Stable within the channel scope. |
| User → Team membership | `GET /teams/{id}/members` returns `conversationMember` objects with `userId` referencing the user's GUID. Not a direct field on user or team objects. | User `id` stable. |

**Important id caveats:**
- Channel `id` values are 20-character alphanumeric strings, not GUIDs.
- Message `id` values are large numeric strings (epoch-ms based). They are only unique within their parent channel or chat.
- User `id` values are GUIDs and are globally unique and stable.
- Team `id` values are GUIDs (same as the backing group GUID).
- A user's `userPrincipalName` (UPN) can change (e.g., name change, domain migration). Use `id` (GUID) as the stable join key.

---

## Integration-wide exceptions, gotchas & dynamic fields

**1. ConsistencyLevel header for listing teams.**
The `GET /groups?$filter=resourceProvisioningOptions/Any(x:x eq 'Team')` query requires both `ConsistencyLevel: eventual` AND `$count=true` in the query string. Omitting either causes the request to fail or return incorrect results. This is an Entra ID eventual-consistency requirement for advanced filters.

**2. No server-side date filter on channel messages.**
`GET /teams/{id}/channels/{id}/messages` does NOT support `$filter` on `createdDateTime` or `lastModifiedDateTime`. The endpoint pages all messages; incremental sync is purely client-side (filter by stored max cursor). This means every incremental run is O(all messages in the channel), not O(new messages). At scale, this is expensive.

**3. Chat message delta endpoint — 8-month hard limit.**
The delta endpoint for chat messages (`/chats/{id}/messages/delta`) can only retrieve messages from the last 8 months. There is no way to get older chat messages via delta. Full historical backfill requires the non-delta listing endpoint.

**4. Nested iteration (N×M problem).**
Teams × Channels × Messages is a three-level nested enumeration. Similarly, Users × Chats × Chat Messages is three levels. API call count = (number of teams) × (avg channels per team) × (pages per channel). This can be very large for enterprise tenants with hundreds of teams.

**5. Reply messages require a separate call.**
Root channel message listings from `GET /teams/{id}/channels/{id}/messages` do NOT include replies inline. Each reply thread requires a separate call to `GET /teams/{id}/channels/{id}/messages/{id}/replies`. This is another N-level fan-out.

**6. `from` is null for deleted and system messages.**
When a message has been deleted or is a system event (`messageType = systemEventMessage`), the `from` field is null. Pipelines must handle this null gracefully.

**7. Soft-delete behavior.**
Deleted messages retain their `id` in the API response but have `deletedDateTime` set and their body content replaced (usually nulled or set to a system notice). There is no hard-delete tombstone emitted proactively — you only discover deletion by re-fetching the message.

**8. Evolvable enums — `unknownFutureValue` sentinel.**
Several enum fields use the `unknownFutureValue` sentinel pattern. New enum values may appear in the future. To receive newly-added enum members (like `shared` in `channelMembershipType`), callers must send the `Prefer: include-unknown-enum-members` request header.

**9. Multi-cloud / sovereign cloud routing.**
Microsoft Teams Graph API is available in commercial, GCC-High, DoD, and China 21Vianet clouds with different base URLs and different OAuth endpoints. The `api_base_url_options` in the integration config controls which endpoint is used. A wrong base URL returns 401 or empty results silently.

**10. Permission model — app vs. delegated.**
This integration uses OAuth2 client credentials (app permissions), not delegated (on-behalf-of-user). This means: (a) the app must be granted admin consent for each permission, (b) the app can read all teams, channels, and messages in the tenant (not just those visible to a specific user), and (c) some fields require additional permissions beyond basic read scopes (e.g., `signInActivity` for users requires `AuditLog.Read.All`).

**11. `teams` stream is not in stored payloads.**
Our stored `integration_raw` records for the `teams` slug include only: `channel_messages`, `chat_messages`, `channels`, and `users`. There is no `teams` stream in stored data despite the DLT catalog listing it — the teams stream may not have been ingested yet or was captured as part of the groups traversal without being stored separately.

**12. Stored payload sparseness.**
All four stored streams have significantly sparser payloads than what the API can return:
- `users`: only `id`, `displayName`, `mail`, `jobTitle`, `accountEnabled`
- `channels`: only `id`, `displayName`, `createdDateTime`, `membershipType`
- `channel_messages`: only `id`, `createdDateTime`, `lastModifiedDateTime`, `messageType`, `subject`, `body.contentType`, `body.content`, `from.user.displayName`
- `chat_messages`: same as channel_messages minus `subject`

**13. Rate limits.**
Microsoft Graph applies throttling per-application per-tenant. For Teams APIs, the limits are documented at https://learn.microsoft.com/en-us/graph/throttling#microsoft-teams-service-limits. Exceeding limits returns HTTP 429 with a `Retry-After` header.

**14. Open type extensions on users.**
The user resource is an open type. Tenants may add custom schema extension properties. These appear in API responses with extension-namespaced keys (e.g., `extension_<appId>_<customField>`). Our ingestion pipeline does not explicitly handle these, so custom fields would appear as additional keys in the payload JSON if they were returned.

---

## Sources

- Teams API overview: https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview?view=graph-rest-1.0
- team resource type: https://learn.microsoft.com/en-us/graph/api/resources/team?view=graph-rest-1.0
- channel resource type: https://learn.microsoft.com/en-us/graph/api/resources/channel?view=graph-rest-1.0
- chatMessage resource type: https://learn.microsoft.com/en-us/graph/api/resources/chatmessage?view=graph-rest-1.0
- user resource type: https://learn.microsoft.com/en-us/graph/api/resources/user?view=graph-rest-1.0
- teamFunSettings: https://learn.microsoft.com/en-us/graph/api/resources/teamfunsettings?view=graph-rest-1.0
- teamGuestSettings: https://learn.microsoft.com/en-us/graph/api/resources/teamguestsettings?view=graph-rest-1.0
- teamMemberSettings: https://learn.microsoft.com/en-us/graph/api/resources/teammembersettings?view=graph-rest-1.0
- teamMessagingSettings: https://learn.microsoft.com/en-us/graph/api/resources/teammessagingsettings?view=graph-rest-1.0
- teamClassSettings: https://learn.microsoft.com/en-us/graph/api/resources/teamclasssettings?view=graph-rest-1.0
- teamSummary: https://learn.microsoft.com/en-us/graph/api/resources/teamsummary?view=graph-rest-1.0
- channelSummary: https://learn.microsoft.com/en-us/graph/api/resources/channelsummary?view=graph-rest-1.0
- channelIdentity: https://learn.microsoft.com/en-us/graph/api/resources/channelidentity?view=graph-rest-1.0
- chatMessageAttachment: https://learn.microsoft.com/en-us/graph/api/resources/chatmessageattachment?view=graph-rest-1.0
- chatMessageMention: https://learn.microsoft.com/en-us/graph/api/resources/chatmessagemention?view=graph-rest-1.0
- chatMessageReaction: https://learn.microsoft.com/en-us/graph/api/resources/chatmessagereaction?view=graph-rest-1.0
- chatMessageFromIdentitySet: https://learn.microsoft.com/en-us/graph/api/resources/chatmessagefromidentityset?view=graph-rest-1.0
- teamworkUserIdentity: https://learn.microsoft.com/en-us/graph/api/resources/teamworkuseridentity?view=graph-rest-1.0
- chatMessagePolicyViolation: https://learn.microsoft.com/en-us/graph/api/resources/chatmessagepolicyviolation?view=graph-rest-1.0
- itemBody: https://learn.microsoft.com/en-us/graph/api/resources/itembody?view=graph-rest-1.0
- identity: https://learn.microsoft.com/en-us/graph/api/resources/identity?view=graph-rest-1.0
- Microsoft Teams throttling limits: https://learn.microsoft.com/en-us/graph/throttling#microsoft-teams-service-limits
