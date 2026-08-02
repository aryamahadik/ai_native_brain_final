/**
 * The site's router — a small, dependency-free replacement for `react-router-dom`.
 *
 * WHY WE STOPPED DEPENDING ON REACT ROUTER
 * Not fashion, and not a disagreement with the library. `npm audit` could not be brought to zero,
 * and measurement showed why: the two live advisories cover `6.0.0 - 7.17.0` (open redirect via a
 * backslash in <Link>/useNavigate) and `7.12.0 - 8.2.0` (RSC-mode CSRF). Their union is every
 * published version, so no release satisfies both — `npm audit fix --force` just oscillates, and
 * we measured the downgrade it recommends: react-router-dom@7.11.0 reports NINE advisories,
 * including an XSS and several DoS, and then tells you to go back to 7.18.2.
 *
 * The reason those keep landing is that this is a static marketing site carrying an application
 * framework. React Router v7 ships server rendering, RSC mode, data routers, loaders, actions and
 * a manifest endpoint. This site uses none of it: 25 hardcoded routes, one `:param`, no data
 * loading, no server. Every one of the recent advisories was in a code path we never execute — RSC
 * mode, SSR hydration, prerendered redirects. Carrying that surface is the root cause, and deleting
 * it is the root fix. What remains below is the part we actually used.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO
 * No nested routes, no data loading, no route objects, no lazy route config, no scroll restoration
 * (`useScrollToTop` owns that), no `<Outlet>`. If the site ever needs those, reach for a real router
 * again rather than growing this file — the value here is that it is small enough to read.
 *
 * Public surface, matching what the app imported before, so call sites did not change:
 *   BrowserRouter · Routes · Route · Link · NavLink · useLocation · useNavigate · useParams
 */
/* eslint-disable react-refresh/only-export-components --
   A router is components AND the hooks that read their context; the two share private contexts and
   cannot be separated without exporting those. The rule's cost is that editing THIS file does a full
   reload instead of a hot swap in dev — which is the right trade for one small, rarely-touched
   infrastructure file, and is not worth splitting a coherent 200 lines across two. */
import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type FC,
  type ReactElement,
  type ReactNode,
} from 'react';

export interface Location {
  pathname: string;
  search: string;
  hash: string;
}

/** Fired after a programmatic navigation; `popstate` only covers back/forward. */
const NAV_EVENT = 'vernais:navigate';

const LocationContext = createContext<Location | null>(null);
const ParamsContext = createContext<Readonly<Record<string, string>>>({});

function readLocation(): Location {
  if (typeof window === 'undefined') return { pathname: '/', search: '', hash: '' };
  const { pathname, search, hash } = window.location;
  return { pathname, search, hash };
}

/** Trailing slashes are not a different page: `/pricing/` and `/pricing` must match the same route. */
function normalise(path: string): string {
  const p = (path || '/').split('?')[0].split('#')[0];
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

function segments(path: string): string[] {
  return normalise(path).split('/').filter(Boolean);
}

/**
 * Does `pathname` match `pattern`? Returns the extracted params, or null.
 * Case-insensitive on static segments, matching React Router's default.
 */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  if (pattern === '*') return {};
  const pat = segments(pattern);
  const url = segments(pathname);
  if (pat.length !== url.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pat.length; i += 1) {
    const p = pat[i];
    if (p.startsWith(':')) {
      const key = p.slice(1);
      if (!url[i]) return null; // an empty segment is not a value
      try {
        params[key] = decodeURIComponent(url[i]);
      } catch {
        params[key] = url[i]; // a malformed escape is still a literal segment, not a crash
      }
    } else if (p.toLowerCase() !== url[i].toLowerCase()) {
      return null;
    }
  }
  return params;
}

/**
 * SPECIFICITY, not source order. A static segment beats a `:param`, and the `*` catch-all loses to
 * everything — so `/docs/guides` would win over `/docs/:section` no matter which is declared first,
 * and the 404 route can sit anywhere in the list. Ordering-dependent matching is the classic way a
 * catch-all silently swallows a real page.
 */
export function rankPath(pattern: string): number {
  if (pattern === '*') return -1;
  return segments(pattern).reduce((score, s) => score + (s.startsWith(':') ? 2 : 3), 1);
}

/** Navigate within the site. Exported so non-component code can use it too. */
export function navigateTo(to: string, replace = false): void {
  if (typeof window === 'undefined') return;
  let url: URL;
  try {
    url = new URL(to, window.location.origin);
  } catch {
    return;
  }
  // SAME-ORIGIN ONLY. A router that will push any string is an open redirect waiting to happen —
  // it is the exact bug class (CVE-2025-68470 and its backslash bypass) that made this site's own
  // link handler unsafe. An off-site target is handed to the browser as a normal navigation rather
  // than being pushed into our history.
  if (url.origin !== window.location.origin) {
    window.location.href = url.href;
    return;
  }
  const next = url.pathname + url.search + url.hash;
  if (replace) window.history.replaceState(null, '', next);
  else window.history.pushState(null, '', next);
  window.dispatchEvent(new Event(NAV_EVENT));
}

