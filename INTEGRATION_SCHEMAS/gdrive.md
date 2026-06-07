# Google Drive — API Data Schema

> Google Drive is Google's cloud file-storage and collaboration platform. Files can be documents, spreadsheets, presentations, PDFs, images, folders, shortcuts, and first-party Google Workspace types (Docs, Sheets, Slides, etc.). The API is **Google Drive API v3**, base URL `https://www.googleapis.com/drive/v3` (read/write) and `https://www.googleapis.com/upload/drive/v3` (media uploads). Auth is OAuth 2.0 or a service account JWT; service accounts require domain-wide delegation (DWD) to see organisation-owned files. The object model: a **File** is every item (including folders and shortcuts); **Drives** are Shared Drives (formerly Team Drives) that organisationally own files; **Permissions** are per-file or per-drive access grants; **Changes** is a CDC feed of mutations to files/drives; **Revisions** are historical versions of a file's content; **Comments** (and their **Replies**) are annotation threads attached to a file. Files live in zero or one parent folders; ownership in Shared Drives belongs to the drive, not a user. The ingestion approach is `rest_api + custom` (6 streams; see `DLT_INGESTION_RESEARCH.md §4`). **Note on our stored payloads:** our `integration_raw` records contain a strict subset of the full API schema — the complete API field list is documented below and deviations are called out explicitly.

---

## files  —  `GET https://www.googleapis.com/drive/v3/files`

A File is the foundational object in Drive. It represents any item — a regular binary file, a Google Workspace document (Docs/Sheets/Slides/Forms/etc.), a folder, or a shortcut — identified by a stable opaque `id`. Files can live in My Drive or in a Shared Drive (`driveId` set). All datetime fields are RFC 3339 UTC strings unless noted. The `files.list` endpoint returns a page of File resources; individual files are fetched via `GET /drive/v3/files/{fileId}`. The incremental cursor is `modifiedTime`, filterable server-side via the `q` query parameter (e.g. `q=modifiedTime > '2024-01-01T00:00:00'`).

### files — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Opaque unique identifier for the file. Stable for the lifetime of the file, even across moves and renames. | No (always present) | Opaque Drive ID string | Primary key; used to scope child-resource endpoints (revisions, permissions, comments) |
| `kind` | string | Resource type discriminator. Always `"drive#file"`. | No | `"drive#file"` | Output only |
| `name` | string | Human-readable filename. Not necessarily unique within a folder. May include extensions (`report.pdf`). | Optional (writable) | Free text; no length limit enforced server-side | Folder names, shortcut names, and Workspace doc names all live here |
| `mimeType` | string | MIME type of the file content. For Google Workspace files this is a Google-specific MIME (see enum). | Optional (writable) | See MIME type enum below | Determines which export formats are available; Google Workspace types have no binary download |
| `description` | string | Short user-visible description of the file. | Optional (writable) | Free text | Visible in Drive UI; stored in our payload for documents |
| `starred` | boolean | Whether the authenticated user has starred this file. | Optional (writable) | `true` / `false` | User-specific; different users may have different values |
| `trashed` | boolean | Whether the file has been placed in the trash (either explicitly or because a parent was trashed). | Optional (writable) | `true` / `false` | Trashed files still exist and are returned if `trashed=true` in the query |
| `explicitlyTrashed` | boolean | Whether the file was explicitly trashed (vs. inherited trash from a parent folder). | Output only (optional) | `true` / `false` | Only meaningful when `trashed=true` |
| `trashedTime` | string | RFC 3339 timestamp of when the file was placed in trash. | Output only; nullable | RFC 3339 datetime | Only present when `trashed=true`; Shared Drive files only |
| `trashingUser` | object (User) | The user who explicitly trashed the file. | Output only; nullable | See User sub-object | Only present when `explicitlyTrashed=true` |
| `createdTime` | string | RFC 3339 timestamp of when the file was created in Drive. | Output only; optional | RFC 3339 datetime | Immutable after creation; not the same as file content creation time |
| `modifiedTime` | string | RFC 3339 timestamp of the last modification to the file by anyone. Writable — can be set explicitly on upload. | Optional (writable) | RFC 3339 datetime | **Incremental cursor field** for our pipeline; server-side filterable via `q=modifiedTime > 'X'` |
| `modifiedByMeTime` | string | RFC 3339 timestamp of the last time the authenticated user modified the file. | Output only; nullable | RFC 3339 datetime | User-specific |
| `viewedByMeTime` | string | RFC 3339 timestamp of the last time the authenticated user viewed the file. | Optional (writable); nullable | RFC 3339 datetime | User-specific; writable so applications can set it |
| `sharedWithMeTime` | string | RFC 3339 timestamp of when the file was shared with the authenticated user. | Output only; nullable | RFC 3339 datetime | Only present for files shared with the user (not files they own) |
| `viewedByMe` | boolean | Whether the authenticated user has viewed this file. | Output only; optional | `true` / `false` | User-specific |
| `shared` | boolean | Whether the file has been shared with at least one other user or a group. | Output only; optional | `true` / `false` | Does not distinguish between share types |
| `ownedByMe` | boolean | Whether the authenticated user owns this file. | Output only; optional | `true` / `false` | Always `false` for Shared Drive files (drive owns them) |
| `modifiedByMe` | boolean | Whether the authenticated user has ever modified the file. | Output only; optional | `true` / `false` | |
| `owners` | array of User | List of users who own the file. For Shared Drive files this is absent or empty — ownership is by the drive. Legacy My Drive files may have multiple owners. | Output only; nullable/optional | Array of User objects | See User sub-object below; in our stored payload only `displayName` is populated |
| `lastModifyingUser` | object (User) | The user who last modified the file. | Output only; nullable | User object | See User sub-object |
| `sharingUser` | object (User) | The user who shared the file with the authenticated user. | Output only; nullable | User object | Only present when `sharedWithMeTime` is set |
| `permissions` | array of Permission | Full list of permissions on the file. Only present if the file is shareable and the requester has permission to list them. | Output only; nullable | Array of Permission objects | Not returned by default in `files.list`; requires `fields=permissions` or `includePermissionsForView` |
| `permissionIds` | array of string | IDs of all users who have access to the file. Cheaper than fetching full permissions. | Output only; nullable | Array of opaque strings | |
| `parents` | array of string | IDs of the parent folder(s) containing the file. A file has exactly one parent in Drive (array length = 1), except the root which has no parent. | Optional (writable) | Array of Drive file/folder IDs | Moving a file changes this; Shared Drive files always have a parent |
| `driveId` | string | The ID of the Shared Drive in which the file resides. | Output only; nullable | Opaque Drive ID | Absent for My Drive files |
| `spaces` | array of string | The set of spaces the file is in. | Output only; optional | Enum values: `drive`, `appDataFolder`, `photos` | `drive` = regular Drive; `appDataFolder` = hidden app-specific folder |
| `version` | string (int64) | Monotonically increasing version number of the file. Incremented on every change. | Output only; optional | Integer as string | Useful for cache busting / change detection without a full fetch |
| `webViewLink` | string | URL to open this file in the appropriate Google editor or viewer in a browser. | Output only; nullable | HTTPS URL | Only present for files that can be opened in a web viewer |
| `webContentLink` | string | URL to download the file content directly (for binary files). Requires auth. | Output only; nullable | HTTPS URL | Not present for Google Workspace native types (use export instead) |
| `iconLink` | string | Static unauthenticated link to a small icon representing the file type. | Output only; nullable | HTTPS URL | Does not require auth; changes when Drive changes icon sets |
| `hasThumbnail` | boolean | Whether this file has a thumbnail image. | Output only; optional | `true` / `false` | |
| `thumbnailLink` | string | Short-lived link to the thumbnail image. Subject to CORS restrictions. | Output only; nullable | HTTPS URL | Expires quickly; do not cache |
| `thumbnailVersion` | string (int64) | Version number of the thumbnail. | Output only; nullable | Integer as string | Used for cache invalidation |
| `exportLinks` | object (map) | Map from export MIME type to download URL, for Google Workspace files only. | Output only; nullable | Keys are MIME types (e.g. `application/pdf`); values are HTTPS URLs | Only present for Google Workspace native types; empty/absent for binary files |
| `size` | string (int64) | Size of the file content in bytes. | Output only; nullable | Integer as string, in bytes | Not set for folders, shortcuts, or Google Workspace native types |
| `quotaBytesUsed` | string (int64) | Number of storage quota bytes this file consumes. | Output only; optional | Integer as string, in bytes | Google Workspace native files count as 0; binary files count their size |
| `md5Checksum` | string | MD5 hash of the file content (binary files only). | Output only; nullable | Hex-encoded MD5 | Not present for Google Workspace native types or folders |
| `sha1Checksum` | string | SHA-1 hash of the file content. | Output only; nullable | Hex-encoded SHA-1 | Binary files only |
| `sha256Checksum` | string | SHA-256 hash of the file content. | Output only; nullable | Hex-encoded SHA-256 | Binary files only |
| `fileExtension` | string | The final component of the file extension (e.g. `"pdf"`), for binary files. | Output only; nullable | Lowercase string | Derived from `originalFilename` or the name field |
| `fullFileExtension` | string | The full extension from the file name (e.g. `"tar.gz"`). | Output only; nullable | Lowercase string | May differ from `fileExtension` for compound extensions |
| `originalFilename` | string | The original filename of the uploaded content, if different from `name`. | Output only; nullable | Free text | Useful for renamed uploads |
| `headRevisionId` | string | ID of the head revision (most recent saved version) of the file. | Output only; nullable | Opaque revision ID | Binary files only; absent for Google Workspace native types |
| `isAppAuthorized` | boolean | Whether the requesting application created or opened this file. | Output only; optional | `true` / `false` | Used by apps to know if they own the file |
| `writersCanShare` | boolean | Whether users with `writer` role can modify sharing settings. | Optional (writable) | `true` / `false` | |
| `copyRequiresWriterPermission` | boolean | If `true`, readers and commenters cannot download, print, or copy the file. | Optional (writable) | `true` / `false` | Overrides `viewersCanCopyContent` |
| `viewersCanCopyContent` | boolean | **Deprecated.** Use `copyRequiresWriterPermission` instead. | Optional (writable) | `true` / `false` | Inverse semantics from `copyRequiresWriterPermission` |
| `folderColorRgb` | string | Folder colour as an RGB hex string. Only meaningful for folders. | Optional (writable); nullable | e.g. `"#FF0000"` | If the specified colour is not on the allowed palette, the closest palette colour is used |
| `properties` | object (map) | Arbitrary key-value pairs visible to all apps. | Optional (writable); nullable | Keys and values are strings | Max 30 properties per file; max 124 bytes per key+value |
| `appProperties` | object (map) | Arbitrary key-value pairs visible only to the requesting app. | Optional (writable); nullable | Keys and values are strings | Stored per-app; other apps cannot read them |
| `teamDriveId` | string | **Deprecated.** Use `driveId`. | Output only; nullable | Opaque ID | |
| `hasAugmentedPermissions` | boolean | Whether there are permissions on the file in addition to the drive's permissions (i.e. direct file-level permissions). | Output only; optional | `true` / `false` | Shared Drive files only |
| `inheritedPermissionsDisabled` | boolean | Whether inherited permissions (from the parent folder or drive) are disabled for this file. | Optional (writable); nullable | `true` / `false` | Shared Drive files only; requires organizer role to set |
| `resourceKey` | string | A key that is required to access the file via a shared link (when link-sharing is protected). | Output only; nullable | Opaque string | Added by Google's security update for link-shared files |
| `linkShareMetadata` | object | Metadata about link-sharing security. | Output only; nullable | See sub-object below | |
| `labelInfo` | object | Labels applied to this file. | Output only; nullable | See sub-object below | Requires `includeLabels` query parameter and label admin |
| `shortcutDetails` | object | Details if the file is a shortcut (mimeType = `application/vnd.google-apps.shortcut`). | Output only; nullable | See sub-object below | Only present for shortcut files |
| `contentRestrictions` | array of ContentRestriction | Access restrictions applied to the file content. | Output only; nullable | See sub-object below | |
| `downloadRestrictions` | object (DownloadRestrictionsMetadata) | Download and copy restrictions. | Output only; nullable | See sub-object below | |
| `clientEncryptionDetails` | object (ClientEncryptionDetails) | Client-side encryption (CSE) state and metadata. | Output only; nullable | See sub-object below | Only present when CSE is enabled for the workspace |
| `imageMediaMetadata` | object | EXIF and technical metadata for image files. | Output only; nullable | See sub-object below | Only present for image MIME types |
| `videoMediaMetadata` | object | Technical metadata for video files. | Output only; nullable | See sub-object below | Only present for video MIME types |
| `capabilities` | object | Per-user boolean flags indicating allowed actions on this file. | Output only; nullable | See sub-object below | Not returned by default; requires `fields=capabilities` |
| `contentHints` | object | Hints for indexing and thumbnail generation (write-only; not returned in responses). | Write only | See sub-object below | Never present in API responses |

