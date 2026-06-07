# Zendesk Support — API Data Schema

> Zendesk Support is a cloud-based customer support platform. Its REST API (base URL `https://{subdomain}.zendesk.com/api/v2/`) exposes the ticketing system's full object model over HTTPS. Authentication is via HTTP Basic using `{email}/token:{api_token}` (base64-encoded), or via OAuth 2.0 Bearer tokens. All requests require TLS 1.2+. The core object model centers on **Tickets** (the unit of customer interaction), with **Users** (customers, agents, admins), **Organizations** (company accounts grouping users), **Groups** (agent teams that handle tickets), **Brands** (multi-brand support identities), **SLA Policies** (service-level agreement rules applied to tickets), and **Ticket Metrics** (per-ticket timing measurements). Tickets are linked to users (requester, assignee, submitter), groups, and organizations. All IDs are stable integers; timestamps are ISO 8601 with timezone offsets (not always UTC — normalize to UTC on ingest). Incremental export endpoints (`/api/v2/incremental/tickets`, `/api/v2/incremental/users`, `/api/v2/incremental/organizations`) drive delta syncs; groups, brands, and sla_policies are full-refresh only; ticket_metrics has no incremental endpoint. The verified dlt source (`dlt init zendesk`) covers all 7 streams natively.

---

## tickets — `GET /api/v2/incremental/tickets/cursor`

A Ticket is the core unit of work in Zendesk: it represents one customer inquiry, issue, or request, from creation through to resolution. Tickets connect the requester (end user), assignee (agent), group, organization, and all associated communication (comments, attachments). The incremental cursor export is the recommended ingest path for tickets; it uses `generated_timestamp` (not `updated_at`) as its high-water mark.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique ticket identifier upon creation. Primary key. | No | Positive integer | Stable, never reused |
| `url` | string | Canonical API URL for this ticket | Read-only | URI: `https://{subdomain}.zendesk.com/api/v2/tickets/{id}.json` | Read-only |
| `external_id` | string | Custom identifier used to link this Zendesk ticket to a record in an external system | Yes | Free-form string | Case-sensitive; not unique-enforced by Zendesk |
| `created_at` | string | Timestamp when the ticket record was first created | Read-only | ISO 8601 with offset, e.g. `2026-05-27T10:10:04.959721+00:00` | Immutable after creation |
| `updated_at` | string | Timestamp of the last ticket **event** (agent/user action). Not updated for system-only changes. | Read-only | ISO 8601 with offset | Distinct from `generated_timestamp` — use `generated_timestamp` for incremental export cursors |
| `generated_timestamp` | integer | Unix epoch timestamp of the most recent record update, including system-only changes (e.g. SLA recalculation). Used as the incremental cursor for the export endpoint. | Read-only | Unix epoch seconds (integer) | This is the field the incremental export endpoint filters on, not `updated_at` |
| `type` | string | The kind of ticket | Yes | `problem`, `incident`, `question`, `task` | Null when unset. `incident` tickets can link to a `problem` ticket via `problem_id`. `task` tickets can have a `due_at` field. |
| `subject` | string | The title / subject line of the ticket | Yes | Free-form string | Can contain dynamic content placeholders |
| `raw_subject` | string | The dynamic content placeholder value, if set; overrides `subject` when present | Yes | Free-form string or placeholder key | Only populated when dynamic content is used |
| `description` | string | The content of the first public comment on the ticket (the original issue description). Read-only on update; use `comment` when creating. | Read-only on update | Free-form string (may contain HTML) | Populated from the first `comment` on create; do not use for updating |
| `status` | string | Current lifecycle state of the ticket | No | `new`, `open`, `pending`, `hold`, `solved`, `closed` | `new` = just created, no agent response. `pending` = awaiting requester. `hold` = waiting on a third party. `closed` = permanently locked. When custom statuses are enabled, this field returns the status **category** rather than a custom status name. |
| `custom_status_id` | integer | ID of the custom ticket status, when the account has custom statuses enabled | Yes | Integer | Only present if custom statuses are enabled in the account settings; falls back to `status` categories |
| `priority` | string | Urgency level for addressing the ticket | Yes | `urgent`, `high`, `normal`, `low` | Null when unset |
| `requester_id` | integer | ID of the user who submitted/owns the request (the customer) | No | Integer → `users.id` | Foreign key to `users` |
| `submitter_id` | integer | ID of the user who created the ticket on behalf of the requester; defaults to the authenticated API user if not set | Yes | Integer → `users.id` | May differ from `requester_id` if an agent created the ticket for a customer |
| `assignee_id` | integer | ID of the agent currently assigned to handle the ticket | Yes | Integer → `users.id` | Null when unassigned |
| `assignee_email` | string | Write-only: email address of the agent to assign (alternative to `assignee_id`). Not returned on read. | Write-only | Email string | Never present in GET responses |
| `group_id` | integer | ID of the group (team of agents) to which the ticket is assigned | Yes | Integer → `groups.id` | Null when unassigned to a group |
| `organization_id` | integer | ID of the organization associated with the requester; must be one of the requester's organizations | Yes | Integer → `organizations.id` | Automatically set from requester's organization if the requester belongs to exactly one org |
| `brand_id` | integer | ID of the brand (help center / support identity) the ticket was submitted through | Yes | Integer → `brands.id` | Required on some multi-brand accounts |
| `forum_topic_id` | integer | ID of the topic in the legacy Zendesk Web portal where the ticket originated | Yes | Integer | Deprecated: relates to legacy Web Portal feature |
| `problem_id` | integer | For `incident`-type tickets: the ID of the linked `problem`-type ticket this incident is associated with | Yes | Integer → `tickets.id` | Only relevant when `type = "incident"` |
| `has_incidents` | boolean | True if this is a `problem`-type ticket with one or more linked `incident` tickets | Read-only | `true` / `false` | Only meaningful for `type = "problem"` tickets |
| `due_at` | string | Due date/time for `task`-type tickets | Yes | ISO 8601 datetime | Only relevant when `type = "task"`; null otherwise |
| `tags` | array of strings | List of tag strings applied to this ticket | Yes | Array of tag strings, e.g. `["checkout", "promo"]` | Setting this field **replaces** all existing tags (not appended). Use the Tags API for additive operations. |
| `custom_fields` | array of objects | Values for all custom ticket fields defined in this account. Each item has `id` (integer) and `value`. | Yes | See nested table below | Present even when empty (`[]`). Missing entries default to null. |
| `satisfaction_rating` | object | Customer satisfaction (CSAT) rating for this ticket, if the account supports CSAT | Yes | See `tickets.satisfaction_rating` sub-table | Null if CSAT not enabled or ticket not yet rated; can also be the string `"offered"` or `"unoffered"` |
| `sharing_agreement_ids` | array of integers | IDs of sharing agreements associated with this ticket | Yes | Integer array | Setting this field **replaces** all existing sharing agreements |
| `followup_ids` | array of integers | IDs of follow-up tickets created from this (closed) ticket | Read-only | Integer array → `tickets.id` | Only populated when ticket `status = "closed"` |
| `ticket_form_id` | integer | ID of the ticket form used to submit this ticket (Enterprise accounts only) | Yes | Integer | Enterprise plan only; null on lower plans |
| `is_public` | boolean | True if the ticket has at least one public comment; false if all comments are internal notes | Read-only | `true` / `false` | Computed from comment visibility |
| `allow_attachments` | boolean | Whether agents are permitted to add attachments to comments on this ticket | Read-only | `true` / `false` | Defaults to `true`; account-level setting |
| `allow_channelback` | boolean | Whether channelback (posting back to the origin channel) is enabled for this ticket; only applies to Channel Framework tickets | Read-only | `true` / `false` | Only relevant for tickets created via the Channel Framework |
| `from_messaging_channel` | boolean | True if the ticket's `via.channel` is a messaging channel (native messaging, WhatsApp, etc.) | Read-only | `true` / `false` | Set system-side; useful for routing logic |
| `collaborator_ids` | array of integers | IDs of users currently CC'd on the ticket (readable form) | Yes | Integer array → `users.id` | Also writable; use `email_ccs` for granular add/remove control |
| `email_cc_ids` | array of integers | IDs of agents or end users currently CC'd on the ticket via the email CC mechanism | Read-only | Integer array → `users.id` | Read-only view; write via `email_ccs` |
| `follower_ids` | array of integers | IDs of agents who are "following" this ticket (subscription-style) | Read-only | Integer array → `users.id` | Ignored if the Followers/CCs feature is disabled on the account |
| `encoded_id` | string | A Base64-encoded string representation of the ticket's unique identifier | Read-only | Base64 string | Used in certain deep-link URL contexts |
| `recipient` | string | The original "To:" email address the customer wrote to; used when constructing notification reply emails | Yes | Email address string | Set automatically from inbound email; null for tickets created via web form or API |
| `support_type` | string | Whether the ticket was primarily handled by a human agent or an AI agent | Yes | `agent`, `ai_agent` | Populated for AI-assisted tickets |
| `via` | object | Describes how the ticket was created (channel and source details) | Read-only | See `tickets.via` sub-table | Always present |
| `via_id` | integer | Write-only alternative to setting `via.channel` by integer ID | Write-only | Integer (via type id) | Never returned on GET; see via types reference for ID→name mapping |
| `via_followup_source_id` | integer | Write-only: the ID of a closed ticket when creating a follow-up ticket from it | Write-only | Integer → `tickets.id` | Only used on ticket creation |
| `requester` | object / integer / string | Write-only: alternative to `requester_id` — can be an email string, a user ID integer, or a full user object with `name` and `email` | Write-only | Mixed | Never returned on GET |
| `collaborators` | array | Write-only: list of users to add as CCs when creating the ticket. Each item can be an email string, a user ID integer, or `{name, email}` object | Write-only | Mixed array | Never returned on GET |
| `additional_collaborators` | array | Write-only: additional CCs to notify via email without formally adding as collaborators | Write-only | Array of IDs, emails, or `{name, email}` objects | Never returned on GET |
| `email_ccs` | array | Write-only: granular add/remove control for email CCs; each item includes action (`"put"` / `"delete"`) and user reference | Write-only | Object array | Never returned on GET |
| `followers` | array | Write-only: add/remove agent followers on the ticket | Write-only | Object array | Never returned on GET; ignored if feature is disabled |
| `comment` | object | Write-only (on create): the initial ticket description / first comment | Write-only | See `tickets.comment` sub-table | Only used during ticket creation; not returned on GET |
| `macro_ids` | array of integers | Write-only: IDs of macros applied to the ticket, recorded in the ticket audit trail | Write-only | Integer array | Never returned on GET |
| `safe_update` | boolean | Write-only: when `true`, combined with `updated_stamp`, prevents conflicting concurrent updates (optimistic locking) | Write-only | `true` / `false` | Never returned on GET |
| `updated_stamp` | string | Write-only: the datetime of the last known API update; used with `safe_update` to reject stale writes | Write-only | ISO 8601 | Never returned on GET |
| `metadata` | object | Write-only: audit metadata; data goes in the `custom` property | Write-only | Object | Never returned on GET |
| `system_metadata` | object | Write-only: system-level metadata, typically set by internal Zendesk clients | Write-only | Object | Never returned on GET |
| `voice_comment` | object | Write-only: voice comment data for tickets created via Zendesk Talk | Write-only | Object | Never returned on GET; Talk feature only |
| `attribute_value_ids` | array of integers | Write-only: IDs of Intelligent Triage attribute values to associate with the ticket | Write-only | Integer array | Never returned on GET; requires Intelligent Triage add-on |

