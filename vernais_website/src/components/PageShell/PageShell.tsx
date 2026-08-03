import { useEffect, useMemo, type ReactNode } from 'react';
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
  /* MEMOISED SO THE MARKUP IS INJECTED ONCE. A fresh `{ __html }` object on every render made React
     re-set this div's innerHTML on the first re-render after hydration, which destroys and recreates
     every node inside it. The page still looked right — the DOM it rebuilt was identical — but the
     CSS entry animations restarted from zero, so the hero headline appeared, vanished, and faded in
     again over the wallpaper. Measured on the home page: two animation start times (190ms and 306ms)
     before, one after. `DocsPage` already memoises its own injection for the same reason. */
  const html = useMemo(() => ({ __html: markup }), [markup]);
  useBodyBackground(background);
  useEffect(() => {
    initMotion();
  }, [markup]);
  return (
    <>
      <SiteNav />
      <div className={rootClass} dangerouslySetInnerHTML={html} />
      {children}
      {footer && <Footer />}
    </>
  );
}
