import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from '@/lib/router';
import { matchPage } from '@/lib/routeMeta';
import { NotFoundPage, type LoadableComponent } from '@/pages/registry';
import App from './app/App';
import './styles/tokens.css';
import './styles/placeholders.css';
import './styles/motion.css';

const container = document.getElementById('root')!;
const tree = (
  <BrowserRouter>
    <App />
  </BrowserRouter>
);

/**
 * HYDRATE the prerendered markup when it is there; render from scratch when it is not.
 *
 * `scripts/prerender.mjs` writes each route's fully rendered HTML into this container at build time.
 * `createRoot().render()` would CLEAR that markup and rebuild it, which shows the page, blanks it,
 * then shows it again — so prerendering would cost a visible flash and buy the visitor nothing.
 * `hydrateRoot` adopts the existing DOM instead.
 *
 * WAIT FOR THE LANDING ROUTE'S CHUNK FIRST. Adopting the markup is not enough on its own: every page
 * is a `React.lazy` chunk, and a Suspense boundary that suspends during hydration makes React throw
 * the server markup away and show its fallback until the chunk arrives — the page appearing, blanking,
 * and appearing again, with its entry animations replaying. Resolving the route's module BEFORE
 * hydrating means the first client render has the real component in hand and simply adopts what is
 * already on screen. See `page()` in src/pages/registry.ts for why awaiting the import is not enough
 * by itself. The prerendered HTML stays visible for the whole wait, so this costs the visitor nothing;
 * the route's chunk is `modulepreload`ed in the prerendered head, so it is usually already in cache.
 *
 * A failed load is swallowed on purpose — hydrate anyway and let Suspense/ErrorBoundary handle it,
 * exactly as before. An unmatched URL gets the 404 chunk, because 404.html is prerendered too and
 * would flash for the same reason.
 *
 * The test is on the container's own content rather than a build flag, so this file stays correct in
 * every mode: `vite dev`, and any build where prerendering was skipped, fall back to a plain render.
 */
if (container.hasChildNodes()) {
  const Landing = (matchPage(window.location.pathname)?.page.Component ??
    NotFoundPage) as LoadableComponent;
  void Landing.load().then(
    () => hydrateRoot(container, tree),
    () => hydrateRoot(container, tree),
  );
} else {
  createRoot(container).render(tree);
}
