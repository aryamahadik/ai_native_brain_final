/** Integration logo cache + canvas drawing for KG graph nodes. */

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

const cache = new Map();

function faviconUrl(domain) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
}

function iconifyUrl(slug) {
  const icon = BRAND_ICON[slug];
  if (!icon) return null;
  return `https://api.iconify.design/logos:${icon}.svg`;
}

export function preloadLogo(slug, name) {
  const key = slug || name || '';
  if (!key || cache.has(key)) return cache.get(key);
  const entry = { img: null, ready: false, failed: false };
  cache.set(key, entry);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  entry.img = img;
  const src = slug ? iconifyUrl(slug) : null;
  img.onload = () => { entry.ready = true; };
  img.onerror = () => {
    const domain = DOMAIN_MAP[slug] || `${(name || slug || '').toLowerCase().replace(/\s+/g, '')}.com`;
    img.src = faviconUrl(domain);
    img.onload = () => { entry.ready = true; };
    img.onerror = () => { entry.failed = true; };
  };
  img.src = src || faviconUrl(DOMAIN_MAP[slug] || 'example.com');
  return entry;
}

export function drawLogoInCircle(ctx, x, y, r, slug, name) {
  const entry = preloadLogo(slug, name);
  if (!entry?.ready || entry.failed) return false;
  const sz = r * 1.75;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(entry.img, x - sz / 2, y - sz / 2, sz, sz);
  ctx.restore();
  return true;
}
