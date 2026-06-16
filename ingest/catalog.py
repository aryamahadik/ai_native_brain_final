"""Canonical per-integration STREAM CATALOG for all 18 integrations.

Source of truth for: the real streams each platform exposes, their endpoint, HTTP method,
request body (POST), the response wrapper key (`list_key`), primary key, cursor field, and the
real top-level fields — sourced from each vendor's official API docs (researched 2026-06-15).

This drives BOTH:
  • the live connector (ingest/live_fetch.py builds its fetch spec from here), and
  • the DB stream definitions (integration_streams: endpoint_path, primary_key, cursor_field,
    default_field_map) via `python3 -m ingest.apply_catalog`.

Per-stream keys:
  endpoint   path after the integration base (or a full override via `base`)
  method     GET | POST
  body       POST JSON body (templated; {placeholders} filled from creds/ctx)
  list_key   dotted path to the record array in the response (None = response IS the array)
  pk         primary key field
  cursor     incremental cursor field (or None)
  pagination short label of the real pagination style
  fields     real top-level field names from the object schema
  base       optional full base-URL override for this stream (region/host differences)
  requires   parent id this stream needs (child stream — not auto-synced top-level yet)
  header     'figma' (X-Figma-Token) | 'linear' (raw Authorization) | None
  note       caveats (export format, deprecation, etc.)
"""

