import { useEffect } from 'react';
import { useLocation } from '@/lib/router';
import { routeMeta } from '@/lib/routeMeta';
import { SOCIAL_CARD, absoluteUrl, breadcrumbJsonLd } from '@/lib/seo';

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
    /* SAME RESOLVER AS THE PRERENDERER. This used to be its own `PAGES.find(p => p.path ===
       pathname)`, which cannot match a pattern — so every real docs URL (`/docs/start`, the pattern
       is `/docs/:section`) resolved to "not found" and had `noindex` written onto it on hydration,
       contradicting the prerendered HTML. See src/lib/routeMeta.ts. */
    const { title, description, indexable, canonical, label, known } = routeMeta(pathname);
    const url = absoluteUrl(canonical);

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    /* KEEP THESE IN STEP WITH THE PRERENDERER. Each page is now served with its own canonical, og:url
       and social card baked into the HTML (scripts/prerender.mjs). A client-side navigation must move
       them too, or after one in-app click the tags describe the page the visitor ARRIVED on — which
       is what a crawler sees if it renders JS and follows a link, and what a browser extension or a
       share-to-Slack integration reads from the live DOM. */
    upsertMeta('property', 'og:url', url);
    upsertMeta('property', 'og:image', SOCIAL_CARD);
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', SOCIAL_CARD);

    /* A canonical asserts "this URL is where this content lives", so a URL that is not a page at all
       must not carry one — which is why the prerenderer strips it from 404.html. Without the `known`
       check this effect would put it straight back on hydration, naming the broken URL the visitor
       typed. `known` is NOT `indexable`: /sign-in is a real page kept out of the index on purpose and
       keeps its canonical; /typo is not a page. */
    let canonicalEl = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!known) {
      canonicalEl?.remove();
      document.head.querySelector('meta[property="og:url"]')?.remove();
    } else {
      if (!canonicalEl) {
        canonicalEl = document.createElement('link');
        canonicalEl.setAttribute('rel', 'canonical');
        document.head.appendChild(canonicalEl);
      }
      canonicalEl.setAttribute('href', url);
    }

    /* NOINDEX. Two cases, deliberately one mechanism: a URL that matches no route (Caddy now serves
       a real 404 for those, but a client-side navigation to a bad path still has to say so), and a
       page kept out of the index on purpose (`noindex: true` in the registry). Removed again on a
       real route, because the tag persists across client navigations. */
    let robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (indexable) {
      robots?.remove();
    } else {
      if (!robots) {
        robots = document.createElement('meta');
        robots.setAttribute('name', 'robots');
        document.head.appendChild(robots);
      }
      robots.setAttribute('content', 'noindex');
    }

    /* THE BREADCRUMB IS PER-PAGE, so it has to move with the page. The prerendered HTML carries one
       for the URL the visitor landed on; without this it would still name THAT page after they click
       through to another, leaving the live DOM's structured data describing somewhere they are no
       longer standing. Tagged with data-route-ld so it only ever touches its own tag and never the
       home page's Organization/WebSite graph, which is site-wide and correct on every route.
       Built from `canonical` to match the <link rel="canonical"> set just above. */
    const LD_ID = 'data-route-ld';
    const ld = indexable ? breadcrumbJsonLd(canonical, label) : null;
    let ldEl = document.head.querySelector<HTMLScriptElement>(`script[${LD_ID}]`);
    if (!ld) {
      ldEl?.remove();
    } else {
      if (!ldEl) {
        ldEl = document.createElement('script');
        ldEl.setAttribute('type', 'application/ld+json');
        ldEl.setAttribute(LD_ID, '');
        document.head.appendChild(ldEl);
      }
      ldEl.textContent = ld;
    }
  }, [pathname]);

  return null;
}