### tickets.custom_fields (array item object)

Each element in the `custom_fields` array represents one custom field value.

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | The ID of the custom ticket field definition | No | References a Ticket Field object (`/api/v2/ticket_fields/{id}`) |
| `value` | string / array / null | The value set for this field. Format varies by field type. | Yes | See value format by type below |

**Value format by field type:**
- `text`, `textarea`, `regexp`, `integer`, `decimal`: plain string (or integer for integer fields)
- `date`: ISO 8601 date only string, e.g. `"2024-02-24"` (no time component)
- `checkbox`: `true` or `false` (boolean)
- `dropdown`: the option's tag name string (not the display label), e.g. `"hd_3000"`
- `multiselect`: array of tag name strings, e.g. `["hd_3000", "hd_5555"]`
- `lookup`: the target record's ID as a string, e.g. `"67890"`, or `"external_id:object_identifier"` for external ID lookup

### tickets.satisfaction_rating (inline sub-object on ticket)

When `satisfaction_rating` appears as an embedded object on the Ticket (not the full Satisfaction Rating endpoint), it contains a summary. For the full object see the `Satisfaction Rating` section below.

| Field | Type | Description | Nullable |
|---|---|---|---|
| `score` | string | The rating: `"good"`, `"bad"`, `"offered"`, `"unoffered"` | No |
| `comment` | string | Optional comment left with the rating | Yes |

### tickets.via (object)

The `via` object explains how the ticket was created — which channel and what the source context was.

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `channel` | string | The channel name, e.g. `"web"`, `"email"`, `"api"`, `"chat"` | No | String alias for the via type; see full via types table below |
| `source` | object | Additional context about the origin; structure varies by channel | Yes | Contains `from`, `to`, and `rel` sub-fields |

### tickets.via.source (object)

| Field | Type | Description | Notes |
|---|---|---|---|
| `from` | object | Origin information (address, name, phone, profile_url, username, etc.); shape varies by channel | Channel-dependent; null for some channels (e.g. chat) |
| `to` | object | Destination information (address, name, email recipients); shape varies by channel | Channel-dependent; null for some channels |
| `rel` | string | Relationship/context type, e.g. `"merge"`, `"follow_up"`, `"zendesk_widget"`, `"trigger"` | See rel values below |

**`via.source.rel` values:** `null` (default), `"zendesk_widget"`, `"feedback_tab"`, `"mobile"`, `"api"`, `"direct_message"`, `"chat_offline_message"`, `"voicemail"`, `"inbound"`, `"outbound"`, `"post"`, `"message"`, `"merge"`, `"follow_up"`, `"problem"`, `"suspended_ticket"`, `"trigger"`, `"automation"`

**For AnyChannel sources**, `source` may additionally contain: `service_info`, `supports_channelback`, `supports_clickthrough`, `registered_integration_service_name`.

### Via type reference — complete `channel` → `via_id` mapping

