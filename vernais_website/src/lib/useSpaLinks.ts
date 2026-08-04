import { useEffect } from 'react';
import { useNavigate } from '@/lib/router';

/** What a clicked anchor should do. */
export type LinkAction =
  /** Off-site, or a URL the browser cannot resolve. Leave it to the default handler. */
  | { kind: 'external' }
  /** Same document, different fragment. The browser jumps better than we can — see below. */
  | { kind: 'in-page' }
  /** A real same-origin route change for the client-side router. */
  | { kind: 'navigate'; to: string };

/**
 * Decide what a click on `href` means when the reader is currently at `from`.
 *
 * Pure, and exported, because this is the whole decision: the hook around it only reads the event.
 * `useSpaLinks.test.ts` pins it without needing a DOM.
 *
 * THE BASE IS THE CURRENT PAGE, NOT THE ORIGIN. Resolving `#2026-08-01` against
 * `https://site.com` yields `https://site.com/#2026-08-01` — pathname `/` — so every in-page anchor
 * on the site (the changelog rail, the terms and privacy tables of contents, the research paper
 * contents) resolved to the HOME page and the router dutifully navigated there. Resolving against
 * `https://site.com/changelog` keeps the reader where they are, which is also what the browser
 * would have done. The same applies to any relative href.
 *
 * INTERNAL ONLY, decided by resolving the URL rather than by inspecting its prefix.
 *
 * The old test was `startsWith('/') && !startsWith('//')`, which reads as "an absolute path,
 * not a protocol-relative URL" and is the open redirect described by CVE-2025-68470's bypass.
 * A browser normalises backslashes to slashes in a URL path, so `/\evil.com` is a single
 * leading slash, is not `//`, passes the test — and resolves to `https://evil.com`. Verified
 * against the real URL parser: `/\evil.com` and `/\/evil.com` both come out with origin
 * `https://evil.com`. This handler is a DOCUMENT-level listener, so it acts on any anchor
 * anywhere in the app, not only the raw markup it was written for.
 *
 * Asking the URL parser where a link actually goes is not a longer blocklist; it is the same
 * question the browser itself would answer, so there is no next encoding to enumerate. The
 * navigation then uses the PARSED path, so what we route to is exactly what we validated.
 */
export function resolveLinkAction(href: string, from: string): LinkAction {
  let here: URL;
  let there: URL;
  try {
    here = new URL(from);
    there = new URL(href, here);
  } catch {
    return { kind: 'external' }; // not a URL the browser can resolve — leave it alone
  }
  if (there.origin !== here.origin) return { kind: 'external' };

  // AN IN-PAGE JUMP IS THE BROWSER'S JOB. Every page sets `scroll-padding-top` /
  // `scroll-margin-top` to clear the sticky nav, and `scroll-behavior: smooth`; the native jump
  // honours all three. Pushing history instead would scroll to a nav-covered heading, and on a
  // raw-markup page nothing would scroll at all. A bare `#` counts too: it means "top of this
  // page", never a route change.
  const sameDocument = there.pathname === here.pathname && there.search === here.search;
  if (sameDocument && (there.hash || href.startsWith('#'))) return { kind: 'in-page' };

  return { kind: 'navigate', to: there.pathname + there.search + there.hash };
}

/**
 * Delegated click handler that turns internal anchors (e.g. <a href="/about">) into client-side
 * router navigations, so the raw-HTML pages navigate without a reload. External links, new-tab
 * clicks, downloads, in-page fragments and modified clicks are left to the browser.
 */
export function useSpaLinks() {
  const navigate = useNavigate();
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as HTMLElement | null)?.closest?.('a');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href) return;
      // Anything aimed elsewhere, or asking to be saved, is not ours. `_self` is the only target
      // that means "this frame" — matching the router's own `handledByRouter`.
      const target = anchor.getAttribute('target');
      if (target && target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const action = resolveLinkAction(href, window.location.href);
      if (action.kind !== 'navigate') return;
      e.preventDefault();
      navigate(action.to);
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [navigate]);
}