export function BrowserRouter({
  children,
  location: initial,
}: {
  children: ReactNode;
  /** Prerendering only: the URL being rendered, since there is no `window` at build time. */
  location?: string;
}) {
  const [location, setLocation] = useState<Location>(() => {
    if (initial) {
      const [p, rest = ''] = initial.split('#');
      const [pathname, search = ''] = p.split('?');
      return { pathname, search: search ? `?${search}` : '', hash: rest ? `#${rest}` : '' };
    }
    return readLocation();
  });
  useEffect(() => {
    const sync = () => setLocation(readLocation());
    window.addEventListener('popstate', sync);
    window.addEventListener(NAV_EVENT, sync);
    // A hash-only change (an in-page anchor) fires neither, but `useLocation().hash` is read by the
    // docs page, so it has to be observed too.
    window.addEventListener('hashchange', sync);
    sync(); // the URL can differ from first render (an immediate redirect, a restored session)
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(NAV_EVENT, sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);
  return <LocationContext.Provider value={location}>{children}</LocationContext.Provider>;
}

export function useLocation(): Location {
  const loc = useContext(LocationContext);
  // Outside a router (a component rendered in isolation, a test) report the real URL rather than
  // throwing — every consumer here only reads it.
  return loc ?? readLocation();
}

export function useNavigate() {
  return useCallback((to: string, opts?: { replace?: boolean }) => {
    navigateTo(to, !!opts?.replace);
  }, []);
}

export function useParams<T extends Record<string, string> = Record<string, string>>(): Partial<T> {
  return useContext(ParamsContext) as Partial<T>;
}

export interface RouteProps {
  path: string;
  element: ReactNode;
}

/** Configuration only — `Routes` reads these props off the element; a `Route` never renders itself. */
export const Route: FC<RouteProps> = () => null;

export function Routes({ children }: { children: ReactNode }): ReactElement | null {
  const { pathname } = useLocation();
  const routes = useMemo(
    () =>
      Children.toArray(children)
        .filter((c): c is ReactElement<RouteProps> => isValidElement(c))
        .map((c) => c.props),
    [children],
  );

  const matched = useMemo(() => {
    let best: { params: Record<string, string>; element: ReactNode } | null = null;
    let bestRank = -Infinity;
    for (const r of routes) {
      const params = matchPath(r.path, pathname);
      if (!params) continue;
      const rank = rankPath(r.path);
      if (rank > bestRank) {
        bestRank = rank;
        best = { params, element: r.element };
      }
    }
    return best;
  }, [routes, pathname]);

  if (!matched) return null;
  return <ParamsContext.Provider value={matched.params}>{matched.element}</ParamsContext.Provider>;
}

/** A click the router should take over — anything else belongs to the browser. */
function handledByRouter(e: React.MouseEvent<HTMLAnchorElement>, target?: string): boolean {
  if (e.defaultPrevented) return false;
  if (e.button !== 0) return false; // middle-click opens a tab
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false; // the user asked for a new tab / download
  if (target && target !== '_self') return false;
  return true;
}

type LinkProps = { to: string; children?: ReactNode } & Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'href'
>;

export function Link({ to, children, onClick, target, ...rest }: LinkProps) {
  const navigate = useNavigate();
  return (
    <a
      {...rest}
      target={target}
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (!handledByRouter(e, target)) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

type NavLinkProps = Omit<LinkProps, 'className'> & {
  /** Active only on an exact match. Without it, a parent path stays active inside its children. */
  end?: boolean;
  className?: string | ((state: { isActive: boolean }) => string);
};

export function NavLink({ to, end, className, children, ...rest }: NavLinkProps) {
  const { pathname } = useLocation();
  const here = normalise(pathname);
  const there = normalise(to);
  // A prefix match must stop at a SEGMENT boundary, or `/pages` would light up on `/pages-pricing`.
  const isActive = end
    ? here.toLowerCase() === there.toLowerCase()
    : here.toLowerCase() === there.toLowerCase() ||
      here.toLowerCase().startsWith(`${there.toLowerCase()}/`);
  const cls = typeof className === 'function' ? className({ isActive }) : className;
  return (
    <Link {...rest} to={to} className={cls} aria-current={isActive ? 'page' : undefined}>
      {children}
    </Link>
  );
}
