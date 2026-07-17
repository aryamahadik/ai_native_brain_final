import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { PAGES } from '@/pages/registry';

const SITE_NAME = 'Vernais';
const DEFAULT_DESCRIPTION =
  'Vernais connects 40 tools into one graph and answers why with cited, reproducible case files. Company brain, purpose-built for product teams.';

/** Update (or create) a single <meta> tag identified by attr=key. Never appends a duplicate. */
function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Per-route document head, driven by the page registry. Updates the existing
 * <title> and <meta> tags in place on every navigation, so there is exactly one
 * of each (React 19's native head hoisting appends rather than dedupes against
 * the static tags in index.html, which would leave crawlers reading stale ones).
 * Renders nothing.
 */
export function RouteHead() {
  const { pathname } = useLocation();

  useEffect(() => {
    const page = PAGES.find((p) => p.path === pathname);
    const title = page
      ? (page.title ?? `${page.label} | ${SITE_NAME}`)
      : `Page not found | ${SITE_NAME}`;
    const description = page?.description ?? DEFAULT_DESCRIPTION;

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
  }, [pathname]);

  return null;
}