| via_id | channel (via_type) | via_id | channel (via_type) |
|---|---|---|---|
| 0 | web_form | 50 | helpcenter |
| 4 | mail | 51 | sample_ticket |
| 5 | web_service | 52 | sample_interactive_ticket |
| 8 | rule | 53 | admin_setting |
| 9 | linked_problem | 54 | satisfaction_prediction |
| 10 | group_deletion | 55 | any_channel |
| 11 | user_change | 56 | mobile |
| 12 | user_deletion | 57 | sms |
| 13 | group_change | 58 | ticket_tagging |
| 14 | resource_push | 59 | connect_ipm |
| 15 | iphone | 60 | connect_mail |
| 16 | get_satisfaction | 61 | connect_sms |
| 17 | dropbox | 62 | rule_revision |
| 19 | merge | 63 | answer_bot_for_agents |
| 20 | batch | 64 | answer_bot_for_slack |
| 21 | recovered_from_suspended_tickets | 65 | answer_bot_for_sdk |
| 22 | automatic_solution_suggestions | 66 | answer_bot_api |
| 23 | twitter_favorite | 67 | answer_bot_for_web_widget |
| 24 | topic | 68 | symphony |
| 25 | user_merge | 69 | side_conversation |
| 26 | twitter_dm | 70 | answer_bot |
| 27 | closed_ticket | 71 | omnichannel |
| 28 | logmein_rescue | 72 | line |
| 29 | chat | 73 | wechat |
| 30 | twitter | 74 | whatsapp |
| 31 | ticket_sharing | 75 | native_messaging |
| 32 | macro_reference | 76 | mailgun |
| 33 | voicemail | 77 | messagebird_sms |
| 34 | phone_call_inbound | 78 | sunshine_conversations_facebook_messenger |
| 35 | phone_call_outbound | 79 | telegram |
| 36 | blog | 80 | twilio_sms |
| 37 | text_message | 81 | viber |
| 38 | facebook_post | 82 | google_rcs |
| 39 | import | 83 | apple_business_chat |
| 40 | github | 84 | google_business_messages |
| 41 | facebook_message | 85 | kakaotalk |
| 42 | lotus | 86 | instagram_dm |
| 43 | monitor_event | 87 | sunshine_conversations_api |
| 44 | api_voicemail | 88 | sunshine_conversations_twitter_dm |
| 45 | api_phone_call_inbound | 89 | chat_offline_message |
| 46 | api_phone_call_outbound | 90 | chat_transcript |
| 47 | churned_account | 91 | business_messaging_slack_connect |
| 48 | web_widget | — | — |
| 49 | mobile_sdk | — | — |

### tickets.comment (write-only object for ticket creation)

| Field | Type | Description | Notes |
|---|---|---|---|
| `body` | string | The comment text (plain text or markdown) | |
| `html_body` | string | The comment formatted as HTML | Mutually exclusive with `body` |
| `author_id` | integer | ID of the comment author; defaults to authenticated user if omitted | |
| `public` | boolean | `true` for a public reply visible to the requester; `false` for an internal note | Defaults to `true` |
| `uploads` | array of strings | Upload tokens from the Attachments API for attaching files | |

**Edge cases & exceptions (tickets):**
- `generated_timestamp` vs `updated_at`: the incremental export uses `generated_timestamp` as its cursor (includes system-only updates). Records returned can have `updated_at` earlier than the cursor's `start_time`. Do not confuse these two.
- `status` and custom statuses: when an account enables custom ticket statuses, `status` returns the category name (`new`/`open`/`pending`/`hold`/`solved`/`closed`), not the custom status name. Retrieve the custom status by `custom_status_id`.
- Soft-delete: tickets with `status = "deleted"` are soft-deleted (visible for up to 90 days in the Deleted Tickets view; then permanently purged). The incremental export will include these.
- `tags` is a replace-on-write field: setting `tags` in an update overwrites all existing tags. Use the dedicated Tags endpoint for additive operations.
- Write-only fields (`comment`, `requester`, `collaborators`, `email_ccs`, `followers`, `macro_ids`, `safe_update`, `updated_stamp`, `metadata`, `system_metadata`, `voice_comment`, `attribute_value_ids`, `additional_collaborators`, `assignee_email`, `via_id`, `via_followup_source_id`) are never returned in GET responses.
- `pivot_ticket_fields=False` should be used in the dlt verified source to prevent custom fields from being pivoted into columns; the raw `custom_fields` array is the canonical form.
- Incremental export rate limit: **10 requests/minute** (standard); 30 req/min with High Volume API Add-On.
- `end_of_stream` flag: the export response includes a top-level `end_of_stream: true` boolean when there are no more records to fetch up to the current time. This is the correct stop signal; do not stop on empty page alone.
- The incremental cursor endpoint returns `after_cursor` and `after_url` for next-page navigation.

**Source:** https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/

---

## ticket_metrics — `GET /api/v2/tickets/{ticket_id}/metrics` (per-ticket) or `GET /api/v2/ticket_metrics` (bulk, no incremental)

Ticket Metrics records contain timing and activity measurements for a single ticket: how long until first reply, full resolution, how many times it was reopened, etc. There is one Ticket Metrics record per ticket, created automatically. There is **no incremental export endpoint** for ticket_metrics — ingestion requires a full scan of all ticket metrics, or fetching per-ticket. The dlt verified source fetches these as a full-refresh stream.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique identifier for the ticket metrics record | Read-only | Positive integer | Primary key; one per ticket |
| `ticket_id` | integer | ID of the ticket these metrics belong to | Read-only | Integer → `tickets.id` | Foreign key |
| `url` | string | Canonical API URL for this metrics record | Read-only | URI | Read-only |
| `created_at` | string | Timestamp when the metrics record was created (matches ticket creation) | Read-only | ISO 8601 with offset | |
| `updated_at` | string | Timestamp of the last update to the metrics record | Read-only | ISO 8601 with offset | |
| `group_stations` | integer | Number of distinct groups the ticket was routed through during its lifecycle | Read-only | Non-negative integer | Counts each distinct group assignment |
| `assignee_stations` | integer | Number of distinct agents the ticket was assigned to during its lifecycle | Read-only | Non-negative integer | Counts each distinct assignee assignment |
| `reopens` | integer | Total number of times the ticket was moved from `solved` back to `open` | Read-only | Non-negative integer | |
| `replies` | integer | Number of public replies added to the ticket by agents (excludes internal notes) | Read-only | Non-negative integer | |
| `assigned_at` | string | Timestamp of the most recent agent assignment | Read-only, Yes | ISO 8601 with offset | Null if never assigned |
| `initially_assigned_at` | string | Timestamp of the very first agent assignment | Read-only, Yes | ISO 8601 with offset | Null if never assigned |
| `assignee_updated_at` | string | Timestamp of the last action taken by the assigned agent | Read-only, Yes | ISO 8601 with offset | Null if assignee never acted |
| `requester_updated_at` | string | Timestamp of the last action taken by the requester | Read-only, Yes | ISO 8601 with offset | |
| `status_updated_at` | string | Timestamp of the most recent status change | Read-only, Yes | ISO 8601 with offset | |
| `latest_comment_added_at` | string | Timestamp of the most recently added comment (public or internal) | Read-only, Yes | ISO 8601 with offset | |
| `solved_at` | string | Timestamp when the ticket was first marked as `solved` | Read-only, Yes | ISO 8601 with offset | Null if not yet solved |
| `custom_status_updated_at` | string | Timestamp of the most recent custom status change | Read-only, Yes | ISO 8601 with offset | Only populated if account uses custom statuses |
| `initially_assigned_at` | string | Timestamp of the first assignment | Read-only, Yes | ISO 8601 | Null if never assigned |
| `reply_time_in_minutes` | object | Minutes from ticket creation to the first public agent reply | Read-only, Yes | See time object sub-table | Null if no reply yet |
| `reply_time_in_seconds` | object | Seconds from ticket creation to first public agent reply (messaging tickets only) | Read-only, Yes | See time object sub-table | Only available for tickets via messaging channels |
| `first_resolution_time_in_minutes` | object | Minutes from ticket creation to first time it was marked `solved` | Read-only, Yes | See time object sub-table | Null if never solved |
| `full_resolution_time_in_minutes` | object | Minutes from ticket creation to when it was last marked `solved` (final resolution) | Read-only, Yes | See time object sub-table | Null if never solved |
| `agent_wait_time_in_minutes` | object | Total minutes the ticket spent in `open` status (waiting for agent action) | Read-only, Yes | See time object sub-table | |
| `requester_wait_time_in_minutes` | object | Total minutes the ticket spent in `new`, `open`, or `on-hold` status (waiting from requester perspective) | Read-only, Yes | See time object sub-table | |
| `on_hold_time_in_minutes` | object | Total minutes the ticket spent in `hold` status | Read-only, Yes | See time object sub-table | |
| `pausable_update_time_in_minutes` | object | Total minutes the ticket was in a "pausable" state (open, on-hold) | Read-only, Yes | See time object sub-table | |

