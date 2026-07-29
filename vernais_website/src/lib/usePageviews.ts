import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { pageview } from './gtag';

/**
 * Sends a GA4 page_view on every SPA route change, the initial load included.
 * Paired with `send_page_view:false` in index.html so each view is counted once.
 * Keyed on pathname + search so query-param navigations are tracked too.
 */
export function usePageviews() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    pageview(pathname + search);
  }, [pathname, search]);
}
