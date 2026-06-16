// Our own per-integration "how to connect" guides — direct setup URL, where to find each
// credential field, step-by-step, and scopes/notes. Drives the in-app Setup Guide (replaces the
// generic external "API docs" link). Keyed by integration slug.

export const INTEGRATION_DOCS = {
  stripe: {
    setupUrl: 'https://dashboard.stripe.com/test/apikeys',
    tagline: 'Customers, charges, invoices & subscriptions.',
    steps: [
      'Open the Stripe Dashboard and toggle Test mode (top-right).',
      'Go to Developers → API keys.',
      'Reveal the Secret key (starts with sk_test_…) and paste it below.',
    ],
    fieldHelp: { secret_key: 'Developers → API keys → Secret key (sk_test_… in test mode)' },
    note: 'Use a test-mode key (sk_test_…) for safe testing.',
  },
  github: {
    setupUrl: 'https://github.com/settings/tokens',
    tagline: 'Repos, issues, pull requests & commits.',
    steps: [
      'Avatar → Settings → Developer settings → Personal access tokens → Tokens (classic).',
      'Generate new token with scopes: repo, read:org.',
      'Copy the token (ghp_…) and paste it below.',
    ],
    fieldHelp: { access_token: 'Settings → Developer settings → Personal access tokens (scopes: repo, read:org)' },
  },
  gitlab: {
    setupUrl: 'https://gitlab.com/-/user_settings/personal_access_tokens',
    tagline: 'Projects, issues, merge requests & pipelines.',
    steps: [
      'Avatar → Edit profile → Access Tokens → Add new token.',
      'Scope: read_api. Copy the token (glpat-…).',
      'Set host to gitlab.com (or your self-hosted URL).',
    ],
    fieldHelp: { access_token: 'Profile → Access Tokens (scope: read_api)', host: 'gitlab.com or your self-hosted GitLab URL' },
  },
  figma: {
    setupUrl: 'https://www.figma.com/settings',
    tagline: 'Files, versions & comments.',
    steps: [
      'Avatar → Settings → Account (or Security).',
      'Find Personal access tokens → Generate new token.',
      'Copy it (figd_…) and paste it below.',
    ],
    fieldHelp: { access_token: 'Settings → Account → Personal access tokens' },
  },
  notion: {
    setupUrl: 'https://www.notion.so/my-integrations',
    tagline: 'Databases, pages & content.',
    steps: [
      'Open notion.so/my-integrations → New integration → Internal.',
      'Copy the Internal Integration Secret (ntn_…).',
      'IMPORTANT: open each page/database → ••• → Connections → add your integration, or it sees nothing.',
    ],
    fieldHelp: { api_key: 'notion.so/my-integrations → Internal Integration Secret (ntn_…)' },
    note: 'Share your pages/databases with the integration, or no data is visible.',
  },
  linear: {
    setupUrl: 'https://linear.app/settings/api',
    tagline: 'Issues, projects & teams.',
    steps: ['Settings → API → Personal API keys → Create key.', 'Copy the key (lin_api_…) and paste it below.'],
    fieldHelp: { api_key: 'Settings → API → Personal API keys' },
  },
  intercom: {
    setupUrl: 'https://app.intercom.com/a/apps/_/developer-hub',
    tagline: 'Conversations, contacts & companies.',
    steps: ['Settings → Developer Hub → New app.', 'Open Authentication → copy the Access token.'],
    fieldHelp: { access_token: 'Developer Hub → your app → Authentication → Access token' },
  },
  sentry: {
    setupUrl: 'https://sentry.io/settings/account/api/auth-tokens/',
    tagline: 'Issues & error events.',
    steps: [
      'Avatar → User settings → User Auth Tokens → Create New Token.',
      'Scopes: project:read, event:read, org:read.',
      'Copy the token (sntryu_…). Pick your region (US/EU).',
    ],
    fieldHelp: { auth_token: 'User settings → User Auth Tokens (scopes: project:read, event:read, org:read)' },
  },
  jira: {
    setupUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    tagline: 'Issues, projects & workflows.',
    steps: [
      'Open id.atlassian.com → Security → API tokens → Create API token.',
      'subdomain = the xxx in xxx.atlassian.net.',
      'email = your Atlassian login email.',
    ],
    fieldHelp: {
      subdomain: 'The xxx in https://xxx.atlassian.net', email: 'Your Atlassian account email',
      api_token: 'id.atlassian.com → Security → API tokens',
    },
  },
  confluence: {
    setupUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    tagline: 'Pages, spaces & comments.',
    steps: [
      'Use the same Atlassian API token as Jira (id.atlassian.com → Security → API tokens).',
      'cloud_id: open https://yoursite.atlassian.net/_edge/tenant_info → copy cloudId.',
    ],
    fieldHelp: {
      cloud_id: 'https://yoursite.atlassian.net/_edge/tenant_info → cloudId',
      email: 'Your Atlassian account email', api_token: 'id.atlassian.com → Security → API tokens',
    },
    note: 'Your Atlassian site must have the Confluence product enabled.',
  },
  zendesk: {
    setupUrl: 'https://www.zendesk.com/',
    tagline: 'Tickets, users & organizations.',
    steps: [
      'Admin Center → Apps and integrations → APIs → Zendesk API → enable Token access → Add API token.',
      'subdomain = the xxx in xxx.zendesk.com.',
      'email = your agent email.',
    ],
    fieldHelp: {
      subdomain: 'The xxx in https://xxx.zendesk.com', email: 'Your Zendesk agent email',
      api_token: 'Admin Center → Apps and integrations → APIs → Zendesk API',
    },
  },
  amplitude: {
    setupUrl: 'https://amplitude.com/',
    tagline: 'Events, users & analytics.',
    steps: ['Settings → Organization settings → Projects → pick your project.', 'Copy the API Key and Secret Key. Note your region (US/EU).'],
    fieldHelp: { api_key: 'Settings → Projects → API Key', secret_key: 'Settings → Projects → Secret Key' },
  },
  posthog: {
    setupUrl: 'https://us.posthog.com/settings/user-api-keys',
    tagline: 'Events & product analytics.',
    steps: ['Settings → Personal API keys → Create personal API key.', 'project_id: Settings → Project (or the /project/{id} in the URL). Pick US/EU.'],
    fieldHelp: { personal_api_key: 'Settings → Personal API keys', project_id: 'Settings → Project → Project ID' },
  },
  mixpanel: {
    setupUrl: 'https://mixpanel.com/settings/project',
    tagline: 'Events & analytics.',
    steps: ['Project Settings → Service Accounts → Add Service Account.', 'Copy the username + secret. Copy the Project ID from Project Settings.'],
    fieldHelp: { username: 'Project Settings → Service Accounts → username', secret: 'Service Accounts → secret', project_id: 'Project Settings → Project ID' },
  },
  datadog: {
    setupUrl: 'https://app.datadoghq.com/organization-settings/api-keys',
    tagline: 'Monitors, events, logs & incidents.',
    steps: [
      'Organization Settings → API Keys → copy an API key.',
      'Organization Settings → Application Keys → copy an Application key.',
      'Pick the matching region/site (US1/US3/US5/EU/AP1).',
    ],
    fieldHelp: { api_key: 'Organization Settings → API Keys', app_key: 'Organization Settings → Application Keys' },
    note: 'The site/region must match where your account lives, or auth is rejected.',
  },
  slack: {
    setupUrl: 'https://api.slack.com/apps',
    tagline: 'Channels & messages.',
    steps: [
      'api.slack.com/apps → Create New App → From scratch.',
      'OAuth & Permissions → add Bot Token Scopes: channels:read, channels:history, groups:read, users:read.',
      'Install to Workspace → copy the Bot User OAuth Token (xoxb-…).',
    ],
    fieldHelp: { access_token: 'Your Slack app → OAuth & Permissions → Bot User OAuth Token (xoxb-…)' },
  },
  teams: {
    setupUrl: 'https://portal.azure.com/',
    tagline: 'Teams, channels & messages.',
    steps: [
      'Azure Portal → Microsoft Entra ID → App registrations → New registration.',
      'Copy Application (client) ID + Directory (tenant) ID; create a client secret.',
      'API permissions → Microsoft Graph application perms (ChannelMessage.Read.All, Team.ReadBasic.All) → Grant admin consent.',
    ],
    fieldHelp: {
      tenant_id: 'App registration → Directory (tenant) ID', client_id: 'App registration → Application (client) ID',
      client_secret: 'App registration → Certificates & secrets → client secret value',
      team: 'The team to read', channel: 'The channel to read',
    },
  },
  gdrive: {
    setupUrl: 'https://console.cloud.google.com/',
    tagline: 'File & folder metadata.',
    steps: [
      'Google Cloud Console → enable the Google Drive API.',
      'Credentials → Create credentials → Service account → Keys → Add key → JSON (downloads the file).',
      'Share the target Drive folder with the service account email; folder_id is the part after /folders/ in the URL.',
    ],
    fieldHelp: { service_account_json: 'Cloud Console → Service account → Keys → JSON', folder_id: 'The part after /folders/ in the Drive folder URL' },
  },
};

export function docFor(slug) {
  return INTEGRATION_DOCS[slug] || null;
}