### ticket_metrics time sub-object

All time duration fields (`*_time_in_minutes`, `*_time_in_seconds`) are objects with the following two fields:

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `calendar` | integer | Duration in the stated unit (minutes or seconds) measured across all calendar hours (24x7) | Yes | Non-negative integer; null if no data yet |
| `business` | integer | Duration in the stated unit measured only during configured business hours for the account | Yes | Non-negative integer; null if no data yet or business hours not configured |

**Example:**
```json
{
  "reply_time_in_minutes": { "calendar": 150, "business": 82 },
  "full_resolution_time_in_minutes": { "calendar": 2880, "business": 1497 }
}
```

**Real stored payload fields observed in our DB:**
```json
{
  "id": 40000, "ticket_id": 30000,
  "replies": 6, "reopens": 2,
  "reply_time_in_minutes": { "business": 82 },
  "full_resolution_time_in_minutes": { "business": 1497 },
  "created_at": "2026-05-23T21:53:02.239440+00:00",
  "updated_at": "2026-05-23T21:53:02.239440+00:00"
}
```
Note: our stored payloads include only `business` in the time objects — `calendar` may be absent if not populated by the Zendesk API response for this account configuration.

**Edge cases & exceptions (ticket_metrics):**
- No incremental endpoint exists for ticket_metrics — the dlt catalog wrongly marks it as incremental. Correct approach: full scan (`GET /api/v2/ticket_metrics`) or per-ticket fetch (`GET /api/v2/tickets/{id}/metrics`). Use full-refresh mode.
- The `business` sub-field inside time objects will be null/absent if the account has not configured business hours.
- `reply_time_in_seconds` is only populated for messaging-channel tickets (native messaging, WhatsApp, etc.); it will be absent or null for email/web tickets.
- `custom_status_updated_at` only appears when the account has custom statuses enabled.
- `pausable_update_time_in_minutes` may not be documented in all API versions; treat as optional.
- All timestamp fields can be null if the corresponding event has not occurred (e.g. `solved_at` null for open tickets).
- The `id` of a ticket_metrics record is NOT the same as the `ticket_id`. Do not conflate them.

**Source:** https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_metrics/

---

## users — `GET /api/v2/incremental/users/cursor`

A User represents any person with access to the Zendesk account: end users (customers who submit tickets), agents (support staff who handle tickets), and admins (account administrators). The incremental cursor export (`/api/v2/incremental/users/cursor`) is the recommended path for syncing users; it uses `updated_at` as its high-water mark.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique user identifier | Read-only | Positive integer | Primary key; stable |
| `url` | string | Canonical API URL for this user | Read-only | URI | Read-only |
| `name` | string | The user's full display name | Required | Free-form string | Required on create; cannot be empty |
| `email` | string | Primary email address for the user | Yes | Valid email address | Writable only on create; use the Identities API to add/update emails post-creation. Case-insensitive. |
| `created_at` | string | Timestamp when the user account was created | Read-only | ISO 8601 with offset | Immutable |
| `updated_at` | string | Timestamp of the last update to the user record | Read-only | ISO 8601 with offset | Incremental cursor field |
| `active` | boolean | Whether the user account is active. Deleted users are marked `active: false`. | Read-only | `true` / `false` | Soft-delete mechanism: inactive users are not hard-deleted |
| `alias` | string | An alternative display name shown to end users in place of the full name | Yes | Free-form string | Agent/admin feature |
| `chat_only` | boolean | True if this is a chat-only agent (consumes a Chat seat, not a Support seat) | Read-only | `true` / `false` | Applies only to accounts with Zendesk Chat integrated |
| `custom_role_id` | integer | ID of a custom agent role assigned to this user (Enterprise accounts only) | Yes | Integer → custom role ID | Null on non-Enterprise plans or for standard roles |
| `default_group_id` | integer | ID of the user's primary/default group | Yes | Integer → `groups.id` | Null if not set |
| `details` | string | Free-form supplementary information about the user (visible to agents/admins) | Yes | Free-form string | |
| `external_id` | string | Identifier to link this user to a record in an external system | Yes | Free-form string | Case-insensitive; not unique-enforced |
| `iana_time_zone` | string | User's time zone in IANA format | Read-only, Yes | IANA tz string, e.g. `"America/New_York"` | Read-only version of the time zone; use `time_zone` to set |
| `last_login_at` | string | Timestamp of the user's most recent sign-in or API activity | Read-only, Yes | ISO 8601 with offset | Null for users who have never logged in |
| `locale` | string | User's preferred locale in BCP-47 format | Yes | BCP-47 string, e.g. `"en-US"` | |
| `locale_id` | integer | Numeric identifier of the user's locale | Yes | Integer → locale ID | Alternative to `locale` string |
| `moderator` | boolean | Whether the user has forum moderation privileges | Yes | `true` / `false` | Relevant for accounts using Zendesk Community/Guide |
| `notes` | string | Internal notes about the user (visible only to agents and admins, not the user) | Yes | Free-form string | |
| `only_private_comments` | boolean | When `true`, the user can only post internal notes (cannot post public replies) | Yes | `true` / `false` | Restricts comment visibility |
| `organization_id` | integer | ID of the user's primary organization, if the user belongs to multiple | Yes | Integer → `organizations.id` | If the user belongs to exactly one org, this is automatically set |
| `phone` | string | Primary phone number for the user | Yes | E.164 format preferred, e.g. `"+15551234567"` | |
| `photo` | object | User's profile picture, represented as an Attachment object | Yes | See `users.photo (Attachment)` sub-table | Null if no photo set |
| `remote_photo_url` | string | URL of an externally hosted image to use as the user's profile picture | Yes | URI | Write-only in practice; use to set photo via URL |
| `report_csv` | boolean | Legacy parameter; inert and deprecated | Read-only | `true` / `false` | Has no functional effect; ignore |
| `restricted_agent` | boolean | Whether this agent has restricted access (cannot see all tickets, only those in their group/assigned) | Read-only | `true` / `false` | Controlled by `ticket_restriction` |
| `role` | string | The user's role in the Zendesk account | Yes | `end-user`, `agent`, `admin` | Determines permissions and capabilities |
| `role_type` | integer | Numeric role subtype | Read-only | `0` = custom role, `1` = light agent, `2` = chat agent, `3` = chat contributor, `4` = admin, `5` = billing admin | Provides finer granularity than `role` |
| `shared` | boolean | Whether the user is shared from another Zendesk instance (via ticket sharing) | Read-only | `true` / `false` | Cross-instance shared user |
| `shared_agent` | boolean | Whether this agent is a shared agent from a different Zendesk instance | Read-only | `true` / `false` | |
| `shared_phone_number` | boolean | Whether the user's phone number is shared with Zendesk Talk | Yes | `true` / `false` | Talk-related field |
| `signature` | string | Email signature text appended to agent/admin replies | Yes | Free-form string (may contain HTML) | Only applicable to `agent` and `admin` roles |
| `suspended` | boolean | Whether the user is suspended; suspended users cannot log in and their ticket submissions are routed to the Suspended Tickets queue | Yes | `true` / `false` | Different from `active: false` (deletion) |
| `tags` | array of strings | Tags applied to the user, if user tagging is enabled on the account | Yes | Array of tag strings | Feature must be enabled in account settings |
| `ticket_restriction` | string | Scope of tickets an agent can access | Yes | `"organization"`, `"groups"`, `"assigned"`, `"requested"`, `null` | Null = no restriction (sees all tickets). Only applies to `agent` role. |
| `time_zone` | string | User's time zone display name | Yes | Zendesk display name, e.g. `"Pacific Time (US & Canada)"` | Display name, not IANA key; `iana_time_zone` is the canonical IANA form |
| `two_factor_auth_enabled` | boolean | Whether two-factor authentication (MFA) is enabled for this user | Read-only | `true` / `false` | Account-level setting may enforce this |
| `updated_at` | string | Timestamp of the last update | Read-only | ISO 8601 with offset | Incremental cursor field for the export endpoint |
| `user_fields` | object | Custom field values for this user; keys are the custom field `key` names, values are the field values | Yes | Key-value object | Null or empty object if no custom fields defined or set. Field types follow the same type system as ticket custom fields (text, dropdown, checkbox, date, integer, decimal, regexp, multiselect, lookup). |
| `verified` | boolean | Whether the user's primary identity (email) has been verified | Yes | `true` / `false` | Unverified users may have limited access |
| `agent_brand_ids` | array of integers | Write-only: IDs of brands to assign this agent to | Write-only | Integer array → `brands.id` | POST/PUT only; not returned on GET |

