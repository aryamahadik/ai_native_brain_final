## Verdict

Mostly no. Measured against Connector Contract v2, **1 of 22 verbs is genuinely implemented** (`detect_edits`), 8 are partial, 1 is present but violates its own clause (`validate_delivery`), and **12 are entirely absent** — including `historical_backfill`, `reconcile`, `detect_deletes_or_revocations`, `discover_files`, `fetch_file_version`, `discover_permissions`, `report_rate_limit` and `refresh_auth`. **0 of the 9 failure classes exist** as anything a caller can branch on; **0 of the 3 sync lanes** exist as specified (Lane B is incremental at the database layer only); the §3.2 rate-limit contract is absent end to end (zero occurrences of `429`, `Retry-After` or any rate-limit header in `ingest/`); and **no SourceProcessingProfile artifact exists anywhere in the repo** — the string returns zero hits.

What does exist is a competent generic REST puller with a genuinely good immutable-revision core, and one part of it (`_retire_revision`) is *better* than the contract asks. But the layer it sits on cannot reach past the first page of half its streams, never sends a cursor to any provider, and cannot tell a 403 from a 500.

---

## What connect + sync actually does today

**Connect** (`ingest/api_routes.py:606`) takes hand-pasted credentials, encrypts them (`_enc_creds`, `:629`), sets the connection to `connected`, and seeds one `connection_streams` row per catalog stream from `integration_streams.default_selected` — which `ingest/apply_catalog.py:41` writes as `True` unconditionally, including for the 10 streams that cannot sync. Each row gets `field_map: {"selected": None}` (`api_routes.py:664`), and `ingest/projection.py:61-62` returns the payload unchanged for that value, so every synced record is stored whole. There is no OAuth flow anywhere.

**Test** (`ingest/live_fetch.py:272`) makes one real authenticated request against a *real catalog endpoint* rather than the bare base (`:281-284`) and splits 401/403/407 → rejected, ≥500 → server error. It is the only place in the layer where a failure is interpreted at all, and it is user-triggered only.

**Sync** (`ingest/engine.py:457`) loops enabled streams. For each it calls `_fetch_records` → `live_fetch.fetch_stream`, which builds request params from the *static catalog spec only* (`live_fetch.py:555`); the stored `last_cursor_value` is passed down three call levels and then discarded, because every use of it is gated on `spec.get("safe_incremental_cursor")` (`:518`) and **no stream in the catalog sets that key** (verified: 0 of 72). It pages until 20 pages / 2000 records (`:35-36`, enforced `:572`), then stops with no flag.

**What lands.** `_fetch_records` buffers the whole stream (`engine.py:394`), then per record: project → `build_envelope` → look up the current non-superseded row by `(integration, stream, external_id)` (`:490-495`) → if `content_hash` matches, `continue` with zero writes (`:497`) → if it differs, call `_retire_revision` *first* (`:504`), mark the old row `superseded` with `superseded_by_raw_id`/`superseded_at` (`:514-519`), and insert a new receipt carrying `revision+1`, `previous_raw_id`, `previous_content_hash`. Then `UPDATE connection_streams SET last_cursor_value` (`:547`) and a `sync_runs` row (`:568`).

**What triggers the KG build.** Rows land at `pipeline_status='raw'`; `auto_pipeline.trigger` is called from exactly two places — `api_routes.py:581` (manual sync) and `auto_sync.py:139` (scheduler). The webhook path calls neither.

**What the code does well** — these meet or beat the contract and should not be touched:

