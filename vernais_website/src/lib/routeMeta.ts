/**
 * ONE definition of "what is this URL, and what goes in its <head>".
 *
 * WHY THIS EXISTS. Four things need the same answer and must never disagree: the build-time
 * prerenderer, the sitemap, the runtime <head> (`RouteHead`), and the noindex decision. When they
 * disagreed, the failure was silent and specific — `RouteHead` matched routes with `===`, so
 * `/docs/start` matched no entry in `PAGES` (the pattern is `/docs/:section`), fell into the
 * not-found branch, and **stamped `noindex` on all eight real documentation pages the moment React
 * hydrated**. The prerendered HTML said one thing, the live DOM said the opposite. Matching now
 * happens here, once, through the router's own `matchPath`/`rankPath` — the same code `<Routes>`
 * uses to decide what to render, so the head can never resolve a different page than the body.
 */
import { matchPath, rankPath } from '@/lib/router';
import { PAGES, type PageDef } from '@/pages/registry';
import { DOC_SECTIONS } from '@/pages/docs/docsMeta';
import { SITE_NAME, DEFAULT_DESCRIPTION } from '@/lib/seo';

export interface RouteMeta {
  /** The concrete URL path, trailing slash removed. */
  path: string;
  /**
   * The URL that should own this content. Normally the path itself; different only where two URLs
   * genuinely serve the same page (see `/docs/start`).
   */
  canonical: string;
  title: string;
  description: string;
  /** Human label, used for the breadcrumb trail. */
  label: string;
  /** False for unknown URLs and for pages deliberately kept out of the index. */
  indexable: boolean;
  /**
   * Did this URL match a real route at all? Distinct from `indexable`: /sign-in is a real page that
   * is deliberately unlisted (it keeps its canonical), whereas /typo is not a page at all and must
   * not claim one — a canonical is an assertion that this URL is the home of some content.
   */
  known: boolean;
}

/**
 * `/docs` renders the FIRST section, because `DocsPage` falls back to `SECTIONS[0]` when it has no
 * `:section` param. So `/docs` and `/docs/start` are the same page, byte for byte — 65,503 characters
 * each, measured. Two URLs serving one page is duplicate content: Google picks a winner on its own
 * and splits the signals until it does. `/docs` is the shorter one and the one the nav links, so it
 * owns the content and `/docs/start` (which the sidebar links) points at it.
 */
const CANONICAL_OVERRIDES: Record<string, string> = {
  '/docs/start': '/docs',
};

/** `/pricing/` and `/pricing` are the same page — the router already treats them that way. */
function normalise(path: string): string {
  const p = (path || '/').split('?')[0].split('#')[0];
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/** The best-ranked registry entry whose PATTERN matches this URL, plus its params. */
export function matchPage(
  pathname: string,
): { page: PageDef; params: Record<string, string> } | null {
  const path = normalise(pathname);
  let best: { page: PageDef; params: Record<string, string> } | null = null;
  let bestRank = -Infinity;
  for (const page of PAGES) {
    const params = matchPath(page.path, path);
    if (!params) continue;
    const rank = rankPath(page.path);
    if (rank > bestRank) {
      bestRank = rank;
      best = { page, params };
    }
  }
  return best;
}

export function routeMeta(pathname: string): RouteMeta {
  const path = normalise(pathname);
  const hit = matchPage(path);

  if (!hit) {
    return {
      path,
      canonical: path,
      title: `Page not found | ${SITE_NAME}`,
      description: DEFAULT_DESCRIPTION,
      label: 'Not found',
      indexable: false,
      known: false,
    };
  }

  const { page, params } = hit;
  const canonical = CANONICAL_OVERRIDES[path] ?? path;

  // The documentation sections are eight real, separately-addressable pages behind one pattern.
  // Each gets its own title and its own description, or the eight of them are duplicates of each
  // other to a crawler — the exact thing prerendering was done to stop.
  if (params.section) {
    const section = DOC_SECTIONS.find((s) => s.id === params.section);
    if (section) {
      return {
        path,
        canonical,
        title: `${section.label} | Docs | ${SITE_NAME}`,
        description: section.why,
        label: section.label,
        indexable: true,
        known: true,
      };
    }
    // A pattern match with an unknown parameter is a 404 wearing a valid-looking URL. `DocsPage`
    // falls back to the first section, so it renders something — which is exactly why it must not
    // be indexable: otherwise /docs/anything is an infinite supply of duplicate pages.
    return {
      path,
      canonical: path,
      title: `Page not found | ${SITE_NAME}`,
      description: DEFAULT_DESCRIPTION,
      label: 'Not found',
      indexable: false,
      known: false,
    };
  }

  return {
    path,
    canonical,
    title: page.title ?? `${page.label} | ${SITE_NAME}`,
    description: page.description ?? DEFAULT_DESCRIPTION,
    label: page.label,
    indexable: !page.noindex,
    known: true,
  };
}

/**
 * Every concrete URL the site serves — what gets prerendered.
 *
 * Parameterised routes are EXPANDED here rather than skipped. `/docs/:section` was being skipped as
 * "no single URL to prerender", but the eight ids are enumerable data — so eight real pages, the
 * densest content on the site, were the only routes still shipping an empty `<div id="root">`.
 *
 * `noindex` pages are INCLUDED: they are real pages that get linked and shared directly, so they
 * still need their own title and social card. They are filtered out of the sitemap instead, by
 * `routeMeta().indexable` — being unlisted and being unrenderable are different things.
 */
export function concreteRoutes(): string[] {
  const out: string[] = [];
  for (const page of PAGES) {
    if (!page.path.includes(':')) {
      out.push(page.path);
      continue;
    }
    if (page.path === '/docs/:section') {
      for (const s of DOC_SECTIONS) out.push(`/docs/${s.id}`);
      continue;
    }
    // THROW, not warn. A warning was the wrong call: Caddy no longer falls back to the SPA shell, so
    // a route nobody taught this function to expand is not "missing metadata", it is a hard 404 for
    // real visitors — shipped by a green build with one line of console output nobody reads. Adding
    // a parameterised route must break the build until its URLs are enumerated here.
    throw new Error(
      `[routeMeta] parameterised route ${page.path} has no expansion, so its URLs would ship as ` +
        `hard 404s. Add its concrete paths to concreteRoutes() (see how /docs/:section is expanded).`,
    );
  }
  return out;
}
