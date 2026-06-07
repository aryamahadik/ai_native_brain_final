# Notion — API Data Schema

> Notion is an all-in-one workspace tool combining notes, wikis, databases, and project tracking. The API base URL is `https://api.notion.com` (HTTPS mandatory). The current API version is `2026-03-11`, passed via the required `Notion-Version` header on every request; earlier pinned versions (`2022-06-28`, `2021-08-16`) are accepted for backward compatibility but expose fewer fields. Authentication uses OAuth 2.0 bearer tokens (installation access tokens, OAuth access tokens for public integrations, or personal access tokens). Rate limit: an average of **3 requests per second** per connection with some burst allowance; `429 rate_limited` responses include a `Retry-After` header. The core object model: a **Workspace** contains **Pages** and **Databases**. A **Database** (as of 2025-09-03 refactored into a parent container) holds one or more **Data Sources** (the tables), each with a typed **Properties** schema. Pages live inside a database (as rows), inside another page, or at the workspace root. **Blocks** are the content units that make up page bodies — every page body is a tree of blocks fetched separately. **Users** are workspace members (persons or bots). **Comments** are threaded discussion objects attached to pages or blocks. All objects are identified by UUIDv4 strings. Our stored payloads are a **subset** of the full API response (our seed data strips `created_by`, `last_edited_by`, some icon/cover detail, and full property values to simplified shapes).

---

## databases  —  `GET https://api.notion.com/v1/databases/{database_id}`

A Database is the container object that organizes pages/rows. As of API version 2025-09-03, Notion introduced the **Data Source** sub-object; the database now acts as a parent shell, and the properties schema moved to data sources. Databases are discovered via `POST /v1/search` (filter `value: "data_source"`) since the `GET /v1/databases` list endpoint is **deprecated** as of version 2025-09-03. Each database can contain multiple data sources (tables); older databases have one data source.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `object` | string | Identifies the object type | No | always `"database"` | Constant; present on every response |
| `id` | string | Unique database identifier | No | UUIDv4, hyphenated | Primary key; stable across mutations |
| `created_time` | string | ISO 8601 timestamp when the database was created | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | UTC with offset |
| `created_by` | object | Partial User object of the creator | No | see Partial User below | Contains `object: "user"` and `id` only |
| `last_edited_time` | string | ISO 8601 timestamp of most recent modification | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | Use as incremental cursor; our stored payload uses this as cursor field |
| `last_edited_by` | object | Partial User object of last editor | No | see Partial User below | Contains `object: "user"` and `id` only |
| `title` | array | Rich text array representing the database name as displayed in Notion | Yes (can be empty array) | array of rich text objects | Max 100 items; see Rich Text sub-table |
| `description` | array | Rich text array describing the database | Yes (can be empty array) | array of rich text objects | Max 100 items |
| `icon` | object or null | Icon displayed on the database | Yes | emoji, icon, custom_emoji, external, file, or null | See Icon / Emoji Object sub-table |
| `cover` | object or null | Cover image displayed on the database | Yes | File object (external or file) or null | See File Object sub-table |
| `properties` | object | **Deprecated** at DB level since 2025-09-03; now lives on data_sources. Older API versions return the property schema map here | Conditional | keys = property names; values = property schema objects | See Properties Schema sub-table; only returned if using API version ≤ 2025-09-03 |
| `data_sources` | array | Array of data source references (id + name) for the database | No | array of `{id: UUID, name: string}` | Use `GET /v1/data-sources/{id}` for full schema; max 100 items |
| `parent` | object | The parent that contains this database | No | see Parent Object sub-table | Type can be: page_id, block_id, workspace, agent_id |
| `url` | string | Notion internal URL for this database | No | `https://notion.so/...` | Stable link; use for deep-linking |
| `public_url` | string or null | Public URL if the database is published to the web | Yes | `https://...` or null | null if not published |
| `archived` | boolean | **Deprecated** alias for `in_trash` | No | `true` / `false` | Kept for backward compat; prefer `in_trash` |
| `in_trash` | boolean | Whether the database has been moved to trash | No | `true` / `false` | Soft-delete flag |
| `is_inline` | boolean | True if the database appears as an inline block on a page; false if it is a full child-page database | No | `true` / `false` | Affects how content is structured |
| `is_locked` | boolean | Whether editing is locked in the Notion UI | No | `true` / `false` | Does not affect API reads |

### databases.data_sources[] (array item)
Each element is a lightweight reference; retrieve full data source via dedicated endpoint.

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | string | Data source UUIDv4 | No | Use to call `GET /v1/data-sources/{id}` |
| `name` | string | Display name of the data source / table | No | May differ from database title |

### databases.title[] / databases.description[] (rich text objects — see Rich Text section below)

### databases.properties (schema map, pre-2025-09-03)
Keys are property names (strings), values are property schema objects. Each schema object has:

| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `id` | string | Property's stable internal ID | No | Opaque string, not a UUID |
| `name` | string | Property display name | No | May be user-changed; `id` is stable |
| `description` | string | Optional description shown in Notion | Yes | Empty string if unset |
| `type` | string | Property type enum | No | See property types below |
| `{type}` | object | Type-specific configuration object | No | Key matches `type` value; see per-type configs |

**Property type configuration objects:**