### files.mimeType — Google Workspace & Drive MIME type enum

| MIME Type | Application / File Type |
|---|---|
| `application/vnd.google-apps.document` | Google Docs |
| `application/vnd.google-apps.spreadsheet` | Google Sheets |
| `application/vnd.google-apps.presentation` | Google Slides |
| `application/vnd.google-apps.drawing` | Google Drawings |
| `application/vnd.google-apps.form` | Google Forms |
| `application/vnd.google-apps.folder` | Drive folder |
| `application/vnd.google-apps.shortcut` | Shortcut to another Drive item |
| `application/vnd.google-apps.site` | Google Sites |
| `application/vnd.google-apps.script` | Google Apps Script project |
| `application/vnd.google-apps.map` | Google My Maps |
| `application/vnd.google-apps.jam` | Google Jamboard |
| `application/vnd.google-apps.vid` | Google Vids |
| `application/vnd.google.apps.photo` | Google Photos item (read-only) |
| `application/vnd.google-apps.drive-sdk` | Third-party app shortcut |
| `application/vnd.google-apps.audio` | Audio file (legacy) |
| `application/vnd.google-apps.video` | Video file (legacy) |
| Any standard MIME type | Binary file (PDF, DOCX, PNG, MP4, etc.) |

### files.owners / files.lastModifyingUser / files.sharingUser / files.trashingUser — User sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `kind` | string | Always `"drive#user"` | No | Output only |
| `displayName` | string | Full display name of the user (e.g. `"Tom Fischer"`). | No | Only field populated in our stored payloads |
| `photoLink` | string | URL to the user's profile photo. | Optional; nullable | Unauthenticated static URL |
| `me` | boolean | Whether this user is the authenticated requester. | No | Output only |
| `permissionId` | string | The user's permission ID, which links to a Permission object. | No | Output only; may be omitted on Comment/Reply authors per API docs |
| `emailAddress` | string | The user's email address. | Optional; nullable | Not returned in Comment/Reply author objects per API policy |

### files.shortcutDetails — sub-object (shortcut files only)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `targetId` | string | The ID of the file this shortcut points to. | No | Writable on create |
| `targetMimeType` | string | The MIME type of the target file at shortcut creation time. May be stale. | Output only; optional | Snapshot, not live |
| `targetResourceKey` | string | The resource key of the target file (for link-protected files). | Output only; nullable | |

### files.contentRestrictions[] — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `readOnly` | boolean | Whether the file content is read-only. | No | |
| `reason` | string | Human-readable explanation of why the restriction was applied. | Optional; nullable | |
| `type` | string | Category of the restriction. | No | Currently only `"globalContentRestriction"` |
| `restrictingUser` | object (User) | The user who applied the restriction. | Output only; nullable | |
| `restrictionTime` | string | RFC 3339 timestamp of when the restriction was set. | Output only; nullable | |
| `ownerRestricted` | boolean | If `true`, only the file owner can modify or remove the restriction. | No | |
| `systemRestricted` | boolean | Whether the restriction was applied by Google's systems (not a user). | No | |

### files.downloadRestrictions (DownloadRestrictionsMetadata) — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `itemDownloadRestriction` | object (DownloadRestriction) | The restriction applied directly to this item. | Optional; nullable | |
| `effectiveDownloadRestrictionWithContext` | object (DownloadRestriction) | The effective restriction including inherited context. | Optional; nullable | |

#### DownloadRestriction nested fields

| Field | Type | Description | Nullable / Optional |
|---|---|---|---|
| `restrictedForReaders` | boolean | Whether readers cannot download or copy the file. | No |
| `restrictedForWriters` | boolean | Whether writers cannot download or copy the file. | No |

