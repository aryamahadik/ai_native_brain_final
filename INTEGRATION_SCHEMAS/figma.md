# Figma — API Data Schema

> Figma is a collaborative interface-design tool. Files contain canvases (pages) of design nodes; everything from icons to full-screen mockups is a node. The REST API base URL is `https://api.figma.com/v1/` (government tenants use `https://api.figma-gov.com`). Auth is either a **Personal Access Token** sent as `X-Figma-Token` header, or **OAuth 2.0** (authorization-code flow, scoped). The object model: a **Team** owns **Projects**; each Project contains **Files**; each File has a version history (**Versions**) and threaded **Comments**; published libraries within a File expose **Components** and **ComponentSets**. Discovery requires a `team_id` (not inferrable from the token — must be extracted from a browser URL). Rate limits use a leaky-bucket model; `Retry-After` header must be honored exactly. API version: 0.40.0 (as of OpenAPI spec released mid-2024; spec lives at `https://github.com/figma/rest-api-spec`).

---

## files  —  `GET /v1/files/{file_key}` (and `GET /v1/files/{file_key}/meta`)

A Figma File is the top-level design artifact — equivalent to a document. The `/v1/files/{file_key}` endpoint returns the full document tree plus metadata. Because this is a Tier-1 endpoint (10–20 req/min), our ingestion uses the lighter `GET /v1/files/{file_key}/meta` for metadata and only calls the full endpoint when node content is needed. The `file_key` is parsed from any Figma URL: `https://www.figma.com/file/{file_key}/{title}`. In our pipeline, files are discovered by traversing team → projects → `/v1/projects/{project_id}/files`.

### files — top-level fields (GET /v1/files/{file_key})

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `name` | string | The name of the file as it appears in the editor. | no | free text | Required in response. |
| `role` | string (enum) | The authenticated user's role in relation to this file. | no | `owner`, `editor`, `viewer` | See Role enum. Required. |
| `lastModified` | string | UTC ISO 8601 timestamp of the last modification to the file. | no | ISO 8601 date-time | **camelCase** — different from `last_touched_at` on the `/meta` endpoint. Required. |
| `editorType` | string (enum) | The type of editor that owns this file. | no | `figma`, `figjam` | Full `/v1/files` only returns `figma` or `figjam`. The `/meta` endpoint adds `slides`, `buzz`, `sites`, `make`. Required. |
| `thumbnailUrl` | string | URL to a rasterized thumbnail preview of the file. | yes (optional per spec, present in practice) | URL string | May be an empty string if no thumbnail generated yet. |
| `version` | string | Monotonically increasing opaque string version identifier. | no | opaque string; incremented on every modification | Can be passed back to `?version=` query param to fetch historical state. Required. |
| `document` | object (DocumentNode) | The root node of the file document tree. Type is always `DOCUMENT`. Contains pages as children. | no | nested object | Huge for large files. See `### files.document` sub-table. Required. |
| `components` | object (map) | A map from node ID (string key) to Component metadata. Used to resolve which main component an instance references. | no | `{ "<node_id>": Component }` | Keys are node IDs like `"1:2"`. Values are the **inline Component** schema (not PublishedComponent). Required. |
| `componentSets` | object (map) | A map from node ID to ComponentSet metadata. | no | `{ "<node_id>": ComponentSet }` | Same key format as `components`. Required. |
| `schemaVersion` | number | The Figma internal file schema version. | no | integer; currently always `0` | Required. |
| `styles` | object (map) | A map from style ID (string key) to Style metadata. | no | `{ "<style_id>": Style }` | Style IDs are opaque strings. Required. |
| `linkAccess` | string (enum) | The share-link permission level for the file. | yes (optional) | `view`, `edit`, `org_view`, `org_edit`, `inherit` | Only present if the file has a shared link. |
| `mainFileKey` | string | If this response is for a branch, the key of the parent (main) file. | yes (optional) | file key string | Absent when file is not a branch. |
| `branches` | array of objects | List of branches that exist for this file. Only present when `branch_data=true` query param is set. | yes (optional) | array | See `### files.branches[]` sub-table. |

**Query parameters for `GET /v1/files/{file_key}`:**

| Param | Type | Description |
|---|---|---|
| `version` | string | Specific version ID to retrieve; omit for current version. |
| `ids` | string | Comma-separated node IDs to return a partial document subtree for. |
| `depth` | number | How many levels deep into the document tree to traverse (1 = pages only, 2 = pages + top-level objects). Omit for full tree. |
| `geometry` | string | Set to `"paths"` to include vector path data. |
| `plugin_data` | string | Comma-separated plugin IDs or `"shared"` to include plugin data in nodes. |
| `branch_data` | boolean | If `true`, include `branches` array and `mainFileKey`. Default `false`. |

