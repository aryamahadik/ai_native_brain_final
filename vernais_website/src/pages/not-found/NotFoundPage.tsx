import { PageShell } from '@/components/PageShell/PageShell';
import './not-found.css';

/**
 * 404 catch-all, rendered by the router's `path="*"` route for any URL that
 * doesn't match a registered page. Keeps the shared nav + footer so a visitor
 * who hits a dead link (or refreshes a mistyped deep link) can navigate on.
 */
export function NotFoundPage() {
  const markup = `
    <section class="nf">
      <div class="nf-inner">
        <p class="nf-eyebrow">Error 404</p>
        <h1 class="nf-title">Page not found</h1>
        <p class="nf-sub">The page you're looking for doesn't exist or has moved.</p>
        <a class="nf-back" href="/">Back to home</a>
      </div>
    </section>`;
  return <PageShell rootClass="nf-root" markup={markup} background="#000000" footer />;
}
