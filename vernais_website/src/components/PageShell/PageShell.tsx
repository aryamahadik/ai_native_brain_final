import { useEffect, type ReactNode } from 'react';
import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import { initMotion } from '@/lib/initMotion';

export interface PageShellProps {
  /** Scope class the page's CSS is namespaced under (e.g. "about-root"). */
  rootClass: string;
  /** Raw page markup injected into the scoped wrapper. */
  markup: string;
  /** Body background for this route (page CSS is scoped to the wrapper). */
  background?: string;
  /** Render the shared site Footer after the content. Pages that embed their
   *  own footer (the imported demo pages) leave this off. */
  footer?: boolean;
  /** Optional extra content rendered after the markup. */
  children?: ReactNode;
}

/**
 * Standard chrome for a content page: the shared SiteNav, a scope-classed
 * wrapper holding the page's raw markup, an optional shared Footer, and a
 * per-route body background — so navigation and theming stay consistent.
 */
export function PageShell({
  rootClass,
  markup,
  background = '#ffffff',
  footer = false,
  children,
}: PageShellProps) {
  useBodyBackground(background);
  useEffect(() => {
    initMotion();
  }, [markup]);
  return (
    <>
      <SiteNav />
      <div className={rootClass} dangerouslySetInnerHTML={{ __html: markup }} />
      {children}
      {footer && <Footer />}
    </>
  );
}