- **`_retire_revision` (`engine.py:181-276`)** retracts the derived KG material for one changed record, then *repairs* entity `source_count` and topic `member_count` and *promotes* a surviving duplicate receipt. The contract only asks for "compare versions/hashes"; this is a full append-only version chain with derived-graph retraction.
- **`_advance_cursor` (`engine.py:144-160`)** never moves a watermark backwards and **refuses** to compare mismatched cursor kinds rather than risk skipping records.
- **The `safe_cursor` default is deliberately OFF, with a written rationale** (`live_fetch.py:511-517`): many APIs expose `created` while the record mutates later. That reasoning is correct — all 7 Stripe cursors and all 4 Confluence cursors are creation timestamps. Choosing replay + content-hash over a naive `updated_at` filter is the *right* call.
- **`_PinnedTransport` (`live_fetch.py:160-176`)** re-validates every hop and dials the validated IP while preserving TLS SNI — DNS-rebinding defence the contract never asks for, and exactly the machinery a future file-download path must reuse.
- **Tenant isolation is physical**: `ingest/db.py:45-53` routes synced data to the workspace's own KG database, and `ingest/scope.py:48-69` fails **closed** on an unscoped read.
- **Credential decrypt emits a SOC-2 access audit event**, not just lifecycle events (`engine.py:349-361`).
- **A failed stream never advances its cursor** — `_fetch_records` buffers, and the cursor `UPDATE` sits after the loop inside the same `try`. The "never restart a failed backfill from zero" rule is genuinely honoured.

---

## The contract, item by item

