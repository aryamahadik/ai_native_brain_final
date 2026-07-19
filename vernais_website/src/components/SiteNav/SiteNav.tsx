import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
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

/** Subscribe to page scroll for the transparent-hero bar (via useSyncExternalStore). */
function subscribeScroll(onChange: () => void) {
  window.addEventListener('scroll', onChange, { passive: true });
  return () => window.removeEventListener('scroll', onChange);
}

/**
 * Shared top navigation. A glassy, minimal Apple-style bar: logo → home, a
 * "Product" trigger that opens a full-width mega panel (edge to edge, not a
 * narrow box), the main links, and the Sign in / Book a demo actions. The bar
 * is translucent with a backdrop blur so page content frosts behind it.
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
  const location = useLocation();
  // The home hero is a full-bleed photo; let the bar sit transparent over it and
  // solidify to glass once the reader scrolls past the fold. Other routes always
  // get the glass bar.
  const isHome = location.pathname === '/';
  const scrolled = useSyncExternalStore(
    subscribeScroll,
    () => window.scrollY > 8,
    () => false,
  );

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

  const heroBar = isHome && !scrolled && !open && !menuOpen;

  return (
    <>
      <header
        className={
          'site-nav' +
          (isHome ? ' site-nav--overlay' : '') +
          (heroBar ? ' site-nav--hero' : '') +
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
          Rendered outside <header> on purpose: the header's backdrop-filter
          creates a containing block, which would trap these fixed overlays
          inside the 57px bar. As siblings they position against the viewport. */}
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