### users.photo (Attachment object)

When a user has a profile photo set, the `photo` field contains an Attachment object:

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Unique attachment ID | No | |
| `file_name` | string | Original file name of the photo | No | e.g. `"profile.jpg"` |
| `content_url` | string | Public URL to download the attachment content | No | Time-limited or permanent depending on account settings |
| `mapped_content_url` | string | Alternative mapped content URL | Yes | |
| `content_type` | string | MIME type of the file | No | e.g. `"image/jpeg"`, `"image/png"` |
| `size` | integer | File size in bytes | No | |
| `width` | integer | Image width in pixels | Yes | For image attachments |
| `height` | integer | Image height in pixels | Yes | For image attachments |
| `inline` | boolean | Whether to render inline or as a download | No | |
| `deleted` | boolean | Whether the attachment has been soft-deleted | No | |
| `thumbnails` | array | Array of thumbnail attachment objects with reduced dimensions | Yes | Each thumbnail has the same fields as the parent attachment (`id`, `file_name`, `content_url`, `content_type`, `size`, `width`, `height`, `inline`) |

**Edge cases & exceptions (users):**
- `email` is writable only on create. To add, change, or remove email addresses post-creation, use the User Identities API (`/api/v2/users/{id}/identities`).
- `active: false` = soft-deleted user. These still appear in the incremental export. The brain should treat `active: false` as a tombstone.
- `suspended: true` is distinct from `active: false`. Suspended users still exist but cannot log in; their new ticket submissions go to the Suspended Tickets queue.
- `role_type` values 1 (light agent) and 3 (chat contributor) are limited-access agent types. Light agents can view and comment internally but cannot respond publicly.
- `user_fields` is a flat key-value object (not an array); keys are the custom field `key` string. Empty `{}` when no custom fields are defined or all are null.
- `report_csv` is a deprecated no-op field; always ignore its value.
- `restricted_agent` is read-only and derived from `ticket_restriction`; don't attempt to set it directly.
- Incremental Users Cursor Export has its own rate limit: 20 req/min standard, 60 req/min with High Volume Add-On. Different from the general incremental export limit of 10 req/min.
- `tags` on users requires the user tagging feature to be enabled; field may be absent entirely on accounts without this feature.

**Source:** https://developer.zendesk.com/api-reference/ticketing/users/users/

---

## organizations — `GET /api/v2/incremental/organizations`

An Organization represents a company or account in Zendesk, grouping end users who belong to the same business. Organizations allow configuring shared ticket visibility, automatic group routing, and domain-based user auto-assignment. The incremental export uses a **time-based** (not cursor-based) mechanism with `updated_at`, which can produce duplicates; deduplicate on `id` when ingesting.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique organization identifier | Read-only | Positive integer | Primary key; stable |
| `url` | string | Canonical API URL for this organization | Read-only | URI | Read-only |
| `name` | string | Unique display name for the organization | Required | Free-form string, max 255 chars | Must be unique across the account; required on create |
| `external_id` | string | External system identifier for linking this organization to an external record | Yes | Free-form string | Case-insensitive |
| `created_at` | string | Timestamp when the organization was created | Read-only | ISO 8601 with offset | Immutable |
| `updated_at` | string | Timestamp of the last update | Read-only | ISO 8601 with offset | Incremental cursor field for the export endpoint |
| `domain_names` | array of strings | Email domains associated with this organization; users with matching email domains are auto-added | Yes | Array of domain name strings, e.g. `["acme.com", "acme.co"]` | Lowercase; used for automatic user-to-org assignment |
| `details` | string | Free-form details about the organization (e.g. address, account type) | Yes | Free-form string | Visible to agents/admins only |
| `notes` | string | Internal notes about the organization | Yes | Free-form string | Visible to agents/admins only |
| `group_id` | integer | ID of the group that new tickets from users in this organization are automatically routed to | Yes | Integer → `groups.id` | Null if no automatic routing configured |
| `shared_tickets` | boolean | When `true`, end users in this organization can view each other's tickets | Yes | `true` / `false` | Defaults to `false` |
| `shared_comments` | boolean | When `true`, end users in this organization can comment on each other's tickets | Yes | `true` / `false` | Defaults to `false`; implies `shared_tickets: true` |
| `tags` | array of strings | Tags applied to this organization; automatically applied to tickets from org users | Yes | Array of tag strings | Setting replaces all existing tags |
| `organization_fields` | object | Custom field values for this organization; keys are the custom field `key` names, values are the field values | Yes | Key-value object | Empty `{}` if no custom fields defined. Field types: text, textarea, checkbox, date, integer, decimal, regexp, dropdown, multiselect, lookup, currency, parent. Visible to agents/admins only. |

