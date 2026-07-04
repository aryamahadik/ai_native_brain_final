'use client';

import { useState } from 'react';

const BRAND_ICON = {
  amplitude: 'amplitude-icon', stripe: 'stripe', github: 'github-icon', gitlab: 'gitlab',
  notion: 'notion-icon', linear: 'linear-icon', sentry: 'sentry-icon', jira: 'jira',
  confluence: 'confluence', zendesk: 'zendesk-icon', posthog: 'posthog-icon', mixpanel: 'mixpanel',
  datadog: 'datadog', slack: 'slack-icon', figma: 'figma', intercom: 'intercom-icon', gdrive: 'google-drive',
  teams: 'microsoft-teams',
};

const DOMAIN_MAP = {
  stripe: 'stripe.com', sentry: 'sentry.io', zendesk: 'zendesk.com', notion: 'notion.so',
  datadog: 'datadoghq.com', mixpanel: 'mixpanel.com', github: 'github.com', linear: 'linear.app',
  jira: 'atlassian.com', slack: 'slack.com', figma: 'figma.com', amplitude: 'amplitude.com',
  posthog: 'posthog.com', intercom: 'intercom.com', confluence: 'atlassian.com', gitlab: 'gitlab.com',
};

function domainFor(name, slug) {
  if (slug && DOMAIN_MAP[slug]) return DOMAIN_MAP[slug];
  const key = (name || '').toLowerCase().trim();
  if (DOMAIN_MAP[key]) return DOMAIN_MAP[key];
  if (key.includes('.')) return key.replace(/^https?:\/\//, '').split('/')[0];
  return `${key.replace(/\s+/g, '')}.com`;
}

export default function DataBrandLogo({ name, slug, size = 18, className = '', bare = false }) {
  const [bad, setBad] = useState(false);
  const icon = slug && BRAND_ICON[slug];
  const letter = (name || '?').trim()[0]?.toUpperCase() || '?';
  const cls = ['brandlogo', bare ? 'brandlogo--bare' : '', className].filter(Boolean).join(' ');

  if (icon && !bad) {
    return (
      <span
        className={cls}
        style={{ width: size, height: size }}
        title={name}
      >
        <img
          src={`https://api.iconify.design/logos/${icon}.svg`}
          width={size}
          height={size}
          alt=""
          loading="lazy"
          onError={() => setBad(true)}
        />
      </span>
    );
  }

  const domain = domainFor(name, slug);
  return (
    <span
      className={cls}
      style={{ width: size, height: size }}
      title={name}
    >
      <img
        src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
        width={size}
        height={size}
        alt=""
        loading="lazy"
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
      />
      <span className="brandlogo__f">{letter}</span>
    </span>
  );
}
