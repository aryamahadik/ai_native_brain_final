import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Jump to the top of the page whenever the route path changes — UNLESS the URL
 * carries a hash (e.g. /docs/asking#find-a-root-cause), in which case the target
 * page scrolls to that anchor itself and we must not fight it by scrolling to 0.
 */
export function useScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (window.location.hash) return;
    window.scrollTo(0, 0);
  }, [pathname]);
}