**Real stored payload fields observed in our DB:**
```json
{
  "id": 70000, "name": "Umbrella Co 0",
  "created_at": "2026-04-20T01:58:03.566249+00:00",
  "updated_at": "2026-04-20T01:58:03.566249+00:00",
  "details": "B2B wholesale account",
  "tags": ["wholesale"]
}
```
Note: our stored payloads are a subset — `domain_names`, `notes`, `group_id`, `shared_tickets`, `shared_comments`, `organization_fields` are present in real API responses but absent from our synthetic seeds.

**Edge cases & exceptions (organizations):**
- The organizations incremental export uses **time-based** pagination (not cursor-based), iterating by `updated_at`. Time-based exports are inherently dup-prone: if two records update at the same second boundary, one may appear in both pages. Deduplicate on `id` after fetching.
- `domain_names` is the auto-assignment trigger: any new user whose email domain matches will be automatically added to the org. Adding a domain retroactively does NOT add existing users.
- `shared_tickets: true` + `shared_comments: true` means end users can see each other's support history — a significant privacy consideration for B2C accounts.
- `organization_fields` values are visible only to agents/admins; end users cannot see or set them.
- There is no `deleted` or `active` field on organizations; deletions are hard-deletes and will cause the record to disappear from subsequent exports (no tombstone in the response).

**Source:** https://developer.zendesk.com/api-reference/ticketing/organizations/organizations/

---

## groups — `GET /api/v2/groups`

A Group is a named collection of agents used for ticket routing and organization. Tickets are assigned to a group, and agents within that group can pick them up. Groups are low-volume reference data; there is no incremental export endpoint — use full-refresh (replace) on every sync.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique group identifier | Read-only | Positive integer | Primary key; stable |
| `url` | string | Canonical API URL for this group | Read-only | URI | Read-only |
| `name` | string | Display name of the group | Required | Free-form string | Must be unique per account; required on create |
| `description` | string | Optional description of the group's purpose or specialty | Yes | Free-form string | |
| `default` | boolean | Whether this is the default group for the account (new agents are added here automatically) | Read-only | `true` / `false` | Only one group can be the default |
| `deleted` | boolean | Soft-delete flag; deleted groups are marked as `deleted: true` rather than removed | Read-only | `true` / `false` | Deleted groups still appear in API responses; filter on `deleted: false` for active groups |
| `is_public` | boolean | Whether the group is public (visible to end users) or private (agents-only) | Yes | `true` / `false` | Once a group is set to private (`is_public: false`), it cannot be changed back to public via the API |
| `created_at` | string | Timestamp when the group was created | Read-only | ISO 8601 with offset | Immutable |
| `updated_at` | string | Timestamp of the last update | Read-only | ISO 8601 with offset | |

**Edge cases & exceptions (groups):**
- `deleted: true` is a soft-delete flag. Deleted groups remain in the API response; they should be filtered out for routing purposes but preserved in the data dictionary for audit trails.
- `is_public` is a one-way transition: private → public is supported but public → private is not.
- No incremental export for groups; must full-refresh. Low cardinality (typically tens to hundreds of groups per account).
- Group membership (which agents are in which group) is managed separately via the Group Memberships API (`/api/v2/group_memberships`) — not returned on the group object itself.

**Source:** https://developer.zendesk.com/api-reference/ticketing/groups/groups/

---

## brands — `GET /api/v2/brands`

A Brand represents a distinct support identity (e.g. a separate product line or customer-facing brand) within one Zendesk account. Each brand can have its own subdomain, Help Center, logo, and email identity. Tickets, users, and agents can be associated with specific brands. Brands are low-volume reference data; use full-refresh on every sync.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique brand identifier | Read-only | Positive integer | Primary key; stable |
| `url` | string | Canonical API URL for this brand | Read-only | URI | Read-only |
| `name` | string | Display name of the brand | Required | Free-form string | Required on create; must be unique per account |
| `subdomain` | string | The subdomain used for this brand's Zendesk instance (e.g. `"acme-support"` → `acme-support.zendesk.com`) | Required | Alphanumeric + hyphens, lowercase | Required on create; globally unique across Zendesk |
| `brand_url` | string | The public-facing support URL for this brand (e.g. Help Center URL) | Yes | URI | May be a custom domain if `host_mapping` is configured |
| `active` | boolean | Whether the brand is active and visible to users | Yes | `true` / `false` | Inactive brands are hidden from users but accessible to agents |
| `default` | boolean | Whether this is the default brand for the account | Yes | `true` / `false` | Only one brand can be the default; new tickets without a brand use the default |
| `has_help_center` | boolean | Whether this brand has an associated Zendesk Guide Help Center | Yes | `true` / `false` | |
| `help_center_state` | string | State of the Help Center for this brand | Read-only, Yes | `"enabled"`, `"disabled"`, `"restricted"` | Read-only; `"restricted"` means accessible only to signed-in users |
| `host_mapping` | string | Custom domain name mapped to this brand's subdomain (vanity URL) | Yes | Domain string, e.g. `"support.acme.com"` | Writable only for admins; requires DNS CNAME configuration |
| `is_deleted` | boolean | Soft-delete flag for the brand | Yes | `true` / `false` | Soft-deleted brands retain their data but are deactivated |
| `logo` | object | The brand's logo image, represented as an Attachment object | Yes | See `brands.logo (Attachment)` sub-table | Null if no logo uploaded |
| `signature_template` | string | HTML template used for agent email signatures when replying on behalf of this brand | Yes | HTML string | May contain placeholders |
| `ticket_form_ids` | array of integers | IDs of ticket forms available/associated with this brand | Read-only | Integer array → ticket form IDs | Read-only; set via the Ticket Forms API |
| `created_at` | string | Timestamp when the brand was created | Read-only | ISO 8601 with offset | Immutable |
| `updated_at` | string | Timestamp of the last update | Read-only | ISO 8601 with offset | |

### brands.logo (Attachment object)

The `logo` field contains an Attachment object identical in structure to the user `photo` attachment:

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | integer | Unique attachment identifier | No | |
| `file_name` | string | Original file name | No | |
| `content_url` | string | URL to download the logo image | No | |
| `content_type` | string | MIME type, e.g. `"image/png"` | No | |
| `size` | integer | File size in bytes | No | |
| `width` | integer | Image width in pixels | Yes | |
| `height` | integer | Image height in pixels | Yes | |
| `inline` | boolean | Whether to render inline | No | |
| `deleted` | boolean | Whether the attachment is soft-deleted | No | |
| `thumbnails` | array | Array of thumbnail attachment objects (same fields) | Yes | |

**Edge cases & exceptions (brands):**
- Brands are an Enterprise feature; single-brand accounts have exactly one brand object and cannot add more without upgrading.
- `subdomain` is globally unique within Zendesk's infrastructure, not just within the account.
- `host_mapping` requires both a Zendesk-side setting and a DNS CNAME record pointing to the Zendesk subdomain; the field may be set in the API but inactive until DNS propagates.
- `help_center_state: "restricted"` means only signed-in users can view the Help Center; it does not mean the Help Center is disabled.
- No incremental export; use full-refresh. Typically very low cardinality (1–20 brands per account).
- `ticket_form_ids` is read-only on the brand object; manage associations via the Ticket Forms API.

**Source:** https://developer.zendesk.com/api-reference/ticketing/account-configuration/brands/

