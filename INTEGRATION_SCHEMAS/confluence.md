# Confluence Cloud — API Data Schema

> **Product overview.** Confluence Cloud is Atlassian's cloud-hosted wiki and knowledge-management platform. Teams use it to write pages and blog posts, attach files, comment on content, and organize work into Spaces. The **REST API v2** base URL is `https://<your-domain>.atlassian.net/wiki/api/v2` (all paths below are relative to this base). A legacy v1 API exists at `/wiki/rest/api` but is not documented here. **Authentication** supports (a) HTTP Basic Auth (`user@email:API_token`) for personal scripts, (b) OAuth 2.0 (3LO) for apps with granular scopes such as `read:page:confluence`, `read:blogpost:confluence`, `read:comment:confluence`, `read:attachment:confluence`, `read:space:confluence`, `read:user:confluence`, and (c) JWT for Atlassian Connect apps. **Pagination** is cursor-based: every multi-item endpoint accepts `limit` (integer, default 25, max 250) and `cursor` (opaque string); the response `_links.next` and the `Link` response header carry the next-page cursor URL. **Rate limits** use a points-based model (65,000 points/hour shared global pool per Tier 1; higher per-tenant quotas available); each read of a core object (page, space, attachment) costs 1 point, identity objects (users) cost 2 points; 429 responses include `Retry-After` and `X-RateLimit-Remaining` headers. **Object model:** Spaces are the top-level container. Pages live inside Spaces and form a parent-child hierarchy. Blog Posts live inside Spaces without a hierarchy. Attachments are attached to Pages or Blog Posts. Comments (Footer and Inline) are attached to Pages or Blog Posts. Users are referenced throughout by `accountId`.

---

## pages  —  `GET /pages`  /  `GET /pages/{id}`

A **Page** is the primary knowledge document in Confluence. Pages belong to one Space, can be nested under a parent page forming a tree, and can be in `current` (published) or `draft` state. They are versioned, can carry labels, content properties, and attachments.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric identifier of the page, returned as a string | No | Numeric string (e.g. `"100000"`) | Primary key; stable across renames |
| `status` | string | Lifecycle status of the page | No | `current`, `draft`, `archived`, `trashed`, `deleted`, `historical`, `any` | `current` = published and live; `draft` = unpublished; `any` is a query-only filter value, never a stored status. Stored as lowercase (fixed from earlier uppercase bug, see edge cases) |
| `title` | string | Page title as shown in the UI | No for published; may be empty for drafts | Free text string | Required when creating a published page; can be empty string for drafts |
| `spaceId` | string | ID of the Space this page belongs to | No | Numeric string | Foreign key to `spaces.id` |
| `parentId` | string | ID of the parent page in the hierarchy | Yes — null for root pages | Numeric string | Root pages of a space have `null` parentId. Can point to a parent that no longer exists (known behavior, see edge cases) |
| `parentType` | string | Type of the parent node | Yes — null for root pages | `"page"` | Always `"page"` when set; null for root-level pages |
| `position` | integer | Zero-based positional index of this page among its siblings | Yes | Integer ≥ 0 | Can be `null` if ordering is not set or the page is the only child; see edge case on position nullability |
| `authorId` | string | `accountId` of the user who originally created the page | No | Atlassian account ID string | Immutable after creation; does not change on transfer of ownership |
| `ownerId` | string | `accountId` of the current owner of the page | Yes | Atlassian account ID string | Ownership can be transferred; may differ from `authorId` |
| `lastOwnerId` | string | `accountId` of the previous owner before the most recent ownership transfer | Yes | Atlassian account ID string | `null` if ownership has never been transferred |
| `subtype` | string | Page subtype indicator | Yes | Known value: `"live"` (Live Page feature); `null` for standard pages | Live Pages are real-time collaborative pages; regular pages have `null` or omit this field |
| `createdAt` | string | ISO 8601 timestamp of when the page was first created | No | ISO 8601 with UTC offset e.g. `"2026-04-30T23:12:22.233030+00:00"` | Immutable; does not update on edits |
| `version` | object | Current version metadata (see sub-table below) | No | — | Represents the most recent version |
| `body` | object | Page content in one or more representations (see sub-table below) | Conditional | — | Only populated if `body-format` query parameter is specified; absent (empty object) otherwise |
| `labels` | object | Paginated collection of labels on this page | Optional — only with `include-labels=true` | MultiEntityResult shape | Max 50 results inline; see sub-table |
| `properties` | object | Paginated collection of content properties | Optional — only with `include-properties=true` | MultiEntityResult shape | Max 50 results inline |
| `operations` | object | Paginated collection of allowed operations on this page | Optional — only with `include-operations=true` | MultiEntityResult shape | Reflects what the calling user can do |
| `likes` | object | Paginated collection of users who liked this page | Optional — only with `include-likes=true` | MultiEntityResult shape | — |
| `versions` | object | Paginated collection of version history entries | Optional — only with `include-versions=true` | MultiEntityResult shape | Full history; each entry is a Version object |
| `isFavoritedByCurrentUser` | boolean | Whether the authenticated user has starred/favorited this page | Optional — only with `include-version=true` (undocumented inclusion side-effect) | `true` / `false` | — |
| `_links` | object | Hypermedia navigation links (see sub-table below) | No | — | — |

### pages.version (object)

The version object describes the most recently saved version of the page.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `number` | integer | Sequential version number, starting at 1 | No | Positive integer | Increments on each save (minor or major) |
| `authorId` | string | `accountId` of the user who saved this version | No | Atlassian account ID string | May differ from `authorId` on the page |
| `message` | string | Edit summary message provided by the author | Yes | Free text | Empty string `""` or `null` if no message was provided |
| `createdAt` | string | Timestamp when this version was saved | No | ISO 8601 with UTC offset | This is the "last modified" timestamp for the page; use this as the incremental cursor field |
| `minorEdit` | boolean | Whether the author marked this save as a minor edit | No | `true` / `false` | Minor edits may be suppressed from watchers' email notifications |

### pages.body (object)