| Type | Config fields inside `{type}` object |
|---|---|
| `title` | empty object `{}` — exactly one per database |
| `rich_text` | empty object `{}` |
| `number` | `format` (string enum): `number`, `number_with_commas`, `percent`, `dollar`, `canadian_dollar`, `singapore_dollar`, `euro`, `pound`, `yen`, `ruble`, `rupee`, `won`, `yuan`, `real`, `lira`, `rupiah`, `franc`, `hong_kong_dollar`, `new_zealand_dollar`, `krona`, `norwegian_krone`, `mexican_peso`, `rand`, `new_taiwan_dollar`, `danish_krone`, `zloty`, `baht`, `forint`, `koruna`, `shekel`, `chilean_peso`, `philippine_peso`, `dirham`, `colombian_peso`, `riyal`, `ringgit`, `leu`, `argentine_peso`, `uruguayan_peso`, `peruvian_sol` |
| `select` | `options`: array of `{id, name, color}` objects; `color` enum: default, gray, brown, orange, yellow, green, blue, purple, pink, red |
| `multi_select` | `options`: array of `{id, name, color}` objects; same color enum as select |
| `status` | `options`: array of `{id, name, color}`; `groups`: array of `{id, name, color, option_ids[]}` |
| `date` | empty object `{}` |
| `people` | empty object `{}` |
| `files` | empty object `{}` |
| `checkbox` | empty object `{}` |
| `url` | empty object `{}` |
| `email` | empty object `{}` |
| `phone_number` | empty object `{}` |
| `formula` | `expression`: string (the formula expression) |
| `relation` | `data_source_id`: UUID of the related database/data source; `dual_property`: object with `synced_property_name` and `synced_property_id` if it's a two-way relation, or `single_property: {}` if one-way |
| `rollup` | `function`: string enum (count, count_values, unique, empty, not_empty, percent_empty, percent_not_empty, sum, average, median, min, max, range, show_original, show_unique, date_range); `relation_property_id`: string; `relation_property_name`: string; `rollup_property_id`: string; `rollup_property_name`: string |
| `created_time` | empty object `{}` (read-only) |
| `created_by` | empty object `{}` (read-only) |
| `last_edited_time` | empty object `{}` (read-only) |
| `last_edited_by` | empty object `{}` (read-only) |
| `unique_id` | `prefix`: string or null (optional prefix shown before the number) |
| `place` | empty object `{}` — not fully supported via API |

**Edge cases & exceptions (databases object):**
- `GET /v1/databases` (list all) is **deprecated** as of API version 2025-09-03; the replacement is `POST /v1/search` with `filter: {value: "data_source", property: "object"}`.
- The `properties` schema field migrated from the database level to the **data_source** level as of 2025-09-03. Calling with version `2026-03-11` returns `properties: {}` at the database level and `data_sources[]` instead.
- `archived` is a deprecated alias; always check `in_trash` for current trash status.
- `is_locked` does not block API reads or writes, only Notion UI editing.
- A database can have at most **500 properties** (Notion-recommended max) and the schema size should not exceed 50 KB.
- Our stored payloads omit `created_by`, `last_edited_by`, `icon`, `cover`, `description`, `data_sources` (full detail), and have simplified `properties` containing only `type` (not full schema configs). This is a subset of the full API response.
- `public_url` is only non-null if the page/database has been shared publicly via "Share to web."

**Source:** https://developers.notion.com/reference/retrieve-a-database | https://developers.notion.com/reference/database

---

## pages  —  `GET https://api.notion.com/v1/pages/{page_id}`

