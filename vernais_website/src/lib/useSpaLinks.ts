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
      // internal route only: starts with a single '/', not '//' (protocol-relative)
      if (href.startsWith('/') && !href.startsWith('//')) {
        e.preventDefault();
        navigate(href);
      }
    }
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [navigate]);
}