The body contains page content in one or more storage representations. Only the representation requested via `body-format` query parameter is populated; others are empty objects.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `storage` | object | Confluence Storage Format (XHTML-like markup) representation | Conditional | — | Present when `body-format=storage`; this is the canonical internal format Confluence stores content in |
| `atlas_doc_format` | object | Atlassian Document Format (ADF) JSON representation | Conditional | — | Present when `body-format=atlas_doc_format`; ADF is a structured JSON tree with `type`, `content`, `marks` nodes |
| `view` | object | Rendered HTML representation | Conditional | — | Present when `body-format=view` (single-resource endpoints only; not available on list endpoint `GET /pages`) |

### pages.body.storage (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `value` | string | The raw Confluence Storage Format string (XHTML-like) | No | XHTML markup with Confluence macros | Contains `<ac:structured-macro>`, `<ri:page>` and other custom tags; not standard HTML |
| `representation` | string | Identifies the representation type | No | Always `"storage"` | Constant discriminator |

### pages.body.atlas_doc_format (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `value` | string | JSON-serialized ADF document tree | No | JSON string | Must be parsed; top-level keys: `version`, `type`, `content` |
| `representation` | string | Identifies the representation type | No | Always `"atlas_doc_format"` | Constant discriminator |

### pages.body.view (object)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `value` | string | Server-rendered HTML fragment | No | HTML string | Safe to render directly; macros expanded |
| `representation` | string | Identifies the representation type | No | Always `"view"` | Constant discriminator |

### pages._links (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `webui` | string | Relative URL path to view the page in the Confluence web UI | No | Relative to `_links.base`; prepend the site base URL |
| `editui` | string | Relative URL path to open the page in the editor | Yes | May be absent if user lacks edit permission |
| `tinyui` | string | Short/tiny URL path for compact linking | No | Use for embeds or short links |
| `base` | string | Base URL of the Confluence site | No | e.g. `"https://mycompany.atlassian.net/wiki"` |

### pages.labels collection (object — MultiEntityResult shape)

Only present when `include-labels=true` is specified on `GET /pages/{id}`.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `results` | array of Label | Up to 50 Label objects inline | No | See Label sub-table below |
| `meta` | object | Pagination metadata | No | Contains `hasMore` (boolean) and `cursor` (string) |
| `_links` | object | Contains `self` link | No | — |

### pages.labels.results[].Label (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Unique label ID | No | Numeric string |
| `name` | string | Label text | No | Case-sensitive; lowercase recommended |
| `prefix` | string | Categorization prefix | No | Values: `"global"` (user-applied), `"my"` (personal), `"system"` (Confluence-managed), `"team"` |

### pages.properties collection (object — MultiEntityResult shape)

Only present when `include-properties=true`.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `results` | array of ContentProperty | Up to 50 ContentProperty objects inline | No | See ContentProperty sub-table below |
| `meta` | object | `hasMore` (boolean), `cursor` (string) | No | — |
| `_links` | object | `self` link | No | — |

### pages.properties.results[].ContentProperty (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `id` | string | Unique property ID | No | Numeric string |
| `key` | string | Property key name | No | App-defined; namespaced by convention e.g. `"my-app.setting"` |
| `value` | any | The property value | No | Can be any JSON type: string, number, boolean, object, array |
| `version` | object | Version info for this property | No | Same shape as page version: `number`, `createdAt`, `authorId`, `message`, `minorEdit` |

### pages.operations collection (object — MultiEntityResult shape)

Only present when `include-operations=true`.

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `results` | array of OperationCheckResult | What the calling user can do | No | Each item: `{ "operation": string, "targetType": string }` |
| `meta` | object | `hasMore`, `cursor` | No | — |
| `_links` | object | `self` | No | — |

### pages — Version history entry (returned when include-versions=true or GET /pages/{id}/versions)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `number` | integer | Version number | No | — |
| `authorId` | string | Who saved this version | No | — |
| `message` | string | Edit summary | Yes | — |
| `createdAt` | string | When this version was saved | No | ISO 8601 |
| `minorEdit` | boolean | Minor edit flag | No | — |
| `contentTypeModified` | boolean | Whether the content type changed in this version | No | Rare; true when e.g. page converted to live page |
| `collaborators` | array of string | `accountId`s of users who co-edited this version (collaborative editing sessions) | No | Empty array if no co-editors |
| `prevVersion` | integer | Version number of the previous version | Yes | `null` for version 1 |
| `nextVersion` | integer | Version number of the next version | Yes | `null` for the latest version |

**Query parameters — `GET /pages`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `id` | array of integer | Filter to specific page IDs | Multi-value |
| `space-id` | array of integer | Filter to pages in specific spaces | Multi-value |
| `sort` | PageSortOrder | Sort order | Values: `created-date`, `-created-date`, `modified-date`, `-modified-date`, `title`, `-title`, `id`, `-id` (unconfirmed; prefix `-` = descending) |
| `status` | array of string | Filter by status | `current`, `draft`, `archived`, `trashed`, `deleted` |
| `title` | string | Filter by exact title match | Case-sensitive |
| `body-format` | PrimaryBodyRepresentation | Request body content | `storage`, `atlas_doc_format`; `view` only on single-item endpoint |
| `subtype` | string | Filter by subtype | e.g. `"live"` for Live Pages |
| `cursor` | string | Pagination cursor | Opaque; from `_links.next` |
| `limit` | integer | Max results | Default 25, max 250 |

**Query parameters — `GET /pages/{id}` (additional):**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `body-format` | PrimaryBodyRepresentation | Request body | `storage`, `atlas_doc_format`, `view` |
| `get-draft` | boolean | Return draft version if exists | Default false |
| `status` | array of string | Which statuses to accept | Allows fetching archived/trashed |
| `version` | integer | Return a specific historical version | — |
| `include-labels` | boolean | Include labels collection inline | Default false; max 50 |
| `include-properties` | boolean | Include content properties inline | Default false; max 50 |
| `include-operations` | boolean | Include allowed operations inline | Default false |
| `include-likes` | boolean | Include likes inline | Default false |
| `include-versions` | boolean | Include version history inline | Default false |
| `include-version` | boolean | Include extra version detail | Default false |

**Edge cases & exceptions (pages):**