### files.clientEncryptionDetails (ClientEncryptionDetails) — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `encryptionState` | string | Whether the file is client-side encrypted. | No | Enum: `encrypted`, `unencrypted` |
| `decryptionMetadata` | object (DecryptionMetadata) | Metadata needed to decrypt the file. | Optional; nullable | Only present when `encryptionState = "encrypted"` |

#### DecryptionMetadata nested fields

| Field | Type | Description |
|---|---|---|
| `wrappedKey` | string | URL-safe Base64-encoded encrypted DEK |
| `kaclsId` | string (int64) | ID of the Key Access Control List Service |
| `kaclsName` | string | Name of the Key Access Control List Service |
| `aes256GcmChunkSize` | string | Chunk size: `"default"` or `"small"` |
| `jwt` | string | Signed JWT authorising KACLS decryption |
| `keyFormat` | string | Always `"tinkAesGcmKey"` |
| `encryptionResourceKeyHash` | string | HMAC-SHA256 of the resource key used during encryption |

### files.linkShareMetadata — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `securityUpdateEligible` | boolean | Whether this file is eligible for Google's link-share security update. | No | Google's security initiative to require resource keys |
| `securityUpdateEnabled` | boolean | Whether the security update (resource key requirement) is currently enabled for this file. | No | |

### files.labelInfo — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `labels` | array of Label | Labels applied to the file. | Output only; nullable | Requires `includeLabels` query parameter |

(The Label object schema depends on workspace-specific label definitions and is not fully documented in the public Drive API reference; it contains `id`, `revisionId`, and `fields` with values keyed by field ID.)

### files.imageMediaMetadata — sub-object (image files only)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `width` | integer | Image width in pixels | Optional | |
| `height` | integer | Image height in pixels | Optional | |
| `rotation` | integer | Number of 90-degree clockwise rotations applied | Optional | |
| `location` | object | GPS location embedded in EXIF | Optional; nullable | |
| `location.latitude` | number | Latitude in degrees | Optional | |
| `location.longitude` | number | Longitude in degrees | Optional | |
| `location.altitude` | number | Altitude in meters | Optional | |
| `time` | string | Date/time from EXIF `DateTime` tag | Optional | Not RFC 3339; raw EXIF format |
| `cameraMake` | string | Camera manufacturer from EXIF | Optional | |
| `cameraModel` | string | Camera model from EXIF | Optional | |
| `exposureTime` | number | Exposure time in seconds | Optional | |
| `aperture` | number | Aperture f-number | Optional | |
| `flashUsed` | boolean | Whether flash was used | Optional | |
| `focalLength` | number | Focal length in millimeters | Optional | |
| `isoSpeed` | integer | ISO speed | Optional | |
| `meteringMode` | string | EXIF metering mode | Optional | |
| `sensor` | string | EXIF sensor type | Optional | |
| `exposureMode` | string | EXIF exposure mode | Optional | |
| `colorSpace` | string | EXIF color space | Optional | |
| `whiteBalance` | string | EXIF white balance setting | Optional | |
| `exposureBias` | number | EXIF exposure bias in APEX value | Optional | |
| `maxApertureValue` | number | APEX max aperture value | Optional | |
| `subjectDistance` | integer | Subject distance in meters | Optional | |
| `lens` | string | Lens make/model | Optional | |

### files.videoMediaMetadata — sub-object (video files only)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `width` | integer | Video width in pixels | Optional | |
| `height` | integer | Video height in pixels | Optional | |
| `durationMillis` | string (int64) | Video duration in milliseconds | Optional | Integer encoded as string |

### files.capabilities — sub-object (all booleans, output only)

| Field | What it means |
|---|---|
| `canEdit` | Can the user edit file content |
| `canCopy` | Can the user copy the file |
| `canDelete` | Can the user delete the file |
| `canDownload` | Can the user download the file |
| `canRename` | Can the user rename the file |
| `canTrash` | Can the user move the file to trash |
| `canUntrash` | Can the user restore the file from trash |
| `canComment` | Can the user add comments |
| `canReadRevisions` | Can the user access the revisions resource |
| `canShare` | Can the user change sharing settings |
| `canModifyContent` | Can the user modify file content |
| `canAddChildren` | Can the user add children (folders only) |
| `canListChildren` | Can the user list children (folders only) |
| `canRemoveChildren` | Can the user remove children (folders only) |
| `canDeleteChildren` | Can the user delete children (folders only) |
| `canTrashChildren` | Can the user trash children (folders only) |
| `canMoveItemWithinDrive` | Can the user move the file within its current drive |
| `canMoveItemOutOfDrive` | Can the user move the file to a different drive |
| `canMoveChildrenWithinDrive` | Can the user move children within the drive (folders only) |
| `canMoveChildrenOutOfDrive` | Can the user move children to another drive (folders only) |
| `canAddMyDriveParent` | Can the user add a parent folder without removing another |
| `canRemoveMyDriveParent` | Can the user remove a parent without adding another |
| `canAddFolderFromAnotherDrive` | Can the user add a folder from another drive |
| `canChangeCopyRequiresWriterPermission` | Can the user change the copy/download restriction |
| `canReadDrive` | Can the user read the Shared Drive containing this file |
| `canReadLabels` | Can the user read labels on the file |
| `canModifyLabels` | Can the user modify labels on the file |
| `canModifyEditorContentRestriction` | Can the user add/modify editor content restrictions |
| `canModifyOwnerContentRestriction` | Can the user add/modify owner content restrictions |
| `canRemoveContentRestriction` | Can the user remove a content restriction |
| `canChangeSecurityUpdateEnabled` | Can the user change the link-share security update flag |
| `canAcceptOwnership` | Whether the user is the pending new owner of the file |
| `canDisableInheritedPermissions` | Can the user disable inherited permissions |
| `canEnableInheritedPermissions` | Can the user re-enable inherited permissions |
| `canChangeItemDownloadRestriction` | Can the user change download restrictions |
| `canStartApproval` | Can the user start an approval workflow on the file |

### files.contentHints — sub-object (write-only; never in responses)

| Field | Type | Description |
|---|---|---|
| `indexableText` | string | Additional plain or HTML text (max 128 KB) indexed for full-text search but not stored in the file |
| `thumbnail.image` | bytes | URL-safe Base64 encoded thumbnail image to use instead of the auto-generated one |
| `thumbnail.mimeType` | string | MIME type of the provided thumbnail |

**Our stored payload vs. full API:** our `integration_raw` records for `files` contain only: `id`, `name`, `mimeType`, `description`, `createdTime`, `modifiedTime`, `shared`, `starred`, `trashed`, `webViewLink`, and `owners[].displayName`. All other fields listed above are returned by the real API but not currently stored.

**Edge cases & exceptions (files):**
- **Google Workspace native files** (Docs, Sheets, Slides, etc.) have no `size`, `md5Checksum`, `sha1Checksum`, `sha256Checksum`, `webContentLink`, or `headRevisionId`. They are exported via `exportLinks` in specific formats (PDF, DOCX, XLSX, etc.). Attempting a binary download on these returns a 403.
- **Folders** (`mimeType = application/vnd.google-apps.folder`) have no content, no checksums, no size, and cannot be exported. `webContentLink` is absent.
- **Shortcuts** (`mimeType = application/vnd.google-apps.shortcut`) are Files whose target is described in `shortcutDetails`. They appear in the parent folder's listing and have their own `id` separate from the target's `id`.
- **Shared Drive files** never have `owners`; `ownedByMe` is always `false`. The `driveId` field indicates the Shared Drive. Moving files into a Shared Drive transfers ownership to the drive.
- **`modifiedTime` is writable**: it can be set by uploaders to preserve the original file modification time, which means it is not necessarily a reliable server-assigned timestamp. Our cursor uses it because it is the only filterable datetime field.
- **Trashed files** are still returned in `files.list` unless `trashed=false` is added to the `q` filter. Purged files are no longer listed.
- **`permissions` field** is not returned by default in `files.list`; requires explicit `fields` expansion or a separate `permissions.list` call.
- **`capabilities` field** is not returned by default; requires `fields=capabilities`.
- **`appProperties`** are scoped per requesting OAuth client; different apps see different sets.
- **`properties`** key-value map has limits: max 30 entries, max 124 bytes total per key+value pair.
- **`exportLinks`** are short-lived and require auth. They redirect through Google's auth before serving the file content.
- **`resourceKey`**: some files shared via link require this key in the `X-Goog-Drive-Resource-Keys` request header to access. The key is embedded in the sharing URL.
- **`clientEncryptionDetails`**: only present in Google Workspace environments with CSE (Client-side Encryption) enabled at the admin level. Not visible in consumer Drive.
- **`labelInfo`**: requires passing `includeLabels=<labelId1>,<labelId2>` in the request. Labels are workspace-admin-defined; their field schemas are dynamic.
- **`imageMediaMetadata.time`** is raw EXIF format (`YYYY:MM:DD HH:MM:SS`), not RFC 3339 — different from all other datetime fields.
- **`size` is int64 encoded as a string** (JSON number overflow prevention). Same for `quotaBytesUsed`, `thumbnailVersion`, `version`, `videoMediaMetadata.durationMillis`.
- **Deleted/tombstoned files**: when a file is permanently deleted, it disappears from listings entirely. Hard-delete signals are only available via the `changes` stream.
- **`files.list` response fields**: `kind` (`"drive#fileList"`), `files[]`, `nextPageToken` (absent at end), `incompleteSearch` (boolean; `true` if not all drives were searched, e.g. missing permissions on some shared drives).

