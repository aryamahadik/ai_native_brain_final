import { createElement, lazy } from 'react';
import type { ComponentType } from 'react';

/**
 * Single source of truth for the site's pages. The router (`app/routes.tsx`),
 * the top nav (`components/SiteNav`), the footer (`components/Footer`) and the
 * per-route `<head>` (`components/RouteHead`) all read from this list. `nav`
 * places a page in the top nav ('main' link or the 'product' dropdown); `footer`
 * places it in a footer column; `title`/`description` drive SEO + social meta.
 */
export type NavPlacement = 'main' | 'product';
export type FooterGroup = 'Product' | 'Solutions' | 'Company' | 'Resources';

export interface PageDef {
  path: string;
  label: string;
  Component: ComponentType;
  end?: boolean;
  nav?: NavPlacement;
  footer?: FooterGroup;
  /** Per-route <title>. Falls back to `${label} | Vernais` if omitted. */
  title?: string;
  /** Per-route meta description + og:description. */
  description?: string;
  /**
   * Keep this route out of the sitemap and mark it `noindex`. For pages that exist for a person who
   * already knows the URL, not for a searcher — a login form ranking for anything is a bad result
   * for whoever clicks it.
   */
  noindex?: boolean;
}

/**
 * A page component whose module can also be loaded EAGERLY. The extra `load` is for the build-time
 * prerenderer: `renderToString` does not await `React.lazy`, so rendering the route tree directly
 * would emit the Suspense fallback for every page — which is exactly what it did, 23 identical
 * 1KB shells. Awaiting `load()` and rendering the resolved component is the supported way to get
 * the real markup, without reaching into React's lazy internals.
 */
export type LoadableComponent = ComponentType & { load: () => Promise<ComponentType> };

/**
 * Wrap a named export in a lazily-loaded, code-split chunk.
 *
 * `load()` ALSO PRIMES THE SYNCHRONOUS PATH, and that is what keeps the prerendered page on screen.
 * `React.lazy` suspends the FIRST time it renders even when its dynamic import has already resolved:
 * its payload is only marked resolved a microtask after the initializer runs, so the initializer
 * throws the pending thenable regardless. A Suspense boundary that suspends during HYDRATION cannot
 * reuse server markup — React deletes the prerendered DOM and renders the fallback, then renders the
 * page a second time when the chunk lands. Measured on the home page: the full page painted, then at
 * 97ms `#root` dropped from 8 children to one loading dot, then at 424ms the whole page was rebuilt
 * and every CSS entry animation replayed. That is the "it loads twice" flash.
 *
 * So the component returned here renders the RESOLVED module directly once `load()` has run, and only
 * falls back to the lazy wrapper otherwise. `main.tsx` awaits `load()` for the landing route before
 * hydrating; every other route still code-splits and suspends normally on a client navigation, which
 * is correct there — the chunk genuinely is not on the wire yet, and there is no server markup to keep.
 */
function page(
  loader: () => Promise<Record<string, ComponentType>>,
  exportName: string,
): LoadableComponent {
  let eager: ComponentType | null = null;
  const Lazy = lazy(() => loader().then((mod) => ({ default: mod[exportName] })));
  const Page = ((props: Record<string, unknown>) =>
    createElement(eager ?? Lazy, props)) as LoadableComponent;
  Page.load = () =>
    loader().then((mod) => {
      eager = mod[exportName];
      return eager;
    });
  return Page;
}

/**
 * The 404 catch-all. Lazy like every other page, so it never weighs on the initial bundle — and built
 * through the same `page()` helper so `main.tsx` can preload it before hydrating 404.html, which is
 * prerendered too and would otherwise flash exactly like a real route.
 *
 * Declared ABOVE `PAGES` deliberately: `routeModules` in scripts/page-css.mjs pairs each `path:` in
 * this file with the next `import(...)` after it, so an import placed below the array would be read as
 * belonging to the last page and quietly hand that route the wrong stylesheet.
 */
export const NotFoundPage = page(() => import('./not-found/NotFoundPage'), 'NotFoundPage');