CATALOG = {
  # ── Stripe ────────────────────────────────────────────────────────────────
  "stripe": {"base": "https://api.stripe.com/v1", "auth": "api_key", "streams": {
    "customers":     {"endpoint": "/customers", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","address","balance","created","currency","default_source","delinquent","description","email","invoice_prefix","invoice_settings","metadata","name","phone","shipping","tax_exempt","discount"]},
    "charges":       {"endpoint": "/charges", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","amount","amount_captured","amount_refunded","captured","created","currency","customer","description","disputed","failure_code","failure_message","metadata","outcome","paid","payment_intent","payment_method","receipt_email","refunded","status","billing_details","statement_descriptor"]},
    "invoices":      {"endpoint": "/invoices", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","amount_due","amount_paid","amount_remaining","attempt_count","billing_reason","collection_method","created","currency","customer","customer_email","description","due_date","hosted_invoice_url","invoice_pdf","lines","number","period_end","period_start","status","subtotal","total","subscription"]},
    "subscriptions": {"endpoint": "/subscriptions", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","cancel_at","cancel_at_period_end","canceled_at","collection_method","created","currency","current_period_end","current_period_start","customer","default_payment_method","description","ended_at","items","latest_invoice","metadata","start_date","status","trial_end","trial_start"]},
    "payment_intents": {"endpoint": "/payment_intents", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","amount","amount_received","capture_method","created","currency","customer","description","latest_charge","metadata","payment_method","payment_method_types","receipt_email","status"]},
    "products":      {"endpoint": "/products", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","active","created","default_price","description","images","metadata","name","shippable","tax_code","unit_label","updated","url"]},
    "refunds":       {"endpoint": "/refunds", "method": "GET", "list_key": "data", "pk": "id", "cursor": "created", "pagination": "cursor(starting_after)", "fields": ["id","object","amount","balance_transaction","charge","created","currency","metadata","payment_intent","reason","receipt_number","status"]},
  }},
  # ── GitHub ────────────────────────────────────────────────────────────────
  "github": {"base": "https://api.github.com", "auth": "pat", "streams": {
    "repositories": {"endpoint": "/user/repos", "method": "GET", "list_key": None, "pk": "id", "cursor": "updated_at", "pagination": "page+link", "fields": ["id","node_id","name","full_name","private","owner","html_url","description","fork","default_branch","language","visibility","archived","created_at","updated_at","pushed_at","size","stargazers_count","watchers_count","forks_count","open_issues_count","topics","license"]},
    "issues":       {"endpoint": "/issues", "method": "GET", "params": {"filter": "all", "state": "all"}, "list_key": None, "pk": "id", "cursor": "updated_at", "pagination": "page+link", "fields": ["id","node_id","number","url","html_url","title","body","state","user","labels","assignees","milestone","comments","created_at","updated_at","closed_at","locked","author_association","reactions","pull_request","repository_url"]},
    "pull_requests": {"endpoint": "/search/issues", "method": "GET", "params": {"q": "is:pr author:@me"}, "list_key": "items", "pk": "id", "cursor": "updated_at", "pagination": "page+link", "fields": ["id","node_id","number","url","html_url","title","body","state","draft","user","labels","assignees","milestone","created_at","updated_at","closed_at","pull_request","comments","reactions"]},
    "releases":     {"endpoint": "/repos/{owner}/{repo}/releases", "method": "GET", "list_key": None, "pk": "id", "cursor": "published_at", "pagination": "page+link", "requires": "repo", "fields": ["id","node_id","url","html_url","tag_name","target_commitish","name","body","draft","prerelease","created_at","published_at","author","tarball_url","zipball_url","assets"]},
    "commits":      {"endpoint": "/repos/{owner}/{repo}/commits", "method": "GET", "list_key": None, "pk": "sha", "cursor": None, "pagination": "page+link", "requires": "repo", "fields": ["sha","node_id","url","html_url","commit","author","committer","parents","stats","files"]},
    "workflow_runs": {"endpoint": "/repos/{owner}/{repo}/actions/runs", "method": "GET", "list_key": "workflow_runs", "pk": "id", "cursor": "updated_at", "pagination": "page+link", "requires": "repo", "fields": ["id","name","node_id","status","conclusion","event","workflow_id","run_number","head_branch","head_sha","created_at","updated_at","run_started_at","actor","repository","html_url"]},
  }},
  # ── GitLab ────────────────────────────────────────────────────────────────
  "gitlab": {"base": "https://gitlab.com/api/v4", "auth": "pat", "streams": {
    "projects":       {"endpoint": "/projects", "method": "GET", "params": {"membership": "true"}, "list_key": None, "pk": "id", "cursor": "last_activity_at", "pagination": "page", "fields": ["id","name","description","path","path_with_namespace","created_at","last_activity_at","web_url","default_branch","visibility","archived","forks_count","star_count","open_issues_count","namespace","creator_id"]},
    "issues":         {"endpoint": "/issues", "method": "GET", "list_key": None, "pk": "id", "cursor": "updated_at", "pagination": "page", "fields": ["id","iid","project_id","title","description","state","author","assignees","labels","milestone","created_at","updated_at","closed_at","upvotes","downvotes","due_date","web_url","confidential","issue_type","user_notes_count"]},
    "merge_requests": {"endpoint": "/merge_requests", "method": "GET", "list_key": None, "pk": "id", "cursor": "updated_at", "pagination": "page", "fields": ["id","iid","project_id","title","description","state","source_branch","target_branch","author","assignees","reviewers","created_at","updated_at","merged_at","closed_at","draft","labels","milestone","upvotes","web_url"]},
    "pipelines":      {"endpoint": "/projects/{id}/pipelines", "method": "GET", "list_key": None, "pk": "id", "cursor": "updated_at", "pagination": "page", "requires": "project", "fields": ["id","iid","project_id","sha","ref","status","source","created_at","updated_at","web_url"]},
    "users":          {"endpoint": "/users", "method": "GET", "list_key": None, "pk": "id", "cursor": "created_at", "pagination": "page", "fields": ["id","username","name","state","avatar_url","web_url","created_at","bio","location"]},
  }},
  # ── Jira (Atlassian) ──────────────────────────────────────────────────────
  "jira": {"base": "https://{subdomain}.atlassian.net/rest/api/3", "auth": "basic_token", "streams": {
    "issues":   {"endpoint": "/search/jql", "method": "POST", "body": {"jql": "created >= '2000-01-01' ORDER BY created DESC", "maxResults": 100, "fields": ["*all"]}, "list_key": "issues", "pk": "id", "cursor": "updated", "pagination": "cursor(nextPageToken)", "fields": ["id","key","self","fields"]},
    "projects": {"endpoint": "/project/search", "method": "GET", "list_key": "values", "pk": "id", "cursor": None, "pagination": "offset(startAt)", "fields": ["id","key","name","self","projectTypeKey","style","simplified","isPrivate","description","lead","avatarUrls","projectCategory"]},
    "users":    {"endpoint": "/users/search", "method": "GET", "list_key": None, "pk": "accountId", "cursor": None, "pagination": "offset(startAt)", "fields": ["accountId","accountType","displayName","emailAddress","active","locale","timeZone","avatarUrls","self"]},
  }},
  # ── Confluence (Atlassian) ────────────────────────────────────────────────
  "confluence": {"base": "https://api.atlassian.com/ex/confluence/{cloud_id}/wiki/api/v2", "auth": "basic_token", "streams": {
    "pages":     {"endpoint": "/pages", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "createdAt", "pagination": "cursor(_links.next)", "fields": ["id","status","title","spaceId","parentId","parentType","authorId","ownerId","createdAt","subtype","position","version","body","_links"]},
    "spaces":    {"endpoint": "/spaces", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "createdAt", "pagination": "cursor(_links.next)", "fields": ["id","key","name","type","status","authorId","createdAt","homepageId","description","icon","_links"]},
    "blogposts": {"endpoint": "/blogposts", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "createdAt", "pagination": "cursor(_links.next)", "fields": ["id","status","title","spaceId","authorId","createdAt","version","body","_links"]},
    "attachments": {"endpoint": "/attachments", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "createdAt", "pagination": "cursor(_links.next)", "fields": ["id","status","title","createdAt","pageId","mediaType","mediaTypeDescription","fileId","fileSize","webuiLink","downloadLink","version"]},
  }},
  # ── Zendesk ───────────────────────────────────────────────────────────────
  "zendesk": {"base": "https://{subdomain}.zendesk.com/api/v2", "auth": "basic_token", "streams": {
    "tickets":       {"endpoint": "/tickets", "method": "GET", "params": {"page[size]": 100}, "list_key": "tickets", "pk": "id", "cursor": "updated_at", "pagination": "cursor(page[after])", "fields": ["id","subject","description","status","priority","type","via","requester_id","submitter_id","assignee_id","group_id","organization_id","brand_id","tags","custom_fields","external_id","is_public","url","created_at","updated_at","due_at"]},
    "users":         {"endpoint": "/users", "method": "GET", "params": {"page[size]": 100}, "list_key": "users", "pk": "id", "cursor": "updated_at", "pagination": "cursor(page[after])", "fields": ["id","name","email","role","active","verified","suspended","phone","organization_id","external_id","locale","time_zone","created_at","updated_at","url","tags","notes","details"]},
    "organizations": {"endpoint": "/organizations", "method": "GET", "params": {"page[size]": 100}, "list_key": "organizations", "pk": "id", "cursor": "updated_at", "pagination": "cursor(page[after])", "fields": ["id","name","external_id","domain_names","details","notes","group_id","shared_tickets","tags","organization_fields","url","created_at","updated_at"]},
    "groups":        {"endpoint": "/groups", "method": "GET", "params": {"page[size]": 100}, "list_key": "groups", "pk": "id", "cursor": "updated_at", "pagination": "cursor(page[after])", "fields": ["id","name","description","is_public","default","deleted","url","created_at","updated_at"]},
  }},
  # ── Slack ─────────────────────────────────────────────────────────────────
  "slack": {"base": "https://slack.com/api", "auth": "oauth2", "streams": {
    "channels":  {"endpoint": "/conversations.list", "method": "GET", "params": {"limit": 100, "types": "public_channel,private_channel"}, "list_key": "channels", "pk": "id", "cursor": None, "pagination": "cursor(next_cursor)", "fields": ["id","name","name_normalized","is_channel","is_group","is_private","is_archived","is_general","created","creator","num_members","topic","purpose"]},
    "users":     {"endpoint": "/users.list", "method": "GET", "params": {"limit": 100}, "list_key": "members", "pk": "id", "cursor": None, "pagination": "cursor(next_cursor)", "fields": ["id","team_id","name","deleted","real_name","tz","tz_label","is_admin","is_owner","is_bot","is_app_user","updated","has_2fa","profile"]},
    "team_info": {"endpoint": "/team.info", "method": "GET", "list_key": "team", "pk": "id", "cursor": None, "pagination": "none", "fields": ["id","name","domain","email_domain","icon"]},
    "files":     {"endpoint": "/files.list", "method": "GET", "params": {"count": 100}, "list_key": "files", "pk": "id", "cursor": "created", "pagination": "page", "fields": ["id","created","timestamp","name","title","mimetype","filetype","user","size","mode","is_public","url_private","permalink","channels"]},
    "messages":  {"endpoint": "/conversations.history", "method": "GET", "list_key": "messages", "pk": "ts", "cursor": "ts", "pagination": "cursor(next_cursor)", "requires": "channel", "fields": ["type","user","text","ts","team","thread_ts","reply_count","subtype","attachments","blocks","reactions"]},
  }},
  # ── Intercom ──────────────────────────────────────────────────────────────
  "intercom": {"base": "https://api.intercom.io", "auth": "pat", "header_extra": {"Intercom-Version": "2.11"}, "streams": {
    "contacts":      {"endpoint": "/contacts", "method": "GET", "list_key": "data", "pk": "id", "cursor": "updated_at", "pagination": "cursor(starting_after)", "fields": ["id","external_id","workspace_id","type","role","email","phone","name","owner_id","created_at","updated_at","signed_up_at","last_seen_at","last_contacted_at","browser","os","location","tags","companies","custom_attributes"]},
    "conversations": {"endpoint": "/conversations", "method": "GET", "list_key": "conversations", "pk": "id", "cursor": "updated_at", "pagination": "cursor(starting_after)", "fields": ["id","created_at","updated_at","title","type","admin_assignee_id","team_assignee_id","contacts","source","state","open","read","priority","tags","conversation_rating"]},
    "companies":     {"endpoint": "/companies", "method": "GET", "list_key": "data", "pk": "id", "cursor": "updated_at", "pagination": "cursor(starting_after)", "fields": ["type","id","company_id","app_id","name","created_at","updated_at","monthly_spend","session_count","user_count","tags","segments","plan","custom_attributes"]},
    "admins":        {"endpoint": "/admins", "method": "GET", "list_key": "admins", "pk": "id", "cursor": None, "pagination": "none", "fields": ["type","id","name","email","away_mode_enabled","has_inbox_seat","team_ids"]},
    "tags":          {"endpoint": "/tags", "method": "GET", "list_key": "data", "pk": "id", "cursor": None, "pagination": "none", "fields": ["type","id","name"]},
  }},
  # ── Microsoft Teams (Graph) ───────────────────────────────────────────────
  "teams": {"base": "https://graph.microsoft.com/v1.0", "auth": "oauth2", "streams": {
    "teams":    {"endpoint": "/me/joinedTeams", "method": "GET", "list_key": "value", "pk": "id", "cursor": None, "pagination": "none", "fields": ["id","displayName","description","isArchived","tenantId","createdDateTime","internalId","classification","specialization","visibility","webUrl"]},
    "users":    {"endpoint": "/users", "method": "GET", "list_key": "value", "pk": "id", "cursor": None, "pagination": "cursor(@odata.nextLink)", "fields": ["id","displayName","userPrincipalName","mail","givenName","surname","jobTitle","department","officeLocation","mobilePhone","city","country","accountEnabled","createdDateTime","userType"]},
    "channels": {"endpoint": "/teams/{team-id}/channels", "method": "GET", "list_key": "value", "pk": "id", "cursor": None, "pagination": "cursor(@odata.nextLink)", "requires": "team", "fields": ["id","displayName","description","createdDateTime","membershipType","email","webUrl","isArchived"]},
    "channel_messages": {"endpoint": "/teams/{team-id}/channels/{channel-id}/messages", "method": "GET", "list_key": "value", "pk": "id", "cursor": "lastModifiedDateTime", "pagination": "cursor(@odata.nextLink)", "requires": "channel", "fields": ["id","replyToId","messageType","createdDateTime","lastModifiedDateTime","subject","summary","importance","from","body","attachments","mentions","reactions"]},
  }},
  # ── Notion ────────────────────────────────────────────────────────────────
  "notion": {"base": "https://api.notion.com/v1", "auth": "api_key", "header_extra": {"Notion-Version": "2022-06-28"}, "streams": {
    "databases": {"endpoint": "/search", "method": "POST", "body": {"filter": {"property": "object", "value": "database"}, "page_size": 100}, "list_key": "results", "pk": "id", "cursor": "last_edited_time", "pagination": "cursor(next_cursor)", "fields": ["object","id","created_time","last_edited_time","created_by","last_edited_by","title","description","properties","parent","icon","cover","url","archived","is_inline"]},
    "pages":     {"endpoint": "/search", "method": "POST", "body": {"filter": {"property": "object", "value": "page"}, "page_size": 100}, "list_key": "results", "pk": "id", "cursor": "last_edited_time", "pagination": "cursor(next_cursor)", "fields": ["object","id","created_time","last_edited_time","created_by","last_edited_by","parent","properties","icon","cover","url","archived"]},
    "users":     {"endpoint": "/users", "method": "GET", "params": {"page_size": 100}, "list_key": "results", "pk": "id", "cursor": None, "pagination": "cursor(next_cursor)", "fields": ["object","id","name","avatar_url","type","person","bot"]},
  }},
  # ── Figma ─────────────────────────────────────────────────────────────────
  "figma": {"base": "https://api.figma.com/v1", "auth": "pat", "header": "figma", "streams": {
    "me":            {"endpoint": "/me", "method": "GET", "list_key": None, "pk": "id", "cursor": None, "pagination": "none", "fields": ["id","handle","img_url","email"]},
    "team_projects": {"endpoint": "/teams/{team_id}/projects", "method": "GET", "list_key": "projects", "pk": "id", "cursor": None, "pagination": "none", "requires": "team", "fields": ["id","name"]},
    "project_files": {"endpoint": "/projects/{project_id}/files", "method": "GET", "list_key": "files", "pk": "key", "cursor": "last_modified", "pagination": "none", "requires": "project", "fields": ["key","name","thumbnail_url","last_modified"]},
    "file_comments": {"endpoint": "/files/{file_key}/comments", "method": "GET", "list_key": "comments", "pk": "id", "cursor": "created_at", "pagination": "none", "requires": "file", "fields": ["id","file_key","parent_id","user","created_at","resolved_at","message","client_meta","order_id","reactions"]},
  }},
  # ── Google Drive ──────────────────────────────────────────────────────────
  "gdrive": {"base": "https://www.googleapis.com/drive/v3", "auth": "service_account", "streams": {
    "files":  {"endpoint": "/files", "method": "GET", "params": {"pageSize": 100, "fields": "nextPageToken,files(id,name,mimeType,parents,createdTime,modifiedTime,size,owners,webViewLink,trashed,starred,shared,ownedByMe,version)"}, "list_key": "files", "pk": "id", "cursor": "modifiedTime", "pagination": "pageToken", "fields": ["id","name","mimeType","parents","driveId","createdTime","modifiedTime","size","owners","shared","ownedByMe","webViewLink","trashed","starred"]},
    "drives": {"endpoint": "/drives", "method": "GET", "params": {"pageSize": 100}, "list_key": "drives", "pk": "id", "cursor": "createdTime", "pagination": "pageToken", "fields": ["id","name","kind","createdTime","capabilities","colorRgb","hidden"]},
  }},
  # ── Amplitude (analytics export) ──────────────────────────────────────────
  "amplitude": {"base": "https://amplitude.com/api/2", "auth": "api_secret_key", "streams": {
    "cohorts": {"endpoint": "/api/3/cohorts", "method": "GET", "base": "https://amplitude.com", "list_key": "cohorts", "pk": "id", "cursor": "lastComputed", "pagination": "none", "fields": ["id","name","size","appId","archived","published","lastComputed"]},
    "events":  {"endpoint": "/export", "method": "GET", "format": "amplitude_export", "list_key": None, "pk": "uuid", "cursor": "event_time", "pagination": "date-window", "note": "ZIP of gzipped JSONL; needs start/end=YYYYMMDDTHH", "fields": ["uuid","$insert_id","event_type","event_time","server_received_time","client_event_time","user_id","device_id","amplitude_id","session_id","event_properties","user_properties","device_type","os_name","platform","country","region","city"]},
  }},
  # ── Mixpanel (analytics export) ───────────────────────────────────────────
  "mixpanel": {"base": "https://mixpanel.com/api", "auth": "service_account", "streams": {
    "events": {"endpoint": "/api/2.0/export", "method": "GET", "base": "https://data.mixpanel.com", "format": "mixpanel_export", "list_key": None, "pk": "$insert_id", "cursor": "time", "pagination": "date-window", "note": "JSONL; needs from_date/to_date=YYYY-MM-DD + project_id", "fields": ["event","properties"]},
    "user_profiles": {"endpoint": "/api/query/engage", "method": "POST", "format": "mixpanel_engage", "list_key": "results", "pk": "$distinct_id", "cursor": "$last_seen", "pagination": "page+session_id", "note": "needs project_id", "fields": ["$distinct_id","$last_seen","$properties"]},
  }},
  # ── PostHog ───────────────────────────────────────────────────────────────
  "posthog": {"base": "https://us.posthog.com", "auth": "api_key", "streams": {
    "events":   {"endpoint": "/api/projects/{project_id}/events/", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "timestamp", "pagination": "cursor(next)", "fields": ["id","distinct_id","event","timestamp","properties","person","elements_chain"]},
    "persons":  {"endpoint": "/api/projects/{project_id}/persons/", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "created_at", "pagination": "cursor(next)", "fields": ["id","uuid","distinct_ids","properties","created_at","name"]},
    "insights": {"endpoint": "/api/projects/{project_id}/insights/", "method": "GET", "params": {"limit": 100}, "list_key": "results", "pk": "id", "cursor": "created_at", "pagination": "offset", "fields": ["id","short_id","name","query","created_at","created_by","last_refresh","tags","favorited"]},
  }},
  # ── Datadog ───────────────────────────────────────────────────────────────
  "datadog": {"base": "https://api.datadoghq.com", "auth": "api_app_key", "streams": {
    "monitors":   {"endpoint": "/api/v1/monitor", "method": "GET", "params": {"page_size": 100}, "list_key": None, "pk": "id", "cursor": "modified", "pagination": "page", "fields": ["id","name","type","query","message","tags","overall_state","created","modified","creator","multi","options","org_id"]},
    "dashboards": {"endpoint": "/api/v1/dashboard", "method": "GET", "list_key": "dashboards", "pk": "id", "cursor": "modified_at", "pagination": "offset(count,start)", "fields": ["id","title","layout_type","author_handle","created_at","modified_at","url","is_read_only"]},
    "incidents":  {"endpoint": "/api/v2/incidents", "method": "GET", "params": {"page[size]": 50}, "list_key": "data", "pk": "id", "cursor": None, "pagination": "cursor(page[cursor])", "fields": ["id","type","attributes"]},
    "events":     {"endpoint": "/api/v2/events", "method": "GET", "list_key": "data", "pk": "id", "cursor": None, "pagination": "cursor(page[cursor])", "requires": "date_window", "note": "needs filter[from]/filter[to]", "fields": ["id","type","attributes"]},
  }},
  # ── Sentry ────────────────────────────────────────────────────────────────
  "sentry": {"base": "https://sentry.io/api/0", "auth": "pat", "streams": {
    "organizations": {"endpoint": "/organizations/", "method": "GET", "list_key": None, "pk": "id", "cursor": "dateCreated", "pagination": "cursor(link-header)", "fields": ["id","slug","name","dateCreated","status","features","avatar","isEarlyAdopter"]},
    "projects":      {"endpoint": "/organizations/{org}/projects/", "method": "GET", "list_key": None, "pk": "id", "cursor": "dateCreated", "pagination": "cursor(link-header)", "requires": "org", "fields": ["id","slug","name","platform","dateCreated","firstEvent","team","teams","features","hasAccess","isMember","environments","latestRelease"]},
    "issues":        {"endpoint": "/organizations/{org}/issues/", "method": "GET", "params": {"limit": 100, "query": ""}, "list_key": None, "pk": "id", "cursor": "lastSeen", "pagination": "cursor(link-header)", "requires": "org", "fields": ["id","shortId","title","culprit","status","substatus","level","count","userCount","firstSeen","lastSeen","project","assignedTo","isUnhandled","issueCategory","permalink","metadata"]},
    "releases":      {"endpoint": "/organizations/{org}/releases/", "method": "GET", "list_key": None, "pk": "version", "cursor": "dateCreated", "pagination": "cursor(link-header)", "requires": "org", "fields": ["version","shortVersion","id","ref","url","dateCreated","dateReleased","firstEvent","lastEvent","projects","commitCount","deployCount","authors"]},
  }},
  # ── Linear (GraphQL) ──────────────────────────────────────────────────────
  "linear": {"base": "https://api.linear.app/graphql", "auth": "api_key", "header": "linear", "graphql": True, "streams": {
    "issues":   {"data_key": "data.issues.nodes", "pk": "id", "cursor": "updatedAt", "pagination": "cursor(endCursor)", "graphql": "query($after:String){ issues(first:50, after:$after){ nodes{ id identifier number title description priority priorityLabel state{ id name type } assignee{ id name email } team{ id name key } project{ id name } url estimate dueDate createdAt updatedAt completedAt canceledAt startedAt } pageInfo{ hasNextPage endCursor } } }", "fields": ["id","identifier","number","title","description","priority","priorityLabel","state","assignee","team","project","url","estimate","dueDate","createdAt","updatedAt","completedAt"]},
    "projects": {"data_key": "data.projects.nodes", "pk": "id", "cursor": "updatedAt", "pagination": "cursor(endCursor)", "graphql": "query($after:String){ projects(first:50, after:$after){ nodes{ id name description state slugId url priority progress scope issueCount completedIssueCount startDate targetDate createdAt updatedAt lead{ id name } } pageInfo{ hasNextPage endCursor } } }", "fields": ["id","name","description","state","slugId","url","priority","progress","issueCount","startDate","targetDate","createdAt","updatedAt","lead"]},
    "teams":    {"data_key": "data.teams.nodes", "pk": "id", "cursor": "updatedAt", "pagination": "cursor(endCursor)", "graphql": "query($after:String){ teams(first:50, after:$after){ nodes{ id name key description icon color private timezone createdAt updatedAt } pageInfo{ hasNextPage endCursor } } }", "fields": ["id","name","key","description","icon","color","private","timezone","createdAt","updatedAt"]},
    "users":    {"data_key": "data.users.nodes", "pk": "id", "cursor": "updatedAt", "pagination": "cursor(endCursor)", "graphql": "query($after:String){ users(first:50, after:$after){ nodes{ id name email displayName avatarUrl active admin guest timezone url lastSeen createdAt updatedAt } pageInfo{ hasNextPage endCursor } } }", "fields": ["id","name","email","displayName","avatarUrl","active","admin","guest","timezone","url","lastSeen","createdAt","updatedAt"]},
    "comments": {"data_key": "data.comments.nodes", "pk": "id", "cursor": "updatedAt", "pagination": "cursor(endCursor)", "graphql": "query($after:String){ comments(first:50, after:$after){ nodes{ id body url edited createdAt updatedAt resolvedAt user{ id name } issue{ id identifier } } pageInfo{ hasNextPage endCursor } } }", "fields": ["id","body","url","edited","createdAt","updatedAt","resolvedAt","user","issue"]},
  }},
}


def stream_spec(slug, stream):
    """Return the catalog spec for one (slug, stream), or None."""
    return (CATALOG.get(slug) or {}).get("streams", {}).get(stream)


def integ_meta(slug):
    """Return the catalog header (base, auth, header, header_extra, graphql) for an integration."""
    c = CATALOG.get(slug) or {}
    return {k: c.get(k) for k in ("base", "auth", "header", "header_extra", "graphql")}