| Contract item | Status | What we actually have |
|---|---|---|
| `authenticate` | PARTIAL | `live_fetch.build_auth:210` builds headers for 7 auth types. Credentials are hand-pasted; no OAuth exchange anywhere. `service_account` (gdrive) is handled as basic auth with an inline `gdrive=JWT (n/a)` note. |
| `discover_instance_identity` | MISSING | Zero `instance_id` in `ingest/`. Two Jira sites collide on `integration+stream+external_id`. |
| `discover_schema` | PARTIAL | `field_discovery.discover:159` samples **already-stored** rows; returns `fields: []` before first sync. No prior shape persisted → drift undetectable. |
| `discover_capabilities` | MISSING | `catalog.py:27` is a static dict; `stream_spec:159` reads it with no provider or DB merge. |
| `discover_permissions` | MISSING | `/permissions` (`api_routes.py:887`) returns *our own* workspace RBAC. Zero provider calls. |
| `enumerate_scope` | MISSING | `live_fetch.py:541-542` raises for any parent `requires`. 10 streams unreachable. |
| `establish_watermark` | PARTIAL | Computed (`engine.py:489`) and persisted (`:547`) — never read back into a request. |
| `historical_backfill` | MISSING | Zero `backfill` in `ingest/`. Hard cap 20 pages / 2000 records, page counter resets each call, no resume point. |
| `subscribe_live` | PARTIAL | Mints a receiver URL + HMAC secret (`api_routes.py:964`). Never registers with any provider — the user pastes the URL by hand. |
| `validate_delivery` | CONFLICTS | Signature+token verified; work runs **before** the ack (`:1111-1112`); no timestamp window; no delivery-id dedup. |
| `incremental_sync` | PARTIAL | Content-hash delta is real and correct. The **fetch** is unconditionally full. |
| `detect_edits` | **HAVE** | `engine.py:490-521`. The one verb that is genuinely done, and done well. |
| `detect_deletes_or_revocations` | MISSING | Zero `tombstone`/`deleted_at`. A deleted source record stays `record_status='current'` and citable forever. |
| `discover_files` / `fetch_file_version` | MISSING | The only `.content` read in `ingest/` is the Amplitude event ZIP (`live_fetch.py:418`). No attachment byte is ever fetched. |
| `reconcile` | MISSING | Zero `reconcil`. `auto_sync.py:130` runs the same forward `sync_connection`. |
| `normalize` | PARTIAL | Identity normalization only (compound PK, cursor extraction). No canonical object model in this layer. |
| `checkpoint` | PARTIAL | Written once after the whole stream; no intra-run checkpoint. |
| `refresh_auth` / `refresh_subscription` | MISSING | No refresh machinery, no subscription expiry field. |
| `report_rate_limit` | MISSING | `.headers` is read **twice** in 4,264 lines: webhook HMAC and the `link` header. |
| `health_check` | PARTIAL | `test_connection` is good but user-triggered only; nothing runs it on a schedule. |
| **9 failure classes** | MISSING | `live_fetch.py:589-590` raises one `RuntimeError` for every status ≥400 → `engine.py:559-560` `except Exception: error=str(e)`. |
| **Lane A historical** | MISSING | No ladder, no widening windows, no priority, no deep history. |
| **Lane B incremental/live** | PARTIAL | DB-layer delta only; the API layer re-reads the head of every stream every time. |
| **Lane C reconciliation** | MISSING | Does not exist. Full replay accidentally re-verifies the first pages; catches no deletes, cannot reach past record 2000. |
| **Full resync triggers** | PARTIAL | Only cursor reset is inside the destructive `purge.py:150`. No non-destructive resync. |
| Webhook 1 signature | PARTIAL | One scheme only: `sha256=hex` over raw body — GitHub's shape. Stripe/Slack/Graph would not validate. Fails **open** when no secret is set. |
| Webhook 2 replay window | MISSING | No timestamp parsing anywhere. |
| Webhook 3 WebhookDelivery | PARTIAL | Written **after** the work; not written for 404/413/429. No delivery id, no event type, no body pointer. |
| Webhook 4 ack quickly | CONFLICTS | Up to ~1000 blocking DB round-trips on the event loop before the 200. |
| Webhook 5 async normalize | MISSING | No queue; `auto_pipeline.trigger` is never called from the webhook path. |
| Webhook 6 delivery-id dedup | MISSING | Dedupes on the **object** id (`api_routes.py:1042`) — the exact conflation §11 warns against. |
| Webhook 7 no order reliance | CONFLICTS | Unconditional `DELETE`+`INSERT` (`:1049-1051`), no version compare → last writer wins. |
| Webhook 8 reconciliation mandatory | MISSING | No reconciliation exists to be mandatory. |
| §3.2 RateLimitState / Retry-After / priority / fairness | MISSING | None of it. Fairness is incidental: `MAX_PER_TICK=1`. |
| §11 identity tuple | PARTIAL | tenant (by DB), source, object_type, object_id present. **No `instance_id`, no `source_version`, no `provider_delivery_id`.** |
| §11 SHA-256 | PARTIAL | SHA-256 **truncated to 128 bits** (`engine.py:71`) and computed over the *projected* payload. |
| §11 backfill+live = one event | MISSING | Webhook writes to a different `stream` namespace, so the same object becomes two rows. |
| §11 edits → new version | HAVE (sync) / CONFLICTS (webhook) | Sync supersedes; webhook hard-deletes. |
| §11 tombstones | MISSING | `record_status` only ever takes `current` or `superseded`. |
| §11 UNIQUE constraints | MISSING | `brain/schema.py:18-21` states verbatim that no unique index is imposed. Enforced only by application code under an in-process lock. |
| §5 file pipeline | MISSING | `FileAsset`/`FileVersion`/`FileExtraction`/`DocumentSection` — **zero repo-wide hits**. |
| §5 same path as uploads | CONFLICTS | `grep storage ingest/*.py` returns nothing. Two disjoint pipelines. |
| §5 no expiring URL as identity | HAVE | Identity always from the catalog `pk`. Respected (partly vacuously). |
| SourceProcessingProfile (11 dims) | MISSING | No artifact. Only dims **1, 6, 11** are genuinely declared-and-consumed for all 18. Dim 2 is a label that binds nothing; dims 3,4,5,7,9,10 are 0/18. |

---

## The 18 providers

72 streams across 18 integrations (verified). "Deep-pages" = the stream has a *working* advance branch in `live_fetch.py:609-621`.

