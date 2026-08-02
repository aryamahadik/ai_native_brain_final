/**
 * Site-wide SEO constants and the structured data the site publishes.
 *
 * WHY THIS FILE EXISTS. Three consumers need the same facts and must never disagree: the runtime
 * head (`RouteHead`), the build-time prerenderer (`scripts/prerender.mjs`) and the sitemap. A
 * canonical URL that differs between the HTML a crawler is served and the HTML a browser ends up
 * with is worse than having none, so there is one definition here and everything reads it.
 *
 * THE PROBLEM THIS SITE HAS. "Vernais" is also a commune in Cher, France, and a near-homonym of
 * "vernis" (French for varnish). A brand query therefore lands on a place, not on us. Ranking for
 * your own name against a geographic entity is an ENTITY problem before it is a keyword problem:
 * Google has to learn that a second thing called Vernais exists, what kind of thing it is, and which
 * off-site profiles are the same entity. That is what the Organization block below is for —
 * `sameAs` is the list of corroborating profiles, and it is the single most important field here.
 */

/** The canonical origin. No trailing slash. Every absolute URL on the site is built from this. */
export const SITE_ORIGIN = 'https://vernais.com';

export const SITE_NAME = 'Vernais';
export const LEGAL_NAME = 'Atmosphor';

export const DEFAULT_DESCRIPTION =
  'Vernais connects 40 tools into one graph and answers why with cited, reproducible case files. Company brain, purpose-built for product teams.';

/** Absolute, because Open Graph requires it — a relative og:image is ignored by most crawlers. */
export const SOCIAL_CARD = `${SITE_ORIGIN}/assets/og/social-card.png`;
/**
 * Declared dimensions of that card, measured from the file (1376x768). Without them an unfurler has
 * to fetch a 1.2 MB image before it can lay the card out, so the FIRST share of a link — usually the
 * one that matters — commonly renders with no image and only fills in later, from cache.
 */
export const SOCIAL_CARD_WIDTH = 1376;
export const SOCIAL_CARD_HEIGHT = 768;
export const SOCIAL_CARD_ALT = 'Vernais by Atmosphor';
export const LOGO_URL = `${SITE_ORIGIN}/assets/brand/vernais-logo.png`;

/** Build an absolute URL for a route path. */
export function absoluteUrl(path: string): string {
  if (!path || path === '/') return `${SITE_ORIGIN}/`;
  return SITE_ORIGIN + (path.startsWith('/') ? path : `/${path}`);
}

/**
 * PROFILES THAT PROVE THIS IS AN ORGANISATION, NOT A VILLAGE.
 *
 * `sameAs` is how Google reconciles scattered references into one entity. Each URL must be a profile
 * that ACTUALLY EXISTS and actually describes this company — a fabricated or dead link is worse than
 * an omission, because it is a wrong claim about identity in the one place Google reads identity
 * from. Add profiles here only once they are live and carry the same name, logo and description.
 */
export const SAME_AS: string[] = [
  // Deliberately empty until the profiles exist. See SECURITY.md's sibling note in README/SEO docs:
  // LinkedIn, Crunchbase, G2, X and GitHub are the ones worth creating first, in that order.
];

/**
 * The site-wide JSON-LD graph.
 *
 * ONE `@graph` rather than several separate <script> blocks, so the nodes can reference each other
 * by `@id` — that is what tells Google the website, the organisation and the product are facets of
 * one entity instead of three unrelated things.
 */
export function siteJsonLd(): string {
  const orgId = `${SITE_ORIGIN}/#organization`;
  const siteId = `${SITE_ORIGIN}/#website`;

  const organization: Record<string, unknown> = {
    '@type': 'Organization',
    '@id': orgId,
    name: SITE_NAME,
    legalName: LEGAL_NAME,
    // The names people actually type. Google's Organization documentation says the type exists to
    // "disambiguate your organization in search results", which is precisely the problem here.
    alternateName: ['Vernais by Atmosphor', 'Vernais AI', 'Atmosphor Vernais'],
    // The disambiguating line. It is the one field whose job is to say "not the commune".
    description: DEFAULT_DESCRIPTION,
    url: `${SITE_ORIGIN}/`,
    logo: { '@type': 'ImageObject', url: LOGO_URL },
    parentOrganization: { '@type': 'Organization', name: LEGAL_NAME },
  };
  if (SAME_AS.length) organization.sameAs = SAME_AS;

  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      organization,
      {
        // A SEPARATE feature from Organization: this is what Google reads to decide the SITE NAME
        // shown above the URL in a result. `alternateName` here claims the forms people actually
        // type when they mean us rather than the commune.
        // NO `potentialAction` / SearchAction: the sitelinks search box was retired, so emitting it
        // is markup that can never render anything.
        '@type': 'WebSite',
        '@id': siteId,
        url: `${SITE_ORIGIN}/`,
        name: SITE_NAME,
        alternateName: ['Vernais by Atmosphor', 'Vernais AI'],
        description: DEFAULT_DESCRIPTION,
        publisher: { '@id': orgId },
        inLanguage: 'en',
      },
      // NO SoftwareApplication node, deliberately. Its rich result requires `offers` or an
      // `aggregateRating`, and this product has neither a public price object nor first-party
      // reviews it collects. Emitting it without them earns nothing, and inventing a rating — or
      // copying one from a review site, which is someone else's rating to publish — would be a false
      // claim in the one place that is meant to be machine-trusted. Revisit if real reviews exist.
    ],
  });
}

/** Per-page BreadcrumbList — only for pages below the root, where there is a trail to describe. */
export function breadcrumbJsonLd(path: string, label: string): string | null {
  if (!path || path === '/') return null;
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: label, item: absoluteUrl(path) },
    ],
  });
}