- **Status enum casing bug (fixed 2023-04):** Before April 2023 the API returned enum values in UPPER_CASE (`"CURRENT"`, `"STORAGE"`) despite the spec saying lowercase. This was fixed; all enums are now lowercase. If consuming older cached data, guard against both.
- **`parentId` for deleted parents:** The API can return a `parentId` pointing to a page that has been deleted or moved. Known Atlassian behavior — do not assume `parentId` always resolves.
- **`position` nullability:** `position` is `null` for root-level pages and can also be `null` for pages whose parent uses automatic (alphabetical) ordering rather than manual ordering. Do not use `position` as a sort key without handling `null`.
- **`subtype: "live"`:** Live Pages require special collaborative-editing handling; their body format may include real-time markers not present in standard pages.
- **`body` absent by default:** The `body` field is an empty object `{}` unless `body-format` is specified. For bulk sync always request `body-format=storage` or `atlas_doc_format` explicitly.
- **`view` body-format only on single-item endpoint:** `GET /pages` (list) does not support `body-format=view`; only `GET /pages/{id}` does.
- **Inline labels/properties cap:** `include-labels` and `include-properties` inline up to 50 items. If a page has more than 50 labels/properties, the `meta.hasMore` flag is `true` and a follow-up `GET /pages/{id}/labels` paginated call is needed.
- **Our stored payload is a strict subset:** The stored payload in `integration_raw` contains only: `id`, `status`, `title`, `spaceId`, `authorId`, `createdAt`, `version` (with `number`, `createdAt`, `authorId`, `message` — missing `minorEdit`), `body.storage` (value + representation). Missing from stored: `parentId`, `parentType`, `position`, `ownerId`, `lastOwnerId`, `subtype`, `_links`, labels, properties, operations, likes.
- **Incremental cursor:** Use `version.createdAt` (not top-level `createdAt`) as the incremental cursor. There is no server-side date filter; the integration must do a full scan and drop already-seen rows client-side.

**Source:** https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/

---

## blog_posts  —  `GET /blogposts`  /  `GET /blogposts/{id}`

A **Blog Post** is a time-stamped article published to a Space. Unlike pages, blog posts do not form a parent-child hierarchy — they are flat within a space. They support the same versioning, labeling, liking, and attachment mechanisms as pages.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric identifier of the blog post | No | Numeric string | Primary key; stable |
| `status` | string | Lifecycle status | No | `current`, `draft`, `trashed`, `deleted` | Same enum as pages; `archived` less commonly used for blog posts |
| `title` | string | Blog post title | No | Free text string | — |
| `spaceId` | string | ID of the Space this blog post belongs to | No | Numeric string | Foreign key to `spaces.id` |
| `authorId` | string | `accountId` of the original creator | No | Atlassian account ID | Immutable |
| `createdAt` | string | ISO 8601 timestamp of initial creation | No | ISO 8601 with UTC offset | Immutable; does not update on edits |
| `version` | object | Current version metadata | No | Same shape as pages.version | See pages.version sub-table |
| `body` | object | Blog post content | Conditional on `body-format` param | Same shape as pages.body | Supports `storage`, `atlas_doc_format`, `view` |
| `labels` | object | Labels collection | Optional — `include-labels=true` | MultiEntityResult | Same Label shape as pages |
| `properties` | object | Content properties collection | Optional — `include-properties=true` | MultiEntityResult | Same ContentProperty shape as pages |
| `operations` | object | Allowed operations | Optional — `include-operations=true` | MultiEntityResult | — |
| `likes` | object | User likes | Optional — `include-likes=true` | MultiEntityResult | — |
| `versions` | object | Full version history | Optional — `include-versions=true` | MultiEntityResult | Same Version shape as pages |
| `isFavoritedByCurrentUser` | boolean | Whether authenticated user has starred this | Optional | `true` / `false` | — |
| `_links` | object | Hypermedia links | No | Same shape as pages._links | Includes `webui`, `editui`, `tinyui`, `base` |

### blog_posts.version (object)

Identical structure to `pages.version`. See the pages.version sub-table above.

### blog_posts.body (object)

Identical structure to `pages.body`. Representations: `storage`, `atlas_doc_format`, `view`. See pages.body sub-tables above.

**Query parameters — `GET /blogposts`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `id` | array of integer | Filter to specific blog post IDs | Multi-value |
| `space-id` | array of integer | Filter to blog posts in specific spaces | Multi-value |
| `sort` | BlogPostSortOrder | Sort order | Values: `created-date`, `-created-date`, `modified-date`, `-modified-date`, `title`, `-title` (unconfirmed exact values; same pattern as PageSortOrder) |
| `status` | array of string | Filter by status | `current`, `draft`, `trashed` |
| `title` | string | Filter by title | — |
| `body-format` | PrimaryBodyRepresentation | Request body representation | `storage`, `atlas_doc_format` on list; `view` only on single |
| `cursor` | string | Pagination cursor | Opaque |
| `limit` | integer | Max results | Default 25, max 250 |

**Query parameters — `GET /blogposts/{id}` (additional):**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `body-format` | PrimaryBodyRepresentation | Request body | `storage`, `atlas_doc_format`, `view` |
| `get-draft` | boolean | Return draft version | Default false |
| `status` | array of string | Accepted statuses | — |
| `version` | integer | Specific historical version | — |
| `include-labels` | boolean | Include labels | Default false |
| `include-properties` | boolean | Include properties | Default false |
| `include-operations` | boolean | Include operations | Default false |
| `include-likes` | boolean | Include likes | Default false |
| `include-versions` | boolean | Include version history | Default false |
| `include-version` | boolean | Include version detail | Default false |

**Edge cases & exceptions (blog_posts):**

- **No hierarchy fields:** Blog posts do NOT have `parentId`, `parentType`, `position`, `ownerId`, `lastOwnerId`, or `subtype`. They are flat documents within a space.
- **Posting date:** The `createdAt` field is set at creation and is immutable. The v2 API does not support changing the blog posting date post-creation (known limitation per community reports).
- **Body absent by default:** Same as pages — always request `body-format` explicitly.
- **Our stored payload:** Stored keys: `id`, `status`, `title`, `spaceId`, `authorId`, `createdAt`, `version` (number + createdAt + authorId — missing `message` and `minorEdit`), `body.storage`. Missing: `_links`, labels, properties, likes.
- **Incremental cursor:** Use `version.createdAt`. No server-side date filter; full scan required.

