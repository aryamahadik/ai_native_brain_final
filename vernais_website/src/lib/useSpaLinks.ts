import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Delegated click handler that turns internal absolute-path anchors
 * (e.g. <a href="/about">) inside injected raw markup into client-side
 * React Router navigations, so the raw-HTML pages navigate without a reload.
 * External links, new-tab clicks, hash anchors and modified clicks are ignored.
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
      const target = anchor.getAttribute('target');
      if (!href || target === '_blank') return;
      // INTERNAL ONLY, decided by resolving the URL rather than by inspecting its prefix.
      //
      // The old test was `startsWith('/') && !startsWith('//')`, which reads as "an absolute path,
      // not a protocol-relative URL" and is the open redirect described by CVE-2025-68470's bypass.
      // A browser normalises backslashes to slashes in a URL path, so `/\evil.com` is a single
      // leading slash, is not `//`, passes the test — and resolves to `https://evil.com`. Verified
      // against the real URL parser: `/\evil.com` and `/\/evil.com` both come out with origin
      // `https://evil.com`. This handler is a DOCUMENT-level listener, so it acts on any anchor
      // anywhere in the app, not only the raw markup it was written for.
      //
      // Asking the URL parser where a link actually goes is not a longer blocklist; it is the same
      // question the browser itself would answer, so there is no next encoding to enumerate. The
      // navigation then uses the PARSED path, so what we route to is exactly what we validated.
      let url: URL;
      try {
        url = new URL(href, window.location.origin);
      } catch {
        return; // not a URL the browser can resolve — leave it to the default handler
      }
      if (url.origin !== window.location.origin) return;
      e.preventDefault();
      navigate(url.pathname + url.search + url.hash);
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [navigate]);
}