**Source:** https://developers.google.com/drive/api/reference/rest/v3/files

---

## drives  —  `GET https://www.googleapis.com/drive/v3/drives`

A Drive (formerly Team Drive) is a Shared Drive — a collaborative workspace owned by an organisation rather than an individual user. Files inside a Shared Drive are owned by the Drive itself, not by the users who created them, meaning files persist when users leave. The `drives.list` endpoint returns all Shared Drives accessible to the authenticated user. The `drives` stream in our catalog is `full_refresh` (no incremental cursor — Shared Drives change rarely). **Note: our `integration_raw` has 0 rows for the `drives` stream in the sample database** — the stream exists in the catalog but was not populated in the test dataset.

### drives — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | The ID of the Shared Drive. Also the ID of the top-level folder of the drive (both are the same value). | No (output only) | Opaque Drive ID | Primary key; used in `files.list` via `driveId` parameter |
| `kind` | string | Resource type discriminator. Always `"drive#drive"`. | No (output only) | `"drive#drive"` | |
| `name` | string | The display name of the Shared Drive as set by the organiser. | Optional (writable) | Free text | |
| `colorRgb` | string | The accent colour of the Shared Drive as an RGB hex string. | Optional (writable); nullable | e.g. `"#00BCD4"` | Must be a value from a supported palette; unsupported values are rounded to the nearest |
| `themeId` | string | An identifier for the visual theme (determines background image and colour). | Optional (writable); nullable | Opaque theme ID string | Setting `themeId` also sets `backgroundImageLink` and `colorRgb` |
| `backgroundImageLink` | string | A short-lived link to the background image of the Shared Drive. | Output only (optional); nullable | HTTPS URL | Expires; do not cache long-term |
| `backgroundImageFile` | object | Write-only specification for setting a custom background image. | Write only | See sub-object below | Never returned in responses |
| `createdTime` | string | RFC 3339 timestamp of when the Shared Drive was created. | Output only | RFC 3339 datetime | Immutable |
| `hidden` | boolean | Whether the Shared Drive is hidden from the default view in the Drive UI. | Optional (writable) | `true` / `false` | Useful for admin-managed internal drives |
| `orgUnitId` | string | The organisational unit (Google Workspace OU) this drive belongs to. | Output only; nullable | Opaque OU ID | Only present in Workspace environments with OU management |
| `restrictions` | object | Policy settings controlling access and sharing within the drive. | Optional (writable); nullable | See sub-object below | |
| `capabilities` | object | Per-user boolean flags for allowed actions on the drive. | Output only; nullable | See sub-object below | |

### drives.backgroundImageFile — sub-object (write-only)

| Field | Type | Description | Notes |
|---|---|---|---|
| `id` | string | The Google Drive File ID of the image to use as background. | Must be an image file accessible to the service account |
| `xCoordinate` | number | X coordinate (0.0–1.0) of the upper-left corner of the crop area. | |
| `yCoordinate` | number | Y coordinate (0.0–1.0) of the upper-left corner of the crop area. | |
| `width` | number | Width (0.0–1.0) of the cropped area. An 80:9 aspect ratio is applied. | |

### drives.restrictions — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `copyRequiresWriterPermission` | boolean | If `true`, readers and commenters cannot copy, print, or download any file in the drive. | Optional (writable) | Overrides per-file setting |
| `domainUsersOnly` | boolean | If `true`, only users in the same Google Workspace domain can access the drive. | Optional (writable) | |
| `driveMembersOnly` | boolean | If `true`, only members of the drive can access files in it (not others in the domain). | Optional (writable) | |
| `adminManagedRestrictions` | boolean | If `true`, only a Workspace admin can change the drive's restrictions. | Optional (writable) | |
| `sharingFoldersRequiresOrganizerPermission` | boolean | If `true`, only organizers can share folders within the drive. | Optional (writable) | |
| `downloadRestriction` | object (DownloadRestriction) | Download/copy restrictions at the drive level (see `files.downloadRestrictions` for the DownloadRestriction type). | Optional; nullable | |

### drives.capabilities — sub-object (all booleans, output only)

| Field | What it means |
|---|---|
| `canAddChildren` | Can add files/folders to the drive |
| `canComment` | Can comment on files in the drive |
| `canCopy` | Can copy files in the drive |
| `canDeleteDrive` | Can delete the Shared Drive |
| `canDownload` | Can download files from the drive |
| `canEdit` | Can edit files in the drive |
| `canListChildren` | Can list the contents of the drive |
| `canManageMembers` | Can add/remove members and change roles |
| `canReadRevisions` | Can read revisions of files in the drive |
| `canRename` | Can rename files in the drive |
| `canRenameDrive` | Can rename the Shared Drive itself |
| `canChangeDriveBackground` | Can change the background image of the drive |
| `canShare` | Can share files in the drive |
| `canChangeCopyRequiresWriterPermissionRestriction` | Can change the copy restriction |
| `canChangeDomainUsersOnlyRestriction` | Can change the domain-only restriction |
| `canChangeDriveMembersOnlyRestriction` | Can change the drive-members-only restriction |
| `canChangeSharingFoldersRequiresOrganizerPermissionRestriction` | Can change the folder-sharing restriction |
| `canResetDriveRestrictions` | Can reset all restrictions to defaults |
| `canDeleteChildren` | Can delete children from the drive |
| `canTrashChildren` | Can trash children within the drive |
| `canChangeDownloadRestriction` | Can change the download restriction |

**drives.list response fields:** `kind` (`"drive#driveList"`), `drives[]`, `nextPageToken` (absent at end of list).

**drives.list query parameters:**
- `pageSize` (integer): max drives per page
- `pageToken` (string): pagination continuation token
- `q` (string): query string; searchable fields include `name`, `createdTime`, `hidden`, `memberCount`, `organizerCount`, `orgUnitId`; most require `useDomainAdminAccess=true`
- `useDomainAdminAccess` (boolean): returns all drives in the domain when `true` (domain admin only)

**Edge cases & exceptions (drives):**
- **Shared Drives are only returned** if the authenticated user (or service account) is a member, unless `useDomainAdminAccess=true` is set. A service account without DWD or domain admin rights will see an empty list.
- **`backgroundImageLink` is short-lived** and should not be stored as a permanent URL.
- **`restrictions` can only be modified by organizers or admins**, depending on whether `adminManagedRestrictions=true`.
- **`orgUnitId`** is only present in Google Workspace accounts and requires admin scope to interpret.
- **Shared Drive file ownership**: when a file is moved into a Shared Drive, ownership transfers to the drive. The original user's `owners[]` field changes to reflect the drive's identity.
- **Personal Drive ("My Drive") is not a `drives` object** — it is the user's root folder returned by `files.get('root')` and has no entry in `drives.list`.
- **Deletion**: deleting a Shared Drive requires `canDeleteDrive=true` and typically requires the drive to be empty first.
- **`themeId` is opaque**: there is no public endpoint listing valid theme IDs; they must be discovered from the UI or from other Drive objects.