**Source:** https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-blog-post/

---

## comments  —  `GET /pages/{id}/footer-comments`  /  `GET /blogposts/{id}/footer-comments`  /  `GET /pages/{id}/inline-comments`  /  `GET /inline-comments/{id}`  /  `GET /footer-comments/{id}`

Confluence v2 exposes two distinct comment types: **Footer Comments** (thread below the page/post body) and **Inline Comments** (anchored to a specific text selection within the page). Both share a base structure but Inline Comments carry additional `inlineCommentProperties` and `resolution` fields. Our stored `comments` stream appears to model footer comments on pages.

### FooterComment object

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric identifier of the comment | No | Numeric string | Primary key |
| `status` | string | Comment status | No | `current`, `deleted` | `current` = active comment |
| `title` | string | Comment title | Yes | Free text or empty | Usually empty string `""` for footer comments; Confluence auto-generates a title |
| `pageId` | string | ID of the parent page | Conditional — present if comment is on a page | Numeric string | Mutually exclusive with `blogPostId` and `customContentId` |
| `blogPostId` | string | ID of the parent blog post | Conditional — present if comment is on a blog post | Numeric string | Mutually exclusive with `pageId` |
| `attachmentId` | string | ID of the parent attachment | Conditional — present if comment is on an attachment | Numeric string | Mutually exclusive with above |
| `customContentId` | string | ID of the parent custom content | Conditional | Numeric string | Mutually exclusive with above |
| `createdAt` | string | Top-level creation timestamp for the comment itself | No | ISO 8601 with UTC offset | **Note:** This is the comment's initial creation time. Our stored payload uses this field. Distinct from `version.createdAt` which tracks the latest edit. |
| `version` | object | Current version metadata | No | See FooterComment.version below | — |
| `body` | object | Comment content | Conditional on `body-format` | See FooterComment.body below | — |
| `_links` | object | Hypermedia links | No | `webui`, `base` | — |

### FooterComment.version (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `number` | integer | Version number | No | Starts at 1 |
| `authorId` | string | `accountId` of the version author | No | Author of this edit |
| `message` | string | Edit message | Yes | Often `null` |
| `createdAt` | string | Timestamp of this version save | No | ISO 8601; use for incremental cursor |
| `minorEdit` | boolean | Minor edit flag | No | — |

### FooterComment.body (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `storage` | object | Confluence Storage Format | Conditional | Same `{value, representation}` shape as pages |
| `atlas_doc_format` | object | ADF JSON | Conditional | Same shape as pages |
| `view` | object | Rendered HTML | Conditional | Available on single-comment endpoint |

### InlineComment object (additional fields beyond FooterComment)

InlineComments have all the same fields as FooterComment PLUS:

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `inlineCommentProperties` | object | Text anchor information | No for inline comments | — | Describes which text passage this comment is anchored to; see sub-table |
| `resolution` | object | Resolution state | Yes — null if unresolved | — | See sub-table; null means open/unresolved |
| `resolvedInlineCommentId` | string | ID of the inline comment that resolved this one | Yes | Numeric string | Only present when `resolution.status = "resolved"` |

### InlineComment.inlineCommentProperties (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `textSelection` | string | The exact text passage the comment is anchored to | No | Literal selected text from the page |
| `textSelectionMatchCount` | integer | Total occurrences of `textSelection` on the page | No | Used to disambiguate when the same text appears multiple times |
| `textSelectionMatchIndex` | integer | Zero-based index indicating which occurrence this comment is attached to | No | e.g. 0 = first occurrence |

### InlineComment.resolution (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `status` | string | Resolution status | No | `"open"` or `"resolved"` |
| `resolvedBy` | object | User who resolved the comment | Yes — null if open | Partial User object: `{ "accountId": string }` |
| `resolvedAt` | string | Timestamp when resolved | Yes — null if open | ISO 8601 |
| `lastModifiedAt` | string | Timestamp of last modification to resolution | Yes | ISO 8601 |

**Query parameters — `GET /pages/{id}/footer-comments`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `body-format` | PrimaryBodyRepresentation | Request body representation | `storage`, `atlas_doc_format`, `view` |
| `sort` | CommentSortOrder | Sort order | Values: `created-date`, `-created-date` (unconfirmed) |
| `cursor` | string | Pagination cursor | Opaque |
| `limit` | integer | Max results | Default 25, max 250 |

**Query parameters — `GET /pages/{id}/inline-comments`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `body-format` | PrimaryBodyRepresentation | Request body representation | — |
| `resolution-status` | string | Filter by resolution | `"open"` or `"resolved"` |
| `sort` | CommentSortOrder | Sort order | — |
| `cursor` | string | Pagination cursor | — |
| `limit` | integer | Max results | — |

**Query parameters — `GET /footer-comments/{id}` / `GET /inline-comments/{id}`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `body-format` | PrimaryBodyRepresentation | Body format | `storage`, `atlas_doc_format`, `view` |
| `version` | integer | Specific version | — |
| `include-properties` | boolean | Include properties | Default false |
| `include-operations` | boolean | Include operations | Default false |

**Edge cases & exceptions (comments):**

- **Two distinct types, separate endpoints:** Footer comments and inline comments have separate `GET` endpoints. Our stored `comments` stream uses `pageId` as the parent reference, consistent with footer comments on pages. The stream does NOT currently capture inline comments (which would require separate `/pages/{id}/inline-comments` calls).
- **`createdAt` at top level vs `version.createdAt`:** The top-level `createdAt` is when the comment was first created (immutable). The `version.createdAt` is when the current version was last edited. Our stored payload has top-level `createdAt` but the version sub-object lacks `message` (only `number`, `createdAt`, `authorId`).
- **`inlineCommentProperties` missing from GET responses (known bug):** Community reports indicate that the v2 GET response for inline comments does not always return enough data to reconstruct the inline comment anchor — specifically `textSelection` data may be incomplete. This is a known Atlassian issue (not enough data to recreate an inline comment from a GET response).
- **Thread children:** Footer comments can have threaded replies. Replies are retrieved via `GET /footer-comments/{id}/children`. The parent comment's `id` is the thread root.
- **Inline comment resolution filter bug:** There are known instances where resolved inline comments are returned even when `resolution-status=open` is requested (Atlassian community bug report). Validate resolution status client-side.
- **`title` field on comments:** Always empty or auto-generated; not user-meaningful. Do not surface to users.
- **No `authorId` at top level of comment:** The comment author is found in `version.authorId` (the author of version 1). The top-level `authorId` field is NOT present on comment objects (unlike pages).
- **Our stored payload:** Keys: `id`, `status`, `pageId`, `createdAt`, `version` (number + createdAt + authorId), `body.storage`. Missing: `title`, `_links`, `blogPostId`, `attachmentId`, `inlineCommentProperties`, `resolution`, full version details.

