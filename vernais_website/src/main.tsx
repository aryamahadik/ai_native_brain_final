import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from '@/lib/router';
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
 * The test is on the container's own content rather than a build flag, so this file stays correct in
 * every mode: `vite dev`, and any build where prerendering was skipped, fall back to a plain render.
 */
if (container.hasChildNodes()) {
  hydrateRoot(container, tree);
} else {
  createRoot(container).render(tree);
}