**Source:** https://developers.google.com/drive/api/reference/rest/v3/drives

---

## permissions  —  `GET https://www.googleapis.com/drive/v3/files/{fileId}/permissions`

A Permission represents a single access grant to a file or Shared Drive, linking a grantee (user, group, domain, or anyone) to a role (reader, commenter, writer, fileOrganizer, organizer, owner). Permissions are file-scoped; for Shared Drive files, some permissions are inherited from the drive itself (these have `inherited=true` in `permissionDetails`). The stream is `full_refresh` per file — there is no incremental cursor for permissions; they are re-fetched per file as needed. Our pipeline fetches permissions via N+1 fan-out over files. **Our stored payloads contain:** `id`, `displayName`, `emailAddress`, `role`, `type`.

### permissions — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Opaque identifier for this permission. For `type=user`, this is the user's Google ID (permissionId). For `type=anyone`, it is always `"anyoneWithLink"`. | No | Opaque string | Primary key for permissions operations |
| `kind` | string | Resource type discriminator. Always `"drive#permission"`. | No | `"drive#permission"` | Output only |
| `displayName` | string | Human-readable name of the grantee. For `type=user` this is the user's full name; for `type=group` it is the group name; for `type=domain` it is the domain name; for `type=anyone` it is `"Anyone"` or `"Anyone with the link"`. | Output only; nullable | Free text | |
| `type` | string | The type of grantee this permission applies to. | No | Enum: `user`, `group`, `domain`, `anyone` | `anyone` = any user with the link |
| `role` | string | The access level granted. | No | Enum: `owner`, `organizer`, `fileOrganizer`, `writer`, `commenter`, `reader` | `organizer` and `fileOrganizer` are Shared Drive-only roles |
| `emailAddress` | string | The email address of the user or group grantee. | Output only; nullable | Email address string | Present for `type=user` and `type=group`; absent for `type=domain` and `type=anyone` |
| `domain` | string | The domain name this permission applies to. | Output only; nullable | Domain string (e.g. `"example.com"`) | Present only for `type=domain` |
| `photoLink` | string | URL to the grantee's profile photo. | Output only; nullable | HTTPS URL | Present only for `type=user` |
| `allowFileDiscovery` | boolean | Whether the file is discoverable via search for this grantee. | Optional (writable); nullable | `true` / `false` | Only relevant for `type=domain` and `type=anyone` |
| `expirationTime` | string | RFC 3339 timestamp of when this permission expires and is automatically removed. | Optional (writable); nullable | RFC 3339 datetime | Only writable for `type=user` and `type=group` on non-owner permissions; owner permissions cannot expire |
| `deleted` | boolean | Whether the account associated with this permission has been deleted from Google. The permission still exists but points to a deleted account. | Output only; nullable | `true` / `false` | |
| `view` | string | The view scope of this permission. Only writable to `"published"` for published files. | Optional (writable); nullable | Enum: `published`, `metadata` | |
| `pendingOwner` | boolean | Whether the user is a pending owner (an ownership transfer has been initiated but not yet accepted). | Output only; nullable | `true` / `false` | |
| `inheritedPermissionsDisabled` | boolean | Whether inherited permissions are disabled for this file, making only direct permissions effective. | Output only; nullable | `true` / `false` | Shared Drive files only |
| `permissionDetails` | array of PermissionDetail | Detailed breakdown of permission inheritance for Shared Drive files. | Output only; nullable | See sub-object below | Shared Drive files only; not returned by default |
| `teamDrivePermissionDetails` | array | **Deprecated.** Use `permissionDetails`. | Output only; nullable | Same structure as `permissionDetails` | |

### permissions.permissionDetails[] — sub-object (Shared Drive files only)

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `permissionType` | string | Whether this is a direct file permission or a drive member permission. | No | Enum: `file`, `member` |
| `inheritedFrom` | string | The ID of the item (folder or drive) from which this permission is inherited. | Output only; nullable | Absent for `permissionType=file` |
| `role` | string | The role granted by this detail. | No | Enum: `owner`, `organizer`, `fileOrganizer`, `writer`, `commenter`, `reader` |
| `inherited` | boolean | Whether this permission is inherited from a parent. | No | If `true`, `inheritedFrom` is set |

**permissions.list response fields:** `kind` (`"drive#permissionList"`), `permissions[]`, `nextPageToken` (absent at end).

**permissions.list query parameters:**
- `fileId` (path, required): The file or Shared Drive ID
- `pageSize` (integer): max permissions per page
- `pageToken` (string): pagination continuation token
- `supportsAllDrives` (boolean): must be `true` to work with Shared Drive files; old default `false` silently returns empty for Shared Drives
- `useDomainAdminAccess` (boolean): issue as domain admin to see all permissions
- `includePermissionsForView` (string): pass `"published"` to include published-view permissions

**Edge cases & exceptions (permissions):**
- **`role` enum for Shared Drives vs My Drive**: `organizer` and `fileOrganizer` roles exist only in Shared Drives. `owner` is not a valid role for permissions in Shared Drives (ownership is the drive itself).
- **`type=anyone` id**: the permission ID for a public link is always `"anyoneWithLink"`, not a unique opaque ID. There can only be one `anyone` permission per file.
- **`permissionDetails`** is only populated for Shared Drive files and only when `supportsAllDrives=true`. My Drive files have no `permissionDetails`.
- **`expirationTime`**: ownership permissions cannot expire. Expiration is only valid for `reader`, `commenter`, and `writer` roles on users and groups.
- **Inherited permissions**: for files in a Shared Drive, some listed permissions are inherited from the drive or parent folders. The `inherited` field in `permissionDetails` distinguishes them. When `inheritedPermissionsDisabled=true` on the file, inherited permissions still appear in the list but are not effective.
- **`deleted=true`**: the permission record still exists in Drive even though the Google account was deleted. The permission grants no actual access since the account is gone.
- **`pendingOwner=true`**: occurs during an ownership transfer initiated with `POST /permissions` using `transferOwnership=true`. The new owner must accept.
- **N+1 cost**: our pipeline fans out permissions fetches per file ID. At scale (100 files = 100 API calls minimum, more if paginated). Rate limits apply.
- **`supportsAllDrives` must be `true`**: failing to set this when working with Shared Drive files causes the API to return a 403 or empty result, silently ignoring the file.

**Source:** https://developers.google.com/drive/api/reference/rest/v3/permissions

---

## changes  —  `GET https://www.googleapis.com/drive/v3/changes`

The Changes resource is Drive's CDC (Change Data Capture) feed. It provides a paginated, ordered log of all mutations (creates, updates, deletes, moves, permission changes) to files and Shared Drives visible to the authenticated user. The stream uses a **two-token cursor system**: `nextPageToken` paginates within a single sync run; `newStartPageToken` is persisted and becomes the starting `pageToken` for the next incremental sync run. There is no standalone stable `id` per change — the catalog note that `id` maps to `(fileId, time)` compound. **Our stored payload fields (which appear to be revision-shaped, not change-shaped):** `id`, `mimeType`, `modifiedTime`, `keepForever`, `lastModifyingUser.displayName`. This suggests our stored `changes` payloads are actually revision objects incorrectly stored under the `changes` stream — the true Change API response shape is different from what is stored.

### changes — top-level fields (full API Change resource)

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `kind` | string | Resource type discriminator. Always `"drive#change"`. | No | `"drive#change"` | Output only |
| `changeType` | string | Whether this change was to a file or a Shared Drive. | No | Enum: `file`, `drive` | Prefer over deprecated `type` field |
| `type` | string | **Deprecated.** Use `changeType`. | Output only; nullable | Was the same enum as `changeType` | |
| `time` | string | RFC 3339 timestamp of when this change occurred. | No | RFC 3339 datetime | Precision to milliseconds |
| `removed` | boolean | Whether the file or Shared Drive has been removed from the changes list — either because it was deleted or because the user lost access. | No | `true` / `false` | When `true`, the `file` or `drive` objects may be absent or partial |
| `fileId` | string | The ID of the file that changed. | No (when `changeType=file`) | Opaque Drive file ID | Present when `changeType=file` |
| `file` | object (File) | The updated state of the file. Only present when `changeType=file` and `removed=false`. | Output only; nullable | Full File resource | See `files` section for complete field list |
| `driveId` | string | The ID of the Shared Drive associated with this change. | Output only; nullable | Opaque Drive ID | Present when `changeType=drive` or when the changed file is in a Shared Drive |
| `drive` | object (Drive) | The updated state of the Shared Drive. Only present when `changeType=drive` and the user is still a member and the drive was not deleted. | Output only; nullable | Full Drive resource | See `drives` section |
| `teamDriveId` | string | **Deprecated.** Use `driveId`. | Output only; nullable | | |
| `teamDrive` | object | **Deprecated.** Use `drive`. | Output only; nullable | | |