**Sources:**
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-comment/
- https://community.developer.atlassian.com/t/inline-comment-on-both-v-1-and-v-2-doesnt-provide-enough-data-to-recreate-the-inline-comment-using-post/68653

---

## spaces  —  `GET /spaces`  /  `GET /spaces/{id}`

A **Space** is the top-level organizational container in Confluence. All pages, blog posts, and attachments belong to one space. Spaces have a type (`global` for team/project spaces, `personal` for individual user spaces), a short key used in URLs, and can be archived.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric identifier of the space | No | Numeric string | Primary key; stable |
| `key` | string | Short alphanumeric key used in Confluence URLs | No | Uppercase letters and digits, e.g. `"ENG"`, `"BLOG"` | Unique per site; used in page URLs like `/wiki/spaces/ENG/...`; cannot be changed after creation |
| `name` | string | Display name of the space | No | Free text string | Can be changed |
| `type` | string | Space type | No | `"global"`, `"personal"` | `"global"` = shared team/project space; `"personal"` = user's personal space (one per user); `"archived"` is a status not a type |
| `status` | string | Lifecycle status | No | `"current"`, `"archived"` | `"archived"` spaces are read-only; pages still accessible but editing disabled |
| `authorId` | string | `accountId` of the space creator | No | Atlassian account ID | Immutable |
| `createdAt` | string | ISO 8601 timestamp of space creation | No | ISO 8601 with UTC offset | Immutable |
| `homepageId` | string | ID of the space's home page | Yes | Numeric string | The page that serves as the space's landing page; may be null for newly created spaces |
| `currentActiveAlias` | string | Alternative URL alias for the space | Yes | String | Optional vanity alias; `null` if not set |
| `description` | object | Space description in multiple formats | Yes — only when `description-format` param is specified or when fetching single space | See sub-table | Absent from list unless `description-format` param used |
| `icon` | object | Space icon image | Yes — only when `include-icon=true` | See sub-table | — |
| `labels` | object | Space labels | Yes — `GET /spaces/{id}` with `include-labels=true` | MultiEntityResult | Same Label shape as pages |
| `properties` | object | Space properties | Yes — `GET /spaces/{id}` with `include-properties=true` | MultiEntityResult | Same ContentProperty shape as pages |
| `operations` | object | Allowed operations | Yes — `GET /spaces/{id}` with `include-operations=true` | MultiEntityResult | — |
| `permissions` | object | Space permissions | Yes — `GET /spaces/{id}` with `include-permissions=true` | MultiEntityResult | Requires admin scope |
| `_links` | object | Hypermedia links | No | See sub-table | `webui`, `base` |

### spaces.description (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `plain` | object | Plain text representation of space description | Yes | Contains `value` (string) and `representation` (`"plain"`) |
| `view` | object | Rendered HTML representation of space description | Yes | Contains `value` (HTML string) and `representation` (`"view"`) |

### spaces.description.plain / spaces.description.view (object)

| Field | Type | Description | Notes |
|---|---|---|---|
| `value` | string | The description text/HTML | — |
| `representation` | string | Always `"plain"` or `"view"` respectively | Discriminator |

### spaces.icon (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `path` | string | Relative path to the icon image | No | Relative URL; prepend site base URL |
| `apiDownloadLink` | string | Full API URL to download the icon via API | No | Authenticated download URL |

### spaces._links (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `webui` | string | Relative URL to view the space in the Confluence web UI | No | — |
| `base` | string | Base URL of the Confluence site | No | — |

**Query parameters — `GET /spaces`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `ids` | array of integer | Filter to specific space IDs | Multi-value |
| `keys` | array of string | Filter to specific space keys | Multi-value; e.g. `["ENG","BLOG"]` |
| `type` | string | Filter by space type | `"global"` or `"personal"` |
| `status` | string | Filter by status | `"current"` or `"archived"` |
| `labels` | array of string | Filter to spaces with specific labels | Multi-value |
| `favorited-by` | string | Filter to spaces favorited by an `accountId` | — |
| `not-favorited-by` | string | Exclude spaces favorited by an `accountId` | — |
| `sort` | SpaceSortOrder | Sort order | Values: `name`, `-name`, `key`, `-key`, `id`, `-id` (unconfirmed exact values) |
| `description-format` | SpaceDescriptionBodyRepresentation | Include description in response | `"plain"` or `"view"` |
| `include-icon` | boolean | Include icon in response | Default false |
| `cursor` | string | Pagination cursor | — |
| `limit` | integer | Max results | Default 25, max 250 |

**Query parameters — `GET /spaces/{id}` (additional):**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `description-format` | SpaceDescriptionBodyRepresentation | Description format | `"plain"` or `"view"` |
| `include-icon` | boolean | Include icon | Default false |
| `include-operations` | boolean | Include operations | Default false |
| `include-properties` | boolean | Include properties | Default false |
| `include-permissions` | boolean | Include permissions | Default false; requires admin scope |
| `include-role-assignments` | boolean | Include role assignments | Default false |
| `include-labels` | boolean | Include labels | Default false |

**Edge cases & exceptions (spaces):**