A Page is a row inside a database (if it has a database parent) or a standalone document (if it has a page or workspace parent). Pages are discovered via `POST /v1/search`. Page **content** (the body text) is NOT in this object — it is a tree of Block objects fetched via `GET /v1/blocks/{page_id}/children`. The `properties` object holds the row's column values and its shape is entirely determined by the parent database's schema.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `object` | string | Identifies object type | No | always `"page"` | Constant |
| `id` | string | Unique page identifier | No | UUIDv4, hyphenated | Primary key; stable. Note: Notion URLs use a de-hyphenated hex form |
| `created_time` | string | ISO 8601 timestamp of page creation | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | UTC |
| `created_by` | object | Partial User who created this page | No | `{object: "user", id: UUID}` | Only id + object type |
| `last_edited_time` | string | ISO 8601 timestamp of last edit | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | **Incremental cursor field** for our sync (client-side only — no server-side date filter on search) |
| `last_edited_by` | object | Partial User who last edited | No | `{object: "user", id: UUID}` | Only id + object type |
| `archived` | boolean | Deprecated alias for `in_trash` | No | `true` / `false` | Backward compat; prefer `in_trash` |
| `in_trash` | boolean | Whether the page is in the trash | No | `true` / `false` | Soft-delete flag; trashed pages still returned by search until permanently deleted |
| `is_archived` | boolean | Whether the page is archived (Notion's "archive" feature, distinct from trash) | No | `true` / `false` | Distinct from `in_trash`; appears in search results from `POST /v1/search` |
| `is_locked` | boolean | Whether editing is locked in Notion UI | No | `true` / `false` | Read-only flag; doesn't block API |
| `icon` | object or null | Page icon | Yes | emoji, icon, custom_emoji, external, file, or null | See Icon / Emoji Object sub-table |
| `cover` | object or null | Page cover image | Yes | File object (external or file_upload) or null | External: `{type: "external", external: {url: string}}`; Notion-hosted: `{type: "file", file: {url, expiry_time}}` |
| `parent` | object | The container this page belongs to | No | see Parent Object sub-table | Type: `database_id`, `data_source_id`, `page_id`, `workspace`, `block_id`, or `agent_id` |
| `properties` | object | Map of property name → property value object | No (but values vary by parent) | keys = column names; values = property value objects | If parent is page or workspace: only `title` key is valid. If parent is database/data source: keys match the database schema |
| `url` | string | Notion internal URL for this page | No | `https://notion.so/<hex-id>` | The URL id is the page id without hyphens |
| `public_url` | string or null | Public URL if published to web | Yes | `https://...` or null | null unless "Share to web" enabled |

### pages.parent (object)
See the **Parent Object** section below for full field listing.

### pages.properties (object — property value map)
Keys are property names. Each value is a **property value object** with these common fields plus type-specific fields:

| Field | Type | Description | Always Present | Notes |
|---|---|---|---|---|
| `id` | string | Stable internal property ID | Yes | Opaque string; use for `filter_properties` param |
| `type` | string | Property type enum | Yes | Matches database schema type |
| `{type}` | mixed | Type-specific value payload | Yes | Key equals the `type` value |

**Per-type value payloads:**

| Type | Value payload shape |
|---|---|
| `title` | `title`: array of rich text objects |
| `rich_text` | `rich_text`: array of rich text objects |
| `number` | `number`: float or null |
| `select` | `select`: `{id, name, color}` or null |
| `multi_select` | `multi_select`: array of `{id, name, color}` |
| `status` | `status`: `{id, name, color}` or null |
| `date` | `date`: `{start: ISO8601, end: ISO8601 or null, time_zone: IANA tz or null}` or null |
| `people` | `people`: array of User objects (full) |
| `files` | `files`: array of `{name: string, type: "file"|"external"|"file_upload", file?: {url, expiry_time}, external?: {url}}` |
| `checkbox` | `checkbox`: boolean |
| `url` | `url`: string or null |
| `email` | `email`: string or null |
| `phone_number` | `phone_number`: string or null |
| `formula` | `formula`: `{type: "boolean"|"date"|"number"|"string", boolean?: bool, date?: date_obj, number?: float, string?: string}` |
| `relation` | `relation`: array of `{id: UUID}` page refs; `has_more`: boolean (true if >25 relations) |
| `rollup` | `rollup`: `{type: "array"|"date"|"incomplete"|"number"|"unsupported", array?: [], date?: date_obj, number?: float, function: string}` |
| `created_time` | `created_time`: ISO 8601 string (read-only) |
| `created_by` | `created_by`: User object (read-only) |
| `last_edited_time` | `last_edited_time`: ISO 8601 string (read-only) |
| `last_edited_by` | `last_edited_by`: User object (read-only) |
| `unique_id` | `unique_id`: `{number: integer, prefix: string or null}` (read-only, auto-incremented) |
| `verification` | `verification`: `{state: "verified"|"unverified"|"expired", verified_by: User or null, date: {start: ISO8601, end: ISO8601 or null} or null}` |

### pages.icon (see Icon / Emoji Object sub-table below)
### pages.cover (see File Object sub-table below)

**Edge cases & exceptions (pages object):**
- `POST /v1/search` is the discovery mechanism; it has **no server-side time filter** — every run fetches all matching pages and the `last_edited_time` cursor is applied client-side. This makes incremental sync O(all pages) per run.
- Properties exceeding **25 references** (people, relation, rich_text, title arrays longer than 25) will be **truncated** in the page retrieve response; use `GET /v1/pages/{page_id}/properties/{property_id}` to paginate the full value.
- `filter_properties` query param (array of up to 100 property IDs) can limit which properties are returned for large schemas.
- Tokens only see content **explicitly shared** with the integration. Unshared pages return 404 even if they exist.
- The `url` field uses the page ID with hyphens removed (e.g. `aea013c0-8532-4fd0-99f2-798edb2d9f95` → `aea013c08532...`).
- Our stored payloads include: `id`, `created_time`, `last_edited_time`, `archived`, `parent` (with `type` and `database_id`), `properties` (simplified — only `Status.select.name` and `title.title[].plain_text`), `url`, `object`. Missing from stored data: `created_by`, `last_edited_by`, `icon`, `cover`, `in_trash`, `is_archived`, `is_locked`, `public_url`, full rich text annotation objects on property values.
- `is_archived` and `in_trash` are distinct: archived pages are hidden from navigation but retrievable; trashed pages are pending deletion.
- Page ID is stable; the page `key` in Notion UI (if shown) can be a human-readable alias but is not the API `id`.
- `public_url` is null unless the workspace plan and the specific page's sharing settings allow public access.

**Source:** https://developers.notion.com/reference/page | https://developers.notion.com/reference/retrieve-a-page | https://developers.notion.com/reference/property-value-object

---

## blocks  —  `GET https://api.notion.com/v1/blocks/{block_id}/children`

Blocks are the fundamental content units in Notion. Every page's body is a tree of blocks. A block can contain child blocks (making it a branch node). Blocks are retrieved recursively — each `has_children: true` block requires a separate `GET /v1/blocks/{block_id}/children` call. The page itself acts as a block for the purposes of the children endpoint. Blocks are identified by `block_id` = UUID.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `object` | string | Identifies object type | No | always `"block"` | Constant |
| `id` | string | Unique block identifier | No | UUIDv4, hyphenated | Primary key; stable |
| `parent` | object | The parent container of this block | No | see Parent Object sub-table | Type: `page_id`, `block_id`, `database_id`, `workspace` |
| `type` | string | The block's content type | No | see Block Type Enum below | Determines which type-specific field is present |
| `created_time` | string | ISO 8601 timestamp of block creation | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | UTC |
| `created_by` | object | Partial User who created the block | No | `{object: "user", id: UUID}` | Partial — id only |
| `last_edited_time` | string | ISO 8601 timestamp of last edit | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | Use as cursor for block-level change tracking |
| `last_edited_by` | object | Partial User who last edited | No | `{object: "user", id: UUID}` | Partial — id only |
| `archived` | boolean | Deprecated alias for `in_trash` | No | `true` / `false` | |
| `in_trash` | boolean | Whether the block is in trash | No | `true` / `false` | Soft-delete |
| `has_children` | boolean | Whether this block has child blocks | No | `true` / `false` | If true, must recursively fetch via children endpoint |
| `{type}` | object | Type-specific content object; key name equals `type` value | No | see per-type tables below | e.g. if `type = "paragraph"`, field `paragraph` holds content |

### blocks.{type} — Block type content objects

Each block type's content object is documented below. The key name in the response matches the `type` enum value.

#### paragraph
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Array of rich text objects forming paragraph content | No (can be empty) |
| `color` | string | Text/background color | No | `default` if unset |
| `icon` | object or null | Icon (only present when paragraph is a tab child) | Yes |
| `children` | array | Nested child blocks (only when expanded) | Not in API response — fetch via children endpoint |

#### heading_1 / heading_2 / heading_3 / heading_4
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Heading content | No |
| `color` | string | Color enum | No |
| `is_toggleable` | boolean | Whether the heading acts as a toggle (can have children) | No |

#### bulleted_list_item
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | List item text | No |
| `color` | string | Color enum | No |
| `children` | array | Child blocks (fetched via children endpoint) | Yes |

#### numbered_list_item
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | List item text | No |
| `color` | string | Color enum | No |
| `list_start_index` | integer | Starting number for the list (optional) | Yes |
| `list_format` | string | `"numbers"`, `"letters"`, or `"roman"` | Yes |
| `children` | array | Child blocks | Yes |

#### to_do
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | To-do item text | No |
| `checked` | boolean | Whether the checkbox is checked | No |
| `color` | string | Color enum | No |
| `children` | array | Child blocks | Yes |

#### toggle
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Toggle label text | No |
| `color` | string | Color enum | No |
| `children` | array | Child blocks (the collapsed content) | Yes |

#### code
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Code content | No |
| `caption` | array | Rich text caption below the block | No (can be empty) |
| `language` | string | Programming language | No | Enum: `abap`, `arduino`, `bash`, `basic`, `c`, `clojure`, `coffeescript`, `c++`, `c#`, `css`, `dart`, `diff`, `docker`, `elixir`, `elm`, `erlang`, `flow`, `fortran`, `f#`, `gherkin`, `glsl`, `go`, `graphql`, `groovy`, `haskell`, `html`, `java`, `javascript`, `json`, `julia`, `kotlin`, `latex`, `less`, `lisp`, `livescript`, `lua`, `makefile`, `markdown`, `markup`, `matlab`, `mermaid`, `nix`, `objective-c`, `ocaml`, `pascal`, `perl`, `php`, `plain text`, `powershell`, `prolog`, `protobuf`, `python`, `r`, `reason`, `ruby`, `rust`, `sass`, `scala`, `scheme`, `scss`, `shell`, `sql`, `swift`, `typescript`, `vb.net`, `verilog`, `vhdl`, `visual basic`, `webassembly`, `xml`, `yaml`, `java/c/c++/c#` |

#### quote
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Block quote content | No |
| `color` | string | Color enum | No |
| `children` | array | Child blocks | Yes |

#### callout
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Callout text | No |
| `icon` | object | Emoji or external icon | No |
| `color` | string | Background color | No |
| `children` | array | Child blocks | Yes |

#### divider
Empty object `{}`. No content fields.

#### table_of_contents
| Field | Type | Description | Nullable |
|---|---|---|---|
| `color` | string | Color enum | No |

#### breadcrumb
Empty object `{}`. No content fields.

#### table
| Field | Type | Description | Nullable |
|---|---|---|---|
| `table_width` | integer | Number of columns; only settable at creation, immutable afterwards | No |
| `has_column_header` | boolean | Whether the first row is a header | No |
| `has_row_header` | boolean | Whether the first column is a header | No |
| `children` | array | `table_row` blocks (fetched via children endpoint) | — |

#### table_row
| Field | Type | Description | Nullable |
|---|---|---|---|
| `cells` | array | Array of rich text arrays, one per column | No |

#### column_list
Empty object `{}`. Children are `column` blocks (fetched via children endpoint).

#### column
| Field | Type | Description | Nullable |
|---|---|---|---|
| `width_ratio` | number | Fractional width (0–1) | No |
| `children` | array | Content blocks in this column | — |

#### image
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | `"external"` or `"file_upload"` | No |
| `external` | object | `{url: string}` for externally hosted images | Conditional |
| `file` | object | `{url: string, expiry_time: ISO8601}` for Notion-hosted (expires in 1 hour) | Conditional |
| `caption` | array | Rich text caption | No (can be empty) |

Supported formats: `.bmp`, `.gif`, `.heic`, `.jpeg`, `.jpg`, `.png`, `.svg`, `.tif`, `.tiff`

#### video
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | `"external"` | No |
| `external` | object | `{url: string}` | No |
| `caption` | array | Rich text caption | No |

Supported formats: `.mp4`, `.webm`, `.ogg`

#### audio
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | `"external"` or `"file_upload"` | No |
| `external` | object | `{url: string}` | Conditional |

#### file
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | `"file"`, `"external"`, or `"file_upload"` | No |
| `file` | object | Notion-hosted: `{url, expiry_time}` | Conditional |
| `external` | object | External: `{url}` | Conditional |
| `file_upload` | object | API-uploaded file reference | Conditional |
| `caption` | array | Rich text caption | No |
| `name` | string | File display name | No |

#### pdf
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | `"file"`, `"external"`, or `"file_upload"` | No |
| `file` | object | `{url, expiry_time}` | Conditional |
| `external` | object | `{url}` | Conditional |
| `caption` | array | Rich text caption | No |

Only `.pdf` files supported.

#### bookmark
| Field | Type | Description | Nullable |
|---|---|---|---|
| `url` | string | The bookmarked URL | No |
| `caption` | array | Rich text caption | No |

#### embed
| Field | Type | Description | Nullable |
|---|---|---|---|
| `url` | string | The embedded URL | No |

#### link_preview
| Field | Type | Description | Nullable |
|---|---|---|---|
| `url` | string | URL being previewed | No |

Read-only block; cannot be created via API.

#### equation
| Field | Type | Description | Nullable |
|---|---|---|---|
| `expression` | string | KaTeX expression string | No |

Max expression length: 1000 characters.

#### child_page
| Field | Type | Description | Nullable |
|---|---|---|---|
| `title` | string | Title of the child page | No |

Reference to an inline child page. Full page data requires separate `GET /v1/pages/{page_id}`.

#### child_database
| Field | Type | Description | Nullable |
|---|---|---|---|
| `title` | string | Title of the child database | No |

Reference to an inline child database.

#### synced_block
| Field | Type | Description | Nullable |
|---|---|---|---|
| `synced_from` | object or null | `null` for original; `{type: "block_id", block_id: UUID}` for duplicate copies | Yes |
| `children` | array | Child blocks (original only; fetched via children endpoint) | — |

Synced blocks cannot be updated via API.

#### template
| Field | Type | Description | Nullable |
|---|---|---|---|
| `rich_text` | array | Template button label | No |
| `children` | array | Template content blocks | — |

**Deprecated:** creation of template blocks deprecated as of 2023-03-27.

#### meeting_notes
| Field | Type | Description | Nullable |
|---|---|---|---|
| `title` | array | Rich text title | No |
| `status` | string | Enum: `transcription_not_started`, `paused`, `in_progress`, `summary_in_progress`, `notes_ready` | No |
| `children` | object | `{summary_block_id, notes_block_id, transcript_block_id}` | No |
| `calendar_event` | object | `{start_time: ISO8601, end_time: ISO8601, attendees: []}` | Yes |
| `recording` | object | `{start_time: ISO8601, end_time: ISO8601}` | Yes |

Read-only block. Previously named `transcription`.

#### unsupported
| Field | Type | Description | Nullable |
|---|---|---|---|
| `block_type` | string | The underlying Notion block type that is not yet API-accessible (e.g. `"form"`, `"button"`, `"ai_block"`) | No |

**Block Type Enum** (all values for `type` field):
`paragraph`, `heading_1`, `heading_2`, `heading_3`, `heading_4`, `bulleted_list_item`, `numbered_list_item`, `to_do`, `toggle`, `code`, `quote`, `callout`, `divider`, `table_of_contents`, `breadcrumb`, `table`, `table_row`, `column_list`, `column`, `image`, `video`, `audio`, `file`, `pdf`, `bookmark`, `embed`, `link_preview`, `equation`, `child_page`, `child_database`, `synced_block`, `template`, `tab`, `meeting_notes`, `unsupported`

**Color Enum** (used in `color` fields across multiple block types):
`default`, `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `red`, `gray_background`, `brown_background`, `orange_background`, `yellow_background`, `green_background`, `blue_background`, `purple_background`, `pink_background`, `red_background`

**Edge cases & exceptions (blocks object):**
- Blocks require **recursive traversal**: every block with `has_children: true` must be fetched via `GET /v1/blocks/{block_id}/children`. There is no single API call to get a full page tree. Our sync stores individual blocks as flat rows, losing tree structure in `integration_raw`.
- Notion-hosted **file and image URLs expire after 1 hour** (`expiry_time` field). S3 presigned URLs must be re-fetched after expiry.
- The `children` key on block type content objects is NOT returned in the list response — it is populated only when explicitly fetching children. The response for `has_children: true` blocks shows the parent block, not its children inline.
- `template` block type is deprecated (March 27, 2023) — blocks of this type may exist but cannot be created.
- `meeting_notes` replaces the old `transcription` type as of API version 2026-03-11.
- `link_preview` blocks are **read-only** and cannot be created via API.
- `synced_block` duplicates cannot be updated; writes are rejected.
- `unsupported` blocks exist when Notion has a block type not yet exposed in the API (forms, AI blocks, buttons). They carry only a `block_type` hint string, no content.
- `tab` blocks have empty content objects; their metadata (label, icon) is stored on their `paragraph` children.
- `column_list` always contains `column` children; `column` blocks contain actual content blocks.
- Our stored payloads show only `paragraph`-type blocks. The full API returns all 30+ block types. Stored fields: `id`, `created_time`, `last_edited_time`, `archived`, `has_children`, `type`, `paragraph.rich_text[].plain_text`, `object`. Missing: `parent`, `created_by`, `last_edited_by`, `in_trash`, all non-paragraph type blocks, full rich text annotation objects.
- The list endpoint (`GET /v1/blocks/{block_id}/children`) is paginated at 100 items per request; `has_more: true` requires following `next_cursor`.

**Source:** https://developers.notion.com/reference/block | https://developers.notion.com/reference/get-block-children

---

## users  —  `GET https://api.notion.com/v1/users` / `GET https://api.notion.com/v1/users/{user_id}`

A User represents a workspace member — either a human `person` or an API integration `bot`. Users are returned in full or as `Partial User` objects (id only) embedded in other objects. The list endpoint (`GET /v1/users`) returns all users who have been added to the workspace. Bots represent integration connections.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `object` | string | Identifies object type | No | always `"user"` | Constant |
| `id` | string | Unique user identifier | No | UUIDv4, hyphenated | Primary key; stable across workspace changes |
| `type` | string | Discriminates between person and bot | Yes (optional per API spec) | `"person"` or `"bot"` | Not present in Partial User objects |
| `name` | string | User's display name as shown in Notion | Yes (optional per API spec) | free string | Not present in Partial User objects |
| `avatar_url` | string or null | URL of the user's chosen avatar image | Yes | `https://...` URL or null | Not present in Partial User objects; null if no avatar |
| `person` | object | Present only when `type = "person"` | Conditional | see sub-table below | Absent on bot users |
| `bot` | object | Present only when `type = "bot"` | Conditional | see sub-table below | Absent on person users |

### users.person (object — present when type = "person")
| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `email` | string | Email address of the person | Yes | Only present if the OAuth connection has **user capabilities** (email access). Missing if integration lacks this permission — returns empty `person: {}` instead |

### users.bot (object — present when type = "bot")
| Field | Type | Description | Nullable | Notes |
|---|---|---|---|---|
| `owner` | object | Information about the bot's owner | No | Contains `type` field |
| `owner.type` | string | Whether the bot is owned by the workspace or a user | No | `"workspace"` or `"user"` |
| `workspace_name` | string or null | Name of the workspace the bot belongs to | Yes | null if `owner.type = "user"` |
| `workspace_id` | string | UUID of the bot's workspace | No | The workspace this bot token is scoped to |
| `workspace_limits` | object | Limits and restrictions for the bot | No | Contains `max_file_upload_size_in_bytes` (integer) |

### Partial User object (embedded in other objects as created_by, last_edited_by, etc.)
| Field | Type | Description |
|---|---|---|
| `object` | string | always `"user"` |
| `id` | string | UUIDv4; use to call `GET /v1/users/{id}` for full details |

**List endpoint response:**
`GET /v1/users` returns a paginated list:
- `object`: `"list"`
- `results`: array of full User objects
- `has_more`: boolean
- `next_cursor`: string or null
- `type`: `"user"`

Request params: `start_cursor` (optional), `page_size` (optional, max 100)

**Edge cases & exceptions (users object):**
- `person.email` is only returned if the integration connection has **"read user email" capabilities** configured in the Notion Developer portal. Without this capability, `person` is returned as an empty object `{}`.
- Bot users (`type = "bot"`) represent integrations; they appear in the users list alongside human members.
- **Full refresh stream**: users have no incremental cursor (no `updated_at` or similar); `GET /v1/users` is a full scan each sync run.
- `avatar_url` can be an external URL or a Notion-hosted URL; Notion-hosted avatar URLs do not have expiry times (unlike file blocks).
- `name` and `avatar_url` are absent in Partial User objects embedded in other API responses; always fetch the full user if these fields are needed.
- Our stored payloads show: `id`, `name`, `type`, `object`, `person.email`. Missing: `avatar_url`, `bot` object, `workspace_name`, `workspace_limits`.
- Users who have left the workspace may still appear in historical `created_by` fields on pages/blocks; they return 404 if fetched directly.

**Source:** https://developers.notion.com/reference/user

---

## comments  —  `GET https://api.notion.com/v1/comments`

Comments are threaded discussion objects attached to a Notion page or block. Each comment belongs to a **discussion thread** (identified by `discussion_id`). Multiple comments can share the same `discussion_id`, indicating they are replies within the same thread. The GET endpoint returns all unresolved comments for a given page or block. Comment edits are **not** trackable via incremental cursor — there is no `last_edited_time` filter on the list endpoint; the field is present but the endpoint does no server-side filtering.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `object` | string | Identifies object type | No | always `"comment"` | Constant |
| `id` | string | Unique comment identifier | No | UUIDv4, hyphenated | Primary key |
| `parent` | object | The page or block this comment is on | No | see sub-table below | Only `page_id` or `block_id` parent types |
| `discussion_id` | string | Identifies the discussion thread this comment belongs to | No | UUIDv4, hyphenated | Multiple comments sharing a `discussion_id` form a thread; use this to reconstruct thread topology |
| `created_time` | string | ISO 8601 timestamp when the comment was created | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | Used as incremental cursor (client-side) for our sync |
| `last_edited_time` | string | ISO 8601 timestamp of last edit | No | `YYYY-MM-DDTHH:MM:SS.sssZ` | Present but comment edits are NOT capturable via incremental — the list endpoint has no `since` filter |
| `created_by` | object | Partial User who created the comment | No | `{object: "user", id: UUID}` | Partial User; fetch full user separately |
| `rich_text` | array | Content of the comment as rich text | No | array of rich text objects | Supports formatting, links, and @-mentions; see Rich Text sub-table |
| `attachments` | array | File attachments on the comment | Yes (can be empty array) | see sub-table below | May be absent if no files attached |
| `display_name` | object or null | Custom display name override | Yes | see sub-table below | Nullable; normally null unless a custom display name was set |

### comments.parent (object)
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | Parent type discriminator | No | `"page_id"` or `"block_id"` |
| `page_id` | string | UUID of the parent page | Conditional — present when type = "page_id" |
| `block_id` | string | UUID of the parent block | Conditional — present when type = "block_id" |

### comments.attachments[] (array items)
| Field | Type | Description | Nullable |
|---|---|---|---|
| `category` | string | Type of attachment: `"image"` or other file category | No |
| `file` | object | File reference object | No |
| `file.url` | string | S3 presigned URL to the attachment | No | Expires; re-fetch for fresh URL |
| `file.expiry_time` | string | ISO 8601 expiry timestamp | No | URLs valid for 1 hour |

### comments.display_name (object or null)
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | `"user"` or `"custom"` | No |
| `resolved_name` | string | The actual display string shown | No |

### comments.rich_text[] (see Rich Text section below)

**GET /v1/comments request parameters:**
| Parameter | Type | Required | Notes |
|---|---|---|---|
| `block_id` | string | Yes | UUID of the target page or block. Pages are technically blocks — pass page UUID here |
| `start_cursor` | string | No | Pagination cursor from prior response |
| `page_size` | integer | No | Max 100; default is 100 |

**GET /v1/comments response:**
- `object`: `"list"`
- `type`: `"comment"`
- `comment`: `{}` (empty type hint object)
- `results`: array of comment objects
- `has_more`: boolean
- `next_cursor`: string or null
- `request_status`: `{type: "complete"|"incomplete", incomplete_reason?: "query_result_limit_reached"}`

**Edge cases & exceptions (comments object):**
- **Capability requirement**: the integration must have **"read comment" capabilities** enabled in the Notion Developer portal. Without this, the endpoint returns 403. This is a separate OAuth scope from general read access.
- The endpoint returns only **unresolved** comments. Resolved/archived comment threads are not returned.
- Comment **edits** are not incrementally trackable — `last_edited_time` is present on the object but the list endpoint has no `since` or `updated_after` filter. Only `created_time` can be used for client-side cursor; edits after initial creation are invisible unless the full list is re-fetched.
- `discussion_id` is the key to grouping threaded replies. Sort by `created_time` ascending within each `discussion_id` to reconstruct thread order.
- `attachments` field may be entirely absent (not just empty array) in older API versions; treat absence as empty.
- `display_name` is typically null for standard workspace comments; non-null for comments made via special display contexts.
- Our stored payloads contain: `id`, `created_time`, `last_edited_time`, `rich_text[].plain_text`, `object`. Missing: `parent`, `discussion_id`, `created_by`, `attachments`, `display_name`, full rich text annotation objects.
- The `block_id` parameter accepts a page UUID — "pages are technically blocks" per Notion docs, so the same endpoint retrieves both page-level and block-level comments.

**Source:** https://developers.notion.com/reference/comment-object | https://developers.notion.com/reference/list-comments | https://developers.notion.com/docs/working-with-comments

---

## Shared Sub-Object Reference

### Rich Text Object (appears in: pages.properties.title/rich_text, blocks.paragraph/heading/etc., comments.rich_text, databases.title/description)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | Discriminates content type | No | `"text"`, `"mention"`, or `"equation"` |
| `plain_text` | string | Unformatted text content (convenient extraction field) | No | Strip of all formatting; use for NLP/Lane-T |
| `href` | string or null | URL associated with this text (link or mention target) | Yes | Present for linked text and @-mention targets |
| `annotations` | object | Formatting/styling applied to this text span | No | see sub-table below |
| `text` | object | Present when `type = "text"` | Conditional | see sub-table |
| `mention` | object | Present when `type = "mention"` | Conditional | see sub-table |
| `equation` | object | Present when `type = "equation"` | Conditional | see sub-table |

### Rich Text: annotations sub-object
| Field | Type | Description | Enum Values |
|---|---|---|---|
| `bold` | boolean | Bold formatting | true / false |
| `italic` | boolean | Italic formatting | true / false |
| `strikethrough` | boolean | Strikethrough formatting | true / false |
| `underline` | boolean | Underline formatting | true / false |
| `code` | boolean | Inline code (monospace) formatting | true / false |
| `color` | string | Text or background color | `default`, `blue`, `blue_background`, `brown`, `brown_background`, `gray`, `gray_background`, `green`, `green_background`, `orange`, `orange_background`, `pink`, `pink_background`, `purple`, `purple_background`, `red`, `red_background`, `yellow`, `yellow_background` |

### Rich Text: text sub-object (when type = "text")
| Field | Type | Description | Nullable |
|---|---|---|---|
| `content` | string | The raw text string | No | Max 2000 chars per element |
| `link` | object or null | `{url: string}` if this text is a hyperlink | Yes |

### Rich Text: mention sub-object (when type = "mention")
| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | Mention target type | No | `"database"`, `"date"`, `"link_preview"`, `"page"`, `"template_mention"`, `"user"` |
| `database` | object | `{id: UUID}` — for database mentions | Conditional |
| `date` | object | Date object `{start, end, time_zone}` | Conditional |
| `link_preview` | object | `{url: string}` | Conditional |
| `page` | object | `{id: UUID}` — for page mentions | Conditional |
| `template_mention` | object | `{type, template_mention_date?, template_mention_user?}` | Conditional |
| `user` | object | Partial User `{object, id}` | Conditional |

### Rich Text: equation sub-object (when type = "equation")
| Field | Type | Description | Nullable |
|---|---|---|---|
| `expression` | string | KaTeX expression | No |

---

### Parent Object (appears in: pages.parent, blocks.parent, databases.parent, comments.parent)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | Discriminates parent type | No | `"database_id"`, `"data_source_id"`, `"page_id"`, `"workspace"`, `"block_id"`, `"agent_id"` |
| `database_id` | string | UUID of parent database | Conditional — present when type = "database_id" |
| `data_source_id` | string | UUID of parent data source | Conditional — present when type = "data_source_id" |
| `page_id` | string | UUID of parent page | Conditional — present when type = "page_id" |
| `workspace` | boolean | Always `true` when type = "workspace" | Conditional — present when type = "workspace" |
| `block_id` | string | UUID of parent block | Conditional — present when type = "block_id" |
| `agent_id` | string | UUID of parent agent | Conditional — present when type = "agent_id" (AI agent instruction pages) |

---

### File Object (appears in: pages.cover, blocks.image/file/pdf/audio/video, databases.cover)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | File source type | No | `"file"` (Notion-hosted), `"external"` (user-linked), `"file_upload"` (API-uploaded) |
| `file` | object | Present when type = "file" | Conditional |
| `file.url` | string | Authenticated S3 URL; valid for **1 hour** | No | Must re-fetch after expiry |
| `file.expiry_time` | string | ISO 8601 expiry timestamp | No | |
| `external` | object | Present when type = "external" | Conditional |
| `external.url` | string | Externally hosted URL; no expiry | No | |
| `file_upload` | object | Present when type = "file_upload" | Conditional | Write-only; not returned in read responses except as reference |

---

### Icon / Emoji Object (appears in: pages.icon, databases.icon, blocks.callout.icon)

| Field | Type | Description | Nullable |
|---|---|---|---|
| `type` | string | Icon type discriminator | No | `"emoji"`, `"icon"`, `"custom_emoji"`, `"external"`, `"file"`, `"file_upload"` |
| `emoji` | string | Unicode emoji character | Conditional — present when type = "emoji" |
| `icon` | object | Native Notion icon | Conditional — present when type = "icon" |
| `icon.name` | string | Icon identifier (e.g. `"pizza"`, `"meeting"`, `"home"`) | No |
| `icon.color` | string | Icon color | No | `gray`, `lightgray`, `brown`, `yellow`, `orange`, `green`, `blue`, `purple`, `pink`, `red` |
| `custom_emoji` | object | Custom workspace emoji | Conditional — present when type = "custom_emoji" |
| `custom_emoji.id` | string | Custom emoji unique ID | No |
| `custom_emoji.name` | string | Custom emoji name | No |
| `custom_emoji.url` | string | Hosted image URL for the custom emoji | No |
| `external` | object | External URL icon | Conditional — present when type = "external" |
| `external.url` | string | URL of the icon image | No |
| `file` | object | Notion-hosted file icon | Conditional — present when type = "file" |
| `file.url` | string | Authenticated URL; expires in 1 hour | No |
| `file.expiry_time` | string | ISO 8601 expiry | No |

---

## Pagination (all list endpoints)

All list endpoints return a consistent paginated envelope:

| Field | Type | Description |
|---|---|---|
| `object` | string | always `"list"` |
| `results` | array | The current page of objects |
| `has_more` | boolean | `true` if more pages exist |
| `next_cursor` | string or null | Opaque cursor token; pass as `start_cursor` in next request; null when `has_more: false` |
| `type` | string | Type of objects in `results` (e.g. `"block"`, `"page"`, `"user"`, `"comment"`) |
| `request_status` | object | `{type: "complete"|"incomplete", incomplete_reason?: string}` | Appears on search/comment endpoints |

Request parameters for pagination: `start_cursor` (string), `page_size` (integer, max 100, default 100).

---

## Cross-object relationships & identifiers

| Relationship | How linked | Stability |
|---|---|---|
| Page → Database | `page.parent.database_id` | Stable; database IDs never change |
| Page → Parent page | `page.parent.page_id` | Stable |
| Block → Parent page | `block.parent.page_id` | Stable |
| Block → Parent block | `block.parent.block_id` | Stable |
| Comment → Page/Block | `comment.parent.page_id` or `.block_id` | Stable |
| Comment thread | `comment.discussion_id` (shared across thread replies) | Stable |
| Page property value → related page | `property.relation[].id` | Stable page UUID |
| Page property value → user | `property.people[].id` | Stable user UUID |
| Database → Data source | `database.data_sources[].id` | Stable; use to fetch full data source schema |
| Object → Creator/Editor | `created_by.id` / `last_edited_by.id` | Stable user UUID |

**ID stability notes:**
- All Notion IDs (page, block, database, user, comment) are UUIDv4 and **immutable** — they never change once assigned.
- Page `key` (the human-readable slug shown in the URL path after the title) is **mutable** and should not be used as a foreign key.
- Block IDs become invalid when blocks are deleted (not soft-deleted) — deleted blocks return 404.
- The URL form of a page ID is the UUID with hyphens removed: `aea013c0-8532-4fd0-99f2-798edb2d9f95` → `aea013c08532...`. Both forms are accepted by the API.

---

## Integration-wide exceptions, gotchas & dynamic fields

### Versioning
- The `Notion-Version` header is **required** on every request. Missing it returns `400 missing_version`.
- Current version: `2026-03-11`. The database `properties` field behavior changed significantly at `2025-09-03` (moved to data sources).
- Verified dlt source pins version `2022-06-28` — this older pin means **new fields** (like `in_trash`, `is_inline`, `public_url`, `is_locked`, `data_sources`) are absent from the verified source's responses.

### Permissions & visibility
- Tokens only see content **explicitly shared** with the integration. Unshared content returns 404 (not 403) to avoid leaking existence. This is the biggest operational gotcha: a missing database or page usually means it was not shared, not that it doesn't exist.
- **Read comment capability** is a separate OAuth capability; missing it causes 403 on `/v1/comments`.
- **User email capability** is a separate OAuth capability; missing it returns `person: {}` without email.
- Bot tokens scoped to an integration see only what was shared with that specific integration; workspace admin tokens see more.

### POST /v1/search — the discovery bottleneck
- **No server-side time filter**: `POST /v1/search` does not accept a `since` or `updated_after` parameter. Every incremental sync does a **full scan** of all shared content and applies the `last_edited_time` cursor client-side. This is O(all pages) per run, not O(delta).
- Results are sorted by `last_edited_time` (descending) or by relevance, not by creation order.
- `request_status.type = "incomplete"` with `reason = "query_result_limit_reached"` means the search hit a result cap; paginate fully.

### Dynamic property schemas
- A database schema is user-defined and can have **any number of custom property columns** with user-chosen names. Property names (keys in `properties`) can change at any time; the stable reference is the property's `id` field.
- Property `type` can be changed by workspace members (e.g. a `text` column converted to `select`), changing the value payload shape for all rows.
- Property names can include any Unicode characters and can be identical across different databases.

### Data size limits & truncation
- Properties returning arrays (people, relation, rich_text, title) are **truncated at 25 items** in page retrieve responses. Use `GET /v1/pages/{page_id}/properties/{property_id}` for paginated full values.
- Text/content properties: max 2000 characters per rich text element. URL/email/phone: 200 characters max. Equations: 1000 characters.
- `table_width` on table blocks is set at creation and immutable.

### File URL expiry
- Notion-hosted file URLs (in blocks, covers, icons, comment attachments) expire **after 1 hour**. Re-fetch the object to get a fresh presigned URL. External file URLs do not expire.

### Soft deletes & archiving
- `in_trash: true` means the item is pending deletion (soft-deleted). It is still API-accessible.
- `archived` (deprecated) and `in_trash` are functionally the same; `in_trash` is the correct field going forward.
- `is_archived` (on pages) is a distinct Notion concept (hidden from navigation but not deleted); use alongside `in_trash`.
- Blocks from trashed pages may still be retrievable via their IDs.

### Incremental sync realities
- **Pages / Comments**: no server-side cursor → full scan + client-side filter on `last_edited_time` / `created_time`. This matches our stored cursor approach.
- **Databases**: full refresh (no `updated_at` filter on database list, now deprecated).
- **Blocks**: full re-fetch of the block tree for any changed page (no incremental block API). Merge by `id`.
- **Users**: full refresh (no `updated_at` on users).

### API versioning deprecations
- `GET /v1/databases` (list) — deprecated as of 2025-09-03; replaced by `POST /v1/search`.
- `POST /v1/databases/{id}/query` — deprecated as of 2025-09-03; replaced by Query a data source.
- `template` block type creation — deprecated as of 2023-03-27.
- `transcription` block type renamed to `meeting_notes` as of API version 2026-03-11.
- `archived` field replaced by `in_trash` (kept for backward compat).

### ArcadeDB / stored payload coverage
Our `integration_raw` records for Notion are a **strict subset** of the full API. Specifically:
- `created_by` and `last_edited_by` are consistently absent (stored as Partial User with only `id`).
- `icon`, `cover`, `is_locked`, `in_trash`, `is_archived`, `public_url` are absent on all stored pages and databases.
- `parent.type` is present but only `database_id` parent type appears (all our pages are database rows).
- `properties` values are simplified to one level (e.g. `Status.select.name` string) — the full nested property value shape (with `id`, `type`, `color`) is not stored.
- `blocks` only contain `paragraph`-type blocks in our sample — other block types exist in Notion but are not in our stored data.
- `comments` are missing `parent`, `discussion_id`, `created_by`, `attachments`, `display_name`.
- `users` are missing `avatar_url`, `bot`, `workspace_name`.

---

## Sources

- https://developers.notion.com/reference/database
- https://developers.notion.com/reference/retrieve-a-database
- https://developers.notion.com/reference/page
- https://developers.notion.com/reference/retrieve-a-page
- https://developers.notion.com/reference/block
- https://developers.notion.com/reference/get-block-children
- https://developers.notion.com/reference/user
- https://developers.notion.com/reference/comment-object
- https://developers.notion.com/reference/list-comments
- https://developers.notion.com/reference/rich-text
- https://developers.notion.com/reference/property-object
- https://developers.notion.com/reference/property-value-object
- https://developers.notion.com/reference/parent-object
- https://developers.notion.com/reference/file-object
- https://developers.notion.com/reference/emoji-object
- https://developers.notion.com/reference/post-search
- https://developers.notion.com/reference/pagination
- https://developers.notion.com/reference/errors
- https://developers.notion.com/reference/request-limits
- https://developers.notion.com/reference/post-database-query
- https://developers.notion.com/reference/intro
- https://developers.notion.com/docs/working-with-comments
- https://developers.notion.com/reference/retrieve-a-comment
- https://developers.notion.com/data-source
