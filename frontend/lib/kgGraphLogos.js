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
  // Canvas pixels must be same-origin (Google's favicon response has no CORS header).
  return `/api/favicon?domain=${encodeURIComponent(domain)}`;
}

function iconifyUrl(slug) {
  const icon = BRAND_ICON[slug];
  if (!icon) return null;
  return `https://api.iconify.design/logos:${icon}.svg`;
}

function sourceDomain(slug, name) {
  const raw = String(slug || name || '').trim().toLowerCase();
  if (!raw) return 'example.com';
  // Scraped evidence carries a real hostname (e.g. reddit.com), unlike integrations
  // which carry a short slug (e.g. "slack").  Never turn an already-valid hostname
  // into the old broken `reddit.com.com` fallback.
  try {
    if (/^https?:\/\//.test(raw)) return new URL(raw).hostname.replace(/^www\./, '');
  } catch { /* fall through to the hostname/slug cases */ }
  const host = raw.replace(/^www\./, '').replace(/\/$/, '');
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]+)+$/i.test(host)) return host;
  return DOMAIN_MAP[raw] || `${raw.replace(/\s+/g, '')}.com`;
}

function notifySettled(entry) {
  for (const listener of entry.listeners || []) {
    try { listener(entry); } catch { /* a redraw listener must never break logo loading */ }
  }
  entry.listeners?.clear();
}

function listenForSettlement(entry, onSettled) {
  if (typeof onSettled !== 'function') return;
  if (entry.ready || entry.failed) {
    queueMicrotask(() => onSettled(entry));
    return;
  }
  entry.listeners.add(onSettled);
}

// `onSettled` is optional. Canvas graphs use it to repaint once an async favicon is
// available; without that repaint they can remain stuck on their initial-letter fallback.
export function preloadLogo(slug, name, onSettled) {
  const key = slug || name || '';
  if (!key) return undefined;
  const cached = cache.get(key);
  if (cached) {
    listenForSettlement(cached, onSettled);
    return cached;
  }
  const entry = { img: null, ready: false, failed: false, listeners: new Set() };
  cache.set(key, entry);
  listenForSettlement(entry, onSettled);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  entry.img = img;
  const src = slug ? iconifyUrl(slug) : null;
  img.onload = () => { entry.ready = true; notifySettled(entry); };
  img.onerror = () => {
    img.src = faviconUrl(sourceDomain(slug, name));
    img.onload = () => { entry.ready = true; notifySettled(entry); };
    img.onerror = () => { entry.failed = true; notifySettled(entry); };
  };
  img.src = src || faviconUrl(sourceDomain(slug, name));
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