- **`type` values:** `"global"` (most common: team, project, documentation spaces) and `"personal"` (one per Atlassian user, created automatically). Archiving changes `status` to `"archived"` — it does NOT change `type`.
- **`key` immutability:** The space key cannot be changed after creation. Hardcode the key as a stable identifier if needed.
- **`homepageId` null:** Newly created empty spaces may briefly have `null` `homepageId` before a home page is created.
- **`description` absent by default:** The `description` field is absent unless `description-format` is explicitly requested.
- **Personal space access:** Personal spaces may have restricted visibility depending on site configuration; the API may return 403 for personal spaces if the calling user lacks view permission.
- **Our stored payload:** Keys: `id`, `key`, `name`, `type`, `status`, `authorId`, `createdAt`. Missing: `homepageId`, `currentActiveAlias`, `description`, `icon`, `_links`, labels, properties, permissions.

**Source:** https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-space/

---

## attachments  —  `GET /attachments`  /  `GET /pages/{id}/attachments`  /  `GET /blogposts/{id}/attachments`  /  `GET /attachments/{id}`

An **Attachment** is a file uploaded to a page, blog post, or custom content. Attachments are versioned; uploading a new file with the same name creates a new version of the existing attachment rather than a new attachment.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique numeric identifier of the attachment | No | Numeric string | Primary key; stable |
| `status` | string | Lifecycle status | No | `"current"`, `"trashed"` | Deleting moves to trash (`"trashed"`); purging removes permanently |
| `title` | string | Filename of the attachment | No | String with extension e.g. `"report.pdf"` | Original filename at upload time |
| `createdAt` | string | ISO 8601 timestamp of the first upload (attachment creation) | No | ISO 8601 with UTC offset | Immutable; does not update on new versions |
| `pageId` | string | ID of the parent page | Conditional | Numeric string | Present when attached to a page; mutually exclusive with `blogPostId` and `customContentId` |
| `blogPostId` | string | ID of the parent blog post | Conditional | Numeric string | Present when attached to a blog post |
| `customContentId` | string | ID of the parent custom content | Conditional | Numeric string | Present when attached to custom content |
| `mediaType` | string | MIME type of the file | No | IANA MIME type string e.g. `"application/pdf"`, `"image/png"` | Determined at upload; may be `"application/octet-stream"` for unknown types |
| `mediaTypeDescription` | string | Human-readable description of the media type | Yes | String e.g. `"PDF Document"` | May be `null` for uncommon types |
| `comment` | string | User-provided comment about the attachment | Yes | Free text string | `null` if no comment was provided at upload |
| `fileId` | string | Internal media file identifier (Atlassian Media API) | No | UUID string | References the file in Atlassian's Media storage service; used to construct download/preview URLs |
| `fileSize` | integer | File size in bytes | No | Integer ≥ 0 | — |
| `webuiLink` | string | URL to view the attachment in the Confluence web UI | No | Absolute URL | Opens the attachment preview page |
| `downloadLink` | string | Direct download URL for the file | No | Relative URL path | Requires authentication; prepend base URL |
| `version` | object | Current version metadata | No | See sub-table | — |
| `labels` | object | Labels collection | Optional — `include-labels=true` | MultiEntityResult | Same Label shape as pages |
| `properties` | object | Content properties | Optional — `include-properties=true` | MultiEntityResult | Same ContentProperty shape |
| `operations` | object | Allowed operations | Optional — `include-operations=true` | MultiEntityResult | — |
| `versions` | object | Full version history | Optional — `include-versions=true` | MultiEntityResult | Each entry is a Version object |
| `collaborators` | object | Users who have uploaded versions | Optional — `include-collaborators=true` | MultiEntityResult | Contains `accountId`s of all uploaders across all versions |
| `_links` | object | Hypermedia links | No | See sub-table | — |

### attachments.version (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `number` | integer | Version number; 1 = original upload | No | Increments with each re-upload of the same filename |
| `authorId` | string | `accountId` of who uploaded this version | No | — |
| `message` | string | Upload comment for this version | Yes | `null` if none provided |
| `createdAt` | string | Timestamp of this version upload | No | ISO 8601; use as incremental cursor |
| `minorEdit` | boolean | Minor edit flag | No | Typically `false` for attachments |

### attachments._links (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `webui` | string | Relative URL to view attachment in web UI | No | — |
| `download` | string | Relative URL to download the file | No | Same as top-level `downloadLink` |
| `base` | string | Base URL of the site | No | — |

**Query parameters — `GET /attachments`:**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `mediaType` | string | Filter by MIME type | e.g. `"image/png"` |
| `filename` | string | Filter by filename | Partial match or exact (unconfirmed) |
| `status` | array of string | Filter by status | `"current"`, `"trashed"` |
| `sort` | AttachmentSortOrder | Sort order | Values: `created-date`, `-created-date`, `modified-date`, `-modified-date`, `title`, `-title` (unconfirmed exact values) |
| `cursor` | string | Pagination cursor | — |
| `limit` | integer | Max results | Default 25, max 250 |

**Query parameters — `GET /attachments/{id}` (additional):**

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `version` | integer | Specific version to return | — |
| `include-labels` | boolean | Include labels | Default false |
| `include-properties` | boolean | Include properties | Default false |
| `include-operations` | boolean | Include operations | Default false |
| `include-versions` | boolean | Include version history | Default false |
| `include-version` | boolean | Include version detail | Default false |
| `include-collaborators` | boolean | Include uploaders across versions | Default false |

**Edge cases & exceptions (attachments):**

- **Versioning on re-upload:** If a file with the same name is uploaded to the same parent content, Confluence creates a new version of the existing attachment (incrementing `version.number`) rather than a new attachment. The `id` remains the same.
- **Soft-delete via trash:** `DELETE /attachments/{id}` moves the attachment to trash (`status="trashed"`). To permanently purge, call `DELETE /attachments/{id}` again with `purge=true` on a trashed attachment. The v2 API does not expose a dedicated restore endpoint; use v1 for restore.
- **`downloadLink` authentication required:** The download URL requires a valid authentication token. Unauthenticated access returns 401. Direct linking (embedding in external tools) is not possible without re-authentication.
- **`fileId` and Atlassian Media API:** The `fileId` is a UUID that references Atlassian's Media service (separate from the Confluence API). Advanced use cases (generating thumbnails, streaming) require the Media API with a separate media token.
- **`mediaTypeDescription` nullability:** Uncommon or unrecognized MIME types may have `null` `mediaTypeDescription`. Always use `mediaType` (the MIME type) as the authoritative type.
- **`/download/attachments/` deprecation:** The legacy v1 download URL pattern (`/download/attachments/...`) was deprecated; the v2 `downloadLink` field is the replacement.
- **Attachments not in our stored stream:** The `attachments` stream is listed in the DLT ingestion research as part of the confluence integration (6 streams: pages, blog_posts, footer_comments, inline_comments, attachments, spaces) but our `integration_raw` currently has no records for the `attachments` stream (0 rows observed in the database).

