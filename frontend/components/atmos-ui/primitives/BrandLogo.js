'use client';
// BrandLogo — `UI.brandLogo(name)` port. Real colored favicon (Google s2) via a
// domain map, letter fallback. Use for tools/sources/sites — NEVER a grey glyph.
import React from 'react';

const DOMAINS = {
  slack: 'slack.com', jira: 'atlassian.com', github: 'github.com', gitlab: 'gitlab.com', linear: 'linear.app',
  figma: 'figma.com', pagerduty: 'pagerduty.com', snowflake: 'snowflake.com', stripe: 'stripe.com',
  sentry: 'sentry.io', zendesk: 'zendesk.com', notion: 'notion.so', datadog: 'datadoghq.com',
  mixpanel: 'mixpanel.com', amplitude: 'amplitude.com', posthog: 'posthog.com',
  confluence: 'atlassian.com', hubspot: 'hubspot.com', salesforce: 'salesforce.com', intercom: 'intercom.com',
  // Google Workspace + Microsoft — the `slug + '.com'` guess is wrong for these
  gdrive: 'drive.google.com', 'google drive': 'drive.google.com', gdocs: 'docs.google.com', gsheets: 'sheets.google.com',
  teams: 'microsoft.com', 'microsoft teams': 'microsoft.com', outlook: 'outlook.com',
  'google calendar': 'calendar.google.com', gcal: 'calendar.google.com',
  airbyte: 'airbyte.com',
};
export function domainFor(k) {
  const key = (k || '').toLowerCase().trim();
  if (DOMAINS[key]) return DOMAINS[key];
  if (key.indexOf('.') > -1) return key.replace(/^https?:\/\//, '').split('/')[0];
  return key.replace(/\s+/g, '') + '.com';
}

export default function BrandLogo({ name, size = 18, className = '', style, ...rest }) {
  const d = domainFor(name);
  return (
    <span
      className={['brandlogo', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size, ...style }}
      title={name}
      {...rest}
    >
      <img
        src={`https://www.google.com/s2/favicons?domain=${d}&sz=64`}
        width={size}
        height={size}
        alt=""
        loading="lazy"
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
      />
      <span className="brandlogo__f">{((name || '?').trim()[0] || '?').toUpperCase()}</span>
    </span>
  );
}
