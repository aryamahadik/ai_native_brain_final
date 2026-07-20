import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { PAGES } from '@/pages/registry';
import { NavAccount } from './NavAccount';
import './SiteNav.css';

/**
 * One-line descriptors shown in the full-width Product mega panel, keyed by
 * route. Kept local to the nav (not the registry) since they only exist to
 * give the dropdown a premium, self-explaining feel.
 */
const PRODUCT_BLURBS: Record<string, string> = {
  '/ai-brain': 'Instant answers and root cause from your data',
  '/integrations': 'Every tool you run, unified in one graph',
  '/pages': 'Living docs and knowledge your team can trust',
  '/live-chat': 'Real time chat your agents work inside',
  '/virtual-meet': 'Meetings with an AI that remembers everything',
  '/tickets': 'Tickets that move themselves forward',
  '/external-scraping': 'Fresh research gathered from across the web',
};

type NavTheme = 'light' | 'dark';

/** Read a computed RGB/RGBA background as a simple perceived luminance value. */
function colorLuminance(color: string): number | null {
  const match = color.match(/rgba?\(([^)]+)\)/i);
  if (!match) return null;
  const channels = match[1]
    .replace('/', ' ')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (channels.length < 3 || channels.slice(0, 3).some(Number.isNaN)) return null;
  const alpha = channels[3] ?? 1;
  if (alpha <= 0.02) return null;
  const [red, green, blue] = channels;
  return (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
}

/** Find the first real page background behind an element under the floating nav. */
function backdropLuminance(element: Element | null): number | null {
  let current = element;
  while (current && current !== document.documentElement) {
    const background = colorLuminance(window.getComputedStyle(current).backgroundColor);
    if (background !== null) return background;
    current = current.parentElement;
  }
  return colorLuminance(window.getComputedStyle(document.body).backgroundColor);
}

/**
 * Resolve the page surface below the island. This keeps contrast correct on
 * white legal pages, dark product pages, and alternating home sections.
 */
function readNavTheme(nav: HTMLElement): NavTheme {
  const rect = nav.getBoundingClientRect();
  const x = window.innerWidth / 2;
  const points: Array<[number, number]> = [
    [Math.max(0, rect.left - 5), rect.top + rect.height / 2],
    [Math.min(window.innerWidth - 1, rect.right + 5), rect.top + rect.height / 2],
    [x, Math.min(window.innerHeight - 1, rect.bottom + 10)],
    [x, Math.max(0, rect.top - 5)],
  ];
  const luminances = points
    .map(([pointX, pointY]) => {
      const target = document
        .elementsFromPoint(pointX, pointY)
        .find((candidate) => candidate !== nav && !nav.contains(candidate));
      return backdropLuminance(target ?? document.body);
    })
    .filter((value): value is number => value !== null);
  if (!luminances.length) return 'dark';
  const average = luminances.reduce((sum, value) => sum + value, 0) / luminances.length;
  return average > 0.58 ? 'light' : 'dark';
}

/**
 * Shared top navigation. A full-width, frosted Apple-style bar: logo → home, a
 * "Product" trigger that opens a full-width mega panel (edge to edge, not a
 * narrow box), the main links, and the Sign in / Book a demo actions. The bar
 * adapts its ink and dropdown surface to the page background beneath it.
 *
 * On small screens the inline links collapse behind a hamburger button that
 * expands a full-height drawer holding the Product list, the main links and
 * the account actions.
 */