---

## sla_policies — `GET /api/v2/slas/policies`

An SLA Policy (Service Level Agreement Policy) defines time-based targets for resolving tickets that match certain conditions. When a ticket matches a policy's filter, Zendesk tracks whether the ticket meets each defined metric target. Policies are ordered by `position`; the first matching policy applies. SLA policies are low-volume, admin-configured reference data; use full-refresh on every sync.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | integer | Auto-assigned unique SLA policy identifier | Read-only | Positive integer | Primary key |
| `url` | string | Canonical API URL for this SLA policy | Read-only | URI | |
| `title` | string | Name of the SLA policy | Required | Free-form string | Required on create; displayed in the Zendesk admin UI |
| `description` | string | Explanatory text describing the policy's purpose or scope | Yes | Free-form string | |
| `position` | integer | Order in which the policy is evaluated against tickets; lower number = higher priority | Yes | Positive integer | First matching policy applies; gaps in position values are allowed |
| `filter` | object | Conditions that determine which tickets this policy applies to | Required | See `sla_policies.filter` sub-table | Required on create |
| `policy_metrics` | array of objects | The time targets defined by this policy; one entry per priority level | Yes | See `sla_policies.policy_metrics item` sub-table | Empty array `[]` means no targets defined |
| `created_at` | string | Timestamp when the policy was created | Read-only | ISO 8601 | |
| `updated_at` | string | Timestamp of the last update | Read-only | ISO 8601 | |

### sla_policies.filter (object)

The `filter` object defines the matching logic for which tickets this SLA policy applies to.

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `all` | array of condition objects | AND conditions — the ticket must satisfy ALL of these conditions | Yes | Empty array `[]` means no AND conditions |
| `any` | array of condition objects | OR conditions — the ticket must satisfy AT LEAST ONE of these conditions | Yes | Empty array `[]` means no OR conditions |

### sla_policies.filter condition item (object)

Each item in `filter.all` or `filter.any`:

| Field | Type | Description | Notes |
|---|---|---|---|
| `field` | string | The ticket field to evaluate | See field values below |
| `operator` | string | Comparison operator | See operator values below |
| `value` | string | The value to compare against | Format depends on `field` |

**Valid `field` values for SLA filter conditions:**

| field | description |
|---|---|
| `type` | Ticket type |
| `priority` | Ticket priority |
| `status` | Ticket status |
| `group_id` | Assigned group ID |
| `assignee_id` | Assigned agent ID (use `"current_user"` or a numeric agent ID) |
| `requester_id` | Requester user ID |
| `organization_id` | Organization ID |
| `via_id` | Channel (via type ID integer) |
| `current_via_id` | Current channel (via type ID integer) |
| `current_tags` | Ticket tags (space-separated) |
| `recipient` | Recipient email address |
| `ticket_type_id` | Ticket type as integer: `1`=question, `2`=incident, `3`=problem, `4`=task |
| `exact_created_at` | Ticket creation timestamp |
| `custom_status_id` | Custom status ID |
| `custom_fields_{id}` | Custom ticket field value, where `{id}` is the field's numeric ID |

**Valid `operator` values:** `is`, `is_not`, `includes`, `not_includes`, `less_than`, `less_than_equal`, `greater_than`, `greater_than_equal`

**Valid `value` options:** Depends on `field`:
- For `type`: `"problem"`, `"incident"`, `"question"`, `"task"`
- For `priority`: `"urgent"`, `"high"`, `"normal"`, `"low"`
- For `status`: `"new"`, `"open"`, `"pending"`, `"hold"`, `"solved"`, `"closed"`
- For `group_id`, `organization_id`: empty string `""` (none) or numeric ID string
- For `assignee_id`: `""`, `"current_user"`, or numeric agent ID string
- For `current_tags`: space-delimited tag list string
- For `via_id` / `current_via_id`: numeric via type ID string (see via types table in tickets section)
- For `ticket_type_id`: `"1"`, `"2"`, `"3"`, `"4"`

### sla_policies.policy_metrics item (object)

Each item in `policy_metrics` defines one time target for a specific priority and metric combination.

| Field | Type | Description | Nullable | Enum / Units | Notes |
|---|---|---|---|---|---|
| `priority` | string | The ticket priority level this target applies to | No | `"urgent"`, `"high"`, `"normal"`, `"low"` | One entry per priority that has a target |
| `metric` | string | The type of time measurement to track | No | `"agent_work_time"`, `"first_reply_time"`, `"next_reply_time"`, `"pausable_update_time"`, `"periodic_update_time"`, `"requester_wait_time"`, `"total_resolution_time"` | |
| `target` | integer | The time target in minutes | No | Positive integer, minutes | e.g. `10` = 10-minute target |
| `target_in_seconds` | integer | The time target expressed in seconds (alternative representation) | No | Positive integer, seconds | e.g. `600` = 600 seconds = 10 minutes |
| `business_hours` | boolean | Whether the target is measured only during configured business hours (`true`) or across all calendar hours (`false`) | No | `true` / `false` | |

**Example SLA Policy JSON:**
```json
{
  "id": 35436,
  "title": "VIP SLA",
  "description": "SLA for VIP customers",
  "position": 1,
  "filter": {
    "all": [{"field": "type", "operator": "is", "value": "incident"}],
    "any": []
  },
  "policy_metrics": [
    {"priority": "urgent", "metric": "first_reply_time", "target": 10, "target_in_seconds": 600, "business_hours": false}
  ],
  "created_at": "2023-01-01T00:00:00Z",
  "updated_at": "2023-01-01T00:00:00Z",
  "url": "https://example.zendesk.com/api/v2/slas/policies/35436"
}
```

**Edge cases & exceptions (sla_policies):**
- SLA Policies are an account-level configuration; they exist on Professional and Enterprise plans only. Lower-tier accounts will receive an empty list or a 403.
- Policy matching is ordered by `position`; only the **first** matching policy applies to a ticket. Position gaps are allowed (positions 1, 3, 7 are valid).
- The `filter.all` and `filter.any` arrays can both be empty; an empty filter matches all tickets.
- `policy_metrics` can have multiple entries for different priorities; if a priority is absent from `policy_metrics`, no SLA target applies for tickets of that priority.
- `target` and `target_in_seconds` encode the same value (minutes × 60 = seconds); both are always present.
- Custom field conditions use the form `custom_fields_{id}` as the `field` name, where `{id}` is the numeric ID of the ticket field.
- No incremental endpoint; must full-refresh. Typically very low cardinality (a handful of policies per account).

**Source:** https://developer.zendesk.com/api-reference/ticketing/business-rules/sla_policies/

---

## Cross-object relationships & identifiers