export const PAGES: PageDef[] = [
  // ---- Home ----
  {
    path: '/',
    label: 'Home',
    end: true,
    title: 'Vernais by Atmosphor: ask why, get a cited answer.',
    description:
      'Vernais connects 40 tools into one graph and answers why with cited root-cause case files, an 11-stage investigator, and a receipt on every number.',
    Component: page(() => import('./home/HomePage'), 'HomePage'),
  },

  // ---- Product (top-nav dropdown + footer 'Product') ----
  {
    path: '/ai-brain',
    label: 'AI Brain',
    nav: 'product',
    footer: 'Product',
    title: 'AI Brain | Vernais',
    description:
      'Vernais reads all 40 tools into one graph, then reasons across it with an 11 stage engine to answer why, with a cited case file for every claim.',
    Component: page(() => import('./ai-brain/AiBrainPage'), 'AiBrainPage'),
  },
  {
    path: '/integrations',
    label: 'Integrations',
    nav: 'product',
    footer: 'Product',
    title: 'Integrations | Vernais',
    description:
      'Connect 40 tools into one graph, 22 live at launch and 18 on the way. Records resolve to shared Entities so one question spans your whole stack.',
    Component: page(() => import('./integrations/IntegrationsPage'), 'IntegrationsPage'),
  },
  {
    path: '/pages',
    label: 'Codex',
    nav: 'product',
    footer: 'Product',
    title: 'Codex | Vernais',
    description:
      'Codex gives Vernais Notion-grade docs with 20+ block types and inline AI. Tag a page to an initiative and it becomes a scored, classified Signal.',
    Component: page(() => import('./pages/PagesPage'), 'PagesPage'),
  },
  {
    path: '/live-chat',
    label: 'Wire',
    nav: 'product',
    footer: 'Product',
    title: 'Wire | Vernais',
    description:
      'Wire is team chat inside Vernais that works like Slack, but tag a message to an initiative and it becomes tracked evidence routed to Validate or Decide.',
    Component: page(() => import('./live-chat/LiveChatPage'), 'LiveChatPage'),
  },
  {
    path: '/virtual-meet',
    label: 'Beam',
    nav: 'product',
    footer: 'Product',
    title: 'Beam | Vernais',
    description:
      'Beam runs video meetings inside Vernais. Every call transcribes itself, becomes a Signal on the Initiative, and writes a Codex summary page.',
    Component: page(() => import('./virtual-meet/VirtualMeetPage'), 'VirtualMeetPage'),
  },
  {
    path: '/tickets',
    label: 'Forge',
    nav: 'product',
    footer: 'Product',
    title: 'Forge | Vernais',
    description:
      'Forge is a ticketing system that writes its own tickets. A chosen Solution decomposes into typed Tasks that self-advance on real git and Sentry signals.',
    Component: page(() => import('./tickets/TicketsPage'), 'TicketsPage'),
  },
  {
    path: '/external-scraping',
    label: 'Trawl',
    nav: 'product',
    footer: 'Product',
    title: 'Trawl | Vernais',
    description:
      'Trawl researches the open web in plain language. Vernais gathers quality sources, scrapes after you confirm, and lands findings in your Company Brain.',
    Component: page(
      () => import('./external-scraping/ExternalScrapingPage'),
      'ExternalScrapingPage',
    ),
  },

  // ---- Solutions (main nav + footer 'Solutions') ----
  {
    path: '/how-it-works',
    label: 'How it works',
    nav: 'main',
    footer: 'Solutions',
    title: 'How it works | Vernais',
    description:
      'Follow one PM from why did activation drop to a shipped, measured fix across eight connected steps in Vernais, every claim cited.',
    Component: page(() => import('./how-it-works/HowItWorksPage'), 'HowItWorksPage'),
  },
  {
    path: '/workflow',
    label: 'Workflow',
    nav: 'main',
    footer: 'Solutions',
    title: 'Workflow | Vernais',
    description:
      'See Vernais run one initiative across five phases, Identify, Validate, Decide, Act, Measure, on a single spine where nothing is re-typed between phases.',
    Component: page(() => import('./workflow/WorkflowPage'), 'WorkflowPage'),
  },
  {
    path: '/pricing',
    label: 'Pricing',
    nav: 'main',
    footer: 'Solutions',
    title: 'Pricing | Vernais',
    description:
      'Vernais pricing. Everything is free to try while we finalise plans, so prices read Coming soon. Compare capacity, limits and support across every tier.',
    Component: page(() => import('./pricing/PricingPage'), 'PricingPage'),
  },

  // ---- Docs (main nav + footer 'Resources') ----
  {
    path: '/docs',
    label: 'Docs',
    nav: 'main',
    footer: 'Resources',
    title: 'Docs | Vernais',
    description:
      'Vernais documentation: a five-step Quickstart from connecting a tool to a shipped, measured initiative, plus guides by area and a concepts glossary.',
    Component: page(() => import('./docs/DocsPage'), 'DocsPage'),
  },
  // Per-section docs route (each of the 8 sections is its own page). No nav/footer
  // placement — it is reached from the /docs sidebar and links, not the top nav.
  {
    path: '/docs/:section',
    label: 'Docs',
    title: 'Docs | Vernais',
    description:
      'Vernais documentation, by section: connect and sync tools, ask questions that work, read the evidence, and ship a measured initiative.',
    Component: page(() => import('./docs/DocsPage'), 'DocsPage'),
  },

  // ---- Changelog (main nav + footer 'Resources') ----
  {
    path: '/changelog',
    label: 'Changelog',
    nav: 'main',
    footer: 'Resources',
    title: 'Changelog | Vernais',
    description:
      'Every change we ship to Vernais, newest first. New capabilities, measured improvements and the bugs we fixed, written for the people who use it.',
    Component: page(() => import('./changelog/ChangelogPage'), 'ChangelogPage'),
  },

  // ---- Company (footer only) ----
  // TEMPORARILY HIDDEN (2026-07-29): the "Founding team" page is commented out so it does NOT
  // appear on the site or in the footer. Nothing is deleted — the page component, CSS and markup
  // all remain under src/pages/team/. To bring it back later, simply UNCOMMENT the PageDef below
  // (that re-registers the /team route AND the footer "Founding team" link automatically).
  /*
  {
    path: '/team',
    label: 'Founding team',
    footer: 'Company',
    title: 'Founding team | Vernais',
    description:
      'Meet the two founders behind Vernais, Jay Patil and Arya Mahadik, product people building the tool they wanted, where every number has a receipt.',
    Component: page(() => import('./team/TeamPage'), 'TeamPage'),
  },
  */
  {
    path: '/contact',
    label: 'Contact',
    footer: 'Company',
    title: 'Contact | Vernais',
    description:
      'Reach Vernais through four routes: general questions, a sales demo or pilot, product support, or security. Email the team that owns your answer.',
    Component: page(() => import('./contact/ContactPage'), 'ContactPage'),
  },

  // ---- Research ----
  // TURNED OFF (2026-08-01): both research routes are disabled pending a review of the
  // benchmark comparison claims. NOTHING IS DELETED — the pages, charts, CSS and the
  // measured data all remain under src/pages/research/. Commenting the two PageDefs out
  // here is what takes them off the site: the router (app/routes.tsx), the top nav and the
  // footer all build from PAGES, so /research and /research/longmemeval now fall through
  // to the `path="*"` 404, and the "Research" links vanish from the nav and the Resources
  // footer column. To bring the section back, UNCOMMENT the two entries below.
  /*
  {
    path: '/research',
    label: 'Research',
    nav: 'main',
    footer: 'Resources',
    title: 'Research | Vernais',
    description:
      'How we measure memory and retrieval. Benchmark results on LongMemEval-S, LongBench v2 and BEAM-1M, with the method written down beside every figure.',
    Component: page(() => import('./research/ResearchPage'), 'ResearchPage'),
  },
  {
    path: '/research/longmemeval',
    label: 'Benchmark report',
    title: 'Retrieval benchmark report | Vernais Research',
    description:
      'Vernais reaches 100% Recall@15 on LongMemEval-S, 61.5% on LongBench v2 and 65.5% on BEAM-1M. Full method, comparisons, and the interventions that failed.',
    Component: page(() => import('./research/PaperPage'), 'PaperPage'),
  },
  */

  // ---- Resources (footer only: Book a demo, Security) ----
  {
    path: '/book-a-demo',
    label: 'Book a demo',
    footer: 'Resources',
    title: 'Book a demo | Vernais',
    description:
      'Pick a weekday time for a 30-minute live Vernais demo on your own data. Watch the Investigator answer a real question cited to source. No slides.',
    Component: page(() => import('./book-a-demo/BookADemoPage'), 'BookADemoPage'),
  },
  {
    path: '/security',
    label: 'Security & Compliance',
    footer: 'Resources',
    title: 'Security & Compliance | Vernais',
    description:
      'How Vernais grounds every fact: anti-hallucination gates, reproducible answers, per-workspace isolation, Argon2id and AES-256-GCM encryption.',
    Component: page(() => import('./security/SecurityPage'), 'SecurityPage'),
  },

  // ---- Sign in (nav action only, not in main nav or footer) ----
  {
    path: '/sign-in',
    label: 'Sign in',
    // The one page with nothing for a searcher: invite-only, so a result here can only disappoint
    // whoever clicks it. Still prerendered (it is a real page and gets shared directly), just kept
    // out of the sitemap and marked noindex.
    noindex: true,
    title: 'Sign in | Vernais',
    description:
      "Vernais is invite-only. Enter your invite code to reach your workspace, or request an invite or book a demo if you don't have one yet.",
    Component: page(() => import('./sign-in/SignInPage'), 'SignInPage'),
  },

  // ---- Legal (route only; linked from the footer's bottom legal bar) ----
  {
    path: '/terms',
    label: 'Terms of Service',
    title: 'Terms of Service | Vernais',
    description:
      'The agreement between your company and Atmosphor for using Vernais. Covers your license, subscription billing, Customer Data ownership, and AI outputs.',
    Component: page(() => import('./terms/TermsPage'), 'TermsPage'),
  },
  {
    path: '/privacy',
    label: 'Privacy Policy',
    title: 'Privacy Policy | Vernais',
    description:
      'How Atmosphor handles data for Vernais: what we collect, our controller and processor roles, no data sold, no Customer Data used to train models.',
    Component: page(() => import('./privacy/PrivacyPage'), 'PrivacyPage'),
  },
];

/** Order footer columns appear left-to-right. */
export const FOOTER_GROUPS: FooterGroup[] = ['Product', 'Solutions', 'Company', 'Resources'];