### files.document (DocumentNode object)

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `id` | string | Unique node ID within the document (e.g. `"0:0"` for the root). | no |
| `name` | string | Name given to the node. | no |
| `type` | string | Always `"DOCUMENT"` for the root. | no |
| `visible` | boolean | Whether the node is visible. Default `true`. | yes (default true) |
| `locked` | boolean | Whether the node is locked. Default `false`. | yes (default false) |
| `scrollBehavior` | string | How the layer behaves when parent frame scrolls. `SCROLLS`, `FIXED`, `STICKY_SCROLLS`. Default `SCROLLS`. | no |
| `rotation` | number | Rotation of node in degrees (0 if none). | yes |
| `children` | array of CanvasNode | Pages of the document. Each child is a `CANVAS` node. | no |
| `componentPropertyReferences` | object | Map of layer property name → component property name for attached component properties. | yes |
| `pluginData` | any | Data written by specific plugins (only returned when `plugin_data` includes that plugin's ID). | yes |
| `sharedPluginData` | any | Plugin data visible to all plugins (returned when `plugin_data=shared`). | yes |
| `boundVariables` | object | Map of field name → VariableAlias for bound variables. | yes |
| `explicitVariableModes` | object | Map of variable collection ID → mode ID for explicitly set modes. | yes |

### files.document.children[] — CanvasNode (Page)

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `id` | string | Node ID of the page. | no |
| `name` | string | Page name. | no |
| `type` | string | Always `"CANVAS"`. | no |
| `visible` | boolean | Default `true`. | yes |
| `locked` | boolean | Default `false`. | yes |
| `scrollBehavior` | string | `SCROLLS`, `FIXED`, or `STICKY_SCROLLS`. | no |
| `backgroundColor` | object (RGBA) | Background color of the canvas. | no |
| `prototypeStartNodeID` | string or null | **Deprecated** — use `flowStartingPoints`. Start frame node for prototypes. | yes (deprecated) |
| `flowStartingPoints` | array | Array of prototype flow starting points, sorted as in the Figma settings panel. | no |
| `prototypeDevice` | object (PrototypeDevice) | The device configuration for viewing prototypes. | no |
| `prototypeBackgrounds` | array of RGBA | Background color(s) of the prototype (currently single solid color only). | yes |
| `measurements` | array | Measurement annotations on the canvas. | yes |
| `children` | array of SubcanvasNode | All nodes on this page. Each can be one of 15+ node types (FrameNode, ComponentNode, TextNode, etc.). | no |

### files.components map — inline Component schema

These are component references embedded in the file response (not the published-library PublishedComponent). Keyed by node ID.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `key` | string | The globally unique component key (stable, used to fetch via `/v1/components/:key`). | no |
| `name` | string | Component name as entered in the editor. | no |
| `description` | string | Description text entered in the editor. | no |
| `componentSetId` | string | Node ID of the containing ComponentSet, if this component belongs to a variant set. | yes (optional) |
| `documentationLinks` | array of DocumentationLink | Documentation links attached to this component. Each has a `uri` string field. | no |
| `remote` | boolean | `true` if this component is imported from a remote (library) file rather than defined locally. | no |

### files.componentSets map — inline ComponentSet schema

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `key` | string | Globally unique component set key. | no |
| `name` | string | Name of the component set. | no |
| `description` | string | Description text. | no |
| `documentationLinks` | array of DocumentationLink | Documentation links; each has a `uri` field. | yes |
| `remote` | boolean | `true` if imported from a remote library file. | yes |

### files.styles map — inline Style schema

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `key` | string | The style key. | no |
| `name` | string | Style name. | no |
| `description` | string | Description text. | no |
| `remote` | boolean | `true` if this style is imported from a remote library. | no |
| `styleType` | string (enum) | Type of style. | no | `FILL`, `TEXT`, `EFFECT`, `GRID` |

### files.branches[] — Branch object

Only populated when `branch_data=true` is passed.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `key` | string | The unique file key of the branch. | no |
| `name` | string | Branch name. | no |
| `thumbnail_url` | string | URL of a thumbnail image for the branch. | no |
| `last_modified` | string | UTC ISO 8601 timestamp of last modification to the branch. | no |

Note: The `link_access` field is referenced in some docs but is **not** in the OpenAPI spec's branch object required/properties schema — treat as potentially absent.

### files — `/v1/files/{file_key}/meta` response fields (lightweight alternative)

`GET /v1/files/{file_key}/meta` returns only metadata (no document tree). Response is `{ "file": FileMetaObject }`.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `name` | string | File name. | no |
| `folder_name` | string | Name of the project containing the file. | yes |
| `last_touched_at` | string | UTC ISO 8601 time of last content modification. **snake_case** — distinct from `lastModified` on the full file endpoint. | no |
| `creator` | User object | The user who originally created the file. | no |
| `last_touched_by` | User object | The user who last modified the file contents. | yes |
| `thumbnail_url` | string | URL of the file's thumbnail image. | yes |
| `editorType` | string (enum) | Editor type: `figma`, `figjam`, `slides`, `buzz`, `sites`, `make`. | no |
| `role` | string (enum) | Authenticated user's role: `owner`, `editor`, `viewer`. | yes |
| `link_access` | string (enum) | Link-access policy: `view`, `edit`, `org_view`, `org_edit`, `inherit`. | yes |
| `url` | string | The canonical Figma URL for the file. | yes |
| `version` | string | Opaque version string; incremented on every modification. | yes |

### files — `/v1/projects/{project_id}/files` response

Used in our discovery traversal. Response is `{ "name": string, "files": FileRef[] }`.

| Field (in files[]) | Type | Description | Nullable / Optional |
|---|---|---|---|
| `key` | string | The file's key (used as `file_key` in all other endpoints). | no |
| `name` | string | The file's name. | no |
| `thumbnail_url` | string | Thumbnail URL. | yes |
| `last_modified` | string | UTC ISO 8601 timestamp of last modification. | no |

**Real stored payload (our atmos_kg):** Our `files` stream payload contains: `role`, `name`, `lastModified`, `editorType`, `version`, `key`, `thumbnailUrl`. These come from the project-files listing, not the full `/v1/files/{file_key}` call. The full document tree, components map, styles map, and branches are NOT present in our stored payloads — our ingestion uses the project listing as the source.

**Edge cases & exceptions (files):**
- `lastModified` (camelCase, from full endpoint) and `last_touched_at` (snake_case, from `/meta`) are semantically related but **different fields** on different endpoints; do not conflate.
- The `editorType` enum is wider on `/meta` (`slides`, `buzz`, `sites`, `make`) than on the full endpoint (`figma`, `figjam` only).
- Passing `depth=1` returns only the page list; `depth=2` returns pages + top-level frames. Omitting returns the full tree, which can be 100MB+ for large files.
- Node maps in responses `may contain null values` (documented in the API); callers must null-check map values.
- `version` is a string not an integer, and is opaque — do not parse numerically.
- `mainFileKey` is only present when the file is a branch.
- `linkAccess` is absent if the file has no public share link.
- The `ids` parameter causes top-level canvas nodes to always appear in the response regardless (historical quirk, may be removed in a future version).
- File discovery requires a `team_id`, which is NOT derivable from the token — must be read from the browser URL. The API has no "list my teams" endpoint.
- Rate limit: Tier 1 (`GET /v1/files/:key`) is roughly 10–20 requests/min per token; exceed it and you receive a `429` with a `Retry-After` header that must be respected exactly (leaky-bucket).
- Branches are a Professional/Organization plan feature; branch-related fields are absent in Starter plan files.
- `pluginData` / `sharedPluginData` on nodes are only returned if the corresponding `plugin_data` query param is set; they are absent by default.

**Source:** https://developers.figma.com/docs/rest-api/file-endpoints/ · https://github.com/figma/rest-api-spec (OpenAPI spec, `GetFileResponse` + `GetFileMetaResponse` + `GetProjectFilesResponse` schemas)

---

## file_versions  —  `GET /v1/files/{file_key}/versions`

File versions are saved snapshots in a file's history. Figma auto-saves versions periodically and whenever a user explicitly saves a named version. This endpoint returns the version history in reverse chronological order.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier for this version. | no | opaque string | Primary key. Passed to `?version=` on the file endpoint to fetch the file at that point in time. |
| `created_at` | string | UTC ISO 8601 timestamp when the version was saved. | no | ISO 8601 date-time | Incremental cursor field. |
| `label` | string or null | A user-assigned name/label for the version, set in the Figma editor. | yes (nullable) | free text | `null` for auto-saved versions; set only when a user explicitly named the version. In the OpenAPI spec this is typed as `string | null` and is **required** (i.e. always present, but value may be null). |
| `description` | string or null | An optional user-supplied description for the version, entered in the editor. | yes (nullable) | free text | `null` if not set. Also typed `string | null`, always present. |
| `user` | User object | The user who created (saved) this version. | no | nested object | See `### Shared: User object` below. Required. |
| `thumbnail_url` | string | URL to a rasterized thumbnail image of the file at this version. | yes (optional) | URL string | Not listed as `required` in the OpenAPI spec for Version; may be absent for very old versions. |

### file_versions — pagination

The endpoint supports pagination via `before` / `after` cursor and `page_size` (default 30, max 50). The response envelope is:

```
{
  "versions": Version[],
  "pagination": ResponsePagination
}
```

| Pagination field | Type | Description |
|---|---|---|
| `prev_page` | string | URL to fetch the previous page (older). Optional; absent if on the first page. |
| `next_page` | string | URL to fetch the next page (newer). Optional; absent if on the last page. |

**Query parameters:**

| Param | Type | Description |
|---|---|---|
| `page_size` | number | Items per page. Default 30, max 50. |
| `before` | number | Version ID cursor; returns versions older than this ID. |
| `after` | number | Version ID cursor; returns versions newer than this ID. |

**Real stored payload (our atmos_kg):** `created_at`, `description`, `id`, `label`, `user.handle`. The `thumbnail_url` is absent from our stored payloads, consistent with it being optional.

**Edge cases & exceptions (file_versions):**
- The `label` and `description` fields are always present in the response (required per spec) but their **value** may be `null` — this is a `string | null` union, not a missing field. Callers must explicitly null-check.
- Auto-saved versions have `null` for both `label` and `description`. Only explicitly named saves have non-null labels.
- The `before`/`after` cursor params take a **number** (not a version ID string); internally they are integer cursor offsets that don't correspond to version IDs. Pagination URLs in `ResponsePagination` encode these.
- Pagination URL format in `prev_page` / `next_page` changed at some point (noted in the changelog); prefer following the returned URLs rather than constructing them.
- `thumbnail_url` may be missing for very old auto-save versions where no thumbnail was generated.
- The incremental cursor for our ingestion is `created_at`; however there is no server-side `since` filter — the client must page through all versions and discard already-seen ones (client-side cursor). This is O(all versions) per run.
- Version IDs are opaque strings in the `id` field but the pagination `before`/`after` params take numbers — these are different identifiers.
- The scope of "file_key" can be a branch key (as well as main file key); the response reflects that branch's history.

**Source:** https://developers.figma.com/docs/rest-api/version-history-types/ · https://github.com/figma/rest-api-spec (OpenAPI spec, `GetFileVersionsResponse` + `Version` schemas)

---

## comments  —  `GET /v1/files/{file_key}/comments`

Comments are text annotations left by users on specific locations within a Figma file. They can be pinned to absolute canvas coordinates, to a position within a specific frame, or they can be region comments covering a rectangular area. Comments support threading (top-level comment + replies). The endpoint returns all comments (both top-level and replies) for a given file.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier for this comment. | no | opaque string | Primary key. Required. |
| `client_meta` | object (oneOf) | Positioning information for the comment pin. | no | one of: Vector, FrameOffset, Region, FrameOffsetRegion | Required. Describes WHERE the comment is pinned. See sub-tables below. |
| `file_key` | string | The key of the file this comment belongs to. | no | file key string | Required. |
| `parent_id` | string | The ID of the parent (top-level) comment, if this comment is a reply. | yes (optional) | comment ID string | Absent for top-level comments; present for replies. Top-level comments cannot reply to replies. |
| `user` | User object | The user who left this comment. | no | nested object | Required. See `### Shared: User object`. |
| `created_at` | string | UTC ISO 8601 timestamp when the comment was created. | no | ISO 8601 date-time | Required. Incremental cursor. |
| `resolved_at` | string or null | UTC ISO 8601 timestamp when the comment was resolved. | yes (nullable) | ISO 8601 date-time or null | `null` if not yet resolved. Typed `string | null` in spec; included in required fields meaning always present but value may be null. |
| `message` | string | The text content of the comment. | no | free text (UTF-8) | Required. When `as_md=true` is passed, rich-text (mentions, links) is returned as Markdown equivalents. |
| `order_id` | string or null | The sequential number shown alongside the comment in the Figma UI. | yes (nullable per value, required per spec) | numeric string or null | Only set for **top-level** comments. `null` for replies. Typed as `string | null`. Note: the OpenAPI spec types this as `string | null` but earlier documentation described it as `Number`. In the spec it is required (always present) but may be null. |
| `reactions` | array of Reaction | Emoji reactions left on this comment. | no | array (may be empty `[]`) | Required; empty array when no reactions exist. See `### comments.reactions[]` sub-table. |

**Query parameters:**

| Param | Type | Description |
|---|---|---|
| `as_md` | boolean | If `true`, returns rich-text comments as Markdown equivalents (mentions, links). Default `false`. |

**Response envelope:** `{ "comments": Comment[] }` — returns ALL comments in one response with no pagination parameters. This is a single-shot endpoint.

### comments.client_meta — Vector (canvas absolute position)

Used when the comment is pinned to an absolute (x, y) position on the canvas.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `x` | number | X coordinate on the canvas. | no |
| `y` | number | Y coordinate on the canvas. | no |

### comments.client_meta — FrameOffset (relative to a frame)

Used when the comment is pinned to a position within a specific frame node.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `node_id` | string | The node ID of the frame this comment is attached to. | no |
| `node_offset` | Vector object | 2D vector offset from the top-left corner of the frame. Fields: `x` (number), `y` (number). | no |

### comments.client_meta — Region (canvas-absolute region comment)

Used when the comment covers a rectangular region on the canvas.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `x` | number | X coordinate of the region's top-left corner. | no |
| `y` | number | Y coordinate of the region's top-left corner. | no |
| `region_height` | number | Height of the comment region. Must be > 0. | no |
| `region_width` | number | Width of the comment region. Must be > 0. | no |
| `comment_pin_corner` | string (enum) | Which corner of the region the pin is anchored to. Default `"bottom-right"`. | yes (has default) | `top-left`, `top-right`, `bottom-left`, `bottom-right` |

### comments.client_meta — FrameOffsetRegion (region comment relative to a frame)

Used when the comment covers a rectangular region within a specific frame.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `node_id` | string | Node ID of the frame this region comment is attached to. | no |
| `node_offset` | Vector object | 2D vector offset from the top-left corner of the frame. Fields: `x`, `y`. | no |
| `region_height` | number | Height of the region. Must be > 0. | no |
| `region_width` | number | Width of the region. Must be > 0. | no |
| `comment_pin_corner` | string (enum) | Pinning corner. Default `"bottom-right"`. | yes | `top-left`, `top-right`, `bottom-left`, `bottom-right` |

### comments.reactions[] — Reaction object

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `user` | User object | The user who left the reaction. | no |
| `emoji` | string (Emoji) | Emoji shortcode string, e.g. `:heart:`, `:+1::skin-tone-2:`. Supports emoji up to Unicode v14.0. | no |
| `created_at` | string | UTC ISO 8601 timestamp when the reaction was added. | no |

The emoji shortcode vocabulary is defined at `https://raw.githubusercontent.com/missive/emoji-mart/main/packages/emoji-mart-data/sets/14/native.json` (top-level `emojis` and `aliases` fields, with optional skin-tone modifiers).

**Real stored payload (our atmos_kg):** `file_key`, `resolved_at`, `created_at`, `id`, `message`, `user.handle`, `order_id`. Missing from our stored payloads: `client_meta` (the pin position), `reactions`, `parent_id`. Our stored payloads also contain a non-standard `order_id` shaped as a string integer (e.g. `"0"`, `"1"`) consistent with the `string | null` typing in the spec.

**Edge cases & exceptions (comments):**
- The GET endpoint has **no pagination** — all comments for a file are returned in a single response. For files with large comment counts this means a potentially very large payload; Figma may silently truncate (unconfirmed — risk flagged in our ingestion research).
- `parent_id` identifies replies; the UI threading is implied by linking replies to top-level comments. You cannot reply to a reply (must reply to the root).
- `order_id` is the number shown in the Figma UI (e.g. comment #1, #2). Only top-level comments get an `order_id`; replies have `null`. Despite the numeric appearance, the spec types it as `string | null`.
- `resolved_at` is `null` for open comments and a timestamp for resolved ones. Resolved comments still appear in the listing; there is no filter to exclude them.
- `client_meta` is a **polymorphic oneOf** — the shape depends on context. Vector = canvas absolute pin; FrameOffset = frame-relative pin; Region = canvas absolute region; FrameOffsetRegion = frame-relative region. The discriminating field is presence of `node_id` (FrameOffset/FrameOffsetRegion) and/or `region_height`/`region_width` (Region/FrameOffsetRegion).
- Comments are incrementally synced using `created_at` as the cursor, but the endpoint offers no server-side date filter — all comments are fetched and the client discards already-seen ones (client-side cursor, O(all comments) per run).
- The `as_md=true` parameter converts Figma-flavored rich text (e.g. `@mentions`) to Markdown; without it, mentions appear as plain-text names in the `message` field.
- Deleting a comment requires the comment author (not any editor). A deleted comment disappears from the listing — no tombstone.
- The `user` sub-object in our payload only includes `handle`, not `id` or `img_url` — this is a data gap in our seed data.

**Source:** https://developers.figma.com/docs/rest-api/comments-endpoints/ · https://developers.figma.com/docs/rest-api/comments-types/ · https://github.com/figma/rest-api-spec (OpenAPI spec, `Comment`, `Reaction`, `Emoji`, `Vector`, `FrameOffset`, `Region`, `FrameOffsetRegion` schemas + `GetCommentsResponse`)

---

## projects  —  `GET /v1/teams/{team_id}/projects`

A Project is an organizational container within a Team that holds Files. Projects are used to group related files. This endpoint lists all projects visible to the authenticated user within the specified team. Project discovery is the mandatory first step in our file-traversal pipeline (team → projects → files).

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | The unique identifier of the project. | no | opaque string | Primary key. Required. Note: the OpenAPI spec types this as `string`, though older docs said `Number`. |
| `name` | string | The human-readable name of the project as entered in Figma. | no | free text | Required. |

**Response envelope:** `{ "name": string, "projects": Project[] }` where the top-level `name` is the team's name.

### projects — Extended metadata via `GET /v1/projects/{project_id}/meta`

There is a separate endpoint `GET /v1/projects/{project_id}/meta` (scope: `project_metadata:read`) that returns richer project data:

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `id` | string | Project ID. | no |
| `name` | string | Project name. | no |
| `thumbnail_url` | string or null | URL to a thumbnail image of the project. `null` if the project has no files. | yes (nullable) |
| `file_count` | integer | Number of files currently in the project. | no |
| `updated_at` | string | UTC ISO 8601 timestamp of the last update to the project. | no |
| `created_at` | string | UTC ISO 8601 timestamp when the project was created. | no |

**Real stored payload (our atmos_kg):** `name`, `id`. Minimal — our ingestion uses the team-level listing which only returns the two base Project fields. The extended metadata fields (`thumbnail_url`, `file_count`, `updated_at`, `created_at`) require calling `/v1/projects/{project_id}/meta` separately.

**Edge cases & exceptions (projects):**
- Only projects **visible** to the authenticated user (or token owner) are returned. Private projects that the user doesn't have access to will not appear.
- There is no global "list all my projects" endpoint — you must have the `team_id`. The `team_id` is NOT inferrable from the token; it must be extracted from the team page URL in the browser.
- The project `id` is typed as `string` in the OpenAPI spec. Some older API integrations stored it as a number; treat it as a string.
- Projects are a `full_refresh` stream (no incremental endpoint, no cursor field). Every run fetches all projects in the team.
- The `projects:read` OAuth scope is required; `files:read` is the deprecated fallback that covers this.
- Project membership is not exposed via the API — you cannot list which users have access to a project.
- Project `name` is mutable — it can change; the `id` is the stable identifier.
- Our stored payloads have `id` as a string digit (e.g. `"0"`, `"1"`) because this is seed data, not real Figma IDs. Real Figma project IDs are numeric strings like `"123456789"`.

**Source:** https://developers.figma.com/docs/rest-api/projects-endpoints/ · https://developers.figma.com/docs/rest-api/projects-types/ · https://github.com/figma/rest-api-spec (OpenAPI spec, `Project` schema + `GetTeamProjectsResponse` + `GetProjectMetaResponse`)

---

## components  —  `GET /v1/teams/{team_id}/components` / `GET /v1/files/{file_key}/components` / `GET /v1/components/{key}`

A published Component is a reusable UI element that has been published to a team or file library. Components discovered via `GET /v1/teams/:team_id/components` or `GET /v1/files/:file_key/components` return the `PublishedComponent` schema (richer, with timestamps and user). The `components` map embedded in `GET /v1/files/:file_key` uses the lighter inline `Component` schema. Our ingestion targets the published-component endpoints.

### components — PublishedComponent schema (from `/v1/teams/:team_id/components`, `/v1/files/:file_key/components`, `/v1/components/:key`)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `key` | string | The globally unique identifier for the component. Stable across file moves and renames. | no | opaque string | Primary key for components. Used in `/v1/components/{key}`. Required. |
| `file_key` | string | The key of the Figma file that contains this component. | no | file key string | Required. Links back to the `files` stream. |
| `node_id` | string | The node ID of the component node within its file (e.g. `"1:23"`). | no | node ID string (colon-separated integers) | Required. Can be used with `/v1/files/:file_key/nodes?ids=:node_id`. |
| `thumbnail_url` | string | URL to a rasterized thumbnail of the component. | yes (optional per spec, not in `required` list) | URL string | May be absent for components with no visual render. |
| `name` | string | Name of the component as entered in the editor. | no | free text | Required. |
| `description` | string | Description text entered by the publisher. | no | free text (may be empty string `""`) | Required. |
| `created_at` | string | UTC ISO 8601 timestamp when the component was first created. | no | ISO 8601 date-time | Required. |
| `updated_at` | string | UTC ISO 8601 timestamp when the component was last updated. | no | ISO 8601 date-time | Required. Incremental cursor field for our ingestion. |
| `user` | User object | The user who last updated the component. | no | nested object | Required. See `### Shared: User object`. |
| `containing_frame` | FrameInfo object | Metadata about the frame that directly contains this component node. | yes (optional, defaults to `{}`) | nested object or `{}` | Empty object `{}` if the component is not nested inside a frame. See `### components.containing_frame (FrameInfo)`. |

### components.containing_frame — FrameInfo object

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `nodeId` | string | The node ID of the containing frame. | yes (optional; present if there is a frame) |
| `name` | string | The name of the containing frame. | yes |
| `backgroundColor` | string | Background color of the frame (hex or rgba string). | yes |
| `pageId` | string | The node ID of the page that contains this frame. | no (required when FrameInfo is present) |
| `pageName` | string | The name of the page that contains this frame. | no (required when FrameInfo is present) |
| `containingStateGroup` | object or null | **Deprecated** — use `containingComponentSet`. The state group (variant container) node. Contains `{ nodeId: string, name: string }` or null. | yes (deprecated) |
| `containingComponentSet` | object or null | The component set node that contains this frame, if any. Contains `{ nodeId: string, name: string }` or null. | yes |

### components — Response envelopes

**`GET /v1/teams/{team_id}/components`** returns:
```json
{
  "status": 200,
  "error": false,
  "meta": {
    "components": PublishedComponent[],
    "cursor": ResponseCursor
  }
}
```

**`GET /v1/files/{file_key}/components`** returns:
```json
{
  "status": 200,
  "error": false,
  "meta": {
    "components": PublishedComponent[]
  }
}
```
(No pagination cursor for the file-level endpoint.)

**`GET /v1/components/{key}`** returns:
```json
{
  "status": 200,
  "error": false,
  "meta": PublishedComponent
}
```

### components — Pagination (team-level only)

The team-level endpoint paginates via `ResponseCursor`:

| Field | Type | Description |
|---|---|---|
| `before` | number | Cursor value representing the start of the current page. |
| `after` | number | Cursor value representing the end of the current page; pass as `?after=<value>` to get the next page. |

**Query params for pagination:**

| Param | Type | Description |
|---|---|---|
| `page_size` | number | Items per page. Default 30, max 1000. |
| `after` | number | Cursor value; get items after this cursor. Exclusive with `before`. |
| `before` | number | Cursor value; get items before this cursor. Exclusive with `after`. |

**Real stored payload (our atmos_kg):** `file_key`, `updated_at`, `name`, `description`, `created_at`, `user.handle`, `key`. The `thumbnail_url`, `node_id`, and `containing_frame` fields are absent from our stored payloads.

**Edge cases & exceptions (components):**
- Components must be **published** to a library to appear in these endpoints. Unpublished (local-only) components are NOT returned — they appear only in the `components` map of the full file response.
- The `key` field is stable and globally unique — use it, not `node_id`, as the primary identifier across API calls. The `node_id` is file-scoped and changes if the component is moved to a different file.
- `thumbnail_url` is optional and may be absent if no thumbnail has been generated for the component.
- `containing_frame` defaults to `{}` (empty object) — not `null` — when the component is at the top level of a page. Check `Object.keys(containing_frame).length === 0` rather than null-check.
- `containingStateGroup` within FrameInfo is deprecated; use `containingComponentSet` instead. Both may be present simultaneously during the transition period.
- The file-level endpoint (`/v1/files/:file_key/components`) only returns components for the **main file key** — branch keys are rejected (documented: "it is not possible to publish from branches").
- Our ingestion sources components per file key using client-side cursor on `updated_at` (no server-side filter).
- Scope `team_library_content:read` is needed for team-level, `library_content:read` for file-level, `library_assets:read` for individual key lookup. The legacy `files:read` scope covers all three.
- The inline `Component` schema in the `GET /v1/files/:file_key` response (`components` map) is a different, shorter schema than `PublishedComponent` — it has `componentSetId`, `documentationLinks`, `remote` but lacks `file_key`, `node_id`, `thumbnail_url`, `created_at`, `updated_at`, `user`.

**Source:** https://developers.figma.com/docs/rest-api/component-endpoints/ · https://developers.figma.com/docs/rest-api/component-types/ · https://github.com/figma/rest-api-spec (OpenAPI spec, `PublishedComponent`, `FrameInfo`, `Component`, `ComponentSet` schemas + `GetTeamComponentsResponse`, `GetFileComponentsResponse`, `GetComponentResponse`)

---

## Shared: User object

Used in `comments.user`, `file_versions.user`, `components.user`, `files.creator`, `files.last_touched_by`, and reaction authors.

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `id` | string | Unique stable identifier for the user account. Does not change on profile edits. | no |
| `handle` | string | Display name of the user (their chosen username/name in Figma). | no |
| `img_url` | string | URL to the user's profile avatar image. | no |
| `email` | string | Email address associated with the account. | yes — **only present on `GET /v1/me`** | Present exclusively on the `/v1/me` endpoint; absent on all other user objects across the API. |

**Notes:** The `User` object embedded in comments/reactions/versions never includes `email`. Our stored payloads contain only `handle` (not `id` or `img_url`) because the seed data was generated without the full API response.

---

## Cross-object relationships & identifiers

| Relationship | Foreign key | Stability |
|---|---|---|
| File → Project | `files.project_id` (implicit, derived from traversal path) | Project IDs are stable strings |
| File ← Version | `file_versions` are scoped to a `file_key` (passed in URL) | `file_key` is stable |
| File ← Comment | `comments.file_key` links to `files.key` | `file_key` is stable |
| Comment ← Reply | `comments.parent_id` links to a parent `comments.id` | Comment IDs are stable |
| Component → File | `components.file_key` links to `files.key` | `file_key` is stable |
| Component → Node | `components.node_id` is the in-file node reference | Node IDs are file-scoped; stable within a file unless component is moved |
| File ← Component (inline) | `files.components` map keyed by node ID | The `key` field within is globally stable; the map key (`node_id`) is file-scoped |
| Project → Team | `project.team_id` (implicit from traversal) | Team IDs are stable |

**Key stability notes:**
- `file_key` is globally unique and stable — files can be renamed without changing their key.
- Component `key` (from `PublishedComponent.key`) is globally unique and stable. Component `node_id` is scoped to the file and is used for node-level API calls.
- Project `id` is stable. Project `name` is mutable.
- Comment `id` is stable for the lifetime of the comment; deleted comments disappear entirely (no tombstone).
- Version `id` is stable and can be used as a `?version=` parameter on the files endpoint.
- User `id` is stable across profile changes. `handle` is the display name and may change.

---

## Integration-wide exceptions, gotchas & dynamic fields

**Discovery requires team traversal.** There is no global "list all files I can access" endpoint. The canonical traversal is: (1) obtain `team_id` from the browser URL; (2) `GET /v1/teams/{team_id}/projects` → list of projects; (3) `GET /v1/projects/{project_id}/files` → list of files per project; (4) per-file fan-out for versions, comments, and components. This means adding a new team or project requires updating the `team_id` in the connection config.

**Rate limiting — leaky bucket.** Figma uses a leaky-bucket rate limiter. Exceeding the limit returns HTTP 429 with a `Retry-After` header (in seconds) that must be honored exactly — not exponential-backoff-guessed. Tiers: Tier 1 (`GET /v1/files/:key` full file) is the most restrictive (~10–20 req/min); Tier 3 (metadata, components) is more permissive. Our ingestion research notes: "honor `Retry-After` exactly."

**camelCase vs snake_case field names.** Figma is inconsistent: the full file endpoint uses camelCase (`lastModified`, `thumbnailUrl`, `editorType`), while the `/meta` endpoint and published component/version/comment endpoints use snake_case (`last_touched_at`, `thumbnail_url`, `updated_at`). Callers must not assume a uniform convention.

**`editorType` enum differences.** The full `/v1/files/:key` response only returns `figma` or `figjam`. The `/meta` endpoint returns a wider enum including `slides`, `buzz`, `sites`, `make` for newer Figma product types. Handle unknown values gracefully.

**Plan/tier gating.**
- Branches (branch files, `mainFileKey`, `branches[]`) require Professional or Organization plan.
- File variables (`GET /v1/files/:key/variables/*`) require Enterprise organization membership.
- Library analytics require a Professional or Organization plan.
- Activity logs require Organization plan.

**No server-side incremental filter for comments or versions.** Both `GET /v1/files/:key/comments` and `GET /v1/files/:key/versions` do not accept a `since` / `after_date` type filter. Client-side cursoring is the only option — all records are fetched and already-seen ones discarded. This is O(all) per run.

**Comment pagination — potential silent truncation.** The comments endpoint returns all comments in a single response with no pagination mechanism. For files with very large comment counts, there is an unconfirmed risk of silent truncation. Monitor `comments` array size across runs to detect unexpected drops.

**Deleted comments leave no tombstone.** Soft-delete is not used; a deleted comment simply disappears from the listing. There is no `deleted=true` flag or audit trail via the REST API.

**Component publishing requirement.** Components only appear in the library endpoints when explicitly published. Local/draft components are invisible to the API; they only show in the `components` map of the full file response.

**`containing_frame` defaults to `{}`**, not `null`, when absent. This is an unusual API convention that breaks simple null-checks.

**File discovery via `/v1/projects/:project_id/files` returns `last_modified` (snake_case)**, while the full file endpoint returns `lastModified` (camelCase). These are the same conceptual field but with different names.

**Government tenant.** Figma has a government version at `api.figma-gov.com`. Connections in government environments must use this base URL instead of `api.figma.com`.

**`team_id` is not token-derivable.** The API offers no endpoint to enumerate teams accessible to a token. The `team_id` must be obtained out-of-band from the browser URL. This is the single biggest operational challenge for automated setup.

**OAuth scope `files:read` is deprecated.** It still works but the current fine-grained scopes (`file_content:read`, `file_comments:read`, `file_versions:read`, `projects:read`, `library_content:read`, etc.) should be preferred for new tokens.

---

## Sources

- Official Figma REST API documentation: https://developers.figma.com/docs/rest-api/
- File endpoints: https://developers.figma.com/docs/rest-api/file-endpoints/
- Comments endpoints: https://developers.figma.com/docs/rest-api/comments-endpoints/
- Comments types: https://developers.figma.com/docs/rest-api/comments-types/
- Projects endpoints: https://developers.figma.com/docs/rest-api/projects-endpoints/
- Projects types: https://developers.figma.com/docs/rest-api/projects-types/
- Component endpoints: https://developers.figma.com/docs/rest-api/component-endpoints/
- Component types: https://developers.figma.com/docs/rest-api/component-types/
- Version history types: https://developers.figma.com/docs/rest-api/version-history-types/
- User types: https://developers.figma.com/docs/rest-api/users-types/
- Figma OpenAPI specification (authoritative, v0.40.0): https://github.com/figma/rest-api-spec
- OpenAPI YAML (raw): https://raw.githubusercontent.com/figma/rest-api-spec/refs/heads/main/openapi/openapi.yaml
- dlt Ingestion Research (internal, §4 Figma row + §5 cross-cutting): /Users/aryamahadik/Documents/final_ai_brain/DLT_INGESTION_RESEARCH.md
- Real stored payloads: ArcadeDB `atmos_kg`, table `integration_raw`, `integration='figma'` (50 files, 80 comments, 40 file_versions, 20 components, 10 projects rows — seed data)