| Relationship | From field | To object | To field | Type |
|---|---|---|---|---|
| Ticket → Requester | `tickets.requester_id` | `users` | `users.id` | Many-to-one; a user can have many tickets |
| Ticket → Assignee | `tickets.assignee_id` | `users` | `users.id` | Many-to-one; nullable (unassigned) |
| Ticket → Submitter | `tickets.submitter_id` | `users` | `users.id` | Many-to-one |
| Ticket → Group | `tickets.group_id` | `groups` | `groups.id` | Many-to-one; nullable |
| Ticket → Organization | `tickets.organization_id` | `organizations` | `organizations.id` | Many-to-one; nullable |
| Ticket → Brand | `tickets.brand_id` | `brands` | `brands.id` | Many-to-one; nullable on non-multi-brand accounts |
| Ticket → Problem Ticket | `tickets.problem_id` | `tickets` | `tickets.id` | Self-referential; only for `type="incident"` |
| Ticket Metrics → Ticket | `ticket_metrics.ticket_id` | `tickets` | `tickets.id` | One-to-one; one metrics record per ticket |
| User → Organization | `users.organization_id` | `organizations` | `organizations.id` | Many-to-one (primary org); users can belong to multiple orgs |
| User → Default Group | `users.default_group_id` | `groups` | `groups.id` | Many-to-one; nullable |
| Organization → Default Group | `organizations.group_id` | `groups` | `groups.id` | Many-to-one routing rule; nullable |
| SLA filter conditions | field values | `groups`, `organizations`, `users` | `.id` | Referenced as string-encoded integers in condition `value` |

**Stable vs mutable identifiers:**
- All `id` fields are auto-assigned integers and are **stable** — they never change for the lifetime of the object.
- `external_id` on tickets, users, and organizations is **mutable** — it can be updated by the customer's integration. Do not use as a primary join key across sync runs.
- `email` on users is **effectively stable** but can be changed via the Identities API; treat as mutable.
- `subdomain` on brands is **permanently stable** after creation (globally unique within Zendesk).
- `tags` arrays are volatile — they can be entirely replaced on any update.

---

## Integration-wide exceptions, gotchas & dynamic fields

**Timestamp normalization:**
Zendesk emits timestamps with local offsets (e.g. `2026-05-27T10:10:04.959721+00:00`, but also non-UTC offsets like `-04:00`). Always normalize to UTC on ingest. `generated_timestamp` on tickets is a Unix epoch integer and is always UTC by definition. The `end_time` field on time-based incremental exports is also a Unix epoch integer.

**Two distinct timestamp fields on tickets:**
`updated_at` (ticket event-driven) vs `generated_timestamp` (all changes including system). Always use `generated_timestamp` as the incremental cursor for tickets; `updated_at` will miss system-only updates and cause data gaps.

**Incremental export rate limits:**
- General incremental endpoints (tickets, organizations): **10 req/min** standard; 30 req/min with High Volume API Add-On.
- Incremental Users Cursor Export: **20 req/min** standard; 60 req/min with High Volume Add-On.
- General API: 200–2,500 req/min depending on plan tier.

**`end_of_stream` is the correct stop signal:**
The incremental export response includes `"end_of_stream": true` when all records through the current time have been fetched. Do not stop on an empty page alone — the API may return intermediate empty pages before `end_of_stream`.

**Custom fields (tickets and users and organizations) are dynamic:**
- Ticket `custom_fields` is an array of `{id, value}` objects. The field definitions are in `/api/v2/ticket_fields`. The set of fields is account-specific and can change when admins add/remove custom fields. Always store the raw array; do not assume fixed keys.
- User `user_fields` is a key-value object keyed by the field's `key` string. Field definitions in `/api/v2/user_fields`.
- Organization `organization_fields` is a key-value object keyed by the field's `key` string. Field definitions in `/api/v2/organization_fields`.
- Valid custom field types: `text`, `textarea`, `checkbox`, `date`, `integer`, `decimal`, `regexp`, `dropdown`, `multiselect`, `lookup`, `currency` (organizations/users also support `parent` for custom objects).

**Soft-delete patterns:**
- Tickets: `status = "deleted"` for up to 90 days, then permanently purged. Deleted tickets appear in the incremental export.
- Users: `active: false` = soft-deleted. Appears in incremental export.
- Groups: `deleted: true` = soft-deleted. Appears in full-refresh response.
- Brands: `is_deleted: true` = soft-deleted.
- Organizations: hard-deleted (no tombstone; they simply disappear from the export).

**Plan-gated features:**
- `ticket_form_id` on tickets: Enterprise only.
- `custom_role_id` on users: Enterprise only.
- SLA Policies: Professional and Enterprise only.
- Multiple brands: Enterprise (and some Professional) only.
- `help_center_state` on brands: requires Zendesk Guide.
- `custom_status_id` on tickets: requires custom statuses feature (admin-enabled).

**Multi-brand accounts:**
`brand_id` on tickets is critical for multi-brand accounts. Without it, you cannot determine which brand's SLA policies, ticket forms, or email identity applies. In single-brand accounts this field may be null or absent.

**`pivot_ticket_fields` parameter:**
The dlt verified source passes `pivot_ticket_fields=False` to the Zendesk incremental export to prevent custom field pivoting. Always use this option to get the canonical `custom_fields` array form rather than pivoted columns.

**Base URL is subdomain-encoded:**
The Zendesk API base URL is `https://{subdomain}.zendesk.com/api/v2/` — the subdomain is account-specific and stored in `connections.auth_config`. A wrong subdomain returns 404 or 401 silently; there is no global endpoint.

**Authentication:**
- Primary: HTTP Basic with `{email}/token:{api_token}` (base64-encoded), where `api_token` is a Zendesk API token (not the user's password). Auth type in our DB: `basic_token`.
- Alternative: OAuth 2.0 Bearer token (`Authorization: Bearer {token}`).
- TLS 1.2+ and SNI are mandatory.

**Write-only fields:**
Several ticket fields exist only for write operations (ticket creation/update) and are never present in GET responses: `comment`, `requester`, `collaborators`, `additional_collaborators`, `email_ccs`, `followers`, `macro_ids`, `safe_update`, `updated_stamp`, `metadata`, `system_metadata`, `voice_comment`, `attribute_value_ids`, `assignee_email`, `via_id`, `via_followup_source_id`, `agent_brand_ids` (on users). These will never appear in ingested payloads.

**Organizations incremental export deduplication:**
The organizations incremental export uses time-based (not cursor-based) pagination. The boundary between pages is a timestamp, so a record updated at the exact page boundary may appear in both pages. Always deduplicate on `id` after ingesting organizations.

**ticket_metrics — no incremental endpoint:**
Despite what some catalog documentation implies, there is no incremental endpoint for `ticket_metrics`. The correct ingestion mode is full-refresh (replace). Attempting to use incremental parameters will not work.

---

## Sources

- https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/
- https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_metrics/
- https://developer.zendesk.com/api-reference/ticketing/users/users/
- https://developer.zendesk.com/api-reference/ticketing/organizations/organizations/
- https://developer.zendesk.com/api-reference/ticketing/groups/groups/
- https://developer.zendesk.com/api-reference/ticketing/account-configuration/brands/
- https://developer.zendesk.com/api-reference/ticketing/business-rules/sla_policies/
- https://developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports/
- https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_comments/
- https://developer.zendesk.com/api-reference/ticketing/ticket-management/satisfaction_ratings/
- https://developer.zendesk.com/api-reference/ticketing/users/user_identities/
- https://developer.zendesk.com/api-reference/ticketing/users/user_fields/
- https://developer.zendesk.com/api-reference/ticketing/organizations/organization_fields/
- https://developer.zendesk.com/documentation/ticketing/reference-guides/via-types/
- https://developer.zendesk.com/documentation/ticketing/reference-guides/via-object-reference/
- https://developer.zendesk.com/documentation/ticketing/reference-guides/conditions-reference/
- https://developer.zendesk.com/api-reference/introduction/security-and-auth/
- https://developer.zendesk.com/api-reference/introduction/rate-limits/
