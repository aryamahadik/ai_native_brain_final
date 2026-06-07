# Intercom — API Data Schema

> Intercom is a customer messaging and support platform. Its REST API base URL is **`https://api.intercom.io`** (region-specific variants: `https://api.eu.intercom.io` for EU-hosted workspaces, `https://api.au.intercom.io` for AU). The current stable API version is **2.15**; all requests should carry the `Intercom-Version: 2.15` header and authenticate via `Authorization: Bearer <access_token>`. The core object model is: **Contacts** (users or leads) belong to **Companies** via an M:N relationship; **Conversations** are messaging threads initiated by a contact or an admin, composed of a source message plus zero or more **Conversation Parts**; **Tickets** are structured support/back-office items with typed **Ticket Attributes** defined by **Ticket Types**; **Admins** are the teammate accounts who work the inbox; **Tags** are workspace-level labels attachable to contacts, companies, conversations, and tickets; **Articles** are Help Center content items; **Data Attributes** describe the metadata schema for contact and company custom fields. All id fields are strings (even when they look numeric). All timestamps are Unix epoch integers in seconds (UTC) unless noted.

---

## conversations  —  `GET /conversations` · `POST /conversations/search` · `GET /conversations/{id}`

A Conversation is the core messaging object in Intercom — it represents a single thread of communication between one or more contacts and the support team. Conversations are created when a contact sends an inbound message, or when an admin initiates an outbound message to a contact. Each conversation has a top-level source part (the opening message) plus a list of conversation parts (replies, notes, assignments, state-changes). List endpoint returns a paginated summary view (no `conversation_parts`); retrieve by id returns the full object including parts.

**Endpoint:** `GET /conversations` (list), `GET /conversations/{id}` (retrieve full), `POST /conversations/search` (filter search).