| Provider | Streams | Syncable today? | Cursor? | Webhook? | Profile dims declared |
|---|---|---|---|---|---|
| stripe | 7 | 7/7 — deep-pages via `starting_after` | 7/7, all `created` (creation, not update) | receiver only; sig scheme would not validate | 1, 6, 11 |
| github | 6 | **3/6** — `releases`, `commits`, `workflow_runs` raise (`requires: repo`). Other 3 deep-page via real Link header | 5/6 | receiver only; **only provider whose sig scheme matches** | 1, 6, 11 |
| gitlab | 5 | **4/5** — `pipelines` raises (`requires: project`). Deep-pages via `page=N` | 5/5 | receiver only | 1, 6, 11 |
| linear | 5 | 5/5 syncable but **all single-page** — GraphQL POST, `endCursor` never sent | 5/5 | receiver only | 1, 6, 11 + **inherits jira/figma/sentry's curated docs** |
| intercom | 5 | 5/5 — 3 deep-page via `starting_after`, 2 single-page | 3/5 | receiver only | 1, 6, 11 |
| slack | 5 | **4/5** — `messages` raises (`requires: channel`). `files` pages; `channels`/`users` **single-page** | 2/5 | receiver only | 1, 6, 11 |
| sentry | 4 | 4/4 — org auto-resolved (`_resolve_org:372`, takes `orgs[0]` only). Deep-pages via Link header | 4/4 | receiver only | 1, 6, 11 (curated docs land under `linear`) |
| zendesk | 4 | 4/4 — but **all 4 re-request the identical URL** up to 20× | 4/4, real `updated_at` | receiver only | 1, 6, 11 — the strongest profile |
| confluence | 4 | 4/4 — routed to the **Link-header branch by a substring match** on `cursor(_links.next)`; Confluence returns next in the body | 4/4, all `createdAt` (blind to wiki edits) | receiver only | 1, 6, 11 |
| datadog | 4 | 4/4 — `monitors` pages; `dashboards` single-page; `incidents`+`events` **re-request the identical URL** | 2/4 | receiver only | 1, 6, 11 (curated `events` doc is Mixpanel's) |
| teams | 4 | **2/4** — `channels`, `channel_messages` raise. Remaining routed to Link branch by the `@odata.nextLink` substring | 1/4 | receiver only | 1, 6, 11 |
| figma | 4 | **1/4** — `team_projects`, `project_files`, `file_comments` all raise. The only syncable stream is `me` | 2/4 | receiver only | 1, 6, 11 (docs land under `linear`) |
| jira | 3 | 3/3 syncable, **all single-page** (`cursor(nextPageToken)` never followed) | 1/3 | receiver only | 1, 6, 11 (docs land under `linear`) |
| notion | 3 | 3/3 syncable, **all single-page**. No attachment stream; page blocks never fetched | 2/3, `last_edited_time` — a real update cursor | receiver only | 1, 6, 11 |
| posthog | 3 | 3/3 syncable, **all single-page**. Silently needs a `project_id` credential | 3/3 | receiver only | 1, 6, 11 |
| gdrive | 2 | 2/2 syncable, but sends `page=N` where Drive requires `pageToken` → likely re-requests page 1. **ACL fields deliberately omitted** | 2/2 | receiver only | 1, 6, 11 |
| amplitude | 2 | 2/2 — export handler, fixed 30-day window, no backfill beyond it | 2/2 | receiver only | 1, 6, 11 (docs land under `datadog`) |
| mixpanel | 2 | 2/2 — export handler, fixed 30-day window | 2/2 | receiver only | 1, 6, 11 (docs land under `datadog`) |

**The 10 streams that cannot sync at all** (`live_fetch.py:541-542` raises before any HTTP): `github/releases`, `github/commits`, `github/workflow_runs`, `gitlab/pipelines`, `slack/messages`, `teams/channels`, `teams/channel_messages`, `figma/team_projects`, `figma/project_files`, `figma/file_comments`. All are enabled by default, so every affected connection reports `completed_with_errors` on every sync forever.

**Pagination, adjudicated.** Audit 1 said 36 streams cannot advance; audit 2 said 45. I ran the branch logic over the real catalog: **36 of 72 have a working advance branch** (17 Link-header, 10 `starting_after`, 9 `page=N`) and **36 do not** (30 fall to `else: next_url = None`, 6 re-request the identical URL). Audit 1's total is right and its breakdown ("10 hard-raise, 26 else") is wrong. Audit 2's 45 additionally counts 9 streams whose branch is wired but by an accident — Confluence×4 and Teams×3 match the Link-header branch only because `_links.next` and `@odata.nextLink` contain the substring `link`, and gdrive×2 send `page` where Google requires `pageToken`. Those are provider-behaviour claims and need a live call, so: **36 mechanically wired, ~27 likely correct.**

---

## What is actually broken right now

1. **The webhook path hard-deletes history and orphans the graph.** `ingest/api_routes.py:1049-1051` does `DELETE ... WHERE external_id` then `INSERT`, never calls `_retire_revision` (whose only call site is `engine.py:504`) and writes no `revision`/`record_status`. Consequence: a webhook update destroys the prior raw receipt *and* leaves the previous `signal_clean` row and `kg_nodes` vertex live. Because `signal_id` is `uuid5(raw_id)`, an edit produces a **second** signal — the KG serves old and new evidence side by side, and an investigation can cite retracted facts as current. Directly violates the FORBIDDEN "physically delete normal historical versions".

2. **That DELETE can be aimed at the sync path's ledger.** `WebhookBody.stream` is unvalidated free text (`api_routes.py:217`, truncated at `:981`). Set it to `issues` and one delivery wipes the entire revision chain for any matching `external_id`.

3. **A totally failed sync reports success.** `engine.py:584-586` sets `status = 'connected'` unconditionally and `:587` returns `ok: True` regardless of `_errs` (computed at `:565`). The route (`api_routes.py:563-572`) then writes an activity entry "Synced X — 0 records" and meters usage. An expired token is indistinguishable from a healthy connection in the UI and the API.

4. **Six streams issue 20 identical requests per sync.** `zendesk/{tickets,users,organizations,groups}` and `datadog/{incidents,events}` carry `cursor(page[after])` / `cursor(page[cursor])`. `live_fetch.py:583` refuses to add a `page` param (guard: `"cursor" not in pagination`), but `:618` still sets `next_url = url` with identical params. Result: `records_fetched=2000` against `records_added=100`, 20× quota burn against two providers with strict per-minute limits — manufacturing the rate-limit condition the layer cannot handle. Two gdrive streams likely make it eight.

5. **Truncation is silent.** The loop exits on the caps (`live_fetch.py:572`) with no flag; the per-stream result (`engine.py:551-554`) has no completeness field (`capped`/`truncated` return zero hits in `ingest/`). Nothing above ingest can tell a complete stream from a truncated one.

6. **`safe_incremental_cursor` is dead code with no producer.** Read at `live_fetch.py:518`; set by **0 of 72** streams (verified). The watermark is computed, persisted, and never used to narrow anything. `tests/incremental_sync_test.py:42` calls `_delta_records` *directly*, so a green test suite masks the dead wiring.

7. **Unreachable streams are enabled at connect.** `apply_catalog.py:41` writes `default_selected: True` unconditionally; `api_routes.py:657-663` seeds from it; `requires` is persisted into `default_field_map` (`apply_catalog.py:24`) and nothing reads it to warn or deselect. Connecting GitHub immediately enables three permanently-erroring streams.

8. **The curated docs layer mis-attributes 5 of 18 providers and vanishes when the DB is down.** `schema_overlay.py:120-126` identifies a documentation block by *voting* its section names against `integration_streams` instead of reading the `# <Name> — API Data Schema` H1 that opens every block, with ties broken by dict order and the DB error swallowed at `:125-126`. Jira, Figma and Sentry land under `linear`; Amplitude and Mixpanel under `datadog`; later blocks **overwrite** earlier ones, so Linear's curated `issues` schema is actually Sentry's and Datadog's `events` is Mixpanel's. Users are shown one provider's field documentation for another's data, with no error.

9. **403, 404, 429 and 500 are one string.** `live_fetch.py:589-590` → `engine.py:559-560`. No retry, no backoff, no re-auth prompt, no classification. (The Test button *does* distinguish 401/403/407 at `live_fetch.py:336` — that logic exists 250 lines away and is not reused.)

10. **Google Drive's ACL fields are deliberately excluded.** `catalog.py:113` hand-writes the `fields=` selector and omits `permissions`/`permissionIds`, while `schemas/integrations_schema.md:2457-2458` documents both and states they require `fields=permissions`. Same for Confluence spaces (`catalog.py:64` vs md:770,826). Combined with no per-record ACL on connector data — while in-product uploads *do* have one (`storage/api_routes.py:627-640`) — a private Slack channel's file record and an unshared Drive file are readable by every workspace member.

11. **`sync_mode` is a lie in the UI.** Written by `apply_catalog.py:28`, stored, surfaced, settable via `/selection` — and `engine.py:281,287` are the only references. Both values run identical code.

12. **Content hashing has two silent-miss paths.** `engine.py:487-488` hashes the *projected* payload, so an edit inside a deselected field produces no new version; and `engine.py:86` falls back to `content_hash(payload)` for `external_id` when the PK path misses, so every edit on such a stream mints a new row instead of a revision.

---

## What it would take

**(a) Hours — config and declaration only**

- Set `default_selected=False` for any stream with `requires` (`apply_catalog.py:24,41`) — stops every GitHub/Slack/Figma/Teams/GitLab connection from erroring permanently on day one.
- Make `live_fetch.py:618` require that a pagination param was *actually added* this iteration, so an unimplemented style falls to `next_url = None` instead of looping — kills the 20× amplification on 6-8 streams.
- Set a `capped` flag when the loop exits on `LIVE_MAX_*` and surface it through `per_stream` into `sync_runs.stream_results` — truncation stops being silent, which is the precondition for detecting everything else.
- `schema_overlay._parse`: read the H1 that already names the integration; drop the DB dependency. Restores curated docs and API references for all 18.
- Add `permissions,permissionIds` to `catalog.py:113` and `include-permissions=true` to `catalog.py:64`.
- Either hide `sync_mode` in the UI or wire it.

**(b) Days — real code, bounded**

- **Failure taxonomy.** One `classify_error()` at the single funnel (`live_fetch.py:589`), `error_class` alongside `error` in `engine.py:560`, and gate `status='connected'` on `_errs`. Unblocks every downstream decision.
- **Rate limits.** `Retry-After` + reset headers, capped jittered backoff, per-(connector, endpoint-class) `RateLimitState`. The retry-with-jitter pattern already exists in `brain/arcade.py` — mirror it.
- **Webhook rewrite.** Persist the delivery, return 200, queue the events; replace `DELETE`+`INSERT` with the supersede block at `engine.py:490-521`; capture the provider delivery id and dedupe on it; trigger `auto_pipeline`. Reuse, don't reimplement.
- **A real pagination dispatcher** keyed on a structured field (cursor path + param name) rather than substring-matching a human label. **This is the single highest-leverage V1 item** — it unblocks Jira, PostHog, Notion, Linear, Slack channels/users, Confluence, Teams, Zendesk and gdrive, roughly 45 streams.
- **Send the cursor to the provider** — a per-stream `since_param` / JQL date injection — and set `safe_incremental_cursor` only where the cursor is verified to be a true *update* watermark. Not on Stripe or Confluence, whose cursors are creation timestamps.
- **Persist a page/offset checkpoint** separate from the update watermark → resumable backfill.
- **Add `instance_id` and `source_version`** to the envelope. Providers already return the material (`gdrive/files` requests `version`; Confluence pages carry `version`) — it is fetched and then never promoted to identity. Cheap now, more expensive every day raw rows accumulate.

**(c) Weeks — new subsystems**

- **Parent traversal (`enumerate_scope`).** Unblocks the 10 blocked streams. **Slack and GitHub are not V1-capable without it** — `slack/messages` is the entire narrative text of that connector, and `github/commits`+`releases` are what the Act/Sentry deploy correlation depends on.
- **Lane C reconciliation + delete detection + tombstones.** Needs the failure taxonomy first, so a 403 is classified as `PERMISSION_REVOKED` and never mistaken for a delete. `_retire_revision` is already 90% of the retraction machinery.
- **The §5 file pipeline.** Authenticated byte fetch (reusing `_PinnedTransport`), `FileAsset`→`FileVersion`→`FileExtraction`→`DocumentSection`, and a bridge into the existing `chat_files.extract_text` + `storage.store.register`, plus `source='integration'` in `storage/store.py:73-82`. **Required for Google Drive to be more than decorative.**
- **OAuth authorization-code + `refresh_auth`.** There is no callback route today.
- **Per-record ACL on connector data.** The envelope has no column for it; the product already knows how to do this for uploads.
- **SourceProcessingProfile as a real per-(provider, object_type) artifact** — and reconcile the two stream vocabularies. `brain/stage_route.py` POLICY was authored against `schemas/integrations_schema.md`, not the catalog: 28 of 72 catalog streams have no lane entry and fall through to a text-ratio heuristic, while 31 POLICY keys name streams the connector cannot sync.

**For the ECHO V1 set specifically (Slack, Jira, GitHub, PostHog, Google Drive):** of the five, only GitHub can deep-paginate anything today, and it loses commits, releases and workflow runs. Jira, PostHog and Slack's channels/users are capped at a single page. Google Drive re-requests page 1 and cannot read a file. Ordered: pagination dispatcher (days) → cursor-to-provider + checkpoint (days) → failure taxonomy (days) → parent traversal (weeks, blocks Slack + GitHub) → file pipeline (weeks, blocks Drive) → ACL (weeks, blocks Slack + Drive on correctness grounds).

---

## Not verified

ArcadeDB was unreachable throughout; everything below needs the live DB or a live provider call.

- Whether any connection has ever exceeded the 2000-record ceiling, and how many rows sit in `integration_raw` per `(integration, stream)`. The ceiling is proven in code; its blast radius is not measured.
- Whether the 6 identical-request streams actually receive the same 100 records 20× — the request construction is proven identical, the provider's response to it was not observed. Same for whether Google Drive ignores `page`, and whether Confluence and Teams truly never send an HTTP `Link` header (both document body-based next links).
- Whether `integration_streams` in the live DB diverges from `catalog.py` — including whether legacy rows remain from an older catalog, which would change `schema_overlay`'s vote tallies and therefore the *specific* 5 mis-attributions (the algorithm is unsound either way). Also whether `slack/messages` really carries a scalar `ts` PK in production, since CLAUDE.md §0i claims a compound PK that the catalog does not declare.
- Whether a **UNIQUE index on `integration_raw(raw_id)` exists** on any live database. No DDL in the repo creates it outside test tooling (`tools/bench_pipeline.py:60`), yet `brain/template_data.py:322-324` quotes an *observed* duplicate-key error. Workspaces clone whatever the global carries.
- Whether any duplicate `(integration, stream, external_id)` rows with `record_status='current'` already exist — i.e. whether the missing constraint has already been violated.
- Whether any connection has a webhook enabled, whether `webhook_deliveries` holds rows, and whether any tenant has pointed `WebhookBody.stream` at a real catalog stream — that determines whether the destructive DELETE has already destroyed production revision history.
- How many orphaned `signal_clean`/`kg_nodes` rows already exist from past webhook deliveries (query each workspace KG for `signal_clean` rows whose `raw_id` has no matching `integration_raw` row).
- Whether `auto_sync` is running at all — `INGEST_AUTO_SYNC_ENABLED` defaults to `1`, but every connection defaults to `auto_sync_interval='off'` (`auto_sync.py:60-65`), so unattended syncs may never fire.
- Whether the `service_account` auth builder can authenticate Google Drive at all (`live_fetch.py:244-246` handles it as basic auth with an inline `gdrive=JWT (n/a)` note).
- Whether `_resolve_org`'s `orgs[0]` picks the intended Sentry org on a multi-org account.
- Whether records deleted at source are currently sitting as `record_status='current'` and feeding the KG. Given there is no delete detection at all, this is likely but unquantifiable statically.