### changes — two-token pagination (ChangeList response)

| Field | Type | Description | Notes |
|---|---|---|---|
| `kind` | string | Always `"drive#changeList"` | |
| `changes[]` | array of Change | The list of changes in this page | May be empty if no changes since the last page token |
| `nextPageToken` | string | Continuation token for the next page within the current sync run. Absent when at the end of available changes. | **Within-run** token; not persisted between runs |
| `newStartPageToken` | string | The token to start from for the **next** incremental sync run. Present only when `nextPageToken` is absent (i.e., you've consumed all available changes). | **Between-run** token; must be persisted as the cursor |

### changes — changes.list query parameters

| Parameter | Type | Description | Notes |
|---|---|---|---|
| `pageToken` | string | Required. The start page token from a prior `changes.getStartPageToken` call or a prior `newStartPageToken`. | Mandatory; use `changes.getStartPageToken` for the initial token |
| `driveId` | string | ID of a Shared Drive to restrict changes to. | Optional |
| `includeCorpusRemovals` | boolean | If `true`, include changes that describe file removal from the change list (access loss, deletion). Default `false`. | |
| `includeItemsFromAllDrives` | boolean | If `true`, include changes from My Drive and all accessible Shared Drives. | Required `true` for Shared Drive coverage |
| `includeRemoved` | boolean | If `true`, include changes marking items as removed. | Needed to detect deletes |
| `pageSize` | integer | Max changes per page. | |
| `restrictToMyDrive` | boolean | If `true`, only return changes to My Drive (not Shared Drives). | |
| `spaces` | string | Comma-separated spaces: `drive`, `appDataFolder`. | |
| `supportsAllDrives` | boolean | Must be `true` to receive Shared Drive changes. | |
| `includePermissionsForView` | string | Additional permission view: `"published"`. | |
| `includeLabels` | string | Comma-separated label IDs to include `labelInfo` in embedded File objects. | |

**Edge cases & exceptions (changes):**
- **Two-token cursor is not declaratively expressible** in dlt's `rest_api_source` — it requires a custom `@dlt.resource`. The within-run `nextPageToken` paginates the current fetch; the between-run `newStartPageToken` is what becomes the next run's `pageToken`. These are semantically different and must be handled separately.
- **No standalone change `id`**: the catalog field `id` is incorrect — changes have `fileId` + `time` as a logical compound key. Our stored payloads with an `id` field that looks like a revision ID suggest our `changes` data is mislabelled revision data.
- **`removed=true` changes**: when a file is deleted or the user loses access, the change record has `removed=true` and the `file` field is absent or contains only the `id`. This is the only delete/access-revocation signal in the polling API.
- **`pageToken` required from the start**: `changes.list` requires a valid page token. On first sync, `changes.getStartPageToken` (`GET /drive/v3/changes/startPageToken`) must be called first to obtain the initial token. There is no way to list changes without a valid token.
- **`newStartPageToken` is only present when `nextPageToken` is absent**: they are mutually exclusive. Clients must loop until `nextPageToken` is absent, then save `newStartPageToken`.
- **`includeItemsFromAllDrives=true` required** for Shared Drive changes; otherwise only My Drive changes are returned.
- **Token expiry**: page tokens can become invalid if the Drive service restores to an older state (rare). In this case a new `startPageToken` must be obtained, meaning change history since the last token is lost.
- **Quota**: Changes is one of the higher-quota endpoints; each page counts as one request against the Drive API quota (by default 20,000 requests/100 seconds per user).
- **`file` embedded object**: when present, this is a full File resource. It may contain the same subset of fields as a `files.list` response (depends on `fields` parameter).

**Source:** https://developers.google.com/drive/api/reference/rest/v3/changes, https://developers.google.com/drive/api/reference/rest/v3/changes/list

---

## revisions  —  `GET https://www.googleapis.com/drive/v3/files/{fileId}/revisions`

A Revision represents a saved historical version of a file's content. Revisions are created automatically by Drive; users can also explicitly "keep" a revision to prevent it from being auto-purged. For binary files, each save creates a new revision. For Google Workspace native files (Docs, Sheets, Slides), revisions represent significant edits. Revisions are scoped to a `fileId` — there is no global revisions list endpoint. Our pipeline fetches revisions via N+1 fan-out over file IDs. The stream is `full_refresh` per file. **Our stored payloads contain:** `id`, `mimeType`, `modifiedTime`, `keepForever`, `lastModifyingUser.displayName`.

### revisions — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Opaque identifier for this revision. | No (output only) | Opaque string (can be a large integer as string, e.g. `"47"`) | Primary key; stable for the lifetime of the revision |
| `kind` | string | Resource type discriminator. Always `"drive#revision"`. | No (output only) | `"drive#revision"` | |
| `mimeType` | string | The MIME type of this revision's content. For Google Workspace files, this is the Google-specific type. | No (output only) | Same enum as `files.mimeType` | Matches the file's `mimeType` at time of revision creation |
| `modifiedTime` | string | RFC 3339 timestamp of the last modification to this revision. | No (output only) | RFC 3339 datetime | **Stored in our payloads** |
| `keepForever` | boolean | Whether this revision is set to be kept forever and not auto-purged. Max 200 pinned revisions per file. | Optional (writable) | `true` / `false` | **Stored in our payloads**; settable via `PATCH /revisions/{revisionId}` |
| `published` | boolean | Whether this revision is published (Docs Editors files only). | Optional (writable) | `true` / `false` | Only meaningful for Google Workspace native files |
| `publishAuto` | boolean | Whether subsequent revisions are automatically published (Docs Editors files only). | Optional (writable) | `true` / `false` | |
| `publishedOutsideDomain` | boolean | Whether the published revision is accessible to users outside the domain (Docs Editors files only). | Optional (writable) | `true` / `false` | |
| `publishedLink` | string | URL to the publicly-accessible published version of this revision. | Output only; nullable | HTTPS URL | Only present when `published=true` |
| `md5Checksum` | string | MD5 checksum of this revision's content (binary files only). | Output only; nullable | Hex-encoded MD5 | Absent for Google Workspace native revisions |
| `size` | string (int64) | Size of this revision's content in bytes. | Output only; nullable | Integer as string, in bytes | Absent for Google Workspace native revisions |
| `originalFilename` | string | The original filename of the uploaded content that created this revision. | Output only; nullable | Free text | Binary file uploads only |
| `lastModifyingUser` | object (User) | The user who last modified this revision. | Output only; nullable | See User sub-object in `files` section | **Stored in our payloads** (only `displayName`) |
| `exportLinks` | object (map) | Map from export MIME type to download URL for Google Workspace revisions. | Output only; nullable | Keys are MIME types; values are HTTPS URLs | Only present for Google Workspace native revision types |

**revisions.list response fields:** `kind` (`"drive#revisionList"`), `revisions[]`, `nextPageToken` (absent at end; revision lists may be incomplete for high-frequency files).

**revisions.list query parameters:**
- `fileId` (path, required): the file whose revisions to list
- `pageSize` (integer): max revisions per page
- `pageToken` (string): pagination continuation token

**Edge cases & exceptions (revisions):**
- **Google Workspace native files**: have no `md5Checksum`, `size`, or `originalFilename` in revision objects. They do have `exportLinks`. Content download of a specific revision requires using the export URL with the revision's `modifiedTime` as an implicit identifier.
- **Binary files**: have `md5Checksum` and `size` but no `publishedLink`, `published`, or `publishAuto`.
- **Auto-purge**: Drive automatically deletes non-`keepForever` revisions after 30 days or when the file exceeds 100 revisions. Only the most recent revision and any pinned (`keepForever=true`) revisions survive past this threshold. Fetching revisions for a high-traffic file may return an incomplete list.
- **Max 200 pinned revisions per file**: attempting to pin a 201st revision fails with a 400 error.
- **`published` is Google Workspace native-file-only**: setting `published=true` on a binary file revision is ignored or errors.
- **`id` as large integer string**: our stored payloads show revision IDs like `"47"`, `"18"`, `"34"` — small integers; these are auto-incremented version numbers (not UUIDs) for Docs/Sheets/Slides. For binary uploaded files, the revision ID may be a different opaque format.
- **`lastModifyingUser.emailAddress` and `.permissionId` are absent**: per API documentation, these sub-fields are not populated on revision objects (same privacy restriction as Comments).
- **Revision list completeness**: for Google Workspace files with a very large edit history, the revisions list endpoint may be truncated even after consuming all pages. The API documentation explicitly warns that "revision lists might be incomplete for files with a large revision history."
- **N+1 fan-out cost**: revisions must be fetched per file. 100 files = 100 API calls minimum.
- **No incremental filter**: there is no `since` or `modifiedTime` filter for `revisions.list`. All revisions of all files must be fetched on every sync, making this a `full_refresh` per file.

**Source:** https://developers.google.com/drive/api/reference/rest/v3/revisions

---

## comments  —  `GET https://www.googleapis.com/drive/v3/files/{fileId}/comments`

A Comment is a threaded annotation attached to a specific location or selection in a file. Comments contain a `content` text body, an `anchor` pointing to the document location, and an `author`. Replies to a comment are sub-objects nested in the `replies[]` array. Comments and replies support `resolved` state. The stream is incremental with `modifiedTime` as the cursor, filterable server-side via `startModifiedTime`. Comments are scoped to a `fileId` — there is no global comments list. Our pipeline fetches comments via N+1 fan-out over file IDs. **Our stored payloads contain:** `id`, `content`, `createdTime`, `modifiedTime`, `resolved`, `author.displayName`.

### comments — top-level fields

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Opaque unique identifier for this comment within the file. | No (output only) | Opaque alphanumeric string (e.g. `"bf9fbdd1d11643c7b322"`) | Primary key |
| `kind` | string | Resource type discriminator. Always `"drive#comment"`. | No (output only) | `"drive#comment"` | |
| `createdTime` | string | RFC 3339 timestamp of when the comment was created. | No (output only) | RFC 3339 datetime | **Stored in our payloads** |
| `modifiedTime` | string | RFC 3339 timestamp of the last time this comment or any of its replies was modified. | No (output only) | RFC 3339 datetime | **Stored in our payloads**; used as **incremental cursor** via `startModifiedTime` |
| `content` | string | The plain-text content of the comment as entered by the author. Used for setting the content; `htmlContent` is the display version. | Optional (writable); nullable | Free text | **Stored in our payloads** |
| `htmlContent` | string | The comment content rendered with HTML formatting. | Output only | HTML string | Not stored in our payloads |
| `author` | object (User) | The user who authored the comment. Note: `emailAddress` and `permissionId` are deliberately not populated per the API spec. | No (output only) | See User sub-object; restricted | **Stored in our payloads** (only `displayName`) |
| `deleted` | boolean | Whether this comment has been deleted. A deleted comment has empty `content` and `htmlContent`. | Output only | `true` / `false` | Deleted comments are still returned if `includeDeleted=true` |
| `resolved` | boolean | Whether this comment thread has been resolved by one of its replies. | Output only | `true` / `false` | **Stored in our payloads** |
| `anchor` | string | A JSON-serialised string describing the region of the document this comment is anchored to. Format is file-type-specific. | Optional (writable); nullable | JSON string | Present for Docs, Sheets, Slides; absent for files with no selectable content |
| `quotedFileContent` | object | The document content that was highlighted/selected when the comment was created. | Optional; nullable | See sub-object below | |
| `assigneeEmailAddress` | string | The email address of the user this comment is assigned to, if any. | Output only; nullable | Email address | Absent if no assignee |
| `mentionedEmailAddresses` | array of string | Email addresses of users @mentioned in this comment. | Output only | Array of email strings | Empty array if no mentions |
| `replies` | array of Reply | All replies to this comment in chronological order. | Output only | Array of Reply objects; see sub-object below | Embedded in the response; not paginated separately in `comments.get`; for `comments.list` requires `fields=comments(replies)` |

### comments.quotedFileContent — sub-object

| Field | Type | Description | Nullable / Optional | Notes |
|---|---|---|---|---|
| `mimeType` | string | MIME type of the quoted content (e.g. `"text/plain"`) | Optional; nullable | |
| `value` | string | The quoted text or content. Interpreted as plain text when set via API. | Optional; nullable | May be truncated for large selections |

### comments.author — User sub-object (restricted)

| Field | Type | Description | Notes |
|---|---|---|---|
| `kind` | string | Always `"drive#user"` | |
| `displayName` | string | Full name of the comment author | The only field reliably populated in our stored data |
| `photoLink` | string | URL to profile photo | May be present in live API responses |
| `me` | boolean | Whether this is the authenticated user | |
| `permissionId` | string | **Deliberately not populated** per Drive API docs for comment/reply authors | Privacy restriction |
| `emailAddress` | string | **Deliberately not populated** per Drive API docs for comment/reply authors | Privacy restriction |

### comments.replies[] — Reply sub-object

Each Reply is an individual response within a comment thread.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Opaque unique identifier for this reply. | No (output only) | Opaque alphanumeric string | Primary key within the comment |
| `kind` | string | Always `"drive#reply"`. | No (output only) | `"drive#reply"` | |
| `createdTime` | string | RFC 3339 timestamp of when the reply was created. | Output only | RFC 3339 datetime | |
| `modifiedTime` | string | RFC 3339 timestamp of the last modification to this reply. | Output only | RFC 3339 datetime | |
| `content` | string | Plain-text content of the reply. Required if `action` is not set. | Optional (writable); nullable | Free text | Empty string when deleted |
| `htmlContent` | string | The reply content with HTML formatting. | Output only | HTML string | |
| `action` | string | The action this reply performed on the parent comment thread. | Optional (writable); nullable | Enum: `resolve`, `reopen` | When set, `content` may be omitted |
| `author` | object (User) | Author of the reply. Same privacy restrictions as `comments.author` — `emailAddress` and `permissionId` are not populated. | Output only | User object (restricted) | |
| `deleted` | boolean | Whether this reply has been deleted. Deleted replies have no `content`. | Output only | `true` / `false` | |
| `assigneeEmailAddress` | string | The email address of the user this reply assigns the comment to. | Output only; nullable | Email address | |
| `mentionedEmailAddresses` | array of string | Email addresses @mentioned in this reply. | Output only | Array of email strings | |

**comments.list response fields:** `kind` (`"drive#commentList"`), `comments[]`, `nextPageToken` (absent at end; valid for several hours but may become invalid if content changes).

**comments.list query parameters:**
- `fileId` (path, required): the file whose comments to retrieve
- `includeDeleted` (boolean): if `true`, return deleted comments (their `content` and `htmlContent` are empty); default `false`
- `pageSize` (integer): max comments per page
- `pageToken` (string): pagination continuation token
- `startModifiedTime` (string): RFC 3339; only return comments modified at or after this time — **server-side incremental filter** (this is the incremental cursor mechanism)

**OAuth scopes required:** one of `drive`, `drive.file`, `drive.meet.readonly`, `drive.readonly`.

**Edge cases & exceptions (comments):**
- **Author privacy**: `comments.author.emailAddress` and `comments.author.permissionId` are explicitly **not populated** by the Drive API (stated in official docs). Only `displayName`, `photoLink`, and `me` are available. This means comment authors cannot be definitively linked to permission records or email addresses through the comments API alone.
- **`anchor` is a JSON string**: it contains a JSON document (embedded as a string, not an object) describing the document selection. The format differs by file type (Docs uses a different anchor schema than Sheets). Parsing requires knowledge of the file type.
- **`replies[]` in list responses**: replies are not included by default in `comments.list`; they require explicit `fields=comments(replies,...)` expansion or a separate `replies.list` call per comment.
- **`resolved` is derived**: a comment's `resolved=true` state is set when one of its replies has `action=resolve`. It reverts to `false` if a reply with `action=reopen` is added.
- **Deleted comments**: when `deleted=true`, `content` and `htmlContent` are empty strings but the comment record still exists. To see deleted comments, pass `includeDeleted=true`.
- **`modifiedTime` advances on reply**: if a reply is added or edited, the parent comment's `modifiedTime` is updated. This means the incremental cursor on `modifiedTime` naturally captures reply activity.
- **N+1 fan-out**: comments are per-file; fetching comments for 100 files requires 100+ API calls (plus additional calls if paginated).
- **`nextPageToken` validity**: comment list page tokens "may become invalid if content changes" — safe to retry from the beginning of the file's comments if a token fails.
- **No replies pagination**: when fetching a single comment via `comments.get`, all replies are embedded. The `replies.list` endpoint exists separately for large reply threads.
- **`mentionedEmailAddresses`**: present in the API response but not stored in our payloads.
- **`quotedFileContent`**: the highlighted text from the document at the time of comment creation. This is stored at comment creation and is not updated if the document text is later edited.

**Source:** https://developers.google.com/drive/api/reference/rest/v3/comments, https://developers.google.com/drive/api/reference/rest/v3/replies

---

## Cross-object relationships & identifiers

| Relationship | How it's expressed | Stable? |
|---|---|---|
| File → parent folder | `file.parents[]` contains the folder's `file.id` | Stable until moved |
| File → Shared Drive | `file.driveId` = `drive.id` | Stable |
| Permission → file | `permissions.list` is scoped by `fileId` path param | N/A (implicit) |
| Permission → user identity | `permission.emailAddress` (for type=user) or `permission.permissionId` links to `user.permissionId` | Stable email; permissionId stable per user |
| Comment → file | `comments.list` scoped by `fileId`; no explicit `fileId` field in the Comment object itself | N/A (implicit) |
| Reply → comment | `reply` objects are embedded in `comment.replies[]` or accessed via `GET /comments/{commentId}/replies/{replyId}` | N/A (implicit nesting) |
| Revision → file | `revisions.list` scoped by `fileId`; no explicit `fileId` in the Revision object | N/A (implicit) |
| Change → file | `change.fileId` references the modified file's `file.id` | Stable |
| Change → drive | `change.driveId` references the affected `drive.id` | Stable |
| File → permissions | `file.permissionIds[]` lists all permission IDs; `file.permissions[]` (requires expansion) | Stable IDs |
| File → revisions | `file.headRevisionId` gives the most-recent revision | Changes on every save |

**Stable vs mutable identifiers:**
- `file.id`: permanently stable — does not change on rename, move, or copy destination.
- `drive.id`: stable.
- `permission.id`: stable for the lifetime of the permission grant.
- `comment.id`: stable within the file.
- `revision.id`: stable; but for Docs/Sheets/Slides revisions, the ID is an auto-incremented integer that makes sense only within that file.
- `file.name`: mutable — changes on rename.
- `file.parents[]`: mutable — changes on move.
- `file.webViewLink`: stable URL structure but content behind it changes.
- `file.thumbnailLink` / `exportLinks` values: short-lived URLs; expire.

---

## Integration-wide exceptions, gotchas & dynamic fields

### Service account & domain-wide delegation (DWD)
A service account without DWD can only see files it has been explicitly shared on. In a corporate Workspace environment, this means `files.list` and `drives.list` return empty or minimal results unless DWD is configured and the service account is impersonating a user who has broad Drive access. Silent empty results are the failure mode — the API returns HTTP 200 with an empty `files[]` array, not an error.

### `fields` parameter controls what is returned
The Drive API uses a **sparse fieldmask** system: by default, `files.list` returns only a small set of fields. The client must explicitly request additional fields via the `fields` query parameter (e.g. `fields=files(id,name,mimeType,modifiedTime,owners,permissions)`). Fields not in the mask are silently absent in the response. This is not an error — they are simply not populated. Our stored payloads reflect the `fields` mask used during the original data collection.

### Rate limits & quota
Drive API has a shared quota per project (by default 20,000 requests per 100 seconds per user; 1,000,000 per day per project). N+1 fan-out for comments, revisions, and permissions multiplies this cost rapidly. The `403 rateLimitExceeded` error triggers exponential backoff. There is no retry-after header — use exponential backoff with jitter.

### `supportsAllDrives` required for Shared Drives
Almost every write and many read operations on Shared Drive files require `supportsAllDrives=true` in the query. Without it, operations on Shared Drive items silently fail or return `403 teamDrivesFilesNotSupported`.

### Google Workspace native file downloads
Files with Google Workspace MIME types (`application/vnd.google-apps.*`) cannot be downloaded as binary content. They must be exported to an open format (PDF, DOCX, XLSX, etc.) using `files.export` or the `exportLinks` map. Attempting a direct binary download returns a 403.

### `properties` and `appProperties` — dynamic key-value maps
Both fields are per-file dictionaries with user/app-defined keys. Keys and values are strings. The API has no schema for these; any string key is valid up to the size limit (30 entries, 124 bytes per key+value). Our pipeline stores the full map object as-is in the payload.

### Deprecated fields (`teamDriveId`, `type`, `teamDrive`, `viewersCanCopyContent`)
Several fields carry legacy Team Drive names: `teamDriveId` (→ use `driveId`), `type` on Change (→ use `changeType`), `teamDrive` on Change (→ use `drive`), `teamDrivePermissionDetails` on Permission (→ use `permissionDetails`), `viewersCanCopyContent` on File (→ use `copyRequiresWriterPermission` with inverted semantics). These are still returned by the API but flagged as deprecated.

### Datetime format quirks
All Drive API datetime fields are RFC 3339 with UTC timezone (e.g. `"2026-05-21T21:31:14.830818+00:00"`). The one exception is `imageMediaMetadata.time`, which uses raw EXIF format (`"YYYY:MM:DD HH:MM:SS"`) without timezone info. Our stored timestamps include the `+00:00` offset consistently.

### int64 as string
Several numeric fields are returned as JSON strings to avoid JavaScript integer overflow: `size`, `quotaBytesUsed`, `thumbnailVersion`, `version`, `videoMediaMetadata.durationMillis`. These must be parsed as 64-bit integers, not JavaScript numbers.

### Changes stream data quality in our DB
Our stored `changes` stream payloads appear to have the shape of revision objects (containing `keepForever`, revision `id` integers, `mimeType`, `modifiedTime`, `lastModifyingUser`) rather than true Change objects (which should have `changeType`, `fileId`, `time`, `removed`, and an embedded `file` object). This indicates a pipeline mapping issue where changes and revisions were conflated at collection time.

### Per-file N+1 fan-out
Comments, revisions, and permissions have no global list endpoint — they are always scoped to a specific `fileId`. This means:
- 100 files = minimum 300 additional API calls (1 each for comments, revisions, permissions per file)
- Rate limits compound quickly at scale
- The engine should scope child fetches to files modified since the last cursor wherever possible

### `changes` initial page token
The first sync of the `changes` stream requires calling `changes.getStartPageToken` (`GET /drive/v3/changes/startPageToken`) to bootstrap the cursor. There is no way to list changes without a valid token obtained from this endpoint first.

### `anchor` format is file-type-specific
Comment `anchor` fields are JSON strings whose internal structure depends on the file's MIME type. Docs anchors reference document segments; Sheets anchors reference cell ranges; Slides anchors reference slide positions. There is no unified schema documented for parsing anchor values.

---

## Sources

- Google Drive API v3 reference root: https://developers.google.com/drive/api/reference/rest/v3
- File resource: https://developers.google.com/drive/api/reference/rest/v3/files
- File MIME types: https://developers.google.com/drive/api/guides/mime-types
- Drive (Shared Drive) resource: https://developers.google.com/drive/api/reference/rest/v3/drives
- Permission resource: https://developers.google.com/drive/api/reference/rest/v3/permissions
- Change resource: https://developers.google.com/drive/api/reference/rest/v3/changes
- Changes.list method: https://developers.google.com/drive/api/reference/rest/v3/changes/list
- Revision resource: https://developers.google.com/drive/api/reference/rest/v3/revisions
- Revisions.list method: https://developers.google.com/drive/api/reference/rest/v3/revisions/list
- Comment resource: https://developers.google.com/drive/api/reference/rest/v3/comments
- Comments.list method: https://developers.google.com/drive/api/reference/rest/v3/comments/list
- Reply resource: https://developers.google.com/drive/api/reference/rest/v3/replies
- Shared Drive search: https://developers.google.com/drive/api/guides/search-shareddrives