export function SiteNav() {
  const product = PAGES.filter((p) => p.nav === 'product');
  const main = PAGES.filter((p) => p.nav === 'main');
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [navTheme, setNavTheme] = useState<NavTheme>('dark');
  const navRef = useRef<HTMLElement>(null);
  const location = useLocation();
  // The home hero is a full-bleed photo, so the glass bar overlays the hero.
  // Other routes keep the same full-width bar in the normal sticky layout.
  const isHome = location.pathname === '/';

  // Re-evaluate the floating island as the page scrolls across light/dark
  // sections. The rAF guard keeps this cheap during trackpad scrolling.
  useEffect(() => {
    let frame = 0;
    const updateTheme = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (navRef.current) setNavTheme(readNavTheme(navRef.current));
      });
    };
    updateTheme();
    window.addEventListener('scroll', updateTheme, { passive: true });
    window.addEventListener('resize', updateTheme);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', updateTheme);
      window.removeEventListener('resize', updateTheme);
    };
  }, [location.pathname]);

  // Close the mega + mobile drawer whenever the route changes (covers every
  // link click inside either one). Done during render via the previous-value
  // pattern rather than an effect, so it applies before paint without the
  // cascading render an effect would cause.
  const [lastPath, setLastPath] = useState(location.pathname);
  if (location.pathname !== lastPath) {
    setLastPath(location.pathname);
    setOpen(false);
    setMenuOpen(false);
  }

  // While the mobile drawer is open: lock body scroll so the page behind it
  // doesn't move, and let Escape close it. The drawer/scrim render outside the
  // header (below) so a document-level key listener is the reliable path.
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <>
      <header
        ref={navRef}
        data-theme={navTheme}
        className={
          'site-nav' +
          (isHome ? ' site-nav--overlay' : '') +
          (open ? ' is-open' : '') +
          (menuOpen ? ' is-menu-open' : '')
        }
        onMouseLeave={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
      >
        <div className="site-nav__inner">
          <NavLink
            to="/"
            className="site-nav__logo"
            aria-label="Vernais home"
            end
            onMouseEnter={() => setOpen(false)}
          >
            <img
              className="site-nav__wordmark"
              src="/assets/brand/vernais-logo.png"
              alt="Vernais"
              width={1194}
              height={329}
            />
          </NavLink>

          <nav className="site-nav__links" aria-label="Primary">
            <div
              className={'site-nav__item site-nav__item--menu' + (open ? ' is-open' : '')}
              onMouseEnter={() => setOpen(true)}
            >
              <button
                type="button"
                className="site-nav__link site-nav__trigger"
                aria-haspopup="true"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
              >
                Product
                <svg className="site-nav__chev" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path
                    d="M2 3.5 5 6.5 8 3.5"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            {main.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                end={p.end}
                onMouseEnter={() => setOpen(false)}
                className={({ isActive }) => 'site-nav__link' + (isActive ? ' is-active' : '')}
              >
                {p.label}
              </NavLink>
            ))}
          </nav>

          <div className="site-nav__right" onMouseEnter={() => setOpen(false)}>
            <NavAccount />
            <Link to="/book-a-demo" className="site-nav__cta">
              Book a demo
            </Link>
          </div>

          {/* Mobile hamburger — toggles the drawer below. Hidden ≥860px. */}
          <button
            type="button"
            className="site-nav__burger"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="site-nav-mobile"
            onClick={() => {
              setOpen(false);
              setMenuOpen((v) => !v);
            }}
          >
            <span className="site-nav__burger-box" aria-hidden="true">
              <span className="site-nav__burger-bar" />
              <span className="site-nav__burger-bar" />
              <span className="site-nav__burger-bar" />
            </span>
          </button>
        </div>

        {/* Full-width Product mega panel — spans the viewport edge to edge. */}
        <div
          className={'site-nav__mega' + (open ? ' is-open' : '')}
          role="region"
          aria-label="Product menu"
          aria-hidden={!open}
          onMouseEnter={() => setOpen(true)}
        >
          <div className="site-nav__mega-inner">
            <div className="site-nav__mega-intro">
              <span className="site-nav__mega-eyebrow">Platform</span>
              <p className="site-nav__mega-title">One system that replaces your whole stack.</p>
              <Link to="/how-it-works" className="site-nav__mega-link">
                See how it works
                <svg viewBox="0 0 14 10" fill="none" aria-hidden="true">
                  <path
                    d="M1 5h11M8.5 1.5 12 5l-3.5 3.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </Link>
            </div>

            <div className="site-nav__mega-grid">
              {product.map((p) => (
                <NavLink
                  key={p.path}
                  to={p.path}
                  className="site-nav__mega-item"
                  tabIndex={open ? 0 : -1}
                  style={
                    { '--nav-hover-img': `url('/assets/hero-bg${p.path}.jpg')` } as CSSProperties
                  }
                >
                  <span className="site-nav__mega-name">{p.label}</span>
                  <span className="site-nav__mega-desc">{PRODUCT_BLURBS[p.path]}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* ===== Mobile drawer (shown < 860px) =====
          Rendered outside <header> on purpose: the header's positioning and
          blend layer should not trap this fixed overlay inside the pill. */}
      <div
        id="site-nav-mobile"
        className={'site-nav__mobile' + (menuOpen ? ' is-open' : '')}
        aria-hidden={!menuOpen}
      >
        <nav className="site-nav__mobile-inner" aria-label="Mobile">
          <p className="site-nav__mobile-heading">Product</p>
          <div className="site-nav__mobile-grid">
            {product.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                tabIndex={menuOpen ? 0 : -1}
                className={({ isActive }) =>
                  'site-nav__mobile-product' + (isActive ? ' is-active' : '')
                }
              >
                <span className="site-nav__mobile-product-name">{p.label}</span>
                <span className="site-nav__mobile-product-desc">{PRODUCT_BLURBS[p.path]}</span>
              </NavLink>
            ))}
          </div>

          <p className="site-nav__mobile-heading">Explore</p>
          <div className="site-nav__mobile-links">
            {main.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                end={p.end}
                tabIndex={menuOpen ? 0 : -1}
                className={({ isActive }) =>
                  'site-nav__mobile-link' + (isActive ? ' is-active' : '')
                }
              >
                {p.label}
              </NavLink>
            ))}
          </div>

          <div className="site-nav__mobile-actions">
            <NavAccount mobile />
            <Link to="/book-a-demo" className="site-nav__mobile-cta" tabIndex={menuOpen ? 0 : -1}>
              Book a demo
            </Link>
          </div>
        </nav>
      </div>

      {/* Scrim behind the drawer — tap to close. */}
      <div
        className={'site-nav__scrim' + (menuOpen ? ' is-open' : '')}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
      />
    </>
  );
}