| Field | Type | Description (what it's for) | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"conversation"` | no | `"conversation"` | Constant discriminator |
| `id` | string | Intercom-assigned unique conversation id | no | numeric string | Primary key; use this for API queries |
| `title` | string | Conversation title (set by admin or derived from subject) | yes | free text | Null when no title has been set |
| `created_at` | integer | Unix timestamp (seconds, UTC) when conversation was initiated | no | epoch seconds | Immutable after creation |
| `updated_at` | integer | Unix timestamp of the last modification to the conversation | no | epoch seconds | Updates on any part, re-assignment, tag change, etc. |
| `waiting_since` | integer | Unix timestamp of the last time a contact replied (i.e. how long the customer has been waiting) | yes | epoch seconds | Set to null when the last reply was from an admin |
| `snoozed_until` | integer | Unix timestamp when a snoozed conversation will automatically re-open | yes | epoch seconds | Null when conversation is not snoozed |
| `open` | boolean | Whether the conversation is currently open | no | `true` / `false` | `false` means closed; snoozed conversations are also closed=false |
| `state` | string | Lifecycle state of the conversation | no | `"open"`, `"closed"`, `"snoozed"` | Mirrors `open` + `snoozed_until` in a single field |
| `read` | boolean | Whether the conversation has been read by a teammate | no | `true` / `false` | Set to true once an admin opens the thread |
| `priority` | string | Whether the conversation is flagged as priority | no | `"priority"`, `"not_priority"` | Set by admins via inbox actions |
| `admin_assignee_id` | integer | Id of the admin currently assigned to this conversation | yes | integer (admin id) | Null when unassigned; note: integer despite other ids being strings |
| `team_assignee_id` | integer | Id of the team currently assigned to this conversation | yes | integer (team id) | Null when unassigned |
| `custom_attributes` | object | Key-value map of custom attributes on the conversation | no | values: string, number, boolean, or custom object instance list | Keys are attribute names defined in workspace settings; relationship attributes return a list of custom object instance models |
| `ai_agent_participated` | boolean | Whether Intercom's AI agent (Fin) participated in this conversation | no | `true` / `false` | Always returned; `false` if Fin is not enabled or did not handle the conversation |
| `source` | object | The opening message of the conversation | no | — | See `conversations.source` sub-table |
| `contacts` | object | Contacts involved in this conversation | no | — | See `conversations.contacts` sub-table; type = `"contact.list"` |
| `teammates` | object | Admins who participated in this conversation | no | — | See `conversations.teammates` sub-table |
| `first_contact_reply` | object | Metadata about the first message sent by a contact | no | — | See `conversations.first_contact_reply` sub-table |
| `assignee` | object | Current assignee (admin or team) | yes | — | Null if unassigned; see `conversations.assignee` sub-table |
| `tags` | object | Tags applied to this conversation | no | — | See `conversations.tags` sub-table; type = `"tag.list"` |
| `sla_applied` | object | SLA currently applied to this conversation | no | — | See `conversations.sla_applied` sub-table |
| `conversation_rating` | object | Customer satisfaction rating for this conversation | no | — | See `conversations.conversation_rating` sub-table; fields may be null before a rating is submitted |
| `statistics` | object | Reporting/timing metrics for this conversation | no | — | See `conversations.statistics` sub-table; only returned on retrieve-by-id |
| `conversation_parts` | object | Ordered list of all parts (messages, notes, events) in the conversation | no | — | See `conversations.conversation_parts` sub-table; **only on retrieve by id**, not on list; capped at 500 parts in single response |
| `linked_objects` | object | Linked conversations and tickets | no | — | See `conversations.linked_objects` sub-table; max 1000 returned |
| `ai_agent` | object | Detailed AI agent (Fin) involvement data | yes | — | See `conversations.ai_agent` sub-table; null when `ai_agent_participated` is false |

### conversations.source (object)

The opening/initiating message of the conversation.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Channel/delivery mechanism for the opening message | no | `"conversation"`, `"email"`, `"facebook"`, `"instagram"`, `"phone_call"`, `"phone_switch"`, `"push"`, `"sms"`, `"whatsapp"` | Determines available sub-fields |
| `id` | string | Unique id of the source message part | no | string | |
| `delivered_as` | string | How the message was delivered | yes | `"admin_initiated"`, `"automated"`, `"customer_initiated"` | |
| `subject` | string | Subject line (email conversations only) | yes | free text | Empty string for non-email channels |
| `body` | string | Message body; may contain HTML | no | HTML string | |
| `author` | object | Who sent the opening message | yes | — | Contains `type` (string: `"contact"`, `"admin"`, `"bot"`, `"team"`), `id` (string), `name` (string), `email` (string) |
| `attachments` | array | Files attached to the opening message | no | — | Each element: `type` (string), `name` (string), `url` (string), `content_type` (MIME string), `filesize` (integer bytes), `width` (integer px), `height` (integer px) |
| `url` | string | The URL where the conversation was initiated (Messenger widget location) | yes | URL string | Null for email/Twitter/SMS/phone sources |
| `redacted` | boolean | Whether the source message was redacted (GDPR) | no | `true` / `false` | Redacted bodies return `""` |

### conversations.contacts (object)

Contacts (users or leads) who are parties to the conversation.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"contact.list"` | no | `"contact.list"` | |
| `contacts` | array | List of contact references | no | — | Each element has `type` (`"contact"`), `id` (string), `external_id` (string, nullable) |

### conversations.teammates (object)

Admins who have participated in the conversation.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Object type descriptor | no | `"admin.list"` | |
| `teammates` | array | List of admin references who participated | no | — | Each element has `type` (`"admin"`), `id` (string) |

### conversations.assignee (object)

The current assignee — an admin or a team. Null if the conversation is unassigned.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Type of assignee | no | `"admin"`, `"team"`, `"nobody_admin"` | `"nobody_admin"` represents the "unassigned" virtual admin |
| `id` | string | Assignee id | no | string | |
| `name` | string | Assignee display name | yes | string | |
| `email` | string | Assignee email (admin only) | yes | string | |

### conversations.first_contact_reply (object)

Information about the first reply from a contact in this conversation.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `created_at` | integer | Unix timestamp of the first contact reply | no | epoch seconds | |
| `type` | string | Channel through which the reply came | no | `"conversation"`, `"email"`, `"facebook"`, `"twitter"`, `"push"`, `"sms"`, `"whatsapp"` | |
| `url` | string | URL where the first reply was made (Messenger widget) | yes | URL string | Blank for Twitter/email |

### conversations.tags (object)

Tags applied to the conversation.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"tag.list"` | no | `"tag.list"` | |
| `tags` | array | List of tag objects | no | — | Each element: `type` (`"tag"`), `id` (string), `name` (string), `applied_at` (integer, epoch seconds, nullable), `applied_by` (object with `type` string and `id` string) |

### conversations.sla_applied (object)

The SLA currently applied to this conversation (if any).

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"sla.list"` | no | `"sla.list"` | |
| `sla_name` | string | Name of the SLA policy as defined by the admin | no | string | |
| `sla_status` | string | Current SLA status | yes | `"hit"`, `"missed"`, `"cancelled"`, `"active"` | Null if an SLA was canceled (manually removed). `"hit"` = at least one hit event and no missed/cancelled events. `"missed"` = any missed event even if later hit. Only one SLA active per conversation at a time. |

### conversations.conversation_rating (object)

The CSAT (customer satisfaction) rating submitted by the contact.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `rating` | integer | Numeric satisfaction rating | yes | `1`–`5` | Null until the contact submits a rating |
| `remark` | string | Free-text comment from the contact | yes | string | Null if no remark was left |
| `created_at` | integer | Unix timestamp when the rating was submitted | yes | epoch seconds | Null until rated |
| `contact` | object | Contact who submitted the rating | yes | — | Contains `type` (`"contact"`), `id` (string), `external_id` (string, nullable) |
| `teammate` | object | Admin associated with the rating request | yes | — | Contains `type` (`"admin"`), `id` (string) |

### conversations.statistics (object)

Computed timing and volume metrics for reporting. Only returned when retrieving a conversation by id.

| Field | Type | Description | Nullable / Optional | Units | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"conversation_statistics"` | no | | |
| `time_to_assignment` | integer | Seconds from conversation creation to last assignment | yes | seconds | |
| `time_to_admin_reply` | integer | Seconds from conversation creation to first admin reply | yes | seconds | |
| `time_to_first_close` | integer | Seconds from creation to first close event | yes | seconds | |
| `time_to_last_close` | integer | Seconds from creation to the most recent close event | yes | seconds | |
| `median_time_to_reply` | integer | Median seconds between contact messages and admin replies | yes | seconds | |
| `first_contact_reply_at` | integer | Unix timestamp of the first contact message | yes | epoch seconds | |
| `first_assignment_at` | integer | Unix timestamp of the first assignment | yes | epoch seconds | |
| `first_admin_reply_at` | integer | Unix timestamp of the first admin reply | yes | epoch seconds | |
| `first_close_at` | integer | Unix timestamp of the first conversation close | yes | epoch seconds | |
| `last_assignment_at` | integer | Unix timestamp of the most recent assignment | yes | epoch seconds | |
| `last_assignment_admin_reply_at` | integer | Unix timestamp of the first admin reply after the most recent assignment | yes | epoch seconds | |
| `last_contact_reply_at` | integer | Unix timestamp of the most recent contact message | yes | epoch seconds | |
| `last_admin_reply_at` | integer | Unix timestamp of the most recent admin reply | yes | epoch seconds | |
| `last_close_at` | integer | Unix timestamp of the most recent close event | yes | epoch seconds | |
| `last_closed_by_id` | string | Id of the admin who last closed the conversation | yes | string | |
| `count_reopens` | integer | Total number of times the conversation was reopened | no | count | |
| `count_assignments` | integer | Total number of assignment events | no | count | |
| `count_conversation_parts` | integer | Total count of all conversation parts | no | count | |

### conversations.conversation_parts (object)

Ordered list of all reply/event parts. Only returned on retrieve-by-id. Capped at 500 in a single response; fetch more via pagination on the `/conversations/{id}/parts` sub-resource.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"conversation_part.list"` | no | `"conversation_part.list"` | |
| `conversation_parts` | array | List of part objects | no | — | See `conversation_part` sub-table |
| `total_count` | integer | Total number of parts in the conversation | no | count | May exceed 500; use pagination for full history |

### conversations.conversation_part (each element in conversation_parts.conversation_parts)

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"conversation_part"` | no | `"conversation_part"` | |
| `id` | string | Unique id of this part | no | string | |
| `part_type` | string | The type/nature of this conversation event | no | `"comment"`, `"note"`, `"note_and_reopen"`, `"assignment"`, `"open"`, `"close"`, `"away_mode_assignment"`, `"participant_added"`, `"participant_removed"`, `"conversation_rating_changed"`, `"conversation_rating_remark_added"`, `"snoozed"`, `"unsnoozed"`, `"assign_and_unsnooze"`, `"timer_unsnooze"` | |
| `body` | string | Message body (may contain HTML) | yes | HTML string | Null for non-message part types (e.g. assignment events) |
| `created_at` | integer | Unix timestamp when this part was created | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of the last update to this part | no | epoch seconds | |
| `notified_at` | integer | Unix timestamp when the contact/admin was notified | no | epoch seconds | |
| `assigned_to` | object | Admin or team the conversation was assigned to in this part | yes | — | Only present on assignment parts; contains `type` (string), `id` (string, nullable) |
| `author` | object | Who created this part | yes | — | Contains `type` (string: `"admin"`, `"bot"`, `"contact"`, `"team"`), `id` (string) |
| `attachments` | array | Files attached to this part | no | — | Same shape as source attachments: `type`, `name`, `url`, `content_type`, `filesize`, `width`, `height` |
| `external_id` | string | External identifier for the part (e.g. email message-id) | yes | string | |
| `redacted` | boolean | Whether this part was redacted (GDPR) | no | `true` / `false` | |

### conversations.linked_objects (object)

Conversations and tickets linked to this conversation.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"list"` | no | `"list"` | |
| `total_count` | integer | Total number of linked objects | no | count | |
| `has_more` | boolean | Whether more linked objects exist beyond what is returned | no | `true` / `false` | Max 1000 returned |
| `data` | array | List of linked object references | no | — | Each item: `type` (string: `"ticket"` or `"conversation"`), `id` (string), `category` (string, nullable: `"Customer"`, `"Back-office"`, `"Tracker"`, null for conversations) |

### conversations.ai_agent (object)

Fin AI agent involvement details. Only present when `ai_agent_participated` is `true`.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `source_type` | string | How the AI agent was invoked | yes | `"essentials_plan_setup"`, `"profile"`, `"workflow"`, `"workflow_preview"`, `"fin_preview"` | |
| `source_title` | string | Title of the workflow or profile that triggered Fin | yes | string | |
| `last_answer_type` | string | The type of the last answer Fin gave | yes | `"ai_answer"`, `"custom_answer"` | |
| `resolution_state` | string | How the AI conversation resolved | yes | `"assumed_resolution"`, `"confirmed_resolution"`, `"routed_to_team"`, `"abandoned"` | |
| `rating` | integer | Customer rating of Fin's response | yes | integer | |
| `rating_remark` | string | Customer's text remark on Fin's response | yes | string | |
| `content_sources` | object | Content sources Fin used to formulate answers | yes | — | Contains `type` (string), `total_count` (integer), `content_sources` array. Each source: `content_type` (string), `url` (string), `title` (string), `locale` (string) |

**Edge cases & exceptions (conversations):**
- The `conversation_parts` list is **only returned on `GET /conversations/{id}`** — the list endpoint (`GET /conversations`) returns a summary object without parts.
- `admin_assignee_id` and `team_assignee_id` are **integers** (not strings) even though most Intercom ids are strings — a known inconsistency.
- `statistics` is only returned on single-conversation retrieval, not on the list.
- Source `type` expanded in v2.11+ to include `"instagram"`, `"sms"`, `"whatsapp"`, `"phone_call"`, `"phone_switch"` — older integrations may see fewer enum variants.
- `conversation_parts` is capped at 500 per response; conversations with >500 parts require fetching the sub-resource endpoint.
- `linked_objects` is capped at returning 1000 items regardless of `total_count`.
- `sla_status` is `null` (not `"cancelled"`) when an SLA is manually removed — there is no explicit `"cancelled"` variant in this null case.
- The `custom_attributes` object is entirely workspace-defined — keys and value types vary per workspace.
- `ai_agent` fields are gated on the Fin AI agent product being enabled and purchased on the workspace.
- Search (`POST /conversations/search`) uses a structured query DSL with `field`, `operator`, `value`; supports `AND`/`OR` nesting up to 2 levels deep, max 15 filters per group; `starting_after` cursor pagination.
- Our stored payloads contain a subset of fields: `id`, `state`, `open`, `read`, `created_at`, `updated_at`, `title`, `source` (partial), `tags` (partial). Full fields require expanding the retrieve-by-id response.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/conversation · https://developers.intercom.com/docs/references/2.1/rest-api/conversations/conversation-model · https://developers.intercom.com/docs/references/2.11/rest-api/api.intercom.io/conversations/retrieveconversation.md · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/conversation_part · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/conversation_statistics · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/sla_applied

---

## contacts  —  `GET /contacts` · `GET /contacts/{id}` · `POST /contacts/search`

A Contact is a person (either a logged-in **user** or an anonymous **lead**) that Intercom tracks. Users are identified contacts who have signed up or been identified with an `external_id`; leads are unidentified contacts captured from the Messenger before sign-up. Contact records aggregate all behavioral, demographic, and engagement data Intercom collects, plus custom attributes defined by the workspace.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"contact"` | no | `"contact"` | |
| `id` | string | Intercom-assigned unique contact id | no | string | Primary key; stable across email/external_id changes |
| `workspace_id` | string | Id of the workspace this contact belongs to | no | string | Also called `app_id` in older API versions |
| `external_id` | string | Client-defined unique identifier for this contact | yes | string | Provided by the client via `identify()` JS call or API; null for anonymous leads |
| `role` | string | Classification of the contact | no | `"user"`, `"lead"` | Users are identified; leads are anonymous/pre-signup |
| `email` | string | Contact's email address | yes | email string | Null for anonymous leads |
| `email_domain` | string | Domain extracted from the email field | yes | domain string | Derived from `email`; null when email is null |
| `phone` | string | Contact's phone number | yes | E.164 format string | |
| `name` | string | Contact's full display name | yes | string | |
| `avatar` | string | URL to the contact's avatar image | yes | URL string | |
| `owner_id` | integer | Id of the admin assigned as account owner of this contact | yes | integer (admin id) | |
| `has_hard_bounced` | boolean | Whether an email to this contact has hard bounced | no | `true` / `false` | |
| `marked_email_as_spam` | boolean | Whether the contact has marked an Intercom email as spam | no | `true` / `false` | |
| `unsubscribed_from_emails` | boolean | Whether the contact has unsubscribed from marketing emails | no | `true` / `false` | |
| `created_at` | integer | Unix timestamp when the contact record was created in Intercom | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of the last update to the contact record | no | epoch seconds | |
| `signed_up_at` | integer | Unix timestamp when the contact signed up for the client's product | yes | epoch seconds | Client-provided via `identify()` or API |
| `last_seen_at` | integer | Unix timestamp of the contact's last Messenger or web session | yes | epoch seconds | |
| `last_replied_at` | integer | Unix timestamp of the contact's last reply in a conversation | yes | epoch seconds | |
| `last_contacted_at` | integer | Unix timestamp of the last outreach to this contact | yes | epoch seconds | |
| `last_email_opened_at` | integer | Unix timestamp when the contact last opened an Intercom email | yes | epoch seconds | |
| `last_email_clicked_at` | integer | Unix timestamp when the contact last clicked a link in an Intercom email | yes | epoch seconds | |
| `language_override` | string | Preferred language to use in Messenger for this contact | yes | BCP-47 locale code | |
| `browser` | string | Name of the browser detected on last session | yes | string | |
| `browser_version` | string | Version of the browser | yes | string | |
| `browser_language` | string | Language setting of the browser | yes | BCP-47 string | |
| `os` | string | Operating system detected on last session | yes | string | |
| `android_app_name` | string | Android app name (if using Intercom Android SDK) | yes | string | |
| `android_app_version` | string | Android app version | yes | string | |
| `android_device` | string | Android device model | yes | string | |
| `android_os_version` | string | Android OS version | yes | string | |
| `android_sdk_version` | string | Intercom Android SDK version | yes | string | |
| `android_last_seen_at` | integer | Unix timestamp of last Android SDK session | yes | epoch seconds | |
| `ios_app_name` | string | iOS app name (if using Intercom iOS SDK) | yes | string | |
| `ios_app_version` | string | iOS app version | yes | string | |
| `ios_device` | string | iOS device model | yes | string | |
| `ios_os_version` | string | iOS version | yes | string | |
| `ios_sdk_version` | string | Intercom iOS SDK version | yes | string | |
| `ios_last_seen_at` | integer | Unix timestamp of last iOS SDK session | yes | epoch seconds | |
| `utm_campaign` | string | UTM campaign parameter captured on last session | yes | string | |
| `utm_content` | string | UTM content parameter | yes | string | |
| `utm_medium` | string | UTM medium parameter | yes | string | |
| `utm_source` | string | UTM source parameter | yes | string | |
| `utm_term` | string | UTM term (search keyword) parameter | yes | string | |
| `referrer` | string | Referring URL from the contact's last session | yes | URL string | |
| `custom_attributes` | object | Workspace-defined custom data key-value pairs | no | values: string, integer, float, boolean, date (epoch int) | Keys correspond to `data_attributes` with `model=contact`; shape is entirely workspace-specific |
| `location` | object | Geographic location derived from IP | no | — | See `contacts.location` sub-table |
| `social_profiles` | object | Social profile links | no | — | See `contacts.social_profiles` sub-table |
| `tags` | object | Addressable list of tags attached to this contact | no | — | See `contacts.tags` sub-table; max 10 shown inline; use `url` for full list |
| `notes` | object | Addressable list of notes on this contact | no | — | See `contacts.notes` sub-table; max 10 shown inline |
| `companies` | object | Addressable list of companies this contact belongs to | no | — | See `contacts.companies` sub-table; max 10 shown inline |
| `segments` | object | Segments this contact is a member of (returned in v1 API; addressable list in v2) | yes | — | See `contacts.segments` sub-table |

### contacts.location (object)

Geographic location metadata derived from the contact's IP address.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"location"` | no | |
| `country` | string | Country name | yes | |
| `region` | string | Region/state/province/county | yes | |
| `city` | string | City name | yes | |
| `country_code` | string | ISO 3166-1 alpha-2 country code | yes | |
| `continent_code` | string | Continent code (e.g. `"EU"`, `"NA"`) | yes | |

### contacts.social_profiles (object)

Social network profile links.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"social_profile.list"` | no | |
| `social_profiles` | array | List of social profile objects | no | Each item: `type` (`"social_profile"`), `name` (string: e.g. `"Twitter"`, `"Facebook"`, `"LinkedIn"`), `url` (URL string of the profile) |

### contacts.tags (object) · contacts.notes (object) · contacts.companies (object) · contacts.segments (object)

All four use the **Addressable List** pattern — a paginated reference list embedded inline, with a `url` to fetch the full list.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | `"list"` | no | |
| `data` | array | Up to 10 inline reference objects | no | Each item: `type` (string: `"tag"`, `"note"`, `"company"`, or `"segment"`), `id` (string), `url` (string link to the full object) |
| `url` | string | API endpoint to fetch the complete list | no | e.g. `/contacts/{id}/tags` |
| `total_count` | integer | Total number of items (may exceed 10) | no | |
| `has_more` | boolean | Whether more items exist beyond the 10 inline | no | |

**Edge cases & exceptions (contacts):**
- `role` governs which fields are relevant: `"lead"` contacts typically have no `external_id`, no `signed_up_at`, no UTM data.
- `custom_attributes` keys and types are entirely workspace-specific; the Data Attributes endpoint defines what keys are valid. Values can be strings, integers, floats, booleans, or epoch-second integers (for `date` type attributes).
- All mobile SDK fields (`android_*`, `ios_*`) are null unless the contact's workspace uses the respective mobile SDK.
- UTM fields are populated only when the Messenger capture UTM parameters from sessions.
- `tags`, `notes`, `companies`, `segments` addressable lists cap at 10 inline; use the `url` field to paginate the full list.
- Contact `id` (Intercom-assigned) is stable; `external_id` can be set by the client and may change.
- The `segments` field may not appear in all API versions (it was an addressable list in older versions and was later moved to a sub-resource).
- Contacts can be **merged** (leads upgraded to users); the lead's id is then retired and a `merged_to` event is emitted.
- Our stored payloads contain a subset: `id`, `role`, `email`, `name`, `created_at`, `updated_at`, `last_seen_at`, `custom_attributes` (with `segment` key). Fields like `location`, `social_profiles`, browser/OS details, UTM data are not in our stored seed.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/contact · https://developers.intercom.com/docs/references/2.4/rest-api/contacts/contacts-model

---

## companies  —  `GET /companies` · `GET /companies/{id}` · `POST /companies/scroll`

A Company is an organizational entity (a B2B customer account) that one or more contacts can belong to. Companies are identified by either their Intercom-assigned `id` or their client-defined `company_id`. The company object aggregates product usage data, revenue data, and custom attributes, providing a B2B-level view of accounts.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"company"` | no | `"company"` | |
| `id` | string | Intercom-assigned unique company id | no | string | Primary key for API queries |
| `name` | string | Company display name | yes | string | |
| `company_id` | string | Client-defined unique identifier for the company | yes | string | Provided by the client via identify calls or API; distinct from `id` |
| `remote_created_at` | integer | Unix timestamp when the company was created in the client's system | yes | epoch seconds | Client-provided; may differ significantly from `created_at` |
| `created_at` | integer | Unix timestamp when the company record was first added to Intercom | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of the last update to the company record | no | epoch seconds | |
| `last_request_at` | integer | Unix timestamp when any contact in this company last made a session/request | yes | epoch seconds | Updated by contact sessions associated with the company |
| `size` | integer | Number of employees at the company | yes | integer | Client-provided; not derived |
| `website` | string | Company website URL | yes | URL string | |
| `industry` | string | Industry the company operates in | yes | string | Free-text; not a controlled vocabulary |
| `monthly_spend` | number | Monthly revenue this company generates for the client | yes | float/decimal | Currency-agnostic; client-defined unit |
| `session_count` | integer | Total number of sessions recorded from contacts in this company | no | integer | |
| `user_count` | integer | Number of contacts associated with this company | no | integer | |
| `custom_attributes` | object | Workspace-defined custom data for this company | no | values: string, integer, float, boolean, date (epoch int) | Keys defined by `data_attributes` with `model=company` |
| `plan` | object | The subscription plan associated with this company | yes | — | See `companies.plan` sub-table; null if no plan set |
| `tags` | object | Tags attached to this company | no | — | See `companies.tags` sub-table; type = `"tag.list"` |
| `segments` | object | Segments this company is a member of | no | — | See `companies.segments` sub-table; type = `"segment.list"` |

### companies.plan (object)

The subscription plan associated with the company.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"plan"` | no | |
| `id` | string | Intercom-internal plan id | no | |
| `name` | string | Name of the plan (as set by the client) | no | Free text |

### companies.tags (object)

Tags applied to the company.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"tag.list"` | no | |
| `tags` | array | List of tag objects | no | Each item: `type` (`"tag"`), `id` (string), `name` (string), `applied_at` (integer, epoch seconds, nullable), `applied_by` (object with `type` string and `id` string) |

### companies.segments (object)

Segments this company belongs to.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"segment.list"` | no | |
| `segments` | array | List of segment objects | no | Each item: `type` (`"segment"`), `id` (string), `name` (string), `created_at` (integer), `updated_at` (integer), `person_type` (`"contact"` or `"company"`), `count` (integer, number of members) |

**Edge cases & exceptions (companies):**
- `company_id` vs `id`: `company_id` is client-defined and used in identify calls; `id` is Intercom-assigned. Only `id` is guaranteed unique in Intercom's system; `company_id` could theoretically collide across workspaces.
- Integer fields (`size`, `session_count`, `user_count`) are limited to int32 range (`-2³¹` to `2³¹ - 1`).
- `monthly_spend` is a client-defined numeric value; no currency or unit metadata is stored alongside it.
- `plan` is a string in the write path (pass the plan name) but returned as an object (`{type, id, name}`) in reads.
- `tags` and `segments` are inline arrays (not paginated addressable lists like contact sub-resources); all tags/segments are returned inline.
- `last_request_at` updates whenever any associated contact creates a new session — it reflects aggregate activity, not a specific contact.
- The Companies scroll endpoint (`POST /companies/scroll`) is used for bulk export; it returns cursor-based pages of up to 100 records.
- Our stored payloads contain a subset: `id`, `company_id`, `name`, `created_at`, `updated_at`, `user_count`, `industry`. `plan`, `tags`, `segments`, `website`, `size`, `monthly_spend`, `session_count`, `last_request_at`, `custom_attributes` are not in our stored seed.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/companies/company · https://developers.intercom.com/docs/references/1.3/rest-api/companies/company-model · https://developers.intercom.com/docs/references/2.11/rest-api/api.intercom.io/models/company_data

---

## tickets  —  `GET /tickets/{id}` · `POST /tickets/search`

A Ticket is a structured support or back-office work item in Intercom. Unlike conversations (free-form messaging threads), tickets have a defined schema driven by a **Ticket Type** that specifies which attributes must be collected. Tickets can be customer-facing (visible to contacts in the Messenger or email), back-office (internal only), or tracker tickets (linked to other tickets for tracking progress). Tickets have their own state machine separate from conversations.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"ticket"` | no | `"ticket"` | |
| `id` | string | Intercom-assigned unique ticket id | no | string | Use this for API queries |
| `ticket_id` | string | Human-readable ticket id shown in the Intercom Inbox and Messenger | no | string | **Do NOT use this for API queries** — use `id` instead. May be numeric string. |
| `category` | string | Category/tier of the ticket | no | `"Customer"`, `"Back-office"`, `"Tracker"` | Determines visibility and workflow |
| `ticket_state` | string | Current state of the ticket | no | `"submitted"`, `"in_progress"`, `"waiting_on_customer"`, `"resolved"` | Human-readable; visible to customers in Messenger, email, and tickets portal |
| `ticket_state_internal_label` | string | Internal human-readable label for the ticket state (admin-facing) | yes | string | Workspace-configurable label; may differ from `ticket_state` |
| `ticket_state_external_label` | string | Customer-facing label for the ticket state | yes | string | Workspace-configurable label shown to contacts |
| `open` | boolean | Whether the ticket is open | no | `true` / `false` | `false` = resolved/closed |
| `is_shared` | boolean | Whether the ticket is shared with the customer | no | `true` / `false` | `false` = internal/back-office only |
| `snoozed_until` | integer | Unix timestamp when a snoozed ticket will reopen | yes | epoch seconds | Null if not snoozed |
| `created_at` | integer | Unix timestamp when the ticket was created | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of the last update to the ticket | no | epoch seconds | |
| `admin_assignee_id` | string | Id of the admin assigned to this ticket | yes | string | Null if unassigned |
| `team_assignee_id` | string | Id of the team assigned to this ticket | yes | string | Null if unassigned |
| `ticket_attributes` | object | Key-value map of the ticket's data attributes | no | — | Keys are attribute names defined by the ticket type; `_default_title_` and `_default_description_` are always present. Custom attribute keys and value types depend on the ticket type definition. |
| `ticket_type` | object | The ticket type that defines this ticket's schema | no | — | See `tickets.ticket_type` sub-table |
| `contacts` | object | Contacts affected by / associated with this ticket | no | — | See `tickets.contacts` sub-table |
| `linked_objects` | object | Conversations and other tickets linked to this ticket | no | — | See `tickets.linked_objects` sub-table |
| `ticket_parts` | object | Ordered list of updates/messages on this ticket | no | — | See `tickets.ticket_parts` sub-table; max 500 per response |

### tickets.ticket_attributes (object)

A dynamic key-value map. The shape is entirely determined by the workspace's ticket type configuration.

| Key | Type | Description | Notes |
|---|---|---|---|
| `_default_title_` | string | The built-in title field, always present | Required for all tickets |
| `_default_description_` | string | The built-in description field, always present | Required for all tickets |
| `<custom_key>` | string, integer, decimal, boolean, datetime (epoch int), files (array), or list (string from options list) | Any additional attributes defined on the ticket type | Keys and types determined by `ticket_type.ticket_type_attributes`; see ticket_type_attribute.data_type for type mapping |

### tickets.ticket_type (object)

The schema definition for this ticket.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"ticket_type"` | no | `"ticket_type"` | |
| `id` | string | Unique ticket type id | no | string | |
| `name` | string | Display name of the ticket type | no | string | |
| `description` | string | Description of the ticket type | no | string | |
| `icon` | string | Emoji or icon character for the ticket type | no | string | |
| `workspace_id` | string | Id of the workspace this ticket type belongs to | no | string | |
| `category` | string | Category this ticket type creates | no | `"Customer"`, `"Back-office"`, `"Tracker"` | |
| `is_internal` | boolean | Whether tickets of this type are internal-only (not shared with customers) | no | `true` / `false` | |
| `archived` | boolean | Whether this ticket type has been archived | no | `true` / `false` | |
| `created_at` | integer | Unix timestamp when the ticket type was created | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of the last update | yes | epoch seconds | |
| `ticket_type_attributes` | object | The attribute definitions for this ticket type | no | — | Contains `type` (`"ticket_type_attributes.list"`) and `ticket_type_attributes` (array). See `ticket_type_attribute` sub-table. |

### tickets.ticket_type_attribute (each element in ticket_type.ticket_type_attributes.ticket_type_attributes)

Defines a single attribute field on the ticket type.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"ticket_type_attribute"` | no | `"ticket_type_attribute"` | |
| `id` | string | Unique attribute id | no | string | |
| `workspace_id` | string | Id of the workspace | no | string | |
| `name` | string | Internal name/key for this attribute | no | string | This is the key used in `ticket_attributes` |
| `description` | string | Human-readable description of the attribute | no | string | |
| `data_type` | string | The data type of values for this attribute | no | `"string"`, `"list"`, `"integer"`, `"decimal"`, `"boolean"`, `"datetime"`, `"files"` | |
| `input_options` | object | Configuration for list-type inputs (e.g. allowed values) | yes | — | Only meaningful for `data_type="list"` |
| `order` | integer | Display order relative to other attributes | no | integer | Lower = shown first |
| `required_to_create` | boolean | Whether teammates must fill this attribute when creating a ticket | no | `true` / `false` | |
| `required_to_create_for_contacts` | boolean | Whether contacts must fill this attribute when submitting a ticket | no | `true` / `false` | |
| `visible_on_create` | boolean | Whether this attribute is shown to teammates on ticket creation | no | `true` / `false` | |
| `visible_to_contacts` | boolean | Whether this attribute is visible to contacts | no | `true` / `false` | |
| `default` | boolean | Whether this is a built-in (default) attribute vs a custom one | no | `true` / `false` | `true` for `_default_title_` and `_default_description_` |
| `ticket_type_id` | integer | Id of the parent ticket type | no | integer | |
| `archived` | boolean | Whether this attribute is archived | no | `true` / `false` | |
| `created_at` | integer | Unix timestamp of creation | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of last update | yes | epoch seconds | |

### tickets.contacts (object)

Contacts affected by or associated with this ticket.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"contact.list"` | no | |
| `contacts` | array | List of contact reference objects | no | Each item: `type` (`"contact"`), `id` (string), `external_id` (string, nullable) |

### tickets.linked_objects (object)

Conversations and other tickets linked to this ticket.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"list"` | no | |
| `total_count` | integer | Total number of linked objects | no | |
| `has_more` | boolean | Whether more linked objects exist | no | Max 1000 returned |
| `data` | array | List of linked object references | no | Each item: `type` (string: `"ticket"` or `"conversation"`), `id` (string), `category` (string, nullable: `"Customer"`, `"Back-office"`, `"Tracker"`) |

### tickets.ticket_parts (object)

Ordered updates, messages, and state-change events on the ticket.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"ticket_part.list"` | no | |
| `ticket_parts` | array | List of ticket part objects | no | Max 500 per response |
| `total_count` | integer | Total number of ticket parts | no | |

### tickets.ticket_part (each element in ticket_parts.ticket_parts)

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"ticket_part"` | no | `"ticket_part"` | |
| `id` | string | Unique ticket part id | no | string | |
| `part_type` | string | Type of this part (e.g. `"comment"`, `"note"`, state change) | no | string | |
| `body` | string | Message body (may contain HTML) | yes | HTML string | Null for non-message part types |
| `previous_ticket_state` | string | The ticket state before this part was created | yes | `"submitted"`, `"in_progress"`, `"waiting_on_customer"`, `"resolved"` | |
| `ticket_state` | string | The ticket state after this part was applied | no | `"submitted"`, `"in_progress"`, `"waiting_on_customer"`, `"resolved"` | |
| `created_at` | integer | Unix timestamp when this part was created | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of last update to this part | yes | epoch seconds | |
| `external_id` | string | External identifier for this part | yes | string | |
| `redacted` | boolean | Whether this part has been redacted (GDPR) | no | `true` / `false` | |
| `assigned_to` | object | Assignee reference if this part was an assignment event | yes | — | Contains `type` (string), `id` (string, nullable) |
| `author` | object | Who created this ticket part | yes | — | Contains `type` (string: `"admin"`, `"bot"`, `"team"`, `"user"`), `id` (string), `name` (string, nullable), `email` (string) |
| `attachments` | array | File attachments on this part | no | — | Each item: `type`, `name`, `url`, `content_type`, `filesize`, `width`, `height` |

**Edge cases & exceptions (tickets):**
- `ticket_id` is the human-readable display id used in the Intercom UI and Messenger; it is **not** the API primary key. Always use `id` for API lookups.
- `ticket_attributes` is entirely schema-driven by the ticket type — the keys and value types differ per workspace and per ticket type. The only universal keys are `_default_title_` and `_default_description_`.
- `ticket_state_internal_label` and `ticket_state_external_label` are workspace-configurable strings that may differ from the canonical `ticket_state` enum value.
- `category` at the ticket level and the `ticket_type.category` level should be consistent but the ticket record carries its own copy.
- `linked_objects` is capped at 1000; use `has_more` and `total_count` to detect overflow.
- `ticket_parts` is capped at 500 per response — for tickets with more parts, a pagination sub-resource must be used.
- The `files` data type in `ticket_type_attribute.data_type` means the `ticket_attributes` value for that key is an array of file objects, not a scalar.
- Ticket search uses the same POST DSL as conversation search.
- Our stored payloads contain: `id`, `ticket_id`, `category`, `ticket_state`, `open`, `created_at`, `updated_at`, `ticket_attributes` (only `_default_title_` and `_default_description_`). `ticket_type`, `contacts`, `linked_objects`, `ticket_parts`, `is_shared`, `snoozed_until`, assignee ids are not in our seed.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets/ticket · https://developers.intercom.com/docs/references/2.11/rest-api/api.intercom.io/tickets/updateticket.md · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/ticket_custom_attributes · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/ticket-types

---

## admins  —  `GET /admins` · `GET /admins/{id}` · `GET /me`

An Admin is a teammate account that has access to a workspace. Admins handle conversations, manage settings, and are assigned conversations and tickets. The `/admins` endpoint lists all admins in a workspace; `/me` identifies the admin whose access token is being used.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"admin"` | no | `"admin"` | |
| `id` | string | Intercom-assigned unique admin id | no | string | Primary key |
| `name` | string | Full display name of the admin | no | string | |
| `email` | string | Admin's email address | no | email string | Used for login |
| `job_title` | string | Admin's job title | yes | string | |
| `away_mode_enabled` | boolean | Whether the admin is currently in away mode | no | `true` / `false` | Away mode stops new conversations from being assigned to them |
| `away_mode_reassign` | boolean | Whether new conversations are automatically reassigned to the workspace's default inbox when this admin is away | no | `true` / `false` | |
| `away_status_reason_id` | integer | Id referencing a configured away status reason | yes | integer | Links to the Away Status Reasons resource; null if no reason is selected or feature not used |
| `has_inbox_seat` | boolean | Whether this admin has a paid inbox seat | no | `true` / `false` | Controls access to features requiring an inbox seat. Accounts not migrated to the new pricing return `true` by default. |
| `team_ids` | array of integers | List of team ids this admin belongs to | no | array of integers | Empty array if not in any teams |
| `avatar` | string | URL to the admin's avatar image | yes | URL string | Can be returned as a plain URL string or as an object; in current versions it is a URL string |
| `team_priority_level` | object | Priority-level team assignments for inbox routing | no | — | See `admins.team_priority_level` sub-table |

### admins.team_priority_level (object)

Controls inbox routing priority when the admin belongs to multiple teams.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `primary_team_ids` | array of integers | Team ids where this admin is a primary assignee | no | Empty array if none configured |
| `secondary_team_ids` | array of integers | Team ids where this admin is a secondary assignee | no | Empty array if none configured |

**Edge cases & exceptions (admins):**
- `away_status_reason_id` requires the Away Status Reasons feature to be enabled on the workspace; not available on all plans.
- `has_inbox_seat` is always `true` for workspaces on legacy pricing plans — the field is only meaningful for workspaces on current pricing.
- `team_ids` values are integers (not strings), consistent with how team ids appear elsewhere.
- The `avatar` field was historically returned as an object with `{type, image_url}` in older API versions; current v2+ returns it as a plain URL string. Consumers should handle both shapes.
- The list endpoint (`GET /admins`) returns the same admin object schema; there is no summary vs. full shape distinction.
- Admins are never contacts — there is no overlap between the admin and contact id spaces.
- Admins can be archived (deactivated) in the workspace UI, after which they no longer appear in the active admin list but may still be referenced in historical conversation data.
- The `admins` stream is not stored in our seed data — fields above are entirely from official documentation.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/admins/admin · https://developers.intercom.com/docs/references/2.6/rest-api/admins/the-admin-model · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/team_priority_level

---

## tags  —  `GET /tags` · `GET /tags/{id}`

A Tag is a workspace-level label that can be attached to contacts, companies, conversations, or tickets. Tags are created and managed workspace-wide and then applied to objects via specific tagging endpoints. The tags list endpoint returns all tags in the workspace; individual tag lookup returns a single tag.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"tag"` | no | `"tag"` | |
| `id` | string | Intercom-assigned unique tag id | no | string | Primary key |
| `name` | string | Display name of the tag | no | string | Must be unique within the workspace; max 255 characters |
| `applied_at` | integer | Unix timestamp when the tag was applied to an object | yes | epoch seconds | **Only present when the tag is returned as part of a tagging operation** (e.g. tagging a contact, conversation, or ticket) — absent on the global tag list |
| `applied_by` | object | The admin (or contact) who applied the tag | yes | — | **Only present in tagging operation responses**. Contains `type` (string) and `id` (string) |

### tags — list envelope

When fetching `GET /tags`, the response wraps a list:

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"list"` | no | |
| `data` | array | Array of tag objects (see tag fields above) | no | `applied_at` and `applied_by` are absent in the global list |

**Edge cases & exceptions (tags):**
- `applied_at` and `applied_by` are **context-dependent** — they appear only when the tag object is returned as part of an operation that applied the tag to an object (contact, company, conversation, ticket). They are absent in the global `GET /tags` list.
- Tag names must be unique per workspace; creating a tag with a duplicate name returns the existing tag rather than creating a new one.
- The same tag `id` and `name` appears on all object types (contacts, companies, conversations, tickets) — there is one namespace of tags per workspace.
- Tags do not support pagination on the list endpoint (all tags are returned in a single response); this scales acceptably up to tens of thousands of tags.
- Tag `name` changes are reflected globally — renaming a tag affects all objects it is applied to.
- Tags cannot be searched or filtered — only listed in full or retrieved by id.
- The `tags` stream is not stored in our seed data — fields above are from official documentation.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tags/tag · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tags

---

## articles  —  `GET /articles` · `GET /articles/{id}` · `POST /articles/search`

An Article is a Help Center content item (knowledge base article). Articles are authored by admins and surfaced to contacts in the Help Center, Messenger, and Fin AI answers. Articles can be organized into collections (top-level) and sections (sub-level within a collection), or they can stand alone. Multilingual workspaces have a `translated_content` object with per-locale variants of the article content.

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"article"` | no | `"article"` | |
| `id` | string | Intercom-assigned unique article id | no | string | Primary key |
| `workspace_id` | string | Id of the workspace this article belongs to | no | string | |
| `title` | string | Title of the article | no | string | For multilingual articles, this is the title of the default locale's content |
| `description` | string | Short description/summary of the article | yes | string | For multilingual articles, this is the default locale's description |
| `body` | string | Full body content of the article in HTML | yes | HTML string | For multilingual articles, this is the default locale's body |
| `author_id` | integer | Id of the admin who authored the article | no | integer (admin id) | Must be a teammate on the Help Center's workspace |
| `state` | string | Publication status of the article | no | `"published"`, `"draft"` | Only `published` articles are visible to contacts |
| `created_at` | integer | Unix timestamp when the article was created | no | epoch seconds | For multilingual, this is the creation time of the default locale's content |
| `updated_at` | integer | Unix timestamp of the last update | no | epoch seconds | |
| `url` | string | Public URL of the article in the Help Center | yes | URL string | Null for draft articles or Help Centers that are not published |
| `parent_id` | integer | Id of the parent collection or section | yes | integer | Null if the article stands alone (not in any collection) |
| `parent_type` | string | Type of the parent container | yes | `"collection"`, `"section"` | Null if article is standalone |
| `default_locale` | string | The default locale of the Help Center | yes | BCP-47 locale code | Only returned for multilingual Help Centers |
| `translated_content` | object | Per-locale content variants | yes | — | Only for multilingual Help Centers. See `articles.translated_content` sub-table. Null if Help Center is single-language. |
| `statistics` | object | Engagement statistics for this article | yes | — | See `articles.statistics` sub-table. May be null on list endpoint; present on retrieve-by-id. |

### articles.translated_content (object)

Multilingual content variants, keyed by locale code.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"article_translated_content"` | no | |
| `<locale_code>` | object or null | Article content object for that locale | yes | Keys are BCP-47 locale codes: `ar`, `bg`, `bs`, `ca`, `cs`, `da`, `de`, `el`, `en`, `es`, `et`, `fi`, `fr`, `he`, `hr`, `hu`, `id`, `it`, `ja`, `ko`, `lt`, `lv`, `mn`, `nb`, `nl`, `pl`, `pt-BR`, `pt`, `ro`, `ru`, `sl`, `sr`, `sv`, `tr`, `vi`, `zh-CN`, `zh-TW`. Returns `null` if no content exists for that locale. |

### articles.translated_content.`<locale>` (article_content object)

Each locale entry within `translated_content` is an article_content object.

| Field | Type | Description | Nullable / Optional | Enum | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"article_content"` | no | `"article_content"` | |
| `title` | string | Localized article title | yes | string | |
| `description` | string | Localized article description | yes | string | |
| `body` | string | Localized article body in HTML | yes | HTML string | |
| `author` | string | Author identifier for this locale's content | yes | string | |
| `state` | string | Publication state for this locale's content | yes | `"published"`, `"draft"` | |
| `created_at` | integer | Unix timestamp of creation of this locale's content | no | epoch seconds | |
| `updated_at` | integer | Unix timestamp of last update for this locale | no | epoch seconds | |
| `url` | string | Locale-specific public URL for this article | yes | URL string | |

### articles.statistics (object)

Engagement metrics for the article. Only returned on single-article retrieval.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `type` | string | Always `"article_statistics"` | no | |
| `views` | integer | Total number of views across all locales | no | |
| `conversations` | integer | Number of conversations started directly from this article | no | |
| `reactions` | integer | Total number of reactions received | no | |
| `happy_reaction_percentage` | integer | Percentage of reactions that were positive (happy) | no | 0–100 |
| `neutral_reaction_percentage` | integer | Percentage of reactions that were neutral | no | 0–100 |
| `sad_reaction_percentage` | integer | Percentage of reactions that were negative (sad) | no | 0–100 |

**Edge cases & exceptions (articles):**
- `parent_id` is an integer even though most Intercom ids are strings — this is a type inconsistency.
- `statistics` is only returned on `GET /articles/{id}` (single retrieve), not on the list endpoint or search.
- `translated_content` only appears for multilingual Help Centers; single-language Help Centers return this as null.
- Within `translated_content`, locale keys that have no content return `null` (not an empty object) — consumers must null-check each locale key before accessing sub-fields.
- `state` controls visibility: only `"published"` articles are indexed and surfaced to contacts; draft articles are not returned by the Help Center or Fin.
- `body` may contain arbitrary HTML including embedded images, code blocks, and custom formatting.
- The list endpoint (`GET /articles`) uses cursor-based pagination (`starting_after`, `per_page`, max 150).
- There is also a related entity, **Collections**, with its own endpoint (`GET /help_center/collections`) — collections have `id`, `workspace_id`, `name`, `description`, `created_at`, `updated_at`, `url`, `icon`, `order`, `default_locale`, `translated_content`, `parent_id` fields.
- The `articles` stream is not stored in our seed data — fields above are entirely from official documentation.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/articles/article · https://developers.intercom.com/docs/references/2.3/rest-api/articles/the-article-model · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/articles/listarticles

---

## data_attributes  —  `GET /data_attributes`

Data Attributes (also called Custom Data Attributes, CDAs) describe the schema of custom fields that can be set on contacts, leads, and companies. They are workspace-level metadata definitions — not the actual values, but the declaration of what keys are valid, what types they hold, and how they can be written. The API returns both Intercom built-in attributes (`custom=false`) and workspace-defined custom attributes (`custom=true`).

**Query parameters:** `model` (required filter: `"contact"`, `"company"`, or `"conversation"`); `include_archived` (boolean; default `false` — set to `true` to include archived attributes).

| Field | Type | Description | Nullable / Optional | Enum / Format | Notes |
|---|---|---|---|---|---|
| `type` | string | Always `"data_attribute"` | no | `"data_attribute"` | |
| `id` | integer | Intercom-assigned unique id for this attribute | yes | integer | Present on CDAs; may be absent on some built-in attributes |
| `model` | string | The object type this attribute applies to | no | `"contact"`, `"company"`, `"conversation"` | Determines which objects carry this attribute in `custom_attributes` |
| `name` | string | The internal key name of the attribute | no | string | This is the key used in `custom_attributes` on contact/company objects (e.g. `"segment"`, `"paid_subscriber"`) |
| `full_name` | string | Full dotted path name of the attribute | no | string | Matches `name` for top-level attributes; nested attributes use dot notation (e.g. `"custom_attributes.segment"`) |
| `label` | string | Human-readable name as shown in the Intercom UI | no | string | May differ from `name` |
| `description` | string | Human-readable description of what this attribute is for | yes | string | Admin-written; may be empty |
| `data_type` | string | The data type of values for this attribute | no | `"string"`, `"integer"`, `"float"`, `"boolean"`, `"date"` | `"date"` type values are stored as Unix epoch integers (seconds) |
| `options` | array of strings | Predefined allowed values for list-type attributes | yes | array | Only present when the attribute is constrained to a set of options; null otherwise |
| `api_writable` | boolean | Whether this attribute can be written via the REST API | no | `true` / `false` | |
| `messenger_writable` | boolean | Whether this attribute can be written via the Messenger (client-side) | no | `true` / `false` | |
| `ui_writable` | boolean | Whether this attribute can be written via the Intercom UI | no | `true` / `false` | |
| `custom` | boolean | Whether this is a custom attribute (CDA) vs a built-in Intercom attribute | no | `true` / `false` | Built-in attributes (`custom=false`) include things like `email`, `name`, `created_at` |
| `archived` | boolean | Whether this custom attribute has been archived | yes | `true` / `false` | Only applicable to CDAs (`custom=true`); absent on built-in attributes |
| `created_at` | integer | Unix timestamp when this CDA was created | yes | epoch seconds | Only present on CDAs; absent on built-in attributes |
| `updated_at` | integer | Unix timestamp of the last update to this CDA | yes | epoch seconds | Only present on CDAs |
| `admin_id` | string | Id of the admin who created this CDA | yes | string | Only present on CDAs |

### data_attributes — list envelope

`GET /data_attributes` returns a list envelope:

| Field | Type | Description | Notes |
|---|---|---|---|
| `type` | string | Always `"list"` | |
| `data` | array | Array of data_attribute objects | The full list for the given `model` filter |

**Edge cases & exceptions (data_attributes):**
- `data_type = "date"` attributes store values as Unix epoch integers (seconds), not ISO-8601 strings — the same format as Intercom's other timestamp fields.
- `options` is only present (and non-null) for attributes that restrict values to a predefined list. For all other data types it is null.
- `archived` is only applicable to CDAs (`custom=true`). Built-in attributes cannot be archived. The `include_archived=true` query parameter must be passed to see archived CDAs.
- `id` may be absent on some built-in (non-custom) attributes — do not rely on it as a universal primary key.
- The `model` query parameter is required for the list endpoint; omitting it may return all models or raise an error depending on the API version.
- Built-in attributes (`custom=false`) are read-only through the API; `api_writable=false` on built-ins means the attribute value cannot be set via API.
- There is no pagination on the data attributes list — all attributes for the given model are returned in a single response (typically hundreds of attributes).
- The `data_attributes` stream is not stored in our seed data — fields above are from official documentation.

**Source:** https://developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes/data_attribute · https://developers.intercom.com/docs/references/2.0/rest-api/data-attributes/data-attribute-model · https://developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes/lisdataattributes

---

## Cross-object relationships & identifiers

| Relationship | Foreign key | Direction | Notes |
|---|---|---|---|
| Contact → Company | `contact.companies[].id` → `company.id` | M:N | A contact can belong to multiple companies; a company has many contacts (`user_count`). Contacts also carry a `companies` addressable list. |
| Conversation → Contact | `conversation.contacts[].id` → `contact.id` | M:N | Conversations can have multiple contacts (e.g. group conversations). |
| Conversation → Admin | `conversation.admin_assignee_id` → `admin.id` | M:1 | Note: `admin_assignee_id` is an integer on the conversation, but `admin.id` is a string — requires type coercion when joining. |
| Ticket → Contact | `ticket.contacts[].id` → `contact.id` | M:N | |
| Ticket → Admin | `ticket.admin_assignee_id` → `admin.id` | M:1 | String field on ticket (vs integer on conversation). |
| Ticket → Ticket Type | `ticket.ticket_type.id` | M:1 | Ticket type defines the `ticket_attributes` schema. |
| Article → Collection | `article.parent_id` → collection `id` | M:1 | `parent_id` is an integer; collection ids are integers. |
| Conversation ↔ Ticket | `conversation.linked_objects` ↔ `ticket.linked_objects` | M:N | Bidirectional links; same object appears in both. |
| Tag → any object | `tag.id` referenced in object's `tags.tags[].id` | 1:M | One tag can be applied to contacts, companies, conversations, and tickets simultaneously. |
| Data Attribute → Contact/Company | `data_attribute.name` → key in `contact.custom_attributes` / `company.custom_attributes` | schema relationship | The `data_attribute.model` determines which object type carries this attribute. |
| Conversation Part → Admin | `part.author.id` → `admin.id` | M:1 | Only when `part.author.type = "admin"`. |

**Id stability notes:**
- `contact.id` (Intercom-assigned) is stable even if `external_id` or `email` changes.
- `contact.external_id` is client-controlled and may be changed by the client.
- `company.id` (Intercom-assigned) is stable; `company.company_id` (client-defined) may be updated.
- `conversation.id` is stable and immutable.
- `ticket.id` is stable; `ticket.ticket_id` (the display id) is also stable but is not the API key.
- `admin.id` is stable as long as the admin account exists; archived admins retain their id in historical data.

---

## Integration-wide exceptions, gotchas & dynamic fields

**Authentication & versioning:**
- Auth is `Authorization: Bearer <access_token>` (OAuth2 or Personal Access Token).
- Always pass `Intercom-Version: 2.15` (current stable as of 2026). Omitting the header defaults to the app's configured version, which may be older.
- Region routing: workspaces hosted in EU use `api.eu.intercom.io`; AU workspaces use `api.au.intercom.io`. The default `api.intercom.io` attempts auto-routing but region-explicit URLs are preferred for reliability.

**Rate limits:**
- Default: 10,000 requests/minute per app; 25,000 requests/minute per workspace.
- Limits are distributed into 10-second windows (e.g. 1,000/min = 166 per 10 seconds).
- Rate limit headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.
- Scroll/export endpoints have their own lower limits.

**Pagination:**
- Cursor-based: `starting_after` query parameter with `per_page` (default 20, max 150).
- Response includes a `pages` object: `{type: "pages", page: int, next: {starting_after: string}, per_page: int, total_pages: int}`.
- Cursor state is stateless: updates between pages may cause missed or duplicate records.
- Search endpoints (`POST .../search`) use the same cursor mechanism but the `starting_after` is passed in the request body, not as a query param.

**Id type inconsistency:**
- Most ids (contact, company, conversation, ticket, tag, article, admin) are returned as **strings**, even when they contain only digits.
- `conversation.admin_assignee_id` and `conversation.team_assignee_id` are returned as **integers** — an API inconsistency.
- `article.parent_id` and `article.author_id` are **integers**.
- `admin.team_ids` are **integers** (array of integers).
- When joining across objects, always coerce types carefully.

**Custom/dynamic fields:**
- `contact.custom_attributes` and `company.custom_attributes` are entirely workspace-defined. The `data_attributes` endpoint is the source of truth for what keys exist and what types they hold. Values can be any of: string, integer, float, boolean, or epoch-second integer (for `date` type CDAs).
- `ticket.ticket_attributes` is entirely schema-driven by the ticket type — keys and value types vary per workspace and per ticket type.
- `conversation.custom_attributes` holds conversation-level custom data; for relationship-type attributes, the value is a list of custom object instance models (a separate Intercom feature).

**Timestamps:**
- All timestamps are Unix epoch integers in **seconds** (not milliseconds), UTC timezone.
- No timestamp field ever uses ISO-8601 string format in the REST API.

**Plan/feature gating:**
- `ai_agent_participated` and `ai_agent` fields are only meaningful when the Fin AI agent product is purchased and enabled.
- `away_status_reason_id` requires the Away Status Reasons feature.
- `has_inbox_seat` behavior differs between legacy and current pricing plans.
- `access_logs` (contact-level audit) requires an enterprise/advanced plan.
- SLA features require a plan that includes SLA management.

**Soft deletes / archival:**
- Contacts can be deleted (hard delete) or archived; deleted contacts are not returned by the API.
- Companies can be archived via the UI; archived companies may still appear in historical conversation/ticket data.
- Admins can be deactivated; they no longer appear in `GET /admins` but remain referenced in historical data.
- Data attributes can be archived (`archived=true`); archived CDAs are excluded from `GET /data_attributes` unless `include_archived=true` is passed.
- Ticket types can be archived; `archived=true` on a ticket type prevents creating new tickets of that type.

**Redaction (GDPR):**
- Conversation source messages and conversation parts can be redacted. Redacted bodies return an empty string `""` and `redacted=true`.

**Enum drift risk:**
- Conversation `source.type` has expanded over API versions (Instagram, WhatsApp, SMS, phone channels added in 2022+). Older integrations may not handle all enum values.
- `ticket_state` enum is fixed (`submitted`, `in_progress`, `waiting_on_customer`, `resolved`) but `ticket_state_internal_label` and `ticket_state_external_label` are workspace-configurable free text that may change at any time.
- Conversation `part_type` enum may expand as Intercom adds new event types.

---

## Sources

- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/conversation
- https://developers.intercom.com/docs/references/2.1/rest-api/conversations/conversation-model
- https://developers.intercom.com/docs/references/2.11/rest-api/api.intercom.io/conversations/retrieveconversation.md
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/conversation_part
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/conversation_statistics
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/sla_applied
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/contact
- https://developers.intercom.com/docs/references/2.4/rest-api/contacts/contacts-model
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/companies/company
- https://developers.intercom.com/docs/references/1.3/rest-api/companies/company-model
- https://developers.intercom.com/docs/references/2.11/rest-api/api.intercom.io/models/company_data
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets/ticket
- https://developers.intercom.com/docs/references/2.11/rest-api/api.intercom.io/tickets/updateticket.md
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/ticket_custom_attributes
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/ticket-types
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/admins/admin
- https://developers.intercom.com/docs/references/2.6/rest-api/admins/the-admin-model
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/models/team_priority_level
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tags/tag
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tags
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/articles/article
- https://developers.intercom.com/docs/references/2.3/rest-api/articles/the-article-model
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/articles/listarticles
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes/data_attribute
- https://developers.intercom.com/docs/references/2.0/rest-api/data-attributes/data-attribute-model
- https://developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes/lisdataattributes
- https://developers.intercom.com/docs/build-an-integration/learn-more/rest-apis/pagination-cursor
- https://developers.intercom.com/docs/references/rest-api/errors/rate-limiting