**Source:** https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-attachment/

---

## users  —  `POST /users-bulk`

Confluence v2 does NOT provide a `GET /users` list endpoint. The only way to retrieve user details in bulk is via `POST /users-bulk`, which accepts a list of known `accountId`s. Users are typically discovered by collecting `authorId`, `ownerId`, and other `accountId` references from pages, blog posts, comments, and spaces, then fetching their profiles in batch.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `accountId` | string | Atlassian account ID — the unique, stable identifier for the user across all Atlassian products | No | Alphanumeric string, e.g. `"acc0"`, `"557058:abc-123"` | Primary key; immutable; used as foreign key throughout all other objects |
| `accountType` | string | Type of account | No | `"atlassian"`, `"app"`, `"customer"` | `"atlassian"` = a real human user; `"app"` = a service account / automation bot; `"customer"` = a Jira Service Management customer (rare in Confluence) |
| `accountStatus` | string | Current status of the account | No | `"active"`, `"inactive"`, `"closed"` | `"inactive"` = deactivated but data preserved; `"closed"` = account deleted |
| `displayName` | string | The name displayed to other users in the Confluence UI | No | Free text string | Can be changed by the user or admin |
| `publicName` | string | The user's public-facing username/handle | No | Free text string | May be same as or differ from `displayName`; shown in public contexts |
| `email` | string | Primary email address | Yes — permission-gated | Email format string | Only returned if the calling app has `read:confluence-user` or `read:user:confluence` scope AND the site's email visibility settings allow it; may be `null` if hidden |
| `timeZone` | string | The user's configured timezone | Yes | IANA timezone ID string e.g. `"America/New_York"` | `null` if not configured |
| `personalSpaceId` | string | ID of this user's personal space | Yes | Numeric string | `null` if the user has not created a personal space |
| `isExternalCollaborator` | boolean | Whether the user is a guest/external collaborator | No | `true` / `false` | External collaborators have restricted permissions and may not see all spaces |
| `profilePicture` | object | The user's avatar/profile image | No | See sub-table | — |

### users.profilePicture (object)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `path` | string | Relative URL path to the profile picture | No | Prepend site base URL to access |
| `isDefault` | boolean | Whether the user is using the default Confluence avatar (not a custom image) | No | `true` = system-assigned avatar; `false` = user-uploaded custom photo |

**Request body — `POST /users-bulk`:**

| Field | Type | Description | Notes |
|---|---|---|---|
| `accountIds` | array of string | List of `accountId`s to look up | Required; recommended max batch size not documented; typically safe to 100 at a time |

**Response:** `MultiEntityResult<User>` with `results` array of User objects.

**Other user-adjacent endpoints:**

| Endpoint | Method | Description |
|---|---|---|
| `POST /user/access/check-access-by-email` | POST | Check which email addresses have site access. Returns list of emails WITHOUT access. Experimental. |
| `POST /user/access/invite-by-email` | POST | Invite users by email. Asynchronous, experimental. |

**Edge cases & exceptions (users):**

- **No list endpoint:** There is no `GET /users` or equivalent. Users must be discovered by collecting `authorId`/`ownerId`/`accountId` references from other objects. Our ingestion uses a custom harvest approach (POST `/users-bulk` after collecting known accountIds).
- **Email visibility is permission-gated AND site-setting-gated:** Even with the correct OAuth scope, an admin may configure the site to hide email addresses. Treat `email` as nullable always.
- **`accountStatus` = "inactive":** Deactivated users still appear in existing content (their `authorId` remains). Expect to encounter inactive users when fetching authors of historical pages.
- **`accountType` = "app":** Automation bots and integrations (e.g. Jira automation, third-party apps) show up as authors/commenters with `accountType = "app"`. Their `displayName` is the app name. No email.
- **`accountId` format:** Modern Atlassian account IDs use the format `"557058:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"` (an Atlassian ID prefix colon UUID). Legacy numeric IDs exist in older data. Our stored payloads use short mock IDs like `"acc0"` — real IDs are longer.
- **`personalSpaceId` null:** Users who have never visited Confluence may not have a personal space. Many service accounts lack a personal space.
- **Scope required:** `read:user:confluence` (granular) or `read:confluence-user` (classic) for retrieving user profiles; identity fields (email) require additional visibility permissions.
- **Our stored payload:** Keys: `accountId`, `accountType`, `displayName`, `publicName`, `email`. Missing: `accountStatus`, `timeZone`, `personalSpaceId`, `isExternalCollaborator`, `profilePicture`.

**Source:** https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-user/

---

## Cross-object relationships & identifiers

| Relationship | How linked | Stability |
|---|---|---|
| Page → Space | `pages.spaceId` = `spaces.id` | Stable; pages cannot be moved across spaces via v2 API |
| Page → Parent Page | `pages.parentId` = `pages.id` | Stable but can dangle (parent deleted) |
| Blog Post → Space | `blog_posts.spaceId` = `spaces.id` | Stable |
| Comment → Page | `comments.pageId` = `pages.id` | Stable |
| Comment → Blog Post | `comments.blogPostId` = `blog_posts.id` | Stable |
| Attachment → Page | `attachments.pageId` = `pages.id` | Stable |
| Attachment → Blog Post | `attachments.blogPostId` = `blog_posts.id` | Stable |
| Page Author → User | `pages.authorId` = `users.accountId` | Stable; `accountId` is immutable |
| Page Owner → User | `pages.ownerId` = `users.accountId` | Can change on ownership transfer |
| Version Author → User | `*.version.authorId` = `users.accountId` | Stable |
| Space Author → User | `spaces.authorId` = `users.accountId` | Stable |

