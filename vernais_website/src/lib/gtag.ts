/**
 * Google Analytics 4 (gtag.js) helper.
 *
 * The base tag is loaded in index.html with `send_page_view:false`, because this
 * is a client-side-routed SPA: gtag's automatic page_view fires only on the first
 * document load and would miss every in-app navigation. Instead we send a
 * page_view from `usePageviews()` on each route change (the first render
 * included), so counts stay accurate and one-per-view.
 *
 * Events are only sent from a production build, so localhost/dev traffic never
 * pollutes the property. The measurement ID can be overridden per environment
 * with VITE_GA_ID; it defaults to the production tag.
 */

export const GA_MEASUREMENT_ID = import.meta.env.VITE_GA_ID ?? 'G-82QL7B0GG2';

type GtagArgs =
  | ['js', Date]
  | ['config', string, Record<string, unknown>?]
  | ['event', string, Record<string, unknown>?]
  | ['set', Record<string, unknown>];

declare global {
  interface Window {
    dataLayer: unknown[];
    gtag: (...args: GtagArgs) => void;
  }
}

/** True when the gtag loader in index.html has installed the global. */
function ready(): boolean {
  return typeof window !== 'undefined' && typeof window.gtag === 'function';
}

/**
 * Report a single page_view for the given SPA path (pathname + search).
 * No-op in dev and when the tag has not loaded (ad-blockers, offline).
 */
export function pageview(path: string): void {
  if (!import.meta.env.PROD || !ready()) return;
  window.gtag('event', 'page_view', {
    page_path: path,
    page_location: window.location.origin + path,
    page_title: document.title,
  });
}
