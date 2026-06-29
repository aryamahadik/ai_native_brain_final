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
  const img = entry.img;
  ctx.save();
  // 1) clean WHITE tile — brand marks are usually dark-on-transparent, so on the dark node fill they
  //    vanished (inconsistent: only white-bg favicon fallbacks showed). A white disc makes EVERY logo
  //    visible + uniform in both themes.
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  // 2) CONTAIN the logo inside the disc's inscribed square (preserve aspect ratio → no crop/stretch of
  //    a non-square mark), then clip to the circle so corners stay clean.
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  const box = r * 1.4;                                 // inscribed-square side ≈ r·√2, slight inset
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const s = box / Math.max(iw, ih);
  const w = iw * s, h = ih * s;
  ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
  ctx.restore();
  return true;
}
