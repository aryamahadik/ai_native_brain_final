import { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { PAGES } from '@/pages/registry';
import { useSpaLinks } from '@/lib/useSpaLinks';
import { useScrollToTop } from '@/lib/useScrollToTop';
import { usePageviews } from '@/lib/usePageviews';
import { RouteFallback } from '@/components/RouteFallback/RouteFallback';
import { RouteHead } from '@/components/RouteHead/RouteHead';

/** 404 catch-all — lazy so it never weighs on the initial bundle. */
const NotFoundPage = lazy(() =>
  import('@/pages/not-found/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

/**
 * Builds the route table from the page registry and installs the app-wide
 * navigation behaviours (SPA link interception + scroll-to-top on navigate).
 * A trailing `path="*"` renders the 404 for any unmatched URL.
 */
export function AppRoutes() {
  useSpaLinks();
  useScrollToTop();
  usePageviews();

  return (
    <>
      <RouteHead />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          {PAGES.map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </>
  );
}