**Stable identifiers:** `id` (pages, blog_posts, comments, attachments, spaces — all numeric strings), `accountId` (users), `key` (spaces — alphanumeric, immutable after creation).

**Mutable identifiers:** `spaces.name` (can change), `pages.title` (can change), `users.displayName` (can change), `users.email` (can change).

**Cross-stream linkage for the KG:** The most reliable cross-integration join keys are `spaces.key` (referenced in page URLs and by humans in conversation) and `users.accountId` (appears in every content object as `authorId`, `ownerId`, `version.authorId`).

---

## Integration-wide exceptions, gotchas & dynamic fields

1. **Client-side-only incremental cursor:** None of the Confluence v2 endpoints support a server-side date filter (no `updated_since`, `since`, or `modified_after` query parameter). Every sync must fetch all pages and drop already-seen rows by comparing `version.createdAt` client-side. This is expensive at scale — Confluence sites with tens of thousands of pages require full scans every run.

2. **Enum casing — historical bug:** Before April 2023, the API returned enum values in UPPERCASE (`"CURRENT"`, `"STORAGE"`, `"GLOBAL"`). The bug was fixed and all enums are now lowercase. Any pipeline that has cached old payloads may have UPPERCASE values; normalize on ingest.

3. **Body representation not returned by default:** Neither pages nor blog posts return body content unless `body-format` is explicitly specified. Always include `body-format=storage` in ingestion requests.

4. **Sort order parameter values (unconfirmed exact strings):** The OpenAPI spec references enum types `PageSortOrder`, `BlogPostSortOrder`, `AttachmentSortOrder`, `SpaceSortOrder`, `CommentSortOrder` but the exhaustive value lists are not publicly enumerated in human-readable documentation. Based on community usage and patterns observed, the values follow the convention `<field>` for ascending and `-<field>` for descending (e.g. `created-date`, `-created-date`, `modified-date`, `-modified-date`, `title`, `-title`). Treat as unconfirmed until verified against the OpenAPI spec JSON file.

5. **`inline_comments` stream missing from our stored data:** The DLT ingestion research lists `inline_comments` as a Confluence stream but it is not present in the current `integration_raw` data (only `pages`, `comments`, `blog_posts`, `spaces`, `users` are stored). The `comments` stream appears to model only footer comments.

6. **`users` stream has no native list endpoint:** The `POST /users-bulk` endpoint requires knowing accountIds in advance. The ingestion pipeline must collect them from other streams first, then batch-lookup. This makes `users` a dependent stream that must run after pages/blog_posts/comments/spaces.

7. **Space `key` vs `id`:** The space `key` (e.g. `"ENG"`) is the human-visible identifier used in URLs and CQL queries. The numeric `id` is the stable internal key. Both are stable, but the `key` is the one users and other tools refer to in conversation and links.

8. **Content properties are app-namespaced and dynamic:** `ContentProperty.key` values are app-defined (e.g. `"com.myapp.setting"`). There is no fixed schema for property values — `value` can be any JSON. Treat as a dynamic key-value bag.

9. **Label prefix enum:** The `prefix` field on Label objects has semi-documented values: `"global"` (user-applied), `"my"` (personal/private), `"system"` (Confluence-internal), `"team"`. Custom app labels use `"global"`.

10. **Rate limits — points-based (since March 2026):** Each read of a page/space/attachment costs 1 point; user reads cost 2 points. A 65,000-point/hour shared quota at Tier 1. For a Confluence site with 5,000 pages, a full scan (pages + versions + body + labels) could easily cost 25,000–40,000 points. Plan pagination and caching accordingly.

11. **Data Security Policy (DSP):** Atlassian's DSP may block access to content classified at certain sensitivity levels. The API returns 403 for DSP-blocked content rather than omitting it silently. Handle 403s per-record rather than aborting the sync.

12. **Archived spaces:** Pages in archived spaces are still accessible via the API. `GET /spaces` with `status=archived` returns them. `GET /pages` does not filter by space status by default — pages from archived spaces appear in the page list.

13. **Confluence Storage Format vs ADF:** The internal storage format is Confluence Storage Format (XHTML-like XML with `<ac:...>` and `<ri:...>` tags). ADF (Atlassian Document Format) is the newer JSON format. For text extraction and NER (Lane T), prefer `storage` format since it is always available; ADF is more structured but requires a JSON parser. The `view` representation is pre-rendered HTML suitable for display but not for NLP.

14. **`v2` vs `v1` feature gap:** Several capabilities exist only in the legacy v1 API: content search via CQL (`/rest/api/content/search`), restore from trash, watching/notification management, page restrictions, macro metadata. The v2 API is the recommended path for new integrations but is not yet feature-complete relative to v1.

---

## Sources

- https://developer.atlassian.com/cloud/confluence/rest/v2/ — Confluence Cloud REST API v2 overview
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/ — Page endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-blog-post/ — Blog Post endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-comment/ — Comment endpoints (footer + inline)
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-space/ — Space endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-attachment/ — Attachment endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-user/ — User endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-version/ — Version endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-label/ — Label endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-properties/ — Content Property endpoints
- https://developer.atlassian.com/cloud/confluence/rest/v2/intro/ — API intro (pagination, auth)
- https://developer.atlassian.com/cloud/confluence/rate-limiting/ — Rate limit documentation
- https://developer.atlassian.com/cloud/confluence/scopes-for-oauth-2-3LO-and-forge-apps/ — OAuth scopes
- https://community.developer.atlassian.com/t/confluence-v2-api-returns-enum-values-in-upper-case-instead-of-lower-case-like-specified-in-the-documentation/67177 — Enum casing bug (resolved)
- https://community.developer.atlassian.com/t/new-optional-include-field-parameters-in-the-confluence-cloud-v2-rest-apis/77350 — include-* parameters announcement
- https://community.developer.atlassian.com/t/inline-comment-on-both-v-1-and-v-2-doesnt-provide-enough-data-to-recreate-the-inline-comment-using-post/68653 — Inline comment GET data gap
- https://community.developer.atlassian.com/t/resolved-inline-comments-being-returned-by-api-when-parameter-resolution_status-open-is-requested/88676 — Inline comment resolution filter bug
